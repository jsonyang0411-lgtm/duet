"""资料卡 · 图上的号 (PRM_ACCOUNT_CARD + PRM_PICTURE_TEXT + PRM_ACCOUNT_FIND, 2026-12-03; PrmService ``_card_picture`` /
``sweep_card_pictures`` / ``card_pictures_pending`` / ``_premise_shots``, AccountCard ``picture_ids`` / ``refuse``,
AccountFind ``_picture_due`` / ``_card_marks``).

The real case (every name and number here invented): the boss pulled our account into a new group with a creator; his
FIRST message there was a picture, her 抖音 profile QR card (「抖音 … @<昵称> 抖音号：<号> 分享高质感穿搭 保存图片到相册 打开抖音
搜索页扫一扫」), then 「小杨，发一下货盘表」.  The bot took the group over, and 10 minutes later 找平台号 searched 聚水潭 BY HER
NAME and asked the admin to pick among 4 namesakes, one of them exactly the 抖音号 on his picture.  The boss's plain picture
in a group was never read (only a record's pictures were), and the finder never looked at her card's numbers first.  The
same day: the boss sent her 聚水潭 card screenshot in his PRIVATE chat beside a record of her group; only the record was
read.

Now: such a picture is read for her card (「老板在群里发的（图上认出来的）」), the finder looks THAT number up first and asks
the admin about it in one line, searches nobody by name while it is unsettled or a picture of hers is still being read,
and a by-name question that ran anyway lists the matching account first, marked.  The relay and the PRM service are
real (test_prm_boss_groups' fake backend with the reader of 读聊天 and ``chat_image``), the recognizer is
test_picture_text's fake, the worker's answers are written by hand as test_prm_account_find does.
"""

import json
import time

import pytest

from test_picture_text import Ocr, picture
from test_prm import ADMIN, CREATOR, Clock, draft
from test_prm_account_find import answer_of, frow
from test_prm_account_card import CardBackend
from test_prm_boss_groups import BOSS_ID, GROUP, GROUP_NAME, ME, MEMBER, boss_makes, gmsg, make
from test_prm_boss_premise import TITLE, record_line, text_line

from src.prm import account_card as ac
from src.prm import account_find as af
from src.prm import picture_text as P
from src.prm.service import CARD_PICTURE_WAIT_SEC, SETTLE_SEC
from src.relay.service import job_meta

DY_NO, DY_UID = "88120473", "5100000000000091"          # her 抖音号 on the boss's QR card, its UID (made up)
OTHER_NO, OTHER_NO2, OTHER_NO3 = "dy_mei_2201", "dy_mei_2202", "dy_mei_2203"
QR = ["抖音", "@小美", f"抖音号：{DY_NO}", "分享高质感穿搭", "保存图片到相册", "打开抖音搜索页扫一扫"]


class SizedOcr(Ocr):
    """The recognizer saying what ``by_size`` holds for a picture of that size (else ``lines``)."""

    def __init__(self, lines, by_size):
        super().__init__(lines)
        self.by_size = by_size

    def __call__(self, image, timeout):
        got = super().__call__(image, timeout)
        return list(self.by_size.get(image.size, got))


class PicBackend(CardBackend):
    """The card's fake backend with ``chat_image``: a picture message's file once ``images`` has it."""

    def __init__(self, *a, **kw):
        super().__init__(*a, **kw)
        self.images: dict = {}
        self.looked: list = []

    def chat_image(self, chat, message_id, item=""):
        self.looked.append((chat, message_id))
        path = self.images.get((chat, message_id))
        return str(path) if path else None


@pytest.fixture
def clock():
    return Clock(time.mktime((2026, 12, 3, 10, 0, 0, 0, 0, -1)))


@pytest.fixture
def made():
    bots = []
    yield bots.append
    for b in bots:
        b.prm.stop()
        b.relay.stop()


