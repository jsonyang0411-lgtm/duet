"""Synthetic worker evidence. On Windows also verify a disposable lock and a loopback-only peer."""
from __future__ import annotations

import ctypes
import json
import os
import socket
import struct
import subprocess
import sys
import threading
from pathlib import Path
from types import SimpleNamespace

import pytest

from tools import deploy_prm_windows as win


@pytest.mark.skipif(sys.platform != "win32", reason="Windows lock and TCP owner APIs")
def test_native_disposable_lock_peer_and_exit(tmp_path):
    # No worker, production files, token or gateway. The child closes on EOF even if a check fails.
    root = tmp_path.resolve()
    script = """
import msvcrt, os, socket, sys
with open('worker-prm.lock', 'a') as f:
    os.lseek(f.fileno(), 0, 0)
    msvcrt.locking(f.fileno(), msvcrt.LK_NBLCK, 1)
    with socket.create_connection(('127.0.0.1', int(sys.argv[1])), timeout=30) as client:
        client.sendall(os.getpid().to_bytes(4, 'little'))
        client.recv(1)
"""
    with socket.socket(socket.AF_INET) as listener:
        listener.bind(("127.0.0.1", 0))
        listener.listen()
        listener.settimeout(20)
        port = listener.getsockname()[1]
        with subprocess.Popen([sys.executable, "-I", "-B", "-c", script, str(port)], cwd=root,
                              stdin=subprocess.DEVNULL, creationflags=subprocess.CREATE_NO_WINDOW) as child:
            conn, addr = listener.accept()
            with conn:
                conn.settimeout(20)
                with conn.makefile("rb") as stream:
                    pid = int.from_bytes(stream.read(4), "little")
                assert win.rt._held(root / "worker-prm.lock")
                win.check_owner(root, pid)
                assert win._connection(pid, port, os.getpid()) == addr[1]
                finish = threading.Timer(1, conn.shutdown, (socket.SHUT_WR,))
                finish.start()
                try:
                    assert win.wait_exit(pid, 10) == 0
                finally:
                    finish.cancel()
                    finish.join()
        assert child.returncode == 0
        assert not win.rt._held(root / "worker-prm.lock")


PARENT, PID, DESKTOP, PORT, LOCAL = 103, 105, 401, 8123, 53210
IP = b"\x7f\0\0\1"
CLIENT = (PID, IP, LOCAL, IP, PORT)
SERVER = (DESKTOP, IP, PORT, IP, LOCAL)
SCRIPT = (Path(__file__).resolve().parents[1] / win._START).read_bytes()


def process(pid, exe, cmd, ppid=0):
    return dict(pid=pid, exe=str(exe), name=exe.name, ppid=ppid, birth=pid * 100, cmd=cmd)


class Machine:
    def __init__(self, root):
        self.root = root
        self.cmd = root / "System32/cmd.exe"
        self.repo = root / "代码 folder"
        self.home = root / "test-home"
        self.python = root / "Python 3/python.exe"
        self.script = self.repo / win._START
        self.worker = self.repo / win._WORKER
        self.lock = self.home / "worker-prm.lock"
        for path in (self.cmd, self.python, self.script, self.worker, self.home / "config.json", self.lock):
            path.parent.mkdir(exist_ok=True, parents=True)
            path.write_bytes(SCRIPT if path == self.script else b"fixture")
        self.args = ["python", "-X", "utf8", str(win._WORKER), "--stay-awake", "--kinds", "prm"]
        self.procs = {PARENT: process(PARENT, self.cmd, f'{self.cmd} /c ""{self.script}" "'),
                      PID: process(PID, self.python, json.dumps(self.args), PARENT)}
        self.rows = [CLIENT, SERVER]
        self.launched = []

    def observe(self, desktop=DESKTOP):
        return win.observe(self.procs, self.repo, self.python, self.home, PORT, desktop)

    def launch(self):
        return win.launch(self.repo, self.python, self.home)

    def popen(self, line, **kwargs):
        self.launched.append((line, kwargs))
        return SimpleNamespace(pid=PARENT)


@pytest.fixture
def machine(tmp_path, monkeypatch):
    m = Machine(tmp_path.resolve())
    monkeypatch.setattr(win, "_system_cmd", lambda: m.cmd)
    monkeypatch.setattr(win.rt, "_argv", json.loads)
    monkeypatch.setattr(win, "subprocess", SimpleNamespace(Popen=m.popen, CREATE_NEW_CONSOLE=16))
    # No test may read a real socket table, inspect a lock or launch an executable.
    monkeypatch.setattr(win, "ctypes", SimpleNamespace(**{k: getattr(ctypes, k) for k in (
        "c_uint32", "byref", "create_string_buffer", "create_unicode_buffer", "c_wchar_p", "c_void_p")}))
    monkeypatch.setattr(win, "_rows", lambda family: m.rows if family == socket.AF_INET else [])
    return m


