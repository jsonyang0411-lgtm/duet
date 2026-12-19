"""发送门 (AGENT_SEND) and the PRM copilot: what the bot sends for the agent must read back as the BOT's.

PRM tells "the bot sent this line" from "an operator typed it" by what it noted before the line went (``PrmService._note_sent``).
A line it did not note, read back from WeChat, is an operator's hand: the creator's deal goes to 人工接管 and her waiting drafts
are put out of date.  So the door notes every text and every file before it goes and takes the note back when the message did
not go (src/relay/agent_send.py).

The real PrmService (tests/test_prm.py's Bot, and tests/test_prm_boss_groups.py's for a linked group), the real relay HTTP server
with the door as src/bot.py ``_wire_agent_send`` opens it, a fake WeChat that shows each line it sends back to the PRM
(``on_own_message``) before the send returns, as WeChat does.  Every name, id and word is made up.
"""

import itertools
import json
import time
import urllib.error
import urllib.request
from pathlib import PureWindowsPath

import pytest

from test_agent_send_gate import PNG, Reader, config as relay_config
from test_prm import CREATOR, Bot as PrmBot, Clock, config as prm_config, draft
from test_prm_boss_groups import GROUP, GROUP_NAME, boss_makes, make as make_group_bot

from src.bot import Bot as WeBot
from src.prm.service import PrmService
from src.relay import agent_send as door
from src.relay import peek
from src.relay.http import serve
from src.relay.service import ClaudeRelay
from src.relay.store import RelayStore
from src.wechat.window_controller import SendRefused

TOKEN = "t" * 32
HER_NAME = "小美"
_ROWS = itertools.count(1)


def row(chat, text="", kind="text", name=""):
    """A line of this account as the backend hands it on (a fresh row each time): a text, a picture or a file."""
    msg = {"message_id": f"own{next(_ROWS)}", "chat_id": chat, "sender_id": "wxid_bot", "sender_name": "我",
           "content": text, "msg_type": 1, "is_group": chat.endswith("@chatroom")}
    if kind == "image":
        msg.update(msg_type=3, content="[图片]")
    elif kind == "file":
        msg.update(msg_type=49, content="[文件]", file_name=name)
    return msg


class World:
    """The PRM bot ``b`` and the relay with the door, its WeChat fake: the line a send makes is handed to PRM at once."""

    def __init__(self, b, chats, *, wired=True, copilot="on", data=None):
        self.b = b
        self.clock = b.clock
        self.sent = []
        self.result = True
        self.readback = True
        self.reader = Reader()
        self.reader.chats = [{"chat": c, "name": n, "kind": "group" if c.endswith("@chatroom") else "private",
                              "last_at": 1.0} for c, n in chats]
        self.config = relay_config(prm_copilot=copilot, **({"claude_relay_db": str(data / "data" / "claude_relay.db")}
                                                           if data is not None else {}))
        self._open()
        if wired:
            self.wire(b.prm)

    def _open(self):
        self.relay = ClaudeRelay(self.config, store=RelayStore(":memory:"), send=self.send, send_file=self.send_file,
                                 clock=self.clock)
        self.relay.set_chat_reader(self.reader)
        self.server = serve(self.relay, "127.0.0.1", 0, TOKEN)
        self.relay._server = self.server                  # (up, as ``ClaudeRelay.start`` leaves it)
        self.url = "http://%s:%s" % self.server.server_address[:2]

    def restart(self):
        """The bot stopped and started again over the same databases (``data=``): the PRM's memory of what it sent is gone, as
        the relay's and the door's are not; wired and noted again as Bot.run does."""
        self.relay.stop()
        old, prm = self.b.prm, None
        prm = PrmService(prm_config(), self.b.relay, store=old.store, clock=self.clock, send=self.b._send,
                         send_file=self.b._send_file, on_parties_changed=self.b._changed)
        old.stop()
        self.b.prm = prm
        self._open()
        assert self.wire(prm) is True
        return WeBot._renote_agent_sends(self.relay)

    def wire(self, prm):
        return WeBot._wire_agent_send(self.config, self.relay, prm)

    def stop(self):
        self.relay.stop()                                 # (shuts the server down too)

    def _answer(self, chat, msg, shown):
        self.sent.append(shown)
        if isinstance(self.result, Exception):
            raise self.result
        if self.result and self.readback:
            self.b.prm.on_own_message(msg)               # (WeChat writes the line at once: PRM reads it before the send returns)
        return self.result

    def send(self, chat, text):
        return self._answer(chat, row(chat, text), ("text", chat, text))

    def send_file(self, chat, path):
        name = PureWindowsPath(path).name  # accept both native separators in the simulated WeChat read-back
        kind = "image" if name.lower().endswith((".png", ".jpg", ".jpeg")) else "file"
        return self._answer(chat, row(chat, "", kind, name), ("file", chat, name))

    def call(self, path, body=None, data=None):
        payload = data if data is not None else None if body is None else json.dumps(body, ensure_ascii=False).encode()
        req = urllib.request.Request(self.url + path, data=payload, method="GET" if payload is None else "POST",
                                     headers={"Authorization": f"Bearer {TOKEN}"})
        try:
            with urllib.request.build_opener(urllib.request.ProxyHandler({})).open(req, timeout=10) as resp:
                text = resp.read()
                return resp.status, json.loads(text) if text else None
        except urllib.error.HTTPError as e:
            return e.code, json.loads(e.read() or b"null")

    def post(self, send_id, chat, **more):
        return self.call("/relay/send", {"send_id": send_id, "ref": peek.chat_ref(TOKEN, chat), **more})

    def upload(self, name):
        return self.call("/relay/send/uploads?name=" + urllib.request.quote(name), data=PNG)[1]["upload_id"]

    def status(self, send_id):
        return self.call(f"/relay/sends/{send_id}")[1]

    def settle(self, rounds=10):
        for _ in range(rounds):
            self.clock.now += door.MIN_GAP_SEC
            self.relay.tick()


