"""Synthetic samples only. Real assistant CLI, fake JST and isolated platform ledger."""
import json
import time

import pytest

from platform_fakes import JST_SHOP_DY, jst_samples, rule
from test_assistant_tool import (ACCOUNT, CODE_A, CODE_B, MADE, SOMEONE, base_rules, creates, executes, fingerprint,
                                 her_row, jst_done, jst_preview, pc, run, tool, write_spec)


def company(n, *, old=False):
    now = time.time() - (9 * 86400 if old else 0)
    return [her_row(f"YP261212{i:07d}", applied=now-i, account=SOMEONE) for i in range(n)]


@pytest.mark.parametrize("n", [147, 148, 149])
def test_false_end_reads_second_page_and_catches_other_subaccount(tool, pc, capsys, n):
    orders = company(n)
    orders[-1]["daren"]["platformNo"] = ACCOUNT
    orders[-1]["items"][0]["itemCode"] = CODE_A
    pc.node.rules([rule(["samples", "--page=1"], jst_samples(*orders[:100], total=n)),
                   rule(["samples", "--page=2"], jst_samples(*orders[100:], total=n)), *base_rules()])
    rc, text = run(tool, capsys, "preview", write_spec(pc))
    assert rc and orders[-1]["orderNo"] in text and "指纹：" not in text
    assert len([c for c in pc.node.calls() if "samples" in c["argv"]]) == 2
    rc, text = run(tool, capsys, "her-orders", "--creator", ACCOUNT, "--json")
    found = json.loads(text)
    assert rc == 0 and found["complete"] and found["seen"] == n and found["count"] == 1
    assert not executes(pc)


@pytest.mark.parametrize("case", ["changed", "repeat", "empty", "time", "number", "reverse", "missing_total",
                                  "extra", "limit", "flag", "partial"])
def test_old_first_page_cannot_hide_contradiction(tool, pc, monkeypatch, case):
    a, b, c = company(3, old=True)
    pages = [jst_samples(a, total=2), jst_samples(b, total=2)]
    last = pages[-1]
    if case == "changed":
        last["total"] = 3
    if case == "repeat":
        last["rows"] = [a]
    if case == "empty":
        last["rows"] = []
    if case == "time":
        b.pop("applyTime")
    if case == "number":
        b.pop("orderNo")
    if case == "reverse":
        a["applyTime"] = c["applyTime"]
    if case == "missing_total":
        last.pop("total")
    if case == "extra":
        last["rows"].append(c)
    if case == "limit":
        monkeypatch.setattr(tool, "COMPANY_PAGES", 1)
    if case == "flag":
        last["hasNext"] = None
    if case == "partial":
        last["partial"] = True
    monkeypatch.setattr(tool, "jst_read", lambda *a: pages.pop(0))
    with pytest.raises(tool.Refused):
        tool.company_rows({"mine": {}}, time.time(), sleep=lambda n: None)
    assert len(pages) == int(case == "limit")


def test_old_page_repair_and_budget(tool, pc, monkeypatch):
    a, b = company(2, old=True)
    pages = [jst_samples(a, total=2), jst_samples(b, total=2)]
    monkeypatch.setattr(tool, "jst_read", lambda *a: pages.pop(0))
    assert len(tool.company_rows({"mine": {}}, time.time(), sleep=lambda n: None)) == 2
    pages.extend([jst_samples(a, total=2), jst_samples(b, total=2)])
    reads = iter([[], [time.time()]*5])
    monkeypatch.setattr(tool, "_reads", lambda now: next(reads))
    with pytest.raises(tool.Refused, match="10 分钟"):
        tool.company_rows({"mine": {"reads_per_10min": 5}}, time.time(), sleep=lambda n: None)
    assert len(pages) == 1


@pytest.mark.parametrize("change", [dict(darenId=None), dict(nickName=""), dict(darenId="D1"),
                                     dict(nickName=" 测试达人 "), dict(platform="DY"), dict(platformNo=ACCOUNT)])
