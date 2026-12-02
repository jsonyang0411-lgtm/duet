"""主页链接里的编号认号 (2026-12-02; part of PRM_ACCOUNT_FIND: src/prm/account_find.py, src/edge/profile_links.py; the
short links: PRM_LINK_RESOLVE, src/prm/link_resolve.py).

The owner's case (2026-12-02; every name, id and number here is made up): an agency's operator shared a creator's
小红书 profile in a private chat; 聚水潭's search by the NAME in its title found five same-name accounts (three 小红书,
two 抖音) and the bot asked "which one is HERS"; the owner opened the profile by hand to compare the 小红书号.  The link's
address carries the profile's user id, and 聚水潭's ``uid`` of a 小红书 row is that id (the fakes of
tests/test_prm_account_find.py write it so: ``XHS_UID``).

A: the id picks the candidate (no switch: PRM_ACCOUNT_FIND on); D: every question ends with one line saying the figures
are 聚水潭's; E: a question whose name came from a profile link offers the 「她介绍的别的达人」 answer; C: a 小红书 mini
program card that is a profile is told as one (a display fix with no switch; an unrecognised one stays byte for byte as
at 73bfe31, read from git); B: a 小红书 short link asked where it goes (PRM_LINK_RESOLVE), against a local http.server
standing in for the short-link host (the resolver's ``base``: never a real request).

The relay and the PRM service are real (test_prm's Bot), the worker's answers written by hand as in
tests/test_prm_account_find.py.
"""

import http.server
import json
import logging
import re
import subprocess
import sys
import threading
import time
import types
import urllib.request
from pathlib import Path

import pytest

from test_prm import ADMIN, CREATOR, draft
from test_prm_account_find import (admin, admin_says, answer_find, clock, deal, drafts, finds, frow, her,  # noqa: F401
                                   link_msg, make, stop, take_draft, tick)

from src.edge import profile_links
from src.edge import text as edge_text
from src.prm import account_find as af
from src.prm import card_waybill, link_resolve
from src.wechat import chat_record

ROOT = Path(__file__).resolve().parents[1]
LINK_ID = "65a1b2c3d4e5f60718293a4b"            # the profile's user id (made up)
OTHER_A, OTHER_B = "65a1b2c3d4e5f60718293a4c", "5e9f8d7c6b5a493827161504"   # same-name strangers (made up)
XHS_NO, XHS_A, XHS_B = "mm_test_1202", "mm_other_1", "mm_other_2"
DY_A, DY_B = "dy_mm_0001", "dy_mm_0002"
PROFILE_URL = f"https://www.xiaohongshu.com/user/profile/{LINK_ID}?xhsshare=WeixinSession&appuid=abc"
SHORT_URL = "http://xhslink.com/m/AbCdEf123"
TITLE = "美美子的小红书主页"
FANS_NOTE = "粉丝数和等级是聚水潭库里记的，可能和主页上现在显示的不一样"


def five():
    """The owner's case: three 小红书 accounts and two 抖音 accounts of one nickname; the first 小红书 one is the profile."""
    return {"XHS": [frow(XHS_NO, "美美子", uid=LINK_ID, fans=96000), frow(XHS_A, "美美子", uid=OTHER_A, fans=500),
                    frow(XHS_B, "美美子", uid=OTHER_B, fans=300)],
            "DY": [frow(DY_A, "美美子", platform="DY"), frow(DY_B, "美美子", platform="DY", fans=800, level=1)]}


def ask_by(b, msg, rows, *, first_draft=True):
    """Her message, its draft, the look-up queued and answered with ``rows``, the admin's lines sent: those lines."""
    b.prm.handle(msg)
    if first_draft:
        take_draft(b)
    tick(b)
    answer_find(b, rows)
    before = len(admin(b))
    tick(b)
    return admin(b)[before:]


OWNER_QUESTION = (
    "小美的平台号机器人还不知道：她分享的主页「美美子」就是聚水潭里的这个号（主页链接里的编号对上了）：\n"
    "· 1：小红书「美美子」，号 …1202，UID …3a4b，粉丝 9.6万，LV3，直播场均 5w-10w，还没加进我的达人\n"
    "同名的抖音号还有 2 个（链接证明不了，只是同名）：\n"
    "· 2：抖音「美美子」，号 …0001，粉丝 1.2万，LV3，近 30 天销售额 5w-10w，还没加进我的达人\n"
    "· 3：抖音「美美子」，号 …0002，粉丝 800，LV1，近 30 天销售额 5w-10w，还没加进我的达人\n"
    "是她自己的号就回「是这个号 1」：记到她的合作单上\n"
    "主页是她介绍的别的达人、不是她自己的号：回「不是这个号 1 2 3」，以后不再问这几个号\n"
    + FANS_NOTE)


# ── A: the link's id picks the candidate ──────────────────────────────────

