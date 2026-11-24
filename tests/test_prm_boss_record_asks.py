"""老板转进群的聊天记录也算他交代的事 (PRM_BOSS_ASKS, part D, 2026-11-23; PrmService._record_ask / _record_asked /
_spoke_in / _kept_ask / _ask_unheard, _group_opening; the worker's BOSS_ASK_RECORD_LINE in
tests/test_boss_record_asks_worker.py).

Why (details invented): the boss makes the group and forwards the premise as a 聊天记录, without an @ of us (she bought
the hat herself, her 抖音 UID typed in it, a screenshot of her order).  The first draft there read the record as the
group's context, but the worker's exception (open her 专属佣金 itself when she has no sample order of ours) is only for a
job that carries ``meta.boss_ask``: the platform step never started.

With the switch on: a readable record a boss forwards into a group the bot drafts in, read in time, is his ask, no @
needed.  It never makes us speak first: while this account has no line in the group, the job that answers it is the
group's 开场白 (``meta.opening`` kept, waits for a person as ever, ``meta.boss_ask = {"at", "record": True}``, no ack),
whenever the record comes (before the 开场白 is asked for, while it is queued, being written, waiting in 待审批, or after
it was not sent); once we spoke there it is a job of its own as an @ is (marked, the ack as for an @).  A record her side,
another member or we forward is as today, and so are the records a group linked by hand reads once.  The packet of a
draft that answers it carries ``boss_ask``: the 专属链接 step goes into that group with the commission's UID.

test_prm_boss_groups' fake backend, the relay and the PRM service real, the platform answers test_prm_platform_flow's,
the recognizer test_picture_text's fake.  Every name, id and number is made up: she is 小美, the boss 老板测试.
"""

import json
import time

import pytest

from platform_fakes import DY_LINK, DY_UID
from test_forwarded_records import as_message, record_xml
from test_picture_text import Ocr, picture
from test_prm import ADMIN, CREATOR, Clock, draft
from test_prm_boss_groups import BOSS_ID, GROUP, MEMBER, NAMES, Backend, boss_makes, gmsg, job_of, make
from test_prm_platform_flow import CHANNEL, DESIGNATED, approve, block, mac_runs, record

from src.prm import boss_groups as bg
from src.prm import picture_text as P
from src.prm.service import BOSS_ASK_HELD, BOSS_ASK_MARK, LINK_SLOT, SETTLE_SEC

TITLE = "老板测试和小美的聊天记录"
ITEMS = [("1", "老板测试", "她的帽子是自己买的，要个专属链接", []), ("1", "小美", f"我的抖音 UID {DY_UID}", []),
         ("2", "小美", "", [])]
RECORD_LINE = f"[聊天记录] 老板：她的帽子是自己买的，要个专属链接；她：我的抖音 UID {DY_UID}；她：[图片]"
ACK = "好的稍等"
SHORT = "老师好～专属链接这边马上给您弄哈"


@pytest.fixture
def clock():
    return Clock(time.mktime((2026, 11, 23, 15, 0, 0, 0, 0, -1)))


@pytest.fixture
def made():
    bots = []
    yield bots.append
    for b in bots:
        b.prm.stop()
        b.relay.stop()


def setup(clock, tmp_path, made, *, asks=True, auto=False, slow=False, friends=(), **prm):
    """A 老板拉的群 the scan takes over (she, the boss, us); ``slow``: its watch's catch-up runs only once a test says so
    (the 开场白 is asked for then); ``auto``: 自动模式 on with PRM_AUTO_MODE_GROUPS (an ack may be said)."""
    if asks:
        prm["prm_boss_asks"] = "on"
    if auto:
        prm["prm_auto_mode_groups"] = "on"
    b = make(clock, tmp_path, backend=Backend(slow=slow, friends=friends), **prm)
    made(b)
    if auto:
        assert b.prm.set_auto_mode(True)["ok"]
    assert boss_makes(b) == 1
    return b


def forwarded(b, items=ITEMS, *, sender=BOSS_ID, title=TITLE, **extra):
    """A forwarded 聊天记录 as the WCDB backend hands it on (readable: ``special.record``)."""
    special = as_message(record_xml(items, title=title))["special"]
    return gmsg(b, "[文件]", sender=sender, msg_type=49, special=special, **extra)


def meta_of(job):
    return json.loads(job["meta"]) if isinstance(job["meta"], str) else job["meta"]


