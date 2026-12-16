"""小红书 直播价券 (2026-11-25): the 口令 shape of xhs.direct_plan also makes her plan's 买手专属券 (9 折 by default) in the
same preview and the same approval, leaves an item that has one alone, and is the repair when she says the live price is
missing (her plan there: only the missing coupons).  Every create is sent once and decided by the read-back; a price is
said to her ({直播价}) only as the read-back shows it.  Against a fake ``node`` (tests/platform_fakes.py); every name,
number, id and 口令 is invented."""

import json
import os
from pathlib import Path

import pytest

from src.prm import platforms

from platform_fakes import (
    JST_UID, XHS_BUYER, XHS_GROUP, XHS_INVITE, XHS_ITEM, XHS_ITEM2, XHS_ITEM3, XHS_NO, FakeNode, jst_mine, plan_row_id,
    rule, xhs_api_answer, xhs_buyers, xhs_catalog, xhs_coupon, xhs_coupons, xhs_group_row, xhs_group_view, xhs_groups,
    xhs_item_prices, xhs_plan_made, xhs_sample_row,
)
from test_prm_xhs_plan import ASK, NAME, ORDERS, argvs, found, texts

ROOT = Path(__file__).resolve().parents[1]
START = 1795536000                    # 2026-11-25 00:00 Beijing time
END = 1827072000                      # 2027-11-25 00:00
NOW = START + 10 * 3600
NICK = "测试买手"
CNAME = "测试买手专属券"
N1, N2, N3 = "测试买手-贝雷帽-9折", "测试买手-药盒帽-9折", "测试买手-渔夫帽-9折"
SPEC2 = {"nick": NICK, "ratio": "9", "start": START, "end": END,
         "make": [{"item_id": XHS_ITEM, "price": 39900, "discount": 4000, "name": N1},
                  {"item_id": XHS_ITEM2, "price": 35900, "discount": 3600, "name": N2}], "have": [], "skip": []}
RUN_C = {"steps": ["create", "code", "coupons"], "buyer_id": XHS_BUYER, "name": NAME,
         "items": [{"item_id": XHS_ITEM, "rate": "25"}, {"item_id": XHS_ITEM2, "rate": "25"}], "coupons": SPEC2}
ONE = "她的计划 1款"
REPAIR = {"steps": ["code", "coupons"], "group_id": XHS_GROUP, "buyer_id": XHS_BUYER, "name": ONE,
          "items": [{"item_id": XHS_ITEM, "rate": "25"}],
          "coupons": {"nick": NICK, "ratio": "9", "start": START, "end": END,
                      "make": [{"item_id": XHS_ITEM, "price": 39900, "discount": 4000, "name": N1}], "have": [], "skip": []}}
KEY = "e" * 32


@pytest.fixture
def node(tmp_path, monkeypatch):
    monkeypatch.setattr(platforms, "PLAN_SAMPLES_GAP_SEC", 0)
    monkeypatch.setattr(platforms, "PLAN_SAMPLES_EMPTY_SEC", 0)
    monkeypatch.setattr(platforms, "COUPON_READBACK_GAP_SEC", 0)
    return FakeNode(tmp_path / "mac", monkeypatch)


@pytest.fixture
def cfg(node):
    return platforms.config(node.settings(jst_expect_uid=JST_UID, xhs_plan_coupons=True))


def preview(cfg, raw=ASK, **context):
    return platforms.preview(raw, cfg, catalog=xhs_catalog(), context={"party_id": 7, "coupons": True, "now": NOW,
                                                                       **context})


def coupon(item, threshold, discount, name, **kw):
    return xhs_coupon(item, threshold, discount, coupon_name=CNAME, name=name, start=START, end=END, **kw)


def prices(*items):
    ids = ",".join(i for i, *_ in items)
    return rule(["item", f"--item-id={ids}", "--raw"], xhs_item_prices(*items))


def facts(block) -> dict:
    return {f["label"]: f["value"] for f in block["facts"]}


# ── the rule: 9 折 of the price, a year from today 00:00, the names ─────────

@pytest.mark.parametrize("price, ratio, want", [
    (39900, "9", (39900, 4000, 35900)), (35900, "9", (35900, 3600, 32300)), (19900, "9", (19900, 2000, 17900)),
    (39950, "9", (39950, 4050, 35900)),                            # (a price in 角: floored to the yuan)
    (39900, "8.5", (39900, 6000, 33900)), (100, "9", None), (0, "9", None), (39900, "8", None),
])
def test_the_live_price_is_9_zhe_floored_to_the_yuan(price, ratio, want):
    assert platforms.coupon_amounts(price, ratio) == want


def test_the_window_is_today_from_midnight_beijing_to_the_same_day_a_year_later():
    assert platforms.coupon_window(NOW) == (START, END)
    assert platforms.coupon_window(START) == (START, END) and platforms.coupon_window(START - 1)[0] == START - 86400
    leap = platforms.coupon_window(1835366400 + 3600)               # 2028-02-29 01:00 Beijing
    assert leap == (1835366400, 1835366400 + 365 * 86400)          # → 2029-02-28 00:00


