"""独享款 (2026-12-03, the worker's config.json ``platforms.reserved``): a style the boss keeps for one creator gets no sample
order, no 专属佣金, no 专属链接 and no 口令 for any other creator — blocked in the preview, again at the run — and the
creator it is kept for sees not a byte of difference; missing, empty or [] changes nothing at all.  Against the fake
``node`` of tests/platform_fakes.py; every name, number, id and code here is invented."""

import copy
import json
import os
import re
import subprocess
from pathlib import Path

import pytest

from src.prm import platforms

from platform_fakes import (
    DY_ITEM, DY_ITEM2, DY_ITEM3, DY_SKU, DY_SKU2, DY_SKU2B, DY_SKU3, DY_UID, JST_SHOP_DY, JST_SHOP_XHS, JST_UID,
    XHS_BUYER, XHS_CODE, XHS_ITEM, XHS_ITEM2, XHS_NO, FakeNode, catalog, dy_agreed_preview, dy_bound_list,
    dy_designated_done, dy_designated_preview, dy_read_preview, jst_done, jst_preview, rule, xhs_catalog,
)
from test_prm_xhs_plan import ASK, RUN, found, made

ROOT = Path(__file__).resolve().parents[1]
KEY = "c" * 32
CODE_KEPT = "A7269999001"                 # the style kept (a SKU-code prefix: every colour of it)
NOTE = "12-03 老板：暂时独享"
ALLOWED = "allowed_daren_01"              # the 抖音号 of the creator it is kept for (not the fake CLI's creator)
KEPT_FOR_HER = {"codes": [CODE_KEPT], "only": [ALLOWED], "note": NOTE}
ORDER = {"action": "jst.sample_order", "shop": "dy", "creator_platform": "dy", "creator_uid": DY_UID,
         "items": [{"item_id": DY_ITEM2, "skus": [{"sku_id": DY_SKU2, "qty": 1}]},
                   {"item_id": DY_ITEM3, "skus": [{"sku_id": DY_SKU3, "qty": 1}]}],
         "receiver": {"name": "张三", "phone": "〈手机1〉", "province": "广东省", "city": "佛山市", "district": "南海区",
                      "address": "某某路 100 号 1 栋 101"}}
DESIGNATED = {"action": "dy.designated_commission", "item_id": DY_ITEM2, "creator_platform_id": DY_UID,
              "commission_rate": 20}
CHANNEL = {"action": "dy.channel_goods", "item_id": DY_ITEM2, "creator_platform_id": DY_UID, "title_prefix": "小美专属"}
OLD_PLAN = {"action": "xhs.direct_plan", "item_id": XHS_ITEM, "creator_platform_id": XHS_BUYER, "commission_rate": 20}
ORDER_LINE = f"{CODE_KEPT}A-F 是留给别的达人的独享款（{NOTE}），不能寄给她：寄样单把这顶去掉再建"
PRODUCT_LINE = f"商品 {DY_ITEM2}（{CODE_KEPT}）是留给别的达人的独享款（{NOTE}），不能给她：这一份不发"
OFF = (None, [], "", {})


def coded():
    """``catalog()`` whose 抖店 SKUs carry 商品编码: DY_ITEM2's two colours are the kept style, DY_ITEM3 another."""
    cat = catalog()
    dy = cat["platforms"]["dy"]["items"]
    dy[0]["skus"][0]["code"] = "A7269999003A-M"
    dy[1]["skus"][0]["code"], dy[1]["skus"][1]["code"] = f"{CODE_KEPT}A-F", f"{CODE_KEPT}B-F"
    dy[2]["skus"][0]["code"] = "A7269999002A-F"
    return cat


@pytest.fixture
def node(tmp_path, monkeypatch):
    monkeypatch.setattr(platforms, "PLAN_SAMPLES_GAP_SEC", 0)
    monkeypatch.setattr(platforms, "PLAN_SAMPLES_EMPTY_SEC", 0)
    return FakeNode(tmp_path / "mac", monkeypatch)


