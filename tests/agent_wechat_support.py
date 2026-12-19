"""Shared setup of tests/test_agent_wechat_*.py and tests/test_agent_watch*.py: a scriptable fake of the bot's relay (a real HTTP
server on 127.0.0.1 with the routes of src/relay: health, chats, chat, chat/image, events, send, send/uploads, sends/<id>), the
settings that point at it, a fake clock.  Not a test module.  Every name, ref and word is invented.
"""

import json
import threading
import urllib.parse
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

from src.agent import settings as agent_settings

from test_agent_llm import make_settings

TOKEN = "t" * 32
ADMIN = "a1" * 6                  # the operator's own chat
HER = "c0" * 6
GROUP = "d1" * 6
OTHER = "e2" * 6
NAMES = {ADMIN: ("店主测试", "private"), HER: ("小美测试", "private"), GROUP: ("小美合作测试群", "group"), OTHER: ("路人测试", "private")}
PNG = b"\x89PNG\r\n\x1a\n" + b"\x00" * 64


class Clock:
    """A fake clock that is also the ``sleep`` and ``monotonic`` of what it is given to."""

    def __init__(self, now=1_800_000_000.0):
        self.t = now
        self.slept = []

    def __call__(self):
        return self.t

    def sleep(self, seconds):
        self.slept.append(seconds)
        self.t += seconds

    def advance(self, seconds):
        self.t += seconds


