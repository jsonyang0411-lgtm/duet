"""物流消息发在她的群里 (PRM_LOGISTICS_GROUP, 2026-11-29; PrmService._reaching ``logistics``, ``_logistics_row``).

The real case: a creator has a private chat with us and her group with us, the bot drafts there; the shipping notice
went to the group, but the 签收后问一句 went to her private chat.  The user: 「物流消息这些提醒也直接发在群里面，不要发到
私信去」.  With the switch on the bot's own shipping notice and 签收后问一句 go to her linked group (one the bot drafts in,
at most PRM_BOSS_GROUP_MAX members, never a read-only 三方群; the one with the latest line of her side, else the newest)
even when she has a private chat; what else the bot starts (补发货盘, 做手卡, 开场白, a 专属佣金 step) stays as before;
no such group: her private chat, as before.  Off: as before (tests/test_prm_reach_last_spoke.py).

The backend is test_group_link's fake (her team's group: her, her 商务, a colleague, us; linked by hand); the relay and
the PRM service are real.  Every name, id and number is made up.
"""

import os
import time
from unittest.mock import patch

import pytest

from test_group_link import BIG, GROUP, GROUP_NAME, gmsg, job_of, linked, setup as link_setup
from test_prm import CREATOR, Clock, draft
from test_prm_reach_last_spoke import group_then_private, meta_of, quiet, ship, stop

from src.prm import boss_groups as bg
from src.prm.service import SETTLE_SEC


@pytest.fixture
def clock():
    return Clock(time.mktime((2026, 11, 29, 11, 0, 0, 0, 0, -1)))


def setup(clock, tmp_path, on=True, **prm):
    """test_group_link's bot, PRM_LOGISTICS_GROUP on (``on``); the group linked to her (小美, CREATOR)."""
    b = link_setup(clock, tmp_path, **({"prm_logistics_group": "on"} if on else {}), **prm)
    linked(b, member=1)
    b.party = b.prm.store.party_by_wxid(CREATOR)
    b.deal_id = b.prm.store.boss_group(GROUP)["deal_id"]
    return b


def signed(b):
    """The 签收后问一句's draft job."""
    return b.relay.store.get(b.prm._ask_signed_hello({"order_no": "YP0000000001", "signed_at": b.clock.now - 600},
                                                     b.prm.store.deal(b.deal_id), b.party, b.clock.now))


def others(b):
    """What else the bot starts itself: 补发货盘, 做手卡, 写开场白, a 专属佣金 step."""
    return {
        "huopan": lambda: b.prm.ask_huopan(b.deal_id)["job"],
        "handcards": lambda: b.prm.ask_handcards(b.deal_id, None)["job"],
        "opening": lambda: b.prm.ask_opening(b.deal_id)["job"],
        "step": lambda: b.prm._dispatch_step(b.prm.store.deal(b.deal_id), b.party, "签收了：开专属佣金", None, True,
                                             b.clock.now),
    }


# ── the setting ───────────────────────────────────────────────────────────

def test_the_switch_is_off_by_default_and_only_off_or_on():
    from src.config import BotConfig, _validate_config, load_config

    assert BotConfig().prm_logistics_group == "off"
    for env, want in (({}, "off"), ({"PRM_LOGISTICS_GROUP": "on"}, "on"), ({"PRM_LOGISTICS_GROUP": "yes"}, "on"),
                      ({"PRM_LOGISTICS_GROUP": "0"}, "off")):
        with patch.dict(os.environ, env, clear=True):
            assert load_config().prm_logistics_group == want, env
    _validate_config({"prm_logistics_group": "on"})
    with pytest.raises(RuntimeError, match="PRM_LOGISTICS_GROUP must be off or on"):
        _validate_config({"prm_logistics_group": "maybe"})


def test_the_setting_is_shown_after_the_groups_auto_all_off_by_default():
    from src.web import advanced_config as adv

    prm = next(g for g in adv.GROUPS if g["id"] == "prm")
    keys = [f["key"] for f in prm["fields"]]
    assert keys.index("PRM_LOGISTICS_GROUP") == keys.index("PRM_GROUPS_AUTO_ALL") + 1
    assert keys.index("PRM_BOSS_DM") == keys.index("PRM_LOGISTICS_GROUP") + 1
    field = prm["fields"][keys.index("PRM_LOGISTICS_GROUP")]
    assert (field["type"], field["default"]) == ("onoff", "off")
    assert [r["key"] for r in field["requires"]] == ["PRM_COPILOT"]
    assert adv.check_value("PRM_LOGISTICS_GROUP", "maybe") and not adv.check_value("PRM_LOGISTICS_GROUP", "on")


