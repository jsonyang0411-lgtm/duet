"""退样单 of an offline (SELF) creator (2026-12-08; src/prm/platforms.py ``_return_offline`` / ``_return_creator`` /
``_return_plan`` / ``_return_argv`` / ``_return_row_hers`` / RETURN_NAMES_FEATURE / RETURN_SELF_OLD, the action's
``creator_names``; tools/claude_relay/plan_stage.py ``fill_return``; worker.py ``return_names`` / ``older_bot``;
src/prm/plan.py ``_return_names`` / RETURN_NAMES_KEY).

The real case: her sample order had been built under an OFFLINE creator record (聚水潭 platform SELF, no platform
number); the bot's return refused 线下.  jushuitan-engineering's ``jst return-create --platform SELF --daren <昵称>``
(no --no) books it.  Now: her offline record by her number, or by one of her names the bot holds equal to its nickname
exactly (one record only); the preview says plainly she was matched by name and what she was sent and has not sent
back; an older CLI is a clear 「这台电脑的聚水潭命令行太旧」, nothing run.  Against the fake ``node``
(tests/platform_fakes.py); every name, number, id and waybill is invented.
"""

import json
from pathlib import Path
from types import SimpleNamespace

import pytest

from src.prm import plan as pl
from src.prm import platforms

from platform_fakes import (
    JST_UID, RET_NO, RET_ORDER, RET_SELF_DAREN, RET_SELF_NICK, RET_SELF_OLD, RET_WAYBILL, catalog, jst_mine, ret_done,
    ret_list, ret_row, ret_sample_row, ret_self_preview, ret_self_row, rule,
)
from test_prm_return_order import argvs, cfg, node, texts  # noqa: F401

ROOT = Path(__file__).resolve().parents[1]
KEY = "d" * 32
NAMES = ["小美", RET_SELF_NICK]
ASK = {"action": "jst.return_order", "creator_names": NAMES, "waybills": [RET_WAYBILL]}
BY_NAME = {"steps": ["create"], "platform": "SELF", "nick": RET_SELF_NICK, "account": "", "match": "name"}
OTHER = ret_sample_row("YP9900000103", "SENT", no="someone_else_02", nick="别的达人", daren="D7002")


def preview(cfg, raw=ASK):  # noqa: F811
    return platforms.preview(raw, cfg, catalog=None, context={"party_id": 7})


def found(*orders, answer=None):
    return [rule(["samples", "--mine"], jst_mine(*(orders or (ret_self_row(), OTHER)))),
            rule(["return-create"], answer if answer is not None else ret_self_preview(), execute=False)]


# ── the action ─────────────────────────────────────────────────────────────────────────────────────────────────

def test_her_names_stand_for_her_number_and_go_with_it():
    out = platforms.check_action({**ASK, "creator_names": ["  小美 ", RET_SELF_NICK, "小美"]})
    assert out == {"action": "jst.return_order", "waybills": [RET_WAYBILL], "creator_names": NAMES}
    assert platforms.check_action(out) == out
    both = platforms.check_action({**ASK, "creator_platform_id": RET_NO})
    assert both == {"action": "jst.return_order", "creator_platform_id": RET_NO, "waybills": [RET_WAYBILL],
                    "creator_names": NAMES}
    shown = {p["label"]: p["value"] for p in platforms.describe(out)}
    assert shown["她的名字（找线下达人用）"] == f"小美、{RET_SELF_NICK}"
    # (the drafting model's schema has no such parameter: only the worker writes it)
    assert "creator_names" not in platforms.ACTIONS["jst.return_order"]["optional"]
    assert platforms.ACTIONS["jst.return_order"]["internal"] == ("creator_names",)


@pytest.mark.parametrize("names", [[], "小美", ["小美\n呀"], [""], ["名" * 61], [1], ["a", "b", "c", "d", "e", "f"]])
def test_names_of_another_shape_are_refused(names):
    with pytest.raises(platforms.ActionError):
        platforms.check_action({**ASK, "creator_names": names})


# ── the preview ────────────────────────────────────────────────────────────────────────────────────────────────

