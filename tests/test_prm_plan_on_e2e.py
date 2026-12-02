"""大脑正式版 (PRM_PLAN=on, 2026-12-02) end to end: the bot (src/prm/plan.py and its hooks), the worker
(tools/claude_relay/plan_stage.py ``decide`` / ``draft_block`` / ``enforce``, worker.py ``do_plan_job`` /
``do_prm_job``) and the owner's assistant (tools/assistant/assist.py ``plans``) together.

The relay is real and served over HTTP, the PRM service is real, both databases are files; the worker is the real worker
going through its own dispatch: its polls are real ``GET /relay/next`` requests (X-Relay-Kinds, X-Relay-Ops), the deciding
step asks the fake DeepSeek of tests/test_prm_tasks_worker.py (127.0.0.1), the draft writer is the fake ``claude`` of
tests/test_prm_platform_worker.py, the platforms' command lines the fake ``node`` of tests/platform_fakes.py (every call
recorded).  The bot's clock is fake, the worker's real.  The group of the day's real case is the fake WeChat of
tests/test_prm_group_operators.py (the scan takes it over by itself).  Every name, account, code, number and line here is
made up.

What these cannot prove: how the real DeepSeek answers (its timing against PLAN_WAIT_SEC above all), the real WeChat.
"""

import hashlib
import json
import time
import types
from pathlib import Path

import pytest

import test_prm_group_operators as go
from platform_fakes import DY_ITEM, DY_UID, FakeNode, catalog, dy_designated_preview, rule
from test_prm import ADMIN, CREATOR, TOKEN, Clock, a_picture, config
from test_prm_boss_group_pick import ASSIST, OTHER, PickBackend
from test_prm_boss_groups import BOSS, BOSS_ID, ME, on_wechats_clock
from test_prm_plan_e2e import PLAN_KEY, load_assistant
from test_prm_plan_on_worker import HEAD, SAMPLE_ACTION
from test_prm_platform_worker import fake_claude  # noqa: F401
from test_prm_tasks_worker import KEY, FakeDeepSeek, deepseek  # noqa: F401
from test_prm_worker import worker  # noqa: F401

from src.prm import boss_groups as bg
from src.prm import link_cmd as lc
from src.prm import plan as pl
from src.prm import tasks as ts
from src.prm.service import HER_SIDE_HELD, PICK_UNCONFIRMED_HELD, SETTLE_SEC, PrmService
from src.prm.store import PENDING, PrmStore
from src.relay.service import ClaudeRelay, job_meta
from src.relay.store import RelayStore

CODE = "A7260727099"                                     # a made-up style code
HUOPAN = "assets/货盘-秋冬.jpg"
SAMPLE = {"tool": "sample_order", "args": {"what": "截图里的几款", "courier": ""}, "why": "她那边发了图和收件人"}
LINK = {"tool": "exclusive_link", "args": {"what": f"贝雷帽 {CODE}", "prefix": "【小美专属】"}, "why": "她要专属链接"}
PLAN = {"read": "她那边要给她寄截图里的几款，收件人给了", "reply": "好的老师，样品这边给您安排～", "actions": [SAMPLE],
        "ask_admin": "", "sure": "high"}
ACK = "好的老师，样品这边给您安排～"
PHONE = "138" "0000" "1111"                               # made up (in parts: no phone-like run in the source)
RECEIVER = f"达人小丽直播 抖音号 dy_test_lili77，收件人 王小丽 {PHONE} 广东省佛山市南海区测试路8号"


@pytest.fixture
def model(deepseek, worker, monkeypatch):  # noqa: F811
    """The fake DeepSeek: a plan job's request is the one with the plan prompt's answer heading."""
    monkeypatch.setitem(FakeDeepSeek.KEYS, "plan", PLAN_KEY)
    monkeypatch.setattr(worker.plan_stage, "PLAN_TIMEOUT_SEC", 2.0)
    deepseek.answers["plan"] = PLAN
    return deepseek


@pytest.fixture
def node(tmp_path, monkeypatch):
    return FakeNode(tmp_path / "mac", monkeypatch)


# ── the bot: real relay over HTTP, real PRM service, both databases files ─────────────────────────────────────────

