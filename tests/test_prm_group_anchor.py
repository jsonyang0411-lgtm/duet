"""合作单挂在群上 (PRM_GROUP_ANCHOR, 2026-12-02; src/prm/anchor.py, src/prm/boss_groups.py ``_anchor_one``,
``_anchor_named``, ``her_side``; PrmService ``group_only``).

The owner: an agency's staff sit in two or three groups of its creators, the creator herself often in none; 「合作单跟着
达人走，不跟着微信联系人走」.  The real case (names changed): the agency's 运营「机构运营-小甲」, 商务「机构商务-小乙」 and
运营「机构运营-小丙」 are in 「测试品牌&露露」, whose deal the pick hung on 小甲 as the first to speak (a legacy body).  The boss
pulls 「测试品牌＆贝贝」 with the same three and an account 「贝贝直播」: the title names her, the deal hangs on her as today.
Then 「测试品牌&可可」 with only the three: anchored at once as 「可可」, 小甲's 「老师这里辛苦安排寄样」 there is a her-side line
of 可可's deal (the brain plans it, a sample task opens on 可可's deal).  Then 「测试品牌&朵朵」 and 「测试品牌&圆圆」 the same
day: each its own deal at once, nobody waits on the card, 小甲's private chat is still 露露's.

The backend is the pick tests' fake, every call of it kept with its arguments: an anchor is never one of them.  The
relay, the PRM service and the admin handler are real.  Every name, id and number is made up.
"""

import json
import subprocess
import sys
import time
import types
from pathlib import Path

import pytest

from test_prm import ADMIN, Clock
from test_prm_boss_group_pick import BRAND, PickBackend, boss_makes, drafted, job_of, scan, setup, stop, told, wire
from test_prm_boss_groups import BOSS_ID, ME, restart

from src.prm import anchor as an
from src.prm import boss_groups as bg
from src.prm.service import HER_SIDE_HELD, UNREACHABLE, group_only
from src.prm.store import PrmStore

ROOT = Path(__file__).resolve().parents[1]
BASE = "efff53d"                       # before this feature: the switch off is it

OP1, OP2, OP3 = "wxid_staff01", "wxid_staff02", "wxid_staff03"     # 小甲, 小乙, 小丙
BEIBEI = "wxid_beibei02"               # 「贝贝直播」, in the second group
KEKE = "wxid_keke03"                   # 可可 herself, who comes into her group later (rule 4)
NANA = "wxid_nana04"                   # a creator a person registered
SOLO = "wxid_solo05"                   # somebody alone with us and the boss
G1, G2, G3, G4, G5, G6 = (f"70000000{n}@chatroom" for n in range(1, 7))
T1, T2, T3, T4, T5 = (f"{BRAND}&露露", f"{BRAND}＆贝贝", f"{BRAND}&可可", f"{BRAND}&朵朵", f"{BRAND}&圆圆")
STAFF = (OP1, OP2, OP3)
NAMES = {OP1: "机构运营-小甲", OP2: "机构商务-小乙", OP3: "机构运营-小丙", BEIBEI: "贝贝直播", KEKE: "可可本人",
         NANA: "娜娜穿搭", SOLO: "单独测试"}
ASK = "老师这里辛苦安排寄样"


class SpyBackend(PickBackend):
    """The pick tests' fake backend; every call of one of its methods is kept with its arguments (``asked``)."""

    def __init__(self, **kw):
        super().__init__(**kw)
        self.asked = []

    def __getattribute__(self, name):
        attr = super().__getattribute__(name)
        if name.startswith("_") or name in ("asked", "say") or not callable(attr):
            return attr
        asked = super().__getattribute__("asked")

        def spy(*args, **kw):
            asked.append((name, args, kw))
            return attr(*args, **kw)
        return spy


def _strings(value):
    if isinstance(value, str):
        yield value
    elif isinstance(value, dict):
        for v in value.values():
            yield from _strings(v)
    elif isinstance(value, (list, tuple, set, frozenset)):
        for v in value:
            yield from _strings(v)


def under_anchor(b) -> list:
    """The backend's calls with an anchor (or 老板私聊交代的事's placeholder) in their arguments: none, ever."""
    return [(n, a, k) for n, a, k in b.backend.asked if any(an.made_up(s) for s in _strings((a, k)))]


def sent_under_anchor(b) -> list:
    return [c for c, _ in b.texts + b.files if an.made_up(c)]


@pytest.fixture
def clock():
    return Clock(time.mktime((2026, 12, 2, 10, 30, 0, 0, 0, -1)))


def make(clock, tmp_path, anchor=True, **prm):
    b = setup(clock, tmp_path, backend=SpyBackend(), prm_group_operators="on",
              prm_group_anchor="on" if anchor else "off", **prm)
    b.backend.names.update(NAMES)
    return b


@pytest.fixture
def bot(clock, tmp_path):
    b = make(clock, tmp_path)
    yield b
    stop(b)


def party_of(b, chat):
    row = b.prm.store.boss_group(chat)
    return b.prm.store.party(int(row["party_id"])) if row and row.get("party_id") else None


def gline(b, text, *, sender, chat):
    """A live line of a linked group as the watch hands it on."""
    line = b.backend.say(chat, sender, text, b.clock.now)
    return {**line, "message_id": line["message_id"] + "w"}


def no_opening(b, chat):
    job = job_of(b, chat)
    assert job is not None and json.loads(job["meta"])["opening"] == {"how": "boss_group", "by": "boss_group"}
    assert b.relay.store.cancel_if_pending(job["id"], b.clock.now)