def test_the_names_are_her_nickname_and_a_short_name_of_the_item():
    assert platforms.coupon_nick(" 测试 买手-{呀}\n") == "测试买手呀" and platforms.coupon_nick("  ", "达人0427") == "达人0427"
    assert platforms.coupon_nick("一二三四五六七八九十十一") == "一二三四五六七八九十"
    assert platforms.coupon_short("测试羊毛贝雷帽 复古款", XHS_ITEM) == "贝雷帽"
    assert platforms.coupon_short("【新品】秋冬小众高级感帽子", XHS_ITEM) == "秋冬小众"
    assert platforms.coupon_short("", XHS_ITEM) == "商品c0d1"
    # (2026-11-25: the shop's titles begin with its brand in Latin letters and often name a kind of hat the first list
    #  lacked: 129 of 1003 real titles came out as the brand's first four letters)
    assert platforms.coupon_short("TESTBRAND 100%羊毛毡立体造型马术帽 小众骑士帽", XHS_ITEM) == "马术帽"
    assert platforms.coupon_short("TESTBRAND 设计款针织冷帽 彩色纽扣堆堆造型帽子", XHS_ITEM) == "冷帽"
    assert platforms.coupon_short("TESTBRAND 复古药盒帽无檐圆顶小礼帽", XHS_ITEM) == "药盒帽"
    assert platforms.coupon_short("TESTBRAND 秋冬新款上架", XHS_ITEM) == "秋冬新款"
    assert platforms.coupon_short("TESTBRAND", XHS_ITEM) == "商品c0d1"
    names = platforms.coupon_names(NICK, [(XHS_ITEM, "测试羊毛贝雷帽"), (XHS_ITEM2, "测试贝雷帽 黑"), (XHS_ITEM3, "测试渔夫帽")], "9")
    assert names == {XHS_ITEM: "测试买手-贝雷帽c0d1-9折", XHS_ITEM2: "测试买手-贝雷帽c0e1-9折", XHS_ITEM3: N3}


def test_the_action_takes_8_5_zhe_and_nothing_lower():
    assert "coupon_discount" not in platforms.check_action({**ASK, "coupon_discount": "9"})       # (the default)
    for value in ("8.5", 8.5, "8.5折"):
        assert platforms.check_action({**ASK, "coupon_discount": value})["coupon_discount"] == "8.5"
    out = platforms.check_action({**ASK, "coupon_discount": "8.5"})
    assert platforms.check_action(out) == out and platforms.check_action(out, limits=platforms.FORM_LIMITS) == out
    for value, code in (("8", "bad_coupon"), ("7.5", "bad_coupon"), ("9.5", "bad_coupon"), (True, "bad_coupon")):
        with pytest.raises(platforms.ActionError) as e:
            platforms.check_action({**ASK, "coupon_discount": value})
        assert e.value.code == code
    with pytest.raises(platforms.ActionError) as e:                 # (a Mac whose floor is above 8.5 折)
        platforms.check_action({**ASK, "coupon_discount": "8.5"}, limits={"min_price_ratio": 0.88})
    assert e.value.code == "over_limit"
    with pytest.raises(platforms.ActionError) as e:                 # (the one-item plan makes none)
        platforms.check_action({"action": "xhs.direct_plan", "item_id": XHS_ITEM, "creator_platform_id": XHS_NO,
                                "commission_rate": 25, "coupon_discount": "8.5"})
    assert e.value.code == "bad_coupon"
    assert "coupon_discount" in platforms.ACTION_SCHEMA["properties"]


def test_the_switch_is_off_unless_it_is_a_plain_true(node):
    assert platforms.config(node.settings())["xhs_plan_coupons"] is False
    assert platforms.config(node.settings(xhs_plan_coupons="true"))["xhs_plan_coupons"] is False
    assert platforms.config(node.settings(xhs_plan_coupons=True))["xhs_plan_coupons"] is True


# ── the preview ───────────────────────────────────────────────────────────

def test_a_new_plan_gets_a_coupon_for_every_item_in_the_same_approval(node, cfg):
    node.rules([*found(), prices((XHS_ITEM, 39900, 39900, True), (XHS_ITEM2, 35900, 35900, True))])
    block = preview(cfg)
    assert block["verdict"] == "ready", texts(block)
    assert block["run"] == RUN_C
    assert platforms.check_block(block)["run"] == RUN_C                          # (the bot keeps it whole)
    assert not any("--execute" in c["argv"] for c in node.calls())
    said = facts(block)
    assert "9 折" in said["直播价券"] and f"券名「{CNAME}」" in said["直播价券"] and "2026-11-25 0 点起到 2027-11-25 0 点" in said["直播价券"]
    assert "售价 399 元 → 满 399 减 40，直播价 359 元" in said["券 1"] and N1 in said["券 1"]
    assert "满 359 减 36，直播价 323 元" in said["券 2"] and "直播价券（注意）" not in said
    assert [s["name"] for s in block["steps"]][-2:] == ["coupon_prices", "plan"]


def test_an_item_that_cannot_have_one_is_said_and_the_others_go_on(node, cfg):
    node.rules([*found(), prices((XHS_ITEM, 36900, 39900, True), (XHS_ITEM2, 35900, 35900, False))])
    block = preview(cfg)
    assert block["verdict"] == "ready", texts(block)
    spec = block["run"]["coupons"]
    assert spec["make"] == [{"item_id": XHS_ITEM, "price": 36900, "discount": 3700, "name": N1}]
    assert spec["skip"] == [{"item_id": XHS_ITEM2, "why": "千帆说这款现在不能买（buyable 不是 true）：不建券"}]
    said = facts(block)
    assert "最低 369、最高 399 元" in said["券 1"] and "按最低价算" in said["券 1"] and "目录里记的是 399.00 元" in said["券 1"]
    assert "有 1 款执行以后还是没有能用的直播价券" in said["直播价券（注意）"] and "回复不会自动发出" in said["直播价券（注意）"]


def test_a_price_far_under_the_catalogues_is_never_used(node, cfg):
    node.rules([*found(), prices((XHS_ITEM, 399, 399, True), (XHS_ITEM2, 35900, 35900, True))])   # (元 read as 分)
    spec = preview(cfg)["run"]["coupons"]
    assert [e["item_id"] for e in spec["make"]] == [XHS_ITEM2]
    assert "低于售价 / 商品目录价的 50%" in spec["skip"][0]["why"]


