"""群里亲手回话不转人工接管 (PRM_GROUP_KEEP_COPILOT, 2026-11-17; PrmService._kept_line).  The user: 「把群的副驾驶一直打开吧，
下班了我是管不了群聊消息的，有时候我顺手回复他变成人工驾驶我还不知道」.

With the switch on, a line an operator types by hand in a group the bot drafts in (a 老板拉的群 it took over, one linked by
hand) is recorded (``operator_message`` marked ``kept`` with its group's ``chat``: the next draft job hears it in
``meta.history``, with ``meta.hand_reply``) and never changes the deal's mode: no takeover, a takeover under way is not
made longer, paused stays paused.  Only that group's waiting reply drafts are touched: her draft there that holds lines of
hers did not hear the line, so it is drafted again at once with it (her lines, ``meta.sent`` saying it never went out, the
others' lines kept for the group still told); one without lines of hers (a 开场白, 补发货盘, 签收后问一句) stays as it is
(review 2026-11-17).  A job of the group queued or being written then did not hear it either: its draft never goes out
by a gate, the 下班时段 or 自动模式, it waits with a hold and, with lines of hers, is drafted again at once (the event keeps
the job's id: a restart in between too).  Her private chat is untouched: a line by hand there takes over as before.
With the switch off everything is as before.

The backends are test_prm_boss_groups' and test_group_link's fakes; the relay and the PRM service are real.  Every name,
id and number is made up.
"""

import json
import logging
import time

import pytest

from test_group_link import BD, GROUP as HAND, GROUP_NAME as HAND_NAME, gmsg as hand_msg, linked, setup as link_setup
from test_prm import CREATOR, Clock, draft
from test_prm_boss_groups import (BOSS, BOSS_ID, GROUP, GROUP_NAME, boss_makes, drafted, gmsg, job_of, make, no_opening,
                                  own, restart, write)

from src.prm.service import HAND_REPLY, KEPT_UNHEARD_HELD, SETTLE_SEC

ASKED = "你们家帽子多少钱"
ANSWER = "两三百，我发您看看款式"            # the operator's line by hand


@pytest.fixture
def clock():
    return Clock(time.mktime((2026, 11, 17, 14, 30, 0, 0, 0, -1)))


def stamp(at):
    return time.strftime("%m-%d %H:%M", time.localtime(at))


def stop(b):
    b.prm.stop()
    b.relay.stop()


def boss(clock, tmp_path, on=True, **prm):
    """A 老板拉的群 the scan took over (she alone with us and the boss), its 开场白 put away."""
    b = make(clock, tmp_path, **({"prm_group_keep_copilot": "on"} if on else {}), **prm)
    boss_makes(b)
    no_opening(b)
    return b


def hand(clock, tmp_path, on=True, **prm):
    """A group linked by hand (「接群」, 「是 1」: her 商务's group with her, him, a colleague of ours and us)."""
    b = link_setup(clock, tmp_path, **({"prm_group_keep_copilot": "on"} if on else {}), **prm)
    linked(b, member=1)
    return b


SETUPS = {"boss": (boss, GROUP), "hand": (hand, HAND)}


def say(b, chat, text, sender=CREATOR):
    """A line of the group as the watch hands it to the route."""
    b.prm.handle((gmsg if chat == GROUP else hand_msg)(b, text, sender=sender, chat=chat))


def deal_of(b):
    return b.prm.store.deal_of(b.prm.store.party_by_wxid(CREATOR)["id"])


def kept_events(b):
    return b.prm.store.events(deal_of(b)["id"], kinds=("operator_message",))


# ── the switch off: as before ─────────────────────────────────────────────

@pytest.mark.parametrize("where", ["boss", "hand"])
def test_off_a_line_by_hand_in_a_group_takes_her_deal_over_as_before(clock, tmp_path, where):
    setup, chat = SETUPS[where]
    b = setup(clock, tmp_path, on=False)
    try:
        assert b.prm._group_keep_copilot is False
        say(b, chat, ASKED)
        _, packet = drafted(b, chat=chat)
        b.clock.now += 5
        b.prm.on_own_message(own(b, ANSWER, chat=chat))
        deal = b.prm.store.deal(packet["deal_id"])
        assert deal["mode"] == "human" and deal["mode_until"] > b.clock.now
        assert b.prm.store.packet(packet["id"])["status"] == "superseded"
        [ev] = kept_events(b)
        assert ev["detail"] == {"text": f"[{stamp(b.clock.now)}] {ANSWER}", "at": b.clock.now}     # (no new keys)
        assert len(b.prm.store.events(deal["id"], kinds=("takeover",))) == 1
        assert job_of(b, chat) is None
        say(b, chat, "好的谢谢")
        assert job_of(b, chat) is None                                      # a person has her deal: only recorded
    finally:
        stop(b)


