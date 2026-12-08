"""图片台账 (the picture ledger, 2026-12-08; no switch: it changes nothing the bot does, it only writes down).

The shop owner, 2026-12-08: 「图片这个问题还是挺要命的，因为图片取不到，后面的工作都没法展开」, 「已经因为图片调整很多次了，也试了
很多方向，但效果还是不太好」.  An audit of 16 real sample tasks (27 pictures): 10 styles decided right, 0 wrong, 12 pictures
never reached the PC (9 inside ONE 聊天记录 the boss forwarded), 4 unsure, 1 no hat: the loss is in getting the file.
Measured on the PC (file times, 2026-12-04): WeChat 4.x writes only a thumbnail (``<md5>_t.dat``) when a picture message
arrives; the full file (``<md5>.dat``, later ``_h.dat``) only once the bubble is SHOWN on the PC's screen (three came the
second the bot opened that chat; the one above the fold 17 minutes later, when a person scrolled to it); a forwarded
聊天记录's pictures only once the record is opened.  Every past fix patched one path, and nobody could tell from the Mac
which step fails how often: each diagnosis needed a hand-written prompt for the PC.

So prm.db (the PC's daily backup carries it to the Mac; tools/report/picture_review.py reads it) keeps one row a picture
the bot looks for (store ``picture_ledger``): a picture message's (``place`` "") or one inside a forwarded 聊天记录 (the
record's message id and the picture's place 「3」 / 「3.2」: one row however often it is looked for), with the chat id
(as prm.db keeps chat ids), the kind, the message's time (WeChat's, kept on this PC's clock: PrmService ``_local``, fix
round 2026-12-08), when the bot first looked, every later attempt (when,
which step, the outcome, a short reason code), the arrival (when, by which step, the file's own times on disk: whether
WeChat wrote it when a bot step showed it, or later, when a person did) and what needed it (``need``).

The steps (STEPS), each hooked by one recording call in the path that takes it, none changed:

- FIRST: the first look when the message is handled (src/relay/attachments.py ``resolve``'s first look; a record's
  first look through PictureOpening ``wrap_record``); LOOK: a later plain look of a path that handles it again (a premise
  read again, a job's files, a task's preparation looking before it opens one);
- NAMED_WAIT: ``resolve``'s short wait by name before the chat's screenshot (``_wait_named``); SHOWN_WAIT: the look
  right after the screenshot (the chat on screen);
- TASK_LOOK: 「做事」's look by name every minute and before each preparation (Tasks ``_look_again``); KEPT_LOOK: its
  look at a record's kept pictures (Tasks ``_look_kept``, BossDm ``pictures_again``); ADMIN_DONE: 「任务 T 好了」;
- OPEN_PICTURE / OPEN_RECORD: the window opening of a picture (PictureOpening ``picture``) / of a record (``record``:
  ``wrap_record``, ``run_deferred``; written on every picture of the record still missing), the reason the chores'
  answer; NOT_OPENED: PictureOpening would not open (BLOCKED, DEFERRED, the limits, a NOT_TOUCHED answer); WAIT: it came
  during PictureOpening's usual wait before an opening, nothing touched (fix round 2026-12-08: never a window's);
- FETCH_NAME / FETCH_CHAT / FETCH_CLICK / FETCH_RECORD: PRM_PICTURE_FETCH's rungs (src/prm/picture_fetch.py: its looks
  by name, its chat opened alone, its picture clicked, its record opened; ENDED when it gave one up).

Outcomes: FOUND (the full file), MISSING (also a file taken by its time whose name is not the message's: BY_TIME, fix
round 2026-12-08), THUMB (only its thumbnail: never counted found), SKIPPED (no look made),
OPENED (a record's window opening made: whether each of its pictures came is the look's right after).

Never raises; no lock of its own (the store's only, held for one statement and never by a window chore: the WCDB poll
thread records too); no walk of a folder (a found file's times: one stat of the file WeChat wrote, media ``source_of``).
Nothing of a name, a word or a number: ids, the md5 stem of a file, codes.  Rows older than KEEP_DAYS go with the hourly
purge (PrmService ``purge_due``).  Inert (``on`` False) on the Mac's edge side and without PRM_COPILOT.
"""

from __future__ import annotations

import contextlib
import logging
import os
import re
import threading
import time
from pathlib import Path
from typing import Callable, Optional

logger = logging.getLogger(__name__)

