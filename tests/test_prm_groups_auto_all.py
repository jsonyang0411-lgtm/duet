"""没有登记达人的群也自己接手 (PRM_GROUPS_AUTO_ALL, 2026-11-18; src/prm/boss_groups.py ``_all_group``, ``_all_choose``,
``_pick_pending``).

The operator: in their groups our own people are only them and the boss; every other member is the creator's side (the
creator, her assistant, her agency's staff).  They had to send 「接群 群名」 then 「是 N」 for every group with no
registered creator in it.  With the switch on (and PRM_GROUPS_AUTO_LINK, PRM_GROUP_HER_SIDE):

A. a group of at most PRM_BOSS_GROUP_MAX members with no party at all among the ones who may be her is taken by the
   scan itself once one of her side wrote there within 14 days (WeChat's clock; old groups too): the deal hangs on the
   one member the group's name has, else on the first of her side to speak; that member is registered, the deal named
   after the group; unconfirmed until a person confirms it; the admin is told once; at most 3 a scan;
B. one registered creator the bot registered as a new friend is linked without asking; with two or more, the one a
   person treated as a creator, else the one the group's name has, is linked; the other doubts still ask;
C. a 老板拉的群 on the card that waits only because it is not certainly new is taken as the pick takes groups.

The backend is the auto-link tests' fake (session list, members, lines); the relay, the PRM service and the admin
handler are real.  Every name, id and number is made up: she is 小美, her assistant 测试助理, the boss 老板测试, our brand
测试品牌.
"""

import json
import logging
import time

import pytest

from test_group_link import BD, drafted
from test_prm import ADMIN, CREATOR, Clock
from test_prm_boss_groups import BOSS, BOSS_ID, ME, make, restart
from test_prm_boss_group_pick import PickBackend
from test_prm_groups_auto_link import SECOND, AutoBackend

from src.admin import AdminCommandHandler
from src.prm import boss_groups as bg
from src.prm.service import AUTO_UNCONFIRMED_HELD, HER_SIDE_HELD, PICK_UNCONFIRMED_HELD, event_out

TEAM = "400000101@chatroom"                # her team's group: her, her assistant, us (nobody registered)
TEAM_NAME = "小美&测试品牌 抖音"
HER = "wxid_teamher01"
AIDE = "wxid_teamaide01"                  # her assistant
MATE = "wxid_teammate01"                  # one more of her side
BRAND = "测试品牌"
DAY = 86400
QUIET = {"linked": 0, "asked": 0, "told": 0, "unread": 0}


@pytest.fixture
def clock():
    return Clock(time.mktime((2026, 11, 18, 14, 30, 0, 0, 0, -1)))


def setup(clock, tmp_path, *, all_=True, side=True, auto=True, backend=None, **prm):
    """The bot with PRM_GROUPS_AUTO_ALL, PRM_GROUPS_AUTO_LINK and PRM_GROUP_HER_SIDE on (PRM_BOSS_GROUPS off unless a test
    says so), the admin handler wired; nobody registered, no group yet."""
    prm.setdefault("on", False)
    b = make(clock, tmp_path, backend=backend or AutoBackend(), prm_groups_auto_link="on" if auto else "off",
             prm_groups_auto_all="on" if all_ else "off", prm_friend_add_brand=BRAND,
             **({"prm_group_her_side": "on"} if side else {}), **prm)
    b.backend.groups.clear()
    b.backend.names.update({HER: "小美", AIDE: "测试助理", MATE: "路人测试"})
    wire(b)
    return b


def wire(b):
    handler = AdminCommandHandler()
    handler.set_group_links(b.prm.group_links)
    b.say = handler.handle


@pytest.fixture
def bot(clock, tmp_path):
    b = setup(clock, tmp_path)
    yield b
    stop(b)


def stop(b):
    b.prm.stop()
    b.relay.stop()


def group(b, chat=TEAM, name=TEAM_NAME, members=(ME, HER, AIDE)):
    """A group of the session list (nothing said in it yet)."""
    b.backend.groups[chat] = {"name": name, "members": list(members)}
    b.backend.active.setdefault(chat, b.clock.now - 30 * DAY)
    return chat


def say(b, sender, text, ago=0, chat=TEAM):
    """A line of the group ``ago`` seconds before now (WeChat's clock is the test's)."""
    return b.backend.say(chat, sender, text, b.clock.now - ago)


def gmsg(b, text, sender=HER, chat=TEAM):
    """A live line of a linked group as the watch hands it on (said in the fake's lines too)."""
    line = b.backend.say(chat, sender, text, b.clock.now)
    return {**line, "message_id": line["message_id"] + "w"}


def scan(b, after=bg.BOSS_SCAN_SEC + 1):
    b.clock.now += after
    return b.prm.boss_groups.auto_scan()


def told(b):
    return [text for chat, text in b.texts if chat == ADMIN]


def hook(b, chat=TEAM):
    row = b.prm.store.boss_group(chat)
    return b.prm.store.party(int(row["party_id"])) if row and row.get("party_id") else None


def job_of(b, chat=TEAM):
    return b.relay.store.latest_open(chat, drafts_only=True, system=False)


def reads(b, chat=TEAM):
    return b.backend.calls.count(f"lines:{chat}")


# ── off: nothing changes ─────────────────────────────────────────────────────

def test_with_the_switch_off_the_group_is_told_about_as_before(clock, tmp_path):
    b = setup(clock, tmp_path, all_=False)
    try:
        assert b.prm.boss_groups.auto_scan() == QUIET                 # (the baseline)
        group(b)
        b.clock.now += 120
        say(b, AIDE, "老师好，要个链接", ago=30)                         # (said after the baseline: a new group)
        assert scan(b) == {**QUIET, "told": 1}
        assert told(b) == [f"新群「{TEAM_NAME}」（3 人）还没接\n要接就回「接群 {TEAM_NAME}」\n"
                           f"不是合作群就回「不接群 {TEAM_NAME}」，以后不再提醒"]
        assert b.prm.store.boss_group(TEAM) is None and b.prm.store.parties() == []
        assert reads(b) == 0                                         # (nobody's lines are read for it)
        assert not b.prm.boss_groups.all_on and "auto_all" not in b.prm.snapshot()["boss_groups"]
        assert b.say(f"接群 {TEAM_NAME}").split("\n")[-1] == "2. 测试助理"   # (no 「机器人在等」 line)
    finally:
        stop(b)


# ── A. a group with no registered creator: taken by the scan itself ───────────

