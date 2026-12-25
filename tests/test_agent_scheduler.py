"""P7.2: the quiet hours' clock rules, the table ``scheduled_sends`` (``scheduler.py``) and the sends for a later time
(``propose_scheduled_send`` -> the operator's one approval -> the row -> the door's poller hands it over when it is due).
The door is the one of tests/test_agent_watch.py (a fake relay over real HTTP, a fake clock, a scripted model); every wall time
is made with ``time.mktime`` so the tests say the same thing in any time zone.  All names, chats and words are invented."""

import dataclasses
import os
import re
import sqlite3
import stat
import threading
import time
from pathlib import Path

import pytest

from agent_wechat_support import ADMIN, GROUP, HER
from test_agent_loop import rep
from test_agent_watch import C, Door, M, OK_TEXT

from src.agent import proposals as P
from src.agent import scheduler as S
from src.agent import watch
from src.agent.base import Ctx
from src.agent.settings import autonomy_of


def local(day, hour, minute=0, second=0):
    """A wall time of January 2027 on this computer's clock (always after the door's own start)."""
    return time.mktime((2027, 1, day, hour, minute, second, 0, 0, -1))


DAY = local(16, 10)                      # a working morning: outside the quiet hours
QUIET = dict(S.DEFAULT_QUIET)
WORDS = "各位老师早上好，今天的直播排期出来啦"


@pytest.fixture
def d(tmp_path, monkeypatch):
    door = Door(tmp_path, monkeypatch, begin=False)
    door.clock.t = DAY
    monkeypatch.setattr(S, "wall", door.clock)       # (the tool and the kind read the wall clock: the door's fake one)
    door.begin()
    yield door
    door.stop()


def rows(d, **where):
    db = sqlite3.connect(str(d.settings.db_file))
    db.row_factory = sqlite3.Row
    try:
        found = [dict(r) for r in db.execute("SELECT * FROM scheduled_sends ORDER BY id")]
    finally:
        db.close()
    return [r for r in found if all(r[k] == v for k, v in where.items())]


def ask(d, chat=GROUP, text=WORDS, when="2027-01-16 14:30", files=(), said="排好了，等你确认"):
    """The operator asks for a send at a later time; the model files it."""
    d.client.replies += [rep("", ("propose_scheduled_send", {"chat": chat, "text": text, "deliver_at": when, "files": list(files)})),
                         rep(said)]
    d.operator_says("明天下午两点半帮我在群里发一下排期")


def call(d, args, session="t1", turn=1):
    ctx = Ctx(settings=d.settings, session=session, workspace=Path(d.settings.workspace), proposals=d.proposals, turn=turn)
    return d.registry.call(ctx, "propose_scheduled_send", args)


# ── the clock rules ──

def test_quiet_hours_cover_the_night_over_midnight_and_nothing_else():
    assert S.in_quiet_hours(local(16, 23, 0), QUIET) and S.in_quiet_hours(local(16, 23, 59), QUIET)
    assert S.in_quiet_hours(local(17, 0, 0), QUIET) and S.in_quiet_hours(local(17, 7, 59), QUIET)
    assert not S.in_quiet_hours(local(17, 8, 0), QUIET) and not S.in_quiet_hours(local(16, 22, 59), QUIET)
    assert not S.in_quiet_hours(local(16, 12, 0), QUIET)
    noon = {**QUIET, "start": "12:00", "end": "14:00"}               # (a window inside one day)
    assert S.in_quiet_hours(local(16, 13), noon) and not S.in_quiet_hours(local(16, 14), noon) and not S.in_quiet_hours(local(16, 23, 30), noon)
    assert not S.in_quiet_hours(local(16, 23, 30), {**QUIET, "enabled": False})
    assert not S.in_quiet_hours(local(16, 23, 30), {**QUIET, "start": "08:00"})           # (start == end: no window)
    assert not S.in_quiet_hours(local(16, 23, 30), {**QUIET, "start": "25:00"}) and not S.in_quiet_hours(local(16, 23, 30), None)


