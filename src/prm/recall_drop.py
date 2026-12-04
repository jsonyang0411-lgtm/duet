"""她撤回的那一句不再算她说过的话 (2026-12-04, from a real case; always on, no switch).

The real case (2026-12-04, a creator's group, her assistant returning two sample hats): her side sent a 顺丰 waybill,
took it back a minute later (WeChat's 「"<nick>" 撤回了一条消息」) and sent the right one three minutes after that.  The bot
saw the recall (the drafts waiting were held, the deal said so), but the line taken back stayed in the job's text: the
second draft was written for BOTH numbers (the superseded draft's lines go along, ``PrmService._submit``) and the brain
and the drafting model counted the recalled one as a waybill for a 退样单.

What the bot can tell: WeChat 4.x takes a message back by rewriting its row in place (same local id, same time, so the
same message id; type 10000), and the WCDB backend hands that on as a line of its own with ``recalled_id`` = the id the
recalled line was handed on under (src/wechat/wcdb_backend.py ``_recall_in_place``, for rows read in the last
RECALL_WINDOW_SEC of a watched chat; the Mac's edge backend: the chat_notice's ``recalled_message_id``).  That id is
CERTAIN: it is the row's own.  So:

1. ``heard`` (``PrmService._take``, after the line went into a draft job): the line as the job got it (``line``, her
   unmasked words with the marks the job puts before them), its time and chat, by every message id it stands for; a
   burst of several bubbles (src/wechat/burst.py: one line, the bubbles' words one per line) keeps each bubble's words
   too (``_burst_contents``).  In memory for KEEP_SEC (WeChat lets her take a message back for 2 minutes; the backend
   looks 5): a restart forgets them, and a recall then counts as one the bot cannot place (4).
2. ``find`` (her recall, ``PrmService._system_line``): the line the recalled id names and what is left of it
   (``without``: "" when the whole line was the recalled one, the other bubbles of a burst otherwise; None when the
   bubble's words are not exactly one place in the line: then it cannot be told).
3. Known: the service takes the line out of the draft job not taken yet (``replaced``), out of the brain's lines not
   asked yet (``Plan.forget``) and 「做事」's kept lines (``Tasks.forget``), and keeps the change on the deal (``mark``:
   prm_meta MARKS, MARK_SEC): every later job's text carried from the drafts it puts out of date or from jobs that gave
   no draft goes through ``clean`` (the real case's second draft).  The numbers like a waybill in what she took back go
   to the Mac with the deal's jobs (``job_meta``: ``meta.recall``) so the worker never puts one into a 退样单 unless
   she sent it again.
4. Not known (no ``recalled_id``: a backend that does not say, a row WeChat did not rewrite in place; an id the bot did
   not keep: a restart, a line recorded while a person had the deal; a bubble it cannot place): nothing is guessed.  The
   deal's notice says so, the jobs made while that notice is there carry ``meta.recall`` ``known`` false (the worker's
   prompt says: one of her lines before that time was taken back, do not act on a number from before it unless she
   sends it again; a 退样单 the worker fills itself takes only waybills she sent after it), and so does the brain's
   request (``state.recall``).  An operator's decision on one of her drafts (``PrmService._person_decided``) ends that.

Our own recall (「你撤回了一条消息」) is untouched: only recorded, as before.  Nothing here sends anything.
"""

from __future__ import annotations

import json
import logging
import re
import threading
import time
import unicodedata
from typing import Callable, Optional

from . import card_waybill, platforms

logger = logging.getLogger(__name__)

KEEP_SEC = 600                         # a line handed to a draft job is kept by its message ids this long
KEEP_MAX = 2000                        # ... at most this many ids (the oldest go first)
MARKS = "recalls"                      # prm_meta: {deal id: [mark, …]} (``mark``)
MARK_SEC = 86400                       # a mark is kept this long (a job carried later lines of a draft: ``clean``)
MARKS_MAX = 5                          # marks a deal keeps (the newest)
META = "recall"                        # a draft job's ``meta.recall`` and the brain's ``state.recall`` (the worker's too)
META_MAX = 3                           # marks a job is told (the newest)
WAYBILLS_MAX = 5


def _hm(at) -> str:
    try:
        return time.strftime("%m-%d %H:%M", time.localtime(float(at)))
    except (TypeError, ValueError, OverflowError, OSError):
        return ""


def _lines_of(text: str) -> list:
    return str(text or "").split("\n")


