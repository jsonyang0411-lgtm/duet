"""Tests for the two configurable auto-send switches (private / group) and policy overrides."""

import json

import pytest

from agent_wechat_support import GROUP, HER, PNG
from test_agent_loop import rep
from test_agent_watch import C, Door
from test_agent_autonomy import OK_TEXT

from src.agent import settings as agent_settings
from src.agent.autosend import auto_ack_policy, can_auto_send, parse_switch_cmd, policy_of, should_auto_ack


@pytest.fixture
def d(tmp_path, monkeypatch):
    door = Door(tmp_path, monkeypatch)
    door.graduate("send.routine_ack", "send.standard_qa")
    yield door
    door.stop()


def test_switch_commands_toggle_private_and_group_independently_and_persist(d):
    assert parse_switch_cmd("开私信自动") == ("set", {"private": True})
    assert parse_switch_cmd("开私聊自动") == ("set", {"private": True})
    assert parse_switch_cmd("关私聊自动") == ("set", {"private": False})
    assert parse_switch_cmd("开启私信自动") == ("set", {"private": True})
    assert parse_switch_cmd("开启私聊自动") == ("set", {"private": True})
    assert parse_switch_cmd("开启群聊自动") == ("set", {"group": True})
    assert parse_switch_cmd("开启群自动") == ("set", {"group": True})
    assert parse_switch_cmd("开启自动接话") == ("set", {"ack": True})
    assert parse_switch_cmd("停用自动接话") == ("set", {"ack": False})
    assert parse_switch_cmd("开启全部自动") == ("set", {"private": True, "group": True})
    assert parse_switch_cmd("开群自动") == ("set", {"group": True})
    assert parse_switch_cmd("关群聊自动。") == ("set", {"group": False})
    assert parse_switch_cmd("自动状态") == ("status", None)
    assert parse_switch_cmd("帮我开私信自动好吗") is None

    d.operator_says("自动状态")
    assert d.told()[-1].startswith("当前：私信自动 关｜群聊自动 关｜自动接话 关\n托管模式：半自动") and d.client.calls == []   # (P7: the status also says the mode, the quiet hours, the tally)

    d.operator_says("开私信自动")
    assert d.told()[-1] == "已更新。当前：私信自动 开｜群聊自动 关｜自动接话 关"
    d.restart()
    assert d.w.state["auto"] == {"private": True, "group": False, "ack": False}

    d.operator_says("开群聊自动")
    assert d.w.state["auto"] == {"private": True, "group": True, "ack": False}
    d.operator_says("关全部自动")
    assert d.w.state["auto"] == {"private": False, "group": False, "ack": False}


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

    # Look also notified operator with a question: the plain holding reply still goes (P11), the question is his; no card
    d.relay.went.clear()
    d.client.replies += [rep("", ("notify_operator", {"text": "这个颜色拿不准"}),
                             ("propose_wechat_send", {"chat": HER, "text": "好的稍等～", "auto_ok": True})), rep("好")]
    d.look(HER, wait=50)
    assert d.relay.sends_to(HER) == ["好的稍等～"] and not any(t.startswith(C) for t in d.told())
    assert any("这个颜色拿不准" in t for t in d.told())

    # ... and with agent.autonomy.allow_l0_with_decision_notice off: the confirmation card of before
    d.settings.config["agent"]["autonomy"] = {"allow_l0_with_decision_notice": False}
    d.relay.went.clear()
    d.client.replies += [rep("", ("notify_operator", {"text": "这个颜色拿不准"}),
                             ("propose_wechat_send", {"chat": HER, "text": "好的再稍等～", "auto_ok": True})), rep("好")]
    d.look(HER, wait=50)
    assert d.relay.sends_to(HER) == [] and any(t.startswith(C) for t in d.told())


