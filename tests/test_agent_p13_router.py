"""P13: the fast and deep tracks of a look at a chat (``src/agent/router.py`` and the door, ``watch.py``).

* ``classify`` reads only the new lines: a greeting, a size, the stock, the commission, the 货盘, a waybill go fast; pictures,
  files, links, prices, returns, a long or many-line burst, a first look, a look by hand, anything it is unsure of go deep;
  its reason is a code word, never a word of the chat;
* a fast look asks with ``fast_thinking`` (and ``fast_model``), at most ``fast_max_steps`` times;
* reaching for a deep tool or running out of steps escalates it: what it proposed is void (never shown), and a fresh deep
  session looks again; ``metrics.jsonl`` says ``fast`` / ``deep`` / ``escalated``;
* the router off: the looks are as before P13.

The door is the one of tests/test_agent_watch.py.  All names and words are invented."""

import re
import types
from pathlib import Path

import pytest

from src.agent import metrics, router
from src.agent import settings as S
from src.agent.base import LOCAL, READ, Ctx, Registry, Tool, ToolResult
from src.agent.llm import Reply
from src.agent.loop import Session

from agent_wechat_support import ADMIN, HER
from test_agent_llm import make_settings
from test_agent_loop import ScriptClient, rep
from test_agent_watch import OK_TEXT, T0, Door

ROOT = Path(__file__).resolve().parents[1]


def conf(**router_section):
    return types.SimpleNamespace(router={**S.ROUTER_DEFAULTS, **router_section})


def said(text, at=T0, who="小美测试", kind="text", **more):
    return {"id": "m1", "at": at, "who": who, "kind": kind, "text": text, "has_image": kind == "image", **more}


# ── the classification ──

@pytest.mark.parametrize("text, why", [
    ("在吗", "greeting"), ("好的谢谢～", "greeting"), ("收到👌", "greeting"), ("早上好呀", "greeting"),
    ("这款什么尺码", "size"), ("头围58能戴吗", "size"), ("是什么材质的", "material"), ("黑色还有货吗", "stock"),
    ("佣金多少", "commission"), ("有货盘吗", "palette"), ("单号发一下", "shipping"), ("寄了吗", "shipping"),
    ("老师好的，辛苦啦", "greeting")])
def test_a_short_standard_question_goes_fast(text, why):
    assert router.classify(conf(), [said(text)], T0) == router.Route(router.FAST, why)


@pytest.mark.parametrize("lines, why", [
    ([said("能便宜点吗")], "deep_word"), ([said("帮我填一下这个表格")], "deep_word"), ([said("手卡做好了吗")], "deep_word"),
    ([said("样品收到了要退样")], "deep_word"), ([said("看下 https://v.douyin.com/abc/")], "link"),
    ([said("", kind="image")], "media"), ([said("文件", kind="file")], "media"), ([said("你好", has_image=True)], "media"),
    ([said("你好" * 30)], "long"), ([said("在吗")] * 4, "many"), ([said("可以")], "unsure"), ([said("嗯，那我考虑一下吧")], "unsure"),
    ([said("在吗", at=T0 - 60)], "empty"), ([said("在吗", who="me")], "empty"), ([said("在吗", who="agent")], "empty"),
    ([said("系统消息", kind="system")], "empty"), ([], "empty"), ([said("   ")], "empty")])
def test_anything_else_goes_deep_with_a_code_word(lines, why):
    route = router.classify(conf(), lines, T0)
    assert route == router.Route(router.DEEP, why)


def test_a_first_look_a_look_by_hand_a_resumed_one_and_the_router_off_go_deep():
    lines = [said("在吗")]
    assert router.classify(conf(), lines, T0, first=True).why == "first"
    assert router.classify(conf(), lines, T0, manual=True).why == "manual"
    assert router.classify(conf(), lines, T0, resume=True).why == "resume"
    assert router.classify(conf(enabled=False), lines, T0) == router.Route(router.DEEP, "off")


def test_the_shops_own_words_move_a_line_either_way_and_a_longer_limit_lets_more_through():
    assert router.classify(conf(fast_words=["发个货盘"]), [said("老师发个货盘看看")], T0).track == router.FAST
    assert router.classify(conf(deep_words=["尺码表"]), [said("尺码表有吗")], T0) == router.Route(router.DEEP, "deep_word")
    long_size = "请问一下这一款帽子的尺码是多少呀，我的头围有点大，大概五十九左右，戴着会不会紧，麻烦老师看看"
    assert router.classify(conf(), [said(long_size)], T0).why == "long"
    assert router.classify(conf(fast_max_chars=80), [said(long_size)], T0) == router.Route(router.FAST, "size")


