"""Synthetic desktop observations plus disposable SQLite handle checks on Windows."""
import hashlib
import json
import os
import socket
import sqlite3
import struct
import subprocess
import sys
import threading
import time
from contextlib import closing, contextmanager
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import Mock

import pytest

from tools import deploy_runtime as rt


def put(path, obj):
    path.parent.mkdir(exist_ok=True, parents=True)
    path.write_text(json.dumps(obj), encoding="utf-8")


def process(pid, exe, argv, parent=0):
    return dict(pid=pid, ppid=parent, name=Path(exe).name, exe=str(exe),
                cmd=json.dumps([str(exe), *map(str, argv)]), birth=pid + 1000)


OWNER, WORKER = 41_000_001, 41_000_002
SOURCE, ADMIN = "a" * 32, "owner-private"
TOKEN = "super-secret"


class Machine:
    def __init__(self, tmp):
        self.tmp = tmp
        self.clock, self.posts, self.gets = 1_800_000_000, [], []
        self.status, self.fail, self.on_sleep = {}, {}, None
        self.processes, self.listeners, self.locks = {}, [], set()
        self.site = {k: str(tmp / k) for k in ("repo", "home", "workspace", "assets", "sheets")}
        self.exe, self.py = tmp / "bin/webot.exe", tmp / "Python 路径/python.exe"
        self.exe.parent.mkdir()
        self.exe.write_bytes(b"test fixture")
        self.agent = tmp / "home/agent"
        self.config = tmp / "home/config.json"
        self.site.update(live_exe=str(self.exe), python=str(self.py), config=str(self.config),
                         gateway_config=str(self.exe.parent / ".env"), assistant=str(tmp / "home/assistant.json"),
                         relay_db=str(tmp / "relay.db"), bot_db=str(tmp / "prm.db"))
        self.cfg = dict(relay_url="http://localhost:8379", token=TOKEN)
        put(self.config, self.cfg)
        self.watch = dict(source_id=SOURCE, admin={"ref": ADMIN}, cursor=0, recovery="", recent=False, auto={},
                          autonomy={"mode": "manual"})
        put(self.agent / "watch.json", self.watch)
        self.head = tmp / "repo/.git/refs/heads/win-worker"
        self.head.parent.mkdir(parents=True)
        self.head.write_text("a" * 40)
        (tmp / "repo/.git/HEAD").write_text("ref: refs/heads/win-worker\n")
        self.settings = dict(ok=True, agent_repo_dir=self.site["repo"], agent_python=str(self.py))
        self.manager = dict(state="running", delegated=False, can_daily=True, can_delegate=True, gateway={"ok": True})
        self.health = dict(ok=True, features=["chat_peek:1", "agent_events:1", "agent_send:1"],
                           agent=dict(admin_ref=ADMIN, source_probe=True, source_id=SOURCE))
        self.event = dict(probe=True, source_id=SOURCE)
        self.ui = {"desktop.version": b"webot-desktop-5\n",
                   "index.html": b'<script src="/assets/a.js"></script><link href="/assets/b.css">',
                   "favicon.png": b"icon", "logo-1024.png": b"big", "logo-128.png": b"small",
                   "assets/a.js": b"script", "assets/b.css": b"style"}
        self.processes[OWNER - 1] = process(OWNER - 1, self.exe, [])
        self.processes[OWNER] = process(OWNER, self.exe, [], OWNER - 1)
        self.listeners.append(dict(pid=OWNER, address="127.0.0.1", port=7327))
        self.action("/api/start")
        self.action("/api/agent/start")

    def sleep(self, seconds):
        self.clock += seconds
        if self.on_sleep:
            self.on_sleep()

    def action(self, path):
        if path == "/api/start":
            self.listeners.append(dict(pid=OWNER, address="0.0.0.0", port=8379))
            self.status.update(running=True, db_ok=True, error="")
            self.health["agent"]["last_poll_at"] = None
        elif path == "/api/stop":
            self.listeners[:] = [x for x in self.listeners if x["port"] != 8379]
            self.status["running"] = False
        elif path == "/api/agent/stop":
            self.locks.remove("watch.lock")
            self.manager["state"] = "stopped"
            self.live["fresh"] = False
            del self.processes[self.worker]
            (self.agent / "watch.instance").unlink()
        elif path == "/api/agent/start":
            self.health["agent"]["last_poll_at"] = self.clock
            self.worker = getattr(self, "worker", WORKER - 1) + 1
            pid = self.worker
            self.manager["state"] = "running"
            self.processes[pid] = process(pid, self.py, ["-X", "utf8", "-m", "src.agent.watch"], OWNER)
            paths = [os.path.normcase(str(Path(self.site[x]).resolve())) for x in ("repo", "config")]
            owner = hashlib.sha256(repr(paths).encode()).hexdigest()
            self.record = dict(pid=pid, owner=owner, id=f"{pid:032x}", launch="desktop_supervisor", daily=1,
                               delegation=1)
            put(self.agent / "watch.instance", self.record)
            self.locks.add("watch.lock")
            raw = dict(pid=pid, state="running", schema_version=1, version_commit=self.head.read_text()[:7],
                       stage="idle", active_jobs=[], queued=[], mode={"autonomy": "manual"},
                       gateway=dict(ok=True, source_id=SOURCE, last_poll_at=self.clock), heartbeat_at=self.clock)
            self.raw = raw
            put(self.agent / "live_status.json", raw)
            self.live = dict(**raw, ok=True, fresh=True, manager=self.manager)
        else:
            raise AssertionError("Unexpected mutation")

    def connection(self, host, port, timeout):
        assert host == "127.0.0.1" and port in (7327, 8379) and 0 < timeout <= 15
        def request(method, path, body, headers):
            assert conn.sock, "peer must be connected and verified first"
            assert headers["Origin"] == f"http://127.0.0.1:{port}"
            assert headers.get("Authorization") == ("Bearer " + TOKEN if port == 8379 else None)
            if method == "POST":
                assert port == 7327 and body == b"{}" and headers["Content-Type"] == "application/json"
                self.posts.append(path)
                if path not in self.fail:
                    self.action(path)
                response = {"ok": True}
            else:
                assert method == "GET" and body is None
                self.gets.append(path)
                if port == 8379:
                    response = {"/relay/health?source=1": self.health,
                                "/relay/events?source=1&probe=1&after=-1": self.event}[path]
                elif path.startswith("/api"):
                    response = {"/api/agent/live": self.live, "/api/agent/settings": self.settings,
                                "/api/status": self.status}[path]
                else:
                    response = self.ui[path[1:]]
            code, obj = self.fail.get(path, (200, response))
            if code == -1:
                raise TimeoutError(TOKEN)
            data = obj if isinstance(obj, bytes) else json.dumps(obj).encode()
            conn.getresponse = lambda: SimpleNamespace(status=code, read=lambda n: data[:n])
        conn = SimpleNamespace(connect=lambda: setattr(conn, "sock", OWNER), close=lambda: None, request=request)
        return conn


