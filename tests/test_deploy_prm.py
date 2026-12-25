"""Exercise the old PRM worker's lock handoff without contacting a gateway or starting a worker."""
from __future__ import annotations

import json
import os
import time
from datetime import datetime
from pathlib import Path
from types import SimpleNamespace

import pytest

from test_deploy_audit import _job, _sql, seed
from tools import deploy_prm as api

OLD = dict(pid=101, birth=100, parent=91, parent_birth=90, connection=8999)
WAITING = dict(OLD, pid=102, birth=110, connection=0)
NEW = dict(pid=103, birth=115, parent=92, parent_birth=112, connection=9000)


@pytest.fixture
def rig(tmp_path, monkeypatch):
    tmp = tmp_path.resolve()
    data = seed(tmp)
    home, relay, *_ = data
    cfg = home / "config.json"
    cfg.write_text(json.dumps(dict(relay_url="http://127.0.0.1:8790", token="secret")), "utf-8")
    lock = home / "worker-prm.lock"
    lock.touch()
    py = tmp / "python.exe"
    py.touch()
    site = dict(home=str(home), repo=str(Path(__file__).resolve().parents[1]), prm_python=str(py),
                config=str(cfg), relay_db=str(relay), bot_db=str(relay.with_name("prm.db")), port=7327)
    s = SimpleNamespace(site=site, data=data, home=home, received=[], live=OLD.copy(), now=0.0,
                        ack=0, owned=True, starts=[], online=True, age=3, lock=lock, marker=home / "restart-prm")
    def sleep(n):
        s.now += n
    clock = SimpleNamespace(time=lambda: time.time(), monotonic=lambda: s.now, sleep=sleep, localtime=time.localtime)
    monkeypatch.setattr(api, "time", clock)
    def inventory():
        if s.live and s.live["pid"] == OLD["pid"] and s.controller.lock.handle is not None:
            s.live = WAITING.copy()
        return {91: {"birth": 90}, 92: {"birth": 112}}, []
    def observe(procs, repo, python, root, port, desktop):
        assert repo == Path(site["repo"]) and python == py and root == home and port == 8790
        return s.live.copy() if s.live else None
    def wait_exit(pid, timeout):
        assert pid == WAITING["pid"] and timeout > 60 and s.controller.lock.handle
        s.live = None
        return s.ack
    def request(port, pid, path):
        assert (port, pid, path) == (7327, 80, "/api/relay")
        return dict(ok=True, running=True, listening=True, worker_kinds=["prm"] if s.online else [],
                    mac_online=True, mac_last_seen_sec=s.age, jobs=[{"text": "secret"}])
    def launch(repo, python, root):
        assert s.controller.lock.handle is None
        assert root == home and python == py
        assert s.received[-1]["phase"] == "launching"
        s.starts.append(92)
        s.live = NEW.copy()
        return 92
    monkeypatch.setattr(api.rt, "_inventory", inventory)
    monkeypatch.setattr(api.rt, "_held", lambda p: s.owned and s.live is not None)
    monkeypatch.setattr(api.rt, "_http", request)
    monkeypatch.setattr(api.win, "check_owner", lambda root, pid: api._require(s.owned, "wrong owner"))
    monkeypatch.setattr(api.win, "observe", observe)
    monkeypatch.setattr(api.win, "wait_exit", wait_exit)
    monkeypatch.setattr(api.win, "launch_flags", lambda: 16)
    monkeypatch.setattr(api.win, "launch", launch)
    def create():
        return api.Controller(site, dict(changed_files=["tools/deploy_prm.py"]), s.received.append)
    s.create = create
    s.controller = create()
    s.status = lambda: dict(prm=s.controller.check({}, 80), identity=dict(desktop_pid=80), gateway=True)
    try:
        yield s
    finally:
        s.controller.close()


def _blocked_job():
    raise api.rt._Blocked("当前命令行容器退出时会回收子进程")


def test_job_blocks_preflight_and_pause_before_restart_request(rig, monkeypatch):
    r, c = rig, rig.controller
    status = r.status()
    monkeypatch.setattr(api.win, "launch_flags", _blocked_job)
    monkeypatch.setattr(c, "_take_lock", lambda old: pytest.fail("unexpected restart request"))
    with pytest.raises(api.rt._Blocked, match="回收子进程"):
        c.preflight()
    with pytest.raises(api.rt._Blocked, match="回收子进程"):
        c.pause(status)
    assert not r.marker.exists() and not r.received and not c.state
    assert r.live == OLD and c.lock.handle is None and not r.starts


