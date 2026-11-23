"""老板在群里 @ 我们交代的事 (PRM_BOSS_ASKS, 2026-11-23; PrmService._group_message / _asks_us / _submit, the worker's
boss_ask_line in tests/test_boss_asks_worker.py).

The real case (names invented): a boss made a group with a creator's agent and our account, forwarded his chat with
the agent there (she bought the hat herself, wants an exclusive link; her 抖音 UID; 25%, 9 折) and wrote
「@<our account> 做下专属链接」.  The boss's lines were only background, and the chain 「开专属佣金 → 建专属链接」 starts
only from a sample order's 签收.  With the switch on, in a group the bot drafts in a boss's text line that @-mentions
this account is a draft job as a line of her side's is (its words after 〔老板交代〕, ``meta.boss_ask``), never her
speaking; its draft waits for a person unless 自动模式 lifts the holds (PRM_AUTO_MODE_GROUPS), and then the bot may say
「好的稍等」 there at once.  The job may open her 专属佣金 itself; once it is verified the system asks for that product's
link in the same group, bound to that UID.  With the switch off everything is as before.

The backend is test_prm_boss_groups' fake (a 老板拉的群 the scan took over: she, the boss, us) or test_group_link's
(a group linked by hand); the relay and the PRM service are real; the platform answers are test_prm_platform_flow's.
Every name, id and number is made up: she is 小美, the boss 老板测试, our account 商务号.
"""

import json
import time

import pytest

from platform_fakes import DY_LINK, DY_UID
from test_prm import ADMIN, CREATOR, Clock, draft
from test_prm_boss_groups import (BOSS, BOSS_ID, GROUP, HELPER, MEMBER, ME, OTHER, boss_makes, gmsg, job_of, make,
                                  no_opening, own, restart)
from test_prm_platform_flow import CHANNEL, DESIGNATED, approve, block, mac_runs, record

from src.prm.service import (BOSS_ASK_ACK_GAP_SEC, BOSS_ASK_HELD, BOSS_ASK_MARK, HAND_GROUP_HELD, LINK_SLOT, SETTLE_SEC,
                             mentions_us)

ASK = "@商务号 做下专属链接"
MARK = BOSS_ASK_MARK
ACK = "好的稍等"
RECORD = "[聊天记录] 老板测试：她自己买的帽子，要专属链接；她：UID 5100000000000002"


@pytest.fixture
def clock():
    return Clock(time.mktime((2026, 11, 23, 14, 30, 0, 0, 0, -1)))


def stamp(at):
    return time.strftime("%m-%d %H:%M", time.localtime(at))


def setup(clock, tmp_path, *, asks=True, auto=False, friends=(), **prm):
    """A 老板拉的群 the scan took over (she, the boss, us), its 开场白 put away; PRM_BOSS_ASKS (``asks``) and, with
    ``auto``, PRM_AUTO_MODE_GROUPS and the console's 自动模式 on."""
    from test_prm_boss_groups import Backend

    if asks:
        prm["prm_boss_asks"] = "on"
    if auto:
        prm["prm_auto_mode_groups"] = "on"
    b = make(clock, tmp_path, backend=Backend(friends=friends), **prm)
    assert boss_makes(b) == 1
    no_opening(b)
    if auto:
        assert b.prm.set_auto_mode(True)["ok"]
    b.clock.now += 60
    return b


def stop(b):
    b.prm.stop()
    b.relay.stop()


def ask(b, text=ASK, **extra):
    """The boss's line in the group, an @ of this account as the WCDB backend marks it (``at_me``)."""
    return b.prm.handle(gmsg(b, text, sender=BOSS_ID, at_me=True, **extra))


def answer(b, chat=GROUP, **d):
    """The Mac takes the newest job of ``chat`` and drafts it (a plain faq reply unless ``d`` says otherwise)."""
    job = job_of(b, chat)
    b.clock.now += SETTLE_SEC + 1
    assert b.relay.next_job(0, ("prm",))["id"] == job["id"]
    b.finish(job["id"], draft(**{"message_kind": "faq", "reply_draft": "好的老师～这就安排", "slots": {},
                                 "stage_proposal": "", "reason": "kb/合作政策.md", **d}))
    return job, b.prm.store.packet_for_job(job["id"])


