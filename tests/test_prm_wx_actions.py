"""微信小店的两个平台动作（src/prm/platforms.py，2026-12-09）：wx.designated_commission（`wx plan-add`，指定带货者的
定向计划）和 wx.exclusive_price（`wx ex-add`，专属价）。对着假 `node`（tests/platform_fakes.py，答复照 weixinshop 的
JSON 形状）：写法和检查、预览从不带 --execute、执行带上预览的 confirm 只发一次、专属价审核中以后读 `wx ex-list`、
STATE_CONFLICT（退出码 2）不重发、77 / 76 / 79、没配 / 配错 wx_expect_shop 一条命令都不跑、超时被杀算 INDETERMINATE
只读回不重发、店铺 AppID 不进预览、执行记录和台账。名字、AppID、商品 ID、编码、价格都是编的。"""

import json
import os
import subprocess
from pathlib import Path

import pytest

from src.prm import platforms
from src.prm.platforms import ActionError

from platform_fakes import (
    WX_BEGIN, WX_CONFIRM, WX_CONFIRM2, WX_CREATOR, WX_CREATOR2, WX_ITEM, WX_ITEM2, WX_ITEM3, WX_OTHER_SHOP, WX_PLAN_ID,
    WX_SHOP, WX_SKU, WX_SKU2, FakeNode, catalog, rule, wx_ex_add, wx_ex_list, wx_ex_row, wx_listed, wx_plan_add,
    wx_plan_entry, wx_plan_list, wx_plan_row, wx_sku_row, wx_talent,
)

ROOT = Path(__file__).resolve().parents[1]
KEY = "b" * 32
COMMISSION = {"action": "wx.designated_commission", "item_id": WX_ITEM, "extra_item_ids": [WX_ITEM2],
              "creator_platform_id": WX_CREATOR, "commission_rate": 25, "note": "kb/合作政策.md：视频号 25%"}
PRICE = {"action": "wx.exclusive_price", "item_id": WX_ITEM, "creator_platform_id": WX_CREATOR}
PRICE2 = {**PRICE, "extra_item_ids": [WX_ITEM2]}
# 专属价 = her 抖音 到手价 (no 大促, no 满减 configured): 399 → floor(× 0.9) 359; 299 → 269
FEN = [{"sku_id": "2000000000000001", "fen": 35900}]
FEN2 = [{"sku_id": WX_SKU2, "fen": 26900}]
PRICE_RUN = {"steps": ["ex_add"], "items": [{"item_id": WX_ITEM, "confirm": WX_CONFIRM, "skus": FEN}]}
PRICE2_RUN = {"steps": ["ex_add"], "items": [{"item_id": WX_ITEM, "confirm": WX_CONFIRM, "skus": FEN},
                                             {"item_id": WX_ITEM2, "confirm": WX_CONFIRM2, "skus": FEN2}]}
# the real case's periods (made-up ends far ahead): 抖音 年终大促 立减 15 %, 微信 跨店满减 200−25 / 480−60 / 1000−120
WX_PRICE = {"dy_campaign_percent": 15, "dy_campaign_until": "2099-12-31T23:59:59+08:00",
            "wx_full_reduction": [[200, 25], [480, 60], [1000, 120]], "wx_full_reduction_until": "2099-12-31"}


def row2(outcome="PREVIEW", fen=26900, **kw):
    """WX_ITEM2's `ex-add` row: its one SKU (WX_SKU2, code A7000000002B-F, 299 元)."""
    return wx_ex_row(WX_ITEM2, outcome, skus=[wx_sku_row(WX_SKU2, "A7000000002B-F", "米白 / 均码", 299, fen)], **kw)
COMMISSION_RUN = {"steps": ["plan_add"], "confirm": WX_CONFIRM}


def wx_catalog() -> dict:
    """The catalogue with 微信小店's products (their SKUs' 商家编码 are 聚水潭's codes)."""
    cat = catalog()
    # (抖店's main products of the same 聚水潭 SKU codes: the 抖音 price each 专属价 is matched to)
    cat["platforms"]["dy"]["items"] += [
        {"id": "3000000000000000201", "title": "示例帽子（抖店）", "price": "399.00",
         "skus": [{"id": "3100000000000000301", "name": "黑色", "price": "399.00", "code": "A7000000001A-F"}]},
        {"id": "3000000000000000202", "title": "示例渔夫帽（抖店）", "price": "299.00",
         "skus": [{"id": "3100000000000000302", "name": "米白", "price": "299.00", "code": "A7000000002B-F"}]}]
    cat["platforms"]["wx"] = {"ok": True, "items": [
        {"id": WX_ITEM, "title": "示例帽子 黑色款", "price": "399.00",
         "skus": [{"id": "2000000000000001", "name": "黑色 / 均码", "price": "399.00", "code": "A7000000001A-F"}]},
        {"id": WX_ITEM2, "title": "示例渔夫帽", "price": "299.00",
         "skus": [{"id": WX_SKU2, "name": "米白 / 均码", "price": "299.00", "code": "A7000000002B-F"}]},
        {"id": WX_ITEM3, "title": "示例贝雷帽", "price": "199.00", "skus": []}]}
    return cat


@pytest.fixture
def node(tmp_path, monkeypatch):
    return FakeNode(tmp_path / "mac", monkeypatch)


@pytest.fixture
def cfg(node):
    return platforms.config(node.settings(wx=str(node.wx), wx_expect_shop=WX_SHOP))


@pytest.fixture
def waits(monkeypatch):
    """The waits before a read-back, recorded instead of slept."""
    said = []
    monkeypatch.setattr(platforms, "_wx_sleep", said.append)
    return said


def argvs(node, *needles):
    return [c["argv"] for c in node.calls() if all(n in c["argv"] for n in needles)]


def preview(cfg, raw, cat=None):
    return platforms.preview(raw, cfg, catalog=wx_catalog() if cat is None else cat, context={"party_id": 7})


def execute(cfg, raw, plan, tmp_path, key=KEY, beats=None):
    return platforms.execute(raw, cfg, plan=plan, key=key, ledger=tmp_path / "ledger", catalog=wx_catalog(),
                             heartbeat=(lambda: beats.append(1) or False) if beats is not None else None,
                             context={"packet_id": 3})


def shown(value) -> str:
    return json.dumps(value, ensure_ascii=False)


# ── the actions and their checks ──────────────────────────────────────────

def test_both_actions_are_normalised_and_typed():
    assert platforms.check_action(COMMISSION, catalog=wx_catalog()) == {
        "action": "wx.designated_commission", "item_id": WX_ITEM, "creator_platform_id": WX_CREATOR,
        "extra_item_ids": [WX_ITEM2], "commission_rate": "25", "note": "kb/合作政策.md：视频号 25%"}
    # her 带货 ID typed in capitals or full-width is the lower-case ASCII it is
    assert platforms.check_action({**PRICE, "creator_platform_id": " ＷＸ0000000000000001 "})["creator_platform_id"] \
        == WX_CREATOR
    assert platforms.check_action(PRICE) == {"action": "wx.exclusive_price", "item_id": WX_ITEM,
                                             "creator_platform_id": WX_CREATOR}
    assert platforms.check_action(platforms.check_action(COMMISSION)) == platforms.check_action(COMMISSION)
    assert not set(platforms.WX_ACTIONS) & set(platforms.ACTION_SCHEMA["properties"]["action"]["enum"])
    assert set(platforms.wx_schema(platforms.ACTION_SCHEMA)["properties"]["action"]["enum"]) == (set(platforms.ACTIONS)
                                                                                       - set(platforms.AGENT_ACTIONS))
    assert platforms.ACTIONS["wx.designated_commission"]["platform"] == "wx"
    assert not platforms.ACTIONS["wx.exclusive_price"]["link"] and not platforms.ACTIONS["wx.designated_commission"]["link"]


@pytest.mark.parametrize("change, code", [
    ({"creator_platform_id": "sph1AbCdEfGh"}, "bad_creator"),             # a 视频号 ID: never the 带货 ID
    ({"creator_platform_id": "示例视频号"}, "bad_creator"),
    ({"creator_platform_id": "wx000000000000000"}, "bad_creator"),        # 17 characters
    ({"creator_platform_id": "wx000000000000000g"}, "bad_creator"),       # not hex
    ({"creator_platform_id": 12}, "bad_creator"),
    ({"commission_rate": 31}, "over_limit"),                              # the company's cap: 30
    ({"commission_rate": 0}, "bad_rate"),
    ({"commission_rate": 12.5}, "bad_rate"),
    ({"extra_item_ids": [WX_ITEM]}, "bad_item"),                          # twice
    ({"extra_item_ids": ["10000000000004", "10000000000005", "10000000000006", "10000000000007", "10000000000008"]},
     "bad_item"),                                                         # 6 products: the CLI takes 5 a run
    ({"extra_item_ids": ["10000000000009"]}, "not_in_catalog"),
    ({"item_id": "10000000000009"}, "not_in_catalog"),
    ({"boost_rate": 10}, "extra_param"),                                  # no 投流佣金 in phase 1
])
def test_a_commission_that_is_not_one_is_refused(change, code):
    with pytest.raises(ActionError) as e:
        platforms.check_action({**COMMISSION, **change}, catalog=wx_catalog())
    assert e.value.code == code
    if change.get("creator_platform_id") == "sph1AbCdEfGh":
        assert "带货 ID" in str(e.value) and "wx 开头" in str(e.value)


