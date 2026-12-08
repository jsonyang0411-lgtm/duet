"""图片台账 (2026-12-08; src/prm/picture_ledger.py, the store's ``picture_ledger`` table, and the one recording call in each
path that looks for a picture: src/relay/attachments.py ``resolve``, src/prm/open_pictures.py ``PictureOpening``,
src/prm/tasks.py ``_look_again`` / ``_look_kept`` / 「任务 T 好了」, src/prm/boss_dm.py ``pictures_again``, PrmService's
``_held_of`` / ``_record_find`` / ``_premise_pictures`` / ``_boss_dm_job`` and its hourly purge).

The shop owner, 2026-12-08: 「图片这个问题还是挺要命的，因为图片取不到，后面的工作都没法展开」.  12 of 27 pictures of 16 real
sample tasks never reached the PC, and nobody could tell from the Mac which step failed how often.  Now every picture the
bot looks for is one row of prm.db (the daily backup carries it to the Mac: tests/test_picture_review.py reads it) with
every look and window step and when its file came.  The ledger changes nothing the bot does: what each path returns is
as before.  The fakes are the existing tests' (test_prm_second_look's WeChat folder and screenshots, test_prm_open_pictures'
window, test_picture_text's backend of a record's pictures, test_prm_boss_dm_link's boss and his record); the relay and
the PRM service are real (test_prm's Bot).  Every name, id and word is made up.

What these cannot prove: when WeChat on the PC writes a file (the measurements the ledger is for)."""

import json
import os
import sqlite3
import time
from types import SimpleNamespace
from unittest.mock import patch

import pytest

from test_picture_text import Ocr, SHE_FORWARDS, as_message, bot_with, picture, record_xml
from test_prm import CREATOR, Bot, Clock
from test_prm_open_pictures import Mono, OpenablePictures, Window
from test_prm_second_look import (NAME_1, Cache, Clockwork, burst, img_folder, named_msg, shooter,  # noqa: F401
                                  write_picture)
from test_prm_tasks import make, opened, prepared, take, tick

from src.prm import open_pictures as op
from src.prm import picture_ledger as pl
from src.prm import tasks as ts
from src.prm.open_pictures import PictureOpening
from src.prm.picture_ledger import PictureLedger
from src.prm.store import PrmStore
from src.relay import attachments as at
from src.relay.attachments import Held, resolve
from src.wechat import media

T0 = 1_796_000_000.0
CHAT = "wxid_her01"
ON = SimpleNamespace(prm_copilot="on")


@pytest.fixture(autouse=True)
def clean():
    media.forget_claims()
    at._SHOWN_MISSED.clear()
    yield
    media.forget_claims()
    at._SHOWN_MISSED.clear()


@pytest.fixture
def works(monkeypatch):
    w = Clockwork()
    monkeypatch.setattr(at, "_sleep", w.sleep)
    monkeypatch.setattr(at, "_monotonic", w.monotonic)
    return w


class Tick:
    def __init__(self, now=T0):
        self.now = now

    def __call__(self):
        return self.now


def ledger(store=None, clock=None, config=ON):
    return PictureLedger(store if store is not None else PrmStore(":memory:"), config, clock=clock or Tick())


def steps(row):
    return [(a["step"], a["out"], a.get("why", "")) for a in row["attempts"]]


def rows(store):
    return store.picture_ledger()


# ── the store ────────────────────────────────────────────────────────────────────────────────────────────────

def test_an_old_database_gets_the_table_on_open(tmp_path):
    path = tmp_path / "prm.db"
    PrmStore(path).close()
    db = sqlite3.connect(str(path))
    db.execute("DROP TABLE picture_ledger")
    db.commit()
    db.close()
    store = PrmStore(path)
    columns = {r[1] for r in sqlite3.connect(str(path)).execute("PRAGMA table_info(picture_ledger)")}
    assert {"chat_id", "message_id", "place", "kind", "stem", "written_at", "first_at", "need", "attempts", "found_at",
            "found_step", "file_mtime", "file_ctime"} <= columns
    assert store.picture_ledger() == []
    store.close()


