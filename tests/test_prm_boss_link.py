"""老板在群里发的主页链接 (PRM_ACCOUNT_FIND 6., 2026-12-04; src/prm/account_find.py ``boss_heard`` / ``boss_line`` /
``_boss_auto`` / ``boss_links``, BossGroups ``title_written`` / ``title_whole``, PrmService ``_group_message`` /
``_link_catch_up``, AccountCard ``_fill_line``, 「做事」's ``meta.boss_links`` and tools/claude_relay/task_stage.py
``find_account``).

The real case (every name, id and number here invented): the boss made a new group 「<牌子>✖️mumu.qq」 and his FIRST message
there was her 小红书 profile card, titled 「@mumu.qq的个人主页」.  A day later her side sent pictures asking for samples.
The bot told the admin 「…只差她的平台号 · 在聚水潭按「mumu qq」、「mumu」查了：有 4 位」 and listed four namesakes 「mumu」;
earlier it had asked about 「mumu」 (4) and 「qq」 (1).  Her nickname in 聚水潭 is exactly 「mumu.qq」 (one match with the dot,
none with a space).  The boss's line was dropped (a boss's line: nothing), the group's name was cut at the dot, and the
task only saw the links inside its own window of lines.

Now: the boss's card is kept on her deal (the take-over's catch-up reads it; a live line too; a group read back too), its
name is searched first and, as written, the group's name gives 「mumu.qq」 before its pieces; one 小红书 namesake whose UID
is the card's id and a card whose name is the group's: recorded without a question, one line to the admin, 「不是这个号 N」
takes it off.  Any other case asks, the boss's link's account first.  The task's preparation is told the boss's links and
its worker picks the account whose UID is the link's id outright.

The relay and the PRM service are real (the pick tests' fake backend: members, lines, ``group_lines``), the worker's
answers are written by hand as tests/test_prm_account_find.py writes them; the worker's ``find_account`` is the real one.
"""

import json
import logging
import time

import pytest

from test_prm import ADMIN, Clock, draft
from test_prm_account_card import CardBackend
from test_prm_account_card import setup as card_setup
from test_prm_account_find import admin_says, answer_of, frow
from test_prm_boss_group_pick import BRAND, setup, stop
from test_prm_boss_groups import BOSS_ID, GROUP, ME
from test_prm_link_id import ShortHost
from test_prm_worker import worker  # noqa: F401

from src.prm import account_find as af
from src.prm import boss_groups as bg
from src.prm import link_resolve
from src.prm import tasks as ts
from src.prm.service import SETTLE_SEC
from src.relay.service import job_meta

NICK = "mumu.qq"                                  # her 小红书 nickname, exactly (made up)
TITLE = f"{BRAND}✖️{NICK}"
CARD_TITLE = f"@{NICK}的个人主页"
CHAT = "600000001@chatroom"
SIDE, SIDE2 = "wxid_side07", "wxid_side08"         # her side: her assistant and her 商务 (made up)
LINK_ID = "65b1c2d3e4f5061728394a5b"               # her profile's user id = 聚水潭's uid of her 小红书 row (made up)
OTHER_ID = "5e1f2a3b4c5d6e7f8091a2b3"              # a same-name stranger's
XHS_NO, OTHER_NO = "mm_test_1204", "mm_other_9901"
PROFILE_URL = f"https://www.xiaohongshu.com/user/profile/{LINK_ID}?xhsshare=WeixinSession&appuid=abc"
SHORT_URL = "http://xhslink.com/m/BossCard77"
FANS_NOTE = "粉丝数和等级是聚水潭库里记的，可能和主页上现在显示的不一样"
WHO = f"{NICK.replace('.', ' ')}（群「{TITLE}」）"     # her 称呼 (the group's name, cleaned) and the group
AUTO_LINE = (f"{WHO}的小红书号自己记到合作单上了：号 …1204（UID …4a5b）。怎么知道的：老板在群里发了她的主页「{NICK}」，和群名一样，"
             "主页链接里的编号就是聚水潭里这个号的 UID。不是她的号就回「不是这个号 1」：从合作单上去掉，以后不再问这个号")


