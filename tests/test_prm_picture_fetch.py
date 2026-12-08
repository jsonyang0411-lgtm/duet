"""取图排队 (PRM_PICTURE_FETCH, 2026-12-08; src/prm/picture_fetch.py ``PictureFetch``, PictureOpening's ``chat_rung`` /
``click_rung`` / the queue's ownership of a queued picture's tries, PrmService's ``handle`` / ``_group_message`` /
``tick`` / ``_reply_waiting``, Tasks ``look_now`` / ``wanted_pictures``).

Measured on the PC (2026-12-04): WeChat 4.x writes a picture's full file only once its bubble is shown on the screen (a
forwarded 聊天记录's once the record is opened); 12 of 27 pictures of real sample tasks never reached the PC.  With the
switch on, a picture of a chat the bot drafts for is queued the moment it is read and ONE loop on PRM's sender thread
fetches it until its file is on disk: looks by name, then (PRM_OPEN_PICTURES on too) its chat opened, the picture
clicked, a record opened, again and again on a back-off schedule, 48 h from the message.  WeChat's cache is a finder that
answers by message id; the backend's window chores are a fake answering as the WCDB one does (tests/test_chat_chores.py
has the chores themselves); the relay and PRM are real (test_prm's Bot).  Every name, id and word is made up.

What these cannot prove: whether WeChat on the PC downloads a picture when its chat is opened by the bot (the ledger
measures it: tools/report/picture_review.py), the real window."""

import json
import time
from unittest.mock import patch

import pytest
from PIL import Image

from test_picture_text import SHE_FORWARDS, as_message, record_xml
from test_prm import CREATOR, Bot, Clock, draft
from test_prm_tasks import make, opened, prepared, take, tick

from src.prm import open_pictures as op
from src.prm import picture_fetch as pf
from src.prm import picture_ledger as pl
from src.prm import tasks as ts

T0 = time.mktime((2026, 12, 8, 10, 0, 0, 0, 0, -1))
OTHER = "wxid_her02"


def name_of(mid):
    return f"{abs(hash(mid)) % 16 ** 8:08x}" * 4


class Disk:
    """WeChat's cache as the bot looks into it, by message id: a picture's full file is here once it ``arrives``;
    every look by name written down (message id, when)."""

    def __init__(self, tmp_path, clock):
        self.tmp, self.clock = tmp_path, clock
        self.files: dict = {}
        self.looks: list = []

    def arrive(self, mid):
        path = self.tmp / f"full-{mid}.jpg"
        Image.new("RGB", (40, 30), (200, 10, 10)).save(path, "JPEG")
        self.files[mid] = str(path)

    def find(self, lookup, rec):
        msg = rec[0] if isinstance(rec, list) else rec
        mid = str(msg.get("message_id") or "")
        if not isinstance(rec, list):
            self.looks.append((mid, self.clock.now))
        return self.files.get(mid, "")

    def patches(self):
        return (patch("src.wechat.media.find_recent_image_path", side_effect=self.find),
                patch("src.wechat.media.find_named_image_path", side_effect=self.find))


