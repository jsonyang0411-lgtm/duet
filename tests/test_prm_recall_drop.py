"""她撤回的那一句不再算她说过的话 (2026-12-04, src/prm/recall_drop.py; no switch: a fix).

The real case (2026-12-04, made up here): in her group her assistant sent a waybill, took it back a minute later and
sent the right one; the second draft was written for both numbers and the brain counted the one taken back.  WeChat 4
takes a message back by rewriting its row in place: the backend hands the recall on with ``recalled_id``, the id of the
line taken back, so the bot knows exactly which line it was.  Here: that line is out of the job not taken yet, out of
the lines later jobs carry from a draft put out of date, out of the brain's and 「做事」's lines; the jobs (``meta.recall``)
and the brain's request (``state.recall``) say what was taken back; without an id the bot says it cannot tell which.

test_prm's Bot (the relay and the PRM service, a fake WeChat), test_group_link's group, test_prm_catchup's World (the
real WCDB backend over a fake WeChat database).  Every name, number and waybill is made up.
"""

import json
import time

import pytest

from test_group_link import BD, GROUP, drafted, gmsg, held, job_of, linked, recall as group_recall
from test_pat_and_recall import take_back
from test_prm import CREATOR, Bot, Clock, draft
from test_prm_catchup import World, text_lines
from test_prm_group_her_side import setup as her_side_setup, stop

from src.prm import boss_groups as bg
from src.prm import recall_drop
from src.prm.service import SETTLE_SEC

A, B = "SF0000000000001", "SF0000000000002"          # her first waybill (taken back) and the right one
MARK = bg.HER_SIDE_MARK
RECALL = '"小美" 撤回了一条消息'


@pytest.fixture
def clock():
    return Clock(time.mktime((2026, 12, 4, 17, 30, 0, 0, 0, -1)))


@pytest.fixture
def bot(clock, tmp_path):
    b = Bot(clock, tmp_path)
    b.prm.register(CREATOR, "小美", "测试达人")
    yield b
    b.prm.stop()
    b.relay.stop()


def recall_msg(bot, recalled_id=None, text=RECALL):
    extra = {"recalled_id": recalled_id} if recalled_id else {}
    return bot.msg(text, msg_type=10000, special={"kind": "system", "title": text}, **extra)


def lines_of(job):
    return [line.split("] ", 1)[1] for line in job["text"].split("\n") if line]


def latest(bot):
    return bot.relay.store.list_jobs(1)[0]


# ── the pieces ────────────────────────────────────────────────────────────────────────────────────────────────────

def test_a_burst_loses_exactly_the_bubble_taken_back_and_nothing_is_guessed():
    w = recall_drop.without
    assert w("你好", None) == ""                                              # one message: all of it
    assert w("收到啦\n" + A, A) == "收到啦"
    assert w("收到啦\n" + A, "收到啦") == A
    assert w(MARK + "收到啦\n" + A, "收到啦", (MARK,)) == MARK + A          # (the mark stays on the first line)
    assert w("好的\n好的", "好的") is None                                   # (two places: which one is not known)
    assert w("你好\n" + A, B) is None and w("你好", "") is None
    r = recall_drop.replaced
    assert r("[12-04 17:30] 你好\n[12-04 17:31] " + A, "[12-04 17:31] " + A, "") == ("[12-04 17:30] 你好", True)
    assert r("[12-04 17:31] " + A + "\n[12-04 17:32] 好", "[12-04 17:31] " + A, "") == ("[12-04 17:32] 好", True)
    assert r("[12-04 17:31] " + A + "1", "[12-04 17:31] " + A, "")[1] is False   # (only whole lines)
    assert recall_drop.waybills_in("顺丰 sf 0000-0000-0000-1，电话 13800001111") == [A]


def test_the_note_says_which_line_or_that_it_cannot_tell(clock):
    from src.prm.service import recall_note
    at, said = clock.now, clock.now - 120
    assert recall_note(at) == "达人撤回了一条消息（12-04 17:30），待审批的草稿可能是按撤回的内容写的，发之前请核对"
    assert recall_note(at, said=said, known=True) == (
        "达人撤回了一条消息（12-04 17:30）：撤回的是 17:28 那一句，已从她的话里拿掉；待审批的草稿可能是按撤回的内容写的，发之前请核对")
    assert recall_note(at, known=False) == (
        "达人撤回了一条消息（12-04 17:30）：认不出撤回的是哪一句，之前她发的单号、号码先别照着办；待审批的草稿可能是按撤回的内容写的，"
        "发之前请核对")


# ── her private chat ──────────────────────────────────────────────────────────────────────────────────────────────

