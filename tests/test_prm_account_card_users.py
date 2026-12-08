"""达人资料卡 · 平台号 (PRM_ACCOUNT_CARD, 2026-12-02), the users' side on the bot (src/prm/card_use.py and the places
that read it).  The owner: 「一般 ID 都是已经提前发过了的」, and the 「建链接」 of 2026-12-01 still answered 「不知道她的抖音
UID」 because her UID had been sent in a group.  Every place that needs her account reads her card first and nobody
asks her for what is on it: a draft job carries ``meta.card_accounts`` (the worker's one line: test_account_card_worker),
PRM_DRAFT_CONTEXT's accounts take the card's checked / confirmed 号, 达人的平台号自己找 carries no ``wanted`` and
searches no platform the card covers, 「做事」 checks the card's numbers in 聚水潭 after hers, 「建链接」 takes her UID /
小红书号 off the card and says where from, the deciding step's request reads the card.  The card is a fake reader
(``FakeCard``, the contract's four members) put in place of ``PrmService.account_card``; the relay and the PRM service
are real.  With the switch off every place is byte for byte ba412b8's (git).  Every name, account, UID and code here is
made up."""

import json
import subprocess
import sys
import time
import types
from pathlib import Path

import pytest

import test_prm_account_find as AF
import test_prm_link_cmd as LC
import test_prm_plan as PL
import test_prm_tasks as TK
from test_prm import CREATOR, Clock, config, draft

from platform_fakes import DY_UID
from src.prm import account_find as af
from src.prm import card_use
from src.prm import link_cmd as lc
from src.prm import tasks as ts
from src.prm.service import PrmService, SETTLE_SEC
from src.prm.store import PrmStore
from src.relay.service import ClaudeRelay, job_meta
from src.relay.store import RelayStore

ROOT = Path(__file__).resolve().parents[1]
BASE = "ba412b8"
NOW = time.mktime((2026, 12, 2, 14, 0, 0, 0, 0, -1))
DY_NO, XHS_NO = "dy_mei_0042", "xm_mei_0042"
OTHER_NO = "dy_mei_0043"


def entry(platform, no="", uid="", state="heard", said="她在群里发的", conflict=False):
    return {"platform": platform, "no": no, "uid": uid, "state": state, "from": said, "said_at": NOW - 3600,
            "conflict": conflict}


GROUP_UID = entry("dy", uid=DY_UID)                                          # her UID, said in a group
CHECKED_DY = entry("dy", DY_NO, DY_UID, "checked", "聚水潭查到的")
LISTED_XHS = entry("xhs", XHS_NO, state="confirmed", said="达人名单")
HEARD_NO = entry("dy", DY_NO, said="她在私聊里发的")                        # a 抖音号, no UID yet
CLASH = [entry("dy", DY_NO, conflict=True), entry("dy", OTHER_NO, said="她在私聊里发的", conflict=True)]


def shaped(*items):
    """``meta.card_accounts`` as the contract shapes it: ``said_at`` left out."""
    return [{k: v for k, v in e.items() if k != "said_at"} for e in items]


class FakeCard:
    """The reader's contract (``on``, ``known``, ``uid``, ``text``); ``asked`` records every call."""

    def __init__(self, cards=None, on=True):
        self.on = on
        self.cards = cards or {}
        self.asked = []

    def known(self, party_id):
        self.asked.append(("known", party_id))
        return [dict(e) if isinstance(e, dict) else e for e in self.cards.get(party_id) or []] if self.on else []

    def uid(self, party_id, platform="dy"):
        self.asked.append(("uid", party_id, platform))
        if not self.on:
            return ""
        return next((e["uid"] for e in self.cards.get(party_id) or [] if e["platform"] == platform and e["uid"]), "")

    def text(self, party_id):
        return []

    def __getattr__(self, name):
        """The recorder's side of the card (``heard``, ``sweep``, ``purge``, ``mine``, ``on_result`` …: the service
        calls them where it hears a line and each round): nothing here, these tests are of the users of the reader."""
        if name.startswith("__"):
            raise AttributeError(name)
        return lambda *args, **kwargs: None


def card_of(prm, *items, wxid=CREATOR, on=True):
    party = prm.store.party_by_wxid(wxid, include_inactive=True)
    prm.account_card = FakeCard({party["id"]: list(items)}, on=on)
    return prm.account_card


@pytest.fixture
def clock():
    return Clock(NOW)


