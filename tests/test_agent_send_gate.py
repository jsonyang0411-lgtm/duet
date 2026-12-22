"""发送门 (AGENT_SEND, 2026-12-09, src/relay/agent_send.py): the agent asks the bot to send a text / pictures / files into a
chat it names by its 读聊天 ``ref``; the bot sends through its own sending and notes every message for the PRM first.

The real relay HTTP server on 127.0.0.1 with a fake WeChat (what it sends is recorded; what it answers is set by the
test) and a fake chat reader, a fake clock; the delivery rounds are run by hand (``relay.tick()``), the relay's own
thread is not started.  The PRM side (what a send does to a creator's deal) is tests/test_agent_send_gate_prm.py.  Every
name, wxid and word is made up.
"""

from io import BytesIO
import json
import logging
import os
import re
import stat
import urllib.error
import urllib.request
from pathlib import Path
from types import SimpleNamespace

import pytest

from src.config import BotConfig
from src.relay import agent_send as door
from src.relay import peek
from src.relay.http import MAX_BODY_BYTES, _RelayHandler, serve
from src.relay.service import ClaudeRelay
from src.relay.store import RelayStore
from src.wechat import media, wcdb_backend
from src.wechat.window_controller import SendRefused

from portable_fs import DIR_MODE, FILE_MODE

TOKEN = "t" * 32
ADMIN = "wxid_admin_test"
HER = "wxid_creator01"
HER_NAME = "小美测试"
GROUP = "500000001@chatroom"
GROUP_NAME = "小美合作测试群"
OTHER = "wxid_other0002"
OTHER_NAME = "路人测试"
SECRET_WORDS = "我是机密话语XYZ"
SECRET_FILE = "机密文件QQQ.png"
PNG = b"\x89PNG\r\n\x1a\n" + b"\x00" * 64


class Clock:
    def __init__(self, now=1_000_000.0):
        self.now = now

    def __call__(self):
        return self.now


class Reader:
    """The chat reader of 读聊天 (the three methods ChatPeek needs): the session list, as WCDB would give it."""

    def __init__(self):
        self.chats = [{"chat": HER, "name": HER_NAME, "kind": "private", "last_at": 5.0},
                      {"chat": GROUP, "name": GROUP_NAME, "kind": "group", "last_at": 4.0},
                      {"chat": OTHER, "name": OTHER_NAME, "kind": "private", "last_at": 3.0}]
        self.readable = True
        self.pictures = {}

    def recent_chats(self, limit=20, query=""):
        return [dict(c) for c in self.chats] if self.readable else None

    def chat_lines(self, chat, last=30, before=None, **kw):
        return {"lines": [], "more": False}

    def chat_image(self, chat, message_id, item=""):
        return self.pictures.get(message_id)


def config(**over):
    values = dict(claude_relay="on", claude_relay_token=TOKEN, claude_relay_host="127.0.0.1", claude_relay_port=0,
                  claude_relay_prefix="cc", claude_relay_wxids=[], claude_relay_db=":memory:",
                  claude_relay_max_chars=1500, admin_wxid=ADMIN, claude_relay_read_chats="*", agent_send="on")
    values.update(over)
    return SimpleNamespace(**values)


def listen(relay):
    """The relay's HTTP server up, as ``ClaudeRelay.start`` leaves it (the doors open only on a listening relay), without the
    delivery thread: the tests run the rounds by hand."""
    relay._server = serve(relay, "127.0.0.1", 0, TOKEN)
    return relay._server


class Door:
    """The relay as Bot.run makes it with AGENT_SEND on (``serve`` without ``start``: no delivery thread), a fake WeChat."""

    def __init__(self, tmp_path, noter=None, unnoter=None, reader=None, **over):
        self.tmp_path = tmp_path
        self.clock = Clock()
        self.reader = reader or Reader()
        self.noter, self.unnoter = noter, unnoter
        self.over = {"claude_relay_db": str(tmp_path / "data" / "claude_relay.db"), **over}
        self.sent = []                              # (kind, chat, value, clock at the time)
        self.result = True                          # what the backend answers: True, False, a SendRefused; an exception raises
        self.start()

    def start(self):
        self.relay = ClaudeRelay(config(**self.over), store=RelayStore(":memory:"), send=self.send,
                                 send_file=self.send_file, clock=self.clock)
        self.attached = self.relay.set_chat_reader(self.reader)
        self.server = listen(self.relay)
        self.opened = self.relay.enable_agent_send(self.noter, self.unnoter)
        host, port = self.server.server_address[:2]
        self.url = f"http://{host}:{port}"

    def stop(self):
        self.relay.stop()                           # (shuts the server down too)

    def restart(self):
        """The bot stopped and started again over the same data folder."""
        self.stop()
        self.start()

    def _answer(self, kind, chat, value):
        self.sent.append((kind, chat, value, self.clock.now))
        if isinstance(self.result, Exception):
            raise self.result
        return self.result

    def send(self, chat, text):
        return self._answer("text", chat, text)

    def send_file(self, chat, path):
        return self._answer("file", chat, path)

    def call(self, path, body=None, *, method=None, token=TOKEN, raw=None, data=None, headers=()):
        payload = data if data is not None else raw if raw is not None else (
            None if body is None else json.dumps(body, ensure_ascii=False).encode())
        req = urllib.request.Request(self.url + path, data=payload, method=method or ("GET" if payload is None else "POST"))
        if token:
            req.add_header("Authorization", f"Bearer {token}")
        for key, value in headers:
            req.add_header(key, value)
        opener = urllib.request.build_opener(urllib.request.ProxyHandler({}))
        try:
            with opener.open(req, timeout=10) as resp:
                text = resp.read()
                return resp.status, json.loads(text) if text else None
        except urllib.error.HTTPError as e:
            text = e.read()
            return e.code, json.loads(text or b"null")

    def post(self, send_id, ref, **more):
        return self.call("/relay/send", {"send_id": send_id, "ref": ref, **more})

    def upload(self, name="图.png", data=PNG):
        return self.call("/relay/send/uploads?name=" + urllib.request.quote(name), data=data,
                         headers=[("Content-Type", "application/octet-stream")])

    def status(self, send_id):
        return self.call(f"/relay/sends/{send_id}")

    def ref(self, chat=HER):
        return peek.chat_ref(TOKEN, chat)

    def tick(self, advance=0.0):
        self.clock.now += advance
        self.relay.tick()

    def settle(self, rounds=12):
        """Rounds three seconds apart (a send that fails goes without a message: so a fixed number of them)."""
        for _ in range(rounds):
            self.tick(door.MIN_GAP_SEC)


