"""Windows production adapter. Read-only evidence first, then at most one desktop POST.

No import from either worker checkout. Both generations must be inspectable from the
same delivery. Never retain command lines, HTTP bodies or local paths in the report.
"""
from __future__ import annotations

import ctypes
import errno
import hashlib
import http.client
import json
import os
import re
import socket
import sqlite3
import struct
import subprocess
import time
from contextlib import closing
from datetime import datetime, timezone
from functools import partial, wraps
from pathlib import Path
from urllib.parse import urlsplit

from tools import deploy_assets as assets


class _Blocked(ValueError):
    """Only literal, non-sensitive diagnostics are safe to report."""


def _require(condition, message):
    if not condition:
        raise _Blocked(message)


def _safe(fn, *, error="运行状态或响应无法核实，请就地检查，勿重复执行启停"):
    @wraps(fn)
    def checked(*args, **kwargs):
        try:
            return fn(*args, **kwargs)
        except _Blocked:
            raise
        except Exception:
            raise _Blocked(error) from None
    return checked


def _sha(data):
    return hashlib.sha256(data).hexdigest()


def _hash_file(path):
    digest = hashlib.sha256()
    with path.open("rb") as stream:
        for block in iter(lambda: stream.read(1024 * 1024), b""):
            digest.update(block)
    return digest.hexdigest()


def _json(path, limit=1024 * 1024):
    # The desktop heartbeat writer atomically replaces files, briefly denying reads on Windows.
    for delay in (.005, .010, .020, .040, 0):
        try:
            with path.open("rb") as f:
                data = f.read(limit + 1)
            break
        except PermissionError:
            if not delay:
                raise
            time.sleep(delay)
    _require(len(data) <= limit, "本机状态文件过大")
    obj = json.loads(data.decode("utf-8-sig"))
    _require(isinstance(obj, dict), "本机状态格式错误")
    return obj


def _path(value):
    raw = str(value)
    _require(not raw.startswith(("//", "\\\\")) and Path(raw).is_absolute(), "运行路径须为本机绝对路径")
    return Path(raw).resolve()


def _ui(read):
    """Hash exactly the Vite release, including the two names in the actual index."""
    files = {assets.DIST + name: read(name) for name in sorted(assets.PAGES)}
    index = files[assets.DIST + "index.html"]
    refs = assets._References()
    refs.feed(index.decode("utf-8"))
    refs.close()
    names = refs.scripts | refs.links | files.keys()
    # The same path allowlist as packaging, before any HTML-provided path is read.
    assets._names(names | {assets.NATIVE + k for k in assets.DLLS})
    for key in names - files.keys():
        files[key] = read(key[len(assets.DIST):])
    assets._verify_ui(files)
    _require(len(files) == 7 and all(files.values())
             and all(content != index for key, content in files.items() if key != assets.DIST + "index.html"),
             "桌面静态文件缺失或被首页兜底")
    return _sha(json.dumps({k: _sha(v) for k, v in files.items()}, sort_keys=True).encode())


@_safe
def ui_digest(root):
    """Digest for a staged release rooted at the parent of ui/dist."""
    return _ui(lambda name: assets._read(Path(root), assets.DIST + name))


def _argv(cmd):
    """Use Windows command-line parsing, never invoke the reported command."""
    _require(isinstance(cmd, str) and cmd.strip(), "进程命令行不可读")
    parse = ctypes.windll.shell32.CommandLineToArgvW
    parse.argtypes = [ctypes.c_wchar_p, ctypes.POINTER(ctypes.c_int)]
    parse.restype = ctypes.POINTER(ctypes.c_wchar_p)
    count = ctypes.c_int()
    result = parse(cmd, ctypes.byref(count))
    _require(bool(result), "进程命令行无法核实")
    try:
        return result[:count.value]
    finally:
        ctypes.windll.kernel32.LocalFree(ctypes.cast(result, ctypes.c_void_p))


# Fixed script. No site data, paths, tokens or ports are interpolated into shell code.
_SCAN = r"""
$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = [System.Text.UTF8Encoding]::new($false)
$processes = @(Get-CimInstance Win32_Process | ForEach-Object {
    $cmd = if ($_.Name -match '^(pythonw?[\d.]*|pyw?|node|sqlite3|cmd)\.exe$') { $_.CommandLine }
    [pscustomobject]@{pid=$_.ProcessId; ppid=$_.ParentProcessId; name=$_.Name;
        exe=$_.ExecutablePath; cmd=$cmd; birth=$_.CreationDate.Ticks}
})
$listeners = @(Get-NetTCPConnection -State Listen | ForEach-Object {
    [pscustomobject]@{pid=$_.OwningProcess; address=$_.LocalAddress; port=$_.LocalPort}
})
[pscustomobject]@{processes=$processes; listeners=$listeners} | ConvertTo-Json -Compress -Depth 4
"""