# ── on: the shipping notice and 签收后问一句 go to her group ─────────────────

def test_the_shipping_notice_goes_to_her_group_though_she_wrote_last_in_private(clock, tmp_path):
    b = setup(clock, tmp_path)
    try:
        group_then_private(b)                                         # (her latest line: her private chat)
        assert b.prm._private_known(b.party)
        notice = ship(b)
        assert notice["chat_id"] == GROUP
        assert (notice["meta"]["channel"], notice["meta"]["group_manual"], notice["meta"]["reach"]) == (
            "group", True, "logistics")
        pending = next(p for p in b.prm.snapshot()["pending"] if p["id"] == notice["id"])
        assert (pending["channel"], pending["reach"], pending["group_name"]) == ("group", "logistics", GROUP_NAME)
        text = b.prm.wechat_review._notice(notice, log=False)[0]
        assert "（物流消息发在她的群里，不发私聊）" in text and "发在群里，不是她的私聊" in text
        assert "她那边最近是在这个群里说的话" not in text
        assert b.prm.decide(notice["id"], "send")["ok"]
        b.prm.send_approved()
        assert [chat for chat, _ in b.texts] == [GROUP] and "SF1234567890" in b.texts[-1][1]
    finally:
        stop(b)


def test_the_signed_hello_goes_to_her_group_and_what_else_the_bot_starts_stays_as_before(clock, tmp_path):
    b = setup(clock, tmp_path, prm_handcards="on")
    try:
        group_then_private(b)
        for kind, ask in others(b).items():                          # (her latest line in private: as before)
            job = b.relay.store.get(ask())
            assert job["chat_id"] == CREATOR and "channel" not in meta_of(job) and "reach" not in meta_of(job), kind
            assert b.relay.store.cancel_if_pending(job["id"], b.clock.now), kind
        job = signed(b)
        meta = meta_of(job)
        assert job["chat_id"] == GROUP
        assert (meta["channel"], meta["reach"], meta["group"]["name"], meta["group"]["manual"]) == (
            "group", "logistics", GROUP_NAME, True)
        b.clock.now += SETTLE_SEC + 1
        assert b.relay.next_job(0, ("prm",))["id"] == job["id"]
        b.finish(job["id"], draft(message_kind="other", reply_draft="老师，样品显示已经签收啦～戴着还合适吗？", slots={},
                                  stage_proposal="", reason="签收后问一句"))
        packet = b.prm.store.packet_for_job(job["id"])
        assert (packet["chat_id"], packet["meta"]["reach"], packet["status"]) == (GROUP, "logistics", "pending")
        assert b.prm.decide(packet["id"], "send")["ok"]
        b.prm.send_approved()
        assert b.texts == [(GROUP, "老师，样品显示已经签收啦～戴着还合适吗？")]
    finally:
        stop(b)


def test_with_two_groups_it_goes_where_her_side_last_spoke_else_the_newest(clock, tmp_path):
    b = setup(clock, tmp_path, prm_boss_group_max=20)
    try:
        b.clock.now += 60
        b.say("接群")
        b.say("接群 品牌测试大群")
        assert b.say("是 1").startswith("接手了：群「品牌测试大群」")
        assert b.prm.store.boss_group(BIG)["deal_id"] == b.deal_id
        assert [row["chat"] for row in b.prm.boss_groups.reach_groups(b.party["id"])] == [BIG, GROUP]
        b.backend.friends.add(CREATOR)                                 # (our friend: her private chat is known)
        notice = ship(b)                                               # no line of hers anywhere: the newest group
        assert notice["chat_id"] == BIG and notice["meta"]["reach"] == "logistics"
        b.prm.decide(notice["id"], "drop")
        for chat, waybill in ((BIG, "SF1234567891"), (GROUP, "SF1234567892")):
            b.clock.now += 60
            b.prm.handle(gmsg(b, "群里说一句", chat=chat))
            b.clock.now += 60
            b.prm.handle(b.msg("私聊问一下"))                            # (her latest line: private)
            b.clock.now += 5
            for c in (CREATOR, BIG, GROUP):
                job = job_of(b, c)
                if job is not None:
                    b.relay.store.cancel_if_pending(job["id"], b.clock.now)
            notice = ship(b, waybill=waybill)
            assert notice["chat_id"] == chat, chat                     # the group with her side's latest line
            b.prm.decide(notice["id"], "drop")
    finally:
        stop(b)


