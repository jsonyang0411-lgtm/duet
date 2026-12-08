"""直播千川投放 M3（离线部分）：战报图（tools/live_ops/render_card.py）、引擎的 ``snapshot --png`` 与写暂停标记、
主动哨兵（tools/live_ops/sentinel.py）。

全部离线：哨兵调的是进程内的真引擎，引擎背后的千川命令行由 ``FakeQc`` 顶替；推送要么记在列表里，要么经真的中转 HTTP
打到真的 ``LiveOpsService``（内存库、不连微信）。没有任何一条命令发往千川，更没有 ``--execute``。人、账号、任务都是编的。
"""

import copy
import importlib.util
import json
import sys
from datetime import timedelta
from pathlib import Path

import pytest

from test_live_ops_engine import CUSTOM, HOST, LIMITS, NOBID, PLAN, Clock, FakeQc, approve, refused
from test_live_ops_engine import RealQc, _real_status, _real_task, qc
from test_live_ops_route import BOSS, TOKEN, Bot, serve

TOOLS = Path(__file__).resolve().parents[1] / "tools" / "live_ops"


def _load(name):
    spec = importlib.util.spec_from_file_location(f"live_ops_{name}", str(TOOLS / f"{name}.py"))
    module = importlib.util.module_from_spec(spec)
    sys.modules[spec.name] = module
    spec.loader.exec_module(module)
    return module


card = _load("render_card")
sentinel = _load("sentinel")
needs_font = pytest.mark.skipif(card.font_file() is None, reason="这台机器没有中文字体，画不了战报图")


class Rig:
    """一个哨兵 + 进程内的真引擎（离线千川）+ 记下来的推送。"""

    def __init__(self, tmp_path, limits=None, workspace=None, fake=None):
        self.fake, self.clock = fake or FakeQc(), Clock()
        self.workspace = workspace or tmp_path / "ws"
        self.workspace.mkdir(exist_ok=True)
        self.limits = copy.deepcopy(limits or LIMITS)
        (self.workspace / "limits.json").write_text(json.dumps(self.limits), encoding="utf-8")
        self.pushed, self.engine_calls, self.push_status = [], [], 200
        self.sentinel = self.new_sentinel()

    def engine(self, args):
        self.engine_calls.append(list(args))
        return tuple(reversed(qc.run(["--workspace", str(self.workspace), *args], runner=self.fake, now=self.clock,
                                     hostname=lambda: HOST)))

    def push(self, body):
        self.pushed.append(body)
        return self.push_status, {"sent": self.push_status == 200}

    def new_sentinel(self, push=None):
        return sentinel.Sentinel(self.workspace, self.limits, self.engine, push or self.push, now=self.clock,
                                 log=lambda text: None)

    def tick(self, minutes=0.0):
        self.clock.at += timedelta(minutes=minutes)
        before = len(self.pushed)
        self.sentinel.tick()
        return self.pushed[before:]

    def kinds(self):
        return [body["kind"] for body in self.pushed]

    def quiet_task(self):
        """让放量任务不触发止损（已出单）。"""
        self.fake.new_order(NOBID, 2)


@pytest.fixture
def rig(tmp_path):
    return Rig(tmp_path)


# ---- 战报图 ----------------------------------------------------------------------------------------------------------

@needs_font
def test_card_is_a_portrait_png(rig, tmp_path):
    from PIL import Image
    snapshot = rig.engine(["snapshot"])[1]
    out = card.render(snapshot, tmp_path / "out" / "card.png")
    with Image.open(out) as image:
        assert image.format == "PNG" and image.width == 1080 and image.height > image.width
    many = {**snapshot, "heat_tasks": snapshot["heat_tasks"] * 20, "alerts": snapshot["alerts"] * 5,
            "plan": {"id": PLAN}, "problems": ["x"]}                       # 任务多、数读不到，也画得出来
    with Image.open(card.render(many, tmp_path / "many.png")) as image:
        assert image.width == 1080 and image.height > image.width


