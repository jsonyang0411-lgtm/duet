"""SEND_CONFIRM (src/wechat/send_confirm.py, 2026-11-21): a text the window typed is awaited until the poll reads its
own line back from the chat; one that never shows is sent again in the admin's own chat (at most SEND_CONFIRM_RESENDS
more times) and told to the unconfirmed hook otherwise: the bot's ``UnshownTeller`` says it in one line in the admin's
chat (a PRM draft's by its number), never sending it again.  Off by default: nothing remembered, every send as before.

The real WCDB backend's poll over a fake database (``Db``: rows per chat; a chat in ``failing`` answers with an error
code), a fake window (``Rig.type``: a send that shows writes this account's row, one in ``lose`` does not) and a
monotonic clock of the test's.  Names, ids and texts are made up.
"""

import itertools
import logging
import os
from types import SimpleNamespace
from unittest.mock import patch

import pytest
import zstandard as zstd

from src.config import BotConfig, _validate_config, load_config
from src.wechat import send_confirm as sc
from src.wechat.send_confirm import (CONFIRM_GAP_SEC, SEND_CONFIRM_RESENDS, SEND_CONFIRM_SEC, SendConfirm, same_text,
                                     text_key)
from src.wechat.wcdb_backend import WcdbBackend
from src.wechat.wcdb_client import WcdbCallError

ME = "wxid_testme"                  # this account's own lines (WeChat 4's data folder carries a suffix)
MY_DATA = "wxid_testme_a1b2"
ADMIN = "wxid_testadmin"
CREATOR = "wxid_testcreator"
GROUP = "300000001@chatroom"        # a group WECHAT_GROUPS reads
WATCHED = "300000002@chatroom"      # a 老板拉的群 the bot watches
MEMBER = "wxid_testmember"
NAMES = {ADMIN: "测试管理员", CREATOR: "测试达人", GROUP: "测试合作群", WATCHED: "测试老板群", MEMBER: "测试群友"}


class Clock:
    def __init__(self, now=10_000.0):
        self.now = now

    def __call__(self):
        return self.now


class Db:
    """The WeChat database the poll reads: rows per chat, oldest first."""

    _config = {"myWxid": MY_DATA}
    is_open = True

    def __init__(self):
        self.rows: dict = {}
        self.failing: set = set()
        self.ids = itertools.count(1)
        self.at = 1_800_000_000

    def add(self, chat, sender, text, *, content=None):
        self.at += 1
        group = chat.endswith("@chatroom")
        if content is None:
            content = f"{sender}:\n{text}" if group and sender != ME else text
        row = {"sender_username": sender, "message_content": content, "local_type": 1, "create_time": self.at,
               "local_id": next(self.ids)}
        self.rows.setdefault(chat, []).append(row)
        return row

    def get_messages(self, talker, limit):
        if talker in self.failing:
            raise WcdbCallError("wcdb_get_messages", ret=-3)
        return list(reversed(self.rows.get(talker, [])))[:limit]

    def resolve_nickname(self, wxid):
        return NAMES.get(wxid, wxid)

    def get_sessions(self):
        return []


class SyncPool:
    """The callback pool, run at once (the test hears what a worker thread would do)."""

    def submit(self, fn, *args, **kwargs):
        fn(*args, **kwargs)


