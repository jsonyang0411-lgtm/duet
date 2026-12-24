"""Offline platform budgets. Fake CLI, temporary assistant home, real reads.lock."""
import json
from concurrent.futures import ThreadPoolExecutor
from types import SimpleNamespace

import pytest

from agent_wechat_support import HER
from platform_fakes import DY_ITEM2, DY_UID, dy_designated_preview, jst_mine, rule
from src.agent.base import READ, Tool
from src.agent.tools import assist_tools
from test_agent_loop import rep
from test_agent_p19 import fake_door
from test_assistant_tool import CODE_A, base_rules, executes, her_row, pc, run, tool, write_spec


@pytest.fixture
def budget(tool, pc):
    env = tool.load()
    env["mine"]["reads_per_10min"] = 5
    (pc.home / "assistant.json").write_text(json.dumps(env["mine"]), encoding="utf-8")
    return env


def test_commands_use_the_actual_cli_and_never_double_count(tool, budget, monkeypatch):
    assert tool.READS_PER_10MIN == 150
    calls = []
    monkeypatch.setattr(tool.platforms, "run_cli", lambda argv, cwd: calls.append(argv))
    tool._STATE["read_env"] = budget
    tool.counted_runs()
    tool.counted_runs()
    assert tool.platforms.CLI_FILES.keys() <= tool.READ_NAMES.keys()
    for family, script in tool.platforms.CLI_FILES.items():
        argv = ["node", script, "lookup", "--platform=XHS"]
        for _ in range(5):
            tool.platforms.run_cli(argv, ".")
        with pytest.raises(tool.ReadLimit, match=tool.READ_NAMES[family]):
            tool.platforms.run_cli(argv=["node", script.replace("/", "\\")], cwd=".")
    tool.note_read(budget, "doc")
    assert len(calls) == 5 * len(tool.platforms.CLI_FILES)
    assert len(tool._reads(tool.time.time())) == len(calls) + 1


def test_mixed_legacy_window_and_remaining_time(tool, budget, monkeypatch):
    now = 10000
    monkeypatch.setattr(tool, "time", SimpleNamespace(time=lambda: now))
    path = tool.scratch() / "reads.json"
    path.write_text(json.dumps({"at": [now - 600, now - 40, now - 180, now - 30, now - 60]}), encoding="utf-8")
    for family in ("dy", "jst", "doc"):
        tool.note_read(budget, family)
        with pytest.raises(tool.ReadLimit, match="过 7 分钟再查") as error:
            tool.note_read(budget, family)
        assert tool.READ_NAMES[family] in str(error.value)
    assert len(json.loads(path.read_text(encoding="utf-8"))["at"]) == 7
    # Read-back must still run. Now two slots have to expire before JST can be used again.
    tool.note_read(None, "jst")
    with pytest.raises(tool.ReadLimit, match="过 9 分钟再查"):
        tool.reads_left(budget, "jst")
    now += 420
    tool.reads_left(budget, "dy")
    with pytest.raises(tool.ReadLimit, match="过 2 分钟再查"):
        tool.reads_left(budget, "jst")
    now += 180
    tool.note_read(budget, "wx")
    assert json.loads(path.read_text(encoding="utf-8")) == {"at": [{"platform": "wx", "at": now}]}


def test_concurrent_reservations_do_not_lose_reads(tool, budget):
    for _ in range(4):
        tool.note_read(budget, "jst")

    def reserve(family):
        try:
            tool.note_read(budget, family)
            return family
        except tool.ReadLimit:
            return "full"

    with ThreadPoolExecutor(max_workers=3) as pool:
        assert sorted(pool.map(reserve, ("jst", "xhs", "jst"))) == ["full", "jst", "xhs"]
    assert len(tool._reads(tool.time.time())) == 6


def test_unreadable_ledger_does_not_reset_budget_or_interrupt_write_readback(tool, budget):
    path = tool.scratch() / "reads.json"
    path.write_bytes(b"\xff")
    with pytest.raises(tool.ReadLimit):
        tool.note_read(budget, "dy")
    tool.note_read(None, "jst")
    assert path.read_bytes() == b"\xff"


def test_full_foreign_buckets_do_not_stop_orders_or_sample_preview(tool, pc, budget, capsys):
    for family in ("dy", "xhs", "wx", "tb", "doc"):
        for _ in range(5):
            tool.note_read(budget, family)
    pc.node.rules([rule(["samples", "--mine"], jst_mine(her_row("YP2611300000002"))), *base_rules()])
    assert run(tool, capsys, "orders")[0] == 0
    code, out = run(tool, capsys, "preview", write_spec(pc, hats=[CODE_A]))
    assert code == 0 and "指纹：" in out and not executes(pc), out


