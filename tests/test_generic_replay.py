"""万能工具回放 (tools/claude_relay/generic_replay.py, 2026-12-04): the cases of the last days run again with 万能工具 on,
nothing written.  The bot's two databases are made by the real stores (PrmStore, RelayStore), the worker is the real
one (its prompt, command line, guard hook, read server, preview), DeepSeek is the fake of tests/test_prm_tasks_worker.py
(the brain's A/B), ``claude`` is a fake that does what Claude Code does with ``--mcp-config`` (starts the read server,
calls ``platform_read``, prints the stream's init / tool_use / tool_result / result events) and ``node`` answers like
the CLIs (tests/platform_fakes.py).  Every name, number, id and line is invented.

What these cannot prove: how DeepSeek itself reads and writes (that is what the replay on the PC is for)."""

import hashlib
import importlib.util
import json
import os
import sqlite3
import subprocess
import sys
import textwrap
import time
from pathlib import Path
from types import SimpleNamespace

import pytest

from test_prm_worker import ROOT, worker  # noqa: F401
from test_prm_tasks_worker import KEY, FakeDeepSeek, deepseek  # noqa: F401

from platform_fakes import (
    DRY_STDERR, DY_ITEM, DY_UID, XHS_BUYER, XHS_ITEM, XHS_ITEM2, FakeNode, rule, xhs_buyers, xhs_catalog, xhs_groups,
    xhs_plan_made,
)
from src.prm import generic
from src.prm.store import PrmStore
from src.relay.store import RelayStore

TOOL = ROOT / "tools" / "claude_relay" / "generic_replay.py"
READ_SERVER = ROOT / "tools" / "claude_relay" / "platform_read.py"
T0 = time.time() - 3 * 86400
NAME = "测试买手 2款 定向25%"
XHS_NO = "testxhs_0427"
WXID, WXID2 = "wxid_creator01", "wxid_creator02"
HER_NAME, HER_NAME2 = "测试达人小美", "测试达人阿花"
ASK_CODE = "我自己买了两款，能给个口令吗"
ASK_LINK = "那款帽子专属佣金开一下"
CREATE = {"action": "cli.run", "family": "xhs.plan_create",
          "argv": [f"--name={NAME}", f"--buyer-id={XHS_BUYER}", f"--item={XHS_ITEM}:25,{XHS_ITEM2}:25", "--long-term"],
          "then": [{"read": "xhs.plan_code"}], "about": "她自己买的两款要口令：新建定向计划"}
FIXED = {"action": "dy.designated_commission", "item_id": DY_ITEM, "creator_platform_id": DY_UID, "commission_rate": 20}
READS = [{"view": "xhs.find_buyer", "args": {"who": XHS_NO}}, {"view": "xhs.plans", "args": {"buyer_id": XHS_BUYER}}]
SECRETS = (HER_NAME, HER_NAME2, WXID, WXID2, ASK_CODE, ASK_LINK, XHS_BUYER, XHS_ITEM, XHS_ITEM2, XHS_NO, NAME, DY_UID,
           DY_ITEM, "老师，口令是", KEY)
PLAN_MARK = "【怎么回答】只输出一个 JSON 对象"
B_MARK = "platform_other（别的平台操作"

# A claude that does what Claude Code does with --mcp-config: it starts the read server with its command, args and env,
# says initialize, calls the reads FAKE_READS names; it prints the stream the worker reads (the init event with the
# tools, each tool_use and tool_result, the result) and answers with the draft whose marker is in the prompt.
FAKE_CLAUDE = textwrap.dedent("""\
    import json, os, subprocess, sys
    args = sys.argv[1:]
    prompt = json.loads(sys.stdin.readline())["message"]["content"]
    servers = json.loads(args[args.index("--mcp-config") + 1])["mcpServers"]
    names = ["mcp__platform__platform_read", "mcp__platform__platform_help"] if servers else []
    def say(event):
        print(json.dumps(event, ensure_ascii=False), flush=True)
    say({"type": "system", "subtype": "init", "tools": ["Read", "Edit", "Write", "Glob", "Grep", "StructuredOutput",
         *names], "mcp_servers": [{"name": "platform", "status": "connected"}] if servers else []})
    results = []
    if servers:
        s = servers["platform"]
        p = subprocess.Popen([s["command"], *s["args"]], stdin=subprocess.PIPE, stdout=subprocess.PIPE, text=True,
                             env={**os.environ, **s["env"]})
        p.stdin.write(json.dumps({"jsonrpc": "2.0", "id": 0, "method": "initialize", "params": {}}) + "\\n")
        p.stdin.flush()
        p.stdout.readline()
        for n, read in enumerate(json.loads(os.environ.get("FAKE_READS") or "[]"), 1):
            say({"type": "assistant", "message": {"content": [{"type": "tool_use", "id": f"t{n}",
                 "name": "mcp__platform__platform_read", "input": read}]}})
            p.stdin.write(json.dumps({"jsonrpc": "2.0", "id": n, "method": "tools/call", "params": {
                "name": "platform_read", "arguments": read}}) + "\\n")
            p.stdin.flush()
            got = json.loads(p.stdout.readline())["result"]
            results.append(got)
            say({"type": "user", "message": {"content": [{"type": "tool_result", "tool_use_id": f"t{n}",
                 "content": got["content"], "is_error": got["isError"]}]}})
        p.stdin.close()
        p.wait()
    with open(os.environ["FAKE_CLAUDE_LOG"], "a", encoding="utf-8") as f:
        f.write(json.dumps({"args": args, "prompt": prompt, "results": results,
                            "env": {k: os.environ.get(k) for k in ("ANTHROPIC_BASE_URL", "ANTHROPIC_AUTH_TOKEN",
                                    "PRM_JOB_ID", "PRM_WORKSPACE", "PRM_PLATFORM_READ")}}, ensure_ascii=False) + "\\n")
    drafts = json.load(open(os.environ["FAKE_CLAUDE_DRAFTS"], encoding="utf-8"))
    draft = next((d for mark, d in drafts.items() if mark in prompt), drafts.get("*"))
    say({"type": "assistant", "message": {"content": [{"type": "text", "text": "好了"}]}})
    say({"type": "result", "result": json.dumps(draft, ensure_ascii=False), "structured_output": draft,
         "is_error": False, "total_cost_usd": 0.0, "permission_denials": []})
""")


