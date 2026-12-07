"""达人资料卡 · 平台号 (PRM_ACCOUNT_CARD, 2026-12-02; src/prm/account_card.py, the hooks in PrmService, ``creator_facts``).

The owner: her ID was usually sent long before (in the boss's private chat, a group, her private chat), and when the
time came the bot asked her for it again.  With the switch on every number said in a chat of hers is kept on her card
(heard), read back once from history, taken from the sample orders the bot keeps (checked), checked in 聚水潭 by the
number (the worker's read-only op of 达人的平台号自己找), asked about once when two disagree, shown and set by the owner
in WeChat; the reader (``known`` / ``uid`` / ``text``) is what the users of the card ask.  Nothing goes to her.

The relay and the PRM service are real (test_prm's Bot, through test_prm_boss_groups' ``make``: a fake WeChat records
every message the bot sends; the group backend is test_prm_boss_groups' fake with the reader of 读聊天 over each chat's
lines, ``CardBackend``); the worker's answers are written by hand in the shape test_prm_account_find uses; the clock is
fake.  Every name, account, UID, waybill and order number here is made up.
"""

import json
import logging
import sqlite3
import time
from unittest.mock import patch

import pytest

from test_picture_text import Ocr, picture
from test_prm import ADMIN, CREATOR, Clock, draft
from test_prm_account_find import answer_of, frow
from test_prm_boss_groups import BOSS_ID, GROUP, GROUP_NAME, ME, MEMBER, Backend, boss_makes, gmsg, make, own
from test_prm_boss_premise import Private, record_line, text_line

from src.prm import account_card as ac
from src.prm import boss_groups as bg
from src.prm import account_find as af
from src.prm import picture_text as P
from src.prm import platforms
from src.prm.service import SETTLE_SEC
from src.prm.store import SENT, PrmStore
from src.relay.service import job_meta

OTHER_CREATOR = "wxid_creator02"
BOSS_CHAT = BOSS_ID                      # the boss's private chat with this account
DY, DY2, XHS = "dy_mei_0001", "dy_mei_0002", "xhs_mei_0003"
UID, UID2 = "5100000000000011", "5100000000000022"


class CardBackend(Private, Backend):
    """test_prm_boss_groups' fake with the reader of 读聊天 over ``private`` (chat -> lines, oldest first) that honours
    ``before`` (a page of the ``last`` lines written before it) and says whether older lines are left (``more``)."""

    def chat_lines(self, chat, last=30, before=None, senders=False, mentions=False):
        self.peeks.append((chat, last, before))
        if self.broken == "none":
            return None
        lines = [dict(line) for line in self.private.get(chat, []) if before is None or line["at"] < before]
        page = lines[-last:]
        return {"lines": page, "more": len(lines) > len(page)}


@pytest.fixture
def clock():
    return Clock(time.mktime((2026, 12, 2, 10, 0, 0, 0, 0, -1)))


@pytest.fixture
def made():
    bots = []
    yield bots.append
    for b in bots:
        b.prm.stop()
        b.relay.stop()


def setup(clock, tmp_path, made, *, on=True, backend=None, group=True, **prm):
    """The bot (PRM_BOSS_GROUPS on), PRM_ACCOUNT_CARD ``on``, 小美 registered, the boss's group linked to her (its 开场白
    job put away) unless ``group`` is False."""
    if on:
        prm["prm_account_card"] = "on"
    b = make(clock, tmp_path, backend=backend if backend is not None else CardBackend(), **prm)
    made(b)
    b.her = b.prm.register(CREATOR, "小美", "测试达人")
    if group:
        assert boss_makes(b) == 1
        job = b.relay.store.latest_open(GROUP, drafts_only=True, system=False)
        if job is not None:
            b.relay.store.cancel_if_pending(job["id"], b.clock.now)
    return b


def card(b):
    return b.prm.account_card


def pid(b, wxid=CREATOR):
    return b.prm.store.party_by_wxid(wxid, include_inactive=True)["id"]


def facts(b, wxid=CREATOR):
    return {(f["kind"], f["value"]): f for f in b.prm.store.facts(pid(b, wxid))}


def her(b, text, **kw):
    b.prm.handle(b.msg(text, **kw))


def admin_msg(b, text, **kw):
    return {"message_id": f"a{time.time_ns()}", "chat_id": ADMIN, "sender_id": ADMIN, "content": text, "msg_type": 1,
            "is_group": False, "timestamp": b.clock.now, **kw}


def command(b, text, **kw):
    """The admin types ``text`` in his own chat: the card's answer (None: no command of the card's)."""
    run = card(b).admin_command(text, admin_msg(b, text, **kw))
    return None if run is None else run()


def sweep(b, secs=ac.ROUND_SEC + 1):
    b.clock.now += secs
    card(b).sweep()


def card_jobs(b):
    return [{**j, "meta": job_meta(j)} for j in b.relay.store.list_jobs(limit=200) if j["chat_id"] == ac.CHAT]


def answer(b, rows=None, stopped=None, text=None):
    """The worker takes the card's look-up job (her draft jobs before it answered with a draft) and answers it."""
    b.clock.now += SETTLE_SEC + 1
    for _ in range(10):
        job = b.relay.next_job(0, ("prm",))
        assert job is not None
        if job["id"] == (card(b)._load()["job"] or {}).get("id"):
            break
        b.finish(job["id"], draft())
    b.finish(job["id"], text=text if text is not None else json.dumps(answer_of(job, rows, stopped)))
    return job


def admin_texts(b):
    return [t for c, t in b.texts if c == ADMIN]


def told(b):
    """The lines owed to the admin's chat go out (BossGroups' queue)."""
    b.clock.now += 61
    b.prm.boss_groups._tell_owed(b.clock.now)
    return admin_texts(b)


def day(at):
    return time.strftime("%m-%d", time.localtime(at))


# ── the switch, the table ───────────────────────────────────────────────────────

def test_the_table_is_made_on_open_even_for_an_old_database_and_with_the_switch_off(tmp_path):
    path = tmp_path / "prm.db"
    PrmStore(str(path)).close()
    conn = sqlite3.connect(path)
    conn.execute("DROP TABLE creator_facts")
    conn.commit()
    conn.close()
    store = PrmStore(str(path))
    cols = [r[1] for r in store._conn.execute("PRAGMA table_info(creator_facts)").fetchall()]
    assert cols == ["id", "party_id", "kind", "value", "state", "source", "who", "chat_id", "said_at", "noted_at",
                    "detail"]
    assert store.facts() == []