def test_by_name_her_offline_record_is_found_and_the_card_says_so(node, cfg):  # noqa: F811
    node.rules(found())
    block = preview(cfg)
    assert block["verdict"] == "ready", texts(block)
    assert block["run"] == BY_NAME
    (made,) = argvs(node, "return-create")
    assert made[1:] == ["return-create", "--platform=SELF", f"--daren={RET_SELF_NICK}", f"--lid={RET_WAYBILL}",
                        f"--expect-uid={JST_UID}"]                              # (no --no, no --execute)
    assert not any("--execute" in c["argv"] for c in node.calls())
    card = {f["label"]: f["value"] for f in block["facts"]}
    assert list(card) == ["达人", "还没退回", "执行时会做"]
    assert card["达人"].startswith(f"{RET_SELF_NICK}（线下（自建）达人记录，按她的名字对上的，不是按平台号：先核对是不是她）")
    assert card["还没退回"] == "寄了 13 件 / 未退 13 件（聚水潭的数）"
    assert f"给线下（自建）达人「{RET_SELF_NICK}」建一张退样单" in card["执行时会做"]
    said = texts(block)
    assert f"按名字对上的线下（自建）达人记录「{RET_SELF_NICK}」（她的平台号机器人不知道）" in said
    assert "别的达人" not in json.dumps(block, ensure_ascii=False) and RET_SELF_DAREN not in json.dumps(block)
    assert platforms.check_block(block)["run"] == BY_NAME                           # (the bot keeps it as it is)


def test_her_number_finding_none_goes_on_by_her_names(node, cfg):  # noqa: F811
    node.rules(found())
    block = preview(cfg, {**ASK, "creator_platform_id": RET_NO})
    assert block["verdict"] == "ready" and block["run"] == BY_NAME
    assert "号码尾号 0815 没找到她的寄样单" in texts(block)


def test_her_offline_record_with_her_number_goes_by_that(node, cfg):  # noqa: F811
    node.rules(found(ret_self_row(no=RET_NO), answer=ret_self_preview(no=RET_NO)))
    block = preview(cfg, {"action": "jst.return_order", "creator_platform_id": RET_NO, "waybills": [RET_WAYBILL]})
    assert block["verdict"] == "ready", texts(block)
    assert block["run"] == {"steps": ["create"], "platform": "SELF", "nick": RET_SELF_NICK, "account": RET_NO,
                            "match": "number"}
    assert "--no=" not in " ".join(argvs(node, "return-create")[0])
    assert f"线下（自建）达人记录「{RET_SELF_NICK}」，按号码尾号 0815 对上的" in texts(block)


@pytest.mark.parametrize("orders, words", [
    ((ret_self_row(nick="小美呀"), OTHER), "没有昵称是「小美」、「测试线下达人」的线下（自建）达人"),     # (exactly: 小美呀 is not 小美)
    ((ret_sample_row(nick=RET_SELF_NICK, no="", platform="DY"),), "没有昵称是"),                      # (not offline)
    ((ret_self_row(), ret_self_row("YP9900000202", daren="D7102")), "有 2 位线下（自建）达人的昵称是她的名字"),
    ((ret_self_row(), ret_self_row("YP9900000202", nick="小美", daren="D7102")), "有 2 位线下（自建）达人"),
    ((ret_self_row(waybill=RET_WAYBILL),), f"运单号 {RET_WAYBILL} 是我们寄给她的寄样单"),
], ids=["no-such-nick", "not-offline", "two-records", "two-names-two-records", "our-waybill"])
def test_what_stops_it(node, cfg, orders, words):  # noqa: F811
    node.rules(found(*orders))
    block = preview(cfg)
    assert block["verdict"] == "blocked" and words in texts(block), texts(block)
    assert argvs(node, "return-create") == []                                       # (nothing asked of the CLI)


def test_an_older_cli_is_too_old_and_nothing_runs(node, cfg):  # noqa: F811
    node.rules([rule(["samples", "--mine"], jst_mine(ret_self_row())),
                rule(["return-create", "--platform=SELF"], stderr=RET_SELF_OLD, exit=2)])
    block = preview(cfg)
    assert block["verdict"] == "unavailable" and platforms.RETURN_SELF_OLD in texts(block)
    assert "这台电脑的聚水潭命令行太旧" in platforms.RETURN_SELF_OLD
    assert not any("--execute" in c["argv"] for c in node.calls())
    # (another refusal of a newer CLI is said as the CLI says it)
    node.rules([rule(["samples", "--mine"], jst_mine(ret_self_row())),
                rule(["return-create"], stderr=f"[USAGE] 公司达人库里找不到「{RET_SELF_NICK}」：什么都没发\n", exit=2)])
    block = preview(cfg)
    assert block["verdict"] == "blocked" and "聚水潭的命令不建：公司达人库里找不到" in texts(block)


