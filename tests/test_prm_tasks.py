"""「做事」这一段 (PRM_TASKS off / shadow / on, 2026-11-26; src/prm/tasks.py and its hooks in the PRM service, the draft
notice, 说了「稍等」以后没下文, the admin's answers).

Measured on four weeks of production: 156 drafts and zero platform actions; after 「好的稍等~」 a person did every one of the
56 real jobs by hand.  With the switch on, a narrow judgement (the worker's ``task_spot``) spots her request, a sample
order's task is prepared by the worker (``task_prepare``) to a previewed draft waiting for 「执行」 or to one exact question.
Here the relay and the PRM service are real (test_prm's Bot: a fake WeChat records every message the bot sends); the
worker's answers are written by hand in the shapes tests/test_prm_tasks_worker.py proves the real worker gives.  Every
name, account, code, address and line here is made up.

What these cannot prove: the real WeChat reading the lines (the same ``_take`` hooks every draft goes through), DeepSeek's
own answers (replay.md), the real 聚水潭 preview of an order.
"""

import io
import json
import subprocess
import sys
import time
import types
from pathlib import Path

import pytest

from test_prm import ADMIN, CREATOR, Bot, Clock, config, draft

from platform_fakes import DY_ITEM2, DY_SKU2
from src.prm import platforms
from src.prm import tasks as ts
from src.prm import wechat_review as wr
from src.prm.service import SETTLE_SEC
from src.relay.service import job_meta

ROOT = Path(__file__).resolve().parents[1]
ACCOUNT = "test_daren_01"                     # her 抖音号 (made up)
CODE_A = "A7269901001A-F"
REC = {"name": "王小美", "phone": "〈手机1〉", "province": "广东省", "city": "佛山市", "district": "南海区",
       "address": "某某路100号1栋101", "line": "收件人 王小美"}
ADDRESS_LINE = "收件人 王小美 13812345678 广东省 佛山市 南海区 某某路100号1栋101"
SPOT = {"version": 1, "op": "task_spot", "ok": True, "why": "",
        "tasks": [{"kind": "sample_order", "who": "她", "asked": "要寄样", "quote": "能寄这顶吗"}]}


@pytest.fixture
def clock():
    return Clock(time.mktime((2026, 11, 26, 14, 0, 0, 0, 0, -1)))


def make(clock, tmp_path, mode="on", account=True, **prm):
    b = Bot(clock, tmp_path, prm_tasks=mode, prm_draft_context="on", **prm)
    b.prm.register(CREATOR, "小美", "测试达人")
    if account:
        party = b.prm.store.party_by_wxid(CREATOR)
        b.prm.store.add_creator_link(party["id"], ACCOUNT, platform="dy", source="register")
    return b


def stop(b):
    b.prm.stop()
    b.relay.stop()


def her(b, text, **kw):
    b.prm.handle(b.msg(text, **kw))


def deal(b):
    return b.prm.store.deal_of(b.prm.store.party_by_wxid(CREATOR, include_inactive=True)["id"])


def tick(b, secs=SETTLE_SEC + 2):
    b.clock.now += secs
    b.prm.tasks._last = 0.0
    b.prm.tick()


def admin(b):
    b.prm.boss_groups._told_at = 0.0
    b.prm.boss_groups.sweep()
    return [t for c, t in b.texts if c == ADMIN]


def take(b, op):
    """The worker takes the next job of ``op`` (her ordinary draft jobs before it answered as plain drafts)."""
    for _ in range(8):
        job = b.relay.next_job(0, ("prm",))
        assert job is not None, f"no {op} job"
        meta = job["meta"]
        if meta.get("op") == op:
            return job
        if meta.get("op") == ts.SPOT_OP:               # (a judgement that is not this step's point: nothing in its lines)
            b.finish(job["id"], text=json.dumps({**SPOT, "tasks": []}, ensure_ascii=False))
        else:
            b.finish(job["id"], draft(reply_draft="好的稍等~", message_kind="greeting"))
    raise AssertionError(op)


def answer_spot(b, tasks=None, ok=True):
    tick(b)
    job = take(b, ts.SPOT_OP)
    b.finish(job["id"], text=json.dumps({**SPOT, "ok": ok, **({"tasks": tasks} if tasks is not None else {})},
                                        ensure_ascii=False))
    return job


def preview_block(verdict="ready", held=False, codes=None, logistics="ZTO"):
    """A previewed jst.sample_order as the worker sends it back: its action (one SKU per hat, ``codes`` ``{code: qty}``
    or a list of codes, CODE_A alone by default) and the 聚水潭 preview step whose own JSON (``goods[].skus[]``:
    ``itemCode``, ``qty``) says what the order makes (2026-12-01: the ready notice checks its hats against it)."""
    codes = dict.fromkeys(codes, 1) if isinstance(codes, (list, tuple)) else dict(codes or {CODE_A: 1})
    skus = [{"sku_id": DY_SKU2 if n == 0 else f"41000000000000{n:05d}", "qty": q} for n, q in enumerate(codes.values())]
    action = platforms.check_action({"action": "jst.sample_order", "shop": "dy", "creator_platform": "dy",
                                     "creator_account": ACCOUNT, "logistics": logistics,
                                     "items": [{"item_id": DY_ITEM2, "skus": skus}],
                                     "receiver": {k: REC[k] for k in platforms.RECEIVER_KEYS}},
                                    limits=platforms.FORM_LIMITS)
    raw = {"command": "sample-create", "outcome": "PREVIEW",
           "goods": [{"productId": DY_ITEM2, "title": "测试药盒帽",
                      "skus": [{"itemCode": c, "shopSkuId": s["sku_id"], "qty": q}
                               for (c, q), s in zip(codes.items(), skus)]}]}
    step = {"name": "preview", "label": "聚水潭 · 预览寄样单", "execute": False, "command": "", "exit_code": 0,
            "seconds": 1.0, "verdict": verdict, "outcome": "", "problems": [], "facts": [],
            "raw": json.dumps(raw, ensure_ascii=False)}
    return {"version": 1, "action": action, "requested": None, "verdict": verdict,
            "problems": [] if verdict == "ready" else ["A7269901001B-F 对图没把握：先核对再建"],
            "facts": [{"label": "收货", "value": "广东省 佛山市"}], "steps": [step], "run": {"steps": ["create"]},
            "catalog": {"synced_at": 1761400000.0, "title": "测试药盒帽"}, "previewed_at": 1761400000.0}


def prepared(job, *, gaps=(), draft_block=None, account="deal", items=None, candidates=(), unresolved=(),
             receiver=REC, ask_her="", searched=(), offline="", lost=0, couriers=None, courier=""):
    acct = {"platform": "DY", "account": ACCOUNT, "uid": "", "source": account} if account else None
    answer = {"version": 1, "op": ts.PREPARE_OP, "task": job["meta"]["task"]["id"],
              "fields": {"receiver": receiver, "same_address": False, "colours": [], "all_colours": False,
                         "picks_text": [], "exclude": [], "accounts": [], "offline": {}, "courier": courier,
                         "count": None},
              "extracted": True, "account": acct, "candidates": list(candidates), "account_why": "",
              "searched": list(searched),
              "items": items if items is not None else [{"no": 1, "code": CODE_A, "style": "A7269901001",
                                                         "how": "对图有把握", "colour": "index", "held": False,
                                                         "picture": "图片-1.jpg", "colour_name": "米白"}],
              "unresolved": list(unresolved), "lost": lost, "gaps": list(gaps), "notes": [], "receiver_missing": [],
              "ask_her": ask_her, "offline": offline, "titles": {}, "draft": None,
              **({"couriers": list(couriers)} if couriers is not None else {})}     # (a worker of 2026-12-01 on)
    if draft_block is not None:
        answer["draft"] = {"intent": "「做事」任务", "slots": {}, "stage_proposal": "", "message_kind": "other",
                           "reply_draft": "谢谢老师～已经给老师安排上啦，审核后尽快安排寄出，寄出后第一时间把物流单号发您～",
                           "attachments_to_send": [], "attachments_named": [], "needs_attention": False,
                           "reason": "", "platform": draft_block, "draft_context": {"v": 3, "gated": True}}
    return answer


def answer_prepare(b, **kw):
    tick(b, ts.ANSWER_SETTLE_SEC + 1)              # (2026-12-01: past an answer's settle time too)
    job = take(b, ts.PREPARE_OP)
    b.finish(job["id"], text=json.dumps(prepared(job, **kw), ensure_ascii=False))
    return job


def opened(b, text="老师能寄这顶吗"):
    her(b, text)
    answer_spot(b)
    [task] = b.prm.store.tasks()
    return task


def ready(b):
    task = opened(b)
    her(b, ADDRESS_LINE)
    answer_prepare(b, draft_block=preview_block())
    return b.prm.store.task(task["id"])


def ready_notices(b):
    """The admin's ready-order notices (2026-11-28: compact; their first line 「…<称呼>的寄样单：N 顶 · …」)."""
    return [t for t in admin(b) if "的寄样单：" in t.split("\n")[0]]


# ── off: nothing of it ───────────────────────────────────────────────────────────────────────────────────────

def test_the_switch_reads_off_shadow_on_and_stays_off_without_its_needs():
    from src.config import BotConfig, _validate_config, load_config
    import os
    from unittest.mock import patch
    assert BotConfig().prm_tasks == "off"
    for env, want in (({}, "off"), ({"PRM_TASKS": "shadow"}, "shadow"), ({"PRM_TASKS": "on"}, "on"),
                      ({"PRM_TASKS": "yes"}, "on"), ({"PRM_TASKS": "0"}, "off")):
        with patch.dict(os.environ, env, clear=True):
            assert load_config().prm_tasks == want, env
    _validate_config({"prm_tasks": "shadow"})
    with pytest.raises(RuntimeError, match="PRM_TASKS must be off, shadow or on"):
        _validate_config({"prm_tasks": "maybe"})
    on = dict(prm_tasks="on", prm_draft_context="on")
    assert ts.mode_of(types.SimpleNamespace(**on)) == "on"
    assert ts.mode_of(types.SimpleNamespace(**{**on, "prm_tasks": "shadow"})) == "shadow"
    assert ts.mode_of(types.SimpleNamespace(**{**on, "wechat_backend": "edge"})) == "off"
    assert ts.mode_of(types.SimpleNamespace(**{**on, "prm_copilot": "off"})) == "off"
    assert ts.mode_of(types.SimpleNamespace(prm_tasks="on")) == "off"           # (no photo gate: off)
    assert ts.mode_of(types.SimpleNamespace()) == "off"


def test_the_setting_is_an_enum_right_after_the_account_find_one():
    from src.web import advanced_config as adv
    keys = [f["key"] for g in adv.GROUPS for f in g["fields"]]
    # (2026-12-02: 达人资料卡's PRM_ACCOUNT_CARD sits between them, after 主页短链接认号's PRM_LINK_RESOLVE, which is
    # right after PRM_ACCOUNT_FIND)
    assert (keys.index("PRM_TASKS") == keys.index("PRM_ACCOUNT_CARD") + 1 == keys.index("PRM_LINK_RESOLVE") + 2
            == keys.index("PRM_ACCOUNT_FIND") + 3)
    field = adv.FIELDS["PRM_TASKS"]
    assert (field["type"], field["options"], field["default"]) == ("enum", ["off", "shadow", "on"], "off")
    assert field["platform"] == adv.WCDB_ONLY
    assert [r["key"] for r in field["requires"]] == ["PRM_COPILOT", "PRM_DRAFT_CONTEXT"]
    for said in ("试运行", "（试运行）", "试运行不执行，请照常手动建单", "执行 N", "任务 T", "最后 4 位", "省市",
                 '"tasks": {"enabled": true}'):
        assert said in field["help"], said
    assert adv.check_value("PRM_TASKS", "maybe") and not adv.check_value("PRM_TASKS", "shadow")
    assert adv.validate_updates({"PRM_TASKS": "shadow"}, {}) == {}


def test_off_keeps_nothing_queues_nothing_and_her_draft_job_is_as_before(clock, tmp_path):
    b = make(clock, tmp_path, mode="off")
    try:
        assert b.prm.tasks.mode == "off" and not b.prm.tasks.on
        her(b, "老师能寄这顶吗")
        her(b, ADDRESS_LINE)
        tick(b, 60)
        jobs = [{**j, "meta": job_meta(j)} for j in b.relay.store.list_jobs(limit=50)]
        assert [j["meta"].get("op") for j in jobs if str(j["meta"].get("op") or "").startswith("task")] == []
        assert all(ts.NOTE_KEY not in j["meta"] for j in jobs)
        assert b.prm.store.meta_value(ts.STATE) in (None, "")
        assert b.prm.store.tasks() == []
        assert b.prm.tasks.owed_point(deal(b)["id"]) == ""
        assert b.prm.wechat_review.task_answers is None
        assert b.prm.tasks.admin_command("任务 1 不办", None) is None
    finally:
        stop(b)


def _old(path: str, name: str):
    """A module of c0376f6 (git), its relative imports the package's modules now; None when git cannot give it."""
    try:
        source = subprocess.run(["git", "show", f"c0376f6:{path}"], cwd=ROOT, capture_output=True, text=True,
                                timeout=30, check=True).stdout
    except (OSError, subprocess.SubprocessError):
        return None
    module = types.ModuleType(name)
    module.__package__ = "src.prm"
    module.__file__ = str(ROOT / path)
    sys.modules[name] = module
    exec(compile(source, str(ROOT / path), "exec"), module.__dict__)
    return module


def test_off_every_draft_job_notice_and_reminder_is_byte_identical_to_c0376f6(clock, tmp_path):
    """The same conversation through c0376f6's PrmService (git) and this one, the switch off: every job the relay holds
    (its text and meta), every packet, every line to WeChat are the same; and a draft's notification and a 没下文 reminder
    are word for word c0376f6's."""
    old_service = _old("src/prm/service.py", "src.prm.old_service_c0376f6")
    if old_service is None:
        pytest.skip("git cannot give c0376f6's modules")
    from src.prm.store import PrmStore
    from src.relay.service import ClaudeRelay
    from src.relay.store import RelayStore
    from test_prm import config as relay_config

    def run(service_class):
        c = Clock(clock.now)
        texts = []
        relay = ClaudeRelay(relay_config(), store=RelayStore(":memory:"), clock=c, files_dir=tmp_path / "relay",
                            send=lambda chat, t: True)
        prm = service_class(relay_config(prm_owed_tell="on", prm_wechat_review="on"), relay, store=PrmStore(":memory:"),
                            clock=c, send=lambda chat, t: texts.append((chat, t)) or True, send_file=None)
        prm.register(CREATOR, "小美", "测试达人")
        out = []
        for line in ("老师能寄这顶吗", ADDRESS_LINE):
            prm.handle({"message_id": f"m{len(out)}", "chat_id": CREATOR, "sender_id": CREATOR, "sender_name": "小美",
                        "content": line, "msg_type": 1, "is_group": False, "timestamp": c.now})
            c.now += 30
        c.now += SETTLE_SEC + 1
        prm.tick()
        job = relay.next_job(0, ("prm",))
        out.append((job["text"], json.dumps(job_meta(job), ensure_ascii=False, sort_keys=True)))
        assert relay.finish(job["id"], {"ok": True, "text": json.dumps(draft(reply_draft="好的稍等~我确认一下马上回您",
                                                                              message_kind="greeting"),
                                                                        ensure_ascii=False), "duration_s": 1})
        relay.tick()
        for _ in range(3):
            c.now += 25 * 60
            prm.tick()
        out += [(p["text"], p["status"], json.dumps(p["meta"], sort_keys=True)) for p in prm.store.packets()]
        prm.stop()
        relay.stop()
        return out, texts

    from src.prm.service import PrmService
    new, new_texts = run(PrmService)
    old, old_texts = run(old_service.PrmService)
    assert new == old
    assert new_texts == old_texts and any("#" in t for _, t in new_texts)     # (the draft notice came, the same)


# ── the spot ──────────────────────────────────────────────────────────────────────────────────────────────────

def test_the_names_of_a_preparation_start_with_the_groups_nickname_as_written_and_keep_her_call(clock, tmp_path):
    """2026-12-04: a group 「<牌子>✖️mumu.qq」 gives 「mumu.qq」 before its pieces; her 称呼 still has room (five names); the
    boss's profile links only with PRM_ACCOUNT_FIND on (tests/test_prm_boss_link.py: on)."""
    chat = "400000001@chatroom"
    b = make(clock, tmp_path, account=False, prm_friend_add_brand="测试品牌")
    try:
        party = b.prm.store.party_by_wxid(CREATOR)
        b.prm.store.add_boss_group(chat, name="测试品牌✖️mumu.qq", found_at=clock.now, state="linked",
                                   members=[{"wxid": CREATOR, "name": "小美"}], boss=[])
        b.prm.store.update_boss_group(chat, clock.now, party_id=party["id"], deal_id=deal(b)["id"])
        assert b.prm.tasks._names(deal(b), party) == ["mumu.qq", "mumu qq", "mumu", "qq", "小美"]
        assert b.prm.account_find.on is False and b.prm.tasks._boss_links(deal(b)["id"]) == []
        assert ts.SOURCE_WORDS["boss_link"] == "老板在群里发的主页链接（编号和聚水潭里这个号的 UID 一样）"
    finally:
        stop(b)


def test_a_spotted_request_opens_one_task_with_who_and_the_window(clock, tmp_path):
    b = make(clock, tmp_path)
    try:
        her(b, "老师好")
        b.clock.now += 120
        her(b, "老师能寄这顶吗")
        job = answer_spot(b)
        assert "party_id" not in job["meta"] and "deal_id" not in job["meta"]
        assert [x["new"] for x in job["meta"]["lines"]] == [True, True]
        [task] = b.prm.store.tasks()
        assert (task["kind"], task["opened_by"], task["state"], task["chat_id"]) == ("sample_order", "her", "open",
                                                                                    CREATOR)
        assert task["window_from"] == pytest.approx(clock.now - 9 - 2 - 120 - ts.WINDOW_SEC, abs=30)
        assert [x["text"] for x in task["lines"]][-1] == "老师能寄这顶吗"
        her(b, "两顶都要")
        answer_spot(b)
        assert len(b.prm.store.tasks()) == 1                                  # (one live task a deal and kind)
    finally:
        stop(b)


def test_a_receipt_within_ten_days_of_a_shipped_order_is_no_sample_request(clock, tmp_path):
    b = make(clock, tmp_path)
    try:
        b.prm.store._conn.execute("INSERT INTO shipments (deal_id, carrier, waybill, status, created_at, updated_at)"
                                  " VALUES (?, '中通', 'ZT0000000001', 'signed', ?, ?)",
                                  (deal(b)["id"], clock.now - 3 * 86400, clock.now - 3 * 86400))
        b.prm.store._conn.commit()
        her(b, "收样 5 顶都到了")
        answer_spot(b)
        assert b.prm.store.tasks() == []
        her(b, "收到了，能再寄一顶黑色吗")
        answer_spot(b)
        assert len(b.prm.store.tasks()) == 1                                  # (再寄: a request after all)
    finally:
        stop(b)


def test_shadow_never_touches_the_drafting_job_and_on_adds_the_note_key(clock, tmp_path):
    for mode in ("shadow", "on"):
        b = make(clock, tmp_path / mode, mode=mode)
        try:
            her(b, "老师能寄这顶吗")
            tick(b)
            job = b.relay.next_job(0, ("prm",))
            meta = job["meta"]
            assert (ts.NOTE_KEY in meta) is (mode == "on")
        finally:
            stop(b)


def test_on_the_drafting_answers_task_is_a_second_vote(clock, tmp_path):
    b = make(clock, tmp_path)
    try:
        her(b, "老师能寄这顶吗")
        tick(b)
        job = b.relay.next_job(0, ("prm",))
        assert job["meta"].get(ts.NOTE_KEY) is True
        b.finish(job["id"], draft(reply_draft="好的稍等~", task={"kind": "sample_order", "who": "她", "saw": "要寄这顶",
                                                                    "missing": ["receiver"]}))
        [task] = b.prm.store.tasks()
        assert task["kind"] == "sample_order"
        assert b.prm.store.events(task["deal_id"], kinds=("task_open",))[0]["detail"]["by"] == "draft"
    finally:
        stop(b)


def test_lines_she_writes_in_a_takeover_join_the_task_and_nothing_is_drafted_or_sent(clock, tmp_path):
    b = make(clock, tmp_path)
    try:
        task = opened(b)
        answer_prepare(b, gaps=["receiver"], ask_her="", draft_block=None)
        b.prm.deal_action("mode", {"deal_id": deal(b)["id"], "mode": "human"})
        sent = list(b.texts)
        her(b, ADDRESS_LINE)
        row = b.prm.store.task(task["id"])
        assert row["lines"][-1]["text"].startswith("收件人 王小美 〈手机") and "13812345678" not in json.dumps(row)
        tick(b)
        prep = take(b, ts.PREPARE_OP)                                          # (prepared again from D1)
        assert prep["meta"]["lines"][-1]["text"] == row["lines"][-1]["text"]
        assert [t for c, t in b.texts if c == CREATOR] == [t for c, t in sent if c == CREATOR]
        drafts = [j for j in b.relay.store.list_jobs(limit=50) if j["chat_id"] == CREATOR and j["status"] == "pending"]
        assert drafts == []                                                    # (no draft of hers while a person has it)
    finally:
        stop(b)


# ── a prepared order ──────────────────────────────────────────────────────────────────────────────────────────

def test_a_prepared_order_waits_in_review_and_its_notice_has_the_tasks_lines(clock, tmp_path):
    b = make(clock, tmp_path, prm_wechat_review="on")
    try:
        task = ready(b)
        assert task["state"] == "ready"
        packet = b.prm.store.packet(task["packet_id"])
        assert (packet["status"], packet["job_id"], packet["tool"]) == ("pending", None, "jst.sample_order")
        tick(b, 5)
        [notice] = [t for t in admin(b) if t.startswith(f"#{packet['id']}")]
        # (compact, 2026-11-28: 「#N 草稿」 first, the order in one line, the hats by style, the reply, the commands)
        assert notice.splitlines() == [
            f"#{packet['id']} 草稿 · 小美的寄样单：1 顶 · 抖音 …{ACCOUNT[-4:]} · 中通 · 佛山",
            "· A7269901001：A-F 米白",
            "· 颜色是照她的图认的，A7269901001 寄了 1 色：要加颜色回「任务 1 加 编码」",
            "· 建好以后发给她：「谢谢老师～已经给老师安排上啦，审核后尽快安排寄出，寄出后第一时间把物流单号发您～」",
            f"回「执行 {packet['id']}」建单（或者引用这条回「执行」）｜2 不发"]
        assert "某某路" not in notice and "13812345678" not in notice and ACCOUNT not in notice
        quoted = {**b.msg("执行", chat=ADMIN, msg_type=49), "sender_id": ADMIN, "quoted_content": notice}
        matched, reply, _ = b.prm.wechat_review.answer(quoted)
        assert matched and b.prm.store.packet(packet["id"])["status"] == "executing", reply   # (the existing 「执行」)
        tick(b, 6)
        assert b.prm.store.task(task["id"])["state"] == "executing"
    finally:
        stop(b)


def test_without_the_wechat_review_one_line_says_it_waits_in_the_console(clock, tmp_path):
    b = make(clock, tmp_path)
    try:
        task = ready(b)
        [line] = ready_notices(b)
        assert line.splitlines()[0] == f"#{task['packet_id']} 小美的寄样单：1 顶 · 抖音 …{ACCOUNT[-4:]} · 中通 · 佛山"
        assert "· 建好以后发给她：「谢谢老师～已经给老师安排上啦，审核后尽快安排寄出，寄出后第一时间把物流单号发您～」" in line
        assert line.splitlines()[-1] == f"在控制台「待审批」里看对图单、批准并执行 #{task['packet_id']}"
    finally:
        stop(b)


def test_not_sending_it_drops_the_task(clock, tmp_path):
    b = make(clock, tmp_path)
    try:
        task = ready(b)
        assert b.prm.decide(task["packet_id"], "drop")["ok"]
        tick(b, 6)
        assert b.prm.store.task(task["id"])["state"] == "dropped"
    finally:
        stop(b)


def test_an_operators_own_ok_neither_closes_the_task_nor_supersedes_its_draft(clock, tmp_path):
    b = make(clock, tmp_path)
    try:
        task = ready(b)
        b.prm.on_own_message({"message_id": "own-1", "chat_id": CREATOR, "sender_id": "wxid_bot", "sender_name": "我",
                              "content": "好的", "msg_type": 1, "is_group": False, "timestamp": b.clock.now})
        assert deal(b)["mode"] == "human"                                      # (an operator's line: a takeover)
        tick(b, 6)
        assert b.prm.store.packet(task["packet_id"])["status"] == "pending"
        assert b.prm.store.task(task["id"])["state"] == "ready"
    finally:
        stop(b)


def test_a_thanks_never_prepares_a_ready_order_again_and_the_same_order_keeps_its_draft(clock, tmp_path):
    b = make(clock, tmp_path)
    try:
        task = ready(b)
        her(b, "谢谢老师")
        answer_spot(b, tasks=[])
        tick(b, 30)
        assert [j for j in b.relay.store.list_jobs(limit=50) if job_meta(j).get("op") == ts.PREPARE_OP
                and j["status"] == "pending"] == []
        her(b, "对了还是寄这顶")
        answer_spot(b)                                                        # (the same request: prepared again)
        answer_prepare(b, draft_block=preview_block())                       # (... to the same order)
        row = b.prm.store.task(task["id"])
        assert row["packet_id"] == task["packet_id"] and row["state"] == "ready"
        assert b.prm.store.packet(task["packet_id"])["status"] == "pending"
        assert len(ready_notices(b)) == 1
    finally:
        stop(b)


def test_her_later_line_prepares_again_and_the_order_keeps_its_number(clock, tmp_path):
    """Her later line changes the order (another address): the draft that waits keeps its number (2026-12-01, r2; before:
    「上一条 #N 作废了」 and a new number): the same packet takes the new order and preview, it is told again on its
    number (「第 2 次通知」, what changed first), and 「执行」 quoting the older notice runs nothing."""
    b = make(clock, tmp_path, prm_wechat_review="on")
    try:
        task = ready(b)
        number = task["packet_id"]
        tick(b, 5)
        [first] = [t for t in admin(b) if t.startswith(f"#{number} 草稿")]
        her(b, "地址改成 某某路200号")
        answer_spot(b)
        moved = preview_block()
        moved["action"] = {**moved["action"], "receiver": {**moved["action"]["receiver"], "address": "某某路200号"}}
        answer_prepare(b, draft_block=moved)
        row = b.prm.store.task(task["id"])
        packet = b.prm.store.packet(number)
        assert (row["packet_id"], row["state"], packet["status"]) == (number, "ready", "pending")
        assert packet["platform"]["action"]["receiver"]["address"] == "某某路200号"
        assert packet["platform"]["previews"] == 1 and "replaced" not in packet["meta"]["task"]
        assert packet["meta"]["task"]["redo"] == {"n": 1, "why": "她那边后来又说了话"}
        assert [p["id"] for p in b.prm.store.packets() if p["tool"] == "jst.sample_order"] == [number]
        events = [e for e in b.prm.store.events(task["deal_id"], kinds=("task_ready",))]
        assert any(e["detail"].get("again") is True and e["detail"]["packet"] == number for e in events)
        tick(b, 5)
        [again] = [t for t in admin(b) if t.startswith(f"#{number} 草稿（第 2 次通知）")]
        assert again.splitlines()[1] == (f"上一条 #{number} 的通知以后有变化：重新准备过了（她那边后来又说了话），下面是新的单。"
                                         "上一条作废了，请看这一条再回")
        matched, reply, _ = b.prm.wechat_review.answer(quoting(b, "执行", first))
        assert matched and reply == f"#{number} {wr.STALE_TEXT}" and b.prm.store.packet(number)["status"] == "pending"
        matched, reply, _ = b.prm.wechat_review.answer(quoting(b, "执行", again))
        assert matched and b.prm.store.packet(number)["status"] == "executing", reply
    finally:
        stop(b)