def legacy(b):
    """Two weeks ago (the switch off): the boss pulled 「测试品牌&露露」 with the agency's three; 小甲 spoke first: the pick
    hung 露露's deal on her.  What waited was drafted and a person sent it (the group confirmed so)."""
    assert boss_makes(b, members=(ME, BOSS_ID, *STAFF), name=T1, chat=G1,
                      lines=((OP1, "老师好，露露这边寄样找我"),)) == 1
    lulu = party_of(b, G1)
    assert (lulu["wxid"], lulu["name"], b.prm.store.boss_group(G1)["picked"]) == (OP1, "露露", bg.PICK_FIRST)
    _, packet = drafted(b, "好的老师", chat=G1)
    assert b.prm.decide(packet["id"], "send")["ok"]
    b.prm.send_approved()
    b.clock.now += 14 * 86400
    return lulu


def anchors_on(b, **more):
    """The owner turns the switch on (and ``more`` settings): the bot restarts on the same databases and backend."""
    b.prm._config.prm_group_anchor = "on"
    for key, value in more.items():
        setattr(b.prm._config, key, value)
    restart(b, b.backend)
    wire(b)
    b.backend.names.update(NAMES)


def staff_group(b, chat, name, members=STAFF, lines=()):
    return boss_makes(b, members=(ME, BOSS_ID, *members), name=name, chat=chat, lines=lines)


# ── the anchor itself ──────────────────────────────────────────────────────────

def test_an_anchor_is_no_wechat_id_one_a_group_and_one_test_tells_it():
    assert an.anchor_of(G3) == "anchor:700000003" and an.anchor_of(G3) == an.anchor_of(f" {G3} ")
    assert an.anchor_chat(an.anchor_of(G3)) == G3 and an.anchor_of(G3) != an.anchor_of(G4)
    for nothing in ("", "@chatroom", "wxid_staff01", "1688850000000001@openim", None):
        assert an.anchor_of(nothing) == "", nothing
    anchor = an.anchor_of(G3)
    assert not anchor.endswith("@chatroom") and ":" in anchor and an.is_anchor(anchor) and an.made_up(anchor)
    assert an.made_up("bossdm:0123456789ab") and not an.is_anchor("bossdm:0123456789ab")
    for real in (OP1, G3, "wxid_abc", "1688850000000001@openim", "", None):
        assert not an.is_anchor(real) and not an.made_up(real), real
    assert group_only(anchor) and group_only("bossdm:0123456789ab") and group_only("1688850000000001@openim")
    assert not group_only(OP1)
    from src.prm import boss_dm
    assert an.made_up(boss_dm.placeholder_of("xhs", "test0001"))


# ── the real case, end to end ──────────────────────────────────────────────────

def test_the_real_case(clock, tmp_path):
    b = make(clock, tmp_path, anchor=False)
    try:
        lulu = legacy(b)
        anchors_on(b)                                   # (a restart in the middle)
        assert b.prm.boss_groups.anchor_on and b.prm.snapshot()["boss_groups"]["anchor"] is True
        # (二) 「贝贝直播」 is there and the title names her: her deal, as today (小甲 is of her side there)
        before = told(b)
        assert staff_group(b, G2, T2, members=(*STAFF, BEIBEI)) == 1
        beibei = party_of(b, G2)
        assert (beibei["wxid"], beibei["name"], b.prm.store.boss_group(G2)["picked"]) == (BEIBEI, "贝贝", bg.PICK_TITLE)
        assert OP1 in b.prm.boss_groups.side_ids(b.prm.store.boss_group(G2), beibei)
        no_opening(b, G2)
        # (三) only the three: anchored at once as 可可; nobody had to speak
        assert staff_group(b, G3, T3) == 1
        keke = party_of(b, G3)
        row = b.prm.store.boss_group(G3)
        deal = b.prm.store.deal_of(keke["id"])
        assert (keke["wxid"], keke["name"], row["picked"], row["state"]) == (an.anchor_of(G3), "可可", bg.PICK_GROUP,
                                                                             "linked")
        assert keke["note"] == f"老板介绍（老板拉的群：{T3}）" and b.prm.boss_groups.unconfirmed(G3)
        assert deal["three_party"]["chat"] == G3 and deal["three_party"]["by"] == "boss"
        assert b.prm.store.party_by_wxid(OP1)["id"] == lulu["id"]               # (小甲 still hangs 露露's deal)
        assert b.prm.boss_groups.side_ids(row, keke) == set(STAFF)            # (the legacy body too: rule 2)
        [notice] = [t for t in told(b)[len(before):] if T3 in t]
        assert notice == (
            f"已自动接手老板拉的群「{T3}」（5 人）\n"
            f"· 合作单「可可」（{deal['id']} 号，新开的）挂在群上：群里没人叫「可可」，她那边每个人说的话都算这位达人的\n"
            "· 她那边 3 个人在群里说的话都起草（我们自己、老板说的不起草）\n"
            f"· 「机构运营-小甲」挂着另一张合作单「露露」（{b.prm.store.deal_of(lulu['id'])['id']} 号）：在这个群里算她那边的人，"
            "说的话也起草，私聊照旧算那张合作单的\n"
            "· 确认以前，这个群的草稿都等你看\n"
            f"对的话回「确认接群 {T3}」\n要挂在群里某个人身上就回「接群 {T3}」，再回「是 编号」\n不对就回「不接群 {T3}」")
        assert an.anchor_of(G3) not in notice and "anchor" not in notice
        # 小甲's line there is a her-side line of 可可's deal: drafted, marked, waiting for a person
        no_opening(b, G3)
        b.clock.now += 60
        assert b.prm.handle(gline(b, ASK, sender=OP1, chat=G3)) is True
        job = job_of(b, G3)
        assert json.loads(job["meta"])["party_id"] == keke["id"] and job["text"].endswith(bg.HER_SIDE_MARK + ASK)
        _, packet = drafted(b, "好的老师，这就安排", chat=G3)
        assert (packet["status"], packet["chat_id"], packet["meta"]["hold"]) == ("pending", G3, HER_SIDE_HELD)
        # (四) (五) the same day: each its own deal at once, nobody waits on the card
        assert staff_group(b, G4, T4) == 1 and staff_group(b, G5, T5) == 1
        duoduo, yuanyuan = party_of(b, G4), party_of(b, G5)
        assert (duoduo["name"], yuanyuan["name"]) == ("朵朵", "圆圆")
        assert len({keke["id"], duoduo["id"], yuanyuan["id"], beibei["id"], lulu["id"]}) == 5
        assert len({b.prm.store.deal_of(p["id"])["id"] for p in (keke, duoduo, yuanyuan, beibei, lulu)}) == 5
        assert b.prm.snapshot()["boss_groups"]["pending"] == []
        # (rule 5) the legacy body is left as it is: still 露露's hook, an operator, her private chat 露露's
        assert b.prm.boss_groups.operator_hook(OP1)["id"] == lulu["id"]
        assert party_of(b, G1)["wxid"] == OP1 and b.prm.store.boss_group(G1)["picked"] == bg.PICK_FIRST
        b.prm.handle(b.msg("私聊问一下", chat=OP1))
        assert json.loads(job_of(b, OP1)["meta"])["party_id"] == lulu["id"]
        # the anchors are nobody's chat
        assert under_anchor(b) == [] and sent_under_anchor(b) == []
        assert not any(an.is_anchor(w) for w in b.prm.private_wxids())
    finally:
        stop(b)


