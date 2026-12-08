"""Look again by name (2026-12-05; src/relay/attachments.py ``_wait_named``, src/wechat/media.py
``find_named_image_path``, src/prm/tasks.py ``_look_again``, src/prm/open_pictures.py ``picture``'s ``waited``).

The real cases (the PC, 2026-12-04): a creator sent a burst of 4-5 pictures within seconds and the FIRST picture of
each burst was told 「没到这台电脑上」, its draft job carrying 「聊天截图-1.jpg」, while pictures 2..N were found.  What the
PC showed: WeChat 4.1 writes a picture's thumbnail (``<name>_t.dat``) first and its plain file (``<name>.dat``) when it
fetches the picture.  Case 1: the plain file landed in the very second the bot looked (only the thumbnail seen).  Case 2:
the plain files of the burst came the moment the chat came on screen for the bot's screenshot; the first picture, above
the part of the chat shown, stayed a thumbnail until a person scrolled to it 17 minutes later, and its task waited on,
its picture never looked for again.  Now a named picture handled as it comes is looked for again by its name for a few
seconds before it is called missing, and again right after the screenshot (the chat on screen); a 「做事」 task looks again
by name before each preparation and every minute while it waits for the admin over her pictures, and prepares again by
itself when one came.  Here the relay and the PRM service are real (test_prm's Bot); WeChat's cache is a temporary folder
laid out as WeChat 4 lays it out, or a finder that answers by message id.  Every name and id is made up.

What these cannot prove: when WeChat on the PC fetches a picture (the PC's measurements above), the real window.
"""

import hashlib
import json
import time
from types import SimpleNamespace
from unittest.mock import patch

import pytest
from PIL import Image

from test_prm import CREATOR
from test_prm_open_pictures import Mono
from test_prm_tasks import (CODE_A, admin, clock, make, opened, prepared, preview_block, ready_notices,  # noqa: F401
                            restarted, stop, take, tick)

from src.prm import open_pictures as op
from src.prm import tasks as ts
from src.relay import attachments as at
from src.relay.attachments import Held, resolve
from src.relay.service import job_meta
from src.wechat import media

NAME_1 = "0123456789abcdef0123456789abcdef"     # (made-up names of a picture's files, as packed_info_data gives them)
NAME_2 = "fedcba9876543210fedcba9876543210"
CHAT = "wxid_her01"
LOST_TEXT = "没到这台电脑上：在电脑微信里点开它（聊天记录里的要点开那份记录），再回「任务 {task} 好了」"   # (the worker's LOST_WHY)


@pytest.fixture(autouse=True)
def clean():
    media.forget_claims()
    at._SHOWN_MISSED.clear()
    yield
    media.forget_claims()
    at._SHOWN_MISSED.clear()


# ── WeChat 4's folder of a chat's pictures, and the relay's resolve ───────────────────────────────────────────────

def img_folder(base, chat=CHAT):
    folder = base / "msg" / "attach" / hashlib.md5(chat.encode()).hexdigest() / time.strftime("%Y-%m") / "Img"
    folder.mkdir(parents=True, exist_ok=True)
    return folder


def write_picture(path, colour=(200, 10, 10)):
    Image.new("RGB", (40, 30), colour).save(path, "JPEG")
    return path


def named_msg(name=NAME_1, mid="m-1", chat=CHAT, shot=None, **kw):
    msg = {"message_id": mid, "chat_id": chat, "sender_id": chat, "msg_type": 3, "is_group": False,
           "timestamp": int(time.time()), "media_names": [name], **kw}
    if shot is not None:
        msg["_capture_media_screenshot"] = shot
    return msg


class Clockwork:
    """``attachments``' sleep and monotonic clock: each sleep moves the clock and may run what was set for it."""

    def __init__(self):
        self.now = 1000.0
        self.slept: list = []
        self.on_sleep: dict = {}

    def sleep(self, secs):
        self.slept.append(secs)
        self.now += secs
        then = self.on_sleep.pop(len(self.slept), None)
        if then is not None:
            then()

    def monotonic(self):
        return self.now


