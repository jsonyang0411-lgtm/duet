"""投放第一批资金保护回归。只使用离线千川替身与临时工作区。"""
import json
from datetime import timedelta

import pytest

from test_live_ops_engine import (
    APPROVER, CUSTOM, HEATING, NOBID, NOBID_START, PLAN, approve, clock, engine, fake, qc, refused,
)


@pytest.mark.parametrize("field", ["expect_aavid", "expect_shop_id", "missing"])
@pytest.mark.parametrize("action,params", [
    ("heating_create", {"budget": 100, "bid": 2, "mode": "custom", "aweme": "a", "name": "测试",
                        "videos": ["12345678"]}),
    ("heating_switch", {"id": HEATING, "to": "off"}),
    ("heating_bid", {"id": HEATING, "to": 3}),
    ("heating_edit", {"id": HEATING, "budget": 250}),
    ("heat_stop", {"task": NOBID}),
])
def test_every_action_binds_account_before_any_commit_reads(engine, fake, action, params, field):
    engine.limits["runtime"]["allow_beta_execute"] = True
    card = engine.prepare(action, params)
    path = engine.plans_dir / "Q1.json"
    plan = json.loads(path.read_text("utf-8"))
    assert plan["account_digest"] == engine.account_digest()
    if field == "missing":
        del plan["account_digest"]
        card["digest"] = plan["digest"] = engine.plan_digest(plan)
        path.write_text(json.dumps(plan))
    else:
        engine.limits["account"][field] += "2"
    fake.calls.clear()
    refused(qc.EXIT_USAGE, engine.commit, "Q1", card["digest"], APPROVER, handled_tasks={})
    assert not fake.calls and not engine.ledger_rows()


@pytest.mark.parametrize("action,params,limits,key,value,rule", [
    ("plan_roi", {"to": 16.2}, "roi_guards", "main_plan_min_roi_floor", 16.3, "roi_floor"),
    ("plan_roi", {"to": 16.2}, "roi_guards", "main_plan_max_drop_per_step", .2, "roi_drop_step"),
    ("plan_roi", {"to": 17.0}, "roi_guards", "main_plan_max_raise_pct", .01, "roi_raise_pct"),
    ("heat_start", {"budget": 200, "bid": 40, "mode": "custom", "material": "live", "goal": "deal"},
     "budgets", "min_custom_budget_to_bid_ratio", 6, "budget_bid_ratio"),
    ("heat_edit", {"task": CUSTOM, "bid": 35}, "budgets", "min_custom_budget_to_bid_ratio", 6, "budget_bid_ratio"),
    ("heat_bid", {"task": CUSTOM, "to": 35}, "budgets", "min_custom_budget_to_bid_ratio", 6, "budget_bid_ratio"),
    ("heating_bid", {"id": HEATING, "to": 4}, "heating_guards", "max_bid_yuan", 3, "heating_max_bid"),
    ("heating_edit", {"id": HEATING, "bid": 4}, "heating_guards", "max_bid_yuan", 3, "heating_max_bid"),
    ("heating_create", {"mode": "custom", "name": "测试加热", "budget": 200, "aweme": "a", "bid": 4,
                        "videos": ["12345678"]}, "heating_guards", "max_bid_yuan", 3, "heating_max_bid"),
])
def test_recheck_current_guards(engine, fake, action, params, limits, key, value, rule):
    engine.limits["runtime"]["allow_beta_execute"] = True
    card = engine.prepare(action, params)
    engine.limits[limits][key] = value
    assert rule in refused(qc.EXIT_LIMIT_REJECTED, approve, engine, card).extra["violations"]
    assert not fake.executed() and not engine.ledger_rows()


def test_updated_main_budget_blocks_boost(engine, fake):
    engine.limits["runtime"]["allow_beta_execute"] = True
    card = engine.prepare("boost_start", {"budget": 200, "name": "起量", "target": "buy", "duration": 1})
    fake.plan["budget"] = 150
    assert "boost_le_plan_budget" in refused(qc.EXIT_LIMIT_REJECTED, approve, engine, card).extra["violations"]
    assert not fake.executed()


@pytest.mark.parametrize("params", [
    {"task": NOBID, "budget": 80}, {"task": CUSTOM, "duration": 2}, {"task": NOBID, "duration": 1.2},
    {"task": NOBID, "bid": 1}, {"task": NOBID, "roi": 1}, {"task": CUSTOM, "roi": 3},
])
def test_incompatible_edits_no_preview(engine, fake, params):
    with pytest.raises(qc.EngineError):
        engine.prepare("heat_edit", params)
    assert not any(args[3] == "heat-edit" for args in fake.calls)