def test_the_reason_never_carries_a_word_of_the_chat():
    words = {why for _, why in [("", r.why) for r in (router.classify(conf(), [said(t)], T0) for t in
                                                       ("在吗", "能便宜点吗", "可以", "尺码", "https://x.invalid"))]}
    assert words <= {"greeting", "deep_word", "unsure", "size", "link"}


@pytest.mark.parametrize("section, words", [
    ({"enabled": 1}, "enabled"), ({"fast_thinking": "max"}, "fast_thinking"), ({"fast_max_steps": 1}, "fast_max_steps"),
    ({"fast_max_steps": 30}, "fast_max_steps"), ({"fast_max_chars": 2}, "fast_max_chars"), ({"fast_model": "a b"}, "fast_model"),
    ({"fast_words": "货盘"}, "fast_words"), ({"deep_words": ["x" * 30]}, "deep_words"), ({"slow": True}, "不认识")])
def test_a_router_section_written_wrong_says_what_to_change(section, words):
    with pytest.raises(S.SettingsError) as e:
        S.check_router(section)
    assert words in str(e.value)
    assert S.router_of(types.SimpleNamespace(router=section)) == S.ROUTER_DEFAULTS     # (on an object: as not written)


def test_the_deep_tools_are_real_tool_names():
    source = "\n".join(p.read_text(encoding="utf-8") for p in (ROOT / "src" / "agent" / "tools").glob("*.py"))
    for name in router.DEEP_TOOLS:
        assert f'"{name}"' in source, name
    assert "propose_wechat_send" not in router.DEEP_TOOLS and "notify_operator" not in router.DEEP_TOOLS


# ── the fast client, the fast registry ──

class Variants:
    def __init__(self, provider):
        self.provider, self.asked = dict(provider), []

    def variant(self, thinking):
        self.asked.append(thinking)
        other = Variants({**self.provider, "thinking": thinking})
        other.asked = self.asked
        return other


def test_the_fast_client_asks_with_low_thinking_and_with_its_own_model_when_one_is_named():
    base = Variants({"model": "main-model", "thinking": "default"})
    fast = router.fast_client(base, conf())
    assert base.asked == ["low"] and fast.provider == {"model": "main-model", "thinking": "low"}
    other = router.fast_client(base, conf(fast_thinking="off", fast_model="small-model"))
    assert other.provider == {"model": "small-model", "thinking": "off"} and base.provider["model"] == "main-model"
    plain = ScriptClient()
    assert router.fast_client(plain, conf(fast_model="small-model")) is plain           # (a client without those: as it is)


def test_a_benchs_timed_client_gives_a_fast_look_its_variant_or_itself_and_writes_both_into_one_list():
    from src.agent import bench
    timed = bench.TimedClient(Variants({"model": "main-model", "thinking": "default"}))
    fast = router.fast_client(timed, conf())
    assert isinstance(fast, bench.TimedClient) and fast is not timed and fast.calls is timed.calls
    assert fast.provider == {"model": "main-model", "thinking": "low"}
    plain = bench.TimedClient(ScriptClient())
    assert router.fast_client(plain, conf()) is plain                                     # (a test's client: no variants)


def test_a_deep_tool_escalates_and_the_fast_client_then_ends_the_conversation_without_a_request():
    ran = []
    registry = Registry()
    registry.add(Tool("chat_read", "读", {"type": "object", "properties": {}}, READ, lambda ctx, a: ran.append("read") or ToolResult("x")))
    registry.add(Tool("xlsx_fill", "填", {"type": "object", "properties": {}}, LOCAL, lambda ctx, a: ran.append("fill") or ToolResult("y")))
    fast = router.FastRegistry(registry)
    ctx = Ctx(settings=None, session="s", workspace=Path("."))
    assert fast.call(ctx, "chat_read", {}).text == "x" and fast.escalated is False
    got = fast.call(ctx, "xlsx_fill", {})
    assert got.error and got.text == router.ESCALATE_TEXT and ran == ["read"] and fast.why == "tool:xlsx_fill"
    assert [t.name for t in fast.tools()] == ["chat_read", "escalate_to_deep"] and fast.get("chat_read") is registry.get("chat_read")
    inner = ScriptClient(rep("unused"))
    client = router.FastClient(inner, fast)
    reply = client.chat("system", [], [], tool_choice="none")
    assert isinstance(reply, Reply) and reply.text == "" and reply.tool_calls == [] and inner.calls == []
    calm = router.FastClient(ScriptClient(rep("在的")), router.FastRegistry(registry))
    assert calm.chat("system", [], []).text == "在的"


