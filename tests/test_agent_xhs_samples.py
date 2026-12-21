"""Offline sample-driven plans. Fake JST, buyer, plan, pricing and coupon commands."""
import json

import pytest

from src.agent import xhs_samples
from src.prm import platforms
from test_agent_p19_prices import ACTIVE, shop as priced_shop
from agent_writes_support import Env
from platform_fakes import (FakeNode, JST_UID, XHS_NO, XHS_ITEM, XHS_ITEM2, XHS_ITEM3, XHS_CODE, XHS_CODE2,
                            XHS_CODE3, jst_mine, rule, xhs_catalog, xhs_coupons, xhs_item_prices, xhs_plan_made,
                            xhs_sample_row)
from test_agent_writes_platform import canned_prices, executes
from test_prm_xhs_named import found, her_plan, item_add

ASK = dict(action="xhs.direct_plan", items_from="samples", creator_platform_id=XHS_NO)
A, B, C, D = XHS_ITEM2, XHS_ITEM, XHS_ITEM3, "64f1a2b3c4d5e6f7a8b9ca01"
BLACK, MOCHA, GREY, WHITE, BROWN = XHS_CODE2, XHS_CODE, XHS_CODE3, "Z9990101009Q-F", "Z9990101010T-F"


def sample_page(*rows, has_next=False, total=None):
    page = jst_mine(*rows, has_next=has_next)
    return dict(page, total=total if total is not None else len(rows) + page["mine"]["others"])


def shipments():
    first = xhs_sample_row("YP9900000001", "SIGNED", (BLACK, "黑M"), (MOCHA, "摩卡L"), (GREY, "灰L"))
    second = xhs_sample_row("YP9900000002", "SENT", (WHITE, "白M"), (BROWN, "棕均码"))
    second["applyTime"] = "2026-11-15 10:00:00"
    return [second, first]


def returned(code=BLACK, count=1, no="TY9900000001", **kw):
    row = dict(orderNo=no, status="RETURNED", platformNo=XHS_NO.upper(), daren="测试小红书达人",
               afterSale=[{"status": "SELLER_RECEIVED"}], items=[dict(itemCode=code, count=count)])
    return {**row, **kw}


@pytest.fixture
def shop(tmp_path, monkeypatch):
    node = FakeNode(tmp_path / "offline", monkeypatch, python_cli=True)
    env = Env(tmp_path, monkeypatch, node.settings(jst_expect_uid=JST_UID, xhs_plan_coupons=True)["platforms"])
    monkeypatch.setattr(env.platforms, "PLAN_SAMPLES_GAP_SEC", 0)
    monkeypatch.setattr(env.platforms, "PLAN_SAMPLES_EMPTY_SEC", 0)
    canned_prices(monkeypatch)  # cross-platform comparisons have their own suite, coupon pricing here uses the CLI
    catalog = xhs_catalog()
    catalog["platforms"]["xhs"]["items"].append(dict(id=D, title="测试棕帽", price="279.00",
        skus=[dict(id="64f1a2b3c4d5e6f7a8b9ca02", name="棕均码", price="279.00", code=BROWN)]))
    (env.prm/"kb"/"products.json").write_text(json.dumps(catalog), encoding="utf-8")

    def configure(returns=(), orders=None, existing=False, response=None, extra=(), ids=(C, D, B)):
        orders = shipments() if orders is None else orders
        data = dict(total=len(returns), rows=list(returns)) if response is None else response
        if existing:
            group, view = her_plan([A, B, C, D])
            for row in view["stdout"]["items"]:
                row["coupons"] = int(row["itemId"] == C)
            plans = found([group], [view])
        else:
            dry = xhs_plan_made(f"测试买手 {len(ids)}款 定向25%", list(ids), "INDETERMINATE")
            plans = found(dry=dry)
        node.rules([*extra, rule(["samples", "--mine"], sample_page(*orders)), rule(["returns"], data),
                    *plans, rule(["coupons"], xhs_coupons()),
                    rule(["item"], xhs_item_prices(*[(i, p, p, True) for i, p in
                                                   [(A, 35900), (B, 39900), (C, 19900), (D, 27900)]]))])
    yield env, node, configure
    env.proposals._db.close()


def proposal(env, args=ASK):
    out = env.call("propose_platform_action", args)
    assert not out.error, out.text
    row = env.rows()[-1]
    return json.loads(row["run"]), json.loads(row["payload"]), env.proposals.card("s1", env.turn)