def test_quiet_hours_apply_only_to_the_kinds_the_configuration_names():
    night = local(16, 23, 30)
    for kind in ("auto_send", "auto_ack", "ships"):
        assert S.in_quiet_hours(night, QUIET, kind)
    only = {**QUIET, "apply_to": ["auto_send"]}
    assert S.in_quiet_hours(night, only, "auto_send") and not S.in_quiet_hours(night, only, "auto_ack")
    assert S.in_quiet_hours(night, only) and not S.in_quiet_hours(night, QUIET, "something_else")


def test_the_window_ends_the_next_morning_and_the_release_has_60_to_300_seconds_of_jitter():
    assert S.quiet_end(local(16, 23, 30), QUIET) == local(17, 8) and S.quiet_end(local(17, 3), QUIET) == local(17, 8)
    assert S.quiet_end(local(16, 12), QUIET) == local(16, 12)        # (not in a window: now)
    drawn = {S.release_at(local(16, 23, 30), QUIET) - local(17, 8) for _ in range(200)}
    assert all(60 <= x <= 300 for x in drawn) and len(drawn) > 20    # (random: a night's replies do not land in one second)
    assert S.release_at(local(16, 23, 30), QUIET, rand=lambda low, high: (low, high) == (60.0, 300.0) and 77.0) == local(17, 8) + 77
    assert S.jitter_of({"jitter_sec": [5, 9]}) == (5.0, 9.0) and S.jitter_of({"jitter_sec": "x"}) == (60.0, 300.0)
    assert S.jitter_of({"jitter_sec": [90, 30]}) == (90.0, 90.0) and S.jitter_of({"jitter_sec": [-5, 99999]}) == (0.0, 3600.0)
    assert S.parse_hhmm("23:00") == 1380 and S.parse_hhmm("7:05") == 425 and S.hhmm(425) == "07:05"
    assert S.parse_hhmm("24:00") is None and S.parse_hhmm("7") is None and S.parse_hhmm(700) is None


def test_deliver_at_is_a_real_time_at_least_a_minute_and_at_most_seven_days_ahead():
    now = DAY
    assert S.parse_deliver_at("2027-01-16 14:30", now) == local(16, 14, 30)
    assert S.parse_deliver_at(" 2027/1/16 14:30 ", now) == local(16, 14, 30) and S.parse_deliver_at("2027-01-16T14:30", now) == local(16, 14, 30)
    assert S.parse_deliver_at("2027-01-16 14:30:20", now) == local(16, 14, 30, 20)
    utc = S.parse_deliver_at("2027-01-17T02:00:00Z", now)
    assert utc == S.parse_deliver_at("2027-01-17T10:00:00+08:00", now) == S.parse_deliver_at("2027-01-17T10:00+0800", now)
    assert S.parse_deliver_at("2027-01-16 10:01", now) == now + 60 and S.parse_deliver_at("2027-01-23 10:00", now) == now + 7 * 86400
    for bad, word in (("2027-01-16 10:00", "不到 1 分钟"), ("2027-01-16 09:00", "已经过了"), ("2027-01-16 10:00:59", "不到 1 分钟"),
                      ("2027-01-23 10:01", "7 天"), ("2027-13-01 10:00", "不是一个真的时间"), ("2027-02-30 10:00", "不是一个真的时间"),
                      ("明天下午", "YYYY-MM-DD HH:MM"), ("14:30", "YYYY-MM-DD HH:MM"), ("", "YYYY-MM-DD HH:MM"), (None, "YYYY-MM-DD HH:MM"),
                      (1800000000, "YYYY-MM-DD HH:MM")):
        with pytest.raises(ValueError) as e:
            S.parse_deliver_at(bad, now)
        assert word in str(e.value), bad
    assert S.fmt_when(local(16, 14, 30)) == "01-16 14:30"


