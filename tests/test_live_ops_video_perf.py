"""离线验收素材专查、场景缓存隔离和命令耗时。"""

import json
import subprocess
import sys
from datetime import timedelta

import pytest

from src.live_ops import trace
from test_live_ops_engine import (
    PLAN, REAL_VIDEOS, TOOLS, VIDEO, Clock, RealQc, _dashboard_payload,
    _uni_roi_plan, _write_dashboard, make_engine, qc,
)
from test_live_ops_v2_adoption import rig  # noqa: F401


def test_advisor_fresh_videos_never_loads_six_tables(rig):
    rig.fake.plan = _uni_roi_plan()
    result = rig.advisor.registry.call(rig.advisor.ctx, "live_videos", {"fresh": True, "scene": "overall"})
    assert not result.error and VIDEO in result.text
    assert [c[3] for c in rig.fake.calls] == ["uni-live-campaigns", "plan-live-videos"]
    assert not rig.fake.executed()


@pytest.mark.parametrize("scene", ["uni", "overall"])
def test_video_read_only_queries_plan_and_materials(tmp_path, scene):
    fake, clock = RealQc(), Clock()
    if scene == "overall":
        fake.plan = _uni_roi_plan()
    fake.tables["plan-live-videos"] = [dict(REAL_VIDEOS[0], uploadTime="2026-12-07 11:50")]
    engine = make_engine(tmp_path, fake, clock)
    original = engine.snapshot(fresh=True)
    baseline = engine.cache_path.read_bytes()
    args = next(c for c in fake.calls if c[3] == "plan-live-videos")
    fake.calls.clear()

    assert engine.videos(scene=scene, plan_id=PLAN) == original["videos"]
    assert engine.snapshot(scene=scene, plan_id=PLAN)["cache_source"] == "engine"
    assert not fake.calls
    assert engine.snapshot(scene=scene)["cache_source"] == "engine"
    assert [c[3] for c in fake.calls] == ["uni-live-campaigns"]

    for fresh in (True, False):
        if not fresh:
            clock.at += timedelta(seconds=25)
        fake.calls.clear()
        rows = engine.videos(fresh=fresh, scene=scene)
        assert rows == original["videos"] and rows[0]["upload_time"] == "2026-12-07 11:50"
        assert [c[3] for c in fake.calls] == ["uni-live-campaigns", "plan-live-videos"]
        assert fake.calls[-1] == args and ("--metrics" in args) == (scene == "overall")
        assert engine.cache_path.read_bytes() == baseline and not fake.executed()


def test_dashboard_videos_respect_target_without_updating_baseline(tmp_path):
    fake, clock = RealQc(), Clock()
    dash = tmp_path / "dashboard.json"
    payload = _dashboard_payload()
    payload["plan"] = _uni_roi_plan()
    payload["videos"][0]["title"] = "看板标题"
    _write_dashboard(dash, payload, mtime=clock().timestamp())
    engine = make_engine(tmp_path, fake, clock, dashboard_snapshot_path=str(dash))
    rows = engine.videos(scene="overall", plan_id=PLAN)
    assert rows[0]["material_id"] == VIDEO and rows[0]["title"] == "看板标题"
    assert not fake.calls and not engine.cache_path.exists() and not engine._index_path().exists()
    assert engine.snapshot(scene="overall", plan_id=PLAN)["cache_source"] == "dashboard"
    assert not fake.calls
    # 模拟同 ID 不同场景，既不能复用引擎缓存，也不能复用看板。
    assert engine.videos(scene="uni", plan_id=PLAN)[0]["title"] != "看板标题"
    assert [c[3] for c in fake.calls] == ["uni-live-campaigns", "plan-live-videos"]


def test_scene_only_never_uses_cached_plan_to_break_a_tie(tmp_path):
    fake = RealQc()
    fake.plan = _uni_roi_plan()
    second = "1823456790"
    engine = make_engine(tmp_path, fake, Clock())
    engine.snapshot(fresh=True)
    fake.calls.clear()
    fake.tables["uni-live-campaigns"] = [fake.plan, dict(fake.plan, id=second)]
    for read in (engine.snapshot, engine.videos):
        with pytest.raises(qc.EngineError, match="在投大计划有 2 个"):
            read(scene="overall")
    assert [c[3] for c in fake.calls] == ["uni-live-campaigns"] * 2
    fake.tables["uni-live-campaigns"] = [dict(fake.plan, id=second)]
    fake.calls.clear()
    engine.videos(scene="overall")
    assert [c[3] for c in fake.calls] == ["uni-live-campaigns", "plan-live-videos"]
    assert fake.calls[-1][4:6] == ["--id", second]


def test_failed_materials_are_not_cached_as_an_empty_list(tmp_path):
    fake = RealQc()

    def fail_materials(argv):
        if argv[3] == "plan-live-videos":
            return qc.DyResult(1, None, "模拟断连")
        return fake(argv)

    engine = make_engine(tmp_path, fail_materials, Clock())
    assert engine.snapshot()["problems"]
    with pytest.raises(qc.EngineError, match="plan-live-videos"):
        engine.videos()
    engine.runner = fake
    assert engine.videos()[0]["material_id"] == VIDEO


def test_trace_includes_each_cli_exit_but_not_arguments(tmp_path):
    fake = RealQc()
    engine = make_engine(tmp_path, fake, Clock())
    with trace.bind(engine.workspace) as tid, trace.span("tool", name="live_doctor"):
        assert engine.doctor()[1] == 0
        fake.read_code = qc.EXIT_LOGIN_EXPIRED
        with pytest.raises(qc.EngineError):
            engine.videos(fresh=True, plan_id=PLAN)
    content = (engine.workspace / "logs" / trace.LOG_NAME).read_text(encoding="utf-8")
    assert engine.limits["account"]["expect_aavid"] not in content and "--id" not in content
    *events, parent = [json.loads(line) for line in content.splitlines()]
    assert [(e["name"], e["exit_code"], e["ok"]) for e in events] == [
        ("doctor", 0, True), ("uni-live-campaigns", 0, True), ("uni-live-campaigns", qc.EXIT_LOGIN_EXPIRED, False)]
    assert all(e["stage"] == "cli" and e["trace_id"] == tid and e["parent"] == parent["span"]
               and not e["execute"] and e["ms"] >= 0 for e in events)


def test_direct_engine_has_no_dependency_on_repository_imports(tmp_path):
    result = subprocess.run([sys.executable, "-I", str(TOOLS / "qc_engine.py"), "--workspace", str(tmp_path), "ledger"],
                            cwd=tmp_path, capture_output=True)
    assert result.returncode == qc.EXIT_USAGE
    assert json.loads(result.stdout)["error"] == "USAGE_ERROR"
