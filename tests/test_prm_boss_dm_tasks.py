"""老板私聊交代的事 (PRM_BOSS_DM) with 「做事」 (PRM_TASKS, 2026-11-27): one sample order, never two drafts of it.

With PRM_TASKS=on the task stage owns the sample order of a boss's ask that has a deal (her creator found by the account
in his material, or the group he pulled: test_prm_boss_dm_link): the ask's job says so (``meta.boss_dm.tasks``: the
worker's BOSS_DM_TASKS_LINE, tests/test_boss_dm_tasks_worker.py), a jst.sample_order its draft brings all the same is
left out (TASKS_WHY), and the task stage, which hears his record, his pictures (a card an account was read off: no
file), his words and the account found, prepares the one order; once that order is verified her group is owed the
「寄样已安排」 as the ask's own order owed it (``BossDm.from_task``: once, held, a group found later gets it, 48 hours).  Off
and shadow: the ask's job and its draft are those of 9279894 (git), byte for byte; shadow's task stage hears the ask too
(its trial notices only).

Fakes as tests/test_prm_boss_dm.py's; the worker's answers of the task stage are written by hand as tests/test_prm_tasks.py
writes them.  Every name, id and number is made up: she is 小美, her agency's person 商务小王, the boss 老板测试.
"""

import itertools
import json
import subprocess
import sys
import time
import types
from pathlib import Path

import pytest

import test_prm_boss_dm
from test_prm import CREATOR, Clock, draft
from test_prm_boss_dm import OcrBy, XHS, dm_jobs, first_look, look, meta_of, real_case, settle, setup, to, told_admin
from test_prm_boss_dm_link import AGENT, agent, asks, forwards, kept_lines
from test_prm_boss_groups import BOSS_ID, GROUP, ME, boss_makes, on_wechats_clock
from test_prm_tasks import SPOT, prepared, preview_block, take, tick

from src.prm import boss_dm as D
from src.prm import picture_text as P
from src.prm import platforms
from src.prm import premise
from src.prm import tasks as ts
from src.prm.store import APPROVED, MESSAGE_TOOL, PENDING

ROOT = Path(__file__).resolve().parents[1]
BASE = "9279894"                         # what runs on the production PC (the branch's base)
REPLY = "好的老板，寄样单我这边准备，好了给您看"
SPOT_ORDER = [{"kind": "sample_order", "who": "老板", "asked": "要寄样", "quote": "按图给她建寄样单"}]


@pytest.fixture
def clock():
    return Clock(time.mktime((2026, 11, 27, 14, 0, 0, 0, 0, -1)))


@pytest.fixture
def made():
    bots = []
    yield bots.append
    for b in bots:
        b.prm.stop()
        b.relay.stop()


def answer(with_order=True):
    """What the Mac answers the ask's job: a short line to him, and (an older worker, a model that did not listen) a
    previewed sample order checked by photo."""
    d = draft(message_kind="faq", reply_draft=REPLY, slots={}, stage_proposal="", reason="kb/寄样.md")
    return {**d, "platform": preview_block(), "draft_context": {"v": 3, "gated": True}} if with_order else d


def drafted(b, d):
    """The Mac drafts the ask's job (a group's 开场白 queued before it is answered with nothing to send)."""
    [job] = dm_jobs(b)
    b.clock.now += 1
    for _ in range(4):
        taken = b.relay.next_job(0, ("prm",))
        if taken["id"] == job["id"]:
            break
        b.finish(taken["id"], draft(message_kind="greeting", reply_draft="", slots={}, stage_proposal=""))
    assert taken["id"] == job["id"]
    b.finish(job["id"], d)
    return job, b.prm.store.packet_for_job(job["id"])


def orders(b):
    return [p for p in b.prm.store.packets(limit=200) if p.get("tool") == "jst.sample_order"]


# ── on: the task stage's order, the ask's draft none ─────────────────────────────────────────────────────────