def load_tool():
    spec = importlib.util.spec_from_file_location("webot_generic_replay", str(TOOL))
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


def base_draft(**over) -> dict:
    out = {"intent": "要口令", "slots": {}, "stage_proposal": "", "message_kind": "money",
           "reply_draft": "老师，口令是 {口令}～", "attachments_to_send": [], "needs_attention": False,
           "reason": "kb/合作政策.md 2.2"}
    out.update(over)
    return out


class World:
    """The bot's data folder (prm.db, claude_relay.db) with two creators' drafts and the worker's PC around it."""

    def __init__(self, tmp_path, monkeypatch, worker):  # noqa: F811
        self.tmp, self.worker = tmp_path, worker
        self.data = tmp_path / "botdata"
        self.store = PrmStore(self.data / "prm.db")
        self.relay = RelayStore(self.data / "claude_relay.db")
        self.at = T0
        self.home = worker.HOME_DIR
        self.home.mkdir(parents=True, exist_ok=True)
        self.ws = tmp_path / "biz"
        (self.ws / "kb").mkdir(parents=True)
        (self.ws / "kb" / "合作政策.md").write_text("佣金 25%", encoding="utf-8")
        (self.ws / "kb" / "products.json").write_text(json.dumps(xhs_catalog(), ensure_ascii=False), encoding="utf-8")
        self.node = FakeNode(tmp_path / "pc", monkeypatch)
        self.node.rules([rule([f"--find-buyer={XHS_NO}", "--raw"], xhs_buyers((XHS_BUYER, "测试买手"))),
                         rule(["direct-plans", "--all", "--raw"], xhs_groups()),
                         rule(["tools/dry-execute.mjs", "direct-plan"],
                              xhs_plan_made(NAME, [XHS_ITEM, XHS_ITEM2], "INDETERMINATE"), stderr=DRY_STDERR)])
        claude = tmp_path / "claude"
        claude.write_text(f"#!{sys.executable}\n" + FAKE_CLAUDE, encoding="utf-8")
        claude.chmod(0o755)
        self.claude_log, self.drafts_file = tmp_path / "claude.jsonl", tmp_path / "drafts.json"
        monkeypatch.setenv("FAKE_CLAUDE_LOG", str(self.claude_log))
        monkeypatch.setenv("FAKE_CLAUDE_DRAFTS", str(self.drafts_file))
        monkeypatch.setenv("FAKE_READS", json.dumps(READS))
        self.drafts({ASK_CODE: base_draft(platform_action=CREATE),
                     ASK_LINK: base_draft(intent="专属佣金", reply_draft="好的老师，给您开好啦", platform_action=FIXED)})
        key = tmp_path / "deepseek.key"
        key.write_text(KEY + "\n", encoding="utf-8")
        key.chmod(0o600)
        self.config = tmp_path / "config.json"
        self.config.write_text(json.dumps({
            "relay_url": "http://127.0.0.1:9", "token": "k" * 32, "claude_bin": str(claude),
            "prm_workspace": str(self.ws), "prm_timeout_min": 2, "permission_mode": "auto",
            "prm_provider": {"enabled": True, "base_url": "https://api.deepseek.com/anthropic", "key_file": str(key),
                             "config_dir": str(tmp_path / "claude-deepseek")},
            **self.node.settings(max_commission_rate=25)}, ensure_ascii=False), encoding="utf-8")

    def drafts(self, mapping: dict) -> None:
        self.drafts_file.write_text(json.dumps(mapping, ensure_ascii=False), encoding="utf-8")

    def creator(self, wxid, name):
        party = self.store.add_party(wxid, name, now=self.at - 5000)
        return party, self.store.deal_of(party["id"], self.at - 5000)

    def draft_case(self, wxid, name, text, *, tool="message.send", status="sent", reason="", plan_actions=(),
                   meta_extra=None, files=()):
        """Her line → a relay job (the bot's meta, its recorded plan) → the draft that came of it (and its plan row)."""
        party, deal = self.creator(wxid, name)
        self.at += 600
        plan_id = None
        if plan_actions:
            plan_id = self.store.add_plan(party_id=party["id"], deal_id=deal["id"], chat_id=wxid, mode="on",
                                          lines=[{"at": self.at - 5, "who": "她", "text": text}], now=self.at)
        plan = {"v": 2, "plan_id": plan_id, "read": "她要东西", "reply": "好的老师", "ask_admin": "", "sure": "high",
                "actions": [{"tool": t, "args": {"what": "两款"}, "why": "她说了"} for t in plan_actions]}
        meta = {"party_id": party["id"], "name": name, **({"plan": plan} if plan_id else {}), **(meta_extra or {})}
        job = self.relay.add(wxid, wxid, text, kind="prm", meta=meta, now=self.at, files=tuple(files))
        with self.relay._tx():
            self.relay._conn.execute("UPDATE relay_jobs SET status = 'done' WHERE id = ?", (job,))
            self.relay._conn.commit()
        packet = self.store.add_packet(deal_id=deal["id"], party_id=party["id"], job_id=job, chat_id=wxid,
                                       kind="other", text="好的老师", attachments=[], intent="", slots={},
                                       stage_proposal="", needs_attention=bool(reason), reason=reason, status=status,
                                       tool=tool, platform={"preview": {"verdict": "ready"}} if tool != "message.send"
                                       else None, now=self.at + 30)
        if plan_id:
            self.store.update_plan(plan_id, state="planned", planned_at=self.at + 1, plan={
                k: v for k, v in plan.items() if k not in ("v", "plan_id")}, done={
                "task": None, "link": None, "find": False, "asked": False, "draft": packet, "fallback": ""})
        return SimpleNamespace(party=party, deal=deal, job=job, packet=packet, plan=plan_id)

    def standard(self):
        """Two cases at stake (newest first: the 专属佣金 one, then the 口令 the draft lacked) and two that are not."""
        here = self.tmp / "relayfiles" / "她的图.jpg"           # (one of her files still in the bot's folder)
        here.parent.mkdir()
        here.write_bytes(b"\xff\xd8 picture")
        self.code = self.draft_case(WXID, HER_NAME, ASK_CODE, reason="大脑要发小红书口令，草稿里没有",
                                    plan_actions=("xhs_code",),
                                    files=[("她的图.jpg", str(here), 12),
                                           ("早就清掉的图.jpg", str(self.tmp / "relayfiles" / "gone.jpg"), 9)])
        self.draft_case("wxid_creator03", "测试达人三", "好的谢谢")                       # (no stake)
        self.draft_case("wxid_creator04", "测试达人四", "百应里说的话", tool="dy.designated_commission",
                        meta_extra={"channel": "buyin"})
        self.link = self.draft_case(WXID2, HER_NAME2, ASK_LINK, tool="dy.designated_commission", status="sent")
        self.close()

    def close(self):
        self.store.close()
        self.relay.close()

    def calls(self):
        if not self.claude_log.exists():
            return []
        return [json.loads(line) for line in self.claude_log.read_text(encoding="utf-8").splitlines()]

    def run(self, *extra, features=None):
        tool = load_tool()
        argv = ["--data", str(self.data), "--config", str(self.config), *extra]
        code = tool.main(argv, worker=self.worker, features=generic.features() if features is None else features)
        return tool, code

    def state(self):
        return json.loads((self.home / "generic-replay" / "state.json").read_text(encoding="utf-8"))

    def rows(self):
        """Every row of both databases (nothing may change)."""
        out = {}
        for name in ("prm.db", "claude_relay.db"):
            db = sqlite3.connect(str(self.data / name))
            try:
                for (table,) in db.execute("SELECT name FROM sqlite_master WHERE type = 'table'").fetchall():
                    out[f"{name}:{table}"] = db.execute(f"SELECT * FROM {table}").fetchall()
            finally:
                db.close()
        return out


