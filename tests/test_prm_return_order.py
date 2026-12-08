"""聚水潭 退样单 (jst.return_order, 2026-11-20): a creator says the waybill of the samples she sends back; the draft names
her 抖音号 / 小红书号, the waybills and a 备注; the Mac's preview finds her 聚水潭 nickname and platform by her number on
her sample orders and runs `jst return-create` without --execute; an approval runs it once with --execute, then reads
the list back by the waybills (`jst returns --lid`) for the 退样单's number and status.  Against a fake ``node``
(tests/platform_fakes.py); every name, number, id and waybill is invented."""

import json
from pathlib import Path

import pytest

from src.prm import platforms

from platform_fakes import (
    JST_UID, RET_DAREN, RET_NICK, RET_NO, RET_ORDER, RET_OUT, RET_WAYBILL, RET_WAYBILL2, FakeNode, catalog, jst_mine,
    ret_already, ret_done, ret_list, ret_preview, ret_row, ret_sample_row, rule,
)

ROOT = Path(__file__).resolve().parents[1]
KEY = "e" * 32
ASK = {"action": "jst.return_order", "creator_platform_id": RET_NO.lower(), "waybills": [RET_WAYBILL],
       "comments": "3件：药盒帽蓝、贝雷帽黑", "note": "kb 6：她发来退回运单号"}
PLAN = {"steps": ["create"], "platform": "DY", "nick": RET_NICK, "account": RET_NO}
ORDERS = [ret_sample_row("YP9900000102", "SIGNED"), ret_sample_row("YP9900000101", "SIGNED", waybill=None),
          ret_sample_row("YP9900000103", "SENT", no="someone_else_02", nick="别的达人", daren="D7002")]


@pytest.fixture
def node(tmp_path, monkeypatch):
    monkeypatch.setattr(platforms, "PLAN_SAMPLES_GAP_SEC", 0)
    monkeypatch.setattr(platforms, "PLAN_SAMPLES_EMPTY_SEC", 0)
    monkeypatch.setattr(platforms, "RETURN_READBACK_GAP_SEC", 0)
    return FakeNode(tmp_path / "pc", monkeypatch)


@pytest.fixture
def cfg(node):
    return platforms.config(node.settings(jst_expect_uid=JST_UID))


def argvs(node, *needles):
    return [c["argv"] for c in node.calls() if all(n in c["argv"] for n in needles)]


def preview(cfg, raw=ASK, cat="catalog"):
    return platforms.preview(raw, cfg, catalog=catalog() if cat == "catalog" else None, context={"party_id": 7})


def texts(block) -> str:
    return " ".join([*block["problems"], *(f["value"] for f in block["facts"]),
                     *(p for s in block["steps"] for p in s["problems"]),
                     *(f["value"] for s in block["steps"] for f in s["facts"])])


def found(orders=ORDERS, answer=None, **rules):
    return [rule(["samples", "--mine"], jst_mine(*orders)),
            rule(["return-create"], answer if answer is not None else ret_preview(comments=ASK["comments"]), execute=False)]


# ── the action ────────────────────────────────────────────────────────────

def test_the_action_names_her_number_the_waybills_and_a_remark():
    raw = {**ASK, "waybills": [" sf 0000-0000-00123 ", "ＳＦ００００００００００１２３", RET_WAYBILL2.lower()],
           "comments": "3件：\n药盒帽蓝\t贝雷帽黑  "}
    out = platforms.check_action(raw)
    assert out == {"action": "jst.return_order", "creator_platform_id": RET_NO.lower(),
                   "waybills": [RET_WAYBILL, RET_WAYBILL2], "comments": "3件： 药盒帽蓝 贝雷帽黑", "note": ASK["note"]}
    assert platforms.check_action(out) == out and platforms.check_action(out, limits=platforms.FORM_LIMITS) == out
    assert platforms.check_action({**ASK, "waybills": RET_WAYBILL})["waybills"] == [RET_WAYBILL]     # (one, not a list)
    assert "comments" not in platforms.check_action({**ASK, "comments": " \n "})
    long = platforms.check_action({**ASK, "comments": "帽" * 400 + "😀" * 200})["comments"]       # (UTF-16: an emoji is 2)
    assert len(long.encode("utf-16-le")) // 2 <= platforms.RETURN_COMMENTS_MAX and long.startswith("帽" * 400)
    shown = {p["label"]: p["value"] for p in platforms.describe(platforms.check_action({**ASK, "comments": ""}))}
    assert shown["她寄回的运单号"] == RET_WAYBILL and shown["退样单备注（写进聚水潭）"] == "（没有）"
    assert platforms.ACTIONS["jst.return_order"]["platform"] == "jst" and "jst.return_order" in platforms.PLANS


