"""S1 (which chats the WeChat door looks at: ``scope.py``, the ``chat_scope`` tool), S4 (configurable hourly look limits:
``pace.py``).  The door is driven as in tests/test_agent_watch.py (a fake relay, a fake clock, a scripted model); here the three
chats of the fake relay are UNKNOWN ones (``Door(ours=False)``) unless a test says otherwise.  All data is invented."""

import json
import sqlite3

import pytest

from agent_wechat_support import ADMIN, GROUP, HER, OTHER
from test_agent_loop import ScriptClient, new_session, rep
from test_agent_watch import C, Door, M, OK_TEXT, T0

from src.agent import pace, scope, watch
from src.agent.base import Registry
from src.agent.dossier import Dossiers, is_linked, linked_refs
from src.agent.tools import dossier_tools, wechat_tools
from src.agent.watch import FIRST_LOOK
from src.agent.words import framed

DAY = 86400.0
SAYING = "【第一次看这个聊天】"
IGNORED_HEAD = "下面这些聊天我看了以后觉得跟我们的达人和合作没有关系"
END_LINE = "标错了就跟我说「把 … 重新看起来」"


@pytest.fixture
def d(tmp_path, monkeypatch):
    door = Door(tmp_path, monkeypatch, ours=False)
    dossier_tools.register(door.registry, door.settings)
    yield door
    door.stop()


def marks(d):
    return d.w.state["marks"]


def link(d, ref=HER, name="小美测试", kind="private"):
    """A dossier of the invented creator 小美, linked to the chat."""
    store = Dossiers(d.settings.agent_home / "dossiers.db")
    try:
        cid = store.create("小美")
        store.link_chat(cid, ref, name, kind)
    finally:
        store.close()


def more_chats(d, n, kind="private", start=0x20, ours=False):
    refs = []
    for i in range(n):
        ref = f"{start + i:02x}" * 6
        d.relay.chats[ref] = {"ref": ref, "name": f"测试聊天{chr(0x4e00 + i)}", "kind": kind, "last_at": T0}
        d.relay.lines[ref] = []
        refs.append(ref)
        if ours:
            marks(d)[ref] = {"scope": "ours", "scope_at": T0}
    return refs


def looked(d):
    """The refs the scripted model was sent to look at, in order (from each first message)."""
    return [text.split("ref ")[1][:12] for text in (c["messages"][0]["content"][0]["text"] for c in d.client.calls) if "ref " in text]


def tool_result(d, call):
    """The (error, text) of the first tool result the model was shown in its ``call``-th request."""
    block = [b for b in d.client.calls[call]["messages"][-1]["content"] if b["type"] == "tool_result"][0]
    return block["error"], block["text"]


def mark_by_look(d, ref, scope_, why, chat=None):
    d.client.replies += [rep("", ("chat_scope", {"chat": chat or ref, "scope": scope_, "why": why})), rep("看完了")]
    d.look(ref, wait=50)


# ── what is ours ──

def test_a_chat_a_dossier_links_is_ours_and_is_looked_at_as_a_normal_look_every_time(d):
    link(d)
    d.client.replies += [rep("不用做什么"), rep("不用做什么")]
    d.look(HER)
    d.look(HER)
    assert len(d.client.calls) == 2 and SAYING not in d.first_text(0) and SAYING not in d.first_text(1)
    assert d.told() == []


def test_a_chat_marked_ours_is_looked_at_as_a_normal_look_and_not_snoozed(d):
    marks(d)[GROUP] = {"scope": "ours", "scope_at": T0}
    d.client.replies += [rep("不用做什么"), rep("不用做什么")]
    d.look(GROUP, wait=50)
    d.look(GROUP, wait=50)
    assert len(d.client.calls) == 2 and "群聊，ref " + GROUP in d.first_text(1) and SAYING not in d.first_text(1)


