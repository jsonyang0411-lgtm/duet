"""达人的平台号自己找 (PRM_ACCOUNT_FIND, 2026-11-26; src/prm/account_find.py, platforms ``daren_find``, the worker's
``do_account_find_job`` and ``account_find_lines``, src/edge/profile_links.py).

Measured: 156 drafts in production and not one platform action; a sample order needs her platform account and UID,
nothing in the bot ever obtained it, and an agency's shared profile link became 「[链接]」.  With the switch on, a creator
the bot drafts for whose account it does not know is looked up in 聚水潭's 达人广场 by the name she goes by (a job
without the model), only exact nickname matches are kept, and the admin's own chat is asked ONE question; nothing found:
her next draft asks her once.  The profile link's line is a display fix with no switch.

The relay and the PRM service are real (test_prm's Bot: a fake WeChat records every message the bot sends), the
worker's answers are written by hand from ``platforms.find_one``'s own filter; the worker part runs the real worker
against the fake ``node`` of tests/platform_fakes.py.  Every name, account, UID and line here is made up.
"""

import json
import logging
import os
import subprocess
import sys
import textwrap
import time
import types
from pathlib import Path

import pytest

from test_prm import ADMIN, CREATOR, Bot, Clock, draft

from src.edge import profile_links
from src.edge import text as edge_text
from src.prm import account_find as af
from src.prm import platforms
from src.prm.service import SETTLE_SEC, PrmService
from src.relay.service import job_meta
from src.wechat import chat_record

ROOT = Path(__file__).resolve().parents[1]
NAME = "小美"
XHS_NO, XHS_UID = "xm_test_0427", "5f0a1b2c3d4e5f6a7b8c9d0e"       # her 小红书号 and user id (made up)
DY_NO, DY_UID = "dy_xm_1126", "5100000000000077"                   # her 抖音号 and UID (made up)
OTHER_NO = "xm_other_0815"
XHS_URL = f"https://www.xiaohongshu.com/user/profile/{XHS_UID}?xhsshare=WeixinSession&appuid=abc"
SHORT_URL = "http://xhslink.com/a/AbCdEf123"
DY_URL = "https://www.douyin.com/user/MS4wLjABAAAAtestonly000?from_ssr=1"


@pytest.fixture
def clock():
    return Clock(time.mktime((2026, 11, 26, 14, 0, 0, 0, 0, -1)))


def make(clock, tmp_path, on=True, name=NAME, **prm):
    b = Bot(clock, tmp_path, **({"prm_account_find": "on"} if on else {}), **prm)
    b.prm.register(CREATOR, name, "测试达人")
    return b


def stop(b):
    b.prm.stop()
    b.relay.stop()


def her(b, text, **kw):
    b.prm.handle(b.msg(text, **kw))


def link_msg(b, title, url, kind="5"):
    """Her plain shared link, as the WCDB backend standardizes it (an appmsg; its address in ``special.url``)."""
    return b.msg("[文件]", msg_type=49, special={"kind": "appmsg", "type": kind, "title": title, "url": url})


def deal(b):
    return b.prm.store.deal_of(b.prm.store.party_by_wxid(CREATOR, include_inactive=True)["id"])


def jobs(b, chat=None):
    out = [{**j, "meta": job_meta(j)} for j in b.relay.store.list_jobs(limit=100) if j.get("kind") == "prm"]
    return [j for j in out if chat is None or j["chat_id"] == chat]


def finds(b):
    return jobs(b, af.CHAT)


def drafts(b):
    return [j for j in jobs(b) if j["chat_id"] != af.CHAT]


def admin(b):
    return [t for c, t in b.texts if c == ADMIN]


def tick(b, secs=61):
    """The sender thread's round, ``secs`` later (the sweep's round and its gap passed)."""
    b.clock.now += secs
    b.prm.tick()


def take_draft(b, **answer):
    """The worker takes her waiting draft job and answers it (a plain draft)."""
    b.clock.now += SETTLE_SEC + 1
    job = b.relay.next_job(0, ("prm",))
    assert job is not None and job["meta"].get("op") != af.OP, job
    b.finish(job["id"], draft(**answer))
    return job


def frow(no, nick, *, uid="", fans=12345, level=3, band="5w-10w", added=False, platform="XHS"):
    """A row of `jst find` as jushuitan-engineering's projectDaren writes it (one shape for both platforms)."""
    bands = {"available": True, "min": 50000, "max": 100000, "label": band}
    none = {"available": False, "min": None, "max": None, "label": "无数据"}
    return {"id": f"id-{no}", "platform": platform, "platformNo": no, "uid": uid or None, "nickName": nick,
            "fansNum": fans, "level": level, "sales30d": bands if platform == "DY" else none,
            "liveAvg": bands if platform == "XHS" else none, "region": "广东 深圳", "mainChannel": "直播",
            "fans": {"sex": "女性 90.00%"}, "recentGoods": [{"name": "帽子", "ratio": "40%"}], "added": added}


def answer_of(job, rows=None, stopped=None):
    """What the worker hands back (``platforms.daren_find``'s shape), each search's exact matches by its own filter."""
    out = []
    for s in platforms.find_searches(job["meta"]["searches"]):
        if stopped and s["platform"] in stopped:
            out.append({**s, "candidates": [], "rows": 0, "stopped": stopped[s["platform"]]})
            continue
        got = (rows or {}).get(s["platform"], [])
        found = [platforms.find_candidate(r, s["platform"]) for r in got if platforms.find_matches(r, s["by"], s["query"])]
        out.append({**s, "candidates": [c for c in found if c][:platforms.FIND_MAX], "rows": len(got), "stopped": None})
    return {"version": 1, "op": af.OP, "searches": out, "checked_at": 1764000000.0}


def answer_find(b, rows=None, stopped=None, text=None):
    """The worker takes the look-up job (a draft job of hers waiting before it is answered first) and answers it."""
    b.clock.now += SETTLE_SEC + 1
    for _ in range(5):
        job = b.relay.next_job(0, ("prm",))
        assert job is not None
        if job["meta"].get("op") == af.OP:
            break
        b.finish(job["id"], draft())
    b.finish(job["id"], text=text if text is not None else json.dumps(answer_of(job, rows, stopped), ensure_ascii=False))
    return job


def asked_once(b, rows):
    """Her message, its draft, the look-up queued and answered with ``rows``, the admin's line sent: the line."""
    her(b, "老师这款能寄样吗")
    take_draft(b)
    tick(b)
    answer_find(b, rows)
    before = len(admin(b))
    tick(b)
    said = admin(b)[before:]
    return said


ONE_LINE = ("小美的平台号机器人还不知道：按她的微信名「小美」在聚水潭里找到 1 个号，是她的吗？\n"
            "· 1：小红书「小美」，号 …0427，UID …9d0e，粉丝 1.2万，LV3，直播场均 5w-10w，还没加进我的达人\n"
            "是她的号就回「是这个号 1」：记到她的合作单上，以后寄样单、口令直接用\n"
            "不是就回「不是这个号 1」：以后不再问这个号\n"
            "粉丝数和等级是聚水潭库里记的，可能和主页上现在显示的不一样")


# ── the switch off: as before ─────────────────────────────────────────────

def test_off_nothing_is_kept_looked_up_asked_or_added_to_a_job(clock, tmp_path):
    b = make(clock, tmp_path, on=False)
    try:
        assert b.prm.account_find.on is False
        her(b, "老师这款能寄样吗，我的小红书号 xm_test_0427")
        take_draft(b)
        for _ in range(4):
            tick(b, 120)
        her(b, "在吗")
        assert finds(b) == [] and admin(b) == []
        assert all(af.META not in j["meta"] for j in drafts(b))
        assert b.prm.store.meta_value(af.STATE) is None
        events = b.prm.store.events(deal(b)["id"], limit=None)
        assert not {e["kind"] for e in events} & {af.EVENT, af.TYPED_EVENT, af.ASKED_EVENT}
        assert b.prm.account_find.admin_command("是这个号 1") is None           # (not a command)
    finally:
        stop(b)