class World:
    """The relay (served over HTTP) and the PRM service as Bot.run wires them, prm.db and the relay's database files,
    WeChat a fake one recording every line and file; ``backend``: a fake WeChat backend for the groups.  Its attributes
    are test_prm's Bot's, so the group tests' helpers drive it as they drive that one."""

    def __init__(self, tmp: Path, clock: Clock, backend=None, **prm):
        self.tmp, self.clock = tmp, clock
        self.texts, self.files = [], []
        data = tmp / "bot" / "data"
        data.mkdir(parents=True, exist_ok=True)
        self.db, self.relay_db = data / "prm.db", data / "claude_relay.db"
        self.relay = ClaudeRelay(config(), store=RelayStore(self.relay_db), clock=clock, files_dir=tmp / "relay",
                                 send=lambda c, t: self.texts.append((c, t)) or True)
        self.store = PrmStore(self.db)
        self.backend = on_wechats_clock(backend, clock) if backend is not None else None
        self.cfg = config(prm_holding_min=0, **prm)
        self.prm = None
        self.start()
        self.relay.start()
        host, port = self.relay.address
        self.url = f"http://{host}:{port}"

    def start(self, **changes):
        """(Re)start the PRM service on the same databases (``changes``: settings changed meanwhile)."""
        if self.prm is not None:
            self.prm.stop()
        self.cfg = types.SimpleNamespace(**{**vars(self.cfg), **changes})
        self.prm = PrmService(self.cfg, self.relay, store=self.store, clock=self.clock, send=self._send,
                              send_file=self._send_file)
        if self.backend is not None:
            self.prm.boss_groups.attach(self.backend)
        self.prm._pause = lambda sec: False

    def _send(self, chat, text):
        self.texts.append((chat, text))
        return True

    def _send_file(self, chat, path):
        self.files.append((chat, Path(path).name))
        return True

    def finish(self, job_id, draft=None, ok=True, text=None):
        body = text if text is not None else json.dumps(draft, ensure_ascii=False)
        assert self.relay.finish(job_id, {"ok": ok, "text": body, "duration_s": 3})
        self.relay.tick()

    def stop(self):
        self.prm.stop()
        self.relay.stop()
        self.store.close()


def mac(w, tmp, claude, node, **extra):  # noqa: F811
    """The worker's config.json: this bot, the fake claude, a business folder (kb, the 货盘, the catalogue), DeepSeek
    as the provider (its key file 0600), the fake node's folders."""
    key = tmp / "deepseek.key"
    key.write_text(KEY + "\n", encoding="utf-8")
    key.chmod(0o600)
    ws = tmp / "biz"
    for sub in ("kb", "assets"):
        (ws / sub).mkdir(parents=True, exist_ok=True)
    (ws / "kb" / "合作政策.md").write_text("测试政策", encoding="utf-8")
    (ws / "kb" / "products.json").write_text(json.dumps(catalog(), ensure_ascii=False), encoding="utf-8")
    (ws / HUOPAN).write_bytes(b"\xff\xd8\xff\xe0" + b"0" * 64)
    return dict(relay_url=w.url, token=TOKEN, projects={}, default_project=str(tmp), claude_bin=claude.path,
                permission_mode="auto", max_budget_usd=0, timeout_min=60, model="",
                extra_args=["--dangerously-skip-permissions"], prm_workspace=str(ws), prm_model="", prm_timeout_min=5,
                prm_max_budget_usd=0,
                prm_provider={"enabled": True, "base_url": "https://api.deepseek.com/anthropic", "key_file": str(key),
                              "config_dir": str(tmp / "claude-deepseek")}, **node.settings(), **extra)


def announce(worker, w, s):  # noqa: F811
    """One real poll of the worker with nothing ready (GET /relay/next?wait=0 with its own headers): the relay learns
    what it does (X-Relay-Kinds) and which ops it knows (X-Relay-Ops)."""
    client = worker.RelayClient(s["relay_url"], s["token"])
    assert client.next_job(wait=0, settings=s, kinds=worker.ALL_KINDS) is None


