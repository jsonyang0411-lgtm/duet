"""老板私聊交代的事 (PRM_BOSS_DM, 2026-11-25; src/prm/boss_dm.py, PrmService._boss_dm_*; the worker's prompt line in
tests/test_boss_dm_worker.py).

The real case (every detail invented): in his PRIVATE chat with this account the boss forwarded a group's 聊天记录 (seven
product-page screenshots her side sent), sent one picture (her card in the ERP: nickname, 小红书号, region) and wrote one
line: 「按图给她建寄样单」; only afterwards he made a group with her side (ten people, nobody spoke yet).  Nothing came of it:
his private chat is never routed.  With the switch on the bot reads his chat (the read-only reader of 读聊天), says one
ack there, finds (or registers) her creator by the 小红书号 read off his picture, and makes one draft job whose draft always
waits and whose reply goes to HIM; what cannot be a task is one line in the admin's chat.  Then (the operator's
addition) her group gets one 「寄样已安排」 notice, once.

The backend is test_prm_boss_groups' fake with test_prm_boss_premise's reader of the private chats (``chat_lines``,
``record_picture``) and a ``chat_image``; the recognizer answers by the picture's size; the relay and the PRM service are
real.  Every name, id and number is made up: she is 小美, the boss 老板测试, our account 商务号.
"""

import itertools
import json
import time

import pytest

from test_picture_text import picture
from test_prm import ADMIN, CREATOR, Clock, draft
from test_prm_boss_groups import BOSS, BOSS_ID, GROUP, ME, NAMES, Backend, boss_makes, make, restart
from test_prm_boss_premise import Private

from src.prm import boss_dm as D
from src.prm import boss_groups as bg
from src.prm import picture_text as P
from src.prm import premise
from src.prm import record_files
from src.prm.service import PrmService
from src.prm.store import PENDING

XHS = "xiaomei_01"
CARD_SIZE, PAGE_SIZE = (800, 600), (750, 1624)
CARD = ["达人昵称：小美", f"小红书号：{XHS}", "地区：浙江"]
PAGE = ["复古棒球帽", "到手价 ¥199"]
AGENT = "wxid_agent01"                  # her agency's person (in the record, and later in the group)
_IDS = itertools.count(1)


class OcrBy:
    """The recognizer: her ERP card's words for a picture of CARD_SIZE, a product page's for any other."""

    def __init__(self, card=CARD, page=PAGE):
        self.card, self.page, self.calls = list(card), list(page), []

    def __call__(self, image, timeout):
        self.calls.append(image.size)
        return list(self.card if tuple(image.size) == CARD_SIZE else self.page)


class DmBackend(Private, Backend):
    """test_prm_boss_premise's reader of the private chats, and the file of a picture message (``chat_image``)."""

    def __init__(self, *a, **kw):
        super().__init__(*a, **kw)
        self.images: dict = {}

    def chat_image(self, chat, message_id, item=""):
        self.calls.append("chat_image")
        path = self.images.get((chat, message_id))
        return str(path) if path else None


def line(at, kind, text, *, sender=BOSS_ID, **extra):
    return {"id": f"dm{next(_IDS)}", "at": at, "who": "me" if sender == ME else NAMES.get(sender, ""), "kind": kind,
            "text": text, "has_image": kind == "image", "sender": sender, **extra}


def record_of(at, n=7, *, sender=BOSS_ID, who="商务小王"):
    items = [(who, "[图片]", []) for _ in range(n)]
    entries = [{"who": w, "at": "", "kind": "image", "text": t, "pic": str(k)} for k, (w, t, _) in enumerate(items, 1)]
    return line(at, "record", "[聊天记录：群聊的聊天记录]", sender=sender,
                record={"title": "群聊的聊天记录", "count": n, "partial": False, "entries": entries},
                parsed={"title": "群聊的聊天记录", "count": n, "partial": False,
                        "items": [{"name": w, "text": t, "ids": list(i)} for w, t, i in items]})


def says(b, *lines_, chat=BOSS_ID):
    b.backend.private.setdefault(chat, []).extend(lines_)
    return lines_


