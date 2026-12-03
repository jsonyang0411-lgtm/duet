"""窗口里点开没下载的图 (PRM_OPEN_PICTURES, 2026-12-03; src/prm/open_pictures.py ``PictureOpening``, PrmService ``_held_of`` /
``_may_open`` / ``_record_find``, src/relay/attachments.py ``resolve``).

The shop owner, 2026-12-03: 「有时候我发现它能读取到图片，有时候又读取不到，必须要我点开」.  With the switch on, a picture the bot
needs that is not on this PC is opened in the WeChat window by the backend (``open_chat_picture`` /
``open_record_pictures``: tests/test_chat_chores.py has the window) and looked for again: only for the chats the bot
drafts for, TRIES a picture, one opening every GAP_SEC, PER_HOUR an hour; off, nothing of it (the backend never asked,
the job as before).  The backend is a fake answering as the WCDB one does; the relay and PRM are real (test_prm's Bot).
Every name, id and word is made up."""

import time
from types import SimpleNamespace
from unittest.mock import patch

import pytest

from test_picture_text import Ocr, Pictures, SHE_FORWARDS, TITLE, as_message, bot_with, lines_of, picture, record_xml
from test_prm import CREATOR, Clock

from src.prm import open_pictures as op
from src.prm.open_pictures import PictureOpening
from src.relay.attachments import Held, resolve


class Mono:
    def __init__(self, now=1000.0):
        self.now = now

    def __call__(self):
        return self.now


class Window:
    """The backend's window chores as PictureOpening calls them: each call written down, ``brings`` what the opening
    does (the file comes: ``present`` says True afterwards)."""

    def __init__(self, brings=True):
        self.brings = brings
        self.calls: list = []
        self.came = False

    def own_wxid(self):
        return "wxid_me01"

    def open_chat_picture(self, chat, message_id, present):
        self.calls.append(("picture", chat, message_id))
        self.came = self.brings
        return {"ok": bool(present()), "reason": "opened"}

    def open_record_pictures(self, chat, message_id, present):
        self.calls.append(("record", chat, message_id))
        self.came = self.brings
        return {"ok": bool(present()), "reason": "opened"}


def opening(on=True, may=True, backend=None, edge=False):
    cfg = SimpleNamespace(prm_open_pictures="on" if on else "off", wechat_backend="edge" if edge else "wcdb")
    window = backend if backend is not None else Window()
    mono = Mono()
    o = PictureOpening(cfg, lambda: window, lambda chat: may, monotonic=mono, sleep=lambda s: None)
    return o, window, mono


# ── PictureOpening ───────────────────────────────────────────────────────────────────────────────────────────────

def test_off_or_on_the_macs_edge_side_nothing_is_ever_opened():
    for o, window, _ in (opening(on=False), opening(edge=True)):
        assert o.on is False
        look = lambda chat, mid, place: (None, {"found": []})       # noqa: E731
        assert o.wrap_record(look) is look                          # (the very same look: every byte as before)
        assert o.picture("wxid_her01", "m1", lambda: False) is False
        assert o.record("wxid_her01", "m1", lambda: False) is False
        assert window.calls == []


def test_a_chat_the_bot_does_not_draft_for_is_never_opened():
    o, window, _ = opening(may=False)
    assert o.picture("wxid_stranger01", "m1", lambda: False) is False
    assert o.record("x@chatroom", "m1", lambda: False) is False
    assert window.calls == []


def test_the_usual_wait_comes_first_and_a_picture_that_came_meanwhile_is_not_opened():
    o, window, _ = opening()
    asked = []
    assert o.picture("wxid_her01", "m1", lambda: asked.append(1) or len(asked) >= 3) is True
    assert window.calls == []
    o2, window2, _ = opening()
    waits = []
    o2._sleep = waits.append
    assert o2.picture("wxid_her01", "m1", lambda: window2.came) is True
    assert window2.calls == [("picture", "wxid_her01", "m1")]
    assert sum(waits) == pytest.approx(op.FIRST_WAIT_SEC)


