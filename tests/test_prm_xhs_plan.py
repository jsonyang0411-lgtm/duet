"""小红书 口令 (2026-11-20): xhs.direct_plan with ``items_from`` "samples" — the model names only her 小红书号, the Mac's
preview picks her products by her 聚水潭 sample orders (their 商品编码 → the 小红书 catalogue's SKU code), finds her
buyer and whether a running plan designates her already (by the buyer's user id), and the execution makes one plan of
them all and reads its 口令 back (or only reads the 口令 of the plan she has).  Against a fake ``node``
(tests/platform_fakes.py); every name, number, id, code and 口令 is invented."""

import json
import os
import sys
from pathlib import Path

import pytest

from src.prm import platforms

from platform_fakes import (
    DRY_STDERR, JST_UID, XHS_BUYER, XHS_CODE, XHS_CODE2, XHS_CODE3, XHS_GROUP, XHS_GROUP2, XHS_INVITE, XHS_ITEM,
    XHS_ITEM2, XHS_ITEM3, XHS_NO, FakeNode, jst_mine, rule, xhs_buyers, xhs_catalog, xhs_group_row, xhs_group_view,
    xhs_groups, xhs_plan_made, xhs_sample_row,
)

ROOT = Path(__file__).resolve().parents[1]
KEY = "b" * 32
ASK = {"action": "xhs.direct_plan", "creator_platform_id": XHS_NO, "items_from": "samples"}
NAME = "测试买手 2款 定向25%"
# Her orders: one signed for (code 1), one sent (code 2 and code 1 again), one cancelled (code 3: never counted), and
# another creator's order of a code not in the catalogue (never hers)
ORDERS = [xhs_sample_row("YP9900000001", "SIGNED", (XHS_CODE, "咖啡色")),
          xhs_sample_row("YP9900000002", "SENT", (XHS_CODE2, "黑色"), (XHS_CODE, "咖啡色")),
          xhs_sample_row("YP9900000003", "DELETED", (XHS_CODE3, "黑色")),
          xhs_sample_row("YP9900000004", "SENT", ("Z0000000000A-F", "红色"), no="someone_else_01")]


@pytest.fixture
def node(tmp_path, monkeypatch):
    monkeypatch.setattr(platforms, "PLAN_SAMPLES_GAP_SEC", 0)
    monkeypatch.setattr(platforms, "PLAN_SAMPLES_EMPTY_SEC", 0)
    return FakeNode(tmp_path / "mac", monkeypatch)


@pytest.fixture
def cfg(node):
    return platforms.config(node.settings(jst_expect_uid=JST_UID))


def argvs(node, *needles):
    return [c["argv"] for c in node.calls() if all(n in c["argv"] for n in needles)]


def found(orders=ORDERS, groups=(), group_views=(), dry=True):
    """The read-only answers of a preview: her orders, her buyer, the shop's plans (raw rows), plan groups."""
    rules = [*group_views,
             rule(["samples", "--mine"], jst_mine(*orders)),
             rule([f"--find-buyer={XHS_NO}", "--raw"], xhs_buyers((XHS_BUYER, "测试买手"))),
             rule(["direct-plans", "--all", "--raw"], xhs_groups(*groups))]
    if dry:
        rules.append(rule(["tools/dry-execute.mjs", "direct-plan"], xhs_plan_made(NAME, [XHS_ITEM, XHS_ITEM2], "INDETERMINATE"),
                          stderr=DRY_STDERR))
    return rules


def preview(cfg, raw=ASK, **context):
    return platforms.preview(raw, cfg, catalog=xhs_catalog(), context={"party_id": 7, **context})


def texts(block) -> str:
    return " ".join([*block["problems"], *(f["value"] for f in block["facts"]),
                     *(p for s in block["steps"] for p in s["problems"])])


# ── the action ────────────────────────────────────────────────────────────

