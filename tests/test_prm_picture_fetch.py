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

import contextlib
import json
import logging
import time
from unittest.mock import patch

import pytest
from PIL import Image

from types import SimpleNamespace

from test_picture_text import SHE_FORWARDS, as_message, record_xml
from test_prm import CREATOR, Bot, Clock, draft
from test_prm_tasks import make, opened, prepared, take, tick

from src.prm import open_pictures as op
from src.prm import picture_fetch as pf
from src.prm import picture_ledger as pl
from src.prm import tasks as ts
from src.wechat import media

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
                patch("src.wechat.media.find_named_image_path", side_effect=self.find),
                patch("src.wechat.media.find_named_image_paths", side_effect=self.find_all))

    def find_all(self, lookup, recs):
        """The queue's looks of a chat's pictures at once (one walk of the chat's folder: counted as one)."""
        self.walks = getattr(self, "walks", 0) + 1
        for rec in recs:
            self.looks.append((str(rec.get("message_id") or ""), self.clock.now))
        return {str(r.get("message_id")): self.files[str(r.get("message_id"))] for r in recs
                if str(r.get("message_id")) in self.files}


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
        self.waits = [*getattr(self, "waits", []), wait]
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
    with patched(disk):
        b.prm.picture_fetch.sweep()


@contextlib.contextmanager
def patched(disk):
    a, c, d = disk.patches()
    with a, c, d:
        yield


def rows(b, mid):
    return [r for r in b.prm.store.picture_ledger() if r["message_id"] == mid]


def steps(row):
    return [(a["step"], a["out"], a.get("why", "")) for a in row["attempts"]]


def entry(b, mid, kind="m", chat=CREATOR):
    return b.prm.picture_fetch._entries.get(f"{kind} {chat} {mid}")


# ── off, the Mac's edge side ─────────────────────────────────────────────────────────────────────────────────────

def test_off_nothing_is_queued_nothing_looked_for_and_the_openings_are_as_before(clock, tmp_path, made):
    b, disk, win = bot(clock, tmp_path, made, fetch="off")
    with patched(disk):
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
    assert ("fetch_chat", "skipped", "chat_hour") in refused               # (the third chat: on to its click)
    assert not [s for s in refused if s[2] in ("chat_gap", "gap", "hour")]  # (a gap, the hour's clicks: the round ends)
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
    with patched(disk):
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
    with patched(disk):
        b.prm.picture_fetch.sweep()
        assert win.calls == [] and disk.looks                               # (looks by name meanwhile: fine)
        b.prm.tick()                                                         # (the reply goes, then the window)
    assert ("send", "在的老师") in events and ("open", CREATOR) in events
    assert events.index(("send", "在的老师")) < events.index(("open", CREATOR))


def test_a_holding_reply_due_goes_before_the_window(clock, tmp_path, made):
    """Review #9: a 「稍等」 due is sent by the same tick before the window rungs (they run last in it)."""
    from test_prm_lifecycle import drafted
    from src.prm.service import HOLDING_TEXT
    b, disk, win = bot(clock, tmp_path, made)
    events: list = []
    sending = b.prm._send
    b.prm._send = lambda chat, text: events.append(("send", text)) or sending(chat, text)
    opening = win.open_chat_pictures
    win.open_chat_pictures = lambda chat, present, wait=None: events.append(("open", chat)) or opening(chat, present)
    drafted(b)
    clock.now += 11 * 60
    b.prm.picture_fetch.heard(pic(b, "m-1", at=clock.now - pf.FIRST_WINDOW_SEC))
    entry(b, "m-1")["win_next"] = clock.now
    with patched(disk):
        b.prm.tick()
    assert ("send", HOLDING_TEXT) in events and ("open", CREATOR) in events
    assert events.index(("send", HOLDING_TEXT)) < events.index(("open", CREATOR))