def test_the_group_name_has_her_name_the_deal_hangs_on_her(bot):
    """Her assistant asked something an hour ago; the group's name has 小美: the deal hangs on 小美 (registered, named after
    the group), unconfirmed; what waited is one draft that waits; no 开场白; the admin is told once."""
    group(bot)
    say(bot, AIDE, "老师好，要个链接", ago=3600)
    t = bot.clock.now
    assert bot.prm.boss_groups.auto_scan() == {**QUIET, "linked": 1}
    row = bot.prm.store.boss_group(TEAM)
    party = hook(bot)
    deal = bot.prm.store.deal_of(party["id"])
    assert (row["state"], row["manual"], row["picked"]) == ("linked", bg.AUTO, "title")
    assert (party["wxid"], party["name"], party["note"]) == (HER, "小美", f"自动接的群（{TEAM_NAME}）")
    assert bot.prm.boss_groups.unconfirmed(TEAM) and bot.prm.boss_groups.by_scan(TEAM)
    assert bot.prm.boss_groups.hooked(TEAM) == "title" and bot.prm.boss_groups.picked(TEAM) == ""
    assert bot.prm.is_party_group(TEAM) and bot.backend.watched[TEAM] == bot.clock.now - 3600 + 1
    [ev] = bot.prm.store.events(deal["id"], kinds=(bg.EVENT,))
    why = "群里没有登记过的达人，合作单挂在她那边的一个人身上（群名里有她的名字）"
    assert ev["actor"] == "system" and ev["detail"] == {"name": TEAM_NAME, "chat": TEAM, "new": True, "manual": True,
                                                        "auto": True, "why": why}
    assert event_out(ev)["name"] == f"自动接的群（{TEAM_NAME}）：{why}"
    job = job_of(bot)
    meta = json.loads(job["meta"])
    assert meta["link_first"] is True and "opening" not in meta and job["text"].endswith(bg.HER_SIDE_MARK + "老师好，要个链接")
    assert told(bot) == [
        f"已自动接群「{TEAM_NAME}」（3 人）：群里没有登记过的达人\n"
        f"· 合作单「小美」（{deal['id']} 号，新开的），挂在「小美」身上（群名里有她的名字）\n"
        "· 她那边 2 个人在群里说的话都起草（我们自己、老板说的不起草），在「待审批」里等你看；私聊只算「小美」的\n"
        "· 她那边最后 1 句还没人回，派了一份草稿\n"
        "· 确认以前、或者你发出去一份以前，这个群的草稿都等你看\n"
        f"对的话回「确认接群 {TEAM_NAME}」\n挂错了人回「接群 {TEAM_NAME}」改挂\n不是合作群就回「不接群 {TEAM_NAME}」"]
    _, packet = drafted(bot, chat=TEAM)
    assert (packet["status"], packet["route"]) == ("pending", "review")
    assert packet["meta"]["hold"] == HER_SIDE_HELD                    # (a line of her side in it: that reason first)
    assert scan(bot) == QUIET and scan(bot) == QUIET and len(told(bot)) == 1          # (said once)
    shown = bot.prm.snapshot()
    assert shown["boss_groups"]["auto_all"] is True and shown["boss_groups"]["manual_linked"] == 1
    [card] = [p for p in shown["parties"] if p["id"] == party["id"]]
    assert card["deal"]["unconfirmed_groups"] == [{"chat": TEAM, "name": TEAM_NAME}]
    assert card["deal"]["linked_groups"] == [{"chat": TEAM, "name": TEAM_NAME, "at": t, "auto": True}]


def test_no_name_in_the_group_name_the_first_of_her_side_to_speak(bot):
    group(bot, name="抖音合作群", members=(ME, HER, AIDE, MATE))
    say(bot, ME, "大家好，我是测试品牌的运营", ago=7200)
    say(bot, MATE, "收到", ago=5000)
    say(bot, HER, "样品什么时候到呀", ago=4000)
    assert bot.prm.boss_groups.auto_scan()["linked"] == 1
    party = hook(bot)
    assert (party["wxid"], party["name"], bot.prm.store.boss_group(TEAM)["picked"]) == (MATE, "路人测试", "first")
    [line] = told(bot)
    assert line.split("\n")[:3] == [
        "已自动接群「抖音合作群」（4 人）：群里没有登记过的达人",
        f"· 合作单「路人测试」（{bot.prm.store.deal_of(party['id'])['id']} 号，新开的），挂在「路人测试」身上（她那边第一个在群里说话的人）",
        "· 她那边 3 个人在群里说的话都起草（我们自己、老板说的不起草），在「待审批」里等你看；私聊只算「路人测试」的"]
    assert "· 群里最近 1 句记成了背景\n· 她那边最后 2 句还没人回，派了一份草稿\n" in line     # (ours; hers and her side's)


def test_nobody_of_her_side_spoke_it_waits_quietly_and_jie_qun_says_why(bot):
    """Only we spoke in it: nothing is done, nothing is told (never the 「…还没接」 line), its lines are not read again
    while nothing is said; 「接群 <群名>」 still works and says what the bot waits for; one line of her side: taken."""
    assert bot.prm.boss_groups.auto_scan() == QUIET                   # (the baseline: an existing group counts too)
    group(bot)
    say(bot, ME, "大家好", ago=60)
    assert scan(bot) == QUIET and told(bot) == [] and bot.prm.store.boss_group(TEAM) is None
    assert reads(bot) == 1 and scan(bot) == QUIET and reads(bot) == 1   # (nothing said since: not read again)
    assert bot.prm.boss_groups.all_waiting_why(TEAM) == bg.ALL_QUIET_WHY
    assert bot.say(f"接群 {TEAM_NAME}").split("\n") == [
        f"群「{TEAM_NAME}」（3 人）里谁是达人？回「是 编号」，「不接」作罢（30 分钟内有效）：", "1. 小美", "2. 测试助理",
        f"机器人在等：{bg.ALL_QUIET_WHY}。等不及就回「是 编号」现在接"]
    assert bot.say("不接").startswith(f"好的，群「{TEAM_NAME}」不接了")    # (a person's 「不接」 lasts)
    group(bot, chat="400000102@chatroom", name="小美二号群")
    say(bot, ME, "在吗", ago=30, chat="400000102@chatroom")
    scan(bot)
    say(bot, HER, "在的", ago=0, chat="400000102@chatroom")
    assert scan(bot)["linked"] == 1 and hook(bot, "400000102@chatroom")["wxid"] == HER
    assert bot.prm.store.boss_group(TEAM) is None and TEAM in json.loads(bot.prm.store.meta_value(bg.AUTO_STATE))["no"]


def test_jie_qun_by_hand_still_links_a_group_it_waits_on(bot):
    group(bot)
    bot.prm.boss_groups.auto_scan()
    bot.say(f"接群 {TEAM_NAME}")
    assert bot.say("是 2").startswith(f"接手了：群「{TEAM_NAME}」→ 测试助理（新登记的达人）")
    row = bot.prm.store.boss_group(TEAM)
    assert (row["manual"], row["picked"]) == (1, "") and not bot.prm.boss_groups.unconfirmed(TEAM)


