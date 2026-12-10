"""P1.5 regressions: card management, handcard attachments, operator files, blank summaries and relay keepalive.
Every chat, file and platform value is invented; the fake relay is a local HTTP server.
"""

import json
import threading
import time

import pytest

from agent_wechat_support import ADMIN, GROUP, HER, OTHER, PNG
from test_agent_loop import ScriptClient, rep
from test_agent_watch import C, Door

from src.agent.base import LOCAL, Tool, ToolResult


@pytest.fixture
def d(tmp_path, monkeypatch):
    door = Door(tmp_path, monkeypatch)
    yield door
    door.stop()


def test_card_list_clear_old_and_clear_all_run_without_the_model(d):
    d.propose(OTHER, text="旧卡标题", session="old")
    d.clock.advance(3600)
    d.propose(HER, text="新卡标题", session="new")

    d.operator_says("待办")
    listing = d.told()[-1]
    assert "#5002" in listing and "小美测试" in listing and "#5001" in listing and "路人测试" in listing
    assert "回「执行 5002」" in listing and d.client.calls == []

    d.operator_says("清旧卡")
    assert d.item(5001)["state"] == "cancelled" and d.item(5002)["state"] == "proposed"
    assert "#5001" in d.told()[-1] and "#5002" in d.told()[-1] and "还剩" in d.told()[-1]

    d.operator_says("清全部卡")
    assert d.item(5002)["state"] == "cancelled" and "已清全部卡 1 张" in d.told()[-1]
    d.operator_says("看卡")
    assert d.told()[-1] == "当前没有待确认的卡。" and d.client.calls == []


def test_one_fresh_card_is_not_blocked_by_an_old_card_for_bare_approval(d):
    d.propose(OTHER, text="几小时前的旧卡", session="old")
    d.clock.advance(3600)
    d.propose(HER, text="刚列的新卡", session="new")
    d.operator_says("建")
    assert d.relay.sends_to(HER) == ["刚列的新卡"]
    assert d.item(5002)["state"] == "done" and d.item(5001)["state"] == "proposed"
    assert d.client.calls == []


def test_multi_card_bare_reply_names_each_card_title_and_age(d):
    d.propose(OTHER, text="第一张卡标题", session="one")
    d.propose(GROUP, text="第二张卡标题", session="two")
    d.operator_says("确认")
    answer = d.told()[-1]
    assert "#5001" in answer and "路人测试" in answer and "#5002" in answer and "小美合作测试群" in answer
    assert "刚刚" in answer and "清旧卡" in answer
    assert d.relay.sends_to(OTHER) == [] and d.relay.sends_to(GROUP) == [] and d.client.calls == []


def test_handcard_png_rides_with_an_operator_reply_and_a_background_notice(d):
    path = d.settings.workspace / "outbox" / "手卡-演示" / "01.png"
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_bytes(PNG)
    d.registry.add(Tool("handcard_make", "做手卡", {"type": "object", "properties": {}}, LOCAL,
                        lambda ctx, a: ToolResult("手卡已生成", images=[path])))

    d.client.replies += [rep("", ("handcard_make", {})), rep("手卡图已经做好")]
    d.operator_says("做手卡")
    assert len(d.relay.went) == 1 and d.relay.went[0][0] == ADMIN and d.relay.went[0][2] == ["01.png"]

    d.relay.went.clear()
    d.client.replies += [rep("", ("handcard_make", {}), ("notify_operator", {"text": "手卡初版请过目"})),
                         rep("已通知店主")]
    d.look(GROUP, wait=50)
    assert len(d.relay.went) == 1 and d.relay.went[0][2] == ["01.png"]