def test_card_numbers_never_guess():
    assert card.num(26.4, "¥") == "¥26.4" and card.num(0, suffix=" 单") == "0 单" and card.num(16.50) == "16.5"
    assert card.num(None, "¥") == "—" and card.num("12") == "—" and card.num(True) == "—"


@needs_font
def test_snapshot_png_goes_to_reports_only(rig):
    code, first = rig.engine(["snapshot", "--fresh", "--png", "auto"])
    picture = Path(first["png_path"])
    assert code == 0 and picture.is_file() and picture.parent == rig.workspace / "reports"
    assert picture.name == "snap-20261208-161502.png" and "\\" not in first["png_path"]
    code, cached = rig.engine(["snapshot", "--png", "reports/again.png"])          # 走缓存也出图
    assert code == 0 and cached["from_cache"] and Path(cached["png_path"]).is_file()
    assert rig.engine(["snapshot"])[1]["png_path"] is None                           # 没要图：缓存里不带上一张的路径
    reads = len(rig.fake.calls)
    for bad in ("handbook.png", "reports/x.txt", "../reports/x.png", "reports/deep/x.png", str(rig.workspace / "x.png")):
        code, answer = rig.engine(["snapshot", "--fresh", "--png", bad])
        assert code == qc.EXIT_USAGE and not answer["ok"], bad
    assert len(rig.fake.calls) == reads and rig.fake.executed() == []


def test_snapshot_still_answers_when_the_picture_fails(rig, monkeypatch):
    def broken(snapshot, out_path):
        raise card.RenderError("这台机器上找不到中文字体")
    monkeypatch.setattr(qc._load_render_card(), "render", broken)
    code, answer = rig.engine(["snapshot", "--fresh", "--png", "auto"])
    assert code == 0 and answer["ok"] and answer["png_path"] is None and answer["plan"]["id"] == PLAN
    assert any("战报图没画成" in p for p in answer["problems"])


def test_prepare_answer_carries_the_expiry_the_bot_registers(rig):
    code, plan = rig.engine(["prepare", "--action", "heat_stop", "--params", json.dumps({"task": NOBID})])
    assert code == 0 and plan["expires_ts"] == pytest.approx(rig.clock.at.timestamp() + 300)


def test_card_order_title_and_status_spelling():
    tasks = [{"task_id": "e1", "short_no": None, "ended": True, "cost": 500},
             {"task_id": "a1", "short_no": 1, "ended": False, "cost": 5},
             {"task_id": "p1", "short_no": 2, "ended": False, "cost": 40, "status": "已暂停"},
             {"task_id": "w1", "short_no": 3, "ended": False, "cost": 27.04},
             {"task_id": "e2", "short_no": None, "ended": True, "cost": 900},
             {"task_id": "a2", "short_no": 4, "ended": False, "cost": None}]
    assert [t["task_id"] for t in card.ordered(tasks, {"w1"})] == ["w1", "p1", "a1", "a2", "e2", "e1"]
    assert card.heat_title(tasks) == "素材追投 在投 4 / 总 6"
    old = [{"task_id": "x", "short_no": None}, {"task_id": "y", "short_no": 7}]            # 旧快照没有 ended：按短编号算
    assert card.heat_title(old) == "素材追投 在投 1 / 总 2" and card.ordered(old, set())[0]["task_id"] == "y"
    for given in ("delivery-ok", "DeliveryOk"):
        assert card.status_word(given) == card.LIVE_STATUS == qc.LIVE_STATUS
    assert card.status_word(None) == "" and card.status_word("投放中") == "投放中"


@needs_font
def test_card_from_a_real_shaped_day(tmp_path):
    from PIL import Image
    rig = Rig(tmp_path, fake=RealQc())
    for n in range(215):
        rig.fake.tasks[f"9020{n:04d}"] = _real_task(f"9020{n:04d}", f"放量-旧{n}", "nobid", 100 + n, 1, 100, group="ended")
    code, snapshot = rig.engine(["snapshot", "--fresh", "--png", "auto"])
    assert code == 0 and "在投 2 / 总 217" in snapshot["summary_text"] and snapshot["problems"] == []
    with Image.open(snapshot["png_path"]) as image:
        assert image.width == 1080 and image.height > image.width


