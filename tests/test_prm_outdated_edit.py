"""「改 + 你的话」 on a draft out of date (微信里审批草稿, 2026-11-20; ``WechatReview._outdated_edit``,
``PrmService.send_outdated``).

Seen in production: in a group with the boss, the creator and two people of her side, her side wrote four lines, the
boss asked something, another of her side answered and sent pictures, all within five minutes; every new line put the
draft waiting for the admin out of date (the burst merge is 2.2 s, a job's settle 8 s), so the admin's 「改 + 一句话」
quoting the first draft, then the second, then the second again was refused each time (「已过时：…新的草稿还在写」, then
「已过时，没有发出去」) and nothing of theirs went out.

Now the admin's own words always go, to that draft's chat, the way an edit of a waiting draft goes (approved, the
sender thread's pace and parts, ``final_text`` / ``edited``: ``_outbound`` lists it as sent, the read-back is the bot's
line, never a takeover):
1. a newer draft of the chat waits: the words are its (it never goes out as the Mac wrote it);
2. a newer draft is being written: the old draft goes with the words now; the job's draft, when it comes, waits for a
   person (never out by a gate, the 下班时段 or 自动模式: its card and notification say why) and, its lines being hers,
   is drafted again at once once the words are out (the new job hears them as sent);
3. nothing newer comes (the job ended without a draft): the old draft goes with the words.
Still refused, with the reason: a draft sent, dropped or executing; a platform action's; a newer platform draft
waiting; a chat a person took over; her group not drafted in any more; a 百应 draft; a second 「改」 for the same lines;
a merged burst; a group's without a quote; the console's checks.  「1」 on an out-of-date draft is still never sent, its
answer now says the way out.

The relay, the PRM service and the router as Bot.run wires them (test_prm_wechat_review's ``Desk``); the group cases on
a group linked by hand (「接群」, test_group_link's backend: the boss, her, her two people, us) and on a 老板拉的群 the scan
took over (test_prm_boss_groups' backend).  Every name, id and sentence is made up.
"""

import json
import time

import pytest

from test_group_link import BD, COLLEAGUE, GROUP as HAND, GROUP_NAME as HAND_NAME, LinkBackend
from test_group_link import gmsg as hand_msg
from test_prm import ADMIN, CREATOR, Clock
from test_prm_boss_groups import (BOSS, BOSS_ID, GROUP as BOSSG, GROUP_NAME as BOSSG_NAME, ME, Backend, boss_makes,
                                  no_opening, on_wechats_clock)
from test_prm_boss_groups import gmsg as boss_msg
from test_prm_wechat_review import Desk, head, notice_of, platform_waiting, reply_draft

from src.prm import wechat_review as wr
from src.prm.service import SETTLE_SEC, event_out
from src.prm.store import BUYIN_TOOL
from src.prm.wechat_review import OUTDATED_EDIT, OUTDATED_EDIT_HELD, OUTDATED_HINT

WORDS = "好的老师，资料我们整理好晚点发您～"
HINT = f"（{OUTDATED_HINT}）"


@pytest.fixture
def clock():
    return Clock(time.mktime((2026, 11, 20, 18, 29, 0, 0, 0, -1)))