def test_received_sku_removed_before_product_mapping_and_coupon_pricing(shop):
    env, node, configure = shop
    configure([returned(), returned(MOCHA, no="TY9900000002", platformNo="other")])
    run, payload, card = proposal(env)
    assert {i["item_id"] for i in run["items"]} == {B, C, D}
    assert {i["item_id"] for i in run["coupons"]["make"]} == {B, C, D}
    assert "未退 4 顶" in card and "入库 1 顶" in card and MOCHA in card and GREY in card
    assert any("returns" in c["argv"] and "--expect-uid="+JST_UID in c["argv"] for c in node.calls())
    assert not executes(node)
    assert all(A not in str(c["argv"]) for c in node.calls() if "item" in c["argv"] or "direct-plan" in c["argv"])


def test_existing_plan_only_fills_missing_coupons_for_outstanding_products(shop):
    env, node, configure = shop
    configure([returned()], existing=True)
    run, _, card = proposal(env)
    assert run["steps"] == ["code", "coupons"]
    assert run["coupons"]["have"] == [C] and not run["coupons"]["skip"]
    assert {i["item_id"] for i in run["coupons"]["make"]} == {B, D}
    assert "原计划" in card and not executes(node)


def test_new_receipt_stops_old_card_before_execute(shop):
    env, node, configure = shop
    configure([], ids=[C, D, A, B])
    assert len(proposal(env)[0]["items"]) == 4
    configure([returned()])
    result = env.proposals.operator_line("s1", "执行 1")
    assert not executes(node) and "预览变了" in result.text
    assert {i["item_id"] for i in json.loads(env.rows()[0]["run"])["items"]} == {B, C, D}


def test_same_sku_across_orders_partial_receipts_no_double_count():
    orders = shipments()
    orders[0]["items"].append(dict(itemCode=BLACK, count=3, sent=2, sku="黑M"))
    orders[0]["totalCount"] += 3
    orders[0]["items"][0]["sent"] = 0
    receipt = returned(BLACK.lower(), 2)
    kept, evidence = xhs_samples.balance(platforms, orders, [receipt, dict(receipt)], XHS_NO)
    assert [line for line in evidence if line[1] == BLACK] == [
        [orders[1]["orderNo"], BLACK, 1, 1], [orders[0]["orderNo"], BLACK, 2, 1]]
    assert [(i["itemCode"], i["sent"]) for o in kept for i in o["items"]] == [
        (BROWN, 1), (BLACK, 1), (MOCHA, 1), (GREY, 1)]
    kept, _ = xhs_samples.balance(platforms, orders, [receipt, returned(no="TY02")], XHS_NO)
    assert all(i["itemCode"] != BLACK for o in kept for i in o["items"])


def test_warehouse_sku_only_not_waybill_nickname_or_foreign_platform():
    rows = [returned(status="INIT", afterSale=[]), returned(no="TY02", status="RETURNING",
                                                         afterSale=[{"status": "WAIT_SELLER_RECEIVE"}]),
            returned(no="TY03", platform="DY"), returned(no="TY04", platformNo="other"),
            returned(MOCHA, no="TY05", status="INIT", afterSale=[{"status": "完成"}])]
    kept, _ = xhs_samples.balance(platforms, shipments(), rows, XHS_NO)
    assert {i["itemCode"] for o in kept for i in o["items"]} == {BLACK, GREY, WHITE, BROWN}


@pytest.mark.parametrize("rows", [
    [returned(items=[])], [returned(items=[{"itemCode": BLACK}])], [returned(count=True)],
    [returned(count=0)], [returned(count=2)], [returned("ZZZ-UNKNOWN")], [returned(platformNo=None)],
    [returned(afterSale=[{"status": "WAIT_SELLER_RECEIVE"}])],
    [returned(afterSale=[{"status": "完成"}, {"status": "WAIT_SELLER_RECEIVE"}])],
    [returned(), returned(MOCHA)], [returned(no="")], [returned(code="")],
])
def test_uncertain_receipt_blocks(rows):
    with pytest.raises(xhs_samples.Unclear):
        xhs_samples.balance(platforms, shipments(), rows, XHS_NO)