def test_off_it_is_the_code_as_before(node):
    node.rules(found())
    block = preview(platforms.config(node.settings(jst_expect_uid=JST_UID)))           # (the switch off, the bot new)
    assert block["verdict"] == "ready" and block["run"]["steps"] == ["create", "code"] and "coupons" not in block["run"]
    assert not argvs(node, "item") and "直播价券" not in facts(block)
    on = platforms.config(node.settings(jst_expect_uid=JST_UID, xhs_plan_coupons=True))
    block = platforms.preview(ASK, on, catalog=xhs_catalog(), context={"party_id": 7})       # (the bot not known to know)
    assert block["run"]["steps"] == ["create", "code"] and platforms.COUPON_OLD_BOT in facts(block)["直播价券"]


def test_8_5_zhe_asked_where_none_are_made_stops_the_preview(node):
    node.rules(found())
    off = platforms.config(node.settings(jst_expect_uid=JST_UID))
    block = platforms.preview({**ASK, "coupon_discount": "8.5"}, off, catalog=xhs_catalog(), context={"party_id": 7})
    assert block["verdict"] == "blocked" and "8.5 折的直播价券" in texts(block) and node.calls() == []


def her_plan(coupons, items=(XHS_ITEM, XHS_ITEM2, XHS_ITEM3), *more):
    name = f"她的计划 {len(items)}款"
    return found(groups=[xhs_group_row(XHS_GROUP, name, 2, [XHS_BUYER], list(items))],
                 group_views=[rule([f"--group-id={XHS_GROUP}"],
                                   xhs_group_view(XHS_GROUP, name, 2, list(items), coupons=coupons)), *more])


def test_her_plan_gets_only_the_coupons_it_lacks(node, cfg):
    node.rules([*her_plan({XHS_ITEM: 1, XHS_ITEM2: None, XHS_ITEM3: 0}),
                rule(["coupons", "--channel=57", f"--name={NICK}", "--all", "--raw"], xhs_coupons(coupon(XHS_ITEM, 39900, 4000, N1))),
                prices((XHS_ITEM2, 35900, 35900, True), (XHS_ITEM3, 19900, 19900, True))])
    block = preview(cfg)
    assert block["verdict"] == "ready", texts(block)
    run = block["run"]
    assert run["steps"] == ["code", "coupons"] and run["group_id"] == XHS_GROUP
    assert run["coupons"]["have"] == [XHS_ITEM] and run["coupons"]["skip"] == []
    assert run["coupons"]["make"] == [{"item_id": XHS_ITEM2, "price": 35900, "discount": 3600, "name": N2},
                                      {"item_id": XHS_ITEM3, "price": 19900, "discount": 2000, "name": N3}]
    said = facts(block)
    assert "已经有券（「测试买手-贝雷帽-9折、测试买手专属券」，满 399 减 40，直播价 359 元，领取中），不动" in said["券 3"]
    assert "测试渔夫帽" in said["券 2"] and "已经有券的 1 款不动" in said["直播价券"]
    assert platforms.check_block(block)["run"] == run
    assert not any("--execute" in c["argv"] for c in node.calls())


def test_her_plan_with_every_coupon_there_makes_none_and_reads_them_back(node, cfg):
    node.rules([*her_plan({XHS_ITEM: 1, XHS_ITEM2: 1}, (XHS_ITEM, XHS_ITEM2)),
                rule(["coupons", "--channel=57"], xhs_coupons(coupon(XHS_ITEM, 39900, 4000, N1),
                                                              coupon(XHS_ITEM2, 35900, 3600, N2, status=3)))])
    block = preview(cfg)
    assert block["verdict"] == "ready" and block["run"]["coupons"]["make"] == [] and not argvs(node, "item")
    said = facts(block)
    assert "这一份不用建券" in said["直播价券"] and "不在领取中（状态 3）" in said["券 2"]
    assert "有 1 款执行以后还是没有能用的直播价券" in said["直播价券（注意）"]


@pytest.mark.parametrize("coupons, listed, why", [
    (None, [], "读不到这款在她计划里有没有券"),                                   # (a CLI that says nothing of them)
    ({XHS_ITEM: None, XHS_ITEM2: None}, [coupon(XHS_ITEM2, 35900, 3600, N2)], "她的计划里却没算上"),
], ids=["old-cli", "listed-not-counted"])
def test_a_coupon_that_may_be_there_is_never_made_again(node, cfg, coupons, listed, why):
    node.rules([*her_plan(coupons, (XHS_ITEM, XHS_ITEM2)), rule(["coupons", "--channel=57"], xhs_coupons(*listed)),
                prices((XHS_ITEM, 39900, 39900, True))])
    spec = preview(cfg)["run"]["coupons"]
    assert why in " ".join(s["why"] for s in spec["skip"])
    assert XHS_ITEM2 not in [e["item_id"] for e in spec["make"]]


def test_a_coupon_list_not_read_stops_a_preview_that_would_make_one(node, cfg):
    node.rules([*her_plan({XHS_ITEM: None, XHS_ITEM2: None}, (XHS_ITEM, XHS_ITEM2)),
                rule(["coupons", "--channel=57"], {}, exit=77, stderr="[NOT_LOGGED_IN] 登录失效\n")])
    block = preview(cfg)
    assert block["verdict"] == "login" and "她的买手专属券没读成" in texts(block) and block["run"] == {}


# ── the approval, held to the rule (the bot and the Mac alike) ─────────────

