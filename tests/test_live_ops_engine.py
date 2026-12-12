"""直播千川投放执行内核 v2（tools/live_ops/qc_engine.py）与三表战报图（tools/live_ops/render_card.py）。

全部离线：千川命令行由 ``FakeQc`` / ``RealQc`` 顶替（记录每一条 argv，按测试给的数据作答），没有任何一条命令真正发往平台。
账号、计划、任务 ID 都是编的。
"""

import copy
import importlib.util
import json
import os
import re
import sys
import time
from datetime import datetime, timedelta
from pathlib import Path

import pytest

TOOLS = Path(__file__).resolve().parents[1] / "tools" / "live_ops"


def _load(name):
    spec = importlib.util.spec_from_file_location(f"live_ops_{name}", str(TOOLS / f"{name}.py"))
    module = importlib.util.module_from_spec(spec)
    sys.modules[spec.name] = module
    spec.loader.exec_module(module)
    return module


qc = _load("qc_engine")
render_card = _load("render_card")

PLAN = "1823456789"
APPROVER = "wxid_boss001"
HOST = "LIVE-PC"
LIMITS = {
    "version": 1,
    "account": {"expect_aavid": "1700000004821", "expect_shop_id": "12345678",
                "cdp_endpoint": "http://127.0.0.1:9224", "default_live_plan_id": PLAN},
    "runtime": {"writer_host": HOST, "allow_beta_execute": False, "snapshot_cache_ttl_sec": 20,
                "write_lock_timeout_sec": 30},
    "approval": {"approver_wxid": APPROVER, "plan_ttl_sec": 300},
    "budgets": {"single_nobid_max_yuan": 300, "single_custom_daily_max_yuan": 500, "single_boost_max_yuan": 500,
                "single_search_boost_max_yuan": 300, "single_heating_max_yuan": 300,
                "session_added_budget_cap_yuan": 3000, "min_custom_budget_to_bid_ratio": 5.0},
    "roi_guards": {"main_plan_max_drop_per_step": 0.5, "main_plan_max_drops_per_day": 2,
                   "main_plan_min_roi_floor": 14.0, "main_plan_max_raise_pct": 0.10},
    "heating_guards": {"max_bid_edits_per_plan_per_day": 2, "max_bid_yuan": 5.0},
    "fresh_read": {"enabled": True, "max_age_sec": 15, "abort_on_new_orders": True},
    "sentinel": {"pre_live_check_time": "09:30", "report_interval_min": 15, "poll_interval_sec": 30,
                 "nobid_stop_cost_yuan": 25.0, "pudi_stop_cost_yuan": 30.0, "nobid_confirm_sec": 300,
                 "alert_cooldown_min": 15},
    "action_maturity": {
        "heat_start_nobid": "ga", "heat_start_custom_deal": "ga", "heat_start_custom_net_roi": "beta",
        "heat_stop": "ga", "heat_switch": "ga", "heat_edit_nobid": "ga", "heat_edit_custom": "beta", "heat_bid": "ga",
        "plan_roi": "ga", "boost_start": "ga", "boost_edit": "beta", "boost_stop": "beta",
        "search_boost_start": "beta", "search_boost_edit_roi": "beta", "search_boost_switch": "beta",
        "heating_create": "beta", "heating_switch": "beta", "heating_bid": "beta", "heating_edit": "beta"},
}
NOBID = "90123456"
CUSTOM = "90123457"
HEATING = "70000001"


def _task(task_id, mode, cost, orders, budget, bid=None):
    """一行 heat-tasks，照真实投影的样子（budgetYuan、metrics 里是平台的指标名）。"""
    return {"id": task_id, "name": f"任务{task_id[-2:]}", "status": "running",
            "mode": {"code": 7 if mode == "nobid" else 0, "name": "放量投放" if mode == "nobid" else "控成本投放"},
            "goal": {"name": None if mode == "nobid" else "直播间成交"}, "budgetYuan": budget, "bidYuan": bid,
            "materials": [{"id": "74123456789", "name": "短檐爵士帽"}],
            "metrics": {"stat_cost_for_roi2_assist": {"value": cost},
                        "total_pay_order_count_for_roi2_assist": {"value": orders}}}


class FakeQc:
    """离线的 ``node bin/dy.mjs``：读命令答 ``rows``，写命令没有 ``--execute`` 答预览，有则答 ``execute_answer``。"""

    def __init__(self):
        self.calls = []
        self.plan = {"id": PLAN, "name": "辰星一叶-全域直播", "status": "delivery-ok", "roiGoal": 16.5, "budget": 3000,
                     "metrics": {"stat_cost": 2410.5, "pay_order_count": 112}}
        self.tasks = {NOBID: _task(NOBID, "nobid", 26.4, 0, 100), CUSTOM: _task(CUSTOM, "custom", 80, 3, 200, 30)}
        self.heating = {"id": HEATING, "name": "加热1", "status": "running", "bid": 2.0, "budget": 200,
                        "metrics": {"stat_cost": 10, "pay_order_count": 1}}
        self.read_code = 0
        self.execute_answer = (0, {"overall": "VERIFIED", "executed": True, "platformWrites": 1})
        self.execute_error = None
        self.on_read = None

    def __call__(self, argv):
        self.calls.append(list(argv))
        if argv[2] == "doctor":
            return qc.DyResult(0, {"sites": [{"site": "qianchuan", "tab": "on-site"}]})
        command = argv[3]
        reads = {"uni-live-campaigns": [self.plan], "heat-tasks": list(self.tasks.values()),
                 "heating-list": [self.heating], "boost-tasks": [], "search-boost-tasks": [],
                 "plan-live-videos": [{"id": "74123456789", "title": "短檐爵士帽 秋冬"},
                                      {"id": "74123456790", "title": "渔夫帽 秋冬"}]}
        if command in reads:
            if self.on_read:
                self.on_read(command)
            if self.read_code:
                return qc.DyResult(self.read_code, None, "blocked")
            return qc.DyResult(0, {"rows": copy.deepcopy(reads[command])})
        if "--execute" not in argv:
            return qc.DyResult(0, {"overall": "PREVIEW_ONLY", "executed": False, "platformWrites": 0})
        if self.execute_error:
            raise self.execute_error
        return qc.DyResult(*self.execute_answer)

    def executed(self):
        return [c for c in self.calls if "--execute" in c]

    def new_order(self, task_id, orders=1):
        self.tasks[task_id]["metrics"]["total_pay_order_count_for_roi2_assist"]["value"] = orders


class Clock:
    def __init__(self):
        self.at = datetime(2026, 12, 8, 16, 15, 2, tzinfo=qc.BEIJING)

    def __call__(self):
        return self.at


@pytest.fixture
def fake():
    return FakeQc()


@pytest.fixture
def clock():
    return Clock()


def make_engine(tmp_path, fake, clock, limits=None, host=HOST, **kwargs):
    return qc.Engine(tmp_path / "ws", copy.deepcopy(limits or LIMITS), fake, now=clock, hostname=lambda: host, **kwargs)


@pytest.fixture
def engine(tmp_path, fake, clock):
    return make_engine(tmp_path, fake, clock)


def refused(code, call, *args, **kwargs):
    with pytest.raises(qc.EngineError) as caught:
        call(*args, **kwargs)
    assert caught.value.code == code, caught.value.message
    return caught.value


def approve(engine, plan, **kwargs):
    return engine.commit(plan["plan_id"], plan["digest"], APPROVER, **kwargs)


NOBID_START = {"mode": "nobid", "budget": 100, "duration": 1.5, "videos": ["74123456789"]}


# ---- limits.json -----------------------------------------------------------------------------------------------------

def test_limits_recommended_config_is_valid():
    assert qc.schema_problems(LIMITS) == []


def test_the_example_limits_file_is_valid_once_the_placeholders_are_filled():
    example = json.loads((TOOLS / "limits.example.json").read_text(encoding="utf-8"))
    text = json.dumps(example, ensure_ascii=False)
    assert not re.search(r"wxid_|[0-9]{6,}", text)                 # 模板里没有真实账号 ID / wxid
    problems = " ".join(qc.schema_problems(example))
    assert "expect_aavid" in problems and "expect_shop_id" in problems
    example["account"].update(expect_aavid="1700000004821", expect_shop_id="12345678")
    example["approval"]["approver_wxid"] = APPROVER
    assert qc.schema_problems(example) == []
    assert example["account"]["cdp_endpoint"] == "http://127.0.0.1:9224" and example["runtime"]["allow_beta_execute"] is False


def test_the_qianchuan_chrome_script_is_crlf_on_its_own_port():
    raw = (TOOLS / "start-qianchuan-chrome.cmd").read_bytes()
    assert b"\r\n" in raw and b"\n" not in raw.replace(b"\r\n", b"")
    text = raw.decode("ascii")
    for flag in ("--remote-debugging-port=9224", "--user-data-dir=", "--disable-background-timer-throttling",
                 "--disable-backgrounding-occluded-windows", "--disable-renderer-backgrounding"):
        assert flag in text
    assert "--remote-debugging-port=9222" not in text


