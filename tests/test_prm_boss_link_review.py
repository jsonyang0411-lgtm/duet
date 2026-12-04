"""老板在群里发的主页链接: the review of 0fc1231 (2026-12-04; src/prm/account_find.py, src/prm/tasks.py,
tools/claude_relay/task_stage.py, src/prm/account_card.py).

The defects found: 「做事」 took ANY boss link's id as her account outright (another creator he recommends in her group
would have had her order built on it); a refused or undone account came back in a task; a card of another name than the
group's was worded as the boss's and searched before her own names; an agency's card in a group named after it, or a
namesake card of his against her own card, was recorded without a question; another creator's account on the 达人名单 /
her card / her orders was not seen; the auto-record wrote before its admin line was made.  The bot, the relay and the
worker's ``find_account`` are real (tests/test_prm_boss_link.py's helpers); every name, id and number is made up.
"""

import json

import pytest

from test_prm_account_find import admin_says, frow
from test_prm_boss_link import (AUTO_LINE, BOSS_ID, CARD_TITLE, CHAT, LINK_ID, NICK, OTHER_ID, OTHER_NO,  # noqa: F401
                                PROFILE_URL, SIDE, TITLE, XHS_NO, answer, boss_makes, bot, card_msg, clock, deal, entry,
                                her_links, made, real_rows, searches, tick, told)
from test_prm_boss_group_pick import BRAND
from test_prm_worker import worker  # noqa: F401

from src.prm import account_card as ac
from src.prm import account_find as af


def test_an_undone_account_never_comes_back_to_a_task_nor_proves_anything(clock, tmp_path, made, worker):  # noqa: F811
    b = bot(clock, tmp_path, made, prm_tasks="on", prm_draft_context="on")
    assert boss_makes(b) == 1
    tick(b)
    answer(b, real_rows())
    tick(b)
    assert told(b) == [AUTO_LINE]
    assert admin_says(b, "不是这个号 1").startswith("好的：1 不是她的号：已经从她的合作单上去掉了")
    finder = b.prm.account_find
    assert finder.boss_links(deal(b)["id"]) == [{"name": NICK, "ids": [], "sure": True}]   # (its id left out)
    assert finder.refused(deal(b)["id"]) == {"keys": [f"XHS:{XHS_NO}"], "uids": [LINK_ID]}
    assert b.prm.tasks._refused(deal(b)["id"]) == finder.refused(deal(b)["id"])
    # the worker given that: the account is never taken, by the link nor by name
    t = worker.task_stage
    rows = {NICK: [{"platform": "XHS", "account": XHS_NO, "uid": LINK_ID, "nickname": NICK, "fans": 23000}]}

    def find(group):
        return {"searches": [{**s, "candidates": [c for c in rows.get(s["query"], []) if c["platform"] == s["platform"]],
                              "stopped": None} for s in group]}

    meta = {"boss_links": finder.boss_links(deal(b)["id"]), "refused": finder.refused(deal(b)["id"])}
    out = t.find_account(find, meta, [], [NICK])
    assert out["account"] is None and out["candidates"] == []
    # her card (PRM_ACCOUNT_CARD) never holds it either once undone: the link is gone
    assert her_links(b) == []


def test_an_auto_recorded_account_is_on_her_card_as_the_bosss_link_and_goes_with_the_undo(clock, tmp_path, made):
    b = bot(clock, tmp_path, made, prm_account_card="on")
    assert boss_makes(b) == 1
    tick(b)
    answer(b, real_rows())
    tick(b)
    assert told(b)[-1] == AUTO_LINE
    party = deal(b)["party_id"]
    [e] = b.prm.account_card.known(party)
    assert (e["no"], e["state"], e["from"]) == (XHS_NO, "checked", ac.FROM_BOSS_LINK)   # (no person's word: checked)
    admin_says(b, "不是这个号 1")
    assert b.prm.account_card.known(party) == []


def test_a_group_named_after_an_agency_never_records_the_agencys_card_by_itself(clock, tmp_path, made):
    b = bot(clock, tmp_path, made)
    title, card = f"{BRAND}✖️lala.studio", "@lala.studio的个人主页"
    assert boss_makes(b, title=title, first=lambda b, ts: card_msg(b, ts, title=card)) == 1
    [name] = entry(b)["names"]
    assert not name.get("sure") and not name.get("named")
    tick(b)
    answer(b, {"XHS": [frow(XHS_NO, "lala.studio", uid=LINK_ID)]})
    tick(b)
    assert her_links(b) == [] and all("自己记到合作单上" not in t for t in told(b))