def test_a_picture_is_opened_at_most_twice_one_opening_every_20_s_and_12_an_hour():
    o, window, mono = opening(backend=Window(brings=False))
    assert o.picture("wxid_her01", "m1", lambda: False) is False
    assert o.picture("wxid_her01", "m1", lambda: False) is False         # (20 s not over: not opened)
    assert len(window.calls) == 1
    mono.now += op.GAP_SEC
    o.picture("wxid_her01", "m1", lambda: False)
    mono.now += op.GAP_SEC
    o.picture("wxid_her01", "m1", lambda: False)                          # (tried twice: never again)
    assert window.calls == [("picture", "wxid_her01", "m1")] * 2
    for n in range(2, 20):
        mono.now += op.GAP_SEC
        o.picture("wxid_her01", f"m{n}", lambda: False)
    assert len(window.calls) == op.PER_HOUR                               # (12 an hour)
    mono.now += 3600
    o.picture("wxid_her01", "m99", lambda: False)
    assert len(window.calls) == op.PER_HOUR + 1


def test_a_record_is_opened_once_for_all_its_pictures_only_when_one_is_absent():
    o, window, mono = opening()
    files = {}

    def look(chat, mid, place):
        if place in files:
            return files[place], None
        if place == "9":
            return None, None                                             # (no such picture: nothing to open)
        if place == "7":
            return None, {"unproven": True, "found": []}                  # (files that may be it: opening changes nothing)
        if window.came:
            files[place] = f"/tmp/{place}.jpg"
            return files[place], None
        return None, {"found": []}

    wrapped = o.wrap_record(look)
    assert wrapped("wxid_her01", "r1", "9") == (None, None)
    assert wrapped("wxid_her01", "r1", "7")[0] is None
    assert window.calls == []
    assert wrapped("wxid_her01", "r1", "2") == ("/tmp/2.jpg", None)
    assert wrapped("wxid_her01", "r1", "4") == ("/tmp/4.jpg", None)      # (came with the same opening)
    assert window.calls == [("record", "wxid_her01", "r1")]


def test_a_backend_that_cannot_open_or_fails_is_quiet():
    o, _, _ = opening(backend=SimpleNamespace())
    assert o.picture("wxid_her01", "m1", lambda: False) is False
    broken = Window()
    broken.open_chat_picture = lambda *a: (_ for _ in ()).throw(RuntimeError("boom"))
    o2, _, _ = opening(backend=broken)
    assert o2.picture("wxid_her01", "m1", lambda: False) is False


# ── the relay's resolve ──────────────────────────────────────────────────────────────────────────────────────────

def test_resolve_opens_a_picture_it_does_not_find_and_looks_again(tmp_path):
    found = tmp_path / "full.jpg"
    found.write_bytes(b"x" * 200)
    state = {"opened": False}

    def finder(lookup, records):
        return str(found) if state["opened"] else ""

    def opener(present):
        state["opened"] = True
        return present()

    cfg = SimpleNamespace(wechat_data_dir="", image_vision_lookback_sec=900)
    msg = {"msg_type": 3, "chat_id": "wxid_her01", "message_id": "m1", "_open_picture": opener}
    with patch("src.wechat.media.find_recent_image_path", side_effect=finder):
        assert resolve(cfg, Held("image", msg, 0), 1) == (str(found), "图片-1.jpg", "")
        state["opened"] = False
        plain = {k: v for k, v in msg.items() if k != "_open_picture"}
        assert resolve(cfg, Held("image", plain, 0), 1)[0] == ""          # (off: as before, never opened)
        assert state["opened"] is False
        msg["_open_picture"] = lambda present: False                       # (opened, nothing came: as before)
        assert resolve(cfg, Held("image", msg, 0), 1)[2].startswith("一张图片在电脑上没找到")


# ── PrmService ───────────────────────────────────────────────────────────────────────────────────────────────────

@pytest.fixture
def clock():
    return Clock(time.mktime((2026, 12, 3, 10, 0, 0, 0, 0, -1)))


@pytest.fixture
def stop():
    made = []
    yield made.append
    for b in made:
        b.prm.stop()
        b.relay.stop()


def her_picture_needs_opening(b, tmp_path, window):
    """She sends a picture whose file is not on this PC until the window opened it."""
    path = picture(tmp_path, "full.png")
    finder = lambda lookup, records: str(path) if window.came else ""        # noqa: E731
    with patch("src.wechat.media.find_recent_image_path", side_effect=finder):
        b.prm.handle(b.msg("[图片]", msg_type=3, message_id="pic1"))
    return b.relay.store.latest_open(CREATOR, drafts_only=True, system=False)