# ── the table ──

def test_the_table_is_in_agent_db_with_wal_a_30_second_busy_timeout_and_one_reentrant_lock(d):
    s = S.Scheduler(d.settings, clock=d.clock)
    assert s._db.execute("PRAGMA journal_mode").fetchone()[0].lower() == "wal"
    assert s._db.execute("PRAGMA busy_timeout").fetchone()[0] == 30000
    assert isinstance(s._lock, type(threading.RLock()))
    with s._lock:                                                    # (re-entrant: a method may be called with the lock held)
        assert s.pending() == []
    if os.name != "nt":
        assert stat.S_IMODE(os.stat(str(d.settings.db_file)).st_mode) == 0o600
    assert d.w.sched is not None and Path(d.w.sched._db.execute("PRAGMA database_list").fetchone()[2]) == Path(d.settings.db_file).resolve()
    assert [m for m in dir(S.Scheduler) if not m.startswith("_")] == [
        "add", "cancel", "cancel_chat", "cancel_source", "claim", "drop", "due", "get", "next_at", "now", "pending", "postpone",
        "put_back", "recover", "settle"]                             # (it keeps and hands out rows: nothing here sends)
    source = Path(S.__file__).read_text(encoding="utf-8")
    assert "relay" not in source.replace("no relay", "") and ".deliver(" not in source and "import requests" not in source


def test_a_row_waits_is_claimed_once_and_is_settled(d):
    s = S.Scheduler(d.settings, clock=d.clock)
    one = s.add(S.OPERATOR_SCHEDULE, GROUP, "小美合作测试群", ["第一条", "第二条"], [{"path": "assets/a.png", "sha256": "ab", "size": 3, "x": 1}],
                DAY + 600, bundle=7, chat_kind="group")
    two = s.add(S.QUIET_DEFER, HER, "小美测试", [OK_TEXT], [], DAY + 300)
    assert [r["id"] for r in s.pending()] == [two, one] and s.next_at() == DAY + 300          # (soonest first)
    row = s.get(one)
    assert (row["source"], row["chat_ref"], row["chat_name"], row["chat_kind"], row["bundle"], row["state"]) == (
        S.OPERATOR_SCHEDULE, GROUP, "小美合作测试群", "group", 7, S.PENDING)
    assert row["messages"] == ["第一条", "第二条"] and row["files"] == [{"path": "assets/a.png", "sha256": "ab", "size": 3}]
    assert s.get(two)["chat_kind"] == "private" and s.get(999) is None
    assert s.due(DAY + 299) == [] and [r["id"] for r in s.due(DAY + 300)] == [two] and [r["id"] for r in s.due(DAY + 900, limit=1)] == [two]
    assert s.pending(HER) == [s.get(two)] and s.pending(None, S.OPERATOR_SCHEDULE) == [s.get(one)] and s.pending(HER, S.OPERATOR_SCHEDULE) == []

    assert s.claim(two) and not s.claim(two) and s.get(two)["state"] == S.SENDING              # (handed over by one caller only)
    assert s.cancel(two, "晚了") is None and not s.postpone(two, DAY) and not s.drop(two, "x")    # (what is being sent is not taken back)
    assert s.put_back(two, DAY + 360, "机器人联系不上") and s.get(two)["state"] == S.PENDING and s.get(two)["deliver_at"] == DAY + 360
    assert s.claim(two) and s.settle(two, S.SENT) and not s.settle(two, S.FAILED, "again") and s.get(two)["state"] == S.SENT
    with pytest.raises(ValueError):
        s.settle(one, "done")
    with pytest.raises(ValueError):
        s.add("somebody", HER, "", ["x"], [], DAY + 60)

    assert s.postpone(one, DAY + 1200) and s.get(one)["deliver_at"] == DAY + 1200
    gone = s.cancel(one, "店主取消了")
    assert gone["id"] == one and s.get(one)["state"] == S.CANCELLED and s.get(one)["reason"] == "店主取消了"
    assert s.cancel(one, "再来") is None and s.pending() == [] and s.next_at() is None
    three = s.add(S.OPERATOR_SCHEDULE, HER, "小美测试", ["x"], [], DAY + 60)
    assert s.drop(three, "聊天找不到了") and s.get(three)["state"] == S.FAILED and not s.drop(three, "again")


