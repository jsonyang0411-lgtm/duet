"""万能工具 end to end on the worker's side (tools/claude_relay/worker.py) against the real relay and PRM service: a fake
``claude`` that does what Claude Code does with ``--mcp-config`` (starts the read server, calls ``platform_read``) and
then answers a ``cli.run``; the preview, the hold of a draft that read, 「执行」, the 口令 in the reply; an older bot gets
no such action; with the switches off the command and the prompt are as before.  A fake ``node`` answers like the CLIs.
Every name, number and id is invented."""

import json
import sys
import textwrap
import time
from types import SimpleNamespace

import pytest

from test_prm_worker import CREATOR, TOKEN, creator_says, run_one, settings, worker, workspace  # noqa: F401

from platform_fakes import (
    DRY_STDERR, XHS_BUYER, XHS_GROUP, XHS_INVITE, XHS_ITEM, XHS_ITEM2, FakeNode, rule, xhs_buyers, xhs_catalog,
    xhs_group_view, xhs_groups, xhs_plan_made,
)
from src.prm import generic, platforms
from src.prm.service import PrmService
from src.prm.store import PrmStore
from src.relay.service import ClaudeRelay
from src.relay.store import RelayStore

NAME = "测试买手 2款 定向25%"
XHS_NO = "testxhs_0427"
CREATE = {"action": "cli.run", "family": "xhs.plan_create",
          "argv": [f"--name={NAME}", f"--buyer-id={XHS_BUYER}", f"--item={XHS_ITEM}:25,{XHS_ITEM2}:25", "--long-term"],
          "then": [{"read": "xhs.plan_code"}], "about": "她自己买的两款要口令：新建定向计划"}
REPLY = "老师，口令是 {口令}～"

# A claude that reads the way Claude Code lets the model read: it starts the MCP server of --mcp-config with its
# command, args and env, says initialize, calls the read tool once, logs what it got, then answers the draft.
FAKE_CLAUDE = textwrap.dedent("""\
    import json, os, subprocess, sys
    args = sys.argv[1:]
    prompt = json.loads(sys.stdin.readline())["message"]["content"]
    servers = json.loads(args[args.index("--mcp-config") + 1])["mcpServers"]
    read = None
    if servers:
        s = servers["platform"]
        msgs = [{"jsonrpc": "2.0", "id": 1, "method": "initialize", "params": {}},
                {"jsonrpc": "2.0", "id": 2, "method": "tools/call", "params": {"name": "platform_read", "arguments":
                    {"view": "xhs.find_buyer", "args": {"who": os.environ["FAKE_WHO"]}}}}]
        p = subprocess.Popen([s["command"], *s["args"]], stdin=subprocess.PIPE, stdout=subprocess.PIPE, text=True,
                             env={**os.environ, **s["env"]})
        for m in msgs:
            p.stdin.write(json.dumps(m) + "\\n")
            p.stdin.flush()
            read = json.loads(p.stdout.readline())["result"]
        p.stdin.close()
        p.wait()
    with open(os.environ["FAKE_CLAUDE_LOG"], "a", encoding="utf-8") as f:
        f.write(json.dumps({"args": args, "prompt": prompt, "read": read}, ensure_ascii=False) + "\\n")
    draft = json.load(open(os.environ["FAKE_CLAUDE_DRAFT"], encoding="utf-8"))
    print(json.dumps({"type": "result", "result": json.dumps(draft, ensure_ascii=False), "structured_output": draft,
                      "is_error": False, "total_cost_usd": 0.02, "permission_denials": []}, ensure_ascii=False))
""")


