"""One end-to-end run of the WeChat door against the bot's REAL relay server (``ClaudeRelay`` with the send door and the event feed on, a
fake WeChat behind it: tests/test_agent_send_gate_events.py's fixture): a creator's new line (an event) -> a look -> a proposed reply
-> the card in the operator's chat -> 「执行」 from the operator's chat -> the fake WeChat got the text once, and the read-back
came as ``who: agent``.  Also the Python 3.9 smoke of the new modules.  Every name and word is invented."""

import json
import shutil
import subprocess
import sys
from pathlib import Path

import pytest

from src.agent import proposals as P
from src.agent import sendkind, watch
from src.agent.base import READ, Registry, Tool, ToolResult
from src.agent.sendkind import SendKind
from src.agent.tools import wechat_tools
from src.agent.wechat import Relay
from src.agent.watch import Watcher

from agent_wechat_support import Clock
from test_agent_llm import make_settings
from test_agent_loop import ScriptClient, rep
from test_agent_send_gate import ADMIN, HER, HER_NAME, TOKEN, Reader
from test_agent_send_gate_events import FeedDoor

ADMIN_NAME = "店主测试"
OK_TEXT = "好的老师，样品已安排"
ROOT = Path(__file__).resolve().parents[1]


class LinesReader(Reader):
    """The fake chat reader with lines to read (what ``chat_lines`` gives) and the operator's chat in the session list."""

    def __init__(self):
        super().__init__()
        self.chats.append({"chat": ADMIN, "name": ADMIN_NAME, "kind": "private", "last_at": 9.0})
        self.lines = {}

    def chat_lines(self, chat, last=30, before=None, **kw):
        return {"lines": list(self.lines.get(chat, []))[-last:], "more": False}


def test_a_creators_line_becomes_a_card_and_the_operators_approval_types_it_once(tmp_path, monkeypatch):
    reader = LinesReader()
    door = FeedDoor(tmp_path / "bot", reader=reader)
    try:
        settings = make_settings(tmp_path, 1)
        Path(settings.config_file).write_text(json.dumps({"relay_url": door.url, "token": TOKEN}), encoding="utf-8")
        from src.agent import settings as agent_settings
        agent_settings.prepare(settings)
        settings.config["agent"] = {"concurrency": {"chat_workers": 1, "enable_async_operator": False}}
        monkeypatch.setattr(sendkind, "DELIVER_WAIT_SEC", 60.0)
        monkeypatch.setattr(watch, "DELIVER_WAIT_SEC", 60.0)
        # (the watcher's own clock; the client's waiting drives the relay's delivery rounds: every second it waits is a round)
        mine = Clock(now=door.clock.now)
        relay = Relay(settings, sleep=lambda s: (mine.advance(s), door.tick(s)), monotonic=door.clock)
        proposals = P.Proposals(settings, clock=mine, kinds={"send": SendKind(settings, relay=relay)})
        registry = Registry()
        wechat_tools.register(registry, settings)
        registry.add(Tool("chat_read", "读聊天", {"type": "object", "properties": {}}, READ, lambda ctx, a: ToolResult("小美: 样品什么时候寄", untrusted=True)))
        her = door.ref(HER)
        script = ScriptClient(rep("", ("chat_read", {"target": her})), rep("", ("propose_wechat_send", {"chat": her, "text": OK_TEXT})), rep("提议了一条回复"))
        w = Watcher(settings, relay, registry, script, proposals, clock=mine, sleep=mine.sleep, log=lambda m: None)
        w.start()
        assert w.admin_ref == door.ref(ADMIN)

        # the creator writes; the bot's feed hears it
        door.relay.agent_events.record(HER, "private", "other", int(door.clock.now))
        w.step(0)
        assert script.calls == []                                     # (settling: 20 seconds of quiet first)
        mine.advance(25)
        w.step(0)
        assert len(script.calls) == 3
        cards = [v for kind, chat, v, _ in door.sent if chat == ADMIN]
        assert len(cards) == 1 and cards[0].startswith("【确认卡】") and "确认卡 #5001" in cards[0] and f"内容：{OK_TEXT}" in cards[0]
        assert "提议了一条回复" not in cards[0]                          # (P12 compact: the card alone, no summary after it)
        assert [v for kind, chat, v, _ in door.sent if chat == HER] == []         # (nothing went to her: only proposed)

        # the operator answers in his own chat
        reader.lines[ADMIN] = [{"id": "op1", "at": int(door.clock.now), "who": "店主", "kind": "text", "text": "执行 5001"}]
        door.relay.agent_events.record(ADMIN, "private", "other", int(door.clock.now))
        w.step(0)
        assert [v for kind, chat, v, _ in door.sent if chat == HER] == [OK_TEXT]
        assert any("已发出去：1 条" in v for kind, chat, v, _ in door.sent if chat == ADMIN)
        status, body = door.call("/relay/events?after=0&limit=200")
        assert [e["who"] for e in body["events"] if e["ref"] == her] == ["other", "agent"]      # (read back as the agent's own line)
        assert [e["who"] for e in body["events"] if e["ref"] == door.ref(ADMIN)].count("agent") >= 1
        # the agent's own lines come back as events of the feed: the watcher takes none of them for words, and nothing is sent twice
        w.step(0)
        mine.advance(120)
        w.step(0)
        assert [v for kind, chat, v, _ in door.sent if chat == HER] == [OK_TEXT] and len(script.calls) == 3
        item = proposals._item(proposals._q("SELECT * FROM items WHERE bundle = 5001")[0])
        assert item["state"] == "done" and list(door.relay.agent_send._conn.execute("SELECT send_id FROM agent_sends WHERE ref = ?", (her,))) \
            and door.status(f"{item['key']}-1")[1]["status"] == "sent"
    finally:
        door.stop()


