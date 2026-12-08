"""取图排队 (PRM_PICTURE_FETCH, 2026-12-08; off by default): a picture is fetched from the moment it arrives, not when a
task happens to need it, by ONE loop that escalates and retries until the full file is on disk.

Why (src/prm/picture_ledger.py's docstring has the measurements): WeChat 4.x writes only a thumbnail when a picture
message arrives and the full file once the bubble is SHOWN on the PC's screen (a forwarded 聊天记录's pictures once the
record is opened).  Until now a picture was looked for when a draft or a 「做事」 task needed it, the window opened at
most twice (PRM_OPEN_PICTURES), then a person was asked.

The queue (``_entries``, kept in prm_meta STATE: a restart keeps it and its tries).  A picture message, or a forwarded
聊天记录 holding pictures, read in a chat the bot drafts for (PrmService ``_may_open``: a registered creator's private
chat, a group it drafts in, the boss's private chat while PRM_BOSS_PREMISE is on) is queued at once, on whatever thread
reads it, without a look and without the window (``heard``: PrmService ``handle`` / ``_group_message``, whether a draft
or a task needs it or not), and so is one a look finds missing (``missing``: the ledger's ``on_missing``, e.g. a record
of the boss's private chat).  A picture message only when its message names its file (``media_names``: the looks are by
that name, never by time).  Its file found by anybody (the ledger's ``on_found``) or by the loop: out of the queue, and
「做事」 looks at once (Tasks ``look_now``: its ``_look_again`` / ``_look_kept`` move the task that waits for it, the
paths that exist).  Why prm_meta and not the ledger's table: an entry keeps what a look by name needs (MSG_KEPT: WeChat's
names of the file, the account's folder), which the ledger never holds, and the queue changes every minute while the
ledger is a log.

The ladder (PRM's sender thread, ``PrmService.tick``, outside every lock: the looks by name before 「做事」's round,
``sweep_looks``; the window rungs at the end of the tick, ``sweep_window``, after every reply, ack and line it sends;
never more than TICK_SEC of it):

  a. looks by name, nothing touched: NAME_SOON after it was queued (the file is often a second late), then every
     NAME_EVERY for NAME_FAST_SEC, then every NAME_SLOW_EVERY; at most LOOKS_MAX a round;
  b. its chat opened in the window (the send path's navigation: ``PictureOpening.chat_rung``, src/wechat/chat_chores.py
     ``show_chat``) so the bubbles on screen download: one opening serves every queued picture of that chat;
  c. one still missing clicked (``open_chat_picture``: scrolls to it, clicks it) — ``PictureOpening.click_rung``;
  d. a record opened (``open_record_pictures``: one opening serves all its pictures).

Window rungs only with PRM_OPEN_PICTURES on too (that switch stays the permission to drive the window for pictures),
never on a blocked thread, never while an approved reply, an ack or a line for the admin waits to be sent (it goes
first: the rest of the round is the next one's), a rung only when it fits the round (CHAT_COST_SEC / CLICK_COST_SEC),
and in a chat a person has (人工接管, 暂停) only for a picture a waiting 「做事」 task needs (fix round 2026-12-08: an
operator may be typing on this PC; the looks by name go on).  A cap that refuses (the gap after a click, the hour's
clicks, the gap after a chat opening) ends the round: the caps are global, every other picture would be refused too.  A window attempt is due WINDOW_AT
after it was queued (at once, +2 min, +15 min, +2 h; the loop's first not before FIRST_WINDOW_SEC: the path that read it
may open it at once itself), its turn the queue's whoever makes it (``refusal`` / ``claim`` / ``release``: PictureOpening
asks it for a queued picture, so an on-demand opening — a draft's, a task's before its preparation, ``wrap_record`` — is
the queue's attempt and never a second one); an answer of the backend before the window was touched (NOT_TOUCHED) costs
no try (asked again UNTOUCHED_SEC later).  Caps: PictureOpening's GAP_SEC / PER_HOUR for clicks, CHAT_GAP_SEC /
CHAT_PER_HOUR for chat openings.  END_SEC after the message (Tasks.LOOK_SEC) it is given up (the ledger says ENDED);
so is one when the queue is full (QUEUE_MAX: the least needed first, FULL), a record the backend cannot read any more
(out of the rows it reads: GONE_LOOKS looks in a row, UNREADABLE), and after UNTOUCHED_MAX answers in a row that did not
touch the window its window attempts end (the looks go on).  A claim never stays: its release in a ``finally``
(PictureOpening ``_run``), and one older than BUSY_MAX_SEC counted as made.  A value kept that does not read as an entry
(``_entry``) is dropped with one warning, and an entry whose handling raises is dropped, never tried every round.
Order: a picture a waiting 「做事」 task needs (Tasks ``wanted_pictures``), then one a draft / task / premise looked for,
then any; newest first; a chat's pictures together.  The admin is told nothing new; the log a chat's first 8
characters, a step, a count, a reason; a cap that refuses is said when it starts and when it ends.  Off (the default),
and on the Mac's edge side: nothing of it at all.  A 「做事」 preparation that needs a queued picture whose first window
attempt has not run waits for it, OPEN_HOLD_SEC at most (Tasks ``_open_lost`` with ``first_pending``): the admin is not
told 「没到这台电脑上」 before the window had its go.
"""

