"""PRM copilot, the second part: takeovers, send gates (8.1), holding replies, shipments,
numbers shown in full and the 90-day clean-up (8.2), and what the backend tells about own lines."""

import itertools
import json
import sqlite3
import time
from types import SimpleNamespace
from unittest.mock import Mock

import pytest

from test_prm import ADMIN, CREATOR, Bot, Clock, draft, pending_packet

from src.config import BotConfig, _validate_config
from src.db.schema import initialize_db
from src.db.store import MessageStore
from src.prm import deals, gates, pii, retention, service
from src.prm.deals import notice_text
from src.prm.service import HOLDING_TEXT, OWN_FILE_SEC, SETTLE_SEC, PrmService, apply_deal_action, reveal_numbers
from src.prm.store import PrmStore
from src.relay.store import PRM
from src.wechat.wcdb_backend import WcdbBackend

DAY = 86400


@pytest.fixture
def clock():
    return Clock()


@pytest.fixture
def bot(clock, tmp_path):
    b = Bot(clock, tmp_path)
    b.prm.register(CREATOR, "小美", "测试达人")
    yield b
    b.prm.stop()
    b.relay.stop()


_OWN_ROWS = itertools.count(1)


def own(b, text, ts=None, msg_type=1):
    """A line this WeChat account sent in the creator's chat (what the backend hands on): a row of its
    own, with its own message id (the same id handed on again is the same row, ``_match_own``)."""
    return {"message_id": f"own{next(_OWN_ROWS)}", "chat_id": CREATOR, "sender_id": "wxid_bot", "sender_name": "我",
            "content": text, "msg_type": msg_type, "is_group": False, "timestamp": b.clock.now if ts is None else ts}


def drafted(b, d=None, text="我是小美，手机 13812345678"):
    """The creator writes, the Mac drafts: the packet."""
    b.prm.handle(b.msg(text))
    job = b.worker_takes()
    b.finish(job["id"], d or draft())
    return b.prm.store.packet_for_job(job["id"])


# ── an operator replying by hand takes the chat over ──────────────────────

def test_the_bots_own_line_confirms_its_packet(bot):
    packet = drafted(bot)
    bot.prm.decide(packet["id"], "send")
    bot.prm.send_approved()
    assert bot.prm.store.packet(packet["id"])["outcome"] == "sent_unconfirmed"
    bot.prm.on_own_message(own(bot, "确认一下：小美，手机13812345678。"))      # WeChat shows what was sent
    assert bot.prm.store.packet(packet["id"])["outcome"] == "sent_confirmed"
    assert bot.prm.store.deal(1)["mode"] == "copilot"                         # no takeover


def test_our_line_read_back_twice_is_not_a_takeover(bot, clock):
    """微信发出约 1 秒后补上 server_id，以前的编号跟着变，同一行被读了两次、当成运营亲手回复（2026-10-27 联调）。
    现在一行一个编号：同一个编号再交来一次不是新的一句（不接管、不再记一次）；Mac 收到同一个事件两次也一样。"""
    packet = drafted(bot)
    bot.prm.decide(packet["id"], "send")
    bot.prm.send_approved()
    line = own(bot, "确认一下：小美，手机13812345678。")
    bot.prm.on_own_message(line)                                              # read back: confirmed
    assert bot.prm.store.packet(packet["id"])["outcome"] == "sent_confirmed"
    clock.now += 1
    bot.prm.on_own_message(dict(line))                                        # the same row again
    bot.prm.on_own_message(dict(line, edge_operator=True))                    # (as the Mac would get it)
    assert bot.prm.store.deal(1)["mode"] == "copilot"
    assert not any(e["kind"] == "operator_message" for e in bot.prm.store.events(1, limit=20))
    typed = dict(own(bot, "我来回吧"), edge_operator=True)                     # Windows: an operator's line
    bot.prm.on_own_message(typed)
    clock.now += 1
    bot.prm.on_own_message(dict(typed))                                       # the same event handed on twice
    kinds = [e["kind"] for e in bot.prm.store.events(1, limit=20)]
    assert bot.prm.store.deal(1)["mode"] == "human"
    assert kinds.count("operator_message") == 1 and kinds.count("takeover") == 1


def test_a_line_without_an_id_is_known_by_its_words_and_the_second_it_was_written(bot, clock):
    """A line with no message id: the same words written the same second are the same row read again;
    the same words written later are another row, typed by hand (win review F4 (a))."""
    packet = drafted(bot)
    bot.prm.decide(packet["id"], "send")
    bot.prm.send_approved()
    line = {"chat_id": CREATOR, "content": "确认一下：小美，手机13812345678。", "msg_type": 1, "is_group": False,
            "timestamp": clock.now}
    bot.prm.on_own_message(line)                                              # read back: confirmed
    assert bot.prm.store.packet(packet["id"])["outcome"] == "sent_confirmed"
    clock.now += 5
    bot.prm.on_own_message(dict(line))                                        # the same row again: nothing
    assert bot.prm.store.deal(1)["mode"] == "copilot" and bot.prm.store.events(1) == []
    bot.prm.on_own_message({**line, "timestamp": clock.now})                  # the same words, written later
    assert bot.prm.store.deal(1)["mode"] == "human"
    # no id and no time: nothing to know the row by, so it is never taken for one read again
    assert service._row_key({"chat_id": CREATOR, "content": "好的", "msg_type": 1}) is None


def test_a_hand_typed_reply_gives_the_chat_to_a_person(bot, clock):
    packet = drafted(bot)
    bot.prm.on_own_message(own(bot, "小美你好，我是运营小王，电话 13900001111 有事找我"))
    deal = bot.prm.store.deal(1)
    assert deal["mode"] == "human" and deal["mode_until"] == clock.now + 120 * 60
    assert bot.prm.store.packet(packet["id"])["status"] == "superseded"
    [takeover, line] = bot.prm.store.events(1, limit=2)
    assert takeover["kind"] == "takeover" and line["kind"] == "operator_message"
    assert "〈手机" in line["detail"]["text"] and "13900001111" not in line["detail"]["text"]
    # while a person has it: recorded, never drafted
    bot.prm.handle(bot.msg("好的那我等你消息"))
    assert [j["id"] for j in bot.relay.store.list_jobs()] == [1]
    assert bot.prm.store.events(1, limit=1)[0]["kind"] == "creator_message"
    # time is up: copilot again, and the next draft hears what both sides said
    clock.now += 121 * 60
    bot.prm.handle(bot.msg("我收到样品啦"))
    job = bot.relay.store.get(2)
    history = json.loads(job["meta"])["history"]
    assert [h["who"] for h in history] == ["operator", "creator"]
    assert "运营小王" in history[0]["text"] and "等你消息" in history[1]["text"]
    assert bot.prm.store.deal(1)["mode"] == "copilot"
    assert any(e["kind"] == "mode_expired" for e in bot.prm.store.events(1))
    # told once: the creator writing on while job 2 runs is a follow-up, and if job 2
    # ends before reading it, the job made of it does not repeat the history
    job = bot.worker_takes()
    assert job["id"] == 2 and job["meta"]["history"] == history
    bot.prm.handle(bot.msg("在吗"))
    assert bot.relay.store.followups(2, 0)[0]["text"].endswith("在吗")
    bot.finish(2, draft())
    leftover = bot.relay.store.get(3)
    assert leftover["text"].endswith("在吗") and leftover["kind"] == PRM
    assert "history" not in json.loads(leftover["meta"]) and json.loads(leftover["meta"])["deal_id"] == 1


def test_old_own_lines_and_the_bots_files_are_not_a_takeover(bot, clock):
    bot.prm.on_own_message(own(bot, "上周说过的话", ts=clock.now - 7 * DAY))  # read late: recorded, too old to take over
    bot.prm._note_sent(CREATOR, file="/x/brief.png")                         # the bot sends a picture
    clock.now += OWN_FILE_SEC - 1
    bot.prm.on_own_message(own(bot, "[图片]", msg_type=3))                    # the brief the bot just sent
    bot.prm.on_own_message(own(bot, HOLDING_TEXT))                            # never sent: a person typed it
    assert bot.prm.store.deal(1)["mode"] == "human"
    events = [e["kind"] for e in bot.prm.store.events(1)]
    assert events.count("takeover") == 1 and events.count("operator_message") == 2


def material(b, *names):
    """A draft of files only (``names``), approved and sent: the packet."""
    p = pending_packet(b, draft(reply_draft="", message_kind="material", attachments_to_send=[f"assets/{n}" for n in names]),
                       files=[(n, b"x") for n in names])
    b.prm.decide(p["id"], "send")
    b.prm.send_approved()
    assert [path.rsplit("/", 1)[-1] for _, path in b.files] == list(names)
    return p


def test_a_file_the_bot_sent_covers_one_row_of_its_own_kind(bot, clock):
    """win review F4 (b): after the bot sent a file, any picture, voice message or sticker of this
    account in that chat for ten minutes was taken for the bot's, as often as it came.  Now one file
    sent covers one row, of its own kind: the PDF's row is the bot's; the operator's picture (even
    one read before the PDF), voice message and sticker from the phone are a person's."""
    p = material(bot, "合作说明.pdf")
    clock.now += 2
    bot.prm.on_own_message(own(bot, "[图片]", msg_type=3))                    # the operator's, first
    assert bot.prm.store.deal(1)["mode"] == "human"
    bot.prm.on_own_message({**own(bot, "[文件] 合作说明.pdf", msg_type=49), "file_name": "合作说明.pdf"})
    assert bot.prm.store.packet(p["id"])["outcome"] == "sent_confirmed"     # the bot's PDF
    clock.now += 60
    bot.prm.on_own_message(own(bot, "[语音] 我到了", msg_type=34))
    bot.prm.on_own_message(own(bot, "[表情]", msg_type=47))
    bot.prm.on_own_message({**own(bot, "[文件] 合作说明.pdf", msg_type=49), "file_name": "合作说明.pdf"})
    kinds = [e["kind"] for e in bot.prm.store.events(1)]
    assert kinds.count("operator_message") == 4                               # the PDF once more: by hand


