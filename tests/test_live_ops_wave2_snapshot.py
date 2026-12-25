"""同一轮采集的多计划明细只能按归属复用，实时与审批复核必须直查。"""
from datetime import timedelta

import pytest

from src.live_ops.recap_data import sample
from test_live_ops_engine import (PLAN, LIMITS, NOBID, _task, _write_dashboard, clock, fake, make_engine, qc)


def history(i=0):
    t = _task(str(8000000 + i), "custom", 0, 0, 100)
    t.update(status={"group": "paused", "name": "已暂停"},
             materials=[{"kind": "video", "materialId": "12349", "invalid": True},
                        {"kind": "video", "materialId": "12348", "invalid": False}])
    t["metrics"]["total_pay_order_gmv_include_coupon_for_roi2_assist"] = 0
    return t


def combined(clock, count=1):
    stamp = (clock() - timedelta(seconds=22)).isoformat()
    day = stamp[:10]
    meta = dict(day=day, updatedAt=stamp, complete=True, scene="uni", bid="custom",
                planId=PLAN, roomId="111", awemeId="222", sections={})
    main = dict(id=PLAN, scene="uni", bid="custom", smartBidType=0, status="delivery-ok",
                name="第二个计划", aweme={"id": "222"}, room={"id": "111"},
                stats={"overall": {"costYuan": 18, "payOrderCount": 2}})
    data = {"main": dict(主计划=main, aavid=LIMITS["account"]["expect_aavid"],
                         shopId=LIMITS["account"]["expect_shop_id"],
                         window=dict(start=day, end=day), complete=True, readAt=stamp)}
    for key in ("tasks", "boost", "videos", "heating", "search"):
        rows = [history(i) for i in range(count)] if key == "tasks" else []
        part = dict(rows=rows, returned=len(rows), total=len(rows), complete=True, readAt=stamp, day=day)
        if key != "heating":
            part["planId"] = PLAN
        if key == "videos":
            part.update(all_status=True, window=dict(startDate=day, endDate=day))
        if key == "tasks":
            part.update(filters={"status": {"code": 30}}, materialsComplete=True)
        data[key] = part
        meta["sections"]["heat" if key == "tasks" else key] = dict(readAt=stamp, status="ok" if rows else "empty")
    other = "1823456788"
    top = dict(meta, planId=other)
    return dict(meta=top, recaps={PLAN: data, other: {"main": {}}},
                planSnapshots={PLAN: {"meta": meta}, other: {"meta": top}})


def test_secondary_all_531_rows_and_approval_isolation(tmp_path, fake, clock):
    path = tmp_path / "live.json"
    raw = combined(clock, 531)
    _write_dashboard(path, raw, mtime=clock().timestamp())
    e = make_engine(tmp_path, fake, clock, dashboard_snapshot_path=path)
    view = e.snapshot(plan_id=PLAN)
    assert not fake.calls and view["complete"] and view["cache_source"] == "dashboard"
    assert view["snapshot_at"] == raw["meta"]["updatedAt"]
    assert len(view["heat_tasks"]) == 531
    assert {t["task_id"] for t in view["heat_tasks"]} == {str(8000000+i) for i in range(531)}
    assert all(t["video_ids"] == ["12348"] and t["video_id"] == "12348"
               and t["material_ids"] == ["12348"] for t in view["heat_tasks"])
    assert e.video_snapshot(plan_id=PLAN)["from_cache"] and not fake.calls
    e.snapshot(plan_id=PLAN, fresh=True)
    assert any(a[3] == "heat-tasks" and a[a.index("--date")+1] == clock().date().isoformat() for a in fake.calls)
    fake.calls.clear()
    e.prepare("plan_roi", {"to": 16.6})
    assert any(a[3] == "uni-live-campaigns" for a in fake.calls) and all("--execute" not in a for a in fake.calls)


@pytest.mark.parametrize("fault", ["account", "shop", "no_identity", "moved", "anchor", "day", "stale", "future",
                                   "missing_page", "incomplete", "filtered", "bad", "error", "module", "empty",
                                   "order", "wrong_scene", "video_scope", "wrong_time"])