@pytest.fixture
def machine(tmp_path, monkeypatch):
    m = Machine(tmp_path)
    monkeypatch.setattr(rt, "_inventory", lambda: (m.processes, m.listeners))
    monkeypatch.setattr(rt, "_argv", json.loads)
    monkeypatch.setattr(rt, "_held", lambda p: p.name in m.locks)
    m.no_writers = Mock()
    monkeypatch.setattr(rt, "_no_writers", m.no_writers)
    monkeypatch.setattr(rt, "_peer", lambda sock, pid: rt._require(sock == pid == OWNER, "bad peer"))
    monkeypatch.setattr(rt.http.client, "HTTPConnection", m.connection)
    monkeypatch.setattr(rt, "time", SimpleNamespace(time=lambda: m.clock, monotonic=lambda: m.clock, sleep=m.sleep))
    return m


def test_prm_evidence_can_only_cover_one_exact_pid(machine):
    m = machine
    r = rt.Runtime(m.site)
    pid = WORKER + 50
    m.processes[pid] = process(pid, m.py, ["worker.py", "--kinds", "prm"])
    with pytest.raises(ValueError, match="业务写入"):
        r.healthy()
    def check(procs, desktop):
        assert procs[pid]["pid"] == pid and desktop == OWNER
        return dict(pid=pid, birth=procs[pid]["birth"])
    r.prm = SimpleNamespace(check=check)
    assert r.healthy()["prm"]["pid"] == pid
    m.processes[pid + 1] = process(pid + 1, m.py, ["worker.py", "--kinds", "prm"])
    with pytest.raises(ValueError, match="业务写入"):
        r.healthy()
    assert not m.posts