def meta_of(job):
    return json.loads(job["meta"]) if isinstance(job["meta"], str) else job["meta"]


def deal(b):
    return b.prm.store.deal_of(b.prm.store.party_by_wxid(CREATOR)["id"])


# ── the switch off: exactly as before ─────────────────────────────────────────

def test_switched_off_the_bosss_at_is_context_only(clock, tmp_path):
    b = setup(clock, tmp_path, asks=False)
    try:
        assert ask(b) is True
        assert job_of(b) is None and b.texts == []
        assert [x["text"] for x in b.prm.store.boss_group(GROUP)["lines"]] == [ASK]
        b.clock.now += 30
        b.prm.handle(gmsg(b, "在吗"))
        meta = meta_of(job_of(b))
        assert "boss_ask" not in meta and MARK not in job_of(b)["text"]
        assert [(x["who"], x["text"]) for x in meta["group"]["lines"]] == [("老板", ASK)]
        b.prm.send_boss_ask_acks()
        assert b.texts == []
    finally:
        stop(b)


# ── the switch on: the ask is a draft job ─────────────────────────────────────

def test_the_bosss_at_is_a_draft_job_of_the_group_marked_and_never_her_speaking(clock, tmp_path):
    b = setup(clock, tmp_path)
    try:
        before = deal(b)
        b.prm.handle(gmsg(b, RECORD, sender=BOSS_ID, msg_type=49, msg_subtype=19))     # the premise, forwarded
        assert job_of(b) is None
        at = b.clock.now
        assert ask(b) is True
        job = job_of(b)
        meta = meta_of(job)
        assert job["chat_id"] == GROUP and job["text"] == f"[{stamp(at)}] {MARK}{ASK}"
        assert meta["boss_ask"] == {"at": at} and meta["channel"] == "group" and "night" not in meta
        # the line is context as before too (her later drafts hear it); the boss's name never goes to the Mac
        assert [x["who"] for x in meta["group"]["lines"]] == ["老板", "老板"]
        assert BOSS not in json.dumps([job["text"], meta], ensure_ascii=False)
        # never her speaking: her times (PRM_REACH_LAST_SPOKE's "last spoke", 稍等 rounds, unanswered) as they were
        after = deal(b)
        assert after["last_by_chat"] == before["last_by_chat"] and after["last_message_at"] == before["last_message_at"]
        assert b.texts == []
    finally:
        stop(b)


@pytest.mark.parametrize("what", ["no_at", "record", "picture", "voice", "file", "member", "admin_named_like_him",
                                  "cc_user", "too_old", "other_group", "system"])
def test_what_is_no_ask(clock, tmp_path, what):
    """Not an ask: the boss's line without an @ of us, a forwarded 聊天记录, a picture, a voice message, a file;
    anybody else's @ (another member, the admin or a cc user even when named like the boss); a line older than the
    catch-up window; a group the bot does not draft in; WeChat's own line.  Each is as before (context or nothing)."""
    b = setup(clock, tmp_path, prm_catchup_hours=1)
    try:
        b.backend.groups[GROUP]["members"] += [MEMBER, ADMIN, HELPER]
        msg = {"no_at": dict(sender=BOSS_ID, at_me=False),
               "record": dict(sender=BOSS_ID, at_me=True, msg_type=49, msg_subtype=19),
               "picture": dict(sender=BOSS_ID, at_me=True, msg_type=3),
               "voice": dict(sender=BOSS_ID, at_me=True, msg_type=34),
               "file": dict(sender=BOSS_ID, at_me=True, msg_type=49, file_name="报价.xlsx"),
               "member": dict(sender=MEMBER, at_me=True),
               "admin_named_like_him": dict(sender=ADMIN, sender_name=BOSS, at_me=True),
               "cc_user": dict(sender=HELPER, sender_name=BOSS, at_me=True),
               "too_old": dict(sender=BOSS_ID, at_me=True, ts=b.clock.now - 2 * 3600),
               "other_group": dict(sender=BOSS_ID, at_me=True, chat=OTHER),
               "system": dict(sender="", at_me=True, msg_type=10000, content="\"老板测试\" 撤回了一条消息")}[what]
        content = msg.pop("content", ASK)
        handled = b.prm.handle(gmsg(b, content, **msg))
        assert handled is (what != "other_group")
        assert job_of(b) is None and job_of(b, OTHER) is None and b.texts == []
    finally:
        stop(b)