def cfg_of(node, reserved="absent"):
    extra = {} if reserved == "absent" else {"reserved": reserved}
    return platforms.config(node.settings(jst_shops={"dy": JST_SHOP_DY, "xhs": JST_SHOP_XHS}, jst_expect_uid=JST_UID,
                                          jst_logistics=["ZTO", "SF"], **extra))


def calls(node):
    return [c["argv"] for c in node.calls()]


def writes(node):
    return [a for a in calls(node) if "--execute" in a]


def plain(block):
    """A block without what differs between two runs of the same thing (times, the order file's temp name)."""
    out = copy.deepcopy(block)
    out.pop("previewed_at", None)
    out.pop("finished_at", None)
    for step in out.get("steps") or []:
        step.pop("seconds", None)
        step["command"] = re.sub(r"webot-jst-[^ ]+\.json", "SPEC", step.get("command") or "")
    return json.dumps(out, ensure_ascii=False, sort_keys=True)


def every_way(node, raw, rules, cat, reserved_values, **context):
    """The block and the commands of one preview for each value of ``platforms.reserved``."""
    out = []
    for value in reserved_values:
        node.log.unlink(missing_ok=True)
        node.rules(rules)
        block = platforms.preview(raw, cfg_of(node, value), catalog=cat, context={"party_id": 7, **context})
        sent = [([re.sub(r"^--spec=.*", "--spec=SPEC", a) for a in c["argv"]], c.get("spec"), c["cwd"])
                for c in node.calls()]                  # (the order file: its contents, never its temp name)
        out.append((plain(block), sent))
    return out


# ── the setting ───────────────────────────────────────────────────────────

def test_missing_empty_or_an_empty_list_is_off(node):
    for value in ("absent", *OFF):
        cfg = cfg_of(node, value)
        assert cfg["reserved"] == [] and cfg["reserved_problems"] == [], value
    assert platforms.reserved_of(None) == platforms.reserved_of([]) == ([], [])


def test_an_entry_is_kept_upper_and_lower_case_as_it_is_compared():
    entries, problems = platforms.reserved_of([{"codes": [" a7269999001 "], "items": ["3900000000000000001", XHS_ITEM.upper()],
                                                "only": ["Allowed_Daren_01", 5100000000000099], "note": f" {NOTE} "}])
    assert problems == []
    assert entries == [{"codes": [CODE_KEPT], "items": ["3900000000000000001", XHS_ITEM], "only": [ALLOWED, "5100000000000099"],
                        "note": NOTE}]
    assert platforms.reserved_of([{"items": [DY_ITEM2]}])[0] == [{"codes": [], "items": [DY_ITEM2], "only": [], "note": ""}]


@pytest.mark.parametrize("entry, kind", [
    ("A7269999001", "not an object"),
    ({"codes": "A7269999001"}, "codes is not a list"),
    ({"codes": ["A7"]}, "a code is no SKU-code prefix"),                        # (every style of a year: no prefix)
    ({"codes": ["A72699 99001"]}, "a code is no SKU-code prefix"),
    ({"codes": [7269999001]}, "a code is no SKU-code prefix"),
    ({"items": ["商品一"]}, "an item is no platform product id"),
    ({"items": DY_ITEM2}, "items is not a list"),
    ({"only": [ALLOWED]}, "no code and no item"),
    ({}, "no code and no item"),
    ({"codes": [CODE_KEPT], "only": ALLOWED}, "only is not a list"),
    ({"codes": [CODE_KEPT], "only": ["她 的号"]}, "an id in only is no platform id"),
    ({"codes": [CODE_KEPT], "note": "第一行\n第二行"}, "note is not one line"),
    ({"codes": [CODE_KEPT], "note": "长" * 61}, "note is not one line"),
    ({"codes": [CODE_KEPT], "note": 12}, "note is not one line"),
])
def test_a_wrong_entry_is_not_used_and_said_by_its_place_and_kind_never_its_value(entry, kind):
    entries, problems = platforms.reserved_of([KEPT_FOR_HER, entry])
    assert entries == platforms.reserved_of([KEPT_FOR_HER])[0]                   # (the good one counts)
    [said] = problems
    assert said.startswith("platforms.reserved[1]: ") and kind in said and "is not used" in said, said
    for value in (ALLOWED, "她 的号", "第一行", "A72699", "7269999001", "商品一", "长长"):
        assert value not in said


