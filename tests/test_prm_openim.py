"""企业微信 (WeCom) members as creators (2026-11-25, a real case, every name and id here invented).

A group the boss made with a creator's agency sat in ``boss_groups`` as ``pending`` for six days with the reason
「没登记成：wxid 只能是字母开头的…」: four of its six members were 企业微信 accounts, whose ids in WeChat's database are a
run of digits and 「@openim」, and ``check_wxid`` refused that form, so nobody there could be registered, the group was
never linked and nothing said there was drafted.  Now such an id is a creator's (``new_friends.is_wecom``): she lives in
her groups only (``service.group_only``, as the placeholder creators of 老板私聊交代的事): her id is never read or sent to
as a private chat, whatever the bot starts goes to her group or nowhere, every way a group gets a creator works with
her, a group stuck with that very reason is looked at again once, and her id never leaves this PC whole.

The backends are the group tests' fakes (test_prm_boss_groups, test_group_link, test_prm_groups_auto_link,
test_prm_boss_group_pick); the relay, the PRM service and the admin handler are real."""

import json
import logging
import time

import pytest

import test_prm_boss_groups as tbg
from test_prm import ADMIN, CREATOR, Clock, draft
from test_prm_boss_group_pick import PG, TITLE, setup as pick_setup, stop
from test_prm_boss_groups import BOSS_ID, GROUP, GROUP_NAME, ME, boss_makes, gmsg, job_of, make, no_opening, own, ship

from src import pii as log_pii
from src.prm import boss_groups as bg
from src.prm import group_link as gl
from src.prm.service import (GROUP_ONLY_TEXT, SETTLE_SEC, UNREACHABLE, UNREACHABLE_TEXT, WXID_SHAPE_WHY, PartyError,
                              check_wxid, group_only)
from src.wechat.new_friends import is_person_chat, is_wecom

WECOM = "16888500000005059@openim"         # her, a 企业微信 contact (invented)
AIDE = "16888500000012345@openim"          # her side's assistant, 企业微信 too
MATE = "16888500000067890@openim"          # one more of her agency, 企业微信
DIGITS = ("16888500000005059", "16888500000012345", "16888500000067890")
tbg.NAMES.update({WECOM: "小美", AIDE: "机构助理", MATE: "机构同事"})


def whole_ids_in(*texts) -> list:
    """The 企业微信 ids (their digits) that appear whole in any of ``texts``."""
    return [d for d in DIGITS for t in texts if d in str(t)]


def jobs_text(b, *chats) -> str:
    """What the relay holds for the Mac in these chats: every job's text and meta."""
    return "\n".join(f"{r.get('text')}\n{r.get('meta')}" for chat in chats for r in b.relay.store.recent(chat, limit=500))


# ── the id: who may be a creator ──────────────────────────────────────────────

def test_a_wecom_id_is_a_creators_and_everything_refused_before_still_is():
    assert check_wxid(WECOM, set()) == WECOM and check_wxid(f" {AIDE} ", set()) == AIDE
    assert is_wecom(WECOM) and group_only(WECOM) and group_only("bossdm:0123456789ab")
    assert not group_only(CREATOR) and not is_wecom(CREATOR) and not is_person_chat(WECOM)
    for wxid, why in (("", "要填达人的 wxid"), ("200000001@chatroom", "这是群聊的 id，达人要登记私聊的 wxid"),
                      ("wangzong@openim", WXID_SHAPE_WHY), ("wxid_wecom01@openim", WXID_SHAPE_WHY),
                      ("123@openim", WXID_SHAPE_WHY), ("1" * 58 + "@openim", WXID_SHAPE_WHY),
                      ("16888500000005059@OPENIM", WXID_SHAPE_WHY), ("16888500000005059@qq.com", WXID_SHAPE_WHY),
                      ("16888500000005059", WXID_SHAPE_WHY), ("1688 8500000005059@openim", WXID_SHAPE_WHY)):
        with pytest.raises(PartyError) as e:
            check_wxid(wxid, set())
        assert str(e.value) == why, wxid
    with pytest.raises(PartyError) as e:
        check_wxid(WECOM, {WECOM})                                     # (the admin or a cc user: never a creator)
    assert "管理员或能用 cc 中转的人" in str(e.value)
    assert WXID_SHAPE_WHY == "wxid 只能是字母开头的字母、数字、下划线或短横线（形如 wxid_xxx）"
    assert bg.REFUSED_WHY == f"没登记成：{WXID_SHAPE_WHY}"           # (the reason a group was stuck with)


# ── her private side: never read, never sent to ───────────────────────────────

@pytest.fixture
def bot(clock, tmp_path):
    b = make(clock, tmp_path)
    yield b
    b.prm.stop()
    b.relay.stop()


