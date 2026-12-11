"""小红书 口令 of named styles (2026-12-03): xhs.direct_plan with ``items_from`` "named" — the styles the draft names
(``styles``: SKU-code prefixes or codes) are each ONE 小红书 product of the catalogue; her buyer and her running plans are
read as the 口令 shape reads them; none → a new plan of them (create, code, coupons), one that holds them all → its code,
one that lacks some → the lacking ones ADDED to it (`direct-plan --action item-add`, read back), then its code.  The
owner: a creator who bought a hat herself asked for a 口令, she had no sample order, and nothing could build it.  Every
write behind the preview and 「执行」.  Against a fake ``node`` (tests/platform_fakes.py); the bot's side as
test_prm_platform_flow's; the admin's 「建链接 <名字> <编码…> 小红书」 as test_prm_link_cmd's.  Every name, number, id,
code and 口令 is invented."""

import json
from pathlib import Path

import pytest

from src.prm import platforms

from platform_fakes import (
    DRY_STDERR, JST_UID, XHS_BUYER, XHS_CODE, XHS_CODE2, XHS_CODE3, XHS_GROUP, XHS_GROUP2, XHS_INVITE, XHS_ITEM,
    XHS_ITEM2, XHS_ITEM3, XHS_NO, XHS_SKU, XHS_SKU2, FakeNode, plan_row_id, rule, xhs_api_answer, xhs_buyers, xhs_catalog,
    xhs_coupon, xhs_coupons,
    xhs_group_row, xhs_group_view, xhs_groups, xhs_item_prices, xhs_plan_made,
)

ROOT = Path(__file__).resolve().parents[1]
KEY = "f" * 32
STYLE1, STYLE2 = "Z9990101001", XHS_CODE2               # a style's prefix (product 1), a whole SKU code (product 2)
ASK = {"action": "xhs.direct_plan", "creator_platform_id": XHS_NO, "items_from": "named", "styles": [STYLE1, STYLE2]}
NAME = "测试买手 2款 定向25%"
MINE = "她的计划 1款"


@pytest.fixture
def node(tmp_path, monkeypatch):
    monkeypatch.setattr(platforms, "COUPON_READBACK_GAP_SEC", 0)
    return FakeNode(tmp_path / "mac", monkeypatch)


@pytest.fixture
def cfg(node):
    return platforms.config(node.settings(jst_expect_uid=JST_UID))


def argvs(node, *needles):
    return [c["argv"] for c in node.calls() if all(n in c["argv"] for n in needles)]


def preview(cfg, raw=ASK, catalog=None, **context):
    return platforms.preview(raw, cfg, catalog=catalog or xhs_catalog(), context={"party_id": 7, **context})


def texts(block) -> str:
    return " ".join([*block["problems"], *(f["value"] for f in block["facts"]),
                     *(p for s in block["steps"] for p in s["problems"]), *(f["value"] for s in block["steps"]
                                                                            for f in s["facts"])])


def facts(block) -> dict:
    return {f["label"]: f["value"] for f in block["facts"]}


def found(groups=(), group_views=(), dry=None):
    """The read-only answers of a named preview: her buyer, the shop's plans, a plan group's items, the dry run."""
    return [*([rule(["tools/dry-execute.mjs", "direct-plan"], dry, stderr=DRY_STDERR)] if dry is not None else []),
            *group_views,
            rule([f"--find-buyer={XHS_NO}", "--raw"], xhs_buyers((XHS_BUYER, "测试买手"))),
            rule(["direct-plans", "--all", "--raw"], xhs_groups(*groups))]


def her_plan(items, code=None):
    """Her running plan of ``items`` (the list row and the group view)."""
    row = xhs_group_row(XHS_GROUP, MINE, 2, [XHS_BUYER], list(items))
    view = rule([f"--group-id={XHS_GROUP}"], xhs_group_view(XHS_GROUP, MINE, 2, list(items)))
    return row, view


def item_add(items, outcome="INDETERMINATE"):
    """``direct-plan --action item-add``'s answer (the CLI's real shape: runWriteCommand's header and one row of the
    group, ``targetKind`` direct-plan-items): the dry run's (the write refused) or the execution's."""
    return {"site": "ark", "object": "direct-plan", "action": "item-add", "groupId": XHS_GROUP,
            "reach": "buyer-visible and binding", "executed": True,
            "write": {"id": "direct.plan.items.add", "risk": "buyer-visible", "validatedLive": True},
            "items": [{"targetKind": "direct-plan-items", "targetId": XHS_GROUP, "outcome": outcome, "detail": "",
                       "request": {"method": "POST",
                                   "url": "https://ark.xiaohongshu.com/api/edith/distribution/plans/batch_create_plan",
                                   "body": {"group_id": XHS_GROUP,
                                            "plan_infos": [{"item_id": i, "distributor_rate": "25"} for i in items]}},
                       **({"readBack": {"matched": [f"item:{i}" for i in items] + [f"rate:{i}" for i in items],
                                        "mismatched": [], "unverified": [],
                                        "info": {"taskId": "30000002", "task": {"status": "ALL_SUCCESS", "reads": 2}}}}
                          if outcome == "VERIFIED_SUCCESS" else {})}],
            "summary": {"overall": "VERIFIED" if outcome == "VERIFIED_SUCCESS" else "PREVIEW_ONLY"}, "stopped": None}


# ── the action ────────────────────────────────────────────────────────────

def test_the_shape_names_her_xiaohongshu_number_and_the_styles_and_the_rate_is_the_cap():
    out = platforms.check_action({**ASK, "styles": [STYLE1.lower(), STYLE2]})
    assert out == {"action": "xhs.direct_plan", "creator_platform_id": XHS_NO, "items_from": "named",
                   "styles": [STYLE1, STYLE2], "commission_rate": "25"}
    assert platforms.check_action(out) == out and platforms.check_action(out, limits=platforms.FORM_LIMITS) == out
    assert platforms.check_action(ASK, limits={"max_commission_rate": 20})["commission_rate"] == "20"
    assert platforms.check_action({**ASK, "coupon_discount": "8.5"})["coupon_discount"] == "8.5"
    assert platforms.plan_named(out) and platforms.system_items(out) and not platforms.plan_from_samples(out)
    assert platforms.check_action({**ASK, "styles": STYLE1})["styles"] == [STYLE1]          # (one written as text)
    by_id = platforms.check_action({**ASK, "styles": [XHS_ITEM.lower()]})
    assert by_id["styles"] == [XHS_ITEM.upper()]                                           # (a 24-character hexadecimal item id)


@pytest.mark.parametrize("raw, code", [
    ({**ASK, "styles": []}, "bad_styles"),
    ({**ASK, "styles": ["A7"]}, "bad_styles"),                                  # (shorter than a style's code)
    ({**ASK, "styles": ["测试贝雷帽"]}, "bad_styles"),                           # (a title is never a style)
    ({**ASK, "styles": [STYLE1, STYLE1.lower()]}, "bad_styles"),               # (twice)
    ({**ASK, "styles": [f"A7{n:09d}" for n in range(7)]}, "bad_styles"),       # (more than NAMED_MAX)
    ({**ASK, "styles": [7]}, "bad_styles"),
    ({**ASK, "item_id": XHS_ITEM}, "bad_items"),
    ({**ASK, "creator_platform_id": XHS_BUYER}, "bad_creator"),                 # (a userId: her 小红书号 finds her buyer)
    ({**ASK, "commission_rate": 30}, "over_limit"),
    ({**ASK, "items_from": "samples"}, "bad_styles"),                           # (the 口令 shape names no style)
    ({"action": "xhs.direct_plan", "item_id": XHS_ITEM, "creator_platform_id": XHS_NO, "commission_rate": 25,
      "styles": [STYLE1]}, "bad_styles"),                                       # (nor the one-product shape)
    ({"action": "dy.designated_commission", "item_id": "3000000000000000101", "creator_platform_id": "5100000000000002",
      "commission_rate": 20, "styles": [STYLE1]}, "extra_param"),
], ids=["none", "short", "title", "twice", "seven", "number", "item", "userid", "rate", "samples", "one-item", "dy"])
def test_what_the_shape_refuses(raw, code):
    with pytest.raises(platforms.ActionError) as e:
        platforms.check_action(raw)
    assert e.value.code == code


