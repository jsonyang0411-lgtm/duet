"""Fixes of the adversarial review of the two doors (AGENT_MODE's feed, src/relay/agent_events.py, and AGENT_SEND's door,
src/relay/agent_send.py): one regression test per finding, each failing before its fix.  The feed's own findings (G1, G5, G8, G9,
G13) are here; the door's (G2, G6, G7, G11) are in tests/test_agent_send_gate_fixes.py, the old engine's sends (G3) in
tests/test_agent_send_gate_refuse.py.  Every name, wxid and word is made up."""

import logging
import socket
from types import SimpleNamespace

import pytest

from test_agent_events import Feed, f, make     # noqa: F401  (the fixtures)
from test_agent_send_gate import ADMIN, GROUP, GROUP_NAME, HER, HER_NAME, OTHER, OTHER_NAME, Reader, TOKEN

from src.relay import agent_events as feed_module
from src.relay import peek as peek_module

from src.bot import Bot as WeBot
from src.relay.service import ClaudeRelay
from src.relay.store import RelayStore


def relay_config(port, **over):
    values = dict(claude_relay="on", claude_relay_token=TOKEN, claude_relay_host="127.0.0.1", claude_relay_port=port,
                  claude_relay_prefix="cc", claude_relay_wxids=[], claude_relay_db=":memory:", claude_relay_max_chars=1500,
                  admin_wxid=ADMIN, claude_relay_read_chats="*", agent_mode="on", agent_send="on")
    values.update(over)
    return SimpleNamespace(**values)


# ── G1: a feed nobody can reach ───────────────────────────────────────────

def test_g1_with_the_http_port_not_open_neither_door_opens_and_the_route_stays_the_old_engines(caplog):
    """The relay's port is taken: ``start`` raises (bot.py logs it and goes on), there is no HTTP server, nobody can poll a
    feed: the feed must not open (it would divert every message into nothing), nor the send door."""
    blocker = socket.socket()
    blocker.bind(("127.0.0.1", 0))
    blocker.listen(1)
    cfg = relay_config(blocker.getsockname()[1])
    relay = ClaudeRelay(cfg, store=RelayStore(":memory:"), send=lambda chat, text: True)
    relay.set_chat_reader(Reader())
    try:
        with pytest.raises(OSError):
            relay.start()
        assert relay.address is None and relay.listening is False
        router = SimpleNamespace(_config=cfg, _claude_relay=relay, _agent_events=None, _admin=None)
        caplog.set_level(logging.WARNING)
        assert WeBot._wire_agent_events(cfg, router, relay, SimpleNamespace()) is False
        assert router._agent_events is None and relay.agent_events is None                 # (the step stays a pure pass)
        assert WeBot._wire_agent_send(cfg, relay, None) is False and relay.agent_send is None
        assert relay.enable_agent_events() is False and relay.enable_agent_send() is False
        warnings = [r.getMessage() for r in caplog.records if r.levelno == logging.WARNING]
        assert sum("AGENT_MODE is on, but the event feed stays off" in w and "HTTP port" in w for w in warnings) == 2
        assert sum("AGENT_SEND is on, but the door stays shut" in w and "HTTP port" in w for w in warnings) == 2
        assert "agent_events:1" not in relay.features and "agent_send:1" not in relay.features
    finally:
        relay.stop()
        blocker.close()


def test_g1_with_the_port_open_both_doors_open():
    cfg = relay_config(0)
    relay = ClaudeRelay(cfg, store=RelayStore(":memory:"), send=lambda chat, text: True)
    relay.set_chat_reader(Reader())
    try:
        assert relay.enable_agent_events() is False                                       # (not started yet: not listening)
        relay.start()
        assert relay.listening is True
        router = SimpleNamespace(_config=cfg, _claude_relay=relay, _agent_events=None, _admin=None)
        assert WeBot._wire_agent_events(cfg, router, relay, SimpleNamespace()) is True
        assert router._agent_events is relay.agent_events is not None
        assert WeBot._wire_agent_send(cfg, relay, None) is True
    finally:
        relay.stop()


# ── G8: the feed loses events, and says so ────────────────────────────────

def rooms(f, count):
    """Ten more chats in the session list (the feed hears only chats the session list has)."""
    f.reader.chats.extend({"chat": f"room{i}@chatroom", "name": f"群{i}", "kind": "group", "last_at": 1.0} for i in range(count))


