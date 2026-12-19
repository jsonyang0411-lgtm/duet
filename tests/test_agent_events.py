"""agent 模式的事件清单 (AGENT_MODE, 2026-12-09, src/relay/agent_events.py): the agent long-polls GET /relay/events to learn that a
chat has something new, and reads the chat itself through 读聊天.

The real relay HTTP server on 127.0.0.1 with a fake chat reader and a fake clock (the feed's retention reads the relay's clock;
a long poll waits on the real one).  The route that feeds it is tests/test_agent_events_route.py.  Every name, wxid and word is
made up.
"""

import json
import logging
import os
import sqlite3
import stat
import threading
import time
import urllib.error
import urllib.request
from contextlib import closing
from types import SimpleNamespace
from unittest.mock import patch

import pytest

from test_agent_send_gate import ADMIN, GROUP, GROUP_NAME, HER, HER_NAME, OTHER, OTHER_NAME, TOKEN, Clock, Reader, listen

from src.relay import agent_events as feed_module
from src.relay import peek
from src.relay.http import serve
from src.relay.service import ClaudeRelay
from src.relay.store import RelayStore

SECRET_WORDS = "我是机密话语XYZ"


def config(**over):
    values = dict(claude_relay="on", claude_relay_token=TOKEN, claude_relay_host="127.0.0.1", claude_relay_port=0,
                  claude_relay_prefix="cc", claude_relay_wxids=[], claude_relay_db=":memory:",
                  claude_relay_max_chars=1500, admin_wxid=ADMIN, claude_relay_read_chats="*", agent_mode="on")
    values.update(over)
    return SimpleNamespace(**values)


class Feed:
    """The relay as Bot.run makes it with AGENT_MODE on (``serve`` without ``start``: no delivery thread)."""

    def __init__(self, tmp_path, reader=None, **over):
        self.tmp_path = tmp_path
        self.clock = Clock()
        self.reader = reader or Reader()
        self.over = {"claude_relay_db": str(tmp_path / "data" / "claude_relay.db"), **over}
        self.start()

    def start(self):
        self.relay = ClaudeRelay(config(**self.over), store=RelayStore(":memory:"), send=lambda chat, text: True,
                                 clock=self.clock)
        self.attached = self.relay.set_chat_reader(self.reader)
        self.server = listen(self.relay)
        self.opened = self.relay.enable_agent_events()
        host, port = self.server.server_address[:2]
        self.url = f"http://{host}:{port}"

    def stop(self):
        self.relay.stop()                                                             # (shuts the server down too)

    def restart(self):
        """The bot stopped and started again over the same data folder."""
        self.stop()
        self.start()

    @property
    def events(self):
        return self.relay.agent_events

    def call(self, path, *, method=None, token=TOKEN, data=None):
        req = urllib.request.Request(self.url + path, data=data, method=method or ("GET" if data is None else "POST"))
        if token:
            req.add_header("Authorization", f"Bearer {token}")
        opener = urllib.request.build_opener(urllib.request.ProxyHandler({}))
        try:
            with opener.open(req, timeout=30) as resp:
                text = resp.read()
                return resp.status, json.loads(text) if text else None
        except urllib.error.HTTPError as e:
            text = e.read()
            return e.code, json.loads(text or b"null")

    def get(self, after=0, wait=0, limit=None, **more):
        query = f"after={after}&wait={wait}" + (f"&limit={limit}" if limit is not None else "")
        query += "".join(f"&{key}={value}" for key, value in more.items())
        return self.call("/relay/events?" + query)

    def say(self, chat=HER, name=HER_NAME, who="other", at=None, n=1, kind=None):
        """Something new in a chat: the event's id (or None).  (``name`` is the name the test calls the chat: the feed judges a chat
        by its id, with the session list ``Reader`` gives, not by a name.)"""
        return self.events.record(chat, kind or ("group" if chat.endswith("@chatroom") else "private"), who,
                                  self.clock.now if at is None else at, n)

    def ref(self, chat=HER):
        return peek.chat_ref(TOKEN, chat)


