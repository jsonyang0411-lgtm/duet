"""老板私聊转来的聊天记录也算前提 (PRM_BOSS_PREMISE, 2026-11-23; src/prm/premise.py, PrmService._premise_*; the worker's
premise_line in tests/test_boss_premise_worker.py).

The real case (every detail invented): the boss forwarded to our account, IN HIS PRIVATE CHAT WITH IT, his chat with a
creator's side (a few lines: who she is, 25 %, the live date; and a screenshot of her 小红书 profile where
「小红书号：xiaomei_01」 can be read), then made a group with her and us.  The bot took the group over and drafts there, but
never looked at his private chat; six days later her side asked for the 口令 and the draft asked her for her 小红书号.

With the switch on: when the bot starts drafting in a group with a boss in it, his forwarded records of the day before
that name somebody of her side are the group's context as if he had forwarded them there (marked); the accounts they
name (typed, or read off a picture with PRM_PICTURE_TEXT) are kept on her deal and told with every draft job of hers; a
deal linked before has them looked for when a draft job is made.  With the switch off nothing is asked of the backend
and every job is as before.

The backend is test_prm_boss_groups' fake (a 老板拉的群 the scan takes over: she, the boss, us) or test_group_link's (a group
linked by hand), with the reader of 读聊天 (``chat_lines``) over the private chats and the files of a record's pictures
(``record_picture``); the recognizer is test_picture_text's fake; the relay and the PRM service are real.  The last test
runs the real WCDB backend over test_boss_groups_e2e's fake WeChat database.  Every name, id and number is made up: she
is 小美, the boss 老板测试, our account 商务号.
"""

import io
import itertools
import json
import logging
import time

import pytest

from test_picture_text import Ocr, picture
from test_prm import CREATOR, Clock, draft
from test_prm_boss_groups import (BOSS, BOSS_ID, GROUP, ME, MEMBER, NAMES, Backend, boss_makes, gmsg, job_of, make,
                                  no_opening, restart)

from src.edge import text as edge_text
from src.prm import boss_groups as bg
from src.prm import picture_text as P
from src.prm import premise
from src.prm.service import PREMISE_EVENT, SETTLE_SEC, event_out

TITLE = "老板测试和小美的聊天记录"
PREMISE = [("老板测试", "介绍一下，这是小美，做穿搭的主播", []), ("小美", "佣金 25% 可以的", []),
           ("老板测试", "12 月 3 号直播", []), ("小美", "[图片]", [])]
PROFILE = ["小美的主页", "小红书号：xiaomei_01", "粉丝 1.2万 获赞 3.4万"]          # what her profile's screenshot says
XHS = "xiaomei_01"
UID = "5100000000000002"
_IDS = itertools.count(1)


class Private:
    """What PRM_BOSS_PREMISE asks of the WCDB backend besides: the reader of 读聊天 over each private chat's lines
    (``private``: chat -> lines oldest first, as ``chat_lines`` gives them with ``senders``; an ``old_reader`` refuses
    ``senders``), ``broken`` ("raise" / "none": it cannot read now), and the files of a record's pictures (``files`` /
    ``absent``: (chat, message id, place)).  Every question written down."""

    def __init__(self, *a, old_reader=False, **kw):
        super().__init__(*a, **kw)
        self.private: dict = {}
        self.peeks: list = []
        self.files: dict = {}
        self.absent: set = set()
        self.asked: list = []
        self.old_reader = old_reader
        self.broken = ""

    def chat_lines(self, chat, last=30, before=None, senders=False):
        self.peeks.append((chat, last, senders))
        if senders and self.old_reader:
            raise TypeError("chat_lines() got an unexpected keyword argument 'senders'")
        if self.broken == "raise":
            raise RuntimeError("the database cannot be read now")
        if self.broken == "none":
            return None
        lines = [dict(line) for line in self.private.get(chat, [])]
        if not senders:
            for line in lines:
                line.pop("sender", None)
                line.pop("parsed", None)
        return {"lines": lines[-last:], "more": False}

    def record_picture(self, chat, message_id, item):
        self.asked.append((chat, message_id, item))
        if (chat, message_id, item) in self.files:
            return str(self.files[(chat, message_id, item)]), None
        if (chat, message_id, item) in self.absent:
            return None, {"item": {"tokens": []}, "found": []}
        return None, None


class PremiseBackend(Private, Backend):
    pass


