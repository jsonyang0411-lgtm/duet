"""Offline warehouse orders, immutable index publication and low-confidence P16 handoff."""
import json
from types import SimpleNamespace

import pytest

from test_assistant_tool import (ACCOUNT, CODE_A, CODE_B, MADE, base_rules, coded_catalog, executes, fingerprint, jst_done,
                                 jst_preview, pc, rule, run, spec, tool, write_spec)
from test_agent_autonomy import env, full, order
from src.agent import autonomy
from src.agent.tools.assist_tools import _index_version
from tools.assistant import hat_refresh as refresh, hat_runtime
from tools.claude_relay import draft_context


ERP_CODES = ["A72509032H", "A7260727003A-F", "A7261118006B-M"]


def warehouse(pc):
    config = pc.home / "config.json"
    data = json.loads(config.read_text(encoding="utf-8"))
    data["platforms"]["jst_shops"]["xhs"] = "23456"
    config.write_text(json.dumps(data), encoding="utf-8")
    goods = [{"platform": "ERP", "productType": "ERP_SPU", "title": "测试仓库商品", "productId": str(n),
              "skus": [{"itemCode": code, "qty": 1, "availableStock": n, "properties": "绿色 M"}]}
             for n, code in enumerate(ERP_CODES)]
    view = dict(goods=goods, totalCount=3, costShop={"shopId": "23456", "platform": "XHS"},
                logistics={"code": "ZTO", "name": "中通快递"}, daren={**jst_preview()["daren"], "platform": "XHS"})
    rules = base_rules()
    rules[0] = rule(["sample-create"], jst_preview(**view), execute=False)
    rules[1] = rule(["sample-create"], {**jst_done(order=MADE), **view}, execute=True)
    pc.node.rules(rules)


@pytest.mark.parametrize("shop", ["erp", None])
def test_online_erp_preview_approval_and_readback(tool, pc, capsys, shop):
    warehouse(pc)
    name = write_spec(pc, shop=shop, creator_platform="xhs", hats=[{"code": c, "photo": "图片/1.jpg"} for c in ERP_CODES],
                      logistics="ZTO")
    rc, out = run(tool, capsys, "preview", name)
    assert rc == 0, out
    assert "ERP 仓库" in out and "库存风险" in out and "对图单" in out and "绿色 M" in out and not executes(pc)
    fp = fingerprint(out)
    rc, out = run(tool, capsys, "create", name, "--yes-i-read-this", fp)
    assert rc == 0 and "读回核验通过" in out, out
    assert [a[1] for a in executes(pc)] == ["sample-create", "sample-audit"]
    for call in (c for c in pc.node.calls() if "sample-create" in c["argv"]):
        s = call["spec"]
        assert s["daren"] == {"platform": "XHS", "account": ACCOUNT}
        assert s["goods"] == [{"platform": "ERP", "sku": c, "qty": 1} for c in ERP_CODES]
        assert s["costShop"] == "23456" and s["logistics"] == "ZTO"


def test_erp_never_accepts_mixed_sources_or_a_different_preview(tool, pc, capsys):
    for h in [{"sku_id": "123"}, {"item_id": "456", "title": "实时", "sku_id": "123"}, {"qty": True}]:
        with pytest.raises(tool.Refused):
            tool.sample_action(spec(shop="erp", hats=[CODE_A, {"code": CODE_B, **h}]), coded_catalog())
    a, rows = tool.sample_action(spec(shop="erp", cost_shop="tb", hats=[{"code": CODE_A, "qty": 2}], allow_repeat=True), None)
    assert a["allow_repeat"] and a["cost_shop"] == "tb" and rows[0]["qty"] == 2
    name = write_spec(pc, shop="erp", hats=ERP_CODES)
    rc, out = run(tool, capsys, "preview", name)
    assert rc and "ERP 预览未核对" in out and "指纹：" not in out and not executes(pc)


def test_erp_fingerprint_pins_cost_and_source(tool, pc, capsys):
    warehouse(pc)
    name = write_spec(pc, shop="erp", creator_platform="xhs", hats=ERP_CODES, logistics="ZTO")
    fp = fingerprint(run(tool, capsys, "preview", name)[1])
    config = pc.home / "config.json"
    changed = json.loads(config.read_text(encoding="utf-8"))
    changed["platforms"]["jst_shops"]["xhs"] = "23457"
    config.write_text(json.dumps(changed), encoding="utf-8")
    assert run(tool, capsys, "create", name, "--yes-i-read-this", fp)[0] and not executes(pc)


def test_stock_and_uncertain_photos_hold_even_graduated_orders(tmp_path):
    settings = env(tmp_path, hold_words=[])
    sample = order(settings)
    trusted = {"order.sample_std"}
    assert not autonomy.evaluate_bundle(settings, full(), [sample], trusted=trusted).auto
    for warning in ("可用库存 0（库存风险，请人工确认）", "图库尚未更新"):
        held = dict(sample, lines=sample["lines"] + [warning])
        assert not autonomy.evaluate_bundle(settings, full(), [held], trusted=trusted).auto


def kit(tmp_path):
    root = tmp_path / "hat-index"
    root.mkdir()
    for f in refresh.PARTS + refresh.SOURCES + ("hat_match.py", "hatlib.py"):
        (root / f).write_text("[]", encoding="utf-8")
    return root