def test_self_needs_clear_identity(tool, change):
    row = her_row("YP2612120000001", platform="SELF", account=None)
    row["daren"].update(darenId="D34", nickName="另一个工作室")

    def check():
        return tool.jst_recent([row], {"creator_platform": "dy", "shop": "dy"}, [ACCOUNT], time.time(),
                               [{"code": CODE_A}], {"jst_shops": {"dy": JST_SHOP_DY}},
                               identity=tool.creator_keys(jst_preview()["daren"]))

    assert not check()
    row["daren"].update(change)
    with pytest.raises(tool.Refused):
        check()
    row.update(platform="DY", daren={"platform": "DY", "darenId": "D34", "nickName": "另一个工作室"})
    with pytest.raises(tool.Refused, match="账号"):
        check()


CODES = ["JSTDEMO-" + c for c in "ABCDEFGH"]
SHOP, ITEM, COST = "56002", "9000123456789", "56003"
URL = "https://item.taobao.com/item.htm?id=" + ITEM


def live_rules(pc, codes, *, company_rows=None):
    path = pc.home / "config.json"
    cfg = json.loads(path.read_text("utf-8"))
    cfg["platforms"]["jst_shops"].update(tb=SHOP, xhs=COST)
    path.write_text(json.dumps(cfg), encoding="utf-8")
    product = dict(platform="TB", productId=ITEM, title="测试款", shopId=SHOP, link=URL)
    skus = [dict(itemCode=c, shopSkuId=str(990000000+n), properties="颜色"+c[-1]+" 均码", qty=1,
                 platformStock=0, pic="https://example.invalid/" + c) for n, c in enumerate(codes)]
    view = dict(goods=[dict(product, skus=skus)], totalCount=len(codes), costShop={"shopId": COST},
                daren=dict(jst_preview()["daren"], platform="XHS"),
                logistics={"code": "SF.DIANSHNAG", "name": "顺丰速运_电商"})
    rules = base_rules(company=company_rows)
    rules[0] = rule(["sample-create"], jst_preview(**view), execute=False)
    rules[1] = rule(["sample-create"], {**jst_done(order=MADE), **view}, execute=True)
    return [rule(["sku-styles"], dict(rows=[], missing=codes)),
            rule(["shop-goods", "--item-code=" + codes[0]], dict(rows=[dict(product, itemCode=codes[0])])),
            rule(["shop-goods", "--platform=ALL"], dict(rows=[])),
            rule(["shop-goods", "--product=" + ITEM], dict(product, skus=skus)), *rules]


def draft(pc, codes, **changes):
    args = dict(shop=None, creator_platform="xhs", logistics="SF.DIANSHNAG",
                hats=[dict(code=c, photo="图片/1.jpg", reference=dict(link=URL, properties="颜色"+c[-1]+" 均码"))
                      for c in codes])
    return write_spec(pc, **{**args, **changes})


def test_one_shop_complete_preview_recheck_and_claim(tool, pc, capsys):
    codes = CODES[:3]
    rules = live_rules(pc, codes)
    pc.node.rules(rules)
    path = draft(pc, codes)
    before = (pc.ws / "kb/products.json").read_bytes()
    rc, text = run(tool, capsys, "preview", path)
    assert not rc, text
    assert "淘宝的商品" in text and "归属成本店铺：小红书" in text and "对图单" in text
    assert text.count("虚拟库存 未知") == text.count("店铺库存 0") == 3 and "询问草稿" not in text
    fp = fingerprint(text)
    assert tool.load_record(fp)["manual_stock"]
    assert not executes(pc) and (pc.ws / "kb/products.json").read_bytes() == before
    args = ("create", path, "--yes-i-read-this", fp)
    rc, text = run(tool, capsys, *args)
    assert rc == 0, text
    assert run(tool, capsys, *args)[0] and len(creates(pc)) == 1
    assert [a[1] for a in executes(pc)] == ["sample-create", "sample-audit"]
    for call in (c for c in pc.node.calls() if "sample-create" in c["argv"]):
        s = call["spec"]
        assert s["daren"] == dict(platform="XHS", account=ACCOUNT)
        assert s["logistics"] == "SF.DIANSHNAG" and s["costShop"] == COST
        assert [(g["platform"], g["shop"], g["sku"], g["qty"]) for g in s["goods"]] == [
            ("TB", SHOP, c, 1) for c in codes]


