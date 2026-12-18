"""小红书 换券 (xhs.coupon_replace, 2026-12-16): her plan's 买手专属券 made right at the price of now.  A coupon cannot be
edited once it is 领取中, so the one already right is left alone, a wrong one is ended (`xhs coupon-end --template-id …
--execute`) and only then its new one made: never two of hers at once, never one ended unless its new one can be made.
An item the plan counts coupons of that are not all found as hers is not touched.  Against a fake ``node``
(tests/platform_fakes.py); every name, number and id is invented."""

import json

import pytest

from src.prm import platforms

from platform_fakes import (
    JST_UID, XHS_BUYER, XHS_BUYER as BUYER, XHS_GROUP, XHS_GROUP2, XHS_ITEM, XHS_ITEM2, XHS_NO, XHS_SUB_ACTIVITY,
    FakeNode, rule, xhs_api_answer, xhs_buyers, xhs_catalog, xhs_coupon, xhs_coupons, xhs_group_row, xhs_group_view,
    xhs_groups, xhs_item_prices, xhs_signup_answer,
)
from test_prm_xhs_plan import texts
from test_prm_xhs_plan_coupons import CNAME, END, N1, N2, NICK, NOW, START

ASK = {"action": "xhs.coupon_replace", "creator_platform_id": XHS_NO}
PLAN = "她的计划 2款"
OLD1, OLD2, OK2, NEW1, NEW2 = "TOLD000001", "TOLD000002", "TOK0000002", "TNEW000001", "TNEW000002"
MONTH = 30 * 86400
KEY = "f" * 32
SPEC = {"nick": NICK, "ratio": "9", "start": START, "end": END}
RUN1 = {"steps": ["replace"], "buyer_id": XHS_BUYER, "group_id": XHS_GROUP, "name": PLAN,
        "coupons": {**SPEC, "make": [{"item_id": XHS_ITEM, "price": 39900, "discount": 4000, "name": N1}], "have": [],
                    "skip": [], "old": [{"item_id": XHS_ITEM, "template_id": OLD1, "threshold": 42900, "discount": 4300}]}}
RUN2 = {**RUN1, "coupons": {**RUN1["coupons"],
                            "make": [*RUN1["coupons"]["make"],
                                     {"item_id": XHS_ITEM2, "price": 35900, "discount": 3600, "name": N2}],
                            "old": [*RUN1["coupons"]["old"],
                                    {"item_id": XHS_ITEM2, "template_id": OLD2, "threshold": 38900, "discount": 3900}]}}


@pytest.fixture
def node(tmp_path, monkeypatch):
    monkeypatch.setattr(platforms, "COUPON_READBACK_GAP_SEC", 0)
    return FakeNode(tmp_path / "mac", monkeypatch)


@pytest.fixture
def cfg(node):
    return platforms.config(node.settings(jst_expect_uid=JST_UID, xhs_plan_coupons=True))


def old(item, threshold, discount, name, tid, status=2):
    """A coupon of hers made a month ago (its window a month before a new one's)."""
    return xhs_coupon(item, threshold, discount, coupon_name=CNAME, name=name, status=status, start=START - MONTH,
                      end=END - MONTH, tid=tid)


def new(item, threshold, discount, name, tid, status=2):
    return xhs_coupon(item, threshold, discount, coupon_name=CNAME, name=name, status=status, start=START, end=END, tid=tid)


LISTED = [(XHS_ITEM, 39900, 39900, True), (XHS_ITEM2, 35900, 35900, True)]