@pytest.mark.parametrize("change", [{"commission_rate": 25}, {"stock": 50}, {"title": "小美"}, {"sku_prices": []}])
def test_an_exclusive_price_takes_no_rate_stock_or_title(change):
    with pytest.raises(ActionError) as e:
        platforms.check_action({**PRICE, **change})
    assert e.value.code == "extra_param"


def test_a_lower_cap_on_this_computer_holds_the_commission():
    with pytest.raises(ActionError) as e:
        platforms.check_action({**COMMISSION, "commission_rate": 20}, limits={"max_commission_rate": 15})
    assert e.value.code == "over_limit"


def test_the_replies_say_the_wx_link_never_a_platform_link_or_a_code():
    for name in platforms.WX_ACTIONS:
        assert platforms.reply_fields(name) == {"{带货链接}": "wx_links"}
        assert not platforms.reply_problems("老师，复制下面这行到带货助手的商品管理里：\n{带货链接}", {"action": name})
        assert platforms.reply_problems("老师，链接是 {链接}", {"action": name})
        assert platforms.reply_problems("老师，口令是 {口令}", {"action": name})
        assert not platforms.reply_problems("老师，在视频号带货助手的选品里就能找到这两款，加进橱窗就好～", {"action": name})
    # a 专属佣金 may go without a word (the 专属价 after it says it), a 专属价 never
    assert not platforms.reply_problems("", {"action": "wx.designated_commission"})
    assert platforms.reply_problems("", {"action": "wx.exclusive_price"})
    text, missing = platforms.fill_reply("老师，设好啦～", platforms.check_action(PRICE), {})
    assert text == "老师，设好啦～" and missing == []
    # {带货链接}: each product of the action, one a line, 「weixinstore/<商品ID>」 (the 「推广」 popover's text)
    two = platforms.check_action({**PRICE, "extra_item_ids": [WX_ITEM2]})
    created = {"wx_links": platforms.wx_links(platforms.wx_items(two))}
    assert platforms.fill_reply("老师～\n{带货链接}", two, created) == (
        f"老师～\nweixinstore/{WX_ITEM}\nweixinstore/{WX_ITEM2}", [])
    assert platforms.fill_reply("老师～ {带货链接}", two, {}) == ("老师～ {带货链接}", ["{带货链接}"])   # (none: never sent so)
    assert "{带货链接}" in platforms.PLACEHOLDER_LABELS
    # the bot keeps only lines of its shape
    good = {"op": "platform_execute", "outcome": "VERIFIED_SUCCESS", "created": created}
    assert platforms.check_record(good)["created"] == created
    for bad in (f"weixinstore/{WX_ITEM}\nhttps://x.example/1", "weixinstore/abc", "\n".join(
            f"weixinstore/1000000000000{n}" for n in range(6))):
        assert "wx_links" not in platforms.check_record({**good, "created": {"wx_links": bad}})["created"]


def test_the_console_says_what_each_does():
    said = {d["label"]: d["value"] for d in platforms.describe(platforms.check_action(COMMISSION))}
    assert said["她的视频号带货 ID"] == WX_CREATOR and said["同时开的其他商品"] == WX_ITEM2
    assert said["佣金率（%）"] == "25%" and said["有效期"] == "长期有效"
    said = {d["label"]: d["value"] for d in platforms.describe(platforms.check_action(PRICE))}
    assert "抖音到手价" in said["专属价"] and said["有效期"] == "从执行起 180 天"


@pytest.mark.parametrize("plan", [
    {"steps": ["plan_add"]}, {"steps": ["plan_add"], "confirm": "A1B2C3D4E5F6"}, {"steps": ["plan_add"], "confirm": "abc"},
    {"steps": ["ex_add"], "confirm": WX_CONFIRM},
])
def test_an_approval_of_a_commission_carries_its_previews_confirm(plan):
    with pytest.raises(ActionError):
        platforms.check_plan(platforms.check_action(COMMISSION), plan)
    assert platforms.check_plan(platforms.check_action(COMMISSION), COMMISSION_RUN) == COMMISSION_RUN


@pytest.mark.parametrize("items", [
    [], [{"item_id": WX_ITEM2, "confirm": WX_CONFIRM, "skus": FEN}],                       # another product
    [{"item_id": WX_ITEM, "confirm": WX_CONFIRM, "skus": FEN}],                            # one of two
    [{"item_id": WX_ITEM, "confirm": "", "skus": FEN}, {"item_id": WX_ITEM2, "confirm": WX_CONFIRM, "skus": FEN2}],
    [{"item_id": WX_ITEM, "confirm": WX_CONFIRM, "skus": []}, {"item_id": WX_ITEM2, "confirm": WX_CONFIRM, "skus": FEN}],
    [{"item_id": WX_ITEM, "confirm": WX_CONFIRM, "skus": [{"sku_id": "x", "fen": 1}]},
     {"item_id": WX_ITEM2, "confirm": WX_CONFIRM, "skus": FEN}],
    [{"item_id": WX_ITEM, "confirm": WX_CONFIRM, "skus": [{"sku_id": "2000000000000001", "fen": True}]},
     {"item_id": WX_ITEM2, "confirm": WX_CONFIRM, "skus": FEN}],
])
def test_an_approval_of_a_price_holds_one_confirm_a_product_in_its_order(items):
    with pytest.raises(ActionError):
        platforms.check_plan(platforms.check_action(PRICE2), {"steps": ["ex_add"], "items": items})
    assert platforms.check_plan(platforms.check_action(PRICE2), PRICE2_RUN) == PRICE2_RUN


# ── the preview: never --execute, always --expect-shop ────────────────────

def test_the_commission_preview_reads_and_never_executes(node, cfg):
    node.rules([rule(["plan-add"], wx_plan_add(wx_plan_row(WX_ITEM, current=10), wx_plan_row(WX_ITEM2)), execute=False)])
    block = preview(cfg, COMMISSION)
    assert block["verdict"] == "ready", block
    assert block["run"] == COMMISSION_RUN
    (argv,) = argvs(node, "plan-add")
    assert argv == ["bin/wx.mjs", "plan-add", f"--spu={WX_ITEM},{WX_ITEM2}", f"--appid={WX_CREATOR}", "--rate=25",
                    f"--expect-shop={WX_SHOP}"]
    assert [c["cwd"] for c in node.calls()] == [str(node.wx)]
    facts = {f["label"]: f["value"] for f in block["steps"][0]["facts"]}
    assert facts["带货者（请核对是不是聊天里这位）"] == "示例带货者（视频号：示例视频号）"
    assert "她现在在这款上是 10%" in facts[f"商品 {WX_ITEM}「示例帽子」"]
    assert block["catalog"]["title"] == "示例帽子 黑色款"
    # the shop's AppID is in no part of it (the command line, the CLI's JSON kept, the facts); hers is
    text = shown(block)
    assert WX_SHOP not in text and "（这台电脑配的店铺）" in block["steps"][0]["command"]
    assert "（店铺 AppID）" in block["steps"][0]["raw"] and WX_CREATOR in text
    assert platforms.check_block(json.loads(shown(block)))["run"] == COMMISSION_RUN       # (the bot takes it)


def test_a_price_preview_asks_each_skus_parity_price(node, cfg):
    node.rules([rule(["ex-add", f"--spu={WX_ITEM}"], wx_ex_add(wx_ex_row(WX_ITEM)), execute=False),
                rule(["ex-add", f"--spu={WX_ITEM2}"], wx_ex_add(row2(), confirm=WX_CONFIRM2), execute=False)])
    block = preview(cfg, PRICE2)
    assert block["verdict"] == "ready", block
    assert block["run"] == PRICE2_RUN
    assert argvs(node, "ex-add") == [
        ["bin/wx.mjs", "ex-add", f"--spu={WX_ITEM}", f"--appid={WX_CREATOR}", "--sku-price=2000000000000001=359",
         "--days=180", f"--expect-shop={WX_SHOP}"],
        ["bin/wx.mjs", "ex-add", f"--spu={WX_ITEM2}", f"--appid={WX_CREATOR}", f"--sku-price={WX_SKU2}=269",
         "--days=180", f"--expect-shop={WX_SHOP}"]]
    facts = {f["label"]: f["value"] for f in block["steps"][0]["facts"]}
    assert facts["SKU A7000000001A-F 黑色 / 均码"] == "抖音 399 元 → 抖音到手 359 元 → 微信专属价 359 元 → 微信到手 359 元"
    assert facts["有效期"].startswith("从执行起 180 天")
    said = {f["label"]: f["value"] for f in block["facts"]}["专属价对齐抖音到手价"]
    assert said == "抖音没有大促立减（到手价 = 日常价 9 折取整到元）；微信没有跨店满减"
    assert WX_SHOP not in shown(block)
    assert platforms.check_block(json.loads(shown(block)))["run"] == PRICE2_RUN