# ── the switch on: no takeover ─────────────────────────────────────────────

@pytest.mark.parametrize("where", ["boss", "hand"])
def test_on_a_line_by_hand_in_a_group_takes_nothing_over_and_her_next_line_hears_it(clock, tmp_path, where):
    """No draft waits: nothing is drafted again, the line is recorded (marked kept, its group's chat), the others' lines
    kept for the group are answered by it; her next line there is drafted at once and its job hears the line
    (``meta.history``) with ``meta.hand_reply`` (when it was written)."""
    setup, chat = SETUPS[where]
    b = setup(clock, tmp_path)
    try:
        say(b, chat, "以后由运营跟你对接", sender=BOSS_ID if where == "boss" else BD)
        assert b.prm.store.boss_group(chat)["lines"]
        said_at = b.clock.now = b.clock.now + 30
        b.prm.on_own_message(own(b, ANSWER, chat=chat))
        deal = deal_of(b)
        assert (deal["mode"], deal["mode_until"]) == ("copilot", None)
        assert b.prm.store.events(deal["id"], kinds=("takeover",)) == []
        [ev] = kept_events(b)
        assert ev["detail"] == {"text": f"[{stamp(said_at)}] {ANSWER}", "at": said_at, "chat": chat, "kept": True}
        assert ev["actor"] == "operator" and ev["forwarded"] == 0
        assert job_of(b, chat) is None                                      # nothing drafted again
        assert b.prm.store.boss_group(chat)["lines"] == []                   # answered by hand: told no more
        b.clock.now += 60
        say(b, chat, "那寄样怎么弄呀")
        job = job_of(b, chat)
        meta = json.loads(job["meta"])
        assert job["text"].endswith("那寄样怎么弄呀") and meta["channel"] == "group"
        assert meta["history"] == [{"who": "operator", "text": f"[{stamp(said_at)}] {ANSWER}"}]
        assert meta[HAND_REPLY] == {"at": said_at}
        assert b.prm.store.backlog(deal["id"]) == []                         # told once
        b.clock.now += 60
        b.prm.on_own_message(own(b, "稍等哈", chat=chat))                    # (the job is open: it did not hear this)
        assert deal_of(b)["mode"] == "copilot"
    finally:
        stop(b)


def test_on_a_line_by_hand_in_her_private_chat_still_takes_her_deal_over(clock, tmp_path):
    b = boss(clock, tmp_path)
    try:
        b.backend.friends.add(CREATOR)
        b.prm.handle(b.msg("私聊问一下"))
        _, private = drafted(b, chat=CREATOR)
        b.clock.now += 5
        b.prm.on_own_message(own(b, "好的我看看", chat=CREATOR))
        deal = deal_of(b)
        assert deal["mode"] == "human" and len(b.prm.store.events(deal["id"], kinds=("takeover",))) == 1
        assert b.prm.store.packet(private["id"])["status"] == "superseded"
        [ev] = kept_events(b)
        assert "kept" not in ev["detail"] and "chat" not in ev["detail"]
        b.clock.now += 60
        say(b, GROUP, "群里也问一下")
        assert job_of(b) is None                                            # (taken over: only recorded)
    finally:
        stop(b)


# ── her waiting draft there: drafted again with the line ────────────────────