class World:
    """One of the three places the timeline happens in: ``chat`` (her private chat, a group linked by hand, a
    老板拉的群), ``side(text, n)`` a line of her side there (n: which of her people; in her private chat always her),
    ``boss(text)`` the boss's line (her private chat: none, she writes again instead), ``where`` how the admin's
    answer names the chat."""

    def __init__(self, desk, chat, where, side, boss):
        self.d, self.chat, self.where = desk, chat, where
        self._side, self._boss = side, boss

    def side(self, text, n=0):
        self._side(text, n)

    def boss(self, text):
        self._boss(text)

    @property
    def deal(self):
        return self.d.prm.store.deal_of(self.d.prm.store.party_by_wxid(CREATOR)["id"])

    def open_job(self):
        return self.d.relay.store.latest_open(self.chat, drafts_only=True, system=False)

    def take(self, job_id):
        """The Mac takes job ``job_id`` (it is being written now)."""
        self.d.clock.now += SETTLE_SEC + 1
        taken = self.d.relay.next_job(0, ("prm",))
        assert taken is not None and taken["id"] == job_id
        return taken

    def finish(self, job_id, text="好的老师～", **draft):
        """The Mac hands back job ``job_id``'s draft: its packet."""
        self.d.relay.finish(job_id, {"ok": True, "text": json.dumps(reply_draft(text=text, **draft), ensure_ascii=False),
                                     "duration_s": 3})
        self.d.relay.tick()
        return self.d.prm.store.packet_for_job(job_id)

    def draft(self, job_id, text="好的老师～", **draft):
        self.take(job_id)
        return self.finish(job_id, text, **draft)

    def fail(self, job_id):
        """The Mac's job ends without a draft (the model gave nothing usable)."""
        assert self.d.relay.finish(job_id, {"ok": False, "text": "", "error": "claude 没有给出结构化结果", "duration_s": 3})
        self.d.relay.tick()

    def packet(self, packet):
        return self.d.prm.store.packet(packet["id"])

    def timeline(self):
        """18:29 her side's long request in a few lines (one job), 18:30 its draft #1 is told; 18:30 the boss asks (in
        her private chat: she asks again): #1 drafted again, #2 told at 18:31; 18:31 another of her side answers: #2 out
        of date, a job of her lines opens.  ``(#1, #2, that job)``."""
        d = self.d
        for text in ("老师您好，麻烦把这个合作表填一下：品牌、链接、佣金、样品数", "[文件] 合作信息表.xlsx",
                     "@老板测试 您看一下"):
            self.side(text)
            d.clock.now += 2
        first = self.draft(self.open_job()["id"], "好的老师，我们看一下这个表～")
        assert first["status"] == "pending"
        d.review.sweep()
        d.clock.now += 40
        self.boss("这个表今天能填好吗？")
        assert self.packet(first)["status"] == "superseded"
        second = self.draft(self.open_job()["id"], "好的，今天下午填好～")
        assert second["status"] == "pending"
        d.review.sweep()
        d.clock.now += 40
        self.side("可以的，下午给我们就行", 1)
        assert self.packet(second)["status"] == "superseded"
        job = self.open_job()
        assert job is not None
        return first, second, job


def _desk(clock, tmp_path, **prm):
    d = Desk(clock, tmp_path, **prm)
    d.prm._pause = lambda sec: False
    return d


def private(clock, tmp_path, **prm):
    d = _desk(clock, tmp_path, **prm)
    d.prm.register(CREATOR, "小美", "测试达人")
    return World(d, CREATOR, "", lambda text, n: d.her(text), lambda text: d.her(text))


def hand(clock, tmp_path, **prm):
    """A group linked by hand: the boss, her, her 商务 and another of her people, us; her side's lines drafted too
    (PRM_GROUP_HER_SIDE)."""
    d = _desk(clock, tmp_path, prm_group_her_side="on", prm_group_with=BOSS, **prm)
    d.backend = on_wechats_clock(LinkBackend(), clock)
    d.backend.groups[HAND] = {"name": HAND_NAME, "members": [ME, BOSS_ID, CREATOR, BD, COLLEAGUE]}
    d.backend.active[HAND] = clock.now - 600
    d.prm.boss_groups.attach(d.backend)
    d.router._admin.set_group_links(d.prm.group_links)
    d.prm.register(CREATOR, "小美", "测试达人")
    d.admin("接群")
    d.admin("接群 1")
    assert d.admin("是 1").startswith("接手了")
    people = (BD, COLLEAGUE)
    return World(d, HAND, f"（群里「{HAND_NAME}」）",
                 lambda text, n: d.prm.handle(hand_msg(d, text, sender=people[n])),
                 lambda text: d.prm.handle(hand_msg(d, text, sender=BOSS_ID)))


def boss(clock, tmp_path, **prm):
    """A 老板拉的群 the scan took over (the boss, her, us), its 开场白 put away."""
    d = _desk(clock, tmp_path, prm_boss_groups="on", prm_group_with=BOSS, **prm)
    d.backend = on_wechats_clock(Backend(), clock)
    d.prm.boss_groups.attach(d.backend)
    boss_makes(d)
    no_opening(d)
    return World(d, BOSSG, f"（群里「{BOSSG_NAME}」）",
                 lambda text, n: d.prm.handle(boss_msg(d, text)),
                 lambda text: d.prm.handle(boss_msg(d, text, sender=BOSS_ID)))


PLACES = {"private": private, "hand": hand, "boss": boss}


