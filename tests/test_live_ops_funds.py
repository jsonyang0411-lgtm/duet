"""审批卡竞争与资金保护。仅使用临时目录和离线千川替身。"""
import json
from concurrent.futures import ThreadPoolExecutor
from contextlib import contextmanager
from threading import Barrier

import pytest

from test_live_ops_engine import HEATING, NOBID_START, PLAN, approve, clock, engine, fake, qc, refused
from test_live_ops_recovery import replay, rig


@pytest.mark.parametrize("code,until", [
    (77, float("nan")), (77, float("inf")), (77, -1), (77, True), (77, 10**400), (0, 1), ("77", 1),
])
def test_broken_pause_mark_cannot_allow_execution(engine, fake, code, until):
    card = engine.prepare("heat_start", NOBID_START)
    engine.pause_path.write_text(json.dumps({"code": code, "until": until}))
    error = refused(qc.EXIT_ERROR_OR_UNCERTAIN, approve, engine, card)
    assert "暂停标记" in error.message and not fake.executed()


def test_plan_not_published_if_serialization_interrupted(engine, monkeypatch):
    def interrupt(plan, target, **kwargs):
        target.write("{")
        target.flush()
        assert not list(engine.plans_dir.glob("Q*.json"))
        raise OSError("写到一半中断")

    monkeypatch.setattr(qc.json, "dump", interrupt)
    with pytest.raises(OSError, match="写到一半中断"):
        engine._save_new_plan({"action": "heat_start"})
    assert not list(engine.plans_dir.iterdir())


def test_competing_publish_never_replaces_other_card(engine, monkeypatch):
    barrier = Barrier(2)
    link = qc.os.link

    def publish(src, dst):
        if dst.name == "Q1.json":
            barrier.wait(timeout=5)
        link(src, dst)

    monkeypatch.setattr(qc.os, "link", publish)
    cards = [{"budget": 100}, {"budget": 200}]
    with ThreadPoolExecutor(max_workers=2) as pool:
        ids = list(pool.map(engine._save_new_plan, cards))
    assert set(ids) == {"Q1", "Q2"}
    for pid, card in zip(ids, cards):
        saved = json.loads((engine.plans_dir / f"{pid}.json").read_text())
        assert saved == card and saved["digest"] == engine.plan_digest(saved)


@pytest.mark.parametrize("extra", [
    {"platformWrites": 1}, {"platformWrites": None}, {"platformWrites": False},
    {"summary": {"wroteToPlatform": True}}, {"stop": {"writeSent": True}},
    {"items": [{"outcome": "VERIFIED_SUCCESS"}]}, {"taskId": "800001"}, {"summary": {"overall": "VERIFIED"}},
])
def test_contradictory_no_change_keeps_budget(engine, fake, extra):
    engine.limits["runtime"]["allow_beta_execute"] = True
    card = engine.prepare("boost_start", {"budget": 200, "duration": 1, "name": "起量", "target": "buy"})
    fake.execute_answer = 0, {"overall": "NO_CHANGE", "platformWrites": 0, "executed": True, **extra}
    error = refused(qc.EXIT_ERROR_OR_UNCERTAIN, approve, engine, card)
    assert error.extra["state"] == "uncertain" and engine.session_added() == 200


def test_no_change_execute_mode_without_write_does_not_count(engine, fake):
    card = engine.prepare("plan_roi", {"to": 16.2})
    fake.execute_answer = 0, {"overall": "NO_CHANGE", "platformWrites": 0, "executed": True,
                              "items": [{"targetId": PLAN, "outcome": "NO_CHANGE_NEEDED"}]}
    assert approve(engine, card)["state"] == "verified_success"
    assert engine.roi_drops_today() == 0


@pytest.mark.parametrize("data", [
    {"overall": "VERIFIED", "platformWrites": 1, "executed": True, "taskId": "800001"},
    {"overall": "VERIFIED", "platformWrites": 1, "executed": True, "taskId": "800001",
     "plan": {"id": PLAN, "scene": "uni"}, "readBack": {"problems": [], "task": {"id": "800001"}}},
    {"overall": "REFUSED", "platformWrites": 0, "executed": False},
])
def test_incomplete_create_receipt_retains_budget(engine, fake, data):
    card = engine.prepare("heat_start", NOBID_START)
    fake.execute_answer = (0 if data["executed"] else 1), data
    error = refused(qc.EXIT_ERROR_OR_UNCERTAIN, approve, engine, card)
    assert error.extra["state"] == "uncertain" and engine.session_added() == 100


def test_creation_confirmed_by_unique_name_readback(engine, fake):
    card = engine.prepare("heat_start", NOBID_START)
    fake.execute_answer = 0, {"overall": "VERIFIED", "platformWrites": 1, "executed": True, "taskId": "800001",
                              "plan": {"id": PLAN, "scene": "uni"},
                              "readBack": {"lookup": "name", "problems": [], "task": {"id": "800001"}}}
    assert approve(engine, card)["state"] == "verified_success"


@pytest.mark.parametrize("field", ["bid", "budget"])
def test_recheck_allows_only_roundoff_and_blocks_bid_without_counters(engine, monkeypatch, field):
    now = {"bid": 0.1 + 0.2, "budget": 100.0000000001}
    monkeypatch.setattr(engine, "read_target", lambda *args: now)
    card = {"action": "heating_edit", "plan_id": "Q1", "edit_from": {"bid": 0.3}, "budget_from": 100.0,
            "targets": [{"kind": "heating_plan", "id": HEATING, "plan_id": ""}],
            "calls": [["heating-edit", ["--id", HEATING, "--bid", "99999"]]]}
    args = qc._command_params(card)
    checks = engine._recheck_terms(card, args)
    assert any(c["rule"] == "heating_max_bid" and not c["passed"] for c in checks)
    now[field] += 0.01
    with pytest.raises(qc.EngineError, match="已变化|已经变了"):
        engine._recheck_terms(card, args)


def test_heating_edit_counts_bid_even_when_saved_counter_is_missing(engine):
    engine.limits["runtime"]["allow_beta_execute"] = True
    card = engine.prepare("heating_edit", {"id": HEATING, "bid": 2.5})
    path = engine.plans_dir / (card["plan_id"] + ".json")
    saved = json.loads(path.read_text())
    saved.pop("counters")
    saved["digest"] = engine.plan_digest(saved)
    path.write_text(json.dumps(saved))
    assert approve(engine, saved)["state"] == "verified_success"
    assert engine.heating_bid_edits_today(HEATING) == 1


def test_reapprove_rechecks_other_group_inside_lock(rig, monkeypatch):
    replay(rig, {"platformWrites": 0, "plan": {"id": PLAN, "scene": "uni"}})
    engine = rig.engine
    original = engine._write_lock

    @contextmanager
    def race(pid):
        with original(pid):
            if pid == "Q89":
                # 网络预览期间，另一组同参任务已写入，结果仍不确定。
                old = engine.ledger_latest()[pid].copy()
                card = engine._original(old)
                other = engine._save_new_plan(card)
                old.update(plan_id=other, digest=card["digest"], state="uncertain")
                engine._append(engine.ledger_path, old)
            yield

    monkeypatch.setattr(engine, "_write_lock", race)
    with pytest.raises(qc.EngineError, match="结果待复核"):
        engine.reapprove("Q89", rig.store)
    assert not (engine.plans_dir / "Q91.json").exists()
    assert len(rig.fake.executed()) == 2