def test_one_picture_sent_covers_one_picture(bot, clock):
    material(bot, "样品图.jpg")
    bot.prm.on_own_message(own(bot, "[图片]", msg_type=3))                    # the bot's picture
    assert bot.prm.store.deal(1)["mode"] == "copilot"
    clock.now += 30
    bot.prm.on_own_message(own(bot, "[图片]", msg_type=3))                    # one more, from the phone
    assert bot.prm.store.deal(1)["mode"] == "human"


def test_each_file_of_a_draft_covers_a_row_of_its_kind(bot, clock):
    """Two files: a picture and a PDF, each one row; a GIF may show as a picture or a sticker, an
    image WeChat sent as a file by its name; a link the operator shares is no file."""
    material(bot, "样品图.png", "动图.gif", "报价单.pdf")
    clock.now += 3
    bot.prm.on_own_message({**own(bot, "[链接] 店铺", msg_type=49), "special": {"type": "5", "title": "店铺"}})
    assert bot.prm.store.deal(1)["mode"] == "human"                          # a link: the operator's
    for row in ({**own(bot, "[文件] 报价单.pdf", msg_type=49), "file_name": "报价单.pdf"},
                own(bot, "[表情]", msg_type=47),                              # the GIF, as a sticker
                {**own(bot, "[文件] 样品图.png", msg_type=49), "file_name": "样品图.png"}):  # the picture, as a file
        bot.prm.on_own_message(row)
    assert [e["kind"] for e in bot.prm.store.events(1)].count("operator_message") == 1


def test_the_macs_read_back_of_a_file_is_ours_whatever_it_was(bot, clock):
    """Mac 端：Windows 已经按发送记录认出是我们发的（send_seen），拼成的消息只知道是个文件（类型 49）。"""
    p = material(bot, "样品图.jpg")
    bot.prm.on_own_message({"chat_id": CREATOR, "content": "", "msg_type": 49, "is_group": False,
                            "timestamp": clock.now, "edge_seen": True, "edge_event_id": 7})
    assert bot.prm.store.packet(p["id"])["outcome"] == "sent_confirmed"
    assert bot.prm.store.deal(1)["mode"] == "copilot"


def test_a_holding_reply_and_a_paused_deal_are_not_a_takeover(bot, clock):
    drafted(bot)
    clock.now += 11 * 60
    assert bot.prm.send_holding_replies() == 1
    bot.prm.on_own_message(own(bot, HOLDING_TEXT))                            # the bot's own holding reply
    assert bot.prm.store.deal(1)["mode"] == "copilot"
    apply_deal_action(bot.prm.store, "mode", {"deal_id": 1, "mode": "paused"}, now=clock.now, takeover_sec=7200)
    bot.prm.on_own_message(own(bot, "我亲手回一句"))
    assert bot.prm.store.deal(1)["mode"] == "paused"                          # paused stays paused
    kinds = [e["kind"] for e in bot.prm.store.events(1)]
    assert kinds[0] == "operator_message" and "takeover" not in kinds         # recorded for the next draft


def test_after_a_restart_only_lines_wechat_has_not_shown_yet_are_the_bots(bot, clock):
    first = drafted(bot, draft(message_kind="greeting", reply_draft="好的呀", slots={}))
    bot.prm.decide(first["id"], "send")
    bot.prm.send_approved()
    bot.prm.on_own_message(own(bot, "好的呀"))                                # read back: confirmed
    second = drafted(bot, draft(message_kind="greeting", reply_draft="稍等哈", slots={}), text="在吗")
    bot.prm.decide(second["id"], "send")
    bot.prm.send_approved()
    clock.now += 60
    restarted = PrmService(bot.prm._config, bot.relay, store=bot.prm.store, clock=clock, send=bot._send)
    restarted.on_own_message(own(bot, "稍等哈"))                              # sent before the restart
    assert bot.prm.store.packet(second["id"])["outcome"] == "sent_confirmed"
    assert bot.prm.store.deal(1)["mode"] == "copilot"
    restarted.on_own_message(own(bot, "好的呀"))                              # already seen: a person typed it
    assert bot.prm.store.deal(1)["mode"] == "human"


def test_a_draft_finishing_while_a_person_has_the_chat_is_not_offered(bot):
    bot.prm.handle(bot.msg("你好"))
    job = bot.worker_takes()
    bot.prm.on_own_message(own(bot, "我来回吧"))
    bot.finish(job["id"], draft())
    assert bot.prm.store.packet_for_job(job["id"])["status"] == "superseded"
    assert bot.prm.store.deal(1)["slots"]["收件人"] == "小美"                 # what it learned still counts


# ── 8.1: send gates ───────────────────────────────────────────────────────

def review_many(bot, kind, n, *, edit=None, d=None):
    for i in range(n):
        packet = drafted(bot, d or draft(message_kind=kind, reply_draft=f"第{i}条：好的", slots={}), text=f"消息{i}")
        if edit is not None and i == 0:
            assert bot.prm.decide(packet["id"], "edit", edit(packet["text"]))["ok"]
        else:
            assert bot.prm.decide(packet["id"], "send")["ok"]
        bot.prm.send_approved()


def test_a_kind_goes_auto_after_18_of_20_sent_unchanged(bot):
    review_many(bot, "greeting", 19)
    assert bot.prm.store.gate("greeting")["route"] == "review"
    review_many(bot, "greeting", 1)
    assert bot.prm.store.gate("greeting")["route"] == "auto"
    packet = drafted(bot, draft(message_kind="greeting", reply_draft="好的收到～", slots={}), text="收到")
    assert packet["route"] == "auto" and packet["status"] == "approved"
    bot.prm.send_approved()
    assert bot.texts[-1] == (CREATOR, "好的收到～")
    # still a person's when the draft itself is not plain
    flagged = drafted(bot, draft(message_kind="greeting", reply_draft="好的", needs_attention=True, slots={}))
    assert flagged["route"] == "review" and flagged["status"] == "pending"


def test_an_edit_of_a_key_fact_keeps_the_kind_reviewed(bot):
    review_many(bot, "greeting", 20, edit=lambda t: t.replace("第0条", "第9条"))
    stats = gates.window_stats(bot.prm.store.reviewed("greeting", 0, 20))
    assert stats["unchanged"] == 19 and stats["key_changed"] is True
    assert bot.prm.store.gate("greeting")["route"] == "review"


def test_money_and_complaints_are_always_reviewed(bot):
    review_many(bot, "money", 20, d=draft(message_kind="money", reply_draft="佣金是 20%", slots={}))
    assert bot.prm.store.gate("money")["route"] == "review" and bot.prm.store.gate("complaint")["locked"] == 1
    assert bot.prm.store.gate("address_confirm")["window"] == 30 and bot.prm.store.gate("address_confirm")["min_unchanged"] == 29
    assert bot.prm.store.gate("material")["min_unchanged"] == 19


def test_marked_wrong_the_kind_is_reviewed_again_from_zero(bot, clock):
    review_many(bot, "greeting", 20)
    sent = bot.prm.store.packets(("sent",), limit=1)[0]
    clock.now += 1
    assert bot.prm.decide(sent["id"], "wrong") == {"ok": True, "status": "wrong"}
    assert bot.prm.decide(sent["id"], "wrong")["ok"] is False
    gate = bot.prm.store.gate("greeting")
    assert gate["route"] == "review" and gate["reset_at"] == clock.now
    assert gates.window_stats(bot.prm.store.reviewed("greeting", gate["reset_at"], 20))["decided"] == 0
    assert bot.prm.decide(drafted(bot)["id"], "wrong")["ok"] is False      # only sent ones


def test_a_locked_kind_never_goes_auto(bot, clock):
    full = {"decided": 20, "unchanged": 20, "key_changed": False}
    assert gates.earned({"locked": 0, "window": 20, "min_unchanged": 18}, full)
    assert not gates.earned({"locked": 1, "window": 20, "min_unchanged": 18}, full)
    bot.prm.store.set_gate("money", "auto", clock.now)                         # even if the table says so
    packet = drafted(bot, draft(message_kind="money", reply_draft="佣金 20%", slots={}))
    assert packet["route"] == "review" and packet["status"] == "pending"


# Files the draft named that did not all come: the Mac says which and why; the draft waits for a
# person whatever its kind's gate ("两份资料发你啦" must not go out with one).
SHORT = draft(message_kind="material", reply_draft="三份资料发你啦～", slots={}, reason="kb/素材规范.md",
              attachments_to_send=["assets/a.txt"], attachments_named=["assets/a.txt", "assets/b.pdf", "assets/c.png"],
              attachments_missing=[{"name": "assets/b.pdf", "why": "超过 100 MB"},
                                   {"name": "assets/c.png", "why": "assets/ 里没有这个文件"}])


