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
            "PRM_WORKSPACE": str(ws), "PRM_READ_KNOWN": f"{XHS_BUYER.lower()},5100000000000002"}


def serve(env, *calls):
    """One server session: initialize, the notification, tools/list, then each ``(tool, arguments)``."""
    msgs = [{"jsonrpc": "2.0", "id": 1, "method": "initialize", "params": {"protocolVersion": "2025-06-18"}},
            {"jsonrpc": "2.0", "method": "notifications/initialized"},
            {"jsonrpc": "2.0", "id": 2, "method": "tools/list"}]
    msgs += [{"jsonrpc": "2.0", "id": 10 + n, "method": "tools/call", "params": {"name": name, "arguments": args}}
             for n, (name, args) in enumerate(calls)]
    proc = subprocess.Popen([sys.executable, "-I", "-X", "utf8", str(SERVER)], stdin=subprocess.PIPE,
                            stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True, env=env)
    answers = {}
    try:
        for m in msgs:                                    # (one at a time, as Claude Code asks; stdin stays open)
            proc.stdin.write(json.dumps(m) + "\n")
            proc.stdin.flush()
            if "id" in m:
                answer = json.loads(proc.stdout.readline())
                answers[answer["id"]] = answer
    finally:
        proc.stdin.close()
        proc.wait(timeout=60)
    assert proc.returncode == 0, proc.stderr.read()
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
    def busy(wait):
        raise TimeoutError("busy")
        yield

    node.rules([rule(["direct-plans", "--all"], xhs_groups())])
    text, error = generic.do_read("xhs.plans", {"buyer_id": XHS_BUYER}, cfg=cfg, gen=gen, home=tmp_path, job_id=5,
                                  lock=busy, known=[XHS_BUYER])
    assert error and "过一会儿再查" in text and not node.calls()
    answers = [generic.do_read("xhs.plans", {"buyer_id": XHS_BUYER}, cfg=cfg, gen=gen, home=tmp_path, job_id=6,
                               lock=lambda wait: contextlib.nullcontext(), known=[XHS_BUYER]) for _ in range(3)]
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


# ── review of 216dc7b: the read CLI never outlives its server, the shared cool-down, the deadline, the day run ────

def _alive(path) -> bool:
    return subprocess.run(["pgrep", "-f", str(path)], capture_output=True).returncode == 0


def _start_slow_read(env, node):
    import time
    node.rules([rule(["find"], {"rows": []}, sleep=30)])
    proc = subprocess.Popen([sys.executable, "-I", "-X", "utf8", str(SERVER)], stdin=subprocess.PIPE,
                            stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True, env=env)
    msgs = [{"jsonrpc": "2.0", "id": 1, "method": "initialize", "params": {}},
            {"jsonrpc": "2.0", "id": 2, "method": "tools/call", "params": {"name": "platform_read", "arguments": {
                "view": "jst.find", "args": {"platform": "DY", "query": "测试达人"}}}}]
    for m in msgs:
        proc.stdin.write(json.dumps(m) + "\n")
        proc.stdin.flush()
    proc.stdout.readline()
    deadline = time.time() + 20
    while not node.calls() and time.time() < deadline:
        time.sleep(0.1)
    assert node.calls() and _alive(node.path)
    return proc


@pytest.mark.skipif(sys.platform == "win32", reason="POSIX signals")
@pytest.mark.parametrize("how", ["SIGTERM", "SIGHUP", "stdin"])
def test_a_stopped_server_stops_its_cli_first(env, node, how):
    import signal
    import time
    proc = _start_slow_read(env, node)
    if how == "stdin":
        proc.stdin.close()
    else:
        proc.send_signal(getattr(signal, how))
    proc.wait(timeout=20)
    deadline = time.time() + 10
    while _alive(node.path) and time.time() < deadline:
        time.sleep(0.1)
    assert not _alive(node.path)
    lock = platforms.CliLock(Path(env["CLAUDE_RELAY_HOME"]) / "platform" / "cli.lock", wait=1)
    with lock:                                            # (free again: nothing runs)
        pass


