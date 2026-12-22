"""P9: the run metrics (``src/agent/metrics.py``) and where the WeChat door writes them.

* a line of ``metrics.jsonl`` is numbers, two booleans and three words out of closed lists: whatever a caller passes, no text
  gets in (no chat line, no chat name, no creator, no order number, no file name);
* writing is safe from many threads, private (0600), pruned by ``keep_days`` and never in the way of the door's work;
* what a day adds up to (``summarize``): the total, the mean steps, P50 / P95 by nearest rank, the closure rate
  ``auto_done / (auto_done + card)``, the share of the input read from the prompt cache;
* the door: a look at a chat / at a parcel / at a submission of the picking site and a turn of the operator's each leave ONE
  line, with how it ended; a line the operator's code answered leaves none; 「自动状态」 ends with today's figures.

The door is the one of tests/test_agent_autonomy.py (ten in the morning of an invented day).  All names, numbers of orders
and words are invented."""

import dataclasses
import json
import os
import re
import sys
import threading
import time
import types

import pytest

from agent_wechat_support import GROUP, HER
from test_agent_autonomy import DAY, NIGHT, AutoDoor, reply
from test_agent_loop import ScriptClient, rep
from test_agent_ships import ACCOUNT, Script, printed
from test_agent_watch import C
from test_agent_autonomy import OK_TEXT
from test_agent_watch_ships import baseline, out, poll, waiting

from src.agent import metrics as X
from src.agent import proposals as P
from src.agent import ships as ships_mod
from src.agent import watch
from src.agent.base import Registry
from src.agent.llm import ModelError
from src.agent.loop import Session
from src.agent.words import SCRUBBED

NOW = time.mktime((2027, 1, 16, 10, 0, 0, 0, 0, -1))
LINE = re.compile(
    r'\{"ts":\d{1,10}(\.\d{1,3})?,"source":"(operator|look|ships|sites)","steps":\d{1,9},"seconds":\d{1,6}(\.\d{1,2})?,'
    r'"tokens_in":\d{1,9},"tokens_out":\d{1,9},"cache_read":\d{1,9},"cache_write":\d{1,9},'
    r'"outcome":"(auto_done|card|noop|error|rate_requeued)","quiet_deferred":(true|false),"scrub_fallback":(true|false),'
    r'"concurrency_peak":\d{1,5},"settle_wait_sec":\d{1,6}(\.\d{1,2})?,"queue_wait_sec":\d{1,6}(\.\d{1,2})?,'
    r'"prefetch_sec":\d{1,6}(\.\d{1,2})?,"route":"(fast|deep|escalated)?"\}')


@pytest.fixture(autouse=True)
def _each_test_prunes_afresh(monkeypatch):
    monkeypatch.setattr(X, "_pruned", {})


def env(tmp_path, keep_days=14):
    home = tmp_path / "home" / "agent"
    home.mkdir(parents=True, exist_ok=True)
    return types.SimpleNamespace(agent_home=home, keep_days=keep_days)


def raw(settings):
    path = X.path_of(settings)
    return path.read_text(encoding="utf-8").splitlines() if path.is_file() else []


def rows(settings):
    return [json.loads(line) for line in raw(settings)]


def row(outcome="noop", source="look", ts=NOW, **more):
    return {"ts": ts, "source": source, "outcome": outcome, "steps": 1, "seconds": 1.0, "tokens_in": 0, "tokens_out": 0,
            "cache_read": 0, "cache_write": 0, "quiet_deferred": False, "scrub_fallback": False, "concurrency_peak": 1,
            "settle_wait_sec": 0.0, "queue_wait_sec": 0.0, "prefetch_sec": 0.0, "route": "", **more}


# ── one line ──

def test_a_line_has_exactly_the_fields_and_the_file_is_private(tmp_path):
    s = env(tmp_path)
    written = X.record(s, "look", "auto_done", steps=3, seconds=12.3456, tokens_in=1200, tokens_out=80, cache_read=900,
                       cache_write=40, quiet_deferred=True, scrub_fallback=False, concurrency_peak=2, now=NOW + 0.12345)
    assert written == {"ts": round(NOW + 0.12345, 3), "source": "look", "steps": 3, "seconds": 12.35, "tokens_in": 1200,
                       "tokens_out": 80, "cache_read": 900, "cache_write": 40, "outcome": "auto_done", "quiet_deferred": True,
                       "scrub_fallback": False, "concurrency_peak": 2, "settle_wait_sec": 0.0, "queue_wait_sec": 0.0,
                       "prefetch_sec": 0.0, "route": ""}
    assert tuple(written) == X.FIELDS and rows(s) == [written] and LINE.fullmatch(raw(s)[0])
    assert X.read(s) == [written]
    if sys.platform != "win32":
        assert X.path_of(s).stat().st_mode & 0o777 == 0o600
    os.chmod(str(X.path_of(s)), 0o644)                                             # (somebody opened it up: the next line closes it again)
    X.record(s, "operator", "noop", now=NOW + 1)
    if sys.platform != "win32":
        assert X.path_of(s).stat().st_mode & 0o777 == 0o600
    assert len(raw(s)) == 2 and all(LINE.fullmatch(line) for line in raw(s))


def test_the_sources_and_outcomes_are_closed_lists(tmp_path):
    s = env(tmp_path)
    assert X.SOURCES == ("operator", "look", "ships", "sites")
    assert X.OUTCOMES == ("auto_done", "card", "noop", "error", "rate_requeued")
    for source in X.SOURCES:
        for outcome in X.OUTCOMES:
            assert X.record(s, source, outcome, now=NOW)["outcome"] == outcome
    for source, outcome in (("小美测试", "noop"), ("look ", "noop"), ("LOOK", "noop"), (None, "noop"), (7, "noop"), (["look"], "noop"),
                            ("look", "好的老师，样品已安排"), ("look", "done"), ("look", None), ("look", True), ("look", "")):
        assert X.record(s, source, outcome, now=NOW) is None
    assert len(raw(s)) == 20


