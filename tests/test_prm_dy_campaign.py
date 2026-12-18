"""抖店 大促报名 (2026-12-16): while the boss's 大促 runs (``platforms.dy_campaign``: the 活动广场 promotion's id, its 立减
and its end), a new 渠道品 is registered into it in the same approval once it is made and bound
(`fxg campaign-apply --type channel --products <channel id> --discount <n>`: previewed, again after a wait while it is not
listed yet, then sent once).  Those steps are aside: the link is made and bound whatever they say.  A 渠道品 made before
is registered by dy.campaign_apply.  Against a fake ``node`` (tests/platform_fakes.py); every id is invented."""

import pytest

from src.prm import platforms

from platform_fakes import (
    DY_CHANNEL, DY_ITEM2, DY_LINK, DY_UID, FakeNode, catalog, dy_bind_done, dy_bind_preview, dy_create_done, dy_result,
    dy_row, rule,
)
from test_prm_platforms import HAT, HAT_RUN, hat_rules

CAMPAIGN_ID = "3700000000000000001"
UNTIL = "2026-12-31T23:59:59+08:00"
UNTIL_AT = 1798732799
CAMP = {"id": CAMPAIGN_ID, "discount": 15, "until": UNTIL, "name": "测试大促"}
WANT = {"id": CAMPAIGN_ID, "discount": 15}
APPLY = {"action": "dy.campaign_apply", "channel_id": DY_CHANNEL, "creator_platform_id": DY_UID}
KEY = "c" * 32


@pytest.fixture
def node(tmp_path, monkeypatch):
    monkeypatch.setattr(platforms, "_wx_clock", lambda: UNTIL_AT - 86400)        # (the 大促 runs)
    monkeypatch.setattr(platforms, "_dy_sleep", lambda s: None)
    return FakeNode(tmp_path / "mac", monkeypatch)


@pytest.fixture
def cfg(node):
    return platforms.config(node.settings(dy_campaign=CAMP))


def campaign_answer(outcome="PREVIEW", *, executed=False, unlocated=False, blocked=False, state=None, detail=""):
    """What `dy fxg campaign-apply --id … --type channel --products <channel id> --discount 15 [--execute]` prints."""
    row = dy_row(DY_CHANNEL, outcome, detail, targetKind="product_channel_id", currentValue="not registered",
                 desiredValue="registered", unlocated=unlocated, blocked=blocked)
    product = {"channelId": DY_CHANNEL, "mainProductId": DY_ITEM2, "title": "测试帽子", "mainProductStatus": 0,
               "skus": [{"skuId": "3100000000000000202", "originalPrice": 28300, "defaultApplyPrice": 28300,
                         "estimatePrice": 24055, "estimatePriceChecked": 24055, "mainPrice": 31500}]}
    if state:
        product["registration"] = {"state": state}
    return dy_result("campaign-apply", [row], executed=executed,
                     activity={"id": CAMPAIGN_ID, "name": "测试大促活动", "isLong": True},
                     discount={"percent": 15, "value": "1500", "display": "15%", "range": {"min": 15, "max": 50}},
                     products=[product])


def campaign(node, *previews, done=None, exit=0):
    """The previews of campaign-apply in turn (the last answers every later one), then its execution."""
    rules = [rule(["campaign-apply"], answer, execute=False, max=1) for answer in previews[:-1]]
    rules.append(rule(["campaign-apply"], previews[-1], execute=False))
    if done is not None:
        rules.append(rule(["campaign-apply"], done, execute=True, exit=exit))
    return rules


def bound_and_made(*more):
    return hat_rules(rule(["channel-goods-create"], dy_create_done(item=DY_ITEM2), execute=True, agreement=True),
                     rule(["channel-goods-bind"], dy_bind_preview(), execute=False),
                     rule(["channel-goods-bind"], dy_bind_done(), execute=True), *more)


def execute(cfg, raw, plan, tmp_path):
    return platforms.execute(raw, cfg, plan=plan, key=KEY, ledger=tmp_path / "ledger", catalog=catalog(),
                             context={"packet_id": 3})


