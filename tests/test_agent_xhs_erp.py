"""One synthetic XHS parcel, local catalogue, fake JST, no real platform access."""
import dataclasses
import json

import pytest

from platform_fakes import JST_SHOP_DY, XHS_ITEM, XHS_ITEM2, XHS_SKU, XHS_SKU2, jst_preview, rule
from src.agent import picks, proposals, settings, sheetseen
from src.agent.base import Ctx, Registry
from src.agent.tools import write_tools
from test_agent_writes_real_assist import fake_platform_intervals
from test_assistant_tool import ACCOUNT, base_rules, executes, pc, run, spec, tool, write_spec


CODES = [f"DEMO{n}-{c}" for n, colours in enumerate(("AB", "ABC", "A", "AB", "AB"), 1) for c in colours]


def catalogue(codes):
    items = []
    for i, code in enumerate(codes):
        name = f"测试款 色{code[-1]} M"
        skus = [dict(code=code, name=name + " 48 小时发货", id=XHS_SKU),
                dict(code=code, name=name + " 预售7天内发货", id=XHS_SKU2)]
        if i == 1:
            skus.pop()  # ordinary, uniquely matched colour must go in the same ERP parcel
        items.append(dict(id=f"{i + 1:024x}", title="测试款", skus=skus))
    return {"platforms": {"xhs": {"items": items}}}


def prepare(pc, codes):
    (pc.ws / "kb/products.json").write_text(json.dumps(catalogue(codes)), encoding="utf-8")
    rows = [dict(itemCode=c, styleCode=c.split("-")[0], enabled=True) for c in codes]
    rules = [rule(["sku-styles"], dict(rows=rows, missing=[]))]
    goods = []
    for style in sorted({row["styleCode"] for row in rows}):
        skus = [dict(itemCode=c, virtualQty=0 if c == codes[-1] else 2, availableStock=0,
                     colour="色" + c[-1], spec="M", qty=1) for c in codes if c.startswith(style + "-")]
        rules.append(rule(["goods-detail", "--style-code=" + style], dict(styleCode=style, skus=skus)))
        goods.append(dict(platform="ERP", productType="ERP_SPU", title="测试款", skus=skus))
    view = jst_preview(goods=goods, totalCount=len(codes), costShop=dict(shopId=JST_SHOP_DY),
                       daren=dict(jst_preview()["daren"], platform="XHS"),
                       logistics=dict(code="SF", name="顺丰配送"))
    return [*rules, rule(["sample-create"], view, execute=False), *base_rules()[1:]]


def order(hats, **changes):
    defaults = dict(creator_platform="xhs", shop=None, cost_shop="dy", logistics="SF", hats=hats)
    return spec(**{**defaults, **changes})


def test_ten_colours_one_preview_with_online_identity_and_zero_stock(pc, fake_platform_intervals, monkeypatch):
    pc.node.rules(prepare(pc, CODES))
    monkeypatch.setenv("CLAUDE_RELAY_HOME", str(pc.home))
    config = dataclasses.replace(settings.load(), workspace=pc.ws)
    book, registry = proposals.Proposals(config), Registry()
    write_tools.register(registry, config)
    ctx = Ctx(settings=config, session="demo", workspace=pc.ws, proposals=book, turn=1, known={ACCOUNT})
    groups, photos, shas = {}, {}, {}
    for code in CODES:
        n = code[4]
        groups.setdefault(n, {})[code[-1]] = dict(code=code)
        photos[n] = f"图片/{n}.jpg"
        path = pc.ws / photos[n]
        path.write_bytes(b"\xff\xd8\xff" + n.encode())
        shas[n] = sheetseen.file_sha(path)
    sheet = picks.clean_map(dict(kind="sample", mode="all", groups=groups, pictures=photos, shas=shas))
    ctx.sample_selection = {"map": sheet, "picks": "all"}
    args = order(CODES)
    del args["shop"]
    out = registry.call(ctx, "propose_sample_order", args)
    assert not out.error, out.text
    card = book.card(ctx.session, ctx.turn)
    assert "小红书双发货档 SKU" in card and "自动按 ERP 编码整单预览" in card
    assert "帽子 10 顶" in card and card.count("逐色库存") == 10
    assert card.count("询问草稿（未发送）") == 1 and "老板，" + CODES[-1] + " 色B M" in card
    item, = book._items(5001)
    assert item["state"] == "proposed" and item["payload"]["manual_stock"] and item["payload"]["recognition_only"]
    assert item["payload"]["action"] == "jst.sample_order" and not executes(pc)
    calls = pc.node.calls()
    commands = [c["argv"][1] for c in calls]
    assert commands == ["sku-styles"] + ["goods-detail"] * 5 + ["sample-create", "samples"]
    draft = calls[-2]["spec"]
    assert draft["daren"] == {"platform": "XHS", "account": ACCOUNT}
    assert draft["goods"] == [dict(platform="ERP", sku=c, qty=1) for c in CODES]
    assert draft["costShop"] == JST_SHOP_DY and draft["logistics"] == "SF"


