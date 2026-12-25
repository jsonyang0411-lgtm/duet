"""读聊天 (CLAUDE_RELAY_READ_CHATS, 2026-11-16): the Mac reads a chat of this WeChat account on request, read-only.

The boss forwards things to the business account (a 聊天记录 with a sample order in it, pictures); an operator used to
forward them on to their own WeChat and paste screenshots into a Claude Code session.  Now that session asks the bot
(tools/claude_relay/peek.py) over the relay's HTTP server, with the relay's token:

    GET /relay/chats?q=<text>&limit=<n>        {"chats": [{"ref", "name", "kind", "last_at"}]}
    GET /relay/chat?ref=<ref> | ?name=<name>   &last=<n>&before=<ts>
                                               {"chat": {"ref", "name", "kind"}, "lines": [...], "more": bool}
    GET /relay/chat/image?ref=<ref>&id=<id>    the picture's bytes
                          &item=<pic>          a picture inside the forwarded 聊天记录 <id> (its entry's ``pic``:
                                               「3」, 「3.2」); not on this PC: 404 with ``absent`` and ``diag``
                          &diag=1              (with item) the diag also surveys the other chats' folders
    GET /relay/image?ref=<ref>&id=<id>         alias for /relay/chat/image; &kind=card reads a proven local cover
    POST /relay/chat-screenshot {"ref": ...}   loopback only, explicit opt-in, cropped chat area as JPEG
    GET /relay/chat/file?ref=<ref>&id=<id>     a file message's bytes (2026-12-10, chat_file:1): the file WeChat downloaded
                                               to this PC for THAT message, proven to be its (src/relay/attachments.py
                                               ``prove_received_file``); at most FILE_MAX_BYTES; 404 ``absent`` (not
                                               downloaded: WeChat does that when someone opens it) or ``unproven`` (several
                                               files could be it), 413 too big; Content-Type by extension, the message's
                                               file name percent-encoded in X-Relay-File-Name

``ref`` is an opaque short handle, never the chat's id: the first REF_CHARS hex characters of HMAC-SHA256(token, chat
id), found again by computing it over the session list now (nothing is kept).  The lines are the backend's
(WcdbBackend.chat_lines: who, when, what kind, the words, a forwarded 聊天记录 whole).  Nothing the bot does changes: a
peek marks nothing seen and hands nothing to the route, PRM or the dedup sets.

The switch (``setting``): off (the default) and every backend without the readers (the Mac's edge side, the macOS
backends) answer the three paths (the file path too) 404 ``{"error": "not found"}``, as an unknown path, so an older bot looks the same;
``*`` = every chat; a list of names = only those chats (a name compared as WeChat's search would: ``_name_key``).  At
most RATE_MAX reads a minute (429 beyond): a runaway loop on the Mac cannot hammer WeChat's database.  Every read
logs one INFO line: the chat id's first characters, how many lines or which message's picture, the client's address;
never a name or a word.

A picture inside a forwarded 聊天记录 (2026-11-16, ``item``): the reader's ``record_picture`` hands over only a file
proven to be that picture (src/wechat/record_pictures.py); when none is, the 404 says so (``absent``: its file is not on
this PC, most likely not downloaded yet: ABSENT_WHY) and carries ``diag``, the shapes of what was looked at (no file's
name, no id, no word), for the next rule to be designed from.  2026-11-26: when files that may be it ARE on this PC
(the diag's ``unproven``: its thumbnail's exact size, or a 「Rec」 folder written just after the record came) and none
is proven, the 404 has ``unproven`` instead of ``absent`` and UNPROVEN_WHY (opening the record again changes nothing:
send the picture on as a picture message).
"""

from __future__ import annotations

import collections
import hashlib
import hmac
import json
import logging
import os
import re
import threading
import time
from dataclasses import dataclass
from pathlib import Path
from typing import Callable, Optional

from .. import chat_vision
from ..config import read_chats_names

logger = logging.getLogger(__name__)

