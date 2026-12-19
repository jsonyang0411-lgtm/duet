"""发送门 (AGENT_SEND) and the event feed (AGENT_MODE): what the agent sent comes back as its own, not as an operator's hand.

A message the send door sent shows in WeChat as a line of this account's own, which the backend reads back and tells the feed
(src/relay/agent_events.py ``own_line``).  Told what to expect just before each message goes (``AgentSend.set_expecter``), the
feed calls the line that comes back ``who: "agent"``; the same words typed by hand are ``me``.  The real relay HTTP server with
both switches on, a fake WeChat that reads each line it sends back to the feed before the send returns, as WeChat does, and a
fake clock.  Every name, wxid and word is made up.
"""

import itertools
from pathlib import Path

import pytest

from test_agent_send_gate import GROUP, GROUP_NAME, HER, HER_NAME, TOKEN, Door, config, listen

from src.relay import agent_events as feed_module
from src.relay.http import serve
from src.relay.service import ClaudeRelay
from src.relay.store import RelayStore

NAMES = {HER: HER_NAME, GROUP: GROUP_NAME}


class FeedDoor(Door):
    """The relay as Bot.run makes it with AGENT_SEND and AGENT_MODE on, in either order of the two ``enable`` calls."""

    def __init__(self, tmp_path, *, feed_first=False, **kw):
        self.feed_first = feed_first
        self.rows = itertools.count(1)
        self.readback = True                       # does WeChat show the line (and the backend read it back) at once
        super().__init__(tmp_path, **{"agent_mode": "on", **kw})

    def start(self):
        self.relay = ClaudeRelay(config(**self.over), store=RelayStore(":memory:"), send=self.send,
                                 send_file=self.send_file, clock=self.clock)
        self.attached = self.relay.set_chat_reader(self.reader)
        self.server = listen(self.relay)
        if self.feed_first:
            self.feed_opened = self.relay.enable_agent_events()
        self.opened = self.relay.enable_agent_send(self.noter, self.unnoter)
        if not self.feed_first:
            self.feed_opened = self.relay.enable_agent_events()
        host, port = self.server.server_address[:2]
        self.url = f"http://{host}:{port}"

    def _answer(self, kind, chat, value):
        result = super()._answer(kind, chat, value)
        if result and self.readback and self.relay.agent_events is not None:
            self.line(chat, value if kind == "text" else None, file=None if kind == "text" else value)
        return result

    def line(self, chat, text=None, file=None, msg_type=None, by="agent"):
        """A line of this account's own in ``chat`` as the backend hands it to the feed (a text, a picture or a file)."""
        n = next(self.rows)
        if file is not None:
            name = Path(file).name
            kind = 3 if name.lower().endswith((".png", ".jpg", ".jpeg")) else 49
            msg = {"msg_type": msg_type or kind, "content": "[图片]" if kind == 3 else "[文件]",
                   **({"file_name": name} if kind == 49 else {})}
        else:
            msg = {"msg_type": msg_type or 1, "content": text}
        msg.update({"message_id": f"own-{n}", "chat_id": chat, "group_name": NAMES.get(chat, ""), "sender_id": "wxid_bot",
                    "is_group": chat.endswith("@chatroom"), "timestamp": int(self.clock.now)})
        return self.relay.agent_events.own_line(msg)

    def whos(self):
        status, body = self.call("/relay/events?after=0&limit=200")
        assert status == 200
        return [e["who"] for e in body["events"]]


@pytest.fixture
def make(tmp_path):
    made = []

    def build(**kw):
        made.append(FeedDoor(tmp_path / f"d{len(made)}", **kw))
        return made[-1]
    yield build
    for d in made:
        d.stop()


@pytest.fixture(params=[False, True], ids=["door opened first", "feed opened first"])
def d(make, request):
    return make(feed_first=request.param)


# ── the labels ────────────────────────────────────────────────────────────