class Rig:
    def __init__(self, *, confirm="on", admin=ADMIN):
        self.clock = Clock()
        self.db = Db()
        self.backend = b = WcdbBackend(bot_display_name="测试助手", groups=["*"],
                                       config=BotConfig(send_confirm=confirm, admin_wxid=admin))
        b._client = self.db
        if b._confirm is not None:
            b._confirm._clock = self.clock
        for chat in (ADMIN, CREATOR, GROUP, WATCHED):
            b._chat_names[chat] = NAMES[chat]
            b._chat_is_group[chat] = chat.endswith("@chatroom")
        b._watched[WATCHED] = {"since": 0.0, "name": NAMES[WATCHED], "looked_at": 0.0, "caught_up": True}
        b._window_target = lambda chat, name="": (b._chat_names.get(chat) or name or chat, None)
        b._send_and_confirm = self.type
        b._pool = SyncPool()
        b._running = True
        self.lose = 0                   # the next this many sends never show in WeChat
        self.typed: list = []
        self.window_works = True
        self.during = None              # called while a send is typed (the poll thread reads meanwhile)
        self.heard: list = []           # the unconfirmed hook
        self.sent_hook: list = []
        b.set_unconfirmed_hook(lambda chat, text, at: self.heard.append((chat, text, at)))
        b.set_sent_hook(lambda chat, text: self.sent_hook.append((chat, text)))
        self.routed: list = []

    def type(self, name, chat, text):
        self.typed.append((chat, text))
        if not self.window_works:
            return False
        if self.lose:
            self.lose -= 1
        else:
            self.db.add(chat, ME, text)
        if self.during is not None:
            self.during()
        return True

    def route(self, msg):
        self.routed.append(msg)
        return None

    def poll(self, *chats, seconds=1.0):
        self.clock.now += seconds
        for chat in chats or (ADMIN, CREATOR, GROUP, WATCHED):
            self.backend._poll_group(self.backend._chat_names[chat], chat, self.route)

    def polls(self, n, *chats, seconds=1.0):
        for _ in range(n):
            self.poll(*chats, seconds=seconds)

    def awaited(self, chat=None):
        return self.backend._confirm.awaited(chat)


@pytest.fixture
def rig():
    r = Rig()
    r.polls(2)                          # (every chat read once: what is in it now is seen)
    return r


# ── the switch ──────────────────────────────────────────────────────────────

def load(**env):
    with patch.dict(os.environ, {"ANTHROPIC_API_KEY": "sk-ant-test", **env}, clear=True):
        return load_config()


def test_the_switch_is_off_by_default_and_checked_like_the_other_send_switches():
    assert BotConfig().send_confirm == "off" and load().send_confirm == "off"
    assert load(SEND_CONFIRM="yes").send_confirm == "on" and load(SEND_CONFIRM="off").send_confirm == "off"
    with pytest.raises(RuntimeError, match="SEND_CONFIRM must be off or on"):
        _validate_config({"send_confirm": "maybe"})


def test_off_nothing_is_remembered_and_a_lost_text_is_never_reported_nor_sent_again():
    r = Rig(confirm="off")
    assert r.backend._confirm is None
    r.polls(2)
    r.lose = 1
    for chat in (ADMIN, CREATOR):
        assert r.backend.send_text(chat, "测试的一句话") is True
    r.polls(200)
    assert r.typed == [(ADMIN, "测试的一句话"), (CREATOR, "测试的一句话")]   # (each typed once, as before)
    assert r.heard == [] and len(r.sent_hook) == 2


# ── part A: awaited until read back ─────────────────────────────────────────

def test_a_text_read_back_from_its_chat_is_confirmed_and_never_reported(rig):
    assert rig.backend.send_text(CREATOR, "老师好，样品今天寄出") is True
    assert rig.awaited(CREATOR) == 1
    rig.poll()
    assert rig.awaited() == 0
    rig.polls(120)
    assert rig.heard == [] and rig.typed == [(CREATOR, "老师好，样品今天寄出")]


def test_a_text_that_never_shows_is_reported_once_after_its_chat_was_read_for_45_s(rig, caplog):
    caplog.set_level(logging.INFO)
    rig.lose = 1
    rig.backend.send_text(CREATOR, "老师好，样品今天寄出")
    sent_at = rig.backend._confirm._pending[CREATOR][0].sent_at
    rig.polls(int(SEND_CONFIRM_SEC) - 1)
    assert rig.heard == []                                       # (not yet)
    rig.polls(3)
    assert rig.heard == [(CREATOR, "老师好，样品今天寄出", sent_at)]
    rig.polls(200)
    assert len(rig.heard) == 1 and rig.typed == [(CREATOR, "老师好，样品今天寄出")]   # (once; never sent again)
    warning = [r for r in caplog.records if "SEND_CONFIRM" in r.getMessage() and r.levelno == logging.WARNING]
    assert len(warning) == 1
    line = warning[0].getMessage()
    assert CREATOR[:8] in line and CREATOR not in line and f"{len('老师好，样品今天寄出')} chars" in line
    assert "样品" not in caplog.text and NAMES[CREATOR] not in line