@pytest.fixture
def clock():
    return Clock(time.mktime((2026, 12, 4, 10, 0, 0, 0, 0, -1)))


@pytest.fixture
def made():
    bots = []
    yield bots.append
    for b in bots:
        stop(b)


def bot(clock, tmp_path, made, **prm):
    """The bot: 老板拉的群 with its pick and 合作单挂在群上 (her side's two people, nobody the group's name names: the deal
    hangs on the group), PRM_ACCOUNT_FIND on unless a test says otherwise; the first scan keeps the baseline."""
    prm.setdefault("prm_account_find", "on")
    b = setup(clock, tmp_path, prm_group_anchor="on", **prm)
    made(b)
    b.backend.names.update({SIDE: "测试助理", SIDE2: "测试商务"})
    assert b.prm.boss_groups.scan() == 0
    return b


def card_msg(b, ts, *, title=CARD_TITLE, url=PROFILE_URL, sender=BOSS_ID, chat=CHAT):
    """A profile link card said in the group (as the backend standardizes one: an appmsg of kind 5, ``special.url``)."""
    return b.backend.say(chat, sender, "[文件]", ts, msg_type=49,
                         special={"kind": "appmsg", "type": "5", "title": title, "url": url})


def boss_makes(b, *, title=TITLE, first=None, members=(ME, BOSS_ID, SIDE, SIDE2), chat=CHAT):
    """The boss makes the group (we were added now) and his FIRST message there is ``first(b, ts)`` (his card); the next
    scan takes it over (the deal hangs on the group) and reads what was said there once: what the scan did."""
    t = b.clock.now
    b.backend.groups[chat] = {"name": title, "members": list(members), "joined_at": t, "history_complete": True,
                              "created_at": t}
    b.backend.active[chat] = t
    (first or card_msg)(b, t + 1)
    b.backend.say(chat, BOSS_ID, "介绍一下，这是我们新合作的达人", t + 20)
    b.clock.now += bg.BOSS_SCAN_SEC + 1
    return b.prm.boss_groups.scan()


def deal(b, chat=CHAT):
    return b.prm.store.deal(int(b.prm.store.boss_group(chat)["deal_id"]))


def entry(b, chat=CHAT):
    return b.prm.account_find._entry(deal(b, chat)["id"], make=False) or {}


def finds(b):
    return sorted(({**j, "meta": job_meta(j)} for j in b.relay.store.list_jobs(limit=200) if j["chat_id"] == af.CHAT),
                  key=lambda j: j["id"])


def searches(b):
    return [(s["platform"], s["query"]) for j in finds(b) for s in j["meta"]["searches"]]


def tick(b, secs=61):
    b.clock.now += secs
    b.prm.tick()


def answer(b, rows=None):
    """The worker takes the jobs in turn (a draft job a plain draft) until 找平台号's look-up, answered with ``rows``."""
    b.clock.now += SETTLE_SEC + 1
    for _ in range(10):
        job = b.relay.next_job(0, ("prm",))
        assert job is not None
        if job["id"] == (b.prm.account_find._load()["job"] or {}).get("id"):
            break
        b.finish(job["id"], draft())
    b.finish(job["id"], text=json.dumps(answer_of(job, rows), ensure_ascii=False))
    return job


def told(b):
    """The admin's lines of 找平台号 so far (the take-over's own notice left out)."""
    b.clock.now += 61
    b.prm.boss_groups._tell_owed(b.clock.now)
    return [t for c, t in b.texts if c == ADMIN and not t.startswith("已自动接手")]


def real_rows():
    """聚水潭's exact matches of 「mumu.qq」: her account (its uid the card's id) and a same-name stranger."""
    return {"XHS": [frow(XHS_NO, NICK, uid=LINK_ID, fans=23000, level=4), frow(OTHER_NO, NICK, uid=OTHER_ID, fans=300)]}


