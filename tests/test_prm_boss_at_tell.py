"""老板在群里 @ 我们没人管时提醒管理员 (PRM_BOSS_AT_TELL, 2026-11-25; src/prm/boss_at_tell.py).

The real case (2026-11-24, details invented): the boss @-mentioned this account twice in a group the bot had not linked
yet (the 老板拉的群 was ``pending``); no draft job, nothing said in the group, nobody told; the operator learned of it a
day later.  With the switch on, a boss's @ of this account in any group whose lines reach the PRM service is looked at
PRM_BOSS_AT_TELL_MIN minutes later: nothing written there by us since (the bot's ack alone is none), no draft of it
waiting for a person or sent: one plain line in the admin's own chat, with the reason as far as the bot knows.  With the
switch off everything is as before.

The relay and the PRM service are real (test_prm's Bot: a fake WeChat records every message the bot sends); the
backend is test_prm_boss_groups' fake with the read-only reader of 读聊天 (``chat_lines``) and the groups' names; a fake
clock.  Every name, id and line is made up: the boss is 老板测试, she 小美, our account 商务号.
"""

import json
import logging
import time

import pytest

from test_prm import ADMIN, CREATOR, Clock, draft
from test_prm_boss_groups import (BOSS, BOSS_ID, GROUP, GROUP_NAME, HELPER, ME, MEMBER, OTHER, Backend, boss_makes,
                                  gmsg, job_of, make, no_opening, restart)

from src.prm import boss_at_tell as bat
from src.prm import boss_groups as bg
from src.prm.boss_groups import AUTO_STATE
from src.prm.service import SETTLE_SEC
from src.relay.service import MAX_AGE_SEC

ASK = "@商务号 做下专属链接"
AGAIN = "@商务号 在吗"
SAID = "做下专属链接"
ACK = "好的稍等"
MIN = 10 * 60


class AtBackend(Backend):
    """test_prm_boss_groups' backend with the read-only reader of 读聊天 (``chat_lines``: the lines a test puts in
    ``lines``, ours with ``who`` 「me」) and the names WeChat gives the groups (``group_name``: its ``groups``')."""

    def __init__(self, **kw):
        super().__init__(**kw)
        self.lines: dict = {}
        self.reads = 0

    def chat_lines(self, chat, last=30, before=None, senders=False):
        self.reads += 1
        return {"lines": [dict(x) for x in self.lines.get(chat, [])][-last:], "more": False}

    def group_name(self, chat):
        g = self.groups.get(chat)
        return g["name"] if g else ""

    def says(self, chat, text, at, who="me"):
        self.lines.setdefault(chat, []).append({"id": f"l{len(self.lines.get(chat, []))}", "at": at, "who": who,
                                                "kind": "text", "text": text, "has_image": False})


@pytest.fixture
def clock():
    return Clock(time.mktime((2026, 11, 25, 14, 0, 0, 0, 0, -1)))


def hm(at):
    return time.strftime("%H:%M", time.localtime(at))


def bot(clock, tmp_path, *, on=True, minutes=None, groups=True, **prm):
    if on:
        prm["prm_boss_at_tell"] = "on"
    if minutes is not None:
        prm["prm_boss_at_tell_min"] = minutes
    return make(clock, tmp_path, on=groups, backend=AtBackend(), **prm)


def pending(clock, tmp_path, **kw):
    """A 老板拉的群 the bot did not take over: two people in it may be her (the real case)."""
    b = bot(clock, tmp_path, **kw)
    assert boss_makes(b, members=(ME, BOSS_ID, CREATOR, MEMBER)) == 0
    assert b.prm.store.boss_group(GROUP)["state"] == "pending"
    b.clock.now = round(b.clock.now / 60) * 60 + 60          # (a whole minute: HH:MM reads plainly)
    return b