@pytest.fixture
def works(monkeypatch):
    w = Clockwork()
    monkeypatch.setattr(at, "_sleep", w.sleep)
    monkeypatch.setattr(at, "_monotonic", w.monotonic)
    return w


def shooter(tmp_path, calls, then=None):
    """The backend's screenshot of the chat: a file of its own; ``then`` runs when it is taken (the chat on screen)."""
    def shot():
        calls.append("shot")
        if then is not None:
            then()
        return str(write_picture(tmp_path / f"chat-{len(calls)}.jpg", (10, 10, 200)))
    return shot


def test_case_1_a_plain_file_that_lands_a_moment_later_is_taken_before_any_screenshot(tmp_path, works):
    base = tmp_path / "wx"
    folder = img_folder(base)
    write_picture(folder / f"{NAME_1}_t.jpg")                                 # (only its thumbnail at the first look)
    works.on_sleep[2] = lambda: write_picture(folder / f"{NAME_1}.jpg")       # (its plain file lands a second later)
    calls: list = []
    cfg = SimpleNamespace(wechat_data_dir=str(base))
    path, name, problem = resolve(cfg, Held("image", named_msg(shot=shooter(tmp_path, calls)), 0), 1)
    assert path == str(folder / f"{NAME_1}.jpg") and name == "图片-1.jpg" and problem == ""
    assert calls == [] and works.slept == [at.NAMED_WAIT_EVERY] * 2           # (no screenshot; found at the 2nd look)


def test_case_2_the_chat_on_screen_brings_it_and_the_picture_goes_instead_of_the_screenshot(tmp_path, works):
    base = tmp_path / "wx"
    folder = img_folder(base)
    write_picture(folder / f"{NAME_1}_t.jpg")
    calls: list = []
    landed = lambda: works.on_sleep.__setitem__(len(works.slept) + 1,                       # noqa: E731
                                                lambda: write_picture(folder / f"{NAME_1}.jpg"))
    cfg = SimpleNamespace(wechat_data_dir=str(base))
    path, name, problem = resolve(cfg, Held("image", named_msg(shot=shooter(tmp_path, calls, landed)), 0), 1)
    assert calls == ["shot"] and path == str(folder / f"{NAME_1}.jpg") and name == "图片-1.jpg" and problem == ""
    assert not (tmp_path / "chat-1.jpg").exists()                             # (the screenshot is deleted)
    steps = int(at.NAMED_WAIT_SEC / at.NAMED_WAIT_EVERY)
    assert works.slept == [at.NAMED_WAIT_EVERY] * (steps + 1)                 # (the wait before, one step after)


