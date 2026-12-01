"""说了「稍等」以后没下文时提醒管理员 (PRM_OWED_TELL, 2026-11-25; src/prm/owed_tell.py).

The operator asked: once automatic replies are on, will the bot say 「稍等」 and then nothing follows?  It did (a real
case of that day, every detail here invented): the bot's ack went out in a group by itself, its draft promising to
check with the boss waited for a person, and nothing knew we had promised to come back.  With the switch on, a promise
of ours (the bot's holding reply or ack, a sent draft marked for a person or whose words promise, a line typed by hand
that promises) with no real answer in that chat PRM_OWED_TELL_MIN minutes later gets one line in the admin's own chat,
a second, shorter one PRM_OWED_TELL_AGAIN_MIN minutes later, then silence.  With the switch off everything is as
before.

The relay and the PRM service are real (test_prm's Bot: a fake WeChat records every message the bot sends); the groups
are test_prm_boss_groups' fake with test_prm_boss_at_tell's reader and group names; a fake clock.  Every name, id and
line is made up: she is 小美, the boss 老板测试, our account 商务号.
"""

import json
import logging
import time

import pytest

from test_prm import ADMIN, CREATOR, Bot, Clock, draft
from test_prm_lifecycle import own as own_private

from src.prm import owed_tell as ot
from src.prm.boss_groups import AUTO_STATE, BOSS_SCAN_SEC
from src.prm.service import HOLDING_TEXT, SETTLE_SEC, PrmService
from src.relay.service import MAX_AGE_SEC

NAME = "小美"
ASKED = "上架那款的到手价好像不对"                  # hers (made up)
PROMISE = "这个我去跟老板核对一下，稍后回您哈"        # a draft that promises (made up)
REASON = "到手价要老板定"
HOLD_MIN = 10 * 60                                  # PRM_HOLDING_MIN's default
MIN = 20 * 60                                       # PRM_OWED_TELL_MIN's default
AGAIN = 120 * 60                                    # PRM_OWED_TELL_AGAIN_MIN's default


@pytest.fixture
def clock():
    return Clock(time.mktime((2026, 11, 25, 14, 0, 0, 0, 0, -1)))


def hm(at):
    return time.strftime("%H:%M", time.localtime(at))


def first(when, minutes, points, *, name=NAME, where="（私聊）", dismiss=False):
    """The first line, word for word."""
    rows = [f"{name}{where}在等我们的下文：{when}，{minutes} 分钟了还没回她"] + [f"· {p}" for p in points if p]
    rows.append("回了她（机器人发的、你亲手打的都算）就不再提醒")
    if dismiss:
        rows.append(f"不用回的话：回「不用提醒 {name}」")
    return "\n".join(rows)


def again(at, words, minutes, waits, *, name=NAME, where="（私聊）"):
    """The second line, word for word."""
    return (f"{name}{where}还在等我们的下文：{hm(at)} 说的「{words}」，到现在 {minutes} 分钟了\n· {waits}\n"
            "这件事不再提醒了")


def private(clock, tmp_path, on=True, **prm):
    b = Bot(clock, tmp_path, **({"prm_owed_tell": "on"} if on else {}), **prm)
    b.prm.register(CREATOR, NAME, "测试达人")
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


def her(b, text=ASKED, chat=CREATOR):
    b.prm.handle(b.msg(text, chat=chat))


def write(b, chat=CREATOR, **d):
    """The Mac takes the chat's newest job and drafts it (a money draft marked for a person unless ``d`` says
    otherwise): the packet."""
    job = b.relay.store.latest_open(chat, drafts_only=True, system=False)
    b.clock.now += SETTLE_SEC + 1
    assert b.relay.next_job(0, ("prm",))["id"] == job["id"]
    values = {"message_kind": "money", "reply_draft": PROMISE, "needs_attention": True, "reason": REASON, "slots": {},
              "stage_proposal": ""}
    values.update(d)
    b.finish(job["id"], draft(**values))
    return b.prm.store.packet_for_job(job["id"])


def tick(b, secs=0):
    b.clock.now += secs
    b.prm.tick()


def run_to(b, at, step=60):
    """The sender thread's rounds until ``at``."""
    while b.clock.now + step <= at:
        tick(b, step)
    b.clock.now = at
    b.prm.tick()


def told(b):
    """The lines of this feature in the admin's chat."""
    return [t for c, t in b.texts if c == ADMIN and "在等我们的下文" in t]


def deal(b):
    return b.prm.store.deal_of(b.prm.store.party_by_wxid(CREATOR, include_inactive=True)["id"])


def owed(b):
    raw = json.loads(b.prm.store.meta_value(AUTO_STATE) or "{}")
    return [item for item in raw.get("owed") or [] if len(item) == 3 and item[2] == ot.TAG]