def poll(worker, w, s):  # noqa: F811
    """One real poll and the job it takes done (only when a job is ready), then the relay's round."""
    client = worker.RelayClient(s["relay_url"], s["token"])
    worker.serve(s, client, worker.Stopper(), once=True)
    w.relay.tick()


def tick(w, secs):
    """The bot's sender round ``secs`` later."""
    w.clock.now += secs
    w.prm.plan._last = 0.0
    w.prm.tasks._last = 0.0
    w.prm.tick()
    w.relay.tick()


def admin_round(w):
    for _ in range(4):
        w.prm.boss_groups._told_at = 0.0
        w.prm.boss_groups.sweep()
    return [t for c, t in w.texts if c == ADMIN]


def her(w, text):
    w.prm.handle({"message_id": f"m{time.time_ns()}", "chat_id": CREATOR, "sender_id": CREATOR, "sender_name": "小美",
                  "content": text, "msg_type": 1, "is_group": False, "timestamp": w.clock.now})


def jobs(w, op=None):
    out = [{**j, "meta": job_meta(j)} for j in w.relay.store.list_jobs(limit=200)]
    return [j for j in out if (j["meta"].get("op") == op if op else not j["meta"].get("op"))]


def drafts(w):
    return [j for j in jobs(w) if not j["meta"].get("system_note")]


def answers(claude, **over):
    """What the fake draft writer answers next."""
    claude.answers(**{"intent": "回她", "slots": {}, "stage_proposal": "", "message_kind": "greeting",
                      "reply_draft": ACK, "attachments_to_send": [], "needs_attention": False, "reason": "kb", **over})


def private(tmp, clock, **prm):
    w = World(tmp, clock, prm_plan="on", prm_tasks="on", prm_draft_context="on", **prm)
    w.prm.register(CREATOR, "小美", "测试达人")
    return w


# ── 1. the day's real case ──────────────────────────────────────────────────────────────────────────────────────

