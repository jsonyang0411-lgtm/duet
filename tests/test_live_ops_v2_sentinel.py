"""LiveOps v2 M3 离线测试：主动哨兵（sentinel.py）、全平台只读体检（health_watch.py）与后台线程集成。

全部离线：千川命令行用 ``RealQc`` / ``FakeQc``，平台命令行与锁用替身，模型不启动；不写真实账号或密钥。
"""

from __future__ import annotations

import copy
import json
import os
import time
from datetime import datetime, timedelta, timezone
from pathlib import Path

import pytest

from src.live_ops import health_watch as hw
from src.live_ops import settings as live_settings
from src.live_ops.sentinel import Sentinel
from src.live_ops.store import LiveStore
from src.live_ops.watch import LiveWatch
from test_live_ops_engine import APPROVER, CUSTOM, HOST, LIMITS, NOBID, PLAN, Clock, RealQc, _real_task
from test_live_ops_v2_watch import GROUP_REF, FakeClient, FakeRelay, private_file


class Rig:
    pass


@pytest.fixture
def rig(tmp_path, monkeypatch):
    home = tmp_path / "home"
    (home / "agent").mkdir(parents=True)
    key = home / "key"
    key.write_text("sk-test-not-real\n", encoding="utf-8")
    ws = tmp_path / "live-ops-workspace"
    ws.mkdir()
    (ws / "limits.json").write_text(json.dumps(LIMITS), encoding="utf-8")
    config = {
        "relay_url": "http://127.0.0.1:8790", "token": "invented",
        "platforms": {"dy": str(tmp_path / "dy"), "xhs": str(tmp_path / "xhs"), "jst": str(tmp_path / "jst"),
                      "node_bin": "/fake/node"},
        "agent": {"provider": {"protocol": "openai", "base_url": "https://api.deepseek.com",
                               "model": "deepseek-flash", "key_file": str(key)}},
        "live_ops": {"workspace": str(ws), "chat_name": "直播投放专群"},
    }
    (home / "config.json").write_text(json.dumps(config), encoding="utf-8")
    (home / "agent" / "watch.json").write_text(json.dumps(
        {"marks": {GROUP_REF: {"scope": "ignore", "scope_at": 1_800_000_000.0}}}))
    monkeypatch.setenv("CLAUDE_RELAY_HOME", str(home))
    settings = live_settings.load(home / "config.json")
    fake = RealQc()
    clock = Clock()
    wall = type("Wall", (), {"t": 1_800_000_000.0, "__call__": lambda self: self.t})()
    engine = live_settings.load_qc_engine().Engine(ws, copy.deepcopy(LIMITS), fake, now=clock, hostname=lambda: HOST)
    store = LiveStore(ws, now=lambda: clock().timestamp())
    sent = []
    r = Rig()
    r.settings, r.fake, r.clock, r.wall, r.engine, r.store, r.home, r.ws = (
        settings, fake, clock, wall, engine, store, home, ws)
    r.notify = lambda text, files=(): sent.append((text, list(files or [])))
    r.sent = sent
    r.sentinel = Sentinel(settings, engine, store, r.notify, clock=wall)
    yield r
    store.close()


def advance(rig, seconds):
    rig.clock.at += timedelta(seconds=seconds)
    rig.wall.t += seconds


def nobid_task(cost=26.0, orders=0, name="叠投-爵士-100-1h"):
    return _real_task(NOBID, name, "nobid", cost, orders, 100)


# ---- 开播前体检与 5 分钟二次确认观察期 ----------------------------------------------------------------------------------

def test_pre_live_check_only_alerts_on_problem_once_a_day(rig):
    rig.clock.at = rig.clock.at.replace(hour=9, minute=29)
    rig.sentinel.tick()
    assert not any("开播前体检" in t for t, _ in rig.sent)
    rig.clock.at = rig.clock.at.replace(hour=9, minute=31)
    rig.fake.read_code = 77
    rig.sentinel.tick()
    assert sum("开播前体检有问题" in t for t, _ in rig.sent) == 1
    rig.fake.read_code = 0
    rig.sentinel.tick()
    assert sum("开播前体检有问题" in t for t, _ in rig.sent) == 1   # 每天只查一次


def test_stop_loss_five_minute_confirm_and_order_clears_watch(rig):
    rig.fake.tasks = {NOBID: nobid_task(26.0, 0)}
    rig.sentinel.tick()
    assert NOBID in rig.sentinel.state["nobid_watch"]
    assert rig.store.pending() == [] and not any("止损预警" in t for t, _ in rig.sent)  # 首次过线只进观察期
    advance(rig, 200)
    rig.sentinel.tick()
    assert rig.store.pending() == []
    advance(rig, 101)
    rig.sentinel.tick()
    pending = rig.store.pending()
    assert len(pending) == 1 and pending[0]["action"] == "heat_stop"
    alerts = [t for t, _ in rig.sent if "止损预警" in t]
    assert len(alerts) == 1 and "满 300s 二次确认仍 0 单" in alerts[0]
    advance(rig, 60)
    rig.sentinel.tick()
    assert sum("止损预警" in t for t, _ in rig.sent) == 1    # 冷却期内不重复推

    # 出单立即清除观察记录；再次 0 单重新计时
    rig2 = copy.deepcopy(rig.sentinel.state["nobid_watch"])
    rig.fake.tasks = {NOBID: nobid_task(26.0, 0)}
    rig.sentinel.state["nobid_watch"] = {}
    rig.sentinel.state["cooldowns"] = {}
    rig.sentinel.tick()
    advance(rig, 200)
    rig.fake.tasks[NOBID]["metrics"]["total_pay_order_count_for_roi2_assist"]["value"] = 1
    rig.sentinel.tick()
    assert rig.sentinel.state["nobid_watch"] == {}
    rig.fake.tasks[NOBID]["metrics"]["total_pay_order_count_for_roi2_assist"]["value"] = 0
    rig.sentinel.tick()
    assert NOBID in rig.sentinel.state["nobid_watch"] and rig2 is not None