# ── the helper ────────────────────────────────────────────────────────────────────────────────────────────────

def test_the_keys_are_the_contracts_and_the_placeholder_reader_is_off_by_default():
    assert card_use.KEY == "card_accounts" and card_use.MAX == 6
    service = types.SimpleNamespace()
    assert card_use.entries(service, 1) is None and card_use.card_uid(service, 1) == ("", "")
    from src.prm.account_card import AccountCard
    assert AccountCard(None, config()).on is False


def test_entries_keep_only_the_contracts_shapes_and_a_reader_that_fails_is_nothing():
    service = types.SimpleNamespace(account_card=FakeCard({1: [
        GROUP_UID, {"platform": "qq", "no": "x", "state": "heard"}, {"platform": "dy", "state": "heard"},
        {"platform": "dy", "no": "a", "state": "maybe"}, "x", None, entry("xhs", XHS_NO, said=" 她 在\n群里发的 ")]}))
    assert card_use.entries(service, 1) == [shaped(GROUP_UID)[0], {**shaped(entry("xhs", XHS_NO))[0], "from": "她 在 群里发的"}]
    assert card_use.entries(service, None) == [] and card_use.entries(service, 2) == []

    class Broken(FakeCard):
        def known(self, party_id):
            raise RuntimeError("boom")

    assert card_use.entries(types.SimpleNamespace(account_card=Broken()), 1) == []
    assert card_use.covered(shaped(GROUP_UID, *CLASH)) == {"dy"} and card_use.covered(shaped(*CLASH)) == set()
    assert card_use.draft_accounts(shaped(GROUP_UID, CHECKED_DY, LISTED_XHS, HEARD_NO, *CLASH)) == [
        ("DY", DY_NO), ("XHS", XHS_NO)]


# ── 1. a draft job of hers ────────────────────────────────────────────────────────────────────────────────────

def test_her_draft_jobs_carry_her_card_as_the_contract_shapes_it(clock, tmp_path):
    b = AF.make(clock, tmp_path, on=False)
    try:
        card = card_of(b.prm, GROUP_UID, LISTED_XHS)
        AF.her(b, "老师，链接发我一下")
        [job] = AF.drafts(b)
        assert job["meta"][card_use.KEY] == shaped(GROUP_UID, LISTED_XHS)
        deal = AF.deal(b)
        base = {"party_id": deal["party_id"], "deal_id": deal["id"], "name": "小美"}
        # a 开场白, 补发货盘, 做手卡, 签收后问一句, a 专属佣金 step: every job of hers built by ``_reply_meta``
        for extra in ({"opening": {"by": "console"}}, {"huopan": {"by": "console"}}, {"handcards": {"ids": []}},
                      {"signed": {"at": NOW}}, {"system_note": "开好了", "step": {"packet": None}}):
            assert b.prm._reply_meta({**base, **extra})[card_use.KEY] == shaped(GROUP_UID, LISTED_XHS)
        # no party id (a deal's only): the deal's party
        assert b.prm._reply_meta({"deal_id": deal["id"]})[card_use.KEY] == shaped(GROUP_UID, LISTED_XHS)
        # at most six entries
        card.cards[deal["party_id"]] = [entry("dy", f"dy_test_{n:04d}", state="checked") for n in range(8)]
        assert len(b.prm._reply_meta(dict(base))[card_use.KEY]) == 6
        # on with nothing on her card: no key
        card.cards[deal["party_id"]] = []
        assert card_use.KEY not in b.prm._reply_meta(dict(base))
    finally:
        AF.stop(b)


def test_off_her_draft_job_has_no_key_and_the_card_is_never_read(clock, tmp_path):
    b = AF.make(clock, tmp_path, on=False)
    try:
        card = card_of(b.prm, GROUP_UID, on=False)
        AF.her(b, "老师，链接发我一下")
        [job] = AF.drafts(b)
        assert card_use.KEY not in job["meta"] and card.asked == []
        deal = AF.deal(b)
        assert b.prm._reply_meta({"party_id": deal["party_id"], "deal_id": deal["id"]}) == {
            "party_id": deal["party_id"], "deal_id": deal["id"]}
        assert card.asked == []
    finally:
        AF.stop(b)


# ── 2. PRM_DRAFT_CONTEXT's accounts ───────────────────────────────────────────────────────────────────────────