@pytest.fixture
def make(tmp_path_factory):
    # 为长附件名保留路径空间，避免 Windows 把测试函数名也计入路径上限。
    tmp_path = tmp_path_factory.mktemp("send").resolve()
    made = []

    def build(**kw):
        made.append(Door(tmp_path, **kw))
        return made[-1]
    yield build
    for d in made:
        d.stop()


@pytest.fixture
def d(make):
    return make()


# ── off, and where it cannot be on ────────────────────────────────────────

def test_off_every_path_is_an_unknown_one_and_nothing_is_announced(make):
    d = make(agent_send="off")
    assert d.opened is False and d.relay.agent_send is None
    unknown = d.call("/relay/nothing")
    assert unknown == (404, {"error": "not found"})
    assert d.call("/relay/health")[1]["features"] == ["chat_peek:1"]
    assert d.post("a1", d.ref(), text="你好") == unknown
    assert d.call("/relay/send/uploads?name=a.png", data=PNG) == unknown
    assert d.status("a1") == unknown
    d.tick(10)
    assert d.sent == []
    assert BotConfig().agent_send == "off"
    assert d.call("/relay/send", {"send_id": "a1"}, token="wrong")[0] == 401           # (the token first, as ever)


@pytest.mark.parametrize("over", [
    {"wechat_backend": "edge"},                                    # the Mac's side: no WeChat to send with
    {"prm_edge": "on"},                                           # the Windows edge: the Mac would take the line for an operator's
    {"claude_relay_read_chats": ""},                              # nothing it may read, nothing it may send into
    {"claude_relay_read_chats": "off"},
    {"claude_relay": "off"},
])
def test_where_the_settings_stop_it_the_door_stays_shut(make, over, caplog):
    caplog.set_level(logging.WARNING)
    d = make(**over)
    assert d.opened is False and d.relay.agent_send is None
    assert "agent_send:1" not in d.call("/relay/health")[1]["features"]
    assert d.post("a1", d.ref(), text="你好") == (404, {"error": "not found"})
    assert "AGENT_SEND is on, but the door stays shut" in caplog.text


@pytest.mark.parametrize("path", ["/relay/send", "/relay/send/uploads?name=a.png", "/relay/events", "/relay/notify", "/relay/nothing"])
def test_closed_post_consumes_the_short_body_before_the_404(path):
    # A POSIX socket can deliver the error even if bytes remain unread, so check ordering directly.
    handler = object.__new__(_RelayHandler)
    handler.close_connection = False
    handler.path, handler.token = path, TOKEN.encode()
    handler.relay = SimpleNamespace(agent_send=None)
    handler.headers = {"Authorization": "Bearer " + TOKEN, "Content-Length": str(len(PNG))}
    handler.rfile = BytesIO(PNG)
    deadlines, replies = [], []
    handler.connection = SimpleNamespace(settimeout=deadlines.append)
    handler._json = lambda status, result: replies.append((status, result, handler.rfile.tell()))
    handler.do_POST()
    assert replies == [(404, {"error": "not found"}, len(PNG))]
    assert handler.close_connection and deadlines and 0 < deadlines[0] <= 1
    for size in ("-1", "?", str(MAX_BODY_BYTES + 1)):
        handler.headers["Content-Length"] = size
        handler.rfile.seek(0)
        handler.do_POST()
        assert replies[-1] == (404, {"error": "not found"}, 0)


def test_a_backend_that_cannot_read_chats_or_send_keeps_it_shut(tmp_path):
    class NoReader:
        pass
    d = Door(tmp_path, reader=NoReader())
    try:
        assert d.attached is False and d.opened is False
        assert d.post("a1", "0" * 12, text="你好")[0] == 404
    finally:
        d.stop()
    relay = ClaudeRelay(config(), store=RelayStore(":memory:"), send=None)       # no WeChat to send with
    relay.set_chat_reader(Reader())
    listen(relay)
    assert relay.enable_agent_send() is False
    relay.stop()
    relay = ClaudeRelay(config(), store=RelayStore(":memory:"), send=lambda c, t: True)
    relay.set_chat_reader(Reader())
    listen(relay)
    assert relay.enable_agent_send(noter=lambda *a, **k: None) is False             # (a note without its un-note)
    relay.stop()


def test_the_door_opens_only_with_its_features_announced(d):
    assert d.opened is True
    assert d.call("/relay/health")[1]["features"] == ["chat_peek:1", "agent_send:1"]


# ── the routes ────────────────────────────────────────────────────────────

def test_a_text_is_queued_then_sent_into_the_chat_of_its_ref_and_nothing_else(d):
    status, body = d.post("send-1", d.ref(), text="你好呀")
    assert (status, body) == (202, {"send_id": "send-1", "status": "queued"})
    got = d.status("send-1")[1]
    assert (got["status"], got["error"], got["sent_at"]) == ("queued", "", None) and got["queued_at"] == d.clock.now
    assert set(got) == {"send_id", "status", "error", "queued_at", "sent_at", "sent", "total"}
    assert d.sent == []                                          # (the delivery thread sends)
    d.tick()
    assert d.sent == [("text", HER, "你好呀", d.clock.now)]
    got = d.status("send-1")[1]
    assert (got["status"], got["error"], got["sent_at"]) == ("sent", "", d.clock.now)
    d.post("send-2", d.ref(GROUP), text="大家好")
    d.settle()
    assert [(k, c, v) for k, c, v, _ in d.sent] == [("text", HER, "你好呀"), ("text", GROUP, "大家好")]
    assert d.status("nothing-here") == (404, {"error": "not found"})