def test_operator_pptx_file_uses_file_route_keeps_extension_and_names_reader(d):
    line = d.relay.say(ADMIN, "演示.pptx", who="店主", at=int(d.clock()), kind="file")
    d.relay.files[(ADMIN, line["id"])] = (b"invented pptx bytes", "演示.pptx", "application/vnd.openxmlformats")
    d.client.replies += [rep("文件收到了")]
    d.relay.event(ADMIN, "other")
    d.step()

    saved = list((d.settings.workspace / "文件").glob("店主-*-演示.pptx"))
    assert len(saved) == 1 and saved[0].read_bytes() == b"invented pptx bytes"
    assert ("GET", "/relay/chat/file") in d.relay.log and ("GET", "/relay/chat/image") not in d.relay.log
    assert "pptx_read" in json.dumps(d.client.calls[0]["messages"], ensure_ascii=False)


def test_operator_file_name_is_safe_for_windows(d):
    line = d.relay.say(ADMIN, "ignored", who="店主", at=int(d.clock()), kind="file")
    d.relay.files[(ADMIN, line["id"])] = (b"invented pptx", " ..<演>:示?*.pptx ", "application/vnd.openxmlformats")
    path, _, version = d.w._fetch(line)
    assert version == "file" and path.parent == d.settings.workspace / "文件" and path.suffix == ".pptx"
    assert path.read_bytes() == b"invented pptx" and "演" in path.name
    assert not set(path.name) & set('<>:"/\\|?*') and not path.name.endswith((" ", "."))


def test_an_absent_operator_file_gets_a_clear_open_in_wechat_instruction(d):
    d.operator_says("未下载.xlsx", kind="file")
    assert d.told()[-1] == "请先在电脑微信里点开这个文件，再发给我一次"
    assert d.client.calls == [] and ("GET", "/relay/chat/file") in d.relay.log


def test_a_card_summary_that_scrubs_to_nothing_is_not_an_empty_bubble(d):
    d.propose(OTHER, text="旧卡", session="old")
    d.client.replies += [rep("", ("propose_wechat_send", {"chat": HER, "text": "新回复"})), rep("回「执行 5001」")]
    d.look()
    assert len(d.told()) == 1 and d.told()[0].startswith(C + "确认卡 #5002")


class SlowClient(ScriptClient):
    def __init__(self, *replies):
        super().__init__(*replies)
        self.started = threading.Event()
        self.release = threading.Event()

    def chat(self, system, messages, tools, tool_choice="auto"):
        reply = super().chat(system, messages, tools, tool_choice)
        self.started.set()
        self.release.wait(3)
        return reply


def test_slow_turn_heartbeat_does_not_consume_events_and_short_turn_does_not_beat(d):
    d.settings.config.setdefault("agent", {})["heartbeat_sec"] = 0.02
    d.client = SlowClient(rep("不用做什么"))
    d.w.client = d.client
    d.relay.event(GROUP, "other", at=int(d.clock()))
    d.step()
    cursor = d.w.state["cursor"]
    before = sum(path == "/relay/events" for method, path in d.relay.log if method == "GET")
    thread = threading.Thread(target=lambda: d.step(50))
    thread.start()
    assert d.client.started.wait(1)
    d.relay.event(OTHER, "other", at=int(d.clock()))
    deadline = time.monotonic() + 2
    try:
        while time.monotonic() < deadline:
            beats = sum(path == "/relay/events" for method, path in d.relay.log if method == "GET") - before
            if beats:
                break
            time.sleep(0.01)
        assert beats >= 1
        assert d.w.state["cursor"] == cursor and OTHER not in d.w.state["pending"]
    finally:
        d.client.release.set()
        thread.join(3)
    assert not thread.is_alive() and d.w.state["cursor"] == cursor

    d.step()                                                       # the ordinary poll still sees the unconsumed event
    assert d.w.state["cursor"] > cursor and OTHER in d.w.state["pending"]
    before = sum(path == "/relay/events" for method, path in d.relay.log if method == "GET")
    with d.w._keepalive():
        pass
    assert sum(path == "/relay/events" for method, path in d.relay.log if method == "GET") == before