@pytest.fixture(params=sorted(PLACES))
def world(request, clock, tmp_path):
    w = PLACES[request.param](clock, tmp_path)
    yield w
    w.d.stop()


def edits(w):
    return w.d.prm.store.events(w.deal["id"], kinds=(OUTDATED_EDIT,))


def outbound(w):
    return w.d.prm._outbound(w.deal["id"], w.deal["party_id"], w.d.clock.now)


def no_takeover(w, words=WORDS):
    """The bot's own line read back from WeChat: its packet's (no takeover, in a private chat too)."""
    w.d.prm.on_own_message({"message_id": f"own-{w.d.clock.now}", "chat_id": w.chat, "sender_id": ME,
                            "sender_name": "商务号", "content": words, "msg_type": 1,
                            "is_group": w.chat.endswith("@chatroom"), "timestamp": w.d.clock.now})
    deal = w.deal
    assert deal["mode"] == "copilot", deal
    assert w.d.prm.store.events(deal["id"], kinds=("takeover",)) == []
    assert w.d.prm.store.events(deal["id"], kinds=("operator_message",)) == []


# ── the three cases of the timeline ─────────────────────────────────────────

def test_case_3_nothing_newer_comes_the_old_draft_goes_with_the_admins_words(world):
    """18:34: the job that put #2 out of date ended without a draft.  The admin's 「改 …」 quoting #1 (out of date
    since 18:30) sends the words with #1 into the chat; a second 「改」 quoting #2 sends nothing (the same lines), and
    says when the words went."""
    w, d = world, world.d
    first, second, job = w.timeline()
    w.take(job["id"])
    w.fail(job["id"])
    assert w.open_job() is None
    d.clock.now += 60
    assert d.admin(f"改 {WORDS}", quote=head(d, first["id"])) == (
        f"#{first['id']} 已过时，照你改的话发：正在发给 小美{w.where}")
    packet = w.packet(first)
    assert (packet["status"], packet["final_text"], packet["edited"], packet["route"]) == ("approved", WORDS, 1,
                                                                                          "review")
    assert packet["meta"]["decided_chat"] == w.chat and packet["meta"][OUTDATED_EDIT] == first["id"]
    assert d.prm.send_approved() == 1
    assert d.to(w.chat) == [WORDS]
    assert w.packet(first)["status"] == "sent"
    no_takeover(w)
    # what the creator got, as the next draft is told it: our words, the Mac's draft beside them
    last = outbound(w)[-1]
    assert (last["what"], last["text"], last["draft"]) == ("sent", WORDS, "好的老师，我们看一下这个表～")
    [ev] = edits(w)
    assert ev["actor"] == "wechat" and ev["detail"]["packet"] == ev["detail"]["sent"] == first["id"]
    assert ev["detail"]["chars"] == len(WORDS) and WORDS not in json.dumps(ev["detail"], ensure_ascii=False)
    assert event_out(ev)["name"] == f"#{first['id']} 已过时，照运营在微信里改的话发出"
    # 18:34 again, quoting #2: nothing more goes out
    said = time.strftime("%H:%M", time.localtime(ev["detail"]["at"]))
    assert d.admin(f"改 {WORDS}", quote=head(d, second["id"])) == (
        f"#{second['id']} 已过时：{said} 已经照你改的话发给她了（#{first['id']}），这份不再发")
    assert d.admin("1", quote=head(d, second["id"])) == (
        f"#{second['id']} 已过时：{said} 已经照你改的话发给她了（#{first['id']}），这份不再发")
    assert d.admin(f"改 {WORDS}", quote=head(d, first["id"])) == f"#{first['id']} 已经处理过了：你在微信里回过了，已经发出去了"
    d.prm.send_approved()
    assert d.to(w.chat) == [WORDS]