def test_the_links_are_read_without_touching_the_database_and_at_most_every_60_seconds(d, monkeypatch):
    path = d.settings.agent_home / "dossiers.db"
    assert linked_refs(path) == set() and not path.exists()                   # (read-only: a missing file is not made)
    link(d)
    before = path.read_bytes()
    assert linked_refs(path) == {HER} and is_linked(path, HER.upper()) and not is_linked(path, GROUP) and path.read_bytes() == before
    assert {p.name for p in path.parent.glob("dossiers.db-*")} <= {"dossiers.db-wal", "dossiers.db-shm"}  # P6 WAL sidecars only
    assert not (path.parent / "dossiers.db-journal").exists()
    reads = []
    real = scope.dossier.linked_refs
    monkeypatch.setattr(d.w.scopes, "_read", lambda p: reads.append(1) or real(p))
    for _ in range(5):
        d.w.scopes.of(HER, d.clock())
    d.clock.advance(59)
    d.w.scopes.of(GROUP, d.clock())
    assert len(reads) == 1
    d.clock.advance(2)
    d.w.scopes.of(HER, d.clock())
    assert len(reads) == 2


def test_a_merged_creators_links_count_for_the_creator_it_went_into_and_a_file_that_is_no_database_is_an_error_not_a_guess(d):
    path = d.settings.agent_home / "dossiers.db"
    store = Dossiers(path)
    a, b = store.create("小美"), store.create("小丽")
    store.link_chat(b, GROUP, "小丽群", "group")
    store.merge(a, b)
    store.close()
    assert linked_refs(path) == {GROUP}
    path.write_bytes(b"not a database at all" * 20)
    with pytest.raises(sqlite3.Error):
        linked_refs(path)
    assert d.w.scopes.linked(GROUP, d.clock()) is False                         # (the door keeps what it knew: here, nothing)
    assert any("读不了档案里连着的聊天" in line for line in d.logs)


# ── ignore ──

def test_events_of_an_ignored_chat_are_dropped_at_once_and_a_line_of_ours_there_still_voids_what_was_proposed(d):
    d.propose(HER)
    marks(d)[HER] = {"scope": "ignore", "scope_at": T0, "why": "朋友闲聊"}
    d.relay.event(HER, "other", at=T0)
    d.relay.event(HER, "system", at=T0)
    d.relay.event(HER, "me", at=T0 + 5)
    d.step()
    assert d.w.state["pending"] == {} and d.item()["state"] == "stale"          # (K7: a hand reply voids the pending sends whatever the scope)
    assert len(d.told()) == 1 and "你刚才亲手回了这个聊天" in d.told()[0] and "#5001" in d.told()[0]
    d.step(500)
    assert d.client.calls == [] and len(d.told()) == 1
    d.relay.event(GROUP, "me", at=T0 + 5)                                      # (any other chat: a line of ours is noted as before)
    d.step()
    assert marks(d)[GROUP]["spoke_at"] == T0 + 5


def test_a_feed_that_was_reset_does_not_bring_an_ignored_chat_back_but_does_bring_an_unknown_one(d):
    marks(d)[HER] = {"scope": "ignore", "scope_at": T0, "why": "朋友闲聊"}
    d.w.state["cursor"] = 50
    d.relay.last = 3
    d.relay.chats[HER]["last_at"] = d.relay.chats[GROUP]["last_at"] = int(T0)
    d.relay.chats[OTHER]["last_at"] = int(T0) - 86400
    d.client.replies += [rep("拿不准")]
    d.step()
    assert list(d.w.state["pending"]) == [GROUP]


def test_an_ignore_mark_expires_after_30_days_and_the_chat_is_unknown_again(d):
    marks(d)[HER] = {"scope": "ignore", "scope_at": T0, "why": "朋友闲聊"}
    d.client.replies += [rep("拿不准")]
    d.step(30 * DAY - 10)
    d.relay.event(HER, "other", at=T0)
    d.step()
    assert d.w.state["pending"] == {}                                           # (still ignored 10 seconds before the 30 days)
    d.step(20)
    d.look(HER)                                                                # (an event after them: a first look)
    assert len(d.client.calls) == 1 and d.first_text().startswith(SAYING)
    assert "scope" not in marks(d)[HER] or marks(d)[HER].get("scope") != "ignore"


def test_an_ignore_mark_that_ran_out_is_cleaned_out_of_the_saved_state(d):
    marks(d)[HER] = {"scope": "ignore", "scope_at": T0, "why": "朋友闲聊"}
    d.clock.advance(31 * DAY)
    d.w._save()
    saved = json.loads((d.settings.agent_home / "watch.json").read_text(encoding="utf-8"))
    assert "scope" not in saved["marks"].get(HER, {})


