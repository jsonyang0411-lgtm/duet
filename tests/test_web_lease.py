"""Only disposable leases and synthetic heartbeats. Faults start after a successful grant."""
import errno
import json
import math
import os
import threading
import time
from pathlib import Path
from types import SimpleNamespace

import pytest

from src.agent import watch_instance as lease
from src.web import agent_supervisor as sup
from test_web_desktop import SOURCE, manager, wait


def heartbeat(s, age=0):
    (s.agent_home / "live_status.json").write_text(json.dumps(dict(
        schema_version=1, state="running", pid=s.child.pid, heartbeat_at=time.time()-age)))


def authorize(s):
    heartbeat(s)
    assert s.set_delegation(s.delegation_target())
    assert s.renew_at > 0 and s.delegated()
    s.renew_at = 0


@pytest.fixture
def active(tmp_path, monkeypatch):
    s = sup.Supervisor(tmp_path, tmp_path, lambda: None, probe=lambda *_: SOURCE)
    s.config_file.write_text("{}")
    s.agent_home.mkdir()
    s.lease = tmp_path / "lease.json"
    s.child = SimpleNamespace(pid=123, poll=lambda: None)
    s.state, s.launched_at = "running", s.clock()
    record = dict(id="a"*32, delegation=1, launch=sup.LAUNCH, pid=s.child.pid)
    monkeypatch.setattr(s, "instance", lambda: record)
    assert s.check_link()
    authorize(s)
    return s


def test_renew_on_same_clock_tick_across_float_boundary(active, monkeypatch):
    # A coarse monotonic clock can still read 502.046 on immediate validation.
    # (502.046 + 10) - 502.046 rounds to 10.000000000000057.
    now = 502.046
    monkeypatch.setattr(lease, "lease_clock", lambda: now)
    s = active
    s.renew()
    s.renew_at = 0
    s.tick()
    assert s.renew_at > 0 and s.delegated()
    record = json.loads(s.lease.read_text())
    assert record["until"] == now + lease.LIFETIME
    for invalid in (now, math.nextafter(record["until"], math.inf)):
        s.lease.write_text(json.dumps(dict(record, until=invalid)))
        assert not lease.read_grant(s.lease, s.bound)
    s.lease.write_text(json.dumps(record))
    (s.lease.parent / s.granted).touch()
    s.tick()
    assert not s.granted and not s.lease.exists()


def interrupt(s, patch, stage, fault):
    calls = []
    def inject():
        calls.append(stage)
        fault(len(calls))

    if stage == "replace":
        replace = os.replace
        def publish(src, dst):
            if dst == s.lease:
                inject()
            return replace(src, dst)
        patch.setattr(os, "replace", publish)
    else:
        method = "read_text" if stage == "read" else "write_text"
        original = getattr(Path, method)
        def access(path, *args, **kwargs):
            if path == (s.lease if stage == "read" else s.lease.with_suffix(".tmp")):
                inject()
            return original(path, *args, **kwargs)
        patch.setattr(Path, method, access)
    return calls


def busy():
    raise PermissionError(errno.EACCES, "busy")


@pytest.mark.parametrize("stage", ["normal", "read", "write", "replace"])
def test_first_renewal_with_live_reader(manager, monkeypatch, stage):
    s = manager
    s.start()
    wait(lambda: s.state == "running")
    with s.lock:
        authorize(s)
        assert s.child.poll() is None and s.delegation_target() == s.bound
        assert s.link["ok"] and s._healthy_for_grant()
        token, instance = s.granted, s.bound
        before = json.loads(s.lease.read_text())["until"]
        wait(lambda: (s.home / "delegated").exists())
        with monkeypatch.context() as patch:
            calls = [] if stage == "normal" else interrupt(s, patch, stage, lambda n: busy() if n == 1 else None)
            s.tick()
        assert stage == "normal" or calls
        assert s.renew_at > 0 and s.delegated()
        assert lease.read_grant(s.lease, instance) == token
        assert json.loads(s.lease.read_text())["until"] >= before
        assert not s.lease.with_suffix(".tmp").exists()


@pytest.mark.parametrize("stage", ["read", "write", "replace"])
@pytest.mark.parametrize("error", [errno.EACCES, errno.EIO])
def test_io_failure_is_bounded_and_denies(active, monkeypatch, stage, error):
    s = active
    token, instance = s.granted, s.bound
    def fault(n):
        raise OSError(error, "fixture")
    with monkeypatch.context() as patch:
        calls = interrupt(s, patch, stage, fault)
        s.tick()
    assert not s.granted and not s.bound and not lease.read_grant(s.lease, instance)
    assert not s.lease.with_suffix(".tmp").exists()
    assert 1 < len(calls) <= 6 if error == errno.EACCES else len(calls) == 1
    assert any(stage in line and f"errno={error}" in line for line in s.logs)
    assert token not in str(s.logs) and str(s.lease) not in str(s.logs)