def test_the_real_case_an_operators_new_group_with_pictures_the_receiver_and_a_sample_request(
        worker, model, fake_claude, node, tmp_path):  # noqa: F811
    """2026-12-02: an agency's operator (hooked on another creator's deal) pulls a new group for a creator of the
    agency, posts seven product screenshots, a line with the creator's account and the receiver, and 「老师这里辛苦安排
    寄样」; we typed a bare 「好的」 after it.  The scan takes the group over by itself.  The plan is asked FIRST (her lines
    as 「她那边」), answers sample_order: 「做事」 opens her task by the plan (no 认事 request at all), the draft job is
    handed out only after the plan, carrying it; the worker's prompt has the plan's block; the draft writer still tries
    the 货盘 and its own jst.sample_order: the worker takes both out; the short acknowledgement waits for a person.
    Nothing went to her or her group, nothing was written to a platform."""
    backend = PickBackend()
    backend.names.update({CREATOR: "小美", ASSIST: "测试助理", OTHER: "路人测试", **go.NAMES})
    w = World(tmp_path, Clock(time.mktime((2026, 12, 2, 10, 30, 0, 0, 0, -1))), backend=backend,
              prm_boss_groups="on", prm_group_with=BOSS, prm_boss_group_pick="on", prm_friend_add_brand=go.BRAND,
              prm_group_her_side="on", prm_group_operators="on", prm_tasks="on", prm_draft_context="on")
    try:
        go.first_group(w)                                # (two weeks ago: 阿花 hooked on 小美's deal; plan off then)
        w.start(prm_plan="on")
        s = mac(w, tmp_path, fake_claude, node)
        announce(worker, w, s)
        assert w.relay.worker_ops() == ["plan", "route"]   # (route: 对接人的私聊, PRM_STAFF_CHAT)
        t = w.clock.now
        w.backend.groups[go.PG2] = {"name": go.TITLE2, "members": [ME, BOSS_ID, go.OP, go.AG1, go.AG2, go.LILI],
                                    "joined_at": t, "history_complete": True, "created_at": t}
        w.backend.active[go.PG2] = t
        lines = [*(("[图片]", {"msg_type": 3}),) * 7, (RECEIVER, {}), ("老师这里辛苦安排寄样", {})]
        for n, (text, extra) in enumerate(lines, 1):
            w.backend.say(go.PG2, go.OP, text, t + n, **extra)
        w.backend.say(go.PG2, ME, "好的", t + len(lines) + 1)
        w.clock.now += bg.BOSS_SCAN_SEC + 1
        with a_picture(tmp_path):
            assert w.prm.boss_groups.scan() == 1         # (taken over by itself: a new deal for 小丽)
        lili = go.party_of(w, go.PG2)
        assert lili["wxid"] == go.LILI
        [held] = [j for j in drafts(w) if j["chat_id"] == go.PG2]
        assert held["meta"]["link_first"] is True and held["meta"]["task_note"] is True
        assert w.relay.store.held() == [held["id"]] and "plan" not in held["meta"]
        # the burst settles: the plan is asked first; the worker's poll gets the plan's job, never the held draft
        tick(w, SETTLE_SEC + 2)
        [plan_job] = jobs(w, pl.PLAN_OP)
        assert plan_job["meta"]["party_id"] == lili["id"] and jobs(w, ts.SPOT_OP) == []
        poll(worker, w, s)
        assert w.relay.store.get(plan_job["id"])["status"] == "done"
        [asked] = model.of("plan")
        request = plan_job["meta"]["plan"]
        assert request["where"] == "group" and [x["who"] for x in request["lines"]] == ["她那边"] * 5
        assert RECEIVER not in json.dumps(request, ensure_ascii=False)
        for gone in (PHONE, "测试路8号", "阿花", go.OP, go.LILI):     # (the operator's name, the wxids: never)
            assert gone not in asked["text"], gone
        assert asked["auth"] == f"Bearer {KEY}" and KEY not in asked["text"]
        # the plan answered: her task opened by it, no 认事; the draft job released, carrying the plan
        [task] = w.store.tasks()
        assert task["opened_by"] == "plan" and task["party_id"] == lili["id"]
        assert jobs(w, ts.SPOT_OP) == []
        [row] = w.store.plan_rows()
        assert (row["mode"], row["state"], row["done"]["task"], row["done"]["fallback"]) == ("on", "planned", task["id"],
                                                                                            "")
        assert w.relay.store.held() == []
        released = w.relay.store.get(held["id"])
        plan = json.loads(released["meta"])["plan"]
        assert plan == {"v": 2, "plan_id": row["id"], "read": PLAN["read"], "actions": [SAMPLE], "ask_admin": "",
                        "sure": "high", "reply": ACK}
        # the draft: the worker's prompt has the plan's block; the 货盘 and its own sample order are taken out
        answers(fake_claude, reply_draft=ACK, attachments_to_send=[HUOPAN], platform_action=SAMPLE_ACTION,
                intent="要寄样", reason="她那边要寄样")
        poll(worker, w, s)
        [call] = fake_claude.calls()
        rows = call["prompt"].split("\n")
        assert rows.count(HEAD) == 1 and "- 不填 jst.sample_order：寄样单由「做事」准备" in rows
        packet = w.store.packet_for_job(held["id"])
        assert packet["status"] == PENDING and packet["text"] == ACK and packet["chat_id"] == go.PG2
        assert packet["tool"] == "message.send" and not packet["platform"] and packet["attachments"] == []
        assert packet["needs_attention"] is True and (      # (after the 备用起草模型's own picture line: its pictures)
            "大脑定的这一次怎么办：去掉了草稿里的寄样单（寄样单由「做事」准备）；去掉了附的货盘" in packet["reason"])
        assert packet["meta"]["hold"] in (HER_SIDE_HELD, PICK_UNCONFIRMED_HELD)
        tick(w, 1)
        w.prm.send_approved()
        assert w.store.plan_row(row["id"])["done"]["draft"] == packet["id"]
        # nothing went to her or her group; nothing was written to a platform; no 货盘 job either
        assert [c for c, _ in w.texts if c in (go.PG2, go.LILI)] == [] and [c for c, _ in w.files if c != ADMIN] == []
        assert not any("--execute" in c["argv"] for c in node.calls())
        assert not any(j["meta"].get("huopan") for j in jobs(w))
        assert not [t for t in admin_round(w) if t.startswith(pl.TAG_WORD)]      # (nothing to ask the admin)
    finally:
        w.stop()


