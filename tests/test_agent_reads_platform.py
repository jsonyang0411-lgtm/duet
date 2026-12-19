"""src/agent: the platform read tools (``platform_read`` / ``platform_help`` over src/prm/generic.py ``do_read``).

The real ``generic.do_read`` runs against the fake ``node`` of tests/platform_fakes.py (one view of each CLI, the
provenance rule of a creator argument, the cool-down after an exit 77, the day lock, the budget, an unconfigured
computer).  Also: the Python 3.9 smoke of the three read modules.  Every name, number and id is invented.
"""

import json
import os
import stat
import subprocess
from pathlib import Path
from types import SimpleNamespace

import pytest

from platform_fakes import (DY_ITEM, DY_UID, JST_UID, XHS_BUYER, FakeNode, dy_bound_list, jst_mine, jst_sample_row, rule,
                            xhs_buyers, xhs_catalog, xhs_group_row, xhs_groups)
from test_agent_reads import make_settings

from src.agent import settings as agent_settings
from src.agent import tools as agent_tools
from src.agent.base import Ctx, Registry
from src.agent.tools import platform_tools
from src.prm import generic

from portable_fs import FILE_MODE

ROOT = Path(__file__).resolve().parents[1]
SHOP = "4000000000000001"
ACCOUNT = "test_dy_0427"


@pytest.fixture
def node(tmp_path, monkeypatch):
    return FakeNode(tmp_path / "mac", monkeypatch, python_cli=True)


@pytest.fixture
def box(tmp_path, node):
    """This computer as the PC is: the platform CLIs configured, the catalogue synced, a day lock of its own."""
    ws = tmp_path / "biz"
    (ws / "kb").mkdir(parents=True)
    cat = xhs_catalog()
    cat["platforms"]["xhs"]["items"][0]["title"] = "测试羊毛贝雷帽 客服 13800000000"      # (a number in a title: masked)
    (ws / "kb" / "products.json").write_text(json.dumps(cat, ensure_ascii=False), encoding="utf-8")
    invites = tmp_path / "invites"
    (tmp_path / "invite-day.json").write_text(json.dumps({"home": str(invites)}), encoding="utf-8")
    config = {**node.settings(jst_expect_uid=JST_UID, dy_expect_shop_id=SHOP), "prm_workspace": str(ws),
              "invite_day_config": str(tmp_path / "invite-day.json")}
    settings = make_settings(tmp_path, config)
    agent_settings.prepare(settings)
    registry = Registry()
    platform_tools.register(registry, settings)
    ctx = Ctx(settings=settings, session="s-plat", workspace=settings.workspace, turn=1)
    return SimpleNamespace(settings=settings, registry=registry, ctx=ctx, invites=invites, ws=ws)


def read(box, view, **args):
    return box.registry.call(box.ctx, "platform_read", {"view": view, "args": args})


def find_row(account=ACCOUNT, uid=DY_UID):
    return {"rows": [{"platformNo": account, "nickName": "测试达人", "uid": uid, "fansNum": 3000, "phone": "13800000000",
                      "receiver": "张三"}]}


def test_the_tools_say_their_views_and_are_reads(box):
    tool = box.registry.get("platform_read")
    assert tool.kind == "read" and tool.schema["properties"]["view"]["enum"] == list(generic.VIEW_NAMES)
    for name, spec in generic.VIEWS.items():
        assert name in tool.about and spec["about"] in tool.about
    assert box.registry.get("platform_help").kind == "read"
    assert "不会改任何东西" in tool.about


