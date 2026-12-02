"""对接人的私聊 (PRM_STAFF_CHAT, 2026-12-02; src/prm/staff_chat.py and its hooks in PrmService ``handle``,
``on_own_message``, ``_take``, ``_submit``, ``on_result``, ``send_approved``, ``_deliver``, ``send_holding_replies``,
``take_new_friend``, ``private_wxids``; phase 2 of 「合作单跟着达人走」).

The owner: an agency's 运营 / 商务 talk to this account in private too, about whichever creator they carry.  The idea: the
private chat of somebody of a creator's side is one more chat of that creator's deal; a burst there is first given to
ONE of the deals she carries.  The real case (names changed): 「机构运营-小甲」 is the body of 「露露」's deal (group 1, a
legacy body) and of the side of the anchored deals 「可可」 and 「朵朵」 (groups 3, 4).  In her private chat: 「老师，朵朵这边
UID 是 … 和 …，辛苦建一下链接」 → 朵朵 by the name, both numbers on 朵朵's 资料卡, the brain plans it for 朵朵, the draft goes to
小甲's private chat and waits; ten minutes later 「好的谢谢」 → 朵朵 (sticky); next day a 小红书 profile link and 「这个达人可以
合作啵」 → the worker says ``new``: nothing drafted, one 「（对接人）」 line; then 「上次那几顶帽子到了吗」 → the worker decides
(two parcels on the way: 0, the admin's line; one: that one).

The backend is the anchor tests' spy (every call kept with its arguments): an anchor is never one of them, nobody in no
linked group is ever looked up, read or answered.  The relay, the PRM service and the admin handler are real; the
worker's answers are written by hand in the contract's shape (tests/test_prm_staff_chat_worker.py proves the worker's
side).  Every name, id and number is made up.
"""

import json
import re
import subprocess
import sys
import time
import types
from pathlib import Path

import pytest

from test_prm import ADMIN, Clock, draft
from test_prm_boss_groups import restart
from test_prm_boss_group_pick import stop, wire
from test_prm_group_anchor import (G1, G3, G4, G5, NAMES, OP1, OP2, OP3, STAFF, T3, T4, T5, gline, legacy, make,
                                   no_opening, party_of, sent_under_anchor, staff_group, under_anchor)

from src.prm import gates
from src.prm import staff_chat as sc
from src.prm.service import HER_SIDE_HELD, SETTLE_SEC, SHOWN_HOLDS, PrmService
from src.prm.boss_groups import HER_SIDE_MARK
from src.prm.store import APPROVED, PENDING, SUPERSEDED, PrmStore
from src.relay.service import job_meta

ROOT = Path(__file__).resolve().parents[1]
BASE = "d99c6c3"                        # before this feature: the switch off is it

UID1, UID2 = "1234567890123456", "6543210987654321"      # made-up 抖音 UIDs
STRANGER = "wxid_stranger09"            # somebody in no linked group
LINK_ASK = f"老师，朵朵这边 UID 是 {UID1} 和 UID {UID2}，辛苦建一下链接"
PROFILE = "https://www.xiaohongshu.com/user/profile/5f0000000000000000000001"


@pytest.fixture
def clock():
    return Clock(time.mktime((2026, 12, 2, 10, 30, 0, 0, 0, -1)))


def staffed(clock, tmp_path, *, on=True, friends=(OP2,), later=None, **prm):
    """The real case's world: 露露's group from two weeks ago (the switch off then: 小甲 its legacy body), the switch(es)
    on and a restart, then 可可's and 朵朵's groups with the agency's three (anchored at once).  ``friends``: whose private
    chat WeChat has (小乙 by default; 小甲 is 露露's party: hers is read anyway); ``later``: settings turned on with the
    switch (PRM_PLAN=on, say: the legacy group's draft of two weeks ago was written without it)."""
    b = make(clock, tmp_path, anchor=False, **prm)
    legacy(b)
    anchors_on(b, on, friends, **(later or {}))
    assert staff_group(b, G3, T3) == 1 and staff_group(b, G4, T4) == 1
    no_opening(b, G3)
    no_opening(b, G4)
    b.prm.staff_chat.refresh()
    return b


def anchors_on(b, on: bool, friends=(), **more):
    """The owner turns PRM_GROUP_ANCHOR and PRM_STAFF_CHAT on: the bot restarts on the same databases and backend."""
    b.prm._config.prm_group_anchor = "on"
    b.prm._config.prm_staff_chat = "on" if on else "off"
    for key, value in more.items():
        setattr(b.prm._config, key, value)
    restart(b, b.backend)
    wire(b)
    b.backend.names.update(NAMES)
    b.backend.friends |= set(friends)


def deal_id(b, chat):
    return b.prm.store.deal_of(party_of(b, chat)["id"])["id"]


def lulu(b):
    return b.prm.store.party_by_wxid(OP1)


def pmsg(b, text, chat=OP1, **extra):
    """A private line of a 对接人 as the backend hands it on."""
    return {"message_id": f"p{time.time_ns()}", "chat_id": chat, "sender_id": chat, "sender_name": NAMES.get(chat, ""),
            "content": text, "msg_type": 1, "is_group": False, "timestamp": b.clock.now, **extra}


def own(b, text, chat=OP1):
    return {"message_id": f"o{time.time_ns()}", "chat_id": chat, "sender_id": "wxid_me01", "sender_name": "商务号",
            "content": text, "msg_type": 1, "is_group": False, "timestamp": b.clock.now}


def announce(b, ops=("plan", "route")):
    b.relay.note_worker(None, kinds=("prm",), ops=ops)