@pytest.mark.skipif(sys.platform == "win32", reason="POSIX descriptors")
def test_the_lock_stays_held_while_an_orphaned_cli_runs(env, node):
    import signal
    import time
    proc = _start_slow_read(env, node)
    try:
        proc.send_signal(signal.SIGKILL)                  # (nothing of the server runs any more)
        proc.wait(timeout=10)
        time.sleep(0.3)
        assert _alive(node.path)
        with pytest.raises(TimeoutError):                 # (the CLI holds the lock's descriptor itself)
            with platforms.CliLock(Path(env["CLAUDE_RELAY_HOME"]) / "platform" / "cli.lock", wait=0.5):
                pass
    finally:
        subprocess.run(["pkill", "-f", str(node.path)])


def test_a_wall_cools_the_cli_down_for_every_job(node, tmp_path):
    cfg = cfg_of(node)
    node.rules([rule(["find"], None, exit=77, stderr="[NOT_LOGGED_IN]\n")])
    args = {"platform": "DY", "query": "测试达人"}
    text, error = generic.do_read("jst.find", args, cfg=cfg, gen=cfg["generic"], home=tmp_path, job_id=1,
                                  lock=lambda wait: contextlib.nullcontext())
    assert error and "77" in text
    text, error = generic.do_read("jst.find", args, cfg=cfg, gen=cfg["generic"], home=tmp_path, job_id=2,
                                  lock=lambda wait: contextlib.nullcontext())
    assert error and "一小时" in text and len(node.calls()) == 1                 # (another job: not asked again)
    text, error = generic.do_read("catalog", {"platform": "xhs"}, cfg=cfg, gen=cfg["generic"], home=tmp_path, job_id=2,
                                  lock=lambda wait: contextlib.nullcontext(), catalog=xhs_catalog())
    assert not error                                       # (the local catalogue is no CLI)
    assert generic.READS_PER_10MIN == 12 and generic.COOLDOWN_SEC == 3600


def test_no_reads_past_the_deadline_while_the_day_runs_or_past_the_budget_inside_the_lock(node, tmp_path):
    import time
    cfg = cfg_of(node)
    node.rules([rule(["find"], {"rows": []})])
    args = {"platform": "DY", "query": "测试达人"}
    free = lambda wait: contextlib.nullcontext()          # noqa: E731
    text, error = generic.do_read("jst.find", args, cfg=cfg, gen=cfg["generic"], home=tmp_path, job_id=3, lock=free,
                                  deadline=time.time() - 1)
    assert error and text == generic.LATE and not node.calls()
    day = tmp_path / "day" / "day.lock"
    day.parent.mkdir()
    holder = platforms.oscompat.open_lock(day)
    assert platforms.oscompat.try_lock(holder)
    try:
        text, error = generic.do_read("jst.find", args, cfg=cfg, gen=cfg["generic"], home=tmp_path, job_id=3,
                                      lock=free, day_lock=day)
        assert error and text == generic.DAY_BUSY and not node.calls()
    finally:
        holder.close()

    @contextlib.contextmanager
    def crowded(wait):                                    # (another call of the job read 8 times meanwhile)
        for _ in range(generic.READS_PER_JOB):
            generic.log_write(tmp_path, 4, {"view": "catalog", "ids": []})
        yield None
    text, error = generic.do_read("jst.find", args, cfg=cfg, gen=cfg["generic"], home=tmp_path, job_id=4, lock=crowded)
    assert error and "最多查" in text and not node.calls()


def test_a_creator_argument_must_be_one_of_hers_and_a_return_shows_only_hers(node, tmp_path):
    cfg = cfg_of(node)
    free = lambda wait: contextlib.nullcontext()          # noqa: E731
    text, error = generic.do_read("xhs.plans", {"buyer_id": XHS_BUYER}, cfg=cfg, gen=cfg["generic"], home=tmp_path,
                                  job_id=5, lock=free)
    assert error and "不是机器人给过的她的号" in text and not node.calls()
    generic.log_write(tmp_path, 5, {"view": "xhs.find_buyer", "ids": [XHS_BUYER],
                                    "who": {XHS_BUYER: {"nick": "测试买手", "kind": "buyer"}}})
    node.rules([rule(["direct-plans", "--all"], xhs_groups()),
                rule(["returns"], {"rows": [
                    {"orderNo": "TY001", "status": "INIT", "platformNo": "test_ret_01", "logisticsLid": "SF0000000000123",
                     "daren": {"nickName": "测试退样达人", "phone": "13800000000", "id": "D7001"}},
                    {"orderNo": "TY002", "status": "INIT", "platformNo": "someone_else_01",
                     "logisticsLid": "SF0000000000123", "daren": "别人"}]})])
    text, error = generic.do_read("xhs.plans", {"buyer_id": XHS_BUYER}, cfg=cfg, gen=cfg["generic"], home=tmp_path,
                                  job_id=5, lock=free)
    assert not error                                       # (found by this job's own find)
    text, error = generic.do_read("jst.returns", {"waybills": ["SF0000000000123"]}, cfg=cfg, gen=cfg["generic"],
                                  home=tmp_path, job_id=6, lock=free, known=["test_ret_01"])
    rows = json.loads(text)["returns"]
    assert [r["orderNo"] for r in rows] == ["TY001"] and rows[0]["daren"] == "测试退样达人"
    assert "13800000000" not in text and "D7001" not in text and "别人" not in text