def test_a_quote_reply_that_ats_us_is_an_ask(clock, tmp_path):
    b = setup(clock, tmp_path)
    try:
        assert ask(b, "@商务号 这个也做一下", msg_type=49, msg_subtype=57, quoted_content="上面那款帽子") is True
        assert meta_of(job_of(b))["boss_ask"] and job_of(b)["text"].endswith(f"{MARK}@商务号 这个也做一下")
    finally:
        stop(b)


def test_mentions_us_reads_the_backends_mark_and_without_it_an_at_in_the_words():
    assert mentions_us({"at_me": True}) and not mentions_us({"at_me": False, "is_at_mentioned": True, "content": "@x"})
    # a backend without ``at_me``: its is_at_mentioned with an 「@」 (a quote of our line alone is no ask)
    assert mentions_us({"is_at_mentioned": True, "content": "@商务助手 做一下"})
    assert not mentions_us({"is_at_mentioned": True, "is_reply_to_bot": True, "content": "你刚才说的不对"})
    assert not mentions_us({"content": "@商务号 做一下"})


def test_a_hand_linked_group_with_a_boss_drafts_his_ask_and_holds_it(clock, tmp_path):
    """接手任何合作群 with a boss in it (PRM_LINKED_GROUPS_AUTO off): his ask is drafted; its draft waits for a person as
    every draft of such a group does (its own hold first), never by 自动模式, and no ack is said there."""
    from test_group_link import GROUP as LINKED, gmsg as link_gmsg, linked, setup as link_setup

    b = link_setup(clock, tmp_path, prm_boss_asks="on", prm_auto_mode_groups="on")
    try:
        b.backend.groups[LINKED]["members"].append(BOSS_ID)
        linked(b, member=1)
        assert b.prm.set_auto_mode(True)["ok"]
        b.clock.now += 30
        assert b.prm.handle(link_gmsg(b, ASK, sender=BOSS_ID, at_me=True)) is True
        job = job_of(b, LINKED)
        assert meta_of(job)["boss_ask"] and job["text"].endswith(MARK + ASK)
        assert b.prm.send_boss_ask_acks() == 0 and b.texts == []
        _, packet = answer(b, LINKED)
        assert packet["status"] == "pending" and packet["meta"]["night_held"] == HAND_GROUP_HELD
        assert b.prm.send_approved() == 0 and b.texts == []
    finally:
        stop(b)


# ── job mechanics: joins, supersedes, a person has the chat ───────────────────

def test_her_line_and_the_bosss_ask_are_one_job_either_way_round(clock, tmp_path):
    b = setup(clock, tmp_path)
    try:
        b.prm.handle(gmsg(b, "样品收到啦"))
        b.clock.now += 5
        ask(b)
        job = job_of(b)
        assert job["text"].split("\n")[1].endswith(MARK + ASK)
        assert meta_of(job)["boss_ask"] == {"at": b.clock.now}           # (her job is told it now)
        b.clock.now += 5
        b.prm.handle(gmsg(b, "UID 发您了"))                               # (her line joins the ask's job: it stays one)
        job = job_of(b)
        assert len(job["text"].split("\n")) == 3 and meta_of(job)["boss_ask"] == {"at": b.clock.now - 5}
    finally:
        stop(b)


def test_the_ask_puts_her_waiting_group_draft_out_of_date_and_carries_her_lines(clock, tmp_path):
    b = setup(clock, tmp_path)
    try:
        b.prm.handle(gmsg(b, "链接什么时候有呀"))
        _, packet = answer(b, reply_draft="今天就弄哈")
        b.clock.now += 60
        ask(b)
        assert b.prm.store.packet(packet["id"])["status"] == "superseded"
        job = job_of(b)
        assert [line.split("] ", 1)[1] for line in job["text"].split("\n")] == ["链接什么时候有呀", MARK + ASK]
        assert [(x["text"], x["what"]) for x in meta_of(job)["sent"]] == [("今天就弄哈", "failed")]
    finally:
        stop(b)