def test_the_real_case_330_on_wechat_is_305_like_douyin(node, monkeypatch):
    """药盒帽 (made-up ids): 抖音 399 → 359 → 大促立减 15 %: 305; 微信 330 − 跨店满减 25 = 305.  The other: 299 → 269 →
    228; 253 − 25 = 228."""
    cfg = platforms.config(node.settings(wx=str(node.wx), wx_expect_shop=WX_SHOP, wx_price=WX_PRICE))
    node.rules([rule(["ex-add", f"--spu={WX_ITEM}", "--sku-price=2000000000000001=330"], wx_ex_add(wx_ex_row(
                    WX_ITEM, skus=[wx_sku_row("2000000000000001", "A7000000001A-F", "黑色 / 均码", 399, 33000)])),
                     execute=False),
                rule(["ex-add", f"--spu={WX_ITEM2}", f"--sku-price={WX_SKU2}=253"], wx_ex_add(row2(fen=25300)),
                     execute=False)])
    block = preview(cfg, PRICE2)
    assert block["verdict"] == "ready", block
    facts = [f for step in block["steps"] for f in step["facts"]]
    assert {"label": "SKU A7000000001A-F 黑色 / 均码",
            "value": "抖音 399 元 → 抖音到手 305 元 → 微信专属价 330 元 → 微信到手 305 元"} in facts
    assert {"label": "SKU A7000000002B-F 米白 / 均码",
            "value": "抖音 299 元 → 抖音到手 228 元 → 微信专属价 253 元 → 微信到手 228 元"} in facts
    said = {f["label"]: f["value"] for f in block["facts"]}["专属价对齐抖音到手价"]
    assert said == "抖音大促立减 15%（到 12-31 23:59）；微信跨店满减 满 200 减 25、满 480 减 60、满 1000 减 120（到 12-31 23:59）"
    assert [s["fen"] for item in block["run"]["items"] for s in item["skus"]] == [33000, 25300]


@pytest.mark.parametrize("target, price", [(305, 330), (180, 180), (174, 174), (199, 199), (200, 225), (454, 479),
                                           (455, 515), (479, 539), (480, 540), (939, 999), (940, 1060), (1000, 1120)])
def test_the_smallest_price_whose_band_gives_the_target(target, price):
    from decimal import Decimal
    steps = [(Decimal(200), Decimal(25)), (Decimal(480), Decimal(60)), (Decimal(1000), Decimal(120))]
    got = platforms.wx_exclusive_for(Decimal(target), steps)
    assert got == price and got - platforms.wx_step(got, steps) == target
    assert platforms.wx_exclusive_for(Decimal(target), []) == target          # (no 满减: the target itself)


@pytest.mark.parametrize("main, percent, got", [("399.00", 15, 305), ("399", None, 359), ("299", 15, 228),
                                                ("188", 15, 143), ("100", 15, 76)])
def test_her_douyin_price_is_9_zhe_floored_then_the_campaign_off_rounded_up(main, percent, got):
    from decimal import Decimal
    assert platforms.dy_got(main, Decimal(percent) if percent else None) == got


@pytest.mark.parametrize("raw, problem", [
    ({"dy_campaign_percent": 100}, "dy_campaign_percent"), ({"dy_campaign_percent": "x"}, "dy_campaign_percent"),
    ({"dy_campaign_until": "明天"}, "dy_campaign_until"), ({"wx_full_reduction_until": 20261231}, "wx_full_reduction_until"),
    ({"wx_full_reduction": [[480, 60], [200, 25]]}, "wx_full_reduction"), ({"wx_full_reduction": [[200, 250]]}, "wx_full_reduction"),
    ({"wx_full_reduction": [200, 25]}, "wx_full_reduction"), ({"other": 1}, "不认识"), ([], "对象"),
])
def test_a_wrong_wx_price_setting_stops_the_price_never_drops_a_layer(node, raw, problem):
    cfg = platforms.config(node.settings(wx=str(node.wx), wx_expect_shop=WX_SHOP, wx_price=raw))
    assert any(problem in p for p in cfg["wx_price"]["problems"])
    block = preview(cfg, PRICE)
    assert block["verdict"] == "unavailable" and "platforms.wx_price" in block["problems"][0] and node.calls() == []
    node.rules([rule(["plan-add"], wx_plan_add(wx_plan_row(WX_ITEM), wx_plan_row(WX_ITEM2)), execute=False)])
    assert preview(cfg, COMMISSION)["verdict"] == "ready"                  # (the 专属佣金 has nothing to do with it)


@pytest.mark.parametrize("changes", [{"dy_campaign_until": "2000-01-01"}, {"dy_campaign_until": ""},
                                     {"wx_full_reduction_until": "2000-01-01T00:00:00Z"}, {"wx_full_reduction_until": None}])
def test_a_layer_past_its_end_or_without_one_is_off(node, changes):
    cfg = platforms.config(node.settings(wx=str(node.wx), wx_expect_shop=WX_SHOP, wx_price={**WX_PRICE, **changes}))
    assert cfg["wx_price"]["problems"] == []
    layers = platforms.wx_price_layers(cfg)
    if "dy_campaign_until" in changes:
        assert layers["dy_percent"] is None and layers["steps"]
    else:
        assert layers["dy_percent"] == 15 and layers["steps"] == []
    # (both off: the old 9 折 when the two shops' prices are equal)
    off = platforms.config(node.settings(wx=str(node.wx), wx_expect_shop=WX_SHOP))
    assert [r["p"] for r in platforms.wx_parity(WX_ITEM, off, wx_catalog())[0]] == [359]


@pytest.mark.parametrize("change, said", [
    (lambda cat: cat["platforms"]["dy"]["items"].pop(-2), "找不到同一个商家编码"),
    (lambda cat: cat["platforms"]["dy"]["items"].append({"id": "3000000000000000209", "title": "合集", "price": "389.00",
                                                          "skus": [{"id": "3100000000000000309", "name": "黑",
                                                                    "price": "389.00", "code": "A7000000001A-F"}]}),
     "有 2 个价（389、399 元）"),
    (lambda cat: cat["platforms"]["wx"]["items"][0]["skus"][0].pop("code"), "没有商家编码"),
    (lambda cat: cat["platforms"]["wx"]["items"][0].update(skus=[]), "没有 SKU"),
    (lambda cat: cat["platforms"]["wx"]["items"][0]["skus"][0].update(price="339.00"), "微信现价只有 339 元"),
], ids=["no-douyin-sku", "two-douyin-prices", "no-code", "no-sku", "not-below-its-price"])
def test_a_sku_that_cannot_be_matched_blocks_the_product_before_any_command(node, cfg, change, said):
    cat = wx_catalog()
    change(cat)
    block = preview(cfg, PRICE, cat=cat)
    assert block["verdict"] == "blocked" and any(said in p for p in block["problems"]), block["problems"]
    assert node.calls() == [] and not block["run"].get("items")


def test_a_preview_whose_price_is_not_the_one_asked_is_never_approvable(node, cfg):
    odd = wx_ex_row(WX_ITEM, skus=[wx_sku_row("2000000000000001", "A7000000001A-F", "黑色 / 均码", 399, 35910)])
    node.rules([rule(["ex-add"], wx_ex_add(odd), execute=False)])
    block = preview(cfg, PRICE)
    assert block["verdict"] == "error" and not block["run"]
    assert any("不是要设的 359 元" in p for p in block["problems"])
    # another code on that SKU ID than the catalogue's (its 抖音 price was taken by the catalogue's code)
    node.rules([rule(["ex-add"], wx_ex_add(wx_ex_row(WX_ITEM, skus=[wx_sku_row("2000000000000001", "A7000000009Z-F",
                                                                               "黑色 / 均码", 399, 35900)])),
                     execute=False)])
    block = preview(cfg, PRICE)
    assert block["verdict"] == "error" and any("商家编码和商品目录里的" in p for p in block["problems"])
    # the platform says the price is not below the current one (the catalogue was old): blocked with its words
    node.rules([rule(["ex-add"], wx_ex_add(wx_ex_row(WX_ITEM, "STATE_CONFLICT", blocked="SKU A7000000001A-F（黑色 / 均码）"
                                                     "专属价给的是 359 元：专属价必须大于 0 且低于现价 349 元"),
                                           outcome="STATE_CONFLICT", sent=False), execute=False, exit=2)])
    block = preview(cfg, PRICE)
    assert block["verdict"] == "blocked" and "低于现价 349 元" in block["problems"][0]