def test_the_draft_contexts_accounts_take_the_cards_checked_and_confirmed_numbers_only(clock, tmp_path):
    b = AF.make(clock, tmp_path, on=False, prm_draft_context="on")
    try:
        deal = AF.deal(b)
        b.prm.store.add_creator_link(deal["party_id"], "dy_link_0001", platform="dy", source="register")
        before = b.prm._draft_context_meta(deal["id"])["accounts"]
        assert before == [{"platform": "DY", "no": "dy_link_0001"}]
        card_of(b.prm, CHECKED_DY, LISTED_XHS, entry("dy", "dy_heard_0009"), GROUP_UID,
                entry("dy", "DY_LINK_0001", state="confirmed", said="合作单上关联的"))
        assert b.prm._draft_context_meta(deal["id"])["accounts"] == [
            *before, {"platform": "DY", "no": DY_NO}, {"platform": "XHS", "no": XHS_NO}]   # (a heard one, a UID: no)
        AF.her(b, "寄出了不")
        assert AF.drafts(b)[0]["meta"]["draft_context"]["accounts"][1:] == [{"platform": "DY", "no": DY_NO},
                                                                            {"platform": "XHS", "no": XHS_NO}]
        # a platform whose sayings disagree: none of it, checked or not
        card_of(b.prm, {**CHECKED_DY, "conflict": True}, {**HEARD_NO, "no": OTHER_NO, "conflict": True}, LISTED_XHS)
        assert b.prm._draft_context_meta(deal["id"])["accounts"] == [*before, {"platform": "XHS", "no": XHS_NO}]
        # off: as before, nothing read
        card = card_of(b.prm, CHECKED_DY, LISTED_XHS, on=False)
        assert b.prm._draft_context_meta(deal["id"])["accounts"] == before and card.asked == []
    finally:
        AF.stop(b)


# ── 3. 达人的平台号自己找 ─────────────────────────────────────────────────────────────────────────────────────

def test_a_usable_entry_takes_wanted_away_and_her_draft_carries_the_card_instead(clock, tmp_path):
    b = AF.make(clock, tmp_path)
    try:
        assert AF.asked_once(b, {}) == []                                    # (nothing found: her next draft asks)
        deal = AF.deal(b)
        assert b.prm._reply_meta({"party_id": deal["party_id"], "deal_id": deal["id"]})[af.META] == {"wanted": True}
        card_of(b.prm, GROUP_UID)
        AF.her(b, "那寄两顶吧")
        [job] = [j for j in AF.drafts(b) if j["status"] == "pending"]
        assert af.META not in job["meta"] and job["meta"][card_use.KEY] == shaped(GROUP_UID)
        # a card that only has two sayings of one platform: no wanted either (its line says not to ask her)
        card_of(b.prm, *CLASH)
        meta = b.prm._reply_meta({"party_id": deal["party_id"], "deal_id": deal["id"]})
        assert af.META not in meta and meta[card_use.KEY] == shaped(*CLASH)
        # off again: wanted as before
        card = card_of(b.prm, GROUP_UID, on=False)
        assert b.prm._reply_meta({"party_id": deal["party_id"], "deal_id": deal["id"]})[af.META] == {"wanted": True}
        assert card.asked == []
    finally:
        AF.stop(b)


@pytest.mark.parametrize("items, searched", [
    ((GROUP_UID,), ["XHS"]),                                     # (her 抖音 UID is on the card: 小红书 only)
    ((LISTED_XHS,), ["DY"]),
    ((GROUP_UID, LISTED_XHS), []),                               # (both: no search at all)
    (tuple(CLASH), ["XHS", "DY"]),                               # (two sayings: no usable entry, both searched)
    ((), ["XHS", "DY"]),
])
def test_no_new_search_by_name_on_a_platform_the_card_covers(clock, tmp_path, items, searched):
    b = AF.make(clock, tmp_path)
    try:
        card_of(b.prm, *items)
        AF.her(b, "老师这款能寄样吗")
        AF.take_draft(b)
        AF.tick(b)
        jobs = AF.finds(b)
        assert [s["platform"] for j in jobs for s in j["meta"]["searches"]] == searched
        if searched:
            assert {s["query"] for s in jobs[0]["meta"]["searches"]} == {"小美"}
    finally:
        AF.stop(b)


