"""P11 in the dossier: her main 抖音 UID (``verify_uid``: no more asking which of two UIDs every turn) and the operator's
words for her next waybill (``on_ship_note``: kept, never a send of its own, added once to the next real 「sent」 notice by
the fast path and by the model's look).  Every name, number and id is invented."""

import time
from pathlib import Path

import pytest

from src.agent import settings as agent_settings
from src.agent.base import Ctx, Registry
from src.agent.dossier import Dossiers, DossierError, creator_of_account
from src.agent.tools import dossier_tools

OLD_UID, NEW_UID = "7000000000001111", "7000000000002222"
SRC = "群「测试群」ref 0123456789ab"


class Clock:
    def __init__(self, t=1_800_000_000.0):
        self.t = t

    def __call__(self):
        return self.t


@pytest.fixture
def clock():
    return Clock()


@pytest.fixture
def d(tmp_path, clock):
    store = Dossiers(tmp_path / "agent" / "dossiers.db", clock=clock)
    yield store
    store.close()


def two_uids(d):
    cid = d.create("小美测试")
    d.add_fact(cid, "dy_uid", OLD_UID, source="旧系统·关联（buyin_im）", who="我们", state="checked")
    d.add_fact(cid, "dy_uid", NEW_UID, source="聚水潭", who="我们", state="checked")
    return cid


# ── the main UID ──

def test_two_uids_are_a_question_until_one_is_her_main_one(d):
    cid = two_uids(d)
    assert "抖音 UID有两个，用之前要问清" in d.read(cid) and d.main_uid(cid) is None
    said = d.verify_uid(cid, NEW_UID, "jst_exact")
    assert "…2222" in said and "主 UID" in said and NEW_UID not in said
    text = d.read(cid)
    assert "有两个，用之前要问清" not in text and "（主 UID：聚水潭精确命中唯一有效账号，有几个时用它）" in text
    uid_lines = [x for x in text.splitlines() if x.startswith("- 抖音 UID")]
    assert "…2222" in uid_lines[0] and "…1111" in uid_lines[1] and "旧号：以主 UID 为准，不用再问" in uid_lines[1]
    assert d.main_uid(cid)["value"] == NEW_UID


def test_the_mark_moves_and_the_operator_s_word_confirms(d):
    cid = two_uids(d)
    d.verify_uid(cid, "…2222", "jst_exact")                                    # (by its last 4, as the reads show it)
    d.verify_uid(cid, OLD_UID, "operator_confirmed")
    assert d.main_uid(cid)["value"] == OLD_UID and d.main_uid(cid)["state"] == "confirmed"
    assert sum("主 UID：" in x for x in d.read(cid).splitlines()) == 1 and "主 UID：店主确认" in d.read(cid)


def test_what_cannot_be_a_main_uid(d):
    cid = d.create("小美测试")
    d.add_fact(cid, "dy_uid", OLD_UID, source=SRC, who="她")                   # (heard in a chat: not checked)
    with pytest.raises(DossierError, match="checked"):
        d.verify_uid(cid, OLD_UID, "jst_exact")
    with pytest.raises(DossierError, match="how 只能是"):
        d.verify_uid(cid, OLD_UID, "she_said")
    with pytest.raises(DossierError, match="没有"):
        d.verify_uid(cid, "7000000000009999", "operator_confirmed")
    d.set_state(cid, "dy_uid", OLD_UID, "rejected", source="店主说的", who="店主")
    with pytest.raises(DossierError, match="不是她的"):
        d.verify_uid(cid, OLD_UID, "operator_confirmed")


# ── the note for her next waybill ──

def test_a_note_waits_its_days_once_and_a_new_one_replaces_it(d, clock):
    cid = d.create("小美测试")
    said = d.set_ship_note(cid, "老师，这次多放了一个小挂饰～", days=14)
    assert "只附一次" in said
    note = d.ship_note(cid)
    assert note["text"] == "老师，这次多放了一个小挂饰～" and "## 随单附言" in d.read(cid)
    clock.t += 13 * 86400
    assert d.ship_note(cid) is not None
    clock.t += 2 * 86400
    assert d.ship_note(cid) is None and "随单附言" not in d.read(cid)                # (past its 14 days)
    d.set_ship_note(cid, "第一段")
    first = d.ship_note(cid)
    clock.t += 1
    d.set_ship_note(cid, "第二段")
    assert not d.use_ship_note(cid, first["created_at"])                         # (the one added was replaced: the new one waits)
    second = d.ship_note(cid)
    assert second["text"] == "第二段" and d.use_ship_note(cid, second["created_at"])
    assert d.ship_note(cid) is None and not d.use_ship_note(cid, second["created_at"])      # (once)
    d.set_ship_note(cid, "第三段")
    assert d.drop_ship_note(cid) == "随单附言撤掉了。" and d.ship_note(cid) is None