# The steps (the module's docstring)
FIRST = "first"
LOOK = "look"
NAMED_WAIT = "named_wait"
SHOWN_WAIT = "shown_wait"
TASK_LOOK = "task_look"
KEPT_LOOK = "kept_look"
OPEN_PICTURE = "open_picture"
OPEN_RECORD = "open_record"
ADMIN_DONE = "admin_done"
NOT_OPENED = "not_opened"
WAIT = "wait"                # PictureOpening's usual wait before it opens a picture: it came meanwhile, nothing touched
# 取图排队 (PRM_PICTURE_FETCH, src/prm/picture_fetch.py): its rungs a (looks by name), b (the chat opened), c (the
# picture clicked), d (the record opened)
FETCH_NAME = "fetch_name"
FETCH_CHAT = "fetch_chat"
FETCH_CLICK = "fetch_click"
FETCH_RECORD = "fetch_record"
STEPS = (FIRST, LOOK, NAMED_WAIT, SHOWN_WAIT, TASK_LOOK, KEPT_LOOK, OPEN_PICTURE, OPEN_RECORD, ADMIN_DONE, NOT_OPENED,
         WAIT, FETCH_NAME, FETCH_CHAT, FETCH_CLICK, FETCH_RECORD)
# Steps never merged with the one before (each is a window opening, kept one by one)
UNMERGED = (OPEN_PICTURE, OPEN_RECORD, FETCH_CHAT, FETCH_CLICK, FETCH_RECORD)

# The outcomes
FOUND = "found"
MISSING = "missing"
THUMB = "thumbnail"
SKIPPED = "skipped"
OPENED = "opened"            # a record's window opening made (whether each picture came: the look after it)

# Reason codes of the ledger's own (the chores' and the backend's answers are written as they are: ``opened``,
# ``not_downloaded``, ``no_name`` …; PictureOpening's refusals as REFUSALS says)
ABSENT = "absent"            # a record's picture: not on this PC
UNPROVEN = "unproven"        # a record's picture: files that may be it are here, none proven
BY_TIME = "by_time"          # the look took a file by its time whose name is not the message's: not its picture
BLOCKED = "blocked"          # the window may not be driven on this thread now (a picture's opening dropped)
DEFERRED = "deferred"        # ... a record's put off to PRM's sender thread (``run_deferred``)
ERROR = "error"
ENDED = "ended"              # 取图排队 gave it up: END_SEC after the message
FULL = "full"                # ... the queue was full (QUEUE_MAX): the least needed went
UNREADABLE = "unreadable"    # ... its record could not be read any more (out of the latest rows the backend reads)

# What needed it
DRAFT = "draft"
TASK = "task"
PREMISE = "premise"
BOSS_DM = "boss_dm"

KEEP_DAYS = 30
_STEM = re.compile(r"^[0-9a-f]{32}$")
_CONTEXT = threading.local()


def ledger_on(config) -> bool:
    """The copilot on Windows: PRM_COPILOT on, never the Mac's edge side (``wechat_backend`` edge)."""
    return (str(getattr(config, "prm_copilot", "off") or "off").strip().lower() == "on"
            and str(getattr(config, "wechat_backend", "") or "") != "edge")


@contextlib.contextmanager
def during(step: str):
    """Within it (this thread), a look whose step is not said (``note``'s ``step`` None) is ``step``: the path that
    called a shared one names it (Tasks' 「任务 T 好了」, its kept look, its look before an opening)."""
    before = getattr(_CONTEXT, "step", None)
    _CONTEXT.step = step
    try:
        yield
    finally:
        _CONTEXT.step = before


def _context() -> Optional[str]:
    return getattr(_CONTEXT, "step", None)


def stem_of(name) -> str:
    """The md5 name of a file (its stem without WeChat's ``_t`` / ``_h``) when it is one, else "": never a name."""
    stem = Path(str(name or "")).stem.lower()
    if stem.endswith(("_t", "_h")):
        stem = stem[:-2]
    return stem if _STEM.match(stem) else ""


def file_facts(path: str) -> dict:
    """``{"thumb", "mtime", "ctime", "stem"}`` of a picture handed out: the file WeChat wrote behind it (media
    ``source_of``; a file outside media's cache is its own), its times (``ctime``: the creation time where the system
    keeps one), whether it is a thumbnail (``_t``).  Nothing known: ``{"thumb": False}``.  One stat, never raises."""
    try:
        from ..wechat import media
        source = media.source_of(path)
        if not source:
            cache = str(Path(media.CACHE_DIR).resolve())
            if not str(Path(path).resolve()).startswith(cache):
                source = str(path)
        if not source:
            return {"thumb": False}
        st = os.stat(source)
        born = getattr(st, "st_birthtime", None)
        return {"thumb": Path(source).stem.lower().endswith("_t"), "mtime": round(float(st.st_mtime), 1),
                "ctime": round(float(born if born is not None else st.st_ctime), 1), "stem": stem_of(source)}
    except Exception:
        return {"thumb": False}


