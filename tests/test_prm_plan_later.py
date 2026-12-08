"""大脑定了、草稿没带：机器人自己去办 (2026-12-04), the bot's side: the brain's 直播手卡 and 选款链接 (src/prm/plan.py
``later``, ``_later_due``).

The owner's rule (2026-12-04): a brain decision is carried out by a system path, never left as a notice line.  A 手卡 is
made by 「做手卡」's own model run and a 选款链接 by the site from her 档位: neither fits in her draft (the worker's
plan_stage fills the 口令, the 货盘 and the 退样单 there).  So a bound plan (sure high, no question for the admin) whose
send_assets names one of them, with that path on, gives her draft job ``meta.plan.later``; once the draft came without it
and no draft of hers is being written or waits, the bot starts the existing job exactly as the console's button does
(always reviewed); a refusal that is no wait, or LATER_MAX_SEC without a chance, is one line in the admin's own chat.
The relay and the PRM service are real (test_prm's Bot, test_prm_plan_on's helpers); every name and line is made up.
"""

import json

from test_prm import ADMIN, CREATOR, draft
from test_prm_plan_on import (PLAN, admin, answer_text, bound, clock, deal, her, jobs, make, rows, stop,  # noqa: F401
                              tick, work)
from test_prm_worker import worker  # noqa: F401

from src.prm import handcards
from src.prm import plan as pl
from src.prm import sample_site
from src.prm import service as svc_mod
from src.prm.service import event_out

SITE = {"tool": "send_assets", "args": {"which": "site_link"}, "why": "她要选款链接"}
CARDS = {"tool": "send_assets", "args": {"which": "handcards"}, "why": "她要手卡"}
HUOPAN = {"tool": "send_assets", "args": {"which": "huopan"}, "why": "她要看款"}
LINK_TEXT = "老师，这是您的专属选款链接：https://site.example/s/AbCdEfGhIjKlMnOpQrStUv 选好提交就行～"
WORKER_READS_LATER = {"v": 2, "later": 1}          # (the answer's plan block of a worker that reads ``later``, L4)


def the_draft(b, took):
    [job] = took["drafts"]
    return job, b.prm.store.packet_for_job(job["id"])


def sent(b, packet):
    """The operator sends her burst's draft (its job's draft no longer waits)."""
    assert b.prm.decide(packet["id"], "send")["ok"]
    b.prm.send_approved()


def link_jobs(b):
    return [j for j in jobs(b) if isinstance(j["meta"].get(sample_site.LINK), dict)]


def card_jobs(b):
    return [j for j in jobs(b) if isinstance(j["meta"].get(svc_mod.HANDCARDS), dict)]


def brain(b):
    return [t for t in admin(b) if t.startswith(pl.TAG_WORD)]


# ── both sides name the same things ─────────────────────────────────────────────────────────────────────────────

def test_the_names_are_the_workers_and_the_consoles(worker):  # noqa: F811
    w = worker
    assert pl.LATER_KEY == w.plan_stage.DRAFT_LATER_KEY == "later" and pl.LATER == w.plan_stage.LATER
    assert pl.ACTOR == svc_mod.PLAN_ACTOR == "plan"
    assert svc_mod.DRAFT_WRITING == "她的草稿正在写，写好会出现在「待审批」里"
    assert svc_mod.DRAFT_WAITING == "「待审批」里已经有她的草稿：先处理那一份"
    for text in (sample_site.LOOKUP_STARTED.format(who="抖音号 ab12"), sample_site.LOOKUP_RUNNING.format(who="x", sec=3),
                 sample_site.LOOKUP_OTHER, sample_site.LOOKUP_STUCK.format(min=6)):
        assert sample_site.looking_up(text), text
    for text in (sample_site.OFF_TEXT, sample_site.GROUP_TEXT, svc_mod.DRAFT_WAITING, "", None):
        assert not sample_site.looking_up(text)
    assert pl.draft_meta(7, {**PLAN, "actions": [SITE]}, ["site_link", "nope"])["later"] == ["site_link"]
    assert "later" not in pl.draft_meta(7, {**PLAN, "actions": [SITE]})              # (none: the meta as before)
    merged = pl.combined([{**pl.draft_meta(1, PLAN), "later": ["handcards"]}, pl.draft_meta(2, {**PLAN, "actions": [SITE]},
                                                                                          ["site_link"])])
    assert merged["later"] == ["handcards", "site_link"]
    assert "later" not in pl.combined([pl.draft_meta(1, PLAN), pl.draft_meta(2, PLAN)])
    for text in (pl.ON_LATER_REFUSED, pl.ON_LATER_LATE, pl.ON_LATER_DROPPED):
        assert text.startswith(pl.TAG_WORD) and "！" not in text