def test_only_sanitized_identity_and_matching_loopback_are_reported(machine):
    m = machine
    assert m.observe() == dict(pid=PID, birth=PID * 100, parent=PARENT, parent_birth=PARENT * 100, connection=LOCAL)
    m.args[0], m.args[3] = str(m.python), str(m.worker)
    m.procs[PID]["cmd"] = json.dumps(m.args)
    m.rows.clear()
    assert m.observe(0)["connection"] == 0
    del m.procs[PID]
    assert m.observe() is None  # terminal script pause
    m.procs.clear()
    m.script.unlink()
    assert m.observe() is None


@pytest.mark.parametrize("change", [
    "other-worker", "child", "sibling", "wrong-parent", "missing-parent", "pid-reused", "birth-missing",
    "wrong-python", "other-script", "modified-start", "extra-cmd", "cmd-copy", "wrong-cmd",
    "missing-config", "unknown-path", "prm-admin", "extra-flag", "wrong-interpreter", "hidden-module",
    "sync", "bad-executable", "wrong-home", "wrong-start", "old-launcher-retrying",
])
def test_ambiguous_or_busy_tree_fails_closed(machine, change):
    m = machine
    proc, parent = m.procs[PID], m.procs[PARENT]
    if change == "other-worker":
        m.procs[200] = {**proc, "pid": 200}
    elif change in ("child", "sibling"):
        m.procs[201] = process(201, m.root / "other.exe", None, PID if change == "child" else PARENT)
    elif change == "wrong-parent":
        proc["ppid"] = DESKTOP
    elif change == "missing-parent":
        del m.procs[PARENT]
    elif change == "pid-reused":
        parent["birth"] = proc["birth"] + 1
    elif change == "birth-missing":
        proc["birth"] = None
    elif change == "wrong-python":
        proc["exe"] = str(m.root / "python.exe")
    elif change == "other-script":
        m.args[3] = str(m.root / "worker.py")
    elif change == "modified-start":
        m.script.write_bytes(SCRIPT + b"\r\necho surprise\r\n")
    elif change == "extra-cmd":
        parent["cmd"] += " && echo private"
    elif change == "cmd-copy":
        parent["exe"] = str(m.root / "cmd.exe")
    elif change == "wrong-cmd":
        parent["cmd"] = parent["cmd"].replace("/c", "/k")
    elif change == "missing-config":
        (m.home / "config.json").unlink()
    elif change == "unknown-path":
        m.args[3] = "worker.py"
    elif change == "prm-admin":
        m.args[-1] = "admin,prm"
    elif change == "extra-flag":
        m.args += ["--config", "private"]
    elif change == "wrong-interpreter":
        m.args[0] = str(m.root / "python.exe")
    elif change == "hidden-module":
        m.args = ["python", "-m", "tools.claude_relay.worker"]
    elif change == "sync":
        m.args = m.args[:4] + ["--sync-products"]
    elif change == "bad-executable":
        proc["name"] = "other.exe"
    elif change == "wrong-home":
        m.home = m.root / "unknown"
    elif change == "wrong-start":
        parent["cmd"] = f'cmd.exe /c "{win._START}"'
    else:
        del m.procs[PID]
        m.procs[201] = process(201, m.root / "timeout.exe", None, PARENT)
    proc["cmd"] = json.dumps(m.args)
    with pytest.raises(ValueError) as exc:
        m.observe()
    assert not m.launched and "private" not in str(exc.value) and str(m.root) not in str(exc.value)


@pytest.mark.parametrize("rows,desktop", [
    ([CLIENT], DESKTOP), ([CLIENT, SERVER], 0), ([CLIENT, SERVER], DESKTOP + 1),
    ([CLIENT, SERVER, CLIENT], DESKTOP), ([CLIENT, SERVER, SERVER], DESKTOP),
    ([(PID, IP, LOCAL, IP, 99)], DESKTOP),
    ([(PID, IP, LOCAL, b"\xc0\xa8\0\1", PORT)], DESKTOP),
])
def test_unverified_connections_are_rejected(machine, rows, desktop):
    machine.rows = rows
    with pytest.raises(ValueError):
        machine.observe(desktop)


def test_ipv4_ipv6_tables_and_size_race(monkeypatch, machine):
    ip6 = b"\0" * 15 + b"\1"

    def table(buf, size, order, family, kind, reserved):
        assert not order and kind == 4 and reserved == 0
        local, remote = socket.htons(LOCAL), socket.htons(PORT)
        if family == socket.AF_INET:
            rows = struct.pack("<I4sI4sII", 5, IP, local, IP, remote, PID)
            rows += struct.pack("<I4sI4sII", 6, IP, local, IP, remote, PID)
        else:
            rows = struct.pack("<16sII16sIIII", ip6, 0, local, ip6, 0, remote, 5, PID)
        body = struct.pack("<I", 2 if family == socket.AF_INET else 1) + rows
        if buf is None or len(buf) < len(body):
            size._obj.value = 4 if buf is None else len(body)
            return 122
        buf.raw = body
        return 0

    monkeypatch.setattr(win.ctypes, "windll", SimpleNamespace(iphlpapi=SimpleNamespace(GetExtendedTcpTable=table)),
                        raising=False)
    assert list(_native_rows(socket.AF_INET)) == [CLIENT]
    assert list(_native_rows(socket.AF_INET6)) == [(PID, ip6, LOCAL, ip6, PORT)]
    win.ctypes.windll.iphlpapi.GetExtendedTcpTable = lambda *args: 5
    with pytest.raises(ValueError):
        list(_native_rows(socket.AF_INET))