@pytest.mark.parametrize("incoming,attachment,expected", [
    ("想看看小红书货盘", "货盘-抖音TOP30.jpg", "refused"),
    ("想看看小红书货盘", "01-马术骑士帽.png", "refused"),
    ("想看看小红书货盘", "货盘-小红书TOP30.jpg", "auto"),
    ("看看淘宝和小红书的货盘", "货盘-小红书TOP30.jpg", "review"),
    ("想看货盘", "货盘-抖音TOP30.jpg", "review"),
])
def test_catalogue_uses_only_this_turns_incoming_text(d, incoming, attachment, expected):
    d.settings.config["prm_workspace"] = str(d.tmp)
    rel = "assets/huopan/" + attachment
    (d.tmp / "assets/huopan").mkdir(parents=True)
    (d.tmp / rel).write_bytes(PNG)
    (d.tmp / "assets/huopan/货盘-小红书TOP30.jpg").write_bytes(PNG)
    d.operator_says("开私信自动")
    d.relay.went.clear()
    now = int(d.clock())
    d.relay.say(HER, "抖音货盘", at=now - 1)
    d.relay.say(HER, "抖音货盘", who="me", at=now)
    d.relay.say(GROUP, "淘宝货盘", at=now)
    d.relay.say(HER, incoming, at=now)
    d.client.replies += [rep("", ("propose_wechat_send", {"chat": HER, "text": "老师，请查收", "files": [rel],
                                                          "auto_ok": True})), rep("好")]
    d.look(HER, at=now)
    if expected == "auto":
        assert d.item()["state"] == "done" and d.relay.sends_to(HER) == ["老师，请查收"]
        return
    assert not d.relay.sends_to(HER)
    if expected == "review":
        assert d.item()["state"] == "proposed" and d.item()["payload"]["owner_review"]
        assert d.item()["payload"]["auto_ok"] is False and "请人工核对货盘平台" in d.item()["title"]
        d.operator_says("执行 5001")
        assert d.relay.sends_to(HER) == ["老师，请查收"]
    if expected == "refused":
        assert not d.proposals.waiting() and not d.relay.uploads


def test_legacy_catalogue_waits_and_outbox_obeys_policy(d):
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

    # 旧版货盘即使来自官方素材目录，也要等店主确认。
    d.relay.went.clear()
    d.client.replies += [rep("", ("propose_wechat_send", {"chat": HER, "text": "老师，货盘发您～", "files": ["assets/货盘.png"], "auto_ok": True})), rep("好")]
    d.look(HER)
    assert d.item()["state"] == "proposed" and not d.relay.sends_to(HER)
    d.operator_says("执行 5001")
    assert d.relay.sends_to(HER) == ["老师，货盘发您～"]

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


def test_auto_ack_gate_requires_confirmed_group_new_work_and_cooldown(d):
    switches = {"private": False, "group": False, "ack": True}
    lines = [{"at": 100.0, "who": "other", "kind": "text", "text": "麻烦做手卡"}]
    base = dict(group=True, first_look=False, manual=False, spoke_since=False, since=100.0, last_ack_at=0.0, now=1000.0)
    assert should_auto_ack(d.settings, switches, lines, **base)
    assert should_auto_ack(d.settings, switches, [{"at": 100.0, "who": "other", "kind": "image", "has_image": True, "text": ""}], **base)
    assert not should_auto_ack(d.settings, switches, lines, **{**base, "group": False})
    assert not should_auto_ack(d.settings, switches, lines, **{**base, "first_look": True})
    assert not should_auto_ack(d.settings, switches, lines, **{**base, "manual": True})
    assert not should_auto_ack(d.settings, switches, lines, **{**base, "spoke_since": True})
    assert not should_auto_ack(d.settings, switches, lines, **{**base, "last_ack_at": 900.0})
    assert not should_auto_ack(d.settings, switches, lines, **{**base, "since": 101.0})
    assert not should_auto_ack(d.settings, {**switches, "ack": False}, lines, **base)
    assert not should_auto_ack(d.settings, switches, [{"at": 100.0, "who": "me", "kind": "text", "text": "麻烦做手卡"}], **base)
    assert not should_auto_ack(d.settings, switches, [{"at": 100.0, "who": "other", "kind": "text", "text": "辛苦了～"}], **base)

    d.settings.config.setdefault("agent", {})["auto_ack"] = {
        "text": "收到，马上处理～", "cooldown_sec": 0, "kinds": [], "keywords": ["谢谢"], "ignore_short_patterns": [r"^谢谢[～~]*$"],
    }
    assert auto_ack_policy(d.settings)["text"] == "收到，马上处理～"
    assert not should_auto_ack(d.settings, switches, [{"at": 100.0, "who": "other", "kind": "text", "text": "谢谢～"}], **base)

    item = {"state": "proposed", "kind": "send", "lines": [],
            "payload": {"chat_kind": "group", "auto_ok": True, "messages": ["好的"], "files": []}}
    ok, reason = can_auto_send(d.settings, {"ack": True}, [item], by="ships")
    assert not ok and reason == "switch_off:group"                 # ack never enables ordinary automatic sends


