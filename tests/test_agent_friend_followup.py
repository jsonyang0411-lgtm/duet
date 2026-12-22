"""Simulated WeChat and local, synthetic friend_adds. No external clients."""
import json
import sqlite3
from contextlib import closing

import pytest

from agent_wechat_support import HER, GROUP
from test_agent_daily import enable
from test_agent_delegation import d, grant
from test_agent_autonomy import reply
from test_agent_autosend import PNG
from src.agent import dossier_import

WORDS = "老师，这是我们当季的货盘，您看看～"
NOTICE = "我通过了你的朋友验证请求，现在我们可以开始聊天了。"


def prepare(d):
    root = d.tmp / "shop_ws"
    path = root / "assets" / "ACE7CN秋冬货盘.png"
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_bytes(PNG)
    d.settings.config["prm_workspace"] = str(root)
    reply(d, text=WORDS, files=["assets/" + path.name])


def accepted(d, kind="system"):
    d.relay.say(HER, NOTICE, kind=kind, who="" if kind == "system" else "测试甲", at=int(d.clock()))
    d.relay.event(HER, "system" if kind == "system" else "other", at=int(d.clock()))
    d.step()
    assert HER in d.w.state["pending"]
    d.step(25)
    assert "新好友通过验证" in d.first_text()


@pytest.mark.parametrize("mode", ["manual", "daily", "delegated"])
def test_acceptance_uses_normal_approval_modes_and_blocks_repeat(d, request, mode):
    if mode == "daily":
        enable(d)
    if mode == "delegated":
        request.getfixturevalue("grant")
    prepare(d)
    accepted(d)
    assert d.item()["payload"]["friend_catalogue"]
    if mode == "manual":
        assert d.item()["state"] == "proposed" and not d.relay.sends_to(HER)
        d.operator_says("执行 5001")
    assert d.item()["state"] == "done" and d.relay.sends_to(HER) == [WORDS]
    d.clock.advance(3601)
    prepare(d)
    accepted(d)
    assert "货盘已发过" in d.first_text(2)
    assert d.relay.sends_to(HER) == [WORDS] and not d.proposals._open_bundles()


@pytest.mark.parametrize("kind", ["text", "system"])
def test_notice_wakes_snoozed_chat_and_checks_outgoing_history(d, kind):
    enable(d)
    d.w.state["marks"][HER] = {"first_at": d.clock()}
    d.relay.say(HER, "[文件] 秋冬货盘.pdf", who="me", kind="file", at=d.clock()-5)
    prepare(d)
    accepted(d, kind)
    assert "货盘已发过" in d.first_text()
    assert not d.relay.sends_to(HER) and not d.proposals._open_bundles()


def test_refusal_prevents_new_friend_catalogue_even_on_daily(d):
    enable(d)
    d.relay.say(HER, "先别发货盘", at=int(d.clock()) - 1)
    prepare(d)
    accepted(d)
    assert "暂停或拒绝" in d.first_text() and not d.relay.sends_to(HER) and not d.proposals._open_bundles()


def test_new_link_alone_and_no_historical_replay(d, monkeypatch):
    path = d.tmp / "prm.db"
    d.settings.config["token"] = "sample"
    (d.settings.home / "assistant.json").write_text(json.dumps(dict(bot_db=str(path))), encoding="utf8")
    monkeypatch.setattr(dossier_import, "chat_ref", lambda token, chat: HER if chat == "fake" else GROUP)
    with closing(sqlite3.connect(path)) as db:
        db.execute("CREATE TABLE friend_adds(id INTEGER PRIMARY KEY,wxid,nickname,linked_at,state,source DEFAULT 'buyin_card')")
        db.executemany("INSERT INTO friend_adds(id,wxid,nickname,linked_at,state) VALUES(?,?,?,?,?)", [
            (1, "old", "过期", d.clock()-1, "linked"), (2, "other", "未通过", d.clock(), "waiting"),
            (3, "fake", "测试乙", d.clock(), "linked")])
        db.commit()
    prepare(d)
    d.step()
    assert list(d.w.state["pending"]) == [HER]
    d.clock.advance(1)
    d.restart()
    assert d.w.state["pending"][HER]["friend"] is True
    d.step(26)
    assert "抖音百应已关联" in d.first_text() and "测试乙" in d.first_text()
    assert d.item()["state"] == "proposed" and not d.w.state["pending"]
    d.step(30)
    assert not d.w.state["pending"] and len(d.client.calls) == 2


def test_changed_real_group_name_with_matching_system_evidence(d):
    d.propose(GROUP, "老师，发您秋冬货盘")
    name = "ACE7CN x 测试甲"
    d.relay.chats[GROUP]["name"] = name
    d.relay.say(GROUP, f"你修改群名为“{name}”", who="", kind="system", at=int(d.clock()))
    d.relay.event(GROUP, "system", at=int(d.clock()))
    d.operator_says("执行 5001")
    assert d.relay.sends_to(GROUP) == ["老师，发您秋冬货盘"]