@pytest.fixture
def clock():
    return Clock(time.mktime((2026, 11, 25, 14, 30, 0, 0, 0, -1)))


def test_registered_by_hand_her_private_side_is_never_read_and_takes_nothing(bot):
    asked = []
    bot.prm.on_registered = lambda wxid, **kw: asked.append(wxid) or True
    party = bot.prm.register(WECOM, "小美", "机构的企业微信")
    assert party["wxid"] == WECOM and party["catch_up"] is False and asked == []    # (no private chat to catch up on)
    assert bot.prm.store.party_by_wxid(WECOM)["active"] == 1
    assert not bot.prm.is_party_chat(WECOM) and WECOM not in bot.prm.private_wxids()
    assert bot.prm.is_party_chat(CREATOR) is False                    # (nobody else registered)
    # a line in a private chat of her id (were one ever read): nobody's here, the route ends it in silence
    assert bot.prm.handle(bot.msg("在吗", chat=WECOM)) is False and bot.relay.store.recent(WECOM) == []
    # a line of ours there (typed by hand): it takes nothing over
    bot.prm.on_own_message({**own(bot, "您好", chat=WECOM), "is_group": False})
    deal = bot.prm.store.deal_of(party["id"])
    assert deal["mode"] == "copilot" and not bot.prm.store.events(deal["id"], kinds=("operator_message",))
    # the console shows her as any creator
    [shown] = [p for p in bot.prm.snapshot()["parties"] if p["id"] == party["id"]]
    assert (shown["wxid"], shown["name"], shown["active"]) == (WECOM, "小美", True)


def test_with_no_group_what_the_bot_starts_goes_nowhere_and_says_so(clock, tmp_path):
    """Registered by hand and in no group the bot drafts in: a shipping notice, a 开场白, a 补发货盘, a 做手卡, a 专属佣金
    step, a 签收后问一句, a 选款链接's reach: nowhere (the deal says so), never her id as a private chat."""
    bot = make(clock, tmp_path, prm_handcards="on", prm_reach_last_spoke="on")
    try:
        party = bot.prm.register(WECOM, "小美", "机构的企业微信")
        deal_id = bot.prm.store.deal_of(party["id"])["id"]
        assert bot.prm._reaching(party, made=True) == (None, None, "") and bot.prm._private_known(party) is False
        assert bot.prm._reach(party) == (None, None)
        notice = ship(bot, deal_id)                                   # a shipping notice: nowhere
        assert notice["status"] == "failed" and UNREACHABLE_TEXT in notice["error"]
        assert any(n["key"] == UNREACHABLE for n in bot.prm.store.deal(deal_id)["notices"])
        for out in (bot.prm.ask_opening(deal_id), bot.prm.ask_huopan(deal_id), bot.prm.ask_handcards(deal_id)):
            assert out["ok"] is False and UNREACHABLE_TEXT in out["error"], out
        deal = bot.prm.store.deal(deal_id)
        assert UNREACHABLE_TEXT in bot.prm._step_blocked(deal, party, bot.clock.now)
        bot.prm._signed_delay_sec = 0
        assert bot.prm._hello_check({"signed_at": bot.clock.now - 60, "hand": 0}, deal, party,
                                    bot.clock.now) == ("", UNREACHABLE_TEXT)
        bot.prm.send_approved()
        assert bot.texts == [] and bot.relay.store.recent(WECOM) == []
    finally:
        bot.prm.stop()
        bot.relay.stop()


def test_a_packet_aimed_at_her_id_all_the_same_is_never_handed_to_wechat(bot):
    """The last guard (``_deliver``): whatever put her id as a packet's chat, it is not sent there."""
    party = bot.prm.register(WECOM, "小美", "机构的企业微信")
    deal = bot.prm.store.deal_of(party["id"])
    pid = bot.prm.store.add_packet(deal_id=deal["id"], party_id=party["id"], job_id=None, chat_id=WECOM, kind="faq",
                                   text="您好～", attachments=[], intent="", slots={}, stage_proposal="",
                                   needs_attention=False, reason="", now=bot.clock.now)
    assert bot.prm.store.move(pid, ("pending",), "sending")
    assert bot.prm._deliver(bot.prm.store.packet(pid)) == 0
    sent = bot.prm.store.packet(pid)
    assert (sent["status"], sent["error"]) == ("failed", GROUP_ONLY_TEXT) and bot.texts == []


# ── her group: taken over by the scan, drafted, sent, read back ───────────────