def test_a_text_and_a_picture_the_door_sent_come_back_as_the_agents_and_the_same_words_by_hand_as_an_operators(d):
    up = d.upload("图.png")[1]["upload_id"]
    assert d.post("s1", d.ref(), text="你好呀，这是样品的链接", uploads=[up])[0] == 202
    d.settle()
    assert d.status("s1")[1]["status"] == "sent"
    assert d.whos() == ["agent"]                                       # (the text and the picture: two lines of the agent, one event)
    d.clock.now += 20
    d.line(HER, "你好呀，这是样品的链接")                                  # an operator types the very same words
    d.line(HER, file="/phone/图.png")                                  # ... and sends a picture from the phone
    assert d.whos() == ["agent", "me"]
    status, body = d.call("/relay/events?after=0")
    assert [e["n"] for e in body["events"]] == [2, 2]                  # (agent: 2 lines; me: 2 lines, each within 3 s)
    assert {e["ref"] for e in body["events"]} == {d.ref()} and all(set(e) == {"id", "ref", "kind", "who", "at", "n", "created"}
                                                                  for e in body["events"])


def test_an_expectation_matches_one_line_and_never_two(d):
    d.post("s1", d.ref(), text="好的，收到")
    d.settle()
    d.readback = False
    d.clock.now += 20
    assert d.whos() == ["agent"]
    d.line(HER, "好的，收到")                                           # the same words again: nobody expected them now
    d.line(HER, "好的，收到")
    assert d.whos() == ["agent", "me"]
    d.clock.now += 20
    for send_id in ("s2", "s3"):                                       # two sends of the same words: two expectations
        d.post(send_id, d.ref(), text="稍等")
    d.settle()
    d.clock.now += 20
    for _ in range(3):
        d.line(HER, "稍等")
        d.clock.now += 5
    assert d.whos() == ["agent", "me", "agent", "agent", "me"]


def test_the_words_are_compared_as_the_prm_compares_them_and_another_chat_or_other_words_never_match(d):
    d.readback = False
    d.post("s1", d.ref(), text="第一行\n第二行   好")
    d.post("s2", d.ref(GROUP), text="大家好")
    d.settle()
    assert d.sent and d.whos() == []
    d.line(GROUP, "第一行 第二行 好")                                    # (the words of the other chat's send)
    d.line(HER, "大家好")
    d.line(HER, "第一行 第二行 好呀")
    assert d.whos() == ["me", "me"]                                    # (the first two are one event of one chat+who)
    d.clock.now += 10
    d.line(HER, "  第一行  第二行 好 ")                                  # white space folded: the very words
    d.line(GROUP, "wxid_bot: 大家好")                                   # (a group's line with WeChat's sender prefix)
    assert d.whos() == ["me", "me", "agent", "agent"]


def test_an_expectation_expires_after_120_seconds(d):
    d.readback = False

    def sent_then(text, seconds):
        """Send ``text`` through the door, and let ``seconds`` pass from the moment it was sent."""
        d.post(f"s-{len(d.sent)}-{seconds}", d.ref(), text=text)
        d.settle()
        d.clock.now = d.sent[-1][3] + seconds

    sent_then("过一会儿才读到", 119)
    d.line(HER, "过一会儿才读到")
    assert d.whos() == ["agent"]
    sent_then("太晚了", feed_module.EXPECT_SEC + 1)
    d.line(HER, "太晚了")
    assert d.whos() == ["agent", "me"] and feed_module.EXPECT_SEC == 120
    sent_then("刚好", feed_module.EXPECT_SEC)
    d.line(HER, "刚好")
    assert d.whos()[-1] == "agent"


def test_a_file_is_expected_by_its_kind_one_line_per_file(d):
    d.readback = False
    pic, doc = d.upload("图.png")[1]["upload_id"], d.upload("表.pdf", b"%PDF-1.4 x")[1]["upload_id"]
    d.post("s1", d.ref(), uploads=[pic, doc])
    d.settle()
    d.line(HER, file="/phone/a.pdf")                                   # a file by hand where a file was expected
    d.clock.now += 10
    d.line(HER, msg_type=34, text="[语音]")                              # a voice message fits no file
    d.clock.now += 10
    d.line(HER, file="/phone/b.png")
    d.clock.now += 10
    d.line(HER, file="/phone/c.png")                                   # a second picture: the one expected was taken
    d.clock.now += 10
    d.line(HER, file="/phone/d.pdf")
    assert d.whos() == ["agent", "me", "agent", "me", "me"]