@pytest.mark.parametrize("smuggled", ["小美测试", "好的老师，样品已安排", "YP2612090000001", "demo_01", "138" + "0" * 8, "对图单.png",
                                      "wxid_demo@chatroom", "12", b"12", ["12"], {"n": 12}, None, object()])
def test_text_in_a_number_s_place_is_never_written_nor_parsed(tmp_path, smuggled):
    s = env(tmp_path)
    written = X.record(s, "look", "card", steps=smuggled, seconds=smuggled, tokens_in=smuggled, tokens_out=smuggled,
                       cache_read=smuggled, cache_write=smuggled, quiet_deferred=smuggled, scrub_fallback=smuggled,
                       concurrency_peak=smuggled, now=NOW)
    assert written == row("card", steps=0, seconds=0.0) and LINE.fullmatch(raw(s)[0])
    assert X.record(s, "look", "card", now=smuggled if not isinstance(smuggled, type(None)) else "now") is None     # (a time that is no number: no line)
    assert len(raw(s)) == 1


def test_numbers_are_kept_inside_their_bounds(tmp_path):
    s = env(tmp_path)
    phone_like = int("138" + "0" * 8)
    big = X.record(s, "ships", "noop", steps=phone_like, seconds=1e12, tokens_in=phone_like, tokens_out=float("inf"),
                   cache_read=float("nan"), cache_write=-5, concurrency_peak=phone_like, now=NOW)
    assert big["steps"] == big["tokens_in"] == X.COUNT_MAX == 999_999_999                # (nine digits: never a phone number)
    assert big["tokens_out"] == 0 and big["cache_read"] == 0 and big["cache_write"] == 0
    assert big["seconds"] == X.SECONDS_MAX and big["concurrency_peak"] == X.PEAK_MAX
    small = X.record(s, "ships", "noop", steps=True, seconds=-3, concurrency_peak=0, quiet_deferred=1, scrub_fallback="true", now=NOW)
    assert small["steps"] == 0 and small["seconds"] == 0.0 and small["concurrency_peak"] == 1
    assert small["quiet_deferred"] is False and small["scrub_fallback"] is False        # (only a real True is a yes)
    assert all(LINE.fullmatch(line) for line in raw(s))
    for bad in (0, -1, float("nan"), float("inf"), True):
        assert X.record(s, "ships", "noop", now=bad) is None


def test_record_takes_no_field_of_its_own_making():
    with pytest.raises(TypeError):
        X.record(types.SimpleNamespace(agent_home="x"), "look", "noop", chat="小美测试")
    with pytest.raises(TypeError):
        X.record(types.SimpleNamespace(agent_home="x"), "look", "noop", 3)             # (every figure by its name)
    meter = X.Meter("look")
    for name in ("chat", "text", "name", "order_no", "file", "ref"):
        with pytest.raises(AttributeError):
            setattr(meter, name, "小美测试")                                             # (the slots are all there is)


# ── never in the way ──

def test_a_write_that_cannot_be_made_is_swallowed(tmp_path, monkeypatch):
    assert X.record(types.SimpleNamespace(), "look", "noop") is None                     # (a settings object without a home)
    assert X.record(None, "look", "noop") is None and X.record(types.SimpleNamespace(agent_home=""), "look", "noop") is None
    assert X.read(None) == [] and X.prune(None) == 0 and X.summarize_day(None)["total"] == 0

    blocked = tmp_path / "file"
    blocked.write_text("x", encoding="utf-8")
    s = types.SimpleNamespace(agent_home=blocked, keep_days=14)                           # (the home is a FILE: nothing can be made in it)
    assert X.record(s, "look", "noop", now=NOW) is None and X.read(s) == [] and X.prune(s, NOW) == 0

    s = env(tmp_path)
    X.path_of(s).mkdir()                                                                  # (the file's place is taken by a folder)
    assert X.record(s, "look", "noop", now=NOW) is None and X.read(s) == [] and X.summarize_recent(s, now=NOW)["total"] == 0

    s = env(tmp_path / "full")

    def full_disk(fd, data):
        raise OSError(28, "No space left on device")

    with monkeypatch.context() as patched:
        patched.setattr(X.os, "write", full_disk)
        assert X.record(s, "look", "noop", now=NOW) is None
    assert X.record(s, "look", "noop", now=NOW) is not None and len(raw(s)) == 1         # (and the next one is written as ever)


def test_broken_and_foreign_lines_are_skipped_and_read_back_through_the_same_filter(tmp_path):
    s = env(tmp_path)
    X.record(s, "look", "card", steps=2, now=NOW)
    with open(str(X.path_of(s)), "a", encoding="utf-8") as f:
        f.write("这不是 JSON\n")
        f.write('{"ts": 1}\n')
        f.write("[1, 2]\n\n")
        f.write(json.dumps({**row("noop", ts=NOW + 5), "chat": "小美测试", "text": "好的老师", "steps": "7"}, ensure_ascii=False) + "\n")
        f.write('{"ts": %r, "source": "look", "outcome": "noop"' % NOW)                # (a line cut off in the middle)
    got = X.read(s)
    assert [r["outcome"] for r in got] == ["card", "noop"] and all(tuple(r) == X.FIELDS for r in got)
    assert got[1]["steps"] == 0                                                           # (a string is not a count)
    assert X.summarize_day(s, NOW)["total"] == 2
    assert X.prune(s, NOW) == 5                                                           # (4 lines that are not ours + 1 cleaned)
    assert len(raw(s)) == 2 and all(LINE.fullmatch(line) for line in raw(s))
    assert "小美测试" not in X.path_of(s).read_text(encoding="utf-8")
    assert X.prune(s, NOW) == 0