def without(line: str, piece: Optional[str], marks: tuple = ()) -> Optional[str]:
    """``line`` (the words a draft job got for one message: a burst's bubbles one per line, ``marks`` such as
    〔她那边的人〕 before the first) without the recalled bubble ``piece``: "" when ``piece`` is None (the line was one
    message: all of it goes) or it was all of the line; else the other bubbles (the first line keeps its mark).  None
    when ``piece`` is not exactly one place of whole lines in it (it cannot be told which part to take out)."""
    line = str(line or "")
    if piece is None:
        return ""
    want = [p for p in str(piece).split("\n")]
    if not "".join(want).strip():
        return None
    rows = _lines_of(line)
    prefix = next((m for m in marks if m and rows[0].startswith(m)), "")
    bare = [rows[0][len(prefix):], *rows[1:]]
    hits = [i for i in range(len(bare) - len(want) + 1) if bare[i:i + len(want)] == want]
    if len(hits) != 1:
        return None
    i = hits[0]
    left = bare[:i] + bare[i + len(want):]
    if not left or not "".join(left).strip():
        return ""
    return prefix + "\n".join(left)


def replaced(text: str, old: str, new: str) -> tuple:
    """``(text, changed)``: a job's text (her blocks, one after another, a line break between) with the block ``old``
    (whole lines, its first occurrence) made ``new``; ``new`` "": the block and its line break go.  Unchanged when
    ``old`` is not a block of whole lines in it."""
    text, old = str(text or ""), str(old or "")
    if not old:
        return text, False
    start = 0
    while True:
        at = text.find(old, start)
        if at < 0:
            return text, False
        end = at + len(old)
        if (at == 0 or text[at - 1] == "\n") and (end == len(text) or text[end] == "\n"):
            break
        start = at + 1
    if new:
        return text[:at] + new + text[end:], True
    if end < len(text):                                # (its own line break after it goes with it)
        return text[:at] + text[end + 1:], True
    return text[:max(0, at - 1)], True                 # (the last block: the line break before it)


_RUN = re.compile(r"[A-Za-z0-9](?:[A-Za-z0-9]|[ \-–—](?=[A-Za-z0-9]))*")
_SHAPE = re.compile(r"^[A-Z]{0,4}\d{6,}[A-Z0-9]*$")     # (gates.WAYBILL's shape, as one whole number)


def waybills_in(text: str) -> list:
    """The numbers like a waybill in ``text`` as jst.return_order takes them (platforms ``return_waybill``): letters then
    digits (gates.WAYBILL's shape), typed whole or with spaces or dashes between its parts (each run counted whole and
    each part on its own, as the worker's ``plan_stage.live_waybills`` reads her lines), no mobile number, each once,
    WAYBILLS_MAX at most."""
    out: list = []
    for run in _RUN.findall(unicodedata.normalize("NFKC", str(text or ""))):
        for part in [run, *re.split(r"[ \-–—]", run)]:
            got = platforms.return_waybill(part)
            if got and _SHAPE.match(got) and not card_waybill._PHONE.match(got) and got not in out:
                out.append(got)
    return out[:WAYBILLS_MAX]