def test_case_2_a_newer_draft_being_written_waits_for_a_person_and_is_drafted_again_knowing_the_words(world):
    """18:33: the job of her side's last lines is being written.  The words go with #2 now; the job's draft, when it
    comes, did not hear them: it waits (its hold), and its lines being hers it is drafted again at once, the new job
    told the words as sent and that draft as not."""
    w, d = world, world.d
    _, second, job = w.timeline()
    w.take(job["id"])
    assert d.admin(f"改 {WORDS}", quote=head(d, second["id"])) == (
        f"#{second['id']} 已过时，照你改的话发：正在发给 小美{w.where}；她后来的话还有一份草稿在写，写好了先等你看，不会自己发")
    [ev] = edits(w)
    assert ev["detail"]["upto_job"] == job["id"]
    assert d.prm.send_approved() == 1 and d.to(w.chat) == [WORDS]
    late = w.finish(job["id"], "好的老师，表格下午填好发您～")
    assert late["meta"]["hold"] == OUTDATED_EDIT_HELD
    assert late["status"] == "superseded"                    # (drafted again at once: its lines are hers)
    again = w.open_job()
    meta = json.loads(again["meta"])
    assert again["id"] > job["id"] and again["text"] == job["text"]
    told = [(s["what"], s.get("text")) for s in meta["sent"]][-2:]
    assert ("sent", WORDS) in told and ("failed", "好的老师，表格下午填好发您～") in told
    assert d.prm.send_approved() == 0 and d.to(w.chat) == [WORDS]   # (nothing else went out by itself)
    redone = w.draft(again["id"], "收到～")
    assert "hold" not in redone["meta"] or redone["meta"]["hold"] != OUTDATED_EDIT_HELD   # (it heard the words)
    no_takeover(w)


def test_case_1_a_newer_draft_waiting_takes_the_admins_words_and_never_goes_as_drafted(world):
    """18:32: the draft of her side's last lines waits (told or not yet).  The admin answers #1: the words are that
    newest draft's (it answers her lines now); it never goes out as the Mac wrote it."""
    w, d = world, world.d
    first, second, job = w.timeline()
    third = w.draft(job["id"], "好的老师，下午表格发您～")
    assert third["status"] == "pending"
    assert d.admin(f"改 {WORDS}", quote=head(d, first["id"])) == (
        f"#{first['id']} 已过时，照你改的话发：正在发给 小美{w.where}，顶替了新的草稿 #{third['id']}（#{third['id']} 不再单独发）")
    packet = w.packet(third)
    assert (packet["status"], packet["final_text"], packet["edited"]) == ("approved", WORDS, 1)
    assert w.packet(first)["status"] == w.packet(second)["status"] == "superseded"
    assert d.prm.send_approved() == 1 and d.to(w.chat) == [WORDS]
    last = outbound(w)[-1]
    assert (last["what"], last["text"], last["draft"]) == ("sent", WORDS, "好的老师，下午表格发您～")
    [ev] = edits(w)
    assert (ev["detail"]["packet"], ev["detail"]["sent"], ev["detail"]["replaced"]) == (first["id"], third["id"],
                                                                                      third["id"])
    assert event_out(ev)["name"] == f"#{first['id']} 已过时，照运营在微信里改的话发出（顶替了新的草稿 #{third['id']}）"
    d.review.sweep()                                            # (#3 is never told: it is not waiting)
    assert not any(t.startswith(f"#{third['id']} 草稿") for t in d.told())
    assert d.prm.store.wechat_review(third["id"])["decision"] == "edit"     # (a send that fails is told)
    no_takeover(w)


def test_a_told_newer_draft_answered_through_the_old_notice_is_handled_there_too(clock, tmp_path):
    w = private(clock, tmp_path)
    d = w.d
    try:
        first, second, job = w.timeline()
        third = w.draft(job["id"], "好的老师～")
        d.review.sweep()                                        # (#3 told)
        assert d.admin(f"改 {WORDS}", quote=head(d, second["id"])).endswith(f"顶替了新的草稿 #{third['id']}（#{third['id']} 不再单独发）")
        assert d.admin("1", quote=head(d, third["id"])) == f"#{third['id']} 已经处理过了：你在微信里回过了，已经批准，正在发"
        d.prm.send_approved()
        assert d.to(CREATOR) == [WORDS]
    finally:
        d.stop()