def setup(clock, tmp_path, made, *, ocr=QR, slow=True, find="on", card="on", text=True, **prm):
    """The bot: PRM_BOSS_GROUPS, PRM_ACCOUNT_FIND, PRM_ACCOUNT_CARD on, PRM_PICTURE_TEXT's reader saying ``ocr``; 小美
    registered; the first scan keeps the baseline."""
    b = make(clock, tmp_path, backend=PicBackend(slow=slow), prm_account_find=find, prm_account_card=card, **prm)
    made(b)
    if text:
        b.ocr = Ocr(ocr)
        b.prm.picture_text = P.PictureText(b.ocr)
    b.her = b.prm.register(CREATOR, "小美", "测试达人")
    assert b.prm.boss_groups.scan() == 0
    return b


def deal(b):
    return b.prm.store.deal_of(b.her["id"])


def boss_picture(b, tmp_path, *, here=True, ts=None, colour=(240, 240, 240)):
    """The boss posts a plain picture in the group (as the backend hands it on); ``here``: its file is on this PC."""
    msg = gmsg(b, "[图片]", sender=BOSS_ID, msg_type=3, ts=ts)
    if here:
        b.backend.images[(GROUP, msg["message_id"])] = picture(tmp_path, f"qr-{msg['message_id']}.png", colour=colour)
    return msg


def finds(b):
    """找平台号's look-up jobs, the oldest first."""
    return sorted(({**j, "meta": job_meta(j)} for j in b.relay.store.list_jobs(limit=200) if j["chat_id"] == af.CHAT),
                  key=lambda j: j["id"])


def searches(b):
    return [s for j in finds(b) for s in j["meta"]["searches"]]


def tick(b, secs=61):
    b.clock.now += secs
    b.prm.tick()


def answer(b, rows=None):
    """The worker takes the jobs in turn (a draft job a plain draft, the card's own look-up nothing found) until
    找平台号's look-up, which it answers with ``rows``."""
    b.clock.now += SETTLE_SEC + 1
    for _ in range(10):
        job = b.relay.next_job(0, ("prm",))
        assert job is not None
        if job["id"] == (b.prm.account_find._load()["job"] or {}).get("id"):
            break
        if job["meta"].get("op") == af.OP:
            b.finish(job["id"], text=json.dumps(answer_of(job, {})))
        else:
            b.finish(job["id"], draft())
    b.finish(job["id"], text=json.dumps(answer_of(job, rows), ensure_ascii=False))
    return job


def admin(b):
    return [t for c, t in b.texts if c == ADMIN]


def told(b):
    b.clock.now += 61
    b.prm.boss_groups._tell_owed(b.clock.now)
    return admin(b)


def qr_row():
    return frow(DY_NO, "小美", uid=DY_UID, platform="DY", fans=23456, level=4)


CARD_QUESTION = (f"小美（群「{GROUP_NAME}」）的平台号机器人还不知道：老板在群里发的图上的抖音号 …0473（图上认出来的，还没核实）："
                 "在聚水潭里找到了这个号，是她的吗？\n"
                 "· 1：抖音「小美」，号 …0473，UID …0091，粉丝 2.3万，LV4，近 30 天销售额 5w-10w，还没加进我的达人\n"
                 "是她的号就回「是这个号 1」：记到她的合作单上，以后寄样单、口令直接用\n"
                 "不是就回「不是这个号 1」：以后不再问这个号\n"
                 "粉丝数和等级是聚水潭库里记的，可能和主页上现在显示的不一样")


# ── the real case, end to end ──────────────────────────────────────────────────────────────────────────────────

