"""微信小店的两个平台动作在 Mac / 店里电脑那一侧（tools/claude_relay/worker.py，2026-12-09）：只有这台电脑配了 wx 的命令行和
对的 wx_expect_shop、机器人又宣布了 ``platforms.WX_FEATURE`` 时，起草的提示里才有 PRM_WX_NOTE；X-Relay-Ops 里的
``platforms.WX_OP`` 也一样；旧机器人收不到 wx 动作（不跑命令行、回复去掉、要注意）。端到端：真的中转和 PRM 服务、假
claude、假 node：她给了带货 ID → 预览 → 「执行」一次 → 核验成功 → 回复发出；店铺 AppID 不进草稿、中转、日志。
名字、AppID、商品 ID 都是编的。"""

import json
from types import SimpleNamespace

import pytest

from test_prm_worker import CREATOR, TOKEN, bot, creator_says, run_one, settings, worker, workspace  # noqa: F401
from test_prm_platform_worker import fake_claude, node  # noqa: F401

from platform_fakes import WX_CREATOR, WX_ITEM, WX_SHOP, catalog, rule, wx_plan_add, wx_plan_row
from src.prm import platforms

COMMISSION = {"action": "wx.designated_commission", "item_id": WX_ITEM, "creator_platform_id": WX_CREATOR,
              "commission_rate": 25, "note": "kb/合作政策.md：视频号 25%"}
REPLY = "老师，专属佣金开好啦，复制下面这行到微信小店带货助手的商品管理里粘贴就能加这款～\n{带货链接}"
SENT = f"老师，专属佣金开好啦，复制下面这行到微信小店带货助手的商品管理里粘贴就能加这款～\nweixinstore/{WX_ITEM}"


def wx_catalogue() -> dict:
    cat = catalog()
    cat["platforms"]["wx"] = {"ok": True, "items": [
        {"id": WX_ITEM, "title": "示例帽子 黑色款", "price": "369.00",
         "skus": [{"id": "2000000000000001", "name": "黑色 / 均码", "price": "369.00", "code": "A7000000001A-F"}]}]}
    return cat


@pytest.fixture
def wxmac(bot, fake_claude, node, tmp_path, workspace):            # noqa: F811
    (workspace / "kb" / "products.json").write_text(json.dumps(wx_catalogue(), ensure_ascii=False), encoding="utf-8")
    s = settings(bot, fake_claude, tmp_path, prm_workspace=str(workspace),
                 **node.settings(wx=str(node.wx), wx_expect_shop=WX_SHOP))
    node.rules([rule(["plan-add"], wx_plan_add(wx_plan_row(WX_ITEM)), execute=False),
                rule(["plan-add"], wx_plan_add(wx_plan_row(WX_ITEM, "VERIFIED_SUCCESS"), execute=True), execute=True)])
    fake_claude.answers(platform_action=COMMISSION, reply_draft=REPLY, intent="谈妥微信小店专属佣金",
                        slots={"带货 ID": WX_CREATOR})
    return SimpleNamespace(settings=s, node=node, claude=fake_claude, workspace=workspace, home=tmp_path / "home")


def note_of(call) -> str:
    return call["args"][call["args"].index("--append-system-prompt") + 1]


def test_the_note_is_offered_only_when_this_computer_can_and_the_bot_knows(worker, bot, wxmac):    # noqa: F811
    client = worker.RelayClient(bot.url, TOKEN)
    assert platforms.WX_FEATURE in client.bot_features()
    assert worker.wx_ok(wxmac.settings, client, {}) is True
    assert worker.wx_ok(wxmac.settings, client, {"channel": "buyin"}) is False          # (a 百应 draft: never)
    assert worker.wx_ok(wxmac.settings, SimpleNamespace(bot_features=lambda **kw: ["dy.channel_goods:1"]), {}) is False

    def down(**kw):
        raise OSError("connection refused")
    assert worker.wx_ok(wxmac.settings, SimpleNamespace(bot_features=down), {}) is False
    for wrong in ({"wx_expect_shop": ""}, {"wx_expect_shop": "not-an-appid"}, {"wx": ""}):
        s = {**wxmac.settings, "platforms": {**wxmac.settings["platforms"], **wrong}}
        assert worker.wx_ok(s, client, {}) is False and not worker.wx_ready(s)
        assert platforms.WX_OP not in worker.worker_ops(s)
    assert worker.prm_system_note(wxmac.settings) == worker.PRM_SYSTEM_NOTE + worker.PRM_PLATFORM_NOTE
    assert worker.prm_system_note(wxmac.settings, wx=True) == (worker.PRM_SYSTEM_NOTE + worker.PRM_PLATFORM_NOTE
                                                               + worker.PRM_WX_NOTE)
    assert "带货 ID" in worker.PRM_WX_NOTE and "sph" in worker.PRM_WX_NOTE and "{带货链接}" in worker.PRM_WX_NOTE
    assert platforms.WX_OP in worker.worker_ops(wxmac.settings)