FEATURE = "chat_peek:1"          # GET /relay/health ``features`` while a reader is there (ClaudeRelay.set_chat_reader)
FILE_FEATURE = "chat_file:1"     # ... and this one while that reader can also hand over a file message's file (``chat_file``)
FILE_PATH = "/relay/chat/file"
PATHS = ("/relay/chats", "/relay/chat", "/relay/chat/image", "/relay/image", FILE_PATH)
READER_METHODS = ("recent_chats", "chat_lines", "chat_image")
REF_CHARS = 12
RATE_MAX = 60                    # reads (any of the paths) a minute, for the whole bot
RATE_WINDOW_SEC = 60.0
LIST_KEEP_SEC = 5.0              # ``admits_chat`` (a lookup for every message the route sees) reuses the session list this long
LIST_RECHECK_SEC = 2.0           # ... and looks again for a chat it did not find, at most this often
LIST_DEFAULT, LIST_MAX = 20, 100
LAST_DEFAULT, LAST_MAX = 30, 200
QUERY_CHARS = 40
PICTURE_MAX_BYTES = 20 * 1024 * 1024
FILE_MAX_BYTES = 20 * 1024 * 1024
NOT_FOUND = {"error": "not found"}                     # off / no reader: exactly an unknown path's answer
UNREADABLE = {"error": "unreadable", "why": "Windows 上的机器人现在读不了微信的数据库（微信没登录、刚升级或正在重开），过一会儿再试"}
# ``item``: a picture's place in a forwarded 聊天记录 (chat_record ``pic``): 1-based numbers, at most three levels
ITEM = re.compile(r"^[1-9][0-9]{0,2}(?:\.[1-9][0-9]{0,2}){0,2}$")
ABSENT_WHY = ("聊天记录里的这张图片在 Windows 上没找到（多半是还没下载）：在电脑微信里打开这份聊天记录、点开这张图片，"
              "再读一次")
# 2026-11-26: files that may be it are on this PC (record_pictures' ``unproven``), none proven to be it: opening the
# record again changes nothing
UNPROVEN_WHY = ("聊天记录里的这张图片在 Windows 上有文件，可是认不准是不是它（微信存的大小和记录里写的不一样）：不用再去点开；"
                "现在就要用的话，请把这张图片单独当图片消息发过来")
# GET /relay/chat/file: why a file is not handed over
FILE_NO_MESSAGE = {"error": "not found", "why": "这个聊天最近的消息里没有这一条"}
FILE_NOT_A_FILE = {"error": "not found", "why": "这条消息不是文件"}
FILE_ABSENT = {"error": "not found", "absent": True, "why": "这个文件还没有下载到这台电脑上：请在电脑微信里点开它"}
FILE_UNPROVEN = {"error": "not found", "unproven": True, "why": "这台电脑上有同名的文件，分不清是不是这一个"}


@dataclass(frozen=True)
class Allowed:
    """Which chats may be read: ``every`` (``*``), else the ``keys`` of the names CLAUDE_RELAY_READ_CHATS lists."""
    every: bool
    keys: frozenset

    def admits(self, name: str) -> bool:
        return self.every or (bool(name_key(name)) and name_key(name) in self.keys)


def name_key(name: str) -> str:
    """A chat name as compared here (WcdbBackend ``_name_key``: no spaces, no case)."""
    return "".join(str(name or "").split()).casefold()


def setting(config) -> Optional[Allowed]:
    """CLAUDE_RELAY_READ_CHATS as it counts: None = off (unset, ``off``, CLAUDE_RELAY off, or the Mac's edge side:
    WECHAT_BACKEND=edge has no database to read); else the chats allowed.  A config object without it: off."""
    if str(getattr(config, "claude_relay", "off") or "off") != "on":
        return None
    if str(getattr(config, "wechat_backend", "") or "") == "edge":
        return None
    names = read_chats_names(getattr(config, "claude_relay_read_chats", ""))
    if names is None:
        return None
    if names == ["*"]:
        return Allowed(True, frozenset())
    return Allowed(False, frozenset(name_key(name) for name in names if name_key(name)))