def test_a_hand_reply_takes_back_only_the_replies_the_quiet_hours_held_and_a_restart_never_sends_a_row_twice(d):
    s = S.Scheduler(d.settings, clock=d.clock)
    held = s.add(S.QUIET_DEFER, HER, "小美测试", ["a"], [], DAY + 60)
    asked = s.add(S.OPERATOR_SCHEDULE, HER, "小美测试", ["b"], [], DAY + 60)
    other = s.add(S.QUIET_DEFER, GROUP, "小美合作测试群", ["c"], [], DAY + 60, chat_kind="group")
    assert [r["id"] for r in s.cancel_chat(HER, "亲手回了")] == [held]
    assert s.get(asked)["state"] == S.PENDING and s.get(other)["state"] == S.PENDING
    assert [r["id"] for r in s.cancel_source(S.QUIET_DEFER, "托管模式关了")] == [other] and s.get(asked)["state"] == S.PENDING
    assert [r["id"] for r in s.cancel_chat(HER, "都不要了", source=None)] == [asked]

    going = s.add(S.OPERATOR_SCHEDULE, GROUP, "小美合作测试群", ["d"], [], DAY + 60, chat_kind="group")
    assert s.claim(going)
    again = S.Scheduler(d.settings, clock=d.clock)                   # (the process died while the bot had the message)
    assert [r["id"] for r in again.recover()] == [going] and again.get(going)["state"] == S.FAILED
    assert again.get(going)["reason"] == S.STOPPED_WHY and again.recover() == [] and again.due(DAY + 9999) == []


def test_many_threads_and_two_connections_add_and_claim_without_losing_or_doubling_a_row(d):
    one, two = S.Scheduler(d.settings, clock=d.clock), S.Scheduler(d.settings, clock=d.clock)
    made, errors = [], []

    def add(n):
        try:
            for i in range(25):
                made.append((one if (n + i) % 2 else two).add(S.QUIET_DEFER, HER, "小美测试", [f"{n}-{i}"], [], DAY + 60))
                d.proposals.waiting()                                # (the proposals' own connection writes and reads the same file)
        except Exception as e:                                       # pragma: no cover
            errors.append(e)

    threads = [threading.Thread(target=add, args=(n,)) for n in range(8)]
    for t in threads:
        t.start()
    for t in threads:
        t.join(60)
    assert errors == [] and len(made) == 200 and len(set(made)) == 200 and len(one.pending()) == 200

    won = []

    def claim(s):
        try:
            for row_id in sorted(made):
                if s.claim(row_id):
                    won.append(row_id)
        except Exception as e:                                       # pragma: no cover
            errors.append(e)

    threads = [threading.Thread(target=claim, args=(one if n % 2 else two,)) for n in range(8)]
    for t in threads:
        t.start()
    for t in threads:
        t.join(60)
    assert errors == [] and sorted(won) == sorted(made) and one.pending() == []                # (each row claimed exactly once)


# ── the tool ──