# ---- 止损：审批卡与冷却 ----------------------------------------------------------------------------------------------

def test_stop_loss_card_once_per_cooldown(rig):
    first = rig.tick()
    cards = [b for b in first if b["kind"] == "approval_card"]
    assert len(cards) == 1 and "止损预警：#1 已花 ¥26.4 · 0单｜短檐爵士帽" in cards[0]["text"]
    assert "回复「确认 Q1」执行" in cards[0]["text"]
    assert cards[0]["plan"]["plan_id"] == "Q1" and cards[0]["plan"]["action"] == "heat_stop"
    assert cards[0]["plan"]["expires_at"] == pytest.approx(rig.clock.at.timestamp() + 300)
    assert set(cards[0]) == {"source", "kind", "text", "plan"}                # 请求里没有收件人
    plan = json.loads((rig.workspace / "plans" / "Q1.json").read_text(encoding="utf-8"))
    assert plan["source"] == "sentinel" and plan["calls"] == [["heat-stop", ["--id", PLAN, "--task", NOBID]]]
    for _ in range(14):                                                        # 冷却 15 分钟内，每分钟一轮都不再弹
        assert [b for b in rig.tick(1) if b["kind"] == "approval_card"] == []
    again = [b for b in rig.tick(1) if b["kind"] == "approval_card"]
    assert len(again) == 1 and again[0]["plan"]["plan_id"] == "Q2"
    assert rig.fake.executed() == []                                           # 哨兵只出单，从不执行
    assert not any(call[0] == "commit" for call in rig.engine_calls)


def test_no_card_below_the_line_or_with_orders(rig):
    rig.fake.tasks[NOBID]["metrics"]["stat_cost_for_roi2_assist"]["value"] = 24.9
    assert "approval_card" not in [b["kind"] for b in rig.tick()]
    rig.fake.tasks[NOBID]["metrics"]["stat_cost_for_roi2_assist"]["value"] = 26
    rig.fake.new_order(NOBID, 1)
    assert "approval_card" not in [b["kind"] for b in rig.tick(1)]
    rig.fake.new_order(NOBID, 0)
    assert "approval_card" in [b["kind"] for b in rig.tick(1)]


def test_cooldown_survives_a_restart_and_a_failed_push_is_retried(rig):
    rig.push_status = 502
    assert "approval_card" in [b["kind"] for b in rig.tick()]                  # 没推出去：不算
    rig.push_status = 200
    assert "approval_card" in [b["kind"] for b in rig.tick(1)]
    rig.sentinel = rig.new_sentinel()                                          # 重启：冷却还在
    assert "approval_card" not in [b["kind"] for b in rig.tick(1)]
    assert json.loads((rig.workspace / "sentinel_state.json").read_text(encoding="utf-8"))["session"]["plan_id"] == PLAN


def test_refused_stop_plan_becomes_an_alert(rig):
    rig.limits["action_maturity"]["heat_stop"] = "disabled"
    (rig.workspace / "limits.json").write_text(json.dumps(rig.limits), encoding="utf-8")
    alerts = [b for b in rig.tick() if b["kind"] == "alert"]
    assert len(alerts) == 1 and "关停单没出成" in alerts[0]["text"] and "手动处理" in alerts[0]["text"]
    assert [b for b in rig.tick(1) if b["kind"] == "alert"] == []


def test_custom_task_low_on_budget_is_mentioned_once(rig):
    rig.quiet_task()
    assert rig.kinds() == [] and [b["kind"] for b in rig.tick()] == ["report"]         # 80 / 200：还剩六成
    rig.fake.tasks[CUSTOM]["metrics"]["stat_cost_for_roi2_assist"]["value"] = 170
    alerts = rig.tick(1)
    assert [b["kind"] for b in alerts] == ["alert"] and "控成本 #2" in alerts[0]["text"] and "15%" in alerts[0]["text"]
    assert "投 加预算 #2" in alerts[0]["text"] and rig.tick(1) == []