def her_links(b):
    return b.prm.store.creator_links(deal(b)["party_id"])


# ── the real case ──────────────────────────────────────────────────────────────────────────────────────────────

def test_the_real_case_the_bosss_first_message_is_her_profile_and_her_account_is_recorded_without_a_question(
        clock, tmp_path, made, caplog):
    caplog.set_level(logging.DEBUG)
    b = bot(clock, tmp_path, made)
    assert boss_makes(b) == 1
    row = b.prm.store.boss_group(CHAT)
    assert (row["state"], row["picked"]) == ("linked", bg.PICK_GROUP)
    # the take-over's catch-up read his card: kept as the boss's, its name the group's, its id his link's
    [name] = entry(b)["names"]
    assert (name["name"], name["boss"], name["sure"], name["bid"]) == (NICK, True, True, LINK_ID)
    assert b.prm.boss_groups.title_names(deal(b)["id"])[:2] == [NICK, "mumu qq"]
    # the look-up: by her nickname as written, nothing else
    tick(b)
    assert searches(b) == [("XHS", NICK), ("DY", NICK)]
    owe, held = b.prm.boss_groups.owe, []
    b.prm.boss_groups.owe = lambda *a: held.append(b.prm.account_find._lock._is_owned()) or owe(*a)
    answer(b, real_rows())
    assert held == [False]                       # (the admin's line queued once 找平台号's lock is let go)
    tick(b)
    assert told(b) == [AUTO_LINE]
    [link] = her_links(b)
    assert (link["platform"], link["account"], link["uid"], link["source"], link["uid_source"]) == (
        "xhs", XHS_NO, LINK_ID, af.BOSS_SOURCE, af.UID_SOURCE)
    [event] = b.prm.store.events(deal(b)["id"], limit=None, kinds=(af.EVENT,))
    assert event["actor"] == "system" and event["detail"]["auto"] is True and event["detail"]["boss_link"] is True
    assert (event["detail"]["tail"], event["detail"]["uid_tail"]) == ("…1204", "…4a5b")
    assert b.prm.account_find.status()["questions"] == {1: "yes"}
    # known now: never searched again; nothing went to her nor the group
    for _ in range(3):
        tick(b, 8 * 86400)
    assert searches(b) == [("XHS", NICK), ("DY", NICK)]
    assert [c for c, _ in b.texts if c != ADMIN] == []
    for whole in (XHS_NO, LINK_ID, OTHER_NO, OTHER_ID):
        assert whole not in json.dumps(event, ensure_ascii=False) and all(whole not in t for t in told(b))
        assert whole not in caplog.text, whole
    assert "mumu" not in "".join(r.getMessage() for r in caplog.records if r.name == "src.prm.account_find")
    assert b.prm.account_find.admin_yes(1) == "1 已经记到mumu qq的合作单上了"


def test_no_takes_the_account_off_her_deal_again_and_it_is_never_asked_about(clock, tmp_path, made):
    b = bot(clock, tmp_path, made)
    assert boss_makes(b) == 1
    tick(b)
    answer(b, real_rows())
    tick(b)
    assert told(b) == [AUTO_LINE]
    assert admin_says(b, "不是这个号 1") == ("好的：1 不是她的号：已经从她的合作单上去掉了，以后不再问这个号"
                                         "（去掉的是 mumu qq 的）")     # (whose deal lost it: a mistyped N shows)
    assert her_links(b) == []
    [undo] = b.prm.store.events(deal(b)["id"], limit=None, kinds=(af.UNDO_EVENT,))
    assert undo["detail"] == {"platform": "xhs", "tail": "…1204", "question": 1, "removed": True}
    assert f"XHS:{XHS_NO.casefold()}" in entry(b)["no"]
    assert admin_says(b, "不是这个号 1") == "好的：1 不是她的号，以后不再问这个号"      # (once more: nothing left to take)
    # the next name is searched; her account (refused) is never asked about
    tick(b, af.IDLE_SEC + 1)
    answer(b, {"XHS": [frow(XHS_NO, "mumu qq", uid=LINK_ID)]})
    tick(b)
    assert searches(b)[2:4] == [("XHS", "mumu qq"), ("DY", "mumu qq")]
    assert told(b)[1:] == []


