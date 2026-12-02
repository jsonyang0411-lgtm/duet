"""运营拉的新群机器人自己接 (PRM_GROUP_OPERATORS, 2026-12-02; src/prm/boss_groups.py ``operator_hook``, ``_beside``).

The real case: two weeks ago the boss pulled a group with an agency (「测试品牌&小美」): nobody in it carried the name 小美,
so the pick (PRM_BOSS_GROUP_PICK) hung the deal 「小美」 on the first of her side to speak, the agency's operator 阿花.  Today
阿花 pulled a second group for another creator of the agency (阿花, two more agency people, 「小丽直播」, us, the boss) and
posted a sample request there; the owner typed a bare 「好的」 right after it.  The scan left the group with
PICK_REGISTERED_WHY (阿花 is registered) and the owner chose by hand; nothing was drafted.  The owner's premise
(2026-11-18): in a group everybody who is not us, the boss or the admin is the creator's side.

With the switch on: 阿花 is an operator hook (the scan registered her as a first speaker, nothing says she is a creator),
so the second group is taken by itself as a new deal of a new party, her request drafted as her side's (it waits: our
「好的」 answered nothing, rule 4, no switch).  A third group with no name in its title where only she spoke hangs on the
first of the others in the member list (PICK_BESIDE); a group of only her waits for a person and is taken once one of
the new creator's side comes in; a creator a person registered, a stopped one, a person's re-hook or a hook by the
title in the group is today's refusal (an account or a verified sample order on the operator's deal is not: they say
who that deal's creator is).  With PRM_GROUPS_AUTO_ALL on, a group without the boss the same way (the auto scan).
Off: the scan and the console's state are 73bfe31's (git) byte for byte.  Our bare 「好的」 answers nothing; 「可以」
「有」「没问题」 and the like still answer her.

The backend is the pick tests' fake; the relay, the PRM service and the admin handler are real.  Every name, id and
number is made up.
"""

import json
import subprocess
import sys
import time
import types
from pathlib import Path
from unittest.mock import patch

import pytest

from test_prm import CREATOR as GROUP_CREATOR, Clock, draft
from test_prm_boss_group_pick import BRAND, boss_makes, drafted, job_of, scan, setup, stop, told
from test_prm_boss_groups import BOSS_ID, ME
from test_group_link import GROUP, BD, linked, setup as link_setup

from src.prm import boss_groups as bg
from src.prm.service import HER_SIDE_HELD, SETTLE_SEC, bare_ack
from src.prm.store import PrmStore

ROOT = Path(__file__).resolve().parents[1]
BASE = "73bfe31"                       # main before this feature: the switch off is it

OP = "wxid_agencyop01"                 # the agency's operator 阿花 (hooked on 小美's deal as the first speaker)
AG1 = "wxid_agency02"                  # two more agency people
AG2 = "wxid_agency03"
LILI = "wxid_lili07"                   # the second group's creator
NANA = "wxid_nana08"                   # the third group's creator
YAYA = "wxid_yaya09"                   # the creator who joins the operator's group later
PG1, PG2, PG3, PG4 = (f"60000000{n}@chatroom" for n in (1, 2, 3, 4))
TITLE1, TITLE2 = f"{BRAND}&小美", f"{BRAND}＆小丽"
TITLE3, TITLE4 = f"{BRAND}抖音合作群", f"{BRAND}&丫丫"
ASK = "老师好，小丽这边想要寄样：贝雷帽黑色、渔夫帽米白"
NAMES = {OP: "机构运营-阿花", AG1: "机构助理-阿草", AG2: "机构商务-阿木", LILI: "小丽直播", NANA: "娜娜穿搭", YAYA: "丫丫"}


@pytest.fixture
def clock():
    return Clock(time.mktime((2026, 12, 2, 10, 30, 0, 0, 0, -1)))


def make(clock, tmp_path, on=True, **prm):
    b = setup(clock, tmp_path, prm_group_operators="on" if on else "off", **prm)
    b.backend.names.update(NAMES)
    return b


@pytest.fixture
def bot(clock, tmp_path):
    b = make(clock, tmp_path)
    yield b
    stop(b)


