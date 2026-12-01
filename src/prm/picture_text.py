"""认出图片里的字给起草用 (PRM_PICTURE_TEXT, 2026-11-23): the words in a creator's pictures, read on this PC, for her draft.

Why: the drafting model on the production PC is text only (备用起草模型, the worker's ``prm_provider``): a picture
reaches it as 「[图片]」.  Real case (details invented): a boss forwarded a 聊天记录 into a group, and which hat the
creator wanted was only in a picture inside it, a screenshot of her order (title, price, colour and size, 「已签收」);
the draft had to ask her which product.  Creators send screenshots all the time (orders, their account page, an
address).  The PC reads Chinese well enough with Windows.Media.Ocr (src/wechat/ocr/win_ocr.py, the same PowerShell
script that reads the WeChat window).

- ``PictureText.read(path, budget)``: a picture file's words as ONE line: the recognizer's lines joined with
  JOIN, each run of white space one space, at most TEXT_CHARS (a cut one ends in 「…」, never inside a number:
  ``cut``), "" when nothing is read.  Pillow opens the file; a picture larger than MAX_SIDE a side is scaled down (the recognizer refuses
  bigger ones), a tiny one (an icon) is skipped; each read has at most PICTURE_SEC, a job's reads together at most
  JOB_SEC (``budget``).  It never raises.  Without the Windows recognizer (the Mac, the tests) it reads nothing unless
  a reader is given (``ocr``: the tests inject one).  The same picture (the sha256 of the file) is not read twice
  within CACHE_SEC.  Its log lines say sizes, counts and seconds, never a word of a picture.
- ``record_notes``: the lines said after a forwarded 聊天记录's line about its pictures (RECORD_READ / RECORD_ABSENT /
  RECORD_UNPROVEN: 2026-11-26, files are here but none proven to be it; ``absence`` reads which from the backend's
  answer), at most RECORD_PICTURES of them, RECORD_NOTES_CHARS in all.

src/prm/service.py masks the words like hers (her numbers as her 〈手机N〉 tokens, a labelled 微信号 masked, the bosses'
names hidden where her words are) before they go anywhere, and puts them in the job: 「[图片]（图里的字：…）」 after her
picture; the record's notes on lines of their own after its line (``notes_room``: the record line's own limits leave
room for them).  The worker (tools/claude_relay/worker.py ``picture_text_line``) adds one rule to the prompt of a job
with MARK in it.
"""

from __future__ import annotations

import hashlib
import logging
import os
import re
import subprocess
import sys
import threading
import time
from collections import OrderedDict
from dataclasses import dataclass
from typing import Callable, Optional

logger = logging.getLogger(__name__)

