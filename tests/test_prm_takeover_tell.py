"""人工接管期间她说话时提醒管理员 (PRM_TAKEOVER_TELL, 2026-11-24; src/prm/takeover_tell.py, PrmService.sweep_takeover_ends).

From production data: the operator approves everything in WeChat and never opens the console; after a hand-typed reply
the creator's deal is in 人工接管 (PRM_TAKEOVER_MIN), what the creator says then is only recorded, nothing tells the
operator, and when the takeover runs out nothing is drafted for those lines either.  With the switch on: one quiet line
in the admin's own chat per takeover (a burst is one line; nothing when a person answered first, for lines read late,
the boss's, WeChat's own), and one draft job of her unanswered lines when the takeover runs out by the clock.  With the
switch off everything is as before.

The relay and the PRM service are real (test_prm's Bot: a fake WeChat records every message the bot sends); the groups
are test_prm_boss_groups' and test_group_link's fakes; a fake clock.  Every name, id and line is made up.
"""

import json
import logging
import time

import pytest

from test_prm import ADMIN, CREATOR, Bot, Clock, draft
from test_prm_lifecycle import own as own_private

from src.prm import takeover_tell as tt
from src.prm.boss_groups import AUTO_STATE, BOSS_SCAN_SEC
from src.prm.service import SETTLE_SEC, PrmService
from src.prm.takeover_tell import EXPIRY_LATE_SEC, HAND_QUIET_SEC, STATE
from src.relay.service import MAX_AGE_SEC

TAKEOVER = 120 * 60                         # PRM_TAKEOVER_MIN's default
HAND = "老师您好，我是运营，样品这周寄出"     # the operator's line by hand (made up)
SAID = ("好的", "那我等你消息哈", "对了要几号色")  # hers (made up)
NAME = "小美"


@pytest.fixture
def clock():
    return Clock(time.mktime((2026, 11, 24, 14, 0, 0, 0, 0, -1)))


def hm(at):
    return time.strftime("%H:%M", time.localtime(at))


def stamp(at):
    return time.strftime("%m-%d %H:%M", time.localtime(at))


def line(count, at, *, command=False, name=NAME):
    """The admin's line, word for word."""
    back = f"要机器人接着起草：回「副驾驶 {name}」" if command else "要机器人接着起草：在控制台这张合作单上点「恢复副驾驶」"
    return (f"{name} 在人工接管期间说了话（{count} 句，最新一句 {hm(at)}），机器人没有起草。\n"
            f"· {back}\n"
            "· 你自己回她、或者先放着：不用管这条（接管到期后机器人起草一份，等你看过才发）")


def private(clock, tmp_path, on=True, name=NAME, **prm):
    b = Bot(clock, tmp_path, **({"prm_takeover_tell": "on"} if on else {}), **prm)
    b.prm.register(CREATOR, name, "测试达人")
    return b


def stop(b):
    b.prm.stop()
    b.relay.stop()


def restart(b, **prm):
    """The bot restarted: a new PRM service on the same prm.db and relay database (``prm``: its settings now)."""
    b.prm.stop()
    config = b.prm._config
    for key, value in prm.items():
        setattr(config, key, value)
    b.prm = PrmService(config, b.relay, store=b.prm.store, clock=b.clock, send=b._send, send_file=b._send_file)
    return b


def her(b, text, *, chat=CREATOR, ts=None):
    b.prm.handle(b.msg(text, chat=chat, ts=ts))


def hand(b, text=HAND):
    """The operator types to her by hand from this account: her deal is taken over."""
    b.prm.on_own_message(own_private(b, text))


def tick(b, secs=0):
    """The sender thread's round, ``secs`` later."""
    b.clock.now += secs
    b.prm.tick()


def admin(b):
    return [t for c, t in b.texts if c == ADMIN]


def deal(b):
    return b.prm.store.deal_of(b.prm.store.party_by_wxid(CREATOR, include_inactive=True)["id"])


def jobs(b):
    return [j for j in b.relay.store.list_jobs(limit=100) if j.get("kind") == "prm"]


def meta_of(job):
    return json.loads(job["meta"]) if isinstance(job["meta"], str) else job["meta"]


def lines_of(b):
    return [e for e in reversed(b.prm.store.events(deal(b)["id"], limit=100)) if e["kind"] == "creator_message"]