def test_a_plain_name_card_of_the_groups_name_is_asked_about_first_never_recorded_by_itself(clock, tmp_path, made):
    """「<牌子>✖️小美」: the card 「小美」 is the group's name for her (``named``: the boss's wording), but a plain name
    could be an agency's as well: asked once with the link's account first, never recorded without a question."""
    b = bot(clock, tmp_path, made)
    assert boss_makes(b, title=f"{BRAND}✖️小美", first=lambda b, ts: card_msg(b, ts, title="@小美的个人主页")) == 1
    [name] = entry(b)["names"]
    assert (name.get("sure"), name.get("named")) == (None, True)
    tick(b)
    assert searches(b)[:2] == [("XHS", "小美"), ("DY", "小美")]
    answer(b, {"XHS": [frow(XHS_NO, "小美", uid=LINK_ID), frow(OTHER_NO, "小美", uid=OTHER_ID)]})
    tick(b)
    [question] = told(b)
    assert question.split("\n")[0].endswith("老板在群里发的主页「小美」就是聚水潭里的这个号（主页链接里的编号对上了）：")
    assert "是她的号就回「是这个号 1」" in question and her_links(b) == []


def test_a_namesake_card_of_his_against_her_own_card_is_asked_never_recorded(clock, tmp_path, made):
    b = bot(clock, tmp_path, made)
    mine = PROFILE_URL.replace(LINK_ID, OTHER_ID)
    assert boss_makes(b, first=lambda b, ts: card_msg(b, ts, url=mine, sender=SIDE)) == 1     # (her own card first)
    b.prm.handle({**card_msg(b, b.clock.now), "message_id": "boss-card"})                    # (then his, same name)
    [name] = entry(b)["names"]
    assert name["bid"] == LINK_ID and set(af.AccountFind._item_ids(name)) == {OTHER_ID, LINK_ID}
    assert b.prm.account_find.boss_links(deal(b)["id"]) == [{"name": NICK, "ids": [LINK_ID]}]   # (not sure for a task)
    tick(b)
    answer(b, real_rows())
    tick(b)
    assert her_links(b) == [] and all("自己记到合作单上" not in t for t in told(b))


@pytest.mark.parametrize("where", ["card", "list", "order"])
def test_an_account_another_creator_has_anywhere_is_never_recorded_for_her(clock, tmp_path, made, where):
    b = bot(clock, tmp_path, made, prm_account_card="on" if where == "card" else "off")
    other = b.prm.register("wxid_creator09", "小兰", "测试达人")
    if where == "card":
        b.prm.store.add_fact(other["id"], "xhs_no", XHS_NO, state="checked", source="jst", said_at=b.clock.now)
    elif where == "list":
        b.prm.creator_directory = lambda: [{"wxid": "wxid_creator09", "platform": "XHS", "platform_no": XHS_NO}]
    else:
        d = b.prm.store.deal_of(other["id"])
        packet = b.prm.store.add_packet(
            deal_id=d["id"], party_id=other["id"], job_id=None, chat_id="wxid_creator09", kind="sample", text="",
            attachments=[], intent="", slots={}, stage_proposal="", needs_attention=False, reason="", status="sent",
            tool="jst.sample_order", platform={"action": {"action": "jst.sample_order", "creator_platform": "xhs",
                                                          "creator_account": XHS_NO}, "execution": {}})
        assert b.prm.store.add_sample_order("YP2026120400001", packet_id=packet, deal_id=d["id"], party_id=other["id"],
                                            made_at=b.clock.now, now=b.clock.now)
    assert boss_makes(b) == 1
    tick(b)
    answer(b, real_rows())
    tick(b)
    assert her_links(b) == [] and all("自己记到合作单上" not in t for t in told(b))


def test_the_admins_line_is_made_before_anything_is_recorded(clock, tmp_path, made):
    b = bot(clock, tmp_path, made)
    assert boss_makes(b) == 1
    tick(b)

    def broken(*a, **k):
        raise RuntimeError("shown")

    b.prm.wechat_review.shown = broken
    try:
        answer(b, real_rows())
    except RuntimeError:
        pass
    assert her_links(b) == [] and b.prm.store.events(deal(b)["id"], limit=None, kinds=(af.EVENT,)) == []


