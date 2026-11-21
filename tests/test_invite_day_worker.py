"""The worker starts the batch invite tool's day run by itself (config.json ``invite_day_hour``, off by default), the way
it starts the night's --sync-products: a process of its own, once a day (Beijing time, the tool's clock), asked to stop
(the card in hand finishes) at the worker's stop and at the end of the tool's day.hours, started again after a stop
(tools/claude_relay/worker.py ``invite_day_tick`` / ``invite_day_stop``).  Nothing is run for real: a fake Popen."""

import calendar
import importlib.util
import json
import logging
import signal
import subprocess
import sys
import time
from pathlib import Path
from types import SimpleNamespace

import pytest

ROOT = Path(__file__).resolve().parents[1]


@pytest.fixture
def worker(tmp_path, monkeypatch):
    spec = importlib.util.spec_from_file_location("claude_relay_worker_day", ROOT / "tools/claude_relay/worker.py")
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    monkeypatch.setattr(module, "HOME_DIR", tmp_path / "home")
    module._invite_day.update(proc=None, mode="", started=0.0, date="", warned="")
    return module


class Proc:
    """A day run: it ends when it is asked to (SIGTERM to it alone), unless ``stubborn``."""
    pid = 4343

    def __init__(self, stubborn=False):
        self.code, self.stubborn, self.signals = None, stubborn, []

    def poll(self):
        return self.code

    def send_signal(self, sig):
        self.signals.append(sig)
        if not self.stubborn:
            self.code = 0

    def wait(self, timeout=None):
        if self.code is None:
            raise subprocess.TimeoutExpired("day", timeout)
        return self.code

    def kill(self):
        self.code = -9


def bjt(day, hour, minute=0):
    """2026-11-<day> <hour>:<minute> Beijing time, as seconds."""
    return calendar.timegm((2026, 11, day, hour, minute, 0, 0, 0, 0)) - 8 * 3600


def invite_config(tmp_path, hours=(10, 20)):
    path = tmp_path / "invite.json"
    path.write_text(json.dumps({"day": {"hours": list(hours)}}), encoding="utf-8")
    return str(path)


def test_the_day_run_starts_once_a_day_by_beijing_time_and_a_stopped_one_starts_again(worker, tmp_path, monkeypatch, caplog):
    started, groups = [], []

    def popen(argv, **kw):
        started.append((argv, kw))
        return Proc()
    monkeypatch.setattr(worker.os, "killpg", lambda pid, sig: groups.append((pid, sig)))
    s = {"invite_day_hour": 9, "invite_day_config": invite_config(tmp_path), "config_path": str(tmp_path / "config.json")}

    def tick(now, kinds=("prm",), **more):
        return worker.invite_day_tick({**s, **more}, kinds, now=now, popen=popen, mono=0.0)

    assert worker.DEFAULTS["invite_day_hour"] == 0 and tick(bjt(19, 10), invite_day_hour=0) == "", "off by default"
    assert tick(bjt(19, 8, 59)) == "" and tick(bjt(19, 10), kinds=("admin",)) == "" and tick(bjt(19, 10), invite_day_config="") == ""
    with caplog.at_level(logging.INFO, logger="claude_relay.worker"):
        assert tick(bjt(19, 9, 5)) == "started"
    [(argv, kw)] = started
    stop_file = worker.HOME_DIR / "platform" / "invite-day.stop"
    assert argv == [sys.executable, str(ROOT / "tools/creator_invite/invite.py"), "day", "--config", s["invite_day_config"],
                    "--relay-config", str(tmp_path / "config.json"), "--stop-file", str(stop_file)]
    assert kw["start_new_session"] and kw["stdin"] == subprocess.DEVNULL and kw["cwd"] == str(worker.HOME_DIR)
    assert "== 2026-11-19 09:05:00 (Beijing) invite.py day ==" in (worker.HOME_DIR / "logs" / "invite-day.log").read_text(encoding="utf-8")
    assert tick(bjt(19, 12)) == "running" and len(started) == 1
    # the worker restarts (kill -USR1): the run alone is asked to stop (SIGTERM to its process, never its group: the
    # card in hand finishes) and the stop file is touched; not today's done one: the next worker starts it again
    proc = worker._invite_day["proc"]
    caplog.clear()
    with caplog.at_level(logging.INFO, logger="claude_relay.worker"):
        assert worker.invite_day_stop("the worker restarts") is True
    assert proc.signals == [signal.SIGTERM] and groups == [] and stop_file.exists()
    assert any("stopped (the worker restarts)" in r.getMessage() for r in caplog.records)
    assert json.loads((worker.HOME_DIR / "platform" / "invite-day.json").read_text())["ended"] is False
    assert tick(bjt(19, 12, 1)) == "started" and len(started) == 2
    # it ends by itself (its hours are over): today's is done; its report is asked about once more later
    worker._invite_day["proc"].code = 0
    assert tick(bjt(19, 20, 1)) == "ended" and tick(bjt(19, 20, 5)) == ""
    assert tick(bjt(19, 20, 12)) == "telling", "(INVITE_DAY_TELL_SEC later)"
    assert started[-1][0][-1] == "--tell-again" and "--stop-file" not in started[-1][0]
    worker._invite_day["proc"].code = 0                       # (told, or nothing to tell)
    assert tick(bjt(19, 20, 13)) == "ended" and tick(bjt(19, 23, 59)) == "", "once a day, nothing more to tell"
    assert tick(bjt(20, 8)) == "" and tick(bjt(20, 9)) == "started", "the next day from its hour"