@pytest.mark.parametrize("settings, why", [
    ({}, "没有 wx_expect_shop"),
    ({"wx_expect_shop": "wx-not-an-appid"}, "填了但不是店铺的 AppID"),
    ({"wx_expect_shop": "WX0123456789ABCDEF"}, "填了但不是店铺的 AppID"),
], ids=["missing", "invalid", "capitals"])
def test_without_a_valid_wx_expect_shop_no_write_runs(node, tmp_path, settings, why):
    cfg = platforms.config(node.settings(wx=str(node.wx), **settings))
    node.rules([rule(["plan-add"], wx_plan_add(wx_plan_row(WX_ITEM))), rule(["ex-add"], wx_ex_add(wx_ex_row(WX_ITEM)))])
    for raw in (COMMISSION, PRICE):
        block = preview(cfg, raw)
        assert block["verdict"] == "unavailable" and any(why in p for p in block["problems"]), block
    out = execute(cfg, COMMISSION, COMMISSION_RUN, tmp_path)
    assert out["outcome"] == "NOT_RUN" and why in out["problems"][0] and "平台没有动" in out["problems"][0]
    assert node.calls() == []                                        # (not one request)
    assert not (tmp_path / "ledger").exists() or not list((tmp_path / "ledger").iterdir())   # (the key is not taken)
    assert not platforms.wx_offered(cfg)


def test_the_shops_own_appid_is_never_her_id(node, cfg):
    block = preview(cfg, {**PRICE, "creator_platform_id": WX_SHOP})
    assert block["verdict"] == "unavailable" and node.calls() == []
    assert any("店铺自己的 AppID" in p for p in block["problems"])
    assert WX_SHOP not in shown([block["problems"], block["steps"], block["facts"]])


def test_a_computer_without_the_wx_cli_cannot_do_it(node):
    cfg = platforms.config(node.settings(wx_expect_shop=WX_SHOP))
    assert not platforms.wx_offered(cfg)
    block = preview(cfg, COMMISSION)
    assert block["verdict"] == "unavailable" and node.calls() == []
    assert platforms.wx_offered(platforms.config(node.settings(wx=str(node.wx), wx_expect_shop=WX_SHOP)))


@pytest.mark.parametrize("answer, verdict", [
    (dict(stdout=wx_plan_add(wx_plan_row(WX_ITEM, "STATE_CONFLICT", blocked="这款现在不能建推广计划：已下架"),
                             wx_plan_row(WX_ITEM2), outcome="STATE_CONFLICT", sent=False), exit=2), "blocked"),
    (dict(stdout=wx_plan_add(wx_plan_row(WX_ITEM), wx_plan_row(WX_ITEM2), talent=wx_talent(can_join=False,
                                                                                            reason="未开通带货")),
          exit=0), "blocked"),
    (dict(stdout=wx_plan_add(wx_plan_row(WX_ITEM), wx_plan_row(WX_ITEM2), talent=wx_talent(WX_CREATOR2))), "error"),
    (dict(stdout=wx_plan_add(wx_plan_row(WX_ITEM), wx_plan_row(WX_ITEM2), identity=False)), "error"),
    (dict(stdout=wx_plan_add(wx_plan_row(WX_ITEM), wx_plan_row(WX_ITEM2), confirm="")), "error"),
    (dict(stderr="[LOGIN_REQUIRED] 小店后台没登录\n", exit=77), "login"),
    (dict(stderr="[RISK] 要验证\n", exit=76), "wall"),
    (dict(stderr=f"[WRONG_SHOP] 登录的是 {WX_OTHER_SHOP}，不是 {WX_SHOP}\n", exit=79), "wrong_account"),
    (dict(stderr="[UNLOCATED] 没搜到这个带货者\n", exit=2), "error"),
    (dict(stdout="not json"), "error"),
], ids=["blocked-row", "cannot-join", "another-creator", "unchecked-shop", "no-confirm", "77", "76", "79", "2", "junk"])
def test_what_stops_a_commission_preview_is_its_verdict(node, cfg, answer, verdict):
    node.rules([rule(["plan-add"], execute=False, **answer)])
    block = preview(cfg, COMMISSION)
    assert block["verdict"] == verdict, block
    assert block["problems"] and not block["run"].get("confirm")
    text = shown(block)
    assert WX_SHOP not in text and WX_OTHER_SHOP not in text      # (79 names both shops: neither shown)
    if verdict == "wrong_account":
        assert "（另一个 AppID）" in text and "（店铺 AppID）" in text


def test_a_price_preview_stops_at_a_live_one_or_without_her_plan(node, cfg):
    blocked = wx_ex_row(WX_ITEM, "STATE_CONFLICT", blocked="这款对这个带货者还不能做专属营销：没有推广计划（先用 plan-add 给他开定向计划）")
    node.rules([rule(["ex-add"], wx_ex_add(blocked, outcome="STATE_CONFLICT", sent=False), execute=False, exit=2)])
    # (both products read, nothing approvable)
    block = preview(cfg, PRICE2)
    assert block["verdict"] == "blocked" and "先用 plan-add" in block["problems"][0]
    assert len(argvs(node, "ex-add")) == 2 and not block["run"].get("items")    # (both read; nothing approvable)


# ── the execution: once, with the preview's confirm ───────────────────────

def test_the_commission_runs_once_with_its_confirm_and_is_verified(node, cfg, tmp_path):
    node.rules([rule(["plan-add"], wx_plan_add(wx_plan_row(WX_ITEM, "VERIFIED_SUCCESS"),
                                                wx_plan_row(WX_ITEM2, "VERIFIED_SUCCESS"), execute=True), execute=True)])
    out = execute(cfg, COMMISSION, COMMISSION_RUN, tmp_path)
    assert out["outcome"] == "VERIFIED_SUCCESS", out
    (argv,) = argvs(node, "plan-add", "--execute")
    assert argv == ["bin/wx.mjs", "plan-add", f"--spu={WX_ITEM},{WX_ITEM2}", f"--appid={WX_CREATOR}", "--rate=25",
                    f"--expect-shop={WX_SHOP}", "--execute", f"--confirm={WX_CONFIRM}"]
    assert {f["label"]: f["value"] for f in out["steps"][0]["facts"]}["定向计划"] == \
        f"商品 {WX_ITEM}：{WX_PLAN_ID}；商品 {WX_ITEM2}：{WX_PLAN_ID}"
    assert out["created"] == {"wx_links": f"weixinstore/{WX_ITEM}\nweixinstore/{WX_ITEM2}"} and WX_SHOP not in shown(out)
    again = execute(cfg, COMMISSION, COMMISSION_RUN, tmp_path)
    assert again["outcome"] == "ALREADY_RUN" and len(argvs(node, "--execute")) == 1
    ledger = (tmp_path / "ledger" / f"{KEY}.json").read_text(encoding="utf-8")
    assert WX_SHOP not in ledger and json.loads(ledger)["record"]["outcome"] == "VERIFIED_SUCCESS"
    assert platforms.check_record(json.loads(shown(out)))["outcome"] == "VERIFIED_SUCCESS"


def test_she_has_it_already_is_done_without_a_write(node, cfg, tmp_path):
    rows = [wx_plan_row(i, "NO_CHANGE_NEEDED", detail="已有生效中的定向计划 1（25%）") for i in (WX_ITEM, WX_ITEM2)]
    node.rules([rule(["plan-add"], wx_plan_add(*rows, execute=True, outcome="NO_CHANGE_NEEDED", sent=False),
                     execute=True)])
    assert execute(cfg, COMMISSION, COMMISSION_RUN, tmp_path)["outcome"] == "VERIFIED_SUCCESS"


def test_a_change_since_the_preview_sends_nothing_and_is_never_retried(node, cfg, tmp_path):
    why = f"和预览时不一样了（预览的 confirm 是 {WX_CONFIRM}，现在是 {WX_CONFIRM2}）：现状、对象或要写的内容变了，重新预览"
    rows = [wx_plan_row(i, "STATE_CONFLICT", blocked=why) for i in (WX_ITEM, WX_ITEM2)]
    node.rules([rule(["plan-add"], wx_plan_add(*rows, execute=True, outcome="STATE_CONFLICT", sent=False,
                                               confirm=WX_CONFIRM2), execute=True, exit=2)])
    out = execute(cfg, COMMISSION, COMMISSION_RUN, tmp_path)
    assert out["outcome"] == "STATE_CONFLICT"
    assert platforms.WX_CHANGED in out["problems"] and "重新预览" in platforms.WX_CHANGED
    assert len(node.calls()) == 1                                     # (no read-back, no second write)
    assert platforms.written_state(out) == "not_done"