@pytest.fixture
def make(tmp_path):
    made = []

    def build(**kw):
        made.append(Feed(tmp_path, **kw))
        return made[-1]
    yield build
    for f in made:
        f.stop()


@pytest.fixture
def f(make):
    return make()


# ── off, and where it cannot be on ────────────────────────────────────────

def test_off_the_path_is_an_unknown_one_and_nothing_is_announced(make, tmp_path):
    f = make(agent_mode="off")
    assert f.opened is False and f.relay.agent_events is None
    unknown = f.call("/relay/nothing")
    assert unknown == (404, {"error": "not found"})
    assert f.get() == unknown and f.get(after=5, wait=3) == unknown
    health = f.call("/relay/health")[1]
    assert health["features"] == ["chat_peek:1"] and "agent" not in health
    assert f.call("/relay/events", token="wrong")[0] == 401                       # (the token first, as ever)
    assert not (tmp_path / "data" / "agent_events.db").exists()
    from src.config import BotConfig
    assert BotConfig().agent_mode == "off"
    assert not feed_module.wanted(SimpleNamespace()) and not feed_module.wanted(SimpleNamespace(agent_mode="off"))


@pytest.mark.parametrize("over", [
    {"wechat_backend": "edge"},                                    # the Mac's side: no WeChat database to hear chats from
    {"prm_edge": "on"},                                           # the Windows edge: the Mac's business service answers them
    {"claude_relay_read_chats": ""},                              # nothing it may read, nothing it hears
    {"claude_relay_read_chats": "off"},
    {"claude_relay": "off"},
])
def test_where_the_settings_stop_it_the_feed_stays_off(make, over, caplog, tmp_path):
    caplog.set_level(logging.WARNING)
    f = make(**over)
    assert f.opened is False and f.relay.agent_events is None
    health = f.call("/relay/health")[1]
    assert "agent_events:1" not in health["features"] and "agent" not in health
    assert f.get() == (404, {"error": "not found"})
    assert "AGENT_MODE is on, but the event feed stays off" in caplog.text
    assert not (tmp_path / "data" / "agent_events.db").exists()


def test_a_backend_that_cannot_read_chats_keeps_it_off(tmp_path):
    class NoReader:
        pass
    f = Feed(tmp_path, reader=NoReader())
    try:
        assert f.attached is False and f.opened is False
        assert f.get() == (404, {"error": "not found"})
    finally:
        f.stop()


def test_on_it_is_announced_with_the_ref_of_the_admins_own_chat(make):
    reader = Reader()
    reader.chats.append({"chat": ADMIN, "name": "管理员测试", "kind": "private", "last_at": 6.0})
    f = make(reader=reader)
    assert f.opened is True
    health = f.call("/relay/health")[1]
    assert health["features"] == ["chat_peek:1", "agent_events:1"]
    assert health["agent"]["admin_ref"] == peek.chat_ref(TOKEN, ADMIN)
    assert ADMIN not in json.dumps(health)                                       # (a ref, never the wxid)


def test_the_admins_ref_is_empty_where_the_agent_could_not_hear_that_chat(make):
    f = make(admin_wxid="")
    assert f.call("/relay/health")[1]["agent"]["admin_ref"] == ""
    f = make(admin_wxid="500000009@chatroom")                                    # (a group's id is no private chat)
    assert f.call("/relay/health")[1]["agent"]["admin_ref"] == ""
    # the read switch lists names: the admin's chat counts only while its name is listed
    reader = Reader()
    reader.chats.append({"chat": ADMIN, "name": "管理员测试", "kind": "private", "last_at": 6.0})
    f = make(reader=reader, claude_relay_read_chats=f"{HER_NAME}, 管理员 测试")
    assert f.call("/relay/health")[1]["agent"]["admin_ref"] == peek.chat_ref(TOKEN, ADMIN)
    f = make(reader=reader, claude_relay_read_chats=HER_NAME)
    assert f.call("/relay/health")[1]["agent"]["admin_ref"] == ""
    reader.chats = [c for c in reader.chats if c["chat"] != ADMIN]               # (not in the session list at all)
    f = make(reader=reader, claude_relay_read_chats=f"{HER_NAME}, 管理员 测试")
    assert f.call("/relay/health")[1]["agent"]["admin_ref"] == ""