def test_groups_the_poll_reads_are_confirmed_too_and_a_lost_line_there_is_reported(rig):
    for chat in (GROUP, WATCHED):
        rig.backend.send_text(chat, "大家好，测试的通知")
        rig.db.add(chat, MEMBER, "收到")                      # (others write too: only our own line counts)
        rig.poll()
        assert rig.awaited(chat) == 0, chat
        rig.lose = 1
        rig.backend.send_text(chat, "第二条测试的通知")
        rig.db.add(chat, MEMBER, "第二条测试的通知")           # (a member's line with the same words is not ours)
        rig.polls(int(SEND_CONFIRM_SEC) + 2)
        assert rig.heard[-1][:2] == (chat, "第二条测试的通知"), chat
    assert len(rig.heard) == 2


def test_a_chat_the_poll_does_not_read_is_not_awaited(rig):
    rig.backend.send_text("wxid_notread", "测试")              # (the window could still find it by name)
    assert rig.awaited() == 0
    rig.backend._client = SimpleNamespace(_config={}, is_open=True)   # (this account's wxid not known: not told apart)
    rig.backend.send_text(CREATOR, "测试")
    assert rig.awaited() == 0


def test_a_text_the_groups_keyword_filter_drops_is_taken_as_shown_in_a_group_not_watched(rig):
    rig.backend.send_text(GROUP, "我邀请她进群了")                 # (the poll leaves such a line out: never read back)
    rig.backend.send_text(GROUP, '"测试"加入了群聊')
    assert rig.awaited(GROUP) == 0
    rig.backend.send_text(WATCHED, "我邀请她进群了")               # (a watched group's lines are all read)
    assert rig.awaited(WATCHED) == 1
    rig.poll()
    assert rig.awaited() == 0
    rig.backend.send_text(CREATOR, "谢谢邀请")                     # (a private chat: no filter)
    assert rig.awaited(CREATOR) == 1


def test_the_clock_runs_only_while_the_chat_is_read(rig):
    rig.lose = 1
    rig.backend.send_text(CREATOR, "测试的一句话")
    rig.polls(10)
    rig.db.failing.add(CREATOR)                                  # (an error code for this chat: a stale handle)
    rig.polls(600)                                               # (ten minutes: the other chats are read)
    assert rig.heard == []
    rig.db.failing.clear()
    rig.poll()                                                   # (back: the time it was not read does not count)
    rig.polls(int(SEND_CONFIRM_SEC) - 12)
    assert rig.heard == []
    rig.polls(4)
    assert len(rig.heard) == 1


def test_reads_far_apart_count_nothing_and_a_stopped_bot_reports_nothing(rig):
    rig.lose = 2
    rig.backend.send_text(CREATOR, "测试一")
    rig.polls(30, CREATOR, seconds=CONFIRM_GAP_SEC + 1)          # (a database that re-opens between reads)
    assert rig.heard == []
    rig.backend.send_text(ADMIN, "测试二")
    rig.backend._running = False                                  # (the bot stops: nothing is reported, nothing re-sent)
    rig.polls(200)
    assert rig.heard == [] and rig.typed == [(CREATOR, "测试一"), (ADMIN, "测试二")]


def test_a_line_seen_again_after_a_re_open_or_an_ocr_stretch_still_confirms(rig):
    """The rows of a re-opened database are marked seen by its priming (and an OCR stretch's backlog is only marked
    seen): an own line among them is ours all the same."""
    rig.lose = 1
    rig.backend.send_text(CREATOR, "测试的一句话")
    row = rig.db.add(CREATOR, ME, "测试的一句话")                 # (it shows, while the database was being re-opened)
    standardized = rig.backend._standardize(row, NAMES[CREATOR], CREATOR, resolve_voice=False, is_group=False)
    rig.backend._known_set(CREATOR).add(standardized["message_id"])   # (priming saw it first)
    rig.backend._ocr_priming = True
    rig.poll()
    assert rig.awaited() == 0
    rig.polls(100)
    assert rig.heard == []


def test_a_chat_read_no_more_forgets_what_it_awaited(rig):
    rig.lose = 1
    rig.backend.send_text(CREATOR, "测试")
    del rig.backend._chat_names[CREATOR]
    rig.backend._poll_sec = 0
    rig.backend._poll_cycle(rig.route)
    assert rig.awaited() == 0
    rig.polls(100, ADMIN)
    assert rig.heard == []