def test_the_ask_joins_the_queued_opening_which_stops_being_an_opening(clock, tmp_path):
    from test_prm_boss_groups import Backend

    b = make(clock, tmp_path, backend=Backend(), prm_boss_asks="on")
    try:
        assert boss_makes(b) == 1
        opening = job_of(b)
        assert meta_of(opening)["opening"]
        b.clock.now += 10
        ask(b)
        assert b.relay.store.get(opening["id"])["status"] == "cancelled"
        job = job_of(b)
        assert job["id"] != opening["id"] and "opening" not in meta_of(job) and meta_of(job)["boss_ask"]
        _, packet = answer(b)
        assert "opening" not in packet["meta"] and "auto_at" not in packet["meta"]
    finally:
        stop(b)


def test_the_ask_supersedes_a_waiting_opening_draft(clock, tmp_path):
    from test_prm_boss_groups import Backend

    b = make(clock, tmp_path, backend=Backend(), prm_boss_asks="on")
    try:
        assert boss_makes(b) == 1
        _, opening = answer(b, reply_draft="老师您好～我是品牌这边的运营")
        assert opening["meta"]["opening"] and opening["status"] == "pending"
        b.clock.now += 60
        ask(b)
        assert b.prm.store.packet(opening["id"])["status"] == "superseded"
        assert [x["what"] for x in meta_of(job_of(b))["sent"]] == ["failed"]
    finally:
        stop(b)


def test_while_a_person_has_her_deal_the_ask_is_only_recorded(clock, tmp_path):
    b = setup(clock, tmp_path)
    try:
        b.prm.on_own_message(own(b, "老师我来看一下"))                    # an operator by hand: taken over
        before = deal(b)
        assert before["mode"] == "human"
        b.clock.now += 10
        ask(b)
        assert job_of(b) is None
        [ev] = [e for e in b.prm.store.events(before["id"], limit=20) if e["kind"] == "creator_message"]
        assert ev["detail"]["text"].endswith(MARK + ASK)
        assert deal(b)["last_by_chat"] == before["last_by_chat"]          # (never her speaking)
    finally:
        stop(b)


def test_an_ask_that_comes_while_her_job_is_written_holds_the_draft_that_answers_it(clock, tmp_path):
    """Her job is being written when the boss asks: the ask is a follow-up of it (no meta for it then, no ack: its
    draft comes now); the draft that answers it (here: the relay's job of the follow-up the Mac did not see) waits for
    a person by the mark in its lines alone."""
    b = setup(clock, tmp_path)
    try:
        b.prm.handle(gmsg(b, "样品收到啦"))
        job = job_of(b)
        b.clock.now += SETTLE_SEC + 1
        assert b.relay.next_job(0, ("prm",))["id"] == job["id"]          # the Mac writes it now
        b.clock.now += 2
        ask(b)                                                           # a follow-up of that job
        assert job_of(b)["id"] == job["id"] and b.prm.send_boss_ask_acks() == 0
        b.finish(job["id"], draft(message_kind="faq", reply_draft="好的老师～", slots={}, stage_proposal=""))
        again = job_of(b)
        assert again["id"] != job["id"] and MARK + ASK in again["text"]
        _, packet = answer(b)
        assert packet["status"] == "pending" and packet["meta"]["hold"] == BOSS_ASK_HELD
    finally:
        stop(b)


# ── when its draft may go without a person ────────────────────────────────────

def test_by_day_its_draft_waits_for_a_person_whatever_the_gate(clock, tmp_path):
    b = setup(clock, tmp_path)
    try:
        b.prm.store.set_gate("faq", "auto", b.clock.now)
        ask(b)
        _, packet = answer(b)
        assert (packet["status"], packet["route"]) == ("pending", "review")
        assert packet["meta"]["hold"] == BOSS_ASK_HELD and packet["meta"]["boss_ask"] is True
        assert next(p for p in b.prm.snapshot()["pending"] if p["id"] == packet["id"])["hold"] == BOSS_ASK_HELD
        assert b.prm.send_approved() == 0 and b.texts == []
        # her own line there by the gate, as ever
        b.prm.decide(packet["id"], "drop")
        b.clock.now += 60
        b.prm.handle(gmsg(b, "在吗"))
        _, mine = answer(b, reply_draft="在的老师～")
        assert mine["status"] == "approved" and "hold" not in mine["meta"]
    finally:
        stop(b)