def test_an_older_worker_or_bot_refuses_the_shape_whole():
    """A bot from before it (no ``styles`` key for xhs.direct_plan): its check refuses the action (the worker gives
    none to such a bot: tests/test_prm_xhs_named_worker.py)."""
    old = {k: v for k, v in platforms.ACTIONS["xhs.direct_plan"].items() if k != "named"}
    saved = platforms.ACTIONS
    try:
        platforms.ACTIONS = {**platforms.ACTIONS, "xhs.direct_plan": old}
        with pytest.raises(platforms.ActionError) as e:
            platforms.check_action(ASK)
    finally:
        platforms.ACTIONS = saved
    assert e.value.code == "extra_param" and "styles" in str(e.value)


def test_the_schema_of_other_jobs_is_as_before_and_a_named_jobs_has_the_shape():
    props = platforms.ACTION_SCHEMA["properties"]
    assert "styles" not in props and props["items_from"]["enum"] == ["samples"]
    named = platforms.NAMED_ACTION_SCHEMA["properties"]
    assert named["items_from"]["enum"] == ["samples", "named"] and named["styles"]["type"] == "array"
    assert {k: v for k, v in named.items() if k not in ("items_from", "styles")} == \
        {k: v for k, v in props.items() if k != "items_from"}


def test_the_reply_says_the_code_as_the_samples_shapes_does():
    action = platforms.check_action(ASK)
    assert platforms.reply_problems("老师，口令是 {口令}，{款数} 款都加进去了～", action) == []
    assert "{口令}" in " ".join(platforms.reply_problems("老师，{款数} 款都加进去了～", action))
    assert platforms.reply_problems("", action)                                  # (never a quiet one)
    assert list(platforms.reply_fields(action)) == ["{计划名}", "{计划ID}", "{口令}", "{款数}", "{直播价}"]
    text, missing = platforms.fill_reply("口令是 {口令}，{款数} 款", action, {"invite_code": XHS_INVITE, "item_count": "2"})
    assert text == f"口令是 {XHS_INVITE}，2 款" and missing == []


def test_the_card_says_the_styles_and_what_the_shape_does():
    action = platforms.check_action(ASK)
    shown = {p["label"]: p["value"] for p in platforms.describe(action)}
    assert shown["点名的款（编码）"] == f"{STYLE1}、{STYLE2}"
    assert shown["商品"].startswith("点名的款：按编码在商品目录里找小红书的商品")
    assert platforms.effect_of(action) == platforms.NAMED_EFFECT and "加进去" in platforms.NAMED_EFFECT
    assert platforms.effect_of(platforms.check_action({**ASK, "items_from": "samples", "styles": None})) == \
        platforms.ACTIONS["xhs.direct_plan"]["effect"]


# ── each style one 小红书 product ─────────────────────────────────────────

def test_each_style_is_one_xiaohongshu_product_by_its_codes_never_by_a_title():
    products, problems = platforms.named_products([STYLE1, STYLE2], xhs_catalog())
    assert problems == [] and [p["item_id"] for p in products] == [XHS_ITEM, XHS_ITEM2]
    assert products[0]["styles"] == [STYLE1] and products[0]["codes"] == [
        {"code": XHS_CODE, "colour": "咖啡色", "order": "", "sku_name": "咖啡色", "sku_id": XHS_SKU}]
    two, _ = platforms.named_products([XHS_CODE, STYLE1], xhs_catalog())        # (two styles of one product: one)
    assert len(two) == 1 and two[0]["styles"] == [XHS_CODE, STYLE1]
    cat = xhs_catalog()
    cat["platforms"]["dy"]["items"][1]["skus"][0]["code"] = "Z9990299001A-F"   # (an 抖店 product's code)
    cases = {"Z99901010": "对上小红书的 3 个商品", "Z9990299001": "只对上抖音的商品，小红书的商品目录里没有它",
             "Z9990999999": "在商品目录里找不到"}
    for style, words in cases.items():
        products, problems = platforms.named_products([style], cat)
        assert products == [] and words in problems[0], (style, problems)
    assert "测试羊毛贝雷帽 复古款（ID 尾号 c0d1）" in platforms.named_products(["Z99901010"], cat)[1][0]


# ── the preview (read only) ───────────────────────────────────────────────

def test_without_a_plan_of_hers_a_new_plan_of_the_styles(node, cfg):
    node.rules(found(groups=[xhs_group_row(XHS_GROUP2, "别的达人 1款 定向25%", 2, ["5e9a8b7c6d5e4f3a2b1c0aaa"], [XHS_ITEM])],
                     dry=xhs_plan_made(NAME, [XHS_ITEM, XHS_ITEM2], "INDETERMINATE")))
    block = preview(cfg)
    assert block["verdict"] == "ready", block
    assert block["run"] == {"steps": ["create", "code"], "buyer_id": XHS_BUYER, "name": NAME,
                            "items": [{"item_id": XHS_ITEM, "rate": "25"}, {"item_id": XHS_ITEM2, "rate": "25"}]}
    assert not argvs(node, "samples")                                          # (no sample order of hers is needed)
    (dry,) = argvs(node, "tools/dry-execute.mjs")
    assert "--action=create" in dry and f"--item={XHS_ITEM}:25,{XHS_ITEM2}:25" in dry and f"--name={NAME}" in dry
    assert not any("--execute" in c["argv"] for c in node.calls())
    said = facts(block)
    assert said["口令"] == f"她还没有在跑的定向计划：新建「{NAME}」（长期有效，2 款点名的款，每款 25%），执行成功后读出它的口令填进回复"
    assert said["商品 1"] == f"{STYLE1} → 测试羊毛贝雷帽 复古款（ID 尾号 c0d1，售价 399.00 元）：佣金 25%；放进新计划"
    assert said["商品 2"] == f"{STYLE2} → 测试小众药盒帽 手工蝴蝶结（ID 尾号 c0e1，售价 359.00 元）：佣金 25%；放进新计划"
    sheet = block["plan_sheet"]
    assert sheet["mode"] == "create" and sheet["named"] is True and [r["item_id"] for r in sheet["rows"]] == [XHS_ITEM, XHS_ITEM2]
    bot = platforms.check_block(block)
    assert bot["run"] == block["run"] and bot["action"]["styles"] == [STYLE1, STYLE2] and "plan_sheet" not in bot
    assert XHS_INVITE not in json.dumps(block, ensure_ascii=False)
    # (review of 8f453df #4: the worker's photo check gets the products as THIS preview found them; the bot never)
    assert block[platforms.NAMED_ITEMS] == {STYLE1: {"item": XHS_ITEM, "skus": [[XHS_SKU, XHS_CODE]]},
                                            STYLE2: {"item": XHS_ITEM2, "skus": [[XHS_SKU2, XHS_CODE2]]}}
    assert platforms.NAMED_ITEMS not in bot