def tick(b, secs=SETTLE_SEC + 2, ops=("plan", "route")):
    """Time goes on; the worker's poll announces ``ops``; one round of the sender thread."""
    b.clock.now += secs
    announce(b, ops)
    for name in ("staff_chat", "plan", "tasks"):
        if hasattr(b.prm, name):                    # (the code before this feature has no staff_chat)
            getattr(b.prm, name)._last = 0.0
    b.prm.tick()


def route_answer(about=0, new=False, why="看不出"):
    return json.dumps({"op": "route", "v": 1, "route": {"about": about, "new": new, "why": why}}, ensure_ascii=False)


def routes(b):
    return [j for j in jobs(b) if j["meta"].get("op") == "route"]


def jobs(b):
    return [{**j, "meta": job_meta(j)} for j in b.relay.store.list_jobs(limit=500)]


def drafts_in(b, chat):
    return [j for j in jobs(b) if j["chat_id"] == chat and not j["meta"].get("op")]


def write(b, job, reply="好的老师，这就安排", kind="faq"):
    """The worker takes ``job`` and writes its draft."""
    b.clock.now += SETTLE_SEC + 1
    while True:                                     # (another job ready first, a 资料卡 look-up: left running)
        taken = b.relay.next_job(0, ("prm",))
        assert taken is not None
        if taken["id"] == job["id"]:
            break
    b.finish(job["id"], draft(message_kind=kind, reply_draft=reply, slots={}, stage_proposal="", reason="kb/"))
    return b.prm.store.packet_for_job(job["id"])


def answer_route(b, about=0, new=False):
    """The worker takes the open route job and answers it."""
    [job] = [j for j in routes(b) if j["status"] in ("pending", "running")]
    while True:
        taken = b.relay.next_job(0, ("prm",))
        assert taken is not None
        if taken["id"] == job["id"]:
            break
    b.finish(job["id"], text=route_answer(about, new))
    return job


def admin_lines(b):
    for _ in range(4):
        b.prm.boss_groups._told_at = 0.0
        b.prm.boss_groups.sweep()
    return [t for c, t in b.texts if c == ADMIN]


def staff_lines(b):
    return [t for t in admin_lines(b) if t.startswith(sc.TAG_WORD)]


def sent_to(b, chat):
    return [t for c, t in b.texts if c == chat] + [p for c, p in b.files if c == chat]


# ── the real case ──────────────────────────────────────────────────────────────

def test_the_real_case(clock, tmp_path):
    b = staffed(clock, tmp_path, prm_account_card="on")
    try:
        keke, duoduo = party_of(b, G3), party_of(b, G4)
        assert b.prm.staff_chat.takes(OP1, lulu(b)) and OP1 in b.prm.private_wxids()
        # (一) 朵朵 by the name: her deal's her-side lines in 小甲's chat
        assert b.prm.handle(pmsg(b, LINK_ASK)) is True
        assert drafts_in(b, OP1) == []                               # (the burst settles first)
        tick(b)
        [job] = drafts_in(b, OP1)
        meta = job["meta"]
        assert (meta["party_id"], meta["deal_id"], meta[sc.META]) == (duoduo["id"], deal_id(b, G4), {"v": 1})
        assert job["text"].split("] ", 1)[1].startswith(HER_SIDE_MARK) and "night" not in meta
        assert routes(b) == []                                       # (no question: the name told)
        # both numbers on 朵朵's card (heard, said by her side, in private); none on 露露's
        facts = b.prm.store.facts(duoduo["id"])
        assert sorted(f["value"] for f in facts) == sorted([UID1, UID2])
        assert {f["who"] for f in facts} == {"她那边"} and {f["source"] for f in facts} == {"private"}
        assert b.prm.store.facts(lulu(b)["id"]) == [] and b.prm.store.facts(keke["id"]) == []
        packet = write(b, job)
        assert (packet["status"], packet["chat_id"], packet["party_id"]) == (PENDING, OP1, duoduo["id"])
        assert packet["meta"]["hold"] == sc.HELD and packet["meta"][sc.META] == {"name": "机构运营-小甲"}
        # (二) ten minutes later: 「好的谢谢」 is 朵朵's (sticky)
        b.clock.now += 600
        b.prm.handle(pmsg(b, "好的谢谢"))
        tick(b)
        assert routes(b) == []
        assert drafts_in(b, OP1)[0]["meta"]["party_id"] == duoduo["id"] and len(drafts_in(b, OP1)) == 2
        # (三) next day: a profile link and 「这个达人可以合作啵」: the worker says new: nothing drafted, one line
        b.clock.now += 86400
        before = (len(drafts_in(b, OP1)), len(b.prm.store.events(limit=None)), len(b.prm.store.facts()))
        b.prm.handle(pmsg(b, PROFILE))
        b.prm.handle(pmsg(b, "这个达人可以合作啵"))
        tick(b)
        [asked] = [j for j in routes(b) if j["status"] == "pending"]
        request = asked["meta"]["route"]
        assert [x["text"] for x in request["lines"]] == [PROFILE[:-22] + "…0001", "这个达人可以合作啵"]   # (no number whole)
        assert len(request["candidates"]) == 3 and request["candidates"][2]["line"].startswith("称呼：露露")
        answer_route(b, new=True)
        tick(b)
        assert (len(drafts_in(b, OP1)), len(b.prm.store.events(limit=None)), len(b.prm.store.facts())) == before
        [line] = staff_lines(b)
        assert line.startswith("（对接人）机构运营-小甲 在私聊里发了 2 句") and "像是在介绍一位新达人" in line
        assert "请你回她" in line and OP1 not in line
        # (四) 「上次那几顶帽子到了吗」 (an hour on): the worker cannot tell (two parcels on the way): the admin's line
        b.clock.now += 3600
        b.prm.handle(pmsg(b, "上次那几顶帽子到了吗"))
        tick(b)
        answer_route(b, about=0)
        tick(b)
        assert len(staff_lines(b)) == 2 and "分不出说的是哪位达人" in staff_lines(b)[-1]
        # nothing went to anybody but the admin; the anchors are nobody's chat
        assert sent_to(b, OP1) == [] and under_anchor(b) == [] and sent_under_anchor(b) == []
    finally:
        stop(b)