@pytest.mark.parametrize("change, words", [
    ({"ratio": "8.5"}, "折扣和动作对不上"),
    ({"start": START + 3600, "end": END + 3600}, "时间不对"),
    ({"end": END + 86400}, "时间不对"),
    ({"make": [{**SPEC2["make"][0], "discount": 5000}, SPEC2["make"][1]]}, "不是 9 折"),
    ({"make": [{**SPEC2["make"][0], "name": "别人-贝雷帽-9折"}, SPEC2["make"][1]]}, "名字不对"),
    ({"make": [SPEC2["make"][0]]}, "正好是计划里的这几款"),
    ({"make": SPEC2["make"], "have": [XHS_ITEM3]}, "正好是计划里的这几款"),
    ({"make": [SPEC2["make"][0], SPEC2["make"][0]]}, "各写一次"),
    ({"extra": 1}, "格式不对"),
], ids=["ratio", "start", "end", "discount", "name", "missing", "have-new", "twice", "extra"])
def test_an_approval_with_coupons_is_held_to_the_shops_rule(change, words):
    action = platforms.check_action(ASK)
    with pytest.raises(platforms.ActionError) as e:
        platforms.check_plan(action, {**RUN_C, "coupons": {**SPEC2, **change}})
    assert words in str(e.value)
    assert platforms.check_plan(action, RUN_C) == RUN_C
    eight = platforms.check_action({**ASK, "coupon_discount": "8.5"})
    spec = {**SPEC2, "ratio": "8.5", "make": [{**e, "discount": d, "name": e["name"].replace("9折", "8.5折")}
                                             for e, d in zip(SPEC2["make"], (6000, 5400))]}
    assert platforms.check_plan(eight, {**RUN_C, "coupons": spec})["coupons"]["ratio"] == "8.5"
    with pytest.raises(platforms.ActionError):
        platforms.check_plan(action, {**RUN_C, "coupons": spec})                     # (8.5 折 the action did not ask)


# ── the execution ─────────────────────────────────────────────────────────

def execute(cfg, tmp_path, run=RUN_C, key=KEY):
    return platforms.execute(ASK, cfg, plan=run, key=key, ledger=tmp_path / "ledger", catalog=xhs_catalog(),
                             context={"packet_id": 3})


def made_plan(before, after, listed, api, items=(XHS_ITEM, XHS_ITEM2), listed_before=None, item_prices=None):
    """The answers of an execution with coupons: the plan made (or hers: its 口令 read), its rows before and after the
    creates, her coupons (before, after), the prices, each create's answer (``api``: ``[(body text, answer, exit)]``)."""
    items = list(items)
    out = [rule([f"--group-id={XHS_GROUP}", "--raw"], xhs_group_view(XHS_GROUP, NAME, 2, items, raw=True)),
           rule([f"--group-id={XHS_GROUP}"], xhs_group_view(XHS_GROUP, NAME, 2, items, coupons=before), max=1),
           rule([f"--group-id={XHS_GROUP}"], xhs_group_view(XHS_GROUP, NAME, 2, items, coupons=after)),
           rule(["direct-plans", "--all", "--raw"], xhs_groups()),
           rule(["direct-plan", "--action=create"], xhs_plan_made(NAME, items), execute=True),
           rule(["item"], xhs_item_prices(*(item_prices or [(i, p, p, True) for i, p in
                                                             zip(items, (39900, 35900, 19900))])))]
    if listed_before is not None:
        out.append(rule(["coupons", "--channel=57"], xhs_coupons(*listed_before), max=1))
    out.append(rule(["coupons", "--channel=57"], xhs_coupons(*listed)))
    out += [rule(["api"], answer, execute=True, body=text, exit=code) for text, answer, code in api]
    return out


def creates(node):
    return [c for c in node.calls() if "api" in c["argv"]]


def test_approved_the_plan_its_code_and_every_coupon_each_sent_once(node, cfg, tmp_path):
    node.rules(made_plan({}, {XHS_ITEM: 1, XHS_ITEM2: 1}, [coupon(XHS_ITEM, 39900, 4000, N1), coupon(XHS_ITEM2, 35900, 3600, N2)],
                         [("", xhs_api_answer(), 0)]))
    out = execute(cfg, tmp_path)
    assert out["outcome"] == "VERIFIED_SUCCESS", out
    assert out["created"]["invite_code"] == XHS_INVITE and "live_price" not in out["created"]   # (two items: no price)
    sent = creates(node)
    assert len(sent) == 2 and all("--execute" in c["argv"] for c in sent)
    assert sent[0]["argv"][1:5] == ["api", f"--path={platforms.COUPON_PATH}", "--method=POST", sent[0]["argv"][4]]
    body = sent[0]["body"]
    assert body == {"coupons": [{
        "coupon_type": 200, "seller_member_ship_levels": [1], "coupon_name": CNAME, "name": N1, "channel": 57,
        "use_time_config": {"type": 1, "start_ts": START, "end_ts": END},
        "grads": [{"threshold": 39900, "discount": 4000}], "limit": [{"op": "IN", "type": 11, "values": [XHS_ITEM]}],
        "amount_config": {"amount": 0, "user_amount": 0, "user_day_amount": 0},
        "claim_start_ts": START, "claim_end_ts": END}], "target_id": XHS_ITEM, "distribution_plan_id": plan_row_id(0)}
    assert sent[1]["body"]["target_id"] == XHS_ITEM2 and sent[1]["body"]["distribution_plan_id"] == plan_row_id(1)
    assert sent[1]["body"]["coupons"][0]["grads"] == [{"threshold": 35900, "discount": 3600}]
    assert sent[0]["body_mode"] == "0o600" and not os.path.exists(sent[0]["body_path"])      # (private, removed)
    names = [s["name"] for s in out["steps"]]
    assert names == ["recheck", "create", "code", "coupon_read", "coupons", "coupon_check"]
    step = out["steps"][4]
    assert step["execute"] and step["outcome"] == "VERIFIED_SUCCESS"
    assert "建好了，读回核验通过" in step["facts"][0]["value"] and "直播价 359 元" in step["facts"][0]["value"]
    kept = platforms.check_record(out)
    assert kept["outcome"] == "VERIFIED_SUCCESS" and [s["name"] for s in kept["steps"]] == names