def test_her_plan_with_every_style_is_only_its_code(node, cfg):
    row, view = her_plan([XHS_ITEM, XHS_ITEM2, XHS_ITEM3])
    node.rules(found(groups=[row], group_views=[view]))
    block = preview(cfg)
    assert block["verdict"] == "ready", block
    assert block["run"] == {"steps": ["code"], "group_id": XHS_GROUP, "buyer_id": XHS_BUYER, "name": MINE,
                            "items": [{"item_id": XHS_ITEM, "rate": "25"}, {"item_id": XHS_ITEM2, "rate": "25"}]}
    assert not argvs(node, "tools/dry-execute.mjs")
    assert facts(block)["口令"].startswith(f"她已经有在跑的定向计划「{MINE}」（推广中，3 款，含点名的全部 2 款）：不新建、不加")
    assert facts(block)["商品 1"].endswith("已经在她的计划里") and block["plan_sheet"]["mode"] == "code"


def test_her_plan_lacking_a_style_gets_it_added_then_its_code(node, cfg):
    row, view = her_plan([XHS_ITEM])
    node.rules(found(groups=[row], group_views=[view], dry=item_add([XHS_ITEM2])))
    block = preview(cfg)
    assert block["verdict"] == "ready", block
    assert block["run"] == {"steps": ["add", "code"], "group_id": XHS_GROUP, "buyer_id": XHS_BUYER, "name": MINE,
                            "items": [{"item_id": XHS_ITEM, "rate": "25"}, {"item_id": XHS_ITEM2, "rate": "25"}],
                            "add": [{"item_id": XHS_ITEM2, "rate": "25"}]}
    (dry,) = argvs(node, "tools/dry-execute.mjs")
    assert dry == ["tools/dry-execute.mjs", "direct-plan", "--action=item-add", f"--group-id={XHS_GROUP}",
                   f"--item={XHS_ITEM2}:25"]
    assert not any("--execute" in c["argv"] for c in node.calls())
    said = facts(block)
    assert said["口令"] == (f"她已经有在跑的定向计划「{MINE}」（推广中，1 款），少了点名的 1 款：不新建，执行时先把这 1 款加进这个计划"
                          "（每款 25%，加完读回核验），再读出它的口令填进回复")
    assert said["商品 1"].endswith("已经在她的计划里") and said["商品 2"].endswith("要加进她的计划")
    step = next(s for s in block["steps"] if s["name"] == "plan")
    assert step["label"] == platforms.XHS_STEPS["add_plan"]
    assert {"label": "将写入", "value": f"商品 {XHS_ITEM2} 佣金率 25%"} in step["facts"]
    assert block["plan_sheet"]["mode"] == "add"
    assert platforms.check_block(block)["run"] == block["run"]


def test_the_add_the_page_refuses_stops_the_preview(node, cfg):
    """The read-only full run of item-add does the page's own checks (an item already in the plan, one not selectable
    for her buyers): a STATE_CONFLICT is blocked, nothing is sent."""
    row, view = her_plan([XHS_ITEM])
    refused = item_add([XHS_ITEM2], "STATE_CONFLICT")
    refused["items"][0]["detail"] = f"not selectable: {XHS_ITEM2}: 不可选"
    node.rules([rule(["tools/dry-execute.mjs"], refused, exit=1)] + found(groups=[row], group_views=[view]))
    block = preview(cfg)
    assert block["verdict"] == "blocked" and "不可选" in texts(block) and platforms.check_block(block)["run"] == {}


@pytest.mark.parametrize("change, words", [
    (lambda cat: cat["platforms"]["xhs"]["items"][2]["skus"][0].update(code=XHS_CODE2), "对上小红书的 2 个商品"),
    (lambda cat: cat["platforms"]["xhs"]["items"][1]["skus"][0].update(code="Z9990555555A-F"), "在商品目录里找不到"),
], ids=["two-products", "none"])
def test_a_style_not_exactly_one_xiaohongshu_product_stops_it_before_anything_is_read(node, cfg, change, words):
    cat = xhs_catalog()
    change(cat)
    node.rules(found())
    block = preview(cfg, catalog=cat)
    assert block["verdict"] == "blocked" and words in texts(block) and "这一份不建" in texts(block)
    assert node.calls() == []


def test_her_plans_without_a_code_and_two_buyers_stop_it(node, cfg):
    row, _ = her_plan([XHS_ITEM])
    view = rule([f"--group-id={XHS_GROUP}"], xhs_group_view(XHS_GROUP, MINE, 2, [XHS_ITEM], code=None))
    node.rules(found(groups=[row], group_views=[view]))
    block = preview(cfg)
    assert block["verdict"] == "blocked" and f"她已有的定向计划「{MINE}」没有口令" in texts(block)
    node.rules([rule([f"--find-buyer={XHS_NO}"], xhs_buyers((XHS_BUYER, "测试买手"), ("5e9a8b7c6d5e4f3a2b1c0d9f", "测试买手2")))])
    block = preview(cfg)
    assert block["verdict"] == "blocked" and "不能确定是哪一位" in texts(block)


OTHER_BUYER = "5e9a8b7c6d5e4f3a2b1c0aaa"
OTHER = "她的另一个计划"


def test_a_plan_she_shares_with_other_buyers_gets_nothing_added_and_no_second_plan(node, cfg):
    """Review of 8f453df #1: an item added to a plan that designates other buyers too is theirs as well, at that rate:
    never added there, never a second plan made instead: blocked in plain words, nothing tried (no dry run)."""
    row = xhs_group_row(XHS_GROUP, MINE, 2, [XHS_BUYER, OTHER_BUYER], [XHS_ITEM])
    view = rule([f"--group-id={XHS_GROUP}"], xhs_group_view(XHS_GROUP, MINE, 2, [XHS_ITEM]))
    node.rules(found(groups=[row], group_views=[view], dry=item_add([XHS_ITEM2])))
    block = preview(cfg)
    assert block["verdict"] == "blocked" and platforms.check_block(block)["run"] == {}
    assert ("她的定向计划「她的计划 1款」还指定了别的买手：加款会让别的买手也拿到这款；请运营在千帆里处理"
            == platforms.SHARED_PLAN.format(name=MINE)) and platforms.SHARED_PLAN.format(name=MINE) in texts(block)
    assert not argvs(node, "tools/dry-execute.mjs") and not argvs(node, "--action=create")
    whole = xhs_group_row(XHS_GROUP, MINE, 2, [XHS_BUYER, OTHER_BUYER], [XHS_ITEM, XHS_ITEM2])
    node.rules(found(groups=[whole], group_views=[rule([f"--group-id={XHS_GROUP}"],
                                                       xhs_group_view(XHS_GROUP, MINE, 2, [XHS_ITEM, XHS_ITEM2]))]))
    block = preview(cfg)                                    # (one that holds them all: only its code, nothing written)
    assert block["verdict"] == "ready" and block["run"]["steps"] == ["code"] and block["run"]["group_id"] == XHS_GROUP