def test_dual_threshold_pudi_30_vs_nobid_25(rig):
    pudi = "90123701"
    rig.fake.tasks = {
        NOBID: nobid_task(26.0, 0, "叠投-爵士-100-1h"),
        pudi: _real_task(pudi, "铺底-短檐-100-2h", "nobid", 26.0, 0, 100),
    }
    rig.sentinel.tick()
    advance(rig, 301)
    rig.sentinel.tick()
    assert [r["plan_id"] for r in rig.store.pending()] == ["Q1"]
    assert rig.store.get("Q1")["card_text"].find(NOBID) >= 0
    # 铺底花到 ¥30 才触发
    rig.fake.tasks[pudi]["metrics"]["stat_cost_for_roi2_assist"]["value"] = 30.0
    rig.sentinel.tick()
    advance(rig, 301)
    rig.sentinel.tick()
    assert rig.store.get("Q1") is not None and rig.store.get("Q2") is not None
    assert rig.store.get("Q2")["action"] == "heat_stop" and pudi in rig.store.get("Q2")["card_text"]


# ---- 控本低预算跳过已暂停、15 分钟三表战报、熔断与下播归档 ----------------------------------------------------------------

def test_low_budget_skips_paused_and_ended_custom_tasks(rig):
    rig.fake.tasks = {
        CUSTOM: _real_task(CUSTOM, "控本-在跑-200", "custom", 170, 3, 200, bid=30),
        "90123711": _real_task("90123711", "控本-暂停-200", "custom", 195, 3, 200, bid=30, group="paused"),
        "90123712": _real_task("90123712", "控本-结束-200", "custom", 195, 3, 200, bid=30, group="ended"),
        NOBID: nobid_task(10.0, 1),
    }
    rig.sentinel.tick()
    alerts = [t for t, _ in rig.sent if "预算只剩" in t]
    assert len(alerts) == 1 and "#1" in alerts[0] and "已花 ¥170 / ¥200" in alerts[0]


def test_report_every_15_min_with_png_and_stops_off_air(rig):
    rig.fake.tasks = {NOBID: nobid_task(10.0, 1)}
    rig.sentinel.tick()
    assert len(rig.sent) == 1 and len(rig.sent[0][1]) == 1 and rig.sent[0][1][0].endswith(".png")
    advance(rig, 600)
    rig.sentinel.tick()
    assert len(rig.sent) == 1
    advance(rig, 301)
    rig.sentinel.tick()
    assert len(rig.sent) == 2
    rig.fake.plan["status"] = {"deliveryTypeName": "LiveRoomOff", "delivery": "直播间未开播"}
    advance(rig, 901)
    rig.sentinel.tick()
    assert len(rig.sent) == 2                                # 下播即停周期战报


@pytest.mark.parametrize("code", [76, 77, 79])
def test_urgent_wall_pause_blocks_commit_and_recovers(rig, code):
    rig.fake.tasks = {NOBID: nobid_task(10.0, 1)}
    plan = rig.engine.prepare("heat_start", {"mode": "nobid", "budget": 100, "duration": 1, "videos": ["74123456789"]})
    rig.fake.read_code = code
    rig.sentinel.tick()
    pause = json.loads((rig.ws / ".locks" / "write_pause.json").read_text())
    assert pause["code"] == code and rig.sentinel.state["paused_until"] == rig.wall.t + 300
    with pytest.raises(Exception) as caught:
        rig.engine.commit(plan["plan_id"], plan["digest"], APPROVER)
    assert caught.value.code == code and rig.fake.executed() == []
    advance(rig, 100)
    rig.fake.calls.clear()
    rig.sentinel.tick()
    assert rig.fake.calls == []                              # 暂停期内不读平台
    advance(rig, 201)
    rig.fake.read_code = 0
    rig.sentinel.tick()
    assert not (rig.ws / ".locks" / "write_pause.json").exists()
    assert any("千川恢复正常" in t for t, _ in rig.sent)


def test_normal_read_failure_alerts_only_after_two_rounds(rig):
    rig.sentinel.state["doctor_day"] = "2026-12-08"           # 跳过开播前体检，单测巡检两轮失败规则
    rig.fake.read_code = 1
    rig.sentinel.tick()
    assert rig.sent == []
    rig.sentinel.tick()
    assert len(rig.sent) == 1 and "连续 2 轮读不到" in rig.sent[0][0]


@pytest.mark.parametrize(("stderr", "expected"), [
    ("[IDENTITY_UNVERIFIABLE] failed ([HTTP_STATUS] 巨量千川 identity precheck: HTTP 403 — secret)", "账号校验被拒"),
    ("[NO_SITE_TAB] no 巨量千川 tab secret", "未找到千川投放页"),
    ("[IDENTITY_UNVERIFIABLE] secret HTTP 403", "没有结构化回包"),
    ("[HTTP_STATUS] unrelated HTTP 403 secret", "没有结构化回包"),
])
def test_read_failure_explains_only_known_errors_and_uses_bound_port(rig, stderr, expected):
    rig.engine.limits["account"]["cdp_endpoint"] = "ws://127.0.0.1:9333/private"
    sentinel = Sentinel(rig.settings, rig.engine, rig.store, rig.notify, clock=rig.wall)
    sentinel.state["doctor_day"] = "2026-12-08"
    failure = sentinel.qc.DyResult(1, None, stderr)
    rig.engine.runner = lambda argv: failure
    for _ in range(3):
        sentinel.tick()
    assert len(rig.sent) == 1
    text = rig.sent[0][0]
    assert expected in text and "9333" in text
    assert not any(word in text for word in ("9224", "private", "secret", "登录过期"))
    assert not sentinel.pause_path.exists()
    assert sentinel.qc.cli_failure(failure, "execute").extra["category"] == "parse"