def test_the_real_case_the_bosss_first_picture_is_her_qr_card_and_the_finder_asks_that_number(clock, tmp_path, made):
    b = setup(clock, tmp_path, made)
    first_at = b.clock.now
    assert boss_makes(b) == 1                                   # (the group taken over; its earlier lines not handed on)
    d = deal(b)
    # the deciding step asks for her account at once: held, the group's catch-up has not run (his picture is in it)
    assert b.prm.account_find.look_now(d["id"]) is True
    tick(b)
    assert finds(b) == []
    # the backend's catch-up hands his lines on: the picture first, then his words
    b.prm.handle(boss_picture(b, tmp_path, ts=first_at))
    b.prm.handle(gmsg(b, "小杨，发一下货盘表", sender=BOSS_ID, ts=first_at + 20))
    b.backend.catch_up()
    [fact] = b.prm.store.facts(b.her["id"])
    assert (fact["kind"], fact["value"], fact["state"], fact["source"], fact["who"], fact["chat_id"]) == (
        ac.DY_NO, DY_NO, "heard", "picture", "老板", GROUP)
    assert fact["detail"] == {"picture": True, "chat_name": GROUP_NAME} and fact["said_at"] == first_at
    assert [(e["no"], e["from"]) for e in b.prm.account_card.known(b.her["id"])] == [(DY_NO, "老板在群里发的（图上认出来的）")]
    # the finder looks THAT number up, never her name
    tick(b)
    assert searches(b) == [{"platform": "DY", "query": DY_NO, "by": "no"}]
    answer(b, {"DY": [qr_row(), frow(OTHER_NO, "小美", platform="DY")]})
    tick(b)
    assert told(b) == [CARD_QUESTION]
    # held while it is open: still no search by name, however many rounds
    for _ in range(4):
        tick(b, 3600)
    assert searches(b) == [{"platform": "DY", "query": DY_NO, "by": "no"}]
    assert b.prm.account_find.admin_yes(1) == "好的，记到小美的合作单上了：抖音号 …0473（UID …0091）。以后起草、建寄样单、口令都用这个号"
    [link] = [l for l in b.prm.store.creator_links(b.her["id"]) if l["source"] == af.SOURCE]
    assert (link["account"], link["uid"], link["platform"]) == (DY_NO, DY_UID, "dy")
    for _ in range(3):
        tick(b, 8 * 86400)
    assert searches(b) == [{"platform": "DY", "query": DY_NO, "by": "no"}]     # (known now: never searched again)
    assert all(DY_NO not in t and DY_UID not in t for t in admin(b))
    event = [e for e in b.prm.store.events(d["id"], limit=None) if e["kind"] == af.EVENT][0]
    assert event["detail"]["card"] is True and event["detail"]["tail"] == "…0473"


def test_a_picture_not_on_this_pc_yet_holds_the_search_by_name_until_it_is_read(clock, tmp_path, made):
    b = setup(clock, tmp_path, made, slow=False)
    assert boss_makes(b) == 1
    msg = boss_picture(b, tmp_path, here=False)
    b.prm.handle(msg)
    assert b.prm.store.facts(b.her["id"]) == [] and b.prm.card_pictures_pending(b.her["id"]) is True
    assert b.prm.account_find.look_now(deal(b)["id"]) is True
    tick(b)
    assert finds(b) == []                                       # (held: his picture is not read yet)
    b.backend.images[(GROUP, msg["message_id"])] = picture(tmp_path, "late.png", colour=(230, 230, 230))
    tick(b, 20)                                                 # (looked for again: read now)
    assert [f["value"] for f in b.prm.store.facts(b.her["id"])] == [DY_NO]
    assert b.prm.card_pictures_pending(b.her["id"]) is False
    tick(b)
    assert searches(b) == [{"platform": "DY", "query": DY_NO, "by": "no"}]
    # the same picture handed on again (a restart's replay): never read twice
    calls = len(b.ocr.calls)
    b.prm.handle(msg)
    assert len(b.ocr.calls) == calls


def test_a_picture_that_never_comes_is_let_go_and_the_search_by_name_runs(clock, tmp_path, made):
    b = setup(clock, tmp_path, made, slow=False)
    assert boss_makes(b) == 1
    b.prm.handle(boss_picture(b, tmp_path, here=False))
    b.prm.account_find.look_now(deal(b)["id"])
    tick(b, CARD_PICTURE_WAIT_SEC + 1)
    assert b.prm.card_pictures_pending(b.her["id"]) is False
    tick(b)
    assert {(s["platform"], s["query"], s["by"]) for s in searches(b)} == {("XHS", "小美", "name"), ("DY", "小美", "name")}


