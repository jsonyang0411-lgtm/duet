"""图片复盘 (tools/report/picture_review.py, 2026-12-08): the pictures the bot looked for, read from its own database's
图片台账 (src/prm/picture_ledger.py), read only.  The database is made by the real ``PrmStore`` and its rows by its own
writer (``picture_note``), so a change of the table's shape shows here.  Every id and time is invented; the table holds
no name and no word, neither does the report."""
import importlib.util
import json
import sqlite3
import subprocess
import sys
import zipfile
from pathlib import Path

import pytest

from src.prm import picture_ledger as pl
from src.prm.store import PrmStore

ROOT = Path(__file__).resolve().parents[1]
TOOL = ROOT / "tools" / "report" / "picture_review.py"
_spec = importlib.util.spec_from_file_location("webot_picture_review", TOOL)
review = importlib.util.module_from_spec(_spec)
sys.modules["webot_picture_review"] = review
_spec.loader.exec_module(review)

T0 = 1_796_000_000.0                 # (a real day: the report prints clock times)
HER = "wxid_her01abcdef"             # (made-up chat ids: the report shows their first 8 characters)
GROUP = "4400000123@chatroom"
BOSS = "wxid_boss01xyz"


class World:
    """A prm.db written through the store, as the bot writes its ledger."""

    def __init__(self, tmp_path):
        self.path = tmp_path / "data" / "prm.db"
        self.store = PrmStore(self.path)

    def note(self, chat, mid, place="", *, at, step=None, out=pl.MISSING, why="", file=None, need="", written=None):
        self.store.picture_note(chat, mid, place, step=step, out=out, why=why, now=at, need=need, written=written,
                                file=file, merge=step not in pl.UNMERGED)

    def result(self, **kw):
        with review.opened(self.path) as (db, _label):
            return review.review(db, **kw)

    def text(self, everything=False, **kw):
        return "\n".join(review.report(self.result(**kw), "prm.db", everything))


@pytest.fixture
def world(tmp_path):
    w = World(tmp_path)
    t = T0
    # m1: there at the first look (WeChat wrote it the second the message came: her chat open on the screen)
    w.note(HER, "m1", at=t + 2, out=pl.FOUND, file={"mtime": t + 1, "ctime": t + 1}, need="draft", written=t)
    # m2: a second late, found by the wait by name
    w.note(HER, "m2", at=t + 12, need="draft,task", written=t + 10)
    w.note(HER, "m2", at=t + 13, step=pl.NAMED_WAIT, out=pl.FOUND, file={"mtime": t + 12.5, "ctime": t + 12.5})
    # the boss's record in his private chat: picture 3 came with the window opening, picture 4 never came
    for place in ("3", "4"):
        w.note(BOSS, "r1", place, at=t + 100, why=pl.ABSENT, need="boss_dm", written=t + 90)
        w.note(BOSS, "r1", place, at=t + 101, step=pl.NOT_OPENED, out=pl.SKIPPED, why=pl.DEFERRED)
        w.note(BOSS, "r1", place, at=t + 105, step=pl.OPEN_RECORD, out=pl.OPENED, why="opened")
    w.note(BOSS, "r1", "3", at=t + 118, step=pl.OPEN_RECORD, out=pl.FOUND, file={"mtime": t + 110, "ctime": t + 110})
    w.note(BOSS, "r1", "4", at=t + 118, step=pl.OPEN_RECORD, out=pl.MISSING)
    for minute in range(1, 4):
        w.note(BOSS, "r1", "4", at=t + 118 + 180 * minute, step=pl.KEPT_LOOK, why=pl.ABSENT)
    # m3 in her group: the screenshot did not bring it (above the part shown); a person scrolled to it 17 minutes later
    w.note(GROUP, "m3", at=t + 200, need="draft,task", written=t + 199)
    w.note(GROUP, "m3", at=t + 202, step=pl.NAMED_WAIT)
    w.note(GROUP, "m3", at=t + 206, step=pl.SHOWN_WAIT)
    for minute in range(1, 18):
        w.note(GROUP, "m3", at=t + 206 + 60 * minute, step=pl.TASK_LOOK,
               **({"out": pl.FOUND, "file": {"mtime": t + 199 + 17 * 60, "ctime": t + 199 + 17 * 60}}
                  if minute == 17 else {}))
    # m4: only its thumbnail ever
    w.note(HER, "m4", at=t + 300, out=pl.THUMB, need="draft", written=t + 299)
    # long before the period
    w.note(HER, "m0", at=t - 5 * 86400, need="draft", written=t - 5 * 86400)
    yield w
    w.store.close()