def test_a_state_kept_with_the_switch_on_is_dropped_at_a_start_with_it_off(clock, tmp_path):
    b = make(clock, tmp_path)
    try:
        her(b, "老师能寄样吗")
        take_draft(b)
        tick(b)
        assert b.prm.store.meta_value(af.STATE)
        b.prm.stop()
        config = b.prm._config
        config.prm_account_find = "off"
        b.prm = PrmService(config, b.relay, store=b.prm.store, clock=b.clock, send=b._send, send_file=b._send_file)
        assert not b.prm.store.meta_value(af.STATE)
    finally:
        stop(b)


# ── when ──────────────────────────────────────────────────────────────────

def test_a_creator_with_no_account_is_looked_up_by_her_name_on_both_platforms_without_the_model(clock, tmp_path):
    b = make(clock, tmp_path)
    try:
        her(b, "老师这款能寄样吗")
        [job] = drafts(b)
        assert af.META not in job["meta"]                                    # (nothing to say yet)
        take_draft(b)
        tick(b)
        [find] = finds(b)
        assert find["meta"] == {"op": "account_find", "searches": [
            {"platform": "XHS", "query": NAME, "by": "name"}, {"platform": "DY", "query": NAME, "by": "name"}]}
        assert find["text"] == "找达人的平台号" and NAME not in find["text"]
        tick(b)
        assert len(finds(b)) == 1                                           # (one at a time)
    finally:
        stop(b)


@pytest.mark.parametrize("known", ["dy_link", "xhs_link", "premise", "directory", "hand_sample"])
def test_a_creator_whose_account_the_bot_knows_is_never_looked_up(clock, tmp_path, known):
    b = make(clock, tmp_path)
    try:
        store, party = b.prm.store, b.prm.store.party_by_wxid(CREATOR)
        if known == "dy_link":
            store.add_creator_link(party["id"], DY_NO, source="register")
        elif known == "xhs_link":
            store.add_creator_link(party["id"], XHS_NO, platform="xhs", source="register")
        elif known == "premise":
            store.update_deal(deal(b)["id"], clock.now, premise={"accounts": {"xhs": {"no": XHS_NO, "source": "text",
                                                                                      "at": clock.now}}})
        elif known == "directory":
            b.prm.creator_directory = lambda: [{"wxid": CREATOR, "platform": "XHS", "platform_no": XHS_NO}]
        else:
            deal_id = deal(b)["id"]
            with store._lock:
                store._conn.execute("INSERT OR REPLACE INTO hand_samples (order_no, platform, account, deal_id, party_id,"
                                    " created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)",
                                    ("YP2611260000001", "XHS", XHS_NO, deal_id, party["id"], clock.now, clock.now))
                store._conn.commit()
        her(b, "老师这款能寄样吗")
        take_draft(b)
        tick(b)
        her(b, "我的抖音号 dy_typed_01")                                     # (known: a typed one is not taken either)
        tick(b, 120)
        assert finds(b) == []
        assert not b.prm.store.events(deal(b)["id"], limit=None, kinds=(af.TYPED_EVENT,))
    finally:
        stop(b)


def test_no_look_up_for_a_stopped_creator_nor_without_an_admins_chat_nor_on_the_edge_side(clock, tmp_path):
    b = make(clock, tmp_path)
    try:
        her(b, "老师这款能寄样吗")
        take_draft(b)
        b.prm.store.update_party(b.prm.store.party_by_wxid(CREATOR)["id"], active=False)
        tick(b)
        assert finds(b) == []
    finally:
        stop(b)
    b = make(clock, tmp_path, admin_wxid="")
    try:
        her(b, "老师这款能寄样吗")
        take_draft(b)
        tick(b)
        assert finds(b) == []
    finally:
        stop(b)
    b = make(clock, tmp_path, wechat_backend="edge")
    try:
        assert b.prm.account_find.on is False
    finally:
        stop(b)


@pytest.mark.parametrize("name", ["微信用户", "新好友 wxid_cre", "老师", "美", "123456", "🌸🌸", "〈手机1〉", "抖音-美"])
def test_a_generic_or_short_wechat_name_is_no_name_to_search_by(clock, tmp_path, name):
    b = make(clock, tmp_path, name=name)
    try:
        b.prm.handle({**b.msg("老师这款能寄样吗"), "sender_name": name})
        take_draft(b)
        tick(b)
        assert finds(b) == [] and af.usable_name(name) == ""
    finally:
        stop(b)


def test_the_names_she_goes_by_come_in_order_title_link_then_her_wechat_name(clock, tmp_path):
    """(a) the name her group gives her, (b) a profile link's title, (c) only without either her WeChat name."""
    b = make(clock, tmp_path, prm_friend_add_brand="测试品牌")
    try:
        party = b.prm.store.party_by_wxid(CREATOR)
        b.prm.store.add_boss_group("400000001@chatroom", name="测试品牌 x 小美呀", found_at=clock.now, state="linked",
                                   members=[{"wxid": CREATOR, "name": "小美"}], boss=[])
        b.prm.store.update_boss_group("400000001@chatroom", clock.now, party_id=party["id"], deal_id=deal(b)["id"])
        b.prm.handle(link_msg(b, "美美子的个人主页", XHS_URL))
        take_draft(b)
        entry = b.prm.account_find._entry(deal(b)["id"])
        assert b.prm.account_find.names(deal(b), party, entry) == [("title", "小美呀"), ("link", "美美子")]
        tick(b)
        [first] = finds(b)
        assert {s["query"] for s in first["meta"]["searches"]} == {"小美呀"}
        answer_find(b, {})
        tick(b)
        second = [f for f in finds(b) if f["id"] != first["id"]]
        assert [{s["query"] for s in f["meta"]["searches"]} for f in second] == [{"美美子"}]
    finally:
        stop(b)


def test_a_dotted_nickname_of_the_groups_name_comes_first_as_written_and_a_bosss_card_before_all(clock, tmp_path):
    """2026-12-04 (the real case: her 聚水潭 nickname is exactly the group's 「mumu.qq」, never 「mumu qq」「mumu」「qq」): the
    name as written first, its pieces after it as before; a profile card the boss posted in her group goes before all
    (tests/test_prm_boss_link.py has the rest)."""
    chat = "400000001@chatroom"
    b = make(clock, tmp_path, prm_friend_add_brand="测试品牌")
    try:
        party = b.prm.store.party_by_wxid(CREATOR)
        b.prm.store.add_boss_group(chat, name="测试品牌✖️mumu.qq", found_at=clock.now, state="pending",
                                   members=[{"wxid": CREATOR, "name": "小美"}], boss=[])
        assert b.prm.boss_groups.title_whole(chat) == []                   # (not linked: no name of hers)
        b.prm.store.update_boss_group(chat, clock.now, state="linked", party_id=party["id"], deal_id=deal(b)["id"])
        assert b.prm.boss_groups.title_names(deal(b)["id"]) == ["mumu.qq", "mumu qq", "mumu", "qq"]
        assert b.prm.boss_groups.title_whole(chat) == ["mumu.qq", "mumu qq"]
        entry = b.prm.account_find._entry(deal(b)["id"])
        assert b.prm.account_find.names(deal(b), party, entry) == [("title", "mumu.qq"), ("title", "mumu qq"),
                                                                   ("title", "mumu"), ("title", "qq")]
        card = link_msg(b, "@lala.mm的个人主页", XHS_URL)
        b.prm.account_find.boss_heard({**card, "chat_id": chat, "is_group": True}, party, chat, at=clock.now)
        entry = b.prm.account_find._entry(deal(b)["id"])
        # (review of 0fc1231: a card of his whose name is not the group's goes after the group's names)
        assert b.prm.account_find.names(deal(b), party, entry) == [("title", "mumu.qq"), ("title", "mumu qq"),
                                                                   ("title", "mumu"), ("title", "qq"),
                                                                   ("boss_link", "lala.mm")]
        assert b.prm.account_find.boss_links(deal(b)["id"]) == [{"name": "lala.mm", "ids": [XHS_UID]}]
    finally:
        stop(b)


def test_a_name_is_looked_up_at_most_once_a_week(clock, tmp_path):
    b = make(clock, tmp_path)
    try:
        asked_once(b, {})
        for _ in range(3):
            her(b, "在吗")
            take_draft(b)
            tick(b, 3600)
        assert len(finds(b)) == 1
        b.clock.now += af.AGAIN_SEC
        her(b, "在吗")
        take_draft(b)
        tick(b)
        assert len(finds(b)) == 2
    finally:
        stop(b)


