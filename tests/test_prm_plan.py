"""大脑试运行 (PRM_PLAN off / shadow, 2026-12-01; src/prm/plan.py and its hooks in the PRM service).

The owner wants ONE deciding step that sees her whole state and says what to do.  Its first version is a trial: each
burst of her lines also goes, with what the bot knows of her deal, to the worker's deciding step (op ``plan``); the plan
is only recorded (``plans``), compared ten minutes later with what the existing flows did, and where the two differ the
owner hears it in his own chat.  Here the relay and the PRM service are real (test_prm's Bot: a fake WeChat records every
message the bot sends), the clock is fake; the worker's answers are written by hand in the contract's shape
(scratchpad briefs/plan-contract.md).  Every name, account, number and line here is made up.

What these cannot prove: the worker's own answers (tools/claude_relay's tests), the real WeChat reading the lines (the
same ``_take`` every draft goes through).
"""

import json
import time
import types

import pytest

from test_prm import ADMIN, CREATOR, Bot, Clock, draft

from src.prm import plan as pl
from src.prm import tasks as ts
from src.prm.boss_groups import AUTO_STATE
from src.prm.service import SETTLE_SEC
from src.relay.service import job_meta

CREATOR2 = "wxid_creator02"
ADDRESS_LINE = "收件人 王小美 13812345678 广东省 佛山市 南海区 某某路100号1栋101"
SPOT = {"version": 1, "op": "task_spot", "ok": True, "why": "",
        "tasks": [{"kind": "sample_order", "who": "她", "asked": "要寄样", "quote": "能寄吗"}]}
PLAN = {"read": "她问能不能寄这顶", "reply": "好的老师，这就给您安排", "actions": [], "ask_admin": "", "sure": "high"}
SAMPLE = {"tool": "sample_order", "args": {"what": "她点的米白贝雷帽", "courier": ""}, "why": "她要寄样"}
LINK = {"tool": "exclusive_link", "args": {"what": "贝雷帽", "prefix": ""}, "why": "她要专属链接"}
TRIAL_HEAD = "（试运行）大脑看"


@pytest.fixture
def clock():
    return Clock(time.mktime((2026, 12, 1, 14, 0, 0, 0, 0, -1)))


def make(clock, tmp_path, mode="shadow", **prm):
    prm.setdefault("prm_holding_min", 0)               # (no 「稍等」 of the existing flows: nothing at all goes to her)
    b = Bot(clock, tmp_path, prm_plan=mode, **prm)
    b.prm.register(CREATOR, "小美", "测试达人")
    return b


def stop(b):
    b.prm.stop()
    b.relay.stop()


def her(b, text, chat=CREATOR, **kw):
    b.prm.handle(b.msg(text, chat=chat, **kw))


def announce(b):
    """The worker's poll as GET /relay/next notes it: it does prm jobs and knows the op (X-Relay-Ops: plan)."""
    b.relay.note_worker(None, kinds=("prm",), ops=("plan",))


def tick(b, secs=SETTLE_SEC + 2, worker=True):
    b.clock.now += secs
    if worker and not getattr(b, "no_worker", False):
        announce(b)
    b.prm.plan._last = 0.0
    b.prm.tasks._last = 0.0
    b.prm.tick()


def admin(b):
    for _ in range(4):                                  # (three lines a round at most)
        b.prm.boss_groups._told_at = 0.0
        b.prm.boss_groups.sweep()
    return [t for c, t in b.texts if c == ADMIN]


def trial_lines(b):
    return [t for t in admin(b) if t.startswith(TRIAL_HEAD)]


def answer_text(**changes):
    return json.dumps({"op": "plan", "v": 1, "plan": {**PLAN, **changes}}, ensure_ascii=False)


def drain(b, plan=None, spot=None, keep_plans=False):
    """The worker takes every ready prm job: a plan job answered with PLAN and ``plan``'s changes (``keep_plans``:
    left running, returned), a 「做事」 judgement with ``spot`` (nothing in it by default), the rest drafted as a plain
    reply.  Returns the plan jobs it took."""
    plans = []
    while True:
        job = b.relay.next_job(0, ("prm",))
        if job is None:
            return plans
        op = job["meta"].get("op")
        if op == pl.PLAN_OP:
            plans.append(job)
            if not keep_plans:
                b.finish(job["id"], text=answer_text(**(plan or {})))
        elif op == ts.SPOT_OP:
            b.finish(job["id"], text=json.dumps({**SPOT, **({"tasks": spot} if spot is not None else {"tasks": []})},
                                                ensure_ascii=False))
        else:
            b.finish(job["id"], draft(reply_draft="好的老师～我确认一下", message_kind="greeting", slots={},
                                      stage_proposal=""))


def plan_jobs(b):
    jobs = [{**j, "meta": job_meta(j)} for j in b.relay.store.list_jobs(limit=500)]
    return [j for j in jobs if j["meta"].get("op") == pl.PLAN_OP]


def asked(b, plan=None, **kw):
    """Her burst asked about: the plan job the worker took (answered with ``plan`` unless ``kw`` keeps it)."""
    tick(b)
    [job] = drain(b, plan=plan, **kw)
    return job


def rows(b, **kw):
    return b.prm.store.plan_rows(**kw)


def compared(b):
    tick(b, pl.COMPARE_SEC + 1)


def deal(b, wxid=CREATOR):
    return b.prm.store.deal_of(b.prm.store.party_by_wxid(wxid, include_inactive=True)["id"])


def restarted(b, **changes):
    """The bot stops and starts again on the same databases (``changes``: settings changed meanwhile)."""
    from src.prm.service import PrmService
    store, config = b.prm.store, types.SimpleNamespace(**{**vars(b.prm._config), **changes})
    b.prm.stop()
    b.prm = PrmService(config, b.relay, store=store, clock=b.clock, send=b._send, send_file=b._send_file)
    return b.prm


# ── the names, the switch ────────────────────────────────────────────────────────────────────────────────────