def test_switched_off_nothing_is_heard_read_looked_up_asked_or_stored_and_the_commands_are_none(clock, tmp_path,
                                                                                                made, caplog):
    """Off: the same lines (her private chat, the group: her, the boss, ours) make the same jobs, the same messages and
    the same rows as a bot without the switch; the backend's reader is never asked; no card job, no row, no prm_meta;
    the reader gives nothing; the commands are no commands; the log says nothing of it."""
    caplog.set_level(logging.INFO, logger="src.prm")
    seen = []
    for n, prm in enumerate(({"prm_account_card": "off"}, {})):
        backend = CardBackend()
        backend.private[CREATOR] = [text_line(clock.now - 3600, f"抖音号 {DY}", sender=CREATOR)]
        b = setup(Clock(clock.now), tmp_path / str(n), made, on=False, backend=backend, **prm)
        her(b, f"我的抖音号：{DY}")
        b.prm.handle(gmsg(b, f"小红书号 {XHS}"))
        b.prm.handle(gmsg(b, f"她的 UID {UID}", sender=BOSS_ID))
        b.prm.on_own_message(own(b, f"抖音号 {DY2}"))
        for _ in range(3):
            sweep(b)
            b.prm.tick()
        jobs = [(j["chat_id"], j["text"], j["meta"]) for j in b.relay.store.list_jobs(limit=100)]
        seen.append((jobs, list(b.texts)))
        assert b.prm.store.facts() == [] and b.prm.store.meta_value(ac.STATE) is None
        assert not card(b).on and card(b).known(pid(b)) == [] and card(b).uid(pid(b)) == "" and card(b).text(pid(b)) == []
        assert backend.peeks == [] and card_jobs(b) == []
        assert command(b, "资料卡 小美") is None and command(b, f"号 小美 抖音号 {DY}") is None
        assert command(b, "号 小美 1") is None and command(b, "号 小美 不对") is None
    assert seen[0] == seen[1]
    assert "资料卡" not in caplog.text


# ── hearing ─────────────────────────────────────────────────────────────────────

def test_her_private_chat_a_record_she_forwards_and_our_line_there_are_heard(clock, tmp_path, made):
    b = setup(clock, tmp_path, made, group=False)
    said_at = b.clock.now
    her(b, f"我的抖音号：{DY}")
    record = {"title": "小美和测试商务的聊天记录", "count": 2, "partial": False,
              "items": [{"name": "测试商务", "text": "她的资料发你", "ids": []},
                        {"name": "小美", "text": f"小红书号 {XHS}", "ids": []}]}
    b.clock.now += 30
    b.prm.handle(b.msg("[聊天记录]", msg_type=49, special={"type": "19", "title": record["title"], "record": record}))
    b.clock.now += 30
    b.prm.on_own_message({"message_id": "own-p1", "chat_id": CREATOR, "sender_id": ME, "content": f"UID：{UID}",
                          "msg_type": 1, "is_group": False, "timestamp": b.clock.now})
    got = facts(b)
    assert set(got) == {(ac.DY_NO, DY), (ac.XHS_NO, XHS), (ac.DY_UID, UID)}
    one = got[(ac.DY_NO, DY)]
    assert (one["state"], one["source"], one["who"], one["chat_id"], one["said_at"], one["detail"]) == (
        "heard", "private", "她", CREATOR, said_at, {})
    assert got[(ac.XHS_NO, XHS)]["detail"] == {"record": True}
    assert (got[(ac.DY_UID, UID)]["who"], got[(ac.DY_UID, UID)]["source"]) == ("我们", "private")
    froms = {(e["no"] or e["uid"]): e["from"] for e in card(b).known(pid(b))}
    assert froms == {DY: "她在私聊里发的", XHS: "她在私聊里发的（聊天记录里）", UID: "我们在私聊里发的"}


def test_in_her_group_her_her_side_the_boss_and_ours_are_heard_with_the_groups_name(clock, tmp_path, made):
    """Her line, a member of her side (PRM_GROUP_HER_SIDE off: still her side for the card), the boss, this account by
    hand: each with its who and ``from``; ``detail.chat_name`` the group's name (amendment 1)."""
    b = setup(clock, tmp_path, made)
    b.prm.handle(gmsg(b, f"抖音号 {DY}"))
    b.clock.now += 5
    b.prm.handle(gmsg(b, f"我是她助理，她小红书号：{XHS}", sender=MEMBER))
    b.clock.now += 5
    b.prm.handle(gmsg(b, f"她的UID {UID}", sender=BOSS_ID))
    b.clock.now += 5
    b.prm.on_own_message(own(b, f"抖音号 {DY2}"))
    got = facts(b)
    assert {k: (f["who"], f["source"], f["chat_id"]) for k, f in got.items()} == {
        (ac.DY_NO, DY): ("她", "group", GROUP), (ac.XHS_NO, XHS): ("她那边", "group", GROUP),
        (ac.DY_UID, UID): ("老板", "group", GROUP), (ac.DY_NO, DY2): ("我们", "group", GROUP)}
    assert {f["detail"].get("chat_name") for f in got.values()} == {GROUP_NAME}
    froms = {(e["no"] or e["uid"]): e["from"] for e in card(b).known(pid(b))}
    assert froms == {DY: "她在群里发的", XHS: "她那边在群里发的", UID: "老板在群里发的", DY2: "我们在群里发的"}


def test_her_three_party_group_is_heard_with_its_name_from_her_deal(clock, tmp_path, made):
    """Her 三方群 (「拉三方群」 made it: no boss_groups row): every line read-only, heard by who wrote it (here an operator
    of ours on another account, and this account by hand); ``detail.chat_name`` the name her deal keeps (amendment 1)."""
    from src.prm import three_party

    chat = "500000001@chatroom"
    b = setup(clock, tmp_path, made, group=False)
    deal = b.prm.store.deal_of(pid(b))
    b.prm.store.update_deal(deal["id"], b.clock.now, three_party={"state": three_party.CREATED, "chat": chat,
                                                                  "name": "小美 品牌 三方对接群", "by": "bot"})
    b.prm.handle({**gmsg(b, f"她的抖音号 {DY}", sender=BOSS_ID, chat=chat), "group_name": ""})
    b.prm.on_own_message(own(b, f"小红书号 {XHS}", chat=chat))
    got = facts(b)
    assert {k: (f["who"], f["chat_id"], f["detail"]) for k, f in got.items()} == {
        (ac.DY_NO, DY): ("老板", chat, {"chat_name": "小美 品牌 三方对接群"}),
        (ac.XHS_NO, XHS): ("我们", chat, {"chat_name": "小美 品牌 三方对接群"})}