@pytest.mark.parametrize("code, tag", [(77, "LOGIN_REQUIRED"), (76, "RISK"), (79, "WRONG_SHOP")])
def test_a_stop_before_the_write_is_failed_and_reads_nothing_back(node, cfg, tmp_path, code, tag):
    node.rules([rule(["plan-add"], None, execute=True, exit=code, stderr=f"[{tag}] 停下了，写请求没发：{WX_SHOP}\n")])
    out = execute(cfg, COMMISSION, COMMISSION_RUN, tmp_path)
    assert out["outcome"] == "FAILED" and len(node.calls()) == 1
    assert WX_SHOP not in shown(out)


def test_an_unconfirmed_commission_is_read_back_never_run_again(node, cfg, tmp_path, waits):
    rows = [wx_plan_row(i, "ACCEPTED_UNVERIFIED", observed=False, detail="计划列表里没有对他生效的定向计划")
            for i in (WX_ITEM, WX_ITEM2)]
    other = wx_plan_entry("1000000000000009", appids=(WX_CREATOR2,), rate=25)        # another creator's plan
    node.rules([rule(["plan-add"], wx_plan_add(*rows, execute=True, outcome="ACCEPTED_UNVERIFIED"), execute=True, exit=1),
                rule(["plan-list", f"--spu={WX_ITEM}"], wx_plan_list(WX_ITEM, wx_plan_entry(), other)),
                rule(["plan-list", f"--spu={WX_ITEM2}"], wx_plan_list(WX_ITEM2, wx_plan_entry("1000000000000002")))])
    out = execute(cfg, COMMISSION, COMMISSION_RUN, tmp_path)
    assert out["outcome"] == "VERIFIED_SUCCESS", out
    assert waits == [platforms.WX_PLAN_GAP_SEC]
    assert [a[2] for a in argvs(node, "plan-list")] == [f"--spu={WX_ITEM}", f"--spu={WX_ITEM2}"]
    assert all(f"--expect-shop={WX_SHOP}" in a and "--execute" not in a for a in argvs(node, "plan-list"))
    text = shown(out)
    assert WX_CREATOR2 not in text and "带货者1" not in text           # (only her plans are kept of the answers)
    assert "算建好了" in text and len(argvs(node, "--execute")) == 1


def test_a_commission_read_back_without_her_plan_says_never_again(node, cfg, tmp_path, waits):
    rows = [wx_plan_row(i, "ACCEPTED_UNVERIFIED", observed=False) for i in (WX_ITEM, WX_ITEM2)]
    node.rules([rule(["plan-add"], wx_plan_add(*rows, execute=True, outcome="ACCEPTED_UNVERIFIED"), execute=True, exit=1),
                rule(["plan-list", f"--spu={WX_ITEM}"], wx_plan_list(WX_ITEM, wx_plan_entry())),
                rule(["plan-list", f"--spu={WX_ITEM2}"], wx_plan_list(WX_ITEM2, wx_plan_entry(rate=20)))])
    out = execute(cfg, COMMISSION, COMMISSION_RUN, tmp_path)
    assert out["outcome"] == "ACCEPTED_UNVERIFIED"
    assert any("不要再建" in p and WX_ITEM2 in p for p in out["problems"])
    assert platforms.written_state(out) == "uncertain"


def test_a_write_killed_at_the_timeout_is_indeterminate_read_back_and_never_resent(node, cfg, tmp_path, waits):
    """Windows: a worker's timeout kills the CLI without SIGTERM; whatever ended it, it may have sent."""
    cfg = {**cfg, "execute_timeout_sec": 1.0}
    node.rules([rule(["plan-add"], wx_plan_add(wx_plan_row(WX_ITEM, "VERIFIED_SUCCESS"), execute=True), execute=True,
                     sleep=30),
                rule(["plan-list"], wx_plan_list(WX_ITEM))])
    out = execute(cfg, {**COMMISSION, "extra_item_ids": []}, COMMISSION_RUN, tmp_path)
    assert out["outcome"] == "INDETERMINATE", out
    assert out["steps"][0]["outcome"] == "INDETERMINATE" and "命令超时" in out["steps"][0]["problems"][0]
    assert len(argvs(node, "plan-add", "--execute")) == 1 and len(argvs(node, "plan-list")) == 1
    assert any("不要再建" in p for p in out["problems"])
    assert execute(cfg, COMMISSION, COMMISSION_RUN, tmp_path)["outcome"] == "ALREADY_RUN"


def test_a_price_under_review_is_read_until_it_is_live(node, cfg, tmp_path, waits):
    review = {"spu": WX_ITEM, "promoterId": WX_CREATOR, "status": 11, "statusName": "审核中"}
    node.rules([rule(["ex-add"], wx_ex_add(wx_ex_row(WX_ITEM, "ACCEPTED_UNVERIFIED", observed=review), execute=True),
                     execute=True, exit=1),
                rule(["ex-list"], wx_ex_list(wx_listed(WX_ITEM, 11), wx_listed(WX_ITEM, 3, appid=WX_CREATOR2)), max=1),
                rule(["ex-list"], wx_ex_list(wx_listed(WX_ITEM, 3), wx_listed(WX_ITEM, 3, appid=WX_CREATOR2)))])
    beats = []
    out = execute(cfg, PRICE, PRICE_RUN, tmp_path, beats=beats)
    assert out["outcome"] == "VERIFIED_SUCCESS", out
    (argv,) = argvs(node, "ex-add", "--execute")
    assert argv == ["bin/wx.mjs", "ex-add", f"--spu={WX_ITEM}", f"--appid={WX_CREATOR}", "--sku-price=2000000000000001=359",
                    "--days=180",
                    f"--expect-shop={WX_SHOP}", "--execute", f"--confirm={WX_CONFIRM}"]
    assert len(argvs(node, "ex-list")) == 2 and all("--execute" not in a for a in argvs(node, "ex-list"))
    # the first read at 60 s, the second at 120 s after the write; the job told it is alive every 20 s meanwhile
    assert sum(waits[:3]) == pytest.approx(60, abs=1) and sum(waits) == pytest.approx(180, abs=2)
    assert max(waits) <= 20 and len(beats) >= len(waits)
    check = next(s for s in out["steps"] if s["name"] == "ex_check")
    assert WX_CREATOR2 not in check["raw"] and "示例带货者" not in check["raw"]     # (only her rows, no names)
    assert "生效中" in shown(out["steps"][0]["facts"]) and WX_SHOP not in shown(out)


def test_a_price_still_under_review_stays_unverified_and_is_never_resent(node, cfg, tmp_path, waits):
    node.rules([rule(["ex-add"], wx_ex_add(wx_ex_row(WX_ITEM, "ACCEPTED_UNVERIFIED"), execute=True), execute=True, exit=1),
                rule(["ex-list"], wx_ex_list(wx_listed(WX_ITEM, 11)))])
    out = execute(cfg, PRICE, PRICE_RUN, tmp_path)
    assert out["outcome"] == "ACCEPTED_UNVERIFIED" and "wx_links" not in out["created"]
    assert len(argvs(node, "ex-list")) == len(platforms.WX_RECHECK_SEC) == 3
    assert len(argvs(node, "ex-add")) == 1
    assert any("还在审核中" in p and "不要再建" in p for p in out["problems"])
    assert platforms.written_state(out) == "uncertain"


def test_a_price_the_platform_rejects_is_failed_with_its_reason(node, cfg, tmp_path, waits):
    node.rules([rule(["ex-add"], wx_ex_add(wx_ex_row(WX_ITEM, "ACCEPTED_UNVERIFIED"), execute=True), execute=True, exit=1),
                rule(["ex-list"], wx_ex_list(wx_listed(WX_ITEM, 13, reason="价格低于活动价")))])
    out = execute(cfg, PRICE, PRICE_RUN, tmp_path)
    assert out["outcome"] == "FAILED" and len(argvs(node, "ex-list")) == 1
    assert any("审核不通过：价格低于活动价" in p for p in out["problems"])