def test_the_contracts_names_are_pinned():
    assert pl.PLAN_OP == "plan" and pl.PLAN_V == 1
    assert pl.PLAN_TOOLS == ("sample_order", "exclusive_link", "xhs_code", "return_order", "send_assets", "find_account",
                             "platform_other", "wx_exclusive")
    assert pl.GENERIC_TOOL == "platform_other" and pl.ARGS[pl.GENERIC_TOOL] == ("what",)
    assert pl.WX_TOOL == "wx_exclusive" and pl.ARGS[pl.WX_TOOL] == ("what",)      # (微信小店, 2026-12-09)
    assert pl.MODES == ("off", "shadow", "on") and not hasattr(pl, "ON_REFUSED")    # (2026-12-02: 「on」 built)
    assert (pl.PLAN_WAIT_SEC, pl.DRAFT_V) == (40, 2)


def test_the_switch_reads_off_shadow_and_on():
    import os
    from unittest.mock import patch
    from src.config import BotConfig, _validate_config, load_config
    assert BotConfig().prm_plan == "off"
    for env, want in (({}, "off"), ({"PRM_PLAN": "shadow"}, "shadow"), ({"PRM_PLAN": "SHADOW"}, "shadow"),
                      ({"PRM_PLAN": "0"}, "off"), ({"PRM_PLAN": ""}, "off")):
        with patch.dict(os.environ, env, clear=True):
            assert load_config().prm_plan == want, env
    _validate_config({"prm_plan": "shadow"})
    _validate_config({"prm_plan": "on"})                                    # (2026-12-02: 「on」 built)
    with patch.dict(os.environ, {"PRM_PLAN": "on"}, clear=True):
        assert load_config().prm_plan == "on"
    with pytest.raises(RuntimeError) as ctx:
        _validate_config({"prm_plan": "maybe"})
    assert "PRM_PLAN must be off, shadow or on, got maybe" in str(ctx.value)
    on = dict(prm_plan="shadow")
    assert pl.mode_of(types.SimpleNamespace(**on)) == "shadow"
    assert pl.mode_of(types.SimpleNamespace(**{**on, "wechat_backend": "edge"})) == "off"
    assert pl.mode_of(types.SimpleNamespace(**{**on, "prm_copilot": "off"})) == "off"
    assert pl.mode_of(types.SimpleNamespace(prm_plan="on")) == "on"
    assert pl.mode_of(types.SimpleNamespace(prm_plan="on", wechat_backend="edge")) == "off"
    assert pl.mode_of(types.SimpleNamespace(prm_plan="on", prm_copilot="off")) == "off"
    assert pl.mode_of(types.SimpleNamespace(prm_plan="maybe")) == "off"
    assert pl.mode_of(types.SimpleNamespace()) == "off"


def test_off_keeps_nothing_and_queues_nothing(clock, tmp_path):
    b = make(clock, tmp_path, mode="off")
    try:
        assert not b.prm.plan.on
        her(b, "老师能寄这顶吗")
        her(b, ADDRESS_LINE)
        tick(b, 60)
        drain(b)
        compared(b)
        assert plan_jobs(b) == [] and rows(b) == []
        assert b.prm.store.meta_value(pl.STATE) in (None, "")
        assert b.texts == []
    finally:
        stop(b)


# ── off and shadow: the same conversation, everything else identical ─────────────────────────────────────────

def _run(clock, tmp_path, mode):
    """One conversation (two bursts of hers, a takeover, a line recorded for a person) with the switch ``mode``; what
    every store holds and every line sent, the trial's own left out."""
    c = Clock(clock.now)
    b = Bot(c, tmp_path / mode, prm_plan=mode, prm_wechat_review="on", prm_owed_tell="on", prm_tasks="shadow",
            prm_draft_context="on")
    b.prm.register(CREATOR, "小美", "测试达人")
    b.prm.register(CREATOR2, "小红", "测试达人二")
    her(b, "老师能寄这顶吗")
    c.now += 3
    her(b, ADDRESS_LINE)
    her(b, "我的号是 13900001111", chat=CREATOR2)
    tick(b)
    drain(b, plan={"actions": [SAMPLE]}, spot=[SPOT["tasks"][0]])
    for _ in range(3):
        tick(b, 300)
        drain(b)
    admin(b)
    her(b, "好的谢谢 13812345678")
    tick(b)
    drain(b, plan={"actions": [LINK]})
    b.prm.deal_action("mode", {"deal_id": deal(b)["id"], "mode": "human"})
    her(b, "那顺丰可以吗 13700002222")
    for _ in range(5):
        tick(b, 200)
        drain(b, plan={"actions": [SAMPLE]})
    admin(b)
    snap = _snapshot(b)
    trial = {"rows": [(r["party_id"], r["state"], r["verdict"], bool(r["told_at"])) for r in rows(b)],
             "jobs": len(plan_jobs(b)), "lines": [t for c, t in b.texts if c == ADMIN and t.startswith(TRIAL_HEAD)]}
    stop(b)
    return snap, trial


def _snapshot(b):
    store, relay = b.prm.store, b.relay.store
    jobs = sorted(relay.list_jobs(limit=500), key=lambda j: j["id"])
    mine = [j for j in jobs if job_meta(j).get("op") != pl.PLAN_OP]
    number = {j["id"]: n for n, j in enumerate(mine)}
    out = {"jobs": [(j["chat_id"], j["kind"], j["text"], j["status"], json.dumps(job_meta(j), sort_keys=True),
                     j.get("result_text")) for j in mine],
           "texts": [t for t in b.texts if not t[1].startswith(TRIAL_HEAD)]}
    conn = store._conn
    tables = [r[0] for r in conn.execute("SELECT name FROM sqlite_master WHERE type = 'table'")]
    for table in tables:
        if table in ("plans",):
            continue
        cur = conn.execute(f"SELECT * FROM {table} ORDER BY rowid")
        names = [d[0] for d in cur.description]
        kept = []
        for row in cur.fetchall():
            row = dict(zip(names, row))
            if table == "sqlite_sequence" and row["name"] == "plans":
                continue
            if table == "prm_meta" and row["key"] in (pl.STATE, "db_id"):
                continue
            if table == "prm_meta" and row["key"] == AUTO_STATE:
                value = json.loads(row["value"] or "{}")
                value["owed"] = [i for i in value.get("owed") or [] if not (len(i) == 3 and i[2] == pl.TAG)]
                if not any(value.values()):
                    continue
                row["value"] = json.dumps(value, sort_keys=True)
            if table == "action_packets" and row.get("job_id") is not None:
                row["job_id"] = number.get(row["job_id"], "?")
            kept.append(row)
        out[table] = kept
    return out


