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
import threading
import time
from datetime import datetime, timedelta, timezone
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
        "plan_roi": "ga", "boost_start": "ga", "boost_edit": "beta", "boost_pause": "beta", "boost_stop": "beta",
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
        self.plan = {"id": PLAN, "scene": "uni", "name": "辰星一叶-全域直播", "status": "delivery-ok", "roiGoal": 16.5, "budget": 3000,
                     "metrics": {"stat_cost": 2410.5, "pay_order_count": 112}}
        self.tasks = {NOBID: _task(NOBID, "nobid", 26.4, 0, 100), CUSTOM: _task(CUSTOM, "custom", 80, 3, 200, 30)}
        self.heating = {"id": HEATING, "name": "加热1", "status": "running", "bid": 2.0, "budget": 200,
                        "metrics": {"stat_cost": 10, "pay_order_count": 1}}
        self.read_code = 0
        self.default_success = {"overall": "VERIFIED", "executed": True, "platformWrites": 1}
        self.execute_answer = (0, self.default_success)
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
            rows = copy.deepcopy(reads[command])
            if command == "heat-tasks" and "--task" in argv:
                wanted = argv[argv.index("--task") + 1].split(",")
                rows = [t for t in rows if t["id"] in wanted]
                for task in rows:
                    if task["status"] == "running":
                        task["status"] = {"group": "running", "code": 0}
            return qc.DyResult(0, {"rows": rows, "complete": True,
                                  **({"planId": self.plan["id"], "plan": self.plan,
                                      "filters": {"status": {"code": 30}} if "--status" in argv else {},
                                      "day": argv[argv.index("--date")+1] if "--date" in argv else ""} if command == "heat-tasks" else {})})
        if "--execute" not in argv:
            parent = {"id": self.plan["id"], "scene": self.plan.get("scene"), "marGoal": 2}
            target = argv[argv.index("--task") + 1] if "--task" in argv else parent["id"]
            data = {"overall": "PREVIEW_ONLY", "executed": False, "platformWrites": 0,
                    **({"state": [parent]} if command == "plan-roi" else {"plan": parent})}
            if command in ("boost-edit", "heat-bid", "boost-stop"):
                data["task"] = {"id": argv[argv.index("--from") + 1] if command == "boost-stop" else target}
            if command == "boost-pause":
                data.update(task={"id": argv[argv.index("--from") + 1], "deliveryType": 0}, optType=2, to="paused")
            if command == "heat-edit":
                data["task"] = copy.deepcopy(self.tasks.get(target, {"id": target}))
                if "--videos" in argv:
                    data["to"] = {"videos": argv[argv.index("--videos") + 1].split(",")}
            if command == "boost-edit":
                data["steps"] = {k: {"outcome": "PREVIEW"} for k in ("budget", "duration") if "--" + k in argv}
            data["items"] = [{"outcome": "PREVIEW", "targetId": target, "blocked": False, "unlocated": False}
                             for _ in range(len(data.get("steps", {})) or 1)]
            return qc.DyResult(0, data)
        if self.execute_error:
            raise self.execute_error
        code, data = self.execute_answer
        if command == "heat-start" and data is self.default_success:
            task = data.get("taskId", "91000001")
            data = {**data, "taskId": task, "plan": {"id": self.plan["id"], "scene": self.plan["scene"]},
                    "readBack": {"lookup": "taskId", "createdId": task, "task": {"id": task}, "problems": []}}
        if command == "heat-stop" and data and data.get("overall") == "VERIFIED" and "readBack" not in data:
            tid = argv[argv.index("--task") + 1]
            data = {**data, "plan": self.plan, "readBack": {"task": {"id": tid, "status": {"group": "ended"}}}}
        return qc.DyResult(code, data)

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
    assert plan["dy_argv_preview"][plan["dy_argv_preview"].index("--duration") + 1] == "1.5"
    assert "--name" in plan["dy_argv_preview"]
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
    if action == "plan_roi" and "from" in params:
        fake.plan["roiGoal"] = params["from"]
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


def test_budget_edit_commits_when_budget_unchanged(engine, fake):
    plan = engine.prepare("heat_edit", {"task": NOBID, "add_budget": 200})
    assert approve(engine, plan)["state"] == "verified_success"
    sent = fake.executed()[0]
    assert sent[sent.index("--budget") + 1] == "300"


@pytest.mark.parametrize("params", [{"add_budget": 200}, {"budget": 300}])
def test_budget_changed_before_commit_is_refused(engine, fake, params):
    plan = engine.prepare("heat_edit", {"task": NOBID, **params})        # 出单时 ¥100 → ¥300
    fake.tasks[NOBID]["budgetYuan"] = 1000                                # 批准前被手动改成 ¥1000
    error = refused(qc.EXIT_USAGE, approve, engine, plan)
    assert "1000" in error.message and "重新出单" in error.message
    assert fake.executed() == [] and engine.ledger_rows() == []