@pytest.mark.parametrize("path,value,word", [
    (("account", "expect_aavid"), "<填真实千川aavid>", "expect_aavid"),
    (("account", "cdp_endpoint"), "http://10.0.0.8:9224", "cdp_endpoint"),
    (("budgets", "single_nobid_max_yuan"), 99999, "single_nobid_max_yuan"),
    (("budgets", "min_custom_budget_to_bid_ratio"), 3, "min_custom_budget_to_bid_ratio"),
    (("heating_guards", "max_bid_edits_per_plan_per_day"), 3, "max_bid_edits_per_plan_per_day"),
    (("runtime", "allow_beta_execute"), "false", "allow_beta_execute"),
    (("approval", "plan_ttl_sec"), 300.5, "plan_ttl_sec"),
    (("action_maturity", "heat_stop"), "stable", "heat_stop"),
    (("budgets", "bonus"), 1, "bonus"),
])
def test_limits_problems_are_found(path, value, word):
    limits = copy.deepcopy(LIMITS)
    limits[path[0]][path[1]] = value
    problems = qc.schema_problems(limits)
    assert len(problems) == 1 and word in problems[0]


def test_limits_missing_section_and_wrong_version():
    limits = copy.deepcopy(LIMITS)
    del limits["fresh_read"]
    limits["version"] = 2
    assert len(qc.schema_problems(limits)) == 2


def test_invalid_limits_file_refuses_every_subcommand(tmp_path, fake):
    workspace = tmp_path / "ws"
    workspace.mkdir()
    (workspace / "limits.json").write_text(json.dumps({**LIMITS, "version": 9}), encoding="utf-8")
    result, code = qc.run(["--workspace", str(workspace), "snapshot"], runner=fake)
    assert code == qc.EXIT_USAGE and result["ok"] is False and result["problems"]
    assert fake.calls == []


# ---- prepare ---------------------------------------------------------------------------------------------------------

def test_prepare_previews_without_execute_and_writes_plan(engine, fake):
    plan = engine.prepare("heat_start", NOBID_START, requester="wxid_jason", source="fast")
    assert plan["plan_id"] == "Q1" and plan["digest"].startswith("sha256:")
    assert plan["maturity"] == "ga" and not plan["requires_fresh_read"] and plan["budget_delta_yuan"] == 100
    assert plan["expires_at"] == "2026-12-08T16:20:02+08:00"
    assert "确认 Q1" in plan["card_text"] and "拒绝 Q1" in plan["card_text"]
    assert fake.executed() == []
    preview = fake.calls[-1]
    assert preview[:4] == ["node", "bin/dy.mjs", "qianchuan", "heat-start"]
    assert preview[preview.index("--expect-aavid") + 1] == LIMITS["account"]["expect_aavid"] and "--no-open" in preview
    assert plan["dy_argv_preview"][-2:] == ["--duration", "1.5"]
    assert engine.prepare("heat_start", NOBID_START)["plan_id"] == "Q2"


def test_video_keyword_must_match_exactly_one_video(engine, fake):
    plan = engine.prepare("heat_start", {"mode": "nobid", "budget": 100, "duration": 1, "video_keyword": "爵士"})
    argv = plan["dy_argv_preview"]
    assert argv[argv.index("--videos") + 1] == "74123456789"
    for keyword in ("秋冬", "贝雷帽"):                              # 两条 / 一条都没有：不猜
        refused(qc.EXIT_USAGE, engine.prepare, "heat_start",
                {"mode": "nobid", "budget": 100, "duration": 1, "video_keyword": keyword})
    assert fake.executed() == []


def test_the_card_is_kept_beside_the_plan(engine):
    plan = engine.prepare("heat_start", NOBID_START, source="ai")
    assert (engine.plans_dir / "Q1.card.txt").read_text(encoding="utf-8") == plan["card_text"]
    assert json.loads((engine.plans_dir / "Q1.json").read_text(encoding="utf-8"))["source"] == "ai"
    assert approve(engine, plan)["state"] == "verified_success"   # 卡不在指纹里：多一个文件不影响执行


@pytest.mark.parametrize("action,params,rule", [
    ("heat_start", {**NOBID_START, "budget": 301}, "single_budget_cap"),
    ("heat_start", {**NOBID_START, "budget": 90}, "nobid_min_budget"),
    ("heat_start", {"mode": "custom", "goal": "deal", "material": "live", "budget": 140, "bid": 30}, "budget_bid_ratio"),
    ("heat_start", {"mode": "custom", "goal": "deal", "material": "live", "budget": 501, "bid": 30}, "single_budget_cap"),
    ("heat_bid", {"task": CUSTOM, "to": 45}, "budget_bid_ratio"),
    ("heat_edit", {"task": NOBID, "budget": 105}, "budget_step_min"),
    ("heat_edit", {"task": NOBID, "add_budget": 250}, "single_budget_cap"),
    ("plan_roi", {"to": 15.9}, "roi_drop_step"),
    ("plan_roi", {"to": 13.9, "from": 14.2}, "roi_floor"),
    ("plan_roi", {"to": 18.5}, "roi_raise_pct"),
    ("boost_start", {"budget": 600, "duration": 1, "name": "起量", "target": "buy"}, "single_budget_cap"),
    ("search_boost_start", {"budget": 301, "roi": 10, "name": "抢首屏"}, "single_budget_cap"),
    ("heating_create", {"mode": "custom", "name": "加热", "aweme": "ace7", "budget": 200, "bid": 6,
                        "videos": ["74123456789"]}, "heating_max_bid"),
    ("heating_bid", {"id": HEATING, "to": 5.5}, "heating_max_bid"),
    ("heating_edit", {"id": HEATING, "budget": 400}, "single_budget_cap"),
])
def test_prepare_limit_rejected_40(engine, fake, action, params, rule):
    error = refused(qc.EXIT_LIMIT_REJECTED, engine.prepare, action, params)
    assert rule in error.extra["violations"]
    assert list(engine.plans_dir.iterdir()) == []
    assert not any(c[3] not in ("uni-live-campaigns", "heat-tasks", "heating-list") for c in fake.calls)


def test_prepare_on_non_writer_host_40(tmp_path, fake, clock):
    other = make_engine(tmp_path, fake, clock, host="MACBOOK")
    assert refused(qc.EXIT_LIMIT_REJECTED, other.prepare, "heat_start", NOBID_START).extra["violations"] == ["writer_host"]
    assert fake.calls == []
    assert other.snapshot()["ok"]                       # 非写主机仍可只读


def test_disabled_and_unregistered_actions_40(tmp_path, fake, clock):
    limits = copy.deepcopy(LIMITS)
    limits["action_maturity"]["heat_stop"] = "disabled"
    del limits["action_maturity"]["plan_roi"]
    engine = make_engine(tmp_path, fake, clock, limits)
    refused(qc.EXIT_LIMIT_REJECTED, engine.prepare, "heat_stop", {"task": NOBID})
    refused(qc.EXIT_LIMIT_REJECTED, engine.prepare, "plan_roi", {"to": 16.2})


@pytest.mark.parametrize("action,params", [
    ("heat_start", {**NOBID_START, "duration": 1.2}),
    ("heat_start", {**NOBID_START, "videos": ["abc; rm"]}),
    ("heat_start", {"mode": "custom", "goal": "deal", "material": "live", "budget": 200}),
    ("heat_stop", {"task": "99999999"}),
    ("heat_stop", {"task": [NOBID] * 11}),
    ("heat_stop", {"task": "#7"}),
    ("heat_edit", {"task": CUSTOM, "bid": 20, "roi": 3}),
    ("heat_switch", {"task": NOBID, "to": "maybe"}),
    ("plan_roi", {"to": 16.5}),
    ("boost_start", {"budget": 200, "duration": 1, "name": "--execute", "target": "buy"}),
    ("launch_rocket", {}),
])
def test_prepare_usage_errors_2(engine, action, params):
    refused(qc.EXIT_USAGE, engine.prepare, action, params)


@pytest.mark.parametrize("code", [qc.EXIT_RISK_WALL, qc.EXIT_LOGIN_EXPIRED, qc.EXIT_ACCOUNT_MISMATCH])
def test_wall_login_and_account_mismatch_pass_through(engine, fake, code):
    fake.read_code = code
    refused(code, engine.prepare, "heat_stop", {"task": NOBID})
    refused(code, engine.snapshot, fresh=True)
    assert engine.doctor()[1] == code


def test_fresh_read_flag_per_direction(engine):
    assert engine.prepare("heat_stop", {"task": NOBID})["requires_fresh_read"]
    assert engine.prepare("heat_switch", {"task": NOBID, "to": "off"})["requires_fresh_read"]
    assert not engine.prepare("heat_switch", {"task": NOBID, "to": "on"})["requires_fresh_read"]
    assert engine.prepare("heat_bid", {"task": CUSTOM, "to": 25})["requires_fresh_read"]
    assert not engine.prepare("heat_bid", {"task": CUSTOM, "to": 35})["requires_fresh_read"]
    assert engine.prepare("plan_roi", {"to": 16.0})["requires_fresh_read"]
    assert not engine.prepare("plan_roi", {"to": 17.0})["requires_fresh_read"]
    assert not engine.prepare("heat_edit", {"task": NOBID, "add_budget": 100})["requires_fresh_read"]


def test_system_paused_switch_on_is_beta(engine, fake):
    fake.tasks[NOBID]["status"] = "system-disable"
    plan = engine.prepare("heat_switch", {"task": NOBID, "to": "on"})
    assert plan["maturity"] == "beta" and plan["requires_page_verify"]
    refused(qc.EXIT_LIMIT_REJECTED, approve, engine, plan)