def test_the_tool_refuses_a_time_that_is_past_too_near_too_far_or_not_a_time_and_files_nothing(d):
    for when, word in (("2027-01-16 09:00", "已经过了"), ("2027-01-16 10:00", "不到 1 分钟"), ("2027-01-24 10:00", "7 天"),
                       ("明天九点", "YYYY-MM-DD HH:MM"), ("", "YYYY-MM-DD HH:MM"), ("2027-02-30 09:00", "不是一个真的时间")):
        res = call(d, {"chat": GROUP, "text": WORDS, "deliver_at": when})
        assert res.error and word in res.text, when
    assert call(d, {"chat": GROUP, "text": WORDS}).error                                        # (no time at all)
    assert call(d, {"chat": "小美合作测试群", "text": WORDS, "deliver_at": "2027-01-16 14:30"}).error    # (a name is not a ref)
    assert call(d, {"chat": GROUP, "text": "", "deliver_at": "2027-01-16 14:30"}).error
    assert call(d, {"chat": GROUP, "text": WORDS, "deliver_at": "2027-01-16 14:30", "auto_ok": True}).error   # (never routine)
    assert call(d, {"chat": GROUP, "text": "老师加我 13800000000", "deliver_at": "2027-01-16 14:30"}).error    # (the same checks on the words)
    assert call(d, {"chat": GROUP, "text": "{昵称}老师好", "deliver_at": "2027-01-16 14:30"}).error
    assert call(d, {"chat": GROUP, "text": WORDS, "deliver_at": "2027-01-16 14:30", "files": ["../secret.txt"]}).error
    assert d.proposals.waiting() == [] and rows(d) == []
    tool = {t.name: t for t in d.registry.tools()}["propose_scheduled_send"]
    assert tool.kind == "write" and sorted(tool.schema["properties"]) == ["chat", "deliver_at", "files", "text"]
    assert sorted(tool.schema["required"]) == ["chat", "deliver_at", "text"]


def test_the_card_says_when_and_where_and_the_same_time_is_not_filed_twice(d):
    res = call(d, {"chat": GROUP, "text": WORDS, "deliver_at": "2027-01-16 14:30"})
    assert not res.error and "已列入确认卡 #5001 第 1 项" in res.text and "定时发微信（01-16 14:30）" in res.text
    item = d.item()
    assert item["kind"] == "send" and item["title"] == "定时发微信（01-16 14:30） · 群「小美合作测试群」"   # (a variant of ``send``, no new kind)
    assert item["payload"]["deliver_at"] == local(16, 14, 30) and item["payload"]["auto_ok"] is False
    assert item["lines"][0] == "将在 01-16 14:30 自动发到 群「小美合作测试群」" and item["lines"][1] == f"内容：{WORDS}"   # (P12 compact)
    assert "到点自动发" in item["lines"][-1] and "取消定时" in item["lines"][-1]
    assert not any("静默时段" in line for line in item["lines"])
    again = call(d, {"chat": GROUP, "text": WORDS, "deliver_at": "2027-01-16 14:30"}, session="t2")
    assert again.error and len(d.proposals.waiting()) == 1
    other = call(d, {"chat": GROUP, "text": WORDS, "deliver_at": "2027-01-16 15:30"}, session="t3")     # (another time: another send)
    assert not other.error
    night = call(d, {"chat": HER, "text": OK_TEXT, "deliver_at": "2027-01-16 23:30"}, session="t4")
    assert not night.error
    lines = d.item(5003)["lines"]
    assert lines[0] == "将在 01-16 23:30 自动发到 「小美测试」的私聊" and "注意：这个时间在静默时段里" in lines[1]
    assert rows(d) == [] and d.relay.went == []                      # (filing sends nothing and schedules nothing)


# ── approved once, sent when due ──

