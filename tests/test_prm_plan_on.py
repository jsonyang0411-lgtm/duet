"""大脑正式版 (PRM_PLAN=on, 2026-12-02; src/prm/plan.py and its hooks in the PRM service, 「做事」, 「建链接」, the account
finder and the relay's held jobs).

The owner (2026-12-02): 「大脑能不能不试运行，直接让它运作起来？」.  With ``on`` a burst of her lines is planned FIRST and
the plan binds what follows: her draft job waits for it in the relay (``RelayStore.hold``) and carries it (``meta.plan``,
v 2); the bot starts what lives outside the draft through the existing pipelines (「做事」's sample task, 「建链接」, the
account finder, a line to the admin); no answer in time: exactly the old flows.  Here the relay and the PRM service are
real (test_prm's Bot: a fake WeChat records every message the bot sends), the clock is fake; the worker's answers are
written by hand in the contract's shape (scratchpad briefs/plan-on-contract.md, plan-contract.md).  Every name, account,
code, number and line here is made up.

What these cannot prove: the worker's own prompt block for ``meta.plan`` (tools/claude_relay's tests), the real
DeepSeek, the real WeChat (the same ``_take`` every draft goes through).
"""

import json
import sqlite3
import time
import types

import pytest

from test_prm import ADMIN, CREATOR, Bot, Clock, a_picture, draft
from test_prm_plan import ADDRESS_LINE, _snapshot

from src.prm import link_cmd as lc
from src.prm import plan as pl
from src.prm import tasks as ts
from src.prm.service import SETTLE_SEC, SHOWN_HOLDS, PrmService
from src.prm.store import PENDING, PrmStore
from src.relay.service import job_meta
from src.relay.store import RelayStore

CODE = "A7260727099"                                    # a made-up style code
UID = "5100000000000077"                                # her made-up 抖音 UID
PLAN = {"read": "她要寄样", "reply": "好的老师，这就给您安排", "actions": [], "ask_admin": "", "sure": "high"}
SAMPLE = {"tool": "sample_order", "args": {"what": "她截图里的那几款", "courier": ""}, "why": "她那边要寄样"}
LINK = {"tool": "exclusive_link", "args": {"what": f"贝雷帽 {CODE}", "prefix": "【小美专属】"}, "why": "她要专属链接"}
FIND = {"tool": "find_account", "args": {"platform": "xhs"}, "why": "建单要她的号"}
SPOT_SAMPLE = {"kind": "sample_order", "who": "她", "asked": "要寄样", "quote": "能寄吗"}


@pytest.fixture
def clock():
    return Clock(time.mktime((2026, 12, 2, 14, 0, 0, 0, 0, -1)))


def make(clock, tmp_path, mode="on", **prm):
    prm.setdefault("prm_holding_min", 0)               # (no 「稍等」 of the existing flows)
    b = Bot(clock, tmp_path, prm_plan=mode, **prm)
    b.prm.register(CREATOR, "小美", "测试达人")
    return b


def stop(b):
    b.prm.stop()
    b.relay.stop()


def her(b, text, chat=CREATOR, **kw):
    b.prm.handle(b.msg(text, chat=chat, **kw))


def announce(b):
    """The worker's poll as GET /relay/next notes it: prm jobs, and the op (X-Relay-Ops: plan)."""
    b.relay.note_worker(None, kinds=("prm",), ops=() if getattr(b, "no_worker", False) else ("plan",))


def tick(b, secs=SETTLE_SEC + 2):
    b.clock.now += secs
    announce(b)
    b.prm.plan._last = 0.0
    b.prm.tasks._last = 0.0
    b.prm.tick()


def admin(b):
    for _ in range(4):
        b.prm.boss_groups._told_at = 0.0
        b.prm.boss_groups.sweep()
    return [t for c, t in b.texts if c == ADMIN]


def brain_lines(b):
    return [t for t in admin(b) if t.startswith(pl.TAG_WORD)]


def answer_text(**changes):
    return json.dumps({"op": "plan", "v": 1, "plan": {**PLAN, **changes}}, ensure_ascii=False)


def work(b, plan=None, spot=(), keep_plans=False, reply="好的老师～我确认一下", kind="greeting", task=None):
    """The worker takes every ready prm job: a plan job answered with PLAN and ``plan``'s changes (``keep_plans``: left
    running), a 认事 with ``spot``'s kinds, a draft as a plain reply (``task``: its PRM_TASK_NOTE vote); a preparation or
    another op is left running.  What it took, by kind."""
    took = {"plans": [], "spots": [], "drafts": [], "other": []}
    while True:
        job = b.relay.next_job(0, ("prm",))
        if job is None:
            return took
        op = job["meta"].get("op")
        if op == pl.PLAN_OP:
            took["plans"].append(job)
            if not keep_plans:
                b.finish(job["id"], text=answer_text(**(plan or {})))
        elif op == ts.SPOT_OP:
            took["spots"].append(job)
            b.finish(job["id"], text=json.dumps({"version": 1, "op": ts.SPOT_OP, "ok": True, "why": "",
                                                 "tasks": list(spot)}, ensure_ascii=False))
        elif op or job["meta"].get("system_note"):
            took["other"].append(job)
        else:
            took["drafts"].append(job)
            body = draft(reply_draft=reply, message_kind=kind, slots={}, stage_proposal="")
            if task is not None:
                body["task"] = task
            if isinstance(job["meta"].get("plan"), dict):
                body["plan"] = {"v": 2, "later": 1}    # (the worker's word that it reads ``later``: review 12-04 L4)
            b.finish(job["id"], body)


def jobs(b, op=None):
    out = [{**j, "meta": job_meta(j)} for j in b.relay.store.list_jobs(limit=500)]
    return [j for j in out if (j["meta"].get("op") == op if op else not j["meta"].get("op"))]


def draft_job(b, chat=CREATOR):
    return b.relay.store.latest_open(chat, drafts_only=True, system=False)


def rows(b):
    return b.prm.store.plan_rows()


def deal(b, wxid=CREATOR):
    return b.prm.store.deal_of(b.prm.store.party_by_wxid(wxid, include_inactive=True)["id"])


def restarted(b, **changes):
    """The bot stops and starts again on the same databases (``changes``: settings changed meanwhile)."""
    store, config = b.prm.store, types.SimpleNamespace(**{**vars(b.prm._config), **changes})
    b.prm.stop()
    b.prm = PrmService(config, b.relay, store=store, clock=b.clock, send=b._send, send_file=b._send_file)
    return b.prm