def held(b):
    """Her message, a draft marked for a person waiting, the bot's holding reply after PRM_HOLDING_MIN: (packet, when
    the holding reply went)."""
    her(b)
    packet = write(b)
    assert packet["status"] == "pending"
    start = b.clock.now
    run_to(b, start + HOLD_MIN)
    assert (CREATOR, HOLDING_TEXT) in b.texts
    return packet, b.clock.now


# ── what is a promise, what is an answer ────────────────────────────────────

@pytest.mark.parametrize("text", [
    "好的稍等", "请稍候", HOLDING_TEXT, "收到～您说的我都记下啦，明早第一时间回复您哈～",
    "收到～您说的我都记下啦，稍后确认好第一时间回复您哈～", PROMISE, "这边核实下哈", "我问问仓库", "问一下老板再说",
    "帮您查一下", "晚点告诉您", "一会儿给您回复", "确认好了马上发您", "等我确认", "我跟同事商量下",
    "发货的事稍等，我问一下同事", "单号我确认一下，稍后回您"])
def test_words_that_promise_to_come_back(text):
    assert ot.promise_words(text)


@pytest.mark.parametrize("text", [
    "小美，这一包是 3 顶，另外 2 顶还在配货，单号一出来马上发您",
    "另外一顶还在配货，单号出来第一时间发您", "样品今天安排寄出，寄出后第一时间把单号同步给您",
    "样品发出后马上告诉您"])
def test_the_waybill_that_follows_the_shipping_is_no_promise_of_minutes(text):
    # (samples leave within the day or the next: twenty minutes later nobody is "waiting for us")
    assert not ot.promise_words(text)


@pytest.mark.parametrize("text", [
    "确认一下：小美，手机〈手机1〉。", "好的老师～这就安排", "您确认一下收货地址哈", "我们核对过了，没问题",
    "帮您问过了，有货", "我想问一下您是哪个平台", "到手价是 239，已经改好了", "我们确认一下：浙江杭州", "收到", ""])
def test_words_that_do_not(text):
    assert not ot.promise_words(text)


def packet(**kw):
    values = {"id": 9, "tool": "message.send", "attachments": [], "needs_attention": False, "edited": 0, "meta": {},
              "route": "review", "kind": "faq"}
    values.update(kw)
    return values


def test_what_a_draft_that_went_out_is():
    judge = ot.judge_packet
    assert judge(packet(meta={"opening": {"by": "console"}}), PROMISE, False) is None          # a 开场白: never
    assert judge(packet(meta={"boss_dm": {"boss": "老板"}}), PROMISE, True) is None           # to a boss's chat
    assert judge(packet(tool="buyin.reply"), PROMISE, True) is None                          # a 百应 draft
    assert judge(packet(tool="dy.designated_commission"), PROMISE, True) == ot.ANSWER        # verified platform
    assert judge(packet(attachments=[{"name": "a.jpg"}]), PROMISE, True) == ot.ANSWER        # a file with it
    assert judge(packet(), "链接在这 https://example.invalid/x 稍等", True) == ot.ANSWER       # a link
    assert judge(packet(kind="shipping_notice"), "已寄出，顺丰 SF1234567890123", False) == ot.ANSWER
    assert judge(packet(), PROMISE, True) == ot.PROMISE                                       # its words
    assert judge(packet(), PROMISE, False) == ot.PROMISE                                      # (ours: words count)
    assert judge(packet(needs_attention=1), "这款是羊毛的", True) == ot.ANSWER                  # only words promise
    assert judge(packet(needs_attention=1, edited=1), "这款是羊毛的", True) == ot.ANSWER
    assert judge(packet(needs_attention=1), PROMISE, True) == ot.PROMISE
    assert judge(packet(needs_attention=1), "这款是羊毛的", False) is None                     # nothing of hers
    assert judge(packet(), "这款是羊毛的", True) == ot.ANSWER
    assert judge(packet(), "拿到了吗？合适吗？", False) is None                                 # our own initiative
    assert judge(packet(), "", True) is None


def test_what_a_line_by_hand_is():
    assert ot.judge_hand("我问一下老板哈") == ot.PROMISE
    assert ot.judge_hand("到手价是 239") == ot.ANSWER
    assert ot.judge_hand("[图片]") == ot.ANSWER
    assert ot.judge_hand("稍等，链接 https://example.invalid/y") == ot.ANSWER
    assert ot.judge_hand("  ") is None


