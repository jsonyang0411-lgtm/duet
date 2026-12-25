"""千川投放复盘。只用脱敏的分批金额、最小平台投影和临时工作区。"""
import gzip
import json
import zipfile
from types import SimpleNamespace

import pytest

from src.live_ops.recap import analyze, interval, metrics
from src.live_ops.recap_archive import Recorder, read_samples, session_dir
from src.live_ops.recap_data import archive_inputs, sample, stamp
from src.live_ops.recap_report import render

DAY = "2026-12-17"
AT = DAY + "T20:04:32.961712"
VIDEO = "9000000000000000001"
OTHER = "9000000000000000002"
AMOUNTS = [(70.08, 1, 175.1), (99.9, 6, 1804.4), (48.99, 0, 0),
           (55.78, 0, 0), (80.3, 0, 0), (37.14, 1, 175.1),
           (38.89, 0, 0), (98.81, 1, 175.1), (59.57, 2, 381.1),
           (105.11, 1, 175.1), (46.15, 0, 0), (92.15, 0, 0),
           (45.16, 0, 0), (16.07, 0, 0), (16.53, 0, 0), (13.87, 0, 0), (1.03, 0, 0)]


def task(i, cost, orders, gmv, *, ids=(VIDEO,), mode=7, status="running", created="17:12:11"):
    return {"id": str(i), "name": "叠投", "status": {"group": status}, "mode": {"code": mode},
            "materials": [{"kind": "video", "materialId": k, "videoId": "v" + k} for k in ids],
            "createTimeText": DAY + " " + created,
            "metrics": {"stat_cost_for_roi2_assist": {"value": cost},
                        "total_pay_order_count_for_roi2_assist": {"value": orders},
                        "total_pay_order_gmv_include_coupon_for_roi2_assist": {"value": gmv}}}


def frame(kind, rows, **kw):
    return sample(kind, {"complete": True, "planId": "1", "rows": rows, **kw}, AT, kind)


def inputs():
    main = {"id": "1", "aweme": {"id": "a"}, "scene": "overall",
            "stats": {"overall": {"costYuan": 4245.19, "payOrderCount": 155, "payOrderGmvYuan": 33472.8, "netRoi": 7.01},
                      "basic": {"costYuan": 1696.67, "payOrderCount": 103, "payOrderGmvYuan": 22144.9}}}
    room = task(22, 358.66, 5, 1395.1)
    room["materials"] = [{"kind": "room"}]
    rows = [task(i+1, *amount) for i, amount in enumerate(AMOUNTS)]
    rows += [task(20, 123.83, 6, 1081.6, ids=(OTHER, VIDEO)), task(21, 326.71, 8, 1699.5, ids=(OTHER,)),
             room, task(23, 731.53, 19, 3915.6, mode=0)]
    videos = [{"materialId": mid, "title": "同名", "overall": {"costYuan": cost,
               "netOrderCount": n, "netOrderAmountYuan": amount, "payOrderGmvYuan": amount}} for mid, cost, n, amount in
              [(OTHER, 783.42, 26, 5080.1), (VIDEO, 1040.53, 17, 3930.2), ("33", 669.75, 12, 3029.1), ("34", 0, 0, 0)]]
    heat = [{"id": str(i+40), "anchor": {"id": "a"}, "metrics": {"cost": {"value": c}}}
            for i, c in enumerate([.39, 17.43, 4.96, 20.75, 29.22, 44.5, 33.77, 13.48, 11.9])]
    return [frame("main", [], 主计划=main), frame("tasks", rows), frame("boost", [task(30, 82.26, 2, 350.2)]),
            frame("search", []), frame("videos", videos, all_status=True,
            liveRoom={"overall": {"costYuan": 1751.43, "netOrderAmountYuan": 17724.7, "payOrderGmvYuan": 21433.4}}),
            frame("heating", heat + [heat[0], dict(heat[0], id="80", anchor={"id": "b"})])]