def hers(listed, coupons=None, items=(XHS_ITEM, XHS_ITEM2), item_prices=LISTED, groups=None):
    """The read-only answers of a 换券's preview: her buyer, the shop's plans, her plan's rows, her coupons, the prices."""
    items = list(items)
    coupons = {i: 1 for i in items} if coupons is None else coupons
    return [rule([f"--find-buyer={XHS_NO}", "--raw"], xhs_buyers((XHS_BUYER, NICK))),
            rule(["direct-plans", "--all", "--raw"],
                 groups or xhs_groups(xhs_group_row(XHS_GROUP, PLAN, 2, [XHS_BUYER], items))),
            rule([f"--group-id={XHS_GROUP}"], xhs_group_view(XHS_GROUP, PLAN, 2, items, coupons=coupons)),
            rule(["coupons", "--channel=57", f"--name={NICK}", "--all", "--raw"], xhs_coupons(*listed)),
            rule(["item"], xhs_item_prices(*item_prices))]


def preview(cfg, raw=ASK):
    return platforms.preview(raw, cfg, catalog=xhs_catalog(), context={"party_id": 7, "now": NOW})


def facts(block) -> dict:
    return {f["label"]: f["value"] for f in block["facts"]}


def calls(node, word):
    return [c for c in node.calls() if word in c["argv"]]


# ── the action ────────────────────────────────────────────────────────────

def test_the_action_names_her_xiaohongshu_number_and_at_most_one_item():
    assert platforms.check_action(ASK) == ASK
    out = platforms.check_action({**ASK, "item_id": XHS_ITEM, "coupon_discount": "8.5"})
    assert out == {**ASK, "item_id": XHS_ITEM, "coupon_discount": "8.5"}
    assert platforms.check_action(out) == out and platforms.check_action(out, limits=platforms.FORM_LIMITS) == out
    assert "coupon_discount" not in platforms.check_action({**ASK, "coupon_discount": "9"})
    for raw, code in (({**ASK, "creator_platform_id": BUYER}, "bad_creator"),        # (never a 24-letter userId)
                      ({"action": "xhs.coupon_replace"}, "missing_param"),
                      ({**ASK, "item_id": "123"}, "bad_item"), ({**ASK, "coupon_discount": "8"}, "bad_coupon"),
                      ({**ASK, "commission_rate": 25}, "extra_param")):
        with pytest.raises(platforms.ActionError) as e:
            platforms.check_action(raw)
        assert e.value.code == code, raw
    assert platforms.PLANS["xhs.coupon_replace"] == (("replace",),)
    assert platforms.ACTIONS["xhs.coupon_replace"]["link"] is False


# ── the preview ───────────────────────────────────────────────────────────

def test_a_coupon_on_the_old_price_is_planned_to_be_ended_and_made_again_and_a_right_one_kept(node, cfg):
    node.rules(hers([old(XHS_ITEM, 42900, 4300, N1, OLD1), old(XHS_ITEM2, 35900, 3600, N2, OK2)]))
    block = preview(cfg)
    assert block["verdict"] == "ready", texts(block)
    assert block["run"] == {**RUN1, "coupons": {**RUN1["coupons"], "have": [XHS_ITEM2]}}
    got = facts(block)
    assert "先结束她 1 张旧券（结束后不能恢复" in got["换券"] and "再给 1 款各建一张新券" in got["换券"]
    assert "已经对的 1 款不动" in got["换券"]
    assert "满 429 减 43，直播价 386 元，领取中 → 新建「测试买手-贝雷帽-9折」：售价 399 元，满 399 减 40，直播价 359 元" in got["券 1"]
    assert "已经是这张" in got["券 2"] and "满 359 减 36" in got["券 2"] and got["券 2"].endswith("不动")
    assert "换券（注意）" not in got and "单品直降" not in got
    assert not calls(node, "coupon-end") and not calls(node, "api") and not calls(node, "--execute")


def test_every_coupon_already_right_is_nothing_to_do(node, cfg):
    node.rules(hers([old(XHS_ITEM, 39900, 4000, N1, OLD1), old(XHS_ITEM2, 35900, 3600, N2, OK2)]))
    block = preview(cfg)
    assert block["verdict"] == "blocked" and not block["run"]
    assert "不用换：她这几款的券都已经是按现在的价算的" in texts(block)