def test_one_row_a_picture_however_often_it_is_looked_for_its_attempts_appended():
    store = PrmStore(":memory:")
    store.picture_note(CHAT, "m1", step=None, out=pl.MISSING, now=T0, need="draft", written=T0 - 2, stem=NAME_1)
    store.picture_note(CHAT, "m1", step=pl.NAMED_WAIT, out=pl.MISSING, now=T0 + 1)
    store.picture_note(CHAT, "m1", step=pl.NAMED_WAIT, out=pl.MISSING, now=T0 + 2)          # (a run: one entry)
    store.picture_note(CHAT, "m1", step=pl.SHOWN_WAIT, out=pl.FOUND, now=T0 + 3, need="task,draft",
                       file={"mtime": T0 + 2.5, "ctime": T0 + 2.4})
    store.picture_note(CHAT, "m1", step=pl.TASK_LOOK, out=pl.FOUND, now=T0 + 60, file={"mtime": 1.0, "ctime": 1.0})
    store.picture_note(CHAT, "r1", "3", step=None, out=pl.MISSING, why=pl.ABSENT, now=T0 + 4)
    store.picture_note(CHAT, "r1", "3.2", step=None, out=pl.MISSING, why=pl.ABSENT, now=T0 + 4)
    [msg, rec3, rec32] = rows(store)
    assert (msg["kind"], msg["place"], msg["first_at"], msg["written_at"], msg["stem"]) == \
        ("message", "", T0, T0 - 2, NAME_1)
    assert msg["need"] == ["draft", "task"]
    assert msg["attempts"] == [{"at": T0, "step": "first", "out": "missing"},
                               {"at": T0 + 1, "step": "named_wait", "out": "missing", "n": 2, "last": T0 + 2},
                               {"at": T0 + 3, "step": "shown_wait", "out": "found"},
                               {"at": T0 + 60, "step": "task_look", "out": "found"}]
    # (the first arrival is the one kept: when, by which step, the file's own times)
    assert (msg["found_at"], msg["found_step"], msg["file_mtime"], msg["file_ctime"]) == \
        (T0 + 3, "shown_wait", T0 + 2.5, T0 + 2.4)
    assert (rec3["kind"], rec3["place"], rec32["place"]) == ("record", "3", "3.2")
    assert steps(rec3) == [("first", "missing", "absent")]


def test_a_rows_attempts_are_bounded_its_first_kept():
    store = PrmStore(":memory:")
    for n in range(store.PICTURE_ATTEMPTS_KEPT + 20):
        store.picture_note(CHAT, "m1", step=pl.OPEN_PICTURE, out=pl.MISSING, why=f"r{n}", now=T0 + n, merge=False)
    [row] = rows(store)
    assert len(row["attempts"]) == store.PICTURE_ATTEMPTS_KEPT
    assert row["attempts"][0]["why"] == "r0" and row["attempts"][-1]["why"] == f"r{store.PICTURE_ATTEMPTS_KEPT + 19}"


def test_the_hourly_purge_deletes_the_rows_of_30_days_ago(tmp_path):
    clock = Clock(T0)
    b = Bot(clock, tmp_path)
    try:
        store = b.prm.store
        store.picture_note(CHAT, "old", step=None, out=pl.MISSING, now=T0 - pl.KEEP_DAYS * 86400 - 5)
        store.picture_note(CHAT, "new", step=None, out=pl.MISSING, now=T0 - pl.KEEP_DAYS * 86400 + 5)
        b.prm.purge_due()
        assert [r["message_id"] for r in rows(store)] == ["new"]
    finally:
        b.prm.stop()
        b.relay.stop()


# ── src/relay/attachments.py resolve ─────────────────────────────────────────────────────────────────────────

def held(note_of, msg):
    return Held("image", msg, 0, ledger=note_of.noter(msg, pl.DRAFT))