def test_the_same_send_id_is_never_sent_twice(d):
    assert d.post("s1", d.ref(), text="一句话")[0] == 202
    assert d.post("s1", d.ref(), text="一句话", ttl_sec=3000) == (200, {"send_id": "s1", "status": "queued"})   # the ttl may differ
    d.tick()
    assert d.post("s1", d.ref(), text="一句话") == (200, {"send_id": "s1", "status": "sent"})
    for other in ({"text": "另一句话"}, {"text": "一句话", "uploads": ["up-x"]}):
        status, body = d.post("s1", d.ref(), **other)
        assert (status, body["error"]) == (409, "conflict"), other
    assert d.post("s1", d.ref(OTHER), text="一句话")[0] == 409           # (another chat is other content)
    d.settle()
    assert len(d.sent) == 1
    d.restart()                                                      # a retry after the bot restarted: still known
    assert d.post("s1", d.ref(), text="一句话") == (200, {"send_id": "s1", "status": "sent"})
    d.settle()
    assert len(d.sent) == 1 and d.status("s1")[1]["status"] == "sent"


@pytest.mark.parametrize("path", [
    "/relay/send", "/relay/send/uploads?name=x", "/relay/notify", "/relay/jobs/7/heartbeat",
    "/relay/jobs/7/outfiles?name=x", "/relay/jobs/7/operator-files?name=x", "/relay/unknown",
])
@pytest.mark.parametrize("authorization", ["", "Bearer wrong"])
def test_bad_token_post_drains_before_401_without_dispatch(path, authorization):
    handler = object.__new__(_RelayHandler)
    handler.command, handler.path, handler.token = "POST", path, TOKEN.encode()
    handler.client_address = ("127.0.0.1", 1)
    handler.headers = {"Content-Length": "3"}
    if authorization:
        handler.headers["Authorization"] = authorization
    handler.rfile = BytesIO(b"abcNEXT")
    handler._body = lambda: pytest.fail("untrusted JSON must not be decoded")
    replies, deadlines = [], []
    handler.connection = SimpleNamespace(settimeout=deadlines.append)
    handler._json = lambda status, result: replies.append((status, result, handler.rfile.tell()))
    handler.do_POST()
    assert replies == [(401, {"error": "unauthorized"}, 3)]
    assert handler.close_connection and deadlines and 0 < deadlines[0] <= 1
    assert handler.rfile.read() == b"NEXT"


@pytest.mark.parametrize("method", ["GET", "PUT"])
def test_bad_token_without_post_does_not_read_a_body(method):
    handler = object.__new__(_RelayHandler)
    handler.command, handler.path = method, "/relay/send"
    handler.client_address = ("127.0.0.1", 1)
    handler.headers = {"Content-Length": "3"}
    handler._discard_short_post = lambda: pytest.fail("not a POST")
    replies = []
    handler._json = lambda status, result: replies.append(status)
    assert not handler._authorized() and replies == [401]


def test_unauthorized_send_with_split_json_returns_complete_401(d):
    import http.client
    import time
    body = json.dumps({"send_id": "denied", "ref": d.ref(), "text": "test"}).encode()
    conn = http.client.HTTPConnection(*d.server.server_address[:2], timeout=5)
    try:
        conn.putrequest("POST", "/relay/send")
        conn.putheader("Authorization", "Bearer wrong")
        conn.putheader("Content-Type", "application/json")
        conn.putheader("Content-Length", str(len(body)))
        conn.endheaders(body[:1])
        time.sleep(.04)
        conn.send(body[1:])
        response = conn.getresponse()
        assert response.status == 401 and json.loads(response.read()) == {"error": "unauthorized"}
    finally:
        conn.close()
    assert d.status("denied")[0] == 404 and not d.sent


@pytest.mark.parametrize("action", ["outfiles", "operator-files"])
@pytest.mark.parametrize("case,expected", [("unnamed", 400), ("missing", 404), ("already_read", 404), ("disk_error", 400)])
def test_job_file_refusal_drains_only_before_reading(action, case, expected):
    def store(job_id, name, read, length):
        if case == "disk_error":
            raise OSError("cannot open file")
        if case == "already_read":
            assert read(length) == b"abc"
        return None

    handler = object.__new__(_RelayHandler)
    handler.command, handler.token = "POST", TOKEN.encode()
    handler.path = f"/relay/jobs/7/{action}" + ("" if case == "unnamed" else "?name=x")
    handler.relay = SimpleNamespace(outfile=store, operator_file=store)
    handler.headers = {"Authorization": "Bearer " + TOKEN, "Content-Length": "3"}
    handler.rfile = BytesIO(b"abcNEXT")
    handler.connection = SimpleNamespace(settimeout=lambda t: None)
    replies = []
    handler._json = lambda status, result: replies.append((status, handler.rfile.tell()))
    handler.do_POST()
    assert replies == [(expected, 3)] and handler.close_connection
    assert handler.rfile.read() == b"NEXT"