def test_the_settings_as_used():
    from types import SimpleNamespace as NS

    assert ot.switch_on(NS(prm_owed_tell="on")) and not ot.switch_on(NS())
    assert not ot.switch_on(NS(prm_owed_tell="on", wechat_backend="edge"))
    assert (ot.minutes_of(NS()), ot.again_of(NS())) == (20, 120)
    assert (ot.minutes_of(NS(prm_owed_tell_min=1)), ot.minutes_of(NS(prm_owed_tell_min=999))) == (5, 240)
    assert (ot.again_of(NS(prm_owed_tell_again_min=0)), ot.again_of(NS(prm_owed_tell_again_min=10))) == (0, 30)
    assert (ot.minutes_of(NS(prm_owed_tell_min="x")), ot.again_of(NS(prm_owed_tell_again_min=None))) == (20, 120)
    assert ot.quiet_of(NS()) == ot.quiet_of(NS(prm_owed_tell_quiet="23:00-08:00")) == (23 * 60, 8 * 60)
    assert ot.quiet_of(NS(prm_owed_tell_quiet="")) is None                    # (set empty: never held)
    assert ot.quiet_of(NS(prm_owed_tell_quiet="nonsense")) == (23 * 60, 8 * 60)
    assert ot.quiet_of(NS(prm_owed_tell_quiet="12:30-13:30")) == (750, 810)
    at = time.mktime((2026, 11, 25, 23, 10, 0, 0, 0, -1))
    assert ot.quiet_end((23 * 60, 8 * 60), at) == time.mktime((2026, 11, 26, 8, 0, 0, 0, 0, -1))
    at = time.mktime((2026, 11, 26, 2, 0, 0, 0, 0, -1))
    assert ot.quiet_end((23 * 60, 8 * 60), at) == time.mktime((2026, 11, 26, 8, 0, 0, 0, 0, -1))


# ── the switch off: as before ─────────────────────────────────────────────

def test_off_nothing_is_kept_or_said(clock, tmp_path):
    b = private(clock, tmp_path, on=False, prm_wechat_commands="on")
    try:
        assert b.prm.owed_tell.on is False
        held(b)
        b.prm.on_own_message(own_private(b, "我问一下老板哈"))
        run_to(b, b.clock.now + 4 * 3600, step=300)
        assert told(b) == [] and b.prm.store.meta_value(ot.STATE) is None and owed(b) == []
        # 「不用提醒 名字」 is no command with the switch off: it goes where it went before
        assert b.prm.deal_commands.admin_command(f"不用提醒 {NAME}", b.msg(f"不用提醒 {NAME}", chat=ADMIN)) is None
        run = b.prm.deal_commands.admin_command("指令", b.msg("指令", chat=ADMIN))
        assert "不用提醒" not in run()
    finally:
        stop(b)


# ── a private chat ────────────────────────────────────────────────────────

def test_a_holding_reply_with_its_draft_waiting_is_told_once_then_once_more_then_never(clock, tmp_path):
    b = private(clock, tmp_path)
    try:
        packet, said = held(b)
        number = packet["id"]
        run_to(b, said + MIN - 60)
        assert told(b) == []
        run_to(b, said + MIN)
        waits = f"草稿 #{number} 在控制台「待审批」里等你"
        assert told(b) == [first(f"{hm(said)} 机器人说了「{HOLDING_TEXT}」", 20,
                                 [f"她说的：「{ASKED}」", f"草稿要注意：{REASON}", waits])]
        run_to(b, said + MIN + AGAIN - 60)
        assert len(told(b)) == 1
        run_to(b, said + MIN + AGAIN)
        assert told(b)[1] == again(said, HOLDING_TEXT, 140, waits)
        run_to(b, said + MIN + 3 * AGAIN, step=600)
        assert len(told(b)) == 2 and ot.OwedTell.status(b.prm.owed_tell)["rounds"] == {}
        assert not [t for c, t in b.texts if c == CREATOR and t != HOLDING_TEXT]   # (nothing to her from this)
    finally:
        stop(b)


def test_with_review_in_wechat_the_line_names_the_notified_draft_as_its_notice_answers(clock, tmp_path):
    b = private(clock, tmp_path, prm_wechat_review="on")
    try:
        packet, said = held(b)
        assert any(t.startswith(f"#{packet['id']} 草稿") for c, t in b.texts if c == ADMIN)   # (its own notice)
        run_to(b, said + MIN)
        n = packet["id"]
        assert told(b)[0].endswith(f"· 草稿 #{n} 在等你：引用微信里 #{n} 那条通知回 1 就发出（不引用就回「发 {n}」）\n"
                                   "回了她（机器人发的、你亲手打的都算）就不再提醒")
    finally:
        stop(b)


def test_again_zero_says_it_once(clock, tmp_path):
    b = private(clock, tmp_path, prm_owed_tell_again_min=0)
    try:
        _, said = held(b)
        run_to(b, said + MIN + 6 * 3600, step=600)
        assert len(told(b)) == 1 and b.prm.owed_tell.status()["rounds"] == {}
    finally:
        stop(b)


def test_the_minutes_setting_is_used(clock, tmp_path):
    b = private(clock, tmp_path, prm_owed_tell_min=5)
    try:
        _, said = held(b)
        run_to(b, said + 5 * 60)
        assert len(told(b)) == 1 and "5 分钟了还没回她" in told(b)[0]
    finally:
        stop(b)