@pytest.mark.parametrize("where", ["boss", "hand"])
def test_her_waiting_group_draft_is_drafted_again_with_the_line_by_hand(clock, tmp_path, where):
    """Her draft for the group waits in 待审批: it did not hear the operator's line, so it is drafted again at once (her
    lines, the line as history, ``meta.hand_reply``, ``meta.sent`` saying the old draft never went out, the others'
    lines still told); her private draft waiting is untouched.  In a group linked by hand it counts like the boss's
    line (not against REDRAFT_MAX).  The redraft sent drops the others' lines it was told."""
    setup, chat = SETUPS[where]
    b = setup(clock, tmp_path)
    try:
        b.backend.friends.add(CREATOR)
        say(b, chat, "以后由运营跟你对接", sender=BOSS_ID if where == "boss" else BD)
        b.clock.now += 10
        say(b, chat, ASKED)
        first, packet = drafted(b, chat=chat)
        b.clock.now += 30
        b.prm.handle(b.msg("私聊也问一下"))
        _, private = drafted(b, chat=CREATOR)
        said_at = b.clock.now = b.clock.now + 30
        b.prm.on_own_message(own(b, ANSWER, chat=chat))
        assert b.prm.store.packet(packet["id"])["status"] == "superseded"
        assert b.prm.store.packet(private["id"])["status"] == "pending"     # her private chat: untouched
        again = job_of(b, chat)
        meta = json.loads(again["meta"])
        assert again["id"] > first["id"] and again["chat_id"] == chat and again["text"] == first["text"]
        assert meta["history"] == [{"who": "operator", "text": f"[{stamp(said_at)}] {ANSWER}"}]
        assert meta[HAND_REPLY] == {"at": said_at}
        assert [s["what"] for s in meta["sent"] if s.get("where") == "group"] == ["failed"]   # (that draft never went)
        assert [x["text"] for x in meta["group"]["lines"]] == ["以后由运营跟你对接"]           # (not answered away first)
        [ev] = kept_events(b)
        assert "unheard_job" not in ev["detail"] and ev["forwarded"] == 1
        deal = deal_of(b)
        assert deal["mode"] == "copilot" and b.prm.store.events(deal["id"], kinds=("takeover",)) == []
        if where == "hand":
            assert b.prm._auto_redrafts.get(chat, 0) == 0 and b.prm._redrafted[chat] == said_at
        _, redone = drafted(b, chat=chat)
        assert redone["status"] == "pending" and "hold" not in redone["meta"]
        assert b.prm.decide(redone["id"], "send")["ok"] and b.prm.send_approved() == 1
        assert b.texts == [(chat, "您好～我们是品牌的运营，之后由我们跟您对接哈")]
        assert b.prm.store.boss_group(chat)["lines"] == []                   # (sent: the lines it was told go)
    finally:
        stop(b)


def test_a_waiting_draft_without_her_lines_stays_and_nothing_is_drafted(clock, tmp_path):
    """The group's 开场白 waits (no line of hers): an operator's line by hand there leaves it as it is (review 2026-11-17:
    it waits for a person anyway, nothing vanishes by his own line); nothing is drafted again, the others' kept lines
    are answered by the line; a person can still send it."""
    b = make(clock, tmp_path, prm_group_keep_copilot="on")
    try:
        boss_makes(b)
        b.prm.handle(gmsg(b, "她主要带美妆", sender=BOSS_ID))                 # (the 开场白 job is queued: kept only)
        _, opening = drafted(b)
        assert opening["status"] == "pending" and opening["meta"]["opening"] is True
        b.clock.now += 30
        b.prm.on_own_message(own(b, "小美你好，我是品牌的运营"))
        assert b.prm.store.packet(opening["id"]) == opening                  # (untouched)
        assert job_of(b) is None and deal_of(b)["mode"] == "copilot"
        assert b.prm.store.boss_group(GROUP)["lines"] == []
        assert b.prm.decide(opening["id"], "send")["ok"] and b.prm.send_approved() == 1
        assert b.texts == [(GROUP, "您好～我们是品牌的运营，之后由我们跟您对接哈")]
    finally:
        stop(b)