def test_shadow_leaves_every_other_job_draft_notice_and_row_as_off_does(clock, tmp_path):
    off, none = _run(clock, tmp_path, "off")
    shadow, trial = _run(clock, tmp_path, "shadow")
    assert none == {"rows": [], "jobs": 0, "lines": []}
    assert trial["jobs"] == 4 and len(trial["lines"]) == 2, trial          # (her three bursts, the other creator's one)
    # (hers: the same as 「做事」, an exclusive link nobody started (told), a sample order in the takeover (told within
    # 30 minutes of the last line about her: untold); the other creator's: told)
    assert trial["rows"] == [(1, "planned", "same", False), (2, "planned", "differs", True),
                             (1, "planned", "differs", True), (1, "planned", "differs", False)], trial
    assert off["jobs"] and off["action_packets"] and off["tasks"]          # (drafts came, 「做事」 opened a task)
    assert any("#" in t for _, t in off["texts"])                          # (a draft notice went to the admin)
    for key in off:
        assert shadow[key] == off[key], key
    assert set(shadow) == set(off)


def test_shadow_asks_and_tells_in_that_run_and_nothing_reaches_her(clock, tmp_path):
    b = make(clock, tmp_path)
    try:
        her(b, "老师能寄这顶吗")
        job = asked(b, plan={"actions": [LINK], "read": "她要贝雷帽的专属链接"})
        assert job["text"] == pl.JOB_TEXT
        compared(b)
        assert len(trial_lines(b)) == 1
        assert [c for c, _ in b.texts if c != ADMIN] == []
    finally:
        stop(b)


# ── the request ──────────────────────────────────────────────────────────────────────────────────────────────

def test_one_request_a_burst_with_her_lines_masked_and_always_her_party_id(clock, tmp_path):
    b = make(clock, tmp_path)
    try:
        party = b.prm.store.party_by_wxid(CREATOR)
        b.prm.store.add_creator_link(party["id"], "test_daren_01", platform="dy", source="register")
        at = b.clock.now
        her(b, "我是小美，抖音号 test_daren_01，微信 abc_xyz123")
        b.clock.now += 3
        her(b, ADDRESS_LINE)
        tick(b, 3)
        assert plan_jobs(b) == []                                            # (her burst has not settled yet)
        job = asked(b)
        meta = job["meta"]
        assert meta["op"] == "plan" and meta["party_id"] == party["id"] and job["text"] == "大脑试运行"
        request = meta["plan"]
        [row] = rows(b)
        assert request["v"] == 1 and request["plan_id"] == row["id"] and request["where"] == "private"
        # (万能工具 off: its tool is not offered, the request as before)
        # (no worker says it can run 微信小店's actions: its tool is not offered either)
        assert request["tools"] == [t for t in pl.PLAN_TOOLS if t not in (pl.GENERIC_TOOL, pl.WX_TOOL)]
        assert request["brand"] == ""
        assert [x["who"] for x in request["lines"]] == ["她", "她"]
        assert request["lines"][0]["at"] == at
        # (2026-12-08: the street her line writes out goes to the worker apart from her words, under ADDR_KEY, numbers
        # masked, to be compared with our own return address and dropped before the model is asked; never the row's)
        assert pl.ADDR_KEY not in request["lines"][0]
        assert request["lines"][1].pop(pl.ADDR_KEY) == ["广东省 佛山市 南海区 某某路100号1栋101"]
        said = json.dumps(request, ensure_ascii=False)
        for gone in ("小美", "test_daren_01", "abc_xyz123", "13812345678", "某某路", "王小美"):
            assert gone not in said, gone
        first, second = (x["text"] for x in request["lines"])
        assert first.startswith("我是她，抖音号 …n_01，微信 ") and "〈手机1〉" in second and "广东省" in second
        assert row["lines"] == request["lines"] and row["state"] == "planned" and row["mode"] == "shadow"
        assert row["chat_id"] == CREATOR and row["job_id"] == str(job["id"])
        state = request["state"]
        assert state["mode"] == "copilot" and state["stage"] == "意向沟通"
        assert state["accounts"] == [{"platform": "dy", "tail": "n_01", "from": "登记时填的"}]
        assert state["samples"] == [] and "task" not in state and "group" not in state
        assert state["sent"] == {"huopan": None, "handcards": None, "site_link": None}
        assert state["drafts"] == [] and "note" not in state and "last_ours" not in state
    finally:
        stop(b)


def test_lines_while_one_is_in_flight_wait_and_go_into_the_next_request(clock, tmp_path):
    b = make(clock, tmp_path)
    try:
        her(b, "老师能寄这顶吗")
        b.clock.now += 2
        her(b, "米白色的")
        first = asked(b, keep_plans=True)
        assert [x["text"] for x in first["meta"]["plan"]["lines"]] == ["老师能寄这顶吗", "米白色的"]
        her(b, "还有黑色")
        tick(b, 30)
        her(b, "两顶都要")
        tick(b, 30)
        drain(b, keep_plans=True)
        assert len(plan_jobs(b)) == 1                                        # (one in flight: the rest waits)
        b.finish(first["id"], text=answer_text(actions=[SAMPLE]))
        second = asked(b)
        assert [x["text"] for x in second["meta"]["plan"]["lines"]] == ["还有黑色", "两顶都要"]
        assert all(j["meta"]["party_id"] == first["meta"]["party_id"] for j in plan_jobs(b))
        assert [r["state"] for r in rows(b)] == ["planned", "planned"]
    finally:
        stop(b)