# ── 1. who is a 对接人 ─────────────────────────────────────────────────────────

def test_a_stranger_in_no_linked_group_is_never_read_looked_up_or_answered(clock, tmp_path):
    b = staffed(clock, tmp_path, friends=(OP2, STRANGER))
    try:
        assert STRANGER not in b.prm.private_wxids() and not b.prm.is_party_chat(STRANGER)
        assert b.prm.handle(pmsg(b, "你好，我们是做达人的，可以合作吗", chat=STRANGER)) is False
        for _ in range(3):
            tick(b, 120)
        assert not [c for c in b.backend.asked if STRANGER in [str(a) for a in c[1]]]   # (never even looked up)
        assert sent_to(b, STRANGER) == [] and b.prm.store.party_by_wxid(STRANGER) is None
        assert STRANGER not in json.dumps(b.prm.store.meta_value(sc.STATE) or "")
    finally:
        stop(b)


def test_a_no_party_contact_is_read_only_while_in_a_linked_group_and_wechat_has_her_chat(clock, tmp_path):
    """小乙 (no party) is of 可可's and 朵朵's side: a registry row (her name as this account sees her, since when), her
    chat read once WeChat has it (``has_private_chat``); not before.  Out of every linked group: not read at once, the
    row dropped KEEP_SEC later."""
    b = staffed(clock, tmp_path, friends=())
    try:
        state = json.loads(b.prm.store.meta_value(sc.STATE))
        assert state["people"][OP2]["name"] == "机构商务-小乙" and state["people"][OP2]["gone"] is None
        assert OP2 not in b.prm.private_wxids() and b.prm.handle(pmsg(b, "老师好", chat=OP2)) is False
        b.backend.friends.add(OP2)
        b.prm.boss_groups._knows.clear()
        b.prm.staff_chat.refresh()
        changed = b.changed
        assert OP2 in b.prm.private_wxids() and b.prm.is_party_chat(OP2)
        assert b.prm.handle(pmsg(b, "老师好，可可这边想寄样", chat=OP2)) is True
        # out of every linked group (both groups dropped her): no longer read, at once
        for chat in (G1, G3, G4):
            row = b.prm.store.boss_group(chat)
            b.prm.store.update_boss_group(chat, b.clock.now, members=[m for m in row["members"] if m["wxid"] != OP2])
        b.prm.staff_chat.refresh()
        assert OP2 not in b.prm.private_wxids() and b.changed >= changed
        assert json.loads(b.prm.store.meta_value(sc.STATE))["people"][OP2]["gone"] == b.clock.now
        b.clock.now += sc.KEEP_SEC + 1
        b.prm.staff_chat.refresh()
        assert OP2 not in (json.loads(b.prm.store.meta_value(sc.STATE) or "{}").get("people") or {})
    finally:
        stop(b)


def test_a_party_of_nobody_elses_side_is_no_contact_her_chat_is_her_own_deals(clock, tmp_path):
    b = make(clock, tmp_path, anchor=False)
    try:
        legacy(b)
        anchors_on(b, True)
        b.prm.staff_chat.refresh()
        assert not b.prm.staff_chat.takes(OP1, lulu(b))            # (only 露露's group: her own deal's)
        b.prm.handle(pmsg(b, "私聊问一下"))
        job = b.relay.store.latest_open(OP1, drafts_only=True, system=False)
        assert json.loads(job["meta"])["party_id"] == lulu(b)["id"] and sc.META not in json.loads(job["meta"])
    finally:
        stop(b)


def test_a_creator_a_person_stopped_is_never_read_as_a_contact(clock, tmp_path):
    """小乙 registered and stopped (停用) by a person: of her side in the anchored groups all the same, but her private chat
    is not read for this feature (the person's 停用 stands)."""
    b = staffed(clock, tmp_path)
    try:
        party = b.prm.register(OP2, "机构商务-小乙", "")
        b.prm.set_active(party["id"], False)
        b.prm.staff_chat.refresh()
        assert OP2 in b.prm.staff_chat.contacts() and OP2 not in b.prm.private_wxids()
        assert b.prm.handle(pmsg(b, "朵朵这边想寄样", chat=OP2)) is False
    finally:
        stop(b)


def test_never_this_account_a_boss_the_admin_or_a_cc_user(clock, tmp_path):
    b = staffed(clock, tmp_path, prm_boss_group_max=10)
    try:
        row = b.prm.store.boss_group(G3)
        members = [*row["members"], {"wxid": ADMIN, "name": "管理员测试"}, {"wxid": "wxid_helper", "name": "cc测试"}]
        b.prm.store.update_boss_group(G3, b.clock.now, members=members)
        b.prm.staff_chat.refresh()
        found = b.prm.staff_chat.contacts()
        assert set(found) == set(STAFF)
        # (小乙 is of 露露's side in 露露's group too: three deals; 小甲 of 可可's and 朵朵's, her own group is no other)
        assert found[OP2]["deals"] == {deal_id(b, g): party_of(b, g)["id"] for g in (G1, G3, G4)}
        assert found[OP1]["deals"] == {deal_id(b, g): party_of(b, g)["id"] for g in (G3, G4)}
        assert not any(sc.made_up(w) for w in found)
    finally:
        stop(b)