# ── 选款链接 ──────────────────────────────────────────────────────────────────────────────────────────────────

def test_the_brains_link_is_sent_by_the_sites_own_job_once_her_draft_is_handled(clock, tmp_path):
    """Her burst asks for the pick page; the plan says send_assets site_link; her draft (a short reply, no link: a
    draft never carries one) waits; nothing more is started while it waits; sent, the bot starts 「发选款链接」 itself
    (``by`` plan), once; its draft is the site's fixed sentence and waits for a person, its note says the brain decided
    it; the deal's event is the link's; the admin hears no extra line."""
    b = make(clock, tmp_path, prm_sample_site_min=5)
    try:
        her(b, "老师，有选款的链接吗")
        took = bound(b, plan={"actions": [SITE], "read": "她要选款链接", "reply": "好的老师，链接这就发您"})
        job, packet = the_draft(b, took)
        assert job["meta"]["plan"]["later"] == ["site_link"]
        [row] = rows(b)
        assert b.prm.store.plan_row(row["id"])["done"]["later"] == ["site_link"]
        assert packet["status"] == "pending"
        for _ in range(3):
            tick(b, pl.LATER_EVERY_SEC + 1)
        assert link_jobs(b) == []                                            # (her draft still waits)
        sent(b, packet)
        tick(b, pl.LATER_EVERY_SEC + 1)
        [link] = link_jobs(b)
        assert link["meta"][sample_site.LINK]["by"] == "plan" and link["text"] == ""
        tick(b, pl.LATER_EVERY_SEC + 1)
        assert len(link_jobs(b)) == 1                                        # (once)
        assert b.prm.store.plan_row(row["id"])["done"]["later_site_link"] == link["id"]
        taken = [b.relay.next_job(0, ("prm",)) for _ in range(3)]
        assert link["id"] in [t["id"] for t in taken if t]
        b.finish(link["id"], draft(reply_draft=LINK_TEXT, message_kind="other", slots={}, stage_proposal="",
                                   reason="", site_link={"id": 3, "max": 10, "expires_at": None}))
        made = b.prm.store.packet_for_job(link["id"])
        assert made["status"] == "pending" and made["route"] == "review" and made["text"] == LINK_TEXT
        notices = " ".join(n["text"] for n in b.prm.store.deal(deal(b)["id"])["notices"])
        assert sample_site.PLAN_LINK_NOTE in notices and sample_site.LINK_NOTE not in notices
        [ev] = b.prm.store.events(deal(b)["id"], kinds=(sample_site.LINK,))
        assert ev["actor"] == "plan" and event_out(ev)["name"] == "派发选款链接的任务"
        assert not [t for t in brain(b) if "选款链接" in t]                   # (no line about it: its draft tells)
    finally:
        stop(b)