# ---- 战报 ------------------------------------------------------------------------------------------------------------

@needs_font
def test_report_every_fifteen_minutes_while_live(rig):
    rig.quiet_task()
    first = rig.tick()
    assert [b["kind"] for b in first] == ["report"] and "直播快报" in first[0]["text"]
    picture = Path(first[0]["image_path"])
    assert picture.is_file() and picture.parent == rig.workspace / "reports"
    for _ in range(14):
        assert rig.tick(1) == []
    assert [b["kind"] for b in rig.tick(1)] == ["report"]
    rig.fake.plan["status"] = "live-room-off"                                   # 下播：不再推战报
    for _ in range(14):
        assert rig.tick(1) == []


def test_report_without_a_picture_lists_the_tasks(rig, monkeypatch):
    def broken(snapshot, out_path):
        raise card.RenderError("no font")
    monkeypatch.setattr(qc._load_render_card(), "render", broken)
    rig.quiet_task()
    report = rig.tick()[0]
    assert "image_path" not in report and "#1 短檐爵士帽｜放量" in report["text"]


def test_nothing_happens_before_the_stream(rig):
    rig.limits["account"]["default_live_plan_id"] = ""
    (rig.workspace / "limits.json").write_text(json.dumps(rig.limits), encoding="utf-8")
    rig.fake.plan["status"] = "live-room-off"
    for _ in range(3):
        assert rig.tick(5) == []                                               # 没有在投的大计划：不是故障
    assert rig.sentinel.state["session"] is None and rig.sentinel.state["fail_streak"] == 0
    rig.fake.plan["status"] = "delivery-ok"
    assert "approval_card" in [b["kind"] for b in rig.tick(5)]                 # 开播了
    assert rig.sentinel.state["session"]["plan_id"] == PLAN


# ---- 千川拦了：秒级告警、暂停写、恢复 --------------------------------------------------------------------------------

@pytest.mark.parametrize("code,word", [(76, "验证码"), (77, "重新登录"), (79, "绑定")])
def test_urgent_exit_alerts_at_once_and_pauses_writes(rig, code, word):
    rig.quiet_task()
    rig.tick()
    engine = qc.Engine(rig.workspace, copy.deepcopy(LIMITS), rig.fake, now=rig.clock, hostname=lambda: HOST)
    plan = engine.prepare("heat_start", {"mode": "nobid", "budget": 100, "duration": 1, "videos": ["74123456789"]})
    rig.fake.read_code = code
    alerts = rig.tick(1)
    assert [b["kind"] for b in alerts] == ["alert"] and word in alerts[0]["text"] and str(code) in alerts[0]["text"]
    pause = json.loads((rig.workspace / ".locks" / "write_pause.json").read_text(encoding="utf-8"))
    assert pause["code"] == code and pause["until"] == pytest.approx(rig.clock.at.timestamp() + sentinel.PAUSE_SEC)
    error = refused(code, approve, engine, plan)                              # 审批人这时回「确认」：引擎不执行
    assert "暂停" in error.message and rig.fake.executed() == [] and engine.ledger_rows() == []
    calls = len(rig.fake.calls)
    for _ in range(4):
        assert rig.tick(1) == []                                               # 暂停期间不碰平台
    assert len(rig.fake.calls) == calls
    assert rig.tick(1) == []                                                   # 到点复查，还拦着：冷却内不重复告警
    assert len(rig.fake.calls) > calls
    rig.fake.read_code = 0
    back = rig.tick(5)
    assert back[0]["kind"] == "alert" and "恢复" in back[0]["text"]
    assert not (rig.workspace / ".locks" / "write_pause.json").exists()
    fresh = engine.prepare("heat_start", {"mode": "nobid", "budget": 100, "duration": 1, "videos": ["74123456789"]})
    assert approve(engine, fresh)["state"] == "verified_success"              # （离线桩的「执行」）


