"""万能工具 Part A (2026-12-03): the drafting model's platform reads — the MCP server tools/claude_relay/platform_read.py
(JSON-RPC over stdio, spawned as Claude Code spawns it), the curated read views of src/prm/generic.py (a fixed command,
checked arguments, a safe projection), the budget, a stop at 76 / 77 / 79, the provenance log (0600), the guard hook
and the draft command's wiring.  Against the fake ``node`` (tests/platform_fakes.py); every name, number and id is
invented."""

import contextlib
import json
import os
import stat
import subprocess
import sys
from pathlib import Path

import pytest

from src.prm import generic, platforms

from platform_fakes import JST_UID, XHS_BUYER, XHS_GROUP, FakeNode, rule, xhs_buyers, xhs_catalog, xhs_group_row, xhs_groups

from test_prm_worker import worker  # noqa: F401

ROOT = Path(__file__).resolve().parents[1]
SERVER = ROOT / "tools/claude_relay/platform_read.py"
SHOP = "4000000000000001"
JOB = 41


@pytest.fixture
def node(tmp_path, monkeypatch):
    return FakeNode(tmp_path / "mac", monkeypatch)


@pytest.fixture
def env(tmp_path, node):
    """The server's environment as the worker gives it: a config.json with the reads on, a workspace with the catalogue."""
    home, ws = tmp_path / "home", tmp_path / "biz"
    (ws / "kb").mkdir(parents=True)
    cat = xhs_catalog()
    cat["platforms"]["xhs"]["items"][0]["title"] = "测试羊毛贝雷帽 客服 13800000000"      # (a number in a title: masked)
    (ws / "kb" / "products.json").write_text(json.dumps(cat, ensure_ascii=False), encoding="utf-8")
    config = tmp_path / "config.json"
    config.write_text(json.dumps(node.settings(jst_expect_uid=JST_UID, dy_expect_shop_id=SHOP,
                                               generic={"reads": True})), encoding="utf-8")
    return {**os.environ, "CLAUDE_RELAY_HOME": str(home), "PRM_READ_JOB": str(JOB), "PRM_READ_CONFIG": str(config),
            "PRM_WORKSPACE": str(ws)}


def serve(env, *calls):
    """One server session: initialize, the notification, tools/list, then each ``(tool, arguments)``."""
    msgs = [{"jsonrpc": "2.0", "id": 1, "method": "initialize", "params": {"protocolVersion": "2025-06-18"}},
            {"jsonrpc": "2.0", "method": "notifications/initialized"},
            {"jsonrpc": "2.0", "id": 2, "method": "tools/list"}]
    msgs += [{"jsonrpc": "2.0", "id": 10 + n, "method": "tools/call", "params": {"name": name, "arguments": args}}
             for n, (name, args) in enumerate(calls)]
    run = subprocess.run([sys.executable, "-I", "-X", "utf8", str(SERVER)], input="\n".join(json.dumps(m) for m in msgs),
                         capture_output=True, text=True, env=env, timeout=120)
    assert run.returncode == 0, run.stderr
    answers = {a["id"]: a for a in map(json.loads, run.stdout.splitlines())}
    return answers, [answers[10 + n]["result"] for n in range(len(calls))]


def read(view, **args):
    return (generic.READ_TOOL, {"view": view, "args": args})


def log(env):
    return generic.log_entries(env["CLAUDE_RELAY_HOME"], JOB)


def test_the_server_says_its_two_tools_and_reads_a_view(env, node):
    node.rules([rule(["--find-buyer=testxhs_0427", "--raw"], xhs_buyers((XHS_BUYER, "测试买手")))])
    answers, (found,) = serve(env, read("xhs.find_buyer", who="testxhs_0427"))
    assert answers[1]["result"]["serverInfo"]["name"] == "platform" and 3 not in answers
    assert [t["name"] for t in answers[2]["result"]["tools"]] == ["platform_read", "platform_help"]
    assert found["isError"] is False
    data = json.loads(found["content"][0]["text"])
    assert data["buyers"] == [{"user_id": XHS_BUYER, "nick": "测试买手", "fans": 12000, "notes": 3}]
    (call,) = node.calls()
    assert call["argv"] == ["bin/xhs.mjs", "direct-plans", "--find-buyer=testxhs_0427", "--raw"]
    (entry,) = log(env)
    assert entry["view"] == "xhs.find_buyer" and XHS_BUYER in entry["ids"] and entry["who"][XHS_BUYER]["nick"] == "测试买手"
    path = generic.log_path(env["CLAUDE_RELAY_HOME"], JOB)
    assert stat.S_IMODE(path.stat().st_mode) == 0o600