class Window:
    """The WCDB backend's window chores and a record's pictures: each chore written down (and when); ``on_chat`` the
    pictures a chat's opening brings, ``on_click`` the ones a click brings, ``on_record`` a record's opening's;
    ``refuse``: a NOT_TOUCHED answer to every chore; ``poll``: this is the WCDB poll thread."""

    def __init__(self, disk, clock):
        self.disk, self.clock = disk, clock
        self.calls: list = []
        self.times: list = []
        self.on_chat: dict = {}
        self.on_click: set = set()
        self.on_record: dict = {}
        self.records: dict = {}
        self.refuse = ""
        self.poll = False

    def own_wxid(self):
        return "wxid_me01"

    def on_poll_thread(self):
        return self.poll

    def _did(self, *call):
        self.calls.append(call)
        self.times.append(self.clock.now)

    def open_chat_pictures(self, chat, present, wait=None):
        self._did("chat", chat)
        if self.refuse:
            return {"ok": False, "reason": self.refuse}
        for mid in self.on_chat.get(chat, ()):
            self.disk.arrive(mid)
        ok = bool(present())
        return {"ok": ok, "reason": "chat" if ok else "not_downloaded"}

    def open_chat_picture(self, chat, message_id, present, wait=None):
        self._did("picture", chat, message_id)
        if self.refuse:
            return {"ok": False, "reason": self.refuse}
        if message_id in self.on_click:
            self.disk.arrive(message_id)
        ok = bool(present())
        return {"ok": ok, "reason": "opened" if ok else "not_downloaded"}

    def open_record_pictures(self, chat, message_id, present, wait=None):
        self._did("record", chat, message_id)
        if self.refuse:
            return {"ok": False, "reason": self.refuse}
        for place in self.on_record.get((chat, message_id), ()):
            path = self.disk.tmp / f"rec-{message_id}-{place}.jpg"
            Image.new("RGB", (40, 30), (9, 9, 9)).save(path, "JPEG")
            self.records[(chat, message_id, place)] = str(path)
        ok = bool(present())
        return {"ok": ok, "reason": "opened" if ok else "not_downloaded"}

    def record_picture(self, chat, message_id, item):
        if (chat, message_id, item) in self.records:
            return self.records[(chat, message_id, item)], None
        if item in ("2", "4"):
            return None, {"found": []}
        return None, None


@pytest.fixture
def clock():
    return Clock(T0)


@pytest.fixture
def made():
    bots = []
    yield bots.append
    for b in bots:
        b.prm.stop()
        b.relay.stop()


def wire(b, clock, tmp_path):
    """The fake backend attached; PictureOpening's and the loop's clocks the test's."""
    disk = Disk(tmp_path, clock)
    win = Window(disk, clock)
    b.prm.boss_groups.attach(win)
    b.prm.open_pictures._sleep = lambda s: None
    b.prm.open_pictures._monotonic = lambda: clock.now
    b.prm.picture_fetch._monotonic = lambda: clock.now
    return disk, win


def bot(clock, tmp_path, made, fetch="on", window="on", **prm):
    b = Bot(clock, tmp_path, prm_picture_fetch=fetch, prm_open_pictures=window, **prm)
    made(b)
    b.prm.register(CREATOR, "小美", "测试达人")
    disk, win = wire(b, clock, tmp_path)
    return b, disk, win


def pic(b, mid, chat=CREATOR, at=None):
    return {"message_id": mid, "chat_id": chat, "sender_id": chat, "sender_name": "小美", "content": "[图片]",
            "msg_type": 3, "is_group": False, "timestamp": b.clock.now if at is None else at,
            "media_names": [name_of(mid)]}


def at(b, clock, secs, disk):
    """The clock moved to ``secs`` after T0, one round of the loop then."""
    clock.now = T0 + secs
    a, c = disk.patches()
    with a, c:
        b.prm.picture_fetch.sweep()


def rows(b, mid):
    return [r for r in b.prm.store.picture_ledger() if r["message_id"] == mid]


def steps(row):
    return [(a["step"], a["out"], a.get("why", "")) for a in row["attempts"]]


def entry(b, mid, kind="m", chat=CREATOR):
    return b.prm.picture_fetch._entries.get(f"{kind} {chat} {mid}")


# ── off, the Mac's edge side ─────────────────────────────────────────────────────────────────────────────────────

def test_off_nothing_is_queued_nothing_looked_for_and_the_openings_are_as_before(clock, tmp_path, made):
    b, disk, win = bot(clock, tmp_path, made, fetch="off")
    a, c = disk.patches()
    with a, c:
        b.prm.handle(b.msg("[图片]", msg_type=3, message_id="m-1", media_names=[name_of("m-1")]))
        looks = list(disk.looks)
        for _ in range(5):
            clock.now += 60
            b.prm.tick()
    assert b.prm.picture_fetch.on is False and b.prm.open_pictures.fetch is None
    assert b.prm.picture_fetch._entries == {} and b.prm.store.meta_value(pf.STATE) is None
    assert disk.looks == looks                                             # (no look of the loop's)
    assert win.calls == [("picture", CREATOR, "m-1")]                      # (PRM_OPEN_PICTURES' own opening, as before)
    assert b.prm.picture_ledger.on_found is None and b.prm.picture_ledger.on_missing is None