# ── 2. 建链接 started by the plan: its step keeps its own action ──────────────────────────────────────────────────

def test_a_link_the_plan_starts_keeps_its_steps_own_action_and_her_draft_does_not_carry_one(
        worker, model, fake_claude, node, tmp_path):  # noqa: F811
    w = private(tmp_path, Clock(time.mktime((2026, 12, 2, 14, 0, 0, 0, 0, -1))))
    try:
        party = w.store.party_by_wxid(CREATOR)
        w.store.add_creator_link(party["id"], "test_daren_77", platform="dy", uid=DY_UID, source="register")
        node.rules([rule(["promotion-strategy-create-designated"], dy_designated_preview(), execute=False)])
        s = mac(w, tmp_path, fake_claude, node)
        model.answers["plan"] = {**PLAN, "read": "她要贝雷帽的专属链接", "reply": "好的老师，专属链接这就给您建",
                                 "actions": [LINK]}
        announce(worker, w, s)
        her(w, f"老师，贝雷帽 {CODE} 能给我建个专属链接吗")
        tick(w, SETTLE_SEC + 2)
        poll(worker, w, s)                               # (the plan)
        [row] = w.store.plan_rows()
        assert row["done"]["link"] == "started"
        [step] = [j for j in jobs(w) if j["meta"].get("system_note")]
        assert "plan" not in step["meta"]                # (a step job never carries it: its own action stays)
        assert step["meta"]["system_note"].startswith("机器人的「大脑」读了她这一轮的话，她在要专属链接：")
        [mine] = drafts(w)
        assert json.loads(w.relay.store.get(mine["id"])["meta"])["plan"]["actions"] == [LINK]
        # her draft first (the lower id): the writer tries a 专属佣金 of its own: the worker takes it out
        answers(fake_claude, reply_draft="好的老师，专属链接这就给您建", platform_action={
            "action": "dy.designated_commission", "item_id": DY_ITEM, "creator_platform_id": DY_UID,
            "commission_rate": 20, "note": "kb"})
        poll(worker, w, s)
        reply = w.store.packet_for_job(mine["id"])
        assert reply["tool"] == "message.send" and not reply["platform"] and reply["needs_attention"] is True
        # the step: its own dy.designated_commission is previewed and waits for 「执行」
        answers(fake_claude, reply_draft="老师，专属佣金开好啦～", message_kind="money", platform_action={
            "action": "dy.designated_commission", "item_id": DY_ITEM, "creator_platform_id": DY_UID,
            "commission_rate": 20, "note": f"对应：{CODE} → {DY_ITEM}；kb"})
        poll(worker, w, s)
        packet = w.store.packet_for_job(step["id"])
        assert (packet["status"], packet["tool"]) == (PENDING, "dy.designated_commission")
        assert packet["platform"]["preview"]["verdict"]
        assert not any("--execute" in c["argv"] for c in node.calls())
        tick(w, 1)
        [line] = [t for t in admin_round(w) if t.startswith(pl.TAG_WORD)]
        assert "按「大脑从她的话里读到的编码」" in line and "你给的编码" not in line
        assert [c for c, _ in w.texts if c == CREATOR] == []
    finally:
        w.stop()


# ── 3. not sure: a holding reply that waits ─────────────────────────────────────────────────────────────────────

