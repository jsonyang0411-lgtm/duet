"""发送门 (AGENT_SEND, 2026-12-09): the agent (src/agent, a process beside the bot) asks the bot to send a text, pictures or
files into a chat, through the bot's own sending (``WcdbBackend.send_text`` / ``send_file``, unchanged).

    POST /relay/send            {"send_id", "ref", "text"?, "uploads"?, "ttl_sec"?}  nothing else
                                -> 202 {"send_id", "status": "queued"}
                                   200 the same send_id with the same content again: {"send_id", "status": <now>}
                                   409 the same send_id with other content;  404 no chat of that ``ref``;  403 a chat
                                   CLAUDE_RELAY_READ_CHATS does not allow;  400 a body that is none of this (another key
                                   included);  413 a text over MAX_TEXT_CHARS;  429 more than PER_HOUR sends an hour
                                   (``retry_after``);  503 WeChat's database cannot be read now
    POST /relay/send/uploads?name=<file name>   the raw bytes (at most MAX_UPLOAD_BYTES)
                                -> {"upload_id", "size", "sha256"}: kept 0600, for ONE send, deleted after that send is
                                   over or UPLOAD_KEEP_SEC after it came; 429 too many waiting (counted before the body is
                                   read, so uploads in flight count too); 408 no data for UPLOAD_IDLE_SEC (the part that
                                   came is deleted)
    GET  /relay/sends/<send_id> {"send_id", "status", "error", "queued_at", "sent_at", "sent", "total"}; status: queued |
                                sending | sent | partial | failed | expired | indeterminate; ``sent``: how many of its
                                ``total`` messages (the text, then each file) went out; ``partial``: the first message
                                went and a later one did not (``error`` says how far: "sent_so_far=1/3; …")

``ref`` is a chat's handle of 读聊天 (``GET /relay/chats``, src/relay/peek.py): the agent never sees a wxid, and a chat the
read switch does not allow cannot be sent into.  The switch off (the default): every path answers 404 as an unknown one.

What makes a send safe, in the order it matters:

* PRM tells "the bot sent this line" from "an operator typed this" by what it noted BEFORE the line went
  (``PrmService._note_sent``, matched against what WeChat shows back).  Every text and every file goes through ``noter``
  first and is taken back by ``unnoter`` when it did not go (the backend said no, or refused); with no PRM (``noter`` None)
  there is nothing to note.  An exception out of the backend: it may have gone, so the send is ``indeterminate`` and the note
  stays.
* A send is delivered once: a send_id seen is never queued again (a retry gets its status), a send found ``sending`` at
  start-up is ``indeterminate`` and never sent again, one that is over keeps its row for good (its text is blanked).
* The PRM's note of a send lives in memory, so a bot that restarted between a message going out and the poll reading it back
  would take its own message for an operator's hand.  Each message is therefore also logged (``agent_sent_messages``: chat,
  its words or its file's path, the time) BEFORE it goes, kept NOTE_KEEP_SEC (the PRM's own window for an own line it sent) and
  deleted after that in the housekeeping; ``renote`` (src/bot.py, at start-up, once the door and the feed are open) notes every
  message of that window for the PRM again and re-seeds the event feed's expectations for the ones younger than EXPECT_SEC.
  A line the same words typed by hand after those windows is an operator's, as ever.
* Into the chat the ``ref`` named only: the chat id found at the post is looked up again, with the read switch, right before
  the first message goes.  A chat that cannot be found or is no longer allowed: ``failed``, nothing sent.
* With AGENT_MODE on, the event feed (src/relay/agent_events.py) is told what to expect just before each message goes
  (``set_expecter``): the own line that comes back for it is the agent's (``who`` ``agent`` in GET /relay/events), the same
  words typed by hand are an operator's (``me``).  The feed is told after the PRM's note and taken back with it when the message
  did not go; a feed that fails never stops a send.
* Deliveries come from the relay's delivery thread (``deliver``, ``ClaudeRelay._tick``), one at a time, in the order they came,
  text first and then the files, one message a round, at least MIN_GAP_SEC between two.  A send still queued after its
  ``ttl_sec`` is ``expired``.

Nothing of a text, a chat's name or a file's name is logged: ids' first 8 characters, lengths and counts.
"""

from __future__ import annotations

import hashlib
import json
import logging
import os
import re
import sqlite3
import string
import tempfile
import threading
import time
import uuid
from pathlib import Path
from typing import Callable, Optional

from . import peek
from .agent_events import EXPECT_SEC

logger = logging.getLogger(__name__)

FEATURE = "agent_send:1"            # in GET /relay/health ``features`` while the door is open (ClaudeRelay.enable_agent_send)
SEND_PATH = "/relay/send"
UPLOAD_PATH = "/relay/send/uploads"
SENDS_PATH = re.compile(r"/relay/sends/([A-Za-z0-9_.:-]{1,64})")      # (``fullmatch``: a trailing newline is no part of an id)

QUEUED, SENDING, SENT, FAILED, EXPIRED, INDETERMINATE = "queued", "sending", "sent", "failed", "expired", "indeterminate"
PARTIAL = "partial"                 # a message of it went and a later one did not (it is never sent again)
FINAL = (SENT, PARTIAL, FAILED, EXPIRED, INDETERMINATE)

