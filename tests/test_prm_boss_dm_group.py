"""老板私聊交代的事 (PRM_BOSS_DM) and her group: the creator the boss's private ask registered is the one the group
features land on later (``BossDm.adopt``), and once the sample order of the ask is verified her side gets ONE
「寄样已安排」 notice in her group, never in her private chat (the operator's addition, 2026-11-25): at once into a group
already linked to her deal, else when a group lands on it (the scan, the admin's 「是她」, 接群), else after 48 hours one
admin line.  The later 发货通知 goes to her group by the existing rules.

Fakes as tests/test_prm_boss_dm.py's; the order is a packet of the ask verified as the platform flow leaves one
(``_after_platform``).  Every name, id and number is made up."""

import json
import time

import pytest

from test_prm import ADMIN, CREATOR, Clock
from test_prm_boss_dm import (AGENT, DmBackend, XHS, dm_jobs, first_look, look, meta_of, real_case, settle, setup,
                              to, told_admin)
from test_prm_boss_groups import BOSS_ID, GROUP, ME, NAMES, OTHER, boss_makes, restart

from src.prm import boss_dm as D
from src.prm import deals
from src.prm import platforms
from src.prm.service import OPENING
from src.prm.store import PENDING

ORDER_FACTS = [{"label": "商品", "value": "复古棒球帽（测试店）：HAT-001-BK 黑色 × 1（售价 199，平台库存 9）"},
               {"label": "快递", "value": "顺丰速运（SF）"}]
NAMES.setdefault(AGENT, "商务小王")
for n in range(1, 9):
    NAMES.setdefault(f"wxid_staff0{n}", f"机构同事{n}")


@pytest.fixture
def clock():
    return Clock(time.mktime((2026, 11, 25, 10, 0, 0, 0, 0, -1)))


@pytest.fixture
def made():
    bots = []
    yield bots.append
    for b in bots:
        b.prm.stop()
        b.relay.stop()


def asked(b, tmp_path):
    """His ask, its job made: the creator the bot registered (a placeholder wxid, named 小美 by her card)."""
    first_look(b)
    real_case(b, tmp_path, at=b.clock.now - 60)
    look(b)
    settle(b)
    [job] = dm_jobs(b)
    return job, b.prm.store.party(meta_of(job)["party_id"])


def verified(b, party, job=None):
    """The ask's sample order, verified on the platform (its packet as the flow leaves it), and what follows it."""
    deal = b.prm.store.deal_of(party["id"])
    action = {"action": "jst.sample_order", "shop": "dy", "creator_platform": "xhs", "creator_account": XHS,
              "items": [{"item_id": "3700000000000000001", "skus": [{"sku_id": "1700000000000000001", "qty": 1}]}]}
    record = {"outcome": platforms.VERIFIED, "facts": ORDER_FACTS, "created": {"sample_order_no": "YP0000000001"}}
    packet_id = b.prm.store.add_packet(
        deal_id=deal["id"], party_id=party["id"], job_id=(job or {}).get("id", 9999), chat_id=BOSS_ID,
        kind="faq", text="老板，寄样单建好了", attachments=[], intent="", slots={}, stage_proposal="",
        needs_attention=False, reason="", status="approved", route=D.ROUTE,
        meta={D.META: {"boss": "老板"}, "hold": D.HELD}, tool="jst.sample_order",
        platform={"action": action, "preview": {"verdict": "ready", "facts": ORDER_FACTS}, "execution": record},
        now=b.clock.now)
    b.prm._after_platform(packet_id, record, b.clock.now)
    return packet_id


def ships(b):
    return [p for p in b.prm.store.packets(limit=200) if (p.get("meta") or {}).get(D.SHIP_META)]


def debt(b, party):
    return next((n for n in b.prm.store.deal_of(party["id"])["notices"] if n["key"] == D.SHIP_KEY), None)


TEN = (ME, BOSS_ID, AGENT, *(f"wxid_staff0{n}" for n in range(1, 8)))     # ten people, all agency staff


# ── the creator: the same one when her group comes ───────────────────────────

def test_the_group_scan_lands_on_the_creator_the_private_ask_registered(clock, tmp_path, made):
    b = setup(clock, tmp_path)
    made(b)
    _, party = asked(b, tmp_path)
    deal = b.prm.store.deal_of(party["id"])
    assert boss_makes(b, members=(ME, BOSS_ID, CREATOR)) == 1          # (her WeChat name is 小美: her nickname)
    again = b.prm.store.party(party["id"])
    assert again["wxid"] == CREATOR and b.prm.store.deal_of(party["id"])["id"] == deal["id"]
    assert len(b.prm.store.parties(include_inactive=True)) == 1
    assert b.prm.boss_groups.linked_party(GROUP) == party["id"]
    assert any((ev.get("detail") or {}).get("adopted") for ev in b.prm.store.events(deal["id"], kinds=(D.EVENT,)))