def test_the_owners_case_the_profile_is_named_the_same_name_strangers_are_never_asked_about(clock, tmp_path):
    b = make(clock, tmp_path)
    try:
        said = ask_by(b, link_msg(b, TITLE, PROFILE_URL), five())
        assert said == [OWNER_QUESTION]
        entry = b.prm.account_find._entry(deal(b)["id"])
        assert entry["names"][0]["id"] == LINK_ID
        assert set(entry["asked"]) == {f"XHS:{XHS_NO}", f"DY:{DY_A}", f"DY:{DY_B}"}   # (the strangers: never kept)
        assert "no" not in entry
        assert b.prm.account_find.status()["questions"] == {1: "open", 2: "open", 3: "open"}
        assert admin_says(b, "是这个号 1").startswith("好的，记到小美的合作单上了：小红书号 …1202（UID …3a4b）")
        [link] = b.prm.store.creator_links(b.prm.store.party_by_wxid(CREATOR)["id"])
        assert (link["platform"], link["account"], link["uid"]) == ("xhs", XHS_NO, LINK_ID)
        [event] = b.prm.store.events(deal(b)["id"], limit=None, kinds=(af.EVENT,))
        assert event["detail"]["link"] is True and LINK_ID not in json.dumps(event)
        assert [c for c, _ in b.texts if c != ADMIN] == []                   # (nothing to her: the bot never links)
    finally:
        stop(b)


def test_the_profile_of_a_creator_she_introduces_is_refused_whole(clock, tmp_path):
    b = make(clock, tmp_path)
    try:
        ask_by(b, link_msg(b, TITLE, PROFILE_URL), five())
        assert admin_says(b, "不是这个号 1 2 3") == "好的：1、2、3 不是她的号，以后不再问这几个号"
        assert b.prm.store.creator_links(b.prm.store.party_by_wxid(CREATOR)["id"]) == []
        her(b, "那寄两顶吧")
        [job] = [j for j in drafts(b) if j["status"] == "pending"]
        assert job["meta"][af.META] == {"wanted": True}                      # (every one refused: she is asked)
    finally:
        stop(b)


def test_the_uid_is_compared_whatever_its_case(clock, tmp_path):
    b = make(clock, tmp_path)
    try:
        rows = five()
        rows["XHS"][0] = frow(XHS_NO, "美美子", uid=LINK_ID.upper(), fans=96000)
        said = ask_by(b, link_msg(b, TITLE, PROFILE_URL.replace(LINK_ID, LINK_ID.upper())), rows)
        assert said[0].startswith("小美的平台号机器人还不知道：她分享的主页「美美子」就是聚水潭里的这个号")
        assert "· 1：小红书「美美子」，号 …1202" in said[0] and XHS_A[-4:] not in said[0]
    finally:
        stop(b)


def test_none_of_them_the_profile_the_same_name_strangers_count_as_not_found(clock, tmp_path):
    """Every 小红书 candidate's UID has the id's shape and none is the link's: none is asked about; with no 抖音 one either,
    nothing was found: no question, her next draft asks her (as for nothing found)."""
    b = make(clock, tmp_path)
    try:
        rows = {"XHS": [frow(XHS_A, "美美子", uid=OTHER_A), frow(XHS_B, "美美子", uid=OTHER_B)]}
        assert ask_by(b, link_msg(b, TITLE, PROFILE_URL), rows) == []
        entry = b.prm.account_find._entry(deal(b)["id"])
        assert not entry.get("asked") and not entry.get("no")
        her(b, "那寄两顶吧")
        [job] = [j for j in drafts(b) if j["status"] == "pending"]
        assert job["meta"][af.META] == {"wanted": True}
    finally:
        stop(b)


def test_none_of_them_the_profile_its_douyin_namesakes_are_still_asked_with_the_introduced_answer(clock, tmp_path):
    b = make(clock, tmp_path)
    try:
        rows = {"XHS": [frow(XHS_A, "美美子", uid=OTHER_A)], "DY": [frow(DY_A, "美美子", platform="DY")]}
        said = ask_by(b, link_msg(b, TITLE, PROFILE_URL), rows)
        assert said == [
            "小美的平台号机器人还不知道：按她分享的主页的名字「美美子」在聚水潭里找到 1 个号，是她的吗？\n"
            "· 1：抖音「美美子」，号 …0001，粉丝 1.2万，LV3，近 30 天销售额 5w-10w，还没加进我的达人\n"
            "是她自己的号就回「是这个号 1」：记到她的合作单上，以后寄样单、口令直接用\n"
            "不是她自己的号（主页是她介绍的别的达人，或者只是同名）就回「不是这个号 1」：以后不再问这个号\n"
            + FANS_NOTE]
    finally:
        stop(b)


def test_a_namesake_without_a_uid_of_the_ids_shape_leaves_every_one_asked_about(clock, tmp_path):
    """One 小红书 candidate has no UID (or one of another shape): the link proves nothing of it: all asked, as today."""
    b = make(clock, tmp_path)
    try:
        rows = {"XHS": [frow(XHS_A, "美美子", uid=OTHER_A), frow(XHS_B, "美美子")]}
        [said] = ask_by(b, link_msg(b, TITLE, PROFILE_URL), rows)
        assert said == (
            "小美的平台号机器人还不知道：按她分享的主页的名字「美美子」在聚水潭里找到 2 个号，哪个是她的？\n"
            "· 1：小红书「美美子」，号 …er_1，UID …3a4c，粉丝 1.2万，LV3，直播场均 5w-10w，还没加进我的达人\n"
            "· 2：小红书「美美子」，号 …er_2，粉丝 1.2万，LV3，直播场均 5w-10w，还没加进我的达人\n"
            "是她自己的号就回「是这个号 编号」，比如「是这个号 1」：记到她的合作单上（两个平台的号都是她的就分开回）\n"
            "都不是她自己的号（主页是她介绍的别的达人，或者只是同名）就回「不是这个号 1 2」：以后不再问这几个号\n"
            + FANS_NOTE)
    finally:
        stop(b)