def test_a_picture_there_at_the_first_look(tmp_path):
    base = tmp_path / "wx"
    full = write_picture(img_folder(base) / f"{NAME_1}.jpg")
    os.utime(full, (T0 - 30, T0 - 30))
    led = ledger()
    msg = named_msg(timestamp=int(T0 - 31))
    path, name, _ = resolve(SimpleNamespace(wechat_data_dir=str(base)), held(led, msg), 1)
    assert path == str(full)
    [row] = rows(led._store)
    assert steps(row) == [("first", "found", "")] and row["found_step"] == "first" and row["found_at"] == T0
    assert (row["file_mtime"], row["written_at"], row["stem"], row["need"]) == (T0 - 30, T0 - 31, NAME_1, ["draft"])


def test_case_1_the_file_a_second_late_comes_by_the_wait_by_name(tmp_path, works):
    base = tmp_path / "wx"
    folder = img_folder(base)
    write_picture(folder / f"{NAME_1}_t.jpg")
    works.on_sleep[2] = lambda: write_picture(folder / f"{NAME_1}.jpg")
    led = ledger()
    calls: list = []
    path, _, _ = resolve(SimpleNamespace(wechat_data_dir=str(base)),
                         held(led, named_msg(shot=shooter(tmp_path, calls))), 1)
    assert path == str(folder / f"{NAME_1}.jpg") and calls == []                     # (as before: no screenshot)
    [row] = rows(led._store)
    assert steps(row) == [("first", "missing", ""), ("named_wait", "found", "")] and row["found_step"] == "named_wait"
    assert row["file_mtime"] == pytest.approx(os.stat(folder / f"{NAME_1}.jpg").st_mtime, abs=0.1)


def test_case_2_the_chat_on_screen_brings_it_and_one_that_never_comes(tmp_path, works):
    base = tmp_path / "wx"
    folder = img_folder(base)
    write_picture(folder / f"{NAME_1}_t.jpg")
    landed = lambda: works.on_sleep.__setitem__(len(works.slept) + 1,                       # noqa: E731
                                                lambda: write_picture(folder / f"{NAME_1}.jpg"))
    led = ledger()
    calls: list = []
    cfg = SimpleNamespace(wechat_data_dir=str(base))
    resolve(cfg, held(led, named_msg(shot=shooter(tmp_path, calls, landed))), 1)
    never = named_msg("fedcba9876543210fedcba9876543210", "m-2", shot=shooter(tmp_path, calls))
    _, name, _ = resolve(cfg, held(led, never), 2)
    assert name == "聊天截图-2.jpg"                                                 # (as before)
    first, second = rows(led._store)
    assert steps(first) == [("first", "missing", ""), ("named_wait", "missing", ""), ("shown_wait", "found", "")]
    assert first["found_step"] == "shown_wait"
    assert steps(second) == [("first", "missing", ""), ("named_wait", "missing", ""), ("shown_wait", "missing", "")]
    assert second["found_at"] is None


def test_a_thumbnail_is_never_counted_found(tmp_path):
    led = ledger()
    thumb = write_picture(tmp_path / f"{NAME_1}_t.jpg")
    led.note(CHAT, "m1", path=str(thumb))
    [row] = rows(led._store)
    assert steps(row) == [("first", "thumbnail", "")] and row["found_at"] is None


# ── src/prm/open_pictures.py PictureOpening ──────────────────────────────────────────────────────────────────

def opening(led, window=None, blocked=lambda: False, on=True):
    window = window if window is not None else Window()
    mono = Mono()
    o = PictureOpening(SimpleNamespace(prm_open_pictures="on" if on else "off"), lambda: window, lambda chat: True,
                       monotonic=mono, sleep=lambda s: None, blocked=blocked, ledger=led)
    return o, window, mono