def test_the_scan_takes_over_a_boss_group_whose_one_candidate_is_wecom(bot):
    assert boss_makes(bot, members=(ME, BOSS_ID, WECOM)) == 1
    [party] = bot.prm.store.parties()
    assert (party["wxid"], party["name"]) == (WECOM, "小美")
    row = bot.prm.store.boss_group(GROUP)
    assert (row["state"], row["why"], row["party_id"]) == ("linked", "", party["id"])
    assert not bot.prm.is_party_chat(WECOM) and bot.prm.is_party_group(GROUP)
    no_opening(bot)
    assert bot.prm.handle(gmsg(bot, "老板好，你们家主要是什么产品呀", sender=WECOM))
    job = job_of(bot)
    assert job["chat_id"] == GROUP and json.loads(job["meta"])["channel"] == "group"
    assert whole_ids_in(job["text"], job["meta"]) == []
    bot.clock.now += SETTLE_SEC + 1
    assert bot.relay.next_job(0, ("prm",))["id"] == job["id"]
    bot.finish(job["id"], draft(message_kind="faq", reply_draft="您好～我们主要做帽子", slots={}, stage_proposal="",
                                reason="kb/合作政策.md"))
    packet = bot.prm.store.packet_for_job(job["id"])
    assert packet["chat_id"] == GROUP
    bot.prm.decide(packet["id"], "send")
    assert bot.prm.send_approved() == 1 and bot.texts == [(GROUP, "您好～我们主要做帽子")]
    bot.prm.on_own_message(own(bot, "您好～我们主要做帽子"))           # read back: the bot's own line
    sent = bot.prm.store.packet(packet["id"])
    deal = bot.prm.store.deal(packet["deal_id"])
    assert sent["outcome"] == "sent_confirmed" and deal["mode"] == "copilot"
    assert bot.prm._reaching(party, made=True)[0] == GROUP     # (what the bot starts: below, each one)


def test_she_left_her_group_nothing_goes_to_her_id(bot):
    boss_makes(bot, members=(ME, BOSS_ID, WECOM))
    party = bot.prm.store.party_by_wxid(WECOM)
    deal_id = bot.prm.store.deal_of(party["id"])["id"]
    no_opening(bot)
    bot.backend.groups[GROUP]["members"].remove(WECOM)
    bot.clock.now += bg.BOSS_SCAN_SEC + 1
    bot.prm.boss_groups.scan()
    notice = ship(bot, deal_id)
    assert notice["status"] == "failed" and UNREACHABLE_TEXT in notice["error"]
    bot.prm.handle(bot.msg("我加你好友了", chat=WECOM))                  # (a line of her id in private: never hers)
    assert ship(bot, deal_id, "SF1234567891")["status"] == "failed"
    bot.prm.send_approved()
    assert bot.texts == []


# ── every way a group gets a creator ──────────────────────────────────────────

from test_prm_boss_group_pick import boss_makes as pick_makes, drafted as pick_drafted, gmsg as pick_gmsg, hook  # noqa: E402
from test_prm_boss_group_pick import job_of as pick_job, scan as pick_scan, told  # noqa: E402

AGENCY = (ME, BOSS_ID, WECOM, AIDE, MATE)          # the boss, three of the agency (all 企业微信) and us


def agency(b, *, her="小美"):
    b.backend.names.update({WECOM: her, AIDE: "机构助理", MATE: "机构同事"})
    return b


def test_several_wecom_members_wait_on_the_card_and_shi_ta_picks_one(clock, tmp_path):
    b = agency(pick_setup(clock, tmp_path, pick=False))
    try:
        assert pick_makes(b, members=AGENCY) == 0
        [pending] = b.prm.snapshot()["boss_groups"]["pending"]
        assert [m["wxid"] for m in pending["members"]] == [WECOM, AIDE, MATE] and not pending.get("why")
        out = b.prm.boss_groups.pick(PG, WECOM)
        party = b.prm.store.party_by_wxid(WECOM)
        assert out == {"ok": True, "party_id": party["id"], "deal_id": b.prm.store.deal_of(party["id"])["id"]}
        assert party["name"] == "小美" and b.prm.is_party_group(PG) and not b.prm.is_party_chat(WECOM)
    finally:
        stop(b)


def test_jie_qun_on_the_card_then_shi_n_picks_a_wecom_member(clock, tmp_path):
    b = agency(pick_setup(clock, tmp_path, pick=False, prm_groups_wechat_pick="on"))
    try:
        assert b.prm.boss_groups.scan() == 0                          # (the baselines)
        b.clock.now += bg.BOSS_SCAN_SEC + 1
        assert b.prm.boss_groups.scan() == 0
        assert pick_makes(b, members=AGENCY) == 0
        lines = b.say(f"接群 {TITLE}").split("\n")
        assert lines[1:] == ["1. 小美", "2. 机构助理", "3. 机构同事"]
        assert b.say("是 2").startswith("接手了") and b.prm.store.party_by_wxid(AIDE)["name"] == "机构助理"
        assert bg.LINKED == b.prm.store.boss_group(PG)["state"] and whole_ids_in(*told(b)) == []
    finally:
        stop(b)