# ---- commit：成功、审批人、主机、beta -------------------------------------------------------------------------------

def test_commit_executes_once_and_records(engine, fake):
    plan = engine.prepare("heat_start", NOBID_START)
    done = approve(engine, plan)
    assert done["state"] == "verified_success" and "Q1" in done["receipt"]
    assert len(fake.executed()) == 1 and fake.executed()[0][-1] == "--execute"
    states = [r["state"] for r in engine.ledger_rows()]
    assert states == ["claimed", "verified_success"]
    journal = (engine.sessions_dir / "2026-12-08.jsonl").read_text(encoding="utf-8").splitlines()
    assert len(journal) == 1 and json.loads(journal[0])["plan_id"] == "Q1"
    assert engine.ledger()["session_added_budget_yuan"] == 100


def test_commit_only_by_approver_on_writer_host(tmp_path, engine, fake, clock):
    plan = engine.prepare("heat_start", NOBID_START)
    error = refused(qc.EXIT_LIMIT_REJECTED, engine.commit, plan["plan_id"], plan["digest"], "wxid_jason")
    assert error.extra["violations"] == ["approver"]
    other = make_engine(tmp_path, fake, clock, host="MACBOOK")
    assert refused(qc.EXIT_LIMIT_REJECTED, approve, other, plan).extra["violations"] == ["writer_host"]
    assert fake.executed() == [] and engine.ledger_rows() == []


def test_beta_action_previews_but_commit_40_until_unlocked(tmp_path, fake, clock):
    engine = make_engine(tmp_path, fake, clock)
    plan = engine.prepare("heating_switch", {"id": HEATING, "to": "on"})
    assert plan["maturity"] == "beta" and plan["requires_page_verify"]
    assert refused(qc.EXIT_LIMIT_REJECTED, approve, engine, plan).extra["violations"] == ["beta_locked"]
    assert fake.executed() == []
    limits = copy.deepcopy(LIMITS)
    limits["runtime"]["allow_beta_execute"] = True
    done = approve(make_engine(tmp_path, fake, clock, limits), plan)
    assert done["requires_page_verify"] and "千川页面核对" in done["receipt"]


def test_commit_rejects_tampered_wrong_and_expired_plans(engine, fake, clock):
    plan = engine.prepare("heat_start", NOBID_START)
    refused(qc.EXIT_USAGE, engine.commit, plan["plan_id"], "sha256:" + "0" * 64, APPROVER)
    refused(qc.EXIT_USAGE, engine.commit, "Q99", plan["digest"], APPROVER)
    path = engine.plans_dir / "Q1.json"
    original = path.read_text(encoding="utf-8")
    edited = json.loads(original)
    edited["calls"][0][1][edited["calls"][0][1].index("--budget") + 1] = "300"
    path.write_text(json.dumps(edited), encoding="utf-8")
    refused(qc.EXIT_USAGE, approve, engine, plan)                 # 落盘后被改过
    path.write_text(original, encoding="utf-8")
    clock.at += timedelta(seconds=301)
    refused(qc.EXIT_USAGE, approve, engine, plan)                 # 过期
    assert fake.executed() == []


# ---- commit：计数类风控（40） ---------------------------------------------------------------------------------------

def test_session_budget_cap_40(tmp_path, fake, clock):
    limits = copy.deepcopy(LIMITS)
    limits["budgets"]["session_added_budget_cap_yuan"] = 250
    engine = make_engine(tmp_path, fake, clock, limits)
    first = engine.prepare("heat_start", NOBID_START)
    second = engine.prepare("heat_start", NOBID_START)
    third = engine.prepare("heat_start", NOBID_START)             # 出单时还没人执行，三张都过
    approve(engine, first)
    approve(engine, second)
    assert refused(qc.EXIT_LIMIT_REJECTED, approve, engine, third).extra["violations"] == ["session_budget_cap"]
    error = refused(qc.EXIT_LIMIT_REJECTED, engine.prepare, "heat_start", NOBID_START)
    assert error.extra["violations"] == ["session_budget_cap"]
    assert len(fake.executed()) == 2
    clock.at += timedelta(days=1)                                 # 第二天重新计
    assert engine.prepare("heat_start", NOBID_START)["ok"]


def test_third_roi_drop_of_the_day_40(engine, fake):
    for target in (16.2, 15.9):
        approve(engine, engine.prepare("plan_roi", {"to": target}))
        fake.plan["roiGoal"] = target
    error = refused(qc.EXIT_LIMIT_REJECTED, engine.prepare, "plan_roi", {"to": 15.6})
    assert error.extra["violations"] == ["roi_drops_per_day"]
    assert engine.prepare("plan_roi", {"to": 16.4})["ok"]         # 提 ROI 不占降的次数
    sent = fake.executed()[0]
    assert sent[sent.index("--from") + 1] == "16.5" and sent[sent.index("--to") + 1] == "16.2"


def test_roi_drop_count_is_rechecked_at_commit(engine, fake):
    plans = [engine.prepare("plan_roi", {"to": 16.2}) for _ in range(3)]
    approve(engine, plans[0])
    approve(engine, plans[1])
    assert refused(qc.EXIT_LIMIT_REJECTED, approve, engine, plans[2]).extra["violations"] == ["roi_drops_per_day"]


def test_third_heating_bid_edit_of_the_day_40(tmp_path, fake, clock):
    limits = copy.deepcopy(LIMITS)
    limits["runtime"]["allow_beta_execute"] = True
    engine = make_engine(tmp_path, fake, clock, limits)
    approve(engine, engine.prepare("heating_bid", {"id": HEATING, "to": 2.5}))
    fake.heating["bid"] = 2.5
    approve(engine, engine.prepare("heating_edit", {"id": HEATING, "bid": 3}))       # heating-edit 带 --bid 也计数
    fake.heating["bid"] = 3
    error = refused(qc.EXIT_LIMIT_REJECTED, engine.prepare, "heating_bid", {"id": HEATING, "to": 3.5})
    assert error.extra["violations"] == ["heating_bid_edits_per_day"]
    assert engine.prepare("heating_edit", {"id": HEATING, "budget": 250})["ok"]      # 不改价的不受限


# ---- commit：关前重读（41） -----------------------------------------------------------------------------------------

def test_new_order_before_stop_aborts_41_then_force_close(engine, fake):
    plan = engine.prepare("heat_stop", {"task": NOBID})
    assert plan["baseline_metrics"] == {"cost": 26.4, "orders": 0}
    refused(qc.EXIT_USAGE, approve, engine, plan, force_close=True)           # 没被拦过的单不能强关
    fake.new_order(NOBID)
    error = refused(qc.EXIT_FRESH_READ_ABORTED, approve, engine, plan)
    assert "强关 Q1" in error.message and fake.executed() == [] and engine.ledger_rows() == []
    refused(qc.EXIT_FRESH_READ_ABORTED, approve, engine, plan)                # 再确认还是拦
    done = approve(engine, plan, force_close=True)
    assert done["state"] == "verified_success" and len(fake.executed()) == 1
    assert engine.ledger_rows()[-1]["force_close"] is True


def test_fresh_read_passes_when_nothing_changed(engine, fake):
    approve(engine, engine.prepare("heat_stop", {"task": NOBID}))
    assert len(fake.executed()) == 1


def test_fresh_read_aborts_on_status_change_and_unreadable_orders(engine, fake):
    plan = engine.prepare("heat_switch", {"task": NOBID, "to": "off"})
    fake.tasks[NOBID]["status"] = "paused"
    refused(qc.EXIT_FRESH_READ_ABORTED, approve, engine, plan)
    plan = engine.prepare("heat_stop", {"task": CUSTOM})
    fake.tasks[CUSTOM]["metrics"] = {}
    assert "读不到成交数" in refused(qc.EXIT_FRESH_READ_ABORTED, approve, engine, plan).message
    assert fake.executed() == []


def test_lowering_bid_and_roi_are_fresh_read_guarded(engine, fake):
    plan = engine.prepare("heat_bid", {"task": CUSTOM, "to": 25})
    fake.new_order(CUSTOM, 4)
    refused(qc.EXIT_FRESH_READ_ABORTED, approve, engine, plan)
    plan = engine.prepare("plan_roi", {"to": 16.2})
    fake.plan["metrics"]["pay_order_count"] = 113
    refused(qc.EXIT_FRESH_READ_ABORTED, approve, engine, plan)
    assert fake.executed() == []


def test_slow_fresh_read_aborts_41(tmp_path, fake, clock):
    ticks = iter(range(0, 1000, 16))
    limits = copy.deepcopy(LIMITS)
    engine = qc.Engine(tmp_path / "ws", limits, fake, now=clock, hostname=lambda: HOST,
                       clock=lambda: next(ticks))
    plan = engine.prepare("heat_stop", {"task": NOBID})
    error = refused(qc.EXIT_FRESH_READ_ABORTED, approve, engine, plan)
    assert error.extra["abort_reason"] == "read_too_slow" and error.extra["elapsed_sec"] == 16
    assert error.extra["max_age_sec"] == 15 and "超时" in error.message and "刚新出单" not in error.message
    assert fake.executed() == []