def test_a_draft_that_answers_her_settles_it(clock, tmp_path):
    b = private(clock, tmp_path)
    try:
        packet, said = held(b)
        assert b.prm.decide(packet["id"], "edit", "到手价是 239，链接里已经改好了")["ok"]
        tick(b)
        assert b.prm.store.packet(packet["id"])["status"] == "sent"
        run_to(b, said + MIN + AGAIN, step=300)
        assert told(b) == [] and b.prm.owed_tell.status()["rounds"] == {}
    finally:
        stop(b)


def test_her_own_later_line_and_a_waiting_draft_settle_nothing(clock, tmp_path):
    b = private(clock, tmp_path)
    try:
        _, said = held(b)
        b.clock.now = said + 5 * 60
        her(b, "在吗")
        newer = write(b, reply_draft="我再确认一下，马上回您")
        assert newer["status"] == "pending"
        run_to(b, newer["created_at"] + HOLD_MIN)                       # (her new round: a new holding reply)
        assert [t for c, t in b.texts if c == CREATOR] == [HOLDING_TEXT] * 2
        second = b.clock.now
        run_to(b, said + MIN)
        assert told(b) == []                                            # (renewed by the newer promise)
        run_to(b, second + MIN)
        assert told(b) == [first(f"{hm(said)} 起说了 2 次要回她，最近一次 {hm(second)} 机器人说「{HOLDING_TEXT}」",
                                 int(second + MIN - said) // 60,
                                 [f"她说的：「{ASKED}／在吗」", f"草稿要注意：{REASON}",
                                  f"草稿 #{newer['id']} 在控制台「待审批」里等你"])]
    finally:
        stop(b)


def test_a_draft_a_person_sent_that_promises_is_one(clock, tmp_path):
    b = private(clock, tmp_path)
    try:
        her(b)
        packet = write(b)
        assert b.prm.decide(packet["id"], "send")["ok"]
        tick(b)
        sent = b.clock.now
        assert (CREATOR, PROMISE) in b.texts
        run_to(b, sent + MIN)
        assert told(b) == [first(f"{hm(sent)} 你批的草稿说了「{PROMISE}」", 20,
                                 [f"她说的：「{ASKED}」", f"草稿要注意：{REASON}", ot.WAIT_NONE])]
    finally:
        stop(b)


@pytest.mark.parametrize("before", [False, True], ids=["no-round", "a-holding-round-open"])
def test_a_draft_marked_for_a_person_without_promise_words_approved_as_written_is_an_answer(clock, tmp_path, before):
    """The false alarm that must not be: a draft marked for a person for another reason (a picture, a gate's note),
    no promise in its words, approved unchanged with 「1」: a real answer, no round (and one open before is settled)."""
    answer = "好的老师，这款现在有现货，明天就能安排"
    b = private(clock, tmp_path)
    try:
        her(b)
        packet = write(b, message_kind="faq", reply_draft=answer, reason="她发了图片，模型看不到")
        if before:                                                      # (it waited: the holding reply went)
            run_to(b, b.clock.now + HOLD_MIN)
            assert (CREATOR, HOLDING_TEXT) in b.texts and b.prm.owed_tell.status()["rounds"]
        said = b.clock.now
        assert b.prm.store.packet(packet["id"])["needs_attention"]
        assert b.prm.decide(packet["id"], "send")["ok"]
        tick(b)
        assert (CREATOR, answer) in b.texts and b.prm.store.packet(packet["id"])["edited"] == 0
        assert b.prm.owed_tell.status()["rounds"] == {}
        run_to(b, said + MIN + AGAIN + 60, step=300)
        assert told(b) == []
    finally:
        stop(b)


def test_in_auto_mode_the_transition_line_that_went_by_itself_is_one(clock, tmp_path):
    b = private(clock, tmp_path)
    try:
        assert b.prm.set_auto_mode(True)["ok"]
        her(b)
        line = "收到～这个我确认一下，稍后回复您哈"
        packet = write(b, message_kind="other", reply_draft=line)
        assert (packet["status"], packet["route"]) == ("approved", "night")
        tick(b)
        sent = b.clock.now
        assert (CREATOR, line) in b.texts
        run_to(b, sent + MIN)
        assert told(b) == [first(f"{hm(sent)} 机器人说了「{line}」", 20,
                                 [f"她说的：「{ASKED}」", f"草稿要注意：{REASON}", ot.WAIT_NONE])]
    finally:
        stop(b)


def test_a_promise_typed_by_hand_is_one_and_says_what_she_asked(clock, tmp_path):
    b = private(clock, tmp_path)
    try:
        her(b)
        write(b)
        b.clock.now += 60
        typed = b.clock.now
        b.prm.on_own_message(own_private(b, "这个我问一下老板哈"))
        assert deal(b)["mode"] == "human"                              # (as before: a person has her deal)
        run_to(b, typed + MIN)
        assert told(b) == [first(f"{hm(typed)} 你说了「这个我问一下老板哈」", 20,
                                 [f"她说的：「{ASKED}」", f"草稿要注意：{REASON}", ot.WAIT_NONE])]
    finally:
        stop(b)


