import json
from types import SimpleNamespace

import pytest
from test_agent_delegation import d, grant
from test_agent_daily import enable
from test_agent_autonomy import GROUP, HER, reply
from src.agent import group_naming as g
from src.agent.dossier import Dossiers
from src.relay.group_naming import request, chat_ref


def setup_group(d, reason=None):
    d.relay.chats[GROUP]["name"] = ""
    store = Dossiers(d.settings.agent_home / "dossiers.db")
    cid = store.create("抖音：月兔")
    store.link_chat(cid, HER, "小兔")
    d.proposals.kinds[g.NAME] = g.GroupName(d.settings, d.proposals)

    def group(ref, name=None, members=None):
        assert ref == GROUP
        if name is None:
            live = d.relay.chats[GROUP]["name"]
            return dict(ok=not live, name=live, members=[HER])
        if reason:
            return dict(ok=False, reason=reason)
        assert name == "ACE7CN x 月兔"
        d.relay.chats[GROUP]["name"] = name
        d.relay.say(GROUP, "你修改群名为“ACE7CN x 月兔”", kind="system")
        return dict(ok=True, name=name)
    d.w.relay.group_request = group
    reply(d, chat=GROUP, text="老师，这是秋冬货盘")
    return store, cid


@pytest.mark.parametrize("mode", ["manual", "daily", "delegated"])
def test_name_then_send(d, mode, request):
    store, cid = setup_group(d)
    if mode == "daily":
        enable(d)
    if mode == "delegated":
        request.getfixturevalue("grant")
    d.now_look(GROUP)
    if mode == "manual":
        assert not d.relay.sends_to(GROUP)
        assert "无名群" in d.proposals._render(5001)
        d.operator_says("执行 5001")
    assert d.relay.sends_to(GROUP) == ["老师，这是秋冬货盘"], (d.told(), d.logs)
    assert store.has_link(cid, GROUP)
    store.close()


@pytest.mark.parametrize("failed", ["refused", "unverified", "send", "expired", "changed", "manual"])
def test_resume(d, failed):
    enable(d)
    if failed in ("refused", "unverified"):
        store, cid = setup_group(d, failed)
    else:
        d.relay.chats[GROUP]["name"] = ""
        d.relay.outcomes.append("failed:GROUP_NO_NAME")
        reply(d, chat=GROUP, text="老师，这是秋冬货盘")
    d.now_look(GROUP)
    assert not d.relay.sends_to(GROUP)
    if failed == "manual":
        d.w._stop_daily()
    if failed == "changed":
        d.relay.say(GROUP, "不要发了")
    d.clock.t += 1801 if failed == "expired" else 40
    d.relay.chats[GROUP]["name"] = "月兔直播合作群"
    g.tick(d.w)
    d.clock.t += 25
    g.tick(d.w)
    assert d.relay.sends_to(GROUP) == ([] if failed in ("expired", "changed", "manual") else ["老师，这是秋冬货盘"]), d.logs
    if failed == "manual":
        assert d.proposals.waiting()
    if failed in ("refused", "unverified"):
        assert store.has_link(cid, GROUP)
        store.close()


def test_gateway(tmp_path, monkeypatch):
    import threading
    import src.relay.group_naming as gw
    template = "ACE7CN x {达人名}"
    name = g.formatted(template, "小红书：月兔13800138000" + "夏"*40)
    assert name.startswith("ACE7CN x 月兔夏") and len(name) == 30
    assert not g.formatted("{达人名}", "月兔")
    assert g.formatted(template, "小红书—月兔 abc12345") == "ACE7CN x 月兔"
    path = tmp_path/"config.json"
    path.write_text("{}")
    chat = "fake@chatroom"
    now = [1000]
    monkeypatch.setattr(gw, "time", SimpleNamespace(time=lambda: now[0], sleep=lambda x: None))
    calls = []
    reader = SimpleNamespace(live_group_name=lambda c: "旧群", group_members=lambda c: [{"wxid": "x"}])
    door = SimpleNamespace(_reader=reader, _lock=threading.Lock(), _token="t", _config_path=path,
                           resolve=lambda r: (200, dict(chat=chat, kind="group")), _spend=lambda: 0)
    data = dict(ref="a"*12, name=name, members=[chat_ref("t","x")])
    assert request(door, data, True)[1]["reason"] == "has_name"
    reader.live_group_name = lambda c: ""
    for reason in ["not_listed", "wrong_chat", "wrong_chat", "wrong_chat", "limit"]:
        reader.name_group = lambda c,n: calls.append(n) or dict(ok=False, reason=reason)
        assert request(door, data, True)[1]["reason"] == reason
        now[0] += 200
    assert len(calls) == 4
    data["ref"] = "b"*12
    reader.name_group = lambda c,n: dict(ok=False, reason="refused")
    request(door, data, True)
    now[0] += 300
    assert request(door, data, True)[1]["reason"] == "refused"
    data["ref"] = "c"*12
    reader.name_group = lambda c,n: dict(ok=True)
    assert request(door, data, True)[1]["reason"] == "unverified"
    now[0] += 300
    reader.name_group = lambda c,n: setattr(reader, "live_group_name", lambda c: name) or dict(ok=True)
    assert request(door, data, True)[1]["name"] == name