def answer(b, chat=GROUP, **d):
    """The Mac takes the newest job of ``chat`` and drafts it: the job and its packet."""
    job = job_of(b, chat)
    b.clock.now += SETTLE_SEC + 1
    assert b.relay.next_job(0, ("prm",))["id"] == job["id"]
    b.finish(job["id"], draft(**{"message_kind": "greeting", "reply_draft": "老师好～", "slots": {},
                                 "stage_proposal": "", "reason": "kb/合作政策.md 第 0.9 节", **d}))
    return job, b.prm.store.packet_for_job(job["id"])


def spoke(b):
    """The group's 开场白 goes out: this account has a line in the group."""
    _, opening = answer(b)
    assert b.prm.decide(opening["id"], "send")["ok"]
    b.prm.send_approved()
    assert (GROUP, "老师好～") in b.texts
    b.clock.now += 60


def ask_of(job):
    return meta_of(job).get("boss_ask")


def kept(b):
    return b.prm.store.boss_group(GROUP)["lines"]


# ── the switch off: as today ───────────────────────────────────────────────────

def test_switched_off_a_bosss_record_is_context_only_and_the_opening_as_before(clock, tmp_path, made):
    b = setup(clock, tmp_path, made, asks=False, slow=True)
    assert b.prm.handle(forwarded(b, ts=b.clock.now - 20)) is True
    assert job_of(b) is None and "ask" not in kept(b)[0]
    b.backend.catch_up()
    b.prm.boss_groups.sweep()
    opening = job_of(b)
    assert meta_of(opening)["opening"] and "boss_ask" not in meta_of(opening)
    spoke(b)
    b.prm.handle(forwarded(b))
    assert job_of(b) is None                                         # (once we spoke too: context only)


# ── before we spoke: the 开场白 answers it ───────────────────────────────────────

def test_a_record_in_the_takeovers_catch_up_is_answered_by_the_opening_which_waits_with_no_ack(clock, tmp_path, made):
    """(a) The record is read in the takeover's catch-up, before the 开场白 is asked for: no job of its own; the 开场白,
    once asked for, has it in its lines and ``boss_ask`` (the record's time, ``record``).  It waits for a person as ever
    (no BOSS_ASK_HELD, no gate, 自动模式 lifting the holds or not), its packet carries ``boss_ask``; no ack is said."""
    b = setup(clock, tmp_path, made, auto=True, slow=True)
    at = b.clock.now - 20
    b.prm.handle(forwarded(b, ts=at))
    assert job_of(b) is None and kept(b)[0]["ask"] is True
    b.backend.catch_up()
    b.prm.boss_groups.sweep()
    opening = job_of(b)
    meta = meta_of(opening)
    assert meta["opening"] == {"how": "boss_group", "by": "boss_group"}
    assert meta["boss_ask"] == {"at": at, "record": True}
    assert [x["text"] for x in meta["group"]["lines"]] == [RECORD_LINE] and "ask" not in meta["group"]["lines"][0]
    assert b.prm.send_boss_ask_acks() == 0 and b.texts == []
    _, packet = answer(b, message_kind="money", reply_draft=SHORT, slots={LINK_SLOT: "【小美专属】"},
                       platform=block(DESIGNATED))
    assert packet["status"] == "pending" and packet["meta"]["opening"] is True
    assert packet["meta"]["boss_ask"] is True and packet["meta"]["boss_record"] is True
    assert packet["meta"].get("hold") != BOSS_ASK_HELD
    b.prm.send_approved()
    assert b.texts == []


def test_a_record_while_the_opening_is_queued_is_told_to_that_job(clock, tmp_path, made):
    """(b) The 开场白's job is queued (no worker took it): it stays the 开场白, its meta gets the ask and the group's
    lines now."""
    b = setup(clock, tmp_path, made)
    opening = job_of(b)
    assert meta_of(opening)["opening"] and "boss_ask" not in meta_of(opening)
    b.clock.now += 30
    b.prm.handle(forwarded(b))
    job = job_of(b)
    assert job["id"] == opening["id"] and job["status"] == "pending"
    meta = meta_of(job)
    assert meta["opening"] and meta["boss_ask"] == {"at": b.clock.now, "record": True}
    assert [x["text"] for x in meta["group"]["lines"]] == [RECORD_LINE]
    assert len(b.relay.store.list_jobs(limit=10)) == 1


