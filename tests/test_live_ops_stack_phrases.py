"""口语档位和异额叠投的离线回放，微信、模型、千川均由测试替身提供。"""

import json

import pytest

from src.live_ops import commands, trace
from test_live_ops_v2_adoption import approve, rig
from test_live_ops_v2_approval import _GapEngine
from test_live_ops_v2_watch import _Reply


@pytest.mark.parametrize("text", [
    "150-1.5  200-2 250-2.5\n补3条",
    "补三条，150-1.5、200-2、250-2.5",
    "再补3条放量 150 - 1.5 200 - 2 250 - 2.5",
    "乘方 叠投 １５０－１．５，２００－２，２５０－２．５",
    "150元—1.5小时/200元-2小时/250元–2.5h",
])
def test_spoken_pairs_preserve_order(text):
    assert commands.parse_stack_pairs(text) == [(150, 1.5), (200, 2), (250, 2.5)]
    assert commands.parse_approval(text) is None


@pytest.mark.parametrize("text", [
    "1.2,2,2.5\n1.5、2/2.5，时长", "3条放量，小预算，短时长，叠投出来",
    "150-1.5 200-2\n补3条", "150-1.5 200-2 250-2.5\n改第二条", "150-1.5 200-2 确认 Q1",
    "2026-12-07 11:50:15", "150-1.5 200-2.2", "150-1.5 补2条 200-2",
    "150-1.5,200-2,250-", "150-1.5 200-2 250-2.5 先别投", "150-1.5",
])
def test_no_guessing_from_missing_or_conflicting_numbers(text):
    assert commands.parse_stack_pairs(text) == []


@pytest.mark.parametrize("body", ["150-1.5 200-2 250-2.5", "150-1.5、200-2，250-2.5"])
def test_mixed_stack_one_group_and_only_explicit_approval_writes(rig, body):
    rig.fake.plan.update(scene="overall", adlabScene=1)
    result = commands.handle_fast_command(rig.engine, rig.store, f"乘方 叠投 {body} 短檐")
    assert len(result.plans) == 3 and not rig.fake.executed()
    assert {r["group_id"] for r in rig.store.pending()} == {"stack-Q1"}
    assert "乘方·大计划" in result.text and "合计 ¥600" in result.text and "每条预算" not in result.text
    assert "回复「确认 Q1-Q3」" in result.text
    assert sum(argv[3] == "plan-live-videos" for argv in rig.fake.calls) == 1
    for i, (amount, hours) in enumerate(((150, 1.5), (200, 2), (250, 2.5)), 1):
        argv = result.plans[i - 1]["dy_argv_preview"]
        assert argv[argv.index("--budget") + 1] == str(amount)
        assert argv[argv.index("--duration") + 1] == str(hours)
        assert f"Q{i}｜时长 {hours}h｜预算 ¥{amount}｜" in result.text
    with trace.bind(rig.ws) as tid:
        approve(rig, "确认 Q1-Q3")
    rows = [json.loads(line) for line in (rig.ws / "logs" / trace.LOG_NAME).read_text(encoding="utf-8").splitlines()]
    for stage in ("decision", "commit"):
        spans = [r for r in rows if r["trace_id"] == tid and r["stage"] == stage]
        assert [r["plan_id"] for r in spans] == ["Q1", "Q2", "Q3"]
        if stage == "commit":
            assert all(r["status"] == "verified_success" for r in spans)
    assert len(rig.fake.executed()) == 3 and rig.engine.session_added() == 600
    approve(rig, "确认 Q1-Q3")
    assert len(rig.fake.executed()) == 3


def test_mixed_stack_keeps_cents_when_another_card_has_intervened():
    result = commands.handle_fast_command(_GapEngine(["Q1", "Q3"]), None, "叠投 150.01-1.5 200.09-2 短檐")
    assert "合计 ¥350.10" in result.text and "确认 Q1 Q3" in result.text and "Q1-Q3" not in result.text


@pytest.mark.parametrize("budget,hours", [
    ([100, 150], [1]), ([100, 99], [1, 2]), ([100, 300.01], [1, 2]), ([100, 150.001], [1, 2]),
    ([150, 200], [1.2, 2]), ([150, 200], [1, 24.5]), ([150, True], [1, 2]),
    ([100, float("nan")], [1, 2]), ([100, 200], [1, False]),
])
def test_stack_checks_all_values_before_any_preview(rig, budget, hours):
    with pytest.raises(ValueError):
        commands.stack_plans(rig.engine, rig.store, budget, hours, "画面")
    assert not rig.store.pending() and not rig.fake.calls


def test_whole_stack_must_fit_remaining_budget(rig):
    rig.engine.limits["budgets"]["session_added_budget_cap_yuan"] = 599
    with pytest.raises(ValueError, match="本场累计"):
        commands.handle_fast_command(rig.engine, rig.store, "叠投 150-1.5 200-2 250-2.5 画面")
    assert not rig.store.pending() and not rig.fake.calls


def test_no_last_pair_as_video_keyword_when_target_is_missing(rig):
    for text in ("叠投 150-1.5 200-2 250-2.5", "叠投 150-1.5 200-2 补2条", "叠投 150-1.5 200-2 250",
                 "叠投 150-1.5 200-2 250-2.5、300-3"):
        assert commands.handle_fast_command(rig.engine, rig.store, text) is None
    assert not rig.store.pending() and not rig.fake.calls


def test_advisor_preserves_distinct_budgets_in_one_proposal(rig):
    rig.client.replies.extend([
        _Reply("", [("live_prepare_stack", {"budget": [150, 200, 250], "durations": [1.5, 2, 2.5],
                                            "video": "短檐"})]),
        _Reply("三条已出卡"),
    ])
    reply = rig.advisor.ask("150-1.5 200-2 250-2.5\n补3条")
    assert "合计 ¥600" in reply and "确认 Q1-Q3" in reply
    advice = rig.store.list_advice()
    assert len(advice) == 1 and advice[0]["plan_ids"] == ["Q1", "Q2", "Q3"]
    assert "合计 ¥600" in advice[0]["summary"] and not rig.fake.executed()


def test_advisor_must_not_replace_requested_budgets_with_one_amount(rig):
    rig.client.replies.extend([
        _Reply("", [("live_prepare_stack", {"budget": 150, "durations": [1.5, 2, 2.5], "video": "短檐"})]),
        _Reply("请核实"),
    ])
    rig.advisor.ask("150-1.5 200-2 250-2.5\n补3条")
    assert not rig.store.pending() and not rig.fake.executed()
    last_tool_result = rig.client.calls[-1]["messages"][-1]["content"][0]
    assert last_tool_result["error"] and "不一致" in last_tool_result["text"]