def test_case_2_the_draft_back_before_the_words_went_waits_as_it_is_whatever_the_gate_and_auto_mode_say(clock, tmp_path):
    """The job's draft comes back before the sender thread sent the words: it is not drafted again (the new job would
    not hear them either), it waits for a person with its hold, the gate auto and 自动模式 on all the same; its
    notification says why."""
    w = private(clock, tmp_path)
    d = w.d
    try:
        d.her("老师您好，麻烦填个表")
        first = w.draft(w.open_job()["id"], "好的老师～")
        d.review.sweep()
        d.clock.now += 30
        d.her("表在这里，今天下午能给吗")                       # (#1 out of date: her job is being written)
        job = w.open_job()
        w.take(job["id"])
        assert "不会自己发" in d.admin(f"改 {WORDS}", quote=head(d, first["id"]))
        d.prm.store.set_gate("greeting", "auto", clock.now)     # (its gate sends a draft by itself now …)
        assert d.prm.set_auto_mode(True)["ok"]                  # (… and so does 自动模式)
        late = w.finish(job["id"], "好的老师，下午发您～")      # (the words are not out yet)
        assert (late["status"], late["route"], late["meta"]["hold"]) == ("pending", "review", OUTDATED_EDIT_HELD)
        assert "night" not in late["meta"] and "auto_mode" not in late["meta"]
        assert w.open_job() is None                             # (not drafted again)
        d.prm.send_approved()
        assert d.to(CREATOR) == [WORDS]                         # (the words; the late draft never by itself)
        d.review.sweep()
        assert f"（{OUTDATED_EDIT_HELD}）" in notice_of(d, late["id"])
        card = next(p for p in d.prm.snapshot()["pending"] if p["id"] == late["id"])   # (the console's card says why)
        assert card["hold"] == OUTDATED_EDIT_HELD
    finally:
        d.stop()


def test_a_job_still_queued_when_the_words_go_is_held_too_and_a_later_one_is_not(clock, tmp_path):
    """A job of the chat no worker had taken yet when the words went did not hear them either (by the relay's job id);
    a job made after them is drafted as usual."""
    w = private(clock, tmp_path)
    d = w.d
    try:
        _, second, job = w.timeline()
        assert job["status"] == "pending"
        d.admin(f"改 {WORDS}", quote=head(d, second["id"]))
        d.prm.send_approved()
        late = w.draft(job["id"], "好的～")
        assert late["meta"]["hold"] == OUTDATED_EDIT_HELD and late["status"] == "superseded"
        redone = w.draft(w.open_job()["id"], "收到老师～")
        assert redone["meta"].get("hold") != OUTDATED_EDIT_HELD
        d.clock.now += 120
        d.her("对了，样品寄哪里")
        newer = w.draft(w.open_job()["id"], "寄到这里～")
        assert newer["meta"].get("hold") != OUTDATED_EDIT_HELD
    finally:
        d.stop()


def test_a_job_whose_draft_holds_no_line_of_hers_just_waits(clock, tmp_path):
    """A 补发货盘 being written when the words went: its draft waits with the hold, nothing is drafted again."""
    w = private(clock, tmp_path)
    d = w.d
    try:
        _, second, job = w.timeline()
        w.fail(w.take(job["id"])["id"])
        assert d.prm.deal_action("huopan", {"deal_id": w.deal["id"]})["ok"]
        huopan = w.open_job()
        w.take(huopan["id"])
        d.admin(f"改 {WORDS}", quote=head(d, second["id"]))
        d.prm.send_approved()
        late = w.finish(huopan["id"], "老师，货盘发您～")
        assert (late["status"], late["meta"]["hold"]) == ("pending", OUTDATED_EDIT_HELD)
        assert w.open_job() is None
    finally:
        d.stop()


def test_a_restart_between_the_words_and_the_late_draft_keeps_it_waiting(clock, tmp_path):
    w = private(clock, tmp_path)
    d = w.d
    try:
        _, second, job = w.timeline()
        w.take(job["id"])
        d.admin(f"改 {WORDS}", quote=head(d, second["id"]))
        d.prm.send_approved()
        d.prm.stop()
        from src.prm.service import PrmService
        d.prm = PrmService(d.prm._config, d.relay, store=d.prm.store, clock=clock, send=d._send,
                           send_file=d._send_file)
        d.prm._pause = lambda sec: False
        late = w.finish(job["id"], "好的～")
        assert late["meta"]["hold"] == OUTDATED_EDIT_HELD and late["status"] == "superseded"
        assert d.prm.send_approved() == 0
    finally:
        d.stop()