def test_a_key_that_is_no_setting_is_said_and_the_entry_still_counts():
    entries, problems = platforms.reserved_of([{"codes": [CODE_KEPT], "onyl": [ALLOWED]}])
    assert entries == [{"codes": [CODE_KEPT], "items": [], "only": [], "note": ""}]     # (nobody may: never less kept)
    [said] = problems
    assert "platforms.reserved[0]" in said and "the entry is used" in said and ALLOWED not in said


def test_a_setting_that_is_no_list_reserves_nothing_and_says_so(node):
    cfg = cfg_of(node, {"codes": [CODE_KEPT]})
    assert cfg["reserved"] == [] and cfg["reserved_problems"] == [
        "platforms.reserved is not a list ([{codes, items, only, note}, …]): not used, no style is reserved"]


# ── 聚水潭寄样单 ─────────────────────────────────────────────────────────────

def test_a_sample_order_with_one_kept_hat_among_others_is_blocked_whole_after_its_read_only_preview(node):
    node.rules([rule(["sample-create"], jst_preview(), execute=False)])
    block = platforms.preview(ORDER, cfg_of(node, [KEPT_FOR_HER]), catalog=coded(), context={"party_id": 7})
    assert block["verdict"] == "blocked" and block["problems"] == [ORDER_LINE], block["problems"]
    assert block["steps"][-1] == platforms._reserved_step(ORDER_LINE)
    assert [s["name"] for s in block["steps"]] == ["preview", "reserved"]
    assert len(calls(node)) == 1 and writes(node) == []                         # (the read-only preview only)
    kept = platforms.check_block(json.loads(json.dumps(block)))                 # (what the bot keeps: not approvable)
    assert kept["verdict"] == "blocked" and kept["run"] == {} and ORDER_LINE in kept["problems"]
    for word in (ALLOWED, DY_UID, "test_daren_01"):
        assert word not in ORDER_LINE


def test_two_kept_hats_and_a_kept_product_are_said_in_one_line(node):
    node.rules([rule(["sample-create"], jst_preview(), execute=False)])
    both = {**ORDER, "items": [{"item_id": DY_ITEM2, "skus": [{"sku_id": DY_SKU2, "qty": 1}, {"sku_id": DY_SKU2B, "qty": 1}]},
                               {"item_id": DY_ITEM3, "skus": [{"sku_id": DY_SKU3, "qty": 1}]}]}
    nobody = {"items": [DY_ITEM3]}                                              # (kept from everybody, by its product)
    block = platforms.preview(both, cfg_of(node, [KEPT_FOR_HER, nobody]), catalog=coded())
    assert block["problems"] == [f"{CODE_KEPT}A-F、{CODE_KEPT}B-F 是留给别的达人的独享款（{NOTE}）；"
                                 f"商品 {DY_ITEM3} 是暂时不放出来的独享款，不能寄给她：寄样单把这几顶去掉再建"]


def test_a_code_only_jushuitan_knows_blocks_too(node):
    """The catalogue has no 商品编码 for the SKU; 聚水潭's preview names it (T100-RED-M in the fake answer)."""
    node.rules([rule(["sample-create"], jst_preview(), execute=False)])
    simple = {**ORDER, "items": [{"item_id": DY_ITEM, "skus": [{"sku_id": DY_SKU, "qty": 1}]}]}
    block = platforms.preview(simple, cfg_of(node, [{"codes": ["T100-RED"], "note": NOTE}]), catalog=catalog())
    assert block["verdict"] == "blocked"
    assert block["problems"] == [f"T100-RED-M 是暂时不放出来的独享款（{NOTE}），不能寄给她：寄样单把这顶去掉再建"]


