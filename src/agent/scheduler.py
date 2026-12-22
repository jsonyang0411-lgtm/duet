"""Quiet hours and the scheduled sends of the WeChat door (P7.2).

Two things live here, and neither of them sends anything:

* the clock rules: ``in_quiet_hours`` (is an automatic message to a creator forbidden right now), ``quiet_end`` /
  ``release_at`` (when a message held back by the quiet hours may go: the end of the window plus a random 60–300 s, so a
  night's worth of replies does not land in one second) and ``parse_deliver_at`` (the time the model wrote for a scheduled
  send: ``YYYY-MM-DD HH:MM`` or ISO, at least a minute and at most seven days ahead);
* the table ``scheduled_sends`` of ``agent.db`` (``Scheduler``): what waits for its time.  ``source`` says why it is there:
  ``quiet_defer`` (an automatic reply the quiet hours held back) or ``operator_schedule`` (a send the operator approved for a
  later time).  A row is ``pending`` until the door's poller claims it (``sending``), then ``sent`` / ``failed``;
  ``cancelled`` when the operator took it back (「取消定时 N」), answered that chat by hand, or switched the automation off.
  A row found ``sending`` at start-up (the process died while the bot had the message) is ``failed`` with a note: nobody can
  say whether it went, and it is never sent a second time by itself.

The delivery itself is the poller's (``watch.py`` through ``outbox.py``); this module has no relay and types nothing.
Thread safety: one connection (WAL, ``busy_timeout`` 30 s) behind one ``RLock``; every method is one short transaction.
The texts and chat names are in ``agent.db`` (0600), as the proposals are; nothing of them is logged.
"""

from __future__ import annotations

import datetime
import json
import os
import random
import re
import sqlite3
import threading
import time
from pathlib import Path
from typing import Any, Callable, Dict, List, Optional, Tuple

QUIET_DEFER, OPERATOR_SCHEDULE = "quiet_defer", "operator_schedule"
SOURCES = (QUIET_DEFER, OPERATOR_SCHEDULE)
PENDING, SENDING, SENT, CANCELLED, FAILED = "pending", "sending", "sent", "cancelled", "failed"
# Older watchers must never pick up a grant-bound message after a rollback.
_DELEGATED = "delegated"
MIN_AHEAD_SEC = 60.0                    # a scheduled send is at least this far ahead ...
MAX_AHEAD_SEC = 7 * 86400.0             # ... and at most this far
DEFAULT_QUIET: Dict[str, Any] = {"enabled": True, "start": "23:00", "end": "08:00", "jitter_sec": [60, 300],
                                 "apply_to": ["auto_send", "auto_ack", "ships"]}
QUIET_KINDS = ("auto_send", "auto_ack", "ships")
JITTER_MAX_SEC = 3600.0
STOPPED_WHY = "程序在发这一条的时候停了：不知道发出去没有，请到微信里看一眼"

SCHEMA = """
CREATE TABLE IF NOT EXISTS delegated_schedules (schedule INTEGER PRIMARY KEY, grant_id TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS scheduled_sends (id INTEGER PRIMARY KEY AUTOINCREMENT, source TEXT NOT NULL,
  bundle INTEGER DEFAULT 0, chat_ref TEXT NOT NULL, chat_name TEXT NOT NULL DEFAULT '', chat_kind TEXT NOT NULL DEFAULT 'private',
  messages TEXT NOT NULL, files TEXT NOT NULL, deliver_at REAL NOT NULL, state TEXT NOT NULL, reason TEXT NOT NULL DEFAULT '',
  created_at REAL NOT NULL, updated_at REAL NOT NULL);
CREATE INDEX IF NOT EXISTS scheduled_sends_due ON scheduled_sends (state, deliver_at);
"""

_HHMM = re.compile(r"^([01]?[0-9]|2[0-3])[:：]([0-5][0-9])$")
_WHEN = re.compile(r"^(\d{4})[-/](\d{1,2})[-/](\d{1,2})[ T](\d{1,2})[:：](\d{2})(?:[:：](\d{2}))?(Z|[+-]\d{2}:?\d{2})?$")


def wall() -> float:
    """The wall clock of this module's defaults (one name, so a test moves every default clock at once)."""
    return time.time()


# ── quiet hours ────────────────────────────────────────────────────────────────────────────────────────────────────

def parse_hhmm(value: Any) -> Optional[int]:
    """``"23:00"`` -> minutes of the day; None when it is not a time of day."""
    found = _HHMM.match(str(value).strip()) if isinstance(value, str) else None
    return int(found.group(1)) * 60 + int(found.group(2)) if found else None