# ── what an event is ──────────────────────────────────────────────────────

def test_an_event_is_only_seven_fields_and_the_answer_names_the_last_and_the_bots_clock(f):
    f.clock.now = 999_000.0
    assert f.get() == (200, {"events": [], "last": 0, "first": 1, "now": 999_000.0})
    f.clock.now = 1_000_000.0
    first = f.say(HER, HER_NAME, at=1_760_000_100)
    second = f.say(GROUP, GROUP_NAME, who="system", at=1_760_000_101, n=1)
    assert (first, second) == (1, 2)
    status, body = f.get()
    assert status == 200 and body["last"] == 2
    assert body["events"] == [
        {"id": 1, "ref": f.ref(HER), "kind": "private", "who": "other", "at": 1_760_000_100, "n": 1, "created": 1_000_000.0},
        {"id": 2, "ref": f.ref(GROUP), "kind": "group", "who": "system", "at": 1_760_000_101, "n": 1, "created": 1_000_000.0}]
    assert body["now"] == 1_000_000.0
    for event in body["events"]:
        assert set(event) == {"id", "ref", "kind", "who", "at", "n", "created"}
        assert isinstance(event["id"], int) and isinstance(event["at"], int) and isinstance(event["n"], int)
        assert len(event["ref"]) == peek.REF_CHARS
    text = json.dumps(body, ensure_ascii=False)
    for word in (HER, HER_NAME, GROUP, GROUP_NAME):
        assert word not in text
    f.say(HER, HER_NAME, who="me", at=1_760_000_200)
    assert f.get(after=2)[1]["events"][0]["who"] == "me"
    with pytest.raises(ValueError):
        f.say(HER, HER_NAME, who="somebody")
    with pytest.raises(ValueError):
        f.say(HER, HER_NAME, kind="channel")


def test_agent_is_a_fourth_who_and_the_shape_is_the_same(f):
    assert feed_module.WHOS == ("other", "me", "agent", "system")
    base = 1_760_000_000
    assert f.say(HER, HER_NAME, who="agent", at=base) == 1
    assert f.say(HER, HER_NAME, who="agent", at=base + 2) == 1                       # (its own lines fold)
    assert f.say(HER, HER_NAME, who="me", at=base + 2) == 2                          # (an operator's are another event)
    assert f.say(HER, HER_NAME, who="agent", at=base + 3) == 3
    events = f.get()[1]["events"]
    assert [(e["who"], e["n"]) for e in events] == [("agent", 2), ("me", 1), ("agent", 1)]
    assert all(set(e) == {"id", "ref", "kind", "who", "at", "n", "created"} for e in events)


def test_without_a_time_the_events_time_is_now_and_a_merged_message_counts_its_lines(f):
    f.clock.now = 1_760_000_555.7
    f.events.record(HER, "private", "other", None, 3)
    f.events.record(OTHER, "private", "other", "junk", "x")
    first, second = f.get()[1]["events"]
    assert (first["at"], first["n"]) == (1_760_000_555, 3) and (second["at"], second["n"]) == (1_760_000_555, 1)


# ── folding ───────────────────────────────────────────────────────────────

def test_lines_of_one_chat_and_one_who_within_three_seconds_are_one_event_while_nobody_fetched_it(f):
    base = 1_760_000_000
    ids = [f.say(HER, HER_NAME, at=base), f.say(HER, HER_NAME, at=base + 2), f.say(HER, HER_NAME, at=base + 5, n=2)]
    assert ids == [1, 1, 1]                                                       # (each within 3 s of the one before)
    [event] = f.get()[1]["events"]
    assert (event["id"], event["n"], event["at"]) == (1, 4, base + 5)
    # a line of the same chat later than three seconds: an event of its own, so is another who, another chat
    assert f.say(HER, HER_NAME, at=base + 9) == 2
    assert f.say(HER, HER_NAME, who="me", at=base + 9) == 3
    assert f.say(OTHER, OTHER_NAME, at=base + 9) == 4
    assert f.say(HER, HER_NAME, who="system", at=base + 9) == 5
    assert [(e["id"], e["n"]) for e in f.get()[1]["events"]] == [(1, 4), (2, 1), (3, 1), (4, 1), (5, 1)]