def test_the_real_case_brain_plans_the_staffs_line_and_a_sample_task_opens_on_the_anchored_deal(clock, tmp_path):
    from test_prm_plan_on import SAMPLE, tick, work

    b = make(clock, tmp_path, anchor=False, prm_holding_min=0)
    try:
        legacy(b)
        anchors_on(b, prm_plan="on", prm_tasks="shadow", prm_draft_context="on")
        assert staff_group(b, G3, T3) == 1
        keke = party_of(b, G3)
        no_opening(b, G3)
        b.clock.now += 60
        assert b.prm.handle(gline(b, ASK, sender=OP1, chat=G3)) is True
        tick(b)
        took = work(b, plan={"actions": [SAMPLE]})
        [plan_job] = took["plans"]
        request = plan_job["meta"]["plan"]
        assert plan_job["meta"]["party_id"] == keke["id"] and request["where"] == "group"
        assert [(x["who"], x["text"]) for x in request["lines"]] == [("她那边", ASK)]
        [task] = b.prm.store.tasks()
        assert task["deal_id"] == b.prm.store.deal_of(keke["id"])["id"] and task["chat_id"] == G3
        assert under_anchor(b) == [] and sent_under_anchor(b) == []
    finally:
        stop(b)


# ── rule 1: who a new group's deal hangs on ────────────────────────────────────

def test_nobody_named_hangs_on_the_group_at_once_and_off_it_waits_as_before(clock, tmp_path):
    for anchor in (True, False):
        b = make(clock, tmp_path / str(anchor), anchor=anchor)
        try:
            assert staff_group(b, G3, T3) == int(anchor)
            row = b.prm.store.boss_group(G3)
            if anchor:
                assert (row["picked"], party_of(b, G3)["wxid"]) == (bg.PICK_GROUP, an.anchor_of(G3))
            else:
                assert (row["state"], row["why"]) == ("pending", "")
                assert b.prm.boss_groups.waiting_why(row) == bg.PICK_WAIT_WHY
                assert b.prm.snapshot()["boss_groups"]["pending"][0]["why"] == bg.PICK_WAIT_WHY
                assert "anchor" not in b.prm.snapshot()["boss_groups"]
        finally:
            stop(b)


def test_the_title_naming_a_member_hangs_it_on_her_as_today(bot):
    assert staff_group(bot, G2, T2, members=(OP2, BEIBEI)) == 1
    assert (party_of(bot, G2)["wxid"], bot.prm.store.boss_group(G2)["picked"]) == (BEIBEI, bg.PICK_TITLE)
    assert "（群名里有她的名字）" in told(bot)[-1] and "私聊只算「贝贝直播」的" in told(bot)[-1]


def test_the_one_person_besides_us_and_the_boss_is_her_as_today(bot):
    assert staff_group(bot, G6, "测试品牌合作群", members=(SOLO,)) == 1
    solo = party_of(bot, G6)
    assert solo["wxid"] == SOLO and bot.prm.store.boss_group(G6)["picked"] == ""


def test_no_usable_name_waits_with_one_reason_and_a_renamed_group_is_taken(bot):
    """Its name is our brand and 「群聊」 only: it waits on the card with ANCHOR_NONAME_WHY (「接群」 says it, the card too),
    looked at again each scan; once the group is renamed it is taken."""
    name = f"{BRAND}群聊"
    assert staff_group(bot, G3, name, members=(OP2, OP3)) == 0
    row = bot.prm.store.boss_group(G3)
    assert (row["state"], row["why"], row["party_id"]) == ("pending", bg.ANCHOR_NONAME_WHY, None)
    assert bot.prm.boss_groups.waiting_why(row) == bg.ANCHOR_NONAME_WHY
    [pending] = bot.prm.snapshot()["boss_groups"]["pending"]
    assert pending["why"] == bg.ANCHOR_NONAME_WHY
    assert bot.say(f"接群 {name}") == (
        f"群「{name}」是老板拉的群，还没接手：群名里认不出是哪位达人（只剩品牌、「群聊」这类字），机器人不知道这张合作单该叫什么，"
        "没接手；群改了名机器人会再看。要现在接就到控制台「合作单」页顶上的「老板拉的群」卡片里点她的「是她」")
    assert scan(bot) == 0 and bot.prm.store.boss_group(G3)["why"] == bg.ANCHOR_NONAME_WHY
    bot.backend.groups[G3]["name"] = T3                  # (renamed in WeChat)
    bot.backend.active[G3] = bot.clock.now
    assert scan(bot) == 1
    assert (party_of(bot, G3)["name"], bot.prm.store.boss_group(G3)["picked"]) == ("可可", bg.PICK_GROUP)
    assert bot.prm.store.boss_group(G3)["why"] == ""