# ── many threads ──

def test_many_threads_write_whole_lines_and_lose_none(tmp_path, monkeypatch):
    s = env(tmp_path)
    monkeypatch.setattr(X, "PRUNE_EVERY_SEC", 0.0)                                       # (the worst case: every write also looks for old lines)
    X.record(s, "look", "noop", now=NOW - 30 * 86400)                                    # (one old line for them to fight over)
    threads, per, start = 12, 60, threading.Barrier(12)
    failed = []

    def work(n):
        start.wait()
        for i in range(per):
            if X.record(s, X.SOURCES[n % 4], X.OUTCOMES[i % 5], steps=n, tokens_in=i, seconds=0.5, concurrency_peak=n + 1,
                        now=NOW + n * 100 + i) is None:
                failed.append((n, i))
            if i % 20 == 0:
                X.read(s)
                X.summarize_day(s, NOW)

    pool = [threading.Thread(target=work, args=(n,)) for n in range(threads)]
    for t in pool:
        t.start()
    for t in pool:
        t.join(30)
    assert not failed and not any(t.is_alive() for t in pool)
    lines = raw(s)
    assert len(lines) == threads * per and all(LINE.fullmatch(line) for line in lines)   # (the old one went; every new one is whole)
    seen = sorted((r["steps"], r["tokens_in"]) for r in rows(s))
    assert seen == sorted((n, i) for n in range(threads) for i in range(per))
    assert not [p for p in X.path_of(s).parent.iterdir() if p.name != X.FILE]             # (no temporary file is left behind)


def test_the_gauge_gives_each_session_the_most_that_ran_beside_it():
    g = X.Gauge()
    a = g.enter()
    b = g.enter()
    assert g.active() == 2 and g.leave(b) == 2
    c = g.enter()
    d = g.enter()
    assert g.leave(a) == 3 and g.leave(c) == 3 and g.leave(d) == 3                        # (a saw b, then c and d: three at once)
    assert g.active() == 0 and g.leave(a) == 1 and g.leave(999) == 1                      # (left twice / never entered: one, no error)
    alone = g.enter()
    assert g.leave(alone) == 1


def test_a_meter_writes_one_line_only_when_a_session_ran(tmp_path):
    s, g = env(tmp_path), X.Gauge()
    clock = iter([100.0, 104.25])
    idle = X.Meter("look", g)
    assert idle.close(s, NOW) is None and raw(s) == [] and g.active() == 0                # (no model call: no line)
    m = X.Meter("sites", g, lambda: next(clock))
    m.took({"steps": 2, "tokens_in": 10, "tokens_out": 4, "cache_read": 6, "cache_write": 1, "text": "小美测试"})
    m.outcome, m.scrub_fallback = X.CARD, True
    written = m.close(s, NOW)
    assert written == row("card", "sites", steps=2, seconds=4.25, tokens_in=10, tokens_out=4, cache_read=6, cache_write=1,
                          scrub_fallback=True)
    assert m.close(s, NOW) is None and len(raw(s)) == 1 and g.active() == 0               # (closed twice: one line)
    broken = X.Meter("look", g, lambda: 1 / 0)                                            # (a clock that fails: 0 seconds, still a line)
    broken.took("not a dict")
    assert broken.close(s, NOW) == row("noop", steps=0, seconds=0.0)


# ── keep_days ──

def test_lines_older_than_keep_days_are_dropped(tmp_path):
    s = env(tmp_path, keep_days=3)
    for age in (10, 4, 3.01, 2.99, 1, 0):
        X.record(s, "look", "noop", steps=int(age * 100), now=NOW - age * 86400)
    assert len(raw(s)) == 6                                                               # (written oldest first: nothing was old yet)
    assert X.prune(s, NOW) == 3
    assert [r["steps"] for r in rows(s)] == [299, 100, 0] and all(LINE.fullmatch(line) for line in raw(s))
    if sys.platform != "win32":
        assert X.path_of(s).stat().st_mode & 0o777 == 0o600                               # (the rewritten file is as private)
    assert X.prune(s, NOW) == 0
    s.keep_days = 1
    assert X.prune(s, NOW) == 1 and [r["steps"] for r in rows(s)] == [100, 0]             # (exactly a day old: kept)
    for odd in (0, -2, "3", None, True, 2.5):                                             # (no usable setting: the default 14 days)
        s.keep_days = odd
        assert X.prune(s, NOW + 13 * 86400) == 0
    assert X.prune(s, NOW + 15 * 86400) == 2 and raw(s) == []