def test_a_round_takes_no_more_than_its_time(clock, tmp_path, made, monkeypatch):
    """Only the round's bound stops it here (no gap between openings: review of 6eafa69 #13, the gaps on a frozen
    clock stopped the round, not the bound)."""
    monkeypatch.setattr(op, "GAP_SEC", 0)
    monkeypatch.setattr(op, "CHAT_GAP_SEC", 0)
    b, disk, win = bot(clock, tmp_path, made)
    b.prm.register(OTHER, "测试2", "测试达人")
    for chat in (CREATOR, OTHER):
        b.prm.picture_fetch.heard(pic(b, f"m-{chat}", chat=chat))
    took = [0.0]
    b.prm.picture_fetch._monotonic = lambda: took[0]
    clicking = win.open_chat_picture

    def slow(chat, mid, present, wait=None):
        took[0] += 25                                                       # (a click and its viewer's wait)
        return clicking(chat, mid, present)
    win.open_chat_picture = slow
    at(b, clock, pf.FIRST_WINDOW_SEC, disk)
    assert [c[0] for c in win.calls] == ["chat", "picture"]                 # (the second chat: the next round's)
    took[0] = 0.0
    at(b, clock, pf.FIRST_WINDOW_SEC + 5, disk)
    assert [c[0] for c in win.calls] == ["chat", "picture", "chat", "picture"]
    monkeypatch.setattr(pf, "TICK_SEC", 10 ** 6)                            # (without the bound: both in one round)
    win.calls.clear()
    for chat in ("wxid_her03", "wxid_her04"):
        b.prm.register(chat, "测试3", "测试达人")
        b.prm.picture_fetch.heard(pic(b, f"m-{chat}", chat=chat))
    took[0] = 0.0
    at(b, clock, 2 * pf.FIRST_WINDOW_SEC + 5, disk)
    assert [c[0] for c in win.calls] == ["chat", "picture", "chat", "picture"]


# ── one owner of a picture's tries; a restart ─────────────────────────────────────────────────────────────────

def test_the_draft_paths_opening_is_the_queues_first_attempt_never_a_second_one(clock, tmp_path, made):
    b, disk, win = bot(clock, tmp_path, made)
    with patched(disk):
        b.prm.handle(b.msg("[图片]", msg_type=3, message_id="m-1", media_names=[name_of("m-1")]))
    assert win.calls == [("picture", CREATOR, "m-1")]                      # (opened at once, as the draft needs it)
    assert entry(b, "m-1")["wins"] == 1 and entry(b, "m-1")["need"] == ["draft"]
    at(b, clock, op.GAP_SEC + 5, disk)
    assert len(win.calls) == 1                                              # (the loop's next: +2 min)
    with patched(disk):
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
    with patched(disk):
        opened(b)
        msg = pic(b, "m-1")
        b.prm.picture_fetch.heard(msg)
        party = b.prm.store.party_by_wxid(CREATOR)
        b.prm.tasks.heard(party, "[图片]", clock.now, chat_id=CREATOR, msg=msg, lost=1)
        tick(b, pf.FIRST_WINDOW_SEC)               # (the task's round makes the first attempt: the queue's one)
        assert win.calls == [("picture", CREATOR, "m-1")] and entry(b, "m-1")["wins"] == 1
        assert b.prm.tasks._load()["prep"] is not None                      # (prepared after it, as it is)
        job = take(b, ts.PREPARE_OP)
        assert job["meta"]["pictures"] == [{"no": 1, "line": 1, "lost": True, "tried": True}]
        for _ in range(4):
            tick(b, 20)                                                      # (the queue's next: +2 min, not before)
        assert win.calls == [("picture", CREATOR, "m-1")]
        tick(b, 60)
    assert win.calls[1:] == [("chat", CREATOR), ("picture", CREATOR, "m-1")]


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
    with patched(disk):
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


# ── fix round 2026-12-08: the review's proofs, and the coordinator's two changes ──────────────────────────────────