def test_the_macs_edge_side_never_queues(clock, tmp_path, made):
    b, disk, win = bot(clock, tmp_path, made, wechat_backend="edge")
    b.prm.picture_fetch.heard(pic(b, "m-1"))
    at(b, clock, 30, disk)
    assert b.prm.picture_fetch.on is False and b.prm.store.meta_value(pf.STATE) is None and win.calls == []


# ── rung a: looks by name ────────────────────────────────────────────────────────────────────────────────────

def test_a_picture_a_moment_late_is_found_by_a_look_by_name_with_no_window_touched(clock, tmp_path, made):
    b, disk, win = bot(clock, tmp_path, made)
    b.prm.picture_fetch.heard(pic(b, "m-1"))
    assert entry(b, "m-1") is not None                                     # (queued at once, nothing looked)
    assert disk.looks == []
    at(b, clock, 1, disk)
    disk.arrive("m-1")                                                     # (its file lands a moment later)
    at(b, clock, 3, disk)
    assert entry(b, "m-1") is None and win.calls == []
    [row] = rows(b, "m-1")
    assert steps(row) == [("first", "missing", ""), ("fetch_name", "found", "")] and row["found_step"] == "fetch_name"
    assert json.loads(b.prm.store.meta_value(pf.STATE)) == {"entries": {}}


def test_the_looks_by_name_back_off_and_only_the_fetch_switch_on_never_touches_the_window(clock, tmp_path, made):
    b, disk, win = bot(clock, tmp_path, made, window="off")
    b.prm.picture_fetch.heard(pic(b, "m-1"))
    for secs in range(0, 7300, 5):
        at(b, clock, secs + 1, disk)
    times = [t - T0 for mid, t in disk.looks]
    assert times[:4] == [1, 6, 11, 21]                                      # (at +1, +3, +8, +20: the 5 s rounds)
    fast = [b2 - a2 for a2, b2 in zip(times[4:], times[5:]) if b2 < pf.NAME_FAST_SEC]
    slow = [b2 - a2 for a2, b2 in zip(times, times[1:]) if a2 > pf.NAME_FAST_SEC + pf.NAME_EVERY]
    assert fast and all(pf.NAME_EVERY <= d < pf.NAME_EVERY + 5 for d in fast)
    assert slow and all(pf.NAME_SLOW_EVERY <= d < pf.NAME_SLOW_EVERY + 5 for d in slow)
    assert win.calls == [] and entry(b, "m-1")["wins"] == 0                 # (no window: PRM_OPEN_PICTURES off)


# ── rungs b, c, d ─────────────────────────────────────────────────────────────────────────────────────────────

def test_three_pictures_of_one_chat_one_opening_of_the_chat_brings_them_all(clock, tmp_path, made):
    b, disk, win = bot(clock, tmp_path, made)
    for mid in ("m-1", "m-2", "m-3"):
        b.prm.picture_fetch.heard(pic(b, mid))
    win.on_chat[CREATOR] = ("m-1", "m-2", "m-3")
    at(b, clock, 5, disk)
    assert win.calls == []                                                 # (the first window attempt: FIRST_WINDOW_SEC)
    at(b, clock, pf.FIRST_WINDOW_SEC, disk)
    assert win.calls == [("chat", CREATOR)] and b.prm.picture_fetch._entries == {}
    for mid in ("m-1", "m-2", "m-3"):
        [row] = rows(b, mid)
        assert row["found_step"] == "fetch_chat" and steps(row)[-1] == ("fetch_chat", "found", "")


def test_one_still_missing_after_its_chats_opening_is_clicked(clock, tmp_path, made):
    b, disk, win = bot(clock, tmp_path, made)
    for mid in ("m-1", "m-2", "m-3"):
        b.prm.picture_fetch.heard(pic(b, mid))
    win.on_chat[CREATOR] = ("m-1", "m-2")
    win.on_click.add("m-3")
    at(b, clock, pf.FIRST_WINDOW_SEC, disk)
    assert win.calls == [("chat", CREATOR), ("picture", CREATOR, "m-3")] and b.prm.picture_fetch._entries == {}
    [row] = rows(b, "m-3")
    assert ("fetch_chat", "missing", "") in steps(row) and row["found_step"] == "fetch_click"
    assert ("fetch_click", "found", "opened") in steps(row)