def test_a01_a02_a03_a06_a13():
    verified = {str(i): {"group": "B1" if i <= 3 else "B2"} for i in range(1, 18)}
    r = analyze(inputs(), verified=verified)
    assert r["status"] == "已对平" and r["gap"] == dict.fromkeys(("cost", "orders", "gmv"), 0)
    assert r["materials"]["gap"] == .06 and r["materials"]["status"] == "有差额"
    assert [v["net_cpa"] for v in r["materials"]["rows"]] == [30.13, 61.21, 55.81, None]
    assert r["marketing"]["roi"] is None
    assert [r["heating"][k] for k in ("count", "cost", "invested", "pay_roi", "net_roi")] == [9, 176.4, 4421.59, 7.57, 6.73]
    g = next(g for g in r["groups"] if g["materials"] == [VIDEO] and g["purpose"] == "叠投")
    assert [g[k]["pay_roi"] for k in ("first", "later", "total", "best", "rest")] == [9.04, 1.28, 3.12, 18.06, 1.31]
    assert (g["total"]["zero_count"], g["total"]["zero_cost"]) == (11, 454.92)
    assert [g["total"]["cost"] for g in r["groups"] if len(g["materials"]) == 2] == [123.83]
    assert r["tasks"][17]["materials"] == [OTHER, VIDEO]
    assert "26.09" not in render(r)
    assert "4,245.19" in render(r)[:1500]


def test_a04_a05_a12(tmp_path, monkeypatch):
    def blocked(*_args, **_kw):
        pytest.fail("回放不得访问网络或外部命令")
    monkeypatch.setattr("socket.socket.connect", blocked)
    monkeypatch.setattr("subprocess.Popen", blocked)
    first = [task(i+1, c, 0, 0) for i, c in enumerate([3.34, 5.67, 17.08])]
    with zipfile.ZipFile(tmp_path / "本场分时快照.zip", "w") as z:
        def save(time, name, rows, day=DAY):
            z.writestr(f"素材追投/x_{name}.json", json.dumps({"读取时间": DAY + "T" + time, "来源": "heat-tasks",
                        "列表完整": True, "day": day, "planId": "1", "rows": rows}))
        save("17:12:03", "stack3before", [])
        save("17:12:37", "stack3after1", first)
        save("17:36:20.989339", "ladderCheck", [dict(t, materials=[]) for t in first])
        save("17:36:49", "ladderAfter1", first+[task(6551, 0, 0, 0, created="17:36:27")])
        save("18:54:07", "执行前", [task(6551, 33.08, 0, 0)])
        save("18:54:20", "回读", [task(6551, 33.08, 0, 0, status="ended")])
        save("18:55:52", "复查", [task(6551, 29.53, 0, 0, status="ended")])
        save("20:04:32", "收盘", [task(6551, 59.57, 2, 381.1, status="ended")])
        save("20:04:33", "异日", [], "2026-12-15")
    cutoff = DAY + "T17:36:20.989339"
    frames = archive_inputs(tmp_path)
    early = analyze(archive_inputs(tmp_path, cutoff))
    assert early == analyze(frames, cutoff=cutoff)
    assert "6551" not in json.dumps(early)
    assert early["groups"][0]["materials"] == [VIDEO]
    assert [early["groups"][0]["first"][k] for k in ("count", "cost", "orders")] == [3, 26.09, 0]
    r = analyze(frames)
    assert [p["cost"] for p in r["history"]["6551"][-3:]] == [33.08, 29.53, 59.57]
    change = r["changes"]["6551"]
    assert not change["before_end"]["ended"] and change["ended"]["ended"] and change["last"]["orders"] == 2
    assert change["breaks"][0]["break"] == "消耗回退"
    assert [r["changes"]["6551"]["late"][k] for k in ("cost", "orders")] == [26.49, 2]
    assert render(r) == render(analyze(frames))


def test_a07_missing_data():
    frames = inputs()
    frames[1]["complete"] = False
    frames[1]["rows"][0]["gmv"] = None
    frames[4]["rows"][1]["net"] = None
    r = analyze(frames)
    assert r["status"] == "缺数据" and r["gap"]["gmv"] is None
    assert r["heating"]["net_roi"] is None
    assert r["channels"]["搜索抢首屏"]["pay_roi"] is None
    assert metrics([{"cost": 0, "gmv": 0}])["pay_roi"] is None
    assert "—" in render(r)
    with pytest.raises(ValueError):
        analyze(frames + [dict(frames[0], plan="other")])