def test_her_own_names_are_never_evicted_for_a_bosss():
    hers = [{"name": f"她{n}", "at": n} for n in range(5)]
    unsure = {"name": "老板的", "boss": True}
    sure = {"name": "老板确定的", "boss": True, "sure": True}
    assert af.AccountFind._trim([*hers, unsure]) == hers
    assert af.AccountFind._trim([*hers[:4], sure, unsure]) == [*hers[:4], sure]
    assert af.AccountFind._trim([*hers[:4], sure, {"name": "她5"}]) == [*hers[:4], {"name": "她5"}]


def test_the_as_written_name_goes_first_in_a_tasks_names_whatever_account_find_says(clock, tmp_path, made):
    """(review of 0fc1231, L5) With PRM_ACCOUNT_FIND off the task's names still start with her nickname as the group's
    name writes it (BossGroups ``title_names``, 2026-12-04): intended (聚水潭's nickname is exactly that), and no boss's
    link goes with it."""
    b = bot(clock, tmp_path, made, prm_account_find="off", prm_tasks="on", prm_draft_context="on")
    assert boss_makes(b) == 1
    party = b.prm.store.party(deal(b)["party_id"])
    assert b.prm.tasks._names(deal(b), party)[:2] == [NICK, NICK.replace(".", " ")]
    assert b.prm.tasks._boss_links(deal(b)["id"]) == [] and b.prm.tasks._refused(deal(b)["id"]) == {}
    assert json.dumps(entry(b)) == "{}"


def test_review_m2a_a_group_name_of_two_creators_proves_neither_by_itself(clock, tmp_path, made):
    """「<牌子>✖️mumu.qq&lily.w」 (review 2026-12-04 M2a): the group's name writes two creators' nicknames; the boss's card
    of 「lily.w」 in it is no proof of HER account (the deal is the group's): never recorded by itself; asked once, its
    account first, in the boss's wording."""
    b = bot(clock, tmp_path, made)
    title = f"{BRAND}✖️{NICK}&lily.w"
    assert boss_makes(b, title=title, first=lambda b, ts: card_msg(b, ts, title="@lily.w的个人主页")) == 1
    [name] = entry(b)["names"]
    assert not name.get("sure") and name.get("named") is True
    tick(b)
    answer(b, {"XHS": [frow(XHS_NO, "lily.w", uid=LINK_ID)]})
    tick(b)
    assert her_links(b) == [] and all("自己记到合作单上" not in t for t in told(b))
    [question] = [t for t in told(b) if "老板在群里发的主页「lily.w」" in t]
    assert "是她的号就回「是这个号 1」" in question


def test_review_m2_a_title_of_a_plain_name_and_a_written_one_proves_neither_by_itself(clock, tmp_path, made):
    """「<牌子>&小美&mumu.qq」 (review 2026-12-05 M2): only 「mumu.qq」 is written with 「.」, yet the title names two
    creators: the boss's card of 「mumu.qq」 is no proof of THIS deal's account: never recorded by itself, asked once."""
    b = bot(clock, tmp_path, made)
    title = f"{BRAND}&小美&{NICK}"
    assert boss_makes(b, title=title, first=lambda b, ts: card_msg(b, ts)) == 1
    [name] = entry(b)["names"]
    assert not name.get("sure")
    tick(b)
    answer(b, {"XHS": [frow(XHS_NO, NICK, uid=LINK_ID)]})
    tick(b)
    assert her_links(b) == [] and all("自己记到合作单上" not in t for t in told(b))
    assert [t for t in told(b) if f"老板在群里发的主页「{NICK}」" in t]
    # the title of her alone: as before, recorded by itself
    b2 = bot(clock, tmp_path / "alone", made)
    assert boss_makes(b2, title=TITLE, first=lambda b, ts: card_msg(b, ts)) == 1
    [name] = entry(b2)["names"]
    assert name.get("sure") is True
    from src.prm import boss_groups as bg
    assert bg.title_creators(f"{BRAND}&小美&{NICK}", [BRAND]) == [NICK, "小美"]
    assert bg.title_creators(f"{BRAND}✖️{NICK} 12.01", [BRAND]) == [NICK]
