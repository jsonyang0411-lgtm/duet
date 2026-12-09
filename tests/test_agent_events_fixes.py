"""Fixes of the adversarial review of the two doors (AGENT_MODE's feed, src/relay/agent_events.py, and AGENT_SEND's door,
src/relay/agent_send.py): one regression test per finding, each failing before its fix.  The feed's own findings (G1, G5, G8, G9,
G13) are here; the door's (G2, G6, G7, G11) are in tests/test_agent_send_gate_fixes.py, the old engine's sends (G3) in
tests/test_agent_send_gate_refuse.py.  Every name, wxid and word is made up."""

import logging
import socket
from types import SimpleNamespace

import pytest

from router_support import ADMIN
from test_agent_events import Feed, f, make     # noqa: F401  (the fixtures)
from test_agent_send_gate import GROUP, GROUP_NAME, HER, HER_NAME, OTHER, OTHER_NAME, Reader, TOKEN

from src.relay import agent_events as feed_module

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

def test_g8_the_answer_says_the_oldest_id_kept_and_flags_events_that_were_dropped(f, monkeypatch):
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
    f.say(OTHER, OTHER_NAME, at=int(f.clock.now))
    f.clock.now += 10
    f.say("room-x@chatroom", "群", at=int(f.clock.now))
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