# ── the switch off: as before ─────────────────────────────────────────────

def test_off_nothing_is_kept_said_or_drafted(clock, tmp_path):
    b = private(clock, tmp_path, on=False)
    try:
        assert b.prm.takeover_tell.on is False
        hand(b)
        t0 = b.clock.now
        for n, said in enumerate(SAID):
            b.clock.now = t0 + 400 + n * 10
            her(b, said)
        for _ in range(4):
            tick(b, 120)
        b.clock.now = t0 + TAKEOVER + 1
        for _ in range(3):
            tick(b, 20)
        assert admin(b) == [] and jobs(b) == []                             # no line, no job at the end
        assert b.prm.store.meta_value(STATE) is None                        # no state
        assert [e["detail"] for e in lines_of(b)] == [{"text": f"[{stamp(t0 + 400 + n * 10)}] {s}"}
                                                       for n, s in enumerate(SAID)]   # (no new keys)
        her(b, "在吗")                                                       # her next message: the job as before
        [job] = jobs(b)
        assert job["text"].endswith("在吗")
        assert [h["who"] for h in meta_of(job)["history"]] == ["operator", "creator", "creator", "creator"]
    finally:
        stop(b)


# ── the line ──────────────────────────────────────────────────────────────

def test_her_line_in_a_takeover_is_told_once_word_for_word_after_the_quiet_time(clock, tmp_path):
    """A minute after her first line, and never sooner than HAND_QUIET_SEC after the operator's line by hand (a person
    talking with her is not told after every exchange)."""
    b = private(clock, tmp_path)
    try:
        hand(b)
        t0 = b.clock.now
        assert deal(b)["mode"] == "human"
        b.clock.now = t0 + 30
        her(b, SAID[1])
        [ev] = lines_of(b)
        assert ev["detail"] == {"text": f"[{stamp(t0 + 30)}] {SAID[1]}", "chat": CREATOR, "at": t0 + 30}
        assert jobs(b) == []                                                 # recorded, not drafted
        tick(b, SETTLE_SEC)
        b.clock.now = t0 + 30 + tt.SETTLE_SEC + 1
        tick(b)
        assert admin(b) == []                                                # (the operator wrote 91 s ago)
        b.clock.now = t0 + HAND_QUIET_SEC + 1
        tick(b)
        assert admin(b) == [line(1, t0 + 30)]
        for _ in range(5):
            tick(b, 600)
        assert admin(b) == [line(1, t0 + 30)]                                # once
        assert jobs(b) == []
    finally:
        stop(b)


def test_a_burst_is_one_line_with_its_count_and_once_per_takeover(clock, tmp_path):
    b = private(clock, tmp_path)
    try:
        hand(b)
        t0 = b.clock.now + 600                                               # (past the operator's quiet time)
        for n, said in enumerate(SAID):
            b.clock.now = t0 + n * 10
            her(b, said)
            tick(b)
        assert admin(b) == []
        b.clock.now = t0 + tt.SETTLE_SEC + 1
        tick(b)
        assert admin(b) == [line(3, t0 + 20)]
        b.clock.now += 30
        her(b, "在吗在吗")                                                   # more of hers: no second line
        for _ in range(4):
            tick(b, 300)
        assert admin(b) == [line(3, t0 + 20)]
    finally:
        stop(b)


ANSWER_BACK = "恢复副驾驶了：她的消息照常起草，接管期间双方说的话会带进下一份草稿"