def test_auto_ack_switch_sends_before_heavy_group_look_and_observes_cooldown_and_custom_policy(d):
    assert parse_switch_cmd("开自动接话") == ("set", {"ack": True})
    assert parse_switch_cmd("关自动接话") == ("set", {"ack": False})
    d.operator_says("开自动接话")
    assert d.w.state["auto"]["ack"] is True and d.client.calls == []
    d.restart()
    assert d.w.state["auto"]["ack"] is True

    d.relay.went.clear()
    at = int(d.clock())
    d.relay.say(GROUP, "麻烦做手卡", who="other", at=at)
    d.client.replies += [rep("不用做什么")]
    d.look(GROUP, wait=50, at=at)
    assert d.relay.sends_to(GROUP) == ["好的老师，收到，这边马上帮您核对处理，稍等一下～"]
    assert "程序这一轮已经在群里先回过一句「稍等」" in d.first_text()
    assert any("后台处理中" in text for text in d.told())

    mark = d.w.state["marks"][GROUP]
    mark["acked_at"] = 0                                             # simulate a stop after sending but before saving the mark
    sends_before = len(d.relay.sends)
    assert d.w._maybe_auto_ack(GROUP, "group", "小美合作测试群", at, mark, False, False, False)
    assert len(d.relay.sends) == sends_before  # same id: no second group message
    assert d.relay.sends_to(GROUP).count("好的老师，收到，这边马上帮您核对处理，稍等一下～") == 1

    d.restart()                                                     # acked_at survives watch.json and clean_mark
    assert d.w.state["marks"][GROUP]["acked_at"] > 0
    d.relay.went.clear()
    at = int(d.clock())
    d.relay.say(GROUP, "再帮忙看看提报表", who="other", at=at)
    d.client.replies += [rep("不用做什么")]
    d.look(GROUP, wait=50, at=at)
    assert d.relay.sends_to(GROUP) == []                            # same group is still inside its 30-minute cooldown

    d.settings.config.setdefault("agent", {})["auto_ack"] = {
        "text": "收到，马上处理～", "cooldown_sec": 0, "kinds": [], "keywords": ["定制重活"], "ignore_short_patterns": [],
    }
    at = int(d.clock())
    d.relay.say(GROUP, "定制重活", who="other", at=at)
    d.client.replies += [rep("不用做什么")]
    d.look(GROUP, wait=50, at=at)
    assert d.relay.sends_to(GROUP) == ["收到，马上处理～"]


def test_settings_load_accepts_optional_auto_send_config(tmp_path):
    cfg = tmp_path / "config.json"
    cfg.write_text(json.dumps({
        "agent": {
            "provider": {"key_file": str(tmp_path / "k.key")},
            "auto_send": {"allow_outbox": True, "block_patterns": ["坑位"]},
            "auto_ack": {"text": "自定义接话", "cooldown_sec": 0, "kinds": [], "keywords": ["定制"], "ignore_short_patterns": []},
            "heartbeat_sec": 0.05,
            "auto_expire_send_hours": 2.5,
            "operator_coalesce_sec": 0,
            "settle_sec": {"private": 5, "group": 12},
        }
    }), encoding="utf-8")
    loaded = agent_settings.load(cfg)
    assert policy_of(loaded)["allow_outbox"] is True
    assert policy_of(loaded)["block_patterns"] == ["坑位"]
    assert auto_ack_policy(loaded)["text"] == "自定义接话" and auto_ack_policy(loaded)["keywords"] == ["定制"]
    assert loaded.config["agent"]["auto_expire_send_hours"] == 2.5 and loaded.config["agent"]["operator_coalesce_sec"] == 0


@pytest.mark.parametrize("key,value", [("auto_expire_send_hours", -1), ("auto_expire_send_hours", 25),
                                       ("operator_coalesce_sec", -0.1), ("operator_coalesce_sec", 16),
                                       ("operator_coalesce_sec", True)])
def test_new_p5_timing_settings_reject_out_of_range_values(tmp_path, key, value):
    cfg = tmp_path / "config.json"
    cfg.write_text(json.dumps({"agent": {key: value}}), encoding="utf-8")
    with pytest.raises(agent_settings.SettingsError, match=key):
        agent_settings.load(cfg)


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