def test_a_refused_link_is_one_line_saying_why_and_nothing_is_started(clock, tmp_path):
    """Her deal went to 人工接管 before the link could go: the console's own refusal, one line in the admin's chat."""
    b = make(clock, tmp_path, prm_sample_site_min=5)
    try:
        her(b, "老师，有选款的链接吗")
        _, packet = the_draft(b, bound(b, plan={"actions": [SITE], "read": "她要选款链接"}))
        sent(b, packet)
        assert b.prm.deal_action("mode", {"deal_id": deal(b)["id"], "mode": "human"})["ok"]
        tick(b, pl.LATER_EVERY_SEC + 1)
        assert link_jobs(b) == []
        lines = [t for t in brain(b) if "选款链接" in t]
        assert lines == ["（大脑）小美：大脑定的选款链接没派出去：现在不在副驾驶模式（人工接管或暂停），不发选款链接"]
        tick(b, pl.LATER_EVERY_SEC + 1)
        assert [t for t in brain(b) if "选款链接" in t] == lines             # (once)
        # a refusal naming her account (a 档位 look-up that found none): its number by its last 4 only
        why = sample_site.NO_TIER.format(missing="聚水潭的达人广场里查不到她的抖音号 dytest12345678", todo="核对她的号码")
        party = b.prm.store.party_by_wxid(CREATOR)
        b.prm.plan._later_told("x", {"deal": deal(b)["id"], "party": party["id"], "plan": 99}, "site_link",
                               pl.ON_LATER_REFUSED.format(name="{name}", what="选款链接", why=why))
        [said] = [t for t in brain(b) if "档位" in t]
        assert "dytest12345678" not in said and "5678" in said and said.startswith("（大脑）小美：大脑定的选款链接没派出去：")
    finally:
        stop(b)


def test_a_draft_nobody_handles_is_given_up_after_hours_with_one_line(clock, tmp_path):
    b = make(clock, tmp_path, prm_sample_site_min=5)
    try:
        her(b, "老师，有选款的链接吗")
        bound(b, plan={"actions": [SITE], "read": "她要选款链接"})
        tick(b, pl.LATER_MAX_SEC - 60)
        assert link_jobs(b) == [] and not [t for t in brain(b) if "选款链接" in t]
        tick(b, 120)
        assert link_jobs(b) == []
        assert [t for t in brain(b) if "选款链接" in t] == [
            "（大脑）小美：大脑定的选款链接等了 6 小时，她的草稿一直没处理完，没派；要的话在控制台点「发选款链接」"]
        assert not b.prm.plan._load().get("later")
    finally:
        stop(b)


def test_with_the_site_off_or_a_plan_not_sure_nothing_is_owed(clock, tmp_path):
    """The site off: the draft job has no ``later`` (the worker's line as before); a plan unsure, or one asking the admin
    first: nothing is done later either."""
    for kw, plan in (({}, {"actions": [SITE]}),
                     ({"prm_sample_site_min": 5}, {"actions": [SITE], "sure": "low", "ask_admin": "发不发链接"}),
                     ({"prm_sample_site_min": 5}, {"actions": [SITE], "ask_admin": "她是几档"})):
        b = make(clock, tmp_path / str(len(kw)) / plan.get("sure", "high"), **kw)
        try:
            her(b, "老师，有选款的链接吗")
            took = bound(b, plan=plan)
            [job] = took["drafts"]
            assert "later" not in job["meta"]["plan"]
            assert not b.prm.plan._load().get("later")
            packet = b.prm.store.packet_for_job(job["id"])
            if packet["status"] == "pending":
                sent(b, packet)
            tick(b, pl.LATER_EVERY_SEC + 1)
            assert link_jobs(b) == []
        finally:
            stop(b)


def test_a_huopan_plan_owes_nothing_the_worker_fills_it(clock, tmp_path):
    b = make(clock, tmp_path, prm_sample_site_min=5, prm_handcards="on")
    try:
        her(b, "老师有货盘吗")
        [job] = bound(b, plan={"actions": [HUOPAN]})["drafts"]
        assert "later" not in job["meta"]["plan"] and not b.prm.plan._load().get("later")
    finally:
        stop(b)