def test_gateway_loopback_and_wcdb(tmp_path, monkeypatch):
    from test_chat_peek import Bot, GroupDb, Clock, GROUP as chat, BOSS, HER as creator, ME_SENDER, TOKEN
    from src.agent.wechat import Relay, RelayError
    from src.agent import settings
    monkeypatch.chdir(tmp_path)
    monkeypatch.setenv("CLAUDE_RELAY_HOME", str(tmp_path))
    monkeypatch.delenv("RELAY_URL", raising=False)
    monkeypatch.delenv("RELAY_TOKEN", raising=False)
    clock = Clock()
    db = GroupDb(clock)
    db.group(chat, "", [BOSS, creator, ME_SENDER], clock.now)
    bot = Bot(db, tmp_path)
    try:
        path = tmp_path/"config.json"
        path.write_text(json.dumps(dict(token=TOKEN, relay_url=bot.url, agent={})))
        client = Relay(settings.load(path))
        ref = bot.ref(chat)
        with pytest.raises(RelayError):
            client.group_request(ref)
        bot.relay.agent_send = SimpleNamespace(close=lambda: None)
        client._token = "bad"
        with pytest.raises(RelayError) as exc:
            client.group_request(ref)
        assert exc.value.status == 401
        client._token = TOKEN
        path.write_text(json.dumps(dict(token=TOKEN, relay_url=bot.url, agent={"auto_name_group": False})))
        assert not settings.load(path).auto_name_group
        with pytest.raises(RelayError) as blocked:
            client.group_request(ref)
        assert blocked.value.status == 403
        path.write_text(json.dumps(dict(token=TOKEN, relay_url=bot.url, agent={})))
        assert settings.load(path).auto_name_group
        info = client.group_request(ref)
        assert bot.ref(creator) in info["members"] and creator not in str(info)
        name = "ACE7CN x 小美"
        with pytest.raises(RelayError):
            client.group_request(ref, name, [])
        def rename(*args, **kwargs):
            db.names[chat] = name
            return dict(ok=True)
        bot.backend.set_window_chores(SimpleNamespace(name_group=rename))
        assert client.group_request(ref, name, info["members"]) == dict(ok=True, name=name)
        assert bot.backend.group_name(chat) == name
        assert client.group_request(ref, name, info["members"])["reason"] == "has_name"
    finally:
        bot.relay.stop()


def test_switch_off_skips_naming(d):
    store, cid = setup_group(d)
    d.settings.auto_name_group = False
    d.now_look(GROUP)
    assert [i["kind"] for i in d.proposals._items(5001)] == ["send"]
    assert not store.has_link(cid, GROUP)
    store.close()


@pytest.mark.parametrize("ambiguous", [False, True])
def test_default_naming_requires_one_creator(d, ambiguous):
    enable(d)
    store, cid = setup_group(d)
    other = "c" * 12
    members = [other]
    if ambiguous:
        store.link_chat(store.create("抖音：小鹿"), other, "小鹿")
        members.append(HER)
    d.w.relay.group_request = lambda ref: dict(ok=True, name="", members=members)
    d.now_look(GROUP)
    assert any("未能唯一确认达人" in line for line in d.told())
    assert not store.has_link(cid, GROUP) and not d.relay.chats[GROUP]["name"]
    assert all(item["kind"] != g.NAME for item in d.proposals._items(5001))
    store.close()


def test_changed_members_block_resume(d):
    enable(d)
    store, cid = setup_group(d, "refused")
    d.now_look(GROUP)
    d.clock.t += 50
    d.relay.chats[GROUP]["name"] = "其他合作群"
    d.w.relay.group_request = lambda ref: dict(name="其他合作群", members=["d"*12])
    g.tick(d.w)
    d.w._flush()
    assert not store.has_link(cid, GROUP) and not d.relay.sends_to(GROUP)
    assert "续发未能核实" in d.told()[-1]
    store.close()