def test_a_question_already_open_stays_as_it_is(clock, tmp_path):
    b = AF.make(clock, tmp_path)
    try:
        assert AF.asked_once(b, {"XHS": [AF.frow(AF.XHS_NO, "小美", uid=AF.XHS_UID)]}) == [AF.ONE_LINE]
        card_of(b.prm, LISTED_XHS, GROUP_UID)
        AF.tick(b, 3600)
        assert b.prm.account_find.status()["questions"] == {1: "open"} and len(AF.finds(b)) == 1
        assert b.prm.account_find.admin_yes(1).startswith("好的，记到小美的合作单上了")
    finally:
        AF.stop(b)


# ── 4. 「做事」 ───────────────────────────────────────────────────────────────────────────────────────────────

def test_a_preparation_is_told_the_cards_usable_numbers_in_its_order_and_no_premise_list(clock, tmp_path):
    b = TK.make(clock, tmp_path, account=False, prm_boss_premise="on")
    try:
        TK.opened(b)
        deal = TK.deal(b)
        b.prm.store.update_deal(deal["id"], clock.now, premise={
            "accounts": {"xhs": {"no": "xm_premise_01", "source": "picture", "at": clock.now}}, "conflict": {}})
        card_of(b.prm, CHECKED_DY, entry("xhs", "xm_premise_01", said="老板转来的聊天记录里的"), *CLASH[:1])
        TK.her(b, TK.ADDRESS_LINE)
        TK.tick(b)
        meta = TK.take(b, ts.PREPARE_OP)["meta"]
        assert meta[card_use.KEY] == shaped(CHECKED_DY, entry("xhs", "xm_premise_01", said="老板转来的聊天记录里的"))
        assert "premise_accounts" not in meta and meta["deal_accounts"] == []
    finally:
        TK.stop(b)


def test_off_a_preparation_is_told_the_premise_accounts_as_before(clock, tmp_path):
    b = TK.make(clock, tmp_path, account=False, prm_boss_premise="on")
    try:
        TK.opened(b)
        deal = TK.deal(b)
        b.prm.store.update_deal(deal["id"], clock.now, premise={
            "accounts": {"xhs": {"no": "xm_premise_01", "source": "picture", "at": clock.now}}, "conflict": {}})
        card = card_of(b.prm, CHECKED_DY, on=False)
        TK.her(b, TK.ADDRESS_LINE)
        TK.tick(b)
        meta = TK.take(b, ts.PREPARE_OP)["meta"]
        assert meta["premise_accounts"] == [{"kind": "xhs", "no": "xm_premise_01"}] and card_use.KEY not in meta
        assert card.asked == []
    finally:
        TK.stop(b)


def test_a_task_waiting_for_her_account_wakes_when_her_card_learns_one(clock, tmp_path):
    b = TK.make(clock, tmp_path, account=False)
    try:
        task = TK.opened(b)
        card = card_of(b.prm)                                               # (on, nothing on it yet)
        TK.answer_prepare(b, gaps=["account"], account=None)
        assert b.prm.store.task(task["id"])["state"] == "waiting_admin"
        TK.tick(b, ts.WAKE_SEC + 5)
        assert TK.pending_preps(b) == []                                     # (nothing new: no new preparation)
        card.cards[task["party_id"]] = [GROUP_UID]
        TK.tick(b, ts.WAKE_SEC + 5)
        prep = TK.take(b, ts.PREPARE_OP)
        assert prep["meta"][card_use.KEY] == shaped(GROUP_UID)
        for _ in range(2):                                                   # (once: the same card wakes it no more)
            TK.tick(b, ts.WAKE_SEC + 5)
        assert TK.pending_preps(b) == []
    finally:
        TK.stop(b)


def test_a_card_number_that_came_while_it_was_prepared_is_tried_before_anyone_is_asked(clock, tmp_path):
    b = TK.make(clock, tmp_path, account=False)
    try:
        task = TK.opened(b)
        card = card_of(b.prm)
        TK.tick(b, ts.ANSWER_SETTLE_SEC + 1)
        job = TK.take(b, ts.PREPARE_OP)
        assert card_use.KEY not in job["meta"]
        card.cards[task["party_id"]] = [GROUP_UID]                            # (her UID said in a group meanwhile)
        b.finish(job["id"], text=json.dumps(TK.prepared(job, gaps=["account"], account=None), ensure_ascii=False))
        assert not any("只差她的平台号" in t for t in TK.admin(b))             # (nobody asked for it)
        TK.tick(b, ts.WAKE_SEC + 5)
        prep = TK.take(b, ts.PREPARE_OP)
        assert prep["meta"][card_use.KEY] == shaped(GROUP_UID)
        b.finish(prep["id"], text=json.dumps(TK.prepared(prep, gaps=["account"], account=None), ensure_ascii=False))
        assert any("只差她的平台号" in t for t in TK.admin(b))                 # (tried, not found: now the admin)
    finally:
        TK.stop(b)