@pytest.mark.parametrize("raw, code", [
    ({**ASK, "waybills": []}, "missing_param"),
    ({k: v for k, v in ASK.items() if k != "creator_platform_id"}, "missing_param"),
    ({**ASK, "waybills": ["她说明天寄"]}, "bad_waybill"),
    ({**ASK, "waybills": ["SF12"]}, "bad_waybill"),                       # (8–30 letters or digits, the CLI's)
    ({**ASK, "waybills": [RET_WAYBILL, "〈手机1〉"]}, "bad_waybill"),          # (one bad: the whole action, never dropped)
    ({**ASK, "waybills": [f"SF00000000{n:05d}" for n in range(6)]}, "bad_waybill"),
    ({**ASK, "waybills": [{"no": RET_WAYBILL}]}, "bad_waybill"),
    ({**ASK, "creator_platform_id": "她 的号"}, "bad_creator"),
    ({**ASK, "comments": ["3件"]}, "bad_comments"),
    ({**ASK, "item_id": "3000000000000000101"}, "extra_param"),
    ({**ASK, "creator_platform": "dy"}, "extra_param"),
])
def test_what_the_action_refuses(raw, code):
    with pytest.raises(platforms.ActionError) as e:
        platforms.check_action(raw)
    assert e.value.code == code


def test_the_reply_has_no_placeholder_of_its_own():
    action = platforms.check_action(ASK)
    assert platforms.reply_problems("收到", action) == [] and platforms.reply_fields(action) == {}
    assert platforms.reply_problems("", action)                                  # (she is answered)
    assert "能用的：没有" in " ".join(platforms.reply_problems("收到，寄样单 {寄样单号}", action))
    assert platforms.fill_reply("收到", action, {"return_order_no": RET_ORDER}) == ("收到", [])


# ── the preview (read only) ───────────────────────────────────────────────

def test_her_nickname_and_platform_come_off_her_sample_orders_and_nothing_is_written(node, cfg):
    node.rules(found())
    block = preview(cfg)
    assert block["verdict"] == "ready", texts(block)
    assert block["run"] == PLAN                                  # (her number as 聚水潭 has it, not as the draft wrote it)
    (samples,) = argvs(node, "samples")
    assert samples[1:] == ["samples", "--mine", "--status=WAITING_SEND,SENT,SIGNED", "--page-size=100",
                           f"--expect-uid={JST_UID}"]
    (made,) = argvs(node, "return-create")
    assert made[1:] == ["return-create", "--platform=DY", f"--daren={RET_NICK}", f"--no={RET_NO}", f"--lid={RET_WAYBILL}",
                        f"--comments={ASK['comments']}", f"--expect-uid={JST_UID}"]
    assert not any("--execute" in c["argv"] for c in node.calls())
    said = texts(block)
    assert f"「{RET_NICK}」（抖音，号码尾号 0815）" in said and "YP9900000102、YP9900000101" in said
    assert "3 件（寄出 3 件，已退回 0 件" in said and "跟进人是这台电脑的子账号" in said
    assert "别的达人" not in json.dumps(block, ensure_ascii=False) and "YP9900000103" not in said
    assert [f["label"] for f in block["facts"]] == ["达人", "还没退回", "执行时会做"]        # (on the card itself)
    will = next(f["value"] for f in block["facts"] if f["label"] == "执行时会做")
    assert RET_WAYBILL in will and "备注「3件：药盒帽蓝、贝雷帽黑」" in will and "只发一次" in will
    kept = json.dumps(block, ensure_ascii=False)
    assert JST_UID not in kept and RET_DAREN not in kept and "1000000000000077" not in kept and "测试运营" not in kept
    bot = platforms.check_block(block)                           # (what the bot keeps of it)
    assert bot["run"] == PLAN and bot["verdict"] == "ready"