def test_the_creator_it_is_kept_for_sees_not_a_byte_of_difference(node):
    rules = [rule(["sample-create"], jst_preview(), execute=False)]
    hers = [{**KEPT_FOR_HER, "only": [ALLOWED, DY_UID.upper()]}]                # (her UID: the order names it)
    off, on = every_way(node, ORDER, rules, coded(), ["absent", hers])
    assert on == off and json.loads(off[0])["verdict"] == "ready"
    # her 抖音号 only, the order naming her by it and 聚水潭 finding her UID: hers too
    by_number = {**{k: v for k, v in ORDER.items() if k != "creator_uid"}, "creator_account": "test_daren_01"}
    off, on = every_way(node, by_number, rules, coded(), ["absent", [{**KEPT_FOR_HER, "only": [DY_UID]}]])
    assert on == off and json.loads(off[0])["verdict"] == "ready"


@pytest.mark.parametrize("value", OFF)
def test_off_every_preview_is_as_before(node, value):
    rules = [rule(["sample-create"], jst_preview(), execute=False),
             rule(["promotion-strategy-create-designated"], dy_designated_preview(), execute=False)]
    for raw in (ORDER, DESIGNATED):
        before, after = every_way(node, raw, rules, coded(), ["absent", value])
        assert after == before, raw["action"]
    before, after = every_way(node, ASK, found(), xhs_catalog(), ["absent", value])
    assert after == before


# ── 专属佣金、专属链接、口令 ─────────────────────────────────────────────────

@pytest.mark.parametrize("raw", [DESIGNATED, CHANNEL], ids=["designated", "channel"])
def test_a_commission_or_a_link_of_a_kept_style_stops_before_any_command(node, raw):
    block = platforms.preview(raw, cfg_of(node, [KEPT_FOR_HER]), catalog=coded(), context={"douyin_ids": ["test_daren_01"]})
    assert block["verdict"] == "blocked" and block["problems"] == [PRODUCT_LINE]
    assert block["steps"] == [platforms._reserved_step(PRODUCT_LINE)] and block["run"] == {}
    assert node.calls() == []
    # by the product id alone, kept from everybody
    block = platforms.preview(raw, cfg_of(node, [{"items": [DY_ITEM2]}]), catalog=catalog())
    assert block["problems"] == [f"商品 {DY_ITEM2} 是暂时不放出来的独享款，不能给她：这一份不发"] and node.calls() == []


def test_her_uid_or_her_douyin_number_lets_a_commission_through_as_before(node):
    rules = [rule(["promotion-strategy-create-designated"], dy_designated_preview(), execute=False)]
    by_uid = [{**KEPT_FOR_HER, "only": [DY_UID]}]
    off, on = every_way(node, DESIGNATED, rules, coded(), ["absent", by_uid])
    assert on == off and json.loads(off[0])["verdict"] == "ready"
    off, on = every_way(node, DESIGNATED, rules, coded(), ["absent", [KEPT_FOR_HER]], douyin_ids=["Allowed_Daren_01"])
    assert on == off
    other = [{"codes": ["A7269999002"], "note": NOTE}]                         # (another style kept: not this product)
    off, on = every_way(node, DESIGNATED, rules, coded(), ["absent", other])
    assert on == off


