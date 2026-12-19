"""agent 模式的事件清单 (AGENT_MODE, 2026-12-09): the agent (src/agent, a process beside the bot) learns WHEN something new was said in a
chat by long-polling a small feed the bot keeps, and reads the chat itself through 读聊天 (src/relay/peek.py).

    GET /relay/events?after=<id>&wait=<0..25>&limit=<1..200>
        -> {"events": [{"id", "ref", "kind", "who", "at", "n", "created", "late"?}], "last": <highest id so far>, "first": <oldest id kept>,
            "now": <this bot's clock when it answered>}
           ``first`` is ``last + 1`` while nothing is kept.  ``"dropped": true`` is added when ``after < first - 1``: events
           between the agent's cursor and ``first`` were deleted (too old, or past the row limit) before it fetched them: it
           must scan its chats again (``GET /relay/chats``) instead of trusting the feed alone.
           {"events": [], "last": <it>, "reset": true, "now": <the bot's clock>}   ``after`` is larger than ``last``: the agent's
                                                          cursor comes from another database (this one was made new): start again from ``last``
           400 a number that is none;  401 a wrong token (every relay route);  404 the switch off, as an unknown path

An event is ONLY: ``id`` (increasing, never used twice), ``ref`` (a chat's handle of 读聊天: 12 hex characters, never its id),
``kind`` (``private`` | ``group``), ``who`` (``other``: someone else's words; ``me``: this account's own line, an operator's
hand included; ``agent``: a message the agent itself had the bot send through the send door (src/relay/agent_send.py), read
back as an own line; ``system``: one of WeChat's own lines: a recall, a 拍一拍, a join), ``at`` (WeChat's time of the line, whole
seconds), ``n`` (how many lines it stands for), ``created`` (the time of its LAST line on THIS BOT'S OWN clock, a float; ``now``
of the answer is the same clock, so ``now - created`` is how long ago the bot heard it, whatever the other clocks say: the
agent judges how old an operator's line is by that and by nothing of WeChat's ``at``, which is only for display), and ``late``
(``true`` only when it is there, never ``false``: some line of it reached the bot hours after WeChat dated it, see below).  No text, no
name, no wxid, no message id: what was said is read from the chat.

LATE LINES (the one case ``created`` cannot see: WeChat on this computer was offline for hours and syncs back, and an approval the
operator typed 13 hours ago is heard NOW).  For every line the bot computes ``gap = created - at`` (its own clock minus WeChat's time of
the line: the constant offset between the two clocks plus how late the line came).  The reference is the ``floor``, the MINIMUM gap of
the TRUSTED events of the last ``FLOOR_SEC`` (24 h; kept per row, so it survives a restart; cached, the table is read again only when the
row that gave it is 24 h old).  A line is ``late`` when ``gap - floor > LATE_SEC`` (10 min); an event is late when ANY of its lines was.
A late line only has a LARGER gap, so late lines never move the floor.  No trusted event in the last 24 h (the first line, or a bot that
was idle for a day): nothing to compare with, not late.  This only ever makes an approval be refused, never accepted.
One bad stamp must not poison the floor (a line dated in the future would make every later line look late for a day): a gap more than
``SUSPECT_SEC`` (2 min) BELOW the floor is not believed at once, the event is kept as not trusted and as the candidate; a second event within
``CONFIRM_SEC`` (10 min) whose gap is within ``SUSPECT_SEC`` of the candidate's confirms it (the computer's clock really changed): both are
trusted and the floor goes down.  A clock that jumps FORWARD makes every line late until the floor's 24 hours are over (the safe side).

An own line is ``agent`` when the door told the feed, just before it sent, to expect it (``expect``: the chat, the normalised
words or the kind of file) and the line of that chat read back matches within EXPECT_SEC (each expectation matches once, the
oldest first; the time is the feed's own clock when the line is heard, not WeChat's, whose clock may differ from this
computer's).  Else it is ``me``.

Lines of one chat from one ``who`` within FOLD_SEC seconds are one event (``n`` grows) as long as the agent has not fetched it
yet (a fetch answered it, or its ``after`` was past it): a fetched event is never changed, so the agent's cursor cannot miss a
line.  Only chats that are the agent's (``admits_chat``, by the chat's id: the chat is in WeChat's session list and the read
switch allows the name it has there -- the lookup 读聊天 and the send door make too, so the three agree on every chat; the
message's own name, which the poll loop may spell otherwise, plays no part): ``record`` says no for another.

The feed is its own SQLite file in the bot's data folder (``agent_events.db``, 0600, refs only), kept FOR 7 days and at most
KEEP_ROWS rows (past that the older rows of chats that have a newer one go first, so a quiet chat's one event outlives a busy
chat's many; only then the oldest of all); a restart keeps it.  Feeding it: the route step ``agent`` (src/routing/steps.py: other people's lines and
WeChat's own) and the backend's own-line feed (``WcdbBackend.set_own_line_feed``, set by src/bot.py ``_wire_agent_events``: every
line of this account's own in any chat the poll loop reads, whether or not PRM is on).

Nothing of a text, a name or a wxid is logged: refs' first 8 characters, ids and counts.
"""