def test_in_auto_mode_without_prm_auto_mode_groups_it_waits(clock, tmp_path):
    b = setup(clock, tmp_path)
    try:
        assert b.prm.set_auto_mode(True)["ok"]
        ask(b)
        job, packet = answer(b)
        assert "night" not in meta_of(job)
        assert packet["meta"]["hold"] == packet["meta"]["night_held"] == BOSS_ASK_HELD
        assert b.prm.send_boss_ask_acks() == 0 and b.prm.send_approved() == 0 and b.texts == []
    finally:
        stop(b)


def test_with_auto_mode_lifting_the_holds_its_draft_goes_as_her_lines_would(clock, tmp_path):
    b = setup(clock, tmp_path, auto=True)
    try:
        ask(b)
        assert b.prm.send_boss_ask_acks() == 1
        job, packet = answer(b)
        assert meta_of(job)["night"]["auto"] is True
        assert (packet["status"], packet["route"]) == ("approved", "night") and "hold" not in packet["meta"]
        assert b.prm.send_approved() == 1 and b.texts == [(GROUP, ACK), (GROUP, "好的老师～这就安排")]
    finally:
        stop(b)


@pytest.mark.parametrize("words, waits", [("好的老师～坑位费这边可以再谈", "说到了「坑位」"), (None, "")],
                         ids=["red-line-word", "platform-action"])
def test_with_auto_mode_a_red_line_word_or_a_platform_action_still_waits(clock, tmp_path, words, waits):
    b = setup(clock, tmp_path, auto=True)
    try:
        ask(b)
        if words:
            _, packet = answer(b, reply_draft=words)
            assert packet["meta"]["night_held"] == waits
        else:
            _, packet = answer(b, reply_draft="", message_kind="money", platform=block(DESIGNATED))
            assert packet["tool"] == "dy.designated_commission"
        assert (packet["status"], packet["route"]) == ("pending", "review")
        assert b.prm.send_approved() == 0 and b.texts == []
    finally:
        stop(b)


# ── the ack: 「好的稍等」 ─────────────────────────────────────────────────────

def test_the_ack_is_said_once_reads_back_as_ours_and_the_job_knows(clock, tmp_path):
    b = setup(clock, tmp_path, auto=True)
    try:
        ask(b)
        b.clock.now += 1
        ask(b, "@商务号 UID 在上面")                                  # (joins the same job: no second ack)
        assert b.prm.send_boss_ask_acks() == 1 and b.texts == [(GROUP, ACK)]
        assert b.prm.send_boss_ask_acks() == 0
        sent = meta_of(job_of(b))["sent"]
        assert [(x["kind"], x["what"], x["text"], x["where"]) for x in sent] == [("holding", "sent", ACK, "group")]
        d = deal(b)
        [ev] = [e for e in b.prm.store.events(d["id"], limit=20) if e["kind"] == "holding_reply"]
        assert ev["detail"]["chat"] == GROUP and ev["detail"]["boss_ask"] is True
        # read back: the bot's own line (no takeover, nothing recorded as an operator's)
        b.prm.on_own_message(own(b, ACK))
        assert deal(b)["mode"] == "copilot"
        assert not [e for e in b.prm.store.events(d["id"], limit=20) if e["kind"] in ("operator_message", "takeover")]
        # the next job of hers hears it too (where: the group)
        answer(b)
        b.clock.now += 60
        b.prm.handle(gmsg(b, "好的"))
        assert ("holding", ACK, "group") in [(x["kind"], x["text"], x.get("where")) for x in meta_of(job_of(b))["sent"]]
    finally:
        stop(b)


def test_after_a_restart_the_ack_read_back_is_still_ours(clock, tmp_path):
    b = setup(clock, tmp_path, auto=True)
    try:
        ask(b)
        said_at = b.clock.now
        assert b.prm.send_boss_ask_acks() == 1
        b.clock.now += 5
        restart(b, b.backend)
        b.prm.on_own_message(own(b, ACK, ts=said_at))
        assert deal(b)["mode"] == "copilot"
    finally:
        stop(b)