def test_a_report_not_told_is_asked_about_again_a_bounded_number_of_times(worker, tmp_path):
    s = {"invite_day_hour": 9, "invite_day_config": invite_config(tmp_path), "config_path": str(tmp_path / "config.json")}
    started = []

    def popen(argv, **kw):
        started.append(argv)
        return Proc()

    def tick(now):
        return worker.invite_day_tick(s, ("prm",), now=now, popen=popen, mono=0.0)
    assert tick(bjt(19, 9)) == "started"
    worker._invite_day["proc"].code = 77
    assert tick(bjt(19, 11)) == "ended"
    now = bjt(19, 11)
    tells = 0
    for _ in range(20):
        now += worker.INVITE_DAY_TELL_SEC + 1
        if tick(now) == "telling":
            tells += 1
            worker._invite_day["proc"].code = worker.INVITE_DAY_EXIT_NOT_TOLD    # (the bot still does not take it)
            tick(now)
    assert tells == worker.INVITE_DAY_TELL_TRIES and all(a[-1] == "--tell-again" for a in started[1:])


def test_past_the_end_of_its_hours_a_run_is_asked_to_stop_and_today_is_done(worker, tmp_path, monkeypatch):
    s = {"invite_day_hour": 2, "invite_day_config": invite_config(tmp_path), "config_path": str(tmp_path / "config.json")}
    procs, argvs = [], []

    def popen(argv, **kw):
        procs.append(Proc())
        argvs.append(argv)
        return procs[-1]

    def tick(now):
        return worker.invite_day_tick(s, ("prm",), now=now, popen=popen, mono=0.0)
    assert tick(bjt(19, 2)) == "started"
    assert tick(bjt(19, 17)) == "running", "no fixed 16 h any more: it may send until 20:00"
    assert tick(bjt(19, 20, 59)) == "running" and procs[0].signals == []
    assert tick(bjt(19, 21, 0)) == "ended" and procs[0].signals == [signal.SIGTERM]
    assert tick(bjt(19, 21, 5)) == ""
    tick(bjt(19, 23))                                         # (its report may be asked about: --tell-again)
    assert all("--tell-again" in a for a in argvs[1:]), "done today: never a second run that plans again"
    assert worker.invite_day_due(s, bjt(20, 2)) is True and worker.invite_day_due(s, bjt(20, 21)) is False, \
        "not started past the end of the hours plus the margin"


def test_another_day_run_alive_is_not_today_done_and_is_looked_at_again_later(worker, tmp_path):
    s = {"invite_day_hour": 9, "invite_day_config": invite_config(tmp_path), "config_path": str(tmp_path / "config.json")}

    def tick(now):
        return worker.invite_day_tick(s, ("prm",), now=now, popen=lambda argv, **kw: Proc(), mono=0.0)
    assert tick(bjt(19, 9)) == "started"
    worker._invite_day["proc"].code = worker.INVITE_DAY_EXIT_BUSY          # (a day run by hand holds the day lock)
    assert tick(bjt(19, 9, 1)) == "ended"
    assert json.loads((worker.HOME_DIR / "platform" / "invite-day.json").read_text())["ended"] is False
    assert tick(bjt(19, 9, 5)) == "", "not at once"
    assert tick(bjt(19, 9, 12)) == "started", "INVITE_DAY_BUSY_SEC later"