def test_the_line_taken_back_is_out_of_the_job_not_taken_yet_the_rest_stays(bot, clock):
    bot.prm.handle(bot.msg("老师样品寄回去了"))
    clock.now += 20
    first = bot.msg(A)
    bot.prm.handle(first)
    [job] = bot.relay.store.list_jobs(5)
    assert lines_of(job) == ["老师样品寄回去了", A]
    clock.now += 40
    bot.prm.handle(recall_msg(bot, first["message_id"]))
    job = bot.relay.store.get(job["id"])
    assert job["status"] == "pending" and lines_of(job) == ["老师样品寄回去了"]
    deal = bot.prm.store.deal_of(1)
    assert "撤回的是 17:30 那一句" in deal["attention"]
    [mark] = bot.prm.recalls.job_meta(deal["id"])
    assert mark == {"at": clock.now, "known": True, "said": clock.now - 40, "waybills": [A]}


def test_a_job_left_with_no_line_of_hers_is_cancelled(bot, clock):
    first = bot.msg(A)
    bot.prm.handle(first)
    job = latest(bot)
    clock.now += 30
    bot.prm.handle(recall_msg(bot, first["message_id"]))
    job = bot.relay.store.get(job["id"])
    assert job["status"] == "cancelled" and job["text"] == ""
    assert bot.worker_takes() is None                                          # nothing to draft


def test_one_bubble_of_a_burst_taken_back_leaves_the_others(bot, clock):
    burst = bot.msg("收到啦\n" + A, _burst_message_ids=["b1", "b2"], _burst_contents=["收到啦", A])
    bot.prm.handle(burst)
    clock.now += 30
    bot.prm.handle(recall_msg(bot, "b2"))
    assert lines_of(latest(bot)) == ["收到啦"]
    clock.now += 10
    bot.prm.handle(recall_msg(bot, "b1"))                                      # (the other one too: nothing left)
    job = latest(bot)
    assert job["text"] == "" and job["status"] == "cancelled"


def test_the_draft_put_out_of_date_carries_her_lines_without_the_one_taken_back(bot, clock):
    """The second half of the real case: draft #1 (for A) waits; she takes A back; she sends B: the new job has B only,
    and says what was taken back (the worker never puts A into a 退样单)."""
    first = bot.msg(A)
    said = clock.now
    bot.prm.handle(first)
    job = bot.worker_takes()
    bot.finish(job["id"], draft(reply_draft="收到", message_kind="other", slots={}, stage_proposal=""))
    [packet] = bot.prm.store.packets(("pending",))
    clock.now += 60
    recalled = clock.now
    bot.prm.handle(recall_msg(bot, first["message_id"]))
    waiting = bot.prm.store.packet(packet["id"])
    assert waiting["status"] == "pending" and waiting["needs_attention"]     # (the draft from A: held, as before)
    assert "撤回的是" in waiting["reason"]
    assert bot.relay.store.get(job["id"])["text"] == f"[12-04 17:30] {A}"    # (a job taken: as the Mac had it)
    clock.now += 180
    bot.prm.handle(bot.msg(B))
    assert bot.prm.store.packet(packet["id"])["status"] == "superseded"
    second = latest(bot)
    assert lines_of(second) == [B] and A not in second["text"]
    meta = json.loads(second["meta"])
    assert meta["recall"] == [{"at": recalled, "known": True, "said": said, "waybills": [A]}]
    assert [s["what"] for s in meta["sent"]] == ["failed"]                    # (draft #1 never went out)


def test_without_an_id_the_bot_says_it_cannot_tell_and_the_jobs_and_the_brain_say_so(bot, clock):
    bot.prm.handle(bot.msg(A))
    job = bot.worker_takes()
    bot.finish(job["id"], draft(reply_draft="收到", message_kind="other", slots={}, stage_proposal=""))
    clock.now += 60
    bot.prm.handle(recall_msg(bot))                                            # (no recalled_id: an older backend)
    deal = bot.prm.store.deal_of(1)
    assert "认不出撤回的是哪一句" in deal["attention"]
    [packet] = bot.prm.store.packets(("pending",))
    assert "认不出撤回的是哪一句" in packet["reason"]
    recalled_at = clock.now
    clock.now += 180
    bot.prm.handle(bot.msg(B))
    second = latest(bot)
    assert lines_of(second) == [A, B]                                          # (nothing is guessed away)
    assert json.loads(second["meta"])["recall"] == [{"at": recalled_at, "known": False}]
    assert bot.prm.plan._recalls(deal) == [{"at": recalled_at, "known": False}]  # (the brain's state.recall)
    # an operator decided on one of her drafts: the recall is seen to, the next jobs are not told any more
    job = bot.worker_takes()
    bot.finish(job["id"], draft(reply_draft="收到", message_kind="other", slots={}, stage_proposal=""))
    [packet] = bot.prm.store.packets(("pending",))
    assert bot.prm.decide(packet["id"], "drop")["ok"]
    assert bot.prm.recalls.job_meta(deal["id"]) == []
    clock.now += 60
    bot.prm.handle(bot.msg("在吗"))
    assert "recall" not in json.loads(latest(bot)["meta"])


def test_an_id_the_bot_did_not_keep_is_not_guessed(bot, clock):
    bot.prm.handle(bot.msg(A))
    clock.now += 30
    bot.prm.handle(recall_msg(bot, "m-not-kept"))                              # (a restart, a line read in a takeover)
    assert lines_of(latest(bot)) == [A]
    assert "认不出" in bot.prm.store.deal_of(1)["attention"]