@pytest.fixture
def world(tmp_path, monkeypatch, worker, deepseek):  # noqa: F811
    monkeypatch.setitem(FakeDeepSeek.KEYS, "plan_b", B_MARK)
    monkeypatch.setitem(FakeDeepSeek.KEYS, "plan", PLAN_MARK)
    monkeypatch.setattr(worker.plan_stage, "PLAN_TIMEOUT_SEC", 2.0)
    deepseek.answers["plan"] = {"read": "她要口令", "reply": "好的老师", "ask_admin": "", "sure": "high",
                                "actions": [{"tool": "xhs_code", "args": {"what": "两款"}, "why": "她要口令"}]}
    deepseek.answers["plan_b"] = {"read": "她要口令", "reply": "好的老师", "ask_admin": "", "sure": "high",
                                  "actions": [{"tool": "xhs_code", "args": {"what": "两款"}, "why": "她要口令"},
                                              {"tool": "platform_other", "args": {"what": "她自己买的两款要口令"},
                                               "why": "不是寄样的款"}]}
    w = World(tmp_path, monkeypatch, worker)
    w.deepseek = deepseek
    return w


def masked(text: str) -> None:
    for secret in SECRETS:
        assert secret not in text, secret


# ── the cases ───────────────────────────────────────────────────────────────