def test_a_stubborn_day_run_is_killed_with_its_tree_only_after_the_wait(worker, monkeypatch, caplog):
    groups = []
    monkeypatch.setattr(worker.os, "killpg", lambda pid, sig: groups.append((pid, sig)))
    monkeypatch.setattr(worker, "INVITE_DAY_STOP_SEC", 0.01)
    assert worker.invite_day_stop() is False
    stubborn = Proc(stubborn=True)
    worker._invite_day.update(proc=stubborn, mode="day", started=time.monotonic(), date="2026-11-19")
    with caplog.at_level(logging.INFO, logger="claude_relay.worker"):
        assert worker.invite_day_stop() is True
    assert stubborn.signals == [signal.SIGTERM] and groups == [(4343, signal.SIGKILL)], "asked first, the tree only after"
    assert any("killed after" in r.getMessage() and r.levelname == "WARNING" for r in caplog.records)


def test_an_hour_it_cannot_take_or_that_leaves_no_room_before_the_hours_end_is_off(worker, tmp_path):
    path = tmp_path / "config.json"

    def load(value, hours=(10, 20)):
        path.write_text(json.dumps({"relay_url": "http://127.0.0.1:9", "token": "t" * 32, "invite_day_hour": value,
                                    "invite_day_config": invite_config(tmp_path, hours)}), encoding="utf-8")
        return worker.load_settings(path, warn=False)
    for value in ("9", True, 24, -1, 9.5, None):
        settings = load(value)
        assert settings["invite_day_hour"] == 0 and any("invite_day_hour" in w for w in settings[worker.SETTINGS_WARNINGS]), value
    settings = load(20)
    assert settings["invite_day_hour"] == 0 and any("no room to send" in w for w in settings[worker.SETTINGS_WARNINGS])
    assert load(19)["invite_day_hour"] == 19 and load(9)["invite_day_hour"] == 9 and load(21, hours=(10, 22))["invite_day_hour"] == 21


def test_whatever_goes_wrong_while_it_is_looked_at_is_one_line_and_serving_goes_on(worker, monkeypatch, caplog):
    monkeypatch.setattr(worker, "invite_day_tick", lambda settings, kinds: 1 / 0)
    with caplog.at_level(logging.INFO, logger="claude_relay.worker"):
        for _ in range(3):
            worker.invite_day_idle({}, ("prm",))
    assert len([r for r in caplog.records if "the day run could not be looked at" in r.getMessage()]) == 1


def test_the_worker_looks_at_the_day_run_when_idle_and_stops_it_even_when_serving_fails(worker, monkeypatch, tmp_path):
    """Finding 8: the stop runs in a ``finally``: a worker whose serve loop raises does not leave the day run alone."""
    stopper = worker.Stopper()
    looked = []

    def tick(settings, kinds):
        looked.append(kinds)
        if len(looked) == 2:
            stopper.event.set()
    monkeypatch.setattr(worker, "invite_day_tick", tick)
    monkeypatch.setattr(worker, "products_sync_idle", lambda settings, kinds: None)
    client = SimpleNamespace(next_job=lambda **kw: None, bot_kinds=lambda: ("admin", "prm"), base_url="http://bot")
    monkeypatch.setattr(worker, "flush_outbox", lambda client, stopper: None)
    worker.serve({"relay_url": "http://bot", "prm_workspace": ""}, client, stopper, kinds=("admin",))
    assert looked == [("admin",)] * 2
    stopped = []
    monkeypatch.setattr(worker, "invite_day_stop", lambda why: stopped.append(why))
    monkeypatch.setattr(worker, "products_sync_stop", lambda why: stopped.append(why))
    monkeypatch.setattr(worker, "serve", lambda *a, **kw: (_ for _ in ()).throw(RuntimeError("serving broke")))
    monkeypatch.setattr(worker, "setup_logging", lambda *a, **kw: None)
    monkeypatch.setattr(worker, "on_start", lambda *a, **kw: None)
    config = tmp_path / "config.json"
    config.write_text(json.dumps({"relay_url": "http://127.0.0.1:9", "token": "t" * 32}), encoding="utf-8")
    with pytest.raises(RuntimeError):
        worker.main(["--config", str(config), "--kinds", "admin"])
    assert stopped == ["the worker stops", "the worker stops"]