def test_the_request_tells_her_state(clock, tmp_path):
    """An order on its way (the bot's own) and one made by hand, the open 「做事」 task and what it lacks, a draft
    waiting, a verified 专属佣金 and an uncertain 专属链接, the 起草备注, our last line: each as the contract says."""
    b = make(clock, tmp_path)
    try:
        store, now = b.prm.store, b.clock.now
        party, d = store.party_by_wxid(CREATOR), deal(b)
        day = 86400
        packet = store.add_packet(deal_id=d["id"], party_id=party["id"], job_id=None, chat_id=CREATOR, kind="other",
                                  text="", attachments=[], intent="", slots={}, stage_proposal="", needs_attention=False,
                                  reason="", status="sent", tool="jst.sample_order", now=now - 5 * day,
                                  platform={"action": {"action": "jst.sample_order", "creator_platform": "dy",
                                                       "items": [{"item_id": "3700000000000000001",
                                                                  "skus": [{"sku_id": "1", "qty": 2},
                                                                           {"sku_id": "2", "qty": 1}]}]}})
        store._conn.execute(
            "INSERT INTO sample_orders (order_no, packet_id, deal_id, party_id, made_at, status, carrier, waybill,"
            " sent_at, created_at, updated_at) VALUES ('YP0000000000001234', ?, ?, ?, ?, 'SENT', '中通',"
            " 'ZT0000000000001', ?, ?, ?)", (packet, d["id"], party["id"], now - 4 * day, now - 3 * day, now, now))
        store._conn.execute(
            "INSERT INTO hand_samples (order_no, platform, account, applied_at, status, waybill, deal_id, party_id,"
            " state, created_at, updated_at) VALUES ('YP0000000000005678', 'XHS', '', ?, 'WAITING_SEND',"
            " 'SF0000000000001', ?, ?, 'filled', ?, ?)", (now - day, d["id"], party["id"], now - day, now - day))
        store._conn.commit()
        task = store.add_task(deal_id=d["id"], party_id=party["id"], kind="sample_order", opened_by="her",
                              chat_id=CREATOR, window_from=now - 600, now=now - 600)
        store.update_task(task, now, state="waiting_creator", gaps=[{"name": "receiver", "who": "her"}])
        for tool, outcome, item, title in (("dy.designated_commission", "VERIFIED_SUCCESS", "3700000000000009876",
                                            "测试贝雷帽 秋冬新款 羊毛呢子帽子女"),
                                           ("dy.channel_goods", "INDETERMINATE", "3700000000000004321", "测试渔夫帽")):
            store.add_packet(deal_id=d["id"], party_id=party["id"], job_id=None, chat_id=CREATOR, kind="other",
                             text="", attachments=[], intent="", slots={}, stage_proposal="", needs_attention=False,
                             reason="", status="sent", tool=tool, now=now - 2 * day,
                             platform={"action": {"action": tool, "item_id": item}, "catalog": {"title": title},
                                       "execution": {"outcome": outcome}})
        sent = store.add_packet(deal_id=d["id"], party_id=party["id"], job_id=None, chat_id=CREATOR, kind="other",
                                text="老师这是我们的货盘，电话 13812345678", attachments=[{"name": "货盘-1.jpg"}],
                                intent="", slots={}, stage_proposal="", needs_attention=False, reason="",
                                status="sent", meta={"huopan": True}, now=now - day)
        store._conn.execute("UPDATE action_packets SET sent_at = ? WHERE id = ?", (now - day, sent))
        store._conn.commit()
        store.update_deal(d["id"], now, draft_note="她只要米白，电话 13812345678 打给小美")
        waiting = store.add_packet(deal_id=d["id"], party_id=party["id"], job_id=None, chat_id=CREATOR, kind="faq",
                                   text="好的老师", attachments=[], intent="", slots={}, stage_proposal="",
                                   needs_attention=False, reason="", now=now - 60)
        running = store.add_packet(deal_id=d["id"], party_id=party["id"], job_id=None, chat_id=CREATOR, kind="other",
                                   text="收到", attachments=[], intent="", slots={}, stage_proposal="",
                                   needs_attention=False, reason="", status="executing", tool="jst.return_order",
                                   now=now - 30)
        her(b, "13812345678 收到了吗")                                   # (her number: a placeholder of hers)
        job = asked(b)
        state = job["meta"]["plan"]["state"]
        assert state["samples"] == [
            {"tail": "5678", "platform": "xhs", "by": "hand", "status": "已出单号、还没发出", "hats": None,
             "created": time.strftime("%m-%d", time.localtime(now - day)), "shipped": None, "signed": None},
            {"tail": "1234", "platform": "dy", "by": "bot", "status": "已发货", "hats": 3,
             "created": time.strftime("%m-%d", time.localtime(now - 4 * day)),
             "shipped": time.strftime("%m-%d", time.localtime(now - 3 * day)), "signed": None}]
        assert state["task"] == {"kind": "sample_order", "state": "等她回答", "missing": ["收件信息"]}
        assert state["commissions"] == [{"item": "9876", "title": "测试贝雷帽 秋冬新款 羊毛呢子帽子女", "state": "开好了"}]
        assert state["links"] == [{"item": "4321", "title": "测试渔夫帽", "state": "结果不确定"}]
        assert state["sent"]["huopan"] == time.strftime("%m-%d", time.localtime(now - day))
        assert state["note"] == "她只要米白，电话 〈手机1〉 打给她"
        assert state["last_ours"] == {"at": now - day, "text": "老师这是我们的货盘，电话 〈手机1〉"}
        assert state["drafts"] == [{"id": running, "what": "退样单", "state": "执行中"},
                                   {"id": waiting, "what": "回复", "state": "等人批"}]
        assert state["returns"] == [{"state": "执行中"}] and state["codes"] == []
        assert "13812345678" not in json.dumps(job["meta"], ensure_ascii=False)
    finally:
        stop(b)