def test_a09_a14_review_cutoff_partial_and_no_change():
    from src.live_ops.recap_actions import evaluate, fold_actions, verified_creations

    session = {"plan_id": "1", "first": DAY + "T16:00:00", "account": "a"}
    base = {"action": "heat_start", "budget_delta_yuan": 100, "live_plan_id": "1",
            "at": DAY + "T17:10:00+08:00", "claimed_at": DAY + "T17:09:59+08:00"}
    ledger = []
    for i in range(1, 4):
        entry = dict(base, plan_id=f"Q{i}")
        ledger += [dict(entry, state="claimed"), dict(entry, state="verified_success" if i < 3 else "uncertain",
                   results=[{"task_id": str(i), "outcome": "VERIFIED" if i < 3 else "UNCERTAIN"}])]
    ledger.append(dict(ledger[-1], state="verified_success", verified_task_id="3", reviewed_at=DAY + "T18:30:00+08:00"))
    group = {f"Q{i}": {"group_id": "stack-1"} for i in range(1, 4)}
    at = DAY + "T18:00:00"
    actions = fold_actions(ledger, session, at, {}, group)
    assert len(actions) == 3 and len(verified_creations(actions)) == 2
    assert actions[-1]["state"] == "uncertain" and len(actions[-1]["events"]) == 2
    feedback = [{"advice_id": "A1", "status": "adopted", "plan_ids": list(group)}]
    sample1 = frame("tasks", [task(i, 1, 0, 0) for i in range(1, 4)])
    sample1["at"] = stamp(DAY+"T17:12:00")
    sample2 = frame("tasks", [task(i, 4, 1, 30) for i in range(1, 4)])
    sample2["at"] = stamp(DAY+"T17:15:30")
    md = evaluate(actions, feedback, [sample1, sample2])
    assert md.count("| A1 |") == 1 and "待复核" in md and md.count("可观察") >= 2
    assert actions[0]["children"][0]["delta"]["tasks"]["pay_roi"] == 10
    assert actions[0]["children"][0]["points"]["tasks"]["约5分钟"]["at"] == sample2["at"]
    after = fold_actions(ledger, session, AT, {}, group)
    assert len(verified_creations(after)) == 3 and sum(r["budget"] for r in after) == 300
    assert after[-1]["at"] == stamp(base["claimed_at"]) and len(after[-1]["events"]) == 3
    assert after[-1]["known"] == stamp(ledger[-1]["reviewed_at"])
    partial = dict(base, plan_id="Q8", action="heat_stop", state="uncertain",
                   results=[{"outcome": "VERIFIED", "task_id": "1"}, {"outcome": "NO_CHANGE", "task_id": "2"}])
    plans = {"Q8": {"targets": [{"id": str(i)} for i in range(1, 4)]}}
    children = fold_actions([partial], session, AT, plans, {})[0]["children"]
    assert [c["outcome"] for c in children] == ["VERIFIED", "NO_CHANGE", "未执行"]


def test_intervals_retain_refunds_and_breaks():
    start = {"at": DAY+"T15:00:00", "day": DAY, "cost": 10, "orders": 2, "gmv": 55, "net": 55}
    end = dict(start, at=DAY+"T15:05:00", cost=12.5, orders=3, gmv=65, net=45)
    result = interval(start, end)
    assert result["pay_roi"] == 4 and result["net"] == -10 and result["cost_per_min"] == .5
    assert "break" in interval(start, dict(end, day="2026-12-18"))
    assert "break" in interval(start, dict(end, caliber="其他"))
    assert "break" in interval(start, dict(end, materials=["b"]))


def test_a08_split_day_and_second_session():
    from src.live_ops.recap_archive import build_reports
    info = {"account": "1", "plan_id": "1", "key": "second"}
    part = inputs()
    second = inputs()
    second[0]["overall"]["cost"] += 8
    second[0]["at"] = DAY+"T21:00:00"
    sessions = [dict(info, key="first", days=[DAY])]
    report, = build_reports(part + second, info, sessions, {})
    assert report["overall"]["cost"] == 8 and report["day_overall"]["cost"] == 4253.19
    assert "无法准确拆分" in report["scope_note"]
    reports = build_reports(part + [dict(s, day="2026-12-18", at="2026-12-18T00:10:00") for s in second], info, [], {})
    assert [r["overall"]["cost"] for r in reports] == [4245.19, 4253.19]