# ── 2. which deal a burst is for ───────────────────────────────────────────────

def test_one_candidate_is_it(clock, tmp_path):
    b = make(clock, tmp_path, anchor=False)
    try:
        anchors_on(b, True, (OP2,))
        assert staff_group(b, G3, T3) == 1
        no_opening(b, G3)
        b.prm.staff_chat.refresh()
        b.prm.handle(pmsg(b, "老师在吗", chat=OP2))
        tick(b)
        [job] = drafts_in(b, OP2)
        assert job["meta"]["party_id"] == party_of(b, G3)["id"] and routes(b) == []
    finally:
        stop(b)


def test_two_names_in_a_burst_ask_the_worker_and_its_answer_routes_it(clock, tmp_path):
    b = staffed(clock, tmp_path)
    try:
        b.prm.handle(pmsg(b, "可可和朵朵的样品都寄了吗", chat=OP2))
        tick(b)
        [asked] = routes(b)
        request = asked["meta"]["route"]
        assert asked["chat_id"] == sc.CHAT and asked["text"] == sc.JOB_TEXT
        assert [c["n"] for c in request["candidates"]] == [1, 2, 3]          # (露露's group has her too)
        assert all(len(c["line"]) <= sc.CANDIDATE_CHARS for c in request["candidates"])
        assert drafts_in(b, OP2) == []
        answer_route(b, about=2)
        tick(b)
        [job] = drafts_in(b, OP2)
        cands = [c["deal"] for c in b.prm.staff_chat.candidates(OP2, None)]
        assert job["meta"]["deal_id"] == cands[1]
        summary = json.loads(b.relay.store.get(asked["id"])["meta"])
        assert summary == {"op": "route", "summary": {"answer": "about"}}          # (her words not kept there)
    finally:
        stop(b)


def test_a_line_written_while_the_worker_is_asked_is_the_next_burst(clock, tmp_path):
    b = staffed(clock, tmp_path)
    try:
        b.prm.handle(pmsg(b, "可可和朵朵的样品都寄了吗", chat=OP2))
        tick(b)
        [asked] = routes(b)
        b.prm.handle(pmsg(b, "露露那边也问一下", chat=OP2))
        answer_route(b, about=1)                                   # (朵朵: the first candidate)
        tick(b)
        [job] = drafts_in(b, OP2)
        assert job["meta"]["deal_id"] == deal_id(b, G4) and "露露那边也问一下" not in job["text"]
        write(b, job)
        tick(b)                                                    # (the later line: routed on its own, by its name)
        assert drafts_in(b, OP2)[0]["meta"]["deal_id"] == deal_id(b, G1)
        assert "露露那边也问一下" in drafts_in(b, OP2)[0]["text"] and len(routes(b)) == 1
    finally:
        stop(b)


def test_sticky_within_thirty_minutes_unless_another_is_named_and_not_after(clock, tmp_path):
    b = staffed(clock, tmp_path)
    try:
        b.prm.handle(pmsg(b, "朵朵这边想寄样", chat=OP2))
        tick(b)
        first = drafts_in(b, OP2)[0]
        write(b, first)
        b.clock.now += 20 * 60
        b.prm.handle(pmsg(b, "谢谢老师", chat=OP2))
        tick(b)
        assert routes(b) == [] and drafts_in(b, OP2)[0]["meta"]["deal_id"] == deal_id(b, G4)
        write(b, drafts_in(b, OP2)[0])
        b.clock.now += 5 * 60
        b.prm.handle(pmsg(b, "可可的也安排一下", chat=OP2))      # (names another: that one, by the name)
        tick(b)
        assert routes(b) == [] and drafts_in(b, OP2)[0]["meta"]["deal_id"] == deal_id(b, G3)
        write(b, drafts_in(b, OP2)[0])
        b.clock.now += sc.STICKY_SEC + 60
        b.prm.handle(pmsg(b, "在吗", chat=OP2))                  # (too long since: the worker is asked)
        tick(b)
        assert len(routes(b)) == 1
    finally:
        stop(b)


