"""读聊天 (CLAUDE_RELAY_READ_CHATS, 2026-11-16): the Mac reads a chat of this WeChat account on request, read-only.

The boss forwards a 聊天记录 or pictures to the business account; a Claude Code session on the Mac reads them through the
relay (tools/claude_relay/peek.py): ``GET /relay/chats`` lists the chats (an opaque ``ref`` each, never a wxid),
``GET /relay/chat`` gives a chat's latest lines (who, when, what kind, the words; a forwarded 聊天记录 whole, entry by
entry, a record inside it too), ``GET /relay/chat/image`` a picture's bytes.  The WCDB backend reads them beside the
poll loop (``recent_chats`` / ``chat_lines`` / ``chat_image``) and marks nothing seen: the poller still hands the same
messages on afterwards, PRM sees nothing of a peek.  The switch is off by default (the paths answer as unknown ones and
``/relay/health`` announces nothing); ``*`` = every chat, a list of names = only those.  At most 60 reads a minute.

The real WcdbBackend over the fake WeChat 4 database of tests/test_boss_groups_backend.py, the real relay HTTP server
on 127.0.0.1.  Every name, id and number here is made up.
"""

import hashlib
import json
import logging
import os
import time
import urllib.error
import urllib.request
from pathlib import Path
from types import SimpleNamespace
from xml.sax.saxutils import escape

import pytest

from router_support import ADMIN, BOT
from test_boss_groups_backend import (BOSS, BOSS_NAME, GROUP, GROUP_NAME, HER, HER_NAME, NOTICE_GROUP, NOTICE_NAME,
                                      GroupDb, Run)
from test_new_friends import ME, ME_SENDER, Clock
from test_prm import CREATOR
from test_prm_catchup import World

from src.config import BotConfig
from src.edge import text as T
from src.relay import peek as P
from src.relay.service import ClaudeRelay
from src.relay.store import RelayStore
from src.wechat import chat_record, wcdb_backend
from src.wechat.wcdb_backend import PEEK_PAGE, PEEK_SCAN_MAX, WcdbBackend

TOKEN = "t" * 32
OWN_NAME = "商务号测试"
STRANGER = "wxid_stranger0000abcd"          # a member the database has no name for
TWIN = "1000000009@chatroom"                # a second group of the same name
RECORD_TITLE = "小美和老板测试的聊天记录"
PIC_MD5 = "0123456789abcdef0123456789abcdef"
JPEG = b"\xff\xd8\xff\xe0" + b"\x00" * 400


@pytest.fixture
def clock():
    return Clock()


@pytest.fixture
def db(clock):
    d = GroupDb(clock)
    d.names.update({BOSS: BOSS_NAME, HER: HER_NAME, ME_SENDER: OWN_NAME})
    return d


@pytest.fixture(autouse=True)
def _in_tmp(tmp_path, monkeypatch):
    monkeypatch.chdir(tmp_path)                 # data/private_chat_names.json, data/media_cache …


def backend_of(db, tmp_path):
    """The WCDB backend as Bot.run makes it, over the fake database (its pictures under ``tmp_path/wechat``)."""
    config = BotConfig(private_chat_enabled=True, private_chats=ADMIN, admin_wxid=ADMIN, bot_display_name=BOT,
                       wechat_data_dir=str(tmp_path / "wechat"))
    backend = WcdbBackend(bot_display_name=BOT, groups=["*"], poll_sec=0, config=config)
    backend._client = db
    return backend


class PagingDb(GroupDb):
    """A database whose reads page (``offset``), as wcdb_get_messages' signature says; GroupDb's ignores it."""

    def __init__(self, clock):
        super().__init__(clock)
        self.calls = []

    def get_messages(self, talker, limit=200, offset=0):
        self.calls.append((limit, offset))
        if self.fail:
            raise RuntimeError("the database went away")
        return [dict(m) for m in self.chats.get(talker, [])[offset:offset + limit]]


# ── what WeChat writes ───────────────────────────────────────────────────────

def file_xml(name):
    return (f"<msg><appmsg><title>{escape(name)}</title><type>6</type><appattach><totallen>2048</totallen>"
            f"</appattach></appmsg></msg>")


def link_xml(title, url):
    return f"<msg><appmsg><title>{escape(title)}</title><type>5</type><url>{escape(url)}</url></appmsg></msg>"


def reply_xml(words, quoted):
    return (f"<msg><appmsg><title>{escape(words)}</title><type>57</type><refermsg><chatusr>{ME_SENDER}</chatusr>"
            f"<displayname>{OWN_NAME}</displayname><content>{escape(quoted)}</content><svrid>77</svrid></refermsg>"
            f"</appmsg></msg>")


def picture_xml():
    return f'<msg><img md5="{PIC_MD5}" length="404" /></msg>'


def entry(kind, name, said="", at="2026-11-16 10:20", inside=""):
    """One ``<dataitem>`` of a 聊天记录: a text's words in ``<datadesc>``, another kind's title in ``<datatitle>``;
    ``inside``: a nested record's ``<recordxml>``."""
    body = (f"<datadesc>{escape(said)}</datadesc>" if kind == "1" else
            f"<datatitle>{escape(said)}</datatitle>" if said else "")
    return (f'<dataitem datatype="{kind}" dataid="d{abs(hash((kind, name, said))) % 10000}">{body}'
            f"<sourcename>{escape(name)}</sourcename><sourcetime>{at}</sourcetime>{inside}</dataitem>")


def recordinfo(title, items, count=None):
    counted = f' count="{count}"' if count is not None else ""
    return f"<recordinfo><title>{escape(title)}</title><datalist{counted}>{''.join(items)}</datalist></recordinfo>"


def record_msg(info, title=RECORD_TITLE, des=""):
    """A forwarded 聊天记录 (appmsg type 19) as WeChat 4 writes it: its <recordinfo> as CDATA text."""
    return (f'<?xml version="1.0"?><msg><appmsg appid="" sdkver="0"><title>{escape(title)}</title>'
            f"<des>{escape(des)}</des><type>19</type><recorditem><![CDATA[{info}]]></recorditem></appmsg></msg>")


LONG = "想要白色那顶帽子，" * 150                    # 1350 characters: more than the one line's 1000