def test_with_deal_commands_on_the_answer_is_the_command_and_it_brings_the_draft(clock, tmp_path):
    """合作单指令 on: 「副驾驶 小美」.  Typed, it switches her deal back as the console does and drafts her unanswered
    lines of the takeover at once: the job the takeover's end would have made (her lines the text, the operator's line in
    ``meta.history``); the answer says so in one more clause; the takeover's end later makes nothing."""
    b = private(clock, tmp_path, prm_wechat_commands="on")
    try:
        hand(b)
        t0 = b.clock.now + 600
        until = deal(b)["mode_until"]
        b.clock.now = t0
        her(b, SAID[0])
        b.clock.now = t0 + 10
        her(b, SAID[1])
        tick(b, tt.SETTLE_SEC + 1)
        assert admin(b) == [line(2, t0 + 10, command=True)]
        run = b.prm.deal_commands.admin_command(f"副驾驶 {NAME}")
        assert run is not None and run() == f"{NAME}：{ANSWER_BACK}；她接管期间说的 2 句这就起草"
        assert deal(b)["mode"] == "copilot"
        [job] = jobs(b)
        meta = meta_of(job)
        assert job["chat_id"] == CREATOR
        assert job["text"] == f"[{stamp(t0)}] {SAID[0]}\n[{stamp(t0 + 10)}] {SAID[1]}"
        assert meta["history"] == [{"who": "operator", "text": f"[{stamp(t0 - 600)}] {HAND}"}]
        assert "late" not in meta
        assert b.prm.store.backlog(deal(b)["id"]) == []
        b.clock.now = until + 60                                             # the takeover's old end: nothing left
        for _ in range(3):
            tick(b, 20)
        assert len(jobs(b)) == 1
        assert not any(e["kind"] == "mode_expired" for e in b.prm.store.events(deal(b)["id"]))
    finally:
        stop(b)


def test_the_command_with_no_lines_waiting_answers_as_before_and_drafts_nothing(clock, tmp_path):
    b = private(clock, tmp_path, prm_wechat_commands="on")
    try:
        hand(b)
        tick(b, 60)
        run = b.prm.deal_commands.admin_command(f"副驾驶 {NAME}")
        assert run() == f"{NAME}：{ANSWER_BACK}"
        assert deal(b)["mode"] == "copilot" and jobs(b) == []
    finally:
        stop(b)


def test_the_command_after_a_hand_answer_answers_as_before_and_drafts_nothing(clock, tmp_path):
    b = private(clock, tmp_path, prm_wechat_commands="on")
    try:
        hand(b)
        b.clock.now += 30
        her(b, SAID[0])
        b.clock.now += 30
        hand(b, "好的稍等哈")                                                # answered by hand after her line
        run = b.prm.deal_commands.admin_command(f"副驾驶 {NAME}")
        assert run() == f"{NAME}：{ANSWER_BACK}"
        assert jobs(b) == []
        assert len(b.prm.store.backlog(deal(b)["id"])) == 3                  # (they go with her next message)
    finally:
        stop(b)


def test_switched_off_the_command_answers_and_does_as_before(clock, tmp_path):
    b = private(clock, tmp_path, on=False, prm_wechat_commands="on")
    try:
        hand(b)
        b.clock.now += 30
        her(b, SAID[0])
        run = b.prm.deal_commands.admin_command(f"副驾驶 {NAME}")
        assert run() == f"{NAME}：{ANSWER_BACK}"
        assert jobs(b) == []
        result = b.prm.deal_action("mode", {"deal_id": deal(b)["id"], "mode": "copilot"})
        assert result == {"ok": True}                                        # (the console's answer as before)
        her(b, "那几号能寄")                                                 # her next message hears them, as before
        [job] = jobs(b)
        assert [h["who"] for h in meta_of(job)["history"]] == ["operator", "creator"]
    finally:
        stop(b)
def test_a_name_shown_masked_points_to_the_console_and_never_carries_the_number(clock, tmp_path):
    b = private(clock, tmp_path, name="小美13800001111", prm_wechat_commands="on")
    try:
        hand(b)
        b.clock.now += 600
        her(b, SAID[0])
        tick(b, tt.SETTLE_SEC + 1)
        [told] = admin(b)
        assert "13800001111" not in told and "138****1111" in told
        assert told.split("\n")[1] == "· 要机器人接着起草：在控制台这张合作单上点「恢复副驾驶」"
    finally:
        stop(b)


def test_again_only_after_the_operator_wrote_to_her_again_and_she_wrote_again(clock, tmp_path):
    b = private(clock, tmp_path)
    try:
        hand(b)
        t0 = b.clock.now + 600
        b.clock.now = t0
        her(b, SAID[0])
        tick(b, tt.SETTLE_SEC + 1)
        assert len(admin(b)) == 1
        b.clock.now += 60
        hand(b, "颜色您挑一下")                                              # a person answers her: the round ends
        t1 = b.clock.now
        for _ in range(3):
            tick(b, 120)
        assert len(admin(b)) == 1                                            # (she has not written since)
        b.clock.now = t1 + 30
        her(b, SAID[2])
        tick(b, tt.SETTLE_SEC + 1)
        assert len(admin(b)) == 1                                            # (the operator wrote < 5 min ago)
        b.clock.now = t1 + HAND_QUIET_SEC + 1
        tick(b)
        assert admin(b)[1:] == [line(1, t1 + 30)]                            # her lines since his latest
    finally:
        stop(b)