@pytest.mark.parametrize("mode", ["copilot", "human"])
def test_a_waiting_huopan_survives_the_line_and_a_person_still_sends_it(clock, tmp_path, mode):
    """补发货盘 asked for in the console waits in 待审批 (no line of hers; she has no private chat: it is aimed at the
    group): an operator's line by hand in the group leaves it waiting, a person sends it.  A person having her deal
    (the console's 人工接管) as before: the group's waiting drafts are out of date."""
    b = boss(clock, tmp_path)
    try:
        deal_id = b.prm.store.boss_group(GROUP)["deal_id"]
        job_id = b.prm.ask_huopan(deal_id)["job"]
        assert b.relay.store.get(job_id)["chat_id"] == GROUP
        b.clock.now += SETTLE_SEC + 1
        assert b.relay.next_job(0, ("prm",))["id"] == job_id
        b.finish(job_id, draft(message_kind="material", reply_draft="老师，货盘再发您一份～", slots={}, stage_proposal="",
                               reason="kb 第 3.0 节"))
        huopan = b.prm.store.packet_for_job(job_id)
        assert huopan["status"] == "pending" and huopan["meta"]["huopan"] is True
        if mode == "human":
            assert b.prm.deal_action("mode", {"deal_id": deal_id, "mode": "human"})["ok"]
        b.clock.now += 30
        b.prm.on_own_message(own(b, "老师您好，我是品牌的运营"))
        assert job_of(b) is None and kept_events(b)[0]["detail"]["kept"] is True
        if mode == "human":
            assert b.prm.store.packet(huopan["id"])["status"] == "superseded"
            return
        assert b.prm.store.packet(huopan["id"]) == huopan
        assert b.prm.decide(huopan["id"], "send")["ok"] and b.prm.send_approved() == 1
        assert b.texts == [(GROUP, "老师，货盘再发您一份～")]
    finally:
        stop(b)


# ── a job queued or being written when the line comes ───────────────────────

@pytest.mark.parametrize("how", ["review", "gate", "night", "auto_mode"])
def test_a_job_being_written_when_the_line_comes_waits_and_is_drafted_again(clock, tmp_path, how):
    """The Mac was writing her draft when the operator answered by hand: the draft did not hear it; it waits (whatever
    its gate, the 下班时段 and 自动模式 say: nothing goes out by itself) and is drafted again at once with the line."""
    b = boss(clock, tmp_path, **({"prm_night_auto_hours": "00:00-23:59"} if how == "night" else {}))
    try:
        if how == "gate":
            b.prm.store.set_gate("faq", "auto", clock.now)
        if how == "auto_mode":
            assert b.prm.set_auto_mode(True)["ok"]
        b.prm.handle(gmsg(b, "以后由运营跟你对接", sender=BOSS_ID))
        say(b, GROUP, ASKED)
        job, done = write(b)
        said_at = b.clock.now = b.clock.now + 5
        b.prm.on_own_message(own(b, ANSWER))
        [ev] = kept_events(b)
        assert ev["detail"]["unheard_job"] == job["id"]
        assert job_of(b)["id"] == job["id"]                                  # (nothing new yet: it is being written)
        assert b.prm.store.boss_group(GROUP)["lines"]                        # (to be drafted again with them: kept)
        done()
        packet = b.prm.store.packet_for_job(job["id"])
        assert packet["status"] == "superseded" and packet["meta"]["hold"] == KEPT_UNHEARD_HELD
        assert b.prm.send_approved() == 0 and b.texts == []                  # nothing went by itself
        again = job_of(b)
        meta = json.loads(again["meta"])
        assert again["id"] > job["id"] and again["text"] == job["text"]
        assert meta["history"] == [{"who": "operator", "text": f"[{stamp(said_at)}] {ANSWER}"}]
        assert meta[HAND_REPLY] == {"at": said_at}
        assert [s["what"] for s in meta["sent"] if s.get("where") == "group"] == ["failed"]
        assert [x["text"] for x in meta["group"]["lines"]] == ["以后由运营跟你对接"]
        assert deal_of(b)["mode"] == "copilot"
        _, redone = drafted(b, draft(message_kind="faq", reply_draft="您好～在的", slots={}, stage_proposal="",
                                      reason="kb/合作政策.md"))
        assert "hold" not in redone["meta"]                                  # (it heard the line: its usual way)
        if how == "gate":
            assert (redone["status"], redone["route"]) == ("approved", "auto")
    finally:
        stop(b)


def test_a_job_queued_when_the_line_comes_is_drafted_again_too(clock, tmp_path):
    b = boss(clock, tmp_path)
    try:
        b.prm.store.set_gate("faq", "auto", clock.now)
        say(b, GROUP, ASKED)
        queued = job_of(b)
        assert queued["status"] == "pending"                                # (no worker has taken it yet)
        said_at = clock.now
        b.prm.on_own_message(own(b, ANSWER))
        assert kept_events(b)[0]["detail"]["unheard_job"] == queued["id"]
        job, packet = drafted(b)                                             # (the Mac takes it after the line)
        assert job["id"] == queued["id"] and packet["status"] == "superseded"
        assert b.prm.send_approved() == 0 and b.texts == []
        assert json.loads(job_of(b)["meta"])[HAND_REPLY] == {"at": said_at}
    finally:
        stop(b)