def test_at_most_one_ack_every_ten_minutes_a_group(clock, tmp_path):
    b = setup(clock, tmp_path, auto=True)
    try:
        ask(b)
        assert b.prm.send_boss_ask_acks() == 1
        _, packet = answer(b)
        b.prm.send_approved()
        b.clock.now += 120
        ask(b, "@商务号 再做一个")
        assert b.prm.send_boss_ask_acks() == 0                           # (two minutes: not again)
        answer(b)
        b.prm.send_approved()
        b.clock.now += BOSS_ASK_ACK_GAP_SEC
        ask(b, "@商务号 还有这个")
        assert b.prm.send_boss_ask_acks() == 1 and [t for _, t in b.texts].count(ACK) == 2
    finally:
        stop(b)


def test_no_ack_after_a_line_of_ours_there_since_the_ask(clock, tmp_path):
    b = setup(clock, tmp_path, auto=True, prm_group_keep_copilot="on")
    try:
        ask(b)
        b.clock.now += 1
        b.prm.on_own_message(own(b, "收到老板"))                          # an operator answered him by hand
        assert b.prm.send_boss_ask_acks() == 0 and b.texts == []
    finally:
        stop(b)


@pytest.mark.parametrize("how", ["empty_setting", "auto_off", "review_unconfirmed", "late"])
def test_no_ack_when_it_could_not_go_by_itself(clock, tmp_path, how):
    prm = {"empty_setting": {"prm_boss_ask_ack": ""}, "auto_off": {}, "review_unconfirmed": {},
           "late": {"prm_catchup_hours": 1}}[how]
    b = setup(clock, tmp_path, auto=how != "auto_off", **prm)
    try:
        if how == "review_unconfirmed":
            b.prm.boss_groups.unconfirmed = lambda chat: True                # (a pick nobody confirmed: it waits)
        ask(b, ts=b.clock.now - 600 if how == "late" else None)
        assert job_of(b) is not None
        assert b.prm.send_boss_ask_acks() == 0 and b.texts == []
    finally:
        stop(b)


def test_the_ack_after_a_send_failure_is_tried_again_then_given_up(clock, tmp_path):
    b = setup(clock, tmp_path, auto=True)
    try:
        b.send_ok = False
        ask(b)
        assert b.prm.send_boss_ask_acks() == 0 and b.prm._acks_owed
        b.clock.now += 200
        assert b.prm.send_boss_ask_acks() == 0 and not b.prm._acks_owed
        d = deal(b)
        assert not [e for e in b.prm.store.events(d["id"], limit=20) if e["kind"] == "holding_reply"]
    finally:
        stop(b)


# ── B: 专属佣金 → 专属链接 without a sample order, in the group ──────────────────

def commission_asked(b):
    """The boss forwards the premise and asks; the Mac drafts her 专属佣金 (empty reply, the prefix recorded)."""
    b.prm.handle(gmsg(b, RECORD, sender=BOSS_ID, msg_type=49, msg_subtype=19))
    ask(b)
    _, packet = answer(b, message_kind="money", reply_draft="", slots={LINK_SLOT: "【小美专属】"},
                       platform=block(DESIGNATED))
    return packet