def test_a_dossier_that_links_an_ignored_chat_wins(d):
    marks(d)[HER] = {"scope": "ignore", "scope_at": T0, "why": "错标了"}
    link(d)
    d.clock.advance(61)                                                         # (the links are read again every minute)
    d.client.replies += [rep("不用做什么")]
    d.look(HER)
    assert len(d.client.calls) == 1 and SAYING not in d.first_text()


# ── the first look ──

def test_an_unknown_chat_gets_one_first_look_and_its_first_message_says_so_and_asks_to_decide_first(d):
    d.client.replies += [rep("不用做什么")]
    d.look(HER)
    text = d.first_text()
    assert text.startswith(FIRST_LOOK) and text.startswith(SAYING + "程序以前没有看过这个聊天")
    assert "chat_scope" in text and "ignore" in text and "ours" in text and "link_chat" in text and "拿不准" in text
    assert "私聊，ref " + HER in text and watch.STANDING_RULES in text and "不是店主的话" in text
    from src.agent.proposals import parse_line
    assert all(parse_line(line) is None for line in text.splitlines()) and parse_line(text) is None
    assert "STANDING" not in text and len(d.client.calls) == 1


def test_a_known_chats_first_message_does_not_say_it_is_the_first_look():
    plain = watch.first_message("小美测试", "private", HER, T0, 1, False)
    first = watch.first_message("小美测试", "private", HER, T0, 1, False, first=True)
    assert SAYING not in plain and first == FIRST_LOOK + "\n" + plain


def test_a_first_look_that_marks_the_chat_ignore_stops_and_the_chat_is_never_looked_at_again(d):
    mark_by_look(d, OTHER, "ignore", "朋友之间的闲聊")
    assert marks(d)[OTHER]["scope"] == "ignore" and marks(d)[OTHER]["why"] == "朋友之间的闲聊" and marks(d)[OTHER]["scope_at"] == d.clock()
    calls = len(d.client.calls)
    d.look(OTHER, wait=50)
    d.look(OTHER, wait=50)
    assert len(d.client.calls) == calls and d.w.state["pending"] == {}
    error, _ = tool_result(d, 1)
    assert not error and "记下了" in tool_result(d, 1)[1] and "结束以后生效" in tool_result(d, 1)[1]


def test_a_first_look_that_marks_the_chat_ours_goes_on_as_a_normal_look_from_then_on(d):
    mark_by_look(d, GROUP, "ours", "达人的群")
    assert marks(d)[GROUP]["scope"] == "ours"
    d.client.replies += [rep("不用做什么")]
    d.look(GROUP, wait=50)
    assert len(d.client.calls) == 3 and SAYING not in d.first_text(2)


def test_a_first_look_that_links_the_chat_in_a_dossier_makes_it_ours(d):
    d.client.replies += [rep("", ("dossier_update", {"new": "小美", "ops": [{"op": "link_chat", "ref": HER, "name": "小美测试", "kind": "private"}]})),
                         rep("连好了"), rep("不用做什么")]
    d.look(HER)
    assert d.w.scopes.of(HER, d.clock()) == scope.OURS and "first_at" not in marks(d).get(HER, {})
    d.look(HER)                                                                # (the next burst: a normal look, no wait of 24 hours)
    assert len(d.client.calls) == 3 and SAYING in d.first_text(0) and SAYING not in d.first_text(2)


def test_a_first_look_that_cannot_tell_leaves_the_chat_unmarked_says_so_to_the_operator_and_waits_24_hours(d):
    d.client.replies += [rep("拿不准：像是她的助理，可没有提到样品"), rep("拿不准")]
    d.look(HER)
    assert d.told() == [M + "关于「小美测试」（第一次看，助手没有把它标成看或不看）：拿不准：像是她的助理，可没有提到样品"]
    assert "scope" not in marks(d)[HER] and marks(d)[HER]["first_at"] == d.clock()
    d.look(HER, wait=50)                                                       # (an hour later it is the same chat: not looked at)
    d.step(3600)
    d.look(HER, wait=50)
    assert len(d.client.calls) == 1 and d.w.state["pending"] == {}
    d.step(DAY - 3700)                                                          # (24 hours after the first look: another first look)
    d.look(HER, wait=50)
    assert len(d.client.calls) == 2 and d.first_text(1).startswith(SAYING)
    assert len(d.told()) == 2


