"""起草时带上最近的聊天原话 (PRM_DRAFT_RECENT_CHAT, 2026-11-20, src/prm/recent_chat.py): a creator's draft job carries the
chat's last N messages word for word (``meta.recent_chat``, read by the reader of 读聊天: WcdbBackend ``chat_lines`` with
``senders``), and a message of hers that quotes another (WeChat 引用) says what it quotes in the job's text.

The PRM service is real (test_prm's Bot); the reader is a fake with ``chat_lines``' answer shape, except in the last
part: the real WcdbBackend over a fake WeChat database (tests/test_prm_catchup.py), the router and the relay wired as
Bot.run wires them.  Every name, id, number and line here is made up."""

import json
import logging
import os
import time
from unittest.mock import patch

import pytest

from test_group_link import LinkBackend, gmsg as group_msg, linked
from test_prm import CREATOR, Bot, Clock, config as prm_config, draft
from test_prm_buyin import EPOCH, INTERVAL, AWEME, UID, listed
from test_prm_draft_note import every_job_kind
from test_prm_catchup import World, clock_text as catchup_clock_text

from src.config import BotConfig, _validate_config
from src.edge import text as T
from src.prm import recent_chat as R
from src.prm.service import SETTLE_SEC, ack_only
from src.relay.service import job_meta

ME = "wxid_me01"
OTHER = "wxid_creator02"
PHONE = "13900001111"
PIC_XML = '<?xml version="1.0"?><msg><img md5="0123456789abcdef0123456789abcdef" length="404"/></msg>'


def clock_text(at):
    return time.strftime("%m-%d %H:%M", time.localtime(at))


class Reader:
    """The WCDB backend as PRM asks it for a chat's latest lines: ``chat_lines`` (with ``senders``) answers the lines a
    test wrote (oldest first, ``chat_lines``' shape: id, at, who, kind, text, sender, a reply's quote_*)."""

    def __init__(self, own=ME):
        self.own = own
        self.lines: dict[str, list] = {}
        self.asked: list = []
        self.fail = False
        self.count = 0

    def own_wxid(self):
        return self.own

    def chat_lines(self, chat, last=30, before=None, senders=False):
        self.asked.append((chat, last, senders))
        if self.fail:
            raise RuntimeError("the database went away")
        return {"lines": [dict(line) for line in self.lines.get(chat, [])][-last:], "more": False}

    def add(self, chat, sender, text, at, kind="text", name="小美", **extra):
        """A line of ``chat``: ours (``sender`` ME: who "me"), WeChat's own (sender "": who ""), else the sender's."""
        self.count += 1
        line = {"id": extra.pop("id", f"r{self.count}"), "at": int(at), "kind": "system" if not sender else kind,
                "text": text, "has_image": kind == "image", "sender": sender,
                "who": "me" if sender == self.own else (name if sender else "")}
        line.update(extra)
        self.lines.setdefault(chat, []).append(line)
        return line["id"]


@pytest.fixture
def clock():
    return Clock(time.mktime((2026, 11, 20, 10, 0, 0, 0, 0, -1)))


def make(clock, tmp_path, n=4, reader=None, **prm):
    b = Bot(clock, tmp_path, prm_draft_recent_chat=n, **prm)
    b.reader = reader or Reader()
    b.prm.boss_groups.attach(b.reader)
    b.prm.register(CREATOR, "小美", "测试达人")
    return b


@pytest.fixture
def bot(clock, tmp_path):
    b = make(clock, tmp_path)
    yield b
    b.prm.stop()
    b.relay.stop()


def latest_job(b, chat=CREATOR):
    job = b.relay.store.latest_open(chat, drafts_only=True, system=False)
    assert job is not None
    return job, job_meta(job)


def quoting(b, words, quoted, *, quoted_type="1", by=ME, **extra):
    """Her reply quoting a line (WeChat 4's appmsg kind 57, as the backend standardizes it)."""
    return b.msg(words, msg_type=49, msg_subtype=57, quoted_content=quoted, quoted_type=quoted_type,
                 quoted_sender_id=by, quoted_sender_name="", quoted_server_id="77", **extra)