def test_nothing_when_a_person_answered_her_before_the_line_went_out(clock, tmp_path):
    b = private(clock, tmp_path)
    try:
        hand(b)
        b.clock.now += 600
        her(b, SAID[0])
        tick(b, 20)
        hand(b, "收到，我看一下")                                            # within the settle time
        for _ in range(6):
            tick(b, 120)
        assert admin(b) == []
        assert b.prm.takeover_tell.status() == {"rounds": {}}
    finally:
        stop(b)


def test_a_new_takeover_after_the_deal_went_back_to_copilot_is_told_again(clock, tmp_path):
    b = private(clock, tmp_path)
    try:
        hand(b)
        t0 = b.clock.now + 600
        b.clock.now = t0
        her(b, SAID[0])
        tick(b, tt.SETTLE_SEC + 1)
        assert len(admin(b)) == 1
        deal_id = deal(b)["id"]
        assert b.prm.deal_action("mode", {"deal_id": deal_id, "mode": "copilot"})["ok"]
        tick(b, 20)
        assert b.prm.takeover_tell.status() == {"rounds": {}}                # (the round is forgotten)
        assert b.prm.deal_action("mode", {"deal_id": deal_id, "mode": "human"})["ok"]   # the console's 人工接管
        b.clock.now += 30
        her(b, SAID[1])
        tick(b, tt.SETTLE_SEC + 1)
        assert len(jobs(b)) == 1                                             # (the switch back drafted the first)
        assert admin(b)[1:] == [line(1, t0 + tt.SETTLE_SEC + 1 + 20 + 30)]   # her line of this round
    finally:
        stop(b)


def test_paused_is_no_takeover_and_says_nothing(clock, tmp_path):
    b = private(clock, tmp_path)
    try:
        assert b.prm.deal_action("mode", {"deal_id": deal(b)["id"], "mode": "paused"})["ok"]
        her(b, SAID[0])
        for _ in range(3):
            tick(b, 120)
        assert admin(b) == [] and b.prm.store.meta_value(STATE) is None
    finally:
        stop(b)


def test_lines_read_late_and_wechats_own_lines_say_nothing(clock, tmp_path):
    b = private(clock, tmp_path)
    try:
        hand(b)
        b.clock.now += 600
        her(b, SAID[0], ts=b.clock.now - MAX_AGE_SEC - 100)                 # read late (the bot was not reading)
        b.prm.handle(b.msg("[消息类型:10000]", msg_type=10000,
                           special={"kind": "system", "title": f'"{NAME}" 撤回了一条消息'}))
        for _ in range(4):
            tick(b, 120)
        assert admin(b) == []
        [ev] = lines_of(b)
        assert ev["detail"]["late"] is True
        assert b.prm.store.meta_value(STATE) is None
    finally:
        stop(b)


# ── the draft when the takeover runs out ──────────────────────────────────

def test_a_takeover_that_runs_out_drafts_her_unanswered_lines_once(clock, tmp_path):
    b = private(clock, tmp_path)
    try:
        hand(b)
        t0 = b.clock.now
        until = deal(b)["mode_until"]
        assert until == t0 + TAKEOVER
        for n, said in enumerate(SAID[:2]):
            b.clock.now = t0 + 30 + n * 20
            her(b, said)
        tick(b, 400)
        assert len(admin(b)) == 1 and jobs(b) == []
        b.clock.now = until + 1
        tick(b)
        [job] = jobs(b)
        meta = meta_of(job)
        assert job["chat_id"] == CREATOR
        assert job["text"] == f"[{stamp(t0 + 30)}] {SAID[0]}\n[{stamp(t0 + 50)}] {SAID[1]}"
        assert meta["history"] == [{"who": "operator", "text": f"[{stamp(t0)}] {HAND}"}]
        assert meta["party_id"] == deal(b)["party_id"] and meta["deal_id"] == deal(b)["id"]
        assert "late" not in meta and "channel" not in meta
        assert deal(b)["mode"] == "copilot"
        assert any(e["kind"] == "mode_expired" for e in b.prm.store.events(deal(b)["id"]))
        assert b.prm.store.backlog(deal(b)["id"]) == []                     # told: they count as heard
        for _ in range(6):
            tick(b, 30)
        assert len(jobs(b)) == 1                                             # once
        her(b, "在吗")                                                       # her next line: no history again
        assert len(jobs(b)) == 1 and b.relay.store.get(job["id"])["text"].endswith("在吗")
    finally:
        stop(b)