MAX_TEXT_CHARS = 1500
MAX_UPLOADS = 9
TTL_MIN_SEC, TTL_MAX_SEC, TTL_DEFAULT_SEC = 60, 3600, 600
PER_HOUR = 60                       # sends taken in any hour (more: 429 with ``retry_after``)
LOOKUPS_PER_MIN = 30                # posts that look a ref up in WeChat's database (more: 429): a loop cannot hammer it
MIN_GAP_SEC = 3.0                   # between two messages into WeChat
MAX_UPLOAD_BYTES = 20 * 1024 * 1024
UPLOAD_KEEP_SEC = 24 * 3600         # an upload that was never used (or a send's that never ended) is deleted after this
SENT_FILES_KEEP_SEC = 600           # a send's uploads are deleted this long after it is over (WeChat may read a file a moment)
PENDING_UPLOADS_MAX = 60            # uploads waiting for a send (more: 429)
PENDING_BYTES_MAX = 400 * 1024 * 1024
HOUSEKEEPING_SEC = 60
NOTE_KEEP_SEC = 1800                # a message's text / file path is kept this long after it went (``renote``): PRM's own window
                                    # (src/prm/service.py OWN_MATCH_SEC) in which an own line read back is taken for the bot's
UPLOAD_IDLE_SEC = 60                # an upload's body that sends no data for this long is dropped (408, src/relay/http.py)

_SEND_ID = re.compile(r"[A-Za-z0-9_.:-]{1,64}")                       # (``fullmatch``: ``$`` would let "id\n" through)
_REF = re.compile(r"[0-9a-fA-F]{%d}" % peek.REF_CHARS)
_KEYS = {"send_id", "ref", "text", "uploads", "ttl_sec"}
_UNSAFE_NAME = re.compile(r'[\\/:*?"<>|\x00-\x1f]')
_RESERVED_NAMES = frozenset(["CON", "PRN", "AUX", "NUL"] + [f"COM{n}" for n in range(1, 10)] + [f"LPT{n}" for n in range(1, 10)])
_REFUSALS = ("UNKNOWN_NAME", "GROUP_NO_NAME", "NAMESAKE", "WRONG_CHAT", "NOT_A_GROUP", "AMBIGUOUS_NAME", "UNVERIFIED_TITLE")   # wcdb_backend's SendRefused texts

_SCHEMA = """
CREATE TABLE IF NOT EXISTS agent_sends (
    send_id TEXT PRIMARY KEY,
    digest TEXT NOT NULL,
    ref TEXT NOT NULL,
    chat_id TEXT NOT NULL,
    text TEXT NOT NULL DEFAULT '',
    uploads TEXT NOT NULL DEFAULT '[]',
    status TEXT NOT NULL,
    error TEXT NOT NULL DEFAULT '',
    done INTEGER NOT NULL DEFAULT 0,
    total INTEGER NOT NULL DEFAULT 0,
    queued_at REAL NOT NULL,
    deadline REAL NOT NULL,
    started_at REAL,
    sent_at REAL,
    finished_at REAL
);
CREATE INDEX IF NOT EXISTS agent_sends_status ON agent_sends(status, queued_at);
CREATE TABLE IF NOT EXISTS agent_sent_messages (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    send_id TEXT NOT NULL,
    chat_id TEXT NOT NULL,
    kind TEXT NOT NULL,
    value TEXT NOT NULL,
    at REAL NOT NULL
);
CREATE INDEX IF NOT EXISTS agent_sent_messages_at ON agent_sent_messages(at);
CREATE TABLE IF NOT EXISTS agent_uploads (
    upload_id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    path TEXT NOT NULL,
    size INTEGER NOT NULL,
    sha256 TEXT NOT NULL,
    created_at REAL NOT NULL,
    send_id TEXT
);
"""


# ── the switch ────────────────────────────────────────────────────────────

def wanted(config) -> bool:
    """AGENT_SEND is on in the settings (whether it counts: ``problem``)."""
    return str(getattr(config, "agent_send", "off") or "off") == "on"


def problem(config) -> str:
    """Why the door stays shut although AGENT_SEND is on ("" when nothing in the settings stops it): no relay, the Mac's
    edge side (no WeChat to send with), PRM_EDGE (the Mac would take the agent's lines for an operator's hand), or no
    读聊天 switch (the chats it may send into are the ones it may read)."""
    if str(getattr(config, "claude_relay", "off") or "off") != "on":
        return "CLAUDE_RELAY is off"
    if str(getattr(config, "wechat_backend", "") or "") == "edge":
        return "this is the Mac's edge side (WECHAT_BACKEND=edge): there is no WeChat here to send with"
    if str(getattr(config, "prm_edge", "off") or "off") == "on":
        return "PRM_EDGE is on: the Mac would take the agent's lines for an operator's hand"
    if peek.setting(config) is None:
        return "CLAUDE_RELAY_READ_CHATS is off: the agent may send only into the chats it may read"
    return ""


def paths(config) -> tuple[str, Path]:
    """``(database, uploads folder)`` next to the relay's database (the bot's data folder); an in-memory relay (tests) gets an
    in-memory database and a folder of its own in the temp one."""
    db = str(getattr(config, "claude_relay_db", ":memory:") or ":memory:")
    if db == ":memory:":
        return ":memory:", Path(tempfile.mkdtemp(prefix="webot-agent-send-"))
    data = Path(db).resolve().parent
    return str(data / "agent_send.db"), data / "agent_send_uploads"