@pytest.mark.parametrize("names", [
    ("白色 M 48h", "白色 M 7天发货"), ("黑色【现货48小时内发货】", "黑色【预售7天内发货】"),
    ("白色【48h】", "白色【7天】"), ("白色 发货时间：48小时", "白色 发货时间：7天"),
    ("48小时发货 / 绿色", "7 天发货 / 绿色"), ("米色 24小时发货", "米色 3天内发货", "米色 7天发货"),
])
def test_only_the_delivery_period_varies(tool, names):
    cat = catalogue(CODES[:1])
    cat["platforms"]["xhs"]["items"][0]["skus"] = [
        dict(code=CODES[0], name=name, id=f"{i+1:024x}") for i, name in enumerate(names)]
    draft = order([dict(code=CODES[0], qty=2, photo="图片/1.jpg")], cost_shop=None, logistics=None, allow_repeat=True)
    action, rows = tool.sample_action(draft, cat)
    assert action["shop"] == "erp" and action["creator_platform"] == action["cost_shop"] == "xhs"
    assert action["logistics"] == "ZTO" and action["allow_repeat"]
    assert action["items"] == [dict(code=CODES[0], qty=2)] and rows[0]["photo"] == "图片/1.jpg"


@pytest.mark.parametrize("case", ["locked", "reference", "other_product", "colour", "size", "duplicate_id",
                                  "same_hours", "non_shipping", "shelf_life", "no_period", "disabled", "mixed", "missing_first"])
def test_unrelated_ambiguity_never_disappears_on_erp_fallback(tool, case):
    cat = catalogue(CODES[:3])
    items = cat["platforms"]["xhs"]["items"]
    pair = items[0]["skus"]
    draft = order(CODES[:3])
    if case == "locked":
        draft["shop"] = "xhs"
    elif case == "reference":
        draft["hats"][1] = dict(code=CODES[1], reference={"item_id": XHS_ITEM})
    elif case == "other_product":
        items.append(dict(id=XHS_ITEM2, title="另一个商品", skus=[pair.pop()]))
    elif case == "duplicate_id":
        pair[1]["id"] = pair[0]["id"]
    elif case == "same_hours":
        pair[1]["name"] = "测试款 色A M 2天内发货"
    elif case == "colour":
        pair[1]["name"] = "测试款 色B M 7天发货"
    elif case == "size":
        pair[1]["name"] = "测试款 色A L 7天发货"
    elif case == "non_shipping":
        pair[0]["name"], pair[1]["name"] = "白色 48小时退换", "白色 7天退换"
    elif case == "shelf_life":
        pair[0]["name"], pair[1]["name"] = "白色 保质期48小时", "白色 保质期7天"
    elif case == "no_period":
        pair[0]["name"] = "测试款 色A M"
    elif case == "disabled":
        pair[0]["on_sale"] = False
    else:
        items[2]["skus"][1]["name"] = "另一规格"
        if case == "missing_first":
            items.pop(0)
    with pytest.raises(tool.Refused):
        tool.sample_action(draft, cat)


def test_explicit_sku_keeps_shop_selection(tool):
    action, _ = tool.sample_action(order([dict(code=CODES[0], sku_id=XHS_SKU)]), catalogue(CODES[:1]))
    assert action["shop"] == "xhs" and action["items"][0]["skus"] == [dict(sku_id=XHS_SKU, qty=1)]


@pytest.mark.parametrize("case", ["missing", "no_detail", "unavailable", "duplicate", "stopped"])
def test_warehouse_must_cover_even_the_other_unique_colour(tool, pc, capsys, case):
    rules = prepare(pc, CODES[:2])
    partition, skus = rules[0]["stdout"], rules[1]["stdout"]["skus"]
    if case == "missing":
        partition["missing"].append(partition["rows"].pop()["itemCode"])
    elif case == "no_detail":
        skus.pop()
    elif case == "unavailable":
        rules[1] = rule(["goods-detail"], {}, exit=77)
    elif case == "duplicate":
        skus.append(skus[-1])
    else:
        skus[-1]["stopSupply"] = True
    pc.node.rules(rules)
    rc, text = run(tool, capsys, "preview", write_spec(pc, **order(CODES[:2])))
    assert rc and CODES[1] in text and "指纹：" not in text, text
    assert all(c["argv"][1] in ("sku-styles", "goods-detail") for c in pc.node.calls())


def test_json_reason_and_locked_recheck_after_catalogue_changes(tool, pc, capsys):
    pc.node.rules(prepare(pc, CODES[:2]))
    path = write_spec(pc, **order(CODES[:2]))
    rc, out = run(tool, capsys, "preview", path, "--json")
    assert rc == 0, out
    result = json.loads(out)
    assert any(f["label"] == "来源复核" and "小红书双发货档 SKU" in f["value"] for f in result["facts"])
    (pc.ws / "kb/products.json").write_text("{}", encoding="utf-8")
    rc, out = run(tool, capsys, "create", path, "--yes-i-read-this", result["fingerprint"])
    assert rc and "整单重新预览" in out and not executes(pc)
    assert sum("goods-detail" in c["argv"] for c in pc.node.calls()) == 2