@pytest.mark.parametrize("how", ["no_worker", "late", "unreadable", "zero", "failed"])
def test_an_unrouted_burst_touches_no_deal_and_tells_the_admin_once(clock, tmp_path, how):
    """No worker announcing the op, no answer in ROUTE_WAIT_SEC, an answer of another shape, ``about`` 0, a problem:
    nothing drafted or recorded on any deal (no event, no card entry, no finder search, no task), ONE admin line (none
    more for this chat within STICKY_SEC)."""
    b = staffed(clock, tmp_path, prm_account_card="on", prm_account_find="on", prm_tasks="shadow",
                prm_draft_context="on")
    try:
        ops = ("plan",) if how == "no_worker" else ("plan", "route")
        tick(b, 120, ops=ops)                             # (the rounds of what was there before: settled)
        before = (len(b.prm.store.events(limit=None)), len(b.prm.store.facts()), len(b.prm.store.tasks()),
                  len([j for j in jobs(b) if j["meta"].get("op") not in (None, "route")]))
        b.prm.handle(pmsg(b, f"老师，帮我看下这个 UID {UID1} 寄样到哪了", chat=OP2))
        tick(b, ops=ops)
        if how != "no_worker":
            [asked] = routes(b)
            taken = b.relay.next_job(0, ("prm",))
            while taken["id"] != asked["id"]:
                taken = b.relay.next_job(0, ("prm",))
            if how == "late":
                tick(b, sc.ROUTE_WAIT_SEC + 1)
                assert b.relay.store.get(asked["id"])["status"] in ("cancelled", "running")
            else:
                text = {"unreadable": "我觉得是第一个", "zero": route_answer(0),
                        "failed": json.dumps({"op": "route", "v": 1, "problem": "模型没答上来", "code": "model"})}[how]
                b.finish(asked["id"], text=text)
                tick(b)
        assert drafts_in(b, OP2) == []
        assert (len(b.prm.store.events(limit=None)), len(b.prm.store.facts()), len(b.prm.store.tasks()),
                len([j for j in jobs(b) if j["meta"].get("op") not in (None, "route")])) == before
        [line] = staff_lines(b)
        assert line.startswith("（对接人）机构商务-小乙 在私聊里发了 1 句") and "分不出说的是哪位达人" in line
        assert "她带的：朵朵、可可、露露" in line and UID1 not in line and OP2 not in line
        assert not any(UID1 in json.dumps(j, ensure_ascii=False) for j in jobs(b) if j["meta"].get("op") != "route")
        # a second burst within STICKY_SEC: drafted nowhere either, no second line
        b.clock.now += 120
        b.prm.handle(pmsg(b, "在吗", chat=OP2))
        tick(b, ops=("plan",))
        assert len(staff_lines(b)) == 1 and drafts_in(b, OP2) == []
        assert sent_to(b, OP2) == []
    finally:
        stop(b)


def test_a_legacy_body_s_burst_about_another_creator_never_falls_back_to_her_own_deal(clock, tmp_path):
    b = staffed(clock, tmp_path)
    try:
        b.prm.handle(pmsg(b, "可可这边的帽子到了，谢谢老师"))
        tick(b)
        [job] = drafts_in(b, OP1)
        assert job["meta"]["party_id"] == party_of(b, G3)["id"] and job["meta"]["party_id"] != lulu(b)["id"]
        assert b.prm.store.deal_of(lulu(b)["id"])["last_message_at"] is None or \
            b.prm.store.deal_of(lulu(b)["id"])["last_message_at"] < b.clock.now - 3600
        write(b, job)
        # her own deal by its name: exactly as before (no 对接人 mark, no hold of this feature)
        b.prm.handle(pmsg(b, "露露那边的链接发我一下"))
        tick(b)
        mine = drafts_in(b, OP1)[0]
        assert mine["meta"]["party_id"] == lulu(b)["id"] and sc.META not in mine["meta"]
        assert HER_SIDE_MARK not in mine["text"]
    finally:
        stop(b)


def test_an_empty_auto_registered_deal_is_never_a_candidate_and_gets_no_opening(clock, tmp_path):
    """小乙 registered by the bot as a new friend (an empty deal): she is a 对接人; no 开场白, her lines from before are
    a burst routed like any (not drafted on her empty deal)."""
    b = staffed(clock, tmp_path)
    try:
        party = b.prm._register(OP2, "机构商务-小乙", "自动登记", how="friend")
        assert b.prm.staff_chat.takes(OP2, party)
        assert [c["own"] for c in b.prm.staff_chat.candidates(OP2, party)] == [False, False, False]
        assert b.prm.take_new_friend(OP2, [pmsg(b, "朵朵这边想要寄样", chat=OP2)], whole=True) == 0
        tick(b)
        [job] = drafts_in(b, OP2)
        assert job["meta"]["party_id"] == party_of(b, G4)["id"] and "opening" not in job["meta"]
        assert b.prm.store.events(b.prm.store.deal_of(party["id"])["id"], kinds=("opening",)) == []
    finally:
        stop(b)


# ── 3. a routed burst is that deal's: and nothing goes to her without a person's word ──

def routed_draft(b, text="朵朵这边想寄样", chat=OP2, reply="好的老师，这就给朵朵安排"):
    b.prm.handle(pmsg(b, text, chat=chat))
    tick(b)
    job = drafts_in(b, chat)[0]
    return job, write(b, job, reply=reply)