@pytest.mark.parametrize("call", [
    read("xhs.delete_plan", group_id=XHS_GROUP), read("xhs.plans", buyer_id=XHS_BUYER, raw=True),
    read("xhs.plans", buyer_id="--execute"), read("jst.find", platform="KS", query="x"), read("jst.find", platform="DY"),
    read("xhs.find_buyer", who="-x"), ("Bash", {"command": "ls"}),
], ids=["unknown-view", "extra-arg", "bad-id", "bad-platform", "missing-arg", "leading-dash", "other-tool"])
def test_what_the_server_refuses_runs_nothing(env, node, call):
    _, (answer,) = serve(env, call)
    assert answer["isError"] is True and not node.calls() and not log(env)


def test_the_identity_flags_are_appended_and_never_execute(env, node):
    node.rules([rule(["find"], {"rows": [{"platformNo": "test_dy_01", "nickName": "测试达人", "uid": "5100000000000002",
                                          "fansNum": 3000, "phone": "13800000000"}]}),
                rule(["channel-goods-list"], {"items": [{"mainProductId": "3000000000000000101", "channelId": "72",
                                                         "saleChannel": "专属达人带货", "link": "https://x"}]}),
                rule(["direct-plans", "--all", "--raw"], xhs_groups(
                    xhs_group_row(XHS_GROUP, "她的计划", 2, [XHS_BUYER], ["64f1a2b3c4d5e6f7a8b9c0d1"]),
                    xhs_group_row("6b0000000000000000000c09", "别人的计划", 2, ["5e9a8b7c6d5e4f3a2b1c0aaa"],
                                  ["64f1a2b3c4d5e6f7a8b9c0d1"])))])
    _, (jst, dy, plans) = serve(env, read("jst.find", platform="DY", query="测试达人"),
                                read("dy.channel_goods", item_id="3000000000000000101", uid="5100000000000002"),
                                read("xhs.plans", buyer_id=XHS_BUYER))
    argv = [c["argv"] for c in node.calls()]
    assert argv[0][-1] == f"--expect-uid={JST_UID}" and argv[1][-1] == f"--expect-shop-id={SHOP}"
    assert argv[2] == ["bin/xhs.mjs", "direct-plans", "--all", "--raw"]          # (小红书 has no identity flag)
    assert not any("--execute" in a for a in argv)
    assert "13800000000" not in jst["content"][0]["text"] and not jst["isError"]
    mine = json.loads(plans["content"][0]["text"])
    assert [p["name"] for p in mine["her_plans"]] == ["她的计划"] and "别人的计划" not in plans["content"][0]["text"]
    assert generic.CODE_TOKEN not in plans["content"][0]["text"] and "Tq7Kx2Mw9Pz4" not in plans["content"][0]["text"]
    assert not dy["isError"]


def test_the_catalogue_is_read_locally_and_masked(env, node):
    _, (cat,) = serve(env, read("catalog", platform="xhs", query="贝雷帽"))
    text = cat["content"][0]["text"]
    assert not cat["isError"] and "13800000000" not in text and generic.PHONE_TOKEN in text and not node.calls()
    assert "Z9990101001X-F" in text and generic.CODE_TOKEN not in text           # (a SKU's 商品编码 is no 口令)


def test_eight_reads_a_job_and_no_more(env, node):
    calls = [read("catalog", platform="xhs")] * (generic.READS_PER_JOB + 1)
    _, answers = serve(env, *calls)
    assert [a["isError"] for a in answers] == [False] * generic.READS_PER_JOB + [True]
    assert "最多查" in answers[-1]["content"][0]["text"]