def test_the_repair_of_her_one_item_says_the_price_read_back(node, cfg, tmp_path):
    node.rules(made_plan({XHS_ITEM: None}, {XHS_ITEM: 1}, [coupon(XHS_ITEM, 39900, 4000, N1)], [("", xhs_api_answer(), 0)],
                         items=(XHS_ITEM,), listed_before=[]))
    out = execute(cfg, tmp_path, run=REPAIR)
    assert out["outcome"] == "VERIFIED_SUCCESS", out
    assert out["created"]["live_price"] == "359" and platforms.check_record(out)["created"]["live_price"] == "359"
    assert not argvs(node, "direct-plan", "--action=create") and len(creates(node)) == 1
    action = platforms.check_action(ASK)
    text, missing = platforms.fill_reply("老师，直播价设好啦，是 {直播价} 元～", action, out["created"])
    assert text == "老师，直播价设好啦，是 359 元～" and missing == []
    assert platforms.fill_reply("直播价 {直播价} 元", action, {"invite_code": XHS_INVITE})[1] == ["{直播价}"]


def test_a_timed_out_create_is_decided_by_the_read_back_and_never_sent_twice(node, cfg, tmp_path):
    timeout = xhs_api_answer(http=500, code=-1, success=False, msg="batchBindCoupons timeout")
    node.rules(made_plan({XHS_ITEM: None}, {XHS_ITEM: 1}, [coupon(XHS_ITEM, 39900, 4000, N1)], [("", timeout, 0)],
                         items=(XHS_ITEM,), listed_before=[]))
    out = execute(cfg, tmp_path, run=REPAIR)
    assert out["outcome"] == "VERIFIED_SUCCESS" and out["created"]["live_price"] == "359"
    assert "平台的答复是" in out["steps"][-2]["facts"][0]["value"] and len(creates(node)) == 1
    node.rules(made_plan({XHS_ITEM: None}, {XHS_ITEM: None}, [], [("", timeout, 0)], items=(XHS_ITEM,), listed_before=[]))
    out = execute(cfg, tmp_path, run=REPAIR, key="f" * 32)
    assert out["outcome"] == "INDETERMINATE" and "live_price" not in out["created"]
    assert "不要再建" in " ".join(out["steps"][-2]["problems"]) and len(creates(node)) == 2       # (one more: this run's)


def test_one_refused_one_made_is_partial_and_says_which(node, cfg, tmp_path):
    refused = xhs_api_answer(code=1001, success=False, msg="商品不在计划内")
    node.rules(made_plan({}, {XHS_ITEM: 1, XHS_ITEM2: None}, [coupon(XHS_ITEM, 39900, 4000, N1)],
                         [("药盒帽", refused, 0), ("", xhs_api_answer(), 0)]))
    out = execute(cfg, tmp_path)
    assert out["outcome"] == "PARTIAL" and out["steps"][4]["outcome"] == "PARTIAL"
    assert "直播价券：2 款里建好 1 款、本来就有 0 款；1 款没有核验过的券：测试买手-药盒帽-9折（没建成）" in out["problems"]
    assert "平台没建：商品不在计划内" in " ".join(out["steps"][4]["problems"]) and len(creates(node)) == 2


def test_risk_control_stops_the_creates_after_it(node, cfg, tmp_path):
    risk = xhs_api_answer(ok=False, risk=True, code=300013, success=False, msg="需要滑块验证")
    node.rules(made_plan({}, {}, [], [("贝雷帽", risk, 76), ("", xhs_api_answer(), 0)]))
    out = execute(cfg, tmp_path)
    assert len(creates(node)) == 1 and out["outcome"] == "FAILED"
    said = " ".join(out["steps"][4]["problems"])
    assert "平台要验证（风控）" in said and "没有发：前面一张遇到平台要验证" in said


def test_what_changed_since_the_preview_is_not_made(node, cfg, tmp_path):
    # her item has a coupon now (made by hand since): left alone, its price read back; the other's price changed
    node.rules(made_plan({XHS_ITEM: 1}, {XHS_ITEM: 1}, [coupon(XHS_ITEM, 39900, 4000, "老板手建的")], [],
                         item_prices=[(XHS_ITEM2, 41900, 41900, True)]))
    out = execute(cfg, tmp_path)
    assert creates(node) == [] and out["outcome"] == "PARTIAL"
    said = " ".join(f["value"] for f in out["steps"][4]["facts"])
    assert "已经有券，没动" in said and "售价变了（预览时 359 元，现在 419 元）" in said
    assert out["steps"][4]["outcome"] == "PARTIAL" and not out["steps"][4]["execute"]


def test_a_coupon_there_but_not_live_is_no_live_price(node, cfg, tmp_path):
    run = {**REPAIR, "coupons": {**REPAIR["coupons"], "make": [], "have": [XHS_ITEM]}}
    node.rules(made_plan({XHS_ITEM: 1}, {XHS_ITEM: 1}, [coupon(XHS_ITEM, 39900, 4000, N1, status=3)], [], items=(XHS_ITEM,)))
    out = execute(cfg, tmp_path, run=run)
    assert out["outcome"] == "PARTIAL" and creates(node) == [] and "live_price" not in out["created"]
    assert "不会再建第二张" in " ".join(out["steps"][-2]["problems"])
    node.rules(made_plan({XHS_ITEM: 1}, {XHS_ITEM: 1}, [coupon(XHS_ITEM, 39900, 4000, N1)], [], items=(XHS_ITEM,)))
    out = execute(cfg, tmp_path, run=run, key="a" * 32)                           # (it is live: the repair is a read)
    assert out["outcome"] == "VERIFIED_SUCCESS" and out["created"]["live_price"] == "359" and creates(node) == []