def test_a_kouling_of_a_kept_product_stops_after_her_orders_are_read(node):
    kept = [{"codes": [XHS_CODE.split("-")[0][:-1]], "only": [ALLOWED], "note": NOTE}]
    node.rules(found())
    block = platforms.preview(ASK, cfg_of(node, kept), catalog=xhs_catalog(), context={"party_id": 7})
    line = f"商品 {XHS_ITEM}（{kept[0]['codes'][0]}）是留给别的达人的独享款（{NOTE}），不能给她：这一份不发"
    assert block["verdict"] == "blocked" and block["problems"] == [line], block["problems"]
    assert [a[1] for a in calls(node)] == ["samples"]                           # (no buyer, no plan read, no dry run)
    assert "plan_sheet" not in block and block["run"] == {}
    off, on = every_way(node, ASK, found(), xhs_catalog(), ["absent", [{**kept[0], "only": [XHS_NO.upper()]}]])
    assert on == off and json.loads(off[0])["verdict"] == "ready"
    # the old shape: one product named by the draft
    node.log.unlink(missing_ok=True)
    block = platforms.preview(OLD_PLAN, cfg_of(node, [{"items": [XHS_ITEM]}]), catalog=xhs_catalog())
    assert block["problems"] == [f"商品 {XHS_ITEM} 是暂时不放出来的独享款，不能给她：这一份不发"] and node.calls() == []


def test_other_actions_are_not_looked_at(node):
    raw = {"action": "xhs.channel_item", "item_id": XHS_ITEM, "sku_prices": []}
    rules = [rule([], {}, execute=False)]
    off, on = every_way(node, raw, rules, catalog(), ["absent", [{"items": [XHS_ITEM]}]])
    assert on == off


# ── the run: checked again right before anything is written ───────────────

def execute(node, raw, plan, tmp_path, reserved="absent", cat=None, key=KEY, **context):
    return platforms.execute(raw, cfg_of(node, reserved), plan=plan, key=key, ledger=tmp_path / "ledger",
                             catalog=coded() if cat is None else cat, context={"packet_id": 3, **context})


def test_a_commission_previewed_before_the_style_was_kept_is_not_run_and_its_key_stays_free(node, tmp_path):
    node.rules([rule(["promotion-strategy-create-designated"], dy_designated_done(), execute=True)])
    out = execute(node, DESIGNATED, {"steps": ["designated"]}, tmp_path, [KEPT_FOR_HER])
    assert out["outcome"] == "NOT_RUN" and out["problems"] == [f"没有执行：{PRODUCT_LINE}（平台没有动）"]
    assert node.calls() == [] and not (tmp_path / "ledger" / f"{KEY}.json").exists()
    assert platforms.check_record(json.loads(json.dumps(out)))["outcome"] == "NOT_RUN"
    again = execute(node, DESIGNATED, {"steps": ["designated"]}, tmp_path)       # (the setting taken away: it runs)
    assert again["outcome"] == "VERIFIED_SUCCESS" and len(writes(node)) == 1


def test_her_own_commission_runs_as_before(node, tmp_path):
    node.rules([rule(["promotion-strategy-create-designated"], dy_designated_done(), execute=True)])
    off = execute(node, DESIGNATED, {"steps": ["designated"]}, tmp_path)
    on = execute(node, DESIGNATED, {"steps": ["designated"]}, tmp_path, [KEPT_FOR_HER], key="d" * 32,
                 douyin_ids=[ALLOWED])
    assert plain({**on, "key": ""}) == plain({**off, "key": ""}) and on["outcome"] == "VERIFIED_SUCCESS"
    assert len(writes(node)) == 2