# ── the approval and the execution ─────────────────────────────────────────────────────────────────────────────

@pytest.mark.parametrize("run", [
    {**BY_NAME, "nick": "别的达人"}, {**BY_NAME, "match": ""}, {k: v for k, v in BY_NAME.items() if k != "match"},
    {**BY_NAME, "match": "number"}, {**BY_NAME, "platform": "DY"}])
def test_an_approval_by_name_is_held_to_her_names(run):
    with pytest.raises(platforms.ActionError):
        platforms.check_plan(platforms.check_action(ASK), run)
    assert platforms.check_plan(platforms.check_action(ASK), BY_NAME) == BY_NAME


def test_approved_it_is_made_once_and_read_back_by_her_nickname(node, cfg, tmp_path):  # noqa: F811
    mine = ret_row(nick=RET_SELF_NICK, no="")
    node.rules([rule(["return-create"], {**ret_done(rows=[mine]), **{"daren": ret_self_preview()["daren"]}}, execute=True),
                rule(["returns"], ret_list(mine, ret_row("TY0000000000099", nick="别的达人", no="someone_else_02")))])
    out = platforms.execute(platforms.check_action(ASK), cfg, plan=BY_NAME, key=KEY, ledger=tmp_path / "ledger",
                            catalog=None, context={"packet_id": 3})
    assert out["outcome"] == "VERIFIED_SUCCESS", out
    assert out["created"] == {"return_order_no": RET_ORDER, "return_status": "退回中"}
    (made,) = argvs(node, "--execute")
    assert made[1:] == ["return-create", "--platform=SELF", f"--daren={RET_SELF_NICK}", f"--lid={RET_WAYBILL}",
                        f"--expect-uid={JST_UID}", "--execute"]
    again = platforms.execute(platforms.check_action(ASK), cfg, plan=BY_NAME, key=KEY, ledger=tmp_path / "ledger",
                              catalog=None, context={"packet_id": 3})
    assert again["outcome"] == "ALREADY_RUN" and len(argvs(node, "--execute")) == 1


# ── the worker fills it by her names ───────────────────────────────────────────────────────────────────────────

def test_the_filler_uses_her_names_when_her_number_is_not_known(worker):  # noqa: F811
    p = worker.plan_stage
    planned = {"tool": "return_order", "args": {"waybills": [RET_WAYBILL]}, "why": ""}
    line = f"[12-08 15:44] 〔她那边的人〕{RET_WAYBILL}"
    raw, words = p.fill_return(planned, {"texts": [line], "ids": [], "names": NAMES})
    assert raw == {"action": "jst.return_order", "waybills": [RET_WAYBILL], "creator_names": NAMES}
    assert words == f"退样单是机器人照大脑定的补上的（运单号 {RET_WAYBILL}）" + p.FILLED_BY_NAME
    raw, words = p.fill_return(planned, {"texts": [line], "ids": [RET_NO], "names": NAMES})
    assert raw == {"action": "jst.return_order", "creator_platform_id": RET_NO, "waybills": [RET_WAYBILL],
                   "creator_names": NAMES} and p.FILLED_BY_NAME not in words
    # (no names: as before, to the letter)
    assert p.fill_return(planned, {"texts": [line], "ids": [RET_NO]})[0] == {
        "action": "jst.return_order", "creator_platform_id": RET_NO, "waybills": [RET_WAYBILL]}
    assert p.fill_return(planned, {"texts": [line], "ids": []})[0] is None
    assert worker.return_names({"return_names": [" 小美 ", "小美", 3, "", "x" * 61, RET_SELF_NICK]}) == NAMES
    assert worker.return_names({}) == [] and worker.RETURN_NAMES_KEY == pl.RETURN_NAMES_KEY
    assert "names" not in worker.fill_facts({"id": 1, "text": "", "meta": {}})


def test_a_bot_that_does_not_know_names_gets_none(worker):  # noqa: F811
    class Client:
        def __init__(self, features):
            self.features = features

        def bot_features(self, require=None):
            return self.features
    named = {"action": "jst.return_order", "waybills": [RET_WAYBILL], "creator_names": NAMES}
    numbered = {"action": "jst.return_order", "creator_platform_id": RET_NO, "waybills": [RET_WAYBILL]}
    old = Client([platforms.RETURN_FEATURE])
    assert worker.older_bot(old, named) and worker.older_bot(old, numbered) == ""
    new = Client([platforms.RETURN_FEATURE, platforms.RETURN_NAMES_FEATURE])
    assert worker.older_bot(new, named) == "" and platforms.RETURN_NAMES_FEATURE == "jst.return_order:2"