@pytest.mark.parametrize("case", ["explicit", "missing", "duplicate", "disabled", "limited", "login", "rejected",
                                  "wrong_link", "wrong_sku", "wrong_pic", "wrong_props", "wrong_shop", "stale"])
def test_no_substitution_and_no_partial_order(tool, pc, capsys, case):
    codes = CODES[:3]
    rules = live_rules(pc, codes)
    name = draft(pc, codes, shop="erp" if case == "explicit" else None)
    if case == "stale":
        pc.node.rules(rules)
        fp = fingerprint(run(tool, capsys, "preview", name)[1])
        rules[3]["stdout"]["skus"][0]["shopSkuId"] = "555000"
    if case == "missing":
        rules[3]["stdout"]["skus"].pop()
    if case == "duplicate":
        rules[3]["stdout"]["skus"].append(dict(rules[3]["stdout"]["skus"][0], shopSkuId="987654"))
    if case == "disabled":
        rules[0]["stdout"] = dict(rows=[dict(itemCode=codes[0], styleCode="M", enabled=False)], missing=codes[1:])
    if case == "limited":
        rules[3] = rule(["shop-goods", "--product=" + ITEM], {}, exit=76)
    if case == "login":
        rules[0] = rule(["sku-styles"], {}, exit=77)
    if case == "rejected":
        rules[4]["stdout"]["outcome"] = "FAILED"
    if case == "wrong_link":
        rules[3]["stdout"]["link"] = URL+"9"
    if case == "wrong_sku":
        rules[4]["stdout"]["goods"][0]["skus"] = [dict(k, shopSkuId="12345") for k in rules[3]["stdout"]["skus"]]
    if case == "wrong_pic":
        rules[3]["stdout"]["skus"][0]["pic"] += "x"
        hats = json.loads((pc.ws/name).read_text("utf-8"))["hats"]
        hats[0]["reference"]["pic"] = "https://example.invalid/" + codes[0]
        draft(pc, codes, hats=hats)
    if case == "wrong_props":
        rules[3]["stdout"]["skus"][1]["properties"] = "不同色"
    if case == "wrong_shop":
        rules[3]["stdout"]["shopId"] = COST
    pc.node.rules(rules)
    args = ("create", name, "--yes-i-read-this", fp) if case == "stale" else ("preview", name)
    rc, text = run(tool, capsys, *args)
    assert rc and "指纹：" not in text and not executes(pc), text
    if case in ("explicit", "disabled", "login"):
        assert not any("shop-goods" in c["argv"] for c in pc.node.calls())


def test_virtual_zero_positive_unknown_in_one_style(tool, pc, capsys):
    codes = [CODE_A, CODE_B]
    details = [dict(itemCode=c, virtualQty=n, availableStock=0, stock=300, colour=colour, spec="M")
               for c, n, colour in zip(codes, (8, 0), ("蓝色", "白色"))]
    rules = [rule(["sku-styles"], dict(rows=[dict(itemCode=c, styleCode="S", enabled=True) for c in codes], missing=[])),
             rule(["goods-detail", "--style-code=S"], dict(styleCode="S", skus=details)), *base_rules()]
    pc.node.rules(rules)
    name = write_spec(pc)
    rc, text = run(tool, capsys, "preview", name)
    assert not rc and "虚拟库存 8，可用库存 0" in text and text.count("询问草稿") == 1, text
    assert "老板，"+CODE_B+" 白色 M" in text and "老板，"+CODE_A not in text
    fp = fingerprint(text)
    assert tool.load_record(fp)["manual_stock"]
    details[1].pop("virtualQty")
    pc.node.rules(rules)
    assert "库存判断变化" in run(tool, capsys, "create", name, "--yes-i-read-this", fp)[1]
    rc, text = run(tool, capsys, "preview", name)
    assert "虚拟库存 未知" in text and "询问草稿" not in text
    details[1]["virtualQty"] = 4
    pc.node.rules(rules)
    rc, text = run(tool, capsys, "preview", name)
    assert not rc and "库存风险" not in text and not tool.load_record(fingerprint(text))["manual_stock"]
    assert not executes(pc)