def test_a_write_prunes_by_itself_at_most_once_an_hour(tmp_path, monkeypatch):
    s = env(tmp_path, keep_days=2)
    X.record(s, "look", "noop", steps=1, now=NOW - 5 * 86400)
    X.record(s, "look", "noop", steps=2, now=NOW - 86400)
    scans, real = [], X._prune
    monkeypatch.setattr(X, "_prune", lambda path, cutoff: scans.append(cutoff) or real(path, cutoff))
    X.record(s, "look", "noop", steps=3, now=NOW)
    assert scans == [] and len(raw(s)) == 3                                               # (looked through moments ago: not again)
    key = str(X.path_of(s))
    X._pruned[key] -= X.PRUNE_EVERY_SEC + 1                                               # (an hour on)
    X.record(s, "look", "noop", steps=4, now=NOW)
    assert scans == [NOW - 2 * 86400] and [r["steps"] for r in rows(s)] == [2, 3, 4]      # (the old line went with this write)
    X.record(s, "look", "noop", steps=5, now=NOW)
    assert len(scans) == 1
    monkeypatch.setattr(X, "_prune", lambda path, cutoff: 1 / 0)                         # (a pruning that fails does not cost the line)
    X._pruned[key] -= X.PRUNE_EVERY_SEC + 1
    assert X.record(s, "look", "noop", steps=6, now=NOW) is not None and [r["steps"] for r in rows(s)] == [2, 3, 4, 5, 6]


# ── what they add up to ──

def test_percentiles_are_nearest_rank():
    assert X.percentile([], 50) is None
    assert X.percentile([7], 50) == 7 and X.percentile([7], 95) == 7
    assert X.percentile([4, 1, 3, 2], 50) == 2 and X.percentile([4, 1, 3, 2], 95) == 4
    assert X.percentile([1, 2, 3, 4, 5], 50) == 3
    twenty = list(range(1, 21))
    assert X.percentile(twenty, 50) == 10 and X.percentile(twenty, 95) == 19 and X.percentile(twenty, 100) == 20
    hundred = [n / 10 for n in range(1, 101)]
    assert X.percentile(hundred, 50) == 5.0 and X.percentile(hundred, 95) == 9.5 and X.percentile(hundred, 0) == 0.1


def test_the_summary_counts_as_the_module_says():
    lines = [row("auto_done", steps=2, seconds=4.0, tokens_in=1000, tokens_out=50, cache_read=800, cache_write=10),
             row("auto_done", steps=4, seconds=6.0, tokens_in=1000, tokens_out=50, cache_read=700, quiet_deferred=True),
             row("auto_done", "ships", steps=3, seconds=5.0, tokens_in=500, cache_read=0, quiet_deferred=True),
             row("card", steps=6, seconds=30.0, tokens_in=2000, tokens_out=100, cache_read=1500, concurrency_peak=3),
             row("noop", steps=1, seconds=1.0, tokens_in=300, scrub_fallback=True),
             row("noop", "operator", steps=1, seconds=2.0, tokens_in=200),
             row("error", "sites", steps=0, seconds=0.5),
             row("rate_requeued", steps=0, seconds=40.0, tokens_in=1000, cache_read=1000, concurrency_peak=4),
             row("rate_requeued", steps=1, seconds=50.0)]
    got = X.summarize(lines)
    assert got["total"] == 7 and got["rate_requeued"] == 2                               # (a look that was put back is counted when it is made again)
    assert got["sources"] == {"operator": 1, "look": 4, "ships": 1, "sites": 1}
    assert got["outcomes"] == {"auto_done": 3, "card": 1, "noop": 2, "error": 1, "rate_requeued": 2}
    assert got["avg_steps"] == round(17 / 7, 2) == 2.43
    assert got["p50_seconds"] == 4.0 and got["p95_seconds"] == 30.0                      # (of 0.5 1 2 4 5 6 30: the 4th and the 7th)
    assert got["auto_done"] == 3 and got["cards"] == 1 and got["auto_rate"] == 0.75      # (3 / (3 + 1): noop and error are not in it)
    assert got["tokens_in"] == 6000 and got["cache_read"] == 4000 and got["cache_hit"] == round(4000 / 6000, 4)
    assert got["tokens_out"] == 200 and got["cache_write"] == 10
    assert got["concurrency_peak"] == 4 and got["quiet_deferred"] == 2 and got["scrub_fallback"] == 1 and got["errors"] == 1

    nothing = X.summarize([])
    assert nothing["total"] == 0 and nothing["avg_steps"] is None and nothing["p50_seconds"] is None and nothing["p95_seconds"] is None
    assert nothing["auto_rate"] is None and nothing["cache_hit"] is None and nothing["concurrency_peak"] == 0
    only_noop = X.summarize([row("noop"), row("error")])
    assert only_noop["auto_rate"] is None and only_noop["cache_hit"] is None             # (nothing to close, no token counted)
    assert X.summarize([row("card"), row("card")])["auto_rate"] == 0.0
    assert X.summarize([row("auto_done")])["auto_rate"] == 1.0
    assert X.summarize([row("noop", tokens_in=10, cache_read=99)])["cache_hit"] == 1.0   # (never more than all of it)
    assert X.summarize([row("noop"), {"chat": "小美测试"}, "x", None, row("noop", source="群")])["total"] == 1


def test_a_day_is_the_local_calendar_day_and_recent_is_a_number_of_hours(tmp_path):
    s = env(tmp_path, keep_days=30)
    midnight = time.mktime((2027, 1, 16, 0, 0, 0, 0, 0, -1))
    for ts, steps in ((midnight - 1, 1), (midnight, 2), (NOW, 3), (midnight + 86400 - 1, 4), (midnight + 86400, 5)):
        X.record(s, "look", "noop", steps=steps, now=ts)
    assert X.day_bounds(NOW) == (midnight, midnight + 86400)
    today = X.summarize_day(s, NOW)
    assert today["total"] == 3 and today["avg_steps"] == 3.0                             # (00:00:00 is today, the next 00:00:00 is not)
    assert X.summarize_day(s, midnight - 1)["total"] == 1 and X.summarize_day(s, NOW + 86400)["total"] == 1
    assert X.summarize_recent(s, 24, NOW)["total"] == 5 and X.summarize_recent(s, 24, NOW)["avg_steps"] == 3.0
    assert X.summarize_recent(s, 1, NOW)["total"] == 3                                   # (from 09:00 on: 10:00 and the two later ones)
    assert X.summarize_recent(s, 0, NOW + 86400 * 3)["total"] == 0
    assert X.summarize_recent(s, "一天", NOW)["total"] == 3                              # (no number of hours: from now on only)
    assert X.summarize_day(s, "今天")["total"] == 0                                      # (no time: nothing, and no error)