@pytest.fixture
def fake_claude(tmp_path, monkeypatch):
    script = tmp_path / "claude"
    script.write_text(f"#!{sys.executable}\n" + FAKE_CLAUDE, encoding="utf-8")
    script.chmod(0o755)
    log, answer = tmp_path / "calls.jsonl", tmp_path / "draft.json"
    monkeypatch.setenv("FAKE_CLAUDE_LOG", str(log))
    monkeypatch.setenv("FAKE_CLAUDE_DRAFT", str(answer))
    monkeypatch.setenv("FAKE_WHO", XHS_NO)

    def answers(**draft):
        base = {"intent": "要口令", "slots": {}, "stage_proposal": "", "message_kind": "money", "reply_draft": REPLY,
                "attachments_to_send": [], "needs_attention": False, "reason": "kb/合作政策.md 2.2"}
        answer.write_text(json.dumps({**base, **draft}, ensure_ascii=False), encoding="utf-8")

    answers(platform_action=CREATE)
    return SimpleNamespace(path=str(script), answers=answers, calls=lambda: [
        json.loads(line) for line in log.read_text(encoding="utf-8").splitlines()] if log.exists() else [])


def make_bot(tmp_path, generic_on: bool):
    cfg = SimpleNamespace(
        claude_relay="on", claude_relay_token=TOKEN, claude_relay_host="127.0.0.1", claude_relay_port=0,
        claude_relay_prefix="cc", claude_relay_wxids=[], claude_relay_db=":memory:",
        claude_relay_max_chars=1500, admin_wxid="wxid_admin", prm_copilot="on", prm_db=":memory:",
        prm_platform_generic="on" if generic_on else "off")
    relay = ClaudeRelay(cfg, store=RelayStore(":memory:"), files_dir=tmp_path / "relay", send=lambda c, t: True)
    prm = PrmService(cfg, relay, store=PrmStore(":memory:"), send=lambda c, t: True, send_file=lambda c, p: True)
    prm.register(CREATOR, "小美")
    relay.start()
    host, port = relay.address
    return SimpleNamespace(relay=relay, prm=prm, url=f"http://{host}:{port}", texts=[])


@pytest.fixture
def bot(tmp_path):
    b = make_bot(tmp_path, True)
    yield b
    b.relay.stop()


@pytest.fixture
def mac(bot, fake_claude, tmp_path, workspace, monkeypatch):     # noqa: F811
    node = FakeNode(tmp_path / "mac", monkeypatch)
    (workspace / "kb" / "products.json").write_text(json.dumps(xhs_catalog(), ensure_ascii=False), encoding="utf-8")
    s = settings(bot, fake_claude, tmp_path, prm_workspace=str(workspace),
                 **node.settings(generic={"reads": True, "families": list(generic.FAMILIES)}))
    config = tmp_path / "config.json"
    config.write_text(json.dumps({"platforms": s["platforms"]}), encoding="utf-8")
    s["config_path"] = str(config)
    node.rules([rule([f"--find-buyer={XHS_NO}", "--raw"], xhs_buyers((XHS_BUYER, "测试买手"))),
                rule(["direct-plans", "--all", "--raw"], xhs_groups()),
                rule(["tools/dry-execute.mjs", "direct-plan"], xhs_plan_made(NAME, [XHS_ITEM, XHS_ITEM2], "INDETERMINATE"),
                     stderr=DRY_STDERR),
                rule([f"--group-id={XHS_GROUP}", "--raw"], xhs_group_view(XHS_GROUP, NAME, 2, [XHS_ITEM, XHS_ITEM2], raw=True)),
                rule(["direct-plan", "--action=create"], xhs_plan_made(NAME, [XHS_ITEM, XHS_ITEM2]), execute=True)])
    return SimpleNamespace(settings=s, node=node, claude=fake_claude, home=tmp_path / "home")


