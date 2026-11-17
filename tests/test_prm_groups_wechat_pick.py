"""老板拉的群在微信里选 (PRM_GROUPS_WECHAT_PICK, 2026-11-16; src/prm/group_link.py ``_card_ask``, src/prm/boss_groups.py
``_card_notices``).

The real case: a 老板拉的群 the scan found waited on the console's 「老板拉的群」 card for 「是她」 for two days, unnoticed;
「接群」 in WeChat sent the admin to the console.  With the switch on: 「接群 <群名>」 asks who is the creator with the card's
own people (its order, the marks, why it waits), 「是 N」 is the card's 「是她」 for that member (BossGroups ``pick``, the
admin as the actor: the same checks and result as a click), 「不接」 only drops the question; the card keeps working and
whichever comes first counts.  The admin is told once when such a group starts waiting (not the groups waiting when the
switch first ran, nor quiet ones; queued, capped, tried again, kept across a restart).  With it off: as before.

The backend is the pick tests' fake (session list, members, lines); the relay, the PRM service and the admin handler are
real.  Every name, id and number is made up: the creator is 小美, the boss 老板测试, our brand 测试品牌.
"""

import json
import time

import pytest

from test_prm import ADMIN, CREATOR, Clock
from test_prm_boss_group_pick import ASSIST, OTHER, PG, TITLE, PickBackend, hook, setup, stop, told, wire
from test_prm_boss_groups import BOSS_ID, ME, restart

from src.prm import boss_groups as bg

PICK_ON = {"prm_groups_wechat_pick": "on"}
QUESTION = (f"群「{TITLE}」（5 人）是老板拉的群，还没接手：{bg.PICK_OFF_WHY}。谁是达人？回「是 编号」（和控制台卡片上点她的「是她」"
            "一样），「不接」作罢（30 分钟内有效；卡片上照旧等你）：\n1. 小美\n2. 测试助理\n3. 路人测试")
NOTICE = f"老板拉的群「{TITLE}」（5 人）在等你选谁是达人\n· {bg.PICK_OFF_WHY}\n回「接群 {TITLE}」来选"


@pytest.fixture
def clock():
    return Clock(time.mktime((2026, 11, 16, 14, 30, 0, 0, 0, -1)))


def make(clock, tmp_path, **prm):
    """The bot with PRM_BOSS_GROUPS on, PRM_BOSS_GROUP_PICK off (more than one person who may be her: the card asks),
    PRM_GROUPS_WECHAT_PICK as given (on unless a test says otherwise)."""
    return setup(clock, tmp_path, pick=False, **{**PICK_ON, **prm})


@pytest.fixture
def bot(clock, tmp_path):
    b = make(clock, tmp_path)
    yield b
    stop(b)


def ready(b):
    """The scans before the boss makes a group: the first keeps the boss scan's baseline, the next one the switch's
    (the groups waiting then are not told about)."""
    assert b.prm.boss_groups.scan() == 0
    b.clock.now += bg.BOSS_SCAN_SEC + 1
    assert b.prm.boss_groups.scan() == 0


def boss_makes(b, members=(ME, BOSS_ID, CREATOR, ASSIST, OTHER), name=TITLE, chat=PG, lines=()):
    """The boss makes the group (WeChat's line that we were added), ``lines`` said in it; the next scan sees it."""
    t = b.clock.now
    b.backend.groups[chat] = {"name": name, "members": list(members), "joined_at": t, "history_complete": True,
                              "created_at": t}
    b.backend.active[chat] = t
    for n, (sender, text) in enumerate(lines, 1):
        b.backend.say(chat, sender, text, t + n)
    b.clock.now += bg.BOSS_SCAN_SEC + 1
    return b.prm.boss_groups.scan()


def scan(b, after=bg.BOSS_SCAN_SEC + 1):
    b.clock.now += after
    return b.prm.boss_groups.scan()


def waiting(b, **kw):
    ready(b)
    assert boss_makes(b, **kw) == 0
    assert b.prm.store.boss_group(kw.get("chat", PG))["state"] == bg.PENDING


# ── with it off: as before ────────────────────────────────────────────────────

def test_off_jie_qun_still_sends_the_admin_to_the_card_and_nothing_is_kept(clock, tmp_path):
    b = make(clock, tmp_path, prm_groups_wechat_pick="off")
    try:
        waiting(b)
        assert b.say(f"接群 {TITLE}") == (f"群「{TITLE}」是老板拉的群，还没接手：{bg.PICK_OFF_WHY}。要现在接就到控制台「合作单」页顶上的"
                                       "「老板拉的群」卡片里点她的「是她」")
        assert "老板拉的群，在「老板拉的群」卡片里选" in b.say("接群")
        assert b.say("是 1") is None and b.say("不接") is None                     # (no question: free words)
        assert told(b) == [] and b.prm.store.meta_value(bg.CARD_STATE) is None
        assert b.prm.store.meta_value(bg.AUTO_STATE) is None
    finally:
        stop(b)