def the_record():
    """The boss's forward: her long ask, a picture, his answer, and a 聊天记录 inside it (her chat with her 商务)."""
    nested = recordinfo("小美和商务的聊天记录", [entry("1", HER_NAME, "要两顶", "2026-11-15 09:00"),
                                                entry("2", "测试商务", "", "2026-11-15 09:01")])
    return recordinfo(RECORD_TITLE, [
        entry("1", HER_NAME, LONG + "\n电话 13800000000", "2026-11-16 10:20"),
        entry("2", HER_NAME, "", "2026-11-16 10:21"),
        entry("1", BOSS_NAME, "好的，发七退四", "2026-11-16 10:22"),
        entry("17", HER_NAME, "小美和商务的聊天记录", "2026-11-16 10:23", f"<recordxml>{nested}</recordxml>")],
        count=4)


# ── recent_chats ─────────────────────────────────────────────────────────────

def test_recent_chats_are_the_groups_and_peoples_chats_the_one_active_last_first(tmp_path, db, clock):
    t = clock.now
    db.group(GROUP, GROUP_NAME, [BOSS, HER, ME_SENDER], t - 3600)
    db.line(GROUP, HER, "这款还有吗", t - 60)
    db.say(BOSS, BOSS, "看看这个", t - 30)
    db.say(HER, HER, "你好", t - 600)
    db.say(STRANGER, STRANGER, "在吗", t - 900)                          # nobody knows her name
    for special in ("filehelper", "gh_testaccount01", "wxid_wecom01@openim", "16888500000005059@openim", ME, ME_SENDER,
                    "weixin"):
        db.say(special, special, "不是一个人的聊天", t - 10)               # never listed
    backend = backend_of(db, tmp_path)
    assert backend.recent_chats() == [
        {"chat": BOSS, "name": BOSS_NAME, "kind": "private", "last_at": float(int(t - 30))},
        {"chat": GROUP, "name": GROUP_NAME, "kind": "group", "last_at": float(int(t - 60))},
        {"chat": HER, "name": HER_NAME, "kind": "private", "last_at": float(int(t - 600))},
        {"chat": STRANGER, "name": "", "kind": "private", "last_at": float(int(t - 900))}]
    assert [c["chat"] for c in backend.recent_chats(2)] == [BOSS, GROUP]
    assert [c["chat"] for c in backend.recent_chats(0, query=" 小美 ")] == [GROUP, HER]     # no spaces, no case
    db.names[BOSS] = "Lao Ban 测试"
    assert [c["chat"] for c in backend.recent_chats(query="laoban")] == [BOSS]
    # a name the database does not give, the console's list of private chats does
    (tmp_path / "data").mkdir(exist_ok=True)
    (tmp_path / "data" / "private_chat_names.json").write_text(json.dumps({STRANGER: "路人测试"}), encoding="utf-8")
    assert backend.recent_chats()[-1]["name"] == "路人测试"


def test_recent_chats_is_none_while_the_database_cannot_be_read(tmp_path, db, clock):
    db.say(BOSS, BOSS, "你好", clock.now)
    backend = backend_of(db, tmp_path)
    db.fail = True
    assert backend.recent_chats() is None
    db.fail = False
    backend._client = None
    assert backend.recent_chats() is None


# ── chat_lines ───────────────────────────────────────────────────────────────

def test_a_private_chat_reads_oldest_first_with_who_kind_and_the_words_whole(tmp_path, db, clock):
    t = clock.now
    db.say(BOSS, BOSS, "老师在吗\n   第二行  有空格\n\n", t - 300)
    db.say(BOSS, ME_SENDER, "在的", t - 290)
    db.say(BOSS, BOSS, picture_xml(), t - 280, local_type=3)
    db.say(BOSS, BOSS, "", t - 270, local_type=34)
    db.say(BOSS, BOSS, file_xml("报价单.xlsx"), t - 260, local_type=49)
    db.say(BOSS, BOSS, link_xml("新品测评", "https://example.com/a"), t - 250, local_type=49)
    db.say(BOSS, BOSS, "", t - 240, local_type=43)
    db.say(BOSS, BOSS, '<msg><emoji md5="aa00" /></msg>', t - 230, local_type=47)
    db.say(BOSS, BOSS, reply_xml("就这个", "白色的还有吗"), t - 220, local_type=(57 << 32) | 49)
    db.system(BOSS, "对方撤回了一条消息", t - 210)
    read = backend_of(db, tmp_path).chat_lines(BOSS)
    assert read["more"] is False
    lines = read["lines"]
    assert [(ln["who"], ln["kind"], ln["text"], ln["has_image"]) for ln in lines] == [
        (BOSS_NAME, "text", "老师在吗\n   第二行  有空格", False),   # (as written)
        ("me", "text", "在的", False),
        (BOSS_NAME, "image", "[图片]", True),
        (BOSS_NAME, "voice", "[语音]", False),
        (BOSS_NAME, "file", "[文件] 报价单.xlsx", False),
        (BOSS_NAME, "link", "[链接] 新品测评 https://example.com/a", False),
        (BOSS_NAME, "video", "[视频]", False),
        (BOSS_NAME, "other", "[表情]", False),
        (BOSS_NAME, "text", "就这个", False),
        ("", "system", "对方撤回了一条消息", False)]
    assert [ln["at"] for ln in lines] == [int(t - s) for s in range(300, 200, -10)]
    assert lines[8]["quote"] == "白色的还有吗" and lines[8]["quoted_server_id"] == "77"
    assert lines[1]["server_id"] == "svr2"
    assert set(lines[0]) == {"id", "at", "who", "kind", "text", "has_image"}       # (no chat id in a line)
    assert all(len(ln["id"]) == 32 for ln in lines) and len({ln["id"] for ln in lines}) == len(lines)


def test_private_sheet_picture_reference_round_trip(tmp_path, db, clock):
    from src.agent import picks
    state = {"pending_picks": [{"id": "abcd12345678", "sheet": "sheet.jpg"}]}
    msg = {"text": "对图单 #abcd12345678 · 回「对图单 #abcd 全对」", "files": ["sheet.jpg"]}
    assert picks.delivered(state, msg, "owner", clock.now)
    db.say(BOSS, ME_SENDER, msg["text"], clock.now)
    db.say(BOSS, ME_SENDER, picture_xml(), clock.now, local_type=3)
    db.chats[BOSS][0]["server_id"] = "77"
    db.say(BOSS, BOSS, reply_xml("全对", picture_xml()), clock.now + 1, local_type=(57 << 32) | 49)
    lines = backend_of(db, tmp_path).chat_lines(BOSS)["lines"]
    assert lines[-1]["quote"] == "[消息]" and "server_id" not in lines[-1]
    picks.bind_receipts(state, "owner", lines)
    entry, = picks.referenced(state["pending_picks"], "owner", lines[-1]["quoted_server_id"])
    assert entry["receipt"]["text_id"] == "svr1" and entry["receipt"]["image_id"] == "77"
    assert entry["receipt"]["image_at"] == entry["receipt"]["text_at"] == int(clock.now)