def first_group(b, title=TITLE1, lines=((OP, "老师好，我是小美这边的运营，寄样找我"),)):
    """Two weeks ago: the boss pulled 「测试品牌&小美」 (阿花, 阿草, us, the boss); the first to speak was 阿花.  What waited
    was drafted and a person sent it (the group confirmed so); two weeks went by."""
    assert boss_makes(b, members=(ME, BOSS_ID, OP, AG1), name=title, lines=lines, chat=PG1) == 1
    _, packet = drafted(b, "好的老师", chat=PG1)
    assert b.prm.decide(packet["id"], "send")["ok"]
    b.prm.send_approved()
    assert not b.prm.boss_groups.unconfirmed(PG1)
    b.clock.now += 14 * 86400
    return b.prm.store.party_by_wxid(OP)


def second_group(b, lines=((OP, ASK), (ME, "好的"))):
    """Today: 阿花 pulls 「测试品牌＆小丽」 (阿花, 阿草, 阿木, 小丽直播, us, the boss), asks for samples, the owner says 好的."""
    return boss_makes(b, members=(ME, BOSS_ID, OP, AG1, AG2, LILI), name=TITLE2, lines=lines, chat=PG2)


def party_of(b, chat):
    row = b.prm.store.boss_group(chat)
    return b.prm.store.party(int(row["party_id"])) if row and row.get("party_id") else None


def stamp(at):
    return time.strftime("%m-%d %H:%M", time.localtime(at))


def gline(b, text, *, sender, chat):
    """A live line of a linked group as the watch hands it on."""
    line = b.backend.say(chat, sender, text, b.clock.now)
    return {**line, "message_id": line["message_id"] + "w"}


# ── rule 1: who is an operator hook ───────────────────────────────────────────

def test_the_first_speaker_the_scan_registered_is_an_operator_hook(bot):
    her = first_group(bot)
    assert (her["name"], bot.prm.store.boss_group(PG1)["picked"]) == ("小美", bg.PICK_FIRST)
    assert bot.prm.boss_groups.operator_hook(OP)["id"] == her["id"]
    for nobody in (AG1, LILI, ME, BOSS_ID, PG1, ""):
        assert bot.prm.boss_groups.operator_hook(nobody) is None, nobody


@pytest.mark.parametrize("why", ["person", "stopped", "rehooked", "title"])
def test_a_real_creator_in_the_new_group_is_todays_refusal(clock, tmp_path, why):
    """A creator a person registered, a stopped one, a deal a person moved onto her, a hook the group's name gave: no
    operator of the scan's choosing; the new group waits for a person, as before: PICK_REGISTERED_WHY, nobody
    registered, nothing drafted."""
    b = make(clock, tmp_path)
    try:
        if why == "rehooked":              # (阿草 spoke first; a person moved the deal onto 阿花: 「接群」 + 「是 N」)
            first_group(b, lines=((AG1, "老师们好"), (OP, "寄样找我")))
            assert b.prm.boss_groups.rehook(PG1, OP, actor="admin")["ok"]
        else:
            first_group(b, title=f"{BRAND}&阿花" if why == "title" else TITLE1)
        her = b.prm.store.party_by_wxid(OP)
        if why == "person":
            b.prm.register(AG2, "测试达人", "运营登记的")
        elif why == "stopped":
            b.prm.set_active(her["id"], False)
        assert b.prm.boss_groups.operator_hook(OP) is None or why == "person"
        before = len(b.prm.store.parties(include_inactive=True))
        assert second_group(b) == 0
        row = b.prm.store.boss_group(PG2)
        assert (row["state"], row["why"], row["picked"]) == ("pending", "", "")
        assert b.prm.boss_groups.waiting_why(row) == bg.PICK_REGISTERED_WHY
        assert len(b.prm.store.parties(include_inactive=True)) == before and job_of(b, PG2) is None
        assert not any(TITLE2 in t for t in told(b))
    finally:
        stop(b)


def account_and_order(b, party):
    """Her deal gets an account (the owner's 「是这个号 N」 writes ``creator_links`` for the hook's party) and a verified
    sample order of the bot for that account: what every healthy deal gets sooner or later."""
    deal = b.prm.store.deal_of(party["id"])
    b.prm.store.add_creator_link(party["id"], "testdy0001", source="account_find", now=b.clock.now,
                                 confirmed_by="admin")
    b.prm.store.add_packet(deal_id=deal["id"], party_id=party["id"], job_id=None, chat_id=PG1, kind="sample",
                           text="已安排", attachments=[], intent="", slots={}, stage_proposal="", needs_attention=False,
                           reason="", status="sent", tool="jst.sample_order",
                           platform={"action": {"creator_platform": "dy", "creator_account": "testdy0001"},
                                     "execution": {"outcome": "VERIFIED_SUCCESS"}}, now=b.clock.now)