def test_the_shape_names_only_her_xiaohongshu_number_and_the_rate_is_the_standard():
    assert platforms.check_action(ASK) == {"action": "xhs.direct_plan", "creator_platform_id": XHS_NO,
                                           "items_from": "samples", "commission_rate": "25"}
    assert platforms.check_action(ASK, limits={"max_commission_rate": 20})["commission_rate"] == "20"   # (a Mac's lower cap)
    # 2026-12-16: the cap is 30, the standard (the rate when none is named) stays 25; 30 only when written
    assert platforms.check_action({**ASK, "commission_rate": 30})["commission_rate"] == "30"
    assert platforms.check_action(ASK, limits={"standard_commission_rate": 28})["commission_rate"] == "28"
    assert platforms.check_action(ASK, limits={"standard_commission_rate": 40})["commission_rate"] == "30"
    assert platforms.check_action(ASK, limits={"max_commission_rate": 20, "standard_commission_rate": 28})[
        "commission_rate"] == "20"
    assert platforms.check_action({**ASK, "commission_rate": 22.5})["commission_rate"] == "22.5"
    assert platforms.plan_from_samples(platforms.check_action(ASK))
    assert not platforms.plan_from_samples({"action": "xhs.direct_plan", "item_id": XHS_ITEM})
    out = platforms.check_action(ASK)
    assert platforms.check_action(out) == out and platforms.check_action(out, limits=platforms.FORM_LIMITS) == out


@pytest.mark.parametrize("raw, code", [
    ({**ASK, "item_id": XHS_ITEM}, "bad_items"),                                # the products are the system's to pick
    ({**ASK, "creator_platform_id": XHS_BUYER}, "bad_creator"),                 # a userId: her orders say her 小红书号
    ({**ASK, "creator_platform_id": "她 的号"}, "bad_creator"),
    ({**ASK, "items_from": "sample"}, "bad_items_from"),
    ({**ASK, "commission_rate": 31}, "over_limit"),
    ({k: v for k, v in ASK.items() if k != "creator_platform_id"}, "missing_param"),
    ({**ASK, "sku_prices": []}, "extra_param"),
])
def test_what_the_shape_refuses(raw, code):
    with pytest.raises(platforms.ActionError) as e:
        platforms.check_action(raw)
    assert e.value.code == code


def test_an_older_worker_or_bot_refuses_the_shape_whole():
    """A worker or bot from before it knew no ``items_from``: its check refuses the action (nothing half done)."""
    old = dict(platforms.ACTIONS["xhs.direct_plan"], optional=())
    actions = {**platforms.ACTIONS, "xhs.direct_plan": old}
    saved = platforms.ACTIONS
    try:
        platforms.ACTIONS = actions
        with pytest.raises(platforms.ActionError) as e:
            platforms.check_action(ASK)
    finally:
        platforms.ACTIONS = saved
    assert e.value.code == "extra_param" and "items_from" in str(e.value)


def test_the_reply_says_the_code_and_only_this_shape_may():
    action = platforms.check_action(ASK)
    assert platforms.reply_problems("老师，口令是 {口令}，{款数} 款都加进去了～", action) == []
    assert "{口令}" in " ".join(platforms.reply_problems("老师，{款数} 款都加进去了～", action))
    assert platforms.reply_problems("", action)                                  # (never a quiet one)
    old = platforms.check_action({"action": "xhs.direct_plan", "item_id": XHS_ITEM, "creator_platform_id": XHS_NO,
                                  "commission_rate": 25})
    assert platforms.reply_problems("", old) == []                               # (the chain's step, as before)
    assert "{口令}" in " ".join(platforms.reply_problems("口令是 {口令}", old))
    assert list(platforms.reply_fields(old)) == ["{计划名}", "{计划ID}"]
    text, missing = platforms.fill_reply("老师，口令是 {口令}，{款数} 款都加进去了～", action,
                                         {"invite_code": XHS_INVITE, "item_count": "2"})
    assert text == f"老师，口令是 {XHS_INVITE}，2 款都加进去了～" and missing == []
    assert platforms.fill_reply("口令是 {口令}", action, {})[1] == ["{口令}"]