def test_a_row_of_another_window_or_price_is_not_hers(node, cfg, tmp_path, waits):
    node.rules([rule(["ex-add"], wx_ex_add(wx_ex_row(WX_ITEM, "ACCEPTED_UNVERIFIED"), execute=True), execute=True, exit=1),
                rule(["ex-list"], wx_ex_list(wx_listed(WX_ITEM, 3, begin=WX_BEGIN - 86400),
                                             wx_listed(WX_ITEM, 3, fen=30000)))])
    assert execute(cfg, PRICE, PRICE_RUN, tmp_path)["outcome"] == "ACCEPTED_UNVERIFIED"


def test_a_price_write_killed_is_looked_for_by_its_prices(node, cfg, tmp_path, waits, monkeypatch):
    monkeypatch.setattr(platforms, "_wx_clock", lambda: float(WX_BEGIN))      # (the write starts at WX_BEGIN's minute)
    cfg = {**cfg, "execute_timeout_sec": 1.0}
    node.rules([rule(["ex-add"], wx_ex_add(wx_ex_row(WX_ITEM), execute=True), execute=True, sleep=30),
                rule(["ex-list"], wx_ex_list(wx_listed(WX_ITEM, 2, begin=WX_BEGIN - 9 * 86400),
                                             wx_listed(WX_ITEM, 3, begin=WX_BEGIN + 5)))])
    out = execute(cfg, PRICE, PRICE_RUN, tmp_path)
    assert out["outcome"] == "VERIFIED_SUCCESS" and len(argvs(node, "ex-add")) == 1, out


@pytest.mark.parametrize("listed", [
    [wx_listed(WX_ITEM, 13, begin=WX_BEGIN + 5, reason="价格低于活动价")],    # (审核不通过: never taken for this write)
    [wx_listed(WX_ITEM, 3, begin=WX_BEGIN - 120)],                          # (live, but began before this write)
    [wx_listed(WX_ITEM, 11, begin=WX_BEGIN - 86400), wx_listed(WX_ITEM, 13, begin=WX_BEGIN + 5)],
    [{**wx_listed(WX_ITEM, 3), "window": {"days": 180}}],                    # (no begin: cannot be told)
], ids=["rejected-after", "live-before", "both", "no-begin"])
def test_a_killed_price_write_never_takes_an_earlier_or_rejected_row(node, cfg, tmp_path, waits, monkeypatch, listed):
    """A write killed before it printed (no JSON: its window's begin unknown): only a row of her that began at or after
    the minute the write started, and is open (未生效 / 生效中 / 审核中 / 审核通过), can be it; an earlier write's row at the
    same prices, or one 审核不通过, is never taken (FAILED would let it be approved and written again)."""
    monkeypatch.setattr(platforms, "_wx_clock", lambda: float(WX_BEGIN))
    cfg = {**cfg, "execute_timeout_sec": 1.0}
    node.rules([rule(["ex-add"], wx_ex_add(wx_ex_row(WX_ITEM), execute=True), execute=True, sleep=30),
                rule(["ex-list"], wx_ex_list(*listed))])
    out = execute(cfg, PRICE, PRICE_RUN, tmp_path)
    assert out["outcome"] == "INDETERMINATE", out
    assert len(argvs(node, "ex-add")) == 1 and len(argvs(node, "ex-list")) == len(platforms.WX_RECHECK_SEC)
    assert any("不要再建" in p for p in out["problems"]) and platforms.written_state(out) == "uncertain"


def test_after_a_price_that_did_not_go_the_rest_are_not_sent(node, cfg, tmp_path, waits):
    why = "和预览时不一样了（售价变了）：重新预览"
    node.rules([rule(["ex-add", f"--spu={WX_ITEM}"], wx_ex_add(wx_ex_row(WX_ITEM, "STATE_CONFLICT", blocked=why),
                                                               execute=True, outcome="STATE_CONFLICT", sent=False),
                     execute=True, exit=2)])
    out = execute(cfg, PRICE2, PRICE2_RUN, tmp_path)
    assert out["outcome"] == "STATE_CONFLICT" and argvs(node, f"--spu={WX_ITEM2}") == []
    assert any(WX_ITEM2 in p and "没有执行" in p for p in out["problems"]) and platforms.WX_CHANGED in out["problems"]


def test_two_prices_both_reviewed_then_live(node, cfg, tmp_path, waits):
    node.rules([rule(["ex-add", f"--spu={WX_ITEM}"], wx_ex_add(wx_ex_row(WX_ITEM, "ACCEPTED_UNVERIFIED"), execute=True),
                     execute=True, exit=1),
                rule(["ex-add", f"--spu={WX_ITEM2}"], wx_ex_add(row2("ACCEPTED_UNVERIFIED", begin=WX_BEGIN + 9),
                                                                execute=True, confirm=WX_CONFIRM2), execute=True, exit=1),
                rule(["ex-list"], wx_ex_list(wx_listed(WX_ITEM, 3), wx_listed(WX_ITEM2, 3, begin=WX_BEGIN + 9, sku=WX_SKU2,
                                                                              fen=26900)))])
    out = execute(cfg, PRICE2, PRICE2_RUN, tmp_path)
    assert out["outcome"] == "VERIFIED_SUCCESS", out
    assert [a[4] for a in argvs(node, "ex-add")] == ["--sku-price=2000000000000001=359", f"--sku-price={WX_SKU2}=269"]
    assert out["created"]["wx_links"] == f"weixinstore/{WX_ITEM}\nweixinstore/{WX_ITEM2}"
    assert [a[-1] for a in argvs(node, "ex-add")] == [f"--confirm={WX_CONFIRM}", f"--confirm={WX_CONFIRM2}"]
    assert len(argvs(node, "ex-list")) == 1


def test_a_price_that_moved_since_the_preview_writes_nothing(node, cfg, tmp_path, monkeypatch):
    """The 大促 ended between the preview and the 执行 (or the catalogue was synced again): the approved 专属价 is no longer
    her 抖音 到手价: nothing is run, she is to be previewed again."""
    priced = platforms.config(node.settings(wx=str(node.wx), wx_expect_shop=WX_SHOP, wx_price=WX_PRICE))
    run = {"steps": ["ex_add"], "items": [{"item_id": WX_ITEM, "confirm": WX_CONFIRM,
                                           "skus": [{"sku_id": "2000000000000001", "fen": 33000}]}]}
    monkeypatch.setattr(platforms, "_wx_clock", lambda: 4102444800.0 + 86400)       # (2100-01-02: both periods over)
    out = execute(priced, PRICE, run, tmp_path)
    assert out["outcome"] == "NOT_RUN" and node.calls() == []
    assert "重新预览" in out["problems"][0] and WX_ITEM in out["problems"][0]
    cat = wx_catalog()
    cat["platforms"]["dy"]["items"][-2]["skus"][0]["price"] = "389.00"            # (re-synced: 389 → 350, not 359)
    out = platforms.execute(PRICE, cfg, plan=PRICE_RUN, key="c" * 32, ledger=tmp_path / "ledger", catalog=cat)
    assert out["outcome"] == "NOT_RUN" and node.calls() == []


def test_a_wx_expect_shop_taken_away_after_the_preview_runs_nothing(node, tmp_path):
    cfg = platforms.config(node.settings(wx=str(node.wx)))
    out = execute(cfg, PRICE, PRICE_RUN, tmp_path)
    assert out["outcome"] == "NOT_RUN" and node.calls() == [] and not (tmp_path / "ledger" / f"{KEY}.json").exists()


def test_a_reserved_style_is_never_given_by_wechat(node, tmp_path):
    cfg = platforms.config(node.settings(wx=str(node.wx), wx_expect_shop=WX_SHOP, reserved=[
        {"codes": ["A7000000001A"], "only": [WX_CREATOR2], "note": "留给另一位"}]))
    block = preview(cfg, COMMISSION)
    assert block["verdict"] == "blocked" and node.calls() == []
    assert any(f"商品 {WX_ITEM}（A7000000001A）" in p for p in block["problems"])
    out = execute(cfg, COMMISSION, COMMISSION_RUN, tmp_path)
    assert out["outcome"] == "NOT_RUN" and node.calls() == []
    # the creator it is kept for: as anybody else
    mine = platforms.config(node.settings(wx=str(node.wx), wx_expect_shop=WX_SHOP, reserved=[
        {"codes": ["A7000000001A"], "only": [WX_CREATOR], "note": "留给她"}]))
    node.rules([rule(["plan-add"], wx_plan_add(wx_plan_row(WX_ITEM), wx_plan_row(WX_ITEM2)), execute=False)])
    assert preview(mine, COMMISSION)["verdict"] == "ready"


# ── review of af6e1ea (2026-12-09) ───────────────────────────────────────────

class HeldLock:
    """The worker's held CliLock as an execution gets it (``context[platforms.CLI_HOLD]``): let go and taken again."""

    def __init__(self, fail=None):
        self.held, self.log, self.fail = True, [], fail

    def release(self):
        self.held = False
        self.log.append("release")

    def reacquire(self):
        if self.fail is not None:
            self.log.append("not taken")
            raise self.fail
        self.held = True
        self.log.append("taken")