def real_case(b, tmp_path, *, chat=BOSS_ID, at=None, text="按图给她建寄样单", pages=7):
    """His three messages: the record of seven product pages, her ERP card, the line (a minute apart)."""
    t = b.clock.now - 120 if at is None else at
    rec = record_of(t, pages)
    for k in range(1, pages + 1):
        b.backend.files[(chat, rec["id"], str(k))] = picture(tmp_path / "pages", f"p{k}.png", PAGE_SIZE, (k * 20, 9, 9))
    card = line(t + 30, "image", "[图片]")
    b.backend.images[(chat, card["id"])] = picture(tmp_path, "card.png", CARD_SIZE, (1, 2, 3))
    ask = line(t + 60, "text", text)
    says(b, rec, card, ask, chat=chat)
    return rec, card, ask


def setup(clock, tmp_path, *, on=True, ocr=True, backend=None, **prm):
    if on:
        prm.setdefault("prm_boss_dm", "on")
    b = make(clock, tmp_path, backend=backend or DmBackend(), **prm)
    if ocr:
        b.ocr = OcrBy()
        b.prm.picture_text = P.PictureText(b.ocr)
    return b


@pytest.fixture
def clock():
    return Clock(time.mktime((2026, 11, 25, 10, 0, 0, 0, 0, -1)))


@pytest.fixture
def made():
    bots = []
    yield bots.append
    for b in bots:
        b.prm.stop()
        b.relay.stop()


def look(b, sec=D.LOOK_SEC):
    b.clock.now += sec
    return b.prm.boss_dm.sweep()


def first_look(b):
    """The first look keeps the baseline (nothing earlier counts): made before his messages."""
    look(b)
    assert b.prm.boss_dm.status()["asks"] == {}
    b.clock.now += 120                                     # (his messages come after it)


def settle(b):
    """Past the ask's quiet minute: the job is made."""
    return look(b, D.SETTLE_SEC + 1)


def told_admin(b):
    """The admin's chat as the queue of the bot's own lines sends it."""
    b.prm.boss_groups._told_at = 0.0
    b.prm.boss_groups._tell_owed(b.clock.now)
    return [t for c, t in b.texts if c == ADMIN]


def to(b, chat):
    return [t for c, t in b.texts if c == chat]


def dm_jobs(b, chat=BOSS_ID):
    job = b.relay.store.latest_open(chat, drafts_only=True, system=False)
    return [job] if job else []


def meta_of(job):
    return json.loads(job["meta"]) if isinstance(job["meta"], str) else job["meta"]


def her(b):
    return next(p for p in b.prm.store.parties(include_inactive=True) if D.is_placeholder(p["wxid"]) or
                p["wxid"] == CREATOR)


# ── recognition (pure) ───────────────────────────────────────────────────────

def _m(at, kind, mid=None):
    return {"id": mid or f"x{next(_IDS)}", "at": at, "kind": kind, "text": "照图建单" if kind == "text" else "[图片]",
            "line": {}}


def test_an_ask_is_a_line_with_his_material_from_15_minutes_before_to_5_after():
    t = 10_000.0
    assert D.find_asks([_m(t - 900, "record"), _m(t, "text")], BOSS_ID)                 # 15 minutes before: one
    assert D.find_asks([_m(t, "text"), _m(t + 300, "image")], BOSS_ID)                   # 5 after: one
    assert not D.find_asks([_m(t - 901, "record"), _m(t, "text")], BOSS_ID)
    assert not D.find_asks([_m(t, "text"), _m(t + 301, "image")], BOSS_ID)
    assert not D.find_asks([_m(t, "text")], BOSS_ID)                                     # words only: talk
    assert not D.find_asks([_m(t, "record"), _m(t + 5, "image")], BOSS_ID)               # material only
    [ask] = D.find_asks([_m(t - 60, "record"), _m(t - 30, "image"), _m(t, "text"), _m(t + 90, "text")], BOSS_ID)
    assert len(ask["lines"]) == 2 and len(ask["material"]) == 2 and ask["at"] == t + 90   # (two lines 90 s apart: one)