@pytest.mark.parametrize("nick, taken, want", [
    ("测试买手", (), "测试买手 2款 定向25%"),
    ("测试买手", ("测试买手 2款 定向25%",), "测试买手 2款 定向25% 2"),
    ("一个非常非常非常非常非常非常非常非常长的测试昵称呀", (), "一个非常非常非常非常非常非常非常非常长的测试昵称呀 2款 定向25%"),
    ("  -\n ", (), "达人合作7-x"),
    ("测😀试" * 12, (), "测😀试" * 6 + "测 2款 定向25%"),                      # (an emoji is 2 units)
])
def test_the_plan_name_is_the_shops(nick, taken, want):
    name = platforms.sampled_plan_name(nick, 2, "25", taken, fallback="达人合作7-x")
    assert name == want and len(name.encode("utf-16-le")) // 2 <= platforms.PLAN_NAME_MAX


# ── the preview (read only) ───────────────────────────────────────────────

def test_a_new_plan_of_every_product_she_was_sent(node, cfg):
    node.rules(found(groups=[xhs_group_row(XHS_GROUP2, "别的达人 1款 定向25%", 2, ["5e9a8b7c6d5e4f3a2b1c0aaa"], [XHS_ITEM]),
                             xhs_group_row("6b0000000000000000000c09", "她的旧计划", 3, [XHS_BUYER], [XHS_ITEM])]))
    block = preview(cfg)
    assert block["verdict"] == "ready", block
    assert block["run"] == {"steps": ["create", "code"], "buyer_id": XHS_BUYER, "name": NAME,
                            "items": [{"item_id": XHS_ITEM, "rate": "25"}, {"item_id": XHS_ITEM2, "rate": "25"}]}
    (jst,) = argvs(node, "samples")
    assert jst[1:] == ["samples", "--mine", "--status=WAITING_SEND,SENT,SIGNED", "--page-size=100",
                       f"--expect-uid={JST_UID}"]
    (dry,) = argvs(node, "tools/dry-execute.mjs")
    assert f"--item={XHS_ITEM}:25,{XHS_ITEM2}:25" in dry and f"--name={NAME}" in dry and "--long-term" in dry
    assert not any("--execute" in c["argv"] for c in node.calls())
    said = texts(block)
    assert "新建「测试买手 2款 定向25%」" in said and "测试羊毛贝雷帽" in said and "测试小众药盒帽" in said
    assert "YP9900000001" in said and "YP9900000003" not in said and "someone_else" not in said
    assert XHS_INVITE not in json.dumps(block, ensure_ascii=False)             # (no plan's 口令, no buyers' list kept)
    assert "测试买手" not in next(s["raw"] for s in block["steps"] if s["name"] == "plans")
    sheet = block["plan_sheet"]
    assert sheet["mode"] == "create" and sheet["tail"] == "0427" and [r["item_id"] for r in sheet["rows"]] == [XHS_ITEM, XHS_ITEM2]
    assert sheet["rows"][0]["codes"][0] == {"code": XHS_CODE, "colour": "咖啡色", "order": "YP9900000001", "sku_name": "咖啡色"}
    bot = platforms.check_block(block)                                          # (what the bot keeps of it)
    assert bot["run"] == block["run"] and "plan_sheet" not in bot


def test_a_running_plan_with_all_her_products_is_only_its_code(node, cfg):
    node.rules(found(groups=[xhs_group_row(XHS_GROUP, "她的计划 3款", 2, [XHS_BUYER], [XHS_ITEM, XHS_ITEM2, XHS_ITEM3])],
                     group_views=[rule([f"--group-id={XHS_GROUP}"], xhs_group_view(XHS_GROUP, "她的计划 3款", 2,
                                                                                   [XHS_ITEM, XHS_ITEM2, XHS_ITEM3]))]))
    block = preview(cfg)
    assert block["verdict"] == "ready", block
    assert block["run"] == {"steps": ["code"], "group_id": XHS_GROUP, "buyer_id": XHS_BUYER, "name": "她的计划 3款",
                            "items": [{"item_id": XHS_ITEM, "rate": "25"}, {"item_id": XHS_ITEM2, "rate": "25"}]}
    assert not argvs(node, "tools/dry-execute.mjs") and not argvs(node, "--raw", f"--group-id={XHS_GROUP}")
    assert "不新建，执行时只读出它的口令" in texts(block) and block["plan_sheet"]["mode"] == "code"
    assert platforms.check_block(block)["run"]["group_id"] == XHS_GROUP