@pytest.mark.parametrize("fresh_controller", [False, True])
def test_job_blocks_resume_before_launch_intent_or_unlock(rig, monkeypatch, fresh_controller):
    r = rig
    r.controller.pause(r.status())
    if fresh_controller:
        r.controller.close()
        r.controller = r.create()
        r.controller.bind(r.received[-1])
    c = r.controller
    status = r.status()
    monkeypatch.setattr(api.win, "launch_flags", _blocked_job)
    with monkeypatch.context() as patch:
        patch.setattr(c.lock, "release", lambda: pytest.fail("unexpected lock release"))
        with pytest.raises(api.rt._Blocked, match="回收子进程"):
            c.resume(status)
    assert [s["phase"] for s in r.received] == ["pausing", "held"]
    assert c.state["phase"] == "held" and not r.starts
    assert c.lock.handle is not None and not api.TryLock(r.lock).acquire()


def test_handoff_old_cmd_and_real_exclusive_lock(rig, monkeypatch):
    r, c = rig, rig.controller
    status = r.status()
    assert c.preflight()["managed"] and not r.marker.exists() and not r.received
    c.pause(status)
    assert not r.marker.exists() and not r.live and c.lock.handle
    other = api.TryLock(r.lock)
    assert not other.acquire()
    c.resume(r.status())
    assert not c.lock.handle and r.starts == [92] and r.status()["prm"] == NEW
    assert [s["phase"] for s in r.received] == ["pausing", "held", "launching", "started", "running"]
    assert "secret" not in json.dumps(r.received)
    monkeypatch.setattr(api.win, "launch_flags", _blocked_job)  # A live instance needs no new launch.
    c.resume(r.status())
    assert r.starts == [92]
    assert other.acquire()
    other.release()


def test_another_restore_process_reacquires_lock(rig):
    r = rig
    r.controller.pause(r.status())
    r.controller.close()
    r.controller = r.create()
    r.controller.bind(r.received[-1])
    s = r.status()
    assert not s["prm"] and not r.controller.lock.handle
    r.controller.pause(s)
    assert r.controller.lock.handle
    r.controller.resume(r.status())
    assert r.starts == [92]


@pytest.mark.parametrize("case", ["no_connection", "no_lock", "unseen", "stale", "pid", "birth", "parent",
                                  "parent_birth", "outbox", "inflight", "undelivered", "request", "action"])
def test_block_before_pause(rig, case):
    r, c = rig, rig.controller
    status = r.status()
    if case == "no_connection":
        r.live["connection"] = 0
    elif case == "no_lock":
        r.owned = False
    elif case == "unseen":
        r.online = False
    elif case == "stale":
        r.age = 100
    elif case in api._FIELDS:
        r.live[case] += 1
    elif case == "outbox":
        box = r.home / "outbox-prm"
        box.mkdir()
        (box / "1.json.part").write_text("secret")
    elif case in ("inflight", "undelivered"):
        _job(r.data, "running" if case == "inflight" else "done", 0, 0, "prm")
    elif case == "request":
        _sql(r.site["bot_db"], "INSERT INTO friend_add_attempts(add_id,at,by,kind) VALUES (1,1,'auto','test')")
    else:
        _sql(r.site["bot_db"], "INSERT INTO action_packets(deal_id,party_id,chat_id,status,created_at) "
                               "VALUES (1,1,'secret','approved',1)")
    with pytest.raises(ValueError):
        c.pause(status)
    assert not r.marker.exists() and not r.starts and not r.received


@pytest.mark.parametrize("case", ["bad_exit", "timeout", "other_marker", "wrong_parent"])
def test_pause_failure_never_launch_again(rig, case, monkeypatch):
    r, c = rig, rig.controller
    status = r.status()
    if case == "bad_exit":
        r.ack = 75
    elif case == "timeout":
        monkeypatch.setattr(c.lock, "acquire", lambda: False)
    elif case == "other_marker":
        r.marker.write_bytes(b"keep")
    else:
        old = api.rt._inventory
        def changed():
            answer = old()
            if c.lock.handle:
                r.live["parent"] += 1
            return answer
        monkeypatch.setattr(api.rt, "_inventory", changed)
    with pytest.raises(ValueError):
        c.pause(status)
    assert not r.starts and r.received[-1]["phase"] == "pausing"
    if case == "other_marker":
        assert r.marker.read_bytes() == b"keep"
    else:
        assert not r.marker.exists()


def test_previous_marker_keeps_original_timestamp(rig):
    r = rig
    r.marker.touch()
    os.utime(r.marker, (10, 10))
    before = r.marker.stat().st_mtime_ns
    r.controller.pause(r.status())
    assert r.marker.stat().st_mtime_ns == before and r.marker.read_bytes() == b""


