"""P14 补: what the console's buttons do, said in WeChat (src/agent/ops/wechat.py and the door), with the console switched off.
「取消 N 口径不对」 cancels through the ordinary 「取消 N」 and keeps the reason with the feedback row (and tells the operator's
session); said after a bare 「取消 N」 the reason is added to that cancel; 「改成 N：新的话」 files the reply again (a new card,
the old item cancelled); 「改 N：……」 cancels and hands his words to the model.  A short number quoting a card is one of its
items.  Against the fake relay and the scripted model; every word is invented."""

import datetime

import pytest

from agent_wechat_support import HER, OTHER
from test_agent_loop import rep
from test_agent_watch import C, Door

from src.agent import settings as settings_mod
from src.agent import watch as watch_mod
from src.agent.base import Ctx
from src.agent.ops import door as ops_door
from src.agent.ops.wechat import parse_change, parse_reason, tag_of


@pytest.fixture
def d(tmp_path, monkeypatch):
    door = Door(tmp_path, monkeypatch)
    assert not settings_mod.ops_console_of(door.settings)["enabled"]           # (no console: WeChat alone)
    yield door
    door.stop()


def quote_of(bundle):
    return f"{C}确认卡 #{bundle}（1 项；测试）\n1. 发微信 · 「小美测试」私聊"


def rows(d):
    return d.w.ops_store.feedback()


def notes(d):
    return " ".join(b["text"] for m in d.w._operator().history for b in m["content"] if b.get("type") == "text")


# ── reading his words ────────────────────────────────────────────────────────────────────────────────────────────────

@pytest.mark.parametrize("text, cmd, tag, reason", [
    ("取消 5012 口径不对", "取消 5012", "口径不对", ""),
    ("取消 5012 口径不对，赠品是挂饰", "取消 5012", "口径不对", "赠品是挂饰"),
    ("取消 5012 的 1、3，认错款了 是黑色那款", "取消 5012 的 1、3", "认错款", "认错款了 是黑色那款"),
    ("取消5012赠品不对", "取消5012", "口径不对", "赠品不对"),
    ("取消 5012 的 1 3 我自己发了", "取消 5012 的 1 3", "已手动处理", "我自己发了"),
    ("不发 5012 她已经买了", "不发 5012", "其他", "她已经买了"),
    ("取消 ５０１２ 其他 太晚了", "取消 5012", "其他", "太晚了"),
])
def test_a_cancel_with_its_reason_is_read_as_the_command_and_the_reason(text, cmd, tag, reason):
    got = parse_reason(text)
    assert (got.cmd, got.bundle, got.tag, got.reason) == (cmd, 5012, tag, reason)


@pytest.mark.parametrize("text", ["取消 5012", "取消 5012 3", "取消 5012\n口径不对", "不发了，她买了", "取消吧", "执行 5012 好的",
                                  pytest.param("取消 5012 " + "很" * 200, id="reason-too-long")])
def test_what_is_not_a_cancel_with_a_reason_is_left_alone(text):
    assert parse_reason(text) is None


@pytest.mark.parametrize("text, cmd, tag, reason", [
    ("取消，口径不对", "取消 5012", "口径不对", ""),
    ("不发了 她已经买了", "取消 5012", "其他", "她已经买了"),
    ("取消第2项 认错款", "取消 5012 的 2", "认错款", ""),
    ("取消 3 口径不对", "取消 5012 的 3", "口径不对", ""),                     # (quoting a card, 3 is its item 3)
    ("取消 5011 口径不对", "取消 5011", "口径不对", ""),                        # (a card's own number is that card)
])
def test_quoting_a_card_the_card_is_that_one_and_a_short_number_its_item(text, cmd, tag, reason):
    got = parse_reason(text, 5012)
    assert (got.cmd, got.tag, got.reason) == (cmd, tag, reason)


