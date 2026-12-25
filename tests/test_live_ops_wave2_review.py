"""追投创建跨零点复核。两天的数据均为离线替身，不连接平台。"""
from datetime import timedelta, timezone

import pytest

from test_live_ops_recovery import PLAN, approve, fast, replay, rig, task


def _midnight(rig, result=None):
    rig.clock.at = rig.clock.at.replace(hour=23, minute=59, second=59)
    replay(rig, result)
    rig.clock.at += timedelta(seconds=3)


def _by_day(rig, change):
    dates = []

    def run(argv):
        result = rig.fake(argv)
        if argv[3] == "heat-tasks" and "--date" in argv and "--status" in argv:
            date = argv[argv.index("--date") + 1]
            assert argv[argv.index("--status") + 1] == "all-including-deleted"
            dates.append(date)
            change(date, result.data)
        return result

    rig.engine.runner = run
    return dates


@pytest.mark.parametrize("presence", ["both", "first", "second"])
def test_midnight_recovery_checks_both_beijing_days_and_counts_once(rig, presence):
    _midnight(rig)
    task(rig, "Q89")

    def change(day, data):
        if (day.endswith("08") and presence == "second") or (day.endswith("09") and presence == "first"):
            data["rows"].pop()
        elif day.endswith("09"):
            data["rows"][-1]["metrics"]["stat_cost_for_roi2_assist"]["value"] = 15

    dates = _by_day(rig, change)
    assert "8000001" in fast(rig, "复核 Q89").text
    assert "未重复" in approve(rig, "执行 Q89")
    assert dates == ["2026-12-08", "2026-12-09"]
    assert len(rig.fake.executed()) == 2
    assert rig.engine.ledger()["verified_yuan"] == 250


@pytest.mark.parametrize("issue", ["gap", "day", "plan", "conflict", "time", "name", "different_id"])
def test_second_day_must_be_complete_and_consistent_before_confirming(rig, issue):
    _midnight(rig)
    task(rig, "Q89")

    def change(day, data):
        if not day.endswith("09"):
            return
        if issue == "gap":
            data["readToEnd"] = False
        elif issue == "day":
            data["day"] = "2026-12-08"
        elif issue == "plan":
            data["planId"] = "999999"
        else:
            data["rows"][-1].update({"conflict": {"budgetYuan": 151}, "time": {"createTime": int(rig.clock().timestamp()) - 1},
                                     "name": {"name": "另一条"}, "different_id": {"id": "8000002"}}[issue])

    _by_day(rig, change)
    assert "待复核" in fast(rig, "复核 Q89").text
    assert rig.engine.ledger()["uncertain_yuan"] == 150
    assert len(rig.fake.executed()) == 2


@pytest.mark.parametrize("skew,budget,ok", [(-2, 150.0000000001, True), (-3, 150, False),
                                           (2, 150, True), (3, 150, False), (0, 150.01, False)])
def test_recovery_allows_only_small_clock_and_float_error(rig, skew, budget, ok):
    replay(rig)
    task(rig, "Q89", createTime=int(rig.clock().timestamp()) + skew, durationHours=2.0000000001, budgetYuan=budget)
    reply = fast(rig, "复核 Q89").text
    assert ("已核实创建" in reply) is ok
    assert len(rig.fake.executed()) == 2


def test_midnight_utc_ledger_uses_beijing_day_without_unbounded_search(rig):
    rig.clock.at = rig.clock.at.replace(hour=0, minute=0, second=1)
    replay(rig)
    entry = rig.engine.ledger_latest()["Q89"]
    entry["claimed_at"] = entry["at"] = rig.clock.at.astimezone(timezone.utc).isoformat()
    rig.engine._append(rig.engine.ledger_path, entry)
    task(rig, "Q89", createTime=int(rig.clock().timestamp()) - 2)
    rig.clock.at += timedelta(days=3)
    dates = _by_day(rig, lambda day, data: None)
    assert "已核实创建" in fast(rig, "复核 Q89").text
    assert dates == ["2026-12-07", "2026-12-08"]
    assert len(rig.fake.executed()) == 2


@pytest.mark.parametrize("issue", ["late", "gap"])
def test_reapproved_midnight_card_cannot_ignore_late_creation_or_missing_page(rig, issue):
    _midnight(rig, {"platformWrites": 0, "plan": {"id": PLAN, "scene": "uni"}})
    assert "Q90" in fast(rig, "重新审批 Q89").text

    def change(day, data):
        if day.endswith("08"):
            if issue == "gap":
                data["complete"] = False
            else:
                data["rows"].pop()

    if issue == "late":
        task(rig, "Q89")
    _by_day(rig, change)
    approve(rig, "确认 Q90")
    assert len(rig.fake.executed()) == 2
    if issue == "late":
        assert rig.store.get("Q89")["status"] == "executed"


def test_reapproval_baseline_call_itself_crosses_midnight(rig):
    rig.clock.at = rig.clock.at.replace(hour=23, minute=59, second=59)
    replay(rig, {"platformWrites": 0, "plan": {"id": PLAN, "scene": "uni"}})
    assert "Q90" in fast(rig, "重新审批 Q89").text

    def change(day, data):
        if day.endswith("08") and "8000001" not in rig.fake.tasks:
            rig.clock.at += timedelta(seconds=3)
            task(rig, "Q89")
        elif day.endswith("08"):
            data["rows"].pop()

    dates = _by_day(rig, change)
    approve(rig, "确认 Q90")
    assert dates[-2:] == ["2026-12-08", "2026-12-09"]
    assert rig.store.get("Q89")["status"] == "executed"
    assert len(rig.fake.executed()) == 2


def test_receipt_conflict_cannot_be_promoted_by_matching_name(rig):
    replay(rig, {"overall": "FAILED", "platformWrites": 0, "stop": {"writeSent": True}})
    task(rig, "Q89")
    assert "待复核" in fast(rig, "复核 Q89").text
    assert rig.engine.ledger()["uncertain_yuan"] == 150