def test_a_pictures_opening_and_the_ones_not_made_are_written_with_their_reasons(tmp_path):
    led = ledger()
    full = write_picture(tmp_path / f"{NAME_1}.jpg")
    o, window, mono = opening(led)
    note = led.noter(named_msg(), pl.TASK)
    note.looked("")
    assert o.picture(CHAT, "m-1", lambda: window.came) is True                      # (opened: its file came)
    note.opened(str(full))                                                         # (resolve's look after it)
    assert o.picture(CHAT, "m-2", lambda: False) is False                           # (20 s not over)
    window.brings = False
    mono.now += op.GAP_SEC
    o.picture(CHAT, "m-2", lambda: False)
    mono.now += op.GAP_SEC
    o.picture(CHAT, "m-2", lambda: False)
    mono.now += op.GAP_SEC
    o.picture(CHAT, "m-2", lambda: False)                                           # (tried twice: never again)
    for n in range(3, 14):
        mono.now += op.GAP_SEC
        o.picture(CHAT, f"m-{n}", lambda: False)
    m1, m2, *_, m13 = rows(led._store)
    assert steps(m1) == [("first", "missing", ""), ("open_picture", "found", "opened")]   # (one entry: its file known)
    assert m1["found_step"] == "open_picture" and m1["need"] == ["task"]
    assert steps(m2) == [("not_opened", "skipped", "gap"), ("open_picture", "missing", "opened"),
                         ("open_picture", "missing", "opened"), ("not_opened", "skipped", "tried_enough")]
    assert steps(m13) == [("not_opened", "skipped", "hour")]                        # (12 an hour)


def test_an_answer_before_the_window_was_touched_the_usual_wait_and_a_blocked_thread():
    class Refusing(Window):
        def open_chat_picture(self, chat, message_id, present):
            return {"ok": False, "reason": "no_name"}
    led = ledger()
    o, _, mono = opening(led, Refusing())
    o.picture(CHAT, "m-1", lambda: False)
    came = []
    o.picture(CHAT, "m-2", lambda: came.append(1) or len(came) >= 2)               # (it came during the usual wait)
    blocked, _, _ = opening(led, blocked=lambda: True)
    blocked.picture(CHAT, "m-3", lambda: False)
    blocked.record(CHAT, "r-1", lambda: False)                                      # (put off: no row of it yet)
    led.note(CHAT, "r-2", "4", why=pl.ABSENT)
    blocked.record(CHAT, "r-2", lambda: False)
    by_id = {(r["message_id"], r["place"]): steps(r) for r in rows(led._store)}
    assert by_id[("m-1", "")] == [("not_opened", "skipped", "no_name")]
    assert by_id[("m-2", "")] == [("wait", "found", "")]                   # (nothing touched: no window's)
    assert by_id[("m-3", "")] == [("not_opened", "skipped", "blocked")]
    assert by_id[("r-2", "4")] == [("first", "missing", "absent"), ("not_opened", "skipped", "deferred")]
    assert ("r-1", "") not in by_id


def test_a_picture_that_came_during_the_wait_is_no_windows(tmp_path):
    """Fix round 2026-12-08 (5): it came during PictureOpening's usual wait, nothing touched: the wait's, never
    「窗口里点开图」's (the report's count of what a window step brought stays honest)."""
    led = ledger()
    full = write_picture(tmp_path / f"{NAME_1}.jpg")
    o, window, _ = opening(led)
    note = led.noter(named_msg(), pl.DRAFT)
    note.looked("")
    assert o.picture(CHAT, "m-1", lambda: True) is True and window.calls == []
    note.opened(str(full))                                                  # (resolve's look after it)
    [row] = rows(led._store)
    assert steps(row) == [("first", "missing", ""), ("wait", "found", "")] and row["found_step"] == "wait"


def test_a_file_taken_by_its_time_is_not_the_messages_own(tmp_path):
    """Fix round 2026-12-08 (2): the message names its file; the look took another's by its time: MISSING by_time."""
    led = ledger()
    other = write_picture(tmp_path / ("f" * 32 + ".jpg"))
    found = []
    led.on_found = lambda *a: found.append(a)
    missed = []
    led.on_missing = lambda *a: missed.append(a[:3])
    led.noter(named_msg(), pl.DRAFT).looked(str(other))
    [row] = rows(led._store)
    assert steps(row) == [("first", "missing", "by_time")] and row["found_at"] is None and found == []
    assert missed == [(CHAT, "m-1", "")]                                    # (queued all the same)
    own = write_picture(tmp_path / f"{NAME_1}.jpg")
    assert led.note(CHAT, "m-1", path=str(own), names=(NAME_1,)) == pl.FOUND and found == [(CHAT, "m-1", "")]