def plan_lacking(item_status):
    return found(groups=[xhs_group_row(XHS_GROUP, "她的计划 1款", 1, [XHS_BUYER], [XHS_ITEM])],
                 group_views=[rule([f"--group-id={XHS_GROUP}"], xhs_group_view(XHS_GROUP, "她的计划 1款", 1,
                                                                               [XHS_ITEM, (XHS_ITEM2, item_status)]))])


@pytest.mark.parametrize("rules, verdict, words", [
    (found(orders=[]), "blocked", "没有小红书号尾号 0427 的小红书寄样单"),
    (found(orders=[xhs_sample_row("YP9900000005", "WAITING_SEND", (XHS_CODE, "咖啡色"))]), "blocked", "都还没发出"),
    (found(orders=[xhs_sample_row("YP9900000005", "WAITING_SEND", (XHS_CODE, "咖啡色"), waybill="SF0000000001"),
                   xhs_sample_row("YP9900000006", "SIGNED", ("Z9990199999Q-F", "白色"))]), "blocked", "在小红书商品目录里找不到"),
    (found(orders=[xhs_sample_row("YP9900000007", "SENT", (XHS_CODE, "咖啡色"), reject="驳回")]), "blocked", "都还没发出"),
    (plan_lacking(4), "blocked", "少了她寄样拿过的 1 款：测试小众药盒帽"),        # (a removed row is not in the plan)
    ([rule(["samples", "--mine"], {}, exit=77, stderr="[NOT_LOGGED_IN] 登录失效\n")], "login", "聚水潭的寄样单没读成"),
    ([rule(["samples", "--mine"], jst_mine(others=0))], "error", "列表是空的"),
    (found()[:2] + [rule(["direct-plans", "--all", "--raw"], xhs_groups(complete=False))], "error", "没读完整"),
], ids=["no-orders", "not-sent", "unknown-code", "rejected", "plan-lacks", "jst-login", "jst-empty", "list-partial"])
def test_what_stops_the_preview(node, cfg, rules, verdict, words):
    node.rules(rules)
    block = preview(cfg)
    assert block["verdict"] == verdict and words in texts(block), texts(block)
    assert block["run"] == {} or verdict != "ready"
    assert not argvs(node, "tools/dry-execute.mjs") and not any("--execute" in c["argv"] for c in node.calls())


def test_a_code_two_products_share_or_two_buyers_stop_it(node, cfg):
    cat = xhs_catalog()
    cat["platforms"]["xhs"]["items"][2]["skus"][0]["code"] = XHS_CODE2       # (a 渠道商品, say, with the same code)
    node.rules(found())
    block = platforms.preview(ASK, cfg, catalog=cat, context={"party_id": 7})
    assert block["verdict"] == "blocked" and "对上小红书的 2 个商品" in texts(block)
    node.rules([rule(["samples", "--mine"], jst_mine(*ORDERS)),
                rule([f"--find-buyer={XHS_NO}"], xhs_buyers((XHS_BUYER, "测试买手"), ("5e9a8b7c6d5e4f3a2b1c0d9f", "测试买手2")))])
    block = preview(cfg)
    assert block["verdict"] == "blocked" and "不能确定是哪一位" in texts(block) and not argvs(node, "--all")


def test_her_orders_are_read_on_the_next_pages_and_an_empty_first_page_is_asked_again(node, cfg):
    node.rules([rule(["samples", "--mine", "--page=2"], jst_mine(ORDERS[1])),
                rule(["samples", "--mine"], jst_mine(ORDERS[0], has_next=True)),
                *found()[1:]])
    block = preview(cfg)
    assert block["verdict"] == "ready" and len(block["run"]["items"]) == 2
    assert [a[-1] for a in argvs(node, "samples")] == [f"--expect-uid={JST_UID}", "--page=2"]


