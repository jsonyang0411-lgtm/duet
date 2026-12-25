import json
import time
from types import SimpleNamespace

import pytest

from src.agent import opening
from src.web import agent_views


@pytest.mark.parametrize("key,code,age,word", [
    ("", "", 10, "平台登录全绿"), ("jst", "login_expired", 10, "补登或切换账号 聚水潭"),
    ("site", "offline", 10, "离线 选款站"), ("", "", 90000, "目录过期"),
    ("dy", "unconfigured", 10, "未配置 抖店/百应")])
def test_checks(tmp_path, key, code, age, word):
    now = time.time()
    s = SimpleNamespace(config={"prm_workspace": str(tmp_path)}, catalog_fresh_hours=24, agent_home=tmp_path)
    (tmp_path/"kb").mkdir()
    (tmp_path/"kb/products.json").write_text(json.dumps(dict(platforms=dict(dy=dict(synced_at=now-age)))))
    calls = []
    row = opening.check(s, lambda k, p: calls.append(p) or (code if p == key else "ok"))
    assert calls == ["dy", "jst", "xhs", "site"]
    assert word in opening.summary(row)
    row["statuses"]["extra"] = "SECRET"
    (tmp_path/opening.RESULT).write_text(json.dumps(row))
    assert "SECRET" not in str(agent_views.opening(s)) + opening.summary(row)
    assert agent_views.opening(s)["statuses"]["site"] == ("offline" if key == "site" else "ok")


def test_desktop_check_finishing_in_same_second(tmp_path):
    """桌面用带毫秒的点击时间判断体检是否完成。"""
    s = SimpleNamespace(agent_home=tmp_path)
    started = 1700000000.125
    completed = started + 0.25
    row = dict(statuses={"dy": "ok"}, checked_at=completed, synced_at=0)
    (tmp_path / opening.RESULT).write_text(json.dumps(row))
    assert agent_views.opening(s)["checked_at"] == completed


def test_daily_and_desktop_request(tmp_path, monkeypatch):
    now = time.mktime((2026, 12, 22, 9, 0, 0, 0, 0, -1))
    calls = []
    monkeypatch.setattr(opening, "check", lambda s, clock: calls.append(1) or
                        dict(statuses={"jst":"login_expired"}, checked_at=clock(), synced_at=0, stale=True))
    told = []
    w = SimpleNamespace(settings=SimpleNamespace(agent_home=tmp_path), stopping=False, admin_ref="a", clock=lambda: now,
                        pipeline=None, tell=told.append, _in_flight_probes=set(), _submit_task=lambda fn,*a,**kw: fn())
    opening.tick(w)
    opening.tick(w)
    assert calls == [1] and "补登" in told[0]
    (tmp_path/opening.REQUEST).touch()
    opening.tick(w)
    assert len(calls) == 2 and len(told) == 1


def test_read_only_cli_checks_both_dy_sessions(tmp_path, monkeypatch):
    from contextlib import nullcontext
    from src.agent import settings
    from src.prm import platforms
    cfg = dict(node="fake", dirs=dict(dy="dy", jst="jst", xhs="xhs"), dy_expect_shop_id="fake",
               jst_expect_uid="sub")
    s = SimpleNamespace(config={}, home=tmp_path)
    worker = SimpleNamespace(platforms=platforms, DEFAULTS={}, HOME_DIR=tmp_path)
    monkeypatch.setattr(settings, "load_module", lambda *args: worker)
    monkeypatch.setattr(platforms, "config", lambda *args: cfg)
    monkeypatch.setattr(platforms, "CliLock", lambda *a, **kw: nullcontext())
    monkeypatch.setattr(platforms, "cli_env", lambda cfg: {})
    calls = []

    def run(argv, directory, timeout, **kw):
        calls.append(argv)
        assert "--execute" not in argv and timeout <= (8 if directory == "dy" else 4)
        code = 77 if "--site=fxg,buyin" in argv else None if directory == "xhs" else 0
        return SimpleNamespace(exit_code=code, stopped=False, error=None)
    monkeypatch.setattr(platforms, "run_cli", run)
    assert opening.probe(s, "dy") == "login_expired"
    assert len(calls) == 1
    assert calls[0][2:] == ["session", "identity", "--site=fxg,buyin", "--no-open", "--expect-shop-id=fake"]
    assert opening.probe(s, "jst") == "ok" and "--expect-uid=sub" in calls[-1]
    assert opening.probe(s, "xhs") == "offline"
    cfg["jst_expect_uid"] = ""
    assert opening.probe(s, "jst") == "unconfigured" and len(calls) == 3


def test_morning_only_uses_current_summary(tmp_path, monkeypatch):
    import threading
    from src.agent import pipeline_worker
    now = time.mktime((2026, 12, 22, 9, 0, 0, 0, 0, -1))
    watch = SimpleNamespace(settings=SimpleNamespace(agent_home=tmp_path), _state_lock=threading.Lock(),
                            state={}, proposals=None)
    worker = SimpleNamespace(deals=None, watch=watch, clock=lambda: now)
    monkeypatch.setattr(pipeline_worker.briefing, "render", lambda *a: "今日事项")
    row = dict(statuses=dict.fromkeys(opening.NAMES, "ok"), checked_at=now-30, stale=False, uid="SECRET")
    (tmp_path/opening.RESULT).write_text(json.dumps(row))
    report = pipeline_worker.Worker.report
    assert report(worker, "morning") == "🟢 平台登录全绿\n今日事项"
    assert report(worker, "evening") == "今日事项"
    now += 86400
    assert report(worker, "morning") == "今日事项"
