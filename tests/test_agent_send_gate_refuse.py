"""G3 of the adversarial review of the doors: with AGENT_MODE on the old engine (PRM) sends nothing into a creator's chat.

The route's ``agent`` step keeps PRM's drafting step from hearing a chat the agent hears, but PRM must keep running (its timers:
sample sync, the 百应 inbox, friend adds, alerts) and some of what it does reaches a chat without the route: a new friend's
catch-up draft, an opening that goes by itself, night / auto-mode sends, shipping notices, the 「稍等」 line, a draft that waited
when the switch was turned on.  ``Bot._prm_senders`` (src/bot.py) hands the PRM service send callables that refuse a send into any
chat but ADMIN_WXID's own, before WeChat is touched, with a falsy ``SendRefused`` (so the PRM marks the draft 「没发出去」 by its
existing path).  The real PrmService (tests/test_prm.py's ``Bot``, rebuilt with those callables), the same fixtures with the
switch on and off.  Every name, wxid and word is made up.
"""

import json
from types import SimpleNamespace

import pytest

from test_agent_send_gate import PNG, TOKEN
from test_prm import ADMIN, CREATOR, Bot as PrmBot, Clock, config, draft, pending_packet
from test_prm_lifecycle import drafted
from test_prm_opening_auto import MINUTES, OPENING, PICTURES, first_line, opening, wait

from src.bot import AGENT_MODE_REFUSAL, Bot as WeBot
from src.prm.service import HOLDING_TEXT, PrmService
from src.prm.store import PrmStore
from src.relay.agent_events import AgentEvents
from src.relay.service import ClaudeRelay
from src.relay.store import RelayStore
from src.wechat.window_controller import SendRefused

REASON = "AGENT_MODE 开着：旧流程不往达人的聊天里发，这一条没有发"


class AgentBot(PrmBot):
    """test_prm's Bot, its PRM service built with the callables ``Bot._prm_senders`` gives (as ``Bot._start_prm`` builds it).
    ``mode``: AGENT_MODE; ``feed``: whether the feed really opened (the relay has one)."""

    def __init__(self, clock, tmp_path, *, mode="on", feed=True, **prm):
        self.clock = clock
        self.texts, self.files = [], []
        self.send_ok, self.files_ok = True, True
        self.relay_sent = []
        self.changed = 0
        self.relay = ClaudeRelay(config(), store=RelayStore(":memory:"), clock=clock, files_dir=tmp_path / "relay",
                                 send=lambda c, t: self.relay_sent.append((c, t)) or True)
        settings = config(agent_mode=mode, claude_relay_read_chats="*", **prm)
        if feed:
            self.relay.agent_events = AgentEvents(settings, TOKEN, clock=clock)         # (every chat counts: no session list)
        backend = SimpleNamespace(send_text=self._send, send_file=self._send_file)
        send, send_file = WeBot._prm_senders(settings, backend, self.relay)
        self.prm = PrmService(settings, self.relay, store=PrmStore(":memory:"), clock=clock, send=send, send_file=send_file,
                              on_parties_changed=self._changed)
        self.prm.register(CREATOR, "小美", "测试达人")


@pytest.fixture
def clock():
    return Clock()


@pytest.fixture
def make(clock, tmp_path):
    made = []

    def build(**kw):
        made.append(AgentBot(clock, tmp_path / f"b{len(made)}", **kw))
        return made[-1]
    yield build
    for b in made:
        b.prm.stop()
        b.relay.stop()


def test_g3_an_approved_draft_for_a_creator_is_not_typed_into_wechat_and_ends_not_sent_with_the_reason(make):
    for mode in ("off", "on"):
        b = make(mode=mode)
        packet = pending_packet(b, draft(attachments_to_send=["assets/brief.txt"]), files=[("brief.txt", b"brief v1")])
        assert b.prm.decide(packet["id"], "send") == {"ok": True, "status": "approved"}
        b.prm.send_approved()
        done = b.prm.store.packet(packet["id"])
        if mode == "off":
            assert b.texts == [(CREATOR, "确认一下：小美，手机13812345678。")] and len(b.files) == 1
            assert done["status"] == "sent"
        else:
            assert b.texts == [] and b.files == []                                  # (WeChat was never touched)
            assert done["status"] == "failed" and REASON in done["error"] and done["error"].startswith("AGENT_MODE")