def test_g8_the_answer_says_the_oldest_id_kept_and_flags_events_that_were_dropped(f, monkeypatch):
    rooms(f, 10)
    body = f.get()[1]
    assert (body["events"], body["last"], body["first"]) == ([], 0, 1) and "dropped" not in body
    monkeypatch.setattr(feed_module, "KEEP_ROWS", 5)
    f.say(HER, HER_NAME, at=1000)                                       # the event the agent has not fetched yet: id 1
    for i in range(10):                                                 # chatter of ten other chats after it
        f.clock.now += 10
        f.say(f"room{i}@chatroom", "群", at=int(f.clock.now))
    body = f.get(after=0)[1]
    assert [e["id"] for e in body["events"]] == [7, 8, 9, 10, 11] and body["last"] == 11
    assert body["first"] == 7 and body["dropped"] is True                # (1..6 are gone, and it says so)
    assert "dropped" not in f.get(after=6)[1] and f.get(after=6)[1]["first"] == 7      # (its cursor is at the edge: nothing lost)
    assert "dropped" not in f.get(after=11)[1] and f.get(after=11)[1]["events"] == []
    assert f.get(after=3)[1]["dropped"] is True
    f.clock.now += 8 * 24 * 3600                                         # all of it too old: deleted, the cursor is behind
    body = f.get(after=4)[1]
    assert body["events"] == [] and body["first"] == 12 and body["last"] == 11 and body["dropped"] is True
    assert "dropped" not in f.get(after=11)[1]                           # (an agent that is up to date lost nothing)


def test_g8_the_row_limit_keeps_each_chats_newest_event_and_prunes_busy_chats_older_rows_first(f, monkeypatch):
    monkeypatch.setattr(feed_module, "KEEP_ROWS", 5)
    quiet = f.say(HER, HER_NAME, at=1000)                               # one event of a quiet chat, id 1
    ids = []
    for i in range(12):                                                 # a busy group, spaced so no two fold into one
        f.clock.now += 10
        ids.append(f.say(GROUP, GROUP_NAME, at=int(f.clock.now)))
    body = f.get()[1]
    kept = [e["id"] for e in body["events"]]
    assert quiet == 1 and kept[0] == 1 and len(kept) == 5               # (the quiet chat's only event outlived 8 of the busy one's)
    assert kept[1:] == ids[-4:] and body["first"] == 1 and "dropped" not in body
    assert {e["ref"] for e in body["events"]} == {f.ref(HER), f.ref(GROUP)}
    # a third and fourth chat: still every chat's newest first
    rooms(f, 1)
    f.relay.peek.list_keep_sec = 0
    f.say(OTHER, OTHER_NAME, at=int(f.clock.now))
    f.clock.now += 10
    f.say("room0@chatroom", "群", at=int(f.clock.now))
    refs = [e["ref"] for e in f.get()[1]["events"]]
    assert len(refs) == 5 and f.ref(HER) in refs and f.ref(OTHER) in refs and f.ref(GROUP) in refs


# ── G13: an own row is remembered only once it is in the feed ─────────────

def test_g13_an_own_row_whose_recording_failed_is_taken_again_when_it_comes_again(f):
    real = f.events.record
    calls = []

    def flaky(*args, **kwargs):
        calls.append(args)
        if len(calls) == 1:
            raise RuntimeError("the database is busy")
        return real(*args, **kwargs)

    f.events.record = flaky
    msg = {"message_id": "own-1", "chat_id": HER, "group_name": HER_NAME, "msg_type": 1, "content": "你好", "is_group": False,
           "timestamp": int(f.clock.now)}
    assert f.events.own_line(msg) is None and f.get()[1]["events"] == []          # (it failed: one log line, no event)
    assert f.events.own_line(dict(msg)) == 1                                       # the backend hands the row on again: it counts
    assert f.events.own_line(dict(msg)) is None                                    # ... once
    assert [(e["who"], e["n"]) for e in f.get()[1]["events"]] == [("me", 1)]


# ── G5: one predicate, by chat id ─────────────────────────────────────────