@pytest.mark.parametrize("who", ["body", "person", "stopped"])
def test_a_registered_member_whose_deal_the_title_names_makes_it_todays_question(clock, tmp_path, who):
    """Her party's 称呼 (or her own name) in the title: maybe her second group: today's question, today's reason."""
    b = make(clock, tmp_path, anchor=who != "body")
    try:
        if who == "body":
            legacy(b)
            anchors_on(b)
            member, title = OP1, f"{BRAND}&露露 二群"
        else:
            nana = b.prm.register(NANA, "娜娜", "运营登记的")
            if who == "stopped":
                b.prm.set_active(nana["id"], False)
            member, title = NANA, f"{BRAND}&娜娜"
        parties = len(b.prm.store.parties(include_inactive=True))
        assert staff_group(b, G6, title, members=(member, OP2)) == 0
        row = b.prm.store.boss_group(G6)
        assert (row["state"], row["why"], row["party_id"]) == ("pending", "", None)
        assert b.prm.boss_groups.waiting_why(row) == bg.PICK_REGISTERED_WHY
        assert len(b.prm.store.parties(include_inactive=True)) == parties
    finally:
        stop(b)


@pytest.mark.parametrize("who", ["person", "stopped"])
def test_a_registered_creator_whose_deal_the_title_does_not_name_is_her_side_there(clock, tmp_path, who):
    """A creator a person registered (a stopped one too) in a group whose title names somebody else: no refusal; the
    group is anchored and she is of that creator's side there.  Off: today's refusal."""
    for anchor in (True, False):
        b = make(clock, tmp_path / f"{who}{anchor}", anchor=anchor)
        try:
            nana = b.prm.register(NANA, "娜娜", "运营登记的")
            if who == "stopped":
                b.prm.set_active(nana["id"], False)
            assert staff_group(b, G3, T3, members=(NANA, OP2)) == int(anchor)
            row = b.prm.store.boss_group(G3)
            if not anchor:
                assert b.prm.boss_groups.waiting_why(row) == bg.PICK_REGISTERED_WHY
                continue
            keke = party_of(b, G3)
            assert keke["wxid"] == an.anchor_of(G3) and b.prm.boss_groups.side_ids(row, keke) == {NANA, OP2}
            assert "「娜娜穿搭」挂着另一张合作单「娜娜」" in told(b)[-1]
            b.clock.now += 60
            no_opening(b, G3)
            assert b.prm.handle(gline(b, "这是我的地址", sender=NANA, chat=G3)) is True
            job = job_of(b, G3)
            assert json.loads(job["meta"])["party_id"] == keke["id"]
            assert job["text"].endswith(bg.HER_SIDE_MARK + "这是我的地址")
        finally:
            stop(b)


def test_a_legacy_body_alone_with_us_and_the_boss_is_anchored_unless_the_title_names_her_deal(clock, tmp_path):
    """The operator alone (PRM_GROUP_OPERATORS: OPERATORS_WHY on the card before): the group the title names is another
    creator's: anchored at once; a title with her own deal's name: today's reason (OPERATORS_WHY), nothing made."""
    b = make(clock, tmp_path, anchor=False)
    try:
        lulu = legacy(b)
        anchors_on(b)
        assert staff_group(b, G4, T4, members=(OP1,)) == 1
        duoduo = party_of(b, G4)
        assert (duoduo["wxid"], duoduo["name"]) == (an.anchor_of(G4), "朵朵")
        assert b.prm.boss_groups.side_ids(b.prm.store.boss_group(G4), duoduo) == {OP1}
        parties = len(b.prm.store.parties(include_inactive=True))
        assert staff_group(b, G6, f"{BRAND}&露露 三群", members=(OP1,)) == 0
        row = b.prm.store.boss_group(G6)
        assert (row["state"], row["why"]) == ("pending", bg.OPERATORS_WHY)
        assert b.prm.boss_groups.waiting_why(row) == bg.OPERATORS_WHY
        assert len(b.prm.store.parties(include_inactive=True)) == parties and lulu["id"] != duoduo["id"]
    finally:
        stop(b)


def test_a_card_group_not_certainly_new_is_taken_by_the_group_only_once_her_side_spoke(clock, tmp_path):
    """Rule C (PRM_GROUPS_AUTO_ALL): a 老板拉的群 the card is not sure is new: the group itself only once one of her side
    spoke (the card says so meanwhile)."""
    b = make(clock, tmp_path, prm_groups_auto_link="on", prm_groups_auto_all="on")
    try:
        assert b.prm.boss_groups.scan() == 0
        b.backend.groups[G3] = {"name": T3, "members": [ME, BOSS_ID, OP2, OP3], "created_at": b.clock.now}
        b.backend.active[G3] = b.clock.now
        assert scan(b) == 0
        row = b.prm.store.boss_group(G3)
        assert row["why"] == bg.MAYBE_WHY and b.prm.boss_groups.waiting_why(row) == bg.ANCHOR_MAYBE_WHY
        b.backend.say(G3, OP2, "老师好", b.clock.now)
        assert scan(b) == 1 and party_of(b, G3)["wxid"] == an.anchor_of(G3)
        assert "拿不准是不是新拉的群" in [t for t in told(b) if T3 in t][0]
    finally:
        stop(b)