def test_a_group_quiet_for_more_than_14_days_is_untouched_until_one_of_her_side_speaks(bot):
    group(bot)
    say(bot, HER, "上次说的样品呢", ago=15 * DAY)
    assert bot.prm.boss_groups.auto_scan() == QUIET and reads(bot) == 0       # (by the session time: not even read)
    assert scan(bot) == QUIET and reads(bot) == 0 and told(bot) == []
    say(bot, ME, "老师在吗", ago=0)                                     # we spoke: still nobody of her side
    assert scan(bot) == QUIET and reads(bot) == 1
    say(bot, AIDE, "在的", ago=0)
    assert scan(bot)["linked"] == 1
    assert hook(bot)["wxid"] == HER                                   # (the group's name has 小美)


def test_at_most_three_takeovers_a_scan(bot):
    chats = [f"40000020{n}@chatroom" for n in range(5)]
    for n, chat in enumerate(chats):
        group(bot, chat=chat, name=f"测试群{n}", members=(ME, f"wxid_side{n:02d}"))
        bot.backend.names[f"wxid_side{n:02d}"] = f"测试成员{n}"
        say(bot, f"wxid_side{n:02d}", "老师好", ago=600 + n, chat=chat)
    assert bot.prm.boss_groups.auto_scan()["linked"] == bg.ALL_TAKE_MAX == 3
    assert len(told(bot)) == 3
    waiting = [c for c in chats if bot.prm.store.boss_group(c) is None]
    assert len(waiting) == 2 and all(bot.prm.boss_groups.all_waiting_why(c) == bg.ALL_NEXT_WHY for c in waiting)
    assert scan(bot)["linked"] == 2 and len(told(bot)) == 5 and len(set(told(bot))) == 5
    assert scan(bot) == QUIET


def test_every_draft_waits_until_a_person_confirms_then_the_linked_groups_switch(clock, tmp_path):
    b = setup(clock, tmp_path, prm_linked_groups_auto="on")
    try:
        assert b.prm.set_auto_mode(True)["ok"]
        b.prm.store.set_gate("faq", "auto", b.clock.now)
        group(b)
        say(b, HER, "好的", ago=13 * 3600)                             # (within 14 days, before the catch-up's hours)
        assert b.prm.boss_groups.auto_scan()["linked"] == 1 and job_of(b) is None
        b.clock.now += 30
        b.prm.handle(gmsg(b, "你们家帽子多少钱呀"))
        _, packet = drafted(b, chat=TEAM)
        assert (packet["status"], packet["route"], packet["meta"]["hold"]) == ("pending", "review",
                                                                               AUTO_UNCONFIRMED_HELD)
        assert b.say(f"确认接群 {TEAM_NAME}") == (f"好的：群「{TEAM_NAME}」确认是 小美 的群了，之后的草稿和老板拉的群一样照门槛、"
                                               "下班时段、自动模式发")
        assert not b.prm.boss_groups.unconfirmed(TEAM)
        b.prm.decide(packet["id"], "drop")
        b.clock.now += 30
        b.prm.handle(gmsg(b, "还在吗"))
        _, later = drafted(b, "在的～", chat=TEAM)
        assert (later["status"], later["route"]) == ("approved", "auto")     # (the gate, as a confirmed group's)
    finally:
        stop(b)


def test_jie_qun_then_shi_n_moves_the_deal_to_another_member(bot):
    group(bot)
    say(bot, AIDE, "老师好", ago=60)
    bot.prm.boss_groups.auto_scan()
    party = hook(bot)
    deal = bot.prm.store.deal_of(party["id"])
    assert bot.say(f"接群 {TEAM_NAME}").split("\n") == [
        f"群「{TEAM_NAME}」是机器人自己接的群（群里没有登记过的达人）（还没确认）：合作单「小美」（{deal['id']} 号）挂在「小美」身上"
        "（群名里有她的名字）。改挂到谁？回「是 编号」，「不接」作罢（30 分钟内有效）：", "1. 测试助理",
        f"挂得对的话回「确认接群 {TEAM_NAME}」"]
    assert bot.say("是 1") == (f"改好了：群「{TEAM_NAME}」的合作单「小美」改挂在「测试助理」身上，私聊只算 TA 的；群里她那边的人照旧"
                              "都起草。这个群也算确认过了")
    moved = hook(bot)
    assert (moved["id"], moved["wxid"], moved["name"]) == (party["id"], AIDE, "小美")
    assert not bot.prm.boss_groups.unconfirmed(TEAM) and bot.prm.store.party_by_wxid(HER) is None
    names = [event_out(e)["name"] for e in bot.prm.store.events(deal["id"], kinds=(bg.EVENT,))]
    assert f"合作单改挂在群里她那边的另一个人身上（{TEAM_NAME}）：运营改的" in names


def test_when_the_hook_leaves_the_deal_moves_to_another_of_her_side(bot):
    group(bot)
    say(bot, AIDE, "老师好", ago=60)
    bot.prm.boss_groups.auto_scan()
    deal = bot.prm.store.deal_of(hook(bot)["id"])
    bot.texts.clear()
    bot.backend.groups[TEAM]["members"].remove(HER)
    bot.clock.now += bg.BOSS_SCAN_SEC + 1
    bot.prm.boss_groups.sweep()
    assert hook(bot)["wxid"] == AIDE and hook(bot)["name"] == "小美"
    assert told(bot) == [
        f"群「{TEAM_NAME}」（2 人）：合作单「小美」（{deal['id']} 号）挂着的「小美」退群了\n"
        "· 改挂在「测试助理」身上（她那边第一个在群里说话的人）\n"
        "· 群里她那边的人说的话照旧都起草；私聊只算「测试助理」的\n"
        f"对的话回「确认接群 {TEAM_NAME}」\n挂错了人回「接群 {TEAM_NAME}」改挂\n不是合作群就回「不接群 {TEAM_NAME}」"]
    assert bot.prm.boss_groups.unconfirmed(TEAM)                      # (the scan moved it: still a person's to confirm)


def test_when_nobody_else_can_be_chosen_the_deal_says_so_until_one_speaks(bot):
    group(bot, name="抖音合作群")
    say(bot, HER, "老师好", ago=60)
    bot.prm.boss_groups.auto_scan()
    assert hook(bot)["wxid"] == HER
    bot.backend.groups[TEAM]["members"].remove(HER)
    bot.clock.now += bg.BOSS_SCAN_SEC + 1
    bot.prm.boss_groups.sweep()
    deal = bot.prm.store.deal_of(hook(bot)["id"])
    [notice] = [n for n in deal["notices"] if n["key"] == bg.LEFT_NOTICE + TEAM]
    assert notice["text"] == bg.ALL_LEFT_TEXT and hook(bot)["wxid"] == HER
    assert bot.prm.handle(gmsg(bot, "样品到了", sender=AIDE)) is True    # (her side: still drafted)
    bot.clock.now += bg.BOSS_SCAN_SEC + 1
    bot.prm.boss_groups.sweep()
    assert hook(bot)["wxid"] == AIDE
    assert not any(n["key"] == bg.LEFT_NOTICE + TEAM for n in bot.prm.store.deal_of(hook(bot)["id"])["notices"])