# ── the exact match ───────────────────────────────────────────────────────

def test_only_a_nickname_equal_to_the_name_is_a_match():
    m = platforms.find_matches
    assert m({"nickName": "小美"}, "name", "小美")
    assert m({"nickName": "Xiao Mei"}, "name", "ｘｉａｏｍｅｉ")               # (case, width, spaces aside)
    assert m({"nickName": "抖音-小美"}, "name", "小美") and m({"nickName": "小美"}, "name", "小红书：小美")
    assert not m({"nickName": "小美美"}, "name", "小美")                     # (never a part)
    assert not m({"nickName": "小美"}, "name", "小美美")
    assert not m({"nickName": "小美 穿搭"}, "name", "小美")
    assert not m({"nickName": "美"}, "name", "美")                           # (under two characters: nobody)
    assert m({"platformNo": "XM_Test_0427"}, "no", XHS_NO) and not m({"platformNo": "xm_test_04271"}, "no", XHS_NO)
    assert m({"uid": DY_UID}, "uid", DY_UID) and not m({"uid": DY_UID + "1"}, "uid", DY_UID)
    assert platforms.find_candidate({"platformNo": "bad id!", "nickName": "小美"}, "XHS") is None
    assert platforms.find_candidate({"platformNo": XHS_NO, "nickName": ""}, "XHS") is None


def test_two_accounts_of_one_name_are_both_asked_about_and_partial_ones_never(clock, tmp_path):
    b = make(clock, tmp_path)
    try:
        said = asked_once(b, {"XHS": [frow(XHS_NO, "小美", uid=XHS_UID), frow("xm_partial", "小美美"),
                                      frow(OTHER_NO, "ＸＩＡＯ小美".replace("ＸＩＡＯ", ""), fans=800, level=None,
                                           added=True)],
                              "DY": [frow(DY_NO, "小美", uid=DY_UID, fans=200000, level=5, band="100w-250w",
                                          platform="DY"), frow("dy_partial", "我是小美", platform="DY")]})
        assert said == [
            "小美的平台号机器人还不知道：按她的微信名「小美」在聚水潭里找到 3 个号，哪个是她的？\n"
            "· 1：小红书「小美」，号 …0427，UID …9d0e，粉丝 1.2万，LV3，直播场均 5w-10w，还没加进我的达人\n"
            "· 2：小红书「小美」，号 …0815，粉丝 800，直播场均 5w-10w，已在我的达人里\n"
            "· 3：抖音「小美」，号 …1126，UID …0077，粉丝 20万，LV5，近 30 天销售额 100w-250w，还没加进我的达人\n"
            "是哪个就回「是这个号 编号」，比如「是这个号 1」：记到她的合作单上（两个平台的号都是她的就分开回）\n"
            "都不是就回「不是这个号 1 2 3」：以后不再问这几个号\n"
            "粉丝数和等级是聚水潭库里记的，可能和主页上现在显示的不一样"]
    finally:
        stop(b)


def test_at_most_three_matches_a_platform_and_five_in_a_question(clock, tmp_path):
    b = make(clock, tmp_path)
    try:
        said = asked_once(b, {"XHS": [frow(f"xm_same_{n}", "小美") for n in range(6)],
                              "DY": [frow(f"dy_same_{n}", "小美", platform="DY") for n in range(6)]})
        [line] = said
        assert line.count("\n· ") == 5 and "· 5：抖音" in line and "不是这个号 1 2 3 4 5" in line
    finally:
        stop(b)


# ── one, several, none ────────────────────────────────────────────────────

def test_one_match_is_one_notice_in_the_admins_chat_word_for_word(clock, tmp_path):
    b = make(clock, tmp_path)
    try:
        assert asked_once(b, {"XHS": [frow(XHS_NO, "小美", uid=XHS_UID)]}) == [ONE_LINE]
        assert [c for c, _ in b.texts if c != ADMIN] == []                   # (nothing to her)
        tick(b, 3600)
        assert admin(b) == [ONE_LINE]                                        # (once)
    finally:
        stop(b)


def test_nothing_found_asks_her_once_in_a_later_draft_never_in_an_opening(clock, tmp_path):
    b = make(clock, tmp_path)
    try:
        assert asked_once(b, {"XHS": [frow("xm_partial", "小美美")]}) == []    # (no notice)
        her(b, "那寄两顶吧")
        [job] = [j for j in drafts(b) if j["status"] == "pending"]
        assert job["meta"][af.META] == {"wanted": True}
        meta = b.prm._reply_meta({"deal_id": deal(b)["id"], "opening": {"by": "console"}})
        assert af.META not in meta                                           # (never in an opening)
        take_draft(b, reply_draft="好的老师，麻烦发一下您的小红书号，我这边给您建寄样单", needs_attention=True)
        [packet] = [p for p in b.prm.store.packets() if p["status"] == "pending"]
        assert packet["meta"][af.WANTED] is True
        assert b.prm.decide(packet["id"], "send")["ok"]
        b.prm.tick()
        assert ("wxid_creator01", "好的老师，麻烦发一下您的小红书号，我这边给您建寄样单") in b.texts
        assert len(b.prm.store.events(deal(b)["id"], limit=None, kinds=(af.ASKED_EVENT,))) == 1
        her(b, "好的")
        [job] = [j for j in drafts(b) if j["status"] == "pending"]
        assert af.META not in job["meta"]                                    # (never twice)
    finally:
        stop(b)


def test_a_draft_that_does_not_ask_leaves_the_flag_for_the_next_one(clock, tmp_path):
    b = make(clock, tmp_path)
    try:
        asked_once(b, {})
        her(b, "那寄两顶吧")
        take_draft(b, reply_draft="好的老师，我确认一下库存", needs_attention=True)
        [packet] = [p for p in b.prm.store.packets() if p["status"] == "pending"]
        b.prm.decide(packet["id"], "send")
        b.prm.tick()
        assert b.prm.store.events(deal(b)["id"], limit=None, kinds=(af.ASKED_EVENT,)) == []
        her(b, "好的")
        [job] = [j for j in drafts(b) if j["status"] == "pending"]
        assert job["meta"][af.META] == {"wanted": True}
    finally:
        stop(b)


# ── the admin's answers ───────────────────────────────────────────────────

def admin_says(b, text, **extra):
    msg = {"message_id": f"a{time.time_ns()}", "chat_id": ADMIN, "sender_id": ADMIN, "sender_name": "管理员",
           "content": text, "msg_type": 1, "is_group": False, "timestamp": b.clock.now, **extra}
    run = b.prm.account_find.admin_command(text, msg)
    return run() if run is not None else None


def test_yes_keeps_her_account_and_every_later_job_and_the_draft_context_see_it(clock, tmp_path):
    b = make(clock, tmp_path, prm_draft_context="on")
    try:
        asked_once(b, {"XHS": [frow(XHS_NO, "小美", uid=XHS_UID)]})
        assert admin_says(b, "是这个号 1") == ("好的，记到小美的合作单上了：小红书号 …0427（UID …9d0e）。"
                                              "以后起草、建寄样单、口令都用这个号")
        [link] = b.prm.store.creator_links(b.prm.store.party_by_wxid(CREATOR)["id"])
        assert (link["platform"], link["account"], link["uid"], link["uid_source"], link["source"],
                link["confirmed_by"]) == ("xhs", XHS_NO, XHS_UID, "jst_find", "account_find", "admin")
        [event] = b.prm.store.events(deal(b)["id"], limit=None, kinds=(af.EVENT,))
        assert event["actor"] == "admin" and event["detail"]["tail"] == "…0427" and XHS_NO not in json.dumps(event)
        her(b, "那寄两顶吧")
        [job] = [j for j in drafts(b) if j["status"] == "pending"]
        assert job["meta"][af.META] == {"found": [{"kind": "xhs", "no": XHS_NO, "uid": XHS_UID}]}
        assert {"platform": "XHS", "no": XHS_NO} in job["meta"]["draft_context"]["accounts"]
        tick(b, 3600)
        assert len(finds(b)) == 1                                            # (known now: never looked up again)
        assert admin_says(b, "是这个号 1") == "1 已经记到小美的合作单上了"
    finally:
        stop(b)