def snapshot(b):
    """test_prm_plan's ``_snapshot`` (every job but the plan's, every row but the plans', every line sent), the job ids
    「做事」 keeps in its state numbered as that snapshot numbers the jobs (the plan's job took an id of its own)."""
    snap = _snapshot(b)
    mine = [j["id"] for j in sorted(b.relay.store.list_jobs(limit=500), key=lambda j: j["id"])
            if job_meta(j).get("op") != pl.PLAN_OP]
    for row in snap.get("prm_meta") or []:
        if row["key"] == ts.STATE and row["value"]:
            value = json.loads(row["value"])
            for key in ("spot", "prep"):
                if isinstance(value.get(key), dict) and value[key].get("id") in mine:
                    value[key]["id"] = mine.index(value[key]["id"])
            row["value"] = json.dumps(value, sort_keys=True)
    return snap


def bound(b, plan=None, **kw):
    """Her burst asked about (a tick past its settling) and the worker's round: the plan answered, the draft written."""
    tick(b)
    return work(b, plan=plan, **kw)


# ── the names, the switch, the relay's hold ──────────────────────────────────────────────────────────────────

def test_the_names_of_the_contract_v2_are_pinned():
    assert pl.MODES == ("off", "shadow", "on") and pl.PLAN_WAIT_SEC == 40 and pl.DRAFT_V == 2
    assert ts.OPENED_BY["plan"] == "plan"
    assert pl.TAG_WORD == "（大脑）"
    for text in (pl.ON_HEAD, pl.DOWN_TEXT, pl.UP_TEXT):
        assert text.startswith(pl.TAG_WORD)
    for text in (pl.ON_HEAD, pl.ON_LOW, pl.ON_LOW_WOULD, pl.ON_LINK, pl.ON_SAMPLE_OFF, pl.ON_TASK, pl.ON_ASK,
                 pl.ON_DRAFT, pl.DOWN_TEXT, pl.UP_TEXT, pl.LOW_HELD):
        assert "！" not in text and "!" not in text
    assert pl.DOWN_TEXT == "（大脑）大脑这会儿答不上来，先按老办法"
    assert pl.UP_TEXT == "（大脑）大脑又答得上来了，照它办"
    assert pl.LOW_HELD == "大脑没把握：这份草稿等你看过再发" and pl.LOW_HELD in SHOWN_HOLDS
    assert pl.draft_meta(7, {**PLAN, "actions": [SAMPLE]}) == {
        "v": 2, "plan_id": 7, "read": "她要寄样", "actions": [SAMPLE], "ask_admin": "", "sure": "high",
        "reply": "好的老师，这就给您安排"}


def test_a_held_job_waits_whatever_its_ready_at_says_until_it_is_released(clock):
    store = RelayStore(":memory:")
    job = store.add("c1", "c1", "她的话", kind="prm", meta={"party_id": 1}, ready_at=clock.now)
    assert store.hold(job, clock.now + 100) and store.held() == [job]
    assert store.claim_next(clock.now + 1, ("prm",)) is None
    assert store.append_pending("c1", "prm", "又一句", ready_at=clock.now + 8) == job   # (her later line re-times
    assert store.claim_next(clock.now + 9, ("prm",)) is None                         # ready_at, never the hold)
    assert store.hold(job, clock.now + 50) and store.get(job)["held_until"] == clock.now + 100   # (only ever later)
    assert store.release(job, lambda m: {**m, "plan": {"v": 2}}) is True and store.held() == []
    claimed = store.claim_next(clock.now + 9, ("prm",))
    assert claimed["id"] == job and json.loads(claimed["meta"]) == {"party_id": 1, "plan": {"v": 2}}
    assert store.release(job) is False and store.hold(job, clock.now + 100) is False   # (taken: nothing to hold)
    other = store.add("c2", "c2", "x", kind="prm", meta={}, ready_at=clock.now)
    store.hold(other, clock.now + 10)
    assert store.claim_next(clock.now + 11, ("prm",))["id"] == other                 # (the last resort passed)


def test_an_old_database_gets_the_done_column_of_plans(tmp_path):
    path = tmp_path / "prm.db"
    conn = sqlite3.connect(path)
    conn.execute("CREATE TABLE plans (id INTEGER PRIMARY KEY AUTOINCREMENT, party_id INTEGER NOT NULL, deal_id INTEGER"
                 " NOT NULL, chat_id TEXT NOT NULL, mode TEXT NOT NULL, state TEXT NOT NULL DEFAULT 'asked', created_at"
                 " REAL NOT NULL, planned_at REAL, job_id TEXT NOT NULL DEFAULT '', lines TEXT NOT NULL DEFAULT '[]', plan"
                 " TEXT NOT NULL DEFAULT '{}', problem TEXT NOT NULL DEFAULT '', old TEXT NOT NULL DEFAULT '{}', verdict"
                 " TEXT NOT NULL DEFAULT '', told_at REAL)")
    conn.execute("INSERT INTO plans (party_id, deal_id, chat_id, mode, created_at) VALUES (1, 1, 'c', 'shadow', 1)")
    conn.commit()
    conn.close()
    store = PrmStore(path)
    [row] = store.plan_rows()
    assert row["done"] == {} and row["mode"] == "shadow"
    store.update_plan(row["id"], done={"task": 3})
    assert store.plan_row(row["id"])["done"] == {"task": 3}
    store.close()


# ── the order: her draft job waits for the plan, then carries it ─────────────────────────────────────────────