def test_every_hold_that_could_send_it_by_itself_is_overruled(clock, tmp_path):
    """The gate of its kind auto, the 下班时段 all day, 自动模式 on with PRM_AUTO_MODE_GROUPS, 开场白自动发, a 「稍等」 after
    PRM_HOLDING_MIN: the draft waits with HELD, no 「稍等」 ever, no ``meta.night`` on the job; an approval no person gave
    (forged into the store: route auto / night / opening) is sent back by ``send_approved`` and refused by ``_deliver``;
    a person's 「发送」 sends it, to her chat, once."""
    b = staffed(clock, tmp_path, prm_night_auto_hours="00:00-23:59", prm_auto_mode_groups="on",
                prm_opening_auto_min=1, prm_holding_min=10)
    try:
        b.prm.store.set_gate("faq", gates.AUTO, b.clock.now)
        b.prm.set_auto_mode(True)
        job, packet = routed_draft(b)
        assert "night" not in job["meta"] and "opening_auto" not in job["meta"]
        assert (packet["status"], packet["route"], packet["meta"]["hold"]) == (PENDING, gates.REVIEW, sc.HELD)
        assert sc.HELD in SHOWN_HOLDS and "auto_at" not in packet["meta"]
        for _ in range(3):
            tick(b, 11 * 60)
        assert sent_to(b, OP2) == []                                 # (no 「稍等」, nothing by itself)
        for route in (gates.AUTO, gates.NIGHT, "opening"):
            assert b.prm.store.move(packet["id"], (PENDING,), APPROVED, decided_at=b.clock.now, route=route)
            b.prm.send_approved()
            back = b.prm.store.packet(packet["id"])
            assert (back["status"], back["route"], back["meta"]["hold"]) == (PENDING, gates.REVIEW, sc.HELD), route
            assert b.prm.store.move(packet["id"], (PENDING,), APPROVED, decided_at=b.clock.now, route=route)
            assert b.prm._deliver(b.prm.store.packet(packet["id"])) == 0
            assert b.prm.store.packet(packet["id"])["status"] == PENDING and sent_to(b, OP2) == []
        assert b.prm.decide(packet["id"], "send")["ok"]
        b.prm.send_approved()
        assert sent_to(b, OP2) == ["好的老师，这就给朵朵安排"] and b.prm.store.packet(packet["id"])["status"] == "sent"
        assert json.loads(b.prm.store.meta_value(sc.STATE))["chats"][OP2]["last"]["deal"] == deal_id(b, G4)
    finally:
        stop(b)


def test_a_task_question_in_her_chat_is_never_sent_by_itself(clock, tmp_path):
    """A packet of no job for a 对接人's chat (a 「做事」 question to her, say): never a 「稍等」 for it, an approval no
    person gave sent back."""
    b = staffed(clock, tmp_path)
    try:
        duoduo = party_of(b, G4)
        pid = b.prm.store.add_packet(deal_id=deal_id(b, G4), party_id=duoduo["id"], job_id=None, chat_id=OP2,
                                     kind="other", text="老师，收件人发我一下", attachments=[], intent="", slots={},
                                     stage_proposal="", needs_attention=False, reason="", status=APPROVED,
                                     route=gates.AUTO, decided_at=b.clock.now, meta={}, now=b.clock.now)
        b.prm.send_approved()
        assert sent_to(b, OP2) == [] and b.prm.store.packet(pid)["status"] == PENDING
    finally:
        stop(b)


def test_what_the_bot_starts_for_the_deal_goes_to_her_group_never_the_contacts_chat(clock, tmp_path):
    b = staffed(clock, tmp_path, prm_reach_last_spoke="on")
    try:
        routed_draft(b)
        duoduo = party_of(b, G4)
        assert b.prm._reaching(duoduo, made=True)[0] == G4 and b.prm._reach(duoduo)[0] == G4
        made = b.prm.deal_action("shipment", {"deal_id": deal_id(b, G4), "carrier": "中通", "waybill": "ZT0000000001"})
        assert made["ok"] and b.prm._aim(b.prm.store.packet(made["packet"]))["chat_id"] == G4
    finally:
        stop(b)


def test_two_deals_never_share_an_open_draft_job_in_her_chat(clock, tmp_path):
    """朵朵's job is open in 小乙's chat: a burst for 可可 waits until it is written and handed over (the relay keeps one
    job a chat: a later line would join it, a reply of one deal would take another deal's lines along)."""
    b = staffed(clock, tmp_path)
    try:
        b.prm.handle(pmsg(b, "朵朵这边想寄样", chat=OP2))
        tick(b)
        [first] = drafts_in(b, OP2)
        b.prm.handle(pmsg(b, "可可的也安排一下", chat=OP2))
        tick(b)
        tick(b)
        assert drafts_in(b, OP2) == [first] and "可可" not in first["text"]
        write(b, first)
        tick(b)
        second = drafts_in(b, OP2)[0]
        assert second["id"] != first["id"] and second["meta"]["deal_id"] == deal_id(b, G3)
        assert "朵朵" not in second["text"] and "可可的也安排一下" in second["text"]
        assert b.prm.store.packet_for_job(first["id"])["status"] == PENDING      # (not put out of date by it)
    finally:
        stop(b)


def test_the_wechat_notice_says_whose_deal_and_that_it_goes_to_the_contacts_chat(clock, tmp_path):
    b = staffed(clock, tmp_path, prm_wechat_review="on")
    try:
        _, packet = routed_draft(b)
        b.prm.wechat_review.sweep()
        [notice] = [t for t in admin_lines(b) if t.startswith(f"#{packet['id']} 草稿")]
        head, second = notice.split("\n")[:2]
        assert head == f"#{packet['id']} 草稿 · 朵朵 · 对接人的私聊"
        assert second == "（发到她那边的对接人「机构商务-小乙」的私聊，不是达人本人：这份草稿一律等你看过再发）"
        shown = next(p for p in b.prm.snapshot()["pending"] if p["id"] == packet["id"])
        assert shown["staff_chat"] == {"name": "机构商务-小乙"} and shown["hold"] == sc.HELD
    finally:
        stop(b)