def test_a_person_still_hangs_it_on_whom_she_chooses(bot):
    """「是她」 on the card is a person's word for that member, as before (never the group)."""
    bot.prm._config.prm_boss_group_pick = "off"
    restart(bot, bot.backend)
    wire(bot)
    assert staff_group(bot, G3, T3, members=(OP2, OP3)) == 0
    assert bot.prm.boss_groups.pick(G3, OP2)["ok"]
    assert party_of(bot, G3)["wxid"] == OP2 and bot.prm.store.boss_group(G3)["picked"] == ""


# ── rule 2: everybody of her side in an anchored group ─────────────────────────

def test_in_an_anchored_group_everybody_of_her_side_is_drafted_and_nobody_else(clock, tmp_path):
    b = make(clock, tmp_path, anchor=False, prm_group_ours="同事测试")
    try:
        b.backend.contacts["同事测试"] = "wxid_colleague01"
        b.backend.names["wxid_colleague01"] = "同事测试"
        legacy(b)
        anchors_on(b)
        nana = b.prm.register(NANA, "娜娜", "运营登记的")
        assert staff_group(b, G3, T3, members=(OP1, OP3, NANA, "wxid_colleague01")) == 1
        keke = party_of(b, G3)
        row = b.prm.store.boss_group(G3)
        assert b.prm.boss_groups.side_ids(row, keke) == {OP1, OP3, NANA}
        for nobody in (ME, BOSS_ID, ADMIN, "wxid_colleague01", G3, keke["wxid"]):
            assert not b.prm.boss_groups.her_side(row, keke, nobody), nobody
        no_opening(b, G3)
        b.clock.now += 60
        b.prm.handle(gline(b, "老板好", sender=BOSS_ID, chat=G3))
        assert job_of(b, G3) is None                                       # (the boss's line: context only)
        b.prm.handle(gline(b, "我们这边确认一下", sender="wxid_colleague01", chat=G3))
        assert job_of(b, G3) is None                                       # (one of ours: context only)
        b.prm.handle(gline(b, "地址发群里了", sender=OP3, chat=G3))
        job = job_of(b, G3)
        assert job["text"].endswith(bg.HER_SIDE_MARK + "地址发群里了")
        assert nana["id"] != keke["id"]
    finally:
        stop(b)


def test_an_anchored_group_stays_her_sides_with_prm_group_her_side_turned_off(bot):
    """Nobody there is she: with PRM_GROUP_HER_SIDE off later, everybody of her side is still drafted (else nobody would
    be), and the job says so; a group hung on a person goes back to today's (her lines only)."""
    assert staff_group(bot, G3, T3) == 1
    assert staff_group(bot, G2, T2, members=(OP2, BEIBEI)) == 1
    no_opening(bot, G3)
    no_opening(bot, G2)
    bot.prm._config.prm_group_her_side = "off"
    restart(bot, bot.backend)
    wire(bot)
    bot.backend.names.update(NAMES)
    keke, beibei = party_of(bot, G3), party_of(bot, G2)
    assert bot.prm.boss_groups.side_ids(bot.prm.store.boss_group(G3), keke) == set(STAFF)
    assert bot.prm.boss_groups.side_ids(bot.prm.store.boss_group(G2), beibei) == set()
    bot.clock.now += 60
    assert bot.prm.handle(gline(bot, ASK, sender=OP3, chat=G3)) is True
    job = job_of(bot, G3)
    assert job["text"].endswith(bg.HER_SIDE_MARK + ASK) and json.loads(job["meta"])["group"]["her_side"] is True
    bot.prm.handle(gline(bot, ASK, sender=OP2, chat=G2))
    assert job_of(bot, G2) is None                                         # (her side off: context, as before)


def test_a_group_hung_on_a_person_keeps_todays_rule(clock, tmp_path):
    """The title names 贝贝直播: the deal hangs on her; a creator a person registered there is no operator: context."""
    b = make(clock, tmp_path)
    try:
        b.prm.register(NANA, "娜娜", "运营登记的")
        assert staff_group(b, G2, T2, members=(BEIBEI, NANA, OP2)) == 1
        beibei = party_of(b, G2)
        assert beibei["wxid"] == BEIBEI
        assert b.prm.boss_groups.side_ids(b.prm.store.boss_group(G2), beibei) == {OP2}
    finally:
        stop(b)


# ── rule 3: an anchor is nobody's chat ─────────────────────────────────────────

def ship(b, deal_id, waybill="SF1234567890"):
    out = b.prm.deal_action("shipment", {"deal_id": deal_id, "carrier": "顺丰", "waybill": waybill})
    assert out["ok"], out
    return b.prm.store.packet(out["packet"]) if out.get("packet") else None


def test_what_the_bot_starts_itself_goes_to_her_group_and_never_under_the_anchor(bot):
    assert staff_group(bot, G3, T3) == 1
    keke = party_of(bot, G3)
    deal_id = bot.prm.store.deal_of(keke["id"])["id"]
    no_opening(bot, G3)
    notice = ship(bot, deal_id)
    assert notice["chat_id"] == G3 and notice["meta"]["channel"] == "group"
    bot.prm.decide(notice["id"], "send")
    bot.prm.send_approved()
    assert bot.texts[-1] == (G3, "老师您好～样品已经寄出啦：顺丰 SF1234567890。签收之后跟我说一声哦～")
    job_id = bot.prm._dispatch_step(bot.prm.store.deal(deal_id), keke, "签收了：开专属佣金", None, True,
                                    bot.clock.now)
    assert bot.relay.store.get(job_id)["chat_id"] == G3
    out = bot.prm.ask_opening(deal_id)
    assert bot.relay.store.get(out["job"])["chat_id"] == G3
    assert bot.prm.boss_groups.knows_private(keke["wxid"]) is False
    assert under_anchor(bot) == [] and sent_under_anchor(bot) == []
    assert bot.prm._reach(keke) == (G3, bot.prm.store.boss_group(G3))