def test_an_approved_scheduled_send_is_a_row_and_the_poller_sends_it_when_it_is_due(d):
    ask(d)
    card = d.told()[0]
    assert card.startswith(C + "确认卡 #5001") and "定时发微信（01-16 14:30） · 群「小美合作测试群」" in card
    assert "将在 01-16 14:30 自动发到 群「小美合作测试群」" in card and WORDS in card and d.told()[-1] == M + "排好了，等你确认"
    assert rows(d) == [] and d.relay.sends_to(GROUP) == []
    d.step(600)
    assert rows(d) == [] and d.relay.sends_to(GROUP) == []           # (semi: a later send always waits for him)

    calls = len(d.client.calls)
    d.operator_says("执行 5001")
    answer = d.told()[-1]
    assert "已排好定时 #1：01-16 14:30 自动发到群「小美合作测试群」（现在还没发）" in answer and "取消定时 1" in answer
    row, = rows(d)
    assert (row["source"], row["state"], row["chat_ref"], row["chat_kind"], row["bundle"]) == (S.OPERATOR_SCHEDULE, S.PENDING, GROUP, "group", 5001)
    assert row["deliver_at"] == local(16, 14, 30) and d.item()["state"] == "done" and len(d.client.calls) == calls
    assert d.relay.sends_to(GROUP) == []

    d.clock.t = local(16, 14, 29)
    d.step()
    assert d.relay.sends_to(GROUP) == [] and rows(d, state=S.PENDING)
    told = len(d.told())
    d.step(61)
    assert d.relay.sends_to(GROUP) == [WORDS] and rows(d)[0]["state"] == S.SENT
    assert d.told()[told:] == [f"【定时已发】群「小美合作测试群」（定时 #1）：\n{WORDS}"]
    d.step(120)
    d.restart()
    d.step(120)
    assert d.relay.sends_to(GROUP) == [WORDS] and len(d.told()) == told + 1                      # (once, also over a restart)
    assert len(d.client.calls) == calls                              # (the poller sends it: no model call)


def test_scheduled_old_catalogue_is_stopped_when_top30_appears(d, tmp_path):
    d.settings.config["prm_workspace"] = str(tmp_path)
    (tmp_path / "assets").mkdir()
    (tmp_path / "assets/货盘.jpg").write_bytes(b"old")
    ask(d, text="老师，货盘请查收", files=["assets/货盘.jpg"])
    d.operator_says("执行 5001")
    assert rows(d)[0]["state"] == S.PENDING
    (tmp_path / "assets/huopan").mkdir()
    (tmp_path / "assets/huopan/货盘-淘宝TOP30.jpg").write_bytes(b"new")
    d.clock.t = local(16, 14, 31)
    d.step()
    assert rows(d)[0]["state"] == S.FAILED and "TOP30" in d.told()[-1]
    assert not d.relay.sends_to(GROUP) and not d.relay.uploads


def test_the_operator_sees_the_schedule_and_takes_a_row_back(d):
    d.operator_says("看定时")
    assert d.told()[-1] == "现在没有待发的定时消息。" and d.client.calls == []
    ask(d)
    d.operator_says("执行 5001")
    calls = len(d.client.calls)
    d.operator_says("看定时")
    listing = d.told()[-1]
    assert listing.startswith("待发的定时消息 1 条") and f"#1 定时 01-16 14:30 → 群「小美合作测试群」：{WORDS}" in listing
    d.operator_says("取消定时 2")
    assert d.told()[-1].startswith("没有待发的定时 #2") and rows(d)[0]["state"] == S.PENDING
    d.operator_says("取消定时 1")
    assert d.told()[-1] == "已取消定时 #1（原定 01-16 14:30 发到群「小美合作测试群」）：不会发了。"
    assert rows(d)[0]["state"] == S.CANCELLED and rows(d)[0]["reason"] == "店主取消了"
    d.operator_says("取消定时#1")
    assert d.told()[-1].startswith("没有待发的定时 #1")
    d.operator_says("看定时")
    assert d.told()[-1] == "现在没有待发的定时消息。"
    d.clock.t = local(16, 14, 31)
    d.step()
    d.step(600)
    assert d.relay.sends_to(GROUP) == [] and len(d.client.calls) == calls      # (taken back: never sent; the commands are code's)