from __future__ import annotations

import itertools
import logging
import os
import re
import sqlite3
import tempfile
import threading
import time
from collections import OrderedDict, deque
from pathlib import Path
from typing import Callable, Optional

from ..edge import text as edge_text
from . import peek

logger = logging.getLogger(__name__)

FEATURE = "agent_events:1"          # in GET /relay/health ``features`` while the feed is on (ClaudeRelay.enable_agent_events)
PATH = "/relay/events"
KINDS = ("private", "group")
WHOS = ("other", "me", "agent", "system")

FOLD_SEC = 3                        # lines of one chat and one ``who`` this close are one event, while nobody fetched it
KEEP_SEC = 7 * 24 * 3600            # events older than this are deleted
KEEP_ROWS = 20_000                  # ... and no more than this many are kept (the oldest go first)
HOUSEKEEPING_SEC = 60               # the time-based clean-up runs at most this often
WAIT_MAX = 25.0
LIMIT_DEFAULT, LIMIT_MAX = 100, 200
EXPECT_SEC = 120                    # an own line this soon after the door told the feed it would send it is the agent's
EXPECT_MAX = 200                    # expectations kept per chat (the oldest go first)
LATE_SEC = 600                      # a line whose gap is this much above the floor is late
SUSPECT_SEC = 120                   # a gap this far below the floor is not believed at once (and a second one this close to it confirms it)
CONFIRM_SEC = 600                   # ... the second one has to come within this long
FLOOR_SEC = 24 * 3600               # events older than this do not count for the floor
OWN_SEEN_ROWS = 2000                # own rows remembered, so a row handed on twice is one event
DEAD_AFTER_SEC = 300                # no poll for this long while events wait: nobody is answering (``outage_due``)
DEAD_NOTICE = ("Agent 已经 5 分钟没来取新消息了，这段时间达人的消息没人处理：请看一下 Agent 的窗口；"
               "要先回到旧流程，把 AGENT_MODE 关掉重启机器人")

_SCHEMA = """
CREATE TABLE IF NOT EXISTS agent_events (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    ref TEXT NOT NULL,
    kind TEXT NOT NULL,
    who TEXT NOT NULL,
    at INTEGER NOT NULL,
    n INTEGER NOT NULL DEFAULT 1,
    created REAL NOT NULL,
    gap REAL,
    trusted INTEGER NOT NULL DEFAULT 0,
    late INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS agent_events_ref ON agent_events(ref, id);
"""


# ── the switch ────────────────────────────────────────────────────────────

def wanted(config) -> bool:
    """AGENT_MODE is on in the settings (whether it counts: ``problem``)."""
    return str(getattr(config, "agent_mode", "off") or "off") == "on"