@pytest.mark.parametrize("text, quoted, text_mode, bundle, items, words", [
    ("改成 5012：新的话", None, True, 5012, "", "新的话"),
    ("改成 #5012 的 2：新的话\n第二行", None, True, 5012, "2", "新的话\n第二行"),
    ("改 5012：快递改顺丰", None, False, 5012, "", "快递改顺丰"),
    ("改 5012 的 1、2，都改顺丰", None, False, 5012, "1、2", "都改顺丰"),
    ("改成：新的话", 5012, True, 5012, "", "新的话"),
    ("改第2项：语气软一点", 5012, False, 5012, "2", "语气软一点"),
    ("改 2：语气软一点", 5012, False, 5012, "2", "语气软一点"),
])
def test_a_change_names_the_card_and_says_the_new_words_or_what_to_change(text, quoted, text_mode, bundle, items, words):
    got = parse_change(text, quoted)
    assert (got.text, got.bundle, got.items, got.words) == (text_mode, bundle, items, words)


@pytest.mark.parametrize("text, quoted", [("改一下表格", None), ("改 5012 快递", None), ("改 5012：", None), ("改成：新的话", None),
                                          pytest.param("改成 5012：" + "字" * 2001, None, id="change-too-long")])
def test_a_change_without_a_card_or_a_colon_is_ordinary_words(text, quoted):
    assert parse_change(text, quoted) is None


def test_a_reasons_tag_is_its_first_word_or_guessed_from_its_words():
    assert tag_of("口径不对") == ("口径不对", "")
    assert tag_of("已手动处理，我发过了") == ("已手动处理", "我发过了")
    assert tag_of("认错款了") == ("认错款", "认错款了")
    assert tag_of("快递应该发顺丰") == ("口径不对", "快递应该发顺丰")
    assert tag_of("明天再说") == ("其他", "明天再说")


def test_these_lines_are_commands_that_run_alone():
    assert watch_mod._is_approval_line({"text": "取消 5001 口径不对"})
    assert watch_mod._is_approval_line({"text": "改成 5001：新的话"})
    assert watch_mod._is_approval_line({"text": "改：客气一点", "quote": quote_of(5001)})
    assert not watch_mod._is_approval_line({"text": "改：客气一点"})
    assert not watch_mod._is_approval_line({"text": "改一下表格"})


@pytest.mark.parametrize("truncated", [False, True], ids=["whole", "cut-in-item"])
@pytest.mark.parametrize("reply", ["执行", "取消", "执行1", "取消 口径不对", "改：客气一点", "改成：新的话"])
def test_flat_wechat_quote_routes_the_reply_to_the_card(d, reply, truncated):
    d.propose(HER, text="原来的话测试")
    if reply == "执行1":
        d.propose(OTHER, text="第二项测试")
    quote = " ".join((C + d.proposals.card("x1", 1)).split())
    if truncated:
        quote = quote[:quote.index("原来的话") + 2]
    assert watch_mod._is_approval_line({"text": reply, "quote": quote})
    if reply == "改：客气一点":
        d.client.replies += [rep("好")]
    d.operator_says(reply, quote=quote)
    if reply.startswith("执行"):
        assert d.relay.sends_to(HER) == ["原来的话测试"]
        if reply == "执行1":
            assert d.item(5001, 2)["state"] == "proposed" and not d.relay.sends_to(OTHER)
    else:
        assert d.item(5001)["state"] == "cancelled" and not d.relay.sends_to(HER)
        if reply == "取消 口径不对":
            assert rows(d)[0]["tag"] == "口径不对"
        elif reply == "改成：新的话":
            assert d.item(5002)["payload"]["messages"] == ["新的话"]
        elif reply == "改：客气一点":
            asked = d.client.calls[0]["messages"][-1]["content"][0]["text"]
            assert "确认卡 #5001 第 1 项取消了" in asked and "他要改的：客气一点" in asked
            return
    assert not d.client.calls


# ── 「取消 N 原因」 ────────────────────────────────────────────────────────────────────────────────────────────────────