def test_one_that_never_comes_is_the_screenshot_after_bounded_looks_and_its_chat_waits_no_more_a_while(tmp_path,
                                                                                                       works):
    base = tmp_path / "wx"
    folder = img_folder(base)
    write_picture(folder / f"{NAME_1}_t.jpg")
    write_picture(folder / f"{NAME_2}_t.jpg")
    calls: list = []
    looks: list = []
    real = media.find_named_image_path

    def counted(lookup, record):
        looks.append(record["message_id"])
        return real(lookup, record)

    cfg = SimpleNamespace(wechat_data_dir=str(base))
    with patch.object(media, "find_named_image_path", side_effect=counted):
        path, name, _ = resolve(cfg, Held("image", named_msg(shot=shooter(tmp_path, calls)), 0), 1)
        steps = int((at.NAMED_WAIT_SEC + at.SHOWN_WAIT_SEC) / at.NAMED_WAIT_EVERY)
        assert name == "聊天截图-1.jpg" and path == str(tmp_path / "chat-1.jpg")
        # (the bound: the race waited out before the screenshot, WeChat's fetch of what the chat shows after it)
        assert sum(works.slept) == pytest.approx(at.NAMED_WAIT_SEC + at.SHOWN_WAIT_SEC)
        assert at.NAMED_WAIT_SEC < at.SHOWN_WAIT_SEC   # (the chat comes on screen soon: review 2026-12-05)
        assert looks == ["m-1"] * (steps + 1)
        # the next picture of the burst, still missing: no wait before its screenshot, one look after it
        looks.clear()
        works.slept.clear()
        _, name, _ = resolve(cfg, Held("image", named_msg(NAME_2, "m-2", shot=shooter(tmp_path, calls)), 0), 2)
        assert name == "聊天截图-2.jpg" and works.slept == [] and looks == ["m-2"]
        # a minute later the chat's pictures are waited for again
        works.now += at.SHOWN_QUIET_SEC
        _, name, _ = resolve(cfg, Held("image", named_msg(NAME_2, "m-3", shot=shooter(tmp_path, calls)), 0), 3)
        assert sum(works.slept) == pytest.approx(at.NAMED_WAIT_SEC + at.SHOWN_WAIT_SEC)


def test_a_picture_with_no_name_or_read_late_is_as_before_no_wait(tmp_path, works):
    base = tmp_path / "wx"
    img_folder(base)
    cfg = SimpleNamespace(wechat_data_dir=str(base))
    calls: list = []
    unnamed = {k: v for k, v in named_msg(shot=shooter(tmp_path, calls)).items() if k != "media_names"}
    assert resolve(cfg, Held("image", unnamed, 0), 1)[1] == "聊天截图-1.jpg"
    late = named_msg()                                                        # (no screenshot: read late, or ours)
    assert resolve(cfg, Held("image", late, 0), 2)[2].startswith("一张图片在电脑上没找到")
    assert works.slept == [] and calls == ["shot"]


def test_looked_for_by_its_name_only_never_another_picture_of_the_burst_by_its_time(tmp_path):
    """Before any name named a file this run, the plain look takes the picture nearest in time; the look again never."""
    base = tmp_path / "wx"
    folder = img_folder(base)
    neighbour = write_picture(folder / f"{NAME_2}.jpg")                      # (picture 2 of the burst, already here)
    cfg = SimpleNamespace(wechat_data_dir=str(base), image_vision_lookback_sec=900)
    assert media.find_named_image_path(cfg, named_msg()) == ""
    media.forget_claims()
    assert media.find_recent_image_path(cfg, [named_msg()]) == str(neighbour)   # (the plain look, by its time)
    media.forget_claims()
    assert media.find_named_image_path(cfg, {**named_msg(), "media_names": []}) == ""
    write_picture(folder / f"{NAME_1}_t.jpg")
    assert media.find_named_image_path(cfg, named_msg()) == ""               # (its thumbnail only: not it)
    write_picture(folder / f"{NAME_1}.jpg")
    assert media.find_named_image_path(cfg, named_msg()) == str(folder / f"{NAME_1}.jpg")
    assert media.find_named_image_path(cfg, named_msg(NAME_2, "m-2")) == str(neighbour)