def linked(clock, tmp_path, **kw):
    """A 老板拉的群 the bot took over (she, the boss, us), its 开场白 put away."""
    b = bot(clock, tmp_path, **kw)
    assert boss_makes(b) == 1
    no_opening(b)
    b.clock.now = round(b.clock.now / 60) * 60 + 60
    return b


def stop(b):
    b.prm.stop()
    b.relay.stop()


def ask(b, text=ASK, chat=GROUP, **extra):
    """The boss's line in the group, an @ of this account as the WCDB backend marks it (``at_me``)."""
    return b.prm.handle(gmsg(b, text, sender=BOSS_ID, chat=chat, at_me=True, **extra))


def tick(b, at=None):
    """The sender thread's round (at ``at``)."""
    if at is not None:
        b.clock.now = at
    b.prm.tick()


def admin(b):
    return [t for c, t in b.texts if c == ADMIN]


def told(b):
    return [t for t in admin(b) if "艾特了我们" in t]


def kept(b):
    raw = b.prm.store.meta_value(bat.STATE)
    return json.loads(raw) if raw else None


def rounds(b):
    """The groups' rounds kept in prm_meta ({} none; what was told or answered is forgotten after a while)."""
    return (kept(b) or {}).get("groups") or {}


def owed(b):
    raw = json.loads(b.prm.store.meta_value(AUTO_STATE) or "{}")
    return [item for item in raw.get("owed") or [] if len(item) == 3 and item[2] == bat.TAG]


def line(where, asks, minutes, why, people=()):
    """The admin's line, word for word (``asks``: (when, his words) oldest first)."""
    newest = hm(asks[-1][0])
    when = newest if len(asks) == 1 else f"{len(asks)} 条，最新一条 {newest}"
    rows = [f"老板在{where}里艾特了我们（{when}），{minutes} 分钟了群里没人回，也没有草稿等你看"]
    if len(asks) == 1:
        rows.append(f"· 他说：「{asks[0][1]}」")
    else:
        rows += [f"· {hm(at)} 他说：「{words}」" for at, words in asks]
    if people:
        rows.append("· 群里有：" + "、".join(people))
    rows += [f"· 原因：{why}", "请到群里看一眼"]
    return "\n".join(rows)


PENDING_WHY = "机器人还没接手这个群：" + bg.PICK_OFF_WHY
WHERE = f"群「{GROUP_NAME}」"


# ── the switch off: as before ─────────────────────────────────────────────

def test_off_nothing_is_kept_or_said(clock, tmp_path):
    b = pending(clock, tmp_path, on=False)
    try:
        assert b.prm.boss_at_tell.on is False
        t0 = b.clock.now
        assert ask(b) is False                                               # (not PRM's: the route ends it in silence)
        ask(b, AGAIN)
        for n in range(1, 8):
            tick(b, t0 + n * 300)
        assert told(b) == [] and admin(b) == []
        assert kept(b) is None and owed(b) == []
        assert b.backend.reads == 0                                          # (nothing read for it)
    finally:
        stop(b)


# ── the real case: a 老板拉的群 the bot did not take over ───────────────────

def test_the_bosss_two_asks_in_a_pending_group_are_one_line_word_for_word_once(clock, tmp_path):
    b = pending(clock, tmp_path)
    try:
        t0 = b.clock.now
        assert ask(b) is False                                               # (the route still says nothing there)
        b.clock.now = t0 + 60
        ask(b, AGAIN)
        assert b.prm.boss_at_tell.status()["groups"][GROUP]["asks"] == 2
        tick(b, t0 + MIN - 1)
        assert told(b) == []
        tick(b, t0 + MIN)
        assert told(b) == [line(WHERE, [(t0, SAID), (t0 + 60, "在吗")], 10, PENDING_WHY)]
        for n in range(1, 6):
            tick(b, t0 + MIN + n * 600)
        assert len(told(b)) == 1                                             # once
        assert rounds(b) == {} and owed(b) == []
        assert job_of(b) is None and [c for c, _ in b.texts] == [ADMIN]      # (nothing to the boss or to her)
    finally:
        stop(b)