def test_an_account_and_a_verified_sample_order_on_her_deal_never_stop_her_being_an_operator(bot):
    """They say who the creator of 小美's deal is, not who 阿花 is: she is still an operator, and her next group is still
    taken by itself."""
    xiaomei = first_group(bot)
    account_and_order(bot, xiaomei)
    assert bot.prm.boss_groups.operator_hook(OP)["id"] == xiaomei["id"]
    assert second_group(bot) == 1
    lili = party_of(bot, PG2)
    assert (lili["wxid"], lili["name"], bot.prm.store.boss_group(PG2)["picked"]) == (LILI, "小丽", bg.PICK_TITLE)
    assert job_of(bot, PG2)["text"].endswith(bg.HER_SIDE_MARK + ASK)
    assert OP in bot.prm.boss_groups.side_ids(bot.prm.store.boss_group(PG2), lili)


# ── rule 2: the real case, end to end ─────────────────────────────────────────

def test_the_real_case_the_operators_new_group_is_taken_by_itself(bot):
    """The second group: a new party 「小丽」 hung on 小丽直播 (the title names her), a new deal; 阿花's request is her
    side's line waiting (the owner's bare 「好的」 answered nothing): one draft job, marked, that waits; the admin is told
    once, the operator sentence pinned."""
    xiaomei = first_group(bot)
    before = told(bot)
    assert second_group(bot) == 1
    row = bot.prm.store.boss_group(PG2)
    lili = party_of(bot, PG2)
    deal = bot.prm.store.deal_of(lili["id"])
    assert (row["state"], row["picked"], row["why"], lili["wxid"], lili["name"]) == (
        "linked", bg.PICK_TITLE, "", LILI, "小丽")
    assert lili["id"] != xiaomei["id"] and deal["id"] != bot.prm.store.deal_of(xiaomei["id"])["id"]
    assert bot.prm.store.party_by_wxid(OP)["id"] == xiaomei["id"]          # (阿花 still hangs 小美's deal)
    assert bot.prm.boss_groups.unconfirmed(PG2)
    job = job_of(bot, PG2)
    meta = json.loads(job["meta"])
    t = bot.prm.store.boss_group(PG2)["joined_at"]
    assert job["text"] == f"[{stamp(t + 1)}] {bg.HER_SIDE_MARK}{ASK}"
    assert meta["link_first"] is True and meta["group"]["her_side"] is True
    assert [(x["who"], x["text"]) for x in meta["group"]["lines"]] == [("我们", "好的")]
    assert "阿花" not in job["text"] + job["meta"]                          # (her name never goes to the Mac)
    [notice] = told(bot)[len(before):]
    assert notice == (
        f"已自动接手老板拉的群「{TITLE2}」（6 人）\n"
        f"· 合作单「小丽」（{deal['id']} 号，新开的），挂在「小丽直播」身上（群名里有她的名字）\n"
        "· 她那边 4 个人在群里说的话都起草（我们自己、老板说的不起草）；私聊只算「小丽直播」的\n"
        f"· 「机构运营-阿花」挂着另一张合作单「小美」（{bot.prm.store.deal_of(xiaomei['id'])['id']} 号），"
        "机器人当她是运营：她在这个群里说的话也起草，私聊照旧算那张合作单的\n"
        "· 群里最近 1 句记成了背景\n"
        "· 她那边最后 1 句还没人回，派了一份草稿\n"
        "· 确认以前，这个群的草稿都等你看\n"
        f"对的话回「确认接群 {TITLE2}」\n挂错了人回「接群 {TITLE2}」改挂\n不是合作群就回「不接群 {TITLE2}」")
    assert scan(bot) == 0 and told(bot)[len(before):] == [notice]          # (said once)
    bot.clock.now += SETTLE_SEC + 1
    assert bot.relay.next_job(0, ("prm",))["id"] == job["id"]
    bot.finish(job["id"], draft(message_kind="faq", reply_draft="好的老师，这就安排", slots={}, stage_proposal="",
                                reason="kb/合作政策.md"))
    packet = bot.prm.store.packet_for_job(job["id"])
    assert (packet["status"], packet["chat_id"], packet["meta"]["hold"]) == ("pending", PG2, HER_SIDE_HELD)
    assert bot.prm.snapshot()["boss_groups"]["operators"] is True
    [picked] = [p for p in bot.prm.snapshot()["boss_groups"]["picked"] if p["chat"] == PG2]
    assert picked["how"] == "群名里有她的名字" and {m["wxid"] for m in picked["members"]} == {OP, AG1, AG2}