@pytest.mark.parametrize("wrote", ["a_draft", "nothing"])
def test_a_record_while_the_opening_is_written_has_it_drafted_again_once_back(clock, tmp_path, made, wrote):
    """(c) The 开场白 is being written when the record comes: its draft, once back, is drafted again (a draft: put out of
    date; nothing written: a 开场白 asked for), the new 开场白 carrying the ask."""
    b = setup(clock, tmp_path, made)
    opening = job_of(b)
    b.clock.now += SETTLE_SEC + 1
    assert b.relay.next_job(0, ("prm",))["id"] == opening["id"]      # the Mac writes it now
    b.clock.now += 5
    b.prm.handle(forwarded(b))
    assert job_of(b)["id"] == opening["id"]                          # (nothing else yet)
    b.finish(opening["id"], draft(message_kind="greeting", reply_draft="老师好～" if wrote == "a_draft" else "",
                                  slots={}, stage_proposal=""))
    first = b.prm.store.packet_for_job(opening["id"])
    again = job_of(b)
    assert again["id"] != opening["id"] and meta_of(again)["opening"]
    assert ask_of(again)["record"] is True and [x["text"] for x in meta_of(again)["group"]["lines"]] == [RECORD_LINE]
    assert first["status"] == ("superseded" if wrote == "a_draft" else "no_reply")


def test_an_opening_that_answered_the_record_is_never_drafted_again_for_it(clock, tmp_path, made):
    """The 开场白 that carries the record's ask (its ``at``) is not drafted again for that record once back, even when
    so many lines came after it that its job was not told the record's line: only a newer record does that."""
    b = setup(clock, tmp_path, made, slow=True)
    b.prm.handle(forwarded(b, ts=b.clock.now - 60))
    for n in range(bg.LINES_TOLD + 1):
        b.prm.handle(gmsg(b, f"第{n}句", sender=BOSS_ID, ts=b.clock.now - 50 + n))
    b.backend.catch_up()
    b.prm.boss_groups.sweep()
    opening = job_of(b)
    assert ask_of(opening)["record"] is True
    _, packet = answer(b)
    assert packet["status"] == "pending" and job_of(b) is None      # (no second 开场白)
    assert len(b.relay.store.list_jobs(limit=10)) == 1


def test_a_record_while_the_opening_waits_in_review_has_it_drafted_again(clock, tmp_path, made):
    b = setup(clock, tmp_path, made)
    _, opening = answer(b)
    assert opening["status"] == "pending"
    b.clock.now += 60
    b.prm.handle(forwarded(b))
    assert b.prm.store.packet(opening["id"])["status"] == "superseded"
    job = job_of(b)
    assert meta_of(job)["opening"] and ask_of(job) == {"at": b.clock.now, "record": True}


def test_with_no_opening_left_the_record_asks_for_one(clock, tmp_path, made):
    """(the 开场白 was not sent: 不发) the record has a 开场白 drafted now, as the one that answers it."""
    b = setup(clock, tmp_path, made)
    _, opening = answer(b)
    assert b.prm.decide(opening["id"], "drop")["ok"]
    b.clock.now += 60
    b.prm.handle(forwarded(b))
    job = job_of(b)
    assert meta_of(job)["opening"] and ask_of(job)["record"] is True and b.texts == []


def test_her_own_job_there_first_the_record_joins_it_as_an_at_does_with_no_ack(clock, tmp_path, made):
    """She spoke in the group before we did (her job waits for the Mac): the record joins her job as an @ would, the job
    says it is the boss's ask (``record``); no ack: this account has no line there yet."""
    b = setup(clock, tmp_path, made, auto=True)
    assert b.relay.store.cancel_if_pending(job_of(b)["id"], b.clock.now)       # (her line outdates the 开场白)
    b.clock.now += 30
    b.prm.handle(gmsg(b, "老师好，我想要专属链接"))
    mine = job_of(b)
    b.clock.now += 5
    b.prm.handle(forwarded(b))
    job = job_of(b)
    assert job["id"] == mine["id"] and ask_of(job)["record"] is True
    assert b.prm.send_boss_ask_acks() == 0 and b.texts == []


# ── once we spoke: its own job, as an @ is ─────────────────────────────────────