def test_a_line_of_another_registered_creator_in_her_group_is_never_hers(clock, tmp_path, made):
    b = setup(clock, tmp_path, made)
    b.prm.register(OTHER_CREATOR, "小兰", "测试达人")
    b.prm.handle(gmsg(b, f"我的抖音号 {DY2}", sender=OTHER_CREATOR))
    assert facts(b) == {}


def test_numbers_read_off_her_picture_and_off_a_records_picture_are_heard_as_read_off_a_picture(clock, tmp_path, made):
    """PRM_PICTURE_TEXT: her picture's words (an 18-digit UID that looks like an ID number: masked in her job, the card
    puts her placeholders back first), a record's picture in the group (``record`` too)."""
    backend = CardBackend()
    b = setup(clock, tmp_path, made, backend=backend)
    id_like = "000000199001011234"                                   # (made up; the shape of an ID number)
    b.prm.picture_text = P.PictureText(Ocr(["小美的主页", f"抖音 UID：{id_like}", "粉丝 1.2万"]))
    path = picture(tmp_path, "wechat-图片-1.jpg.png")
    with patch("src.relay.service.resolve", return_value=(str(path), "图片-1.jpg", "")):
        b.prm.handle(b.msg("[图片]", msg_type=3))
    job = b.relay.store.latest_open(CREATOR, drafts_only=True, system=False)
    assert "〈证件1〉" in job["text"] and id_like not in job["text"]
    got = facts(b)
    assert (ac.DY_UID, id_like) in got, got
    one = got[(ac.DY_UID, id_like)]
    assert (one["source"], one["who"], one["detail"]) == ("picture", "她", {"picture": True})
    b.prm.picture_text = P.PictureText(Ocr(["小红书号：", XHS]))
    record = {"title": "群聊的聊天记录", "count": 2, "partial": False,
              "items": [{"name": "测试商务", "text": "她主页", "ids": []}, {"name": "测试商务", "text": "[图片]", "ids": []}]}
    msg = gmsg(b, "[聊天记录]", msg_type=49, special={"type": "19", "title": record["title"], "record": record})
    backend.files[(GROUP, msg["message_id"], "2")] = picture(tmp_path, "rec.png", colour=(1, 2, 3))
    b.prm.handle(msg)
    pic = facts(b)[(ac.XHS_NO, XHS)]
    assert (pic["source"], pic["who"]) == ("picture", "她")
    assert pic["detail"] == {"picture": True, "record": True, "chat_name": GROUP_NAME}
    froms = {(e["no"] or e["uid"]): e["from"] for e in card(b).known(pid(b))}
    assert froms == {id_like: "她在私聊里发的（图上认出来的）", XHS: "她在群里发的（聊天记录里）（图上认出来的）"}


def test_what_a_boss_forwarded_privately_is_heard_as_his_with_his_chat(clock, tmp_path, made):
    """PRM_BOSS_PREMISE reads his records about her when the group is linked: the card hears their typed words and the
    words read off their pictures, source boss_dm, 老板, his chat; ``from`` 老板转来的聊天记录里的."""
    from test_prm_boss_premise import PREMISE, PROFILE, forwards

    backend = CardBackend()
    b = make(clock, tmp_path, backend=backend, prm_account_card="on", prm_boss_premise="on")
    made(b)
    b.prm.picture_text = P.PictureText(Ocr(PROFILE))
    assert b.prm.boss_groups.scan() == 0
    items = [*PREMISE[:3], ("小美", f"我抖音号 {DY}", []), PREMISE[3]]
    forwards(b, items, shot=None)
    line = backend.private[BOSS_CHAT][-1]
    backend.files[(BOSS_CHAT, line["id"], "5")] = picture(tmp_path, "profile.png")
    assert boss_makes(b) == 1
    got = facts(b)
    assert {k: (f["source"], f["who"], f["chat_id"], f["said_at"]) for k, f in got.items()} == {
        (ac.DY_NO, DY): ("boss_dm", "老板", BOSS_CHAT, line["at"]),
        (ac.XHS_NO, "xiaomei_01"): ("boss_dm", "老板", BOSS_CHAT, line["at"])}
    assert got[(ac.DY_NO, DY)]["detail"] == {"record": True}
    assert got[(ac.XHS_NO, "xiaomei_01")]["detail"] == {"record": True, "picture": True}
    froms = {e["no"]: e["from"] for e in card(b).known(pid(b))}
    assert froms == {DY: "老板转来的聊天记录里的", "xiaomei_01": "老板转来的聊天记录里的（图上认出来的）"}


def test_what_a_boss_asks_privately_about_her_is_heard_as_his(clock, tmp_path, made):
    """PRM_BOSS_DM: his ask about her (a record of product pages, her ERP card's picture, his line): her number read off
    the card's picture is heard, source boss_dm, 老板, his chat, the picture's own time."""
    import test_prm_boss_dm as dm

    b = dm.setup(clock, tmp_path, prm_account_card="on")
    made(b)
    party = b.prm.register(CREATOR, "小美", "")
    deal = b.prm.store.deal_of(party["id"])
    b.prm.store.update_deal(deal["id"], b.clock.now, premise={"accounts": {"xhs": {"no": dm.XHS, "source": "text",
                                                                                     "at": b.clock.now}}})
    dm.first_look(b)
    _, picture_line, _ = dm.real_case(b, tmp_path, at=b.clock.now - 60)
    dm.look(b)
    dm.settle(b)
    assert dm.dm_jobs(b)
    fact = facts(b)[(ac.XHS_NO, dm.XHS)]
    assert (fact["source"], fact["who"], fact["chat_id"], fact["said_at"], fact["detail"]) == (
        "boss_dm", "老板", BOSS_CHAT, picture_line["at"], {"picture": True})
    assert [(e["no"], e["from"]) for e in card(b).known(party["id"])] == [(dm.XHS, "老板转来的聊天记录里的（图上认出来的）")]


@pytest.mark.parametrize("text", [
    "电话 13800001234", "13800001234", "+8613800001234", "〈手机1〉",                     # phones
    "SF1234567890123", "751234567890123", "JDV012345678901", "YT1234567890",              # waybills
    "YP2026120100001", "6912345678901234567", "3712345678901234567",                     # order numbers, item ids
    "A7269901004A-F", "A72699010",                                                      # hat codes
    "https://v.douyin.com/abCdEf12/", "xhslink.com/a/AbCdEf123",                        # links
    "12345", "abcdef", "就这个号吧 abc123", "微信号 wx_mei_0001", "收到啦12点前发",          # not one token / words
])
def test_what_is_never_an_account(text):
    assert ac.numbers_in(text) == [], text