def test_a_wall_stops_every_read_of_the_job(env, node):
    node.rules([rule(["find"], None, exit=76, stderr="[RISK_CONTROL] verification\n")])
    _, (first, second, third) = serve(env, read("jst.find", platform="DY", query="测试达人"),
                                      read("jst.find", platform="XHS", query="测试达人"), read("catalog", platform="dy"))
    assert first["isError"] and "76" in first["content"][0]["text"]
    assert second["isError"] and third["isError"] and "已经停了" in third["content"][0]["text"]
    assert len(node.calls()) == 1


def test_reads_off_answer_plainly(env, node, tmp_path):
    config = Path(env["PRM_READ_CONFIG"])
    config.write_text(json.dumps(node.settings()), encoding="utf-8")
    _, (answer,) = serve(env, read("catalog", platform="xhs"))
    assert answer["isError"] and "没开平台查询" in answer["content"][0]["text"]


def test_help_only_of_the_commands_the_views_and_families_use(env, node):
    node.rules([rule(["direct-plan", "--help"], "xhs direct-plan — help text\n")])
    _, (good, bad) = serve(env, (generic.HELP_TOOL, {"cli": "xhs", "command": "direct-plan"}),
                           (generic.HELP_TOOL, {"cli": "xhs", "command": "api"}))
    assert not good["isError"] and "help text" in good["content"][0]["text"]
    assert bad["isError"] and [c["argv"] for c in node.calls()] == [["bin/xhs.mjs", "direct-plan", "--help"]]


# ── in the process: the busy lock, the global rate, the projection ────────────────────────────────────────────────

def cfg_of(node, **gen):
    return platforms.config(node.settings(generic={"reads": True, **gen}))


def test_a_busy_lock_and_the_ten_minute_rate_say_so(node, tmp_path):
    cfg = cfg_of(node, reads_per_10min=2)
    gen = cfg["generic"]

    @contextlib.contextmanager
    def busy():
        raise TimeoutError("busy")
        yield

    node.rules([rule(["direct-plans", "--all"], xhs_groups())])
    text, error = generic.do_read("xhs.plans", {"buyer_id": XHS_BUYER}, cfg=cfg, gen=gen, home=tmp_path, job_id=5,
                                  lock=busy())
    assert error and "过一会儿再查" in text and not node.calls()
    answers = [generic.do_read("xhs.plans", {"buyer_id": XHS_BUYER}, cfg=cfg, gen=gen, home=tmp_path, job_id=6,
                               lock=contextlib.nullcontext()) for _ in range(3)]
    assert [e for _, e in answers] == [False, False, True] and "10 分钟" in answers[2][0]


def test_the_projection_keeps_nothing_it_must_not():
    raw = {"receiver": {"name": "x"}, "phone": "13800000000", "receiverPhone": "1", "address": "y", "idCard": "z",
           "wechat": "w", "inviteCode": "Tq7Kx2Mw9Pz4", "rows": [{"note": "电话 138 0000 0000", "id": "1"}] * 40}
    out = generic.safe(raw)
    assert set(out) == {"inviteCode", "rows"} and out["inviteCode"] == generic.CODE_TOKEN
    assert len(out["rows"]) == 30 and out["rows"][0]["note"] == f"电话 {generic.PHONE_TOKEN}"
    big = {"items": [{"title": "长" * 200} for _ in range(100)]}
    text = generic.fit(big)
    assert len(text) <= generic.ANSWER_CHARS and json.loads(text)["cut"] is True


def test_old_read_logs_go_after_seven_days(tmp_path):
    generic.log_write(tmp_path, 7, {"view": "catalog", "ids": []})
    path = generic.log_path(tmp_path, 7)
    old = path.stat().st_mtime - 8 * 86400
    os.utime(path, (old, old))
    generic.log_write(tmp_path, 8, {"view": "catalog", "ids": []})
    assert generic.prune_reads(tmp_path) == 1 and not path.exists() and generic.log_path(tmp_path, 8).exists()


# ── the worker: the guard, the draft command ────────────────────────────────────────────────────────────────────

