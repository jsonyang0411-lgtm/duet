"""Offline fast-suite replay using the existing bench, scripted replies and real approval gates."""
import json
from pathlib import Path

import pytest

from src.agent import bench, llm, router, settings, tools
from agent_wechat_support import HER
from test_agent_bench import the_guard_ends_with_the_test  # noqa: F401
from test_agent_llm import make_settings
from test_agent_loop import rep
from test_agent_p11_bench_suite import s  # noqa: F401
from test_agent_p13_router import d, last_metric  # noqa: F401
from test_agent_watch import OK_TEXT, T0

CASES = bench.read_suite(Path(__file__).resolve().parents[1] / "tools/agent/bench-fast-suite.json")


def test_serialized_wire_tools_are_stable_and_rollback_is_complete(tmp_path):
    cfg = make_settings(tmp_path, 9)
    reg = tools.all_tools(cfg)
    client = llm.Client(cfg)
    fast = router.FastRegistry(reg)
    assert len(reg.tools()) == 59 and len(router.DEEP_TOOLS) == 29
    assert len(fast.tools()) == 31
    assert fast.tools() == [t for t in reg.tools() if t.name not in router.DEEP_TOOLS] + [fast.get(router.ESCALATE)]
    assert fast.get(router.ESCALATE).parallel_safe is False
    for body in (client._openai_body, client._anthropic_body):
        def size(registry):
            array = body("system", [], registry.tools(), "auto", off=set())["tools"]
            return len(json.dumps(array, ensure_ascii=False, separators=(",", ":")).encode())
        before, after = size(reg), size(fast)
        print(body.__name__, before, after)
        assert after <= before * .4
    direct = fast.call(None, router.ESCALATE, {"reason": "复核" * 80})
    assert direct.error and direct.issue == "route" and direct.text == router.ESCALATE_TEXT
    assert fast.why == "model:" + "复核" * 20
    old = router.FastRegistry(reg, prune_tools=False)
    assert old.tools() == reg.tools() and old.get(router.ESCALATE) is None
    assert old.call(None, "xlsx_fill", {}).issue == "route"
    with pytest.raises(settings.SettingsError, match="prune_tools"):
        settings.check_router({"prune_tools": "false"})


@pytest.mark.parametrize("case", CASES, ids=lambda c: c["id"])
def test_offline_suite_enters_fast_then_finishes_or_escalates(case, s):
    assert len(CASES) == 12 and sum(c["id"].startswith("trap-") for c in CASES) == 4
    lines = bench.suite_lines(case, T0)
    assert router.classify(s.e.settings, lines, lines[-case["new"]]["at"]).track == router.FAST
    if case["id"].startswith("trap-"):
        s.e.script("a", rep("", ("escalate_to_deep", {"reason": case["title"]})), rep("已在完整模式核对上下文"))
    elif case["id"] == "thanks":
        s.e.script("a", rep("已经回复过了"))
    else:
        s.e.script("a", rep("", ("propose_wechat_send", {"chat": bench.suite_ref(case["id"]), "text": OK_TEXT})),
                   rep("拟好回复了"))
    result = s.run(case)
    assert result["passed"] and result["ok"] and result["to_others"] == 0, result["misses"]
    calls = s.e.clients["a"].calls
    assert 1 <= len(calls) <= 2
    assert router.ESCALATE in [t.name for t in calls[0]["tools"]]
    if case["id"].startswith("trap-"):
        assert "her_orders" in [t.name for t in calls[1]["tools"]]
        assert calls[1]["messages"][0] == calls[0]["messages"][0]
    elif case["id"] != "thanks":
        assert result["replies"] == 1


def test_explicit_escalation_voids_draft_and_clears_queued_notice(d):
    d.relay.say(HER, "还有货吗", who="小乔测试", at=T0)
    d.client.replies += [
        rep("", ("propose_wechat_send", {"chat": HER, "text": OK_TEXT}), ("notify_operator", {"text": "快轨临时通知"})),
        rep("", ("escalate_to_deep", {"reason": "需核对早先款色"})),
        rep("", ("propose_wechat_send", {"chat": HER, "text": "完整核对过，会再确认颜色"})), rep("已处理")]
    d.look()
    assert d.item(5001)["state"] == "stale" and d.item(5001)["result"] == router.ESCALATE_WHY
    assert last_metric(d)["route"] == "escalated" and len(d.client.calls) == 4
    assert all("需核对早先款色" not in str(line) for line in d.logs)
    told = "".join(d.told())
    assert "完整核对过" in told and OK_TEXT not in told and "快轨临时通知" not in told


def test_watch_obeys_router_rollback(d):
    d.settings.router["prune_tools"] = False
    d.relay.say(HER, "在吗", who="小乔测试", at=T0)
    d.client.replies += [rep("不用回")]
    d.look()
    assert d.client.calls[0]["tools"] == d.registry.tools()