def test_the_draft_at_the_end_always_waits_for_a_person(clock, tmp_path):
    """The takeover ran out by the clock, nobody asked for this draft (the operator may have left her lines on purpose,
    2026-11-24): it waits for a person whatever the gate (faq earned auto) and 自动模式 say, its card says why, the job is
    not told it may go by itself, no 「稍等」 follows; a person's 发送 sends it once."""
    b = private(clock, tmp_path, prm_holding_min=10)
    try:
        b.prm.store.set_gate("faq", "auto", b.clock.now)
        b.prm.set_auto_mode(True)
        hand(b)
        b.clock.now += 30
        her(b, "你们家帽子多少钱")
        b.clock.now = deal(b)["mode_until"] + 1
        tick(b)
        [job] = jobs(b)
        meta = meta_of(job)
        assert meta["takeover_end"] is True and meta["takeover_lines"] == 1 and "night" not in meta
        took = b.worker_takes()
        b.finish(took["id"], draft(message_kind="faq", reply_draft="两三百的都有，我发您看看", slots={},
                                   stage_proposal="", reason="kb/合作政策.md"))
        packet = b.prm.store.packet_for_job(took["id"])
        assert packet["status"] == "pending" and packet["route"] == "review"
        assert packet["meta"]["hold"] == tt.END_HELD
        sent = len(b.texts)
        for _ in range(8):                                                   # 20 min: nothing by itself, no 「稍等」
            tick(b, 150)
        assert [t for c, t in b.texts[sent:] if c == CREATOR] == []
        assert b.prm.decide(packet["id"], "send")["ok"]
        tick(b)
        assert [t for c, t in b.texts if c == CREATOR].count("两三百的都有，我发您看看") == 1
    finally:
        stop(b)


def test_the_draft_a_person_asked_for_by_switching_back_goes_like_any_message_of_hers(clock, tmp_path):
    """The console's 恢复副驾驶 (or 「副驾驶 名字」) asked for the draft of her lines: the gates as for any message of hers
    (faq earned auto: it goes out by itself); no ``takeover_end`` in its job."""
    b = private(clock, tmp_path)
    try:
        b.prm.store.set_gate("faq", "auto", b.clock.now)
        hand(b)
        b.clock.now += 30
        her(b, "你们家帽子多少钱")
        b.clock.now += 600
        assert b.prm.deal_action("mode", {"deal_id": deal(b)["id"], "mode": "copilot"})["ok"]
        [job] = jobs(b)
        meta = meta_of(job)
        assert "takeover_end" not in meta and meta["takeover_lines"] == 1
        took = b.worker_takes()
        b.finish(took["id"], draft(message_kind="faq", reply_draft="两三百的都有，我发您看看", slots={},
                                   stage_proposal="", reason="kb/合作政策.md"))
        packet = b.prm.store.packet_for_job(took["id"])
        assert packet["status"] == "approved" and packet["route"] == "auto"
        tick(b)
        assert (CREATOR, "两三百的都有，我发您看看") in b.texts
    finally:
        stop(b)


def test_no_draft_when_a_person_answered_her_after_her_last_line(clock, tmp_path):
    b = private(clock, tmp_path)
    try:
        hand(b)
        b.clock.now += 30
        her(b, SAID[0])
        b.clock.now += 30
        hand(b, "好的稍等哈")                                                # answered (the takeover goes on)
        b.clock.now = deal(b)["mode_until"] + 1
        for _ in range(3):
            tick(b, 20)
        assert jobs(b) == []
        assert len(b.prm.store.backlog(deal(b)["id"])) == 3                  # (they go with her next message)
    finally:
        stop(b)