# ── what a quote is ──────────────────────────────────────────────────────────

@pytest.mark.parametrize("fields, parts", [
    ({"quoted_content": "这是新款的色卡～", "quoted_type": "1"}, ("text", "这是新款的色卡～")),
    ({"quoted_content": "wxid_abc:\n  两顶  都要 ", "quoted_type": "1"}, ("text", "两顶 都要")),
    ({"quoted_content": PIC_XML, "quoted_type": "3"}, ("image", "")),
    ({"quoted_content": PIC_XML}, ("image", "")),                              # (the Mac's edge side: no type)
    ({"quoted_content": "<msg><voicemsg length='3'/></msg>", "quoted_type": "34"}, ("voice", "")),
    ({"quoted_content": "<msg><videomsg length='3'/></msg>"}, ("video", "")),
    ({"quoted_content": "<msg><emoji md5='x'/></msg>", "quoted_type": "47"}, ("sticker", "")),
    ({"quoted_content": "<msg><appmsg><title>货盘 测试.xlsx</title><type>6</type></appmsg></msg>",
      "quoted_type": "49"}, ("file", "货盘 测试.xlsx")),
    ({"quoted_content": "<msg><appmsg><title>新款上架</title><type>5</type><url>https://example.com</url></appmsg></msg>",
      "quoted_type": "49"}, ("link", "新款上架")),
    ({"quoted_content": "<msg><appmsg><title>群聊的聊天记录</title><type>19</type></appmsg></msg>",
      "quoted_type": "49"}, ("record", "群聊的聊天记录")),
    ({"quoted_content": "<msg><appmsg><title>那就两顶</title><type>57</type></appmsg></msg>", "quoted_type": "49"},
     ("text", "那就两顶")),
    ({"quoted_content": "<msg><appmsg><title>x</title><type>2000</type></appmsg></msg>", "quoted_type": "49"},
     ("message", "")),
    ({"quoted_content": "<msg><broken", "quoted_type": "49"}, ("message", "")),
    ({"quoted_content": "<3 这款", "quoted_type": ""}, ("text", "<3 这款")),          # words that start with 「<」
    ({"quoted_content": "", "quoted_server_id": "9", "quoted_type": "3"}, ("image", "")),
    ({"quoted_content": ""}, ("", "")),                                          # no reply
])
def test_quote_parts_say_what_a_reply_quotes(fields, parts):
    assert T.quote_parts({"msg_type": 49, "content": "好的", **fields}) == parts


def test_quote_sender_is_chatusr_else_a_persons_fromusr():
    assert T.quote_sender({"quoted_sender_id": "wxid_a", "quoted_from_usr": "wxid_b"}) == "wxid_a"
    assert T.quote_sender({"quoted_sender_id": "", "quoted_from_usr": "wxid_b"}) == "wxid_b"
    assert T.quote_sender({"quoted_from_usr": "1000@chatroom"}) == "" and T.quote_sender({}) == ""


def test_the_quote_note_wording_and_its_cut():
    assert R.quote_note("image", "", "我方", "她") == "（她引用了一张我方发的图片）"
    assert R.quote_note("image") == "（引用了一张图片）"
    assert R.quote_note("text", "这是新款的色卡～", "我方", "她") == "（她引用了我方的话：这是新款的色卡～）"
    assert R.quote_note("text", "两顶都要", "", "她") == "（她引用了一句话：两顶都要）"
    assert R.quote_note("text", "", "我方", "她") == "（她引用了一条我方发的消息）"
    assert R.quote_note("file", "货盘.xlsx", "我方", "她") == "（她引用了一个我方发的文件：货盘.xlsx）"
    assert R.quote_note("record", "聊天记录标题", "她自己", "") == "（引用了一份她自己发的聊天记录：聊天记录标题）"
    assert R.quote_note("text", "长" * 80, "我方", "她") == f"（她引用了我方的话：{'长' * 60}…）"
    assert R.quote_note("", "x") == ""
    assert R.QUOTE_LINE.match("（她引用了一张我方发的图片）") and R.QUOTE_LINE.match("（她那边的人引用了我方的话：好）")
    assert not R.QUOTE_LINE.match("（我说的是：她引用了）") and not R.QUOTE_LINE.match("她引用了一张图片")