@pytest.mark.parametrize(("tab", "code", "hint"), [("none", 1, "未找到千川投放页"), ("login-page", 77, "登录页")])
def test_doctor_distinguishes_missing_tab_from_login_page(rig, tab, code, hint):
    rig.engine.runner = lambda argv: rig.sentinel.qc.DyResult(0, {"sites": [{"tab": tab}]})
    report, actual = rig.engine.doctor()
    assert actual == code and hint in report["problems"][0] and not report["account_verified"]


def test_offline_archive_after_15_minutes_once(rig, private_file):
    rig.fake.tasks = {NOBID: nobid_task(10.0, 2)}
    rig.sentinel.tick()
    rig.sent.clear()
    rig.fake.plan["status"] = {"deliveryTypeName": "LiveRoomOff", "delivery": "直播间未开播"}
    rig.sentinel.tick()
    advance(rig, 899)
    rig.sentinel.tick()
    assert not any("plan-roi-log" in call for call in rig.fake.calls)
    assert not (rig.ws / "sessions" / "2026-12-08-summary.md").exists()
    advance(rig, 2)
    rig.sentinel.tick()
    summary = rig.ws / "sessions" / "2026-12-08-summary.md"
    assert summary.is_file() and "直播投放复盘" in summary.read_text(encoding="utf-8")
    assert len(rig.sent) == 1 and "下播复盘" in rig.sent[0][0]
    advance(rig, 1200)
    rig.sentinel.tick()
    assert len(rig.sent) == 1 and rig.sentinel.state["session"] is None
    log_call, = [call for call in rig.fake.calls if "plan-roi-log" in call]
    assert "--execute" not in log_call and log_call[log_call.index("--id") + 1] == PLAN
    path = rig.ws / "sentinel_state.json"
    private_file(path)
    assert json.loads(path.read_text(encoding="utf-8"))["session"] is None


# ---- 全平台只读掉线体检 -----------------------------------------------------------------------------------------------

class FakePlatforms:
    def __init__(self, rig, monkeypatch):
        self.busy = False
        self.stops = {"dy": None, "xhs": None}
        self.jst_code = 0
        self.checked = []

        class Lock:
            def __init__(self, path, wait=0):
                pass

            def __enter__(self):
                if self.outer.busy:
                    raise TimeoutError("lock busy")
                return self

            def __exit__(self, *a):
                return False

        Lock.outer = self
        monkeypatch.setattr(hw.platforms, "CliLock", Lock)
        monkeypatch.setattr(hw.platforms, "config", lambda raw: {
            "dirs": {"dy": Path("/dy"), "xhs": Path("/xhs"), "jst": Path("/jst")},
            "node": "/fake/node", "dy_expect_shop_id": "12345678", "jst_expect_uid": "88001",
            "preview_timeout_sec": 60})
        monkeypatch.setattr(hw.platforms, "login_check", self._login_check)
        monkeypatch.setattr(hw.platforms, "samples_mine_argv", lambda cfg: ["/fake/node", "bin/jst.mjs", "samples", "--mine"])
        monkeypatch.setattr(hw.platforms, "cli_env", lambda cfg: {})
        monkeypatch.setattr(hw.platforms, "run_cli", self._run_cli)
        monkeypatch.setattr(hw.platforms, "parse_json", lambda text: json.loads(text) if text else {})

    def _login_check(self, cfg, sleep=None):
        self.checked.append("dy/xhs")
        return {"platforms": {k: {"stopped": v} for k, v in self.stops.items()}}

    def _run_cli(self, argv, cwd, **kw):
        assert "--execute" not in argv
        self.checked.append("jst")
        return type("Run", (), {"exit_code": self.jst_code, "stdout": '{"rows": []}' if self.jst_code == 0 else "",
                                "stderr": "登录失效" if self.jst_code else "", "error": "", "stopped": ""})()


def test_health_watch_transitions_lock_busy_quiet_hours_and_recovery(rig, monkeypatch):
    plat = FakePlatforms(rig, monkeypatch)
    notices = []
    health = hw.HealthWatch(rig.settings, rig.engine, lambda target, text: notices.append((target, text)),
                            live_chat_ref=GROUP_REF, clock=rig.wall)
    health.tick()
    assert notices == [] and plat.checked == ["dy/xhs", "jst"]
    # 锁忙跳过本轮：不探测、不报警、也不把已有异常误报恢复
    plat.busy = True
    plat.stops["dy"] = {"verdict": "login", "exit_code": 77, "message": "登录失效"}
    health.tick()
    assert notices == [] and plat.checked == ["dy/xhs", "jst"]
    # 锁释放后抖店掉线：立刻通知管理员
    plat.busy = False
    health.tick()
    assert notices[-1][0] == "admin" and "抖店异常：登录失效" in notices[-1][1]
    count = len(notices)
    health.tick()
    assert len(notices) == count                             # 未恢复不刷屏
    advance(rig, 4 * 3600 + 1)
    health.tick()
    assert len(notices) == count + 1 and "还没恢复" in notices[-1][1]
    # 夜间 23:00–08:00 静默，08:00 顺延补发
    plat.stops["xhs"] = {"verdict": "wall", "exit_code": 76, "message": "验证码"}
    rig.wall.t = rig.clock.at.replace(hour=23, minute=30).timestamp()
    health.tick()
    assert len(notices) == count + 1
    rig.wall.t = rig.clock.at.replace(hour=8, minute=0).timestamp() + 86400
    health.tick()
    assert "小红书千帆" in notices[-1][1]
    # 恢复立即通知（不受静默限制）
    plat.stops = {"dy": None, "xhs": None}
    rig.wall.t = rig.clock.at.replace(hour=23, minute=40).timestamp() + 86400
    health.tick()
    assert any("已恢复" in t for _, t in notices[-2:])