def calls(node, *needles):
    return [c["argv"] for c in node.calls() if all(n in c["argv"] for n in needles)]


# ── the setting ───────────────────────────────────────────────────────────

def test_the_setting_is_checked_and_off_unless_written(node):
    off = platforms.config(node.settings())["dy_campaign"]
    assert off["id"] == "" and off["problems"] == [] and platforms.dy_campaign(platforms.config(node.settings())) is None
    got = platforms.config(node.settings(dy_campaign=CAMP))["dy_campaign"]
    assert (got["id"], got["discount"], got["until"], got["name"], got["problems"]) == (CAMPAIGN_ID, 15, UNTIL_AT, "测试大促", [])
    assert got["waits"] == platforms.DY_CAMPAIGN_WAITS
    for bad, words in (({**CAMP, "id": "12a"}, "活动的 ID"), ({**CAMP, "discount": 60}, "1–50 的整数"),
                       ({**CAMP, "discount": "15"}, "1–50 的整数"), ({**CAMP, "until": ""}, "活动结束的时间"),
                       ({**CAMP, "percent": 15}, "不认识这些键"), ({**CAMP, "waits": [500]}, "秒数的列表"),
                       ({**CAMP, "name": "x" * 31}, "1–30 个字")):
        assert words in " ".join(platforms.dy_campaign_of(bad)["problems"]), bad
    # (a Mac whose floor is 0.9: never more than 10 % off)
    assert "1–10 的整数" in " ".join(platforms.dy_campaign_of(CAMP, {"min_price_ratio": 0.9})["problems"])


def test_the_campaign_counts_only_until_its_end(node):
    cfg = platforms.config(node.settings(dy_campaign=CAMP))
    assert platforms.dy_campaign(cfg, now=UNTIL_AT)["id"] == CAMPAIGN_ID
    assert platforms.dy_campaign(cfg, now=UNTIL_AT + 1) is None


# ── a new 渠道品, in the same approval ─────────────────────────────────────

def test_the_preview_of_a_channel_product_says_the_campaign_and_carries_it(node, cfg):
    node.rules(hat_rules())
    block = platforms.preview(HAT, cfg, catalog=catalog(), context={})
    assert block["verdict"] == "ready", block["problems"]
    assert block["run"] == {**HAT_RUN, "campaign": WANT}
    said = {f["label"]: f["value"] for f in block["facts"]}["大促报名"]
    assert "报进「测试大促」" in said and "立减 15%" in said and "报不上不影响她的链接" in said
    after = {f["label"]: f["value"] for f in block["facts"]}["大促到手约"]     # 283 / 261 / 242 × 0.85: the 锁价款 check
    assert "均码黑色 240.55 元" in after and "均码咖啡 221.85 元" in after and "均码米白 205.70 元" in after
    assert "锁价" in after
    assert not calls(node, "campaign-apply")                    # (nothing of it before the 渠道品 is there)


def test_without_a_campaign_or_with_a_bad_one_nothing_is_carried(node):
    node.rules(hat_rules())
    block = platforms.preview(HAT, platforms.config(node.settings()), catalog=catalog(), context={})
    assert block["run"] == HAT_RUN and "大促报名" not in {f["label"] for f in block["facts"]}
    block = platforms.preview(HAT, platforms.config(node.settings(dy_campaign={**CAMP, "discount": 90})),
                              catalog=catalog(), context={})
    assert block["verdict"] == "ready" and block["run"] == HAT_RUN
    assert "大促设置写得不对" in {f["label"]: f["value"] for f in block["facts"]}["大促报名"]