# ── the execution ─────────────────────────────────────────────────────────

RUN = {"steps": ["create", "code"], "buyer_id": XHS_BUYER, "name": NAME,
       "items": [{"item_id": XHS_ITEM, "rate": "25"}, {"item_id": XHS_ITEM2, "rate": "25"}]}


def execute(cfg, tmp_path, run=RUN, key=KEY):
    return platforms.execute(ASK, cfg, plan=run, key=key, ledger=tmp_path / "ledger", catalog=xhs_catalog(),
                             context={"packet_id": 3})


def made(group_items=(XHS_ITEM, XHS_ITEM2), code=XHS_INVITE, buyers=(XHS_BUYER,), groups=()):
    return [rule([f"--group-id={XHS_GROUP}", "--raw"],
                 xhs_group_view(XHS_GROUP, NAME, 2, list(group_items), raw=True, code=code, buyers=buyers)),
            rule(["direct-plans", "--all", "--raw"], xhs_groups(*groups)),
            rule(["direct-plan", "--action=create"], xhs_plan_made(NAME, list(group_items)), execute=True)]


def test_approved_one_plan_with_every_product_then_its_code(node, cfg, tmp_path):
    node.rules(made())
    out = execute(cfg, tmp_path)
    assert out["outcome"] == "VERIFIED_SUCCESS", out
    assert out["created"]["invite_code"] == XHS_INVITE and out["created"]["item_count"] == "2"
    assert out["created"]["group_id"] == XHS_GROUP
    (create,) = argvs(node, "--execute")
    assert f"--item={XHS_ITEM}:25,{XHS_ITEM2}:25" in create and f"--buyer-id={XHS_BUYER}" in create
    calls = [c["argv"] for c in node.calls()]
    assert "--all" in calls[0] and "--execute" in calls[1] and f"--group-id={XHS_GROUP}" in calls[2]   # (read, write, read)
    assert XHS_INVITE not in json.dumps([s["raw"] for s in out["steps"]], ensure_ascii=False)
    ledger = (tmp_path / "ledger" / f"{KEY}.json").read_text(encoding="utf-8")
    assert XHS_INVITE not in ledger and platforms.CODE_KEPT in ledger
    kept = platforms.check_record(out)
    assert kept["created"]["invite_code"] == XHS_INVITE and kept["created"]["item_count"] == "2"


def test_a_plan_of_hers_made_since_the_preview_is_never_made_twice(node, cfg, tmp_path):
    node.rules(made(groups=[xhs_group_row(XHS_GROUP2, "运营手建的", 2, [XHS_BUYER], [XHS_ITEM])]))
    out = execute(cfg, tmp_path)
    assert out["outcome"] == "NOT_RUN" and "已经有在跑的定向计划「运营手建的」" in " ".join(out["problems"])
    assert not argvs(node, "--execute")
    node.rules([rule(["direct-plans", "--all", "--raw"], {}, exit=77, stderr="[NOT_LOGGED_IN]\n")])
    out = execute(cfg, tmp_path, key="c" * 32)
    assert out["outcome"] == "NOT_RUN" and "平台没有动" in " ".join(out["problems"]) and not argvs(node, "--execute")


@pytest.mark.parametrize("rules, words", [
    (made(code=None), "平台没给这个计划的口令"),
    (made(buyers=("5e9a8b7c6d5e4f3a2b1c0aaa",)), "买手里没有她"),
], ids=["no-code", "not-her"])
def test_a_plan_made_without_its_code_read_is_partial_and_keeps_its_id(node, cfg, tmp_path, rules, words):
    node.rules(rules)
    out = execute(cfg, tmp_path)
    assert out["outcome"] == "PARTIAL" and out["created"]["group_id"] == XHS_GROUP and "invite_code" not in out["created"]
    assert words in " ".join(p for s in out["steps"] for p in s["problems"])
    assert len(argvs(node, "--execute")) == 1