def test_no_name_in_the_title_and_only_the_operator_spoke_hangs_it_beside_her(bot):
    """A third group: no name in its title, only 阿花 spoke: the deal hangs on the first of the others in the member list
    (PICK_BESIDE), its 称呼 that member's name (the title has none)."""
    first_group(bot)
    assert boss_makes(bot, members=(ME, BOSS_ID, OP, NANA, AG2), name=TITLE3, chat=PG3,
                      lines=[(OP, "这是娜娜，想先看看样品")]) == 1
    nana = party_of(bot, PG3)
    assert (nana["wxid"], nana["name"], bot.prm.store.boss_group(PG3)["picked"]) == (NANA, "娜娜穿搭", bg.PICK_BESIDE)
    assert "（运营拉的群，合作单先挂在她那边的一个人身上）" in told(bot)[-1]
    assert job_of(bot, PG3)["text"].endswith(bg.HER_SIDE_MARK + "这是娜娜，想先看看样品")


def test_the_first_of_the_others_to_speak_is_the_hook_when_one_of_them_spoke(bot):
    first_group(bot)
    assert boss_makes(bot, members=(ME, BOSS_ID, OP, NANA, AG2), name=TITLE3, chat=PG3,
                      lines=[(OP, "拉个群"), (AG2, "老师好")]) == 1
    assert (party_of(bot, PG3)["wxid"], bot.prm.store.boss_group(PG3)["picked"]) == (AG2, bg.PICK_FIRST)


def test_nobody_spoke_yet_it_waits_and_says_so(bot):
    first_group(bot)
    assert boss_makes(bot, members=(ME, BOSS_ID, OP, NANA, AG2), name=TITLE3, chat=PG3) == 0
    row = bot.prm.store.boss_group(PG3)
    assert (row["state"], row["why"]) == ("pending", "") and bot.prm.boss_groups.waiting_why(row) == bg.PICK_WAIT_WHY
    bot.backend.say(PG3, OP, "娜娜想要寄样", bot.clock.now)
    assert scan(bot) == 1 and party_of(bot, PG3)["wxid"] == NANA


def test_the_operator_alone_waits_for_the_owner_and_is_taken_once_her_creator_comes_in(bot):
    """Only 阿花 besides us and the boss: never linked to 小美's deal nor ignored for its 三方群: it waits on the card with
    a why that says so (「接群 <群名>」 too); once the new creator is in (and the title names her) it is taken."""
    first_group(bot)
    assert boss_makes(bot, members=(ME, BOSS_ID, OP), name=TITLE4, chat=PG4, lines=[(OP, "稍等我拉人")]) == 0
    row = bot.prm.store.boss_group(PG4)
    assert (row["state"], row["why"], row["party_id"]) == ("pending", bg.OPERATORS_WHY, None)
    assert bot.say(f"接群 {TITLE4}") == (
        f"群「{TITLE4}」是老板拉的群，还没接手：{bg.OPERATORS_WHY}。要现在接就到控制台「合作单」页顶上的「老板拉的群」"
        "卡片里点她的「是她」")
    [pending] = [p for p in bot.prm.snapshot()["boss_groups"]["pending"] if p["chat"] == PG4]
    assert pending["why"] == bg.OPERATORS_WHY
    assert scan(bot) == 0 and bot.prm.store.boss_group(PG4)["state"] == "pending"
    bot.backend.groups[PG4]["members"].append(YAYA)
    assert scan(bot) == 1
    yaya = party_of(bot, PG4)
    assert (yaya["wxid"], yaya["name"], bot.prm.store.boss_group(PG4)["why"]) == (YAYA, "丫丫", "")


def test_two_operators_and_nobody_else_wait_with_the_same_why(bot):
    first_group(bot)
    assert boss_makes(bot, members=(ME, BOSS_ID, OP, NANA, AG2), name=TITLE3, chat=PG3,
                      lines=[(OP, "拉个群"), (AG2, "老师好")]) == 1           # (阿木 is a first-speaker hook now)
    assert bot.prm.boss_groups.operator_hook(AG2) is not None
    assert boss_makes(bot, members=(ME, BOSS_ID, OP, AG2), name="测试品牌新群", chat=PG4, lines=[(OP, "在吗")]) == 0
    row = bot.prm.store.boss_group(PG4)
    assert (row["state"], row["why"]) == ("pending", bg.OPERATORS_WHY)


# ── rule 3: an operator's lines count in every group she is in ────────────────