def test_her_draft_job_is_not_taken_before_the_plan_answers_and_carries_it_after(clock, tmp_path):
    b = make(clock, tmp_path)
    try:
        her(b, "老师能寄这顶吗")
        held = draft_job(b)
        tick(b)
        plan_job = b.relay.next_job(0, ("prm",))
        assert plan_job["meta"]["op"] == "plan" and plan_job["id"] > held["id"]      # (the older draft job waits)
        assert b.relay.next_job(0, ("prm",)) is None
        b.clock.now += pl.PLAN_WAIT_SEC - 5
        b.prm.plan._last = 0.0
        b.prm.tick()
        assert b.relay.next_job(0, ("prm",)) is None                                  # (still waiting for it)
        b.finish(plan_job["id"], text=answer_text(actions=[SAMPLE], read="她问能不能寄这顶"))
        [row] = rows(b)
        job = b.relay.next_job(0, ("prm",))
        assert job["id"] == held["id"] and job["text"] == held["text"]
        assert job["meta"]["plan"] == {"v": 2, "plan_id": row["id"], "read": "她问能不能寄这顶", "actions": [SAMPLE],
                                       "ask_admin": "", "sure": "high", "reply": "好的老师，这就给您安排"}
        assert row["mode"] == "on" and row["state"] == "planned" and row["verdict"] == "" and row["old"] == {}
        assert row["done"] == {"task": None, "link": None, "find": False, "asked": False, "draft": None,
                               "fallback": ""}
        b.finish(job["id"], draft(reply_draft="好的老师～", message_kind="greeting", slots={}, stage_proposal=""))
        tick(b, 1)
        packet = b.prm.store.packet_for_job(job["id"])
        assert b.prm.store.plan_row(row["id"])["done"]["draft"] == packet["id"]
        tick(b, pl.COMPARE_SEC + 1)                                                    # (never compared, never a
        assert b.prm.store.plan_row(row["id"])["verdict"] == ""                       # trial line)
        assert not [t for t in admin(b) if t.startswith("（试运行）")]
        assert brain_lines(b) == ["\n".join(["（大脑）小美：她问能不能寄这顶",                 # (PRM_TASKS off here)
                                             "· 她要寄样：她截图里的那几款（「做事」关着，寄样单要人建）",
                                             f"· 草稿 #{packet['id']} 在等你看"])]
        assert [c for c, _ in b.texts if c != ADMIN] == []
    finally:
        stop(b)


def test_lines_while_the_plan_is_in_flight_join_the_held_job_and_the_next_plan(clock, tmp_path):
    b = make(clock, tmp_path)
    try:
        her(b, "老师能寄这顶吗")
        tick(b)
        [first] = work(b, keep_plans=True)["plans"]
        her(b, "还有黑色的那款")                                                      # (joins the held job)
        tick(b, 3)
        b.finish(first["id"], text=answer_text(actions=[SAMPLE]))
        assert b.relay.next_job(0, ("prm",)) is None                                  # (her later line: still held)
        tick(b)
        took = work(b, plan={"actions": [LINK], "read": "她又要黑色那款的专属链接"}, keep_plans=False)
        [second] = took["plans"]
        assert [x["text"] for x in second["meta"]["plan"]["lines"]] == ["还有黑色的那款"]
        [job] = took["drafts"]
        assert "老师能寄这顶吗" in job["text"] and "还有黑色的那款" in job["text"]
        plan = job["meta"]["plan"]
        assert plan["plan_id"] == second["meta"]["plan"]["plan_id"] and plan["read"] == "她又要黑色那款的专属链接"
        assert [a["tool"] for a in plan["actions"]] == ["exclusive_link", "sample_order"]   # (both plans' tools)
    finally:
        stop(b)


def test_no_answer_in_plan_wait_sec_the_burst_goes_exactly_as_with_the_switch_off(clock, tmp_path):
    """The worker took the plan's job and never answered: 40 seconds on her draft job is released without a plan of its
    own and 认事 judges her lines: every other job, draft, notice and stored row is the switch-off run's."""
    def run(mode):
        c = Clock(clock.now)
        b = Bot(c, tmp_path / mode, prm_plan=mode, prm_tasks="on", prm_draft_context="on", prm_holding_min=0)
        b.prm.register(CREATOR, "小美", "测试达人")
        her(b, "老师能寄这顶吗")
        c.now += 3
        her(b, ADDRESS_LINE)
        if mode == "on":
            tick(b)
            [plan_job] = work(b, keep_plans=True)["plans"]
            assert b.relay.next_job(0, ("prm",)) is None and jobs(b, ts.SPOT_OP) == []   # (held; no 认事 yet)
            tick(b, pl.PLAN_WAIT_SEC + 1)
        else:
            c.now += SETTLE_SEC + 2 + pl.PLAN_WAIT_SEC + 1
        tick(b, 0)
        work(b, spot=[SPOT_SAMPLE])
        for _ in range(2):
            tick(b, 30)
            work(b)
        snap = snapshot(b)
        seen = {"rows": [(r["state"], r["problem"], r["done"]) for r in rows(b)],
                "brain": [t for c_, t in b.texts if t.startswith(pl.TAG_WORD)]}
        if mode == "on":
            seen["plan_job"] = b.relay.store.get(plan_job["id"])["cancel_requested"]
        stop(b)
        return snap, seen

    off, _ = run("off")
    on, seen = run("on")
    assert seen["rows"] == [("failed", pl.TIMEOUT_PROBLEM.format(sec=40),
                             {"task": None, "link": None, "find": False, "asked": False, "draft": 1,
                              "fallback": "timeout"})]
    assert seen["brain"] == [] and seen["plan_job"] == 1                     # (one fallback: nothing told yet)
    assert off["tasks"] and off["action_packets"]                             # (认事 opened her task, a draft came)
    assert [t for t in off["tasks"]][0]["opened_by"] == "her"
    for key in off:
        assert on[key] == off[key], key
    assert set(on) == set(off)


def test_while_the_worker_is_busy_with_another_draft_the_wait_counts_from_when_it_takes_the_plan(clock, tmp_path):
    """The worker writes another creator's draft (minutes): the plan's job waits in the queue, and so would her draft;
    the 40 seconds count from when a worker takes the plan's job, never past the queue's own limit."""
    b = make(clock, tmp_path)
    try:
        b.prm.register("wxid_creator05", "小红", "测试达人二")
        her(b, "老师在吗", chat="wxid_creator05")
        tick(b)
        [plan_other] = work(b, plan={"actions": []}, keep_plans=True)["plans"]
        b.finish(plan_other["id"], text=answer_text())
        busy = b.relay.next_job(0, ("prm",))                                       # (her draft: being written)
        assert busy["meta"]["party_id"] != b.prm.store.party_by_wxid(CREATOR)["id"]
        her(b, "老师能寄这顶吗")
        tick(b)
        tick(b, pl.PLAN_WAIT_SEC + 10)                                               # (nobody free to take it)
        [row] = [r for r in rows(b) if r["party_id"] == b.prm.store.party_by_wxid(CREATOR)["id"]]
        assert row["state"] == "asked" and b.relay.store.held()
        b.finish(busy["id"], draft(reply_draft="在的老师", message_kind="greeting", slots={}, stage_proposal=""))
        [plan_job] = work(b, keep_plans=True)["plans"]                              # (taken now)
        tick(b, pl.PLAN_WAIT_SEC - 5)
        assert b.prm.store.plan_row(row["id"])["state"] == "asked"
        tick(b, 6)
        row = b.prm.store.plan_row(row["id"])
        assert row["state"] == "failed" and row["done"]["fallback"] == "timeout" and b.relay.store.held() == []
        assert b.relay.store.get(plan_job["id"])["cancel_requested"] == 1
    finally:
        stop(b)