def test_a10_a11_a13_a15_weekly_history_and_revisions(tmp_path):
    from src.live_ops.recap_archive import versions, archive
    from src.live_ops.recap_history import history, matching, weekly

    scope = {"account": "acct", "scene": "overall", "anchor_id": "a"}
    session = {"account": "acct", "anchor": "a", "scene": "overall", "plan_id": "1", "key": "s1",
               "first": DAY+"T15:00:00", "day": DAY}
    frames = inputs()
    actions = [{"action": "heat_start", "state": "verified_success", "q": f"Q{i}", "group": f"G{int(i>3)}",
                "children": [{"id": str(i), "outcome": "VERIFIED"}], "at": DAY+"T17:00:00", "known": DAY+"T17:00:02",
                "params": {}, "stop": None} for i in range(1, 18)]
    old = archive(tmp_path, session, frames, AT, actions=actions)
    assert archive(tmp_path, session, frames, AT, actions=actions) == old
    assert "后续 14 条" in old["summary"]
    frames[0]["overall"]["gmv"] += 100
    frames[0]["basic"]["gmv"] += 100
    later = archive(tmp_path, session, frames, stamp(DAY+"T21:00:00"), actions=actions)
    assert later["revision"]["gmv"] == 100 and later["file"] != old["file"]
    assert list(versions(tmp_path, AT))[0]["totals"]["gmv"] == 33472.8
    assert list(versions(tmp_path))[0]["totals"]["gmv"] == 33572.8
    assert not matching(tmp_path, dict(scope, anchor_id="b"))
    assert not matching(tmp_path, dict(scope, scene="uni"))
    assert not matching(tmp_path, dict(scope, account="other"))
    match = matching(tmp_path, scope)
    hit, = history(match, task_id="2")
    assert hit["groups"][0]["best"]["pay_roi"] == 18.06
    assert hit["groups"][0]["rest"]["count"] == 16 and hit["cutoff"] == AT
    assert len(history(match, material_id=OTHER)[0]["videos"]) == 1
    assert "只并列展示" in history(match, material_id=OTHER)[0]["videos"][0]["comparison"]
    assert not history(match, task_id="not-found")
    extra = dict(old, key="s2", day="2026-12-18", totals={"cost": 100, "gmv": 50, "orders": 1})
    week = weekly([*match, extra], "2026-12-14", ["2026-12-14"])
    assert "支付 ROI 7.74" in week and "可核对 2 场" in week
    assert "缺档日 2026-12-15" in week and "明确未开播日 2026-12-14" in week
    assert "反例" in week or "不能仅凭" in week
    assert week == weekly([*match, extra], "2026-12-14", ["2026-12-14"])
    prior = dict(old, key="prior", day="2026-12-10", first="2026-12-10T15:00:00")
    other = dict(prior, key="foreign", anchor="b")
    week = weekly([*match, prior, other], "2026-12-14")
    assert "上周待验证 · prior" in week and "后续零单消耗由上周" in week
    assert "foreign" not in week and "可核对 1 场" in week


def test_replay_archived_session_and_review(tmp_path):
    from src.live_ops.recap_archive import archive, _save, session_dir, versions
    from src.live_ops.recap_actions import fold_actions
    from tools.live_ops.replay import replay_session

    session = {"key": "session", "day": DAY, "first": DAY + "T15:00:00", "account": "acct",
               "anchor": "a", "scene": "overall", "plan_id": "1"}
    source = [dict(f, seen_at=f["at"]) for f in inputs()]
    for f in source:
        _save(session_dir(tmp_path, session) / "samples" / (f["kind"] + ".json.gz"), f)
    q = dict(plan_id="Q1", action="heat_start", budget_delta_yuan=100, live_plan_id="1",
             at=DAY+"T17:12:00", state="uncertain", results=[{"outcome": "UNCERTAIN"}])
    initial = archive(tmp_path, session, source, AT, actions=fold_actions([q], session, AT, {}, {}))
    confirmed = dict(q, state="verified_success", verified_task_id="2", reviewed_at=DAY+"T21:30:00")
    ledger = tmp_path / "qc_ledger.jsonl"
    data = "\n".join(map(json.dumps, (q, confirmed)))
    ledger.write_text(data)
    early = replay_session(tmp_path, "session")
    assert "待复核" in early and "verified_success" not in early
    updated = replay_session(tmp_path, "session", DAY+"T21:40:00", review=True)
    assert "verified_success" in updated and "复核时间" in updated and initial["file"] in updated
    with pytest.raises(ValueError, match="没有新增"):
        replay_session(tmp_path, "session", DAY+"T21:50:00", review=True)
    assert ledger.read_text() == data and len(list(versions(tmp_path))) == 1
    assert "verified_success" not in replay_session(tmp_path, "session", AT)