def test_the_task_of_her_sides_sample_ask_is_told_the_bosss_link_and_its_worker_finds_her_account(
        clock, tmp_path, made, worker):  # noqa: F811
    """A day later her side asks for samples (the look-up of 找平台号 has not run yet): the preparation's meta carries the
    boss's link whatever its window of lines, her nickname as written is the first of her names, and the worker's
    ``find_account`` takes the namesake whose UID is the link's id at the first search; 「mumu」's four namesakes are never
    looked up."""
    b = bot(clock, tmp_path, made, prm_tasks="on", prm_draft_context="on")
    assert boss_makes(b) == 1
    b.prm.account_find._load()["pause"] = b.clock.now + 10 * 86400          # (找平台号 held back: the task alone)
    b.clock.now += 86400
    b.prm.handle({**b.backend.say(CHAT, SIDE, "老师这里辛苦安排寄样，这两顶", b.clock.now), "message_id": "side-1"})
    spot = prepare = None
    for _ in range(10):
        b.clock.now += ts.SETTLE_SEC + 2
        b.prm.tasks._last = 0.0
        b.prm.tick()
        job = b.relay.next_job(0, ("prm",))
        if job is None:
            continue
        if job["meta"].get("op") == ts.SPOT_OP:
            spot = job
            b.finish(job["id"], text=json.dumps({"version": 1, "op": ts.SPOT_OP, "ok": True, "why": "", "tasks": [
                {"kind": "sample_order", "who": "她那边", "asked": "要寄样", "quote": "安排寄样"}]}, ensure_ascii=False))
        elif job["meta"].get("op") == ts.PREPARE_OP:
            prepare = job
            break
        else:
            b.finish(job["id"], draft())
    assert spot is not None and prepare is not None
    meta = prepare["meta"]
    assert meta["boss_links"] == [{"name": NICK, "ids": [LINK_ID], "sure": True}]
    assert meta["names"][:4] == [NICK, "mumu qq", "mumu", "qq"]
    assert not [x for x in meta["lines"] if NICK in x["text"]]               # (his card is not in its window)
    asked = []
    rows = {NICK: [{"platform": "XHS", "account": XHS_NO, "uid": LINK_ID, "nickname": NICK, "fans": 23000}],
            "mumu": [{"platform": "XHS", "account": f"mm_name_{n}", "uid": f"5f{n:022d}", "nickname": "mumu"}
                     for n in range(4)]}

    def find(group):
        asked.append(group[0]["query"])
        return {"searches": [{**s, "candidates": [c for c in rows.get(s["query"], []) if c["platform"] == s["platform"]],
                              "stopped": None} for s in group]}

    t = worker.task_stage
    names = [link["name"] for link in t.boss_links(meta["boss_links"])] + meta["names"]   # (as ``prepare`` puts them)
    out = t.find_account(find, meta, [], list(dict.fromkeys(names)))
    assert out["account"]["account"] == XHS_NO and out["account"]["source"] == t.BOSS_LINK_SOURCE
    assert asked == [NICK]
    assert b.prm.tasks._account_line({"account": {**out["account"], "fans": 23000}, "party_id": deal(b)["party_id"],
                                      "deal_id": deal(b)["id"]}) == (
        f"这个号：老板在群里发的主页链接（编号和聚水潭里这个号的 UID 一样），号的昵称「{NICK}」，粉丝 23000")


def test_after_the_record_the_tasks_preparation_has_her_account_on_her_deal(clock, tmp_path, made):
    b = bot(clock, tmp_path, made, prm_tasks="on", prm_draft_context="on")
    assert boss_makes(b) == 1
    tick(b)
    answer(b, real_rows())
    tick(b)
    accounts = b.prm.tasks._deal_accounts(deal(b), b.prm.store.party(deal(b)["party_id"]))
    # (review of 0fc1231: recorded by the boss's link by itself: it says so down to the task's notice)
    assert accounts == [{"platform": "XHS", "account": XHS_NO, "uid": LINK_ID, "source": "boss_link", "nickname": NICK}]