def test_on_the_ask_with_her_account_hears_the_task_stage_and_its_draft_carries_no_order(clock, tmp_path, made):
    """The 2026-11-25 case (seven product pages in his record, her ERP card, 「按图给她建寄样单」), PRM_TASKS=on: the job
    says the task stage makes the order; its draft's jst.sample_order is left out; the task stage hears the record (its
    pictures its files), his card (no file: her 小红书号 was read off it), his line and the account found; it prepares
    the one order there is."""
    b = setup(clock, tmp_path, prm_tasks="on", prm_draft_context="on")
    made(b)
    first_look(b)
    real_case(b, tmp_path, at=b.clock.now - 90)
    look(b)
    settle(b)
    [job] = dm_jobs(b)
    meta = meta_of(job)
    assert meta[D.META][D.TASKS_KEY] is True
    party = b.prm.store.party(meta["party_id"])
    record, card, line, found = kept_lines(b, party)
    assert record["text"].startswith("[聊天记录]" + premise.MARK) and len(record["files"]) == 7 and record["lost"] == 0
    assert (card["text"], card["files"]) == ("[图片]" + D.CARD_NOTE, [])
    assert line["text"] == D.MARK + "按图给她建寄样单"
    assert found["text"] == D.FOUND_NOTE.format(accounts=f"小红书号：{XHS}")
    assert {x["who"] for x in (record, card, line, found)} == {"boss"}
    # the ask's draft: its sample order left out, the short line to him stays
    _, packet = drafted(b, answer())
    assert packet["status"] == PENDING and packet["chat_id"] == BOSS_ID and packet["text"] == REPLY
    assert packet["tool"] == MESSAGE_TOOL and not packet.get("platform") and D.TASKS_WHY in packet["reason"]
    assert orders(b) == [] and not (packet.get("meta") or {}).get("operator_files")
    # the task stage: the judgement hears all four, the preparation makes the one order
    tick(b)
    spot = take(b, ts.SPOT_OP)
    said = [x["text"] for x in spot["meta"]["lines"]]
    assert any(f"小红书号：{XHS}" in x for x in said) and any("按图给她建寄样单" in x for x in said)
    b.finish(spot["id"], text=json.dumps({**SPOT, "tasks": SPOT_ORDER}, ensure_ascii=False))
    [task] = b.prm.store.tasks()
    assert task["deal_id"] == b.prm.store.deal_of(party["id"])["id"]
    tick(b)
    prep = take(b, ts.PREPARE_OP)
    assert len(b.relay.store.files(prep["id"])) == 7
    assert any(f"小红书号：{XHS}" in x["text"] for x in prep["meta"]["lines"])     # (the worker's D2 reads it)
    b.finish(prep["id"], text=json.dumps(prepared(prep, draft_block=preview_block()), ensure_ascii=False))
    [order] = orders(b)
    assert order["job_id"] is None and (order["meta"].get(ts.PACKET_KEY) or {}).get("id") == task["id"]
    assert b.prm.store.task(task["id"])["state"] == "ready"
    assert to(b, party["wxid"]) == [] and to(b, BOSS_ID) == ["好的老板"]


def test_on_the_ask_of_the_group_he_pulled_has_no_order_in_its_draft_either(clock, tmp_path, made):
    """An ask without her account that belongs to the group he pulled: the same, the task stage hears it there."""
    b = setup(clock, tmp_path, prm_tasks="on", prm_draft_context="on")
    made(b)
    first_look(b)
    forwards(b, tmp_path)
    boss_makes(b, members=(ME, BOSS_ID, AGENT))
    b.clock.now += 60
    asks(b)
    look(b)
    settle(b)
    [job] = dm_jobs(b)
    assert meta_of(job)[D.META] == {**meta_of(job)[D.META], "linked": True, D.TASKS_KEY: True}
    assert [x["who"] for x in kept_lines(b, agent(b))] == ["boss", "boss"]
    _, packet = drafted(b, answer())
    assert packet["tool"] == MESSAGE_TOOL and D.TASKS_WHY in packet["reason"] and orders(b) == []


def test_on_a_draft_without_an_order_is_as_it_is(clock, tmp_path, made):
    """A draft that listened (no sample order): nothing is left out, no word of it."""
    b = setup(clock, tmp_path, prm_tasks="on", prm_draft_context="on")
    made(b)
    first_look(b)
    real_case(b, tmp_path, at=b.clock.now - 90)
    look(b)
    settle(b)
    _, packet = drafted(b, answer(with_order=False))
    assert packet["tool"] == MESSAGE_TOOL and D.TASKS_WHY not in packet["reason"] and packet["text"] == REPLY