def test_a_records_picture_found_only_as_its_thumbnail_stays_queued_and_its_record_is_opened(clock, tmp_path, made):
    """Review #1: ``record_picture`` hands over a picture's thumbnail (「N_t」) when only that is on this PC: the ledger
    wrote THUMB, and the queue took the place out as here: no record opening was ever made."""
    b, disk, win = bot(clock, tmp_path, made)
    record = as_message(record_xml(SHE_FORWARDS))
    b.prm.picture_fetch.heard(b.msg("[文件]", msg_type=49, special=record["special"], message_id="rec1"))
    thumbs = tmp_path / "Rec" / "abc" / "Img"
    thumbs.mkdir(parents=True)
    source = thumbs / "1_t"
    source.write_bytes(b"x")
    decoded = tmp_path / "decoded-1.jpg"
    Image.new("RGB", (8, 8)).save(decoded, "JPEG")
    real = win.record_picture

    def record_picture(chat, mid, item):
        if (chat, mid, item) in win.records:
            return real(chat, mid, item)
        media.note_source(str(decoded), str(source))                       # (as the backend tells the ledger)
        return str(decoded), None
    win.record_picture = record_picture
    win.on_record[(CREATOR, "rec1")] = ("2", "4")
    at(b, clock, 1, disk)
    assert entry(b, "rec1", "r")["places"] == ["2", "4"]                    # (a thumbnail is no picture)
    for place in ("2", "4"):
        [row] = [r for r in rows(b, "rec1") if r["place"] == place]
        assert row["found_at"] is None and steps(row)[-1][1] == "thumbnail"
    at(b, clock, pf.FIRST_WINDOW_SEC, disk)
    assert win.calls == [("record", CREATOR, "rec1")] and entry(b, "rec1", "r") is None


def test_a_picture_taken_by_its_time_is_not_its_own_and_stays_queued(clock, tmp_path, made):
    """Review #2: before any name named a file this run (a restart's catch-up), the first look takes the picture nearest
    in time, another message's: never written as found, never out of the queue."""
    from test_prm_second_look import img_folder, write_picture
    from src.relay.attachments import Held, resolve
    media.forget_claims()
    try:
        b, disk, win = bot(clock, tmp_path, made)
        folder = img_folder(tmp_path / "wx", chat=CREATOR)
        other = write_picture(folder / ("f" * 32 + ".jpg"))
        import os
        os.utime(other, (T0 - 1, T0 - 1))
        msg = pic(b, "m-1", at=T0)
        b.prm.picture_fetch.heard(msg)
        held = Held("image", msg, 0, ledger=b.prm.picture_ledger.noter(msg, pl.DRAFT))
        path, _, _ = resolve(SimpleNamespace(wechat_data_dir=str(tmp_path / "wx")), held, 1)
        assert path == str(other)                                           # (the relay's answer: as before)
        [row] = rows(b, "m-1")
        assert steps(row) == [("first", "missing", "by_time")] and row["found_at"] is None
        assert entry(b, "m-1") is not None and entry(b, "m-1")["need"] == ["draft"]
    finally:
        media.forget_claims()


def test_a_malformed_queue_kept_never_stops_the_start_nor_every_round(caplog):
    """Review #4: a value of the queue kept that is not an entry: dropped at the start with one warning (nothing of
    it), never a crash of the service's start nor a round that fails for ever."""
    class MetaStore:
        def __init__(self, value):
            self.value = value

        def meta_value(self, key):
            return self.value

        def set_meta_value(self, key, value):
            self.value = value
    good = {"kind": "message", "chat": CREATOR, "id": "m-1", "at": 1.0, "until": 2e12, "msg": {
        "message_id": "m-1", "chat_id": CREATOR, "msg_type": 3, "media_names": [name_of("m-1")]}}
    kept = {"entries": {"m c x": {"kind": "message", "busy": 1}, f"m {CREATOR} m-1": good,
                        "m c y": {"kind": "message", "chat": "c", "id": "y", "at": 1, "until": "soon"},
                        "r c z": {"kind": "record", "chat": "c", "id": "z", "at": 1, "until": 2, "places": [3]}}}
    cfg = SimpleNamespace(prm_picture_fetch="on", prm_copilot="on")
    caplog.set_level(logging.WARNING, logger="src.prm.picture_fetch")
    f = pf.PictureFetch(SimpleNamespace(store=MetaStore(json.dumps(kept))), cfg)
    assert list(f._entries) == [f"m {CREATOR} m-1"]
    [said] = [r.getMessage() for r in caplog.records]
    assert "3 kept value(s)" in said and "soon" not in said and "c x" not in said
    for broken in ("not json", json.dumps({"entries": [1, 2]}), json.dumps(["x"])):
        assert pf.PictureFetch(SimpleNamespace(store=MetaStore(broken)), cfg)._entries == {}