def test_a_dy_account_yes_is_one_of_her_douyin_ids_too(clock, tmp_path):
    b = make(clock, tmp_path)
    try:
        asked_once(b, {"DY": [frow(DY_NO, "小美", uid=DY_UID, platform="DY")]})
        admin_says(b, "是这个号 1")
        assert b.prm._creator_ids(deal(b)["id"])["douyin_ids"] == [DY_NO]
    finally:
        stop(b)


def test_no_is_remembered_and_silence_never_repeats_the_question(clock, tmp_path):
    b = make(clock, tmp_path)
    try:
        rows = {"XHS": [frow(XHS_NO, "小美", uid=XHS_UID)], "DY": [frow(DY_NO, "小美", platform="DY")]}
        said = asked_once(b, rows)
        assert len(said) == 1
        assert admin_says(b, "不是这个号 1") == "好的：1 不是她的号，以后不再问这个号"
        b.clock.now += af.AGAIN_SEC + 1                                      # (a week later: looked up again)
        her(b, "在吗")
        take_draft(b)
        tick(b)
        answer_find(b, rows)
        tick(b)
        assert len(admin(b)) == 1                                           # (1 refused, 2 unanswered: neither again)
        state = b.prm.account_find.status()
        assert state["questions"] == {1: "no", 2: "open"}
        her(b, "那寄样吧")
        [job] = [j for j in drafts(b) if j["status"] == "pending"]
        assert af.META not in job["meta"]                                    # (2 still open: she is not asked)
        take_draft(b)
        assert admin_says(b, "不是这个号 2") == "好的：2 不是她的号，以后不再问这个号"
        her(b, "在吗")
        [job] = [j for j in drafts(b) if j["status"] == "pending"]
        assert job["meta"][af.META] == {"wanted": True}                       # (every one refused: ask her)
        assert admin_says(b, "不是这个号 1 99") == "好的：1 不是她的号，以后不再问这个号；没有编号 99 的平台号问题"
    finally:
        stop(b)


def test_an_account_another_active_creator_has_is_neither_asked_about_nor_kept(clock, tmp_path):
    b = make(clock, tmp_path)
    try:
        other = b.prm.register("wxid_creator02", "另一位", "测试达人")
        b.prm.store.add_creator_link(other["id"], XHS_NO, platform="xhs", source="register")
        assert asked_once(b, {"XHS": [frow(XHS_NO, "小美")]}) == []
    finally:
        stop(b)


def test_a_name_that_only_finds_another_creators_account_asks_her(clock, tmp_path):
    """The one account of her name is another active creator's: nothing of hers was found, her next draft asks her."""
    b = make(clock, tmp_path)
    try:
        other = b.prm.register("wxid_creator02", "另一位", "测试达人")
        b.prm.store.add_creator_link(other["id"], XHS_NO, platform="xhs", source="register")
        assert asked_once(b, {"XHS": [frow(XHS_NO, "小美")]}) == []
        her(b, "那寄两顶吧")
        [job] = [j for j in drafts(b) if j["status"] == "pending"]
        assert job["meta"][af.META] == {"wanted": True}
    finally:
        stop(b)


def test_she_is_not_asked_while_another_name_is_still_to_search_nor_while_the_admin_is_asked(clock, tmp_path):
    """Nothing found by the first of her two names: she is not asked yet (the second is searched first); the second
    finds an account: the admin is asked and she is not, until the admin says it is not hers."""
    b = make(clock, tmp_path, prm_friend_add_brand="测试品牌")
    try:
        party = b.prm.store.party_by_wxid(CREATOR)
        b.prm.store.add_boss_group("400000001@chatroom", name="测试品牌 x 小美呀", found_at=clock.now, state="linked",
                                   members=[{"wxid": CREATOR, "name": "小美"}], boss=[])
        b.prm.store.update_boss_group("400000001@chatroom", clock.now, party_id=party["id"], deal_id=deal(b)["id"])
        b.prm.handle(link_msg(b, "美美子的个人主页", XHS_URL))
        take_draft(b)
        tick(b)
        answer_find(b, {})                                                   # (「小美呀」: nobody)
        her(b, "那寄两顶吧")
        [job] = [j for j in drafts(b) if j["status"] == "pending"]
        assert af.META not in job["meta"]                                    # (「美美子」 is still to search)
        tick(b)
        answer_find(b, {"XHS": [frow(XHS_NO, "美美子", uid=XHS_UID)]})
        before = len(admin(b))
        tick(b)
        assert len(admin(b)) == before + 1                                   # (the question)
        her(b, "好的")
        [job] = [j for j in drafts(b) if j["status"] == "pending"]
        assert af.META not in job["meta"]                                    # (the admin is asked: she is not)
        take_draft(b)
        assert admin_says(b, "不是这个号 1").startswith("好的：1 不是她的号")
        her(b, "在吗")
        [job] = [j for j in drafts(b) if j["status"] == "pending"]
        assert job["meta"][af.META] == {"wanted": True}                      # (refused: now she is asked)
    finally:
        stop(b)


def test_a_question_that_opens_later_drops_the_earlier_nothing_found(clock, tmp_path):
    """Nothing found a week ago (her drafts were to ask her), now an account of her name: the admin is asked first."""
    b = make(clock, tmp_path)
    try:
        asked_once(b, {})
        her(b, "那寄两顶吧")
        [job] = [j for j in drafts(b) if j["status"] == "pending"]
        assert job["meta"][af.META] == {"wanted": True}
        take_draft(b)
        b.clock.now += af.AGAIN_SEC
        her(b, "在吗")
        take_draft(b)
        tick(b)
        answer_find(b, {"XHS": [frow(XHS_NO, "小美", uid=XHS_UID)]})
        before = len(admin(b))
        tick(b)
        assert len(admin(b)) == before + 1
        her(b, "那寄两顶吧")
        [job] = [j for j in drafts(b) if j["status"] == "pending"]
        assert af.META not in job["meta"]
    finally:
        stop(b)


@pytest.mark.parametrize("line, reply", [
    ("是这个号 1 2", af.ONE_YES_TEXT),
    ("是这个号 1\n谢谢", af.MORE_TEXT),
    ("是这个号 7", "没有编号 7 的平台号问题（过了 60 天的也不在了）"),
])
def test_the_answers_wordings(clock, tmp_path, line, reply):
    b = make(clock, tmp_path)
    try:
        asked_once(b, {"XHS": [frow(XHS_NO, "小美")]})
        assert admin_says(b, line) == reply
        assert b.prm.store.creator_links(b.prm.store.party_by_wxid(CREATOR)["id"]) == []
    finally:
        stop(b)


@pytest.mark.parametrize("line", ["是这个号 1？", "是这个号 1吗", "是这个号…", "是这个号", "是这个号 1…", "这个号 1",
                                  "是她 1", "是 1"])
def test_questions_hesitations_and_other_words_are_no_answer(clock, tmp_path, line):
    b = make(clock, tmp_path)
    try:
        asked_once(b, {"XHS": [frow(XHS_NO, "小美")]})
        assert b.prm.account_find.admin_command(line, None) is None
    finally:
        stop(b)


def test_only_typed_text_of_the_admins_own_chat_written_lately_runs(clock, tmp_path):
    b = make(clock, tmp_path)
    try:
        asked_once(b, {"XHS": [frow(XHS_NO, "小美")]})
        cmd = b.prm.account_find.admin_command
        msg = {"chat_id": ADMIN, "sender_id": ADMIN, "msg_type": 1, "is_group": False, "timestamp": b.clock.now}
        assert cmd("是这个号 1", {**msg, "chat_id": CREATOR, "sender_id": CREATOR}) is None   # (hers: her draft)
        assert cmd("是这个号 1", {**msg, "is_group": True}) is None
        assert cmd("是这个号 1", {**msg, "quoted_content": "x"})() == "引用的消息不算：不引用，直接打字发「是这个号 1」"
        assert cmd("[语音] 是这个号 1", {**msg, "msg_type": 34})().startswith("「是这个号」「不是这个号」要打字发")
        assert cmd("是这个号 1", {**msg, "timestamp": b.clock.now - 3600})().startswith("这条「是这个号 1」是 60 分钟前写的")
        assert b.prm.store.creator_links(b.prm.store.party_by_wxid(CREATOR)["id"]) == []
    finally:
        stop(b)