def _inventory():
    _require(os.name == "nt", "仅支持原 Windows 桌面")
    system = _path(os.environ["SystemRoot"]) / "System32"
    shell = system / "WindowsPowerShell/v1.0/powershell.exe"
    result = subprocess.run([str(shell), "-NoProfile", "-NoLogo", "-NonInteractive", "-Command", _SCAN],
                            cwd=system, env={**os.environ, "PSModulePath": str(shell.parent / "Modules")},
                            stdin=subprocess.DEVNULL, stdout=subprocess.PIPE, stderr=subprocess.DEVNULL,
                            timeout=20, creationflags=subprocess.CREATE_NO_WINDOW)
    _require(result.returncode == 0, "不能确认 Windows 进程和监听端口")
    data = json.loads(result.stdout.decode("utf-8-sig"))
    rows = data["processes"]
    procs = {p["pid"]: p for p in rows}
    _require(len(procs) == len(rows) and os.getpid() in procs and isinstance(data["listeners"], list),
             "Windows 进程或监听清单不完整")
    return procs, data["listeners"]


def _peer(sock, pid):
    """Pin the server half of this specific loopback TCP connection before sending credentials or POST."""
    (host, port), (addr, local) = sock.getpeername(), sock.getsockname()
    _require(host == addr == "127.0.0.1", "非本机管理连接")
    size = ctypes.c_ulong()
    table = ctypes.windll.iphlpapi.GetExtendedTcpTable
    for _ in range(4):
        data = ctypes.create_string_buffer(size.value) if size.value else None
        # AF_INET, TCP_TABLE_OWNER_PID_CONNECTIONS. MIB_TCPROW_OWNER_PID has six DWORDs.
        code = table(data, ctypes.byref(size), False, socket.AF_INET, 4, 0)
        if code != 122:  # ERROR_INSUFFICIENT_BUFFER
            break
    _require(code == 0 and data is not None, "管理连接归属无法核实")
    ip = struct.unpack("<I", socket.inet_aton(host))[0]
    count, = struct.unpack_from("<I", data)
    row = (5, ip, socket.htons(port), ip, socket.htons(local), pid)  # ESTABLISHED
    _require(any(struct.unpack_from("<6I", data, 4 + n * 24) == row for n in range(count)),
             "管理连接已不属于原桌面")


def _http(port, pid, path, *, post=False, token=None, raw=False):
    conn = http.client.HTTPConnection("127.0.0.1", port, timeout=15 if post else 4)
    try:
        conn.connect()
        _peer(conn.sock, pid)
        headers = {"Origin": f"http://127.0.0.1:{port}", "Content-Type": "application/json"}
        if token is not None:
            headers["Authorization"] = "Bearer " + token
        conn.request("POST" if post else "GET", path, b"{}" if post else None, headers)
        response = conn.getresponse()
        if response.status == 409 and post and path == "/api/agent/stop":
            return  # May be draining. Only GET can establish whether the process actually stopped.
        _require(response.status == 200, "本机接口异常或重定向，停止操作")
        limit = 16 * 1024 * 1024 if raw else 1024 * 1024
        body = response.read(limit + 1)
        _require(len(body) <= limit, "本机接口响应过大")
        if raw:
            return body
        obj = json.loads(body)
        _require(isinstance(obj, dict), "本机接口响应不完整")
        if path.startswith("/api/agent/") or post:
            _require(obj.get("ok") is True and not obj.get("already_running"), "桌面未确认操作或实例状态已变")
        return obj
    finally:
        conn.close()


def _held(path):
    """Probe only an existing first byte, using the same Windows lock as oscompat."""
    import msvcrt
    try:
        handle = path.open("r+b")
    except FileNotFoundError:
        return False
    with handle:
        try:
            msvcrt.locking(handle.fileno(), msvcrt.LK_NBLCK, 1)
        except OSError as exc:
            if exc.errno == errno.EACCES:
                return True
            raise
        msvcrt.locking(handle.fileno(), msvcrt.LK_UNLCK, 1)
        return False


_HANDLE_ERROR = "关联库仍被写入或无法确认文件句柄"
_safe_handles = partial(_safe, error=_HANDLE_ERROR)