def problem(config) -> str:
    """Why the feed stays off although AGENT_MODE is on ("" when nothing in the settings stops it): no relay, the Mac's edge
    side (no WeChat database to hear chats from), PRM_EDGE (the Mac's business service answers the chats), or no 读聊天 switch
    (the chats the agent hears are the ones it may read)."""
    if str(getattr(config, "claude_relay", "off") or "off") != "on":
        return "CLAUDE_RELAY is off"
    if str(getattr(config, "wechat_backend", "") or "") == "edge":
        return "this is the Mac's edge side (WECHAT_BACKEND=edge): there is no WeChat database here to hear chats from"
    if str(getattr(config, "prm_edge", "off") or "off") == "on":
        return "PRM_EDGE is on: the Mac's business service answers the chats the agent would hear"
    if peek.setting(config) is None:
        return "CLAUDE_RELAY_READ_CHATS is off: the agent hears only the chats it may read"
    return ""


def paths(config) -> str:
    """The feed's database, next to the relay's database (the bot's data folder); an in-memory relay (tests): in memory."""
    db = str(getattr(config, "claude_relay_db", ":memory:") or ":memory:")
    if db == ":memory:":
        return ":memory:"
    return str(Path(db).resolve().parent / "agent_events.db")


def is_system_line(msg: dict) -> bool:
    """One of WeChat's own lines in a chat (a recall, 拍一拍, a red packet notice, a join): nobody's words.  (A group line
    without a sender is WeChat's too.)"""
    if msg.get("is_system_join") or edge_text.is_notice(msg):
        return True
    return bool(msg.get("is_group", True)) and not str(msg.get("sender_id") or "").strip()


_QUOTE_PREFIX = re.compile(r"^\s*wxid_[a-zA-Z0-9]+:\s*")
_IMAGE_SUFFIXES = (".jpg", ".jpeg", ".png", ".bmp", ".webp", ".heic", ".heif", ".tif", ".tiff")
_VIDEO_SUFFIXES = (".mp4", ".mov", ".m4v", ".avi", ".wmv", ".mkv", ".flv", ".3gp")


def norm(text) -> str:
    """The words of a line as the PRM compares what it sent with what WeChat shows (``prm.service._norm``): white space
    folded.  (Written here, not imported: src/prm imports src/relay.  tests/test_agent_events.py keeps the two the same.)"""
    return " ".join(str(text or "").split())


def file_kind(name) -> str:
    """What WeChat shows a file the bot pastes into a chat as, by its name (``prm.service.file_kind``): ``image``, ``gif``,
    ``video`` or ``file``."""
    suffix = Path(str(name or "")).suffix.lower()
    if suffix == ".gif":
        return "gif"
    if suffix in _IMAGE_SUFFIXES:
        return "image"
    if suffix in _VIDEO_SUFFIXES:
        return "video"
    return "file"


def own_file_fits(kind: str, msg: dict) -> bool:
    """Can this own line be a file of ``kind`` (``file_kind``) the bot sent (``prm.service.own_file_fits``): a picture (type 3) is
    an image's or a GIF's, a sticker (47) a GIF's, a video (43) a video's, a file (49) a file's, or an image's or video's WeChat
    sent as a file (its name says so); a voice message, a link, a card … never."""
    msg_type = edge_text.msg_type_of(msg)
    if msg_type == 3:
        return kind in ("image", "gif")
    if msg_type == 47:
        return kind == "gif"
    if msg_type == 43:
        return kind == "video"
    if msg_type == 49:
        name = str(msg.get("file_name") or "").strip()
        if name:
            return kind in ("file", file_kind(name))
        special = msg.get("special") if isinstance(msg.get("special"), dict) else {}
        return kind == "file" and str(special.get("type") or "") in ("", "6")
    return False


def _number(query: dict, key: str, default, low, high, cast=int):
    """A query parameter as a number in [low, high]; ``default`` when it is not there; None when it is no number."""
    raw = (query.get(key) or [""])[0].strip()
    if not raw:
        return default
    try:
        value = cast(raw)
    except ValueError:
        return None
    if value != value or value in (float("inf"), float("-inf")):            # (NaN, infinity)
        return None
    return min(high, max(low, value))


# ── the feed ──────────────────────────────────────────────────────────────