def test_an_entry_whose_handling_raises_is_dropped_not_tried_every_round(clock, tmp_path, made, monkeypatch):
    b, disk, win = bot(clock, tmp_path, made)
    b.prm.picture_fetch.heard(pic(b, "m-1"))
    b.prm.picture_fetch.heard(pic(b, "m-2"))
    real = pf.PictureFetch._message_looked

    def looked(self, entry, step, path):
        if entry["id"] == "m-1":
            raise RuntimeError("boom")
        return real(self, entry, step, path)
    monkeypatch.setattr(pf.PictureFetch, "_message_looked", looked)
    at(b, clock, 1, disk)
    assert entry(b, "m-1") is None and entry(b, "m-2") is not None


def test_while_the_caps_refuse_a_round_ends_and_the_log_says_it_once(clock, tmp_path, made, caplog):
    """Review #3: 15 pictures, the default caps, an hour: a refused click ended nothing and wrote a line for every
    picture due, every round (9,834 lines for 12 clicks)."""
    b, disk, win = bot(clock, tmp_path, made)
    for n in range(15):
        b.prm.picture_fetch.heard(pic(b, f"m-{n}"))
    caplog.set_level(logging.INFO)
    for secs in range(10, 3600, 5):
        at(b, clock, secs, disk)
    infos = [r.getMessage() for r in caplog.records if r.levelno >= logging.INFO and "取图排队" in r.getMessage()]
    clicks = [c for c in win.calls if c[0] == "picture"]
    assert len(clicks) == op.PER_HOUR
    assert not [m for m in infos if "is not opened" in m or "not opened (" in m]
    assert len([m for m in infos if "the window rungs wait: enough openings this hour" in m]) == 1
    assert len(infos) < 15 + 2 * len(win.calls) + 5                       # (queued, opened, the cap once)


def test_a_claim_is_released_whatever_the_backend_answers_and_an_old_one_is_freed(clock, tmp_path, made):
    """Review #7: an answer that is no dict raised between the claim and its release: busy till a restart."""
    b, disk, win = bot(clock, tmp_path, made)
    b.prm.picture_fetch.heard(pic(b, "m-1"))
    win.open_chat_picture = lambda chat, mid, present, wait=None: win.calls.append(("picture", chat, mid)) or True
    at(b, clock, pf.FIRST_WINDOW_SEC, disk)
    e = entry(b, "m-1")
    assert win.calls[-1] == ("picture", CREATOR, "m-1") and not e["busy"] and e["wins"] == 1
    assert b.prm.picture_fetch.claim(("picture", CREATOR, "m-1"), on_demand=True) == op.QUEUED_WHY   # (+2 min)
    clock.now = T0 + 120
    assert b.prm.picture_fetch.claim(("picture", CREATOR, "m-1"), on_demand=False) == ""
    clock.now += pf.BUSY_MAX_SEC + 1                                        # (its release never came)
    assert b.prm.picture_fetch.refusal_of(f"m {CREATOR} m-1", clock.now) in ("", op.QUEUED_WHY)
    e = entry(b, "m-1")
    assert not e["busy"] and e["wins"] == 2


def test_a_click_for_a_picture_no_longer_queued_is_never_made(clock, tmp_path, made):
    """Review #8: the file found by another thread after the loop's check: PictureOpening's own tries never open it."""
    b, disk, win = bot(clock, tmp_path, made)
    assert b.prm.open_pictures.click_rung("picture", CREATOR, "m-9", lambda: False, pl.FETCH_CLICK) == \
        (False, False, "gone")
    assert win.calls == []


def test_an_ack_or_a_line_for_the_admin_waiting_goes_first_too(clock, tmp_path, made):
    """Review #9: what else this thread is about to send (a boss's ack, a line to the admin's chat) goes first."""
    b, disk, win = bot(clock, tmp_path, made)
    b.prm.picture_fetch.heard(pic(b, "m-1"))
    b.prm._acks_owed["4400000001@chatroom"] = {"job": 1, "at": T0, "party": 1, "since": T0}
    at(b, clock, pf.FIRST_WINDOW_SEC, disk)
    assert win.calls == []
    b.prm._acks_owed.clear()
    b.prm.boss_groups.owe("test:1", "测试的一行", "测试")
    assert b.prm._reply_waiting() is True
    at(b, clock, pf.FIRST_WINDOW_SEC + 5, disk)
    assert win.calls == []
    b.prm.boss_groups._auto_state()["owed"].clear()
    at(b, clock, pf.FIRST_WINDOW_SEC + 10, disk)
    assert win.calls == [("chat", CREATOR), ("picture", CREATOR, "m-1")]


