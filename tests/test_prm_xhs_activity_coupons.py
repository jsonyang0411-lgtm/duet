"""小红书 直播价券 on the 单品直降 price (2026-12-16): while ``platforms.xhs_price_activity`` runs, a 口令's coupon is made
on the item's activity price (read with the CLI's guarded read query, `xhs probe … search-signup-target`), not on the
list price that no buyer pays then; an item whose activity price cannot be settled gets no coupon (the boss is asked),
a read that fails stops the coupons' preview, and the execution makes nothing whose price changed since.  Against a fake
``node`` (tests/platform_fakes.py); every name, number and id is invented."""

import json

import pytest

from src.prm import platforms

from platform_fakes import (
    JST_UID, XHS_ITEM, XHS_ITEM2, XHS_SUB_ACTIVITY, FakeNode, rule, xhs_api_answer, xhs_catalog, xhs_item_prices,
    xhs_signup_answer, xhs_sku_of,
)
from test_prm_xhs_plan import ASK, found, texts
from test_prm_xhs_plan_coupons import (
    CNAME, END, N1, N2, NOW, RUN_C, START, coupon, creates, execute, facts, made_plan,
)

UNTIL = "2026-12-25T23:59:59+08:00"
UNTIL_AT = 1798214399
ACTIVITY = {"sub_activity_id": XHS_SUB_ACTIVITY, "until": UNTIL, "name": "测试单品直降"}
ON = {"nick": "测试买手", "ratio": "9", "start": START, "end": END,
      "make": [{"item_id": XHS_ITEM, "price": 33900, "discount": 3400, "name": N1},
               {"item_id": XHS_ITEM2, "price": 30500, "discount": 3100, "name": N2}], "have": [], "skip": []}


@pytest.fixture
def node(tmp_path, monkeypatch):
    monkeypatch.setattr(platforms, "PLAN_SAMPLES_GAP_SEC", 0)
    monkeypatch.setattr(platforms, "PLAN_SAMPLES_EMPTY_SEC", 0)
    monkeypatch.setattr(platforms, "COUPON_READBACK_GAP_SEC", 0)
    monkeypatch.setattr(platforms, "_wx_clock", lambda: UNTIL_AT - 86400)        # (the activity runs)
    return FakeNode(tmp_path / "mac", monkeypatch)


@pytest.fixture
def cfg(node):
    return platforms.config(node.settings(jst_expect_uid=JST_UID, xhs_plan_coupons=True, xhs_price_activity=ACTIVITY))


def preview(cfg, raw=ASK):
    return platforms.preview(raw, cfg, catalog=xhs_catalog(), context={"party_id": 7, "coupons": True, "now": NOW})


def prices(*items, skus=None):
    ids = ",".join(i for i, *_ in items)
    return rule(["item", f"--item-id={ids}", "--raw"], xhs_item_prices(*items, skus=skus))


def signup(item, *rows, **kw):
    return rule(["probe", f"--path={platforms.XHS_SIGNUP_PATH}"], xhs_signup_answer(item, *rows, **kw), body=item)


LISTED = prices((XHS_ITEM, 39900, 39900, True), (XHS_ITEM2, 35900, 35900, True))


def probes(node):
    return [c for c in node.calls() if "probe" in c["argv"]]


# ── the setting ───────────────────────────────────────────────────────────

def test_the_setting_is_checked_and_off_unless_written(node):
    assert platforms.config(node.settings())["xhs_price_activity"] == {"id": "", "name": "", "until": None, "problems": []}
    got = platforms.config(node.settings(xhs_price_activity=ACTIVITY))["xhs_price_activity"]
    assert got == {"id": XHS_SUB_ACTIVITY, "name": "测试单品直降", "until": UNTIL_AT, "problems": []}
    assert platforms.xhs_price_activity_of({**ACTIVITY, "until": "2026-12-25"})["until"] == UNTIL_AT
    for bad, words in (({**ACTIVITY, "sub_activity_id": "123"}, "24 位 ID"), ({**ACTIVITY, "until": ""}, "活动结束的时间"),
                       ({**ACTIVITY, "until": "下周"}, "活动结束的时间"), ({**ACTIVITY, "percent": 15}, "不认识这些键"),
                       ({**ACTIVITY, "name": "x" * 31}, "1–30 个字"), ("6b00", "要是一个对象")):
        assert words in " ".join(platforms.xhs_price_activity_of(bad)["problems"]), bad


def test_the_activity_counts_only_until_its_end(node):
    cfg = platforms.config(node.settings(xhs_price_activity=ACTIVITY))
    assert platforms.xhs_price_activity(cfg, now=UNTIL_AT)["id"] == XHS_SUB_ACTIVITY
    assert platforms.xhs_price_activity(cfg, now=UNTIL_AT + 1) is None
    bad = platforms.config(node.settings(xhs_price_activity={**ACTIVITY, "sub_activity_id": "x"}))
    assert platforms.xhs_price_activity(bad, now=UNTIL_AT - 10) is None


# ── reading the activity price ─────────────────────────────────────────────