# ── what the bot starts ──────────────────────────────────────────────────────────────────────────────────────

def test_the_real_case_of_the_day_a_group_taken_over_with_her_sides_waiting_lines(clock, tmp_path):
    """2026-12-02: an agency's operator posted product screenshots, the receiver and 「老师这里辛苦安排寄样」 in a new group;
    the old flows answered with an opening line offering the 货盘.  On: the group is taken over (接群), her side's lines
    that waited are planned like a live burst (``meta.link_first``) → ``sample_order`` → 「做事」 opens her task by the
    plan, 认事 is never asked, the draft job waits for the plan and carries it, nothing about the 货盘."""
    from test_group_link import BD, GROUP, linked, setup as link_setup
    b = link_setup(clock, tmp_path, prm_plan="on", prm_tasks="on", prm_draft_context="on", prm_group_her_side="on",
                   prm_holding_min=0)
    try:
        t = b.clock.now                                # (said half an hour before the group was taken over: read late)
        b.backend.say(GROUP, BD, "[图片]", t - 1830, msg_type=3)
        b.backend.say(GROUP, BD, "[图片]", t - 1825, msg_type=3)
        b.backend.say(GROUP, BD, ADDRESS_LINE, t - 1820)
        b.backend.say(GROUP, BD, "老师这里辛苦安排寄样", t - 1810)
        with a_picture(tmp_path):
            linked(b, member=1)
        held = draft_job(b, GROUP)
        meta = json.loads(held["meta"])
        assert meta["link_first"] is True and meta["late"] and held["held_until"]
        assert len(b.relay.store.files(held["id"])) == 2                             # (her side's two screenshots)
        tick(b)
        took = work(b, plan={"read": "她那边要给她寄截图里的几款，收件人给了", "reply": "好的老师，这就安排寄样",
                             "actions": [SAMPLE]}, reply="好的老师，这就安排寄样")
        [plan_job] = took["plans"]
        request = plan_job["meta"]["plan"]
        assert request["where"] == "group" and [x["who"] for x in request["lines"]] == ["她那边"] * 4
        assert request["state"]["group"]["kind"] == "manual"
        # (2026-12-08: the street goes to the worker only under the line's ADDR_KEY, to be compared with our own return
        # address; her words, the state and the row never have it)
        pieces = [x.pop(pl.ADDR_KEY) for x in request["lines"] if pl.ADDR_KEY in x]
        assert pieces == [["广东省 佛山市 南海区 某某路100号1栋101"]]
        said = json.dumps(request, ensure_ascii=False)
        assert "13812345678" not in said and "某某路" not in said and "王小美" not in said
        assert "某某路" not in json.dumps(b.prm.store.plan_row(request["plan_id"]), ensure_ascii=False)
        [job] = took["drafts"]
        assert job["id"] == held["id"] and job["meta"]["link_first"] is True
        assert job["meta"]["plan"]["actions"] == [SAMPLE] and job["meta"]["plan"]["sure"] == "high"
        [task] = b.prm.store.tasks()
        assert task["opened_by"] == "plan" and task["state"] in ts.LIVE
        [opened] = b.prm.store.events(task["deal_id"], kinds=("task_open",))
        assert opened["detail"]["by"] == "plan"
        assert jobs(b, ts.SPOT_OP) == [] and took["spots"] == []                     # (认事 never asked)
        assert not any("huopan" in j["meta"] for j in jobs(b))                       # (nothing of the 货盘)
        packet = b.prm.store.packet_for_job(job["id"])
        assert packet["status"] == PENDING and not packet["attachments"]
        tick(b, 1)
        [row] = rows(b)
        assert row["done"] == {"task": task["id"], "link": None, "find": False, "asked": False,
                               "draft": packet["id"], "fallback": ""}
        assert brain_lines(b) == [] and [c for c, _ in b.texts if c not in (ADMIN,)] == []
    finally:
        stop(b)


def test_ship_faster_with_order_numbers_plans_no_tool_and_opens_no_task(clock, tmp_path):
    """The real case of 2026-11-28: her side asked to hurry orders already placed (their numbers); 认事 alone is asked
    (and would have read a sample request).  On, the plan says no tool: no task, no 认事 at all."""
    line = "老师，订单 6900000000000001234 和 6900000000000005678 能帮忙加急发货吗"
    off = make(Clock(clock.now), tmp_path / "off", mode="off", prm_tasks="on", prm_draft_context="on")
    try:
        her(off, line)
        tick(off)
        assert len(jobs(off, ts.SPOT_OP)) == 1                                       # (认事 asked)
    finally:
        stop(off)
    b = make(clock, tmp_path / "on", prm_tasks="on", prm_draft_context="on")
    try:
        her(b, line)
        took = bound(b, plan={"read": "她催已经下的单加急发货", "reply": "好的老师，我催一下仓库", "actions": []})
        assert took["drafts"][0]["meta"]["plan"]["actions"] == []
        for _ in range(3):
            tick(b, 30)
            work(b)
        assert jobs(b, ts.SPOT_OP) == [] and b.prm.store.tasks() == []
        assert rows(b)[0]["done"]["task"] is None and brain_lines(b) == []
    finally:
        stop(b)


def test_a_draft_vote_for_a_task_is_not_asked_when_her_burst_was_planned(clock, tmp_path):
    """PRM_TASKS on: the drafting answer's ``task`` is a second vote of the old flows; a draft its burst's plan bound
    opens nothing by it (an old worker that ignores ``meta.plan`` may still vote)."""
    b = make(clock, tmp_path, prm_tasks="on", prm_draft_context="on")
    try:
        her(b, "老师能寄这顶吗")
        took = bound(b, plan={"actions": []}, task={"kind": "sample_order", "saw": "能寄这顶吗"})
        assert took["drafts"] and b.prm.store.packet_for_job(took["drafts"][0]["id"]) is not None   # (as today)
        tick(b, 30)
        work(b)
        assert b.prm.store.tasks() == [] and jobs(b, ts.SPOT_OP) == []
    finally:
        stop(b)