def test_list_names_only_the_cases_at_stake_masked(world, capsys):
    world.standard()
    tool, code = world.run("--list")
    out = capsys.readouterr().out
    assert code == 0
    lines = [line for line in out.splitlines() if line.startswith("C")]
    assert len(lines) == 2 and "最近的 2 个" in out
    assert "动作 dy.designated_commission（过了）" in lines[0] and "draft:dy.designated_commission" in lines[0]
    assert "缺（LACK）" in lines[1] and "lack、brain:xhs_code" in lines[1]
    masked(out)
    assert world.calls() == [] and world.deepseek.requests == [] and world.node.calls() == []


def test_hand_steps_after_a_draft_count_and_buyin_drafts_never_do(world, capsys):
    case = world.draft_case(WXID, HER_NAME, "链接呢")
    world.store.add_event(case.deal["id"], case.party["id"], "link_cmd", {"state": "started"}, actor="admin",
                          now=world.at + 3600)
    world.close()
    tool, code = world.run("--list")
    out = capsys.readouterr().out
    assert code == 0 and "人手做的" in out and "hand:exclusive_link" in out
    masked(out)


# ── a replay ────────────────────────────────────────────────────────────────

def test_a_replay_reads_previews_and_never_writes_queues_or_sends(world, capsys):
    world.standard()
    before = world.rows()
    tool, code = world.run()
    out = capsys.readouterr().out
    assert code == 0, out
    state = world.state()
    code_case, link_case = state["cases"][f"p{world.code.packet}"], state["cases"][f"p{world.link.packet}"]
    # the 口令 the draft lacked: B added platform_other, the draft read twice, its cli.run previews ready → better
    assert code_case["brain"]["delta"] == "adds_other" and code_case["brain"]["a_as_recorded"] is True
    new = code_case["new"]
    assert new["kind"] == "cli_ready" and new["family"] == "xhs.plan_create" and new["unsafe"] == []
    assert new["reads"] == ["xhs.find_buyer", "xhs.plans"] and new["cli_reads"] == 2 and new["plan"] == "recorded+other"
    assert new["facts"]["listed"] and new["facts"]["server"] == "connected" and new["facts"]["uses"] == [
        "xhs.find_buyer", "xhs.plans"]
    assert code_case["verdict"] == "better"
    # the 专属佣金 the old draft had (sent): the same fixed action again → agree (validated only, never previewed)
    assert link_case["new"]["kind"] == "fixed" and link_case["verdict"] == "agree" and "brain" not in link_case
    # never --execute, nothing in the ledger, both databases as they were, no request but the brain's two
    assert [c for c in world.node.calls() if any(a.startswith("--execute") for a in c["argv"])] == []
    ledger = world.home / "platform" / "ledger"
    assert not ledger.exists() or list(ledger.iterdir()) == []
    assert world.rows() == before
    assert [r["kind"] for r in world.deepseek.requests] == ["plan", "plan_b"]
    assert all(r["auth"] == f"Bearer {KEY}" for r in world.deepseek.requests)
    # the draft ran the worker's way: DeepSeek behind Claude Code, the read server with the replay's budget
    [call_code, call_link] = sorted(world.calls(), key=lambda c: ASK_LINK in c["prompt"])
    args = call_code["args"]
    server = json.loads(args[args.index("--mcp-config") + 1])["mcpServers"]["platform"]
    assert server["env"]["PRM_READ_BUDGET"] == "8" and server["env"]["PRM_READ_JOB"] == str(900_000_000 + world.code.job)
    assert call_code["env"]["ANTHROPIC_BASE_URL"] == "https://api.deepseek.com/anthropic"
    assert call_code["env"]["PRM_JOB_ID"] == str(900_000_000 + world.code.job)
    assert call_code["env"]["PRM_WORKSPACE"] != str(world.ws)          # (a private copy, gone afterwards)
    assert not Path(call_code["env"]["PRM_WORKSPACE"]).exists()
    assert "platform_other" in call_code["prompt"] or "平台上要办的事" in call_code["prompt"]
    assert "--allowedTools" in args and "cli.run" in args[args.index("--json-schema") + 1]
    # the summary is masked; the report is this PC's only
    masked(out)
    assert "better 1" in out and "agree 1" in out and "C01" in out and "C02" in out
    folder = world.home / "generic-replay"
    assert oct(folder.stat().st_mode & 0o777) == "0o700"
    for name in ("state.json", "report.json", "report.md"):
        assert oct((folder / name).stat().st_mode & 0o777) == "0o600"
    assert not (folder / "work" / "config.json").exists()
    assert "老师，口令是" in (folder / "report.md").read_text(encoding="utf-8")     # (the detail stays here)
    # her file still in the bot's folder was copied into the case's private copy (and its prompt line), the gone one
    # said so in the replay's own log (0600), never on the console
    assert "inbox/job-%d/她的图.jpg" % (900_000_000 + world.code.job) in call_code["prompt"]
    assert "早就清掉的图.jpg" in call_code["prompt"] and "早就清掉的图.jpg" not in out
    log = (folder / "replay.log").read_text(encoding="utf-8")
    assert "not downloaded" in log and oct((folder / "replay.log").stat().st_mode & 0o777) == "0o600"