def test_the_words_leave_the_at_out_mask_a_number_and_the_line_has_no_at(clock, tmp_path):
    b = pending(clock, tmp_path)
    try:
        t0 = b.clock.now
        ask(b, "@商务号\u2005她电话 13800001234 记一下，@小美 也看下这条消息谢谢谢谢谢谢谢谢谢谢谢谢谢谢")
        tick(b, t0 + MIN)
        [text] = told(b)
        said = text.split("\n")[1]
        assert "13800001234" not in text and "@" not in text
        assert said.startswith("· 他说：「她电话 ") and said.endswith("…」")
        assert len(said[len("· 他说：「"):-len("…」")]) <= bat.WORDS_CHARS
    finally:
        stop(b)


def test_an_ask_with_nothing_but_the_at_says_so(clock, tmp_path):
    b = pending(clock, tmp_path)
    try:
        t0 = b.clock.now
        ask(b, "@商务号")
        tick(b, t0 + MIN)
        assert told(b)[0].split("\n")[1] == "· 他只艾特了我们，没写别的"
    finally:
        stop(b)


# ── what counts as an answer ──────────────────────────────────────────────

def test_a_line_of_ours_in_the_group_since_his_line_is_an_answer(clock, tmp_path):
    """By the bot or by hand, read by the reader of 读聊天 (any group, linked or not)."""
    b = pending(clock, tmp_path)
    try:
        t0 = b.clock.now
        b.backend.says(GROUP, "早上好", t0 - 300)                            # (before his line: no answer)
        ask(b)
        b.backend.says(GROUP, "收到老板，马上弄", t0 + 120)
        tick(b, t0 + MIN)
        assert told(b) == [] and rounds(b) == {}
    finally:
        stop(b)


def test_the_bots_own_ack_alone_is_no_answer(clock, tmp_path):
    b = pending(clock, tmp_path)
    try:
        t0 = b.clock.now
        ask(b)
        b.backend.says(GROUP, ACK, t0 + 5)
        b.backend.says(GROUP, "收到", t0 + 30, who="小美")                   # (hers: no answer of ours either)
        tick(b, t0 + MIN)
        assert len(told(b)) == 1
    finally:
        stop(b)


def test_an_ask_after_our_answer_waits_its_own_minutes(clock, tmp_path):
    b = pending(clock, tmp_path)
    try:
        t0 = b.clock.now
        ask(b)
        b.backend.says(GROUP, "收到", t0 + 120)
        b.clock.now = t0 + 300
        ask(b, AGAIN)
        tick(b, t0 + MIN)
        assert told(b) == []                                                 # (the first was answered, the second is young)
        tick(b, t0 + 300 + MIN)
        assert told(b) == [line(WHERE, [(t0 + 300, "在吗")], 10, PENDING_WHY)]
    finally:
        stop(b)


def test_a_new_ask_after_the_line_gets_a_line_of_its_own(clock, tmp_path):
    b = pending(clock, tmp_path)
    try:
        t0 = b.clock.now
        ask(b)
        tick(b, t0 + MIN)
        assert len(told(b)) == 1
        b.clock.now = t0 + MIN + 60
        ask(b, AGAIN)
        tick(b, t0 + 2 * MIN + 59)
        assert len(told(b)) == 1
        tick(b, t0 + 2 * MIN + 60)
        assert told(b)[1] == line(WHERE, [(t0 + MIN + 60, "在吗")], 10, PENDING_WHY)
    finally:
        stop(b)