def test_a_chats_line_folds_into_its_own_chats_event_even_after_another_chats_event(f):
    base = 1_760_000_000
    assert f.say(HER, HER_NAME, at=base) == 1 and f.say(OTHER, OTHER_NAME, at=base + 1) == 2
    assert f.say(HER, HER_NAME, at=base + 2) == 1                                  # (consecutive in HER chat)
    assert [(e["id"], e["n"]) for e in f.get()[1]["events"]] == [(1, 2), (2, 1)]


def test_an_event_the_agent_fetched_is_never_changed_again(f):
    base = 1_760_000_000
    assert f.say(HER, HER_NAME, at=base) == 1
    assert f.get(after=0)[1]["events"][0]["n"] == 1                                # (the agent has it)
    assert f.say(HER, HER_NAME, at=base + 1) == 2                                  # so this is a new one it will hear of
    assert f.get(after=1)[1]["events"] == [
        {"id": 2, "ref": f.ref(HER), "kind": "private", "who": "other", "at": base + 1, "n": 1, "created": f.clock.now}]
    assert f.get(after=0)[1]["events"][0]["n"] == 1                                # (event 1 stayed what it was)


def test_a_cursor_past_an_event_means_it_was_seen_and_a_poll_with_a_limit_marks_only_what_it_gave(f):
    base = 1_760_000_000
    f.say(HER, HER_NAME, at=base)
    f.say(OTHER, OTHER_NAME, at=base)
    assert f.get(after=1)[1]["events"][0]["id"] == 2                               # (the agent says it has seen event 1)
    assert f.say(HER, HER_NAME, at=base + 1) == 3                                  # ... so it is not folded into
    f.say(OTHER, OTHER_NAME, at=base + 30)                                         # (event 4)
    assert f.get(after=2, limit=1)[1]["events"][0]["id"] == 3                      # it was given only event 3
    assert f.say(OTHER, OTHER_NAME, at=base + 31) == 4                             # event 4 was not given: it still takes lines
    assert f.get(after=3)[1]["events"] == [
        {"id": 4, "ref": f.ref(OTHER), "kind": "private", "who": "other", "at": base + 31, "n": 2, "created": f.clock.now}]


def test_a_poll_that_is_empty_still_tells_how_far_the_agent_has_seen(f):
    base = 1_760_000_000
    f.say(HER, HER_NAME, at=base)
    assert f.get(after=1)[1]["events"] == []
    assert f.say(HER, HER_NAME, at=base + 1) == 2


# ── after, limit, last, reset ─────────────────────────────────────────────

def test_after_and_limit_and_last(f):
    for n in range(5):
        f.say(HER, HER_NAME, at=1_760_000_000 + n * 10)
    assert [e["id"] for e in f.get(after=0)[1]["events"]] == [1, 2, 3, 4, 5]
    assert [e["id"] for e in f.get(after=3)[1]["events"]] == [4, 5]
    status, body = f.get(after=0, limit=2)
    assert [e["id"] for e in body["events"]] == [1, 2] and body["last"] == 5          # (last: the highest so far, not the page's)
    assert f.get(after=5) == (200, {"events": [], "last": 5, "first": 1, "now": f.clock.now})
    assert f.call("/relay/events")[1]["events"][0]["id"] == 1                        # (every parameter has a default)
    assert len(f.get(limit=0)[1]["events"]) == 1 and len(f.get(limit=-5)[1]["events"]) == 1      # (clamped into 1..200)
    for n in range(feed_module.LIMIT_MAX + 5):
        f.say(OTHER, OTHER_NAME, at=1_760_100_000 + n * 10)
    assert len(f.get(limit=100000)[1]["events"]) == feed_module.LIMIT_MAX
    assert len(f.get(after=0)[1]["events"]) == feed_module.LIMIT_DEFAULT
    assert f.get(after=-3)[1]["events"][0]["id"] == 1                               # (a negative cursor is the start)