def test_several_messages_of_a_chat_are_looked_for_by_one_walk_of_its_folder(tmp_path):
    """取图排队's looks (2026-12-08, media ``find_named_image_paths``): the messages of one chat by one walk of its
    folder, each by its own name only (never a thumbnail, never another picture by its time); a chat with no folder of
    its own one by one, as ``find_named_image_path``."""
    base = tmp_path / "wx"
    folder = img_folder(base)
    name_3 = "ab" * 16
    write_picture(folder / f"{NAME_1}.jpg")
    write_picture(folder / f"{NAME_2}_t.jpg")                               # (its thumbnail only)
    write_picture(folder / f"{name_3}_h.jpg")
    write_picture(folder / ("cd" * 16 + ".jpg"))                            # (another message's, the same second)
    cfg = SimpleNamespace(wechat_data_dir=str(base), image_vision_lookback_sec=900)
    walks = []
    real = media._walk_pictures
    with patch.object(media, "_walk_pictures", side_effect=lambda *a, **kw: walks.append(1) or real(*a, **kw)):
        got = media.find_named_image_paths(cfg, [named_msg(NAME_1, "m-1"), named_msg(NAME_2, "m-2"),
                                                 named_msg(name_3, "m-3"), named_msg("ef" * 16, "m-4")])
    assert got == {"m-1": str(folder / f"{NAME_1}.jpg"), "m-3": str(folder / f"{name_3}_h.jpg")}
    assert len(walks) == 1
    for mid, name in (("m-1", NAME_1), ("m-2", NAME_2), ("m-3", name_3)):
        media.forget_claims()
        assert media.find_named_image_path(cfg, named_msg(name, mid)) == got.get(mid, "")
    elsewhere = {**named_msg(NAME_1, "m-9", chat="wxid_nofolder01")}
    with patch.object(media, "find_named_image_path", return_value="/x/one.jpg") as single:
        assert media.find_named_image_paths(cfg, [elsewhere]) == {"m-9": "/x/one.jpg"}
    single.assert_called_once()


def test_the_window_opening_skips_its_own_first_wait_after_the_wait_by_name(tmp_path, works):
    seen: list = []

    def opener(present):
        seen.append(getattr(present, "waited", None))
        return False

    base = tmp_path / "wx"
    img_folder(base)
    cfg = SimpleNamespace(wechat_data_dir=str(base))
    resolve(cfg, Held("image", named_msg(shot=lambda: "", _open_picture=opener), 0), 1)
    resolve(cfg, Held("image", {"msg_type": 3, "chat_id": CHAT, "message_id": "m-9", "_open_picture": opener}, 0), 2)
    assert seen == [True, None]
    # PictureOpening itself: a ``present`` marked so is asked once, no FIRST_WAIT_SEC
    sleeps: list = []
    o = op.PictureOpening(SimpleNamespace(prm_open_pictures="on"), lambda: SimpleNamespace(
        open_chat_picture=lambda chat, mid, present: {"ok": False, "reason": "not_downloaded"}), lambda chat: True,
        monotonic=Mono(), sleep=sleeps.append)

    def present():
        return False
    present.waited = True
    assert o.picture(CHAT, "m-1", present) is False and sleeps == []
    assert o.picture(CHAT, "m-2", lambda: False) is False and sum(sleeps) == pytest.approx(0.0)   # (the gap: refused)


# ── 「做事」: before each preparation, and while the task waits for the admin ──────────────────────────────────────

class Cache:
    """WeChat's cache as the relay reads it, by message id: a picture is here once it ``arrives``; every look is noted."""

    def __init__(self, tmp_path):
        self.tmp, self.here, self.files, self.looks = tmp_path, set(), {}, []

    def arrive(self, mid):
        self.here.add(mid)
        self.files[mid] = write_picture(self.tmp / f"full-{mid}.jpg")

    def find(self, lookup, rec):
        msg = rec[0] if isinstance(rec, list) else rec
        mid = str(msg.get("message_id") or "")
        if not isinstance(rec, list):
            self.looks.append(mid)                                           # (a look again by name)
        return str(self.files[mid]) if mid in self.here else ""

    def patches(self):
        return (patch("src.wechat.media.find_recent_image_path", side_effect=self.find),
                patch("src.wechat.media.find_named_image_path", side_effect=self.find))