def execute_held(cfg, raw, plan, tmp_path, lock):
    return platforms.execute(raw, cfg, plan=plan, key=KEY, ledger=tmp_path / "ledger", catalog=wx_catalog(),
                             context={"packet_id": 3, platforms.CLI_HOLD: lock})


def watch_lock(monkeypatch, lock):
    """Whether ``lock`` is held at each wait before a read-back and at each command."""
    seen = {"waits": [], "commands": []}
    monkeypatch.setattr(platforms, "_wx_sleep", lambda sec: seen["waits"].append(lock.held))
    real = platforms.run_cli

    def run_cli(argv, *a, **kw):
        seen["commands"].append((argv[2], lock.held))
        return real(argv, *a, **kw)
    monkeypatch.setattr(platforms, "run_cli", run_cli)
    return seen


def test_a_price_read_back_waits_with_the_cli_lock_let_go(node, cfg, tmp_path, monkeypatch):
    """Review 1: the 60 / 120 / 180 s before a read sleep with the worker's platform CLI lock let go (a draft's preview,
    the invite day run meanwhile); it is taken again for each `ex-list`; the write is never sent again."""
    lock = HeldLock()
    seen = watch_lock(monkeypatch, lock)
    node.rules([rule(["ex-add"], wx_ex_add(wx_ex_row(WX_ITEM, "ACCEPTED_UNVERIFIED"), execute=True), execute=True, exit=1),
                rule(["ex-list"], wx_ex_list(wx_listed(WX_ITEM, 11)), max=1),
                rule(["ex-list"], wx_ex_list(wx_listed(WX_ITEM, 3)))])
    out = execute_held(cfg, PRICE, PRICE_RUN, tmp_path, lock)
    assert out["outcome"] == "VERIFIED_SUCCESS", out
    assert seen["commands"] == [("ex-add", True), ("ex-list", True), ("ex-list", True)]
    assert seen["waits"] and not any(seen["waits"])                     # (let go at every wait)
    assert lock.log == ["release", "taken", "release", "taken"] and lock.held
    assert len(argvs(node, "ex-add")) == 1
    ledger = (tmp_path / "ledger" / f"{KEY}.json").read_text(encoding="utf-8")
    assert platforms.CLI_HOLD not in ledger


def test_a_commission_read_back_waits_with_the_cli_lock_let_go(node, cfg, tmp_path, monkeypatch):
    lock = HeldLock()
    seen = watch_lock(monkeypatch, lock)
    rows = [wx_plan_row(i, "ACCEPTED_UNVERIFIED", observed=False) for i in (WX_ITEM, WX_ITEM2)]
    node.rules([rule(["plan-add"], wx_plan_add(*rows, execute=True, outcome="ACCEPTED_UNVERIFIED"), execute=True, exit=1),
                rule(["plan-list", f"--spu={WX_ITEM}"], wx_plan_list(WX_ITEM, wx_plan_entry())),
                rule(["plan-list", f"--spu={WX_ITEM2}"], wx_plan_list(WX_ITEM2, wx_plan_entry("1000000000000002")))])
    out = execute_held(cfg, COMMISSION, COMMISSION_RUN, tmp_path, lock)
    assert out["outcome"] == "VERIFIED_SUCCESS", out
    assert seen["commands"] == [("plan-add", True), ("plan-list", True), ("plan-list", True)]
    assert seen["waits"] == [False] and lock.log == ["release", "taken"]


@pytest.mark.parametrize("fail, said", [(TimeoutError("等了 600 秒"), "平台命令的锁一直被别的任务占着"),
                                        (platforms.Cancelled("取消了"), "任务被取消了")], ids=["timeout", "cancelled"])
def test_a_lock_not_had_again_reads_nothing_more_and_never_writes_again(node, cfg, tmp_path, monkeypatch, fail, said):
    lock = HeldLock(fail=fail)
    seen = watch_lock(monkeypatch, lock)
    node.rules([rule(["ex-add"], wx_ex_add(wx_ex_row(WX_ITEM, "ACCEPTED_UNVERIFIED"), execute=True), execute=True, exit=1),
                rule(["ex-list"], wx_ex_list(wx_listed(WX_ITEM, 3)))])
    out = execute_held(cfg, PRICE, PRICE_RUN, tmp_path, lock)
    assert out["outcome"] == "ACCEPTED_UNVERIFIED" and "wx_links" not in out["created"]
    assert seen["commands"] == [("ex-add", True)] and argvs(node, "ex-list") == []
    assert f"读回之前{said}，没有再读回" in out["problems"]
    assert any("不要再建" in p for p in out["problems"]) and platforms.written_state(out) == "uncertain"
    assert "平台没有动" not in shown(out["problems"])                  # (it was written: never said it was not)
    # the commission alike: no plan-list
    node.rules([rule(["plan-add"], wx_plan_add(wx_plan_row(WX_ITEM, "ACCEPTED_UNVERIFIED", observed=False),
                                               execute=True, outcome="ACCEPTED_UNVERIFIED"), execute=True, exit=1),
                rule(["plan-list"], wx_plan_list(WX_ITEM, wx_plan_entry()))])
    out = execute_held(cfg, {**COMMISSION, "extra_item_ids": []}, COMMISSION_RUN, tmp_path / "2", HeldLock(fail=fail))
    assert out["outcome"] == "ACCEPTED_UNVERIFIED" and argvs(node, "plan-list") == []
    assert f"读回之前{said}，没有读回" in out["problems"] and any("不要再建" in p for p in out["problems"])


def test_the_cli_lock_is_let_go_and_taken_again(tmp_path):
    path = tmp_path / "platform" / "cli.lock"

    def free() -> bool:
        try:
            with platforms.CliLock(path, wait=0.1, every=0.02):
                return True
        except TimeoutError:
            return False
    with platforms.CliLock(path, wait=1, every=0.02) as lock:
        assert not free()
        lock.release()
        lock.release()                                                   # (twice: nothing more)
        assert free()                                                    # (another job runs meanwhile)
        with platforms.CliLock(path, wait=1, every=0.02):
            lock.wait = 0.1
            with pytest.raises(TimeoutError):                            # (taken by another: waited for, not had)
                lock.reacquire()
            assert lock.handle is None
        lock.reacquire()
        lock.reacquire()                                                 # (held: nothing more)
        assert not free()
    assert free()                                                        # (let go at the end)
    cancelled = platforms.CliLock(path, wait=5, heartbeat=lambda: True, every=0.02)
    with cancelled:
        cancelled.release()
        with platforms.CliLock(path, wait=1):
            with pytest.raises(platforms.Cancelled):
                cancelled.reacquire()
    assert free()


@pytest.mark.parametrize("answer", [
    dict(stdout={**wx_plan_add(wx_plan_row(WX_ITEM, "ACCEPTED_UNVERIFIED", observed=False), execute=True,
                               outcome="ACCEPTED_UNVERIFIED"),
                 "stop": {"kind": "wall", "code": "RISK_CONTROL", "message": "平台要验证"}}, exit=76),
    dict(stdout={**wx_plan_add(wx_plan_row(WX_ITEM, "ACCEPTED_UNVERIFIED", observed=False), execute=True,
                               outcome="ACCEPTED_UNVERIFIED"), "stop": {"kind": "wall", "message": "限流"}}, exit=1),
    dict(stdout=None, exit=76, stderr="[RISK] a write request may have reached the platform\n"),
], ids=["76-json", "stop-wall", "76-may-have-sent"])
def test_a_commission_stopped_at_the_wall_is_never_read_back(node, cfg, tmp_path, waits, answer):
    """Review 3: weixinshop's contract after a wall (exit 76, stop.kind wall) is stop, no retry: no plan-list."""
    node.rules([rule(["plan-add"], answer["stdout"], execute=True, exit=answer["exit"], stderr=answer.get("stderr", "")),
                rule(["plan-list"], wx_plan_list(WX_ITEM, wx_plan_entry()))])
    out = execute(cfg, {**COMMISSION, "extra_item_ids": []}, COMMISSION_RUN, tmp_path)
    assert out["outcome"] in ("ACCEPTED_UNVERIFIED", "INDETERMINATE"), out
    assert argvs(node, "plan-list") == [] and waits == [] and len(node.calls()) == 1
    assert any("风控" in p and "不要再建" in p for p in out["problems"]), out["problems"]
    assert platforms.written_state(out) == "uncertain"