def test_a_preview_that_keeps_failing_ends_the_task_with_one_honest_line(clock, tmp_path):
    b = make(clock, tmp_path)
    try:
        task = opened(b)
        for _ in range(ts.MAX_ATTEMPTS):
            b.prm.tasks._load()["due"][str(task["id"])] = 0
            block = {**preview_block("blocked"), "problems": ["聚水潭登录失效"]}
            answer_prepare(b, draft_block=block)
        row = b.prm.store.task(task["id"])
        assert row["state"] == "ended" and row["close_why"] == "preview"
        lines = admin(b)
        [end] = [t for t in lines if "办不了" in t]
        assert end.startswith(f"任务 {task['id']} 小美的寄样我办不了：平台预览一直不过：聚水潭登录失效")
        assert end.splitlines()[-1] == "这件事交给你了：回她请直接在微信里回（不用回我）"
    finally:
        stop(b)


def test_a_week_old_order_of_hers_makes_the_notice_say_it_is_one_more(clock, tmp_path):
    b = make(clock, tmp_path)
    try:
        b.prm.store._conn.execute("INSERT INTO shipments (deal_id, carrier, waybill, status, created_at, updated_at)"
                                  " VALUES (?, '中通', 'ZT0000000001', 'shipped', ?, ?)",
                                  (deal(b)["id"], clock.now - 3 * 86400, clock.now - 3 * 86400))
        b.prm.store._conn.commit()
        task = ready(b)
        packet = b.prm.store.packet(task["packet_id"])
        day = time.strftime("%m-%d", time.localtime(clock.now - 3 * 86400))
        assert f"注意：她 {day} 已经寄过一单，这是加寄" in packet["meta"]["task"]["lines"]
    finally:
        stop(b)


# ── shadow ────────────────────────────────────────────────────────────────────────────────────────────────────

def test_shadow_puts_no_draft_in_review_and_execute_on_its_notice_is_refused(clock, tmp_path):
    b = make(clock, tmp_path, mode="shadow", prm_wechat_review="on")
    try:
        task = ready(b)
        assert task["state"] == "ready" and task["packet_id"] is None
        assert [p for p in b.prm.store.packets() if p["tool"] == "jst.sample_order"] == []
        [line] = ready_notices(b)
        assert line.splitlines()[0] == f"（试运行）任务 {task['id']} 小美的寄样单：1 顶 · 抖音 …{ACCOUNT[-4:]} · 中通 · 佛山"
        assert line.splitlines()[-1] == ts.TRIAL_READY and "· 聚水潭预览：预览通过" in line.splitlines()
        quoted = {**b.msg("执行", chat=ADMIN), "sender_id": ADMIN, "quoted_content": line}
        assert b.prm.wechat_review.answer(quoted) == (True, ts.TRIAL_EXECUTE, None)
        assert b.prm.tasks.admin_command(f"任务 {task['id']} 执行", {**b.msg(f"任务 {task['id']} 执行", chat=ADMIN),
                                                                     "sender_id": ADMIN})() == ts.TRIAL_EXECUTE
        assert [t for c, t in b.texts if c == CREATOR] == []                  # (nothing ever to her)
    finally:
        stop(b)


def test_shadow_tells_a_gap_to_the_admin_and_never_asks_her(clock, tmp_path):
    b = make(clock, tmp_path, mode="shadow")
    try:
        task = opened(b)
        answer_prepare(b, gaps=["receiver"], ask_her="好的老师～麻烦发一下收件人、手机和地址哈～")
        assert b.prm.store.packets() == [p for p in b.prm.store.packets() if p["tool"] != "message.send"
                                         or ts.ASK_KEY not in p["meta"]]
        [line] = [t for t in admin(b) if "还差" in t]
        assert line.startswith(f"（试运行）任务 {task['id']} 小美要寄样，还差收件信息（要她答）")
        assert "正式开着时会起草一句问她：「好的老师～麻烦发一下收件人、手机和地址哈～」" in line
    finally:
        stop(b)


# ── gaps and the admin's answers ──────────────────────────────────────────────────────────────────────────────

def test_the_account_gap_lists_the_candidates_and_task_t_1_links_her_and_prepares_again(clock, tmp_path):
    b = make(clock, tmp_path, account=False)
    try:
        task = opened(b)
        cands = [{"platform": "DY", "account": "dy_mei_8821", "uid": "5100000000000088", "nickname": "小美", "fans": 12000},
                 {"platform": "XHS", "account": "xhs_mei_7731", "nickname": "小美", "fans": 800}]
        answer_prepare(b, gaps=["account"], account=None, candidates=cands, searched=["小美"])
        [line] = [t for t in admin(b) if "只差她的平台号" in t]
        rows = line.splitlines()
        assert rows[0] == f"任务 {task['id']} 小美要寄样，只差她的平台号"
        assert "· 在聚水潭按「小美」查了：有 2 位：" in rows
        assert "· 1. 抖音号 …8821（小美，粉丝 12000）" in rows and "dy_mei_8821" not in line
        assert f"回「任务 {task['id']} 1」：就是第 1 位" in rows
        assert f"回「任务 {task['id']} 不办」：这件事不办了" in rows
        msg = {**b.msg(f"任务 {task['id']} 1", chat=ADMIN), "sender_id": ADMIN}
        reply = b.prm.tasks.admin_command(msg["content"], msg)()
        assert reply.startswith(f"好的，任务 {task['id']} 用第 1 位（抖音号 …8821）")
        [link] = [l for l in b.prm.store.creator_links(task["party_id"]) if l["source"] == ts.SOURCE]
        assert (link["account"], link["uid"], link["confirmed_by"]) == ("dy_mei_8821", "5100000000000088", "admin")
        prep = next_prep(b)
        assert prep["meta"]["answered"]["candidate"]["account"] == "dy_mei_8821"
        assert any(a["account"] == "dy_mei_8821" for a in prep["meta"]["deal_accounts"])
    finally:
        stop(b)


def test_a_number_the_admin_types_is_checked_by_the_next_preparation(clock, tmp_path):
    b = make(clock, tmp_path, account=False)
    try:
        task = opened(b)
        answer_prepare(b, gaps=["account"], account=None)
        msg = {**b.msg(f"任务 {task['id']} 小红书 xm_test_0427", chat=ADMIN), "sender_id": ADMIN}
        assert b.prm.tasks.admin_command(msg["content"], msg)() == (
            f"好的，任务 {task['id']} 用小红书 …0427（我在聚水潭核一下）" + ts.AGAIN_SOON.format(sec=ts.ANSWER_SETTLE_SEC))
        tick(b)
        assert pending_preps(b) == []                   # (2026-12-01: more answers may come within the settle time)
        tick(b, ts.ANSWER_SETTLE_SEC)
        prep = take(b, ts.PREPARE_OP)
        assert prep["meta"]["answered"]["account"] == {"kind": "xhs", "no": "xm_test_0427"}
    finally:
        stop(b)


def test_while_account_find_asks_about_her_the_task_asks_nothing_of_its_own(clock, tmp_path):
    b = make(clock, tmp_path, account=False, prm_account_find="on")
    try:
        task = opened(b)
        finder = b.prm.account_find
        with finder._lock:
            state = finder._load()
            state["questions"]["1"] = {"deal": task["deal_id"], "c": {"platform": "DY", "account": "x"},
                                       "state": "open", "at": clock.now, "first": 1, "how": {}}
            finder._save()
        assert finder.busy(task["deal_id"])
        answer_prepare(b, gaps=["account"], account=None)
        assert [t for t in admin(b) if "只差她的平台号" in t] == []
        assert b.prm.store.task(task["id"])["state"] == "waiting_admin"
    finally:
        stop(b)


def test_the_candidates_a_task_asks_about_are_never_asked_again_by_account_find(clock, tmp_path):
    b = make(clock, tmp_path, account=False, prm_account_find="on")
    try:
        task = opened(b)
        cands = [{"platform": "DY", "account": "dy_mei_8821", "nickname": "小美"}]
        answer_prepare(b, gaps=["account"], account=None, candidates=cands, searched=["小美"])
        admin(b)
        entry = b.prm.account_find._entry(task["deal_id"])
        assert "DY:dy_mei_8821" in entry["asked"]
    finally:
        stop(b)


def test_unsure_hats_get_a_question_and_the_admin_names_a_code_or_drops_one(clock, tmp_path):
    b = make(clock, tmp_path)
    try:
        task = opened(b)
        answer_prepare(b, gaps=["pictures"], items=[],
                       unresolved=[{"no": 1, "picture": "图片-1.jpg", "top": [
                           {"style": "A7269901002", "name": "测试药盒帽二"}, {"style": "A7269901001", "name": "测试药盒帽"}]}])
        [line] = [t for t in admin(b) if "认不准" in t]
        assert line.splitlines()[0] == f"任务 {task['id']} 小美要寄 1 顶，1 顶我认不准，别的都准备好了"
        assert "· 第 1 顶：她的第 1 张图，像 A7269901002「测试药盒帽二」，也像 A7269901001「测试药盒帽」" in line
        quoted = {**b.msg("1 A7269901002A-F", chat=ADMIN), "sender_id": ADMIN, "quoted_content": line}
        assert b.prm.tasks.quoted(quoted) == (f"好的，任务 {task['id']} 第 1 顶用 A7269901002A-F"
                                              + ts.AGAIN_SOON.format(sec=ts.ANSWER_SETTLE_SEC))
        assert [r["code"] for r in b.prm.store.photo_confirmations(task["deal_id"])] == ["A7269901002A-F"]
        assert b.prm.tasks.admin_command(f"任务 {task['id']} 去掉 2", None)() == f"好的，任务 {task['id']} 第 2 顶不寄了"
        tick(b, ts.ANSWER_SETTLE_SEC + 1)
        prep = take(b, ts.PREPARE_OP)
        assert prep["meta"]["answered"] == {"codes": {"1": ["A7269901002A-F"]}, "drop": [2]}   # (a list since 11-27)
    finally:
        stop(b)


def test_a_lost_picture_and_task_t_ok(clock, tmp_path):
    b = make(clock, tmp_path)
    try:
        task = opened(b)
        answer_prepare(b, gaps=["picture_lost"], items=[], lost=2)
        [line] = [t for t in admin(b) if "没到电脑上" in t]
        assert line.splitlines()[0] == f"任务 {task['id']} 小美发的 2 张图没到电脑上，认不了款"
        assert f"回「任务 {task['id']} 好了」：你在电脑微信里点开过那几张图了，我再认一次" in line
        assert b.prm.tasks.admin_command(f"任务 {task['id']} 好了", None)() == f"好的，任务 {task['id']} 我再认一次图"
    finally:
        stop(b)


def test_she_is_asked_one_line_by_an_ordinary_draft_that_waits_for_a_person(clock, tmp_path):
    b = make(clock, tmp_path)
    try:
        task = opened(b)
        answer_prepare(b, gaps=["receiver"], ask_her="好的老师～麻烦发一下收件人、手机和地址哈～")
        row = b.prm.store.task(task["id"])
        packet = b.prm.store.packet(row["packet_id"])
        assert (packet["status"], packet["text"], packet["chat_id"]) == ("pending", "好的老师～麻烦发一下收件人、手机和地址哈～",
                                                                          CREATOR)
        assert row["state"] == "waiting_creator"
        tick(b, 600)
        assert not any("麻烦发一下" in t for c, t in b.texts if c == CREATOR)  # (nothing goes out by itself)
        assert b.prm.store.packet(row["packet_id"])["status"] == "pending"
    finally:
        stop(b)


def test_the_answers_parse_only_their_shapes():
    assert ts.parse_answer("任务 12 1") == ("pick", 12, ("1",))
    assert ts.parse_answer("任务12 小红书 xm_test_0427。") == ("given", 12, ("小红书", "xm_test_0427"))
    assert ts.parse_answer("任务 12 抖音 dy_1234") == ("given", 12, ("抖音", "dy_1234"))
    assert ts.parse_answer("任务 12 不办！") == ("word", 12, ("不办",))
    assert ts.parse_answer("任务 12 去掉 3") == ("drop", 12, ("3",))
    assert ts.parse_answer("任务 12 2 A7269901002A-F") == ("code", 12, ("2", "A7269901002A-F"))
    for no in ("任务 12", "任务 12 1？", "任务 12 不办…", "任务 12 1\n谢谢", "任务", "任务 12 线下吗", "1", "是 1", "是她 1",
               "是这个号 1", "选 1", "执行 12", "不发 12"):
        assert ts.parse_answer(no) is None, no


def test_not_doing_it_drops_the_waiting_draft_and_closes_the_task(clock, tmp_path):
    b = make(clock, tmp_path)
    try:
        task = ready(b)
        assert b.prm.tasks.admin_command(f"任务 {task['id']} 不办", None)() == f"好的，任务 {task['id']} 不办了"
        assert b.prm.store.packet(task["packet_id"])["status"] == "dropped"
        assert b.prm.store.task(task["id"])["state"] == "dropped"
        assert b.prm.tasks.admin_command(f"任务 {task['id']} 1", None)() == f"任务 {task['id']} 已经结束了"
    finally:
        stop(b)


# ── a hand-made order, 48 hours, 没下文, an old worker, a restart ─────────────────────────────────────────────

def test_an_order_made_by_hand_closes_the_task_attaches_it_and_drops_the_draft(clock, tmp_path):
    b = make(clock, tmp_path)
    try:
        task = ready(b)
        b.prm.store.add_hand_sample("YP2611260000123", platform="DY", account=ACCOUNT, nickname="测试达人",
                                    applied_at=clock.now, status="INIT", state="waiting", now=clock.now)
        info = {"daren": {"platform": "DY", "platform_no": ACCOUNT}, "applied_at": clock.now, "status": "INIT",
                "items": [{"code": CODE_A}, {"code": "A7269901001B-F"}]}
        b.prm.tasks.hand_order("YP2611260000123", info, {"keys": {}}, clock.now)
        row = b.prm.store.task(task["id"])
        assert row["state"] == "done_by_hand"
        assert b.prm.store.hand_sample("YP2611260000123")["deal_id"] == task["deal_id"]
        assert b.prm.store.packet(task["packet_id"])["status"] == "dropped"
        [line] = [t for t in admin(b) if "你已经在聚水潭建好了" in t]
        assert line == (f"任务 {task['id']} 小美的寄样单你已经在聚水潭建好了（{time.strftime('%m-%d %H:%M', time.localtime(clock.now))}"
                        "，2 顶），我把它挂到她的合作单上了，发货通知照常")
        assert "YP2611260000123" not in line
    finally:
        stop(b)


def test_an_order_made_before_she_asked_is_not_this_tasks(clock, tmp_path):
    b = make(clock, tmp_path)
    try:
        task = ready(b)
        info = {"daren": {"platform": "DY", "platform_no": ACCOUNT}, "applied_at": clock.now - 86400, "status": "SENT"}
        b.prm.tasks.hand_order("YP2611250000001", info, {"keys": {}}, clock.now)
        assert b.prm.store.task(task["id"])["state"] == "ready"
    finally:
        stop(b)


def test_48_hours_without_an_answer_end_the_task_once_and_owed_tell_still_reminds(clock, tmp_path):
    b = make(clock, tmp_path, prm_owed_tell="on")
    try:
        task = opened(b)
        answer_prepare(b, gaps=["account"], account=None)
        assert b.prm.tasks.owed_point(task["deal_id"]) == f"任务 {task['id']} 在准备：差她的平台号"
        tick(b, ts.END_SEC + 60)
        row = b.prm.store.task(task["id"])
        assert row["state"] == "ended"
        ends = [t for t in admin(b) if "办不了" in t]
        assert len(ends) == 1 and ends[0].startswith(f"任务 {task['id']} 小美的寄样我办不了：48 小时没等到你的回答")
        tick(b, 600)
        assert len([t for t in admin(b) if "办不了" in t]) == 1
        assert b.prm.tasks.owed_point(task["deal_id"]) == ""
    finally:
        stop(b)


def test_an_older_worker_pauses_every_task_job_for_an_hour(clock, tmp_path):
    b = make(clock, tmp_path)
    try:
        her(b, "老师能寄这顶吗")
        tick(b)
        job = take(b, ts.SPOT_OP)
        b.finish(job["id"], ok=False, text="任务里没有达人编号")
        assert b.prm.tasks.status()["pause"] >= clock.now + ts.PAUSE_SEC - 5
        her(b, "在吗")
        tick(b)
        tick(b, 600)
        jobs = [j for j in b.relay.store.list_jobs(limit=50) if job_meta(j).get("op") == ts.SPOT_OP]
        assert len(jobs) == 1
        tick(b, ts.PAUSE_SEC)
        jobs = [j for j in b.relay.store.list_jobs(limit=50) if job_meta(j).get("op") == ts.SPOT_OP]
        assert len(jobs) == 2
    finally:
        stop(b)


def test_a_restart_in_the_middle_keeps_the_job_in_flight_and_its_answer_counts(clock, tmp_path):
    from src.prm.service import PrmService
    b = make(clock, tmp_path)
    try:
        her(b, "老师能寄这顶吗")
        tick(b)
        job = take(b, ts.SPOT_OP)
        store = b.prm.store
        b.prm.stop()
        b.prm = PrmService(types.SimpleNamespace(**{**vars(b.prm._config)}), b.relay, store=store, clock=clock,
                           send=b._send, send_file=None)
        b.finish(job["id"], text=json.dumps(SPOT, ensure_ascii=False))
        assert len(store.tasks()) == 1
    finally:
        stop(b)


# ── masking ───────────────────────────────────────────────────────────────────────────────────────────────────

def test_no_notice_holds_a_phone_an_address_or_a_whole_account(clock, tmp_path):
    b = make(clock, tmp_path, account=False)
    try:
        her(b, ADDRESS_LINE)
        task = opened(b)
        answer_prepare(b, gaps=["account"], account=None, candidates=[
            {"platform": "XHS", "account": "xhs_mei_7731", "uid": "5f0a1b2c3d4e5f6a7b8c9d0e", "nickname": "小美"}])
        b.prm.tasks._end(b.prm.store.task(task["id"]), "timeout_admin", clock.now)
        for line in admin(b):
            for bad in ("13812345678", "某某路", "xhs_mei_7731", "5f0a1b2c3d4e5f6a7b8c9d0e", "南海区"):
                assert bad not in line, (bad, line)
        for p in b.prm.store.packets():
            for word in ("库存", "没货", "缺货", "重拍", "补图", "更清楚", "！"):
                assert word not in p["text"], (word, p["text"])
    finally:
        stop(b)


def test_the_8_2_clean_up_drops_the_lines_and_fields(clock, tmp_path):
    b = make(clock, tmp_path)
    try:
        task = ready(b)
        assert b.prm.tasks.purge(task["deal_id"]) >= 1
        row = b.prm.store.task(task["id"])
        assert (row["lines"], row["fields"], row["account"], row["items"]) == ([], {}, {}, [])
        assert row["state"] == "ready"
    finally:
        stop(b)


def test_a_held_hat_of_a_prepared_order_is_confirmed_as_any_and_the_order_previewed_again(clock, tmp_path):
    """The existing gate, unchanged: a hat the worker held waits for 「对过图了」 (the console's, or 微信里「对过图 N」);
    the last one confirmed, the bot asks for the new preview itself, its job a platform preview of the same action."""
    b = make(clock, tmp_path)
    try:
        task = opened(b)
        her(b, ADDRESS_LINE)
        tick(b)
        job = take(b, ts.PREPARE_OP)
        answer = prepared(job, draft_block=preview_block("blocked"))
        answer["draft"].update(photo_held=["A7269901001B-F"], needs_attention=True)
        answer["items"][0].update(code="A7269901001B-F", held=True)
        b.finish(job["id"], text=json.dumps(answer, ensure_ascii=False))
        row = b.prm.store.task(task["id"])
        packet = b.prm.store.packet(row["packet_id"])
        assert packet["meta"]["photo_held"] == ["A7269901001B-F"] and packet["needs_attention"]
        assert packet["reason"] == ts.HELD_REASON
        assert packet["meta"]["task"]["colours"] == {"A7269901001B-F": "米白"}   # (the held hat's, for its notice)
        out = b.prm.photo_confirm(task["deal_id"], packet["id"], "A7269901001B-F")
        assert out["ok"] and out["repreview"], out
        again = take(b, "platform_preview")
        assert again["meta"]["action"] == packet["platform"]["action"]
        assert again["meta"]["audit"] is True                  # (its new preview plans the audit again: 2026-11-27)
    finally:
        stop(b)


def test_an_order_approved_meanwhile_is_never_prepared_a_second_time(clock, tmp_path):
    b = make(clock, tmp_path)
    try:
        task = ready(b)
        assert b.prm.store.move(task["packet_id"], ("pending",), "executing")
        b.prm.tasks._load()["due"][str(task["id"])] = 0
        b.prm.store.update_task(task["id"], clock.now, state="open")
        answer_prepare(b, draft_block=preview_block())
        assert [p["id"] for p in b.prm.store.packets() if p["tool"] == "jst.sample_order"] == [task["packet_id"]]
        assert b.prm.store.task(task["id"])["state"] == "executing"
    finally:
        stop(b)


def test_a_site_order_of_hers_closes_her_sample_task(clock, tmp_path):
    b = make(clock, tmp_path)
    try:
        task = ready(b)
        b.prm.tasks.site_order(task["deal_id"], clock.now)
        assert b.prm.store.task(task["id"])["state"] == "done"
        assert b.prm.store.packet(task["packet_id"])["status"] == "dropped"
    finally:
        stop(b)


# ── review 2026-11-26: retries without a loop, one notice a thing, a trial that ends, what is kept of a picture ──────

def _spots(b):
    return [j for j in b.relay.store.list_jobs(limit=80) if job_meta(j).get("op") == ts.SPOT_OP]


def _unread(why="HTTP 500"):
    return json.dumps({**SPOT, "ok": False, "tasks": [], "why": why}, ensure_ascii=False)


def test_a_judgement_that_gave_nothing_to_read_is_asked_again_a_minute_later_and_then_counts(clock, tmp_path):
    """DeepSeek answers an error once, the job itself fails once: her lines are judged again SPOT_RETRY_SEC later each
    time (not at the next round: no loop of jobs), and the third answer opens her task: one hiccup loses nothing."""
    b = make(clock, tmp_path)
    try:
        her(b, "老师能寄这顶吗")
        tick(b)
        b.finish(take(b, ts.SPOT_OP)["id"], text=_unread())
        tick(b)
        tick(b)
        assert len(_spots(b)) == 1 and b.prm.store.tasks() == []             # (not asked again at once)
        tick(b, ts.SPOT_RETRY_SEC)
        job = take(b, ts.SPOT_OP)
        assert [(x["text"], x["new"]) for x in job["meta"]["lines"]] == [("老师能寄这顶吗", True)]
        b.finish(job["id"], ok=False, text="出错了：KeyError")               # (the job failed: counted the same way)
        tick(b)
        assert len(_spots(b)) == 2 and b.prm.tasks.status()["pause"] == 0     # (no pause: this worker can judge)
        tick(b, ts.SPOT_RETRY_SEC)
        b.finish(take(b, ts.SPOT_OP)["id"], text=json.dumps(SPOT, ensure_ascii=False))
        [task] = b.prm.store.tasks()
        assert task["kind"] == "sample_order"
    finally:
        stop(b)


def test_three_judgements_with_nothing_to_read_and_her_lines_count_as_judged_never_a_guess_never_a_loop(clock, tmp_path):
    b = make(clock, tmp_path)
    try:
        her(b, "老师能寄这顶吗")
        tick(b)
        for n in range(ts.SPOT_TRIES):
            b.finish(take(b, ts.SPOT_OP)["id"], text=_unread("超时"))
            tick(b, ts.SPOT_RETRY_SEC + 5)
        tick(b, 600)
        tick(b, 3600)
        assert len(_spots(b)) == ts.SPOT_TRIES and b.prm.store.tasks() == []  # (no fourth job, no task guessed)
        her(b, "两顶都要哈")
        tick(b)
        job = take(b, ts.SPOT_OP)                                             # (her next line is judged as ever,
        assert [x["new"] for x in job["meta"]["lines"]] == [False, True]      # the lines given up on its context)
    finally:
        stop(b)


def test_the_same_gap_is_told_once_and_an_answer_of_the_admins_always_gets_its_answer(clock, tmp_path):
    """She writes about the same thing again: the preparation runs again and finds the same gap: the admin is not told
    the same words twice.  The admin answers with a number that changes nothing: that is said (never 「我核一下」 and
    then silence)."""
    b = make(clock, tmp_path, account=False)
    try:
        task = opened(b)
        answer_prepare(b, gaps=["account"], account=None)
        told = lambda: [t for t in admin(b) if "只差她的平台号" in t]
        assert len(told()) == 1
        her(b, "老师这顶什么时候能寄呀")
        answer_spot(b)
        answer_prepare(b, gaps=["account"], account=None)
        assert len(told()) == 1
        assert b.prm.store.task(task["id"])["state"] == "waiting_admin"
        msg = {**b.msg(f"任务 {task['id']} 小红书 xm_test_0427", chat=ADMIN), "sender_id": ADMIN}
        assert b.prm.tasks.admin_command(msg["content"], msg)().startswith("好的")
        answer_prepare(b, gaps=["account"], account=None)
        assert len(told()) == 2
    finally:
        stop(b)


def test_shadow_the_same_trial_order_is_told_once_and_is_over_two_days_later_quietly(clock, tmp_path):
    """A trial order nobody can execute: prepared again to the same order it is not told twice; END_SEC after its
    notice it is over without a line, and her next request, days later, is a task of its own (not that one's lines
    prepared again)."""
    b = make(clock, tmp_path, mode="shadow")
    try:
        task = ready(b)
        ready_lines = lambda: ready_notices(b)
        assert len(ready_lines()) == 1
        her(b, "老师麻烦帮忙寄哈")                       # (2026-12-01: 「尽快」 here would add the 加急 line)
        answer_spot(b)
        answer_prepare(b, draft_block=preview_block())
        assert len(ready_lines()) == 1 and b.prm.store.task(task["id"])["state"] == "ready"
        tick(b, ts.END_SEC - 3600)
        assert b.prm.store.task(task["id"])["state"] == "ready"
        tick(b, 2 * 3600)
        row = b.prm.store.task(task["id"])
        assert (row["state"], row["close_why"]) == ("ended", "trial")
        assert [t for t in admin(b) if "办不了" in t] == []
        her(b, "老师新款那顶也想要")
        answer_spot(b)
        new, old = b.prm.store.tasks()
        assert (old["id"], new["state"]) == (task["id"], "open")
        assert [x["text"] for x in new["lines"]] == ["老师新款那顶也想要"]
        assert [p for p in b.prm.store.packets() if p["tool"] == "jst.sample_order"] == []
        assert [t for c, t in b.texts if c == CREATOR and "安排上" in t] == []
    finally:
        stop(b)


def test_an_order_made_and_verified_is_done_and_one_executed_without_that_ends_the_task_without_a_line(clock, tmp_path):
    """After 「执行」 the platform flow owns the draft: verified (its reply sent or not: the order is there) the task is
    done; not verified (the red alert told the admin what to do) the task is over, without a second line about it."""
    b = make(clock, tmp_path)
    try:
        for outcome, status, want in ((platforms.VERIFIED, "failed", "done"), ("INDETERMINATE", "failed", "ended"),
                                      (platforms.VERIFIED, "sent", "done")):
            for row in b.prm.store.tasks(ts.LIVE):
                b.prm.tasks._close(row, "dropped", clock.now, why="test")
            her(b, "老师能寄这顶吗")
            answer_spot(b)
            her(b, ADDRESS_LINE)
            answer_prepare(b, draft_block=preview_block())
            task = b.prm.store.tasks(ts.LIVE)[0]
            packet = b.prm.store.packet(task["packet_id"])
            before = len(admin(b))
            assert b.prm.store.move(packet["id"], ("pending",), status,
                                    platform={**packet["platform"], "execution": {"outcome": outcome}})
            tick(b)
            row = b.prm.store.task(task["id"])
            assert row["state"] == want, (outcome, status, row["state"])
            assert row["close_why"] == ("executed" if want == "done" else "execution")
            assert [t for t in admin(b)[before:] if f"任务 {task['id']}" in t] == []
            tick(b, 7 * 86400)                                               # (far apart: no 「这是加寄」 between them)
    finally:
        stop(b)