def test_a_record_is_opened_once_for_all_its_pictures(clock, tmp_path, made):
    b, disk, win = bot(clock, tmp_path, made)
    record = as_message(record_xml(SHE_FORWARDS))
    b.prm.picture_fetch.heard(b.msg("[文件]", msg_type=49, special=record["special"], message_id="rec1"))
    assert entry(b, "rec1", "r")["places"] == ["2", "4"]
    win.on_record[(CREATOR, "rec1")] = ("2", "4")
    at(b, clock, 1, disk)
    assert win.calls == []
    at(b, clock, pf.FIRST_WINDOW_SEC, disk)
    assert win.calls == [("record", CREATOR, "rec1")] and b.prm.picture_fetch._entries == {}
    for place in ("2", "4"):
        [row] = [r for r in rows(b, "rec1") if r["place"] == place]
        assert row["kind"] == "record" and row["found_step"] == "fetch_record"
        assert ("fetch_record", "opened", "opened") in steps(row)


def test_the_window_attempts_back_off_and_end(clock, tmp_path, made):
    b, disk, win = bot(clock, tmp_path, made)
    b.prm.picture_fetch.heard(pic(b, "m-1"))
    for secs in range(0, 9000, 5):
        at(b, clock, secs, disk)
    starts = [t - T0 for t, call in zip(win.times, win.calls) if call[0] == "chat"]
    clicks = [t - T0 for t, call in zip(win.times, win.calls) if call[0] == "picture"]
    assert starts == clicks == [pf.FIRST_WINDOW_SEC, 120, 900, 7200]       # (at once, +2 min, +15 min, +2 h)
    assert entry(b, "m-1")["wins"] == len(pf.WINDOW_AT)
    assert b.prm.open_pictures.picture(CREATOR, "m-1", lambda: False) is False    # (tried enough: nobody opens it)
    assert len(win.calls) == 8
    # 48 h after the message it is given up; one older than that is never queued
    at(b, clock, pf.END_SEC + 1, disk)
    assert entry(b, "m-1") is None
    [row] = rows(b, "m-1")
    assert steps(row)[-1] == ("fetch_name", "missing", "ended")
    b.prm.picture_fetch.heard(pic(b, "m-old", at=clock.now - pf.END_SEC - 5))
    assert entry(b, "m-old") is None


def test_the_hours_caps_chat_openings_apart_from_clicks(clock, tmp_path, made, monkeypatch):
    monkeypatch.setattr(op, "CHAT_PER_HOUR", 2)
    monkeypatch.setattr(op, "PER_HOUR", 2)
    b, disk, win = bot(clock, tmp_path, made)
    chats = [CREATOR, OTHER, "wxid_her03", "wxid_her04"]
    for n, chat in enumerate(chats[1:], 2):
        b.prm.register(chat, f"测试{n}", "测试达人")
    for chat in chats:
        b.prm.picture_fetch.heard(pic(b, f"m-{chat}", chat=chat))
    for secs in range(10, 600, 5):
        at(b, clock, secs, disk)
    assert len([c for c in win.calls if c[0] == "chat"]) == 2 and len([c for c in win.calls if c[0] == "picture"]) == 2
    refused = {s for chat in chats for r in rows(b, f"m-{chat}") for s in steps(r) if s[1] == "skipped"}
    assert ("fetch_chat", "skipped", "chat_gap") in refused                # (10 s between two chat openings)
    assert {e["wins"] for e in b.prm.picture_fetch._entries.values()} == {0, 1}   # (two pictures clicked, two not yet)
    before = len(win.calls)
    for secs in range(3700, 3800, 5):                                       # (an hour on: the caps are new)
        at(b, clock, secs, disk)
    assert len(win.calls) > before
    # the chat openings' cap and gap on their own: a chat a gap apart, the third one in the hour refused
    o = b.prm.open_pictures
    o._chats.clear()
    clock.now += 7200
    assert o.chat_rung(CREATOR, lambda: False) == (True, "not_downloaded")
    assert o.chat_rung(OTHER, lambda: False) == (False, "chat_gap")
    clock.now += op.CHAT_GAP_SEC
    assert o.chat_rung(OTHER, lambda: False)[0] is True
    clock.now += op.CHAT_GAP_SEC
    assert o.chat_rung("wxid_her03", lambda: False) == (False, "chat_hour")