def test_an_item_without_a_coupon_gets_one_and_one_ended_by_now_is_made_again(node, cfg):
    node.rules(hers([old(XHS_ITEM2, 38900, 3900, N2, OLD2, status=3)], coupons={XHS_ITEM: None, XHS_ITEM2: 1}))
    block = preview(cfg)
    assert block["verdict"] == "ready", texts(block)
    spec = block["run"]["coupons"]
    assert [e["item_id"] for e in spec["make"]] == [XHS_ITEM, XHS_ITEM2] and spec["old"] == [] and spec["have"] == []
    got = facts(block)
    assert got["换券"].startswith("执行时再给 2 款各建一张新券")
    assert "她现在没有这款的券 → 新建" in got["券 1"] and "她现在没有这款的券 → 新建" in got["券 2"]


def test_a_coupon_the_plan_counts_but_not_found_as_hers_is_not_touched(node, cfg):
    # (the boss's hand-made coupons have other names: the search by her nickname does not find them)
    node.rules(hers([old(XHS_ITEM, 42900, 4300, N1, OLD1), old(XHS_ITEM2, 38900, 3900, N2, OLD2)],
                    coupons={XHS_ITEM: 1, XHS_ITEM2: 2}))
    block = preview(cfg)
    assert block["verdict"] == "ready", texts(block)
    spec = block["run"]["coupons"]
    assert [e["item_id"] for e in spec["make"]] == [XHS_ITEM] and [o["template_id"] for o in spec["old"]] == [OLD1]
    assert spec["skip"][0]["item_id"] == XHS_ITEM2 and "算着 2 张券" in spec["skip"][0]["why"]
    assert "老板手建的券名字不一样" in facts(block)["券 2"]
    assert "有 1 款这次不换" in facts(block)["换券（注意）"]


def test_one_item_named_is_the_only_one_looked_at(node, cfg):
    node.rules(hers([old(XHS_ITEM, 42900, 4300, N1, OLD1), old(XHS_ITEM2, 38900, 3900, N2, OLD2)],
                    item_prices=[(XHS_ITEM, 39900, 39900, True)]))
    block = preview(cfg, {**ASK, "item_id": XHS_ITEM})
    assert block["verdict"] == "ready", texts(block)
    assert block["run"] == RUN1
    assert calls(node, "item")[0]["argv"][2] == f"--item-id={XHS_ITEM}"


def test_an_item_not_in_her_plan_or_no_plan_or_two_plans_is_blocked(node, cfg):
    node.rules(hers([], items=(XHS_ITEM2,)))
    block = preview(cfg, {**ASK, "item_id": XHS_ITEM})
    assert block["verdict"] == "blocked" and "ID 尾号 c0d1 不在她的定向计划「她的计划 2款」里" in texts(block)
    node.rules(hers([], groups=xhs_groups()))
    block = preview(cfg)
    assert block["verdict"] == "blocked" and "她没有在跑的定向计划：没有能换的券" in texts(block)
    two = xhs_groups(xhs_group_row(XHS_GROUP, PLAN, 2, [XHS_BUYER], [XHS_ITEM]),
                     xhs_group_row(XHS_GROUP2, "另一个", 2, [XHS_BUYER], [XHS_ITEM2]))
    node.rules(hers([], groups=two))
    block = preview(cfg)
    assert block["verdict"] == "blocked" and "她有 2 个在跑的定向计划" in texts(block)
    assert not calls(node, "coupons")