@pytest.mark.parametrize("case", ["schedule", "relaunch", "gateway", "wrong_parent", "no_poll", "lost_receipt"])
def test_no_duplicate_launch_on_drift_or_lost_response(rig, monkeypatch, case):
    r, c = rig, rig.controller
    c.pause(r.status())
    status = r.status()
    if case == "schedule":
        (r.home / "platform/products-sync.json").write_text("{}")
    elif case == "relaunch":
        r.live = NEW.copy()
    elif case == "gateway":
        status["gateway"] = False
    elif case == "wrong_parent":
        monkeypatch.setattr(api.win, "launch", lambda *a: 200)
    elif case == "no_poll":
        r.online = False
    else:
        def lost(*args):
            r.starts.append(92)
            raise OSError
        monkeypatch.setattr(api.win, "launch", lost)
    with pytest.raises(ValueError):
        c.resume(status)
    assert len(r.starts) == (1 if case in ("no_poll", "lost_receipt") else 0)
    if case in ("no_poll", "lost_receipt"):
        with pytest.raises(ValueError):
            c.resume(status)
        assert len(r.starts) == 1


@pytest.mark.parametrize("when", ["2026-12-24T01:20", "2026-12-24T09:58", "2026-12-24T11:20"])
def test_exclude_schedule_races(rig, monkeypatch, when):
    c, r = rig.controller, rig
    now = datetime.fromisoformat(when).replace(tzinfo=api._BJT)
    monkeypatch.setattr(api.time, "time", lambda: now.timestamp())
    monkeypatch.setattr(api.time, "localtime", lambda t: datetime.fromtimestamp(t, api._BJT).timetuple())
    c.config.update(invite_day_hour=10, products_sync_hours=24)
    with pytest.raises(ValueError):
        c.pause(r.status())
    assert not r.received
    if now.hour > 9:
        f = r.home / "platform/invite-day.json"
        f.write_text(json.dumps(dict(date=str(now.date()), ended=True, tell_pending=True)))
        with pytest.raises(ValueError):
            c.preflight()
        f.write_text(json.dumps(dict(date=str(now.date()), ended=True, tell_pending=False)))
        assert c.preflight()["polling"]


def test_unreviewed_program_rejected(rig):
    with pytest.raises(ValueError):
        api.Controller(rig.site, dict(changed_files=["tools/claude_relay/worker.py"]), rig.received.append)
    with pytest.raises(ValueError):
        rig.controller.bind({})


def test_recheck_pending_and_in_progress_business_when_held(rig):
    r = rig
    bot = r.site["bot_db"]
    _sql(bot, "INSERT INTO action_packets(deal_id,party_id,chat_id,status,created_at) "
              "VALUES (1,1,'secret','pending',1)")
    r.controller.pause(r.status())
    _sql(bot, "UPDATE action_packets SET meta=?", '{"auto_at":321}')
    with pytest.raises(ValueError, match="自动执行"):
        r.status()
    _sql(bot, "UPDATE action_packets SET meta='{}'")
    _sql(bot, "INSERT INTO friend_adds(source,state,created_at,updated_at) VALUES ('test','adding',1,1)")
    with pytest.raises(ValueError, match="加好友"):
        r.status()


def test_launch_rejected_can_recover_on_next_confirmed_restore(rig, monkeypatch):
    r = rig
    r.controller.pause(r.status())
    def refused(*args):
        raise api.win.NotCreated("refused")
    with monkeypatch.context() as patch:
        patch.setattr(api.win, "launch", refused)
        with pytest.raises(ValueError, match="refused"):
            r.controller.resume(r.status())
    assert not r.starts and r.received[-1]["phase"] == "held"
    r.controller.close()
    r.controller = r.create()
    r.controller.bind(r.received[-1])
    r.controller.pause(r.status())
    r.controller.resume(r.status())
    assert r.starts == [92]


def test_busy_after_restart_waits_for_original_instance_only(rig, monkeypatch):
    r = rig
    r.controller.pause(r.status())
    observe = api.win.observe
    busy = []
    def working(*args):
        worker = observe(*args)
        if worker and worker["pid"] == NEW["pid"] and not busy:
            busy.append(worker["pid"])
            raise api.win.Busy(api.identity(worker))
        return worker
    monkeypatch.setattr(api.win, "observe", working)
    r.controller.resume(r.status())
    assert busy == [NEW["pid"]] and r.starts == [92]