def test_an_ask_heard_while_the_check_runs_is_kept_for_its_own_check(clock, tmp_path):
    """The route's thread may hear an ask while the sender thread looks at the group: it is neither lost nor told
    early."""
    b = pending(clock, tmp_path)
    try:
        t0 = b.clock.now
        ask(b)
        tell = b.prm.boss_at_tell
        look = tell._answered

        def meanwhile(*args):
            ask(b, AGAIN)
            return look(*args)

        tell._answered = meanwhile
        tick(b, t0 + MIN)
        tell._answered = look
        assert told(b) == [line(WHERE, [(t0, SAID)], 10, PENDING_WHY)]
        assert tell.status()["groups"][GROUP] == {"asks": 1, "due": t0 + 2 * MIN}
        tick(b, t0 + 2 * MIN)
        assert told(b)[1] == line(WHERE, [(t0 + MIN, "在吗")], 10, PENDING_WHY)
    finally:
        stop(b)


def test_the_same_line_handed_on_twice_is_one_ask(clock, tmp_path):
    """The route and a takeover's replay may both hand a line on (by its message id)."""
    b = pending(clock, tmp_path)
    try:
        t0 = b.clock.now
        msg = gmsg(b, ASK, sender=BOSS_ID, at_me=True)
        b.prm.handle(msg)
        b.prm.handle(dict(msg))
        tick(b, t0 + MIN)
        assert told(b)[0].startswith(f"老板在{WHERE}里艾特了我们（{hm(t0)}）")
        b.clock.now = t0 + MIN + 30
        b.prm.handle(dict(msg))                                              # (after the line: still the same ask)
        tick(b, t0 + 2 * MIN + 60)
        assert len(told(b)) == 1
    finally:
        stop(b)


# ── what is no ask ────────────────────────────────────────────────────────

@pytest.mark.parametrize("what", ["no_at", "member", "admin", "cc_user", "late", "picture", "private", "our_own"])
def test_what_is_no_ask(clock, tmp_path, what):
    """Not a line of the boss's that @-mentions us: another member's @ (named like him or not), the admin's, a cc
    user's, one read late, a picture, anything in his private chat, our own."""
    b = pending(clock, tmp_path)
    try:
        t0 = b.clock.now
        msg = {"no_at": dict(sender=BOSS_ID, at_me=False),
               "member": dict(sender=MEMBER, at_me=True),
               "admin": dict(sender=ADMIN, sender_name=BOSS, at_me=True),
               "cc_user": dict(sender=HELPER, sender_name=BOSS, at_me=True),
               "late": dict(sender=BOSS_ID, at_me=True, ts=t0 - MAX_AGE_SEC - 60),
               "picture": dict(sender=BOSS_ID, at_me=True, msg_type=3),
               "private": dict(sender=BOSS_ID, at_me=True, chat=BOSS_ID, is_group=False),
               "our_own": dict(sender=ME, at_me=True, is_own=True)}[what]
        b.prm.handle(gmsg(b, ASK, **msg))
        for n in range(1, 5):
            tick(b, t0 + n * MIN)
        assert told(b) == [] and kept(b) is None
    finally:
        stop(b)


# ── a group the bot knows nothing of; the bosses not read yet ─────────────

def test_a_group_the_bot_does_not_know_with_the_boss_groups_off(clock, tmp_path):
    """PRM_BOSS_GROUPS off: the bosses' wxids were never read; an @ not told apart by the name is kept as maybe, the
    sweep reads them: the boss's is told, another member's dropped silently.  A group with no name is described by who
    is in it (the boss as PRM_BOSS_CALL, this account left out)."""
    b = bot(clock, tmp_path, groups=False)
    try:
        b.backend.groups[OTHER] = {"name": "", "members": [ME, BOSS_ID, MEMBER]}
        b.clock.now = round(b.clock.now / 60) * 60
        t0 = b.clock.now
        # (his name not given: maybe a boss; a group nobody named comes by its id, as the WCDB backend hands it on)
        assert ask(b, chat=OTHER, sender_name="", group_name=OTHER) is False
        b.prm.handle(gmsg(b, AGAIN, sender=MEMBER, chat=OTHER, at_me=True, sender_name="", group_name=OTHER))
        assert b.prm.boss_at_tell.status()["groups"][OTHER]["asks"] == 2
        tick(b, t0 + MIN)
        assert told(b) == [line(bat.NO_GROUP_NAME, [(t0, SAID)], 10, bat.WHY_UNKNOWN, people=("老板", "测试达人"))]
    finally:
        stop(b)