def test_the_numbers_of_the_period(world):
    got = world.result()
    c = got["counts"]
    assert (c["all"], c["message"], c["record"]) == (6, 4, 2)
    assert (c["first"], c["later"], c["missing"], c["thumb"], c["person"]) == (1, 3, 2, 1, 1)
    assert got["by_step"] == {"named_wait": 1, "open_record": 1, "task_look": 1}
    assert got["delay"] == {"median": 11.25, "max": 17 * 60.0, "n": 4}    # (1 s, 2.5 s, 20 s, 17 min)
    assert got["need"] == {"draft": 4, "task": 2, "boss_dm": 2}
    assert world.result(days=10)["counts"]["all"] == 7


def test_the_text_lists_the_missing_ones_and_the_ones_a_person_brought(world):
    text = world.text()
    assert "机器人要取的图 6 张：图片消息 4 张，聊天记录里的 2 张" in text
    assert "第一眼就在 1 张；后来才到 3 张；还没到 2 张（其中只有缩略图的 1 张）" in text
    assert ("后来才到的靠：按名字再等一下（截图以前） 1 · 窗口里点开聊天记录 1 · 「做事」每分钟按名字再找 1"
            "（其中有人动过才到的 1 张）") in text
    assert "从发消息到图到电脑上：中位 11 秒，最长 17 分（4 张算得出）" in text
    assert "还没到的 2 张：" in text and "有人动过才到的 1 张（文件写下的时间离机器人的每一步都超过 2 分钟）：" in text
    missing, person = text.split("还没到的 2 张：")[1].split("有人动过才到的")
    assert "聊天 wxid_bos · 聊天记录里第 4 条的图 · 要它的：老板私聊交代" in missing
    assert "没点开 没做（这个线程不能动窗口，留给发送线程）" in missing and "窗口里点开聊天记录 点开了（点开过）" in missing
    assert "「做事」再找聊天记录里的图 没有（没下载） ×3" in missing
    assert "聊天 wxid_her · 图片消息" in missing and "第一眼 只有缩略图" in missing
    assert "聊天 44000001 · 图片消息 · 要它的：草稿、做事" in person
    assert "靠「「做事」每分钟按名字再找」找到；文件" in person and "（发消息后 17 分）" in person
    assert "「做事」每分钟按名字再找 没有 ×16" in person                       # (a run of the same look: one step)
    for whole in (HER, GROUP, BOSS):                                          # (never a whole chat id)
        assert whole not in text
    every = world.text(everything=True)
    assert "全部 6 张：" in every and every.count("  · ") == 6
    # (B, fix round 2026-12-08) each window step: how often the file came after it
    assert "窗口的每一步：点开聊天记录 试了 2 次，之后 2 分钟内图到了 1 次（50%）" in text


def test_a_pictures_attempts_shown_are_the_latest(world, monkeypatch):
    monkeypatch.setattr(review, "STEPS_SHOWN", 2)
    [m3] = [p for p in world.result()["pictures"] if p["message"] == "m3"]
    tried = review.said(m3)[-1]
    assert tried.startswith("    试过：（还有更早的 3 步）→ ") and tried.count("→") == 2
    assert tried.endswith("「做事」每分钟按名字再找 到了")