def test_a_cursor_past_the_end_is_a_reset_not_a_wait(f):
    f.say(HER, HER_NAME)
    started = time.monotonic()
    status, body = f.get(after=99, wait=20)
    assert time.monotonic() - started < 5
    assert (status, body) == (200, {"events": [], "last": 1, "reset": True, "now": f.clock.now})
    assert f.get(after=1)[1] == {"events": [], "last": 1, "first": 1, "now": f.clock.now}          # at the end: no reset
    assert "reset" not in f.get(after=0)[1]


def test_what_is_no_number_is_a_400(f):
    for query in ("after=x", "after=1.5", "wait=soon", "wait=nan", "limit=many", "limit=1e400"):
        status, body = f.call("/relay/events?" + query)
        assert (status, body["error"]) == (400, "bad request"), query
    f.say(HER, HER_NAME)
    assert f.get(wait=999)[0] == 200                                                    # (a wait too long is cut, not refused)
    assert feed_module._number({"wait": ["999"]}, "wait", 0.0, 0.0, feed_module.WAIT_MAX, float) == 25.0
    assert feed_module._number({"wait": ["-4"]}, "wait", 0.0, 0.0, feed_module.WAIT_MAX, float) == 0.0


def test_the_token_is_the_relays(f):
    assert f.call("/relay/events", token="wrong")[0] == 401
    assert f.call("/relay/events", token="")[0] == 401
    assert f.call("/relay/events")[0] == 200
    assert f.call("/relay/events", method="POST", data=b"{}")[0] == 404                # (a GET path only)


# ── the long poll ─────────────────────────────────────────────────────────

def test_a_long_poll_answers_at_once_when_there_is_something_and_wakes_on_a_new_event(f):
    f.say(HER, HER_NAME, at=1_760_000_000)
    started = time.monotonic()
    assert f.get(after=0, wait=20)[1]["events"][0]["id"] == 1
    assert time.monotonic() - started < 5                                             # (there was something after 0: no wait)
    answers = []
    poll = threading.Thread(target=lambda: answers.append((f.get(after=1, wait=20), time.monotonic())))
    started = time.monotonic()
    poll.start()
    time.sleep(0.4)
    assert answers == []                                                              # (it waits)
    f.say(OTHER, OTHER_NAME, at=1_760_000_050)
    poll.join(10)
    [((status, body), woke)] = answers
    assert status == 200 and [e["id"] for e in body["events"]] == [2] and body["last"] == 2
    assert 0.3 < woke - started < 5


def test_a_long_poll_that_hears_nothing_times_out_empty(f):
    f.say(HER, HER_NAME, at=1_760_000_000)
    started = time.monotonic()
    status, body = f.get(after=1, wait=1)
    waited = time.monotonic() - started
    assert (status, body) == (200, {"events": [], "last": 1, "first": 1, "now": f.clock.now}) and 0.9 < waited < 6


def test_stopping_the_bot_ends_a_waiting_poll(make):
    f = make()
    answers = []
    poll = threading.Thread(target=lambda: answers.append(f.get(after=0, wait=25)))
    started = time.monotonic()
    poll.start()
    time.sleep(0.3)
    f.relay._server = None                                                            # (the server stays up to be asked after)
    f.relay.stop()                                                                    # (the relay closes the feed)
    f.relay._server = f.server
    poll.join(10)
    assert not poll.is_alive() and time.monotonic() - started < 8
    assert answers and answers[0][0] == 503
    assert f.events is None and f.call("/relay/events") == (404, {"error": "not found"})


# ── the read switch ───────────────────────────────────────────────────────

