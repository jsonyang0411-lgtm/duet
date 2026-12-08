"""大脑试运行 end to end (PRM_PLAN=shadow, 2026-12-01): the bot side (src/prm/plan.py), the worker side
(tools/claude_relay/plan_stage.py, worker.py ``do_plan_job``) and the owner's assistant (tools/assistant/assist.py
``plans``) together.

The relay is real and served over HTTP, the PRM service is real (its database a file, as on the PC), the worker is the
real worker going through its own dispatch: its polls are real ``GET /relay/next`` requests (X-Relay-Kinds,
X-Relay-Ops), the creator's ordinary draft job runs the fake ``claude`` of tests/test_prm_worker.py, the plan job asks the fake
DeepSeek of tests/test_prm_tasks_worker.py (127.0.0.1, ``task_stage.ASK_URL``).  The bot's clock is fake (ten minutes
pass in a line), the worker's is real.  Every name, number and line here is made up.

What these cannot prove: how DeepSeek itself answers, the real WeChat (the fake one records every line the bot sends).
"""

import hashlib
import importlib.util
import json
import time
import types
from pathlib import Path

import pytest

from test_prm import ADMIN, CREATOR, TOKEN, Clock, config
from test_prm_worker import ROOT, fake_claude, worker  # noqa: F401
from test_prm_tasks_worker import KEY, FakeDeepSeek, deepseek  # noqa: F401

from src.prm import plan as pl
from src.prm.service import PrmService, SETTLE_SEC
from src.prm.store import PrmStore
from src.relay.service import ClaudeRelay, job_meta
from src.relay.store import RelayStore

PLAN_KEY = "【怎么回答】只输出一个 JSON 对象"
TRIAL_HEAD = "（试运行）大脑看"
NAME = "小美"
PHONE = "138" "1234" "5678"                  # made up (in parts: no phone-like run in the source)
STREET = "某某路100号"
HER = [f"老师，我是{NAME}，那顶贝雷帽能给我建个专属链接吗", f"电话 {PHONE}，地址广东省佛山市南海区{STREET}"]
PLAN = {"read": "她要贝雷帽的专属链接", "reply": "好的老师，这就给您建专属链接",
        "actions": [{"tool": "exclusive_link", "args": {"what": "贝雷帽", "prefix": ""}, "why": "她要专属链接"}],
        "ask_admin": "她的抖音号还不知道，要先找吗", "sure": "low"}
TOOL = ROOT / "tools" / "assistant" / "assist.py"


@pytest.fixture
def model(deepseek, worker, monkeypatch):  # noqa: F811
    """The fake DeepSeek: a plan job's request is the one whose text has the plan prompt's answer heading."""
    monkeypatch.setitem(FakeDeepSeek.KEYS, "plan", PLAN_KEY)
    monkeypatch.setattr(worker.plan_stage, "PLAN_TIMEOUT_SEC", 2.0)
    deepseek.answers["plan"] = PLAN
    return deepseek


# ── the bot and the Mac ─────────────────────────────────────────────────────────────────────────────────────────

def make_bot(tmp, mode, clock):
    """The relay (served over HTTP) and the PRM service as Bot.run wires them, the PRM database a file
    (``<tmp>/bot/data/prm.db``), WeChat a fake one recording every line and file; 微信里审批草稿 on, so the admin's
    own chat gets the draft notices of the existing flow too."""
    texts, files = [], []
    relay = ClaudeRelay(config(), store=RelayStore(":memory:"), clock=clock, files_dir=tmp / "relay",
                        send=lambda c, t: texts.append((c, t)) or True)
    db = tmp / "bot" / "data" / "prm.db"
    db.parent.mkdir(parents=True)
    prm = PrmService(config(prm_plan=mode, prm_holding_min=0, prm_wechat_review="on"), relay, store=PrmStore(db),
                     clock=clock, send=lambda c, t: texts.append((c, t)) or True,
                     send_file=lambda c, p: files.append((c, Path(p).name)) or True)
    prm.register(CREATOR, NAME, "测试达人")
    relay.start()
    host, port = relay.address
    return types.SimpleNamespace(relay=relay, prm=prm, url=f"http://{host}:{port}", texts=texts, files=files,
                                 clock=clock, db=db)


def stop(b):
    b.prm.stop()
    b.relay.stop()
    b.prm.store.close()