def test_once_we_spoke_a_record_is_its_own_job_marked_and_the_ack_follows_as_for_an_at(clock, tmp_path, made):
    b = setup(clock, tmp_path, made, auto=True)
    spoke(b)
    at = b.clock.now
    assert b.prm.handle(forwarded(b)) is True
    job = job_of(b)
    meta = meta_of(job)
    assert job["text"] == f"[{time.strftime('%m-%d %H:%M', time.localtime(at))}] {BOSS_ASK_MARK}{RECORD_LINE}"
    assert meta["boss_ask"] == {"at": at, "record": True} and "opening" not in meta
    assert [x["text"] for x in meta["group"]["lines"]][-1] == RECORD_LINE         # (context too, as for an @)
    assert b.prm.send_boss_ask_acks() == 1 and b.texts[-1] == (GROUP, ACK)
    # by day (自动模式 off) its draft waits for a person, BOSS_ASK_HELD, as an @'s
    c = setup(Clock(clock.now), tmp_path / "day", made)
    spoke(c)
    c.prm.handle(forwarded(c))
    _, packet = answer(c, message_kind="faq", reply_draft="好的老师")
    assert packet["status"] == "pending" and packet["meta"]["hold"] == BOSS_ASK_HELD
    assert packet["meta"]["boss_ask"] is True and packet["meta"]["boss_record"] is True


@pytest.mark.parametrize("what", ["hers", "member", "ours", "admin_named_like_him", "unreadable", "too_old"])
def test_what_is_no_record_ask(clock, tmp_path, made, what):
    """Not his ask: a record she forwards (her own draft, as today), another member's or ours (context only, as today),
    one by the admin named like the boss, a 聊天记录 the backend could not read, one read too late."""
    b = setup(clock, tmp_path, made)
    spoke(b)
    names = dict(NAMES)
    try:
        if what == "admin_named_like_him":
            NAMES[ADMIN] = "老板测试"
            b.backend.groups[GROUP]["members"].append(ADMIN)
        msg = {"hers": lambda: forwarded(b, sender=CREATOR), "member": lambda: forwarded(b, sender=MEMBER),
               "ours": lambda: forwarded(b, is_own=True),
               "admin_named_like_him": lambda: forwarded(b, sender=ADMIN),
               "unreadable": lambda: gmsg(b, "[聊天记录] 老板测试：要专属链接", sender=BOSS_ID, msg_type=49,
                                          msg_subtype=19),
               "too_old": lambda: forwarded(b, ts=b.clock.now - 13 * 3600)}[what]()
        b.prm.handle(msg)
    finally:
        NAMES.clear()
        NAMES.update(names)
    job = job_of(b)
    if what == "hers":
        assert job is not None and "boss_ask" not in meta_of(job) and BOSS_ASK_MARK not in job["text"]
    else:
        assert job is None
    assert not any(x.get("ask") for x in kept(b))


def test_the_records_a_group_linked_by_hand_reads_once_stay_context_only(clock, tmp_path, made):
    from test_group_link import GROUP as HAND, linked, setup as link_setup

    b = link_setup(clock, tmp_path, prm_boss_asks="on")
    made(b)
    b.backend.groups[HAND]["members"].append(BOSS_ID)
    special = as_message(record_xml(ITEMS, title=TITLE))["special"]
    b.backend.say(HAND, BOSS_ID, "[文件]", b.clock.now - 600, msg_type=49, special=special)
    linked(b, member=1)
    assert not any(x.get("ask") for x in b.prm.store.boss_group(HAND)["lines"])
    assert all("boss_ask" not in meta_of(j) for j in b.relay.store.list_jobs(limit=10))


# ── the real case, end to end ──────────────────────────────────────────────────

class Pictures(Backend):
    """The fake backend with the files of a record's pictures (``record_picture``)."""

    def __init__(self, **kw):
        super().__init__(**kw)
        self.files: dict = {}

    def record_picture(self, chat, message_id, item):
        return (str(self.files[item]), None) if item in self.files else (None, None)