def test_health_watch_ignore_expiry_and_live_target(rig, monkeypatch):
    FakePlatforms(rig, monkeypatch)
    notices = []
    rig.settings.health_notify_target = "live"
    (rig.home / "agent" / "watch.json").write_text(json.dumps(
        {"marks": {GROUP_REF: {"scope": "ignore", "scope_at": rig.wall.t - 28 * 86400}}}))
    health = hw.HealthWatch(rig.settings, rig.engine, lambda target, text: notices.append((target, text)),
                            live_chat_ref=GROUP_REF, clock=rig.wall)
    health.tick()
    assert notices and notices[-1][0] == "live" and "还剩 2.0 天到期" in notices[-1][1]
    # 续期后恢复
    (rig.home / "agent" / "watch.json").write_text(json.dumps(
        {"marks": {GROUP_REF: {"scope": "ignore", "scope_at": rig.wall.t}}}))
    health.tick()
    assert "直播群忽略标记已恢复" in notices[-1][1]


# ---- 后台线程集成与 Windows 脚本 ---------------------------------------------------------------------------------------

def test_live_watch_background_threads_integrated(rig):
    relay = FakeRelay()
    watch = LiveWatch(rig.settings, rig.engine, rig.store, relay=relay, client=FakeClient(),
                      clock=rig.wall, mono=rig.wall, start_advisor=True, start_background=True)
    # start() 完成 live_chat_ref 解析前不抢跑后台线程，避免首轮漏检直播群 ignore 或启动失败泄露线程
    assert watch._bg_threads == []
    watch.start()
    try:
        assert watch.health.live_chat_ref == GROUP_REF
        assert len(watch._bg_threads) == 2 and all(t.is_alive() for t in watch._bg_threads)
    finally:
        watch.stop()
    assert all(not t.is_alive() for t in watch._bg_threads)


def test_sentinel_poll_reuses_dashboard_when_configured(rig, tmp_path):
    seen_calls = []
    orig_snapshot = rig.engine.snapshot

    def spy_snapshot(fresh=False, plan_id=None, png=None, scene=None):
        seen_calls.append((fresh, png))
        return orig_snapshot(fresh=fresh, plan_id=plan_id, png=png, scene=scene)

    rig.engine.snapshot = spy_snapshot
    rig.settings.dashboard_snapshot_path = ""
    sent = Sentinel(rig.settings, rig.engine, rig.store, lambda t, f: None, clock=rig.wall)
    sent.state["doctor_day"] = rig.engine.day()
    sent.tick()
    assert seen_calls[0] == (True, None)

    seen_calls.clear()
    rig.settings.dashboard_snapshot_path = str(tmp_path / "dash.json")
    sent.tick()
    assert seen_calls[0] == (False, None)


def test_sentinel_end_to_end_with_real_dashboard_format(rig, tmp_path):
    dash = tmp_path / "latest.json"
    rig.settings.dashboard_snapshot_path = str(dash)
    rig.engine.dashboard_snapshot_path = str(dash)
    rig.engine.dashboard_max_age_sec = 150.0
    rig.engine.limits["sentinel"]["nobid_confirm_sec"] = 300
    rig.engine.limits["sentinel"]["nobid_stop_cost_yuan"] = 25.0
    rig.engine.limits["sentinel"]["pudi_stop_cost_yuan"] = 30.0
    rig.engine.limits["sentinel"]["report_interval_min"] = 999

    def write_dash(delivery="投放中", room="Living", dietou_cost=26.0, paused_nobid_cost=40.0):
        now_ts = rig.engine.now().timestamp()
        iso = datetime.fromtimestamp(now_ts - 15, timezone.utc).strftime("%Y-%m-%dT%H:%M:%S.000Z")
        payload = {
            "meta": {"day": "2026-12-08", "updatedAt": iso, "updatedTime": "16:15:00",
                     "planId": PLAN, "planName": "主计划", "deliveryStatus": delivery,
                     "roomStatus": room, "roi2Goal": 13.2},
            "overviewRows": [
                {"label": "总达成（整体）", "cost": 1000, "ord": 50, "gmv": 9000, "netRoi": 7.5, "highlight": "total"},
                {"label": "主计划达成（大计划自己）", "cost": 400, "ord": 30, "gmv": 6000, "netRoi": 14.0, "highlight": "main"},
            ],
            "videoMain": [], "videoAssist": [],
            "chase": {
                "dieTou": {
                    "running": [{"id": NOBID, "category": "叠投", "name": "叠投-爵士-100-1h",
                                 "status": "调控中", "isRunning": True, "roiGoal": None, "budget": 100,
                                 "startTime": "16:00", "endTime": "17:00", "cost": dietou_cost,
                                 "ord": 0, "gmv": 0, "roi": 0, "nroi": 0}],
                    "ended": [{"id": "90123999", "category": "叠投", "name": "叠投-已暂停-100-1h",
                               "status": "已暂停", "isRunning": False, "roiGoal": None, "budget": 100,
                               "startTime": "16:00", "endTime": "17:00", "cost": paused_nobid_cost,
                               "ord": 0, "gmv": 0, "roi": 0, "nroi": 0}],
                },
                "liveHeat": {"running": [], "ended": []},
                "puDi": {"running": [], "ended": []},
                "kongBen": {
                    "running": [],
                    "ended": [{"id": CUSTOM, "category": "控本", "name": "控本-已暂停",
                               "status": "已暂停", "isRunning": False, "roiGoal": 3.5, "budget": 100,
                               "cost": 95.0, "ord": 0, "gmv": 0, "roi": 0, "nroi": 0}],
                },
                "boost": [], "search": [],
            },
        }
        account = rig.engine.limits["account"]
        payload["meta"].update(complete=True, aavid=account["expect_aavid"], shopId=account["expect_shop_id"])
        payload["plans"] = {"heating": []}
        dash.write_text(json.dumps(payload, ensure_ascii=False), encoding="utf-8")
        os.utime(dash, (now_ts - 15, now_ts - 15))

    notices = []
    sent = Sentinel(rig.settings, rig.engine, rig.store, lambda t, f: notices.append((t, f)), clock=rig.wall)
    sent.state["doctor_day"] = rig.engine.day()
    write_dash()
    rig.fake.calls.clear()
    sent.tick()
    assert rig.fake.calls == []                                       # 全程复用看板，0 次打千川
    assert list(sent.state["nobid_watch"]) == [NOBID]                 # 已暂停放量与已暂停控本都不误报
    assert not any("预算只剩" in t for t, _ in notices)
    # 推进 5 分钟满确认期：看板依然 0 单 → 走 prepare（直连千川拿基线）出止损卡
    rig.wall.t += 305
    rig.clock.at += timedelta(seconds=305)
    write_dash()
    sent.tick()
    assert any("止损预警" in t and "Q1" in t for t, _ in notices)
    assert rig.fake.executed() == []                                  # 哨兵绝不 --execute
    # 切未开播并满 15 分钟 → 终版归档
    rig.wall.t += 100
    rig.clock.at += timedelta(seconds=100)
    write_dash(delivery="关联直播间未开播", room="Unknown")
    sent.tick()
    assert sent.state["session"]["off_since"] is not None
    rig.wall.t += 905
    rig.clock.at += timedelta(seconds=905)
    write_dash(delivery="关联直播间未开播", room="Unknown")
    sent.tick()
    # 看板报下播，关场现读却在投，不能归档。两边均确认下播后再等完整观察期。
    assert sent.state["session"]["off_since"] is None and not any("下播复盘" in t for t, _ in notices)
    rig.fake.plan["status"] = {"deliveryTypeName": "LiveRoomOff", "delivery": "关联直播间未开播"}
    advance(rig, 35)  # 等上一轮现读的缓存过期
    write_dash(delivery="关联直播间未开播", room="Unknown")
    sent.tick()
    assert sent.state["session"]["off_since"] == rig.wall.t
    advance(rig, 905)
    write_dash(delivery="关联直播间未开播", room="Unknown")
    sent.tick()
    assert sent.state["session"] is None and any("下播复盘" in t for t, _ in notices)