# ── what she types ────────────────────────────────────────────────────────

@pytest.mark.parametrize("line, kind, platform, by, value", [
    (f"我的小红书号 {XHS_NO}", "xhs", "XHS", "no", XHS_NO),
    (f"抖音号：{DY_NO}", "douyin", "DY", "no", DY_NO),
    (f"UID {DY_UID}", "uid", "DY", "uid", DY_UID),
])
def test_an_account_she_types_is_kept_told_as_typed_and_looked_up_by_that_number(clock, tmp_path, line, kind,
                                                                                    platform, by, value):
    b = make(clock, tmp_path)
    try:
        her(b, line)
        [job] = drafts(b)
        assert job["meta"][af.META] == {"typed": [{"kind": kind, "no": value}]}
        [ev] = b.prm.store.events(deal(b)["id"], limit=None, kinds=(af.TYPED_EVENT,))
        assert ev["detail"] == {"kind": kind, "tail": "…" + value[-4:], "side": False} and value not in json.dumps(ev)
        take_draft(b)
        tick(b)
        [find] = finds(b)
        assert find["meta"]["searches"] == [{"platform": platform, "query": value, "by": by}]
        rows = {platform: [frow(XHS_NO if kind == "xhs" else DY_NO, "小美的店", uid=DY_UID if kind != "xhs" else "",
                                platform=platform)]}
        answer_find(b, rows)
        tick(b)
        label = af.KIND_LABELS[kind]
        [said] = admin(b)
        assert said.startswith(f"小美在聊天里打了{label} …{value[-4:]}（还没核实）：在聚水潭里找到了这个号，是她的吗？\n· 1：")
        assert value not in said
        admin_says(b, "是这个号 1")
        her(b, "那寄样吧")
        [job] = [j for j in drafts(b) if j["status"] == "pending"]
        assert "found" in job["meta"][af.META] and "typed" not in job["meta"][af.META]
    finally:
        stop(b)


def test_a_typed_account_the_admin_refuses_is_no_longer_told(clock, tmp_path):
    b = make(clock, tmp_path)
    try:
        her(b, f"我的小红书号 {XHS_NO}")
        take_draft(b)
        tick(b)
        answer_find(b, {"XHS": [frow(XHS_NO, "别人")]})
        tick(b)
        admin_says(b, "不是这个号 1")
        her(b, "在吗")
        [job] = [j for j in drafts(b) if j["status"] == "pending"]
        assert af.META not in job["meta"]
    finally:
        stop(b)


def test_a_typed_account_not_found_is_still_told_as_typed_and_nothing_is_asked(clock, tmp_path):
    b = make(clock, tmp_path)
    try:
        her(b, f"我的小红书号 {XHS_NO}")
        take_draft(b)
        tick(b)
        answer_find(b, {"XHS": []})
        tick(b)
        assert admin(b) == []
        her(b, "在吗")
        [job] = [j for j in drafts(b) if j["status"] == "pending"]
        assert job["meta"][af.META] == {"typed": [{"kind": "xhs", "no": XHS_NO}]}
    finally:
        stop(b)


# ── profile links ─────────────────────────────────────────────────────────

def test_the_profile_link_patterns():
    xhs = profile_links.classify(XHS_URL, "美美子的个人主页")
    assert xhs == {"platform": "xhs", "title": "美美子的个人主页", "short": False, "id": XHS_UID}
    assert profile_links.classify("https://www.xiaohongshu.com/user/profile/abc", "t") == {
        "platform": "xhs", "title": "t", "short": False}                    # (no id of its shape: none handed on)
    assert profile_links.classify(SHORT_URL, "t") == {"platform": "xhs", "title": "t", "short": True}
    assert profile_links.classify(DY_URL, "t")["platform"] == "douyin"
    assert profile_links.classify("https://v.douyin.com/iAbCdEf/", "t") == {"platform": "douyin", "title": "t",
                                                                             "short": True}
    assert profile_links.classify("https://www.iesdouyin.com/share/user/123456?u=1", "t")["platform"] == "douyin"
    for other in ("https://www.xiaohongshu.com/explore/64f1a2b3c4d5e6f7a8b9c0d1", "https://www.douyin.com/video/7300",
                  "https://example.com/user/profile/abc", "javascript:alert(1)", "", None,
                  "https://www.xiaohongshu.com.evil.example/user/profile/" + XHS_UID):
        assert profile_links.classify(other, "t") is None, other
    assert profile_links.line(xhs) == "[链接：小红书主页「美美子的个人主页」]"
    assert profile_links.line({"platform": "xhs", "title": "", "short": True}) == "[链接：小红书链接]"
    assert [profile_links.title_name(t) for t in ("美美子的个人主页", "@美美子 - 小红书", "我的小红书主页", "美")] == [
        "美美子", "美美子", "", ""]


def test_a_shared_profile_link_reaches_the_job_by_platform_and_title_never_its_address(clock, tmp_path, caplog):
    caplog.set_level(logging.DEBUG)
    b = make(clock, tmp_path)
    try:
        b.prm.handle(link_msg(b, "美美子的个人主页", XHS_URL))
        [job] = drafts(b)
        assert job["text"].endswith("[链接：小红书主页「美美子的个人主页」]")
        take_draft(b)
        tick(b)
        [find] = finds(b)
        assert {s["query"] for s in find["meta"]["searches"]} == {"美美子"}
        answer_find(b, {"XHS": [frow(XHS_NO, "美美子", uid=XHS_UID)]})
        tick(b)
        [said] = admin(b)
        assert said.startswith("小美的平台号机器人还不知道：她分享的主页「美美子」就是聚水潭里的这个号（主页链接里的编号对上了）")
        sent = json.dumps([[j["text"], j["meta"]] for j in jobs(b)], ensure_ascii=False)   # (what the Mac gets)
        everything = sent + said + caplog.text + str(b.prm.store.meta_value(af.STATE))
        for gone in (XHS_URL, "xiaohongshu.com"):
            assert gone not in everything, gone
        assert XHS_NO not in said + caplog.text
    finally:
        stop(b)


def test_short_and_douyin_links_and_an_ordinary_link_is_as_before():
    msg = {"msg_type": 49, "content": "[文件]", "special": {"kind": "appmsg", "type": "5", "title": "美美子",
                                                           "url": SHORT_URL}}
    assert edge_text.message_text(msg) == "[链接：小红书链接「美美子」]"
    msg["special"]["url"] = DY_URL
    assert edge_text.message_text(msg) == "[链接：抖音主页「美美子」]"
    msg["special"]["url"] = "https://example.com/a"
    assert edge_text.message_text(msg) == "[链接] 美美子 https://example.com/a"
    msg["special"]["type"] = "33"                                            # (a mini program: never a profile)
    msg["special"]["url"] = XHS_URL
    assert edge_text.message_text(msg) == f"[小程序] 美美子 {XHS_URL}"


def record_with_links(links, how="link"):
    """A 聊天记录 whose items are links: ``links`` = (title, url); ``how``: the address in <link>, or only in
    <weburlitem> with its title there too (no <datatitle>: what WeChat wrote in the real case)."""
    from xml.sax.saxutils import escape

    rows = []
    for n, (title, url) in enumerate(links):
        url = escape(url)
        if how == "link":
            body = f"<datatitle>{title}</datatitle><link>{url}</link>"
        else:
            body = f"<weburlitem><title>{title}</title><link>{url}</link></weburlitem>"
        rows.append(f'<dataitem datatype="5" dataid="id{n}">{body}<sourcename>商务小王</sourcename></dataitem>')
    rows.append('<dataitem datatype="1" dataid="t"><datadesc>这是她的主页</datadesc><sourcename>商务小王</sourcename>'
                '</dataitem>')
    info = f"<recordinfo><title>群聊的聊天记录</title><datalist count=\"{len(rows)}\">{''.join(rows)}</datalist></recordinfo>"
    xml = (f"<msg><appmsg><title>群聊的聊天记录</title><type>19</type><recorditem><![CDATA[{info}]]></recorditem>"
           "</appmsg></msg>")
    import xml.etree.ElementTree as ET
    return ET.fromstring(xml).find("appmsg")