def test_a_hand_reply_pauses_even_an_operator_scheduled_send_at_delivery(d):
    ask(d, chat=HER, text=OK_TEXT)
    d.operator_says("执行 5001")
    told = len(d.told())
    d.relay.event(HER, "me", at=int(d.clock()) + 5)
    d.step()
    assert rows(d)[0]["state"] == S.PENDING and len(d.told()) == told          # (his own appointment: not ours to drop)
    d.clock.t = local(16, 14, 31)
    d.step()
    assert not d.relay.sends_to(HER) and rows(d)[0]["state"] == S.FAILED and "重新预览" in d.told()[-1]


def test_a_scheduled_send_at_night_goes_at_its_time_the_quiet_hours_hold_only_what_code_sends_by_itself(d):
    ask(d, chat=HER, text=OK_TEXT, when="2027-01-16 23:30")
    assert "注意：这个时间在静默时段里" in d.told()[0]
    d.operator_says("执行 5001")
    d.clock.t = local(16, 23, 31)
    d.step()
    assert d.relay.sends_to(HER) == [OK_TEXT] and rows(d)[0]["state"] == S.SENT


def test_a_row_found_long_after_its_time_is_not_sent(d):
    ask(d)
    d.operator_says("执行 5001")
    assert autonomy_of(d.settings)["schedule_late_minutes"] == 180
    d.clock.t = local(16, 17, 45)                                    # (the door did not run for three hours and more)
    d.step()
    assert d.relay.sends_to(GROUP) == [] and rows(d)[0]["state"] == S.FAILED
    assert d.told()[-1].startswith("【定时没发】给群「小美合作测试群」的定时 #1已经过了 195 分钟") and "没有再发" in d.told()[-1]
    d.step(600)
    assert d.relay.sends_to(GROUP) == []


def test_a_row_a_little_late_still_goes(d):
    ask(d)
    d.operator_says("执行 5001")
    d.clock.t = local(16, 16, 0)                                     # (90 minutes late: inside the allowance)
    d.step()
    assert d.relay.sends_to(GROUP) == [WORDS]


def test_a_chat_that_was_renamed_or_a_send_the_bot_refused_is_told_and_never_repeated(d):
    ask(d)
    d.operator_says("执行 5001")
    ask(d, chat=HER, text=OK_TEXT, when="2027-01-16 14:40")
    d.operator_says("执行 5002")
    d.relay.chats[GROUP]["name"] = "另一个测试群"
    d.relay.outcomes += ["failed:窗口没找到"]
    d.clock.t = local(16, 14, 41)
    d.step()
    states = {r["id"]: (r["state"], r["reason"]) for r in rows(d)}
    assert states[1] == (S.FAILED, "聊天改名了") and states[2][0] == S.FAILED
    told = "\n".join(d.told()[-2:])
    assert "【定时没发】给群「小美合作测试群」的定时 #1没有发：这个聊天改名了" in told
    assert "【定时没发】给私聊「小美测试」的定时 #2没有发出去，什么都没发" in told
    d.step(600)
    assert d.relay.sends_to(GROUP) == [] and d.relay.sends_to(HER) == []


def test_target_refusal_is_terminal_and_names_the_scheduled_chat(d):
    ask(d, chat=HER, text=OK_TEXT)
    d.operator_says("执行 5001")
    d.relay.outcomes += ["failed:WRONG_CHAT: untrusted"]
    d.clock.t = local(16, 14, 31)
    d.step()
    assert rows(d)[0]["state"] == S.FAILED
    notice = d.told()[-1]
    assert all(word in notice for word in ("小美测试", "已拦截", "未发任何", "备注", "手动发"))
    assert "untrusted" not in notice
    d.step(600)
    assert not d.relay.sends_to(HER) and len([s for s in d.told() if "已拦截" in s]) == 1