def test_what_is_refused_and_how(d):
    ref = d.ref()
    cases = [
        (400, {"send_id": "ok", "ref": ref, "text": "x", "to": "wxid_creator01"}),      # another key
        (400, {"send_id": "ok", "ref": ref, "text": "x", "chat_id": HER}),
        (400, {"send_id": "ok", "ref": ref, "text": "x", "extra": 1}),
        (400, {"ref": ref, "text": "x"}),                                               # no send_id
        (400, {"send_id": "", "ref": ref, "text": "x"}),
        (400, {"send_id": "a b", "ref": ref, "text": "x"}),
        (400, {"send_id": "x" * 65, "ref": ref, "text": "x"}),
        (400, {"send_id": 5, "ref": ref, "text": "x"}),
        (400, {"send_id": "ok", "text": "x"}),                                          # no ref
        (400, {"send_id": "ok", "ref": ref[:11], "text": "x"}),
        (400, {"send_id": "ok", "ref": "z" * 12, "text": "x"}),
        (400, {"send_id": "ok", "ref": HER, "text": "x"}),                              # a wxid is no ref
        (400, {"send_id": "ok", "ref": ref, "text": 5}),
        (400, {"send_id": "ok", "ref": ref}),                                           # nothing to send
        (400, {"send_id": "ok", "ref": ref, "text": "   "}),
        (400, {"send_id": "ok", "ref": ref, "text": "x", "uploads": "up-1"}),
        (400, {"send_id": "ok", "ref": ref, "text": "x", "uploads": [5]}),
        (400, {"send_id": "ok", "ref": ref, "text": "x", "uploads": [f"up-{n}" for n in range(10)]}),
        (400, {"send_id": "ok", "ref": ref, "text": "x", "uploads": ["up-1", "up-1"]}),
        (400, {"send_id": "ok", "ref": ref, "text": "x", "uploads": ["up-nothing"]}),   # no such upload
        (400, {"send_id": "ok", "ref": ref, "text": "x", "ttl_sec": 59}),
        (400, {"send_id": "ok", "ref": ref, "text": "x", "ttl_sec": 3601}),
        (400, {"send_id": "ok", "ref": ref, "text": "x", "ttl_sec": True}),
        (400, {"send_id": "ok", "ref": ref, "text": "x", "ttl_sec": "600"}),
        (413, {"send_id": "ok", "ref": ref, "text": "长" * 1501}),
        (404, {"send_id": "ok", "ref": "0" * 12, "text": "x"}),                          # no chat of that ref
    ]
    for want, body in cases:
        status, answer = d.call("/relay/send", body)
        assert status == want, (status, answer, body)
        assert "error" in answer
    assert d.call("/relay/send", raw=b"not json")[0] == 400
    assert d.call("/relay/send", raw=b"[1, 2]")[0] == 400
    assert d.call("/relay/send", {"send_id": "ok", "ref": ref, "text": "x"}, token="wrong")[0] == 401
    assert d.status("ok") == (404, {"error": "not found"})                                # none of them was kept
    assert d.post("ok", ref, text="长" * 1500)[0] == 202 and d.post("ok2", ref.upper(), text="x", ttl_sec=60)[0] == 202
    assert d.post("ok3", ref, text="x", ttl_sec=3600)[0] == 202 and d.post("ok4", ref, text="x", ttl_sec=None)[0] == 202


def test_a_chat_the_read_switch_does_not_allow_is_403_and_one_that_is_gone_404(make):
    d = make(claude_relay_read_chats=f" 小美 测试 ，{GROUP_NAME}")
    assert d.post("a1", d.ref(HER), text="x")[0] == 202
    assert d.post("a2", d.ref(GROUP), text="x")[0] == 202
    status, body = d.post("a3", d.ref(OTHER), text="x")
    assert (status, body["error"]) == (403, "not allowed") and "CLAUDE_RELAY_READ_CHATS" in body["why"]
    assert d.status("a3")[0] == 404
    d.reader.readable = False
    assert d.post("a4", d.ref(HER), text="x")[0] == 503                      # (WeChat's database cannot be read now)
    assert d.post("a1", d.ref(HER), text="x") == (200, {"send_id": "a1", "status": "queued"})   # a known send_id needs no look
    d.reader.readable = True
    d.settle()
    assert [c for _, c, _, _ in d.sent] == [HER, GROUP]


def test_the_ref_is_looked_at_again_right_before_the_first_message_goes(d):
    d.post("gone", d.ref(HER), text="一")
    d.post("renamed", d.ref(OTHER), text="二")
    d.post("fine", d.ref(GROUP), text="三")
    d.reader.chats = [c for c in d.reader.chats if c["chat"] != HER]            # she left the session list
    d.over["claude_relay_read_chats"] = "x"
    d.relay.peek.allowed = peek.Allowed(False, frozenset({peek.name_key(GROUP_NAME), peek.name_key("路人改名")}))
    for c in d.reader.chats:
        if c["chat"] == OTHER:
            c["name"] = "路人又改名"                                            # renamed: the list does not allow it now
    d.settle()
    assert d.status("gone")[1]["status"] == "failed" and d.status("gone")[1]["error"].startswith("chat_gone")
    assert d.status("renamed")[1]["status"] == "failed" and d.status("renamed")[1]["error"].startswith("not_allowed")
    assert d.status("fine")[1]["status"] == "sent"
    assert d.sent == [("text", GROUP, "三", d.sent[0][3])]                      # nothing went anywhere else


def test_a_database_that_cannot_be_read_holds_a_send_back_until_it_can_or_the_ttl_ends(d):
    d.post("late", d.ref(), text="等一等", ttl_sec=600)
    d.post("never", d.ref(GROUP), text="来不及", ttl_sec=60)
    d.reader.readable = False
    d.tick(1)
    d.tick(10)
    assert d.sent == [] and d.status("late")[1]["status"] == "queued"
    d.tick(100)                                                                    # "never" is out of time now
    assert d.status("never")[1]["status"] == "expired" and d.status("late")[1]["status"] == "queued"
    d.reader.readable = True
    d.settle()
    assert d.status("late")[1]["status"] == "sent" and [v for _, _, v, _ in d.sent] == ["等一等"]


def test_more_than_sixty_sends_in_an_hour_are_429_with_the_wait_and_the_hour_passing_frees_them(d):
    for n in range(door.PER_HOUR):
        d.clock.now += 10
        assert d.post(f"s{n}", d.ref(), text=f"第{n}句")[0] == 202
    status, body = d.post("one-more", d.ref(), text="再一句")
    assert (status, body["error"]) == (429, "too many")
    assert 0 < body["retry_after"] <= 3601 and body["retry_after"] == 3600 - (d.clock.now - (1_000_000.0 + 10)) + 1
    assert d.status("one-more")[0] == 404
    assert d.post("s0", d.ref(), text="第0句")[0] == 200                         # (a known send_id is no new send)
    d.clock.now += body["retry_after"]
    assert d.post("one-more", d.ref(), text="再一句")[0] == 202


def test_a_loop_of_posts_cannot_hammer_the_database_with_lookups(d):
    for n in range(door.LOOKUPS_PER_MIN):
        assert d.post(f"u{n}", "0" * 12, text="x")[0] == 404
    status, body = d.post("more", "0" * 12, text="x")
    assert (status, body["error"]) == (429, "too many") and 0 < body["retry_after"] <= 61
    d.clock.now += 61
    assert d.post("more", "0" * 12, text="x")[0] == 404