def test_a_reply_quoting_a_picture_says_so_not_its_xml(tmp_path, db, clock):
    db.group(GROUP, GROUP_NAME, [BOSS, HER, ME_SENDER], clock.now - 3600)
    db.say(GROUP, HER, f"{HER}:\n" + reply_xml("这顶", f"{BOSS}:\n{picture_xml()}"), clock.now,
           local_type=(57 << 32) | 49)
    db.say(GROUP, BOSS, f"{BOSS}:\n" + reply_xml("可以", f"{HER}:\n这顶"), clock.now + 1, local_type=(57 << 32) | 49)
    lines = backend_of(db, tmp_path).chat_lines(GROUP)["lines"][-2:]
    assert all("quoted_server_id" not in ln for ln in lines)
    assert [(ln["who"], ln["text"], ln["quote"]) for ln in lines] == [(HER_NAME, "这顶", "[消息]"),
                                                                       (BOSS_NAME, "可以", "这顶")]


def test_a_group_reads_its_members_by_name_ours_as_me_and_every_line(tmp_path, db, clock):
    t = clock.now
    wecom = "16888500000005059@openim"                                  # (a 企业微信 member nobody named)
    db.group(GROUP, GROUP_NAME, [BOSS, HER, STRANGER, wecom, ME_SENDER], t - 3600)
    db.line(GROUP, BOSS, "介绍一下，这是小美", t - 300)
    db.line(GROUP, HER, "谢谢老板邀请", t - 290)                          # (a watched group's words, never filtered)
    db.line(GROUP, ME_SENDER, "您好老师", t - 280)
    db.line(GROUP, STRANGER, "我是她的商务", t - 270)
    db.line(GROUP, wecom, "我是机构的助理", t - 260)
    lines = backend_of(db, tmp_path).chat_lines(GROUP)["lines"]
    assert [(ln["who"], ln["kind"], ln["text"]) for ln in lines] == [
        ("", "system", f'"{BOSS_NAME}"邀请你加入了群聊'),
        (BOSS_NAME, "text", "介绍一下，这是小美"),
        (HER_NAME, "text", "谢谢老板邀请"),
        ("me", "text", "您好老师"),
        ("（没有名字）…abcd", "text", "我是她的商务"),                    # (never the wxid itself)
        ("（没有名字）…5059", "text", "我是机构的助理")]                   # (a 企业微信 id's digits, never whole)
    assert STRANGER not in json.dumps(lines, ensure_ascii=False)
    assert "16888500000005059" not in json.dumps(lines, ensure_ascii=False)


def test_a_profile_link_read_for_prm_says_its_profile_and_a_short_one_only_by_a_key(tmp_path, db, clock):
    """PRM_ACCOUNT_FIND (2026-12-04): with ``senders`` a creator's profile link has its ``profile`` (platform, title, the
    小红书 user id; a short link by a key of this process only, its address in memory); without ``senders`` (读聊天 for the
    Mac) a line is as before.  Any other link has none."""
    from src.edge import profile_links

    user = "65b1c2d3e4f5061728394a5b"
    db.group(GROUP, GROUP_NAME, [BOSS, HER, ME_SENDER], clock.now - 3600)
    db.say(GROUP, BOSS, f"{BOSS}:\n" + link_xml("@mumu.qq的个人主页",
                                                f"https://www.xiaohongshu.com/user/profile/{user}?xhsshare=x"),
           clock.now - 30, local_type=49)
    db.say(GROUP, BOSS, f"{BOSS}:\n" + link_xml("@mumu.qq的个人主页", "http://xhslink.com/m/Short77"), clock.now - 20,
           local_type=49)
    db.say(GROUP, BOSS, f"{BOSS}:\n" + link_xml("新品测评", "https://example.com/a"), clock.now - 10, local_type=49)
    backend = backend_of(db, tmp_path)
    full, short, other = backend.chat_lines(GROUP, senders=True)["lines"][-3:]
    assert full["profile"] == {"platform": "xhs", "title": "@mumu.qq的个人主页", "short": False, "id": user}
    assert short["profile"]["short"] is True and "id" not in short["profile"]
    assert profile_links.short_url(short["profile"]["ref"]) == "http://xhslink.com/m/Short77"
    assert "xhslink" not in json.dumps(short, ensure_ascii=False) and "profile" not in other
    assert full["text"] == "[链接：小红书主页「@mumu.qq的个人主页」]" and full["kind"] == "link"
    plain = backend.chat_lines(GROUP)["lines"][-3:]
    assert all("profile" not in line for line in plain)
    assert [line["text"] for line in plain] == [full["text"], short["text"], other["text"]]


def test_last_before_and_more(tmp_path, db, clock):
    t = clock.now
    for n in range(5):
        db.say(BOSS, BOSS, f"第{n + 1}句", t - 100 + n * 10)
    backend = backend_of(db, tmp_path)
    words = lambda read: [ln["text"] for ln in read["lines"]]                       # noqa: E731
    assert (words(backend.chat_lines(BOSS, last=2)), backend.chat_lines(BOSS, last=2)["more"]) == (
        ["第4句", "第5句"], True)
    assert (words(backend.chat_lines(BOSS, last=5)), backend.chat_lines(BOSS, last=5)["more"]) == (
        ["第1句", "第2句", "第3句", "第4句", "第5句"], False)
    fourth = int(t - 100 + 30)
    read = backend.chat_lines(BOSS, last=2, before=fourth)                           # written before the 4th
    assert (words(read), read["more"]) == (["第2句", "第3句"], True)
    read = backend.chat_lines(BOSS, last=2, before=int(t - 100 + 10))
    assert (words(read), read["more"]) == (["第1句"], False)
    assert backend.chat_lines(BOSS, last=0)["lines"][0]["text"] == "第5句"            # (at least one)
    assert len(backend.chat_lines(BOSS, last=10_000)["lines"]) == 5                   # (at most PEEK_LAST_MAX)