# ── a day waiting for its one retry after a rate limit (the tool's day.rate_limit_retry_min, 2026-11-21) ─────────

def retry_invite_config(tmp_path, minutes=None, hours=(10, 20)):
    path = tmp_path / "invite.json"
    path.write_text(json.dumps({"day": {"hours": list(hours), **({"rate_limit_retry_min": minutes} if minutes else {})}}),
                    encoding="utf-8")
    return str(path)


class Tool:
    """invite.py day as the worker sees it: a run that starts before ``at`` exits at once with the tool's
    EXIT_DAY_RETRY (it is not time yet); one at or after ``at`` is the retry and keeps going.  Never two at once."""

    def __init__(self, worker, at):
        self.worker, self.at, self.starts, self.alive = worker, at, [], None

    def popen(self, now):
        def start(argv, **kw):
            assert self.alive is None or self.alive.code is not None, "never two day runs at once"
            proc = Proc()
            proc.code = self.worker.INVITE_DAY_EXIT_RETRY if now < self.at else None
            self.starts.append((now, argv))
            self.alive = proc
            return proc
        return start


def messages(caplog, words):
    return [r.getMessage() for r in caplog.records if words in r.getMessage()]


def test_a_day_waiting_for_its_retry_is_looked_at_again_quietly_and_the_retry_is_started_once(worker, tmp_path, caplog):
    s = {"invite_day_hour": 9, "invite_day_config": retry_invite_config(tmp_path, 45), "config_path": str(tmp_path / "config.json")}
    assert worker.invite_day_retry_min(s) == 45
    tool = Tool(worker, at=bjt(19, 10, 55))                    # (the tool's own time: its stop at 10:10 + 45 min)
    now = bjt(19, 10, 10)
    with caplog.at_level(logging.INFO, logger="claude_relay.worker"):
        assert worker.invite_day_tick(s, ("prm",), now=now, popen=tool.popen(now), mono=0.0) == "started"
        tool.at = now + 45 * 60                                # (this first run is the one that stops at the wall)
        tool.alive.code = worker.INVITE_DAY_EXIT_RETRY
        while now < bjt(19, 11, 30):
            now += 10
            worker.invite_day_tick(s, ("prm",), now=now, popen=tool.popen(now), mono=0.0)
            if tool.alive is not None and tool.alive.code is None and now >= bjt(19, 11, 20):
                tool.alive.code = 0                            # (the retry's day ends: the cards went out)
    state = json.loads((worker.HOME_DIR / "platform" / "invite-day.json").read_text())
    looks = [t for t, _ in tool.starts[1:]]
    seen = bjt(19, 10, 10) + 10                                # (the worker sees the first run's end at its next tick)
    assert len(looks) == 5 and looks[0] - seen == 600, "the first look 10 min after"
    assert all(600 <= b - a <= 610 for a, b in zip(looks[:-1], looks[1:-1])), "every 10 min (plus the tick a run's end is seen at)"
    assert all(t < tool.at for t in looks[:-1]) and looks[-1] == seen + 45 * 60 >= tool.at, \
        "the last at the retry's time as the worker reckons it: never before the tool's own"
    assert all(a == tool.starts[0][1] for _, a in tool.starts), "the same plain invite.py day each time"
    assert len(messages(caplog, "stopped at a rate limit before any card")) == 1, "one line when the retry is pending"
    assert "at about 10:55 Beijing time" in messages(caplog, "stopped at a rate limit")[0]
    assert len(messages(caplog, "started for its one retry after the rate limit")) == 1, "one when a run starts for it"
    assert len(messages(caplog, "the day run started (invite.py day")) == 1, "the first start only: the looks say nothing"
    assert not messages(caplog, "exit code 5"), "nor do their ends"
    assert len(messages(caplog, "the day run (invite.py day) done")) == 1
    assert state["ended"] is True and state["exit"] == 0 and not {"retry", "retry_at", "retry_next"} & set(state)