def test_with_its_group_gone_nothing_is_sent_and_the_deal_says_so(bot):
    assert staff_group(bot, G3, T3) == 1
    keke = party_of(bot, G3)
    deal_id = bot.prm.store.deal_of(keke["id"])["id"]
    no_opening(bot, G3)
    assert bot.say(f"不接群 {T3}").startswith(f"不接了：群「{T3}」里她的话不再起草")
    notice = ship(bot, deal_id)
    assert notice["status"] == "failed" and "发不了消息给她" in notice["error"]
    assert any(n["key"] == UNREACHABLE for n in bot.prm.store.deal(deal_id)["notices"])
    bot.prm.send_approved()
    assert sent_under_anchor(bot) == [] and under_anchor(bot) == []
    assert all(c == ADMIN for c, _ in bot.texts)


def test_members_coming_and_going_change_nothing_and_she_left_never_fires(bot):
    assert staff_group(bot, G3, T3) == 1
    keke = party_of(bot, G3)
    bot.backend.groups[G3]["members"].remove(OP1)
    bot.backend.groups[G3]["members"].append(NANA)
    before = told(bot)
    scan(bot)
    scan(bot)
    deal = bot.prm.store.deal_of(keke["id"])
    assert party_of(bot, G3)["wxid"] == an.anchor_of(G3)
    assert not any(n["key"].startswith(bg.LEFT_NOTICE) for n in deal["notices"])
    assert told(bot) == before and under_anchor(bot) == []


def test_the_console_and_the_admins_lines_never_show_the_anchor_as_a_wechat_id(bot):
    assert staff_group(bot, G3, T3) == 1
    keke = party_of(bot, G3)
    shown = bot.prm.snapshot()
    [picked] = [p for p in shown["boss_groups"]["picked"] if p["chat"] == G3]
    assert picked["hook"] == {"wxid": keke["wxid"], "name": bg.ANCHOR_HOOK} and picked["call"] == "可可"
    assert picked["how"] == bg.PICK_HOW[bg.PICK_GROUP]
    assert {m["wxid"] for m in picked["members"]} == set(STAFF)
    assert not any(an.made_up(t) or "anchor:" in t for t in told(bot))
    question = bot.say(f"接群 {T3}")
    assert question.split("\n")[0] == (
        f"群「{T3}」是机器人自己接手的老板拉的群（还没确认）：合作单「可可」（{bot.prm.store.boss_group(G3)['deal_id']} 号）"
        f"挂在群上（{bg.PICK_HOW[bg.PICK_GROUP]}）。改挂到谁？回「是 编号」，「不接」作罢（30 分钟内有效）：")
    assert "anchor" not in question
    assert bot.say("不接").startswith("好的，不改了")


def test_three_party_friend_add_and_the_card_back_fill_refuse_an_anchor_and_a_placeholder(clock, tmp_path):
    """「拉三方群」, 加微信's 「是她」 and 达人资料卡's first back-fill: never under a wxid that is no WeChat id (the anchor,
    and 老板私聊交代的事's placeholder: fixed for both); the backend is never asked."""
    from test_three_party import Admin, Auto
    from src.prm import boss_dm
    from src.prm.friend_adds import NO_CHAT_WHY, FriendAddError
    from src.prm.three_party import NO_CONTACT_WHY

    b = make(clock, tmp_path)
    try:
        for wxid in (an.anchor_of(G6), boss_dm.placeholder_of("xhs", "test0001")):
            party = b.prm.store.add_party(wxid, "测试达人", "", b.clock.now)
            deal = b.prm.store.deal_of(party["id"])
            b.prm.three_party.attach(Admin(b.backend), Auto(), b.backend)
            assert b.prm.three_party.start(deal["id"]) == {"ok": False, "error": NO_CONTACT_WHY}
            record, _ = b.prm.store.add_friend_add(state="offered", source="manual", nickname="测试达人", aweme_id="",
                                                   now=b.clock.now)
            with pytest.raises(FriendAddError) as e:
                b.prm.friend_adds.link(record["id"], wxid)
            assert str(e.value) == NO_CHAT_WHY
        assert under_anchor(b) == []
    finally:
        stop(b)


# ── rule 4: from the group to a person ─────────────────────────────────────────

def test_jie_qun_then_shi_n_moves_the_same_deal_to_that_member(bot):
    assert staff_group(bot, G3, T3) == 1
    keke = party_of(bot, G3)
    deal = bot.prm.store.deal_of(keke["id"])
    question = bot.say(f"接群 {T3}").split("\n")
    assert question[1:4] == ["1. 机构运营-小甲", "2. 机构商务-小乙", "3. 机构运营-小丙"]
    assert bot.say("是 2") == (f"改好了：群「{T3}」的合作单「可可」改挂在「机构商务-小乙」身上，私聊只算 TA 的；群里她那边的人照旧都起草。"
                              "这个群也算确认过了")
    moved = party_of(bot, G3)
    assert (moved["id"], moved["wxid"], moved["name"]) == (keke["id"], OP2, "可可")
    assert bot.prm.store.deal_of(moved["id"])["id"] == deal["id"] and bot.prm.store.party_by_wxid(keke["wxid"]) is None
    assert not bot.prm.boss_groups.unconfirmed(G3) and OP2 in bot.prm.private_wxids()
    # (her private chat is the deal's from then on)
    bot.prm.handle(bot.msg("私聊问一下", chat=OP2))
    assert json.loads(job_of(bot, OP2)["meta"])["party_id"] == keke["id"]