def test_the_code_of_her_running_plan_writes_nothing(node, cfg, tmp_path):
    run = {"steps": ["code"], "group_id": XHS_GROUP, "buyer_id": XHS_BUYER, "name": "她的计划 3款",
           "items": [{"item_id": XHS_ITEM, "rate": "25"}, {"item_id": XHS_ITEM2}]}
    node.rules(made(group_items=(XHS_ITEM, XHS_ITEM2, XHS_ITEM3)))
    out = execute(cfg, tmp_path, run=run)
    assert out["outcome"] == "VERIFIED_SUCCESS" and out["created"]["invite_code"] == XHS_INVITE
    assert out["created"]["plan_name"] == NAME and out["created"]["item_count"] == "2"
    assert not argvs(node, "--execute") and not argvs(node, "--all")
    node.rules(made(group_items=(XHS_ITEM,)))                                   # (a product taken out since)
    out = execute(cfg, tmp_path, run=run, key="d" * 32)
    assert out["outcome"] == "FAILED" and "计划里少了她的 1 款" in " ".join(p for s in out["steps"] for p in s["problems"])


def test_an_approval_is_held_to_its_shape():
    action = platforms.check_action(ASK)
    with pytest.raises(platforms.ActionError):
        platforms.check_plan(action, {"steps": ["create"], "buyer_id": XHS_BUYER, "name": NAME})
    with pytest.raises(platforms.ActionError):              # (a rate the action does not say)
        platforms.check_plan(action, {**RUN, "items": [{"item_id": XHS_ITEM, "rate": "30"}]})
    with pytest.raises(platforms.ActionError):              # (the code of a plan needs its id)
        platforms.check_plan(action, {**RUN, "steps": ["code"]})
    old = platforms.check_action({"action": "xhs.direct_plan", "item_id": XHS_ITEM, "creator_platform_id": XHS_NO,
                                  "commission_rate": 25})
    with pytest.raises(platforms.ActionError):
        platforms.check_plan(old, RUN)
    assert platforms.check_plan(action, RUN) == RUN


def test_the_worker_side_runs_on_the_macs_python_3_9(tmp_path):
    """The shape, its name and its approval on macOS's /usr/bin/python3 (the Mac worker loads platforms.py by path)."""
    if not Path("/usr/bin/python3").exists():
        pytest.skip("no /usr/bin/python3")
    script = (
        "import importlib.util, sys\n"
        f"spec = importlib.util.spec_from_file_location('p', {str(ROOT / 'src/prm/platforms.py')!a})\n"
        "p = importlib.util.module_from_spec(spec); spec.loader.exec_module(p)\n"
        f"a = p.check_action({{'action': 'xhs.direct_plan', 'creator_platform_id': {XHS_NO!a}, 'items_from': 'samples'}})\n"
        f"print(a['commission_rate'], p.sampled_plan_name('\\u6d4b\\u8bd5', 2, '25'), "
        f"p.check_plan(a, {RUN!a})['steps'], p.fill_reply('{{\\u53e3\\u4ee4}}', a, {{'invite_code': 'Ab12'}})[0])\n")
    out = __import__("subprocess").run(["/usr/bin/python3", "-c", script], capture_output=True, text=True, timeout=60)
    assert out.returncode == 0, out.stderr
    assert out.stdout.split() == ["25", "测试", "2款", "定向25%", "['create',", "'code']", "Ab12"]


# ── the bot (src/prm/service.py) ──────────────────────────────────────────

from test_prm_platform_flow import (SAMPLE, approve, bot, block, clock, drafted, mac_runs,  # noqa: E402,F401
                                    record, system_jobs)

REPLY = "老师，口令是 {口令}，{款数} 款都加进去了～"
CODE_RUN = {"steps": ["code"], "group_id": XHS_GROUP, "buyer_id": XHS_BUYER, "name": "她的计划 3款",
            "items": [{"item_id": XHS_ITEM, "rate": "25"}, {"item_id": XHS_ITEM2, "rate": "25"}]}