def deal_of(b, wxid=CREATOR):
    party = b.prm.store.party_by_wxid(wxid)
    return b.prm.store.deal_of(party["id"], b.clock.now)


def kinds(b):
    return [e["kind"] for e in b.prm.store.events(deal_of(b)["id"], limit=50)]


def untouched(b):
    """No takeover: the deal is the co-pilot's, no event says an operator wrote."""
    return deal_of(b)["mode"] == "copilot" and not {"takeover", "operator_message"} & set(kinds(b))


@pytest.fixture
def clock():
    return Clock()


@pytest.fixture
def worlds(clock, tmp_path):
    made = []

    def build(**kw):
        b = PrmBot(clock, tmp_path)
        b.prm.register(CREATOR, HER_NAME, "测试达人")
        made.append(World(b, [(CREATOR, HER_NAME)], **kw))
        return made[-1]
    yield build
    for w in made:
        w.stop()
        w.b.prm.stop()
        w.b.relay.stop()


# ── a creator's private chat ──────────────────────────────────────────────

def test_a_text_sent_for_the_agent_reads_back_as_the_bots_and_the_same_words_by_hand_still_take_over(worlds):
    w = worlds()
    assert w.post("t1", CREATOR, text="确认一下：样品这周寄出哈")[0] == 202
    w.settle()
    assert w.status("t1")["status"] == "sent" and w.sent == [("text", CREATOR, "确认一下：样品这周寄出哈")]
    assert untouched(w.b)                                                    # read back inside the send: the bot's
    w.b.clock.now += 5
    w.b.prm.on_own_message(row(CREATOR, "确认一下：样品这周寄出哈"))           # an operator types the same words, later
    assert deal_of(w.b)["mode"] == "human" and "takeover" in kinds(w.b)


def test_without_the_note_the_same_send_would_take_the_deal_over(worlds):
    """The reason for the note: what an unnoted line does to the deal of a bot whose PRM IS running."""
    w = worlds(wired=False)
    assert w.relay.enable_agent_send(None, None) is True                  # a door that notes nothing (a bug, were it wired so)
    w.post("t1", CREATOR, text="没有登记的一句话")
    w.settle()
    assert w.status("t1")["status"] == "sent"
    assert deal_of(w.b)["mode"] == "human" and "takeover" in kinds(w.b)