def test_the_status_line_says_the_seven_figures():
    summary = X.summarize([row("auto_done", steps=2, seconds=4.04, tokens_in=1000, cache_read=625, quiet_deferred=True),
                           row("auto_done", steps=3, seconds=8.4, tokens_in=1000, cache_read=625),
                           row("auto_done", steps=3, seconds=9.0),
                           row("card", steps=5, seconds=20.0)])
    assert X.status_line(summary, 3) == "今日指标：处理 4 次｜均 3.2 步｜P50 8.4 秒｜自动闭环 75%｜缓存命中 62%｜静默顺延 1 次｜待发定时 3 条"
    assert X.status_line(X.summarize([])) == "今日指标：处理 0 次｜均 — 步｜P50 — 秒｜自动闭环 —｜缓存命中 —｜静默顺延 0 次｜待发定时 0 条"
    assert X.status_line(X.summarize([row("noop")]), "小美测试").endswith("｜待发定时 0 条")   # (a count is a count)


# ── the session's own counters ──

def used(reply_, **usage):
    return dataclasses.replace(reply_, usage=usage)


def test_a_session_counts_the_round_trips_and_tokens_of_its_last_turn(tmp_path):
    from test_agent_reads import make_settings
    settings = make_settings(tmp_path)
    registry = Registry()
    client = ScriptClient(used(rep("第一句"), **{"in": 100, "out": 5, "cache_write": 90}),
                          used(rep("第二句"), **{"in": 120, "out": 7, "cache_read": 90}),
                          used(rep("第三句"), **{"in": "many", "out": None}),
                          ModelError("rate", "限流了", status=429))
    session = Session(settings, registry, client, say=lambda text: None)
    assert session.stats == {"steps": 0, "tokens_in": 0, "tokens_out": 0, "cache_read": 0, "cache_write": 0}
    session.turn("你好")
    assert session.stats == {"steps": 1, "tokens_in": 100, "tokens_out": 5, "cache_read": 0, "cache_write": 90}
    session.turn("再说")
    assert session.stats == {"steps": 1, "tokens_in": 120, "tokens_out": 7, "cache_read": 90, "cache_write": 0}   # (this turn's own)
    session.turn("第三次")
    assert session.stats == {"steps": 1, "tokens_in": 0, "tokens_out": 0, "cache_read": 0, "cache_write": 0}      # (a usage that is no number)
    with pytest.raises(ModelError):
        session.turn("第四次")
    assert session.stats["steps"] == 0                                                    # (a request that got no answer is no round trip)


# ── the door ──

@pytest.fixture
def d(tmp_path, monkeypatch):
    door = AutoDoor(tmp_path, monkeypatch)
    yield door
    door.stop()


def lines(d):
    return rows(d.settings)


def slow(d, seconds):
    """Every answer of the model takes ``seconds`` of the door's clock."""
    real = d.client.chat

    def chat(*a, **kw):
        d.clock.advance(seconds)
        return real(*a, **kw)

    d.client.chat = chat


def test_a_look_that_does_nothing_leaves_one_line_of_numbers(d):
    slow(d, 2.5)
    d.client.replies += [used(rep("", ("chat_read", {"target": HER})), **{"in": 1000, "out": 20, "cache_write": 900}),
                         used(rep("不用做什么"), **{"in": 1100, "out": 8, "cache_read": 900})]
    d.now_look()
    assert lines(d) == [{"ts": d.clock(), "source": "look", "steps": 2, "seconds": 5.0, "tokens_in": 2100, "tokens_out": 28,
                         "cache_read": 900, "cache_write": 900, "outcome": "noop", "quiet_deferred": False,
                         "scrub_fallback": False, "concurrency_peak": 1,
                         "settle_wait_sec": 5.0, "queue_wait_sec": 20.0, "prefetch_sec": 0.0, "route": "deep"}]
    # (P10: her one line waited out the private chat's 5 quiet seconds; the door's next step came 25 seconds after it, so
    # the look started 20 seconds after it was due; the fake clock does not move while the chats are read beforehand)
    assert LINE.fullmatch(raw(d.settings)[0])
    if sys.platform != "win32":
        assert X.path_of(d.settings).stat().st_mode & 0o777 == 0o600


def test_a_card_an_automatic_closure_and_a_deferred_reply_are_told_apart(d):
    reply(d)
    d.now_look()                                                                          # (semi, the switch off: a card)
    assert [(r["source"], r["outcome"], r["steps"]) for r in lines(d)] == [("look", "card", 2)]
    d.operator_says("执行 5001")                                                          # (code's own answer: no session, no line)
    d.operator_says("托管模式 全自动")
    d.operator_says("回执实时")
    assert len(lines(d)) == 1 and d.relay.sends_to(HER) == [OK_TEXT]
    reply(d, text="收到啦老师")
    d.now_look()
    assert [(r["outcome"], r["quiet_deferred"]) for r in lines(d)] == [("card", False), ("auto_done", False)]
    d.client.replies += [rep("", ("propose_wechat_send", {"chat": HER, "text": "老师，这款可以给您降价", "auto_ok": True})), rep("列好了")]
    d.now_look()                                                                          # (full, but a word that is his to judge: a card)
    assert lines(d)[-1]["outcome"] == "card" and d.auto()["stats"]["cards"] == 2 and d.auto()["stats"]["done"] == 1
    d.at(NIGHT)
    reply(d, text="好的老师，我问一下")
    d.now_look()
    assert d.schedule()[0]["state"] == "pending"
    last = lines(d)[-1]
    assert (last["outcome"], last["quiet_deferred"], last["source"]) == ("auto_done", True, "look")
    today = X.summarize_day(d.settings, d.clock())
    assert today["total"] == 4 and today["auto_rate"] == 0.5 and today["quiet_deferred"] == 1 and today["avg_steps"] == 2.0