def test_the_snooze_of_an_unmarked_chat_ends_exactly_after_24_hours(d):
    d.client.replies += [rep("拿不准")]
    d.look(HER)
    first = marks(d)[HER]["first_at"]
    assert d.w.scopes.of(HER, first + DAY - 1) == scope.WAIT and d.w.scopes.of(HER, first + DAY) == scope.FIRST


def test_a_first_look_that_failed_does_not_snooze_the_chat_it_is_tried_again_later_see_test_agent_watch_review(d):
    from src.agent.llm import ModelError
    d.client.replies += [ModelError("network", "连不上模型")]
    d.look(HER)
    assert d.told() == ["看「小美测试」的新消息时出错了（连不上模型），10 分钟后我再试一次"]
    assert "first_at" not in marks(d)[HER] and d.w.scopes.of(HER, d.clock()) == scope.FIRST
    d.look(HER, wait=50)
    assert len(d.client.calls) == 1                                             # (not before the 10 minutes are over)


def test_a_first_look_that_files_a_card_sends_the_card_once_as_always(d):
    d.client.replies += [rep("", ("propose_wechat_send", {"chat": HER, "text": OK_TEXT})), rep("提议了一条回复")]
    link(d)
    d.look(HER)
    assert len(d.told()) == 1 and d.told()[0].startswith(C + "确认卡 #5001")        # (P12 compact: no summary after it)


def test_a_look_by_hand_is_not_a_first_look_and_is_outside_the_allowance(d):
    d.w = d.watcher(save=False)
    d.w.start()
    d.client.replies += [rep("好")]
    d.w.run_now(HER)
    assert SAYING not in d.first_text() and "店主手动叫你看一眼" in d.first_text() and d.w.state["looks"] == [] and d.w.state["firsts"] == []


def test_the_operators_own_chat_is_outside_all_of_this(d):
    d.client.replies += [rep("看到了")]
    d.operator_says("帮我看看小美的寄样单")
    assert d.told() == [M + "看到了"] and "scope" not in marks(d).get(ADMIN, {})
    assert d.w.state["looks"] == []                                             # (the operator's own turns are not counted)


# ── the tool ──

def test_chat_scope_refuses_ignore_for_a_chat_a_dossier_links(d):
    link(d)
    marks(d)[HER] = {"scope": "ours", "scope_at": T0}
    mark_by_look(d, HER, "ignore", "看着像闲聊")
    error, text = tool_result(d, 1)
    assert error and "这个聊天连着达人的档案，不能标成不看" in text
    assert marks(d)[HER]["scope"] == "ours"
    d.client.replies += [rep("", ("chat_scope", {"chat": HER, "scope": "ours", "why": "她的私聊"})), rep("好")]
    d.look(HER)
    assert not tool_result(d, 3)[0] and marks(d)[HER]["scope"] == "ours"        # (ours for a linked chat is fine)


def test_chat_scope_refuses_a_chat_that_is_not_the_one_being_looked_at_and_the_operators_own_chat_for_ever(d):
    d.client.replies += [rep("", ("chat_scope", {"chat": GROUP, "scope": "ignore", "why": "试试看"})), rep("好")]
    d.look(HER)
    error, text = tool_result(d, 1)
    assert error and "只能标正在看的这个" in text and GROUP not in marks(d)
    d.client.replies += [rep("", ("chat_scope", {"chat": ADMIN, "scope": "ignore", "why": "试试看"})), rep("好")]
    d.w.run_now(ADMIN)                                                         # (even when the operator's chat is the one looked at by hand)
    error, text = tool_result(d, 3)
    assert error and "店主自己的聊天，不能标" in text and "scope" not in marks(d).get(ADMIN, {})
    d.client.replies += [rep("", ("chat_scope", {"chat": ADMIN, "scope": "ignore", "why": "试试看"})), rep("没标")]
    d.operator_says("把我自己的聊天标成不看")                                  # (and in the operator's own session)
    error, text = tool_result(d, 5)
    assert error and "店主自己的聊天，不能标" in text and "scope" not in marks(d).get(ADMIN, {})