def test_no_key_or_token_reaches_a_cli(env, node, tmp_path):
    spy = tmp_path / "spy-node"
    seen = tmp_path / "env-seen.json"
    spy.write_text(f"#!{sys.executable}\nimport json, os\njson.dump(sorted(os.environ), open({str(seen)!r}, 'w'))\n"
                   "print('help')\n", encoding="utf-8")
    spy.chmod(0o755)
    config = Path(env["PRM_READ_CONFIG"])
    settings = json.loads(config.read_text(encoding="utf-8"))
    settings["platforms"]["node_bin"] = str(spy)
    settings["platforms"]["env"] = {"XHS_SITE_TOKEN": "configured"}        # (config.json's own: kept)
    config.write_text(json.dumps(settings), encoding="utf-8")
    env = {**env, "ANTHROPIC_AUTH_TOKEN": "sk-test", "ANTHROPIC_API_KEY": "k", "DEEPSEEK_KEY": "k", "SOME_TOKEN": "t",
           "CLAUDE_CODE_OAUTH_TOKEN": "t", "PATH": os.environ.get("PATH", "")}
    _, (answer,) = serve(env, (generic.HELP_TOOL, {"cli": "jst", "command": "find"}))
    assert not answer["isError"]
    keys = json.loads(seen.read_text())
    assert not [k for k in keys if k.startswith(("ANTHROPIC_", "CLAUDE_CODE_", "DEEPSEEK"))] and "SOME_TOKEN" not in keys
    assert "XHS_SITE_TOKEN" in keys and "PATH" in keys
    cfg = platforms.config({"platforms": {"env": {"A_KEY": "1"}}})
    clean = generic.read_env({**cfg, "node": None})
    assert "A_KEY" in clean and not any(generic.SECRET_ENV.search(k) for k in clean if k != "A_KEY")


def test_the_worker_hands_the_server_its_basics_deadline_known_ids_and_the_day_lock(worker, tmp_path, monkeypatch):  # noqa: F811
    import time
    monkeypatch.setenv("TEMP", str(tmp_path))
    monkeypatch.setenv("ANTHROPIC_AUTH_TOKEN", "sk-test")
    invite = tmp_path / "invite.json"
    invite.write_text(json.dumps({"home": str(tmp_path / "inv")}), encoding="utf-8")
    s = {"platforms": {"node_bin": sys.executable, "xhs": str(tmp_path), "generic": {"reads": True}},
         "invite_day_config": str(invite), "prm_timeout_min": 10}
    (tmp_path / "bin").mkdir()
    (tmp_path / "bin" / "xhs.mjs").write_text("//", encoding="utf-8")
    job = {"id": 9, "meta": {"creator": {"douyin_ids": ["Test_Dy_01"], "uid": "5100000000000002"}}}
    ctx = worker.generic_context(s, None, job, tmp_path)
    reads = ctx["reads"]
    assert reads["PATH"] and reads["TEMP"] == str(tmp_path) and "ANTHROPIC_AUTH_TOKEN" not in reads
    assert set(reads["PRM_READ_KNOWN"].split(",")) == {"test_dy_01", "5100000000000002"}
    assert reads["PRM_READ_DAY_LOCK"] == str(tmp_path / "inv" / "day" / "day.lock")
    assert time.time() + 9 * 60 - 120 < int(reads["PRM_READ_DEADLINE"]) <= time.time() + 10 * 60