class AgentEvents:
    """The feed: ``record`` (what the bot hears), ``answer`` (GET /relay/events), ``admin_ref`` (GET /relay/health).

    ``config``: the settings (``peek.setting`` gives the chats allowed, ``admin_wxid`` the operator's chat).  ``token``: the
    relay's (a ``ref`` is HMAC-SHA256 of the chat's id under it, as 读聊天's).  ``chat_ok(chat id)``: ``ChatPeek.admits_chat``,
    the ONE test of whether a chat is the agent's (the chat is in WeChat's session list and the read switch allows the name
    it has there: the lookup 读聊天 and the send door make); None (no session list to ask, a test): a chat counts when the
    read switch is ``*``."""

    def __init__(self, config, token: str, *, db: str = ":memory:", chat_ok: Optional[Callable[[str], bool]] = None,
                 clock: Callable[[], float] = time.time, monotonic: Callable[[], float] = time.monotonic):
        self.allowed = peek.setting(config)
        if self.allowed is None:
            raise ValueError("the feed needs CLAUDE_RELAY_READ_CHATS")
        self._token = str(token or "")
        self._admin = str(getattr(config, "admin_wxid", "") or "").strip()
        self._chat_ok = chat_ok
        self._clock = clock
        self._monotonic = monotonic
        if db != ":memory:":
            Path(db).parent.mkdir(parents=True, exist_ok=True)
        self._conn = sqlite3.connect(db, check_same_thread=False)
        self._conn.row_factory = sqlite3.Row
        self._cond = threading.Condition()
        self._closed = False
        self._last_housekeeping = 0.0
        self._expected: dict = {}                                    # chat id -> what the door is about to send there
        self._expect_seq = itertools.count(1)
        self._last_poll_at: Optional[float] = None                   # when the agent last asked (GET /relay/events), this run
        self._opened_at = self._clock()                              # (a feed nobody ever polled counts from here)
        self._outage_told = False                                    # the admin was told of this silence (until a poll comes)
        self._floor: Optional[float] = None                          # the smallest trusted gap of the last FLOOR_SEC (cached) ...
        self._floor_at = 0.0                                         # ... and the ``created`` of the row it comes from
        self._candidate: Optional[tuple] = None                      # (row id, gap, created) of a gap far below the floor, not believed yet
        self._own_seen: OrderedDict = OrderedDict()                  # own rows heard (a row handed on twice: one event)
        self._own_lock = threading.Lock()
        with self._cond:
            self._conn.executescript(_SCHEMA)
            self._migrate()
            self._conn.execute("CREATE TABLE IF NOT EXISTS agent_source(id INTEGER PRIMARY KEY, uid TEXT NOT NULL)")
            self._conn.execute("INSERT OR IGNORE INTO agent_source VALUES(1,lower(hex(randomblob(16))))")
            self.source_id = self._conn.execute("SELECT uid FROM agent_source WHERE id=1").fetchone()[0]
            self._conn.commit()
            self._housekeeping(force=True)
            row = self._conn.execute("SELECT id, gap, created FROM agent_events WHERE trusted = 0 AND gap IS NOT NULL ORDER BY id DESC LIMIT 1").fetchone()
            if row is not None and self._clock() - row["created"] <= CONFIRM_SEC:      # (a restart keeps the candidate of the last minutes)
                self._candidate = (int(row["id"]), float(row["gap"]), float(row["created"]))
            # What a stopped bot's agent may or may not have fetched is not known: nothing before now is folded into.
            self._fetched = self._last()
        if db != ":memory:":
            try:
                os.chmod(db, 0o600)
            except OSError:
                pass

    @property
    def closed(self) -> bool:
        return self._closed

    def close(self) -> None:
        """Stop: a poll that waits is answered at once, nothing is recorded any more."""
        with self._cond:
            self._closed = True
            self._cond.notify_all()
            try:
                self._conn.close()
            except sqlite3.Error:
                pass

    def _migrate(self) -> None:
        """A feed file made before ``created`` was kept (the column is the bot's own clock at the line's hearing): its rows get their
        WeChat ``at`` as ``created`` (the best there is; it only matters for what a restarted agent may still fetch) and no gap (nothing
        is known of how late they were).  A file made before ``gap`` / ``trusted`` / ``late``: its rows get ``created - at`` as the gap,
        trusted, and are not late."""
        columns = {row[1] for row in self._conn.execute("PRAGMA table_info(agent_events)").fetchall()}
        had_created = "created" in columns
        if not had_created:
            self._conn.execute("ALTER TABLE agent_events ADD COLUMN created REAL NOT NULL DEFAULT 0")
            self._conn.execute("UPDATE agent_events SET created = at")
        if "gap" not in columns:
            self._conn.execute("ALTER TABLE agent_events ADD COLUMN gap REAL")
            self._conn.execute("ALTER TABLE agent_events ADD COLUMN trusted INTEGER NOT NULL DEFAULT 0")
            self._conn.execute("ALTER TABLE agent_events ADD COLUMN late INTEGER NOT NULL DEFAULT 0")
            if had_created:
                self._conn.execute("UPDATE agent_events SET gap = created - at, trusted = 1")

    # ── the floor of the gaps (late lines) ─────────────────────────────────

    def _floor_now(self, now: float) -> Optional[float]:
        """The floor (see the module's text), or None when no trusted event of the last FLOOR_SEC exists.  Called with the lock.  Cached:
        the table is read again only when the row the floor came from is FLOOR_SEC old (or nothing is known yet)."""
        if self._floor is not None and now - self._floor_at < FLOOR_SEC:
            return self._floor
        row = self._conn.execute("SELECT gap, created FROM agent_events WHERE trusted = 1 AND gap IS NOT NULL AND created >= ? "
                                 "ORDER BY gap ASC, id DESC LIMIT 1", (now - FLOOR_SEC,)).fetchone()
        self._floor, self._floor_at = (float(row["gap"]), float(row["created"])) if row is not None else (None, 0.0)
        return self._floor

    def _judge(self, gap: float, now: float) -> tuple:
        """``(late, trusted, confirmed candidate)`` of a NEW line with this gap (before it is stored)."""
        floor = self._floor_now(now)
        if floor is None:
            return False, True, None
        if gap >= floor - SUSPECT_SEC:
            return gap - floor > LATE_SEC, True, None
        c = self._candidate
        if c is not None and now - c[2] <= CONFIRM_SEC and abs(gap - c[1]) <= SUSPECT_SEC:
            return False, True, c
        return False, False, None

    # ── which chats, which refs ────────────────────────────────────────────

    def admits_chat(self, chat: str) -> bool:
        """Is this chat (its id) the agent's?  ``chat_ok``'s answer (``ChatPeek.admits_chat``: in the session list and allowed
        there by name, the same for the route step, this feed and the send door).  A failure of the lookup: False, one log line."""
        chat = str(chat or "")
        if not chat:
            return False
        if self._chat_ok is None:
            return self.allowed.every
        try:
            return bool(self._chat_ok(chat))
        except Exception as exc:
            logger.warning("AGENT_MODE: whether a chat is the agent's could not be looked up (%s)", type(exc).__name__)
            return False

    def ref_of(self, chat: str) -> str:
        return peek.chat_ref(self._token, chat)

    def admin_ref(self) -> str:
        """The ref of ADMIN_WXID's own private chat, for GET /relay/health: "" without an ADMIN_WXID (or a group's id), and
        while the chat is not the agent's (``admits_chat``: it hears nothing from it then)."""
        admin = self._admin
        if not admin or admin.endswith("@chatroom"):
            return ""
        return self.ref_of(admin) if self.admits_chat(admin) else ""

    # ── what the bot hears ─────────────────────────────────────────────────

    def record(self, chat: str, kind: str, who: str, at, n: int = 1) -> Optional[int]:
        """One line (``n``: or that many merged into one message) of the chat ``chat`` (its id) is something new: its event's id
        (a new one, or the one it was folded into), or None when the chat is not the agent's (``admits_chat``: nothing is
        kept).  An error (the database) is raised to the caller."""
        if kind not in KINDS or who not in WHOS:
            raise ValueError("an event is private | group, and other | me | system")
        if self._closed or not self.admits_chat(chat):
            return None
        ref = self.ref_of(chat)
        try:
            at = int(at)
        except (TypeError, ValueError):
            at = 0
        try:
            n = max(1, int(n))
        except (TypeError, ValueError):
            n = 1
        with self._cond:
            if self._closed:
                return None
            now = self._clock()
            known = at > 0                                           # (a line with no time of its own has no gap: it says nothing of lateness)
            at = at if known else int(now)
            gap = now - at if known else None
            row = self._conn.execute("SELECT id, who, at, gap, trusted FROM agent_events WHERE ref = ? ORDER BY id DESC LIMIT 1",
                                     (ref,)).fetchone()
            if row is not None and row["who"] == who and row["id"] > self._fetched and abs(at - row["at"]) <= FOLD_SEC:
                floor = self._floor_now(now) if known else None
                late = known and floor is not None and gap - floor > LATE_SEC
                lowers = known and (floor is None or gap >= floor - SUSPECT_SEC)          # (a gap far below the floor is not believed in a fold)
                self._conn.execute("UPDATE agent_events SET n = n + ?, at = MAX(at, ?), created = ?, late = MAX(late, ?), "
                                   "gap = CASE WHEN ? AND (gap IS NULL OR ? < gap) THEN ? ELSE gap END WHERE id = ?",
                                   (n, at, now, int(bool(late)), int(bool(lowers)), gap, gap, row["id"]))
                self._conn.commit()
                if lowers and row["trusted"] and (self._floor is None or gap < self._floor):
                    self._floor, self._floor_at = gap, now
                logger.debug("AGENT_MODE: event %d (chat %s…) folds one more line", row["id"], ref[:8])
                return int(row["id"])
            late, trusted, confirmed = (self._judge(gap, now) if known else (False, False, None))
            try:
                cur = self._conn.execute("INSERT INTO agent_events (ref, kind, who, at, n, created, gap, trusted, late) "
                                         "VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)", (ref, kind, who, at, n, now, gap, int(trusted), int(late)))
                event_id = int(cur.lastrowid)
                if confirmed is not None:
                    self._conn.execute("UPDATE agent_events SET trusted = 1 WHERE id = ?", (confirmed[0],))
                self._prune()
                self._conn.commit()
            except sqlite3.Error:
                self._conn.rollback()
                raise
            if known:                                                # (the floor and the candidate follow the row now that it is stored)
                if confirmed is not None:
                    self._floor, self._floor_at, self._candidate = ((gap, now) if gap <= confirmed[1] else (confirmed[1], confirmed[2])) + (None,)
                elif trusted:
                    if self._floor is None or gap < self._floor:
                        self._floor, self._floor_at = gap, now
                else:
                    self._candidate = (event_id, gap, now)
            self._housekeeping()
            self._cond.notify_all()
        logger.debug("AGENT_MODE: event %d (chat %s…, %s, %s, %d line(s))", event_id, ref[:8], kind, who, n)
        return event_id

    def expect(self, chat: str, text: Optional[str] = None, file: Optional[str] = None) -> tuple:
        """The send door is about to send a text (``text``) or a file (``file``: its path or name) into the chat ``chat``: the own
        line that comes back for it, within EXPECT_SEC, is the agent's (``who`` ``agent``), once.  Returns what ``unexpect``
        takes back (the message did not go)."""
        now = self._clock()
        entry = ("file", file_kind(file), now, next(self._expect_seq)) if file else ("text", norm(text), now,
                                                                                      next(self._expect_seq))
        with self._own_lock:
            self._expected.setdefault(str(chat), deque(maxlen=EXPECT_MAX)).append(entry)
        return str(chat), entry

    def unexpect(self, noted: tuple) -> None:
        """The message did not go out: forget what it was told to expect."""
        chat, entry = noted
        with self._own_lock:
            queue = self._expected.get(chat)
            if queue is not None and entry in queue:
                queue.remove(entry)

    def _was_sent_by_the_agent(self, chat: str, msg: dict) -> bool:
        """Is this own line (heard now) one the door told the feed to expect: a text with the same normalised words, a picture
        or file of the kind it sent?  The oldest fitting expectation goes (each matches once); those older than EXPECT_SEC
        are forgotten first."""
        now = self._clock()
        with self._own_lock:
            queue = self._expected.get(chat)
            if not queue:
                return False
            for entry in [e for e in queue if now - e[2] > EXPECT_SEC]:
                queue.remove(entry)
            if edge_text.msg_type_of(msg) == 1:
                words = norm(_QUOTE_PREFIX.sub("", str(msg.get("content", "") or "")))
                fits = lambda entry: entry[0] == "text" and entry[1] == words
            else:
                fits = lambda entry: entry[0] == "file" and own_file_fits(entry[1], msg)
            for entry in queue:
                if fits(entry):
                    queue.remove(entry)
                    return True
            if not queue:
                del self._expected[chat]
        return False

    def own_line(self, msg: dict) -> Optional[int]:
        """This account's own line (the backend's own-line feed, ``WcdbBackend.set_own_line_feed``: every chat it reads) as an
        event: ``me`` (an operator's hand, or something the bot sent that is not the agent's), ``agent`` (what the send door
        told the feed to expect), ``system`` for WeChat's line of ours (a recall).  A row handed on twice is one event.  Never
        raises: a failure is one log line (its type only) and None; so is a chat the read switch does not allow."""
        try:
            chat = str(msg.get("chat_id") or "")
            row = str(msg.get("message_id") or "").strip()
            if row:
                with self._own_lock:
                    if row in self._own_seen:
                        return None
            who = "system" if is_system_line({**msg, "is_group": False}) else (
                "agent" if self._was_sent_by_the_agent(chat, msg) else "me")
            recorded = self.record(chat, "group" if msg.get("is_group", True) else "private", who, msg.get("timestamp"), 1)
            if row and recorded is not None:             # (a row counts as heard once it is in the feed: one that failed,
                with self._own_lock:                     # or was not for the feed, may come again)
                    self._own_seen[row] = True
                    while len(self._own_seen) > OWN_SEEN_ROWS:
                        self._own_seen.popitem(last=False)
            return recorded
        except Exception as exc:
            logger.warning("AGENT_MODE: an own line could not be put in the feed (%s)", type(exc).__name__)
            return None

    # ── is anybody there ───────────────────────────────────────────────────

    @property
    def last_poll_at(self) -> Optional[float]:
        """When the agent last asked for events (GET /relay/events, this run of the bot; the clock's seconds), None before the
        first one: GET /relay/health says it."""
        return self._last_poll_at

    def outage_due(self, now: float) -> bool:
        """True ONCE per silence of the agent: no poll for DEAD_AFTER_SEC (a feed never polled counts from when it opened) while
        the feed holds an event newer than that last poll -- somebody wrote and nobody has come for it.  Again only after a poll
        came and the silence began anew.  The relay's delivery round asks (``ClaudeRelay._watch_the_agent``)."""
        with self._cond:
            if self._closed or self._outage_told:
                return False
            polled = self._last_poll_at is not None
            since = self._last_poll_at if polled else self._opened_at
            if now - since < DEAD_AFTER_SEC:
                return False
            waiting = self._conn.execute(f"SELECT 1 FROM agent_events WHERE created {'>' if polled else '>='} ? LIMIT 1",
                                         (since,)).fetchone()
            if waiting is None:
                return False
            self._outage_told = True
            return True

    # ── GET /relay/events ──────────────────────────────────────────────────

    def answer(self, query: dict, client: str = "") -> tuple[int, dict]:
        """``(status, body)`` of a GET /relay/events (see the module's text); long-polls up to ``wait`` seconds."""
        identity = {"source_id": self.source_id} if query.get("source") == ["1"] else {}
        if query.get("probe") == ["1"] and identity:
            # An authenticated capability check must not reset silence detection or consume a page.
            return (503, {"error": "stopping"}) if self.closed else (200, {**identity, "probe": True})
        after = _number(query, "after", 0, 0, 2 ** 62)
        wait = _number(query, "wait", 0.0, 0.0, WAIT_MAX, float)
        limit = _number(query, "limit", LIMIT_DEFAULT, 1, LIMIT_MAX)
        if after is None or wait is None or limit is None:
            return 400, {"error": "bad request", "why": "after、wait、limit 要是数字"}
        deadline = self._monotonic() + wait
        with self._cond:
            self._last_poll_at = self._clock()               # (the agent is there: a later silence is a new one)
            self._outage_told = False
            while True:
                if self._closed:
                    return 503, {"error": "stopping"}
                self._housekeeping()
                last = self._last()
                if after > last:
                    logger.info("AGENT_MODE: a cursor past the feed's end (reset) for %s", client or "?")
                    return 200, {**identity, "events": [], "last": last, "reset": True, "now": self._clock()}
                rows = self._conn.execute("SELECT id, ref, kind, who, at, n, created, late FROM agent_events WHERE id > ? "
                                          "ORDER BY id LIMIT ?", (after, limit)).fetchall()
                # what the agent has now seen of the feed is not changed any more
                self._fetched = max(self._fetched, rows[-1]["id"] if rows else min(after, last))
                remaining = deadline - self._monotonic()
                if rows or remaining <= 0:
                    logger.debug("AGENT_MODE: %d event(s) after %d for %s", len(rows), after, client or "?")
                    first = self._first(last)
                    events = [dict(row) for row in rows]
                    for event in events:                                # (``late`` is there only when true)
                        if not event.pop("late"):
                            continue
                        event["late"] = True
                    body = {**identity, "events": events, "last": last, "first": first, "now": self._clock()}
                    if after < first - 1:                # (events past its cursor are gone: it must look at its chats again)
                        body["dropped"] = True
                        logger.warning("AGENT_MODE: events %d..%d were deleted before %s fetched them", after + 1, first - 1,
                                       client or "the agent")
                    return 200, body
                self._cond.wait(min(remaining, 1.0))

    # ── inside ─────────────────────────────────────────────────────────────

    def _last(self) -> int:
        """The highest id given so far (kept by SQLite across deletions: an id is never used twice)."""
        row = self._conn.execute("SELECT seq FROM sqlite_sequence WHERE name = 'agent_events'").fetchone()
        return int(row[0]) if row else 0

    def _first(self, last: int) -> int:
        """The oldest id kept (``last + 1`` while nothing is)."""
        row = self._conn.execute("SELECT MIN(id) FROM agent_events").fetchone()
        return int(row[0]) if row is not None and row[0] is not None else last + 1

    def _prune(self) -> None:
        """Keep at most KEEP_ROWS rows (called with the lock, in the caller's transaction): the older rows of chats that have a
        newer one go first, oldest first, so every chat keeps its newest event for as long as there is room; only when there
        are more chats than rows the oldest rows of all go."""
        extra = int(self._conn.execute("SELECT COUNT(*) FROM agent_events").fetchone()[0]) - KEEP_ROWS
        if extra <= 0:
            return
        self._conn.execute(
            "DELETE FROM agent_events WHERE id IN (SELECT e.id FROM agent_events e WHERE EXISTS "
            "(SELECT 1 FROM agent_events n WHERE n.ref = e.ref AND n.id > e.id) ORDER BY e.id LIMIT ?)", (extra,))
        extra = int(self._conn.execute("SELECT COUNT(*) FROM agent_events").fetchone()[0]) - KEEP_ROWS
        if extra > 0:
            self._conn.execute("DELETE FROM agent_events WHERE id IN (SELECT id FROM agent_events ORDER BY id LIMIT ?)", (extra,))

    def _housekeeping(self, force: bool = False) -> None:
        """Delete what is older than KEEP_SEC (at most every HOUSEKEEPING_SEC); the row limit is kept at every insert.
        Called with the lock."""
        now = self._clock()
        if not force and now - self._last_housekeeping < HOUSEKEEPING_SEC:
            return
        self._last_housekeeping = now
        try:
            cut = self._conn.execute("DELETE FROM agent_events WHERE created < ?", (now - KEEP_SEC,)).rowcount
            self._prune()
            self._conn.commit()
        except sqlite3.Error as exc:
            self._conn.rollback()
            logger.warning("AGENT_MODE: the old events could not be cleared (%s)", type(exc).__name__)
            return
        if cut:
            logger.info("AGENT_MODE: %d event(s) older than %d days deleted", cut, KEEP_SEC // 86400)