def test_the_ten_people_group_named_after_her_lands_on_her_when_the_admin_picks_one(clock, tmp_path, made):
    """The real case: ten agency people, nobody spoke, the title names her nickname: the group waits for 「是她」; the
    member picked (her agency's person) carries her deal from then on."""
    b = setup(clock, tmp_path, prm_boss_group_max=12)
    made(b)
    _, party = asked(b, tmp_path)
    boss_makes(b, members=TEN, name="ACE7CN&小美 合作群")
    assert b.prm.boss_groups.linked_party(GROUP) is None                 # (it waits: who is she?)
    verified(b, party)                                                  # (the order made before she is told apart)
    assert ships(b) == []
    out = b.prm.boss_groups.pick(GROUP, AGENT)
    assert out["ok"] and out["party_id"] == party["id"]
    assert b.prm.store.party(party["id"])["wxid"] == AGENT and len(b.prm.store.parties()) == 1
    [ship] = ships(b)                                                    # (her 寄样已安排 lands with the pick)
    assert ship["chat_id"] == GROUP and ship["status"] == PENDING and to(b, AGENT) == []


def test_a_group_naming_nobody_of_hers_registers_a_creator_of_its_own(clock, tmp_path, made):
    b = setup(clock, tmp_path, prm_boss_group_max=12)
    made(b)
    _, party = asked(b, tmp_path)
    boss_makes(b, members=TEN, name="新品合作群")
    out = b.prm.boss_groups.pick(GROUP, AGENT)
    assert out["ok"] and out["party_id"] != party["id"]
    assert D.is_placeholder(b.prm.store.party(party["id"])["wxid"])


def jie_qun(b, chat, name, members):
    """接群 (a group linked by hand): the admin's 「接群 群名」 asks who she is (``offer``), 「是 N」 answers (``link``)."""
    people = [{"wxid": w, "name": NAMES.get(w, "")} for w in members]
    b.backend.groups[chat] = {"name": name, "members": [ME, *members]}
    b.prm.boss_groups.offer(chat, name, len(members) + 1, {"members": people, "all": people, "boss": []})
    return people


def test_jie_qun_lands_on_her_too(clock, tmp_path, made):
    """接群, 「是 N」 for her agency's person in a group named after her: the same creator."""
    b = setup(clock, tmp_path)
    made(b)
    _, party = asked(b, tmp_path)
    jie_qun(b, OTHER, "小美合作", (AGENT, "wxid_staff01"))
    out = b.prm.boss_groups.link(OTHER, AGENT, actor="admin")
    assert out["ok"] and out["party_id"] == party["id"]
    assert b.prm.store.party(party["id"])["wxid"] == AGENT and len(b.prm.store.parties()) == 1


# ── her group's 寄样已安排 ─────────────────────────────────────────────────────

def test_a_group_already_linked_gets_the_notice_at_once_held_and_only_once(clock, tmp_path, made):
    b = setup(clock, tmp_path)
    made(b)
    job, party = asked(b, tmp_path)
    boss_makes(b, members=(ME, BOSS_ID, CREATOR))
    verified(b, party, job)
    [ship] = ships(b)
    assert ship["chat_id"] == GROUP and ship["status"] == PENDING and ship["job_id"] is None
    assert ship["meta"]["hold"] == D.SHIP_HELD and ship["route"] == D.SHIP_ROUTE
    assert ship["text"] == "老师好～老板交代的样品已经安排仓库寄出了：复古棒球帽（黑色）。快递走顺丰速运，单号一出来就发群里～"
    assert "YP0000000001" not in ship["text"] and XHS not in ship["text"]
    assert debt(b, b.prm.store.party(party["id"])) is None
    verified(b, b.prm.store.party(party["id"]), job)                      # (a second verification: nothing more)
    b.prm.boss_groups._landed(b.prm.store.party(party["id"]), GROUP)
    assert len(ships(b)) == 1
    # it always waits: 自动模式, a gate, hours later: nothing by itself, nothing to her private chat
    b.prm.set_auto_mode(True)
    b.prm.store.set_gate("other", "auto", b.clock.now)
    b.clock.now += 3 * 3600
    b.prm.tick()
    assert b.prm.store.packet(ship["id"])["status"] == PENDING and to(b, CREATOR) == [] and to(b, GROUP) == []
    assert b.prm.decide(ship["id"], "send")["ok"]
    b.prm.send_approved()
    assert to(b, GROUP) == [ship["text"]] and to(b, CREATOR) == []