def test_a_profile_link_in_a_forwarded_record_is_told_and_its_name_searched(clock, tmp_path):
    record = chat_record.parse(record_with_links([("美美子的个人主页", XHS_URL)], how="weburlitem"))
    assert [i["text"] for i in record["items"]] == ["[链接：小红书主页「美美子的个人主页」]", "这是她的主页"]
    assert record["items"][0]["profile"] == {"platform": "xhs", "title": "美美子的个人主页", "short": False,
                                             "id": XHS_UID}
    assert "profile" not in record["items"][1]
    b = make(clock, tmp_path)
    try:
        msg = b.msg("[文件]", msg_type=49, special={"kind": "appmsg", "type": "19", "title": "群聊的聊天记录",
                                                   "record": record})
        b.prm.handle(msg)
        [job] = drafts(b)
        assert "[链接：小红书主页「美美子的个人主页」]" in job["text"] and "xiaohongshu" not in job["text"]
        take_draft(b)
        tick(b)
        [find] = finds(b)
        assert {s["query"] for s in find["meta"]["searches"]} == {"美美子"}
    finally:
        stop(b)


def _old(path: str, name: str):
    """The module of 3bf0f69 (git), or None when git cannot give it."""
    try:
        source = subprocess.run(["git", "show", f"3bf0f69:{path}"], cwd=ROOT, capture_output=True, text=True,
                                timeout=30, check=True).stdout
    except (OSError, subprocess.SubprocessError):
        return None
    module = types.ModuleType(name)
    exec(compile(source, path, "exec"), module.__dict__)
    return module


def test_every_record_and_link_without_a_profile_link_is_byte_identical_to_3bf0f69():
    """The display fix changes only what it recognises: the fixtures of the forwarded-record tests (every kind of item,
    links included), links of other hosts and paths, and the plain link messages of the edge's tests give what
    3bf0f69 gave, byte for byte (its modules read from git; skipped when git cannot give them)."""
    old_record = _old("src/wechat/chat_record.py", "old_chat_record")
    old_text = _old("src/edge/text.py", "old_edge_text")
    if old_record is None or old_text is None:
        pytest.skip("git cannot give 3bf0f69's modules")
    import xml.etree.ElementTree as ET

    from test_forwarded_records import SHE_SAYS, record_xml

    items = [("1", "甲方", "多行\n  文字", []), ("2", "甲方", "", []), ("3", "甲方", "", []), ("4", "甲方", "", []),
             ("5", "甲方", "新品测评", []), ("6", "甲方", "某某大厦", []), ("7", "甲方", "一首歌", []),
             ("8", "甲方", "报价单.xlsx", []), ("15", "甲方", "", []), ("17", "甲方", "群聊的聊天记录", []),
             ("99", "甲方", "新东西", []), ("1", "甲方", "", [])]
    appmsgs = [ET.fromstring(record_xml(x, how=how)).find("appmsg") for x in (SHE_SAYS, items)
               for how in ("cdata", "escaped", "inline", "broken", "none")]
    appmsgs += [record_with_links([("新品测评", u)], how=h) for h in ("link", "weburlitem")
                for u in ("https://example.com/a", "https://www.xiaohongshu.com/explore/64f1a2b3c4d5e6f7a8b9c0d1",
                          "https://www.douyin.com/video/7300000000000000000", "not a url")]
    for appmsg in appmsgs:
        assert chat_record.parse(appmsg) == old_record.parse(appmsg)
        assert chat_record.whole(appmsg) == old_record.whole(appmsg)
    for special in ({"kind": "appmsg", "type": "5", "title": "新品测评"},
                    {"kind": "appmsg", "type": "5", "title": "新品测评", "url": "https://example.com/a"},
                    {"kind": "appmsg", "type": "5", "title": "店", "url": "https://www.xiaohongshu.com/explore/1"},
                    {"kind": "appmsg", "type": "4", "title": "视频", "url": "https://www.douyin.com/video/7"},
                    {"kind": "appmsg", "type": "33", "title": "店铺"}, {"kind": "appmsg", "type": "2000"}):
        msg = {"msg_type": 49, "content": "[文件]", "special": special}
        assert edge_text.message_text(msg) == old_text.message_text(msg), special


# ── stops, retries, a restart ─────────────────────────────────────────────

LOGIN = {"verdict": "login", "exit_code": 77, "message": "退出码 77（登录失效）"}


def test_a_stop_is_tried_again_after_an_hour_and_pauses_every_look_up_meanwhile(clock, tmp_path):
    b = make(clock, tmp_path)
    try:
        b.prm.register("wxid_creator02", "另一位达人", "测试达人")
        her(b, "老师这款能寄样吗")
        b.prm.handle({**b.msg("在吗", chat="wxid_creator02"), "sender_name": "另一位达人"})
        b.clock.now += SETTLE_SEC + 1
        for _ in range(2):
            b.finish(b.relay.next_job(0, ("prm",))["id"], draft())
        tick(b)
        answer_find(b, stopped={"XHS": LOGIN, "DY": {**LOGIN, "message": "前一个查询停下了，这个没有查"}})
        for _ in range(5):
            tick(b, 600)                                                    # (50 minutes: paused for everybody)
        assert len(finds(b)) == 1 and admin(b) == []
        tick(b, 900)
        assert len(finds(b)) == 2
        her(b, "在吗")                                                        # (a failed look-up never blocks a draft)
        assert [j for j in drafts(b) if j["status"] == "pending"]
    finally:
        stop(b)


def test_a_job_nobody_answers_is_cancelled_and_one_the_bot_cannot_read_is_tried_again(clock, tmp_path):
    b = make(clock, tmp_path)
    try:
        her(b, "老师这款能寄样吗")
        take_draft(b)
        tick(b)
        [first] = finds(b)
        tick(b, af.WAIT_SEC)
        assert b.relay.store.get(first["id"])["status"] == "cancelled"
        tick(b, af.RETRY_SEC)
        second = [f for f in finds(b) if f["id"] != first["id"]]
        assert len(second) == 1
        answer_find(b, text="not json")
        tick(b, af.RETRY_SEC + 1)
        assert len(finds(b)) == 3 and admin(b) == []
    finally:
        stop(b)


def test_a_restart_in_the_middle_still_takes_the_answer_once(clock, tmp_path):
    b = make(clock, tmp_path)
    try:
        her(b, "老师这款能寄样吗")
        take_draft(b)
        tick(b)
        b.prm.stop()
        b.prm = PrmService(b.prm._config, b.relay, store=b.prm.store, clock=b.clock, send=b._send,
                           send_file=b._send_file)
        answer_find(b, {"XHS": [frow(XHS_NO, "小美", uid=XHS_UID)]})
        tick(b)
        assert admin(b) == [ONE_LINE]
        b.prm.stop()
        b.prm = PrmService(b.prm._config, b.relay, store=b.prm.store, clock=b.clock, send=b._send,
                           send_file=b._send_file)
        tick(b, 3600)
        assert admin(b) == [ONE_LINE]
        assert admin_says(b, "是这个号 1").startswith("好的，记到小美的合作单上了")
    finally:
        stop(b)


def test_a_late_answer_of_an_earlier_job_counts_for_nothing(clock, tmp_path):
    b = make(clock, tmp_path)
    try:
        her(b, "老师这款能寄样吗")
        take_draft(b)
        tick(b)
        [first] = finds(b)
        tick(b, af.WAIT_SEC)                                                # (cancelled: no answer counts any more)
        b.prm.account_find.on_result({**b.relay.store.get(first["id"]), "status": "done",
                                      "result_text": json.dumps(answer_of({**first}, {"XHS": [frow(XHS_NO, "小美")]}))},
                                     first["meta"])
        tick(b)
        assert admin(b) == []
    finally:
        stop(b)


# ── masking, the log ──────────────────────────────────────────────────────

