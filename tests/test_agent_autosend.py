"""Tests for the two configurable auto-send switches (private / group) and policy overrides."""

import json

import pytest

from agent_wechat_support import GROUP, HER, PNG
from test_agent_loop import rep
from test_agent_watch import C, Door, OK_TEXT

from src.agent import settings as agent_settings
from src.agent.autosend import can_auto_send, parse_switch_cmd, policy_of


@pytest.fixture
def d(tmp_path, monkeypatch):
    door = Door(tmp_path, monkeypatch)
    yield door
    door.stop()


def test_switch_commands_toggle_private_and_group_independently_and_persist(d):
    assert parse_switch_cmd("开私信自动") == ("set", {"private": True})
    assert parse_switch_cmd("开私聊自动") == ("set", {"private": True})
    assert parse_switch_cmd("关私聊自动") == ("set", {"private": False})
    assert parse_switch_cmd("开群自动") == ("set", {"group": True})
    assert parse_switch_cmd("关群聊自动。") == ("set", {"group": False})
    assert parse_switch_cmd("自动状态") == ("status", None)
    assert parse_switch_cmd("帮我开私信自动好吗") is None

    d.operator_says("自动状态")
    assert d.told()[-1] == "当前：私信自动 关｜群聊自动 关" and d.client.calls == []

    d.operator_says("开私信自动")
    assert d.told()[-1] == "已更新。当前：私信自动 开｜群聊自动 关"
    d.restart()
    assert d.w.state["auto"] == {"private": True, "group": False}

    d.operator_says("开群聊自动")
    assert d.w.state["auto"] == {"private": True, "group": True}
    d.operator_says("关全部自动")
    assert d.w.state["auto"] == {"private": False, "group": False}


def test_private_auto_sends_routine_reply_while_group_stays_on_card_until_group_switch_is_on(d):
    d.operator_says("开私信自动")
    d.relay.went.clear()

    # Private chat with auto_ok=True -> auto-sent, concise receipt, no card
    d.client.replies += [rep("", ("propose_wechat_send", {"chat": HER, "text": OK_TEXT, "auto_ok": True})), rep("已自动回复")]
    d.look(HER)
    assert d.relay.sends_to(HER) == [OK_TEXT]
    assert len(d.told()) == 1 and d.told()[0].startswith("【自动已发】私聊「小美测试」：")
    assert not any(t.startswith(C) for t in d.told())

    # Group chat with auto_ok=True while group switch is OFF -> still goes to confirmation card
    d.relay.went.clear()
    d.client.replies += [rep("", ("propose_wechat_send", {"chat": GROUP, "text": "好的老师～", "auto_ok": True})), rep("列好了")]
    d.look(GROUP, wait=50)
    assert d.relay.sends_to(GROUP) == []
    assert any(t.startswith(C) for t in d.told())

    # Turn group switch ON -> group routine reply with auto_ok=True auto-sends
    d.operator_says("开群聊自动")
    d.relay.went.clear()
    d.client.replies += [rep("", ("propose_wechat_send", {"chat": GROUP, "text": "收到老师，稍等～", "auto_ok": True})), rep("好")]
    d.look(GROUP, wait=50)
    assert d.relay.sends_to(GROUP) == ["收到老师，稍等～"]
    assert any(t.startswith("【自动已发】群") for t in d.told())


def test_auto_send_holds_for_card_when_model_not_auto_ok_redline_or_notice_present(d):
    d.operator_says("开全部自动")

    # auto_ok omitted (False) -> confirmation card
    d.relay.went.clear()
    d.client.replies += [rep("", ("propose_wechat_send", {"chat": HER, "text": OK_TEXT})), rep("请审")]
    d.look(HER)
    assert d.relay.sends_to(HER) == [] and any(t.startswith(C) for t in d.told())

    # Red-line word in text even with auto_ok=True -> confirmation card
    d.relay.went.clear()
    d.client.replies += [rep("", ("propose_wechat_send", {"chat": HER, "text": "老师，我们给您保价一个月，8.5折～", "auto_ok": True})), rep("好")]
    d.look(HER, wait=50)
    assert d.relay.sends_to(HER) == [] and any(t.startswith(C) for t in d.told())

    # Look also notified operator with a question -> confirmation card
    d.relay.went.clear()
    d.client.replies += [rep("", ("notify_operator", {"text": "这个颜色拿不准"}),
                             ("propose_wechat_send", {"chat": HER, "text": "好的稍等～", "auto_ok": True})), rep("好")]
    d.look(HER, wait=50)
    assert d.relay.sends_to(HER) == [] and any(t.startswith(C) for t in d.told())