def test_the_consoles_switch_back_drafts_her_lines_at_once(clock, tmp_path):
    """The console's 恢复副驾驶 (``deal_action`` mode copilot): the same job at once, nothing new said anywhere; the
    takeover's end finds nothing left."""
    b = private(clock, tmp_path)
    try:
        hand(b)
        t0 = b.clock.now
        until = deal(b)["mode_until"]
        b.clock.now += 30
        her(b, SAID[0])
        before = list(b.texts)
        result = b.prm.deal_action("mode", {"deal_id": deal(b)["id"], "mode": "copilot"})   # 恢复副驾驶
        assert result["ok"] is True
        assert b.texts == before                                             # (nothing told anybody)
        [job] = jobs(b)
        assert job["text"] == f"[{stamp(t0 + 30)}] {SAID[0]}"
        assert meta_of(job)["history"] == [{"who": "operator", "text": f"[{stamp(t0)}] {HAND}"}]
        b.clock.now = until + 1
        for _ in range(3):
            tick(b, 20)
        assert len(jobs(b)) == 1
        result = b.prm.deal_action("mode", {"deal_id": deal(b)["id"], "mode": "copilot"})   # (again: copilot already)
        assert result == {"ok": True} and len(jobs(b)) == 1
    finally:
        stop(b)

def test_a_restart_in_the_middle_tells_once_and_drafts_once(clock, tmp_path):
    b = private(clock, tmp_path)
    try:
        hand(b)
        until = deal(b)["mode_until"]
        b.clock.now += 600
        t1 = b.clock.now
        her(b, SAID[0])
        restart(b)                                                           # before the line is due
        b.clock.now = t1 + tt.SETTLE_SEC + 1
        tick(b)
        assert admin(b) == [line(1, t1)]
        restart(b)
        for _ in range(3):
            tick(b, 120)
        assert admin(b) == [line(1, t1)]
        b.clock.now = until + 1
        tick(b)
        assert len(jobs(b)) == 1
        restart(b)
        for _ in range(3):
            tick(b, 20)
        assert len(jobs(b)) == 1
    finally:
        stop(b)


@pytest.mark.parametrize("away, drafted", [(60, True), (EXPIRY_LATE_SEC + 600, False)])
def test_a_takeover_that_ran_out_while_the_bot_was_stopped(clock, tmp_path, away, drafted):
    """Seen soon after its end: drafted; seen long after (the bot was not running): her lines go with her next
    message, as before."""
    b = private(clock, tmp_path)
    try:
        hand(b)
        until = deal(b)["mode_until"]
        b.clock.now += 30
        her(b, SAID[0])
        b.prm.stop()
        b.clock.now = until + away
        restart(b)
        tick(b)
        assert len(jobs(b)) == int(drafted)
        if not drafted:
            for _ in range(3):
                tick(b, 20)
            assert jobs(b) == [] and deal(b)["mode"] == "copilot"
            her(b, "在吗")
            [job] = jobs(b)
            assert [h["who"] for h in meta_of(job)["history"]] == ["operator", "creator"]
    finally:
        stop(b)


def test_a_takeover_under_way_when_the_switch_is_turned_on(clock, tmp_path):
    """Her lines recorded with the switch off (no ``chat`` kept): no line for them; a creator with no group of hers gets
    them drafted at the end all the same (her private chat is where she said them)."""
    b = private(clock, tmp_path, on=False)
    try:
        hand(b)
        b.clock.now += 600
        her(b, SAID[0])
        restart(b, prm_takeover_tell="on")
        for _ in range(3):
            tick(b, 120)
        assert admin(b) == []
        b.clock.now = deal(b)["mode_until"] + 1
        tick(b)
        [job] = jobs(b)
        assert job["chat_id"] == CREATOR and job["text"].endswith(SAID[0])
    finally:
        stop(b)


def test_a_takeover_turned_back_elsewhere_is_drafted_all_the_same(clock, tmp_path):
    """Something else looked at the deal first (``_mode``: 人工接管到期 recorded): the sweep still drafts her lines."""
    b = private(clock, tmp_path)
    try:
        hand(b)
        b.clock.now += 30
        her(b, SAID[0])
        b.clock.now = deal(b)["mode_until"] + 5
        assert b.prm._mode(deal(b), b.clock.now) == "copilot"
        tick(b)
        [job] = jobs(b)
        assert job["text"] == lines_of(b)[0]["detail"]["text"]
    finally:
        stop(b)


# ── where the lines go: the queue of the admin's chat ─────────────────────

