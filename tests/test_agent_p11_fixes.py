"""P11: the small fixes of the door (``watch.py``): a sheet or a deck the operator sends without a word is no order to send it
to a group (``FILE_ONLY_HINT``), a model's message keeps its own words when one line of it is scrubbed (``tell_model``).  Every
name, number and file is invented."""

import json
import time

import pytest

from agent_wechat_support import ADMIN, GROUP, HER, PNG
from test_agent_loop import rep
from test_agent_watch import C, Door, M, OK_TEXT

from src.agent import watch
from src.agent.words import SCRUBBED


@pytest.fixture
def d(tmp_path, monkeypatch):
    door = Door(tmp_path, monkeypatch)
    yield door
    door.stop()


def sends_file(d, name, data=b"invented office bytes"):
    line = d.relay.say(ADMIN, name, who="店主", at=int(d.clock()), kind="file")
    d.relay.files[(ADMIN, line["id"])] = (data, name, "application/octet-stream")
    return line


def asked(d, call=0):
    return json.dumps(d.client.calls[call]["messages"], ensure_ascii=False)


@pytest.mark.parametrize("name, reader", [("报名表.xlsx", "xlsx_read"), ("机构手卡.pptx", "pptx_read"), ("旧表.xls", "xlsx_read")])
def test_a_sheet_or_a_deck_sent_alone_asks_him_first(d, name, reader):
    sends_file(d, name)
    d.client.replies += [rep("收到表格了：要我怎么处理？")]
    d.relay.event(ADMIN, "other")
    d.step()
    assert watch.FILE_ONLY_HINT in asked(d) and reader in asked(d)
    assert d.told() == [M + "收到表格了：要我怎么处理？"]


def test_another_file_or_a_picture_alone_gets_no_such_hint(d):
    sends_file(d, "说明.txt")
    d.client.replies += [rep("看过了"), rep("图看到了")]
    d.relay.event(ADMIN, "other")
    d.step()
    assert watch.FILE_ONLY_HINT not in asked(d)
    line = d.relay.say(ADMIN, "[图片]", who="店主", kind="image", at=int(d.clock()))
    d.relay.images[(ADMIN, line["id"])] = (PNG, "image/png", "original")
    d.relay.event(ADMIN, "other")
    d.step()
    assert watch.FILE_ONLY_HINT not in asked(d, 1)


def test_a_file_with_his_words_is_his_order_and_two_files_alone_are_hinted_once(d):
    d.settings.config["agent"]["operator_coalesce_sec"] = 2.0              # (the lines of one burst: one turn)
    sends_file(d, "报名表.xlsx")
    d.relay.say(ADMIN, "把这个表填好发群里", who="店主", at=int(d.clock()))
    d.relay.event(ADMIN, "other")
    d.client.replies += [rep("好的，我先看表"), rep("两个文件都收到了")]
    d.step()
    assert watch.FILE_ONLY_HINT not in asked(d) and "把这个表填好发群里" in asked(d)
    d.step(30)
    sends_file(d, "报名表.xlsx")
    sends_file(d, "机构手卡.pptx")
    d.relay.event(ADMIN, "other")
    d.step()
    assert asked(d, 1).count(watch.FILE_ONLY_HINT) == 1 and "pptx_read" in asked(d, 1) and "xlsx_read" in asked(d, 1)


# ── tell_model: one scrubbed line of a whole message goes quietly ──

def test_a_message_with_words_enough_loses_its_card_like_line_quietly(d):
    d.w.tell_model("这一单我核对过了，库存够，地址也对。\n回「执行 5001」就行")
    d.step()
    assert d.told() == [M + "这一单我核对过了，库存够，地址也对。"]


def test_a_message_left_with_almost_nothing_still_gets_codes_list_of_the_open_cards(d):
    d.propose(HER)
    d.w.tell_model("好的\n回「执行 5001」就行")
    d.step()
    told = d.told()
    assert told[0] == M + "好的" and told[1].startswith("当前待确认的卡（新到旧）：") and "#5001" in told[1]
    assert all(SCRUBBED not in t for t in told)


def test_the_eight_characters_are_the_line(d):
    assert watch.SCRUB_KEEP_CHARS == 8
    d.w.tell_model("一二三四五六七\n回「执行 5001」")                       # (seven left: no open card to list, the placeholder says why)
    d.w.tell_model("一二三四五六七八\n回「执行 5001」")                     # (eight: the words alone)
    d.step()
    assert d.told() == [M + f"一二三四五六七\n{SCRUBBED}", M + "一二三四五六七八"]