def test_a_note_keeps_no_phone_or_street_and_moves_with_a_merge(d):
    cid = d.create("小美测试")
    with pytest.raises(DossierError):
        d.set_ship_note(cid, "有事打 13800138000")
    other = d.create("小美小号")
    d.set_ship_note(other, "记得看一下尺码")
    d.merge(cid, other)
    assert d.ship_note(cid)["text"] == "记得看一下尺码"


def test_the_creator_of_an_account_is_read_only_and_none_for_nobody(tmp_path, d):
    cid = d.create("小美测试")
    d.add_fact(cid, "dy_no", "test_dy_01", source=SRC, who="她")
    path = tmp_path / "agent" / "dossiers.db"
    assert creator_of_account(path, "test_dy_01") == cid and creator_of_account(path, "…y_01") == cid
    assert creator_of_account(path, "", "小美测试") == cid and creator_of_account(path, "nobody_01") is None
    assert creator_of_account(tmp_path / "none.db", "test_dy_01") is None and not (tmp_path / "none.db").exists()


# ── the tool ──

@pytest.fixture
def st(tmp_path):
    home = tmp_path / "home"
    home.mkdir()
    return agent_settings.Settings(home=home, config={}, config_file=home / "config.json", provider={}, max_steps=40,
                                   preview_minutes=30, keep_days=14, workspace=home / "agent" / "workspace")


def call(st, by, **args):
    registry = Registry()
    dossier_tools.register(registry, st)
    ctx = Ctx(settings=st, session="s-test", workspace=st.workspace)
    ctx.by = by
    return registry.call(ctx, "dossier_update", args)


def test_the_operator_leaves_a_note_without_ops_and_a_look_cannot(st):
    made = call(st, "operator", new="小美测试", on_ship_note="老师，这次多放了一个小挂饰～")
    assert not made.error and "随单附言记下了" in made.text
    store = Dossiers(st.agent_home / "dossiers.db")
    try:
        cid = store.resolve("小美测试")
        note = store.ship_note(cid)
        assert note["text"] == "老师，这次多放了一个小挂饰～"
        assert note["expires_at"] - note["created_at"] == pytest.approx(14 * 86400)
        assert st.ship_note_days == 14
        refused = call(st, "look", creator="小美测试", on_ship_note="别的话")
        assert refused.error and "店主" in refused.text and store.ship_note(cid)["text"] == "老师，这次多放了一个小挂饰～"
        assert call(st, "", creator="小美测试", on_ship_note="").text.endswith("随单附言撤掉了。")     # (the terminal may too)
        assert store.ship_note(cid) is None
        assert call(st, "operator", creator="小美测试").error                                       # (neither ops nor a note)
        assert call(st, "operator", creator="小美测试", on_ship_note=3).error
    finally:
        store.close()


def test_verify_uid_by_the_tool_and_the_operator_s_own_word_only_in_his_session(st):
    assert not call(st, "operator", new="小美测试", ops=[
        {"op": "add_fact", "kind": "dy_uid", "value": OLD_UID, "source": "旧系统", "who": "我们", "state": "checked"},
        {"op": "add_fact", "kind": "dy_uid", "value": NEW_UID, "source": "聚水潭", "who": "我们", "state": "checked"}]).error
    look = call(st, "look", creator="小美测试", ops=[{"op": "verify_uid", "value": OLD_UID, "how": "operator_confirmed"}])
    assert look.error and "店主自己的会话" in look.text
    ok = call(st, "look", creator="小美测试", ops=[{"op": "verify_uid", "value": "…2222", "how": "jst_exact"}])
    assert not ok.error and "主 UID" in ok.text
    mine = call(st, "operator", creator="小美测试", ops=[{"op": "verify_uid", "value": OLD_UID, "how": "operator_confirmed"}])
    assert not mine.error
    registry = Registry()
    dossier_tools.register(registry, st)
    tool = registry.get("dossier_update")
    assert "verify_uid" in tool.schema["properties"]["ops"]["items"]["properties"]["op"]["enum"]
    assert "on_ship_note" in tool.schema["properties"] and "on_ship_note" in tool.about and "verify_uid" in tool.about


def test_ship_note_days_is_a_setting(tmp_path):
    home = tmp_path / "h"
    home.mkdir()
    (home / "config.json").write_text('{"agent": {"ship_note_days": 7}}', encoding="utf-8")
    assert agent_settings.load(home / "config.json").ship_note_days == 7
    (home / "config.json").write_text('{"agent": {"ship_note_days": 0}}', encoding="utf-8")
    with pytest.raises(agent_settings.SettingsError):
        agent_settings.load(home / "config.json")
    assert agent_settings.DEFAULTS["ship_note_days"] == 14 and time.time() > 0 and Path(home).is_dir()


# ── the door: the note goes with her next real waybill, once ──