def test_refresh_lock_partial_failure_and_recovery(tmp_path, monkeypatch):
    root = kit(tmp_path)
    settings = SimpleNamespace(config={"draft_context": {"hat_index": str(root)}})
    initial = _index_version(settings)

    def build(h, source, dest, cache, offline):
        assert refresh.refresh(root, None)["state"] == "busy"
        assert source == refresh.current(root)[0]
        for f in refresh.PARTS:
            (dest / f).write_text("finished", encoding="utf-8")
        return {"entries": 2}
    monkeypatch.setattr(refresh, "extend", build)
    assert refresh.refresh(root, None)["state"] == "published"
    first, fresh = refresh.current(root)
    assert fresh and first != root and initial != _index_version(settings)
    assert refresh.refresh(root, None)["state"] == "current"
    before = _index_version(settings)
    (root / "skus.json").write_text('{"new": []}', encoding="utf-8")
    assert before != _index_version(settings) and refresh.current(root) == (first, False)

    def crash(h, source, dest, cache, offline):
        (dest / "entries.json").write_text("partial")
        raise OSError("no space")
    monkeypatch.setattr(refresh, "extend", crash)
    with pytest.raises(OSError):
        refresh.refresh(root, None)
    assert refresh.current(root) == (first, False)
    assert (first / "entries.json").read_text() == "finished" and (root / "entries.json").read_text() == "[]"

    def race(*args):
        (root / "styles.json").write_text("[] ")
        return build(*args)
    monkeypatch.setattr(refresh, "extend", race)
    with pytest.raises(ValueError, match="重试"):
        refresh.refresh(root, None)
    assert refresh.current(root) == (first, False)
    monkeypatch.setattr(refresh, "extend", build)
    assert refresh.refresh(root, None)["state"] == "published"
    new, fresh = refresh.current(root)
    assert fresh and new != first
    (new / "vectors.npy").unlink()
    assert refresh.current(root) == (root, False)


def test_refresh_before_match_uses_configured_python_once(tmp_path, monkeypatch):
    root = kit(tmp_path)
    starts = []
    monkeypatch.setattr(refresh.subprocess, "Popen", lambda argv, **kw: starts.append(argv))
    opts = draft_context.options({"draft_context": {"hat_index": str(root)}})
    cmd = refresh.command(opts, {}, auto=False)
    assert "图库尚未更新" in opts["index_warning"] and not starts and "hat_runtime.py" in cmd[2]
    refresh.command(opts, {})
    refresh.command(opts, {})
    assert len(starts) == 1 and starts[0][0] == str(opts["hat_python"]) and starts[0][-1] == str(root.resolve())
    (root / "hat_match.py").write_text("def second_index(): pass")
    assert len(refresh.command(opts, {})) == 2


def test_new_earflap_style_and_close_runner_up_never_promoted_by_rank():
    style = "ACE7CN202611180006"
    rows = list(refresh.catalogue({style: {"name": "灰边蓝心钩花护耳帽", "pic": "main"}},
                                  {style: [{"colour": "绿色", "code": ERP_CODES[-1], "pic": "green"},
                                           {"colour": "蓝色", "code": "A7261118006C-M", "pic": "blue"}]}))
    assert rows[1]["codes"] == ["A7261118006B-M"] and rows[1]["colour"] == "绿色"
    assert "A7261010017C-F" not in rows[1]["codes"]
    opts = draft_context.options({})
    hats = [{"score": 1.22, "colours": [{"codes": rows[1]["codes"], "own": True, "de": 1}]}, {"score": 1.1}]
    decide = lambda: hat_runtime.decision(draft_context, hats, opts, ERP_CODES[-1], True, True)
    assert not decide()
    assert hat_runtime.decision(draft_context, hats, opts, "A7261010017C-F", True, True)
    assert hat_runtime.decision(draft_context, hats, opts, ERP_CODES[-1], False, True)
    hats[1]["score"] = 1.21
    assert "差不多" in decide()
    hats[0]["score"] = 0.87
    assert "偏低" in decide()
    opts["stale"] = True
    assert "图库尚未更新" in decide()


def test_erp_needs_both_the_agent_and_worker_locks(tool, pc, capsys):
    for lock in ("cli-jst.lock", "cli.lock"):
        with tool.platforms.CliLock(pc.home / "platform" / lock, wait=1):
            with pytest.raises(tool.Refused, match="平台命令锁"):
                tool.locked({"mine": {}}, lambda: pytest.fail("lock bypass"), wait=0)
    assert tool.locked({"mine": {}}, lambda: "ok", wait=0) == "ok"


def test_erp_uncertain_receipt_is_not_audited_or_repeated(tool, pc, capsys):
    warehouse(pc)
    name = write_spec(pc, shop="erp", creator_platform="xhs", hats=ERP_CODES, logistics="ZTO")
    fp = fingerprint(run(tool, capsys, "preview", name)[1])
    pc.node.rules(base_rules())  # verified response, but from a different creator platform and goods source
    code, out = run(tool, capsys, "create", name, "--yes-i-read-this", fp)
    assert code and "停止审核" in out
    assert run(tool, capsys, "create", name, "--yes-i-read-this", fp)[0]
    assert [a[1] for a in executes(pc)] == ["sample-create"]