def test_a_draft_short_of_its_files_waits_for_a_person_even_when_its_kind_is_auto(bot, clock):
    bot.prm.store.set_gate("material", "auto", clock.now)
    packet = pending_packet(bot, SHORT, files=[("a.txt", b"a")])
    assert packet["status"] == "pending" and packet["route"] == "review"
    assert [a["name"] for a in packet["attachments"]] == ["a.txt"]
    note = "草稿要附 3 个文件，只收到 1 个：b.pdf（超过 100 MB）、c.png（assets/ 里没有这个文件）"
    assert bot.prm.store.deal(1)["attention"] == note
    assert packet["needs_attention"] and packet["reason"] == f"{note}；kb/素材规范.md"   # the 待审批 card says it too
    bot.prm.tick()
    assert bot.texts == [] and bot.files == []


def test_a_draft_with_all_its_files_goes_as_before(bot, clock):
    bot.prm.store.set_gate("material", "auto", clock.now)
    whole = {**SHORT, "reply_draft": "两份资料发你啦～", "attachments_to_send": ["assets/a.txt", "assets/b.txt"],
             "attachments_named": ["assets/a.txt", "assets/b.txt"], "attachments_missing": []}
    packet = pending_packet(bot, whole, files=[("a.txt", b"a"), ("b.txt", b"b")])
    assert packet["status"] == "approved" and packet["route"] == "auto"
    assert bot.prm.store.deal(1)["attention"] == "" and not packet["needs_attention"]
    bot.prm.send_approved()
    assert bot.texts == [(CREATOR, "两份资料发你啦～")] and len(bot.files) == 2


def test_an_older_worker_that_reports_only_what_it_sent(bot, clock):
    """It sends only the list of what it uploaded: as before, plus a file the bot did not get."""
    bot.prm.store.set_gate("material", "auto", clock.now)
    old = {k: v for k, v in SHORT.items() if k not in ("attachments_named", "attachments_missing")}
    assert pending_packet(bot, old, files=[("a.txt", b"a")])["status"] == "approved"   # it named one, one came
    lost = pending_packet(bot, {**old, "attachments_to_send": ["assets/a.txt", "assets/b.txt"]}, files=[("a.txt", b"a")])
    assert lost["status"] == "pending" and lost["route"] == "review"
    assert bot.prm.store.deal(1)["attention"] == "草稿要附 2 个文件，只收到 1 个：b.txt"


def test_plain_reason_counts_the_files_the_draft_named():
    base = dict(needs_attention=False, mode="copilot", unknown_tokens=[], reason="kb/素材规范.md", text="x", waybill="",
                attachments=[{"name": "a.txt"}])
    assert gates.plain_reason("material", **base, files_named=3) == "草稿要附 3 个文件，只收到 1 个"
    assert gates.plain_reason("material", **base, files_named=1) == ""
    assert gates.plain_reason("greeting", **base) == ""                       # nothing said: as before


def test_plain_reason_rules():
    base = dict(needs_attention=False, mode="copilot", unknown_tokens=[], reason="kb/合作政策.md", text="x",
                waybill="", attachments=[])
    assert gates.plain_reason("greeting", **base) == ""
    assert gates.plain_reason("faq", **{**base, "reason": "我觉得"}) == "回答没有注明 kb/ 出处"
    assert gates.plain_reason("greeting", **{**base, "mode": "human"})
    assert gates.plain_reason("greeting", **{**base, "unknown_tokens": ["〈手机3〉"]})
    assert gates.plain_reason("material", **base) == "素材文件没有收到"
    assert gates.plain_reason("shipping_notice", **{**base, "text": "已寄出 SF123456789", "waybill": "SF123456789"}) == ""
    assert gates.plain_reason("shipping_notice", **{**base, "text": "已寄出 SF999999999", "waybill": "SF123456789"})
    assert gates.waybill_ok("单号 SF123456789，另一个 7700112233", "SF123456789") is False
    assert gates.key_change("佣金 20%，3 天内", "佣金 25%，3 天内") and not gates.key_change("好的呀", "好的～")


# ── 8.1: the holding reply ────────────────────────────────────────────────

def test_one_holding_reply_per_round_of_messages(bot, clock):
    drafted(bot)
    clock.now += 9 * 60
    assert bot.prm.send_holding_replies() == 0
    clock.now += 2 * 60
    assert bot.prm.send_holding_replies() == 1 and bot.texts == [(CREATOR, HOLDING_TEXT)]
    clock.now += 30 * 60
    assert bot.prm.send_holding_replies() == 0                                # once per round
    assert bot.prm.store.packets(("pending",))[0]["status"] == "pending"      # the draft still waits
    drafted(bot, text="还在吗")                                                # a new round
    clock.now += 11 * 60
    assert bot.prm.send_holding_replies() == 1 and len(bot.texts) == 2


def test_no_holding_reply_while_a_person_has_the_chat_or_when_off(clock, tmp_path):
    b = Bot(clock, tmp_path)
    b.prm.register(CREATOR, "小美")
    drafted(b)
    b.prm.deal_action("mode", {"deal_id": 1, "mode": "human"})               # from the console: the draft stays
    clock.now += 60 * 60
    assert b.prm.store.packets(("pending",)) and b.prm.send_holding_replies() == 0
    b.prm.deal_action("mode", {"deal_id": 1, "mode": "paused"})
    assert b.prm.send_holding_replies() == 0 and b.texts == []
    b.relay.stop()
    off = Bot(clock, tmp_path / "off")
    off.prm._holding_sec = 0
    off.prm.register(CREATOR, "小美")
    drafted(off)
    clock.now += 60 * 60
    assert off.prm.send_holding_replies() == 0
    off.relay.stop()


def test_no_holding_reply_when_she_heard_from_us_after_her_message(bot, clock):
    """win review F13: something went out to her after her latest message (here the shipping notice):
    this round is answered, so the draft still waiting gets no 「稍等」.  Her next message is a new
    round."""
    drafted(bot, draft(message_kind="other", reply_draft="我确认一下哈", slots={}), text="样品寄了吗")
    notice = bot.prm.deal_action("shipment", {"deal_id": 1, "carrier": "顺丰", "waybill": "SF1234567890123"})["packet"]
    clock.now += 60
    assert bot.prm.decide(notice, "send")["ok"] and bot.prm.send_approved() == 1
    told = [(CREATOR, notice_text("顺丰", "SF1234567890123"))]
    clock.now += 11 * 60
    assert bot.prm.store.packets(("pending",)) and bot.prm.send_holding_replies() == 0 and bot.texts == told
    drafted(bot, draft(message_kind="other", reply_draft="收到～", slots={}), text="好的")
    clock.now += 11 * 60
    assert bot.prm.send_holding_replies() == 1 and bot.texts == told + [(CREATOR, HOLDING_TEXT)]


def test_no_holding_reply_after_an_operator_wrote_by_hand_in_this_round(bot, clock):
    """An operator's own line written after her message is an answer even when it took no chat over
    (read late: PRM_TAKEOVER_MIN had passed, win review F13); one written before her message is not."""
    def a_round(text, operator_after):
        asked = clock.now - 3 * 3600                     # both read late: the bot was not reading WeChat
        bot.prm.handle(bot.msg(text, ts=asked))
        bot.prm.on_own_message(own(bot, "运营在手机上回的", ts=asked + operator_after))
        bot.finish(bot.worker_takes()["id"], draft(message_kind="other", reply_draft="我确认一下哈", slots={}))
        assert bot.prm.store.deal(1)["mode"] == "copilot" and bot.prm.store.packets(("pending",))
        clock.now += 11 * 60
        return bot.prm.send_holding_replies()

    assert a_round("样品寄了吗", -600) == 1               # written before her question: it waits unanswered
    assert a_round("那什么时候寄", 60) == 0                # written after it: she was answered
    assert bot.texts == [(CREATOR, HOLDING_TEXT)]


# ── shipments, stages and modes from the console ──────────────────────────

def test_a_waybill_drafts_the_shipping_notice_with_the_systems_number(bot, clock):
    assert apply_deal_action(bot.prm.store, "shipment", {"deal_id": 1, "carrier": "顺丰", "waybill": "x"},
                             now=clock.now, takeover_sec=7200)["ok"] is False
    result = bot.prm.deal_action("shipment", {"deal_id": 1, "carrier": "顺丰", "waybill": "SF1234567890123"})
    packet = bot.prm.store.packet(result["packet"])
    assert packet["kind"] == "shipping_notice" and packet["text"] == notice_text("顺丰", "SF1234567890123")
    assert packet["meta"]["waybill"] == "SF1234567890123" and packet["meta"]["source"] == "system"
    assert bot.prm.store.deal(1)["stage"] == "shipped"
    wrong = bot.prm.decide(packet["id"], "edit", "已寄出：顺丰 SF0000000000000")
    assert wrong["ok"] is False and "SF1234567890123" in wrong["error"]
    assert bot.prm.decide(packet["id"], "edit", "小美～样品寄出啦，顺丰 SF1234567890123")["ok"]
    bot.prm.send_approved()
    assert bot.texts[-1] == (CREATOR, "小美～样品寄出啦，顺丰 SF1234567890123")


def test_a_model_written_shipping_notice_must_carry_the_systems_number(bot):
    bot.prm.deal_action("shipment", {"deal_id": 1, "carrier": "顺丰", "waybill": "SF1234567890123"})
    packet = drafted(bot, draft(message_kind="shipping_notice", reply_draft="已寄出 SF9999999999999", slots={}))
    assert "单号和系统记录对不上" in bot.prm.store.deal(1)["attention"]
    assert bot.prm.decide(packet["id"], "send")["ok"] is False