def test_an_answer_before_the_window_was_touched_costs_no_try(clock, tmp_path, made):
    b, disk, win = bot(clock, tmp_path, made)
    b.prm.picture_fetch.heard(pic(b, "m-1"))
    win.refuse = "no_name"
    at(b, clock, pf.FIRST_WINDOW_SEC, disk)
    assert win.calls == [("chat", CREATOR), ("picture", CREATOR, "m-1")]
    e = entry(b, "m-1")
    assert e["wins"] == 0 and e["win_next"] == T0 + pf.FIRST_WINDOW_SEC + pf.UNTOUCHED_SEC
    assert {("fetch_chat", "skipped", "no_name"), ("not_opened", "skipped", "no_name")} <= set(steps(rows(b, "m-1")[0]))
    at(b, clock, 300, disk)
    assert len(win.calls) == 2
    win.refuse = ""
    at(b, clock, pf.FIRST_WINDOW_SEC + pf.UNTOUCHED_SEC, disk)
    assert len(win.calls) == 4 and entry(b, "m-1")["wins"] == 1


def test_never_on_a_blocked_thread(clock, tmp_path, made):
    b, disk, win = bot(clock, tmp_path, made)
    b.prm.picture_fetch.heard(pic(b, "m-1"))
    clock.now = T0 + pf.FIRST_WINDOW_SEC
    a, c = disk.patches()
    with a, c:
        with b.prm.boss_groups._lock:                                       # (as the premise hook runs)
            b.prm.picture_fetch.sweep()
        assert win.calls == [] and entry(b, "m-1")["wins"] == 0 and disk.looks   # (its look by name: made)
        win.poll = True                                                      # (the WCDB poll thread)
        b.prm.picture_fetch.sweep()
        assert win.calls == []
        win.poll = False
        b.prm.picture_fetch.sweep()
    assert win.calls == [("chat", CREATOR), ("picture", CREATOR, "m-1")]


def test_a_reply_waiting_to_be_sent_goes_first(clock, tmp_path, made):
    b, disk, win = bot(clock, tmp_path, made)
    events: list = []
    sending = b.prm._send
    b.prm._send = lambda chat, text: events.append(("send", text)) or sending(chat, text)
    opening = win.open_chat_pictures
    win.open_chat_pictures = lambda chat, present, wait=None: events.append(("open", chat)) or opening(chat, present)
    b.prm.handle(b.msg("在吗"))
    job = b.worker_takes()
    b.finish(job["id"], draft(reply_draft="在的老师", message_kind="greeting"))
    [packet] = [p for p in b.prm.store.packets() if p["status"] == "pending"]
    assert b.prm.decide(packet["id"], "send")["ok"]
    b.prm.picture_fetch.heard(pic(b, "m-1"))
    clock.now += pf.FIRST_WINDOW_SEC
    a, c = disk.patches()
    with a, c:
        b.prm.picture_fetch.sweep()
        assert win.calls == [] and disk.looks                               # (looks by name meanwhile: fine)
        b.prm.tick()                                                         # (this round: the reply goes)
        assert ("send", "在的老师") in events and ("open", CREATOR) not in events
        clock.now += 5
        b.prm.tick()
    assert events.index(("send", "在的老师")) < events.index(("open", CREATOR))


def test_a_round_takes_no_more_than_its_time(clock, tmp_path, made):
    b, disk, win = bot(clock, tmp_path, made)
    b.prm.register(OTHER, "测试2", "测试达人")
    for chat in (CREATOR, OTHER):
        b.prm.picture_fetch.heard(pic(b, f"m-{chat}", chat=chat))
    took = [0.0]
    b.prm.picture_fetch._monotonic = lambda: took[0]
    clicking = win.open_chat_picture

    def slow(chat, mid, present, wait=None):
        took[0] += 20                                                       # (a click and its viewer's wait)
        return clicking(chat, mid, present)
    win.open_chat_picture = slow
    at(b, clock, pf.FIRST_WINDOW_SEC, disk)
    assert [c[0] for c in win.calls] == ["chat", "picture"]                 # (the second chat: the next round's)