def test_each_window_step_says_how_often_the_file_came_after_it(tmp_path):
    w = World(tmp_path)
    t = T0
    for n, came in enumerate((True, False, False, True)):               # (the chat shown: 4 times, 2 brought it)
        mid = f"c{n}"
        w.note(HER, mid, at=t + n, written=t + n)
        w.note(HER, mid, at=t + 20 + n, step=pl.FETCH_CHAT, out=pl.FOUND if came else pl.MISSING,
               file={"mtime": t + 19 + n, "ctime": t + 19 + n} if came else None)
    w.note(HER, "p1", at=t + 30, written=t + 29)                            # (a click: its file came)
    w.note(HER, "p1", at=t + 40, step=pl.OPEN_PICTURE, out=pl.FOUND, why="opened",
           file={"mtime": t + 39, "ctime": t + 39})
    w.note(HER, "p2", at=t + 50, written=t + 49)                            # (a click: not; the gap: no click at all)
    w.note(HER, "p2", at=t + 60, step=pl.FETCH_CLICK, out=pl.MISSING, why="not_downloaded")
    w.note(HER, "p2", at=t + 61, step=pl.NOT_OPENED, out=pl.SKIPPED, why="gap")
    w.note(HER, "p3", at=t + 70, written=t + 69)                            # (came during the wait: no window's)
    w.note(HER, "p3", at=t + 72, step=pl.WAIT, out=pl.FOUND, file={"mtime": t + 71, "ctime": t + 71})
    got = w.result()
    assert got["window"] == {"chat": {"tried": 4, "came": 2}, "click": {"tried": 2, "came": 1},
                             "record": {"tried": 0, "came": 0}}
    text = w.text()
    assert ("窗口的每一步：打开聊天 试了 4 次，之后 2 分钟内图到了 2 次（50%）；点开图 试了 2 次，之后 2 分钟内图到了 1 次（50%）"
            in text)
    assert "等了一下（没动窗口） 1" in text and "点开聊天记录 试了" not in text
    w.store.close()


def test_a_message_time_on_a_clock_that_was_off_is_not_taken_as_it_is(tmp_path):
    """WeChat's clock and this PC's: the bot keeps the message's time on this PC's clock (PrmService ``_local``, the
    measured skew: a PC 3 hours fast); a row whose message says it was written hours after the bot first looked at it
    (clocks off, unmeasured) is counted from the first look."""
    w = World(tmp_path)
    fast = 3 * 3600
    from src.prm.picture_ledger import PictureLedger
    from types import SimpleNamespace
    led = PictureLedger(w.store, SimpleNamespace(prm_copilot="on"), clock=lambda: T0 + fast + 5,
                        local=lambda written: written + fast)
    picture = tmp_path / f"{'a' * 32}.jpg"
    picture.write_bytes(b"x" * 200)
    import os
    os.utime(picture, (T0 + fast + 4, T0 + fast + 4))
    led.note(HER, "k1", path=str(picture), written=T0)                     # (WeChat's time; the PC 3 h ahead)
    w.note(HER, "k2", at=T0 + 10, written=T0 + 10 + fast)                   # (an older row: WeChat's time ahead)
    w.note(HER, "k2", at=T0 + 40, step=pl.TASK_LOOK, out=pl.FOUND, file={"mtime": T0 + 35, "ctime": T0 + 35})
    got = {p["message"]: p for p in w.result()["pictures"]}
    assert got["k1"]["written_at"] == T0 + fast and got["k1"]["delay"] == pytest.approx(4.0, abs=0.2)
    assert got["k2"]["delay"] == pytest.approx(25.0)                        # (from its first look, not 3 h before)
    w.store.close()


def test_json_shows_the_same_short_ids_as_the_text(world):
    got = json.loads(json.dumps(world.result(), ensure_ascii=False))
    dumped = json.dumps(got, ensure_ascii=False)
    assert HER not in dumped and GROUP not in dumped and BOSS not in dumped
    assert {p["chat"] for p in got["pictures"]} == {HER[:8], GROUP[:8], BOSS[:8]}
    assert all(len(p["message"]) <= 8 and "chat_id" not in p and "message_id" not in p for p in got["pictures"])