def test_jie_qun_by_hand_links_a_wecom_member_and_names_one_without_a_name_by_her_last_digits(clock, tmp_path):
    from test_group_link import setup as link_setup

    b = link_setup(clock, tmp_path)
    try:
        chat = "400000077@chatroom"
        b.backend.groups[chat] = {"name": "机构对接群", "members": [ME, WECOM, AIDE]}
        b.backend.names.update({WECOM: "", AIDE: "机构助理"})           # (WeChat gives her no name)
        b.backend.active[chat] = b.clock.now - 60
        b.backend.say(chat, WECOM, "老师好，想要个样品", b.clock.now - 30)
        asked = b.say("接群 机构对接群")
        assert "（没有名字）…5059" in asked and "机构助理" in asked and whole_ids_in(asked) == []
        n = next(line.split(".")[0] for line in asked.split("\n") if "…5059" in line)
        answer = b.say(f"是 {n}")
        party = b.prm.store.party_by_wxid(WECOM)
        assert answer.startswith("接手了") and party["name"] == f"{bg.MANUAL_FALLBACK} …5059"
        assert whole_ids_in(answer) == [] and not b.prm.is_party_chat(WECOM)
        job = b.relay.store.latest_open(chat, drafts_only=True, system=False)
        assert job is not None and job["chat_id"] == chat and "想要个样品" in job["text"]
        assert whole_ids_in(job["text"], job["meta"]) == []
    finally:
        stop(b)


def test_a_registered_wecom_creator_gets_her_group_linked_by_itself(clock, tmp_path):
    from test_prm_groups_auto_link import setup as auto_setup

    b = auto_setup(clock, tmp_path, register=False)
    try:
        b.backend.groups.clear()
        party = b.prm.register(WECOM, "小美", "机构的企业微信")
        chat = "400000078@chatroom"
        b.backend.groups[chat] = {"name": "小美机构群", "members": [ME, WECOM, AIDE]}
        b.backend.names.update({WECOM: "小美", AIDE: "机构助理"})
        b.backend.active[chat] = b.clock.now
        assert b.prm.boss_groups.auto_scan()["linked"] == 1
        row = b.prm.store.boss_group(chat)
        assert (row["state"], row["party_id"], row["manual"]) == ("linked", party["id"], bg.AUTO)
        assert b.prm._reaching(b.prm.store.party(party["id"]), made=True)[0] == chat
        assert whole_ids_in(*told(b)) == []
    finally:
        stop(b)


def test_with_nobody_registered_the_scan_hangs_the_deal_on_the_first_wecom_member_to_speak(clock, tmp_path):
    from test_prm_groups_auto_all import setup as all_setup

    b = all_setup(clock, tmp_path)
    try:
        chat = "400000079@chatroom"
        b.backend.groups[chat] = {"name": "抖音合作群", "members": [ME, WECOM, AIDE]}
        b.backend.names.update({WECOM: "机构主理人", AIDE: "机构助理"})
        b.backend.active[chat] = b.clock.now - 30 * 86400
        b.backend.say(chat, AIDE, "老师好，要个链接", b.clock.now - 3600)
        assert b.prm.boss_groups.auto_scan()["linked"] == 1
        party = b.prm.store.party(int(b.prm.store.boss_group(chat)["party_id"]))
        assert (party["wxid"], b.prm.store.boss_group(chat)["picked"]) == (AIDE, "first")
        assert whole_ids_in(*told(b)) == []
    finally:
        stop(b)


def test_the_boss_group_pick_hangs_the_deal_on_the_wecom_member_the_name_says(clock, tmp_path):
    b = agency(pick_setup(clock, tmp_path))
    try:
        assert pick_makes(b, members=AGENCY) == 1
        party = hook(b)
        assert (party["wxid"], b.prm.store.boss_group(PG)["picked"]) == (WECOM, "title")
        assert whole_ids_in(*told(b)) == []
        # her side (PRM_GROUP_HER_SIDE): the agency's other 企业微信 accounts are drafted as her side's
        b.relay.store.cancel_if_pending(pick_job(b)["id"], b.clock.now)          # (the 开场白 put away)
        assert b.prm.handle(pick_gmsg(b, "老师好，样品寄哪里", sender=AIDE))
        job = pick_job(b)
        meta = json.loads(job["meta"])
        assert bg.HER_SIDE_MARK in job["text"] and meta["group"].get("her_side") is True
        assert whole_ids_in(job["text"], job["meta"]) == []
        _, packet = pick_drafted(b)
        assert packet["chat_id"] == PG
    finally:
        stop(b)