def _old_waybill_ok(text, waybill, others=()):
    """``gates.waybill_ok`` as it was before 2026-11-23 (its ``own`` True must be exactly this)."""
    if not waybill or waybill not in str(text):
        return False
    allowed = {waybill, *others}
    return all(m.group(0) in allowed for m in gates.WAYBILL.finditer(str(text)))


# (text, the system's waybill, the notice's other packages, own=False): the made-up texts of a shipping_notice
WAYBILL_CASES = [
    ("已寄出 SF123456789", "SF123456789", (), True),
    ("已寄出 SF999999999", "SF123456789", (), False),                          # another number
    ("单号 SF123456789，另一个 7700112233", "SF123456789", (), False),          # the right one and a stranger
    ("单号 SF1234567890", "SF123456789", (), False),                           # ours with one digit more
    ("寄回地址：测试路1号，电话〈手机1〉", "", (), True),                          # no number, no waybill
    ("寄回地址：测试路1号，电话〈手机1〉", "SF123456789", (), True),               # no number, a waybill
    ("单号 SF123456789", "", (), False),                                       # a number, no waybill yet
    ("邮编 310000", "", (), False),                                            # six digits look like a waybill
    ("", "", (), True),
    ("SF123456789、ZT2222222222", "SF123456789", ("ZT2222222222",), True),     # 拆成两个包裹
    ("ZT2222222222", "SF123456789", ("ZT2222222222",), True),                  # only the other package's
    ("SF123456789、ZT3333333333", "SF123456789", ("ZT2222222222",), False),
    ("单号 SF123456789", "SF123456789", ("",), True),
]


@pytest.mark.parametrize("text,waybill,others,loose", WAYBILL_CASES)
def test_waybill_ok_own_is_the_old_rule_and_not_own_minds_only_the_numbers_named(text, waybill, others, loose):
    """2026-11-23: ``own`` True (the default) is the old function word for word; ``own`` False (a reply the model wrote
    under the kind shipping_notice) needs no waybill in the text, but a number like one must be the system's."""
    assert gates.waybill_ok(text, waybill, others) is _old_waybill_ok(text, waybill, others)
    assert gates.waybill_ok(text, waybill, others, own=True) is _old_waybill_ok(text, waybill, others)
    assert gates.waybill_ok(text, waybill, others, own=False) is loose


def test_which_packets_are_the_bots_own_shipping_notice():
    assert deals.own_notice({"job_id": None, "meta": {"source": "system"}})          # deals.add_shipment's
    assert deals.own_notice({"job_id": None, "meta": {}})
    assert deals.own_notice({"job_id": 7, "meta": {"source": "system"}})
    assert deals.own_notice({})                                                       # (nothing known: the strict rule)
    assert not deals.own_notice({"job_id": 7, "meta": {"waybill": "SF123456789"}})   # the model's reply


RETURN_REPLY = "老师样品寄回这里就行：测试市测试路1号 运营部收，电话〈手机1〉；寄出以后把单号发我一下哦～"


def test_a_model_reply_of_the_kind_shipping_notice_needs_no_waybill(bot, clock):
    """2026-11-23 (production): she asked where to send the samples back, the Mac's reply (kind shipping_notice: 「寄出、
    物流通知」) gave the return address and asked for her waybill; the deal had no shipment, and 「发送」 was refused
    「发货通知里的单号和系统记录对不上（系统记录：还没有运单号）」.  A reply the model wrote without any number like a
    waybill is fine now: no attention line, sent (the number put back), an edit without numbers too."""
    packet = drafted(bot, draft(message_kind="shipping_notice", reply_draft=RETURN_REPLY, slots={}),
                     text="样品寄回哪里呀？我手机 13812345678")
    assert packet["status"] == "pending" and bot.prm.store.latest_shipment(1) is None
    attention = bot.prm.store.deal(1)["attention"]
    assert "运单号" not in attention and "单号和系统记录对不上" not in attention
    assert bot.prm.decide(packet["id"], "send") == {"ok": True, "status": "approved"}
    assert bot.prm.send_approved() == 1
    assert bot.texts[-1] == (CREATOR, RETURN_REPLY.replace("〈手机1〉", "13812345678"))
    assert bot.prm.store.packet(packet["id"])["status"] == "sent"
    # an operator's edit without numbers: as well
    again = drafted(bot, draft(message_kind="shipping_notice", reply_draft=RETURN_REPLY, slots={}), text="收到地址了吗")
    edited = "老师寄到测试路1号就行，电话〈手机1〉～"
    assert bot.prm.decide(again["id"], "edit", edited)["ok"]
    assert bot.prm.send_approved() == 1 and bot.texts[-1] == (CREATOR, edited.replace("〈手机1〉", "13812345678"))


def test_a_model_reply_of_the_kind_shipping_notice_never_goes_by_a_gate_without_the_waybill(bot, clock):
    """The auto gates stay as strict (``gates.plain_reason``): shipping notices earned ``auto``, a model's reply without
    the system's waybill still waits for a person; one naming it goes by the gate as before."""
    bot.prm.store.set_gate("shipping_notice", "auto", clock.now)
    packet = drafted(bot, draft(message_kind="shipping_notice", reply_draft=RETURN_REPLY, slots={}),
                     text="样品寄回哪里呀？我手机 13812345678")
    assert (packet["status"], packet["route"]) == ("pending", "review")
    bot.prm.deal_action("shipment", {"deal_id": 1, "carrier": "顺丰", "waybill": "SF1234567890123"})
    named = drafted(bot, draft(message_kind="shipping_notice", reply_draft="老师顺丰 SF1234567890123 已经寄出啦", slots={}),
                    text="寄了吗")
    assert (named["status"], named["route"]) == ("approved", "auto")


def test_a_model_reply_naming_a_waybill_the_system_does_not_have_is_flagged_and_refused(bot):
    """No shipment on the deal, the reply names a number like a waybill: the deal's attention says so (in one sentence),
    「发送」 and an edit naming one are refused with the words of before; an edit without it goes."""
    packet = drafted(bot, draft(message_kind="shipping_notice", reply_draft="老师样品寄出啦，单号 SF5555555555", slots={}),
                     text="样品寄了吗？我手机 13812345678")
    assert service.WAYBILL_NOT_YET in bot.prm.store.deal(1)["attention"]
    refused = {"ok": False, "error": "发货通知里的单号和系统记录对不上（系统记录：还没有运单号）"}
    assert bot.prm.decide(packet["id"], "send") == refused
    assert bot.prm.decide(packet["id"], "edit", "老师样品寄出啦，单号 SF6666666666") == refused
    assert bot.prm.store.packet(packet["id"])["status"] == "pending" and bot.texts == []
    assert bot.prm.decide(packet["id"], "edit", "老师样品明天寄出，电话〈手机1〉")["ok"]
    assert bot.prm.send_approved() == 1 and bot.texts == [(CREATOR, "老师样品明天寄出，电话13812345678")]


def test_a_model_reply_on_a_deal_with_a_waybill_need_not_name_it_but_names_no_other(bot):
    """The deal has a waybill: a model's reply of the kind shipping_notice without any number goes, one with the right
    number goes, one with another number is refused (attention and 「发送」); approved and then a new waybill: the one
    naming the old number fails at delivery with the words of before, the one naming none is delivered."""
    bot.prm.deal_action("shipment", {"deal_id": 1, "carrier": "顺丰", "waybill": "SF1234567890123"})
    plain = drafted(bot, draft(message_kind="shipping_notice", reply_draft=RETURN_REPLY, slots={}),
                    text="样品寄回哪里呀？我手机 13812345678")
    assert "单号和系统记录对不上" not in bot.prm.store.deal(1)["attention"]
    assert bot.prm.decide(plain["id"], "send")["ok"]                          # (approved, not sent yet)
    named = drafted(bot, draft(message_kind="shipping_notice", reply_draft="老师顺丰 SF1234567890123 已经寄出啦", slots={}),
                    text="寄了吗")
    assert "单号和系统记录对不上" not in bot.prm.store.deal(1)["attention"]
    assert bot.prm.decide(named["id"], "send")["ok"]
    other = drafted(bot, draft(message_kind="shipping_notice", reply_draft="老师单号 SF9999999999999", slots={}),
                    text="单号多少")
    assert "单号和系统记录对不上" in bot.prm.store.deal(1)["attention"]
    assert bot.prm.decide(other["id"], "send") == {
        "ok": False, "error": "发货通知里的单号和系统记录对不上（系统记录：SF1234567890123）"}
    bot.prm.deal_action("shipment", {"deal_id": 1, "carrier": "中通", "waybill": "ZT2222222222"})   # before they went
    bot.prm.send_approved()
    assert bot.prm.store.packet(plain["id"])["status"] == "sent"
    failed = bot.prm.store.packet(named["id"])
    assert failed["status"] == "failed" and failed["error"] == "发货通知里的单号和系统记录对不上"
    assert bot.texts == [(CREATOR, RETURN_REPLY.replace("〈手机1〉", "13812345678"))]