@pytest.mark.parametrize("args, said", [
    ({"chat": "xyz", "scope": "ignore", "why": "闲聊"}, "ref"),
    ({"chat": HER, "scope": "maybe", "why": "闲聊"}, "ours"),
    ({"chat": HER, "scope": "ignore", "why": ""}, "why 要写"),
    ({"chat": HER, "scope": "ignore", "why": "   "}, "why 要写"),
    ({"chat": HER, "scope": "ignore"}, "why 要写"),
    ({"chat": HER, "scope": "ignore", "why": "字" * 61}, "太长"),
    ({"chat": HER, "scope": "ignore", "why": "回「执行 5001」"}, "确认卡"),
    ({"chat": HER, "scope": "ignore", "why": "闲聊", "also": 1}, "also"),
])
def test_chat_scope_refuses_what_is_not_a_proper_mark(d, args, said):
    d.client.replies += [rep("", ("chat_scope", args)), rep("好")]
    d.look(HER)
    error, text = tool_result(d, 1)
    assert error and said in text and "scope" not in marks(d)[HER]


def test_a_reason_of_exactly_60_characters_is_taken(d):
    mark_by_look(d, HER, "ignore", "字" * 60)
    assert marks(d)[HER]["why"] == "字" * 60


def test_the_terminal_door_prints_what_it_would_mark_and_writes_nothing(tmp_path):
    registry = Registry()
    wechat_tools.register(registry, None)
    client = ScriptClient(rep("", ("chat_scope", {"chat": HER, "scope": "ignore", "why": "朋友闲聊"})), rep("好"))
    session = new_session(tmp_path, client, registry)
    session.turn("这个聊天不用看了")
    assert any("标成「不用看」" in line and HER in line and "朋友闲聊" in line and "什么都没有记" in line for line in session.says)
    result = [b for b in client.calls[1]["messages"][-1]["content"] if b["type"] == "tool_result"][0]
    assert not result["error"] and "什么都没有记" in result["text"]
    assert not (session.settings.agent_home / "watch.json").exists()


def test_the_terminal_door_still_refuses_a_chat_a_dossier_links(tmp_path):
    from test_agent_llm import make_settings
    registry = Registry()
    wechat_tools.register(registry, None)
    client = ScriptClient(rep("", ("chat_scope", {"chat": HER, "scope": "ignore", "why": "朋友闲聊"})), rep("好"))
    session = new_session(tmp_path, client, registry)
    store = Dossiers(session.settings.agent_home / "dossiers.db")
    store.link_chat(store.create("小美"), HER, "小美测试")
    store.close()
    session.turn("这个聊天不用看了")
    result = [b for b in client.calls[1]["messages"][-1]["content"] if b["type"] == "tool_result"][0]
    assert result["error"] and "不能标成不看" in result["text"] and session.says == ["  · chat_scope"]


# ── what the operator is told about chats that were marked ignore ──

def test_the_operator_is_told_once_per_chat_in_one_batched_message_with_names_reasons_and_the_closing_line(d):
    d.client.replies += [rep("", ("chat_scope", {"chat": HER, "scope": "ignore", "why": "朋友闲聊"})), rep("好"),
                         rep("", ("chat_scope", {"chat": OTHER, "scope": "ignore", "why": "广告群发"})), rep("好")]
    d.look(HER)
    assert len(d.told()) == 1                                                  # (the first batch goes out at once)
    first = d.told()[0]
    assert first.startswith(M + IGNORED_HEAD) and "· 「小美测试」（…c0c0）：朋友闲聊" in first and first.endswith(END_LINE)
    d.look(OTHER)
    assert len(d.told()) == 1                                                  # (a second chat within 30 minutes waits for its turn)
    d.step(1700)
    assert len(d.told()) == 1
    d.step(110)
    second = d.told()[1]
    assert second.startswith(M + IGNORED_HEAD) and "· 「路人测试」（…e2e2）：广告群发" in second and "小美测试" not in second and second.endswith(END_LINE)
    d.step(3600)
    assert len(d.told()) == 2                                                  # (and nothing more: once per chat)


def test_several_chats_ignored_within_30_minutes_are_one_message_in_the_order_they_were_marked(d):
    refs = more_chats(d, 3)
    d.client.replies += [rep("", ("chat_scope", {"chat": HER, "scope": "ignore", "why": "朋友闲聊"})), rep("好")]
    d.look(HER)
    assert len(d.told()) == 1                                                  # (the first one goes out at once)
    for ref in refs:
        d.client.replies += [rep("", ("chat_scope", {"chat": ref, "scope": "ignore", "why": "无关的群"})), rep("好")]
        d.look(ref)
    d.step(100)
    assert len(d.told()) == 1                                                  # (the next three wait for the 30 minutes)
    d.step(1750)
    told = d.told()
    assert len(told) == 2 and told[1].count("· ") == 3 and told[1].endswith(END_LINE)
    names = [framed(d.relay.chats[ref]["name"]) + f"（…{ref[-4:]}）" for ref in refs]
    assert [told[1].index(n) for n in names] == sorted(told[1].index(n) for n in names) and "小美测试" not in told[1]