def test_her_lines_in_another_deals_group_are_her_sides_and_in_her_own_group_hers(bot):
    xiaomei = first_group(bot)
    second_group(bot, lines=[(LILI, "大家好")])
    assert bot.relay.store.cancel_if_pending(job_of(bot, PG2)["id"], bot.clock.now)   # (小丽's own line: done with)
    lili = party_of(bot, PG2)
    row = bot.prm.store.boss_group(PG2)
    assert bot.prm.boss_groups.side_ids(row, lili) == {OP, AG1, AG2}
    bot.clock.now += 60
    assert bot.prm.handle(gline(bot, "地址发群里了", sender=OP, chat=PG2)) is True
    job = job_of(bot, PG2)
    assert job["text"].endswith(bg.HER_SIDE_MARK + "地址发群里了")
    assert json.loads(job["meta"])["party_id"] == lili["id"]
    # (her own group: she is the deal's hook there, her lines hers, unmarked)
    bot.clock.now += 60
    assert bot.prm.handle(gline(bot, "小美的样品到了吗", sender=OP, chat=PG1)) is True
    own = job_of(bot, PG1)
    assert own["text"].endswith("小美的样品到了吗") and bg.HER_SIDE_MARK not in own["text"]
    assert json.loads(own["meta"])["party_id"] == xiaomei["id"]
    # (her private chat stays with the deal she hangs on)
    bot.prm.handle(bot.msg("私聊问一下", chat=OP))
    assert json.loads(job_of(bot, OP)["meta"])["party_id"] == xiaomei["id"]


def test_a_creator_a_person_registered_or_moved_onto_is_never_her_side_in_another_group(bot):
    first_group(bot)
    second_group(bot)
    lili = party_of(bot, PG2)
    row = bot.prm.store.boss_group(PG2)
    assert bot.prm.boss_groups.side_ids(row, lili) == {OP, AG1, AG2}
    bot.prm.register(AG2, "测试达人", "运营登记的")                 # (a person's word: a creator, never her side)
    assert bot.prm.boss_groups.side_ids(row, lili) == {OP, AG1}
    assert bot.prm.boss_groups.rehook(PG1, AG1, actor="admin")["ok"]   # (小美's deal moved by a person: 阿草's now)
    # (阿花 is no party at all now: her side as anybody's; 阿草 hangs a deal a person chose for her: never)
    assert bot.prm.boss_groups.operator_hook(AG1) is None and bot.prm.boss_groups.side_ids(row, lili) == {OP}


# ── rule 4: a bare acknowledgement of ours does not answer her ────────────────

@pytest.mark.parametrize("ours", ["好", "好的", "好滴", "好哒", "好嘞", "收到", "嗯", "嗯嗯", "ok", "OK", "okk", "稍等",
                                  "好的稍等", "稍等哈", "马上", "在的", "来了", "了解", "明白", "好的👌", "好的～", "[强]",
                                  "我看一下", "收到，我确认一下马上回您"])
def test_after_a_bare_ack_of_ours_her_sides_lines_still_wait_at_jie_qun(clock, tmp_path, ours):
    b = link_setup(clock, tmp_path, prm_group_her_side="on")
    try:
        b.prm.register(GROUP_CREATOR, "小美", "测试达人")
        t = b.clock.now
        b.backend.say(GROUP, BD, "小美想寄两顶样品", t - 300)
        b.backend.say(GROUP, ME, ours, t - 200)
        assert linked(b, member=1).endswith("她最后 1 句还没人回，派了一份草稿")
        job = job_of(b, GROUP)
        assert job["text"] == f"[{stamp(t - 300)}] {bg.HER_SIDE_MARK}小美想寄两顶样品"
        assert [(x["who"], x["text"]) for x in json.loads(job["meta"])["group"]["lines"]] == [("我们", ours)]
    finally:
        b.prm.stop()
        b.relay.stop()


@pytest.mark.parametrize("ours", ["可以", "行", "没问题", "对", "是", "是的", "不行", "不可以", "有", "没有", "能", "不能",
                                  "可以，稍等", "好的，可以", "有的，我这就安排两顶寄过去", "[图片]", "好的，马上安排",
                                  "谢谢"])
def test_a_real_answer_of_ours_still_answers_her(clock, tmp_path, ours):
    b = link_setup(clock, tmp_path, prm_group_her_side="on")
    try:
        b.prm.register(GROUP_CREATOR, "小美", "测试达人")
        t = b.clock.now
        b.backend.say(GROUP, BD, "小美想寄两顶样品", t - 300)
        b.backend.say(GROUP, ME, ours, t - 200, **({"msg_type": 3} if ours == "[图片]" else {}))
        assert linked(b, member=1).endswith("她最近没有在等我们回：等她在群里说话再起草")
        assert job_of(b, GROUP) is None
    finally:
        b.prm.stop()
        b.relay.stop()