def test_material_one_ask_took_is_no_other_lines_and_a_key_is_stable():
    t = 10_000.0
    pic = _m(t - 60, "image", "pic1")
    first = _m(t, "text", "l1")
    later = _m(t + 600, "text", "l2")                  # ten minutes on: a line of its own, the picture is taken
    asks = D.find_asks([pic, first, later], BOSS_ID)
    assert [a["lines"][0]["id"] for a in asks] == ["l1"]
    again = D.find_asks([pic, first, later, _m(t + 610, "image", "pic2")], BOSS_ID)
    assert [a["key"] for a in again][0] == asks[0]["key"] and len(again) == 2


def test_his_lines_are_his_own_never_ours_nor_a_cc_task():
    lines = [line(1, "text", "好的老板", sender=ME), line(2, "text", "cc 查一下", sender=BOSS_ID),
             line(3, "voice", "[语音]"), line(4, "text", "照图建单"), line(5, "image", "[图片]"),
             line(6, "text", "别人的", sender="wxid_other")]
    got = D.his_lines(lines, BOSS_ID, "cc")
    assert [(m["kind"], m["text"]) for m in got] == [("text", "照图建单"), ("image", "[图片]")]
    assert [o["text"] for o in D.our_lines(lines, ME)] == ["好的老板"]


@pytest.mark.parametrize("texts,want", [
    (["达人昵称：小美 / 小红书号：xiaomei_01 / 地区：浙江"], "小美"),
    (["小美穿搭 / 小红书号：xiaomei_01"], "小美穿搭"),
    (["粉丝 1.2万 / 小红书号：xiaomei_01"], ""),
    (["小红书号：xiaomei_01"], ""),
])
def test_the_nickname_is_the_one_next_to_her_account(texts, want):
    assert D.nickname_near(texts, XHS) == want


def test_the_admin_line_names_what_came_and_why():
    material = [{"kind": "record"}, {"kind": "image"}]
    assert D.admin_text("老板", material, D.NO_NUMBER_WHY) == (
        "老板 在私聊里交代了一件事（带一份聊天记录和 1 张图），机器人接不了：没认出她的平台号（小红书号 / 抖音号 / 抖音 UID）。请看他的私聊")
    assert D.what_of([{"kind": "image"}, {"kind": "image"}]) == "2 张图"


def test_the_ship_facts_are_names_and_colours_never_a_code():
    record = {"facts": [{"label": "商品", "value": "复古棒球帽（测试店）：HAT-001-BK 黑色 × 1（售价 199，平台库存 9）；"
                                                 "HAT-001-WH 白色 × 1（售价 199，平台库存 9）"},
                        {"label": "快递", "value": "顺丰速运（SF）"}]}
    hats, courier = D.ship_facts(record, {})
    assert hats == ["复古棒球帽（黑色）", "复古棒球帽（白色）"] and courier == "顺丰速运"
    assert D.ship_text(hats, courier) == ("老师好～样品已经安排仓库寄出了：复古棒球帽（黑色）、复古棒球帽（白色）。"
                                          "快递走顺丰速运，单号一出来就发群里～")


# ── the switch off ───────────────────────────────────────────────────────────

def test_switched_off_his_chat_is_never_read_and_nothing_is_said_or_made(clock, tmp_path, made):
    b = setup(clock, tmp_path, on=False)
    made(b)
    real_case(b, tmp_path)
    for _ in range(5):
        look(b, 120)
        b.prm.tick()
    assert b.backend.peeks == [] and b.texts == [] and dm_jobs(b) == []
    assert b.prm.boss_dm.on is False and b.prm.store.meta_value(D.STATE) in (None, "")
    assert b.prm.boss_groups.adopt_hook is None and b.prm.boss_groups.landed_hook is None


# ── the real case ────────────────────────────────────────────────────────────