@pytest.mark.parametrize("value", OFF)
def test_off_every_run_is_as_before(node, tmp_path, value):
    """The same approvals (a sample order, a 专属佣金) with the setting missing and with ``value``: the same record, the
    same commands (the order file's contents too), nothing read first."""
    node.rules([rule(["sample-create"], jst_done(), execute=True),
                rule(["promotion-strategy-create-designated"], dy_designated_done(), execute=True)])
    approved = {**ORDER, "receiver": {**ORDER["receiver"], "phone": "13900001111"}}
    seen = []
    for n, setting in enumerate(("absent", value)):
        node.log.unlink(missing_ok=True)
        records = [execute(node, raw, plan, tmp_path, setting, key=f"{n}{k}" * 16)
                   for k, (raw, plan) in enumerate(((approved, {"steps": ["create"]}),
                                                    (DESIGNATED, {"steps": ["designated"]})))]
        seen.append(([plain({**r, "key": ""}) for r in records],
                     [([re.sub(r"^--spec=.*", "--spec=SPEC", a) for a in c["argv"]], c.get("spec")) for c in node.calls()]))
    assert seen[1] == seen[0] and len(seen[0][1]) == 2


def test_a_sample_order_with_a_kept_hat_is_not_run(node, tmp_path):
    node.rules([rule(["sample-create"], jst_preview(), execute=False), rule(["sample-create"], jst_done(), execute=True)])
    approved = {**ORDER, "receiver": {**ORDER["receiver"], "phone": "13900001111"}}
    out = execute(node, approved, {"steps": ["create"]}, tmp_path, [KEPT_FOR_HER])
    assert out["outcome"] == "NOT_RUN" and out["problems"] == [f"没有执行：{ORDER_LINE}（平台没有动）"]
    [read] = calls(node)                                    # (who 聚水潭 finds her to be: once, without --execute)
    assert "--execute" not in read and writes(node) == []
    # the catalogue without codes: 聚水潭 is read once, without --execute, for them
    node.log.unlink()
    out = execute(node, {**approved, "items": [{"item_id": DY_ITEM, "skus": [{"sku_id": DY_SKU, "qty": 1}]}]},
                  {"steps": ["create"]}, tmp_path, [{"codes": ["T100-RED"]}], cat=catalog())
    assert out["outcome"] == "NOT_RUN" and "T100-RED-M 是暂时不放出来的独享款" in out["problems"][0]
    assert len(calls(node)) == 1 and writes(node) == []
    assert not (tmp_path / "ledger" / f"{KEY}.json").exists()


def test_a_sample_order_jushuitan_finds_to_be_hers_runs(node, tmp_path):
    """The order names her 抖音号; ``only`` has her UID, which 聚水潭 finds: read once without --execute, then made."""
    node.rules([rule(["sample-create"], jst_preview(), execute=False), rule(["sample-create"], jst_done(), execute=True)])
    approved = {**{k: v for k, v in ORDER.items() if k not in ("creator_uid", "receiver")},
                "creator_account": "test_daren_01"}
    out = execute(node, approved, {"steps": ["create"]}, tmp_path, [{**KEPT_FOR_HER, "only": [DY_UID]}])
    assert out["outcome"] == "VERIFIED_SUCCESS", out
    assert ["--execute" in a for a in calls(node)] == [False, True]
    # her UID on the order itself: nothing read first, the run as before
    node.log.unlink()
    out = execute(node, {**approved, "creator_account": None, "creator_uid": DY_UID}, {"steps": ["create"]}, tmp_path,
                  [{**KEPT_FOR_HER, "only": [DY_UID]}], key="e" * 32)
    assert out["outcome"] == "VERIFIED_SUCCESS" and ["--execute" in a for a in calls(node)] == [True]


def test_an_order_whose_codes_cannot_be_known_is_not_run(node, tmp_path):
    node.rules([rule(["sample-create"], execute=False, stderr="[NOT_LOGGED_IN] 聚水潭登录失效\n", exit=77)])
    approved = {**ORDER, "items": [{"item_id": DY_ITEM, "skus": [{"sku_id": DY_SKU, "qty": 1}]}],
                "receiver": {**ORDER["receiver"], "phone": "13900001111"}}
    out = execute(node, approved, {"steps": ["create"]}, tmp_path, [KEPT_FOR_HER], cat=catalog())
    assert out["outcome"] == "NOT_RUN" and writes(node) == []
    assert out["problems"][0].startswith("没有执行：核对不了这张寄样单里有没有独享款（商品目录里没有它的商品编码，聚水潭也没读出来：")