@pytest.mark.parametrize("state", ["ignored", "waiting"])
def test_a_boss_group_put_away_or_waiting_for_her_says_so(clock, tmp_path, state):
    b = bot(clock, tmp_path)
    try:
        if state == "ignored":
            assert boss_makes(b, members=(ME, BOSS_ID, CREATOR, MEMBER)) == 0
            assert b.prm.boss_groups.ignore(GROUP)["ok"]
            why = f"机器人没接这个群（{bg.IGNORE_WHY}）"
        else:
            assert boss_makes(b, members=(ME, BOSS_ID)) == 0
            why = bat.WHY_WAITING
        assert b.prm.store.boss_group(GROUP)["state"] == state
        b.clock.now = round(b.clock.now / 60) * 60 + 60
        t0 = b.clock.now
        ask(b)
        tick(b, t0 + MIN)
        assert told(b) == [line(WHERE, [(t0, SAID)], 10, why)]
    finally:
        stop(b)


def test_without_an_admins_own_chat_nothing_is_kept_or_said(clock, tmp_path):
    b = pending(clock, tmp_path, admin_wxid="")
    try:
        t0 = b.clock.now
        ask(b)
        tick(b, t0 + MIN)
        assert kept(b) is None and b.texts == []
    finally:
        stop(b)


def test_the_macs_edge_side_has_none_of_it():
    from types import SimpleNamespace
    assert bat.switch_on(SimpleNamespace(prm_boss_at_tell="on"))
    assert not bat.switch_on(SimpleNamespace(prm_boss_at_tell="on", wechat_backend="edge"))
    assert not bat.switch_on(SimpleNamespace())
    assert bat.minutes_of(SimpleNamespace()) == 10
    assert [bat.minutes_of(SimpleNamespace(prm_boss_at_tell_min=v)) for v in (1, 2, 30, 120, 500, "x")] == [
        2, 2, 30, 120, 120, 10]


def test_the_minutes_setting_is_used(clock, tmp_path):
    b = pending(clock, tmp_path, minutes=2)
    try:
        t0 = b.clock.now
        ask(b)
        tick(b, t0 + 119)
        assert told(b) == []
        tick(b, t0 + 120)
        assert told(b) == [line(WHERE, [(t0, SAID)], 2, PENDING_WHY)]
    finally:
        stop(b)


# ── a group the bot drafts in ─────────────────────────────────────────────

def test_a_linked_group_with_boss_asks_off_says_the_boss_is_only_context(clock, tmp_path):
    b = linked(clock, tmp_path)
    try:
        t0 = b.clock.now
        assert ask(b) is True and job_of(b) is None                          # (PRM_BOSS_ASKS off: context only)
        tick(b, t0 + MIN)
        assert told(b) == [line(f"群「{GROUP_NAME}」", [(t0, SAID)], 10, bat.WHY_ASKS_OFF)]
    finally:
        stop(b)


def write(b, reply="好的老板，这就安排"):
    """The Mac takes the group's newest job and drafts it."""
    job = job_of(b)
    b.clock.now += SETTLE_SEC + 1
    assert b.relay.next_job(0, ("prm",))["id"] == job["id"]
    b.finish(job["id"], draft(message_kind="faq", reply_draft=reply, slots={}, stage_proposal="",
                              reason="kb/合作政策.md"))
    return b.prm.store.packet_for_job(job["id"])