def test_default_policy_allows_assets_blocks_outbox_and_config_can_override_without_code_change(d):
    # Prepare an assets/ image and an outbox/ image
    shop_ws = d.tmp / "shop_ws"
    asset_img = shop_ws / "assets" / "货盘.png"
    asset_img.parent.mkdir(parents=True)
    asset_img.write_bytes(PNG)
    d.settings.config["prm_workspace"] = str(shop_ws)
    outbox_img = d.settings.workspace / "outbox" / "手卡.png"
    outbox_img.parent.mkdir(parents=True, exist_ok=True)
    outbox_img.write_bytes(PNG)

    d.operator_says("开私信自动")

    # assets/ file auto-sends under default policy
    d.relay.went.clear()
    d.client.replies += [rep("", ("propose_wechat_send", {"chat": HER, "text": "老师，货盘发您～", "files": ["assets/货盘.png"], "auto_ok": True})), rep("好")]
    d.look(HER)
    assert d.relay.sends_to(HER) == ["老师，货盘发您～"]
    assert any("附 1 个文件" in t for t in d.told())

    # outbox/ file is held for review under default policy
    d.relay.went.clear()
    d.client.replies += [rep("", ("propose_wechat_send", {"chat": HER, "text": "老师，手卡做好了～", "files": ["outbox/手卡.png"], "auto_ok": True})), rep("好")]
    d.look(HER, wait=50)
    assert d.relay.sends_to(HER) == [] and any(t.startswith(C) for t in d.told())

    # Override via config.json agent.auto_send (no code change!): allow_outbox=True + custom block_patterns
    d.settings.config.setdefault("agent", {})["auto_send"] = {"allow_outbox": True, "allow_first_look": True, "block_patterns": []}
    assert policy_of(d.settings)["allow_outbox"] is True
    ok, _ = can_auto_send(d.settings, {"private": True, "group": False}, [{
        "state": "proposed", "kind": "send", "lines": [],
        "payload": {"chat_kind": "private", "auto_ok": True, "messages": ["手卡和链接发您"], "files": [{"path": "outbox/手卡.png"}]},
    }], first_look=True)
    assert ok is True


def test_settings_load_accepts_optional_auto_send_config(tmp_path):
    cfg = tmp_path / "config.json"
    cfg.write_text(json.dumps({
        "agent": {
            "provider": {"key_file": str(tmp_path / "k.key")},
            "auto_send": {"allow_outbox": True, "block_patterns": ["坑位"]},
            "settle_sec": {"private": 5, "group": 12},
        }
    }), encoding="utf-8")
    loaded = agent_settings.load(cfg)
    assert policy_of(loaded)["allow_outbox"] is True
    assert policy_of(loaded)["block_patterns"] == ["坑位"]


def test_executing_newer_send_auto_voids_older_ghost_draft_and_custom_settle_sec_works(d):
    """Real case 2026-12-10: executing revised #5002 must void abandoned #5001 for the same chat so future looks don't see
    a ghost pending draft and hold back auto-replies."""
    d.propose(HER, text="旧草稿（已被替代）", session="s-old", turn=1)           # #5001
    d.propose(HER, text="改好的新回复", session="s-new", turn=1)                 # #5002
    assert len(d.proposals.waiting()) == 2
    d.operator_says("执行 5002")
    assert d.proposals.waiting() == []                                          # #5001 auto-voided as stale!
    assert d.item(5001)["state"] == "stale" and d.item(5002)["state"] == "done"

    # Custom settle_sec override via config.json without code change
    d.settings.config.setdefault("agent", {})["settle_sec"] = {"private": 3, "group": 6}
    assert d.w._settle_sec("private") == 3.0 and d.w._settle_sec("group") == 6.0


def test_shop_assets_are_not_sent_back_to_operator_on_cards_and_new_private_friend_can_auto_open(d):
    shop_ws = d.tmp / "shop_ws"
    huopan = shop_ws / "assets" / "货盘.png"
    huopan.parent.mkdir(parents=True)
    huopan.write_bytes(PNG)
    d.settings.config["prm_workspace"] = str(shop_ws)

    # With switches OFF, a card carrying assets/货盘.png sends NO 货盘 image to the operator
    d.client.replies += [rep("", ("propose_wechat_send", {"chat": HER, "text": "老师您好，发您货盘～", "files": ["assets/货盘.png"]})), rep("列好了")]
    d.look(HER)
    assert any("附件：货盘.png" in t for t in d.told())
    assert [name for _, _, files in d.relay.went for name in files] == []

    # First-look policy: private new friend auto-sends opening+货盘 when 私信自动 is ON; unknown first-look group still holds
    ok_priv, _ = can_auto_send(d.settings, {"private": True, "group": True}, [{
        "state": "proposed", "kind": "send", "lines": [],
        "payload": {"chat_kind": "private", "auto_ok": True, "messages": ["老师您好～先发当季货盘给您看看～"], "files": [{"path": "assets/货盘.png"}]},
    }], first_look=True)
    ok_grp, reason_grp = can_auto_send(d.settings, {"private": True, "group": True}, [{
        "state": "proposed", "kind": "send", "lines": [],
        "payload": {"chat_kind": "group", "auto_ok": True, "messages": ["老师您好～"], "files": []},
    }], first_look=True)
    assert ok_priv is True and ok_grp is False and reason_grp == "first_look"