def test_ordered_cutover_same_desktop_and_source(machine):
    m = machine
    r = rt.Runtime(m.site)
    first = r.healthy()
    result = json.dumps(first)
    assert all(secret not in result for secret in (TOKEN, ADMIN, SOURCE, str(m.tmp), m.record["id"]))
    assert first["version"] == "aaaaaaa" and first["pid"] == WORKER and first["idle"]
    with pytest.raises(ValueError):
        r.stop_gateway()
    with pytest.raises(ValueError):
        r.start_agent()
    assert not m.posts
    before = m.clock
    assert r.stop_agent()["gateway"] and m.clock - before >= 35
    observed = m.clock
    assert not r.stop_gateway()["gateway"]
    assert not r.stopped()["agent"] and r.stopped()["identity"] == first["identity"] and m.clock == observed
    m.head.write_text("b" * 40)
    assert r.start_gateway()["identity"] == first["identity"]
    assert not r.inspect()["agent"]
    last = r.start_agent()
    assert last == r.healthy()
    assert last["instance"] != first["instance"] and last["identity"] == first["identity"]
    assert last["version"] == "bbbbbbb" and last["pid"] != first["pid"]
    assert m.posts == ["/api/agent/stop", "/api/stop", "/api/start", "/api/agent/start"]
    assert set(k for k in m.gets if k.startswith("/relay/")) == {
        "/relay/health?source=1", "/relay/events?source=1&probe=1&after=-1"}


@pytest.mark.parametrize("case", [
    "daily", "delegated", "stored", "stale", "poll", "manager", "source", "probe", "admin", "events",
    "path", "python", "args", "parent", "owner", "lock", "execute", "jobs", "queue", "version", "degraded",
    "foreign", "dup", "other_worker", "other_gateway", "wildcard", "exe", "config", "asset", "redirect",
])
def test_fail_closed_before_any_post(machine, case):
    m = machine
    r = rt.Runtime(m.site)
    r.healthy()
    if case == "daily":
        m.live["mode"]["autonomy"] = "daily"
    elif case == "delegated":
        m.manager["delegated"] = True
    elif case == "stored":
        m.watch["autonomy"]["mode"] = "full"
        put(m.agent / "watch.json", m.watch)
    elif case == "stale":
        m.clock += 16
    elif case == "poll":
        m.live["gateway"]["last_poll_at"] -= 65
    elif case == "manager":
        m.manager["can_daily"] = False
    elif case == "source":
        m.health["agent"]["source_id"] = "b" * 32
    elif case == "probe":
        m.health["agent"]["source_probe"] = False
        m.gets.clear()
    elif case == "admin":
        m.health["agent"]["admin_ref"] = "someone-else"
    elif case == "events":
        m.event["events"] = []
    elif case == "path":
        m.settings["agent_repo_dir"] = str(m.tmp)
    elif case == "python":
        m.processes[WORKER]["exe"] = str(m.tmp / "other/python.exe")
    elif case == "args":
        m.processes[WORKER]["cmd"] = json.dumps([str(m.py), "-m", "src.agent.watch", "--force"])
    elif case == "parent":
        m.processes[WORKER]["ppid"] = 0
    elif case == "owner":
        put(m.agent / "watch.instance", dict(m.record, owner="other"))
    elif case == "lock":
        m.locks.clear()
    elif case == "execute":
        m.locks.add("execute.lock")
    elif case == "jobs":
        m.live["active_jobs"] = [{"id": "private"}]
    elif case == "queue":
        m.live["queued"] = [{"chat": "private"}]
    elif case == "version":
        m.head.write_text("f" * 40)
    elif case == "degraded":
        m.live["stage"] = "degraded"
    elif case == "foreign":
        m.listeners[0]["pid"] = WORKER
    elif case == "dup":
        m.processes[701] = process(701, m.exe, [])
    elif case == "other_worker":
        m.processes[703] = process(703, m.py, ["-m", "src.agent.watch"])
    elif case == "other_gateway":
        m.listeners[1]["pid"] = WORKER
    elif case == "wildcard":
        m.listeners[0]["address"] = "0.0.0.0"
    elif case == "exe":
        m.exe.write_bytes(b"drift")
    elif case == "config":
        put(m.config, dict(m.cfg, token="change"))
    elif case == "asset":
        m.ui["assets/a.js"] = b"different"
    elif case == "redirect":
        m.fail["/api/agent/live"] = (302, {"error": TOKEN})
    with pytest.raises(ValueError) as exc:
        r.stop_agent()
    assert TOKEN not in str(exc.value) and str(m.tmp) not in str(exc.value) and not m.posts
    if case == "probe":
        assert not any("/relay/events" in p for p in m.gets)