class FakeRelay:
    def __init__(self):
        self.token = TOKEN
        self.features = ["chat_peek:1", "agent_send:1", "agent_events:1"]
        self.admin_ref = ADMIN
        self.chats = {ref: {"ref": ref, "name": name, "kind": kind, "last_at": 1_800_000_000} for ref, (name, kind) in NAMES.items()}
        self.lines = {ref: [] for ref in NAMES}              # a chat's lines, oldest first
        self.images = {}                                      # (ref, line id) -> (bytes, content type, version)
        self.files = {}                                       # (ref, line id) -> (bytes, file name, content type) | "unproven" | "toobig" ("chat_file:1")
        self.file_route = True                                # False: an older bot with no /relay/chat/file (a plain 404)
        self.source_id = "a" * 32
        self.events, self.last, self.first = [], 0, None
        self.clock = None                                     # the bot's clock is this (a Clock) plus ``bot_offset``; None: a fixed time
        self.bot_offset = 0.0                                 # (the bot's computer may be hours away from the one the agent runs on: nothing may depend on it)
        self.serves_clock = True                              # False: an OLDER bot, whose events have no ``created`` and whose answers no ``now``
        self.flags = {"reset": False, "dropped": False}
        self.sends = {}                                       # send_id -> {"request", "status", "error", "polls"}
        self.uploads = {}                                     # upload_id -> (name, bytes)
        self.used = {}                                        # upload_id -> the send_id that took it
        self.went = []                                        # what really "went": (ref, text, [file names]) in order
        self.outcomes = []                                    # per new send: "sent" | "failed:<error>" | "indeterminate:<error>" | "partial" | "stuck"
        self.polls_before_final = 0
        self.down = False                                     # connections are dropped
        self.reject = {}                                      # path prefix -> (status, body) for the next call, popped
        self.too_many = 0                                     # the next N calls answer 429 with retry_after 3
        self.lose_next_post = False                           # the next POST /relay/send arrives and is queued, its answer is lost
        self.log = []                                         # (method, path without query)
        self.seen_auth = set()
        self.lock = threading.Lock()
        self.server = None

    # ── scripting ──
    def bot_now(self):
        """What the bot's clock says now."""
        return (self.clock() if self.clock is not None else 1_800_000_000.0) + self.bot_offset

    def event(self, ref, who="other", at=None, n=1, created=None, late=False):
        """An event the bot heard now (``created``: when it heard it, on ITS clock; default now).  ``at`` is WeChat's time of the line.
        ``late``: the bot says WeChat gave it the line long after it was typed (the key is there only when true, as the real feed's)."""
        with self.lock:
            self.last += 1
            kind = self.chats[ref]["kind"] if ref in self.chats else "private"
            self.events.append({"id": self.last, "ref": ref, "kind": kind, "who": who, "at": int(at or 1_800_000_000), "n": n,
                                "created": self.bot_now() if created is None else created, **({"late": True} if late else {})})
            return self.last

    def say(self, ref, text, who="某某", at=1_800_000_000, kind="text", **more):
        """A line in a chat (and nothing else: events are scripted with ``event``)."""
        n = len(self.lines[ref]) + 1
        self.lines[ref].append({"id": f"m{ref[:2]}{n}", "at": at, "who": who, "kind": kind, "text": text, "has_image": kind == "image", **more})
        return self.lines[ref][-1]

    def sends_to(self, ref):
        return [t for r, t, f in self.went if r == ref]

    def posts(self):
        return [p for m, p in self.log if m == "POST" and p == "/relay/send"]

    # ── serving ──
    def start(self):
        relay = self

        class Handler(BaseHTTPRequestHandler):
            def log_message(self, *a):
                pass

            def _send(self, status, body=None, raw=None, headers=()):
                data = raw if raw is not None else (b"" if body is None else json.dumps(body, ensure_ascii=False).encode("utf-8"))
                self.send_response(status)
                if raw is None and body is not None:
                    self.send_header("Content-Type", "application/json; charset=utf-8")
                for k, v in headers:
                    self.send_header(k, v)
                self.send_header("Content-Length", str(len(data)))
                self.end_headers()
                self.wfile.write(data)

            def _go(self, method):
                url = urllib.parse.urlsplit(self.path)
                query = urllib.parse.parse_qs(url.query)
                length = int(self.headers.get("Content-Length") or 0)
                body = self.rfile.read(length) if length else b""
                if relay.down:
                    self.connection.close()
                    return
                with relay.lock:
                    relay.log.append((method, url.path))
                    relay.seen_auth.add(self.headers.get("Authorization", ""))
                    if self.headers.get("Authorization") != "Bearer " + relay.token:
                        return self._send(401, {"error": "unauthorized"})
                    if relay.too_many > 0:
                        relay.too_many -= 1
                        return self._send(429, {"error": "too many", "retry_after": 3})
                    for prefix in list(relay.reject):
                        if url.path.startswith(prefix):
                            status, answer = relay.reject.pop(prefix)
                            return self._send(status, answer)
                    status, answer, raw, headers = relay.route(method, url.path, query, body)
                    if method == "POST" and url.path == "/relay/send" and relay.lose_next_post:
                        relay.lose_next_post = False
                        self.connection.close()
                        return
                self._send(status, answer, raw, headers)

            def do_GET(self):
                self._go("GET")

            def do_POST(self):
                self._go("POST")

        self.server = ThreadingHTTPServer(("127.0.0.1", 0), Handler)
        self.server.daemon_threads = True
        threading.Thread(target=lambda: self.server.serve_forever(poll_interval=0.02), daemon=True).start()
        return self

    def stop(self):
        self.server.shutdown()
        self.server.server_close()

    @property
    def url(self):
        return "http://127.0.0.1:%d" % self.server.server_address[1]

    # ── the routes ──
    def route(self, method, path, query, body):
        def one(key, default=""):
            return (query.get(key) or [default])[0]

        if method == "GET" and path == "/relay/health":
            agent = {"admin_ref": self.admin_ref, "last_poll_at": 1.0}
            if one("source") == "1" and self.source_id:
                agent["source_id"] = self.source_id
                agent["source_probe"] = getattr(self, "source_probe", True)
            return 200, {"ok": True, "features": list(self.features), "agent": agent}, None, ()
        if method == "GET" and path == "/relay/chats":
            q = one("q")
            found = [c for c in self.chats.values() if q in c["name"]][: int(one("limit", "20"))]
            return 200, {"chats": found}, None, ()
        if method == "GET" and path == "/relay/chat":
            chat = self.chats.get(one("ref"))
            if chat is None:
                return 404, {"error": "not found", "why": "这个号的聊天列表里没有这个 ref（先用 chats 列一下）"}, None, ()
            lines = self.lines[chat["ref"]][-int(one("last", "30")):]
            return 200, {"chat": {k: chat[k] for k in ("ref", "name", "kind")}, "lines": lines, "more": False}, None, ()
        if method == "GET" and path == "/relay/chat/image":
            got = self.images.get((one("ref"), one("id")))
            if got is None:
                return 404, {"error": "not found", "why": "这条消息的图片在 Windows 上没找到"}, None, ()
            data, ctype, version = got
            return 200, None, data, [("Content-Type", ctype)] + ([("X-Relay-Picture", version)] if version else [])
        if method == "GET" and path == "/relay/chat/file" and self.file_route:
            got = self.files.get((one("ref"), one("id")))
            if got is None:
                return 404, {"error": "not found", "absent": True, "why": "这个文件不在这台电脑上：请在电脑微信里点开它"}, None, ()
            if got == "unproven":
                return 404, {"error": "not found", "unproven": True, "why": "这台电脑上有几个可能是它的文件，认不准是哪一个：请在电脑微信里点开它"}, None, ()
            if got == "toobig":
                return 413, {"error": "too large", "why": "这个文件超过 20 MB"}, None, ()
            data, name, ctype = got
            return 200, None, data, [("Content-Type", ctype), ("X-Relay-File-Name", urllib.parse.quote(name))]
        if method == "GET" and path == "/relay/events":
            if one("probe") == "1":
                return 200, {"probe": True, "source_id": getattr(self, "event_source", self.source_id)}, None, ()
            after = int(one("after", "0"))
            now = {"now": self.bot_now()} if self.serves_clock else {}
            if self.source_id:
                now["source_id"] = self.source_id
            if after > self.last:
                return 200, {"events": [], "last": self.last, "reset": True, **now}, None, ()
            rows = [e if self.serves_clock else {k: v for k, v in e.items() if k not in ("created", "late")}
                    for e in self.events if e["id"] > after][: int(one("limit", "100"))]
            answer = {"events": rows, "last": self.last, **now}
            if self.flags["dropped"]:
                answer.update(dropped=True, first=(self.first or self.last))
            return 200, answer, None, ()
        if method == "POST" and path == "/relay/send/uploads":
            upload_id = "up-%04d" % (len(self.uploads) + 1)
            self.uploads[upload_id] = (one("name"), body)
            return 200, {"upload_id": upload_id, "size": len(body), "sha256": "x"}, None, ()
        if method == "POST" and path == "/relay/send":
            request = json.loads(body.decode("utf-8"))
            old = self.sends.get(request["send_id"])
            if old is not None:
                same = all(old["request"].get(k) == request.get(k) for k in ("ref", "text", "uploads"))
                return (200, {"send_id": request["send_id"], "status": old["status"]}, None, ()) if same else (409, {"error": "conflict"}, None, ())
            if request["ref"] not in self.chats:
                return 404, {"error": "not found", "why": "这个号的聊天列表里没有这个 ref（先用 chats 列一下）"}, None, ()
            for upload_id in request.get("uploads") or []:                  # (an upload is for ONE send, and has to exist)
                if upload_id not in self.uploads or self.used.get(upload_id, request["send_id"]) != request["send_id"]:
                    return 400, {"error": "bad upload", "why": "没有这个上传，或者它已经用在一次发送里了：" + upload_id}, None, ()
            for upload_id in request.get("uploads") or []:
                self.used[upload_id] = request["send_id"]
            outcome = self.outcomes.pop(0) if self.outcomes else "sent"
            self.sends[request["send_id"]] = {"request": request, "status": "queued", "error": "", "polls": 0, "outcome": outcome}
            return 202, {"send_id": request["send_id"], "status": "queued"}, None, ()
        if method == "GET" and path.startswith("/relay/sends/"):
            send = self.sends.get(path.rsplit("/", 1)[1])
            if send is None:
                return 404, {"error": "not found"}, None, ()
            send["polls"] += 1
            if send["status"] == "queued" and send["polls"] > self.polls_before_final and send["outcome"] != "stuck":
                status, _, error = send["outcome"].partition(":")
                send["status"], send["error"] = status, error
                if status == "sent":
                    request = send["request"]
                    names = [self.uploads[u][0] for u in request.get("uploads") or []]
                    self.went.append((request["ref"], request.get("text", ""), names))
            return 200, {"send_id": path.rsplit("/", 1)[1], "status": send["status"], "error": send["error"], "queued_at": 1.0, "sent_at": None}, None, ()
        return 404, {"error": "not found"}, None, ()


def make_env(tmp_path, relay, **provider):
    """``(settings, clock)``: settings under ``tmp_path`` whose config.json points at the fake relay; the folders made."""
    settings = make_settings(tmp_path, 1, **provider)
    Path(settings.config_file).write_text(json.dumps({"relay_url": relay.url, "token": TOKEN}), encoding="utf-8")
    agent_settings.prepare(settings)
    return settings, Clock()