def record_line(at, items=PREMISE, *, sender=BOSS_ID, title=TITLE, mid=None):
    """A forwarded 聊天记录 as ``chat_lines`` gives it with ``senders``: ``parsed`` (chat_record ``parse``'s shape) and
    ``record`` (``whole``'s)."""
    entries = [{"who": n, "at": "", "kind": "image" if t == "[图片]" else "text", "text": t,
                **({"pic": str(k)} if t == "[图片]" else {})} for k, (n, t, _) in enumerate(items, 1)]
    return {"id": mid or f"rec{next(_IDS)}", "at": at, "who": "me" if sender == ME else NAMES.get(sender, ""),
            "kind": "record", "text": f"[聊天记录：{title}]", "has_image": False, "sender": sender,
            "record": {"title": title, "count": len(items), "partial": False, "entries": entries},
            "parsed": {"title": title, "count": len(items), "partial": False,
                       "items": [{"name": n, "text": t, "ids": list(ids)} for n, t, ids in items]}}


def text_line(at, text, *, sender=BOSS_ID):
    return {"id": f"t{next(_IDS)}", "at": at, "who": "me" if sender == ME else NAMES.get(sender, ""), "kind": "text",
            "text": text, "has_image": False, "sender": sender}


def forwards(b, items=PREMISE, *, at=None, chat=BOSS_ID, shot=None, **kw):
    """He forwards a 聊天记录 to this account in his private chat; ``shot``: the file of its picture at place 4 is here."""
    line = record_line(b.clock.now - 60 if at is None else at, items, **kw)
    b.backend.private.setdefault(chat, []).append(line)
    if shot is not None:
        b.backend.files[(chat, line["id"], "4")] = shot
    return line


@pytest.fixture
def clock():
    return Clock(time.mktime((2026, 11, 17, 10, 0, 0, 0, 0, -1)))


def setup(clock, tmp_path, *, on=True, ocr=PROFILE, backend=None, **prm):
    """The bot (PRM_BOSS_GROUPS on), PRM_BOSS_PREMISE ``on``, PRM_PICTURE_TEXT's reader with the fake recognizer saying
    ``ocr`` (None: off); its first scan keeps the baseline."""
    if on:
        prm["prm_boss_premise"] = "on"
    b = make(clock, tmp_path, backend=backend or PremiseBackend(), **prm)
    if ocr is not None:
        b.ocr = Ocr(ocr)
        b.prm.picture_text = P.PictureText(b.ocr)
    assert b.prm.boss_groups.scan() == 0
    return b


@pytest.fixture
def made():
    bots = []
    yield bots.append
    for b in bots:
        b.prm.stop()
        b.relay.stop()


def taken(b, tmp_path, **kw):
    """The real case's start: he forwards the premise (her profile's screenshot in it) privately, a minute later he makes
    the group; the scan takes her over (its 开场白 job is asked for at once: the fake's watch caught up)."""
    line = forwards(b, shot=picture(tmp_path, "profile.png"), **kw)
    assert boss_makes(b) == 1
    return line


def meta_of(job):
    return json.loads(job["meta"]) if isinstance(job["meta"], str) else job["meta"]


def deal(b):
    return b.prm.store.deal_of(b.prm.store.party_by_wxid(CREATOR)["id"])


def told(b, job=None):
    return meta_of(job or job_of(b)).get(premise.KEY)


def kept_line(said_by="她"):
    """The premise as the group's context line: the record's line (her name as 她), the mark after its head, the note of
    her profile's picture after it."""
    return ("[聊天记录]（老板私聊转给我们的） 老板：介绍一下，这是她，做穿搭的主播；她：佣金 25% 可以的；老板：12 月 3 号直播；"
            f"{said_by}：[图片]\n（聊天记录里第 4 条的图，图里的字：小美的主页 / 小红书号：xiaomei_01 / 粉丝 1.2万 获赞 3.4万）")


# ── the switch off: nothing asked, every job as before ─────────────────────────

def test_switched_off_nothing_is_asked_of_the_backend_and_the_jobs_are_as_before(clock, tmp_path, made):
    """Off: his private chat is never read, no record is context, no account is kept; the 开场白's job and her next job are
    the very jobs of a backend without the reader (text and meta, to the character)."""
    jobs = []
    for n, backend in enumerate((PremiseBackend(), Backend())):
        b = setup(Clock(clock.now), tmp_path / str(n), on=False, backend=backend)
        made(b)
        if n == 0:
            forwards(b, shot=picture(tmp_path, "profile.png"))
        assert boss_makes(b) == 1
        opening = job_of(b)
        assert b.relay.store.cancel_if_pending(opening["id"], b.clock.now)
        b.clock.now += 60
        b.prm.handle(gmsg(b, "@商务号 辛苦做口令"))
        jobs.append([(j["text"], j["meta"]) for j in (opening, job_of(b))])
        if n == 0:
            assert b.backend.peeks == [] and b.backend.asked == [] and b.ocr.calls == []
            assert deal(b)["premise"] == {} and premise.KEY not in job_of(b)["meta"]
    assert jobs[0] == jobs[1]