def test_a_picture_and_a_file_sent_for_the_agent_read_back_as_the_bots(worlds):
    w = worlds()
    png, pdf = w.upload("样品图.png"), w.upload("说明.pdf")
    assert w.post("t2", CREATOR, text="图和说明发你了", uploads=[png, pdf])[0] == 202
    w.settle()
    assert w.status("t2")["status"] == "sent"
    assert w.sent == [("text", CREATOR, "图和说明发你了"), ("file", CREATOR, "样品图.png"), ("file", CREATOR, "说明.pdf")]
    assert untouched(w.b)
    w.b.clock.now += 5
    w.b.prm.on_own_message(row(CREATOR, "", "image"))                       # a picture by hand, after: nothing noted for it
    assert deal_of(w.b)["mode"] == "human"


def test_a_picture_only_send_and_a_file_by_hand_of_another_kind(worlds):
    w = worlds()
    w.post("t3", CREATOR, uploads=[w.upload("a.png")])
    w.settle()
    assert untouched(w.b) and w.status("t3")["status"] == "sent"
    w.b.prm.on_own_message(row(CREATOR, "", "file", "手发的.pdf"))             # a file by hand: its kind was not noted
    assert deal_of(w.b)["mode"] == "human"


def test_a_message_the_backend_refuses_is_taken_back_so_the_same_words_by_hand_take_over(worlds):
    w = worlds()
    w.result = SendRefused("某个原因")
    w.post("r1", CREATOR, text="这句没发出去")
    w.settle()
    assert w.status("r1")["status"] == "failed" and untouched(w.b)
    w.result = True
    w.b.clock.now += 5
    w.b.prm.on_own_message(row(CREATOR, "这句没发出去"))                      # someone types it by hand right after
    assert deal_of(w.b)["mode"] == "human" and "takeover" in kinds(w.b)


def test_a_plain_no_and_a_refused_file_are_taken_back_too(worlds):
    w = worlds()
    w.result = False
    w.post("r2", CREATOR, text="也没发出去", uploads=[w.upload("b.png")])
    w.settle()
    assert w.status("r2")["error"] == "not_sent"
    w.b.prm.on_own_message(row(CREATOR, "也没发出去"))
    assert deal_of(w.b)["mode"] == "human"
    # a file: the text went, the picture was refused: the picture's note is taken back, the text's stays used
    w2 = worlds()
    w2.post("r3", CREATOR, text="文字发出去了", uploads=[w2.upload("c.png")])
    w2.clock.now += 3
    w2.relay.tick()
    w2.result = SendRefused("文件不行")
    w2.settle()
    assert w2.status("r3")["status"] == "partial" and w2.status("r3")["error"].startswith("sent_so_far=1/2")
    assert untouched(w2.b)                                                    # the text was the bot's, read back
    w2.b.prm.on_own_message(row(CREATOR, "", "image"))                       # a picture by hand now: no note left for it
    assert deal_of(w2.b)["mode"] == "human"


def test_when_the_backend_raises_the_note_stays_so_a_line_that_did_go_is_still_the_bots(worlds):
    w = worlds()
    w.result = RuntimeError("boom")
    w.post("x1", CREATOR, text="可能发出去了")
    w.settle()
    assert w.status("x1")["status"] == "indeterminate"
    w.b.prm.on_own_message(row(CREATOR, "可能发出去了"))                      # it did go after all: read back
    assert untouched(w.b)


def test_a_line_the_agent_sent_does_not_put_the_creators_waiting_draft_out_of_date_but_a_hand_typed_one_does(worlds):
    w = worlds()
    w.b.prm.handle(w.b.msg("样品什么时候到"))
    job = w.b.worker_takes()
    w.b.finish(job["id"], draft())
    packet = w.b.prm.store.packet_for_job(job["id"])
    assert packet["status"] == "pending"
    w.post("d1", CREATOR, text="我们这边先跟进一下物流")
    w.settle()
    assert w.status("d1")["status"] == "sent"
    assert w.b.prm.store.packet(packet["id"])["status"] == "pending" and untouched(w.b)
    w.b.prm.on_own_message(row(CREATOR, "运营手打的一句"))
    assert w.b.prm.store.packet(packet["id"])["status"] == "superseded" and deal_of(w.b)["mode"] == "human"


def test_the_door_stays_shut_until_it_is_wired_with_the_prm(worlds):
    w = worlds(wired=False)
    assert w.post("early", CREATOR, text="还没接好")[0] == 404                # (the relay is up, the PRM's note is not wired yet)
    assert w.relay.agent_send is None and "agent_send:1" not in w.call("/relay/health")[1]["features"]
    assert w.wire(w.b.prm) is True
    assert "agent_send:1" in w.call("/relay/health")[1]["features"]
    assert w.post("early", CREATOR, text="接好了")[0] == 202