# ── one owner of a picture's tries; a restart ─────────────────────────────────────────────────────────────────

def test_the_draft_paths_opening_is_the_queues_first_attempt_never_a_second_one(clock, tmp_path, made):
    b, disk, win = bot(clock, tmp_path, made)
    a, c = disk.patches()
    with a, c:
        b.prm.handle(b.msg("[图片]", msg_type=3, message_id="m-1", media_names=[name_of("m-1")]))
    assert win.calls == [("picture", CREATOR, "m-1")]                      # (opened at once, as the draft needs it)
    assert entry(b, "m-1")["wins"] == 1 and entry(b, "m-1")["need"] == ["draft"]
    at(b, clock, op.GAP_SEC + 5, disk)
    assert len(win.calls) == 1                                              # (the loop's next: +2 min)
    with a, c:
        assert b.prm.open_pictures.picture(CREATOR, "m-1", lambda: False) is False   # (a task's: not its turn)
        assert b.prm.open_pictures.picture_refusal(CREATOR, "m-1") == op.QUEUED_WHY
    assert len(win.calls) == 1
    at(b, clock, 120, disk)
    assert win.calls[1:] == [("chat", CREATOR), ("picture", CREATOR, "m-1")]
    assert ("not_opened", "skipped", "queued") in steps(rows(b, "m-1")[0])


def test_a_task_never_spends_a_try_the_queue_spent(clock, tmp_path, made):
    b = make(clock, tmp_path, prm_picture_fetch="on", prm_open_pictures="on")
    made(b)
    disk, win = wire(b, clock, tmp_path)
    a, c = disk.patches()
    with a, c:
        opened(b)
        msg = pic(b, "m-1")
        b.prm.picture_fetch.heard(msg)
        party = b.prm.store.party_by_wxid(CREATOR)
        b.prm.tasks.heard(party, "[图片]", clock.now, chat_id=CREATOR, msg=msg, lost=1)
        tick(b, pf.FIRST_WINDOW_SEC)                       # (the loop's first attempt, then the task's round)
        assert win.calls == [("chat", CREATOR), ("picture", CREATOR, "m-1")]
        assert b.prm.tasks._load()["prep"] is None                          # (it waits out the gap after a click …)
        tick(b, op.GAP_SEC + 1)
        assert b.prm.tasks._load()["prep"] is not None                      # (… then prepared as it is: the queue has it)
        job = take(b, ts.PREPARE_OP)
        assert job["meta"]["pictures"] == [{"no": 1, "line": 1, "lost": True, "tried": True}]
    assert len(win.calls) == 2


def test_a_restart_keeps_the_queue_and_its_tries(clock, tmp_path, made):
    from test_prm_tasks import restarted
    b, disk, win = bot(clock, tmp_path, made)
    b.prm.picture_fetch.heard(pic(b, "m-1"))
    b.prm.picture_fetch.heard(pic(b, "m-2"))
    at(b, clock, pf.FIRST_WINDOW_SEC, disk)
    assert entry(b, "m-1")["wins"] == 1 and entry(b, "m-2")["wins"] == 0    # (one click a round: GAP_SEC)
    assert b.prm.picture_fetch.claim(("picture", CREATOR, "m-2"), on_demand=False) == ""   # (in flight …)
    restarted(b)
    disk, win = wire(b, clock, tmp_path)
    assert b.prm.picture_fetch.on and b.prm.open_pictures.fetch is b.prm.picture_fetch
    assert entry(b, "m-1")["wins"] == 1 and entry(b, "m-2")["wins"] == 1    # (… counted: it may have opened)
    assert not entry(b, "m-2")["busy"]
    at(b, clock, 60, disk)
    assert win.calls == []
    at(b, clock, 120, disk)
    assert ("picture", CREATOR, "m-1") in win.calls


# ── the order; a task that waits for it moves ─────────────────────────────────────────────────────────────────