def test_a_price_below_the_floor_or_not_buyable_is_not_replaced(node, cfg):
    node.rules(hers([old(XHS_ITEM, 42900, 4300, N1, OLD1), old(XHS_ITEM2, 38900, 3900, N2, OLD2)],
                    item_prices=[(XHS_ITEM, 39900, 39900, True), (XHS_ITEM2, 35900, 35900, False)]))
    block = preview(cfg)
    assert block["verdict"] == "ready", texts(block)
    spec = block["run"]["coupons"]
    assert [e["item_id"] for e in spec["make"]] == [XHS_ITEM] and [o["template_id"] for o in spec["old"]] == [OLD1]
    assert "千帆说这款现在不能买" in spec["skip"][0]["why"]


def test_the_switch_off_reads_nothing(node):
    cfg = platforms.config(node.settings(jst_expect_uid=JST_UID))
    node.rules(hers([]))
    block = preview(cfg)
    assert block["verdict"] == "blocked" and "这台电脑没开直播价券" in texts(block)
    assert node.calls() == []


def test_during_a_price_activity_the_new_coupon_is_on_the_activity_price(node, monkeypatch):
    monkeypatch.setattr(platforms, "_wx_clock", lambda: NOW)
    cfg = platforms.config(node.settings(jst_expect_uid=JST_UID, xhs_plan_coupons=True, xhs_price_activity={
        "sub_activity_id": XHS_SUB_ACTIVITY, "until": "2026-12-25T23:59:59+08:00", "name": "测试单品直降"}))
    node.rules([*hers([old(XHS_ITEM, 39900, 4000, N1, OLD1)], item_prices=[(XHS_ITEM, 39900, 39900, True)]),
                rule(["probe"], xhs_signup_answer(XHS_ITEM, (0, 3, 339)), body=XHS_ITEM)])
    block = preview(cfg, {**ASK, "item_id": XHS_ITEM})
    assert block["verdict"] == "ready", texts(block)
    spec = block["run"]["coupons"]
    assert spec["make"] == [{"item_id": XHS_ITEM, "price": 33900, "discount": 3400, "name": N1}]
    assert spec["old"] == [{"item_id": XHS_ITEM, "template_id": OLD1, "threshold": 39900, "discount": 4000}]
    got = facts(block)
    assert "活动价 339 元（售价 399），满 339 减 34，直播价 305 元" in got["券 1"]
    assert "「测试单品直降」到 12-25 23:59" in got["单品直降"] and "活动结束后要再换一次" in got["单品直降"]


# ── what an approval holds ────────────────────────────────────────────────

def test_the_approval_is_held_to_the_rule_and_ends_only_what_gets_a_new_one():
    assert platforms.check_plan(ASK, RUN2)["coupons"]["old"] == RUN2["coupons"]["old"]

    def bad(coupons, action=ASK):
        with pytest.raises(platforms.ActionError) as e:
            platforms.check_plan(action, {**RUN2, "coupons": coupons})
        return str(e.value)

    two = RUN2["coupons"]
    assert "没有要建的新券" in bad({**two, "make": [], "have": [XHS_ITEM, XHS_ITEM2], "old": []})
    assert "不会只结束不建" in bad({**two, "make": two["make"][:1]})
    assert "写了两次" in bad({**two, "old": [two["old"][0], {**two["old"][1], "template_id": OLD1}]})
    assert "模板 ID 不对" in bad({**two, "old": [{**two["old"][0], "template_id": "a b"}]})
    assert "{item_id, template_id, threshold, discount}" in bad({**two, "old": [{**two["old"][0], "extra": 1}]})
    assert "不是 9 折" in bad({**two, "make": [{**two["make"][0], "discount": 5000}, two["make"][1]]})
    assert "只能有这一款" in bad(two, {**ASK, "item_id": XHS_ITEM})
    assert "格式不对" in bad({k: v for k, v in two.items() if k != "old"})


# ── the execution ─────────────────────────────────────────────────────────