def test_our_own_recall_is_only_recorded_as_before(bot, clock):
    hers = bot.msg(A)
    bot.prm.handle(hers)
    clock.now += 30
    # (WeChat's line of our own recall, even one naming the id of a line of hers: only recorded)
    bot.prm.on_own_message(recall_msg(bot, hers["message_id"], text="你撤回了一条消息"))
    assert lines_of(latest(bot)) == [A]
    assert bot.prm.recalls.job_meta(1) == []
    assert not any(n["key"] == "recall" for n in bot.prm.store.deal_of(1)["notices"])


def test_the_macs_edge_side_hands_the_recalled_id_on_too(bot, clock):
    first = bot.msg(A)
    bot.prm.handle(first)
    clock.now += 30
    bot.prm.on_chat_notice(CREATOR, RECALL, clock.now, "e1", recalled_id=first["message_id"])
    assert latest(bot)["status"] == "cancelled"
    assert bot.prm.recalls.job_meta(1)[0]["known"] is True


# ── the real case: her assistant in her group, the brain and 「做事」 on ─────────────────────────────────────────────

@pytest.fixture
def group(tmp_path):
    c = Clock(time.mktime((2026, 12, 4, 17, 30, 0, 0, 0, -1)))
    b = her_side_setup(c, tmp_path, prm_plan="shadow", prm_tasks="shadow", prm_draft_context="on")
    linked(b, member=1)
    yield b
    stop(b)


def test_her_assistants_line_taken_back_is_out_of_the_brains_and_tasks_lines(group):
    b = group
    first = gmsg(b, A, sender=BD)
    b.prm.handle(first)
    party = b.prm.store.party_by_wxid(CREATOR)
    plan_lines = b.prm.plan._load()["parties"][str(party["id"])]["lines"]
    assert [x["text"] for x in plan_lines] == [A]                             # (the brain heard it, not asked yet)
    deal = b.prm.store.deal_of(party["id"])
    assert [x["text"] for x in b.prm.tasks._entry(deal["id"])["lines"]] == [MARK + A]
    b.clock.now += 30
    assert b.prm.handle(group_recall(b, "测试商务", recalled_id=first["message_id"])) is True
    assert b.prm.plan._load()["parties"].get(str(party["id"]), {}).get("lines", []) == []   # out of the brain's lines
    assert b.prm.tasks._entry(deal["id"])["lines"] == []                     # ... and 「做事」's
    assert job_of(b) is None                                                   # (its job had nothing else: cancelled)


def test_the_real_case_in_her_group_the_second_draft_hears_only_the_right_number(group):
    b = group
    first = gmsg(b, A, sender=BD)
    b.prm.handle(first)
    party = b.prm.store.party_by_wxid(CREATOR)
    _, packet = drafted(b, "收到")
    b.clock.now += 60
    assert b.prm.handle(group_recall(b, "测试商务", recalled_id=first["message_id"])) is True
    assert held(b, packet) and "撤回的是" in b.prm.store.packet(packet["id"])["reason"]
    b.clock.now += 180
    b.prm.handle(gmsg(b, B, sender=BD))
    job = job_of(b)
    assert lines_of(job) == [MARK + B]
    assert json.loads(job["meta"])["recall"][0]["waybills"] == [A]
    state = b.prm.plan._state_of(1, party, b.prm.store.deal_of(party["id"]), GROUP, b.clock.now, lambda t: t)
    assert state["recall"][0]["known"] is True and state["recall"][0]["waybills"] == [A]


# ── the real WCDB backend: WeChat rewrites the row in place ───────────────────────────────────────────────────────

@pytest.fixture
def world(tmp_path, monkeypatch):
    monkeypatch.chdir(tmp_path)
    w = World(tmp_path)
    yield w
    w.stop()


def test_on_the_real_backend_the_rewritten_row_names_the_line_and_it_is_out(world):
    world.register()
    run = world.run()
    world.wechat.say(CREATOR, CREATOR, "老师样品寄回去了", world.clock.now)
    run.poll()
    world.wechat.say(CREATOR, CREATOR, A, world.clock.now + 5)
    run.poll()
    [job] = world.jobs()
    assert text_lines(job) == ["老师样品寄回去了", A]
    take_back(world.wechat, CREATOR, A)
    run.poll()
    [job] = world.jobs()
    assert text_lines(job) == ["老师样品寄回去了"] and job["status"] == "pending"
    world.clock.now += SETTLE_SEC + 1
    world.mac_drafts(run, draft(reply_draft="收到", message_kind="other", slots={}, stage_proposal=""))
    world.clock.now += 60
    world.wechat.say(CREATOR, CREATOR, B, world.clock.now)
    run.poll()
    newest = world.jobs()[-1]
    assert text_lines(newest) == ["老师样品寄回去了", B]
    assert json.loads(newest["meta"])["recall"][0]["waybills"] == [A]