def test_material_switch_and_incomplete_history_not_ranked():
    frames = inputs()
    early = frame("tasks", [task(1, 1, 0, 0, ids=(OTHER,))])
    early["at"] = stamp(DAY+"T17:15:00")
    late = frame("tasks", [task(1, 3, 1, 50)])
    late.update(at=stamp(DAY+"T17:16:00"), seen_at=stamp(DAY+"T17:20:00"))
    limit = DAY+"T17:17:00"
    assert analyze([early, late], cutoff=limit)["tasks"][0]["cost"] == 1
    r = analyze([early, *frames])
    assert "1" in r["channels"]["视频放量"]["ids"]
    assert not any("1" in g["total"]["ids"] for g in r["groups"])
    assert r["groups"][0]["first"] is None


def test_approval_snapshot_only_proves_status_at_read_time(tmp_path):
    from datetime import datetime
    from src.live_ops.recap_actions import evaluate
    from src.live_ops.recap_archive import archive, _save, session_dir
    from src.live_ops.store import LiveStore
    from tools.live_ops.replay import replay_session

    now = DAY + "T20:05:00+08:00"
    store = LiveStore(tmp_path, now=lambda: datetime.fromisoformat(now).timestamp())
    try:
        store.register({"plan_id": "Q1", "digest": "digest", "action": "heat_start",
                        "created_at": DAY + "T16:00:00+08:00", "expires_ts": 1, "card_text": "测试"})
        store.record_advice(kind="proposal", summary="观察叠投", plan_ids=["Q1"])
        store.mark("Q1", "rejected")
        session = {"key": "advice", "day": DAY, "first": DAY + "T15:00:00", "account": "acct",
                   "anchor": "a", "scene": "overall", "plan_id": "1"}
        advice = store.recap_advice(session["first"], stamp(now))
        assert "审批记录 rejected 未见执行" in evaluate([], advice, [])
        assert store.get_advice("A1")["status"] == "pending"
        for f in inputs():
            _save(session_dir(tmp_path, session) / "samples" / (f["kind"] + ".json.gz"), dict(f, seen_at=f["at"]))
        archive(tmp_path, session, inputs(), now, advice=advice)
        assert "rejected" not in replay_session(tmp_path, "advice", AT)
        assert "rejected" in replay_session(tmp_path, "advice", now)
    finally:
        store.close()


def test_unknown_scope_and_missing_list_cannot_create_a_task():
    from tools.live_ops.qc_engine import norm_row

    row = {"id": "1", "aweme": "无", "room": 0}
    assert norm_row(row)["anchor_id"] == ""
    r = analyze([sample("main", {"主计划": row}, AT, "主计划")])
    assert not r["anchor"] and not r["room"]
    assert r["channels"]["视频放量"]["count"] is None
    assert r["channels"]["搜索抢首屏"]["cost"] is None


def test_weekly_only_compares_matching_product_scene_creator_and_window():
    from src.live_ops.recap_history import weekly

    def session(n, window="1h", product="p", creator="a", scene="overall"):
        frames = inputs()
        day = f"2026-12-{n}"
        for f in frames:
            f.update(day=day, at=day + AT[10:])
            if f["kind"] == "main":
                f.update(anchor=creator, scene=scene)
            if f["kind"] == "videos":
                video = next(v for v in f["rows"] if v["id"] == VIDEO)
                video.update(product=product, refund_window=window, net_orders=n)
        r = analyze(frames)
        return dict(day=day, account="x", anchor=creator, scene=scene, first=day, key=day, closed=day,
                    file=day + ".md", reports=[r], totals=r["overall"], revision=None)

    week = weekly([session(14), session(15), session(16, "24h"), session(17, product="q"),
                   session(18, creator="b"), session(19, scene="uni")], "2026-12-14")
    title = f"### 素材 {VIDEO} · 商品 p · 退款窗口 1h"
    assert week.count(title) == 1
    section = week.split(title)[1].split("##")[0]
    assert "2026-12-14" in section and "2026-12-15" in section and "74.32" in section and "69.37" in section
    assert "只并列展示" in section and all(f"2026-12-{n}" not in section for n in range(16, 20))