def test_no_catalogue_is_needed_and_her_follower_may_be_another_account(node, cfg):
    node.rules(found(answer=ret_preview(belong="900002", left=None)))
    block = preview(cfg, {**ASK, "comments": ""}, cat=None)
    assert block["verdict"] == "ready", texts(block)
    said = texts(block)
    assert "跟进人是另一个子账号" in said and "聚水潭没给她还没退回的件数" in said and "不写备注" in said
    assert not any(a.startswith("--comments") for a in argvs(node, "return-create")[0])


@pytest.mark.parametrize("rules, verdict, words", [
    (found(orders=[ORDERS[2]]), "blocked", "没有号码尾号 0815 的达人"),
    (found(orders=[ORDERS[0], ret_sample_row("YP9900000104", platform="XHS", daren="D7003")]), "blocked",
     "对上了 2 位达人（抖音、小红书）"),
    (found(orders=[ORDERS[0], ret_sample_row("YP9900000104", daren="D7003")]), "blocked", "对上了 2 位达人"),
    # (2026-12-08: an offline record of her number goes by its nickname now, tests/test_prm_return_offline.py; one
    # without a nickname stops)
    (found(orders=[ret_sample_row(platform="SELF", nick="")]), "blocked", "线下（自建）达人，寄样单上没有她能用的昵称"),
    (found(orders=[ret_sample_row(waybill=RET_WAYBILL)]), "blocked",
     f"运单号 {RET_WAYBILL} 是我们寄给她的寄样单 YP9900000101 的运单号"),
    (found(orders=[ret_sample_row(nick="")]), "blocked", "没有她能用的昵称"),
    ([rule(["samples", "--mine"], jst_mine(*ORDERS)),
      rule(["return-create"], stderr=f"[USAGE] 公司达人库里找不到「{RET_NICK}」（号码 {RET_NO}）：什么都没发\n", exit=2)],
     "blocked", f"聚水潭的命令不建：公司达人库里找不到「{RET_NICK}」（号码 …0815）"),
    ([rule(["samples", "--mine"], jst_mine(*ORDERS)),
      rule(["return-create"], stderr=f"[USAGE] 「{RET_NICK}」对上了 2 位达人：加 --no 抖音号区分。什么都没发\n", exit=2)],
     "blocked", "对上了 2 位达人：加 --no"),
    (found(answer=ret_already(ret_row())), "blocked", f"已经有退样单了：{RET_ORDER}（退回中，{RET_NICK}，退回单号 {RET_WAYBILL}）"),
    (found(answer=ret_preview(left=0, sent=3, back=3)), "blocked", "没有还没退回的样品（寄出 3 件，已退回 3 件）"),
    ([rule(["samples", "--mine"], {}, exit=77, stderr="[NOT_LOGGED_IN] 聚水潭登录失效\n")], "login", "聚水潭的寄样单没读成"),
    ([rule(["samples", "--mine"], jst_mine(*ORDERS)),
      rule(["return-create"], stderr="[NOT_LOGGED_IN] 聚水潭登录失效\n", exit=77)], "login", "登录失效"),
    ([rule(["samples", "--mine"], jst_mine(*ORDERS)),
      rule(["return-create"], stderr="[USAGE] 没有 return-create 这个命令（--help 看清单）\n", exit=2)],
     "unavailable", "没有 return-create（要更新 jushuitan-engineering）"),
    ([rule(["samples", "--mine"], jst_mine(*ORDERS)),
      rule(["return-create"], stderr=f"[WRONG_ACCOUNT] 登录的是账号 900009，不是指定的 {JST_UID}\n", exit=79)],
     "wrong_account", "不是指定的 （这台电脑配的子账号）"),
], ids=["not-found", "two-platforms", "two-creators", "offline", "our-waybill", "no-nick", "cli-not-found",
        "cli-two", "already", "nothing-out", "samples-login", "cli-login", "old-cli", "wrong-account"])