@pytest.mark.parametrize("review", ["off", "on"])
def test_a_draft_of_the_ask_that_waits_for_a_person_is_enough(clock, tmp_path, review):
    """PRM_BOSS_ASKS on: his ask is a draft job; its draft waits (BOSS_ASK_HELD).  Told to the admin's chat
    (PRM_WECHAT_REVIEW on) or waiting in the console with that off: no line of this feature."""
    b = linked(clock, tmp_path, prm_boss_asks="on", prm_wechat_review=review)
    try:
        t0 = b.clock.now
        ask(b)
        assert job_of(b) is not None
        packet = write(b)
        assert packet["status"] == "pending"
        for n in range(1, 5):
            tick(b, t0 + n * MIN)
        assert told(b) == [] and rounds(b) == {}
        if review == "on":
            assert any(t.startswith(f"#{packet['id']} 草稿") for t in admin(b))   # (the draft's own notice went)
    finally:
        stop(b)


def test_a_draft_sent_is_enough(clock, tmp_path):
    b = linked(clock, tmp_path, prm_boss_asks="on")
    try:
        t0 = b.clock.now
        ask(b)
        packet = write(b)
        assert b.prm.decide(packet["id"], "send")["ok"]
        tick(b)
        assert b.prm.store.packet(packet["id"])["status"] == "sent"
        tick(b, t0 + MIN)
        assert told(b) == []
    finally:
        stop(b)


def test_a_draft_still_written_is_looked_at_again_until_half_an_hour(clock, tmp_path):
    b = linked(clock, tmp_path, prm_boss_asks="on")
    try:
        t0 = b.clock.now
        ask(b)
        for at in (t0 + MIN, t0 + 20 * 60, t0 + bat.WAIT_MAX_SEC - 1):
            tick(b, at)
        assert told(b) == []
        tick(b, t0 + bat.WAIT_MAX_SEC)
        assert told(b) == [line(f"群「{GROUP_NAME}」", [(t0, SAID)], 30, bat.WHY_SLOW.format(minutes=30))]
    finally:
        stop(b)


def test_a_draft_still_written_then_waiting_is_enough(clock, tmp_path):
    b = linked(clock, tmp_path, prm_boss_asks="on")
    try:
        t0 = b.clock.now
        ask(b)
        tick(b, t0 + MIN)
        tick(b, t0 + MIN + 60)
        b.clock.now = t0 + 15 * 60
        write(b)
        for n in range(1, 4):
            tick(b, t0 + 15 * 60 + n * 60)
        tick(b, t0 + bat.WAIT_MAX_SEC + 60)
        assert told(b) == []
    finally:
        stop(b)


def test_a_draft_that_came_back_with_nothing_says_so(clock, tmp_path):
    b = linked(clock, tmp_path, prm_boss_asks="on")
    try:
        t0 = b.clock.now
        ask(b)
        assert write(b, reply="")["status"] == "no_reply"
        tick(b, t0 + MIN)
        assert told(b) == [line(f"群「{GROUP_NAME}」", [(t0, SAID)], 10, bat.WHY_NOTHING)]
    finally:
        stop(b)


def test_a_draft_job_that_failed_says_so(clock, tmp_path):
    b = linked(clock, tmp_path, prm_boss_asks="on")
    try:
        t0 = b.clock.now
        ask(b)
        job = job_of(b)
        b.clock.now += SETTLE_SEC + 1
        assert b.relay.next_job(0, ("prm",))["id"] == job["id"]
        b.finish(job["id"], ok=False, text="出错了")
        tick(b, t0 + MIN)
        assert told(b)[0].endswith(f"· 原因：{bat.WHY_FAILED}\n请到群里看一眼")
    finally:
        stop(b)


def test_a_person_having_her_deal_says_so(clock, tmp_path):
    b = linked(clock, tmp_path, prm_boss_asks="on")
    try:
        deal = b.prm.store.deal_of(b.prm.store.party_by_wxid(CREATOR)["id"])
        b.prm.store.update_deal(deal["id"], b.clock.now, mode="human", mode_until=b.clock.now + 7200)
        t0 = b.clock.now
        ask(b)
        assert job_of(b) is None                                             # (recorded, not drafted)
        tick(b, t0 + MIN)
        assert told(b)[0].endswith(f"· 原因：{bat.WHY_HUMAN}\n请到群里看一眼")
    finally:
        stop(b)