def test_what_a_bare_ack_is():
    """Only pure acknowledgements and holding phrases (and promises to come back with nothing else); a word that
    answers a yes / no question is an answer, alone or with an acknowledgement."""
    for yes in ("好", "好的", "好滴", "好哒", "好嘞", "收到", "嗯", "嗯嗯", "ok", "OKK", "稍等", "好的稍等", "稍等哈", "马上",
                "在的", "来了", "了解", "明白", "好的👌", "好嘞～", "👍", "[强]", "收到！", "嗯嗯好的", "我看一下",
                "稍等我问下", "好的我看看"):
        assert bare_ack(yes), yes
    for no in ("可以", "行", "没问题", "对", "是", "是的", "不行", "不可以", "有", "没有", "能", "不能", "可以，稍等",
               "好的可以", "嗯，有的", "", "  ", "好的，马上安排", "有的，我这就安排两顶", "[图片]",
               "https://v.douyin.com/abc/", "可以的明天发", "谢谢", "收到，我确认一下马上回您"):
        assert not bare_ack(no), no


def test_the_waiting_lines_reach_the_task_stage_with_their_pictures_as_live_lines_do(clock, tmp_path):
    """PRM_TASKS: the lines the catch-up hands to ``_take`` are heard by the 「做事」 stage (``Tasks.heard``) with her
    picture fetched, the same way a live line of hers is."""
    from test_picture_text import picture
    b = link_setup(clock, tmp_path, prm_group_her_side="on", prm_tasks="shadow", prm_draft_context="on")
    try:
        b.prm.register(GROUP_CREATOR, "小美", "测试达人")
        assert b.prm.tasks.on
        heard, real = [], b.prm.tasks.heard
        b.prm.tasks.heard = lambda *a, **k: heard.append((a, k)) or real(*a, **k)
        t = b.clock.now
        b.backend.say(GROUP, BD, "[图片]", t - 300, msg_type=3)
        b.backend.say(GROUP, ME, "好的", t - 200)
        path = picture(tmp_path, "wechat-sample.png")
        with patch("src.relay.service.resolve", return_value=(str(path), "图片-1.jpg", "")):
            linked(b, member=1)
            [(args, kw)] = heard
            assert args[1] == bg.HER_SIDE_MARK + "[图片]" and kw["chat_id"] == GROUP and kw["side"] is True
            assert kw["lost"] == 0 and kw["files"][0][0] == "图片-1.jpg"
            heard.clear()
            b.clock.now += 60
            line = {**b.backend.say(GROUP, BD, "[图片]", b.clock.now, msg_type=3), "message_id": "live-pic"}
            b.prm.handle(line)
            [(args2, kw2)] = heard
            assert (args2[1], kw2["side"], kw2["lost"], kw2["files"][0][0]) == (args[1], True, 0, "图片-1.jpg")
    finally:
        b.prm.stop()
        b.relay.stop()


# ── groups without the boss: the auto scans (PRM_GROUPS_AUTO_LINK / PRM_GROUPS_AUTO_ALL) ──────────────

NB = "600000005@chatroom"              # a group 阿花 pulled without the boss
TITLE5 = f"{BRAND}&娜娜"


def auto_bot(clock, tmp_path, all_=True, on=True):
    return make(clock, tmp_path, on=on, prm_groups_auto_link="on", prm_groups_auto_all="on" if all_ else "off")


def no_boss_group(b, name=TITLE5, members=(ME, OP, NANA, AG2), lines=((OP, "这是娜娜，想要寄样"),)):
    """阿花 pulls a group without the boss (阿花, 娜娜穿搭, 阿木, us) and speaks; the auto scan a minute later: its answer.
    (The auto scan ran once before: its baseline.)"""
    b.prm.boss_groups.auto_scan()
    b.clock.now += bg.BOSS_SCAN_SEC + 1
    t = b.clock.now
    b.backend.groups[NB] = {"name": name, "members": list(members)}
    for n, (sender, text) in enumerate(lines, 1):
        b.backend.say(NB, sender, text, t + n)
    b.backend.active[NB] = t + len(lines) + 1
    b.clock.now += bg.BOSS_SCAN_SEC + 1
    return b.prm.boss_groups.auto_scan()