def test_original_three_and_five_new_colours_change_before_lock(tool, pc, capsys):
    old = her_row("YP2612110000001", platform="XHS", applied=time.time()-3600)
    old.update(totalCount=3, items=[dict(itemCode=c, count=1) for c in CODES[:3]], shop={"shopId": COST})
    other = her_row("YP2612110000002", platform="SELF", account=None)
    other["daren"].update(nickName="线下工作室", darenId="offlineX")
    rules = live_rules(pc, CODES[3:], company_rows=[other, old])
    pc.node.rules(rules)
    name = draft(pc, CODES[3:], allow_repeat=True)
    rc, text = run(tool, capsys, "preview", name)
    assert rc and old["orderNo"] in text and "能否追加" in text and "指纹：" not in text
    rc, text = run(tool, capsys, "preview-again", name)
    assert not rc, text
    args = ("create-again", name, "--yes-i-read-this", fingerprint(text))
    old["items"][0]["itemCode"] = "REPLACED"
    pc.node.rules(rules)
    assert "原寄样单" in run(tool, capsys, *args)[1] and not executes(pc)
    old["items"][0]["itemCode"] = CODES[0]
    pc.node.rules(rules)
    # Move only the artificial clock past the rate window, keeping the preview within its TTL.
    initial = time.time()
    from unittest.mock import patch
    with patch.object(tool.time, "time", return_value=initial+610):
        rc, text = run(tool, capsys, *args)
    assert not rc, text
    assert len(creates(pc)) == 1
    write = next(c["spec"] for c in pc.node.calls() if "sample-create" in c["argv"] and "--execute" in c["argv"])
    assert [g["sku"] for g in write["goods"]] == CODES[3:]


def test_false_end_no_duplicate_survives_all_three_scans(tool, pc, capsys):
    orders = company(147)
    pc.node.rules([rule(["samples", "--page=1"], jst_samples(*orders[:100], total=147)),
                   rule(["samples", "--page=2"], jst_samples(*orders[100:], total=147)), *base_rules()])
    name = write_spec(pc)
    fp = fingerprint(run(tool, capsys, "preview", name)[1])
    rc, text = run(tool, capsys, "create", name, "--yes-i-read-this", fp)
    assert not rc and "已审核，待发货" in text, text
    assert len([c for c in pc.node.calls() if "--page=2" in c["argv"]]) == 3
    assert len(creates(pc)) == 1


def test_no_link_uses_exact_search_then_checks_non_representative_colours(tool, pc, capsys):
    codes = CODES[:3]
    pc.node.rules(live_rules(pc, codes))
    name = draft(pc, codes, hats=[dict(code=c, photo="图片/1.jpg") for c in codes])
    rc, text = run(tool, capsys, "preview", name)
    assert not rc and "淘宝的商品" in text, text
    calls = [c["argv"] for c in pc.node.calls() if "shop-goods" in c["argv"]]
    assert len(calls) == 4 and all("--platform=ALL" in arg for arg in calls[:-1])
    assert "--product="+ITEM in calls[-1]
    sheet, = (pc.home / "assistant" / "sheets").rglob("*.picks.json")
    m = json.loads(sheet.read_text("utf-8"))
    assert [row["A"]["code"] for row in m["groups"].values()] == codes
    assert m["mode"] == "all" and not m["best"]
    assert set(m["shas"]) == set("123")
    assert not executes(pc)