def test_without_boss_asks_her_draft_since_his_line_waiting_is_enough(clock, tmp_path):
    """PRM_BOSS_ASKS off: never a job of the ask; a draft of hers in the group since his line (it heard his line as
    context) waiting in the console is no group left alone."""
    b = linked(clock, tmp_path)
    try:
        t0 = b.clock.now
        ask(b)
        b.clock.now = t0 + 30
        b.prm.handle(gmsg(b, "好的老板"))
        write(b, reply="老师好～我来跟您对接")
        tick(b, t0 + MIN)
        assert told(b) == []
    finally:
        stop(b)


# ── a restart, the queue ──────────────────────────────────────────────────

def test_a_restart_keeps_the_round_while_on(clock, tmp_path):
    b = pending(clock, tmp_path)
    try:
        t0 = b.clock.now
        ask(b)
        restart(b, b.backend)
        tick(b, t0 + MIN)
        assert len(told(b)) == 1
        restart(b, b.backend)
        tick(b, t0 + 2 * MIN)
        assert len(told(b)) == 1
    finally:
        stop(b)


def test_a_start_with_the_switch_off_drops_the_round_and_the_line_owed(clock, tmp_path):
    b = pending(clock, tmp_path)
    try:
        t0 = b.clock.now
        ask(b)
        b.send_ok = False                                                    # (WeChat does not take the line now)
        tick(b, t0 + MIN)
        assert owed(b) and rounds(b) == {}
        restart(b, b.backend)                                                # (on: the line waits its turn)
        assert owed(b)
        b.prm._config.prm_boss_at_tell = "off"
        restart(b, b.backend)
        assert owed(b) == []
        b.send_ok = True
        b.texts.clear()                                                      # (the try WeChat did not take)
        b.clock.now = t0 + MIN + 30
        ask(b, AGAIN)
        restart(b, b.backend)
        assert b.prm.boss_at_tell.on is False
        for n in range(1, 4):
            tick(b, t0 + MIN + n * MIN)
        assert told(b) == []
    finally:
        stop(b)


def test_a_start_with_the_switch_off_forgets_what_was_kept(clock, tmp_path):
    b = pending(clock, tmp_path)
    try:
        ask(b)
        assert rounds(b)
        b.prm._config.prm_boss_at_tell = "off"
        restart(b, b.backend)
        assert kept(b) is None
    finally:
        stop(b)


def test_the_logs_have_no_names_and_no_words(clock, tmp_path, caplog):
    b = pending(clock, tmp_path)
    try:
        caplog.set_level(logging.DEBUG)
        t0 = b.clock.now
        ask(b)
        tick(b, t0 + MIN)
        assert len(told(b)) == 1
        logged = "\n".join(r.getMessage() for r in caplog.records if "老板艾特提醒" in r.getMessage())
        assert logged and GROUP[:8] in logged
        for secret in (BOSS, "小美", "商务号", SAID, GROUP_NAME, BOSS_ID, GROUP):
            assert secret not in logged
    finally:
        stop(b)


# ── end to end: the real WCDB backend ────────────────────────────────────────

def _e2e_world(tmp_path, monkeypatch):
    """test_boss_groups_e2e's world (the real WcdbBackend over its fake WeChat database, the real router, relay and PRM
    service, wired as Bot.run wires them) with the admin's own chat."""
    import test_boss_groups_e2e as e2e
    from src.wechat import wcdb_backend

    monkeypatch.chdir(tmp_path)
    monkeypatch.setattr(wcdb_backend, "VERIFY_PAUSE_SEC", 0)
    world = e2e.World(tmp_path)
    world.db.names[ADMIN] = ADMIN_NAME
    world.db.say(ADMIN, ADMIN, "早", world.clock.now - 9000)               # (the admin's chat: PRIVATE_CHATS)
    return e2e, world