def test_a_row_the_process_died_on_is_told_at_start_and_is_not_sent_again(d):
    ask(d)
    d.operator_says("执行 5001")
    assert d.w.sched.claim(1)                                        # (the poller had claimed it, then the process stopped)
    told = len(d.told())
    d.clock.t = local(16, 14, 31)
    d.restart()
    d.step()
    said = d.told()[told:]
    assert len(said) == 1 and said[0].startswith("【定时没确认】") and "#1" in said[0] and "我不会再发" in said[0]
    assert rows(d)[0]["state"] == S.FAILED and rows(d)[0]["reason"] == S.STOPPED_WHY
    d.step(600)
    assert d.relay.sends_to(GROUP) == []


def test_an_approval_that_comes_after_the_time_schedules_nothing(d):
    ask(d, when="2027-01-16 10:05")
    d.clock.t = local(16, 10, 6)
    d.operator_says("执行 5001")
    assert "定的时间（01-16 10:05）已经过了" in d.told()[-1] and d.item()["state"] == "stale"
    assert rows(d) == [] and d.relay.sends_to(GROUP) == []


def test_a_scheduled_send_does_not_void_and_is_not_voided_by_the_ordinary_replies_of_that_chat(d):
    ask(d, chat=HER, text="老师，明天下午两点开播哦")
    d.propose(HER, OK_TEXT, session="x9")                            # (an ordinary reply for the same chat waits too)
    d.operator_says("执行 5001")
    assert d.item(5002)["state"] == "proposed"                       # (putting a later send on the schedule answers nothing now)
    d.operator_says("执行 5002")
    assert d.relay.sends_to(HER) == [OK_TEXT] and rows(d)[0]["state"] == S.PENDING
    ask(d, chat=HER, text="老师，后天也有一场", when="2027-01-17 14:30")
    d.relay.event(HER, "me", at=int(d.clock()) + 5)                  # (a reply by hand voids the ordinary sends, not the appointment)
    d.step()
    assert d.item(5003)["state"] == "proposed"


def test_the_wait_of_the_poller_ends_when_the_next_row_is_due(d):
    ask(d, when="2027-01-16 10:03")
    d.operator_says("执行 5001")
    assert d.w.sched.next_at() == local(16, 10, 3)
    waits = [s for s in (d.w._wait(),) if s is not None]
    assert waits and 0 <= waits[0] <= local(16, 10, 3) - d.clock() + 1


# ── the invariants this stage must keep ──

def test_the_structure_stays_as_it_was(d):
    assert [m for m in dir(P.Proposals) if not m.startswith("_")] == ["card", "operator_line", "propose", "stale_sends", "waiting"]
    root = Path(watch.__file__).parent
    bad = re.compile(r"\.stale_sends\(|\.deliver\(|\.upload\(|\.operator_line\(|\bRelay\(|\.relay\(|\.kinds\b|\.send\(")
    for path in sorted((root / "tools").glob("*.py")):
        assert not bad.search(path.read_text(encoding="utf-8")), path.name

    def callers(pattern):
        return sorted(f.name for f in root.glob("*.py") if re.search(pattern, f.read_text(encoding="utf-8")))

    assert callers(r"\.stale_sends\(") == ["marking.py", "proposals.py", "watch.py"]
    assert callers(r"\.deliver\(") == ["outbox.py", "sendkind.py"]              # (a scheduled row goes through the outbox)
    assert callers(r"\bkind\.execute\(") == ["proposals.py"]
    source = Path(S.__file__).read_text(encoding="utf-8")
    assert "PRAGMA busy_timeout = 30000" in source and "PRAGMA journal_mode = WAL" in source and "threading.RLock()" in source
    assert set(d.proposals.kinds) == {"send"} and d.item is not None           # (a later send is the kind ``send``: no kind was added)
    assert not [name for name in vars(d.w) if name in ("levels", "decisions", "held_why")]   # (per-run state is the RunContext's)
    fields = {f.name for f in dataclasses.fields(watch.RunContext)}
    assert {"levels", "decisions", "held_why"} <= fields