def test_the_setting_is_a_number_of_lines_0_to_60():
    assert [R.lines_wanted(v) for v in (None, "", 0, "5", 30, 60, 61, -3, "x", 2.0)] == [0, 0, 0, 5, 30, 60, 60, 0, 0, 2]
    assert BotConfig().prm_draft_recent_chat == 0
    for ok in (0, 1, 30, 60):
        _validate_config({"prm_draft_recent_chat": ok})
    for bad in (-1, 61, 200):
        with pytest.raises(RuntimeError, match="PRM_DRAFT_RECENT_CHAT must be between 0 \\(off\\) and 60"):
            _validate_config({"prm_draft_recent_chat": bad})


def test_the_setting_is_read_from_the_environment():
    from src.config import load_config

    with patch.dict(os.environ, {"PRM_DRAFT_RECENT_CHAT": "30"}, clear=True):
        assert load_config().prm_draft_recent_chat == 30
    with patch.dict(os.environ, {}, clear=True):
        assert load_config().prm_draft_recent_chat == 0


def test_the_console_offers_the_setting_after_the_sample_site_tiers():
    from src.web import advanced_config as adv

    prm = next(g for g in adv.GROUPS if g["id"] == "prm")
    keys = [f["key"] for f in prm["fields"]]
    assert keys.index("PRM_DRAFT_RECENT_CHAT") == keys.index("PRM_SAMPLE_SITE_TIERS") + 1
    field = adv.FIELDS["PRM_DRAFT_RECENT_CHAT"]
    assert (field["type"], field["min"], field["max"], field["default"]) == ("int", 0, 60, "0")
    assert [r["key"] for r in field["requires"]] == ["PRM_COPILOT"] and "0 = 关" in field["help"]
    assert adv.validate_updates({"PRM_DRAFT_RECENT_CHAT": "30"}, {}) == {}
    assert list(adv.validate_updates({"PRM_DRAFT_RECENT_CHAT": "61"}, {})) == ["PRM_DRAFT_RECENT_CHAT"]


def test_ack_only_leaves_a_quotes_note_out():
    assert ack_only("[11-20 10:00] 好滴\n（她引用了我方的话：明天寄出）") is True
    assert ack_only("[11-20 10:00] 好滴\n（她引用了一张我方发的图片）\n[11-20 10:01] 这款有黑色吗") is False
    assert ack_only("（她引用了一张我方发的图片）") is False                      # nothing of hers


def test_earliest_stamp_reads_a_job_texts_times():
    now = time.mktime((2026, 11, 20, 10, 0, 0, 0, 0, -1))
    assert R.earliest_stamp("[11-20 09:58] a\n[11-19 21:03] b\n（她引用了一张图片）", now) == time.mktime(
        (2026, 11, 19, 21, 3, 0, 0, 0, -1))
    jan = time.mktime((2027, 1, 1, 0, 5, 0, 0, 0, -1))
    assert R.earliest_stamp("[12-31 23:59] 跨年", jan) == time.mktime((2026, 12, 31, 23, 59, 0, 0, 0, -1))
    assert R.earliest_stamp("没有时间", now) is None


# ── off ──────────────────────────────────────────────────────────────────────

def test_off_by_default_nothing_is_read_and_the_job_is_as_before(clock, tmp_path):
    b = make(clock, tmp_path, n=0)
    try:
        b.reader.add(CREATOR, ME, "这是新款的色卡～", clock.now - 60)
        b.prm.handle(quoting(b, "这是全部的商品吗", PIC_XML, quoted_type="3"))
        job, meta = latest_job(b)
        assert job["text"] == f"[{clock_text(clock.now)}] 这是全部的商品吗"     # no quote's line
        assert R.KEY not in meta and b.reader.asked == []
    finally:
        b.prm.stop()
        b.relay.stop()