def test_the_edge_side_never_has_it(clock, tmp_path):
    b = make(clock, tmp_path, wechat_backend="edge")
    try:
        waiting(b)
        assert not b.prm.boss_groups.card_wechat and b.say(f"接群 {TITLE}").endswith("卡片里点她的「是她」")
        assert told(b) == []
    finally:
        stop(b)


# ── 「接群 <群名>」: the card's question in WeChat ────────────────────────────

def test_jie_qun_asks_the_cards_question_and_shi_n_is_the_cards_shi_ta(bot):
    waiting(bot)
    assert bot.say(f"接群 {TITLE}") == QUESTION
    assert bot.prm.boss_groups.offered() is None                     # (nothing offered: the card's 「是她」 stays its own)
    assert [m["wxid"] for m in bot.prm.snapshot()["boss_groups"]["pending"][0]["members"]] == [CREATOR, ASSIST, OTHER]
    answer = bot.say("是 2")
    party = hook(bot)
    deal = bot.prm.store.deal_of(party["id"])
    assert answer == (f"接手了：老板拉的群「{TITLE}」→ 测试助理（新登记的达人），合作单 {deal['id']} 号（和控制台点「是她」一样）；"
                      "之后她在群里说的话照老板拉的群的规矩起草，群里的开场白写好在「待审批」里等你看")
    row = bot.prm.store.boss_group(PG)
    assert (row["state"], party["wxid"], party["name"], row["picked"]) == (bg.LINKED, ASSIST, "测试助理", "")
    assert deal["three_party"]["chat"] == PG and deal["three_party"]["by"] == "boss"
    [ev] = bot.prm.store.events(deal["id"], kinds=(bg.EVENT,))
    assert ev["actor"] == "admin" and ev["detail"] == {"name": TITLE, "chat": PG, "new": True}
    assert bot.prm.snapshot()["boss_groups"]["pending"] == []
    assert bot.prm.boss_groups.pick(PG, CREATOR) == {"ok": False, "error": "这个群不在待认领的名单里（可能已经接手了，或者不管了）"}
    assert bot.say("是 1") is None                                   # (answered: free words again, as after any 「是 N」)


def test_the_list_marks_a_group_on_the_card_and_its_number_asks_the_same(bot):
    waiting(bot)
    listed = bot.say("接群").split("\n")
    [line] = [x for x in listed if TITLE in x]
    assert line.endswith("老板拉的群，还没选谁是达人") and "卡片里选" not in line
    number = line.split(".")[0]
    assert bot.say(f"接群 {number}") == QUESTION


def test_the_cards_click_first_then_shi_n_says_it_is_done(bot):
    waiting(bot)
    bot.say(f"接群 {TITLE}")
    assert bot.prm.boss_groups.pick(PG, CREATOR)["ok"]               # (the console's 「是她」)
    assert bot.say("是 2") == f"群「{TITLE}」已经接手了（小美）：不用再选了"
    assert hook(bot)["wxid"] == CREATOR and bot.prm.store.party_by_wxid(ASSIST) is None


def test_the_cards_not_a_creator_meanwhile_is_said_and_nothing_is_taken(bot):
    waiting(bot)
    bot.say(f"接群 {TITLE}")
    assert bot.prm.boss_groups.ignore(PG) == {"ok": True}            # (the card's 「这个群不是达人」)
    assert bot.say("是 1") == f"群「{TITLE}」已经在控制台记成「这个群不是达人」了，没接手"
    assert bot.prm.store.parties() == []


def test_bu_jie_only_drops_the_question_and_the_group_still_waits_on_the_card(bot):
    waiting(bot)
    bot.say(f"接群 {TITLE}")
    assert bot.say("不接") == (f"好的，先不选：群「{TITLE}」还在控制台「老板拉的群」卡片上等你（要选再发「接群 {TITLE}」；不是合作群就在"
                              "卡片上点「这个群不是达人」）")
    row = bot.prm.store.boss_group(PG)
    assert row["state"] == bg.PENDING and row["why"] == "" and not bot.prm.boss_groups.refused(PG)
    assert bot.say("是 1") == f"群「{TITLE}」这次不选了（已经作罢）：要选的话重新发「接群 {TITLE}」"
    assert bot.prm.store.parties() == []
    assert bot.say(f"接群 {TITLE}") == QUESTION and bot.say("是 1").startswith(f"接手了：老板拉的群「{TITLE}」→ 小美")