def test_a_link_request_starts_jian_lian_jie_and_its_refusal_reaches_the_admin(clock, tmp_path):
    b = make(clock, tmp_path)
    try:
        her(b, "老师，贝雷帽能给我建个专属链接吗")
        tick(b)
        work(b, plan={"read": "她要贝雷帽的专属链接", "actions": [LINK], "reply": "好的老师，这就给您建"})
        tick(b, 1)
        [row] = rows(b)
        refusal = lc.NO_UID_TEXT.format(known="")
        assert row["done"]["link"] == pl.cut(refusal, 80)
        packet = b.prm.store.packet_for_job(jobs(b)[0]["id"])
        assert brain_lines(b) == ["\n".join([
            "（大脑）小美：她要贝雷帽的专属链接",
            f"· 专属链接（贝雷帽 {CODE}）：{refusal}",
            f"· 草稿 #{packet['id']} 在等你看"])]
        assert b.prm.link_cmd._load(deal(b)["id"]) is None                          # (nothing started)
        assert [c for c, _ in b.texts if c != ADMIN] == []
    finally:
        stop(b)


def test_a_link_request_with_her_uid_known_starts_the_run_and_its_step_waits_for_a_person(clock, tmp_path):
    b = make(clock, tmp_path)
    try:
        party = b.prm.store.party_by_wxid(CREATOR)
        b.prm.store.add_creator_link(party["id"], "test_daren_77", platform="dy", uid=UID, source="register")
        her(b, "老师，贝雷帽能给我建个专属链接吗")
        tick(b)
        took = work(b, plan={"read": "她要贝雷帽的专属链接", "actions": [LINK]})
        [step] = [j for j in jobs(b) if j["meta"].get("system_note")]
        assert lc.MARK.search(step["meta"]["system_note"]) and step["status"] in ("pending", "running")
        # (the worker side, 2026-12-02: a step job never carries the plan: the worker would take its own action out)
        assert "plan" not in step["meta"] and "plan" not in took["other"][0]["meta"]
        assert took["drafts"][0]["meta"]["plan"]["actions"] == [LINK]                # (her burst's draft job does)
        [started] = b.prm.store.events(deal(b)["id"], kinds=(lc.EVENT,))
        assert started["actor"] == "plan" and started["detail"]["count"] == 1
        run = b.prm.link_cmd._load(deal(b)["id"])
        assert run["prefix"] == "【小美专属】" and [e["ref"] for e in run["refs"]] == [CODE]
        tick(b, 1)
        [row] = rows(b)
        assert row["done"]["link"] == "started"
        [line] = brain_lines(b)
        assert line.splitlines()[1] == (f"· 专属链接（贝雷帽 {CODE}）：准备开专属佣金、建专属链接（抖音 UID …0077）："
                                        f"按「大脑从她的话里读到的编码」：{CODE}，前缀【小美专属】（大脑从她的话里读到的），"
                                        f"一次一款（先开专属佣金、再建链接）；{lc.FOLLOW_CONSOLE}")
        assert UID not in line and "你给的编码" not in line and "你写的" not in line
        assert step["meta"]["system_note"].startswith(
            "机器人的「大脑」读了她这一轮的话，她在要专属链接：要给这位达人开专属佣金、建专属链接（抖音）")
        assert took["other"] and all(j["meta"].get("op") != "platform_execute" for j in jobs(b))   # (only a preview)
    finally:
        stop(b)


def test_find_account_asks_the_finder_now_not_at_its_own_next_round(clock, tmp_path):
    from src.prm import account_find as af
    b = make(clock, tmp_path, prm_account_find="on")
    try:
        b.prm.account_find._last = b.clock.now + 10 ** 6                              # (its own round not due)
        her(b, "老师，我的号你们查得到吗")
        tick(b)
        took = work(b, plan={"read": "她的号还不知道", "actions": [FIND]}, keep_plans=True)
        assert jobs(b, af.OP) == []
        b.finish(took["plans"][0]["id"], text=answer_text(read="她的号还不知道", actions=[FIND]))
        [look] = jobs(b, af.OP)
        assert [s["query"] for s in look["meta"]["searches"]] == ["小美", "小美"]
        assert rows(b)[0]["done"]["find"] is True and brain_lines(b) == []
    finally:
        stop(b)


def test_ask_admin_is_one_line_with_the_waiting_drafts_number(clock, tmp_path):
    b = make(clock, tmp_path)
    try:
        her(b, "老师，我朋友也是做穿搭的，这个达人可以合作吗")
        tick(b)
        took = work(b, plan={"read": "她介绍一位别的达人来合作", "reply": "好的老师，我问一下",
                             "ask_admin": "她在介绍一位新达人，要接吗", "actions": []})
        assert took["drafts"][0]["meta"]["plan"]["ask_admin"] == "她在介绍一位新达人，要接吗"
        tick(b, 1)
        packet = b.prm.store.packet_for_job(took["drafts"][0]["id"])
        assert packet["status"] == PENDING
        assert brain_lines(b) == ["\n".join(["（大脑）小美：她介绍一位别的达人来合作", "· 要问你：她在介绍一位新达人，要接吗",
                                             f"· 草稿 #{packet['id']} 在等你看"])]
        [row] = rows(b)
        assert row["done"]["asked"] is True and row["told_at"] == b.clock.now
        tick(b, 60)
        assert len(brain_lines(b)) == 1                                              # (once)
    finally:
        stop(b)