# ── 直播手卡 ──────────────────────────────────────────────────────────────────────────────────────────────────

def test_the_brains_cards_the_draft_left_out_are_made_by_the_bots_own_job(clock, tmp_path):
    """PRM_HANDCARDS on: her draft job may carry cards (``handcards_ok``) and owes them (``later``); the draft came without
    any: once sent, 「做手卡」 is asked of the Mac (``by`` plan, her latest sample order's products: none here, the case
    file's), its event says the brain decided it, its draft's note too."""
    b = make(clock, tmp_path, prm_handcards="on")
    try:
        her(b, "老师，手卡能发我一份吗")
        job, packet = the_draft(b, bound(b, plan={"actions": [CARDS], "read": "她要直播手卡"}))
        assert job["meta"]["plan"]["later"] == ["handcards"] and job["meta"].get("handcards_ok") is True
        tick(b, pl.LATER_EVERY_SEC + 1)
        assert card_jobs(b) == []
        sent(b, packet)
        tick(b, pl.LATER_EVERY_SEC + 1)
        [cards] = card_jobs(b)
        assert cards["meta"][svc_mod.HANDCARDS] == {"by": "plan", "items": []}
        [ev] = b.prm.store.events(deal(b)["id"], kinds=(svc_mod.HANDCARDS,))
        assert ev["actor"] == "plan" and event_out(ev)["name"] == f"派做手卡的任务 #{cards['id']}（大脑定的，按案卷里她选的款）"
        assert svc_mod.gap_notes(cards["meta"]) == [svc_mod.PLAN_HANDCARDS_NOTE]
        assert svc_mod.gap_notes({svc_mod.HANDCARDS: {"by": "console", "items": []}}) == [svc_mod.HANDCARDS_NOTE]
        tick(b, pl.LATER_EVERY_SEC + 1)
        assert len(card_jobs(b)) == 1
    finally:
        stop(b)


def test_cards_the_draft_asked_for_are_never_asked_for_again(clock, tmp_path):
    """The draft carried a 手卡 request (here the Mac could not make them: its verdict is on the draft): it is the
    draft's, never a second 「做手卡」 (its own notice says why none came)."""
    b = make(clock, tmp_path, prm_handcards="on")
    try:
        her(b, "老师，手卡能发我一份吗")
        tick(b)
        plan_job = b.relay.next_job(0, ("prm",))
        b.finish(plan_job["id"], text=answer_text(actions=[CARDS], read="她要直播手卡"))
        job = b.relay.next_job(0, ("prm",))
        assert job["meta"]["plan"]["later"] == ["handcards"]
        b.finish(job["id"], draft(reply_draft="老师，手卡整理好啦～", message_kind="material", slots={}, stage_proposal="",
                                  handcards_made=handcards.made_block(False, problems=["这台电脑做不了手卡：测试"]),
                                  plan=WORKER_READS_LATER))
        packet = b.prm.store.packet_for_job(job["id"])
        assert isinstance(packet["meta"].get(svc_mod.HANDCARDS), dict)
        assert b.prm.decide(packet["id"], "drop")["ok"]
        tick(b, pl.LATER_EVERY_SEC + 1)
        tick(b, pl.LATER_EVERY_SEC + 1)
        assert card_jobs(b) == [] and not b.prm.plan._load().get("later")
        assert not [t for t in brain(b) if "手卡" in t]
    finally:
        stop(b)


def test_with_the_cards_off_nothing_is_owed(clock, tmp_path):
    b = make(clock, tmp_path)
    try:
        her(b, "老师，手卡能发我一份吗")
        [job] = bound(b, plan={"actions": [CARDS]})["drafts"]
        assert "later" not in job["meta"]["plan"] and "handcards_ok" not in job["meta"]
    finally:
        stop(b)