def test_a_boss_in_it_makes_it_her_three_party_group_and_his_lines_are_not_her_sides(bot):
    group(bot, members=(ME, BOSS_ID, HER, AIDE))
    say(bot, BOSS_ID, "拉个群方便沟通", ago=120)
    assert bot.prm.boss_groups.auto_scan() == QUIET and bot.prm.store.boss_group(TEAM) is None   # (the boss is no her)
    say(bot, AIDE, "老师好", ago=0)
    assert scan(bot)["linked"] == 1
    party = hook(bot)
    group_ = bot.prm.store.deal_of(party["id"])["three_party"]
    assert (party["wxid"], group_["state"], group_["by"], group_["chat"], group_["why"]) == (
        HER, "created", "manual", TEAM, bg.AUTO_LINK_WHY)
    assert bot.prm.store.boss_group(TEAM)["boss"] == [{"wxid": BOSS_ID, "name": BOSS}]
    assert "她那边 2 个人在群里说的话都起草" in told(bot)[0]


def test_an_old_boss_made_group_the_boss_scan_does_not_take_is_taken(clock, tmp_path):
    """PRM_BOSS_GROUPS on too: a group the boss made before the boss scan's baseline is never the boss scan's; with nobody
    registered in it, this rule takes it once her side speaks."""
    b = setup(clock, tmp_path, on=True)
    try:
        group(b, members=(ME, BOSS_ID, HER, AIDE))
        assert b.prm.boss_groups.sweep() == 0                        # (the boss scan's baseline has it)
        say(b, HER, "老师好", ago=0)
        b.clock.now += bg.BOSS_SCAN_SEC + 1
        b.prm.boss_groups.sweep()
        row = b.prm.store.boss_group(TEAM)
        assert (row["state"], row["manual"], row["picked"]) == ("linked", bg.AUTO, "title")
    finally:
        stop(b)


@pytest.mark.parametrize("how", ["refused", "stopped", "too_big", "three_party", "ignored_on_the_card"])
def test_groups_a_person_refused_or_stopped_bigger_ones_and_a_deals_own_three_party_group_are_never_taken(
        clock, tmp_path, how):
    b = setup(clock, tmp_path, on=how == "ignored_on_the_card")
    try:
        members = (ME, HER, AIDE, *(f"wxid_guest{n:02d}" for n in range(5))) if how == "too_big" else (ME, HER, AIDE)
        group(b, members=members)
        if how == "refused":
            assert b.say(f"不接群 {TEAM_NAME}").startswith("已记下：")
        elif how == "stopped":
            say(b, AIDE, "老师好", ago=120)
            assert b.prm.boss_groups.auto_scan()["linked"] == 1
            assert b.say(f"不接群 {TEAM_NAME}").startswith("不接了：")
        elif how == "three_party":
            other = b.prm.register(CREATOR, "测试达人", "测试")             # (her deal's 三方群 is this group: she left it)
            deal = b.prm.store.deal_of(other["id"])
            b.prm.store.update_deal(deal["id"], b.clock.now, three_party={
                "state": "created", "at": b.clock.now, "by": "console", "chat": TEAM, "name": TEAM_NAME, "members": 3})
        elif how == "ignored_on_the_card":
            b.prm.boss_groups.sweep()
            b.prm.store.add_boss_group(TEAM, name=TEAM_NAME, found_at=b.clock.now, now=b.clock.now, state="pending",
                                       members=[{"wxid": HER, "name": "小美"}, {"wxid": AIDE, "name": "测试助理"}],
                                       boss=[{"wxid": BOSS_ID, "name": BOSS}])
            assert b.prm.boss_groups.ignore(TEAM) == {"ok": True}
        texts = len(told(b))
        for n in range(3):
            say(b, AIDE, f"有人吗{n}", ago=0)
            scan(b)
        row = b.prm.store.boss_group(TEAM)
        assert row is None or row["state"] in ("gone", "ignored")
        assert b.prm.store.party_by_wxid(AIDE) is None and len(told(b)) == texts
    finally:
        stop(b)


# ── B. registered creators in the group: fewer questions ──────────────────────

FRIEND = "wxid_newfriend09"               # a new friend the bot registered by itself (PRM_AUTO_REGISTER)


def test_an_auto_registered_new_friend_alone_in_a_group_is_linked_without_asking(bot):
    party = bot.prm.store.add_party(FRIEND, "新好友测试", "自动登记（新好友）", auto=True)
    group(bot, name="内部运营群", members=(ME, FRIEND, AIDE))
    assert bot.prm.boss_groups.auto_scan()["linked"] == 1
    row = bot.prm.store.boss_group(TEAM)
    assert (row["party_id"], row["manual"], row["picked"]) == (party["id"], bg.AUTO, "")
    assert told(bot)[0].startswith(f"已自动接群：{bg.AUTO_WHY}\n· 群「内部运营群」→ 新好友测试（已登记）")
    assert bot.prm.boss_groups.unconfirmed(TEAM) and bot.prm.boss_groups.asked_by_scan(TEAM) is None


@pytest.mark.parametrize("doubt", ["stopped", "three_party", "ours"])
def test_the_other_doubts_still_ask(clock, tmp_path, doubt):
    b = setup(clock, tmp_path, **({"prm_group_ours": "测试同事"} if doubt == "ours" else {}))
    try:
        her = b.prm.register(CREATOR, "小美", "测试达人")
        members = [ME, CREATOR, AIDE]
        if doubt == "stopped":
            other = b.prm.register(SECOND, "测试达人乙", "测试")
            b.prm.set_active(other["id"], False)
            members.append(SECOND)
        elif doubt == "three_party":
            deal = b.prm.store.deal_of(her["id"])
            b.prm.store.update_deal(deal["id"], b.clock.now, three_party={"state": "unsure", "by": "console",
                                                                          "at": b.clock.now})
            members = [ME, CREATOR, BOSS_ID]
        group(b, members=members)
        b.prm.boss_groups.auto_scan()
        want = {"stopped": bg.AUTO_STOPPED_DOUBT, "three_party": bg.AUTO_THREE_DOUBT, "ours": bg.AUTO_OURS_DOUBT}[doubt]
        assert b.prm.boss_groups.asked_by_scan(TEAM)["why"] == want and b.prm.store.boss_group(TEAM) is None
    finally:
        stop(b)