def test_an_expired_question_and_a_number_out_of_range_change_nothing(bot):
    waiting(bot)
    bot.say(f"接群 {TITLE}")
    assert bot.say("是 4") == "没有第 4 位：回「是 1」到「是 3」，「不接」作罢"
    bot.clock.now += bg.OFFER_SEC + 1
    assert bot.say("是 1") == f"刚才那个「接群」已经过了 30 分钟，作废了：要选的话重新发「接群 {TITLE}」"
    assert bot.prm.store.boss_group(PG)["state"] == bg.PENDING and bot.prm.store.parties() == []


def test_the_marks_and_a_stopped_creator_are_as_on_the_card(clock, tmp_path):
    """A creator an operator stopped and a registered one in the group: marked as the 「接群」 questions mark them; 「是 N」
    on the stopped one registers her again, as the card's 「是她」 does (a person's choice)."""
    b = make(clock, tmp_path)
    try:
        other = b.prm.register(OTHER, "路人测试", "测试")
        b.prm.set_active(other["id"], False)
        b.prm.register(CREATOR, "小美", "测试")
        waiting(b)
        question = b.say(f"接群 {TITLE}")
        assert question.split("\n")[1:] == ["1. 小美（已登记）", "2. 测试助理", "3. 路人测试（停用过）"]
        assert f"还没接手：{bg.PICK_REGISTERED_WHY}。" in question
        assert b.say("是 3").startswith(f"接手了：老板拉的群「{TITLE}」→ 路人测试（新登记的达人）")
        assert b.prm.store.party(other["id"])["active"] and hook(b)["id"] == other["id"]
    finally:
        stop(b)


# ── the admin is told once when a group starts waiting ────────────────────────

def test_the_admin_is_told_once_when_a_group_starts_waiting_on_the_card(bot):
    waiting(bot)
    assert told(bot) == [NOTICE]
    assert scan(bot) == 0 and told(bot) == [NOTICE]                    # (once)
    bot.backend.say(PG, BOSS_ID, "大家好", bot.clock.now)
    assert scan(bot) == 0 and told(bot) == [NOTICE]                    # (once, whatever is said later)
    owed = json.loads(bot.prm.store.meta_value(bg.AUTO_STATE))["owed"]
    assert owed == [] and PG in json.loads(bot.prm.store.meta_value(bg.CARD_STATE))["told"]


def test_groups_waiting_when_it_first_ran_and_quiet_ones_are_told_only_once_something_is_said(clock, tmp_path):
    b = make(clock, tmp_path)
    try:
        assert b.prm.boss_groups.scan() == 0                           # the boss scan's baseline
        before = "500000002@chatroom"
        b.prm.store.add_boss_group(before, name="早就在等的群", found_at=clock.now, state=bg.PENDING,
                                   members=[{"wxid": CREATOR, "name": "小美"}, {"wxid": ASSIST, "name": "测试助理"}],
                                   boss=[{"wxid": BOSS_ID, "name": "老板测试"}])
        b.backend.groups[before] = {"name": "早就在等的群", "members": [ME, BOSS_ID, CREATOR, ASSIST]}
        b.backend.active[before] = clock.now - 3600
        assert scan(b) == 0 and told(b) == []                          # (the switch's baseline: there before)
        quiet = "500000003@chatroom"                                   # (a group that comes back looking new: no line
        b.backend.groups[quiet] = {"name": "安静测试群", "members": [ME, BOSS_ID, CREATOR, ASSIST],      # that we were added)
                                   "created_at": clock.now - 7200}
        b.backend.active[quiet] = clock.now - 7200
        assert scan(b) == 0 and b.prm.store.boss_group(quiet)["why"] == bg.MAYBE_WHY and told(b) == []
        assert scan(b) == 0 and told(b) == []
        b.backend.say(before, ASSIST, "老师好", b.clock.now)
        assert scan(b) == 0
        assert told(b) == [f"老板拉的群「早就在等的群」（3 人）在等你选谁是达人\n· {bg.PICK_OFF_WHY}\n回「接群 早就在等的群」来选"]
        b.backend.say(quiet, CREATOR, "在吗", b.clock.now)
        assert scan(b) == 0
        assert told(b)[1] == "老板拉的群「安静测试群」（4 人）在等你选谁是达人\n· 拿不准是不是新拉的群\n回「接群 安静测试群」来选"
        assert scan(b) == 0 and len(told(b)) == 2
    finally:
        stop(b)