TEXT_CHARS = 300                 # a picture's words, at most (a cut one ends in 「…」, counted)
JOIN = " / "                     # between the recognizer's lines
PICTURE_SEC = 8.0                # one picture's read, at most
JOB_SEC = 20.0                   # ... a job's reads together (her picture and a record's)
MIN_SEC = 1.0                    # less time left than this: the next picture is not read
# Windows.Media.Ocr reads a picture up to OcrEngine.MaxImageDimension a side and fails on a bigger one: the production
# PC says 10000 ([Windows.Media.Ocr.OcrEngine]::MaxImageDimension, 2026-11-23; 2600 was a guess, and a long phone
# screenshot scaled down to it got too small to read).  A longer side than MAX_SIDE is scaled down to it, well inside
# that limit (an older Windows may allow less): a phone screenshot of 1290 x 2796 is read as it is
MAX_SIDE = 6000
MIN_SIDE = 100                   # a picture smaller than this on its longer side ...
MIN_AREA = 20_000                # ... or of fewer pixels (an icon, an emoji saved as a picture) is not read
MAX_FILE_BYTES = 50 * 1024 * 1024
CACHE_SEC = 86400                # the same picture (sha256) is not read twice within a day
CACHE_MAX = 200
HUNG_MAX = 2                     # reads still running past their time (a recognizer that hangs): no new one then
# What the job says (her words marked by MARK; the worker adds its rule when a job has it: the same words, a test keeps
# them in step)
MARK = "图里的字："
HER_NOTE = "（" + MARK + "{text}）"                            # after her picture's 「[图片]」
RECORD_PICTURES = 4              # a record's pictures read, at most (the first ones)
RECORD_NOTES_CHARS = 800         # what a record's notes add, at most (line breaks counted)
RECORD_NOTE_HEAD = "（聊天记录里第 "                            # every note of a record starts so (``notes_room``)
RECORD_READ = RECORD_NOTE_HEAD + "{n} 条的图，" + MARK + "{text}）"
RECORD_ABSENT = RECORD_NOTE_HEAD + "{n} 条的图这台电脑上还没有，读不了）"
# 2026-11-26: files that may be it are on this PC, none proven to be it (src/wechat/record_pictures.py ``unproven``)
RECORD_UNPROVEN = RECORD_NOTE_HEAD + "{n} 条的图这台电脑上有文件，可是认不准是哪个，读不了）"
UNPROVEN = "unproven"            # ``record_notes``' ``find``: its ``absent`` for such a picture (``absence``)
RECORD_MIN_WORDS = 10            # less room left than this for a picture's words: no more notes
PICTURE = "[图片]"                # a picture item's words in a record (src/wechat/chat_record.py ``_item_words``)
PICTURE_NAME = "图片-"            # the relay's name of a picture file (src/relay/attachments.py ``resolve``; never the
                                 # 「聊天截图-」 of the chat window it falls back on: that is the whole chat, not her picture)

# ``cut``: a cut that falls inside a run of digits / latin letters drops the run (never half a phone number, an ID
# number or a 微信号 before it is masked), and a placeholder cut in two (〈手机1〉) goes whole.  A longer run than RUN_MAX
# is no number the masking would find (a 微信号 is at most 20, a phone written 「+86 138 1234 5678」 17): it is cut as words
RUN_MAX = 32
_RUN_NEXT = re.compile(r"[0-9A-Za-z_+\-\s]")
_RUN_TAIL = re.compile(r"[0-9A-Za-z_+\-]+$")
_DIGITS_TAIL = re.compile(r"(?:\+?[0-9]+[ \-]?)+$")
_OPEN_TOKEN = re.compile(r"〈[^〉]{0,6}$")


def cut(text: str, limit: int) -> str:
    """``text`` at most ``limit`` characters, then 「…」: when the cut falls inside a number, a 微信号 or a word of
    latin letters, that run goes whole (and the digits before it in the same number: 「138 1234 5678」 cut after 1234
    leaves nothing of it), so that no part of a number escapes the masking done after; a placeholder of the masking
    cut in two goes whole too."""
    text = str(text or "")
    if len(text) <= limit:
        return text
    kept = text[:max(0, limit - 1)]
    if _RUN_NEXT.match(text[len(kept)]):
        for tail in (_RUN_TAIL, _DIGITS_TAIL):
            found = tail.search(kept)
            if found and len(found.group(0)) <= RUN_MAX:
                kept = kept[:found.start()]
    kept = _OPEN_TOKEN.sub("", kept)
    return kept.rstrip() + "…"


def one_line(lines) -> str:
    """The recognizer's lines (a list, or a text of lines) as one line: each line's runs of white space one space,
    empty ones left out, JOIN between them, at most TEXT_CHARS (``cut``)."""
    if isinstance(lines, str):
        lines = lines.splitlines()
    parts = [" ".join(str(line or "").split()) for line in lines or ()]
    return cut(JOIN.join(part for part in parts if part), TEXT_CHARS)