def mac(b, tmp, fake_claude):  # noqa: F811
    """The worker's config.json: this bot, the fake claude, a business folder, DeepSeek as the provider (its key file
    0600)."""
    key = tmp / "deepseek.key"
    key.write_text(KEY + "\n", encoding="utf-8")
    key.chmod(0o600)
    ws = tmp / "biz"
    (ws / "kb").mkdir(parents=True)
    (ws / "kb" / "合作政策.md").write_text("测试政策", encoding="utf-8")
    return dict(relay_url=b.url, token=TOKEN, projects={}, default_project=str(tmp), claude_bin=fake_claude.path,
                permission_mode="auto", max_budget_usd=0, timeout_min=60, model="",
                extra_args=["--dangerously-skip-permissions"], prm_workspace=str(ws), prm_model="", prm_timeout_min=5,
                prm_max_budget_usd=0,
                prm_provider={"enabled": True, "base_url": "https://api.deepseek.com/anthropic", "key_file": str(key),
                              "config_dir": str(tmp / "claude-deepseek")})


def poll(worker, b, s):  # noqa: F811
    """One real poll of the worker (GET /relay/next with its headers) and the job it takes done, then the relay's
    round (the answer handed to the PRM service).  Only called when a job is ready (the poll would wait otherwise)."""
    client = worker.RelayClient(s["relay_url"], s["token"])
    worker.serve(s, client, worker.Stopper(), once=True)
    b.relay.tick()


def her(b, text):
    b.prm.handle({"message_id": f"m{time.time_ns()}", "chat_id": CREATOR, "sender_id": CREATOR, "sender_name": NAME,
                  "content": text, "msg_type": 1, "is_group": False, "timestamp": b.clock.now})


def tick(b, secs):
    """The bot's sender round ``secs`` later (the worker's announcement is whatever its own polls said)."""
    b.clock.now += secs
    b.prm.plan._last = 0.0
    b.prm.tick()
    b.relay.tick()


def admin_round(b):
    for _ in range(4):                                  # (three lines a round at most)
        b.prm.boss_groups._told_at = 0.0
        b.prm.boss_groups.sweep()


def jobs(b, op=None):
    out = [{**j, "meta": job_meta(j)} for j in b.relay.store.list_jobs(limit=100)]
    return [j for j in out if (j["meta"].get("op") == op if op else not j["meta"].get("op"))]


def trial_lines(b):
    return [t for c, t in b.texts if c == ADMIN and t.startswith(TRIAL_HEAD)]


def conversation(worker, fake_claude, tmp, mode, clock_at, *, plan_worker=True):  # noqa: F811
    """Her two lines; the worker's poll takes her draft job (the existing flow, through the fake claude); the bot's
    round (a plan job when ``mode`` is shadow and the worker announced the op); the worker's poll takes the plan job;
    ten minutes on (the fake clock) the comparison, and the admin's queue sent.  Returns the bot (stopped, its store
    closed) and what was seen on the way."""
    b = make_bot(tmp, mode, Clock(clock_at))
    seen = {}
    try:
        s = mac(b, tmp, fake_claude)
        her(b, HER[0])
        b.clock.now += 2
        her(b, HER[1])
        b.clock.now += SETTLE_SEC + 2
        poll(worker, b, s)                              # (her draft job: the existing flow)
        seen["ops"] = b.relay.worker_ops()
        seen["drafts"] = [j["status"] for j in jobs(b)]
        tick(b, 2)                                      # (her burst settled: the request, if any)
        seen["plan_jobs"] = jobs(b, pl.PLAN_OP)
        if seen["plan_jobs"] and plan_worker:
            poll(worker, b, s)                          # (the plan job: the fake DeepSeek)
        seen["rows_planned"] = b.prm.store.plan_rows()
        tick(b, pl.COMPARE_SEC + 1)                     # (ten minutes on: compared, told)
        admin_round(b)
        seen["rows"] = b.prm.store.plan_rows()
        seen["ws"] = Path(s["prm_workspace"])
        seen["plan_jobs"] = jobs(b, pl.PLAN_OP)
    finally:
        stop(b)
    return b, seen


# ── 1. the whole path ───────────────────────────────────────────────────────────────────────────────────────────