def test_one_view_of_each_cli_is_read_the_way_the_old_server_does(box, node):
    node.rules([rule(["--find-buyer=testxhs_0427", "--raw"], xhs_buyers((XHS_BUYER, "测试买手"))),
                rule(["find"], find_row()),
                rule(["channel-goods-list"], dy_bound_list(("7200000000000001", 2)))])
    xhs = read(box, "xhs.find_buyer", who="testxhs_0427")
    assert not xhs.error and json.loads(xhs.text)["buyers"] == [{"user_id": XHS_BUYER, "nick": "测试买手", "fans": 12000, "notes": 3}]
    jst = read(box, "jst.find", platform="DY", query="测试达人")
    assert not jst.error and "13800000000" not in jst.text and "张三" not in jst.text and ACCOUNT in jst.text
    dy = read(box, "dy.channel_goods", item_id=DY_ITEM, uid=DY_UID)       # (her uid: found by the jst.find above)
    assert not dy.error and json.loads(dy.text)["rows"][0]["channelId"] == "7200000000000001"
    cat = read(box, "catalog", platform="xhs", query="贝雷帽")
    assert not cat.error and "〈手机号〉" in cat.text and "13800000000" not in cat.text
    argv = [c["argv"] for c in node.calls()]
    assert argv[0] == ["bin/xhs.mjs", "direct-plans", "--find-buyer=testxhs_0427", "--raw"]      # (xhs has no identity flag)
    assert argv[1][-1] == f"--expect-uid={JST_UID}" and argv[2][-1] == f"--expect-shop-id={SHOP}"
    assert not any("--execute" in a for call in argv for a in call)
    assert len(argv) == 3                                                  # (the catalogue is no CLI)


def test_a_creator_argument_is_refused_for_a_stranger_and_taken_for_one_already_known(box, node):
    node.rules([rule(["samples", "--mine"], jst_mine(jst_sample_row("YP2612010000001", "SIGNED"), others=2))])
    refused = read(box, "jst.samples", account="somebody_else_1")
    assert refused.error and "不是机器人给过的她的号" in refused.text and not node.calls()
    box.ctx.known.add("Test_Daren_01")                                     # (the fake row's 号; the comparison ignores case)
    accepted = read(box, "jst.samples", account="test_daren_01")
    assert not accepted.error and json.loads(accepted.text)["orders"][0]["order_no"] == "YP2612010000001"
    assert len(node.calls()) == 1


def test_what_a_find_found_is_hers_for_the_next_turn_too(box, node):
    row = {**jst_sample_row("YP2612010000002", "SIGNED"),
           "daren": {"darenId": "D1", "platform": "DY", "platformNo": "another_no_7", "nickName": "测试达人"}}
    node.rules([rule(["find"], find_row("another_no_7", "5100000000000077")), rule(["samples", "--mine"], jst_mine(row))])
    assert read(box, "jst.samples", account="another_no_7").error                     # (not yet)
    assert not read(box, "jst.find", platform="DY", query="测试达人").error
    assert {"another_no_7", "5100000000000077"} <= {k.lower() for k in box.ctx.known}
    box.ctx.turn = 2                                                                  # (another turn: another job's log)
    answer = read(box, "jst.samples", account="another_no_7")
    assert not answer.error and json.loads(answer.text)["orders"][0]["order_no"] == "YP2612010000002"
    # not every token of an answer: an order number is no creator
    assert "YP2612010000002" not in box.ctx.known
    assert read(box, "jst.samples", account="YP2612010000002").error


def test_a_buyer_found_by_name_may_have_her_plans_read(box, node):
    node.rules([rule(["--find-buyer=testxhs_0427", "--raw"], xhs_buyers((XHS_BUYER, "测试买手"))),
                rule(["direct-plans", "--all", "--raw"], xhs_groups(
                    xhs_group_row("6b0000000000000000000c01", "她的计划", 2, [XHS_BUYER], ["64f1a2b3c4d5e6f7a8b9c0d1"]),
                    xhs_group_row("6b0000000000000000000c09", "别人的计划", 2, ["5e9a8b7c6d5e4f3a2b1c0aaa"],
                                  ["64f1a2b3c4d5e6f7a8b9c0d1"])))])
    assert read(box, "xhs.plans", buyer_id=XHS_BUYER).error                          # (a stranger's id until found)
    read(box, "xhs.find_buyer", who="testxhs_0427")
    assert XHS_BUYER.lower() in {k.lower() for k in box.ctx.known}
    plans = json.loads(read(box, "xhs.plans", buyer_id=XHS_BUYER).text)
    assert [p["name"] for p in plans["her_plans"]] == ["她的计划"] and plans["live"] == 1


def test_a_wall_cools_the_cli_down_and_the_next_turn_is_not_asked_again(box, node):
    node.rules([rule(["find"], None, exit=77, stderr="[NOT_LOGGED_IN]\n"), rule(["--find-buyer=x1", "--raw"], xhs_buyers())])
    first = read(box, "jst.find", platform="DY", query="测试达人")
    assert first.error and "77" in first.text and "一小时" in first.text
    box.ctx.turn = 2
    second = read(box, "jst.lookup", platform="DY", no=ACCOUNT)
    assert second.error and "刚才停在" in second.text and len(node.calls()) == 1
    assert not read(box, "xhs.find_buyer", who="x1").error and len(node.calls()) == 2          # (only that CLI cools down)
    assert not read(box, "catalog", platform="dy").error                                       # (the catalogue is no CLI)
    again = read(box, "jst.find", platform="XHS", query="测试达人")
    assert again.error and "刚才停在" in again.text and len(node.calls()) == 2