def test_fresh_read_under_default_15s_passes(tmp_path, fake, clock):
    ticks = iter(range(0, 1000, 6))
    engine = qc.Engine(tmp_path / "ws", copy.deepcopy(LIMITS), fake, now=clock, hostname=lambda: HOST,
                       clock=lambda: next(ticks))
    plan = engine.prepare("heat_stop", {"task": NOBID})
    assert approve(engine, plan)["state"] == "verified_success"


def test_fresh_read_can_be_switched_off_in_limits(tmp_path, fake, clock):
    limits = copy.deepcopy(LIMITS)
    limits["fresh_read"]["enabled"] = False
    engine = make_engine(tmp_path, fake, clock, limits)
    plan = engine.prepare("heat_stop", {"task": NOBID})
    fake.new_order(NOBID)
    assert approve(engine, plan)["state"] == "verified_success"


# ---- commit：幂等账本（42）、写锁（43）、不确定结果 -----------------------------------------------------------------

def test_second_commit_is_refused_42_with_first_result(engine, fake):
    plan = engine.prepare("heat_start", NOBID_START)
    first = approve(engine, plan)
    error = refused(qc.EXIT_ALREADY_COMMITTED, approve, engine, plan)
    assert error.extra["state"] == "verified_success" and error.extra["receipt"] == first["receipt"]
    assert len(fake.executed()) == 1 and len(engine.ledger_rows()) == 2


def test_crash_after_claim_never_resends_42(engine, fake):
    plan = engine.prepare("heat_start", NOBID_START)
    fake.execute_error = RuntimeError("power cut")
    with pytest.raises(RuntimeError):
        approve(engine, plan)
    assert [r["state"] for r in engine.ledger_rows()] == ["claimed"]
    fake.execute_error = None
    assert refused(qc.EXIT_ALREADY_COMMITTED, approve, engine, plan).extra["state"] == "uncertain"
    assert len(fake.executed()) == 1
    assert engine.session_added() == 100                          # 可能已写出去：照样占本场额度


@pytest.mark.parametrize("answer,state,code,counted", [
    ((1, {"overall": "UNCERTAIN", "platformWrites": 1}), "uncertain", qc.EXIT_ERROR_OR_UNCERTAIN, 100),
    ((1, None), "uncertain", qc.EXIT_ERROR_OR_UNCERTAIN, 100),
    ((0, {"overall": "PARTIAL", "platformWrites": 1}), "uncertain", qc.EXIT_ERROR_OR_UNCERTAIN, 100),
    ((1, {"overall": "REFUSED", "platformWrites": 0}), "failed", qc.EXIT_ERROR_OR_UNCERTAIN, 0),
    ((1, {"overall": "FAILED", "platformWrites": 0}), "failed", qc.EXIT_ERROR_OR_UNCERTAIN, 0),
    ((1, {"overall": "FAILED", "platformWrites": 1}), "uncertain", qc.EXIT_ERROR_OR_UNCERTAIN, 100),
    ((79, None), "failed", qc.EXIT_ACCOUNT_MISMATCH, 0),
    ((76, None), "uncertain", qc.EXIT_RISK_WALL, 100),
    ((130, None), "uncertain", qc.EXIT_INTERRUPTED, 100),
])
def test_non_verified_results_are_never_retried(engine, fake, answer, state, code, counted):
    plan = engine.prepare("heat_start", NOBID_START)
    fake.execute_answer = answer
    error = refused(code, approve, engine, plan)
    assert error.extra["state"] == state and engine.ledger_rows()[-1]["state"] == state
    assert engine.session_added() == counted
    fake.execute_answer = (0, {"overall": "VERIFIED"})
    refused(qc.EXIT_ALREADY_COMMITTED, approve, engine, plan)
    assert len(fake.executed()) == 1


def test_stop_many_runs_one_by_one_and_stops_at_first_problem(engine, fake):
    plan = engine.prepare("heat_stop", {"task": [NOBID, CUSTOM]})
    answers = iter([(0, {"overall": "VERIFIED"}), (1, {"overall": "REFUSED", "platformWrites": 0})])
    original = fake.__call__

    def scripted(argv):
        fake.execute_answer = next(answers) if "--execute" in argv else fake.execute_answer
        return original(argv)
    engine.runner = scripted
    error = refused(qc.EXIT_ERROR_OR_UNCERTAIN, approve, engine, plan)
    assert error.extra["state"] == "uncertain" and len(fake.executed()) == 2          # 一半成了：交人工核对
    assert all(c.count("--task") == 1 for c in fake.executed())


def test_write_lock_timeout_43(engine, fake):
    plan = engine.prepare("heat_start", NOBID_START)
    engine.lock_timeout = 0.3
    holder = qc._load_oscompat().open_lock(engine.lock_path)
    try:
        assert qc._load_oscompat().try_lock(holder)
        refused(qc.EXIT_LOCK_TIMEOUT, approve, engine, plan)
    finally:
        holder.close()
    assert fake.executed() == [] and engine.ledger_rows() == []
    assert approve(engine, plan)["state"] == "verified_success"   # 锁放开后同一张单照常执行


# ---- v2：limits.json 向后兼容与双阈值 Schema ------------------------------------------------------------------------

def _legacy_limits() -> dict:
    """旧版生产 limits.json：没有 v2 新增的 sentinel 可选字段，poll_interval_sec 为 60，fresh_read 上限内为 5。"""
    limits = copy.deepcopy(LIMITS)
    del limits["sentinel"]["pudi_stop_cost_yuan"]
    del limits["sentinel"]["nobid_confirm_sec"]
    limits["sentinel"]["poll_interval_sec"] = 60
    limits["fresh_read"]["max_age_sec"] = 5
    return limits


def test_legacy_limits_json_is_100_percent_backward_compatible(tmp_path, fake, clock):
    legacy = _legacy_limits()
    assert qc.schema_problems(legacy) == []
    workspace = tmp_path / "ws"
    workspace.mkdir()
    (workspace / "limits.json").write_text(json.dumps(legacy), encoding="utf-8")
    assert qc.load_limits(workspace / "limits.json")["sentinel"].get("pudi_stop_cost_yuan") is None
    assert qc.sentinel_setting(legacy, "pudi_stop_cost_yuan") == 30.0
    assert qc.sentinel_setting(legacy, "nobid_confirm_sec") == 300
    assert qc.sentinel_setting(legacy, "poll_interval_sec") == 60
    engine = make_engine(tmp_path, fake, clock, legacy)
    fake.tasks["90123471"] = _task("90123471", "nobid", 26.0, 0, 100)
    fake.tasks["90123471"]["name"] = "铺底-短檐-100-2h"
    fake.tasks[NOBID]["name"] = "叠投-短檐-100-1h"
    snap = engine.snapshot(fresh=True)
    # 旧配置下：叠投 26 ≥ 25 预警；铺底 26 < 默认 30 不预警
    assert [a["task_id"] for a in snap["alerts"]] == [NOBID]


@pytest.mark.parametrize("path,value,ok", [
    (("fresh_read", "max_age_sec"), 30, True),
    (("fresh_read", "max_age_sec"), 31, False),
    (("sentinel", "poll_interval_sec"), 15, True),
    (("sentinel", "poll_interval_sec"), 14, False),
    (("sentinel", "poll_interval_sec"), 301, False),
    (("sentinel", "nobid_confirm_sec"), 0, True),
    (("sentinel", "nobid_confirm_sec"), 1800, True),
    (("sentinel", "nobid_confirm_sec"), -1, False),
    (("sentinel", "nobid_confirm_sec"), 1801, False),
    (("sentinel", "pudi_stop_cost_yuan"), 5, True),
    (("sentinel", "pudi_stop_cost_yuan"), 500, True),
    (("sentinel", "pudi_stop_cost_yuan"), 4.9, False),
    (("sentinel", "pudi_stop_cost_yuan"), 501, False),
])
def test_v2_limits_schema_bounds(path, value, ok):
    limits = copy.deepcopy(LIMITS)
    limits[path[0]][path[1]] = value
    problems = qc.schema_problems(limits)
    assert (problems == []) is ok, problems
    if not ok:
        assert path[1] in problems[0]


def test_stop_loss_dual_threshold_pudi_vs_nobid(tmp_path, fake, clock):
    engine = make_engine(tmp_path, fake, clock)
    fake.tasks = {
        "90123481": {**_task("90123481", "nobid", 26.0, 0, 100), "name": "叠投-爵士-100-1h"},
        "90123482": {**_task("90123482", "nobid", 26.0, 0, 100), "name": "铺底-爵士-100-2h"},
        "90123483": {**_task("90123483", "nobid", 30.0, 0, 100), "name": "铺底-渔夫-100-3h"},
    }
    snap = engine.snapshot(fresh=True)
    assert {a["task_id"]: a["threshold"] for a in snap["alerts"]} == {"90123481": 25.0, "90123483": 30.0}
    groups = {t["task_id"]: t["group"] for t in snap["heat_tasks"]}
    assert groups == {"90123481": "叠投", "90123482": "铺底", "90123483": "铺底"}
    custom_limits = copy.deepcopy(LIMITS)
    custom_limits["sentinel"]["pudi_stop_cost_yuan"] = 20.0
    snap2 = make_engine(tmp_path / "custom", fake, clock, custom_limits).snapshot(fresh=True)
    assert {a["task_id"] for a in snap2["alerts"]} == {"90123481", "90123482", "90123483"}


# ---- v2：退出码 41 四种 abort_reason 结构化 ------------------------------------------------------------------------