def test_the_whole_path_from_her_lines_to_the_owners_line(worker, model, fake_claude, tmp_path):  # noqa: F811
    """She asks for an exclusive link.  The worker's real poll announces the op (X-Relay-Ops: plan, read by the relay
    off the HTTP request); the bot submits ONE plan job carrying her party id; the worker answers it through the fake
    model with a plan holding ``exclusive_link``; the row is ``planned`` with that plan; the model's request carries
    nothing of hers beyond the contract's masking; ten minutes on the existing flow's side is filled (a plain reply
    draft, nothing started), the verdict is ``differs`` and the owner's own chat has the trial's line once.  Nothing
    reached her, and every other line sent is what the same conversation with PRM_PLAN=off sends."""
    start = time.time()
    b, seen = conversation(worker, fake_claude, tmp_path / "shadow", "shadow", start)
    assert seen["ops"] == ["plan", "route"]              # (the worker's GET /relay/next said so; route: PRM_STAFF_CHAT)
    assert seen["drafts"] == ["done"]                    # (her draft job, as always)
    [job] = seen["plan_jobs"]
    meta = job["meta"]
    party = 1
    assert meta["op"] == "plan" and meta.get("party_id") == party and job["text"] == pl.JOB_TEXT
    assert job["status"] == "done"
    [row] = seen["rows"]
    assert (row["party_id"], row["state"], row["mode"], row["chat_id"]) == (party, "planned", "shadow", CREATOR)
    assert row["plan"] == PLAN and row["job_id"] == str(job["id"]) and row["problem"] == ""
    # what the fake model received: her lines masked by the bot as the contract says, nothing of hers added
    [asked] = model.of("plan")
    assert len(model.requests) == 1
    text = asked["text"]
    assert asked["auth"] == f"Bearer {KEY}" and KEY not in text
    for gone in (NAME, PHONE, STREET, "南海区", CREATOR):
        assert gone not in text, gone
    lines = row["lines"]
    assert [x["who"] for x in lines] == ["她", "她"]
    assert lines[0]["text"] == "老师，我是她，那顶贝雷帽能给我建个专属链接吗"
    assert lines[1]["text"].startswith("电话 〈手机1〉，地址广东省佛山市") and STREET not in lines[1]["text"]
    for line in lines:
        assert line["text"] in text
    assert "- exclusive_link（" in text and "【规则】" in text and "- 现在：" in text
    # ten minutes on: the existing flow's side, the verdict, the owner's line
    draft_id = row["old"]["draft"]["id"]
    assert row["old"] == {"at": row["old"]["at"], "task": "", "task_id": None,
                          "draft": {"id": draft_id, "action": "", "assets": ""}, "account_find": False,
                          "manual": False}
    assert row["old"]["at"] >= start + pl.COMPARE_SEC and row["verdict"] == "differs" and row["told_at"]
    assert trial_lines(b) == ["\n".join([
        f"（试运行）大脑看 {NAME} 这几句：她要贝雷帽的专属链接",
        "· 它会回：「好的老师，这就给您建专属链接」",
        "· 它会做：专属链接（贝雷帽）",
        "· 要问你：她的抖音号还不知道，要先找吗",
        "· 现在的流程：只起草了回复（草稿 #1）",
        "这条只是给你看，什么都没做"])]
    # nothing went to her, and everything else sent is the same conversation's with PRM_PLAN=off
    assert [c for c, _ in b.texts if c != ADMIN] == [] and b.files == []
    off, off_seen = conversation(worker, fake_claude, tmp_path / "off", "off", start)
    assert off_seen["ops"] == ["plan", "route"] and off_seen["plan_jobs"] == [] and off_seen["rows"] == []
    assert [x for x in b.texts if not x[1].startswith(TRIAL_HEAD)] == off.texts
    assert b.files == off.files
    assert any(c == ADMIN and "草稿" in t for c, t in off.texts)      # (the existing flow's own notice: in both)


# ── 2. a worker that does not announce the op ───────────────────────────────────────────────────────────────────

def test_a_worker_that_does_not_announce_the_op_gets_no_plan_job(worker, model, fake_claude, tmp_path,  # noqa: F811
                                                                 monkeypatch):
    """An older worker (no plan_stage: no X-Relay-Ops header): the bot makes no ``plans`` row and queues no plan job
    (a plan job, carrying a party id, would run there as an ordinary draft); her draft job goes as always."""
    monkeypatch.setattr(worker, "plan_stage", None)
    b, seen = conversation(worker, fake_claude, tmp_path, "shadow", time.time())
    assert seen["ops"] == [] and seen["plan_jobs"] == [] and seen["rows"] == []
    assert seen["drafts"] == ["done"] and model.requests == []
    assert trial_lines(b) == [] and [c for c, _ in b.texts if c != ADMIN] == []
    assert any(c == ADMIN and "草稿" in t for c, t in b.texts)        # (her draft came and was noticed as always)


# ── 3. the model answers rubbish ────────────────────────────────────────────────────────────────────────────────