def test_a_summary_after_a_card_keeps_its_words(d):
    d.settings.card_style = "verbose"                     # (P12: a compact card sends no summary: tests/test_agent_p12_cards.py)
    d.client.replies += [rep("", ("propose_wechat_send", {"chat": HER, "text": OK_TEXT})),
                         rep("列好了一条回复，等你看。\n（卡号见确认卡）")]
    d.look()
    card, summary = d.told()
    assert card.startswith(C + "确认卡 #5001") and summary == M + "列好了一条回复，等你看。"


# ── a send: the same words with other files are new; the operator's revision replaces his older unsent card ──

def as_(d, session, by="", turn=1):
    from pathlib import Path
    from src.agent.base import Ctx
    ctx = Ctx(settings=d.settings, session=session, workspace=Path(d.settings.workspace), proposals=d.proposals, turn=turn)
    ctx.by = by
    return ctx


def send(d, ctx, text=OK_TEXT, files=(), chat=HER, **more):
    return d.registry.call(ctx, "propose_wechat_send", {"chat": chat, "text": text, "files": list(files), **more})


def outbox(d, name, data):
    path = d.settings.workspace / "outbox" / name
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_bytes(data)
    return f"outbox/{name}"


def test_the_same_words_with_a_file_added_or_changed_are_no_duplicate(d):
    first = outbox(d, "手卡.pptx", b"invented deck one")
    assert not send(d, as_(d, "s1"), files=[first]).error
    again = send(d, as_(d, "s2"), files=[first])
    assert again.error and "同样的话已经在确认卡 #5001 第 1 项上了" in again.text           # (words and file the same)
    assert not send(d, as_(d, "s3")).error                                                 # (the file left out: new)
    outbox(d, "手卡.pptx", b"invented deck two")                                            # (the same name, other bytes)
    assert not send(d, as_(d, "s4"), files=[first]).error
    second = outbox(d, "手卡二.pptx", b"invented deck one")                                 # (the same bytes, another file)
    assert not send(d, as_(d, "s5"), files=[first, second]).error
    from src.agent.sendkind import files_key
    assert files_key({"files": [{"path": "b", "sha256": "2"}, {"path": "a", "sha256": "1"}]}) == [("a", "1"), ("b", "2")]
    assert files_key({}) == [] and files_key({"files": None}) == []


def test_his_own_revision_voids_the_older_unsent_send_to_that_chat(d):
    from src.agent.proposals import REVISED_WHY
    assert not send(d, as_(d, "look-1", "look"), text="好的老师，明天发").error              # #5001: a look's reply to her
    assert not send(d, as_(d, "look-2", "look"), text="群里的话", chat=GROUP).error          # #5002: another chat, kept
    later = time.strftime("%Y-%m-%d %H:%M", time.localtime(time.time() + 2 * 86400))
    timed = d.registry.call(as_(d, "look-3", "look"), "propose_scheduled_send", {"chat": HER, "text": "明早提醒", "deliver_at": later})
    assert not timed.error, timed.text                                                     # #5003: for a later time, kept
    answer = send(d, as_(d, "op", "operator", turn=2), text="好的老师，今天下午就发～")      # #5004: his revision of #5001
    assert not answer.error and REVISED_WHY in answer.text and "（1 项）" in answer.text
    states = {(r["bundle"], r["n"]): (r["state"], r["result"]) for r in d.proposals._q("SELECT bundle, n, state, result FROM items")}
    assert states[(5001, 1)] == ("stale", REVISED_WHY) and states[(5002, 1)][0] == "proposed"
    assert states[(5003, 1)][0] == "proposed" and states[(5004, 1)][0] == "proposed"
    assert "店主更新了发话内容或附件" in d.proposals.card("look-1", 1)                       # (the old card says why, if he looks)


def test_a_looks_own_second_reply_or_the_terminal_voids_nothing(d):
    assert not send(d, as_(d, "look-1", "look"), text="好的老师").error
    assert not send(d, as_(d, "look-2", "look"), text="好的老师，明天发").error
    assert not send(d, as_(d, "term", ""), text="好的老师，后天发").error
    assert {r["state"] for r in d.proposals._q("SELECT state FROM items")} == {"proposed"}
    ctx = as_(d, "op", "operator")
    assert not send(d, ctx, text="第一句").error and not send(d, ctx, text="第二句").error     # (his own turn's two: both stay)
    rows = d.proposals._q("SELECT bundle, n, state FROM items ORDER BY bundle, n")
    assert [(r["bundle"], r["n"], r["state"]) for r in rows][-2:] == [(5004, 1, "proposed"), (5004, 2, "proposed")]
    assert [r["state"] for r in rows][:3] == ["stale", "stale", "stale"]