def test_the_messages_time_is_kept_on_this_pcs_clock():
    """Fix round 2026-12-08 (6): WeChat's time made local (PrmService ``_local``: a PC 3 hours fast)."""
    led = PictureLedger(PrmStore(":memory:"), ON, clock=Tick(T0 + 3 * 3600), local=lambda t: t + 3 * 3600)
    led.note(CHAT, "m-1", written=T0 - 2)
    [row] = rows(led._store)
    assert row["written_at"] == T0 - 2 + 3 * 3600 and row["first_at"] == T0 + 3 * 3600


def test_a_records_looks_its_opening_on_each_picture_and_the_run_deferred(tmp_path):
    led = ledger()
    o, window, mono = opening(led)
    files = {}

    def look(chat, mid, place):
        if place in files:
            return files[place], None
        if place == "7":
            return None, {"unproven": True, "found": []}
        if window.came:
            files[place] = str(write_picture(tmp_path / f"r{place}.jpg"))
            return files[place], None
        return None, {"found": []}

    wrapped = o.wrap_record(look, need=pl.DRAFT, written=T0 - 60)
    assert wrapped(CHAT, "r1", "7")[0] is None
    led.note(CHAT, "r1", "6", why=pl.ABSENT)                                         # (looked at before, by another)
    assert wrapped(CHAT, "r1", "2") == (files["2"], None)
    assert wrapped(CHAT, "r1", "4") == (files["4"], None)                            # (came with the same opening)
    by_place = {r["place"]: r for r in rows(led._store)}
    assert steps(by_place["7"]) == [("first", "missing", "unproven"), ("open_record", "opened", "opened")]
    assert steps(by_place["2"]) == [("first", "missing", "absent"), ("open_record", "opened", "opened"),
                                    ("open_record", "found", "")]
    assert by_place["2"]["found_step"] == "open_record" and by_place["2"]["written_at"] == T0 - 60
    assert steps(by_place["4"]) == [("open_record", "found", "")]                   # (its first look: that opening's)
    assert ("open_record", "opened", "opened") in steps(by_place["6"]) and by_place["6"]["found_at"] is None
    assert window.calls == [("record", CHAT, "r1")]
    # put off on a blocked thread, made by the sender thread's round
    blocked_now = [True]
    o2, window2, mono2 = opening(led, blocked=lambda: blocked_now[0])
    led.note(CHAT, "r9", "1", why=pl.ABSENT)
    o2.record(CHAT, "r9", lambda: False)
    blocked_now[0] = False
    o2.run_deferred()
    [r9] = [r for r in rows(led._store) if r["message_id"] == "r9"]
    assert steps(r9) == [("first", "missing", "absent"), ("not_opened", "skipped", "deferred"),
                         ("open_record", "opened", "opened")]


def test_off_the_records_looks_are_written_all_the_same_and_without_a_ledger_its_look_is_the_look():
    led = ledger()
    o, window, _ = opening(led, on=False)
    look = lambda chat, mid, place: (None, {"found": []})                 # noqa: E731
    wrapped = o.wrap_record(look)
    assert wrapped is not look and wrapped(CHAT, "r1", "2") == (None, {"found": []}) and window.calls == []
    assert [steps(r) for r in rows(led._store)] == [[("first", "missing", "absent")]]
    bare, _, _ = opening(None, on=False)
    assert bare.wrap_record(look) is look                                            # (every byte as before)


# ── the PRM service ──────────────────────────────────────────────────────────────────────────────────────────

@pytest.fixture
def clock():
    return Clock(time.mktime((2026, 12, 8, 10, 0, 0, 0, 0, -1)))