def test_the_bots_own_notice_must_still_carry_the_systems_waybill(bot, clock):
    """The bot's own notice (``deals.add_shipment``: no job, ``meta.source`` system): an edit that drops the number is
    refused; one made with no waybill on the deal cannot go (the words of before)."""
    notice = bot.prm.deal_action("shipment", {"deal_id": 1, "carrier": "顺丰", "waybill": "SF1234567890123"})["packet"]
    assert bot.prm.decide(notice, "edit", "老师样品寄出啦，签收之后跟我说一声哦～") == {
        "ok": False, "error": "发货通知里的单号和系统记录对不上（系统记录：SF1234567890123）"}
    assert bot.prm.store.packet(notice)["status"] == "pending"
    # a notice of the bot's own (no job) on a deal without a waybill: never, with a number or without
    bot.prm.register("wxid_creator02", "小雨")
    [other] = [d for d in bot.prm.store.deals() if d["id"] != 1]
    assert bot.prm.store.latest_shipment(other["id"]) is None
    for text in ("老师样品寄出啦", "老师样品寄出啦：顺丰 SF1234567890123"):
        bare = bot.prm.store.add_packet(
            now=clock.now, deal_id=other["id"], party_id=other["party_id"], job_id=None, chat_id="wxid_creator02",
            kind="shipping_notice", text=text, attachments=[], intent="", slots={}, stage_proposal="",
            needs_attention=False, reason="", meta={"source": "system"})
        assert bot.prm.decide(bare, "send") == {
            "ok": False, "error": "发货通知里的单号和系统记录对不上（系统记录：还没有运单号）"}


def test_the_shipping_notice_outlives_the_creators_messages_but_not_a_new_waybill(bot, clock):
    first = bot.prm.deal_action("shipment", {"deal_id": 1, "carrier": "顺丰", "waybill": "SF1111111111"})["packet"]
    # (a question: a round of nothing but 「好的谢谢」 gets no holding reply since 2026-11-02, ``ack_only``)
    drafted(bot, draft(message_kind="greeting", reply_draft="一般两三天就到啦", slots={}), text="大概什么时候到呀")
    assert bot.prm.store.packet(first)["status"] == "pending"                 # still waits for a person
    clock.now += 11 * 60
    assert bot.prm.send_holding_replies() == 1                                # for the creator's message only
    second = bot.prm.deal_action("shipment", {"deal_id": 1, "carrier": "中通", "waybill": "ZT2222222222"})["packet"]
    assert bot.prm.store.packet(first)["status"] == "superseded"
    assert bot.prm.store.packet(second)["status"] == "pending"
    # a notice of the earlier waybill (the Mac wrote it before the change) cannot go out
    old = drafted(bot, draft(message_kind="shipping_notice", reply_draft="单号 SF1111111111", slots={}))
    assert "系统记录：ZT2222222222" in bot.prm.decide(old["id"], "send")["error"]
    assert bot.prm.decide(second, "send")["ok"]


def test_an_approved_notice_is_not_sent_once_the_waybill_changed(bot):
    first = bot.prm.deal_action("shipment", {"deal_id": 1, "carrier": "顺丰", "waybill": "SF1111111111"})["packet"]
    assert bot.prm.decide(first, "send")["ok"]                                # approved, not sent yet
    bot.prm.deal_action("shipment", {"deal_id": 1, "carrier": "中通", "waybill": "ZT2222222222"})
    bot.prm.send_approved()
    packet = bot.prm.store.packet(first)
    assert packet["status"] == "failed" and "单号和系统记录对不上" in packet["error"] and bot.texts == []


def test_a_system_notice_alone_gets_no_holding_reply(bot, clock):
    bot.prm.deal_action("shipment", {"deal_id": 1, "carrier": "顺丰", "waybill": "SF1111111111"})
    clock.now += 60 * 60
    assert bot.prm.send_holding_replies() == 0 and bot.texts == []


def test_going_back_before_delivery_restarts_the_clean_up_clock(bot, clock):
    delivered_deal(bot, clock)
    clock.now += 10 * DAY
    assert bot.prm.deal_action("stage", {"deal_id": 1, "stage": "ship_error"})["ok"]   # signed by a neighbour
    assert bot.prm.store.deal(1)["delivered_at"] is None
    clock.now += 25 * DAY
    assert bot.prm.purge_due() == 0
    bot.prm.deal_action("shipment_status", {"deal_id": 1, "status": "delivered"})
    assert bot.prm.store.deal(1)["delivered_at"] == clock.now
    bot.prm.deal_action("stage", {"deal_id": 1, "stage": "published"})           # later stages keep it
    assert bot.prm.store.deal(1)["delivered_at"] == clock.now


def test_stage_adopt_mode_and_logistics(bot, clock):
    drafted(bot)                                                              # proposes "address"
    assert bot.prm.deal_action("adopt", {"deal_id": 1}) == {"ok": True}
    deal = bot.prm.store.deal(1)
    assert deal["stage"] == "address" and deal["stage_proposal"] == ""
    assert bot.prm.deal_action("adopt", {"deal_id": 1})["ok"] is False
    assert bot.prm.deal_action("stage", {"deal_id": 1, "stage": "won"})["ok"] is False
    assert bot.prm.deal_action("stage", {"deal_id": 9, "stage": "agreed"})["ok"] is False
    assert bot.prm.deal_action("mode", {"deal_id": 1, "mode": "human"})["ok"]
    assert bot.prm.store.deal(1)["mode_until"] == clock.now + 7200
    assert bot.prm.deal_action("mode", {"deal_id": 1, "mode": "copilot"})["ok"]
    assert bot.prm.store.deal(1)["mode_until"] is None
    assert bot.prm.deal_action("shipment_status", {"deal_id": 1, "status": "delivered"})["ok"] is False   # no waybill
    bot.prm.deal_action("shipment", {"deal_id": 1, "carrier": "顺丰", "waybill": "SF1234567890123"})
    for status in ("transit", "delivered"):
        assert bot.prm.deal_action("shipment_status", {"deal_id": 1, "status": status})["ok"]
    deal = bot.prm.store.deal(1)
    assert deal["stage"] == "delivered" and deal["delivered_at"] == clock.now
    assert bot.prm.store.latest_shipment(1)["status"] == "delivered"
    kinds = [e["kind"] for e in bot.prm.store.events(1, limit=50)]
    assert {"stage", "mode", "shipment", "shipment_status"} <= set(kinds)
    assert all(e["actor"] == "console" for e in bot.prm.store.events(1) if e["kind"] in ("stage", "mode"))


# ── 8.2: numbers in full, and the clean-up 90 days after the deal is done ─

def test_the_full_numbers_are_shown_on_request_and_every_look_is_written_down(bot, clock):
    drafted(bot, text="收件人小美 13812345678")
    answer = reveal_numbers(bot.prm.store, 1, now=clock.now)
    assert answer["numbers"] == [{"token": "〈手机1〉", "value": "13812345678", "cleared": False}]
    [event] = [e for e in bot.prm.store.events(1) if e["kind"] == "reveal"]
    assert event["detail"] == {"tokens": ["〈手机1〉"]} and "13812345678" not in json.dumps(event)
    assert reveal_numbers(bot.prm.store, 99, now=clock.now)["ok"] is False


def delivered_deal(bot, clock, address="上海市浦东新区张江路100号3栋1201"):
    store = MessageStore(initialize_db(":memory:"))
    bot.prm._scrub_messages = store.rewrite_chat
    text = f"收件人小美，电话 138 1234 5678，地址：{address}"
    store.insert_message({"message_id": "m1", "chat_id": CREATOR, "sender_id": CREATOR, "sender_name": "小美",
                          "content": text, "msg_type": 1, "timestamp": int(clock.now)})
    packet = drafted(bot, draft(slots={"收件人": "小美", "手机": "〈手机1〉", "地址": address},
                                reply_draft=f"确认：小美 〈手机1〉 {address}", intent=f"寄到{address}",
                                reason=f"地址：{address}，信息齐了"), text=text)
    bot.prm.deal_action("shipment", {"deal_id": 1, "carrier": "顺丰", "waybill": "SF1234567890123"})
    bot.prm.deal_action("shipment_status", {"deal_id": 1, "status": "delivered"})
    return store, packet


def test_ninety_days_after_delivery_every_copy_is_cut_down(bot, clock):
    messages, packet = delivered_deal(bot, clock)
    # a later draft quotes the address without its beginning (seen with the real model)
    drafted(bot, draft(slots={}, reply_draft="再确认一下：张江路100号3栋1201，收件人小美"), text="好的")
    clock.now += 89 * DAY
    assert bot.prm.purge_due() == 0
    clock.now += 2 * DAY
    assert bot.prm.purge_due() == 1 and bot.prm.purge_due() == 0              # once
    deal = bot.prm.store.deal(1)
    assert deal["slots"]["地址"] == "上海市（详细地址已清除）" and deal["purged_at"] == clock.now
    assert bot.prm.store.tokens(1) == {}                                      # no number to put back
    rows = bot.prm.store.token_rows(1)
    assert rows[0]["value"] == "" and rows[0]["masked"] == "138****5678"
    cut = bot.prm.store.packet(packet["id"])
    assert "张江路" not in cut["text"] + cut["intent"] + cut["reason"] + json.dumps(cut["slots"], ensure_ascii=False)
    assert cut["intent"] == "寄到上海市（详细地址已清除）"
    everything = json.dumps([bot.prm.store.packets(limit=100), bot.prm.store.events(1, limit=100),
                             bot.relay.store.list_jobs(100)], ensure_ascii=False)
    assert "张江路" not in everything and "13812345678" not in everything
    stored = messages.conn.execute("SELECT content FROM messages WHERE chat_id = ?", (CREATOR,)).fetchone()[0]
    assert "张江路" not in stored and "1234 5678" not in stored and "138****5678" in stored
    purge_job = bot.relay.store.list_jobs(1)[0]
    assert purge_job["kind"] == PRM and json.loads(purge_job["meta"])["op"] == "purge" and purge_job["text"] == ""
    assert reveal_numbers(bot.prm.store, 1, now=clock.now)["numbers"][0]["cleared"] is True
    shown = pii.display(bot.prm.store.token_rows(1))
    assert shown["〈手机1〉"] == "138****5678（已清除）"
    [party] = bot.prm.snapshot()["parties"]
    assert party["has_numbers"] is True and party["deal"]["purged_at"] == clock.now   # the console still lists them
    # the Mac's answer to the purge job is recorded
    job = bot.relay.next_job(0, ("prm",))
    bot.relay.finish(job["id"], {"ok": True, "text": "案卷已清理，改了 2 行"})
    bot.relay.tick()
    assert bot.prm.store.events(1, limit=1)[0]["kind"] == "purge_case"


