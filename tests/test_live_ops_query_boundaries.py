"""用可控时间、临时看板和假平台复现查询及关停的边界条件。"""
import json
import os
import shutil
import subprocess
from datetime import timedelta
from pathlib import Path

import pytest

from src.live_ops.recap import task_history
from src.live_ops.recap_data import sample
from test_live_ops_engine import (
    CUSTOM, NOBID, PLAN, _real_qianchuan_dashboard_payload, _task, _write_dashboard,
    approve, clock, engine, fake, make_engine, qc, refused,
)


@pytest.mark.parametrize("block", ["new_orders", "paused", "expired"])
def test_second_stop_is_rechecked_after_first_succeeds(engine, fake, clock, block):
    third = "90123458"
    fake.tasks[third] = _task(third, "nobid", 15, 0, 100)
    card = engine.prepare("heat_stop", {"task": [NOBID, CUSTOM, third]})
    if block == "expired":
        clock.at += timedelta(seconds=290)
    writes = []

    def runner(args):
        if "--execute" not in args:
            return fake(args)
        tid = args[args.index("--task") + 1]
        assert args[args.index("--expect-scene") + 1] == "uni"
        assert args[args.index("--expect-status") + 1] == "0"
        assert args[args.index("--max-read-age-sec") + 1] == "15"
        expected = int(args[args.index("--expect-orders") + 1])
        if tid == NOBID:
            assert expected == 0
            writes.append(tid)
            clock.at += timedelta(seconds=20)
            if block == "paused":
                engine.pause_path.write_text(json.dumps({"code": 77, "until": clock().timestamp() + 60}))
            fake.new_order(CUSTOM, 4)
        else:
            assert tid == CUSTOM and block == "new_orders" and expected == 3
            assert fake.tasks[tid]["metrics"]["total_pay_order_count_for_roi2_assist"]["value"] > expected
            fake.execute_answer = 1, {"overall": "FAILED", "platformWrites": 0,
                                      "guard": {"target_id": tid, "abort_reason": "new_orders"}}
        return fake(args)

    engine.runner = runner
    code = qc.EXIT_LOGIN_EXPIRED if block == "paused" else qc.EXIT_ERROR_OR_UNCERTAIN
    error = refused(code, approve, engine, card)
    results = error.extra["results"]
    assert writes == [NOBID] and results[0]["ended_verified"]
    assert len(results) == 2 and results[1]["abort_reason"] == block and results[1]["platform_writes"] == 0
    text = error.extra["receipt"]
    assert f"已核实 1/3（{NOBID}）" in text and f"任务 {CUSTOM}" in text and f"后续任务未执行（{third}）" in text
    assert engine.ledger_rows()[-1]["results"] == results and error.extra["write_started"]
    if block == "new_orders":
        refused(qc.EXIT_ALREADY_COMMITTED, approve, engine, card)
        assert len(fake.executed()) == 2


def test_guard_rejection_before_first_write(engine, fake):
    card = engine.prepare("heat_stop", {"task": NOBID})
    fake.execute_answer = 1, {"overall": "FAILED", "platformWrites": 0,
                              "guard": {"target_id": NOBID, "abort_reason": "read_too_slow"}}
    error = refused(qc.EXIT_ERROR_OR_UNCERTAIN, approve, engine, card)
    assert error.extra["state"] == "failed" and not error.extra["write_started"]
    assert "读取超时" in error.message and "后续任务" not in error.message


def test_expiry_while_reading_does_not_claim_card(engine, fake, clock):
    card = engine.prepare("heat_stop", {"task": NOBID})
    clock.at += timedelta(seconds=299)

    def delayed(_):
        clock.at += timedelta(seconds=2)

    fake.on_read = delayed
    assert "已过期" in refused(qc.EXIT_USAGE, approve, engine, card).message
    assert not fake.executed() and not engine.ledger_rows()