def test_an_answer_read_long_after_it_was_written_is_not_acted_on(clock, tmp_path):
    b = make(clock, tmp_path, prm_wechat_review="on")
    try:
        task = ready(b)
        old = {**b.msg(f"任务 {task['id']} 不办", chat=ADMIN, ts=clock.now - 3600), "sender_id": ADMIN}
        said = b.prm.tasks.admin_command(old["content"], old)()
        assert said == ts.TOO_OLD_TEXT.format(task=task["id"], minutes=60)
        [notice] = [t for t in admin(b) if "准备好了" in t] or [f"任务 {task['id']} x"]
        quoted = {**b.msg("不办", chat=ADMIN, ts=clock.now - 3600), "sender_id": ADMIN,
                  "quoted_content": f"任务 {task['id']} 小美要寄样，只差她的平台号"}
        assert b.prm.tasks.quoted(quoted) == said
        assert b.prm.store.task(task["id"])["state"] == "ready"
        assert b.prm.store.packet(task["packet_id"])["status"] == "pending"
        now = {**b.msg(f"任务 {task['id']} 不办", chat=ADMIN), "sender_id": ADMIN}
        assert b.prm.tasks.admin_command(now["content"], now)() == f"好的，任务 {task['id']} 不办了"
    finally:
        stop(b)


def test_a_notice_that_quotes_her_line_cuts_its_address_first_and_a_found_account_says_its_followers(clock, tmp_path):
    b = make(clock, tmp_path, mode="shadow", account=False)
    try:
        her(b, "老师能寄这顶吗")
        answer_spot(b)
        her(b, ADDRESS_LINE)                                                  # (her last line is the receiver itself)
        tick(b)
        job = take(b, ts.PREPARE_OP)
        answer = prepared(job, draft_block=preview_block(), account="name")
        answer["account"].update(name="小美", fans=12000, nickname="小美")
        answer["notes"] = ["她说的「某某路100号1栋101那顶」没认出来"]
        b.finish(job["id"], text=json.dumps(answer, ensure_ascii=False))
        task = b.prm.store.tasks()[0]
        [line] = ready_notices(b)
        assert f"抖音 …{ACCOUNT[-4:]}" in line.splitlines()[0]
        assert "· 这个号：按「小美」在聚水潭查到，粉丝 12000" in line.splitlines()
        b.prm.tasks._tell("x", b.prm.tasks._executing_text({**task, "packet_id": 7}, task["lines"][-1]))
        b.prm.tasks._end(task, "timeout_admin", clock.now)
        lines = admin(b)
        assert any("她最后一句" in t for t in lines) and any("已经在建了" in t for t in lines)
        for said in lines:
            for bad in ("13812345678", "某某路", "100号", "1栋101", "南海区", ACCOUNT):
                assert bad not in said, (bad, said)
    finally:
        stop(b)


def test_of_a_picture_that_is_not_on_this_pc_only_what_names_its_file_is_kept(clock, tmp_path):
    """「任务 T 好了」 fetches a lost picture again by the names WeChat gave its file, or not at all: a message that names
    none is not kept (by its time alone another picture of the chat could come back), and never its raw content."""
    b = make(clock, tmp_path)
    try:
        party = b.prm.store.party_by_wxid(CREATOR)
        raw = {"message_id": "m1", "chat_id": CREATOR, "sender_id": CREATOR, "msg_type": 3, "content": "<msg>raw</msg>",
               "timestamp": clock.now, "special": {"x": "raw"}, "is_group": False, "media_hint": "abc"}
        b.prm.tasks.heard(party, "[图片]（图片没取到）", clock.now, chat_id=CREATOR, msg=raw, lost=1)
        b.prm.tasks.heard(party, "[图片]（图片没取到）", clock.now, chat_id=CREATOR, lost=1,
                          msg={**raw, "message_id": "m2", "media_names": ["0123456789abcdef0123456789abcdef"]})
        first, second = b.prm.tasks._entry(deal(b)["id"])["lines"]
        assert "msg" not in first and first["lost"] == 1
        assert set(second["msg"]) <= set(ts.MSG_KEPT) and second["msg"]["media_names"]
        assert "content" not in second["msg"] and "special" not in second["msg"]
        assert "raw" not in (b.prm.store.meta_value(ts.STATE) or "")
    finally:
        stop(b)


def test_shadow_a_trial_question_nobody_answered_is_over_two_days_later_without_a_line(clock, tmp_path):
    """``on`` says 「办不了」 once after 48 hours (the admin was asked for real); a trial question was nobody's to answer:
    over quietly, and the 没下文 reminder names the trial task as one."""
    b = make(clock, tmp_path, mode="shadow", account=False)
    try:
        task = opened(b)
        answer_prepare(b, gaps=["account"], account=None)
        assert b.prm.tasks.owed_point(task["deal_id"]) == f"（试运行）任务 {task['id']} 在准备：差她的平台号"
        before = len(admin(b))
        tick(b, ts.END_SEC + 60)
        row = b.prm.store.task(task["id"])
        assert (row["state"], row["close_why"]) == ("ended", "timeout_admin")
        assert admin(b)[before:] == []
    finally:
        stop(b)


def test_an_ended_task_job_keeps_only_a_summary_in_the_relay(clock, tmp_path):
    """The relay's two shared chats of this feature are out of the 8.2 clean-up's reach (it rewrites a creator's own
    chats): once an answer is handled, the job keeps no line of hers, no receiver, no account: a summary.  What the
    task needs is in its own row (which her deal's clean-up scrubs)."""
    b = make(clock, tmp_path)
    try:
        her(b, "老师能寄这顶吗")
        her(b, ADDRESS_LINE)
        spot = answer_spot(b)
        assert any("某某路" in x["text"] for x in spot["meta"]["lines"])       # (as the worker got it)
        prep = answer_prepare(b, draft_block=preview_block())
        assert any("某某路" in x["text"] for x in prep["meta"]["lines"])
        for job, op in ((spot, ts.SPOT_OP), (prep, ts.PREPARE_OP)):
            row = b.relay.store.get(job["id"])
            held = json.dumps([row["text"], row["meta"], row["result_text"], row.get("result_json")], ensure_ascii=False)
            for bad in ("某某路", "王小美", "能寄这顶", ACCOUNT, "手机1", "佛山"):
                assert bad not in held, (op, bad)
            assert job_meta(row)["op"] == op and set(job_meta(row)) == {"op", "summary"}
        assert json.loads(b.relay.store.get(spot["id"])["result_text"]) == {
            "op": ts.SPOT_OP, "summary": {"ok": True, "kinds": ["sample_order"]}}
        assert json.loads(b.relay.store.get(prep["id"])["result_text"]) == {
            "op": ts.PREPARE_OP, "summary": {"gaps": [], "hats": 1, "verdict": "ready"}}
        [task] = b.prm.store.tasks()
        assert task["state"] == "ready" and task["fields"]["extracted"]["receiver"]["name"] == "王小美"
    finally:
        stop(b)


def test_a_task_job_that_failed_keeps_its_error_and_one_nobody_took_is_cancelled_without_her_lines(clock, tmp_path):
    b = make(clock, tmp_path)
    try:
        her(b, "老师能寄这顶吗，寄到某某路100号")
        tick(b)
        job = take(b, ts.SPOT_OP)
        b.finish(job["id"], ok=False, text="出错了：KeyError")
        row = b.relay.store.get(job["id"])
        assert "某某路" not in row["meta"] and "KeyError" in json.dumps(row, ensure_ascii=False, default=str)
        tick(b, ts.SPOT_RETRY_SEC + 5)                                       # (asked again: queued, nobody takes it)
        waiting = [j for j in _spots(b) if j["status"] == "pending"]
        assert len(waiting) == 1 and "某某路" in waiting[0]["meta"]
        tick(b, ts.WAIT_SEC + 5)
        gone = b.relay.store.get(waiting[0]["id"])
        assert gone["status"] == "cancelled" and "某某路" not in gone["meta"]
        assert job_meta(gone) == {"op": ts.SPOT_OP, "summary": {"cancelled": True}}
    finally:
        stop(b)


def test_what_a_preparation_looked_up_goes_with_the_next_one_and_a_look_up_that_stopped_does_not(clock, tmp_path):
    """The names a task's preparation searched in 聚水潭 and what they found are kept on the task and sent with its next
    preparations (the worker does not search them again); a look-up that stopped at a wall is no finding."""
    b = make(clock, tmp_path, account=False)
    try:
        task = opened(b)
        tick(b)
        job = take(b, ts.PREPARE_OP)
        assert "looked" not in job["meta"]
        answer = prepared(job, gaps=["account"], account=None, searched=["小美"])
        answer.update(find_stopped=True, account_why="聚水潭要验证")
        b.finish(job["id"], text=json.dumps(answer, ensure_ascii=False))
        her(b, "老师这顶什么时候能寄呀")
        answer_spot(b)
        tick(b)
        job = take(b, ts.PREPARE_OP)
        assert "looked" not in job["meta"]                                    # (it stopped: asked again)
        cands = [{"platform": "DY", "account": "dy_mei_8821", "nickname": "小美", "fans": 12000}]
        answer = prepared(job, gaps=["account"], account=None, searched=["小美", "美美"], candidates=cands)
        answer["account_why"] = "按「美美」查到 1 位"
        b.finish(job["id"], text=json.dumps(answer, ensure_ascii=False))
        her(b, "两顶都要哈")
        answer_spot(b)
        tick(b)
        job = take(b, ts.PREPARE_OP)
        assert job["meta"]["looked"] == {"names": ["小美", "美美"], "candidates": cands, "why": "按「美美」查到 1 位"}
    finally:
        stop(b)


# ── 2026-11-27: the admin's colours, the audit, the wake-ups on her account ───────────────────────────────────────────
# What happened on the PC (PRM_TASKS=shadow): a style with 13 colours, 「全部样品需齐色」, the owner wanted the 4 on the 货盘
# picture, and an answer could give one code a picture; her UID in her side's 「链接需求」 template was judged another
# kind and the task waited on; PRM_ACCOUNT_FIND's account confirmed with 「是这个号 31」 changed nothing either.

HAT_A, HAT_B, HAT_C, HAT_D = (f"A7269901001{x}-F" for x in "ABCD")
HAT_E = "A7269901002A-F"


def say(b, text):
    msg = {**b.msg(text, chat=ADMIN), "sender_id": ADMIN}
    command = b.prm.tasks.admin_command(text, msg)
    return None if command is None else command()


def pending_preps(b):
    return [j for j in b.relay.store.list_jobs(limit=80) if job_meta(j).get("op") == ts.PREPARE_OP
            and j["status"] == "pending"]


def hat_item(code, colour_name, *, no=1, how="你给的编码", colour="admin", held=False, style="A7269901001"):
    return {"no": no, "code": code, "style": style, "how": how, "colour": colour, "held": held,
            "picture": f"图片-{no}.jpg" if no else "", "colour_name": colour_name}


def test_the_hat_answers_parse_one_or_several_codes_and_nothing_else():
    assert ts.parse_answer(f"任务 12 2 {HAT_A}") == ("code", 12, ("2", HAT_A))            # (one code, as before)
    assert ts.parse_answer(f"任务 12 2 {HAT_A} {HAT_B}") == ("code", 12, ("2", HAT_A, HAT_B))
    assert ts.parse_answer(f"任务12 2 {HAT_A}、{HAT_B}，{HAT_C}。") == ("code", 12, ("2", HAT_A, HAT_B, HAT_C))
    assert ts.parse_answer(f"任务 12 2 {HAT_A.lower()} {HAT_A}") == ("code", 12, ("2", HAT_A))   # (any case, once)
    assert ts.parse_answer(f"任务 12 加 {HAT_E}") == ("add", 12, (HAT_E,))
    assert ts.parse_answer(f"任务 12 加{HAT_A} {HAT_E}！") == ("add", 12, (HAT_A, HAT_E))
    assert ts.parse_answer(f"任务 12 去掉 {HAT_B}") == ("remove", 12, (HAT_B,))
    assert ts.parse_answer("任务 12 去掉 3") == ("drop", 12, ("3",))                      # (picture 3's hats, as before)
    assert ts.parse_bare(f"2 {HAT_A} {HAT_B}") == ("code", ("2", HAT_A, HAT_B))
    assert ts.parse_bare(f"加 {HAT_E}") == ("add", (HAT_E,)) and ts.parse_bare(f"去掉 {HAT_B}") == ("remove", (HAT_B,))
    for no in (f"任务 12 加 {HAT_E}？", f"任务 12 加 {HAT_E}…", f"任务 12 2 {HAT_A}\n{HAT_B}", "任务 12 加", "任务 12 去掉",
               f"任务 12 2 {HAT_A} 黑色", "任务 12 2 A72699", "任务 12 加 B7269901002A-F", "任务 12 加 A7269901002",
               f"任务 12 2 {HAT_A}{HAT_B}", f"任务 12 加 {HAT_E} 吗", f"任务 12 去掉 {HAT_B} 吧", f"任务 12 {HAT_A}",
               f"任务 12 加 {HAT_E}..", f"加 {HAT_E}", f"去掉 {HAT_B}", "是 1", "是她 1", "选 1", "执行 12",
               f"任务 12 0 {HAT_A}", "任务 12 去掉 0"):                                # (pictures count from 1)
        assert ts.parse_answer(no) is None, no
    for no in (f"加 {HAT_E}？", f"2 {HAT_A}…", "加", HAT_A, f"加 {HAT_E}\n谢谢", "是 1", "是她 1", "选 1", "执行 12",
               f"2 {HAT_A} 黑色", f"去掉 {HAT_B} 吗", f"0 {HAT_A}", "去掉 0"):
        assert ts.parse_bare(no) is None, no


def test_the_admin_sets_a_pictures_colours_adds_and_removes_hats_and_the_next_preparation_is_told(clock, tmp_path):
    b = make(clock, tmp_path)
    try:
        task = opened(b)
        n = task["id"]
        answer_prepare(b, gaps=["pictures"], items=[], unresolved=[{"no": 1, "picture": "图片-1.jpg", "top": [
            {"style": "A7269901001", "name": "测试药盒帽"}]}])
        [line] = [t for t in admin(b) if "认不准" in t]
        assert f"回「任务 {n} 1 编码」：第 1 张图寄这个编码（几个颜色写几个编码，空格隔开；一张图发一条）" in line
        assert f"回「任务 {n} 加 编码」：再加一顶（不跟图）" in line
        assert say(b, f"任务 {n} 1 {HAT_A} {HAT_B} {HAT_C} {HAT_D}") == (
            f"好的，任务 {n} 第 1 张图寄这 4 顶：{HAT_A}、{HAT_B}、{HAT_C}、{HAT_D}"
            + ts.AGAIN_SOON.format(sec=ts.ANSWER_SETTLE_SEC))            # (2026-12-01: the settle time said once)
        quoted = {**b.msg(f"加 {HAT_E}", chat=ADMIN), "sender_id": ADMIN, "quoted_content": line}   # (quoting it)
        assert b.prm.tasks.quoted(quoted) == f"好的，任务 {n} 加上 {HAT_E}（不跟图）"
        assert say(b, f"任务 {n} 去掉 {HAT_B}") == f"好的，任务 {n} 不寄 {HAT_B} 了"
        assert b.prm.tasks.quoted({**quoted, "content": "加 编码"}) == ts.QUOTED_HELP.format(task=n)
        assert say(b, f"任务 {n} 加 " + " ".join(f"A72699010{i:02d}A-F" for i in range(21))) == (
            f"任务 {n}：一次最多给 20 个编码，分几次发")                      # (nothing changed by it)
        assert {r["code"] for r in b.prm.store.photo_confirmations(task["deal_id"])} == {HAT_A, HAT_B, HAT_C, HAT_D, HAT_E}
        prep = next_prep(b)
        assert prep["meta"]["answered"] == {"codes": {"1": [HAT_A, HAT_C, HAT_D]}, "added": [HAT_E],
                                            "removed": [HAT_B]}
        items = [hat_item(HAT_A, "米白"), hat_item(HAT_C, "黑色"), hat_item(HAT_D, "灰色"),
                 hat_item(HAT_E, "粉色", no=0, how="你加的", colour="added", style="A7269901002")]
        answer = prepared(prep, draft_block=preview_block(codes=[i["code"] for i in items]), items=items)
        answer["fields"]["all_colours"] = True                                   # (「全部样品需齐色」)
        answer["sold"] = {"A7269901001": 13, "A7269901002": 2}
        b.finish(prep["id"], text=json.dumps(answer, ensure_ascii=False))
        row = b.prm.store.task(n)
        packet = b.prm.store.packet(row["packet_id"])
        lines = packet["meta"]["task"]["lines"]
        # (the admin's own hats say so, compactly, never a 对图 line of theirs: 2026-11-28)
        assert lines[:2] == ["A7269901001：A-F 米白、C-F 黑色、D-F 灰色（你给的编码）", "A7269901002：A-F 粉色（你加的）"]
        assert (f"她说要齐色，A7269901001 寄了 3/13 色；A7269901002 寄了 1/2 色：要加颜色回「任务 {n} 加 编码」"
                in lines)
        assert packet["meta"]["task"]["head"].startswith("小美的寄样单：4 顶 · ")
        [ready_line] = ready_notices(b)
        assert "· A7269901002：A-F 粉色（你加的）" in ready_line and "！" not in ready_line
        assert "运营在控制台点了" not in ready_line and "对图：" not in ready_line
        # the last answer wins: a code removed comes back when it is given again; 「去掉 1」 drops picture 1's codes too
        assert say(b, f"任务 {n} 去掉 {HAT_E}") == (f"好的，任务 {n} 不寄 {HAT_E} 了"
                                                 + ts.AGAIN_SOON.format(sec=ts.ANSWER_SETTLE_SEC))
        assert say(b, f"任务 {n} 去掉 A7269901009Z-F") == (
            f"好的，任务 {n} 不寄 A7269901009Z-F 了（上次准备的单里本来就没有它）")
        assert say(b, f"任务 {n} 去掉 1") == f"好的，任务 {n} 第 1 顶不寄了"
        assert say(b, f"任务 {n} 1 {HAT_B}") == f"好的，任务 {n} 第 1 顶用 {HAT_B}"
        prep = next_prep(b)
        assert prep["meta"]["answered"] == {"codes": {"1": [HAT_B]}, "removed": [HAT_E, "A7269901009Z-F"]}
    finally:
        stop(b)


def test_the_notices_say_each_hat_by_style_the_held_ones_and_when_its_colours_came_from_her_picture(clock, tmp_path):
    """Shadow and on alike (2026-11-28: compact): the hats by style, each by its colour part and colour; the held ones
    on a line of their own; one line when the colours came from her picture and the shop sells more (how to add one),
    none when it sells only that colour; no phone, no address."""
    for mode in ("shadow", "on"):
        b = make(clock, tmp_path / mode, mode=mode)
        try:
            task = opened(b)
            her(b, ADDRESS_LINE)
            tick(b)
            job = take(b, ts.PREPARE_OP)
            answer = prepared(job, draft_block=preview_block(codes=[CODE_A, "A7269901002A-F"]), items=[
                hat_item(CODE_A, "米白", how="对图有把握", colour="index"),
                hat_item("A7269901002A-F", "粉色", no=2, how="模型比图两次一致", colour="named", held=True,
                         style="A7269901002")])
            answer["sold"] = {"A7269901001": 3, "A7269901002": 1}
            b.finish(job["id"], text=json.dumps(answer, ensure_ascii=False))
            [line] = ready_notices(b)
            rows = line.splitlines()
            assert "2 顶" in rows[0] and len(rows) <= 10
            assert "· A7269901001：A-F 米白；A7269901002：A-F 粉色" in rows
            assert "· 要你看一眼：A7269901002A-F 粉色" in rows
            assert f"· 颜色是照她的图认的，A7269901001 寄了 1/3 色：要加颜色回「任务 {task['id']} 加 编码」" in rows
            for bad in ("13812345678", "某某路", ACCOUNT, "！"):
                assert bad not in line, (mode, bad)
            answer["sold"] = {"A7269901001": 1, "A7269901002": 1}              # (only that colour in the shop: no line)
            assert b.prm.tasks._colour_point({**b.prm.store.task(task["id"]), "fields": {
                **b.prm.store.task(task["id"])["fields"], "sold": answer["sold"]}}) == ""
        finally:
            stop(b)


def test_a_change_while_its_order_is_made_and_audited_is_said_and_changes_nothing(clock, tmp_path):
    b = make(clock, tmp_path)
    try:
        task = ready(b)
        packet = b.prm.store.packet(task["packet_id"])
        preview = {**packet["platform"]["preview"], "run": {"steps": ["create", "audit"]}}
        assert b.prm.store.move(packet["id"], ("pending",), "executing", platform={**packet["platform"],
                                                                                   "preview": preview})
        tick(b)
        assert b.prm.store.task(task["id"])["state"] == "executing"
        assert say(b, f"任务 {task['id']} 加 {HAT_E}") == (
            f"任务 {task['id']} 的寄样单 #{packet['id']} 已经在建了，这一单不再改：要改请马上到聚水潭看"
            "（建好接着就审核，审过仓库就发货）")
        assert "added" not in (b.prm.store.task(task["id"])["fields"].get("answered") or {})
        her(b, "老师再加一顶黑色")
        [late] = [t for t in admin(b) if "已经在建了" in t]
        assert late.endswith("要改请马上到聚水潭看（建好接着就审核，审过仓库就发货）")
    finally:
        stop(b)


def test_a_line_with_her_account_prepares_a_task_waiting_for_it_whatever_the_spot_says(clock, tmp_path):
    """Her UID inside her side's 「链接需求」 template (the spot judges it another kind): the task waiting for her account
    is prepared again at once; a 「谢谢」, a phone number are not such lines."""
    b = make(clock, tmp_path, account=False)
    try:
        task = opened(b)
        answer_prepare(b, gaps=["account"], account=None)
        assert b.prm.store.task(task["id"])["state"] == "waiting_admin"
        her(b, "谢谢老师")
        her(b, "13812345678")
        tick(b)
        assert pending_preps(b) == [] and b.prm.store.task(task["id"])["state"] == "waiting_admin"
        her(b, "【链接需求】\n达人昵称：小美\nUID：5100000000000099\n需要的款：02")
        assert b.prm.store.task(task["id"])["state"] == "open"
        tick(b)
        prep = take(b, ts.PREPARE_OP)                  # (the spot's answers: nothing, here)
        assert "UID：5100000000000099" in prep["meta"]["lines"][-1]["text"]
        assert ts.typed_account("抖音号：dy_mei_0042") and ts.typed_account("dy_mei_0042")
        assert not ts.typed_account("〈手机1〉") and not ts.typed_account("02") and not ts.typed_account("谢谢")
    finally:
        stop(b)


def test_an_account_confirmed_with_是这个号_prepares_the_waiting_task_again_once(clock, tmp_path):
    """PRM_ACCOUNT_FIND asks about her (the task asks nothing of its own), the admin answers 「是这个号 1」: the task
    waiting for her account is prepared again by itself, with that account, and says its result once."""
    b = make(clock, tmp_path, account=False, prm_account_find="on")
    try:
        task = opened(b)
        finder = b.prm.account_find
        with finder._lock:
            state = finder._load()
            state["questions"]["1"] = {"deal": task["deal_id"], "c": {"platform": "DY", "account": "dy_found_0042",
                                                                      "uid": "5100000000000042", "nickname": "小美"},
                                       "state": "open", "at": clock.now, "first": 1, "how": {}}
            finder._save()
        answer_prepare(b, gaps=["account"], account=None)
        assert [t for t in admin(b) if "只差她的平台号" in t] == []           # (its question stands: none of the task's)
        tick(b, ts.WAKE_SEC + 5)
        assert pending_preps(b) == []                                         # (nothing new known: nothing prepared)
        assert finder.admin_yes(1).startswith("好的，记到小美的合作单上了")
        tick(b, ts.WAKE_SEC + 5)
        prep = take(b, ts.PREPARE_OP)
        assert [a["account"] for a in prep["meta"]["deal_accounts"]] == ["dy_found_0042"]
        b.finish(prep["id"], text=json.dumps(prepared(prep, draft_block=preview_block()), ensure_ascii=False))
        assert b.prm.store.task(task["id"])["state"] == "ready"
        for _ in range(3):
            tick(b, ts.WAKE_SEC + 5)
        assert pending_preps(b) == [] and len(ready_notices(b)) == 1
        assert "dy_found_0042" not in json.dumps(b.prm.store.task(task["id"])["fields"], ensure_ascii=False)
    finally:
        stop(b)


def test_a_console_link_or_a_bosss_forwarded_account_wakes_the_task_and_the_worker_checks_the_latter(clock, tmp_path):
    for how in ("console", "premise"):
        b = make(clock, tmp_path / how, account=False, prm_boss_premise="on")
        try:
            task = opened(b)
            answer_prepare(b, gaps=["account"], account=None)
            if how == "console":
                b.prm.store.add_creator_link(task["party_id"], "dy_console_0007", platform="dy", source="console")
            else:
                b.prm.store.update_deal(task["deal_id"], clock.now, premise={
                    "accounts": {"xhs": {"no": "xm_premise_01", "source": "picture", "at": clock.now}}, "conflict": {}})
            tick(b, ts.WAKE_SEC + 5)
            prep = take(b, ts.PREPARE_OP)
            if how == "console":
                assert [a["account"] for a in prep["meta"]["deal_accounts"]] == ["dy_console_0007"]
                assert "premise_accounts" not in prep["meta"]
            else:
                assert prep["meta"]["deal_accounts"] == []
                assert prep["meta"]["premise_accounts"] == [{"kind": "xhs", "no": "xm_premise_01"}]
        finally:
            stop(b)


def test_a_long_order_lists_every_hat_up_to_twenty_four_and_keeps_the_courier_and_the_city(clock, tmp_path):
    """20 hats (2026-12-01, review of f93a683: the notice named 16 and 「……还有 4 顶」 and still let 「执行」 run): every
    one of them named, on lines of about COMPACT_WIDE_CHARS, nothing left over; the head counts the order's pieces."""
    b = make(clock, tmp_path)
    try:
        task = opened(b)
        her(b, ADDRESS_LINE)
        tick(b)
        job = take(b, ts.PREPARE_OP)
        items = [hat_item(f"A72699010{n:02d}{x}-F", "米白", no=n) for n in range(1, 11) for x in "AB"]   # (20 hats)
        block = preview_block(codes=[i["code"] for i in items])
        b.finish(job["id"], text=json.dumps(prepared(job, draft_block=block, items=items), ensure_ascii=False))
        task_meta = b.prm.store.packet(b.prm.store.task(task["id"])["packet_id"])["meta"]["task"]
        hats = task_meta["lines"][:task_meta["hat_lines"]]
        assert len(hats) == 3 and all(len(x) <= 2 * ts.COMPACT_WIDE_CHARS for x in hats) and "还有" not in "".join(hats)
        assert all(f"A72699010{n:02d}：A-F 米白、B-F 米白" in "".join(hats) for n in range(1, 11))
        assert (task_meta["hats"], task_meta["left"]) == ([i["code"] for i in items], 0)
        assert task_meta["head"] == f"小美的寄样单：20 顶 · 抖音 …{ACCOUNT[-4:]} · 中通 · 佛山"
    finally:
        stop(b)