def test_a_failed_look_and_a_rate_limited_one(d):
    d.w._rate_rand = lambda low, high: low
    d.client.replies += [ModelError("rate", "限流了", status=429), rep("不用做什么")]
    d.now_look()
    assert [(r["outcome"], r["steps"]) for r in lines(d)] == [("rate_requeued", 0)] and d.told() == []
    d.step(61)                                                                            # (it comes back by itself)
    assert [(r["outcome"], r["steps"]) for r in lines(d)] == [("rate_requeued", 0), ("noop", 1)]
    d.client.replies += [rep("", ("chat_read", {"target": HER})), ModelError("network", "连不上模型")]
    d.now_look()
    assert [(r["outcome"], r["steps"]) for r in lines(d)][2:] == [("error", 1)]           # (one round trip was made before it failed)
    assert any("出错了（连不上模型）" in t for t in d.told())
    today = X.summarize_day(d.settings, d.clock())
    assert today["total"] == 2 and today["rate_requeued"] == 1 and today["errors"] == 1 and today["auto_rate"] is None


def test_a_line_scrubbed_quietly_out_of_a_summary_is_counted_too(d):
    d.propose(GROUP, text="旧的一条（别的聊天）", session="old")                          # #5001 waits
    d.client.replies += [rep("", ("propose_wechat_send", {"chat": HER, "text": OK_TEXT})),
                         rep("都列好了，等你看一下。\n回「执行 5001」就行")]
    d.now_look()
    card, = d.told()                                                                      # (P12 compact: the summary is kept, not
    assert card.startswith(C + "确认卡 #5002")                                             #  sent; its card line is counted all the same)
    assert [(r["outcome"], r["scrub_fallback"]) for r in lines(d)] == [("card", True)]
    d.settings.card_style = "verbose"
    d.client.replies += [rep("", ("propose_wechat_send", {"chat": HER, "text": OK_TEXT + "～"})),
                         rep("都列好了，等你看一下。\n回「执行 5001」就行")]
    d.now_look()
    card, summary = d.told()[-2:]                                                         # (P11: the words stay, the line goes)
    assert card.startswith(C + "确认卡 #5003") and summary.endswith("\n都列好了，等你看一下。") and SCRUBBED not in summary
    assert [(r["outcome"], r["scrub_fallback"]) for r in lines(d)] == [("card", True), ("card", True)]


def test_words_that_were_scrubbed_away_whole_are_counted(d):
    d.propose(GROUP, text="旧的一条（别的聊天）", session="old")                          # #5001 waits
    d.client.replies += [rep("", ("propose_wechat_send", {"chat": HER, "text": OK_TEXT})), rep("回「执行 5001」就行")]
    d.now_look()
    card, = d.told()                                                                      # (the card alone: the summary was all scrub)
    assert card.startswith(C + "确认卡 #5002")
    assert [(r["outcome"], r["scrub_fallback"]) for r in lines(d)] == [("card", True)]
    d.client.replies += [rep("", ("propose_wechat_send", {"chat": HER, "text": OK_TEXT + "～"})), rep("都列好了，等你看")]
    d.now_look()
    assert lines(d)[-1]["scrub_fallback"] is False and SCRUBBED not in d.told()[-1]
    d.client.replies += [rep("回「执行 5001」")]
    d.operator_says("现在有什么要我看的")                                                # (his own turn: code lists the open cards instead)
    assert d.told()[-1].startswith("当前待确认的卡（新到旧）：")
    assert [(r["source"], r["outcome"], r["scrub_fallback"]) for r in lines(d)][-1:] == [("operator", "noop", True)]
    assert X.summarize_day(d.settings, d.clock())["scrub_fallback"] == 2


def test_the_operators_turn_leaves_a_line_and_his_command_lines_leave_none(d):
    slow(d, 1.5)
    d.client.replies += [rep("今天没有要你看的")]
    d.operator_says("今天怎么样")
    assert lines(d) == [row("noop", "operator", ts=d.clock(), steps=1, seconds=1.5, tokens_in=3, tokens_out=4)]
    for words in ("自动状态", "托管模式 全自动", "静默状态", "看定时", "回执实时", "托管状态"):
        d.operator_says(words)
    assert len(lines(d)) == 1 and len(d.client.calls) == 1
    d.client.replies += [rep("", ("propose_wechat_send", {"chat": HER, "text": OK_TEXT})), rep("列好了")]
    d.operator_says("给小美测试回一句")
    assert [(r["source"], r["outcome"], r["steps"]) for r in lines(d)][1:] == [("operator", "card", 2)]
    d.operator_says("执行 5001")
    assert len(lines(d)) == 2 and d.relay.sends_to(HER) == [OK_TEXT]                      # (the approval is code's: no line)
    d.client.replies += [ModelError("timeout", "模型太久没回")]
    d.operator_says("再看看")
    assert [(r["outcome"], r["steps"]) for r in lines(d)][2:] == [("error", 0)] and d.told()[-1] == "没有答上来：模型太久没回"


