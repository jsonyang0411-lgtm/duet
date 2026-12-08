"""对接人的私聊 (PRM_STAFF_CHAT, 2026-12-02) end to end: the bot (src/prm/staff_chat.py and its hooks), the brain
(PRM_PLAN=on) and the worker (tools/claude_relay/plan_stage.py ``route_decide`` / ``decide``, worker.py ``do_route_job``,
``do_plan_job``, ``prm_prompt``'s line) together.

The relay is real and served over HTTP, the PRM service is real, both databases are files (tests/test_prm_plan_on_e2e.py
``World``); the worker is the real worker going through its own dispatch: its polls are real ``GET /relay/next``
requests (X-Relay-Ops: plan, route), the route question and the plan ask the fake DeepSeek of
tests/test_prm_tasks_worker.py, the draft writer is the fake ``claude``.  WeChat's groups are the anchor tests' spy
backend.  The real case (names changed): 「机构运营-小甲」 is 「露露」's legacy body and of 「可可」's and 「朵朵」's side; in her
private chat she asks links for 朵朵 (the name tells), says thanks ten minutes later (sticky), introduces a new creator
the next day (the worker: new), then asks whether the hats arrived (the worker: 0 while two of her creators have
parcels on the way; the one that has, once only one has).  Every name, id and number is made up.
"""

import json
import time

import pytest

from test_prm import ADMIN, Clock
from test_prm_boss_group_pick import wire
from test_prm_boss_groups import BOSS
from test_prm_group_anchor import (G1, G3, G4, NAMES, OP1, OP2, SpyBackend, T3, T4, legacy, no_opening, party_of,
                                   sent_under_anchor, staff_group, under_anchor)
from test_prm_plan_e2e import PLAN_KEY
from test_prm_plan_on_e2e import World, announce, answers, mac, model, node, poll  # noqa: F401
from test_prm_platform_worker import fake_claude  # noqa: F401
from test_prm_staff_chat import LINK_ASK, PROFILE, UID1, UID2, pmsg
from test_prm_tasks_worker import KEY, FakeDeepSeek, deepseek  # noqa: F401
from test_prm_worker import worker  # noqa: F401

from src.prm import staff_chat as sc
from src.prm.service import SETTLE_SEC
from src.prm.store import PENDING
from src.relay.service import job_meta

ROUTE_KEY = "【她带的达人】"
BRAND = "测试品牌"
PLAN = {"read": "她要给朵朵建专属链接", "reply": "好的老师，这就给您安排", "actions": [], "ask_admin": "", "sure": "high"}


@pytest.fixture
def route(model, worker, monkeypatch):  # noqa: F811
    # (first: the route prompt's answer heading is the plan's too)
    monkeypatch.setattr(FakeDeepSeek, "KEYS", {"route": ROUTE_KEY, **FakeDeepSeek.KEYS})
    monkeypatch.setattr(worker.plan_stage, "ROUTE_TIMEOUT_SEC", 2.0)
    model.answers["plan"] = PLAN
    return model


def world(tmp_path, on=True, **more):
    backend = SpyBackend()
    backend.names.update(NAMES)
    w = World(tmp_path, Clock(time.mktime((2026, 12, 2, 10, 30, 0, 0, 0, -1))), backend=backend,
              prm_boss_groups="on", prm_group_with=BOSS, prm_boss_group_pick="on", prm_friend_add_brand=BRAND,
              prm_group_her_side="on", prm_group_operators="on", prm_account_card="on")
    w.pauses = []
    wire(w)
    legacy(w)                                          # (two weeks ago, the switches off: 小甲 hooked on 露露's deal)
    w.start(prm_group_anchor="on", prm_staff_chat="on" if on else "off", prm_plan="on", **more)
    wire(w)
    w.backend.friends.add(OP2)
    assert staff_group(w, G3, T3) == 1 and staff_group(w, G4, T4) == 1
    no_opening(w, G3)
    no_opening(w, G4)
    w.prm.staff_chat.refresh()
    return w