# ── the bot ────────────────────────────────────────────────────────────────────────────────────────────────────

from test_prm_worker import worker  # noqa: E402,F401
from test_prm_platform_flow import approve, bot, clock, drafted, mac_runs, record  # noqa: E402,F401


def test_the_bot_announces_it_and_runs_an_approval_by_name(bot):  # noqa: F811
    assert platforms.RETURN_NAMES_FEATURE in bot.relay.features
    action = platforms.check_action(ASK)
    block = {"version": 1, "action": action, "verdict": "ready", "problems": [], "steps": [], "run": BY_NAME,
             "facts": [{"label": "达人", "value": f"{RET_SELF_NICK}（线下（自建）达人记录，按她的名字对上的，不是按平台号：先核对是不是她）"},
                       {"label": "还没退回", "value": "寄了 13 件 / 未退 13 件（聚水潭的数）"}],
             "catalog": None, "previewed_at": 2.0}
    packet = drafted(bot, preview=block, reply="收到")
    card = bot.prm.snapshot()["pending"][0]["platform"]
    assert card["can_execute"] and {"label": "她的名字（找线下达人用）", "value": f"小美、{RET_SELF_NICK}"} in card["params"]
    job = mac_runs(bot, approve(bot, packet), record(return_order_no=RET_ORDER, return_status="退回中"))
    assert job["meta"]["run"] == BY_NAME and job["meta"]["action"]["creator_names"] == NAMES


def test_her_names_go_with_a_draft_job_whose_plan_has_a_return(tmp_path):
    from test_prm import Clock
    from test_prm_return_sense import T0, make, stop, tick
    b = make(Clock(T0), tmp_path)
    try:
        party = b.prm.store.party_by_wxid("wxid_creator01")
        assert b.prm.plan._return_names(party["id"]) == ["小美"]                       # (her 称呼, as the card ties it)
        b.prm.handle(b.msg(RET_WAYBILL))
        tick(b)
        plan_job = b.relay.next_job(0, ("prm",))
        ret = {"tool": "return_order", "args": {"waybills": [RET_WAYBILL]}, "why": "运单号"}
        answer = {"op": "plan", "v": 1, "plan": {"read": "她寄回样品", "reply": "", "actions": [ret], "ask_admin": "",
                                                 "sure": "high"}}
        b.finish(plan_job["id"], text=json.dumps(answer, ensure_ascii=False))
        held = b.relay.next_job(0, ("prm",))
        assert held["meta"][pl.RETURN_NAMES_KEY] == ["小美"]
    finally:
        stop(b)
    b = make(Clock(T0), tmp_path / "plain")
    try:
        b.prm.handle(b.msg("老师在吗"))
        tick(b)
        plan_job = b.relay.next_job(0, ("prm",))
        answer = {"op": "plan", "v": 1, "plan": {"read": "她打招呼", "reply": "", "actions": [], "ask_admin": "",
                                                 "sure": "high"}}
        b.finish(plan_job["id"], text=json.dumps(answer, ensure_ascii=False))
        held = b.relay.next_job(0, ("prm",))
        assert pl.RETURN_NAMES_KEY not in held["meta"]                                   # (no return: as before)
    finally:
        stop(b)


def test_the_offline_steps_run_on_the_macs_python_3_9():
    if not Path("/usr/bin/python3").exists():
        pytest.skip("no /usr/bin/python3")
    script = (
        "import importlib.util\n"
        f"spec = importlib.util.spec_from_file_location('p', {str(ROOT / 'src/prm/platforms.py')!a})\n"
        "p = importlib.util.module_from_spec(spec); spec.loader.exec_module(p)\n"
        f"a = p.check_action({ASK!a})\n"
        f"print(p.check_plan(a, {BY_NAME!a})['match'], len(p._return_argv({{'node': 'n', 'jst_expect_uid': ''}}, a, "
        f"{BY_NAME!a}, execute=False)))\n")
    out = __import__("subprocess").run(["/usr/bin/python3", "-c", script], capture_output=True, text=True, timeout=60)
    assert out.returncode == 0, out.stderr
    assert out.stdout.split() == ["name", "6"]