def test_a_style_in_another_plan_of_hers_is_never_placed_twice(node, cfg):
    """Review of 8f453df #5: two running plans of hers, the lacking style sits in the other one: not added again (maybe
    at another rate), blocked with why; nothing tried."""
    rows = [xhs_group_row(XHS_GROUP, MINE, 2, [XHS_BUYER], [XHS_ITEM]),
            xhs_group_row(XHS_GROUP2, OTHER, 2, [XHS_BUYER], [XHS_ITEM2])]
    views = [rule([f"--group-id={XHS_GROUP2}"], xhs_group_view(XHS_GROUP2, OTHER, 2, [XHS_ITEM2])),
             rule([f"--group-id={XHS_GROUP}"], xhs_group_view(XHS_GROUP, MINE, 2, [XHS_ITEM]))]
    node.rules(found(groups=rows, group_views=views, dry=item_add([XHS_ITEM2])))
    block = preview(cfg)
    assert block["verdict"] == "blocked" and not argvs(node, "tools/dry-execute.mjs")
    said = texts(block)
    assert "点名的「测试小众药盒帽 手工蝴蝶结」已经在她的另一个定向计划「她的另一个计划」里了：不往「她的计划 1款」里再加一遍" in said, said


def test_the_lacking_style_goes_to_her_own_plan_that_holds_the_most(node, cfg):
    """Several plans of hers alone, none holding them all: the one holding the most of the styles gets the lacking ones
    (a plan she shares, with more of them, is never the one)."""
    rows = [xhs_group_row(XHS_GROUP2, OTHER, 2, [XHS_BUYER], [XHS_ITEM3]),
            xhs_group_row(XHS_GROUP, MINE, 2, [XHS_BUYER], [XHS_ITEM])]
    views = [rule([f"--group-id={XHS_GROUP2}"], xhs_group_view(XHS_GROUP2, OTHER, 2, [XHS_ITEM3])),
             rule([f"--group-id={XHS_GROUP}"], xhs_group_view(XHS_GROUP, MINE, 2, [XHS_ITEM]))]
    node.rules(found(groups=rows, group_views=views, dry=item_add([XHS_ITEM2])))
    block = preview(cfg)
    assert block["verdict"] == "ready", block
    assert block["run"]["group_id"] == XHS_GROUP and block["run"]["add"] == [{"item_id": XHS_ITEM2, "rate": "25"}]
    (dry,) = argvs(node, "tools/dry-execute.mjs")
    assert f"--group-id={XHS_GROUP}" in dry


def test_a_style_kept_for_another_creator_is_blocked_before_her_buyer(node):
    cfg = platforms.config(node.settings(jst_expect_uid=JST_UID, reserved=[{"codes": [STYLE1], "only": ["other_9999"],
                                                                            "note": "测试独享"}]))
    node.rules(found())
    block = preview(cfg)
    assert block["verdict"] == "blocked" and "留给别的达人的独享款（测试独享）" in texts(block)
    assert node.calls() == []
    mine = platforms.config(node.settings(jst_expect_uid=JST_UID, reserved=[{"codes": [STYLE1], "only": [XHS_NO]}]))
    node.rules(found(dry=xhs_plan_made(NAME, [XHS_ITEM, XHS_ITEM2], "INDETERMINATE")))
    assert preview(mine)["verdict"] == "ready"                                 # (she is the one it is kept for)


# ── the coupons (直播价券): as the 口令 shape's ─────────────────────────────

START, END, NOW = 1795536000, 1827072000, 1795536000 + 10 * 3600


def test_an_item_id_disambiguates_a_shared_code_and_keeps_all_skus_for_one_plan_and_its_coupon(node):
    """Two products share a code: the code stops with both remedies named; the 24-character item id selects one product,
    every SKU reaches the worker's photo check, and the preview still makes ONE new plan with its default 9-折 coupon."""
    cat = xhs_catalog()
    cat["platforms"]["xhs"]["items"][1]["skus"][0]["code"] = XHS_CODE       # (invented shared code)
    products, problems = platforms.named_products([XHS_CODE], cat)
    assert products == [] and len(problems) == 1
    assert "写全一点的编码（带颜色的 SKU 编码），或直接填小红书 24 位商品 ID" in problems[0]

    products, problems = platforms.named_products([XHS_ITEM.upper()], cat)
    assert problems == [] and len(products) == 1 and products[0]["item_id"] == XHS_ITEM
    assert [c["code"] for c in products[0]["codes"]] == [XHS_CODE, XHS_CODE3]

    cfg = platforms.config(node.settings(jst_expect_uid=JST_UID, xhs_plan_coupons=True))
    name = "测试买手 1款 定向25%"
    node.rules(found(dry=xhs_plan_made(name, [XHS_ITEM], "INDETERMINATE")) + [
        rule(["item", f"--item-id={XHS_ITEM}", "--raw"], xhs_item_prices((XHS_ITEM, 39900, 39900, True)))])
    block = preview(cfg, raw={**ASK, "styles": [XHS_ITEM.lower()]}, catalog=cat, coupons=True, now=NOW)
    assert block["verdict"] == "ready", block
    run = block["run"]
    assert run["steps"] == ["create", "code", "coupons"] and run["name"] == name
    assert run["items"] == [{"item_id": XHS_ITEM, "rate": "25"}]
    assert run["coupons"]["ratio"] == "9"
    assert run["coupons"]["make"] == [{"item_id": XHS_ITEM, "price": 39900, "discount": 4000,
                                       "name": "测试买手-贝雷帽-9折"}]
    skus = [[c["sku_id"], c["code"]] for c in products[0]["codes"]]
    assert block[platforms.NAMED_ITEMS] == {XHS_ITEM.upper(): {"item": XHS_ITEM, "skus": skus}}
    assert not any("--execute" in c["argv"] for c in node.calls())


def test_the_lacking_style_added_gets_its_coupon_and_her_plans_own_are_left_alone(node):
    cfg = platforms.config(node.settings(jst_expect_uid=JST_UID, xhs_plan_coupons=True))
    row = xhs_group_row(XHS_GROUP, MINE, 2, [XHS_BUYER], [XHS_ITEM])
    view = rule([f"--group-id={XHS_GROUP}"], xhs_group_view(XHS_GROUP, MINE, 2, [XHS_ITEM], coupons={XHS_ITEM: 1}))
    node.rules(found(groups=[row], group_views=[view], dry=item_add([XHS_ITEM2])) + [
        rule(["coupons", "--channel=57", "--name=测试买手"], xhs_coupons()),
        rule(["item", f"--item-id={XHS_ITEM2}", "--raw"], xhs_item_prices((XHS_ITEM2, 35900, 35900, True)))])
    block = preview(cfg, coupons=True, now=NOW)
    assert block["verdict"] == "ready", block
    run = block["run"]
    assert run["steps"] == ["add", "code", "coupons"]
    assert run["coupons"]["make"] == [{"item_id": XHS_ITEM2, "price": 35900, "discount": 3600, "name": "测试买手-药盒帽-9折"}]
    assert run["coupons"]["have"] == [XHS_ITEM] and platforms.check_block(block)["run"] == run


# ── the execution ─────────────────────────────────────────────────────────

ADD_RUN = {"steps": ["add", "code"], "group_id": XHS_GROUP, "buyer_id": XHS_BUYER, "name": MINE,
           "items": [{"item_id": XHS_ITEM, "rate": "25"}, {"item_id": XHS_ITEM2, "rate": "25"}],
           "add": [{"item_id": XHS_ITEM2, "rate": "25"}]}


def execute(cfg, tmp_path, run=ADD_RUN, key=KEY):
    return platforms.execute(ASK, cfg, plan=run, key=key, ledger=tmp_path / "ledger", catalog=xhs_catalog(),
                             context={"packet_id": 3})