def test_of_two_registered_creators_the_one_a_person_treated_as_one_is_linked(bot):
    bot.prm.register(CREATOR, "小美", "测试达人")
    other = bot.prm.register(SECOND, "测试达人乙", "测试")
    assert bot.prm.set_draft_note(bot.prm.store.deal_of(other["id"])["id"], "她做直播")["ok"]
    group(bot, name="直播对接群", members=(ME, CREATOR, SECOND, BD))
    assert bot.prm.boss_groups.auto_scan() == {**QUIET, "linked": 1}
    assert bot.prm.store.boss_group(TEAM)["party_id"] == other["id"]
    deal = bot.prm.store.deal_of(other["id"])
    [ev] = bot.prm.store.events(deal["id"], kinds=(bg.EVENT,))
    assert ev["detail"]["why"] == bg.ALL_TREATED_WHY
    assert told(bot)[0].split("\n")[:2] == [f"已自动接群：{bg.ALL_TREATED_WHY}",
                                            f"· 群「直播对接群」→ 测试达人乙（已登记），合作单 {deal['id']} 号"]


def test_of_two_registered_creators_the_one_the_group_name_has_is_linked_else_a_person_says(clock, tmp_path):
    for name, want in (("乙姐专场", SECOND), ("直播对接群", None)):
        b = setup(clock, tmp_path / name)
        try:
            b.prm.register(CREATOR, "小美", "测试达人")
            other = b.prm.register(SECOND, "乙姐", "测试")                # (her 称呼 is what the group's name has)
            group(b, name=name, members=(ME, CREATOR, SECOND))
            out = b.prm.boss_groups.auto_scan()
            if want:
                assert out["linked"] == 1 and b.prm.store.boss_group(TEAM)["party_id"] == other["id"]
                assert told(b)[0].startswith(f"已自动接群：{bg.ALL_TITLE_WHY}\n")
            else:
                assert out["linked"] == 0 and b.prm.boss_groups.asked_by_scan(TEAM) is not None
                assert b.prm.store.boss_group(TEAM) is None
        finally:
            stop(b)


def test_with_the_switch_off_the_new_friend_and_two_creators_are_asked_about_as_before(clock, tmp_path):
    b = setup(clock, tmp_path, all_=False)
    try:
        b.prm.store.add_party(FRIEND, "新好友测试", "自动登记（新好友）", auto=True)
        group(b, name="内部运营群", members=(ME, FRIEND, AIDE))
        b.prm.register(CREATOR, "小美", "测试达人")
        other = b.prm.register(SECOND, "乙姐", "测试")
        group(b, chat="400000103@chatroom", name="乙姐专场", members=(ME, CREATOR, SECOND))
        assert b.prm.boss_groups.auto_scan()["linked"] == 0
        assert b.prm.boss_groups.asked_by_scan(TEAM)["why"] == bg.AUTO_NEW_FRIEND_DOUBT
        assert b.prm.boss_groups.asked_by_scan("400000103@chatroom") is not None
        assert b.prm.store.boss_group("400000103@chatroom") is None and other["name"] == "乙姐"
    finally:
        stop(b)


# ── C. a 老板拉的群 not certainly new ──────────────────────────────────────────

PG = "500000101@chatroom"
PG_NAME = "抖音合作群"


def boss_setup(clock, tmp_path, **kw):
    b = setup(clock, tmp_path, backend=PickBackend(), on=True, prm_boss_group_pick="on", **kw)
    b.backend.groups.clear()
    return b


def boss_makes_maybe(b, members, name=PG_NAME):
    """The boss scan's baseline, then a group with a boss and no line that we were added: not certainly new."""
    if b.prm.store.meta_value(bg.BASELINE) is None:
        assert b.prm.boss_groups.scan() == 0
    b.backend.groups[PG] = {"name": name, "members": list(members), "created_at": b.clock.now}
    b.backend.active[PG] = b.clock.now
    b.clock.now += bg.BOSS_SCAN_SEC + 1
    return b.prm.boss_groups.scan()


def test_a_boss_group_not_certainly_new_is_taken_once_one_of_her_side_speaks(clock, tmp_path):
    b = boss_setup(clock, tmp_path)
    try:
        assert boss_makes_maybe(b, (ME, BOSS_ID, HER, AIDE)) == 0
        row = b.prm.store.boss_group(PG)
        assert (row["state"], row["why"]) == ("pending", bg.MAYBE_WHY)
        assert b.say(f"接群 {PG_NAME}") == (f"群「{PG_NAME}」是老板拉的群，还没接手：{bg.MAYBE_PICK_WHY.rsplit('：', 1)[0]}。"
                                         "要现在接就到控制台「合作单」页顶上的「老板拉的群」卡片里点她的「是她」")
        reads = b.backend.calls.count("group_members"), b.backend.calls.count(f"lines:{PG}")
        b.clock.now += bg.BOSS_SCAN_SEC + 1
        assert b.prm.boss_groups.scan() == 0                         # (nothing said there since: not read again)
        assert (b.backend.calls.count("group_members"), b.backend.calls.count(f"lines:{PG}")) == reads
        b.backend.say(PG, AIDE, "老师好", b.clock.now)
        b.clock.now += bg.BOSS_SCAN_SEC + 1
        assert b.prm.boss_groups.scan() == 1
        party = hook(b, PG)
        row = b.prm.store.boss_group(PG)
        assert (party["wxid"], row["picked"], row["manual"], row["why"]) == (AIDE, "first", 0, "")
        assert b.prm.boss_groups.unconfirmed(PG)
        [line] = told(b)
        assert line.split("\n")[:3] == [
            f"已自动接手老板拉的群「{PG_NAME}」（4 人）",
            f"· 合作单「测试助理」（{b.prm.store.deal_of(party['id'])['id']} 号，新开的），挂在「测试助理」身上（她那边第一个在群里说话的人）",
            "· 拿不准是不是新拉的群（可能是以前就有的群），机器人照样接手了"]
        _, packet = drafted(b, chat=PG)
        assert packet["meta"]["hold"] == PICK_UNCONFIRMED_HELD          # (the hook's own line: unconfirmed)
    finally:
        stop(b)


def test_a_boss_group_not_certainly_new_with_one_person_is_hers_at_once(clock, tmp_path):
    b = boss_setup(clock, tmp_path)
    try:
        assert boss_makes_maybe(b, (ME, BOSS_ID, HER)) == 1              # (the very scan that found it)
        row = b.prm.store.boss_group(PG)
        assert (hook(b, PG)["wxid"], row["picked"]) == (HER, "only")
        assert "挂在「小美」身上（群里除了我们和老板只有她）" in told(b)[0]
    finally:
        stop(b)