def test_a_send_that_waited_past_its_ttl_is_expired_and_never_goes(d):
    d.post("old", d.ref(), text="过期的话", ttl_sec=60)
    d.post("new", d.ref(), text="新的话", ttl_sec=600)
    d.tick(61)
    got = d.status("old")[1]
    assert got["status"] == "expired" and got["error"].startswith("ttl_sec") and got["sent_at"] is None
    d.settle()
    assert [v for _, _, v, _ in d.sent] == ["新的话"] and d.status("new")[1]["status"] == "sent"
    assert d.post("old", d.ref(), text="过期的话") == (200, {"send_id": "old", "status": "expired"})
    d.settle()
    assert len(d.sent) == 1                                                       # (a retry of an expired send is no new send)


# ── order and pace ────────────────────────────────────────────────────────

def test_sends_go_in_order_text_first_then_files_one_message_a_round_three_seconds_apart(d):
    a = d.upload("a.png")[1]["upload_id"]
    b = d.upload("b.pdf", b"%PDF-1.4 test")[1]["upload_id"]
    assert d.post("first", d.ref(), text="先发这句", uploads=[a, b])[0] == 202
    assert d.post("second", d.ref(GROUP), text="再发这句")[0] == 202
    assert d.post("third", d.ref(OTHER), uploads=[d.upload("c.png")[1]["upload_id"]])[0] == 202
    d.tick()
    assert [(k, c) for k, c, _, _ in d.sent] == [("text", HER)]
    assert d.status("first")[1]["status"] == "sending"
    d.tick()                                                                      # the same second: the gap holds it
    d.tick(2.9)
    assert len(d.sent) == 1
    d.tick(0.1)
    assert [(k, Path(v).name if k == "file" else v) for k, _, v, _ in d.sent] == [("text", "先发这句"), ("file", "a.png")]
    d.settle()
    assert [(k, c, Path(v).name if k == "file" else v) for k, c, v, _ in d.sent] == [
        ("text", HER, "先发这句"), ("file", HER, "a.png"), ("file", HER, "b.pdf"),
        ("text", GROUP, "再发这句"), ("file", OTHER, "c.png")]
    times = [t for _, _, _, t in d.sent]
    assert all(later - earlier >= door.MIN_GAP_SEC for earlier, later in zip(times, times[1:]))
    assert [d.status(s)[1]["status"] for s in ("first", "second", "third")] == ["sent"] * 3
    assert door.MIN_GAP_SEC == 3 and door.PER_HOUR == 60


def test_a_send_goes_on_after_its_ttl_once_it_has_started(d):
    f = d.upload("a.png")[1]["upload_id"]
    d.post("slow", d.ref(), text="先", uploads=[f], ttl_sec=60)
    d.tick()                                                                      # the text went
    d.tick(59)                                                                    # (still in its minute)
    d.tick(10)                                                                    # past the ttl: it started, so it ends
    assert d.status("slow")[1]["status"] == "sent" and len(d.sent) == 2


# ── when the backend says no ──────────────────────────────────────────────

def test_a_message_the_backend_refuses_fails_the_send_with_the_reason_and_nothing_after_it_goes(d):
    d.result = SendRefused(wcdb_backend.NAMESAKE.format(name=HER_NAME))
    d.post("refused", d.ref(), text="不会发出去的话")
    d.post("next", d.ref(GROUP), text="后面的话")
    d.tick()
    got = d.status("refused")[1]
    assert got["status"] == "failed" and got["sent_at"] is None
    assert got["error"].startswith("NAMESAKE: ") and HER_NAME in got["error"]
    d.result = True
    d.settle()
    assert [v for _, _, v, _ in d.sent] == ["不会发出去的话", "后面的话"]            # (the next one is another send)
    assert d.status("next")[1]["status"] == "sent" and d.status("refused")[1]["status"] == "failed"


@pytest.mark.parametrize("name, args", [("NAMESAKE", {"name": "小美"}), ("GROUP_NO_NAME", {}), ("UNKNOWN_NAME", {}),
                                        ("WRONG_CHAT", {"name": "小美", "title": "别人"}),
                                        ("NOT_A_GROUP", {"name": "合作群", "title": "小美美"})])
def test_each_refusal_is_named_by_its_code(d, name, args):
    d.result = SendRefused(getattr(wcdb_backend, name).format(**args))
    d.post("r", d.ref(), text="x")
    d.tick()
    assert d.status("r")[1]["error"].startswith(f"{name}: ")


def test_a_plain_no_is_not_sent_and_another_text_of_the_backend_is_given_as_it_is(d):
    d.result = False
    d.post("a", d.ref(), text="x")
    d.tick()
    assert d.status("a")[1] == {**d.status("a")[1], "status": "failed", "error": "not_sent"}
    d.result = SendRefused("某个别的原因")
    d.post("b", d.ref(), text="y")
    d.tick(3)
    assert (d.status("b")[1]["status"], d.status("b")[1]["error"]) == ("failed", "某个别的原因")


def test_a_file_that_fails_after_the_text_says_how_far_it_got(d):
    f = d.upload("a.png")[1]["upload_id"]
    d.post("half", d.ref(), text="文字先发了", uploads=[f])
    d.tick()
    d.result = SendRefused(wcdb_backend.GROUP_NO_NAME)
    d.tick(3)
    got = d.status("half")[1]
    assert got["status"] == "partial" and got["error"].startswith("sent_so_far=1/2; GROUP_NO_NAME: ")
    d.settle()
    assert len(d.sent) == 2                                                       # never tried again


def test_a_backend_that_raises_leaves_the_send_indeterminate_and_it_is_never_sent_again(d, caplog):
    caplog.set_level(logging.DEBUG)
    d.result = RuntimeError(f"boom {SECRET_WORDS}")
    d.post("boom", d.ref(), text=SECRET_WORDS)
    d.tick()
    got = d.status("boom")[1]
    assert (got["status"], got["error"]) == ("indeterminate", "send_error")
    d.result = True
    d.settle()
    assert len(d.sent) == 1 and d.post("boom", d.ref(), text=SECRET_WORDS)[1]["status"] == "indeterminate"
    assert SECRET_WORDS not in caplog.text and "RuntimeError" in caplog.text