def test_abort_reason_new_orders_fields(engine, fake):
    plan = engine.prepare("heat_stop", {"task": NOBID})
    fake.new_order(NOBID, 2)
    error = refused(qc.EXIT_FRESH_READ_ABORTED, approve, engine, plan)
    assert error.extra["abort_reason"] == "new_orders"
    assert (error.extra["baseline_orders"], error.extra["current_orders"]) == (0, 2)
    assert "刚新出单" in error.message


def test_abort_reason_status_changed_fields(engine, fake):
    plan = engine.prepare("heat_stop", {"task": NOBID})
    fake.tasks[NOBID]["status"] = "paused"
    error = refused(qc.EXIT_FRESH_READ_ABORTED, approve, engine, plan)
    assert error.extra["abort_reason"] == "status_changed" and error.extra["current_status"] == "paused"
    assert "状态已变化" in error.message


def test_abort_reason_read_failed_fields(engine, fake):
    plan = engine.prepare("heat_stop", {"task": NOBID})
    fake.tasks[NOBID]["metrics"] = {}
    error = refused(qc.EXIT_FRESH_READ_ABORTED, approve, engine, plan)
    assert error.extra["abort_reason"] == "read_failed" and NOBID in error.extra["detail"]
    assert "重读失败" in error.message


def test_abort_reason_read_too_slow_never_reported_as_new_orders(tmp_path, fake, clock, capsys):
    workspace = tmp_path / "ws"
    workspace.mkdir()
    limits = copy.deepcopy(LIMITS)
    (workspace / "limits.json").write_text(json.dumps(limits), encoding="utf-8")
    plan = qc.Engine(workspace, limits, fake, now=clock, hostname=lambda: HOST).prepare("heat_stop", {"task": NOBID})
    ticks = iter(range(0, 1000, 16))
    result, code = qc.run(["--workspace", str(workspace), "commit", "--plan-id", plan["plan_id"],
                           "--digest", plan["digest"], "--approved-by", APPROVER],
                          runner=fake, now=clock, hostname=lambda: HOST, clock=lambda: next(ticks))
    assert code == 41 and result["abort_reason"] == "read_too_slow"
    assert result["elapsed_sec"] == 16 and result["max_age_sec"] == 15
    assert "超时" in result["message"] and "刚新出单" not in result["message"]
    # 新出单检查关闭时，慢读同样按 read_too_slow 报
    limits["fresh_read"]["abort_on_new_orders"] = False
    (workspace / "limits.json").write_text(json.dumps(limits), encoding="utf-8")
    ticks2 = iter(range(0, 1000, 20))
    result2, code2 = qc.run(["--workspace", str(workspace), "commit", "--plan-id", plan["plan_id"],
                             "--digest", plan["digest"], "--approved-by", APPROVER, "--force-close"],
                            runner=fake, now=clock, hostname=lambda: HOST, clock=lambda: next(ticks2))
    assert code2 == 0 and result2["ok"]                 # force_close 跳过重读，直接执行成功
    assert fake.executed()


# ---- snapshot / doctor / 命令行 --------------------------------------------------------------------------------------

def test_snapshot_short_numbers_alerts_and_cache(engine, fake, clock):
    first = engine.snapshot()
    assert first["plan"]["id"] == PLAN and first["plan"]["roi_goal"] == 16.5 and not first["from_cache"]
    assert [(t["short_no"], t["task_id"], t["mode"]) for t in first["heat_tasks"]] == [(1, NOBID, "nobid"), (2, CUSTOM, "custom")]
    assert [a["rule"] for a in first["alerts"]] == ["nobid_spend_zero_orders"] and first["alerts"][0]["task_id"] == NOBID
    reads = len(fake.calls)
    assert engine.snapshot()["from_cache"] and len(fake.calls) == reads
    assert not engine.snapshot(fresh=True)["from_cache"]
    clock.at += timedelta(seconds=21)
    assert not engine.snapshot()["from_cache"]
    del fake.tasks[NOBID]                                         # 编号只增不复用
    fake.tasks["90123499"] = _task("90123499", "nobid", 5, 0, 100)
    again = engine.snapshot(fresh=True)
    assert [(t["short_no"], t["task_id"]) for t in again["heat_tasks"]] == [(2, CUSTOM), (3, "90123499")]
    assert again["alerts"] == []
    assert fake.executed() == []


def test_short_number_resolves_in_prepare(engine, fake):
    engine.snapshot()
    plan = engine.prepare("heat_stop", {"task": "#1"})
    assert plan["dy_argv_preview"][-2:] == ["--task", NOBID]


def test_doctor_reports(tmp_path, engine, fake, clock):
    report, code = engine.doctor()
    assert code == 0 and report["ok"] and report["tab_status"] == "on-site" and report["aavid_tail"] == "4821"
    assert report["account_verified"] and report["live_plans_found"] == 1
    report, code = make_engine(tmp_path, fake, clock, host="MACBOOK").doctor()
    assert code == 0 and not report["ok"] and not report["writer_host_ok"] and report["problems"]


def test_command_line_prints_one_json_and_exit_code(tmp_path, fake, clock, capsys, monkeypatch):
    workspace = tmp_path / "ws"
    workspace.mkdir()
    (workspace / "limits.json").write_text(json.dumps(LIMITS), encoding="utf-8")
    options = {"runner": fake, "now": clock, "hostname": lambda: HOST}
    params = workspace / "params.json"
    params.write_text(json.dumps({**NOBID_START, "budget": 500}), encoding="utf-8")
    result, code = qc.run(["--workspace", str(workspace), "prepare", "--action", "heat_start",
                           "--params", f"@{params}", "--source", "ai"], **options)
    assert code == 40 and result["error"] == "LIMIT_REJECTED" and result["violations"] == ["single_budget_cap"]
    result, code = qc.run(["--workspace", str(workspace), "prepare", "--action", "heat_start",
                           "--params", json.dumps(NOBID_START)], **options)
    assert code == 0 and result["plan_id"] == "Q1"
    done, code = qc.run(["--workspace", str(workspace), "commit", "--plan-id", "Q1", "--digest", result["digest"],
                         "--approved-by", APPROVER], **options)
    assert code == 0 and done["state"] == "verified_success"
    again, code = qc.run(["--workspace", str(workspace), "commit", "--plan-id", "Q1", "--digest", result["digest"],
                          "--approved-by", APPROVER], **options)
    assert code == 42 and again["error"] == "ALREADY_COMMITTED"
    for bad in (["--workspace", str(workspace), "prepare", "--act", "heat_stop", "--params", "{}"],     # 不认缩写
                ["--workspace", str(workspace), "explode"], ["--workspace", str(workspace)], ["snapshot"]):
        monkeypatch.delenv("LIVE_OPS_WORKSPACE", raising=False)
        assert qc.run(bad, **options)[1] == qc.EXIT_USAGE
    monkeypatch.setattr(qc, "run", lambda argv: ({"ok": True, "中文": "直出"}, 0))
    assert qc.main(["ledger"]) == 0
    assert json.loads(capsys.readouterr().out) == {"ok": True, "中文": "直出"}


def test_execute_flag_has_a_single_source():
    source = (TOOLS / "qc_engine.py").read_text(encoding="utf-8")
    assert source.count('argv.append("--execute")') == 1 and source.count("execute=True") == 1


# ---- 真实返回结构（2026-12 开播态只读核对：六张读表的字段照 Douyin-engineering 的投影，ID 和数是编的） -----------------

VIDEO = "7412345678901234567"


def _real_status(type_name, words, switch="on", code=0):
    return {"switch": switch, "adOptType": 0 if switch == "on" else 1, "switchEditable": True, "switchLockedBecause": None,
            "delivery": words, "deliveryType": code, "deliveryTypeName": type_name, "frozenReasonType": None,
            "diagnosis": None}


REAL_PLAN = {
    "id": PLAN, "name": "辰星一叶-全域直播", "marGoal": 2, "smartBidType": 0, "adlabScene": 15, "scene": "live",
    "status": _real_status("DeliveryOk", "投放中"), "budget": 300000000, "budgetYuan": 3000, "budgetMode": 0,
    "roi2Goal": 19.15, "externalAction": "直播间成交", "products": None,
    "stats": {"overall": {"costYuan": 2410.5, "payOrderCount": 112, "payOrderGmvYuan": 27527.91, "payRoi": 11.42,
                          "netRoi": 9.88},
              "basic": {"costYuan": 980.2, "payOrderCount": 68, "payOrderGmvYuan": 15801.0, "payRoi": 16.5,
                        "netRoi": 16.12}},
}
REAL_VIDEOS = [
    {"materialId": VIDEO, "legoMid": VIDEO, "itemId": "7580000000000000001", "videoId": "v0d00fg10000abc",
     "title": "短檐爵士帽 秋冬", "durationSeconds": 21,
     "overall": {"costYuan": 120.5, "payOrderCount": 6, "payOrderGmvYuan": 614.0, "payRoi": 5.1, "netRoi": 4.2},
     "basic": {"costYuan": 80.0, "payOrderCount": None, "payOrderGmvYuan": None, "payRoi": None, "netRoi": None}},
    {"materialId": "7412345678901234568", "legoMid": "7412345678901234568", "title": "渔夫帽 秋冬",
     "overall": {"costYuan": None, "payOrderCount": None, "payRoi": None, "netRoi": None}},
]