def test_a_search_by_her_other_name_marks_the_links_account_first_and_leaves_nobody_out(clock, tmp_path):
    """Her group's name for her is searched first: the link's account is listed first and said to be the profile; the
    other same-name 小红书 account stays (the link may be unrelated to that name)."""
    b = make(clock, tmp_path, prm_friend_add_brand="测试品牌")
    try:
        party = b.prm.store.party_by_wxid(CREATOR)
        b.prm.store.add_boss_group("400000001@chatroom", name="测试品牌 x 小美呀", found_at=clock.now, state="linked",
                                   members=[{"wxid": CREATOR, "name": "小美"}], boss=[])
        b.prm.store.update_boss_group("400000001@chatroom", clock.now, party_id=party["id"], deal_id=deal(b)["id"])
        rows = {"XHS": [frow(XHS_A, "小美呀", uid=OTHER_A), frow(XHS_NO, "小美呀", uid=LINK_ID, fans=96000)],
                "DY": [frow(DY_A, "小美呀", platform="DY")]}
        [said] = ask_by(b, link_msg(b, TITLE, PROFILE_URL), rows)
        assert said == (
            "小美（群「测试品牌 x 小美呀」）的平台号机器人还不知道：按群名里她的名字「小美呀」在聚水潭里找到 3 个号，"
            "这个号就是她分享的主页（主页链接里的编号对上了）：\n"
            "· 1：小红书「小美呀」，号 …1202，UID …3a4b，粉丝 9.6万，LV3，直播场均 5w-10w，还没加进我的达人\n"
            "同名的号还有 2 个（链接证明不了，只是同名）：\n"
            "· 2：小红书「小美呀」，号 …er_1，UID …3a4c，粉丝 1.2万，LV3，直播场均 5w-10w，还没加进我的达人\n"
            "· 3：抖音「小美呀」，号 …0001，粉丝 1.2万，LV3，近 30 天销售额 5w-10w，还没加进我的达人\n"
            "是她自己的号就回「是这个号 1」：记到她的合作单上\n"
            "主页是她介绍的别的达人、不是她自己的号：回「不是这个号 1 2 3」，以后不再问这几个号\n"
            + FANS_NOTE)
    finally:
        stop(b)


def test_a_full_profile_address_pasted_in_her_words_marks_the_account_found_by_her_wechat_name(clock, tmp_path):
    b = make(clock, tmp_path)
    try:
        rows = {"XHS": [frow(XHS_A, "小美", uid=OTHER_A), frow(XHS_NO, "小美", uid=LINK_ID)]}
        [said] = ask_by(b, b.msg(f"这是我的主页 {PROFILE_URL} 看看能合作吗"), rows)
        assert said.startswith("小美的平台号机器人还不知道：按她的微信名「小美」在聚水潭里找到 2 个号，"
                               "这个号就是她分享的主页（主页链接里的编号对上了）：\n· 1：小红书「小美」，号 …1202")
        assert "同名的小红书号还有 1 个（链接证明不了，只是同名）：\n· 2：" in said
        assert said.endswith(FANS_NOTE)
        entry = b.prm.account_find._entry(deal(b)["id"])
        assert [i["id"] for i in entry["ids"]] == [LINK_ID] and entry["names"] == []
    finally:
        stop(b)


def test_a_question_by_her_wechat_name_without_a_link_is_as_before_with_the_fans_line(clock, tmp_path):
    b = make(clock, tmp_path)
    try:
        [said] = ask_by(b, b.msg("老师这款能寄样吗"), {"XHS": [frow(XHS_NO, "小美", uid=LINK_ID)]})
        assert said.split("\n")[2:] == ["是她的号就回「是这个号 1」：记到她的合作单上，以后寄样单、口令直接用",
                                        "不是就回「不是这个号 1」：以后不再问这个号", FANS_NOTE]
    finally:
        stop(b)


def test_a_typed_account_question_ends_with_the_fans_line_too(clock, tmp_path):
    b = make(clock, tmp_path)
    try:
        [said] = ask_by(b, b.msg(f"我的小红书号 {XHS_NO}"), {"XHS": [frow(XHS_NO, "别人")]})
        assert said.startswith("小美在聊天里打了小红书号 …1202（还没核实）") and said.endswith("\n" + FANS_NOTE)
        assert said.count(FANS_NOTE) == 1
    finally:
        stop(b)


def test_a_short_link_without_an_id_offers_the_introduced_answer(clock, tmp_path):
    """E: a short link (no id: PRM_LINK_RESOLVE off): the name is its title's, nothing is set aside, and the answers say
    the profile may be another creator she introduces."""
    b = make(clock, tmp_path)
    try:
        assert b.prm.account_find.resolver is None
        [said] = ask_by(b, link_msg(b, TITLE, SHORT_URL), {"XHS": [frow(XHS_NO, "美美子", uid=LINK_ID)]})
        assert said == (
            "小美的平台号机器人还不知道：按她分享的主页的名字「美美子」在聚水潭里找到 1 个号，是她的吗？\n"
            "· 1：小红书「美美子」，号 …1202，UID …3a4b，粉丝 1.2万，LV3，直播场均 5w-10w，还没加进我的达人\n"
            "是她自己的号就回「是这个号 1」：记到她的合作单上，以后寄样单、口令直接用\n"
            "不是她自己的号（主页是她介绍的别的达人，或者只是同名）就回「不是这个号 1」：以后不再问这个号\n"
            + FANS_NOTE)
    finally:
        stop(b)