def test_unreadable_pause_mark_blocks_and_expired_one_does_not(rig):
    engine = qc.Engine(rig.workspace, copy.deepcopy(LIMITS), rig.fake, now=rig.clock, hostname=lambda: HOST)
    plan = engine.prepare("heat_start", {"mode": "nobid", "budget": 100, "duration": 1, "videos": ["74123456789"]})
    mark = rig.workspace / ".locks" / "write_pause.json"
    mark.write_text("{", encoding="utf-8")
    refused(qc.EXIT_ERROR_OR_UNCERTAIN, approve, engine, plan)
    mark.write_text(json.dumps({"code": 76, "until": rig.clock.at.timestamp() - 1}), encoding="utf-8")
    assert approve(engine, plan)["ok"]                                         # 哨兵没了，标记自己过期


def test_plain_read_failure_alerts_on_the_second_round(rig):
    rig.quiet_task()
    rig.tick()
    rig.fake.read_code = 1
    assert rig.tick(1) == []
    alerts = rig.tick(1)
    assert [b["kind"] for b in alerts] == ["alert"] and "连续 2 轮" in alerts[0]["text"]
    assert rig.tick(1) == [] and not (rig.workspace / ".locks" / "write_pause.json").exists()
    rig.fake.read_code = 0
    rig.tick(1)
    assert rig.sentinel.state["fail_streak"] == 0


# ---- 开播前体检 ------------------------------------------------------------------------------------------------------

def test_pre_live_check_once_a_day_and_only_problems_are_pushed(rig):
    rig.quiet_task()
    rig.clock.at = rig.clock.at.replace(hour=9, minute=29)
    rig.tick()
    assert ["doctor"] not in rig.engine_calls                                  # 没到点
    rig.tick(1)
    assert rig.engine_calls.count(["doctor"]) == 1 and "alert" not in rig.kinds()       # 通过：不出声
    rig.tick(1)
    assert rig.engine_calls.count(["doctor"]) == 1
    rig.tick(24 * 60)
    assert rig.engine_calls.count(["doctor"]) == 2


def test_pre_live_check_problem_is_pushed(tmp_path):
    limits = copy.deepcopy(LIMITS)
    limits["runtime"]["writer_host"] = "OTHER-PC"                              # 本机不是写主机
    rig = Rig(tmp_path, limits)
    rig.quiet_task()
    alerts = [b for b in rig.tick() if b["kind"] == "alert"]
    assert len(alerts) == 1 and "开播前体检有问题" in alerts[0]["text"] and "写主机" in alerts[0]["text"]


# ---- 下播归档 --------------------------------------------------------------------------------------------------------

def test_archive_fifteen_minutes_after_the_stream_ends(rig):
    rig.quiet_task()
    rig.tick()
    rig.fake.plan["status"] = "live-room-off"
    assert rig.tick(1) == [] and rig.tick(10) == []
    rig.fake.plan["status"] = "delivery-ok"                                    # 中途又开播：重新计时
    rig.tick(1)
    rig.fake.plan["status"] = "live-room-off"
    assert rig.tick(1) == [] and rig.tick(14) == []
    summary = rig.workspace / "sessions" / "2026-12-08-summary.md"
    assert not summary.exists()
    final = rig.tick(1)
    assert [b["kind"] for b in final] == ["report"] and final[0]["text"].startswith("📋 下播复盘｜")
    text = summary.read_text(encoding="utf-8")
    assert "2026-12-08 直播投放复盘" in text and "live-room-off" in text and "短檐爵士帽" in text and "¥2410.5" in text
    assert rig.sentinel.state["session"] is None
    assert rig.tick(5) == [] and rig.fake.executed() == []