class PictureLedger:
    """The ledger's writer (the module's docstring).  ``store``: PRM's; ``clock``: this PC's (a seam for tests).
    ``on_found(chat, message_id, place)``: told when a full file is found (PRM_PICTURE_FETCH's queue), never raising."""

    def __init__(self, store, config, clock: Callable[[], float] = time.time,
                 local: Optional[Callable[[float], float]] = None):
        self.on = ledger_on(config)
        self._store = store
        self._clock = clock
        # (fix round 2026-12-08: the message's time is WeChat's, every other time here this PC's, which has been hours
        # off: ``written_at`` is kept on this PC's clock, as PrmService ``_local`` makes it; None: as it is)
        self._local = local
        self.on_found: Optional[Callable] = None
        # ``on_missing(chat, message_id, place, msg, need, written)``: told when a look finds a picture missing (a picture
        # message's first look, ``msg`` its message; a record's picture ABSENT, ``msg`` None): PRM_PICTURE_FETCH's queue
        self.on_missing: Optional[Callable] = None

    def _missing(self, chat: str, message_id: str, place: str, msg: Optional[dict], need: str, written) -> None:
        if self.on_missing is None:
            return
        try:
            self.on_missing(str(chat), str(message_id), str(place or ""), msg, need, written)
        except Exception:
            logger.warning("PRM: 图片台账: the fetch queue could not be told of a picture missing", exc_info=True)

    def note(self, chat: str, message_id: str, place: str = "", *, step: Optional[str] = None, out: str = MISSING,
             why: str = "", path: str = "", need: str = "", written=None, stem: str = "", create: bool = True,
             later: Optional[str] = None, names=(), fold_into=()) -> str:
        """One look or step at a picture.  ``path``: the readable file a look found (its facts read: a thumbnail is
        THUMB, never found; a file whose md5 name is none of ``names``, the message's own, was taken by its time: MISSING
        BY_TIME, never found); ``step`` None: the step ``during`` says, else FIRST for a picture with no row yet, ``later``
        (LOOK when not said) after; ``fold_into``: steps a found file right after is the same attempt of (the store's).
        The outcome written (FOUND, MISSING, THUMB …; "" when nothing was).  Never raises."""
        if not self.on or not chat or not message_id:
            return ""
        try:
            file = None
            if path:
                facts = file_facts(path)
                wanted = {stem_of(n) for n in names or () if stem_of(n)}
                if facts.get("thumb"):
                    out = THUMB
                elif wanted and facts.get("stem") and facts["stem"] not in wanted:
                    out, why = MISSING, BY_TIME            # (another message's picture by its time: not this one)
                else:
                    out = FOUND
                    file = {"mtime": facts.get("mtime"), "ctime": facts.get("ctime")}
                stem = stem or (str(facts.get("stem") or "") if out == FOUND else "")
            step = step or _context()
            written = float(written) if isinstance(written, (int, float)) and not isinstance(written, bool) and written \
                else None
            if written is not None and self._local is not None:
                written = float(self._local(written))
            done = self._store.picture_note(str(chat), str(message_id), str(place or ""), step=step, out=out, why=why,
                                            now=self._clock(), need=need, written=written, stem=stem_of(stem),
                                            file=file, merge=(step or later) not in UNMERGED, create=create,
                                            first_step=FIRST, later_step=later or LOOK, fold_into=tuple(fold_into))
            if not done:
                return ""
            if file is not None and self.on_found is not None:
                self.on_found(str(chat), str(message_id), str(place or ""))
            return out
        except Exception:
            logger.warning("PRM: 图片台账: a look at a picture of %s… could not be written", str(chat)[:8], exc_info=True)
            return ""

    def looked(self, chat: str, message_id: str, place: str, path, diag=None, **kw) -> str:
        """A look's answer written: a picture message's (``path`` or nothing), a record picture's (``record_picture``'s
        ``(path, diag)``: ``diag`` None and no path is no such picture: written only on a row there is).  The outcome
        (``note``'s)."""
        if path:
            out = self.note(chat, message_id, place, path=str(path), **kw)
            if out == THUMB and place and self.on:     # (only its thumbnail: the record still has to be opened)
                self._missing(chat, message_id, place, None, str(kw.get("need") or ""), kw.get("written"))
            return out
        why = ""
        if place:
            if diag is None:
                return self.note(chat, message_id, place, why="none", create=False, **kw)
            why = UNPROVEN if isinstance(diag, dict) and diag.get("unproven") is True and not diag.get("found") \
                else ABSENT
        done = self.note(chat, message_id, place, why=why, **kw)
        if place and why == ABSENT and self.on:
            self._missing(chat, message_id, place, None, str(kw.get("need") or ""), kw.get("written"))
        return done

    def record_step(self, chat: str, message_id: str, *, step: str, out: str, why: str = "") -> int:
        """A step at a whole record (its window opening): written on each of its pictures not found yet; how many."""
        if not self.on or not chat or not message_id:
            return 0
        try:
            rows = self._store.picture_rows(str(chat), str(message_id), open_only=True)
            for row in rows:
                if row["place"]:
                    self._store.picture_note(str(chat), str(message_id), row["place"], step=step, out=out, why=why,
                                             now=self._clock(), merge=step not in UNMERGED, create=False)
            return len([r for r in rows if r["place"]])
        except Exception:
            logger.warning("PRM: 图片台账: a step at a 聊天记录 of %s… could not be written", str(chat)[:8], exc_info=True)
            return 0

    def found(self, chat: str, message_id: str, place: str = "") -> bool:
        """Has the ledger this picture's full file found?  False when off or not known.  Never raises."""
        if not self.on:
            return False
        try:
            return self._store.picture_found(str(chat), str(message_id), str(place or ""))
        except Exception:
            return False

    def noter(self, msg: dict, need: str = "") -> Optional["PictureNote"]:
        """What src/relay/attachments.py ``resolve`` tells of one picture message (``Held.ledger``); None when off."""
        if not self.on or not isinstance(msg, dict) or not msg.get("chat_id") or not msg.get("message_id"):
            return None
        return PictureNote(self, msg, need)

    def purge(self, now: Optional[float] = None) -> int:
        """The rows first looked at KEEP_DAYS ago deleted (the hourly purge, whatever the switches say)."""
        now = self._clock() if now is None else now
        try:
            gone = self._store.delete_picture_ledger(now - KEEP_DAYS * 86400)
        except Exception:
            logger.warning("PRM: 图片台账: the old rows could not be deleted", exc_info=True)
            return 0
        if gone:
            logger.info("PRM: 图片台账: %d picture(s) first looked for %d days ago forgotten", gone, KEEP_DAYS)
        return gone