def test_only_the_chats_the_read_switch_allows_make_events(make):
    f = make(claude_relay_read_chats=f" 小美 测试 ，{GROUP_NAME}")
    assert f.say(HER, HER_NAME) == 1 and f.say(GROUP, GROUP_NAME) == 2
    assert f.say(OTHER, OTHER_NAME) is None                                           # (not listed: nothing is kept)
    assert f.events.admits_chat(HER) and f.events.admits_chat(GROUP) and not f.events.admits_chat(OTHER)
    assert not f.events.admits_chat("") and not f.events.admits_chat("wxid_not_in_the_session_list")
    assert [e["id"] for e in f.get()[1]["events"]] == [1, 2] and f.get()[1]["last"] == 2
    f = make(claude_relay_read_chats="*", claude_relay_db=":memory:")
    assert f.events.admits_chat(OTHER) and f.say(OTHER, "") == 1
    assert not f.events.admits_chat("wxid_not_in_the_session_list") and f.say("wxid_not_in_the_session_list") is None


# ── how long it is kept ───────────────────────────────────────────────────

def test_events_are_kept_seven_days(f):
    day = 24 * 3600
    f.say(HER, HER_NAME, at=1_760_000_000)
    f.clock.now += 3 * day
    f.say(OTHER, OTHER_NAME, at=1_760_000_100)
    f.clock.now += 3 * day + 3600                                                      # event 1 is now 6 days and an hour old
    assert [e["id"] for e in f.get()[1]["events"]] == [1, 2]
    f.clock.now += day                                                                 # 7 days and an hour: event 1 goes
    assert [e["id"] for e in f.get()[1]["events"]] == [2]
    f.clock.now += 3 * day + 3600
    status, body = f.get()
    assert body == {"events": [], "last": 2, "first": 3, "dropped": True, "now": f.clock.now}      # (the ids go on: 2 was the last one given)
    assert f.say(HER, HER_NAME, at=1_760_000_900) == 3                                 # ... and are never used twice
    assert f.get(after=2)[1]["events"][0]["id"] == 3


def test_at_most_twenty_thousand_rows_are_kept_the_oldest_go_first(f, monkeypatch):
    assert feed_module.KEEP_ROWS == 20_000 and feed_module.KEEP_SEC == 7 * 24 * 3600
    monkeypatch.setattr(feed_module, "KEEP_ROWS", 50)
    for n in range(120):
        f.say(OTHER, OTHER_NAME, at=1_760_000_000 + n * 10)
    body = f.get(after=0, limit=200)[1]
    assert [e["id"] for e in body["events"]] == list(range(71, 121)) and body["last"] == 120
    assert f.get(after=119)[1]["events"][0]["id"] == 120


# ── a restart ─────────────────────────────────────────────────────────────

def test_a_restart_keeps_the_feed_and_the_ids_go_on(make, tmp_path):
    f = make()
    base = 1_760_000_000
    f.say(HER, HER_NAME, at=base)
    f.say(OTHER, OTHER_NAME, at=base + 50)
    before = f.get()[1]
    source = f.get(source=1)[1]["source_id"]
    f.restart()
    assert len(source) == 32 and f.get(source=1)[1]["source_id"] == source
    assert f.opened is True
    assert f.get()[1] == before
    assert f.say(HER, HER_NAME, at=base + 100) == 3                                   # (the next id, not 1)
    assert f.get(after=2)[1]["events"][0]["id"] == 3 and f.get()[1]["last"] == 3
    # what the agent may have fetched before is not known after a restart: nothing from before is folded into
    f.restart()
    assert f.say(HER, HER_NAME, at=base + 101) == 4
    # the same agent cursor against a feed that was made new: a reset
    f.stop()
    (tmp_path / "data" / "agent_events.db").unlink()
    f.start()
    assert source != f.get(after=4, source=1)[1]["source_id"]
    assert f.get(after=4)[1] == {"events": [], "last": 0, "reset": True, "now": f.clock.now}