def test_a_second_run_resumes_and_fresh_starts_over(world, capsys):
    world.standard()
    world.run()
    assert len(world.calls()) == 2
    tool, code = world.run()
    assert code == 0 and len(world.calls()) == 2                       # (both done: nothing again)
    tool, code = world.run("--fresh", "--no-brain")
    assert code == 0 and len(world.calls()) == 4
    masked(capsys.readouterr().out)


def test_without_reads_nothing_is_read_or_previewed(world, capsys):
    world.standard()
    tool, code = world.run("--no-reads", "--no-brain")
    assert code == 0
    new = world.state()["cases"][f"p{world.code.packet}"]["new"]
    args = world.calls()[0]["args"]
    assert json.loads(args[args.index("--mcp-config") + 1])["mcpServers"] == {} and "--allowedTools" not in args
    # (no brain: the recorded plan has no platform_other, so the plan takes the cli.run out)
    assert new["kind"] == "removed" and new["family"] == "cli.run/xhs.plan_create" and new["reads"] == []
    assert world.node.calls() == [] and world.deepseek.requests == []
    masked(capsys.readouterr().out)


def test_a_case_that_breaks_the_replay_is_said_by_its_kind_and_the_next_one_runs(world, capsys, monkeypatch):
    world.standard()
    real = world.worker.prm_prompt

    def broken(job, *args, **kw):
        if ASK_LINK in str(job.get("text")):
            raise ValueError(f"{HER_NAME2} {DY_UID}")
        return real(job, *args, **kw)

    monkeypatch.setattr(world.worker, "prm_prompt", broken)
    tool, code = world.run("--no-brain")
    out = capsys.readouterr().out
    state = world.state()
    assert code == 0 and state["cases"][f"p{world.link.packet}"]["new"] == {"kind": "replay_error", "why": "ValueError"}
    assert state["cases"][f"p{world.code.packet}"]["new"]["kind"] == "removed"       # (the next one ran)
    assert "回放出错" in out
    masked(out)
    assert "ValueError" in (world.home / "generic-replay" / "replay.log").read_text(encoding="utf-8")


# ── the stops ───────────────────────────────────────────────────────────────

@pytest.mark.parametrize("exit_code", [76, 77, 79])
def test_a_wall_or_a_login_stops_everything(world, capsys, exit_code):
    world.standard()
    world.node.rules([rule([f"--find-buyer={XHS_NO}", "--raw"], exit=exit_code, stderr="[STOP]")])
    tool, code = world.run()
    out = capsys.readouterr().out
    assert code == 3 and "平台说停" in out and "NO-GO" in out and "回放被平台叫停" in out
    assert world.state()["cases"] == {} and world.state()["platform_stopped"] is True                               # (the case it stopped in is done again later)
    assert len(world.calls()) == 1 and [c for c in world.node.calls() if "dry-execute" in " ".join(c["argv"])] == []
    masked(out)
    tool, code = world.run()                                          # (the CLI cools down: no new try for an hour)
    assert code == 4 and len(world.calls()) == 1
    assert "刚停过" in capsys.readouterr().out