def test_her_picture_through_prm_needed_by_her_draft_and_her_task(clock, tmp_path, works):
    b = make(clock, tmp_path)
    cache = Cache(tmp_path)
    a, c = cache.patches()
    try:
        with a, c:
            opened(b)
            works.on_sleep[2] = lambda: cache.arrive("m-1")
            b.prm.handle(b.msg("[图片]", msg_type=3, message_id="m-1", media_names=[NAME_1],
                               _capture_media_screenshot=shooter(tmp_path, [])))
        [row] = [r for r in rows(b.prm.store) if r["message_id"] == "m-1"]
        assert row["chat_id"] == CREATOR and row["need"] == ["draft", "task"]
        assert steps(row) == [("first", "missing", ""), ("named_wait", "found", "")]
        assert "[图片]" not in json.dumps(row, ensure_ascii=False)                    # (no word of hers)
    finally:
        b.prm.stop()
        b.relay.stop()


def test_a_tasks_look_by_name_and_task_t_ok_are_written(clock, tmp_path):
    b = make(clock, tmp_path)
    cache = Cache(tmp_path)
    a, c = cache.patches()
    try:
        with a, c:
            task = opened(b)
            burst(b, tmp_path, lost=("m-1", "m-2"))
            tick(b)
            job = take(b, ts.PREPARE_OP)
            b.finish(job["id"], text=json.dumps(prepared(job, gaps=["picture_lost"], items=[], lost=2),
                                                ensure_ascii=False))
            tick(b, ts.LOOK_EVERY + 1)
            cache.arrive("m-1")
            tick(b, ts.LOOK_EVERY + 1)                                               # (found by itself)
            cache.arrive("m-2")
            b.prm.tasks._looked = b.clock.now                                        # (its minute not over)
            assert b.prm.tasks.admin_command(f"任务 {task['id']} 好了", None)()
        by_id = {r["message_id"]: r for r in rows(b.prm.store)}
        assert by_id["m-1"]["found_step"] == "task_look"
        assert [s for s in steps(by_id["m-1"]) if s[0] == "task_look"][-1] == ("task_look", "found", "")
        assert ("task_look", "missing", "") in steps(by_id["m-2"])
        assert by_id["m-2"]["found_step"] == "admin_done"
    finally:
        b.prm.stop()
        b.relay.stop()


def test_a_records_pictures_in_her_draft_and_the_window_opening(clock, tmp_path):
    backend = OpenablePictures({"2": picture(tmp_path, "r2.png")}, absent={"4"},
                               later={"4": picture(tmp_path, "r4.png", colour=(9, 9, 9))})
    b = bot_with(clock, tmp_path, Ocr(["订单 已签收"]), backend=backend, prm_open_pictures="on")
    try:
        record = as_message(record_xml(SHE_FORWARDS))
        b.prm.handle(b.msg("[文件]", msg_type=49, special=record["special"], message_id="rec1"))
        by_place = {r["place"]: r for r in rows(b.prm.store)}
        assert set(by_place) == {"2", "4"} and {r["kind"] for r in by_place.values()} == {"record"}
        assert steps(by_place["2"]) == [("first", "found", "")] and by_place["2"]["need"] == ["draft"]
        assert by_place["4"]["found_step"] == "open_record"
        assert steps(by_place["4"])[0] == ("first", "missing", "absent")
    finally:
        b.prm.stop()
        b.relay.stop()


def test_the_premise_paths_looks_need_premise(clock, tmp_path):
    from test_prm_open_pictures import LockWatch
    b = bot_with(clock, tmp_path, Ocr(["订单 已签收"]), prm_open_pictures="on")
    try:
        backend = LockWatch(b.prm.boss_groups, {}, absent={"2"}, later={"2": picture(tmp_path, "r2.png")})
        b.prm.boss_groups.attach(backend)
        b.prm.boss_groups._bosses = {"wxid_boss01": "老板测试"}
        b.prm._premise_on = True
        record = as_message(record_xml(SHE_FORWARDS))["special"]["record"]
        party = b.prm.store.party_by_wxid(CREATOR)
        with b.prm.boss_groups._lock:
            b.prm._premise_pictures("wxid_boss01", {"id": "rec9"}, record, party, clock.now, None)
        b.prm.tick()
        b.prm._premise_pictures("wxid_boss01", {"id": "rec9"}, record, party, clock.now, None)
        [row] = rows(b.prm.store)
        assert (row["chat_id"], row["message_id"], row["place"], row["need"]) == ("wxid_boss01", "rec9", "2",
                                                                                   ["premise"])
        # (the look right after the opening that brought it: that opening's)
        assert steps(row) == [("first", "missing", "absent"), ("not_opened", "skipped", "deferred"),
                              ("open_record", "opened", "opened"), ("open_record", "found", "")]
        assert row["found_step"] == "open_record"
    finally:
        b.prm.stop()
        b.relay.stop()