def end_answer(outcome="VERIFIED_SUCCESS", tid=OLD1, detail="accepted and every requested field read back"):
    """What ``xhs coupon-end --template-id … --execute`` prints (the CLI's write report)."""
    return {"site": "ark", "object": "coupon-template", "action": "end", "templateId": tid, "executed": True,
            "write": {"id": "coupon.template.end", "risk": "buyer-visible", "undo": None, "validatedLive": False},
            "items": [{"kind": "coupon-end", "id": tid, "outcome": outcome, "detail": detail}],
            "summary": {"overall": outcome, "counts": {outcome: 1}, "wroteToPlatform": outcome != "STATE_CONFLICT"},
            "stopped": None}


def at_execution(before, after, *, items=(XHS_ITEM, XHS_ITEM2), item_prices=LISTED, ends=(), creates=()):
    """The answers of an execution: her plan's rows, her coupons before and after, the prices, each end's answer
    (``ends``: ``[(template id, answer, exit)]``), each create's (``creates``: ``[(body text, answer, exit)]``)."""
    out = [rule([f"--group-id={XHS_GROUP}"], xhs_group_view(XHS_GROUP, PLAN, 2, list(items), coupons={i: 1 for i in items})),
           rule(["coupons", "--channel=57"], xhs_coupons(*before), max=1),
           rule(["coupons", "--channel=57"], xhs_coupons(*after)),
           rule(["item"], xhs_item_prices(*item_prices))]
    out += [rule(["coupon-end", f"--template-id={tid}"], answer, execute=True, exit=code) for tid, answer, code in ends]
    out += [rule(["api"], answer, execute=True, body=text, exit=code) for text, answer, code in creates]
    return out


def execute(cfg, tmp_path, run=RUN1, raw=ASK):
    return platforms.execute(raw, cfg, plan=run, key=KEY, ledger=tmp_path / "ledger", catalog=xhs_catalog(),
                             context={"packet_id": 3})


def written(node):
    return [(c["argv"][1], next((a for a in c["argv"] if a.startswith("--template-id=")), "")) for c in node.calls()
            if "--execute" in c["argv"]]


def test_approved_the_old_coupon_is_ended_then_the_new_one_made_and_read_back(node, cfg, tmp_path):
    node.rules(at_execution([old(XHS_ITEM, 42900, 4300, N1, OLD1)],
                            [old(XHS_ITEM, 42900, 4300, N1, OLD1, status=3), new(XHS_ITEM, 39900, 4000, N1, NEW1)],
                            items=(XHS_ITEM,), item_prices=LISTED[:1],
                            ends=[(OLD1, end_answer(), 0)], creates=[("", xhs_api_answer(), 0)]))
    out = execute(cfg, tmp_path, raw={**ASK, "item_id": XHS_ITEM})
    assert out["outcome"] == "VERIFIED_SUCCESS", out
    assert written(node) == [("coupon-end", f"--template-id={OLD1}"), ("api", "")]   # (ended first, then made)
    body = calls(node, "api")[0]["body"]
    assert body["coupons"][0]["grads"] == [{"threshold": 39900, "discount": 4000}] and body["target_id"] == XHS_ITEM
    assert body["coupons"][0]["name"] == N1 and body["distribution_plan_id"]
    assert [s["name"] for s in out["steps"]] == ["coupon_read", "replace", "coupon_check"]
    assert out["created"]["live_price"] == "359"
    replace = out["steps"][1]
    assert replace["execute"] is True and "换好了，读回核验通过" in replace["facts"][0]["value"]
    assert platforms.written_state(out) == "verified"