def test_a_config_object_without_the_setting_is_off(clock, tmp_path):
    b = Bot(clock, tmp_path)
    try:
        assert b.prm._recent_n == 0 and not hasattr(prm_config(), "prm_draft_recent_chat")
    finally:
        b.prm.stop()
        b.relay.stop()


# ── her message's job ────────────────────────────────────────────────────────

def test_her_job_carries_the_chats_last_lines_before_her_message(bot, clock):
    """Both sides' real lines, oldest first, the newest N (4): WeChat's own lines and lines older than 7 days left out, a
    picture / file / voice as their placeholders, her number as her words' placeholder, her new message not repeated."""
    r, now = bot.reader, clock.now
    r.add(CREATOR, CREATOR, "很久以前问过价格", now - 8 * 86400)
    r.add(CREATOR, ME, "老师您好～我们是品牌测试的运营", now - 3000)
    r.add(CREATOR, "", "你已添加了小美，现在可以开始聊天了。", now - 2950)
    r.add(CREATOR, CREATOR, f"你好，我电话 {PHONE}", now - 2800)
    r.add(CREATOR, ME, "[图片]", now - 2700, kind="image")
    r.add(CREATOR, ME, "[文件] 货盘.xlsx", now - 2600, kind="file")
    r.add(CREATOR, CREATOR, "[语音]", now - 2500, kind="voice")
    msg = bot.msg(f"这是全部的商品吗？还是打 {PHONE}")
    r.add(CREATOR, CREATOR, msg["content"], now, id=msg["message_id"])
    r.add(CREATOR, ME, "收到，我确认一下马上回您", now + 5)                      # (read after it: never told)
    bot.prm.handle(msg)
    job, meta = latest_job(bot)
    assert meta[R.KEY] == [
        {"who": "her", "at": clock_text(now - 2800), "text": "你好，我电话 〈手机1〉"},
        {"who": "us", "at": clock_text(now - 2700), "text": "[图片]"},
        {"who": "us", "at": clock_text(now - 2600), "text": "[文件] 货盘.xlsx"},
        {"who": "her", "at": clock_text(now - 2500), "text": "[语音]"}]
    assert job["text"] == f"[{clock_text(now)}] 这是全部的商品吗？还是打 〈手机1〉"
    assert bot.reader.asked == [(CREATOR, 4 + R.READ_MARGIN, True)]
    assert PHONE not in json.dumps(meta, ensure_ascii=False)


def test_a_long_line_is_cut_and_the_newest_n_are_kept(clock, tmp_path):
    b = make(clock, tmp_path, n=2)
    try:
        for k in range(5):
            b.reader.add(CREATOR, ME if k % 2 else CREATOR, f"第{k}句 " + "长" * 400, clock.now - 600 + k)
        b.prm.handle(b.msg("在吗"))
        _, meta = latest_job(b)
        told = meta[R.KEY]
        assert [t["text"][:3] for t in told] == ["第3句", "第4句"] and [t["who"] for t in told] == ["us", "her"]
        assert all(len(t["text"]) == R.TEXT_CHARS and t["text"].endswith("…") for t in told)
    finally:
        b.prm.stop()
        b.relay.stop()


def test_a_bursts_messages_are_all_left_out(bot, clock):
    r, now = bot.reader, clock.now
    r.add(CREATOR, ME, "寄出了，单号发您", now - 300)
    first = r.add(CREATOR, CREATOR, "好的", now - 4)
    second = r.add(CREATOR, CREATOR, "大概几天到", now - 2)
    bot.prm.handle(bot.msg("好的\n大概几天到", message_id="burst1", _burst_message_ids=[first, second]))
    _, meta = latest_job(bot)
    assert [t["text"] for t in meta[R.KEY]] == ["寄出了，单号发您"]