def test_owner_facing_texts_are_plain_chinese_and_show_numbers_by_their_last_four(clock, tmp_path, caplog):
    caplog.set_level(logging.DEBUG)
    b = make(clock, tmp_path)
    try:
        [said] = ask_by(b, link_msg(b, TITLE, PROFILE_URL), five())
        assert "！" not in said and "!" not in said
        for text in (af.HEAD_LINK, af.HEAD_LINK_OTHER, af.OTHERS_HEAD, af.YES_LINK, af.NO_LINK, af.FANS_NOTE,
                     af.YES_ONE_SHARED, af.NO_ONE_SHARED, af.YES_MANY_SHARED, af.NO_MANY_SHARED):
            words = re.sub(r"\{[a-z]+\}", "", text)
            assert "！" not in words and not re.search(r"[A-Za-z]", words), text
        everything = said + caplog.text + json.dumps(b.prm.store.events(deal(b)["id"], limit=None), ensure_ascii=False)
        for full in (XHS_NO, XHS_A, XHS_B, DY_A, DY_B, LINK_ID, OTHER_A, OTHER_B):
            assert full not in said, full
        for gone in ("xiaohongshu.com", LINK_ID):
            assert gone not in caplog.text, gone
        mine = "".join(r.getMessage() for r in caplog.records if r.name in ("src.prm.account_find",
                                                                             "src.prm.link_resolve"))
        assert "美美子" not in mine and "小美" not in mine
        assert "xiaohongshu" not in everything
    finally:
        stop(b)


# ── C: a 小红书 mini program card that is a profile ──────────────────────────

def mini(title, *, app="小红书", texts=None, url="", kind="33"):
    """A mini program card as the WCDB backend standardizes it (``special.card``: src/wechat/cards.py ``info``)."""
    card = {**({"app": app} if app else {}), "texts": dict(texts or {})}
    return {"kind": "appmsg", "type": kind, "title": title, **({"url": url} if url else {}), "card": card}


SHAPES = [   # invented but plausible: (texts, url) of a 小红书 profile card
    ({"sourcedisplayname": "小红书", "weappinfo/pagepath": f"pages/user/user.html?id={LINK_ID}&xhsshare=WeixinSession",
      "weappinfo/username": "gh_0000000000@app"}, ""),
    ({"weappinfo/appname": "小红书", "weappinfo/pagepath": f"pages/main/profile/index?userId={LINK_ID.upper()}&s=1"},
     ""),
    ({"weappinfo/pagepath": "pages/webview/index?url=" + urllib.request.quote(PROFILE_URL, safe="")}, ""),
    ({"weappinfo/pagepath": "pages/main/home/index?redirect="
      + urllib.request.quote(f"/pages/user/user?id={LINK_ID}", safe="")}, ""),
    ({"weappinfo/pagepath": urllib.request.quote(f"pages/user_profile/index?user_id={LINK_ID}", safe="")}, ""),
    ({"weappinfo/pagepath": "pages/main/home/index"}, PROFILE_URL),
    ({"weappinfo/pagepath": f"/user/profile/{LINK_ID}"}, "https://mp.weixin.qq.com/mp/waerrpage?appid=wx1&type=upgrade"),
]


@pytest.mark.parametrize("texts, url", SHAPES)
def test_a_xiaohongshu_profile_card_is_told_as_a_profile_never_its_page_path(texts, url):
    special = mini(TITLE, texts=texts, url=url, app="小红书" if "appname" not in json.dumps(texts) else "")
    msg = {"msg_type": 49, "content": "[文件]", "special": special}
    profile = edge_text.profile_of(msg)
    assert profile == {"platform": "xhs", "title": TITLE, "short": False, "id": LINK_ID, "mini": True}
    assert edge_text.message_text(msg) == "[小程序：小红书主页「美美子的小红书主页」]"
    assert card_waybill.head(msg, edge_text.message_text(msg)) == "[小程序：小红书主页「美美子的小红书主页」]"


@pytest.mark.parametrize("special", [
    mini(TITLE, texts={"weappinfo/pagepath": f"pages/main/note/index?noteId={LINK_ID}"}),           # (a note)
    mini(TITLE, texts={"weappinfo/pagepath": f"pages/user/user?noteId={LINK_ID}"}),
    mini(TITLE, texts={"weappinfo/pagepath": f"pages/explore/user?id={LINK_ID}"}),
    mini(TITLE, app="某某商城", texts={"weappinfo/pagepath": f"pages/user/user?id={LINK_ID}"}),       # (not 小红书's)
    mini(TITLE, app="", texts={"weappinfo/pagepath": f"pages/user/user?id={LINK_ID}"}, url=PROFILE_URL),
    mini(TITLE, texts={"weappinfo/pagepath": "pages/user/user?id=abc"}),                             # (no id)
    mini(TITLE, texts={"weappinfo/pagepath": f"pages/user/user?id={LINK_ID}"},
         url=f"https://www.xiaohongshu.com/user/profile/{OTHER_A}"),                                   # (two ids)
    mini(TITLE, texts={"weappinfo/pagepath": "pages/webview/index?url="
                       + urllib.request.quote(f"https://example.com/user/profile/{LINK_ID}", safe="")}),
    mini(TITLE, texts={"des": f"pages/user/user?id={LINK_ID}"}),                                    # (not a path)
    mini(TITLE, texts={"weappinfo/pagepath": f"pages/user/user?id={LINK_ID}"}, kind="5"),           # (no card kind)
])
def test_any_other_card_is_no_profile(special):
    msg = {"msg_type": 49, "content": "[文件]", "special": special}
    assert edge_text.profile_of(msg) is None


