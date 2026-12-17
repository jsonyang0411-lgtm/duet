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
        card = (f"【待审批 {plan_id}｜新建素材追投】\n对象：大计划 1823456789 → 视频 7400000001\n"
                f"参数：放量｜总预算 ¥{params['budget']:g}｜时长 {params['duration']:g}h｜名称 叠投-短檐\n"
                f"回复「确认 {plan_id}」执行，回复「拒绝 {plan_id}」取消（5分钟有效，语音无效）")
        return {"plan_id": plan_id, "live_plan_id": "1823456789", "scene": "uni", "videos": ["7400000001"],
                "digest": "sha256:x", "action": action, "card_text": card}


def test_multi_card_hint_lists_actual_ids_not_a_range():
    res = commands.handle_fast_command(_GapEngine(["Q1", "Q3", "Q4"]), None, "叠投 100 1,1.5,2 短檐")
    hint = res.text.splitlines()[-1]
    assert "确认 Q1 Q3 Q4" in hint and "Q1-Q4" not in res.text
    quoted = hint.split("「")[1].split("」")[0]
    assert commands.parse_approval(quoted)["plan_ids"] == ["Q1", "Q3", "Q4"]   # 照提示回不会夹进 Q2


def test_multi_card_hint_uses_a_range_when_ids_are_consecutive():
    res = commands.handle_fast_command(_GapEngine(["Q55", "Q56", "Q57"]), None, "叠投 100 1,1.5,2 短檐")
    hint = res.text.splitlines()[-1]
    assert hint == "回复「确认 Q55-Q57」全部执行，也可单张确认；5 分钟有效"
    assert commands.parse_approval("确认 Q55-Q57")["plan_ids"] == ["Q55", "Q56", "Q57"]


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


# ---- 审计 P1-1：口语参数不抢话，交给参谋 ---------------------------------------------------------------------------------

class _NeverEngine:
    """参数还没解析通就不该碰引擎：一调就炸。"""

    def prepare(self, action, params, source="fast"):
        raise AssertionError(f"不该出单：{action} {params}")

    def inspect_task_for_rebuild(self, ref):
        raise AssertionError(f"不该重建：{ref}")

    def day(self):
        return "2026-12-15"


@pytest.mark.parametrize("text", [
    "关 这条", "暂停 那个", "开启 刚才那条", "放量 100元 1.5小时 短檐", "叠投 100 3条 短檐", "改ROI 到2",
    "控本 短檐 ROI 4", "放量 看起来 不太 行", "起量 两百 2", "加预算 这条 100", "改预算 #2 多一点", "重建 那条",
    "采用率 怎么样",
])
def test_colloquial_arguments_go_to_the_advisor(text):
    assert commands.handle_fast_command(_NeverEngine(), object(), text) is None


@pytest.mark.parametrize("text,word", [("放量 0 1 短檐", "大于 0"), ("叠投 100 1,1.5,2,2.5,3,3.5,4 短檐", "1–6")])
def test_parseable_but_out_of_range_still_says_why(text, word):
    with pytest.raises(ValueError, match=word):
        commands.handle_fast_command(_NeverEngine(), None, text)


# ---- 审计 P1-7(a)：退出码 42 按账本 state 区分 -----------------------------------------------------------------------

class _ReplayError(Exception):
    def __init__(self, state):
        super().__init__(f"Q1 已执行过（{state}），不重放")
        self.code, self.extra = 42, {"plan_id": "Q1", "state": state, "receipt": ""}


class _ReplayEngine:
    def __init__(self, state):
        self.state = state

    def commit(self, plan_id, digest, approver, force_close=False):
        raise _ReplayError(self.state)


class _OneRowStore:
    def __init__(self):
        self.row = {"plan_id": "Q1", "status": "pending", "group_id": "", "action": "heat_start", "digest": "sha256:x"}
        self.marks = []

    def get(self, plan_id):
        return dict(self.row) if plan_id == "Q1" else None

    def mark(self, plan_id, status, result=None):
        self.marks.append((plan_id, status))
        self.row["status"] = status


@pytest.mark.parametrize("state,status,word", [
    ("verified_success", "executed", "此前已执行过"),
    ("uncertain", "uncertain", "结果不确定"),
    ("claimed", "uncertain", "结果不确定"),
    ("failed", "failed", "没写出去"),
])
def test_replayed_plan_reports_its_ledger_state(state, status, word):
    store = _OneRowStore()
    reply = commands.execute_approval(_ReplayEngine(state), store, commands.parse_approval("确认 Q1"), "approver")
    assert word in reply and store.marks == [("Q1", status)]
    if state != "verified_success":
        assert "此前已执行过" not in reply


def test_an_uncertain_plan_is_not_confirmed_again():
    store = _OneRowStore()
    store.row["status"] = "uncertain"
    reply = commands.execute_approval(_ReplayEngine("uncertain"), store, commands.parse_approval("确认 Q1"), "approver")
    assert "千川" in reply and "uncertain" not in reply and store.marks == []