def test_invalid_detail_goes_live(tmp_path, fake, clock, fault):
    raw = combined(clock)
    view = raw["planSnapshots"][PLAN]["meta"]
    data = raw["recaps"][PLAN]
    part = data["tasks"]
    if fault == "account": data["main"]["aavid"] = "99"
    if fault == "shop": data["main"]["shopId"] = "98"
    if fault == "no_identity": del data["main"]["aavid"]
    if fault == "moved": part["planId"] = "123456"
    if fault == "anchor": view["awemeId"] = "999"
    if fault == "day": part["day"] = "2020-12-25"
    if fault in ("stale", "future"):
        part["readAt"] = view["sections"]["heat"]["readAt"] = (clock() + timedelta(seconds=500 if fault == "future" else -500)).isoformat()
    if fault == "missing_page": part["total"] += 1
    if fault == "incomplete": part["complete"] = False
    if fault == "filtered": part["filterIds"] = ["12345"]
    if fault == "bad": part["rows"] = None
    if fault == "error": raw["meta"]["error"] = "采集失败"
    if fault == "module": part["moduleErrors"] = ["素材"]
    if fault == "empty": view["sections"]["heat"]["status"] = "empty"
    if fault == "order": view["sections"]["heat"]["status"] = "error"
    if fault == "wrong_scene": view["scene"] = "overall"
    if fault == "video_scope": data["videos"]["all_status"] = False
    if fault == "wrong_time": raw["meta"]["updatedAt"] = clock().isoformat()
    path = tmp_path / "live.json"
    _write_dashboard(path, raw, mtime=clock().timestamp())
    e = make_engine(tmp_path, fake, clock, dashboard_snapshot_path=path)
    assert not e.snapshot(plan_id=PLAN)["from_cache"] and fake.calls


@pytest.mark.parametrize("gap", ["none", "missing", "spent", "invalid", "unknown", "deleted", "no_flag", "no_id"])
def test_invalid_historical_materials_are_not_charged_to_current_video(clock, gap):
    t = history()
    if gap == "missing": t["materialsComplete"] = False
    if gap == "spent": t["metrics"]["stat_cost_for_roi2_assist"] = 30
    if gap == "invalid": t["materials"][1]["invalid"] = True
    if gap == "unknown": t["metrics"]["total_pay_order_count_for_roi2_assist"] = None
    if gap == "deleted": t["materials"] = []
    if gap == "no_flag": del t["materials"][1]["invalid"]
    if gap == "no_id": t["materials"][1]["materialId"] = "0"
    answer = {"rows": [t], "complete": True}
    row, = qc.Engine._listing(answer, "heat-tasks", [], True, report=True)
    expected = ["12348"] if gap == "none" else []
    assert row["video_ids"] == expected
    entry, = sample("tasks", answer, clock(), "回放")["rows"]
    assert entry["materials"] == expected
    strict, = qc.Engine._listing(answer, "heat-tasks", [], True)
    assert strict["materials_complete"] is False and strict["video_ids"] == []


def test_single_video_pay_roi_does_not_use_net_roi():
    part = dict(materialId="123456", roi=2, cost=5, gmv=25, netGmv=10)
    row, = qc._merge_dashboard_videos([part], [])
    assert row["pay_roi"] == 5 and row["net_roi"] == 2


def test_video_list_matches_current_non_ai_scope_and_single_plan_needs_identity(tmp_path, fake, clock):
    raw = combined(clock)
    meta = raw["planSnapshots"][PLAN]["meta"]
    raw.update(meta=meta, planSnapshots={PLAN: {"meta": meta}}, recaps={PLAN: raw["recaps"][PLAN]})
    meta["sections"]["videos"]["status"] = "ok"
    part = raw["recaps"][PLAN]["videos"]
    part["rows"] = [dict(materialId=str(40000+i), status={"code": str(status)}, videoType={"code": kind})
                    for i, (status, kind) in enumerate(((1, 2), (2, 2), (3, 2), (1, 4), (1, 10)))]
    part["returned"] = part["total"] = 5
    path = tmp_path / "live.json"
    _write_dashboard(path, raw, mtime=clock().timestamp())
    e = make_engine(tmp_path, fake, clock, dashboard_snapshot_path=path)
    assert [v["material_id"] for v in e.videos(plan_id=PLAN)] == ["40000"] and not fake.calls
    del raw["recaps"][PLAN]["main"]["shopId"], raw["recaps"][PLAN]["main"]["aavid"]
    _write_dashboard(path, raw, mtime=clock().timestamp())
    assert e.video_snapshot(plan_id=PLAN)["from_cache"] is False and fake.calls


def test_targeted_read_crossing_midnight_is_never_an_execution_baseline(tmp_path, fake, clock):
    def runner(args):
        reply = fake(args)
        clock.at += timedelta(days=1)
        return reply

    e = make_engine(tmp_path, fake, clock)
    e.runner = runner
    with pytest.raises(qc.EngineError, match="定向复核跨越日期"):
        e._heat_targets(PLAN, [NOBID], "uni")
    assert len(fake.calls) == 1 and "--execute" not in fake.calls[0]