# ── on, but no group that counts: her private chat, as before ─────────────────

def test_she_left_the_group_it_goes_to_her_private_chat(clock, tmp_path):
    b = setup(clock, tmp_path)
    try:
        group_then_private(b)
        b.backend.groups[GROUP]["members"].remove(CREATOR)
        b.clock.now += bg.BOSS_SCAN_SEC + 1
        b.prm.boss_groups.sweep()                                      # (the deal says she left)
        assert b.prm.boss_groups.reach_groups(b.party["id"]) == []
        notice = ship(b)
        assert notice["chat_id"] == CREATOR and "reach" not in notice["meta"]
        b.prm.decide(notice["id"], "drop")
        assert signed(b)["chat_id"] == CREATOR
    finally:
        stop(b)


def test_a_read_only_three_party_group_is_never_a_target(clock, tmp_path):
    from test_prm_boss_groups import BOSS_ID

    b = link_setup(clock, tmp_path, prm_logistics_group="on")
    try:
        b.backend.groups[GROUP]["members"].append(BOSS_ID)
        linked(b, member=1)
        deal_id = b.prm.store.boss_group(GROUP)["deal_id"]
        b.prm.handle(b.msg("私聊问一下"))
        b.clock.now += 5
        quiet(b)
        assert b.prm.deal_action("group_unlink", {"deal_id": deal_id, "chat": GROUP})["three_party"] is True
        out = b.prm.deal_action("shipment", {"deal_id": deal_id, "carrier": "顺丰", "waybill": "SF1234567890"})
        assert b.prm.store.packet(out["packet"])["chat_id"] == CREATOR
    finally:
        stop(b)


def test_a_group_over_the_size_limit_is_never_a_target(clock, tmp_path):
    b = link_setup(clock, tmp_path, prm_logistics_group="on")
    try:
        b.say("接群")
        b.say("接群 2")
        assert b.say("是 1").startswith("接手了：群「品牌测试大群」")
        b.prm.handle(b.msg("私聊问一下"))
        b.clock.now += 5
        quiet(b)
        deal_id = b.prm.store.boss_group(BIG)["deal_id"]
        assert len(b.prm.store.boss_group(BIG)["members"]) + 1 > b.prm.boss_groups.max_members
        out = b.prm.deal_action("shipment", {"deal_id": deal_id, "carrier": "顺丰", "waybill": "SF1234567890"})
        assert b.prm.store.packet(out["packet"])["chat_id"] == CREATOR
    finally:
        stop(b)


@pytest.mark.parametrize("how", ["person", "gate"])
def test_she_left_the_group_after_the_notice_was_approved_it_comes_back_to_a_person(clock, tmp_path, how):
    b = setup(clock, tmp_path, prm_linked_groups_auto="on")
    try:
        group_then_private(b)
        if how == "gate":
            b.prm.store.set_gate("shipping_notice", "auto", b.clock.now)
        notice = ship(b)
        assert notice["chat_id"] == GROUP and notice["meta"]["reach"] == "logistics"
        if how == "person":
            assert b.prm.decide(notice["id"], "send")["ok"]
        b.backend.groups[GROUP]["members"].remove(CREATOR)
        b.clock.now += bg.BOSS_SCAN_SEC + 1
        b.prm.boss_groups.sweep()
        assert b.prm.send_approved() == 0 and b.texts == []
        packet = b.prm.store.packet(notice["id"])
        assert (packet["status"], packet["route"], packet["chat_id"]) == ("pending", "review", CREATOR)
        assert "channel" not in packet["meta"] and "reach" not in packet["meta"]
        assert packet["meta"]["hold"] == "发送对象变了：现在会发到她的私聊，请再看一眼"
        assert b.prm.decide(packet["id"], "send")["ok"]
        b.prm.send_approved()
        assert [chat for chat, _ in b.texts] == [CREATOR]
    finally:
        stop(b)


# ── off: as before ────────────────────────────────────────────────────────

def test_switched_off_they_go_to_her_private_chat_as_before(clock, tmp_path):
    b = setup(clock, tmp_path, on=False)
    try:
        group_then_private(b)
        notice = ship(b)
        assert notice["chat_id"] == CREATOR and "reach" not in notice["meta"] and "channel" not in notice["meta"]
        b.prm.decide(notice["id"], "drop")
        job = signed(b)
        assert job["chat_id"] == CREATOR and "channel" not in meta_of(job) and "reach" not in meta_of(job)
        assert b.prm._reaching(b.party, made=True, logistics=True) == (CREATOR, None, "")
    finally:
        stop(b)