def test_windows_scripts_are_crlf():
    for name in ("start-live-ops.cmd", "start-qianchuan-chrome.cmd"):
        raw = (live_settings.ROOT / "tools" / "live_ops" / name).read_bytes()
        assert b"\r\n" in raw and b"\n" not in raw.replace(b"\r\n", b""), name
    doc = (live_settings.ROOT / "tools" / "live_ops" / "DEPLOY-WINDOWS-V2.md").read_text(encoding="utf-8")
    assert "忽略『直播投放专群』" in doc and "--check" in doc and "wxid_" not in doc


# ---- 终审修复回归：哨兵暂停任务移出观察期 & 哨兵并发新卡不被慢轨参谋夹带 ---------------------------------------------------


def test_stop_loss_paused_task_cleared_from_watch(rig):
    rig.fake.tasks = {NOBID: nobid_task(26.0, 0)}
    rig.sentinel.tick()
    assert NOBID in rig.sentinel.state["nobid_watch"]
    advance(rig, 120)
    rig.fake.tasks[NOBID]["status"] = {"code": 5, "group": "paused", "name": "已暂停"}
    rig.sentinel.tick()
    assert rig.sentinel.state["nobid_watch"] == {}              # 已暂停立即移出观察期
    advance(rig, 400)
    rig.fake.tasks[NOBID]["status"] = {"code": 1, "group": "running", "name": "调控中"}
    rig.sentinel.tick()                                         # 恢复在投重新计时，不沿用暂停前时间戳
    assert rig.store.pending() == [] and NOBID in rig.sentinel.state["nobid_watch"]


def test_sentinel_card_during_advisor_turn_not_duplicated_in_reply(rig):
    from src.live_ops.advisor import Advisor
    from test_live_ops_v2_watch import FakeClient, _Reply

    class SentinelDuringChat(FakeClient):
        def chat(self, system, messages, tools, **kwargs):
            out = super().chat(system, messages, tools, **kwargs)
            if out.tool_calls:                                  # 参谋工具出卡前，哨兵先并发登记止损卡 Q1
                rig.fake.tasks[NOBID] = nobid_task(30.0, 0)
                rig.sentinel.state["doctor_day"] = rig.engine.day()
                rig.sentinel.state["nobid_watch"][NOBID] = rig.wall.t - 400
                rig.sentinel.tick()
            return out

    client = SentinelDuringChat()
    client.replies += [
        _Reply("", (("live_prepare_action", {"action": "heat_start", "params": {
            "mode": "nobid", "budget": 100, "duration": 1.5, "videos": ["74123456789"]}}),)),
        _Reply("已出放量待批卡"),
    ]
    advisor = Advisor(rig.settings, rig.engine, rig.store, client=client)
    reply = advisor.ask("出一条放量")
    assert "已出放量待批卡" in reply and "【待审批 Q2｜新建素材追投】" in reply
    assert "【待审批 Q1｜结束素材追投】" not in reply and len(rig.store.pending()) == 2