def notes_room(text) -> int:
    """How much longer than its own limit a kept forwarded 聊天记录's line may be: RECORD_NOTES_CHARS when its pictures'
    notes are in it (RECORD_NOTE_HEAD), else 0 (a record line as before, to the character)."""
    return RECORD_NOTES_CHARS if RECORD_NOTE_HEAD in str(text or "") else 0


class Budget:
    """The time a job's reads have left together (JOB_SEC from when it was made)."""

    def __init__(self, seconds: float, clock: Callable[[], float] = time.monotonic):
        self._clock = clock
        self._until = clock() + float(seconds)

    def left(self) -> float:
        return max(0.0, self._until - self._clock())


@dataclass
class Result:
    """One read: ``text`` (one line, "" for none), ``how`` ok | nothing | small | failed | timeout | busy | no_time
    | no_ocr, ``seconds``, ``error`` (the type of what went wrong, or ""), ``size`` (width, height) or None."""
    text: str
    how: str
    seconds: float = 0.0
    error: str = ""
    size: Optional[tuple] = None


class WindowsReader:
    """Windows.Media.Ocr through src/wechat/ocr/win_ocr.py's PowerShell script (``WindowsOcrEngine._recognize``, run
    with ``no_window()``): a picture's lines, top to bottom, the spaces Windows puts between Chinese characters taken
    out (``fix_spacing``).  PowerShell's own time limit is the read's (``timeout``), so a recognizer that hangs is
    stopped by ``subprocess`` itself."""

    def __init__(self, runner: Callable = subprocess.run):
        self._runner = runner
        self._powershell: Optional[str] = None

    def __call__(self, image, timeout: float) -> list:
        from ..wechat.ocr.win_ocr import WindowsOcrEngine, fix_spacing

        limit = max(1.0, float(timeout))

        def run(*args, **kwargs):
            kwargs["timeout"] = min(float(kwargs.get("timeout") or limit), limit)
            return self._runner(*args, **kwargs)

        engine = WindowsOcrEngine(runner=run, powershell=self._powershell)
        if self._powershell is None:
            if not engine.prepare():
                raise RuntimeError("Windows.Media.Ocr cannot be run here (no PowerShell, or not Windows)")
            self._powershell = engine._powershell
        return [fix_spacing(str(line.get("t") or "")) for line in engine._recognize(image) if isinstance(line, dict)]


def _picture(path: str):
    """The picture of a file, ready for the recognizer: turned as its EXIF says, RGB (or grey), at most MAX_SIDE a side
    (scaled down); None for one too small to hold words (MIN_SIDE, MIN_AREA)."""
    from PIL import Image, ImageOps

    with Image.open(path) as opened:
        opened.load()
        try:
            image = ImageOps.exif_transpose(opened) or opened
        except Exception:                                # (an EXIF block Pillow cannot read: the picture as it is)
            image = opened
        image = image.copy() if image.mode in ("RGB", "L") else image.convert("RGB")
    width, height = image.size
    if max(width, height) < MIN_SIDE or width * height < MIN_AREA:
        return None
    if max(width, height) > MAX_SIDE:
        scale = MAX_SIDE / float(max(width, height))
        image = image.resize((max(1, round(width * scale)), max(1, round(height * scale))), Image.LANCZOS)
    return image


def _sha256(path: str) -> str:
    digest = hashlib.sha256()
    with open(path, "rb") as f:
        for chunk in iter(lambda: f.read(1024 * 1024), b""):
            digest.update(chunk)
    return digest.hexdigest()


