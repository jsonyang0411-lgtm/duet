"""The worker starts the batch invite tool's day run by itself (config.json ``invite_day_hour``, off by default), the way
it starts the night's --sync-products: a process of its own, once a day, stopped with the worker and started again then
(tools/claude_relay/worker.py ``invite_day_tick`` / ``invite_day_stop``).  Nothing is run for real: a fake Popen."""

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
    module._invite_day.update(proc=None, started=0.0, date="", warned="")
    return module


class Proc:
    pid, code = 4343, None

    def poll(self):
        return self.code

    def wait(self, timeout=None):
        self.code = -15
        return self.code


def at(day, hour, minute=0):
    return time.mktime((2026, 11, day, hour, minute, 0, 0, 0, -1))


def test_the_day_run_starts_once_a_day_from_its_hour_and_a_stopped_one_starts_again(worker, tmp_path, monkeypatch, caplog):
    started, signals = [], []

    def popen(argv, **kw):
        started.append((argv, kw))
        return Proc()
    monkeypatch.setattr(worker.os, "killpg", lambda pid, sig: signals.append((pid, sig)))
    s = {"invite_day_hour": 9, "invite_day_config": str(tmp_path / "invite.json"), "config_path": str(tmp_path / "config.json")}

    def tick(now, mono=0.0, kinds=("prm",), **more):
        return worker.invite_day_tick({**s, **more}, kinds, now=now, popen=popen, mono=mono)

    assert worker.DEFAULTS["invite_day_hour"] == 0 and tick(at(19, 10), invite_day_hour=0) == "", "off by default"
    assert tick(at(19, 8, 59)) == "" and tick(at(19, 10), kinds=("admin",)) == "" and tick(at(19, 10), invite_day_config="") == ""
    with caplog.at_level(logging.INFO, logger="claude_relay.worker"):
        assert tick(at(19, 9, 5), mono=10) == "started"
    [(argv, kw)] = started
    assert argv == [sys.executable, str(ROOT / "tools/creator_invite/invite.py"), "day", "--config", str(tmp_path / "invite.json"),
                    "--relay-config", str(tmp_path / "config.json")]
    assert kw["start_new_session"] and kw["stdin"] == subprocess.DEVNULL and kw["cwd"] == str(worker.HOME_DIR)
    assert (worker.HOME_DIR / "logs" / "invite-day.log").read_text(encoding="utf-8").startswith("\n== 2026-11-19 09:05:00 invite.py day ==")
    assert tick(at(19, 12), mono=3600) == "running" and len(started) == 1
    # the worker restarts (kill -USR1): stopped, not today's done one; the next worker starts it again: it goes on
    with caplog.at_level(logging.INFO, logger="claude_relay.worker"):
        assert worker.invite_day_stop("the worker restarts") is True
    assert signals == [(4343, signal.SIGTERM)]
    assert any("stopped (the worker restarts)" in r.getMessage() and r.levelname == "WARNING" for r in caplog.records)
    assert json.loads((worker.HOME_DIR / "platform" / "invite-day.json").read_text())["ended"] is False
    assert tick(at(19, 12, 1), mono=4000) == "started" and len(started) == 2
    # it ends by itself (its hours are over): today's is done
    worker._invite_day["proc"].code = 0
    caplog.clear()
    with caplog.at_level(logging.INFO, logger="claude_relay.worker"):
        assert tick(at(19, 20, 1), mono=4000 + 8 * 3600) == "ended"
    [line] = [r for r in caplog.records if "invite:" in r.getMessage()]
    assert "the day run (invite.py day) done after 28800 s" in line.getMessage() and line.levelname == "INFO"
    assert tick(at(19, 21)) == "" and tick(at(19, 23, 59)) == "", "once a day"
    assert tick(at(20, 8)) == "" and tick(at(20, 9), mono=90000) == "started", "the next day from its hour"
    worker._invite_day["proc"].code = 77                      # (百应 logged out: the report says so; not again today)
    caplog.clear()
    with caplog.at_level(logging.INFO, logger="claude_relay.worker"):
        assert tick(at(20, 10), mono=93600) == "ended" and tick(at(20, 11)) == ""
    assert any("ended with exit code 77" in r.getMessage() and r.levelname == "WARNING" for r in caplog.records)
    # one still going after INVITE_DAY_MAX_SEC is stopped, and today's is done
    assert tick(at(21, 9), mono=200000) == "started"
    assert tick(at(21, 9, 30), mono=200000 + worker.INVITE_DAY_MAX_SEC + 1) == "ended" and tick(at(21, 10)) == ""


def test_a_stubborn_day_run_is_killed_and_an_hour_it_cannot_take_is_off(worker, tmp_path, monkeypatch, caplog):
    signals = []

    class Stubborn(Proc):
        def wait(self, timeout=None):
            if signals[-1][1] == signal.SIGTERM:
                raise subprocess.TimeoutExpired("day", timeout)
            self.code = -9
            return self.code
    monkeypatch.setattr(worker.os, "killpg", lambda pid, sig: signals.append((pid, sig)))
    monkeypatch.setattr(worker, "INVITE_DAY_STOP_SEC", 0.01)
    assert worker.invite_day_stop() is False
    worker._invite_day.update(proc=Stubborn(), started=time.monotonic(), date="2026-11-19")
    assert worker.invite_day_stop() is True and signals == [(4343, signal.SIGTERM), (4343, signal.SIGKILL)]
    for value in ("9", True, 24, -1, 9.5, None):
        path = tmp_path / "config.json"
        path.write_text(json.dumps({"relay_url": "http://127.0.0.1:9", "token": "t" * 32, "invite_day_hour": value}), encoding="utf-8")
        settings = worker.load_settings(path, warn=False)
        assert settings["invite_day_hour"] == 0 and any("invite_day_hour" in w for w in settings[worker.SETTINGS_WARNINGS]), value
    path.write_text(json.dumps({"relay_url": "http://127.0.0.1:9", "token": "t" * 32, "invite_day_hour": 9}), encoding="utf-8")
    assert worker.load_settings(path, warn=False)["invite_day_hour"] == 9
    # whatever goes wrong while it is looked at is one WARNING line, and serving goes on
    monkeypatch.setattr(worker, "invite_day_tick", lambda settings, kinds: 1 / 0)
    with caplog.at_level(logging.INFO, logger="claude_relay.worker"):
        for _ in range(3):
            worker.invite_day_idle({}, ("prm",))
    assert len([r for r in caplog.records if "the day run could not be looked at" in r.getMessage()]) == 1


def test_the_worker_looks_at_the_day_run_when_idle_and_stops_it_when_it_stops(worker, monkeypatch):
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
    assert looked == [("admin",)] * 2, "(an admin-only worker starts none: invite_day_tick says so for it)"