def test_a_chat_a_person_has_gets_window_rungs_only_for_a_picture_a_task_waits_for(clock, tmp_path, made):
    """Review #10: under 人工接管 or 暂停 an operator may be typing on this PC: its looks by name go on, the window only
    for a picture a waiting 「做事」 task needs."""
    from src.prm.store import HUMAN
    b, disk, win = bot(clock, tmp_path, made)
    b.prm.picture_fetch.heard(pic(b, "m-1"))
    deal = b.prm.store.deal_of(b.prm.store.party_by_wxid(CREATOR)["id"], clock.now)
    b.prm.store.update_deal(deal["id"], clock.now, mode=HUMAN, mode_until=clock.now + 3600)
    assert b.prm._person_has(CREATOR) is True
    at(b, clock, pf.FIRST_WINDOW_SEC, disk)
    assert win.calls == [] and disk.looks                                   # (its looks by name: as ever)
    b.prm.tasks.wanted_pictures = lambda: {(CREATOR, "m-1")}
    b.prm.picture_fetch._wanted_at = None
    at(b, clock, pf.FIRST_WINDOW_SEC + 5, disk)
    assert win.calls == [("chat", CREATOR), ("picture", CREATOR, "m-1")]


def test_the_bounds_of_the_queue(clock, tmp_path, made, monkeypatch, caplog):
    """Review #11: a full queue lets the least needed go (the ledger says so, one log line); a record keeps 20 pictures
    at most; a record its backend no longer reads ends; rung b's wait; one walk of a chat's folder a round."""
    monkeypatch.setattr(pf, "QUEUE_MAX", 3)
    b, disk, win = bot(clock, tmp_path, made)
    b.prm.picture_fetch.missing(CREATOR, "need-1", "", pic(b, "need-1", at=T0 - 50), pl.DRAFT, T0 - 50)
    for n in range(2):
        b.prm.picture_fetch.heard(pic(b, f"bg-{n}", at=T0 - 40 + n))
    at(b, clock, 1, disk)                                                   # (their rows: looked at once)
    assert disk.walks == 1 and len(disk.looks) == 3                         # (one walk of the chat for three)
    caplog.set_level(logging.INFO, logger="src.prm.picture_fetch")
    b.prm.picture_fetch.heard(pic(b, "bg-new", at=T0))
    assert {e["id"] for e in b.prm.picture_fetch._entries.values()} == {"need-1", "bg-1", "bg-new"}
    assert steps(rows(b, "bg-0")[0])[-1] == ("fetch_name", "missing", "full")
    assert len([r for r in caplog.records if "the queue is full" in r.getMessage()]) == 1
    monkeypatch.setattr(pf, "QUEUE_MAX", 300)
    b.prm.picture_fetch.missing(CREATOR, "rec-big", "1", None, pl.BOSS_DM, T0)
    for place in range(2, 30):
        b.prm.picture_fetch.missing(CREATOR, "rec-big", str(place), None, pl.BOSS_DM, T0)
    assert len(entry(b, "rec-big", "r")["places"]) == pf.RECORD_PLACES_MAX
    b.prm.picture_fetch.missing(CREATOR, "rec-gone", "9", None, "", T0)    # (out of the rows the backend reads)
    for secs in range(2, 900, 5):
        at(b, clock, secs, disk)
    assert entry(b, "rec-gone", "r") is None and entry(b, "rec-big", "r") is not None
    assert pf.CHAT_WAIT_SEC in win.waits                                     # (rung b waits CHAT_WAIT_SEC for them)


def test_a_record_of_the_boss_ends_48_h_after_his_message_not_after_now(clock, tmp_path, made):
    """Review #11: the record he forwarded privately is queued with its own time (``written`` handed on)."""
    from test_prm_boss_dm_link import opened_record
    from test_prm_boss_dm import setup
    from test_prm_boss_groups import BOSS_ID
    b = setup(clock, tmp_path, prm_boss_premise="on", prm_tasks="on", prm_draft_context="on", prm_picture_fetch="on")
    made(b)
    rec, party, task = opened_record(b, tmp_path)
    e = entry(b, rec["id"], "r", chat=BOSS_ID)
    assert e is not None and set(e["places"]) >= {"5", "6"}
    assert e["until"] == pytest.approx(rec["at"] + pf.END_SEC, abs=1)


