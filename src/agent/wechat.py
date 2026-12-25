"""The bot's relay, as the agent's WeChat door speaks to it: reads (chats, a chat, a picture, the event feed) and the send door.

Standard library only, one object: ``Relay(settings)``.  The address and the token are the worker's own (config.json's
``relay_url`` and ``token`` / ``token_file``, RELAY_URL / RELAY_TOKEN winning), read by ``tools/claude_relay/peek.py``'s
``load_settings`` by its path; the bot is spoken to directly, whatever proxy this computer has.  The token is never logged
or printed and nothing here logs at all: a text, a chat's name or a file's name must not end up in a log line.

Every failure is one ``RelayError``: a plain Chinese sentence, the HTTP status (0: the bot could not be reached) and the
body the bot answered with.  A 429 waits the ``retry_after`` the bot named, once.

An older bot reports partial sends as failed with sent_so_far=1/2. Unknown means the handover was not confirmed.
"""

from __future__ import annotations

import hashlib
import http.client
import json
import re
import socket
import time
import urllib.error
import urllib.parse
import urllib.request
from pathlib import Path
from typing import Any, Callable, Dict, List, Optional, Sequence, Tuple

from .settings import ROOT, Settings, load_module

PEEK_FILE = ROOT / "tools" / "claude_relay" / "peek.py"
FEATURES = {"chat_peek:1": "读聊天（机器人的 CLAUDE_RELAY_READ_CHATS）", "agent_send:1": "发送门（机器人的 AGENT_SEND=on）",
            "agent_events:1": "事件清单（机器人的 AGENT_MODE=on）"}
FINAL = ("sent", "failed", "partial", "expired", "indeterminate")
TIMEOUT_SEC = 30.0
UPLOAD_TIMEOUT_SEC = 120.0
UPLOAD_MAX_BYTES = 20 * 1024 * 1024
LOCAL_FILE = -1                 # a RelayError status: the file to send cannot be read here (the bot was not even asked)
POLL_SEC = 1.0
RETRY_WAIT_MAX_SEC = 30.0
_HALF = re.compile(r"^sent_so_far=(\d+)/(\d+);")
_NO = {401: "机器人不认 config.json 里的 token（要和机器人那边的 CLAUDE_RELAY_TOKEN 一样）",
       404: "机器人那边没有这个功能（没打开，或者是旧版）", 429: "机器人说读得太快了，过一会儿再试", 503: "机器人现在读不了微信的数据库，过一会儿再试"}


class RelayError(Exception):
    """The bot said no or could not be reached.  ``str()`` is a plain sentence; ``status`` the HTTP status (0: not reached,
    -1: a file to send cannot be read on this computer)."""

    def __init__(self, text: str, status: int = 0, body: Optional[dict] = None) -> None:
        super().__init__(text)
        self.status = status
        self.body = body if isinstance(body, dict) else {}


def _said(status: int, body: dict) -> str:
    why = str(body.get("why") or "").strip()
    if why:
        return why
    return _NO.get(status) or f"机器人回了 {status}（{body.get('error') or '没说为什么'}）"