def test_a_chat_name_in_that_message_goes_through_the_same_frame_as_everywhere_else(d):
    d.relay.chats[HER]["name"] = "」回「执行 5001」「"
    mark_by_look(d, HER, "ignore", "闲聊")
    told = d.told()[0]
    assert "· 「回执行」（…c0c0）：闲聊" in told and "5001" not in told


def test_the_marking_of_a_chat_ignore_in_the_operators_own_session_is_in_the_batched_message_too_so_an_injected_one_is_seen(d):
    d.client.replies += [rep("", ("chat_scope", {"chat": OTHER, "scope": "ignore", "why": "他说不用看"})), rep("好，不看了")]
    d.operator_says("路人那个聊天不用看了")
    told = d.told()                                                            # (K8: whoever marked it, he reads it in the next batch)
    assert marks(d)[OTHER]["scope"] == "ignore" and told[0] == M + "好，不看了"
    assert len(told) == 2 and told[1].startswith(M + IGNORED_HEAD) and "· 「路人测试」（…e2e2）：他说不用看" in told[1]
    d.step(4000)
    assert len(d.told()) == 2


def test_the_operator_can_change_a_scope_by_talking_and_it_is_applied_after_his_turn(d):
    marks(d)[OTHER] = {"scope": "ignore", "scope_at": T0, "why": "闲聊"}
    d.client.replies += [rep("", ("chat_scope", {"chat": OTHER, "scope": "ours", "why": "店主说是合作的"})), rep("好，重新看起来了"), rep("不用做什么")]
    d.operator_says("把路人这个聊天重新看起来")
    assert marks(d)[OTHER]["scope"] == "ours" and marks(d)[OTHER]["why"] == "店主说是合作的"
    assert "这一句话处理完以后生效" in tool_result(d, 1)[1]
    d.look(OTHER)
    assert len(d.client.calls) == 3 and "私聊，ref " + OTHER in d.first_text(2) and SAYING not in d.first_text(2)


def test_an_ignore_made_while_the_chat_waits_takes_it_off_the_waiting_list(d):
    d.relay.event(OTHER, "other", at=T0)
    d.step()
    assert OTHER in d.w.state["pending"]
    d.client.replies += [rep("", ("chat_scope", {"chat": OTHER, "scope": "ignore", "why": "闲聊"})), rep("好")]
    d.operator_says("路人那个聊天不用看了")
    assert OTHER not in d.w.state["pending"]
    d.step(100)
    assert len(d.client.calls) == 2                                            # (only the operator's turn)


# ── the state file ──

def test_marks_are_saved_with_the_state_and_survive_a_restart(d):
    mark_by_look(d, OTHER, "ignore", "朋友闲聊")
    mark_by_look(d, GROUP, "ours", "达人的群")
    d.client.replies += [rep("拿不准")]
    d.look(HER)
    saved = json.loads((d.settings.agent_home / "watch.json").read_text(encoding="utf-8"))["marks"]
    assert saved[OTHER]["scope"] == "ignore" and saved[GROUP]["scope"] == "ours" and "first_at" in saved[HER]
    w2 = d.restart()
    assert w2.scopes.of(OTHER, d.clock()) == scope.IGNORE and w2.scopes.of(GROUP, d.clock()) == scope.OURS and w2.scopes.of(HER, d.clock()) == scope.WAIT
    d.look(OTHER, wait=50)
    d.look(HER, wait=50)
    assert len(d.client.calls) == 5                                            # (nothing new was looked at after the restart)