def _real_task(task_id, name, mode, cost, orders, budget, group="running", bid=None, goal=None):
    status = {"running": {"code": 0, "group": "running", "name": "调控中", "detail": None},
              "paused": {"code": 5, "group": "paused", "name": "已暂停", "detail": None},
              "ended": {"code": 51, "group": "ended", "name": "调控结束", "detail": "手动关停"}}[group]
    return {"id": task_id, "name": name, "status": status,
            "mode": {"code": 7 if mode == "nobid" else 0, "name": "放量投放" if mode == "nobid" else "控成本投放"},
            "goal": goal or {"externalAction": 96, "deepExternalAction": None, "deepBidType": None, "code": None,
                             "name": None if mode == "nobid" else "直播间成交"},
            "budgetYuan": budget, "bidYuan": bid, "materials": [{"kind": "video", "materialId": VIDEO, "invalid": False}],
            "metrics": {"stat_cost_for_roi2_assist": {"value": cost, "valueStr": str(cost)},
                        "total_pay_order_count_for_roi2_assist": {"value": orders, "valueStr": str(orders)}}}


REAL_BOOST = {"id": "1851000000000201", "name": "起量-1708", "budgetUnits": "20000000", "budgetYuan": 200,
              "status": {"code": 51, "name": "已终止", "running": False, "ended": True, "deleted": False},
              "metrics": {"stat_cost_for_roi2_assist": {"value": 200}, "total_pay_order_count_for_roi2_assist": {"value": 4}}}
REAL_SEARCH = {"id": "1851000000000301", "name": "抢首屏-1", "budgetYuan": 300, "ecpRoi2Goal": 12.5, "roiGoalText": "12.5",
               "status": {"code": 0, "group": "running", "name": "调控中", "detail": None},
               "goal": {"externalAction": 96, "externalActionName": "直播间成交", "deepExternalAction": 576,
                        "deepExternalActionName": "净成交ROI", "deepBidType": 1},
               "metrics": {"stat_cost_for_roi2_assist": {"value": 41.2}}}
REAL_HEATING = {"id": HEATING, "orderId": "88000001", "name": "加热1", "mode": {"code": 0, "name": "custom", "label": "控成本投放"},
                "status": _real_status("Disable", "已暂停", switch="off", code=5), "budget": 20000000, "budgetYuan": 200,
                "bid": 200000, "bidYuan": 2.0, "metrics": {"stat_cost": {"value": 10}, "show_cnt": {"value": 900}}}


class RealQc(FakeQc):
    """和 ``FakeQc`` 一样离线，只是六张读表答的是真实返回的样子。"""

    def __init__(self):
        super().__init__()
        self.plan = copy.deepcopy(REAL_PLAN)
        self.tasks = {NOBID: _real_task(NOBID, "放量-英伦叠8-100-1h-1708-1208", "nobid", 27.04, 0, 100),
                      CUSTOM: _real_task(CUSTOM, "控成本-爵士帽-200", "custom", 80, 3, 200, bid=30)}
        self.heating = copy.deepcopy(REAL_HEATING)
        self.tables = {"plan-live-videos": REAL_VIDEOS, "boost-tasks": [REAL_BOOST], "search-boost-tasks": [REAL_SEARCH]}

    def __call__(self, argv):
        if argv[2] != "doctor" and argv[3] in self.tables and not self.read_code:
            self.calls.append(list(argv))
            return qc.DyResult(0, {"rows": copy.deepcopy(self.tables[argv[3]])})
        return super().__call__(argv)


def test_real_plan_row_reads_status_goal_and_overall_numbers():
    row = qc.norm_row(REAL_PLAN)
    assert (row["status"], row["status_text"], row["ended"]) == (qc.LIVE_STATUS, "投放中", False)
    assert (row["roi"], row["cost"], row["orders"], row["net_roi"], row["pay_roi"]) == (19.15, 2410.5, 112, 9.88, 11.42)
    assert row["budget"] == 3000 and row["id"] == PLAN                    # 预算认 budgetYuan，不认 1/100000 元的原始值
    off = qc.norm_row({**REAL_PLAN, "status": _real_status("LiveRoomOff", "直播间未开播", code=114)})
    assert (off["status"], off["status_text"]) == (qc.OFF_STATUS, "直播间未开播")
    assert qc.norm_row({**REAL_PLAN, "status": _real_status("Disable", "已暂停", "off", 5)})["status"] == "disable"
    assert qc.norm_row({**REAL_PLAN, "budgetYuan": None})["budget"] is None
    assert qc.norm_row({**REAL_PLAN, "stats": None})["cost"] is None       # 没有统计：读不到就是读不到


@pytest.mark.parametrize("given,word", [
    ("delivery-ok", "delivery-ok"), ("DeliveryOk", "delivery-ok"), ("deliveryOk", "delivery-ok"),
    ("live-room-off", "live-room-off"), ("LiveRoomOff", "live-room-off"), ({"deliveryTypeName": "LiveRoomOff"}, "live-room-off"),
    ({"text": "DeliveryOk"}, "delivery-ok"), ("running", "running"), ("调控中", "调控中"), (None, ""),
])
def test_status_spellings_are_one(given, word):
    assert qc.norm_row({"id": "1", "status": given})["status"] == word


def test_real_video_rows_carry_the_material_id():
    rows = [qc.norm_row(r) for r in REAL_VIDEOS]
    assert [r["id"] for r in rows] == [VIDEO, "7412345678901234568"] and all(r["id"].isdigit() for r in rows)
    assert rows[0]["name"] == "短檐爵士帽 秋冬" and (rows[0]["cost"], rows[0]["orders"]) == (120.5, 6)
    assert rows[1]["cost"] is None and qc.norm_row({"legoMid": "74123", "title": "x"})["id"] == "74123"


def test_real_heat_task_rows():
    row = qc.norm_row(_real_task(NOBID, "放量-英伦叠8-100-1h-1708-1208", "nobid", 27.04, 0, 100))
    assert (row["id"], row["mode"], row["goal"], row["video_id"]) == (NOBID, "nobid", None, VIDEO)
    assert (row["cost"], row["orders"], row["budget"], row["status"], row["ended"]) == (27.04, 0, 100, "调控中", False)
    ended = qc.norm_row(_real_task("90123458", "放量-旧", "nobid", 100, 2, 100, group="ended"))
    assert ended["ended"] and ended["status"] == "调控结束"
    assert qc.norm_row({"id": "1", "status": {"code": 12, "group": "ended", "name": None}})["ended"]
    assert not qc.norm_row({"id": "1", "status": {"code": 5, "group": "paused", "name": "已暂停"}})["ended"]
    assert not qc.norm_row({"id": "1", "status": {"code": 999, "group": None, "name": None}})["ended"]      # 不认识：不当结束
    net = _real_task(CUSTOM, "控成本-净ROI", "custom", 50, 2, 200,
                     goal={"externalAction": 96, "deepExternalAction": 576, "deepBidType": 1, "code": 576, "name": None})
    assert qc.norm_row(net)["goal"] == "net-roi"
    assert qc.norm_row(_real_task(CUSTOM, "控成本-成交", "custom", 50, 2, 200, bid=30))["goal"] == "deal"


def test_real_boost_search_and_heating_rows():
    boost = qc.norm_row(REAL_BOOST)
    assert boost["ended"] and (boost["status"], boost["budget"], boost["cost"], boost["orders"]) == ("已终止", 200, 200, 4)
    assert qc.norm_row({"id": "1", "status": {"code": 51, "name": "已终止"}})["ended"]         # 只有名字也认得出
    assert not qc.norm_row({"id": "1", "status": {"code": 0, "name": "投放中", "running": True, "ended": False}})["ended"]
    search = qc.norm_row(REAL_SEARCH)
    assert (search["goal"], search["roi"], search["budget"], search["ended"]) == ("net-roi", 12.5, 300, False)
    assert qc.norm_row({"id": "1", "goal": {"externalActionName": "直播间成交", "deepExternalActionName": None}})["goal"] == "deal"
    heating = qc.norm_row(REAL_HEATING)
    assert (heating["id"], heating["mode"], heating["status"], heating["status_text"]) == (HEATING, "custom", "disable", "已暂停")
    assert (heating["budget"], heating["bid"], heating["cost"]) == (200, 2.0, 10)             # 不是 20000000 / 200000