def test_the_day_lock_of_the_batch_invite_stops_the_douyin_reads_only(box, node):
    node.rules([rule(["find"], find_row()), rule(["promotion-strategy-state"], {"rows": []}),
                rule(["--find-buyer=testxhs_0427", "--raw"], xhs_buyers((XHS_BUYER, "测试买手")))])
    day = box.invites / "day" / "day.lock"
    day.parent.mkdir(parents=True)
    holder = platform_tools.Env(box.settings).platforms.oscompat.open_lock(day)
    assert platform_tools.Env(box.settings).platforms.oscompat.try_lock(holder)
    try:
        answer = read(box, "dy.strategies", item_id=DY_ITEM)
        assert answer.error and "批量邀约" in answer.text and not node.calls()
        # 聚水潭 and 千帆 have CLIs (and locks) of their own: the Douyin batch invite never stops them (P11)
        assert not read(box, "jst.find", platform="DY", query="测试达人").error
        assert not read(box, "xhs.find_buyer", who="testxhs_0427").error
        assert len(node.calls()) == 2 and not any("promotion-strategy-state" in c["argv"] for c in node.calls())
    finally:
        holder.close()
    assert not read(box, "dy.strategies", item_id=DY_ITEM).error
    assert platform_tools.DAY_LOCK_CLIS == ("dy", "buyin", "")


def test_the_reads_of_a_turn_have_a_job_of_their_own_with_a_budget_and_a_private_log(box, node):
    first = platform_tools.read_job_id(box.ctx)
    assert isinstance(first, int) and first > platform_tools.JOB_BASE - 1
    assert platform_tools.read_job_id(box.ctx) == first
    other_turn = Ctx(settings=box.settings, session="s-plat", workspace=box.settings.workspace, turn=2)
    other_session = Ctx(settings=box.settings, session="s-other", workspace=box.settings.workspace, turn=1)
    assert len({first, platform_tools.read_job_id(other_turn), platform_tools.read_job_id(other_session)}) == 3
    for _ in range(generic.READS_PER_JOB):
        assert not read(box, "catalog", platform="dy").error
    path = generic.log_path(box.settings.home, first)
    assert path.exists() and stat.S_IMODE(path.stat().st_mode) == FILE_MODE
    assert len(generic.log_entries(box.settings.home, first)) == generic.READS_PER_JOB
    over = read(box, "catalog", platform="dy")
    assert over.error and "最多查 8 次" in over.text
    box.ctx.turn = 2
    assert not read(box, "catalog", platform="dy").error                                 # (the next turn's budget)


def test_what_do_read_checks_is_checked(box, node):
    for view, args in [("xhs.delete_plan", {}), ("xhs.plans", {"buyer_id": XHS_BUYER, "raw": True}),
                       ("jst.find", {"platform": "KS", "query": "x"}), ("jst.find", {"platform": "DY"}),
                       ("xhs.find_buyer", {"who": "-x"}), ("xhs.find_buyer", {"who": "--execute"})]:
        assert read(box, view, **args).error
    assert not node.calls()
    assert box.registry.call(box.ctx, "platform_read", {"view": "jst.find"}).error
    assert box.registry.call(box.ctx, "platform_read", {}).error
    assert box.registry.call(box.ctx, "platform_read", {"view": "jst.find", "args": "x"}).error


def test_arguments_written_as_a_json_text_are_read_as_an_object(box, node):
    node.rules([rule(["find"], find_row())])
    text = json.dumps({"platform": "DY", "query": "测试达人"}, ensure_ascii=False)
    assert not box.registry.call(box.ctx, "platform_read", {"view": "jst.find", "args": text}).error
    assert box.registry.call(box.ctx, "platform_read", {"view": "jst.find", "args": "{not json"}).error
    assert len(node.calls()) == 1