def test_on_her_picture_not_on_this_pc_is_opened_and_goes_with_her_draft_job(clock, tmp_path, stop):
    window = Window()
    b = bot_with(clock, tmp_path, backend=window, prm_open_pictures="on")
    stop(b)
    b.prm.open_pictures._sleep = lambda s: None
    job = her_picture_needs_opening(b, tmp_path, window)
    assert window.calls == [("picture", CREATOR, "pic1")]
    assert [f["name"] for f in b.relay.store.files(job["id"])] == ["图片-1.png"]
    assert "没取到" not in job["text"] and "没找到" not in job["text"]


def test_off_her_picture_is_never_opened_and_the_job_says_it_was_not_found(clock, tmp_path, stop):
    window = Window()
    b = bot_with(clock, tmp_path, backend=window)
    stop(b)
    job = her_picture_needs_opening(b, tmp_path, window)
    assert window.calls == []
    assert b.relay.store.files(job["id"]) == [] and "一张图片在电脑上没找到" in job["text"]
    assert b.prm.open_pictures.on is False


def test_who_the_window_may_be_opened_for(clock, tmp_path, stop):
    b = bot_with(clock, tmp_path, prm_open_pictures="on")
    stop(b)
    assert b.prm._may_open(CREATOR) is True                                 # a registered creator
    assert b.prm._may_open("wxid_stranger01") is False
    assert b.prm._may_open("x@chatroom") is False                            # a group it does not draft in
    b.prm.boss_groups._linked["y@chatroom"] = 1
    assert b.prm._may_open("y@chatroom") is True
    b.prm.boss_groups._bosses = {"wxid_boss01": "老板测试"}
    assert b.prm._may_open("wxid_boss01") is False                          # (PRM_BOSS_PREMISE off)
    b.prm._premise_on = True
    assert b.prm._may_open("wxid_boss01") is True
    msg = b.msg("[图片]", msg_type=3)
    held = b.prm._held_of("image", msg, clock.now)
    assert callable(held.msg["_open_picture"]) and "_open_picture" not in msg   # (a copy carries it)
    assert b.prm._held_of("file", msg, clock.now).msg is msg


def test_off_held_pictures_are_the_message_itself(clock, tmp_path, stop):
    b = bot_with(clock, tmp_path)
    stop(b)
    msg = b.msg("[图片]", msg_type=3)
    assert b.prm._held_of("image", msg, clock.now).msg is msg


class OpenablePictures(Pictures):
    """test_picture_text's backend of a record's pictures: ``absent`` ones come once the record was opened."""

    def __init__(self, files, absent, later):
        super().__init__(files, absent)
        self.later, self.opened = dict(later), []

    def record_picture(self, chat, message_id, item):
        if self.opened and item in self.later:
            self.asked.append((chat, message_id, item))
            return str(self.later[item]), None
        return super().record_picture(chat, message_id, item)

    def open_record_pictures(self, chat, message_id, present):
        self.opened.append((chat, message_id))
        return {"ok": bool(present()), "reason": "opened"}


def test_a_records_picture_not_downloaded_is_opened_and_its_words_read(clock, tmp_path, stop):
    backend = OpenablePictures({"2": picture(tmp_path, "r2.png")}, absent={"4"},
                               later={"4": picture(tmp_path, "r4.png", colour=(9, 9, 9))})
    b = bot_with(clock, tmp_path, Ocr(["订单 已签收"]), backend=backend, prm_open_pictures="on")
    stop(b)
    record = as_message(record_xml(SHE_FORWARDS))
    b.prm.handle(b.msg("[文件]", msg_type=49, special=record["special"], message_id="rec1"))
    job = b.relay.store.latest_open(CREATOR, drafts_only=True, system=False)
    assert backend.opened == [(CREATOR, "rec1")]
    assert lines_of(job)[1:] == ["（聊天记录里第 2 条的图，图里的字：订单 已签收）", "（聊天记录里第 4 条的图，图里的字：订单 已签收）"]


def test_off_a_records_picture_not_downloaded_stays_so(clock, tmp_path, stop):
    backend = OpenablePictures({"2": picture(tmp_path, "r2.png")}, absent={"4"},
                               later={"4": picture(tmp_path, "r4.png", colour=(9, 9, 9))})
    b = bot_with(clock, tmp_path, Ocr(["订单 已签收"]), backend=backend)
    stop(b)
    record = as_message(record_xml(SHE_FORWARDS))
    b.prm.handle(b.msg("[文件]", msg_type=49, special=record["special"], message_id="rec1"))
    job = b.relay.store.latest_open(CREATOR, drafts_only=True, system=False)
    assert backend.opened == []
    assert lines_of(job)[-1] == "（聊天记录里第 4 条的图这台电脑上还没有，读不了）"
    assert TITLE in job["text"]