def added(before=(XHS_ITEM,), after=(XHS_ITEM, XHS_ITEM2), status=2, buyers=(XHS_BUYER,), outcome="VERIFIED_SUCCESS"):
    """Her plan read before the add (``before``), the add, and the plan read back with its 口令 (``after``)."""
    return [rule(["direct-plan", "--action=item-add"], item_add([XHS_ITEM2], outcome), execute=True),
            rule([f"--group-id={XHS_GROUP}", "--raw"],
                 xhs_group_view(XHS_GROUP, MINE, status, list(after), raw=True, buyers=buyers)),
            rule([f"--group-id={XHS_GROUP}"], xhs_group_view(XHS_GROUP, MINE, status, list(before))),
            rule(["direct-plans", "--all", "--raw"], xhs_groups(xhs_group_row(XHS_GROUP, MINE, status, list(buyers),
                                                                             list(before))))]


def test_approved_the_lacking_style_is_added_once_and_the_code_read_back(node, cfg, tmp_path):
    node.rules(added())
    out = execute(cfg, tmp_path)
    assert out["outcome"] == "VERIFIED_SUCCESS", out
    assert out["created"] == {"group_id": XHS_GROUP, "invite_code": XHS_INVITE, "item_count": "2", "plan_name": MINE}
    (add,) = argvs(node, "--execute")
    assert add == ["bin/xhs.mjs", "direct-plan", "--action=item-add", f"--group-id={XHS_GROUP}",
                   f"--item={XHS_ITEM2}:25", "--execute"]
    calls = [c["argv"] for c in node.calls()]
    assert "--all" in calls[0] and f"--group-id={XHS_GROUP}" in calls[1] and "--execute" in calls[2] \
        and "--raw" in calls[3]                                                 # (read, read, write, read back)
    assert [s["name"] for s in out["steps"]] == ["add_recheck", "plan_items", "add", "code"]
    ledger = (tmp_path / "ledger" / f"{KEY}.json").read_text(encoding="utf-8")
    assert XHS_INVITE not in ledger and platforms.CODE_KEPT in ledger
    assert platforms.check_record(out)["created"]["invite_code"] == XHS_INVITE


@pytest.mark.parametrize("rules, words", [
    (added(before=(XHS_ITEM, XHS_ITEM2)), "要加的 1 款已经在计划里了"),                       # (added by hand since)
    (added(status=3), "现在不在推广中了"),
    (added(buyers=("5e9a8b7c6d5e4f3a2b1c0aaa",)), "现在不在推广中了（或者不再指定她）"),
    ([rule(["direct-plans", "--all", "--raw"], {}, exit=77, stderr="[NOT_LOGGED_IN]\n")], "读不到她现在的定向计划"),
], ids=["there-since", "stopped", "not-hers", "login"])
def test_a_plan_changed_since_the_preview_is_never_written(node, cfg, tmp_path, rules, words):
    node.rules(rules)
    out = execute(cfg, tmp_path)
    assert out["outcome"] == "NOT_RUN" and words in " ".join(out["problems"]), out["problems"]
    assert not argvs(node, "--execute") and not out["steps"][-1].get("execute")


def test_the_execution_never_adds_into_a_plan_shared_since_or_a_style_placed_in_another_plan(node, cfg, tmp_path):
    """Review of 8f453df #1 and #5 at the recheck before the write: her plan now designates another buyer too, or the
    style to add sits in another running plan of hers now: NOT_RUN, nothing written."""
    node.rules(added(buyers=(XHS_BUYER, OTHER_BUYER)))
    out = execute(cfg, tmp_path)
    assert out["outcome"] == "NOT_RUN" and not argvs(node, "--execute")
    assert "没有执行：" + platforms.SHARED_PLAN.format(name=MINE) + "（平台没有动）" in out["problems"]
    rows = xhs_groups(xhs_group_row(XHS_GROUP, MINE, 2, [XHS_BUYER], [XHS_ITEM]),
                      xhs_group_row(XHS_GROUP2, OTHER, 2, [XHS_BUYER], [XHS_ITEM2]))
    node.rules([rule(["direct-plan", "--action=item-add"], item_add([XHS_ITEM2], "VERIFIED_SUCCESS"), execute=True),
                rule([f"--group-id={XHS_GROUP2}"], xhs_group_view(XHS_GROUP2, OTHER, 2, [XHS_ITEM2])),
                rule([f"--group-id={XHS_GROUP}"], xhs_group_view(XHS_GROUP, MINE, 2, [XHS_ITEM])),
                rule(["direct-plans", "--all", "--raw"], rows)])
    out = execute(cfg, tmp_path, key="8" * 32)
    assert out["outcome"] == "NOT_RUN" and not argvs(node, "--execute")
    assert f"没有执行：要加的 1 款现在已经在她的另一个定向计划「{OTHER}」里了，没有再加；点「重新预览」" in out["problems"]


def test_an_add_not_read_back_in_the_plan_is_not_a_success(node, cfg, tmp_path):
    node.rules(added(after=(XHS_ITEM,)))
    out = execute(cfg, tmp_path)
    assert out["outcome"] == "PARTIAL" and "invite_code" not in out["created"] and out["created"]["group_id"] == XHS_GROUP
    assert "计划里少了她的 1 款" in " ".join(p for s in out["steps"] for p in s["problems"])
    node.rules(added(outcome="INDETERMINATE"))
    out = execute(cfg, tmp_path, key="9" * 32)
    assert out["outcome"] == "INDETERMINATE" and not any(s["name"] == "code" for s in out["steps"])


def test_a_new_plan_of_the_styles_is_made_as_the_samples_shapes(node, cfg, tmp_path):
    run = {"steps": ["create", "code"], "buyer_id": XHS_BUYER, "name": NAME,
           "items": [{"item_id": XHS_ITEM, "rate": "25"}, {"item_id": XHS_ITEM2, "rate": "25"}]}
    node.rules([rule([f"--group-id={XHS_GROUP}", "--raw"],
                     xhs_group_view(XHS_GROUP, NAME, 2, [XHS_ITEM, XHS_ITEM2], raw=True)),
                rule(["direct-plans", "--all", "--raw"], xhs_groups()),
                rule(["direct-plan", "--action=create"], xhs_plan_made(NAME, [XHS_ITEM, XHS_ITEM2]), execute=True)])
    out = execute(cfg, tmp_path, run=run)
    assert out["outcome"] == "VERIFIED_SUCCESS" and out["created"]["invite_code"] == XHS_INVITE
    (create,) = argvs(node, "--execute")
    assert f"--item={XHS_ITEM}:25,{XHS_ITEM2}:25" in create and "--action=create" in create


def test_a_style_reserved_since_the_preview_is_not_run(node, tmp_path):
    cfg = platforms.config(node.settings(jst_expect_uid=JST_UID, reserved=[{"codes": [STYLE2]}]))
    node.rules(added())
    out = execute(cfg, tmp_path)
    assert out["outcome"] == "NOT_RUN" and "暂时不放出来的独享款" in " ".join(out["problems"]) and node.calls() == []


def test_an_approval_is_held_to_its_shape():
    action = platforms.check_action(ASK)
    assert platforms.check_plan(action, ADD_RUN) == ADD_RUN
    for bad in ({**ADD_RUN, "add": []},                                                  # (nothing to add)
                {**ADD_RUN, "add": [{"item_id": XHS_ITEM3, "rate": "25"}]},             # (not one of hers)
                {**ADD_RUN, "add": [{"item_id": XHS_ITEM2, "rate": "20"}]},             # (not the action's rate)
                {k: v for k, v in ADD_RUN.items() if k != "group_id"},
                {**ADD_RUN, "steps": ["add"]}):
        with pytest.raises(platforms.ActionError):
            platforms.check_plan(action, bad)
    samples = platforms.check_action({**ASK, "items_from": "samples", "styles": None})
    with pytest.raises(platforms.ActionError) as e:                                      # (only the named shape adds)
        platforms.check_plan(samples, ADD_RUN)
    assert "只有点名的款" in str(e.value)