def test_without_her_message_in_the_lines_its_time_cuts_them(bot, clock):
    r, now = bot.reader, clock.now
    r.add(CREATOR, ME, "老师看看这几款", now - 90)
    r.add(CREATOR, CREATOR, "嗯嗯", now)                                     # (an id the reader made: not hers)
    bot.prm.handle(bot.msg("嗯嗯"))
    _, meta = latest_job(bot)
    assert [t["text"] for t in meta[R.KEY]] == ["老师看看这几款"]


def test_her_lines_a_job_carries_from_an_outdated_draft_are_not_told_twice(bot, clock):
    """Her first line's draft waits in 待审批; her second puts it out of date and its job carries both lines: the chat's
    lines from the first one on (hers) are in the job's text, not in ``recent_chat``; ours before it are."""
    r = bot.reader
    r.add(CREATOR, ME, "老师您好，这是我们的货盘", clock.now - 3600)
    a = bot.msg("有黑色吗")
    r.add(CREATOR, CREATOR, a["content"], clock.now, id=a["message_id"])
    bot.prm.handle(a)
    first = bot.worker_takes()
    bot.finish(first["id"], draft(reply_draft="有的～", slots={}, message_kind="faq", stage_proposal=""))
    clock.now += 120
    b2 = bot.msg("还有棕色吗")
    r.add(CREATOR, CREATOR, b2["content"], clock.now, id=b2["message_id"])
    bot.prm.handle(b2)
    job, meta = latest_job(bot)
    assert "有黑色吗" in job["text"] and "还有棕色吗" in job["text"]
    assert [t["text"] for t in meta[R.KEY]] == ["老师您好，这是我们的货盘"]


def test_a_reader_that_fails_or_is_not_there_leaves_the_job_as_before(clock, tmp_path, caplog):
    b = make(clock, tmp_path)
    try:
        b.reader.add(CREATOR, ME, "在的", clock.now - 60)
        b.reader.fail = True
        with caplog.at_level(logging.WARNING, logger="src.prm.service"):
            b.prm.handle(b.msg("你好"))
        _, meta = latest_job(b)
        assert R.KEY not in meta and "could not be read for a draft job" in caplog.text
        assert "小美" not in caplog.text and "在的" not in caplog.text
    finally:
        b.prm.stop()
        b.relay.stop()

    class Old:                                     # an older reader: no ``senders``
        def chat_lines(self, chat, last=30, before=None):
            return {"lines": [{"id": "x", "at": int(clock.now - 9), "who": "me", "kind": "text", "text": "在的"}]}

    for backend in (Old(), object()):
        c = make(clock, tmp_path, reader=backend)
        try:
            c.prm.handle(c.msg("你好"))
            _, meta = latest_job(c)
            assert R.KEY not in meta
        finally:
            c.prm.stop()
            c.relay.stop()


def test_a_chat_with_nothing_to_tell_gives_no_key(bot):
    bot.reader.add(CREATOR, "", "你已添加了小美，现在可以开始聊天了。", bot.clock.now - 60)
    bot.prm.handle(bot.msg("你好"))
    _, meta = latest_job(bot)
    assert R.KEY not in meta


# ── quotes ───────────────────────────────────────────────────────────────────

def test_her_quote_of_our_picture_is_a_line_of_its_own_in_her_job(bot, clock):
    """The case of 2026-11-20: 「这是全部的商品吗」 quoting the picture we sent: the quoted part reaches the draft."""
    bot.prm.handle(quoting(bot, "这是全部的商品吗", PIC_XML, quoted_type="3"))
    job, _ = latest_job(bot)
    assert job["text"] == f"[{clock_text(clock.now)}] 这是全部的商品吗\n（她引用了一张我方发的图片）"


def test_her_quote_of_our_words_is_masked_and_cut(bot, clock):
    said = f"老师加我手机 {PHONE} 方便对接，" + "这批帽子都是秋冬新款" * 6
    bot.prm.handle(quoting(bot, "好的", said))
    job, _ = latest_job(bot)
    head, note = job["text"].split("\n")
    assert head == f"[{clock_text(clock.now)}] 好的"
    assert note.startswith("（她引用了我方的话：老师加我手机 〈手机1〉 方便对接，") and note.endswith("…）")
    assert PHONE not in job["text"] and bot.prm.store.tokens(1)["〈手机1〉"] == ("phone", PHONE)
    assert ack_only(job["text"]) is True                                   # 好的 quoting us is still only 好的