def test_a_right_coupon_is_kept_and_read_back_with_the_one_replaced(node, cfg, tmp_path):
    run = {**RUN1, "coupons": {**RUN1["coupons"], "have": [XHS_ITEM2]}}
    node.rules(at_execution([old(XHS_ITEM, 42900, 4300, N1, OLD1), old(XHS_ITEM2, 35900, 3600, N2, OK2)],
                            [old(XHS_ITEM, 42900, 4300, N1, OLD1, status=4), new(XHS_ITEM, 39900, 4000, N1, NEW1),
                             old(XHS_ITEM2, 35900, 3600, N2, OK2)],
                            ends=[(OLD1, end_answer(), 0)], creates=[("", xhs_api_answer(), 0)]))
    out = execute(cfg, tmp_path, run=run)
    assert out["outcome"] == "VERIFIED_SUCCESS", out
    assert written(node) == [("coupon-end", f"--template-id={OLD1}"), ("api", "")]
    values = [f["value"] for f in out["steps"][1]["facts"]]
    assert "本来就对，没动" in values[1] and "live_price" not in out["created"]


def test_an_old_coupon_not_ended_stops_its_item_and_no_new_one_is_made(node, cfg, tmp_path):
    node.rules(at_execution([old(XHS_ITEM, 42900, 4300, N1, OLD1)], [old(XHS_ITEM, 42900, 4300, N1, OLD1)],
                            items=(XHS_ITEM,), item_prices=LISTED[:1],
                            ends=[(OLD1, end_answer("FAILED", detail="the platform said no: 券已被锁定"), 1)]))
    out = execute(cfg, tmp_path)
    assert out["outcome"] == "FAILED", out
    assert written(node) == [("coupon-end", f"--template-id={OLD1}")]
    assert "旧券没结束成（平台没结束：the platform said no: 券已被锁定）：新券没建，免得她同时有两张" in texts(out)
    assert platforms.written_state(out) == "not_done"


def test_an_unclear_end_makes_nothing_and_says_where_to_look(node, cfg, tmp_path):
    node.rules(at_execution([old(XHS_ITEM, 42900, 4300, N1, OLD1)], [old(XHS_ITEM, 42900, 4300, N1, OLD1)],
                            items=(XHS_ITEM,), item_prices=LISTED[:1],
                            ends=[(OLD1, end_answer("INDETERMINATE", detail="no answer"), 1)]))
    out = execute(cfg, tmp_path)
    assert out["outcome"] == "INDETERMINATE", out
    assert not calls(node, "api")
    assert "旧券结束的结果不清楚（no answer）：新券没建；到千帆「买手专属券」看那张旧券结束了没有" in texts(out)


def test_ended_but_the_new_one_refused_is_partial_and_says_she_has_none(node, cfg, tmp_path):
    node.rules(at_execution([old(XHS_ITEM, 42900, 4300, N1, OLD1)], [old(XHS_ITEM, 42900, 4300, N1, OLD1, status=3)],
                            items=(XHS_ITEM,), item_prices=LISTED[:1], ends=[(OLD1, end_answer(), 0)],
                            creates=[("", xhs_api_answer(code=1, success=False, msg="活动太多"), 0)]))
    out = execute(cfg, tmp_path)
    assert out["outcome"] == "PARTIAL", out
    assert "平台没建新券：平台没建：活动太多；旧券已经结束了，她现在这款没有券" in texts(out)
    assert "换券：1 款里建好 0 款" in " ".join(out["problems"])
    assert platforms.written_state(out) == "uncertain"


def test_a_price_or_a_coupon_changed_since_the_preview_touches_nothing(node, cfg, tmp_path):
    node.rules(at_execution([old(XHS_ITEM, 42900, 4300, N1, OLD1), old(XHS_ITEM2, 38900, 3900, N2, OLD2),
                             new(XHS_ITEM2, 35900, 3600, N2, NEW2)], [],
                            item_prices=[(XHS_ITEM, 37900, 37900, True), (XHS_ITEM2, 35900, 35900, True)]))
    out = execute(cfg, tmp_path, run=RUN2)
    assert out["outcome"] == "STATE_CONFLICT", out
    assert written(node) == []
    said = texts(out)
    assert "售价变了（预览时 399 元，现在 379 元）：旧券没动、新券没建；点「重新预览」" in said
    assert "预览以后这款多了一张她的券：旧券没动、新券没建" in said
    assert platforms.written_state(out) == "not_done"