# ── A: the premise is the group's context ───────────────────────────────────────

def test_the_record_he_forwarded_privately_is_the_groups_context_and_its_opening_hears_it(clock, tmp_path, made):
    b = setup(clock, tmp_path)
    made(b)
    line = taken(b, tmp_path)
    job = job_of(b)
    meta = meta_of(job)
    assert isinstance(meta.get("opening"), dict)
    [kept] = meta["group"]["lines"]
    assert kept["who"] == "老板" and kept["text"] == kept_line()
    assert kept["at"] == time.strftime("%m-%d %H:%M", time.localtime(line["at"]))      # (the record's own time)
    # the record line is still a record line for every limit that knows one by its prefix
    assert kept["text"].startswith(edge_text.RECORD_PREFIX)
    assert bg.line_chars(kept["text"]) == bg.RECORD_LINE_CHARS + P.RECORD_NOTES_CHARS
    # his chat read once, with the senders, the picture looked for in HIS chat, read once; never an attachment
    assert b.backend.peeks == [(BOSS_ID, premise.READ_LINES, True)]
    assert b.backend.asked == [(BOSS_ID, line["id"], "4")] and len(b.ocr.calls) == 1
    assert b.relay.store.files(job["id"]) == []
    # the boss's name never goes to the Mac; the number the picture named is on her deal and told with the job
    assert BOSS not in job["meta"]
    assert told(b) == [{"kind": "xhs", "no": XHS, "source": "picture"}]
    assert deal(b)["premise"]["accounts"]["xhs"]["no"] == XHS
    # her private drafts hear it too: the group is her 三方群 (its lines kept on her deal)
    party = b.prm.store.party_by_wxid(CREATOR)
    assert any(ev["detail"]["text"].startswith("[聊天记录]（老板私聊转给我们的）")
               for ev in b.prm.store.events(deal(b)["id"], kinds=("group_line",)))
    assert party["wxid"] == CREATOR


def test_a_bosss_ask_in_the_group_hears_the_premise_too(clock, tmp_path, made):
    b = setup(clock, tmp_path, prm_boss_asks="on")
    made(b)
    taken(b, tmp_path)
    no_opening(b)
    b.clock.now += 60
    b.prm.handle(gmsg(b, "@商务号 做下口令", sender=BOSS_ID, at_me=True))
    meta = meta_of(job_of(b))
    assert meta["boss_ask"] and [x["text"] for x in meta["group"]["lines"]][0] == kept_line()
    assert told(b) == [{"kind": "xhs", "no": XHS, "source": "picture"}]


def test_only_his_own_records_that_name_her_side_of_the_day_before_are_taken_the_newest_two(clock, tmp_path, made):
    """Not taken: his plain words, a record we forwarded to him, a record of people none of whom is of her side, one
    older than a day before the group; of the rest the newest two, newest first in the order kept (oldest first)."""
    b = setup(clock, tmp_path, ocr=None)
    made(b)
    t = b.clock.now
    chat = b.backend.private.setdefault(BOSS_ID, [])
    chat.append(record_line(t - 86400 - 3600, [("老板测试", "很早以前的", []), ("小美", "旧事 小红书号：old_one", [])]))
    chat.append(text_line(t - 900, "等下拉个群，小红书号：not_this_one"))
    chat.append(record_line(t - 800, [("小美", "第一份", [])]))
    chat.append(record_line(t - 700, [("老板测试", "第二份", []), ("测试达人", "别人的", [])],
                            title="老板测试和测试达人的聊天记录"))
    chat.append(record_line(t - 600, [("小美", "我们转给他的", [])], sender=ME))
    chat.append(record_line(t - 500, [("老板测试", "第三份", []), ("小美", "好的", [])]))
    chat.append(record_line(t - 400, [("陌生人", "和她无关", []), ("老板测试", "嗯", [])], title="老板测试和陌生人的聊天记录"))
    chat.append(text_line(t - 300, "小红书号：not_his_words"))
    assert boss_makes(b) == 1
    texts = [x["text"] for x in meta_of(job_of(b))["group"]["lines"]]
    assert texts == ["[聊天记录]（老板私聊转给我们的） 她：第一份", "[聊天记录]（老板私聊转给我们的） 老板：第三份；她：好的"]
    assert deal(b)["premise"].get("accounts") == {}