def tick(w, secs=SETTLE_SEC + 2):
    w.clock.now += secs
    for name in ("staff_chat", "plan", "tasks"):
        getattr(w.prm, name)._last = 0.0
    w.prm.tick()
    w.relay.tick()


def jobs(w):
    return [{**j, "meta": job_meta(j)} for j in w.relay.store.list_jobs(limit=300)]


def staff_lines(w):
    for _ in range(4):
        w.prm.boss_groups._told_at = 0.0
        w.prm.boss_groups.sweep()
    return [t for c, t in w.texts if c == ADMIN and t.startswith(sc.TAG_WORD)]


def ready(w) -> bool:
    """Is a prm job ready for the worker (queued, past its ``ready_at``, not held)?  (A real poll with nothing ready
    would wait for one.)"""
    now = w.clock.now
    return any(j["kind"] == "prm" and j["status"] == "pending" and float(j.get("ready_at") or 0) <= now
               and float(j.get("held_until") or 0) <= now for j in w.relay.store.list_jobs(limit=300))


def work(worker, w, s, idle=6):  # noqa: F811
    """The worker's real polls whenever a job is ready, the bot's rounds 5 s apart between them, until nothing was
    ready for ``idle`` rounds (a draft job held for its plan, the plan's settling: they come back ready)."""
    quiet = 0
    while quiet < idle:
        if ready(w):
            quiet = 0
            poll(worker, w, s)
            tick(w, 2)
        else:
            quiet += 1
            tick(w, 5)


def test_the_real_case_end_to_end(worker, route, fake_claude, node, tmp_path):  # noqa: F811
    w = world(tmp_path)
    try:
        s = mac(w, tmp_path, fake_claude, node)
        announce(worker, w, s)
        assert w.relay.worker_ops() == ["plan", "route"]
        duoduo, keke = party_of(w, G4), party_of(w, G3)
        # (一) 朵朵 by her name: the brain plans it for 朵朵, as her side's private lines; the draft waits, in 小甲's chat
        answers(fake_claude, reply_draft="好的老师，这就给朵朵安排链接", message_kind="faq")
        w.prm.handle(pmsg(w, LINK_ASK))
        tick(w)
        tick(w)
        work(worker, w, s)
        [asked] = route.of("plan")
        assert sc.TAG_WORD not in asked["text"] and "这是她那边一位对接人（机构的运营 / 商务）和我们的私聊" in asked["text"]
        assert "她那边：" in asked["text"] and UID1 not in asked["text"] and OP1 not in asked["text"]
        [packet] = [p for p in w.store.packets(limit=50) if p["chat_id"] == OP1]
        assert (packet["party_id"], packet["status"], packet["meta"]["hold"]) == (duoduo["id"], PENDING, sc.HELD)
        [call] = fake_claude.calls()
        prompt = call["prompt"]
        assert prompt.split("\n")[0].startswith("合作单：朵朵") and prompt.split("\n")[1] == worker.STAFF_CHAT_LINE
        assert sorted(f["value"] for f in w.store.facts(duoduo["id"])) == sorted([UID1, UID2])
        assert w.store.facts(w.store.party_by_wxid(OP1)["id"]) == []
        assert route.of("route") == []
        # (二) ten minutes later 「好的谢谢」: 朵朵's (sticky), no question
        w.clock.now += 600
        announce(worker, w, s)
        w.prm.handle(pmsg(w, "好的谢谢"))
        tick(w)
        assert [j["meta"]["deal_id"] for j in jobs(w) if j["chat_id"] == OP1 and not j["meta"].get("op")][0] == \
            w.store.deal_of(duoduo["id"])["id"] and route.of("route") == []
        work(worker, w, s)
        # (三) next day: a profile link and 「这个达人可以合作啵」: the worker says new: nothing drafted, one line
        w.clock.now += 86400
        announce(worker, w, s)                          # (the worker polls all along)
        route.answers["route"] = {"about": 0, "new": True, "why": "她在介绍一位新达人"}
        drafted = len([j for j in jobs(w) if j["chat_id"] == OP1])
        w.prm.handle(pmsg(w, PROFILE))
        w.prm.handle(pmsg(w, "这个达人可以合作啵"))
        tick(w)
        work(worker, w, s)
        [question] = route.of("route")
        assert "介绍一位不是下面任何一位的达人" in question["text"] and "称呼：朵朵" in question["text"]
        assert "5f0000000000000000000001" not in question["text"] and OP1 not in question["text"]
        assert len([j for j in jobs(w) if j["chat_id"] == OP1]) == drafted
        [line] = staff_lines(w)
        assert "像是在介绍一位新达人" in line
        # (四) the hats: two of her creators have parcels on the way: the worker cannot tell (0): the admin's line
        for party in (duoduo, keke):
            w.prm.deal_action("shipment", {"deal_id": w.store.deal_of(party["id"])["id"], "carrier": "中通",
                                           "waybill": f"ZT00000000{party['id']:02d}"})
        w.clock.now += 3600
        announce(worker, w, s)
        route.answers["route"] = {"about": 0, "new": False, "why": "两位的样品都在路上"}
        w.prm.handle(pmsg(w, "上次那几顶帽子到了吗"))
        tick(w)
        work(worker, w, s)
        question = route.of("route")[-1]
        assert question["text"].count("寄样：已寄出") == 2
        assert len(staff_lines(w)) == 2 and "分不出说的是哪位达人" in staff_lines(w)[-1]
        # ... only 可可's on the way: the worker names her: her deal's
        w.store.set_shipment_status(w.store.latest_shipment(w.store.deal_of(duoduo["id"])["id"])["id"], "delivered")
        w.clock.now += 3600
        announce(worker, w, s)
        route.answers["route"] = {"about": 2, "new": False, "why": "只有可可的在路上"}
        w.prm.handle(pmsg(w, "上次那几顶帽子到了吗"))
        tick(w)
        work(worker, w, s)
        newest = [j for j in jobs(w) if j["chat_id"] == OP1 and not j["meta"].get("op")][0]
        assert newest["meta"]["party_id"] == keke["id"] and "上次那几顶帽子到了吗" in newest["text"]
        # nothing went to her (or anybody but the admin); the anchors are nobody's chat
        assert [t for c, t in w.texts if c == OP1] == [] and under_anchor(w) == [] and sent_under_anchor(w) == []
    finally:
        w.stop()