class Named:
    """The real WCDB backend over a fake WeChat whose session list calls the group one name while WECHAT_GROUPS spells it
    another (the poll loop, and so the message the route sees, carries the spelling of WECHAT_GROUPS)."""

    def __init__(self, read, groups=("合作群",)):
        from test_prm_catchup import FakeWeChat, GROUP as LISTED, ME
        from router_support import BOT
        from src.config import BotConfig
        from src.wechat.wcdb_backend import WcdbBackend
        self.group = LISTED
        config = BotConfig(claude_relay="on", claude_relay_token=TOKEN, claude_relay_read_chats=read, admin_wxid=ADMIN,
                           bot_display_name=BOT, claude_relay_db=":memory:", agent_mode="on")
        wechat = FakeWeChat()
        wechat.sessions = {LISTED: "小美合作群"}                         # what WeChat calls the group
        wechat.resolve_nickname = lambda wxid: "小美合作群" if wxid == LISTED else wxid
        self.backend = WcdbBackend(bot_display_name=BOT, groups=list(groups), config=config)
        self.backend._client = wechat
        self.backend._resolve_groups()
        self.route_name = self.backend._chat_names[LISTED]
        self.relay = ClaudeRelay(config, store=RelayStore(":memory:"), send=lambda chat, text: True)
        self.relay.set_chat_reader(self.backend)
        self.relay._server = object()                                     # (up: the doors open only on a listening relay)
        self.relay.peek.list_keep_sec = 0
        assert self.relay.enable_agent_events() is True
        self.feed = self.relay.agent_events

    def step(self, chat, name=None, is_group=True):
        """The route's ``agent`` step for one message of ``chat``, carrying ``name`` as the poll loop names it: did it take it?"""
        from router_support import TraceSpy
        from src.routing import steps
        from src.routing.context import RouteContext
        msg = {"message_id": f"m{len(self.feed.answer({'after': ['0']})[1]['events'])}", "chat_id": chat, "group_name": name or "",
               "sender_id": "wxid_member", "sender_name": "群友", "content": "大家好", "msg_type": 1, "is_group": is_group,
               "timestamp": 1_000_000}
        router = SimpleNamespace(_config=SimpleNamespace(admin_wxid=ADMIN), _agent_events=self.feed, _claude_relay=None,
                                 _admin=None)
        return steps.agent(RouteContext(router=router, msg=msg, trace=TraceSpy())) is not None

    def door_resolves(self, chat):
        return self.relay.peek.resolve(peek_module.chat_ref(TOKEN, chat))[0] == 200


def test_g5_the_step_the_feed_and_the_door_judge_a_chat_by_its_id_not_by_the_message_name():
    """The session list calls the group 小美合作群, WECHAT_GROUPS (and so the poll loop's message) 合作群.  The switch lists the
    message's spelling only: before, the step admitted the chat (and the old engine never saw it) while 读聊天 and the door
    refused it, so the agent could neither read nor answer it."""
    n = Named(read="合作群")
    assert n.route_name == "合作群" and n.door_resolves(n.group) is False
    assert n.step(n.group, n.route_name) is False                                # (not the agent's: the old route handles it)
    assert n.feed.answer({"after": ["0"]})[1]["events"] == [] and n.feed.admits_chat(n.group) is False


def test_g5_the_other_way_the_session_name_is_listed_and_the_message_name_is_not():
    """The switch lists the session list's name: the door can send into the chat, and now the agent hears it (before: no
    event, for a chat the agent could read and answer)."""
    n = Named(read="小美合作群")
    assert n.door_resolves(n.group) is True
    assert n.step(n.group, n.route_name) is True
    [event] = n.feed.answer({"after": ["0"]})[1]["events"]
    assert (event["kind"], event["who"], event["ref"]) == ("group", "other", peek_module.chat_ref(TOKEN, n.group))