def test_a_line_by_hand_that_answers_settles_it_and_one_read_late_promises_nothing(clock, tmp_path):
    b = private(clock, tmp_path)
    try:
        _, said = held(b)
        b.clock.now = said + 60
        b.prm.on_own_message(own_private(b, "到手价是 239，已经改好了"))
        run_to(b, said + MIN + 60)
        assert told(b) == []
        b.prm.on_own_message(own_private(b, "我问一下老板哈", ts=b.clock.now - MAX_AGE_SEC - 60))   # (read late)
        run_to(b, b.clock.now + MIN + 60)
        assert told(b) == [] and b.prm.owed_tell.status()["rounds"] == {}
    finally:
        stop(b)


def test_more_promises_in_one_chat_are_one_line_due_after_the_newest(clock, tmp_path):
    b = private(clock, tmp_path)
    try:
        _, said = held(b)
        b.clock.now = said + 15 * 60
        typed = b.clock.now
        b.prm.on_own_message(own_private(b, "我再跟老板确认下"))
        run_to(b, said + MIN)
        assert told(b) == []                                            # (renewed: its own minutes)
        run_to(b, typed + MIN)
        [line] = told(b)
        assert line.startswith(f"{NAME}（私聊）在等我们的下文：{hm(said)} 起说了 2 次要回她，最近一次 {hm(typed)} "
                               "你说「我再跟老板确认下」，35 分钟了还没回她\n")
    finally:
        stop(b)


@pytest.mark.parametrize("how", ["stopped", "paused", "hold", "closed"])
def test_a_stopped_paused_or_shelved_deal_is_told_nothing(clock, tmp_path, how):
    b = private(clock, tmp_path)
    try:
        _, said = held(b)
        d = deal(b)
        if how == "stopped":
            b.prm.set_active(d["party_id"], False)
        elif how == "paused":
            assert b.prm.deal_action("mode", {"deal_id": d["id"], "mode": "paused"})["ok"]
        else:
            assert b.prm.deal_action("stage", {"deal_id": d["id"], "stage": how})["ok"]
        run_to(b, said + MIN + 60)
        assert told(b) == [] and b.prm.owed_tell.status()["rounds"] == {}
    finally:
        stop(b)


def at(day, hour, minute=0):
    return time.mktime((2026, 11, day, hour, minute, 0, 0, 0, -1))


def promise_at(b, when):
    """A promise by hand at ``when`` (this PC's clock): its round's check is due PRM_OWED_TELL_MIN later."""
    b.clock.now = when
    b.prm.on_own_message(own_private(b, "这个我问一下老板哈"))
    assert b.prm.owed_tell.status()["rounds"]


def test_due_just_before_the_quiet_hours_goes_at_once(clock, tmp_path):
    b = private(clock, tmp_path)
    try:
        promise_at(b, at(25, 22, 30))                                   # due 22:50
        run_to(b, at(25, 22, 50))
        assert len(told(b)) == 1 and "22:30 你说了" in told(b)[0]
    finally:
        stop(b)


def test_due_inside_the_quiet_hours_goes_when_they_end_and_the_second_counts_from_then(clock, tmp_path):
    b = private(clock, tmp_path)
    try:
        promise_at(b, at(25, 22, 50))                                   # due 23:10: held
        run_to(b, at(26, 7, 59), step=600)
        assert told(b) == []
        run_to(b, at(26, 8, 0))
        assert len(told(b)) == 1 and "，550 分钟了还没回她" in told(b)[0]          # (22:50 → 08:00)
        run_to(b, at(26, 9, 59))
        assert len(told(b)) == 1
        run_to(b, at(26, 10, 0))                                        # (120 min after the first went)
        assert len(told(b)) == 2 and "到现在 670 分钟了" in told(b)[1]
    finally:
        stop(b)


def test_the_second_line_due_inside_the_quiet_hours_is_held_too(clock, tmp_path):
    b = private(clock, tmp_path)
    try:
        promise_at(b, at(25, 21, 0))                                    # first 21:20, second due 23:20: held
        run_to(b, at(25, 21, 20))
        assert len(told(b)) == 1
        run_to(b, at(26, 7, 59), step=600)
        assert len(told(b)) == 1
        run_to(b, at(26, 8, 0))
        assert len(told(b)) == 2 and b.prm.owed_tell.status()["rounds"] == {}
    finally:
        stop(b)


def test_set_empty_the_quiet_hours_hold_nothing(clock, tmp_path):
    b = private(clock, tmp_path, prm_owed_tell_quiet="")
    try:
        promise_at(b, at(25, 23, 30))
        run_to(b, at(25, 23, 50))
        assert len(told(b)) == 1
    finally:
        stop(b)