@pytest.mark.parametrize("why", ["off", "stopped", "registered"])
def test_a_boss_group_with_another_reason_or_the_switch_off_keeps_waiting(clock, tmp_path, why):
    b = boss_setup(clock, tmp_path, all_=why != "off")
    try:
        if why in ("stopped", "registered"):
            other = b.prm.register(MATE, "路人测试", "测试")
            if why == "stopped":
                b.prm.set_active(other["id"], False)
        boss_makes_maybe(b, (ME, BOSS_ID, HER, AIDE, MATE))
        b.backend.say(PG, AIDE, "老师好", b.clock.now)
        for _ in range(2):
            b.clock.now += bg.BOSS_SCAN_SEC + 1
            assert b.prm.boss_groups.scan() == 0
        assert b.prm.store.boss_group(PG)["state"] == "pending" and told(b) == []
    finally:
        stop(b)


# ── prerequisites, the Mac's edge side, a restart, the log ───────────────────

@pytest.mark.parametrize("missing", ["her_side", "auto_link"])
def test_without_what_it_needs_nothing_of_it_runs(clock, tmp_path, missing, caplog):
    with caplog.at_level(logging.INFO, logger="src.prm.boss_groups"):
        b = setup(clock, tmp_path, side=missing != "her_side", auto=missing != "auto_link")
    try:
        assert "PRM_GROUPS_AUTO_ALL is on, but it counts only with" in caplog.text
        assert not b.prm.boss_groups.all_on and "auto_all" not in b.prm.snapshot()["boss_groups"]
        b.prm.boss_groups.auto_scan()
        group(b)
        b.clock.now += 120
        say(b, AIDE, "老师好", ago=30)
        out = scan(b)
        assert b.prm.store.boss_group(TEAM) is None and b.prm.store.parties() == []
        if missing == "her_side":
            assert out == {**QUIET, "told": 1} and told(b)[0].startswith(f"新群「{TEAM_NAME}」（3 人）还没接")
        else:
            assert out is None and told(b) == []
    finally:
        stop(b)


def test_never_on_the_macs_edge_side(clock, tmp_path):
    b = setup(clock, tmp_path, wechat_backend="edge")
    try:
        assert not b.prm.boss_groups.all_on
        group(b)
        say(b, AIDE, "老师好", ago=30)
        b.prm.boss_groups.auto_scan()
        assert b.prm.store.boss_group(TEAM) is None and b.prm.store.parties() == []
    finally:
        stop(b)


def test_what_it_did_and_what_it_waits_for_survive_a_restart(clock, tmp_path):
    b = setup(clock, tmp_path)
    try:
        group(b)
        say(b, AIDE, "老师好", ago=60)
        quiet = group(b, chat="400000104@chatroom", name="另一个群", members=(ME, MATE))
        say(b, ME, "在吗", ago=60, chat=quiet)
        b.send_ok = False
        assert b.prm.boss_groups.auto_scan()["linked"] == 1
        assert json.loads(b.prm.store.meta_value(bg.AUTO_STATE))["owed"]
        b.send_ok = True
        backend = AutoBackend()
        backend.groups, backend.names, backend.lines, backend.active = (b.backend.groups, b.backend.names,
                                                                        b.backend.lines, b.backend.active)
        restart(b, backend)
        wire(b)
        assert b.prm.boss_groups.unconfirmed(TEAM) and b.prm.boss_groups.hooked(TEAM) == "title"
        assert b.prm.boss_groups.by_scan(TEAM)
        b.texts.clear()
        assert scan(b) == QUIET and [t.split("\n")[0] for t in told(b)] == [
            f"已自动接群「{TEAM_NAME}」（3 人）：群里没有登记过的达人"]
        assert b.prm.store.boss_group(quiet) is None and len(told(b)) == 1     # (still waits, nothing said of it)
        say(b, MATE, "你好", ago=0, chat=quiet)
        assert scan(b)["linked"] == 1 and hook(b, quiet)["wxid"] == MATE
        assert b.say(f"接群 {TEAM_NAME}").startswith(f"群「{TEAM_NAME}」是机器人自己接的群（群里没有登记过的达人）（还没确认）")
    finally:
        stop(b)


def test_the_log_has_no_names(bot, caplog):
    group(bot)
    say(bot, AIDE, "老师好，要个链接", ago=60)
    with caplog.at_level(logging.DEBUG):
        bot.prm.boss_groups.auto_scan()
        bot.say(f"接群 {TEAM_NAME}")
        bot.say("是 1")
    assert bot.prm.store.boss_group(TEAM)["state"] == "linked"
    for word in ("小美", "测试助理", "测试品牌", HER, AIDE, "老师好"):
        assert word not in caplog.text, word
    assert "no registered creator in it; the scan took it itself (title; 2 of her side there)" in caplog.text


# ── a big group under a cap of 20 (the operator's largest has 17) ─────────────

BIG = "400000301@chatroom"


def big_group(b, names, chat=BIG, name="小美 抖音合作"):
    side = [f"wxid_bigside{n:02d}" for n in range(len(names))]
    for wxid, shown in zip(side, names):
        b.backend.names[wxid] = shown
    b.backend.groups[chat] = {"name": name, "members": [ME, BOSS_ID, *side]}
    b.backend.active[chat] = b.clock.now - 3600
    return side


@pytest.mark.parametrize("two", [False, True])
def test_a_group_of_17_under_a_cap_of_20_is_taken_and_the_notice_counts_its_people(clock, tmp_path, two):
    b = setup(clock, tmp_path, prm_boss_group_max=20)
    try:
        names = ["小美", *(f"测试成员{n:02d}" for n in range(1, 15))]
        if two:
            names[5] = "小美助理"                                      # (two names the group's name has: no match)
        side = big_group(b, names)
        assert len(b.backend.groups[BIG]["members"]) == 17
        b.backend.say(BIG, side[9], "老师们好", b.clock.now - 600)
        b.backend.say(BIG, side[0], "样品收到了", b.clock.now - 300)
        assert b.prm.boss_groups.auto_scan()["linked"] == 1
        want = side[9] if two else side[0]
        assert hook(b, BIG)["wxid"] == want
        assert b.prm.store.boss_group(BIG)["picked"] == ("first" if two else "title")
        [line] = told(b)
        assert line.startswith("已自动接群「小美 抖音合作」（17 人）：群里没有登记过的达人\n")
        assert "她那边 15 个人在群里说的话都起草" in line
        body = line.replace("小美 抖音合作", "")                       # (the deal is named 小美 after the group)
        assert [n for n in names if n in body and n not in (names[9] if two else "小美", "小美")] == []   # (counts only)
    finally:
        stop(b)


def test_the_same_group_under_the_default_cap_is_untouched(clock, tmp_path):
    b = setup(clock, tmp_path)
    try:
        side = big_group(b, ["小美", *(f"测试成员{n:02d}" for n in range(1, 15))])
        b.backend.say(BIG, side[0], "样品收到了", b.clock.now - 300)
        for _ in range(3):
            assert scan(b) == QUIET
        assert reads(b, BIG) == 0 and told(b) == [] and b.prm.store.parties() == []
    finally:
        stop(b)