def test_g5_a_chat_the_session_list_does_not_have_yet_is_not_diverted_and_gets_no_event():
    n = Named(read="*")
    assert n.door_resolves(n.group) is True and n.step(n.group, n.route_name) is True
    assert n.step("999@chatroom", "合作群") is False and n.step("wxid_new_friend", "新朋友", is_group=False) is False
    assert n.feed.record("999@chatroom", "group", "other", 1_000_000) is None
    assert n.feed.own_line({"message_id": "own-9", "chat_id": "wxid_new_friend", "msg_type": 1, "content": "你好",
                            "is_group": False, "timestamp": 1_000_000}) is None
    assert [e["ref"] for e in n.feed.answer({"after": ["0"]})[1]["events"]] == [peek_module.chat_ref(TOKEN, n.group)]
    # it comes into the session list: the next message of it is the agent's, and an own row that was no event before may come again
    n.backend._client.sessions["wxid_new_friend"] = "新朋友"
    n.backend._client.resolve_nickname = lambda wxid: {"wxid_new_friend": "新朋友", n.group: "小美合作群"}.get(wxid, wxid)
    n.relay.peek._relisted_at = float("-inf")
    assert n.step("wxid_new_friend", "新朋友", is_group=False) is True
    assert n.feed.own_line({"message_id": "own-9", "chat_id": "wxid_new_friend", "msg_type": 1, "content": "你好",
                            "is_group": False, "timestamp": 1_000_100}) is not None


def test_g5_the_session_list_is_reused_for_a_few_seconds_and_looked_at_again_for_a_chat_it_missed():
    n = Named(read="*")
    n.relay.peek.list_keep_sec = 5.0
    reads = []
    real = n.backend.recent_chats
    n.backend.recent_chats = lambda *a, **k: (reads.append(1), real(*a, **k))[1]
    for _ in range(20):
        assert n.feed.admits_chat(n.group) is True
    assert len(reads) == 1                                                    # (not one database read per message)
    assert n.feed.admits_chat("999@chatroom") is False and len(reads) == 2    # (a chat it missed: looked for once more ...)
    for _ in range(20):
        assert n.feed.admits_chat("999@chatroom") is False
    assert len(reads) == 2                                                    # (... and not again at once)


# ── G9: nobody notices a dead agent ───────────────────────────────────────

DEAD_LINE = ("Agent 已经 5 分钟没来取新消息了，这段时间达人的消息没人处理：请看一下 Agent 的窗口；"
             "要先回到旧流程，把 AGENT_MODE 关掉重启机器人")


def watched(make):
    """A feed whose relay records what it sends to the admin (CLAUDE_RELAY_NOTIFY is off, as by default)."""
    f = make()
    f.told = []
    f.relay._send = lambda chat, text: f.told.append((chat, text)) or True
    assert f.relay.notify_on is False
    return f


def test_g9_health_says_when_the_feed_was_last_asked(f):
    assert f.call("/relay/health")[1]["agent"] == {"admin_ref": "", "last_poll_at": None}
    f.clock.now = 1_234_567.0
    f.get()
    assert f.call("/relay/health")[1]["agent"]["last_poll_at"] == 1_234_567.0
    f.clock.now += 100
    assert f.call("/relay/health")[1]["agent"]["last_poll_at"] == 1_234_567.0        # (health asks nothing of the feed)
    f.get(after=0, wait=0)
    assert f.call("/relay/health")[1]["agent"]["last_poll_at"] == 1_234_667.0


def test_g9_five_silent_minutes_with_events_waiting_tell_the_admin_once_per_outage(make):
    f = watched(make)
    f.say(HER, HER_NAME)                                                        # somebody wrote; the agent never came
    f.clock.now += 299
    f.relay.tick()
    assert f.told == []                                                         # (not yet 5 minutes)
    f.clock.now += 2
    f.relay.tick()
    assert f.told == [(ADMIN, DEAD_LINE)]                                       # (one line, the admin's own chat, notify switch off)
    for _ in range(5):
        f.clock.now += 120
        f.relay.tick()
    assert len(f.told) == 1                                                     # (once per outage, not every round)
    f.get()                                                                     # the agent is back ...
    f.clock.now += 3600
    f.relay.tick()
    assert len(f.told) == 1                                                     # ... nothing waits (it fetched it) : quiet
    f.say(OTHER, OTHER_NAME)                                                    # ... and goes quiet again, with something waiting
    f.relay.tick()
    assert len(f.told) == 2 and f.told[1] == (ADMIN, DEAD_LINE)                 # (a new outage: told again)
    f.clock.now += 400
    f.relay.tick()
    assert len(f.told) == 2