# ── the short link ─────────────────────────────────────────────────────────────────────────────────────────────

@pytest.fixture
def short_host():
    host = ShortHost()
    yield host
    host.close()


def test_a_short_link_card_holds_the_search_until_its_id_is_known_then_records_it(clock, tmp_path, made, short_host):
    short_host.routes["/m/BossCard77"] = (302, PROFILE_URL, 0.6)
    b = bot(clock, tmp_path, made, prm_link_resolve="on")
    find = b.prm.account_find
    find.resolver = link_resolve.Resolver(find._resolved, clock=b.clock, base=short_host.base)
    assert boss_makes(b, first=lambda b, ts: card_msg(b, ts, url=SHORT_URL)) == 1
    [name] = entry(b)["names"]
    assert name["sure"] is True and "bid" not in name and name["resolving"]
    tick(b)
    assert finds(b) == []                                                   # (its id may settle it: no search yet)
    assert find.resolver.join()
    [name] = entry(b)["names"]
    assert name["bid"] == LINK_ID and "resolving" not in name
    tick(b)
    assert searches(b) == [("XHS", NICK), ("DY", NICK)]
    answer(b, real_rows())
    tick(b)
    assert told(b) == [AUTO_LINE]
    assert "BossCard77" not in str(b.prm.store.meta_value(af.STATE))


def test_a_short_link_that_never_answers_holds_the_search_five_minutes_at_most(clock, tmp_path, made, short_host):
    short_host.routes["/m/BossCard77"] = (500, "", 0)
    b = bot(clock, tmp_path, made, prm_link_resolve="on")
    find = b.prm.account_find
    find.resolver = link_resolve.Resolver(find._resolved, clock=b.clock, base=short_host.base)
    find.resolver.pump = lambda: False                                       # (the hour's requests used up)
    assert boss_makes(b, first=lambda b, ts: card_msg(b, ts, url=SHORT_URL)) == 1
    tick(b)
    assert finds(b) == []
    tick(b, af.RESOLVE_WAIT_SEC)
    assert searches(b) == [("XHS", NICK), ("DY", NICK)]
    answer(b, real_rows())
    tick(b)
    [question] = told(b)
    assert question.startswith(f"{WHO}的平台号机器人还不知道：按老板在群里发的主页的名字「{NICK}」在聚水潭里找到 2 个号")
    assert her_links(b) == []


# ── every other case asks, the boss's link's account first ─────────────────────────────────────────────────────

def test_a_card_of_another_name_than_the_groups_asks_with_the_links_account_first(clock, tmp_path, made):
    """(review of 0fc1231) A card of another name than the group's may be another creator the boss recommends there: it
    is never ``sure``, its name goes after the group's names, and the question about its account says it may not be hers
    and keeps the 「别的达人」 answer."""
    b = bot(clock, tmp_path, made)
    assert boss_makes(b, first=lambda b, ts: card_msg(b, ts, title="@lala.mm的个人主页")) == 1
    [name] = entry(b)["names"]
    assert (name["name"], name.get("sure"), name.get("named"), name["bid"]) == ("lala.mm", None, None, LINK_ID)
    tick(b)
    assert searches(b) == [("XHS", NICK), ("DY", NICK)]                    # (the group's name first)
    for _ in range(4):
        answer(b, {})
        tick(b)
    assert searches(b)[-2:] == [("XHS", "lala.mm"), ("DY", "lala.mm")]
    answer(b, {"XHS": [frow(XHS_NO, "lala.mm", uid=LINK_ID, fans=23000, level=4),
                       frow(OTHER_NO, "lala.mm", uid=OTHER_ID)],
               "DY": [frow("dy_lala_0001", "lala.mm", platform="DY")]})
    tick(b)
    assert told(b) == [
        f"{WHO}的平台号机器人还不知道：老板在群里发的主页「lala.mm」就是聚水潭里的这个号（主页链接里的编号对上了），"
        "可主页的名字和群名对不上，不一定是她：\n"
        "· 1：小红书「lala.mm」，号 …1204，UID …4a5b，粉丝 2.3万，LV4，直播场均 5w-10w，还没加进我的达人\n"
        "同名的抖音号还有 1 个（链接证明不了，只是同名）：\n"
        "· 2：抖音「lala.mm」，号 …0001，粉丝 1.2万，LV3，近 30 天销售额 5w-10w，还没加进我的达人\n"
        "是她自己的号就回「是这个号 1」：记到她的合作单上\n"
        "主页是老板推荐的别的达人、不是她自己的号：回「不是这个号 1 2」，以后不再问这几个号\n" + FANS_NOTE]
    assert her_links(b) == []
    assert admin_says(b, "是这个号 1").startswith("好的，记到mumu qq的合作单上了：小红书号 …1204（UID …4a5b）")