# ── shadow and off: the ask's job and draft as on 9279894 ─────────────────────────────────────────────────────

def test_shadow_keeps_the_order_in_the_asks_draft_and_its_task_stage_hears_the_ask(clock, tmp_path, made):
    b = setup(clock, tmp_path, prm_tasks="shadow", prm_draft_context="on")
    made(b)
    first_look(b)
    real_case(b, tmp_path, at=b.clock.now - 90)
    look(b)
    settle(b)
    [job] = dm_jobs(b)
    assert D.TASKS_KEY not in meta_of(job)[D.META]
    assert len(kept_lines(b, b.prm.store.party(meta_of(job)["party_id"]))) == 4
    _, packet = drafted(b, answer())
    assert packet["tool"] == "jst.sample_order" and D.TASKS_WHY not in packet["reason"] and orders(b) == [packet]


def _git(path: str):
    try:
        return subprocess.run(["git", "show", f"{BASE}:{path}"], cwd=ROOT, capture_output=True, text=True, timeout=30,
                              check=True).stdout
    except (OSError, subprocess.SubprocessError):
        return None


def _load(name: str, path: str, source: str):
    module = types.ModuleType(name)
    module.__package__ = "src.prm"
    module.__file__ = str(ROOT / path)
    sys.modules[name] = module
    exec(compile(source, str(ROOT / path), "exec"), module.__dict__)
    return module


def _old_service():
    """9279894's PrmService (git) with 9279894's boss_dm (its relative imports otherwise the package's modules now); None
    when git cannot give them."""
    dm, service = _git("src/prm/boss_dm.py"), _git("src/prm/service.py")
    if dm is None or service is None:
        return None
    import src.prm as package
    old_dm = _load(f"src.prm.old_boss_dm_{BASE}", "src/prm/boss_dm.py", dm)
    saved = sys.modules["src.prm.boss_dm"], package.boss_dm
    sys.modules["src.prm.boss_dm"], package.boss_dm = old_dm, old_dm
    try:
        return _load(f"src.prm.old_service_{BASE}", "src/prm/service.py", service).PrmService
    finally:
        sys.modules["src.prm.boss_dm"], package.boss_dm = saved


@pytest.mark.parametrize("mode", ["off", "shadow"])
def test_off_and_shadow_the_asks_job_and_its_draft_are_byte_identical_to_9279894(clock, tmp_path, mode):
    old = _old_service()
    if old is None:
        pytest.skip("git cannot give 9279894's modules")
    from src.prm.service import PrmService

    def run(service_class, where):
        test_prm_boss_dm._IDS = itertools.count(1)          # (the same message ids: the files' names carry them)
        b = setup(Clock(clock.now), tmp_path / where, prm_tasks=mode, prm_draft_context="on")
        try:
            b.prm.stop()
            b.prm = service_class(b.prm._config, b.relay, store=b.prm.store, clock=b.clock, send=b._send,
                                  send_file=b._send_file)
            b.prm.boss_groups.attach(on_wechats_clock(b.backend, b.clock))
            b.prm._pause = lambda sec: False
            b.prm.picture_text = P.PictureText(OcrBy())
            first_look(b)
            real_case(b, tmp_path / where, at=b.clock.now - 90)
            look(b)
            settle(b)
            [job] = dm_jobs(b)
            out = [job["text"], json.dumps(meta_of(job), ensure_ascii=False, sort_keys=True)]
            _, packet = drafted(b, answer())
            out += [packet["text"], packet["status"], packet["tool"], packet["reason"], packet["needs_attention"],
                    json.dumps(packet["platform"], ensure_ascii=False, sort_keys=True),
                    json.dumps(packet["meta"], ensure_ascii=False, sort_keys=True), list(b.texts)]
            return out
        finally:
            b.prm.stop()
            b.relay.stop()

    assert run(PrmService, "new") == run(old, "old")