def test_a_parcel_s_look_and_a_submission_s_look_have_their_own_source(tmp_path, monkeypatch):
    door = AutoDoor(tmp_path, monkeypatch, ships=None)
    door.settings.ships_fast_path = False                    # (P10: a parcel without a file would be code's alone, and code's own
    try:                                                     # answer is no session and no line: tests/test_agent_p10_ships_fast.py)
        door.script = Script(printed())
        door.w = door.watcher(ships=ships_mod.Ships(door.settings, run=door.script, clock=door.clock))
        door.w.start()
        baseline(door, waiting())
        door.client.replies += [rep("不用做什么")]
        poll(door, out())
        assert [(r["source"], r["outcome"], r["steps"]) for r in lines(door)] == [("ships", "noop", 1)]

        acked = []
        door.w.sitesubs = types.SimpleNamespace(ack=acked.append)
        sub = {"id": 9, "kind": "personal", "platform": "dy", "account": ACCOUNT, "receiver": {"name": "虚构昵称", "phone": "〈手机1〉"},
               "items": [], "_map": {}}
        door.client.replies += [rep("", ("propose_wechat_send", {"chat": HER, "text": OK_TEXT})), rep("列好了")]
        door.w._site_look(sub)
        assert acked == [sub]
        assert [(r["source"], r["outcome"], r["steps"]) for r in lines(door)][1:] == [("sites", "card", 2)]
        door.w._site_look({"id": "坏的", "items": "不是列表"})                             # (a submission code cannot read: no session, no line)
        assert len(lines(door)) == 2
        assert X.summarize_day(door.settings, door.clock())["sources"] == {"operator": 0, "look": 0, "ships": 1, "sites": 1}
    finally:
        door.stop()


def test_sessions_in_flight_at_once_are_the_concurrency_peak(d):
    inside, release = threading.Barrier(3), threading.Event()

    def unit(source):
        with d.w._using_run(watch.RunContext()), d.w._metered(source) as meter:
            meter.took({"steps": 1})
            inside.wait(10)
            release.wait(10)

    pool = [threading.Thread(target=unit, args=(source,)) for source in ("look", "ships")]
    for t in pool:
        t.start()
    inside.wait(10)                                                                       # (both are in)
    assert d.w._gauge.active() == 2
    release.set()
    for t in pool:
        t.join(10)
    assert sorted((r["source"], r["concurrency_peak"]) for r in lines(d)) == [("look", 2), ("ships", 2)]
    d.client.replies += [rep("不用做什么")]
    d.now_look()
    assert lines(d)[-1]["concurrency_peak"] == 1 and d.w._gauge.active() == 0             # (alone again)
    assert X.summarize_day(d.settings, d.clock())["concurrency_peak"] == 2


def test_a_unit_that_raises_still_leaves_the_gauge_and_its_line(d):
    with pytest.raises(KeyboardInterrupt):
        with d.w._using_run(watch.RunContext()), d.w._metered("look") as meter:
            meter.took({"steps": 3})
            raise KeyboardInterrupt
    assert d.w._gauge.active() == 0 and [(r["outcome"], r["steps"]) for r in lines(d)] == [("error", 3)]
    assert d.w._run().meter is None
    d.w._mark_meter(outcome="card", scrub_fallback=True)                                  # (outside a unit: nothing to mark, no error)


def test_metrics_that_cannot_be_written_never_stop_a_look(d, monkeypatch):
    X.path_of(d.settings).mkdir()                                                         # (the file's place is a folder)
    reply(d)
    d.now_look()
    assert d.told()[0].startswith(C + "确认卡 #5001") and d.auto()["stats"]["cards"] == 1

    def boom(*a, **kw):
        raise RuntimeError("metrics are down")

    monkeypatch.setattr(X, "record", boom)
    monkeypatch.setattr(X, "summarize_day", boom)
    d.client.replies += [rep("不用做什么")]
    d.now_look()
    assert len(d.client.calls) == 3 and d.w.state["pending"] == {}
    d.operator_says("自动状态")
    said = d.told()[-1].splitlines()
    assert "信任状态" in said[5] and said[4].startswith("今天自动办了 0 件，发确认卡 1 张")      # (the status as before, without the figures)
    assert any("今日指标读不了（RuntimeError）" in line for line in d.logs)


# ── 「自动状态」 ──