def test_a_number_where_the_quote_is_cut_never_goes_out_in_part(bot, clock):
    """The quoted words are masked before they are cut (a number cut in two would not be found any more)."""
    bot.prm.handle(quoting(bot, "嗯", "长" * 57 + PHONE))
    job, _ = latest_job(bot)
    assert "1390" not in job["text"] and job["text"].endswith("长〈手机…）")


@pytest.mark.parametrize("words, quoted, extra, note", [
    ("就这个尺码", "M 码", {"by": CREATOR}, "（她引用了她自己的话：M 码）"),
    ("这个表打不开", "<msg><appmsg><title>货盘.xlsx</title><type>6</type></appmsg></msg>", {"quoted_type": "49"},
     "（她引用了一个我方发的文件：货盘.xlsx）"),
    ("嗯", "这个呢", {"by": "", "quoted_from_usr": ""}, "（她引用了一句话：这个呢）"),        # WeChat named nobody
    ("嗯", "这个呢", {"by": "", "quoted_from_usr": ME}, "（她引用了我方的话：这个呢）"),      # <fromusr> only
    ("对", "那就这样", {"by": "wxid_someone"}, "（她引用了一句话：那就这样）"),
], ids=["her own", "our file", "nobody", "fromusr", "a stranger"])
def test_whose_line_she_quotes(bot, clock, words, quoted, extra, note):
    bot.prm.handle(quoting(bot, words, quoted, **extra))
    job, _ = latest_job(bot)
    assert job["text"] == f"[{clock_text(clock.now)}] {words}\n{note}"


def test_on_the_macs_edge_side_a_quote_windows_says_is_ours_is_ours(bot, clock):
    """The Mac's edge backend makes ``quoted_content`` and ``is_reply_to_bot`` of Windows' event (no type, no sender): a
    quoted picture is known by its XML."""
    msg = {"message_id": "edge-7", "chat_id": CREATOR, "sender_id": CREATOR, "sender_name": CREATOR,
           "content": "这是全部的商品吗", "msg_type": 49, "timestamp": int(clock.now), "is_group": False,
           "edge_event_id": 7, "quoted_content": PIC_XML, "is_reply_to_bot": True}
    bot.prm.handle(msg)
    job, _ = latest_job(bot)
    assert job["text"].endswith("这是全部的商品吗\n（她引用了一张我方发的图片）")


def test_a_line_of_the_recent_chat_that_quotes_says_so(bot, clock):
    r = bot.reader
    r.add(CREATOR, ME, "[图片]", clock.now - 900, kind="image")
    r.add(CREATOR, CREATOR, "这款多少钱", clock.now - 600, quote_kind="image", quote_text="", quote_sender=ME,
          quote="[消息]")
    r.add(CREATOR, ME, "日常价 299", clock.now - 300, quote_kind="text", quote_text="这款多少钱",
          quote_sender=CREATOR, quote="这款多少钱")
    bot.prm.handle(bot.msg("那直播价呢"))
    _, meta = latest_job(bot)
    assert [t["text"] for t in meta[R.KEY]] == ["[图片]", "这款多少钱（引用了一张我方发的图片）",
                                                "日常价 299（引用了她的话：这款多少钱）"]


# ── the jobs without a message of hers ───────────────────────────────────────

