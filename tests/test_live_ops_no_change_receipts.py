"""零写入回执须能证明本次目标无需变更，不能靠标题释放预算。"""
import pytest

from test_live_ops_engine import (
    HEATING, NOBID, NOBID_START, PLAN, approve, clock, engine, fake, qc, refused,
)


def _receipt(command, target):
    return {
        "command": command, "overall": "NO_CHANGE", "executed": True, "platformWrites": 0,
        "summary": {"overall": "NO_CHANGE", "wroteToPlatform": False},
        "items": [{"targetId": target, "outcome": "NO_CHANGE_NEEDED"}],
    }


@pytest.mark.parametrize("change", [
    {}, {"items": None}, {"items": []}, {"items": [None]}, {"items": [{"targetId": HEATING}]},
    {"items": [{"outcome": "NO_CHANGE_NEEDED"}]},
    {"items": [{"outcome": "NO_CHANGE_NEEDED", "targetId": PLAN}]},
    {"items": [{"outcome": "NO_CHANGE_NEEDED", "targetId": HEATING}] * 2},
    {"executed": False}, {"command": "heating-bid"}, {"platformWrites": True},
    {"summary": {"wroteToPlatform": True}}, {"stop": {"writeSent": True}},
])
def test_no_change_without_consistent_item_keeps_budget_and_bid_count(engine, fake, change):
    engine.limits["runtime"]["allow_beta_execute"] = True
    card = engine.prepare("heating_edit", {"id": HEATING, "budget": 250, "bid": 2.5})
    receipt = _receipt("heating-edit", HEATING)
    if not change:
        del receipt["items"]
    else:
        receipt.update(change)
    fake.execute_answer = 0, receipt
    error = refused(qc.EXIT_ERROR_OR_UNCERTAIN, approve, engine, card)
    assert error.extra["state"] == "uncertain"
    assert engine.session_added() == 50 and engine.heating_bid_edits_today(HEATING) == 1
    refused(qc.EXIT_ALREADY_COMMITTED, approve, engine, card)
    assert len(fake.executed()) == 1


def test_matching_no_change_releases_budget_and_counter_once(engine, fake):
    engine.limits["runtime"]["allow_beta_execute"] = True
    card = engine.prepare("heating_edit", {"id": HEATING, "budget": 250, "bid": 2.5})
    fake.execute_answer = 0, _receipt("heating-edit", HEATING)
    assert approve(engine, card)["state"] == "verified_success"
    assert engine.session_added() == 0 and engine.heating_bid_edits_today(HEATING) == 0
    refused(qc.EXIT_ALREADY_COMMITTED, approve, engine, card)
    assert len(fake.executed()) == 1


def test_start_no_change_cannot_be_used_as_proof_that_nothing_was_created(engine, fake):
    card = engine.prepare("heat_start", NOBID_START)
    fake.execute_answer = 0, _receipt("heat-start", PLAN)
    error = refused(qc.EXIT_ERROR_OR_UNCERTAIN, approve, engine, card)
    assert error.extra["state"] == "uncertain" and engine.session_added() == 100
    entry = engine.ledger_latest()[card["plan_id"]]
    assert entry["results"][0]["conflict"] is True
    assert not engine._not_created(entry)
    refused(qc.EXIT_ALREADY_COMMITTED, approve, engine, card)
    refused(qc.EXIT_USAGE, engine.prepare, "heat_start", NOBID_START)
    assert len(fake.executed()) == 1


@pytest.mark.parametrize("command", ["boost-start", "search-boost-start", "heating-create"])
def test_other_create_commands_never_claim_no_change(engine, fake, command):
    fake.execute_answer = 0, _receipt(command, PLAN)
    state, code, _ = engine._execute({"targets": [], "calls": [[command, ["--id", PLAN]]]})
    assert (state, code) == ("uncertain", qc.EXIT_ERROR_OR_UNCERTAIN)


@pytest.mark.parametrize("command", [
    "heat-stop", "heat-edit", "heat-bid", "heat-switch", "boost-edit",
    "search-boost-switch", "search-boost-edit-roi",
])
def test_no_change_task_target_and_boost_steps(engine, fake, command):
    receipt = _receipt(command, NOBID)
    if command == "boost-edit":
        receipt["steps"] = {"budget": {"outcome": "NO_CHANGE_NEEDED", "platformWrites": 0},
                            "duration": {"outcome": "NO_CHANGE_NEEDED", "platformWrites": 0}}
    fake.execute_answer = 0, receipt
    args = ["--id", PLAN, "--task", NOBID]
    state, code, _ = engine._execute({"targets": [], "calls": [[command, args]]})
    assert (state, code) == ("verified_success", qc.EXIT_OK)


def test_pause_receipt_targets_live_plan_not_guard_task(engine, fake):
    fake.execute_answer = 0, _receipt("boost-pause", PLAN)
    args = ["--id", PLAN, "--from", NOBID]
    state, code, _ = engine._execute({"targets": [], "calls": [["boost-pause", args]]})
    assert (state, code) == ("verified_success", qc.EXIT_OK)


def test_stop_with_expected_boost_task_cannot_be_no_change(engine, fake):
    fake.execute_answer = 0, _receipt("boost-stop", PLAN)
    args = ["--id", PLAN, "--from", NOBID]
    state, code, _ = engine._execute({"targets": [], "calls": [["boost-stop", args]]})
    assert (state, code) == ("uncertain", qc.EXIT_ERROR_OR_UNCERTAIN)


def test_invalid_no_change_stops_the_rest_of_a_batch(engine, fake):
    fake.execute_answer = 0, {"overall": "NO_CHANGE", "executed": True, "platformWrites": 0}
    calls = [["heat-stop", ["--id", PLAN, "--task", task]] for task in (NOBID, "90123457")]
    state, code, results = engine._execute({"targets": [], "calls": calls, "expires_ts": engine.now().timestamp() + 60})
    assert (state, code) == ("uncertain", qc.EXIT_ERROR_OR_UNCERTAIN)
    assert len(results) == len(fake.executed()) == 1


def test_boost_edit_no_change_contradicts_a_written_step(engine, fake):
    receipt = _receipt("boost-edit", NOBID)
    receipt["steps"] = {"duration": {"outcome": "UNCERTAIN", "platformWrites": 1}}
    fake.execute_answer = 0, receipt
    args = ["--id", PLAN, "--task", NOBID]
    state, code, _ = engine._execute({"targets": [], "calls": [["boost-edit", args]]})
    assert (state, code) == ("uncertain", qc.EXIT_ERROR_OR_UNCERTAIN)