def test_a_cancel_with_a_reason_cancels_keeps_the_reason_and_tells_the_session(d):
    d.propose(HER, text="不该发的测试")
    d.operator_says("取消 5001 口径不对，双十二的价已经过了")
    assert d.item()["state"] == "cancelled" and d.relay.sends_to(HER) == [] and d.client.calls == []
    row = rows(d)[0]
    assert (row["source"], row["verdict"], row["tag"], row["reason"]) == ("wechat", "rejected", "口径不对", "双十二的价已经过了")
    told = d.told()[-1]
    assert told.startswith("取消了 #5001") and "原因记下了（口径不对：双十二的价已经过了）" in told
    assert "店主在微信里取消了确认卡 #5001" in notes(d) and "双十二的价已经过了" in notes(d)


def test_quoting_the_card_its_cancel_takes_the_reason(d):
    d.propose(HER, text="她买过了的测试")
    d.operator_says("不发了，她已经买了", quote=quote_of(5001))
    assert d.item()["state"] == "cancelled"
    assert (rows(d)[0]["tag"], rows(d)[0]["reason"]) == ("其他", "她已经买了")


def test_a_reason_said_after_a_bare_cancel_is_added_to_it(d):
    d.propose(HER, text="先取消再说原因的测试")
    d.operator_says("取消 5001")
    assert "回「取消 5001 口径不对」这样补一句" in d.told()[-1]                # (how to give one: once a day)
    assert (rows(d)[0]["tag"], rows(d)[0]["reason"]) == ("", "")
    d.operator_says("取消 5001 认错款，是黑色那顶")
    assert len(rows(d)) == 1 and (rows(d)[0]["tag"], rows(d)[0]["reason"]) == ("认错款", "是黑色那顶")
    assert "原因补记上了" in d.told()[-1] and "是黑色那顶" in notes(d)


def test_the_hint_comes_once_a_day(d):
    d.propose(HER, text="第一张测试", session="s1")
    d.propose(OTHER, text="第二张测试", session="s2")
    d.operator_says("取消 5001")
    d.operator_says("取消 5002")
    assert "补一句" in d.told()[-2] and "补一句" not in d.told()[-1]
    assert d.w._ops_hint_day


def test_a_reason_for_a_card_that_was_approved_is_only_the_cancels_answer(d):
    d.propose(HER, text="已经发了的测试")
    d.operator_says("执行 5001")
    d.operator_says("取消 5001 口径不对")
    assert d.relay.sends_to(HER) == ["已经发了的测试"] and "没有" in d.told()[-1] and "原因" not in d.told()[-1]
    assert [r["verdict"] for r in rows(d)] == ["approved"]


# ── 「改成 N：新的话」 ─────────────────────────────────────────────────────────────────────────────────────────────────

def test_new_words_for_a_reply_file_a_new_card_and_cancel_the_old_one(d):
    d.propose(HER, text="原来的话测试")
    d.operator_says("改成 5001：改过的话测试\n\n第二条测试")
    assert d.item(5001)["state"] == "cancelled" and d.item(5002)["state"] == "proposed"
    assert d.item(5002)["payload"]["messages"] == ["改过的话测试", "第二条测试"] and d.relay.sends_to(HER) == []
    row = rows(d)[0]
    assert (row["source"], row["verdict"], row["before"], row["after"], row["replaced_by"]) == \
        ("wechat", "modified", "原来的话测试", "改过的话测试\n\n第二条测试", "#5002 第 1 项")
    told = d.told()
    assert told[0].startswith(C + "确认卡 #5002") and told[-1].startswith("改好了：原来的 #5001 第 1 项作废")
    assert not any(t.startswith(ops_door.MARK) for t in told) and d.client.calls == []
    assert "店主在微信里改了确认卡 #5001" in notes(d)
    d.operator_says("执行 5002")
    assert d.relay.sends_to(HER) == ["改过的话测试", "第二条测试"]


def test_quoting_the_card_new_words_need_no_number(d):
    d.propose(HER, text="原来的话测试")
    d.operator_says("改成：引用改的话测试", quote=quote_of(5001))
    assert d.item(5001)["state"] == "cancelled" and d.item(5002)["payload"]["messages"] == ["引用改的话测试"]