@pytest.mark.parametrize("same_code", [False, True])
def test_distinct_source_shops_or_ambiguous_products_are_not_chosen(tool, pc, capsys, same_code):
    codes = CODES[:2]
    rules = live_rules(pc, codes)
    if not same_code:
        rules[3]["stdout"]["skus"].pop()
    code = codes[0] if same_code else codes[1]
    other = dict(platform="DY", productId="100000123456789", shopId=JST_SHOP_DY, title="测试另店", itemCode=code)
    if same_code:
        rules[1]["stdout"]["rows"].append(other)
    else:
        rules[2]["stdout"]["rows"] = [other]
    rules.insert(0, rule(["shop-goods", "--product="+other["productId"]], dict(other, skus=[
        dict(itemCode=code, shopSkuId="12345", properties="彩色 M", pic="https://example.invalid/other")])))
    pc.node.rules(rules)
    rc, text = run(tool, capsys, "preview", draft(pc, codes, hats=codes))
    assert rc and ("2 个候选" if same_code else "同一来源店") in text, text
    assert not executes(pc) and not any("sample-create" in c["argv"] for c in pc.node.calls())


def test_unknown_readback_preserves_order_number_and_never_resends(tool, pc, capsys, monkeypatch):
    name = write_spec(pc)
    fp = fingerprint(run(tool, capsys, "preview", name)[1])
    monkeypatch.setattr(tool.platforms, "sample_statuses", lambda *a, **k: {"orders": None})
    args = ("create", name, "--yes-i-read-this", fp)
    rc, text = run(tool, capsys, *args)
    assert rc and "结果待核对" in text and MADE in text and "不要再建" in text
    assert run(tool, capsys, *args)[0] and len(creates(pc)) == 1


def test_again_needs_delta_or_explicit_repeat(tool, pc, capsys):
    old = her_row("YP2612110000001", status="INIT")
    old["items"][0]["itemCode"] = CODE_A
    pc.node.rules(base_rules(company=[old]))
    rc, text = run(tool, capsys, "preview-again", write_spec(pc))
    assert rc and "只列差额" in text and "待审核，优先查原单编辑" in text and "指纹：" not in text
    assert not executes(pc)


def test_shop_timeout_cannot_choose_another_source(tool, pc, capsys, monkeypatch):
    from types import SimpleNamespace
    pc.node.rules(live_rules(pc, CODES[:1]))
    real = tool.platforms.run_cli

    def timeout(argv, *args, **kw):
        if "shop-goods" in argv:
            return SimpleNamespace(stdout="", error=None, exit_code=None, stopped="timeout")
        return real(argv, *args, **kw)

    monkeypatch.setattr(tool.platforms, "run_cli", timeout)
    rc, text = run(tool, capsys, "preview", draft(pc, CODES[:1]))
    assert rc and "超时" in text and "指纹：" not in text and not executes(pc)


def test_product_and_shop_ids_find_a_non_representative_sku_without_title_search(tool, pc, capsys):
    codes = CODES[:1]
    rules = live_rules(pc, codes)
    rules[3]["stdout"] = {k: v for k, v in rules[3]["stdout"].items() if k not in ("title", "link")}
    rules[3]["stdout"]["skus"][0]["name"] = "测试品 颜色A 均码"
    pc.node.rules(rules)
    hats = [dict(code=codes[0], reference=dict(shop_id=SHOP, item_id=ITEM, sku_id="990000000"))]
    rc, text = run(tool, capsys, "preview", draft(pc, codes, hats=hats))
    assert not rc and "淘宝的商品" in text, text
    assert not any("--platform=ALL" in c["argv"] for c in pc.node.calls())
    assert not executes(pc)
