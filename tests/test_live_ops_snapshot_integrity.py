"""看板混合快照与直查基线的隔离。"""
import json
from datetime import timedelta

import pytest

from test_live_ops_engine import PLAN, _write_dashboard, clock, fake, make_engine
from test_live_ops_wave2_snapshot import combined


@pytest.mark.parametrize(("area", "defect"), [
    ("main", {"readToEnd": False}),
    ("main", {"moduleErrors": ["超时"]}),
    ("main", {"filterIds": ["1"]}),
    ("main", {"statsMapMissing": True}),
    ("tasks", {"notes": "异常"}),
    ("tasks", {"statsMissing": True}),
    ("tasks", {"returned": True}),
    ("tasks", {"total": True}),
    ("main", {"status": "error"}),
    ("videos", {"status": "error"}),
    ("hourly", {"status": "error"}),
    ("heating", {"notes": [{"moduleErrors": ["未加载"]}]}),
    ("search", {"filters": {"taskIds": ["1"]}}),
])
def test_invalid_parts_fall_back_to_direct(tmp_path, clock, fake, area, defect):
    path = tmp_path / "live.json"
    engine = make_engine(tmp_path, fake, clock, dashboard_snapshot_path=path)
    raw = combined(clock)
    raw["recaps"][PLAN].setdefault(area, {}).update(defect)
    _write_dashboard(path, raw, mtime=clock().timestamp())
    view = engine.snapshot(plan_id=PLAN)
    assert fake.calls and view["complete"] and not view["from_cache"]
    assert all("--execute" not in args for args in fake.calls)


@pytest.mark.parametrize("defect", ["material", "view", "conflict"])
def test_partial_dashboard_keeps_direct_baseline(tmp_path, clock, fake, defect):
    path = tmp_path / "live.json"
    fake.plan.update(aweme={"id": "222"}, room={"id": "111"})
    engine = make_engine(tmp_path, fake, clock, dashboard_snapshot_path=path)
    direct = engine.snapshot(plan_id=PLAN, fresh=True)
    baseline = engine.cache_path.read_bytes()
    clock.at += timedelta(seconds=90)
    raw = combined(clock)
    detail = raw["recaps"][PLAN]
    if defect == "material":
        detail["tasks"]["missingMaterialIds"] = ["99182753"]
    elif defect == "view":
        raw["planSnapshots"][PLAN]["meta"]["materialsComplete"] = False
    else:
        detail["sections"] = {"heat": {"status": "error"}}
    _write_dashboard(path, raw, mtime=clock().timestamp())
    fake.calls.clear()
    view = engine.snapshot(plan_id=PLAN)
    if defect == "conflict":
        assert fake.calls and not view["from_cache"] and view["complete"]
        assert view["plan"]["overall_cost"] == direct["plan"]["overall_cost"]
    else:
        assert not fake.calls and view["cache_source"] == "dashboard" and not view["complete"]
        assert engine.cache_path.read_bytes() == baseline


def test_partial_cache_cannot_be_used_for_deltas(tmp_path, clock, fake):
    engine = make_engine(tmp_path, fake, clock)
    engine.snapshot(plan_id=PLAN, fresh=True)
    clock.at += timedelta(seconds=1)
    assert engine._previous_snapshot(PLAN)
    cached = json.loads(engine.cache_path.read_text(encoding="utf-8"))
    cached["data"]["complete"] = False
    engine.cache_path.write_text(json.dumps(cached), encoding="utf-8")
    assert engine._previous_snapshot(PLAN) is None