def _old(path: str, name: str, package: str):
    """A module of 73bfe31 (git) whose relative imports are ``package``'s, or None when git cannot give it."""
    try:
        source = subprocess.run(["git", "show", f"73bfe31:{path}"], cwd=ROOT, capture_output=True, text=True,
                                timeout=30, check=True).stdout
    except (OSError, subprocess.SubprocessError):
        return None
    module = types.ModuleType(name)
    module.__package__ = package
    exec(compile(source, path, "exec"), module.__dict__)
    return module


UNRECOGNISED = [
    {"kind": "appmsg", "type": "33", "title": "店铺"},
    mini("您的好友分享了一条快递信息", app="顺丰速运+", texts={"weappinfo/pagepath": "pages/waybill/detail?no=SF1234567890123"},
         url="https://mp.weixin.qq.com/mp/waerrpage?appid=wx1&type=upgrade"),
    mini(TITLE, texts={"weappinfo/pagepath": f"pages/main/note/index?noteId={LINK_ID}"}, url=PROFILE_URL.replace(
        "user/profile", "discovery/item")),
    mini(TITLE, app="", texts={"weappinfo/pagepath": f"pages/user/user?id={LINK_ID}"}, url=PROFILE_URL),
    mini(TITLE, app="某某商城", texts={"weappinfo/pagepath": f"pages/user/user?id={LINK_ID}"}, kind="36"),
    {"kind": "appmsg", "type": "33", "title": "美美子", "url": PROFILE_URL},                          # (no card at all)
    mini("", texts={}, kind="36"),
]


def test_an_unrecognised_mini_program_card_is_byte_identical_to_73bfe31():
    """The display fix changes only what it recognises: every other mini program card's line, its card line
    (PRM_CARD_WAYBILL's ``head``) and ``profile_of`` are what 73bfe31 gave (its modules read from git; skipped when git
    cannot give them)."""
    old_links = _old("src/edge/profile_links.py", "old_profile_links", "")
    if old_links is None:
        pytest.skip("git cannot give 73bfe31's modules")
    package = types.ModuleType("old_edge_1202")
    package.__path__ = []
    package.profile_links = old_links
    sys.modules["old_edge_1202"] = package
    sys.modules["old_edge_1202.profile_links"] = old_links
    try:
        old_text = _old("src/edge/text.py", "old_edge_1202.text", "old_edge_1202")
        old_waybill = _old("src/prm/card_waybill.py", "src.prm.old_card_waybill_1202", "src.prm")
    finally:
        sys.modules.pop("old_edge_1202", None)
        sys.modules.pop("old_edge_1202.profile_links", None)
    if old_text is None or old_waybill is None:
        pytest.skip("git cannot give 73bfe31's modules")
    for special in UNRECOGNISED:
        msg = {"msg_type": 49, "content": "[文件]", "special": special}
        assert edge_text.profile_of(msg) is None and old_text.profile_of(msg) is None, special
        assert edge_text.message_text(msg) == old_text.message_text(msg), special
        plain = edge_text.message_text(msg)
        assert card_waybill.head(msg, plain) == old_waybill.head(msg, plain), special
        assert card_waybill.in_card(msg) == old_waybill.in_card(msg), special
    recognised = {"msg_type": 49, "content": "[文件]", "special": mini(TITLE, texts=SHAPES[0][0])}
    assert edge_text.message_text(recognised) != old_text.message_text(recognised)    # (the one it recognises)


def test_a_profile_card_reaches_the_job_by_its_title_and_the_id_picks_the_account(clock, tmp_path, caplog):
    caplog.set_level(logging.DEBUG)
    b = make(clock, tmp_path)
    try:
        page = f"pages/user/user.html?id={LINK_ID}&xhsshare=WeixinSession"
        msg = b.msg("[文件]", msg_type=49, special=mini(TITLE, texts={"sourcedisplayname": "小红书",
                                                                         "weappinfo/pagepath": page}))
        said = ask_by(b, msg, five())
        assert said == [OWNER_QUESTION]
        sent = json.dumps([[j["text"], j["meta"]] for j in b.relay.store.list_jobs(limit=100)], ensure_ascii=False)
        assert "[小程序：小红书主页「美美子的小红书主页」]" in sent
        everything = sent + said[0] + caplog.text + str(b.prm.store.meta_value(af.STATE))
        for gone in ("pages/user", "xhsshare", "WeixinSession"):
            assert gone not in everything, gone
        assert LINK_ID not in sent + said[0] + caplog.text
    finally:
        stop(b)