# ── on: the task stage's order owes her group the 「寄样已安排」 as the ask's own order did ───────────────────────────

ORDER_FACTS = [{"label": "商品", "value": "复古棒球帽（测试店）：HAT-001-BK 黑色 × 1（售价 199，平台库存 9）"},
               {"label": "快递", "value": "顺丰速运（SF）"}]
SHIP_TEXT = "老师好～样品已经安排仓库寄出了：复古棒球帽（黑色）。快递走顺丰速运，单号一出来就发群里～"


def task_order(b):
    """The task stage, after the ask's job was drafted: its judgement (a sample order), its preparation (an order ready
    for 「执行」): the order's packet."""
    tick(b)
    spot = take(b, ts.SPOT_OP)
    b.finish(spot["id"], text=json.dumps({**SPOT, "tasks": SPOT_ORDER}, ensure_ascii=False))
    tick(b)
    prep = take(b, ts.PREPARE_OP)
    b.finish(prep["id"], text=json.dumps(prepared(prep, draft_block=preview_block()), ensure_ascii=False))
    [order] = orders(b)
    return order


def verified(b, packet):
    """The order executed and verified on the platform, as the flow leaves it (``_after_platform``)."""
    record = {"outcome": platforms.VERIFIED, "facts": ORDER_FACTS, "created": {"sample_order_no": "YP0000000002"}}
    assert b.prm.store.move(packet["id"], (PENDING,), APPROVED, decided_at=b.clock.now)
    assert b.prm.store.set_platform(packet["id"], {**packet["platform"], "execution": record}, (APPROVED,))
    b.prm._after_platform(packet["id"], record, b.clock.now)


def ships(b):
    return [p for p in b.prm.store.packets(limit=200) if (p.get("meta") or {}).get(D.SHIP_META)]


def debt(b, party_id):
    return next((n for n in b.prm.store.deal_of(party_id)["notices"] if n["key"] == D.SHIP_KEY), None)


def test_on_the_task_stages_order_of_an_ask_owes_her_group_the_notice_once_and_the_group_found_later_gets_it(
        clock, tmp_path, made):
    """The 2026-11-25 case with PRM_TASKS=on: the creator his card named has no group yet; the task stage's order is
    verified: her deal owes the 「寄样已安排」 (the hats and the courier of the order); the group he makes later gets it,
    held, once; nothing more goes to him than 「好的老板」."""
    b = setup(clock, tmp_path, prm_tasks="on", prm_draft_context="on")
    made(b)
    first_look(b)
    real_case(b, tmp_path, at=b.clock.now - 90)
    look(b)
    settle(b)
    [job] = dm_jobs(b)
    party_id = meta_of(job)["party_id"]
    drafted(b, answer())
    order = task_order(b)
    assert b.prm.boss_dm.from_task(order)
    verified(b, order)
    owed = debt(b, party_id)
    assert owed["hats"] == ["复古棒球帽（黑色）"] and owed["courier"] == "顺丰速运" and ships(b) == []
    b.prm.boss_dm.order_verified(b.prm.store.packet(order["id"]), {"outcome": platforms.VERIFIED}, b.clock.now)
    assert debt(b, party_id) == owed                                  # (once)
    assert boss_makes(b, members=(ME, BOSS_ID, CREATOR)) == 1          # (her group: the creator his card named)
    [ship] = ships(b)
    assert ship["chat_id"] == GROUP and ship["text"] == SHIP_TEXT and ship["status"] == PENDING
    assert ship["meta"]["hold"] == D.SHIP_HELD and ship["route"] == D.SHIP_ROUTE and debt(b, party_id) is None
    assert to(b, BOSS_ID) == ["好的老板"] and to(b, CREATOR) == []


def test_on_a_linked_asks_task_order_puts_the_notice_into_her_group_at_once(clock, tmp_path, made):
    b = setup(clock, tmp_path, prm_tasks="on", prm_draft_context="on")
    made(b)
    first_look(b)
    forwards(b, tmp_path)
    boss_makes(b, members=(ME, BOSS_ID, AGENT))
    b.clock.now += 60
    asks(b)
    look(b)
    settle(b)
    drafted(b, answer())
    verified(b, task_order(b))
    [ship] = ships(b)
    assert ship["chat_id"] == GROUP and ship["text"] == SHIP_TEXT and ship["meta"]["hold"] == D.SHIP_HELD
    assert debt(b, agent(b)["id"]) is None and to(b, BOSS_ID) == ["好的老板"]