def test_sentinel_archives_offline_when_default_plan_id_empty(rig):
    rig.engine.limits["account"]["default_live_plan_id"] = ""
    rig.fake.tasks = {NOBID: nobid_task(10.0, 1)}
    rig.sentinel.state["doctor_day"] = rig.engine.day()
    rig.sentinel.state["cooldowns"] = {}
    rig.sentinel.tick()                                       # 开播：自动识别唯一在投大计划并建 session
    assert rig.sentinel.state["session"]["plan_id"] == PLAN
    rig.sent.clear()

    # 下播：在投大计划为 0，仍按 session.plan_id 读到 OFF_STATUS，不报连续读数失败
    rig.fake.plan["status"] = {"deliveryTypeName": "LiveRoomOff", "delivery": "关联直播间未开播"}
    rig.sentinel.tick()
    assert rig.sentinel.state["session"]["off_since"] == rig.wall.t
    assert rig.sentinel.state["fail_streak"] == 0
    assert not any("读不到千川数据" in t for t, _ in rig.sent)

    advance(rig, 901)
    rig.sentinel.tick()
    assert rig.sentinel.state["session"] is None
    assert (rig.ws / "sessions" / "2026-12-08-summary.md").is_file()
    assert any("下播复盘" in t for t, _ in rig.sent)
    assert not any("读不到千川数据" in t for t, _ in rig.sent)


# ---- 同一任务已有关停单：不重复出单、不误报「关停失败」（2026-12-14，Q45 执行成功后 15 秒又报 #6 关停失败） ----

def confirm_over(rig):
    """让 NOBID 过线并满二次确认（首轮进观察期，再过 301 秒复查）。"""
    rig.sentinel.tick()
    advance(rig, 301)
    rig.sentinel.tick()


def stop_alerts(rig):
    return [t for t, _ in rig.sent if "止损预警" in t or "关停" in t or "仍在投" in t]


def test_a_stop_executed_elsewhere_is_not_issued_again_and_not_reported_as_failed(rig):
    rig.fake.tasks = {NOBID: nobid_task(28.66, 0)}
    plan = rig.engine.prepare("heat_stop", {"task": NOBID, "plan_id": PLAN}, source="ai")   # 参谋 / 快轨出的单
    rig.store.register(plan, source="ai")
    done = rig.engine.commit(plan["plan_id"], plan["digest"], APPROVER)
    rig.store.mark(plan["plan_id"], "executed", done)
    assert len(rig.fake.executed()) == 1
    # 千川还没同步：哨兵读到的仍是「在投 0 单」
    confirm_over(rig)
    assert [r["plan_id"] for r in rig.store.pending()] == []           # 没有第二张关停单
    assert stop_alerts(rig) == []                                       # 宽限期内不告警
    assert len(rig.fake.executed()) == 1
    # 过了宽限仍读到在投：只提醒核对，绝不再出单
    advance(rig, 600)
    rig.sentinel.tick()
    alerts = stop_alerts(rig)
    assert len(alerts) == 1 and plan["plan_id"] in alerts[0] and "仍在投" in alerts[0] and "不会再自动出关停单" in alerts[0]
    assert "关停单没出成" not in alerts[0] and rig.store.pending() == []
    advance(rig, 60)
    rig.sentinel.tick()
    assert len(stop_alerts(rig)) == 1                                   # 冷却内不重复
    # 平台同步到「结束」：观察记录清掉，什么都不说
    rig.fake.tasks[NOBID] = _real_task(NOBID, "叠投-爵士-100-1h", "nobid", 28.66, 0, 100, group="ended")
    rig.sentinel.tick()
    assert NOBID not in rig.sentinel.state["nobid_watch"] and len(stop_alerts(rig)) == 1
    assert len(rig.fake.executed()) == 1


def test_after_the_grace_a_fresh_read_that_says_ended_is_silent(rig):
    rig.fake.tasks = {NOBID: nobid_task(28.66, 0)}
    plan = rig.engine.prepare("heat_stop", {"task": NOBID, "plan_id": PLAN}, source="ai")
    rig.engine.commit(plan["plan_id"], plan["digest"], APPROVER)
    advance(rig, 700)                                                   # 已过宽限
    rig.sentinel.tick()                                                 # 快照（还是旧的）仍在投 → 进观察期
    advance(rig, 301)
    real, reads = rig.engine.runner, []

    def runner(argv):                                                   # 快照那次读到在投，哨兵核实那次现读已结束
        if argv[3] == "heat-tasks":
            reads.append(1)
            if len(reads) == 2:
                rig.fake.tasks[NOBID] = _real_task(NOBID, "叠投-爵士-100-1h", "nobid", 28.66, 0, 100, group="ended")
        return real(argv)
    rig.engine.runner = runner
    rig.sentinel.tick()
    assert len(reads) == 2 and stop_alerts(rig) == []
    assert NOBID not in rig.sentinel.state["nobid_watch"]
    assert rig.store.pending() == [] and len(rig.fake.executed()) == 1


def test_a_pending_card_for_the_same_task_blocks_a_second_one_until_it_is_rejected(rig):
    rig.fake.tasks = {NOBID: nobid_task(26.0, 0)}
    rig.sentinel.tick()                                                 # 进观察期
    advance(rig, 200)
    plan = rig.engine.prepare("heat_stop", {"task": NOBID, "plan_id": PLAN}, source="ai")   # 参谋先出了一张，还在有效期
    rig.store.register(plan, source="ai")
    advance(rig, 101)
    rig.sentinel.tick()
    assert [r["plan_id"] for r in rig.store.pending()] == [plan["plan_id"]]   # 只有参谋那一张
    assert stop_alerts(rig) == []
    rig.store.mark(plan["plan_id"], "rejected")
    rig.sentinel.tick()
    pending = rig.store.pending()
    assert len(pending) == 1 and pending[0]["plan_id"] != plan["plan_id"]      # 拒了以后哨兵照常出单
    assert sum("止损预警" in t for t, _ in rig.sent) == 1