class PictureNote:
    """The ledger's calls for one picture message, as ``resolve`` makes them (``Held.ledger``): ``looked`` (its first
    look: FIRST, or the step ``during`` says), ``named`` (NAMED_WAIT), ``opened`` (OPEN_PICTURE, its file found after the
    window opened it: PictureOpening wrote the opening itself), ``shown`` (SHOWN_WAIT).  Each takes the path found or
    ""; never raises."""

    def __init__(self, ledger: PictureLedger, msg: dict, need: str = ""):
        self._ledger = ledger
        self._msg = msg
        self._chat, self._mid = str(msg.get("chat_id") or ""), str(msg.get("message_id") or "")
        names = msg.get("media_names") or []
        names = [str(n) for n in names] if isinstance(names, (list, tuple)) else []
        written = msg.get("timestamp")
        self._kw = {"need": need, "written": written, "stem": names[0] if names else "", "names": tuple(names)}

    def looked(self, path: str) -> None:
        out = self._ledger.note(self._chat, self._mid, path=path or "", **self._kw)
        if out != FOUND:                               # (missing, or only another message's picture by its time)
            self._ledger._missing(self._chat, self._mid, "", self._msg, self._kw["need"], self._kw["written"])

    def named(self, path: str) -> None:
        self._ledger.note(self._chat, self._mid, step=NAMED_WAIT, path=path or "", **self._kw)

    def opened(self, path: str) -> None:
        if path:                                       # (its wait's or its opening's attempt, its file known now)
            self._ledger.note(self._chat, self._mid, step=OPEN_PICTURE, path=path, fold_into=(OPEN_PICTURE, WAIT),
                              **self._kw)

    def shown(self, path: str) -> None:
        self._ledger.note(self._chat, self._mid, step=SHOWN_WAIT, path=path or "", **self._kw)