def test_what_is_an_account_labelled_or_a_bare_line():
    assert ac.numbers_in(f"抖音号：{DY}\n小红书号是 {XHS}\nUID {UID}") == [        # (premise's order of kinds)
        (ac.XHS_NO, XHS), (ac.DY_NO, DY), (ac.DY_UID, UID)]
    # (tasks._LABELLED's other labels, in its order: a test keeps account_card's kinds in step)
    assert ac.numbers_in("抖音账号 dy_acct_0009 红书号 xhs_acct_0008") == [(ac.XHS_NO, "xhs_acct_0008"),
                                                                       (ac.DY_NO, "dy_acct_0009")]
    assert ac.numbers_in("dy_bare_0007") == [("", "dy_bare_0007")]
    assert ac.numbers_in("123456789") == [("", "123456789")]
    assert ac.numbers_in("账号 dy_bare_0006") == [("", "dy_bare_0006")]
    assert ac.numbers_in("dy_bare_0007", bare=False) == []        # (a picture's words: labelled numbers only)
    assert ac.numbers_in("抖音号 13800001234") == []                 # (a phone after a label is none either)


def test_a_waybill_or_an_order_number_the_bot_keeps_is_never_noted(clock, tmp_path, made):
    b = setup(clock, tmp_path, made, group=False)
    b.prm.store.add_hand_sample("JSTO99887766", platform="DY", account="", nickname="", applied_at=b.clock.now,
                                status="", state="waiting", now=b.clock.now)
    b.prm.store.update_hand_sample("JSTO99887766", waybill="ZT99887766")
    her(b, "JSTO99887766")
    her(b, "ZT99887766")
    b.clock.now += 120
    her(b, "dy_bare_0007")
    assert facts(b) == {}
    assert [x["value"] for x in card(b)._load()["bare"][str(pid(b))]] == ["dy_bare_0007"]


# ── back-fill ───────────────────────────────────────────────────────────────────

def history(b, backend):
    """Her history: her private chat (hers, ours, the bot's own sent draft), the group (hers, her side's, the boss's),
    the boss's private chat (a record about her, a record about nobody of hers), all of the last days."""
    t = b.clock.now - 5 * 86400
    backend.private[CREATOR] = [text_line(t, f"抖音号 {DY}", sender=CREATOR), text_line(t + 60, "123", sender=CREATOR),
                                text_line(t + 120, f"小红书号 {XHS}", sender=ME)]
    backend.private[GROUP] = [text_line(t + 200, f"UID {UID}", sender=BOSS_ID),
                              text_line(t + 300, f"抖音号 {DY2}", sender=MEMBER)]
    backend.private[BOSS_CHAT] = [record_line(t + 400, [("小美", f"小红书号 xhs_boss_0004", [])], title="老板测试和小美的聊天记录"),
                                  record_line(t + 500, [("路人", "抖音号 dy_stranger_0005", [])], title="老板测试和路人的聊天记录")]
    return t


def test_back_fill_once_paced_resumed_after_a_restart_and_a_group_linked_later(clock, tmp_path, made, monkeypatch):
    from test_prm_boss_groups import restart

    monkeypatch.setattr(ac, "FILL_PER_ROUND", 2)
    backend = CardBackend()
    b = setup(clock, tmp_path, made, backend=backend, on=False)
    t = history(b, backend)
    # (the switch turned on: the same database, a new run)
    b.prm._config.prm_account_card = "on"
    b = restart(b, backend)
    made(b)
    sweep(b)
    assert [p[0] for p in backend.peeks] == [CREATOR, GROUP]           # (two chats a round: her private chat first)
    got = facts(b)
    assert {k: (f["who"], f["source"], f["said_at"]) for k, f in got.items()} == {
        (ac.DY_NO, DY): ("她", "private", t), (ac.XHS_NO, XHS): ("我们", "private", t + 120),
        (ac.DY_UID, UID): ("老板", "group", t + 200), (ac.DY_NO, DY2): ("她那边", "group", t + 300)}
    assert got[(ac.DY_NO, DY2)]["detail"] == {"chat_name": GROUP_NAME}
    b = restart(b, backend)                                          # (a restart: the boss's chat is still to read)
    made(b)
    sweep(b)
    assert backend.peeks[-1][0] == BOSS_CHAT
    boss = facts(b)[(ac.XHS_NO, "xhs_boss_0004")]
    assert (boss["source"], boss["who"], boss["said_at"]) == ("boss_dm", "老板", t + 400)
    assert (ac.DY_NO, "dy_stranger_0005") not in facts(b)
    peeks = len(backend.peeks)
    sweep(b)
    assert len(backend.peeks) == peeks                                # (read once: nothing again)
    # a group linked to her later is read back once
    other = "200000009@chatroom"
    backend.private[other] = [text_line(b.clock.now - 60, f"抖音号 dy_later_0006", sender=CREATOR)]
    b.prm.store.add_boss_group(other, name="小美二群", found_at=b.clock.now, state=bg.LINKED,
                               members=[{"wxid": CREATOR, "name": "小美"}], boss=[])
    b.prm.store.update_boss_group(other, party_id=pid(b), deal_id=b.prm.store.deal_of(pid(b))["id"])
    sweep(b)
    assert (ac.DY_NO, "dy_later_0006") in facts(b) and backend.peeks[-1][0] == other


def test_back_fill_reads_pages_within_its_lines_and_days_and_never_the_bots_own_drafts(clock, tmp_path, made,
                                                                                      monkeypatch):
    monkeypatch.setattr(ac, "FILL_PAGE", 2)
    monkeypatch.setattr(ac, "FILL_LINES", 5)
    backend = CardBackend()
    b = setup(clock, tmp_path, made, backend=backend, group=False)
    now = b.clock.now
    deal = b.prm.store.deal_of(pid(b))
    packet = b.prm.store.add_packet(deal_id=deal["id"], party_id=pid(b), job_id=None, chat_id=CREATOR, kind="faq",
                                    text="您的抖音号是 dy_said_0009 对吧", attachments=[], intent="", slots={},
                                    stage_proposal="", needs_attention=False, reason="")
    assert b.prm.store.move(packet, ("pending",), SENT, sent_at=now - 3600)
    backend.private[CREATOR] = [
        text_line(now - 100 * 86400, "抖音号 dy_old_0001", sender=CREATOR),          # (older than FILL_DAYS)
        *[text_line(now - 86400 + n, f"小红书号 xhs_line_000{n}", sender=CREATOR) for n in range(1, 8)],
        text_line(now - 3600, "您的抖音号是 dy_said_0009 对吧", sender=ME)]           # (the bot's own draft)
    sweep(b)
    got = sorted(v for _, v in facts(b))
    assert got == ["xhs_line_0005", "xhs_line_0006", "xhs_line_0007"]      # (two pages a round: 4 lines, one ours)
    assert [p[1] for p in backend.peeks] == [2, 2]
    sweep(b)                                                               # (the 5th line: FILL_LINES, done)
    assert len(backend.peeks) == 3 and sorted(v for _, v in facts(b)) == ["xhs_line_0004", *got]
    sweep(b)
    assert len(backend.peeks) == 3