def test_second_add_budget_on_the_same_baseline_is_refused(engine, fake):
    first = engine.prepare("heat_edit", {"task": NOBID, "add_budget": 100})
    second = engine.prepare("heat_edit", {"task": NOBID, "add_budget": 100})   # 两张都按 ¥100 基线算成 ¥200
    approve(engine, first)
    fake.tasks[NOBID]["budgetYuan"] = 200
    refused(qc.EXIT_USAGE, approve, engine, second)
    assert len(fake.executed()) == 1 and engine.ledger()["session_added_budget_yuan"] == 100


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
    ((1, {"overall": "REFUSED", "platformWrites": 0, "plan": {"id": PLAN, "scene": "uni"}}), "failed", qc.EXIT_ERROR_OR_UNCERTAIN, 0),
    ((1, {"overall": "FAILED", "platformWrites": 0, "plan": {"id": PLAN, "scene": "uni"}}), "failed", qc.EXIT_ERROR_OR_UNCERTAIN, 0),
    ((1, {"overall": "FAILED", "platformWrites": 1}), "uncertain", qc.EXIT_ERROR_OR_UNCERTAIN, 100),
    ((79, None), "uncertain", qc.EXIT_ACCOUNT_MISMATCH, 100),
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
    answers = iter([fake.execute_answer, (1, {"overall": "REFUSED", "platformWrites": 0})])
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
    "id": PLAN, "name": "辰星一叶-全域直播", "marGoal": 2, "smartBidType": 0, "adlabScene": 0, "scene": "uni",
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
            return qc.DyResult(0, {"rows": copy.deepcopy(self.tables[argv[3]]), "complete": True})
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
    return {"complete": True, "aavid": LIMITS["account"]["expect_aavid"], "shopId": LIMITS["account"]["expect_shop_id"],
            "plan": copy.deepcopy(REAL_PLAN), "heat_tasks": [_real_task(NOBID, "叠投-爵士-100-1h", "nobid", 27.0, 0, 100)],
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
    cases = [(_dashboard_payload(), now_ts - 151), ("{broken json", now_ts),
             ({"plan": {"name": "缺 id"}}, now_ts), ({"plan": REAL_PLAN, "heat_tasks": "bad"}, now_ts)]
    for i, (payload, mtime) in enumerate(cases):
        dash = tmp_path / f"dashboard-{i}.json"
        _write_dashboard(dash, payload, mtime=mtime)
        assert qc._load_dashboard_snapshot(dash, 150, now_ts=now_ts) is None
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
    _write_dashboard(dash, _dashboard_payload(), mtime=now_ts - 180)
    limits = copy.deepcopy(LIMITS)
    limits["runtime"].update(dashboard_snapshot_path=str(dash), dashboard_max_age_sec=200)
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
             "uploadTime": "2026-12-07 10:00:00", "createTime": "2026-12-07 09:58:00",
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
    # 上传时间带给参谋（运营说「除了最老的那条」时靠它挑，不靠名字猜）；读不到留空
    assert (videos[0]["upload_time"], videos[1]["upload_time"]) == ("2026-12-07 10:00:00", "")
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


# ---- 千川乘方：ROI 目标对照综合营销 ROI、素材无基础口径 ------------------------------------------------------------

def _uni_roi_plan(**over):
    """乘方计划行：形状照 Douyin-engineering 的 --scene overall 期望输出（adlabScene 1、scene overall、stats.overallMarketing）。"""
    plan = copy.deepcopy(REAL_PLAN)
    plan.update({"adlabScene": 1, "scene": "overall", "roi2Goal": 17.8})
    plan["stats"]["overallMarketing"] = {
        "overall": {"roi": 3.01, "costYuan": 302.5, "settleAmountYuan": 910.0},
        "basic": {"roi": None, "costYuan": 402, "settleAmountYuan": 0}}
    plan.update(over)
    return plan


# 乘方素材行：基础口径各项都是 null（数据集没有基础口径）
UNI_ROI_VIDEOS = [
    {"materialId": "7412345678901234567", "title": "短檐爵士帽", "impressions": 10000, "clicks": 250,
     "overall": {"costYuan": 120.5, "payOrderCount": 6, "netRoi": 4.2},
     "basic": {"costYuan": None, "payOrderCount": None, "payOrderGmvYuan": None, "payRoi": None, "netRoi": None}},
    {"materialId": "7412345678901234568", "title": "渔夫帽", "impressions": 5000,
     "overall": {"costYuan": 60.0, "payOrderCount": 2, "netRoi": 3.1}},
]


def test_uni_roi_plan_row_reads_scene_and_marketing_roi():
    row = qc.norm_row(_uni_roi_plan())
    assert row["scene"] == "overall"
    assert (row["marketing_roi"], row["marketing_cost"], row["marketing_settle_amount"]) == (3.01, 302.5, 910.0)
    assert (row["roi"], row["net_roi"]) == (17.8, 9.88)                    # 目标和净 ROI 照旧，综合营销 ROI 单独放
    assert row["basic"]["cost"] == 980.2                                   # 计划级 basic 在乘方下照常
    # 综合营销读不到就是 None，不拿净 ROI 顶
    bare = _uni_roi_plan()
    del bare["stats"]["overallMarketing"]
    assert qc.norm_row(bare)["marketing_roi"] is None
    assert qc.norm_row({**bare, "stats": {**bare["stats"], "overallMarketing": {"overall": {"roi": None}}}})["marketing_roi"] is None
    # 全域计划：没有乘方口径，行里即便带了 overallMarketing 也不当乘方
    uni = qc.norm_row({**REAL_PLAN, "adlabScene": 0, "scene": "uni"})
    assert (uni["scene"], uni["marketing_roi"], uni["marketing_cost"], uni["marketing_settle_amount"]) == ("uni", None, None, None)
    assert qc.norm_row({**REAL_PLAN, "adlabScene": 15, "scene": "live"})["scene"] is None
    leaked = _uni_roi_plan(adlabScene=0, scene="uni")
    assert qc.norm_row(leaked)["marketing_roi"] is None
    assert qc.norm_row({"id": "1", "adlabScene": 1})["scene"] == "overall"


def test_uni_roi_snapshot_shows_marketing_roi_and_blank_material_basic(tmp_path, clock):
    fake = RealQc()
    fake.plan = _uni_roi_plan()
    fake.tables = {"plan-live-videos": copy.deepcopy(UNI_ROI_VIDEOS), "boost-tasks": [], "search-boost-tasks": []}
    engine = make_engine(tmp_path, fake, clock)
    snap = engine.snapshot(fresh=True, png="auto")
    plan = snap["plan"]
    assert snap["problems"] == [] and snap["png_path"]
    assert (plan["scene"], plan["marketing_roi"], plan["marketing_cost"], plan["marketing_settle_amount"]) == (
        "overall", 3.01, 302.5, 910.0)
    assert (plan["roi_goal"], plan["overall_net_roi"]) == (17.8, 9.88)
    assert "综合营销ROI 3.01" in snap["summary_text"] and "净ROI 9.88" in snap["summary_text"]
    assert plan["basic"]["basic_cost"] == 980.2 and plan["basic"]["basic_net_roi"] == 16.12   # 计划级基础口径照常
    assert [v["basic_cost"] for v in snap["videos"]] == [None, None]                           # 素材基础口径留空，不是 0
    assert [v["cost"] for v in snap["videos"]] == [120.5, 60.0]
    # 综合营销 ROI 读不到：写「—」，不拿净 ROI 顶
    gap = _uni_roi_plan()
    gap["stats"]["overallMarketing"]["overall"]["roi"] = None
    fake.plan = gap
    assert "综合营销ROI —" in engine.snapshot(fresh=True)["summary_text"]


def test_uni_roi_marketing_roi_survives_the_snapshot_cache_roundtrip(tmp_path, clock):
    fake = RealQc()
    fake.plan = _uni_roi_plan()
    engine = make_engine(tmp_path, fake, clock)
    fresh = engine.snapshot(fresh=True)
    again = engine.snapshot()
    assert again["from_cache"] and again["plan"]["marketing_roi"] == fresh["plan"]["marketing_roi"] == 3.01


def test_default_scene_plan_snapshot_is_unchanged(tmp_path, clock):
    fake = RealQc()
    fake.plan = copy.deepcopy(REAL_PLAN)
    snap = make_engine(tmp_path, fake, clock).snapshot(fresh=True)
    assert not {"scene", "marketing_roi", "marketing_cost", "marketing_settle_amount"} & set(snap["plan"])
    assert "综合营销" not in snap["summary_text"]


def test_uni_roi_card_labels_marketing_roi_and_default_card_has_no_extra_tiles(tmp_path, clock):
    fake = RealQc()
    fake.plan = _uni_roi_plan()
    uni_snap = make_engine(tmp_path, fake, clock).snapshot(fresh=True)
    fake.plan = copy.deepcopy(REAL_PLAN)
    default_snap = make_engine(tmp_path / "d", fake, clock).snapshot(fresh=True)
    labels = []
    original = render_card._Canvas.text

    def spy(self, xy, text, *a, **k):
        labels.append(str(text))
        return original(self, xy, text, *a, **k)

    render_card._Canvas.text = spy
    try:
        render_card.render(uni_snap, tmp_path / "uni.png")
        uni_labels, labels[:] = list(labels), []
        render_card.render(default_snap, tmp_path / "default.png")
    finally:
        render_card._Canvas.text = original
    assert {"综合营销 ROI", "综合成本"} <= set(uni_labels) and "3.01" in uni_labels
    assert not any("综合" in t for t in labels)


def test_uni_roi_plan_roi_guards_compare_new_target_with_old_target(tmp_path, clock):
    """护栏比的是新旧两个目标，和实际净 ROI / 综合营销 ROI 无关：乘方与全域同一把尺。"""
    fake = RealQc()
    fake.plan = _uni_roi_plan(roi2Goal=16.5)
    engine = make_engine(tmp_path, fake, clock)
    card = engine.prepare("plan_roi", {"to": 16.0})
    checks = {c["rule"]: c for c in card["checks"]}
    assert checks["roi_drop_step"]["passed"] and checks["roi_floor"]["passed"]
    assert "0.5" in checks["roi_drop_step"]["detail"]
    refused(qc.EXIT_LIMIT_REJECTED, engine.prepare, "plan_roi", {"to": 15.9})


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


REAL_LONG_NAMES = ("放量-报童7素材-100-2h-1215", "放量-报童7素材-150-2.5h-1215", "叠投-直播间画面-100-12h-1215-1")


def test_fit_name_keeps_budget_duration_tail_and_distinguishes_rows():
    canvas = render_card._Canvas(100)
    font = canvas.font(25)
    width = 215  # 表 3 编号列 280 扣掉「#210 」之后的实际可用宽度
    out = [canvas.fit_name(name, font, width) for name in REAL_LONG_NAMES]
    for text, tail in zip(out, ("100-2h", "150-2.5h", "100-12h-1")):
        assert tail in text and "1215" not in text
        assert canvas.draw.textlength(text, font=font) <= width
    # 组标题已写类型，名字让位给商品：「放量-」「叠投-」去掉，商品名尽量留
    assert out[0].startswith("报童") and out[1].startswith("报童") and out[2].startswith("直播")
    assert len(set(out)) == 3
    # 同组叠投靠末尾序号区分
    assert canvas.fit_name("叠投-直播间画面-100-12h-1215-2", font, width) != out[2]
    # 时长段后面隔了别的词，末尾日期照样去掉，尾部不被挤没
    assert "150-2h" in canvas.fit_name("放量-新报童单素材-150-2h-加叠-1215", font, width)
    assert canvas.fit_name("拉飞-画面-小通投-出价51-1215", font, width).endswith("-出价51")


def test_fit_name_short_names_untouched_and_no_tail_falls_back():
    canvas = render_card._Canvas(100)
    font = canvas.font(25)
    for name in ("叠投-爵士-100-1h", "控本-爵士-200", "放量-画面-200-2h"):
        assert canvas.fit_name(name, font, 215) == name
    # 宽度够时带日期的名字也原样不截
    assert canvas.fit_name("放量-A-100-2h-1215", font, 400) == "放量-A-100-2h-1215"
    # 没有预算段的超长名字退回普通截断，不报错
    plain = canvas.fit_name("这是一个特别特别长而且没有任何数字段的任务名称", font, 215)
    assert plain.endswith("…") and canvas.draw.textlength(plain, font=font) <= 215


def test_render_card_table3_long_task_names_render(tmp_path, fake, clock):
    fake.plan = copy.deepcopy(REAL_PLAN)
    for i, name in enumerate(REAL_LONG_NAMES):
        fake.tasks[f"9012360{i}"] = _real_task(f"9012360{i}", name, "nobid", 35.0 + i, 0, 100)
    engine = make_engine(tmp_path, fake, clock)
    snap = engine.snapshot(fresh=True, png="auto")
    assert snap["problems"] == [] and snap["png_path"]
    assert Path(snap["png_path"]).read_bytes()[:8] == b"\x89PNG\r\n\x1a\n"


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
    # 任务已不可见，缓存即使保有原参数也不能再用于重建。
    fake.tasks = {}
    refused(qc.EXIT_USAGE, engine.inspect_task_for_rebuild, NOBID)
    plan = engine.prepare("heat_start", {"mode": "custom", "goal": "deal", "material": "live",
                                         "budget": 200, "bid": 30, "videos": ["74123456789"]})
    assert plan["dy_argv_preview"][0] == "/custom/node" and fake.executed() == []


# ---- v2：真实 qianchuan-dashboard 快照格式对接与 node_bin 回归 ---------------------------------------------------------

def _real_qianchuan_dashboard_payload(updated_iso: str, *, plan_id: str = PLAN,
                                      delivery: str = "投放中", room: str = "Living") -> dict:
    return {
        "meta": {
            "day": datetime.fromtimestamp(qc._parse_iso_ts(updated_iso) or 0, qc.BEIJING).date().isoformat(),
            "aavid": LIMITS["account"]["expect_aavid"], "shopId": LIMITS["account"]["expect_shop_id"],
            "complete": True,
            "updatedAt": updated_iso,
            "updatedTime": "00:00:01",                            # 故意给错本地时间：断言绝不用它算新鲜度
            "planId": plan_id,
            "planName": "2026-12-02_直播全域投放_10:48:38",
            "anchorName": "<ANCHOR_NAME>",
            "deliveryStatus": delivery,
            "roomStatus": room,
            "roi2Goal": 13.21,
        },
        "overviewRows": [
            {"label": "总达成（整体）", "cost": 3655.95, "share": 100, "ord": 165, "gmv": 33842.1, "netRoi": 7.96, "highlight": "total"},
            {"label": "主计划达成（大计划自己）", "cost": 1438.16, "share": 39.34, "ord": 121, "gmv": 25840.3, "netRoi": 15.15, "highlight": "main"},
            {"label": "主计划·画面", "cost": 1052.89, "share": 28.8, "ord": 114, "gmv": 24484.7, "netRoi": 19.41, "highlight": "sub"},
            {"label": "叠投合计（含放量画面）", "cost": 1343.09, "share": 36.74, "ord": 25, "gmv": 4767.2, "netRoi": 3.55, "highlight": "assist"},
            {"label": "铺底合计", "cost": 310.25, "share": 8.49, "ord": 7, "gmv": 1355.6, "netRoi": 4.37, "highlight": "assist"},
            {"label": "控本合计", "cost": 532.12, "share": 14.55, "ord": 10, "gmv": 1751, "netRoi": 2.96, "highlight": "assist"},
            {"label": "一键起量合计", "cost": 0, "share": 0, "ord": 0, "gmv": 0, "netRoi": 0, "highlight": "assist"},
        ],
        "liveRoomCpm": {
            "overallCost": 1198.38, "overallShow": 73848, "overallCpm": 16.23, "overallCtr": 13.66,
            "heatTasks": [
                {"id": "90123003", "category": "放量·画面", "name": "放量-画面-100-1.5h-1209-3",
                 "status": "调控结束", "isRunning": False, "roiGoal": None, "budget": 100,
                 "startTime": "18:18", "endTime": "19:48", "cost": 12.82, "show": 110, "clk": 3,
                 "ctr": 2.73, "cpm": 116.55, "ord": 0, "gmv": 0, "roi": 0, "nroi": 0},
            ],
        },
        "videoMain": [
            {"materialId": "7412345678901234001", "title": "老钱风短檐爵士", "cost": 264.56, "show": 4875, "clk": 252,
             "cpm": 54.27, "ctr": 5.17, "ord": 5, "cpa": 52.91, "gmv": 875.5, "netGmv": 875.5, "roi": 3.31},
            {"materialId": "7412345678901234002", "title": "英伦风报童帽", "cost": 67.15, "show": 2215, "clk": 126,
             "cpm": 30.32, "ctr": 5.69, "ord": 1, "cpa": 67.15, "gmv": 305, "netGmv": 305, "roi": 4.54},
        ],
        "videoAssist": [
            {"materialId": "7412345678901234001", "title": "老钱风短檐爵士", "cost": 551.17, "show": 1668, "clk": 95,
             "cpm": 330.44, "ctr": 5.7, "ord": 15, "cpa": 36.74, "gmv": 2626.5, "netGmv": 2451.4, "roi": 4.45},
        ],
        "chase": {
            "dieTou": {
                "cost": 1343.09, "ord": 25, "gmv": 4767.2, "netGmv": 4592.48,
                "running": [
                    {"id": "90123001", "category": "叠投", "name": "叠投-英伦报童-100-3h-1210",
                     "status": "调控中", "isRunning": True, "roiGoal": None, "budget": 100,
                     "startTime": "18:01", "endTime": "19:31", "cost": 26.5, "show": 69, "clk": 2,
                     "ctr": 2.9, "cpm": 144.2, "ord": 0, "gmv": 0, "roi": 0, "nroi": 0},
                ],
                "ended": [
                    {"id": "90123002", "category": "叠投", "name": "叠投-英伦报童-100-2h-1210-r1",
                     "status": "调控结束", "isRunning": False, "roiGoal": None, "budget": 100,
                     "startTime": "18:43", "endTime": "20:43", "cost": 5.4, "show": 41, "clk": 2,
                     "ctr": 4.88, "cpm": 131.71, "ord": 0, "gmv": 0, "roi": 0, "nroi": 0},
                ],
            },
            "liveHeat": {
                "cost": 232.59, "ord": 6, "gmv": 1050.6, "netGmv": 875.12,
                "running": [],
                "ended": [
                    {"id": "90123003", "category": "放量·画面", "name": "放量-画面-100-1.5h-1209-3",
                     "status": "调控结束", "isRunning": False, "roiGoal": None, "budget": 100,
                     "startTime": "18:18", "endTime": "19:48", "cost": 12.82, "show": 110, "clk": 3,
                     "ctr": 2.73, "cpm": 116.55, "ord": 0, "gmv": 0, "roi": 0, "nroi": 0},
                    {"id": "90123004", "category": "放量·画面", "name": "放量-画面-100-6h-1209-1",
                     "status": "调控结束", "isRunning": False, "roiGoal": None, "budget": 100,
                     "startTime": "17:49", "endTime": "23:49", "cost": 12.46, "show": 150, "clk": 23,
                     "ctr": 15.33, "cpm": 83.07, "ord": 1, "gmv": 175.1, "roi": 14.05, "nroi": 14.05},
                ],
            },
            "puDi": {
                "cost": 310.25, "ord": 7, "gmv": 1355.6, "netGmv": 1005.93,
                "running": [
                    {"id": "90123005", "category": "铺底", "name": "铺底-素材7475-100-12h-1210",
                     "status": "调控中", "isRunning": True, "roiGoal": None, "budget": 100,
                     "startTime": "15:04", "endTime": "03:04", "cost": 51.08, "show": 613, "clk": 59,
                     "ctr": 9.62, "cpm": 83.33, "ord": 3, "gmv": 525.3, "roi": 10.28, "nroi": 6.86},
                ],
                "ended": [
                    {"id": "90123006", "category": "铺底", "name": "铺底-素材3619-100-12h-1210",
                     "status": "调控结束", "isRunning": False, "roiGoal": None, "budget": 100,
                     "startTime": "15:04", "endTime": "03:04", "cost": 31.94, "show": 385, "clk": 40,
                     "ctr": 10.39, "cpm": 82.96, "ord": 0, "gmv": 0, "roi": 0, "nroi": 0},
                ],
            },
            "kongBen": {
                "cost": 532.12, "ord": 10, "gmv": 1751, "netGmv": 1574.83,
                "running": [
                    {"id": "90123007", "category": "控本", "name": "拉飞计划-报童3素材-净ROI3.58-1210",
                     "status": "调控中", "isRunning": True, "roiGoal": 3.58, "budget": 100,
                     "startTime": "00:00", "endTime": "00:00", "cost": 85.0, "show": 25, "clk": 0,
                     "ctr": 0, "cpm": 162, "ord": 0, "gmv": 0, "roi": 0, "nroi": 0},
                ],
                "ended": [
                    {"id": "90123008", "category": "控本", "name": "拉飞计划-报童3素材-净ROI3.22-1210-r1",
                     "status": "已暂停", "isRunning": False, "roiGoal": 3.22, "budget": 100,
                     "startTime": "00:00", "endTime": "00:00", "cost": 92.0, "show": 378, "clk": 20,
                     "ctr": 5.29, "cpm": 107.2, "ord": 0, "gmv": 0, "roi": 0, "nroi": 0},
                ],
            },
            "boost": [],
            "search": [
                {"id": "90123010", "category": "搜索", "name": "搜索抢首屏-200-1203", "status": "调控中",
                 "isRunning": True, "roiGoal": 3.6, "budget": 150, "cost": 14.41, "show": 69, "clk": 13,
                 "ctr": 18.84, "ord": 0, "gmv": 0, "roi": 0},
                {"id": "90123011", "category": "搜索", "name": "搜索抢首屏-200-1203", "status": "已暂停",
                 "isRunning": False, "roiGoal": 3.6, "budget": 150, "cost": 32.33, "show": 272, "clk": 27,
                 "ctr": 9.93, "ord": 2, "gmv": 128, "roi": 3.96},
            ],
        },
        "plans": {"heating": []},
        "opsLog": [],
        "mainCostTimeline": [],
    }


def test_real_qianchuan_dashboard_snapshot_mapping_and_png(tmp_path, fake, clock):
    dash = tmp_path / "latest.json"
    now_ts = clock().timestamp()
    updated_iso = datetime.fromtimestamp(now_ts - 40, timezone.utc).strftime("%Y-%m-%dT%H:%M:%S.000Z")
    _write_dashboard(dash, _real_qianchuan_dashboard_payload(updated_iso), mtime=now_ts - 40)
    engine = make_engine(tmp_path, fake, clock, dashboard_snapshot_path=str(dash))
    snap = engine.snapshot(fresh=False, png="auto")
    assert snap["from_cache"] is True and snap["cache_source"] == "dashboard" and fake.calls == []
    # 大计划总览与基础投放
    plan = snap["plan"]
    assert plan["status"] == qc.LIVE_STATUS and plan["status_text"] == "投放中"
    assert (plan["overall_cost"], plan["overall_orders"], plan["overall_net_roi"], plan["roi_goal"]) == (3655.95, 165, 7.96, 13.21)
    assert plan["budget"] is None and plan["overall_pay_roi"] is None         # 看板缺的字段如实保留 None
    assert plan["basic"]["basic_cost"] == 1438.16 and plan["basic"]["basic_net_roi"] == 15.15
    assert plan["basic"]["basic_cost_share"] == pytest.approx(1438.16 / 3655.95, rel=1e-3)
    # 追投明细不重复计入 liveRoomCpm.heatTasks，且状态/分组/时长/预警全部精确
    assert len(snap["heat_tasks"]) == 8
    by_id = {t["task_id"]: t for t in snap["heat_tasks"]}
    assert by_id["90123001"]["mode"] == "nobid" and by_id["90123001"]["duration_hours"] == 1.5
    assert by_id["90123005"]["duration_hours"] == 12.0                        # 15:04 -> 03:04 跨午夜
    assert by_id["90123007"]["mode"] == "custom" and by_id["90123007"]["goal"] == "net-roi" and by_id["90123007"]["roi"] == 3.58
    assert by_id["90123008"]["status"] == "已暂停" and by_id["90123008"]["ended"] is False
    # 看板的控本 / 铺底桶不分画面还是视频：素材留空，不能一律写成视频（否则参谋把画面任务当成缺视频 ID）
    assert by_id["90123007"]["material"] == "" and by_id["90123005"]["material"] == ""
    assert by_id["90123003"]["material"] == "live"
    assert not qc.is_running_task(by_id["90123008"])                          # 已暂停不进在跑
    assert [a["task_id"] for a in snap["alerts"]] == ["90123001"]             # 叠投 ¥26.5 · 0单进预警
    assert "在投 3 / 总 8" in snap["summary_text"]
    # 五分组与加权净 ROI
    groups = snap["heat_groups"]
    assert len(groups["叠投"]["running"]) == 1 and groups["叠投"]["inactive_summary"]["count"] == 1
    assert len(groups["放量·画面"]["running"]) == 0 and groups["放量·画面"]["inactive_summary"]["count"] == 2
    assert groups["放量·画面"]["net_roi"] == pytest.approx(round(12.46 * 14.05 / (12.82 + 12.46), 2), abs=0.02)
    assert len(groups["铺底"]["running"]) == 1 and groups["铺底"]["net_roi"] == pytest.approx(
        round(51.08 * 6.86 / (51.08 + 31.94), 2), abs=0.02)
    assert len(groups["控本"]["running"]) == 1 and groups["控本"]["inactive_summary"]["count"] == 1
    assert len(groups["搜索"]["running"]) == 1 and groups["搜索"]["inactive_summary"]["count"] == 1
    assert groups["搜索"]["net_roi"] is None                                  # search 无 nroi 不拿支付 ROI 冒充
    # videoMain + videoAssist 按 materialId 合并并重算 CPM/CTR/净ROI
    videos = snap["videos"]
    assert [v["material_id"] for v in videos] == ["7412345678901234001", "7412345678901234002"]
    assert videos[0]["cost"] == 815.73 and videos[0]["basic_cost"] == 264.56 and videos[0]["orders"] == 20
    assert videos[0]["cpm"] == round(815.73 / 6543 * 1000, 2)
    assert videos[0]["ctr"] == round(347 / 6543 * 100, 2)
    assert videos[0]["net_roi"] == round((875.5 + 2451.4) / 815.73, 2)
    assert (videos[1]["cpm"], videos[1]["ctr"], videos[1]["net_roi"]) == (30.32, 5.69, 4.54)
    # 缺日预算与支付 ROI 时 1080px PNG 照常渲染不报错
    assert snap["problems"] == [] and snap["png_path"] and Path(snap["png_path"]).is_file()


def _dashboard_snapshot_with_meta(tmp_path, fake, clock, **meta):
    """用真实看板夹具补上 meta 字段，经看板路径出一次快照。"""
    now_ts = clock().timestamp()
    iso = datetime.fromtimestamp(now_ts - 40, timezone.utc).strftime("%Y-%m-%dT%H:%M:%S.000Z")
    payload = _real_qianchuan_dashboard_payload(iso)
    payload["meta"].update(meta)
    tmp_path.mkdir(parents=True, exist_ok=True)
    dash = tmp_path / "latest.json"
    _write_dashboard(dash, payload, mtime=now_ts - 40)
    engine = make_engine(tmp_path, fake, clock, dashboard_snapshot_path=str(dash))
    return engine.snapshot(fresh=False, png="auto")


def test_dashboard_overall_plan_shows_marketing_roi_and_png(tmp_path, fake, clock):
    """乘方看板：meta.scene / meta.overallMarketing 带进计划，快报、PNG 和直连千川一样看综合营销 ROI。"""
    snap = _dashboard_snapshot_with_meta(
        tmp_path, fake, clock, scene="overall",
        overallMarketing={"roi": 12.5, "costYuan": 3000.0, "settleAmountYuan": 37500.0})
    plan = snap["plan"]
    assert snap["cache_source"] == "dashboard" and fake.calls == []
    assert (plan["scene"], plan["marketing_roi"], plan["marketing_cost"], plan["marketing_settle_amount"]) == (
        "overall", 12.5, 3000.0, 37500.0)
    assert (plan["overall_net_roi"], plan["roi_goal"]) == (7.96, 13.21)       # 净 ROI 和目标照旧
    assert "综合营销ROI 12.5" in snap["summary_text"]
    assert snap["problems"] == [] and snap["png_path"] and Path(snap["png_path"]).is_file()


def test_dashboard_overall_scene_without_marketing_block_reads_as_blank(tmp_path, fake, clock):
    """meta.scene 是乘方但没给 overallMarketing（或形状不对）：综合营销三项如实为 None，写「—」，不拿净 ROI 顶。"""
    for case, extra in enumerate(({}, {"overallMarketing": None}, {"overallMarketing": "bad"},
                                   {"overallMarketing": {"roi": None, "costYuan": None, "settleAmountYuan": None}})):
        snap = _dashboard_snapshot_with_meta(tmp_path / f"c{case}", fake, clock, scene="overall", **extra)
        plan = snap["plan"]
        assert plan["scene"] == "overall"
        assert (plan["marketing_roi"], plan["marketing_cost"], plan["marketing_settle_amount"]) == (None, None, None)
        assert "综合营销ROI —" in snap["summary_text"]


def test_dashboard_uni_or_old_format_meta_ignores_marketing_block(tmp_path, fake, clock):
    """全域 / 旧格式（无 scene）看板：不当乘方，即便带了 overallMarketing 也不出综合营销 ROI，快报不写这一项。"""
    block = {"roi": 12.5, "costYuan": 3000.0, "settleAmountYuan": 37500.0}
    for case, extra in enumerate(({"scene": "uni", "overallMarketing": block}, {"scene": "", "overallMarketing": block},
                                  {"scene": "uni"}, {})):
        snap = _dashboard_snapshot_with_meta(tmp_path / f"c{case}", fake, clock, **extra)
        plan = snap["plan"]
        assert not {"scene", "marketing_roi", "marketing_cost", "marketing_settle_amount"} & set(plan)   # 只有乘方才带这几项
        assert "综合营销ROI" not in snap["summary_text"]
        assert plan["overall_net_roi"] == 7.96 and plan["roi_goal"] == 13.21


def test_dashboard_overall_plan_survives_engine_format_dashboard_roundtrip(tmp_path, fake, clock):
    """引擎自己的快照（plan + heat_tasks 同构格式）落到看板路径再读回：乘方 scene 与综合营销三项不丢。"""
    first = _dashboard_snapshot_with_meta(
        tmp_path / "a", fake, clock, scene="overall",
        overallMarketing={"roi": 12.5, "costYuan": 3000.0, "settleAmountYuan": 37500.0})
    dash = tmp_path / "engine-format.json"
    now_ts = clock().timestamp()
    _write_dashboard(dash, first, mtime=now_ts - 10)
    loaded = qc._load_dashboard_snapshot(dash, 150, now_ts=now_ts)
    assert loaded is not None
    plan = loaded["plan"]
    assert (plan["scene"], plan["marketing_roi"], plan["marketing_cost"], plan["marketing_settle_amount"]) == (
        "overall", 12.5, 3000.0, 37500.0)


def test_real_qianchuan_dashboard_freshness_off_status_and_plan_mismatch(tmp_path, fake, clock):
    now_ts = clock().timestamp()
    # 1. mtime 是新的，但 meta.updatedAt 已超龄 -> 必须拦截回退直连千川（绝不看 updatedTime）
    stale_iso = datetime.fromtimestamp(now_ts - 200, timezone.utc).strftime("%Y-%m-%dT%H:%M:%S.000Z")
    stale_file = tmp_path / "stale.json"
    _write_dashboard(stale_file, _real_qianchuan_dashboard_payload(stale_iso), mtime=now_ts - 5)
    assert qc._load_dashboard_snapshot(stale_file, 150, now_ts=now_ts) is None
    assert make_engine(tmp_path / "e1", fake, clock, dashboard_snapshot_path=str(stale_file)).snapshot()["from_cache"] is False

    # 2. 未开播状态映射到 live-room-off
    fresh_iso = datetime.fromtimestamp(now_ts - 10, timezone.utc).strftime("%Y-%m-%dT%H:%M:%S.000Z")
    off_file = tmp_path / "off.json"
    _write_dashboard(off_file, _real_qianchuan_dashboard_payload(fresh_iso, delivery="关联直播间未开播", room="Unknown"),
                     mtime=now_ts - 10)
    fake.calls.clear()
    snap_off = make_engine(tmp_path / "e2", fake, clock, dashboard_snapshot_path=str(off_file)).snapshot()
    assert snap_off["cache_source"] == "dashboard" and snap_off["plan"]["status"] == qc.OFF_STATUS and fake.calls == []

    # 3. 看板 planId 与 limits.default_live_plan_id 不一致 -> 不张冠李戴，自动回退直连千川
    other_file = tmp_path / "other.json"
    _write_dashboard(other_file, _real_qianchuan_dashboard_payload(fresh_iso, plan_id="999999999"), mtime=now_ts - 10)
    snap_other = make_engine(tmp_path / "e3", fake, clock, dashboard_snapshot_path=str(other_file)).snapshot()
    assert snap_other["from_cache"] is False and snap_other["plan"]["id"] == PLAN and fake.calls


def test_doctor_and_cli_run_use_configured_node_bin(tmp_path, fake, clock, monkeypatch):
    engine = make_engine(tmp_path, fake, clock, node_bin="/custom/node")
    report, code = engine.doctor()
    assert code == 0 and report["ok"] and fake.calls[0][0] == "/custom/node"
    # run() 不传 runner 时不因引用未初始化 engine.node_bin 抛 UnboundLocalError
    ws = tmp_path / "cli_ws"
    ws.mkdir()
    (ws / "limits.json").write_text(json.dumps(LIMITS), encoding="utf-8")
    seen = []

    def fake_node_runner(dy_dir, cdp, timeout=60, node_bin=""):
        seen.append(node_bin)
        return fake

    monkeypatch.setattr(qc, "node_runner", fake_node_runner)
    monkeypatch.setenv("LIVE_OPS_NODE_BIN", "/env/node")
    result, exit_code = qc.run(["--workspace", str(ws), "ledger"])
    assert exit_code == 0 and result["ok"] and seen == ["/env/node"]


# ---- 终审修复回归：多线程索引/缓存原子读写、看板 updatedAt 硬约束 ---------------------------------------------------------


def test_engine_concurrent_snapshots_and_short_numbers_never_corrupt_or_reset(tmp_path, fake, clock):
    engine = make_engine(tmp_path, fake, clock)
    base_ids = [f"900000{i:02d}" for i in range(10)]
    engine.short_numbers(base_ids)
    errors = []
    stop_reader = threading.Event()

    def worker(worker_no):
        try:
            for round_no in range(15):
                new_id = f"91{worker_no:02d}{round_no:04d}"
                engine.short_numbers([new_id])
                if round_no % 3 == 0:
                    snap = engine.snapshot(fresh=True)
                    assert snap["ok"] and snap["heat_tasks"]
        except BaseException as e:                  # pragma: no cover - 失败时汇总断言
            errors.append(e)

    def reader():
        while not stop_reader.is_set():
            try:
                index = engine._index()
                assert index["next"] >= 1 and isinstance(index["map"], dict)
                for tid, num in list(index["map"].items()):
                    assert engine.task_id(f"#{num}") == tid
                engine._previous_snapshot(PLAN)
            except BaseException as e:              # pragma: no cover
                errors.append(e)

    threads = [threading.Thread(target=worker, args=(i,)) for i in range(8)]
    watchers = [threading.Thread(target=reader) for _ in range(2)]
    for t in watchers:
        t.start()
    for t in threads:
        t.start()
    for t in threads:
        t.join(timeout=10)
    stop_reader.set()
    for t in watchers:
        t.join(timeout=5)

    assert errors == [] and all(not t.is_alive() for t in threads)
    index = json.loads(engine._index_path().read_text(encoding="utf-8"))
    expected = set(base_ids) | {NOBID, CUSTOM} | {f"91{w:02d}{r:04d}" for w in range(8) for r in range(15)}
    assert set(index["map"]) == expected
    assert len(set(index["map"].values())) == len(expected)        # 不丢编号、不重号
    assert index["next"] == len(expected) + 1
    for offset, tid in enumerate(base_ids, start=1):
        assert index["map"][tid] == offset                        # 原有 #N 绝不重置回 #1
    cached = json.loads(engine.cache_path.read_text(encoding="utf-8"))
    assert cached["data"]["plan"]["id"] == PLAN
    assert list(engine.sessions_dir.glob("*.tmp")) == [] and list(engine.cache_path.parent.glob("*.tmp")) == []


# ---- 放量·直播间画面（--material live）新建与重建参数提取 ------------------------------------------------------------------


def test_nobid_live_room_prepare_and_rebuild_spec(tmp_path, clock):
    fake = RealQc()
    # 真实 heat-tasks 画面任务：materials 为 kind=room、带 materialId（aggregateCid），无 videoId / name
    room_task = _real_task("90123558", "放量-直播间画面-100-3h-1213", "nobid", 0, 0, 100)
    room_task["materials"] = [{"kind": "room", "materialId": "8800123456789", "invalid": False}]
    room_task.update(startTime=1700000000, endTime=1700010800, durationHours=3)
    video_no_id = _real_task("90123559", "叠投-缺视频ID-100-1h", "nobid", 0, 0, 100)
    video_no_id["materials"] = [{"kind": "video", "materialId": None, "videoId": None, "invalid": False}]
    video_no_id["durationHours"] = 1
    fake.tasks = {"90123558": room_task, "90123559": video_no_id}
    engine = make_engine(tmp_path, fake, clock)

    # 1. nobid + material="live"：只带 --material live，不带 --videos
    plan = engine.prepare("heat_start", {"mode": "nobid", "budget": 100, "duration": 3, "material": "live"})
    argv = plan["dy_argv_preview"]
    assert "--videos" not in argv and argv[argv.index("--material") + 1] == "live"
    assert "对象：大计划 1823456789（直播间画面）" in plan["card_text"]
    # 缺省 material 仍为 video（向后兼容）；live 模式即使误传 videos 也不下发
    default_plan = engine.prepare("heat_start", {"mode": "nobid", "budget": 100, "duration": 1, "videos": [VIDEO]})
    assert "--videos" in default_plan["dy_argv_preview"]
    ignored = engine.prepare("heat_start", {"mode": "nobid", "budget": 100, "duration": 1, "material": "live", "videos": [VIDEO]})
    assert "--videos" not in ignored["dy_argv_preview"]

    # 2. 画面任务 task-spec 返回 material="live"，不把 materialId 误当 video_id，不报缺参
    engine.snapshot(fresh=True)
    spec = engine.inspect_task_for_rebuild("#1")
    assert spec["task_id"] == "90123558" and spec["material"] == "live" and spec["mode"] == "nobid"
    assert spec["video_id"] == "" and spec["duration_hours"] == 3 and spec["video_title"] == "直播间画面"

    # 3. 视频任务缺 video_id 仍退出码 2
    with pytest.raises(qc.EngineError) as err:
        engine.inspect_task_for_rebuild("90123559")
    assert err.value.code == 2 and "video_id" in err.value.message
    assert fake.executed() == []


# ---- heat-start 必填 --name：四种组合自动命名与显式 name --------------------------------------------------------------------


@pytest.mark.parametrize("mode,material", [
    ("nobid", "video"), ("nobid", "live"), ("custom", "video"), ("custom", "live"),
])
def test_heat_start_all_combinations_carry_valid_name(engine, fake, mode, material):
    params = {"mode": mode, "material": material, "budget": 200}
    if mode == "nobid":
        params["duration"] = 1.5
    else:
        params.update(goal="net-roi", roi=4.5)
    if material == "video":
        params["videos"] = [VIDEO]

    auto = engine.prepare("heat_start", params)
    argv = auto["dy_argv_preview"]
    name = argv[argv.index("--name") + 1]
    assert name and "1208" in name and not any(c.isspace() for c in name)
    weight = sum(2 if ord(c) > 0x2E7F else 1 for c in name)
    assert weight <= 100 and len(name) <= 60
    if mode == "nobid":
        assert name.startswith("放量-") and "200-1.5h" in name
    else:
        assert name.startswith("控本-") and "净ROI4.5" in name
    if material == "live":
        assert "直播间画面" in name and "--videos" not in argv

    explicit = engine.prepare("heat_start", {**params, "name": "自定义任务名-01"})
    assert explicit["dy_argv_preview"][explicit["dy_argv_preview"].index("--name") + 1] == "自定义任务名-01"

    for bad in ("含 空格", "-bad", "带😀表情", "汉" * 51):
        with pytest.raises(qc.EngineError) as err:
            engine.prepare("heat_start", {**params, "name": bad})
        assert err.value.code == 2
    assert fake.executed() == []


@pytest.mark.parametrize("bad_updated", [None, "", "not-an-iso-time", "2026-12-08 16:15:00"])
def test_dashboard_missing_or_invalid_updated_at_always_falls_back(tmp_path, fake, clock, bad_updated):
    now_ts = clock().timestamp()
    iso = datetime.fromtimestamp(now_ts - 10, timezone.utc).strftime("%Y-%m-%dT%H:%M:%S.000Z")
    dash = tmp_path / "dash.json"
    _write_dashboard(dash, _real_qianchuan_dashboard_payload(iso), mtime=now_ts)   # mtime 是当前时间也不放行
    if bad_updated is None:
        payload = json.loads(dash.read_text(encoding="utf-8"))
        del payload["meta"]["updatedAt"]
        dash.write_text(json.dumps(payload), encoding="utf-8")
        os.utime(dash, (now_ts, now_ts))
    else:
        _write_dashboard(dash, _real_qianchuan_dashboard_payload(bad_updated), mtime=now_ts)
    assert qc._load_dashboard_snapshot(dash, 150, now_ts=now_ts) is None
    snap = make_engine(tmp_path / "ws", fake, clock, dashboard_snapshot_path=str(dash)).snapshot()
    assert snap["from_cache"] is False and fake.calls             # 回退直连千川


# ---- 跨零点：业务日在 business_day_start_hour 切换，夜场过 0 点限额不清零、#编号不换对象 ----------------------------------

def _at(clock, day, hour, minute=0):
    clock.at = datetime(2026, 12, day, hour, minute, tzinfo=qc.BEIJING)


def test_session_budget_keeps_counting_past_midnight(tmp_path, fake, clock):
    limits = copy.deepcopy(LIMITS)
    limits["budgets"]["session_added_budget_cap_yuan"] = 250
    engine = make_engine(tmp_path, fake, clock, limits)
    _at(clock, 8, 23, 50)
    approve(engine, engine.prepare("heat_start", NOBID_START))
    approve(engine, engine.prepare("heat_start", NOBID_START))
    _at(clock, 9, 0, 10)                                          # 同一场直播，过了 0 点
    assert engine.ledger()["session_added_budget_yuan"] == 200
    error = refused(qc.EXIT_LIMIT_REJECTED, engine.prepare, "heat_start", NOBID_START)
    assert error.extra["violations"] == ["session_budget_cap"]
    assert len(fake.executed()) == 2


def test_session_budget_is_rechecked_at_commit_past_midnight(tmp_path, fake, clock):
    limits = copy.deepcopy(LIMITS)
    limits["budgets"]["session_added_budget_cap_yuan"] = 250
    engine = make_engine(tmp_path, fake, clock, limits)
    _at(clock, 8, 23, 58)
    plans = [engine.prepare("heat_start", NOBID_START) for _ in range(3)]
    approve(engine, plans[0])
    approve(engine, plans[1])
    _at(clock, 9, 0, 1)
    assert refused(qc.EXIT_LIMIT_REJECTED, approve, engine, plans[2]).extra["violations"] == ["session_budget_cap"]


def test_roi_drops_keep_counting_past_midnight(engine, fake, clock):
    _at(clock, 8, 23, 40)
    for target in (16.2, 15.9):
        approve(engine, engine.prepare("plan_roi", {"to": target}))
        fake.plan["roiGoal"] = target
    _at(clock, 9, 0, 20)
    error = refused(qc.EXIT_LIMIT_REJECTED, engine.prepare, "plan_roi", {"to": 15.6})
    assert error.extra["violations"] == ["roi_drops_per_day"]
    assert engine.ledger()["roi_drops_today"] == 2


def test_business_day_switches_at_the_default_hour_and_is_never_looser(tmp_path, fake, clock):
    limits = copy.deepcopy(LIMITS)
    limits["budgets"]["session_added_budget_cap_yuan"] = 250
    engine = make_engine(tmp_path, fake, clock, limits)           # 测试的 LIMITS 没写 business_day_start_hour：默认 6 点
    _at(clock, 8, 23, 50)
    approve(engine, engine.prepare("heat_start", NOBID_START))
    _at(clock, 9, 0, 10)
    approve(engine, engine.prepare("heat_start", NOBID_START))
    _at(clock, 9, 5, 59)
    assert engine.day() == "2026-12-08" and engine.ledger()["session_added_budget_yuan"] == 200
    _at(clock, 9, 6, 0)                                           # 新业务日
    assert engine.day() == "2026-12-09"
    assert engine.ledger()["session_added_budget_yuan"] == 100    # 0 点后的那笔照旧算进自然日 12-09，不比修之前松
    assert engine.prepare("heat_start", NOBID_START)["ok"]
    _at(clock, 10, 2, 0)                                          # 12-09 夜场过 0 点：12-09 清晨那笔不再算
    assert engine.day() == "2026-12-09" and engine.ledger()["session_added_budget_yuan"] == 0


def test_business_day_start_hour_is_configurable(tmp_path, fake, clock):
    limits = copy.deepcopy(LIMITS)
    limits["runtime"]["business_day_start_hour"] = 0              # 0 = 按自然日
    limits["budgets"]["session_added_budget_cap_yuan"] = 250
    assert qc.schema_problems(limits) == []
    engine = make_engine(tmp_path, fake, clock, limits)
    _at(clock, 8, 23, 50)
    approve(engine, engine.prepare("heat_start", NOBID_START))
    approve(engine, engine.prepare("heat_start", NOBID_START))
    _at(clock, 9, 0, 10)
    assert engine.day() == "2026-12-09" and engine.ledger()["session_added_budget_yuan"] == 0
    limits["runtime"]["business_day_start_hour"] = 9
    _at(clock, 9, 8, 59)
    assert make_engine(tmp_path, fake, clock, limits).day() == "2026-12-08"


@pytest.mark.parametrize("value,ok", [(0, True), (6, True), (12, True), (13, False), (-1, False), (6.5, False),
                                      ("6", False)])
def test_business_day_start_hour_schema_bounds(value, ok):
    limits = copy.deepcopy(LIMITS)
    limits["runtime"]["business_day_start_hour"] = value
    problems = qc.schema_problems(limits)
    assert (problems == []) is ok, problems
    if not ok:
        assert "business_day_start_hour" in problems[0]


def test_short_number_keeps_its_task_past_midnight(engine, fake, clock):
    _at(clock, 8, 23, 50)
    first = engine.snapshot(fresh=True)
    assert {t["task_id"]: t["short_no"] for t in first["heat_tasks"]} == {NOBID: 1, CUSTOM: 2}
    _at(clock, 9, 0, 10)                                          # 0 点后平台列表变了：#1 原来那条没了、来了新任务
    del fake.tasks[NOBID]
    fake.tasks["90123499"] = _task("90123499", "nobid", 5, 0, 100)
    again = engine.snapshot(fresh=True)
    assert {t["task_id"]: t["short_no"] for t in again["heat_tasks"]} == {CUSTOM: 2, "90123499": 3}
    assert engine.task_id("#1") == NOBID and engine.task_id("#2") == CUSTOM
    assert engine.prepare("heat_stop", {"task": "#2"})["dy_argv_preview"][-2:] == ["--task", CUSTOM]


def test_short_numbers_of_the_last_business_day_are_refused_not_reused(engine, fake, clock):
    _at(clock, 8, 23, 50)
    engine.snapshot(fresh=True)                                   # 昨晚：#1 NOBID、#2 CUSTOM
    _at(clock, 9, 6, 30)                                          # 新业务日：重新编号，但不复用上一场的号
    fake.tasks = {CUSTOM: fake.tasks[CUSTOM], "90123499": _task("90123499", "nobid", 5, 0, 100)}
    snap = engine.snapshot(fresh=True)
    numbers = {t["task_id"]: t["short_no"] for t in snap["heat_tasks"]}
    assert numbers == {CUSTOM: 3, "90123499": 4}
    for old in ("#1", "#2"):
        error = refused(qc.EXIT_USAGE, engine.prepare, "heat_stop", {"task": old})
        assert "上一场" in error.message and "查数" in error.message
    assert engine.task_id("#3") == CUSTOM
    _at(clock, 10, 7, 0)                                          # 再下一个业务日：只避开上一场（#3、#4），编号不会无限涨
    assert {t["task_id"]: t["short_no"] for t in engine.snapshot(fresh=True)["heat_tasks"]} == {CUSTOM: 1, "90123499": 2}
    assert fake.executed() == []


def test_snapshot_deltas_continue_past_midnight(engine, fake, clock):
    _at(clock, 8, 23, 59)
    engine.snapshot(fresh=True)
    fake.plan["metrics"]["stat_cost"] = 2450.5
    _at(clock, 9, 0, 1)
    deltas = engine.snapshot(fresh=True)["deltas"]
    assert deltas["prev_snapshot_at"].startswith("2026-12-08T23:59") and deltas["overall_cost_delta"] == 40


def test_upgrade_night_with_natural_day_files_is_never_looser(tmp_path, fake, clock):
    """升级前按自然日写的账本行和编号文件已经在了：限额照算，旧编号一律拒绝、新编号不撞旧号。"""
    limits = copy.deepcopy(LIMITS)
    limits["budgets"]["session_added_budget_cap_yuan"] = 250
    engine = make_engine(tmp_path, fake, clock, limits)
    old_rows = [("Q1", "2026-12-08", "2026-12-08T23:30:00+08:00"), ("Q2", "2026-12-09", "2026-12-09T00:30:00+08:00")]
    with open(engine.ledger_path, "w", encoding="utf-8") as f:
        for plan_id, day, at in old_rows:
            f.write(json.dumps({"plan_id": plan_id, "digest": "sha256:" + plan_id, "action": "heat_start", "day": day,
                                "budget_delta_yuan": 100, "counters": {}, "state": "verified_success", "at": at}) + "\n")
    (engine.sessions_dir / "2026-12-08-index.json").write_text(json.dumps({"next": 3, "map": {NOBID: 1, CUSTOM: 2}}))
    (engine.sessions_dir / "2026-12-09-index.json").write_text(json.dumps({"next": 2, "map": {"90123499": 1}}))
    _at(clock, 9, 2, 0)                                           # 凌晨 2 点升级，直播还在播
    assert engine.ledger()["session_added_budget_yuan"] == 200
    assert refused(qc.EXIT_LIMIT_REJECTED, engine.prepare, "heat_start", NOBID_START).extra["violations"] == \
        ["session_budget_cap"]
    for old in ("#1", "#2"):
        assert "上一场" in refused(qc.EXIT_USAGE, engine.task_id, old).message
    numbers = {t["task_id"]: t["short_no"] for t in engine.snapshot(fresh=True)["heat_tasks"]}
    assert numbers == {NOBID: 3, CUSTOM: 4}
    _at(clock, 9, 6, 30)                                          # 到了 12-09 业务日：0 点后旧代码发的 #1 也不复用
    assert "上一场" in refused(qc.EXIT_USAGE, engine.task_id, "#1").message
    assert {t["task_id"]: t["short_no"] for t in engine.snapshot(fresh=True)["heat_tasks"]} == {NOBID: 2, CUSTOM: 5}


def test_plan_list_reads_both_live_tables(engine, fake):
    """大计划已升级千川乘方（adlabScene 1）时只在 --scene overall 里：每次读直播大计划列表都必须带 --scene all。"""
    engine.read_target("plan", PLAN, PLAN)
    engine.doctor()
    reads = [c for c in fake.calls if len(c) > 3 and c[3] == "uni-live-campaigns"]
    assert len(reads) >= 2
    for call in reads:
        assert call[call.index("--scene") + 1] == "all", call
        assert call[call.index("--bid") + 1] == "all", call


def test_an_old_cli_without_scene_is_read_without_it(engine, fake, monkeypatch):
    """2026-12-16 生产 PC：Douyin-engineering 还是 563ce2e，不认 --scene（用法错误、退出码 2），自检和主计划全读不了。
    这时退回不带 --scene 再读一次（只读全域推广的表）；别的用法错误照旧报，不重试。"""
    real = fake.__call__

    def old_cli(argv):
        if "--scene" in argv:
            fake.calls.append(list(argv))
            return qc.DyResult(qc.EXIT_USAGE, None, "[USAGE] unknown option --scene\nhint: Run the command with --help for its options.")
        return real(argv)

    monkeypatch.setattr(fake, "__call__", old_cli)
    engine.runner = old_cli
    assert engine.read_target("plan", PLAN, PLAN)["id"] == PLAN
    reads = [c for c in fake.calls if len(c) > 3 and c[3] == "uni-live-campaigns"]
    assert "--scene" in reads[0] and "--scene" not in reads[1] and reads[1][reads[1].index("--bid") + 1] == "all"
    report, code = engine.doctor()
    assert code == qc.EXIT_OK and report["account_verified"]
    engine.runner = lambda argv: qc.DyResult(qc.EXIT_USAGE, None, "[USAGE] unknown option --bid")
    with pytest.raises(qc.EngineError) as e:
        engine.read("uni-live-campaigns", qc.PLAN_LIST_ARGS)
    assert e.value.code == qc.EXIT_USAGE


# ---- 乘方计划的推断写命令：预览结果带 INFERRED 警告 → 这张卡按 beta 算 --------------------------------------------------

OVERALL_INFERRED_WARNING = ("INFERRED for a 乘方推直播间 plan: this 一键调速 write was not captured on a 乘方 plan "
                            "(2026-12-15: ...) — capture it once before relying on it")
INFERRED_ACTIONS = [
    ("boost_start", {"budget": 200, "duration": 1, "name": "起量", "target": "buy"}),
    ("boost_edit", {"task": "1851000000000201", "budget": 300}),
    ("boost_stop", {"from": "1851000000000201"}),
    ("search_boost_start", {"budget": 100, "roi": 10, "name": "抢首屏"}),
]


class OverallQc(RealQc):
    """乘方计划：写命令预览的顶层 ``warnings`` 带命令行的 INFERRED 警告（Douyin-engineering finishWrite 把它放在结果顶层）。"""

    def __init__(self, warnings):
        super().__init__()
        self.warnings = warnings
        self.tables["boost-tasks"] = [dict(REAL_BOOST, durationHours="1.5",
                                           status={"code": 0, "name": "调控中", "running": True, "ended": False})]

    def __call__(self, argv):
        result = super().__call__(argv)
        if argv[3] in ("boost-start", "boost-edit", "boost-stop", "search-boost-start") and "--execute" not in argv:
            result.data["warnings"] = list(self.warnings)
        return result


@pytest.mark.parametrize("action,params", INFERRED_ACTIONS)
def test_overall_inferred_preview_warning_downgrades_card_to_beta(tmp_path, clock, action, params):
    fake = OverallQc([OVERALL_INFERRED_WARNING])
    engine = make_engine(tmp_path, fake, clock)
    plan = engine.prepare(action, params)
    assert plan["maturity"] == "beta" and plan["requires_page_verify"]
    assert "⚠️ 乘方计划的这个操作还没实抓验证，按试用处理，不会执行" in plan["card_text"]
    saved = json.loads((engine.plans_dir / f"{plan['plan_id']}.json").read_text(encoding="utf-8"))
    assert saved["maturity"] == "beta"
    assert refused(qc.EXIT_LIMIT_REJECTED, approve, engine, plan).extra["violations"] == ["beta_locked"]
    assert fake.executed() == []


def test_overall_inferred_card_says_no_execute_only_while_beta_is_locked(tmp_path, clock):
    fake = OverallQc([OVERALL_INFERRED_WARNING])
    limits = copy.deepcopy(LIMITS)
    limits["runtime"]["allow_beta_execute"] = True
    engine = make_engine(tmp_path, fake, clock, limits)
    plan = engine.prepare("boost_start", INFERRED_ACTIONS[0][1])
    assert "⚠️ 乘方计划的这个操作还没实抓验证，按试用处理" in plan["card_text"] and "不会执行" not in plan["card_text"]
    assert approve(engine, plan)["state"] == "verified_success"


@pytest.mark.parametrize("action,params", INFERRED_ACTIONS)
def test_global_plan_and_unrelated_warnings_keep_their_maturity(tmp_path, clock, action, params):
    other = "the platform's own finish flag for this task reads false; it will most likely refuse"
    for warnings in ([], [other]):
        fake = OverallQc(warnings)
        engine = make_engine(tmp_path / str(len(warnings)), fake, clock)
        plan = engine.prepare(action, params)
        assert plan["maturity"] == engine.maturity(action) and "实抓验证" not in plan["card_text"]
    boost_start = make_engine(tmp_path / "ga", OverallQc([]), clock).prepare("boost_start", INFERRED_ACTIONS[0][1])
    assert boost_start["maturity"] == "ga" and not boost_start["requires_page_verify"]


# ---- 乘方写操作只认大计划，审批时再次核对 ----------------------------------------------------

@pytest.mark.parametrize("action,params,command", [
    ("plan_roi", {"to": 17.6}, "plan-roi"),
    ("heat_bid", {"task": CUSTOM, "to": 35}, "heat-bid"),
    ("boost_start", {"budget": 200, "duration": 2, "name": "起量测试", "target": "buy"}, "boost-start"),
    ("heat_start", NOBID_START, "heat-start"),
    ("heat_start", {"mode": "custom", "material": "live", "goal": "deal", "budget": 250, "bid": 40}, "heat-start"),
    ("heat_edit", {"task": NOBID, "budget": 150, "duration": 2}, "heat-edit"),
    ("heat_switch", {"task": NOBID, "to": "off"}, "heat-switch"),
    ("heat_switch", {"task": NOBID, "to": "on"}, "heat-switch"),
    ("heat_stop", {"task": NOBID}, "heat-stop"),
])
def test_overall_live_write_roundtrip(engine, fake, action, params, command):
    fake.plan = _uni_roi_plan()
    fake.tasks[NOBID]["adlabScene"] = 0
    if params.get("to") == "on":
        fake.tasks[NOBID]["status"] = "paused"
    card = engine.prepare(action, params)
    assert card["scene"] == "overall" and card["live_plan_id"] == PLAN
    assert "乘方·大计划 " + PLAN in card["card_text"]
    assert fake.executed() == []
    preview = fake.calls[-1]
    assert preview[3:6] == [command, "--id", PLAN] and "--scene" not in preview
    if command in ("heat-start", "boost-start"):
        fake.execute_answer[1]["taskId"] = "90000123"
    receipt = approve(engine, card)["receipt"]
    if command == "heat-stop":
        i = preview.index("--aavid")
        preview = [*preview[:i], "--expect-orders", "0", "--expect-status", "0",
                   "--expect-scene", "overall", "--max-read-age-sec", "15", *preview[i:]]
    assert fake.executed() == [[*preview, "--execute"]]
    assert "乘方·大计划 " + PLAN in receipt
    if command in ("heat-start", "boost-start"):
        assert "90000123" in receipt
    if command == "plan-roi":
        assert "综合营销 ROI 目标" in receipt and "17.8 → 17.6" in card["card_text"]
    assert engine.ledger_latest()[card["plan_id"]]["scene"] == "overall"
    refused(qc.EXIT_ALREADY_COMMITTED, approve, engine, card)
    assert len(fake.executed()) == 1


@pytest.mark.parametrize("change", ["scene", "account", "missing"])
def test_overall_commit_rejects_binding_changes(engine, fake, change):
    fake.plan = _uni_roi_plan()
    card = engine.prepare("heat_start", NOBID_START)
    if change == "scene":
        fake.plan.update(scene="uni", adlabScene=0)
    elif change == "account":
        engine.limits["account"]["expect_shop_id"] = "12345679"
    else:
        fake.plan["id"] = "98765432"
    refused(qc.EXIT_USAGE, approve, engine, card)
    assert not fake.executed() and not engine.ledger_rows()


@pytest.mark.parametrize("item", [{"blocked": True}, {"unlocated": True}, {"outcome": "STATE_CONFLICT"},
                                   {"outcome": "NO_CHANGE_NEEDED"}, {"targetId": "99999999"}])
def test_overall_preview_exit_zero_is_not_permission(engine, fake, item):
    fake.plan = _uni_roi_plan()

    def preview(argv):
        result = fake(argv)
        if argv[3] == "plan-roi":
            result.data["items"][0].update(item)
        return result

    engine.runner = preview
    refused(qc.EXIT_USAGE, engine.prepare, "plan_roi", {"to": 17.6})
    assert not list(engine.plans_dir.glob("Q*.json")) and not fake.executed()


def test_scene_selection_uses_live_list_not_dashboard_or_task(engine, fake):
    other = _uni_roi_plan(id="99999999")
    tables = [{"scene": "uni", "rows": [fake.plan]}, {"scene": "overall", "rows": [other]}]

    def listing(argv):
        if argv[3] == "uni-live-campaigns":
            return qc.DyResult(0, {"listings": tables})
        return fake(argv)

    engine.runner = listing
    assert engine.live_plan()["id"] == PLAN
    assert engine.live_plan(scene="overall")["id"] == other["id"]
    engine.limits["account"]["default_live_plan_id"] = ""
    assert "乘方" in refused(qc.EXIT_USAGE, engine.prepare, "heat_start", NOBID_START).message
    refused(qc.EXIT_USAGE, engine.live_plan, PLAN, "overall")
    # 列表找到乘方，但预览回传全域计划，不能登记。
    refused(qc.EXIT_USAGE, engine.prepare, "heat_start", {**NOBID_START, "scene": "overall"})
    tables[1]["rows"].append({**other, "id": "99999998"})
    refused(qc.EXIT_USAGE, engine.live_plan, None, "overall")
    assert engine.live_plan("99999998", "overall")["id"] == "99999998"
    assert not fake.executed()


def test_overall_confirm_still_stops_on_new_order_and_beta_lock(engine, fake):
    fake.plan = _uni_roi_plan()
    stop = engine.prepare("heat_stop", {"task": NOBID})
    fake.new_order(NOBID)
    assert refused(qc.EXIT_FRESH_READ_ABORTED, approve, engine, stop).extra["abort_reason"] == "new_orders"
    card = engine.prepare("heat_start", {"mode": "custom", "material": "live",
                                          "goal": "net-roi", "budget": 200, "roi": 5})
    assert "综合营销 ROI 目标" in card["card_text"] and "净ROI" not in card["card_text"]
    assert refused(qc.EXIT_LIMIT_REJECTED, approve, engine, card).extra["violations"] == ["beta_locked"]
    assert not fake.executed()


def test_overall_dashboard_video_is_total_and_preserves_missing_metrics(clock):
    now = clock().timestamp()
    payload = _real_qianchuan_dashboard_payload(clock().astimezone(timezone.utc).isoformat())
    payload["meta"]["scene"] = "overall"
    payload["videoMain"] = [{"materialId": VIDEO, "cost": 60, "assistCost": 40, "ord": None, "roi": 3.25}]
    payload["videoAssist"] = [{"materialId": VIDEO, "cost": 40, "ord": 3}]
    row, = qc._parse_qianchuan_dashboard(payload, now, 120, now)["extra"]["videos"]
    assert row["cost"] == 60 and row["basic"] is None and row["net_roi"] == 3.25
    assert row["orders"] is None and row["impressions"] is None and row["clicks"] is None


def test_overall_video_metrics_and_no_change_not_charged(engine, fake):
    fake.plan = _uni_roi_plan()
    engine.snapshot(fresh=True)
    call, = [c for c in fake.calls if c[3] == "plan-live-videos"]
    metrics = call[call.index("--metrics") + 1].split(",")
    assert {"basic_stat_cost_for_roi2_v2", "live_watch_count_for_roi2_v2", "total_pay_order_count_for_roi2"} <= set(metrics)
    card = engine.prepare("plan_roi", {"to": 17.6})
    fake.execute_answer = (0, {"overall": "NO_CHANGE", "platformWrites": 0, "executed": True,
                               "items": [{"targetId": PLAN, "outcome": "NO_CHANGE_NEEDED"}]})
    assert "无需变更" in approve(engine, card)["receipt"]
    assert engine.roi_drops_today() == 0


def test_overall_custom_edit_follows_existing_approval_setting(engine, fake):
    fake.plan = _uni_roi_plan()
    p = {"task": CUSTOM, "budget": 250, "bid": 35}
    card = engine.prepare("heat_edit", p)
    assert card["preview_only"] and "仅预览" in card["card_text"] and "回复「确认" not in card["card_text"]
    refused(qc.EXIT_LIMIT_REJECTED, approve, engine, card)
    engine.limits["runtime"]["allow_beta_execute"] = True
    new = engine.prepare("heat_edit", p)
    assert not new["preview_only"]
    assert "成交出价" in approve(engine, new)["receipt"]
    assert len(fake.executed()) == 1 and "250" in fake.executed()[0] and "35" in fake.executed()[0]


def test_overall_does_not_open_other_writes_or_let_old_cards_through(engine, fake):
    fake.plan = _uni_roi_plan()
    for action, params in [("search_boost_edit_roi", {"task": CUSTOM, "to": 3}),
                           ("search_boost_switch", {"task": CUSTOM, "to": "off"})]:
        assert "暂未开放" in refused(qc.EXIT_USAGE, engine.prepare, action, params).message
    card = engine.prepare("heat_stop", {"task": NOBID})
    path = engine.plans_dir / (card["plan_id"] + ".json")
    old = json.loads(path.read_text())
    for key in ("scene", "live_plan_id", "account_digest"):
        del old[key]
    old["digest"] = engine.plan_digest(old)
    path.write_text(json.dumps(old))
    assert "旧卡" in refused(qc.EXIT_USAGE, approve, engine, old).message
    assert not fake.executed()


@pytest.fixture
def overall_boost(tmp_path, clock):
    fake = OverallQc([])
    fake.plan = _uni_roi_plan()
    engine = make_engine(tmp_path, fake, clock)
    engine.limits["runtime"]["allow_beta_execute"] = True
    return engine, fake, fake.tables["boost-tasks"][0]


def test_boost_combined_edit_pins_task_and_checks_budget(overall_boost):
    engine, fake, task = overall_boost
    plan = engine.prepare("boost_edit", {"budget": 210, "duration": 3})
    assert plan["budget_delta_yuan"] == 10 and task["id"] in plan["card_text"]
    preview = fake.calls[-1]
    assert preview[3:12] == ["boost-edit", "--id", PLAN, "--task", task["id"], "--budget", "210", "--duration", "3"]
    task["budgetYuan"] = 250
    assert "已经变了" in refused(qc.EXIT_USAGE, approve, engine, plan).message
    assert not fake.executed()


def test_boost_unchanged_fields_and_budget_step(overall_boost):
    engine, fake, task = overall_boost
    for value in (191, 209):
        error = refused(qc.EXIT_LIMIT_REJECTED, engine.prepare, "boost_edit", {"budget": value, "duration": 2})
        assert "budget_step_min" in error.extra["violations"]
    assert not any(c[3] == "boost-edit" for c in fake.calls)
    assert "--budget" not in engine.prepare("boost_edit", {"budget": 200, "duration": 2})["dy_argv_preview"]
    assert "--duration" not in engine.prepare("boost_edit", {"budget": 190, "duration": 1.5})["dy_argv_preview"]
    assert "没有要改" in refused(qc.EXIT_USAGE, engine.prepare, "boost_edit", {"budget": 200, "duration": 1.5}).message


def test_boost_stop_requires_one_running_task_and_fresh_orders(overall_boost):
    engine, fake, task = overall_boost
    fake.tables["boost-tasks"] += [dict(task, id="91000001"), dict(REAL_BOOST, id="91000002")]
    for action, params in (("boost_edit", {"budget": 250}), ("boost_stop", {}), ("boost_stop", {"from": "12345"})):
        assert "调控中" in refused(qc.EXIT_USAGE, engine.prepare, action, params).message
    plan = engine.prepare("boost_stop", {"from": task["id"]})
    assert plan["dy_argv_preview"][-2:] == ["--from", task["id"]]
    task["metrics"] = {"total_pay_order_count_for_roi2_assist": {"value": 5}}
    assert refused(qc.EXIT_FRESH_READ_ABORTED, approve, engine, plan).extra["abort_reason"] == "new_orders"
    assert all("--max-pages" in args for args in fake.calls if args[3] == "boost-tasks")
    assert not fake.executed()


def test_boost_conflicting_states_for_one_id_block_preview(overall_boost):
    engine, fake, task = overall_boost
    fake.tables["boost-tasks"].append(REAL_BOOST)
    assert "编号重复" in refused(qc.EXIT_USAGE, engine.prepare, "boost_stop", {"from": task["id"]}).message
    assert all(c[3] != "boost-stop" for c in fake.calls)


@pytest.mark.parametrize("fault", ["second_blocked", "wrong_target", "wrong_task", "missing", "wrong_step", "wrong_stop"])
def test_overall_multi_step_preview_must_match_every_target(overall_boost, fault):
    engine, fake, task = overall_boost
    def run(argv):
        result = fake(argv)
        data = result.data
        if argv[3] == "boost-stop":
            data["task"]["id"] = "111111"
        if argv[3] == "boost-edit":
            if fault == "second_blocked":
                data["items"][1]["blocked"] = True
            if fault == "wrong_target":
                data["items"][1]["targetId"] = PLAN
            if fault == "wrong_task":
                data["task"]["id"] = PLAN
            if fault == "missing":
                data["items"].pop()
            if fault == "wrong_step":
                del data["steps"]["budget"]
        return result
    engine.runner = run
    action = "boost_stop" if fault == "wrong_stop" else "boost_edit"
    refused(qc.EXIT_USAGE, engine.prepare, action, {} if action == "boost_stop" else {"duration": 2, "budget": 220})
    assert not fake.executed()


def test_overall_partial_boost_edit_reports_verified_field_and_never_repeats(overall_boost):
    engine, fake, task = overall_boost
    plan = engine.prepare("boost_edit", {"budget": 220, "duration": 3})
    fake.execute_answer = (1, {"overall": "PARTIAL", "platformWrites": 1, "steps": {
        "budget": {"outcome": "VERIFIED_SUCCESS"}, "duration": {"outcome": "FAILED"}}})
    failure = refused(qc.EXIT_ERROR_OR_UNCERTAIN, approve, engine, plan)
    assert failure.extra["state"] == "uncertain" and "仅预算已核实" in failure.extra["receipt"]
    refused(qc.EXIT_ALREADY_COMMITTED, approve, engine, plan)
    assert len(fake.executed()) == 1


@pytest.mark.parametrize("action,params", INFERRED_ACTIONS[1:])
def test_boost_and_search_approval_use_config_and_task_id(overall_boost, action, params):
    engine, fake, task = overall_boost
    new_search = action == "search_boost_start"
    if new_search:
        fake.warnings = [OVERALL_INFERRED_WARNING]
        fake.execute_answer[1]["taskId"] = "92000001"
    engine.limits["runtime"]["allow_beta_execute"] = False
    locked = engine.prepare(action, params)
    assert locked["preview_only"] and "仅预览" in locked["card_text"]
    refused(qc.EXIT_LIMIT_REJECTED, approve, engine, locked)
    engine.limits["runtime"]["allow_beta_execute"] = True
    card = engine.prepare(action, params)
    assert ("实抓验证" in card["card_text"]) == new_search
    receipt = approve(engine, card)["receipt"]
    assert ("92000001" if new_search else task["id"]) in receipt
    assert "乘方·大计划 " + PLAN in receipt and len(fake.executed()) == 1


def test_overall_existing_search_task_stops_before_card(overall_boost):
    engine, fake, _ = overall_boost
    reason = "您已为当前计划创建搜索抢首屏调控"

    def run(argv):
        result = fake(argv)
        if argv[3] == "search-boost-start":
            result.data["items"][0]["blocked"] = True
            result.data["checks"] = {"createFlag": {"create": {"editable": False, "reason": reason}}}
        return result

    engine.runner = run
    error = refused(qc.EXIT_USAGE, engine.prepare, "search_boost_start", {"budget": 200, "roi": 4, "name": "抢首屏"})
    assert reason in error.message and not fake.executed()
    assert not list(engine.plans_dir.glob("Q*.json"))


def test_pause_boost_card_and_receipt(overall_boost):
    engine, fake, task = overall_boost
    plan = engine.prepare("boost_pause", {})
    assert task["id"] in plan["card_text"] and "暂停起量" in plan["card_text"]
    assert not fake.executed()
    result = approve(engine, plan)
    assert "暂停一键起量" in result["receipt"] and task["id"] in result["receipt"]
    assert len(fake.executed()) == 1 and fake.executed()[0][3] == "boost-pause"


def test_replace_video_card_and_receipt(overall_boost):
    engine, fake, _ = overall_boost
    fake.tasks[NOBID]["materials"].append({"kind": "video", "materialId": "99991234", "invalid": True})
    plan = engine.prepare("heat_edit", {"task": NOBID, "videos": ["87654321", "98765432"]})
    change = f"{VIDEO} → 87654321,98765432"
    assert change in plan["card_text"] and "99991234" not in plan["card_text"]
    assert not fake.executed()
    result = approve(engine, plan)
    assert change in result["receipt"] and "87654321,98765432" in fake.executed()[0]


def test_replace_video_rechecks_original_list(overall_boost):
    engine, fake, _ = overall_boost
    plan = engine.prepare("heat_edit", {"task": NOBID, "videos": ["87654321"]})
    fake.tasks[NOBID]["materials"][0]["invalid"] = True
    assert "素材" in refused(qc.EXIT_USAGE, approve, engine, plan).message
    assert not fake.executed()


@pytest.mark.parametrize("fault", ["ended", "wrong_operation", "wrong_video", "wrong_baseline"])
def test_pause_and_replace_mismatched_previews_never_make_cards(overall_boost, fault):
    engine, fake, _ = overall_boost

    def run(argv):
        result = fake(argv)
        if argv[3] == "boost-pause":
            if fault == "ended":
                result.data["task"]["deliveryType"] = 51
            else:
                result.data["optType"] = 6
        if argv[3] == "heat-edit":
            if fault == "wrong_video":
                result.data["to"]["videos"] = [VIDEO]
            else:
                result.data["task"]["materials"][0]["invalid"] = True
        return result

    engine.runner = run
    if fault in ("ended", "wrong_operation"):
        refused(qc.EXIT_USAGE, engine.prepare, "boost_pause", {})
    else:
        refused(qc.EXIT_USAGE, engine.prepare, "heat_edit", {"task": NOBID, "videos": ["87654321"]})
    assert not fake.executed()


@pytest.mark.parametrize("group,pause,expected", [
    ("running", True, f"暂停 {CUSTOM}"),
    ("paused", False, "当前已暂停"),
    ("running", False, "未给该追投提供"),
])
def test_heat_stop_missing_finish_explains_available_action_without_fallback(engine, fake, group, pause, expected):
    fake.plan = _uni_roi_plan()

    def preview(argv):
        result = fake(argv)
        if argv[3] == "heat-stop":
            result.data["task"] = {"id": CUSTOM, "status": {"group": group}, "finishFlag": "not carried"}
            detail = 'blocked (assistTaskInfoMap[2].operation carries no "finish" flag)'
            if pause:
                detail += f"; to stop its spending pause it instead: qianchuan heat-switch --id <plan> --task {CUSTOM} --to off"
            result.data["items"][0].update(blocked=True, detail=detail)
        return result

    engine.runner = preview
    error = refused(qc.EXIT_USAGE, engine.prepare, "heat_stop", {"task": CUSTOM})
    assert expected in error.message and "结束调控" in error.message
    assert ("可另发" in error.message) is pause
    assert not any(argv[3] == "heat-switch" for argv in fake.calls)
    assert not list(engine.plans_dir.glob("Q*.json")) and not fake.executed()