def test_off_is_as_before_and_a_restart_in_the_middle_goes_on(worker, route, fake_claude, node, tmp_path):  # noqa
    off = world(tmp_path / "off", on=False)
    try:
        s = mac(off, tmp_path / "off", fake_claude, node)
        announce(worker, off, s)
        assert off.prm.handle(pmsg(off, LINK_ASK)) is True
        assert off.prm.handle(pmsg(off, "老师在吗", chat=OP2)) is False          # (a stranger's chat: not read)
        tick(off)
        tick(off)
        [job] = [j for j in jobs(off) if j["chat_id"] == OP1 and not j["meta"].get("op")]
        assert job["meta"]["party_id"] == off.store.party_by_wxid(OP1)["id"] and sc.META not in job["meta"]
        assert [j for j in jobs(off) if j["meta"].get("op") == "route"] == []
    finally:
        off.stop()
    w = world(tmp_path / "on")
    try:
        s = mac(w, tmp_path / "on", fake_claude, node)
        announce(worker, w, s)
        w.prm.handle(pmsg(w, "可可和朵朵的都寄了吗", chat=OP2))
        tick(w)
        assert [j for j in jobs(w) if j["meta"].get("op") == "route"]
        w.start()                                       # (a restart while the worker has not answered yet)
        wire(w)
        route.answers["route"] = {"about": 2, "new": False, "why": "说的是可可"}
        work(worker, w, s)
        [job] = [j for j in jobs(w) if j["chat_id"] == OP2 and not j["meta"].get("op")]
        assert job["meta"]["party_id"] == party_of(w, G3)["id"]
        assert job["meta"][sc.META] == {"v": 1}
    finally:
        w.stop()