def test_real_shapes_end_to_end(tmp_path, clock):
    fake = RealQc()
    for n in range(30):                                                    # 一天两百多条里大多是历史「调控结束」
        fake.tasks[f"9020{n:04d}"] = _real_task(f"9020{n:04d}", f"放量-旧{n}", "nobid", 100 + n, 1, 100, group="ended")
    fake.tasks["90123470"] = _real_task("90123470", "放量-暂停的", "nobid", 5, 0, 100, group="paused")
    limits = copy.deepcopy(LIMITS)
    limits["account"]["default_live_plan_id"] = ""                         # 靠状态自己找在投的大计划
    engine = make_engine(tmp_path, fake, clock, limits)
    report, code = engine.doctor()
    assert code == 0 and report["ok"] and report["live_plans_found"] == 1
    snap = engine.snapshot(fresh=True)
    assert snap["plan"] == {"id": PLAN, "name": "辰星一叶-全域直播", "status": "delivery-ok", "status_text": "投放中",
                            "roi_goal": 19.15, "budget": 3000, "overall_cost": 2410.5, "overall_orders": 112,
                            "overall_pay_roi": 11.42, "overall_net_roi": 9.88, "overall_gmv": 27527.91,
                            "basic": {"basic_cost": 980.2, "basic_orders": 68, "basic_gmv": 15801.0,
                                      "basic_net_roi": 16.12, "basic_pay_roi": 16.5,
                                      "basic_cost_share": pytest.approx(980.2 / 2410.5, rel=1e-3)}}
    assert snap["summary_text"] == "16:15 直播快报｜消耗 ¥2410.5 / 112单 / 净ROI 9.88｜追投 在投 2 / 总 33｜预警 1 条"
    assert snap["alerts"][0]["summary"] == "#1 已花 ¥27.04 · 0单｜放量-英伦叠8-100-1h-1708-1208"
    tasks = snap["heat_tasks"]
    assert [t["task_id"] for t in tasks[:3]] == [NOBID, CUSTOM, "90123470"]          # 预警的、在投的（花得多的在前）
    assert [t["short_no"] for t in tasks[:3]] == [1, 2, 3] and all(t["ended"] and t["short_no"] is None for t in tasks[3:])
    assert [t["cost"] for t in tasks[3:6]] == [129, 128, 127] and tasks[0]["video_id"] == VIDEO
    assert [v["id"] for v in snap["videos"]] == [VIDEO, "7412345678901234568"]
    assert snap["boost_tasks"][0]["ended"] and snap["heating_plans"][0]["status"] == "disable"
    start = engine.prepare("heat_start", {"mode": "nobid", "budget": 100, "duration": 1, "video_keyword": "爵士帽"})
    argv = start["dy_argv_preview"]
    assert argv[argv.index("--videos") + 1] == VIDEO and argv[argv.index("--id") + 1] == PLAN
    stop = engine.prepare("heat_stop", {"task": "#1"})
    assert stop["baseline_metrics"] == {"cost": 27.04, "orders": 0} and stop["requires_fresh_read"]
    fake.plan["status"] = _real_status("LiveRoomOff", "直播间未开播", code=114)
    assert engine.doctor()[0]["live_plans_found"] == 0
    assert fake.executed() == []


def test_summary_says_unknown_instead_of_zero(engine, fake):
    del fake.plan["metrics"]
    text = engine.snapshot(fresh=True)["summary_text"]
    assert "消耗 ¥— / —单 / 净ROI —" in text and "在投 2 / 总 2" in text


# ---- v2：看板热快照只读适配器 ---------------------------------------------------------------------------------------

def _dashboard_payload() -> dict:
    return {"plan": copy.deepcopy(REAL_PLAN), "heat_tasks": [_real_task(NOBID, "叠投-爵士-100-1h", "nobid", 27.0, 0, 100)],
            "videos": copy.deepcopy(REAL_VIDEOS), "boost_tasks": [], "search_boost_tasks": [copy.deepcopy(REAL_SEARCH)],
            "heating_plans": []}


def _write_dashboard(path: Path, payload, mtime: float = None):
    path.write_text(payload if isinstance(payload, str) else json.dumps(payload, ensure_ascii=False), encoding="utf-8")
    if mtime is not None:
        os.utime(path, (mtime, mtime))


def test_dashboard_snapshot_hit_skips_chrome(tmp_path, fake, clock):
    dash = tmp_path / "dashboard.json"
    now_ts = clock().timestamp()
    _write_dashboard(dash, _dashboard_payload(), mtime=now_ts - 30)
    engine = make_engine(tmp_path, fake, clock, dashboard_snapshot_path=str(dash))
    snap = engine.snapshot()
    assert snap["from_cache"] is True and snap["cache_source"] == "dashboard"
    assert snap["plan"]["id"] == PLAN and snap["plan"]["basic"]["basic_cost"] == 980.2
    assert len(snap["heat_groups"]["搜索"]["running"]) == 1       # 看板里的搜索抢首屏也归进五分组
    assert fake.calls == []                                       # 一次千川都没打


def test_dashboard_snapshot_expired_or_invalid_falls_back_to_chrome(tmp_path, fake, clock):
    now_ts = clock().timestamp()
    cases = [(_dashboard_payload(), now_ts - 91), ("{broken json", now_ts),
             ({"plan": {"name": "缺 id"}}, now_ts), ({"plan": REAL_PLAN, "heat_tasks": "bad"}, now_ts)]
    for i, (payload, mtime) in enumerate(cases):
        dash = tmp_path / f"dashboard-{i}.json"
        _write_dashboard(dash, payload, mtime=mtime)
        assert qc._load_dashboard_snapshot(dash, 90, now_ts=now_ts) is None
        fake.calls.clear()
        snap = make_engine(tmp_path / f"case-{i}", fake, clock, dashboard_snapshot_path=str(dash)).snapshot(fresh=False)
        assert snap["from_cache"] is False and fake.calls           # 回退直连千川六路只读


def test_fresh_prepare_and_commit_never_use_dashboard(tmp_path, fake, clock):
    dash = tmp_path / "dashboard.json"
    _write_dashboard(dash, _dashboard_payload(), mtime=clock().timestamp())
    limits = copy.deepcopy(LIMITS)
    limits["account"]["default_live_plan_id"] = ""
    engine = make_engine(tmp_path, fake, clock, limits, dashboard_snapshot_path=str(dash))
    snap = engine.snapshot(fresh=True)
    assert snap["from_cache"] is False and fake.calls              # --fresh 强制直读
    fake.calls.clear()
    plan = engine.prepare("heat_stop", {"task": NOBID})
    assert fake.calls and all("--execute" not in c for c in fake.calls)
    fake.calls.clear()
    approve(engine, plan)
    assert fake.executed() and fake.executed()[0][3] == "heat-stop"


def test_dashboard_max_age_configurable_via_limits_and_env(tmp_path, fake, clock, monkeypatch):
    dash = tmp_path / "dashboard.json"
    now_ts = clock().timestamp()
    _write_dashboard(dash, _dashboard_payload(), mtime=now_ts - 120)
    limits = copy.deepcopy(LIMITS)
    limits["runtime"].update(dashboard_snapshot_path=str(dash), dashboard_max_age_sec=150)
    assert make_engine(tmp_path, fake, clock, limits).snapshot()["cache_source"] == "dashboard"
    monkeypatch.setenv("LIVE_OPS_DASHBOARD_MAX_AGE_SEC", "60")
    assert qc._load_dashboard_snapshot(dash, 60, now_ts=now_ts) is None
    snap = make_engine(tmp_path / "second", fake, clock).snapshot()
    assert snap["from_cache"] is False


# ---- v2：三表 snapshot 口径 / 增量 / 素材 / 五分组 --------------------------------------------------------------------

def test_three_table_snapshot_basic_deltas_videos_and_groups(tmp_path, fake, clock):
    fake = RealQc()
    fake.plan = copy.deepcopy(REAL_PLAN)
    fake.tables = {
        "plan-live-videos": [
            {"materialId": "7412345678901234567", "title": "短檐爵士帽", "impressions": 10000, "clicks": 250,
             "overall": {"costYuan": 120.5, "payOrderCount": 6, "netRoi": 4.2}},
            {"materialId": "7412345678901234568", "title": "渔夫帽", "impressions": 5000,
             "cpm": 30.0, "ctr": 4.5, "overall": {"costYuan": 60.0, "payOrderCount": 2, "netRoi": 3.1}},
        ],
        "boost-tasks": [copy.deepcopy(REAL_BOOST)],
        "search-boost-tasks": [copy.deepcopy(REAL_SEARCH)],
    }
    fake.tasks = {
        "90123501": _real_task("90123501", "叠投-爵士-100-1h", "nobid", 30, 1, 100),
        "90123502": _real_task("90123502", "放量-画面-直投-200-2h", "nobid", 40, 0, 200),
        "90123503": _real_task("90123503", "铺底-短檐-100-3h", "nobid", 10, 0, 100),
        "90123504": _real_task("90123504", "控本-爵士-200", "custom", 80, 3, 200, bid=30),
        "90123505": _real_task("90123505", "叠投-旧-已暂停", "nobid", 15, 0, 100, group="paused"),
        "90123506": _real_task("90123506", "铺底-旧-已结束", "nobid", 20, 1, 100, group="ended"),
    }
    engine = make_engine(tmp_path, fake, clock)
    first = engine.snapshot(fresh=True)
    assert first["deltas"]["prev_snapshot_at"] is None and first["deltas"]["overall_cost_delta"] is None
    basic = first["plan"]["basic"]
    assert basic["basic_cost"] == 980.2 and basic["basic_orders"] == 68 and basic["basic_net_roi"] == 16.12
    assert basic["basic_cost_share"] == pytest.approx(980.2 / 2410.5, rel=1e-3)
    videos = first["videos"]
    assert [v["material_id"] for v in videos] == ["7412345678901234567", "7412345678901234568"]
    assert (videos[0]["cpm"], videos[0]["ctr"]) == (12.05, 2.5)
    assert (videos[1]["cpm"], videos[1]["ctr"]) == (30.0, 4.5)
    groups = first["heat_groups"]
    assert set(groups) == {"叠投", "放量·画面", "铺底", "控本", "搜索"}
    assert [t["short_no"] for t in groups["叠投"]["running"]] == [1]
    assert groups["叠投"]["inactive_summary"]["count"] == 1 and groups["叠投"]["inactive_summary"]["cost"] == 15
    assert groups["铺底"]["inactive_summary"]["count"] == 1 and groups["铺底"]["inactive_summary"]["orders"] == 1
    assert groups["控本"]["running"][0]["remaining"] == 120
    assert len(groups["搜索"]["running"]) == 1 and groups["搜索"]["running"][0]["target_roi"] == 12.5

    # 第二轮：过了本地缓存 TTL，直连千川，指标上涨 → 增量与较上轮时间正确
    clock.at += timedelta(seconds=25)
    fake.plan["stats"]["overall"]["costYuan"] = 2510.5
    fake.plan["stats"]["overall"]["payOrderCount"] = 115
    fake.plan["stats"]["basic"]["costYuan"] = 1020.2
    fake.tasks["90123501"]["metrics"]["stat_cost_for_roi2_assist"]["value"] = 45
    second = engine.snapshot()
    assert second["from_cache"] is False
    assert second["deltas"]["prev_snapshot_at"] == "2026-12-08T16:15:02+08:00"
    assert second["deltas"]["overall_cost_delta"] == 100.0
    assert second["deltas"]["overall_orders_delta"] == 3
    assert second["deltas"]["basic_cost_delta"] == 40.0
    assert second["deltas"]["group_cost_deltas"]["叠投"] == 15.0