def test_no_full_account_in_the_admins_chat_the_deals_record_or_the_log(clock, tmp_path, caplog):
    caplog.set_level(logging.DEBUG)
    b = make(clock, tmp_path)
    try:
        asked_once(b, {"XHS": [frow(XHS_NO, "小美", uid=XHS_UID)], "DY": [frow(DY_NO, "小美", uid=DY_UID, platform="DY")]})
        admin_says(b, "是这个号 1")
        admin_says(b, "不是这个号 2")
        events = json.dumps(b.prm.store.events(deal(b)["id"], limit=None), ensure_ascii=False)
        for full in (XHS_NO, XHS_UID, DY_NO, DY_UID):
            assert all(full not in said for said in admin(b)), full
            assert full not in caplog.text and full not in events, full
        assert NAME not in "".join(r.getMessage() for r in caplog.records if "找平台号" in r.getMessage())
    finally:
        stop(b)


def test_a_purge_drops_what_is_kept_of_her(clock, tmp_path):
    b = make(clock, tmp_path)
    try:
        asked_once(b, {"XHS": [frow(XHS_NO, "小美")]})
        assert b.prm.account_find.purge(deal(b)["id"]) == 2
        assert b.prm.account_find.status()["questions"] == {}
    finally:
        stop(b)


# ── the worker: `jst find` without the model (the real worker against the fake ``node``) ──────────────────────────

from test_prm_worker import bot as worker_bot, run_one, settings, worker, workspace  # noqa: E402,F401
from test_prm_worker import creator_says  # noqa: E402
from test_prm_platform_worker import fake_claude, node  # noqa: E402,F401

from platform_fakes import JST_SHOP_XHS, JST_UID, XHS_ITEM, XHS_SKU, catalog, jst_preview, rule  # noqa: E402


@pytest.fixture
def mac_bot(worker_bot):
    """test_prm_worker's bot (the real relay over HTTP and the PRM service) with this feature on."""
    worker_bot.prm.account_find.on = True
    return worker_bot


@pytest.fixture
def jst(mac_bot, fake_claude, node, tmp_path, workspace):            # noqa: F811
    s = settings(mac_bot, fake_claude, tmp_path, prm_workspace=str(workspace),
                 **node.settings(jst_expect_uid=JST_UID, jst_shops={"xhs": JST_SHOP_XHS}, jst_logistics=["SF"]))
    return types.SimpleNamespace(settings=s, node=node, claude=fake_claude, home=tmp_path / "home")


def find_out(platform, rows, stopped=None):
    """`jst find`'s stdout (jushuitan-engineering src/commands/daren.mjs ``find``)."""
    return {"platform": platform, "total": len(rows), "pagesRead": 1, "hasNext": False, "stopped": stopped,
            "rows": rows}


def look_up(prm):
    """A draft job of hers noted her deal; the sweep queues the look-up: its job id."""
    deal_id = prm.store.deal_of(prm.store.party_by_wxid(CREATOR)["id"])["id"]
    prm.account_find.job_meta({"deal_id": deal_id})
    return prm.account_find.sweep()


def test_the_worker_carries_the_bots_key(worker):  # noqa: F811
    assert worker.ACCOUNT_FIND_KEY == af.META


def test_a_look_up_runs_jst_find_on_both_platforms_under_the_lock_without_the_model(worker, mac_bot, jst,  # noqa: F811
                                                                                      monkeypatch):
    monkeypatch.setattr(worker.platforms, "FIND_GAP_SEC", 0.3)
    jst.node.rules([rule(["find", "--platform=XHS"], find_out("XHS", [frow(XHS_NO, "小美", uid=XHS_UID),
                                                                     frow("xm_partial", "小美美"),
                                                                     frow("xm_spaced", "小美 穿搭")])),
                    rule(["find", "--platform=DY"], find_out("DY", [frow("dy_partial", "我是小美", platform="DY")]))])
    job_id = look_up(mac_bot.prm)
    run_one(worker, mac_bot, jst.settings)
    assert jst.claude.calls() == []                                              # no model
    calls = jst.node.calls()
    assert [c["argv"] for c in calls] == [
        ["bin/jst.mjs", "find", "--platform=XHS", "--query=小美", "--page=1", "--pages=1", f"--expect-uid={JST_UID}"],
        ["bin/jst.mjs", "find", "--platform=DY", "--query=小美", "--page=1", "--pages=1", f"--expect-uid={JST_UID}"]]
    assert calls[1]["at"] - calls[0]["at"] >= 0.3                                # (the pause between two)
    assert (jst.home / "platform" / "cli.lock").exists()                         # (under the platform CLI lock)
    answer = json.loads(mac_bot.relay.store.get(job_id)["result_text"])
    [xhs, dy] = answer["searches"]
    assert xhs["candidates"] == [{"platform": "XHS", "account": XHS_NO, "uid": XHS_UID, "nickname": "小美",
                                  "fans": 12345, "level": 3, "band": "5w-10w", "added": False}]
    assert (xhs["rows"], dy["rows"], dy["candidates"], dy["stopped"]) == (3, 1, [], None)
    text = json.dumps(answer, ensure_ascii=False)
    for kept_out in ("广东", "女性", "帽子", "xm_partial", "xm_spaced", "dy_partial"):
        assert kept_out not in text, kept_out
    assert mac_bot.prm.account_find.status()["questions"] == {1: "open"}


@pytest.mark.parametrize("code, verdict", [(77, "login"), (76, "wall"), (79, "wrong_account")])
def test_a_stop_on_the_first_platform_leaves_the_second_not_run(worker, mac_bot, jst, code, verdict):  # noqa: F811
    jst.node.rules([rule(["find"], stderr="[TAG] 那一行\n", exit=code)])
    job_id = look_up(mac_bot.prm)
    run_one(worker, mac_bot, jst.settings)
    assert len(jst.node.calls()) == 1
    answer = json.loads(mac_bot.relay.store.get(job_id)["result_text"])
    assert [s["stopped"]["verdict"] for s in answer["searches"]] == [verdict, verdict]
    assert answer["searches"][1]["stopped"]["message"].startswith("前一个查询停下了，这个没有查")
    assert mac_bot.prm.account_find.status()["pause"] > time.time() + 3000      # (every look-up waits an hour)


def test_a_worker_without_the_jushuitan_cli_says_so(worker, mac_bot, fake_claude, tmp_path, workspace):  # noqa: F811
    s = settings(mac_bot, fake_claude, tmp_path, prm_workspace=str(workspace))
    job_id = look_up(mac_bot.prm)
    run_one(worker, mac_bot, s)
    answer = json.loads(mac_bot.relay.store.get(job_id)["result_text"])
    assert answer["searches"][0]["stopped"]["verdict"] == "unavailable"
    assert worker.account_find_check_line(s).startswith("account find (PRM_ACCOUNT_FIND, `jst find`): no")


def test_the_check_line_says_whether_jst_find_can_be_called(worker, jst):  # noqa: F811
    line = worker.account_find_check_line(jst.settings)
    assert line.startswith("account find (PRM_ACCOUNT_FIND, `jst find`): yes (") and "WARNING" not in line
    loose = {**jst.settings, "platforms": {k: v for k, v in jst.settings["platforms"].items() if k != "jst_expect_uid"}}
    assert "WARNING: no jst_expect_uid" in worker.account_find_check_line(loose)


READING_CLAUDE = textwrap.dedent("""\
    import json, os, re, sys
    args = sys.argv[1:]
    prompt = json.loads(sys.stdin.readline())["message"]["content"]
    with open(os.environ["FAKE_CLAUDE_LOG"], "a", encoding="utf-8") as f:
        f.write(json.dumps({"args": args, "prompt": prompt}) + "\\n")
    draft = {"intent": "要寄样", "slots": {}, "stage_proposal": "agreed", "message_kind": "money",
             "reply_draft": "好的老师，这就给您建寄样单", "attachments_to_send": [], "needs_attention": False,
             "reason": "kb/合作政策.md"}
    # (what the model reads off the prompt: her account and UID on the deal's line)
    m = re.search(r"运营确认过是她的）：小红书号 ([0-9A-Za-z_.-]+)（UID ([0-9A-Za-z_-]+)）", prompt)
    if m:
        draft["platform_action"] = {"action": "jst.sample_order", "shop": "xhs",
                                    "items": [{"item_id": os.environ["ITEM"], "skus": [{"sku_id": os.environ["SKU"],
                                                                                      "qty": 1}]}],
                                    "creator_platform": "xhs", "creator_uid": m.group(2)}
    print(json.dumps({"type": "result", "result": json.dumps(draft, ensure_ascii=False), "structured_output": draft,
                      "is_error": False, "total_cost_usd": 0.01, "permission_denials": []}, ensure_ascii=False))
""")