def test_platform_help_shows_only_the_help_of_the_commands_a_view_uses(box, node):
    node.rules([rule(["find", "--help"], "jst find --platform --query")])
    ok = box.registry.call(box.ctx, "platform_help", {"cli": "jst", "command": "find"})
    assert not ok.error and "--query" in ok.text and node.calls()[0]["argv"] == ["bin/jst.mjs", "find", "--help"]
    for cli, command in [("jst", "sample-create"), ("rm", "-rf"), ("jst", ""), ("", ""), ("jst", "find --execute")]:
        assert box.registry.call(box.ctx, "platform_help", {"cli": cli, "command": command}).error
    assert len(node.calls()) == 1


def test_a_computer_without_the_platform_clis_answers_a_sentence_and_never_raises(tmp_path):
    settings = make_settings(tmp_path / "bare", {"prm_workspace": ""})
    agent_settings.prepare(settings)
    registry = Registry()
    platform_tools.register(registry, settings)
    ctx = Ctx(settings=settings, session="s-bare", workspace=settings.workspace)
    answer = registry.call(ctx, "platform_read", {"view": "jst.find", "args": {"platform": "DY", "query": "测试达人"}})
    assert answer.error and "没配" in answer.text and "Traceback" not in answer.text
    assert registry.call(ctx, "platform_help", {"cli": "jst", "command": "find"}).error
    catalogue = registry.call(ctx, "platform_read", {"view": "catalog", "args": {"platform": "dy"}})
    assert not catalogue.error and json.loads(catalogue.text)["items"] == []


def test_without_the_workers_modules_the_tools_still_register_and_answer_a_sentence(tmp_path, monkeypatch):
    def broken(name, path):
        raise ImportError("no worker here")
    monkeypatch.setattr(agent_settings, "load_module", broken)
    settings = make_settings(tmp_path / "broken")
    registry = Registry()
    platform_tools.register(registry, settings)
    ctx = Ctx(settings=settings, session="s", workspace=tmp_path)
    for name, args in (("platform_read", {"view": "jst.find", "args": {}}), ("platform_help", {"cli": "jst", "command": "find"})):
        answer = registry.call(ctx, name, args)
        assert answer.error and answer.text == platform_tools.NO_PLATFORM


def test_a_lock_that_cannot_be_taken_is_a_sentence_not_a_traceback(box, node, monkeypatch):
    node.rules([rule(["find"], find_row())])

    class NoLock:
        def __init__(self, *a, **k):
            raise OSError("no lock on this system")
    env = platform_tools.Env(box.settings)
    monkeypatch.setattr(env.platforms, "CliLock", NoLock)
    answer = read(box, "jst.find", platform="DY", query="测试达人")
    assert answer.error and "OSError" in answer.text and not node.calls()


# ── all the read modules together ────────────────────────────────────────────────────────────────────────────────

def test_all_tools_registers_the_three_modules_with_valid_names_and_no_duplicates(box):
    registry = agent_tools.all_tools(box.settings)
    names = registry.names()
    assert len(names) == len(set(names))
    assert {"playbook_read", "orders", "platform_read", "platform_help", "write_text_file"} <= set(names)
    assert all(n[0].isalpha() and n == n.lower() and all(c.isalnum() or c == "_" for c in n) and len(n) <= 48 for n in names)


@pytest.mark.skipif(not os.path.exists("/usr/bin/python3"), reason="no system python")
def test_python_3_9_imports_the_modules_and_lists_the_tools(tmp_path):
    home = tmp_path / "home39"
    home.mkdir()
    (home / "config.json").write_text(json.dumps({"prm_workspace": ""}), encoding="utf-8")
    code = ("import json, sys; sys.path.insert(0, %r)\n"
            "from src.agent import settings, tools\n"
            "from src.agent.tools import local_tools, assist_tools, platform_tools\n"
            "reg = tools.all_tools(settings.load())\n"
            "print(json.dumps(reg.names()))\n" % str(ROOT))
    done = subprocess.run(["/usr/bin/python3", "-X", "utf8", "-c", code], capture_output=True, text=True, cwd=str(tmp_path),
                          env={**os.environ, "CLAUDE_RELAY_HOME": str(home)}, timeout=120)
    assert done.returncode == 0, done.stderr
    names = json.loads(done.stdout.splitlines()[-1])
    assert {"playbook_list", "orders", "her_orders", "platform_read", "write_text_file", "doctor"} <= set(names)