@pytest.mark.parametrize("how", ["title", "fullwidth", "spaces", "id"])
def test_her_side_is_found_by_the_records_title_or_an_id_names_compared_as_the_bot_compares_them(clock, tmp_path, made,
                                                                                                    how):
    b = setup(clock, tmp_path, ocr=None)
    made(b)
    items = {"title": [("老板测试", "她的小红书号：xiaomei_01", []), ("", "好", [])],
             "fullwidth": [("老板测试", "小红书号：xiaomei_01", []), ("ｘｉａｏｍｅｉ", "好", [])],
             "spaces": [("老板测试", "小红书号：xiaomei_01", []), ("小 美", "好", [])],
             "id": [("老板测试", "小红书号：xiaomei_01", []), ("另一个名字", "好", [bg._hashes(CREATOR).pop()])]}[how]
    title = TITLE if how == "title" else "老板测试和另一个名字的聊天记录"
    if how == "fullwidth":
        NAMES_BEFORE = dict(NAMES)
        NAMES[CREATOR] = "XiaoMei"
    try:
        forwards(b, items, title=title)
        assert boss_makes(b) == 1
    finally:
        if how == "fullwidth":
            NAMES.clear()
            NAMES.update(NAMES_BEFORE)
    assert len(meta_of(job_of(b))["group"]["lines"]) == 1
    assert told(b) == [{"kind": "xhs", "no": XHS, "source": "text"}]


def test_never_another_persons_private_chat_nor_a_boss_who_is_not_in_the_group(clock, tmp_path, made):
    b = setup(clock, tmp_path, ocr=None, prm_group_with=f"{BOSS},老板二")
    made(b)
    b.backend.contacts["老板二"] = "wxid_boss02"
    forwards(b, chat=MEMBER, sender=MEMBER)                          # (another person's chat: never looked at)
    forwards(b, chat="wxid_boss02", sender="wxid_boss02")            # (a boss, but not in this group)
    assert boss_makes(b) == 1
    assert [chat for chat, _, _ in b.backend.peeks] == [BOSS_ID]
    assert meta_of(job_of(b))["group"]["lines"] == [] and deal(b)["premise"].get("accounts", {}) == {}


def test_a_record_kept_for_the_group_is_not_kept_twice(clock, tmp_path, made):
    b = setup(clock, tmp_path, ocr=None)
    made(b)
    forwards(b, [("老板测试", "介绍一下", []), ("小美", "你好", [])])
    assert boss_makes(b) == 1
    row = b.prm.store.boss_group(GROUP)
    party = b.prm.store.party_by_wxid(CREATOR)
    b.prm._premise_at_link(party, row)                               # (looked at again: a link again, a second hook)
    assert len(b.prm.store.boss_group(GROUP)["lines"]) == 1
    assert len(b.backend.peeks) == 2


def test_a_backend_without_the_reader_or_one_that_cannot_read_now_changes_nothing(clock, tmp_path, made, caplog):
    b = setup(clock, tmp_path, backend=Backend())                    # (the Mac's edge backend: no chat_lines)
    made(b)
    assert boss_makes(b) == 1
    assert meta_of(job_of(b))["group"]["lines"] == [] and premise.KEY not in job_of(b)["meta"]
    for broken in ("raise", "none"):
        c = setup(Clock(clock.now), tmp_path / broken)
        made(c)
        forwards(c, shot=picture(tmp_path, "p.png"))
        c.backend.broken = broken
        with caplog.at_level(logging.INFO, logger="src.prm.service"):
            assert boss_makes(c) == 1                                 # (taken over all the same)
        assert meta_of(job_of(c))["group"]["lines"] == [] and deal(c)["premise"] == {}
        # tried again at her next draft job once RETRY_SEC passed (not at once), and then it reads
        no_opening(c)
        c.backend.broken = ""
        c.clock.now += 60
        c.prm.handle(gmsg(c, "在吗"))
        assert len(c.backend.peeks) == 1
        assert c.relay.store.cancel_if_pending(job_of(c)["id"], c.clock.now)     # (her next line: a job of its own)
        c.clock.now += premise.RETRY_SEC
        c.prm.handle(gmsg(c, "在吗"))
        assert len(c.backend.peeks) == 2 and told(c) == [{"kind": "xhs", "no": XHS, "source": "picture"}]
    said = " ".join(r.getMessage() for r in caplog.records)
    assert BOSS_ID[:8] in said and BOSS_ID not in said