class _ProcessInfo(ctypes.Structure):
    # RM_PROCESS_INFO. FILETIME is two DWORDs, not an 8-byte-aligned integer on Win64.
    _fields_ = [("pid", ctypes.c_uint32), ("creation", ctypes.c_uint32 * 2),
                ("app", ctypes.c_wchar * 256), ("service", ctypes.c_wchar * 64),
                ("type", ctypes.c_uint32), ("status", ctypes.c_uint32),
                ("session", ctypes.c_uint32), ("restartable", ctypes.c_int32)]


@_safe_handles
def _openers_allowed(path_str, allowed_owners):
    """Require a complete, nonempty Restart Manager result for this exact file."""
    rm = ctypes.WinDLL("rstrtmgr.dll", winmode=0x800)  # LOAD_LIBRARY_SEARCH_SYSTEM32
    session = ctypes.c_uint32()
    key = ctypes.create_unicode_buffer(33)
    _require(rm.RmStartSession(ctypes.byref(session), 0, key) == 0, _HANDLE_ERROR)
    try:
        files = (ctypes.c_wchar_p * 1)(path_str)
        _require(rm.RmRegisterResources(session, 1, files, 0, None, 0, None) == 0, _HANDLE_ERROR)
        capacity = 1  # Normally only the desktop process holds the idle connection.
        for _ in range(4):
            need, count, why = ctypes.c_uint32(), ctypes.c_uint32(capacity), ctypes.c_uint32()
            info = (_ProcessInfo * capacity)()
            code = rm.RmGetList(session, ctypes.byref(need), ctypes.byref(count), info, ctypes.byref(why))
            _require(need.value <= 64, _HANDLE_ERROR)
            if code != 234:  # ERROR_MORE_DATA
                break
            _require(need.value > 0, _HANDLE_ERROR)
            capacity = need.value
        _require(code == 0 and 1 <= count.value <= len(info) and why.value == 0
                 and all(row.pid > 0 and row.pid in allowed_owners for row in info[:count.value]),
                 _HANDLE_ERROR)
    finally:
        _require(rm.RmEndSession(session) == 0, _HANDLE_ERROR)


@_safe_handles
def _no_writers(paths, *, allowed_owners=None, allowed_paths=None):
    """Probe write sharing on every file, including SQLite sidecars."""
    kernel = ctypes.WinDLL("kernel32", use_last_error=True)
    create = kernel.CreateFileW
    create.argtypes = [ctypes.c_wchar_p, ctypes.c_ulong, ctypes.c_ulong, ctypes.c_void_p,
                       ctypes.c_ulong, ctypes.c_ulong, ctypes.c_void_p]
    create.restype = ctypes.c_void_p
    for path in paths:
        for suffix in ("", "-wal", "-shm", "-journal"):
            # OPEN_EXISTING with GENERIC_READ. Metadata-only opens can bypass share checks.
            target = str(path) + suffix
            handle = create(target, 0x80000000, 5, None, 3, 0, None)
            if handle == ctypes.c_void_p(-1).value:
                err = ctypes.get_last_error()
                if suffix and err == 2:
                    continue
                if err == 32 and allowed_owners and allowed_paths and path in allowed_paths:
                    _openers_allowed(target, allowed_owners)
                    continue
                raise _Blocked(_HANDLE_ERROR)
            kernel.CloseHandle(ctypes.c_void_p(handle))


def _ancestors(pid, procs):
    seen = set()
    while pid in procs and pid:
        child = procs[pid]
        _require(pid not in seen, "进程父子关系无效")
        seen.add(pid)
        pid = child["ppid"]
        if pid not in procs or pid == 0:
            break
        _require(procs[pid]["birth"] <= child["birth"], "进程父标识已复用，无法核实依赖")
        yield pid


def _head(repo):
    git = repo / ".git"
    head = (git / "HEAD").read_text().strip()
    if head.startswith("ref: "):
        ref = head[5:]
        # The state machine checks the exact branch. A recovery branch can differ from win-worker.
        _require(re.fullmatch(r"refs/heads/[\w./-]+", ref) and ".." not in ref, "正式分支不符")
        if (git / ref).is_file():
            head = (git / ref).read_text().strip()
        else:
            head, = [s.split()[0] for s in (git / "packed-refs").read_text().splitlines() if s.endswith(" " + ref)]
    _require(re.fullmatch("[0-9a-f]{40,64}", head), "正式助手版本无法核实")
    return head[:7]