def test_the_guard_lets_only_the_two_tools_through_and_checks_the_view_again(worker):  # noqa: F811
    on = {generic.READ_ENV: "1"}
    ok = {"view": "xhs.plans", "args": {"buyer_id": XHS_BUYER}}
    assert worker.platform_read_guard(generic.TOOL_NAMES[0], ok, on) == ""
    assert worker.platform_read_guard(generic.TOOL_NAMES[0], ok, {}) == "这个任务没开平台查询"
    assert "不放行" in worker.platform_read_guard(generic.TOOL_NAMES[0], {"view": "xhs.api", "args": {}}, on)
    assert worker.platform_read_guard(generic.TOOL_NAMES[1], {"cli": "jst", "command": "find"}, on) == ""
    assert "不放行" in worker.platform_read_guard(generic.TOOL_NAMES[1], {"cli": "dy", "command": "api"}, on)
    assert worker.platform_read_guard("mcp__other__thing", ok, on) is None
    event = {"hook_event_name": "PreToolUse", "tool_name": "mcp__platform__platform_shell", "tool_input": {}}
    assert worker.prm_guard(event, "/nonexistent") != ""
    os.environ.pop(generic.READ_ENV, None)
    event = {"hook_event_name": "PreToolUse", "tool_name": generic.TOOL_NAMES[0], "tool_input": ok}
    assert worker.prm_guard(event, "/nonexistent") == "这个任务没开平台查询"
    assert worker.prm_guard_windows(event, "C:\\biz") == "这个任务没开平台查询"


def test_the_draft_command_is_as_before_without_the_switch_and_wires_the_server_with_it(worker, tmp_path):  # noqa: F811
    settings = {"claude_bin": sys.executable, "platforms": {}}
    before = worker.prm_claude_command(settings)
    assert worker.prm_claude_command(settings, generic=None) == before
    assert json.loads(before[before.index("--mcp-config") + 1]) == {"mcpServers": {}} and "--allowedTools" not in before
    reads = {"CLAUDE_RELAY_HOME": str(tmp_path), "PRM_READ_JOB": "9", "PRM_READ_CONFIG": "c.json", "PRM_WORKSPACE": "w"}
    cmd = worker.prm_claude_command(settings, generic={"reads": reads, "families": ()})
    servers = json.loads(cmd[cmd.index("--mcp-config") + 1])["mcpServers"]
    assert list(servers) == ["platform"] and servers["platform"]["env"] == reads
    assert servers["platform"]["args"][-1] == str(SERVER) and "--strict-mcp-config" in cmd
    assert cmd[cmd.index("--allowedTools") + 1] == ",".join(generic.TOOL_NAMES)
    assert cmd[cmd.index("--tools") + 1] == worker.PRM_TOOLS                  # (no built-in tool more)


# ── each view is a read upstream (the CLIs' own repositories, when this machine has them) ──────────────────────────

UPSTREAM = {"xhs": Path.home() / "Desktop/xiaohongshu-engineering", "dy": Path.home() / "Desktop/douyin-engineering",
            "jst": Path.home() / "Desktop/jushuitan-engineering"}


@pytest.mark.parametrize("view", [v for v, spec in generic.VIEWS.items() if spec["cli"]])
def test_each_curated_view_is_a_read_in_its_cli(view):
    import re
    spec = generic.VIEWS[view]
    root = UPSTREAM[spec["cli"]]
    if not (root / "src" / "commands").is_dir():
        pytest.skip(f"{root} not on this machine")
    commands = root / "src" / "commands"
    if spec["cli"] == "jst":                              # (its summary says 只读)
        text = "\n".join(p.read_text(encoding="utf-8") for p in commands.glob("*.mjs"))
        m = re.search(rf"name: '{spec['command'][0]}',\s*\n\s*summary: '([^']*)'", text)
        assert m and "只读" in m.group(1), view
    elif spec["cli"] == "dy":                             # (its help says read only)
        group, name = spec["command"]
        text = (commands / group / f"{name}.mjs").read_text(encoding="utf-8")
        assert "(read only)" in text.split("export const help", 1)[1][:400], view
    else:                                                 # (小红书: no write registered for the command)
        text = (commands / f"{spec['command'][0]}.mjs").read_text(encoding="utf-8")
        assert "WRITE_IDS" not in text and "runWriteCommand" not in text, view
