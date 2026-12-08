"""A burst that is only pictures waits for her words (2026-12-08, no switch: a wrong reading fixed; src/prm/plan.py
``_settled`` / PICTURE_WAIT_SEC / PICTURE_KEY, ``_hold``'s ``picture``, PrmService._take's ``picture``).

The real case: her side's photo came at 15:43, the address and the waybill at 15:44; the brain was asked when only the
photo had settled and decided a sample order on it.  Now a burst whose lines are all pictures (no word of hers) is asked
about PICTURE_WAIT_SEC after its newest line; a line of words ends that wait (the usual settle from it).  Her draft job
is held as long (nothing of hers is written before), no 「稍等」, no 认事 meanwhile.  PRM_PLAN off: nothing changes.
Every name and line here is made up.
"""

import json

from test_prm import ADMIN, CREATOR, a_picture  # noqa: F401
from test_prm_plan_on import (SAMPLE, clock, draft_job, jobs, make, rows, stop, tick, work)  # noqa: F401

from src.prm import plan as pl
from src.prm import tasks as ts
from src.prm.service import SETTLE_SEC


def picture(b, tmp_path, chat=CREATOR):
    with a_picture(tmp_path):
        b.prm.handle(b.msg("[图片]", chat=chat, msg_type=3))


def plan_asked(b):
    return jobs(b, pl.PLAN_OP)


def test_the_names_are_pinned():
    assert (pl.PICTURE_WAIT_SEC, pl.PICTURE_KEY) == (75, "pic")
    assert pl.PICTURE_WAIT_SEC > pl.SETTLE_SEC


def test_a_picture_alone_waits_for_her_words_and_its_draft_job_with_it(clock, tmp_path):
    b = make(clock, tmp_path, prm_tasks="on", prm_draft_context="on")
    try:
        start = b.clock.now
        picture(b, tmp_path)
        held = draft_job(b)
        assert held["held_until"] >= start + pl.PICTURE_WAIT_SEC + pl.PLAN_WAIT_SEC
        [line] = json.loads(b.prm.store.meta_value(pl.STATE))["parties"]["1"]["lines"]
        assert line[pl.PICTURE_KEY] is True and line["text"].startswith("[图片]")
        tick(b)                                                                     # (the usual settle: not yet)
        assert plan_asked(b) == [] and work(b) == {"plans": [], "spots": [], "drafts": [], "other": []}
        b.clock.now = start + pl.PICTURE_WAIT_SEC - SETTLE_SEC - 3
        tick(b)
        assert plan_asked(b) == [] and b.relay.next_job(0, ("prm",)) is None       # (her draft not written either)
        assert jobs(b, ts.SPOT_OP) == []                                            # (no 认事 meanwhile)
        b.clock.now = start + pl.PICTURE_WAIT_SEC - 1
        tick(b, 2)
        took = work(b, plan={"actions": [SAMPLE]})
        [plan_job] = took["plans"]
        assert [x["text"][:4] for x in plan_job["meta"]["plan"]["lines"]] == ["[图片]"]
        [draft] = took["drafts"]
        assert draft["id"] == held["id"] and draft["meta"]["plan"]["actions"] == [SAMPLE]
    finally:
        stop(b)


def test_a_line_of_words_ends_the_wait(clock, tmp_path):
    b = make(clock, tmp_path)
    try:
        start = b.clock.now
        picture(b, tmp_path)
        b.clock.now += 30
        b.prm.handle(b.msg("老师这个寄回给你们"))
        tick(b)                                                                     # (the words' settle, not 75 s)
        assert b.clock.now - start < pl.PICTURE_WAIT_SEC
        took = work(b)
        [plan_job] = took["plans"]
        assert [x["text"] for x in plan_job["meta"]["plan"]["lines"]][1] == "老师这个寄回给你们"
        assert len(plan_job["meta"]["plan"]["lines"]) == 2 and len(took["drafts"]) == 1
        [row] = rows(b)
        assert row["state"] == "planned"
    finally:
        stop(b)


def test_words_first_then_a_picture_settle_as_ever(clock, tmp_path):
    b = make(clock, tmp_path)
    try:
        b.prm.handle(b.msg("老师看下这款"))
        b.clock.now += 2
        picture(b, tmp_path)
        tick(b)
        assert len(work(b)["plans"]) == 1
    finally:
        stop(b)


def test_no_holding_reply_while_a_picture_waits(clock, tmp_path):
    b = make(clock, tmp_path, prm_holding_min=1)
    try:
        start = b.clock.now
        picture(b, tmp_path)
        for _ in range(4):
            tick(b, 20)
            b.prm.send_holding_replies()
        assert b.clock.now - start < pl.PICTURE_WAIT_SEC + SETTLE_SEC
        assert [c for c, _ in b.texts if c != ADMIN] == []                         # (nothing said to her)
    finally:
        stop(b)


def test_the_trial_waits_too_and_the_switch_off_changes_nothing(clock, tmp_path):
    from test_prm import Clock
    b = make(Clock(clock.now), tmp_path / "shadow", mode="shadow")
    try:
        start = b.clock.now
        picture(b, tmp_path)
        tick(b)
        assert plan_asked(b) == []
        b.clock.now = start + pl.PICTURE_WAIT_SEC + 1
        tick(b, 1)
        assert len(plan_asked(b)) == 1
    finally:
        stop(b)
    off = make(Clock(clock.now), tmp_path / "off", mode="off")
    try:
        picture(off, tmp_path)
        held = draft_job(off)
        assert not held["held_until"] and off.prm.store.meta_value(pl.STATE) in (None, "")
        tick(off)
        assert len(work(off)["drafts"]) == 1 and plan_asked(off) == []
    finally:
        stop(off)


def test_a_burst_that_falls_back_never_waits_for_her_words(clock, tmp_path):
    """Fix round 2026-12-08: the 75 s are only for a burst that will be asked: no worker announces the op (or the
    requests are paused): her picture's draft goes on at the usual settle, as with the switch off."""
    b = make(clock, tmp_path)
    b.no_worker = True                                                             # (test_prm_plan_on: ops none)
    try:
        picture(b, tmp_path)
        tick(b)
        took = work(b)
        assert len(took["drafts"]) == 1 and plan_asked(b) == []
        [row] = rows(b)
        assert row["done"]["fallback"] == "no_worker"
    finally:
        stop(b)
    from test_prm import Clock
    p = make(Clock(clock.now), tmp_path / "paused")
    try:
        with p.prm.plan._lock:
            p.prm.plan._load()["pause"] = p.clock.now + 3600
            p.prm.plan._save()
        picture(p, tmp_path)
        tick(p)
        assert len(work(p)["drafts"]) == 1 and plan_asked(p) == []
    finally:
        stop(p)