def test_words_that_did_not_change_or_cannot_be_sent_leave_the_item_waiting(d):
    d.propose(HER, text="原来的话测试")
    d.operator_says("改成 5001：原来的话测试")
    assert d.told()[-1] == "话没有改：要发就直接回「执行 5001」。"
    d.operator_says("改成 5001：加我电话 13912345678 测试")
    assert "没能列上卡" in d.told()[-1] and d.item(5001)["state"] == "proposed" and rows(d) == []


def test_a_card_of_two_replies_asks_which_one(d):
    d.propose(HER, text="第一项测试")
    d.propose(OTHER, text="第二项测试")
    d.operator_says("改成 5001：新的话测试")
    assert "#5001 上有 2 项在等批" in d.told()[-1] and d.item(5001, 1)["state"] == "proposed"
    d.operator_says("改成 5001 的 2：新的话测试")
    assert d.item(5001, 1)["state"] == "proposed" and d.item(5001, 2)["state"] == "cancelled"
    assert d.item(5002)["payload"]["messages"] == ["新的话测试"]


def test_a_reply_for_later_is_changed_by_saying_how(d):
    at = (datetime.datetime.now() + datetime.timedelta(hours=2)).strftime("%Y-%m-%d %H:%M")
    ctx = Ctx(settings=d.settings, session="x1", workspace=d.settings.workspace, proposals=d.proposals, turn=1)
    assert not d.registry.call(ctx, "propose_scheduled_send", {"chat": HER, "text": "定时的测试", "deliver_at": at}).error
    d.operator_says("改成 5001：新的话测试")
    assert "不是现在就发的一条微信" in d.told()[-1] and "「改 5001 的 1：……」" in d.told()[-1]
    assert d.item(5001)["state"] == "proposed"


# ── 「改 N：……」 ──────────────────────────────────────────────────────────────────────────────────────────────────────

def test_a_change_cancels_and_hands_his_words_to_the_model(d):
    d.propose(HER, text="要重新提的测试")
    d.client.replies += [rep("", ("propose_wechat_send", {"chat": HER, "text": "按店主说的改了"})), rep("好")]
    d.operator_says("改 5001：语气客气一点")
    asked = d.client.calls[0]["messages"][-1]["content"][0]["text"]
    assert asked.startswith("店主在微信里把确认卡 #5001 第 1 项取消了") and "他要改的：语气客气一点" in asked
    assert "要重新提的测试" in asked
    assert d.item(5001)["state"] == "cancelled" and d.item(5002)["payload"]["messages"] == ["按店主说的改了"]
    row = rows(d)[0]
    assert (row["source"], row["verdict"], row["reason"]) == ("wechat", "modified", "语气客气一点")
    told = d.told()
    assert told[0] == "原来的 #5001 第 1 项作废了，已经交给助手按「语气客气一点」重新提议，新的确认卡等你批。"
    assert any(t.startswith(C + "确认卡 #5002") for t in told)


def test_a_change_of_a_whole_card_redoes_every_waiting_item(d):
    d.propose(HER, text="第一项测试")
    d.propose(OTHER, text="第二项测试")
    d.client.replies += [rep("好")]
    d.operator_says("改 5001：都客气一点")
    asked = d.client.calls[0]["messages"][-1]["content"][0]["text"]
    assert "第 1、2 项取消了" in asked and "重新提议这几项" in asked and "第一项测试" in asked and "第二项测试" in asked
    assert d.item(5001, 1)["state"] == d.item(5001, 2)["state"] == "cancelled"
    assert [r["verdict"] for r in rows(d)] == ["modified", "modified"]


def test_a_change_of_what_is_settled_or_not_there_does_nothing(d):
    d.propose(HER, text="已经发了的测试")
    d.operator_says("执行 5001")
    d.operator_says("改 5001：客气一点")
    assert "没有还在等批的项" in d.told()[-1]
    d.operator_says("改 5001 的 1：客气一点")
    assert "现在是「已做好」" in d.told()[-1] and "什么都没动。" in d.told()[-1]
    d.operator_says("改成 5999：新的话")
    assert d.told()[-1] == "没有 #5999 这张确认卡：什么都没动。"
    assert d.client.calls == [] and [r["verdict"] for r in rows(d)] == ["approved"]