def boss_record_task(clock, tmp_path, made, **prm):
    """A boss's record forwarded privately for her group, its pictures 5 and 6 not on this PC, his ask, her task opened
    (tests/test_prm_boss_dm_link.py's flow); from then on the backend opens a record and brings its pictures
    (``opened``): the queue's first window attempt at it is still to come when the task is to be prepared."""
    from test_prm_boss_dm_link import AGENT, SPOT_ORDER, agent, asks, forwards, job_of_ask
    from test_prm_boss_dm import first_look, setup
    from test_prm_boss_groups import BOSS_ID, ME, boss_makes
    from test_prm_tasks import SPOT
    from test_picture_text import picture as make_picture
    from test_prm_boss_dm import PAGE_SIZE
    b = setup(clock, tmp_path, prm_boss_premise="on", prm_tasks="on", prm_draft_context="on", prm_picture_fetch="on",
              **prm)
    made(b)
    first_look(b)
    rec = forwards(b, tmp_path)
    boss_makes(b, members=(ME, BOSS_ID, AGENT))
    agent(b)
    b.clock.now += 60
    asks(b)
    job_of_ask(b)
    b.prm.open_pictures._sleep = lambda s: None
    b.prm.open_pictures._monotonic = lambda: clock.now
    tick(b)
    spot = take(b, ts.SPOT_OP)
    b.finish(spot["id"], text=json.dumps({**SPOT, "tasks": SPOT_ORDER}, ensure_ascii=False))
    [task] = b.prm.store.tasks()
    opened = []

    def open_record(chat, mid, present, wait=None):
        opened.append((chat, mid))
        for place in ("5", "6"):
            b.backend.absent.discard((chat, mid, place))
            b.backend.files[(chat, mid, place)] = make_picture(tmp_path / "rec", f"late-{place}.png", PAGE_SIZE,
                                                               (int(place) * 30, 1, 1))
        return {"ok": bool(present()), "reason": "opened"}
    b.backend.open_record_pictures = open_record
    return b, rec, task, opened


def test_a_preparation_waits_for_the_queues_first_opening_of_a_record_it_needs(clock, tmp_path, made):
    """Change A (the coordinator, fix round 2026-12-08): the admin is not told 「没到这台电脑上」 before the queue had
    its first window attempt at a picture the task needs; with it the pictures came and the preparation has them."""
    b, rec, task, opened = boss_record_task(clock, tmp_path, made, prm_open_pictures="on")
    preps = []
    for _ in range(4):
        tick(b)
        preps.append(b.prm.tasks._load()["prep"] is not None)
        if preps[-1]:
            break
    assert preps[0] is False                                                # (held: the record not opened yet)
    assert opened and opened[0][1] == rec["id"]                            # (the queue's first opening came first)
    prep = take(b, ts.PREPARE_OP)
    assert prep["meta"]["lost"] == 0                                        # (its pictures came with it)


def test_a_preparation_does_not_wait_when_the_window_cannot_be_used(clock, tmp_path, made, monkeypatch):
    """Change A: PRM_OPEN_PICTURES off: no wait at all; the hour's cap: OPEN_HOLD_SEC at most, then as today."""
    b, rec, task, opened = boss_record_task(clock, tmp_path, made)
    tick(b)
    assert b.prm.tasks._load()["prep"] is not None and opened == []
    monkeypatch.setattr(op, "PER_HOUR", 0)
    b2, rec2, task2, opened2 = boss_record_task(Clock(clock.now + 86400), tmp_path / "two", made,
                                                prm_open_pictures="on")
    held_at = b2.clock.now
    tick(b2)
    assert b2.prm.tasks._load()["prep"] is None                             # (held: its first opening may come)
    while b2.prm.tasks._load()["prep"] is None and b2.clock.now - held_at < ts.OPEN_HOLD_SEC + 30:
        tick(b2, ts.ROUND_SEC + 5)
    assert b2.prm.tasks._load()["prep"] is not None and opened2 == []
    assert b2.clock.now - held_at <= ts.OPEN_HOLD_SEC + 30
