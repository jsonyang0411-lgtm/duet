"""LiveOps v2 审批口令：多卡提示列实际单号、审批码容错与边界（纯代码，离线，无 LLM、无千川）。"""

from __future__ import annotations

import pytest

from src.live_ops import commands


class _GapEngine:
    """假引擎：prepare 依次发给定的单号，模拟逐张 prepare 期间别路（哨兵 / 参谋）插进来一张。"""

    def __init__(self, ids):
        self.ids = list(ids)

    def prepare(self, action, params, source="fast"):
        plan_id = self.ids.pop(0)
        return {"plan_id": plan_id, "digest": "sha256:x", "action": action, "card_text": f"【待审批 {plan_id}】"}


def test_multi_card_hint_lists_actual_ids_not_a_range():
    res = commands.handle_fast_command(_GapEngine(["Q1", "Q3", "Q4"]), None, "叠投 100 1,1.5,2 短檐")
    assert "确认 Q1 Q3 Q4" in res.text and "Q1-Q4" not in res.text
    hint = next(line for line in res.text.splitlines() if "一起回" in line)
    quoted = hint.split("「")[1].split("」")[0]
    assert commands.parse_approval(quoted)["plan_ids"] == ["Q1", "Q3", "Q4"]   # 照提示回不会夹进 Q2


@pytest.mark.parametrize("text,verb,ids", [
    ("确认Q1", "确认", ["Q1"]),
    ("确认Q1-Q3", "确认", ["Q1", "Q2", "Q3"]),
    ("确认：Q1", "确认", ["Q1"]),
    ("确认:Q1", "确认", ["Q1"]),
    ("确认，Q1", "确认", ["Q1"]),
    ("确认 ：Q1", "确认", ["Q1"]),
    ("【确认 Q1】", "确认", ["Q1"]),
    ("「确认 Q1」", "确认", ["Q1"]),
    ("（确认 Q1）", "确认", ["Q1"]),
    ("[确认 Q1]", "确认", ["Q1"]),
    ("@机器人 确认 Q1", "确认", ["Q1"]),
    ("@机器人 确认 Q1", "确认", ["Q1"]),
    ("请确认 Q1", "确认", ["Q1"]),
    ("请确认Q1", "确认", ["Q1"]),
    ("@机器人 请确认：Q1-Q2。", "确认", ["Q1", "Q2"]),
    ("【拒绝Q2】", "拒绝", ["Q2"]),
    ("强关：Q3", "强关", ["Q3"]),
    ("确认q1", "确认", ["Q1"]),
    ("确认Ｑ１", "确认", ["Q1"]),
    ("确认 Q1 Q3 Q4", "确认", ["Q1", "Q3", "Q4"]),
    ("确认Q1 Q3", "确认", ["Q1", "Q3"]),
    ("确认 Q1", "确认", ["Q1"]),
])
def test_tolerant_approval_forms(text, verb, ids):
    parsed = commands.parse_approval(text)
    assert parsed is not None and "error" not in parsed, parsed
    assert parsed["verb"] == verb and parsed["plan_ids"] == ids


def test_q1_is_never_q10():
    assert commands.parse_approval("确认Q1")["plan_ids"] == ["Q1"]
    assert commands.parse_approval("确认Q10")["plan_ids"] == ["Q10"]
    assert commands.parse_approval("【确认 Q1】")["plan_ids"] == ["Q1"]


@pytest.mark.parametrize("text", [
    # (a) 不带 Q 单号的话
    "确认一下数据", "取消叠投那条", "执行吧", "确认一下", "请确认一下数据", "@机器人 取消叠投那条",
    "【确认一下】", "确认Q", "请帮我确认 Q1", "确认下 Q1",
    # (b) 裸的模糊词
    "同意", "好的", "ok", "OK", "行", "@机器人 好的", "同意 一下", "批准", "通过了", "通过率 Q1",
    # (c) 多行：不把后续行解释成单号
    "确认\nQ1", "确认 Q1\nQ2", "【确认\nQ1】",
])
def test_non_approvals_stay_none(text):
    assert commands.parse_approval(text) is None


@pytest.mark.parametrize("text,word", [
    ("确认Q1; 删除全部", "认不出单号"),
    ("确认Q6-Q1", "倒序"),
    ("【确认 Q1-Q21】", "最多处理 20"),
])
def test_tolerant_forms_keep_error_checks(text, word):
    assert word in commands.parse_approval(text)["error"]


def test_question_mark_help_matches_after_nfkc():
    for text in ("?", "？"):
        res = commands.handle_fast_command(None, None, text)
        assert res is not None and res.text == commands.HELP_TEXT


@pytest.mark.parametrize("text,ids", [
    ("同意 Q1", ["Q1"]), ("同意Q1", ["Q1"]), ("批准 Q2", ["Q2"]), ("通过Q1-Q3", ["Q1", "Q2", "Q3"]),
    ("@机器人 同意 Q1", ["Q1"]), ("【批准：Q1 Q3】", ["Q1", "Q3"]),
])
def test_spoken_approval_verbs_with_a_number_mean_confirm(text, ids):
    parsed = commands.parse_approval(text)
    assert parsed and parsed.get("verb") == "确认" and parsed.get("plan_ids") == ids and not parsed.get("force_close")