def test_the_bosss_at_in_her_group_is_drafted(clock, tmp_path):
    b = make(clock, tmp_path, prm_boss_asks="on")
    try:
        assert boss_makes(b, members=(ME, BOSS_ID, WECOM)) == 1
        no_opening(b)
        b.clock.now += 60
        assert b.prm.handle(gmsg(b, "@商务号 给她寄样", sender=BOSS_ID, at_me=True))
        job = job_of(b)
        assert job["chat_id"] == GROUP and json.loads(job["meta"]).get("boss_ask")
        assert whole_ids_in(job["text"], job["meta"]) == []
    finally:
        b.prm.stop()
        b.relay.stop()


# ── a group stuck with the refusal of before: looked at again once ────────────

def old_rule(monkeypatch):
    """The bot as it was before 2026-11-25: check_wxid refused a 企业微信 id, and nothing looked at such a group again."""
    from src.prm import service

    monkeypatch.setattr(bg.BossGroups, "_relook_refused", lambda self, own, now: 0)

    def check(wxid, reserved):
        wxid = str(wxid or "").strip()
        if not service._WXID.match(wxid):
            raise PartyError(WXID_SHAPE_WHY)
        return wxid

    monkeypatch.setattr(service, "check_wxid", check)


def test_a_group_stuck_on_the_old_refusal_with_one_candidate_is_taken_over_at_the_next_scan(bot, monkeypatch):
    with monkeypatch.context() as m:
        old_rule(m)
        assert boss_makes(bot, members=(ME, BOSS_ID, WECOM)) == 0
    row = bot.prm.store.boss_group(GROUP)
    assert (row["state"], row["why"]) == ("pending", bg.REFUSED_WHY) and bot.prm.store.parties() == []
    tbg.restart(bot, backend=bot.backend)                             # (the update)
    bot.clock.now += 6 * 86400                                        # (six days later, nobody spoke)
    assert bot.prm.boss_groups.scan() == 1
    row = bot.prm.store.boss_group(GROUP)
    assert (row["state"], row["why"]) == ("linked", "") and bot.prm.store.party_by_wxid(WECOM)["id"] == row["party_id"]
    assert json.loads(bot.prm.store.meta_value(bg.RELOOKED)) == [GROUP]


def test_a_group_stuck_on_the_old_refusal_is_told_to_the_admin_as_one_that_starts_waiting(clock, tmp_path,
                                                                                          monkeypatch):
    b = agency(pick_setup(clock, tmp_path, pick=False, prm_groups_wechat_pick="on"))
    try:
        assert b.prm.boss_groups.scan() == 0
        b.clock.now += bg.BOSS_SCAN_SEC + 1
        assert b.prm.boss_groups.scan() == 0
        assert pick_makes(b, members=AGENCY, lines=((AIDE, "老师好"),)) == 0
        assert len(told(b)) == 1                                       # (it started waiting: told once)
        with monkeypatch.context() as m:
            old_rule(m)
            out = b.prm.boss_groups.pick(PG, WECOM)                    # (a click on the card, refused then)
        assert out["ok"] is False and out["error"] == bg.REFUSED_WHY
        assert b.prm.store.boss_group(PG)["why"] == bg.REFUSED_WHY
        tbg.restart(b, backend=b.backend)                              # (the update)
        pick_scan(b)                                                   # (looked at again: it waits for 「是她」, told)
        assert b.prm.store.boss_group(PG)["why"] == "" and b.prm.store.boss_group(PG)["state"] == bg.PENDING
        assert len(told(b)) == 2 and told(b)[1] == told(b)[0]
        assert told(b)[1].startswith(f"老板拉的群「{TITLE}」（5 人）在等你选谁是达人")
        assert whole_ids_in(*told(b)) == []
        pick_scan(b)
        assert len(told(b)) == 2                                       # (once)
        assert b.prm.boss_groups.pick(PG, WECOM)["ok"] is True
    finally:
        stop(b)


def test_with_the_pick_on_a_group_stuck_on_the_old_refusal_is_picked_at_the_next_scan(clock, tmp_path, monkeypatch):
    b = agency(pick_setup(clock, tmp_path))
    try:
        with monkeypatch.context() as m:
            old_rule(m)
            assert pick_makes(b, members=AGENCY) == 0
        assert b.prm.store.boss_group(PG)["why"] == bg.REFUSED_WHY and told(b) == []
        tbg.restart(b, backend=b.backend)
        b.clock.now += 6 * 86400
        assert b.prm.boss_groups.scan() == 1
        assert (hook(b)["wxid"], b.prm.store.boss_group(PG)["picked"]) == (WECOM, "title")
        assert len(told(b)) == 1 and told(b)[0].startswith(f"已自动接手老板拉的群「{TITLE}」") and whole_ids_in(*told(b)) == []
    finally:
        stop(b)


