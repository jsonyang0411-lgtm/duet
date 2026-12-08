"""「做事」 and 窗口里点开图 (2026-12-04; src/prm/tasks.py ``_open_lost`` / ``_fetch_again``, src/prm/open_pictures.py
``picture_waits``, PrmService ``_window_blocked_why``).

The real case (a boss's group, PRM_TASKS on, PRM_OPEN_PICTURES on): her side's first picture was not on that PC and the
task told the admin 「没到这台电脑上：在电脑微信里点开它…再回「任务 T 好了」」.  What the code shows: a watched group's
lines are handed on in the WCDB poll thread (WcdbBackend ``_hand_on_watched``), where no window chore may run
(PrmService ``_window_blocked``, review 2026-12-03 #6), so PictureOpening dropped the opening (「a picture of … is not
opened (the window may not be driven here)」) and the relay fell back on a screenshot of the chat (no picture of hers: the
picture counted as not on this PC); 「任务 T 好了」 looked again without opening anything.  Now, before a task is
prepared, PRM's sender thread opens those pictures in the window through the drafts' own opening (same switch, same
chats, same limits, the window lock), one each round, the preparation waiting for them a little; 「任务 T 好了」 opens one
still missing too; the log line says which lock or thread kept a picture from being opened.  The relay and PRM are real
(test_prm's Bot); the backend's window chores are a fake answering as the WCDB one does.  Every name and id is made up.

What these cannot prove: the real window on the PC (tests/test_chat_chores.py has the chores themselves), whether WeChat
downloads a group's picture once opened.
"""

import logging
from unittest.mock import patch

from test_picture_text import picture
from test_prm import CREATOR
from test_prm_open_pictures import Mono
from test_prm_tasks import admin, clock, make, opened, stop, take, tick  # noqa: F401

from src.prm import open_pictures as op
from src.prm import tasks as ts

MEDIA = ["0123456789abcdef0123456789abcdef"]


class Window:
    """The backend's window chores: each opening written down; a picture's file comes once it was opened (``brings``)."""

    def __init__(self, brings=True, poll=False):
        self.brings, self.poll = brings, poll
        self.calls: list = []
        self.opened: set = set()

    def own_wxid(self):
        return "wxid_me01"

    def on_poll_thread(self):
        return self.poll

    def open_chat_picture(self, chat, message_id, present):
        self.calls.append(("picture", chat, message_id))
        if self.brings:
            self.opened.add(message_id)
        return {"ok": bool(present()), "reason": "opened" if self.brings else "not_downloaded"}


def with_window(b, tmp_path, window):
    """The window attached; WeChat's cache has a picture's file once the window opened it (by its message id)."""
    b.prm.boss_groups.attach(window)
    b.prm.open_pictures._sleep = lambda s: None
    b.prm.open_pictures._monotonic = mono = Mono()
    files = {}

    def finder(lookup, records):
        mid = str((records[0] or {}).get("message_id") or "")
        if mid not in window.opened:
            return ""
        if mid not in files:
            files[mid] = picture(tmp_path, f"full-{mid}.png")
        return str(files[mid])
    return finder, mono


def lost_picture(b, message_id):
    """Her picture whose file did not come (as a watched group's line on the poll thread leaves it): kept to fetch."""
    party = b.prm.store.party_by_wxid(CREATOR)
    msg = {"message_id": message_id, "chat_id": CREATOR, "sender_id": CREATOR, "msg_type": 3,
           "timestamp": b.clock.now, "is_group": False, "media_names": MEDIA}
    b.prm.tasks.heard(party, "[图片]", b.clock.now, chat_id=CREATOR, msg=msg, lost=1)


def test_a_picture_not_on_this_pc_is_opened_in_the_window_before_the_task_is_prepared(clock, tmp_path):  # noqa: F811
    b = make(clock, tmp_path, prm_open_pictures="on")
    try:
        window = Window()
        finder, _ = with_window(b, tmp_path, window)
        task = opened(b)
        lost_picture(b, "m-1")
        with patch("src.wechat.media.find_recent_image_path", side_effect=finder):
            tick(b)
        assert window.calls == [("picture", CREATOR, "m-1")]
        job = take(b, ts.PREPARE_OP)
        assert job["meta"]["pictures"] == [{"no": 1, "line": 1, "file": 0}] and job["meta"]["lost"] == 0
        line = b.prm.store.task(task["id"])["lines"][-1]
        assert line["lost"] == 0 and line["files"] and line["files"][0][0].startswith("图片-")
    finally:
        stop(b)