def test_in_a_takeover_her_lines_are_heard_and_the_state_says_manual(clock, tmp_path):
    b = make(clock, tmp_path)
    try:
        b.prm.deal_action("mode", {"deal_id": deal(b)["id"], "mode": "human"})
        her(b, "老师能寄这顶吗")
        job = asked(b)
        assert job["meta"]["plan"]["state"]["mode"] == "manual"
        assert [x["text"] for x in job["meta"]["plan"]["lines"]] == ["老师能寄这顶吗"]
    finally:
        stop(b)


def test_a_piece_of_state_that_raises_is_left_out_with_one_warning_of_ids(clock, tmp_path, caplog):
    b = make(clock, tmp_path)
    try:
        b.prm.plan._samples = lambda d: 1 / 0
        her(b, "老师能寄这顶吗")
        job = asked(b)
        state = job["meta"]["plan"]["state"]
        assert "samples" not in state and "mode" in state and "drafts" in state
        said = [r.getMessage() for r in caplog.records if "could not be read" in r.getMessage()]
        assert len(said) == 1 and "samples" in said[0] and "小美" not in said[0]
    finally:
        stop(b)


def test_a_group_with_the_boss_names_him_by_his_call(clock, tmp_path):
    from test_prm_boss_asks import ask, setup
    from test_prm_boss_groups import BOSS, GROUP, gmsg
    b = setup(clock, tmp_path, prm_plan="shadow")
    try:
        b.prm.handle(gmsg(b, f"{BOSS}说先寄两顶"))
        ask(b)
        job = asked(b)
        request = job["meta"]["plan"]
        assert request["where"] == "group" and request["state"]["group"] == {"kind": "boss", "has_boss": True}
        assert [x["who"] for x in request["lines"]] == ["她", "老板"]
        assert request["lines"][0]["text"] == "老板说先寄两顶"
        assert BOSS not in json.dumps(request, ensure_ascii=False)
        assert rows(b)[0]["chat_id"] == GROUP
    finally:
        b.prm.stop()
        b.relay.stop()


def test_recent_comes_from_the_chat_reader_whatever_the_draft_switch_says(clock, tmp_path):
    b = make(clock, tmp_path)
    try:
        start = b.clock.now
        lines = [{"id": "r1", "who": "小美", "sender": CREATOR, "text": "在吗 13812345678", "at": start - 300},
                 {"id": "r2", "who": "me", "sender": "", "text": "在的老师", "at": start - 200},
                 {"id": "r3", "who": "", "kind": "system", "text": "撤回了一条消息", "at": start - 100}]
        b.prm.boss_groups._backend = types.SimpleNamespace(
            chat_lines=lambda chat, last=30, before=None, senders=False: {"lines": lines}, own_wxid=lambda: "wxid_me")
        her(b, "能寄吗")
        job = asked(b)
        recent = job["meta"]["plan"]["recent"]
        assert [(x["who"], x["at"]) for x in recent] == [("她", start - 300), ("我们", start - 200)]
        assert recent[0]["text"] == "在吗 〈手机〉"                          # (a number with no placeholder of hers yet)
        assert b.prm.store.tokens(b.prm.store.party_by_wxid(CREATOR)["id"]) == {}
    finally:
        stop(b)


# ── only a worker that knows the op is asked (contract amendment 2) ───────────────────────────────────────────

def test_the_worker_announces_its_ops_on_its_poll_and_the_announcement_expires(clock, tmp_path):
    import urllib.request
    from src.relay import http as relay_http
    from src.relay.service import KINDS_WINDOW_SEC
    from test_prm import TOKEN
    assert relay_http.worker_ops("plan") == ("plan",)
    assert relay_http.worker_ops(" plan , Task_Spot,plan") == ("plan", "task_spot")
    for bad in (None, "", "plan,", "plan;drop", "计划", "plan,a-b", ",".join(f"op{n}" for n in range(21))):
        assert relay_http.worker_ops(bad) == (), bad
    b = make(clock, tmp_path)
    try:
        b.relay.start()
        host, port = b.relay.address

        def poll(headers):
            req = urllib.request.Request(f"http://{host}:{port}/relay/next?wait=0")
            req.add_header("Authorization", f"Bearer {TOKEN}")
            for k, v in headers.items():
                req.add_header(k, v)
            with urllib.request.build_opener(urllib.request.ProxyHandler({})).open(req, timeout=5) as resp:
                return resp.status

        assert poll({"X-Relay-Kinds": "prm"}) == 204 and b.relay.worker_ops() == []       # (a worker from before)
        assert poll({"X-Relay-Kinds": "prm", "X-Relay-Ops": "plan;rm -rf"}) == 204 and b.relay.worker_ops() == []
        assert poll({"X-Relay-Kinds": "prm", "X-Relay-Ops": "Plan"}) == 204 and b.relay.worker_ops() == ["plan"]
        b.clock.now += KINDS_WINDOW_SEC - 1
        assert b.relay.worker_ops() == ["plan"]
        b.clock.now += 2
        assert b.relay.worker_ops() == [] and b.relay.worker_kinds() == []
    finally:
        stop(b)