def test_failed_draft_and_recall_notices_are_seen_to_by_the_words(clock, tmp_path):
    """The words are a person's answer: her draft that was not written is shown no more (its lines still go with her
    next job) and her recall is seen to, as a line typed by hand would, without the takeover."""
    w = private(clock, tmp_path)
    d = w.d
    try:
        _, second, job = w.timeline()
        w.fail(w.take(job["id"])["id"])
        failed = [n for n in w.deal["notices"] if str(n["key"]).startswith("failed:")]
        assert failed and failed[0].get("show", True)
        d.admin(f"改 {WORDS}", quote=head(d, second["id"]))
        failed = [n for n in w.deal["notices"] if str(n["key"]).startswith("failed:")]
        assert failed and failed[0]["show"] is False and failed[0]["lines"]
        d.prm.send_approved()
        d.clock.now += 60
        d.her("好的谢谢")
        assert "老师您好，麻烦把这个合作表填一下" in w.open_job()["text"]   # (her lines still go along)
    finally:
        d.stop()


# ── unquoted, a 改成 question, the answers that still send nothing ───────────

def test_unquoted_改_n_sends_the_words_in_her_private_chat_and_a_group_needs_the_quote(clock, tmp_path):
    for make in (private, hand):
        w = make(clock, tmp_path)
        d = w.d
        try:
            first, _, job = w.timeline()
            w.fail(w.take(job["id"])["id"])
            reply = d.admin(f"改 {first['id']} {WORDS}")
            if w.chat == CREATOR:
                assert reply == f"#{first['id']} 已过时，照你改的话发：正在发给 小美"
                d.prm.send_approved()
                assert d.to(CREATOR) == [WORDS]
            else:
                assert reply == (f"#{first['id']} 已过时，是发在群「{HAND_NAME}」里的：要照你的话发，请引用那条通知回"
                                 "「改 + 那句话」")
                assert w.packet(first)["status"] == "superseded" and edits(w) == []
        finally:
            d.stop()


def test_a_yes_to_the_改成_question_of_a_draft_out_of_date_since_sends_the_admins_proposal(clock, tmp_path):
    """The admin's other words for #2 were only proposed (「#2 改成：『…』 回 1」); she wrote again before the 1: the 1
    quoting that question sends the admin's proposal all the same (the admin's own words); an older proposal never."""
    w = private(clock, tmp_path)
    d = w.d
    try:
        _, second, job = w.timeline()
        w.fail(w.take(job["id"])["id"])
        assert w.packet(second)["status"] == "superseded"
        d.prm.store.set_wechat_review(second["id"], (), clock.now, state=wr.PROPOSED, proposed="表下午发您哈")
        question = f"#{second['id']} 改成：『表下午发您哈』"
        assert d.admin("1", quote=f"#{second['id']} 改成：『别的话』") == f"#{second['id']} 已过时，没有发出去{HINT}"
        assert d.admin("1", quote=question) == f"#{second['id']} 已过时，照你改的话发：正在发给 小美"
        d.prm.send_approved()
        assert d.to(CREATOR) == ["表下午发您哈"]
    finally:
        d.stop()


def test_1_发_n_a_bare_1_and_other_words_still_send_nothing_and_say_the_way_out(clock, tmp_path):
    w = private(clock, tmp_path)
    d = w.d
    try:
        first, second, job = w.timeline()
        drafting = f"#{second['id']} 已过时：她又发了新消息，新的草稿还在写，写好了会发到这里{HINT}"
        d.clock.now += 61                                         # (#1 went out of date a moment ago: CLOSED_RACE_SEC)
        assert d.admin("1") == drafting                                           # (a bare 1 to the last notice)
        assert d.admin("1", quote=head(d, second["id"])) == drafting
        assert d.admin("好的", quote=head(d, second["id"])) == drafting
        assert d.admin("表下午发您", quote=head(d, second["id"])) == drafting     # (other words: no proposal)
        assert d.admin("改", quote=head(d, second["id"])) == drafting
        assert d.admin(f"发 {second['id']}") == drafting
        assert d.admin(f"改 {second['id']}") == drafting
        assert d.admin("2", quote=head(d, second["id"])) == drafting.removesuffix(HINT)
        w.fail(w.take(job["id"])["id"])
        assert d.admin("1", quote=head(d, second["id"])) == f"#{second['id']} 已过时，没有发出去{HINT}"
        d.prm.send_approved()
        assert d.to(CREATOR) == [] and edits(w) == []
    finally:
        d.stop()