def test_an_account_found_off_her_card_says_where_the_bot_has_it_from(clock, tmp_path):
    b = TK.make(clock, tmp_path, mode="shadow", account=False)
    try:
        TK.her(b, "老师能寄这顶吗")
        TK.answer_spot(b)
        card_of(b.prm, entry("dy", TK.ACCOUNT, said="她在群里发的"))
        TK.her(b, TK.ADDRESS_LINE)
        TK.tick(b)
        job = TK.take(b, ts.PREPARE_OP)
        answer = TK.prepared(job, draft_block=TK.preview_block(), account="card")
        answer["account"].update(said="她在群里发的", fans=900, nickname="小美")
        b.finish(job["id"], text=json.dumps(answer, ensure_ascii=False))
        [line] = TK.ready_notices(b)
        # (review 2026-12-04 N1: 聚水潭's nickname of it too: a wrong creator at a glance)
        assert "· 这个号：她在群里发的、在聚水潭核过，聚水潭里叫「小美」，粉丝 900" in line.splitlines()
        assert TK.ACCOUNT not in line
        # an answer without its words (an odd worker): the bot's own
        assert b.prm.tasks._account_line({"account": {"source": "card"}}) == "这个号：机器人记着的、在聚水潭核过"
    finally:
        TK.stop(b)


# ── 5. 「建链接」 ─────────────────────────────────────────────────────────────────────────────────────────────

@pytest.fixture
def desk(clock, tmp_path):
    d = LC.make(clock, tmp_path, review="on")
    LC.online(d)
    yield d
    d.stop()


def test_the_real_case_her_uid_from_a_group_starts_the_run_and_says_where_from(desk):
    """2026-12-01: her samples were arranged in a group, her private chat never held her UID: the command answered
    「不知道她的抖音 UID」.  Her card holds the UID she sent in the group: the run starts with it."""
    card_of(desk.prm, GROUP_UID)
    answer = desk.admin(f"建链接 小美 {LC.CODE1}")
    assert answer == (f"{LC.WHO}：准备开专属佣金、建专属链接（抖音 UID …{DY_UID[-4:]}（她在群里发的））：按「你给的编码」："
                      f"{LC.CODE1}，前缀还不知道（Mac 照案卷，或者问她），一次一款（先开专属佣金、再建链接）；{LC.FOLLOW}")
    assert "不知道她的抖音 UID" not in answer and DY_UID not in answer
    [job] = LC.step_jobs(desk)
    assert f"达人的抖音 UID 是 {DY_UID}（她在群里发的），creator_platform_id 就填它。" in LC.note_of(job)
    assert LC.run_of(desk)["uid"] == DY_UID and LC.run_of(desk)["uid_from"] == "她在群里发的"


def test_her_deals_own_uid_still_wins_and_says_nothing_new(desk):
    card_of(desk.prm, entry("dy", uid="5100000000000099"))
    LC.note(desk, f"UID {DY_UID}")
    answer = desk.admin(f"建链接 小美 {LC.CODE1}")
    assert answer.startswith(f"{LC.WHO}：准备开专属佣金、建专属链接（抖音 UID …{DY_UID[-4:]}）：")


def test_a_douyin_number_without_its_uid_is_said_as_such_and_nothing_is_made(desk):
    card_of(desk.prm, HEARD_NO)
    assert desk.admin(f"建链接 小美 {LC.CODE1}") == f"{LC.WHO}：{lc.NO_UID_CARD_TEXT.format(no='…0042')}"
    assert desk.admin("建链接 小美") == f"{LC.WHO}：{lc.NO_UID_CARD_TEXT.format(no='…0042')}"
    assert "备注 名字：UID" not in lc.NO_UID_CARD_TEXT and "记着她的抖音号 …0042，UID 还没查到" in desk.admin("建链接 小美")
    assert LC.step_jobs(desk) == [] and LC.run_of(desk) is None


def test_her_xhs_number_off_the_card_starts_her_plan(desk):
    card_of(desk.prm, LISTED_XHS)
    answer = desk.admin("建链接 小美")
    assert answer.startswith(f"{LC.WHO}：准备小红书口令计划（小红书号 …0042（达人名单））：按「她最近的寄样单」")
    [job] = LC.step_jobs(desk)
    assert f"creator_platform_id = 她的小红书号 {XHS_NO}（达人名单）" in LC.note_of(job)