def test_one_shape_line_for_an_unrecognised_mini_program_card_in_her_chat(clock, tmp_path, caplog):
    caplog.set_level(logging.INFO)
    b = make(clock, tmp_path)
    try:
        special = mini("美美子的笔记", texts={"sourcedisplayname": "小红书", "weappinfo/username": "gh_0000000000@app",
                                           "weappinfo/pagepath": f"pages/main/note/index?noteId={LINK_ID}&xsec_token=AbC"},
                       url="https://mp.weixin.qq.com/mp/waerrpage?appid=wx1&type=upgrade")
        msg = b.msg("[文件]", msg_type=49, special=special)
        b.prm.handle(msg)
        b.prm.account_find.heard(msg, b.prm.store.party_by_wxid(CREATOR), "x")    # (the same card heard again: once)
        lines = [r.getMessage() for r in caplog.records if "mini program card" in r.getMessage()]
        assert lines == ["PRM: 找平台号: a mini program card (kind 33) is no profile the bot knows: named 小红书: yes; "
                         "app name: yes; elements: sourcedisplayname, weappinfo/pagepath, weappinfo/username; "
                         "page path: pages/main/note/index?noteId=<24>&xsec_token=<3>; address host: mp.weixin.qq.com"]
        for gone in (LINK_ID, "美美子", "AbC", "gh_0000000000", "wx1"):
            assert gone not in lines[0], gone
    finally:
        stop(b)
    caplog.clear()
    b = make(clock, tmp_path, on=False)
    try:
        b.prm.handle(b.msg("[文件]", msg_type=49, special=special))
        assert not [r for r in caplog.records if "mini program card" in r.getMessage()]   # (off: nothing of it)
    finally:
        stop(b)


def test_the_page_path_shape_masks_ids_in_the_path_too():
    assert profile_links._path_shape(f"/user/profile/{LINK_ID}?a=1&b=") == "/user/profile/<24>?a=<1>&b=<0>"
    assert profile_links._path_shape(urllib.request.quote(f"pages/user/user?id={LINK_ID}", safe="")) == \
        "pages/user/user?id=<24>"


# ── B: the short links (PRM_LINK_RESOLVE) ─────────────────────────────────

class ShortHost:
    """A local http.server standing in for the short-link host: ``routes`` path → (status, Location, delay)."""

    def __init__(self):
        self.routes: dict = {}
        self.seen: list = []
        host = self

        class Handler(http.server.BaseHTTPRequestHandler):
            def do_GET(self):
                host.seen.append((self.path, dict(self.headers)))
                status, location, delay = host.routes.get(self.path, (200, "", 0))
                if delay:
                    time.sleep(delay)
                self.send_response(status)
                if location:
                    self.send_header("Location", location)
                self.send_header("Content-Length", "0")
                self.end_headers()

            def log_message(self, *args):
                pass

        self.server = http.server.ThreadingHTTPServer(("127.0.0.1", 0), Handler)
        self.server.daemon_threads = True
        threading.Thread(target=self.server.serve_forever, daemon=True).start()
        self.base = f"http://127.0.0.1:{self.server.server_port}"

    def close(self):
        self.server.shutdown()
        self.server.server_close()


@pytest.fixture
def short_host():
    host = ShortHost()
    yield host
    host.close()


def resolver_of(short_host, found=None, **kw):
    got = [] if found is None else found
    return link_resolve.Resolver(lambda token, pid: got.append((token, pid)), base=short_host.base, **kw), got


@pytest.mark.parametrize("routes, want, requests", [
    ({"/m/AbCdEf123": (302, PROFILE_URL, 0)}, (LINK_ID, link_resolve.PROFILE), 1),
    ({"/m/AbCdEf123": (307, "https://xhslink.com/a/Second", 0),
      "/a/Second": (301, f"http://www.xiaohongshu.com/user/profile/{LINK_ID}", 0)}, (LINK_ID, link_resolve.PROFILE), 2),
    ({"/m/AbCdEf123": (302, "https://www.xiaohongshu.com/website-login/captcha?redirectPath="
                       + urllib.request.quote(PROFILE_URL, safe=""), 0)}, (LINK_ID, link_resolve.PROFILE), 1),
    ({"/m/AbCdEf123": (302, "https://www.xiaohongshu.com/user/profile/abc", 0)}, ("", link_resolve.NO_ID), 1),
    ({"/m/AbCdEf123": (302, f"https://www.xiaohongshu.com/discovery/item/{LINK_ID}", 0)},
     ("", link_resolve.NOT_PROFILE), 2),                                    # (a note: its page says no more)
    ({"/m/AbCdEf123": (302, f"https://example.com/user/profile/{LINK_ID}", 0)}, ("", link_resolve.ELSEWHERE), 1),
    ({"/m/AbCdEf123": (302, f"ftp://xhslink.com/x", 0)}, ("", link_resolve.ELSEWHERE), 1),
    ({"/m/AbCdEf123": (200, "", 0)}, ("", link_resolve.NOT_PROFILE), 1),
    ({"/m/AbCdEf123": (302, "/m/AbCdEf123", 0)}, ("", link_resolve.TOO_MANY), 3),
    ({"/m/AbCdEf123": (500, "", 0)}, ("", link_resolve.NOT_PROFILE), 1),
])
def test_a_short_link_is_asked_where_it_goes_hop_by_hop(short_host, routes, want, requests):
    short_host.routes.update(routes)
    resolver, _ = resolver_of(short_host)
    assert resolver.resolve(SHORT_URL) == want
    assert len(short_host.seen) == requests == resolver.requests
    path, headers = short_host.seen[0]
    assert path == "/m/AbCdEf123"
    assert headers["User-Agent"] == link_resolve.USER_AGENT
    assert set(headers) <= {"Host", "User-Agent", "Accept-Encoding", "Connection"}     # (no cookie, nothing of ours)
    assert all("user/profile" not in p for p, _ in short_host.seen)                     # (never the profile page)