from __future__ import annotations

import json
import logging
import threading
import time
from typing import Callable, Optional

from ..edge import text as edge_text
from ..relay.attachments import attachment_kind
from . import picture_ledger as pl
from . import picture_text

logger = logging.getLogger(__name__)

STATE = "picture_fetch"         # prm_meta: {"entries": {key: entry}}
NAME_SOON = (1, 3, 8, 20)       # rung a: looks this long after it was queued (the file is often a second late) …
NAME_EVERY = 60                 # … then every minute
NAME_FAST_SEC = 3600            # … for the first hour,
NAME_SLOW_EVERY = 600           # … then every 10 minutes
WINDOW_AT = (0, 120, 900, 7200)  # window attempts this long after it was queued: at once, +2 min, +15 min, +2 h
FIRST_WINDOW_SEC = 10           # the loop's first not before this (the path that read it may open it first)
UNTOUCHED_SEC = 600             # a backend answer before the window was touched (NOT_TOUCHED): again this much later
UNTOUCHED_MAX = 3               # ... so many in a row: no more window attempts for it (the looks go on)
BUSY_MAX_SEC = 600              # a claim this old was never released (it raised): counted as made, the turn free again
END_SEC = 48 * 3600             # given up this long after the message (Tasks.LOOK_SEC)
TICK_SEC = 30                   # a round of the loop on the sender thread at most (Tasks._open_lost's bound)
CHAT_COST_SEC = 10              # what rung b is reckoned to take (started only when it fits the round)
CLICK_COST_SEC = 25             # ... rungs c and d (the chat, the click, the viewer's FILE_WAIT_SEC)
CHAT_WAIT_SEC = 3.0             # rung b: the files waited for with the chat open
LOOKS_MAX = 20                  # rung a: pictures looked for a round (a record's each one; a chat's walked once)
QUEUE_MAX = 300                 # entries kept (the least needed, the oldest, go first)
WANTED_SEC = 30                 # what the tasks wait for, asked this often at most
RECORD_PLACES_MAX = 20          # a record's pictures queued at most (a task's files: the 12-07 record had 10)
GONE_LOOKS = 5                  # a record the backend no longer reads at all (out of its latest rows): so many looks …
GONE_AFTER_SEC = 600            # … and this long after it was queued: given up (UNREADABLE)
# What a look by name needs of a picture message (src/prm/tasks.py MSG_KEPT: WeChat's names of its file, never a word)
MSG_KEPT = ("message_id", "chat_id", "sender_id", "msg_type", "timestamp", "is_group", "media_names", "media_hint",
            "media_base_dir", "media_path")


def switch_on(config) -> bool:
    """PRM_PICTURE_FETCH on, and the copilot on Windows (never the Mac's edge side: the ledger's ``ledger_on``)."""
    return (str(getattr(config, "prm_picture_fetch", "off") or "off").strip().lower() == "on"
            and pl.ledger_on(config))


def _key(kind: str, chat: str, message_id: str) -> str:
    return f"{'r' if kind == 'record' else 'm'} {chat} {message_id}"


def _num(value) -> Optional[float]:
    return float(value) if isinstance(value, (int, float)) and not isinstance(value, bool) else None


def _entry(key, raw) -> Optional[dict]:
    """A kept value read as an entry, every field checked and of its type (a value written by hand, by an older run or
    cut short: None, never an entry that raises later)."""
    if not isinstance(raw, dict) or raw.get("kind") not in ("message", "record"):
        return None
    chat, mid = raw.get("chat"), raw.get("id")
    if not isinstance(chat, str) or not chat or not isinstance(mid, str) or not mid or key != _key(raw["kind"], chat, mid):
        return None
    at, until = _num(raw.get("at")), _num(raw.get("until"))
    if at is None or until is None:
        return None
    out = {"kind": raw["kind"], "chat": chat, "id": mid, "at": at, "until": until,
           "written": _num(raw.get("written")) or 0.0,
           "look_next": _num(raw.get("look_next")) if _num(raw.get("look_next")) is not None else at,
           "win_next": _num(raw.get("win_next")) if _num(raw.get("win_next")) is not None else at + FIRST_WINDOW_SEC,
           "busy": _num(raw.get("busy")) or 0.0,
           "need": [str(n) for n in raw.get("need") or [] if isinstance(n, str)] if isinstance(raw.get("need"), list)
           else []}
    for name in ("looks", "wins", "untouched", "none"):
        value = _num(raw.get(name, 0))
        if value is None:
            return None
        out[name] = int(value)
    if raw["kind"] == "message":
        msg = raw.get("msg")
        if (not isinstance(msg, dict) or not isinstance(msg.get("media_names"), list) or not msg["media_names"]
                or str(msg.get("chat_id") or "") != chat or str(msg.get("message_id") or "") != mid):
            return None
        out["msg"] = {k: msg[k] for k in MSG_KEPT if k in msg}
    else:
        places = raw.get("places")
        if not isinstance(places, list) or not places or not all(isinstance(p, str) and p for p in places):
            return None
        out["places"] = places[:RECORD_PLACES_MAX]
    return out