def test_two_identical_texts_each_need_a_line_of_their_own(rig):
    rig.backend.send_text(CREATOR, "好的")                         # (an older 「好的」 of ours is in the chat now)
    rig.poll()
    rig.lose = 1
    rig.backend.send_text(CREATOR, "好的")
    rig.backend.send_text(CREATOR, "好的")
    assert rig.awaited(CREATOR) == 2
    rig.poll()
    assert rig.awaited(CREATOR) == 1                               # (one line: one of the two)
    rig.polls(int(SEND_CONFIRM_SEC) + 2)
    assert [h[:2] for h in rig.heard] == [(CREATOR, "好的")]


def test_a_line_read_back_before_the_send_returned_confirms_it_never_an_older_one(rig):
    rig.during = lambda: rig.poll(CREATOR, seconds=0.1)          # (the poll reads the row while the window is still busy)
    rig.backend.send_text(CREATOR, "测试的一句话")
    assert rig.awaited() == 0
    rig.during = None
    rig.lose = 1
    rig.backend.send_text(CREATOR, "测试的一句话")                 # (its words are in the chat, an older line: not this one)
    assert rig.awaited(CREATOR) == 1


def test_a_long_text_wechat_keeps_compressed_is_read_back_as_itself(rig):
    text = "测试的长消息：收件信息核对一下，没问题回我一下哦～" * 6
    rig.lose = 1
    rig.backend.send_text(CREATOR, text)
    rig.db.add(CREATOR, ME, text, content=zstd.ZstdCompressor().compress(text.encode("utf-8")).hex())
    rig.poll()
    assert rig.awaited() == 0


def test_the_words_are_compared_without_whitespace_and_a_long_text_by_its_beginning():
    assert text_key(" 你好\n 呀​️ ") == "你好呀" and text_key("ＡＢＣ１") == "ABC1"
    assert same_text(text_key("好的，收到"), text_key("好的，\n收到 "))
    assert not same_text(text_key("好的"), text_key("好的呀")) and not same_text("", "好的")
    long = text_key("测试的一段很长的话，" * 10)
    assert same_text(long, long[:50])                              # (the first piece of a text WeChat split)
    assert not same_text(long, long[:30])                          # (too short a piece to tell)
    assert same_text(long, long[:-3] + "xyz")                      # (a little different at its end)
    assert not same_text(long, long[:40] + "别的话")                # (another text with the same beginning)
    assert not same_text(text_key("测试短句"), text_key("测试短句子"))


def test_the_confirm_alone_with_a_fake_clock():
    clock = Clock(0.0)
    confirm = SendConfirm(clock=clock)
    started = confirm.now()
    clock.now = 1.0
    confirm.saw_own_line("c", "old", "测试")                        # (seen before the send began: not this one... )
    confirm.saw_own_line("c", "new", "另一句")
    assert confirm.await_read_back("c", "另一句", 0.5, sent_at=1.0) is False   # (... this one showed meanwhile)
    assert confirm.await_read_back("c", "测试", 2.0, sent_at=1.0) is True
    assert confirm.await_read_back("c", "   ", 2.0, sent_at=1.0) is False      # (nothing to compare)
    assert started == 0.0 and confirm.awaited() == 1
    for n in range(sc.PENDING_MAX + 5):
        confirm.await_read_back("d", f"测试{n}", 2.0, sent_at=1.0)
    assert confirm.awaited("d") == sc.PENDING_MAX
    confirm.keep_chats({"c"})
    assert confirm.awaited() == 1
    confirm.clear()
    assert confirm.awaited() == 0


# ── part B: the admin's own chat ────────────────────────────────────────────

def test_a_text_for_the_admins_chat_that_did_not_show_is_sent_again_and_then_shows(rig, caplog):
    caplog.set_level(logging.INFO)
    rig.lose = 1
    rig.backend.send_text(ADMIN, "测试通知：有一份草稿在等你")
    rig.polls(int(SEND_CONFIRM_SEC) + 2)
    assert rig.typed == [(ADMIN, "测试通知：有一份草稿在等你")] * 2
    assert rig.sent_hook == [(ADMIN, "测试通知：有一份草稿在等你")]    # (the sent hook heard it once: when it first went)
    rig.polls(200)
    assert rig.typed == [(ADMIN, "测试通知：有一份草稿在等你")] * 2 and rig.heard == []
    assert "sent again (1 of 2)" in caplog.text and "ERROR" not in caplog.text and "草稿" not in caplog.text