def _invite(argv, protected):
    """Allow only a separately launched creator-invite tree with disjoint write destinations."""
    script = next(i for i, arg in enumerate(argv) if Path(arg).name.lower() == "invite.py")
    entry = _path(argv[script])
    _require(entry.parent.name.lower() == "creator_invite" and entry.is_file()
             and argv[1:script] in ([], ["-X", "utf8"], ["-B"], ["-B", "-X", "utf8"]), "邀约程序身份不明")
    command = argv[script + 1]
    _require(command in ("day", "run", "plan", "status", "follow"), "邀约任务类型不明")
    args = argv[script + 2:]
    options = {}
    # argparse permits abbreviated flags. Reject those here so a path override cannot be missed.
    flags = {"--no-send", "--replan", "--resume", "--no-notify"}
    values = {"--config", "--ledger-dir", "--out-dir", "--only", "--limit", "--plan", "--confirm",
              "--count", "--relay-config", "--stop-file"}
    it = iter(args)
    for arg in it:
        if arg in flags:
            continue
        key, sep, value = arg.partition("=")
        _require(key in values and key not in options, "邀约命令参数或通知依赖无法核实")
        options[key] = value if sep else next(it)
    config = _path(options["--config"])
    cfg = _json(config)
    relay = options.get("--relay-config") or cfg.get("relay_config")
    _require(not (relay and (command == "day" or command == "follow" and "--no-notify" not in args)),
             "邀约可能经网关发送通知，请等它自然结束")
    home = cfg.get("home") or Path.home() / ".claude-relay/platform/creator-invites"
    targets = [home, config, cfg.get("cli_lock"), (cfg.get("picks") or {}).get("portraits_file"),
               options.get("--ledger-dir"), options.get("--out-dir"), options.get("--stop-file")]
    for raw in filter(None, targets):
        dest = _path(Path(raw).expanduser())
        _require(all(root != dest and root not in dest.parents and dest not in root.parents for root in protected),
                 "邀约与切换范围共用写入路径")


def _notifications(home, cfg):
    """A completed day run can leave a deferred notification even when invite.py has exited."""
    date = datetime.fromtimestamp(time.time() + 8 * 3600, timezone.utc).date()
    schedule = home / "platform/invite-day.json"
    if os.path.lexists(schedule):
        state = _json(schedule)
        _require(not (state.get("date") == date.isoformat() and state.get("tell_pending")),
                 "邀约调度仍有待发日报")
    if cfg.get("invite_day_config"):
        config = _json(_path(Path(cfg["invite_day_config"]).expanduser()))
        folder = config.get("home") or Path.home() / ".claude-relay/platform/creator-invites"
        day = _path(Path(folder).expanduser()) / "day" / f"day-{date:%Y%m%d}.json"
        if os.path.lexists(day) and (config.get("relay_config") or cfg.get("invite_day_hour")):
            state = _json(day, 16_000_000)
            fp = state.get("report_fp")
            _require(not (fp and state.get("told_fp") != fp and (state.get("tell_tries") or {}).get(fp, 0) < 6),
                     "独立邀约仍有待发网关通知")


