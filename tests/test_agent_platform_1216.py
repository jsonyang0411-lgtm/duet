"""2026-12-16: two platform actions the assistant may propose.

* 小红书 换券 (xhs.coupon_replace: her plan's 买手专属券 ended and made again at the price of now): each new coupon is a
  target by its amounts, so a later 换券 to other amounts (the 单品直降 over) is not 「同一件事已经做过了」;
* 抖店 大促补报名 (dy.campaign_apply: a 渠道品 made before into the 大促 set on this computer): one target per 渠道品 and
  大促, its card named by the 渠道品.

Neither is in the auto-execute list.  Every name, number and id is invented."""

import json

from platform_fakes import XHS_ITEM, XHS_ITEM2
from test_agent_writes_platform import _canned, env, node  # noqa: F401  (``env``, ``node``: the fixtures)

from src.agent import kinds
from src.agent import settings as agent_settings

WHO = "xhs_creator_01"
ASKED = {"action": "xhs.coupon_replace", "creator_platform_id": WHO}


def replace_run(*make):
    return {"steps": ["replace"], "buyer_id": "buyer-test-01", "group_id": "77001", "name": "达人合作测试计划",
            "coupons": {"nick": "测试", "ratio": "9", "start": 0, "end": 0, "have": [], "skip": [], "old": [],
                        "make": [{"item_id": i, "price": p, "discount": d, "name": f"测试-帽{n}-9折"}
                                 for n, (i, p, d) in enumerate(make)]}}


def test_the_action_is_offered_with_her_number_and_one_item_at_most(env):  # noqa: F811
    assert "xhs.coupon_replace" in kinds.PLATFORM_ACTIONS
    tool = env.registry.get("propose_platform_action")
    assert "xhs.coupon_replace" in tool.schema["properties"]["action"]["enum"]
    assert "xhs.coupon_replace 小红书换券" in tool.about
    out = env.call("propose_platform_action", {**ASKED, "commission_rate": 25})
    assert out.error and "commission_rate" in out.text and env.rows() == []
    assert "xhs.coupon_replace" not in agent_settings.AUTONOMY_DEFAULTS["allow_auto_platform"]["actions"]


def test_both_are_the_assistants_and_the_old_bots_schema_keeps_its_choices(env):  # noqa: F811
    platforms = env.platforms
    assert set(platforms.AGENT_ACTIONS) == {platforms.CAMPAIGN_APPLY, platforms.COUPON_REPLACE} <= set(kinds.PLATFORM_ACTIONS)
    assert not set(platforms.AGENT_ACTIONS) & set(platforms.ACTION_SCHEMA["properties"]["action"]["enum"])
    assert not set(platforms.AGENT_ACTIONS) & set(agent_settings.AUTONOMY_DEFAULTS["allow_auto_platform"]["actions"])


def test_a_card_targets_each_new_coupon_by_its_amounts(env, monkeypatch):  # noqa: F811
    _canned(env, monkeypatch, ASKED, replace_run((XHS_ITEM, 33900, 3400), (XHS_ITEM2, 30500, 3100)),
            env.platforms.record("VERIFIED_SUCCESS"))
    out = env.call("propose_platform_action", ASKED)
    assert not out.error, out.text
    (row,) = env.rows()
    assert json.loads(row["targets"]) == [f"platform|xhs.coupon_replace|{XHS_ITEM}:33900-3400|{WHO}",
                                          f"platform|xhs.coupon_replace|{XHS_ITEM2}:30500-3100|{WHO}"]


def test_a_later_replace_to_other_amounts_is_not_the_same_thing(env, monkeypatch):  # noqa: F811
    _canned(env, monkeypatch, ASKED, replace_run((XHS_ITEM, 33900, 3400)), env.platforms.record("VERIFIED_SUCCESS"))
    assert not env.call("propose_platform_action", ASKED).error
    env.proposals.operator_line("s1", "执行 1")
    assert env.rows()[0]["state"] == "done"
    _canned(env, monkeypatch, ASKED, replace_run((XHS_ITEM, 39900, 4000)), env.platforms.record("VERIFIED_SUCCESS"))
    assert not env.call("propose_platform_action", ASKED).error            # (the activity over: back to the list price)
    env.proposals.operator_line("s1", "执行 2")
    assert env.rows()[1]["state"] == "done"
    _canned(env, monkeypatch, ASKED, replace_run((XHS_ITEM, 39900, 4000)), env.platforms.record("VERIFIED_SUCCESS"))
    assert not env.call("propose_platform_action", ASKED).error
    told = env.proposals.operator_line("s1", "执行 3")
    assert env.rows()[2]["state"] != "done" and "同一件事已经做过了" in str(told)


APPLY = {"action": "dy.campaign_apply", "channel_id": "7200000000000001", "creator_platform_id": "5100000000000002"}


def test_a_campaign_card_is_named_by_its_channel_product_and_targets_it_once(env, monkeypatch):  # noqa: F811
    assert "dy.campaign_apply" in kinds.PLATFORM_ACTIONS
    assert "dy.campaign_apply" not in agent_settings.AUTONOMY_DEFAULTS["allow_auto_platform"]["actions"]
    tool = env.registry.get("propose_platform_action")
    assert "channel_id" in tool.schema["properties"] and "dy.campaign_apply 把已有的渠道品补报进" in tool.about
    _canned(env, monkeypatch, APPLY, {"steps": ["campaign"], "campaign": {"id": "3700000000000000001", "discount": 15}},
            env.platforms.record("VERIFIED_SUCCESS"))
    out = env.call("propose_platform_action", APPLY)
    assert not out.error, out.text
    (row,) = env.rows()
    assert json.loads(row["targets"]) == ["platform|dy.campaign_apply|7200000000000001|3700000000000000001"]
    assert "渠道品 …0001" in row["title"] and "达人 …0002" in row["title"]
    out = env.call("propose_platform_action", {**APPLY, "item_id": "3000000000000000101"})
    assert out.error and "item_id" in out.text