def test_without_a_worker_that_knows_the_op_her_burst_is_not_planned(clock, tmp_path, caplog):
    import logging
    caplog.set_level(logging.INFO, logger="src.prm.plan")
    b = make(clock, tmp_path)
    try:
        b.no_worker = True
        her(b, "老师能寄这顶吗")
        tick(b)
        her(b, "在吗")
        tick(b, 60)
        assert plan_jobs(b) == [] and rows(b) == []
        assert b.prm.store.meta_value(pl.STATE) in (None, "")                 # (not kept for later either)
        said = [r for r in caplog.records if "no worker announces" in r.getMessage()]
        assert len(said) == 1
        b.relay.note_worker(None, kinds=("prm",))                             # (a worker from before: no X-Relay-Ops)
        her(b, "老师")
        tick(b, worker=False)
        assert plan_jobs(b) == []
        b.no_worker = False
        her(b, "能寄吗")
        job = asked(b)
        assert [x["text"] for x in job["meta"]["plan"]["lines"]] == ["能寄吗"] and len(rows(b)) == 1
        b.prm.plan._service._relay = types.SimpleNamespace(store=b.relay.store)        # (a relay without worker_ops)
        assert b.prm.plan.announced() is False
    finally:
        b.prm.plan._service._relay = b.relay
        stop(b)


# ── the answer ───────────────────────────────────────────────────────────────────────────────────────────────

def test_a_plan_is_stored_and_the_relay_keeps_only_a_summary(clock, tmp_path):
    b = make(clock, tmp_path)
    try:
        her(b, "老师能寄这顶吗")
        job = asked(b, plan={"actions": [SAMPLE, {"tool": "send_assets", "args": {"which": "huopan", "x": 1},
                                                  "why": "她要看款"}]})
        [row] = rows(b)
        assert row["state"] == "planned" and row["planned_at"] == b.clock.now
        assert row["plan"]["actions"][1] == {"tool": "send_assets", "args": {"which": "huopan"}, "why": "她要看款"}
        kept = b.relay.store.get(job["id"])
        assert job_meta(kept) == {"op": "plan", "party_id": job["meta"]["party_id"],
                                  "summary": {"plan_id": row["id"], "lines": 1}}
        assert json.loads(kept["result_text"]) == {"op": "plan", "summary": {"ok": True, "tools": ["sample_order",
                                                                                                "send_assets"],
                                                                             "sure": "high"}}
    finally:
        stop(b)


@pytest.mark.parametrize("answer, problem", [
    ({"op": "plan", "v": 1, "problem": "模型没答上来", "code": "model"}, "模型没答上来"),
    ({"op": "plan", "v": 1, "plan": {**PLAN, "sure": "maybe"}}, "worker 交回的答复不是约定的样子：sure 不是 high / low"),
    ({"op": "plan", "v": 1, "plan": {**PLAN, "actions": [{"tool": "make_coffee", "args": {}, "why": ""}]}},
     "worker 交回的答复不是约定的样子：不认识的 tool 'make_coffee'"),
    ({"op": "plan", "v": 2, "plan": PLAN}, "worker 交回的答复不是约定的样子：v 是 2"),
    ("not json", "worker 交回的答复读不懂"),
])
def test_a_problem_or_an_answer_not_in_the_shape_fails(clock, tmp_path, answer, problem):
    b = make(clock, tmp_path)
    try:
        her(b, "老师能寄这顶吗")
        tick(b)
        [job] = drain(b, keep_plans=True)
        b.finish(job["id"], text=answer if isinstance(answer, str) else json.dumps(answer, ensure_ascii=False))
        [row] = rows(b)
        assert (row["state"], row["problem"], row["plan"]) == ("failed", problem, {})
        her(b, "在吗")
        tick(b)
        assert len(drain(b)) == 1                                            # (no pause for these)
    finally:
        stop(b)


def test_a_worker_that_does_not_know_the_op_pauses_requests_an_hour(clock, tmp_path, caplog):
    b = make(clock, tmp_path)
    try:
        her(b, "老师能寄这顶吗")
        tick(b)
        [job] = drain(b, keep_plans=True)
        b.finish(job["id"], draft(reply_draft="好的老师", message_kind="greeting"))    # (an older worker drafts it)
        [row] = rows(b)
        assert row["state"] == "failed" and "旧版 worker" in row["problem"]
        her(b, "在吗")
        tick(b)
        her(b, "在吗在吗")
        tick(b, 1800)
        assert drain(b) == [] and len(rows(b)) == 1
        assert len([r for r in caplog.records if "cannot plan" in r.getMessage()]) == 1
        tick(b, 1801)
        her(b, "老师")
        tick(b)
        assert len(drain(b)) == 1
    finally:
        stop(b)


def test_the_workers_off_code_pauses_too_and_a_failed_job_fails_its_row(clock, tmp_path):
    b = make(clock, tmp_path)
    try:
        her(b, "老师能寄这顶吗")
        tick(b)
        [job] = drain(b, keep_plans=True)
        b.finish(job["id"], ok=False, text="")
        assert rows(b)[0]["state"] == "failed"
        her(b, "在吗")
        tick(b)
        [job] = drain(b, keep_plans=True)
        b.finish(job["id"], text=json.dumps({"op": "plan", "v": 1, "problem": "worker 没开大脑", "code": "off"},
                                            ensure_ascii=False))
        her(b, "在吗在吗")
        tick(b, 60)
        assert drain(b) == []
    finally:
        stop(b)


def test_a_job_nobody_takes_is_cancelled_and_its_row_failed(clock, tmp_path):
    b = make(clock, tmp_path)
    try:
        her(b, "老师能寄这顶吗")
        tick(b)
        [job] = plan_jobs(b)
        tick(b, pl.WAIT_SEC + 1)
        [row] = rows(b)
        assert row["state"] == "failed" and row["problem"].startswith("没有 worker 接")
        kept = b.relay.store.get(job["id"])
        assert kept["status"] == "cancelled" and "lines" not in json.dumps(job_meta(kept)["summary"]).replace(
            '"lines": 1', "")
        assert "老师能寄这顶吗" not in json.dumps(job_meta(kept), ensure_ascii=False)
    finally:
        stop(b)


# ── the comparison and the owner's line ──────────────────────────────────────────────────────────────────────