def test_a_job_being_written_is_drafted_again_after_a_restart_too(clock, tmp_path):
    """The job's id is kept with the line (``unheard_job``): a restart before its draft comes back loses nothing."""
    b = boss(clock, tmp_path)
    try:
        b.prm.store.set_gate("faq", "auto", clock.now)
        say(b, GROUP, ASKED)
        job, done = write(b)
        said_at = b.clock.now = b.clock.now + 5
        b.prm.on_own_message(own(b, ANSWER))
        clock.now += 20
        restart(b)
        done()
        packet = b.prm.store.packet_for_job(job["id"])
        assert packet["status"] == "superseded" and packet["meta"]["hold"] == KEPT_UNHEARD_HELD
        assert b.prm.send_approved() == 0 and b.texts == []
        meta = json.loads(job_of(b)["meta"])
        assert meta["history"][-1]["text"].endswith(ANSWER) and meta[HAND_REPLY] == {"at": said_at}
    finally:
        stop(b)


def test_an_opening_being_written_when_the_line_comes_waits_and_is_not_drafted_again(clock, tmp_path):
    """A job without lines of hers (the group's 开场白) being written: its draft is kept (review 2026-11-17), waiting for
    a person with the hold (its gate auto all the same); nothing of hers to answer: not drafted again."""
    b = make(clock, tmp_path, prm_group_keep_copilot="on")
    try:
        b.prm.store.set_gate("greeting", "auto", clock.now)
        boss_makes(b)
        job, done = write(b, draft(message_kind="greeting", reply_draft="小美您好～", slots={}, stage_proposal="",
                                   reason="kb/合作政策.md"))
        b.prm.on_own_message(own(b, "小美你好，我是品牌的运营"))
        done()
        packet = b.prm.store.packet_for_job(job["id"])
        assert (packet["status"], packet["route"]) == ("pending", "review")
        assert packet["meta"]["hold"] == KEPT_UNHEARD_HELD and packet["meta"]["opening"] is True
        assert job_of(b) is None and b.prm.send_approved() == 0 and b.texts == []
        assert b.prm.decide(packet["id"], "send")["ok"] and b.prm.send_approved() == 1
        assert b.texts == [(GROUP, "小美您好～")]
    finally:
        stop(b)


@pytest.mark.parametrize("line", [False, True])
def test_a_signed_hello_being_written_at_night_waits_with_the_hold_instead_of_going_out(clock, tmp_path, line):
    """签收后问一句 (no line of hers) aimed at the group, written in the 下班时段: without a line by hand it goes out by the
    night's rules (as before); with an operator's line by hand while it is written it comes back waiting for a person
    with the hold, and is not drafted again."""
    b = boss(clock, tmp_path, prm_signed_hello="on", prm_night_auto_hours="00:00-23:59")
    try:
        party = b.prm.store.party_by_wxid(CREATOR)
        deal = b.prm.store.deal_of(party["id"])
        job_id = b.prm._ask_signed_hello({"order_no": "YP2611170000001", "signed_at": clock.now - 600}, deal, party,
                                         clock.now)
        assert b.relay.store.get(job_id)["chat_id"] == GROUP
        b.clock.now += SETTLE_SEC + 1
        assert b.relay.next_job(0, ("prm",))["id"] == job_id
        if line:
            b.prm.on_own_message(own(b, "老师样品收到了吧"))
        b.finish(job_id, draft(message_kind="greeting", reply_draft="老师您好～样品显示已经签收啦，拿到了吗？", slots={},
                               stage_proposal="", reason="kb/合作政策.md 场景 D2：聚水潭显示签收"))
        packet = b.prm.store.packet_for_job(job_id)
        if not line:
            assert (packet["status"], packet["route"]) == ("approved", "night")
            return
        assert (packet["status"], packet["route"]) == ("pending", "review")
        assert packet["meta"]["hold"] == KEPT_UNHEARD_HELD and "night_held" not in packet["meta"]
        assert b.prm.send_approved() == 0 and b.texts == [] and job_of(b) is None
    finally:
        stop(b)