def test_the_bot_fills_the_code_into_the_reply_and_lists_its_placeholders(bot):  # noqa: F811
    packet = drafted(bot, preview=block(ASK, run=CODE_RUN), reply=REPLY)
    assert packet["status"] == "pending"
    shown = bot.prm.snapshot()["pending"][0]["platform"]
    assert [p["name"] for p in shown["placeholders"]] == ["{计划名}", "{计划ID}", "{口令}", "{款数}"]
    mac_runs(bot, approve(bot, packet), record(invite_code=XHS_INVITE, item_count="2", group_id=XHS_GROUP))
    done = bot.prm.store.packet(packet["id"])
    assert done["status"] == "approved" and done["final_text"] == f"老师，口令是 {XHS_INVITE}，2 款都加进去了～"


def test_a_plan_made_without_its_code_says_which_and_the_code_of_it_is_not_stopped(bot):  # noqa: F811
    first = drafted(bot, preview=block(ASK, run=RUN), reply=REPLY)
    mac_runs(bot, approve(bot, first), record("PARTIAL", group_id=XHS_GROUP, plan_name=NAME))
    red = bot.prm.store.packet(first["id"])
    assert red["status"] == "failed" and f"定向计划已经建好（「{NAME}」，计划 ID {XHS_GROUP}）" in red["error"]
    assert "不要再建一个" in red["error"]
    again = drafted(bot, preview=block(ASK, run=RUN), reply=REPLY)              # another create for her: checked first
    out = bot.prm.decide(again["id"], "execute")
    assert not out["ok"] and "结果不确定" in out["error"]
    code = drafted(bot, preview=block(ASK, run={**CODE_RUN, "name": NAME}), reply=REPLY)   # its code: nothing written
    assert bot.prm.decide(code["id"], "execute")["ok"]


def test_the_code_of_her_plan_not_read_says_nothing_was_written(bot):  # noqa: F811
    packet = drafted(bot, preview=block(ASK, run=CODE_RUN), reply=REPLY)
    rec = record("FAILED")
    rec["problems"] = ["这个定向计划指定的买手里没有她"]
    mac_runs(bot, approve(bot, packet), rec)
    red = bot.prm.store.packet(packet["id"])
    assert red["status"] == "failed" and red["error"].startswith("她已有的定向计划的口令没读到（FAILED：这个定向计划指定的买手里没有她）")
    assert "平台上什么都没写" in red["error"] and "重新预览" in red["error"]



# ── 小红书 is out of the 专属佣金 chain (2026-11-20) ────────────────────────
# One plan per creator, made when she asks for her 口令 (the shape above): a 小红书 sample order signed for asks for no
# per-product 开专属佣金 step, a verified plan asks for no next one, and what a bot from before left of such steps goes
# quietly at start-up.  抖音's chain is tests/test_prm_platform_flow.py's and tests/test_prm_channel_link_chain.py's.

XHS_ORDER = {**SAMPLE, "shop": "xhs", "item_id": XHS_ITEM, "skus": [{"sku_id": "a" * 24, "qty": 1}],
             "creator_platform": "xhs"}


def xhs_order(bot, clock):  # noqa: F811
    """A 小红书 sample order drafted, approved and verified, its reply sent."""
    order = drafted(bot, preview=block(XHS_ORDER, run={"steps": ["create"]}), reply="寄样单建好啦")
    bot.prm.store.token_for(order["party_id"], "phone", "手机", "13900001111", clock.now)
    mac_runs(bot, approve(bot, order), record(sample_order_no="YP9900000001"))
    bot.prm.send_approved()
    return order


def notices(bot, deal_id):  # noqa: F811
    return {n["key"] for n in bot.prm.store.deal(deal_id)["notices"]}