def test_many_big_quiet_groups_are_read_within_the_scans_budget(clock, tmp_path):
    """30 groups of 17 under a cap of 20, nobody of her side ever spoke (we did): each scan reads at most AUTO_READS_MAX
    groups' members and lines together; once read, a group's lines are not read again while nothing is said there."""
    b = setup(clock, tmp_path, prm_boss_group_max=20)
    try:
        chats = [f"40000040{n:02d}@chatroom" for n in range(30)]
        for n, chat in enumerate(chats):
            big_group(b, [f"成员{n:02d}{k:02d}" for k in range(15)], chat=chat, name=f"测试大群{n:02d}")
            b.backend.say(chat, ME, "大家好", b.clock.now - 600 - n)
        counts = []
        for _ in range(6):
            before = len(b.backend.calls)
            assert b.prm.boss_groups.auto_scan()["linked"] == 0
            done = b.backend.calls[before:]
            counts.append(sum(1 for c in done if c == "group_members" or c.startswith("lines:")))
            b.clock.now += bg.BOSS_SCAN_SEC + 1
        assert counts == [bg.AUTO_READS_MAX, bg.AUTO_READS_MAX, bg.AUTO_READS_MAX, 0, 0, 0], counts
        assert all(reads(b, chat) == 1 for chat in chats)                # (each read once, all in the end)
        assert counts[-1] == 0 and told(b) == []
    finally:
        stop(b)


# ── review 2026-11-18 fix 1: nothing goes out by itself to a hook before a person confirmed the group ──

def hooked_by_title(b, *, friend=True):
    """Her team's group taken by the title rule: the deal hangs on 小美 (HER); ``friend``: she has a private chat with
    us.  The catch-up draft of her assistant's line, if any, is left alone."""
    if friend:
        b.backend.friends.add(HER)
    group(b)
    say(b, AIDE, "老师好", ago=13 * 3600)                              # (before the catch-up's hours: no draft)
    assert b.prm.boss_groups.auto_scan()["linked"] == 1 and hook(b)["wxid"] == HER
    return hook(b)


def test_every_draft_of_the_hooks_private_chat_waits_until_a_person_confirms_the_group(clock, tmp_path):
    """Gates auto, the 下班时段 all day and 自动模式 on: the hook writes in private; her job is not told it is night, its
    draft waits with its own reason (the card and the WeChat notice say it), no 「稍等」 goes to her.  Once the group is
    confirmed (「确认接群」), her next private draft goes by the ordinary rules."""
    b = setup(clock, tmp_path, prm_night_auto_hours="00:00-23:59", prm_holding_min=1, prm_wechat_review="on")
    try:
        assert b.prm.set_auto_mode(True)["ok"]
        b.prm.store.set_gate("faq", "auto", b.clock.now)
        hooked_by_title(b)
        assert b.prm.boss_groups.hook_unconfirmed(HER) == TEAM
        b.clock.now += 30
        b.prm.handle(b.msg("你们家帽子多少钱呀", chat=HER))
        job = job_of(b, HER)
        assert "night" not in json.loads(job["meta"])
        _, packet = drafted(b, chat=HER)
        assert (packet["status"], packet["route"], packet["meta"]["hold"]) == ("pending", "review", bg.ALL_HOOK_HELD)
        [shown] = [p for p in b.prm.snapshot()["pending"] if p["id"] == packet["id"]]
        assert shown["hold"] == bg.ALL_HOOK_HELD
        assert f"（{bg.ALL_HOOK_HELD}）" in b.prm.wechat_review.notification_text(packet).split("\n")
        b.clock.now += 120
        assert b.prm.send_holding_replies() == 0 and b.prm.send_approved() == 0
        assert [chat for chat, _ in b.texts if chat == HER] == []      # (nothing reached her by itself)
        assert b.say(f"确认接群 {TEAM_NAME}").startswith(f"好的：群「{TEAM_NAME}」确认是 小美 的群了")
        assert b.prm.boss_groups.hook_unconfirmed(HER) == ""
        b.prm.decide(packet["id"], "drop")
        b.clock.now += 30
        b.prm.handle(b.msg("还在吗", chat=HER))
        assert "night" in json.loads(job_of(b, HER)["meta"])
        _, later = drafted(b, "在的～", chat=HER)
        assert later["status"] == "approved" and "hold" not in later["meta"]
        b.prm.send_approved()
        assert (HER, "在的～") in b.texts
    finally:
        stop(b)


def test_a_person_sending_her_private_draft_does_not_confirm_the_group(bot):
    hooked_by_title(bot)
    bot.clock.now += 30
    bot.prm.handle(bot.msg("在吗", chat=HER))
    _, packet = drafted(bot, chat=HER)
    assert packet["meta"]["hold"] == bg.ALL_HOOK_HELD and bot.prm.decide(packet["id"], "send")["ok"]
    bot.prm.send_approved()
    assert (HER, "好的～我看一下") in bot.texts                          # (a person sent it: it goes)
    assert bot.prm.boss_groups.unconfirmed(TEAM) and bot.prm.boss_groups.hook_unconfirmed(HER) == TEAM


def test_a_shipping_notice_a_gate_approved_for_the_hook_goes_back_to_review(bot):
    party = hooked_by_title(bot)
    bot.prm.store.set_gate("shipping_notice", "auto", bot.clock.now)
    deal = bot.prm.store.deal_of(party["id"])
    out = bot.prm.deal_action("shipment", {"deal_id": deal["id"], "carrier": "顺丰", "waybill": "SF1234567890"})
    notice = bot.prm.store.packet(out["packet"])
    assert notice["chat_id"] == HER and (notice["status"], notice["route"]) == ("approved", "auto")
    assert bot.prm.send_approved() == 0 and [c for c, _ in bot.texts if c != ADMIN] == []
    notice = bot.prm.store.packet(notice["id"])
    assert (notice["status"], notice["route"], notice["meta"]["hold"]) == ("pending", "review", bg.ALL_HOOK_HELD)
    assert bot.prm.decide(notice["id"], "send")["ok"] and bot.prm.send_approved() == 1      # (a person: once)
    assert [c for c, _ in bot.texts if c != ADMIN] == [HER]


def test_a_boss_groups_picked_hook_and_an_ordinary_creator_are_not_held(clock, tmp_path):
    """Only the hooks of rule A: a 老板拉的群's hook (rule C here, PRM_BOSS_GROUP_PICK's way) and an ordinary creator's
    private drafts go by the gates as before."""
    b = boss_setup(clock, tmp_path)
    try:
        b.prm.store.set_gate("faq", "auto", b.clock.now)
        her = b.prm.register(CREATOR, "测试达人", "测试")
        assert boss_makes_maybe(b, (ME, BOSS_ID, HER)) == 1             # (rule C: the boss group's hook is 小美)
        assert hook(b, PG)["wxid"] == HER and b.prm.boss_groups.unconfirmed(PG)
        assert b.relay.store.cancel_if_pending(job_of(b, PG)["id"], b.clock.now)   # (the group's own job: not this)
        for wxid in (HER, CREATOR):
            assert b.prm.boss_groups.hook_unconfirmed(wxid) == ""
            b.clock.now += 30
            b.prm.handle(b.msg("在吗", chat=wxid))
            _, packet = drafted(b, chat=wxid)
            assert (packet["status"], packet["route"]) == ("approved", "auto") and "hold" not in packet["meta"], wxid
        assert her["wxid"] == CREATOR
    finally:
        stop(b)