def test_one_owed_kind_a_deal_whatever_plans_answered(clock, tmp_path):
    """Two plans of her burst both name the link: one entry, one job."""
    b = make(clock, tmp_path, prm_sample_site_min=5)
    try:
        her(b, "老师，有选款的链接吗")
        tick(b)
        work(b, plan={"actions": [SITE]}, keep_plans=True)
        [first] = [j for j in jobs(b, op=pl.PLAN_OP)]
        her(b, "要选款的那个")
        b.finish(first["id"], text=json.dumps({"op": "plan", "v": 1, "plan": {**PLAN, "actions": [SITE]}},
                                              ensure_ascii=False))
        took = bound(b, plan={"actions": [SITE]})
        assert [r["done"].get("later") for r in rows(b)] == [["site_link"], ["site_link"]]
        state = b.prm.plan._load().get("later") or {}
        assert list(state) == [str(deal(b)["id"])] and state[str(deal(b)["id"])]["kinds"] == ["site_link"]
        for d in took["drafts"]:
            packet = b.prm.store.packet_for_job(d["id"])
            if packet and packet["status"] == "pending":
                sent(b, packet)
        tick(b, pl.LATER_EVERY_SEC + 1)
        tick(b, pl.LATER_EVERY_SEC + 1)
        assert len(link_jobs(b)) == 1
    finally:
        stop(b)


# ── review 2026-12-04: what is owed follows her burst's draft (M4), and the worker's word (L4) ────────────────────

def test_review_m4_a_declined_draft_drops_the_owed_link_with_one_line(clock, tmp_path):
    """The admin said 「不发」 to her burst's draft: the brain's 选款链接 is not started behind his back; one line says what
    was decided, why it was not done and how to do it by hand; nothing more after."""
    b = make(clock, tmp_path, prm_sample_site_min=5)
    try:
        her(b, "老师，有选款的链接吗")
        _, packet = the_draft(b, bound(b, plan={"actions": [SITE], "read": "她要选款链接"}))
        assert b.prm.decide(packet["id"], "drop")["ok"]
        tick(b, pl.LATER_EVERY_SEC + 1)
        tick(b, pl.LATER_EVERY_SEC + 1)
        assert link_jobs(b) == [] and not b.prm.plan._load().get("later")
        assert [t for t in brain(b) if "选款链接" in t] == [
            f"（大脑）小美：大脑定的选款链接没做：她这份草稿（#{packet['id']}）你点了不发；还要的话在控制台点「发选款链接」"]
        assert pl.ON_LATER_DECLINED.startswith(pl.TAG_WORD) and "！" not in pl.ON_LATER_DECLINED
    finally:
        stop(b)


def test_review_m4_a_newer_plan_that_does_not_name_the_link_removes_it(clock, tmp_path):
    """Her burst's plan owed the link; she wrote again (the draft out of date) and the newer plan of her new lines no
    longer sends it: the link is not started once her new draft is sent; the admin hears once that it was decided and
    is not done (review of the review 2026-12-04 L-i: never only a log line)."""
    b = make(clock, tmp_path, prm_sample_site_min=5)
    try:
        her(b, "老师，有选款的链接吗")
        _, first = the_draft(b, bound(b, plan={"actions": [SITE], "read": "她要选款链接"}))
        her(b, "算了不用链接了，我直接看看图")
        assert b.prm.store.packet(first["id"])["status"] == "superseded"
        _, second = the_draft(b, bound(b, plan={"actions": [], "read": "她不要链接了"}))
        assert not b.prm.plan._load().get("later")
        sent(b, second)
        tick(b, pl.LATER_EVERY_SEC + 1)
        tick(b, pl.LATER_EVERY_SEC + 1)
        assert link_jobs(b) == [] and [t for t in brain(b) if "选款链接" in t] == [DROPPED]
    finally:
        stop(b)


DROPPED = "（大脑）小美：大脑定的选款链接没做：她后来又说了话，新的决定里没有它；还要的话在控制台点「发选款链接」"


