"""第三批边界验收。只用假千川和临时目录。"""
import copy
import json
from datetime import timedelta

import pytest
from test_live_ops_engine import (
    APPROVER, LIMITS, NOBID, _dashboard_payload, _real_qianchuan_dashboard_payload, _write_dashboard,
    clock, engine, fake, qc, refused,
)


@pytest.mark.parametrize("field,value", [
    ("expect_shop_id", "100001\n"), ("expect_aavid", "123456\n"),
    ("cdp_endpoint", "ws://127.0.0.1:65536/devtools"),
    ("cdp_endpoint", "http://127.0.0.1:00000"), ("cdp_endpoint", "http://127.0.0.1:9333\n"),
    ("pre_live_check_time", "24:01"), ("pre_live_check_time", "09:00\n"),
])
def test_reject_malformed_limits(field, value):
    limits = copy.deepcopy(LIMITS)
    limits["sentinel" if field == "pre_live_check_time" else "account"][field] = value
    assert any(field in p for p in qc.schema_problems(limits))
    assert qc._number("9" * 500) is None


@pytest.mark.parametrize("diagnostic", [
    "[NO_SITE_TAB] no tab secret",
    "[IDENTITY_UNVERIFIABLE] test [HTTP_STATUS] 巨量千川 identity precheck: HTTP 403 secret",
])
def test_cli_diagnostic_retains_reason_not_secrets_or_execution_certainty(diagnostic):
    text = qc._cli_diagnostic(("warning\n" + diagnostic + "\n" + "s" * 2500).encode())
    failure = qc.DyResult(1, None, text)
    for phase in ("read", "preview", "execute"):
        err = qc.cli_failure(failure, phase)
        assert ("未找到千川" in err.message or "403" in err.message) and "secret" not in err.message
        assert ("结果待核对" in err.message) == (phase == "execute")
        assert err.extra["category"] == ("parse" if phase == "execute" else "command")


@pytest.mark.parametrize("fault", ["id", "plan_id", "kind"])
def test_bad_batch_targets_fail_before_writing(engine, fake, fault):
    card = engine.prepare("heat_stop", {"task": NOBID})
    path = engine.plans_dir / "Q1.json"
    plan = json.loads(path.read_text())
    del plan["targets"][0][fault]
    plan["digest"] = engine.plan_digest(plan)
    path.write_text(json.dumps(plan))
    fake.calls.clear()
    refused(qc.EXIT_USAGE, engine.commit, card["plan_id"], plan["digest"], APPROVER, handled_tasks={})
    assert not fake.calls and not engine.ledger_rows()


@pytest.mark.parametrize("original", [False, True])
def test_compensation_belongs_to_original_business_day(engine, clock, original):
    at = clock().replace(hour=2, minute=0)
    day = (at - timedelta(days=1)).date().isoformat()
    row = dict(plan_id="Q1", at=at.isoformat(), state="uncertain")
    if original:
        row.update(day=day, at=clock().isoformat())
    clock.at += timedelta(days=2)
    engine._resolve(row, "verified_success", "123")
    assert json.loads((engine.sessions_dir / f"{day}.jsonl").read_text())["verified_task_id"] == "123"
    assert not (engine.sessions_dir / f"{engine.day()}.jsonl").exists()


@pytest.mark.parametrize("fault", ["aavid", "shopId", "complete", "heating"])
@pytest.mark.parametrize("native", [True, False])
def test_single_plan_snapshot_requires_scope_and_lists(tmp_path, clock, fault, native):
    raw = _dashboard_payload() if native else _real_qianchuan_dashboard_payload(clock().isoformat())
    fields = raw if native else raw["meta"]
    if fault == "heating":
        if native:
            del raw["heating_plans"]
        else:
            del raw["plans"]["heating"]
    else:
        del fields[fault]
    now = clock().timestamp()
    path = tmp_path / "live.json"
    _write_dashboard(path, raw, mtime=now)
    assert qc._load_dashboard_snapshot(path, now_ts=now, account=LIMITS["account"]) is None


def test_clicks_are_not_watches(clock):
    raw = _real_qianchuan_dashboard_payload(clock().isoformat())
    raw["meta"]["scene"] = "overall"
    raw["videoMain"] = [dict(materialId="90000001", click=12, clk=12)]
    now = clock().timestamp()
    video, = qc._parse_qianchuan_dashboard(raw, now, 150, now)["extra"]["videos"]
    assert video["clicks"] == 12 and video["watch"] is None