def test_with_the_switch_off_nobodys_private_chat_is_held(clock, tmp_path):
    b = setup(clock, tmp_path, all_=False)
    try:
        b.prm.store.set_gate("faq", "auto", b.clock.now)
        b.prm.register(CREATOR, "测试达人", "测试")
        b.prm.handle(b.msg("在吗", chat=CREATOR))
        _, packet = drafted(b, chat=CREATOR)
        assert (packet["status"], packet["route"]) == ("approved", "auto") and "hold" not in packet["meta"]
        assert b.prm._hand_hold(CREATOR) == ""
    finally:
        stop(b)


# ── review 2026-11-18 fix 2: rule A prefers a member who is in no other group ──

STAFF = "wxid_agencystaff01"              # an agency's staff, in two creators' groups
OWN1, OWN2 = "wxid_ownmember01", "wxid_ownmember02"


def agency(b):
    b.backend.names.update({STAFF: "测试经纪", OWN1: "达人甲", OWN2: "达人乙"})
    one = group(b, chat="400000501@chatroom", name="春季合作一", members=(ME, STAFF, OWN1))
    two = group(b, chat="400000502@chatroom", name="春季合作二", members=(ME, STAFF, OWN2))
    say(b, STAFF, "老师们好，样品到了说一声", ago=600, chat=one)
    say(b, STAFF, "这边也一样", ago=500, chat=two)
    return one, two


def test_a_shared_staff_member_who_alone_speaks_is_hooked_nowhere_the_groups_own_members_are(bot):
    """The agency's staff speaks in both groups, each has a member of its own who did not speak: both groups are taken,
    each hung on its own member (rule 3); the staff is registered in neither and her lines are drafted as her side's in
    both."""
    one, two = agency(bot)
    assert bot.prm.boss_groups.auto_scan()["linked"] == 2
    assert (hook(bot, one)["wxid"], hook(bot, two)["wxid"]) == (OWN1, OWN2)
    assert {bot.prm.store.boss_group(c)["picked"] for c in (one, two)} == {"own"}
    assert bot.prm.store.party_by_wxid(STAFF, include_inactive=True) is None
    for line in told(bot):
        assert "（" + bg.PICK_HOW[bg.PICK_OWN] + "）" in line.split("\n")[1]
        assert bg.PICK_HOW[bg.PICK_OWN] == "她那边在别的群里出现最少的那位（说过话的人都在更多的群里）"
    for chat in (one, two):
        if job_of(bot, chat) is not None:                            # (the catch-up's job of her lines: not this)
            assert bot.relay.store.cancel_if_pending(job_of(bot, chat)["id"], bot.clock.now)
        bot.clock.now += 30
        assert bot.prm.handle(gmsg(bot, "链接发一下", sender=STAFF, chat=chat)) is True
        assert job_of(bot, chat)["text"].split("\n")[-1].endswith(bg.HER_SIDE_MARK + "链接发一下"), chat


def test_the_first_speaker_who_is_in_no_other_group_is_preferred(bot):
    one, _ = agency(bot)
    say(bot, OWN1, "我是达人本人", ago=400, chat=one)
    bot.prm.boss_groups.auto_scan()
    assert hook(bot, one)["wxid"] == OWN1 and bot.prm.store.boss_group(one)["picked"] == "first_own"
    [line] = [t for t in told(bot) if "春季合作一" in t.split("\n")[0]]
    assert "挂在「达人甲」身上（她那边说过话的人里，在别的群里出现最少的那位）" in line


def test_with_one_big_group_of_everybody_the_member_in_the_fewest_other_groups_is_the_groups_own(clock, tmp_path):
    """Review 2026-11-18: the agency also has one big group with everybody in it, so each member of a creator's group
    is in another group too.  The staff member is in three groups, each creator in two: each small group still hangs on
    its own creator (the one in the fewest other groups), the staff is registered nowhere."""
    b = setup(clock, tmp_path)
    try:
        one, two = agency(b)
        big = group(b, chat="400000509@chatroom", name="春季合作大群", members=(ME, STAFF, OWN1, OWN2))
        assert bg._key("春季合作大群")                              # (a name no member's name is in)
        b.prm.boss_groups.auto_scan()
        assert (hook(b, one)["wxid"], hook(b, two)["wxid"]) == (OWN1, OWN2)
        assert {b.prm.store.boss_group(c)["picked"] for c in (one, two)} == {"own"}
        assert b.prm.store.party_by_wxid(STAFF, include_inactive=True) is None
        assert not b.prm.boss_groups.is_linked(big)                  # (nobody of her side spoke there: it waits)
    finally:
        stop(b)


def test_a_group_whose_members_are_all_in_another_group_too_is_hung_on_its_first_speaker(bot):
    one = group(bot, chat="400000601@chatroom", name="春季合作一", members=(ME, STAFF, OWN1))
    group(bot, chat="400000602@chatroom", name="春季合作二", members=(ME, STAFF, OWN1))
    bot.backend.names.update({STAFF: "测试经纪", OWN1: "达人甲"})
    say(bot, OWN1, "老师好", ago=600, chat=one)
    say(bot, STAFF, "收到", ago=500, chat=one)
    bot.prm.boss_groups.auto_scan()
    assert hook(bot, one)["wxid"] == OWN1 and bot.prm.store.boss_group(one)["picked"] == "first"


def test_rule_a_waits_until_every_group_of_the_list_was_read_once(clock, tmp_path):
    """Who is in another group too can only be known once every group was read: with more groups than one scan reads,
    nothing is taken by rule A until the first pass is through (「接群」 says so meanwhile)."""
    b = setup(clock, tmp_path)
    try:
        for n in range(bg.AUTO_READS_MAX + 5):
            chat = f"40000070{n:02d}@chatroom"
            group(b, chat=chat, name=f"测试群{n:02d}", members=(ME, f"wxid_side{n:02d}"))
            say(b, f"wxid_side{n:02d}", "老师好", ago=600 + n, chat=chat)
        assert b.prm.boss_groups.auto_scan()["linked"] == 0
        assert {b.prm.boss_groups.all_waiting_why(f"40000070{n:02d}@chatroom") for n in range(3)} == {bg.ALL_FIRST_WHY}
        assert scan(b)["linked"] == bg.ALL_TAKE_MAX
    finally:
        stop(b)