def test_what_stops_the_preview(node, cfg, rules, verdict, words):
    node.rules(rules)
    block = preview(cfg)
    said = texts(block)
    assert block["verdict"] == verdict and words in said, said
    assert block["run"] == {} and not any("--execute" in c["argv"] for c in node.calls())
    assert JST_UID not in json.dumps(block, ensure_ascii=False)
    assert RET_NO.lower() not in " ".join(block["problems"]).lower()            # (her number by its last four only)
    if verdict == "blocked":
        assert platforms.check_block(block)["verdict"] == "blocked"


def test_without_the_cli_folder_nothing_runs(tmp_path, monkeypatch):
    node = FakeNode(tmp_path / "pc", monkeypatch)
    settings = node.settings()
    settings["platforms"].pop("jst")
    block = platforms.preview(ASK, platforms.config(settings), catalog=catalog())
    assert block["verdict"] == "unavailable" and node.calls() == []


# ── the execution ─────────────────────────────────────────────────────────

def execute(cfg, tmp_path, key=KEY, run=PLAN, raw=ASK):
    return platforms.execute(raw, cfg, plan=run, key=key, ledger=tmp_path / "ledger", catalog=None,
                             context={"packet_id": 3})


def test_approved_it_is_made_once_and_read_back_by_the_waybill(node, cfg, tmp_path):
    node.rules([rule(["return-create"], ret_done(), execute=True), rule(["returns"], ret_list(ret_row()))])
    out = execute(cfg, tmp_path)
    assert out["outcome"] == "VERIFIED_SUCCESS", out
    assert out["created"] == {"return_order_no": RET_ORDER, "return_status": "退回中"}
    (made,) = argvs(node, "--execute")
    assert made[1:] == ["return-create", "--platform=DY", f"--daren={RET_NICK}", f"--no={RET_NO}", f"--lid={RET_WAYBILL}",
                        f"--comments={ASK['comments']}", f"--expect-uid={JST_UID}", "--execute"]
    calls = [c["argv"][1] for c in node.calls()]
    assert calls == ["return-create", "returns"]                                 # (write, then read)
    assert argvs(node, "returns")[0][1:] == ["returns", f"--lid={RET_WAYBILL}", f"--expect-uid={JST_UID}"]
    kept = json.dumps(out, ensure_ascii=False)
    assert JST_UID not in kept and "1000000000000077" not in kept
    assert platforms.check_record(out)["created"] == {"return_order_no": RET_ORDER, "return_status": "退回中"}
    again = execute(cfg, tmp_path)                                               # (the same approval: never again)
    assert again["outcome"] == "ALREADY_RUN" and len(argvs(node, "--execute")) == 1
    ledger = json.loads((tmp_path / "ledger" / f"{KEY}.json").read_text(encoding="utf-8"))
    assert ledger["record"]["created"]["return_order_no"] == RET_ORDER and ledger["run"] == PLAN


def test_a_waybill_with_her_return_already_is_nothing_to_do_and_with_another_creators_is_not_made(node, cfg, tmp_path):
    node.rules([rule(["return-create"], ret_already(ret_row(no=RET_NO.lower())), execute=True),
                rule(["returns"], ret_list(ret_row()))])
    out = execute(cfg, tmp_path)
    assert out["outcome"] == "VERIFIED_SUCCESS" and out["steps"][0]["outcome"] == "NO_CHANGE_NEEDED"
    assert out["created"]["return_order_no"] == RET_ORDER
    node.rules([rule(["return-create"], ret_already(ret_row(no="someone_else_02", nick="别的达人")), execute=True)])
    out = execute(cfg, tmp_path, key="f" * 32)
    assert out["outcome"] == "STATE_CONFLICT" and "别的达人的退样单" in " ".join(out["problems"])
    assert len(argvs(node, "returns")) == 1                                      # (nothing written: not read back)