ADMIN_NAME = "管理员测试"


def _pending_e2e(e2e, world, groups=("*",), restart=True):
    """The boss makes a group with two people who may be her while the bot runs (it waits for 「是她」); with
    ``restart`` the bot is started again afterwards (the backend reads the groups WECHAT_GROUPS names as it starts)."""
    run = world.run(groups=groups, prm_boss_at_tell="on")
    assert run.prm.boss_groups.scan() == 0
    e2e.boss_makes(world, members=(e2e.BOSS, e2e.HER, e2e.TESTER, e2e.ME_SENDER))
    run.poll()
    assert run.scan() == 0 and world.prm_store.boss_group(e2e.GROUP)["state"] == "pending"
    if restart:
        run.stop()
        run = world.run(groups=groups, prm_boss_at_tell="on")
        run.poll()
    world.clock.now += 60
    return run


@pytest.mark.parametrize("how", ["every group", "every group, made after the start", "another group named"])
def test_end_to_end_the_real_backend_tells_the_bosss_ask_in_a_pending_group(tmp_path, monkeypatch, how):
    """The boss @-mentions this account by its WeChat nickname in a 老板拉的群 waiting for 「是她」.  WECHAT_GROUPS=*: the
    line reaches the service once the backend reads the group, ten minutes later the admin's own chat gets the line,
    typed into the admin's chat only.  What the backend does not read never reaches the service, so nothing is told:
    a group made after the bot started (WECHAT_GROUPS=* resolves the groups as the bot starts, or the database is
    opened again; a watched group is read at once), a group WECHAT_GROUPS does not name (the limits of the feature: it
    covers the lines that arrive)."""
    e2e, world = _e2e_world(tmp_path, monkeypatch)
    try:
        run = _pending_e2e(e2e, world, groups=("*",) if how.startswith("every") else (e2e.NOTICE_NAME,),
                           restart=how != "every group, made after the start")
        t0 = world.clock.now
        world.db.line(e2e.GROUP, e2e.BOSS, f"@{e2e.OWN_NAME}\u2005{SAID}", t0)
        run.poll()
        before = len(world.window.typed)
        world.clock.now = t0 + MIN - 1
        run.tick()
        assert world.window.typed[before:] == []
        world.clock.now = t0 + MIN
        run.tick()
        typed = world.window.typed[before:]
        if how == "every group":
            assert run.lines()[-1] == (e2e.BOSS, f"@{e2e.OWN_NAME}\u2005{SAID}")
            assert typed == [(ADMIN_NAME, line(f"群「{e2e.GROUP_NAME}」", [(t0, SAID)], 10, PENDING_WHY))]
        else:
            assert typed == [] and run.lines() == []
        world.clock.now += 3 * MIN
        run.tick()
        assert world.window.typed[before:] == typed                          # (once; never into the group)
    finally:
        world.stop()


def test_end_to_end_a_line_of_ours_typed_by_hand_in_that_group_is_an_answer(tmp_path, monkeypatch):
    """Read by the reader of 读聊天 from the database (the group is not watched: its own lines reach no hook)."""
    e2e, world = _e2e_world(tmp_path, monkeypatch)
    try:
        run = _pending_e2e(e2e, world)
        t0 = world.clock.now
        world.db.line(e2e.GROUP, e2e.BOSS, f"@{e2e.OWN_NAME}\u2005{SAID}", t0)
        run.poll()
        assert run.prm.boss_at_tell.status()["groups"][e2e.GROUP]["asks"] == 1
        world.db.line(e2e.GROUP, e2e.ME_SENDER, "收到老板", t0 + 90)          # (an operator, on the phone)
        run.poll()
        before = len(world.window.typed)
        world.clock.now = t0 + MIN
        run.tick()
        assert world.window.typed[before:] == [] and run.prm.boss_at_tell.status()["groups"] == {}
    finally:
        world.stop()