def test_from_is_checked_not_accepted_as_live_value(engine, fake):
    refused(qc.EXIT_USAGE, engine.prepare, "plan_roi", {"from": 15, "to": 15.2})
    fake.plan["roiGoal"] = None
    refused(qc.EXIT_USAGE, engine.prepare, "plan_roi", {"from": 15, "to": 15.2})
    assert not list(engine.plans_dir.glob("Q*.json"))


@pytest.mark.parametrize("action,params", [
    ("plan_roi", {"to": 16.7}), ("heat_bid", {"task": CUSTOM, "to": 35}),
    ("heat_edit", {"task": CUSTOM, "bid": 35}), ("heating_edit", {"id": HEATING, "bid": 3}),
])
def test_edited_field_changed_after_preview(engine, fake, action, params):
    engine.limits["runtime"]["allow_beta_execute"] = True
    card = engine.prepare(action, params)
    fake.plan["roiGoal"] = 17
    fake.tasks[CUSTOM]["bidYuan"] = 34
    fake.heating["bid"] = 4
    refused(qc.EXIT_USAGE, approve, engine, card)
    assert not fake.executed()


@pytest.mark.parametrize("delta", [
    {"platformWrites": None}, {"platformWrites": 2}, {"platformWrites": True}, {"taskId": "0"},
    {"taskId": None}, {"executed": False}, {"readBack": {"task": {"id": "88888888"}}},
    {"plan": {"id": "9999999999"}}, {"readBack": {"createdId": "87654321"}},
])
def test_invalid_heat_receipt_preserves_budget_and_blocks_retry(engine, fake, delta):
    card = engine.prepare("heat_start", NOBID_START)
    fake.execute_answer = 0, {"overall": "VERIFIED", "executed": True, "platformWrites": 1, "taskId": "12345678",
                              "plan": {"id": PLAN, "scene": "uni"},
                              "readBack": {"createdId": "12345678", "problems": [], "task": {"id": "12345678"}},
                              **delta}
    error = refused(1, approve, engine, card)
    assert error.extra["state"] == "uncertain" and engine.session_added() == 100
    refused(qc.EXIT_ALREADY_COMMITTED, approve, engine, card)
    refused(qc.EXIT_USAGE, engine.prepare, "heat_start", NOBID_START)
    assert len(fake.executed()) == 1


def test_stack_missing_tier_or_total_over_cap_produces_no_cards(engine, fake):
    def shortened(tiers, account):
        return [fake(["node", "bin/dy.mjs", "qianchuan", "heat-start", *tiers[0]])]
    fake.preview_stack = shortened
    def group():
        return list(engine.prepare_stack([(100,1), (150,2)], {"material":"live"}, {}, "fast"))
    engine.limits["budgets"]["session_added_budget_cap_yuan"] = 200
    refused(qc.EXIT_LIMIT_REJECTED, group)
    engine.limits["budgets"]["session_added_budget_cap_yuan"] = 300
    refused(qc.EXIT_USAGE, group)
    assert not list(engine.plans_dir.glob("Q*.json")) and not fake.executed()


def test_fresh_order_outranks_status_change(engine, fake):
    card = engine.prepare("heat_stop", {"task": [NOBID, CUSTOM]})
    fake.tasks[NOBID]["status"] = {"code": 2, "group": "paused"}
    fake.new_order(CUSTOM, 4)
    error = refused(qc.EXIT_FRESH_READ_ABORTED, approve, engine, card)
    assert error.extra["abort_reason"] == "new_orders" and error.extra["target_id"] == CUSTOM
    assert not fake.executed()


@pytest.mark.parametrize("kind", ["old", "future", "digest", "damaged"])
def test_force_marker_must_belong_to_current_approval(engine, fake, clock, kind):
    card = engine.prepare("heat_stop", {"task": NOBID})
    fake.new_order(NOBID, 1)
    refused(qc.EXIT_FRESH_READ_ABORTED, approve, engine, card)
    path = engine._fresh_abort_path("Q1")
    marker = json.loads(path.read_text("utf-8"))
    if kind in ("old","future"):
        marker["at"] = (clock() + timedelta(seconds=1 if kind == "future" else -1)).isoformat()
    else:
        marker["digest"] = "other"
    path.write_text("{" if kind == "damaged" else json.dumps(marker), encoding="utf-8")
    refused(qc.EXIT_USAGE, approve, engine, card, force_close=True)
    assert not fake.executed()