def test_a_price_stopped_at_the_wall_reads_nothing_and_writes_no_more(node, cfg, tmp_path, waits):
    wall = {"kind": "wall", "code": "RISK_CONTROL", "message": "平台要验证"}
    node.rules([rule(["ex-add", f"--spu={WX_ITEM}"], wx_ex_add(wx_ex_row(WX_ITEM, "ACCEPTED_UNVERIFIED"), execute=True),
                     execute=True, exit=1),
                rule(["ex-add", f"--spu={WX_ITEM2}"],
                     {**wx_ex_add(row2("ACCEPTED_UNVERIFIED"), execute=True, confirm=WX_CONFIRM2), "stop": wall},
                     execute=True, exit=76),
                rule(["ex-list"], wx_ex_list(wx_listed(WX_ITEM, 3)))])
    out = execute(cfg, PRICE2, PRICE2_RUN, tmp_path)
    assert argvs(node, "ex-list") == [] and waits == [] and len(argvs(node, "ex-add")) == 2
    assert out["outcome"] == "ACCEPTED_UNVERIFIED" and "wx_links" not in out["created"]
    said = next(p for p in out["problems"] if "风控" in p)
    assert WX_ITEM in said and WX_ITEM2 in said and "不要再建" in said
    # a wall on the first: the second is never sent
    before = len(node.calls())
    node.rules([rule(["ex-add", f"--spu={WX_ITEM}"],
                     {**wx_ex_add(wx_ex_row(WX_ITEM, "VERIFIED_SUCCESS"), execute=True, outcome="VERIFIED_SUCCESS"),
                      "stop": wall}, execute=True, exit=76)])
    out = execute(cfg, PRICE2, PRICE2_RUN, tmp_path / "2")
    assert [c["argv"][1:3] for c in node.calls()[before:]] == [["ex-add", f"--spu={WX_ITEM}"]]
    assert any("没有执行" in p and WX_ITEM2 in p for p in out["problems"])


@pytest.mark.parametrize("change", [
    {"boost": 10},                                                       # (a 投流 boost on it)
    {"pending": {"kind": "end", "change": "结束", "effectiveAt": "2026-12-10 00:00:00"}},   # (about to end)
    {"talentTotal": 2, "talents": [{"appid": WX_CREATOR, "name": "带货者0"}]},             # (another on it, not listed)
    {"talents": [{"appid": WX_CREATOR, "name": "带货者0", "pendingChange": True}]},       # (she is being taken off)
    {"talentTotal": None},
], ids=["boost", "pending", "two", "hers-pending", "no-total"])
def test_a_plan_read_back_is_hers_alone_without_boost_or_pending_change(node, cfg, tmp_path, waits, change):
    """Review 4: as plan-add's own read-back: her rate, long-term, no boost, nothing pending, she alone on it."""
    node.rules([rule(["plan-add"], wx_plan_add(wx_plan_row(WX_ITEM, "ACCEPTED_UNVERIFIED", observed=False),
                                               execute=True, outcome="ACCEPTED_UNVERIFIED"), execute=True, exit=1),
                rule(["plan-list"], wx_plan_list(WX_ITEM, {**wx_plan_entry(), **change}))])
    out = execute(cfg, {**COMMISSION, "extra_item_ids": []}, COMMISSION_RUN, tmp_path)
    assert out["outcome"] == "ACCEPTED_UNVERIFIED", out
    assert any("还没看到" in p and "不要再建" in p for p in out["problems"])
    check = next(s for s in out["steps"] if s["name"] == "plan_check")
    assert "只给她" in shown(check["facts"]) and WX_CREATOR2 not in check["raw"]


def test_the_shops_own_appid_is_kept_out_of_the_whole_preview(node, cfg, tmp_path):
    """Review 5: her 带货 ID is the shop's own AppID: the action itself is not kept in the block (the draft, the console,
    the review notice in WeChat): only what was asked, every AppID hidden; nothing runs, nothing is taken."""
    for raw in ({**COMMISSION, "creator_platform_id": WX_SHOP}, {**PRICE, "creator_platform_id": WX_SHOP.upper()}):
        block = preview(cfg, raw)
        assert block["verdict"] == "unavailable" and block["action"] is None, block
        assert WX_SHOP not in shown(block).lower() and platforms.WX_SHOP_WORD in shown(block["requested"])
        assert block["requested"]["action"] == raw["action"] and platforms.WX_IS_SHOP in block["problems"]
        checked = platforms.check_block(json.loads(shown(block)))
        assert checked["verdict"] == "unavailable" and WX_SHOP not in shown(checked).lower()
        failed = platforms.failed_preview(raw, cfg, "worker 出错了")
        assert failed["action"] is None and WX_SHOP not in shown(failed).lower()
    assert node.calls() == []
    out = execute(cfg, {**COMMISSION, "creator_platform_id": WX_SHOP}, COMMISSION_RUN, tmp_path)
    assert out["outcome"] == "NOT_RUN" and WX_SHOP not in shown(out) and node.calls() == []
    # another creator's id (any other AppID) stays as it is: only the shop's is kept out
    node.rules([rule(["plan-add"], wx_plan_add(wx_plan_row(WX_ITEM), talent=wx_talent(WX_CREATOR2)), execute=False)])
    block = preview(cfg, {**COMMISSION, "creator_platform_id": WX_CREATOR2, "extra_item_ids": []})
    assert block["action"]["creator_platform_id"] == WX_CREATOR2


@pytest.mark.parametrize("pct", [0, "0", 0.0, "0.00"])
def test_a_douyin_campaign_of_0_percent_is_the_layer_off(node, pct):
    """Review 6: 「0 到 100 之间」: 0 is taken (the 立减 off), as not written."""
    cfg = platforms.config(node.settings(wx=str(node.wx), wx_expect_shop=WX_SHOP,
                                         wx_price={**WX_PRICE, "dy_campaign_percent": pct}))
    assert cfg["wx_price"]["problems"] == [] and cfg["wx_price"]["dy_percent"] == ""
    layers = platforms.wx_price_layers(cfg)
    assert layers["dy_percent"] is None and layers["steps"]
    for wrong in (-1, 100, "-0.5", True):
        bad = platforms.config(node.settings(wx=str(node.wx), wx_expect_shop=WX_SHOP,
                                             wx_price={"dy_campaign_percent": wrong}))
        assert any("dy_campaign_percent" in p for p in bad["wx_price"]["problems"]), wrong


def test_the_wx_actions_run_on_the_macs_system_python(node, tmp_path):
    python = "/usr/bin/python3"
    if not os.path.exists(python):
        pytest.skip("no system python3")
    node.rules([rule(["plan-add"], wx_plan_add(wx_plan_row(WX_ITEM)), execute=False)])
    script = tmp_path / "smoke.py"
    # (``!a``: the long lines as ASCII escapes; the Mac's Python 3.9 reads a 1500-byte UTF-8 line as "Non-UTF-8 code")
    script.write_text(
        "import importlib.util, json, sys\n"
        f"spec = importlib.util.spec_from_file_location('p', {str(ROOT / 'src/prm/platforms.py')!a})\n"
        "p = importlib.util.module_from_spec(spec); spec.loader.exec_module(p)\n"
        f"settings = json.loads({shown(node.settings(wx=str(node.wx), wx_expect_shop=WX_SHOP))!a})\n"
        "cfg = p.config(settings)\n"
        f"raw = json.loads({shown({**COMMISSION, 'extra_item_ids': []})!a})\n"
        f"block = p.preview(raw, cfg, catalog=json.loads({shown(wx_catalog())!a}))\n"
        "assert block['verdict'] == 'ready', block\n"
        f"assert {WX_SHOP!r} not in json.dumps(block, ensure_ascii=False)\n"
        "p.check_block(json.loads(json.dumps(block)))\n"
        f"p.check_plan(p.check_action(json.loads({shown(PRICE)!a})), json.loads({shown(PRICE_RUN)!a}))\n"
        # (专属价 = 抖音到手价: the periods' dates as written in config.json, the bands tried one by one)
        f"priced = p.config(json.loads({shown(node.settings(wx=str(node.wx), wx_expect_shop=WX_SHOP, wx_price=WX_PRICE))!a}))\n"
        f"rows, problems = p.wx_parity({WX_ITEM!a}, priced, json.loads({shown(wx_catalog())!a}))\n"
        "assert not problems and [str(r['p']) for r in rows] == ['330'] and str(rows[0]['wx_got']) == '305', rows\n"
        "assert p.wx_price_of({'dy_campaign_until': '2026-12-31T23:59:59Z'})['dy_until'] == 1798761599.0\n"
        "print(block['run']['confirm'], sys.version_info[:2])\n", encoding="utf-8")
    run = subprocess.run([python, "-I", str(script)], capture_output=True, text=True, timeout=60, cwd=tmp_path,
                         env={**os.environ})
    assert run.returncode == 0, run.stderr
    assert run.stdout.startswith(WX_CONFIRM)