# ── small helpers ─────────────────────────────────────────────────────────

def _fits(template: str, reason: str) -> bool:
    """Is ``reason`` the text ``template`` (a ``str.format`` template with names in it) makes?"""
    pattern = "".join(re.escape(literal) + (".*?" if field is not None else "")
                      for literal, field, _spec, _conv in string.Formatter().parse(template))
    return re.fullmatch(pattern, reason, re.S) is not None


def refusal(result) -> str:
    """Why the backend did not send, for ``error``: its ``SendRefused`` reason as ``CODE: reason`` (the code is the name of
    the text in wcdb_backend listed in _REFUSALS), else ``not_sent``."""
    reason = str(getattr(result, "reason", "") or "").strip()[:400]
    if not reason:
        return "not_sent"
    try:
        from ..wechat import wcdb_backend
    except Exception:                                  # (no backend module here: the reason alone)
        return reason
    # Retain the old refusal code for older agents. Send only the fixed diagnostic key.
    for issue, text in wcdb_backend.send_target.PRIVATE_BLOCKS.items():
        if reason == text:
            return f"AMBIGUOUS_NAME: {issue}"
    for code in _REFUSALS:
        template = getattr(wcdb_backend, code, None)
        if isinstance(template, str) and _fits(template, reason):
            return f"{code}: {reason}"
    return reason


_TOKEN = re.compile(r"^(?:sent_so_far=\d+/\d+; )?([A-Za-z_]+)(?=[:;]|$)")


def _token(error: str) -> str:
    """The machine word an ``error`` starts with (``NAMESAKE``, ``ttl_sec``, ``not_sent``), for the log: never the rest (a
    refusal's sentence holds a chat's name); a reason of the backend's own without one is just ``refused``."""
    found = _TOKEN.match(error)
    return found.group(1) if found else "refused"


def _safe_name(name: str) -> str:
    """A file name the upload folder can hold: the last part of a path, no separators or odd characters, 120 characters at
    most, the extension kept (WeChat shows a file as a picture or a file by it; a name that is only an extension, ".png", is
    "file.png"), a name Windows keeps for a device (CON, NUL.txt …) behind an underscore."""
    cleaned = _UNSAFE_NAME.sub("_", re.split(r"[\\/]", str(name))[-1]).strip().rstrip(" .")
    stem, dot, extension = cleaned.rpartition(".")
    if not dot:
        stem, extension = cleaned, ""
    suffix = ("." + extension.strip())[:16] if dot and extension.strip() else ""
    stem = stem.strip(" .")[:120 - len(suffix)].strip(" .") or "file"
    if stem.split(".")[0].upper() in _RESERVED_NAMES:
        stem = "_" + stem
    return stem + suffix


def _bad(why: str, error: str = "bad request") -> tuple[int, dict]:
    return 400, {"error": error, "why": why}


def check(body) -> tuple[Optional[dict], Optional[tuple[int, dict]]]:
    """A send request as it is kept, ``({"send_id", "ref", "text", "uploads", "ttl_sec"}, None)``, or ``(None, (status,
    answer))``: 400 for what is none of the body, 413 for a text that is too long."""
    if not isinstance(body, dict):
        return None, _bad("要发的是一个 JSON 对象：{\"send_id\", \"ref\", \"text\"?, \"uploads\"?, \"ttl_sec\"?}")
    if not set(body) <= _KEYS:
        return None, _bad("body 里只能有 send_id、ref、text、uploads、ttl_sec")
    send_id, ref = body.get("send_id"), body.get("ref")
    if not isinstance(send_id, str) or not _SEND_ID.fullmatch(send_id):
        return None, _bad("send_id 要是 1–64 个字符，只能用字母、数字和 _-.:")
    if not isinstance(ref, str) or not _REF.fullmatch(ref):
        return None, _bad(f"ref 要是读聊天给的 {peek.REF_CHARS} 位十六进制")
    text = body.get("text")
    text = "" if text is None else text
    if not isinstance(text, str):
        return None, _bad("text 要是文字")
    if len(text) > MAX_TEXT_CHARS:
        return None, (413, {"error": "too long", "max_chars": MAX_TEXT_CHARS})
    uploads = body.get("uploads")
    uploads = [] if uploads is None else uploads
    if not isinstance(uploads, list) or not all(isinstance(u, str) and u for u in uploads):
        return None, _bad("uploads 要是 upload_id 的列表")
    if len(uploads) > MAX_UPLOADS:
        return None, _bad(f"一条最多 {MAX_UPLOADS} 个附件")
    if len(set(uploads)) != len(uploads):
        return None, _bad("同一个 upload_id 不能写两次")
    ttl = body.get("ttl_sec", TTL_DEFAULT_SEC)
    ttl = TTL_DEFAULT_SEC if ttl is None else ttl
    if isinstance(ttl, bool) or not isinstance(ttl, int) or not TTL_MIN_SEC <= ttl <= TTL_MAX_SEC:
        return None, _bad(f"ttl_sec 要是 {TTL_MIN_SEC} 到 {TTL_MAX_SEC} 之间的整数")
    if not text.strip() and not uploads:
        return None, _bad("没有要发的内容：text 和 uploads 至少要有一样")
    return {"send_id": send_id, "ref": ref.lower(), "text": text, "uploads": list(uploads), "ttl_sec": ttl}, None