def test_without_the_boss_an_operators_group_is_taken_as_one_with_no_registered_creator(clock, tmp_path):
    """PRM_GROUPS_AUTO_ALL on: 阿花 is no registered creator of this group; the scan takes it as such a group: a new
    party hung on the one the title names, unconfirmed, her line drafted as her side's (it waits); the admin's line
    says who is taken for an operator."""
    b = auto_bot(clock, tmp_path)
    try:
        xiaomei = first_group(b)
        before = told(b)
        assert no_boss_group(b)["linked"] == 1
        row = b.prm.store.boss_group(NB)
        nana = party_of(b, NB)
        assert (row["manual"], row["picked"], nana["wxid"], nana["name"]) == (bg.AUTO, bg.PICK_TITLE, NANA, "娜娜")
        assert nana["id"] != xiaomei["id"] and b.prm.store.party_by_wxid(OP)["id"] == xiaomei["id"]
        assert b.prm.boss_groups.unconfirmed(NB)
        assert job_of(b, NB)["text"].endswith(bg.HER_SIDE_MARK + "这是娜娜，想要寄样")
        [notice] = told(b)[len(before):]
        assert notice.startswith(f"已自动接群「{TITLE5}」（4 人）：群里登记过的只有挂着别的合作单的运营\n"
                                 f"· 合作单「娜娜」（{b.prm.store.deal_of(nana['id'])['id']} 号，新开的），"
                                 "挂在「娜娜穿搭」身上（群名里有她的名字）\n· 她那边 3 个人在群里说的话都起草")
        assert (f"\n· 「机构运营-阿花」挂着另一张合作单「小美」（{b.prm.store.deal_of(xiaomei['id'])['id']} 号），"
                "机器人当她是运营：她在这个群里说的话也起草，私聊照旧算那张合作单的\n") in notice
    finally:
        stop(b)


def test_without_the_boss_and_no_name_in_the_title_only_the_operator_spoke_it_hangs_beside_her(clock, tmp_path):
    b = auto_bot(clock, tmp_path)
    try:
        first_group(b)
        assert no_boss_group(b, name=f"{BRAND}合作群")["linked"] == 1
        assert (party_of(b, NB)["wxid"], b.prm.store.boss_group(NB)["picked"]) == (NANA, bg.PICK_BESIDE)
        assert "（运营拉的群，合作单先挂在她那边的一个人身上）" in told(b)[-1]
    finally:
        stop(b)


@pytest.mark.parametrize("off", ["auto_all", "operators"])
def test_without_the_boss_it_is_todays_with_auto_all_or_the_switch_off(clock, tmp_path, off):
    """PRM_GROUPS_AUTO_ALL off (or PRM_GROUP_OPERATORS off): as today: 阿花 is the one registered creator there and she
    has a linked group already: not linked, the admin told once that it is not."""
    b = auto_bot(clock, tmp_path, all_=off != "auto_all", on=off != "operators")
    try:
        first_group(b)
        parties = len(b.prm.store.parties(include_inactive=True))
        before = told(b)
        assert no_boss_group(b)["linked"] == 0
        assert not b.prm.boss_groups.is_linked(NB) and len(b.prm.store.parties(include_inactive=True)) == parties
        [line] = told(b)[len(before):]
        assert "已经有接手的群，没自动接" in line
    finally:
        stop(b)


def test_the_operator_alone_without_the_boss_is_todays(clock, tmp_path):
    b = auto_bot(clock, tmp_path)
    try:
        first_group(b)
        assert no_boss_group(b, members=(ME, OP))["linked"] == 0 and not b.prm.boss_groups.is_linked(NB)
    finally:
        stop(b)


# ── a group kept with OPERATORS_WHY once the switch is off again ───────────────

def test_switched_off_again_a_group_waiting_for_its_operator_shows_the_reason_of_before(bot):
    from test_prm_boss_group_pick import wire
    from test_prm_boss_groups import restart

    first_group(bot)
    assert boss_makes(bot, members=(ME, BOSS_ID, OP), name=TITLE4, chat=PG4, lines=[(OP, "稍等我拉人")]) == 0
    assert bot.prm.store.boss_group(PG4)["why"] == bg.OPERATORS_WHY
    bot.prm._config.prm_group_operators = "off"
    restart(bot, bot.backend)
    wire(bot)
    row = bot.prm.store.boss_group(PG4)
    assert row["why"] == bg.OPERATORS_WHY                               # (kept: the switch may come back on)
    assert bot.prm.boss_groups.waiting_why(row) == bg.PICK_REGISTERED_WHY
    [pending] = [p for p in bot.prm.snapshot()["boss_groups"]["pending"] if p["chat"] == PG4]
    assert pending["why"] == bg.PICK_REGISTERED_WHY
    assert bot.say(f"接群 {TITLE4}") == (f"群「{TITLE4}」是老板拉的群，还没接手：{bg.PICK_REGISTERED_WHY}。要现在接就到"
                                       "控制台「合作单」页顶上的「老板拉的群」卡片里点她的「是她」")
    assert "operators" not in bot.prm.snapshot()["boss_groups"]