@pytest.mark.parametrize("code", [409, 302, -1, 200])
def test_unknown_post_is_not_repeated(machine, code):
    machine.fail["/api/agent/stop"] = (code, {"ok": False, "error": TOKEN})
    with pytest.raises(ValueError) as exc:
        rt.Runtime(machine.site).stop_agent()
    assert TOKEN not in str(exc.value) and machine.posts == ["/api/agent/stop"]


def test_stop_conflict_drains_and_observes_no_restart(machine):
    m = machine
    m.fail["/api/agent/stop"] = (409, {})
    def drain():
        m.on_sleep = None
        m.action("/api/agent/stop")
    m.on_sleep = drain
    assert not rt.Runtime(m.site).stop_agent()["agent"]
    assert m.posts == ["/api/agent/stop"]


def test_relaunch_during_freeze_blocks_gateway(machine):
    machine.on_sleep = lambda: machine.action("/api/agent/start")
    with pytest.raises(ValueError):
        rt.Runtime(machine.site).stop_agent()
    assert machine.posts == ["/api/agent/stop"]


def test_only_stopped_gateway_allows_desktop_relay_and_prm_handles(machine):
    m = machine
    r = rt.Runtime(m.site)
    m.action("/api/agent/stop")
    assert r.inspect()["gateway"]
    m.no_writers.assert_not_called()
    m.action("/api/stop")
    assert not r.inspect()["gateway"]
    m.no_writers.assert_called_once_with(
        r.dbs, allowed_owners={OWNER - 1, OWNER},
        allowed_paths={Path(m.site["relay_db"]).resolve(), Path(m.site["bot_db"]).resolve()})


def test_offline_means_no_desktop_no_listeners_no_writers_or_locks(machine, monkeypatch):
    m = machine
    r = rt.Runtime(m.site)
    m.action("/api/agent/stop")
    m.action("/api/stop")
    with pytest.raises(ValueError):
        r.offline()
    m.processes.clear()
    with pytest.raises(ValueError):
        r.offline()
    m.listeners.clear()
    m.locks.add("watch.lock")
    with pytest.raises(ValueError):
        r.offline()
    m.locks.clear()
    assert r.offline()
    m.no_writers.assert_called_once_with(r.dbs)
    monkeypatch.setattr(rt, "_no_writers", lambda paths: rt._require(len(paths) != 7, "blocked"))
    with pytest.raises(ValueError, match="blocked"):
        r.offline()