def test_a_read_then_a_cli_run_then_execute_sends_the_code(worker, bot, mac):  # noqa: F811
    creator_says(bot, "我自己买了两款，能给个口令吗")
    run_one(worker, bot, mac.settings)
    [call] = mac.claude.calls()
    args = call["args"]
    assert args[args.index("--allowedTools") + 1] == ",".join(generic.TOOL_NAMES)
    schema = json.loads(args[args.index("--json-schema") + 1])["properties"]["platform_action"]["properties"]
    assert "cli.run" in schema["action"]["enum"] and schema["family"]["enum"] == list(generic.FAMILIES)
    system = args[args.index("--append-system-prompt") + 1]
    assert "【查平台 platform_read】" in system and "【万能工具 cli.run】" in system
    assert call["read"]["isError"] is False and XHS_BUYER in call["read"]["content"][0]["text"]
    [packet] = bot.prm.store.packets()
    preview = packet["platform"]["preview"]
    assert packet["tool"] == "cli.run" and preview["verdict"] == "ready", preview
    assert preview["run"]["sources"][0]["from"] == "read" and packet["meta"]["hold"].startswith("起草时查了平台")
    assert not [c for c in mac.node.calls() if "--execute" in c["argv"]]
    out = bot.prm.decide(packet["id"], "execute")
    assert out["ok"], out
    run_one(worker, bot, mac.settings)
    writes = [c["argv"] for c in mac.node.calls() if "--execute" in c["argv"]]
    assert writes == [["bin/xhs.mjs", "direct-plan", "--action=create", *CREATE["argv"], "--execute"]]
    done = bot.prm.store.packet(packet["id"])
    assert done["status"] == "approved", done["error"]
    assert done["final_text"] == f"老师，口令是 {XHS_INVITE}～"
    for kept in (mac.home / "platform" / "ledger").glob("*.json"):
        assert XHS_INVITE not in kept.read_text(encoding="utf-8")


def test_an_older_bot_gets_no_cli_run(worker, bot, mac, monkeypatch):  # noqa: F811
    features = [f for f in bot.prm._relay.features if not f.startswith("cli.run/")]
    monkeypatch.setattr(worker.RelayClient, "bot_features", lambda self, **kw: features)
    creator_says(bot, "我自己买了两款，能给个口令吗")
    run_one(worker, bot, mac.settings)
    [packet] = bot.prm.store.packets()
    assert packet["tool"] == "message.send" and packet["text"] == "" and "cli.run" in packet["reason"]
    assert not [c for c in mac.node.calls() if "dry-execute" in " ".join(c["argv"])]


def test_a_bot_without_the_switch_is_offered_nothing_new(worker, tmp_path, fake_claude, workspace, monkeypatch):  # noqa: F811
    off = make_bot(tmp_path, False)
    try:
        assert not any(str(f).startswith("cli.run") for f in off.relay.features)
        node = FakeNode(tmp_path / "mac2", monkeypatch)
        (workspace / "kb" / "products.json").write_text(json.dumps(xhs_catalog(), ensure_ascii=False), encoding="utf-8")
        s = settings(off, fake_claude, tmp_path, prm_workspace=str(workspace),
                     **node.settings(generic={"families": list(generic.FAMILIES)}))
        fake_claude.answers(platform_action=None, reply_draft="好的老师～")
        creator_says(off, "你好")
        run_one(worker, off, s)
        [call] = fake_claude.calls()
        args = call["args"]
        assert json.loads(args[args.index("--json-schema") + 1]) == worker.prm_schema()     # (as before)
        assert "【万能工具 cli.run】" not in args[args.index("--append-system-prompt") + 1]
        assert "--allowedTools" not in args and call["read"] is None
    finally:
        off.relay.stop()


def test_the_bot_refuses_a_cli_run_with_its_switch_off(tmp_path):
    off = make_bot(tmp_path, False)
    try:
        from src.prm.result import parse_draft
        block = {"version": 1, "action": CREATE, "verdict": "ready", "problems": [], "facts": [], "steps": [],
                 "run": {"steps": ["write", "readback"], "commands": [{"cli": "xhs", "argv": CREATE["argv"]}],
                         "would_write": "a" * 64, "recipes": ["xhs.plan_code"], "sources": []}}
        draft = {"intent": "x", "slots": {}, "stage_proposal": "", "message_kind": "money", "reply_draft": REPLY,
                 "attachments_to_send": [], "needs_attention": False, "reason": "", "platform": block}
        parsed = parse_draft(json.dumps(draft))
        assert parsed.platform is None and "不认识的平台动作" in parsed.platform_refused
        assert parse_draft(json.dumps(draft), generic=generic.FAMILIES).platform["action"]["family"] == "xhs.plan_create"
    finally:
        off.relay.stop()


# ── off = unchanged: the worker and platforms before 万能工具 (b155ecf = 93c4bc0 + 点名的款的口令), from git ─────────────────────────────────────────────────────