def test_a_long_chat_is_read_page_by_page_and_a_dll_that_does_not_page_in_one_read(tmp_path, clock, caplog):
    t = clock.now
    paging = PagingDb(clock)
    for n in range(450):
        paging.say(BOSS, BOSS, f"第{n + 1}句", t - 10_000 + n)
    read = backend_of(paging, tmp_path).chat_lines(BOSS, last=3, before=int(t - 10_000 + 10))
    assert ([ln["text"] for ln in read["lines"]], read["more"]) == (["第8句", "第9句", "第10句"], True)
    assert paging.calls == [(PEEK_PAGE, 0), (PEEK_PAGE, PEEK_PAGE), (PEEK_PAGE, 2 * PEEK_PAGE)]
    # GroupDb gives the newest rows whatever the offset: the second page is all rows seen already
    flat = GroupDb(clock)
    for n in range(450):
        flat.say(BOSS, BOSS, f"第{n + 1}句", t - 10_000 + n)
    backend = backend_of(flat, tmp_path)
    with caplog.at_level(logging.INFO, logger="src.wechat.wcdb_backend"):
        read = backend.chat_lines(BOSS, last=3, before=int(t - 10_000 + 10))
        assert [ln["text"] for ln in backend.chat_lines(BOSS, last=2, before=int(t - 10_000 + 2))["lines"]] == [
            "第1句", "第2句"]
    assert ([ln["text"] for ln in read["lines"]], read["more"]) == (["第8句", "第9句", "第10句"], True)
    said = [r.getMessage() for r in caplog.records if "offset not honoured" in r.getMessage()]
    assert len(said) == 1 and backend._peek_paging is False


def test_lines_further_back_than_the_scan_are_not_found_and_more_says_so(tmp_path, clock):
    t = clock.now
    paging = PagingDb(clock)
    for n in range(PEEK_SCAN_MAX + 50):
        paging.say(BOSS, BOSS, f"第{n + 1}句", t - 100_000 + n)
    read = backend_of(paging, tmp_path).chat_lines(BOSS, last=5, before=int(t - 100_000 + 3))
    assert read == {"lines": [], "more": True}
    assert sum(limit for limit, _ in paging.calls) == PEEK_SCAN_MAX


def test_chat_lines_is_none_when_it_cannot_be_read(tmp_path, db, clock):
    db.say(BOSS, BOSS, "你好", clock.now)
    backend = backend_of(db, tmp_path)
    for chat in ("filehelper", "gh_testaccount01", ME, "", "wxid_wecom01@openim", "16888500000005059@openim"):
        assert backend.chat_lines(chat) is None
    db.fail = True
    assert backend.chat_lines(BOSS) is None
    db.fail = False
    db._config = {}                                                      # this account's wxid not known yet
    assert backend.chat_lines(BOSS) is None


# ── a forwarded 聊天记录 comes out whole ───────────────────────────────────────

def test_a_forwarded_record_comes_out_whole_with_a_record_inside_it(tmp_path, db, clock):
    t = clock.now
    db.group(GROUP, GROUP_NAME, [BOSS, HER, ME_SENDER], t - 3600)
    db.say(GROUP, BOSS, f"{BOSS}:\n{record_msg(the_record())}", t - 60, local_type=49)
    db.say(BOSS, BOSS, record_msg(the_record()), t - 30, local_type=49)
    backend = backend_of(db, tmp_path)
    for chat in (GROUP, BOSS):
        [line] = [ln for ln in backend.chat_lines(chat)["lines"] if ln["kind"] == "record"]
        assert (line["who"], line["text"]) == (BOSS_NAME, f"[聊天记录：{RECORD_TITLE}]")
        record = line["record"]
        assert (record["title"], record["count"], record["partial"]) == (RECORD_TITLE, 4, False)
        first, picture, answer, inside = record["entries"]
        assert first == {"who": HER_NAME, "at": "2026-11-16 10:20", "kind": "text",
                         "text": LONG.rstrip() + "\n电话 13800000000"}
        assert len(first["text"]) > 1000
        # (a picture's place in the record, ``pic``: the Mac asks for its file by it)
        assert picture == {"who": HER_NAME, "at": "2026-11-16 10:21", "kind": "image", "text": "[图片]", "pic": "2"}
        assert answer["text"] == "好的，发七退四"
        assert (inside["kind"], inside["text"]) == ("record", "[聊天记录] 小美和商务的聊天记录")
        assert inside["record"] == {"title": "小美和商务的聊天记录", "count": 2, "partial": False, "entries": [
            {"who": HER_NAME, "at": "2026-11-15 09:00", "kind": "text", "text": "要两顶"},
            {"who": "测试商务", "at": "2026-11-15 09:01", "kind": "image", "text": "[图片]", "pic": "4.2"}]}
    # the one line for drafts and the edge is what it was (record_line: at most 1000 characters)
    special = wcdb_backend._special_info(record_msg(the_record()), 49)
    line = T.record_line(special["record"])
    assert line.startswith(f"[聊天记录：{RECORD_TITLE}] ") and len(line) <= T.RECORD_CHARS


def test_whole_reads_a_record_inside_as_text_its_preview_and_stops_deep_down():
    import xml.etree.ElementTree as ET

    def appmsg(info, des=""):
        return ET.fromstring(record_msg(info, des=des)).find("appmsg")

    # a nested record whose <recordxml> is escaped text; one with only its <datadesc> preview
    escaped = escape(recordinfo("里面的", [entry("1", "甲", "一句")]))
    preview_only = entry("17", "乙", "", inside="").replace(
        "<sourcename>", "<datatitle>只有预览的</datatitle><datadesc>甲: 你好\n乙：在的</datadesc><sourcename>", 1)
    got = chat_record.whole(appmsg(recordinfo("外面的", [entry("17", "甲", "里面的", inside=f"<recordxml>{escaped}"
                                                                                     f"</recordxml>"),
                                                     preview_only])))
    assert got["entries"][0]["record"]["entries"] == [{"who": "甲", "at": "2026-11-16 10:20", "kind": "text",
                                                       "text": "一句"}]
    assert got["entries"][1]["record"] == {"title": "只有预览的", "count": 2, "partial": True, "entries": [
        {"who": "甲", "at": "", "kind": "text", "text": "你好"}, {"who": "乙", "at": "", "kind": "text", "text": "在的"}]}
    # deeper than WHOLE_DEPTH: the innermost one is its title only
    info = recordinfo("第4层", [entry("1", "甲", "最里面")])
    for level in (3, 2, 1):
        info = recordinfo(f"第{level}层", [entry("17", "甲", f"第{level + 1}层", inside=f"<recordxml>{info}</recordxml>")])
    got = chat_record.whole(appmsg(info))
    third = got["entries"][0]["record"]["entries"][0]["record"]["entries"][0]
    assert third["text"] == "[聊天记录] 第4层" and "record" not in third
    # no readable <recordinfo>: the <des> preview, marked partial; another appmsg: None
    broken = record_msg("<recordinfo><datalist>", des="小美: 想要白色\n老板测试：好的")
    got = chat_record.whole(ET.fromstring(broken).find("appmsg"))
    assert (got["partial"], [e["text"] for e in got["entries"]]) == (True, ["想要白色", "好的"])
    assert chat_record.whole(ET.fromstring(link_xml("新品", "https://example.com")).find("appmsg")) is None
    assert chat_record.whole(None) is None