# ── never under BossGroups' lock (review 2026-12-03) ─────────────────────────────────────────────────────────────

class LockWatch(OpenablePictures):
    """A backend whose window chore says whether BossGroups' lock was held while it ran: by this thread
    (``lock_held``), or by anyone (another thread cannot take it)."""

    def __init__(self, groups, *a, **kw):
        super().__init__(*a, **kw)
        self.groups, self.held = groups, []

    def open_record_pictures(self, chat, message_id, present):
        import threading
        free = []
        t = threading.Thread(target=lambda: free.append(self.groups._lock.acquire(timeout=0)
                                                         and (self.groups._lock.release() or True)))
        t.start()
        t.join()
        self.held.append((self.groups.lock_held(), not free[0]))
        return super().open_record_pictures(chat, message_id, present)


def test_the_premise_paths_opening_waits_until_bossgroups_lock_is_let_go(clock, tmp_path, stop):
    """PRM_BOSS_PREMISE reads a boss's private chat under BossGroups' lock (``_premise_at_link``): an absent picture of a
    record he forwarded is not opened there (a send holding the window lock must never wait on that lock); the opening is
    put off, PRM's sender thread makes it outside every lock (``tick``), and the next look finds the picture."""
    b = bot_with(clock, tmp_path, Ocr(["订单 已签收"]), prm_open_pictures="on")
    stop(b)
    backend = LockWatch(b.prm.boss_groups, {}, absent={"2"}, later={"2": picture(tmp_path, "r2.png")})
    b.prm.boss_groups.attach(backend)
    b.prm.boss_groups._bosses = {"wxid_boss01": "老板测试"}
    b.prm._premise_on = True
    record = as_message(record_xml(SHE_FORWARDS))["special"]["record"]
    party = b.prm.store.party_by_wxid(CREATOR)
    with b.prm.boss_groups._lock:                                   # (as the premise hook runs)
        notes, words, whole = b.prm._premise_pictures("wxid_boss01", {"id": "rec9"}, record, party, clock.now, None)
    assert backend.opened == [] and whole is False and any("还没有" in n for n in notes)
    assert b.prm.open_pictures._deferred                            # (put off, not lost)
    b.prm.tick()                                                    # (PRM's sender thread: outside every lock)
    assert backend.opened == [("wxid_boss01", "rec9")]
    assert backend.held == [(False, False)]                         # (nobody held the lock while the window ran)
    notes, words, whole = b.prm._premise_pictures("wxid_boss01", {"id": "rec9"}, record, party, clock.now, None)
    assert whole is True and words == ["订单 已签收"]


def test_a_record_asked_under_a_lock_is_opened_later_and_a_picture_is_dropped():
    """Review 2026-12-03 #6-#8: blocked (a lock held, the poll thread), a record's opening is kept for the sender
    thread's round, a picture's dropped (nobody would collect it); limits not allowing it now keep it for later."""
    groups_lock = __import__("threading").RLock()
    window = Window(brings=False)
    mono = Mono()
    o = PictureOpening(SimpleNamespace(prm_open_pictures="on"), lambda: window, lambda chat: True,
                       monotonic=mono, sleep=lambda s: None, blocked=lambda: groups_lock._is_owned())
    with groups_lock:
        assert o.picture("wxid_her01", "m1", lambda: False) is False
        assert o.record("wxid_her01", "r1", lambda: False) is False
        assert o.record("wxid_her01", "r1", lambda: False) is False
        assert o.record("wxid_her01", "r2", lambda: False) is False
    assert window.calls == [] and sorted(k[2] for k in o._deferred) == ["r1", "r2"]
    assert o.run_deferred() == 0
    assert window.calls == [("record", "wxid_her01", "r1")]        # (r2: 20 s not over: kept for a later round)
    assert [k[2] for k in o._deferred] == ["r2"]
    mono.now += op.GAP_SEC
    o.run_deferred()
    assert window.calls[-1] == ("record", "wxid_her01", "r2") and o._deferred == {}


def test_the_limits_are_asked_before_the_usual_wait():
    """Review 2026-12-03 #8: a picture that may not be opened now does not cost the 3 s wait."""
    o, window, mono = opening(backend=Window(brings=False))
    o.picture("wxid_her01", "m1", lambda: False)
    waits = []
    o._sleep = waits.append
    assert o.picture("wxid_her01", "m2", lambda: False) is False          # (20 s not over)
    assert waits == [] and len(window.calls) == 1