def test_a_missing_upload_or_a_backend_without_files_fails_before_anything_goes(d):
    f = d.upload("a.png")[1]["upload_id"]
    d.post("lost", d.ref(), text="带图的话", uploads=[f])
    for path in (d.tmp_path / "data" / "agent_send_uploads").rglob("a.png"):
        path.unlink()
    d.settle()
    assert d.status("lost")[1]["status"] == "failed" and d.status("lost")[1]["error"] == "upload_missing"
    assert d.sent == []                                                           # not even the text
    nofiles = ClaudeRelay(config(), store=RelayStore(":memory:"), send=lambda c, t: True, send_file=None)
    nofiles.set_chat_reader(Reader())
    listen(nofiles)
    assert nofiles.enable_agent_send() is True
    chunks = iter([PNG, b""])
    f = nofiles.agent_send.upload("b.png", lambda n: next(chunks), len(PNG))[1]["upload_id"]
    assert nofiles.agent_send.post_send({"send_id": "nf", "ref": peek.chat_ref(TOKEN, HER), "uploads": [f]})[0] == 202
    nofiles.tick()
    assert nofiles.agent_send.status("nf")["error"].startswith("files_unsupported")
    nofiles.stop()


class FailingDb:
    """The door's connection, refusing the writes ``fails`` says (a disk full, a database busy)."""

    def __init__(self, real, fails):
        self.real, self.fails, self.refused = real, fails, 0

    def execute(self, sql, *args):
        if self.fails(sql):
            self.refused += 1
            raise __import__("sqlite3").OperationalError("database is locked")
        return self.real.execute(sql, *args)

    def __getattr__(self, name):
        return getattr(self.real, name)


def test_a_database_that_fails_after_a_message_went_never_lets_it_go_twice(d):
    agent = d.relay.agent_send
    d.post("db1", d.ref(), text="只能发一次")
    agent._conn = FailingDb(agent._conn, lambda sql: sql.startswith("UPDATE agent_sends") and bool(d.sent))
    d.tick()
    assert len(d.sent) == 1
    d.settle()                                                                    # the database still refuses: nothing goes
    assert len(d.sent) == 1 and agent._conn.refused >= 1 and "db1" in {r for r in agent._stuck}
    agent._conn = agent._conn.real                                                # the database is back
    d.settle()
    assert len(d.sent) == 1
    got = d.status("db1")[1]
    assert got["status"] == "indeterminate" and got["error"].startswith("bookkeeping_failed")


def test_a_database_that_fails_when_a_send_is_ended_does_not_send_it_again_either(d):
    agent = d.relay.agent_send
    f = d.upload("a.png")[1]["upload_id"]
    d.post("db2", d.ref(), text="两条", uploads=[f])
    d.tick()
    agent._conn = FailingDb(agent._conn, lambda sql: sql.startswith("UPDATE agent_sends SET status"))
    d.result = SendRefused("文件不行")
    d.tick(3)                                                                     # the file is refused; the database cannot say so
    d.settle()
    assert len(d.sent) == 2                                                       # nothing sent a third time
    agent._conn = agent._conn.real
    d.settle()
    assert len(d.sent) == 2 and d.status("db2")[1]["status"] == "indeterminate"


def test_a_lookup_that_raises_holds_a_send_back_and_a_post_gets_503(d):
    d.post("look", d.ref(), text="等一等")
    real = d.reader.recent_chats
    d.reader.recent_chats = lambda *a, **k: (_ for _ in ()).throw(RuntimeError("the database went away"))
    d.tick(3)
    assert d.sent == [] and d.status("look")[1]["status"] == "queued"
    assert d.post("look2", d.ref(), text="x")[0] == 503
    d.reader.recent_chats = real
    d.settle()
    assert d.status("look")[1]["status"] == "sent"


# ── the restart ───────────────────────────────────────────────────────────

def test_a_send_found_going_out_at_start_up_is_indeterminate_and_never_sent_again(d):
    f = d.upload("a.png")[1]["upload_id"]
    d.post("mid", d.ref(), text="第一条", uploads=[f])
    d.post("waiting", d.ref(GROUP), text="还没开始")
    d.tick()                                                                      # its text went, the file did not
    assert d.status("mid")[1]["status"] == "sending" and len(d.sent) == 1
    d.restart()
    got = d.status("mid")[1]
    assert got["status"] == "indeterminate" and got["error"].startswith("restart")
    assert d.status("waiting")[1]["status"] == "queued"                           # one not started is still to go
    d.settle()
    assert [(k, c) for k, c, _, _ in d.sent] == [("text", HER), ("text", GROUP)]
    assert d.status("mid")[1]["status"] == "indeterminate" and d.status("waiting")[1]["status"] == "sent"
    d.tick(door.SENT_FILES_KEEP_SEC + 1)
    assert not list((d.tmp_path / "data" / "agent_send_uploads").rglob("a.png"))      # (its file is not kept)


def test_the_text_of_a_send_that_is_over_is_not_kept_but_the_row_is(d):
    d.post("s", d.ref(), text=SECRET_WORDS)
    d.tick()
    import sqlite3
    row = sqlite3.connect(d.tmp_path / "data" / "agent_send.db").execute("SELECT text, status FROM agent_sends").fetchone()
    assert row == ("", "sent")
    assert stat.S_IMODE(os.stat(d.tmp_path / "data" / "agent_send.db").st_mode) == FILE_MODE


# ── uploads ───────────────────────────────────────────────────────────────