_native_rows = win._rows


@pytest.mark.parametrize("fail", ["", "session", "register", "more", "none", "pid", "permission", "end"])
def test_restart_manager_refuses_unknown_or_shared_locks(monkeypatch, machine, fail):
    ended = []

    class Manager:
        def RmStartSession(self, session, flags, key):
            assert not flags and len(key) == 33
            session._obj.value = 7
            return int(fail == "session")

        def RmRegisterResources(self, session, count, files, *rest):
            assert session.value == 7 and count == 1 and files[0] == str(machine.lock)
            return int(fail == "register")

        def RmGetList(self, session, needed, count, info, reasons):
            assert count._obj.value == 1
            info._obj.pid = PID + int(fail == "pid")
            count._obj.value = int(fail != "none")
            if fail == "permission":
                raise PermissionError("private")
            return 234 if fail == "more" else 0

        def RmEndSession(self, session):
            ended.append(session.value)
            return int(fail == "end")

    monkeypatch.setattr(win.ctypes, "WinDLL", lambda name, winmode: Manager(), raising=False)
    if fail:
        with pytest.raises(ValueError) as exc:
            win.check_owner(machine.home, PID)
        assert "private" not in str(exc.value)
    else:
        win.check_owner(machine.home, PID)
    assert ended == ([] if fail == "session" else [7])


def test_one_pinned_launch_with_no_environment_overrides_or_untrusted_shell(monkeypatch, machine):
    m = machine
    monkeypatch.setattr(win, "os", SimpleNamespace(environ={"WEBOT_PYTHON": "bad", "Path": "keep",
        "CLAUDE_RELAY_HOME": "bad-home", "RELAY_URL": "bad-url", "relay_token": "private", "PYTHONPATH": "bad-path"}))
    assert m.launch() == PARENT
    (line, kwargs), = m.launched
    assert kwargs == dict(executable=str(m.cmd), cwd=m.repo, creationflags=16, close_fds=True,
                          env=dict(Path="keep", WEBOT_PYTHON=str(m.python), CLAUDE_RELAY_HOME=str(m.home)))
    assert line == f'"{m.cmd}" /d /v:off /s /c ""{m.script}""'
    m.procs[PARENT]["cmd"] = line
    assert m.observe()["parent"] == PARENT


@pytest.mark.parametrize("name", ["repo&echo", "repo%xx%", "repo!xx!", "repo^x"])
def test_unsafe_launch_path_never_starts_process(tmp_path, name, machine):
    m = Machine(tmp_path.resolve() / name)
    with pytest.raises(ValueError, match="特殊字符"):
        m.launch()
    assert not machine.launched


def test_launch_failure_is_redacted_and_not_retried(monkeypatch, machine):
    attempts = []

    def fail(*args, **kwargs):
        attempts.append(1)
        raise OSError("private")

    monkeypatch.setattr(win.subprocess, "Popen", fail)
    with pytest.raises(ValueError) as exc:
        machine.launch()
    assert attempts == [1] and "private" not in str(exc.value)


@pytest.mark.parametrize("case", ["ok", "nonzero", "open", "timeout", "failed", "query", "close"])
def test_wait_exit_only_observes_and_closes_the_same_process(monkeypatch, machine, case):
    events = []
    value = 0x123456789 if ctypes.sizeof(ctypes.c_void_p) == 8 else 0x12345

    def open_process(access, inherit, pid):
        assert open_process.restype == ctypes.c_void_p
        events.append(("open", access, inherit, pid))
        return None if case == "open" else value

    def wait(handle, timeout):
        events.append(("wait", handle.value, timeout.value))
        return {"timeout": 258, "failed": -1}.get(case, 0)

    def query(handle, exit_code):
        events.append(("query", handle.value))
        exit_code._obj.value = 75 if case == "nonzero" else 0
        return case != "query"

    def close(handle):
        events.append(("close", handle.value))
        return case != "close"

    kernel = SimpleNamespace(OpenProcess=open_process, WaitForSingleObject=wait,
                             GetExitCodeProcess=query, CloseHandle=close)
    monkeypatch.setattr(win.ctypes, "WinDLL", lambda name, use_last_error: kernel, raising=False)
    if case in ("ok", "nonzero"):
        assert win.wait_exit(PID, 75) == (75 if case == "nonzero" else 0)
    else:
        with pytest.raises(ValueError):
            win.wait_exit(PID, 75)
    expected = [("open", 0x101000, False, PID)]
    if case != "open":
        expected.append(("wait", value, 75000))
        if case not in ("timeout", "failed"):
            expected.append(("query", value))
        expected.append(("close", value))
    assert events == expected