def test_an_answer_before_the_window_was_touched_counts_no_try():
    """Review 2026-12-03 #8: no chores, no name, not found: no try, no opening counted."""
    class Refusing(Window):
        def open_chat_picture(self, chat, message_id, present):
            self.calls.append(("picture", chat, message_id))
            return {"ok": False, "reason": "no_name"}
    o, window, mono = opening(backend=Refusing())
    for _ in range(4):
        assert o.picture("wxid_her01", "m1", lambda: False) is False
    assert len(window.calls) == 4 and o._tries == {} and len(o._opened) == 0


def test_the_tries_are_kept_across_a_restart(tmp_path):
    from src.prm.store import PrmStore
    store = PrmStore(str(tmp_path / "prm.db"))
    cfg = SimpleNamespace(prm_open_pictures="on")
    window = Window(brings=False)
    first = PictureOpening(cfg, lambda: window, lambda chat: True, monotonic=Mono(), sleep=lambda s: None, store=store,
                           clock=lambda: 1_764_720_000.0)
    first.picture("wxid_her01", "m1", lambda: False)
    first._opened.clear()
    first.picture("wxid_her01", "m1", lambda: False)
    again = PictureOpening(cfg, lambda: window, lambda chat: True, monotonic=Mono(), sleep=lambda s: None, store=store,
                           clock=lambda: 1_764_720_000.0 + 3600)
    assert again.picture("wxid_her01", "m1", lambda: False) is False      # (tried twice before the restart)
    assert len(window.calls) == 2
    later = PictureOpening(cfg, lambda: window, lambda chat: True, monotonic=Mono(), sleep=lambda s: None, store=store,
                           clock=lambda: 1_764_720_000.0 + op.TRIES_KEPT_SEC + 1)
    later.picture("wxid_her01", "m1", lambda: False)                      # (forgotten after a week)
    assert len(window.calls) == 3


def test_never_on_the_poll_thread_nor_under_the_premise_lock(clock, tmp_path, stop):
    b = bot_with(clock, tmp_path, prm_open_pictures="on")
    stop(b)
    assert b.prm._window_blocked() is False
    with b.prm._premise_lock:
        assert b.prm._window_blocked() is True
    with b.prm.boss_groups._lock:
        assert b.prm._window_blocked() is True
    b.prm.boss_groups.attach(SimpleNamespace(on_poll_thread=lambda: True))
    assert b.prm._window_blocked() is True
    b.prm.boss_groups.attach(SimpleNamespace(on_poll_thread=lambda: False))
    assert b.prm._window_blocked() is False


def test_a_stopped_creators_chat_is_never_opened(clock, tmp_path, stop):
    b = bot_with(clock, tmp_path, prm_open_pictures="on")
    stop(b)
    party = b.prm.store.party_by_wxid(CREATOR)
    b.prm.store.update_party(party["id"], active=False)
    assert b.prm._may_open(CREATOR) is False


# ── the polls are quiet (review 2026-12-03) ──────────────────────────────────────────────────────────────────────

def test_waiting_for_a_pictures_file_logs_no_line_a_poll(tmp_path, caplog):
    import logging
    from src.wechat import media

    caplog.set_level(logging.DEBUG, logger="src.wechat.media")
    asked = []

    def opener(present):
        for _ in range(6):
            asked.append(present())
        return False

    cfg = SimpleNamespace(wechat_data_dir=str(tmp_path), image_vision_lookback_sec=900)
    msg = {"msg_type": 3, "chat_id": "wxid_her01", "message_id": "m1", "timestamp": 1_764_720_000,
           "_open_picture": opener}
    resolve(cfg, Held("image", msg, 0), 1)
    assert asked == [False] * 6
    info = [r for r in caplog.records if r.getMessage().startswith("No picture found") and r.levelno == logging.INFO]
    debug = [r for r in caplog.records if r.getMessage().startswith("No picture found") and r.levelno == logging.DEBUG]
    assert len(info) == 1 and len(debug) == 6                       # (the lookup before; the polls at DEBUG)
    caplog.clear()
    with media.quietly():
        media.locate_recent_image_file(wechat_data_dir=str(tmp_path), timestamp=1_764_720_000)
    media.locate_recent_image_file(wechat_data_dir=str(tmp_path), timestamp=1_764_720_000)
    assert [r.levelno for r in caplog.records if r.getMessage().startswith("No picture found")] == \
        [logging.DEBUG, logging.INFO]