def test_bid_and_main_effects_separate_targets_from_results():
    from src.live_ops.recap_actions import evaluate, fold_actions

    session = {"plan_id": "1", "first": DAY + "T16:00:00", "account": "a"}
    ledger = [dict(plan_id=q, action=action, state="verified_success", live_plan_id="1",
                   at=DAY + "T17:30:00", results=[{"outcome": "VERIFIED", "task_id": "10"}])
              for q, action in (("Q1", "plan_roi"), ("Q2", "heat_bid"))]
    actions = fold_actions(ledger, session, AT, {}, {})
    frames = []
    for i, clock in enumerate(("17:29:55", "17:30:05", "17:35:10")):
        at = stamp(DAY + "T" + clock)
        main = inputs()[0]
        main.update(at=at, target=6 if not i else 5, marketing={"roi": 5.71})
        main["basic"]["cost"] += i
        main["overall"]["cost"] += i * 2
        frames.extend([main, dict(frame("tasks", [dict(task(10, i, 1, 40), bidYuan=50 if not i else 52)]), at=at)])
    md = evaluate(actions, [], frames)
    assert "目标 5.00" in md and "综合营销 ROI 5.71" in md
    assert "首次观察到消耗增加 " + DAY + "T17:30:05" in md and "出价 52.00" in md
    target = actions[0]["children"][0]
    assert target["delta"]["basic"]["cost"] == 1 and target["delta"]["overall"]["cost"] == 2
    assert "目标或出价改变" in target["periods"]["overall"]["即时变化"]["break"]


def test_nobid_has_no_target_or_missing_task_gaps():
    stats = {"costYuan": 20, "payOrderCount": 2, "payOrderGmvYuan": 140}
    plan = {"id": "1", "scene": "overall", "smartBidType": 7, "roi2Goal": 10,
            "stats": {"overall": stats, "basic": stats}}
    report = analyze([frame("main", [], 主计划=plan)])
    assert not report["issues"] and report["target"] is None
    assert list(report["channels"]) == ["主计划自身"]
    assert "放量投放" in render(report) and "目标 ROI" not in render(report)


@pytest.fixture
def recording(tmp_path):
    session = {"key": "session", "plan_id": "1", "account": "acct"}
    engine = SimpleNamespace(workspace=tmp_path, account_digest=lambda: "acct")
    return Recorder(engine, {"session": session}), session_dir(tmp_path, session)


@pytest.mark.parametrize("damaged", [
    b"broken", gzip.compress(b"{}")[:-2], gzip.compress(b"{"), gzip.compress(b"null"),
    gzip.compress(b'{"kind":"tasks","at":"a","rows":[]}'),
    gzip.compress(b'{"kind":"tasks","at":"a","seen_at":"a","rows":[{}]}'),
], ids=["gzip", "truncated", "json", "null", "missing-time", "missing-id"])
def test_same_second_skips_corrupt_sample_without_overwriting_or_duplicating(recording, damaged, caplog):
    recorder, directory = recording

    def observe(task_id):
        recorder.observe("heat-tasks", {"rows": [{"id": task_id}], "complete": True}, ["--id", "1"], AT)

    observe("10")
    broken, = (directory / "samples").glob("*.json.gz")
    broken.write_bytes(damaged)
    observe("11")
    observe("12")
    observe("11")
    assert broken.read_bytes() == damaged
    assert sorted(f["rows"][0]["id"] for f in read_samples(directory, AT)) == ["11", "12"]
    assert "跳过损坏的复盘采样" in caplog.text


@pytest.mark.parametrize("flag", ["statsMapMissing", "statsMissing"])
@pytest.mark.parametrize("missing", [True, False])
def test_roi_log_rejects_missing_statistics(recording, flag, missing):
    recorder, directory = recording
    data = {"planId": "1", "listKey": "present", flag: missing,
            "rows": [{"modifyTs": "1798164000", "beforeRoi2Goal": 5}]}
    recorder.observe("plan-roi-log", data, ["--id", "1"], AT)
    log, = read_samples(directory)
    assert log["complete"] is (not missing)
    assert [r["before"] for r in log["rows"]] == ([] if missing else [5])