@pytest.mark.parametrize("change", [
    "revoked", "expired", "instance", "pid", "launch", "heartbeat", "source", "probe",
    "exit", "stopping", "stop_file", "closing", "corrupt", "other_token", "other_instance",
])
def test_loss_during_replace_retry_never_revives(active, monkeypatch, change):
    s = active
    token, instance = s.granted, s.bound
    record = s.instance()
    other = dict(token="f"*32, instance=instance, until=lease.lease_clock()+8)
    def fault(n):
        assert n == 1, "attempted a second publish after invalidation"
        if change == "revoked":
            (s.lease.parent / token).touch()
        elif change == "expired":
            later = lease.lease_clock() + 11
            monkeypatch.setattr(lease, "lease_clock", lambda: later)
        elif change == "instance":
            record["id"] = "d"*32
        elif change == "pid":
            record["pid"] += 1
        elif change == "launch":
            record["launch"] = "external"
        elif change == "heartbeat":
            heartbeat(s, 16)
        elif change == "source":
            s.link["ok"] = False
        elif change == "probe":
            s.probe = lambda *_: "e"*32
        elif change == "exit":
            s.child.poll = lambda: 1
        elif change == "stopping":
            s.stopping = True
        elif change == "stop_file":
            lease.request_file(s, record).touch()
        elif change == "closing":
            s.closing.set()
        elif change == "corrupt":
            s.lease.write_text("{")
        else:
            if change == "other_instance":
                other["instance"] = "c"*32
            s.lease.write_text(json.dumps(other))
        busy()
    calls = interrupt(s, monkeypatch, "replace", fault)
    s.tick()
    assert calls == ["replace"] and not s.granted and not s.bound
    assert not s.lease.with_suffix(".tmp").exists()
    if change.startswith("other_"):
        assert json.loads(s.lease.read_text()) == other
    if change == "revoked":
        assert (s.lease.parent / token).exists()
    assert lease.read_grant(s.lease, instance) != token


def test_reader_holds_file_until_first_replace_finishes(active, monkeypatch):
    s = active
    opened, release, closed = threading.Event(), threading.Event(), threading.Event()
    def hold():
        with s.lease.open("rb") as stream:
            stream.read()
            opened.set()
            release.wait(5)
        closed.set()
    thread = threading.Thread(target=hold)
    thread.start()
    replace = os.replace
    denied = []
    def publish(src, dst):
        if dst == s.lease and not release.is_set():
            try:
                if os.name != "nt":
                    busy()  # POSIX allows replacing open files.
                return replace(src, dst)
            except PermissionError as exc:
                denied.append(exc.errno)
                raise
            finally:
                release.set()
                assert closed.wait(2)
        return replace(src, dst)
    try:
        assert opened.wait(2)
        monkeypatch.setattr(os, "replace", publish)
        s.tick()
        assert denied and s.renew_at > 0 and s.delegated()
    finally:
        release.set()
        thread.join(3)


def test_one_publish_despite_busy_readback(active, monkeypatch):
    s = active
    replace = os.replace
    writes = []
    def record(src, dst):
        writes.append(dst)
        return replace(src, dst)
    monkeypatch.setattr(os, "replace", record)
    denied = []
    def fault(n):
        if writes and not denied:
            denied.append(n)
            busy()
    interrupt(s, monkeypatch, "read", fault)
    s.tick()
    assert denied and writes == [s.lease] and s.delegated() and s.renew_at > 0


def test_pending_request_cannot_undo_revocation(active, monkeypatch):
    s = active
    s.owner_request = s.lease.with_suffix(".request")
    def fault(n):
        (s.lease.parent / s.granted).touch()
        s.owner_request.write_text(json.dumps(dict(instance=s.bound, token="f"*32, until=lease.lease_clock()+8)))
        busy()
    interrupt(s, monkeypatch, "write", fault)
    s.tick()
    s.tick()
    assert not s.granted and not s.lease.exists() and not s.owner_request.exists()


def test_cleanup_never_deletes_replacement(active, monkeypatch):
    s = active
    old = s.granted
    other = dict(token="f"*32, instance=s.bound, until=lease.lease_clock()+8)
    unlink = Path.unlink
    def contest(path, **kwargs):
        if path == s.lease:
            assert not lease.read_grant(path, s.bound)
            path.write_text(json.dumps(other))
            busy()
        return unlink(path, **kwargs)
    monkeypatch.setattr(Path, "unlink", contest)
    s.withdraw()
    assert (s.lease.parent / old).exists() and json.loads(s.lease.read_text()) == other
    assert not (s.lease.parent / other["token"]).exists()


def test_stop_while_waiting_for_lock(active, monkeypatch):
    s = active
    def fault(n):
        s.stop_requested.set()
        busy()
    calls = interrupt(s, monkeypatch, "replace", fault)
    s.tick()
    assert len(calls) == 1 and not s.granted and not s.lease.exists()


def test_worker_rechecks_marker_after_busy_read(active, monkeypatch):
    s = active
    def fault(n):
        if n == 1:
            (s.lease.parent / s.granted).touch()
            busy()
    calls = interrupt(s, monkeypatch, "read", fault)
    assert not lease.read_grant(s.lease, s.bound) and len(calls) == 2


def test_retry_deadline_never_extends_lease(active, monkeypatch):
    s = active
    def fault(n):
        later = time.monotonic() + 1
        monkeypatch.setattr(sup.time, "monotonic", lambda: later)
        busy()
    calls = interrupt(s, monkeypatch, "replace", fault)
    s.tick()
    assert calls == ["replace"] and not s.granted and not s.lease.exists()
    assert any("timeout" in line for line in s.logs)


def test_explicit_new_request_after_completed_revoke(active):
    s = active
    old, instance = s.granted, s.bound
    (s.lease.parent / old).touch()
    assert not lease.read_grant(s.lease, instance)
    s.owner_request = s.lease.with_suffix(".request")
    s.owner_request.write_text(json.dumps(dict(instance=instance, token="f"*32, until=lease.lease_clock()+8)))
    s.tick()
    assert s.granted == "f"*32 and s.delegated()
    assert (s.lease.parent / old).exists() and not s.owner_request.exists()