def test_same_turn_sharing_and_refresh_of_default_and_explicit_scene(engine, fake):
    with engine.preview_turn():
        engine.video_snapshot()
        engine.video_snapshot()
        assert [args[3] for args in fake.calls] == ["uni-live-campaigns", "plan-live-videos"]
        fake.plan["roiGoal"] = 17
        assert engine.live_plan(scene="uni", fresh=True)["roi"] == 17
        assert engine.live_plan()["roi"] == 17
        engine.video_snapshot(fresh=True)
        engine.video_snapshot()
        assert sum(a[3] == "plan-live-videos" for a in fake.calls) == 2
    engine.video_snapshot()
    assert sum(a[3] == "plan-live-videos" for a in fake.calls) == 3


def put_dashboard(path, stamp, orders=3):
    payload = _real_qianchuan_dashboard_payload(stamp.isoformat())
    payload["meta"].update(day=stamp.date().isoformat(), scene="uni", complete=True)
    payload["overviewRows"][0]["ord"] = orders
    _write_dashboard(path, payload, mtime=stamp.timestamp())
    return payload


@pytest.mark.parametrize("delivery,expected", [
    ("系统暂停", "系统暂停"), ("全域投放已暂停", "全域投放已暂停"),
    ("账户预算不足", "账户预算不足"), ("审核中", "审核中"),
    ("关联直播间未开播", qc.OFF_STATUS), ("未知", "未知"), (None, ""),
    ("投放中", qc.LIVE_STATUS), ("DeliveryOk", qc.LIVE_STATUS),
])
def test_living_room_does_not_imply_plan_delivery(tmp_path, fake, clock, delivery, expected):
    path = tmp_path / "live.json"
    payload = put_dashboard(path, clock(), orders=0)
    payload["meta"].update(planId=PLAN, roomStatus="Living", deliveryStatus=delivery)
    payload["overviewRows"][0]["cost"] = 0
    _write_dashboard(path, payload, mtime=clock().timestamp())
    engine = make_engine(tmp_path, fake, clock, dashboard_snapshot_path=path)
    snap = engine.snapshot(plan_id=PLAN)
    assert not fake.calls and snap["cache_source"] == "dashboard"
    assert snap["scope"]["room_status"] == "Living" and snap["plan"]["id"] == PLAN
    assert snap["plan"]["status"] == expected
    if delivery:
        assert snap["plan"]["status_text"] == delivery