def test_back_fill_without_a_reader_reads_nothing_and_says_so_once(clock, tmp_path, made, caplog):
    caplog.set_level(logging.INFO, logger="src.prm.account_card")
    b = setup(clock, tmp_path, made, backend=Backend())
    for _ in range(3):
        sweep(b)
    assert caplog.text.count("no chat reader") == 1
    assert facts(b) == {}


def test_a_chat_the_reader_cannot_read_is_tried_again_then_left(clock, tmp_path, made):
    backend = CardBackend()
    backend.broken = "none"
    b = setup(clock, tmp_path, made, backend=backend, group=False)
    for _ in range(ac.FILL_TRIES):
        sweep(b, ac.FILL_RETRY_SEC + 1)
    assert len(backend.peeks) == ac.FILL_TRIES
    backend.broken = ""
    sweep(b, ac.FILL_RETRY_SEC + 1)
    assert len(backend.peeks) == ac.FILL_TRIES and card(b)._load()["fill"] == []


# ── 聚水潭's own ──────────────────────────────────────────────────────────────

def sample_packet(b, platform, account, uid="", outcome="FAILED_SOMETHING"):
    deal = b.prm.store.deal_of(pid(b))
    return b.prm.store.add_packet(
        deal_id=deal["id"], party_id=pid(b), job_id=None, chat_id=CREATOR, kind="sample", text="", attachments=[],
        intent="", slots={}, stage_proposal="", needs_attention=False, reason="", status=SENT, tool="jst.sample_order",
        platform={"action": {"action": "jst.sample_order", "creator_platform": platform, "creator_account": account,
                             **({"creator_uid": uid} if uid else {})},
                  "execution": {"outcome": outcome, "created": {"creator_account": account,
                                                                **({"creator_uid": uid} if uid else {})}}})


def test_the_numbers_on_her_sample_orders_the_bot_keeps_are_checked_with_the_orders_last_4(clock, tmp_path, made):
    b = setup(clock, tmp_path, made, backend=Backend(), group=False)
    deal = b.prm.store.deal_of(pid(b))
    packet = sample_packet(b, "xhs", "xhs_order_0010", outcome=platforms.VERIFIED)
    b.prm.store.add_sample_order("JST20261201001", packet_id=packet, deal_id=deal["id"], party_id=pid(b),
                                 made_at=b.clock.now)
    dy_packet = sample_packet(b, "dy", "dy_order_0011", "5100000000000033", outcome=platforms.VERIFIED)
    b.prm.store.add_sample_order("JST20261201002", packet_id=dy_packet, deal_id=deal["id"], party_id=pid(b),
                                 made_at=b.clock.now)
    b.prm.store.add_hand_sample("JSTH55667788", platform="DY", account="dy_hand_0012", nickname="小美",
                                applied_at=b.clock.now, status="", state="waiting", now=b.clock.now)
    b.prm.store.update_hand_sample("JSTH55667788", party_id=pid(b), deal_id=deal["id"], state="filled")
    sweep(b)
    got = facts(b)
    assert {k: (f["state"], f["source"], f["who"], f["chat_id"], f["detail"]) for k, f in got.items()} == {
        (ac.XHS_NO, "xhs_order_0010"): ("checked", "jst", "", "", {"order_tail": "1001"}),
        (ac.DY_NO, "dy_hand_0012"): ("checked", "jst", "", "", {"order_tail": "7788"})}
    # (the bot's verified 抖店 order is the reader's own 寄样单, never copied)
    known = {(e["no"] or e["uid"]): (e["state"], e["from"], e["uid"]) for e in card(b).known(pid(b))}
    assert known == {"dy_order_0011": ("confirmed", "寄样单", "5100000000000033"),
                     "xhs_order_0010": ("confirmed", "寄样单", ""), "dy_hand_0012": ("checked", "聚水潭的寄样单上的", "")}


# ── the check in 聚水潭 ────────────────────────────────────────────────────────

@pytest.mark.parametrize("find", ["off", "on"])
def test_a_heard_number_found_once_is_checked_and_paired_whatever_account_find_says(clock, tmp_path, made, find):
    b = setup(clock, tmp_path, made, backend=Backend(), group=False, prm_account_find=find)
    her(b, f"我的抖音号：{DY}")
    sweep(b)
    job = answer(b, {"DY": [frow(DY, "小美", uid=UID, platform="DY")]})
    assert {k: job["meta"][k] for k in ("op", "searches")} == {
        "op": af.OP, "searches": [{"platform": "DY", "query": DY, "by": "no"}]}         # (nothing else of her)
    assert set(job["meta"]) <= {"op", "searches", "prm_db"}
    fact = facts(b)[(ac.DY_NO, DY)]
    assert fact["state"] == "checked"
    assert {k: fact["detail"][k] for k in ("uid", "nickname", "found")} == {"uid": UID, "nickname": "小美", "found": 1}
    assert card(b).known(pid(b)) == [{"platform": "dy", "no": DY, "uid": UID, "state": "checked", "from": "聚水潭查到的",
                                      "said_at": fact["said_at"], "conflict": False}]
    assert card(b).uid(pid(b)) == UID
    # a UID heard: its 号 a row of its own, the two one entry
    her(b, f"UID {UID2}")
    sweep(b, 3600)
    answer(b, {"DY": [frow(DY2, "小美", uid=UID2, platform="DY")]})
    got = facts(b)
    assert got[(ac.DY_UID, UID2)]["state"] == "checked" and got[(ac.DY_NO, DY2)]["detail"]["uid"] == UID2
    assert [(e["no"], e["uid"], e["state"]) for e in card(b).known(pid(b))] == [(DY2, UID2, "checked"),
                                                                                (DY, UID, "checked")]