def test_his_three_messages_make_one_ack_and_one_job_for_him(clock, tmp_path, made):
    b = setup(clock, tmp_path)
    made(b)
    first_look(b)
    rec, card, ask = real_case(b, tmp_path, at=b.clock.now - 90)
    look(b)
    assert to(b, BOSS_ID) == ["好的老板"]                    # the ack, at once
    assert dm_jobs(b) == []                                # (his messages still settling)
    settle(b)
    [job] = dm_jobs(b)
    meta = meta_of(job)
    assert job["chat_id"] == BOSS_ID and job["text"].startswith(D.MARK)
    assert "按图给她建寄样单" in job["text"] and "[聊天记录]" in job["text"]
    assert "小红书号：xiaomei_01" in job["text"]          # (his picture's words, masked as hers: an account stays)
    assert BOSS not in job["text"] and BOSS not in job["meta"]
    assert meta[D.META]["boss"] == "老板" and meta[D.META]["records"] == 1 and meta[D.META]["pictures"] == 1
    assert meta[premise.KEY] == [{"kind": "xhs", "no": XHS, "source": "picture"}]
    pics = meta[record_files.KEY]
    assert len(pics) == 8 and len(b.relay.store.files(job["id"])) == 8
    assert {p["by"] for p in pics} == {D.BY_RECORD, D.BY_OWN}
    assert [p["who"] for p in pics if p["by"] == D.BY_OWN] == ["老板"]
    for key in ("sent", "history", "night", "late", "recent_chat"):
        assert key not in meta
    # her creator: registered by the bot (nobody had the number), named by the card, a placeholder wxid
    party = her(b)
    assert D.is_placeholder(party["wxid"]) and party["name"] == "小美" and meta["party_id"] == party["id"]
    deal = b.prm.store.deal_of(party["id"])
    assert deal["premise"]["accounts"]["xhs"]["no"] == XHS
    kinds = [ev["kind"] for ev in b.prm.store.events(deal["id"], limit=20)]
    assert kinds.count(D.EVENT) == 2                       # (registered; the job)
    # nothing to her, nothing twice
    for _ in range(4):
        look(b, 120)
    assert to(b, BOSS_ID) == ["好的老板"] and len(b.relay.store.list_jobs(limit=50)) == 1
    assert told_admin(b) == []


def test_an_operator_who_answered_him_by_hand_first_gets_no_ack_and_none_after_ten_minutes(clock, tmp_path, made):
    b = setup(clock, tmp_path)
    made(b)
    first_look(b)
    real_case(b, tmp_path, at=b.clock.now - 90)
    says(b, line(b.clock.now - 5, "text", "收到老板，我来弄", sender=ME))
    look(b)
    assert to(b, BOSS_ID) == []
    settle(b)
    assert len(dm_jobs(b)) == 1                            # (the job all the same)
    # an ack WeChat does not take is tried until ten minutes after his line, then given up
    b2 = setup(Clock(clock.now), tmp_path / "b2", send_ok=False)
    made(b2)
    first_look(b2)
    real_case(b2, tmp_path / "b2", at=b2.clock.now - 30)
    look(b2)
    look(b2)
    assert to(b2, BOSS_ID) == ["好的老板"] * 2              # (two tries WeChat did not take)
    b2.send_ok = True
    b2.clock.now += D.ACK_LATE_SEC
    look(b2)
    assert to(b2, BOSS_ID) == ["好的老板"] * 2              # (ten minutes after his line: none any more)
    [entry] = b2.prm.boss_dm.status()["asks"].values()
    assert entry["ack"] == "skipped"


def test_the_ack_is_the_setting_and_none_when_it_is_empty(clock, tmp_path, made):
    b = setup(clock, tmp_path, prm_boss_dm_ack="收到老板")
    made(b)
    first_look(b)
    real_case(b, tmp_path, at=b.clock.now - 60)
    look(b)
    assert to(b, BOSS_ID) == ["收到老板"]
    b2 = setup(Clock(clock.now), tmp_path / "b2", prm_boss_dm_ack="")
    made(b2)
    first_look(b2)
    real_case(b2, tmp_path / "b2", at=b2.clock.now - 60)
    look(b2)
    settle(b2)
    assert to(b2, BOSS_ID) == [] and len(dm_jobs(b2)) == 1


def test_our_own_ack_read_back_is_ours_not_an_operators(clock, tmp_path, made):
    b = setup(clock, tmp_path)
    made(b)
    first_look(b)
    real_case(b, tmp_path, at=b.clock.now - 60)
    look(b)
    says(b, line(b.clock.now + 1, "text", "好的老板", sender=ME))          # (WeChat shows the ack)
    assert not b.prm.boss_dm._by_hand_after(BOSS_ID, D.our_lines(b.backend.private[BOSS_ID], ME), b.clock.now - 60)
    says(b, line(b.clock.now + 2, "text", "我看看", sender=ME))
    assert b.prm.boss_dm._by_hand_after(BOSS_ID, D.our_lines(b.backend.private[BOSS_ID], ME), b.clock.now - 60)