def test_the_worker_side_runs_on_the_macs_python_3_9(tmp_path):
    """The shape, its products, its approval and the reply on macOS's /usr/bin/python3 (the Mac worker loads
    platforms.py by path)."""
    if not Path("/usr/bin/python3").exists():
        pytest.skip("no /usr/bin/python3")
    cat = tmp_path / "cat.json"
    cat.write_text(json.dumps(xhs_catalog(), ensure_ascii=False), encoding="utf-8")
    script = (
        "import importlib.util, json, sys\n"
        f"spec = importlib.util.spec_from_file_location('p', {str(ROOT / 'src/prm/platforms.py')!a})\n"
        "p = importlib.util.module_from_spec(spec); spec.loader.exec_module(p)\n"
        f"a = p.check_action({ASK!a})\n"
        f"cat = json.load(open({str(cat)!a}, encoding='utf-8'))\n"
        "products, problems = p.named_products(a['styles'], cat)\n"
        f"print(a['items_from'], len(products), len(problems), p.check_plan(a, {ADD_RUN!a})['steps'], "
        "p.fill_reply('{\\u53e3\\u4ee4}', a, {'invite_code': 'Ab12'})[0], p.plan_named(a))\n")
    out = __import__("subprocess").run(["/usr/bin/python3", "-c", script], capture_output=True, text=True, timeout=60)
    assert out.returncode == 0, out.stderr
    assert out.stdout.split() == ["named", "2", "0", "['add',", "'code']", "Ab12", "True"]


# ── the bot (src/prm/service.py) ──────────────────────────────────────────

from test_prm_platform_flow import approve, bot, block, clock, drafted, mac_runs, record, snap  # noqa: E402,F401

REPLY = "老师，口令是 {口令}，{款数} 款都加进去了～"


def named_block(run=ADD_RUN, **extra):
    """The Mac's preview of the named 口令, as the worker hands it back (its facts the platform's own)."""
    out = block(ASK, run=run, facts=[
        {"label": "口令", "value": f"她已经有在跑的定向计划「{MINE}」（推广中，1 款），少了点名的 1 款：不新建，执行时先把这 1 款加进这个计划"
                                  "（每款 25%，加完读回核验），再读出它的口令填进回复"},
        {"label": "商品 1", "value": f"{STYLE1} → 测试羊毛贝雷帽 复古款（ID 尾号 c0d1，售价 399.00 元）：佣金 25%；已经在她的计划里"},
        {"label": "商品 2", "value": f"{STYLE2} → 测试小众药盒帽 手工蝴蝶结（ID 尾号 c0e1，售价 359.00 元）：佣金 25%；要加进她的计划"}])
    out.update(extra)
    return out


def test_the_bot_announces_the_shape_and_fills_the_code_into_the_reply(bot):  # noqa: F811
    assert platforms.PLAN_NAMED_FEATURE == "xhs.direct_plan:4" and platforms.PLAN_NAMED_FEATURE in bot.relay.features
    assert platforms.PLAN_FEATURE in bot.relay.features and platforms.PLAN_COUPON_FEATURE in bot.relay.features
    packet = drafted(bot, preview=named_block(), reply=REPLY)
    assert packet["status"] == "pending" and packet["tool"] == "xhs.direct_plan"
    shown = snap(bot)["pending"][0]["platform"]
    assert [p["name"] for p in shown["placeholders"]] == ["{计划名}", "{计划ID}", "{口令}", "{款数}"]
    assert shown["effect"] == platforms.NAMED_EFFECT and shown["can_execute"]
    params = {p["label"]: p["value"] for p in shown["params"]}
    assert params["点名的款（编码）"] == f"{STYLE1}、{STYLE2}"
    assert any("要加进她的计划" in f["value"] for f in shown["facts"])
    job = approve(bot, packet)
    meta = json.loads(job["meta"]) if isinstance(job["meta"], str) else job["meta"]
    assert meta["run"] == ADD_RUN and meta["action"]["styles"] == [STYLE1, STYLE2]
    mac_runs(bot, job, record(invite_code=XHS_INVITE, item_count="2", group_id=XHS_GROUP, plan_name=MINE))
    done = bot.prm.store.packet(packet["id"])
    assert done["status"] == "approved" and done["final_text"] == f"老师，口令是 {XHS_INVITE}，2 款都加进去了～"


def test_the_wechat_notice_lists_the_styles_their_products_and_what_is_done(clock, tmp_path):  # noqa: F811
    from test_prm import CREATOR, Bot
    b = Bot(clock, tmp_path, prm_wechat_review="on", admin_wxid="wxid_admin01")
    try:
        b.prm.register(CREATOR, "小美", "测试达人")
        packet = drafted(b, preview=named_block(), reply=REPLY)
        lines, whole = b.prm.wechat_review._platform_lines(b.prm.store.packet(packet["id"]))
        text = "\n".join(lines)
        assert whole and lines[0] == "平台动作：小红书 · 定向计划（给达人专属佣金）（预览通过，可以批准执行）"
        assert f"· 点名的款（编码）：{STYLE1}、{STYLE2}" in lines
        assert "少了点名的 1 款：不新建，执行时先把这 1 款加进这个计划" in text
        assert f"{STYLE2} → 测试小众药盒帽 手工蝴蝶结" in text and "要加进她的计划" in text
        assert XHS_NO not in text                                               # (her 小红书号 by its last 4 only)
    finally:
        b.prm.stop()
        b.relay.stop()


def test_a_style_the_mac_held_for_its_photo_is_confirmed_and_previewed_again(clock, tmp_path):  # noqa: F811
    """The named 口令 is checked by photo as a sample order is: the codes the Mac held (``photo_held``) are the
    console's 「对过图了」; the last one confirmed asks for the new preview itself, its job carries the confirmation and
    the styles a person typed (``named_vouched``); approving waits for it."""
    from test_prm import CREATOR, Bot
    b = Bot(clock, tmp_path, prm_draft_context="on")
    try:
        b.prm.register(CREATOR, "小美", "测试达人")
        held = named_block(verdict="blocked")
        held["problems"] = [f"{XHS_CODE}（咖啡色）这顶没有照片对过，先核对再建；对过图后，在控制台这份草稿上点这顶旁边的「对过图了」"]
        packet = drafted(b, preview=held, reply=REPLY, draft_context={"v": 3, "gated": True}, photo_held=[XHS_CODE],
                         named_vouched=[STYLE2])
        assert packet["meta"]["photo_held"] == [XHS_CODE] and packet["meta"]["named_vouched"] == [STYLE2]
        shown = [p for p in snap(b)["pending"] if p["id"] == packet["id"]][0]
        assert [h["code"] for h in shown["photo_held"]] == [XHS_CODE] and not shown["platform"]["can_execute"]
        out = b.prm.deal_action("photo_confirm", {"deal_id": packet["deal_id"], "packet": packet["id"], "code": XHS_CODE})
        assert out["ok"] and out["repreview"] and out["left"] == []
        job = b.worker_takes()
        assert job["meta"]["op"] == "platform_preview" and job["meta"]["named_vouched"] == [STYLE2]
        assert XHS_CODE in job["meta"]["draft_context"]["confirmed"]
        b.finish(job["id"], text=json.dumps({**named_block(), "draft_context": {"v": 3, "gated": True},
                                             "photo_confirmed": [XHS_CODE]}, ensure_ascii=False))
        again = b.prm.store.packet(packet["id"])
        assert again["meta"]["photo_held"] == [] and again["meta"]["photo_confirmed"] == [XHS_CODE]
        assert b.prm.decide(packet["id"], "execute")["ok"]
    finally:
        b.prm.stop()
        b.relay.stop()