@pytest.mark.parametrize("response", [
    dict(total=1, rows=[]), dict(total=0, rows=[], hasNext=True), dict(total=0, rows=[], complete=False),
    dict(total=0, rows=[], error="read failed"), dict(total=250, rows=[returned()]*250),
    dict(total=1, rows=[None]), {},
])
def test_incomplete_returns_never_become_no_returns(shop, response):
    env, node, configure = shop
    configure(response=response)
    out = env.call("propose_platform_action", ASK)
    assert out.error and "退样" in out.text and not env.rows(), out.text
    assert not executes(node) and not any("direct-plans" in c["argv"] for c in node.calls())


def test_all_returned_and_missing_sent_counts_stop_before_plan(shop):
    env, node, configure = shop
    orders = shipments()
    configure([returned(items=[dict(itemCode=i["itemCode"], count=1) for o in orders for i in o["items"]])])
    out = env.call("propose_platform_action", ASK)
    assert out.error and "没有未退" in out.text and not env.rows()
    orders[0]["items"][0].pop("sent")
    configure(orders=orders)
    assert env.call("propose_platform_action", ASK).error and not env.rows()
    assert not executes(node)


def test_complete_paging_and_unread_page_or_owner_blocks(shop, monkeypatch):
    env, node, configure = shop
    newer, older = shipments()
    first = rule(["samples", "--mine"], sample_page(newer, has_next=True, total=9))
    unknown = sample_page(newer)
    unknown["mine"]["unknownOwner"] = 1
    for rules in [[rule(["--page=2"], {}, exit=77), first], [rule(["samples"], unknown)],
                  [rule(["samples"], sample_page(newer, total=9))], [first]]:
        configure(extra=rules)
        assert env.call("propose_platform_action", ASK).error and not env.rows()
    monkeypatch.setattr(xhs_samples, "SAMPLE_PAGES", 1)
    configure(extra=[first])
    assert env.call("propose_platform_action", ASK).error and not env.rows()
    monkeypatch.setattr(xhs_samples, "SAMPLE_PAGES", 2)
    other = xhs_sample_row("YP03", "SENT", (BLACK, "黑M"), no="other")
    configure([returned()], extra=[rule(["--page=2"], sample_page(older, other, total=9)), first])
    assert {i["item_id"] for i in proposal(env)[0]["items"]} == {B, C, D}


def test_same_products_but_one_colour_returned_invalidates_card(shop):
    env, node, configure = shop
    configure([returned()])
    before, payload, _ = proposal(env)
    configure([returned(), returned(MOCHA, no="TY02")])
    result = env.proposals.operator_line("s1", "执行 1")
    row, = env.rows()
    assert not executes(node) and "预览变了" in result.text
    assert json.loads(row["run"])["items"] == before["items"]
    assert json.loads(row["payload"])["sample_balance"] != payload["sample_balance"]


def test_receipt_reader_failure_on_approval_invalidates_existing_plan_card(shop):
    env, node, configure = shop
    configure([returned()], existing=True)
    proposal(env)
    configure(existing=True, extra=[rule(["returns"], {}, exit=77)])
    env.proposals.operator_line("s1", "执行 1")
    assert env.state() == "stale" and not executes(node)


@pytest.mark.parametrize("existing", [False, True])
def test_explicit_styles_remain_exact_even_if_returned(shop, existing):
    env, node, configure = shop
    configure([returned()], existing=existing, ids=[A])
    run, payload, _ = proposal(env, dict(ASK, items_from="named", styles=[A]))
    assert [i["item_id"] for i in run["items"]] == [A]
    assert [i["item_id"] for i in run["coupons"]["make"]] == [A]
    assert not run["coupons"]["have"] and "sample_balance" not in payload
    assert not any("returns" in c["argv"] or "samples" in c["argv"] for c in node.calls())


def test_three_platform_pricing_audits_only_remaining_products(priced_shop, monkeypatch):
    env, node, configure, _ = priced_shop
    monkeypatch.setattr(env.platforms, "PLAN_SAMPLES_GAP_SEC", 0)
    configure(ACTIVE)
    rules = json.loads(node.rules_file.read_text(encoding="utf-8"))
    rules[0]["stdout"] = xhs_plan_made("测试买手 3款 定向25%", [C, D, B], "INDETERMINATE")
    orders = shipments()
    codes = ["Z9990101003A-M", "Z9990101004A-M", "Z9990101002A-M", "Z9990101001A-M", "Z9990101001A-S"]
    for item, code in zip([i for o in orders for i in o["items"]], codes):
        item["itemCode"] = code
    node.rules([rule(["samples", "--mine"], sample_page(*orders)),
                rule(["returns"], dict(total=1, rows=[returned(codes[2])])), *rules])
    run, payload, card = proposal(env)
    assert "price_check" in payload and "未退 4 顶" in card
    assert {i["item_id"] for i in run["coupons"]["make"]} == {B, C, D}
    assert "三平台到手 305 元" not in card and all(f"三平台到手 {n} 元" in card for n in [358, 228, 251])