def test_read_back_otherwise_than_sent_is_no_success(node, cfg, tmp_path):
    node.rules(made_plan({XHS_ITEM: None}, {XHS_ITEM: 1}, [coupon(XHS_ITEM, 39900, 5000, N1)], [("", xhs_api_answer(), 0)],
                         items=(XHS_ITEM,), listed_before=[]))
    out = execute(cfg, tmp_path, run=REPAIR)
    assert out["outcome"] == "CHANGED_WITH_SIDE_EFFECT" and "live_price" not in out["created"]
    assert "读回的和发的不一样：满 399 减 50（发的是满 399 减 40）" in " ".join(out["steps"][-2]["problems"])


def test_with_the_switch_off_now_an_approval_with_coupons_does_not_run(node, tmp_path):
    off = platforms.config(node.settings(jst_expect_uid=JST_UID))
    node.rules(made_plan({}, {}, [], [("", xhs_api_answer(), 0)]))
    out = execute(off, tmp_path)
    assert out["outcome"] == "NOT_RUN" and node.calls() == [] and "xhs_plan_coupons" in out["problems"][0]


def test_the_code_not_read_leaves_the_coupons_alone(node, cfg, tmp_path):
    node.rules([rule([f"--group-id={XHS_GROUP}", "--raw"], {}, exit=77, stderr="[NOT_LOGGED_IN]\n")])
    out = execute(cfg, tmp_path, run=REPAIR)
    assert out["outcome"] == "FAILED" and creates(node) == [] and platforms.NO_COUPONS_YET in out["problems"]


# ── the real answers (2026-11-25: run on the operator's machine, 15 coupons made by hand with this body) ─────────
# Shapes as they came back; every name, number and id here is invented.

REAL_OK = {"executed": True, "site": "ark", "method": "POST", "url": "https://ark.xiaohongshu.com/api/x", "wire": {},
           "signedWith": {}, "httpStatus": 200, "finalUrl": "https://ark.xiaohongshu.com/api/x",
           "contentType": "application/json; charset=utf-8",
           "envelope": {"code": 0, "success": True, "message": "ok", "ok": True, "innerOk": None, "login": False,
                        "riskControl": False},
           "response": {"code": 0, "success": True, "msg": "ok"}}


def api_run(exit_code=0):
    return platforms.CliRun(["node", "bin/xhs.mjs", "api"], exit_code, "", "", 1.0)


def test_a_normal_answer_says_login_false_and_stops_nothing():
    """``envelope.login`` is true only on a login page: false (or missing) on every normal answer."""
    assert platforms._coupon_answer(api_run(), REAL_OK) == ("ok", "", False)
    bare = {**REAL_OK, "envelope": {k: v for k, v in REAL_OK["envelope"].items() if k not in ("login", "riskControl")}}
    assert platforms._coupon_answer(api_run(), bare) == ("ok", "", False)
    gone = {**REAL_OK, "envelope": {**REAL_OK["envelope"], "ok": False, "login": True, "code": -100, "success": False},
            "response": {"code": -100, "success": False, "msg": "登录已过期"}}
    assert platforms._coupon_answer(api_run(), gone) == ("refused", "千帆登录失效", True)
    risk = {**REAL_OK, "envelope": {**REAL_OK["envelope"], "ok": False, "riskControl": True, "success": False},
            "response": {"code": 300013, "success": False, "msg": "需要滑块验证"}}
    kind, why, stop = platforms._coupon_answer(api_run(), risk)
    assert kind == "refused" and stop and "风控" in why


def test_after_a_real_success_the_next_items_are_sent_too(node, cfg, tmp_path):
    three = [*SPEC2["make"], {"item_id": XHS_ITEM3, "price": 19900, "discount": 2000, "name": N3}]
    run = {**RUN_C, "items": [*RUN_C["items"], {"item_id": XHS_ITEM3, "rate": "25"}], "coupons": {**SPEC2, "make": three}}
    items = (XHS_ITEM, XHS_ITEM2, XHS_ITEM3)
    node.rules(made_plan({}, {i: 1 for i in items},
                         [coupon(XHS_ITEM, 39900, 4000, N1), coupon(XHS_ITEM2, 35900, 3600, N2),
                          coupon(XHS_ITEM3, 19900, 2000, N3)], [("", REAL_OK, 0)], items=items))
    out = execute(cfg, tmp_path, run=run)
    assert len(creates(node)) == 3 and out["outcome"] == "VERIFIED_SUCCESS", out
    assert "千帆登录失效" not in json.dumps(out, ensure_ascii=False)


REAL_ITEMS = {"site": "ark", "notFound": [XHS_ITEM3], "items": [
    {"item": {"item_id": XHS_ITEM, "item_name": "测试羊毛贝雷帽 复古款", "item_name_with_brand_name": "测试牌 测试羊毛贝雷帽 复古款",
              "min_price": 39900, "max_price": 39900, "buyable": True}, "skus": [{"sku_id": "s1", "price": 39900}]},
    {"item": {"item_id": XHS_ITEM2, "item_name": "测试小众药盒帽", "item_name_with_brand_name": "测试牌 测试小众药盒帽",
              "min_price": 32900, "max_price": 35900, "buyable": False}, "skus": []}]}


def test_the_item_answer_names_an_item_by_item_name_and_not_found_gives_no_price():
    got = platforms._item_entries(REAL_ITEMS, [XHS_ITEM, XHS_ITEM2, XHS_ITEM3])
    assert got[XHS_ITEM] == {"min": 39900, "max": 39900, "buyable": True, "title": "测试羊毛贝雷帽 复古款",
                             "skus": None}                                   # ("s1": not a SKU id of 千帆's)
    assert got[XHS_ITEM2] == {"min": 32900, "max": 35900, "buyable": False, "title": "测试小众药盒帽", "skus": None}
    assert got[XHS_ITEM3]["min"] is None and got[XHS_ITEM3]["gone"]
    branded = {"items": [{"item": {"item_id": XHS_ITEM, "item_name_with_brand_name": "测试牌 测试渔夫帽", "min_price": 100,
                                   "buyable": True}}]}
    assert platforms._item_entries(branded, [XHS_ITEM])[XHS_ITEM]["title"] == "测试牌 测试渔夫帽"