BASE = "b155ecf"                  # (93c4bc0 until the merge with xhs-named, 2026-12-03)


def old_tree(tmp_path):
    """src/prm and tools/claude_relay as they were at BASE (``git archive``), or a skip."""
    import io
    import subprocess
    import tarfile
    from pathlib import Path
    root = Path(__file__).resolve().parents[1]
    run = subprocess.run(["git", "archive", BASE, "src/prm", "tools/claude_relay"], cwd=root, capture_output=True)
    if run.returncode != 0:
        pytest.skip(f"git archive {BASE} not readable")
    out = tmp_path / "old"
    with tarfile.open(fileobj=io.BytesIO(run.stdout)) as tar:
        tar.extractall(out, **({"filter": "data"} if hasattr(tarfile, "data_filter") else {}))
    return out


def load(path, name):
    import importlib.util
    spec = importlib.util.spec_from_file_location(name, str(path))
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


LINK_RULE = (
    "  选款链接是一个让她自己挑款的网页：只在她说要「选款链接」、要自己挑款、要一个能选款的地方时提。\n"
    "  她发来一款的图（商品页截图、我们货盘上的一格、我们发的图）说「这个品不错」「发一下店铺链接」「这款的链接」「购买链接」：\n"
    "  要的是这一款的普通商品链接，不是选款链接，也不是专属链接：不提 send_assets，回复里直接写这一款的商品链接\n"
    "  （知识库商品清单里这一款的链接，她是抖音的就给抖店的，小红书的就给小红书的）；认不出是哪一款，在 ask_admin 里问是哪一款。\n"
    "  （出过的事：达人圈了货盘第 20 款说「发一下店铺链接」，机器人当成要选款链接，草稿只说「链接马上发您」，链接一直没发。）\n")


# (2026-12-08: the rules learnt from a return read as a sample request; the prompt is the old one without them)
RETURN_RULES = (
    "- 机器人会在有些话后面加一句说明，它们是机器人核对过的，照着它们判断：「[图片]（看着是：…）」是机器人看过那张图、说它是哪一种\n"
    "  （帽子的照片、好几顶帽子摆在一起的实拍、商品页截图、快递单…）；「（这一句是我们自己的退样地址：她那边在说把样品寄回来）」\n"
    "  是这一句里的地址就是知识库里给达人寄回样品用的我们自己的地址。\n",
    "  收件人是我们自己的退样地址的（话后面标着「这一句是我们自己的退样地址」）不算收件人，见下一条。\n",
    (
        "- 她已经收到过样品（情况里有她签收了的寄样单），她或她那边又发来一张图，再加一个运单号、一行我们自己的退样地址，或者两样都有：\n"
        "  这是在寄回样品。提 return_order（waybills 照她那边发的单号抄；还没发单号就先不提，reply 写空字符串，起草的人照知识库回），\n"
        "  sure 写 \"high\"。那张图是告诉我们寄回来的是哪些帽子，不是在选款；我们自己的退样地址从来不是她的收件人。不提 sample_order，\n"
        "  也不提 send_assets。（出过的事：一位达人签收了一批样品，两周后她那边的售后在群里先发了一张摆着一桌我们帽子的照片，\n"
        "  过了一分钟又发了我们的退样地址和一个顺丰单号；机器人当成要按图寄样，「做事」还把我们的地址当成了收件人。）\n"
    ),
)
RETURN_REWORDED = (
    ("  她只是问怎么寄回、或者发来的是我们寄给她的单号，不提。\n",
     "  常常和一张寄回来的样品的照片、一行我们自己的退样地址一起来。她只是问怎么寄回、或者发来的是我们寄给她的单号，不提。\n"),
)
# (2026-12-14: the owner asked for a one-line ack when she reports receiving the samples)
SAMPLE_ACK_REWORDED = (
    ("- 「收到了」「谢谢」「好的」这类话：什么都不提。\n",
     "- 「收到了」「谢谢」「好的」这类话：不办寄样、链接这类事；但她报备收到样品（如发样品图说「收样」）时照下面回一句「好的老师～」。\n"),
    ("- 道谢回「不客气～」；她只说「好的」「收到」时不用回，reply 写空字符串。\n",
     "- 道谢回「不客气～」；她报备收到样品时 reply 只写「好的老师～」（不追问、不提下一步）；她只说「好的」「收到」时不用回，reply 写空字符串。\n"),
)