def test_a_login_failure_on_an_end_stops_every_item_after_it(node, cfg, tmp_path):
    node.rules(at_execution([old(XHS_ITEM, 42900, 4300, N1, OLD1), old(XHS_ITEM2, 38900, 3900, N2, OLD2)],
                            [old(XHS_ITEM, 42900, 4300, N1, OLD1), old(XHS_ITEM2, 38900, 3900, N2, OLD2)],
                            ends=[(OLD1, "", 77)]))
    out = execute(cfg, tmp_path, run=RUN2)
    assert out["outcome"] == "FAILED", out
    assert written(node) == [("coupon-end", f"--template-id={OLD1}")]
    assert "没有做：前面一张遇到" in texts(out)


def test_an_end_that_ended_but_hit_a_wall_sends_nothing_more(node, cfg, tmp_path):
    two = {**RUN1, "coupons": {**RUN1["coupons"], "old": [*RUN1["coupons"]["old"],
                                                         {"item_id": XHS_ITEM, "template_id": "TOLD000003",
                                                          "threshold": 42900, "discount": 4300}]}}
    both = [old(XHS_ITEM, 42900, 4300, N1, OLD1), old(XHS_ITEM, 42900, 4300, N1, "TOLD000003")]
    node.rules(at_execution(both, both, items=(XHS_ITEM,), item_prices=LISTED[:1], ends=[(OLD1, end_answer(), 77)]))
    out = execute(cfg, tmp_path, run=two)
    assert written(node) == [("coupon-end", f"--template-id={OLD1}")]          # (not the second end, no create)
    assert out["outcome"] == "PARTIAL", out
    assert "旧券结束了，新券没建：遇到" in texts(out) and "她现在这款没有券" in texts(out)


def test_a_coupon_ended_since_the_preview_is_not_ended_again(node, cfg, tmp_path):
    node.rules(at_execution([old(XHS_ITEM, 42900, 4300, N1, OLD1, status=3)],
                            [old(XHS_ITEM, 42900, 4300, N1, OLD1, status=3), new(XHS_ITEM, 39900, 4000, N1, NEW1)],
                            items=(XHS_ITEM,), item_prices=LISTED[:1], creates=[("", xhs_api_answer(), 0)]))
    out = execute(cfg, tmp_path)
    assert out["outcome"] == "VERIFIED_SUCCESS", out
    assert written(node) == [("api", "")]


def test_the_switch_turned_off_since_the_preview_runs_nothing(node, tmp_path):
    cfg = platforms.config(node.settings(jst_expect_uid=JST_UID))
    out = execute(cfg, tmp_path)
    assert out["outcome"] == "NOT_RUN" and node.calls() == []
    assert "直播价券（platforms.xhs_plan_coupons）现在关着" in " ".join(out["problems"])


@pytest.mark.parametrize("stdout, code, want", [
    (end_answer(), 0, ("ended", False)), (end_answer("NO_CHANGE_NEEDED"), 0, ("ended", False)),
    (end_answer("OBSERVED_DESIRED_STATE"), 1, ("ended", False)), (end_answer("FAILED"), 1, ("not", False)),
    (end_answer("STATE_CONFLICT"), 1, ("not", False)), (end_answer("ACCEPTED_UNVERIFIED"), 1, ("unclear", False)),
    (end_answer("INDETERMINATE"), 1, ("unclear", False)), ("", 77, ("not", True)), ("", 2, ("not", False)),
    ("", 1, ("unclear", False)), ("", None, ("unclear", False)),
])
def test_an_end_is_ended_not_or_unclear(stdout, code, want):
    run = platforms.CliRun(["node", "xhs.mjs", "coupon-end"], code, json.dumps(stdout) if stdout else "", "", 1.0)
    kind, _why, stop = platforms._end_answer(run, stdout or None)
    assert (kind, stop) == want