def test_two_sayings_of_her_uid_are_not_used_and_the_owner_is_told_to_settle_them(desk):
    """Neither is used, and the answer never sends the owner to type a UID into the 起草备注 (merge 2026-12-02): it
    names the card's own ways, 「号 名字 编号」 / 「号 名字 UID 号码」; two sayings of her 抖音号 the same."""
    card_of(desk.prm, entry("dy", uid=DY_UID, conflict=True), entry("dy", uid="5100000000000099", said="她在私聊里发的",
                                                                    conflict=True))
    assert desk.admin(f"建链接 小美 {LC.CODE1}") == f"{LC.WHO}：{lc.NO_UID_CLASH_TEXT}"
    assert desk.admin("建链接 小美") == f"{LC.WHO}：{lc.NO_UID_CLASH_TEXT}"
    assert "备注" not in lc.NO_UID_CLASH_TEXT and "号 名字 编号" in lc.NO_UID_CLASH_TEXT
    card_of(desk.prm, *CLASH)
    assert desk.admin(f"建链接 小美 {LC.CODE1}") == f"{LC.WHO}：{lc.NO_UID_CLASH_TEXT}"
    card_of(desk.prm, *CLASH, LISTED_XHS)                         # (her 小红书号 usable: her plan, as ever)
    assert desk.admin("建链接 小美").startswith(f"{LC.WHO}：准备小红书口令计划（小红书号 …0042（达人名单））")
    assert len(LC.step_jobs(desk)) == 1


def test_a_uid_off_the_card_the_bot_knows_as_another_creators_is_refused(desk):
    desk.prm.register(LC.OTHER, "抖音-阿花", "测试达人")
    LC.verified_order(desk.prm, chat=LC.OTHER)
    card_of(desk.prm, GROUP_UID)
    assert desk.admin(f"建链接 小美 {LC.CODE1}") == (
        f"{LC.WHO}：机器人记着的 UID …{DY_UID[-4:]}（她在群里发的）记在另一位达人名下，没起草：核对后再发")
    assert LC.step_jobs(desk) == []


def test_review_lh_two_checked_accounts_of_one_platform_are_asked_about_never_the_first_taken(desk):
    """Review 2026-12-04 L-h: two 小红书号 of hers checked on her card (not a conflict: both 聚水潭-checked): 「建链接」
    never takes the first of them silently; it says she has two and how to settle it (the worker's ``code_ids``
    refuses two alike); two UIDs the same; one trusted and one heard: the trusted one, as before."""
    second = entry("xhs", "xm_mei_0043", state="checked", said="聚水潭查到的")
    card_of(desk.prm, LISTED_XHS, second)
    want = lc.TWO_XHS_TEXT.format(n=2, tails="尾号 …0042、尾号 …0043")
    assert desk.admin("建链接 小美") == f"{LC.WHO}：{want}" and LC.step_jobs(desk) == []
    assert want == ("她有 2 个小红书号（尾号 …0042、尾号 …0043），不知道用哪个，没起草：用「备注 名字：小红书号 …」写进起草备注"
                    "定下用哪个，再发「建链接」")
    assert card_use.card_no(desk.prm, desk.prm.store.party_by_wxid(CREATOR)["id"], "xhs") == ("", "")
    card_of(desk.prm, entry("dy", uid=DY_UID, state="checked"), entry("dy", uid="5100000000000099", state="confirmed"))
    assert desk.admin(f"建链接 小美 {LC.CODE1}") == f"{LC.WHO}：" + lc.TWO_UID_TEXT.format(
        n=2, tails=f"尾号 …{DY_UID[-4:]}、尾号 …0099")
    assert LC.step_jobs(desk) == []
    card_of(desk.prm, LISTED_XHS, entry("xhs", "xm_mei_0043"))       # (the other only heard: the trusted one)
    assert desk.admin("建链接 小美").startswith(f"{LC.WHO}：准备小红书口令计划（小红书号 …0042（达人名单））")


def test_off_the_card_changes_no_answer(desk):
    card = card_of(desk.prm, GROUP_UID, LISTED_XHS, on=False)
    assert desk.admin(f"建链接 小美 {LC.CODE1}") == f"{LC.WHO}：{lc.NO_UID_TEXT.format(known='')}"
    assert desk.admin("建链接 小美") == f"{LC.WHO}：{lc.NO_ACCOUNT_TEXT}"
    assert card.asked == []