def test_the_database_is_its_own_file_0600_with_refs_and_no_name_or_wxid(make, tmp_path):
    path = tmp_path / "data" / "agent_events.db"
    with patch.object(feed_module.os, "chmod", wraps=os.chmod) as chmod:
        f = make()
    assert any(os.path.normcase(os.fspath(arg)) == os.path.normcase(str(path.resolve())) and mode == 0o600 for (arg, mode), _ in chmod.call_args_list)
    f.say(HER, HER_NAME, at=1_760_000_000)
    f.say(GROUP, GROUP_NAME, at=1_760_000_001)
    info = path.stat()
    assert stat.S_ISREG(info.st_mode)
    if os.name == "nt":
        # Windows chmod only controls the read-only attribute. This does not attest the NTFS ACL.
        assert not info.st_file_attributes & stat.FILE_ATTRIBUTE_READONLY
    else:
        assert stat.S_IMODE(info.st_mode) == 0o600
    raw = path.read_bytes()
    for word in (HER, HER_NAME, GROUP, GROUP_NAME, ADMIN):
        assert word.encode() not in raw
    with closing(sqlite3.connect(path)) as db:
        rows = db.execute("SELECT ref, kind, who, at, n FROM agent_events ORDER BY id").fetchall()
    assert rows == [(f.ref(HER), "private", "other", 1_760_000_000, 1), (f.ref(GROUP), "group", "other", 1_760_000_001, 1)]


# ── what is logged ────────────────────────────────────────────────────────

def test_no_log_line_holds_a_text_a_name_or_a_wxid(f, caplog):
    caplog.set_level(logging.DEBUG)
    f.say(HER, HER_NAME, at=1_760_000_000)
    f.say(HER, HER_NAME, at=1_760_000_001)
    f.say(GROUP, GROUP_NAME, who="system", at=1_760_000_002)
    f.events.own_line({"chat_id": HER, "group_name": HER_NAME, "is_group": False, "timestamp": 1_760_000_003,
                       "content": SECRET_WORDS, "sender_id": "wxid_bot", "msg_type": 1})
    f.say(OTHER, OTHER_NAME)
    f.get(after=0)
    f.get(after=99)
    f.get(after=1, wait=1)
    f.call("/relay/health")
    f.restart()
    f.get()
    assert "AGENT_MODE" in caplog.text
    for word in (HER, HER_NAME, GROUP, GROUP_NAME, OTHER, OTHER_NAME, ADMIN, SECRET_WORDS, "wxid_bot", "500000001"):
        assert word not in caplog.text, word


def test_the_own_lines_hook_never_raises_and_a_chat_that_is_not_allowed_is_nothing(make, caplog):
    f = make(claude_relay_read_chats=HER_NAME)
    line = {"chat_id": OTHER, "group_name": OTHER_NAME, "is_group": False, "timestamp": 1_760_000_000, "msg_type": 1}
    assert f.events.own_line(line) is None
    assert f.events.own_line({**line, "chat_id": HER, "group_name": HER_NAME}) == 1
    assert f.events.own_line({**line, "chat_id": HER, "group_name": HER_NAME, "msg_type": 10000,
                              "content": "你撤回了一条消息"}) == 2
    assert [e["who"] for e in f.get()[1]["events"]] == ["me", "system"]
    f.events._conn.close()                                                             # (the database is gone)
    caplog.set_level(logging.WARNING)
    assert f.events.own_line({**line, "chat_id": HER, "group_name": HER_NAME}) is None
    assert "an own line could not be put in the feed" in caplog.text and HER not in caplog.text


def test_health_can_verify_event_source_without_polling(f):
    f.say(HER, HER_NAME)
    status, body = f.call("/relay/health?source=1")
    assert status == 200 and body["agent"]["source_id"] == f.events.source_id
    assert body["agent"]["last_poll_at"] is None and "events" not in body
    assert "source_id" not in f.call("/relay/health")[1]["agent"]
    assert body["agent"]["source_probe"] is True
    assert f.get(source=1, probe=1, after=-1) == (200, {"probe": True, "source_id": f.events.source_id})
    assert f.events.last_poll_at is None
    assert f.get(source=1)[1]["source_id"] == body["agent"]["source_id"]