def test_on_no_group_in_48_hours_after_the_task_stages_order_the_admin_is_told_once_and_the_debt_ends(
        clock, tmp_path, made):
    b = setup(clock, tmp_path, prm_tasks="on", prm_draft_context="on")
    made(b)
    first_look(b)
    real_case(b, tmp_path, at=b.clock.now - 90)
    look(b)
    settle(b)
    [job] = dm_jobs(b)
    party_id = meta_of(job)["party_id"]
    drafted(b, answer())
    verified(b, task_order(b))
    assert debt(b, party_id) is not None
    b.clock.now += D.SHIP_DAYS_SEC + 60
    look(b)
    assert debt(b, party_id) is None
    assert [t for t in told_admin(b) if t.endswith("的寄样通知还没发：没有她的群。要发请在微信里找她")] == [
        "小美 的寄样通知还没发：没有她的群。要发请在微信里找她"]


def test_a_task_order_no_ask_of_a_boss_opened_owes_nothing(clock, tmp_path, made):
    """Her own request in her private chat (no line of a boss's ask in the task): its verified order owes no notice."""
    b = setup(clock, tmp_path, prm_tasks="on", prm_draft_context="on")
    made(b)
    party = b.prm.register(CREATOR, "小美", "")
    b.prm.handle(b.msg("老师能寄这顶吗"))
    order = task_order(b)
    assert not b.prm.boss_dm.from_task(order)
    verified(b, order)
    assert debt(b, party["id"]) is None and ships(b) == []


def test_on_a_task_order_executed_with_an_empty_reply_still_owes_her_group_the_notice_and_says_nothing_else(
        clock, tmp_path, made):
    """「批准并执行」 with the reply emptied (2026-11-28, the user: make the order, send her nothing): the order of his
    ask is made for real; verified, nothing goes from it (no 「已经给老师安排上啦」 in her group), the task is done, and
    her group still gets its 「寄样已安排」 as a draft that waits for a person (the notice the operator wants there)."""
    b = setup(clock, tmp_path, prm_tasks="on", prm_draft_context="on")
    made(b)
    first_look(b)
    forwards(b, tmp_path)
    boss_makes(b, members=(ME, BOSS_ID, AGENT))
    b.clock.now += 60
    asks(b)
    look(b)
    settle(b)
    drafted(b, answer())
    order = task_order(b)
    b.prm.store.token_for(order["party_id"], "phone", "手机", "13900001111", b.clock.now)   # (its receiver's 〈手机1〉)
    before = list(b.texts)
    out = b.prm.decide(order["id"], "execute", "")
    assert out["ok"], out
    for _ in range(6):                                       # (the Mac takes the execution, other jobs answered first)
        job = b.relay.next_job(0, ("prm",))
        if job["meta"].get("op") == "platform_execute":
            break
        b.finish(job["id"], draft(message_kind="greeting", reply_draft="", slots={}, stage_proposal=""))
    record = {**platforms.record(platforms.VERIFIED, []), "facts": ORDER_FACTS, "key": job["meta"]["key"],
              "created": {"sample_order_no": "YP0000000002"}}
    b.finish(job["id"], text=json.dumps(record, ensure_ascii=False))
    packet = b.prm.store.packet(order["id"])
    assert (packet["status"], packet["outcome"]) == ("sent", "nothing_sent")
    assert b.prm.send_approved() == 0 and b.texts == before            # (nothing from the order, anywhere)
    tick(b)
    [task] = [t for t in b.prm.store.tasks() if t.get("packet_id") == order["id"]]
    assert task["state"] == "done"
    [ship] = ships(b)
    assert ship["chat_id"] == GROUP and ship["text"] == SHIP_TEXT and ship["status"] == PENDING
    assert ship["meta"]["hold"] == D.SHIP_HELD and debt(b, agent(b)["id"]) is None