def test_an_older_reader_without_senders_is_read_as_before_by_the_records_whole_shape(clock, tmp_path, made):
    b = setup(clock, tmp_path, backend=PremiseBackend(old_reader=True))
    made(b)
    taken(b, tmp_path)
    assert [s for _, _, s in b.backend.peeks] == [True, False]
    assert [x["text"] for x in meta_of(job_of(b))["group"]["lines"]] == [kept_line()]
    assert told(b) == [{"kind": "xhs", "no": XHS, "source": "picture"}]


def test_a_group_linked_by_hand_with_a_boss_in_it_gets_its_premise_too(clock, tmp_path, made):
    from test_group_link import GROUP as HAND, LinkBackend, linked, setup as link_setup

    class Linked(Private, LinkBackend):
        pass

    b = link_setup(clock, tmp_path, prm_boss_premise="on")
    made(b)
    backend = Linked()
    backend.groups, backend.active = b.backend.groups, b.backend.active
    b.backend = backend
    b.prm.boss_groups.attach(backend)
    backend.groups[HAND]["members"].append(BOSS_ID)
    forwards(b, [("老板测试", "这是小美，抖音号：dy_xiaomei.01", []), ("小美", "老师好", [])], at=b.clock.now - 3600)
    assert "合作单" in linked(b, member=1)
    row = b.prm.store.boss_group(HAND)
    assert [x["text"] for x in row["lines"]][0] == "[聊天记录]（老板私聊转给我们的） 老板：这是她，抖音号：dy_xiaomei.01；她：老师好"
    assert premise.told(deal(b)["premise"]) == [{"kind": "douyin", "no": "dy_xiaomei.01", "source": "text"}]
    # a group without a boss: not looked at
    c = link_setup(Clock(clock.now), tmp_path / "noboss", prm_boss_premise="on")
    made(c)
    plain = Linked()
    plain.groups, plain.active = c.backend.groups, c.backend.active
    c.backend = plain
    c.prm.boss_groups.attach(plain)
    linked(c, member=1)
    assert plain.peeks == []


# ── B: the accounts on the deal ─────────────────────────────────────────────────

def test_the_accounts_a_record_names_typed_or_on_a_picture_phone_numbers_never(clock, tmp_path, made):
    b = setup(clock, tmp_path, ocr=["抖音号： dy_test.01", "UID : 13800001111", "uid：5100000000000002"])
    made(b)
    taken(b, tmp_path, items=[("老板测试", "小红书号：xiaomei_01 她的手机 13800001111", []),
                              ("小美", "小红书号 13912345678", []), ("小美", "", []), ("小美", "[图片]", [])])
    assert told(b) == [{"kind": "xhs", "no": XHS, "source": "text"},
                       {"kind": "douyin", "no": "dy_test.01", "source": "picture"},
                       {"kind": "uid", "no": UID, "source": "picture"}]
    # what the deal's record says: each account by its tail only, where it was read
    names = [event_out(e)["name"] for e in reversed(b.prm.store.events(deal(b)["id"], kinds=(PREMISE_EVENT,)))]
    assert names == ["记下老板转来的聊天记录里她的小红书号 …i_01", "记下老板转来的聊天记录里她的抖音号 …t.01（图上认出的，可能有错字）",
                     "记下老板转来的聊天记录里她的抖音 UID …0002（图上认出的，可能有错字）"]
    stored = json.dumps([e["detail"] for e in b.prm.store.events(deal(b)["id"], kinds=(PREMISE_EVENT,))])
    assert XHS not in stored and UID not in stored
    # the context line has her numbers masked as hers are; the accounts were taken before the masking
    text = meta_of(job_of(b))["group"]["lines"][0]["text"]
    assert "13800001111" not in text and "〈手机1〉" in text