def test_an_approval_that_wechat_synced_hours_late_is_marked_late_by_the_real_feed_and_not_carried_out(tmp_path, monkeypatch):
    reader = LinesReader()
    door = FeedDoor(tmp_path / "bot", reader=reader)
    try:
        settings = make_settings(tmp_path, 1)
        Path(settings.config_file).write_text(json.dumps({"relay_url": door.url, "token": TOKEN}), encoding="utf-8")
        from src.agent import settings as agent_settings
        agent_settings.prepare(settings)
        settings.config["agent"] = {"concurrency": {"chat_workers": 1, "enable_async_operator": False}}
        monkeypatch.setattr(sendkind, "DELIVER_WAIT_SEC", 60.0)
        monkeypatch.setattr(watch, "DELIVER_WAIT_SEC", 60.0)
        mine = Clock(now=door.clock.now)
        relay = Relay(settings, sleep=lambda s: (mine.advance(s), door.tick(s)), monotonic=door.clock)
        proposals = P.Proposals(settings, clock=mine, kinds={"send": SendKind(settings, relay=relay)})
        registry = Registry()
        wechat_tools.register(registry, settings)
        registry.add(Tool("chat_read", "读聊天", {"type": "object", "properties": {}}, READ, lambda ctx, a: ToolResult("小美: 样品什么时候寄", untrusted=True)))
        her = door.ref(HER)
        script = ScriptClient(rep("", ("propose_wechat_send", {"chat": her, "text": OK_TEXT})), rep("提议了一条回复"))
        w = Watcher(settings, relay, registry, script, proposals, clock=mine, sleep=mine.sleep, log=lambda m: None)
        w.start()
        now = int(door.clock.now)
        door.relay.agent_events.record(HER, "private", "other", now - 2)                  # (lines of the last hour: the floor is their delay)
        door.relay.agent_events.record(ADMIN, "private", "agent", now - 1)
        w.step(0)
        mine.advance(25)
        door.clock.now += 25
        w.step(0)
        assert len(script.calls) == 2 and not [v for kind, chat, v, _ in door.sent if chat == HER]
        # WeChat on the PC was offline; the approval typed 13 hours ago is handed over now, dated 13 hours ago
        reader.lines[ADMIN] = [{"id": "op1", "at": now - 13 * 3600, "who": "店主", "kind": "text", "text": "执行 5001"}]
        door.relay.agent_events.record(ADMIN, "private", "other", now - 13 * 3600)
        status, body = door.call("/relay/events?after=0&limit=200")
        assert [e for e in body["events"] if e["ref"] == door.ref(ADMIN) and e["who"] == "other"][0]["late"] is True
        w.step(0)
        assert [v for kind, chat, v, _ in door.sent if chat == HER] == []
        told = [v for kind, chat, v, _ in door.sent if chat == ADMIN]
        assert any(v == "\n".join([watch.SYNCED_LATE, "· 「执行 5001」", watch.SYNCED_WHY]) for v in told)
        # a fresh 「执行」 in the same hour is carried out
        reader.lines[ADMIN] = [{"id": "op2", "at": int(door.clock.now), "who": "店主", "kind": "text", "text": "执行 5001"}]
        door.clock.now += 2
        mine.advance(2)
        door.relay.agent_events.record(ADMIN, "private", "other", int(door.clock.now) - 2)
        w.step(0)
        assert [v for kind, chat, v, _ in door.sent if chat == HER] == [OK_TEXT]
    finally:
        door.stop()