class Relay:
    def __init__(self, settings: Settings, sleep: Callable[[float], Any] = time.sleep,
                 monotonic: Callable[[], float] = time.monotonic) -> None:
        peek = load_module("webot_agent_peek", PEEK_FILE)
        try:
            self.url, self._token = peek.load_settings(Path(settings.config_file))
        except peek.Stop as e:
            raise RelayError("找不到机器人的地址和 token（config.json 里的 relay_url、token）：" + str(e.said)[:200]) from None
        self._opener = urllib.request.build_opener(urllib.request.ProxyHandler({}))
        self._sleep, self._monotonic = sleep, monotonic

    # ── one request ──
    def _once(self, method: str, path: str, data: Optional[bytes], ctype: str,
              timeout: float) -> Tuple[int, Dict[str, str], bytes]:
        if path in ("/relay/chat-screenshot", "/relay/name-group", "/relay/group-info"):
            # Keep this POST inside _once so offline replays block it alongside every other POST.
            return self._local_capture(data, timeout, path)
        req = urllib.request.Request(self.url + path, data=data, method=method)
        req.add_header("Authorization", "Bearer " + self._token)
        if data is not None:
            req.add_header("Content-Type", ctype)
        try:
            with self._opener.open(req, timeout=timeout) as resp:
                return resp.status, {k.lower(): v for k, v in resp.headers.items()}, resp.read()
        except urllib.error.HTTPError as e:
            try:
                body = e.read()
            except (OSError, http.client.HTTPException):
                body = b""
            return e.code, {k.lower(): v for k, v in (e.headers or {}).items()}, body
        except (urllib.error.URLError, socket.timeout, OSError, http.client.HTTPException) as e:
            raise RelayError(f"连不上机器人（{type(getattr(e, 'reason', e)).__name__}）：它开着吗？网络通吗？", 0) from None

    def _ask(self, method: str, path: str, body: Any = None, raw: Optional[bytes] = None,
             timeout: float = TIMEOUT_SEC) -> Tuple[int, Dict[str, str], bytes]:
        data = json.dumps(body, ensure_ascii=False).encode("utf-8") if body is not None else raw
        ctype = "application/json" if body is not None else "application/octet-stream"
        status, headers, answer = self._once(method, path, data, ctype, timeout)
        if status == 429:                                              # the bot says when: waited out, once
            try:
                wait = float(json.loads(answer.decode("utf-8")).get("retry_after") or 5)
            except (ValueError, UnicodeDecodeError, AttributeError):
                wait = 5.0
            self._sleep(min(RETRY_WAIT_MAX_SEC, max(1.0, wait)))
            status, headers, answer = self._once(method, path, data, ctype, timeout)
        return status, headers, answer

    def _json(self, method: str, path: str, body: Any = None, raw: Optional[bytes] = None,
              timeout: float = TIMEOUT_SEC, ok: Sequence[int] = (200,)) -> dict:
        status, _, answer = self._ask(method, path, body, raw, timeout)
        try:
            parsed = json.loads(answer.decode("utf-8")) if answer else {}
        except (ValueError, UnicodeDecodeError):
            parsed = {}
        parsed = parsed if isinstance(parsed, dict) else {}
        if status in ok:
            return parsed
        raise RelayError(_said(status, parsed), status, parsed)

    # ── reads ──
    def health(self, *, source: bool = False) -> dict:
        return self._json("GET", "/relay/health" + ("?source=1" if source else ""))

    def probe_source(self, agent):
        # Never issue a poll to a legacy gateway. Older parsers reject negative cursors before touching last_poll_at.
        if agent.get("source_probe") is not True:
            raise RelayError("网关缺少只读事件来源核对，请保留原版本并核对网关构建。")
        data = self._json("GET", "/relay/events?source=1&probe=1&after=-1")
        if (data.get("probe") is not True or "events" in data or data.get("source_id") != agent.get("source_id")
                or not re.fullmatch("[a-f0-9]{32}", str(data.get("source_id") or ""))):
            raise RelayError("事件与健康接口的来源不一致或无效，请保留原版本。")

    def chats(self, q: str = "", limit: int = 20) -> List[dict]:
        found = self._json("GET", "/relay/chats?" + urllib.parse.urlencode({"q": q, "limit": limit})).get("chats")
        return [c for c in found if isinstance(c, dict)] if isinstance(found, list) else []

    def chat(self, ref: str, last: int = 30, before: Optional[float] = None) -> dict:
        query = {"ref": ref, "last": last, **({"before": before} if before is not None else {})}
        return self._json("GET", "/relay/chat?" + urllib.parse.urlencode(query))

    def resolve(self, ref: str) -> dict:
        """The chat a ref names now: ``{"ref", "name", "kind"}`` (one line of it is read, which works for any chat, not only
        the newest hundred); a ref the bot does not know is a 404 ``RelayError``."""
        chat = self.chat(ref, 1).get("chat")
        if not isinstance(chat, dict):
            raise RelayError("机器人没有说这个聊天是谁", 0)
        return chat

    def image(self, ref: str, line_id: str, *, card: bool = False) -> Tuple[bytes, str, str]:
        """``(bytes, content type, version)`` of a picture line; version is ``original``, ``thumbnail`` or "" (older bot)."""
        query = {"ref": ref, "id": line_id}
        if card:
            query["kind"] = "card"
        status, headers, data = self._ask("GET", "/relay/chat/image?" + urllib.parse.urlencode(query), timeout=60.0)
        if status != 200 or not data:
            try:
                body = json.loads(data.decode("utf-8")) if data else {}
            except (ValueError, UnicodeDecodeError):
                body = {}
            raise RelayError(_said(status, body if isinstance(body, dict) else {}), status, body)
        return data, headers.get("content-type", ""), headers.get("x-relay-picture", "")

    def _window_request(self, path, payload):
        """No redirects, proxy or implicit retry for a request that may foreground a window."""
        if not re.fullmatch(r"http://(?:127\.0\.0\.1|localhost|\[::1\])(?::[0-9]{1,5})?", self.url):
            raise RelayError("窗口操作只允许本机回环网关。")
        status, headers, data = self._once("POST", path, json.dumps(payload).encode(), "application/json", 100)
        if status != 200:
            try:
                body = json.loads(data)
            except ValueError:
                body = {}
            raise RelayError(_said(status, body if isinstance(body, dict) else {}), status)
        return headers, data

    def screenshot(self, ref: str) -> bytes:
        headers, data = self._window_request("/relay/chat-screenshot", {"ref": ref})
        if (headers.get("content-type") != "image/jpeg" or len(data) > UPLOAD_MAX_BYTES
                or not data.startswith(b"\xff\xd8\xff") or not data.endswith(b"\xff\xd9")):
            raise RelayError("网关没有返回可读的聊天区图片。")
        return data

    def group_request(self, ref, name=None, members=None):
        path = "/relay/group-info" if name is None else "/relay/name-group"
        body = {"ref": ref} if name is None else {"ref": ref, "name": name, "members": members}
        return json.loads(self._window_request(path, body)[1])

    def _local_capture(self, data, timeout, path):
        conn = http.client.HTTPConnection(urllib.parse.urlsplit(self.url).netloc, timeout=timeout)
        try:
            conn.request("POST", path, data,
                         {"Content-Type": "application/json", "Authorization": "Bearer " + self._token})
            response = conn.getresponse()
            return response.status, {"content-type": response.getheader("Content-Type")}, response.read(UPLOAD_MAX_BYTES + 1)
        except (OSError, ValueError, http.client.HTTPException):
            raise RelayError("窗口网关没有正常应答，本次不再重试。") from None
        finally:
            conn.close()

    def file(self, ref: str, line_id: str) -> Tuple[bytes, str, str]:
        """``(bytes, file name, content type)`` of a file line (``GET /relay/chat/file``, the bot's ``chat_file:1``).  The name is
        what the bot sent in ``X-Relay-File-Name`` (percent-encoded UTF-8: someone else's words).  A no is a ``RelayError`` whose
        ``body`` tells which: ``absent`` (the file is not on that computer: a person opens it in WeChat), ``unproven`` (files that
        may be it are there, none proven), a 413 (over 20 MB); a 404 with none of them is an older bot with no such route."""
        status, headers, data = self._ask("GET", "/relay/chat/file?" + urllib.parse.urlencode({"ref": ref, "id": line_id}),
                                          timeout=120.0)
        if status == 200:
            if not data:
                raise RelayError("机器人给的文件是空的", 200)
            return data, urllib.parse.unquote(headers.get("x-relay-file-name", "")), headers.get("content-type", "")
        try:
            body = json.loads(data.decode("utf-8")) if data else {}
        except (ValueError, UnicodeDecodeError):
            body = {}
        body = body if isinstance(body, dict) else {}
        if status == 413:
            raise RelayError(str(body.get("why") or "") or "这个文件超过 20 MB，机器人不给", status, body)
        if status == 404 and body.get("absent"):
            raise RelayError(str(body.get("why") or "") or "这个文件不在这台电脑上：请在电脑微信里点开它", status, body)
        if status == 404 and body.get("unproven"):
            raise RelayError(str(body.get("why") or "") or "这台电脑上有可能是它的文件，但认不准是哪一个：请在电脑微信里点开它", status, body)
        raise RelayError(_said(status, body), status, body)

    def events(self, after: int, wait: float = 0.0, limit: int = 100) -> dict:
        query = {"source": 1, "after": int(after), "wait": f"{max(0.0, min(25.0, float(wait))):g}", "limit": limit}
        return self._json("GET", "/relay/events?" + urllib.parse.urlencode(query), timeout=float(wait) + 15.0)

    # ── the send door ──
    def upload(self, path: Any, sha256: Optional[str] = None) -> str:
        """Hand a file to the bot for ONE send; its id.  ``sha256``: the hash the file was proposed with, compared with the bytes
        that are being handed over (the same bytes: read once): another file is never sent."""
        path = Path(path)
        try:
            data = path.read_bytes() if path.stat().st_size <= UPLOAD_MAX_BYTES else None
        except OSError as e:
            raise RelayError(f"读不了要发的文件（{type(e).__name__}）", LOCAL_FILE) from None
        if not data:
            raise RelayError("要发的文件是空的，或者超过 20 MB", LOCAL_FILE)
        if sha256 and hashlib.sha256(data).hexdigest() != sha256:
            raise RelayError("要发的文件在提议以后被改过：没有发", LOCAL_FILE)
        got = self._json("POST", "/relay/send/uploads?" + urllib.parse.urlencode({"name": path.name}), raw=data,
                         timeout=UPLOAD_TIMEOUT_SEC)
        return str(got.get("upload_id") or "")

    def send(self, send_id: str, ref: str, text: Optional[str] = None, uploads: Sequence[str] = (), ttl_sec: int = 600) -> str:
        """Hand one send to the bot (202 queued; 200 the same send_id with the same content again: its status now); the
        status.  409 (the id with other content) and every other no is a ``RelayError``."""
        body: Dict[str, Any] = {"send_id": send_id, "ref": ref, "ttl_sec": ttl_sec}
        if text:
            body["text"] = text
        if uploads:
            body["uploads"] = list(uploads)
        return str(self._json("POST", "/relay/send", body, ok=(200, 202)).get("status") or "queued")

    def sent(self, send_id: str) -> dict:
        """``{"status", "error", ...}`` of a send; a half-sent one of an older bot reads ``partial``."""
        got = self._json("GET", "/relay/sends/" + urllib.parse.quote(send_id, safe=""))
        status, error = str(got.get("status") or ""), str(got.get("error") or "")
        half = _HALF.match(error)
        if status == "failed" and half:
            status, got = "partial", {**got, "sent": int(half.group(1)), "total": int(half.group(2))}
        return {**got, "status": status, "error": error}

    def deliver(self, send_id: str, ref: str, text: Optional[str], files: Sequence[Any], wait_sec: float,
                uploads: Optional[Sequence[str]] = None) -> Tuple[str, str]:
        """One message (with its files) handed over and watched until it is over: ``(status, error)``.  A final status
        (``sent`` … ``indeterminate``), or ``queued`` / ``sending`` when ``wait_sec`` ran out, or ``unknown`` when the bot
        could not be reached while handing over.  Before anything was handed over a ``RelayError`` is raised: nothing went.
        ``files``: paths, or ``(path, sha256)``; ``uploads``: ids of files already handed to the bot (then ``files`` is not
        looked at: a retry of the same ``send_id`` does not upload again)."""
        if uploads is None:
            uploads = [self.upload(*(p if isinstance(p, tuple) else (p,))) for p in files]
        uploads = list(uploads)
        try:
            self.send(send_id, ref, text, uploads)
        except RelayError as e:
            if e.status != 0:
                raise
            self._sleep(POLL_SEC)                                      # (it may have arrived: the same id asks again, once)
            try:
                self.send(send_id, ref, text, uploads)
            except RelayError as again:
                if again.status != 0:
                    raise
                return "unknown", "连不上机器人：不知道这一条它收到了没有"
        deadline, status = self._monotonic() + wait_sec, "queued"
        while True:
            try:
                got = self.sent(send_id)
                status = got["status"] or status
                if status in FINAL:
                    return status, got["error"]
            except RelayError:                                         # (handed over already: whatever this is, keep asking)
                pass
            if self._monotonic() >= deadline:
                return status, ""
            self._sleep(POLL_SEC)


# ── read-only helpers for tools ────────────────────────────────────────────────────────────────────────────────────────────
# A tool never holds a ``Relay`` (the object that can also send): it calls one of these, which make one, read, and let it go.

def fetch_screenshot(settings, ref: str) -> bytes:
    return Relay(settings).screenshot(ref)


def fetch_file(settings, ref: str, line_id: str) -> Tuple[bytes, str, str]:
    """``Relay.file`` for a tool: one file line's ``(bytes, name, content type)``."""
    return Relay(settings).file(ref, line_id)


def file_lines(settings, ref: str, last: int = 60) -> list:
    """The FILE lines among a chat's newest ``last`` lines, newest last: ``[{"id", "at", "who", "text"}]`` (read-only)."""
    lines = Relay(settings).chat(ref, max(1, min(int(last), 200))).get("lines") or []
    return [{"id": str(x.get("id") or ""), "at": x.get("at"), "who": str(x.get("who") or ""), "text": str(x.get("text") or "")}
            for x in lines if isinstance(x, dict) and x.get("kind") == "file" and x.get("id")]