@pytest.mark.parametrize("after", ["delivered", "created"])
def test_a_xiaohongshu_order_signed_for_asks_for_no_commission_step(bot, clock, after):  # noqa: F811
    bot.prm._commission_after = after
    order = xhs_order(bot, clock)
    assert bot.prm.deal_action("stage", {"deal_id": order["deal_id"], "stage": "delivered"})["ok"]
    bot.prm.tick()
    assert system_jobs(bot) == [] and not {"step", "chain"} & notices(bot, order["deal_id"])
    assert bot.prm.store.events(order["deal_id"], limit=None, kinds=("next_step",)) == []
    assert bot.prm.sweep_owed_steps() == 0 and system_jobs(bot) == []


@pytest.mark.parametrize("shape", ["one-item", "items_from"])
def test_a_verified_xiaohongshu_plan_asks_for_no_next_step(bot, clock, shape):  # noqa: F811
    if shape == "one-item":
        raw = {"action": "xhs.direct_plan", "item_id": XHS_ITEM, "creator_platform_id": XHS_BUYER, "commission_rate": 25}
        packet = drafted(bot, preview=block(raw, run={"steps": ["create"], "buyer_id": XHS_BUYER, "name": NAME}),
                         reply="开好啦")
        rec = record(plan_name=NAME, group_id=XHS_GROUP)
    else:
        packet = drafted(bot, preview=block(ASK, run=CODE_RUN), reply=REPLY)
        rec = record(invite_code=XHS_INVITE, item_count="2", group_id=XHS_GROUP)
    mac_runs(bot, approve(bot, packet), rec)
    bot.prm.send_approved()
    assert bot.prm.store.packet(packet["id"])["status"] == "sent"
    assert system_jobs(bot) == [] and "step" not in notices(bot, packet["deal_id"])


def test_steps_left_from_before_go_quietly_at_start_up_and_douyins_stay(bot, clock):  # noqa: F811
    order = xhs_order(bot, clock)
    deal_id = order["deal_id"]
    dy = drafted(bot, reply="专属佣金设好啦")                                 # (a 抖音 专属佣金 draft: a dy step's head)
    deal, party = bot.prm.store.deal(deal_id), bot.prm.store.party(order["party_id"])
    # what a bot from before left: the round of the 小红书 order, its notice, a step owed, a step job queued
    bot.prm.store.update_deal(deal_id, clock.now, chain={"order": order["id"], "since": clock.now, "seen": clock.now})
    bot.prm.store.set_notice(deal_id, "chain", "开专属佣金：还没开 1 款", clock.now)
    bot.prm._owe_step(deal, "#1 之后该开专属佣金了", "填 xhs.direct_plan", order["id"], True, clock.now, item=XHS_ITEM)
    queued = bot.prm._dispatch_step(deal, party, "填 xhs.direct_plan", order["id"], True, clock.now, item=XHS_ITEM)
    assert bot.prm.drop_xhs_steps() == 3
    assert bot.relay.store.get(queued)["status"] == "cancelled" and not {"step", "chain"} & notices(bot, deal_id)
    bot.relay.tick()
    assert bot.prm.store.packets(("pending",)) and all(p["id"] == dy["id"] for p in bot.prm.store.packets(("pending",)))
    assert not any(k.startswith("failed:") for k in notices(bot, deal_id))     # (quietly: nothing said of it)
    assert bot.prm.sweep_owed_steps() == 0 and bot.worker_takes() is None
    # one the Mac had taken already is asked to stop
    running = bot.prm._dispatch_step(deal, party, "填 xhs.direct_plan", order["id"], True, clock.now, item=XHS_ITEM)
    assert bot.worker_takes()["id"] == running
    assert bot.prm.drop_xhs_steps() == 1 and bot.relay.store.get(running)["cancel_requested"]
    # 抖音's: left as they are
    bot.relay.store.cancel(running, clock.now)
    bot.prm._owe_step(deal, "#2 之后该开专属佣金了", "填 dy.designated_commission", dy["id"], False, clock.now)
    kept = bot.prm._dispatch_step(deal, party, "填 dy.designated_commission", dy["id"], False, clock.now)
    assert bot.prm.drop_xhs_steps() == 0
    assert bot.relay.store.get(kept)["status"] == "pending" and "step" in notices(bot, deal_id)
