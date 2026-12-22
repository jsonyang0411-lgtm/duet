"""校验四视图、出价切换和查询异常时的快照完整性。"""
import pytest

from test_live_ops_engine import (
    NOBID, PLAN, _real_qianchuan_dashboard_payload, _write_dashboard, clock, engine, fake, qc, refused,
)


def put_dashboard(path, stamp, orders=3):
    payload = _real_qianchuan_dashboard_payload(stamp.isoformat())
    payload["meta"].update(day=stamp.date().isoformat(), scene="uni", complete=True)
    payload["overviewRows"][0]["ord"] = orders
    _write_dashboard(path, payload, mtime=stamp.timestamp())
    return payload


@pytest.mark.parametrize("fault", ["missing_view", "partial", "duplicate_view", "stats_missing"])
def test_incomplete_plan_views_prevent_snapshot_and_preview(engine, fake, fault):
    parts = [{"scene": scene, "bid": bid, "complete": True, "rows": []} for scene, bid in
             [("uni", "custom"), ("uni", "nobid"), ("overall", "custom"), ("overall", "nobid")]]
    parts[0]["rows"].append(fake.plan)
    if fault == "missing_view":
        parts.pop()
    elif fault == "duplicate_view":
        parts[2] = parts[1]
    elif fault == "partial":
        parts[0].update(returned=1, total=2)
    else:
        parts[0]["statsMapMissing"] = True
    engine.runner = lambda argv: qc.DyResult(0, {"listings": parts, "complete": True})
    with pytest.raises(qc.EngineError, match="大计划列表不完整"):
        engine.snapshot()
    with pytest.raises(qc.EngineError, match="大计划列表不完整"):
        engine.prepare("heat_stop", {"task": NOBID})
    assert not engine.cache_path.exists()


def test_four_views_switch_and_nobid_has_no_control_tasks(engine, fake):
    engine.limits["account"]["default_live_plan_id"] = ""
    parts = [{"scene": scene, "bid": bid, "complete": True, "rows": []}
             for scene in ("uni", "overall") for bid in ("custom", "nobid")]
    custom = dict(fake.plan, id="12121212", scene="overall", smartBidType=0, status="paused")
    nobid = dict(fake.plan, scene="overall", smartBidType=7, roi2Goal=12.98)
    parts[2]["rows"] = [custom]
    parts[3]["rows"] = [nobid]

    def read(args):
        if args[3] == "uni-live-campaigns":
            return qc.DyResult(0, {"complete": True, "listings": parts})
        return fake(args)

    engine.runner = read
    snap = engine.snapshot(fresh=True)
    assert snap["plan"]["mode"] == "nobid" and snap["plan"]["roi_goal"] is None
    assert snap["complete"] and "不适用" in snap["summary_text"]
    assert {args[3] for args in fake.calls} == {"plan-live-videos", "heating-list"}
    custom["status"], nobid["status"] = "delivery-ok", "paused"
    assert engine.live_plan(fresh=True)["id"] == custom["id"]
    custom["status"] = "paused"
    refused(qc.EXIT_USAGE, engine.live_plan, fresh=True)
    assert engine.live_plan(PLAN, fresh=True)["id"] == PLAN


@pytest.mark.parametrize("fault", [{"error": "采集失败"}, {"sections": {"videos": {"status": "error"}}}])
def test_stale_data_cannot_be_reused_for_live_queries(tmp_path, clock, fault):
    path = tmp_path / "latest.json"
    data = put_dashboard(path, clock())
    data["meta"].update(fault)
    _write_dashboard(path, data, mtime=clock().timestamp())
    assert qc._load_dashboard_snapshot(path, now_ts=clock().timestamp()) is None