def test_a_coupon_name_comes_from_the_items_own_name_when_the_catalogue_has_none(node, cfg):
    cat = xhs_catalog()
    cat["platforms"]["xhs"]["items"][2]["title"] = ""                            # (the third: in her plan, not her samples)
    node.rules([*her_plan({XHS_ITEM: 1, XHS_ITEM2: None, XHS_ITEM3: None}),
                rule(["coupons", "--channel=57"], xhs_coupons()),
                rule(["item", f"--item-id={XHS_ITEM2},{XHS_ITEM3}", "--raw"],
                     xhs_item_prices((XHS_ITEM3, 19900, 19900, True, "测试渔夫帽 夏季"), not_found=[XHS_ITEM2]))])
    block = platforms.preview(ASK, cfg, catalog=cat, context={"party_id": 7, "coupons": True, "now": NOW})
    spec = block["run"]["coupons"]
    assert spec["make"] == [{"item_id": XHS_ITEM3, "price": 19900, "discount": 2000, "name": N3}]
    assert spec["skip"] == [{"item_id": XHS_ITEM2, "why": "读不到这款现在的售价（千帆说找不到这个商品：notFound）：不建券"}]
    assert "测试渔夫帽 夏季" in facts(block)["券 1"]


def test_her_coupons_are_searched_by_her_nickname_the_start_of_the_activity_names(node, cfg):
    node.rules([*her_plan({XHS_ITEM: None, XHS_ITEM2: None}, (XHS_ITEM, XHS_ITEM2)),
                rule(["coupons", "--channel=57"], xhs_coupons()),
                prices((XHS_ITEM, 39900, 39900, True), (XHS_ITEM2, 35900, 35900, True))])
    preview(cfg)
    (listing,) = argvs(node, "coupons")
    assert listing[1:] == ["coupons", "--channel=57", f"--name={NICK}", "--all", "--raw"]
    assert not argvs(node, f"--name={CNAME}")


def test_a_listing_not_read_whole_stops_a_preview_that_would_make_one(node, cfg):
    node.rules([*her_plan({XHS_ITEM: None, XHS_ITEM2: None}, (XHS_ITEM, XHS_ITEM2)),
                rule(["coupons", "--channel=57"], xhs_coupons(complete=False))])
    block = preview(cfg)
    assert block["verdict"] == "error" and "没读完整" in texts(block) and block["run"] == {}


OTHER = xhs_coupon(XHS_ITEM, 39900, 4000, coupon_name="测试买手呀专属券", name="测试买手呀-贝雷帽-9折", start=START, end=END,
                   tid="T9")                                                    # (another buyer: her name holds our text)


def test_another_buyers_coupon_on_the_same_item_is_never_taken_for_hers(node, cfg, tmp_path):
    node.rules(made_plan({XHS_ITEM: None}, {XHS_ITEM: 1}, [OTHER], [("", REAL_OK, 0)], items=(XHS_ITEM,),
                         listed_before=[]))
    out = execute(cfg, tmp_path, run=REPAIR)
    assert out["outcome"] == "ACCEPTED_UNVERIFIED" and "live_price" not in out["created"]
    assert "券列表里没找到这一张" in " ".join(out["steps"][-2]["problems"])
    node.rules(made_plan({XHS_ITEM: None}, {XHS_ITEM: 1}, [OTHER, coupon(XHS_ITEM, 39900, 4000, N1)], [("", REAL_OK, 0)],
                         items=(XHS_ITEM,), listed_before=[]))
    out = execute(cfg, tmp_path, run=REPAIR, key="c" * 32)
    assert out["outcome"] == "VERIFIED_SUCCESS" and out["created"]["live_price"] == "359"
    node.rules(made_plan({XHS_ITEM: None}, {XHS_ITEM: 1}, [], [("", REAL_OK, 0)], items=(XHS_ITEM,), listed_before=[]))
    out = execute(cfg, tmp_path, run=REPAIR, key="d" * 32)                        # (an empty listing after a good create)
    assert out["outcome"] == "ACCEPTED_UNVERIFIED" and "live_price" not in out["created"]


def test_the_bosss_hand_made_coupon_counts_by_the_plan_and_is_never_looked_for_by_name(node, cfg, tmp_path):
    boss = xhs_coupon(XHS_ITEM, 39900, 4000, coupon_name="老板的券", name="双12直播价", status=3, start=START, end=END)
    run = {**REPAIR, "coupons": {**REPAIR["coupons"], "make": [], "have": [XHS_ITEM]}}
    node.rules(made_plan({XHS_ITEM: 1}, {XHS_ITEM: 1}, [boss], [], items=(XHS_ITEM,)))
    out = execute(cfg, tmp_path, run=run)
    assert out["outcome"] == "VERIFIED_SUCCESS" and creates(node) == [] and "live_price" not in out["created"]
    assert "老板手建的名字不一样时找不到：直播价没核验" in out["steps"][-2]["facts"][0]["value"]
    node.rules(made_plan({XHS_ITEM: 1}, {XHS_ITEM: 1}, [OTHER], [], items=(XHS_ITEM,)))
    out = execute(cfg, tmp_path, run=run, key="a" * 32)                           # (another buyer's: never her price)
    assert out["outcome"] == "VERIFIED_SUCCESS" and "live_price" not in out["created"]