def _writers(procs, desktop, worker, protected, *, verified_prm=0):
    invites = set()
    # Exclude the verifier itself, but never exempt e.g. a second worker with the same interpreter.
    for pid, proc in procs.items():
        if pid == os.getpid() or pid in desktop or pid == worker or pid == verified_prm:
            continue
        name = proc["name"].lower()
        if not re.fullmatch(r"(?:pythonw?[\d.]*|pyw?|node|sqlite3)\.exe", name):
            continue
        _require(proc["cmd"] and proc["exe"], "无法辨认其他脚本进程")
        args = _argv(proc["cmd"])
        if any(Path(arg).name.lower() == "invite.py" for arg in args):
            _require(name.startswith(("python", "py.")), "邀约解释器不明")
            _require(not (set(_ancestors(pid, procs)) & (desktop | {worker})), "邀约依赖待停进程")
            _invite(args, protected)
            invites.add(pid)
            continue
        cmd = " ".join(args).replace("\\", "/").lower()
        if "hat_runtime.py" in cmd and "--daemon" in args and worker and worker in _ancestors(pid, procs):
            continue  # Child of the owned watcher. It must disappear before a snapshot.
        if name == "node.exe" and re.search(r"paced-(dy|jst)\.mjs", cmd):
            # Checked against its own parent below. Orphaned wrappers must not outlive the invite.
            _require(any("invite.py" in (procs[p]["cmd"] or "") for p in _ancestors(pid, procs)),
                     "邀约子进程来源不明")
            continue
        verifier = procs.get(os.getpid())
        if verifier and pid == verifier["ppid"] and verifier.get("cmd"):
            # py.exe or a venv launcher may be the parent of the verifier itself.
            own = _argv(verifier["cmd"])
            if len(own) > 1 and len(args) >= len(own) and args[1-len(own):] == own[1:]:
                continue
        risky = ("src.agent", "src.bot", "src.relay", "src.web", "watch.py", "desktop.py", "worker.py",
                 "assist.py", "creator_invite.invite", "hat_runtime.py", "agent_snapshot.py", "agent_send.db", "agent_events.db",
                 "sample_site", "agent.db", "dossiers.db", "memory.db", "claude_relay.db")
        _require(not any(word in cmd for word in risky), "另有助手、网关或业务写入进程")
        _require(not any(str(root).replace("\\", "/").lower() in cmd for root in protected),
                 "另有进程使用受保护文件")
    if invites or worker:
        for pid, proc in procs.items():
            if not pid or pid in invites or pid == worker:
                continue
            # Only resolve relevant trees. System PIDs are routinely reused outside those trees.
            seen = set()
            parent = proc["ppid"]
            while parent in procs and parent and parent not in seen:
                if parent in invites or parent == worker:
                    name = proc["name"].lower()
                    allowed = name == "conhost.exe"
                    if parent in invites:
                        allowed |= name == "node.exe" and bool(re.search(r"paced-(dy|jst)\.mjs", proc["cmd"] or ""))
                    else:
                        allowed |= name.startswith("python") and "hat_runtime.py" in (proc["cmd"] or "")
                    _require(allowed, "邀约或助手仍有未核实的子进程")
                    break
                seen.add(parent)
                parent = procs[parent]["ppid"]
    return len(invites)