def test_review_li_a_newer_plan_drops_an_owed_kind_whether_or_not_the_round_followed_her_draft_first(clock, tmp_path):
    """Review 2026-12-04 L-i: her burst's plan owed the link (job 11); she wrote again, her draft was put out of date and
    the newer plan (its own job 12, the draft that replaced it) does not name the link.  Whether the round followed the
    out-of-date draft to job 12 before the newer plan settled or after, the link is dropped and said once."""
    for followed in (False, True):
        b = make(clock, tmp_path / str(followed), prm_sample_site_min=5)
        try:
            plan, d = b.prm.plan, deal(b)
            key = str(d["id"])
            plan._owe_later({"id": 1, "deal_id": d["id"], "party_id": d["party_id"]}, ["site_link"], [11],
                            b.clock.now)
            if followed:                                 # (``_later_due`` followed the supersede to job 12 first)
                plan._later_write(key, dict(plan._load()["later"][key]), jobs=[12])
                assert plan._load()["later"][key]["jobs"] == [12]
            plan._owe_later({"id": 2, "deal_id": d["id"], "party_id": d["party_id"]}, [], [12], b.clock.now)
            assert not plan._load().get("later"), followed
            assert [t for t in brain(b) if "选款链接" in t] == [DROPPED], followed
            # (the same burst's other plan, its jobs shared: added to, as before)
            plan._owe_later({"id": 3, "deal_id": d["id"], "party_id": d["party_id"]}, ["site_link"], [13],
                            b.clock.now)
            plan._owe_later({"id": 4, "deal_id": d["id"], "party_id": d["party_id"]}, ["handcards"], [13],
                            b.clock.now)
            assert plan._load()["later"][key]["kinds"] == ["handcards", "site_link"]
        finally:
            stop(b)


def test_review_m4_a_draft_out_of_date_carries_the_owed_cards_to_the_one_that_replaces_it(clock, tmp_path):
    """Her draft asked for the cards (they were on it), then she wrote again: that draft never went out.  Her new lines'
    plan did not answer in time (the old flows): the draft that replaced it carries what was owed; once it is sent, the
    bot's own 「做手卡」 runs, once.  (Before: the draft out of date counted as having carried the cards.)"""
    b = make(clock, tmp_path, prm_handcards="on")
    try:
        her(b, "老师，手卡能发我一份吗")
        tick(b)
        plan_job = b.relay.next_job(0, ("prm",))
        b.finish(plan_job["id"], text=answer_text(actions=[CARDS], read="她要直播手卡"))
        job = b.relay.next_job(0, ("prm",))
        b.finish(job["id"], draft(reply_draft="老师，手卡整理好啦～", message_kind="material", slots={}, stage_proposal="",
                                  handcards_made=handcards.made_block(False, problems=["这台电脑做不了手卡：测试"]),
                                  plan=WORKER_READS_LATER))
        first = b.prm.store.packet_for_job(job["id"])
        assert isinstance(first["meta"].get(svc_mod.HANDCARDS), dict) and first["status"] == "pending"
        her(b, "好的，我先看看是哪几款")
        assert b.prm.store.packet(first["id"])["status"] == "superseded"
        tick(b)
        work(b, keep_plans=True)                                         # (her new lines' plan: no answer)
        tick(b, pl.PLAN_WAIT_SEC + 1)
        tick(b, pl.LATER_EVERY_SEC + 1)
        assert card_jobs(b) == []                                        # (the replacing draft is not handled yet)
        took = work(b)
        [replacing] = took["drafts"]
        second = b.prm.store.packet_for_job(replacing["id"])
        assert second["status"] == "pending"
        tick(b, pl.LATER_EVERY_SEC + 1)
        assert card_jobs(b) == []
        sent(b, second)
        tick(b, pl.LATER_EVERY_SEC + 1)
        tick(b, pl.LATER_EVERY_SEC + 1)
        [cards] = card_jobs(b)
        assert cards["meta"][svc_mod.HANDCARDS]["by"] == "plan"
    finally:
        stop(b)