def test_none_or_several_found_it_stays_heard_and_a_number_is_looked_up_once_a_week(clock, tmp_path, made):
    b = setup(clock, tmp_path, made, backend=Backend(), group=False)
    her(b, f"小红书号 {XHS}")
    sweep(b)
    answer(b, {"XHS": []})
    assert (facts(b)[(ac.XHS_NO, XHS)]["state"], facts(b)[(ac.XHS_NO, XHS)]["detail"]["found"]) == ("heard", 0)
    her(b, f"UID {UID}")                                              # (two 抖音 accounts with this UID: several)
    sweep(b, 3600)
    answer(b, {"DY": [frow(DY, "小美", uid=UID, platform="DY"), frow(DY2, "小美二号", uid=UID, platform="DY")]})
    assert (facts(b)[(ac.DY_UID, UID)]["state"], facts(b)[(ac.DY_UID, UID)]["detail"]["found"]) == ("heard", 2)
    assert (ac.DY_NO, DY) not in facts(b)
    for _ in range(5):
        sweep(b, 3600)
    assert len(card_jobs(b)) == 2                                     # (not again within 7 days)
    sweep(b, ac.LOOK_AGAIN_SEC)
    assert len(card_jobs(b)) == 3


def test_a_stop_of_jsts_pauses_every_look_up_for_an_hour(clock, tmp_path, made):
    b = setup(clock, tmp_path, made, backend=Backend(), group=False)
    her(b, f"抖音号 {DY}")
    sweep(b)
    answer(b, stopped={"DY": {"verdict": "login", "exit_code": 77, "message": "登录过期"}})
    assert facts(b)[(ac.DY_NO, DY)]["state"] == "heard"
    her(b, f"小红书号 {XHS}")
    for _ in range(5):
        sweep(b, 600)
    assert len(card_jobs(b)) == 1
    sweep(b, 1200)
    assert len(card_jobs(b)) == 2


def test_at_most_a_few_look_ups_an_hour_one_at_a_time_and_a_job_nobody_takes_is_cancelled(clock, tmp_path, made):
    b = setup(clock, tmp_path, made, backend=Backend(), group=False)
    for n in range(6):
        her(b, f"抖音号 dy_many_000{n}")
        b.clock.now += 1
    sweep(b)
    sweep(b)
    assert len(card_jobs(b)) == 1                                     # (one in flight)
    sweep(b, ac.WAIT_SEC)
    assert card_jobs(b)[0]["status"] == "cancelled"
    for _ in range(ac.LOOK_HOUR_MAX + 2):
        sweep(b)
        if card(b)._load()["job"]:
            answer(b, {"DY": []})
    assert len(card_jobs(b)) == ac.LOOK_HOUR_MAX


def test_a_bare_number_becomes_a_row_only_when_jst_knows_it_on_one_platform(clock, tmp_path, made):
    b = setup(clock, tmp_path, made, backend=Backend(), group=False)
    her(b, "dy_bare_0007")
    assert facts(b) == {}
    sweep(b)
    job = answer(b, {"DY": [frow("dy_bare_0007", "小美", uid=UID, platform="DY")], "XHS": []})
    assert [s["platform"] for s in job["meta"]["searches"]] == ["XHS", "DY"]
    fact = facts(b)[(ac.DY_NO, "dy_bare_0007")]
    assert (fact["state"], fact["source"], fact["who"], fact["detail"]["uid"]) == ("checked", "private", "她", UID)
    her(b, "xhs_bare_0008")
    sweep(b, 3600)
    answer(b, {"DY": [], "XHS": []})
    assert (ac.XHS_NO, "xhs_bare_0008") not in facts(b) and card(b)._load()["bare"][str(pid(b))] == []


def test_a_number_another_active_creator_has_is_only_heard_shared_and_left_out(clock, tmp_path, made):
    b = setup(clock, tmp_path, made, backend=Backend(), group=False)
    other = b.prm.register(OTHER_CREATOR, "小兰", "测试达人")
    b.prm.store.add_creator_link(other["id"], DY, platform="dy", source="register")
    her(b, f"抖音号 {DY}")
    fact = facts(b)[(ac.DY_NO, DY)]
    assert (fact["state"], fact["detail"]) == ("heard", {"shared": True})
    assert card(b).known(pid(b)) == []
    sweep(b)
    assert card_jobs(b) == []                                         # (never looked up)
    b.prm.store.add_fact(other["id"], ac.XHS_NO, XHS, state="checked", source="jst", said_at=b.clock.now)
    her(b, f"小红书号 {XHS}")
    assert facts(b)[(ac.XHS_NO, XHS)]["detail"] == {"shared": True} and card(b).known(pid(b)) == []
    b.prm.store.update_party(other["id"], active=False)
    assert [e["no"] for e in card(b).known(pid(b))] == []          # (kept as shared: the flag stays)


# ── known / uid / text ─────────────────────────────────────────────────────────

def test_known_merges_every_source_best_first_pairs_and_says_conflict(clock, tmp_path, made):
    b = setup(clock, tmp_path, made, backend=Backend(), group=False)
    p = pid(b)
    store = b.prm.store
    t = b.clock.now
    store.add_creator_link(p, "dy_link_0001", platform="dy", uid="5100000000000001", source="register", now=t - 500)
    b.prm.creator_directory = lambda: [{"wxid": CREATOR, "platform": "XHS", "platform_no": "xhs_list_0002",
                                        "platform_uid": ""}]
    deal = store.deal_of(p)
    store.update_deal(deal["id"], t, premise={"accounts": {"uid": {"no": "5100000000000005", "source": "text",
                                                                   "at": t - 50}}})
    store.add_fact(p, ac.XHS_NO, "xhs_owner_0003", state="confirmed", source="admin", said_at=t - 100)
    store.add_fact(p, ac.DY_NO, "dy_found_0004", state="checked", source="group", who="她", chat_id=GROUP,
                   said_at=t - 200, detail={"uid": "5100000000000004", "found": 1})
    store.add_fact(p, ac.DY_UID, "5100000000000004", state="heard", source="private", who="她", chat_id=CREATOR,
                   said_at=t - 10)
    store.add_fact(p, ac.DY_NO, "dy_said_0006", state="heard", source="private", who="她", chat_id=CREATOR,
                   said_at=t - 20)
    store.add_fact(p, ac.DY_NO, "dy_wrong_0007", state="rejected", source="private", who="她", chat_id=CREATOR,
                   said_at=t - 30)
    got = card(b).known(p)
    assert got == [
        {"platform": "xhs", "no": "xhs_owner_0003", "uid": "", "state": "confirmed", "from": "你确认过的",
         "said_at": t - 100, "conflict": False},
        {"platform": "dy", "no": "dy_link_0001", "uid": "5100000000000001", "state": "confirmed",
         "from": "合作单上关联的", "said_at": t - 500, "conflict": False},
        {"platform": "xhs", "no": "xhs_list_0002", "uid": "", "state": "confirmed", "from": "达人名单", "said_at": None,
         "conflict": False},
        {"platform": "dy", "no": "dy_found_0004", "uid": "5100000000000004", "state": "checked", "from": "聚水潭查到的",
         "said_at": t - 200, "conflict": False},
        {"platform": "dy", "no": "dy_said_0006", "uid": "", "state": "heard", "from": "她在私聊里发的", "said_at": t - 20,
         "conflict": False},
        {"platform": "dy", "no": "", "uid": "5100000000000005", "state": "heard", "from": "老板转来的聊天记录里的",
         "said_at": t - 50, "conflict": False}]
    assert card(b).uid(p) == "5100000000000001"
    assert card(b).text(p) == [
        f"小红书号 …0003：你确认过（{day(t)}）",
        f"抖音号 …0001（UID …0001）：你确认过（合作单上关联的，{day(t)}）",
        "小红书号 …0002：你确认过（达人名单）",
        f"抖音号 …0004（UID …0004）：聚水潭查到（{day(t)}）",
        f"抖音号 …0006：聊天里说过、还没核（她在私聊里发的，{day(t)}）",
        f"抖音 UID …0005：聊天里说过、还没核（老板转来的聊天记录里的，{day(t)}）"]