def test_a_send_that_did_not_go_takes_its_expectation_back_and_one_that_may_have_gone_keeps_it(d):
    d.readback = False
    d.result = False                                                   # WeChat did not take it
    d.post("no", d.ref(), text="没发出去")
    d.settle()
    assert d.status("no")[1]["status"] == "failed"
    d.line(HER, "没发出去")
    assert d.whos() == ["me"]
    d.clock.now += 10
    d.result = RuntimeError("window")                                  # the backend raised: it may have gone
    d.post("maybe", d.ref(), text="可能发出去了")
    d.settle()
    assert d.status("maybe")[1]["status"] == "indeterminate"
    d.line(HER, "可能发出去了")
    assert d.whos() == ["me", "agent"]


def test_a_feed_that_cannot_be_told_never_stops_a_send(d, caplog):
    import logging

    caplog.set_level(logging.WARNING)
    d.relay.agent_send.set_expecter(lambda *a, **k: (_ for _ in ()).throw(RuntimeError("feed is down 机密话XYZ")))
    d.post("s1", d.ref(), text="照样发出去")
    d.settle()
    assert d.status("s1")[1]["status"] == "sent" and [v for _, _, v, _ in d.sent] == ["照样发出去"]
    assert "could not be told to the event feed" in caplog.text and "机密话XYZ" not in caplog.text and HER not in caplog.text


def test_a_row_read_twice_is_one_event_and_a_system_line_is_never_the_agents(d):
    d.readback = False
    d.post("s1", d.ref(), text="一句话")
    d.settle()
    own = {"message_id": "row-1", "chat_id": HER, "group_name": HER_NAME, "is_group": False, "msg_type": 1,
           "content": "一句话", "timestamp": int(d.clock.now)}
    assert d.relay.agent_events.own_line(dict(own)) is not None
    assert d.relay.agent_events.own_line(dict(own)) is None
    d.clock.now += 10
    d.post("s2", d.ref(), text="你撤回了一条消息")
    d.settle()
    d.relay.agent_events.own_line({**own, "message_id": "row-2", "msg_type": 10000, "content": "你撤回了一条消息"})
    assert d.whos() == ["agent", "system"]


# ── nothing changes without the two switches ──────────────────────────────

def test_with_agent_mode_off_the_door_tells_nobody_and_works_as_it_did(make):
    d = make(agent_mode="off")
    assert d.relay.agent_events is None and d.relay.agent_send._expecter is None
    d.post("s1", d.ref(), text="你好")
    d.settle()
    assert d.status("s1")[1]["status"] == "sent" and d.call("/relay/events") == (404, {"error": "not found"})
    assert d.call("/relay/health")[1]["features"] == ["chat_peek:1", "agent_send:1"]


def test_with_agent_send_off_there_is_no_door_and_every_own_line_is_an_operators(make):
    d = make(agent_send="off")
    assert d.relay.agent_send is None and d.relay.agent_events is not None
    assert d.post("s1", d.ref(), text="你好") == (404, {"error": "not found"})
    d.line(HER, "你好")
    assert d.whos() == ["me"]


# ── the same helpers as the PRM's ─────────────────────────────────────────

def test_the_words_and_the_kinds_of_file_are_compared_as_the_prm_does():
    from src.prm import service as prm

    for text in ("你好", "  你好   呀\n再见 ", "", None, "a\tb　c"):
        assert feed_module.norm(text) == prm._norm(text)
    for name in ("a.png", "a.JPG", "a.gif", "a.mp4", "a.pdf", "a", "", None, "/x/y.heic"):
        assert feed_module.file_kind(name) == prm.file_kind(name)
    for kind in ("image", "gif", "video", "file"):
        for msg in ({"msg_type": 3}, {"msg_type": 47}, {"msg_type": 43}, {"msg_type": 34}, {"msg_type": 1},
                    {"msg_type": 49, "file_name": "a.pdf"}, {"msg_type": 49, "file_name": "a.png"},
                    {"msg_type": 49, "file_name": "a.mp4"}, {"msg_type": 49}, {"msg_type": 49, "special": {"type": "6"}},
                    {"msg_type": 49, "special": {"type": "5"}}, {"msg_type": "x"}):
            assert feed_module.own_file_fits(kind, msg) == prm.own_file_fits(kind, msg), (kind, msg)