def test_more_hats_than_a_notice_lists_let_nothing_run_from_wechat(clock, tmp_path):
    """30 hats: COMPACT_HATS named, 「……还有 6 顶」, and the hats it does not name are never made from WeChat: no stamp,
    the last line sends the admin to the console, 「执行」 quoting it runs nothing."""
    b = make(clock, tmp_path, prm_wechat_review="on")
    try:
        task = opened(b)
        her(b, ADDRESS_LINE)
        tick(b)
        job = take(b, ts.PREPARE_OP)
        items = [hat_item(f"A72699010{n:02d}{x}-F", "米白", no=n) for n in range(1, 16) for x in "AB"]   # (30 hats)
        block = preview_block(codes=[i["code"] for i in items])
        b.finish(job["id"], text=json.dumps(prepared(job, draft_block=block, items=items), ensure_ascii=False))
        number = b.prm.store.task(task["id"])["packet_id"]
        tick(b, 5)
        [notice] = [t for t in admin(b) if t.startswith(f"#{number} 草稿")]
        assert "……还有 6 顶" in notice and "A7269901013" not in notice
        assert notice.splitlines()[0].endswith("30 顶 · 抖音 …" + ACCOUNT[-4:] + " · 中通 · 佛山")
        assert notice.splitlines()[-1] == wr.HATS_CUT and b.prm.store.wechat_review(number)["preview"] == ""
        matched, reply, _ = b.prm.wechat_review.answer(quoting(b, "执行", notice))
        assert matched and b.prm.store.packet(number)["status"] == "pending", reply
    finally:
        stop(b)


def test_a_notice_with_several_hats_can_still_be_executed_from_wechat(clock, tmp_path):
    """An order of six hats in two styles: its compact notice lists every hat (by style), and 「执行」 quoting it runs it
    (the notice counts as listing it whole: the preview's own lines are the console's)."""
    b = make(clock, tmp_path, prm_wechat_review="on")
    try:
        task = opened(b)
        her(b, ADDRESS_LINE)
        tick(b)
        job = take(b, ts.PREPARE_OP)
        items = [hat_item(f"A7269901001{x}-F", name, how="对图有把握", colour="all")
                 for x, name in zip("ABCD", ("米白", "咖啡", "黑色", "灰色"))]
        items += [hat_item(f"A7269901002{x}-F", name, no=2, how="对图有把握", colour="index", style="A7269901002")
                  for x, name in zip("AB", ("粉色", "雾蓝"))]
        answer = prepared(job, draft_block=preview_block(codes=[i["code"] for i in items]), items=items)
        answer["sold"] = {"A7269901001": 4, "A7269901002": 5}
        b.finish(job["id"], text=json.dumps(answer, ensure_ascii=False))
        packet = b.prm.store.packet(b.prm.store.task(task["id"])["packet_id"])
        tick(b, 5)
        [notice] = [t for t in admin(b) if t.startswith(f"#{packet['id']}")]
        assert ("· A7269901001：A-F 米白、B-F 咖啡、C-F 黑色、D-F 灰色" in notice.splitlines()
                and "· A7269901002：A-F 粉色、B-F 雾蓝" in notice.splitlines())
        assert notice.splitlines()[-1] == f"回「执行 {packet['id']}」建单（或者引用这条回「执行」）｜2 不发"
        assert "· 颜色是照她的图认的，A7269901002 寄了 2/5 色：要加颜色回「任务" in notice
        quoted = {**b.msg("执行", chat=ADMIN, msg_type=49), "sender_id": ADMIN, "quoted_content": notice}
        matched, reply, _ = b.prm.wechat_review.answer(quoted)
        assert matched and b.prm.store.packet(packet["id"])["status"] == "executing", reply
    finally:
        stop(b)


# ── review 2026-11-27: quoting the ready notice, the admin's unsettled number, one preparation a line ────────────────

def test_a_whole_task_answer_typed_while_quoting_the_ready_notice_or_a_task_notice_is_that_answer(clock, tmp_path):
    """The ready order's colour line says 「任务 T 加 编码」: the admin quotes that notice (a draft notice, 「#N 草稿」) and
    types it whole; or quotes a 「任务 T」 notice and types the whole answer instead of its second half."""
    b = make(clock, tmp_path, prm_wechat_review="on")
    try:
        task = ready(b)
        n = task["id"]
        tick(b, 5)
        [notice] = [t for t in admin(b) if t.startswith(f"#{task['packet_id']}")]
        assert f"要加颜色回「任务 {n} 加 编码」" in notice
        msg = {**b.msg(f"任务 {n} 加 {HAT_E}", chat=ADMIN, msg_type=49), "sender_id": ADMIN, "quoted_content": notice}
        is_command = lambda line: b.prm.tasks.admin_command(line, None) is not None
        assert b.prm.wechat_review.answer(msg, is_command=is_command)[0] is False      # (never the draft's answer)
        assert b.prm.tasks.admin_command(msg["content"], msg)() == (f"好的，任务 {n} 加上 {HAT_E}（不跟图）"
                                                                    + ts.AGAIN_SOON.format(sec=ts.ANSWER_SETTLE_SEC))
        assert b.prm.store.task(n)["fields"]["answered"] == {"added": [HAT_E]}
        gap = {**msg, "content": f"任务 {n} 去掉 {HAT_E}", "quoted_content": f"任务 {n} 小美要寄样，只差她的平台号"}
        assert b.prm.tasks.quoted(gap) == f"好的，任务 {n} 不寄 {HAT_E} 了（上次准备的单里本来就没有它）"
    finally:
        stop(b)


def test_an_account_from_elsewhere_beats_a_number_the_admin_gave_that_found_nobody(clock, tmp_path):
    """The admin typed a number 聚水潭 did not know (the worker tries it first and stops there): an account confirmed
    later (a console link here), or one she types, is what the next preparation is given; a look-up that stopped at a
    wall keeps his number."""
    for later in ("link", "typed", "stopped"):
        b = make(clock, tmp_path / later, account=False)
        try:
            task = opened(b)
            n = task["id"]
            answer_prepare(b, gaps=["account"], account=None)
            assert say(b, f"任务 {n} 小红书 xm_typo_0001").startswith("好的")
            job = next_prep(b)
            answer = prepared(job, gaps=["account"], account=None)
            answer.update(account_why="你给的号在聚水潭里没查到", account_how="admin", find_stopped=later == "stopped")
            b.finish(job["id"], text=json.dumps(answer, ensure_ascii=False))
            if later == "typed":
                her(b, "抖音号：dy_mei_0042")
                tick(b)
            else:
                b.prm.store.add_creator_link(task["party_id"], "dy_console_0007", platform="dy", source="console")
                tick(b, ts.WAKE_SEC + 5)
            prep = take(b, ts.PREPARE_OP)
            if later == "stopped":
                assert prep["meta"]["answered"] == {"account": {"kind": "xhs", "no": "xm_typo_0001"}}
            else:
                assert "account" not in prep["meta"]["answered"], later
        finally:
            stop(b)


# ── 2026-11-28: the 对图单 go with the notices (the question about her pictures, the trial order) ─────────────────
# The admin was on the phone and the question came as words only (「第 3 顶：她的第 3 张图，像 A，也像 B」); the user:
# 「他微信转发命令给我的时候，对图单也带上」.

QUESTION_WHY = "她的图和店里的图并排，每一行写着第几张图、像哪一款；和「任务」通知里的说法一样；只给运营看，不发给达人"
UNSURE = [{"no": 1, "picture": "图片-1.jpg", "top": [{"style": "A7269901002", "name": "测试药盒帽二"},
                                                    {"style": "A7269901001", "name": "测试药盒帽"}]}]


def with_sheets(b, job, names, why=QUESTION_WHY):
    """The worker sends a preparation's sheets back on the operator-only channel while its job runs: the answer's
    entries for them."""
    out = []
    for name in names:
        body = b"\xff\xd8\xff sheet " + name.encode()
        row = b.relay.operator_file(job["id"], name, io.BytesIO(body).read, len(body))
        out.append({"name": name, "why": why, "sha256": row["sha256"]})
    return out


def order_of(b) -> list:
    """What the bot sends from now on, texts and files, in its order (the fake WeChat's two lists joined)."""
    log, send, send_file = [], b.prm._send, b.prm._send_file

    def text(chat, words):
        log.append(("text", chat, words))
        return send(chat, words)

    def picture(chat, path):
        log.append(("file", chat, Path(path).name))
        return send_file(chat, path)

    b.prm._send = text
    if send_file is not None:
        b.prm._send_file = picture
    return log


def question(b, names=("对图单-{job}-认款.jpg",), gaps=("pictures",)):
    """A preparation whose question is about her pictures (one she sent the index could not tell), its sheets sent
    back: the job and the sheets' files."""
    tick(b, ts.ANSWER_SETTLE_SEC + 1)
    job = take(b, ts.PREPARE_OP)
    named = with_sheets(b, job, [n.format(job=job["id"]) for n in names])
    answer = {**prepared(job, gaps=list(gaps), items=[], unresolved=UNSURE,
                         account=None if "account" in gaps else "deal"), "sheets": named}
    b.finish(job["id"], text=json.dumps(answer, ensure_ascii=False))
    return job, [Path(r["path"]) for r in b.relay.store.operator_files(job["id"])]


def pics(b) -> dict:
    return json.loads(b.prm.store.meta_value(ts.PICS_STATE) or "{}")


def test_the_question_about_her_pictures_carries_its_sheets_right_after_its_notice(clock, tmp_path):
    b = make(clock, tmp_path)
    try:
        log = order_of(b)
        task = opened(b)
        job, paths = question(b, names=("对图单-{job}-认款.jpg", "对图单-{job}-认款-2.jpg"))
        assert len(paths) == 2 and all(p.exists() for p in paths)              # (kept for its notice)
        [line] = [t for t in admin(b) if "认不准" in t]
        assert line.splitlines()[0] == f"任务 {task['id']} 小美要寄 1 顶，1 顶我认不准，别的都准备好了"
        assert line.splitlines()[-1] == "（后面附 2 张对图单：她的图和店里的图并排，每一行写着第几张图、像哪一款）"
        at = log.index(("text", ADMIN, line))
        assert log[at + 1:] == [("file", ADMIN, f"对图单-{job['id']}-认款.jpg"),
                                ("file", ADMIN, f"对图单-{job['id']}-认款-2.jpg")]
        assert not any(p.exists() for p in paths) and pics(b) == {}            # (sent: deleted, her photo on them)
        # the admin's answer quoting the notice works as ever (the pictures line is the notice's own)
        quoted = {**b.msg("1 A7269901002A-F", chat=ADMIN), "sender_id": ADMIN, "quoted_content": line}
        assert b.prm.tasks.quoted(quoted) == (f"好的，任务 {task['id']} 第 1 顶用 A7269901002A-F"
                                              + ts.AGAIN_SOON.format(sec=ts.ANSWER_SETTLE_SEC))
    finally:
        stop(b)


def test_a_sheet_wechat_did_not_take_goes_again_and_one_line_says_it_came(clock, tmp_path):
    b = make(clock, tmp_path)
    try:
        log = order_of(b)
        task = opened(b)
        job, paths = question(b)
        b.files_ok = False
        [line] = [t for t in admin(b) if "认不准" in t]
        [entry] = pics(b).values()
        assert entry["told"] and entry["tries"] == 1 and entry["sent"] == 0 and paths[0].exists()
        assert log[-1] == ("file", ADMIN, paths[0].name)                       # (tried right after its notice)
        tick(b, 5)                                                              # (not yet: 10 s after)
        assert log[-1] == ("file", ADMIN, paths[0].name) and pics(b)[next(iter(pics(b)))]["tries"] == 1
        b.files_ok = True
        tick(b, 6)
        assert pics(b) == {} and not paths[0].exists()
        assert [t for t in admin(b) if "补发过来了" in t] == [f"任务 {task['id']} 的对图单补发过来了（在上面）"]
        kinds = [(kind, value) for kind, chat, value in log if chat == ADMIN]
        assert kinds.index(("text", f"任务 {task['id']} 的对图单补发过来了（在上面）")) > kinds.index(("file", paths[0].name))
    finally:
        stop(b)


def test_sheets_wechat_never_takes_are_given_up_with_one_line_and_deleted(clock, tmp_path):
    from src.prm.wechat_review import SEND_TRIES
    b = make(clock, tmp_path)
    try:
        log = order_of(b)
        task = opened(b)
        job, paths = question(b)
        b.files_ok = False
        admin(b)
        for _ in range(SEND_TRIES + 2):
            tick(b, 130)
        assert pics(b) == {} and not paths[0].exists()
        assert sum(1 for kind, chat, value in log if kind == "file") == SEND_TRIES
        assert [t for t in admin(b) if "没发过来" in t] == [
            f"任务 {task['id']} 的对图单没发过来（微信几次都没收下）：照上面通知里的话回就行"]
    finally:
        stop(b)


def test_only_the_question_about_her_pictures_takes_its_sheets_and_the_same_words_twice_none(clock, tmp_path):
    b = make(clock, tmp_path, account=False)
    try:
        log = order_of(b)
        task = opened(b)
        # her account is asked first (the pictures wait their turn): no sheet with that notice, deleted
        job, paths = question(b, gaps=("account", "pictures"))
        [line] = [t for t in admin(b) if "只差她的平台号" in t]
        assert "对图单" not in line and not any(p.exists() for p in paths)
        assert [x for x in log if x[0] == "file"] == [] and pics(b) == {}
        msg = {**b.msg(f"任务 {task['id']} 抖音 dy_mei_0042", chat=ADMIN), "sender_id": ADMIN}
        b.prm.tasks.admin_command(msg["content"], msg)()
        job, paths = question(b)                                               # (then the question about her pictures)
        assert [t for t in admin(b) if "认不准" in t]
        assert [x[2] for x in log if x[0] == "file"] == [paths[0].name]
        # prepared again to the very same question: no second notice, its new sheet deleted, nothing sent
        her(b, "就是这顶")
        answer_spot(b)
        again, more = question(b)
        assert len([t for t in admin(b) if "认不准" in t]) == 1                  # (the one notice of these words)
        assert not any(p.exists() for p in more) and pics(b) == {}
        assert [x[2] for x in log if x[0] == "file"] == [paths[0].name]
    finally:
        stop(b)


def test_without_a_file_sender_the_notice_says_its_sheets_cannot_come(clock, tmp_path):
    b = Bot(clock, tmp_path, prm_tasks="on", prm_draft_context="on", with_files=False)
    b.prm.register(CREATOR, "小美", "测试达人")
    party = b.prm.store.party_by_wxid(CREATOR)
    b.prm.store.add_creator_link(party["id"], ACCOUNT, platform="dy", source="register")
    try:
        opened(b)
        job, paths = question(b)
        [line] = [t for t in admin(b) if "认不准" in t]
        assert line.splitlines()[-1] == "（对图单发不过来：这台电脑发不了图）"
        assert not any(p.exists() for p in paths) and pics(b) == {}
    finally:
        stop(b)


def test_shadow_sends_the_trial_orders_sheets_right_after_its_notice(clock, tmp_path):
    b = make(clock, tmp_path, mode="shadow")
    try:
        log = order_of(b)
        task = opened(b)
        her(b, ADDRESS_LINE)
        tick(b)
        job = take(b, ts.PREPARE_OP)
        named = with_sheets(b, job, [f"对图单-{job['id']}.jpg", f"对图单-{job['id']}-扣着的.jpg"],
                            why="寄样单里每一顶和她发的图并排对比（√ 图对得上 / ！要再看）；只给运营看，不发给达人")
        answer = prepared(job, draft_block=preview_block())
        answer["draft"]["operator_files"] = named
        b.finish(job["id"], text=json.dumps(answer, ensure_ascii=False))
        paths = [Path(r["path"]) for r in b.relay.store.operator_files(job["id"])]
        [line] = ready_notices(b)                       # (the compact trial notice, 2026-11-28: the sheets after it)
        assert line.startswith(f"（试运行）任务 {task['id']} 小美的寄样单：1 顶 · ") and ts.TRIAL_READY in line
        assert line.splitlines()[-1] == "（后面附 2 张对图单：寄样单里每一顶和她发的图并排对比（√ 图对得上 / ！要再看））"
        at = log.index(("text", ADMIN, line))
        assert log[at + 1:] == [("file", ADMIN, p.name) for p in paths]
        assert not any(p.exists() for p in paths)
        assert [t for c, t in b.texts if c == CREATOR] == [] and not [x for x in log if x[1] == CREATOR]
    finally:
        stop(b)


def test_the_admins_pictures_go_with_the_task_s_draft_and_its_new_preview(clock, tmp_path):
    """The worker names the hats the admin gave, each with the picture of hers he gave it for (``photo_given``): the
    packet keeps it (only what is of its shape) and a new preview of the order sends it back."""
    b = make(clock, tmp_path)
    try:
        opened(b)
        her(b, ADDRESS_LINE)
        tick(b)
        job = take(b, ts.PREPARE_OP)
        answer = prepared(job, draft_block=preview_block())
        answer["draft"]["photo_given"] = {CODE_A: {"no": 1, "rel": "inbox/job-3/图片-1.jpg", "sha": "abababababababababababababababababababababababababababababababab"},
                                          "A7269901002A-F": {"no": 0, "rel": ""}, "x": {"no": 1, "rel": ""},
                                          "A7269901003A-F": {"no": 2, "rel": "../evil.jpg"},
                                          "A7269901004A-F": {"no": 3, "rel": "", "sha": "not a sha"}}
        b.finish(job["id"], text=json.dumps(answer, ensure_ascii=False))
        task = b.prm.store.tasks()[0]
        packet = b.prm.store.packet(task["packet_id"])
        given = {CODE_A: {"no": 1, "rel": "inbox/job-3/图片-1.jpg", "sha": "abababababababababababababababababababababababababababababababab"},
                 "A7269901002A-F": {"no": 0, "rel": "", "sha": ""}, "A7269901004A-F": {"no": 3, "rel": "", "sha": ""}}
        assert packet["meta"]["photo_given"] == given
        assert b.prm._repreview(packet, clock.now)["ok"]
        [again] = [j for j in b.relay.store.list_jobs(limit=50) if job_meta(j).get("op") == "platform_preview"]
        assert job_meta(again)["photo_given"] == given and job_meta(again)["audit"] is True
    finally:
        stop(b)


def test_the_stages_pictures_of_its_other_hats_go_with_the_draft_and_its_new_preview(clock, tmp_path):
    """2026-12-05: the worker names every other hat of the order with the picture of hers the stage took it from and how
    it chose it (``photo_from``): the packet keeps it (only what is of its shape, ``how`` one short line) and every new
    preview of the order sends it back, the admin's ``photo_given`` alongside; a draft without it sends none."""
    b = make(clock, tmp_path)
    try:
        opened(b)
        her(b, ADDRESS_LINE)
        tick(b)
        job = take(b, ts.PREPARE_OP)
        answer = prepared(job, draft_block=preview_block())
        staged = {CODE_A: {"no": 2, "rel": "inbox/job-3/图片-2.jpg", "sha": "cd" * 32, "how": "模型比图，拼图上的颜色"},
                  "A7269901002A-F": {"no": 0, "rel": "", "sha": "", "how": "她说的款，她要齐色"}}
        answer["draft"]["photo_from"] = {**staged, "x": {"no": 1, "rel": "", "how": "?"},
                                         "A7269901003A-F": {"no": 2, "rel": "../evil.jpg", "how": "模型比图"}}
        b.finish(job["id"], text=json.dumps(answer, ensure_ascii=False))
        packet = b.prm.store.packet(b.prm.store.tasks()[0]["packet_id"])
        assert packet["meta"]["photo_from"] == staged and "photo_given" not in packet["meta"]
        assert b.prm._repreview(packet, clock.now)["ok"]
        [again] = [j for j in b.relay.store.list_jobs(limit=50) if job_meta(j).get("op") == "platform_preview"]
        assert job_meta(again)["photo_from"] == staged and "photo_given" not in job_meta(again)
    finally:
        stop(b)
    b = make(clock, tmp_path / "older")                  # (an older worker's draft: none kept, none sent)
    try:
        opened(b)
        her(b, ADDRESS_LINE)
        tick(b)
        job = take(b, ts.PREPARE_OP)
        b.finish(job["id"], text=json.dumps(prepared(job, draft_block=preview_block()), ensure_ascii=False))
        packet = b.prm.store.packet(b.prm.store.tasks()[0]["packet_id"])
        assert "photo_from" not in packet["meta"]
        assert b.prm._repreview(packet, clock.now)["ok"]
        [again] = [j for j in b.relay.store.list_jobs(limit=50) if job_meta(j).get("op") == "platform_preview"]
        assert "photo_from" not in job_meta(again)
    finally:
        stop(b)


def test_a_deals_clean_up_deletes_the_sheets_waiting_to_go(clock, tmp_path):
    b = make(clock, tmp_path)
    try:
        order_of(b)
        task = opened(b)
        job, paths = question(b)
        assert len(pics(b)) == 1 and paths[0].exists()
        b.prm.tasks.purge(task["deal_id"])
        assert pics(b) == {} and not paths[0].exists()
    finally:
        stop(b)


def test_shadow_sends_the_sheets_of_its_question_about_her_pictures_too(clock, tmp_path):
    b = make(clock, tmp_path, mode="shadow")
    try:
        log = order_of(b)
        task = opened(b)
        job, paths = question(b)
        [line] = [t for t in admin(b) if "认不准" in t]
        assert line.startswith(f"（试运行）任务 {task['id']} 小美要寄") and line.splitlines()[-1].startswith("（后面附 1 张对图单")
        at = log.index(("text", ADMIN, line))
        assert log[at + 1:] == [("file", ADMIN, paths[0].name)] and not paths[0].exists() and pics(b) == {}
        assert not [x for x in log if x[1] == CREATOR]
    finally:
        stop(b)


def test_a_notice_wechat_never_takes_takes_its_sheets_with_it(clock, tmp_path):
    from src.prm.boss_groups import AUTO_TELL_TRIES
    b = make(clock, tmp_path)
    try:
        opened(b)
        job, paths = question(b)
        b.send_ok = False
        for _ in range(AUTO_TELL_TRIES):
            admin(b)
        assert b.files == [] and pics(b) == {} and not paths[0].exists()
    finally:
        stop(b)


def restarted(b, **changes):
    """The bot stops and starts again on the same database (``changes``: settings changed meanwhile)."""
    from src.prm.service import PrmService
    store, config = b.prm.store, types.SimpleNamespace(**{**vars(b.prm._config), **changes})
    b.prm.stop()
    b.prm = PrmService(config, b.relay, store=store, clock=b.clock, send=b._send, send_file=b._send_file)
    return b.prm


def test_the_sheets_still_owed_go_after_a_restart(clock, tmp_path):
    b = make(clock, tmp_path)
    try:
        task = opened(b)
        job, paths = question(b)
        b.files_ok = False
        admin(b)                                                                # (the notice went; its sheet did not)
        assert pics(b) and paths[0].exists() and len(b.files) == 1
        restarted(b)
        b.files_ok = True
        tick(b, 11)
        assert pics(b) == {} and not paths[0].exists() and len(b.files) == 2
        assert [t for t in admin(b) if "补发过来了" in t] == [f"任务 {task['id']} 的对图单补发过来了（在上面）"]
    finally:
        stop(b)


def test_a_restart_with_the_switch_off_deletes_the_sheets_still_owed(clock, tmp_path):
    b = make(clock, tmp_path)
    try:
        opened(b)
        job, paths = question(b)
        b.files_ok = False
        admin(b)
        assert pics(b) and paths[0].exists()
        restarted(b, prm_tasks="off")
        assert not paths[0].exists() and b.prm.store.meta_value(ts.PICS_STATE) == ""
        b.files_ok = True
        tick(b, 300)
        assert len(b.files) == 1                                                # (never sent again)
    finally:
        stop(b)


def test_a_scan_telling_its_lines_and_her_line_on_an_executing_task_never_hang_each_other(clock, tmp_path):
    """Review 2026-12-01 (proved by a test that hung): ``told`` ran under the BossGroups lock (a scan's ``_auto_tell``)
    and took the Tasks lock, while ``heard`` held the Tasks lock and its ``_tell`` (her line on a task being made) took
    the BossGroups lock: the two threads waited for each other, the bot neither sent nor read.  Now ``told`` takes only
    the pictures' own lock: both finish, the notice's sheet right after it."""
    import threading
    b = make(clock, tmp_path)
    try:
        log = order_of(b)
        task = opened(b)
        job, paths = question(b)                                                 # (its notice and sheet owed)
        b.prm.store.update_task(task["id"], clock.now, state="executing")
        bg, tasks = b.prm.boss_groups, b.prm.tasks
        bg.owe("friend_add:1", "别的功能的一行", "friend_add")
        send, started = b.prm._send, threading.Event()

        def slow(chat, text):
            if chat == ADMIN:
                started.set()
                time.sleep(0.3)
            return send(chat, text)

        b.prm._send = slow

        def scan_like():                      # (scan(): ``with self._lock: self._scan()`` … ``self._auto_tell(...)``)
            with bg._lock:
                bg._auto_tell(bg._auto_state())

        a = threading.Thread(target=scan_like, daemon=True)
        a.start()
        assert started.wait(2)
        party = b.prm.store.party_by_wxid(CREATOR)
        h = threading.Thread(target=lambda: tasks.heard(party, "好的谢谢老师", clock.now, chat_id=CREATOR), daemon=True)
        h.start()
        a.join(6)
        h.join(6)
        assert not a.is_alive() and not h.is_alive()
        [line] = [t for c, t in b.texts if c == ADMIN and "认不准" in t]
        at = log.index(("text", ADMIN, line))
        assert log[at + 1] == ("file", ADMIN, paths[0].name) and not paths[0].exists()
    finally:
        stop(b)


def test_a_task_over_stops_its_sheets_and_two_notices_never_share_a_key(clock, tmp_path):
    """Review 2026-12-01: after 「任务 T 不办」 the sheets WeChat did not take are not tried again nor said to have come;
    two notices with pictures under one key (one second) keep their own pictures; the lines about the pictures have keys
    of their own."""
    b = make(clock, tmp_path)
    try:
        task = opened(b)
        job, paths = question(b)
        b.files_ok = False
        admin(b)                                                                  # (the notice went, its sheet did not)
        assert pics(b) and paths[0].exists() and len(b.files) == 1
        msg = {**b.msg(f"任务 {task['id']} 不办", chat=ADMIN), "sender_id": ADMIN}
        b.prm.tasks.admin_command(msg["content"], msg)()
        b.files_ok = True
        tick(b, 300)
        assert len(b.files) == 1 and pics(b) == {} and not paths[0].exists()
        assert not [t for t in admin(b) if "对图单补发过来了" in t or "对图单没发过来" in t]
        # two notices with pictures under the same key: each its own
        sheets = []
        for n in (1, 2):
            path = Path(str(b.relay._files_dir)) / f"对图单-9{n}-认款.jpg"
            path.parent.mkdir(parents=True, exist_ok=True)
            path.write_bytes(b"\xff\xd8\xff sheet %d" % n)
            sheets.append({"name": path.name, "path": str(path), "why": QUESTION_WHY})
        live = b.prm.store.task(task["id"])
        b.prm.store.update_task(task["id"], clock.now, state="waiting_admin")
        for n, sheet in enumerate(sheets, 1):
            b.prm.tasks._tell("task:%d:pictures:%d" % (task["id"], int(clock.now)), f"通知 {n}", files=[sheet], task=live)
        assert len(pics(b)) == 2 and len({k for k in pics(b)}) == 2
        log = order_of(b)
        admin(b)
        texts = [x for x in log if x[0] == "text"]
        assert [x[2].split("\n")[0] for x in texts] == ["通知 1", "通知 2"]
        assert log == [texts[0], ("file", ADMIN, sheets[0]["name"]), texts[1], ("file", ADMIN, sheets[1]["name"])]
        assert ts.Tasks._sheets_key({"task": 4}) != ts.Tasks._sheets_key({"task": 4})
    finally:
        stop(b)