def test_the_answer_is_read_row_by_row_and_only_whole():
    rows = platforms._signup_rows(xhs_signup_answer(XHS_ITEM, (0, 3, 339), (1, 3, 339.5)), XHS_ITEM)
    assert rows == [{"sku": xhs_sku_of(XHS_ITEM, 0), "status": 3, "price": 33900},
                    {"sku": xhs_sku_of(XHS_ITEM, 1), "status": 3, "price": 33950}]
    assert platforms._signup_rows(xhs_signup_answer(XHS_ITEM), XHS_ITEM) == []          # ({"total": 0}, no list)
    assert platforms._signup_rows(xhs_signup_answer(XHS_ITEM2, (0, 3, 305)), XHS_ITEM) == []   # (another item's)
    assert platforms._signup_rows(xhs_signup_answer(XHS_ITEM, (0, 3, 339), total=60), XHS_ITEM) is None   # not whole
    assert platforms._signup_rows(xhs_signup_answer(XHS_ITEM, (0, 3, 339), ok=False), XHS_ITEM) is None
    assert platforms._signup_rows({"executed": False}, XHS_ITEM) is None
    odd = xhs_signup_answer(XHS_ITEM, (0, 3, 339))
    odd["response"]["data"]["targets"][0]["sku_target_info"] = "not json"
    assert platforms._signup_rows(odd, XHS_ITEM) is None
    assert platforms._signup_rows(xhs_signup_answer(XHS_ITEM, (0, 3, "abc")), XHS_ITEM)[0]["price"] is None


@pytest.mark.parametrize("rows, skus, want", [
    ([], None, (39900, "", "", False)),                                              # not in it: the list price
    ([(0, 6, 339)], None, (39900, "", "", False)),                                   # 撤销报名: not in it
    ([(0, 3, 339), (1, 3, 345)], [0, 1], (33900, "", "最低 339、最高 345", True)),
    ([(0, 3, 339), (1, 2, 339)], [0, 1], (None, "待审核", "", False)),
    ([(0, 3, 339)], [0, 1], (None, "2 个 SKU 里只有 1 个", "", False)),
    ([(0, 3, 450)], [0], (None, "比现在的售价 399 元还高", "", False)),
    ([(0, 3, 339)], [], (None, "读不到这款的 SKU", "", False)),
])
def test_an_items_price_in_the_activity(rows, skus, want):
    answer = xhs_signup_answer(XHS_ITEM, *rows)
    price = {"min": 39900, "max": 39900, "skus": None if skus is None else [xhs_sku_of(XHS_ITEM, n) for n in skus]}
    base, why, note, activity = platforms._activity_base(platforms._signup_rows(answer, XHS_ITEM), price)
    assert (base, activity) == (want[0], want[3])
    assert want[1] in why and (want[2] in note if want[2] else note == "")


def test_a_sku_that_cannot_be_sold_is_not_asked_to_be_in_it():
    answer = xhs_item_prices((XHS_ITEM, 39900, 39900, True), skus={XHS_ITEM: [(39900, True), (39900, False)]})
    assert platforms._item_entries(answer, [XHS_ITEM])[XHS_ITEM]["skus"] == [xhs_sku_of(XHS_ITEM, 0)]


# ── the preview ───────────────────────────────────────────────────────────

def test_during_the_activity_each_coupon_is_made_on_the_activity_price(node, cfg):
    node.rules([*found(), LISTED, signup(XHS_ITEM, (0, 3, 339)), signup(XHS_ITEM2, (0, 3, 305))])
    block = preview(cfg)
    assert block["verdict"] == "ready", texts(block)
    assert block["run"]["coupons"] == ON
    assert platforms.check_block(block)["run"]["coupons"] == ON
    said = facts(block)
    assert "活动价 339 元（售价 399） → 满 339 减 34，直播价 305 元" in said["券 1"]
    assert "活动价 305 元（售价 359） → 满 305 减 31，直播价 274 元" in said["券 2"]
    assert "满活动价减到 9 折" in said["直播价券"] and f"券名「{CNAME}」" in said["直播价券"]
    assert "「测试单品直降」到 12-25 23:59" in said["单品直降"] and "xhs.coupon_replace" in said["单品直降"]
    asked = probes(node)
    assert len(asked) == 2 and all("--execute" in c["argv"] and "--method=POST" in c["argv"] for c in asked)
    assert asked[0]["body"] == {"sub_activity_id": XHS_SUB_ACTIVITY, "page": 1, "per_page": 50, "target_status_list": [],
                                "keyword": XHS_ITEM, "keyword_type": "item"}
    assert asked[0]["body_mode"] == "0o600"
    assert not [c for c in node.calls() if "--execute" in c["argv"] and "probe" not in c["argv"]]   # (nothing written)