class Recalls:
    """The lines handed to draft jobs by message id (in memory) and the deals' recall marks (prm_meta MARKS)."""

    def __init__(self, store, clock: Callable[[], float] = time.time):
        self._store = store
        self._clock = clock
        self._lock = threading.Lock()
        self._kept: dict = {}                      # message id -> {"line": shared holder, "piece", "noted"}

    # ── 1. the lines handed to draft jobs ─────────────────────────────────

    def heard(self, ids, *, party_id: int, deal_id: int, chat: str, at: float, line: str, job: int = 0,
              pieces: Optional[list] = None) -> None:
        """A line that went into a draft job (``PrmService._take``; ``job``: the one ``_submit`` gave): kept by each id it
        stands for (``ids``: the burst's, or its own); ``pieces``: each bubble's words, in the order of ``ids`` (a burst
        of more than one)."""
        ids = [str(i) for i in ids or () if i]
        if not ids or not str(line or ""):
            return
        now = self._clock()
        holder = {"line": str(line), "party": int(party_id), "deal": int(deal_id), "chat": str(chat or ""),
                  "at": float(at or now), "job": int(job or 0)}
        many = len(ids) > 1
        pieces = list(pieces or []) if many else []
        with self._lock:
            for n, msg_id in enumerate(ids):
                piece = (str(pieces[n]) if n < len(pieces) and pieces[n] is not None else None) if many else None
                self._kept[msg_id] = {"holder": holder, "piece": piece, "many": many, "noted": now}
            self._trim(now)

    def _trim(self, now: float) -> None:
        for msg_id in [k for k, v in self._kept.items() if now - v["noted"] > KEEP_SEC]:
            del self._kept[msg_id]
        while len(self._kept) > KEEP_MAX:
            del self._kept[next(iter(self._kept))]

    def find(self, recalled_id, chat: str, marks: tuple = ()) -> Optional[dict]:
        """The line ``recalled_id`` names in ``chat`` and what is left of it: ``{"holder", "old", "new", "gone"}``
        (``old`` / ``new`` her unmasked words before and after, ``gone`` the words taken back); None when no line kept
        has that id, or its bubble cannot be told exactly (``without``).  A line found is no longer kept under that id (a
        recall comes once)."""
        msg_id = str(recalled_id or "").strip()
        if not msg_id:
            return None
        with self._lock:
            self._trim(self._clock())
            entry = self._kept.get(msg_id)
            if entry is None or entry["holder"]["chat"] != str(chat or ""):
                return None
            holder = entry["holder"]
            if entry["many"] and entry["piece"] is None:
                return None
            new = without(holder["line"], entry["piece"] if entry["many"] else None, marks)
            if new is None:
                return None
            del self._kept[msg_id]
            return {"holder": holder, "old": holder["line"], "new": new,
                    "gone": entry["piece"] if entry["many"] else holder["line"]}

    def moved(self, found: dict) -> None:
        """The line ``find`` gave is now its ``new`` (the other bubbles of a burst: a later recall of one of them
        finds them so)."""
        with self._lock:
            found["holder"]["line"] = found["new"]

    # ── 2. the deals' marks (prm_meta) ────────────────────────────────────

    def _load(self) -> dict:
        try:
            raw = json.loads(self._store.meta_value(MARKS) or "{}")
        except (ValueError, TypeError):
            raw = {}
        return {str(k): [m for m in v if isinstance(m, dict)] for k, v in (raw if isinstance(raw, dict) else {}).items()
                if str(k).isdigit() and isinstance(v, list)}

    def _save(self, marks: dict) -> None:
        marks = {k: v for k, v in marks.items() if v}
        self._store.set_meta_value(MARKS, json.dumps(marks, ensure_ascii=False, sort_keys=True) if marks else "")

    def _live(self, marks: list, now: float) -> list:
        return [m for m in marks if now - float(m.get("at") or 0) <= MARK_SEC][-MARKS_MAX:]

    def mark(self, deal_id: int, *, at: float, known: bool, said: Optional[float] = None, pairs=(),
             waybills=()) -> None:
        """Her recall at ``at`` on the deal: ``known`` (the line taken back, said at ``said``; ``pairs`` the job texts'
        blocks ``[old, new]``, masked as the jobs have them; ``waybills``: the numbers like a waybill in it) or not."""
        now = self._clock()
        item = {"at": float(at), "known": bool(known)}
        if known:
            item["said"] = float(said or at)
            item["pairs"] = [[str(o), str(n)] for o, n in pairs if o][:4]
            item["waybills"] = [str(w) for w in waybills][:WAYBILLS_MAX]
        with self._lock:
            marks = self._load()
            key = str(int(deal_id))
            marks[key] = self._live([*marks.get(key, []), item], now)
            self._save(marks)

    def marks(self, deal_id: int) -> list:
        with self._lock:
            return self._live(self._load().get(str(int(deal_id)), []), self._clock())

    def clean(self, deal_id: int, text: str) -> str:
        """A job's text (her lines carried from a draft put out of date, a job that gave no draft) with every block
        her recalls took out of the deal's jobs taken out here too."""
        text = str(text or "")
        if not text:
            return text
        for m in self.marks(deal_id):
            for old, new in m.get("pairs") or []:
                while True:
                    text, changed = replaced(text, old, new)
                    if not changed:
                        break
        return text

    def seen(self, deal_id: int) -> None:
        """An operator decided on one of her drafts (her recall's notice is seen to): the recalls the bot could not
        place are no longer told to the jobs; the known ones stay (their blocks, their waybills)."""
        with self._lock:
            marks = self._load()
            key = str(int(deal_id))
            if not any(not m.get("known") for m in marks.get(key, [])):
                return
            marks[key] = [m for m in marks[key] if m.get("known")]
            self._save(marks)

    def purge(self, deal_id: int) -> None:
        """The deal's 8.2 clean-up: its marks go."""
        with self._lock:
            marks = self._load()
            if marks.pop(str(int(deal_id)), None) is not None:
                self._save(marks)

    def job_meta(self, deal_id: int) -> list:
        """What a draft job (``meta.recall``) and the brain's request (``state.recall``) are told of her recalls, newest
        last: ``{"at", "known"}`` and, known, ``said`` (when the line taken back was written) and ``waybills``.  [] for
        none (no key then)."""
        out = []
        for m in self.marks(deal_id)[-META_MAX:]:
            item = {"at": float(m["at"]), "known": bool(m.get("known"))}
            if item["known"]:
                item["said"] = float(m.get("said") or m["at"])
                item["waybills"] = [w for w in m.get("waybills") or [] if isinstance(w, str)][:WAYBILLS_MAX]
            out.append(item)
        return out


def note_words(at: float, said: Optional[float] = None, known: Optional[bool] = None) -> str:
    """What the recall note (``service.recall_note``) adds after its time: which line it was and that it is out of the
    later drafts (``known``), that the bot cannot tell which (``known`` False), nothing (None: as before)."""
    if known is True:
        return f"：撤回的是 {_hm(said)[-5:]} 那一句，已从她的话里拿掉"
    if known is False:
        return "：认不出撤回的是哪一句，之前她发的单号、号码先别照着办"
    return ""