def test_a_redraft_that_gave_no_draft_hands_the_line_and_its_mark_to_her_next_job(clock, tmp_path):
    """The redraft job fails on the Mac: its notice keeps her lines and what it was told; her next line's job takes
    both, ``meta.hand_reply`` with them."""
    b = boss(clock, tmp_path)
    try:
        say(b, GROUP, ASKED)
        drafted(b)
        said_at = b.clock.now = b.clock.now + 30
        b.prm.on_own_message(own(b, ANSWER))
        redraft = job_of(b)
        b.clock.now += SETTLE_SEC + 1
        assert b.relay.next_job(0, ("prm",))["id"] == redraft["id"]
        b.finish(redraft["id"], ok=False, text="出错了")
        b.clock.now += 60
        say(b, GROUP, "在吗")
        job = job_of(b)
        meta = json.loads(job["meta"])
        assert job["id"] > redraft["id"] and ASKED in job["text"] and job["text"].endswith("在吗")
        assert meta["history"] == [{"who": "operator", "text": f"[{stamp(said_at)}] {ANSWER}"}]
        assert meta[HAND_REPLY] == {"at": said_at}
    finally:
        stop(b)


# ── modes, our own lines ──────────────────────────────────────────────────

def test_paused_stays_paused_and_a_takeover_under_way_is_not_made_longer(clock, tmp_path):
    b = boss(clock, tmp_path)
    try:
        deal_id = b.prm.store.boss_group(GROUP)["deal_id"]
        assert b.prm.deal_action("mode", {"deal_id": deal_id, "mode": "human"})["ok"]
        until = b.prm.store.deal(deal_id)["mode_until"]
        b.clock.now += 600
        b.prm.on_own_message(own(b, "我来跟进"))
        deal = b.prm.store.deal(deal_id)
        assert (deal["mode"], deal["mode_until"]) == ("human", until)
        assert b.prm.store.events(deal_id, kinds=("takeover",)) == []
        assert b.prm.deal_action("mode", {"deal_id": deal_id, "mode": "paused"})["ok"]
        b.clock.now += 600
        b.prm.on_own_message(own(b, "再说一句"))
        assert b.prm.store.deal(deal_id)["mode"] == "paused"
        assert [ev["detail"]["kept"] for ev in kept_events(b)] == [True, True]
        assert b.prm.store.events(deal_id, kinds=("takeover",)) == []
    finally:
        stop(b)


def test_the_bots_own_packet_read_back_is_still_the_bots(clock, tmp_path):
    b = boss(clock, tmp_path)
    try:
        say(b, GROUP, "在吗")
        _, packet = drafted(b)
        assert b.prm.decide(packet["id"], "send")["ok"] and b.prm.send_approved() == 1
        b.prm.on_own_message(own(b, "您好～我们是品牌的运营，之后由我们跟您对接哈"))
        assert b.prm.store.packet(packet["id"])["outcome"] == "sent_confirmed"
        assert kept_events(b) == [] and deal_of(b)["mode"] == "copilot" and job_of(b) is None
    finally:
        stop(b)


def test_our_recall_in_the_group_is_only_recorded_as_before(clock, tmp_path):
    b = boss(clock, tmp_path)
    try:
        say(b, GROUP, "在吗")
        _, packet = drafted(b)
        b.prm.on_own_message({**own(b, "[消息类型:10000]"), "msg_type": 10000,
                              "special": {"kind": "system", "title": "你撤回了一条消息"}})
        assert b.prm.store.packet(packet["id"])["status"] == "pending" and job_of(b) is None
        [recall] = b.prm.store.events(deal_of(b)["id"], kinds=("recall",))
        assert recall["detail"]["by"] == "operator" and kept_events(b) == []
    finally:
        stop(b)


def test_the_logs_have_no_names_nor_words(clock, tmp_path, caplog):
    b = boss(clock, tmp_path)
    try:
        caplog.set_level(logging.INFO)
        say(b, GROUP, ASKED)
        drafted(b)
        b.prm.on_own_message(own(b, ANSWER))                                 # (her waiting draft: drafted again)
        job, done = write(b)
        b.prm.on_own_message(own(b, "稍等哈"))                               # (that redraft is being written)
        done()
        said = "\n".join(r.getMessage() for r in caplog.records)
        assert "no takeover (PRM_GROUP_KEEP_COPILOT)" in said and "drafted again" in said
        for word in ("小美", BOSS, GROUP_NAME, HAND_NAME, CREATOR, ANSWER, "稍等哈", ASKED):
            assert word not in said, word
    finally:
        stop(b)