def test_two_records_naming_different_accounts_keep_none_for_that_platform_and_say_so_once(clock, tmp_path, made):
    b = setup(clock, tmp_path, ocr=None)
    made(b)
    forwards(b, [("老板测试", "小红书号：xiaomei_01，UID：5100000000000002", []), ("小美", "好", [])], at=b.clock.now - 120)
    forwards(b, [("老板测试", "小红书号：xiaomei_02", []), ("小美", "好的", [])], at=b.clock.now - 60)
    assert boss_makes(b) == 1
    assert told(b) == [{"kind": "uid", "no": UID, "source": "text"}]              # (the UID: one, kept)
    events = b.prm.store.events(deal(b)["id"], kinds=(PREMISE_EVENT,))
    [clash] = [e for e in events if e["detail"].get("conflict")]
    # (the newest record is looked at first: its number was kept, the older one's clashed with it)
    assert clash["detail"] == {"kind": "xhs", "conflict": True, "tails": ["…i_02", "…i_01"]}
    assert event_out(clash)["name"] == "老板转来的聊天记录里她的小红书号对不上（…i_02、…i_01）：没记下，要用的话请人定"
    # a later record naming one of them changes nothing; the record says it once
    forwards(b, [("老板测试", "小红书号：xiaomei_01", []), ("小美", "嗯", [])], at=b.clock.now - 30)
    b.prm._premise_at_link(b.prm.store.party_by_wxid(CREATOR), b.prm.store.boss_group(GROUP))
    assert premise.told(deal(b)["premise"]) == [{"kind": "uid", "no": UID, "source": "text"}]
    assert sum(1 for e in b.prm.store.events(deal(b)["id"], kinds=(PREMISE_EVENT,)) if e["detail"].get("conflict")) == 1


def test_an_account_the_bot_knows_from_a_verified_source_is_never_overwritten(clock, tmp_path, made):
    b = setup(clock, tmp_path, ocr=None)
    made(b)
    forwards(b, [("老板测试", "小红书号：xiaomei_01 抖音号：dy_premise UID：5100000000000002", []), ("小美", "好", [])])
    assert boss_makes(b) == 1
    party = b.prm.store.party_by_wxid(CREATOR)
    assert [a["kind"] for a in premise.told(deal(b)["premise"])] == ["xhs", "douyin", "uid"]
    # an operator linked her 抖音号 (加百应达人微信 / 登记达人), the 达人名单 has her 小红书号: those win
    b.prm.store.add_creator_link(party["id"], "dy_linked", source="console")
    b.prm.creator_directory = lambda: [{"wxid": CREATOR, "platform": "XHS", "platform_no": "xiaomei_real",
                                        "platform_uid": ""}]
    assert b.prm._premise_told(deal(b)["id"]) == [{"kind": "uid", "no": UID, "source": "text"}]
    b.prm.creator_directory = lambda: [{"wxid": CREATOR, "platform": "DY", "platform_no": "", "platform_uid": UID}]
    assert [a["kind"] for a in b.prm._premise_told(deal(b)["id"])] == ["xhs"]
    # still kept on the deal as named in the premise (never overwritten, never overwriting)
    assert deal(b)["premise"]["accounts"]["douyin"]["no"] == "dy_premise"


def test_the_deals_clean_up_clears_the_accounts(clock, tmp_path, made):
    b = setup(clock, tmp_path)
    made(b)
    taken(b, tmp_path)
    counts = b.prm.purge(deal(b), b.clock.now)
    assert counts["premise"] == 1
    assert deal(b)["premise"].get("accounts") is None and deal(b)["premise"]["read"]
    assert b.prm._premise_told(deal(b)["id"]) == []


# ── the lazy look-back: a deal linked before ────────────────────────────────────

def test_a_deal_linked_before_gets_the_accounts_at_its_next_draft_job_but_no_context(clock, tmp_path, made):
    """Linked with the switch off; turned on (a restart): her next line's job carries the account the boss's record of
    days ago named; nothing of it is context (old words never reach a new draft as fresh); his chat is read once an
    hour at most, and a record whose accounts were taken is not read again (its picture not OCRed twice)."""
    b = setup(clock, tmp_path, on=False)
    made(b)
    taken(b, tmp_path)
    no_opening(b)
    assert b.backend.peeks == []
    b.clock.now += 6 * 86400
    b.prm._config.prm_boss_premise = "on"
    backend = b.backend
    restart(b, backend)
    b.prm.picture_text = P.PictureText(b.ocr)
    b.prm.handle(gmsg(b, "@商务号 辛苦做口令"))
    job = job_of(b)
    assert told(b, job) == [{"kind": "xhs", "no": XHS, "source": "picture"}]
    assert meta_of(job)["group"]["lines"] == [] and "聊天记录" not in job["text"]
    assert b.prm.store.boss_group(GROUP)["lines"] == []
    assert len(b.backend.peeks) == 1 and len(b.ocr.calls) == 1
    b.clock.now += 120
    b.prm.handle(gmsg(b, "在吗"))
    assert len(b.backend.peeks) == 1                                  # (within the hour: not again)
    b.clock.now += premise.LOOK_AGAIN_SEC
    b.prm.handle(gmsg(b, "在吗"))
    assert len(b.backend.peeks) == 2 and len(b.ocr.calls) == 1        # (read again; its picture not again)
    # her private chat's jobs carry it too (every draft job of the deal)
    b.prm.handle({"message_id": "p1", "chat_id": CREATOR, "sender_id": CREATOR, "sender_name": "小美",
                  "content": "老师在吗", "msg_type": 1, "is_group": False, "timestamp": b.clock.now})
    assert told(b, job_of(b, CREATOR)) == [{"kind": "xhs", "no": XHS, "source": "picture"}]