# ---- v2：三表竖屏 PNG 战报 ------------------------------------------------------------------------------------------

def test_render_card_v2_three_table_png_and_alert_summary(tmp_path, fake, clock):
    fake.plan = copy.deepcopy(REAL_PLAN)
    fake.tasks["90123510"] = _real_task("90123510", "铺底-英伦爵士帽秋冬加绒加厚加长款-100-3h", "nobid", 35.0, 0, 100)
    engine = make_engine(tmp_path, fake, clock)
    snap = engine.snapshot(fresh=True, png="auto")
    assert snap["problems"] == [] and snap["png_path"]
    png = Path(snap["png_path"])
    raw = png.read_bytes()
    assert raw[:8] == b"\x89PNG\r\n\x1a\n"
    from PIL import Image
    with Image.open(png) as im:
        assert im.format == "PNG" and im.width == 1080 and im.height > 1400
    assert any(a["summary"].startswith("#3 已花 ¥35 · 0单｜铺底-") for a in snap["alerts"])


def test_render_card_handles_legacy_snapshot_and_missing_font(tmp_path, engine, monkeypatch):
    legacy = engine.snapshot(fresh=True)
    for key in ("heat_groups", "deltas", "videos", "boost_summary"):
        legacy.pop(key, None)
    legacy["plan"].pop("basic", None)
    out = tmp_path / "legacy.png"
    render_card.render(legacy, out)
    assert out.is_file() and out.stat().st_size > 5000
    monkeypatch.setattr(render_card, "FONTS", {"regular": ("/nonexistent/font.ttf",), "bold": ()})
    with pytest.raises(render_card.RenderError):
        render_card.render(legacy, tmp_path / "no-font.png")
    snap = engine.snapshot(fresh=True, png="auto")
    assert snap["ok"] and "战报图没画成" in snap["problems"][-1]


# ---- v2：task-spec 重建参数只读提取 ----------------------------------------------------------------------------------

def test_task_spec_extracts_nobid_custom_net_roi_and_deal(tmp_path, fake, clock):
    fake = RealQc()
    t1 = _real_task(NOBID, "放量-英伦叠8-100-1.5h-1708-1208", "nobid", 27.04, 0, 100)
    t1.update(startTime=1700000000, endTime=1700005400, startTimeText="2026-12-08 16:00", endTimeText="2026-12-08 17:30")
    t2 = _real_task(CUSTOM, "控本-爵士-200-4.5", "custom", 80, 3, 200,
                    goal={"externalAction": 169, "deepExternalAction": 576, "code": 576, "name": "净成交ROI"})
    t2["ecpRoi2Goal"] = 4.5
    t3 = _real_task("90123520", "控本-成交-200-30", "custom", 80, 3, 200, bid=30)
    fake.tasks = {NOBID: t1, CUSTOM: t2, "90123520": t3}
    engine = make_engine(tmp_path, fake, clock)
    engine.snapshot(fresh=True)
    s1 = engine.inspect_task_for_rebuild("#1")
    assert (s1["mode"], s1["budget_yuan"], s1["duration_hours"], s1["video_id"]) == ("nobid", 100, 1.5, VIDEO)
    assert s1["video_title"] == "短檐爵士帽 秋冬" and s1["short_id"] == "#1"
    s2 = engine.inspect_task_for_rebuild(CUSTOM)
    assert (s2["mode"], s2["target_roi"], s2["budget_yuan"]) == ("custom_net_roi", 4.5, 200)
    s3 = engine.inspect_task_for_rebuild("90123520")
    assert (s3["mode"], s3["bid_yuan"]) == ("custom_deal", 30)
    assert fake.executed() == []


def test_task_spec_missing_fields_and_unknown_ref_exit_2(tmp_path, fake, clock):
    bad = _real_task(NOBID, "放量-缺时长", "nobid", 10, 0, 100)
    no_roi = _real_task(CUSTOM, "控本-缺ROI", "custom", 10, 0, 100,
                        goal={"externalAction": 169, "deepExternalAction": 576, "code": 576, "name": "净成交ROI"})
    fake.tasks = {NOBID: bad, CUSTOM: no_roi}
    workspace = tmp_path / "ws"
    workspace.mkdir()
    (workspace / "limits.json").write_text(json.dumps(LIMITS), encoding="utf-8")
    result, code = qc.run(["--workspace", str(workspace), "task-spec", "--ref", NOBID], runner=fake)
    assert code == 2 and "duration_hours" in result["message"]
    result, code = qc.run(["--workspace", str(workspace), "task-spec", "--ref", CUSTOM], runner=fake)
    assert code == 2 and "target_roi" in result["message"]
    result, code = qc.run(["--workspace", str(workspace), "task-spec", "--ref", "99999999"], runner=fake)
    assert code == 2 and "没找到" in result["message"]
    assert fake.executed() == []
    good = _real_task(NOBID, "叠投-爵士-100-1h", "nobid", 10, 0, 100, group="ended")
    good["durationHours"] = 1
    fake.tasks = {NOBID: good}
    result, code = qc.run(["--workspace", str(workspace), "task-spec", "--ref", NOBID], runner=fake)
    assert code == 0 and result["ok"] and result["duration_hours"] == 1 and result["status"] == "调控结束"


# ---- v2 M2 顺手修补：node_bin 与缓存行重建字段 / 在投计数 -------------------------------------------------------------

def test_node_runner_honours_node_bin_argument_and_env(monkeypatch):
    calls = []

    class Done:
        returncode = 0
        stdout = b'{"rows": []}'
        stderr = b""

    monkeypatch.setattr(qc.subprocess, "run", lambda argv, **kw: calls.append(argv) or Done())
    monkeypatch.delenv("LIVE_OPS_NODE_BIN", raising=False)
    qc.node_runner("/dy", "http://127.0.0.1:9224")(["node", "bin/dy.mjs", "qianchuan", "doctor"])
    qc.node_runner("/dy", "http://127.0.0.1:9224", node_bin=r"C:\Tools\nodejs\node.exe")(
        ["node", "bin/dy.mjs", "qianchuan", "doctor"])
    monkeypatch.setenv("LIVE_OPS_NODE_BIN", "/opt/node/bin/node")
    qc.node_runner("/dy", "http://127.0.0.1:9224")(["node", "bin/dy.mjs", "qianchuan", "doctor"])
    assert [c[0] for c in calls] == ["node", r"C:\Tools\nodejs\node.exe", "/opt/node/bin/node"]
    assert all(c[1] == "bin/dy.mjs" for c in calls)


def test_engine_node_bin_and_cached_heat_task_rebuild_fields(tmp_path, fake, clock):
    t1 = _real_task(NOBID, "叠投-爵士-100-1h", "nobid", 27, 0, 100)
    t1["ecpRoi2Goal"] = 4.2
    t1.update(startTime=1700000000, endTime=1700003600)
    fake.tasks = {NOBID: t1, CUSTOM: {**_task(CUSTOM, "custom", 80, 3, 200, 30), "status": "paused"}}
    engine = make_engine(tmp_path, fake, clock, node_bin="/custom/node")
    snap = engine.snapshot(fresh=True)
    row = next(t for t in snap["heat_tasks"] if t["task_id"] == NOBID)
    assert (row["roi"], row["duration_hours"]) == (4.2, 1.0)
    assert "在投 1 / 总 2" in snap["summary_text"]               # 已暂停不计入「在投」
    # 实时列表暂时查不到该任务时，回退读缓存也能拿到完整重建参数
    fake.tasks = {}
    spec = engine.inspect_task_for_rebuild(NOBID)
    assert (spec["mode"], spec["budget_yuan"], spec["duration_hours"], spec["target_roi"]) == ("nobid", 100, 1.0, 4.2)
    plan = engine.prepare("heat_start", {"mode": "custom", "goal": "deal", "material": "live",
                                         "budget": 200, "bid": 30, "videos": ["74123456789"]})
    assert plan["dy_argv_preview"][0] == "/custom/node" and fake.executed() == []