def test_a_timeout_or_a_refused_connection_gives_no_id(short_host):
    short_host.routes["/m/AbCdEf123"] = (302, PROFILE_URL, 1.5)
    resolver, _ = resolver_of(short_host, timeout=0.3)
    assert resolver.resolve(SHORT_URL) == ("", link_resolve.TIMEOUT)
    closed = link_resolve.Resolver(lambda *a: None, base="http://127.0.0.1:9")
    assert closed.resolve(SHORT_URL)[0] == ""


def test_only_the_allowed_hosts_and_never_another_address(short_host):
    resolver, _ = resolver_of(short_host)
    assert resolver.resolve("https://evil.example/m/AbCdEf123") == ("", link_resolve.ELSEWHERE)
    assert resolver.ask("https://evil.example/m/x", 1) is None and resolver.waiting() == 0
    assert short_host.seen == []
    assert link_resolve._key("http://XHSLINK.com/m/Ab?x=1") == "https://xhslink.com/m/Ab?x=1"   # (asked over https)


def test_one_thread_one_resolve_at_a_time_each_address_once_twelve_an_hour(short_host):
    for n in range(14):
        short_host.routes[f"/m/S{n}"] = (302, f"https://www.xiaohongshu.com/user/profile/{LINK_ID[:-2]}{n:02d}", 0.05)
    clock = types.SimpleNamespace(now=1_000_000.0)
    resolver, got = resolver_of(short_host, clock=lambda: clock.now)
    for n in range(13):
        assert resolver.ask(f"http://xhslink.com/m/S{n}", ("deal", n)) is None
    assert resolver.ask("http://xhslink.com/m/S0", ("deal", "again")) is None       # (queued once, two waiting)
    assert resolver.pump() is True and resolver.pump() is False                     # (one thread)
    assert resolver.join()
    assert len(short_host.seen) == 12 and resolver.waiting() == 1                   # (twelve an hour)
    assert {t for t, _ in got if t[1] in (0, "again")} == {("deal", 0), ("deal", "again")}
    assert not [t for t in threading.enumerate() if t.name == "prm-link-resolve"]
    assert resolver.pump() is False                                                 # (the hour still full)
    clock.now += link_resolve.HOUR
    assert resolver.pump() is True and resolver.join()
    assert len(short_host.seen) == 13 and resolver.waiting() == 0
    assert resolver.ask("http://xhslink.com/m/S3", ("deal", "later")) == f"{LINK_ID[:-2]}03"   # (each address once)
    resolver.ask("http://xhslink.com/m/S13", ("deal", 13))
    short_host.routes["/m/S13"] = (500, "", 0)
    resolver.pump() and resolver.join()
    assert resolver.ask("http://xhslink.com/m/S13", ("deal", 13)) == ""             # (no id: never asked again)
    assert len(short_host.seen) == 14


def test_the_log_says_the_host_and_the_outcome_only(short_host, caplog):
    caplog.set_level(logging.DEBUG)
    short_host.routes["/m/AbCdEf123"] = (302, PROFILE_URL, 0)
    resolver, _ = resolver_of(short_host)
    resolver.ask(SHORT_URL, ("deal", "美美子"))
    resolver.pump() and resolver.join()
    lines = [r.getMessage() for r in caplog.records if r.name == "src.prm.link_resolve"]
    assert lines == ["PRM: 找平台号: a short link (xhslink.com) was asked where it goes: a profile"]
    for gone in ("AbCdEf123", LINK_ID, "xhsshare", "美美子"):
        assert gone not in caplog.text, gone


def with_resolver(b, short_host):
    """The bot's resolver aimed at the local stand-in (a constructor argument: never the configuration)."""
    find = b.prm.account_find
    assert find.resolver is not None
    find.resolver = link_resolve.Resolver(find._resolved, clock=b.clock, base=short_host.base)
    return find.resolver


def test_a_short_link_card_is_resolved_and_its_id_picks_the_account(clock, tmp_path, short_host, caplog):
    caplog.set_level(logging.DEBUG)
    short_host.routes["/m/AbCdEf123"] = (302, PROFILE_URL, 0)
    b = make(clock, tmp_path, prm_link_resolve="on")
    try:
        resolver = with_resolver(b, short_host)
        b.prm.handle(link_msg(b, TITLE, SHORT_URL))
        assert resolver.join()
        entry = b.prm.account_find._entry(deal(b)["id"])
        assert entry["names"] == [{"name": "美美子", "platform": "xhs", "at": clock.now, "id": LINK_ID}]
        said = ask_by(b, {**b.msg("在吗")}, five())
        assert said == [OWNER_QUESTION]
        sent = json.dumps([[j["text"], j["meta"]] for j in b.relay.store.list_jobs(limit=100)], ensure_ascii=False)
        assert "[链接：小红书链接「美美子的小红书主页」]" in sent
        for gone in ("xhslink", "AbCdEf123", "xiaohongshu"):
            assert gone not in sent + str(b.prm.store.meta_value(af.STATE)), gone
        assert "AbCdEf123" not in caplog.text and LINK_ID not in caplog.text
    finally:
        stop(b)