def test_a_creator_on_wechat_gets_her_commission_once_and_the_reply_after_it(worker, bot, wxmac):    # noqa: F811
    creator_says(bot, f"我的带货ID是 {WX_CREATOR}，佣金 25 可以的")
    run_one(worker, bot, wxmac.settings)
    [call] = wxmac.claude.calls()
    assert note_of(call).endswith(worker.PRM_WX_NOTE)
    schema = json.loads(call["args"][call["args"].index("--json-schema") + 1])
    assert set(platforms.WX_ACTIONS) <= set(schema["properties"]["platform_action"]["properties"]["action"]["enum"])
    [packet] = bot.prm.store.packets()
    assert packet["status"] == "pending" and packet["tool"] == "wx.designated_commission"
    block = packet["platform"]["preview"]
    assert block["verdict"] == "ready" and block["run"]["confirm"] == "a1b2c3d4e5f6", block
    out = bot.prm.decide(packet["id"], "execute")
    assert out["ok"], out
    run_one(worker, bot, wxmac.settings)
    [execution] = [c for c in wxmac.node.calls() if "--execute" in c["argv"]]
    assert execution["argv"][-2:] == ["--execute", "--confirm=a1b2c3d4e5f6"]
    assert f"--expect-shop={WX_SHOP}" in execution["argv"]
    done = bot.prm.store.packet(packet["id"])
    assert done["status"] == "approved" and done["platform"]["execution"]["outcome"] == "VERIFIED_SUCCESS", done
    sent = []
    bot.prm._send = lambda chat, text: sent.append((chat, text)) or True
    bot.prm.send_approved()
    assert sent == [(CREATOR, SENT)]                        # ({带货链接} filled in after the write was verified)
    # the shop's AppID: in no draft, no relay job or result, no log or ledger file of the worker
    assert WX_SHOP not in json.dumps(bot.prm.store.packet(packet["id"]), ensure_ascii=False)
    for job in bot.relay.store.list_jobs(20):
        assert WX_SHOP not in json.dumps(job, ensure_ascii=False, default=str)
    for path in wxmac.home.rglob("*"):
        if path.is_file():
            assert WX_SHOP not in path.read_text(encoding="utf-8", errors="replace"), path
    # the same approval once more: never run again
    bot.relay.submit(CREATOR, CREATOR, "", kind="prm", fresh=True, input_closed=True,
                     meta=json.loads(bot.relay.store.get(out["job"])["meta"]))
    run_one(worker, bot, wxmac.settings)
    assert len([c for c in wxmac.node.calls() if "--execute" in c["argv"]]) == 1


def test_a_draft_naming_the_shops_own_appid_keeps_it_out_of_the_draft(worker, bot, wxmac):    # noqa: F811
    """Review 5 of af6e1ea: the model took this computer's shop's AppID for her 带货 ID: nothing runs, and the action is
    not kept in the preview (the draft, the console, the review notice): only what was asked, the AppID hidden."""
    assert worker.wx_shop_of(wxmac.settings) == WX_SHOP
    wxmac.claude.answers(platform_action={**COMMISSION, "creator_platform_id": WX_SHOP.upper()}, reply_draft=REPLY,
                         intent="谈妥微信小店专属佣金")
    creator_says(bot, "佣金 25 可以的，帮我开一下")
    run_one(worker, bot, wxmac.settings)
    [packet] = bot.prm.store.packets()
    block = packet["platform"]["preview"]
    assert block["verdict"] == "unavailable" and block["action"] is None, block
    assert platforms.WX_IS_SHOP in block["problems"] and platforms.WX_SHOP_WORD in json.dumps(block["requested"],
                                                                                            ensure_ascii=False)
    assert WX_SHOP not in json.dumps(packet, ensure_ascii=False).lower()
    assert wxmac.node.calls() == []
    assert not bot.prm.decide(packet["id"], "execute")["ok"]                # (never approvable)