def test_after_the_last_send_again_one_error_line_and_the_hook_hears_it_once(rig, caplog):
    rig.lose = 3
    rig.backend.send_text(ADMIN, "测试通知")
    sent_at = rig.backend._confirm._pending[ADMIN][0].sent_at
    rig.polls(4 * (int(SEND_CONFIRM_SEC) + 3))
    assert rig.typed == [(ADMIN, "测试通知")] * (1 + SEND_CONFIRM_RESENDS)
    errors = [r for r in caplog.records if r.levelno == logging.ERROR and "SEND_CONFIRM" in r.getMessage()]
    assert len(errors) == 1 and ADMIN[:8] in errors[0].getMessage() and "测试通知" not in caplog.text
    assert rig.heard == [(ADMIN, "测试通知", sent_at)]
    assert len(rig.sent_hook) == 1


def test_a_window_that_cannot_type_it_again_counts_as_a_try(rig, caplog):
    rig.lose = 1
    rig.backend.send_text(ADMIN, "测试通知")
    rig.window_works = False
    rig.polls(int(SEND_CONFIRM_SEC) + 2)
    assert len(rig.typed) == 1 + SEND_CONFIRM_RESENDS
    assert "could not be sent again" in caplog.text and len(rig.heard) == 1


def test_an_admin_wxid_prm_says_is_no_admins_chat_is_never_sent_to_twice(rig):
    """ADMIN_WXID set to a registered creator's wxid (PrmService.admin_chat_ok false): her text is never typed twice."""
    rig.backend.set_unconfirmed_hook(lambda chat, text, at: rig.heard.append((chat, text, at)), admin_ok=lambda: False)
    rig.lose = 1
    rig.backend.send_text(ADMIN, "测试的一句话")
    rig.polls(int(SEND_CONFIRM_SEC) + 2)
    assert rig.typed == [(ADMIN, "测试的一句话")] and len(rig.heard) == 1
    rig.backend.set_unconfirmed_hook(lambda chat, text, at: None, admin_ok=lambda: 1 / 0)
    assert rig.backend._admin_chat() == ""                           # (it cannot tell: nothing is sent again)


def test_no_admin_chat_set_its_texts_are_only_reported():
    r = Rig(admin="")
    r.polls(2)
    r.lose = 1
    r.backend.send_text(ADMIN, "测试通知")
    r.polls(int(SEND_CONFIRM_SEC) + 2)
    assert r.typed == [(ADMIN, "测试通知")] and len(r.heard) == 1


def test_a_notification_sent_again_is_to_wechat_review_what_a_late_one_is(tmp_path):
    """微信里审批草稿 (src/prm/wechat_review.py): the notification went out once for it (``note_sent`` at the first
    send), and the line read back is that one's, with WeChat's time (``note_read_back``): a bare 「1」 written after
    the re-sent line showed answers it, one written before does not; exactly as when the first send showed late."""
    from test_prm import Clock as PrmClock
    from test_prm_wechat_review import Desk

    notice = "#1 草稿 · 测试达人 · 私聊\n她：测试的一句\n草稿：好的老师"
    states = []
    for case in ("sent again", "late"):
        prm_clock = PrmClock(1_800_000_000.0)
        desk = Desk(prm_clock, tmp_path / case, admin=ADMIN)
        try:
            r = Rig()
            r.polls(2)
            r.backend.set_sent_hook(desk.review.note_sent)
            r.backend.set_read_back_hook(desk.review.note_read_back)
            r.lose = 1
            r.backend.send_text(ADMIN, notice)
            assert desk.review._last.wechat_at is None
            if case == "late":
                r.backend._confirm.clear()                     # (no SEND_CONFIRM at work: it only shows late)
                r.polls(int(SEND_CONFIRM_SEC) + 2)
                r.db.add(ADMIN, ME, notice)
            r.polls(int(SEND_CONFIRM_SEC) + 2)
            r.poll()
            assert r.typed == [(ADMIN, notice)] * (2 if case == "sent again" else 1)
            states.append(desk.review._last)
            shown = desk.review._last.wechat_at
            assert shown == r.db.at                              # (WeChat's time of the line that showed)
            assert desk.review._seen_after(desk.review._last, shown + 1)
            assert not desk.review._seen_after(desk.review._last, shown - 1)
        finally:
            desk.stop()
    assert states[0] == states[1]