def test_two_heard_numbers_of_one_kind_and_nothing_better_are_a_conflict_and_uid_says_nothing(clock, tmp_path, made):
    b = setup(clock, tmp_path, made, backend=Backend(), group=False)
    p = pid(b)
    t = b.clock.now
    b.prm.store.add_fact(p, ac.DY_UID, UID, state="heard", source="private", who="她", chat_id=CREATOR, said_at=t - 20)
    b.prm.store.add_fact(p, ac.DY_UID, UID2, state="heard", source="group", who="老板", chat_id=GROUP, said_at=t - 10)
    b.prm.store.add_fact(p, ac.XHS_NO, XHS, state="heard", source="private", who="她", chat_id=CREATOR, said_at=t)
    got = card(b).known(p)
    assert [(e["platform"], e["uid"] or e["no"], e["conflict"]) for e in got] == [
        ("xhs", XHS, False), ("dy", UID2, True), ("dy", UID, True)]
    assert card(b).uid(p) == ""
    assert card(b).text(p)[1].endswith("；有两个说法，机器人先不用")
    b.prm.store.add_fact(p, ac.DY_NO, DY, state="checked", source="jst", said_at=t)
    assert not any(e["conflict"] for e in card(b).known(p)) and card(b).uid(p) == UID2


def test_an_empty_card_says_so(clock, tmp_path, made):
    b = setup(clock, tmp_path, made, backend=Backend(), group=False)
    assert card(b).known(pid(b)) == [] and card(b).uid(pid(b)) == "" and card(b).text(pid(b)) == ["（没有记下她的平台号）"]


# ── the conflict: asked once ──────────────────────────────────────────────────

def conflict(b):
    """She says one 抖音号 in her private chat, the boss another in the group; both looked up, none found."""
    first = b.clock.now
    her(b, f"抖音号 {DY}")
    b.clock.now += 3600
    b.prm.handle(gmsg(b, f"她抖音号 {DY2}", sender=BOSS_ID))
    sweep(b)
    answer(b, {"DY": []})
    sweep(b, 3600)
    answer(b, {"DY": []})
    return first


def test_two_versions_are_asked_once_verbatim_and_pick_one_answers_it(clock, tmp_path, made, caplog):
    caplog.set_level(logging.INFO, logger="src.prm")
    b = setup(clock, tmp_path, made)
    first = conflict(b)
    second = facts(b)[(ac.DY_NO, DY2)]["said_at"]
    sweep(b)
    sent = told(b)
    assert sent[-1] == ("小美的抖音号有两个说法，机器人先不用：\n"
                        f"1. …0001（{day(first)} 她在私聊里发的）\n"
                        f"2. …0002（{day(second)} 老板在群里发的）\n"
                        "回「号 小美 1」就用第 1 个｜都不对回「号 小美 不对」")
    for _ in range(3):
        sweep(b, 3600)
    assert len([t for t in told(b) if "两个说法" in t]) == 1             # (once)
    assert command(b, "号 小美 3") == "没有第 3 个：回「号 小美 1」到「号 小美 2」，都不对回「号 小美 不对」"
    assert command(b, "号 小美 2") == "好的，小美的抖音号用第 2 个：…0002，另外的不用了"
    got = facts(b)
    assert (got[(ac.DY_NO, DY)]["state"], got[(ac.DY_NO, DY2)]["state"]) == ("rejected", "confirmed")
    assert [(e["no"], e["state"], e["from"]) for e in card(b).known(pid(b))] == [(DY2, "confirmed", "你确认过的")]
    assert command(b, "号 小美 1") == "小美现在没有要你选的平台号（发「资料卡 小美」看她记下的号）"
    her(b, f"抖音号 {DY}")
    assert facts(b)[(ac.DY_NO, DY)]["state"] == "rejected"           # (never noted again)
    assert DY not in caplog.text and DY2 not in caplog.text


def test_none_of_them_answers_it_and_nothing_is_asked_without_an_admin_chat(clock, tmp_path, made):
    b = setup(clock, tmp_path, made)
    conflict(b)
    sweep(b)
    told(b)
    assert command(b, "号 小美 不对") == "好的，小美的这 2 个抖音号都不用了，以后也不再记"
    assert {f["state"] for f in facts(b).values()} == {"rejected"} and card(b).known(pid(b)) == []
    nobody = setup(clock, tmp_path / "x", made, admin_wxid="")
    conflict(nobody)
    sweep(nobody)
    assert told(nobody) == [] and card(nobody)._load()["ask"] == {}


# ── the owner's commands ──────────────────────────────────────────────────────

def test_the_card_and_the_owners_number_in_wechat(clock, tmp_path, made):
    b = setup(clock, tmp_path, made, group=False)
    assert command(b, "资料卡 小美") == "小美的资料卡：\n（没有记下她的平台号）"
    assert command(b, f"号 小美 抖音号 {DY}") == "好的，小美的抖音号记成 …0001（你确认的）：机器人以后用这个"
    assert command(b, f"号 小美 UID：{UID}") == "好的，小美的抖音 UID 记成 …0011（你确认的）：机器人以后用这个"
    assert command(b, "号 小美 小红书号 13800001234") == "「…1234」像是手机号，没记"
    assert command(b, "号 小美 抖音号 a!") == "抖音号要是 4 到 30 位字母、数字或 _ . -：没记"
    assert command(b, "号 小美 UID abc123") == "抖音 UID 要是 6 到 25 位数字：没记"
    fact = facts(b)[(ac.DY_NO, DY)]
    assert (fact["state"], fact["source"], fact["who"], fact["chat_id"]) == ("confirmed", "admin", "", "")
    assert command(b, "资料卡 小美") == ("小美的资料卡：\n"                          # (two numbers he gave: not paired)
                                       f"抖音号 …0001：你确认过（{day(b.clock.now)}）\n"
                                       f"抖音 UID …0011：你确认过（{day(b.clock.now)}）")
    # (checked in 聚水潭 like the others, its state kept)
    sweep(b)
    answer(b, {"DY": [frow(DY, "小美", uid=UID, platform="DY")]})
    fact = facts(b)[(ac.DY_NO, DY)]
    assert fact["state"] == "confirmed" and fact["detail"]["found"] == 1
    assert command(b, "资料卡 美") == "名字至少写两个字（她在名单里的名字）：没做"
    assert command(b, "资料卡 小红") == "没有达人对得上「小红」（只找名单里在用的达人）"