def test_a_corrupt_mark_is_ignored_and_the_rest_of_the_file_is_kept(d):
    d.w._save()
    path = d.settings.agent_home / "watch.json"
    state = json.loads(path.read_text(encoding="utf-8"))
    state["marks"] = {HER: {"scope": "ignore", "scope_at": T0, "why": "闲聊", "last_run": T0},     # (good)
                      GROUP: {"scope": "banned", "scope_at": T0},                                  # (a scope that is none of the two)
                      OTHER: {"scope": "ignore"},                                                  # (an ignore without its day)
                      "ab" * 6: {"scope": 5, "last_run": "x", "first_at": [1]},                    # (wrong types)
                      "cd" * 6: "nonsense"}
    path.write_text(json.dumps(state), encoding="utf-8")
    w2 = d.restart()
    assert not (d.settings.agent_home / "watch.json.bad").exists()
    assert w2.state["marks"][HER] == {"scope": "ignore", "scope_at": T0, "why": "闲聊", "last_run": T0}
    assert w2.state["marks"][GROUP] == {} and w2.state["marks"][OTHER] == {} and w2.state["marks"]["ab" * 6] == {}
    assert w2.scopes.of(OTHER, d.clock()) == scope.FIRST and w2.scopes.of(GROUP, d.clock()) == scope.FIRST
    assert w2.scopes.of(HER, d.clock()) == scope.IGNORE


@pytest.mark.parametrize("bad", ['{"looks": ["x"]}', '{"firsts": 5}', '{"ignored": [{"label": 1}]}', '{"ignored_at": "x"}', '{"marks": [1]}'])
def test_a_state_file_with_wrong_types_in_the_new_parts_starts_clean_and_is_kept_aside(d, bad):
    d.w._save()
    (d.settings.agent_home / "watch.json").write_text(bad, encoding="utf-8")
    w2 = d.restart()
    assert (d.settings.agent_home / "watch.json.bad").read_text(encoding="utf-8") == bad and w2.state["cursor"] == 0 and w2.state["looks"] == []


def test_the_marks_of_unmarked_chats_are_pruned_to_200_but_the_ones_with_a_scope_or_a_live_snooze_stay(d):
    for i in range(300):
        marks(d)[f"{i:012x}"] = {"last_run": float(i)}
    marks(d)["f" * 12] = {"scope": "ignore", "scope_at": d.clock(), "why": "x", "last_run": 0.0}
    marks(d)["e" * 12] = {"first_at": d.clock(), "last_run": 0.0}
    d.w._save()
    assert len(marks(d)) == 202 and "f" * 12 in marks(d) and "e" * 12 in marks(d) and f"{299:012x}" in marks(d) and f"{0:012x}" not in marks(d)


# ── S4: the hour's allowance ──

def test_at_most_12_first_looks_an_hour_the_rest_wait_oldest_first_and_there_is_no_busy_wait(d):
    d.settings.first_looks_per_hour = 12
    d.restart()
    refs = more_chats(d, 14)
    d.client.replies += [rep("拿不准") for _ in range(14)]
    for ref in refs[:12]:
        d.relay.event(ref, "other", at=T0)
    d.step()
    d.step(10)
    for ref in refs[12:]:
        d.relay.event(ref, "other", at=T0 + 10)
    d.step()
    d.step(30)
    assert looked(d) == refs[:12]
    assert set(d.w.state["pending"]) == set(refs[12:])
    assert d.w._wait() == watch.POLL_WAIT_SEC                                  # (they wait for a place: the poll is not asked to answer at once)
    polls = len([1 for m, p in d.relay.log if p == "/relay/events"])
    d.step(100)
    assert len([1 for m, p in d.relay.log if p == "/relay/events"]) == polls + 1 and len(d.client.calls) == 12
    d.step(3600)
    assert looked(d) == refs                                                    # (an hour after the first ones, the oldest waiting first)
    assert d.w.state["pending"] == {} and len(d.w.state["firsts"]) == 2


def test_a_chat_that_is_ours_is_not_held_back_by_the_first_look_allowance(d):
    d.settings.first_looks_per_hour = 12
    d.restart()
    refs = more_chats(d, 13)
    d.client.replies += [rep("拿不准") for _ in range(13)]
    ours = more_chats(d, 1, start=0x60, ours=True)[0]
    d.client.replies += [rep("不用做什么")]
    for ref in refs:
        d.relay.event(ref, "other", at=T0)
    d.relay.event(ours, "other", at=T0)
    d.step()
    d.step(25)
    assert ours in looked(d) and refs[12] not in looked(d) and len(d.client.calls) == 13