def test_the_night_window_and_auto_mode_change_nothing(clock, tmp_path):
    """PRM_NIGHT_AUTO_HOURS 18:00-09:00, 自动模式 on: a promise at 18:30 is told at 18:50 (creators go live then)."""
    b = private(clock, tmp_path, prm_night_auto_hours="18:00-09:00")
    try:
        assert b.prm.set_auto_mode(True)["ok"]
        promise_at(b, at(25, 18, 30))
        run_to(b, at(25, 18, 50))
        assert len(told(b)) == 1
    finally:
        stop(b)


def test_a_round_held_past_a_day_from_its_promise_still_goes_but_not_a_day_after_its_hold(clock, tmp_path):
    """Held by the quiet hours (20:00-19:00 here, MIN 240): due 20:00, held till 19:00 the next day, 27 h after the
    promise: it goes (never dropped for its hold).  A bot that does not look again for more than a day after the end it
    was held to drops it unsaid."""
    b = private(clock, tmp_path, prm_owed_tell_min=240, prm_owed_tell_quiet="20:00-19:00")
    try:
        promise_at(b, at(25, 16, 0))
        run_to(b, at(26, 18, 50), step=1800)
        assert told(b) == []
        run_to(b, at(26, 19, 0))
        assert len(told(b)) == 1
    finally:
        stop(b)
    b = private(clock, tmp_path / "again", prm_owed_tell_min=240, prm_owed_tell_quiet="20:00-19:00")
    try:
        promise_at(b, at(25, 16, 0))
        run_to(b, at(25, 20, 5))                                        # held till 19:00 on the 26th
        assert b.prm.owed_tell.status()["rounds"]
        b.clock.now = at(27, 19, 30)                                    # (the bot was not running meanwhile)
        b.prm.tick()
        assert told(b) == [] and b.prm.owed_tell.status()["rounds"] == {}
    finally:
        stop(b)


# ── 不用提醒 (合作单指令) ─────────────────────────────────────────────────────

def test_with_deal_commands_on_the_line_offers_the_command_and_it_settles(clock, tmp_path):
    b = private(clock, tmp_path, prm_wechat_commands="on")
    try:
        _, said = held(b)
        run_to(b, said + MIN)
        [line] = told(b)
        assert line.endswith(f"不用回的话：回「不用提醒 {NAME}」")
        listed = b.prm.deal_commands.admin_command("指令", b.msg("指令", chat=ADMIN))()
        assert "不用提醒 名字 — " in listed and listed.index("合作单 名字") < listed.index("不用提醒 名字")
        run = b.prm.deal_commands.admin_command(f"不用提醒 {NAME}", b.msg(f"不用提醒 {NAME}", chat=ADMIN))
        assert run() == f"{NAME}：不再提醒她在等下文的事了（1 件）：她那边什么都没发"
        assert b.prm.owed_tell.status()["rounds"] == {}
        run_to(b, said + MIN + AGAIN + 60, step=300)
        assert len(told(b)) == 1                                        # (no second line)
        again_run = b.prm.deal_commands.admin_command(f"不用提醒 {NAME}", b.msg(f"不用提醒 {NAME}", chat=ADMIN))
        assert again_run() == f"{NAME}：现在没有她在等下文的提醒"
        assert [t for c, t in b.texts if c == CREATOR] == [HOLDING_TEXT]
    finally:
        stop(b)


# ── another feature told it first ────────────────────────────────────────

def test_a_takeover_line_about_her_first_means_no_line_of_this(clock, tmp_path):
    """PRM_TAKEOVER_TELL told the admin of her lines in the takeover the promise by hand started: one matter, one
    line."""
    b = private(clock, tmp_path, prm_takeover_tell="on")
    try:
        typed = b.clock.now
        b.prm.on_own_message(own_private(b, "这个我问一下老板哈"))
        b.clock.now += 60
        her(b, "好的，等你")
        run_to(b, typed + 6 * 60)
        assert any("在人工接管期间说了话" in t for c, t in b.texts if c == ADMIN)
        run_to(b, typed + MIN + AGAIN + 60, step=300)
        assert told(b) == []
    finally:
        stop(b)


def test_without_that_line_the_promise_by_hand_in_a_takeover_is_told(clock, tmp_path):
    b = private(clock, tmp_path, prm_takeover_tell="on")
    try:
        typed = b.clock.now
        b.prm.on_own_message(own_private(b, "这个我问一下老板哈"))
        run_to(b, typed + MIN)
        assert len(told(b)) == 1
        assert not any("在人工接管期间说了话" in t for c, t in b.texts if c == ADMIN)
    finally:
        stop(b)


# ── where the lines go, restarts, who has none of it ──────────────────────