def test_a_line_with_her_account_is_prepared_once_whatever_the_spot_says_of_it_later(clock, tmp_path):
    b = make(clock, tmp_path, account=False)
    try:
        task = opened(b)
        answer_prepare(b, gaps=["account"], account=None)
        her(b, "UID：5100000000000099")
        tick(b)                                         # (its judgement and its preparation queued in one round)
        spot = take(b, ts.SPOT_OP)
        b.finish(spot["id"], text=json.dumps(SPOT, ensure_ascii=False))      # (the spot says: a sample order, too)
        prep = take(b, ts.PREPARE_OP)
        tick(b)
        assert pending_preps(b) == [] and b.prm.store.task(task["id"])["state"] == "preparing"
        b.finish(prep["id"], text=json.dumps(prepared(prep, gaps=["account"], account=None), ensure_ascii=False))
        tick(b)
        tick(b, 600)
        assert pending_preps(b) == [] and b.prm.store.task(task["id"])["state"] == "waiting_admin"
        her(b, "两顶都要")                              # (a new line about it: prepared again, as ever)
        answer_spot(b)
        tick(b)
        assert len(pending_preps(b)) == 1
    finally:
        stop(b)


# ── 2026-11-28: the ready notice is a few short lines; an empty reply makes the order and sends her nothing ──────────

STYLE_1, STYLE_2, STYLE_3 = "A7260727023", "A7260727024", "A7260727025"       # made-up styles


def nine_hats():
    """The real case's shape (made up): three hats of one style the admin gave (「任务 T 1 编码 …」), three of another
    she sent a sure picture of, three a model's pick chose, two of them held for a look."""
    given = [hat_item(f"{STYLE_1}{x}-F", c, style=STYLE_1) for x, c in zip("ABC", ("白色", "黑色", "米白"))]
    sure = [hat_item(f"{STYLE_2}{x}-F", c, no=2, how="对图有把握", colour="index", style=STYLE_2)
            for x, c in zip("ABC", ("咖啡", "黑色", "灰色"))]
    picked = [hat_item(f"{STYLE_3}{x}-F", c, no=3, how="模型比图两次一致", colour="grid", style=STYLE_3, held=x in "AB")
              for x, c in zip("ABD", ("米白", "粉色", "蓝色"))]
    return given + sure + picked


def held_sheet(b, job):
    """The Mac's held hats' sheet of a preparation, sent back on the operator-only channel (``operator_files``)."""
    name = f"对图单-{job['id']}-扣着的.jpg"
    body = f"\xff\xd8 held sheet of job {job['id']}".encode()
    sent = b.relay.operator_file(job["id"], name, io.BytesIO(body).read, len(body))
    return {"name": name, "why": "扣着的那几顶", "sha256": sent["sha256"]}


def quoting(b, content, notice):
    return {**b.msg(content, chat=ADMIN, msg_type=49), "sender_id": ADMIN, "quoted_content": notice}


def mac_executes(b, packet_id, outcome=platforms.VERIFIED, **created):
    """The Mac takes the execution of ``packet_id`` (a draft job before it answered as a plain draft) and answers."""
    for _ in range(8):
        job = b.relay.next_job(0, ("prm",))
        assert job is not None, "no execution job"
        if job["meta"].get("op") == "platform_execute":
            assert job["meta"]["packet_id"] == packet_id
            rec = {**platforms.record(outcome, []), "key": job["meta"]["key"], "created": created}
            b.finish(job["id"], text=json.dumps(rec, ensure_ascii=False))
            return job
        b.finish(job["id"], draft(reply_draft="好的稍等~", message_kind="greeting"))
    raise AssertionError("no execution job")