def test_one_that_does_not_come_stays_not_on_this_pc_and_the_worker_is_told_it_was_tried(clock, tmp_path):  # noqa: F811
    b = make(clock, tmp_path, prm_open_pictures="on")
    try:
        window = Window(brings=False)
        finder, mono = with_window(b, tmp_path, window)
        task = opened(b)
        lost_picture(b, "m-1")
        with patch("src.wechat.media.find_recent_image_path", side_effect=finder):
            tick(b)
        assert window.calls == [("picture", CREATOR, "m-1")]
        job = take(b, ts.PREPARE_OP)
        assert job["meta"]["pictures"] == [{"no": 1, "line": 1, "lost": True, "tried": True}]
        # 「任务 T 好了」: one still missing is opened once more, as a draft's is
        window.brings = True
        mono.now += op.GAP_SEC + 1
        with patch("src.wechat.media.find_recent_image_path", side_effect=finder):
            assert b.prm.tasks.admin_command(f"任务 {task['id']} 好了", None)() == f"好的，任务 {task['id']} 我再认一次图"
        assert window.calls == [("picture", CREATOR, "m-1")] * 2
        assert b.prm.store.task(task["id"])["lines"][-1]["files"]
    finally:
        stop(b)


def test_two_pictures_one_a_round_and_the_preparation_waits_for_the_second(clock, tmp_path):  # noqa: F811
    b = make(clock, tmp_path, prm_open_pictures="on")
    try:
        window = Window()
        finder, mono = with_window(b, tmp_path, window)
        opened(b)
        lost_picture(b, "m-1")
        lost_picture(b, "m-2")
        with patch("src.wechat.media.find_recent_image_path", side_effect=finder):
            tick(b)
            assert window.calls == [("picture", CREATOR, "m-1")] and b.prm.tasks._load()["prep"] is None
            tick(b, ts.ROUND_SEC + 1)                                    # (another opening a moment ago: it waits)
            assert len(window.calls) == 1 and b.prm.tasks._load()["prep"] is None
            mono.now += op.GAP_SEC + 1
            tick(b, ts.ROUND_SEC + 1)
        assert window.calls == [("picture", CREATOR, "m-1"), ("picture", CREATOR, "m-2")]
        job = take(b, ts.PREPARE_OP)
        assert [p.get("file") for p in job["meta"]["pictures"]] == [0, 1]
    finally:
        stop(b)


def test_the_wait_is_short_and_a_picture_is_tried_once_by_the_rounds(clock, tmp_path):  # noqa: F811
    b = make(clock, tmp_path, prm_open_pictures="on")
    try:
        window = Window(brings=False)
        finder, mono = with_window(b, tmp_path, window)
        opened(b)
        lost_picture(b, "m-1")
        lost_picture(b, "m-2")
        with patch("src.wechat.media.find_recent_image_path", side_effect=finder):
            tick(b)
            b.clock.now += ts.OPEN_HOLD_SEC                              # (past the wait: prepared as it is)
            tick(b, ts.ROUND_SEC + 1)
        job = take(b, ts.PREPARE_OP)
        assert [(p.get("lost"), p.get("tried")) for p in job["meta"]["pictures"]] == [(True, True), (True, None)]
        assert window.calls == [("picture", CREATOR, "m-1")]
    finally:
        stop(b)


def test_review_l1_a_picture_the_hours_cap_refused_is_not_counted_tried_and_is_opened_later(clock, tmp_path):  # noqa: F811
    """Review 2026-12-04 (L1): the hour's cap (PER_HOUR) refused the opening: no try (the window untouched), the
    preparation does not wait for the cap, and once the hour passed a later preparation of the task opens it."""
    b = make(clock, tmp_path, prm_open_pictures="on")
    try:
        window = Window()
        finder, mono = with_window(b, tmp_path, window)
        task = opened(b)
        lost_picture(b, "m-1")
        opener = b.prm.open_pictures
        opener._opened.extend([mono.now - 3000.0 + i for i in range(op.PER_HOUR)])     # (this hour's openings, used)
        assert opener._why_not(("picture", CREATOR, "m-1")) == "enough openings this hour"
        with patch("src.wechat.media.find_recent_image_path", side_effect=finder):
            tick(b)
            assert window.calls == [] and b.prm.tasks._load()["prep"] is not None   # (prepared at once, as it is)
            assert b.prm.tasks._opened == set()
            # the hour passed; the task due to be prepared again: the picture is opened now
            mono.now += 3600
            state = b.prm.tasks._load()
            state["prep"] = None
            state["due"][str(task["id"])] = b.clock.now
            b.prm.tasks._save()
            b.prm.tasks._open_lost(b.clock.now)
        assert window.calls == [("picture", CREATOR, "m-1")]
        assert b.prm.store.task(task["id"])["lines"][-1]["files"]
    finally:
        stop(b)