@pytest.mark.parametrize("gen", ["absent", {}, {"reads": False, "families": []}])
def test_with_the_switch_off_the_command_schema_note_and_preview_are_the_old_ones(worker, tmp_path, monkeypatch, gen):  # noqa: F811
    from platform_fakes import dy_designated_preview, catalog
    old = load(old_tree(tmp_path) / "tools/claude_relay/worker.py", "old_worker_93c4bc0")
    node = FakeNode(tmp_path / "mac", monkeypatch)
    plats = node.settings()["platforms"]
    if gen != "absent":
        plats["generic"] = gen
    s = {"claude_bin": sys.executable, "platforms": plats}
    client = SimpleNamespace(bot_features=lambda **kw: pytest.fail("asked the bot with the switch off"))
    gctx = worker.generic_context(s, client, {"id": 5}, tmp_path)
    assert gctx is None
    def same(cmd):                                        # (the hook names each worker file by its own path)
        return [c.replace(str(old.__file__), str(worker.__file__)) for c in cmd]
    assert worker.prm_claude_command(s, generic=gctx) == same(old.prm_claude_command(s))
    assert worker.prm_claude_command(s, task=True, generic=gctx) == same(old.prm_claude_command(s, task=True))
    assert worker.prm_schema() == old.prm_schema() and worker.PRM_SCHEMA == old.PRM_SCHEMA
    assert worker.prm_system_note(s) == old.prm_system_note(s)
    raw = {"action": "dy.designated_commission", "item_id": "3000000000000000101", "creator_platform_id": "5100000000000002",
           "commission_rate": 20}
    node.rules([rule(["promotion-strategy-create-designated"], dy_designated_preview())])
    new_block = worker.platforms.preview(raw, worker.platforms.config(s), catalog=catalog(), context={"party_id": 1})
    old_block = old.platforms.preview(raw, old.platforms.config(s), catalog=catalog(), context={"party_id": 1})
    for b in (new_block, old_block):
        b.pop("previewed_at")
        for step in b["steps"]:
            step.pop("seconds")
    assert new_block == old_block
    plan_old = load(old_tree(tmp_path / "again") / "tools/claude_relay/plan_stage.py", "old_plan_stage")
    req = {"v": 1, "plan_id": 1, "where": "private", "lines": [{"who": "她", "text": "口令发我", "at": 1.0}],
           "state": {}, "tools": list(plan_old.PLAN_TOOLS), "brand": ""}
    rules, _ = worker.plan_stage.read_rules()
    old_rules, _ = plan_old.read_rules()
    # (the rules' text is tuned from real cases since: 2026-12-07 says a product's own link is no 选款链接; with those lines
    # taken out the prompt is the old one word for word, and they are in today's)
    assert LINK_RULE in rules and LINK_RULE in worker.plan_stage.plan_prompt(req, rules, now=1.0)
    then = rules.replace(LINK_RULE, "")
    # (2026-12-08, the return case: lines on our return address and the picture captions; taken out the same way)
    for added in RETURN_RULES:
        assert added in then
        then = then.replace(added, "")
    for was, now in RETURN_REWORDED:
        assert now in then
        then = then.replace(now, was)
    for was, now in SAMPLE_ACK_REWORDED:
        assert now in then
        then = then.replace(now, was)
    assert worker.plan_stage.plan_prompt(req, then, now=1.0) == plan_old.plan_prompt(req, old_rules, now=1.0)


def test_the_rules_say_seven_things_only_when_the_seventh_is_offered(worker):  # noqa: F811
    p = worker.plan_stage
    rules, _ = p.read_rules()
    on = p.rules_for(rules, ["sample_order", "platform_other"])
    off = p.rules_for(rules, ["sample_order"])
    assert "## 七件事各是做什么的" in on and "- platform_other" in on and "## 六件事" not in on
    assert "## 六件事各是做什么的" in off and "platform_other" not in off