def test_a_session_has_its_own_step_cap_and_running_out_escalates(tmp_path):
    settings = make_settings(tmp_path, 9)
    S.prepare(settings)
    registry = Registry()
    registry.add(Tool("chat_read", "读", {"type": "object", "properties": {}}, READ, lambda ctx, a: ToolResult("x")))
    client = ScriptClient(rep("", ("chat_read", {})), rep("做到这里"))
    session = Session(settings, router.FastRegistry(registry), client, say=lambda *_: None, max_steps=2)
    assert settings.max_steps == 40 and session.max_steps == 2
    session.turn("看看", operator=False)
    assert session.capped and client.calls[1]["tool_choice"] == "none" and router.escalation(session) == "capped"
    assert router.escalation(types.SimpleNamespace(registry=registry, capped=False)) == ""


# ── the door ──

@pytest.fixture
def d(tmp_path, monkeypatch):
    door = Door(tmp_path, monkeypatch)
    yield door
    door.relay.stop()


def routed(d):
    return [line for line in d.logs if "处理（" in str(line) and "看聊天" in str(line)]


def last_metric(d):
    rows = metrics.read(d.settings)
    return rows[-1] if rows else {}


def test_a_greeting_closes_on_the_fast_track_with_low_thinking_and_in_few_steps(d):
    asked = []
    d.client.variant = lambda thinking: asked.append(thinking) or d.client
    d.relay.say(HER, "在吗", who="小美测试", at=T0)
    d.client.replies += [rep("在的，不用回卡")]
    d.look()
    assert asked == ["low"] and len(d.client.calls) == 1
    assert any("走快速处理（greeting）" in str(line) for line in routed(d))
    assert last_metric(d)["route"] == "fast"


def test_a_picture_goes_deep_with_the_whole_step_allowance(d):
    d.relay.say(HER, "", who="小美测试", at=T0, kind="image")
    d.client.replies += [rep("看了图")]
    d.look()
    assert any("走完整处理（media）" in str(line) for line in routed(d))
    assert last_metric(d)["route"] == "deep"


def test_a_deep_tool_escalates_the_fast_look_whose_proposal_is_void_and_never_shown(d):
    d.relay.say(HER, "黑色还有货吗", who="小美测试", at=T0)
    d.client.replies += [rep("", ("propose_wechat_send", {"chat": HER, "text": OK_TEXT})),
                         rep("", ("compare_sheet", {})),
                         rep("", ("propose_wechat_send", {"chat": HER, "text": "黑色有货，完整看过了"})),
                         rep("好了")]
    d.look()
    assert len(d.client.calls) == 4                                                    # (no request after the escalation)
    assert d.client.calls[2]["messages"][0] == d.client.calls[0]["messages"][0]        # (the deep look starts from the same note)
    assert d.item(5001)["state"] == "stale" and d.item(5001)["result"] == router.ESCALATE_WHY
    told = "\n".join(d.told())
    assert "黑色有货，完整看过了" in told and OK_TEXT not in told
    assert any("快速处理转完整处理（tool:compare_sheet）：作废 1 项" in str(line) for line in d.logs)
    row = last_metric(d)
    assert row["route"] == "escalated" and row["steps"] >= 4


def test_running_out_of_fast_steps_escalates_too(d):
    d.settings.router = {**d.settings.router, "fast_max_steps": 2}
    d.relay.say(HER, "佣金多少", who="小美测试", at=T0)
    d.client.replies += [rep("", ("chat_read", {"target": HER})), rep("还没看完"), rep("完整看完了")]
    d.look()
    assert len(d.client.calls) == 3 and d.client.calls[1]["tool_choice"] == "none"
    assert any("快速处理转完整处理（capped）" in str(line) for line in d.logs)
    assert last_metric(d)["route"] == "escalated"


def test_the_router_off_leaves_the_looks_as_before(d):
    d.settings.router = {**d.settings.router, "enabled": False}
    d.relay.say(HER, "在吗", who="小美测试", at=T0)
    d.client.replies += [rep("看过了")]
    d.look()
    assert routed(d) == [] and last_metric(d)["route"] == ""
    assert not any(re.search("分轨", str(line)) for line in d.logs)


def test_an_operator_line_is_never_routed(d):
    d.client.replies += [rep("好的")]
    d.operator_says("在吗")
    assert routed(d) == [] and ADMIN
