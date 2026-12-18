"""双页叠投离线验证，仅使用假的千川回包和临时审批库。"""
import json

import pytest

from src.live_ops import commands
from test_live_ops_engine import qc
from test_live_ops_v2_adoption import rig, approve


def stack(rig, video="画面"):
    return commands.handle_fast_command(rig.engine, rig.store, "叠投 100-1h、150-2h " + video)


def batch(rig, fault=None):
    calls = []

    def preview(tiers, account):
        assert not rig.store.pending()
        assert not list(rig.engine.plans_dir.glob("Q*.json"))
        calls.append(tiers)
        assert account["expect_shop_id"] and account["expect_aavid"]
        assert all("--execute" not in args for args in tiers)
        if fault == "serial":
            return None
        out = [rig.fake(["node", "bin/dy.mjs", "qianchuan", "heat-start", *args]) for args in tiers]
        if fault:
            out[1] = qc.DyResult(fault)
        return out

    rig.fake.preview_stack = preview
    return calls


def test_ordered_stack_shared_reads_and_serial_execution(rig):
    calls = batch(rig)
    cards = stack(rig, "短檐").plans
    assert len(calls) == 1 and len(calls[0]) == 2
    assert [p["plan_id"] for p in cards] == ["Q1", "Q2"]
    assert [p["budget_delta_yuan"] for p in cards] == [100, 150]
    assert sum(c[3] == "uni-live-campaigns" for c in rig.fake.calls) == 1
    assert sum(c[3] == "plan-live-videos" for c in rig.fake.calls) == 1
    assert not rig.fake.executed()
    approve(rig, "确认 Q1 Q2")
    assert len(calls) == 1
    assert [c[c.index("--budget")+1] for c in rig.fake.executed()] == ["100", "150"]
    assert all("--preview-tab" not in c for c in rig.fake.executed())


@pytest.mark.parametrize("code", [76, 77, 79])
def test_risk_or_account_failure_prevents_all_cards(rig, code):
    calls = batch(rig, code)
    with pytest.raises(qc.EngineError) as error:
        stack(rig)
    assert error.value.code == code and len(calls) == 1
    assert not rig.store.pending() and not rig.fake.executed()
    assert not list(rig.engine.plans_dir.glob("Q*.json"))


def test_fallback_before_any_preview(rig):
    calls = batch(rig, "serial")
    assert len(stack(rig).plans) == 2
    assert len(calls) == 1 and sum(c[3] == "heat-start" for c in rig.fake.calls) == 2
    assert not rig.fake.executed()


def test_partial_keeps_only_successful_prefix(rig):
    calls = batch(rig, 1)
    result = stack(rig)
    assert "缺少第 2 条" in result.text
    assert len(calls) == 1 and len(rig.store.pending()) == 1
    with pytest.raises(commands.RequestError, match="已有 Q1"):
        stack(rig)
    assert len(calls) == 1 and not rig.fake.executed()


def test_node_batch_protocol_keeps_identity_and_endpoint(tmp_path, monkeypatch):
    (tmp_path / "bin").mkdir()
    (tmp_path / "bin/heat-previews.mjs").touch()
    def launch(cmd, **kwargs):
        assert cmd == ["node", "bin/heat-previews.mjs"]
        assert kwargs["env"]["DY_CDP_ENDPOINT"] == "http://127.0.0.1:9333"
        payload = json.loads(kwargs["input"])
        assert payload == {"aavid": "123", "shop": "456", "tiers": [["a"], ["b"]]}
        return qc.subprocess.CompletedProcess(cmd, 0, b'{"serial":true}', b'')
    monkeypatch.setattr(qc.subprocess, "run", launch)
    runner = qc.node_runner(str(tmp_path), "http://127.0.0.1:9333", node_bin="node")
    assert runner.preview_stack([["a"], ["b"]], {"expect_aavid": "123", "expect_shop_id": "456"}) is None


def test_node_batch_rejects_swapped_tiers(tmp_path, monkeypatch):
    (tmp_path / "bin").mkdir()
    (tmp_path / "bin/heat-previews.mjs").touch()
    tiers = [["--budget", "100", "--duration", "1"], ["--budget", "150", "--duration", "2"]]
    rows = [{"code": 0, "stderr": "", "data": {"overall": "PREVIEW_ONLY", "items": [{"blocked": False}],
             "request": {"body": {"Budget": budget, "Duration": duration}}}}
            for budget, duration in [(10000000, 3600), (15000000, 7200)]]

    def launch(cmd, **kwargs):
        return qc.subprocess.CompletedProcess(cmd, 0, json.dumps({"results": rows}).encode(), b"")

    monkeypatch.setattr(qc.subprocess, "run", launch)
    runner = qc.node_runner(str(tmp_path), "http://127.0.0.1:9333")
    account = {"expect_aavid": "123", "expect_shop_id": "456"}
    assert len(runner.preview_stack(tiers, account)) == 2
    rows.reverse()
    with pytest.raises(qc.EngineError, match="双页面预览返回异常"):
        runner.preview_stack(tiers, account)