def test_the_words_follow_the_consoles_checks_and_a_lone_number_is_no_words(clock, tmp_path):
    w = private(clock, tmp_path)
    d = w.d
    try:
        _, second, job = w.timeline()
        w.fail(w.take(job["id"])["id"])
        assert d.admin("改：5", quote=head(d, second["id"])) == (
            f"#{second['id']}：改的内容只有一个数字，没有改。要改请回「改 {second['id']} 你的话」")
        assert d.admin("改 您的手机〈手机9〉对吗", quote=head(d, second["id"])) == (
            f"#{second['id']} 不能这样改：草稿里有对不上的占位符：〈手机9〉")
        assert d.admin(f"改 {second['id']} 好的\n还有一句", _burst_count=2) == (     # (unquoted, merged: never sent)
            f"#{second['id']} 已过时：几句一起到的，没照着发；{OUTDATED_HINT}（单独发一条）")
        assert w.packet(second)["status"] == "superseded" and edits(w) == []
    finally:
        d.stop()


# ── refusals ─────────────────────────────────────────────────────────────

def test_a_draft_sent_dropped_or_executing_never_sends_a_second_message(clock, tmp_path):
    w = private(clock, tmp_path)
    d = w.d
    try:
        d.her("老师在吗")
        sent = w.draft(w.open_job()["id"], "在的～")
        d.review.sweep()
        assert d.admin("1", quote=head(d, sent["id"])).startswith(f"#{sent['id']} 已批准")
        d.prm.send_approved()
        assert d.admin(f"改 {WORDS}", quote=head(d, sent["id"])) == f"#{sent['id']} 已经处理过了：你在微信里回过了，已经发出去了"
        d.clock.now += 30
        d.her("那个表呢")
        dropped = w.draft(w.open_job()["id"], "表这就填～")
        d.review.sweep()
        d.admin("2", quote=head(d, dropped["id"]))
        assert d.admin(f"改 {WORDS}", quote=head(d, dropped["id"])) == (
            f"#{dropped['id']} 已经处理过了：你在微信里回过了，点了不发")
        assert d.to(CREATOR) == ["在的～"]
    finally:
        d.stop()
    d = Desk(clock, tmp_path)
    try:
        d.prm.register(CREATOR, "小美", "测试达人")
        packet = platform_waiting(d)
        number = packet["id"]
        assert d.admin("执行", quote=head(d, number)).startswith(f"#{number} 已批准执行")
        assert d.admin(f"改 {WORDS}", quote=head(d, number)) == (
            f"#{number} 已经处理过了：你在微信里回过了，已经批准，正在平台上执行")
    finally:
        d.stop()


def test_a_platform_draft_out_of_date_and_a_newer_platform_draft_waiting_are_the_consoles(clock, tmp_path):
    d = Desk(clock, tmp_path)
    try:
        d.prm.register(CREATOR, "小美", "测试达人")
        packet = platform_waiting(d)
        number = packet["id"]
        d.her("对了地址换一下")
        assert d.prm.store.packet(number)["status"] == "superseded"
        assert d.admin(f"改 {WORDS}", quote=head(d, number)) == (
            f"#{number} 已过时，没照你的话发：带平台动作的草稿不能照改的话发（平台上的事要「执行」），请到控制台处理")
        assert d.admin("1", quote=head(d, number)) == f"#{number} 已过时：她又发了新消息，新的草稿还在写，写好了会发到这里"
    finally:
        d.stop()
    d = Desk(clock, tmp_path)
    try:
        d.prm.register(CREATOR, "小美", "测试达人")
        d.her("老师想要样品")
        first = d.mac(text="好的老师～")
        d.review.sweep()
        platform = platform_waiting(d)                       # (her 「好的，寄吧」: a sample order waits, #1 out of date)
        assert d.prm.store.packet(first["id"])["status"] == "superseded"
        assert d.admin(f"改 {WORDS}", quote=head(d, first["id"])) == (
            f"#{first['id']} 已过时，没照你的话发：新的草稿 #{platform['id']} 带平台动作：请看 #{platform['id']} 的通知（或者到控制台）")
        assert d.prm.store.packet(platform["id"])["status"] == "pending" and d.to(CREATOR) == []
    finally:
        d.stop()


