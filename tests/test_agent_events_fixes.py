"""Fixes of the adversarial review of the two doors (AGENT_MODE's feed, src/relay/agent_events.py, and AGENT_SEND's door,
src/relay/agent_send.py): one regression test per finding, each failing before its fix.  The feed's own findings (G1, G5, G8, G9,
G13) are here; the door's (G2, G6, G7, G11) are in tests/test_agent_send_gate_fixes.py, the old engine's sends (G3) in
tests/test_agent_send_gate_refuse.py.  Every name, wxid and word is made up."""

import logging
import socket
from types import SimpleNamespace

import pytest

from router_support import ADMIN
from test_agent_send_gate import Reader, TOKEN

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