def test_a_title_name_search_finding_the_links_account_says_it_is_the_bosss(clock, tmp_path, made):
    """The card's name is not the group's: the group's name's search finds the link's account among others; the question
    says which is the boss's link's, first, and that it may not be hers (review of 0fc1231)."""
    b = bot(clock, tmp_path, made)
    assert boss_makes(b, first=lambda b, ts: card_msg(b, ts, title="@lala.mm的个人主页")) == 1
    tick(b)
    assert searches(b) == [("XHS", NICK), ("DY", NICK)]
    answer(b, real_rows())
    tick(b)
    [question] = told(b)
    assert question.split("\n")[:4] == [
        f"{WHO}的平台号机器人还不知道：老板在群里发的主页「lala.mm」就是聚水潭里的这个号（主页链接里的编号对上了），"
        "可主页的名字和群名对不上，不一定是她：",
        "· 1：小红书「mumu.qq」，号 …1204，UID …4a5b，粉丝 2.3万，LV4，直播场均 5w-10w，还没加进我的达人",
        "同名的小红书号还有 1 个（链接证明不了，只是同名）：",
        "· 2：小红书「mumu.qq」，号 …9901，UID …a2b3，粉丝 300，LV3，直播场均 5w-10w，还没加进我的达人"]
    assert "老板推荐的别的达人" in question and her_links(b) == []


def test_a_card_without_an_id_asks_by_its_name_saying_it_is_the_bosss(clock, tmp_path, made):
    b = bot(clock, tmp_path, made)
    no_id = "https://www.xiaohongshu.com/user/profile/abc"
    assert boss_makes(b, first=lambda b, ts: card_msg(b, ts, url=no_id)) == 1
    [name] = entry(b)["names"]
    assert name["sure"] is True and "bid" not in name
    tick(b)
    answer(b, {"XHS": [frow(XHS_NO, NICK, uid=LINK_ID, fans=23000, level=4)]})
    tick(b)
    assert told(b) == [
        f"{WHO}的平台号机器人还不知道：按老板在群里发的主页的名字「{NICK}」在聚水潭里找到 1 个号，是她的吗？\n"
        "· 1：小红书「mumu.qq」，号 …1204，UID …4a5b，粉丝 2.3万，LV4，直播场均 5w-10w，还没加进我的达人\n"
        "是她的号就回「是这个号 1」：记到她的合作单上，以后寄样单、口令直接用\n"
        "不是就回「不是这个号 1」：以后不再问这个号\n" + FANS_NOTE]
    assert her_links(b) == []


def test_namesakes_without_a_uid_are_all_asked_about_and_nothing_is_recorded(clock, tmp_path, made):
    b = bot(clock, tmp_path, made)
    assert boss_makes(b) == 1
    tick(b)
    answer(b, {"XHS": [frow(XHS_NO, NICK), frow(OTHER_NO, NICK)]})
    tick(b)
    [question] = told(b)
    assert question.startswith(f"{WHO}的平台号机器人还不知道：按老板在群里发的主页的名字「{NICK}」在聚水潭里找到 2 个号，哪个是她的？")
    assert her_links(b) == [] and b.prm.account_find.status()["questions"] == {1: "open", 2: "open"}