@pytest.mark.parametrize("case", ["safe", "relay", "child", "desktop", "agent", "repo", "ledger", "uploads", "sheets"])
def test_independent_invitation_process_tree(machine, case):
    m = machine
    script = m.tmp / "other/creator_invite/invite.py"
    script.parent.mkdir(parents=True)
    script.write_bytes(b"")
    cfg = script.parent / "cfg.json"
    home = Path(m.site["home"])
    targets = dict(agent=m.agent, repo=m.tmp / "repo", ledger=home / "platform/ledger",
                   uploads=m.tmp / "agent_send_uploads", sheets=m.tmp / "sheets")
    put(cfg, dict(home=str(targets.get(case, home / "platform/creator-invites")),
                  relay_config=str(m.config) if case == "relay" else ""))
    m.processes[WORKER + 1] = process(WORKER + 1, m.py, [script, "day", "--config", cfg],
                                      OWNER if case == "desktop" else 0)
    m.processes[WORKER + 2] = process(WORKER + 2, m.tmp / "node.exe",
                                      ["other.js" if case == "child" else "paced-dy.mjs"], WORKER + 1)
    r = rt.Runtime(m.site)
    if case == "safe":
        assert r.healthy()["invites"] == 1
        assert not r.stop_agent()["agent"] and r.stop_gateway()["invites"] == 1
        assert WORKER + 1 in m.processes and WORKER + 2 in m.processes
    else:
        with pytest.raises(ValueError):
            r.stop_agent()
        assert not m.posts


def test_served_assets_match_repository_or_bundled_ui(machine):
    m = machine
    root = Path(m.site["repo"])
    for name, raw in m.ui.items():
        target = root / "ui/dist" / name
        target.parent.mkdir(parents=True, exist_ok=True)
        target.write_bytes(raw)
    assert rt.Runtime(m.site).healthy()["identity"]["ui_sha256"] == rt.ui_digest(root)
    m.ui["assets/b.css"] = b"other"
    with pytest.raises(ValueError):
        rt.Runtime(m.site).inspect()
    m.ui["index.html"] = b'<script src="/api/start"></script>'
    with pytest.raises(ValueError):
        rt.Runtime(m.site).inspect()
    assert "/api/start" not in m.gets


def test_remote_relay_never_contacted(machine):
    put(machine.config, dict(machine.cfg, relay_url="http://127.0.0.1@remote.invalid:8379"))
    with pytest.raises(ValueError):
        rt.Runtime(machine.site)
    assert not machine.gets and not machine.posts


def test_recovery_branch_and_permission_retry(machine, monkeypatch):
    m = machine
    ref = "refs/heads/webot-restore-aaaaaaa-00000000"
    (m.tmp / "repo/.git/HEAD").write_text("ref: " + ref + "\n")
    (m.tmp / "repo/.git/packed-refs").write_text("a" * 40 + " " + ref + "\n")
    original, failed = Path.open, []
    def busy(path, *args, **kwargs):
        if path.name == "live_status.json" and not failed:
            failed.append(True)
            raise PermissionError
        return original(path, *args, **kwargs)
    monkeypatch.setattr(Path, "open", busy)
    assert rt.Runtime(m.site).healthy()["version"] == "aaaaaaa" and failed


def test_foreign_poller_during_observation(machine):
    m = machine
    m.on_sleep = lambda: m.health["agent"].update(last_poll_at=m.clock)
    with pytest.raises(ValueError, match="轮询"):
        rt.Runtime(m.site).stop_agent()
    assert m.posts == ["/api/agent/stop"]


@pytest.mark.parametrize("worker", [True, False])
def test_pending_invitation_notification_even_if_already_exited(machine, worker):
    m = machine
    day = rt.datetime.fromtimestamp(m.clock + 8 * 3600, rt.timezone.utc).date()
    if worker:
        put(m.tmp / "home/platform/invite-day.json", {"date": day.isoformat(), "tell_pending": True})
    else:
        folder = m.tmp / "independent"
        put(folder / "config.json", dict(home=str(folder), relay_config=str(m.config)))
        put(m.config, dict(m.cfg, invite_day_config=str(folder / "config.json")))
        put(folder / "day" / f"day-{day:%Y%m%d}.json", {"report_fp": "pending"})
    with pytest.raises(ValueError, match="待发"):
        rt.Runtime(m.site).stop_agent()
    assert not m.posts