def digest_of(request: dict) -> str:
    """What makes two requests with one send_id the same request (the ttl may differ on a retry)."""
    key = json.dumps([request["ref"], request["text"], list(request["uploads"])], ensure_ascii=False)
    return hashlib.sha256(key.encode("utf-8")).hexdigest()


# ── the door ──────────────────────────────────────────────────────────────

class AgentSend:
    """The door: the three routes' answers (``post_send`` / ``upload`` / ``status``) and the deliveries (``deliver``).

    ``resolve(ref)``: ``(status, chat)`` as ChatPeek.resolve (``chat["chat"]`` is the chat's id).  ``send`` / ``send_file``:
    the backend's, ``(chat id, text | path) -> truthy`` (a falsy ``SendRefused`` says why not).  ``noter(chat id, text=… |
    file=…)`` -> a note, ``unnoter(note)`` takes it back: PRM's, None without PRM.  ``wake``: asks the relay's delivery
    thread for a round."""

    def __init__(self, *, resolve: Callable, send: Callable, send_file: Optional[Callable] = None,
                 noter: Optional[Callable] = None, unnoter: Optional[Callable] = None,
                 db: str = ":memory:", files_dir: Optional[Path] = None, clock: Callable[[], float] = time.time,
                 wake: Optional[Callable[[], None]] = None):
        if (noter is None) != (unnoter is None):
            raise ValueError("noter and unnoter go together")
        self._resolve = resolve
        self._send = send
        self._send_file = send_file
        self._noter, self._unnoter = noter, unnoter
        self._expecter: Optional[Callable] = None
        self._unexpecter: Optional[Callable] = None
        self._clock = clock
        self._wake = wake
        self._files = Path(files_dir) if files_dir is not None else Path(tempfile.mkdtemp(prefix="webot-agent-send-"))
        self._files.mkdir(parents=True, exist_ok=True)
        self._files = self._files.resolve()
        try:
            os.chmod(self._files, 0o700)
        except OSError:
            pass
        if db != ":memory:":
            Path(db).parent.mkdir(parents=True, exist_ok=True)
        self._conn = sqlite3.connect(db, check_same_thread=False)
        self._conn.row_factory = sqlite3.Row
        self._conn.execute("PRAGMA secure_delete = ON")          # (a text sent is blanked: not left in free pages)
        self._lock = threading.Lock()
        self._last_send_at: Optional[float] = None
        self._lookups: list = []                                  # when the last minute's posts looked a ref up
        self._stuck: set = set()                                  # sends whose bookkeeping failed after a message went
        self._reserved = [0, 0]                                   # uploads being read now: [count, bytes] (not in the database yet)
        self._last_housekeeping = 0.0
        self._timer: Optional[threading.Timer] = None
        with self._lock:
            self._conn.executescript(_SCHEMA)
            if "total" not in {r["name"] for r in self._conn.execute("PRAGMA table_info(agent_sends)")}:
                self._conn.execute("ALTER TABLE agent_sends ADD COLUMN total INTEGER NOT NULL DEFAULT 0")   # (an older database)
            self._conn.commit()
        if db != ":memory:":
            try:
                os.chmod(db, 0o600)
            except OSError:
                pass
        self._settle_the_unfinished()

    def set_expecter(self, expecter: Optional[Callable], unexpecter: Optional[Callable] = None) -> None:
        """AGENT_MODE: tell ``expecter(chat id, text=… | file=…)`` (the event feed's ``expect``) what is about to be sent, before
        each message goes; ``unexpecter(its answer)`` when the message did not go.  None: nothing is told (the default)."""
        self._expecter, self._unexpecter = expecter, unexpecter

    def close(self) -> None:
        timer, self._timer = self._timer, None
        if timer is not None:
            timer.cancel()
        with self._lock:
            self._conn.close()

    # ── what a stopped bot left half done ──────────────────────────────────

    def _settle_the_unfinished(self) -> None:
        """A send found ``sending`` (the bot stopped in the middle of it): ``indeterminate``, never sent again."""
        now = self._clock()
        with self._lock:
            rows = self._conn.execute("SELECT * FROM agent_sends WHERE status = ?", (SENDING,)).fetchall()
        for row in rows:
            self._finish(row, INDETERMINATE, "restart: the bot stopped while this was going out; look in WeChat",
                         now=now)
        if rows:
            logger.warning("AGENT_SEND: %d send(s) were going out when the bot stopped: indeterminate, never sent again",
                           len(rows))

    # ── POST /relay/send ───────────────────────────────────────────────────

    def post_send(self, body, address: str = "") -> tuple[int, dict]:
        """The answer to a POST /relay/send: ``(status, body)`` (see the module's text)."""
        request, bad = check(body)
        if bad is not None:
            return bad
        digest = digest_of(request)
        with self._lock:
            old = self._row(request["send_id"])
        if old is not None:
            return self._seen(old, digest)
        now = self._clock()
        with self._lock:
            self._lookups = [t for t in self._lookups if now - t < 60]
            if len(self._lookups) >= LOOKUPS_PER_MIN:
                return 429, {"error": "too many", "retry_after": int(self._lookups[0] + 60 - now) + 1}
            self._lookups.append(now)
        try:
            status, found = self._resolve(request["ref"])
        except Exception as exc:
            logger.warning("AGENT_SEND: a ref could not be looked up (%s)", type(exc).__name__)
            return 503, {"error": "unreadable", "why": "现在查不了聊天列表，过一会儿再试"}
        chat = str(found.get("chat") or "") if status == 200 else ""
        if status != 200 or not chat:
            return self._no_chat(status if status != 200 else 404, found if status != 200 else {})
        with self._lock:
            old = self._row(request["send_id"])
            if old is not None:                                    # (the same send_id posted twice at once)
                return self._seen(old, digest)
            for upload_id in request["uploads"]:
                row = self._conn.execute("SELECT * FROM agent_uploads WHERE upload_id = ?", (upload_id,)).fetchone()
                if row is None or row["send_id"] or not self._holds(row):
                    return _bad(f"没有这个上传，或者它已经用在一次发送里了：{upload_id}", "bad upload")
            times = [r["queued_at"] for r in self._conn.execute(
                "SELECT queued_at FROM agent_sends WHERE queued_at > ? ORDER BY queued_at", (now - 3600,))]
            if len(times) >= PER_HOUR:
                return 429, {"error": "too many", "retry_after": int(times[0] + 3600 - now) + 1}
            try:
                self._conn.execute(
                    "INSERT INTO agent_sends (send_id, digest, ref, chat_id, text, uploads, status, total, queued_at, deadline) "
                    "VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
                    (request["send_id"], digest, request["ref"], chat, request["text"],
                     json.dumps(request["uploads"]), QUEUED, bool(request["text"].strip()) + len(request["uploads"]), now,
                     now + request["ttl_sec"]))
                self._conn.executemany("UPDATE agent_uploads SET send_id = ? WHERE upload_id = ?",
                                       [(request["send_id"], u) for u in request["uploads"]])
                self._conn.commit()
            except BaseException:
                self._conn.rollback()
                raise
        logger.info("AGENT_SEND: send %s… queued for chat %s…: %d character(s), %d file(s), from %s",
                    request["send_id"][:8], chat[:8], len(request["text"]), len(request["uploads"]), address or "?")
        if self._wake is not None:
            self._wake()
        return 202, {"send_id": request["send_id"], "status": QUEUED}

    @staticmethod
    def _seen(old: sqlite3.Row, digest: str) -> tuple[int, dict]:
        """A send_id that is known: its status for the same request, 409 for another."""
        if old["digest"] != digest:
            return 409, {"error": "conflict", "why": "这个 send_id 已经用过了，内容不一样"}
        return 200, {"send_id": old["send_id"], "status": old["status"]}

    @staticmethod
    def _no_chat(status: int, found: dict) -> tuple[int, dict]:
        """The answer when ``resolve`` gave no chat: 403 / 404 / 503 / 429 as the reads give them, any other 404."""
        if status in (403, 429, 503):
            return status, dict(found)
        return 404, {"error": "not found", "why": "这个号的聊天列表里没有这个 ref（先用 chats 列一下）"}

    # ── POST /relay/send/uploads ───────────────────────────────────────────

    def upload(self, name: str, read: Callable[[int], bytes], length: int, address: str = "") -> tuple[int, dict]:
        """The answer to a POST /relay/send/uploads?name=…: the body (``length`` bytes) is read through ``read(n)``.  A status
        other than 200 may leave the body unread: the caller closes the connection."""
        name = _safe_name(name) if str(name or "").strip() else ""
        if not name:
            return _bad("要带 name（文件名）")
        if length <= 0:
            return _bad("要带 Content-Length，而且不能是空文件")
        if length > MAX_UPLOAD_BYTES:
            return 413, {"error": "too big", "max_bytes": MAX_UPLOAD_BYTES}
        now = self._clock()
        self._housekeeping(now, force=True)
        with self._lock:
            count, size = self._conn.execute(
                "SELECT COUNT(*), COALESCE(SUM(size), 0) FROM agent_uploads u WHERE u.send_id IS NULL OR EXISTS "
                "(SELECT 1 FROM agent_sends s WHERE s.send_id = u.send_id AND s.status IN (?, ?))",
                (QUEUED, SENDING)).fetchone()
            # (the uploads being read count too: reserved here, before the body is read, or any number of them in flight
            # would each find room)
            if count + self._reserved[0] >= PENDING_UPLOADS_MAX or size + self._reserved[1] + length > PENDING_BYTES_MAX:
                return 429, {"error": "too many", "why": "等着发的上传太多了：先让前面的发完"}
            self._reserved[0] += 1
            self._reserved[1] += length
        reserved = True
        upload_id = f"up-{uuid.uuid4().hex[:16]}"
        folder = self._files / upload_id
        path = folder / name
        digest, left = hashlib.sha256(), length
        try:
            try:
                folder.mkdir(parents=True)
                try:
                    os.chmod(folder, 0o700)
                except OSError:
                    pass
                fd = os.open(path, os.O_WRONLY | os.O_CREAT | os.O_EXCL | getattr(os, "O_BINARY", 0), 0o600)
                with os.fdopen(fd, "wb") as out:
                    while left > 0:
                        chunk = read(min(left, 1024 * 1024))
                        if not chunk:
                            break
                        digest.update(chunk)
                        out.write(chunk)
                        left -= len(chunk)
            except BaseException:
                self._remove_folder(folder)
                raise
            if left > 0:
                self._remove_folder(folder)
                return _bad("上传没收全", "incomplete upload")
            with self._lock:
                self._conn.execute("INSERT INTO agent_uploads (upload_id, name, path, size, sha256, created_at) "
                                   "VALUES (?, ?, ?, ?, ?, ?)", (upload_id, name, str(path), length, digest.hexdigest(), now))
                self._conn.commit()
                self._reserved[0] -= 1                  # (in the database now: counted there)
                self._reserved[1] -= length
                reserved = False
        finally:
            if reserved:
                with self._lock:
                    self._reserved[0] -= 1
                    self._reserved[1] -= length
        logger.info("AGENT_SEND: an upload of %d KB kept as %s… for one send, from %s", max(1, length // 1024),
                    upload_id[:8], address or "?")
        return 200, {"upload_id": upload_id, "size": length, "sha256": digest.hexdigest()}

    # ── GET /relay/sends/<id> ──────────────────────────────────────────────

    def status(self, send_id: str) -> Optional[dict]:
        """A send's status as the route gives it; None for a send_id that is not known."""
        with self._lock:
            row = self._row(send_id)
        if row is None:
            return None
        return {"send_id": row["send_id"], "status": row["status"], "error": row["error"],
                "queued_at": row["queued_at"], "sent_at": row["sent_at"], "sent": int(row["done"]),
                "total": int(row["total"]) or len(self._parts(row))}

    # ── the deliveries ─────────────────────────────────────────────────────

    def deliver(self, now: float) -> None:
        """One round (``ClaudeRelay._tick``): what is past its ttl expires; the send that is first in line goes one message
        further (text, then each file), when MIN_GAP_SEC has passed since the last message.  The rest is for the next
        round (woken in time)."""
        self._housekeeping(now)
        self._expire(now)
        with self._lock:
            row = self._conn.execute(
                "SELECT * FROM agent_sends WHERE status IN (?, ?) ORDER BY status = ? DESC, queued_at, rowid LIMIT 1",
                (SENDING, QUEUED, SENDING)).fetchone()
        if row is None:
            return
        if row["send_id"] in self._stuck:
            # A message of it went and the database refused to say so: never another message of it.  Settled as soon as
            # the database takes the word (until then nothing behind it goes either).
            try:
                self._finish(row, INDETERMINATE, "bookkeeping_failed: a message of it may have gone; look in WeChat")
                self._stuck.discard(row["send_id"])
            except Exception as exc:
                logger.warning("AGENT_SEND: send %s… could not be settled yet (%s)", row["send_id"][:8], type(exc).__name__)
            return
        last = self._last_send_at
        if last is not None:
            if now < last:                                        # (the clock went back)
                last = self._last_send_at = now
            if now - last < MIN_GAP_SEC:
                self._arm(MIN_GAP_SEC - (now - last))
                return
        if row["status"] == QUEUED:
            gone = self._before_the_first(row)
            if gone == "wait":
                return
            if gone:
                self._finish(row, FAILED, gone)
                return
            with self._lock:
                moved = self._conn.execute("UPDATE agent_sends SET status = ?, started_at = ? WHERE send_id = ? AND status = ?",
                                           (SENDING, now, row["send_id"], QUEUED)).rowcount
                self._conn.commit()
            if not moved:
                return
        self._one_message(row)

    def _before_the_first(self, row: sqlite3.Row) -> str:
        """What stops a send before anything of it goes: "wait" (try again next round: WeChat's database cannot be read
        now), an error for ``failed`` (the chat is gone, no longer allowed, or is another; a file is not there; no way to
        send files), else ""."""
        try:
            status, found = self._resolve(row["ref"])
        except Exception as exc:
            logger.debug("AGENT_SEND: the chat of a send could not be looked up (%s)", type(exc).__name__)
            return "wait"
        if status in (429, 503):
            return "wait"
        if status == 403:
            return "not_allowed: CLAUDE_RELAY_READ_CHATS no longer allows this chat"
        if status != 200:
            return "chat_gone: the chat of this ref is not in the session list any more"
        if str(found.get("chat") or "") != row["chat_id"]:
            return "chat_changed: the ref names another chat now"
        uploads = json.loads(row["uploads"])
        if uploads and self._send_file is None:
            return "files_unsupported: this WeChat backend cannot send files"
        for upload_id in uploads:
            if self._upload_path(upload_id) is None:
                return "upload_missing"
        return ""

    def _one_message(self, row: sqlite3.Row) -> None:
        """The next message of a send ``sending`` (text first, then the files in order), noted for the PRM before it goes."""
        with self._lock:
            row = self._row(row["send_id"])
        parts = self._parts(row)
        index = int(row["done"])
        if index >= len(parts):
            self._finish(row, SENT)
            return
        kind, value = parts[index]
        path = value
        if kind == "file":
            path = self._upload_path(value)
            if path is None:
                self._finish(row, self._failed(row), self._progress(row, "upload_missing"))
                return
        chat = row["chat_id"]
        outcome, error = self._go(chat, kind, str(path), row["send_id"])
        self._last_send_at = self._clock()
        try:
            if outcome != SENT:
                self._finish(row, self._failed(row) if outcome == FAILED else outcome, self._progress(row, error))
                return
            with self._lock:
                try:
                    self._conn.execute("UPDATE agent_sends SET done = done + 1 WHERE send_id = ?", (row["send_id"],))
                    self._conn.commit()
                except BaseException:
                    self._conn.rollback()
                    raise
        except Exception as exc:
            # (a message may have gone and the database does not know: the next round must not send it again)
            self._stuck.add(row["send_id"])
            logger.warning("AGENT_SEND: send %s…: the database failed after a message was tried (%s); nothing more of it "
                           "will be sent", row["send_id"][:8], type(exc).__name__)
            return
        if index + 1 >= len(parts):
            self._finish(row, SENT, now=self._last_send_at)
        else:
            self._arm(MIN_GAP_SEC)

    def _go(self, chat: str, kind: str, value: str, send_id: str = "") -> tuple[str, str]:
        """One message into WeChat: ``(SENT, "")``, ``(FAILED, why)`` (it did not go: its note taken back) or ``(INDETERMINATE,
        why)`` (the backend raised: it may have gone, so its note stays).  Logged first (``agent_sent_messages``, for ``renote``):
        a bot that dies in the middle leaves the line behind, which a restart notes for the PRM all the same."""
        logged = self._log_message(send_id, chat, kind, value)
        if logged is None:
            return FAILED, "log_failed"
        note = None
        try:
            if self._noter is not None:
                note = self._noter(chat, text=value) if kind == "text" else self._noter(chat, file=value)
        except Exception as exc:
            logger.warning("AGENT_SEND: chat %s…: a message could not be noted for the PRM (%s); not sent", chat[:8],
                           type(exc).__name__)
            self._unlog_message(logged)
            return FAILED, "note_failed"
        expected = None
        if self._expecter is not None:
            try:
                expected = self._expecter(chat, text=value) if kind == "text" else self._expecter(chat, file=value)
            except Exception as exc:
                logger.warning("AGENT_SEND: chat %s…: a message could not be told to the event feed (%s); it is sent anyway",
                               chat[:8], type(exc).__name__)
        try:
            # (Known, not handled: with SEND_CONFIRM on the backend sends a text into ADMIN_WXID's own chat that never showed
            # AGAIN, itself, as a send of its own that nobody is told of -- no second note, no second expectation.  It
            # matters only for the admin's own chat, which the PRM does not read as a creator's, and a re-sent line is read
            # back as an own line, an event ``me``.  Every other chat is never re-sent: the unshown text is told to the admin.)
            result = self._send(chat, value) if kind == "text" else self._send_file(chat, value)
        except Exception as exc:
            logger.warning("AGENT_SEND: chat %s…: sending a message raised %s; it may have gone", chat[:8], type(exc).__name__)
            return INDETERMINATE, "send_error"
        if result:
            return SENT, ""
        self._unlog_message(logged)
        if expected is not None and self._unexpecter is not None:
            try:
                self._unexpecter(expected)
            except Exception as exc:
                logger.warning("AGENT_SEND: chat %s…: what the event feed expected could not be taken back (%s)", chat[:8],
                               type(exc).__name__)
        if note is not None and self._unnoter is not None:
            try:
                self._unnoter(note)
            except Exception as exc:
                logger.warning("AGENT_SEND: chat %s…: a note could not be taken back (%s)", chat[:8], type(exc).__name__)
        return FAILED, refusal(result)

    def _log_message(self, send_id: str, chat: str, kind: str, value: str) -> Optional[int]:
        """The message about to go, written down for ``renote``: its row id, None when the database refused (the message is
        then not sent: nothing could be noted for it again after a restart)."""
        try:
            with self._lock:
                cur = self._conn.execute("INSERT INTO agent_sent_messages (send_id, chat_id, kind, value, at) VALUES (?, ?, ?, ?, ?)",
                                         (send_id, chat, kind, value, self._clock()))
                self._conn.commit()
                return int(cur.lastrowid)
        except Exception as exc:
            logger.warning("AGENT_SEND: chat %s…: a message could not be logged (%s); not sent", chat[:8], type(exc).__name__)
            try:
                with self._lock:
                    self._conn.rollback()
            except Exception:
                pass
            return None

    def _unlog_message(self, logged: int) -> None:
        """The message did not go: its line is no use to ``renote``."""
        try:
            with self._lock:
                self._conn.execute("DELETE FROM agent_sent_messages WHERE id = ?", (logged,))
                self._conn.commit()
        except Exception as exc:
            logger.warning("AGENT_SEND: a message that did not go could not be taken out of the log (%s)", type(exc).__name__)

    def renote(self) -> int:
        """Start-up (src/bot.py, once the PRM, the door and the event feed are all wired): every message of this door that went out
        in the last NOTE_KEEP_SEC is noted for the PRM again (``noter``: the PRM's note lives in memory, a restart lost it, and
        the poll's read-back of such a line would be taken for an operator's hand: the creator's deal taken over), and the
        ones younger than EXPECT_SEC are told to the event feed again (``expecter``), so they read back as the agent's.  Returns
        how many messages there were."""
        now = self._clock()
        with self._lock:
            rows = self._conn.execute("SELECT * FROM agent_sent_messages WHERE at > ? ORDER BY id",
                                      (now - NOTE_KEEP_SEC,)).fetchall()
        noted = expected = 0
        for row in rows:
            chat, value = row["chat_id"], row["value"]
            field = "text" if row["kind"] == "text" else "file"
            if self._noter is not None:
                try:
                    self._noter(chat, **{field: value})
                    noted += 1
                except Exception as exc:
                    logger.warning("AGENT_SEND: chat %s…: a message could not be noted again for the PRM (%s)", chat[:8],
                                   type(exc).__name__)
            if self._expecter is not None and now - float(row["at"]) < EXPECT_SEC:
                try:
                    self._expecter(chat, **{field: value})
                    expected += 1
                except Exception as exc:
                    logger.warning("AGENT_SEND: chat %s…: a message could not be told to the event feed again (%s)", chat[:8],
                                   type(exc).__name__)
        if rows:
            logger.info("AGENT_SEND: %d message(s) of the last %d minutes noted again for the PRM, %d told to the event feed "
                        "(the bot restarted)", noted, NOTE_KEEP_SEC // 60, expected)
        return len(rows)

    @staticmethod
    def _failed(row: sqlite3.Row) -> str:
        """The final status of a send that stopped for good because a message did not go: ``partial`` when an earlier one did
        (``done``), else ``failed``."""
        return PARTIAL if int(row["done"]) > 0 else FAILED

    @staticmethod
    def _progress(row: sqlite3.Row, error: str) -> str:
        """``error`` with how far the send got when it got anywhere ("sent_so_far=1/3; …")."""
        done = int(row["done"])
        return f"sent_so_far={done}/{len(AgentSend._parts(row))}; {error}" if done else error

    @staticmethod
    def _parts(row: sqlite3.Row) -> list:
        """The messages of a send in order: ``("text", words)`` if it has any, then ``("file", upload id)`` for each file."""
        parts = [("text", row["text"])] if str(row["text"]).strip() else []
        return parts + [("file", u) for u in json.loads(row["uploads"])]

    def _expire(self, now: float) -> None:
        with self._lock:
            rows = self._conn.execute("SELECT * FROM agent_sends WHERE status = ? AND deadline < ?", (QUEUED, now)).fetchall()
        for row in rows:
            self._finish(row, EXPIRED, "ttl_sec: it was not sent in time and will not be sent", now=now)

    def _finish(self, row: sqlite3.Row, status: str, error: str = "", now: Optional[float] = None) -> None:
        """A send is over: its status and error, the text blanked (the row stays: a retry of its send_id finds it)."""
        now = self._clock() if now is None else now
        with self._lock:
            moved = self._conn.execute(
                "UPDATE agent_sends SET status = ?, error = ?, finished_at = ?, sent_at = ?, text = '' "
                "WHERE send_id = ? AND status IN (?, ?)",
                (status, error, now, now if status in (SENT, PARTIAL) else None, row["send_id"], QUEUED, SENDING)).rowcount
            self._conn.commit()
        if not moved:
            return
        logger.info("AGENT_SEND: send %s… %s%s", row["send_id"][:8], status, f" ({_token(error)})" if error else "")

    # ── uploads and housekeeping ───────────────────────────────────────────

    def _holds(self, row: sqlite3.Row) -> bool:
        """The file of an upload is there, in its own folder."""
        path = Path(row["path"])
        try:
            return path.is_file() and self._files in path.resolve().parents
        except OSError:
            return False

    def _upload_path(self, upload_id: str) -> Optional[Path]:
        with self._lock:
            row = self._conn.execute("SELECT * FROM agent_uploads WHERE upload_id = ?", (upload_id,)).fetchone()
        return Path(row["path"]) if row is not None and self._holds(row) else None

    def _housekeeping(self, now: float, force: bool = False) -> None:
        """Delete the uploads of sends that are over (SENT_FILES_KEEP_SEC after) and the ones UPLOAD_KEEP_SEC old."""
        if not force and now - self._last_housekeeping < HOUSEKEEPING_SEC:
            return
        self._last_housekeeping = now
        with self._lock:
            self._conn.execute("DELETE FROM agent_sent_messages WHERE at <= ?", (now - NOTE_KEEP_SEC,))      # (their words go)
            self._conn.commit()
            rows = self._conn.execute(
                "SELECT u.upload_id, u.path FROM agent_uploads u LEFT JOIN agent_sends s ON s.send_id = u.send_id "
                f"WHERE (s.status IN ({', '.join('?' * len(FINAL))}) AND s.finished_at < ?) OR (u.created_at < ? AND "
                "(s.status IS NULL OR s.status != ?))", (*FINAL, now - SENT_FILES_KEEP_SEC, now - UPLOAD_KEEP_SEC,
                                                         SENDING)).fetchall()
            for row in rows:
                self._conn.execute("DELETE FROM agent_uploads WHERE upload_id = ?", (row["upload_id"],))
            self._conn.commit()
        for row in rows:
            self._remove_folder(Path(row["path"]).parent)

    def _remove_folder(self, folder: Path) -> None:
        """An upload's folder and its file, when it is one of this door's."""
        try:
            if folder.parent == self._files and folder.name.startswith("up-"):
                for child in folder.iterdir():
                    child.unlink()
                folder.rmdir()
        except OSError:
            logger.warning("AGENT_SEND: an upload's folder %s… could not be removed", folder.name[:8])

    def _row(self, send_id: str) -> Optional[sqlite3.Row]:
        """(under the lock)"""
        return self._conn.execute("SELECT * FROM agent_sends WHERE send_id = ?", (send_id,)).fetchone()

    def _arm(self, delay: float) -> None:
        """Wake the relay's delivery thread in ``delay`` seconds (its own round is every few seconds anyway)."""
        if self._wake is None:
            return
        timer = self._timer
        if timer is not None and timer.is_alive():
            return
        timer = threading.Timer(max(0.05, delay), self._wake)
        timer.daemon = True
        self._timer = timer
        timer.start()