@pytest.mark.parametrize("answer, back, outcome, words", [
    (ret_done("INDETERMINATE"), ret_list(ret_row()), "VERIFIED_SUCCESS", "算建好了"),
    (ret_done("ACCEPTED_UNVERIFIED"), ret_list(ret_row()), "VERIFIED_SUCCESS", "算建好了"),
    (ret_done("INDETERMINATE"), ret_list(), "INDETERMINATE", "读回的列表里还没有她的退样单；不要再建"),
    (ret_done("ACCEPTED_UNVERIFIED"), None, "ACCEPTED_UNVERIFIED", f"平台回了单号 {RET_ORDER}，但"),
    (ret_done("INDETERMINATE"), ret_list(ret_row(no="someone_else_02")), "INDETERMINATE", "还没有她的退样单"),
], ids=["no-answer-found", "unconfirmed-found", "no-answer-not-found", "unconfirmed-unread", "another-creators"])
def test_a_create_the_cli_could_not_confirm_is_settled_by_the_read_back_or_never_made_again(
        node, cfg, tmp_path, answer, back, outcome, words):
    node.rules([rule(["return-create"], answer, execute=True, exit=1),
                rule(["returns"], back) if back is not None else rule(["returns"], {}, exit=1, stderr="[FAILED] 读不了\n")])
    out = execute(cfg, tmp_path)
    assert out["outcome"] == outcome, out
    said = " ".join([*out["problems"], *(f["value"] for s in out["steps"] for f in s["facts"])])
    assert words in said, said
    assert len(argvs(node, "--execute")) == 1 and len(argvs(node, "returns")) == 1
    if outcome == "ACCEPTED_UNVERIFIED":
        assert out["created"]["return_order_no"] == RET_ORDER


@pytest.mark.parametrize("stderr, exit, outcome, reads", [
    ("[REFUSED] /api/market/daren/sampleOrder/return/sampleReturnOrderSave 被平台拒绝：参数错误（code 500）\n", 1, "FAILED", 0),
    ("[RISK] 被限流：停下\n", 76, "FAILED", 0),
    ("[FAILED] TypeError: x is undefined\n    at run (returns.mjs:150)\n", 1, "INDETERMINATE", 1),
], ids=["refused", "risk", "a-bug"])
def test_a_create_without_an_answer(node, cfg, tmp_path, stderr, exit, outcome, reads):
    node.rules([rule(["return-create"], stderr=stderr, exit=exit, execute=True), rule(["returns"], ret_list())])
    out = execute(cfg, tmp_path)
    assert out["outcome"] == outcome and len(argvs(node, "returns")) == reads
    assert out["problems"]


@pytest.mark.parametrize("run", [
    {**PLAN, "account": "someone_else_02"}, {**PLAN, "platform": "SELF"}, {**PLAN, "nick": "测试\n达人"},
    {**PLAN, "nick": ""}, {**PLAN, "steps": ["create", "audit"]}, {k: v for k, v in PLAN.items() if k != "nick"},
])
def test_an_approval_is_held_to_its_preview(run):
    with pytest.raises(platforms.ActionError):
        platforms.check_plan(platforms.check_action(ASK), run)
    assert platforms.check_plan(platforms.check_action(ASK), PLAN) == PLAN


def test_the_worker_side_runs_on_the_macs_python_3_9():
    """The action, its approval and its record on macOS's /usr/bin/python3 (a Mac worker loads platforms.py by path)."""
    if not Path("/usr/bin/python3").exists():
        pytest.skip("no /usr/bin/python3")
    script = (
        "import importlib.util\n"
        f"spec = importlib.util.spec_from_file_location('p', {str(ROOT / 'src/prm/platforms.py')!a})\n"
        "p = importlib.util.module_from_spec(spec); spec.loader.exec_module(p)\n"
        f"a = p.check_action({{'action': 'jst.return_order', 'creator_platform_id': {RET_NO!a}, "
        f"'waybills': ['sf 0000 0000 00123'], 'comments': '\\u0033\\u4ef6'}})\n"
        f"r = p.record('VERIFIED_SUCCESS'); r['created'] = {{'return_order_no': {RET_ORDER!a}, 'return_status': 'x'}}\n"
        f"print(a['waybills'][0], p.check_plan(a, {PLAN!a})['platform'], p.check_record(r)['created']['return_order_no'])\n")
    out = __import__("subprocess").run(["/usr/bin/python3", "-c", script], capture_output=True, text=True, timeout=60)
    assert out.returncode == 0, out.stderr
    assert out.stdout.split() == [RET_WAYBILL, "DY", RET_ORDER]