def test_the_console_card_moves_it_and_never_onto_a_registered_member(bot):
    assert staff_group(bot, G3, T3) == 1
    keke = party_of(bot, G3)
    bot.prm.register(NANA, "娜娜", "运营登记的")
    bot.backend.groups[G3]["members"].append(NANA)
    scan(bot)
    assert not bot.prm.boss_groups.pick(G3, NANA)["ok"]
    assert not bot.prm.boss_groups.pick(G3, keke["wxid"])["ok"]
    out = bot.prm.boss_groups.pick(G3, OP3)
    assert out["ok"] and (out["was"], out["now"], out["name"]) == (bg.ANCHOR_HOOK, "机构运营-小丙", "可可")
    assert party_of(bot, G3)["wxid"] == OP3 and party_of(bot, G3)["id"] == keke["id"]


def test_her_coming_in_later_moves_it_to_her_and_the_admin_is_told_once(bot):
    assert staff_group(bot, G3, T3) == 1
    keke = party_of(bot, G3)
    deal_id = bot.prm.store.deal_of(keke["id"])["id"]
    before = told(bot)
    bot.backend.groups[G3]["members"].append(KEKE)
    scan(bot)
    moved = party_of(bot, G3)
    assert (moved["id"], moved["wxid"], moved["name"]) == (keke["id"], KEKE, "可可")
    assert bot.prm.store.boss_group(G3)["picked"] == bg.PICK_TITLE and bot.prm.boss_groups.unconfirmed(G3)
    assert told(bot)[len(before):] == [
        f"群「{T3}」（6 人）：合作单「可可」（{deal_id} 号）原来挂在群上，群名里的「可可本人」进群了\n"
        "· 改挂在「可可本人」身上（群名里有她的名字）\n"
        "· 群里她那边的人说的话照旧都起草；私聊只算「可可本人」的\n"
        f"对的话回「确认接群 {T3}」\n挂错了人回「接群 {T3}」改挂\n不是合作群就回「不接群 {T3}」"]
    names = [ev["detail"] for ev in bot.prm.store.events(deal_id, kinds=(bg.EVENT,))]
    assert {"name": T3, "chat": G3, "picked": bg.PICK_GROUP, "rehooked": bg.REHOOK_TITLE} in names
    scan(bot)
    assert len(told(bot)) == len(before) + 1                                # (said once)


def test_her_coming_in_as_a_registered_creator_leaves_it_on_the_group_and_says_so_once(bot):
    assert staff_group(bot, G3, T3) == 1
    keke = party_of(bot, G3)
    other = bot.prm.register(KEKE, "可可本尊", "运营登记的")
    before = told(bot)
    bot.backend.groups[G3]["members"].append(KEKE)
    scan(bot)
    assert party_of(bot, G3)["wxid"] == an.anchor_of(G3)
    [line] = told(bot)[len(before):]
    deal_id = bot.prm.store.deal_of(keke["id"])["id"]
    assert line == (
        f"群「{T3}」（6 人）：群名里的「可可本人」进群了，合作单没改挂\n"
        f"· 合作单「可可」（{deal_id} 号）照旧挂在群上：「可可本人」已经在达人名单里（挂着另一张合作单「可可本尊」），机器人不替你合并\n"
        "· 群里她那边的人说的话照旧都起草\n"
        f"要把这个群接到她自己的合作单上：先回「不接群 {T3}」，再回「接群 {T3}」选她")
    scan(bot)
    assert len(told(bot)) == len(before) + 1 and other["id"] != keke["id"]


def test_off_nothing_moves_by_itself(clock, tmp_path):
    b = make(clock, tmp_path)
    try:
        assert staff_group(b, G3, T3) == 1
        b.prm._config.prm_group_anchor = "off"
        restart(b, b.backend)
        wire(b)
        b.backend.groups[G3]["members"].append(KEKE)
        scan(b)
        keke = party_of(b, G3)
        assert keke["wxid"] == an.anchor_of(G3)                             # (the anchor stays one)
        row = b.prm.store.boss_group(G3)
        assert b.prm.boss_groups.side_ids(row, keke) == {*STAFF, KEKE}      # (and its group its side)
        assert under_anchor(b) == []
    finally:
        stop(b)


# ── without the boss: the auto scan (PRM_GROUPS_AUTO_ALL) ──────────────────────

NB = "700000009@chatroom"


def no_boss_group(b, name, members, lines=((OP2, "老师好，想要寄样"),)):
    b.prm.boss_groups.auto_scan()
    b.clock.now += bg.BOSS_SCAN_SEC + 1
    t = b.clock.now
    b.backend.groups[NB] = {"name": name, "members": list(members)}
    for n, (sender, text) in enumerate(lines, 1):
        b.backend.say(NB, sender, text, t + n)
    b.backend.active[NB] = t + len(lines) + 1
    b.clock.now += bg.BOSS_SCAN_SEC + 1
    return b.prm.boss_groups.auto_scan()