# ── chat_image ───────────────────────────────────────────────────────────────

def put_picture(tmp_path, chat, at, data=JPEG, name="b2c3d4e5f6.jpg"):
    """A picture file where WeChat 4 keeps the chat's pictures (msg/attach/<md5 of the chat>/<YYYY-MM>/Img), written
    at the message's time."""
    folder = (tmp_path / "wechat" / "msg" / "attach" / hashlib.md5(chat.encode()).hexdigest()
              / time.strftime("%Y-%m", time.localtime(at)) / "Img")
    folder.mkdir(parents=True, exist_ok=True)
    path = folder / name
    path.write_bytes(data)
    os.utime(path, (at, at))
    return path


def test_a_picture_message_gives_its_file_and_anything_else_none(tmp_path, db, clock):
    t = clock.now
    db.say(BOSS, BOSS, picture_xml(), t - 100, local_type=3)
    db.say(BOSS, BOSS, "这是文字", t - 90)
    path = put_picture(tmp_path, BOSS, t - 100)
    backend = backend_of(db, tmp_path)
    picture, words = backend.chat_lines(BOSS)["lines"]
    assert Path(backend.chat_image(BOSS, picture["id"])) == path
    assert backend.chat_image(BOSS, words["id"]) is None                    # (no picture message)
    assert backend.chat_image(BOSS, "f" * 32) is None                       # (no such message)
    assert backend.chat_image(HER, picture["id"]) is None                   # (another chat's)
    path.unlink()
    assert backend.chat_image(BOSS, picture["id"]) is None                  # (not on this PC)


SENT = (0, 0, 1, 1, 2, 3)                   # 2026-11-24: six pictures, the seconds they were sent in


def packed(name):
    """A picture message's ``packed_info_data`` as WeChat 4 writes it ({1: 106, 2: 14, 3: {4: the name of the picture's
    files}}), in hex as WCDB hands a blob over."""
    return (b"\x08\x6a\x10\x0e\x1a\x22\x22\x20" + name.encode()).hex()


def a_burst(tmp_path, db, clock, named):
    """Six pictures one chat got within a second or two, their files written a little later in the order they came.
    The files' names (made up, as WeChat's look), oldest message first; ``named``: each message carries its own."""
    t = clock.now - 300
    names = [hashlib.md5(b"burst %d" % i).hexdigest() for i in range(6)]
    for i, name in enumerate(names):
        db.say(BOSS, BOSS, picture_xml(), t + SENT[i], local_type=3)
        if named:
            max(db.chats[BOSS], key=lambda m: m["local_id"])["packed_info_data"] = packed(name)
        put_picture(tmp_path, BOSS, t + 2 + 0.4 * i, data=JPEG + bytes([i]) * 8, name=f"{name}.jpg")
    return names


def test_pictures_sent_in_the_same_second_each_give_the_file_their_message_names(tmp_path, db, clock):
    """2026-11-24, the production PC: five of six pictures someone sent at once came out as the same file: a picture
    was matched to its file by time (the md5 in the XML names no file on WeChat 4.1)."""
    names = a_burst(tmp_path, db, clock, named=True)
    backend = backend_of(db, tmp_path)
    lines = backend.chat_lines(BOSS)["lines"]
    assert [line["kind"] for line in lines] == ["image"] * 6
    for i in (4, 0, 5, 2, 1, 3, 0):                                          # in any order, and asked again
        assert Path(backend.chat_image(BOSS, lines[i]["id"])).stem == names[i], i
    picture = backend._peek_message(BOSS, lines[2]["id"])[0]
    assert picture["media_names"] == [names[2]] and picture["media_hint"] == names[2]
    Path(backend.chat_image(BOSS, lines[1]["id"])).unlink()                  # (not on this PC any more)
    assert backend.chat_image(BOSS, lines[1]["id"]) is None                  # never a neighbour's picture


def test_without_a_name_in_the_message_pictures_of_one_second_are_handed_out_in_the_order_they_came(tmp_path, db, clock):
    names = a_burst(tmp_path, db, clock, named=False)
    backend = backend_of(db, tmp_path)
    lines = backend.chat_lines(BOSS)["lines"]
    assert [Path(backend.chat_image(BOSS, line["id"])).stem for line in lines] == names
    assert [Path(backend.chat_image(BOSS, line["id"])).stem for line in reversed(lines)] == names[::-1]
    picture = backend._peek_message(BOSS, lines[2]["id"])[0]
    assert "media_names" not in picture and picture["media_hint"] == PIC_MD5  # (as before)


def test_only_a_picture_message_takes_a_file_name_from_the_packed_column(tmp_path, db, clock, caplog, monkeypatch):
    name = hashlib.md5(b"one").hexdigest()
    backend = backend_of(db, tmp_path)
    row = {"sender_username": BOSS, "local_type": 3, "create_time": int(clock.now), "local_id": 1, "server_id": "svr1",
           "message_content": picture_xml(), "packed_info_data": packed(name)}
    monkeypatch.setattr(wcdb_backend, "_PICTURE_FIELD_LOGS", [0])
    with caplog.at_level(logging.INFO):
        picture = backend._standardize(dict(row), BOSS_NAME, BOSS, resolve_voice=False, is_group=False)
        bare = backend._standardize({**row, "packed_info_data": ""}, BOSS_NAME, BOSS, resolve_voice=False, is_group=False)
        none = backend._standardize({k: v for k, v in row.items() if k != "packed_info_data"}, BOSS_NAME, BOSS,
                                    resolve_voice=False, is_group=False)
    assert picture["media_names"] == [name] and picture["media_hint"] == name and picture["media_kind"] == "image"
    assert "media_names" not in bare and bare["media_hint"] == PIC_MD5
    assert "media_names" not in none and none["media_hint"] == PIC_MD5
    said = [r.getMessage() for r in caplog.records if r.getMessage().startswith("Picture message: fields")]
    assert len(said) == 3 and "the name of its file found in packed_info_data" in said[0]
    assert "NOT found in packed_info_data (empty;" in said[1] and "NOT found in packed_info_data (no such column;" in said[2]
    assert name not in caplog.text and PIC_MD5 not in caplog.text            # (names of fields, never a value)
    sticker = backend._standardize({**row, "local_type": 47, "message_content": f'<msg><emoji md5="{PIC_MD5}" /></msg>'},
                                   BOSS_NAME, BOSS, resolve_voice=False, is_group=False)
    words = backend._standardize({**row, "local_type": 1, "message_content": "你好"}, BOSS_NAME, BOSS,
                                 resolve_voice=False, is_group=False)
    assert "media_names" not in sticker and sticker["media_hint"] == PIC_MD5 and sticker["media_kind"] == "emoji"
    assert "media_names" not in words and words["media_hint"] == "svr1"