def test_sure_low_starts_nothing_and_its_draft_waits_whatever_the_gates_say(clock, tmp_path):
    """A plan that is not sure: no task (认事 not asked either), its draft waits for a person though the gate and the
    下班时段 would have sent it (its own hold, shown on the card), the admin hears what it read and would have done."""
    def one(sure, where):
        b = make(Clock(clock.now), where, prm_tasks="on", prm_draft_context="on",
                 prm_night_auto_hours="13:00-15:00")
        b.prm.store.set_gate("greeting", "auto", b.clock.now)
        her(b, "那个款还有吗，我看看")
        took = bound(b, plan={"read": "她可能要寄样，也可能只是问问", "sure": sure, "actions": [SAMPLE]})
        tick(b, 1)
        return b, took

    sure_one, took = one("high", tmp_path / "high")
    try:
        packet = sure_one.prm.store.packet_for_job(took["drafts"][0]["id"])
        assert packet["status"] in ("approved", "sent") and "night" in took["drafts"][0]["meta"]   # (the gates as ever)
        assert len(sure_one.prm.store.tasks()) == 1
    finally:
        stop(sure_one)
    b, took = one("low", tmp_path / "low")
    try:
        [job] = took["drafts"]
        assert job["meta"]["plan"]["sure"] == "low" and "night" not in job["meta"]
        packet = b.prm.store.packet_for_job(job["id"])
        assert packet["status"] == PENDING and packet["meta"]["hold"] == pl.LOW_HELD
        assert b.prm.store.tasks() == [] and jobs(b, ts.SPOT_OP) == []
        assert [c for c, _ in b.texts if c != ADMIN] == []                         # (nothing went to her)
        assert brain_lines(b) == ["\n".join([
            "（大脑）小美：她可能要寄样，也可能只是问问",
            "· 没把握，什么都没开，草稿等你看过再发；它本来会做：寄样单（她截图里的那几款）",
            f"· 草稿 #{packet['id']} 在等你看"])]
        assert rows(b)[0]["done"] == {"task": None, "link": None, "find": False, "asked": False,
                                      "draft": packet["id"], "fallback": ""}
    finally:
        stop(b)


def test_a_sure_low_drafts_wechat_notice_says_why_it_waits(clock, tmp_path):
    b = make(clock, tmp_path, prm_wechat_review="on")
    try:
        her(b, "那个款还有吗")
        took = bound(b, plan={"read": "她可能只是问问", "sure": "low"})
        tick(b, 1)
        packet = b.prm.store.packet_for_job(took["drafts"][0]["id"])
        [notice] = [t for t in admin(b) if t.startswith(f"#{packet['id']} 草稿")]
        assert f"（{pl.LOW_HELD}）" in notice.splitlines()
    finally:
        stop(b)


def test_a_job_of_the_bots_own_her_line_joined_is_never_held_nor_given_the_plan(clock, tmp_path):
    """The worker side (2026-12-02): it takes out of a bound draft every platform action the plan does not name; a job
    of the bot's own (here a 补发货盘 her line joined) is never held and never carries ``meta.plan``."""
    b = make(clock, tmp_path)
    try:
        assert b.prm.deal_action("huopan", {"deal_id": deal(b)["id"]})["ok"]
        her(b, "好的，我看看")
        [job] = jobs(b)
        assert job["meta"]["huopan"] and "好的，我看看" in job["text"]                # (her line joined it)
        assert b.relay.store.held() == []
        tick(b)
        took = work(b, plan={"actions": [SAMPLE]})
        assert len(took["plans"]) == 1 and [j["id"] for j in took["drafts"]] == [job["id"]]
        assert "plan" not in took["drafts"][0]["meta"]
    finally:
        stop(b)


def test_an_operators_line_in_another_deals_group_reaches_the_plan_as_her_sides(clock, tmp_path):
    """The worker side's rules read ``lines[].who``: an agency operator (PRM_GROUP_OPERATORS: hooked on another deal)
    writing in this creator's group is 「她那边」, by the same test the draft path uses (``BossGroups.her_side``)."""
    import test_prm_group_operators as go
    from test_prm_boss_groups import restart
    c = Clock(time.mktime((2026, 12, 2, 10, 30, 0, 0, 0, -1)))
    b = go.make(c, tmp_path, prm_holding_min=0)
    try:
        go.first_group(b)
        go.second_group(b, lines=[(go.LILI, "大家好")])
        assert b.relay.store.cancel_if_pending(go.job_of(b, go.PG2)["id"], b.clock.now)
        lili = go.party_of(b, go.PG2)
        b.prm._config.prm_plan = "on"
        restart(b, backend=b.backend)
        b.backend.names.update(go.NAMES)
        b.clock.now += 60
        assert b.prm.handle(go.gline(b, "地址发群里了，辛苦安排寄样", sender=go.OP, chat=go.PG2)) is True
        held = go.job_of(b, go.PG2)
        assert b.relay.store.held() == [held["id"]]
        tick(b)
        [plan_job] = work(b, plan={"actions": []})["plans"]
        request = plan_job["meta"]["plan"]
        assert plan_job["meta"]["party_id"] == lili["id"] and request["where"] == "group"
        assert [(x["who"], x["text"]) for x in request["lines"]] == [("她那边", "地址发群里了，辛苦安排寄样")]
        assert go.OP in b.prm.boss_groups.side_ids(b.prm.store.boss_group(go.PG2), lili)
    finally:
        go.stop(b)


def test_with_the_gates_her_bound_draft_goes_as_the_switch_off_one_does(clock, tmp_path):
    """No new send path: a sure plan's draft is judged by the existing gates exactly as the same draft with the switch
    off (here a kind the gate sends by itself)."""
    seen = {}
    for mode in ("off", "on"):
        b = make(Clock(clock.now), tmp_path / mode, mode=mode)
        b.prm.store.set_gate("greeting", "auto", b.clock.now)
        her(b, "好的谢谢老师")
        took = bound(b, plan={"actions": []})
        tick(b, 1)
        packet = b.prm.store.packet_for_job(took["drafts"][0]["id"])
        seen[mode] = (packet["status"], packet["route"], packet["text"], [t for c, t in b.texts if c == CREATOR])
        stop(b)
    assert seen["on"] == seen["off"] and seen["off"][3] == ["好的老师～我确认一下"]


def test_prm_tasks_shadow_opens_its_trial_task_and_off_tells_the_admin(clock, tmp_path):
    b = make(Clock(clock.now), tmp_path / "shadow", prm_tasks="shadow", prm_draft_context="on")
    try:
        her(b, "老师能寄这顶吗")
        bound(b, plan={"actions": [SAMPLE]})
        [task] = b.prm.store.tasks()
        assert task["opened_by"] == "plan" and b.prm.tasks.shadow and brain_lines(b) == []
    finally:
        stop(b)
    b = make(Clock(clock.now), tmp_path / "off", prm_tasks="off")
    try:
        her(b, "老师能寄这顶吗")
        took = bound(b, plan={"read": "她要寄样", "actions": [SAMPLE]})
        tick(b, 1)
        packet = b.prm.store.packet_for_job(took["drafts"][0]["id"])
        assert b.prm.store.tasks() == []
        assert brain_lines(b) == ["\n".join(["（大脑）小美：她要寄样", "· 她要寄样：她截图里的那几款（「做事」关着，寄样单要人建）",
                                             f"· 草稿 #{packet['id']} 在等你看"])]
    finally:
        stop(b)