def hhmm(minutes: int) -> str:
    return f"{minutes // 60:02d}:{minutes % 60:02d}"


def quiet_window(cfg: Any) -> Optional[Tuple[int, int]]:
    """``(start, end)`` in minutes of the day when the quiet hours are on and well-formed, else None (a window whose start is
    its end is no window)."""
    if not isinstance(cfg, dict) or not cfg.get("enabled", True):
        return None
    start, end = parse_hhmm(cfg.get("start", DEFAULT_QUIET["start"])), parse_hhmm(cfg.get("end", DEFAULT_QUIET["end"]))
    return None if start is None or end is None or start == end else (start, end)


def _applies(cfg: Any, kind: str) -> bool:
    kinds = cfg.get("apply_to", DEFAULT_QUIET["apply_to"]) if isinstance(cfg, dict) else ()
    return not kind or (isinstance(kinds, (list, tuple)) and kind in kinds)


def in_quiet_hours(now: float, cfg: Any, kind: str = "") -> bool:
    """Is ``now`` (this computer's local time) inside the quiet hours?  ``kind`` (``auto_send`` / ``auto_ack`` / ``ships``):
    only when the configuration applies the quiet hours to it."""
    window = quiet_window(cfg)
    if window is None or not _applies(cfg, kind):
        return False
    start, end = window
    lt = time.localtime(now)
    minute = lt.tm_hour * 60 + lt.tm_min
    return start <= minute < end if start < end else (minute >= start or minute < end)