def test_a_line_wechat_did_not_take_is_tried_again_and_kept_over_a_restart(clock, tmp_path):
    b = private(clock, tmp_path)
    try:
        _, said = held(b)
        b.send_ok = False
        run_to(b, said + MIN)
        assert len(told(b)) == 1 and len(owed(b)) == 1                  # tried: WeChat did not take it
        restart(b)
        b.send_ok = True
        tick(b, BOSS_SCAN_SEC + 1)
        assert len(told(b)) == 2 and told(b)[0] == told(b)[1] and owed(b) == []
    finally:
        stop(b)


def test_a_restart_with_the_switch_on_keeps_the_round(clock, tmp_path):
    b = private(clock, tmp_path)
    try:
        _, said = held(b)
        restart(b)
        run_to(b, said + MIN)
        assert len(told(b)) == 1
    finally:
        stop(b)


def test_a_start_with_the_switch_off_drops_what_was_kept_and_the_line_owed(clock, tmp_path):
    b = private(clock, tmp_path)
    try:
        _, said = held(b)
        b.send_ok = False
        run_to(b, said + MIN)
        assert b.prm.store.meta_value(ot.STATE) and len(owed(b)) == 1
        restart(b, prm_owed_tell="off")
        assert not b.prm.store.meta_value(ot.STATE) and owed(b) == []
        b.send_ok = True
        run_to(b, said + MIN + AGAIN + 60, step=300)
        assert len(told(b)) == 1                                        # (only the try before the restart)
    finally:
        stop(b)


@pytest.mark.parametrize("who", ["", "1234567@chatroom", "wxid_creator09"])
def test_no_admins_own_chat_keeps_and_says_nothing(clock, tmp_path, who):
    b = Bot(clock, tmp_path, prm_owed_tell="on", admin_wxid=who)
    try:
        b.prm.register(CREATOR, NAME, "测试达人")
        if who.startswith("wxid_"):
            b.prm.store.add_party(who, "小雨", now=b.clock.now)
        assert b.prm.admin_chat_ok() is False
        _, said = held(b)
        run_to(b, said + MIN + 60)
        assert [t for c, t in b.texts if c in (who, ADMIN)] == []
        assert not b.prm.store.meta_value(ot.STATE)
    finally:
        stop(b)


def test_the_macs_edge_side_has_nothing_of_it(clock, tmp_path):
    b = private(clock, tmp_path, wechat_backend="edge")
    try:
        assert b.prm.owed_tell.on is False
    finally:
        stop(b)


def test_the_log_has_no_name_and_no_words(clock, tmp_path, caplog):
    b = private(clock, tmp_path)
    try:
        with caplog.at_level(logging.DEBUG):
            _, said = held(b)
            b.prm.on_own_message(own_private(b, "这个我问一下老板哈"))
            run_to(b, b.clock.now + MIN + AGAIN, step=300)
        assert len(told(b)) == 2
        said_log = [r.getMessage() for r in caplog.records if "没下文提醒" in r.getMessage()]
        assert said_log
        for word in (NAME, ASKED, PROMISE, HOLDING_TEXT, "这个我问一下老板哈", REASON, CREATOR):
            assert not any(word in s for s in said_log), word
    finally:
        stop(b)


# ── a group: the real case ────────────────────────────────────────────────

ASK = "@商务号 今晚那几款的口令发一下"                # the boss's (made up)
WAITS = "这两款的口令我去跟老板核对一下，稍后回您～"    # held: 「两款」 is no safe 过渡话 in 自动模式
ACK = "好的稍等"                                      # PRM_BOSS_ASK_ACK's default


def group(clock, tmp_path, **prm):
    """A 老板拉的群 the scan took over (she, the boss, us; test_prm_boss_at_tell's backend: its name, its reader),
    PRM_BOSS_ASKS and PRM_AUTO_MODE_GROUPS on, 自动模式 on, its 开场白 put away."""
    from test_prm_boss_at_tell import AtBackend
    from test_prm_boss_groups import boss_makes, make, no_opening

    b = make(clock, tmp_path, backend=AtBackend(), prm_owed_tell="on", prm_boss_asks="on",
             prm_auto_mode_groups="on", **prm)
    assert boss_makes(b) == 1
    no_opening(b)
    assert b.prm.set_auto_mode(True)["ok"]
    b.clock.now = round(b.clock.now / 60) * 60 + 60
    return b


def boss_asks(b):
    from test_prm_boss_groups import BOSS_ID, gmsg

    b.prm.handle(gmsg(b, ASK, sender=BOSS_ID, at_me=True))


