"""只用临时账本与虚构读数验证复盘的证据边界。"""
import json
import sqlite3
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime
from types import SimpleNamespace

import pytest

from src.live_ops import recap_archive as archive
from src.live_ops.recap import analyze, interval
from src.live_ops.recap_actions import evaluate, facts, fold_actions
from src.live_ops.recap_data import BEIJING, sample, stamp
from src.live_ops.recap_observed import observed_actions
from src.live_ops.store import LiveStore, _SCHEMA

DAY = "2026-12-25"
AT = DAY + "T10:00:00"
END = DAY + "T10:05:00"
SCOPE = dict(account="a", plan_id="111", scene="uni")
SESSION = dict(SCOPE, first=AT, day=DAY, key="one", anchor="a1")


@pytest.fixture
def store(tmp_path):
    # 用升级前的表和老建议启动两次，验证幂等迁移。
    db = sqlite3.connect(tmp_path / "live_ops.db")
    with db:
        db.executescript(_SCHEMA)
        db.execute("INSERT INTO advice(advice_id,day,created_at,updated_at,summary) VALUES('A1',?,?,?,'旧记录')",
                   (DAY, AT, AT))
    db.close()
    LiveStore(tmp_path).close()
    s = LiveStore(tmp_path, lambda: datetime.fromisoformat(AT).replace(tzinfo=BEIJING).timestamp())
    yield s
    s.close()


def card(q="Q1", **extra):
    return dict(plan_id=q, action="heat_start", expires_ts=2_000_000_000, created_at=AT,
                digest=q, card_text="预览", **extra)


def test_upgrade_and_scope_do_not_guess_legacy_account(store):
    assert store.get_advice("A1")["summary"] == "旧记录"
    for scope in (SCOPE, dict(SCOPE, account="b"), dict(SCOPE, plan_id="222"), dict(SCOPE, scene="overall")):
        store.record_advice(summary="口头建议", scope=scope)
    assert [r["advice_id"] for r in store.recap_advice(AT, END, scope=SCOPE)] == ["A2"]
    assert len(store.recap_advice(AT, END)) == 5
    assert store.recap_advice(AT, END, scope={"account": "a"}) == []


def test_review_updates_failure_missing_card_never_all_adopted(store):
    store.register(card())
    store.record_advice(kind="proposal", summary="建议", plan_ids=["Q1"], scope=SCOPE)
    store.mark("Q1", "uncertain")
    store.sync_proposal_advice()
    assert store.get_advice("A2")["status"] == "failed"
    store.mark("Q1", "executed")
    store.record_advice(kind="proposal", summary="叠投", group_id="stack-1", plan_ids=["Q1", "Q2"])
    store.record_advice(kind="proposal", summary="重建", group_id="rebuild-1", plan_ids=["Q1", "Q2"])
    store.sync_proposal_advice()
    assert store.get_advice("A2")["status"] == "adopted"
    assert store.get_advice("A3")["note"] == "部分采纳 1/2"
    assert store.get_advice("A4")["status"] != "adopted"
    with pytest.raises(sqlite3.IntegrityError):
        store.register(card())
    assert store.get("Q1")["status"] == "executed"
    assert "读表时间" in evaluate([], store.recap_advice(AT, END), [])


def test_forecast_filters_identity_and_invalid_amount(store, tmp_path):
    def scoped(i, account="a", pid="111", scene="uni"):
        return card(i, budget_delta_yuan=30, account_digest=account, live_plan_id=pid, scene=scene)

    cards = [scoped("Q1"), scoped("Q2", "b"), scoped("Q3", pid="222"), scoped("Q4", scene="overall")]
    assert store.forecast({"rows": []}, cards, **SCOPE) == 30
    assert store.forecast({"rows": [{"plan_id": "Q1"}]}, cards, **SCOPE) == 0
    store.register(card("Q5"))
    (tmp_path / "plans").mkdir()
    for content in (None, {"budget_delta_yuan": "30"}, {"budget_delta_yuan": float("inf")}):
        (tmp_path / "plans/Q5.json").write_text(json.dumps(content))
        assert store.forecast({"rows": []}) is None


def test_ledger_identity_cannot_be_bypassed_when_plan_missing(tmp_path):
    row = dict(plan_id="Q1", at=AT, state="verified_success", live_plan_id="111", action="heat_start")
    rows = [row, dict(row, account_digest="b"), dict(row, account_digest="a", scene="overall")]
    engine = SimpleNamespace(ledger_rows=lambda: rows, plans_dir=tmp_path)
    assert facts(engine, None, SESSION, END) == ([], [])
    other = dict(row, account_digest="b")
    assert fold_actions([other], SESSION, END, {"Q1": {"account_digest": "a"}}, {}) == []
    heating = dict(row, action="heating_create", live_plan_id=None, account_digest="a")
    plan = {"Q1": {"calls": [["heating-create", ["--aweme", "a1"]]]}}
    assert not fold_actions([heating], SESSION, END, {}, {})
    assert not fold_actions([dict(heating, account_digest="b")], SESSION, END, plan, {})
    assert len(fold_actions([heating], SESSION, END, plan, {})) == 1


@pytest.mark.parametrize("field", ["orders", "gmv", "cost"])
def test_counter_regression_breaks_intervals_but_refunds_remain_visible(field):
    a = dict(day=DAY, at=AT, cost=10, net=5, orders=3, gmv=9)
    b = dict(a, at=END, cost=12, net=4)
    assert "break" in interval(a, {**b, field: 1})
    assert interval(a, b)["net"] == -1 and interval(a, b)["net_fell"]
    diff = archive._subtract(dict(cost=5, net=4), a)
    assert diff["cost"] is None and diff["net_roi"] is None