def test_a_kouling_approved_before_is_not_run_and_hers_runs(node, tmp_path):
    kept = [{"codes": [XHS_CODE[:11]], "only": [ALLOWED], "note": NOTE}]
    node.rules(made())
    out = platforms.execute(ASK, cfg_of(node, kept), plan=RUN, key=KEY, ledger=tmp_path / "ledger", catalog=xhs_catalog())
    assert out["outcome"] == "NOT_RUN" and node.calls() == []
    assert out["problems"] == [f"没有执行：商品 {XHS_ITEM}（{XHS_CODE[:11]}）是留给别的达人的独享款（{NOTE}），"
                               "不能给她：这一份不发（平台没有动）"]
    out = platforms.execute(ASK, cfg_of(node, [{**kept[0], "only": [XHS_NO]}]), plan=RUN, key=KEY,
                            ledger=tmp_path / "ledger", catalog=xhs_catalog())
    assert out["outcome"] == "VERIFIED_SUCCESS"
    code_only = {**RUN, "steps": ["code"], "group_id": "6b0000000000000000000c01"}   # (only her plan's 口令: kept too)
    out = platforms.execute(ASK, cfg_of(node, [{"items": [XHS_ITEM2]}]), plan=code_only, key="f" * 32,
                            ledger=tmp_path / "ledger", catalog=xhs_catalog())
    assert out["outcome"] == "NOT_RUN" and f"商品 {XHS_ITEM2} 是暂时不放出来的独享款" in out["problems"][0]


def test_a_channel_link_approved_before_is_not_run(node, tmp_path):
    node.rules([rule(["channel-goods-list"], dy_bound_list(), execute=False),
                rule(["channel-goods-create"], dy_read_preview([(DY_SKU2, "均码黑色", "220.00", 40)]), execute=False,
                     agreement=False),
                rule(["channel-goods-create"], dy_agreed_preview([(DY_SKU2, "均码黑色", "220.00", "198.00", 40, 40)]),
                     execute=False, agreement=True)])
    plan = {"steps": ["create", "bind"], "skus": [{"id": DY_SKU2, "price": "198.00", "stock": 40, "main_price": "220.00"}]}
    action = platforms.check_action(CHANNEL)
    out = execute(node, action, plan, tmp_path, [KEPT_FOR_HER])
    assert out["outcome"] == "NOT_RUN" and out["problems"] == [f"没有执行：{PRODUCT_LINE}（平台没有动）"]
    assert node.calls() == []


# ── 「做事」's line for one hat, the draft prompt's styles ───────────────────

def test_a_hat_of_a_task_is_said_as_the_contract_pins_it(node):
    cfg = cfg_of(node, [KEPT_FOR_HER, {"items": [DY_ITEM3]}])
    assert platforms.reserved_hat(cfg, code=f"{CODE_KEPT}A-F", ids=["test_daren_01"]) == \
        f"{CODE_KEPT}A-F 是独享款（{NOTE}），不能寄给她"
    assert platforms.reserved_hat(cfg, style=CODE_KEPT, ids=[]) == f"{CODE_KEPT} 是独享款（{NOTE}），不能寄给她"
    assert platforms.reserved_hat(cfg, code="A7269999002A-F", item_id=DY_ITEM3) == "A7269999002A-F 是独享款，不能寄给她"
    assert platforms.reserved_hat(cfg, code=f"{CODE_KEPT}A-F", ids=["ALLOWED_DAREN_01"]) == ""
    assert platforms.reserved_hat(cfg, code="A7269999003A-M") == ""
    assert platforms.reserved_hat(cfg_of(node), code=f"{CODE_KEPT}A-F") == ""