def test_a_plan_that_is_not_sure_gives_a_holding_reply_that_waits_with_its_reason(
        worker, model, fake_claude, node, tmp_path):  # noqa: F811
    w = private(tmp_path, Clock(time.mktime((2026, 12, 2, 14, 0, 0, 0, 0, -1))), prm_night_auto_hours="13:00-15:00")
    try:
        w.store.set_gate("greeting", "auto", w.clock.now)
        s = mac(w, tmp_path, fake_claude, node)
        model.answers["plan"] = {**PLAN, "read": "她可能要寄样，也可能只是问问", "sure": "low"}
        announce(worker, w, s)
        her(w, "那几款还有吗，我看看")
        tick(w, SETTLE_SEC + 2)
        poll(worker, w, s)
        [mine] = drafts(w)
        assert "night" not in json.loads(w.relay.store.get(mine["id"])["meta"])
        answers(fake_claude, reply_draft="老师稍等，我确认一下哈", attachments_to_send=[HUOPAN],
                platform_action=SAMPLE_ACTION)
        poll(worker, w, s)
        packet = w.store.packet_for_job(mine["id"])
        assert packet["status"] == PENDING and packet["meta"]["hold"] == pl.LOW_HELD
        assert packet["needs_attention"] is True and packet["attachments"] == [] and not packet["platform"]
        assert w.store.tasks() == [] and jobs(w, ts.SPOT_OP) == []
        tick(w, 1)
        w.prm.send_approved()
        assert [c for c, _ in w.texts if c == CREATOR] == []     # (the gate and the night would have sent it)
        [line] = [t for t in admin_round(w) if t.startswith(pl.TAG_WORD)]
        assert line.split("\n")[1] == "· 没把握，什么都没开，草稿等你看过再发；它本来会做：寄样单（截图里的几款）"
    finally:
        w.stop()


# ── 4. the fallback: rubbish from the model, three in a row; a plan answering too late ───────────────────────────

def test_rubbish_three_times_falls_back_each_time_and_tells_the_admin_once(
        worker, model, fake_claude, node, tmp_path):  # noqa: F811
    w = private(tmp_path, Clock(time.mktime((2026, 12, 2, 14, 0, 0, 0, 0, -1))))
    try:
        s = mac(w, tmp_path, fake_claude, node)
        model.answers["plan"] = "她应该是想要寄样吧，我觉得可以先回她一句"
        for n in range(3):
            announce(worker, w, s)
            her(w, f"老师能寄这顶吗 {n}")
            tick(w, SETTLE_SEC + 2)
            poll(worker, w, s)                           # (the plan: a parse problem)
            [job] = [j for j in drafts(w) if j["status"] == "pending"]
            assert "plan" not in job["meta"] and w.relay.store.held() == []
            answers(fake_claude, reply_draft="好的老师～")
            poll(worker, w, s)                           # (her draft, as with the switch off)
            tick(w, 0)
            assert len(jobs(w, ts.SPOT_OP)) == n + 1     # (认事 judges her lines, as with the switch off)
            spot = w.relay.next_job(0, ("prm",))         # (its answer, by hand in the worker's shape: nothing)
            assert spot["meta"]["op"] == ts.SPOT_OP
            w.finish(spot["id"], text=json.dumps({"version": 1, "op": ts.SPOT_OP, "ok": True, "why": "", "tasks": []}))
            tick(w, 60)
        assert [(r["state"], r["done"]["fallback"]) for r in w.store.plan_rows()] == [("failed", "failed")] * 3
        assert all(r["problem"] == worker.plan_stage.NOT_JSON for r in w.store.plan_rows())
        assert [t for t in admin_round(w) if t.startswith(pl.TAG_WORD)] == [pl.DOWN_TEXT]
        assert [c for c, _ in w.texts if c == CREATOR] == []
    finally:
        w.stop()


def test_a_plan_that_answers_after_the_wait_is_ignored_and_starts_nothing(
        worker, model, fake_claude, node, tmp_path):  # noqa: F811
    w = private(tmp_path, Clock(time.mktime((2026, 12, 2, 14, 0, 0, 0, 0, -1))))
    try:
        s = mac(w, tmp_path, fake_claude, node)
        announce(worker, w, s)
        her(w, "老师能寄这顶吗")
        tick(w, SETTLE_SEC + 2)
        client = worker.RelayClient(s["relay_url"], s["token"])
        taken = client.next_job(wait=0, settings=s, kinds=worker.ALL_KINDS)     # (a worker takes it, says nothing)
        assert taken["meta"]["op"] == "plan"
        tick(w, pl.PLAN_WAIT_SEC + 1)
        [row] = w.store.plan_rows()
        assert (row["state"], row["done"]["fallback"]) == ("failed", "timeout")
        answers(fake_claude, reply_draft="好的老师～")
        poll(worker, w, s)                               # (her draft: released without a plan)
        [mine] = drafts(w)
        assert "plan" not in json.loads(w.relay.store.get(mine["id"])["meta"])
        assert HEAD not in fake_claude.calls()[-1]["prompt"]
        late = json.dumps({"op": "plan", "v": 1, "plan": {**PLAN, "actions": [SAMPLE]}}, ensure_ascii=False)
        w.relay.finish(taken["id"], {"ok": True, "text": late, "duration_s": 50})
        w.relay.tick()
        tick(w, 1)
        assert [t["opened_by"] for t in w.store.tasks()] == []     # (the late plan starts nothing; 认事 is asked)
        assert len(jobs(w, ts.SPOT_OP)) == 1 and w.store.plan_row(row["id"])["state"] == "failed"
    finally:
        w.stop()