# ── a person has her deal; the fallback ──────────────────────────────────────────────────────────────────────

@pytest.mark.parametrize("mode", ["human", "paused"])
def test_a_takeover_or_a_pause_is_recorded_only(clock, tmp_path, mode):
    b = make(clock, tmp_path, prm_tasks="on", prm_draft_context="on")
    try:
        b.prm.deal_action("mode", {"deal_id": deal(b)["id"], "mode": mode})
        her(b, "老师能寄这顶吗")
        took = bound(b, plan={"read": "她要寄样", "actions": [SAMPLE, LINK], "ask_admin": "要寄吗"}, spot=[])
        assert took["plans"][0]["meta"]["plan"]["state"]["mode"] == {"human": "manual", "paused": "paused"}[mode]
        tick(b, 1)
        [row] = rows(b)
        assert row["state"] == "planned" and row["done"] == {"task": None, "link": None, "find": False,
                                                             "asked": False, "draft": None, "fallback": ""}
        assert b.prm.store.tasks() == [] and b.prm.link_cmd._load(deal(b)["id"]) is None
        assert brain_lines(b) == [] and [c for c, _ in b.texts if c != ADMIN] == []
        assert len(took["spots"]) == 1                                               # (认事 as ever in a takeover)
    finally:
        stop(b)


def test_three_failures_in_a_row_tell_the_admin_once_and_the_answer_after_once(clock, tmp_path):
    b = make(clock, tmp_path)
    try:
        problem = {"op": "plan", "v": 1, "problem": "模型没答上来", "code": "model"}
        for n in range(4):
            her(b, f"老师在吗 {n}")
            tick(b)
            [plan_job] = work(b, keep_plans=True)["plans"]
            b.finish(plan_job["id"], text=json.dumps(problem, ensure_ascii=False))
            [job] = work(b)["drafts"]
            assert "plan" not in job["meta"]                                         # (the old flows)
            assert brain_lines(b) == ([] if n < 2 else [pl.DOWN_TEXT])
            tick(b, 60)
        assert [r["done"]["fallback"] for r in rows(b)] == ["failed"] * 4
        her(b, "老师能寄这顶吗")
        bound(b, plan={"actions": []})
        assert brain_lines(b) == [pl.DOWN_TEXT, pl.UP_TEXT]
        her(b, "好的")
        bound(b, plan={"actions": []})
        assert brain_lines(b) == [pl.DOWN_TEXT, pl.UP_TEXT]
    finally:
        stop(b)


def test_without_a_worker_that_knows_the_op_the_burst_falls_back_at_once(clock, tmp_path):
    b = make(clock, tmp_path, prm_tasks="on", prm_draft_context="on")
    try:
        b.no_worker = True
        her(b, "老师能寄这顶吗")
        tick(b)
        took = work(b, spot=[SPOT_SAMPLE])
        assert took["plans"] == [] and len(took["drafts"]) == 1 and "plan" not in took["drafts"][0]["meta"]
        tick(b, 0)
        took = work(b, spot=[SPOT_SAMPLE])
        assert len(took["spots"]) == 1                                               # (认事 judges her lines)
        [row] = rows(b)
        assert (row["state"], row["problem"], row["done"]["fallback"]) == ("failed", pl.NO_WORKER_PROBLEM, "no_worker")
        assert [t["opened_by"] for t in b.prm.store.tasks()] == ["her"]
    finally:
        stop(b)


# ── a restart; switched away from on ─────────────────────────────────────────────────────────────────────────

def test_a_restart_in_the_middle_loses_nothing_and_starts_nothing_twice(clock, tmp_path):
    b = make(clock, tmp_path, prm_tasks="on", prm_draft_context="on")
    try:
        her(b, "老师能寄这顶吗")
        tick(b)
        [plan_job] = work(b, keep_plans=True)["plans"]
        restarted(b)                                                                  # (her job held, the plan out)
        assert b.relay.next_job(0, ("prm",)) is None
        b.finish(plan_job["id"], text=answer_text(actions=[SAMPLE]))
        [job] = work(b)["drafts"]
        assert job["meta"]["plan"]["actions"] == [SAMPLE]
        [task] = b.prm.store.tasks()
        assert task["opened_by"] == "plan"
        restarted(b)
        for _ in range(3):
            tick(b, 20)
            work(b)
        assert len(b.prm.store.tasks()) == 1 and jobs(b, ts.SPOT_OP) == []
        assert len(b.prm.store.events(deal(b)["id"], kinds=("task_open",))) == 1
        [row] = rows(b)
        assert row["done"]["task"] == task["id"]
    finally:
        stop(b)


@pytest.mark.parametrize("switched", ["shadow", "off"])
def test_switched_away_from_on_her_held_job_is_released_and_her_lines_go_to_renshi(clock, tmp_path, switched):
    b = make(clock, tmp_path, prm_tasks="on", prm_draft_context="on")
    try:
        her(b, "老师能寄这顶吗")
        held = draft_job(b)
        assert b.relay.store.held() == [held["id"]]
        restarted(b, prm_plan=switched)
        assert b.relay.store.held() == []
        assert "hold" not in (b.prm.store.meta_value(pl.STATE) or "")
        tick(b)
        took = work(b, spot=[SPOT_SAMPLE])
        assert [j["id"] for j in took["drafts"]] == [held["id"]] and "plan" not in took["drafts"][0]["meta"]
        assert len(took["spots"]) == 1 and [t["opened_by"] for t in b.prm.store.tasks()] == ["her"]
    finally:
        stop(b)


# ── the admin's lines: names masked, caps ────────────────────────────────────────────────────────────────────

def test_her_name_is_masked_as_the_neighbouring_notices_mask_it_and_v1s_caps_hold(clock, tmp_path):
    b = make(clock, tmp_path)
    try:
        b.prm.register("wxid_creator09", "抖音-dy_test_88990011", "测试达人")
        party = b.prm.store.party_by_wxid("wxid_creator09")
        shown = b.prm.wechat_review.creator_name(party, deal(b, "wxid_creator09")["id"])
        assert "dy_test_88990011" not in shown
        for n in range(2):
            her(b, f"老师这个达人可以合作吗 {n}", chat="wxid_creator09")
            bound(b, plan={"read": "她介绍别的达人", "ask_admin": "要接这位新达人吗"})
            tick(b, 1)
            tick(b, 60)
        [line] = brain_lines(b)                                                       # (once in 30 minutes)
        assert line.startswith(f"（大脑）{shown}：她介绍别的达人") and "dy_test_88990011" not in line
        assert [r["done"]["asked"] for r in rows(b)] == [True, False]
    finally:
        stop(b)