def test_a_computer_without_a_shop_check_offers_nothing_and_runs_nothing(worker, bot, wxmac):    # noqa: F811
    s = {**wxmac.settings, "platforms": {**wxmac.settings["platforms"], "wx_expect_shop": ""}}
    creator_says(bot, f"我的带货ID是 {WX_CREATOR}")
    run_one(worker, bot, s)
    [call] = wxmac.claude.calls()
    assert note_of(call) == worker.PRM_SYSTEM_NOTE + worker.PRM_PLATFORM_NOTE          # (as before, byte for byte)
    [packet] = bot.prm.store.packets()
    block = packet["platform"]["preview"]
    assert block["verdict"] == "unavailable" and "wx_expect_shop" in block["problems"][0]
    assert wxmac.node.calls() == []


@pytest.mark.parametrize("features", [None, [], [platforms.CHANNEL_FEATURE]], ids=["older-bot", "none", "no-wx"])
def test_an_older_bot_gets_no_wx_action(worker, bot, wxmac, monkeypatch, features):    # noqa: F811
    monkeypatch.setattr(worker.RelayClient, "bot_features", lambda self, **kw: features)
    creator_says(bot, f"我的带货ID是 {WX_CREATOR}")
    run_one(worker, bot, wxmac.settings)
    [call] = wxmac.claude.calls()
    assert worker.PRM_WX_NOTE not in note_of(call)
    [packet] = bot.prm.store.packets()
    assert packet["tool"] == "message.send" and not packet["platform"] and packet["text"] == ""
    assert packet["reason"].startswith(worker.OLDER_BOT_WX_NOTE)
    assert wxmac.node.calls() == []


def test_older_bot_says_why_for_a_wx_action(worker):    # noqa: F811
    knows = SimpleNamespace(bot_features=lambda **kw: [platforms.WX_FEATURE])
    assert worker.older_bot(knows, COMMISSION) == ""
    assert worker.older_bot(SimpleNamespace(bot_features=lambda **kw: []), COMMISSION) == worker.OLDER_BOT_WX_NOTE

    def down(**kw):
        raise OSError("connection refused")
    assert worker.older_bot(SimpleNamespace(bot_features=down), {"action": "wx.exclusive_price"}) == worker.UNASKED_WX_NOTE
    draft = {"reply_draft": REPLY, "needs_attention": False, "reason": ""}
    worker.hold_for_older_bot(draft, worker.OLDER_BOT_WX_NOTE)
    assert draft["reply_draft"] == "" and draft["needs_attention"] is True    # (written for a write done: never sent so)


@pytest.mark.parametrize("values, said", [
    ({"wx_expect_shop": WX_SHOP}, "微信小店 actions (wx.designated_commission, wx.exclusive_price): on (every write "
                                  "checks the shop)"),
    ({"env": {"WX_EXPECT_SHOP": WX_SHOP}}, "微信小店 actions (wx.designated_commission, wx.exclusive_price): off: they "
                                           "need a valid platforms.wx_expect_shop (the shop's AppID)"),
    ({"wx_expect_shop": "wx0123"}, "微信小店 actions (wx.designated_commission, wx.exclusive_price): off: they need a "
                                   "valid platforms.wx_expect_shop (the shop's AppID)"),
], ids=["on", "env-only", "invalid"])
def test_check_says_whether_the_wx_actions_are_on(worker, bot, node, tmp_path, capsys, monkeypatch,  # noqa: F811
                                                  values, said):
    from test_prm_handcards_worker import checked
    lines = checked(worker, bot, tmp_path, capsys, monkeypatch, **node.settings(wx=str(node.wx), **values))
    assert [line for line in lines if line.startswith("微信小店 actions")] == [said]
    knows = [line for line in lines if line.startswith("bot knows the 微信小店 actions")]
    assert knows == ([f"bot knows the 微信小店 actions ({platforms.WX_FEATURE}): yes"] if "on (" in said else [])
    assert WX_SHOP not in "\n".join(lines)
    # (2026-12-09: what the 专属价 is matched through; none configured here)
    assert "  wx 专属价 = 抖音到手价 (platforms.wx_price): 抖音没有大促立减（到手价 = 日常价 9 折取整到元）；微信没有跨店满减" in lines


def test_check_warns_of_a_wrong_wx_price_setting(worker, bot, node, tmp_path, capsys, monkeypatch):  # noqa: F811
    from test_prm_handcards_worker import checked
    lines = checked(worker, bot, tmp_path, capsys, monkeypatch, **node.settings(
        wx=str(node.wx), wx_expect_shop=WX_SHOP, wx_price={"dy_campaign_percent": 15, "dy_campaign_until": "明天"}))
    assert [line for line in lines if line.startswith("  WARNING: platforms.wx_price")] == [
        "  WARNING: platforms.wx_price.dy_campaign_until 不是日期（写成 2026-12-31T23:59:59+08:00 或 2026-12-31）: "
        "no 专属价 is previewed until it is right"]