# ── the switch off: 73bfe31's, byte for byte ──────────────────────────────────

def _base(path: str, name: str):
    """A module of BASE (git), its relative imports the package's modules now; None when git cannot give it."""
    try:
        source = subprocess.run(["git", "show", f"{BASE}:{path}"], cwd=ROOT, capture_output=True, text=True,
                                timeout=30, check=True).stdout
    except (OSError, subprocess.SubprocessError):
        return None
    module = types.ModuleType(name)
    module.__package__ = "src.prm"
    module.__file__ = str(ROOT / path)
    sys.modules[name] = module
    exec(compile(source, str(ROOT / path), "exec"), module.__dict__)
    return module


def _base_service():
    """BASE's PrmService with BASE's BossGroups in it (None: no git)."""
    groups = _base("src/prm/boss_groups.py", f"src.prm.base_boss_groups_{BASE}")
    service = _base("src/prm/service.py", f"src.prm.base_service_{BASE}")
    if groups is None or service is None:
        return None
    service.BossGroups = groups.BossGroups
    return service.PrmService


def _the_case_off(b) -> dict:
    """The real case with the switch off; what it leaves: the groups, the parties, the deals' records, the admin's
    lines, the lines owed, the jobs, 「接群」's answer and the console's block; then the console's 「是她」 for 小丽 and
    阿花's line in that group (context, as before)."""
    first_group(b)
    second_group(b)
    out = {"jie_qun": b.say(f"接群 {TITLE2}"), "shown": b.prm.snapshot()["boss_groups"]}
    assert b.prm.boss_groups.pick(PG2, LILI)["ok"]
    b.clock.now += 60
    b.prm.handle(gline(b, "地址发群里了", sender=OP, chat=PG2))
    store = b.prm.store
    out.update(
        rows=[{k: r[k] for k in ("chat", "name", "state", "why", "picked", "party_id", "deal_id", "members", "lines")}
              for r in store.boss_groups()],
        parties=[{k: p[k] for k in ("id", "wxid", "name", "note", "active")}
                 for p in store.parties(include_inactive=True)],
        events=[(e["deal_id"], e["kind"], e["detail"], e["actor"]) for e in store.events(limit=None)],
        told=list(b.texts), owed=store.meta_value(bg.AUTO_STATE),
        jobs=[(j["chat_id"], j["text"], {k: v for k, v in json.loads(j["meta"]).items() if k != "ids"})
              for j in b.relay.store.recent(PG2, limit=20) + b.relay.store.recent(PG1, limit=20)],
        after=b.prm.snapshot()["boss_groups"])
    return out


def test_switched_off_everything_is_73bfe31s(clock, tmp_path):
    base = _base_service()
    if base is None:
        pytest.skip("git cannot give the base version")
    start = clock.now
    now = make(clock, tmp_path / "now", on=False)
    try:
        assert now.prm.boss_groups.operator_hook(OP) is None
        mine = _the_case_off(now)
    finally:
        stop(now)
    was = make(Clock(start), tmp_path / "was", on=False)
    try:
        was.prm.stop()
        was.prm = base(was.prm._config, was.relay, store=PrmStore(":memory:"), clock=was.clock, send=was._send,
                       send_file=was._send_file, on_parties_changed=was._changed)
        was.prm.boss_groups.attach(was.backend)
        was.prm._pause = lambda sec: was.pauses.append(sec) or False
        assert type(was.prm.boss_groups).__module__ == f"src.prm.base_boss_groups_{BASE}"
        assert not hasattr(was.prm.boss_groups, "operator_hook")              # (the code before this feature)
        from test_prm_boss_group_pick import wire
        wire(was)
        theirs = _the_case_off(was)
    finally:
        stop(was)
    assert mine["jie_qun"].endswith("卡片里点她的「是她」") and bg.PICK_REGISTERED_WHY in mine["jie_qun"]
    assert "operators" not in mine["shown"]
    for key in mine:
        assert mine[key] == theirs[key], key