def test_the_ask_opens_her_commission_and_the_link_step_follows_in_the_group(clock, tmp_path):
    """She has a private chat with us (the backend knows it): without the ask the link step would go there; after the
    boss's ask it goes into his group, bound to the UID the 专属佣金 was opened for, and its reply with the link is sent
    there once 「执行」 verified it."""
    b = setup(clock, tmp_path, friends=(CREATOR,))
    try:
        commission = commission_asked(b)
        assert (commission["status"], commission["chat_id"], commission["tool"]) == ("pending", GROUP,
                                                                                    "dy.designated_commission")
        assert commission["meta"]["boss_ask"] is True and commission["meta"]["hold"] == BOSS_ASK_HELD
        mac_runs(b, approve(b, commission), record())
        b.prm.send_approved()
        step = b.relay.next_job(0, ("prm",))
        assert step is not None and b.relay.store.get(step["id"])["chat_id"] == GROUP
        meta = step["meta"]
        assert meta["channel"] == "group" and meta["step"]["action"] == "dy.channel_goods"
        assert (meta["step"]["uid"], meta["step"]["prefix"], meta["step"]["boss_ask"]) == (DY_UID, "【小美专属】", True)
        assert f"creator_platform_id 填 {DY_UID}" in meta["system_note"]
        b.finish(step["id"], draft(message_kind="money", reply_draft="老师，您的专属链接：{链接}", slots={},
                                   stage_proposal="", platform=block(CHANNEL)))
        link = b.prm.store.packet_for_job(step["id"])
        assert (link["status"], link["chat_id"], link["meta"]["chain_uid"]) == ("pending", GROUP, DY_UID)
        assert "不知道这位达人的抖音 UID" not in (link["reason"] or "") and "寄样单" not in (link["reason"] or "")
        mac_runs(b, approve(b, link), record(link=DY_LINK, channel_id="7200000000000001"))
        b.prm.send_approved()
        assert (GROUP, f"老师，您的专属链接：{DY_LINK}") in b.texts
        assert all(chat == GROUP for chat, _ in b.texts)
    finally:
        stop(b)


def test_a_link_step_after_the_ask_that_binds_another_uid_is_refused(clock, tmp_path):
    b = setup(clock, tmp_path)
    try:
        mac_runs(b, approve(b, commission_asked(b)), record())
        b.prm.send_approved()
        step = b.relay.next_job(0, ("prm",))
        other = {**CHANNEL, "creator_platform_id": "5100000000000999"}
        b.finish(step["id"], draft(message_kind="money", reply_draft="链接：{链接}", slots={}, stage_proposal="",
                                   platform=block(other)))
        link = b.prm.store.packet_for_job(step["id"])
        assert link["needs_attention"] and "专属佣金开给的 UID" in link["reason"]
        out = b.prm.decide(link["id"], "execute")
        assert not out["ok"] and out["error"].startswith("链接要绑的 UID 不是刚开好专属佣金的那个")
    finally:
        stop(b)


def test_switched_off_the_same_commission_from_her_line_goes_on_as_today(clock, tmp_path):
    """The path as it was: her own line, the Mac's 专属佣金 (a reply draft may carry it), verified: the link step goes
    where what the bot starts itself goes (her private chat, which the backend knows), with no UID of its own (its
    draft flagged: the bot knows none of hers)."""
    b = setup(clock, tmp_path, asks=False, friends=(CREATOR,))
    try:
        b.prm.handle(gmsg(b, f"老板说给我开专属链接，UID {DY_UID}"))
        _, packet = answer(b, message_kind="money", reply_draft="", slots={LINK_SLOT: "【小美专属】"},
                           platform=block(DESIGNATED))
        assert packet["status"] == "pending" and "boss_ask" not in packet["meta"] and "hold" not in packet["meta"]
        mac_runs(b, approve(b, packet), record())
        b.prm.send_approved()
        step = b.relay.next_job(0, ("prm",))
        assert b.relay.store.get(step["id"])["chat_id"] == CREATOR and "uid" not in step["meta"]["step"] and "boss_ask" not in step["meta"]["step"]
        b.finish(step["id"], draft(message_kind="money", reply_draft="链接：{链接}", slots={}, stage_proposal="",
                                   platform=block(CHANNEL)))
        link = b.prm.store.packet_for_job(step["id"])
        assert "chain_uid" not in link["meta"] and "不知道这位达人的抖音 UID" in link["reason"]
    finally:
        stop(b)


def test_the_wechat_notification_of_its_draft_says_why_it_waits(clock, tmp_path):
    """PRM_WECHAT_REVIEW on: the admin's notification of the ask's draft says it is the boss's ask and why it waits
    (BOSS_ASK_HELD), as the console's card does (``meta.hold``)."""
    b = setup(clock, tmp_path, prm_wechat_review="on")
    try:
        ask(b)
        _, packet = answer(b)
        b.prm.wechat_review.sweep()
        [told] = [text for chat, text in b.texts if chat == ADMIN]
        assert told.startswith(f"#{packet['id']} 草稿 · 小美 · 群里") and f"（{BOSS_ASK_HELD}）" in told.split("\n")
    finally:
        stop(b)