# ── nothing happens ──────────────────────────────────────────────────────────

def test_words_alone_material_alone_and_lines_from_before_the_switch_make_nothing(clock, tmp_path, made):
    b = setup(clock, tmp_path)
    made(b)
    says(b, line(b.clock.now - 3600, "record", "[聊天记录]"), line(b.clock.now - 3590, "text", "上次那个"))
    first_look(b)                                          # (from before the switch first ran: never an ask)
    says(b, line(b.clock.now, "text", "辛苦了"))
    look(b, 400)
    says(b, record_of(b.clock.now), line(b.clock.now + 5, "image", "[图片]"))
    for _ in range(20):
        look(b, 60)
    assert b.texts == [] and dm_jobs(b) == [] and b.prm.boss_dm.status()["asks"] == {}
    assert told_admin(b) == []


def test_another_persons_chat_and_a_namesake_of_the_boss_are_never_read(clock, tmp_path, made):
    b = setup(clock, tmp_path)
    made(b)
    first_look(b)
    real_case(b, tmp_path, chat="wxid_someone", at=b.clock.now - 60)
    look(b)
    settle(b)
    assert all(chat == BOSS_ID for chat, _, _ in b.backend.peeks)
    assert b.texts == [] and dm_jobs(b, "wxid_someone") == []
    # two contacts are called 老板测试: none is the boss, nobody's chat is read
    b2 = setup(Clock(clock.now), tmp_path / "b2", backend=DmBackend(contacts={BOSS: None}))
    made(b2)
    real_case(b2, tmp_path / "b2", at=b2.clock.now - 60)
    look(b2)
    settle(b2)
    assert b2.backend.peeks == [] and b2.texts == []


def test_the_admin_being_the_boss_is_not_read_at_all(clock, tmp_path, made):
    b = setup(clock, tmp_path, admin_wxid=BOSS_ID)
    made(b)
    real_case(b, tmp_path, at=b.clock.now - 60)
    look(b)
    settle(b)
    assert b.backend.peeks == [] and b.texts == [] and dm_jobs(b) == []


def test_lines_read_late_make_no_ask_no_ack_only_one_admin_line(clock, tmp_path, made):
    b = setup(clock, tmp_path)
    made(b)
    first_look(b)
    b.clock.now += 3600                                    # (the bot was off an hour)
    real_case(b, tmp_path, at=b.clock.now - 20 * 60)       # (written while it was off)
    look(b)
    settle(b)
    assert to(b, BOSS_ID) == [] and dm_jobs(b) == []
    assert told_admin(b) == [D.admin_text("老板", [{"kind": "record"}, {"kind": "image"}], D.LATE_WHY)]
    restart(b, DmBackend())
    b.backend.private = {BOSS_ID: []}
    look(b)
    assert told_admin(b) == [D.admin_text("老板", [{"kind": "record"}, {"kind": "image"}], D.LATE_WHY)]   # (once)


# ── whose it is ──────────────────────────────────────────────────────────────

def test_a_registered_creator_with_that_number_gets_it_and_nobody_is_registered(clock, tmp_path, made):
    b = setup(clock, tmp_path)
    made(b)
    party = b.prm.register(CREATOR, "小美", "")
    deal = b.prm.store.deal_of(party["id"])
    b.prm.store.update_deal(deal["id"], b.clock.now, premise={"accounts": {"xhs": {"no": XHS, "source": "text",
                                                                                     "at": b.clock.now}}})
    first_look(b)
    real_case(b, tmp_path, at=b.clock.now - 60)
    look(b)
    settle(b)
    [job] = dm_jobs(b)
    assert meta_of(job)["party_id"] == party["id"] and len(b.prm.store.parties()) == 1