@pytest.mark.parametrize("has_material", [True, False])
def test_collector_to_live_ops(tmp_path, fake, clock, has_material):
    """直接回放本仓库采集器的产物，确保机器人能识别乘方、原始时间及缺失素材。"""
    node = shutil.which("node")
    if not node:
        pytest.skip("回放看板采集器需要 Node.js")
    collector = Path(__file__).resolve().parents[1] / "qc-dashboard" / "collector.mjs"
    read_at = clock() - timedelta(seconds=30)
    plan = {"id": PLAN, "status": {"deliveryTypeName": "DeliveryOk", "delivery": "投放中"},
            "stats": {"overall": {"costYuan": 80, "payOrderCount": 5},
                      "basic": {"costYuan": 60, "payOrderCount": 3}}}
    task = _task(NOBID, "nobid", 20, 2, 100)
    task.update(status={"group": "running"}, materials=[{"kind": "video", "materialId": "12345"}] if has_material else [])
    parts = [{"scene": scene, "bid": bid, "complete": True, "returned": 0, "rows": []}
             for scene in ("uni", "overall") for bid in ("custom", "nobid")]
    parts[2].update(rows=[plan], returned=1)
    plan.update(smartBidType=0)
    day = read_at.date().isoformat()
    account = make_engine(tmp_path, fake, clock).limits["account"]
    raw = {"uni": {"window": dict.fromkeys(("start", "end"), day), "listings": parts,
                   "aavid": account["expect_aavid"], "shopId": account["expect_shop_id"]},
           "heat": {"rows": [task], "filters": {"status": {"code": 30}}, "materialsComplete": has_material},
           "videos": {"all_status": True, "window": dict.fromkeys(("startDate", "endDate"), day)},
           "search": {}, "boost": {}, "heating": {}}
    for name in ("heat", "videos", "search", "boost", "heating"):
        part = raw[name]
        part.setdefault("rows", [])
        part.update(returned=len(part["rows"]), day=day)
        if name != "heating":
            part.update(planId=PLAN)
    for name, section in raw.items():
        section.update(readAt=read_at.isoformat(), complete=True)
        (tmp_path / f"{name}.json").write_text(json.dumps(section), encoding="utf-8")
    out = tmp_path / "dashboard"
    subprocess.run([node, str(collector), "--from-dir", str(tmp_path)], check=True, timeout=15,
                   env=dict(os.environ, DASHBOARD_DATA_DIR=str(out), REMOTE_INGEST_URL="", INGEST_TOKEN="", QC_PLAN_ID=""))
    path = out / "live.json"
    os.utime(path, (clock().timestamp(), clock().timestamp()))
    engine = make_engine(tmp_path, fake, clock, dashboard_snapshot_path=path)
    snap = engine.snapshot()
    assert not fake.calls and snap["cache_source"] == "dashboard"
    assert snap["snapshot_at"] == read_at.isoformat() and snap["plan"]["scene"] == "overall"
    assert snap["plan"]["overall_orders"] == 5
    row, = snap["heat_tasks"]
    assert (row["task_id"], row["orders"], row["cost"]) == (NOBID, 2, 20)
    assert row["group"] == ("叠投" if has_material else "放量·素材未知")
    assert snap["complete"] is has_material and engine.dashboard_cache_path.exists() is has_material
    assert not engine.cache_path.exists()


@pytest.mark.parametrize("updated", [True, False])
def test_dashboard_preserves_sample_age_and_checks_source(tmp_path, fake, clock, updated):
    path = tmp_path / "latest.json"
    e = make_engine(tmp_path, fake, clock, dashboard_snapshot_path=path)
    old = clock() - timedelta(seconds=149)
    put_dashboard(path, old)
    first = e.snapshot()
    assert first["snapshot_at"] == old.isoformat() and first["plan"]["overall_orders"] == 3
    assert e.video_snapshot()["snapshot_at"] == first["snapshot_at"] and not fake.calls
    clock.at += timedelta(seconds=19)
    if updated:
        put_dashboard(path, clock(), 10)
    second = e.snapshot()
    assert second["plan"]["overall_orders"] == (10 if updated else 112)
    assert second["snapshot_at"] == clock().isoformat()
    assert len(fake.calls) == (0 if updated else 6)


@pytest.mark.parametrize("hour", [0, 6])
def test_dashboard_does_not_cross_date_or_session_boundary(tmp_path, fake, clock, hour):
    path = tmp_path / "latest.json"
    clock.at = clock().replace(hour=hour, minute=0, second=15)
    put_dashboard(path, clock() - timedelta(seconds=30))
    e = make_engine(tmp_path, fake, clock, dashboard_snapshot_path=path)
    assert not e.snapshot()["from_cache"] and len(fake.calls) == 6


def test_older_dashboard_cannot_replace_fresh_read_and_deltas_respect_room(tmp_path, fake, clock):
    path = tmp_path / "latest.json"
    e = make_engine(tmp_path, fake, clock, dashboard_snapshot_path=path)
    fake.plan["room"] = {"id": "123456"}
    first = e.snapshot(fresh=True)
    clock.at += timedelta(seconds=25)
    put_dashboard(path, clock() - timedelta(seconds=90))
    second = e.snapshot()
    assert not second["from_cache"] and second["deltas"]["overall_orders_delta"] == 0
    assert first["plan"]["overall_orders"] == second["plan"]["overall_orders"] == 112
    fake.plan["room"]["id"] = "123457"
    clock.at += timedelta(seconds=1)
    assert not e.snapshot(fresh=True)["deltas"]["prev_snapshot_at"]
    clock.at += timedelta(seconds=1)
    put_dashboard(path, clock(), 115)
    assert e.snapshot()["plan"]["overall_orders"] == 115