# ── 6. the deciding step's request ────────────────────────────────────────────────────────────────────────────

def test_the_requests_accounts_are_her_card_as_it_is(clock, tmp_path):
    b = PL.make(clock, tmp_path)
    try:
        party = b.prm.store.party_by_wxid(CREATOR)
        b.prm.store.add_creator_link(party["id"], "test_daren_01", platform="dy", source="register")
        card_of(b.prm, GROUP_UID, HEARD_NO, LISTED_XHS)
        PL.her(b, "老师，链接发我一下")
        state = PL.asked(b)["meta"]["plan"]["state"]
        assert state["accounts"] == [{"platform": "dy", "tail": DY_UID[-4:], "from": "她在群里发的"},
                                     {"platform": "dy", "tail": "0042", "from": "她在私聊里发的"},
                                     {"platform": "xhs", "tail": "0042", "from": "达人名单"}]
        card_of(b.prm)                                                       # (on, nothing on it: none)
        assert b.prm.plan._accounts(party, PL.deal(b)) == []
        card = card_of(b.prm, GROUP_UID, on=False)                           # (off: gathered as before)
        assert b.prm.plan._accounts(party, PL.deal(b)) == [{"platform": "dy", "tail": "n_01", "from": "登记时填的"}]
        assert card.asked == []
    finally:
        PL.stop(b)


# ── off: every place byte for byte ba412b8's ──────────────────────────────────────────────────────────────────

def _base(path: str, name: str):
    """A module of ba412b8 (git), its relative imports the package's modules now; None when git cannot give it."""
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
    """ba412b8's PrmService with ba412b8's 达人的平台号自己找, 「做事」, 大脑 and 「建链接」 in it (None: no git)."""
    parts = {n: _base(f"src/prm/{n}.py", f"src.prm.base_{n}_{BASE}") for n in ("account_find", "tasks", "plan",
                                                                              "link_cmd", "service")}
    if any(m is None for m in parts.values()):
        return None
    service = parts["service"]
    service.AccountFind, service.account_find = parts["account_find"].AccountFind, parts["account_find"]
    service.Tasks, service.task_stage = parts["tasks"].Tasks, parts["tasks"]
    service.Plan, service.plan_stage = parts["plan"].Plan, parts["plan"]
    service.LinkCommand = parts["link_cmd"].LinkCommand
    return service.PrmService


def _every_place(service_class, tmp_path, card=None) -> list:
    """What each place gives for two creators (one with a boss's forwarded account and a typed one, one the bot knows
    nothing of and 达人的平台号自己找 found nothing for), the switches of every place on."""
    c = Clock(NOW)
    relay = ClaudeRelay(config(), store=RelayStore(":memory:"), clock=c, files_dir=tmp_path / "relay",
                        send=lambda chat, t: True)
    prm = service_class(config(prm_account_find="on", prm_draft_context="on", prm_boss_premise="on", prm_tasks="on",
                               prm_plan="shadow", prm_wechat_commands="on"),
                        relay, store=PrmStore(":memory:"), clock=c, send=lambda chat, t: True, send_file=None)
    prm.register(CREATOR, "小美", "测试达人")
    prm.register("wxid_creator02", "阿花", "测试达人")
    store = prm.store
    first, second = (store.party_by_wxid(w) for w in (CREATOR, "wxid_creator02"))
    if card is not None:
        card.cards = {first["id"]: [GROUP_UID, LISTED_XHS], second["id"]: [CHECKED_DY]}
        prm.account_card = card
    d1, d2 = store.deal_of(first["id"]), store.deal_of(second["id"])
    store.update_deal(d1["id"], c.now, premise={
        "accounts": {"xhs": {"no": "xm_premise_01", "source": "picture", "at": c.now}}, "conflict": {}})
    with prm.account_find._lock:
        prm.account_find._entry(d1["id"])["typed"] = {"douyin": {"no": "dy_typed_0009", "at": c.now, "side": False}}
        e2 = prm.account_find._entry(d2["id"])
        e2.update(wanted=c.now, noted=c.now)
        prm.account_find._save()
    out = []
    for party, deal in ((first, store.deal(d1["id"])), (second, store.deal(d2["id"]))):
        meta = {"party_id": party["id"], "deal_id": deal["id"], "name": party["name"]}
        out.append(prm._reply_meta(dict(meta)))
        out.append(prm._reply_meta({**meta, "opening": {"by": "console"}}))
        out.append(prm._draft_context_meta(deal["id"]))
        out.append(prm.plan._accounts(party, deal))
        # (「抖音」 written out: since 点名的款的口令 (2026-12-03) a bare code for a creator whose only known 号 is a
        # 小红书号 goes to 小红书; this test is about the card, so the 抖音 route is asked for by name)
        out.append(prm.link_cmd.ask(deal["id"], ["抖音", LC.CODE1]))
        out.append(prm.link_cmd.ask(deal["id"], ["小红书"]))
    out.append(prm.account_find._due(str(d2["id"]), prm.account_find._entry(d2["id"]), c.now))
    task_id = store.add_task(deal_id=d1["id"], party_id=first["id"], kind="sample_order", opened_by="她",
                             chat_id=CREATOR, window_from=c.now - 60,
                             lines=[{"n": 1, "at": c.now, "who": "her", "text": "老师能寄这顶吗"}], now=c.now)
    task = store.task(task_id)
    out.append(prm.tasks._prepare_meta(task, c.now))
    out.append(prm.tasks._account_line({**task, "account": {"source": "premise", "fans": 3}}))
    prm.store.update_deal(d1["id"], c.now, draft_note=f"开 {LC.CODE1}，UID {DY_UID}")
    out.append(prm.link_cmd.ask(d1["id"], []))
    out += [(j["text"], json.dumps(job_meta(j), ensure_ascii=False, sort_keys=True)) for j in relay.store.list_jobs(100)]
    prm.stop()
    relay.stop()
    return json.loads(json.dumps(out, ensure_ascii=False, sort_keys=True, default=str))