def test_the_real_case_the_ack_went_its_draft_waits_the_admin_is_told(clock, tmp_path):
    """The boss asks in the group, the ack goes by itself, the draft (marked for a person, no safe 过渡话) waits and is
    told in WeChat; PRM_BOSS_AT_TELL counts that as seen to.  20 minutes after the ack: one line naming the group, his
    ask, the draft's reason and how to answer it in the group; 120 minutes later a shorter one; never anything in the
    group or to the boss from it."""
    from test_prm_boss_groups import GROUP, GROUP_NAME

    b = group(clock, tmp_path, prm_wechat_review="on", prm_boss_at_tell="on")
    try:
        boss_asks(b)
        assert b.prm.send_boss_ask_acks() == 1
        acked = b.clock.now
        assert b.texts[-1] == (GROUP, ACK)
        packet = write(b, chat=GROUP, message_kind="other", reply_draft=WAITS, reason="口令要老板给")
        assert packet["status"] == "pending"
        run_to(b, acked + MIN)
        n = packet["id"]
        where = f"（群「{GROUP_NAME}」里）"
        waits = f"草稿 #{n} 在等你：引用微信里 #{n} 那条通知回 1 就发到群里（群里的一定要引用）"
        assert told(b) == [first(f"{hm(acked)} 机器人说了「{ACK}」", 20,
                                 ["老板交代的：「@商务号 今晚那几款的口令发一下」", "草稿要注意：口令要老板给", waits],
                                 where=where)]
        assert not [t for c, t in b.texts if c == ADMIN and "艾特了我们" in t]       # (PRM_BOSS_AT_TELL: seen to)
        run_to(b, acked + MIN + AGAIN, step=300)
        assert told(b)[1] == again(acked, ACK, 140, waits, where=where)
        assert [t for c, t in b.texts if c == GROUP] == [ACK]
    finally:
        stop(b)


def test_in_the_group_the_draft_sent_there_settles_it(clock, tmp_path):
    from test_prm_boss_groups import GROUP

    b = group(clock, tmp_path)
    try:
        boss_asks(b)
        assert b.prm.send_boss_ask_acks() == 1
        acked = b.clock.now
        packet = write(b, chat=GROUP, message_kind="other", reply_draft=WAITS, reason="口令要老板给")
        assert b.prm.decide(packet["id"], "edit", "口令在这：ABCD1234，复制到抖音打开")["ok"]
        tick(b)
        assert b.prm.store.packet(packet["id"])["status"] == "sent"
        run_to(b, acked + MIN + 60)
        assert told(b) == []
    finally:
        stop(b)


def test_a_line_by_hand_in_the_group_that_answers_settles_it(clock, tmp_path):
    from test_prm_boss_groups import GROUP, own

    b = group(clock, tmp_path)
    try:
        boss_asks(b)
        assert b.prm.send_boss_ask_acks() == 1
        acked = b.clock.now
        write(b, chat=GROUP, message_kind="other", reply_draft=WAITS, reason="口令要老板给")
        b.clock.now += 60
        b.prm.on_own_message(own(b, "口令发群里了，大家看一下"))
        run_to(b, acked + MIN + 60)
        assert told(b) == []
    finally:
        stop(b)


def test_when_the_boss_at_line_told_the_group_first_this_says_nothing(clock, tmp_path):
    """The ack went, the draft job failed: PRM_BOSS_AT_TELL tells the admin of the group after its 10 minutes (the ack
    alone is no answer to it); this feature's check later says nothing (one matter, one line)."""
    from test_prm_boss_groups import GROUP

    b = group(clock, tmp_path, prm_boss_at_tell="on")
    try:
        boss_asks(b)
        assert b.prm.send_boss_ask_acks() == 1
        acked = b.clock.now
        job = b.relay.store.latest_open(GROUP, drafts_only=True, system=False)
        b.clock.now += SETTLE_SEC + 1
        assert b.relay.next_job(0, ("prm",))["id"] == job["id"]
        b.finish(job["id"], ok=False, text="出错了")
        run_to(b, acked + MIN + AGAIN + 60, step=60)
        assert [t for c, t in b.texts if c == ADMIN and "艾特了我们" in t]
        assert told(b) == []
    finally:
        stop(b)


def test_the_group_no_longer_drafted_in_for_her_settles_it(clock, tmp_path):
    from test_prm_boss_groups import GROUP

    b = group(clock, tmp_path)
    try:
        boss_asks(b)
        assert b.prm.send_boss_ask_acks() == 1
        acked = b.clock.now
        write(b, chat=GROUP, message_kind="other", reply_draft=WAITS, reason="口令要老板给")
        assert b.prm.deal_action("group_unlink", {"deal_id": deal(b)["id"], "chat": GROUP})["ok"]
        run_to(b, acked + MIN + 60)
        assert told(b) == []
    finally:
        stop(b)


@pytest.mark.parametrize("case", ["takeover", "boss_at"])
def test_without_the_other_features_word_the_same_case_is_told(clock, tmp_path, monkeypatch, case):
    """The two cases above say nothing because of ``told_elsewhere`` (not by chance): without it each is told."""
    monkeypatch.setattr(ot.OwedTell, "told_elsewhere", lambda self, *a, **k: None)
    with pytest.raises(AssertionError):
        if case == "takeover":
            test_a_takeover_line_about_her_first_means_no_line_of_this(clock, tmp_path)
        else:
            test_when_the_boss_at_line_told_the_group_first_this_says_nothing(clock, tmp_path)