def test_made_and_bound_the_channel_product_is_registered_in_the_same_approval(node, cfg, tmp_path):
    node.rules(bound_and_made(*campaign(node, campaign_answer(),
                                        done=campaign_answer("VERIFIED_SUCCESS", executed=True,
                                                             state="pending review (待审核, status_for_business 3)"))))
    out = execute(cfg, HAT, {**HAT_RUN, "campaign": WANT}, tmp_path)
    assert out["outcome"] == "VERIFIED_SUCCESS", out
    assert out["created"]["link"] == DY_LINK
    assert out["created"]["campaign_apply"] == "已报名「测试大促」（立减 15%）：已提交，等平台审核（最长 48 小时）"
    sent = calls(node, "campaign-apply", "--execute")
    assert sent == [["bin/dy.mjs", "fxg", "campaign-apply", f"--id={CAMPAIGN_ID}", "--type=channel",
                     f"--products={DY_CHANNEL}", "--discount=15", "--execute"]]
    steps = [(s["name"], s["execute"], s.get("aside")) for s in out["steps"]][-2:]
    assert steps == [("campaign", False, True), ("campaign", True, True)]
    assert out["problems"] == []
    assert platforms.check_record({**out, "op": "platform_execute"})["created"]["campaign_apply"].startswith("已报名")


def test_a_channel_product_not_listed_yet_is_previewed_again_after_a_wait(node, cfg, tmp_path, monkeypatch):
    waited = []
    monkeypatch.setattr(platforms, "_dy_sleep", waited.append)
    node.rules(bound_and_made(*campaign(node, campaign_answer(unlocated=True), campaign_answer(),
                                        done=campaign_answer("VERIFIED_SUCCESS", executed=True,
                                                             state="registered (报名成功, status_for_business 8)"))))
    out = execute(cfg, HAT, {**HAT_RUN, "campaign": WANT}, tmp_path)
    assert out["outcome"] == "VERIFIED_SUCCESS", out
    assert waited == [15.0] and len(calls(node, "campaign-apply")) == 3
    assert out["created"]["campaign_apply"] == "已报名「测试大促」（立减 15%）：报名成功"


def test_a_campaign_that_does_not_take_it_leaves_the_link_and_says_why(node, cfg, tmp_path):
    node.rules(bound_and_made(*campaign(node, campaign_answer(unlocated=True))))
    out = execute(cfg, HAT, {**HAT_RUN, "campaign": WANT}, tmp_path)
    assert out["outcome"] == "VERIFIED_SUCCESS", out                 # (the link is made and bound: the reply can go)
    assert out["created"]["link"] == DY_LINK and not calls(node, "campaign-apply", "--execute")
    assert len(calls(node, "campaign-apply")) == 3                   # (the first look and one after each wait)
    said = out["created"]["campaign_apply"]
    assert said.startswith("没报名「测试大促」：这个渠道品还不在活动的待报名里") and "dy.campaign_apply" in said
    assert any("没报名「测试大促」" in p for p in out["problems"])


def test_a_refused_registration_is_said_and_the_approval_still_verified(node, cfg, tmp_path):
    node.rules(bound_and_made(*campaign(node, campaign_answer(),
                                        done=campaign_answer("FAILED", executed=True, detail="the platform said no: 活动已满"),
                                        exit=1)))
    out = execute(cfg, HAT, {**HAT_RUN, "campaign": WANT}, tmp_path)
    assert out["outcome"] == "VERIFIED_SUCCESS", out
    assert out["created"]["campaign_apply"].startswith("没报上「测试大促」") and "活动已满" in out["created"]["campaign_apply"]
    assert platforms.written_state(out) == "verified"


def test_a_campaign_changed_since_the_preview_registers_nothing(node, tmp_path):
    cfg = platforms.config(node.settings(dy_campaign={**CAMP, "discount": 20}))
    node.rules(bound_and_made(*campaign(node, campaign_answer(), done=campaign_answer("VERIFIED_SUCCESS", executed=True))))
    out = execute(cfg, HAT, {**HAT_RUN, "campaign": WANT}, tmp_path)
    assert out["outcome"] == "VERIFIED_SUCCESS" and not calls(node, "campaign-apply")
    assert "大促设置变了" in out["created"]["campaign_apply"]