def test_full_jst_does_not_block_an_unrelated_preview_or_login_check(tool, pc, budget, capsys):
    for _ in range(5):
        tool.note_read(budget, "jst")
    pc.node.rules([rule(["promotion-strategy-create-designated"], dy_designated_preview(), execute=False),
                   rule(["fxg", "products"], {}), rule(["items"], {"rows": []})])
    path = pc.ws / "佣金.json"
    path.write_text(json.dumps(dict(action="dy.designated_commission", item_id=DY_ITEM2,
                                    creator_platform_id=DY_UID, commission_rate=25)), encoding="utf-8")
    _, out = run(tool, capsys, "preview", path.name)
    assert "助手只能预览" in out and not executes(pc), out
    assert any("promotion-strategy-create-designated" in call["argv"] for call in pc.node.calls())
    _, out = run(tool, capsys, "doctor")
    assert "（聚水潭）" in out and "抖店：读得到" in out and "小红书千帆：读得到" in out
    assert not any("bin/jst.mjs" in call["argv"] for call in pc.node.calls())


def test_limit_mid_warehouse_read_is_not_a_stock_result(tool, pc, budget, capsys):
    for _ in range(4):
        tool.note_read(budget, "jst")
    row = dict(itemCode=CODE_A, styleCode="DEMO", enabled=True)
    pc.node.rules([rule(["sku-styles"], dict(rows=[row], missing=[])), *base_rules()])
    code, out = run(tool, capsys, "preview", write_spec(pc, hats=[CODE_A]))
    assert code == 1 and "（聚水潭）" in out and "过 10 分钟再查" in out and "指纹" not in out, out
    assert [c["argv"][1] for c in pc.node.calls()] == ["sku-styles"]


def test_legacy_renderer_that_can_call_jst_stops_at_limit(tool, pc, budget, capsys, monkeypatch):
    for _ in range(5):
        tool.note_read(budget, "jst")
    monkeypatch.setattr(tool, "indexed_hat", lambda *a: pytest.fail("旧图库不得启动"))
    monkeypatch.setattr(tool, "local_sheet", lambda *a: pytest.fail("限流不能被当成图库故障"))
    code, out = run(tool, capsys, "sheet", f"图片/1.jpg={CODE_A}")
    assert code == 1 and "（聚水潭）" in out and "过 10 分钟再查" in out, out
    assert not pc.node.calls()


@pytest.mark.parametrize("family,cmd,name,code", [("jst", "orders", "orders", 1), ("doc", "doc", "doc_info", 2)])
def test_exact_limit_is_still_recognised_by_agent(tool, budget, family, cmd, name, code):
    for _ in range(5):
        tool.note_read(budget, family)
    with pytest.raises(tool.ReadLimit) as exc:
        tool.reads_left(budget, family)
    refusal = ("拒绝：" if cmd == "doc" else "") + str(exc.value)
    spec = next(s for s in assist_tools.specs() if s.name == name)
    for out, wait in ((refusal, 600), ("材料\n" + refusal, 0)):
        result = assist_tools._command_result(None, [cmd], spec, {}, (code, out, ""))
        assert tool.READ_NAMES[family] in result.text and result.retry_read_sec == wait
        assert result.retry_read_platform == (tool.READ_NAMES[family] if wait else "")


def test_failed_retry_tells_operator_which_bucket_and_how_long(tool, budget):
    for _ in range(5):
        tool.note_read(budget, "jst")
    with pytest.raises(tool.ReadLimit) as exc:
        tool.reads_left(budget, "jst")
    spec = next(s for s in assist_tools.specs() if s.name == "orders")

    def limited(ctx, args):
        return assist_tools._command_result(ctx, ["orders"], spec, args, (1, str(exc.value), ""))

    with fake_door() as (door, _):
        door.registry.add(Tool("orders", "查单", {"type": "object"}, READ, limited))
        door.settings.rate_requeue_max = 1
        door.client.replies += [rep("", ("orders", {})), rep("", ("orders", {}))]
        door.look()
        assert not door.told() and not door.w.state["pending"][HER]["gateway_limit"]
        door.step(601)
        assert len(door.told()) == 1 and "聚水潭读取过于频繁，10 分钟后再查" in door.told()[0]