def test_without_the_boss_a_group_of_staff_hangs_on_the_group(clock, tmp_path):
    for anchor in (True, False):
        b = make(clock, tmp_path / str(anchor), anchor=anchor, prm_groups_auto_link="on", prm_groups_auto_all="on")
        try:
            assert no_boss_group(b, f"{BRAND}&朵朵", (ME, OP2, OP3))["linked"] == 1
            row = b.prm.store.boss_group(NB)
            party = party_of(b, NB)
            if not anchor:
                assert party["wxid"] == OP2 and row["picked"] == bg.PICK_FIRST
                continue
            assert (party["wxid"], party["name"], row["picked"], row["manual"]) == (
                an.anchor_of(NB), "朵朵", bg.PICK_GROUP, bg.AUTO)
            assert b.prm.boss_groups.unconfirmed(NB)
            notice = told(b)[-1]
            assert notice.startswith(f"已自动接群「{BRAND}&朵朵」（3 人）：群里没有登记过的达人\n"
                                     f"· 合作单「朵朵」（{b.prm.store.deal_of(party['id'])['id']} 号，新开的）挂在群上：")
            assert "私聊只算" not in notice and "anchor" not in notice
            job = job_of(b, NB)
            assert job["text"].endswith(bg.HER_SIDE_MARK + "老师好，想要寄样")
            assert under_anchor(b) == []
        finally:
            stop(b)


def test_without_the_boss_no_usable_name_waits_and_says_why(clock, tmp_path):
    b = make(clock, tmp_path, prm_groups_auto_link="on", prm_groups_auto_all="on")
    try:
        assert no_boss_group(b, f"{BRAND}群聊", (ME, OP2, OP3))["linked"] == 0
        assert b.prm.boss_groups.all_waiting_why(NB) == bg.ANCHOR_NONAME_WHY
    finally:
        stop(b)


# ── a restart in the middle ────────────────────────────────────────────────────

def test_after_a_restart_the_anchored_group_is_read_drafted_and_still_unconfirmed(bot):
    assert staff_group(bot, G3, T3) == 1
    keke = party_of(bot, G3)
    no_opening(bot, G3)
    restart(bot, bot.backend)
    wire(bot)
    bot.backend.names.update(NAMES)
    assert G3 in bot.backend.watched and bot.prm.boss_groups.unconfirmed(G3)
    bot.clock.now += 60
    assert bot.prm.handle(gline(bot, ASK, sender=OP2, chat=G3)) is True
    assert json.loads(job_of(bot, G3)["meta"])["party_id"] == keke["id"]
    assert bot.say(f"确认接群 {T3}").startswith(f"好的：群「{T3}」确认是 可可 的群了")
    assert under_anchor(bot) == []


# ── the switch off: efff53d's, byte for byte ───────────────────────────────────

def _base(path: str, name: str):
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
    groups = _base("src/prm/boss_groups.py", f"src.prm.base_boss_groups_{BASE}")
    service = _base("src/prm/service.py", f"src.prm.base_service_{BASE}")
    if groups is None or service is None:
        return None
    service.BossGroups = groups.BossGroups
    return service.PrmService


def _the_case_off(b) -> dict:
    """The real case with the switch off: the groups, the parties, the records, the admin's lines, the jobs, 「接群」's
    answers and the console's block; then the console's 「是她」 for 可可's group and 小甲's line there."""
    legacy(b)
    staff_group(b, G2, T2, members=(*STAFF, BEIBEI))
    staff_group(b, G3, T3)
    staff_group(b, G4, T4)
    out = {"jie_qun": [b.say(f"接群 {t}") for t in (T3, T4)], "shown": b.prm.snapshot()["boss_groups"]}
    assert b.prm.boss_groups.pick(G3, OP2)["ok"]
    b.clock.now += 60
    b.prm.handle(gline(b, ASK, sender=OP1, chat=G3))
    store = b.prm.store
    out.update(
        rows=[{k: r[k] for k in ("chat", "name", "state", "why", "picked", "party_id", "deal_id", "members", "lines")}
              for r in store.boss_groups()],
        parties=[{k: p[k] for k in ("id", "wxid", "name", "note", "active")}
                 for p in store.parties(include_inactive=True)],
        events=[(e["deal_id"], e["kind"], e["detail"], e["actor"]) for e in store.events(limit=None)],
        told=list(b.texts), owed=store.meta_value(bg.AUTO_STATE),
        jobs=[(j["chat_id"], j["text"], {k: v for k, v in json.loads(j["meta"]).items() if k != "ids"})
              for chat in (G1, G2, G3, G4) for j in b.relay.store.recent(chat, limit=20)],
        after=b.prm.snapshot()["boss_groups"])
    return out


def test_switched_off_everything_is_efff53ds(clock, tmp_path):
    base = _base_service()
    if base is None:
        pytest.skip("git cannot give the base version")
    start = clock.now
    now = make(clock, tmp_path / "now", anchor=False)
    try:
        assert not now.prm.boss_groups.anchor_on
        mine = _the_case_off(now)
    finally:
        stop(now)
    was = make(Clock(start), tmp_path / "was", anchor=False)
    try:
        was.prm.stop()
        was.prm = base(was.prm._config, was.relay, store=PrmStore(":memory:"), clock=was.clock, send=was._send,
                       send_file=was._send_file, on_parties_changed=was._changed)
        was.prm.boss_groups.attach(was.backend)
        was.prm._pause = lambda sec: was.pauses.append(sec) or False
        assert type(was.prm.boss_groups).__module__ == f"src.prm.base_boss_groups_{BASE}"
        assert not hasattr(was.prm.boss_groups, "anchor_on")              # (the code before this feature)
        wire(was)
        theirs = _the_case_off(was)
    finally:
        stop(was)
    assert all(not an.made_up(p["wxid"]) for p in mine["parties"])
    assert "anchor" not in mine["shown"]
    for key in mine:
        assert mine[key] == theirs[key], key