@pytest.mark.parametrize("case", ["no_number", "no_ocr", "two_numbers", "two_creators", "stopped"])
def test_when_nobody_can_be_told_the_admin_gets_one_line(clock, tmp_path, made, case):
    b = setup(clock, tmp_path, ocr=case != "no_ocr")
    made(b)
    if case == "no_number":
        b.ocr.card = ["达人昵称：小美", "地区：浙江"]
    if case == "two_numbers":
        b.ocr.card = [f"小红书号：{XHS}", "小红书号：other_02"]
    for n, wxid in enumerate(("wxid_aaa01", "wxid_bbb02")[:2 if case == "two_creators" else 1 if case == "stopped" else 0]):
        p = b.prm.register(wxid, f"达人{n}", "")
        d = b.prm.store.deal_of(p["id"])
        b.prm.store.update_deal(d["id"], b.clock.now, premise={"accounts": {"xhs": {"no": XHS, "source": "text",
                                                                                    "at": 1}}})
        if case == "stopped":
            b.prm.store.update_party(p["id"], active=False)
    first_look(b)
    real_case(b, tmp_path, at=b.clock.now - 60)
    look(b)
    settle(b)
    look(b, D.AHEAD_SEC + D.NONE_GRACE_SEC)              # (no number: a group he pulls after his line is waited for)
    assert dm_jobs(b) == [] and to(b, BOSS_ID) == ["好的老板"]
    why = {"no_number": D.NO_NUMBER_WHY, "no_ocr": D.NO_NUMBER_WHY + D.NO_PICTURE_TEXT,
           "two_numbers": D.TWO_NUMBERS_WHY.format(label="小红书号", tails="…i_01、…r_02"),
           "two_creators": D.TWO_CREATORS_WHY, "stopped": D.STOPPED_WHY}[case]
    said = told_admin(b)
    assert said == [D.admin_text("老板", [{"kind": "record"}, {"kind": "image"}], why)]
    assert XHS not in said[0]
    assert not any(D.is_placeholder(p["wxid"]) for p in b.prm.store.parties(include_inactive=True))


def test_each_ask_is_handled_once_across_a_restart(clock, tmp_path, made):
    b = setup(clock, tmp_path)
    made(b)
    first_look(b)
    real_case(b, tmp_path, at=b.clock.now - 60)
    look(b)                                                # (acked; the job not made yet)
    backend = b.backend
    restart(b, backend)
    b.prm.picture_text = P.PictureText(OcrBy())
    look(b)
    settle(b)
    look(b, 300)
    assert to(b, BOSS_ID) == ["好的老板"] and len(b.relay.store.list_jobs(limit=50)) == 1
    restart(b, backend)
    look(b, 300)
    assert to(b, BOSS_ID) == ["好的老板"] and len(b.relay.store.list_jobs(limit=50)) == 1


# ── the draft: always held, his chat, never hers ─────────────────────────────

def drafted(b, d=None):
    [job] = dm_jobs(b)
    b.clock.now += 1
    taken = b.relay.next_job(0, ("prm",))
    assert taken["id"] == job["id"]
    b.finish(job["id"], d or draft(message_kind="faq", reply_draft="老板，寄样单准备好了，核对完就建", slots={},
                                   stage_proposal="", reason="kb/寄样.md"))
    return job, b.prm.store.packet_for_job(job["id"])


def test_its_draft_always_waits_goes_to_him_and_is_never_hers(clock, tmp_path, made):
    b = setup(clock, tmp_path, prm_night_auto_hours="00:00-23:59")
    made(b)
    b.prm.store.set_gate("faq", "auto", b.clock.now)
    b.prm.set_auto_mode(True)
    first_look(b)
    real_case(b, tmp_path, at=b.clock.now - 60)
    look(b)
    settle(b)
    job, packet = drafted(b)
    assert packet["status"] == PENDING and packet["route"] == D.ROUTE and packet["chat_id"] == BOSS_ID
    assert packet["meta"]["hold"] == D.HELD and packet["meta"][D.META]["boss"] == "老板"
    b.clock.now += 3600
    b.prm.tick()
    assert b.prm.store.packet(packet["id"])["status"] == PENDING          # (no 「稍等」, nothing by itself)
    assert to(b, BOSS_ID) == ["好的老板"]
    out = b.prm.snapshot()
    shown = next(p for p in out["pending"] if p["id"] == packet["id"])
    assert shown["channel"] == D.CHANNEL and shown["boss_dm"] == {"to": "老板"} and shown["hold"] == D.HELD
    assert b.prm.decide(packet["id"], "send")["ok"]
    b.prm.send_approved()
    assert to(b, BOSS_ID) == ["好的老板", "老板，寄样单准备好了，核对完就建"]
    party = b.prm.store.party(packet["party_id"])
    assert to(b, party["wxid"]) == []
    assert not b.prm.store.has_answer(packet["deal_id"]) and b.prm.store.outcomes(packet["deal_id"]) == []
    assert b.prm.store.reviewed("faq", 0, 50) == []