# ── part C: anyone else's: told to the admin, never sent again ──────────────

class Sent:
    def __init__(self, ok=True):
        self.lines: list = []
        self.ok = ok

    def __call__(self, chat, text):
        self.lines.append((chat, text))
        return self.ok


def test_a_text_for_anyone_else_is_told_to_the_admin_by_the_chats_name():
    send = Sent()
    names = {CREATOR: "测试达人 13800001234", GROUP: "测试合作群"}
    teller = sc.UnshownTeller(ADMIN, send, name_of=names.get, clock=Clock(0.0))
    teller.tell(CREATOR, "测试的一句话", 1.0)
    teller.tell(GROUP, "测试的一句话", 1.0)
    teller.tell("wxid_nameless", "测试", 1.0)
    assert send.lines == [
        (ADMIN, "刚才发给 测试达人 138****1234 的一条消息可能没发出去：聊天里没看到这条消息，请在微信里看一眼，需要的话手动发"),
        (ADMIN, "刚才发到群「测试合作群」里的一条消息可能没发出去：聊天里没看到这条消息，请在微信里看一眼，需要的话手动发"),
        (ADMIN, "刚才发给 wxid_nam… 的一条消息可能没发出去：聊天里没看到这条消息，请在微信里看一眼，需要的话手动发")]


def test_nothing_is_told_for_the_admins_own_chat_nor_without_an_admins_chat():
    for admin, ok in ((ADMIN, True), ("", True), ("400000001@chatroom", True), (ADMIN, False)):
        send = Sent()
        teller = sc.UnshownTeller(admin, send, admin_ok=lambda: ok)
        teller.tell(ADMIN, "测试", 1.0)                                # (the backend sends those again itself)
        if admin != ADMIN or not ok:
            teller.tell(CREATOR, "测试", 1.0)
        assert send.lines == [], (admin, ok)


def test_at_most_a_few_lines_an_hour(caplog):
    clock, send = Clock(0.0), Sent()
    teller = sc.UnshownTeller(ADMIN, send, clock=clock)
    for n in range(sc.UNSHOWN_TELLS_PER_HOUR + 2):
        teller.tell(CREATOR, f"测试{n}", 1.0)
    assert len(send.lines) == sc.UNSHOWN_TELLS_PER_HOUR
    assert "in the last hour already" in caplog.text and "测试" not in caplog.text
    clock.now += 3600
    teller.tell(CREATOR, "测试", 1.0)
    assert len(send.lines) == sc.UNSHOWN_TELLS_PER_HOUR + 1


def test_a_drafts_line_names_its_number_and_a_broken_lookup_says_it_the_plain_way():
    send = Sent()
    teller = sc.UnshownTeller(ADMIN, send, draft_line=lambda chat, text, at: "#7（测试达人）" + sc.UNSHOWN_TAIL)
    teller.tell(CREATOR, "测试", 1.0)
    teller = sc.UnshownTeller(ADMIN, send, name_of=NAMES.get, draft_line=lambda chat, text, at: 1 / 0)
    teller.tell(CREATOR, "测试", 1.0)
    teller = sc.UnshownTeller(ADMIN, send, name_of=NAMES.get, draft_line=lambda chat, text, at: None)
    teller.tell(CREATOR, "测试", 1.0)
    plain = sc.UNSHOWN_PRIVATE.format(name="测试达人")
    assert [line for _, line in send.lines] == ["#7（测试达人）" + sc.UNSHOWN_TAIL, plain, plain]