def test_review_m4_a_kind_a_plan_adds_meanwhile_is_kept_by_the_rounds_write(clock, tmp_path):
    """A plan of the same burst settles on the relay's thread while the sender thread starts the link: the 手卡 it adds
    is not overwritten by the round's write; the next round starts it."""
    b = make(clock, tmp_path, prm_sample_site_min=5, prm_handcards="on")
    try:
        her(b, "老师，有选款的链接吗")
        _, packet = the_draft(b, bound(b, plan={"actions": [SITE], "read": "她要选款链接"}))
        sent(b, packet)
        plan, key = b.prm.plan, str(deal(b)["id"])
        real = plan._start_later

        def start(kind, deal_id):
            with plan._lock:                         # (another thread's settle, between the snapshot and the write)
                plan._on("later")[key]["kinds"].append("handcards")
                plan._save()
            plan._start_later = real
            return real(kind, deal_id)
        plan._start_later = start
        tick(b, pl.LATER_EVERY_SEC + 1)
        assert len(link_jobs(b)) == 1
        assert plan._load()["later"][key]["kinds"] == ["handcards"]
    finally:
        stop(b)


def test_review_l4_an_older_worker_told_the_operator_so_the_bot_owes_nothing(clock, tmp_path):
    """A worker older than ``later`` (no plan block in its answer) told the operator to click 「发选款链接」: the bot
    starts no second link draft, and says nothing (the draft's own line says what to do)."""
    from src.prm import result
    b = make(clock, tmp_path, prm_sample_site_min=5)
    try:
        her(b, "老师，有选款的链接吗")
        tick(b)
        plan_job = b.relay.next_job(0, ("prm",))
        b.finish(plan_job["id"], text=answer_text(actions=[SITE], read="她要选款链接"))
        job = b.relay.next_job(0, ("prm",))
        assert job["meta"]["plan"]["later"] == ["site_link"]
        b.finish(job["id"], draft(reply_draft="好的老师～", message_kind="greeting", slots={}, stage_proposal="",
                                  needs_attention=True, reason="大脑要发选款链接：请在控制台点「发选款链接」"))
        packet = b.prm.store.packet_for_job(job["id"])
        sent(b, packet)
        tick(b, pl.LATER_EVERY_SEC + 1)
        tick(b, pl.LATER_EVERY_SEC + 1)
        assert link_jobs(b) == [] and not b.prm.plan._load().get("later")
        assert not [t for t in brain(b) if "选款链接" in t]
        assert b.prm.store.packet(packet["id"])["meta"]["plan_later"] == 0 and pl.LATER_MARK == "plan_later"
    finally:
        stop(b)
    base = draft(reply_draft="好的", message_kind="greeting", slots={}, stage_proposal="")
    assert result.parse_draft(json.dumps({**base, "plan": WORKER_READS_LATER})).plan_later is True
    for odd in ({"v": 2, "later": True}, {"v": 2, "later": 2}, {"v": 2, "later": "1"}, {"v": 2}, [1], "later", None):
        assert result.parse_draft(json.dumps({**base, "plan": odd})).plan_later is False, odd
    assert result.parse_draft(json.dumps(base)).plan_later is False


def test_review_l4_the_marker_is_only_on_a_draft_whose_job_carried_later(clock, tmp_path):
    """The packet's LATER_MARK only when its job told the worker about ``later``: every other draft's meta as before."""
    b = make(clock, tmp_path, prm_sample_site_min=5)
    try:
        her(b, "老师好")
        _, packet = the_draft(b, bound(b, plan={"actions": [], "read": "打招呼"}))
        assert pl.LATER_MARK not in packet["meta"]
    finally:
        stop(b)