def test_the_status_ends_with_today_s_figures(d):
    d.operator_says("自动状态")
    said = d.told()[-1].splitlines()
    assert "信任状态" in said[5] and said[0].startswith("当前：") and said[4].startswith("今天自动办了 0 件，发确认卡 0 张｜待发定时 0 条")
    assert said[-1] == "今日指标：处理 0 次｜均 — 步｜P50 — 秒｜自动闭环 —｜缓存命中 —｜静默顺延 0 次｜待发定时 0 条"

    d.operator_says("托管模式 全自动")
    assert "今日指标" not in d.told()[-1]                                                 # (a switch line's answer is the status as it was)
    d.operator_says("回执实时")
    assert "今日指标" not in d.told()[-1]
    slow(d, 2.0)
    d.client.replies += [used(rep("", ("propose_wechat_send", {"chat": HER, "text": OK_TEXT, "auto_ok": True})), **{"in": 1000, "out": 30}),
                         used(rep("回好了"), **{"in": 1000, "out": 5, "cache_read": 900})]
    d.now_look()                                                                          # auto_done: 2 steps
    d.client.replies += [used(rep("", ("propose_wechat_send", {"chat": HER, "text": "老师，这款可以给您降价", "auto_ok": True})), **{"in": 1000, "out": 30, "cache_read": 900}),
                         used(rep("", ("chat_read", {"target": HER})), **{"in": 1000, "out": 30, "cache_read": 900}),
                         used(rep("列好了"), **{"in": 1000, "out": 5, "cache_read": 900})]
    d.now_look()                                                                          # card: 3 steps
    d.client.replies += [used(rep("不用做什么"), **{"in": 1000, "out": 5, "cache_read": 900})]
    d.now_look()                                                                          # noop: 1 step
    d.at(NIGHT)
    d.client.replies += [used(rep("", ("propose_wechat_send", {"chat": HER, "text": OK_TEXT, "auto_ok": True})), **{"in": 1000, "out": 30, "cache_read": 900}),
                         used(rep("回好了"), **{"in": 1000, "out": 5, "cache_read": 900})]
    d.now_look()                                                                          # auto_done, put off by the quiet hours: 2 steps
    today = X.summarize_day(d.settings, d.clock())
    assert (today["total"], today["avg_steps"], today["auto_rate"], today["cache_hit"]) == (4, 2.0, round(2 / 3, 4), 0.7875)
    assert sorted(r["seconds"] for r in lines(d))[1] == today["p50_seconds"] == 4.0      # (2, 4, 4, 6 seconds: nearest rank takes the 2nd)

    d.operator_says("自动状态")
    said = d.told()[-1].splitlines()
    assert said[4] == "今天自动办了 2 件，发确认卡 1 张｜待发定时 1 条（其中静默顺延 1 条）"
    assert said[-1] == "今日指标：处理 4 次｜均 2.0 步｜P50 4.0 秒｜自动闭环 67%｜缓存命中 79%｜静默顺延 1 次｜待发定时 1 条｜排队P50 20.0 秒"
    assert today["p50_queue_wait"] == 20.0 and today["p50_settle_wait"] == 5.0 and today["p50_prefetch"] == 0.0
    assert "信任状态" in said[5] and len(lines(d)) == 4                                          # (asking for the status is no session)
    d.operator_says("托管状态")                                                           # (the other spelling of the same question)
    assert d.told()[-1].splitlines()[5] == said[5]


# ── nothing of anybody ──

def test_nothing_of_a_chat_a_creator_an_order_or_a_file_reaches_the_file(tmp_path, monkeypatch):
    door = AutoDoor(tmp_path, monkeypatch, ships=None)
    door.settings.ships_fast_path = False                                                 # (the parcel's look is the model's here)
    door.settings.card_style = "verbose"                                                  # (the summary full of names is sent too)
    try:
        door.script = Script(printed())
        door.w = door.watcher(ships=ships_mod.Ships(door.settings, run=door.script, clock=door.clock))
        door.w.start()
        d = door
        baseline(d, waiting())
        d.client.replies += [rep("寄样单 YP2612010000001 中通 ZT0000000011 已发出，告诉 测试达人 了")]
        poll(d, out())                                                                    # a parcel: order number, waybill, nickname
        d.operator_says("托管模式 全自动")
        d.operator_says("回执实时")
        reply(d)
        d.now_look()                                                                      # an automatic reply to 小美测试
        d.client.replies += [rep("", ("chat_read", {"target": HER}), ("compare_sheet", {})),
                             rep("", ("propose_sample_order", {"hats": 2}), ("propose_wechat_send", {"chat": HER, "text": "老师，这款可以给您降价"})),
                             rep("给 小美测试 建了寄样单 YP2612090000001，对图单.png 也附上了，手机 138****0000")]
        d.now_look()                                                                      # a card with an order, a sheet, a summary full of names
        assert "建寄样单 · 测试达人" in d.told()[-2] and "小美测试" in d.told()[-1]
        d.client.replies += [rep("", ("notify_operator", {"text": "小美测试 的地址是 测试省测试市虚构路 1 号 吗？"})), rep("问了店主")]
        d.now_look(GROUP)                                                                 # a question about an address, from a group
        d.client.replies += [ModelError("bad_answer", "模型答了 小美测试 demo_01 的话，读不懂")]
        d.now_look()                                                                      # an error whose words name her
        d.client.replies += [rep("小美测试 今天问了 A7TEST0001 的事")]
        d.operator_says("小美测试 demo_01 那边怎么样，YP2612090000001 发了吗")            # the operator's own words

        text = X.path_of(d.settings).read_text(encoding="utf-8")
        got = text.splitlines()
        assert sorted(r["source"] for r in lines(d)) == ["look", "look", "look", "look", "operator", "ships"]
        assert sorted(r["outcome"] for r in lines(d)) == ["auto_done", "card", "error", "noop", "noop", "noop"]
        assert text.isascii() and all(LINE.fullmatch(line) for line in got)               # (the whole file is the pattern: nothing else fits in)
        assert all(tuple(json.loads(line)) == X.FIELDS for line in got)
        timeless = re.sub(r'"ts":[0-9.]+,', "", text)
        for secret in ("小美测试", "测试达人", "demo_01", "YP26", "ZT0000000011", "A7TEST", "对图单", ".png", "138", "wxid", "chatroom",
                       HER, GROUP, ACCOUNT, OK_TEXT, "降价", "虚构路", "5001", str(d.sheet), str(tmp_path)):
            assert secret not in timeless, secret
        assert not re.search(r"\d{6,}", timeless)                                         # (apart from the time, no long number at all)
        for value in (v for r in lines(d) for v in r.values()):
            assert isinstance(value, (bool, int, float)) or value in X.SOURCES + X.OUTCOMES + X.ROUTES     # (P13: the track, a closed list)
    finally:
        door.stop()