def test_the_coupons_run_on_the_macs_python_3_9():
    """The rule, the window and the approval on macOS's /usr/bin/python3 (the Mac worker loads platforms.py by path)."""
    if not Path("/usr/bin/python3").exists():
        pytest.skip("no /usr/bin/python3")
    script = (
        "import importlib.util\n"
        f"spec = importlib.util.spec_from_file_location('p', {str(ROOT / 'src/prm/platforms.py')!a})\n"
        "p = importlib.util.module_from_spec(spec); spec.loader.exec_module(p)\n"
        f"a = p.check_action({ASK!a})\n"
        f"print(p.coupon_amounts(39900, '9'), p.coupon_window({NOW}) == ({START}, {END}), "
        f"p.check_plan(a, {RUN_C!a})['coupons']['make'][1]['discount'])\n")
    out = __import__("subprocess").run(["/usr/bin/python3", "-c", script], capture_output=True, text=True, timeout=60)
    assert out.returncode == 0, out.stderr
    assert out.stdout.split() == ["(39900,", "4000,", "35900)", "True", "3600"]


# ── the bot (src/prm/service.py) ──────────────────────────────────────────

from test_prm_platform_flow import approve, block, bot, clock, drafted, mac_runs, record  # noqa: E402,F401

FIXED = "老师，直播价设好啦，是 {直播价} 元～"


def coupon_record(outcome="VERIFIED_SUCCESS", step_outcome="VERIFIED_SUCCESS", sent=True, **created):
    rec = record(outcome, **{"invite_code": XHS_INVITE, "item_count": "1", "group_id": XHS_GROUP, **created})
    rec["steps"] = [{"name": "code", "label": "口令", "execute": True, "outcome": "VERIFIED_SUCCESS", "problems": [],
                     "facts": []},
                    {"name": "coupons", "label": "券", "execute": sent, "outcome": step_outcome, "problems": [], "facts": []}]
    return rec


def test_the_repair_needs_no_code_and_its_reply_gets_the_price_read_back(bot):  # noqa: F811
    packet = drafted(bot, preview=block(ASK, run=REPAIR), reply=FIXED)
    shown = bot.prm.snapshot()["pending"][0]["platform"]
    assert [p["name"] for p in shown["placeholders"]] == ["{计划名}", "{计划ID}", "{口令}", "{款数}", "{直播价}"]
    mac_runs(bot, approve(bot, packet), coupon_record(live_price="359"))
    done = bot.prm.store.packet(packet["id"])
    assert done["status"] == "approved" and done["final_text"] == "老师，直播价设好啦，是 359 元～"


def test_a_price_nobody_read_back_never_goes(bot):  # noqa: F811
    code_run = {"steps": ["code"], "group_id": XHS_GROUP, "buyer_id": XHS_BUYER, "name": ONE,
                "items": [{"item_id": XHS_ITEM, "rate": "25"}]}
    plain = drafted(bot, preview=block(ASK, run=code_run), reply=FIXED)
    out = bot.prm.decide(plain["id"], "execute")
    assert not out["ok"] and "{直播价}" in out["error"] and "{口令}" in out["error"]      # (no coupons: no price, no code)
    two = drafted(bot, preview=block(ASK, run=RUN_C), reply="老师，口令是 {口令}，直播价 {直播价} 元")
    out = bot.prm.decide(two["id"], "execute")
    assert not out["ok"] and "她的计划有 2 款：{直播价} 只有一款时才有值" in out["error"]
    packet = drafted(bot, preview=block(ASK, run=REPAIR), reply=FIXED)
    mac_runs(bot, approve(bot, packet), coupon_record())                                # (verified, no price read)
    held = bot.prm.store.packet(packet["id"])
    assert held["status"] == "failed" and "{直播价}" in held["error"] and "没有自动发出" in held["error"]


def test_coupons_not_all_verified_say_the_code_was_read(bot):  # noqa: F811
    packet = drafted(bot, preview=block(ASK, run=RUN_C), reply="老师，口令是 {口令}，直播价也设好了～")
    rec = coupon_record("PARTIAL", "PARTIAL", plan_name=NAME)
    rec["problems"] = ["直播价券：2 款里建好 1 款、本来就有 0 款；1 款没有核验过的券：测试买手-药盒帽-9折（没建成）"]
    mac_runs(bot, approve(bot, packet), rec)
    red = bot.prm.store.packet(packet["id"])
    assert red["status"] == "failed" and red["error"].startswith(f"定向计划「{NAME}」的口令读到了，但直播价券没有全部核验成功")
    assert "不会再建第二张" in red["error"] and "药盒帽" in red["error"]


def test_a_plan_verified_before_does_not_stop_its_coupons_repair(bot):  # noqa: F811
    old = {"steps": ["create", "code"], "buyer_id": XHS_BUYER, "name": ONE, "items": [{"item_id": XHS_ITEM, "rate": "25"}]}
    first = drafted(bot, preview=block(ASK, run=old), reply="老师，口令是 {口令}")
    mac_runs(bot, approve(bot, first), record(invite_code=XHS_INVITE, item_count="1", group_id=XHS_GROUP))
    repair = drafted(bot, preview=block(ASK, run=REPAIR), reply=FIXED)
    approve(bot, repair)                                                         # (not 「已经开过了」)
    running = bot.relay.next_job(0, ("prm",))                                    # (the Mac has it now)
    again = drafted(bot, preview=block(ASK, run=REPAIR), reply=FIXED)
    out = bot.prm.decide(again["id"], "execute")
    assert not out["ok"] and "直播价券" in out["error"] and "正在执行" in out["error"]
    rec = {**coupon_record("INDETERMINATE", "INDETERMINATE"), "key": running["meta"]["key"]}   # (one may be there unseen)
    assert bot.relay.finish(running["id"], {"ok": True, "text": json.dumps(rec, ensure_ascii=False), "duration_s": 9})
    bot.relay.tick()
    out = bot.prm.decide(again["id"], "execute")
    assert not out["ok"] and "结果不确定" in out["error"]
    for alert in bot.prm.snapshot()["platform_alerts"]:
        assert bot.prm.decide(alert["id"], "ack")["ok"]
    assert bot.prm.decide(again["id"], "execute")["ok"]
    assert platforms.PLAN_COUPON_FEATURE in bot.relay.features