# ── the bot (src/prm/service.py) ──────────────────────────────────────────

from test_prm_platform_flow import approve, bot, clock, drafted, mac_runs, record  # noqa: E402,F401
from src.prm.service import event_out  # noqa: E402
from src.prm.wechat_review import WechatReview  # noqa: E402


def her_block(run=PLAN, verdict="ready"):
    action = platforms.check_action(ASK)
    return {"version": 1, "action": action, "verdict": verdict, "problems": [] if verdict == "ready" else ["拦下了"],
            "facts": [{"label": "执行时会做", "value": "在聚水潭「退样管理」给「测试退样达人」建一张退样单"}],
            "steps": [], "run": run if verdict == "ready" else {}, "catalog": None, "previewed_at": 2.0}


def test_the_bot_announces_it(bot):  # noqa: F811
    assert platforms.RETURN_FEATURE in bot.relay.features and platforms.RETURN_FEATURE == "jst.return_order:1"


def test_approved_and_verified_her_reply_goes_and_the_deal_says_the_return_order(bot):  # noqa: F811
    packet = drafted(bot, preview=her_block(), reply="收到")
    assert packet["status"] == "pending" and packet["tool"] == "jst.return_order"
    card = bot.prm.snapshot()["pending"][0]["platform"]
    assert card["label"] == "聚水潭 · 退样单（达人寄回样品）" and card["can_execute"] and card["placeholders"] == []
    assert "建一张退样单" in card["effect"] and {"label": "她寄回的运单号", "value": RET_WAYBILL} in card["params"]
    job = mac_runs(bot, approve(bot, packet), record(return_order_no=RET_ORDER, return_status="退回中"))
    assert job["meta"]["run"] == PLAN and job["meta"]["action"]["waybills"] == [RET_WAYBILL]
    done = bot.prm.store.packet(packet["id"])
    assert done["status"] == "approved" and done["final_text"] == "收到"
    [event] = bot.prm.store.events(packet["deal_id"], limit=None, kinds=("platform_result",))
    assert event_out(event)["name"] == f"平台动作结果：聚水潭退样单 {RET_ORDER}（退回中）"
    told = WechatReview._done({"tool": "jst.return_order"}, done["platform"]["execution"])
    assert told == f"聚水潭 · 退样单（达人寄回样品）（平台核验成功；退样单号 {RET_ORDER}；状态 退回中）"


def test_a_return_not_known_to_be_made_is_red_and_says_to_look_first(bot):  # noqa: F811
    packet = drafted(bot, preview=her_block(), reply="收到")
    rec = record("INDETERMINATE")
    rec["problems"] = [f"按退回单号 {RET_WAYBILL} 读回的列表里还没有她的退样单；不要再建，到聚水潭「退样管理」按单号查"]
    rec["steps"] = [{"name": "create", "label": "聚水潭 · 建退样单", "execute": True, "outcome": "INDETERMINATE"}]
    mac_runs(bot, approve(bot, packet), rec)
    red = bot.prm.store.packet(packet["id"])
    assert red["status"] == "failed" and red["error"].startswith("退样单可能已经建了（INDETERMINATE")
    assert "不要再建一张" in red["error"] and RET_WAYBILL in red["error"] and bot.texts == []


def test_a_return_refused_says_it_was_not_made(bot):  # noqa: F811
    packet = drafted(bot, preview=her_block(), reply="收到")
    rec = record("FAILED")
    rec["problems"] = ["这个退回单号已经有别的达人的退样单了"]
    rec["steps"] = [{"name": "create", "label": "聚水潭 · 建退样单", "execute": True, "outcome": "FAILED"}]
    mac_runs(bot, approve(bot, packet), rec)
    red = bot.prm.store.packet(packet["id"])
    assert red["status"] == "failed" and red["error"].startswith("退样单没有建（FAILED")
    assert "手动建" in red["error"] and "别的达人的退样单" in red["error"]


def test_a_blocked_preview_cannot_be_approved(bot):  # noqa: F811
    packet = drafted(bot, preview=her_block(verdict="blocked"), reply="收到")
    out = bot.prm.decide(packet["id"], "execute")
    assert not out["ok"] and "预览没通过" in out["error"]