def chat_ref(token: str, chat: str) -> str:
    """A chat's opaque handle: the first REF_CHARS hex characters of HMAC-SHA256(token, chat id)."""
    return hmac.new(str(token or "").encode("utf-8"), str(chat or "").encode("utf-8"),
                    hashlib.sha256).hexdigest()[:REF_CHARS]


def _number(query: dict, key: str, default, low, high, cast=int):
    """A query parameter as a number in [low, high]; ``default`` when it is not there; None when it is no number."""
    raw = (query.get(key) or [""])[0].strip()
    if not raw:
        return default
    try:
        value = cast(raw)
    except ValueError:
        return None
    if value != value or value in (float("inf"), float("-inf")):      # (NaN, infinity)
        return None
    return min(high, max(low, value))


class ChatPeek:
    """The three reads (``answer``) over a reader (``attach``: a backend with READER_METHODS), within the switch."""

    def __init__(self, config, token: str, *, clock: Callable[[], float] = time.monotonic):
        self.allowed = setting(config)
        self._token = str(token or "")
        self._clock = clock
        self._reader = None
        self._reads: collections.deque = collections.deque()
        self._shots = collections.deque()
        self._capturing = threading.Lock()
        self._naming = threading.Lock()
        self._config_path = Path(os.environ.get("CLAUDE_RELAY_HOME") or Path.home() / ".claude-relay") / "config.json"
        self._lock = threading.Lock()
        self.list_keep_sec = LIST_KEEP_SEC
        self._listing: Optional[tuple[float, list]] = None      # (when, the session list) for ``admits_chat``
        self._relisted_at = float("-inf")

    @property
    def on(self) -> bool:
        """The switch is on and a reader is attached: the three paths answer."""
        return self.allowed is not None and self._reader is not None

    @property
    def can_file(self) -> bool:
        """The reader attached can hand over a file message's file (``chat_file``): the file path answers and
        FILE_FEATURE is announced; else that path stays 404 as an unknown one."""
        return self.on and callable(getattr(self._reader, "chat_file", None))

    def attach(self, reader) -> bool:
        """Read through ``reader`` (WcdbBackend); False (and nothing attached) for one without the readers."""
        if reader is None or not all(callable(getattr(reader, name, None)) for name in READER_METHODS):
            self._reader = None
            return False
        self._reader = reader
        return True

    def answer(self, path: str, query: dict, client: str = "") -> tuple[int, Optional[dict], Optional[str]]:
        """``(status, body, file)`` for a GET of one of PATHS: a JSON body, or the picture's (the file's) path to stream
        (``file``)."""
        status, body, file, _name = self.serve(path, query, client)
        return status, body, file

    def serve(self, path: str, query: dict, client: str = "") -> tuple[int, Optional[dict], Optional[str], str]:
        """``answer`` and, for a file read (FILE_PATH) that is handed over, the file name its message gives: ``(status,
        body, file, name)``."""
        if not self.on or path not in PATHS or (path == FILE_PATH and not self.can_file):
            return 404, dict(NOT_FOUND), None, ""
        wait = self._spend()
        if wait:
            logger.warning("CLAUDE_RELAY_READ_CHATS: more than %d reads a minute from %s; refused for %d s",
                           RATE_MAX, client or "?", wait)
            return 429, {"error": "too many reads", "retry_after": wait,
                         "why": f"一分钟最多读 {RATE_MAX} 次，{wait} 秒以后再试"}, None, ""
        try:
            if path == "/relay/chats":
                return (*self._chats(query, client), "")
            if path == "/relay/chat":
                return (*self._chat(query, client), "")
            if path == FILE_PATH:
                return self._file(query, client)
            return (*self._image(query, client), "")
        except Exception as e:
            if path == FILE_PATH:                    # (a file read's exception text can carry a path or a file name: its type only)
                logger.warning("CLAUDE_RELAY_READ_CHATS: a file read failed (%s)", type(e).__name__)
            else:
                logger.exception("CLAUDE_RELAY_READ_CHATS: a read failed")
            return 500, {"error": "failed", "why": "Windows 上的机器人读的时候出错了（详见它的日志）"}, None, ""

    # ── the three reads ──────────────────────────────────────────────────

    def _chats(self, query: dict, client: str):
        words = " ".join((query.get("q") or [""])[0].split())[:QUERY_CHARS]
        limit = _number(query, "limit", LIST_DEFAULT, 1, LIST_MAX)
        if limit is None:
            return 400, {"error": "bad request", "why": "limit 要是数字"}, None
        chats = self._reader.recent_chats(limit=0, query=words)
        if chats is None:
            return 503, dict(UNREADABLE), None
        shown = [self._out(chat, last_at=True) for chat in chats if self.allowed.admits(chat.get("name", ""))][:limit]
        logger.info("CLAUDE_RELAY_READ_CHATS: %d chat(s) listed for %s%s", len(shown), client or "?",
                    " (by words)" if words else "")
        return 200, {"chats": shown}, None

    def _chat(self, query: dict, client: str):
        last = _number(query, "last", LAST_DEFAULT, 1, LAST_MAX)
        before = _number(query, "before", None, 0, 1e12, float)
        if last is None or ((query.get("before") or [""])[0].strip() and before is None):
            return 400, {"error": "bad request", "why": "last 和 before 要是数字"}, None
        status, found = self._find(query)
        if status != 200:
            return status, found, None
        read = self._reader.chat_lines(found["chat"], last, before)
        if read is None:
            return 503, dict(UNREADABLE), None
        lines = [line for line in read.get("lines") or [] if isinstance(line, dict)]
        logger.info("CLAUDE_RELAY_READ_CHATS: chat %s… read, %d line(s)%s, for %s", str(found["chat"])[:8],
                    len(lines), " (more before them)" if read.get("more") else "", client or "?")
        return 200, {"chat": self._out(found), "lines": lines, "more": bool(read.get("more"))}, None

    def group_request(self, body, *, write):
        from .group_naming import request
        if not self._naming.acquire(blocking=False):
            return 429, {"why": "正在核对群资料"}
        try:
            return request(self, body, write)
        except Exception as exc:
            logger.warning("群资料读回失败 (%s)", type(exc).__name__)
            return 503, dict(UNREADABLE)
        finally:
            self._naming.release()

    def screenshot(self, body, client):
        """Authenticated loopback only. Re-read the local switch on every request, including after agent restart."""
        capture = getattr(self._reader, "chat_screenshot", None)
        if not self.on or not callable(capture) or client not in ("127.0.0.1", "::1"):
            return 404, dict(NOT_FOUND)
        if (not isinstance(body, dict) or set(body) != {"ref"} or not isinstance(body["ref"], str)
                or not re.fullmatch(r"[0-9a-f]{12}", body["ref"])):
            return 400, {"why": "需要唯一的目标聊天 ref。"}
        try:
            config = json.loads(self._config_path.read_text(encoding="utf-8-sig"))
            policy = chat_vision.limits(config.get("agent"))
        except (OSError, ValueError, AttributeError):
            policy = {}
        if not policy.get("chat_screenshot_enabled"):
            return 403, {"why": "网关未开启聊天区截图。"}
        if not self._capturing.acquire(blocking=False):
            return 429, {"why": "正在截图，请勿重复请求。"}
        try:
            now = self._clock()
            while self._shots and now - self._shots[0] >= 3600:
                self._shots.popleft()
            if (len(self._shots) >= policy["chat_screenshot_per_hour"]
                    or (self._shots and now - self._shots[-1] < policy["chat_screenshot_interval_sec"])):
                return 429, {"why": "已达到截图频率限制，本次不再尝试。"}
            if self._spend():
                return 429, {"why": "网关读取过于频繁。"}
            status, target = self.resolve(body["ref"])
            if status != 200:
                return status, target
            self._shots.append(now)
            data = capture(target["chat"], target.get("name") or "")
            if not isinstance(data, bytes) or not 0 < len(data) <= PICTURE_MAX_BYTES:
                return 409, {"why": "用户忙碌、目标不明确或无法确认聊天区域，未取得截图。"}
            return 200, data
        except Exception as exc:
            logger.warning("聊天区截图失败 (%s)", type(exc).__name__)
            return 503, {"why": "截图暂不可用。"}
        finally:
            self._capturing.release()

    def _image(self, query: dict, client: str):
        message_id = (query.get("id") or [""])[0].strip()
        if not message_id or len(message_id) > 64:
            return 404, {"error": "not found", "why": "要带消息的 id"}, None
        item = (query.get("item") or [""])[0].strip()
        kind = (query.get("kind") or [""])[0]
        if kind not in ("", "image", "card") or (kind == "card" and item):
            return 400, {"error": "bad request", "why": "封面用 kind=card，不能带 item"}, None
        if item and not ITEM.match(item):
            return 400, {"error": "bad request", "why": "item 要像 3 或 3.2（聊天记录里的第几条，最多三层）"}, None
        status, found = self._find(query, by_name=False)
        if status != 200:
            return status, found, None
        if item:
            survey = (query.get("diag") or [""])[0].strip() == "1"
            return self._record_image(found["chat"], message_id, item, client, survey)
        from ..wechat.media import claims_apart
        with claims_apart():                 # (a read claims no picture for the bot's own lookups: review 2026-12-01)
            if kind == "card":
                picture = getattr(self._reader, "card_picture", None)
                path = picture(found["chat"], message_id) if callable(picture) else None
                if not path:
                    return 404, {"error": "absent", "why": "这条卡片的封面图还读不到"}, None
            else:
                path = self._reader.chat_image(found["chat"], message_id)
        try:
            size = os.path.getsize(path) if path else -1
        except OSError:
            size = -1
        if not 0 < size <= PICTURE_MAX_BYTES:
            return 404, {"error": "not found", "why": "这条消息的图片在 Windows 上没找到（可能还没下载，或者超过 20 MB）"}, None
        logger.info("CLAUDE_RELAY_READ_CHATS: chat %s…, the picture of message %s… (%d KB) for %s",
                    str(found["chat"])[:8], message_id[:12], max(1, size // 1024), client or "?")
        return 200, None, path

    def _file(self, query: dict, client: str):
        """GET /relay/chat/file?ref=&id=: ``(status, body, path, name)``: the file of the file message ``id`` of the chat
        ``ref`` names (the reader's ``chat_file``: only a file proven to be that message's), or why not.  One INFO line:
        the ref's first characters and what came out (never a name, a word or a wxid)."""
        message_id = (query.get("id") or [""])[0].strip()
        if not message_id or len(message_id) > 64:
            return 404, {"error": "not found", "why": "要带消息的 id"}, None, ""
        status, found = self._find(query, by_name=False)
        if status != 200:
            return status, found, None, ""
        seen = chat_ref(self._token, found["chat"])[:8]
        who = client or "?"
        answer = self._reader.chat_file(found["chat"], message_id)
        state = str(answer.get("state") or "") if isinstance(answer, dict) else ""
        if state not in ("found", "absent", "unproven", "not_file"):
            logger.info("CLAUDE_RELAY_READ_CHATS: chat %s…, a file of a message that is not there, for %s", seen, who)
            return 404, dict(FILE_NO_MESSAGE), None, ""
        if state == "not_file":
            logger.info("CLAUDE_RELAY_READ_CHATS: chat %s…, a message that is no file, for %s", seen, who)
            return 404, dict(FILE_NOT_A_FILE), None, ""
        try:
            declared = int(answer.get("size") or 0)
        except (TypeError, ValueError):
            declared = 0
        path, size = str(answer.get("path") or "") if state == "found" else "", declared
        if path:
            try:
                size = os.path.getsize(path)
            except OSError:
                path, state = "", "absent"
        if size > FILE_MAX_BYTES:                       # (a file its message says is big is refused before it is looked for)
            logger.info("CLAUDE_RELAY_READ_CHATS: chat %s…, a file of %d KB, too big, for %s", seen, size // 1024, who)
            return 413, {"error": "too big", "max_bytes": FILE_MAX_BYTES}, None, ""
        if not path:
            logger.info("CLAUDE_RELAY_READ_CHATS: chat %s…, a file that is %s, for %s", seen,
                        "not proven to be the message's" if state == "unproven" else "not on this PC", who)
            return 404, dict(FILE_UNPROVEN if state == "unproven" else FILE_ABSENT), None, ""
        logger.info("CLAUDE_RELAY_READ_CHATS: chat %s…, the file of a message (%d KB) for %s", seen, max(1, size // 1024), who)
        return 200, None, path, str(answer.get("name") or "")

    def _record_image(self, chat: str, message_id: str, item: str, client: str, survey: bool = False):
        """A picture inside the forwarded 聊天记录 ``message_id`` (the reader's ``record_picture``): its bytes; 404
        with ``absent`` and ``diag`` when its file is not on this PC, with ``diag`` alone when a file proven to be it
        cannot be used, else 404 with why.  ``survey`` (the query's ``diag=1``, the Mac tool's ``--diag``): the
        ``diag`` also looks at the account's other chats' folders (slower)."""
        picker = getattr(self._reader, "record_picture", None)
        if not callable(picker):
            return 404, {"error": "not found", "why": "Windows 上的机器人还拿不了聊天记录里的图片（旧版）"}, None
        path, diag = picker(chat, message_id, item, survey=True) if survey else picker(chat, message_id, item)
        try:
            size = os.path.getsize(path) if path else -1
        except OSError:
            size = -1
        if 0 < size <= PICTURE_MAX_BYTES:
            logger.info("CLAUDE_RELAY_READ_CHATS: chat %s…, picture %s of the 聊天记录 in message %s… (%d KB) for %s",
                        chat[:8], item, message_id[:12], max(1, size // 1024), client or "?")
            return 200, None, path
        if path:
            return 404, {"error": "not found", "why": "聊天记录里的这张图片超过 20 MB"}, None
        if not isinstance(diag, dict):
            return 404, {"error": "not found", "why": f"这条消息里没有这张图片（不是聊天记录，或者它的第 {item} 条不是图片）"}, None
        unproven = diag.get("unproven") is True and not diag.get("found")
        logger.info("CLAUDE_RELAY_READ_CHATS: chat %s…, picture %s of the 聊天记录 in message %s… is %s "
                    "(%s file(s) looked at, %s decoded) for %s", chat[:8], item, message_id[:12],
                    "none of the files that may be it on this PC" if unproven else "not on this PC",
                    diag.get("scanned", "?"), diag.get("decoded", "?"), client or "?")
        if diag.get("found"):
            return 404, {"error": "not found", "why": "聊天记录里的这张图片在 Windows 上找到了，可是读不出来（详见 --diag）",
                         "diag": diag}, None
        if unproven:
            # (no ``absent``: an older Mac tool prints this why under the picture instead of 「open it again」)
            return 404, {"error": "not found", "unproven": True, "why": UNPROVEN_WHY, "diag": diag}, None
        return 404, {"error": "not found", "absent": True, "why": ABSENT_WHY, "diag": diag}, None

    # ── helpers ──────────────────────────────────────────────────────────

    def resolve(self, ref: str) -> tuple[int, dict]:
        """The chat a ``ref`` names, for the send door (src/relay/agent_send.py, AGENT_SEND): ``(200, {"chat": its id,
        "name", "kind", "last_at"})``, else the status and body ``_find`` gives (403 the switch does not allow the chat,
        404 no such chat, 503 the database cannot be read), 404 while no reader is there.  Not counted in the three
        reads' budget (RATE_MAX): the door limits its own lookups."""
        if not self.on:
            return 404, dict(NOT_FOUND)
        return self._find({"ref": [str(ref or "")]}, by_name=False)

    def admits_chat(self, chat: str) -> bool:
        """The ONE test of whether a chat is the agent's, by its id (2026-12-09): the same lookup the reads and the send door make
        (``resolve``: the chat is in WeChat's session list and the switch allows the name the session list gives it).  The route's
        ``agent`` step, the event feed (``AgentEvents.admits_chat``) and the door all stand on it, so the three can never differ
        over one chat.  A chat the session list does not have (yet), a switch that does not allow its name there, a database
        that cannot be read: False.  Asked for every message of the route, so it reuses the session list for ``list_keep_sec``
        (and looks again for a chat it did not find, at most every LIST_RECHECK_SEC)."""
        chat = str(chat or "")
        if not chat or not self.on:
            return False
        ref = chat_ref(self._token, chat)
        try:
            status, _found = self._find({"ref": [ref]}, by_name=False, kept=True)
            if status == 404 and self._clock() - self._relisted_at >= LIST_RECHECK_SEC:
                self._relisted_at = self._clock()
                with self._lock:
                    self._listing = None
                status, _found = self._find({"ref": [ref]}, by_name=False, kept=True)
        except Exception as exc:
            logger.warning("读聊天: whether a chat is allowed could not be looked up (%s)", type(exc).__name__)
            return False
        return status == 200

    def _listed(self, kept: bool):
        """WeChat's session list (None: it cannot be read now); ``kept``: the one read less than ``list_keep_sec`` ago."""
        if kept and self.list_keep_sec > 0:
            with self._lock:
                held = self._listing
            if held is not None and self._clock() - held[0] < self.list_keep_sec:
                return held[1]
        chats = self._reader.recent_chats(limit=0)
        if kept and chats is not None:
            with self._lock:
                self._listing = (self._clock(), chats)
        return chats

    def _find(self, query: dict, by_name: bool = True, kept: bool = False) -> tuple[int, dict]:
        """``(200, chat)`` of ``ref`` (or, ``by_name``, of ``name``: compared as WeChat's search would), else the
        status and body: 400 without either, 403 not allowed by the switch, 404 unknown, 409 a name of two chats, 503
        the database cannot be read.  ``kept``: the session list may be the one ``admits_chat`` read a moment ago."""
        ref = (query.get("ref") or [""])[0].strip().lower()
        name = " ".join((query.get("name") or [""])[0].split()) if by_name else ""
        if not ref and not name:
            return (400 if by_name else 404), {"error": "bad request", "why": "要带 ref（或者 name）"}
        if name and not ref and not self.allowed.admits(name):
            return 403, {"error": "not allowed", "why": f"Windows 的 CLAUDE_RELAY_READ_CHATS 里没有「{name}」：只能读那里列出的聊天"}
        chats = self._listed(kept)
        if chats is None:
            return 503, dict(UNREADABLE)
        if ref:
            found = [chat for chat in chats if chat_ref(self._token, chat.get("chat", "")) == ref]
        else:
            found = [chat for chat in chats if name_key(chat.get("name", "")) == name_key(name)]
        if not found:
            said = f"ref {ref}" if ref else f"「{name}」"
            return 404, {"error": "not found", "why": f"这个号的聊天列表里没有 {said}（先用 chats 列一下）"}
        if len(found) > 1:
            return 409, {"error": "ambiguous", "why": f"叫「{name}」的聊天不止一个：用 ref 选一个",
                         "candidates": [self._out(chat) for chat in found]}
        if not self.allowed.admits(found[0].get("name", "")):
            return 403, {"error": "not allowed", "why": "Windows 的 CLAUDE_RELAY_READ_CHATS 里没有这个聊天：只能读那里列出的聊天"}
        return 200, found[0]

    def _out(self, chat: dict, last_at: bool = False) -> dict:
        """A chat as the Mac gets it: its ref, never its id."""
        out = {"ref": chat_ref(self._token, chat.get("chat", "")), "name": str(chat.get("name") or ""),
               "kind": "group" if chat.get("kind") == "group" else "private"}
        if last_at:
            out["last_at"] = chat.get("last_at")
        return out

    def _spend(self) -> int:
        """One read of RATE_MAX a minute: 0 when it may go, else the seconds until one may (nothing spent)."""
        now = self._clock()
        with self._lock:
            while self._reads and now - self._reads[0] >= RATE_WINDOW_SEC:
                self._reads.popleft()
            if len(self._reads) >= RATE_MAX:
                return max(1, int(RATE_WINDOW_SEC - (now - self._reads[0])) + 1)
            self._reads.append(now)
            return 0