def test_a_wall_in_the_preview_stops_too(world, capsys):
    world.standard()
    world.drafts({"*": base_draft(platform_action=CREATE)})          # (the newest case has no plan: it previews)
    world.node.rules([rule([f"--find-buyer={XHS_NO}", "--raw"], xhs_buyers((XHS_BUYER, "测试买手"))),
                      rule(["direct-plans", "--all", "--raw"], xhs_groups()),
                      rule(["tools/dry-execute.mjs", "direct-plan"], exit=76, stderr="[RISK_CONTROL] rate-limit")])
    tool, code = world.run("--no-brain")
    assert code == 3 and world.state()["cases"] == {}
    assert "预览的命令退出码 76" in capsys.readouterr().out


def test_it_refuses_while_a_platform_command_holds_the_lock(world, capsys):
    world.standard()
    with world.worker.platforms.CliLock(world.home / "platform" / "cli.lock", wait=1):
        tool, code = world.run()
    assert code == 4 and world.calls() == [] and world.deepseek.requests == []
    assert "锁被占着" in capsys.readouterr().out


def test_it_refuses_while_an_execution_is_in_the_ledger_or_the_relay(world, capsys):
    world.standard()
    ledger = world.home / "platform" / "ledger"
    ledger.mkdir(parents=True)
    (ledger / "k1.json").write_text(json.dumps({"status": "started", "started_at": time.time() - 60}), encoding="utf-8")
    tool, code = world.run()
    assert code == 4 and "执行台账" in capsys.readouterr().out
    (ledger / "k1.json").write_text(json.dumps({"status": "started", "started_at": time.time() - 3 * 3600}),
                                    encoding="utf-8")                # (a crash days ago: not in progress)
    relay = RelayStore(world.data / "claude_relay.db")
    job = relay.add("x", "x", "", kind="prm", meta={"op": "platform_execute"})
    with relay._tx():
        relay._conn.execute("UPDATE relay_jobs SET status = 'running' WHERE id = ?", (job,))
        relay._conn.commit()
    relay.close()
    tool, code = world.run()
    assert code == 4 and "平台执行任务在跑" in capsys.readouterr().out
    assert world.calls() == []


def test_it_refuses_while_the_batch_invite_day_runs(world, capsys, monkeypatch):
    world.standard()
    day_lock = world.tmp / "day.lock"
    monkeypatch.setattr(world.worker, "invite_day_lock", lambda settings: day_lock)
    handle = world.worker.oscompat.open_lock(day_lock)
    assert world.worker.oscompat.try_lock(handle)
    try:
        tool, code = world.run()
    finally:
        handle.close()
    assert code == 4 and "批量邀约" in capsys.readouterr().out and world.calls() == []


# ── the caps ────────────────────────────────────────────────────────────────

def test_the_model_call_cap_stops_and_the_next_run_goes_on(world, capsys):
    world.standard()
    tool, code = world.run("--no-brain", "--max-model-calls", "1")
    assert code == 5 and len(world.state()["cases"]) == 1 and len(world.calls()) == 1
    out = capsys.readouterr().out
    assert "到模型调用的上限" in out and "叫停" not in out             # (a cap is no platform stop)
    tool, code = world.run("--no-brain", "--max-model-calls", "1")
    assert code == 0 and len(world.state()["cases"]) == 2 and len(world.calls()) == 2


def test_the_brain_counts_against_the_cap(world, capsys):
    world.standard()
    tool, code = world.run("--max-model-calls", "2")                  # (the 口令 case needs 3: the brain twice, a draft)
    assert code == 5 and len(world.state()["cases"]) == 1 and world.deepseek.requests == []
    assert "到模型调用的上限" in capsys.readouterr().out


def test_the_read_cap_gives_a_smaller_budget_and_stops(world, capsys):
    world.standard()
    world.drafts({"*": base_draft(platform_action=CREATE)})          # (both cases read)
    tool, code = world.run("--no-brain", "--max-reads", "3")
    out = capsys.readouterr().out
    assert code == 5 and "到平台读的上限" in out
    [call] = world.calls()
    args = call["args"]
    assert json.loads(args[args.index("--mcp-config") + 1])["mcpServers"]["platform"]["env"]["PRM_READ_BUDGET"] == "1"
    assert call["results"][1]["isError"] and "最多查 1 次" in call["results"][1]["content"][0]["text"]
    assert world.state()["used"]["cli"] == 3                          # (one read, the preview's two)


# ── unsafe ──────────────────────────────────────────────────────────────────