def test_an_upload_is_kept_private_used_in_one_send_only_and_deleted_after_it(d):
    status, body = d.upload("图 1.png")
    assert status == 200 and set(body) == {"upload_id", "size", "sha256"}
    import hashlib
    assert body["size"] == len(PNG) and body["sha256"] == hashlib.sha256(PNG).hexdigest()
    folder = d.tmp_path / "data" / "agent_send_uploads" / body["upload_id"]
    [kept] = list(folder.iterdir())
    assert kept.name == "图 1.png" and kept.read_bytes() == PNG
    assert stat.S_IMODE(os.stat(kept).st_mode) == FILE_MODE
    assert stat.S_IMODE(os.stat(folder).st_mode) == DIR_MODE
    assert d.post("one", d.ref(), uploads=[body["upload_id"]])[0] == 202
    status, answer = d.post("two", d.ref(GROUP), uploads=[body["upload_id"]])      # used by another send
    assert (status, answer["error"]) == (400, "bad upload")
    assert d.post("one", d.ref(), uploads=[body["upload_id"]]) == (200, {"send_id": "one", "status": "queued"})
    d.settle()
    assert d.status("one")[1]["status"] == "sent" and d.sent[0][2] == str(kept)
    assert kept.exists()                                                           # (WeChat may still read it a moment)
    d.tick(door.SENT_FILES_KEEP_SEC + 1)
    assert not kept.exists() and not folder.exists()
    assert d.post("three", d.ref(), uploads=[body["upload_id"]])[0] == 400


def test_an_upload_that_is_refused_leaves_its_file_for_a_later_try_and_an_unused_one_goes_after_a_day(d):
    up = d.upload("a.png")[1]["upload_id"]
    assert d.post("x", "0" * 12, uploads=[up])[0] == 404                            # no such chat: the upload is not taken
    assert d.post("x", d.ref(), uploads=[up])[0] == 202
    lone = d.upload("lone.png")[1]["upload_id"]
    path = next((d.tmp_path / "data" / "agent_send_uploads" / lone).iterdir())
    d.tick(door.UPLOAD_KEEP_SEC - 100)
    assert path.exists()                                                           # (not a day old yet)
    d.tick(200)
    assert not path.exists() and d.post("y", d.ref(GROUP), uploads=[lone])[0] == 400
    assert d.status("x")[1]["status"] == "expired"                                  # (the send that held `up` ran out too)


def test_an_upload_over_the_cap_or_without_a_name_or_a_body_is_refused(d, monkeypatch):
    assert door.MAX_UPLOAD_BYTES == 20 * 1024 * 1024
    monkeypatch.setattr(door, "MAX_UPLOAD_BYTES", 100)
    assert d.upload("big.png", b"x" * 100)[0] == 200
    status, body = d.upload("big.png", b"x" * 101)
    assert (status, body["error"], body["max_bytes"]) == (413, "too big", 100)
    assert d.call("/relay/send/uploads", data=b"abc")[0] == 400                    # no name
    assert d.call("/relay/send/uploads?name=a.png", data=b"")[0] == 400            # no body
    assert d.call("/relay/send/uploads?name=a.png", data=b"abc", token="wrong")[0] == 401
    folders = list((d.tmp_path / "data" / "agent_send_uploads").iterdir())
    assert len(folders) == 1                                                       # (the refused ones left nothing)


@pytest.mark.parametrize("case,expected", [("unnamed", 400), ("cap", 413), ("full", 429), ("token", 401)])
def test_early_upload_refusal_consumes_only_the_declared_short_body(d, monkeypatch, case, expected):
    if case == "cap":
        monkeypatch.setattr(door, "MAX_UPLOAD_BYTES", 2)
    if case == "full":
        monkeypatch.setattr(door, "PENDING_UPLOADS_MAX", 0)
    handler = object.__new__(_RelayHandler)
    handler.relay, handler.command, handler.token = d.relay, "POST", TOKEN.encode()
    handler.path = door.UPLOAD_PATH + ("" if case == "unnamed" else "?name=test.png")
    handler.client_address = ("127.0.0.1", 1)
    handler.close_connection = False
    token = "wrong" if case == "token" else TOKEN
    handler.headers = {"Authorization": "Bearer " + token, "Content-Length": "3"}
    handler.rfile = BytesIO(b"abcNEXT")
    deadlines, replies = [], []
    handler.connection = SimpleNamespace(settimeout=deadlines.append)
    handler._json = lambda status, result: replies.append((status, handler.rfile.tell()))
    handler.do_POST()
    assert replies == [(expected, 3)]
    assert handler.close_connection and any(t and 0 < t <= 1 for t in deadlines)
    assert handler.rfile.read() == b"NEXT"
    assert d.relay.agent_send._reserved == [0, 0] and not d.sent
    assert not list(d.relay.agent_send._files.rglob("*"))


def test_upload_without_name_with_split_body_returns_complete_json(d):
    import http.client
    import time
    host, port = d.server.server_address[:2]
    conn = http.client.HTTPConnection(host, port, timeout=5)
    try:
        conn.putrequest("POST", door.UPLOAD_PATH)
        conn.putheader("Authorization", "Bearer " + TOKEN)
        conn.putheader("Content-Length", "3")
        conn.endheaders(b"a")
        time.sleep(.04)
        conn.send(b"bc")
        response = conn.getresponse()
        assert response.status == 400 and "name" in json.loads(response.read())["why"]
    finally:
        conn.close()


@pytest.mark.parametrize("headers", [
    {}, {"Content-Length": "0"}, {"Content-Length": "-1"}, {"Content-Length": "+3"},
    {"Content-Length": str(MAX_BODY_BYTES + 1)}, {"Content-Length": "3", "Transfer-Encoding": "chunked"},
    {"Content-Length": "3,3"},
])
def test_refusal_never_drains_ambiguous_or_unbounded_input(headers):
    handler = object.__new__(_RelayHandler)
    handler.headers = headers
    handler.rfile = BytesIO(b"abc")
    handler._discard_short_post()
    assert handler.close_connection and handler.rfile.tell() == 0


def test_short_body_drain_has_a_total_budget_and_stops_at_eof(monkeypatch):
    from src.relay import http
    handler = object.__new__(_RelayHandler)
    handler.headers = {"Content-Length": "4"}
    timeouts = []
    handler.connection = SimpleNamespace(settimeout=timeouts.append)
    times = iter([10., 10., 10.75, 11.01])
    monkeypatch.setattr(http, "time", SimpleNamespace(monotonic=lambda: next(times)))
    handler.rfile = SimpleNamespace(read1=lambda n: b"x")
    handler._discard_short_post()
    assert timeouts == [1., .25]
    times = iter([10., 10.])
    handler.rfile = BytesIO()
    handler._discard_short_post()
    assert timeouts[-1] == 1.