def test_a_short_link_in_a_forwarded_record_and_one_pasted_in_her_words_are_resolved(clock, tmp_path, short_host):
    from test_prm_account_find import record_with_links

    short_host.routes["/m/AbCdEf123"] = (302, PROFILE_URL, 0)
    short_host.routes["/m/Pasted99"] = (302, f"https://www.xiaohongshu.com/user/profile/{OTHER_A}", 0)
    b = make(clock, tmp_path, prm_link_resolve="on")
    try:
        resolver = with_resolver(b, short_host)
        record = chat_record.parse(record_with_links([(TITLE, SHORT_URL)]))
        item = record["items"][0]
        assert item["text"] == "[链接：小红书链接「美美子的小红书主页」]" and "xhslink" not in json.dumps(record)
        b.prm.handle(b.msg("[文件]", msg_type=49, special={"kind": "appmsg", "type": "19", "title": "群聊的聊天记录",
                                                          "record": record}))
        resolver.join()
        b.prm.handle(b.msg("【小红书】快来看看 http://xhslink.com/m/Pasted99 复制本条信息，打开小红书查看"))
        resolver.join()
        entry = b.prm.account_find._entry(deal(b)["id"])
        assert [(n["name"], n.get("id")) for n in entry["names"]] == [("美美子", LINK_ID)]
        assert [i["id"] for i in entry["ids"]] == [OTHER_A]                 # (a pasted address: an id without a name)
        assert sorted(p for p, _ in short_host.seen) == ["/m/AbCdEf123", "/m/Pasted99"]
    finally:
        stop(b)


def test_douyin_short_links_are_never_asked(clock, tmp_path, short_host):
    b = make(clock, tmp_path, prm_link_resolve="on")
    try:
        resolver = with_resolver(b, short_host)
        b.prm.handle(link_msg(b, "美美子的抖音", "https://v.douyin.com/iAbCdEf/"))
        b.prm.handle(b.msg("看看 https://v.douyin.com/iAbCdEf/ 吧"))
        assert resolver.waiting() == 0 and resolver.join() and short_host.seen == []
    finally:
        stop(b)


@pytest.mark.parametrize("settings", [{}, {"prm_link_resolve": "off"}, {"prm_link_resolve": "on", "on": False},
                                      {"prm_link_resolve": "on", "wechat_backend": "edge"}])
def test_off_not_one_request_not_one_thread_and_the_state_of_a_alone(clock, tmp_path, monkeypatch, settings):
    def refused(*args, **kwargs):
        raise AssertionError("a request went out")

    monkeypatch.setattr(urllib.request.OpenerDirector, "open", refused)
    monkeypatch.setattr(link_resolve.Resolver, "_open", refused)
    on = settings.pop("on", True)
    b = make(clock, tmp_path, on=on, **settings)
    try:
        assert b.prm.account_find.resolver is None
        before = {t.ident for t in threading.enumerate()}
        b.prm.handle(link_msg(b, TITLE, SHORT_URL))
        b.prm.handle(b.msg("看看 http://xhslink.com/m/Pasted99 吧"))
        take_draft(b)
        tick(b)
        assert not [t for t in threading.enumerate() if t.name == "prm-link-resolve" or
                    (t.ident not in before and "link" in t.name)]
        if on and settings.get("wechat_backend") != "edge":
            entry = b.prm.account_find._entry(deal(b)["id"])
            assert [(n["name"], n.get("id"), n.get("ids")) for n in entry["names"]] == [("美美子", None, None)]
            assert "ids" not in entry
            [find] = finds(b)
            assert {s["query"] for s in find["meta"]["searches"]} == {"美美子"}
        else:
            assert finds(b) == []
    finally:
        stop(b)


def test_the_short_link_of_a_record_is_kept_in_memory_only_by_a_key_of_this_process():
    record = chat_record.parse(__import__("test_prm_account_find").record_with_links([(TITLE, SHORT_URL)]))
    ref = record["items"][0]["profile"]["ref"]
    assert len(ref) == 16 and "AbCd" not in ref and profile_links.short_url(ref) == SHORT_URL
    assert profile_links.short_url("0" * 16) == "" and profile_links.remember_short(PROFILE_URL) == ""
    full = chat_record.parse(__import__("test_prm_account_find").record_with_links([(TITLE, PROFILE_URL)]))
    assert "ref" not in full["items"][0]["profile"]


def test_the_words_helpers():
    words = f"看看 {SHORT_URL}，还有 https://www.xhslink.com/a/Two? 和 {PROFILE_URL} 以及 https://v.douyin.com/x/"
    assert profile_links.short_links_in(words) == [SHORT_URL, "https://www.xhslink.com/a/Two"]
    assert profile_links.profile_ids_in(words) == [LINK_ID]
    assert profile_links.profile_ids_in("https://www.xiaohongshu.com/explore/" + LINK_ID) == []