def test_a_bot_step_near_the_files_time_is_no_person(world):
    """m2's file came a moment after its message (the chat on the screen) and r1's picture 3 right after the window
    opening: neither is a person's."""
    got = {(p["message"], p["place"]): p for p in world.result()["pictures"]}
    assert got[("m2", "")]["person"] is False and got[("r1", "3")]["person"] is False
    assert got[("m3", "")]["person"] is True


def test_a_database_from_before_the_ledger_or_without_pictures_says_so(tmp_path):
    bare = tmp_path / "old.db"
    db = sqlite3.connect(str(bare))
    db.executescript("CREATE TABLE deal_events (id INTEGER PRIMARY KEY, at REAL);")
    db.commit()
    db.close()
    with review.opened(bare) as (conn, label):
        assert review.report(review.review(conn), label) == [f"图片复盘（old.db）：{review.NO_TABLE}"]
    assert review.main([str(bare)]) == 0
    empty = PrmStore(tmp_path / "new" / "prm.db")
    empty.close()
    with review.opened(tmp_path / "new" / "prm.db") as (conn, label):
        assert "机器人没有要取的图" in review.report(review.review(conn), label)[0]


def test_it_reads_a_backup_zip_the_newest_of_a_folder_and_writes_nothing(tmp_path, world):
    world.store.close()
    before = world.path.read_bytes()
    folder = tmp_path / "backups"
    folder.mkdir()
    for name in ("webot-backup-20261207-103002.zip", "webot-backup-20261208-103002.zip"):
        with zipfile.ZipFile(folder / name, "w") as z:
            z.write(world.path, "bot/data/prm.db")
            z.writestr("bot/data/messages.db", b"not this one")
    with review.opened(folder) as (db, label):
        assert label == "webot-backup-20261208-103002.zip"
        assert review.review(db)["counts"]["all"] == 6
        with pytest.raises(sqlite3.OperationalError):
            db.execute("DELETE FROM picture_ledger")
    with review.opened(folder / "webot-backup-20261207-103002.zip") as (db, label):
        assert review.review(db)["counts"]["missing"] == 2
    assert world.path.read_bytes() == before
    assert not list(Path(review.tempfile.gettempdir()).glob("picture-review-*/prm.db"))
    world.store = PrmStore(world.path)                 # (the fixture closes it)


def test_the_command_line_on_the_system_python(tmp_path, world):
    world.store.close()
    python = "/usr/bin/python3" if Path("/usr/bin/python3").exists() else sys.executable   # (the Mac's own 3.9)
    done = subprocess.run([python, "-I", str(TOOL), str(world.path)], capture_output=True, timeout=60)
    assert done.returncode == 0, done.stderr.decode("utf-8", "replace")
    out = done.stdout.decode("utf-8")
    assert "图片复盘（prm.db）" in out and "还没到的 2 张：" in out and HER not in out
    as_json = subprocess.run([python, "-I", str(TOOL), str(world.path), "--json", "--days", "10"], capture_output=True,
                             timeout=60)
    got = json.loads(as_json.stdout.decode("utf-8"))
    assert got["counts"]["all"] == 7 and {p["state"] for p in got["pictures"]} == {"first", "later", "missing"}
    every = subprocess.run([python, "-I", str(TOOL), str(world.path), "--all"], capture_output=True, timeout=60)
    assert "全部 6 张：" in every.stdout.decode("utf-8")
    bare = tmp_path / "old.db"
    made = sqlite3.connect(str(bare))
    made.executescript("CREATE TABLE deal_events (id INTEGER PRIMARY KEY, at REAL);")
    made.close()
    old = subprocess.run([python, "-I", str(TOOL), str(bare)], capture_output=True, timeout=60)
    assert old.returncode == 0 and old.stdout.decode("utf-8").strip() == f"图片复盘（old.db）：{review.NO_TABLE}"
    for bad in ([str(tmp_path / "nothing.db")], [str(tmp_path / "data")], [str(world.path), "--days", "0"]):
        failed = subprocess.run([python, "-I", str(TOOL), *bad], capture_output=True, timeout=60)
        assert failed.returncode == 2 and failed.stdout == b"" and failed.stderr
    world.store = PrmStore(world.path)