def test_unavailable_metrics_never_become_zero_in_totals_or_rankings(engine):
    for item in ({"known": False}, {"valueStr": "—"}, {"controlType": 2}):
        assert qc._number(dict(item, value=0)) is None
    assert engine._sum_rows([{"orders": 3}, {"orders": None}])["orders"] is None
    row = {"materialId": "11111", "cost": 50, "clk": 2, "show": 30, "ord": 1, "gmv": 75, "netGmv": 65}
    merged = qc._merge_dashboard_videos([row], [dict(row, clk=None, ord=None, netGmv=None)])
    assert merged[0]["orders"] is merged[0]["net_roi"] is merged[0]["clicks"] is None
    assert merged[0]["cost"] == 100


def test_unknown_material_group_on_dashboard_and_png(tmp_path, fake, clock):
    path = tmp_path / "latest.json"
    data = put_dashboard(path, clock())
    row = data["chase"]["dieTou"]["running"].pop()
    row.update(materialsComplete=False, name="画面直投", materialIds=["123456"])
    data["chase"]["unknown"] = {"running": [row], "ended": []}
    _write_dashboard(path, data, mtime=clock().timestamp())
    e = make_engine(tmp_path, fake, clock, dashboard_snapshot_path=path)
    snap = e.snapshot(png="auto")
    assert not fake.calls and Path(snap["png_path"]).is_file()
    assert not snap["complete"] and not e.cache_path.exists()
    assert snap["heat_groups"]["放量·素材未知"]["cost"] == row["cost"]
    assert not snap["heat_groups"]["叠投"]["running"]
    assert not snap["heat_groups"]["放量·画面"]["running"]


@pytest.mark.parametrize("materials", [
    [], [{"kind": "video"}], [{"kind": "room"}, {"kind": "video", "materialId": "12345"}],
    [{"kind": "video", "materialId": "12345", "invalid": True}],
])
def test_material_gaps_prevent_rebuild_and_do_not_reuse_prior_attribution(engine, fake, clock, materials):
    task = fake.tasks[NOBID]
    task.update(durationHours=1, name="放量直投", materials=materials, createTimeText=clock().isoformat())
    snap = engine.snapshot()
    assert not snap["complete"] and not engine.cache_path.exists()
    assert snap["heat_groups"]["放量·素材未知"]["cost"] == 26.4
    refused(qc.EXIT_USAGE, engine.inspect_task_for_rebuild, NOBID)
    before = dict(task, materials=[{"kind": "video", "materialId": "12345"}])
    frames = [sample("tasks", {"rows": [before]}, clock(), "之前"),
              sample("tasks", {"rows": [dict(task, materialsComplete=False)]}, clock(), "此刻")]
    task_history(frames)
    row = frames[-1]["rows"][0]
    assert not row["material_known"] and row["channel"] == "未归类" and not row["materials"]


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


@pytest.mark.parametrize("tag", ["day", "plan", "scene", "missing_stats"])
def test_optional_list_scope_mismatch_cannot_replace_snapshot(engine, fake, tag):
    def runner(args):
        reply = fake(args)
        if args[3] == "boost-tasks":
            reply.data.update({"day": {"day": "2001-01-01"}, "plan": {"planId": "111111"},
                               "scene": {"plan": {"scene": "overall"}},
                               "missing_stats": {"statsMapMissing": True}}[tag])
        return reply

    engine.runner = runner
    snap = engine.snapshot()
    assert not snap["complete"] and "一键起量" in snap["summary_text"]
    assert "boost-tasks" in snap["problems"][0]
    assert not engine.cache_path.exists()