def test_approved_existing_plan_sends_only_two_missing_coupon_requests(shop, monkeypatch):
    from platform_fakes import XHS_GROUP, xhs_api_answer, xhs_coupon, xhs_group_view

    env, node, configure = shop
    monkeypatch.setattr(env.platforms, "COUPON_READBACK_GAP_SEC", 0)
    configure([returned()], existing=True)
    run, _, _ = proposal(env)
    spec = run["coupons"]
    rules = json.loads(node.rules_file.read_text(encoding="utf-8"))
    group = f"--group-id={XHS_GROUP}"
    # Re-read at approval and before creation. The existing plan still holds all
    # four products, and C already has a coupon. Only B and D should be written.
    before = next(r for r in rules if group in r["match"])
    before["max"] = 2
    next(r for r in rules if "coupons" in r["match"])["max"] = 2
    coupons = [xhs_coupon(i["item_id"], i["price"], i["discount"], coupon_name="测试买手专属券",
                          name=i["name"], start=spec["start"], end=spec["end"]) for i in spec["make"]]
    coupons.append(xhs_coupon(C, 19900, 2000, coupon_name="测试买手专属券", name="测试买手-渔夫帽-9折",
                              start=spec["start"], end=spec["end"]))
    node.rules([rule([group, "--raw"], xhs_group_view(XHS_GROUP, run["name"], 2, [A, B, C, D], raw=True)),
                *rules, rule([group], xhs_group_view(XHS_GROUP, run["name"], 2, [A, B, C, D],
                                                    coupons={A: 0, B: 1, C: 1, D: 1})),
                rule(["coupons"], xhs_coupons(*coupons)), rule(["api"], xhs_api_answer(), execute=True)])
    result = env.proposals.operator_line("s1", "执行 1")
    writes = [c for c in node.calls() if "--execute" in c["argv"]]
    assert sorted(c["body"]["target_id"] for c in writes) == sorted([B, D]), result.text
    assert all(f"--path={env.platforms.COUPON_PATH}" in c["argv"] for c in writes)
    assert env.state() == "done", result.text


def test_explicit_add_does_not_repair_unrequested_missing_coupons(shop):
    env, node, configure = shop
    group, view = her_plan([B, C])
    for item in view["stdout"]["items"]:
        item["coupons"] = 0
    configure([returned()], extra=found([group], [view], dry=item_add([A])))
    run, _, card = proposal(env, dict(ASK, items_from="named", styles=[A, B]))
    assert [i["item_id"] for i in run["add"]] == [A]
    assert {i["item_id"] for i in run["coupons"]["make"]} == {A, B}
    assert "原计划另有 1 款" in card and not executes(node)


def test_no_card_if_only_the_returned_product_lacks_a_coupon(shop):
    env, node, configure = shop
    group, view = her_plan([A, B, C, D])
    for item in view["stdout"]["items"]:
        item["coupons"] = int(item["itemId"] != A)
    configure([returned()], extra=found([group], [view]))
    out = env.call("propose_platform_action", ASK)
    assert "不用出确认卡" in out.text and "原计划另有 1 款" in out.text
    assert not env.rows() and not executes(node)


def test_filtered_company_total_overrides_early_false_but_never_accepts_repeat(shop):
    env, node, configure = shop
    newer, older = shipments()
    first = rule(["samples", "--mine"], sample_page(newer, total=8))
    configure([returned()], extra=[rule(["--page=2"], sample_page(newer, total=8)), first])
    assert env.call("propose_platform_action", ASK).error and not env.rows()
    configure([returned()], extra=[rule(["--page=2"], sample_page(older, total=8)), first])
    assert {i["item_id"] for i in proposal(env)[0]["items"]} == {B, C, D}
    assert not executes(node)