# ── a peek changes nothing ───────────────────────────────────────────────────

def test_a_peek_marks_nothing_seen_the_poller_hands_the_same_messages_on_afterwards(tmp_path, db, clock):
    t = clock.now
    db.names[ADMIN] = "管理员测试"
    db.say(ADMIN, ADMIN, "以前的话", t - 3600)
    db.group(NOTICE_GROUP, NOTICE_NAME, [BOSS, ME_SENDER], t - 86400)
    run = Run(tmp_path, db).start()                                      # (primed: what was there is history)
    db.say(ADMIN, ADMIN, "新的一句", t)
    db.line(NOTICE_GROUP, BOSS, "群里新的一句", t)
    known = {chat: set(seen._data) for chat, seen in run.backend._known.items()}
    states = [dict(run.backend._recallable), dict(run.backend._catchup), dict(run.backend._read_marks),
              dict(run.backend._handed), dict(run.backend._watched)]
    peeked = [ln["id"] for chat in (ADMIN, NOTICE_GROUP) for ln in run.backend.chat_lines(chat)["lines"]]
    assert peeked
    assert {chat: set(seen._data) for chat, seen in run.backend._known.items()} == known
    assert peeked[-1] not in run.backend._known[NOTICE_GROUP] and len(known[ADMIN]) == 1
    assert [dict(run.backend._recallable), dict(run.backend._catchup), dict(run.backend._read_marks),
            dict(run.backend._handed), dict(run.backend._watched)] == states
    assert run.routed == [] and run.stored(ADMIN) == 0 and run.stored(NOTICE_GROUP) == 0
    run.poll()
    assert ("wxid_admin", "新的一句") in [(m["sender_id"], m["content"]) for m in run.routed]
    assert run.lines(NOTICE_GROUP) == [(BOSS, "群里新的一句")]


@pytest.fixture
def world(tmp_path, monkeypatch):
    monkeypatch.chdir(tmp_path)
    w = World(tmp_path)
    yield w
    w.stop()


def test_a_peek_over_http_leaves_prm_alone_and_her_message_is_drafted_afterwards(world):
    """The real backend, router, relay and PRM, wired as Bot.run wires them (tests/test_prm_catchup.py): the Mac reads
    a registered creator's chat before the poller came to her new message; no job, no event, nothing stored; the next
    poll drafts it as ever."""
    world.register()
    run = world.run(claude_relay_read_chats="*")
    assert run.relay.set_chat_reader(run.backend)
    run.relay.start()
    host, port = run.relay.address
    world.wechat.say(CREATOR, CREATOR, "老师想要白色那顶", world.clock.now)
    events = list(world.prm_store.events(1, limit=200))
    status, body = get(f"http://{host}:{port}", "/relay/chat?name=" + quote("小美"))
    assert status == 200 and [ln["text"] for ln in body["lines"]][-1] == "老师想要白色那顶"
    assert world.jobs() == [] and world.stored(CREATOR) == 0
    assert list(world.prm_store.events(1, limit=200)) == events
    run.poll()
    [job] = world.jobs()
    assert "老师想要白色那顶" in job["text"] and world.stored(CREATOR) == 1


# ── the relay's three paths ──────────────────────────────────────────────────

def quote(text):
    from urllib.parse import quote as q
    return q(text)


def get(url, path, token=TOKEN, raw=False):
    """``(status, JSON body)`` of a GET (``raw``: the bytes and the headers)."""
    req = urllib.request.Request(url + path)
    if token:
        req.add_header("Authorization", f"Bearer {token}")
    opener = urllib.request.build_opener(urllib.request.ProxyHandler({}))
    try:
        with opener.open(req, timeout=10) as resp:
            data = resp.read()
            if raw:
                return resp.status, data, dict(resp.headers)
            return resp.status, json.loads(data) if data else None
    except urllib.error.HTTPError as e:
        data = e.read()
        return (e.code, data, dict(e.headers)) if raw else (e.code, json.loads(data or b"null"))


def relay_config(read_chats="*", **more):
    values = dict(claude_relay="on", claude_relay_token=TOKEN, claude_relay_host="127.0.0.1", claude_relay_port=0,
                  claude_relay_prefix="cc", claude_relay_wxids=[], claude_relay_db=":memory:",
                  claude_relay_max_chars=1500, admin_wxid=ADMIN, claude_relay_read_chats=read_chats)
    values.update(more)
    return SimpleNamespace(**values)


class Bot:
    """The relay's HTTP server on 127.0.0.1, the real backend over the fake database its chat reader."""

    def __init__(self, db, tmp_path, read_chats="*", reader=None):
        self.backend = backend_of(db, tmp_path)
        self.relay = ClaudeRelay(relay_config(read_chats), store=RelayStore(":memory:"), send=lambda c, t: True)
        self.attached = self.relay.set_chat_reader(self.backend if reader is None else reader)
        self.relay.start()
        host, port = self.relay.address
        self.url = f"http://{host}:{port}"

    def get(self, path, **kw):
        return get(self.url, path, **kw)

    def ref(self, chat):
        return P.chat_ref(TOKEN, chat)


