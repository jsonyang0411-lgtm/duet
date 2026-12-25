"""Offline probe B. All subprocesses and grants are synthetic."""
import io
import json
import os
import signal
import sys
import threading

import pytest

from tools import probe_ipc_revoke as probe


@pytest.mark.parametrize("case", probe.CASES)
@pytest.mark.parametrize("mode", probe.MODES)
def test_real_desktop_and_worker(case, mode):
    row = probe.measure(case, mode)
    assert row["pid"] != row["parent"]
    assert row["revoke_ns"] > 0
    assert row["reason"] == ("restart" if case == "restart" else "eof")
    killed = 1 if os.name == "nt" else -signal.SIGKILL
    assert row["exit_code"] == {"kill": killed, "crash": 1}.get(case, 0)
    if case == "restart":
        assert row["fresh_pid"] not in (row["pid"], row["parent"])
        assert row["fresh_ns"] >= row["revoke_ns"]


def test_open_writer_prevents_eof_until_last_copy_closes():
    grant = probe.Grant()
    assert grant.arm(b"D")
    assert not grant.arm(b"A")
    read, write = os.pipe()
    copy = os.dup(write)
    os.close(write)
    started = threading.Event()
    result = []

    def listen():
        started.set()
        result.append(probe.await_loss(read, grant))

    reader = threading.Thread(target=listen, daemon=True)
    reader.start()
    try:
        assert started.wait(2)
        reader.join(0.08)
        assert reader.is_alive()
        assert grant.snapshot() == (True, False)
    finally:
        os.close(copy)
        reader.join(2)
        os.close(read)
    assert result == ["eof"]
    assert grant.snapshot() == (False, False)
    assert not grant.arm(b"A") and not grant.arm(b"D")


@pytest.mark.parametrize("bad", [b"A", b"?", PermissionError("busy"), OSError("broken")])
def test_invalid_channel_is_terminal(monkeypatch, bad):
    grant = probe.Grant()
    assert grant.arm(b"A")

    def read(*_):
        if isinstance(bad, Exception):
            raise bad
        return bad

    with monkeypatch.context() as patch:
        patch.setattr(probe.os, "read", read)
        with pytest.raises(ValueError if isinstance(bad, bytes) else type(bad)):
            probe.await_loss(0, grant)
    assert grant.snapshot() == (False, False)
    assert not grant.arm(b"D")


@pytest.mark.parametrize("change", [
    dict(pid=2), dict(pid=True), dict(event="ready"), dict(delegated=True),
    dict(daily=True), dict(delegated=0), dict(daily=None),
])
def test_reject_wrong_identity_flags_or_order(change):
    event = dict(pid=1, event="cleared", delegated=False, daily=False)
    with pytest.raises(ValueError):
        probe.check_event({**event, **change}, "cleared", 1)


class Fixture:
    pid = 123

    def __init__(self, lines, rc):
        self.stdin = io.BytesIO()
        self.stdout = io.BytesIO(b"".join(line + b"\n" for line in lines))
        self.rc = rc

    def __enter__(self):
        return self

    def __exit__(self, *_):
        self.stdin.close()
        self.stdout.close()

    def poll(self):
        return None

    def wait(self, timeout):
        return self.rc

    def kill(self):
        pass


def event(name, **extra):
    return json.dumps(dict(event=name, pid=234, delegated=name == "ready",
                           daily=False, **extra)).encode()


@pytest.mark.parametrize("case, tail, rc, expected", [
    ("close", [], 0, "ValueError"),
    ("close", [b"PermissionError: denied"], 1, "PermissionError"),
    ("crash", [event("cleared", reason="eof"), event("denied")], 1, "ValueError"),
    ("kill", [event("cleared", reason="eof"), event("denied")], 0, "ValueError"),
    ("restart", [event("cleared", reason="restart"), event("denied"),
                 event("boot", parent=123), event("manual")], 0, "ValueError"),
])
def test_missing_or_misleading_evidence(monkeypatch, case, tail, rc, expected):
    fixture = Fixture([event("boot", parent=123), event("ready"), *tail], rc)
    monkeypatch.setattr(probe, "spawn", lambda *a, **kw: fixture)
    assert probe.trial(case, 1)["error"] == expected


def test_nearest_rank_threshold_and_incomplete_series():
    rows = [dict(case="close", round=i, revoke_ns=1) for i in range(1, 21)]
    rows[-1]["revoke_ns"] = 200_000_000
    rows[-2]["revoke_ns"] = 49_999_999
    group = probe.summarize(rows)["close"]
    assert group["ok"] and group["p95_ns"] == 49_999_999
    assert group["max_ns"] == 200_000_000
    rows[-2]["revoke_ns"] += 1
    assert not probe.summarize(rows)["close"]["ok"]
    rows[-1]["round"] = 1
    assert "p95_ns" not in probe.summarize(rows)["close"]
    assert "p95_ns" not in probe.summarize(rows[:19])["close"]


def test_permission_error_is_reported_and_stops_after_batch(monkeypatch):
    def denied(*args):
        raise PermissionError("synthetic")

    monkeypatch.setattr(probe, "measure", denied)
    report = probe.benchmark()
    assert not report["ok"]
    assert len(report["trials"]) == 4
    for group in report["summary"].values():
        assert group == dict(valid=0, ok=False, permission_errors=1)
    assert "未计" in probe.markdown(report)


def test_never_overwrite_existing_report(tmp_path, monkeypatch):
    existing = tmp_path / "report.json"
    existing.write_bytes(b"keep")
    monkeypatch.setattr(sys, "argv", ["probe", "--output", str(tmp_path)])
    with pytest.raises(FileExistsError):
        probe.main()
    assert existing.read_bytes() == b"keep"


def test_report_preserves_each_round_and_separates_restart_time(monkeypatch, tmp_path):
    def success(case, mode):
        times = dict(revoke_ns=3_000_000)
        if case == "restart":
            times["fresh_ns"] = 90_000_000
        return times

    output = tmp_path / "new"
    monkeypatch.setattr(probe, "measure", success)
    monkeypatch.setattr(sys, "argv", ["probe", "--output", str(output)])
    assert probe.main() == 0
    data = json.loads((output / "report.json").read_text(encoding="utf-8"))
    assert data["ok"] and len(data["trials"]) == 80
    for case in probe.CASES:
        sample = [r for r in data["trials"] if r["case"] == case]
        assert [r["mode"] for r in sample] == ["delegated", "daily"] * 10
        assert data["summary"][case]["p95_ns"] == 3_000_000
    assert data["summary"]["restart"]["fresh_p95_ns"] == 90_000_000
    assert "90.0000" in (output / "report.md").read_text(encoding="utf-8")