def test_no_group_yet_the_debt_waits_and_the_group_that_lands_gets_it_with_an_opening_that_asks_no_picks(
        clock, tmp_path, made):
    b = setup(clock, tmp_path)
    made(b)
    job, party = asked(b, tmp_path)
    verified(b, party, job)
    assert ships(b) == [] and debt(b, party)["hats"] == ["复古棒球帽（黑色）"]
    restart(b, b.backend)                                                # (the debt is on her deal: kept)
    assert boss_makes(b, members=(ME, BOSS_ID, CREATOR)) == 1
    [ship] = ships(b)
    assert ship["chat_id"] == GROUP and debt(b, b.prm.store.party(party["id"])) is None
    opening = b.relay.store.latest_open(GROUP, drafts_only=True, system=False)
    meta = meta_of(opening)
    assert isinstance(meta.get(OPENING), dict) and meta[D.SHIP_META] == {"notice": ship["id"]}
    assert to(b, CREATOR) == []


def test_jie_qun_after_the_order_gets_the_notice_and_a_later_group_nothing(clock, tmp_path, made):
    b = setup(clock, tmp_path)
    made(b)
    job, party = asked(b, tmp_path)
    verified(b, party, job)
    jie_qun(b, OTHER, "小美合作", (AGENT,))
    assert b.prm.boss_groups.link(OTHER, AGENT, actor="admin")["ok"]
    [ship] = ships(b)
    assert ship["chat_id"] == OTHER and ship["meta"].get("group_manual") and ship["status"] == PENDING
    boss_makes(b, members=(ME, BOSS_ID, AGENT))
    assert len(ships(b)) == 1


def test_two_groups_one_notice_into_the_bosss_group(clock, tmp_path, made):
    b = setup(clock, tmp_path)
    made(b)
    job, party = asked(b, tmp_path)
    boss_makes(b, members=(ME, BOSS_ID, CREATOR))
    jie_qun(b, OTHER, "小美的群", (CREATOR,))
    assert b.prm.boss_groups.link(OTHER, CREATOR, actor="admin")["ok"]
    assert len(b.prm.boss_groups.reach_groups(party["id"])) == 2
    verified(b, b.prm.store.party(party["id"]), job)
    [ship] = ships(b)
    assert ship["chat_id"] == GROUP                                      # (the one with the boss in it)


def test_no_group_in_48_hours_one_admin_line_and_the_debt_ends(clock, tmp_path, made):
    b = setup(clock, tmp_path)
    made(b)
    job, party = asked(b, tmp_path)
    verified(b, party, job)
    b.clock.now += D.SHIP_DAYS_SEC - 60
    look(b)
    assert debt(b, party) is not None and told_admin(b) == []
    b.clock.now += 120
    look(b)
    assert debt(b, party) is None
    assert told_admin(b) == ["小美 的寄样通知还没发：没有她的群。要发请在微信里找她"]
    look(b, 600)
    boss_makes(b, members=(ME, BOSS_ID, CREATOR))
    assert ships(b) == [] and told_admin(b) == ["小美 的寄样通知还没发：没有她的群。要发请在微信里找她"]


def test_switched_off_the_order_of_an_old_ask_owes_nothing(clock, tmp_path, made):
    b = setup(clock, tmp_path)
    made(b)
    job, party = asked(b, tmp_path)
    b.prm._config.prm_boss_dm = "off"
    restart(b, b.backend)
    verified(b, party, job)
    assert debt(b, party) is None and ships(b) == []


# ── the 发货通知 later: to her group, never a placeholder's chat ───────────────

def test_the_waybill_notice_goes_to_her_group_and_never_to_a_placeholder(clock, tmp_path, made):
    b = setup(clock, tmp_path)
    made(b)
    job, party = asked(b, tmp_path)
    # no group yet: her deal has no chat; the notice is not sent anywhere (the deal says so)
    deal = b.prm.store.deal_of(party["id"])
    _, packet_id = deals.add_shipment(b.prm.store, deal["id"], "顺丰", "SF1234567890", now=b.clock.now, review=True)
    aimed = b.prm._aim(b.prm.store.packet(packet_id))
    assert aimed is None and b.prm.store.packet(packet_id)["status"] == "failed"
    # her group landed (she is not our friend): the next notice goes to the group
    boss_makes(b, members=(ME, BOSS_ID, CREATOR))
    _, packet_id = deals.add_shipment(b.prm.store, deal["id"], "顺丰", "SF1234567891", now=b.clock.now, review=True)
    aimed = b.prm._aim(b.prm.store.packet(packet_id))
    assert aimed["chat_id"] == GROUP and aimed["meta"]["channel"] == "group"
    assert b.prm.decide(packet_id, "send")["ok"]
    b.prm.send_approved()
    assert any("SF1234567891" in t for t in to(b, GROUP)) and to(b, CREATOR) == []
    assert not any(c.startswith(D.PLACEHOLDER) for c, _ in b.texts)