def test_the_styles_a_draft_is_told_of_name_the_prefix_and_a_title_never_a_creators(node):
    cat = coded()
    cat["platforms"]["dy"]["items"].insert(0, {"id": "3000000000000000199", "title": "【某某专属】测试贝雷帽",
                                               "skus": [{"id": "3100000000000000299", "code": f"{CODE_KEPT}A-F"}]})
    entries = platforms.reserved_of([KEPT_FOR_HER, {"items": [DY_ITEM3]}, {"items": ["3000000000000000777"]}])[0]
    assert platforms.reserved_styles(entries, ["someone_else"], cat) == [
        f"{CODE_KEPT}（测试贝雷帽 秋冬羊毛款）", f"商品 {DY_ITEM3}（测试药盒帽）", "商品 3000000000000000777"]
    assert platforms.reserved_styles(entries, [ALLOWED.upper()], cat) == [f"商品 {DY_ITEM3}（测试药盒帽）",
                                                                          "商品 3000000000000000777"]
    assert platforms.reserved_styles(entries[:1], [ALLOWED], cat) == []
    assert platforms.reserved_styles(entries[:1], [], None) == [CODE_KEPT]


# ── the Mac's own Python ───────────────────────────────────────────────────

def test_the_reserved_styles_run_on_the_macs_system_python(node, tmp_path):
    python = "/usr/bin/python3"
    if not os.path.exists(python):
        pytest.skip("no system python3")
    node.rules([rule(["sample-create"], jst_preview(), execute=False)])
    script = tmp_path / "smoke.py"
    script.write_text(
        "import importlib.util, json, sys\n"
        f"spec = importlib.util.spec_from_file_location('p', {str(ROOT / 'src/prm/platforms.py')!r})\n"
        "p = importlib.util.module_from_spec(spec); spec.loader.exec_module(p)\n"
        f"settings = json.loads({json.dumps(node.settings(jst_shops={'dy': JST_SHOP_DY}, jst_logistics=['ZTO'], reserved=[KEPT_FOR_HER, 'x']), ensure_ascii=False)!a})\n"
        f"cat = json.loads({json.dumps(coded(), ensure_ascii=False)!a})\n"
        f"order = json.loads({json.dumps(ORDER, ensure_ascii=False)!a})\n"
        f"designated = json.loads({json.dumps(DESIGNATED, ensure_ascii=False)!a})\n"
        "cfg = p.config(settings)\n"
        "assert len(cfg['reserved']) == 1 and len(cfg['reserved_problems']) == 1, cfg['reserved_problems']\n"
        "a = p.preview(order, cfg, catalog=cat)\n"
        "b = p.preview(designated, cfg, catalog=cat)\n"
        f"ledger = {str(tmp_path / 'ledger')!r}\n"
        "c = p.execute(designated, cfg, plan={'steps': ['designated']}, key='9' * 32, ledger=ledger, catalog=cat)\n"
        "h = p.reserved_hat(cfg, code='A7269999001B-F')\n"
        "s = p.reserved_styles(cfg['reserved'], [], cat)\n"
        "print(json.dumps({'a': [a['verdict'], a['problems']], 'b': [b['verdict'], b['problems']],\n"
        "                  'c': [c['outcome'], c['problems']], 'h': h, 's': s, 'v': list(sys.version_info[:2])}))\n",
        encoding="utf-8")
    run = subprocess.run([python, "-I", str(script)], capture_output=True, text=True, timeout=120, cwd=tmp_path)
    assert run.returncode == 0, run.stderr
    got = json.loads(run.stdout)
    assert got["a"] == ["blocked", [ORDER_LINE]] and got["b"] == ["blocked", [PRODUCT_LINE]]
    assert got["c"] == ["NOT_RUN", [f"没有执行：{PRODUCT_LINE}（平台没有动）"]]
    assert got["h"] == f"{CODE_KEPT}B-F 是独享款（{NOTE}），不能寄给她" and got["s"] == [f"{CODE_KEPT}（测试贝雷帽 秋冬羊毛款）"]
    assert got["v"][0] == 3