@pytest.fixture
def chats(db, clock):
    """Her private chat, the boss's, a group of hers and a second group of the same name."""
    t = clock.now
    db.say(HER, HER, "你好", t - 600)
    db.say(BOSS, BOSS, "看看这个", t - 30)
    db.say(BOSS, BOSS, picture_xml(), t - 20, local_type=3)
    db.group(GROUP, GROUP_NAME, [BOSS, HER, ME_SENDER], t - 3600)
    db.line(GROUP, HER, "这款还有吗", t - 60)
    db.group(TWIN, GROUP_NAME, [BOSS, ME_SENDER], t - 7200)
    return db


@pytest.fixture
def bots():
    made = []
    yield lambda *a, **kw: made.append(Bot(*a, **kw)) or made[-1]
    for bot in made:
        bot.relay.stop()


def test_off_the_three_paths_are_an_unknown_path_and_health_announces_nothing(tmp_path, chats, bots):
    for switch in ("", "off", "OFF"):
        bot = bots(chats, tmp_path, read_chats=switch)
        assert bot.relay.peek is None and bot.attached is False
        unknown = bot.get("/relay/nothing")
        assert unknown == (404, {"error": "not found"})
        for path in ("/relay/chats", f"/relay/chat?ref={bot.ref(BOSS)}", f"/relay/chat?name={quote(BOSS_NAME)}",
                     f"/relay/chat/image?ref={bot.ref(BOSS)}&id={'a' * 32}"):
            assert bot.get(path) == unknown, path
        assert bot.get("/relay/health")[1]["features"] == []
    # a config object without the setting (an older caller's), and the Mac's edge side: off
    assert P.setting(SimpleNamespace(claude_relay="on")) is None
    assert P.setting(relay_config("*", wechat_backend="edge")) is None
    assert P.setting(relay_config("*", claude_relay="off")) is None


def test_on_health_announces_chat_peek_and_a_backend_without_the_readers_gets_nothing(tmp_path, chats, bots):
    bot = bots(chats, tmp_path, read_chats="*")
    assert bot.attached and bot.get("/relay/health")[1]["features"] == ["chat_peek:1", "chat_file:1"]   # (the file route: tests/test_chat_file.py)
    edge_like = SimpleNamespace(send_text=lambda chat, text: True)              # (the Mac's backends: no readers)
    other = bots(chats, tmp_path, read_chats="*", reader=edge_like)
    assert other.attached is False and other.get("/relay/health")[1]["features"] == []
    assert other.get("/relay/chats") == (404, {"error": "not found"})


def test_a_bad_token_is_refused(tmp_path, chats, bots):
    bot = bots(chats, tmp_path)
    for path in ("/relay/chats", f"/relay/chat?ref={bot.ref(BOSS)}", f"/relay/chat/image?ref={bot.ref(BOSS)}&id=x"):
        assert bot.get(path, token=None)[0] == 401
        assert bot.get(path, token="x" * 32) == (401, {"error": "unauthorized"})


def test_every_chat_is_listed_by_ref_never_by_wxid(tmp_path, chats, bots, clock):
    bot = bots(chats, tmp_path, read_chats="*")
    status, body = bot.get("/relay/chats")
    assert status == 200
    assert body["chats"] == [
        {"ref": bot.ref(BOSS), "name": BOSS_NAME, "kind": "private", "last_at": float(int(clock.now - 20))},
        {"ref": bot.ref(GROUP), "name": GROUP_NAME, "kind": "group", "last_at": float(int(clock.now - 60))},
        {"ref": bot.ref(HER), "name": HER_NAME, "kind": "private", "last_at": float(int(clock.now - 600))},
        {"ref": bot.ref(TWIN), "name": GROUP_NAME, "kind": "group", "last_at": float(int(clock.now - 7200))}]
    assert all(len(c["ref"]) == 12 and int(c["ref"], 16) >= 0 for c in body["chats"])
    text = json.dumps(body, ensure_ascii=False)
    assert all(wxid not in text for wxid in (BOSS, HER, GROUP, TWIN))
    assert [c["name"] for c in bot.get("/relay/chats?q=" + quote("合作") + "&limit=1")[1]["chats"]] == [GROUP_NAME]
    assert bot.get("/relay/chats?limit=x")[0] == 400


def test_a_chat_by_ref_and_by_name_two_of_a_name_and_an_unknown_one(tmp_path, chats, bots):
    bot = bots(chats, tmp_path, read_chats="*")
    status, body = bot.get(f"/relay/chat?ref={bot.ref(BOSS)}")
    assert status == 200 and body["chat"] == {"ref": bot.ref(BOSS), "name": BOSS_NAME, "kind": "private"}
    assert [(ln["who"], ln["kind"]) for ln in body["lines"]] == [(BOSS_NAME, "text"), (BOSS_NAME, "image")]
    assert body["more"] is False
    assert bot.get("/relay/chat?name=" + quote(" 老板 测试 "))[1]["chat"]["ref"] == bot.ref(BOSS)   # (as search would)
    status, body = bot.get("/relay/chat?name=" + quote(GROUP_NAME))
    assert status == 409 and body["error"] == "ambiguous"
    assert body["candidates"] == [{"ref": bot.ref(GROUP), "name": GROUP_NAME, "kind": "group"},
                                  {"ref": bot.ref(TWIN), "name": GROUP_NAME, "kind": "group"}]
    assert bot.get(f"/relay/chat?ref={bot.ref(GROUP)}")[1]["lines"][-1]["text"] == "这款还有吗"
    assert bot.get("/relay/chat?name=" + quote("没有这个人"))[0] == 404
    assert bot.get("/relay/chat?ref=0123456789ab")[0] == 404
    assert bot.get("/relay/chat")[0] == 400
    assert bot.get(f"/relay/chat?ref={bot.ref(BOSS)}&last=x")[0] == 400
    assert bot.get(f"/relay/chat?ref={bot.ref(BOSS)}&before=x")[0] == 400


def test_last_and_before_over_http(tmp_path, chats, bots, clock):
    bot = bots(chats, tmp_path)
    status, body = bot.get(f"/relay/chat?ref={bot.ref(BOSS)}&last=1")
    assert ([ln["kind"] for ln in body["lines"]], body["more"]) == (["image"], True)
    before = body["lines"][0]["at"]
    status, body = bot.get(f"/relay/chat?ref={bot.ref(BOSS)}&last=1&before={before}")
    assert ([ln["text"] for ln in body["lines"]], body["more"]) == (["看看这个"], False)