def test_loopback_server_socket_pid_is_checked_before_any_request(monkeypatch):
    ip = struct.unpack("<I", socket.inet_aton("127.0.0.1"))[0]
    rows = [(5, ip, socket.htons(7327), ip, socket.htons(55111), OWNER),
            (5, ip, socket.htons(7327), ip, socket.htons(55222), OWNER + 1)]
    data = struct.pack("<I", len(rows)) + b"".join(struct.pack("<6I", *row) for row in rows)
    def table(buf, size, sort, family, kind, reserved):
        assert kind == 4 and family == socket.AF_INET
        size._obj.value = len(data)
        if buf is None:
            return 122
        buf.raw = data
        return 0
    monkeypatch.setattr(rt.ctypes, "windll",
                        SimpleNamespace(iphlpapi=SimpleNamespace(GetExtendedTcpTable=table)), raising=False)
    sock = SimpleNamespace(getpeername=lambda: ("127.0.0.1", 7327), getsockname=lambda: ("127.0.0.1", 55111))
    rt._peer(sock, OWNER)
    with pytest.raises(ValueError):
        rt._peer(sock, OWNER + 1)


def test_probe_locks_never_creates_or_truncates(tmp_path, monkeypatch):
    path = tmp_path / "execute.lock"
    events = []
    def lock(fd, mode, length):
        assert length == 1
        events.append(mode)
    fake = SimpleNamespace(locking=lock, LK_NBLCK=1, LK_UNLCK=2)
    monkeypatch.setitem(sys.modules, "msvcrt", fake)
    assert not rt._held(path) and not path.exists()
    path.write_bytes(b"original")
    assert not rt._held(path) and events == [1, 2]
    def blocked(*args):
        raise PermissionError(rt.errno.EACCES, "locked")
    fake.locking = blocked
    assert rt._held(path) and path.read_bytes() == b"original"


def test_reject_unidentified_database_writer_including_wal(tmp_path, monkeypatch):
    opened, closed = [], []
    def create(path, access, share, security, mode, flags, template):
        opened.append(path)
        assert access == 0x80000000 and share & 2 == 0 and mode == 3
        return rt.ctypes.c_void_p(-1).value if path.endswith("-wal") else 42
    kernel = SimpleNamespace(CreateFileW=create, CloseHandle=lambda h: closed.append(h.value))
    monkeypatch.setattr(rt.ctypes, "WinDLL", lambda *a, **k: kernel, raising=False)
    monkeypatch.setattr(rt.ctypes, "get_last_error", lambda: 32, raising=False)
    with pytest.raises(ValueError, match="句柄"):
        rt._no_writers([tmp_path / "agent.db"])
    assert closed == [42] and len(opened) == 2 and opened[-1].endswith("agent.db-wal")


@pytest.fixture
def handles(tmp_path, monkeypatch):
    h = SimpleNamespace(relay=tmp_path / "claude_relay.db", bot=tmp_path / "prm.db",
                        errors={}, opened=[], closed=[], pids=[OWNER], fail=None,
                        sessions=[], registered=[], capacities=[], ended=[])
    h.allowed = dict(allowed_owners={OWNER - 1, OWNER}, allowed_paths={h.relay, h.bot})

    def create(target, *args):
        assert args == (0x80000000, 5, None, 3, 0, None)
        h.opened.append(target)
        h.error = h.errors.get(target, 0)
        return rt.ctypes.c_void_p(-1).value if h.error else 42

    class Manager:
        def RmStartSession(self, session, flags, key):
            assert flags == 0 and len(key) == 33
            session._obj.value = len(h.sessions) + 1
            h.sessions.append(session._obj.value)
            return int(h.fail == "start")

        def RmRegisterResources(self, session, count, files, *rest):
            assert session.value == h.sessions[-1] and count == len(files) == 1
            assert rest == (0, None, 0, None)
            h.registered.append(files[0])
            return int(h.fail == "register")

        def RmGetList(self, session, need, count, info, why):
            assert session.value == h.sessions[-1] and count._obj.value == len(info)
            h.capacities.append(len(info))
            if h.fail == "exception":
                raise PermissionError(f"{h.relay} {OWNER} --token {TOKEN}")
            need._obj.value = len(info) + 1 if h.fail == "more" else len(h.pids)
            why._obj.value = int(h.fail == "reboot")
            for row, pid in zip(info, h.pids):
                row.pid = pid
            count._obj.value = min(len(info), len(h.pids))
            if need._obj.value > len(info):
                return 234
            if h.fail == "overrun":
                count._obj.value = len(info) + 1
            return 5 if h.fail == "list" else 0

        def RmEndSession(self, session):
            h.ended.append(session.value)
            if h.fail == "end-exception":
                raise OSError(TOKEN)
            return int(h.fail == "end")

    def dll(name, **kwargs):
        if name == "kernel32":
            assert kwargs == {"use_last_error": True}
            return SimpleNamespace(CreateFileW=create, CloseHandle=lambda handle: h.closed.append(handle.value))
        assert name == "rstrtmgr.dll" and kwargs == {"winmode": 0x800}
        return Manager()

    monkeypatch.setattr(rt.ctypes, "WinDLL", dll, raising=False)
    monkeypatch.setattr(rt.ctypes, "get_last_error", lambda: h.error, raising=False)
    return h


