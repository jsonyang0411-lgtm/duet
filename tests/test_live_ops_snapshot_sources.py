"""看板的分区、跨次查询增量和重新审批，只读临时工作区。"""
from contextlib import contextmanager
from datetime import timedelta
import json

import pytest

from test_live_ops_engine import PLAN, _write_dashboard, clock, fake, make_engine, qc
from test_live_ops_recovery import replay, rig
from test_live_ops_wave2_snapshot import combined


@pytest.mark.parametrize("location", ["view", "inputs", "inputs_sections", "top_same_plan"])
@pytest.mark.parametrize("defect", [
    {"complete": False}, {"readToEnd": False}, {"moduleErrors": ["分时缺页"]},
    {"notes": [{"statsMissing": True}]}, {"status": "未知"},
])
def test_hourly_defects_reject_dashboard(tmp_path, clock, fake, location, defect):
    raw = combined(clock)
    sections = raw["planSnapshots"][PLAN]["meta"]["sections"]
    inputs = raw["recaps"][PLAN]
    sections["hourly"] = {"status": "ok"}
    inputs["sections"] = sections.copy()
    inputs["hourly"] = {"status": "ok", "complete": True}
    if location == "top_same_plan":
        raw["meta"] = dict(raw["planSnapshots"][PLAN]["meta"], sections=sections.copy())
    part = {"view": sections, "inputs": inputs, "inputs_sections": inputs["sections"],
            "top_same_plan": raw["meta"]["sections"]}[location]
    part["hourly"] = {"status": "ok", **defect}
    path = tmp_path / "live.json"
    _write_dashboard(path, raw, mtime=clock().timestamp())
    engine = make_engine(tmp_path, fake, clock, dashboard_snapshot_path=path)
    assert not engine.snapshot(plan_id=PLAN)["from_cache"]
    assert fake.calls and not fake.executed()


@pytest.mark.parametrize("source", ["inputs", "view", "top"])
def test_unknown_section_cannot_prove_complete(tmp_path, clock, fake, source):
    raw = combined(clock)
    view = raw["planSnapshots"][PLAN]["meta"]
    inputs = raw["recaps"][PLAN]
    inputs["sections"] = view["sections"].copy()
    raw["meta"]["sections"] = view["sections"].copy()
    target = {"view": view, "inputs": inputs, "top": raw["meta"]}[source]
    target["sections"]["other"] = {"status": "ok"}
    path = tmp_path / "live.json"
    _write_dashboard(path, raw, mtime=clock().timestamp())
    engine = make_engine(tmp_path, fake, clock, dashboard_snapshot_path=path)
    assert not engine.snapshot(plan_id=PLAN)["from_cache"]


def test_dashboard_preserves_direct_cache_and_each_source_gets_its_delta(tmp_path, clock, fake):
    path = tmp_path / "live.json"
    fake.plan.update(aweme={"id": "222"}, room={"id": "111"})

    def new_engine():
        return make_engine(tmp_path, fake, clock, dashboard_snapshot_path=path)

    engine = new_engine()
    direct = engine.snapshot(plan_id=PLAN, fresh=True)
    before = engine.cache_path.read_bytes()
    fake.calls.clear()
    previous = direct
    for _ in range(2):
        clock.at += timedelta(seconds=90)
        raw = combined(clock)
        raw["planSnapshots"][PLAN]["meta"]["sections"]["hourly"] = {"status": "unsupported"}
        raw["recaps"][PLAN]["hourly"] = {"status": "unsupported"}
        _write_dashboard(path, raw, mtime=clock().timestamp())
        snap = new_engine().snapshot(plan_id=PLAN)
        assert not fake.calls and snap["cache_source"] == "dashboard" and snap["complete"]
        assert engine.cache_path.read_bytes() == before
        baseline = json.loads(engine.dashboard_cache_path.read_text(encoding="utf-8"))["data"]
        assert baseline["heat_groups"] == {k: {"cost": g["cost"]} for k, g in snap["heat_groups"].items()}
        assert "heat_tasks" not in baseline and "videos" not in baseline
        assert snap["deltas"]["prev_snapshot_at"] == previous["snapshot_at"]
        previous = snap
    fresh = new_engine().snapshot(plan_id=PLAN, fresh=True)
    assert fresh["deltas"]["prev_snapshot_at"] == direct["snapshot_at"]
    assert fake.calls and not fake.executed()


def test_old_dashboard_cache_is_not_direct_baseline(tmp_path, clock, fake):
    engine = make_engine(tmp_path, fake, clock)
    engine.snapshot(plan_id=PLAN, fresh=True)
    cache = json.loads(engine.cache_path.read_text(encoding="utf-8"))
    cache["data"].update(from_cache=True, cache_source="dashboard")
    engine.cache_path.write_text(json.dumps(cache), encoding="utf-8")
    clock.at += timedelta(seconds=1)
    assert engine.snapshot(plan_id=PLAN, fresh=True)["deltas"]["prev_snapshot_at"] is None


def test_reapprove_rechecks_budget_after_preview(rig, monkeypatch):
    replay(rig, {"platformWrites": 0, "plan": {"id": PLAN, "scene": "uni"}})
    engine = rig.engine
    original = engine._write_lock
    before = set(engine.plans_dir.iterdir())

    @contextmanager
    def race(pid):
        with original(pid):
            # 网络预览时，另一个审批已用完本场额度。
            cap = engine.limits["budgets"]["session_added_budget_cap_yuan"]
            monkeypatch.setattr(engine, "session_added", lambda: cap)
            yield

    monkeypatch.setattr(engine, "_write_lock", race)
    with pytest.raises(qc.EngineError) as exc:
        engine.reapprove("Q89", rig.store)
    assert exc.value.code == qc.EXIT_LIMIT_REJECTED
    assert exc.value.extra["violations"] == ["session_budget_cap"]
    assert set(engine.plans_dir.iterdir()) == before and not rig.store.group_items("retry-Q89")
    assert len(rig.fake.executed()) == 2


def test_older_dashboard_cannot_replace_newer_dashboard_after_restart(tmp_path, fake, clock):
    path = tmp_path / "live.json"
    _write_dashboard(path, combined(clock), mtime=clock().timestamp())
    engine = make_engine(tmp_path, fake, clock, dashboard_snapshot_path=path)
    assert engine.snapshot(plan_id=PLAN)["cache_source"] == "dashboard"
    clock.at -= timedelta(seconds=20)
    older = combined(clock)
    clock.at += timedelta(seconds=30)
    _write_dashboard(path, older, mtime=clock().timestamp())
    engine = make_engine(tmp_path, fake, clock, dashboard_snapshot_path=path)
    assert not engine.snapshot(plan_id=PLAN)["from_cache"]
    assert fake.calls and not fake.executed()