def test_a_deal_quiet_for_ninety_days_is_cleared_too(bot, clock):
    """没寄出就结束的（结案、审批没通过、达人不回了）：90 天没有任何动静也清（D27）。"""
    drafted(bot, text="收件人小美 13812345678，地址上海市浦东新区张江路100号3栋1201")
    assert bot.prm.store.deal(1)["delivered_at"] is None
    clock.now += 60 * DAY
    bot.prm.handle(bot.msg("我再想想"))                                       # a sign of life: the count starts again
    clock.now += 89 * DAY
    assert bot.prm.purge_due() == 0
    clock.now += 2 * DAY
    assert bot.prm.purge_due() == 1 and bot.prm.purge_due() == 0
    assert bot.prm.store.tokens(1) == {}


def test_a_creator_back_after_the_clean_up_starts_a_new_count(bot, clock):
    delivered_deal(bot, clock)
    clock.now += 91 * DAY
    assert bot.prm.purge_due() == 1
    assert bot.prm.snapshot()["parties"][0]["deal"]["purge_due_at"] is None, "清过以后没有新东西"
    clock.now += 60
    bot.prm.handle(bot.msg("又想要一份，手机 13900001111"))
    due = bot.prm.snapshot()["parties"][0]["deal"]["purge_due_at"]
    assert due == clock.now + 90 * DAY, "签收是清理前的事，不再算；从这条消息起算"
    clock.now += 30 * DAY
    assert bot.prm.purge_due() == 0
    clock.now += 61 * DAY
    assert bot.prm.purge_due() == 1


def test_a_sample_orders_receiver_is_cut_down_with_the_rest(bot, clock):
    from platform_fakes import DY_ITEM, DY_SKU, DY_UID
    from src.prm import platforms

    messages, _ = delivered_deal(bot, clock)
    action = platforms.check_action({
        "action": "jst.sample_order", "shop": "dy", "item_id": DY_ITEM, "skus": [{"sku_id": DY_SKU, "qty": 1}],
        "creator_platform": "dy", "creator_uid": DY_UID,
        "receiver": {"name": "小美", "phone": "〈手机1〉", "province": "上海市", "city": "上海市", "district": "浦东新区",
                     "address": "张江路100号3栋1201"}})
    preview = {"version": 1, "action": action, "verdict": "ready", "problems": [], "facts": [], "steps": [],
               "run": {"steps": ["create"]}, "catalog": None, "previewed_at": 1.0}
    packet = drafted(bot, {**draft(message_kind="money", reply_draft="寄样单建好啦：{寄样单号}", slots={}),
                           "platform": preview}, text="再寄一个颜色")
    assert bot.prm.decide(packet["id"], "execute", None)["ok"]
    before = json.dumps(bot.relay.store.list_jobs(100), ensure_ascii=False)
    assert "13812345678" in before and "张江路" in before                     # the execution job carries them
    clock.now += 91 * DAY                                                   # 签收后达人又发了消息：从那条起算 90 天（D27）
    assert bot.prm.purge_due() == 1
    everything = json.dumps([bot.prm.store.packets(limit=100), bot.relay.store.list_jobs(100)], ensure_ascii=False)
    assert "张江路" not in everything and "13812345678" not in everything
    cut = bot.prm.store.packet(packet["id"])["platform"]["action"]["receiver"]
    assert cut == {"name": "小*", "phone": "〈手机1〉", "province": "上海市", "city": "上海市", "district": "",
                   "address": retention.CLEARED}
    jobs = [json.loads(j["meta"]) for j in bot.relay.store.list_jobs(100)]
    [sent] = [m for m in jobs if m.get("op") == "platform_execute"]
    assert sent["action"]["receiver"]["phone"] == "138****5678"


@pytest.mark.parametrize("province, city, district, address", [
    ("广东省", "佛山市", "南海区", "桂城街道海八东路12号保利花园3座1201"),
    ("上海市", "上海市", "浦东新区", "张江路100号3栋1201"),
    ("浙江省", "杭州市", "西湖区", "文三路西溪花园东区5幢2单元"),
], ids=["foshan", "shanghai", "hangzhou"])
@pytest.mark.parametrize("slots_know_it", [False, True], ids=["no-slot", "slot"])
def test_the_clean_up_cuts_the_sample_order_clis_answer_and_its_receipt_fact(bot, clock, province, city, district,
                                                                               address, slots_know_it):
    """8.2 left the district and the first characters of the street in a sample order's preview and execution:
    the 聚水潭 CLI's own JSON kept as text in a step's raw (its receiver's region is "省 市 区") and the 收货
    fact made from it (mac review F8, repro_purge_cli_raw.py).  Now only the province and the city stay, whether
    the deal's slots know the full address or not; the operators still see all of it before the clean-up."""
    from platform_fakes import JST_ORDER, jst_done, jst_preview
    from test_prm_platform_flow import SAMPLE, mac_runs, record

    from src.prm import platforms

    receiver = {"name": "小美", "phone": "〈手机1〉", "province": province, "city": city, "district": district,
                "address": address}
    masked = {"source": "新增到达人名下", "name": "小*", "phone": "139****1111", "region": f"{province} {city} {district}",
              "address": address[:6] + f"…（{len(address)} 字）"}           # what sample-create prints (maskReceiver)

    def step(name, answer, execute):
        out = {"name": name, "label": "聚水潭", "execute": execute, "command": "node bin/jst.mjs sample-create",
               "exit_code": 0, "seconds": 3.0, "verdict": "" if execute else "ready",
               "outcome": "VERIFIED_SUCCESS" if execute else "", "problems": [], "facts": [],
               "raw": json.dumps(answer, ensure_ascii=False, indent=2) + "\n"}
        platforms._jst_facts(answer, out)
        return out

    preview = {"version": 1, "action": platforms.check_action({**SAMPLE, "receiver": receiver}), "verdict": "ready",
               "problems": [], "facts": [], "steps": [step("preview", {**jst_preview(), "receiver": masked}, False)],
               "run": {"steps": ["create"]}, "catalog": None, "previewed_at": 1.0}
    slots = {"地址": f"{province}{city}{district}{address}"} if slots_know_it else {}
    packet = drafted(bot, {**draft(message_kind="money", reply_draft="寄样单建好啦～", slots=slots), "platform": preview},
                     text=f"收件人小美 13900001111，{province}{city}{district}{address}")
    out = bot.prm.decide(packet["id"], "execute", None)
    assert out["ok"], out
    execution = record(sample_order_no=JST_ORDER)
    execution["steps"] = [step("create", {**jst_done(), "receiver": masked}, True)]
    mac_runs(bot, bot.relay.store.get(out["job"]), execution)
    shown = bot.prm.store.packet(packet["id"])["platform"]
    assert district in json.dumps(shown, ensure_ascii=False)                  # the operators see it until then
    bot.prm.purge(bot.prm.store.deal(packet["deal_id"]), clock.now)
    everything = json.dumps([bot.prm.store.packets(limit=100), bot.prm.store.events(packet["deal_id"], limit=200),
                             bot.relay.store.list_jobs(100), bot.prm.store.deal(packet["deal_id"])], ensure_ascii=False)
    for gone in (district, address[:6], address[:4], "13900001111"):
        assert gone not in everything, gone
    cut = bot.prm.store.packet(packet["id"])["platform"]
    for kept in (cut["preview"], cut["execution"]):
        [first] = kept["steps"]
        raw = json.loads(first["raw"])                                        # still the CLI's JSON
        assert raw["receiver"] == {**masked, "region": f"{province} {city}", "address": retention.CLEARED}
        facts = {f["label"]: f["value"] for f in first["facts"]}
        assert facts["收货"] == f"小* 139****1111 {province} {city} {retention.CLEARED}（新增到达人名下）"
    bot.prm.purge(bot.prm.store.deal(packet["deal_id"]), clock.now)           # once more: nothing changes
    assert bot.prm.store.packet(packet["id"])["platform"] == cut


def test_clear_receivers_leaves_other_text_alone():
    assert retention.clear_receivers("收件人小美") == "收件人小美"
    assert retention.clear_receivers('{"receiver": "x"}') == '{"receiver": "x"}'
    once = retention.clear_receivers(json.dumps({"a": [{"receiver": {"name": "张三", "phone": "13900001111",
                                                                   "address": "某路1号"}}]}, ensure_ascii=False))
    assert json.loads(once)["a"][0]["receiver"] == {"name": "张*", "phone": "139****1111", "district": "",
                                                    "address": retention.CLEARED}
    from src.prm import platforms
    assert platforms.RECEIVER_CLEARED == retention.CLEARED                  # the Mac's ledger cuts the same way
    assert retention.clear_receivers(once) == once