def test_no_admins_own_chat_no_line(clock, tmp_path):
    b = make(clock, tmp_path, admin_wxid="")
    try:
        her(b, "老师这个达人可以合作吗")
        bound(b, plan={"ask_admin": "要接这位新达人吗"})
        tick(b, 1)
        assert b.texts == [] and rows(b)[0]["told_at"] is None
    finally:
        stop(b)


# ── the account finder follows the plan (her profile links: hers to search by?) ────────────────────────────────

PROFILE_ID = "65a1b2c3d4e5f60718293a4c"                  # a made-up 小红书 user id
PROFILE_URL = f"https://www.xiaohongshu.com/user/profile/{PROFILE_ID}?xhsshare=WeixinSession"
PROFILE_TITLE = "测试花花的小红书主页"


def shared(b, title=PROFILE_TITLE, url=PROFILE_URL):
    """Her plain shared link (an appmsg; its address in ``special.url``), as test_prm_account_find writes it."""
    her_msg = b.msg("[文件]", msg_type=49, special={"kind": "appmsg", "type": "5", "title": title, "url": url})
    b.prm.handle(her_msg)


def finder(b):
    return b.prm.account_find._entry(deal(b)["id"])


def searched(b):
    from src.prm import account_find as af
    return [s["query"] for j in jobs(b, af.OP) for s in j["meta"].get("searches") or []]


def test_a_profile_link_of_another_creator_is_dropped_when_the_plan_only_asks_the_admin(clock, tmp_path):
    """The real case (2026-12-02): she shares ANOTHER creator's profile, 「这个达人可以合作啵」; the plan asks the admin
    and starts nothing that needs her account: the link's name and id are never kept for her deal, the finder never
    searches by it nor asks 「哪个是她的」 about it.  Her typed number of the same burst is kept at once, as ever."""
    b = make(clock, tmp_path, prm_account_find="on")
    try:
        shared(b)
        her(b, "这个达人可以合作啵，我的小红书号 xm_test_5566")
        entry = finder(b)
        assert entry.get("names") in (None, []) and entry["held"][0]["profiles"][0]["id"] == PROFILE_ID
        assert entry["typed"]["xhs"]["no"] == "xm_test_5566"                        # (her number: at once)
        bound(b, plan={"read": "她介绍一位别的达人", "ask_admin": "她在介绍一位新达人，要接吗"})
        entry = finder(b)
        assert "held" not in entry and entry.get("names") in (None, []) and not entry.get("ids")
        for _ in range(3):
            b.prm.account_find._last = 0.0
            tick(b, 60)
        assert "测试花花" not in searched(b)
    finally:
        stop(b)


@pytest.mark.parametrize("plan, why", [
    ({"actions": [FIND]}, "find_account"),
    ({"actions": [SAMPLE]}, "sample_order"),
    ({"actions": [LINK]}, "exclusive_link"),
])
def test_a_profile_link_is_kept_when_the_plan_starts_something_that_needs_her_account(clock, tmp_path, plan, why):
    b = make(clock, tmp_path, prm_account_find="on")
    try:
        shared(b)
        bound(b, plan=plan)
        [name] = finder(b)["names"]
        assert (name["name"], name["id"]) == ("测试花花", PROFILE_ID) and "held" not in finder(b), why
    finally:
        stop(b)


@pytest.mark.parametrize("how", ["failed", "low", "person", "shadow"])
def test_a_profile_link_is_kept_as_ever_when_the_plan_does_not_bind_and_dropped_when_it_is_not_sure(clock, tmp_path,
                                                                                                  how):
    """Not bound (the plan failed, a person has her deal) or the switch in shadow: the finder ends as the same lines
    leave it with PRM_PLAN off; a plan that is not sure starts nothing: the link is dropped."""
    def run(mode):
        b = make(Clock(clock.now), tmp_path / mode, mode=mode, prm_account_find="on")
        try:
            if how == "person":
                b.prm.deal_action("mode", {"deal_id": deal(b)["id"], "mode": "human"})
            shared(b)
            if how == "failed":
                tick(b)
                for job in work(b, keep_plans=True)["plans"]:
                    b.finish(job["id"], text=json.dumps({"op": "plan", "v": 1, "problem": "模型没答上来",
                                                         "code": "model"}, ensure_ascii=False))
            else:
                bound(b, plan={"sure": "low", "actions": [FIND]} if how == "low" else {"actions": []})
            entry = finder(b)
            return [n["name"] for n in entry.get("names") or []], "held" in entry
        finally:
            stop(b)

    off = run("off")
    mine = run("shadow" if how == "shadow" else "on")
    assert off[1] is False and mine[1] is False
    assert mine[0] == ([] if how == "low" else off[0])
    assert off[0] == ([] if how == "person" else ["测试花花"])          # (a takeover's link is forgotten, as ever)


def test_a_profile_link_no_plan_settled_is_kept_after_a_while_and_switching_off_keeps_them(clock, tmp_path):
    from src.prm import account_find as af
    b = make(clock, tmp_path, prm_account_find="on")
    try:
        b.no_worker = True                                     # (no request: the burst falls back, kept)
        shared(b)
        b.prm.account_find._last = 0.0
        tick(b)
        assert [n["name"] for n in finder(b)["names"]] == ["测试花花"]
        b.no_worker = False
        shared(b, title="测试草草的小红书主页", url=PROFILE_URL.replace("4c?", "4d?"))
        assert finder(b)["held"]
        b.prm.plan.mode = "off"                                # (a plan that never comes: no request at all)
        b.prm.account_find._last = 0.0
        b.clock.now += af.PLAN_HOLD_SEC + 1
        b.prm.account_find.sweep()
        assert [n["name"] for n in finder(b)["names"]] == ["测试花花", "测试草草"] and "held" not in finder(b)
    finally:
        stop(b)


def test_switched_away_from_on_the_links_waiting_for_a_plan_are_kept(clock, tmp_path):
    b = make(clock, tmp_path, prm_account_find="on")
    try:
        shared(b)
        assert finder(b)["held"]
        restarted(b, prm_plan="shadow")
        assert [n["name"] for n in finder(b)["names"]] == ["测试花花"] and "held" not in finder(b)
    finally:
        stop(b)