class PictureFetch:
    """The queue and its loop (the module's docstring).  ``service``: PRM's (its store, ``_may_open``, ``_local``,
    ``open_pictures``, ``picture_ledger``, ``tasks``, ``boss_groups.backend``, ``_reply_waiting``, ``_person_has``).
    ``clock`` (this PC's) and ``monotonic`` (the round's time) are seams for tests."""

    def __init__(self, service, config, clock: Callable[[], float] = time.time,
                 monotonic: Callable[[], float] = time.monotonic):
        self.on = switch_on(config)
        self._svc = service
        self._config = config
        self._clock = clock
        self._monotonic = monotonic
        self._lock = threading.RLock()
        self._entries: dict = self._load() if self.on else {}
        self._shown: dict = {}                     # chat -> when rung b last opened it (this PC's clock)
        self._wanted_at: Optional[float] = None    # (``_wanted``: asked of the tasks then; what they said)
        self._wanted_cache: set = set()
        self._said = ""                            # (the window's state last said in the log: a cap, a reply first)

    # ── the queue, kept ─────────────────────────────────────────────────────────────────────────────────────────

    def _load(self) -> dict:
        """The entries a run before left, each checked (``_entry``: a malformed one dropped, one warning, nothing of
        its content); a claim in flight when it stopped counts as a try (it may have opened).  Never raises."""
        out: dict = {}
        try:
            raw = json.loads(self._svc.store.meta_value(STATE) or "{}")
            entries = raw.get("entries") if isinstance(raw, dict) else None
            bad = 0 if isinstance(entries, dict) or entries is None else 1
            for k, e in (entries.items() if isinstance(entries, dict) else ()):
                entry = _entry(k, e)
                if entry is None:
                    bad += 1
                    continue
                if entry["busy"]:
                    entry["busy"] = 0.0
                    self._counted(entry)
                out[str(k)] = entry
            if bad:
                logger.warning("PRM: 取图排队: %d kept value(s) of the queue did not read as pictures: dropped", bad)
        except Exception:
            logger.warning("PRM: 取图排队: the queue kept could not be read: it starts empty", exc_info=True)
            return {}
        return out

    def _save(self) -> None:
        try:
            self._svc.store.set_meta_value(STATE, json.dumps({"entries": self._entries}, ensure_ascii=False,
                                                             separators=(",", ":")))
        except Exception:
            logger.warning("PRM: 取图排队: the queue could not be kept", exc_info=True)

    def status(self) -> dict:
        with self._lock:
            return {"on": self.on, "queued": len(self._entries),
                    "records": sum(1 for e in self._entries.values() if e["kind"] == "record")}

    def _end(self, ended: list, why: str, said: str) -> None:
        """Entries given up (``[(key, entry)]``, out of the queue already): the ledger told (``why``, each picture still
        missing), one log line.  Never raises."""
        if not ended:
            return
        ledger = getattr(self._svc, "picture_ledger", None)
        for _, e in ended:
            for place in (e.get("places") or [""]):
                try:
                    ledger.note(e["chat"], e["id"], place, step=pl.FETCH_NAME, out=pl.MISSING, why=why, create=False)
                except Exception:
                    pass
        logger.info("PRM: 取图排队: %d picture(s) given up: %s (chats %s)", len(ended), said,
                    ", ".join(sorted({e["chat"][:8] + "…" for _, e in ended}))[:200])

    def _drop(self, key: str, why: str) -> None:
        """An entry out of the queue for good (its handling raised; its chat not drafted for any more)."""
        with self._lock:
            entry = self._entries.pop(key, None)
            if entry is not None:
                self._save()
        if entry is not None and why == pl.ERROR:
            logger.warning("PRM: 取图排队: chat %s…: a queued picture could not be handled: dropped", entry["chat"][:8],
                           exc_info=True)

    # ── what comes in ───────────────────────────────────────────────────────────────────────────────────────────

    def _may(self, chat: str) -> bool:
        try:
            return bool(self._svc._may_open(chat))
        except Exception:
            return False

    def _until(self, written, now: float) -> float:
        """END_SEC after the message, on this PC's clock (WeChat's time made local: PrmService ``_local``)."""
        try:
            local = float(self._svc._local(float(written))) if written else now
        except Exception:
            local = now
        return min(now, local) + END_SEC

    def heard(self, msg: dict) -> None:
        """A line of a chat the bot drafts for (PrmService ``handle`` / ``_group_message``): its picture, or the pictures
        of the 聊天记录 it is, queued at once (no look, no window).  Not one of ours.  Never raises."""
        if not self.on or not isinstance(msg, dict) or msg.get("is_own"):
            return
        try:
            chat, mid = str(msg.get("chat_id") or ""), str(msg.get("message_id") or "")
            if not chat or not mid or not self._may(chat):
                return
            if attachment_kind(msg) == "image":
                self._add_message(msg, "")
                return
            record = edge_text.record_of(msg)
            if record is not None and not record.get("partial"):
                places = [str(n) for n, item in enumerate(record.get("items") or [], 1)
                          if isinstance(item, dict) and str(item.get("text") or "").strip() == picture_text.PICTURE]
                if places:
                    self._add_record(chat, mid, places, msg.get("timestamp"), "")
        except Exception:
            logger.warning("PRM: 取图排队: a line could not be queued", exc_info=True)

    def missing(self, chat: str, message_id: str, place: str, msg: Optional[dict], need: str, written) -> None:
        """The ledger's ``on_missing``: a look found this picture missing (a picture message's, ``msg`` its message; a
        record's ABSENT one, or only its thumbnail): queued when it is not yet.  Never raises."""
        if not self.on or not chat or not message_id:
            return
        try:
            if not self._may(chat):
                return
            if place:
                self._add_record(chat, message_id, [place], written, need)
            elif isinstance(msg, dict):
                self._add_message(msg, need)
        except Exception:
            logger.warning("PRM: 取图排队: a picture could not be queued", exc_info=True)

    def _add_message(self, msg: dict, need: str) -> None:
        names = msg.get("media_names")
        if not isinstance(names, list) or not names or int(msg.get("msg_type") or 0) != 3:
            return                                     # (no name to look by: never one by its time)
        chat, mid = str(msg["chat_id"]), str(msg["message_id"])
        now = self._clock()
        key = _key("message", chat, mid)
        gone: list = []
        with self._lock:
            entry = self._entries.get(key)
            if entry is None:
                until = self._until(msg.get("timestamp"), now)
                if until <= now:
                    return
                entry = self._new("message", chat, mid, now, until, msg.get("timestamp"))
                entry["msg"] = {k: msg[k] for k in MSG_KEPT if k in msg}
                self._need(entry, need)
                gone = self._put(key, entry)
                logger.info("PRM: 取图排队: chat %s…: a picture queued (%d in the queue)", chat[:8], len(self._entries))
                self._save()
            elif self._need(entry, need):
                self._save()
        self._end(gone, pl.FULL, "the queue is full: the least needed went")

    def _add_record(self, chat: str, mid: str, places: list, written, need: str) -> None:
        now = self._clock()
        key = _key("record", chat, mid)
        gone: list = []
        with self._lock:
            entry = self._entries.get(key)
            new = entry is None
            if new:
                until = self._until(written, now)
                if until <= now:
                    return
                entry = self._new("record", chat, mid, now, until, written)
                entry["places"] = []
            room = max(0, RECORD_PLACES_MAX - len(entry["places"]))
            fresh = [str(p) for p in places if str(p) and str(p) not in entry["places"]
                     and not self._found_before(chat, mid, str(p))][:room]
            entry["places"] += fresh
            if not entry["places"]:
                return                                 # (all here already: nothing to queue)
            changed = self._need(entry, need) or bool(fresh)
            if new:
                gone = self._put(key, entry)
            if fresh:
                logger.info("PRM: 取图排队: chat %s…: %d picture(s) of a 聊天记录 queued", chat[:8], len(fresh))
            if changed:
                self._save()
        self._end(gone, pl.FULL, "the queue is full: the least needed went")

    def _found_before(self, chat: str, mid: str, place: str) -> bool:
        ledger = getattr(self._svc, "picture_ledger", None)
        return bool(ledger is not None and ledger.found(chat, mid, place))

    @staticmethod
    def _new(kind: str, chat: str, mid: str, now: float, until: float, written) -> dict:
        return {"kind": kind, "chat": chat, "id": mid, "at": now, "until": until, "written": _num(written) or 0.0,
                "need": [], "looks": 0, "look_next": now + NAME_SOON[0], "wins": 0, "win_next": now + FIRST_WINDOW_SEC,
                "busy": 0.0, "untouched": 0, "none": 0}

    def _put(self, key: str, entry: dict) -> list:
        """The entry in (under ``_lock``); over QUEUE_MAX the least needed go first (nothing a 「做事」 task waits for, no
        path looked for: the oldest of them), then the oldest: ``[(key, entry)]`` of the ones that went (their ledger
        rows: the caller, outside the lock)."""
        self._entries[key] = entry
        if len(self._entries) <= QUEUE_MAX:
            return []
        wanted = self._wanted_cache
        order = sorted((k for k in self._entries if k != key and not self._entries[k].get("busy")),
                       key=lambda k: ((self._entries[k]["chat"], self._entries[k]["id"]) in wanted,
                                      bool(self._entries[k].get("need")), self._entries[k]["at"]))
        gone = []
        for k in order[:len(self._entries) - QUEUE_MAX]:
            gone.append((k, self._entries.pop(k)))
        return gone

    @staticmethod
    def _need(entry: dict, need: str) -> bool:
        """``need`` added to what needed the entry; whether anything was."""
        added = False
        for n in str(need or "").split(","):
            if n and n not in entry["need"]:
                entry["need"].append(n)
                added = True
        return added

    def found(self, chat: str, message_id: str, place: str = "") -> None:
        """Its file is on this PC (the ledger's ``on_found``, or the loop's look): out of the queue; 「做事」 looks at
        once (Tasks ``look_now``).  Never raises."""
        if not self.on:
            return
        try:
            gone = None
            with self._lock:
                if place:
                    entry = self._entries.get(_key("record", chat, message_id))
                    if entry is not None and place in entry["places"]:
                        entry["places"].remove(place)
                        gone = entry
                        if not entry["places"]:
                            self._entries.pop(_key("record", chat, message_id), None)
                else:
                    gone = self._entries.pop(_key("message", chat, message_id), None)
                if gone is not None:
                    self._save()
            if gone is not None:
                waited = bool(gone.get("looks") or gone.get("wins"))
                logger.info("PRM: 取图排队: chat %s…: a picture is on this PC now (%s)", str(chat)[:8],
                            f"{int(gone.get('looks') or 0)} look(s), {int(gone.get('wins') or 0)} window attempt(s)"
                            if waited else "at its first look")
                # (one that waited in the queue: a task may wait for it; one found at its first look never made one wait)
                look_now = getattr(getattr(self._svc, "tasks", None), "look_now", None)
                if waited and callable(look_now):
                    look_now()
        except Exception:
            logger.warning("PRM: 取图排队: a picture found could not be taken out of the queue", exc_info=True)

    # ── the one owner of a queued picture's window tries (PictureOpening asks) ────────────────────────────────

    @staticmethod
    def _entry_key(key: tuple) -> str:
        kind, chat, mid = key
        return _key("record" if kind == "record" else "message", chat, mid)

    def owns(self, key: tuple) -> bool:
        if not self.on:
            return False
        with self._lock:
            return self._entry_key(key) in self._entries

    def _unstick(self, entry: dict, now: float) -> None:
        """A claim older than BUSY_MAX_SEC (its release never came: something raised in between): counted as made, the
        turn free again (under ``_lock``)."""
        if entry.get("busy") and now - float(entry["busy"]) > BUSY_MAX_SEC:
            entry["busy"] = 0.0
            self._counted(entry)
            logger.warning("PRM: 取图排队: chat %s…: a window attempt never said how it went: counted", entry["chat"][:8])
            self._save()

    def _turn_why(self, entry: dict, on_demand: bool, now: float) -> str:
        from .open_pictures import QUEUED_WHY, TRIED_ENOUGH
        self._unstick(entry, now)
        if entry.get("busy"):
            return QUEUED_WHY
        if int(entry.get("wins") or 0) >= len(WINDOW_AT):
            return TRIED_ENOUGH
        if on_demand and not int(entry.get("wins") or 0):
            return ""                                  # (its first attempt at once, by whoever reads it first)
        return "" if now >= float(entry.get("win_next") or 0) else QUEUED_WHY

    def refusal(self, key: tuple, on_demand: bool = True) -> str:
        """"" when a window attempt for this queued picture may be made now (nothing counted), else why not."""
        with self._lock:
            entry = self._entries.get(self._entry_key(key))
            return "" if entry is None else self._turn_why(entry, on_demand, self._clock())

    def claim(self, key: tuple, on_demand: bool = True) -> str:
        """Its turn taken (``refusal``'s check and the mark ``busy`` in one step): "" when taken, else why not."""
        with self._lock:
            entry = self._entries.get(self._entry_key(key))
            if entry is None:
                return ""
            why = self._turn_why(entry, on_demand, self._clock())
            if not why:
                entry["busy"] = self._clock()
                self._save()
            return why

    def first_pending(self, key: tuple) -> bool:
        """Is this picture queued, its first window attempt still to come and possible (PRM_OPEN_PICTURES on, not given
        up for answers that never touched the window)?  A 「做事」 preparation waits for it (OPEN_HOLD_SEC at most)."""
        if not self.on or not getattr(getattr(self._svc, "open_pictures", None), "on", False):
            return False
        what = "open_record_pictures" if key[0] == "record" else "open_chat_picture"
        if not callable(getattr(getattr(self._svc.boss_groups, "backend", None), what, None)):
            return False                               # (a backend that cannot open it: nothing to wait for)
        with self._lock:
            entry = self._entries.get(self._entry_key(key))
            return bool(entry is not None and not int(entry.get("wins") or 0))

    @staticmethod
    def _counted(entry: dict) -> None:
        entry["wins"] = int(entry.get("wins") or 0) + 1
        entry["untouched"] = 0
        wins = entry["wins"]
        entry["win_next"] = (float(entry["at"]) + WINDOW_AT[wins]) if wins < len(WINDOW_AT) else float("inf")

    def release(self, key: tuple, touched: bool) -> None:
        """The attempt made (``touched``: the window was touched: one try, the next WINDOW_AT later) or not (a
        NOT_TOUCHED answer: no try, asked again UNTOUCHED_SEC later; UNTOUCHED_MAX in a row: no more window attempts)."""
        with self._lock:
            entry = self._entries.get(self._entry_key(key))
            if entry is None:
                return
            entry["busy"] = 0.0
            if touched:
                self._counted(entry)
            else:
                entry["untouched"] = int(entry.get("untouched") or 0) + 1
                if entry["untouched"] >= UNTOUCHED_MAX:
                    entry["wins"], entry["win_next"] = len(WINDOW_AT), float("inf")
                    logger.info("PRM: 取图排队: chat %s…: the window could not be used for a picture %d times: its "
                                "looks by name go on, no more window attempts", entry["chat"][:8], UNTOUCHED_MAX)
                else:
                    entry["win_next"] = max(float(entry.get("win_next") or 0), self._clock() + UNTOUCHED_SEC)
            self._save()

    # ── the loop ────────────────────────────────────────────────────────────────────────────────────────────────

    def sweep(self) -> None:
        """A whole round (the looks by name, then the window rungs)."""
        self.sweep_looks()
        self.sweep_window()

    def sweep_looks(self) -> None:
        """The entries past END_SEC given up, the looks by name due (``PrmService.tick``, before 「做事」's round: a file
        found moves its task in the same tick).  Never raises."""
        if not self.on or not self._entries:
            return
        try:
            now = self._clock()
            self._expire(now)
            self._looks(self._order(), now)
        except Exception:
            logger.exception("PRM: 取图排队: the looks failed; again next round")

    def sweep_window(self) -> None:
        """The window rungs due (PRM_OPEN_PICTURES on; ``PrmService.tick``, at its end: after every reply, ack and line
        it sends), TICK_SEC at most.  Never raises."""
        if not self.on or not self._entries:
            return
        started = self._monotonic()
        try:
            self._windows(self._order(), self._clock(), started)
        except Exception:
            logger.exception("PRM: 取图排队: the window round failed; again next round")

    def _expire(self, now: float) -> None:
        with self._lock:
            ended = [(k, e) for k, e in self._entries.items() if now >= float(e["until"]) and not e.get("busy")]
            for k, _ in ended:
                self._entries.pop(k, None)
            if ended:
                self._save()
        self._end(ended, pl.ENDED, f"{END_SEC // 3600} h after the message")

    def _wanted(self) -> set:
        """Tasks ``wanted_pictures``, asked at most once in WANTED_SEC (it reads the live tasks' lines)."""
        now = self._monotonic()
        if self._wanted_at is not None and now - self._wanted_at < WANTED_SEC:
            return self._wanted_cache
        want = getattr(getattr(self._svc, "tasks", None), "wanted_pictures", None)
        got: set = set()
        if callable(want):
            try:
                got = set(want())
            except Exception:
                logger.warning("PRM: 取图排队: the pictures the tasks wait for could not be said", exc_info=True)
        self._wanted_at, self._wanted_cache = now, got
        return got

    def _order(self) -> list:
        """The entries (copies), the ones a waiting 「做事」 task needs first, then the ones a path looked for, newest
        first; a chat's together after its first."""
        wanted = self._wanted()
        with self._lock:
            items = [(k, dict(e)) for k, e in self._entries.items()]
        rank = {k: (0 if (e["chat"], e["id"]) in wanted else 1 if e.get("need") else 2,
                    -float(e.get("written") or e.get("at") or 0)) for k, e in items}
        items.sort(key=lambda ke: rank[ke[0]])
        first: dict = {}
        for n, (k, e) in enumerate(items):
            first.setdefault(e["chat"], n)
        return sorted(items, key=lambda ke: (first[ke[1]["chat"]], rank[ke[0]]))

    # rung a ─────────────────────────────────────────────────────────────────────────────────────────────────────

    def _named(self, entries: list) -> dict:
        """``{message id: picture}`` of these picture messages' full files on this PC now, by their names only, one walk
        of each chat's attach folder for all of them (media ``find_named_image_paths``).  Quiet; never raises."""
        from ..relay.attachments import picture_lookup
        from ..wechat import media
        try:
            with media.quietly():
                return media.find_named_image_paths(picture_lookup(self._config),
                                                    [e.get("msg") or {} for e in entries]) or {}
        except Exception:
            logger.warning("PRM: 取图排队: pictures could not be looked for by their names", exc_info=True)
            return {}

    @staticmethod
    def _full(path) -> bool:
        """A picture handed over that is a full file, not its thumbnail (the ledger's facts)."""
        return bool(path) and not pl.file_facts(str(path)).get("thumb")

    def _message_looked(self, entry: dict, step: str, path: str) -> bool:
        """A picture message's look written (the queue's look at a picture nobody looked at yet is its first look:
        FIRST); True when its full file is here (then out of the queue)."""
        msg = entry.get("msg") or {}
        out = self._svc.picture_ledger.note(entry["chat"], entry["id"], step=None if step == pl.FETCH_NAME else step,
                                            later=step, path=path or "", written=msg.get("timestamp"),
                                            names=msg.get("media_names") or ())
        here = out == pl.FOUND or (not out and self._full(path))
        if here:
            self.found(entry["chat"], entry["id"])
        return here

    def _record_look(self, entry: dict, step: str) -> tuple:
        """One look at a record's pictures still missing (the backend's ``record_picture``: a file proven to be it; only
        its thumbnail is missing, fix round 2026-12-08): ``(the places still missing, whether the backend read none of
        them at all)``.  Found ones out of the queue."""
        look = getattr(self._svc.boss_groups.backend, "record_picture", None)
        if not callable(look):
            return list(entry.get("places") or []), False
        ledger = self._svc.picture_ledger
        left, unread = [], True
        for place in list(entry.get("places") or []):
            try:
                path, diag = look(entry["chat"], entry["id"], place)
            except Exception:
                logger.warning("PRM: 取图排队: a picture of a 聊天记录 could not be looked for", exc_info=True)
                path, diag = None, None
            unread = unread and not path and diag is None
            out = ledger.looked(entry["chat"], entry["id"], place, path, diag,
                                step=None if step == pl.FETCH_NAME else step, later=step, written=entry.get("written"))
            if out == pl.FOUND or (not out and self._full(path)):
                self.found(entry["chat"], entry["id"], place)
            else:
                left.append(place)
        return left, unread

    def _looks(self, order: list, now: float) -> None:
        budget = LOOKS_MAX
        chats: dict = {}
        records: list = []
        for key, entry in order:
            if budget <= 0:
                break
            if now < float(entry["look_next"]) or entry.get("busy"):
                continue
            if not self._may(entry["chat"]):          # (her chat no longer drafted for: stopped, the group let go)
                self._drop(key, "")
                logger.info("PRM: 取图排队: chat %s…: not drafted for any more; its picture(s) left", entry["chat"][:8])
                continue
            budget -= max(1, len(entry.get("places") or [1]))
            if entry["kind"] == "message":
                chats.setdefault(entry["chat"], []).append((key, entry))
            else:
                records.append((key, entry))
        looked = False
        for items in chats.values():
            paths = self._named([e for _, e in items])          # (one walk of the chat's folder for all of them)
            for key, entry in items:
                looked = True
                try:
                    here = self._message_looked(entry, pl.FETCH_NAME, paths.get(entry["id"], ""))
                    self._schedule(key, now, [] if here else [""], False)
                except Exception:
                    self._drop(key, pl.ERROR)
        for key, entry in records:
            looked = True
            try:
                left, unread = self._record_look(entry, pl.FETCH_NAME)
                self._schedule(key, now, left, unread)
            except Exception:
                self._drop(key, pl.ERROR)
        if looked:
            with self._lock:
                self._save()

    def _schedule(self, key: str, now: float, left: list, unread: bool) -> None:
        """The next look of an entry still missing; a record the backend no longer reads at all given up (GONE_LOOKS
        looks in a row, GONE_AFTER_SEC after it was queued: out of the latest rows the backend reads)."""
        gone = []
        with self._lock:
            live = self._entries.get(key)
            if live is None or not left:
                return
            live["looks"] = n = int(live.get("looks") or 0) + 1
            if n < len(NAME_SOON):
                live["look_next"] = float(live["at"]) + NAME_SOON[n]
            elif now - float(live["at"]) < NAME_FAST_SEC:
                live["look_next"] = now + NAME_EVERY
            else:
                live["look_next"] = now + NAME_SLOW_EVERY
            if live["kind"] == "record":
                live["none"] = int(live.get("none") or 0) + 1 if unread else 0
                if live["none"] >= GONE_LOOKS and now - float(live["at"]) >= GONE_AFTER_SEC:
                    gone.append((key, self._entries.pop(key)))
        self._end(gone, pl.UNREADABLE, "its 聊天记录 is no longer read")

    # rungs b, c, d ──────────────────────────────────────────────────────────────────────────────────────────────

    def _fits(self, started: float, cost: float) -> bool:
        return self._monotonic() - started + cost <= TICK_SEC

    def _reply_waits(self) -> bool:
        waits = getattr(self._svc, "_reply_waiting", None)
        try:
            return bool(callable(waits) and waits())
        except Exception:
            return True

    def _person_has(self, chat: str) -> bool:
        has = getattr(self._svc, "_person_has", None)
        try:
            return bool(callable(has) and has(chat))
        except Exception:
            return True

    def _say(self, state: str, text: str = "") -> None:
        """The window's state in the log once when it starts and once when it ends (a cap, a reply first)."""
        if state != self._said:
            if state:
                logger.info("PRM: 取图排队: the window rungs wait: %s", text or state)
            else:
                logger.info("PRM: 取图排队: the window rungs go on")
            self._said = state

    def _windows(self, order: list, now: float, started: float) -> None:
        from .open_pictures import GAP_WHY, HOUR_WHY
        opening = self._svc.open_pictures
        if not getattr(opening, "on", False):
            return                                     # (only PRM_PICTURE_FETCH on: rung a alone)
        due = [(k, e) for k, e in order if self.refusal_of(k, now) == ""]
        if not due:
            return
        if opening._is_blocked():
            self._say("blocked", "not on this thread now")
            return
        wanted = self._wanted()
        for key, entry in due:
            with self._lock:
                live = self._entries.get(key)
                if live is None:
                    continue                           # (found meanwhile: by rung b, or by another path)
                entry = dict(live)
            if self._reply_waits():
                self._say("reply", "a reply waits to be sent: it goes first")
                return
            if (entry["chat"], entry["id"]) not in wanted and self._person_has(entry["chat"]):
                continue                               # (人工接管 / 暂停: only for a picture a task waits for)
            try:
                if entry["kind"] == "message" and float(self._shown.get(entry["chat"]) or 0) < float(entry["win_next"]):
                    if not self._fits(started, CHAT_COST_SEC):
                        return
                    went = self._chat_rung(entry["chat"])
                    if went == "gap":
                        self._say("chat_gap", "another chat opening a moment ago")
                        return
                    with self._lock:
                        if key not in self._entries:
                            continue                   # (the chat's opening brought it)
                if not self._fits(started, CLICK_COST_SEC):
                    return
                why = self._click(key, entry)
            except Exception:
                self._drop(key, pl.ERROR)
                continue
            if why in (GAP_WHY, HOUR_WHY):
                self._say(why, why)                    # (the caps are global: every other one would be refused too)
                return
            if not why:
                self._say("")

    def refusal_of(self, key: str, now: float) -> str:
        """The loop's own check of an entry (``_turn_why`` with no first-attempt exception)."""
        with self._lock:
            entry = self._entries.get(key)
            return "gone" if entry is None else self._turn_why(entry, False, now)

    def _chat_rung(self, chat: str) -> str:
        """Rung b for ``chat``: "touched" (its queued pictures looked at after it), "gap" (another chat opening a moment
        ago: the round ends), "hour" (the hour's chat openings: this attempt goes on to its click), "untouched" (the
        window could not be used: the same)."""
        opening = self._svc.open_pictures
        with self._lock:
            mine = [(k, dict(e)) for k, e in self._entries.items() if e["kind"] == "message" and e["chat"] == chat]
        msgs = [e for _, e in mine]

        def present() -> bool:
            got = self._named(msgs)
            return all(e["id"] in got for e in msgs)

        touched, why = opening.chat_rung(chat, present, wait=CHAT_WAIT_SEC)
        if why == "chat_gap":
            return "gap"
        self._shown[chat] = self._clock()
        ledger = self._svc.picture_ledger
        if not touched:
            logger.debug("PRM: 取图排队: chat %s… not opened (%s)", chat[:8], why)
            for e in msgs:
                ledger.note(chat, e["id"], step=pl.FETCH_CHAT, out=pl.SKIPPED, why=why)
            return "hour" if why == "chat_hour" else "untouched"
        paths = self._named(msgs)
        came = 0
        for key, e in mine:
            try:
                came += int(self._message_looked(e, pl.FETCH_CHAT, paths.get(e["id"], "")))
            except Exception:
                self._drop(key, pl.ERROR)
        logger.info("PRM: 取图排队: chat %s… opened in the window: %d of %d queued picture(s) came (%s)", chat[:8],
                    came, len(mine), why or "?")
        return "touched"

    def _click(self, key: str, entry: dict) -> str:
        """Rung c (a picture clicked) or d (a record opened), its turn claimed through PictureOpening, looked for after:
        "" when it was made, else PictureOpening's refusal."""
        opening = self._svc.open_pictures
        chat, mid = entry["chat"], entry["id"]
        record = entry["kind"] == "record"

        def present() -> bool:
            try:
                if record:
                    look = getattr(self._svc.boss_groups.backend, "record_picture", None)
                    return bool(callable(look)) and all(self._full(look(chat, mid, p)[0])
                                                        for p in entry.get("places") or [])
                return mid in self._named([entry])
            except Exception:
                return False

        present.waited = True                          # type: ignore[attr-defined]  (rung a looked already)
        step = pl.FETCH_RECORD if record else pl.FETCH_CLICK
        tried, ok, why = opening.click_rung("record" if record else "picture", chat, mid, present, step)
        if not tried:
            logger.debug("PRM: 取图排队: chat %s…: not opened (%s)", chat[:8], why)
            return why or "not tried"
        if record:
            left, _ = self._record_look(entry, step)
            came = not left
        else:
            came = self._message_looked(entry, step, self._named([entry]).get(mid, ""))
        logger.info("PRM: 取图排队: chat %s…: %s opened in the window: %s", chat[:8],
                    "a 聊天记录" if record else "a picture", "its file came" if came else "still missing")
        return ""