def test_same_when_the_plan_and_the_task_both_start_a_sample_order(clock, tmp_path):
    b = make(clock, tmp_path, prm_tasks="shadow", prm_draft_context="on")
    try:
        her(b, "老师能寄这顶吗，米白的")
        tick(b)
        drain(b, plan={"actions": [SAMPLE]}, spot=[SPOT["tasks"][0]])
        [task] = b.prm.store.tasks()
        compared(b)
        [row] = rows(b)
        assert row["verdict"] == "same" and row["told_at"] is None
        assert row["old"]["task"] == "sample_order" and row["old"]["task_id"] == task["id"]
        assert row["old"]["draft"]["action"] == "" and row["old"]["draft"]["assets"] == ""
        assert row["old"]["account_find"] is False and row["old"]["manual"] is False
        assert trial_lines(b) == []
    finally:
        stop(b)


def test_differs_when_she_only_pressed_for_a_faster_courier_and_the_task_opened(clock, tmp_path):
    """The real case: she pressed for a faster courier for samples on their way; 「做事」 read a new sample request."""
    b = make(clock, tmp_path, prm_tasks="shadow", prm_draft_context="on")
    try:
        her(b, "上次那几顶能快点寄出吗，我们赶时间")
        tick(b)
        drain(b, plan={"read": "她催上次的样品快点发", "reply": "好的老师，我这边催一下仓库", "actions": []},
              spot=[SPOT["tasks"][0]])
        [task] = b.prm.store.tasks()
        compared(b)
        [row] = rows(b)
        assert row["verdict"] == "differs" and row["told_at"] == b.clock.now
        assert trial_lines(b) == ["\n".join([
            "（试运行）大脑看 小美 这几句：她催上次的样品快点发",
            "· 它会回：「好的老师，我这边催一下仓库」",
            "· 它不做别的",
            f"· 现在的流程：开了寄样任务 T{task['id']}、只起草了回复（草稿 #1）",
            "这条只是给你看，什么都没做"])]
    finally:
        stop(b)


def test_differs_when_the_plan_wants_an_exclusive_link_and_nothing_was_started(clock, tmp_path):
    b = make(clock, tmp_path)
    try:
        her(b, "老师，贝雷帽能给我建个专属链接吗")
        asked(b, plan={"read": "她要贝雷帽的专属链接", "reply": "好的老师，这就给您建专属链接，建好发您",
                       "actions": [LINK], "ask_admin": "她的抖音号还不知道，要问她吗"})
        compared(b)
        [row] = rows(b)
        assert row["verdict"] == "differs" and row["old"]["task"] == "" and row["old"]["task_id"] is None
        assert trial_lines(b) == ["\n".join([
            "（试运行）大脑看 小美 这几句：她要贝雷帽的专属链接",
            "· 它会回：「好的老师，这就给您建专属链接，建好发您」",
            "· 它会做：专属链接（贝雷帽）",
            "· 要问你：她的抖音号还不知道，要问她吗",
            "· 现在的流程：只起草了回复（草稿 #1）",
            "这条只是给你看，什么都没做"])]
        assert [c for c, _ in b.texts if c != ADMIN] == []
    finally:
        stop(b)


def test_in_a_takeover_the_owner_hears_nothing_was_drafted(clock, tmp_path):
    b = make(clock, tmp_path)
    try:
        b.prm.deal_action("mode", {"deal_id": deal(b)["id"], "mode": "human"})
        her(b, "老师能寄这顶吗")
        asked(b, plan={"read": "她要寄样", "reply": "", "actions": [SAMPLE]})
        compared(b)
        [row] = rows(b)
        assert row["verdict"] == "differs" and row["old"]["manual"] is True and row["old"]["draft"] is None
        assert trial_lines(b) == ["\n".join([
            "（试运行）大脑看 小美 这几句：她要寄样",
            "· 它不回话",
            "· 它会做：寄样单（她点的米白贝雷帽）",
            "· 现在的流程：人工接管中，没起草",
            "这条只是给你看，什么都没做"])]
    finally:
        stop(b)


def test_a_difference_where_nothing_starts_on_either_side_is_not_told(clock, tmp_path):
    b = make(clock, tmp_path)
    try:
        her(b, "谢谢老师")
        asked(b, plan={"actions": []})
        compared(b)
        [row] = rows(b)
        assert row["verdict"] == "same" and trial_lines(b) == []
    finally:
        stop(b)


def test_send_assets_is_matched_by_a_draft_that_sends_the_same_assets():
    old = {"task": "", "task_id": None, "draft": {"id": 3, "action": "", "assets": "huopan"}, "account_find": False,
           "manual": False}
    assets = {"tool": "send_assets", "args": {"which": "huopan"}, "why": ""}
    assert pl.verdict_of({"actions": [assets]}, old) == "same"
    assert pl.verdict_of({"actions": [{**assets, "args": {"which": "handcards"}}]}, old) == "differs"
    assert pl.verdict_of({"actions": [{**assets, "args": {}}]}, old) == "same"
    assert pl.verdict_of({"actions": [assets]}, {**old, "draft": {**old["draft"], "assets": "files"}}) == "same"
    assert pl.verdict_of({"actions": []}, old) == "differs"
    assert pl.now_text(old) == ["草稿 #3 带货盘"]
    sample = {**old, "draft": {"id": 4, "action": "jst.sample_order", "assets": ""}}
    assert pl.verdict_of({"actions": [SAMPLE]}, sample) == "same"
    assert pl.now_text(sample) == ["草稿 #4 带寄样单"]
    link = {**old, "draft": {"id": 5, "action": "dy.channel_goods", "assets": "files"}, "account_find": True}
    assert pl.verdict_of({"actions": [LINK, assets, {"tool": "find_account", "args": {}, "why": ""}]}, link) == "same"
    assert pl.now_text(link) == ["草稿 #5 带专属链接和文件", "问了她的平台号"]