def test_the_real_case_the_bosss_record_without_an_at_opens_her_commission_and_the_link_goes_into_the_group(
        clock, tmp_path, made):
    """The boss makes the group and forwards his chat with her (her UID typed, a screenshot of her order read by
    PRM_PICTURE_TEXT), no @: one 开场白 job with ``boss_ask.record``; the worker's prompt has the record variant; the
    draft with dy.designated_commission and one short line waits for a person; 「执行」 verified: the short line goes into
    the group, then the 专属链接 step goes there too (she has a private chat with us), bound to that UID."""
    import importlib.util

    from test_prm_worker import ROOT

    b = make(clock, tmp_path, backend=Pictures(slow=True, friends=(CREATOR,)), prm_boss_asks="on", prm_picture_text="on")
    made(b)
    b.prm.picture_text = P.PictureText(Ocr(["我的订单", "测试牌 复古草帽 ¥299", "已签收"]))
    assert boss_makes(b) == 1
    b.backend.files["3"] = picture(tmp_path, "order.png")
    b.prm.handle(forwarded(b, ts=b.clock.now - 20))
    b.backend.catch_up()
    b.prm.boss_groups.sweep()
    [opening] = b.relay.store.list_jobs(limit=10)
    meta = meta_of(opening)
    assert meta["opening"] and meta["boss_ask"]["record"] is True
    [line] = meta["group"]["lines"]
    assert line["text"].split("\n") == [RECORD_LINE, "（聊天记录里第 3 条的图，图里的字：我的订单 / 测试牌 复古草帽 ¥299 / 已签收）"]
    spec = importlib.util.spec_from_file_location("record_ask_worker", ROOT / "tools/claude_relay/worker.py")
    worker = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(worker)
    prompt = worker.prm_prompt({"id": opening["id"], "text": opening["text"], "meta": meta}, meta["party_id"],
                               meta["name"], f"deals/{meta['party_id']}.md", [], []).split("\n")
    assert worker.BOSS_ASK_RECORD_LINE in prompt and worker.BOSS_ASK_LINE not in prompt
    _, packet = answer(b, message_kind="money", reply_draft=SHORT, slots={LINK_SLOT: "【小美专属】"},
                       platform=block(DESIGNATED))
    assert (packet["status"], packet["chat_id"], packet["tool"]) == ("pending", GROUP, "dy.designated_commission")
    assert packet["meta"]["boss_ask"] is True and b.texts == []
    mac_runs(b, approve(b, packet), record())
    b.prm.send_approved()
    assert b.texts == [(GROUP, SHORT)]
    step = b.relay.next_job(0, ("prm",))
    assert step is not None and b.relay.store.get(step["id"])["chat_id"] == GROUP
    assert (step["meta"]["step"]["uid"], step["meta"]["step"]["boss_ask"]) == (DY_UID, True)
    b.finish(step["id"], draft(message_kind="money", reply_draft="老师，您的专属链接：{链接}", slots={},
                               stage_proposal="", platform=block(CHANNEL)))
    link = b.prm.store.packet_for_job(step["id"])
    assert (link["status"], link["chat_id"], link["meta"]["chain_uid"]) == ("pending", GROUP, DY_UID)
    mac_runs(b, approve(b, link), record(link=DY_LINK, channel_id="7200000000000001"))
    b.prm.send_approved()
    assert b.texts[-1] == (GROUP, f"老师，您的专属链接：{DY_LINK}") and all(chat == GROUP for chat, _ in b.texts)
    assert bg.RECORD_LINE_CHARS                                       # (the record's line kept whole: see above)


def test_a_record_the_boss_forwarded_privately_is_answered_by_the_groups_opening_too(clock, tmp_path, made):
    """PRM_BOSS_PREMISE on as well: the record he forwarded to this account privately, kept as the group's context, is
    an ask for the group's 开场白 (``boss_ask.record``); without PRM_BOSS_ASKS the 开场白 hears it as context only."""
    from test_prm_boss_premise import PremiseBackend, record_line

    for asks in (True, False):
        backend = PremiseBackend()
        b = make(Clock(clock.now), tmp_path / str(asks), backend=backend, prm_boss_premise="on",
                 **({"prm_boss_asks": "on"} if asks else {}))
        made(b)
        assert b.prm.boss_groups.scan() == 0
        line = record_line(b.clock.now - 60, [("老板测试", f"她要专属链接，UID {DY_UID}", []), ("小美", "好的", [])])
        backend.private[BOSS_ID] = [line]
        assert boss_makes(b) == 1
        meta = meta_of(job_of(b))
        assert meta["opening"] and meta["group"]["lines"][0]["text"].startswith("[聊天记录]（老板私聊转给我们的）")
        if asks:
            assert meta["boss_ask"] == {"at": line["at"], "record": True}
        else:
            assert "boss_ask" not in meta and not any(x.get("ask") for x in kept(b))