def test_the_brain_plans_it_for_that_deal_as_her_sides_private_lines_and_a_task_opens_there(clock, tmp_path):
    from test_prm_plan_on import SAMPLE, work

    b = staffed(clock, tmp_path, later={"prm_plan": "on", "prm_tasks": "shadow", "prm_draft_context": "on"})
    try:
        b.prm.handle(pmsg(b, "朵朵这边老师辛苦安排寄样", chat=OP2))
        tick(b)
        tick(b)
        took = work(b, plan={"actions": [SAMPLE], "reply": "好的老师"})
        [plan_job] = took["plans"]
        request = plan_job["meta"]["plan"]
        assert plan_job["meta"]["party_id"] == party_of(b, G4)["id"] and request["where"] == "private"
        assert request["state"]["staff_chat"] is True
        assert [(x["who"], x["text"]) for x in request["lines"]] == [("她那边", "她这边老师辛苦安排寄样")]   # (her 称呼 as 她)
        tick(b)
        [task] = b.prm.store.tasks()
        assert task["deal_id"] == deal_id(b, G4) and task["chat_id"] == OP2
        assert sent_to(b, OP2) == []
    finally:
        stop(b)


# ── 4. our own lines there ────────────────────────────────────────────────────

def test_a_line_typed_by_hand_takes_nothing_over_and_outdates_that_chats_drafts(clock, tmp_path):
    b = staffed(clock, tmp_path)
    try:
        _, packet = routed_draft(b)
        b.clock.now += 30
        b.prm.on_own_message(own(b, "好的我看一下", chat=OP2))
        gone = b.prm.store.packet(packet["id"])
        assert (gone["status"], gone["error"]) == (SUPERSEDED, sc.OWN_LINE_WHY)
        deal = b.prm.store.deal(deal_id(b, G4))
        assert deal["mode"] == "copilot"
        [ev] = b.prm.store.events(deal["id"], kinds=("operator_message",))
        assert ev["detail"]["kept"] is True and ev["detail"]["chat"] == OP2 and ev["detail"][sc.META] is True
        assert not any(e for d in (G1, G3) for e in b.prm.store.events(deal_id(b, d), kinds=("operator_message",)))
        # no waiting draft: the chat's last deal within STICKY_SEC; after it: nowhere
        b.clock.now += 60
        b.prm.on_own_message(own(b, "在的", chat=OP2))
        assert len(b.prm.store.events(deal["id"], kinds=("operator_message",))) == 2
        b.clock.now += sc.STICKY_SEC + 60
        before = len(b.prm.store.events(limit=None))
        b.prm.on_own_message(own(b, "老师好", chat=OP2))
        assert len(b.prm.store.events(limit=None)) == before
    finally:
        stop(b)


def test_the_bots_own_reply_read_back_is_confirmed_not_an_operators(clock, tmp_path):
    b = staffed(clock, tmp_path)
    try:
        _, packet = routed_draft(b)
        assert b.prm.decide(packet["id"], "send")["ok"]
        b.prm.send_approved()
        b.prm.on_own_message(own(b, "好的老师，这就给朵朵安排", chat=OP2))
        assert b.prm.store.packet(packet["id"])["status"] == "sent"
        assert b.prm.store.events(deal_id(b, G4), kinds=("operator_message",)) == []
        assert b.prm.store.deal(deal_id(b, G4))["mode"] == "copilot"
    finally:
        stop(b)


# ── a restart in the middle ───────────────────────────────────────────────────

def test_a_restart_in_the_middle_goes_on(clock, tmp_path):
    b = staffed(clock, tmp_path)
    try:
        b.prm.handle(pmsg(b, "朵朵这边想寄样", chat=OP2))
        restart(b, b.backend)                         # (stopped before the burst settled)
        wire(b)
        b.prm.staff_chat.refresh()
        tick(b)
        [job] = drafts_in(b, OP2)
        assert job["meta"]["deal_id"] == deal_id(b, G4) and "朵朵这边想寄样" in job["text"]
        write(b, job)
        b.clock.now += sc.STICKY_SEC + 60
        b.prm.handle(pmsg(b, "在吗", chat=OP2))
        tick(b)
        [asked] = routes(b)
        restart(b, b.backend)                         # (stopped while the worker thinks)
        wire(b)
        answer_route(b, about=2)
        tick(b)
        assert drafts_in(b, OP2)[0]["meta"]["deal_id"] == deal_id(b, G3) and len(drafts_in(b, OP2)) == 2
    finally:
        stop(b)


# ── the switch off: d99c6c3's, byte for byte; on, she no 对接人: as today ─────────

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
    parts = {}
    for path, attr in (("boss_groups", "BossGroups"), ("plan", "Plan"), ("wechat_review", "WechatReview"),
                       ("account_card", "AccountCard"), ("service", "PrmService")):
        module = _base(f"src/prm/{path}.py", f"src.prm.base_{path}_{BASE}")
        if module is None:
            return None
        parts[attr] = getattr(module, attr)
    service = sys.modules[f"src.prm.base_service_{BASE}"]
    for attr in ("BossGroups", "Plan", "WechatReview", "AccountCard"):
        setattr(service, attr, parts[attr])
    return parts["PrmService"]