# ── the three modes of src/bot.py ─────────────────────────────────────────

def test_wired_to_the_prm_the_door_notes_with_its_own_note_and_unnote(worlds):
    w = worlds(wired=False)
    assert WeBot._wire_agent_send(w.config, w.relay, w.b.prm) is True
    note = w.b.prm._note_sent(CREATOR, text="一句")
    assert len(w.b.prm._sent_lines[CREATOR]) == 1
    w.b.prm._unnote_sent(note)
    assert len(w.b.prm._sent_lines[CREATOR]) == 0
    agent = w.relay.agent_send
    assert agent._noter == w.b.prm._note_sent and agent._unnoter == w.b.prm._unnote_sent


def test_with_the_prm_off_the_relay_alone_has_nothing_to_note(clock, tmp_path):
    w = World(PrmBot(clock, tmp_path), [(CREATOR, HER_NAME)], wired=False, copilot="off")
    try:
        assert WeBot._wire_agent_send(w.config, w.relay, None) is True
        assert w.relay.agent_send._noter is None and w.relay.agent_send._unnoter is None
        w.post("p1", CREATOR, text="没有副驾驶的机器人")
        w.settle()
        assert w.status("p1")["status"] == "sent" and w.sent == [("text", CREATOR, "没有副驾驶的机器人")]
    finally:
        w.stop()
        w.b.prm.stop()
        w.b.relay.stop()


def test_with_the_prm_meant_to_run_but_not_running_the_door_stays_shut(clock, tmp_path):
    w = World(PrmBot(clock, tmp_path), [(CREATOR, HER_NAME)], wired=False, copilot="on")
    try:
        assert WeBot._wire_agent_send(w.config, w.relay, None) is False
        assert w.relay.agent_send is None and w.post("p1", CREATOR, text="x") == (404, {"error": "not found"})
        off = relay_config(agent_send="off")
        assert WeBot._wire_agent_send(off, w.relay, w.b.prm) is False and w.relay.agent_send is None
        assert WeBot._wire_agent_send(w.config, None, w.b.prm) is False
    finally:
        w.stop()
        w.b.prm.stop()
        w.b.relay.stop()


# ── a group the bot drafts in ─────────────────────────────────────────────

def test_a_text_and_a_picture_sent_into_a_linked_group_read_back_as_the_bots(tmp_path):
    clock = Clock(time.mktime((2026, 10, 31, 14, 30, 0, 0, 0, -1)))
    b = make_group_bot(clock, tmp_path)
    boss_makes(b)
    assert b.prm.boss_groups.is_linked(GROUP)
    w = World(b, [(GROUP, GROUP_NAME)])
    try:
        w.post("g1", GROUP, text="大家好，我们是品牌的运营", uploads=[w.upload("款式.png")])
        w.settle()
        assert w.status("g1")["status"] == "sent"
        assert w.sent == [("text", GROUP, "大家好，我们是品牌的运营"), ("file", GROUP, "款式.png")]
        assert untouched(b)
        b.clock.now += 5
        b.prm.on_own_message(row(GROUP, "大家好，我们是品牌的运营"))             # the same words typed in the group by hand
        assert deal_of(b)["mode"] == "human" and "takeover" in kinds(b)
    finally:
        w.stop()
        b.prm.stop()
        b.relay.stop()


def test_a_refused_send_into_a_linked_group_is_taken_back_too(tmp_path):
    clock = Clock(time.mktime((2026, 10, 31, 14, 30, 0, 0, 0, -1)))
    b = make_group_bot(clock, tmp_path)
    boss_makes(b)
    w = World(b, [(GROUP, GROUP_NAME)])
    try:
        w.result = SendRefused("群还没有群名")
        w.post("g2", GROUP, text="没发进群的话")
        w.settle()
        assert w.status("g2")["status"] == "failed" and untouched(b)
        b.clock.now += 5
        b.prm.on_own_message(row(GROUP, "没发进群的话"))
        assert deal_of(b)["mode"] == "human"
    finally:
        w.stop()
        b.prm.stop()
        b.relay.stop()