def test_the_prm_finds_the_draft_a_message_that_did_not_show_was_part_of(tmp_path):
    """PrmService.unconfirmed_line: a message of a draft marked sent to that chat around its time (a reply in parts:
    any of its parts, its numbers put back), named by its number and her 称呼; a group's says the group; the packet
    stays sent, its outcome sent_unconfirmed.  A text that is no draft's, or one sent long before the draft: None."""
    from test_prm import CREATOR as HER, Clock as PrmClock
    from test_prm_wechat_review import Desk, group_packet, waiting

    clock = PrmClock(1_800_000_000.0)
    desk = Desk(clock, tmp_path, prm_reply_parts=2)
    try:
        desk.prm.register(HER, "小美", "测试达人")
        packet = waiting(desk, reply_draft="好的老师～\n\n样品今天寄出，到了跟我说")
        assert desk.prm.decide(packet["id"], "send")["ok"]
        desk.prm.send_approved()
        parts = desk.to(HER)
        assert parts == ["好的老师～", "样品今天寄出，到了跟我说"]
        line = desk.prm.unconfirmed_line(HER, parts[1], clock.now)
        assert line == f"#{packet['id']}（小美）{sc.UNSHOWN_TAIL}"
        assert desk.prm.unconfirmed_line(HER, " 好的老师～\n", clock.now - 3) == line   # (compared as the backend does)
        sent = desk.prm.store.packet(packet["id"])
        assert (sent["status"], sent["outcome"]) == ("sent", "sent_unconfirmed")
        assert desk.prm.unconfirmed_line(HER, "收到，我确认一下马上回您", clock.now) is None   # (a 「稍等」: no draft's)
        assert desk.prm.unconfirmed_line(HER, parts[1], clock.now - 700) is None        # (sent long before it)
        assert desk.prm.unconfirmed_line("wxid_someoneelse", parts[1], clock.now) is None
        number = group_packet(desk, "群里的测试回复")
        desk.prm.store.move(number, ("pending",), "sending")
        desk.prm.store.mark_sent(number, clock.now)
        assert desk.prm.unconfirmed_line("200000009@chatroom", "群里的测试回复", clock.now) == (
            f"#{number}（小美 · 群里「小美合作群」）{sc.UNSHOWN_TAIL}")
    finally:
        desk.stop()


def test_the_bot_wires_the_teller_only_with_the_switch_on_and_a_backend_that_reads_back():
    from src.bot import Bot

    heard = []
    backend = SimpleNamespace(send_text=lambda chat, text: True, chat_name=lambda chat: "",
                              set_unconfirmed_hook=lambda hook, admin_ok=None: heard.append((hook, admin_ok)))
    assert Bot._wire_send_confirm(BotConfig(admin_wxid=ADMIN), backend, None) is None and heard == []
    teller = Bot._wire_send_confirm(BotConfig(send_confirm="on", admin_wxid=ADMIN), backend, None)
    assert isinstance(teller, sc.UnshownTeller) and heard == [(teller.tell, None)]
    prm = SimpleNamespace(admin_chat_ok=lambda: True, unconfirmed_line=lambda chat, text, at: None)
    teller = Bot._wire_send_confirm(BotConfig(send_confirm="on", admin_wxid=ADMIN), backend, prm)
    assert heard[-1] == (teller.tell, prm.admin_chat_ok)            # (the backend asks PRM before it sends again)
    assert Bot._wire_send_confirm(BotConfig(send_confirm="on", admin_wxid=ADMIN),
                                  SimpleNamespace(send_text=lambda chat, text: True), None) is None


def test_end_to_end_a_lost_reply_to_a_creator_becomes_one_line_in_the_admins_chat(rig):
    from src.bot import Bot

    Bot._wire_send_confirm(BotConfig(send_confirm="on", admin_wxid=ADMIN), rig.backend, None)
    rig.lose = 1
    rig.backend.send_text(CREATOR, "测试的回复")
    rig.polls(int(SEND_CONFIRM_SEC) + 2)
    line = sc.UNSHOWN_PRIVATE.format(name=NAMES[CREATOR])
    assert rig.typed == [(CREATOR, "测试的回复"), (ADMIN, line)]          # (never sent to her again)
    assert rig.awaited(ADMIN) == 0                                       # (the line itself showed: confirmed)
    rig.polls(200)
    assert rig.typed == [(CREATOR, "测试的回复"), (ADMIN, line)]