def test_real_status_names_drive_the_whole_session(tmp_path):
    limits = copy.deepcopy(LIMITS)
    limits["account"]["default_live_plan_id"] = ""
    rig = Rig(tmp_path, limits, fake=RealQc())                                 # 状态是 {deliveryTypeName: "DeliveryOk"} 那种
    first = rig.tick()
    assert sorted(b["kind"] for b in first) == ["approval_card", "report"]
    assert "#1 已花 ¥27.04 · 0单｜放量-英伦叠8" in first[0]["text"] and "消耗 ¥2410.5 / 112单 / 净ROI 9.88" in first[-1]["text"]
    assert rig.sentinel.state["session"]["plan_id"] == PLAN
    rig.fake.plan["status"] = _real_status("LiveRoomOff", "直播间未开播", code=114)
    assert rig.tick(1) == [] and rig.tick(14) == []
    final = rig.tick(1)
    assert [b["kind"] for b in final] == ["report"] and final[0]["text"].startswith("📋 下播复盘｜")
    assert "收场状态 直播间未开播" in (rig.workspace / "sessions" / "2026-12-08-summary.md").read_text(encoding="utf-8")
    assert rig.sentinel.state["session"] is None and rig.fake.executed() == []


# ---- 接到真的中转和投放服务上 ----------------------------------------------------------------------------------------

def test_push_url_is_always_this_computer():
    assert sentinel.push_url("http://100.64.0.8:8790") == "http://127.0.0.1:8790/relay/live-push"
    assert sentinel.push_url("http://127.0.0.1:9911/") == "http://127.0.0.1:9911/relay/live-push"
    assert sentinel.push_url("http://bot.local") == "http://127.0.0.1:8790/relay/live-push"


def test_settings_come_from_the_workers_config(tmp_path, monkeypatch):
    for name in ("RELAY_URL", "RELAY_TOKEN", "LIVE_OPS_WORKSPACE"):
        monkeypatch.delenv(name, raising=False)
    (tmp_path / "token.txt").write_text(TOKEN + "\n", encoding="utf-8")
    config = tmp_path / "config.json"
    config.write_text("\ufeff" + json.dumps({"relay_url": "http://127.0.0.1:8790", "token_file": str(tmp_path / "token.txt"),
                                             "live_ops": {"workspace": "C:/live-ops-workspace", "dy_dir": "C:/dy"}}),
                      encoding="utf-8")
    assert sentinel.load_settings(config) == {"relay_url": "http://127.0.0.1:8790", "token": TOKEN,
                                              "workspace": "C:/live-ops-workspace", "dy_dir": "C:/dy"}
    config.write_text(json.dumps({"relay_url": "http://127.0.0.1:8790", "token": TOKEN}), encoding="utf-8")
    with pytest.raises(SystemExit, match="workspace"):
        sentinel.load_settings(config)


@needs_font
def test_sentinel_through_the_real_relay_to_the_approver(tmp_path):
    bot = Bot(tmp_path)
    rig = Rig(tmp_path, workspace=bot.workspace)                               # 哨兵的工作区就是机器人配置的投放工作区
    url = serve(bot)
    try:
        rig.sentinel = rig.new_sentinel(sentinel.http_push(sentinel.push_url(url), TOKEN))
        rig.sentinel.tick()
        told = bot.told(BOSS)
        assert any("止损预警" in text and "回复「确认 Q1」执行" in text for text in told)      # 审批卡只到审批人
        assert any("直播快报" in text for text in told) and {chat for chat, _ in bot.sent} == {BOSS}
        assert [Path(path).parent for _, path in bot.files] == [(bot.workspace / "reports").resolve()]
        plan = bot.live.store.get("Q1")
        assert (plan["source"], plan["status"], plan["action"]) == ("sentinel", "pending", "heat_stop")
        assert plan["digest"] == json.loads((bot.workspace / "plans" / "Q1.json").read_text(encoding="utf-8"))["digest"]
        bot.online()
        assert bot.say(BOSS, "拒绝 Q1") is not None and bot.live.store.get("Q1")["status"] == "rejected"
        assert rig.fake.executed() == []
        wrong = sentinel.http_push(sentinel.push_url(url), "wrong-token")({"source": "sentinel", "kind": "alert", "text": "x"})
        assert wrong[0] == 401
    finally:
        bot.relay.stop()