@pytest.mark.parametrize("name", ["agent.db", "dossiers.db", "memory.db", "agent_send.db", "agent_events.db"])
@pytest.mark.parametrize("suffix", ["", "-wal", "-shm", "-journal"])
def test_core_files_never_allow_desktop_handles(handles, name, suffix):
    h = handles
    db = h.relay.with_name(name)
    h.errors[str(db) + suffix] = 32
    with pytest.raises(rt._Blocked, match="句柄"):
        rt._no_writers([db], **h.allowed)
    assert not h.sessions


@pytest.mark.parametrize("missing", ["owners", "paths", "both"])
def test_sharing_violation_needs_both_allowlists(handles, missing):
    h = handles
    h.errors[str(h.relay)] = 32
    options = {} if missing == "both" else dict(h.allowed, **{"allowed_" + missing: set()})
    with pytest.raises(rt._Blocked, match="句柄"):
        rt._no_writers([h.relay], **options)
    assert not h.sessions


@pytest.mark.parametrize("suffix,code", [("", 2), ("", 5), ("-shm", 5)])
def test_only_missing_sidecars_are_ignored(handles, suffix, code):
    h = handles
    h.errors = {str(h.bot) + s: 2 for s in ("-wal", "-shm", "-journal")}
    rt._no_writers([h.bot], **h.allowed)
    assert h.closed == [42] and len(h.opened) == 4
    h.errors[str(h.bot) + suffix] = code
    with pytest.raises(rt._Blocked, match="句柄"):
        rt._no_writers([h.bot], **h.allowed)
    assert not h.sessions


@pytest.mark.parametrize("pids", [[OWNER], [OWNER - 1, OWNER]])
def test_desktop_handles_checked_for_each_file(handles, pids):
    h = handles
    h.pids = pids
    targets = [str(db) + s for db in (h.relay, h.bot) for s in ("", "-wal", "-shm", "-journal")]
    h.errors = dict.fromkeys(targets, 32)
    rt._no_writers([h.relay, h.bot], **h.allowed)
    assert h.opened == h.registered == targets and not h.closed
    assert h.capacities == ([1] if len(pids) == 1 else [1, 2]) * len(targets)
    assert h.sessions == h.ended == list(range(1, len(targets) + 1))


@pytest.mark.parametrize("suffix", ["", "-wal", "-shm", "-journal"])
def test_foreign_opener_revealed_only_after_resize(handles, suffix):
    h = handles
    target = str(h.bot) + suffix
    h.errors[target] = 32
    h.pids = [OWNER, WORKER]
    with pytest.raises(rt._Blocked, match="句柄"):
        rt._no_writers([h.bot], **h.allowed)
    assert h.registered == [target] and h.capacities == [1, 2] and h.ended == [1]


@pytest.mark.parametrize("fail", [
    "start", "register", "list", "end", "exception", "end-exception", "reboot", "empty", "zero",
    "foreign", "too-many", "more", "overrun",
])
def test_restart_manager_fails_closed_and_redacts_errors(handles, fail):
    h = handles
    h.errors[str(h.relay)] = 32
    h.fail = fail
    h.pids = {"empty": [], "zero": [0], "foreign": [WORKER], "too-many": [OWNER] * 65}.get(fail, [OWNER])
    if fail == "zero":
        h.allowed["allowed_owners"].add(0)
    with pytest.raises(rt._Blocked) as exc:
        rt._no_writers([h.relay], **h.allowed)
    assert str(exc.value) == "关联库仍被写入或无法确认文件句柄"
    if fail.endswith("exception"):
        assert exc.value.__suppress_context__
    assert h.sessions == [1] and h.ended == ([] if fail == "start" else [1])
    if fail in ("start", "register"):
        assert not h.capacities
    elif fail == "more":
        assert h.capacities == [1, 2, 3, 4]
    else:
        assert h.capacities == [1]