def test_a_binding_not_done_registers_nothing(node, cfg, tmp_path):
    node.rules(hat_rules(rule(["channel-goods-create"], dy_create_done(item=DY_ITEM2), execute=True, agreement=True),
                         rule(["channel-goods-bind"], dy_bind_preview(blocked=True), execute=False),
                         *campaign(node, campaign_answer(), done=campaign_answer("VERIFIED_SUCCESS", executed=True))))
    out = execute(cfg, HAT, {**HAT_RUN, "campaign": WANT}, tmp_path)
    assert out["outcome"] == "PARTIAL" and not calls(node, "campaign-apply")


def test_an_approval_holds_the_campaign_to_its_form():
    assert platforms.check_plan(HAT, {**HAT_RUN, "campaign": WANT})["campaign"] == WANT
    assert "campaign" not in platforms.check_plan(HAT, HAT_RUN)
    for bad in ({"id": CAMPAIGN_ID}, {**WANT, "discount": 60}, {**WANT, "id": "x1"}, {**WANT, "more": 1}, "15"):
        with pytest.raises(platforms.ActionError):
            platforms.check_plan(HAT, {**HAT_RUN, "campaign": bad})


# ── a 渠道品 made before: dy.campaign_apply ─────────────────────────────────

def test_the_action_names_the_channel_product():
    assert platforms.check_action(APPLY) == APPLY
    assert platforms.check_action({**APPLY, "creator_platform_id": ""}) == {"action": "dy.campaign_apply",
                                                                           "channel_id": DY_CHANNEL}
    for raw, code in (({"action": "dy.campaign_apply"}, "missing_param"), ({**APPLY, "channel_id": "abc"}, "bad_channel"),
                      ({**APPLY, "discount": 20}, "extra_param")):
        with pytest.raises(platforms.ActionError) as e:
            platforms.check_action(raw)
        assert e.value.code == code


def test_its_preview_and_execution(node, cfg, tmp_path):
    node.rules(campaign(node, campaign_answer(), done=campaign_answer("VERIFIED_SUCCESS", executed=True,
                                                                      state="pending review (审核中, status_for_business 4)")))
    block = platforms.preview(APPLY, cfg, catalog=None, context={})
    assert block["verdict"] == "ready", block["problems"]
    assert block["run"] == {"steps": ["campaign"], "campaign": WANT}
    values = " ".join(f["value"] for f in block["facts"] + [f for s in block["steps"] for f in s["facts"]])
    assert "原价 283 元 → 报名价 283 元，预估到手 240.55 元（主品价 315 元）" in values and "立减 15%" in values
    out = execute(cfg, APPLY, block["run"], tmp_path)
    assert out["outcome"] == "VERIFIED_SUCCESS", out
    assert out["created"]["campaign_apply"] == "已报名「测试大促」（立减 15%）：已提交，等平台审核（最长 48 小时）"
    assert len(calls(node, "campaign-apply", "--execute")) == 1


def test_without_a_campaign_set_the_action_is_blocked(node):
    block = platforms.preview(APPLY, platforms.config(node.settings()), catalog=None, context={})
    assert block["verdict"] == "blocked" and "没设大促" in " ".join(block["problems"]) and node.calls() == []


def test_a_channel_product_not_listed_is_blocked_with_what_to_do(node, cfg):
    node.rules(campaign(node, campaign_answer(unlocated=True)))
    block = platforms.preview(APPLY, cfg, catalog=None, context={})
    assert block["verdict"] == "blocked" and "过一会儿再提议 dy.campaign_apply" in " ".join(block["problems"])


def test_a_channel_product_registered_already_is_said_so(node, cfg):
    answer = campaign_answer(blocked=True, detail="blocked (not in 待报名); nothing would be sent for it")
    answer["items"][0]["currentValue"] = "applied (is_applied)"
    node.rules(campaign(node, answer))
    block = platforms.preview(APPLY, cfg, catalog=None, context={})
    assert block["verdict"] == "blocked" and "已经报过这个大促了" in " ".join(block["problems"])