def test_rubbish_from_the_model_fails_the_row_with_the_parse_problem_and_the_owner_hears_nothing(  # noqa: F811
        worker, model, fake_claude, tmp_path):
    model.answers["plan"] = "她应该是想要链接吧，我觉得可以先回她一句"
    b, seen = conversation(worker, fake_claude, tmp_path, "shadow", time.time())
    [row] = seen["rows"]
    assert row["state"] == "failed" and row["plan"] == {} and row["verdict"] == "" and not row["told_at"]
    assert row["problem"] == worker.plan_stage.NOT_JSON
    [job] = seen["plan_jobs"]
    assert job["status"] == "done"
    assert trial_lines(b) == [] and [c for c, _ in b.texts if c != ADMIN] == []


# ── 4. the three sides agree; the assistant shows the plan ──────────────────────────────────────────────────────

def load_assistant(monkeypatch, home):
    spec = importlib.util.spec_from_file_location("assistant_tool_plan_e2e", TOOL)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    monkeypatch.setattr(module.worker, "HOME_DIR", home)
    return module


def test_the_three_sides_name_the_same_things(worker, monkeypatch, tmp_path):  # noqa: F811
    ws = worker.plan_stage
    tool = load_assistant(monkeypatch, tmp_path)
    assert pl.PLAN_OP == ws.PLAN_OP == worker.PLAN_OP == "plan" and pl.PLAN_V == ws.PLAN_V == worker.PLAN_V == 1
    assert pl.PLAN_TOOLS == ws.PLAN_TOOLS == tool.PLAN_TOOLS
    assert pl.ARGS == ws.PLAN_ARGS and pl.ASSETS == ws.ASSETS and pl.CODES == ws.CODES
    assert (pl.READ_CHARS, pl.REPLY_MAX, pl.WHY_CHARS, pl.ASK_CHARS, pl.ACTIONS_MAX, pl.WAYBILLS_MAX) == (
        ws.READ_CHARS, ws.REPLY_CHARS, ws.WHY_CHARS, ws.ASK_ADMIN_CHARS, ws.PLAN_ACTIONS, ws.WAYBILLS_MAX)
    assert (pl.LINES_MAX, pl.LINE_CHARS, pl.RECENT_MAX) == (ws.LINES_MAX, ws.LINE_CHARS, ws.RECENT_MAX)
    assert set(pl.WHO_LINES) == set(ws.LINE_WHO)
    assert tool.PLAN_RULES == worker.PLAN_RULES_FILE == ws.rules_path()


def test_the_assistant_shows_the_plan_from_the_bots_database_read_only(worker, model, fake_claude, tmp_path,  # noqa
                                                                     monkeypatch, capsys):
    """``assist.py plans`` against the bot's database file of the whole path (the assistant's config pointing at it;
    the business folder's .prm_db is the one the worker wrote when it first served that bot): her lines, 「大脑：…」,
    「会做：专属链接（…）」, the existing flow's line and 「不一样」; not a byte of the file changed."""
    b, seen = conversation(worker, fake_claude, tmp_path / "pc", "shadow", time.time())
    [row] = seen["rows"]
    home = tmp_path / "home-assistant"
    home.mkdir()
    (home / "config.json").write_text(json.dumps({"relay_url": "http://127.0.0.1:9", "token": TOKEN,
                                                  "prm_workspace": str(seen["ws"])}), encoding="utf-8")
    (home / "assistant.json").write_text(json.dumps({"bot_db": str(b.db)}), encoding="utf-8")
    tool = load_assistant(monkeypatch, home)
    monkeypatch.chdir(seen["ws"])
    before = hashlib.sha256(b.db.read_bytes()).hexdigest()
    capsys.readouterr()
    code = tool.main(["plans", "--days", "2"])
    out = capsys.readouterr()
    text = out.out + out.err
    assert code == 0, text
    assert hashlib.sha256(b.db.read_bytes()).hexdigest() == before
    rows = text.splitlines()
    assert rows[0].endswith("大脑的计划 1 个：一样 0，不一样 1，还没比 0，没出成 0。"), rows[0]
    start = next(n for n, r in enumerate(rows) if r.startswith("===== 大脑的计划开始"))
    block = rows[start + 1:-1]
    assert block[0].startswith(f"#{row['id']} ") and block[0].endswith(f"「{NAME}」 私聊"), block[0]
    assert block[1:] == [
        "  她：老师，我是她，那顶贝雷帽能给我建个专属链接吗",
        f"  她：{row['lines'][1]['text']}",
        "  大脑：她要贝雷帽的专属链接",
        "  会回：好的老师，这就给您建专属链接",
        "  会做：专属链接（贝雷帽）",
        "  要问你：她的抖音号还不知道，要先找吗",
        "  把握：低",
        f"  现在的流程：草稿 #{row['old']['draft']['id']}（只回话）",
        "  对比：不一样"]
    assert PHONE not in text and CREATOR not in text and STREET not in text