def test_without_any_named_shape_the_bots_texts_are_as_before(bot):  # noqa: F811
    """No named shape anywhere: the samples shape's card, placeholders and effect are 93c4bc0's."""
    from test_prm_xhs_plan import ASK as SAMPLES, CODE_RUN
    packet = drafted(bot, preview=block(SAMPLES, run=CODE_RUN), reply=REPLY)
    shown = snap(bot)["pending"][0]["platform"]
    assert shown["effect"] == platforms.ACTIONS["xhs.direct_plan"]["effect"]
    assert "styles" not in packet["platform"]["action"] and "named_vouched" not in packet["meta"]
    assert {p["label"] for p in shown["params"]} == {"达人平台账号", "商品", "佣金率（%）"}


# ── the admin's 「建链接 <名字> <编码…> 小红书」 (src/prm/link_cmd.py) ────────────────────────────────

CODE_A, CODE_B = "A7260727023", "A7260801001C-F"


@pytest.fixture
def desk(tmp_path):
    from test_prm import Clock
    from test_prm_admin_commands import at, make
    from test_prm_link_cmd import online
    d = make(Clock(at(14, 0)), tmp_path, review="on")
    online(d)
    yield d
    d.stop()


def test_the_admins_codes_for_xiaohongshu_name_the_styles_and_the_code_goes_to_her_after_执行(desk):
    from test_prm import CREATOR
    from test_prm_link_cmd import FOLLOW, WHO, mac_drafts, note, note_of, run_of, step_jobs, step_of
    from test_prm_wechat_review import head
    from src.prm import link_cmd as lc
    note(desk, f"小红书号 {XHS_NO}")
    answer = desk.admin(f"建链接 小美 小红书 {CODE_A} {CODE_B.lower()}")
    assert answer == (f"{WHO}：准备小红书口令计划（小红书号 …{XHS_NO[-4:]}）：按「你给的编码」：{CODE_A}、{CODE_B}"
                      f"（每个编码对上小红书的一个商品；她已经有在跑的计划就把缺的加进去，几款看预览）；{FOLLOW}")
    [job] = step_jobs(desk)
    text = note_of(job)
    assert (f"creator_platform_id = 她的小红书号 {XHS_NO}（起草备注里写的），items_from = \"named\"，"
            f"styles = [\"{CODE_A}\", \"{CODE_B}\"]（就是运营给的这几个编码，照抄，不加、不减、不改）") in text
    assert "口令写 {口令}" in text and "不报佣金比例" in text and "items_from = \"samples\"" not in text
    assert step_of(job)["styles"] == [CODE_A, CODE_B]                          # (the worker takes them without a photo)
    named = {"action": "xhs.direct_plan", "creator_platform_id": XHS_NO, "items_from": "named", "styles": [CODE_A, CODE_B]}
    run = {**ADD_RUN, "name": MINE}
    _, plan = mac_drafts(desk, block(named, run=run), text="老师，口令是 {口令}，{款数} 款都加进去了～")
    assert plan["status"] == "pending" and plan["tool"] == "xhs.direct_plan" and not plan["needs_attention"]
    assert plan["meta"][lc.ASKED] == f"你要的 {CODE_A}、{CODE_B}：小红书口令（点名的款）"
    desk.review.sweep()
    assert desk.admin("执行", quote=head(desk, plan["id"])).startswith(f"#{plan['id']} 已批准执行")
    from test_prm_link_cmd import mac_runs as link_runs
    link_runs(desk, record(invite_code=XHS_INVITE, item_count="2", group_id=XHS_GROUP, plan_name=MINE))
    desk.prm.tick()
    assert desk.to(CREATOR) == [f"老师，口令是 {XHS_INVITE}，2 款都加进去了～"]
    assert run_of(desk)["state"] == "done"


def test_a_step_drafting_other_styles_than_the_admins_waits_with_why(desk):
    from test_prm_link_cmd import mac_drafts, note
    note(desk, f"小红书号 {XHS_NO}")
    desk.admin(f"建链接 小美 小红书 {CODE_A}")
    other = {"action": "xhs.direct_plan", "creator_platform_id": XHS_NO, "items_from": "named", "styles": [CODE_B]}
    _, plan = mac_drafts(desk, block(other, run=ADD_RUN), text="口令是 {口令}")
    assert plan["needs_attention"] and f"这一步要的是 {CODE_A}（运营给的编码），草稿填的是{CODE_B}" in plan["reason"]


@pytest.mark.parametrize("refs, code", [
    ("02", "XHS_REFS_TEXT"), ("3000000000000000101", "XHS_REFS_TEXT"), ("【小美专属】", "XHS_REFS_TEXT"),
    (f"{CODE_A} 05", "XHS_REFS_TEXT"),
    (" ".join(f"A72607270{n:02d}" for n in range(7)), "XHS_TOO_MANY_TEXT"),
], ids=["huopan", "dy-item", "prefix", "code-and-huopan", "seven"])
def test_only_codes_and_at_most_six_name_xiaohongshus_styles(desk, refs, code):
    from test_prm_link_cmd import WHO, note, step_jobs
    from src.prm import link_cmd as lc
    note(desk, f"小红书号 {XHS_NO}")
    assert desk.admin(f"建链接 小美 小红书 {refs}") == f"{WHO}：{getattr(lc, code)}"
    assert step_jobs(desk) == []


def test_codes_without_the_platform_word_are_xiaohongshus_when_only_her_xiaohongshu_number_is_known(desk):
    """(Her 抖音 UID known: codes typed are 抖音's as before; neither known: her UID asked for, as before:
    tests/test_prm_link_cmd.py pins those answers, unchanged.)"""
    from test_prm_link_cmd import WHO, note, note_of, run_of, step_jobs
    note(desk, f"小红书号 {XHS_NO}")
    assert desk.admin(f"建链接 小美 {CODE_A}").startswith(f"{WHO}：准备小红书口令计划（小红书号 …{XHS_NO[-4:]}）：按「你给的编码」")
    assert "items_from = \"named\"" in note_of(step_jobs(desk)[0])
    assert run_of(desk)["platform"] == "xhs" and run_of(desk)["styles"] == [CODE_A]


def test_an_owed_step_keeps_the_admins_codes(desk):
    """A 建链接 口令 step owed (人工接管 while it was written, the Mac not able to ask the bot) is asked again with the
    admin's codes in its ``meta.step.styles``: the Mac still takes them without a photo."""
    from test_prm_link_cmd import step_jobs, step_of, the_deal
    deal = the_deal(desk)
    party = desk.prm.store.party(deal["party_id"])
    desk.prm._owe_step(deal, "#1 建链接", "照 xhs.direct_plan 的「点名的款」写法…〔建链接 9·1〕", None, False, desk.clock.now,
                       styles=[CODE_A])
    owed = next(n for n in desk.prm.store.deal(deal["id"])["notices"] if n["key"] == "step")
    assert owed["styles"] == [CODE_A]
    assert desk.prm.sweep_owed_steps() == 1
    assert step_of(step_jobs(desk)[-1])["styles"] == [CODE_A] and party is not None