def test_her_messages_never_put_it_out_of_date_and_it_never_joins_her_jobs(clock, tmp_path, made):
    b = setup(clock, tmp_path)
    made(b)
    party = b.prm.register(CREATOR, "小美", "")
    deal = b.prm.store.deal_of(party["id"])
    b.prm.store.update_deal(deal["id"], b.clock.now, premise={"accounts": {"xhs": {"no": XHS, "source": "text",
                                                                                     "at": 1}}})
    first_look(b)
    real_case(b, tmp_path, at=b.clock.now - 60)
    look(b)
    settle(b)
    _, packet = drafted(b)
    b.prm.handle(b.msg("老师在吗"))
    her_job = b.relay.store.latest_open(CREATOR, drafts_only=True, system=False)
    assert her_job is not None and D.MARK not in her_job["text"] and "按图" not in her_job["text"]
    b.clock.now += 20
    b.relay.next_job(0, ("prm",))
    b.finish(her_job["id"], draft(message_kind="faq", reply_draft="在的老师", slots={}, stage_proposal="",
                                  reason="kb/x.md"))
    assert b.prm.store.packet(packet["id"])["status"] == PENDING
    assert b.prm.store.packet_for_job(her_job["id"])["status"] == PENDING


# ── the real WCDB backend ────────────────────────────────────────────────────

def test_the_real_backend_reads_his_chat_says_the_ack_there_and_never_routes_it(tmp_path, monkeypatch):
    """test_boss_groups_e2e's World (the real WcdbBackend over the fake WeChat 4 database, the real router): the boss
    forwards a 聊天记录 (her card's screenshot in it, in HIS chat's attach folder) and writes his line; the sweep reads
    his chat (read-only: the poll loop never hands it on), the ack is typed into his chat and read back as ours (no
    operator's line), the job carries her 小红书号 read off the picture and the picture as a file; his lines that reach
    the route once the bot has sent to his chat end in silence."""
    import io

    from PIL import Image

    from test_boss_groups_e2e import BOSS as BOSS_WXID, BOSS_NAME, World
    from test_chat_peek import record_msg, recordinfo
    from test_chat_peek_records import md5, pic_item, put, text_item

    from src.wechat import wcdb_backend

    monkeypatch.chdir(tmp_path)
    monkeypatch.setattr(wcdb_backend, "VERIFY_PAUSE_SEC", 0)
    world = World(tmp_path)
    try:
        run = world.run(wechat_data_dir=str(tmp_path / "wechat"), prm_boss_dm="on")
        ocr = OcrBy(page=CARD)                                   # (the record's one picture is her card)
        run.prm.picture_text = P.PictureText(ocr)
        run.prm.boss_dm.sweep(world.clock.now)                   # (the baseline)
        world.clock.now += 120
        # 会话列表按单调时钟刷新，同步模拟两分钟后才能查到老板新出现的私聊名称。
        run.backend._last_session_refresh -= 120
        shot = io.BytesIO()
        Image.new("RGB", (600, 1200), (230, 230, 230)).save(shot, "JPEG")
        data = shot.getvalue()
        at = world.clock.now - 60
        info = recordinfo("群聊的聊天记录", [text_item("商务小王", "就这几款"), pic_item(name="商务小王", full=data)])
        world.db.say(BOSS_WXID, BOSS_WXID, record_msg(info), at, local_type=49)
        put(tmp_path, BOSS_WXID, "{m}/Img", f"{md5(data)}.jpg", data, at)
        world.db.say(BOSS_WXID, BOSS_WXID, "按图给她建寄样单", at + 30)
        run.poll()
        run.prm.boss_dm.sweep(world.clock.now)
        assert world.window.typed == [(BOSS_NAME, "好的老板")]
        world.clock.now += D.SETTLE_SEC + 1
        run.prm.boss_dm.sweep(world.clock.now)
        [job] = [j for j in world.jobs() if j["chat_id"] == BOSS_WXID]
        meta = json.loads(job["meta"])
        assert meta[premise.KEY] == [{"kind": "xhs", "no": XHS, "source": "picture"}]
        assert job["text"].startswith(D.MARK) and "按图给她建寄样单" in job["text"] and BOSS_NAME not in job["text"]
        assert [p["by"] for p in meta[record_files.KEY]] == [D.BY_RECORD]
        [entry] = run.prm.boss_dm.status()["asks"].values()
        assert isinstance(entry["ack"], float)                   # (said once)
        ours = D.our_lines(run.backend.chat_lines(BOSS_WXID, last=10)["lines"])
        assert [o["text"] for o in ours] == ["好的老板"]
        assert not run.prm.boss_dm._by_hand_after(BOSS_WXID, ours, at)    # (read back: the bot's own line)
        # (the ack made the poll loop read his chat from then on, as any chat the bot sends to: his lines reach the
        # route and end in silence there, no task, no reply, no draft of a creator's)
        run.poll()
        run.poll()
        world.clock.now += 600
        run.prm.boss_dm.sweep(world.clock.now)
        run.tick()
        assert {m["chat_id"] for m in run.routed} <= {BOSS_WXID}
        assert [j["chat_id"] for j in world.jobs()] == [BOSS_WXID]
        assert world.window.typed == [(BOSS_NAME, "好的老板")]
    finally:
        world.stop()