def test_utc_and_second_session_video():
    ts = int(datetime.fromisoformat(AT).replace(tzinfo=BEIJING).timestamp())
    assert stamp(ts) == stamp(str(ts * 1000)) == stamp(AT)
    base = dict(window={"start": "2026-12-24T16:00:00Z", "end": "2026-12-25T15:59:59Z"}, complete=True, rows=[])
    start = sample("videos", base, AT, "首读")
    assert start["complete"] and start["day"] == DAY
    rows = [dict(materialId=key, uploadTime=(ts+5)*1000, createTime=when, overall={"costYuan": 5})
            for key, when in (("1", (ts+5)*1000), ("2", None), ("3", (ts+1000)*1000),
                              ("4", (ts-300)*1000))]
    end = sample("videos", dict(base, rows=rows), END, "复查")
    _, delta = archive._since_first([start, end])
    assert [r["cost"] for r in delta["rows"]] == [5, None, None, None]
    assert not sample("videos", dict(base, moduleErrors=["error"]), END, "复查")["complete"]


def test_unknown_status_cannot_prove_a_stop():
    begin = sample("tasks", {"rows": [{"id": "77", "createTimeText": AT}], "complete": True}, AT, "开始")
    end = sample("tasks", {"rows": [{"id": "77", "status": {"group": "ended"}}], "complete": True}, END, "结束")
    assert begin["rows"][0]["ended"] is None
    assert analyze([begin, end])["changes"]["77"]["ended"] is None


def test_recorder_binds_published_session_and_keeps_concurrent_frames(tmp_path):
    engine = SimpleNamespace(workspace=tmp_path, account_digest=lambda: "a")
    mutable = dict(SESSION)
    recorder = archive.Recorder(engine, {"session": mutable})
    mutable.update(plan_id="222")
    def write(i):
        recorder.observe("heat-tasks", {"rows": [{"id": str(i)}], "complete": True}, ["--id", "111"], AT)
    with ThreadPoolExecutor(max_workers=4) as pool:
        list(pool.map(write, [1, 2, 3, 4, 1]))
    recorder.publish(None)
    write(5)
    samples = list(archive.read_samples(archive.session_dir(tmp_path, SESSION)))
    assert sorted(f["rows"][0]["id"] for f in samples) == ["1", "2", "3", "4"]


@pytest.mark.parametrize("broken", [{"total": 2}, {"complete": False}, {"moduleErrors": [1]},
                                     {"rows": None}, {"rows": [{"modifyTs": "invalid"}]}])
def test_roi_log_incomplete_is_not_an_action(tmp_path, broken):
    engine = SimpleNamespace(workspace=tmp_path, account_digest=lambda: "a")
    recorder = archive.Recorder(engine, {"session": SESSION})
    data = dict(planId="111", listKey="present", rows=[{"modifyTs": 1798164000000}])
    recorder.observe("plan-roi-log", {**data, **broken}, ["--id", "111"], AT)
    f, = archive.read_samples(archive.session_dir(tmp_path, SESSION))
    assert not f["complete"] and not f["rows"]


def test_failed_archive_can_retry_without_stray_summary(tmp_path, monkeypatch):
    monkeypatch.setattr(archive, "unified_actions", lambda *a: ([], 0))
    data = sample("main", {"主计划": {"id": "111", "scene": "uni"}}, AT, "看板")
    with monkeypatch.context() as m:
        def fail(*args):
            raise OSError("写入失败")
        m.setattr(archive, "_save", fail)
        with pytest.raises(OSError):
            archive.archive(tmp_path, SESSION, [data], END)
    assert not list((tmp_path / "sessions").glob("*.md"))
    def save(_):
        return archive.archive(tmp_path, SESSION, [data], END)
    with ThreadPoolExecutor(max_workers=2) as pool:
        results = list(pool.map(save, [1, 2]))
    assert results[0]["file"] == results[1]["file"] == DAY + "-summary.md"
    assert len(list(archive.versions(tmp_path))) == 1


@pytest.mark.parametrize("field,old,new,action,params,covered", [
    ("status", "paused", "running", "heat_switch", {"--to": "off"}, False),
    ("status", "paused", "running", "heat_switch", {"--to": "on"}, True),
    ("materials", ["1"], ["2"], "heat_edit", {"--add-videos": "3"}, False),
    ("materials", ["1"], ["1", "2"], "heat_edit", {"--add-videos": "2"}, True),
    ("end", AT, END, "heat_edit", {"--duration": "3"}, False),
    ("end", AT, END, "heat_edit", {"--duration": "1"}, True),
])
def test_action_must_explain_exact_change(field, old, new, action, params, covered):
    row = dict(id="77", material_known=True, ended=False, start=DAY+"T09:05:00")
    before = dict(at=AT, kind="tasks", rows=[dict(row, **{field: old})], source="首读")
    after = dict(before, at=END, rows=[dict(row, **{field: new})])
    known = dict(action=action, at=END, known=END, params=params, children=[dict(id="77", outcome="VERIFIED")])
    assert bool(observed_actions([before, after], SESSION, [known])) is not covered


def test_future_creation_cannot_swallow_prior_observation():
    frame = dict(kind="tasks", source="首读", at=END, rows=[dict(id="77", created=AT)])
    known = dict(action="heat_start", at=DAY+"T11:00:00", known=END, params={}, children=[dict(id="77", outcome="VERIFIED")])
    assert len(observed_actions([frame], SESSION, [known])) == 1