def test_review_l1_an_approved_reply_goes_out_before_the_next_picture_is_opened(clock, tmp_path):  # noqa: F811
    """One picture a round, and PRM's tick sends the approved replies after the task's round: a reply approved while
    two pictures wait goes out right after the first opening, before the second (the sender thread is held for one
    picture's opening at most: ``_open_lost``'s docstring has the worst case)."""
    b = make(clock, tmp_path, prm_open_pictures="on")
    try:
        window = Window(brings=False)
        finder, mono = with_window(b, tmp_path, window)
        events: list = []
        opening = window.open_chat_picture
        window.open_chat_picture = lambda chat, mid, present: events.append(("open", mid)) or opening(chat, mid, present)
        sending = b.prm._send
        b.prm._send = lambda chat, text: events.append(("send", text)) or sending(chat, text)
        opened(b)
        lost_picture(b, "m-1")
        lost_picture(b, "m-2")
        [packet] = [p for p in b.prm.store.packets() if p["status"] == "pending"]
        assert b.prm.decide(packet["id"], "send")["ok"]
        with patch("src.wechat.media.find_recent_image_path", side_effect=finder):
            tick(b)
            assert ("open", "m-1") in events and ("send", packet["text"]) in events
            assert events.index(("open", "m-1")) < events.index(("send", packet["text"]))
            assert b.prm.store.packet(packet["id"])["status"] == "sent" and ("open", "m-2") not in events
            mono.now += op.GAP_SEC + 1
            tick(b, ts.ROUND_SEC + 1)
        assert events.index(("send", packet["text"])) < events.index(("open", "m-2"))
    finally:
        stop(b)


def test_off_nothing_is_opened_and_the_job_is_as_before(clock, tmp_path):  # noqa: F811
    b = make(clock, tmp_path)
    try:
        window = Window()
        finder, _ = with_window(b, tmp_path, window)
        task = opened(b)
        lost_picture(b, "m-1")
        with patch("src.wechat.media.find_recent_image_path", side_effect=finder):
            tick(b)
            job = take(b, ts.PREPARE_OP)
            assert job["meta"]["pictures"] == [{"no": 1, "line": 1, "lost": True}]
            b.prm.tasks.admin_command(f"任务 {task['id']} 好了", None)()
        assert window.calls == [] and b.prm.open_pictures.on is False
    finally:
        stop(b)


def test_the_log_says_why_a_picture_was_not_opened(clock, tmp_path, caplog):  # noqa: F811
    """On the PC the line said only 「the window may not be driven here」: now which lock or thread (the poll thread is a
    watched group's line); and the task opens it before its preparation."""
    b = make(clock, tmp_path, prm_open_pictures="on")
    try:
        window = Window(poll=True)
        with_window(b, tmp_path, window)
        with caplog.at_level(logging.INFO, logger="src.prm.open_pictures"):
            assert b.prm.open_pictures.picture(CREATOR, "m-1", lambda: False) is False
        assert window.calls == []
        [line] = [r.getMessage() for r in caplog.records if "is not opened" in r.getMessage()]
        assert "the WCDB poll thread" in line and "a 「做事」 task opens it before its preparation" in line
        assert b.prm._window_blocked() is True                           # (the switch's answer as before: a bool)
        window.poll = False
        assert b.prm._window_blocked_why() == "" and b.prm._window_blocked() is False
    finally:
        stop(b)


def test_picture_waits_only_for_the_gap():
    from types import SimpleNamespace
    mono = Mono()
    o = op.PictureOpening(SimpleNamespace(prm_open_pictures="on"), lambda: Window(), lambda chat: True,
                          monotonic=mono, sleep=lambda s: None)
    assert o.picture_waits(CREATOR, "m-1") is False
    assert o.picture(CREATOR, "m-1", lambda: False) is False                # (opened: nothing came)
    assert o.picture_waits(CREATOR, "m-2") is True
    mono.now += op.GAP_SEC + 1
    assert o.picture_waits(CREATOR, "m-2") is False
    off = op.PictureOpening(SimpleNamespace(prm_open_pictures="off"), lambda: Window(), lambda chat: True)
    assert off.picture_waits(CREATOR, "m-1") is False