# ── 5. an old worker: no op, no hold; the prompt is the switch-off one ───────────────────────────────────────────

def test_an_old_worker_without_the_op_gets_no_plan_no_hold_and_the_switch_off_prompt(
        worker, model, fake_claude, node, tmp_path, monkeypatch):  # noqa: F811
    monkeypatch.setattr(worker, "plan_stage", None)
    prompts, rows = {}, {}
    for mode in ("off", "on"):
        clock = Clock(time.mktime((2026, 12, 2, 14, 0, 0, 0, 0, -1)))
        w = World(tmp_path / mode, clock, prm_plan=mode, prm_tasks="on", prm_draft_context="on")
        w.prm.register(CREATOR, "小美", "测试达人")
        try:
            s = mac(w, tmp_path / mode, fake_claude, node)
            announce(worker, w, s)
            assert w.relay.worker_ops() == []
            her(w, "老师能寄这顶吗")
            assert w.relay.store.held() == ([] if mode == "off" else [drafts(w)[0]["id"]])
            tick(w, SETTLE_SEC + 2)                      # (her burst settled: one round, no request)
            assert w.relay.store.held() == []
            answers(fake_claude, reply_draft="好的老师～")
            poll(worker, w, s)
            prompts[mode] = fake_claude.calls()[-1]["prompt"]
            rows[mode] = [(r["state"], r["done"]["fallback"], r["problem"]) for r in w.store.plan_rows()]
            assert jobs(w, pl.PLAN_OP) == [] and model.requests == []
        finally:
            w.stop()
    assert prompts["on"] == prompts["off"] and HEAD not in prompts["on"]
    assert rows == {"off": [], "on": [("failed", "no_worker", pl.NO_WORKER_PROBLEM)]}


# ── 6. the assistant reads what the plan did ────────────────────────────────────────────────────────────────────

def test_the_assistant_shows_what_the_plan_did_from_the_bots_database_read_only(
        worker, model, fake_claude, node, tmp_path, monkeypatch, capsys):  # noqa: F811
    w = private(tmp_path, Clock(time.time()))
    try:
        s = mac(w, tmp_path, fake_claude, node)
        announce(worker, w, s)
        her(w, "老师这顶能寄吗，收件人 王小美 广东省佛山市")
        tick(w, SETTLE_SEC + 2)
        poll(worker, w, s)
        answers(fake_claude)
        poll(worker, w, s)
        tick(w, 1)
        [row] = w.store.plan_rows()
        [task] = w.store.tasks()
        draft_id = row["done"]["draft"]
        assert draft_id and row["done"]["task"] == task["id"]
    finally:
        w.stop()
    home = tmp_path / "home-assistant"
    home.mkdir()
    (home / "config.json").write_text(json.dumps({"relay_url": "http://127.0.0.1:9", "token": TOKEN,
                                                  "prm_workspace": s["prm_workspace"]}), encoding="utf-8")
    (home / "assistant.json").write_text(json.dumps({"bot_db": str(w.db)}), encoding="utf-8")
    tool = load_assistant(monkeypatch, home)
    monkeypatch.chdir(s["prm_workspace"])
    before = hashlib.sha256(w.db.read_bytes()).hexdigest()
    capsys.readouterr()
    code = tool.main(["plans", "--days", "2"])
    out = capsys.readouterr()
    text = out.out + out.err
    assert code == 0, text
    assert hashlib.sha256(w.db.read_bytes()).hexdigest() == before
    assert f"  办了：开了寄样任务 T{task['id']}，草稿 #{draft_id}" in text.splitlines()
    assert "现在的流程" not in text and "对比" not in text