def test_the_wechat_review_notice_says_the_reply_goes_to_him(clock, tmp_path, made):
    """微信里审批草稿: the notice of such a draft says it goes to the boss's private chat, why it waits, and his words
    (never 「她：」)."""
    b = setup(clock, tmp_path, prm_wechat_review="on")
    made(b)
    first_look(b)
    real_case(b, tmp_path, at=b.clock.now - 60)
    look(b)
    settle(b)
    _, packet = drafted(b)
    text = b.prm.wechat_review.notification_text(b.prm.store.packet(packet["id"]))
    lines = text.split("\n")
    assert lines[0] == f"#{packet['id']} 草稿 · 小美 · 发给老板（他的私聊，不是她的）"
    assert f"（{D.HELD}）" in lines and any(x.startswith("老板：") for x in lines)
    assert not any(x.startswith("她：") for x in lines) and XHS not in text


def test_a_job_that_gives_no_draft_tells_the_admin_once_and_never_joins_her_next_job(clock, tmp_path, made):
    b = setup(clock, tmp_path)
    made(b)
    party = b.prm.register(CREATOR, "小美", "")
    deal = b.prm.store.deal_of(party["id"])
    b.prm.store.update_deal(deal["id"], b.clock.now, premise={"accounts": {"xhs": {"no": XHS, "source": "text",
                                                                                     "at": 1}}})
    first_look(b)
    real_case(b, tmp_path, at=b.clock.now - 60)
    look(b)
    settle(b)
    [job] = dm_jobs(b)
    b.clock.now += 1
    b.relay.next_job(0, ("prm",))
    b.finish(job["id"], ok=False, text="")
    said = told_admin(b)
    assert len(said) == 1 and said[0].startswith("老板 在私聊里交代了一件事（带一份聊天记录和 1 张图），机器人接不了：草稿没写成（")
    notice = next(n for n in b.prm.store.deal_of(party["id"])["notices"] if n["key"] == D.FAILED_KEY + str(job["id"]))
    assert not notice.get("lines") and notice.get("lane") == D.META
    b.prm.handle(b.msg("老师在吗"))
    her_job = b.relay.store.latest_open(CREATOR, drafts_only=True, system=False)
    assert D.MARK not in her_job["text"] and "按图" not in her_job["text"]
    b.relay.tick()
    assert told_admin(b) == said