def test_a_line_wechat_did_not_take_is_tried_again_and_kept_over_a_restart(clock, tmp_path):
    b = private(clock, tmp_path)
    try:
        hand(b)
        b.clock.now += 600
        t1 = b.clock.now
        her(b, SAID[0])
        b.send_ok = False
        tick(b, tt.SETTLE_SEC + 1)
        assert admin(b) == [line(1, t1)]                                     # tried: WeChat did not take it
        restart(b)                                                           # (the switch on: kept)
        b.send_ok = True
        tick(b, BOSS_SCAN_SEC + 1)
        assert admin(b) == [line(1, t1)] * 2                                  # sent once it went
        tick(b, BOSS_SCAN_SEC + 1)
        assert len(admin(b)) == 2
    finally:
        stop(b)


def test_a_start_with_the_switch_off_drops_what_was_kept(clock, tmp_path):
    b = private(clock, tmp_path)
    try:
        hand(b)
        b.clock.now += 600
        her(b, SAID[0])
        assert b.prm.store.meta_value(STATE)
        b.send_ok = False
        tick(b, tt.SETTLE_SEC + 1)
        owed = json.loads(b.prm.store.meta_value(AUTO_STATE))["owed"]
        assert [item[2] for item in owed] == [tt.TAG]
        restart(b, prm_takeover_tell="off")
        assert not b.prm.store.meta_value(STATE)
        assert json.loads(b.prm.store.meta_value(AUTO_STATE))["owed"] == []
        b.send_ok = True
        for _ in range(3):
            tick(b, BOSS_SCAN_SEC + 1)
        assert len(admin(b)) == 1                                            # (only the try before the restart)
    finally:
        stop(b)


@pytest.mark.parametrize("who", ["", "1234567@chatroom", "wxid_creator09"])
def test_no_admins_own_chat_keeps_and_says_nothing_but_still_drafts_at_the_end(clock, tmp_path, who):
    b = Bot(clock, tmp_path, prm_takeover_tell="on", admin_wxid=who)
    try:
        b.prm.register(CREATOR, NAME, "测试达人")
        if who.startswith("wxid_"):
            b.prm.store.add_party(who, "小雨", now=b.clock.now)             # ADMIN_WXID is a registered creator's
        assert b.prm.admin_chat_ok() is False
        hand(b)
        b.clock.now += 600
        her(b, SAID[0])
        for _ in range(3):
            tick(b, 120)
        assert [t for c, t in b.texts if c in (who, ADMIN)] == []
        assert not b.prm.store.meta_value(STATE)
        b.clock.now = deal(b)["mode_until"] + 1
        tick(b)
        assert len(jobs(b)) == 1
    finally:
        stop(b)


def test_the_macs_edge_side_has_nothing_of_it(clock, tmp_path):
    b = private(clock, tmp_path, wechat_backend="edge")
    try:
        assert b.prm.takeover_tell.on is False
        hand(b)
        b.clock.now += 600
        her(b, SAID[0])
        b.clock.now = deal(b)["mode_until"] + 1
        for _ in range(3):
            tick(b, 20)
        assert admin(b) == [] and jobs(b) == []
        assert set(lines_of(b)[0]["detail"]) == {"text"}                     # (no new keys)
        assert b.prm.store.meta_value(STATE) is None
    finally:
        stop(b)


def test_the_log_has_no_name_and_no_words(clock, tmp_path, caplog):
    b = private(clock, tmp_path)
    try:
        with caplog.at_level(logging.DEBUG):
            hand(b)
            b.clock.now += 600
            for said in SAID:
                her(b, said)
            tick(b, tt.SETTLE_SEC + 1)
            b.clock.now = deal(b)["mode_until"] + 1
            tick(b)
        assert len(admin(b)) == 1 and len(jobs(b)) == 1
        said = [r.getMessage() for r in caplog.records]
        assert any("人工接管提醒" in s for s in said)
        for word in (NAME, HAND, *SAID):
            assert not any(word in s for s in said), word
    finally:
        stop(b)


# ── groups ────────────────────────────────────────────────────────────────

def boss_group(clock, tmp_path, **prm):
    """A 老板拉的群 the scan took over (she, the boss, us), its 开场白 put away; the switch on."""
    from test_prm_boss_groups import boss_makes, make, no_opening

    b = make(clock, tmp_path, prm_takeover_tell="on", **prm)
    assert boss_makes(b) == 1
    no_opening(b)
    b.clock.now += 60
    return b