def test_g3_an_opening_that_goes_out_by_itself_is_not_sent(make, clock):
    for mode in ("off", "on"):
        b = make(mode=mode, prm_opening_auto_min=MINUTES)
        _, packet = opening(b)
        wait(b, MINUTES * 60 + 60)
        done = b.prm.store.packet(packet["id"])
        if mode == "off":
            assert b.texts == [(CREATOR, OPENING)] and done["status"] == "sent"
        else:
            assert b.texts == [] and b.files == [] and done["status"] == "failed" and REASON in done["error"]


def test_g3_the_holding_line_is_not_sent_either(make, clock):
    for mode in ("off", "on"):
        b = make(mode=mode)
        drafted(b)
        clock.now += 11 * 60
        held = lambda: [e for e in b.prm.store.events(1, limit=20) if e["kind"] == "holding_reply"]
        if mode == "off":
            assert b.prm.send_holding_replies() == 1 and b.texts == [(CREATOR, HOLDING_TEXT)] and len(held()) == 1
        else:
            assert b.prm.send_holding_replies() == 0 and b.texts == [] and held() == []          # (tried again next round: still none)
            assert b.prm.send_holding_replies() == 0 and b.texts == []


def test_g3_what_goes_to_the_admins_own_chat_still_goes_and_every_other_chat_is_refused(make):
    b = make(mode="on")
    assert b.prm._tell_admin("群 12 自己接上了") is True and b.texts == [(ADMIN, "群 12 自己接上了")]     # an alert / a notice
    result = b.prm._send(CREATOR, "你好")
    assert not result and isinstance(result, SendRefused) and result.reason == REASON == AGENT_MODE_REFUSAL
    group = b.prm._send("500000001@chatroom", "大家好")
    assert not group and group.reason == REASON
    assert not b.prm._send_file(CREATOR, "/tmp/a.png") and not b.prm._send_file("", "/tmp/a.png")
    assert b.prm._send_file(ADMIN, "/tmp/a.png") and b.files == [(ADMIN, "/tmp/a.png")]               # the admin's: unchanged
    assert b.texts == [(ADMIN, "群 12 自己接上了")]                                                    # (nothing else was typed)


def test_g3_with_the_switch_off_or_the_feed_not_open_the_senders_are_the_backends_own(make):
    for kw in ({"mode": "off"}, {"mode": "on", "feed": False}):
        b = make(**kw)
        assert b.prm._send(CREATOR, "你好") is True and b.texts == [(CREATOR, "你好")], kw
        assert b.prm._send_file(CREATOR, "/tmp/a.png") is True, kw
    backend = SimpleNamespace(send_text=lambda c, t: True, send_file=None)
    relay = SimpleNamespace(agent_events=object())
    cfg = SimpleNamespace(agent_mode="on", admin_wxid=ADMIN)
    send, send_file = WeBot._prm_senders(cfg, backend, relay)
    assert send_file is None and not send(CREATOR, "x") and send(ADMIN, "x")                          # (no files: still none)
    assert WeBot._prm_senders(SimpleNamespace(agent_mode="off", admin_wxid=ADMIN), backend, relay)[0] is backend.send_text


def test_g3_one_warning_at_start_up_says_the_old_engine_sends_nothing_to_creators(make, caplog):
    import logging
    caplog.set_level(logging.WARNING)
    make(mode="on")
    warned = [r.getMessage() for r in caplog.records if "sends NOTHING into any chat but the admin's own" in r.getMessage()]
    assert len(warned) == 1
    caplog.clear()
    make(mode="off")
    make(mode="on", feed=False)
    assert not [r for r in caplog.records if "sends NOTHING" in r.getMessage()]


def test_g3_bot_run_wires_the_feed_before_the_prm_so_the_prm_knows_whether_it_may_send():
    import inspect
    from src.bot import Bot
    source = inspect.getsource(Bot.run)
    assert source.index("_wire_agent_events(") < source.index("_start_prm(") < source.index("_wire_agent_send(")