def test_nothing_found_by_the_number_or_refused_lets_the_search_by_name_run_after(clock, tmp_path, made):
    b = setup(clock, tmp_path, made, slow=False)
    assert boss_makes(b) == 1
    b.prm.handle(boss_picture(b, tmp_path))
    b.prm.account_find.look_now(deal(b)["id"])
    answer(b, {"DY": [qr_row()]})
    tick(b)
    assert told(b)[-1] == CARD_QUESTION
    assert b.prm.account_find.admin_no([1]) == "好的：1 不是她的号，以后不再问这个号"
    [fact] = b.prm.store.facts(b.her["id"])
    assert fact["state"] == "rejected"                          # (off her card: it covers 抖音 no more)
    assert b.prm.account_card.picture_ids(b.her["id"]) == []
    tick(b)
    assert searches(b)[1:] == [{"platform": "XHS", "query": "小美", "by": "name"},
                               {"platform": "DY", "query": "小美", "by": "name"}]


def test_a_picture_that_comes_after_a_by_name_question_takes_it_over(clock, tmp_path, made):
    """The race lost the other way (his picture read late): the number off it is looked up all the same, its question
    says which by-name question it takes over; that one is no longer open."""
    b = setup(clock, tmp_path, made, slow=False)
    assert boss_makes(b) == 1
    b.prm.account_find.look_now(deal(b)["id"])
    answer(b, {"DY": [frow(OTHER_NO, "小美", platform="DY"), frow(OTHER_NO2, "小美", platform="DY")]})
    tick(b)
    assert told(b)[-1].startswith("小美（群「")
    assert b.prm.account_find.status()["questions"] == {1: "open", 2: "open"}
    b.prm.handle(boss_picture(b, tmp_path))                     # (her deal rested a moment ago: woken by it)
    tick(b)
    assert searches(b)[-1] == {"platform": "DY", "query": DY_NO, "by": "no"}
    answer(b, {"DY": [qr_row()]})
    tick(b)
    said = told(b)[-1]
    assert said == CARD_QUESTION.replace("1：抖音", "3：抖音").replace("「是这个号 1」", "「是这个号 3」").replace(
        "「不是这个号 1」：以后不再问这个号", "「不是这个号 3」：以后不再问这个号\n之前按名字问的 1、2 不用回了：先看这条（图上的号）")
    assert b.prm.account_find.status()["questions"] == {1: "dropped", 2: "dropped", 3: "open"}


def test_a_by_name_answer_that_names_the_number_off_his_picture_lists_it_first_marked(clock, tmp_path, made):
    """The by-name look-up was in flight when his picture was read: its question lists that account first, marked; the
    number is not asked about again on its own, and while that question is open nobody is searched by name again (her
    card covering 抖音 now would make a new 小红书-only search otherwise)."""
    b = setup(clock, tmp_path, made, slow=False)
    assert boss_makes(b) == 1
    b.prm.account_find.look_now(deal(b)["id"])
    assert searches(b)[-1]["by"] == "name"
    b.prm.handle(boss_picture(b, tmp_path))                     # (read while the search by name is out)
    answer(b, {"DY": [frow(OTHER_NO, "小美", platform="DY"), frow(OTHER_NO3, "小美", platform="DY"), qr_row()]})
    tick(b)
    lines = told(b)[-1].split("\n")
    assert lines[0].endswith("在聚水潭里找到 3 个号，哪个是她的？")
    assert lines[1] == ("· 1：抖音「小美」，号 …0473，UID …0091，粉丝 2.3万，LV4，近 30 天销售额 5w-10w，还没加进我的达人"
                        "（和老板在群里发的图上的号一样）")
    assert "图上" not in lines[2] and "图上" not in lines[3]
    for _ in range(3):
        tick(b, 3600)
    assert len(finds(b)) == 1 and len([t for t in admin(b) if "平台号" in t]) == 1


def test_her_sides_picture_in_her_group_is_read_as_hers_and_said_so(clock, tmp_path, made):
    """A member of her side (PRM_GROUP_HER_SIDE off: context only, never drafted) posts her 聚水潭 card's picture: heard
    as 她那边's, and the finder's question says so."""
    b = setup(clock, tmp_path, made, slow=False, ocr=["小美", f"抖音号 {DY_NO}"])
    assert boss_makes(b, members=(ME, BOSS_ID, CREATOR, MEMBER)) == 0          # (two may be her: the console picks)
    b.prm.boss_groups.pick(GROUP, CREATOR)
    msg = gmsg(b, "[图片]", sender=MEMBER, msg_type=3)
    b.backend.images[(GROUP, msg["message_id"])] = picture(tmp_path, "side.png", colour=(90, 90, 90))
    b.prm.handle(msg)
    [fact] = b.prm.store.facts(b.her["id"])
    assert (fact["who"], fact["source"], fact["value"]) == ("她那边", "picture", DY_NO)
    assert b.prm.account_card.picture_ids(b.her["id"])[0]["said"] == "她那边在群里发的"
    b.prm.account_find.look_now(deal(b)["id"])
    answer(b, {"DY": [qr_row()]})
    tick(b)
    assert told(b)[-1].split("\n")[0].endswith("她那边在群里发的图上的抖音号 …0473（图上认出来的，还没核实）：在聚水潭里找到了这个号，是她的吗？")