def test_the_looks_never_go_past_the_days_deadline_and_the_next_day_is_fresh(worker, tmp_path, caplog):
    """A day whose tool keeps saying 「not yet」 (its config was changed under it: no minutes the worker can read): looked
    at every INVITE_DAY_RETRY_SEC, never at or after the deadline (the end of day.hours + 1 h); no retry line at all."""
    s = {"invite_day_hour": 9, "invite_day_config": retry_invite_config(tmp_path), "config_path": str(tmp_path / "config.json")}
    assert worker.invite_day_retry_min(s) is None
    tool = Tool(worker, at=bjt(20, 0))
    now = bjt(19, 19, 0)
    with caplog.at_level(logging.INFO, logger="claude_relay.worker"):
        while now < bjt(19, 23, 0):
            worker.invite_day_tick(s, ("prm",), now=now, popen=tool.popen(now), mono=0.0)
            now += 30
    deadline = worker.invite_day_deadline(s, "2026-11-19")
    assert deadline == bjt(19, 21) and all(t < deadline for t, _ in tool.starts) and tool.starts[-1][0] >= deadline - 600
    assert 12 <= len(tool.starts) <= 13, "every 10 min from 19:00 to 21:00"
    assert "after its day.rate_limit_retry_min" in messages(caplog, "stopped at a rate limit")[0]
    assert not messages(caplog, "started for its one retry") and not any("--tell-again" in a for _, a in tool.starts)
    state = json.loads((worker.HOME_DIR / "platform" / "invite-day.json").read_text())
    assert state["ended"] is False and state["retry"] == "waiting", "never today's done one: nothing is told again"
    tool.at = 0
    assert worker.invite_day_tick(s, ("prm",), now=bjt(20, 9), popen=tool.popen(bjt(20, 9)), mono=0.0) == "started"
    state = json.loads((worker.HOME_DIR / "platform" / "invite-day.json").read_text())
    assert state["date"] == "2026-11-20" and "retry" not in state, "the next day starts fresh"


def test_a_worker_restart_in_between_changes_nothing(worker, tmp_path, monkeypatch, caplog):
    s = {"invite_day_hour": 9, "invite_day_config": retry_invite_config(tmp_path, 30), "config_path": str(tmp_path / "config.json")}
    tool = Tool(worker, at=bjt(19, 10, 30))
    now = bjt(19, 10, 0)
    worker.invite_day_tick(s, ("prm",), now=now, popen=tool.popen(now), mono=0.0)
    tool.alive.code = worker.INVITE_DAY_EXIT_RETRY
    with caplog.at_level(logging.INFO, logger="claude_relay.worker"):
        caplog.clear()        # (only what follows counts: another test file may have left this logger at INFO, and
        #                        the first start above would then be a second 「the day run started」 line)
        assert worker.invite_day_tick(s, ("prm",), now=now + 1, popen=tool.popen(now + 1), mono=0.0) == "ended"
        # the worker restarts: a new one reads invite-day.json (the tool's own state file keeps the retry itself)
        spec = importlib.util.spec_from_file_location("claude_relay_worker_day_again", ROOT / "tools/claude_relay/worker.py")
        again = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(again)
        monkeypatch.setattr(again, "HOME_DIR", worker.HOME_DIR)
        tool.worker = again
        for minute in (5, 9):
            t = bjt(19, 10, minute)
            assert again.invite_day_tick(s, ("prm",), now=t, popen=tool.popen(t), mono=0.0) == "", "not before its next look"
        t = bjt(19, 10, 10) + 1
        assert again.invite_day_tick(s, ("prm",), now=t, popen=tool.popen(t), mono=0.0) == "started"
        assert again.invite_day_tick(s, ("prm",), now=t + 1, popen=tool.popen(t + 1), mono=0.0) == "ended"
        t = bjt(19, 10, 30) + 1
        assert again.invite_day_tick(s, ("prm",), now=t, popen=tool.popen(t), mono=0.0) == "started"
        # a restart while the retry runs: it is asked to stop (not today's done one); the next start goes on as ever
        assert again.invite_day_stop("the worker restarts") is True
        t += 60
        assert again.invite_day_tick(s, ("prm",), now=t, popen=tool.popen(t), mono=0.0) == "started"
    assert len(messages(caplog, "stopped at a rate limit")) == 1 and len(messages(caplog, "started for its one retry")) == 1
    assert len(messages(caplog, "stopped (the worker restarts)")) == 1
    assert len(messages(caplog, "the day run started (invite.py day")) == 1, "the start after the restart is an ordinary one"
    state = json.loads((worker.HOME_DIR / "platform" / "invite-day.json").read_text())
    assert state["ended"] is False and "retry" not in state