def test_the_creator_writing_around_the_purge_job_still_gets_a_draft(bot, clock):
    delivered_deal(bot, clock)
    clock.now += 91 * DAY
    bot.prm.purge_due()
    purge = bot.relay.store.list_jobs(1)[0]
    bot.prm.handle(bot.msg("样品很好用！"))                                  # the purge job is still queued
    message_job = bot.relay.store.list_jobs(1)[0]
    assert message_job["id"] == purge["id"] + 1 and bot.relay.store.get(purge["id"])["text"] == ""
    taken = bot.relay.next_job(0, ("prm",))
    assert taken["id"] == purge["id"] and taken["meta"]["op"] == "purge"
    bot.prm.handle(bot.msg("什么时候发素材"))                                 # while the purge job runs
    assert bot.relay.store.followups(purge["id"], 0) == []
    assert "什么时候发素材" in bot.relay.store.get(message_job["id"])["text"]


def test_a_cleared_number_is_never_sent_as_a_placeholder(bot, clock):
    delivered_deal(bot, clock)
    late = drafted(bot, draft(reply_draft="再确认下 〈手机1〉", slots={}), text="还有事")
    clock.now += 91 * DAY
    bot.prm.purge_due()
    assert bot.prm.decide(late["id"], "send")["ok"] is False


def test_an_older_databases_full_text_index_forgets_the_old_words():
    """A messages.db of the chat bot can still hold imported history and its full-text index
    (FTS5, external content, filled up to a cursor in memory_state): both are cleaned too."""
    import sqlite3
    conn = initialize_db(":memory:")
    store = MessageStore(conn)
    try:
        for index, table in (("fts_messages", "messages"), ("fts_history", "history_messages")):
            if table == "history_messages":
                conn.execute("CREATE TABLE history_messages (id INTEGER PRIMARY KEY AUTOINCREMENT, message_id TEXT "
                             "UNIQUE NOT NULL, chat_id TEXT NOT NULL, sender_id TEXT NOT NULL, sender_name TEXT NOT "
                             "NULL, content TEXT NOT NULL DEFAULT '', msg_type INTEGER NOT NULL DEFAULT 1, source "
                             "TEXT NOT NULL DEFAULT '', timestamp INTEGER NOT NULL, imported_at INTEGER NOT NULL "
                             "DEFAULT 0)")
            conn.execute(f"CREATE VIRTUAL TABLE {index} USING fts5(content, content='{table}', "
                         "content_rowid='id', tokenize='trigram')")
    except sqlite3.OperationalError:
        pytest.skip("this sqlite has no fts5 trigram")
    conn.execute("CREATE TABLE memory_state (key TEXT PRIMARY KEY, value TEXT NOT NULL DEFAULT '')")
    store.insert_message({"message_id": "m1", "chat_id": CREATOR, "sender_id": CREATOR, "sender_name": "小美",
                          "content": "地址：上海市浦东新区张江路100号", "msg_type": 1, "timestamp": 1})
    conn.execute("INSERT INTO history_messages (message_id, chat_id, sender_id, sender_name, content, timestamp) "
                 "VALUES ('h1', ?, ?, '小美', '旧地址：上海市浦东新区张江路100号', 1)", (CREATOR, CREATOR))
    for index, table in (("fts_messages", "messages"), ("fts_history", "history_messages")):
        conn.execute(f"INSERT INTO {index}(rowid, content) SELECT id, content FROM {table}")
        conn.execute("INSERT INTO memory_state(key, value) VALUES (?, '1')", (f"{index}.cursor",))
    conn.commit()
    assert store.rewrite_chat(CREATOR, lambda t: retention.scrub(t, [])) == 2
    for index, table in (("fts_messages", "messages"), ("fts_history", "history_messages")):
        assert conn.execute(f"SELECT rowid FROM {index} WHERE {index} MATCH '\"张江路\"'").fetchall() == []
        assert conn.execute(f"SELECT rowid FROM {index} WHERE {index} MATCH '\"上海市\"'").fetchall()
        assert "张江路" not in conn.execute(f"SELECT content FROM {table}").fetchone()[0]
    assert conn.execute("PRAGMA integrity_check").fetchone()[0] == "ok"


def test_a_new_database_has_only_the_live_messages_to_clean():
    conn = initialize_db(":memory:")
    store = MessageStore(conn)
    store.insert_message({"message_id": "m1", "chat_id": CREATOR, "sender_id": CREATOR, "sender_name": "小美",
                          "content": "电话 13812345678", "msg_type": 1, "timestamp": 1})
    assert store.rewrite_chat(CREATOR, lambda t: retention.scrub(t, [])) == 1
    assert conn.execute("SELECT content FROM messages").fetchone()[0] == "电话 138****5678"
    assert store.rewrite_chat("wxid_nobody", lambda t: "x") == 0


def test_scrub_cuts_addresses_and_masks_numbers():
    text = ("地址：上海市浦东新区张江路100号3栋1201，电话 138-1234-5678。上海市场不错。"
            "收货地址：杭州西湖区文三路90号；身份证 11010119900307123x")
    out = retention.scrub(text, [])
    assert "张江路" not in out and "文三路" not in out and "上海市场不错" in out
    assert "138****5678" in out and "1101**********123X" in out
    # the model quotes the address back without its beginning: known pieces go too
    address = "上海市浦东新区张江路100号3栋1201"
    assert retention.scrub("再确认一下：张江路100号3栋1201，收件人小美", [address]) == "再确认一下：（详细地址已清除），收件人小美"
    assert retention.scrub(f"地址：{address}。放张江路100号门卫；第100号订单", []) == (
        "地址：上海市（详细地址已清除）。放（详细地址已清除）门卫；第100号订单")         # short pieces stay
    assert retention.cleared_slots({"收件地址": "广东省深圳市南山区科苑路15号", "收件人": "小美", "件数": 2,
                                    "收件信息": "小美 广东省深圳市南山区科苑路15号 13812345678"}) == {
        "收件地址": "广东省深圳市（详细地址已清除）", "收件人": "小美", "件数": 2,
        "收件信息": "小美 广东省深圳市（详细地址已清除） 138****5678"}


def test_province_and_city_are_kept_only_when_they_are_ones():
    assert retention.coarse_address("广东佛山市南海区某某路100号") == "广东佛山市"
    assert retention.coarse_address("广东佛山南海区某某路100号") == "广东"            # a province without 省
    assert retention.coarse_address("广东省南海区某某市场路100号") == "广东省"        # 南海区某某市 is no city
    assert retention.coarse_address("上海市浦东新区张江路100号") == "上海市"
    assert retention.coarse_address("广东省 佛山市 南海区") == "广东省 佛山市"
    assert retention.coarse_address("南海区某某路100号") == ""
    assert retention.cleared_slots({"收件地址": "广东佛山南海区某某路100号"}) == {"收件地址": "广东（详细地址已清除）"}


def test_every_copy_is_cut_whatever_the_wording_and_stays_readable(bot, clock):
    """8.2 on this PC with the wordings the case files showed (no province in front, a label
    without a colon, a table cell, after a name and a phone); the JSON copies (events, a job's
    meta) stay JSON: a label's value never runs past the end of its string."""
    messages = MessageStore(initialize_db(":memory:"))
    bot.prm._scrub_messages = messages.rewrite_chat
    text = "收件信息：张三，13812345678，南海区某某路100号1栋101"
    messages.insert_message({"message_id": "m1", "chat_id": CREATOR, "sender_id": CREATOR, "sender_name": "张三",
                             "content": text, "msg_type": 1, "timestamp": int(clock.now)})
    packet = drafted(bot, draft(slots={"收件人": "张三"}, reply_draft="确认：张三 〈手机1〉 南海区某某路100号1栋101",
                                reason="| 地址 | 南海区某某路100号1栋101 |"), text=text)
    for kind, line in (("operator_message", "[10:00] 地址 广东佛山南海区某某路100号"),
                       ("creator_message", "[10:01] 地址：南海区某某路100号1栋101")):
        bot.prm.store.add_event(1, 1, kind, {"text": line}, actor="operator", now=clock.now)
    clock.now += 91 * DAY
    assert bot.prm.purge_due() == 1
    everything = json.dumps([bot.prm.store.packets(limit=100), bot.prm.store.events(1, limit=100),
                             bot.relay.store.list_jobs(100)], ensure_ascii=False)
    assert "某某路" not in everything and "南海区" not in everything and "13812345678" not in everything
    stored = messages.conn.execute("SELECT content FROM messages WHERE chat_id = ?", (CREATOR,)).fetchone()[0]
    assert stored == "收件信息：张三，138****5678，（详细地址已清除）"
    lines = [e["detail"]["text"] for e in bot.prm.store.events(1, limit=100)
             if e["kind"] in ("operator_message", "creator_message")]
    assert lines == ["[10:01] 地址：（详细地址已清除）", "[10:00] 地址 广东（详细地址已清除）"]
    cut = bot.prm.store.packet(packet["id"])
    assert cut["text"] == "确认：张三 〈手机1〉 （详细地址已清除）" and cut["reason"] == "| 地址 | （详细地址已清除） |"
    [job] = [j for j in bot.relay.store.list_jobs(100) if j["id"] == packet["job_id"]]
    assert job["text"].endswith("收件信息：张三，〈手机1〉，（详细地址已清除）")
    assert all(isinstance(json.loads(j["meta"]), dict) for j in bot.relay.store.list_jobs(100))


# ── settings ──────────────────────────────────────────────────────────────