def quiet_end(now: float, cfg: Any) -> float:
    """The wall time the quiet window ``now`` is in ends (``now`` itself when it is in none)."""
    if not in_quiet_hours(now, cfg):
        return float(now)
    start, end = quiet_window(cfg)
    lt = time.localtime(now)
    minute = lt.tm_hour * 60 + lt.tm_min
    days = 0 if minute < end else 1                    # (a window over midnight, before midnight: it ends tomorrow)
    return time.mktime((lt.tm_year, lt.tm_mon, lt.tm_mday + days, end // 60, end % 60, 0, 0, 0, -1))


def jitter_of(cfg: Any) -> Tuple[float, float]:
    raw = cfg.get("jitter_sec") if isinstance(cfg, dict) else None
    try:
        low, high = float(raw[0]), float(raw[1])
    except (TypeError, ValueError, IndexError, KeyError):
        low, high = float(DEFAULT_QUIET["jitter_sec"][0]), float(DEFAULT_QUIET["jitter_sec"][1])
    low = max(0.0, min(JITTER_MAX_SEC, low))
    return low, max(low, min(JITTER_MAX_SEC, high))


def release_at(now: float, cfg: Any, rand: Optional[Callable[[float, float], float]] = None) -> float:
    """When a message held back at ``now`` may go: the end of the quiet window plus the random jitter."""
    low, high = jitter_of(cfg)
    return quiet_end(now, cfg) + float((rand or random.uniform)(low, high))


def fmt_when(at: float) -> str:
    return time.strftime("%m-%d %H:%M", time.localtime(float(at)))


def parse_deliver_at(value: Any, now: float) -> float:
    """The epoch time of ``YYYY-MM-DD HH:MM`` (this computer's local time) or an ISO time (``2027-01-16T09:00``, with seconds or
    an offset too); ``ValueError`` with a sentence for the model when it is not a time, is not ahead enough, or is too far."""
    text = str(value).strip() if isinstance(value, str) else ""
    found = _WHEN.match(text)
    if not found:
        raise ValueError("deliver_at 写成「YYYY-MM-DD HH:MM」（这台电脑的时间），比如 2027-01-16 09:30；也收 ISO 的写法。")
    year, month, day, hour, minute = (int(found.group(i)) for i in range(1, 6))
    second, zone = int(found.group(6) or 0), found.group(7)
    try:
        if zone:
            offset = datetime.timezone.utc if zone == "Z" else datetime.timezone(
                (1 if zone[0] == "+" else -1) * datetime.timedelta(hours=int(zone[1:3]), minutes=int(zone[-2:])))
            at = datetime.datetime(year, month, day, hour, minute, second, tzinfo=offset).timestamp()
        else:
            datetime.datetime(year, month, day, hour, minute, second)          # (a 13th month, a 30th of February: refused)
            at = time.mktime((year, month, day, hour, minute, second, 0, 0, -1))
    except (ValueError, OverflowError):
        raise ValueError("deliver_at 不是一个真的时间：照「YYYY-MM-DD HH:MM」再写一次。") from None
    if at < now + MIN_AHEAD_SEC:
        raise ValueError(f"deliver_at（{fmt_when(at)}）已经过了，或者不到 1 分钟以后：定时至少要晚 1 分钟；现在就发用 propose_wechat_send。")
    if at > now + MAX_AHEAD_SEC:
        raise ValueError("deliver_at 太远了：定时最多排到 7 天以后。")
    return float(at)


# ── the table ──────────────────────────────────────────────────────────────────────────────────────────────────────

class Scheduler:
    """``scheduled_sends`` of ``agent.db``.  It keeps and hands out rows; it never sends."""

    def __init__(self, settings: Any, clock: Optional[Callable[[], float]] = None) -> None:
        self._now = clock or (lambda: wall())
        self._lock = threading.RLock()
        path = Path(settings.db_file)
        path.parent.mkdir(parents=True, exist_ok=True)
        os.close(os.open(str(path), os.O_RDWR | os.O_CREAT, 0o600))
        try:
            os.chmod(str(path), 0o600)
        except OSError:
            pass
        self._db = sqlite3.connect(str(path), isolation_level=None, check_same_thread=False, timeout=30.0)
        self._db.row_factory = sqlite3.Row
        self._db.execute("PRAGMA busy_timeout = 30000")
        self._db.execute("PRAGMA journal_mode = WAL")
        with self._lock:
            self._db.executescript(SCHEMA)

    def now(self) -> float:
        return float(self._now())

    def _q(self, sql: str, *args) -> list:
        with self._lock:
            cur = self._db.execute(sql, args)
            return cur.fetchall() if cur.description else [cur.rowcount]

    @staticmethod
    def _row(row: Any) -> dict:
        d = dict(row)
        if d["state"] == _DELEGATED:
            d["state"] = PENDING
        for column in ("messages", "files"):
            try:
                d[column] = json.loads(d[column])
            except ValueError:
                d[column] = []
        return d

    # ── what goes in ──
    def add(self, source: str, chat_ref: str, chat_name: str, messages: List[str], files: List[dict], deliver_at: float,
            bundle: int = 0, chat_kind: str = "private", *, delegation: str = "") -> int:
        if source not in SOURCES:
            raise ValueError(f"unknown source: {source!r}")
        now = self.now()
        with self._lock, self._db:
            self._db.execute("BEGIN IMMEDIATE")
            cur = self._db.execute(
                "INSERT INTO scheduled_sends (source, bundle, chat_ref, chat_name, chat_kind, messages, files, deliver_at, state,"
                " created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
                (source, int(bundle or 0), str(chat_ref), str(chat_name or ""), "group" if chat_kind == "group" else "private",
                 json.dumps([str(m) for m in messages], ensure_ascii=False),
                 json.dumps([{k: f.get(k) for k in ("path", "sha256", "size")} for f in files or [] if isinstance(f, dict)],
                            ensure_ascii=False), float(deliver_at), _DELEGATED if delegation else PENDING, now, now))
            if delegation:
                self._db.execute("INSERT INTO delegated_schedules VALUES(?,?)", (cur.lastrowid, delegation))
            return int(cur.lastrowid)

    def _grant_for(self, row_id):
        rows = self._q("SELECT grant_id FROM delegated_schedules WHERE schedule=?", row_id)
        return rows[0][0] if rows else ""

    # ── what is read ──
    def get(self, row_id: int) -> Optional[dict]:
        rows = self._q("SELECT * FROM scheduled_sends WHERE id = ?", int(row_id))
        return self._row(rows[0]) if rows else None

    def pending(self, chat_ref: Optional[str] = None, source: Optional[str] = None) -> List[dict]:
        """What still waits, soonest first."""
        sql, args = "SELECT * FROM scheduled_sends WHERE state IN (?,?)", [PENDING, _DELEGATED]
        for column, value in (("chat_ref", chat_ref), ("source", source)):
            if value is not None:
                sql += f" AND {column} = ?"
                args.append(value)
        return [self._row(r) for r in self._q(sql + " ORDER BY deliver_at, id", *args)]

    def due(self, now: Optional[float] = None, limit: int = 20) -> List[dict]:
        at = self.now() if now is None else float(now)
        return [self._row(r) for r in self._q("SELECT * FROM scheduled_sends WHERE state IN (?,?) AND deliver_at <= ?"
                                              " ORDER BY deliver_at, id LIMIT ?", PENDING, _DELEGATED, at, int(limit))]

    def next_at(self) -> Optional[float]:
        rows = self._q("SELECT MIN(deliver_at) FROM scheduled_sends WHERE state IN (?,?)", PENDING, _DELEGATED)
        return float(rows[0][0]) if rows and rows[0][0] is not None else None

    # ── what changes a row (each a compare-and-set on its state) ──
    def _move(self, row_id: int, was: str, state: str, reason: Optional[str] = None, deliver_at: Optional[float] = None) -> bool:
        if PENDING in (was, state) and self._grant_for(row_id):
            was = _DELEGATED if was == PENDING else was
            state = _DELEGATED if state == PENDING else state
        sets, args = ["state = ?", "updated_at = ?"], [state, self.now()]
        if reason is not None:
            sets.append("reason = ?")
            args.append(str(reason)[:300])
        if deliver_at is not None:
            sets.append("deliver_at = ?")
            args.append(float(deliver_at))
        return self._q(f"UPDATE scheduled_sends SET {', '.join(sets)} WHERE id = ? AND state = ?", *args, int(row_id), was)[0] == 1

    def claim(self, row_id: int, *, require_trust: bool = False, versions=None, daily_check=None) -> bool:
        """``pending`` -> ``sending``, committed BEFORE the bot is given the message: a row is handed over by one caller only."""
        from .requirements import version
        from .watch_instance import grant
        with self._lock, self._db:
            self._db.execute("BEGIN IMMEDIATE")
            if any(version(self._db, src) != rev for src, rev in (versions or {}).items()):
                return False
            token = self._grant_for(row_id)
            if token.startswith("daily:"):
                if not daily_check or not daily_check(self._db, token):
                    return False
            elif token and token != grant():
                return False
            if require_trust:
                return self._q("UPDATE scheduled_sends SET state=?,updated_at=? WHERE id=? AND state=? AND EXISTS "
                               "(SELECT 1 FROM trust_attempts a JOIN trust_levels l ON l.unit=a.unit "
                               "WHERE a.schedule=? AND l.phase='auto')", SENDING, self.now(), row_id, PENDING, row_id)[0] == 1
            return self._move(row_id, PENDING, SENDING)

    def settle(self, row_id: int, state: str, reason: str = "") -> bool:
        """``sending`` -> ``sent`` / ``failed``."""
        if state not in (SENT, FAILED):
            raise ValueError(f"not a final state: {state!r}")
        return self._move(row_id, SENDING, state, reason)

    def put_back(self, row_id: int, deliver_at: float, reason: str = "") -> bool:
        """``sending`` -> ``pending`` again at a later time: nothing was handed over (the bot was away)."""
        return self._move(row_id, SENDING, PENDING, reason, deliver_at)

    def postpone(self, row_id: int, deliver_at: float) -> bool:
        return self._move(row_id, PENDING, PENDING, None, deliver_at)

    def drop(self, row_id: int, reason: str) -> bool:
        """``pending`` -> ``failed``: it can no longer go (the chat is gone, it is long past its time)."""
        return self._move(row_id, PENDING, FAILED, reason)

    def cancel(self, row_id: int, reason: str) -> Optional[dict]:
        """A waiting row taken back; the row as it was, or None when it does not wait any more."""
        with self._lock:
            row = self.get(row_id)
            return row if row is not None and self._move(row_id, PENDING, CANCELLED, reason) else None

    def cancel_chat(self, chat_ref: str, reason: str, source: Optional[str] = QUIET_DEFER) -> List[dict]:
        """Every waiting row for one chat (of ``source``; None: of any source) taken back; the rows."""
        with self._lock:
            return [row for row in self.pending(chat_ref, source) if self._move(row["id"], PENDING, CANCELLED, reason)]

    def cancel_source(self, source: str, reason: str) -> List[dict]:
        with self._lock:
            return [row for row in self.pending(None, source) if self._move(row["id"], PENDING, CANCELLED, reason)]

    def recover(self, reason: str = STOPPED_WHY) -> List[dict]:
        """At start-up: what an earlier process left ``sending`` is ``failed`` (it may have gone: never sent again by itself)."""
        with self._lock:
            rows = [self._row(r) for r in self._q("SELECT * FROM scheduled_sends WHERE state = ?", SENDING)]
            return [row for row in rows if self._move(row["id"], SENDING, FAILED, reason)]