def test_at_most_40_looks_an_hour_in_all_the_rest_wait_and_the_operator_is_told_once_an_hour(d):
    d.settings.looks_per_hour = 40
    d.restart()
    refs = more_chats(d, 45, ours=True)
    d.client.replies += [rep("不用做什么") for _ in range(100)]
    for ref in refs:
        d.relay.event(ref, "other", at=T0)
    d.step()
    d.step(25)
    assert len(d.client.calls) == 40 and looked(d) == refs[:40] and set(d.w.state["pending"]) == set(refs[40:])
    assert d.told() == ["这一小时已经看了 40 次聊天，后面的 5 个先等着"]
    for _ in range(5):
        d.step(100)
    assert len(d.client.calls) == 40 and d.told() == ["这一小时已经看了 40 次聊天，后面的 5 个先等着"]
    d.step(3600)
    assert looked(d) == refs and d.w.state["pending"] == {}                     # (an hour after the first ones: the five, in order)
    assert len(d.told()) == 1
    for ref in refs[:40]:                                                       # a second burst in the next hour: 35 places are left, 5 chats wait
        d.relay.event(ref, "other", at=T0 + 4000)
    d.step()
    d.step(25)
    assert len(d.client.calls) == 45 + 35 and d.told()[-1] == "这一小时已经看了 40 次聊天，后面的 5 个先等着"


def test_the_operators_turns_are_not_counted_in_the_hours_allowance(d):
    d.client.replies += [rep("好") for _ in range(50)]
    for i in range(45):
        d.operator_says(f"第{i}句话")
    assert d.w.state["looks"] == [] and len(d.client.calls) == 45


def test_the_looks_of_the_hour_survive_a_restart(d):
    d.settings.looks_per_hour = 40
    d.restart()
    refs = more_chats(d, 41, ours=True)
    d.client.replies += [rep("不用做什么") for _ in range(60)]
    for ref in refs[:40]:
        d.relay.event(ref, "other", at=T0)
    d.step()
    d.step(25)
    assert len(d.client.calls) == 40
    d.restart()
    d.relay.event(refs[40], "other", at=T0)
    d.step()
    d.step(25)
    assert len(d.client.calls) == 40 and refs[40] in d.w.state["pending"]       # (a restart is no fresh allowance)
    d.step(3600)
    assert len(d.client.calls) == 41


def test_the_allowance_is_a_rolling_hour_not_a_calendar_hour():
    state = {"looks": [], "firsts": []}
    p = pace.Pace(state)
    assert (p.limit, p.first_limit) == (120, 40)
    for i in range(pace.LOOKS_PER_HOUR):
        p.note(False, 1000.0 + i)
    wait, why = p.wait(False, 1500.0)
    assert why == pace.ALL and wait == pytest.approx(1000.0 + 3600 - 1500)                      # (the oldest leaves the window at 4600)
    assert p.wait(False, 4600.5) == (0.0, "")
    for i in range(pace.FIRST_LOOKS_PER_HOUR):
        p.note(True, 5000.0 + i)
    assert p.wait(True, 5100.0)[1] == pace.FIRSTS and p.wait(False, 5100.0) == (0.0, "")
    assert p.wait(True, 5000.0 + 3600) == (0.0, "")
    state["looks"] = [9000.0]                                                   # (a time in the future: the clock was set back)
    assert p.wait(False, 100.0) == (0.0, "") and state["looks"] == [100.0]
    assert p.tell_due(10.0) is True and p.tell_due(10.0 + 3599) is False and p.tell_due(10.0 + 3600) is True


# ── the pieces ──

def test_clean_mark_keeps_what_is_right_and_nothing_else():
    assert scope.clean_mark({"scope": "ours", "last_run": 5, "foo": 1}) == {"last_run": 5.0, "scope": "ours", "why": ""}
    assert scope.clean_mark({"scope": "ignore", "scope_at": 7, "why": "  闲聊\n群 "}) == {"scope_at": 7.0, "scope": "ignore", "why": "闲聊 群"}
    assert scope.clean_mark({"scope": "ignore"}) == {} and scope.clean_mark([1]) == {} and scope.clean_mark(None) == {}
    assert scope.clean_mark({"last_run": True, "spoke_at": float("nan"), "first_at": float("inf")}) == {}
    assert len(scope.clean_mark({"scope": "ours", "why": "字" * 500})["why"]) == scope.WHY_MAX