def test_non_heat_fresh_error_returns_structured_abort(engine, fake):
    engine.limits["runtime"]["allow_beta_execute"] = True
    card = engine.prepare("heating_switch", {"id": HEATING, "to": "off"})
    fake.read_code = 1
    assert refused(qc.EXIT_FRESH_READ_ABORTED, approve, engine, card).extra["abort_reason"] == "read_failed"
    assert not fake.executed()


@pytest.mark.parametrize("action,params", [
    ("heat_start", NOBID_START), ("boost_start", {"budget": 100, "name": "起量", "target": "buy", "duration": 1}),
    ("search_boost_start", {"budget": 100, "name": "搜索", "roi": 3}),
    ("heating_create", {"mode": "custom", "name": "加热", "budget": 200, "aweme": "a",
                        "videos": ["12345678"]}),
])
def test_unknown_create_blocks_only_same_account(engine, fake, action, params):
    engine.limits["runtime"]["allow_beta_execute"] = True
    card = engine.prepare(action, params)
    fake.execute_answer = 1, None
    refused(1, approve, engine, card)
    refused(qc.EXIT_USAGE, engine.prepare, action, params)
    engine.limits["account"]["expect_shop_id"] += "2"
    assert engine.prepare(action, params)["ok"]
    assert len(fake.executed()) == 1


def test_heat_duration_derived_from_start_and_end(engine, fake):
    fake.tasks[NOBID].update(startTime=1800000000, endTime=1800003600)
    card = engine.prepare("heat_edit", {"task": NOBID, "duration": 2})
    fake.tasks[NOBID]["endTime"] += 1800
    refused(qc.EXIT_USAGE, approve, engine, card)
    assert not fake.executed()


def test_legacy_unknown_heating_only_blocks_identical_settings(engine):
    params = {"budget": 100, "bid": 2, "mode": "custom", "aweme": "a", "name": "测试", "videos": ["12345678"]}
    engine.prepare("heating_create", params)
    path = engine.plans_dir / "Q1.json"
    plan = json.loads(path.read_text("utf-8"))
    del plan["account_digest"]
    plan["digest"] = engine.plan_digest(plan)
    path.write_text(json.dumps(plan))
    engine._append(engine.ledger_path, {"action": "heating_create", "plan_id": "Q1", "state": "uncertain",
                                        "digest": plan["digest"]})
    refused(qc.EXIT_USAGE, engine.prepare, "heating_create", params)
    assert engine.prepare("heating_create", dict(params, videos=["98765432"]))["ok"]


def test_real_heat_receipt_matches_readback(engine, fake):
    card = engine.prepare("heat_start", NOBID_START)
    fake.execute_answer = 0, {"overall": "VERIFIED", "platformWrites": 1, "executed": True,
                              "taskId": "12345678", "plan": {"id": PLAN, "scene": "uni"},
                              "readBack": {"task": {"id": "12345678"}, "createdId": "12345678", "problems": []}}
    assert approve(engine, card)["state"] == "verified_success"
    assert len(fake.executed()) == 1


def test_parallel_preview_checks_video_target_and_masks_diagnostics(tmp_path, monkeypatch):
    (tmp_path / "bin").mkdir()
    (tmp_path / "bin/heat-previews.mjs").touch()
    tiers = [["--budget", "100", "--duration", "1", "--id", PLAN, "--material", "video", "--videos", "12345678"]]
    body = {"overall": "PREVIEW_ONLY", "items": [{"blocked": False}], "plan": {"id": PLAN},
            "request": {"body": {"Budget": 10000000, "Duration": 3600}},
            "requestedValues": {"material": "video", "videos": ["12345678"]}}
    row = {"code": 0, "stderr": "", "data": body}
    answered = qc.subprocess.CompletedProcess([], 0, None, b"SECRET")
    def launch(*args, **kwargs):
        answered.stdout = json.dumps({"results": [row]}).encode()
        return answered
    monkeypatch.setattr(qc.subprocess, "run", launch)
    runner = qc.node_runner(str(tmp_path), "http://127.0.0.1:9333")
    account = {"expect_aavid": "123", "expect_shop_id": "456"}
    assert len(runner.preview_stack(tiers, account)) == 1
    body["requestedValues"]["videos"] = ["0000"]
    refused(qc.EXIT_USAGE, runner.preview_stack, tiers, account)
    answered.returncode = 1
    error = refused(1, runner.preview_stack, tiers, account)
    assert "SECRET" not in str(error) + str(error.extra)