# ── the boss's private chat (PRM_BOSS_PREMISE) ─────────────────────────────────────────────────────────────────

def test_the_bosss_own_picture_beside_a_record_about_her_in_his_private_chat_goes_to_her_card(clock, tmp_path, made):
    """His 聚水潭 card screenshot of her, sent beside a record of her group: read at the take-over, heard as his
    (boss_dm, picture), and the finder asks about it as 「老板私聊发来的图上的抖音号」; a picture of his far from any record
    about her and not naming her is not hers."""
    b = setup(clock, tmp_path, made, slow=False, ocr=["测试达人卡片", f"小美 抖音号：{DY_NO}", "合作中"],
              prm_boss_premise="on")
    b.ocr = SizedOcr(b.ocr.lines, {(700, 1200): ["别人的主页", "抖音号：dy_far_7788"]})
    b.prm.picture_text = P.PictureText(b.ocr)
    at = b.clock.now - 120
    b.backend.private[BOSS_ID] = [
        {**text_line(at - 7200, "随手发一张"), "id": "far1", "kind": "image", "text": "[图片]"},
        record_line(at, [("老板测试", "介绍一下，这是小美", []), ("小美", "好的老板", [])], title=TITLE),
        {**text_line(at + 30, "[图片]"), "id": "shot1", "kind": "image"}]
    b.backend.images[(BOSS_ID, "shot1")] = picture(tmp_path, "jst-card.png", colour=(200, 210, 220))
    b.backend.images[(BOSS_ID, "far1")] = picture(tmp_path, "far.png", size=(700, 1200), colour=(10, 20, 30))
    assert boss_makes(b) == 1
    [fact] = b.prm.store.facts(b.her["id"])
    assert (fact["kind"], fact["value"], fact["source"], fact["who"], fact["chat_id"], fact["detail"]) == (
        ac.DY_NO, DY_NO, "boss_dm", "老板", BOSS_ID, {"picture": True})
    assert (BOSS_ID, "shot1") in b.backend.looked and (BOSS_ID, "far1") in b.backend.looked   # (far1 read: not hers)
    b.prm.account_find.look_now(deal(b)["id"])
    assert searches(b) == [{"platform": "DY", "query": DY_NO, "by": "no"}]
    answer(b, {"DY": [qr_row()]})
    tick(b)
    assert told(b)[-1] == CARD_QUESTION.replace("老板在群里发的图上", "老板私聊发来的图上")
    assert deal(b).get("premise", {}).get("accounts") in (None, {})          # (her card only: never her deal's premise)


# ── the switches ───────────────────────────────────────────────────────────────────────────────────────────────

@pytest.mark.parametrize("off", ["card", "text"])
def test_either_switch_off_his_picture_is_not_read_and_the_finder_searches_by_name_as_before(clock, tmp_path, made,
                                                                                           off):
    b = setup(clock, tmp_path, made, slow=False, **({"card": "off"} if off == "card" else {"text": False}))
    assert boss_makes(b) == 1
    b.prm.handle(boss_picture(b, tmp_path))
    assert b.prm.store.facts(b.her["id"]) == [] and b.backend.looked == []
    assert b.prm.card_pictures_pending(b.her["id"]) is False
    b.prm.account_find.look_now(deal(b)["id"])
    assert {(s["platform"], s["by"]) for s in searches(b)} == {("XHS", "name"), ("DY", "name")}
    assert b.prm.account_find._card_pictures(b.her) is None or off == "text"