def test_another_groups_reason_and_a_group_relooked_once_are_left_as_they_are(bot, monkeypatch):
    with monkeypatch.context() as m:
        old_rule(m)
        assert boss_makes(bot, members=(ME, BOSS_ID, WECOM)) == 0
    bot.prm.store.update_boss_group(GROUP, bot.clock.now, why=bg.STOPPED_WHY)
    bot.clock.now += bg.BOSS_SCAN_SEC + 1
    assert bot.prm.boss_groups.scan() == 0 and bot.prm.store.boss_group(GROUP)["why"] == bg.STOPPED_WHY
    bot.prm.store.update_boss_group(GROUP, bot.clock.now, why=bg.REFUSED_WHY)
    bot.prm.store.set_meta_value(bg.RELOOKED, json.dumps([GROUP]))
    bot.clock.now += bg.BOSS_SCAN_SEC + 1
    assert bot.prm.boss_groups.scan() == 0 and bot.prm.store.boss_group(GROUP)["why"] == bg.REFUSED_WHY


def test_a_row_written_straight_into_the_database_in_that_state_is_taken_over(bot):
    """The production row as it was: pending six days with exactly that reason, no party; the boss group's members as
    the backend gives them now.  The first scan after the update takes it over, nobody having spoken."""
    assert bot.prm.boss_groups.scan() == 0                            # (the baseline, before the group)
    t = bot.clock.now
    bot.backend.groups[GROUP] = {"name": GROUP_NAME, "members": [ME, BOSS_ID, WECOM], "joined_at": t,
                                 "history_complete": True, "created_at": t}
    assert bot.prm.store.add_boss_group(GROUP, name=GROUP_NAME, found_at=t + 1, state=bg.PENDING,
                                        members=[{"wxid": BOSS_ID, "name": tbg.BOSS}, {"wxid": WECOM, "name": "小美"}],
                                        boss=[{"wxid": BOSS_ID, "name": tbg.BOSS}], why=bg.REFUSED_WHY, made_at=t,
                                        joined_at=t, now=t + 1)
    bot.clock.now += 6 * 86400
    assert bot.prm.boss_groups.scan() == 1
    party = bot.prm.store.party_by_wxid(WECOM)
    assert party["note"] == f"老板介绍（老板拉的群：{GROUP_NAME}）"
    assert bot.prm.store.boss_group(GROUP)["state"] == bg.LINKED and bot.backend.watched.get(GROUP)


# ── her id never leaves this PC whole ─────────────────────────────────────────

def test_the_masks_cover_a_wecom_id():
    assert log_pii.mask_pii(f"读不了 {WECOM} 的私聊") == "读不了 …5059@openim 的私聊"
    assert log_pii.mask_pii("没有企业微信的 id：wxid_creator01、13800000000") == "没有企业微信的 id：wxid_creator01、138****0000"
    assert bg.her_name("", WECOM) == "老板介绍 …5059" and bg.her_name("", CREATOR) == "老板介绍 wxid_cre"
    assert bg.her_name("小美", WECOM) == "小美" and bg.her_name("", WECOM, bg.MANUAL_FALLBACK) == "群里的达人 …5059"
    assert gl._nameless(WECOM) == "（没有名字）…5059" and gl._nameless(CREATOR) == "（没有名字）…or01"
    from src.wechat.wcdb_backend import _log_id

    assert _log_id(WECOM) == "…5059@openim" and _log_id(CREATOR) == CREATOR and _log_id(GROUP) == GROUP[:20]


def test_nothing_that_leaves_this_pc_names_her_id_whole(clock, tmp_path, caplog):
    """A whole run with her and her side 企业微信 members, none of them named: the admin's lines, the Mac's jobs and the
    log never carry one of their ids whole."""
    caplog.set_level(logging.DEBUG)
    b = pick_setup(clock, tmp_path, prm_groups_wechat_pick="on", prm_boss_asks="on")
    try:
        b.backend.names.update({WECOM: "", AIDE: "", MATE: ""})
        assert pick_makes(b, members=AGENCY, lines=((AIDE, "老师好，要个链接"),)) in (0, 1)
        b.say(f"接群 {TITLE}")
        party = hook(b)
        if party is None:
            assert b.say("是 1").startswith("接手了")
            party = b.prm.store.party_by_wxid(WECOM)
        assert party is not None
        b.prm.handle(pick_gmsg(b, "样品寄哪里", sender=MATE))
        b.prm.handle(pick_gmsg(b, "@商务号 安排一下", sender=BOSS_ID))
        deal_id = b.prm.store.deal_of(party["id"])["id"]
        ship(b, deal_id)
        out = [text for _, text in b.texts] + [text for _, text in b.relay_sent]
        assert whole_ids_in(*out, jobs_text(b, PG), *(r.getMessage() for r in caplog.records)) == []
    finally:
        stop(b)