def _the_case(b) -> dict:
    """The real case's private lines with the switch off (or on with nobody a 对接人): 小甲's (露露's chat), 小乙's (a
    friend with no party), our line by hand in 小甲's chat; the drafts written, a 「稍等」 after PRM_HOLDING_MIN."""
    out = {"handled": [b.prm.handle(pmsg(b, LINK_ASK, chat=OP1)), b.prm.handle(pmsg(b, "可可的也安排", chat=OP2))],
           "wxids": sorted(b.prm.private_wxids())}
    tick(b)
    job = b.relay.store.latest_open(OP1, drafts_only=True, system=False)
    if job is not None:
        write(b, {"id": job["id"]})
    tick(b, 11 * 60)
    b.prm.handle(pmsg(b, "好的谢谢", chat=OP1))
    tick(b)
    b.prm.on_own_message(own(b, "我看一下", chat=OP1))
    tick(b)
    store = b.prm.store
    out.update(
        parties=[{k: p[k] for k in ("id", "wxid", "name", "note", "active")}
                 for p in store.parties(include_inactive=True)],
        events=[(e["deal_id"], e["kind"], e["detail"], e["actor"]) for e in store.events(limit=None)],
        deals=[{k: d[k] for k in ("id", "mode", "stage", "last_by_chat")} for d in store.deals()],
        packets=[{k: p[k] for k in ("id", "chat_id", "party_id", "status", "route", "meta", "error")}
                 for p in store.packets(limit=100)],
        told=list(b.texts),
        jobs=[(j["chat_id"], j["text"], {k: v for k, v in json.loads(j["meta"]).items() if k != "ids"})
              for chat in (OP1, OP2, G1, G3, G4) for j in b.relay.store.recent(chat, limit=20)],
        state=store.meta_value(sc.STATE))
    return out


def _world(clock, tmp_path, base=None, on=False, friends=(OP2,)):
    b = make(clock, tmp_path, anchor=False)
    if base is not None:
        b.prm.stop()
        b.prm = base(b.prm._config, b.relay, store=PrmStore(":memory:"), clock=b.clock, send=b._send,
                     send_file=b._send_file, on_parties_changed=b._changed)
        b.prm.boss_groups.attach(b.backend)
        b.prm._pause = lambda sec: b.pauses.append(sec) or False
        wire(b)
    legacy(b)
    b.prm._config.prm_group_anchor = "on"
    b.prm._config.prm_staff_chat = "on" if on else "off"
    if base is not None:
        b.prm.stop()
        b.prm = base(b.prm._config, b.relay, store=b.prm.store, clock=b.clock, send=b._send, send_file=b._send_file)
        b.prm.boss_groups.attach(b.backend)
        b.prm._pause = lambda sec: b.pauses.append(sec) or False
    else:
        restart(b, b.backend)
    wire(b)
    b.backend.names.update(NAMES)
    b.backend.friends |= set(friends)
    assert staff_group(b, G3, T3) == 1 and staff_group(b, G4, T4) == 1
    no_opening(b, G3)
    no_opening(b, G4)
    return b


def test_switched_off_everything_is_d99c6c3s(clock, tmp_path):
    base = _base_service()
    if base is None:
        pytest.skip("git cannot give the base version")
    start = clock.now
    now = _world(clock, tmp_path / "now")
    try:
        assert not now.prm.staff_chat.on
        mine = _the_case(now)
    finally:
        stop(now)
    was = _world(Clock(start), tmp_path / "was", base=base)
    try:
        assert not hasattr(was.prm, "staff_chat")                       # (the code before this feature)
        theirs = _the_case(was)
    finally:
        stop(was)
    assert mine["handled"] == [True, False] and mine["state"] in (None, "")
    for key in mine:
        assert mine[key] == theirs[key], key


def test_on_with_nobody_a_contact_is_as_today(clock, tmp_path):
    """The switch on, but 小甲 is of nobody else's side (no anchored group yet) and 小乙 of no linked group: 小甲's chat is
    露露's exactly as with the switch off, 小乙's is not read."""
    def run(on, where):
        b = make(clock, where, anchor=False)
        try:
            legacy(b)
            anchors_on(b, on, (STRANGER,))
            b.prm.staff_chat.refresh()
            out = {"handled": [b.prm.handle(pmsg(b, LINK_ASK, chat=OP1)),
                               b.prm.handle(pmsg(b, "在吗", chat=STRANGER))],
                   "wxids": sorted(b.prm.private_wxids())}
            tick(b)
            out["jobs"] = [(j["chat_id"], j["text"], json.loads(j["meta"])) for j in b.relay.store.recent(OP1)]
            out["texts"] = list(b.texts)
            return out
        finally:
            stop(b)

    start = clock.now
    off = run(False, tmp_path / "off")
    clock.now = start
    on = run(True, tmp_path / "on")
    assert on == off and on["handled"] == [True, False] and STRANGER not in on["wxids"]


def test_the_words_are_pinned(clock, tmp_path):
    """The hold of this feature's drafts and the admin's two lines, word for word (names masked as the group notices
    show them; the creators' 称呼 as the admin's chat shows them; never a wxid)."""
    assert sc.HELD == "对接人的私聊：回复发到她那边对接人的私聊（不是达人本人），这份草稿一律等你看过再发"
    assert sc.TAG_WORD == "（对接人）" and sc.OWN_LINE_WHY == "运营在对接人的私聊里亲手回了"
    assert (sc.STICKY_SEC, sc.ROUTE_WAIT_SEC) == (1800, 40)
    b = staffed(clock, tmp_path)
    try:
        b.prm.handle(pmsg(b, "在吗", chat=OP2))
        tick(b)
        answer_route(b, about=0)
        tick(b)
        [line] = staff_lines(b)
        assert re.fullmatch(r"（对接人）机构商务-小乙 在私聊里发了 1 句（最新一句 \d\d:\d\d），机器人分不出说的是哪位达人"
                            r"（她带的：朵朵、可可、露露），什么都没起草。请你回她", line), line
        b.clock.now += sc.STICKY_SEC + 1
        b.prm.handle(pmsg(b, "这个达人可以合作吗", chat=OP2))
        tick(b)
        answer_route(b, new=True)
        tick(b)
        assert staff_lines(b)[-1].endswith("像是在介绍一位新达人（她带的：朵朵、可可、露露），什么都没起草。请你回她")
    finally:
        stop(b)