def burst(b, tmp_path, lost=("m-1",), mids=("m-1", "m-2", "m-3")):
    """Her burst of pictures, each named; ``lost`` ones did not reach this PC when they were handled."""
    party = b.prm.store.party_by_wxid(CREATOR)
    for i, mid in enumerate(mids):
        msg = {"message_id": mid, "chat_id": CREATOR, "sender_id": CREATOR, "msg_type": 3, "is_group": False,
               "timestamp": b.clock.now, "media_names": [f"{i:x}" * 32]}
        if mid in lost:
            b.prm.tasks.heard(party, "[图片]", b.clock.now, chat_id=CREATOR, msg=msg, lost=1)
        else:
            path = write_picture(tmp_path / f"her-{mid}.jpg")
            b.prm.tasks.heard(party, "[图片]", b.clock.now, chat_id=CREATOR, msg=msg,
                              files=(("图片-1.jpg", str(path), path.stat().st_size),))


def preps(b):
    return [j for j in b.relay.store.list_jobs(limit=80) if job_meta(j).get("op") == ts.PREPARE_OP]


def ask_pictures(b, job, task):
    """The worker's answer: pictures 2 and 3 are hats, picture 1 is not on this PC (its LOST_WHY)."""
    b.finish(job["id"], text=json.dumps(prepared(job, gaps=["pictures"], items=[
        {"no": n, "code": CODE_A, "style": "A7269901001", "how": "对图有把握", "colour": "index", "held": False,
         "picture": f"图片-{n}.jpg", "colour_name": "米白"} for n in (2, 3)], unresolved=[
        {"no": 1, "picture": "", "top": [], "lost": True, "why": LOST_TEXT.format(task=task["id"])}]),
        ensure_ascii=False))


def test_the_first_picture_lost_then_here_joins_as_number_1_one_preparation_again_one_notice(clock, tmp_path):
    b = make(clock, tmp_path)
    cache = Cache(tmp_path)
    a, c = cache.patches()
    try:
        with a, c:
            task = opened(b)
            burst(b, tmp_path)
            tick(b)
            first = take(b, ts.PREPARE_OP)
            assert first["meta"]["pictures"] == [{"no": 1, "line": 1, "lost": True}, {"no": 2, "line": 2, "file": 0},
                                                 {"no": 3, "line": 3, "file": 1}]
            assert cache.looks == ["m-1"]                                    # (looked for before the preparation)
            ask_pictures(b, first, task)
            [asked] = [t for t in admin(b) if "认不准" in t]
            assert f"· 第 1 顶：她的第 1 张图，{ts.LOOK_WHY}" in asked.splitlines()   # (the true thing, LOOK_WHY)
            assert f"回「任务 {task['id']} 好了」：没到电脑上的那几张你在电脑微信里点开过了，我再认一次" in asked
            told = len(admin(b))
            tick(b, ts.LOOK_EVERY + 1)                                      # (still not here: nothing happens)
            assert len(preps(b)) == 1 and len(admin(b)) == told and cache.looks == ["m-1", "m-1"]
            cache.arrive("m-1")                                              # (a person scrolled the chat to it)
            tick(b, ts.LOOK_EVERY + 1)
            again = take(b, ts.PREPARE_OP)
            assert again["meta"]["pictures"] == [{"no": 1, "line": 1, "file": 0}, {"no": 2, "line": 2, "file": 1},
                                                 {"no": 3, "line": 3, "file": 2}]
            assert again["meta"]["lost"] == 0 and len(preps(b)) == 2
            assert len(admin(b)) == told                                     # (no line of its own: the result says)
            events = [e for e in b.prm.store.events(task["deal_id"], limit=50) if e["kind"] == "task_line"]
            assert any(e["detail"].get("found") == 1 for e in events)
            b.finish(again["id"], text=json.dumps(prepared(again, draft_block=preview_block()), ensure_ascii=False))
            assert len(ready_notices(b)) == 1 and len(admin(b)) == told + 1
            for _ in range(3):                                               # (found once: never prepared again)
                tick(b, ts.LOOK_EVERY + 1)
            assert len(preps(b)) == 2 and len(admin(b)) == told + 1
    finally:
        stop(b)