class Runtime:
    """One desktop lifetime. Reconstruct only after an intentional full desktop replacement."""

    @_safe
    def __init__(self, site):
        paths = {name: _path(site[name]) for name in
                 ("repo", "live_exe", "config", "assistant", "home", "relay_db", "workspace",
                  "sheets", "python", "bot_db", "gateway_config")}
        if site.get("assets"):
            paths["assets"] = _path(site["assets"])
        for key in ("local_env", "token_file"):
            if site.get(key):
                paths[key] = _path(site[key])
        self.paths = paths
        self.repo, self.exe = paths["repo"], paths["live_exe"]
        self.agent = paths["home"] / "agent"
        _require(paths["config"] == paths["home"] / "config.json", "助手配置与家目录不符")
        self.expected = site.get("expected_live_exe_sha256")
        self.port = site.get("port", 7327)
        self.config_hash = _hash_file(paths["config"])
        url = urlsplit(_json(paths["config"])["relay_url"])
        _require(url.scheme == "http" and url.hostname in ("127.0.0.1", "localhost") and url.port != 0
                 and url.username is None and url.path in ("", "/") and not url.query and not url.fragment,
                 "网关地址必须为本机 HTTP")
        self.relay_port = url.port or 80
        _require(type(self.port) is int and 0 < self.port < 65536 and self.relay_port != self.port,
                 "管理或网关端口不正确")
        relay = paths["relay_db"]
        self.dbs = [self.agent / k for k in ("agent.db", "dossiers.db", "memory.db")] + [
            relay, relay.with_name("agent_send.db"), relay.with_name("agent_events.db"), paths["bot_db"]]
        self.protected = {v for k, v in paths.items() if k not in ("home", "python")}
        self.protected.update({self.agent, paths["home"] / "assistant", paths["home"] / "platform/ledger",
                               self.exe.parent / "native/windows",
                               relay.with_name("agent_send_uploads"), self.exe.parent / "ui/dist", *self.dbs})
        self.identity = None
        self.observed = False
        self.last_instance = None
        self.quiet_poll = False
        self.prm = None  # Only bound by a site-specific deployment. No process-name exemptions.

    def _checkpoint(self):
        _require(self.config_hash == _hash_file(self.paths["config"]), "助手配置在切换期间改变")
        cfg = _json(self.paths["config"])
        state = _json(self.agent / "watch.json", 32_000_000)
        source, admin = state["source_id"], state["admin"]["ref"]
        _require(re.fullmatch("[a-f0-9]{32}", source) and admin and isinstance(admin, str)
                 and type(state["cursor"]) is int and state["cursor"] >= 0
                 and not state.get("recovery") and not state.get("recent"), "网关来源、店主或收件游标待核实")
        mode = state["autonomy"]["mode"] or cfg.get("agent", {}).get("autonomy", {}).get("mode", "semi")
        _require(mode == "manual" and all(state["auto"].get(k, False) is False for k in ("private", "group", "ack")),
                 "助手持久授权并非人工，请由店主核实")
        _notifications(self.paths["home"], cfg)
        return cfg, source, admin

    def _desktop(self, procs, listeners, offline=False):
        names = {self.exe.name.lower(), "webot.exe"}
        desktop = {pid for pid, row in procs.items() if row["name"].lower() in names}
        control = [x for x in listeners if x["port"] == self.port]
        gateway = [x for x in listeners if x["port"] == self.relay_port]
        if offline:
            _require(not (desktop or control or gateway), "桌面、网关进程或监听尚未全部退出")
            return
        _require(len(control) == 1 and control[0]["address"] == "127.0.0.1", "原桌面管理端口不唯一或非本机")
        pid = control[0]["pid"]
        _require(pid in desktop and 1 <= len(desktop) <= 2, "原桌面实例不唯一或端口归属错误")
        proc = procs[pid]
        _require(all(_path(procs[p]["exe"]) == self.exe and procs[p]["birth"] for p in desktop)
                 and (len(desktop) == 1 or proc["ppid"] in desktop - {pid}
                      and procs[proc["ppid"]]["birth"] <= proc["birth"]), "原桌面路径或父子身份异常")
        _require(not gateway or len(gateway) == 1 and gateway[0]["pid"] == pid
                 and gateway[0]["address"] in ("127.0.0.1", "0.0.0.0"), "网关端口并非原桌面独占")
        if self.identity:
            _require(self.identity["desktop_pid"] == pid and self.identity["desktop_birth"] == proc["birth"],
                     "桌面已重启，须重新核实身份")
        return pid, desktop, bool(gateway)

    def _gateway(self, pid, cfg, source, admin):
        token = cfg.get("token")
        if cfg.get("token_file"):
            raw = cfg["token_file"]
            _require(not raw.startswith(("//", "\\\\")), "网关凭据必须来自本机")
            token = (self.repo / Path(raw).expanduser()).read_text("utf-8").strip()
        _require(isinstance(token, str) and token.strip(), "网关凭据缺失")
        health = _http(self.relay_port, pid, "/relay/health?source=1", token=token)
        agent = health["agent"]
        _require(health.get("ok") is True and agent.get("source_probe") is True
                 and agent.get("source_id") == source and agent.get("admin_ref") == admin
                 and {"chat_peek:1", "agent_send:1", "agent_events:1"} <= set(health["features"]),
                 "网关能力、店主或来源不符")
        # This GET is read-only only on a gateway that explicitly advertises source_probe.
        event = _http(self.relay_port, pid, "/relay/events?source=1&probe=1&after=-1", token=token)
        _require(event.get("probe") is True and "events" not in event and event.get("source_id") == source,
                 "网关事件来源探测不符")
        if "prm_db" in health:
            with closing(sqlite3.connect(self.paths["bot_db"].as_uri() + "?mode=ro", uri=True, timeout=1)) as db:
                db.execute("PRAGMA query_only=ON")
                db.execute("PRAGMA trusted_schema=OFF")
                row = db.execute("SELECT value FROM prm_meta WHERE key='db_id'").fetchone()
            _require(row and row[0] and health["prm_db"]["id"] == row[0], "网关关联业务库身份不符")
        stamp = agent["last_poll_at"]
        _require(stamp is None or type(stamp) in (float, int) and 0 < stamp <= time.time() + 2,
                 "网关轮询时间无效")
        return stamp

    def _identity(self, pid, birth, source, admin):
        exe = _hash_file(self.exe)
        _require(not self.expected or exe == self.expected, "运行中桌面 EXE 摘要不符")
        ui = _ui(lambda name: _http(self.port, pid, "/" + name, raw=True))
        # Mirror agent_supervisor.ui_dir. Otherwise the seven served files are inside the pinned EXE.
        for root in (self.repo, self.exe.parent):
            folder = root / assets.DIST
            version = folder / "desktop.version"
            if ((folder / "index.html").is_file() and version.is_file()
                    and version.read_text("utf-8").strip() == assets.UI):
                _require(ui_digest(root) == ui, "桌面实际加载的 UI 与现场文件不符")
                break
        paths = {k: os.path.normcase(str(p)) for k, p in self.paths.items()}
        result = dict(desktop_pid=pid, desktop_birth=birth, port=self.port, relay_port=self.relay_port,
                      exe_sha256=exe, ui_sha256=ui, paths_sha256=_sha(json.dumps(paths, sort_keys=True).encode()),
                      source_sha256=_sha(json.dumps([source, admin]).encode()))
        _require(self.identity is None or result == self.identity, "桌面、网关、UI 或来源身份改变")
        return result

    def _worker(self, procs, pid, live, source):
        record = _json(self.agent / "watch.instance")
        worker = record["pid"]
        owner = _sha(repr([os.path.normcase(str(p)) for p in (self.repo, self.paths["config"])]).encode())
        _require(type(worker) is int and worker in procs and record["owner"] == owner
                 and re.fullmatch("[a-f0-9]{32}", record["id"]) and record.get("launch") == "desktop_supervisor"
                 and record.get("daily") == 1 and record.get("delegation") == 1, "助手实例归属不明")
        proc = procs[worker]
        argv = _argv(proc["cmd"])
        _require(proc["ppid"] == pid and proc["birth"] >= procs[pid]["birth"]
                 and _path(proc["exe"]) == _path(argv[0]) == self.paths["python"]
                 and argv[1:] == ["-X", "utf8", "-m", "src.agent.watch"], "助手启动路径、参数或父进程不符")
        raw = _json(self.agent / "live_status.json", 16_000_000)
        version = _head(self.repo)
        _require(raw.get("schema_version") == 1 and raw["state"] == "running"
                 and raw["pid"] == worker and raw["version_commit"] == version
                 and raw["gateway"]["source_id"] == source, "已加载助手版本、PID 或来源不符")
        _require(raw["mode"]["autonomy"] == live["mode"]["autonomy"] == "manual", "助手当前并非人工模式")
        _require(_held(self.agent / "watch.lock"), "助手未持有监听锁")
        manager = live["manager"]
        now = time.time()
        def recent(n, seconds):
            return type(n) in (int, float) and 0 < n and -2 <= now - n <= seconds
        fresh = (live["fresh"] is True and manager["gateway"]["ok"] is True
                 and manager["can_delegate"] is True and manager["can_daily"] is True
                 and not manager.get("retry_in") and not manager.get("message")
                 and all(item["gateway"]["ok"] is True and item["stage"] not in ("", "degraded", "stopped")
                         and recent(item["heartbeat_at"], 15) and recent(item["gateway"]["last_poll_at"], 60)
                         for item in (live, raw)))
        idle = all(item["stage"] == "idle" and item["active_jobs"] == [] and item["queued"] == []
                   for item in (live, raw)) and not _held(self.agent / "execute.lock")
        instance = _sha(json.dumps([record["id"], proc["birth"]]).encode())
        _require(self.last_instance in (None, instance), "助手在核验期间重启")
        self.last_instance = instance
        return dict(agent=True, pid=worker, instance=instance, version=version, healthy=fresh, idle=idle,
                    heartbeat=live["heartbeat_at"] if fresh else 0, poll=live["gateway"]["last_poll_at"] if fresh else 0)

    def _released(self):
        _require(not _held(self.agent / "watch.lock") and not _held(self.agent / "execute.lock")
                 and not os.path.lexists(self.agent / "watch.instance"), "助手实例或执行锁仍未释放")

    @_safe
    def offline(self):
        """Only for full replacement, after the operator has closed the original desktop."""
        procs, listeners = _inventory()
        self._desktop(procs, listeners, offline=True)
        if self.prm:
            self.prm.check(procs, 0)
        _writers(procs, set(), 0, self.protected)
        self._checkpoint()
        self._released()
        _no_writers(self.dbs)
        return True

    def _status(self, pid):
        settings = _http(self.port, pid, "/api/agent/settings")
        _require(_path(settings["agent_repo_dir"]) == self.repo
                 and _path(settings["agent_python"]) == self.paths["python"], "桌面管理路径与原配置不符")
        status = _http(self.port, pid, "/api/status")
        live = _http(self.port, pid, "/api/agent/live")
        _require(type(status["running"]) is bool, "网关启停状态不明")
        _require(live["manager"]["delegated"] is False, "全权托管已开启或授权不明，请由店主核实")
        return status, live

    @_safe
    def inspect(self):
        procs, listeners = _inventory()
        pid, desktop, gateway = self._desktop(procs, listeners)
        cfg, source, admin = self._checkpoint()
        identity = self._identity(pid, procs[pid]["birth"], source, admin)
        status, live = self._status(pid)
        _require(status["running"] == gateway and not status.get("error"), "网关服务、端口或健康状态不一致")
        poll = None
        if gateway:
            _require(status["db_ok"] is True, "网关业务库未就绪")
            poll = self._gateway(pid, cfg, source, admin)
        state = live["manager"]["state"]
        if state == "running":
            self.observed = False
            self.quiet_poll = False
            _require(gateway, "助手仍在运行但网关已停止")
            result = self._worker(procs, pid, live, source)
            if poll is None or time.time() - poll > 60:
                result["healthy"] = False
        else:
            _require(state == "stopped" and live["fresh"] is False, "助手非稳定状态或由外部实例管理")
            self._released()
            # No one should be polling during the quiet period or on a newly started gateway.
            _require(not gateway or self.quiet_poll is False or self.quiet_poll == poll, "停写后网关仍有轮询")
            self.quiet_poll = poll
            result = dict(agent=False, pid=0, instance="", version="", healthy=False, idle=True, heartbeat=0, poll=0)
        if self.prm:
            result["prm"] = self.prm.check(procs, pid if gateway else 0)
        invites = _writers(procs, desktop, result["pid"], self.protected,
                           verified_prm=(result.get("prm") or {}).get("pid", 0))
        if not gateway:
            # The original desktop can retain idle relay and PRM connections after /api/stop.
            _no_writers(self.dbs, allowed_owners=desktop,
                        allowed_paths={self.paths["relay_db"], self.paths["bot_db"]})
        self.identity = identity.copy()
        return dict(**result, identity=identity, gateway=gateway, invites=invites)

    def healthy(self):
        result = self.inspect()
        _require(result["healthy"], "助手、网关、授权能力、心跳或轮询异常")
        return result

    def _change(self, path, agent, gateway):
        """No retry on POST, including a lost response. Poll only an already identified desktop."""
        pid = self.identity["desktop_pid"]
        try:
            _http(self.port, pid, path, post=True)
        except (OSError, http.client.HTTPException):
            pass  # The command may already have run. Probe the outcome instead of resending.
        end = time.monotonic() + 90
        while time.monotonic() < end:
            procs, listeners = _inventory()
            _, _, listening = self._desktop(procs, listeners)
            status, live = self._status(pid)
            state = live["manager"]["state"]
            _require(state in ("starting", "running", "stopping", "stopped") and not status.get("error"),
                     "桌面启动失败、发生重试或有其他实例接管")
            if path in ("/api/stop", "/api/start"):
                _require(state == "stopped", "网关切换期间助手被重新拉起")
            if status["running"] == listening == gateway and (not gateway or status["db_ok"] is True):
                if ((not agent and state == "stopped") or
                        (agent and state == "running" and live["fresh"] is True and live["gateway"]["ok"] is True
                         and live["gateway"]["last_poll_at"] and live["manager"]["gateway"]["ok"] is True
                         and live["manager"]["can_delegate"] is True and live["manager"]["can_daily"] is True)):
                    result = self.healthy() if agent else self.inspect()
                    _require((result["agent"], result["gateway"]) == (agent, gateway), "启停后状态漂移")
                    return result
            time.sleep(1)
        raise _Blocked("等待启停结果超时，请先核实现场，勿重复发送")

    def _quiet(self, gateway):
        result = self.inspect()
        _require(not result["agent"] and result["gateway"] == gateway, "助手或网关未按顺序停写")
        if not self.observed:
            until = time.monotonic() + 35
            while time.monotonic() < until:
                time.sleep(2)
                result = self.inspect()
                _require(not result["agent"] and result["gateway"] == gateway, "停写观察期间服务被重新拉起")
            self.observed = True
        return result

    @_safe
    def stop_agent(self):
        current = self.healthy()
        _require(current["idle"], "助手还有在途任务、队列或执行锁")
        self._change("/api/agent/stop", False, True)
        self.last_instance = None
        return self._quiet(True)

    @_safe
    def stop_gateway(self):
        self._quiet(True)
        return self._change("/api/stop", False, False)

    @_safe
    def stopped(self):
        return self._quiet(False)

    @_safe
    def start_gateway(self):
        self.stopped()
        return self._change("/api/start", False, True)

    @_safe
    def start_agent(self):
        current = self.inspect()
        _require(not current["agent"] and current["gateway"], "请先核实原网关已启动、助手仍已停止")
        self.observed = False
        return self._change("/api/agent/start", True, True)