def test_off_every_place_is_byte_for_byte_ba412b8s(tmp_path):
    base = _base_service()
    if base is None:
        pytest.skip(f"git cannot give {BASE}'s modules")
    before = _every_place(base, tmp_path / "base")
    assert _every_place(PrmService, tmp_path / "now") == before
    card = FakeCard(on=False)
    assert _every_place(PrmService, tmp_path / "off", card) == before and card.asked == []
    assert any("不知道她的抖音 UID" in str(x) for x in before)                  # (what the card would change, as it was)
    # on, the same creators: her card is told and read
    on = _every_place(PrmService, tmp_path / "on", FakeCard())
    assert on != before and any(card_use.KEY in x for x in on if isinstance(x, dict))


# ── the real case end to end, the bot's side ──────────────────────────────────────────────────────────────────

def test_the_real_case_her_draft_carries_her_card_and_no_wanted_and_建链接_takes_her_group_uid(clock, tmp_path):
    """Her UID was sent in a group (the card holds it, heard); 达人的平台号自己找 found nothing by her name: her draft job
    carries the card and no ``wanted`` (the worker's line, no asking: test_account_card_worker), and 「建链接 小美 <编码>」
    starts its run with that UID and says where it has it from."""
    d = LC.make(clock, tmp_path, review="on", prm_account_find="on")
    LC.online(d)
    try:
        deal = LC.the_deal(d)
        with d.prm.account_find._lock:
            d.prm.account_find._entry(deal["id"]).update(wanted=clock.now, noted=clock.now)
            d.prm.account_find._save()
        assert d.prm._reply_meta({"party_id": deal["party_id"], "deal_id": deal["id"]})[af.META] == {"wanted": True}
        card_of(d.prm, GROUP_UID)
        d.prm.handle({"message_id": "m-real-1", "chat_id": CREATOR, "sender_id": CREATOR, "sender_name": "小美",
                      "content": "老师，专属链接可以开了", "msg_type": 1, "is_group": False, "timestamp": clock.now})
        job = AF.jobs(d)[-1]
        assert job["chat_id"] == CREATOR and job["meta"][card_use.KEY] == shaped(GROUP_UID)
        assert af.META not in job["meta"]
        clock.now += SETTLE_SEC + 1
        taken = d.relay.next_job(0, ("prm",))
        d.relay.finish(taken["id"], {"ok": True, "text": json.dumps(draft(reply_draft="好的老师～", needs_attention=False,
                                                                          message_kind="greeting"), ensure_ascii=False),
                                     "duration_s": 1})
        d.relay.tick()
        answer = d.admin(f"建链接 小美 {LC.CODE1}")
        assert f"（抖音 UID …{DY_UID[-4:]}（她在群里发的））" in answer and "不知道她的抖音 UID" not in answer
    finally:
        d.stop()