def test_a_chat_a_person_took_over_keeps_the_takeover_answer(clock, tmp_path):
    w = private(clock, tmp_path)
    d = w.d
    try:
        d.her("老师在吗")
        packet = w.draft(w.open_job()["id"], "在的～")
        d.review.sweep()
        d.prm.on_own_message({"message_id": "own1", "chat_id": CREATOR, "sender_id": ME, "content": "我来回她",
                              "msg_type": 1, "is_group": False, "timestamp": clock.now})
        assert d.prm.store.packet(packet["id"])["status"] == "superseded" and w.deal["mode"] == "human"
        takeover = f"#{packet['id']} 已过时：现在是人工接管（有人亲手回过她），这份不发了"
        assert d.admin(f"改 {WORDS}", quote=head(d, packet["id"])) == takeover
        assert d.admin("1", quote=head(d, packet["id"])) == takeover            # (no way out said: a person has it)
        assert d.prm.send_approved() == 0 and d.to(CREATOR) == []
    finally:
        d.stop()


def test_a_group_not_drafted_in_any_more_sends_nothing(clock, tmp_path):
    w = hand(clock, tmp_path)
    d = w.d
    try:
        first, _, job = w.timeline()
        w.fail(w.take(job["id"])["id"])
        assert d.admin(f"不接群 {HAND_NAME}").startswith("不接了")
        assert d.admin(f"改 {WORDS}", quote=head(d, first["id"])) == f"#{first['id']} 已过时，没照你的话发：群已经不接了，没发"
        assert d.prm.send_approved() == 0 and d.to(HAND) == []
    finally:
        d.stop()


def test_a_baiying_draft_or_one_not_out_of_date_is_refused_by_the_service(clock, tmp_path):
    w = private(clock, tmp_path)
    d = w.d
    try:
        deal = w.deal
        buyin = d.prm.store.add_packet(deal_id=deal["id"], party_id=deal["party_id"], job_id=None, chat_id=CREATOR,
                                       kind="greeting", text="您好～", attachments=[], intent="", slots={},
                                       stage_proposal="", needs_attention=False, reason="", status="superseded",
                                       tool=BUYIN_TOOL)
        assert d.prm.send_outdated(buyin, WORDS)["code"] == "buyin"
        d.her("老师在吗")
        waiting = w.draft(w.open_job()["id"], "在的～")
        assert d.prm.send_outdated(waiting["id"], WORDS)["code"] == "closed"
        assert d.prm.send_outdated(99999, WORDS)["ok"] is False
    finally:
        d.stop()


def test_the_old_drafts_own_files_go_while_on_this_pc_a_newer_drafts_unseen_files_never(clock, tmp_path):
    """The files the notification answered listed go along, as with any edit, while they are on this PC; a newer
    draft's files go only when they are the very ones (nobody saw others): the answer says how many did not go."""
    w = private(clock, tmp_path)
    d = w.d
    try:
        pic = tmp_path / "货盘.jpg"
        pic.write_bytes(b"\xff\xd8 a picture")
        _, second, job = w.timeline()
        deal = w.deal
        d.prm.store.move(second["id"], ("superseded",), "superseded",
                         attachments=[{"name": "货盘.jpg", "path": str(pic), "size": 11, "sha256": "a" * 64}])
        third = w.draft(job["id"], "好的～")
        d.prm.store.move(third["id"], ("pending",), "pending",
                         attachments=[{"name": "货盘.jpg", "path": str(pic), "size": 11, "sha256": "a" * 64},
                                      {"name": "brief.pdf", "path": str(tmp_path / "brief.pdf"), "size": 5,
                                       "sha256": "b" * 64}])
        (tmp_path / "brief.pdf").write_bytes(b"brief")
        reply = d.admin(f"改 {WORDS}", quote=head(d, second["id"]))
        assert reply.endswith("；1 个附件没发（新的草稿附的你没看过）")
        assert [a["name"] for a in d.prm.store.packet(third["id"])["attachments"]] == ["货盘.jpg"]
        d.prm.send_approved()
        assert d.to(CREATOR) == [WORDS] and d.files == [(CREATOR, str(pic))]
        assert deal["id"]
    finally:
        d.stop()


def test_with_the_switch_off_nothing_of_it(clock, tmp_path):
    """PRM_WECHAT_REVIEW off: nothing is told, nothing answered (the console decides as before)."""
    d = Desk(clock, tmp_path, review="off")
    try:
        d.prm.register(CREATOR, "小美", "测试达人")
        d.her("老师在吗")
        d.mac(text="在的～")
        d.her("在吗")
        assert d.admin(f"改 1 {WORDS}") is None and d.to(CREATOR) == []
    finally:
        d.stop()