def test_wechat_numbers_a_held_style_and_对过图_confirms_it_as_a_sample_orders_hat(tmp_path):
    """微信里审批草稿: a named 口令 whose style the Mac held for its photo is told as a sample order with a held hat is —
    the held hats numbered (「对过图 1」 quoting it is the console's 「对过图了」), only 「这个口令」 in place of 「这张寄样单」;
    no 「执行」 until it is confirmed and previewed again."""
    from test_prm import Clock
    from test_prm_wechat_review import GATED, head, notice_of, photo_desk, sheets_of, held_row, hold
    from test_prm_platform_flow import SETTLE_SEC
    from test_prm_wechat_review import reply_draft
    desk = photo_desk(Clock(1_800_000_000.0), tmp_path)
    try:
        desk.her("这款我自己买了，给个口令")
        desk.clock.now += SETTLE_SEC + 1
        job = desk.relay.next_job(0, ("prm",))
        preview = named_block(verdict="blocked", run={}, facts=[held_row(XHS_CODE, 1)], problems=[hold(XHS_CODE)])
        body = reply_draft(text=REPLY, message_kind="money", platform=preview, draft_context=GATED,
                           photo_held=[XHS_CODE], operator_files=sheets_of(desk, job["id"], ("held",)))
        desk.relay.finish(job["id"], {"ok": True, "text": json.dumps(body, ensure_ascii=False), "duration_s": 3})
        desk.relay.tick()
        packet = desk.prm.store.packet_for_job(job["id"])
        assert packet["status"] == "pending" and packet["tool"] == "xhs.direct_plan"
        desk.review.sweep()
        number = packet["id"]
        lines = notice_of(desk, number)
        assert "有 1 顶帽子扣着（没对上图），对上了才能建这个口令：" in lines
        assert f"· 点名的款（编码）：{STYLE1}、{STYLE2}" in lines and not any("回「执行」" in line for line in lines)
        answer = desk.admin("对过图 1", quote=head(desk, number))
        assert answer.startswith(f"#{number} 已确认第 1 顶 {XHS_CODE}"), answer
        assert [r["code"] for r in desk.prm.store.photo_confirmations(packet["deal_id"])] == [XHS_CODE]
        assert desk.prm.store.packet(number)["platform"]["previewing"]          # (the bot asked for the new preview)
    finally:
        desk.stop()


def test_an_add_whose_code_was_not_read_says_which_plan_and_never_twice(bot):  # noqa: F811
    packet = drafted(bot, preview=named_block(), reply=REPLY)
    mac_runs(bot, approve(bot, packet), record("PARTIAL", group_id=XHS_GROUP, plan_name=MINE))
    red = bot.prm.store.packet(packet["id"])
    assert red["status"] == "failed"
    assert red["error"].startswith(f"点名的款加进去了她的定向计划（「{MINE}」，计划 ID {XHS_GROUP}），但口令没读到（PARTIAL")
    assert "不要再加一次" in red["error"]
    from src.prm.service import plan_writes, reads_only
    assert plan_writes(red["platform"]) == {"plan"} and not reads_only(red["platform"])
    code_only = {"action": platforms.check_action(ASK), "preview": {"run": {"steps": ["code"]}}}
    assert reads_only(code_only) and plan_writes(code_only) == set()


# ── a named add after an earlier 口令 of hers (review of 8f453df #2) ─────────────────────────────────────

def _earlier(bot, items, verified=True):  # noqa: F811
    """An earlier 口令 of hers (the samples shape: a new plan of ``items``), approved and verified, or still running."""
    from test_prm_xhs_plan import ASK as SAMPLES
    run = {"steps": ["create", "code"], "buyer_id": XHS_BUYER, "name": "测试买手 1款 定向25%",
           "items": [{"item_id": i, "rate": "25"} for i in items]}
    first = drafted(bot, preview=block(SAMPLES, run=run), reply=REPLY)
    job = approve(bot, first)
    if verified:
        mac_runs(bot, job, record(invite_code=XHS_INVITE, item_count=str(len(items)), group_id=XHS_GROUP,
                                  plan_name=MINE))
    else:
        assert bot.relay.next_job(0, ("prm",))["id"] == job["id"]      # (the Mac has it, running)
    return bot.prm.store.packet(first["id"])


def test_a_named_add_of_other_products_than_an_earlier_verified_口令_is_approved(bot):  # noqa: F811
    """The main case: her plan made from her samples (verified), later a style she bought herself added to it: the
    earlier 口令 put other products in, so nothing of these is opened twice."""
    from src.prm.service import platform_state
    first = _earlier(bot, [XHS_ITEM])
    assert platform_state(first) == "verified"
    second = drafted(bot, preview=named_block(), reply=REPLY)          # (adds XHS_ITEM2 only)
    out = bot.prm.decide(second["id"], "execute")
    assert out["ok"], out


def test_a_named_add_of_a_product_an_earlier_verified_口令_put_in_is_refused_with_its_tail(bot):  # noqa: F811
    first = _earlier(bot, [XHS_ITEM2])
    second = drafted(bot, preview=named_block(), reply=REPLY)
    out = bot.prm.decide(second["id"], "execute")
    assert not out["ok"]
    assert out["error"].startswith(f"达人 {XHS_NO} 的口令（点名的款：商品尾号 {XHS_ITEM2[-4:]}）：商品尾号 {XHS_ITEM2[-4:]} "
                                   f"已经在 #{first['id']}（"), out
    assert "放进她的定向计划了，平台上核验成功，不能再放一次" in out["error"] and "商品  给" not in out["error"]


def test_a_named_add_while_an_earlier_口令_runs_waits_whatever_its_products(bot):  # noqa: F811
    first = _earlier(bot, [XHS_ITEM], verified=False)
    second = drafted(bot, preview=named_block(), reply=REPLY)
    out = bot.prm.decide(second["id"], "execute")
    assert not out["ok"] and f"正在执行（#{first['id']}" in out["error"], out


def test_the_samples_shapes_refusal_names_no_empty_product(bot):  # noqa: F811
    """(Its rule as before: a verified 口令 of hers stops a new plan; the text no more says 「商品  给达人」.)"""
    from test_prm_xhs_plan import ASK as SAMPLES
    _earlier(bot, [XHS_ITEM])
    run = {"steps": ["create", "code"], "buyer_id": XHS_BUYER, "name": "测试买手 1款 定向25%",
           "items": [{"item_id": XHS_ITEM3, "rate": "25"}]}
    second = drafted(bot, preview=block(SAMPLES, run=run), reply=REPLY)
    out = bot.prm.decide(second["id"], "execute")
    assert not out["ok"] and out["error"].startswith(f"达人 {XHS_NO} 的「小红书 · 定向计划（给达人专属佣金）」已经在 #"), out


# ── 建链接: what routes to 小红书 (review of 8f453df #6) ─────────────────────────────────────────────────

@pytest.mark.parametrize("refs", ["02", "3000000000000000101", f"{CODE_A} 05"],
                         ids=["huopan", "dy-item", "code-and-huopan"])
def test_a_huopan_number_or_a_douyin_item_without_the_platform_word_is_douyins_as_before(desk, refs):
    """Her 抖音 UID unknown, her 小红书号 known: only codes are taken as a 小红书 口令's styles; a 货盘序号 or a 抖店商品 ID
    (with codes or not) goes the 抖音 way it went before 8f453df (her UID asked for), never to 小红书's refusal."""
    from test_prm_link_cmd import WHO, note, step_jobs
    from src.prm import link_cmd as lc
    note(desk, f"小红书号 {XHS_NO}")
    answer = desk.admin(f"建链接 小美 {refs}")
    assert answer.startswith(f"{WHO}：不知道她的抖音 UID（开专属佣金、绑专属链接要它），没起草") and lc.XHS_REFS_TEXT not in answer
    assert step_jobs(desk) == []