def test_account_mismatch_takes_priority_over_noncritical_failure(engine, fake):
    def runner(args):
        if args[3] in ("heat-tasks", "boost-tasks"):
            return qc.DyResult(79 if args[3] == "boost-tasks" else 1, None, "blocked")
        return fake(args)

    engine.runner = runner
    refused(qc.EXIT_ACCOUNT_MISMATCH, engine.snapshot)
    assert not fake.executed() and not engine.cache_path.exists()


def test_unknown_orders_disable_alert_and_preserve_good_cache(engine, fake):
    assert engine.snapshot()["complete"]
    baseline = engine.cache_path.read_bytes()
    fake.tasks[NOBID]["metrics"]["total_pay_order_count_for_roi2_assist"]["known"] = False
    snap = engine.snapshot(fresh=True)
    assert not snap["complete"] and not snap["alerts"]
    assert engine.cache_path.read_bytes() == baseline


@pytest.mark.parametrize("problem", ["partial", "stale", "wrong_day"])
def test_new_file_time_cannot_hide_incomplete_or_old_data(tmp_path, fake, clock, problem):
    path = tmp_path / "latest.json"
    if problem == "wrong_day":
        payload = put_dashboard(path, clock())
        payload["meta"]["day"] = "2001-01-01"
    else:
        payload = {"plan": fake.plan, "heat_tasks": [], "complete": problem != "partial",
                   "snapshot_at": (clock() - timedelta(seconds=200 if problem == "stale" else 0)).isoformat()}
    _write_dashboard(path, payload, mtime=clock().timestamp())
    e = make_engine(tmp_path, fake, clock, dashboard_snapshot_path=path)
    assert not e.snapshot()["from_cache"] and len(fake.calls) == 6


def test_dashboard_heating_rows_reach_live_snapshot(tmp_path, fake, clock):
    path = tmp_path / "latest.json"
    data = put_dashboard(path, clock())
    data["plans"] = {"heating": [{"id": "987654", "name": "加热", "status": {"group": "running"},
                                  "budgetYuan": 100, "cost": 30, "show": 120, "click": 4}]}
    _write_dashboard(path, data, mtime=clock().timestamp())
    e = make_engine(tmp_path, fake, clock, dashboard_snapshot_path=path)
    row, = e.snapshot()["heating_plans"]
    assert not fake.calls and row["id"] == "987654" and row["cost"] == 30 and row["clicks"] == 4


def test_failed_sections_are_not_reported_as_empty(engine, fake, monkeypatch):
    from src.live_ops.context import prefetch_body

    def runner(args):
        if args[3] in ("boost-tasks", "search-boost-tasks", "plan-live-videos"):
            return qc.DyResult(1, None, "blocked")
        return fake(args)

    engine.runner = runner
    snap = engine.snapshot()
    assert snap["boost_tasks"] is snap["boost_summary"]["count"] is snap["boost_summary"]["running"] is None
    assert snap["search_boost_tasks"] is snap["heat_groups"]["搜索"]["running"] is snap["videos"] is None
    snap["heating_plans"] = []
    snap["heat_tasks"] *= 150
    totals = json.loads(prefetch_body(snap, {}, "查数", False))["live_snapshot"]["row_totals"]
    assert totals["videos"] is totals["boost_tasks"] is totals["search_boost_tasks"] is None
    assert totals["heating_plans"] == 0
    snap["heat_tasks"] = snap["heat_tasks"][:2]
    seen = []
    render = qc._load_render_card()
    original = render._Canvas.text

    def record(canvas, xy, text, *args, **kwargs):
        seen.append(str(text))
        return original(canvas, xy, text, *args, **kwargs)

    monkeypatch.setattr(render._Canvas, "text", record)
    render.render(snap, engine.workspace / "reports" / "partial.png")
    assert "一键起量 未读到｜搜索抢首屏 未读到｜直播加热 0" in seen
    assert not any("搜索（在跑 0" in s or "共 0 条素材" in s for s in seen)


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