def test_a_failed_stop_does_not_block_a_new_card(rig):
    rig.fake.tasks = {NOBID: nobid_task(26.0, 0)}
    plan = rig.engine.prepare("heat_stop", {"task": NOBID, "plan_id": PLAN}, source="ai")
    rig.fake.execute_answer = (0, {"overall": "REFUSED", "executed": False, "platformWrites": 0})
    with pytest.raises(Exception):
        rig.engine.commit(plan["plan_id"], plan["digest"], APPROVER)
    confirm_over(rig)
    assert len(rig.store.pending()) == 1 and sum("止损预警" in t for t, _ in rig.sent) == 1


def _no_change_runner(rig, end_it):
    real = rig.engine.runner

    def runner(argv):
        if argv[3] == "heat-stop" and "--execute" not in argv:
            if end_it:
                rig.fake.tasks[NOBID] = _real_task(NOBID, "叠投-爵士-100-1h", "nobid", 28.66, 0, 100, group="ended")
            return qc_mod().DyResult(0, {"overall": "NO_CHANGE", "executed": False, "platformWrites": 0})
        return real(argv)
    rig.engine.runner = runner


def qc_mod():
    return live_settings.load_qc_engine()


def test_no_change_preview_on_a_task_that_already_ended_is_silent(rig):
    rig.fake.tasks = {NOBID: nobid_task(28.66, 0)}
    _no_change_runner(rig, end_it=True)
    confirm_over(rig)
    assert stop_alerts(rig) == [] and rig.store.pending() == []
    assert NOBID not in rig.sentinel.state["nobid_watch"]


def test_no_change_preview_on_a_task_still_running_asks_to_check_not_failed(rig):
    rig.fake.tasks = {NOBID: nobid_task(28.66, 0)}
    _no_change_runner(rig, end_it=False)
    confirm_over(rig)
    alerts = stop_alerts(rig)
    assert len(alerts) == 1 and "无需变更" in alerts[0] and "仍在投" in alerts[0]
    assert "关停单没出成" not in alerts[0] and "手动处理" not in alerts[0]
    assert rig.store.pending() == [] and rig.fake.executed() == []


def test_engine_stop_plans_lists_every_source_and_its_ledger_state(rig):
    rig.fake.tasks = {NOBID: nobid_task(26.0, 0)}
    a = rig.engine.prepare("heat_stop", {"task": NOBID, "plan_id": PLAN}, source="ai")
    b = rig.engine.prepare("heat_stop", {"task": NOBID, "plan_id": PLAN}, source="sentinel")
    rig.engine.commit(b["plan_id"], b["digest"], APPROVER)
    got = {p["plan_id"]: p["state"] for p in rig.engine.stop_plans(NOBID)}
    assert got == {a["plan_id"]: None, b["plan_id"]: "verified_success"}
    assert rig.engine.stop_plans("90199999") == []


def test_health_watch_takes_each_platforms_own_lock_and_skips_only_the_busy_one(rig, monkeypatch):
    """合并同事 P6 以后平台锁按平台各一把（platforms.cli_lock_path）：体检拿的必须是助手、worker 抢的那几把，
    不是旧的 platform/cli.lock；聚水潭的锁忙只跳过聚水潭，抖店/千帆照常探测。"""
    plat = FakePlatforms(rig, monkeypatch)
    taken, busy = [], set()

    class Lock:
        def __init__(self, path, wait=0):
            self.path = Path(path)

        def __enter__(self):
            if self.path.name in busy:
                raise TimeoutError("lock busy")
            taken.append(self.path.name)
            return self

        def __exit__(self, *a):
            return False

    monkeypatch.setattr(hw.platforms, "CliLock", Lock)
    health = hw.HealthWatch(rig.settings, rig.engine, lambda target, text: None, live_chat_ref=GROUP_REF, clock=rig.wall)
    found = health.probe()
    assert taken == ["cli-dy.lock", "cli-xhs.lock", "cli-jst.lock"] and plat.checked == ["dy/xhs", "jst"]
    assert {"dy", "xhs", "jst"} <= set(found)
    assert all(hw.platforms.cli_lock_path(rig.settings.home, n).name == f"cli-{n}.lock" for n in ("dy", "xhs", "jst"))
    busy.add("cli-jst.lock")
    plat.checked.clear()
    found = health.probe()
    assert plat.checked == ["dy/xhs"] and "jst" not in found and "dy" in found
    busy.clear(); busy.add("cli-xhs.lock")
    plat.checked.clear()
    found = health.probe()
    assert plat.checked == ["jst"] and "dy" not in found and "xhs" not in found and "jst" in found


def test_stale_snapshot_says_zero_orders_but_fresh_read_has_orders_no_card(rig):
    rig.fake.tasks = {NOBID: nobid_task(26.0, 0)}
    rig.sentinel.tick()                                                 # 进观察期
    advance(rig, 301)
    stale = rig.engine.snapshot(fresh=True)                             # 看板旧快照：仍 0 单
    rig.fake.tasks[NOBID]["metrics"]["total_pay_order_count_for_roi2_assist"]["value"] = 2   # 现读已出 2 单
    rig.engine.snapshot = lambda **kwargs: stale
    rig.sentinel.tick()
    assert not any("止损预警" in t for t, _ in rig.sent)
    assert rig.store.pending() == []
    assert NOBID not in rig.sentinel.state["nobid_watch"]
    voided = rig.store.get("Q1")                                        # 已生成的单作废，不能被「确认 Q1」批掉
    assert voided is not None and voided["status"] == "cancelled"
    assert rig.sentinel._prior_stop(NOBID) is None                      # 作废的单不挡后续止损