def test_an_account_another_creator_has_is_never_recorded_for_her(clock, tmp_path, made):
    b = bot(clock, tmp_path, made)
    other = b.prm.register("wxid_other_creator9", "测试达人乙", "测试")
    b.prm.store.add_creator_link(other["id"], XHS_NO, platform="xhs", uid=LINK_ID, source="register")
    assert boss_makes(b) == 1
    tick(b)
    answer(b, real_rows())
    tick(b)
    assert told(b) == [] and her_links(b) == []


# ── where his card comes from ──────────────────────────────────────────────────────────────────────────────────

def test_a_live_card_of_the_boss_in_a_group_taken_over_as_before_is_kept_and_her_sides_is_not_his(clock, tmp_path,
                                                                                                    made):
    """A group with one person of her side (her deal hangs on her, as before): the watch hands his card on live
    (``_group_message``); a card her side posts is hers as ever (her own links' rules), never the boss's."""
    b = bot(clock, tmp_path, made)
    assert boss_makes(b, members=(ME, BOSS_ID, SIDE), first=lambda b, ts: None) == 1
    assert b.prm.store.boss_group(CHAT)["picked"] == ""
    assert entry(b).get("names") is None
    b.prm.handle({**card_msg(b, b.clock.now), "message_id": "live-1"})
    [name] = entry(b)["names"]
    assert (name["name"], name["boss"], name["bid"]) == (NICK, True, LINK_ID)
    b.prm.handle({**card_msg(b, b.clock.now + 5, title="@lala.mm的个人主页", url=PROFILE_URL.replace(LINK_ID, OTHER_ID),
                             sender=SIDE), "message_id": "live-2"})
    names = {n["name"]: n for n in entry(b)["names"]}
    assert "boss" not in names["lala.mm"] and names["lala.mm"]["id"] == OTHER_ID
    assert b.prm.account_find.boss_links(deal(b)["id"]) == [{"name": NICK, "ids": [LINK_ID], "sure": True}]


def test_a_card_read_back_by_the_card_back_fill_is_kept_as_the_bosss(clock, tmp_path, made):
    """达人资料卡's back-fill of a group linked to her (the reader of 读聊天 with ``senders``: a profile link's ``profile``)
    hands a boss's card to 找平台号 too."""
    backend = CardBackend()
    b = card_setup(clock, tmp_path, made, backend=backend, prm_account_find="on")
    t = b.clock.now - 3 * 86400
    backend.private[GROUP] = [{"id": "c1", "at": t, "who": "老板测试", "kind": "link", "has_image": False,
                               "text": f"[链接：小红书主页「{CARD_TITLE}」]", "sender": BOSS_ID,
                               "profile": {"platform": "xhs", "title": CARD_TITLE, "short": False, "id": LINK_ID}}]
    b.clock.now += 11
    b.prm.account_card.sweep()
    finder = b.prm.account_find
    d = b.prm.store.deal_of(b.her["id"])
    [name] = finder._entry(d["id"])["names"]
    assert (name["name"], name["boss"], name["bid"]) == (NICK, True, LINK_ID)
    assert finder.boss_links(d["id"]) == [{"name": NICK, "ids": [LINK_ID]}]


# ── off ────────────────────────────────────────────────────────────────────────────────────────────────────────

def test_off_his_card_is_kept_nowhere_and_no_task_meta_carries_it(clock, tmp_path, made):
    b = bot(clock, tmp_path, made, prm_account_find="off", prm_tasks="on", prm_draft_context="on")
    assert boss_makes(b) == 1
    assert b.prm.store.meta_value(af.STATE) in (None, "")
    assert b.prm.account_find.boss_links(deal(b)["id"]) == []
    assert b.prm.tasks._boss_links(deal(b)["id"]) == []
    tick(b)
    assert finds(b) == []