def test_a_name_that_cannot_be_quoted_safely_points_at_the_list(bot):
    name = "小美13800001111对接群"
    waiting(bot, name=name)
    assert told(bot) == [f"老板拉的群「小美138****1111对接群」（5 人）在等你选谁是达人\n· {bg.PICK_OFF_WHY}\n发「接群」从单子里选它"]
    assert "13800001111" not in "\n".join(told(bot))


def test_lines_are_capped_per_round_tried_again_and_kept_across_a_restart(clock, tmp_path):
    b = make(clock, tmp_path)
    try:
        ready(b)
        chats = [f"50000001{n}@chatroom" for n in range(bg.AUTO_TELL_MAX + 1)]
        b.send_ok = False
        for n, chat in enumerate(chats):
            t = b.clock.now
            b.backend.groups[chat] = {"name": f"测试群{n}", "members": [ME, BOSS_ID, CREATOR, ASSIST], "joined_at": t,
                                      "history_complete": True, "created_at": t}
            b.backend.active[chat] = t
        assert scan(b) == 0
        assert len(told(b)) == 1                                       # (WeChat took nothing: the round ends)
        owed = json.loads(b.prm.store.meta_value(bg.AUTO_STATE))["owed"]
        assert len(owed) == len(chats) and {item[2] for item in owed} == {bg.CARD_TAG}
        b.send_ok = True
        backend = PickBackend()
        backend.groups, backend.names, backend.lines, backend.active = (b.backend.groups, b.backend.names,
                                                                        b.backend.lines, b.backend.active)
        restart(b, backend)                                            # (the switch on: kept)
        wire(b)
        assert scan(b) == 0 and len(told(b)) == 1 + bg.AUTO_TELL_MAX
        assert scan(b) == 0 and len(told(b)) == 2 + bg.AUTO_TELL_MAX
        assert len(set(told(b))) == len(chats)
        assert json.loads(b.prm.store.meta_value(bg.AUTO_STATE))["owed"] == []
    finally:
        stop(b)


def test_a_restart_with_it_off_drops_the_lines_owed(clock, tmp_path):
    b = make(clock, tmp_path)
    try:
        b.send_ok = False
        waiting(b)
        assert json.loads(b.prm.store.meta_value(bg.AUTO_STATE))["owed"]
        b.prm._config.prm_groups_wechat_pick = "off"
        bg.BossGroups(b.prm.store, b.prm._config, clock=b.clock)
        assert json.loads(b.prm.store.meta_value(bg.AUTO_STATE))["owed"] == []
    finally:
        stop(b)


def test_without_an_admins_own_chat_nothing_is_sent(clock, tmp_path):
    for admin in ("", "room@chatroom"):
        b = make(clock, tmp_path, admin_wxid=admin)
        try:
            waiting(b)
            assert b.texts == [] and json.loads(b.prm.store.meta_value(bg.AUTO_STATE))["owed"] == []
        finally:
            stop(b)
    assert ADMIN


def test_a_notice_reads_a_fact_a_line_and_an_answer_a_line(bot):
    """2026-11-17 (the user, shown the admin's chat on a phone: 「机器人回的话有点难读」): what the bot tells the admin
    about a group is laid out: what happened first, then a fact a line, then an answer a line.  No empty line (nothing
    on the way splits a message at one).  The real line: a group that waits for her side's first word."""
    from src.prm import service
    said = bot.prm._auto_link_notice(bg.CARD_NOTICE, {"chat": PG, "name": "测试合作群", "size": 6, "why": bg.PICK_WAIT_WHY})
    assert said == ("老板拉的群「测试合作群」（6 人）在等你选谁是达人\n"
                    "· 群里不止一个人可能是她，群名里也认不出是谁\n"
                    "· 等她那边有人在群里说话，机器人就自己接手（合作单挂在第一个说话的人身上）\n"
                    "回「接群 测试合作群」来选")
    # no reason: only the headline and the answer; a group nobody named points at the list
    assert bot.prm._auto_link_notice(bg.CARD_NOTICE, {"chat": PG, "name": "", "size": 3, "why": ""}) == (
        "老板拉的一个没有群名的群（3 人）在等你选谁是达人\n发「接群」从单子里选它")
    assert service.notice_lines("头", ["", "一", None, " 二 "], ["", "回「甲」"]) == "头\n· 一\n· 二\n回「甲」"
    assert "\n\n" not in said and service.notice_lines("头") == "头"