def test_the_owner_is_told_at_most_once_a_creator_in_30_minutes_and_six_an_hour(clock, tmp_path):
    b = make(clock, tmp_path)
    try:
        wxids = [f"wxid_creator1{n}" for n in range(7)]
        for n, wxid in enumerate(wxids):
            b.prm.register(wxid, f"达人{n}", "测试达人")
            her(b, "老师，贝雷帽能给我建个专属链接吗", chat=wxid)
        tick(b)
        assert len(drain(b, plan={"actions": [LINK], "read": "她要专属链接"})) == 7
        compared(b)
        told = [r for r in rows(b) if r["told_at"]]
        assert len(told) == 6 and len(trial_lines(b)) == 6
        her(b, "两款都要", chat=wxids[0])
        asked(b, plan={"actions": [LINK]})
        compared(b)
        assert rows(b)[-1]["verdict"] == "differs" and rows(b)[-1]["told_at"] is None
        tick(b, 3600)
        assert len(trial_lines(b)) == 6                                      # (the untold stay untold)
    finally:
        stop(b)


def test_only_once_and_safe_across_restarts(clock, tmp_path):
    b = make(clock, tmp_path)
    try:
        her(b, "老师，贝雷帽能给我建个专属链接吗")
        asked(b, plan={"actions": [LINK], "read": "她要专属链接"})
        restarted(b)                                                         # (planned, not compared yet)
        b.send_ok = False
        compared(b)
        [row] = rows(b)
        assert row["verdict"] == "differs" and row["told_at"] == b.clock.now
        restarted(b)                                                         # (its line not taken by WeChat yet)
        b.texts.clear()
        b.send_ok = True
        assert len(trial_lines(b)) == 1
        restarted(b)
        compared(b)
        assert len(trial_lines(b)) == 1
    finally:
        stop(b)


def test_no_line_without_an_admins_own_chat(clock, tmp_path):
    b = make(clock, tmp_path, admin_wxid="")
    try:
        her(b, "老师，贝雷帽能给我建个专属链接吗")
        asked(b, plan={"actions": [LINK]})
        compared(b)
        [row] = rows(b)
        assert row["verdict"] == "differs" and row["told_at"] is None and b.texts == []
    finally:
        stop(b)


# ── clean-up ─────────────────────────────────────────────────────────────────────────────────────────────────

def test_the_privacy_purge_clears_lines_plan_and_problem(clock, tmp_path):
    b = make(clock, tmp_path)
    try:
        her(b, ADDRESS_LINE)
        asked(b, plan={"actions": [SAMPLE]})
        compared(b)
        b.prm.purge(deal(b), b.clock.now)
        [row] = rows(b)
        assert (row["lines"], row["plan"], row["problem"]) == ([], {}, "")
        assert row["state"] == "planned" and row["verdict"] == "differs" and row["old"]
        events = b.prm.store.events(deal(b)["id"], kinds=("purge",))
        assert "plans" not in events[0]["detail"]
    finally:
        stop(b)


def test_rows_older_than_30_days_go_in_the_hourly_purge(clock, tmp_path):
    b = make(clock, tmp_path)
    try:
        her(b, "老师能寄这顶吗")
        asked(b)
        b.clock.now += 29 * 86400
        b.prm.purge_due()
        assert len(rows(b)) == 1
        b.clock.now += 2 * 86400
        b.prm.purge_due()
        assert rows(b) == []
    finally:
        stop(b)


def test_started_with_the_switch_off_asked_rows_are_dropped_and_their_jobs_cancelled(clock, tmp_path):
    b = make(clock, tmp_path)
    try:
        her(b, "老师能寄这顶吗")
        tick(b)
        [job] = plan_jobs(b)
        assert b.prm.store.meta_value(pl.STATE)
        restarted(b, prm_plan="off")
        [row] = rows(b)
        assert row["state"] == "dropped"
        kept = b.relay.store.get(job["id"])
        assert kept["status"] == "cancelled" and "老师" not in json.dumps(job_meta(kept), ensure_ascii=False)
        assert b.prm.store.meta_value(pl.STATE) in (None, "")
        her(b, "在吗")
        tick(b, 60)
        assert len(plan_jobs(b)) == 1
    finally:
        stop(b)


def test_lines_read_late_and_an_inactive_creators_are_not_heard(clock, tmp_path):
    b = make(clock, tmp_path)
    try:
        her(b, "老师能寄这顶吗", ts=b.clock.now - 3 * 3600)                 # (read three hours late)
        tick(b)
        assert plan_jobs(b) == []
        party = b.prm.store.party_by_wxid(CREATOR)
        b.prm.plan.heard({**party, "active": 0}, "在吗", b.clock.now, chat_id=CREATOR)
        tick(b)
        assert plan_jobs(b) == []
    finally:
        stop(b)


def test_read_answer_cuts_long_strings_and_drops_unknown_args():
    kind, plan = pl.read_answer(json.dumps({"op": "plan", "v": 1, "plan": {
        "read": "很" * 80, "reply": "回" * 250, "ask_admin": "", "sure": "low",
        "actions": [{"tool": "return_order", "args": {"waybills": ["SF1", "SF2", "SF3", "SF4", "SF5", "SF6"],
                                                      "extra": "x"}, "why": "她寄回"},
                    {"tool": "find_account", "args": {"platform": "tb"}, "why": ""}]}}),
        tools=("return_order", "find_account"))
    assert kind == "plan" and len(plan["read"]) == 60 and len(plan["reply"]) == 200
    assert plan["actions"][0]["args"] == {"waybills": ["SF1", "SF2", "SF3", "SF4", "SF5"]}
    assert plan["actions"][1]["args"] == {}
    kind, plan = pl.read_answer(json.dumps({"op": "plan", "v": 1, "plan": {**PLAN, "actions": [SAMPLE]}}),
                                tools=("exclusive_link",))
    assert kind == "plan" and plan["actions"] == []                         # (a tool not offered: dropped)