from agent_wechat_support import GROUP, HER  # noqa: E402
from test_agent_loop import rep  # noqa: E402
from test_agent_ships import ACCOUNT, LEFT, Script, entry, printed  # noqa: E402
from test_agent_watch import Door  # noqa: E402
from test_agent_watch_ships import NO1, NO2, baseline, out, poll, waiting  # noqa: E402

from src.agent import ships as S  # noqa: E402
from src.agent.words import CARD_MARK  # noqa: E402

NOTICE = "老师，快递单号出来了：中通 ZT0000000011"
WORDS = "另外这次多放了一个小挂饰，送您的～"


@pytest.fixture
def door(tmp_path, monkeypatch):
    door = Door(tmp_path, monkeypatch, begin=False)
    door.script = Script(printed())
    door.w = door.watcher(ships=S.Ships(door.settings, run=door.script, clock=door.clock))
    door.w.start()
    yield door
    door.stop()


def her_with_a_note(door, *refs, words=WORDS):
    store = Dossiers(door.settings.agent_home / "dossiers.db", clock=door.clock)
    cid = store.create("测试达人")
    store.add_fact(cid, "dy_no", ACCOUNT, source="测试", who="店主", state="confirmed")
    for ref in refs:
        store.link_chat(cid, ref, door.relay.chats[ref]["name"], door.relay.chats[ref]["kind"])
    if words:
        store.set_ship_note(cid, words)
    store.close()
    return cid


def note_of(door, cid):
    store = Dossiers(door.settings.agent_home / "dossiers.db", clock=door.clock)
    try:
        return store.ship_note(cid)
    finally:
        store.close()


def sends(door):
    return [door.proposals._item(r) for r in door.proposals._q("SELECT * FROM items WHERE kind = 'send' ORDER BY id")]


def test_the_fast_path_adds_the_note_to_the_notice_once(door):
    cid = her_with_a_note(door, GROUP)
    baseline(door, waiting())
    poll(door, out())
    [item] = sends(door)
    assert item["payload"]["messages"] == [NOTICE, WORDS] and door.client.calls == []
    assert note_of(door, cid) is None and any("随单附言附上了" in line for line in door.logs)
    door.operator_says("执行 5001")
    assert door.relay.sends_to(GROUP) == [NOTICE, WORDS]
    poll(door, out(), waiting(NO2, "ZT0000000033"))                                     # (her next parcel: no note any more)
    poll(door, out(), out(NO2, "ZT0000000033"))
    assert [it["payload"]["messages"] for it in sends(door)][-1] == ["老师，快递单号出来了：中通 ZT0000000033"]


def test_with_the_waybill_already_in_her_chat_the_note_goes_alone(door):
    cid = her_with_a_note(door, GROUP)
    baseline(door, waiting())
    door.relay.say(GROUP, "老师，中通 ZT0000000011，注意查收～", who="me", at=int(door.clock()))
    poll(door, out())
    [item] = sends(door)
    assert item["payload"]["messages"] == [WORDS] and note_of(door, cid) is None


def test_no_note_no_change_and_an_expired_one_is_not_sent(door):
    cid = her_with_a_note(door, GROUP)
    door.clock.t += 15 * 86400                                                           # (past its 14 days)
    baseline(door, waiting())
    poll(door, out())
    assert [it["payload"]["messages"] for it in sends(door)] == [[NOTICE]] and note_of(door, cid) is None


def test_the_model_s_look_is_told_the_note_and_it_is_used_when_its_send_carries_it(door):
    cid = her_with_a_note(door, GROUP)
    door.settings.ships_fast_path = False
    door.client.replies += [rep("", ("propose_wechat_send", {"chat": GROUP, "text": f"{NOTICE}\n\n{WORDS}"})), rep("列好了")]
    baseline(door, waiting())
    poll(door, out())
    first = door.first_text()
    assert first.startswith("【寄样有动静】") and f"「{WORDS}」" in first and "一个字都不改" in first
    assert note_of(door, cid) is None and door.told()[0].startswith(CARD_MARK)


def test_a_look_that_leaves_the_note_out_keeps_it_for_the_next_parcel(door):
    cid = her_with_a_note(door, GROUP)
    door.settings.ships_fast_path = False
    door.client.replies += [rep("", ("propose_wechat_send", {"chat": GROUP, "text": NOTICE})), rep("列好了")]
    baseline(door, waiting())
    poll(door, out())
    assert note_of(door, cid)["text"] == WORDS


def test_a_signed_parcel_never_takes_the_note(door):
    cid = her_with_a_note(door, GROUP)
    door.client.replies += [rep("不用做什么")]
    baseline(door, entry(NO1, "SENT", [("中通", "ZT0000000011", LEFT)]))
    poll(door, entry(NO1, "SIGNED", [("中通", "ZT0000000011", LEFT)]))
    assert note_of(door, cid)["text"] == WORDS and WORDS not in door.first_text()