def test_an_item_not_in_the_activity_keeps_its_list_price(node, cfg):
    node.rules([*found(), LISTED, signup(XHS_ITEM, (0, 3, 339)), signup(XHS_ITEM2)])
    block = preview(cfg)
    make = block["run"]["coupons"]["make"]
    assert make[0]["price"] == 33900 and make[1] == {"item_id": XHS_ITEM2, "price": 35900, "discount": 3600, "name": N2}
    said = facts(block)
    assert "售价 359 元 → 满 359 减 36" in said["券 2"] and "单品直降期间按活动价" in said["直播价券"]


@pytest.mark.parametrize("rows, skus, words", [
    ([(0, 2, 305)], None, "活动里有 SKU 是「待审核」"),
    ([(0, 3, 305)], {XHS_ITEM2: [(35900, True), (35900, True)]}, "2 个 SKU 里只有 1 个在活动里"),
], ids=["waiting", "some-skus"])
def test_an_item_whose_activity_price_is_not_settled_gets_none_and_the_boss_is_asked(node, cfg, rows, skus, words):
    node.rules([*found(), prices((XHS_ITEM, 39900, 39900, True), (XHS_ITEM2, 35900, 35900, True), skus=skus),
                signup(XHS_ITEM, (0, 3, 339)), signup(XHS_ITEM2, *rows)])
    block = preview(cfg)
    assert block["verdict"] == "ready", texts(block)
    spec = block["run"]["coupons"]
    assert [e["item_id"] for e in spec["make"]] == [XHS_ITEM]
    assert spec["skip"][0]["item_id"] == XHS_ITEM2 and words in spec["skip"][0]["why"]
    assert "请店主看一下" in spec["skip"][0]["why"] and "回复不会自动发出" in facts(block)["直播价券（注意）"]


def test_an_activity_price_not_read_stops_the_preview(node, cfg):
    node.rules([*found(), LISTED, rule(["probe"], {}, exit=77, stderr="[SESSION_EXPIRED] HTTP 401\n")])
    block = preview(cfg)
    assert block["verdict"] == "login" and "在「测试单品直降」里的活动价没读成" in texts(block) and block["run"] == {}


def test_a_setting_written_wrong_stops_the_coupons_never_the_list_price(node):
    cfg = platforms.config(node.settings(jst_expect_uid=JST_UID, xhs_plan_coupons=True,
                                         xhs_price_activity={**ACTIVITY, "until": "过了双十二"}))
    node.rules([*found(), LISTED])
    block = preview(cfg)
    assert block["verdict"] == "error" and "单品直降设置写得不对" in texts(block) and not probes(node)


def test_after_its_end_the_coupons_are_on_the_list_price_again(node, cfg, monkeypatch):
    monkeypatch.setattr(platforms, "_wx_clock", lambda: UNTIL_AT + 60)
    node.rules([*found(), LISTED])
    block = preview(cfg)
    assert [e["price"] for e in block["run"]["coupons"]["make"]] == [39900, 35900] and not probes(node)
    assert "单品直降" not in facts(block)


# ── the execution ─────────────────────────────────────────────────────────

RUN = {**RUN_C, "coupons": ON}


def test_approved_the_coupons_are_made_on_the_activity_price_read_again(node, cfg, tmp_path):
    node.rules([*made_plan({}, {XHS_ITEM: 1, XHS_ITEM2: 1},
                           [coupon(XHS_ITEM, 33900, 3400, N1), coupon(XHS_ITEM2, 30500, 3100, N2)],
                           [("", xhs_api_answer(), 0)]),
                signup(XHS_ITEM, (0, 3, 339)), signup(XHS_ITEM2, (0, 3, 305))])
    out = execute(cfg, tmp_path, run=RUN)
    assert out["outcome"] == "VERIFIED_SUCCESS", out["problems"]
    sent = [c["body"]["coupons"][0]["grads"][0] for c in creates(node)]
    assert sent == [{"threshold": 33900, "discount": 3400}, {"threshold": 30500, "discount": 3100}]
    assert len(probes(node)) == 2


def test_an_activity_price_changed_since_the_preview_makes_nothing_for_it(node, cfg, tmp_path):
    node.rules([*made_plan({}, {XHS_ITEM: 1, XHS_ITEM2: 0}, [coupon(XHS_ITEM, 33900, 3400, N1)],
                           [("", xhs_api_answer(), 0)]),
                signup(XHS_ITEM, (0, 3, 339)), signup(XHS_ITEM2, (0, 3, 299))])
    out = execute(cfg, tmp_path, run=RUN)
    assert len(creates(node)) == 1 and creates(node)[0]["body"]["target_id"] == XHS_ITEM
    said = json.dumps(out, ensure_ascii=False)
    assert "价格变了（预览时按 305 元，现在活动价 299 元）" in said and "点「重新预览」" in said
    assert out["outcome"] != "VERIFIED_SUCCESS"


def test_an_activity_price_not_read_before_the_creates_sends_none(node, cfg, tmp_path):
    node.rules([*made_plan({}, {}, [], []), rule(["probe"], {}, exit=1, stderr="[OUTCOME_UNKNOWN] no answer\n")])
    out = execute(cfg, tmp_path, run=RUN)
    assert creates(node) == [] and "建之前读不到每款的活动价" in json.dumps(out, ensure_ascii=False)