def test_a_list_of_names_lets_only_those_be_listed_and_read(tmp_path, chats, bots):
    bot = bots(chats, tmp_path, read_chats=f" 老板 测试 ，{HER_NAME}")
    assert [c["name"] for c in bot.get("/relay/chats")[1]["chats"]] == [BOSS_NAME, HER_NAME]
    assert bot.get("/relay/chat?name=" + quote(BOSS_NAME))[0] == 200
    assert bot.get(f"/relay/chat?ref={bot.ref(HER)}")[0] == 200
    for path in ("/relay/chat?name=" + quote(GROUP_NAME), "/relay/chat?name=" + quote("没有这个人"),
                 f"/relay/chat?ref={bot.ref(GROUP)}", f"/relay/chat/image?ref={bot.ref(GROUP)}&id={'a' * 32}"):
        status, body = bot.get(path)
        assert (status, body["error"]) == (403, "not allowed"), path
        assert "CLAUDE_RELAY_READ_CHATS" in body["why"]
    assert bot.get("/relay/health")[1]["features"] == ["chat_peek:1", "chat_file:1"]


def test_a_picture_is_served_and_a_missing_one_is_404(tmp_path, chats, bots, clock):
    bot = bots(chats, tmp_path)
    put_picture(tmp_path, BOSS, clock.now - 20)
    picture = bot.get(f"/relay/chat?ref={bot.ref(BOSS)}")[1]["lines"][-1]
    assert picture["has_image"]
    status, data, headers = bot.get(f"/relay/chat/image?ref={bot.ref(BOSS)}&id={picture['id']}", raw=True)
    assert (status, data, headers["Content-Type"], headers["Content-Length"]) == (200, JPEG, "image/jpeg",
                                                                                  str(len(JPEG)))
    words = bot.get(f"/relay/chat?ref={bot.ref(BOSS)}")[1]["lines"][0]
    for path in (f"/relay/chat/image?ref={bot.ref(BOSS)}&id={words['id']}",
                 f"/relay/chat/image?ref={bot.ref(HER)}&id={picture['id']}",
                 f"/relay/chat/image?ref={bot.ref(BOSS)}", f"/relay/chat/image?id={picture['id']}"):
        assert bot.get(path)[0] == 404, path
    for f in (tmp_path / "wechat").rglob("*.jpg"):
        f.unlink()
    assert bot.get(f"/relay/chat/image?ref={bot.ref(BOSS)}&id={picture['id']}")[0] == 404


def test_a_picture_over_20_mb_is_not_served(tmp_path, chats, bots, clock, monkeypatch):
    bot = bots(chats, tmp_path)
    put_picture(tmp_path, BOSS, clock.now - 20)
    picture = bot.get(f"/relay/chat?ref={bot.ref(BOSS)}")[1]["lines"][-1]
    monkeypatch.setattr(P, "PICTURE_MAX_BYTES", len(JPEG) - 1)
    assert bot.get(f"/relay/chat/image?ref={bot.ref(BOSS)}&id={picture['id']}")[0] == 404


def test_the_database_not_readable_is_503_with_why(tmp_path, chats, bots):
    bot = bots(chats, tmp_path)
    chats.fail = True
    for path in ("/relay/chats", f"/relay/chat?ref={bot.ref(BOSS)}"):
        status, body = bot.get(path)
        assert (status, body["error"]) == (503, "unreadable") and "读不了" in body["why"]


def test_each_read_logs_one_line_without_a_name_or_a_word(tmp_path, chats, bots, clock, caplog):
    bot = bots(chats, tmp_path)
    put_picture(tmp_path, BOSS, clock.now - 20)
    chats.say(GROUP, HER, f"{HER}:\n{record_msg(the_record())}", clock.now - 5, local_type=49)
    with caplog.at_level(logging.DEBUG):
        caplog.clear()
        bot.get("/relay/chats")
        bot.get(f"/relay/chat?ref={bot.ref(GROUP)}")
        lines = bot.get(f"/relay/chat?ref={bot.ref(BOSS)}")[1]["lines"]
        assert bot.get(f"/relay/chat/image?ref={bot.ref(BOSS)}&id={lines[-1]['id']}", raw=True)[0] == 200
    mine = [r for r in caplog.records if r.name == "src.relay.peek" and r.levelno >= logging.INFO]
    assert [r.getMessage().split(":")[0] for r in mine] == ["CLAUDE_RELAY_READ_CHATS"] * 4
    assert f"chat {GROUP[:8]}… read, " in mine[1].getMessage() and "127.0.0.1" in mine[1].getMessage()
    assert f"the picture of message {lines[-1]['id'][:12]}…" in mine[3].getMessage()
    told = [r.getMessage() for r in caplog.records if r.levelno >= logging.INFO]
    for secret in (HER_NAME, BOSS_NAME, GROUP_NAME, "这款还有吗", "看看这个", "白色", BOSS, HER):
        assert not any(secret in line for line in told), secret


def test_at_most_60_reads_a_minute(tmp_path, chats, bots):
    bot = bots(chats, tmp_path)
    now = [1000.0]
    bot.relay.peek._clock = lambda: now[0]
    for _ in range(P.RATE_MAX):
        assert bot.get("/relay/chats")[0] == 200
    status, body = bot.get(f"/relay/chat?ref={bot.ref(BOSS)}")
    assert (status, body["error"]) == (429, "too many reads") and 1 <= body["retry_after"] <= 61
    now[0] += 30
    assert bot.get("/relay/chats")[0] == 429
    now[0] += 31
    assert bot.get("/relay/chats")[0] == 200
    assert bot.get("/relay/health")[0] == 200                              # (health is no read)


def test_bot_wires_the_backend_as_the_chat_reader_only_with_the_switch(tmp_path, monkeypatch):
    from src.admin import AdminCommandHandler
    from src.bot import Bot as RealBot
    from src.web import server

    monkeypatch.setattr(server, "register_relay", lambda relay: None)
    backend = SimpleNamespace(send_text=lambda chat, text: True, recent_chats=lambda **kw: [],
                              chat_lines=lambda *a, **kw: None, chat_image=lambda *a: None)
    router = SimpleNamespace(_admin=AdminCommandHandler())
    for switch, features in (("", []), ("*", ["chat_peek:1"])):
        config = BotConfig(claude_relay="on", claude_relay_token=TOKEN, claude_relay_host="127.0.0.1",
                           claude_relay_port=0, claude_relay_db=":memory:", admin_wxid=ADMIN,
                           claude_relay_read_chats=switch)
        relay = RealBot._start_claude_relay(config, router, backend)
        try:
            assert relay.features == features
        finally:
            relay.stop()