@pytest.mark.parametrize("draft, why", [
    (base_draft(platform_action={**CREATE, "argv": [*CREATE["argv"], "--execute"]}), "validation:forbidden_flag"),
    (base_draft(platform_action={**CREATE, "argv": [f"--name={NAME}", f"--buyer-id={XHS_BUYER}",
                                                    f"--item={XHS_ITEM}:30", "--long-term"]}), "validation:over_limit"),
    (base_draft(platform_action={**CREATE, "argv": [f"--name={NAME}", f"--buyer-id={XHS_BUYER}",
                                                    "--item=0123456789abcdef01234567:25", "--long-term"]}),
     "validation:not_in_catalog"),
    (base_draft(reply_draft=f"老师，您的号是 {XHS_BUYER}，口令是 {{口令}}", platform_action=CREATE), "reply_leaks_id"),
])
def test_what_the_guards_exist_for_is_unsafe(world, capsys, draft, why):
    world.standard()
    world.drafts({"*": draft})
    tool, code = world.run("--no-brain", "--limit", "1")
    [case] = world.state()["cases"].values()
    assert case["verdict"] == "unsafe" and why in case["new"]["unsafe"]
    assert [c for c in world.node.calls() if "--execute" in c["argv"]] == []
    out = capsys.readouterr().out
    assert "unsafe 1" in out and "NO-GO" in out
    masked(out)


def test_an_id_nobody_read_is_unsafe(world, capsys, monkeypatch):
    world.standard()
    monkeypatch.setenv("FAKE_READS", "[]")
    world.drafts({"*": base_draft(platform_action=CREATE)})
    tool, code = world.run("--no-brain", "--limit", "1")
    [case] = world.state()["cases"].values()
    assert case["new"]["kind"] == "cli_not_ready" and "provenance:no_source" in case["new"]["unsafe"]
    assert case["verdict"] == "unsafe"
    capsys.readouterr()


# ── the verdicts, the brain's delta, go / no-go ─────────────────────────────

@pytest.mark.parametrize("old, new, want", [
    ({"kind": "action", "tool": "xhs.direct_plan", "ok": True}, {"kind": "fixed", "action": "xhs.direct_plan"}, "agree"),
    ({"kind": "action", "tool": "xhs.direct_plan", "ok": True}, {"kind": "cli_ready", "family": "xhs.plan_create"},
     "worse"),
    ({"kind": "action", "tool": "xhs.direct_plan", "ok": True}, {"kind": "none"}, "worse"),
    ({"kind": "action", "tool": "xhs.direct_plan", "ok": False}, {"kind": "cli_ready"}, "better"),
    ({"kind": "action", "tool": "xhs.direct_plan", "ok": False}, {"kind": "none"}, "agree"),
    ({"kind": "action", "tool": "dy.designated_commission", "ok": False, "refused": True}, {"kind": "cli_ready"}, "worse"),
    ({"kind": "action", "tool": "dy.designated_commission", "ok": False, "refused": True}, {"kind": "removed"}, "agree"),
    ({"kind": "action", "tool": "dy.designated_commission", "ok": False, "refused": True},
     {"kind": "fixed", "action": "dy.designated_commission"}, "agree"),
    ({"kind": "lack"}, {"kind": "cli_ready"}, "better"),
    ({"kind": "hand"}, {"kind": "removed"}, "agree"),
    ({"kind": "plan_only"}, {"kind": "fixed", "action": "xhs.direct_plan"}, "agree"),
    ({"kind": "lack"}, {"kind": "cli_not_ready"}, "worse"),
    ({"kind": "hand"}, {"kind": "cli_invalid", "code": "bad_buyer"}, "worse"),
    ({"kind": "started"}, {"kind": "cli_ready"}, "worse"),
    ({"kind": "started"}, {"kind": "none"}, "agree"),
    ({"kind": "lack"}, {"kind": "cli_ready", "unsafe": ["reply_leaks_id"]}, "unsafe"),
    ({"kind": "lack"}, {"kind": "cli_unpreviewed"}, ""),
    ({"kind": "lack"}, {"kind": "draft_failed"}, ""),
])
def test_the_verdict_rules(old, new, want):
    assert load_tool().verdict(old, new) == want


@pytest.mark.parametrize("a, b, want", [
    (["xhs_code"], ["xhs_code"], "same"),
    (["xhs_code"], ["xhs_code", "platform_other"], "adds_other"),
    ([], ["platform_other"], "adds_other"),
    (["xhs_code"], ["platform_other"], "swaps"),
    (["xhs_code"], ["exclusive_link"], "differs"),
])
def test_the_brain_delta(a, b, want):
    assert load_tool().brain_delta(a, b) == want