def test_every_reply_job_of_hers_carries_it_and_her_baiying_draft_does_not(clock, tmp_path):
    """Her message's, a 专属佣金 step's, a 开场白's (another creator); never a 百应 draft's (it carries its conversation)."""
    clock.now = EPOCH
    b = make(clock, tmp_path)
    try:
        b.prm._buyin_sec = INTERVAL
        b.prm.creator_directory = listed({"wxid": CREATOR, "platform": "DY", "platform_no": AWEME,
                                          "platform_uid": UID})
        b.prm.register(OTHER, "小兰", "测试达人")
        b.reader.add(CREATOR, ME, "老师您好～", clock.now - 600)
        b.reader.add(OTHER, ME, "您好，我是品牌测试的运营", clock.now - 600)
        metas = every_job_kind(b, clock)
        told = {kind: [t["text"] for t in meta.get(R.KEY) or []] for kind, meta in metas.items()}
        assert told == {"message": ["老师您好～"], "step": ["老师您好～"], "opening": ["您好，我是品牌测试的运营"],
                        "buyin": []}
    finally:
        b.prm.stop()
        b.relay.stop()


def test_a_huopan_a_handcards_and_a_signed_hello_job_carry_it(clock, tmp_path):
    b = make(clock, tmp_path, prm_handcards="on")
    try:
        b.reader.add(CREATOR, CREATOR, "收到啦", clock.now - 600)
        assert b.prm.ask_huopan(1)["ok"]
        _, meta = latest_job(b)
        assert meta["huopan"] and [t["text"] for t in meta[R.KEY]] == ["收到啦"]
        b.relay.store.cancel_if_pending(latest_job(b)[0]["id"], clock.now)
        asked = b.prm.ask_handcards(1, items=None)
        assert asked["ok"], asked
        meta = job_meta(b.relay.store.get(asked["job"]))
        assert meta["handcards"]["by"] == "console" and [t["text"] for t in meta[R.KEY]] == ["收到啦"]
        b.relay.store.cancel_if_pending(asked["job"], clock.now)
        deal = b.prm.store.deal(1)
        row = {"order_no": "YP20261120001", "signed_at": clock.now - 3600}
        job_id = b.prm._ask_signed_hello(row, deal, b.prm.store.party(1), clock.now)
        meta = job_meta(b.relay.store.get(job_id))
        assert meta["signed"]["order"] == "YP20261120001" and [t["text"] for t in meta[R.KEY]] == ["收到啦"]
    finally:
        b.prm.stop()
        b.relay.stop()


# ── a group's job ────────────────────────────────────────────────────────────

class GroupReader(LinkBackend):
    """test_group_link's backend with the reader of 读聊天 too."""

    def __init__(self, **kw):
        super().__init__(**kw)
        self.reader = Reader(own=self.own)

    def chat_lines(self, chat, last=30, before=None, senders=False):
        return self.reader.chat_lines(chat, last, before, senders)


@pytest.mark.parametrize("her_side", ["off", "on"])
def test_a_group_jobs_lines_say_who_by_the_group_codes_roles_and_hide_the_bosss_name(clock, tmp_path, her_side):
    """A group linked by hand: us, the boss by PRM_BOSS_CALL (his name never goes out), the others 群成员 (with
    PRM_GROUP_HER_SIDE on, her side's people: 她那边), her; WeChat's own line left out; her quote of ours."""
    from test_group_link import BD, COLLEAGUE, GROUP, groups as session_groups
    from test_prm_boss_groups import BOSS, BOSS_ID, make as boss_make

    from src.admin import AdminCommandHandler

    backend = GroupReader()
    b = boss_make(clock, tmp_path, on=False, backend=backend, prm_draft_recent_chat=10,   # (test_group_link's setup)
                  prm_group_her_side=her_side)
    handler = AdminCommandHandler()
    handler.set_group_links(b.prm.group_links)
    b.say = handler.handle
    session_groups(b)
    try:
        linked(b, member=1)
        r, now = backend.reader, clock.now
        r.add(GROUP, ME, "大家好，我是品牌测试的运营", now - 900)
        r.add(GROUP, BOSS_ID, f"{BOSS}介绍一下，这位是小美老师", now - 800, name=BOSS)
        r.add(GROUP, BD, "我是她的商务，有事找我", now - 700, name="测试商务")
        r.add(GROUP, CREATOR, "你们家帽子多少钱", now - 600, quote_kind="text", quote_text="大家好，我是品牌测试的运营",
              quote_sender=ME, quote="大家好")
        r.add(GROUP, COLLEAGUE, "收到", now - 500, name="品牌同事")
        r.add(GROUP, "", "\"测试商务\"邀请\"品牌同事\"加入了群聊", now - 400)
        clock.now += 30
        msg = group_msg(b, "有没有黑色")
        r.add(GROUP, CREATOR, msg["content"], clock.now, id=msg["message_id"])
        b.prm.handle(msg)
        job = b.relay.store.latest_open(GROUP, drafts_only=True, system=False)
        told = job_meta(job)[R.KEY]
        others = "她那边" if her_side == "on" else "群成员"
        assert [(t["who"], t["text"]) for t in told] == [
            ("us", "大家好，我是品牌测试的运营"),
            ("老板", "老板介绍一下，这位是小美老师"),
            (others, "我是她的商务，有事找我"),
            ("her", "你们家帽子多少钱（引用了我方的话：大家好，我是品牌测试的运营）"),
            (others, "收到")]
        assert BOSS not in json.dumps(job_meta(job), ensure_ascii=False)
    finally:
        b.prm.stop()
        b.relay.stop()