def test_g9_a_quiet_feed_nobody_polls_is_no_outage_and_the_notice_needs_no_notify_switch(make):
    f = watched(make)
    f.clock.now += 3600 * 5
    f.relay.tick()
    assert f.told == []                                                         # (nothing was said: nothing waits)
    f.say(HER, HER_NAME)
    f.relay.tick()
    assert len(f.told) == 1                                                     # (a feed nobody ever polled: from when it opened)
    assert f.call("/relay/notify", data=b'{"text": "x"}')[0] == 404             # (the tools' path stays an unknown one)


def test_g9_when_the_admin_cannot_be_told_nothing_is_sent_and_no_fallback_is_made(make, caplog):
    f = watched(make)
    f.relay.creator_check = lambda wxid: True                                   # ADMIN_WXID is a creator's: no text goes there
    f.say(HER, HER_NAME)
    f.clock.now += 400
    caplog.set_level(logging.WARNING)
    f.relay.tick()
    assert f.told == [] and "the admin cannot be told" in caplog.text
    assert f.relay.agent_events is not None and f.events.admits_chat(HER)       # (the feed stays: no automatic fallback)


# ── G10: the pair of switches ─────────────────────────────────────────────

def test_g10_agent_send_on_the_macs_edge_side_is_a_config_error_and_agent_mode_without_the_door_is_a_warning(caplog):
    from src.config import _validate_config
    base = {"claude_relay": "on", "claude_relay_token": "t" * 32, "admin_wxid": "wxid_admin", "claude_relay_prefix": "cc",
            "claude_relay_read_chats": "*"}
    for switch in ("agent_send", "agent_mode"):
        with pytest.raises(RuntimeError, match="WECHAT_BACKEND=edge"):
            _validate_config({**base, switch: "on", "wechat_backend": "edge"})
    # AGENT_MODE alone is no error: the agent could hear and not answer, which start-up says once
    _validate_config({**base, "agent_mode": "on", "wechat_backend": "wcdb"})
    cfg = relay_config(0, agent_send="off")
    relay = ClaudeRelay(cfg, store=RelayStore(":memory:"), send=lambda chat, text: True)
    relay.set_chat_reader(Reader())
    try:
        relay.start()
        router = SimpleNamespace(_config=cfg, _claude_relay=relay, _agent_events=None, _admin=None)
        caplog.set_level(logging.WARNING)
        assert WeBot._wire_agent_events(cfg, router, relay, SimpleNamespace()) is True
        assert WeBot._wire_agent_send(cfg, relay, None) is False
        assert WeBot._check_agent_pair(cfg, relay) is True
        assert [r.getMessage() for r in caplog.records if "cannot answer them" in r.getMessage()] == [
            "AGENT_MODE is on without AGENT_SEND: the agent can hear the chats but cannot answer them (it has no way to send)"]
        cfg.agent_send = "on"                                                    # (switched on, door open: nothing to say)
        assert WeBot._wire_agent_send(cfg, relay, None) is True and WeBot._check_agent_pair(cfg, relay) is False
    finally:
        relay.stop()


# ── G3 (the feed's side): PRM still makes drafts for paths without the route, but her next live line is the agent's ──────

from test_agent_events_route import agent_run, feed_of, prm_jobs, world      # noqa: E402,F401  (the fixtures)
from test_prm import CREATOR                                                   # noqa: E402


def test_g3_a_new_friends_catch_up_draft_is_still_prms_but_her_next_live_line_is_an_agent_event_and_makes_no_prm_job(world):
    """PRM keeps running with AGENT_MODE on: the draft it makes for a new friend's earlier lines (a path without the route) is
    still made (and shows in the console, unsent: ``Bot._prm_senders``).  Her next live line goes to the agent: an event, and no
    second PRM job."""
    world.register()
    run = agent_run(world)
    t = world.clock.now
    msg = {"message_id": "nf1", "chat_id": CREATOR, "sender_id": CREATOR, "sender_name": "小美", "content": "你好，想合作",
           "msg_type": 1, "timestamp": int(t), "is_group": False}
    assert run.prm.take_new_friend(CREATOR, [msg]) == 1 and len(prm_jobs(world)) == 1
    world.clock.now += 30
    world.wechat.say(CREATOR, CREATOR, "还在吗", world.clock.now)
    run.poll()
    assert [e[:2] for e in feed_of(run)] == [("private", "other")] and len(prm_jobs(world)) == 1