def test_a_picture_not_on_this_pc_yet_is_read_at_a_later_look(clock, tmp_path, made):
    b = setup(clock, tmp_path)
    made(b)
    line = forwards(b)
    b.backend.absent.add((BOSS_ID, line["id"], "4"))
    assert boss_makes(b) == 1
    assert meta_of(job_of(b))["group"]["lines"][0]["text"].endswith("（聊天记录里第 4 条的图这台电脑上还没有，读不了）")
    assert deal(b)["premise"].get("accounts") == {}
    no_opening(b)
    b.backend.absent.clear()
    b.backend.files[(BOSS_ID, line["id"], "4")] = picture(tmp_path, "later.png")
    b.clock.now += premise.LOOK_AGAIN_SEC
    b.prm.handle(gmsg(b, "在吗"))
    assert told(b) == [{"kind": "xhs", "no": XHS, "source": "picture"}]
    assert len(b.prm.store.boss_group(GROUP)["lines"]) == 1           # (no second context line)


def test_the_logs_have_no_names_no_accounts_no_words(clock, tmp_path, made, caplog):
    b = setup(clock, tmp_path)
    made(b)
    with caplog.at_level(logging.DEBUG):
        taken(b, tmp_path)
        no_opening(b)
        b.clock.now += premise.LOOK_AGAIN_SEC
        b.prm.handle(gmsg(b, "在吗"))
    said = "\n".join(r.getMessage() for r in caplog.records)
    assert "record(s) a boss forwarded privately" in said
    for secret in (XHS, BOSS, "小美", "穿搭", BOSS_ID, CREATOR):
        assert secret not in said, secret


# ── 起草的上下文 (PRM_DRAFT_CONTEXT): her 聚水潭 orders found by that number ──────────

def test_the_draft_context_takes_the_account_and_the_macs_look_up_reads_it(clock, tmp_path, made):
    import importlib.util

    from test_prm_worker import ROOT

    b = setup(clock, tmp_path, prm_draft_context="on")
    made(b)
    taken(b, tmp_path)
    ctx = meta_of(job_of(b))["draft_context"]
    assert {"platform": "XHS", "no": XHS} in ctx["accounts"]
    spec = importlib.util.spec_from_file_location("premise_draft_context", ROOT / "tools/claude_relay/draft_context.py")
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    assert ("XHS", XHS) in mod.wanted(meta_of(job_of(b)))["accounts"]
    # switched off: the draft context as before (no such account)
    c = setup(Clock(clock.now), tmp_path / "off", on=False, prm_draft_context="on")
    made(c)
    taken(c, tmp_path / "off")
    assert meta_of(job_of(c))["draft_context"]["accounts"] == []


# ── the real case, as far as the bot and the prompt go ──────────────────────────