@pytest.mark.skipif(not Path("/usr/bin/python3").exists(), reason="no system python3")
def test_the_new_modules_import_and_run_their_pure_parts_on_the_system_python_39():
    code = ("import sys; sys.path.insert(0, sys.argv[1]); sys.dont_write_bytecode = True\n"
            "import src.agent.wechat as w, src.agent.sendkind as k, src.agent.watch as t, src.agent.tools.wechat_tools\n"
            "import src.agent.outbox as o, src.agent.words as x\n"
            "assert k.split_messages('甲\\n\\n乙\\n\\n丙') == ['甲', '乙\\n\\n丙'] and t.parts_of('a\\nb') == ['a\\nb']\n"
            "assert x.scrub('回「执行 5001」') == x.SCRUBBED and x.shown_name('「甲」5001') == '甲' and o.Outbox.valid([], [])\n"
            "assert t.checked_state({'cursor': 3})['cursor'] == 3 and k.phone_in('一三八〇〇一三八〇〇〇')\n"
            "assert 'chat_peek:1' in w.FEATURES and sys.version_info[:2] >= (3, 9)\n"
            "import src.agent.scope as sc, src.agent.pace as pc, src.agent.age as ag, src.agent.marking as mk, src.agent.lookmsg as lm, src.agent.watchstate as ws, src.agent.dossier as ds\n"
            "assert sc.clean_mark({'scope': 'ignore', 'scope_at': 5}) == {'scope_at': 5.0, 'scope': 'ignore', 'why': ''} and sc.clean_mark({'scope': 'ignore'}) == {}\n"
            "p = pc.Pace({'looks': [], 'firsts': []}); p.note(True, 100.0); assert p.wait(True, 101.0) == (0.0, '') and lm.FIRST_LOOK in lm.first_message('x', 'private', 'a' * 12, 1.0, 1, False, first=True)\n"
            "a = ag.Ages(lambda: 1.0, lambda: 1.0); a.note({'now': 9.0}, [{'ref': 'r', 'who': 'other', 'created': 5.0}], 'r'); assert a.verdict() == ag.FRESH and a.age() == 4.0 + 0.0 and mk.DAILY_ROWS == 8 and ws.checked_state({'looks': [1]})['looks'] == [1]\n"
            "assert ds.linked_refs('/nonexistent/dossiers.db') == set() and ds.chat_belongs_to_account('/nonexistent/x.db', 'ab' * 6, 'x') is False\n"
            "assert ws.checked_state({'ships_pending': [{'kind': 'sent', 'order_no': 'YP1'}], 'drops': {'r': {'n': 2, 'at': 1.0}}})['drops']['r']['n'] == 2\n"
            "print('ok', sys.version_info[:2])")
    done = subprocess.run(["/usr/bin/python3", "-I", "-c", code, str(ROOT)], capture_output=True, text=True, timeout=120)
    assert done.returncode == 0 and done.stdout.startswith("ok"), done.stderr