def test_summary_md_labels_marketing_roi_for_uni_roi_plan(rig):
    """乘方大计划的复盘：ROI 目标写明对照综合营销 ROI；全域计划的复盘行不变。"""
    from test_live_ops_engine import REAL_PLAN, _uni_roi_plan
    rig.fake.plan = _uni_roi_plan()
    snap = rig.engine.snapshot(fresh=True)
    md = rig.sentinel._summary_md({"day": "2026-12-08"}, snap, rig.engine.ledger())
    assert "综合营销 ROI 3.01｜ROI 目标 17.8（对照综合营销 ROI）" in md
    rig.fake.plan = copy.deepcopy(REAL_PLAN)
    md = rig.sentinel._summary_md({"day": "2026-12-08"}, rig.engine.snapshot(fresh=True), rig.engine.ledger())
    assert "综合营销" not in md and "支付 ROI 11.42｜ROI 目标 19.15" in md


def test_overall_pudi_stop_loss_keeps_plan_and_only_proposes(rig):
    rig.fake.plan.update(adlabScene=1, scene="overall")
    rig.fake.tasks = {NOBID: nobid_task(31, 0, "铺底-短檐-100-6h")}
    confirm_over(rig)
    row, = rig.store.pending()
    assert row["source"] == "sentinel" and "乘方·大计划 " + PLAN in row["card_text"]
    assert NOBID in row["card_text"] and not rig.fake.executed()


def test_recap_a08_restart_pause_two_shows_and_repeated_cache(rig):
    from src.live_ops.recap_archive import read_samples, session_dir, versions

    rig.fake.plan.update(aweme={"id": "a", "name": "测试达人"}, room={"id": "111", "statusName": "Living"})
    rig.fake.tasks = {NOBID: nobid_task(6, 1)}
    rig.sentinel.tick()
    session = rig.sentinel.state["session"]
    directory = session_dir(rig.ws, session)
    assert len(list(read_samples(directory))) == 6
    rig.engine.snapshot()
    rig.engine.snapshot()
    assert len(list(read_samples(directory))) == 6
    rig.fake.plan["room"] = {"id": "0", "statusName": "Unknown"}
    rig.fake.plan["status"] = {"deliveryTypeName": "Disable", "delivery": "已暂停"}
    advance(rig, 950)
    rig.sentinel.tick()
    assert session["off_since"] is None
    rig.fake.plan["status"] = {"deliveryTypeName": "LiveRoomOff", "delivery": "未开播"}
    rig.sentinel.tick()
    sent = Sentinel(rig.settings, rig.engine, rig.store, rig.notify, clock=rig.wall)
    assert sent.state["session"]["room"] == "111"
    advance(rig, 60)
    rig.fake.plan["status"] = {"deliveryTypeName": "DeliveryOk"}
    sent.tick()
    assert sent.state["session"]["off_since"] is None and sent.state["session"]["key"] == session["key"]
    for room in ("111", "222"):
        if room == "222":
            advance(rig, 60)
            rig.fake.plan["room"] = {"id": room, "statusName": "Living"}
            rig.fake.plan["status"] = {"deliveryTypeName": "DeliveryOk"}
            sent.tick()
            rig.fake.plan["stats"]["overall"]["costYuan"] += 27
        rig.fake.plan["room"] = {"id": "0", "statusName": "Unknown"}
        rig.fake.plan["status"] = {"deliveryTypeName": "LiveRoomOff"}
        advance(rig, 30)
        sent.tick()
        advance(rig, 901)
        sent.tick()
        assert not sent.state["session"]
    reports = list(versions(rig.ws))
    assert [s["room"] for s in reports] == ["111", "222"]
    assert reports[1]["totals"]["cost"] == 27
    assert len(list((rig.ws / "sessions").glob("*-summary.md"))) == 2
    assert not list((rig.ws / "sessions").glob("*.jsonl"))
    assert not rig.fake.executed() and not rig.store.pending()
    assert sum("下播复盘" in t for t, _ in rig.sent) == 2


def test_recap_cached_dashboard_no_examples_or_repeated_samples(rig, tmp_path):
    from src.live_ops.recap_archive import read_samples, session_dir
    from src.live_ops.recap_data import stamp

    rig.sentinel.state["doctor_day"] = rig.engine.day()
    path = tmp_path / "local.json"
    rig.engine.dashboard_snapshot_path = rig.settings.dashboard_snapshot_path = str(path)
    at = rig.clock() - timedelta(seconds=2)
    row = nobid_task(10, 1)
    plan = {**rig.fake.plan, "aweme": {"id": "a"}, "room": {"id": "001"}}
    payload = {"meta": {"updatedAt": at.isoformat(), "day": rig.engine.day(), "scene": "uni", "planId": PLAN,
                        "roomId": "001", "awemeId": "a", "deliveryStatus": "投放中"}, "chase": {},
               "opsLog": [{"action": "虚构动作"}],
               "recap": {"main": {"主计划": plan, "complete": True},
                         "tasks": {"rows": [row], "complete": True, "planId": PLAN}}}
    account = rig.engine.limits["account"]
    payload["meta"].update(complete=True, aavid=account["expect_aavid"], shopId=account["expect_shop_id"])
    payload["plans"] = {"heating": []}
    payload["overviewRows"] = [{"highlight": "total", "cost": 10, "ord": 1}]
    path.write_text(json.dumps(payload, ensure_ascii=False), encoding="utf-8")
    os.utime(path, (at.timestamp(), at.timestamp()))
    rig.sentinel.tick()
    advance(rig, 31)
    rig.sentinel.tick()
    reads = list(read_samples(session_dir(rig.ws, rig.sentinel.state["session"])))
    assert not rig.fake.calls and len(reads) == 2
    assert all(r["at"] == stamp(at) for r in reads)
    assert "虚构动作" not in json.dumps(reads, ensure_ascii=False)