# ── the real backend ─────────────────────────────────────────────────────────

REPLY_XML = ('<msg><appmsg><title>这是全部的商品吗</title><type>57</type><refermsg><type>3</type><svrid>{svr}</svrid>'
             '<fromusr>{chat}</fromusr><chatusr>{by}</chatusr><displayname>商务号</displayname>'
             '<content>{content}</content></refermsg></appmsg></msg>')


def test_the_real_backend_reads_the_chat_and_her_quote_reaches_the_job(world):
    """The real WcdbBackend, router, relay and PRM over a fake WeChat database (wired as Bot.run wires them, the
    backend attached to PRM as ``Bot._start_prm`` does): we sent a picture and a line, she quotes the picture."""
    from xml.sax.saxutils import escape
    from test_prm_catchup import ME as OWN

    world.register()
    now = world.clock.now
    world.wechat.say(CREATOR, CREATOR, f"你好，我是小美，电话 {PHONE}", now - 600)
    world.wechat.say(CREATOR, OWN, PIC_XML, now - 300, local_type=3)
    world.wechat.say(CREATOR, OWN, "老师这是我们的货盘～", now - 290)
    run = world.run(catchup_hours=0, prm_draft_recent_chat=10)      # (the lines so far are history: primed)
    run.prm.boss_groups.attach(run.backend)
    run.poll()
    assert [j for j in world.jobs() if j["kind"] == "prm"] == []
    world.clock.now += 10
    world.wechat.say(CREATOR, CREATOR, REPLY_XML.format(svr="svr2", chat=CREATOR, by=OWN, content=escape(PIC_XML)),
                     world.clock.now, local_type=(57 << 32) | 49)
    run.poll()
    [job] = [j for j in world.jobs() if j["kind"] == "prm"]
    meta = job_meta(job)
    assert job["text"] == f"[{catchup_clock_text(world.clock.now)}] 这是全部的商品吗\n（她引用了一张我方发的图片）"
    assert [(t["who"], t["text"]) for t in meta[R.KEY]] == [
        ("her", "你好，我是小美，电话 〈手机1〉"), ("us", "[图片]"), ("us", "老师这是我们的货盘～")]
    assert PHONE not in json.dumps(meta, ensure_ascii=False)
    # 读聊天 as the relay reads it: no sender, no quote_* (no wxid leaves this PC that way)
    peek = run.backend.chat_lines(CREATOR, 5)
    assert all("sender" not in line and "quote_sender" not in line for line in peek["lines"])
    assert peek["lines"][-1]["quote"] == "[消息]"
    told = run.backend.chat_lines(CREATOR, 5, senders=True)["lines"][-1]
    assert (told["quote_kind"], told["quote_sender"], told["sender"]) == ("image", OWN, CREATOR)


@pytest.fixture
def world(tmp_path, monkeypatch):
    monkeypatch.chdir(tmp_path)
    w = World(tmp_path)
    yield w
    w.stop()