def test_in_a_group_her_lines_in_a_takeover_are_told_and_drafted_in_the_group(clock, tmp_path):
    from test_prm_boss_groups import GROUP, gmsg, own

    b = boss_group(clock, tmp_path)
    try:
        b.prm.on_own_message(own(b, "老师我来看一下"))                       # by hand in the group: taken over
        t0 = b.clock.now
        assert deal(b)["mode"] == "human"
        b.clock.now = t0 + 20
        her(b, "私下问一句，寄到哪")                                          # her private chat
        b.clock.now = t0 + 40
        b.prm.handle(gmsg(b, "好的，等你们安排"))                             # in the group
        assert lines_of(b)[-1]["detail"]["chat"] == GROUP
        b.clock.now = t0 + HAND_QUIET_SEC + 1
        tick(b)
        assert admin(b) == [line(2, t0 + 40)]
        b.clock.now = deal(b)["mode_until"] + 1
        tick(b)
        job = b.relay.store.latest_open(GROUP, drafts_only=True, system=False)
        meta = meta_of(job)
        assert meta["channel"] == "group"
        assert job["text"] == f"[{stamp(t0 + 40)}] 好的，等你们安排"           # the group's line only
        assert [h["who"] for h in meta["history"]] == ["operator", "creator"]   # her private line: a record
        assert b.relay.store.latest_open(CREATOR, drafts_only=True, system=False) is None
    finally:
        stop(b)


def test_the_bosss_ask_in_a_takeover_says_nothing_and_drafts_nothing(clock, tmp_path):
    from test_prm_boss_groups import BOSS_ID, gmsg, own

    b = boss_group(clock, tmp_path, prm_boss_asks="on")
    try:
        b.prm.on_own_message(own(b, "老师我来看一下"))
        b.clock.now += 600
        b.prm.handle(gmsg(b, "做下专属链接", sender=BOSS_ID, at_me=True))
        [ev] = lines_of(b)
        assert ev["detail"]["boss"] is True
        for _ in range(3):
            tick(b, 120)
        assert admin(b) == [] and not b.prm.store.meta_value(STATE)
        b.clock.now = deal(b)["mode_until"] + 1
        for _ in range(3):
            tick(b, 20)
        assert [j for j in jobs(b) if not meta_of(j).get("opening")] == []
    finally:
        stop(b)


@pytest.mark.parametrize("side", [True, False])
def test_her_sides_line_counts_only_with_her_side_on(clock, tmp_path, side):
    from test_group_link import BD, GROUP, gmsg, linked, own, setup

    b = setup(clock, tmp_path, prm_takeover_tell="on", **({"prm_group_her_side": "on"} if side else {}))
    try:
        linked(b, member=1)
        b.prm.on_own_message(own(b, "我看一下哈"))                            # by hand in the group: taken over
        assert deal(b)["mode"] == "human"
        b.clock.now += 600
        b.prm.handle(gmsg(b, "帽子到了，上一下链接", sender=BD))               # her 商务
        tick(b, tt.SETTLE_SEC + 1)
        assert len(admin(b)) == int(side)
        if side:
            assert admin(b)[0].startswith(f"{NAME} 在人工接管期间说了话（1 句")
            b.clock.now = deal(b)["mode_until"] + 1
            tick(b)
            job = b.relay.store.latest_open(GROUP, drafts_only=True, system=False)
            assert job is not None and "〔她那边的人〕" in job["text"]
    finally:
        stop(b)


def test_keep_copilot_on_a_hand_reply_in_a_group_takes_nothing_over_so_nothing_is_told(clock, tmp_path):
    from test_prm_boss_groups import GROUP, gmsg, own

    b = boss_group(clock, tmp_path, prm_group_keep_copilot="on")
    try:
        b.prm.on_own_message(own(b, "老师我来看一下"))
        assert deal(b)["mode"] == "copilot"
        b.clock.now += 600
        b.prm.handle(gmsg(b, "好的，等你们安排"))
        assert b.relay.store.latest_open(GROUP, drafts_only=True, system=False) is not None   # drafted at once
        for _ in range(3):
            tick(b, 120)
        assert admin(b) == [] and not b.prm.store.meta_value(STATE)
    finally:
        stop(b)