def test_the_real_case_six_days_later_the_kou_ling_job_has_her_xiaohongshu_number_and_the_prompts_line(
        clock, tmp_path, made):
    from test_prm_worker import ROOT

    import importlib.util

    b = setup(clock, tmp_path)
    made(b)
    taken(b, tmp_path)
    opening = job_of(b)
    assert meta_of(opening)["group"]["lines"] == [{"who": "老板", "at": meta_of(opening)["group"]["lines"][0]["at"],
                                                   "text": kept_line(), "seq": 1}]
    # the 开场白 goes out (the lines its job was told are dropped from the group's context, as ever)
    b.clock.now += SETTLE_SEC + 1
    assert b.relay.next_job(0, ("prm",))["id"] == opening["id"]
    b.finish(opening["id"], draft(message_kind="faq", reply_draft="老师好～我是品牌的运营，之后我来跟您对接", slots={},
                                  stage_proposal="", reason="kb/合作政策.md"))
    packet = b.prm.store.packet_for_job(opening["id"])
    b.prm.decide(packet["id"], "send")
    b.prm.send_approved()
    assert b.prm.store.boss_group(GROUP)["lines"] == []
    # six days later her side asks for the 口令 in the group
    b.clock.now += 6 * 86400
    b.prm.handle(gmsg(b, "@商务号 辛苦做口令"))
    job = job_of(b)
    meta = meta_of(job)
    assert meta[premise.KEY] == [{"kind": "xhs", "no": XHS, "source": "picture"}]
    spec = importlib.util.spec_from_file_location("premise_worker", ROOT / "tools/claude_relay/worker.py")
    worker = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(worker)
    prompt = worker.prm_prompt({"id": job["id"], "text": job["text"], "meta": meta}, meta["party_id"], meta["name"],
                               f"deals/{meta['party_id']}.md", [], []).split("\n")
    assert ("合作单上记着她的平台号（老板转来的聊天记录里的，图上认出来的可能有错字）：小红书号 xiaomei_01（图上认出的）。"
            "要用平台号时先用它，不要再问她；平台预览说找不到这个号时再问她。") in prompt


# ── the real WCDB backend over the fake WeChat database ─────────────────────────

def test_the_real_backend_reads_the_bosss_private_record_and_its_picture_for_the_groups_opening(tmp_path, monkeypatch):
    """test_boss_groups_e2e's World: the boss forwards his chat with her to this account privately (its picture in HIS
    chat's attach folder under its md5), then makes the group; the opening's job hears the record (marked), her
    小红书号 read off the picture is on her deal and told with the job; the poll loop never handed his chat on."""
    from PIL import Image

    from test_boss_groups_e2e import BOSS as BOSS_WXID, BOSS_NAME, HER, HER_NAME, World, boss_makes as world_makes
    from test_boss_groups_e2e import opening_asked
    from test_chat_peek import record_msg, recordinfo
    from test_chat_peek_records import md5, pic_item, put, text_item

    from src.wechat import wcdb_backend

    monkeypatch.chdir(tmp_path)
    monkeypatch.setattr(wcdb_backend, "VERIFY_PAUSE_SEC", 0)
    world = World(tmp_path)
    try:
        run = world.run(wechat_data_dir=str(tmp_path / "wechat"), prm_boss_premise="on")
        ocr = Ocr(PROFILE)
        run.prm.picture_text = P.PictureText(ocr)
        assert run.prm.boss_groups.scan() == 0
        shot = io.BytesIO()
        Image.new("RGB", (600, 1200), (230, 230, 230)).save(shot, "JPEG")
        data = shot.getvalue()
        at = world.clock.now - 120
        info = recordinfo(f"{BOSS_NAME}和{HER_NAME}的聊天记录", [text_item(BOSS_NAME, "介绍一下，这是小美"),
                                                               text_item(HER_NAME, "佣金 25% 可以"),
                                                               pic_item(name=HER_NAME, full=data)])
        world.db.say(BOSS_WXID, BOSS_WXID, record_msg(info), at, local_type=49)
        put(tmp_path, BOSS_WXID, "{m}/Img", f"{md5(data)}.jpg", data, at)
        run.poll()
        world_makes(world)
        run.poll()
        assert run.scan() == 1
        run.poll()
        opening_asked(world, run)
        [job] = world.jobs()
        meta = json.loads(job["meta"])
        [kept] = [x for x in meta["group"]["lines"] if x["text"].startswith("[聊天记录]（老板私聊转给我们的）")]
        assert kept["who"] == "老板" and kept["text"].split("\n") == [
            "[聊天记录]（老板私聊转给我们的） 老板：介绍一下，这是她；她：佣金 25% 可以；她：[图片]",
            "（聊天记录里第 3 条的图，图里的字：小美的主页 / 小红书号：xiaomei_01 / 粉丝 1.2万 获赞 3.4万）"]
        assert meta[premise.KEY] == [{"kind": "xhs", "no": XHS, "source": "picture"}]
        assert BOSS_NAME not in job["meta"] and len(ocr.calls) == 1
        assert all(m["chat_id"] != BOSS_WXID for m in run.routed)    # (his chat never reached the route)
        assert world.prm_store.party_by_wxid(HER) is not None
    finally:
        world.stop()