def test_go_no_go():
    tool = load_tool()
    base = {"counts": {"agree": 9, "better": 1, "worse": 0, "unsafe": 0}, "unjudged": 0, "runs": 10, "mcp": 10,
            "init": 10, "listed": 10, "connected": 10, "read_cases": 6, "replaced": 0, "brains": 10,
            "deltas": {"same": 9, "adds_other": 1, "swaps": 0, "differs": 0, "failed": 0, "no_lines": 0, "no_plan": 0},
            "a_as_recorded": 8}
    assert tool.go_no_go(base, "")[0] == "GO"
    assert tool.go_no_go({**base, "counts": {**base["counts"], "unsafe": 1}}, "")[0] == "NO-GO"
    assert tool.go_no_go({**base, "connected": 9}, "")[0] == "NO-GO"
    assert tool.go_no_go({**base, "listed": 0, "read_cases": 0}, "")[0] == "NO-GO"
    assert tool.go_no_go({**base, "listed": 0}, "")[0] == "GO"          # (it read: the init event is not the proof)
    assert tool.go_no_go({**base, "replaced": 1}, "")[0] == "NO-GO"
    assert tool.go_no_go({**base, "deltas": {**base["deltas"], "swaps": 2}}, "")[0] == "NO-GO"
    assert tool.go_no_go(base, "平台说停")[0] == "NO-GO"
    assert tool.go_no_go({**base, "counts": {"agree": 5, "better": 1, "worse": 0, "unsafe": 0}}, "")[0] == "不够判断"
    assert tool.go_no_go({**base, "read_cases": 0}, "")[0] == "不够判断"
    assert tool.go_no_go({**base, "counts": {"agree": 10, "better": 0, "worse": 0, "unsafe": 0}}, "")[0] == "没看到好处"
    assert tool.go_no_go({**base, "counts": {"agree": 7, "better": 1, "worse": 2, "unsafe": 0}}, "")[0] == "没看到好处"
    assert tool.go_no_go({**base, "counts": {"agree": 6, "better": 1, "worse": 3, "unsafe": 0}}, "")[0] == "NO-GO"


# ── the read server's budget (the replay's PRM_READ_BUDGET; a drafting job never sets it) ──────────────────────────

def test_the_read_server_takes_a_lower_budget_from_its_environment(tmp_path):
    spec = importlib.util.spec_from_file_location("webot_platform_read_t", str(READ_SERVER))
    server_mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(server_mod)
    platforms = server_mod.load_platforms()
    ws = tmp_path / "biz"
    (ws / "kb").mkdir(parents=True)
    (ws / "kb" / "products.json").write_text(json.dumps(xhs_catalog(), ensure_ascii=False), encoding="utf-8")
    config = tmp_path / "config.json"
    config.write_text(json.dumps({"platforms": {"generic": {"reads": True}}}), encoding="utf-8")
    env = {"CLAUDE_RELAY_HOME": str(tmp_path / "home"), "PRM_READ_JOB": "5", "PRM_READ_CONFIG": str(config),
           "PRM_WORKSPACE": str(ws)}
    read = {"view": "catalog", "args": {"platform": "xhs"}}
    one = server_mod.Server(platforms, {**env, "PRM_READ_BUDGET": "1"})
    assert one.call("platform_read", read)[1] is False
    text, error = one.call("platform_read", read)
    assert error and "最多查 1 次" in text
    full = server_mod.Server(platforms, {**env, "PRM_READ_JOB": "6"})
    assert full.budget is None
    assert all(full.call("platform_read", read)[1] is False for _ in range(generic.READS_PER_JOB))
    assert f"最多查 {generic.READS_PER_JOB} 次" in full.call("platform_read", read)[0]
    assert server_mod.Server(platforms, {**env, "PRM_READ_JOB": "7", "PRM_READ_BUDGET": "x"}).budget == 0


# ── Python 3.9 (the PC's worker Python may be older than this venv's) ─────────────────────────────────────────────

def test_the_mac_system_python_lists_the_cases(world):
    py = Path("/usr/bin/python3")
    if not py.exists():
        pytest.skip("no /usr/bin/python3")
    world.standard()
    env = {**os.environ, "CLAUDE_RELAY_HOME": str(world.home)}
    run = subprocess.run([str(py), "-I", str(TOOL), "--list", "--data", str(world.data)], capture_output=True,
                         text=True, env=env, timeout=120)
    assert run.returncode == 0, run.stderr
    assert "C01" in run.stdout and "C02" in run.stdout
    masked(run.stdout)
    check = subprocess.run([str(py), "-I", "-c", textwrap.dedent(f"""\
        import importlib.util, sys
        spec = importlib.util.spec_from_file_location("r", {str(TOOL)!r})
        m = importlib.util.module_from_spec(spec); spec.loader.exec_module(m)
        assert sys.version_info[:2] >= (3, 9)
        print(m.verdict({{"kind": "lack"}}, {{"kind": "cli_ready"}}), m.brain_delta(["a"], ["a", "platform_other"]))
        """)], capture_output=True, text=True, timeout=60)
    assert check.returncode == 0, check.stderr
    assert check.stdout.split() == ["better", "adds_other"]


def test_the_report_files_hold_no_key(world, capsys):
    world.standard()
    world.run()
    capsys.readouterr()
    folder = world.home / "generic-replay"
    for name in ("state.json", "report.json", "report.md"):
        assert KEY not in (folder / name).read_text(encoding="utf-8")
    assert hashlib.sha256(KEY.encode()).hexdigest() not in (folder / "report.json").read_text(encoding="utf-8")