# ── the 达人名单 and the console list her as any creator ──────────────────────

from test_influencer_prm_bridge import A as LISTED, wired  # noqa: E402,F401  (the fixture)


def test_the_creator_list_registers_her_and_windows_is_never_asked_to_read_her_private_chat(wired, tmp_path):
    from src.bot import Bot
    from src.edge.client import EdgeClient
    from src.influencer.store import SOURCE_CONSOLE, InfluencerStore
    from src.wechat.edge_backend import EdgeBackend

    contacts, prm, backend = wired
    contacts.save_contact(WECOM, source=SOURCE_CONSOLE, display_name="小美机构", note="企业微信")
    assert backend.parties() == [LISTED]                              # (synced; the list Windows reads: never her id)
    party = prm.store.party_by_wxid(WECOM)
    assert (party["name"], party["note"], party["active"]) == ("小美机构", "企业微信", 1)
    assert contacts.get_contact(WECOM)["enabled"]
    [shown] = [p for p in prm.snapshot()["parties"] if p["wxid"] == WECOM]
    assert shown["name"] == "小美机构"
    # the Mac's list without the PRM (Bot._wire_edge_backend): the same
    other = InfluencerStore(str(tmp_path / "other.db"))
    other.save_contact(WECOM, source=SOURCE_CONSOLE, display_name="小美机构")
    other.save_contact(CREATOR, source=SOURCE_CONSOLE, display_name="小美")
    edge = EdgeBackend(client=EdgeClient("http://127.0.0.1:9", "x" * 32), state_path=str(tmp_path / "e.json"))
    Bot._wire_edge_backend(edge, other)
    assert edge.parties() == [CREATOR]


def test_the_console_registers_her_running_or_stopped(bot, tmp_path, monkeypatch):
    from src.web import server

    monkeypatch.setattr(server, "_prm", bot.prm)
    assert server._prm_parties({"action": "add", "wxid": WECOM, "name": "小美"})["ok"] is True
    assert server._prm_parties({"action": "add", "wxid": "wangzong@openim", "name": "王总"}) == {
        "ok": False, "error": WXID_SHAPE_WHY}
    monkeypatch.setattr(server, "_prm", None)                         # (the bot stopped: straight into prm.db)
    monkeypatch.setenv("PRM_DB", str(tmp_path / "stopped.db"))
    monkeypatch.setenv("ADMIN_WXID", ADMIN)
    out = server._prm_parties({"action": "add", "wxid": AIDE, "name": "机构助理"})
    assert out["ok"] is True and out["party"]["name"] == "机构助理"
    assert server._prm_parties({"action": "add", "wxid": "123@openim", "name": "谁"}) == {
        "ok": False, "error": WXID_SHAPE_WHY}


def test_everything_the_bot_starts_for_her_goes_into_her_group(clock, tmp_path):
    """A shipping notice, a 开场白 asked for in the console, a 补发货盘, a 做手卡, a 专属佣金 step, a 签收后问一句: into the
    group (she has no private chat), with the group's meta; never her id."""
    b = make(clock, tmp_path, prm_handcards="on")
    try:
        assert boss_makes(b, members=(ME, BOSS_ID, WECOM)) == 1
        no_opening(b)
        party = b.prm.store.party_by_wxid(WECOM)
        deal = b.prm.store.deal_of(party["id"])
        jobs = []
        for ask in (lambda: b.prm.ask_opening(deal["id"]), lambda: b.prm.ask_huopan(deal["id"]),
                    lambda: b.prm.ask_handcards(deal["id"], [])):
            out = ask()                                               # (one at a time: one open job a chat)
            assert out["ok"] is True, out
            job = b.relay.store.get(out["job"])
            assert job["chat_id"] == GROUP and json.loads(job["meta"])["channel"] == "group"
            jobs.append(job)
            assert b.relay.store.cancel_if_pending(job["id"], b.clock.now)
        row = {"order_no": "JST000000001", "signed_at": b.clock.now - 60, "hand": 0}
        b.prm._signed_delay_sec = 0
        assert b.prm._hello_check(row, b.prm.store.deal(deal["id"]), party, b.clock.now) == ("", "")
        job = b.relay.store.get(b.prm._ask_signed_hello(row, b.prm.store.deal(deal["id"]), party, b.clock.now))
        assert job["chat_id"] == GROUP and json.loads(job["meta"])["signed"]["order"] == "JST000000001"
        jobs.append(job)
        assert b.relay.store.cancel_if_pending(job["id"], b.clock.now)
        job = b.relay.store.get(b.prm._dispatch_step(b.prm.store.deal(deal["id"]), party, "签收了：开专属佣金", None,
                                                     True, b.clock.now))
        assert job["chat_id"] == GROUP
        jobs.append(job)
        notice = ship(b, deal["id"])
        assert notice["chat_id"] == GROUP and notice["meta"]["channel"] == "group"
        b.prm.decide(notice["id"], "send")
        assert b.prm.send_approved() == 1 and [chat for chat, _ in b.texts] == [GROUP]
        assert b.relay.store.recent(WECOM) == []
        assert whole_ids_in(*(f"{j['text']}{j['meta']}" for j in jobs)) == []
    finally:
        b.prm.stop()
        b.relay.stop()