def test_a_one_character_name_that_is_a_creators_whole_name_is_taken(clock, tmp_path, made):
    """2026-12-07 (the real case: a member of a boss's group taken as her went by a one-character WeChat name; 「号 <it>
    抖音号 …」 got 「名字至少写两个字」): one character is taken when it is exactly one creator's whole 称呼; a piece of a
    longer name (「美」 of 小美) still is not, nor one two creators share."""
    b = setup(clock, tmp_path, made, group=False)
    b.prm.register("wxid_creator_one", "芊", "")
    assert command(b, f"号 芊 抖音号 {DY}") == "好的，芊的抖音号记成 …0001（你确认的）：机器人以后用这个"
    assert facts(b, "wxid_creator_one")[(ac.DY_NO, DY)]["state"] == "confirmed"
    assert command(b, "资料卡 芊").startswith("芊的资料卡：")
    assert command(b, f"号 美 抖音号 {DY}") == "名字至少写两个字（她在名单里的名字）：没做"
    b.prm.register("wxid_creator_one2", "芊", "")
    assert command(b, "资料卡 芊") == "名字至少写两个字（她在名单里的名字）：没做"
    # (合作单指令 the same: her deal by her one-character name)
    assert b.prm.deal_commands.name_ok("芊") is False and b.prm.deal_commands.name_ok("小美") is True


@pytest.mark.parametrize("line", ["资料卡 小美？", "资料卡 小美…", "号 小美 1？", "号 小美 不对…", "号 小美 抖音号 dy_x_0001?",
                                  "资料卡", "号 小美", "号 小美 抖音号", "资料卡小美", "号小美 1", "资料卡 小美吗"])
def test_a_question_a_hesitation_or_a_half_line_is_no_command(clock, tmp_path, made, line):
    b = setup(clock, tmp_path, made, backend=Backend(), group=False)
    assert command(b, line) is None


def test_only_typed_text_in_the_admins_own_chat_counts(clock, tmp_path, made):
    b = setup(clock, tmp_path, made, backend=Backend(), group=False)
    assert card(b).admin_command("资料卡 小美", {**admin_msg(b, "资料卡 小美"), "chat_id": CREATOR,
                                                "sender_id": CREATOR}) is None
    assert card(b).admin_command("资料卡 小美", {**admin_msg(b, "资料卡 小美"), "is_group": True}) is None
    assert command(b, "[语音] 资料卡 小美", msg_type=34) == "资料卡的指令要打字发（语音不算，免得听错）：比如「资料卡 小美」"
    assert command(b, "资料卡 小美", quoted_content="wxid_x: 早") == "引用的消息不算：不引用，直接打字发「资料卡 小美」"
    assert command(b, "资料卡 小美", timestamp=b.clock.now - 3600).startswith("这条「资料卡 小美」是 60 分钟前写的")
    assert command(b, "资料卡 小美\n再看看") == "一条消息只放一个资料卡指令、一行写完：没处理，请分开发"


def test_namesakes_a_piece_of_a_name_and_a_stopped_creator(clock, tmp_path, made):
    b = setup(clock, tmp_path, made, backend=Backend(), group=False)
    b.prm.register(OTHER_CREATOR, "小美美", "测试达人")
    b.prm.store.add_fact(pid(b, OTHER_CREATOR), ac.XHS_NO, XHS, state="confirmed", source="admin", said_at=b.clock.now)
    assert command(b, "资料卡 美美").startswith("小美美的资料卡：\n小红书号 …0003")    # (read only: a piece will do)
    assert command(b, "号 美美 抖音号 dy_x_0001") == "「美美」只是名字的一部分（对得上：小美美）：请写全她的名字再发"
    b.prm.store.update_party(pid(b), active=False)
    assert command(b, "资料卡 小美") == "「小美」是停用的达人，或者合作单已经按规定清过了：没做"


# ── privacy ────────────────────────────────────────────────────────────────────

def test_nothing_reaches_her_and_the_log_shows_a_number_by_its_last_4(clock, tmp_path, made, caplog):
    caplog.set_level(logging.INFO, logger="src.prm")
    b = setup(clock, tmp_path, made)
    conflict(b)
    sweep(b)
    told(b)
    command(b, f"号 小美 小红书号 {XHS}")
    command(b, "资料卡 小美")
    assert {c for c, _ in b.texts} == {ADMIN}
    for number in (DY, DY2, XHS):
        assert number not in caplog.text
        assert all(number not in t for t in admin_texts(b))


def test_the_purge_deletes_her_card_and_a_stopped_creator_keeps_it(clock, tmp_path, made):
    b = setup(clock, tmp_path, made, backend=Backend(), group=False)
    her(b, f"抖音号 {DY}")
    her(b, "dy_bare_0007")
    b.prm.store.update_party(pid(b), active=False)
    assert set(facts(b)) == {(ac.DY_NO, DY)}                        # (stopped: kept)
    b.prm.register(CREATOR, "小美", "测试达人")
    assert [e["no"] for e in card(b).known(pid(b))] == [DY]          # (back on the list: found again)
    counts = b.prm.purge(b.prm.store.deal_of(pid(b)), b.clock.now)
    assert counts.get("account_card") == 1
    assert facts(b) == {} and str(pid(b)) not in card(b)._load()["bare"]


def test_the_help_and_the_commands_list_name_every_form(clock, tmp_path, made):
    from src.admin import AdminCommandHandler

    b = setup(clock, tmp_path, made, backend=Backend(), group=False, prm_wechat_commands="on")
    handler = AdminCommandHandler()
    handler.set_account_card_answers(card(b))
    helped = handler.handle("帮助")
    assert helped.count("资料卡 <名字> / 号 <名字> <编号>|不对 / 号 <名字> 抖音号|小红书号|UID <号码>") == 1
    listed = b.prm.deal_commands._help()
    for said in ("资料卡 名字", "号 名字 抖音号|小红书号|UID 号码", "号 名字 编号 / 号 名字 不对"):
        assert said in listed