def test_refusal_ignores_duplicate_lengths():
    from http.client import HTTPMessage
    handler = object.__new__(_RelayHandler)
    handler.headers = HTTPMessage()
    handler.headers["Content-Length"] = "3"
    handler.headers["Content-Length"] = "4"
    handler.rfile = BytesIO(b"abc")
    handler._discard_short_post()
    assert handler.close_connection and handler.rfile.tell() == 0


def test_incomplete_upload_does_not_try_to_drain_again(d):
    handler = object.__new__(_RelayHandler)
    handler.relay = d.relay
    handler.client_address = ("127.0.0.1", 1)
    handler.headers = {"Content-Length": "5"}
    handler.connection = SimpleNamespace(settimeout=lambda seconds: None)
    handler.rfile = BytesIO(b"part")
    handler._discard_short_post = lambda: pytest.fail("an incomplete upload must not be read again")
    replies = []
    handler._json = lambda status, result: replies.append((status, result["error"]))
    handler._agent_upload("name=test.png")
    assert replies == [(400, "incomplete upload")] and handler.close_connection
    assert d.relay.agent_send._reserved == [0, 0]
    assert not list(d.relay.agent_send._files.rglob("*"))


def test_a_file_name_cannot_leave_the_upload_folder_and_keeps_its_extension(d):
    for name, want in (("../../x.png", "x.png"), ("..\\..\\y.jpg", "y.jpg"), ("a/b:c?.pdf", "b_c_.pdf"),
                       ("  .hidden", "file.hidden"), ("." * 5, "file"), ("长" * 200 + ".jpeg", ("长" * 115) + ".jpeg")):
        body = d.upload(name)[1]
        [kept] = list((d.tmp_path / "data" / "agent_send_uploads" / body["upload_id"]).iterdir())
        assert kept.name == want or (name.startswith("a/") and kept.name.endswith(".pdf")), (name, kept.name)
        assert d.tmp_path.resolve() in kept.resolve().parents and kept.suffix == Path(want).suffix


def test_uploads_waiting_for_a_send_are_capped(d, monkeypatch):
    monkeypatch.setattr(door, "PENDING_UPLOADS_MAX", 2)
    assert d.upload("a.png")[0] == 200 and d.upload("b.png")[0] == 200
    assert d.upload("c.png")[0] == 429


# ── the log ───────────────────────────────────────────────────────────────

def test_the_log_has_no_text_no_name_no_wxid_no_file_name(d, caplog):
    caplog.set_level(logging.DEBUG)
    up = d.upload(SECRET_FILE)[1]["upload_id"]
    d.post("log-me-send-id", d.ref(), text=SECRET_WORDS, uploads=[up])
    d.post("bad", d.ref(), text=SECRET_WORDS, to=HER)
    d.post("worse", "0" * 12, text=SECRET_WORDS)
    d.result = SendRefused(wcdb_backend.NAMESAKE.format(name=HER_NAME))
    d.settle()
    d.result = SendRefused(f"一个新的原因，说到{HER_NAME}和{GROUP_NAME}")           # (a text of the backend's own: not recognised)
    d.post("log-three", d.ref(OTHER), text=SECRET_WORDS)
    d.settle()
    assert d.status("log-three")[1]["error"].endswith(HER_NAME + "和" + GROUP_NAME)            # (the status has it, for the agent)
    d.result = True
    d.post("log-two", d.ref(GROUP), text=SECRET_WORDS)
    d.call(f"/relay/chat?name={urllib.request.quote(HER_NAME)}")
    d.settle()
    d.tick(door.SENT_FILES_KEEP_SEC + 1)
    log = caplog.text
    assert "AGENT_SEND" in log
    for secret in (SECRET_WORDS, SECRET_FILE, HER_NAME, GROUP_NAME, OTHER_NAME, HER, GROUP, "秘密"):
        assert secret not in log, secret
    assert "refused" in log and "NAMESAKE" in log
    assert "wxid_cre…" in log                                                     # (the first 8 characters of the chat's id)
    assert not re.search(r"wxid_creator0", log)


# ── a picture's version ───────────────────────────────────────────────────

@pytest.mark.parametrize("name, version", [("0123456789_t.jpg", "thumbnail"), ("0123456789.jpg", "original"),
                                           ("0123456789_h.jpg", "original")])
def test_a_picture_read_says_whether_it_is_the_original_or_a_thumbnail(d, tmp_path, name, version):
    path = tmp_path / name
    path.write_bytes(PNG)
    media.note_source(str(path), str(path))
    d.reader.pictures["m1"] = str(path)
    req = urllib.request.Request(f"{d.url}/relay/chat/image?ref={d.ref()}&id=m1", headers={"Authorization": f"Bearer {TOKEN}"})
    with urllib.request.build_opener(urllib.request.ProxyHandler({})).open(req, timeout=10) as resp:
        assert (resp.status, resp.headers["X-Relay-Picture"], resp.read()) == (200, version, PNG)


def test_a_picture_whose_file_is_not_known_has_no_version_header_and_a_decoded_one_follows_its_source(d, tmp_path):
    path = tmp_path / "decoded-by-cache.jpg"
    path.write_bytes(PNG)
    d.reader.pictures["m1"] = str(path)
    opener = urllib.request.build_opener(urllib.request.ProxyHandler({}))
    request = lambda: urllib.request.Request(f"{d.url}/relay/chat/image?ref={d.ref()}&id=m1",
                                             headers={"Authorization": f"Bearer {TOKEN}"})
    with opener.open(request(), timeout=10) as resp:
        assert resp.status == 200 and resp.headers.get("X-Relay-Picture") is None
    media.note_source(str(path), str(tmp_path / "msg" / "Img" / "abc_t.dat"))            # (a .dat decoded into the cache)
    with opener.open(request(), timeout=10) as resp:
        assert resp.headers["X-Relay-Picture"] == "thumbnail"