def test_after_the_yes_her_sample_orders_preview_is_given_her_account_and_uid(worker, mac_bot, node, tmp_path,  # noqa: F811
                                                                              workspace, monkeypatch):
    """End to end: the look-up finds her, the admin says 「是这个号 1」, she asks for samples: the draft job's prompt
    has her account and UID, the model puts the UID into the jst.sample_order, the worker's preview hands it to
    `jst sample-create` (the order file's daren)."""
    script = tmp_path / "claude-reading"
    script.write_text(f"#!{sys.executable}\n" + READING_CLAUDE, encoding="utf-8")
    script.chmod(0o755)
    monkeypatch.setenv("FAKE_CLAUDE_LOG", str(tmp_path / "reading.jsonl"))
    monkeypatch.setenv("ITEM", XHS_ITEM)
    monkeypatch.setenv("SKU", XHS_SKU)
    monkeypatch.setattr(worker.platforms, "FIND_GAP_SEC", 0)
    (workspace / "kb" / "products.json").write_text(json.dumps(catalog(), ensure_ascii=False), encoding="utf-8")
    s = settings(mac_bot, types.SimpleNamespace(path=str(script)), tmp_path, prm_workspace=str(workspace),
                 **node.settings(jst_expect_uid=JST_UID, jst_shops={"xhs": JST_SHOP_XHS}, jst_logistics=["SF"]))
    node.rules([rule(["find", "--platform=XHS"], find_out("XHS", [frow(XHS_NO, "小美", uid=XHS_UID)])),
                rule(["find", "--platform=DY"], find_out("DY", [])),
                rule(["sample-create"], jst_preview(), execute=False)])
    look_up(mac_bot.prm)
    run_one(worker, mac_bot, s)
    assert mac_bot.prm.account_find.admin_yes(1).startswith("好的，记到小美的合作单上了")
    creator_says(mac_bot, "老师那给我寄一顶吧")
    run_one(worker, mac_bot, s)
    [call] = [json.loads(line) for line in (tmp_path / "reading.jsonl").read_text(encoding="utf-8").splitlines()]
    assert (f"合作单上记着她的平台号（机器人在聚水潭里按她的名字找到、运营确认过是她的）：小红书号 {XHS_NO}（UID {XHS_UID}）。"
            in call["prompt"])
    [create] = [c for c in node.calls() if "sample-create" in c["argv"]]
    assert "--execute" not in create["argv"]
    assert create["spec"]["daren"] == {"platform": "XHS", "uid": XHS_UID}
    [packet] = mac_bot.prm.store.packets()
    assert packet["platform"]["action"]["creator_uid"] == XHS_UID


def prompt_of(worker, meta):  # noqa: F811
    job = {"id": 1, "text": "老师能寄样吗", "meta": {"party_id": 1, "deal_id": 1, "name": "小美", **meta}}
    return worker.prm_prompt(job, 1, "小美", "deals/1.md", [], [])


def test_the_prompt_lines_and_without_the_key_the_prompt_as_before(worker):  # noqa: F811
    plain = prompt_of(worker, {})
    for odd in ({af.META: {}}, {af.META: None}, {af.META: "x"}, {af.META: {"found": "x"}},
                {af.META: {"found": [{"kind": "xhs", "no": "bad id!"}]}}, {af.META: {"wanted": "yes"}},
                {af.META: {"wanted": True}, "opening": {"by": "console"}}):
        expected = prompt_of(worker, {k: v for k, v in odd.items() if k != af.META})
        assert prompt_of(worker, odd) == expected, odd
    assert prompt_of(worker, {"opening": {"by": "console"}}) != plain                 # (the 开场白's own lines)
    found = prompt_of(worker, {af.META: {"found": [{"kind": "xhs", "no": XHS_NO, "uid": XHS_UID},
                                                   {"kind": "douyin", "no": DY_NO, "uid": ""}]}})
    line = worker.ACCOUNT_FOUND_LINE.format(accounts=f"小红书号 {XHS_NO}（UID {XHS_UID}）；抖音号 {DY_NO}")
    assert found.replace(line + "\n", "") == plain and line in found
    typed = prompt_of(worker, {af.META: {"typed": [{"kind": "uid", "no": DY_UID}]}})
    assert worker.ACCOUNT_TYPED_LINE.format(accounts=f"抖音 UID {DY_UID}") in typed
    wanted = prompt_of(worker, {af.META: {"wanted": True}})
    assert wanted.replace(worker.ACCOUNT_WANTED_LINE + "\n", "") == plain
    for said in ("老师", "您", "不用感叹号", "开场白里不问", "寄样、口令"):
        assert said in worker.ACCOUNT_WANTED_LINE
    assert wanted.index(worker.ACCOUNT_WANTED_LINE) < wanted.index("<creator_message>")


def test_the_worker_part_runs_on_the_system_python(tmp_path):
    python = "/usr/bin/python3"
    if not os.path.exists(python):
        pytest.skip("no system python3")
    (tmp_path / "jst" / "bin").mkdir(parents=True)
    (tmp_path / "jst" / "bin" / "jst.mjs").write_text(
        "import json, sys\n"
        "assert '--query=Ｘｉａｏ Mei' in sys.argv, sys.argv\n"
        "rows = [{'platformNo': 'xm_test_0427', 'uid': '5f0a1b2c3d4e5f6a7b8c9d0e', 'nickName': 'xiaomei', 'fansNum': 9,\n"
        "         'level': 1, 'liveAvg': {'label': '1w-5w'}, 'region': 'x'}, {'platformNo': 'xm_2', 'nickName': 'xiaomei2'}]\n"
        "print(json.dumps({'rows': rows if '--platform=XHS' in sys.argv else [], 'stopped': None}))\n",
        encoding="utf-8")
    script = tmp_path / "smoke.py"
    script.write_text(
        "import importlib.util, json, sys\n"
        f"spec = importlib.util.spec_from_file_location('w', {str(ROOT / 'tools/claude_relay/worker.py')!r})\n"
        "w = importlib.util.module_from_spec(spec); spec.loader.exec_module(w)\n"
        "w.platforms.FIND_GAP_SEC = 0\n"
        "class Client:\n"
        "    def heartbeat(self, job_id, progress=None):\n"
        "        return {'cancel': False}\n"
        f"settings = {{'platforms': {{'jst': {str(tmp_path / 'jst')!r}, 'node_bin': sys.executable}}}}\n"
        "searches = [{'platform': p, 'query': 'Ｘｉａｏ Mei', 'by': 'name'} for p in ('XHS', 'DY')]\n"
        "job = {'id': 8, 'kind': 'prm', 'meta': {'op': 'account_find', 'searches': searches}}\n"
        "out = w.do_job(settings, job, Client(), w.Stopper(), ('prm',))\n"
        "answer = json.loads(out['text'])\n"
        "assert out['ok'] and [len(s['candidates']) for s in answer['searches']] == [1, 0], out\n"
        "assert answer['searches'][0]['candidates'][0]['band'] == '1w-5w' and 'region' not in out['text'], out\n"
        "checked = w.platforms.check_find_result(answer, searches)\n"
        "assert checked['searches'][0]['candidates'][0]['account'] == 'xm_test_0427', checked\n"
        "lines = w.account_find_lines({'account_find': {'found': [{'kind': 'xhs', 'no': 'xm_test_0427', 'uid': 'u1234'}]}})\n"
        "assert len(lines) == 1 and 'xm_test_0427（UID u1234）' in lines[0], lines\n"
        "assert w.account_find_lines({'account_find': {'wanted': True}, 'opening': {}}) == []\n"
        "print('ok', sys.version_info[:2])\n", encoding="utf-8")
    env = {"PATH": os.environ.get("PATH", ""), "HOME": str(tmp_path), "CLAUDE_RELAY_HOME": str(tmp_path / "home")}
    run = subprocess.run([python, "-I", str(script)], capture_output=True, text=True, timeout=60, cwd=tmp_path, env=env)
    assert run.returncode == 0, run.stderr
    assert run.stdout.startswith("ok")