def test_an_order_with_more_than_eight_held_hats_is_still_confirmed_in_wechat(clock, tmp_path):
    """Real case 2026-12-05 (details made up): two shop-page screenshots, ten hats, every one held: the notice said
    「微信里不能执行：请到控制台对过图」 because it numbered eight held hats at most.  Nine held on two held hats' sheets
    are numbered (which sheet, which row) and 「对过图 全部」 quoting the notice confirms them all."""
    b = make(clock, tmp_path, prm_wechat_review="on")
    try:
        assert wr.HATS_MAX >= 16
        task = opened(b)
        her(b, ADDRESS_LINE)
        tick(b)
        job = take(b, ts.PREPARE_OP)
        items = [{**i, "held": True} for i in nine_hats()]
        nine = [i["code"] for i in items]
        answer = prepared(job, draft_block=preview_block("blocked", codes=nine), items=items)
        sheets = []
        for part in (1, 2):
            name = f"对图单-{job['id']}-扣着的{'' if part == 1 else f'-{part}'}.jpg"
            body = f"\xff\xd8 held sheet {part} of job {job['id']}".encode()
            sent = b.relay.operator_file(job["id"], name, io.BytesIO(body).read, len(body))
            sheets.append({"name": name, "why": "扣着的那几顶", "sha256": sent["sha256"]})
        marks = [{"code": c, "sheet": "held", "row": n % 6 + 1, "part": n // 6 + 1, "no_photo": False, "why": "模型比图挑的"}
                 for n, c in enumerate(nine)]
        answer["draft"].update(photo_held=nine, needs_attention=True, operator_files=sheets, photo_hats=marks)
        answer["sold"] = {STYLE_1: 3, STYLE_2: 3, STYLE_3: 3}
        b.finish(job["id"], text=json.dumps(answer, ensure_ascii=False))
        number = b.prm.store.task(task["id"])["packet_id"]
        tick(b, 5)
        [notice] = [t for t in admin(b) if t.startswith(f"#{number} 草稿")]
        assert "控制台" not in notice, notice
        assert f"要你看一眼的 9 顶（对上了才能建单）：第 1 顶 {nine[0]}" in notice
        assert f"第 9 顶 {nine[8]} 蓝色（「扣着的」第 2 张第 3 行）" in notice
        assert notice.splitlines()[-1].startswith("看过下面的对图单，对上了就引用这条回「对过图 1 2 3 4」（都对上了回「对过图 全部」）")
        assert len(notice) <= wr.NOTICE_CHARS
        assert len(json.loads(b.prm.store.wechat_review(number)["hats"])) == 9
        matched, reply, _ = b.prm.wechat_review.answer(quoting(b, "对过图 全部", notice))
        assert matched and reply.startswith(f"#{number} 已确认第 1 顶 {nine[0]}"), reply
        assert f"第 9 顶 {nine[8]}" in reply
    finally:
        stop(b)


def test_a_nine_hat_orders_notice_is_a_few_short_lines_its_held_hats_numbered_and_执行_runs_it(clock, tmp_path):
    """The real case of 2026-11-28 (details made up): a 9-hat order's notice ran to ~45 lines, the send limit cut it,
    and 「执行」 was refused (「通知里没列全」).  Now: 「#N 草稿」 first, the order in one line, the hats by style (the
    admin's own 「你给的编码」, never a 对图 line of theirs nor 「运营在控制台点了」), the two held hats numbered with their
    rows on the held hats' sheet, the reply, the commands; the preview's own lines stay in the console.  Quoting it,
    「对过图 1 2」 confirms both and asks for the new preview; that is told compactly on the same number (「第 2 次通知」),
    and 「执行」 quoting the fresh notice makes the order and audits it."""
    b = make(clock, tmp_path, prm_wechat_review="on")
    try:
        task = opened(b)
        her(b, ADDRESS_LINE)
        tick(b)
        job = take(b, ts.PREPARE_OP)
        held = [f"{STYLE_3}A-F", f"{STYLE_3}B-F"]
        nine = [i["code"] for i in nine_hats()]
        answer = prepared(job, draft_block=preview_block("blocked", codes=nine), items=nine_hats())
        answer["draft"].update(photo_held=held, needs_attention=True, operator_files=[held_sheet(b, job)],
                               photo_hats=[{"code": c, "sheet": "held", "row": n, "no_photo": False,
                                            "why": "模型比图挑的"} for n, c in enumerate(held, 1)])
        answer["sold"] = {STYLE_1: 3, STYLE_2: 3, STYLE_3: 3}
        b.finish(job["id"], text=json.dumps(answer, ensure_ascii=False))
        number = b.prm.store.task(task["id"])["packet_id"]
        tick(b, 5)
        [notice] = [t for t in admin(b) if t.startswith(f"#{number} 草稿")]
        assert notice.splitlines() == [
            f"#{number} 草稿 · 小美的寄样单：9 顶 · 抖音 …{ACCOUNT[-4:]} · 中通 · 佛山",
            f"· {STYLE_1}：A-F 白色、B-F 黑色、C-F 米白（你给的编码）",
            f"· {STYLE_2}：A-F 咖啡、B-F 黑色、C-F 灰色；{STYLE_3}：A-F 米白、B-F 粉色、D-F 蓝色",
            f"· 要你看一眼的 2 顶（对上了才能建单）：第 1 顶 {held[0]} 米白（「扣着的」第 1 行）、"
            f"第 2 顶 {held[1]} 粉色（「扣着的」第 2 行）",
            "· 建好以后发给她：「谢谢老师～已经给老师安排上啦，审核后尽快安排寄出，寄出后第一时间把物流单号发您～」",
            "· 后面附 1 张对图单",
            "看过下面的对图单，对上了就引用这条回「对过图 1 2」（都对上了回「对过图 全部」）：确认完我重新预览、再发一条通知"
            "｜2 不发"]
        for bad in ("平台动作", "对图：", "运营在控制台点了", "谁要的", "某某路", "13812345678", ACCOUNT, "没列全"):
            assert bad not in notice, bad
        row = b.prm.store.wechat_review(number)
        assert json.loads(row["hats"]) == [{"code": held[0], "ok": True}, {"code": held[1], "ok": True}]
        assert row["preview"] == "" and row["pictures_ok"] == 1          # (hats held: nothing runs from it yet)
        assert [path.rsplit("/", 1)[-1] for chat, path in b.files if chat == ADMIN] == [f"对图单-{job['id']}-扣着的.jpg"]
        matched, reply, _ = b.prm.wechat_review.answer(quoting(b, "对过图 1 2", notice))
        assert matched and reply.startswith(f"#{number} 已确认第 1 顶 {held[0]}、第 2 顶 {held[1]}"), reply
        again = take(b, "platform_preview")
        block = {**preview_block(codes=nine), "run": {"steps": ["create", "audit"]},
                 "draft_context": {"v": 3, "gated": True}, "photo_confirmed": held}
        b.finish(again["id"], text=json.dumps(block, ensure_ascii=False))
        tick(b, 5)
        [fresh] = [t for t in admin(b) if t.startswith(f"#{number} 草稿（第 2 次通知）")]
        lines = fresh.splitlines()
        assert lines[0] == f"#{number} 草稿（第 2 次通知） · 小美的寄样单：9 顶 · 抖音 …{ACCOUNT[-4:]} · 中通 · 佛山"
        assert lines[1] == f"上一条 #{number} 的通知以后有变化：重新预览过了（下面是新的预览）。上一条作废了，请看这一条再回"
        assert lines[-1] == f"回「执行 {number}」建单并审核（或者引用这条回「执行」）｜2 不发" and len(lines) <= 10
        assert not any("要你看一眼" in line or "要注意" in line for line in lines)
        matched, reply, _ = b.prm.wechat_review.answer(quoting(b, "执行", fresh))
        assert matched and b.prm.store.packet(number)["status"] == "executing", reply
        run = next(j for j in b.relay.store.list_jobs(limit=50) if job_meta(j).get("op") == "platform_execute")
        assert job_meta(run)["run"]["steps"] == ["create", "audit"]
    finally:
        stop(b)


def test_an_empty_reply_makes_and_audits_the_order_sends_her_nothing_and_the_task_is_done(clock, tmp_path):
    """「批准并执行」 with the reply emptied (2026-11-28, the user: make the order, send her nothing): the order goes to
    the Mac as any (its audit with it); verified, the draft is sent at once with nothing in it (NOTHING_SENT: never
    handed to the sender), her chat gets nothing, the task is done, her deal's record says no word went, and a second
    order of hers is asked about first as after any.  自动模式 never made the order go by itself."""
    b = make(clock, tmp_path)
    try:
        task = opened(b)
        her(b, ADDRESS_LINE)
        block = {**preview_block(), "run": {"steps": ["create", "audit"]}}
        answer_prepare(b, draft_block=block)
        number = b.prm.store.task(task["id"])["packet_id"]
        b.prm.set_auto_mode(True)
        for _ in range(3):
            tick(b, 600)
        assert b.prm.store.packet(number)["status"] == "pending"           # (a platform action waits for a person)
        said = lambda: [t for c, t in b.texts if c == CREATOR]
        before = said()                                 # (自动模式's holding line for her other draft, as ever)
        out = b.prm.decide(number, "execute", "")
        assert out["ok"] and out["status"] == "executing", out
        job = mac_executes(b, number, sample_order_no="YP2611280000001")
        assert job["meta"]["run"]["steps"] == ["create", "audit"]
        packet = b.prm.store.packet(number)
        assert (packet["status"], packet["outcome"], packet["final_text"]) == ("sent", "nothing_sent", "")
        assert b.prm.send_approved() == 0 and said() == before
        tick(b)
        row = b.prm.store.task(task["id"])
        assert (row["state"], row["close_why"]) == ("done", "executed")
        from src.prm.service import event_out
        [ev] = b.prm.store.events(task["deal_id"], kinds=("platform_result",))
        assert ev["detail"]["quiet"] is True and event_out(ev)["name"] == "平台动作结果：回复是空的，没给她发消息"
        [recent] = [p for p in b.prm.snapshot()["recent"] if p["id"] == number]
        assert recent["outcome"] == "nothing_sent" and recent["final_text"] == ""
        second = b.prm.store.add_packet(
            deal_id=task["deal_id"], party_id=task["party_id"], job_id=None, chat_id=CREATOR, kind="other",
            text="好的老师～", attachments=[], intent="", slots={}, stage_proposal="", needs_attention=False, reason="",
            status="pending", route="review", meta={"draft_context": {"v": 3, "gated": True}}, tool="jst.sample_order",
            platform={"action": packet["platform"]["action"], "preview": preview_block()}, now=b.clock.now)
        refused = b.prm.decide(second, "execute")
        assert not refused["ok"] and refused["error"].startswith("这位达人 7 天内已经建过寄样单"), refused
        assert said() == before
    finally:
        stop(b)


def test_an_empty_reply_order_with_no_holding_and_owed_tell_on_settles_the_round_and_says_nothing(clock, tmp_path):
    """PRM_NO_HOLDING (1880b40) and PRM_OWED_TELL on, 自动模式 on: the bot sends her no 「稍等」 of its own; her other
    draft's 「好的稍等~」 (自动模式 sent it) opens a 没下文提醒 round; the order made with its reply emptied settles it as
    its reply would have (a person decided on her order): no reminder later, nothing to her from the order."""
    b = make(clock, tmp_path, prm_no_holding="on", prm_owed_tell="on")
    try:
        b.prm.set_auto_mode(True)
        task = opened(b)
        her(b, ADDRESS_LINE)
        answer_prepare(b, draft_block={**preview_block(), "run": {"steps": ["create", "audit"]}})
        number = b.prm.store.task(task["id"])["packet_id"]
        for _ in range(3):
            tick(b, 300)
        assert b.prm.store.packet(number)["status"] == "pending"           # (自动模式 never makes an order)
        assert b.prm.store.events(task["deal_id"], kinds=("holding_reply",)) == []     # (PRM_NO_HOLDING)
        assert CREATOR in b.prm.owed_tell.status()["rounds"]                # (her draft's 「好的稍等~」 went out)
        said = [t for c, t in b.texts if c == CREATOR]
        assert b.prm.decide(number, "execute", "")["ok"]
        mac_executes(b, number, sample_order_no="YP2611280000002")
        assert b.prm.store.packet(number)["outcome"] == "nothing_sent"
        assert b.prm.owed_tell.status()["rounds"] == {}
        for _ in range(4):
            tick(b, 15 * 60)
        assert [t for c, t in b.texts if c == CREATOR] == said
        assert not any("在等我们的下文" in t for t in admin(b))
        assert b.prm.store.task(task["id"])["state"] == "done"
    finally:
        stop(b)


# ── 2026-11-28: a question about an order placed already; her pictures, their words, their numbers ───────────────────
# What happened on the PC (the lines here are made up): her side sent a long order number and 「能帮忙加急发货不」 about
# goods they had bought (the boss then told them the warehouse was shipping it by air); the spot said sample_order and the
# admin got 「任务 3 …要寄样，我不知道寄哪几款」 and answered 不办.  And a burst of 8 pictures, screenshots of the shop's own
# item pages: the worker side is tests/test_prm_tasks_worker.py.

ORDER_SPOT = [{"kind": "sample_order", "who": "她那边", "asked": "要加急", "quote": "能帮忙加急发货不"}]


@pytest.mark.parametrize("said", [("2611280000123456789", "能帮忙加急发货不"), ("订单什么时候发货呀",),
                                  ("我们的单子物流到哪了",), ("麻烦改空运",), ("样品能加急发货吗",), ("帽子到哪了能加急吗",)])
def test_a_question_about_an_order_placed_already_opens_no_sample_task(clock, tmp_path, said):
    """Purely a question about an order placed already (an expedite, where it is, whether it shipped), nothing that could
    be a choice: no task, whatever the spot says (the real case: a long order number, then 「能帮忙加急发货不」)."""
    b = make(clock, tmp_path)
    try:
        for text in said:
            her(b, text)
        answer_spot(b, tasks=ORDER_SPOT)
        assert b.prm.store.tasks() == []
    finally:
        stop(b)


# (2026-12-01, the review: these real requests were stopped by the guard of 11-28; a missed request costs far more than a
# task the admin closes with 不办)
CHOICES = ("02和05可以寄吗？到时候单号发我", "我选好了 A7269902001，物流走顺丰", "要那个奶白的，物流用顺丰哈",
           "第3个和第5个都要，订单备注写一下")


@pytest.mark.parametrize("said", CHOICES)
def test_a_request_that_also_speaks_of_shipping_opens_its_task(clock, tmp_path, said):
    assert not ts.order_question([{"text": said}])
    b = make(clock, tmp_path)
    try:
        her(b, said)
        answer_spot(b, tasks=ORDER_SPOT)
        assert len(b.prm.store.tasks()) == 1
    finally:
        stop(b)


def test_hats_pictures_or_a_live_task_go_past_the_order_guard_and_the_drafts_vote_meets_it_too(clock, tmp_path):
    for case, lines in (("hats", ("能加急寄两顶黑色的吗",)), ("style", ("这款能加急发货吗",)),
                        ("picture", ("[图片]", "能加急发货吗")), ("boss", ("他又要新寄两个，你帮他建一下单，加急发货",)),
                        ("ship", ("选好了这两个，麻烦发货",)), ("courier", ("快递发中通哈", "这几个都要")),
                        ("when", ("这两个可以安排吗，什么时候发货",)), ("one", ("这个订单怎么样了 能催一下吗",)),
                        ("paid", ("已经付款了，能加急发货吗",))):
        b = make(clock, tmp_path / case)
        try:
            for text in lines:
                her(b, text)
            answer_spot(b, tasks=ORDER_SPOT)
            assert len(b.prm.store.tasks()) == 1, case                      # (the guard leaves it to the judgement)
        finally:
            stop(b)
    b = make(clock, tmp_path / "live")
    try:
        task = opened(b)                                                    # (her request: a live task)
        her(b, "能帮忙加急发货不")
        answer_spot(b, tasks=ORDER_SPOT)
        [same] = b.prm.store.tasks()
        assert same["id"] == task["id"] and same["lines"][-1]["text"] == "能帮忙加急发货不"
    finally:
        stop(b)
    b = make(clock, tmp_path / "draft")
    try:
        her(b, "能帮忙加急发货不")
        tick(b)
        job = b.relay.next_job(0, ("prm",))
        while job["meta"].get("op"):                                        # (the spot first: nothing in it)
            b.finish(job["id"], text=json.dumps({**SPOT, "tasks": []}, ensure_ascii=False))
            job = b.relay.next_job(0, ("prm",))
        b.finish(job["id"], draft(reply_draft="好的稍等~", task={"kind": "sample_order", "who": "她那边",
                                                                 "saw": "要加急发货", "missing": ["items"]}))
        assert b.prm.store.tasks() == []                                    # (the drafting answer's vote: the same guard)
    finally:
        stop(b)
    assert ts.order_question([{"text": "能帮忙加急发货不"}]) and not ts.order_question([{"text": "老师好"}])
    assert not ts.order_question([{"text": "能加急吗", "files": [["图片-1.jpg", "/x", 1]]}])
    assert not ts.order_question([{"text": "[图片]（图片没取到）能加急吗", "lost": 1}])
    for choice in ("能加急吗 3", "白色的能加急吗", "米的能加急吗", "卡其能催吗", "A7269902001 加急"):
        assert not ts.order_question([{"text": choice}]), choice


def test_a_preparation_says_which_line_brought_each_picture_and_counts_the_ones_past_its_cap(clock, tmp_path,
                                                                                              monkeypatch):
    monkeypatch.setattr(ts, "TASK_FILES", 2)
    b = make(clock, tmp_path)
    try:
        task = opened(b)
        party = b.prm.store.party_by_wxid(CREATOR)
        for n in range(3):
            path = tmp_path / f"p{n}.jpg"
            path.write_bytes(b"\xff\xd8\xff" + bytes([n]))
            b.prm.tasks.heard(party, f"[图片]（图里的字：均码 黑色 {n}）", clock.now, chat_id=CREATOR,
                              files=(("图片-1.jpg", str(path), 4),))
        b.prm.tasks.heard(party, "[文件]", clock.now, chat_id=CREATOR, files=(("报价.pdf", str(tmp_path / "q.pdf"), 3),))
        tick(b)
        job = take(b, ts.PREPARE_OP)
        lines = job["meta"]["lines"]
        assert [(x["text"][:4], x.get("files")) for x in lines] == [
            ("老师能寄", None), ("[图片]", 1), ("[图片]", 1), ("[图片]", None), ("[文件]", None)]
        assert job["meta"]["left_out"] == 1                                 # (the third picture; a pdf is none)
        assert [f["name"] for f in b.relay.store.files(job["id"])] == ["图片-1.jpg", "图片-1.jpg"]
        assert task["id"] == job["meta"]["task"]["id"]
    finally:
        stop(b)


def test_a_busy_chat_never_pushes_her_words_or_her_pictures_out_of_a_task(clock, tmp_path):
    """The review's case (2026-12-01): her request, 8 pictures, 「都要黑色的」, her address, then 32 lines of the group
    (ours and hers): the next preparation has every one of them (the 40 newest lines of before let the chatter push her
    colour and her address out, and a sure hat went in the photo's colour, unheld), nothing cut, the pictures numbered."""
    b = make(clock, tmp_path)
    try:
        opened(b, "老师能寄这几顶吗")
        party = b.prm.store.party_by_wxid(CREATOR)
        for n in range(8):
            b.prm.tasks.heard(party, "[图片]", clock.now, chat_id=CREATOR,
                              files=(("图片-1.jpg", str(tmp_path / f"p{n}.jpg"), 4),))
        b.prm.tasks.heard(party, "都要黑色的", clock.now, chat_id=CREATOR)
        b.prm.tasks.heard(party, ADDRESS_LINE, clock.now, chat_id=CREATOR)
        for n in range(32):
            b.prm.tasks.heard(party, f"群里的第 {n} 句", clock.now, chat_id=CREATOR, ours=n % 2 == 0)
        tick(b)
        job = take(b, ts.PREPARE_OP)
        texts = [x["text"] for x in job["meta"]["lines"]]
        assert "老师能寄这几顶吗" in texts and "都要黑色的" in texts and any("某某路" in x for x in texts)
        assert sum(1 for x in texts if x.startswith("群里的第")) == 32 and "cut" not in job["meta"]
        assert len(b.relay.store.files(job["id"])) == 8
        assert [(p["no"], p["file"]) for p in job["meta"]["pictures"]] == [(n, n - 1) for n in range(1, 9)]
    finally:
        stop(b)


def test_what_must_go_goes_ours_first_then_their_fresh_chatter_and_a_cut_is_said():
    """``kept_lines``: our own lines go first; then their oldest lines no preparation had, that hold no picture and are
    not among their newest; a line a preparation had, a picture's, their newest never go for words; past the line cap
    the oldest of any go last (her newest words stay: the review's 40 picture lines dropped her newest one)."""
    def line(n, who="her", text="一句话", **extra):
        return {"n": n, "who": who, "text": text, **extra}

    picture = [["图片-1.jpg", "/x", 1]]
    lines = [line(1, text="要黑色"), line(2, text="[图片]", files=picture), line(3, "us"), line(4, "her_side"),
             line(5, "us"), line(6, text="地址"), line(7, "boss")]
    assert ts.kept_lines(lines, 10 ** 6, 6) == ([lines[i] for i in (0, 1, 3, 4, 5, 6)], 0)       # (ours: no cut)
    keep = ts.NEWEST_KEPT
    try:
        ts.NEWEST_KEPT = 2
        assert ts.kept_lines(lines, 10 ** 6, 4) == ([lines[i] for i in (1, 3, 5, 6)], 1)           # (her oldest words)
        assert ts.kept_lines(lines, 10 ** 6, 4, used=4) == ([lines[i] for i in (0, 1, 3, 5, 6)][-4:], 1)
    finally:
        ts.NEWEST_KEPT = keep
    pictures = [line(n, text="[图片]", files=picture) for n in range(4)] + [line(9, text="地址…")]
    kept, cut = ts.kept_lines(pictures, 10 ** 6, 4)
    assert [x["n"] for x in kept] == [1, 2, 3, 9] and cut == 1                # (her newest line stays)
    words = [line(n, text="字" * 100) for n in range(1, 31)]
    kept, cut = ts.kept_lines(words, 2000, 400, used=5)       # (words over budget: the fresh old ones, never the others)
    assert [x["n"] for x in kept] == [1, 2, 3, 4, 5, *range(11, 31)] and cut == 5


def test_lines_of_theirs_cut_make_the_preparation_uncertain_and_its_draft_says_so(clock, tmp_path, monkeypatch):
    """A line of theirs had to go (the budget): ``fields.cut`` on the task, ``meta.cut`` to the worker, whose ``caution``
    becomes the draft's 要注意 (needs attention), where the admin sees it in on-mode and in the console."""
    monkeypatch.setattr(ts, "TASK_CHARS", 400)
    monkeypatch.setattr(ts, "NEWEST_KEPT", 3)
    b = make(clock, tmp_path)
    try:
        task = opened(b)
        party = b.prm.store.party_by_wxid(CREATOR)
        for n in range(12):
            b.prm.tasks.heard(party, f"她那边说的第 {n} 句" + "话" * 40, clock.now, chat_id=CREATOR, side=True)
        row = b.prm.store.task(task["id"])
        assert row["fields"]["cut"] > 0
        tick(b)
        job = take(b, ts.PREPARE_OP)
        assert job["meta"]["cut"] == row["fields"]["cut"]
        caution = f"她那边说的话太多，最早的 {row['fields']['cut']} 句没交给这次准备：每一顶都要你看一眼，对一下聊天再执行"
        answer = prepared(job, draft_block=preview_block())
        answer["caution"] = caution
        b.finish(job["id"], text=json.dumps(answer, ensure_ascii=False))
        task = b.prm.store.task(task["id"])
        packet = b.prm.store.packet(task["packet_id"])
        assert packet["needs_attention"] and packet["reason"] == caution
    finally:
        stop(b)


def test_a_picture_the_relay_did_not_find_is_numbered_counted_and_kept_to_fetch_again(clock, tmp_path):
    """The review (2026-12-01): on the drafted path the relay's problem (「一张图片在电脑上没找到…」) left a line with no file
    and nothing counted: the picture had no number, no count, no way back.  Now ``_take`` says it as data (``lost``):
    numbered, counted, its message kept for 「任务 T 好了」."""
    from unittest.mock import patch
    b = make(clock, tmp_path)
    try:
        task = opened(b)
        with patch("src.relay.service.resolve", return_value=("", "", "一张图片在电脑上没找到（可能还没下载完），没带上")):
            b.prm.handle(b.msg("[图片]", msg_type=3, media_names=["0123456789abcdef0123456789abcdef"]))
        line = b.prm.store.task(task["id"])["lines"][-1]
        assert not line.get("files") and line["lost"] == 1 and line["msg"]["media_names"]
        tick(b)
        job = take(b, ts.PREPARE_OP)
        assert job["meta"]["lost"] == 1 and job["meta"]["pictures"] == [{"no": 1, "line": 1, "lost": True}]
    finally:
        stop(b)


def test_a_picture_keeps_its_number_when_one_before_it_reaches_the_pc_later(clock, tmp_path):
    """The review (2026-12-01): pictures A, B (not on this PC), C; the admin answers 「任务 T 3 编码」 for C; 「任务 T 好了」
    fetches B: the numbers stay 1, 2, 3 (they used to be counted afresh: C became 2 and took B's answer)."""
    from unittest.mock import patch
    b = make(clock, tmp_path)
    try:
        task = opened(b)
        party = b.prm.store.party_by_wxid(CREATOR)
        kept = {"message_id": "m-b", "chat_id": CREATOR, "sender_id": CREATOR, "msg_type": 3, "timestamp": clock.now,
                "is_group": False, "media_names": ["0123456789abcdef0123456789abcdef"]}
        b.prm.tasks.heard(party, "[图片]", clock.now, chat_id=CREATOR, files=(("图片-1.jpg", str(tmp_path / "a.jpg"), 4),))
        b.prm.tasks.heard(party, "[图片]（图片没取到）", clock.now, chat_id=CREATOR, msg=kept, lost=1)
        b.prm.tasks.heard(party, "[图片]", clock.now, chat_id=CREATOR, files=(("图片-1.jpg", str(tmp_path / "c.jpg"), 4),))
        tick(b)
        job = take(b, ts.PREPARE_OP)
        assert job["meta"]["pictures"] == [{"no": 1, "line": 1, "file": 0}, {"no": 2, "line": 2, "lost": True},
                                           {"no": 3, "line": 3, "file": 1}]
        b.finish(job["id"], text=json.dumps(prepared(job, gaps=["pictures"], items=[], unresolved=[
            {"no": 2, "picture": "", "top": [], "lost": True, "why": "没到这台电脑上"},
            {"no": 3, "picture": "图片-1-2.jpg", "top": [{"style": "A7269901001", "name": "测试药盒帽"}]}]),
            ensure_ascii=False))
        assert b.prm.tasks.admin_command(f"任务 {task['id']} 3 {CODE_A}", None)().startswith(f"好的，任务 {task['id']} 第 3 顶")
        path = tmp_path / "b.jpg"
        path.write_bytes(b"\xff\xd8\xff b")
        with patch("src.relay.service.resolve", return_value=(str(path), "图片-1.jpg", "")):
            assert b.prm.tasks.admin_command(f"任务 {task['id']} 好了", None)() == f"好的，任务 {task['id']} 我再认一次图"
        tick(b)
        again = take(b, ts.PREPARE_OP)
        assert again["meta"]["pictures"] == [{"no": 1, "line": 1, "file": 0}, {"no": 2, "line": 2, "file": 1},
                                             {"no": 3, "line": 3, "file": 2}]
        assert again["meta"]["answered"]["codes"] == {"3": [CODE_A]} and again["meta"]["lost"] == 0
    finally:
        stop(b)


def test_a_task_row_of_before_has_its_pictures_numbered_once(clock, tmp_path):
    """Lines stored before numbers were (no ``pics``): numbered in order on the first preparation, kept so."""
    b = make(clock, tmp_path)
    try:
        party = b.prm.store.party_by_wxid(CREATOR)
        old = [{"n": 1, "at": clock.now, "who": "her", "text": "老师能寄吗", "chat": CREATOR, "files": [], "lost": 0},
               {"n": 2, "at": clock.now, "who": "her", "text": "[图片]（图片没取到）", "chat": CREATOR, "files": [],
                "lost": 1},
               {"n": 3, "at": clock.now, "who": "her", "text": "[图片]", "chat": CREATOR,
                "files": [["图片-1.jpg", str(tmp_path / "x.jpg"), 4]], "lost": 0}]
        task_id = b.prm.store.add_task(deal_id=deal(b)["id"], party_id=party["id"], kind="sample_order",
                                       opened_by="her", chat_id=CREATOR, window_from=0, lines=old, now=clock.now)
        b.prm.tasks._load()["due"][str(task_id)] = 0
        tick(b)
        job = take(b, ts.PREPARE_OP)
        assert job["meta"]["pictures"] == [{"no": 1, "line": 1, "lost": True}, {"no": 2, "line": 2, "file": 0}]
        assert [x.get("pics") for x in b.prm.store.task(task_id)["lines"]] == [None, [1], [2]]
    finally:
        stop(b)


def test_a_preparation_that_runs_long_keeps_going_while_it_beats_and_three_that_fail_wait_for_a_person(clock, tmp_path):
    """The review (2026-12-01): a preparation was cancelled WAIT_SEC after it was queued whatever its heartbeats, queued
    again without an attempt counted, for ever.  Now a worker's heartbeats keep it up to PREP_MAX_SEC; one that runs out
    is cancelled (its heartbeat says so) and counted; after MAX_ATTEMPTS in a row the task waits for a person, the admin
    told once; 「任务 T 好了」 prepares it again."""
    b = make(clock, tmp_path)
    try:
        task = opened(b)
        for attempt in range(1, ts.MAX_ATTEMPTS + 1):
            tick(b)
            job = take(b, ts.PREPARE_OP)
            for _ in range(11):                                              # (11 minutes, a beat a minute)
                b.clock.now += 60
                assert b.relay.heartbeat(job["id"], {"steps": 0, "doing": "准备寄样单", "plan": ""}) == {"cancel": False}
                b.prm.tasks._last = 0.0
                b.prm.tick()
            b.clock.now += ts.PREP_MAX_SEC
            b.prm.tasks._last = 0.0
            b.prm.tick()
            assert b.relay.heartbeat(job["id"], {"steps": 0, "doing": "准备寄样单", "plan": ""}) == {"cancel": True}
            row = b.prm.store.task(task["id"])
            assert row["attempts"] == attempt
            if attempt < ts.MAX_ATTEMPTS:
                assert row["state"] == "open"
                b.clock.now += ts.RETRY_SEC
        assert row["state"] == "waiting_admin"
        [told] = [t for t in admin(b) if "准备了" in t]
        assert told.splitlines()[0] == f"任务 {task['id']} 准备了 3 次都没成：准备了 36 分钟还没做完"
        assert told.splitlines()[-2:] == [f"回「任务 {task['id']} 好了」：再准备一次",
                                          f"回「任务 {task['id']} 不办」：这件事不办了，她那边请直接在微信里回"]
        b.clock.now += ts.RETRY_SEC * 3
        b.prm.tasks._last = 0.0
        b.prm.tick()
        assert [j for j in b.relay.store.list_jobs(limit=50) if j["status"] == "pending"] == []   # (no loop)
        b.prm.tasks.admin_command(f"任务 {task['id']} 好了", None)()
        tick(b)
        assert take(b, ts.PREPARE_OP)["meta"]["task"]["id"] == task["id"]
    finally:
        stop(b)


def test_a_preparation_nobody_takes_is_queued_again_without_an_attempt(clock, tmp_path):
    """No worker took it (the worker is away): cancelled WAIT_SEC after it was queued and queued again RETRY_SEC later,
    not counted, as before."""
    b = make(clock, tmp_path)
    try:
        task = opened(b)
        tick(b)
        tick(b, ts.WAIT_SEC + 5)
        assert b.prm.store.task(task["id"])["attempts"] == 0
        tick(b, ts.RETRY_SEC + 5)
        assert take(b, ts.PREPARE_OP)["meta"]["task"]["id"] == task["id"]
    finally:
        stop(b)


def test_her_picture_in_a_takeover_reaches_the_task_with_the_words_read_off_it(clock, tmp_path):
    """A takeover blocks drafting, never the task (4.1): the picture's line has the words PRM_PICTURE_TEXT reads off it,
    as a draft's line has them (a screenshot of a shop page is settled by them)."""
    from test_picture_text import Ocr, her_picture
    from src.prm import picture_text
    b = make(clock, tmp_path)
    try:
        b.prm.picture_text = picture_text.PictureText(Ocr(["测试贝雷帽", "¥399", "均码 白色"]))
        task = opened(b)
        b.prm.deal_action("mode", {"deal_id": deal(b)["id"], "mode": "human"})
        her_picture(b, tmp_path)
        line = b.prm.store.task(task["id"])["lines"][-1]
        assert line["text"] == "[图片]（图里的字：测试贝雷帽 / ¥399 / 均码 白色）" and line["files"][0][0] == "图片-1.jpg"
    finally:
        stop(b)


def test_her_picture_read_too_late_to_draft_reaches_the_task_or_is_counted(clock, tmp_path):
    """A line read later than PRM_CATCHUP_HOURS is judged all the same: its picture is fetched for the task (once a bare
    「[图片]」 with no file, no number, not counted); one that cannot be fetched is 「（图片没取到）」, counted as lost."""
    from unittest.mock import patch
    from test_picture_text import picture
    b = make(clock, tmp_path)
    try:
        task = opened(b)
        old = clock.now - b.prm._catchup_sec - 3600
        path = picture(tmp_path, "wechat-old.png")
        with patch("src.relay.service.resolve", return_value=(str(path), "图片-1.jpg", "")):
            b.prm.handle(b.msg("[图片]", msg_type=3, ts=old))
        with patch("src.relay.service.resolve", return_value=("", "", "这台电脑上没有")):
            b.prm.handle(b.msg("[图片]", msg_type=3, ts=old + 1))
        first, second = b.prm.store.task(task["id"])["lines"][-2:]
        assert first["text"] == "[图片]" and first["files"][0][0] == "图片-1.jpg" and first["lost"] == 0
        assert second["text"] == "[图片]（图片没取到）" and not second.get("files") and second["lost"] == 1
    finally:
        stop(b)


def test_a_picture_asked_about_says_why_and_a_hat_off_her_screenshot_says_so(clock, tmp_path):
    b = make(clock, tmp_path)
    try:
        task = opened(b)
        answer_prepare(b, gaps=["pictures"], items=[], unresolved=[
            {"no": 2, "picture": "图片-1-2.jpg", "top": [], "why": "图库没对成（对图超时）"},
            {"no": 3, "picture": "", "top": []}])
        [line] = [t for t in admin(b) if "认不准" in t]
        assert "· 第 2 顶：她的第 2 张图，图库没对成（对图超时）" in line
        assert "· 第 3 顶：她的第 3 张图，图库里没有像的" in line                  # (no why: as before)
        assert task["id"] == b.prm.store.task(task["id"])["id"]
        assert f"回「任务 {task['id']} 好了」" not in line
    finally:
        stop(b)
    said = ts.Tasks._hat_line([{"no": 1, "code": "A7269902001A-F", "colour_name": "米白", "how": "截图上的价格",
                                "colour": "chip", "held": True}])
    assert said == "A7269902001A-F 米白（第 1 张图，按截图上的价格和颜色猜的，截图上选的颜色，要你看一眼）"


# ── 2026-12-01 (review of f93a683): an order never runs while its task is prepared again, a result is never dropped ──

CODE_B = "A7269901001B-F"
TWO_HATS = [hat_item(CODE_A, "米白", how="对图有把握", colour="index"),
            hat_item(CODE_B, "黑色", how="对图有把握", colour="index")]


def ready_told(b, items=TWO_HATS):
    """A ready order (two hats by default) told in WeChat: ``(task, its draft's number, its notice)``."""
    task = opened(b)
    her(b, ADDRESS_LINE)
    answer_prepare(b, draft_block=preview_block(codes=[i["code"] for i in items]), items=list(items))
    number = b.prm.store.task(task["id"])["packet_id"]
    tick(b, 5)
    [notice] = [t for t in admin(b) if t.startswith(f"#{number} 草稿")]
    return task, number, notice


def unquoted(b, text):
    return {**b.msg(text, chat=ADMIN), "sender_id": ADMIN}


def refused_everywhere(b, number, why):
    """「执行」 quoting the notice, 「执行 N」, the console's 批准并执行 and 改了再执行: each refused with ``why``; the console
    card says it; the draft still waits."""
    [notice] = [t for t in admin(b) if t.startswith(f"#{number} 草稿")][-1:]
    for msg in (quoting(b, "执行", notice), unquoted(b, f"执行 {number}")):
        matched, reply, _ = b.prm.wechat_review.answer(msg)
        assert matched and reply == f"#{number} 没执行：{why}", reply
    for text in (None, "改过的话～"):
        out = b.prm.decide(number, "execute", text)
        assert not out["ok"] and out["error"] == why and out["code"] == "task_again", out
    [card] = [p for p in b.prm.snapshot()["pending"] if p["id"] == number]
    assert card["platform"]["can_execute"] is False and why in card["platform"]["problems"]
    assert b.prm.store.packet(number)["status"] == "pending"


def test_an_order_whose_hats_the_admin_changed_never_runs_until_its_new_preparation_is_in(clock, tmp_path):
    """The reviewer's case: the ready draft waits and was told; 「任务 T 去掉 编码」; quoting the old notice + 「执行」 made
    the OLD order (the removed hat in it) and the new preparation was dropped without a word.  Now every way to run it
    says why not, a restart keeps it so (the mark is the task's own row), and the new preparation's order (without the
    hat) is that draft's, its number kept (2026-12-01, r2), told again on its number (「第 2 次通知」)."""
    b = make(clock, tmp_path, prm_wechat_review="on")
    try:
        task, number, notice = ready_told(b)
        n = task["id"]
        assert say(b, f"任务 {n} 去掉 {CODE_B}") == (f"好的，任务 {n} 不寄 {CODE_B} 了"
                                                 + ts.AGAIN_SOON.format(sec=ts.ANSWER_SETTLE_SEC))
        why = f"任务 {n} 在重新准备（你刚改了帽子），等新的通知再回"
        refused_everywhere(b, number, why)
        b.prm.set_auto_mode(True)                       # (自动模式 never runs a platform action either)
        assert ts.Tasks(b.prm, config(prm_tasks="on", prm_draft_context="on")).stop_text(
            b.prm.store.packet(number)) == why          # (a restart: the task's row says it)
        prep = take(b, ts.PREPARE_OP) if pending_preps(b) else next_prep(b)
        assert b.prm.decide(number, "execute")["error"] == why           # (being prepared: still refused)
        b.finish(prep["id"], text=json.dumps(prepared(prep, draft_block=preview_block(codes=[CODE_A]),
                                                      items=[TWO_HATS[0]]), ensure_ascii=False))
        row = b.prm.store.task(n)
        assert row["state"] == "ready" and row["packet_id"] == number and ts.AGAIN_KEY not in row["fields"]
        assert b.prm.store.packet(number)["status"] == "pending"
        assert [p["id"] for p in b.prm.store.packets() if p["tool"] == "jst.sample_order"] == [number]
        tick(b, 5)
        [fresh] = [t for t in admin(b) if t.startswith(f"#{number} 草稿（第 2 次通知）")]
        assert fresh.splitlines()[1] == (f"上一条 #{number} 的通知以后有变化：重新准备过了（你刚改了帽子），下面是新的单。"
                                         "上一条作废了，请看这一条再回")
        assert CODE_B[-3:] not in fresh.splitlines()[2]
        matched, reply, _ = b.prm.wechat_review.answer(quoting(b, "执行", notice))
        assert matched and reply == f"#{number} {wr.STALE_TEXT}", reply         # (the old notice: never)
        assert b.prm.store.packet(number)["status"] == "pending"
        matched, reply, _ = b.prm.wechat_review.answer(quoting(b, "执行", fresh))
        assert matched and b.prm.store.packet(number)["status"] == "executing", reply
        assert b.prm.store.packet(number)["platform"]["action"]["items"][0]["skus"] == [{"sku_id": DY_SKU2, "qty": 1}]
    finally:
        stop(b)


def next_prep(b):
    tick(b, ts.ANSWER_SETTLE_SEC + 1)              # (2026-12-01: the admin's answers settle first)
    return take(b, ts.PREPARE_OP)


def test_her_later_line_holds_the_order_and_the_same_order_back_is_runnable_again_told_when_someone_tried(
        clock, tmp_path):
    """Her later line the spot joins to the task prepares it again: the draft is held (「她那边后来又说了话」); the new
    preparation is the same order: the same draft, the same number, runnable again from its old notice; the admin who
    tried 「执行」 meanwhile hears it in one line (AGAIN_SAME), nobody tried: not a word (as before)."""
    for tried in (True, False):
        b = make(clock, tmp_path / str(tried), prm_wechat_review="on")
        try:
            task, number, notice = ready_told(b)
            n = task["id"]
            her(b, "老师黑色那顶也要哈")
            answer_spot(b)
            why = f"任务 {n} 在重新准备（她那边后来又说了话），等新的通知再回"
            assert b.prm.tasks.stop_text(b.prm.store.packet(number)) == why
            if tried:
                matched, reply, _ = b.prm.wechat_review.answer(quoting(b, "执行", notice))
                assert reply == f"#{number} 没执行：{why}"
            before = len(admin(b))
            prep = next_prep(b)
            b.finish(prep["id"], text=json.dumps(prepared(prep, draft_block=preview_block(codes=[CODE_A, CODE_B]),
                                                          items=list(TWO_HATS)), ensure_ascii=False))
            row = b.prm.store.task(n)
            assert (row["state"], row["packet_id"]) == ("ready", number) and ts.AGAIN_KEY not in row["fields"]
            told = [t for t in admin(b)[before:] if t.startswith("任务")]      # (her other draft's notice aside)
            assert told == ([ts.AGAIN_SAME.format(task=n, n=number)] if tried else []), told
            matched, reply, _ = b.prm.wechat_review.answer(quoting(b, "执行", notice))
            assert matched and b.prm.store.packet(number)["status"] == "executing", reply
        finally:
            stop(b)


def test_a_new_preparation_that_finds_its_old_order_being_made_tells_the_admin(clock, tmp_path):
    """A path not closed put the old order into executing while it was prepared again (here: moved by hand): the new,
    different order is not made a second draft, and the admin is told in WeChat (AGAIN_GONE), never a silent drop."""
    b = make(clock, tmp_path, prm_wechat_review="on")
    try:
        task, number, _ = ready_told(b)
        n = task["id"]
        say(b, f"任务 {n} 去掉 {CODE_B}")
        prep = next_prep(b)
        assert b.prm.store.move(number, ("pending",), "executing")
        before = len(admin(b))
        b.finish(prep["id"], text=json.dumps(prepared(prep, draft_block=preview_block(codes=[CODE_A]),
                                                      items=[TWO_HATS[0]]), ensure_ascii=False))
        assert [p["id"] for p in b.prm.store.packets() if p["tool"] == "jst.sample_order"] == [number]
        assert admin(b)[before:] == [ts.AGAIN_GONE.format(task=n, n=number, note="要改请到聚水潭改（待审核的单能改）")]
    finally:
        stop(b)


def test_a_preparation_again_with_no_result_is_told_once_and_the_order_stays_held(clock, tmp_path):
    """The worker never answers (down, paused): AGAIN_WAIT_SEC after the change the admin hears it once (AGAIN_LATE),
    the order still does not run; a 「任务 T 不办」 drops it as ever."""
    b = make(clock, tmp_path, prm_wechat_review="on")
    try:
        task, number, _ = ready_told(b)
        n = task["id"]
        say(b, f"任务 {n} 去掉 {CODE_B}")
        late = ts.AGAIN_LATE.format(trial="", task=n, n=number, minutes=20)
        for _ in range(3):
            tick(b, 300)
        assert late not in admin(b)                     # (15 minutes: not yet)
        for _ in range(8):
            tick(b, 300)
        assert admin(b).count(late) == 1 and b.prm.decide(number, "execute")["code"] == "task_again"
        assert say(b, f"任务 {n} 不办") == f"好的，任务 {n} 不办了" and b.prm.store.packet(number)["status"] == "dropped"
    finally:
        stop(b)


def test_a_newer_preparation_that_asks_the_admin_keeps_the_old_order_held_and_an_ended_task_too(clock, tmp_path):
    """The new preparation ends in a question to the admin (its pictures): the old order is not runnable meanwhile
    (AGAIN_GAP_STOP); the task ended with it waiting (48 hours, no answer): AGAIN_ENDED_STOP."""
    b = make(clock, tmp_path, prm_wechat_review="on")
    try:
        task, number, _ = ready_told(b)
        n = task["id"]
        say(b, f"任务 {n} 1 {CODE_A}")
        prep = next_prep(b)
        b.finish(prep["id"], text=json.dumps(prepared(prep, gaps=["pictures"], items=[], unresolved=[
            {"no": 2, "picture": "图片-2.jpg", "top": [{"style": "A7269901001", "name": "测试药盒帽"}]}]),
            ensure_ascii=False))
        assert b.prm.decide(number, "execute")["error"] == ts.AGAIN_GAP_STOP.format(task=n, what="还差认不准的帽子",
                                                                                   n=number)
        tick(b, ts.END_SEC + 60)
        assert b.prm.store.task(n)["state"] == "ended"
        assert b.prm.decide(number, "execute")["error"] == ts.AGAIN_ENDED_STOP.format(task=n, n=number)
    finally:
        stop(b)


def test_the_notice_counts_the_order_s_pieces_and_lets_执行_run_only_when_its_hats_are_the_order_s(clock, tmp_path):
    """The reviewer's case: the worker's list named one hat while the order made three pieces (two SKUs, one twice) and
    「执行」 ran it.  Now the head counts the action's pieces, a hat made twice says 「× 2」, and the notice lets 「执行」
    run only when its hats are the codes 聚水潭's preview makes (``order_codes``): another list, or a preview that does
    not say, sends the admin to the console."""
    cases = {"differs": ([TWO_HATS[0]], None, wr.ORDER_DIFFERS),
             "unknown": ([TWO_HATS[0]], {CODE_A: 1}, wr.ORDER_UNKNOWN),
             "agrees": (list(TWO_HATS), None, None)}
    for name, (items, said, end) in cases.items():
        b = make(clock, tmp_path / name, prm_wechat_review="on")
        try:
            task = opened(b)
            her(b, ADDRESS_LINE)
            tick(b)
            job = take(b, ts.PREPARE_OP)
            block = preview_block(codes={CODE_A: 2, CODE_B: 1})
            if said is not None:                        # (the preview's JSON says another order than the action)
                block["steps"][0]["raw"] = json.dumps({"goods": [{"skus": [{"itemCode": c, "qty": q}
                                                                           for c, q in said.items()]}]})
            b.finish(job["id"], text=json.dumps(prepared(job, draft_block=block, items=items), ensure_ascii=False))
            number = b.prm.store.task(task["id"])["packet_id"]
            tick(b, 5)
            [notice] = [t for t in admin(b) if t.startswith(f"#{number} 草稿")]
            rows = notice.splitlines()
            assert rows[0] == f"#{number} 草稿 · 小美的寄样单：3 顶 · 抖音 …{ACCOUNT[-4:]} · 中通 · 佛山", name
            assert rows[1].startswith("· A7269901001：A-F 米白" + (" × 2" if said is None else "")), (name, rows)
            matched, reply, _ = b.prm.wechat_review.answer(quoting(b, "执行", notice))
            if end is None:
                assert rows[1] == "· A7269901001：A-F 米白 × 2、B-F 黑色" and rows[-1].startswith(f"回「执行 {number}」")
                assert matched and b.prm.store.packet(number)["status"] == "executing", reply
            else:
                assert rows[-1] == end and b.prm.store.wechat_review(number)["preview"] == "", (name, rows)
                assert matched and b.prm.store.packet(number)["status"] == "pending", reply
        finally:
            stop(b)


def test_a_group_name_with_a_phone_number_is_masked_in_the_ready_notices(clock, tmp_path):
    """The reviewer's case: a group named with a phone number went whole into the compact notice's where-line; the
    tasks side's console line (no PRM_WECHAT_REVIEW) has the same mask now."""
    b = make(clock, tmp_path)
    try:
        task = opened(b)
        b.prm.tasks._group_meta = lambda t: {"channel": "group", "group_name": "小美13812345678合作群"}
        line = b.prm.tasks._group_line(b.prm.store.task(task["id"]))
        assert "13812345678" not in line and line.startswith("发在群「小美") and line.endswith("合作群」里，不是她的私聊")
    finally:
        stop(b)


def test_a_reply_line_says_what_goes_with_no_words():
    assert ts.reply_line("") == ts.reply_line("﻿ ​") == "建好以后什么都不发给她（回复是空的）"
    assert ts.reply_line("", 2) == "建好以后只发 2 个文件给她（没有文字）"
    assert ts.reply_line(" 好的老师～ ") == "建好以后发给她：「好的老师～」"


# ── 2026-12-01 (review of f93a683): after an order made with its reply emptied ──────────────────────────────────

def quiet_order(b, text=""):
    task = opened(b)
    her(b, ADDRESS_LINE)
    answer_prepare(b, draft_block={**preview_block(), "run": {"steps": ["create", "audit"]}})
    number = b.prm.store.task(task["id"])["packet_id"]
    assert b.prm.decide(number, "execute", text)["ok"]
    return task, number


def test_an_order_made_with_nothing_said_is_no_answer_to_her_and_the_next_draft_hears_the_truth(clock, tmp_path):
    """Nothing went to her: it is no answer (``has_answer``: 「写开场白」 is still hers), never 「标为发错了」 (API too:
    the gate of its kind untouched), and the next draft job hears the order was made and she was told nothing
    (QUIET_OUTBOUND, as the worker's 「运营没发这份草稿，达人没看到」), never an empty reply the operator 「改过再发」.
    A reply of invisible marks only is the same empty reply."""
    import importlib.util
    from src.prm import service as svc
    spec = importlib.util.spec_from_file_location("wk_quiet", Path(__file__).resolve().parents[1]
                                                  / "tools/claude_relay/worker.py")
    wk = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(wk)
    b = make(clock, tmp_path)
    try:
        task, number = quiet_order(b, "﻿​ ")
        assert b.prm.store.packet(number)["final_text"] == ""
        assert b.prm.store.has_answer(task["deal_id"]) is False             # (executing: nothing said yet either)
        mac_executes(b, number, sample_order_no="YP2612010000001")
        assert b.prm.store.packet(number)["outcome"] == "nothing_sent"
        assert b.prm.store.has_answer(task["deal_id"]) is False
        gate = b.prm.store.gate("other")
        out = b.prm.decide(number, "wrong")
        assert out == {"ok": False, "error": svc.QUIET_WRONG} and not b.prm.store.packet(number)["wrong"]
        assert b.prm.store.gate("other") == gate
        party = b.prm.store.party_by_wxid(CREATOR)
        [item] = [i for i in b.prm._outbound(task["deal_id"], party["id"], b.clock.now) if i.get("kind") == "other"]
        assert item["what"] == "dropped" and item["draft"].startswith(svc.QUIET_OUTBOUND) and "text" not in item
        block = wk.sent_block([item])
        assert "运营没发这份草稿，达人没看到" in block and svc.QUIET_OUTBOUND in block
        assert "<our_reply>" not in block and "改过再发" not in block
    finally:
        stop(b)


def test_an_order_made_with_nothing_said_whose_job_was_cancelled_or_came_late_says_nothing_was_to_go(clock,
                                                                                                    tmp_path):
    """Verified while its job was cancelled: red, but worded for it (QUIET_CANCELLED: the order is there, nothing was to
    go to her), never 「请核对后自己回达人」; a result that comes after the bot gave up: the same (QUIET_LATE)."""
    from src.prm import service as svc
    b = make(clock, tmp_path)
    try:
        task, number = quiet_order(b)
        b.prm._platform_finished(b.prm.store.packet(number), platforms.record(platforms.VERIFIED, []), b.clock.now,
                                 cancelled=True)
        done = b.prm.store.packet(number)
        assert (done["status"], done["error"]) == ("failed", svc.QUIET_CANCELLED)
        assert "自己回达人" not in done["error"]
        b2 = make(clock, tmp_path / "late")
        try:
            task2, late = quiet_order(b2)
            b2.prm._platform_finished(b2.prm.store.packet(late), platforms.record("UNKNOWN", ["没人接手"]), b2.clock.now)
            b2.prm._platform_finished(b2.prm.store.packet(late), platforms.record(platforms.VERIFIED, []), b2.clock.now)
            [notice] = [n["text"] for n in b2.prm.store.deal(task2["deal_id"])["notices"]
                        if n["key"] == f"platform:{late}"]
            assert notice.endswith(svc.QUIET_LATE) and "请运营处理" not in notice
        finally:
            stop(b2)
    finally:
        stop(b)


def test_only_a_quiet_action_may_go_without_words_and_invisible_marks_are_none():
    sample = platforms.check_action({"action": "jst.sample_order", "shop": "dy", "creator_platform": "dy",
                                     "creator_account": ACCOUNT, "items": [{"item_id": DY_ITEM2, "skus": [
                                         {"sku_id": DY_SKU2, "qty": 1}]}]})
    channel = {"action": "dy.channel_goods", "item_id": DY_ITEM2, "creator_platform_id": "5100000000000002",
               "title_prefix": "【小美专属】"}
    assert platforms.blank_reply("﻿ ​\n") and not platforms.blank_reply("好")
    assert platforms.reply_problems("﻿", sample) == []
    assert "回复是空的" in " ".join(platforms.reply_problems("​", channel))


def test_a_picture_not_on_this_pc_is_named_with_its_number_while_the_others_are_ready(clock, tmp_path):
    """The review (2026-12-01): a picture that did not reach the PC was a note only when the others resolved, and the
    on-mode notices show no notes.  The worker makes it one of the 「认不准」 by its number: the question names it, with
    「任务 T 好了」; a 「没来得及比」 one says so before its candidates."""
    b = make(clock, tmp_path)
    try:
        task = opened(b)
        answer_prepare(b, gaps=["pictures"], unresolved=[
            {"no": 2, "picture": "", "top": [], "lost": True,
             "why": f"没到这台电脑上：在电脑微信里点开它（聊天记录里的要点开那份记录），再回「任务 {task['id']} 好了」"},
            {"no": 3, "picture": "图片-1-3.jpg", "top": [{"style": "A7269901001", "name": "测试药盒帽"}],
             "why": "认不准（没来得及比）"}])
        [line] = [t for t in admin(b) if "认不准" in t]
        assert line.splitlines()[0] == f"任务 {task['id']} 小美要寄 3 顶，2 顶我认不准，别的都准备好了"
        assert "· 第 2 顶：她的第 2 张图，没到这台电脑上：在电脑微信里点开它（聊天记录里的要点开那份记录），再回「任务" in line
        assert "· 第 3 顶：她的第 3 张图，认不准（没来得及比），像 A7269901001「测试药盒帽」" in line
        assert f"回「任务 {task['id']} 好了」：没到电脑上的那几张你在电脑微信里点开过了，我再认一次" in line.splitlines()
    finally:
        stop(b)


# ── 2026-12-01 (r2, the owner: 「好复杂」): a candidate's letter, answers that settle, the draft keeps its number, the
# admin's courier ──────────────────────────────────────────────────────────────────────────────────────────────────

STYLE_X, STYLE_Y, STYLE_Z, STYLE_W = "A7269902001", "A7269902002", "A7269902003", "A7269902004"
SOON = ts.AGAIN_SOON.format(sec=ts.ANSWER_SETTLE_SEC)


def top(*pairs):
    """A picture's candidates as the worker of 2026-12-01 sends them: ``(letter, style, name)`` each."""
    return [{"style": s, "name": name, **({"mark": m} if m else {})} for m, s, name in pairs]


THREE = top(("a", STYLE_X, "测试贝雷帽"), ("b", STYLE_Y, "测试渔夫帽"), ("c", STYLE_Z, "测试礼帽"))


def asked(b, unresolved, items=()):
    """A preparation that asks about her pictures (``unresolved``): the task, its question notice."""
    task = opened(b)
    answer_prepare(b, gaps=["pictures"], items=list(items), unresolved=unresolved)
    [line] = [t for t in admin(b) if "认不准" in t]
    return task, line


def test_the_letter_and_courier_answers_parse_only_their_shapes():
    assert ts.parse_answer("任务 4 3 a") == ("mark", 4, (("3", "a"),))
    assert ts.parse_answer("任务 4 1 b 3 A") == ("mark", 4, (("1", "b"), ("3", "a")))
    assert ts.parse_answer("任务4 1b、3a。") == ("mark", 4, (("1", "b"), ("3", "a")))
    assert ts.parse_bare("3 a") == ("mark", (("3", "a"),)) and ts.parse_bare("1 b，3 c！") == (
        "mark", (("1", "b"), ("3", "c")))
    assert ts.parse_bare("a") == ts.parse_bare("Ａ") == ("mark", (("", "a"),))     # (the one picture asked about)
    for said, code in (("顺丰", "SF"), ("改顺丰", "SF"), ("中通快递", "ZTO"), ("发圆通", "YTO"), ("ems", "EMS"), ("邮政", "EMS"),
                       ("换成京东", "JD"), ("极兔", "JTSD"), ("德邦", "DBL")):
        assert ts.parse_answer(f"任务 4 {said}") == ("courier", 4, (code,)), said
        assert ts.parse_bare(said) == ("courier", (code,)), said
    for no in ("任务 4 3 ab", "任务 4 a", "任务 4 3 a？", "任务 4 3 a…", "任务 4 0 a", "任务 4 顺丰吗",
               "任务 4 顺丰？", "任务 4 发顺丰吧", "任务 4 3 A7269901001A-F a", "任务 4 3 a\n谢谢", "任务 4 联邦"):
        assert ts.parse_answer(no) is None, no
    for no in ("ab", "a…", "a？", "3 a 谢谢", "顺丰吗", "0 a", "a b", "顺丰 3 a"):
        assert ts.parse_bare(no) is None, no


def test_an_unsure_pictures_candidates_have_letters_and_a_letter_picks_its_style(clock, tmp_path):
    """The question names each candidate with its letter (as the worker's sheet does); 「任务 T 3 a」, quoting it 「3 a」
    or just 「a」 (it asks about one picture) picks that candidate's style, kept for the next preparation; a letter or a
    picture that names nothing is refused with one line, nothing changed."""
    b = make(clock, tmp_path)
    try:
        task, line = asked(b, [{"no": 3, "picture": "图片-3.jpg", "top": THREE}])
        n = task["id"]
        rows = line.splitlines()
        assert (f"· 第 3 顶：她的第 3 张图，a 像 {STYLE_X}「测试贝雷帽」，b 也像 {STYLE_Y}「测试渔夫帽」，"
                f"c 也像 {STYLE_Z}「测试礼帽」") in rows
        assert rows.index(f"回「任务 {n} 3 a」：第 3 张图就是 a 那款（引用这条只回「a」也行）") < rows.index(
            f"回「任务 {n} 3 编码」：第 3 张图寄这个编码（几个颜色写几个编码，空格隔开；一张图发一条）")
        for typed, refused in ((f"任务 {n} 3 e", f"任务 {n} 第 3 张图没有 e：可以回 a、b、c，或者回编码「任务 {n} 3 编码」"),
                               (f"任务 {n} 5 a", f"任务 {n} 第 5 张图没有候选可挑：要寄哪顶就回「任务 {n} 5 编码」"),
                               (f"任务 {n} 3 a 3 b", f"任务 {n} 第 3 张图写了两次：一张图只挑一个")):
            assert say(b, typed) == refused, typed
        assert "answered" not in b.prm.store.task(n)["fields"] and pending_preps(b) == []
        assert b.prm.tasks.quoted(quoting(b, "a", line)) == f"好的，任务 {n} 第 3 张图是 a：{STYLE_X}" + SOON
        assert b.prm.tasks.quoted(quoting(b, "3 b", line)) == f"好的，任务 {n} 第 3 张图是 b：{STYLE_Y}"
        assert b.prm.store.task(n)["fields"]["answered"] == {"styles": {"3": STYLE_Y}}      # (the last answer wins)
        assert say(b, f"任务 {n} 3 c") == f"好的，任务 {n} 第 3 张图是 c：{STYLE_Z}"
        prep = next_prep(b)
        assert prep["meta"]["answered"] == {"styles": {"3": STYLE_Z}}
        assert prep["meta"]["marks"] == {"3": {"a": STYLE_X, "b": STYLE_Y, "c": STYLE_Z}}
        # (a code given for that picture afterwards wins over the letter, and the other way round)
        assert say(b, f"任务 {n} 3 {STYLE_X}A-F").startswith(f"好的，任务 {n} 第 3 顶用 {STYLE_X}A-F")
        assert b.prm.store.task(n)["fields"]["answered"] == {"codes": {"3": [f"{STYLE_X}A-F"]}}
        say(b, f"任务 {n} 3 a")
        assert b.prm.store.task(n)["fields"]["answered"] == {"styles": {"3": STYLE_X}}
    finally:
        stop(b)


def test_several_pictures_in_one_answer_and_an_old_letter_never_picks_another_style(clock, tmp_path):
    """Two pictures asked about: 「任务 T 1 a 3 b」 (quoting: 「1 a 3 b」), a lone 「a」 asks which picture.  Prepared
    again, picture 3 is offered another candidate: the worker keeps 「a」 for the style it named and gives the new one a
    letter never used for that picture, so 「3 b」 from the older notice still picks what it picked there; a letter never
    offered is refused with the newest question's letters.  A worker whose letters do not fit what was offered: that
    picture has none (codes only), the letters of before stand."""
    b = make(clock, tmp_path)
    try:
        two = top(("a", STYLE_X, "测试贝雷帽"), ("b", STYLE_Y, "测试渔夫帽"))
        task, line = asked(b, [{"no": 1, "picture": "图片-1.jpg", "top": two},
                               {"no": 3, "picture": "图片-3.jpg", "top": two}])
        n = task["id"]
        assert (f"回「任务 {n} 1 a 3 a」：第 1 张图是 a、第 3 张图是 a（引用这条回「1 a 3 a」也行）") in line.splitlines()
        assert b.prm.tasks.quoted(quoting(b, "a", line)) == f"任务 {n} 问了 2 张图：写上图号，比如「1 a」"
        her(b, "老师这两顶都要哈")                       # (prepared again: picture 3 now offered W first, X kept as a)
        answer_spot(b)
        answer_prepare(b, gaps=["pictures"], items=[], unresolved=[
            {"no": 1, "picture": "图片-1.jpg", "top": two},
            {"no": 3, "picture": "图片-3.jpg", "top": top(("c", STYLE_W, "测试草帽"), ("a", STYLE_X, "测试贝雷帽"))}])
        [newest] = [t for t in admin(b) if "认不准" in t and "测试草帽" in t]
        assert f"· 第 3 顶：她的第 3 张图，c 像 {STYLE_W}「测试草帽」，a 也像 {STYLE_X}「测试贝雷帽」" in newest.splitlines()
        assert say(b, f"任务 {n} 3 d") == f"任务 {n} 第 3 张图没有 d：可以回 c、a，或者回编码「任务 {n} 3 编码」"
        # (the older notice's 「3 b」, quoted or typed: still the style it offered there)
        assert b.prm.tasks.quoted(quoting(b, "1 a 3 b", line)) == (
            f"好的，任务 {n} 第 1 张图是 a：{STYLE_X}，第 3 张图是 b：{STYLE_Y}" + SOON)
        fields = b.prm.store.task(n)["fields"]
        assert fields["answered"] == {"styles": {"1": STYLE_X, "3": STYLE_Y}}
        assert fields["marks"]["3"] == {"a": STYLE_X, "b": STYLE_Y, "c": STYLE_W}
        assert fields["offered"] == {"1": ["a", "b"], "3": ["c", "a"]}
        # a worker that names another style with a letter of before: no letters for that picture, the table stands
        prep = next_prep(b)
        b.finish(prep["id"], text=json.dumps(prepared(prep, gaps=["pictures"], items=[], unresolved=[
            {"no": 3, "picture": "图片-3.jpg", "top": top(("b", STYLE_Z, "测试礼帽"))}]), ensure_ascii=False))
        fields = b.prm.store.task(n)["fields"]
        assert fields["marks"]["3"] == {"a": STYLE_X, "b": STYLE_Y, "c": STYLE_W} and "offered" not in fields
        assert fields["unresolved"][0]["top"] == [{"style": STYLE_Z, "name": "测试礼帽"}]
        [last] = [t for t in admin(b) if "认不准" in t][-1:]
        assert f"· 第 3 顶：她的第 3 张图，像 {STYLE_Z}「测试礼帽」" in last.splitlines()
        assert not any(r.startswith(f"回「任务 {n} 3 ") and "那款" in r for r in last.splitlines())
    finally:
        stop(b)


def test_an_older_workers_question_has_no_letters_and_only_codes_are_taken(clock, tmp_path):
    """A worker from before (no ``mark``): the question is as it was, word for word; a letter is refused (NO_MARKS),
    quoted or typed; a code works as ever."""
    b = make(clock, tmp_path)
    try:
        task, line = asked(b, [{"no": 1, "picture": "图片-1.jpg", "top": [
            {"style": "A7269901002", "name": "测试药盒帽二"}, {"style": "A7269901001", "name": "测试药盒帽"}]}])
        n = task["id"]
        assert line.splitlines()[1:3] == [
            "· 第 1 顶：她的第 1 张图，像 A7269901002「测试药盒帽二」，也像 A7269901001「测试药盒帽」",
            f"回「任务 {n} 1 编码」：第 1 张图寄这个编码（几个颜色写几个编码，空格隔开；一张图发一条）"]
        refused = f"任务 {n} 的通知没有 a、b 这样的候选可挑：请回编码，比如「任务 {n} 3 编码」"
        assert say(b, f"任务 {n} 1 a") == refused and b.prm.tasks.quoted(quoting(b, "a", line)) == refused
        assert "marks" not in b.prm.store.task(n)["fields"]
        assert say(b, f"任务 {n} 1 A7269901002A-F").startswith(f"好的，任务 {n} 第 1 顶用 A7269901002A-F")
    finally:
        stop(b)


def test_a_picked_candidate_fixes_the_style_only_and_what_it_lets_go_is_this_orders_alone(clock, tmp_path):
    """A letter fixes the STYLE only (review of b737566 #5; it was: a colour she named made the hat his and confirmed it
    for the deal for good).  The worker holds the picked hats as a photo-sure match's (the colour her picture shows of
    the style goes, any other is held); the bot keeps what went with the draft (``meta.task.picked``) and writes no
    confirmation for the deal: a code of a style he never picked is none of them.  What went is not 「撤销了…」 at
    approval, never offered for 「对过图了」, and the new preview of that order lets it go again (its job's confirmed
    codes); a later order of hers starts from nothing."""
    from src.prm import draft_context as dc
    b = make(clock, tmp_path, prm_wechat_review="on")
    try:
        task, line = asked(b, [{"no": 1, "picture": "图片-1.jpg", "top": THREE},
                               {"no": 3, "picture": "图片-3.jpg", "top": THREE}])
        n = task["id"]
        say(b, f"任务 {n} 1 a 3 b")
        her(b, ADDRESS_LINE)
        prep = next_prep(b)
        items = [hat_item(f"{STYLE_X}A-F", "米白", how=ts.PICK_HOW, colour="index", style=STYLE_X),
                 hat_item(f"{STYLE_Y}B-F", "黑色", no=3, how=ts.PICK_HOW, colour="named", held=True, style=STYLE_Y),
                 hat_item(f"{STYLE_Z}A-F", "卡其", no=3, how=ts.PICK_HOW, colour="named", style=STYLE_Z)]
        answer = prepared(prep, items=items, draft_block=preview_block(codes=[i["code"] for i in items]))
        answer["draft"]["photo_confirmed"] = [f"{STYLE_X}A-F"]          # (the job's gate let it go as a confirmed one)
        b.finish(prep["id"], text=json.dumps(answer, ensure_ascii=False))
        number = b.prm.store.task(n)["packet_id"]
        packet = b.prm.store.packet(number)
        assert packet["meta"]["task"]["picked"] == [f"{STYLE_X}A-F"] == dc.picked_of(packet)
        assert b.prm.store.photo_confirmations(task["deal_id"]) == []   # (nothing for the deal, ever)
        assert dc.withdrawn(packet, {}) == [] and f"{STYLE_X}A-F" not in dc.confirmable(packet)
        [card] = [p for p in b.prm.snapshot()["pending"] if p["id"] == number]
        assert card["platform"]["can_execute"] and not any(h["code"] == f"{STYLE_X}A-F" for h in card["photo_held"])
        tick(b, 5)
        [ready_line] = ready_notices(b)
        assert f"· {STYLE_X}：A-F 米白（你挑的款，颜色照图认的）" in ready_line.splitlines()
        assert f"{STYLE_Y}：B-F 黑色（你挑的款，她说的颜色）" in ready_line
        assert b.prm._repreview(b.prm.store.packet(number), b.clock.now)["ok"]
        [again] = [j for j in b.relay.store.list_jobs(limit=50) if job_meta(j).get("op") == "platform_preview"]
        ctx = job_meta(again)["draft_context"]
        assert f"{STYLE_X}A-F" in ctx["confirmed"] and f"{STYLE_X}A-F" in ctx["named"]
        assert f"{STYLE_X}A-F" not in b.prm._draft_context_meta(task["deal_id"])["confirmed"]   # (her next order's)
    finally:
        stop(b)


def test_answers_close_together_prepare_once_and_the_wait_is_said_once(clock, tmp_path):
    """The real case (2026-12-01, made up): 「任务 4 1 编码」 「任务 4 2 编码」 「任务 4 3 编码」 「任务 4 加 编码」 within a
    minute were four preparations, two drafts, four 「好的…再准备一次」.  Now each answer is understood in its own short
    line, the first one says the wait once, and ANSWER_SETTLE_SEC after the LAST one the task is prepared once with all
    of them; 「好了」 prepares at once."""
    b = make(clock, tmp_path, prm_wechat_review="on")
    try:
        task, _ = asked(b, [{"no": k, "picture": f"图片-{k}.jpg", "top": THREE} for k in (1, 2, 3)])
        n = task["id"]
        replies = []
        for k, said in enumerate((f"任务 {n} 1 {STYLE_X}A-F", f"任务 {n} 2 {STYLE_Y}A-F", f"任务 {n} 3 {STYLE_Z}A-F",
                                  f"任务 {n} 加 {STYLE_W}A-F")):
            replies.append(say(b, said))
            tick(b, 15)                                  # (15 s apart: each within the last one's settle time)
            assert pending_preps(b) == [], k
        assert replies == [f"好的，任务 {n} 第 1 顶用 {STYLE_X}A-F" + SOON, f"好的，任务 {n} 第 2 顶用 {STYLE_Y}A-F",
                           f"好的，任务 {n} 第 3 顶用 {STYLE_Z}A-F", f"好的，任务 {n} 加上 {STYLE_W}A-F（不跟图）"]
        tick(b, ts.ANSWER_SETTLE_SEC)
        [prep] = pending_preps(b)
        assert job_meta(prep)["answered"] == {"codes": {"1": [f"{STYLE_X}A-F"], "2": [f"{STYLE_Y}A-F"],
                                                        "3": [f"{STYLE_Z}A-F"]}, "added": [f"{STYLE_W}A-F"]}
        tick(b, 60)
        assert len(pending_preps(b)) == 1                # (one preparation, one draft to come)
        # 「好了」 after an answer: prepared at once, nothing waits for the settle time
        b2 = make(clock, tmp_path / "ok")
        try:
            t2, _ = asked(b2, [{"no": 1, "picture": "图片-1.jpg", "top": THREE}])
            assert say(b2, f"任务 {t2['id']} 1 a").endswith(SOON)
            assert say(b2, f"任务 {t2['id']} 好了") == f"好的，任务 {t2['id']} 我再认一次图"
            tick(b2, 6)
            assert len(pending_preps(b2)) == 1
        finally:
            stop(b2)
    finally:
        stop(b)


def test_an_answer_while_its_preparation_runs_cancels_it_and_a_result_of_older_answers_is_dropped(clock, tmp_path):
    """A preparation of the task that is queued or running when the admin answers again is cancelled (the worker sees
    it at its next heartbeat); whatever it still answers makes no draft; one whose answer was read while the admin
    answered (``fields.gen``) is dropped too.  The next one has every answer; one draft."""
    b = make(clock, tmp_path, prm_wechat_review="on")
    try:
        task, _ = asked(b, [{"no": k, "picture": f"图片-{k}.jpg", "top": THREE} for k in (1, 2)])
        n = task["id"]
        say(b, f"任务 {n} 1 a")
        old = next_prep(b)                               # (taken: running)
        assert old["meta"]["answered"] == {"styles": {"1": STYLE_X}}
        assert say(b, f"任务 {n} 2 b") == f"好的，任务 {n} 第 2 张图是 b：{STYLE_Y}" + SOON
        assert b.relay.store.get(old["id"])["cancel_requested"]
        b.finish(old["id"], text=json.dumps(prepared(old, draft_block=preview_block()), ensure_ascii=False))
        assert [p for p in b.prm.store.packets() if p["tool"] == "jst.sample_order"] == []
        new = next_prep(b)
        assert new["meta"]["answered"] == {"styles": {"1": STYLE_X, "2": STYLE_Y}}
        # (the race: its answer taken off the queue while the admin answered: its result is of older answers)
        say(b, f"任务 {n} 1 c")
        stale = b.prm.store.task(n)
        b.prm.tasks._prepared(stale, prepared(new, draft_block=preview_block()), new, b.clock.now,
                              gen=new["meta"]["prm_gen"] if "prm_gen" in job_meta(new) else 0)
        assert [p for p in b.prm.store.packets() if p["tool"] == "jst.sample_order"] == []
        last = next_prep(b)
        b.finish(last["id"], text=json.dumps(prepared(last, draft_block=preview_block()), ensure_ascii=False))
        assert len([p for p in b.prm.store.packets() if p["tool"] == "jst.sample_order"]) == 1
    finally:
        stop(b)


def test_her_line_joins_the_admins_answers_and_never_cuts_their_settle_time_short(clock, tmp_path):
    b = make(clock, tmp_path)
    try:
        task, _ = asked(b, [{"no": 1, "picture": "图片-1.jpg", "top": THREE}])
        say(b, f"任务 {task['id']} 1 a")
        due = b.prm.tasks._load()["due"][str(task["id"])]
        her(b, "老师这顶也行")
        answer_spot(b)
        assert b.prm.tasks._load()["due"][str(task["id"])] >= due and pending_preps(b) == []
        prep = next_prep(b)
        assert "老师这顶也行" in [x["text"] for x in prep["meta"]["lines"]]
    finally:
        stop(b)


def test_the_admin_sets_the_courier_and_the_waiting_order_keeps_its_number(clock, tmp_path):
    """「任务 T 顺丰」: the task's courier from now on (it wins over hers), prepared again under the settle rules, the
    order waiting keeps its number and is told again (「第 2 次通知」, its head 顺丰); asked again: nothing to prepare.
    Quoting the ready draft's own notice, 「中通」 alone is that task's answer.  A courier this PC does not have (its
    worker says which: ``couriers``) is refused, nothing changed."""
    b = make(clock, tmp_path, prm_wechat_review="on")
    try:
        task = opened(b)
        her(b, ADDRESS_LINE)
        answer_prepare(b, draft_block=preview_block(), couriers=["ZTO", "SF"])
        number = b.prm.store.task(task["id"])["packet_id"]
        n = task["id"]
        tick(b, 5)
        [first] = [t for t in admin(b) if t.startswith(f"#{number} 草稿")]
        assert " · 中通 · " in first.splitlines()[0]
        assert say(b, f"任务 {n} 京东") == (f"任务 {n}：这台电脑寄样只配了中通、顺丰，用不了京东（要用得先在 worker 的 "
                                            "config.json 里 platforms.jst_logistics 加上 JD）")
        assert say(b, f"任务 {n} 顺丰") == f"好的，任务 {n} 改发顺丰" + SOON
        refused_everywhere(b, number, f"任务 {n} 在重新准备（你刚改了快递），等新的通知再回")
        prep = next_prep(b)
        assert prep["meta"]["answered"] == {"courier": "SF"}
        b.finish(prep["id"], text=json.dumps(prepared(prep, draft_block=preview_block(logistics="SF"),
                                                      couriers=["ZTO", "SF"]), ensure_ascii=False))
        assert b.prm.store.task(n)["packet_id"] == number
        tick(b, 5)
        [again] = [t for t in admin(b) if t.startswith(f"#{number} 草稿（第 2 次通知）")]
        assert " · 顺丰 · " in again.splitlines()[0]
        assert again.splitlines()[1].startswith(f"上一条 #{number} 的通知以后有变化：重新准备过了（你刚改了快递）")
        assert say(b, f"任务 {n} 顺丰") == f"好的，任务 {n} 就用顺丰（现在这一单已经是顺丰）"
        tick(b, ts.ANSWER_SETTLE_SEC + 1)
        assert pending_preps(b) == [] and b.prm.store.task(n)["state"] == "ready"
        assert b.prm.tasks.quoted(quoting(b, "中通", again)) == f"好的，任务 {n} 改发中通" + SOON
        assert b.prm.store.task(n)["fields"]["answered"] == {"courier": "ZTO"}
        # (any other word quoting the draft notice is the draft's, as ever)
        assert b.prm.tasks.quoted(quoting(b, "1", again)) is None
    finally:
        stop(b)


def test_the_ready_notice_says_one_line_about_hurry_and_a_courier_it_could_not_use(clock, tmp_path):
    """Her side asked to hurry (加急 / 急 / 尽快) and named no courier: one line with the answer to give, the courier
    stays the default (never upgraded by the bot); 「不急」 is none; this PC with no 顺丰 says so; her own courier or the
    admin's this PC cannot use: said; the courier she or he set and the order has: nothing."""
    b = make(clock, tmp_path)
    try:
        task = opened(b)
        n = task["id"]
        row = b.prm.store.task(n)
        zto, sf = {"logistics": "ZTO"}, {"logistics": "SF"}

        def line(said=(), action=zto, **fields):
            lines = [{"at": row["window_from"] + 60, "who": "her", "text": t} for t in said]
            return b.prm.tasks._courier_point({**row, "lines": lines, "fields": {**row["fields"], **fields}}, action)

        for words in (["老师能加急吗"], ["麻烦尽快寄"], ["有点急哈"], ["急用，明天拍"]):
            assert line(words) == f"她那边说要加急：要改顺丰就回「任务 {n} 顺丰」", words
        for words in (["不急不急"], ["不着急哈"], ["老师能寄吗"], ["[图片]（图里的字：加急 顺丰包邮）"], ["加急，发顺丰"]):
            assert line(words) == "", words
        assert line(["加急"], sf) == ""
        assert line(["加急"], couriers=["ZTO"]) == "她那边说要加急：这台电脑寄样只配了中通，换不了顺丰"
        assert line(["发顺丰哈"], extracted={"courier": "顺丰"}, couriers=["ZTO"]) == (
            "她说要顺丰，这台电脑寄样只配了中通，这一单是中通")
        assert line(["发顺丰哈"], sf, extracted={"courier": "顺丰"}) == ""
        assert line([], answered={"courier": "SF"}, couriers=["ZTO"]) == "你要的顺丰这台电脑寄样用不了（只配了中通），这一单是中通"
        assert line(["加急"], sf, answered={"courier": "SF"}) == ""
        # (the ready notice carries it, the head the default courier)
        her(b, "老师麻烦加急哈")
        her(b, ADDRESS_LINE)
        answer_prepare(b, draft_block=preview_block())
        [ready_line] = ready_notices(b)
        assert " · 中通 · " in ready_line.splitlines()[0]
        assert f"· 她那边说要加急：要改顺丰就回「任务 {n} 顺丰」" in ready_line.splitlines()
    finally:
        stop(b)


def test_a_kept_number_deletes_its_old_sheets_and_forgets_a_new_preview_of_the_old_order(clock, tmp_path):
    """The draft keeps its number: the sheets of the old order are deleted (her photo is on them), the new ones kept;
    a new preview of the old order still on its way never lands on the new one; without 微信里审批草稿 one console line
    says it was prepared again, on its number."""
    b = make(clock, tmp_path)
    try:
        task = opened(b)
        her(b, ADDRESS_LINE)
        tick(b, ts.ANSWER_SETTLE_SEC + 1)
        job = take(b, ts.PREPARE_OP)
        answer = prepared(job, draft_block=preview_block())
        answer["draft"]["operator_files"] = [held_sheet(b, job)]
        b.finish(job["id"], text=json.dumps(answer, ensure_ascii=False))
        number = b.prm.store.task(task["id"])["packet_id"]
        [old_sheet] = [Path(f["path"]) for f in b.prm.store.packet(number)["meta"]["operator_files"]]
        assert old_sheet.exists()
        assert b.prm._repreview(b.prm.store.packet(number), b.clock.now)["ok"]      # (a new preview on its way)
        late = take(b, "platform_preview")             # (the Mac is on it)
        say(b, f"任务 {task['id']} 加 {CODE_B}")
        prep = next_prep(b)
        answer = prepared(prep, draft_block=preview_block(codes=[CODE_A, CODE_B]), items=list(TWO_HATS))
        answer["draft"]["operator_files"] = [held_sheet(b, prep)]
        b.finish(prep["id"], text=json.dumps(answer, ensure_ascii=False))
        packet = b.prm.store.packet(number)
        [new_sheet] = [Path(f["path"]) for f in packet["meta"]["operator_files"]]
        assert new_sheet.exists() and not old_sheet.exists()
        assert not packet["platform"].get("previewing") and not packet["platform"].get("preview_key")
        b.finish(late["id"], text=json.dumps(preview_block(), ensure_ascii=False))
        assert len(b.prm.store.packet(number)["platform"]["action"]["items"][0]["skus"]) == 2      # (never the late one)
        assert [t for t in admin(b) if t.startswith(f"#{number} 重新准备过了：小美的寄样单：2 顶")]
    finally:
        stop(b)


# ── review of b737566 (2026-12-01): nothing made that nobody saw, no answer swallowed ────────────────────────────────

def two_hat_result(b, prep):
    """The preparation ``prep`` answers with the two-hat order (CODE_A, CODE_B)."""
    b.finish(prep["id"], text=json.dumps(prepared(prep, draft_block=preview_block(codes=[CODE_A, CODE_B]),
                                                  items=list(TWO_HATS)), ensure_ascii=False))


def skus(packet) -> list:
    return [s["sku_id"] for it in packet["platform"]["action"]["items"] for s in it["skus"]]


def card_of(b, number) -> dict:
    [card] = [p for p in b.prm.snapshot()["pending"] if p["id"] == number]
    return card


@pytest.mark.parametrize("edited", [None, "老师给您寄一顶米白的哈"])     # 批准并执行 / 改了再执行 (written for one hat)
def test_a_console_decision_for_what_a_card_showed_before_its_draft_was_prepared_again_is_refused(
        clock, tmp_path, monkeypatch, edited):
    """The reviewer's case (#1): the card showed the one-hat order; the draft was prepared again on its number (two
    hats); the console's 批准并执行 / 改了再执行 (POST /api/prm/packets, the id only) ran the two-hat order, the reply
    written for one went with it.  Now each card has a ``version`` (``draft_version``: its words, files, action,
    preview, number of previews) and the console sends back the one it showed: another one now is refused in one line
    (VERSION_CHANGED, ``code`` version_changed), nothing changes; a page of before (no version) is refused for a draft
    prepared or previewed again since it was made.  The card of now runs.  A reply edited and kept for the old order
    (``final_text``) does not stay on the new one."""
    from src.prm import service as svc
    from src.web import server
    b = make(clock, tmp_path, prm_wechat_review="on")
    try:
        task, number, _ = ready_told(b, items=[TWO_HATS[0]])
        shown = card_of(b, number)
        assert CODE_B not in json.dumps(shown, ensure_ascii=False) and len(skus(b.prm.store.packet(number))) == 1
        assert b.prm.store.move(number, ("pending",), "pending", final_text="给您寄一顶哈", edited=1)
        n = task["id"]
        say(b, f"任务 {n} 加 {CODE_B}")
        two_hat_result(b, next_prep(b))
        packet = b.prm.store.packet(number)
        assert b.prm.store.task(n)["packet_id"] == number and len(skus(packet)) == 2
        assert packet["final_text"] is None and not packet["edited"]
        monkeypatch.setattr(server, "_prm", b.prm)
        refused = {"ok": False, "error": svc.VERSION_CHANGED.format(why="重新准备了"), "code": "version_changed"}
        extra = {"text": edited} if edited else {}
        assert server._prm_packet({"id": number, "action": "execute", "version": shown["version"], **extra}) == refused
        assert server._prm_packet({"id": number, "action": "execute", **extra}) == refused   # (a page of before)
        assert b.prm.store.packet(number)["status"] == "pending"
        now = card_of(b, number)
        assert now["version"] != shown["version"] and CODE_B in json.dumps(now, ensure_ascii=False)
        out = server._prm_packet({"id": number, "action": "execute", "version": now["version"], **extra})
        assert out["ok"], out
        job = mac_executes(b, number)
        assert len(job["meta"]["action"]["items"][0]["skus"]) == 2
        assert b.prm.store.packet(number)["final_text"] == (edited or b.prm.store.packet(number)["text"])
    finally:
        stop(b)


def test_a_card_version_follows_a_new_preview_and_a_page_of_before_acts_only_on_a_draft_never_changed(
        clock, tmp_path, monkeypatch):
    """A draft never prepared or previewed again: a request with no version (a page loaded before 2026-12-01) acts as
    ever; previewed again since: refused (「重新预览了」) until the card of now is sent back.  The version moves with the
    new preview's answer, never with an edit typed in the console's box (the words the draft holds stay)."""
    from src.prm import service as svc
    from src.web import server
    b = make(clock, tmp_path, prm_wechat_review="on")
    try:
        _, number, _ = ready_told(b, items=[TWO_HATS[0]])
        first = card_of(b, number)["version"]
        assert svc.version_changed(b.prm.store.packet(number), None) == ""          # (never changed: as ever)
        assert b.prm._repreview(b.prm.store.packet(number), b.clock.now)["ok"]
        job = take(b, "platform_preview")
        b.finish(job["id"], text=json.dumps({**preview_block(codes=[CODE_A]), "draft_context": {"v": 3, "gated": True}},
                                            ensure_ascii=False))
        second = card_of(b, number)["version"]
        assert second != first
        monkeypatch.setattr(server, "_prm", b.prm)
        refused = {"ok": False, "error": svc.VERSION_CHANGED.format(why="重新预览了"), "code": "version_changed"}
        assert server._prm_packet({"id": number, "action": "execute"}) == refused
        assert server._prm_packet({"id": number, "action": "execute", "version": first}) == refused
        assert server._prm_packet({"id": number, "action": "execute", "text": "改过的话～", "version": second})["ok"]
    finally:
        stop(b)


def test_a_courier_answer_while_another_courier_is_settling_queued_or_running_is_prepared_again(clock, tmp_path):
    """The reviewer's case (#2): 「任务 T 顺丰」 was being prepared when 「任务 T 中通」 came: told 「就用中通（现在这一单已经
    是中通）」, nothing cancelled, the order became 顺丰.  Now while any preparation of the task is settling, queued or
    running, a courier answer goes the normal way: it cancels that one and is prepared again with every answer; 「已经是」
    only when nothing is in flight and the waiting order has it."""
    for when in ("settling", "running"):
        b = make(clock, tmp_path / when, prm_wechat_review="on")
        try:
            task = opened(b)
            her(b, ADDRESS_LINE)
            answer_prepare(b, draft_block=preview_block(), couriers=["ZTO", "SF"])
            n = task["id"]
            number = b.prm.store.task(n)["packet_id"]
            tick(b, 5)
            admin(b)
            assert say(b, f"任务 {n} 顺丰") == f"好的，任务 {n} 改发顺丰" + SOON
            running = next_prep(b) if when == "running" else None
            reply = say(b, f"任务 {n} 中通")
            assert reply == f"好的，任务 {n} 改发中通" + (SOON if running else ""), when
            if running:
                assert b.relay.store.get(running["id"])["cancel_requested"]
                b.finish(running["id"], text=json.dumps(prepared(running, draft_block=preview_block(logistics="SF"),
                                                                 couriers=["ZTO", "SF"]), ensure_ascii=False))
                assert b.prm.store.packet(number)["platform"]["action"]["logistics"] == "ZTO"   # (never the SF one)
            prep = next_prep(b)
            assert prep["meta"]["answered"] == {"courier": "ZTO"}
            before = len(admin(b))
            b.finish(prep["id"], text=json.dumps(prepared(prep, draft_block=preview_block(), couriers=["ZTO", "SF"]),
                                                 ensure_ascii=False))
            assert b.prm.store.packet(number)["platform"]["action"]["logistics"] == "ZTO"
            assert admin(b)[before:] == [ts.AGAIN_SAME.format(task=n, n=number)]
            tick(b, 60)
            assert pending_preps(b) == []
            assert b.prm.decide(number, "execute")["ok"]
        finally:
            stop(b)


def test_an_answer_landing_while_a_result_is_applied_is_never_swallowed(clock, tmp_path, monkeypatch):
    """The reviewer's case (#3): an answer of the admin's landing between the preparation's check and its writes was
    swallowed: its mark taken off, the draft runnable without it.  Now the result's writes are one step under the
    tasks' lock with the answers' generation checked in it (``_current``): an answer that came before that step drops
    the result (the old order stays, held, its preparation due); one that comes while it runs waits for the lock and
    then holds the refilled order.  Either way the newest answer is prepared, nothing runs before."""
    import threading
    why = None
    for where in ("before", "inside"):
        b = make(clock, tmp_path / where, prm_wechat_review="on")
        try:
            task, number, _ = ready_told(b, items=[TWO_HATS[0]])
            n = task["id"]
            why = f"任务 {n} 在重新准备（你刚改了帽子），等新的通知再回"
            say(b, f"任务 {n} 加 {CODE_B}")
            prep = next_prep(b)
            replies, waited = [], []
            if where == "before":                     # (the router thread answers while the result is read)
                real = b.prm.tasks._ready_lines

                def lines(*a, **k):
                    if not replies:
                        replies.append(say(b, f"任务 {n} 去掉 {CODE_B}"))
                    return real(*a, **k)

                monkeypatch.setattr(b.prm.tasks, "_ready_lines", lines)
            else:                                     # (... or while it is written: another thread, the lock held)
                real = b.prm.tasks._refill
                thread = threading.Thread(target=lambda: replies.append(say(b, f"任务 {n} 去掉 {CODE_B}")))

                def refill(*a, **k):
                    if not waited:
                        thread.start()
                        thread.join(0.5)
                        waited.append(thread.is_alive())  # (waiting for the lock: never between the writes)
                    return real(*a, **k)

                monkeypatch.setattr(b.prm.tasks, "_refill", refill)
            two_hat_result(b, prep)
            if where == "inside":
                thread.join(10)
                assert waited == [True]
            assert replies == [f"好的，任务 {n} 不寄 {CODE_B} 了" + SOON], replies
            assert len(skus(b.prm.store.packet(number))) == (1 if where == "before" else 2)
            assert str(n) in b.prm.tasks._load()["due"] and b.prm.store.task(n)["state"] == "open"
            assert b.prm.tasks.stop_text(b.prm.store.packet(number)) == why
            assert b.prm.decide(number, "execute")["code"] == "task_again"
            last = next_prep(b)
            assert last["meta"]["answered"] == {"removed": [CODE_B]}
            b.finish(last["id"], text=json.dumps(prepared(last, draft_block=preview_block(codes=[CODE_A]),
                                                          items=[TWO_HATS[0]]), ensure_ascii=False))
            assert len(skus(b.prm.store.packet(number))) == 1 and b.prm.tasks.stop_text(b.prm.store.packet(number)) == ""
        finally:
            monkeypatch.undo()
            stop(b)


def test_a_late_new_preview_of_the_old_order_never_lands_on_the_refilled_draft(clock, tmp_path, monkeypatch):
    """The reviewer's case (#4): a new preview of the one-hat order was being written when the two-hat result refilled
    the draft: the old action came back under the new order's lines, and the console ran it.  Now the preview's write
    is conditional on its own ``preview_key`` (a refill drops it): the refilled order stays; and a new preview asked
    with a draft read before a refill marks and previews the order the draft holds now."""
    b = make(clock, tmp_path, prm_wechat_review="on")
    try:
        task, number, _ = ready_told(b, items=[TWO_HATS[0]])
        n = task["id"]
        assert b.prm._repreview(b.prm.store.packet(number), b.clock.now)["ok"]      # (a new preview of the 1-hat order)
        late = take(b, "platform_preview")
        say(b, f"任务 {n} 加 {CODE_B}")
        prep = next_prep(b)
        answer = json.dumps(prepared(prep, draft_block=preview_block(codes=[CODE_A, CODE_B]), items=list(TWO_HATS)),
                            ensure_ascii=False)
        real, fired = platforms.check_block, []

        def check_block(raw, *a, **k):
            if not fired and isinstance(raw, dict) and raw.get("late_marker"):
                fired.append(1)                       # (the preparation's answer is used right now: another thread)
                b.prm.tasks._on_prepare({**prep, "status": "done", "result_text": answer}, "done", prep["meta"])
                assert len(skus(b.prm.store.packet(number))) == 2
            return real(raw, *a, **k)

        monkeypatch.setattr(platforms, "check_block", check_block)
        b.finish(late["id"], text=json.dumps({**preview_block(), "late_marker": True,
                                              "draft_context": {"v": 3, "gated": True}}, ensure_ascii=False))
        monkeypatch.undo()
        packet = b.prm.store.packet(number)
        assert fired and len(skus(packet)) == 2 and packet["meta"]["task"]["hats"] == [CODE_A, CODE_B]
        assert not packet["platform"].get("previewing") and b.prm.store.task(n)["state"] == "ready"
        assert b.prm.decide(number, "execute")["ok"]
        job = mac_executes(b, number)
        assert len(job["meta"]["action"]["items"][0]["skus"]) == 2
        # (a new preview asked with the draft as read before a refill: the order it holds now)
        b2 = make(clock, tmp_path / "stale", prm_wechat_review="on")
        try:
            t2, n2, _ = ready_told(b2, items=[TWO_HATS[0]])
            stale = b2.prm.store.packet(n2)
            say(b2, f"任务 {t2['id']} 加 {CODE_B}")
            two_hat_result(b2, next_prep(b2))
            assert b2.prm._repreview(stale, b2.clock.now)["ok"]
            fresh = b2.prm.store.packet(n2)
            assert len(skus(fresh)) == 2 and fresh["platform"]["previewing"] and fresh["platform"]["preview_key"]
            again = take(b2, "platform_preview")
            assert len(again["meta"]["action"]["items"][0]["skus"]) == 2
            assert again["meta"]["preview_key"] == fresh["platform"]["preview_key"]
        finally:
            stop(b2)
    finally:
        stop(b)


def test_an_older_worker_never_hears_a_courier_claimed_it_did_not_apply(clock, tmp_path):
    """The reviewer's case (#6): an older worker (no ``couriers``, it ignores the admin's) got 「改发顺丰」 and then 「单
    没有变，照那条通知回「执行」就能建」.  Now the answer says the change will be tried (COURIER_TRY), the same order
    back says plainly the courier did not change and why it may be (AGAIN_SAME_COURIER), and a notice of an order whose
    courier is not his says it (COURIER_UNCHANGED): never a made-up list of this PC's couriers."""
    b = make(clock, tmp_path, prm_wechat_review="on")
    try:
        task = opened(b)
        her(b, ADDRESS_LINE)
        answer_prepare(b, draft_block=preview_block())                  # (no ``couriers``: a worker from before)
        n = task["id"]
        number = b.prm.store.task(n)["packet_id"]
        tick(b, 5)
        admin(b)
        assert say(b, f"任务 {n} 顺丰") == f"好的，任务 {n} 改发顺丰" + ts.COURIER_TRY.format(name="顺丰") + SOON
        prep = next_prep(b)
        before = len(admin(b))
        b.finish(prep["id"], text=json.dumps(prepared(prep, draft_block=preview_block()), ensure_ascii=False))
        tick(b, 5)
        said = [t for t in admin(b)[before:] if t.startswith("任务")]
        assert said == [ts.AGAIN_SAME_COURIER.format(task=n, want="顺丰", got="中通",
                                                     why="这台电脑的 worker 可能是旧的，或者没配顺丰", n=number)]
        assert ts.AGAIN_SAME.format(task=n, n=number) not in said
        row = b.prm.store.task(n)
        assert b.prm.tasks._courier_point(row, {"logistics": "ZTO"}) == (
            "你要的顺丰没改成，这一单还是中通：这台电脑的 worker 可能是旧的，或者没配顺丰")
        assert b.prm.tasks._courier_point(row, {"logistics": "SF"}) == ""
        assert "只配了" not in b.prm.tasks._courier_point(row, {"logistics": "ZTO"})
    finally:
        stop(b)


def test_words_that_say_not_to_hurry_never_bring_the_hurry_line(clock, tmp_path):
    """The reviewer's case (#7): 「不用加急」「不要着急哈」「不需要加急的」 brought 「她那边说要加急」.  A negation before
    急 (不 / 别 / 没 / 无须 …, a few words between) is none; asking whether it can hurry still is one."""
    b = make(clock, tmp_path)
    try:
        task = opened(b)
        row = b.prm.store.task(task["id"])
        urgent = f"她那边说要加急：要改顺丰就回「任务 {task['id']} 顺丰」"
        for words, line in (("不用加急", ""), ("不要着急哈", ""), ("不需要加急的", ""), ("别急哈老师", ""),
                            ("没那么急", ""), ("无需加急", ""), ("能不能加急", urgent), ("要不要加急呀", urgent),
                            ("不用改地址，加急哈", urgent), ("可以尽快吗", urgent)):
            lines = [{"at": row["window_from"] + 60, "who": "her", "text": words}]
            assert b.prm.tasks._courier_point({**row, "lines": lines}, {"logistics": "ZTO"}) == line, words
    finally:
        stop(b)


def test_a_lone_letter_is_read_by_the_notice_the_bot_told_never_by_the_quotes_own_words(clock, tmp_path):
    """「a」 quoting a question: the pictures that question asked about as the bot told it (``fields.notices``), never
    the lines the quote shows (WeChat may cut a quote: one of two pictures in view).  A quote of the older question
    still means its picture; one that is no told question, or too short to tell two apart, asks for the number."""
    b = make(clock, tmp_path)
    try:
        two = top(("a", STYLE_X, "测试贝雷帽"), ("b", STYLE_Y, "测试渔夫帽"))
        task, both = asked(b, [{"no": 1, "picture": "图片-1.jpg", "top": two},
                               {"no": 3, "picture": "图片-3.jpg", "top": two}])
        n = task["id"]
        cut = both[:both.index("· 第 3 顶")]          # (the quote WeChat cut: only picture 1's letters in view)
        assert "第 1 张图，a 像" in cut and "第 3 张图" not in cut
        assert b.prm.tasks.quoted(quoting(b, "a", cut)) == f"任务 {n} 问了 2 张图：写上图号，比如「1 a」"
        her(b, "老师第一张不用了")
        answer_spot(b)
        answer_prepare(b, gaps=["pictures"], items=[], unresolved=[{"no": 3, "picture": "图片-3.jpg", "top": two}])
        [one] = [t for t in admin(b) if "认不准" in t][-1:]
        assert one != both
        assert b.prm.tasks.quoted(quoting(b, "a", one)) == f"好的，任务 {n} 第 3 张图是 a：{STYLE_X}" + SOON
        assert b.prm.tasks.quoted(quoting(b, "b", both)) == f"任务 {n} 问了 2 张图：写上图号，比如「1 b」"
        assert b.prm.tasks.quoted(quoting(b, "a", f"任务 {n} 别的话")) == ts.NOTICE_UNKNOWN.format(task=n)
        assert b.prm.tasks.quoted(quoting(b, "a", one.splitlines()[0][:6])) == ts.NOTICE_UNKNOWN.format(task=n)
    finally:
        stop(b)


def test_a_draft_older_than_the_wechat_reviews_cutoff_gets_a_line_when_it_is_prepared_again(clock, tmp_path):
    """微信里审批草稿 on, but the draft waited from before its cutoff (the console's: never told in WeChat): prepared
    again on its number, one line says so (the review never tells it, so nothing else would)."""
    b = make(clock, tmp_path, prm_wechat_review="on")
    try:
        task = opened(b)
        her(b, ADDRESS_LINE)
        answer_prepare(b, draft_block=preview_block(codes=[CODE_A]), items=[TWO_HATS[0]])
        number = b.prm.store.task(task["id"])["packet_id"]
        b.prm.wechat_review._since = b.clock.now + 60          # (it began waiting before the review's cutoff)
        tick(b, 5)
        assert not [t for t in admin(b) if t.startswith(f"#{number} 草稿")]
        say(b, f"任务 {task['id']} 加 {CODE_B}")
        two_hat_result(b, next_prep(b))
        tick(b, 5)
        assert [t for t in admin(b) if t.startswith(f"#{number} 重新准备过了：小美的寄样单：2 顶")]
        assert not [t for t in admin(b) if t.startswith(f"#{number} 草稿")]
    finally:
        stop(b)


def test_not_sending_the_order_while_it_is_prepared_again_ends_the_task_and_cancels_the_preparation(clock, tmp_path):
    """「不发 N」 on the task's order while the admin's change is being prepared: the preparation is cancelled, the task
    ends as for a 「不发」 on a ready order (``dropped``); what the preparation still answers makes no draft."""
    for when in ("queued", "running"):
        b = make(clock, tmp_path / when, prm_wechat_review="on")
        try:
            task, number, notice = ready_told(b, items=[TWO_HATS[0]])
            n = task["id"]
            say(b, f"任务 {n} 加 {CODE_B}")
            tick(b, ts.ANSWER_SETTLE_SEC + 1)
            [prep] = pending_preps(b)
            if when == "running":
                prep = take(b, ts.PREPARE_OP)
            matched, reply, _ = b.prm.wechat_review.answer(unquoted(b, f"不发 {number}"))
            assert matched and b.prm.store.packet(number)["status"] == "dropped", reply
            tick(b, 5)
            row = b.prm.store.task(n)
            assert (row["state"], row["close_why"]) == ("dropped", "不发")
            assert b.relay.store.get(prep["id"])["cancel_requested"] or b.relay.store.get(prep["id"])["status"] == \
                "cancelled"
            if when == "running":
                two_hat_result(b, prep)
            assert [p["id"] for p in b.prm.store.packets() if p["tool"] == "jst.sample_order"] == [number]
            assert pending_preps(b) == []
        finally:
            stop(b)


def test_her_line_while_her_preparation_runs_cancels_it_as_an_answer_does(clock, tmp_path):
    """Her later line joined to the task while its preparation runs: that preparation is of the lines before, cancelled
    and its result dropped (``fields.gen``), as for an answer of the admin's; the next one has her line."""
    b = make(clock, tmp_path, prm_wechat_review="on")
    try:
        task, number, _ = ready_told(b, items=[TWO_HATS[0]])
        n = task["id"]
        her(b, "老师黑色那顶也要哈")
        answer_spot(b)
        running = next_prep(b)
        her(b, "再加一顶粉色的")
        answer_spot(b)
        assert b.relay.store.get(running["id"])["cancel_requested"]
        two_hat_result(b, running)
        assert len(skus(b.prm.store.packet(number))) == 1                 # (its result: no one's)
        assert b.prm.tasks.stop_text(b.prm.store.packet(number))          # (still held: the next one is due)
        last = next_prep(b)
        assert "再加一顶粉色的" in [x["text"] for x in last["meta"]["lines"]]
    finally:
        stop(b)


def test_a_picked_style_she_did_not_want_or_the_shop_does_not_sell_is_said_to_the_admin(clock, tmp_path):
    """A style the admin picked by its letter that she had said she does not want: his pick stands, the ready notice
    says so and how to take it out (PICK_EXCLUDED); one the shop does not sell is asked again with why (the worker's
    ``unresolved``), never dropped without a word."""
    b = make(clock, tmp_path)
    try:
        task, _ = asked(b, [{"no": 1, "picture": "图片-1.jpg", "top": THREE}])
        n = task["id"]
        say(b, f"任务 {n} 1 a")
        her(b, ADDRESS_LINE)
        prep = next_prep(b)
        item = {**hat_item(f"{STYLE_X}A-F", "米白", how=ts.PICK_HOW, colour="index", style=STYLE_X), "excluded": True}
        b.finish(prep["id"], text=json.dumps(prepared(prep, items=[item], draft_block=preview_block(
            codes=[item["code"]])), ensure_ascii=False))
        [ready_line] = ready_notices(b)
        assert f"· {ts.PICK_EXCLUDED.format(styles=STYLE_X, task=n)}" in ready_line.splitlines()
        b2 = make(clock, tmp_path / "unsold")
        try:
            t2, _ = asked(b2, [{"no": 1, "picture": "图片-1.jpg", "top": THREE}])
            say(b2, f"任务 {t2['id']} 1 b")
            prep = next_prep(b2)
            b2.finish(prep["id"], text=json.dumps(prepared(prep, gaps=["pictures"], items=[], unresolved=[
                {"no": 1, "picture": "图片-1.jpg", "top": [], "why": f"你挑的 {STYLE_Y} 在抖音店里没在卖"}]),
                ensure_ascii=False))
            [line] = [t for t in admin(b2) if "没在卖" in t]
            assert f"· 第 1 顶：她的第 1 张图，你挑的 {STYLE_Y} 在抖音店里没在卖" in line.splitlines()
        finally:
            stop(b2)
    finally:
        stop(b)


def test_a_restart_in_the_settle_time_prepares_once_and_an_answer_then_cancels_the_queued_one(clock, tmp_path):
    """The settle time and the preparation in flight are the task state's (prm_meta): a restart in the middle of the
    settle time still prepares once, with the answer; after another restart an answer cancels the queued one, whose
    late result makes nothing and counts no attempt.  「好了」 after an answer prepares at once."""
    b = make(clock, tmp_path, prm_wechat_review="on")
    try:
        task, number, _ = ready_told(b, items=[TWO_HATS[0]])
        n = task["id"]
        say(b, f"任务 {n} 加 {CODE_B}")
        tick(b, 5)
        restarted(b)
        tick(b, ts.ANSWER_SETTLE_SEC)
        assert len(pending_preps(b)) == 1
        prep = take(b, ts.PREPARE_OP)
        assert prep["meta"]["answered"] == {"added": [CODE_B]}
        restarted(b)
        say(b, f"任务 {n} 去掉 {CODE_B}")
        assert b.relay.store.get(prep["id"])["cancel_requested"]
        two_hat_result(b, prep)
        assert len(skus(b.prm.store.packet(number))) == 1 and b.prm.store.task(n)["attempts"] == 0
    finally:
        stop(b)
    b2 = make(clock, tmp_path / "ok", prm_wechat_review="on")
    try:
        task, _, _ = ready_told(b2, items=[TWO_HATS[0]])
        say(b2, f"任务 {task['id']} 加 {CODE_B}")
        say(b2, f"任务 {task['id']} 好了")
        tick(b2, 6)
        assert len(pending_preps(b2)) == 1
    finally:
        stop(b2)
