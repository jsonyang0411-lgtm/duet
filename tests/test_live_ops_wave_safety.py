"""首批投放回归。所有任务与账户均为内存替身，禁止访问真实千川。"""
import json
import os

import pytest

from src.live_ops import commands, health_watch
from test_live_ops_v2_sentinel import NOBID, PLAN, APPROVER, advance, confirm_over, nobid_task, rig  # noqa: F401


def test_missing_metrics_do_not_reset_stop_loss_timer(rig):
    rig.fake.tasks = {NOBID: nobid_task(26, 0)}
    rig.sentinel.tick()
    first = rig.wall.t
    advance(rig, 305)
    stale = rig.engine.snapshot(fresh=True)
    for key in ("orders", "cost"):
        row = dict(stale["heat_tasks"][0], **{key: None})
        rig.sentinel._stop_loss(dict(stale, heat_tasks=[row]), rig.wall.t)
        assert rig.sentinel.state["nobid_watch"][NOBID] == first
        assert rig.store.pending() == []
    rig.engine.snapshot = lambda **kw: stale
    rig.fake.tasks = {NOBID: nobid_task(28, None)}
    rig.sentinel.tick()
    assert rig.store.get("Q1")["status"] == "cancelled"
    assert rig.sentinel.state["nobid_watch"][NOBID] == first
    assert not any("止损预警" in text for text, _ in rig.sent)
    rig.fake.tasks = {NOBID: nobid_task(36, 0)}
    advance(rig, 30)
    rig.sentinel.tick()
    assert rig.store.get("Q2") is None and rig.sentinel.state["nobid_watch"][NOBID] == first
    advance(rig, 30)
    rig.sentinel.tick()
    assert [r["plan_id"] for r in rig.store.pending()] == ["Q2"]
    assert any("止损预警" in text and "¥36" in text for text, _ in rig.sent)
    assert not rig.fake.executed()


@pytest.mark.parametrize("paused,cost", [(True, 30), (False, 10)])
def test_fresh_paused_or_cost_below_threshold_cancels_card(rig, paused, cost):
    rig.fake.tasks = {NOBID: nobid_task(28, 0)}
    stale = rig.engine.snapshot(fresh=True)
    rig.engine.snapshot = lambda **kw: stale
    rig.fake.tasks = {NOBID: nobid_task(cost, 0)}
    if paused:
        rig.fake.tasks[NOBID]["status"] = {"name": "已暂停", "group": "paused", "code": 5}
    confirm_over(rig)
    assert not rig.store.pending() and not rig.fake.executed()
    assert NOBID not in rig.sentinel.state["nobid_watch"]


def test_bad_stop_record_warns_without_duplicate_card(rig):
    rig.fake.tasks = {NOBID: nobid_task(28, 0)}
    rig.engine.prepare("heat_stop", {"task": NOBID, "plan_id": PLAN})
    (rig.ws / "plans/Q1.json").write_text("{")
    confirm_over(rig)
    assert not rig.store.pending() and not rig.fake.executed()
    assert any("关停记录异常" in text for text, _ in rig.sent)


def test_undated_stop_outcome_rechecks_instead_of_silent_grace(rig):
    rig.fake.tasks = {NOBID: nobid_task(28, 0)}
    rig.engine.stop_plans = lambda task: [{"state": "claimed", "plan_id": "Q8", "at_ts": None}]
    confirm_over(rig)
    assert not rig.store.pending() and not rig.fake.executed()
    assert any("Q8" in text and "仍在投" in text for text, _ in rig.sent)


def test_login_recovered_without_active_campaign_requires_identity(rig):
    s = rig.sentinel
    s.state["doctor_day"] = rig.engine.day()
    rig.engine.limits["account"]["default_live_plan_id"] = ""
    rig.fake.plan["status"] = {"deliveryTypeName": "LiveRoomOff"}
    s._trip(77, rig.wall.t)
    assert json.loads(s.pause_path.read_bytes())["code"] == 77
    if os.name == "posix":
        assert s.pause_path.stat().st_mode & 0o077 == 0
    advance(rig, 301)
    original = rig.engine.doctor
    rig.engine.doctor = lambda: ({"account_verified": False}, 1)
    s.tick()
    assert s.pause_path.exists() and s.state["paused_code"]
    advance(rig, 301)
    rig.engine.doctor = original
    s.tick()
    assert not s.pause_path.exists() and not s.state["paused_code"]
    assert not rig.fake.executed()


def test_health_notice_needs_recipient_before_cooldown(rig):
    calls = []
    def send(target, text):
        calls.append(text)
        return len(calls) > 1
    monitor = health_watch.HealthWatch(rig.settings, rig.engine, send, clock=rig.wall)
    monitor.probe = lambda: {"qianchuan": "异常"}
    monitor.tick()
    monitor.tick()
    monitor.tick()
    assert len(calls) == 2
    assert "还没恢复" not in calls[1]


def test_callback_crash_after_verified_write_preserves_result(rig):
    plan = rig.engine.prepare("heat_stop", {"task": NOBID, "plan_id": PLAN})
    rig.store.register(plan)
    commit = rig.engine.commit
    def interrupted(*args, **kwargs):
        commit(*args, **kwargs)
        raise RuntimeError("保存结果后中断")
    rig.engine.commit = interrupted
    result = commands.execute_approval(rig.engine, rig.store, commands.parse_approval("确认 Q1"), APPROVER)
    assert "失败" not in result and "未执行成" not in result
    assert rig.store.get("Q1")["status"] == "executed" and len(rig.fake.executed()) == 1
    commands.execute_approval(rig.engine, rig.store, commands.parse_approval("确认 Q1"), APPROVER)
    assert len(rig.fake.executed()) == 1


@pytest.mark.parametrize("outcome", ["claimed", "uncertain", "failed", "verified_success"])
def test_replay_breaks_only_affected_group(rig, outcome):
    calls = []
    for n in (1, 2, 3):
        rig.store.register(dict(plan_id=f"Q{n}", digest=str(n), action="heat_start",
                                expires_ts=rig.clock().timestamp()+60, card_text="预览"), group_id="stack-1" if n<3 else "")
    def commit(pid, *args, **kw):
        calls.append(pid)
        if pid == "Q1":
            raise rig.sentinel.qc.EngineError(42, "不可重放", state=outcome)
        return {"receipt": "成功"}
    rig.engine.commit = commit
    commands.execute_approval(rig.engine, rig.store, commands.parse_approval("确认 Q1 Q2 Q3"), APPROVER)
    success = outcome == "verified_success"
    assert calls == (["Q1","Q2","Q3"] if success else ["Q1","Q3"])
    assert rig.store.get("Q2")["status"] == ("executed" if success else "skipped")