def test_a_picture_a_task_waits_for_first_then_the_newest_a_chats_pictures_together(clock, tmp_path, made):
    b, disk, win = bot(clock, tmp_path, made)
    b.prm.register(OTHER, "测试2", "测试达人")
    b.prm.picture_fetch.heard(pic(b, "old", chat=OTHER, at=T0 - 600))
    b.prm.picture_fetch.missing(CREATOR, "drafted", "", pic(b, "drafted", at=T0 - 300), pl.DRAFT, T0 - 300)
    b.prm.picture_fetch.heard(pic(b, "new", chat=OTHER, at=T0 - 100))
    b.prm.picture_fetch.heard(pic(b, "newest", at=T0 - 10))
    order = [e["id"] for _, e in b.prm.picture_fetch._order()]
    assert order == ["drafted", "newest", "new", "old"]                    # (a draft's first, its chat's together)
    b.prm.tasks.wanted_pictures = lambda: {(OTHER, "old")}
    b.prm.picture_fetch._wanted_at = None
    assert [e["id"] for _, e in b.prm.picture_fetch._order()] == ["old", "new", "drafted", "newest"]


def test_a_task_waiting_for_the_picture_prepares_again_when_the_queue_finds_it(clock, tmp_path, made):
    b = make(clock, tmp_path, prm_picture_fetch="on")
    made(b)
    disk, win = wire(b, clock, tmp_path)
    a, c = disk.patches()
    with a, c:
        task = opened(b)
        msg = pic(b, "m-1")
        b.prm.picture_fetch.heard(msg)
        party = b.prm.store.party_by_wxid(CREATOR)
        b.prm.tasks.heard(party, "[图片]", clock.now, chat_id=CREATOR, msg=msg, lost=1)
        tick(b)
        job = take(b, ts.PREPARE_OP)
        b.finish(job["id"], text=json.dumps(prepared(job, gaps=["picture_lost"], items=[], lost=1), ensure_ascii=False))
        assert b.prm.store.task(task["id"])["state"] == "waiting_admin"
        assert b.prm.tasks.wanted_pictures() == {(CREATOR, "m-1")}
        disk.arrive("m-1")                                                   # (somebody scrolled to it)
        b.prm.tasks._looked = clock.now                                      # (the task's own minute not over)
        entry(b, "m-1")["look_next"] = 0                                     # (the queue's look due)
        tick(b, ts.ROUND_SEC + 1)
        again = take(b, ts.PREPARE_OP)
    assert again["meta"]["lost"] == 0 and again["meta"]["pictures"] == [{"no": 1, "line": 1, "file": 0}]
    assert entry(b, "m-1") is None and win.calls == []


def test_a_picture_of_a_chat_no_longer_drafted_for_is_let_go(clock, tmp_path, made):
    b, disk, win = bot(clock, tmp_path, made)
    b.prm.picture_fetch.heard(pic(b, "m-1"))
    b.prm.picture_fetch.heard(pic(b, "m-x", chat="wxid_stranger01"))      # (nobody it drafts for: never queued)
    assert entry(b, "m-x", chat="wxid_stranger01") is None
    party = b.prm.store.party_by_wxid(CREATOR)
    b.prm.store.update_party(party["id"], active=False)
    at(b, clock, pf.FIRST_WINDOW_SEC, disk)
    assert entry(b, "m-1") is None and win.calls == [] and disk.looks == []


def test_a_group_line_is_queued_and_a_record_of_the_boss_found_missing_too(clock, tmp_path, made):
    from test_prm_boss_groups import BOSS_ID, GROUP, ME, boss_makes, make as group_make
    b = group_make(clock, tmp_path, prm_picture_fetch="on", prm_open_pictures="on")
    made(b)
    boss_makes(b, members=(ME, BOSS_ID, CREATOR))
    b.prm.boss_groups.backend.open_chat_pictures = lambda chat, present, wait=None: {"ok": False, "reason": "chat"}
    line = {"message_id": "g-1", "chat_id": GROUP, "sender_id": BOSS_ID, "sender_name": "老板测试", "content": "[图片]",
            "msg_type": 3, "is_group": True, "timestamp": clock.now, "media_names": [name_of("g-1")]}
    b.prm.handle(line)                                                       # (the boss's picture: only context)
    assert entry(b, "g-1", chat=GROUP) is not None
    b.prm.picture_ledger.looked("wxid_stranger01", "rec9", "3", None, {"found": []})
    assert b.prm.picture_fetch._entries.get("r wxid_stranger01 rec9") is None   # (a chat it does not draft for)