_HOLD_SQLITE = """
import os, sqlite3, sys
from contextlib import closing
db, mode = sys.argv[1], sys.argv[2]
with closing(sqlite3.connect(db)) as conn:
    pragma = "PRAGMA journal_mode=WAL" if mode == "wal" else "PRAGMA journal_mode"
    assert conn.execute(pragma).fetchone() == (mode,)
    conn.execute("CREATE TABLE IF NOT EXISTS marker (owner INTEGER)")
    conn.execute("INSERT INTO marker VALUES (?)", (os.getpid(),))
    conn.commit()
    sys.stdout.write("ready\\n")
    sys.stdout.flush()
    sys.stdin.read(1)
"""


@contextmanager
def _idle_sqlite(db, mode):
    kwargs = {"creationflags": subprocess.CREATE_NO_WINDOW} if os.name == "nt" else {}
    child = subprocess.Popen(
        [sys.executable, "-I", "-B", "-c", _HOLD_SQLITE, str(db), mode],
        stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True, **kwargs,
    )
    watchdog = threading.Timer(15, child.kill)
    watchdog.start()
    try:
        try:
            line = child.stdout.readline()
        finally:
            watchdog.cancel()
            watchdog.join()
        assert line.strip() == "ready" and child.poll() is None, child.stderr.read()
        yield child
    finally:
        try:
            if child.stdin and not child.stdin.closed:
                child.stdin.close()
        finally:
            try:
                child.wait(timeout=10)
            except subprocess.TimeoutExpired:
                child.kill()
                child.wait(timeout=5)
            err = child.stderr.read() if child.stderr else ""
            for stream in (child.stdout, child.stderr):
                if stream and not stream.closed:
                    stream.close()
        assert child.returncode == 0, err


def _check_snapshot_backup(db, pid):
    # backup() retries SQLITE_BUSY even with timeout=0. Bound those retries independently.
    deadline = time.monotonic() + 5

    def progress(status, remaining, total):
        assert time.monotonic() < deadline, "SQLite backup timed out"

    with closing(sqlite3.connect(db.as_uri() + "?mode=rw", uri=True, timeout=0)) as guard:
        guard.execute("BEGIN IMMEDIATE")
        with closing(sqlite3.connect(db.as_uri() + "?mode=ro", uri=True, timeout=0)) as source, \
                closing(sqlite3.connect(db.with_name("backup.db"))) as out:
            source.backup(out, progress=progress, sleep=0.05)
            assert out.execute("SELECT owner FROM marker").fetchall() == [(pid,)]


@pytest.mark.skipif(sys.platform != "win32", reason="Windows SQLite handle and Restart Manager check")
@pytest.mark.parametrize("mode", ["delete", "wal"])
def test_native_sqlite_handles_and_snapshot(tmp_path, mode):
    db = tmp_path.resolve() / "relay.db"
    with _idle_sqlite(db, mode) as child:
        with pytest.raises(rt._Blocked, match="句柄"):
            rt._no_writers([db])
        rt._no_writers([db], allowed_owners={child.pid}, allowed_paths={db})
        _check_snapshot_backup(db, child.pid)
        with pytest.raises(rt._Blocked, match="句柄"):
            rt._no_writers([db], allowed_owners={os.getpid()}, allowed_paths={db})
        with _idle_sqlite(db, mode) as second:
            with pytest.raises(rt._Blocked, match="句柄"):
                rt._no_writers([db], allowed_owners={child.pid}, allowed_paths={db})
            rt._no_writers([db], allowed_owners={child.pid, second.pid}, allowed_paths={db})