def test_a_records_kept_pictures_looked_for_by_themselves_are_written_as_kept_looks(clock, tmp_path):
    from test_prm_boss_dm_link import opened_record
    from test_prm_boss_dm import setup
    from test_prm_boss_groups import BOSS_ID
    from test_prm_boss_dm import PAGE_SIZE
    b = setup(clock, tmp_path, prm_boss_premise="on", prm_tasks="on", prm_draft_context="on")
    try:
        rec, party, task = opened_record(b, tmp_path)
        before = {r["place"]: r for r in rows(b.prm.store) if r["message_id"] == rec["id"]}
        # (PRM_BOSS_PREMISE read the record first, then the boss's ask: both needed it)
        assert set(before) >= {"5", "6"} and before["5"]["need"] == ["premise", "boss_dm"]
        assert before["5"]["found_at"] is None
        assert before["5"]["chat_id"] == BOSS_ID and before["5"]["kind"] == "record"
        for place in ("5", "6"):
            b.backend.absent.discard((BOSS_ID, rec["id"], place))
            b.backend.files[(BOSS_ID, rec["id"], place)] = picture(tmp_path / "rec", f"late-{place}.png", PAGE_SIZE,
                                                                  (int(place) * 30, 1, 1))
        tick(b, ts.KEPT_EVERY + 1)
        after = {r["place"]: r for r in rows(b.prm.store) if r["message_id"] == rec["id"]}
        assert after["5"]["found_step"] == after["6"]["found_step"] == "kept_look"
    finally:
        b.prm.stop()
        b.relay.stop()


# ── inert: the Mac's edge side, the copilot off; never raising ───────────────────────────────────────────────

def test_the_macs_edge_side_and_the_copilot_off_write_nothing(clock, tmp_path, works):
    for cfg in (SimpleNamespace(prm_copilot="on", wechat_backend="edge"), SimpleNamespace(prm_copilot="off"),
                SimpleNamespace()):
        led = ledger(config=cfg)
        assert led.on is False and led.noter(named_msg()) is None
        led.note(CHAT, "m1")
        led.record_step(CHAT, "r1", step=pl.OPEN_RECORD, out=pl.OPENED)
        assert rows(led._store) == []
    b = make(clock, tmp_path, wechat_backend="edge")
    try:
        assert b.prm.picture_ledger.on is False
        b.prm.handle(b.msg("[图片]", msg_type=3, message_id="m-1", media_names=[NAME_1]))
        assert rows(b.prm.store) == []
    finally:
        b.prm.stop()
        b.relay.stop()


def test_recording_errors_are_swallowed_and_change_nothing(tmp_path, works, caplog):
    base = tmp_path / "wx"
    folder = img_folder(base)
    write_picture(folder / f"{NAME_1}_t.jpg")
    works.on_sleep[2] = lambda: write_picture(folder / f"{NAME_1}.jpg")
    store = PrmStore(":memory:")
    led = ledger(store)
    with patch.object(store, "picture_note", side_effect=sqlite3.OperationalError("database is locked")):
        path, name, _ = resolve(SimpleNamespace(wechat_data_dir=str(base)),
                                held(led, named_msg(shot=shooter(tmp_path, []))), 1)
        assert path == str(folder / f"{NAME_1}.jpg") and name == "图片-1.jpg"
        o, window, _ = opening(led)
        assert o.picture(CHAT, "m-9", lambda: window.came) is True
    assert rows(store) == []

    class Broken:
        def looked(self, path):
            raise RuntimeError("boom")
        named = opened = shown = looked
    assert resolve(SimpleNamespace(wechat_data_dir=str(base)), Held("image", named_msg(), 0, ledger=Broken()),
                   1)[0] == str(folder / f"{NAME_1}.jpg")