def test_the_new_settings_have_ranges():
    with pytest.raises(RuntimeError) as e:
        _validate_config({"prm_takeover_min": 1, "prm_holding_min": 500, "prm_holding_text": "", "prm_retention_days": 0,
                          "prm_commission_after": "shipped"})
    message = str(e.value)
    for key in ("PRM_TAKEOVER_MIN", "PRM_HOLDING_MIN", "PRM_HOLDING_TEXT", "PRM_RETENTION_DAYS", "PRM_COMMISSION_AFTER"):
        assert key in message
    config = BotConfig()
    assert (config.prm_takeover_min, config.prm_holding_min, config.prm_retention_days) == (120, 10, 90)
    assert config.prm_commission_after == "delivered"                       # 专属佣金等达人签收以后


# ── the backend tells PRM about this account's own lines ──────────────────

class FakeClient:
    _config = {"myWxid": "wxid_bot"}

    def __init__(self, messages):
        self.messages = messages

    def get_messages(self, talker, limit=50):
        return self.messages

    def resolve_nickname(self, wxid):
        return {"wxid_bot": "机器人号", CREATOR: "小美"}.get(wxid, wxid)

    def get_display_names(self, usernames):
        return {u: self.resolve_nickname(u) for u in usernames}


def test_a_long_reply_read_back_compressed_confirms_it_and_takes_nothing_over(bot, clock):
    """Windows, 2026-10-26: WeChat stored the 124-character draft zstd compressed; it was read
    back as a picture and the chat was taken over.  Read back through the backend now."""
    import zstandard
    long_reply = "好的～帮你核对一下收件信息：收件人测试，电话〈手机1〉，地址上海市浦东新区测试路1号2栋301。没问题回我一下哦～" * 2
    packet = drafted(bot, draft(reply_draft=long_reply))
    bot.prm.decide(packet["id"], "send")
    bot.prm.send_approved()
    sent_text = bot.texts[-1][1]
    assert "13812345678" in sent_text
    raw = [{"sender_username": "wxid_bot", "local_type": 1, "create_time": int(clock.now), "local_id": "z1",
            "message_content": zstandard.ZstdCompressor().compress(sent_text.encode("utf-8")).hex()}]
    backend = WcdbBackend(bot_display_name="机器人", groups=["*"],
                          config=BotConfig(private_chat_enabled=True))
    backend._client = FakeClient(raw)
    backend._chat_is_group[CREATOR] = False
    backend._running = True
    backend.set_private_filter(bot.prm.is_party_chat)
    backend.set_own_message_hook(bot.prm.on_own_message)
    backend._dispatch_message = lambda msg, callback: None
    backend._poll_group("小美", CREATOR, Mock())
    assert bot.prm.store.packet(packet["id"])["outcome"] == "sent_confirmed"
    assert bot.prm.store.deal(1)["mode"] == "copilot"
    assert not [e for e in bot.prm.store.events(1) if e["kind"] in ("takeover", "operator_message")]


def test_own_lines_in_a_creators_chat_reach_the_hook_and_nowhere_else():
    now = int(time.time())
    raw = [{"sender_username": who, "message_content": text, "local_type": 1, "create_time": now,
            "local_id": f"m{i}"} for i, (who, text) in enumerate([(CREATOR, "你好"), ("wxid_bot", "我亲手回的")])]
    for chat, registered, expect in ((CREATOR, True, ["我亲手回的"]), ("wxid_friend", False, [])):
        backend = WcdbBackend(bot_display_name="机器人", groups=["*"],
                              config=BotConfig(private_chat_enabled=True))
        backend._client = FakeClient(raw)
        backend._chat_is_group[chat] = False
        backend._running = True
        backend.set_private_filter(lambda username, registered=registered: registered)
        heard = []
        backend.set_own_message_hook(lambda msg: heard.append(msg["content"]))
        dispatched = []
        backend._dispatch_message = lambda msg, callback: dispatched.append(msg["sender_id"])
        backend._poll_group("小美", chat, Mock())
        for msg in backend._burst.flush_all():
            dispatched.append(msg["sender_id"])
        assert heard == expect and dispatched == [CREATOR]                    # never to the router
    backend.set_own_message_hook(lambda msg: 1 / 0)                           # a broken hook: polling goes on
    backend._tell_own_message({"chat_id": "wxid_friend", "is_group": False})

def test_send_race_condition_notes_sent_before_wechat_reads_back(bot, clock):
    """If WeChat's WCDB polling detects the sent message or attachment during sending
    (before the send action returns), it must be recognised as the bot's own send,
    confirm the packet, and NOT trigger manual takeover."""
    packet = drafted(bot, draft(reply_draft="这是预先登记的回复"))
    bot.prm.decide(packet["id"], "send")

    orig_send = bot._send
    def simulated_send(chat_id, text):
        bot.prm.on_own_message({"chat_id": chat_id, "content": text, "msg_type": 1, "timestamp": clock.now})
        return orig_send(chat_id, text)

    bot.prm._send = simulated_send
    bot.prm.send_approved()
    assert bot.prm.store.packet(packet["id"])["outcome"] == "sent_confirmed"
    assert bot.prm.store.deal(1)["mode"] == "copilot"
    assert not [e for e in bot.prm.store.events(1) if e["kind"] in ("takeover", "operator_message")]


def test_a_failed_packet_stays_failed_when_its_text_is_read_back_late(clock, tmp_path):
    b = Bot(clock, tmp_path, files_ok=False)
    b.prm.register(CREATOR, "小美")
    p = pending_packet(b, draft(attachments_to_send=["assets/a.txt"]), files=[("a.txt", b"a")])
    b.prm.decide(p["id"], "send")
    b.prm.send_approved()                                                     # the text went, the file not
    clock.now += 2
    b.prm.on_own_message(own(b, "确认一下：小美，手机13812345678。"))          # the text shows up after that
    packet = b.prm.store.packet(p["id"])
    assert packet["status"] == "failed" and packet["outcome"] == "failed"
    assert b.prm.store.deal(1)["mode"] == "copilot"
    b.relay.stop()


def test_a_later_file_failing_keeps_the_earlier_file_the_bots(clock, tmp_path):
    b = Bot(clock, tmp_path)
    b.prm.register(CREATOR, "小美")
    p = pending_packet(b, draft(attachments_to_send=["assets/a.txt", "assets/b.txt"]),
                       files=[("a.txt", b"a"), ("b.txt", b"b")])
    goes = iter([True, False])
    b.prm._send_file = lambda chat, path: next(goes)                          # a.txt goes, b.txt does not
    b.prm.decide(p["id"], "send")
    b.prm.send_approved()
    assert b.prm.store.packet(p["id"])["error"] == "文件「b.txt」没发出去"
    clock.now += 2
    b.prm.on_own_message(own(b, "[文件]", msg_type=49))                       # a.txt shows up in WeChat
    assert b.prm.store.deal(1)["mode"] == "copilot"
    assert not [e for e in b.prm.store.events(1) if e["kind"] in ("takeover", "operator_message")]
    b.relay.stop()


def test_a_failed_send_takes_back_only_its_own_line(bot, clock):
    first = drafted(bot, draft(reply_draft="好的，收到～"))
    bot.prm.decide(first["id"], "send")
    bot.prm.send_approved()                                                   # WeChat has not shown it yet
    second = drafted(bot, draft(reply_draft="好的，收到～"))
    bot.prm.decide(second["id"], "send")
    bot.send_ok = False
    bot.prm.send_approved()                                                   # the same words, not sent
    bot.prm.on_own_message(own(bot, "好的，收到～"))                          # the first one shows up
    assert bot.prm.store.packet(first["id"])["outcome"] == "sent_confirmed"
    assert bot.prm.store.packet(second["id"])["outcome"] == "failed"


def test_a_creator_written_straight_into_the_database_is_read_at_once(bot):
    """The console writes to the database itself when it has no handle on the running
    service: the chat filter looks there before it says no."""
    assert not bot.prm.is_party_chat("wxid_creator02")
    bot.prm.store.add_party("wxid_creator02", "小丽", "", bot.clock.now)
    assert bot.prm.is_party_chat("wxid_creator02")


def test_the_clean_up_clears_her_friend_add_records_and_the_numbers_in_her_baiying_nickname(bot, clock):
    """加百应达人微信 (功能 R): linking cleared her numbers already; the 8.2 clean-up clears them once more and masks
    a number in her 百应 nickname, in the record and in her 抖音 link."""
    record, _ = bot.prm.store.add_friend_add(
        state="linked", source="paste", aweme_id="dy_demo01", nickname="小美 13800000000", wechat="abcdefyz",
        phone="13800000000", masked={"wechat": "ab****yz", "phone": "138****0000"}, party_id=1, now=clock.now)
    stranger, _ = bot.prm.store.add_friend_add(state="offered", source="paste", aweme_id="dy_demo02", wechat="other123",
                                               now=clock.now)
    bot.prm.store.add_creator_link(1, "dy_demo01", nickname="小美 13800000000", source="friend_add", now=clock.now)
    counts = bot.prm.purge(bot.prm.store.deal(1), clock.now)
    assert counts["friend_adds"] == 2
    kept = bot.prm.store.friend_add(record["id"])
    assert (kept["wechat"], kept["phone"], kept["nickname"]) == ("", "", "小美 138****0000")
    assert kept["masked"] == {"wechat": "ab****yz", "phone": "138****0000"}
    assert bot.prm.store.creator_links(1)[0]["nickname"] == "小美 138****0000"
    assert bot.prm.store.friend_add(stranger["id"])["wechat"] == "other123"       # not hers: left alone
    assert bot.prm.purge(bot.prm.store.deal(1), clock.now)["friend_adds"] == 0     # once more: nothing changes