def test_found_before_the_first_preparation_no_lost_notice_at_all(clock, tmp_path):
    b = make(clock, tmp_path)
    cache = Cache(tmp_path)
    a, c = cache.patches()
    try:
        with a, c:
            opened(b)
            burst(b, tmp_path)
            cache.arrive("m-1")                                              # (it came while she was judged)
            tick(b)
            job = take(b, ts.PREPARE_OP)
            assert [p.get("file") for p in job["meta"]["pictures"]] == [0, 1, 2] and job["meta"]["lost"] == 0
            b.finish(job["id"], text=json.dumps(prepared(job, draft_block=preview_block()), ensure_ascii=False))
            assert len(ready_notices(b)) == 1
            assert not [t for t in admin(b) if "没到" in t]
    finally:
        stop(b)


def test_never_found_today_s_notice_once_and_the_looks_stop_at_their_bound(clock, tmp_path, monkeypatch):
    monkeypatch.setattr(ts, "LOOK_SEC", 3600)                                # (48 h on the PC: an hour here)
    b = make(clock, tmp_path)
    cache = Cache(tmp_path)
    a, c = cache.patches()
    try:
        with a, c:
            task = opened(b)
            burst(b, tmp_path)
            tick(b)
            job = take(b, ts.PREPARE_OP)
            ask_pictures(b, job, task)
            told = admin(b)
            assert len([t for t in told if "认不准" in t]) == 1
            for _ in range(int(3600 // (ts.LOOK_EVERY + 1)) + 5):
                tick(b, ts.LOOK_EVERY + 1)
            looked = len(cache.looks)
            assert 50 < looked <= 3600 // ts.LOOK_EVERY + 2                   # (one look a minute, then none)
            for _ in range(5):
                tick(b, ts.LOOK_EVERY + 1)
            assert len(cache.looks) == looked and len(preps(b)) == 1 and admin(b) == told
            assert b.prm.store.task(task["id"])["state"] == "waiting_admin"
    finally:
        stop(b)


def test_a_restart_in_between_and_the_picture_is_found_after_it(clock, tmp_path):
    b = make(clock, tmp_path)
    cache = Cache(tmp_path)
    a, c = cache.patches()
    try:
        with a, c:
            task = opened(b)
            burst(b, tmp_path)
            tick(b)
            ask_pictures(b, take(b, ts.PREPARE_OP), task)
            told = len(admin(b))
            restarted(b)
            cache.arrive("m-1")
            tick(b, 5)                                                       # (the first round of the new run looks)
            again = take(b, ts.PREPARE_OP)
            assert again["meta"]["pictures"][0] == {"no": 1, "line": 1, "file": 0}
            assert len(preps(b)) == 2 and len(admin(b)) == told
    finally:
        stop(b)


def test_a_picture_the_admin_answered_for_is_not_looked_for_while_the_task_waits(clock, tmp_path):
    b = make(clock, tmp_path)
    cache = Cache(tmp_path)
    a, c = cache.patches()
    try:
        with a, c:
            task = opened(b)
            burst(b, tmp_path, lost=("m-1", "m-2"))
            tick(b)
            job = take(b, ts.PREPARE_OP)
            b.finish(job["id"], text=json.dumps(prepared(job, gaps=["pictures"], items=[], unresolved=[
                {"no": n, "picture": "", "top": [], "lost": True, "why": LOST_TEXT.format(task=task["id"])}
                for n in (1, 2)]), ensure_ascii=False))
            state = b.prm.store.task(task["id"])
            fields = dict(state["fields"])
            fields["answered"] = {"codes": {"1": [CODE_A]}}                   # (as 「任务 T 1 编码」 keeps it)
            b.prm.store.update_task(task["id"], clock.now, fields=fields)
            cache.looks.clear()
            tick(b, ts.LOOK_EVERY + 1)
            assert cache.looks == ["m-2"]
    finally:
        stop(b)


def test_task_t_ok_works_as_before(clock, tmp_path):
    b = make(clock, tmp_path)
    cache = Cache(tmp_path)
    a, c = cache.patches()
    try:
        with a, c:
            task = opened(b)
            burst(b, tmp_path)
            tick(b)
            ask_pictures(b, take(b, ts.PREPARE_OP), task)
            cache.arrive("m-1")
            assert b.prm.tasks.admin_command(f"任务 {task['id']} 好了", None)() == f"好的，任务 {task['id']} 我再认一次图"
            assert b.prm.store.task(task["id"])["lines"][1]["files"]
            tick(b, ts.LOOK_EVERY + 1)
            again = take(b, ts.PREPARE_OP)
            assert again["meta"]["pictures"][0] == {"no": 1, "line": 1, "file": 0} and len(preps(b)) == 2
    finally:
        stop(b)


def test_a_picture_with_no_name_keeps_the_workers_words_and_is_never_looked_for(clock, tmp_path):
    b = make(clock, tmp_path)
    cache = Cache(tmp_path)
    a, c = cache.patches()
    try:
        with a, c:
            task = opened(b)
            party = b.prm.store.party_by_wxid(CREATOR)
            b.prm.tasks.heard(party, "[图片]", clock.now, chat_id=CREATOR, lost=1,
                              msg={"message_id": "m-1", "chat_id": CREATOR, "msg_type": 3, "timestamp": clock.now})
            tick(b)
            job = take(b, ts.PREPARE_OP)
            b.finish(job["id"], text=json.dumps(prepared(job, gaps=["picture_lost"], items=[], lost=1),
                                                ensure_ascii=False))
            [line] = [t for t in admin(b) if "没到电脑上" in t]
            assert ts.LOOK_POINT not in line and cache.looks == []
            tick(b, ts.LOOK_EVERY + 1)
            assert cache.looks == [] and len(preps(b)) == 1
    finally:
        stop(b)


def test_the_picture_lost_notice_says_the_bot_looks_for_a_named_one_by_itself(clock, tmp_path):
    b = make(clock, tmp_path)
    cache = Cache(tmp_path)
    a, c = cache.patches()
    try:
        with a, c:
            task = opened(b)
            burst(b, tmp_path, lost=("m-1",), mids=("m-1",))
            tick(b)
            job = take(b, ts.PREPARE_OP)
            b.finish(job["id"], text=json.dumps(prepared(job, gaps=["picture_lost"], items=[], lost=1),
                                                ensure_ascii=False))
            [line] = [t for t in admin(b) if "没到电脑上" in t]
            assert f"· {ts.LOOK_POINT}" in line.splitlines()
            assert f"回「任务 {task['id']} 好了」：你在电脑微信里点开过那几张图了，我再认一次" in line
    finally:
        stop(b)


def test_through_prm_the_file_that_lands_during_the_wait_goes_with_her_draft_and_her_task(clock, tmp_path, works):
    """Case 1 end to end: her picture handed on as it comes (the backend's screenshot on it), its plain file landing
    a moment after the first look: her draft job carries the picture (never 「聊天截图」), her task's line has it."""
    b = make(clock, tmp_path)
    cache = Cache(tmp_path)
    shots: list = []
    a, c = cache.patches()
    try:
        with a, c:
            task = opened(b)
            works.on_sleep[2] = lambda: cache.arrive("m-1")
            b.prm.handle(b.msg("[图片]", msg_type=3, message_id="m-1", media_names=[NAME_1],
                               _capture_media_screenshot=shooter(tmp_path, shots)))
        job = b.relay.store.latest_open(CREATOR, drafts_only=True, system=False)
        assert [f["name"] for f in b.relay.store.files(job["id"])] == ["图片-1.jpg"] and shots == []
        line = b.prm.store.task(task["id"])["lines"][-1]
        assert line["files"] and line["lost"] == 0 and "msg" not in line
    finally:
        stop(b)