class PictureText:
    """The reader of the words in pictures (see the module's doc).  ``ocr(image, timeout)``: the recognizer, the lines
    of a PIL picture (a list of strings, or a text of lines) within ``timeout`` seconds; None: Windows.Media.Ocr on
    Windows (``WindowsReader``), nothing anywhere else.  ``clock``: for the time limits (monotonic), ``wall``: for the
    cache's day."""

    def __init__(self, ocr: Optional[Callable] = None, *, picture_sec: float = PICTURE_SEC, job_sec: float = JOB_SEC,
                 clock: Callable[[], float] = time.monotonic, wall: Callable[[], float] = time.time):
        if ocr is None and sys.platform == "win32":
            ocr = WindowsReader()
        self._ocr = ocr
        self._picture_sec = float(picture_sec)
        self._job_sec = float(job_sec)
        self._clock, self._wall = clock, wall
        self._lock = threading.Lock()
        self._cache: OrderedDict = OrderedDict()       # sha256 -> (when read, its words), the newest last
        self._hung: set = set()                         # reads still running past their time

    @property
    def available(self) -> bool:
        """Is there a recognizer to read with (Windows, or one given)?"""
        return self._ocr is not None

    def budget(self) -> Budget:
        """A job's time for its reads together (JOB_SEC)."""
        return Budget(self._job_sec, self._clock)

    def read(self, path, budget: Optional[Budget] = None) -> str:
        """The words of the picture file ``path`` as one line ("" for none, whatever went wrong): ``attempt``'s."""
        return self.attempt(path, budget).text

    def attempt(self, path, budget: Optional[Budget] = None, cached: bool = True) -> Result:
        """One read of ``path`` (see ``Result``), within PICTURE_SEC and what ``budget`` has left.  Never raises.
        ``cached``: an answer read of the same file within CACHE_SEC is given again (tools/picture_text_try.py reads
        each time)."""
        if self._ocr is None:
            return Result("", "no_ocr")
        seconds = min(self._picture_sec, budget.left() if budget is not None else self._picture_sec)
        if seconds < MIN_SEC:
            logger.info("PRM_PICTURE_TEXT: no time left for one more picture of this job (%.1f s)", seconds)
            return Result("", "no_time")
        with self._lock:
            self._hung = {t for t in self._hung if t.is_alive()}
            busy = len(self._hung)
        if busy >= HUNG_MAX:
            logger.warning("PRM_PICTURE_TEXT: %d read(s) still running past their time; this picture is not read", busy)
            return Result("", "busy")
        start = self._clock()
        try:
            path = os.fspath(path)
            size = os.path.getsize(path)
            if not 0 < size <= MAX_FILE_BYTES:
                logger.info("PRM_PICTURE_TEXT: a picture file of %d KB is not read", size // 1024)
                return Result("", "failed", error="size")
            digest = _sha256(path)
        except Exception as e:                                   # (gone already, unreadable)
            logger.warning("PRM_PICTURE_TEXT: a picture file could not be opened (%s)", type(e).__name__)
            return Result("", "failed", self._clock() - start, type(e).__name__)
        if cached:
            with self._lock:
                hit = self._cache.get(digest)
                if hit is not None and self._wall() - hit[0] < CACHE_SEC:
                    self._cache.move_to_end(digest)
                    logger.debug("PRM_PICTURE_TEXT: a picture read before (%d character(s))", len(hit[1]))
                    return Result(hit[1], "ok" if hit[1] else "nothing")
        box: dict = {}

        def work():
            try:
                image = _picture(path)
                box["size"] = None if image is None else image.size
                left = max(MIN_SEC, seconds - (self._clock() - start))
                box["lines"] = [] if image is None else self._ocr(image, left)
            except BaseException as e:                           # (whatever the recognizer does)
                box["error"] = e

        thread = threading.Thread(target=work, name="picture-text", daemon=True)
        thread.start()
        thread.join(max(0.0, seconds - (self._clock() - start)))
        took = self._clock() - start
        if thread.is_alive():
            with self._lock:
                self._hung.add(thread)
            logger.warning("PRM_PICTURE_TEXT: a picture (%d KB) was not read within %.1f s; given up", size // 1024,
                           seconds)
            return Result("", "timeout", took, "TimeoutError")
        error = box.get("error")
        if error is not None:
            logger.warning("PRM_PICTURE_TEXT: a picture (%d KB) could not be read (%s, %.1f s)", size // 1024,
                           type(error).__name__, took)
            return Result("", "timeout" if isinstance(error, subprocess.TimeoutExpired) else "failed", took,
                          type(error).__name__)
        if "size" in box and box["size"] is None:
            logger.info("PRM_PICTURE_TEXT: a picture too small to hold words is not read")
            text, how = "", "small"
        else:
            lines = box.get("lines")
            lines = (lines.splitlines() if isinstance(lines, str) else list(lines) if isinstance(lines, (list, tuple))
                     else [])
            text = one_line(lines)
            how = "ok" if text else "nothing"
            width, height = box.get("size") or (0, 0)
            logger.info("PRM_PICTURE_TEXT: a picture of %dx%d (%d KB) read in %.1f s: %d line(s), %d character(s)",
                        width, height, size // 1024, took, len(lines), len(text))
        with self._lock:
            self._cache[digest] = (self._wall(), text)
            self._cache.move_to_end(digest)
            while len(self._cache) > CACHE_MAX:
                self._cache.popitem(last=False)
        return Result(text, how, took, "", box.get("size"))


def absence(path, diag):
    """``record_notes``' ``find``'s second value from the backend's ``record_picture`` answer ``(path, diag)``: False
    when a file was found or the record has no such picture (no ``diag``); UNPROVEN when files that may be it are on
    this PC and none is proven (the diag's ``unproven``; a file proven but unreadable, ``found``, is not that); else
    True (not on this PC)."""
    if path or diag is None:
        return False
    if isinstance(diag, dict) and diag.get("unproven") is True and not diag.get("found"):
        return UNPROVEN
    return True


def record_places(items: list) -> list:
    """The places of a forwarded 聊天记录's pictures that are looked at (``record_notes``, and PRM_RECORD_PICTURES'
    files: src/prm/record_files.py): each picture item's number in ``items`` (1, 2 …, as the record's line lists them
    and the backend's ``pic`` names them), the first RECORD_PICTURES."""
    return [str(n) for n, item in enumerate(items or [], 1)
            if isinstance(item, dict) and str(item.get("text") or "").strip() == PICTURE][:RECORD_PICTURES]


def record_notes(items: list, find: Callable, read: Callable, mask: Callable) -> list:
    """The notes said after a forwarded 聊天记录's line about its pictures, each a line of its own: RECORD_READ for a
    picture whose words were read, RECORD_ABSENT for one whose file this PC does not have yet (WeChat downloads a
    record's pictures only when someone opens them), RECORD_UNPROVEN for one of which files are here but none proven to
    be it (WeChat stored it at another size), nothing for one read with no words in it.  ``items``: the
    record's (src/wechat/chat_record.py ``parse``: one per message in it, in order, a picture's words PICTURE: its
    number is its place there, as the record's line lists them, and the backend's ``pic``); the first RECORD_PICTURES
    pictures are looked at.  ``find(place)``: ``(path, absent)`` (a file proven to be it; or none, ``absent`` True when
    the record has that picture but its file is not here, UNPROVEN when files that may be it are: ``absence``);
    ``read(path)``: its words; ``mask(text)``: masked as her words are.  At most RECORD_NOTES_CHARS together (line
    breaks counted): a picture's words cut to fit (``cut``)."""
    places = record_places(items)
    notes: list = []
    left = RECORD_NOTES_CHARS
    for place in places:
        room = left - 1 - len(RECORD_READ.format(n=place, text=""))
        if room < RECORD_MIN_WORDS:
            break                                        # (no room left: the picture is not looked for)
        path, absent = find(place)
        if path:
            words = read(path)
            if not words:
                continue
            note = RECORD_READ.format(n=place, text=cut(mask(words), room))
        elif absent:
            note = (RECORD_UNPROVEN if absent == UNPROVEN else RECORD_ABSENT).format(n=place)
            if len(note) + 1 > left:
                break
        else:
            continue
        notes.append(note)
        left -= len(note) + 1
    return notes