# ── the real WCDB backend: her group's lines, our reply, its read-back ────────

from test_boss_groups_e2e import BOSS as E2E_BOSS, GROUP as E2E_GROUP, GROUP_NAME as E2E_NAME, ME_SENDER  # noqa: E402
from test_boss_groups_e2e import approve, boss_makes as e2e_makes, mac_writes, opening_asked, world  # noqa: E402,F401


def test_on_the_real_backend_her_group_is_taken_over_drafted_sent_and_read_back(world, caplog):
    """The boss makes a group with her 企业微信 account: the scan takes her over, her line there is drafted, the reply
    goes into the group by its name and is read back as ours.  She also has a private chat with this account in WeChat's
    database: it is never read, nothing of it reaches the route, nothing is sent there."""
    caplog.set_level(logging.DEBUG)
    world.db.names[WECOM] = "小美"
    run = world.run()
    assert run.prm.boss_groups.scan() == 0                            # (the baseline)
    e2e_makes(world, members=(E2E_BOSS, WECOM, ME_SENDER))
    world.db.say(WECOM, WECOM, "我是企业微信的小美", world.clock.now - 20)  # (her private chat exists)
    run.poll()
    assert run.scan() == 1
    party = world.prm_store.party_by_wxid(WECOM)
    assert party is not None and party["name"] == "小美"
    run.poll()
    opening_asked(world, run)
    [opening] = world.jobs()
    assert opening["chat_id"] == E2E_GROUP
    world.clock.now += 5
    world.db.line(E2E_GROUP, WECOM, "老板好～你们家主要是什么产品呀", world.clock.now)
    world.db.say(WECOM, WECOM, "私聊里再问一句", world.clock.now)
    run.poll()
    assert run.lines()[-1] == (WECOM, "老板好～你们家主要是什么产品呀")
    assert [m for m in run.routed if m["chat_id"] == WECOM] == []      # (her private chat: never read)
    job = world.open_job()
    assert job["chat_id"] == E2E_GROUP and world.open_job(WECOM) is None
    reply = "您好～我们主要做帽子，之后由我跟您对接哈"
    taken, packet = mac_writes(run, reply)
    assert taken["id"] == job["id"] and packet["chat_id"] == E2E_GROUP
    assert approve(packet["id"]) == {"ok": True, "status": "approved"}
    run.tick()
    assert world.window.typed == [(E2E_NAME, reply)]
    run.poll()
    sent = world.prm_store.packet(packet["id"])
    assert (sent["status"], sent["outcome"]) == ("sent", "sent_confirmed")
    assert world.prm_store.deal(packet["deal_id"])["mode"] == "copilot"
    assert whole_ids_in(*(r.getMessage() for r in caplog.records), *(f"{j['text']}{j['meta']}" for j in world.jobs())) \
        == []


def test_a_stuck_group_nobody_may_be_her_in_now_waits_again_from_now(bot, monkeypatch):
    """Looked at again, nobody besides us and the boss is there now (she left): it waits for her, as a group found
    now does (its BOSS_WAIT_DAYS from now: not dropped at once for the six days it was stuck)."""
    with monkeypatch.context() as m:
        old_rule(m)
        assert boss_makes(bot, members=(ME, BOSS_ID, WECOM)) == 0
    bot.backend.groups[GROUP]["members"].remove(WECOM)
    tbg.restart(bot, backend=bot.backend)
    bot.clock.now += 6 * 86400
    assert bot.prm.boss_groups.scan() == 0
    row = bot.prm.store.boss_group(GROUP)
    assert (row["state"], row["why"], row["found_at"]) == (bg.WAITING, "", bot.clock.now)
    bot.clock.now += bg.BOSS_SCAN_SEC + 1
    bot.backend.groups[GROUP]["members"].append(WECOM)                # she is back
    assert bot.prm.boss_groups.scan() == 1 and bot.prm.store.boss_group(GROUP)["state"] == bg.LINKED
