"""Evidence for the dedicated Windows PRM worker. No worker imports, signals or task requests."""
from __future__ import annotations

import ctypes
import hashlib
import math
import os
import re
import socket
import struct
import subprocess
from pathlib import Path

from tools import deploy_runtime as rt
from tools.deploy_runtime import _require, _safe


_FOLDER = Path("tools/claude_relay")
_WORKER = _FOLDER / "worker.py"
_START = _FOLDER / "start-prm-worker.cmd"
# The reviewed script cds to its own checkout, runs one interpreter and retries only on specific exits.
_SCRIPT_SHA = "f0a29480df51d3223814da52a3f1b800e964f244827363430e963234d3cadd79"
_PYTHON = re.compile(r"python[\d.]*\.exe", re.I)
_CANDIDATE = re.compile(r"(?:^|[\s\\/\"])worker\.py[cw]?\b|claude_relay\.worker\b|--kinds[=\s]", re.I)


def _system_cmd():
    buf = ctypes.create_unicode_buffer(32768)
    n = ctypes.windll.kernel32.GetSystemDirectoryW(buf, len(buf))
    _require(0 < n < len(buf), "无法核实 Windows 系统目录")
    return Path(buf.value) / "cmd.exe"


def _file(path):
    _require(path.is_absolute() and not path.drive.startswith("\\\\") and ".." not in path.parts
             and path.resolve(strict=True) == path and path.is_file(), "PRM 启动或锁路径不符")
    return path


def _sources(repo, python, home):
    cmd = _file(_system_cmd())
    script = _file(repo / _START)
    _file(repo / _WORKER)
    _file(home / "config.json")
    _require(_PYTHON.fullmatch(_file(python).name), "PRM 解释器类型不符")
    for path in (cmd, script, python, home):
        _require(not re.search(r'[\x00-\x1f"%!&|^<>]', str(path)), "PRM 启动路径含命令特殊字符")
    _require(script.stat().st_size <= 16384 and
             hashlib.sha256(script.read_bytes().replace(b"\r\n", b"\n")).hexdigest() == _SCRIPT_SHA,
             "PRM 启动脚本与核定版本不符")
    return cmd, script


def _launcher(proc, cmd, script):
    # cmd.exe /c does not use CommandLineToArgvW for its command. Accept Explorer's extra quote
    # pair (sometimes with a trailing space inside it) and the explicit /d /v:off /s launch below.
    _require(proc["name"].lower() == "cmd.exe" and Path(proc["exe"]) == cmd, "PRM 父进程不是系统命令行")
    pattern = (r'(?:"{0}"|{0}|cmd\.exe)\s+(?:/d\s+)?(?:/v:off\s+)?(?:/s\s+)?/c\s+'
               r'(?:""{1}"[ \t]*"|"{1}"|{2})')
    simple = re.escape(str(script)) if not re.search(r'\s', str(script)) else '(?!)'
    _require(re.fullmatch(pattern.format(re.escape(str(cmd)), re.escape(str(script)), simple),
                          proc["cmd"].strip(), re.I), "PRM 父命令行与核定脚本不符")


def _rows(family):
    """One GetExtendedTcpTable snapshot contains both ends of a local connection."""
    table = ctypes.windll.iphlpapi.GetExtendedTcpTable
    size = ctypes.c_uint32()
    for _ in range(4):
        _require(size.value <= 64 * 1024 * 1024, "TCP 连接表过大")
        data = ctypes.create_string_buffer(size.value) if size.value else None
        code = table(data, ctypes.byref(size), False, family, 4, 0)  # TCP_TABLE_OWNER_PID_CONNECTIONS
        if code != 122:  # ERROR_INSUFFICIENT_BUFFER
            break
    _require(code == 0 and data is not None, "无法核实 PRM 的 TCP 连接")
    ipv4 = family == socket.AF_INET
    layout = struct.Struct("<I4sI4sII" if ipv4 else "<16sII16sIIII")
    count, = struct.unpack_from("<I", data)
    _require(4 + count * layout.size <= len(data), "TCP 连接表不完整")
    for n in range(count):
        row = layout.unpack_from(data, 4 + n * layout.size)
        if ipv4:
            state, local, lp, remote, rp, pid = row
        else:
            local, _, lp, remote, _, rp, state, pid = row
        if state == 5:  # ESTABLISHED
            yield pid, local, socket.ntohs(lp & 65535), remote, socket.ntohs(rp & 65535)


def _connection(pid, port, desktop):
    rows = [row for family in (socket.AF_INET, socket.AF_INET6) for row in _rows(family)
            if row[0] in (pid, desktop)]
    clients = [r for r in rows if r[0] == pid]
    if not clients:
        return 0
    _, addr, source, peer, target = clients[0]
    _require(len(clients) == 1 and desktop > 0 and desktop != pid and source and source != port
             and addr == peer and peer in (b"\x7f\0\0\1", b"\0" * 15 + b"\1") and target == port
             and rows.count((desktop, peer, target, addr, source)) == 1,
             "PRM 连接不唯一、非本机或未由原网关接收")
    return source


class Busy(rt._Blocked):
    """Identified worker with children. Never counts as idle, even during launch."""

    def __init__(self, worker):
        self.worker = worker
        super().__init__("PRM 仍有子进程，请等其自然结束")


@_safe
def observe(procs: dict, repo: Path, python: Path, home: Path, relay_port: int, desktop_pid: int):
    """Only the reviewed launcher may justify a relative worker path. Never return raw CIM data."""
    workers = []
    launchers = set()
    for pid, proc in procs.items():
        line = proc.get("cmd") or ""
        if _CANDIDATE.search(line):
            workers.append(pid)
        if _START.name in line.lower():
            launchers.add(pid)
    if not workers and not launchers:
        return None
    cmd, script = _sources(repo, python, home)
    _require(len(workers) <= 1, "发现多个 worker 或同步子进程")
    for parent in launchers:
        _launcher(procs[parent], cmd, script)
        # The batch script's final pause leaves a cmd window around after a normal stop.
        # A timeout child means it may be preparing to restart.
        _require(all(p in workers or row["name"].lower() == "conhost.exe"
                     for p, row in procs.items() if row["ppid"] == parent), "PRM 启动脚本即将重拉或仍有其他子进程")
    if not workers:
        return None
    pid, = workers
    proc = procs[pid]
    parent = proc["ppid"]
    _require(type(pid) is int and pid > 0 and pid == proc["pid"] and parent in launchers
             and parent == procs[parent]["pid"] and parent > 0
             and type(proc["birth"]) is int and type(procs[parent]["birth"]) is int
             and 0 < procs[parent]["birth"] < proc["birth"], "PRM 进程与父脚本身份或创建时间不符")
    argv = rt._argv(proc["cmd"])
    _require(Path(proc["exe"]) == python and proc["name"].lower() == python.name.lower()
             and len(argv) == 7 and (argv[0].lower() in ("python", "python.exe") or Path(argv[0]) == python)
             and argv[1:3] == ["-X", "utf8"] and Path(argv[3]) in (_WORKER, repo / _WORKER)
             and argv[4:] == ["--stay-awake", "--kinds", "prm"], "发现非标准 PRM 实例、参数或启动来源")
    worker = dict(pid=pid, birth=proc["birth"], parent=parent, parent_birth=procs[parent]["birth"])
    if any(p["ppid"] == pid for p in procs.values()):
        raise Busy(worker)
    return dict(worker, connection=_connection(pid, relay_port, desktop_pid))


class _ProcessInfo(ctypes.Structure):
    # RM_PROCESS_INFO with RM_UNIQUE_PROCESS and FILETIME inlined (all DWORD-aligned).
    _fields_ = [("pid", ctypes.c_uint32), ("creation", ctypes.c_uint32 * 2),
                ("app", ctypes.c_wchar * 256), ("service", ctypes.c_wchar * 64),
                ("type", ctypes.c_uint32), ("status", ctypes.c_uint32),
                ("session", ctypes.c_uint32), ("restartable", ctypes.c_int32)]


@_safe
def check_owner(home: Path, pid: int):
    """Restart Manager identifies openers. The caller separately verifies the first-byte lock."""
    path = _file(home / "worker-prm.lock")
    _require(type(pid) is int and pid > 0 and path.stat().st_nlink == 1, "PRM 锁或进程身份不明")
    rm = ctypes.WinDLL("rstrtmgr.dll", winmode=0x800)  # LOAD_LIBRARY_SEARCH_SYSTEM32
    session = ctypes.c_uint32()
    key = ctypes.create_unicode_buffer(33)
    _require(rm.RmStartSession(ctypes.byref(session), 0, key) == 0, "无法核实 PRM 锁归属")
    try:
        files = (ctypes.c_wchar_p * 1)(str(path))
        _require(rm.RmRegisterResources(session, 1, files, 0, None, 0, None) == 0, "无法核实 PRM 锁文件")
        need, count, why = ctypes.c_uint32(), ctypes.c_uint32(1), ctypes.c_uint32()
        info = _ProcessInfo()
        code = rm.RmGetList(session, ctypes.byref(need), ctypes.byref(count), ctypes.byref(info), ctypes.byref(why))
        _require(code == 0 and count.value == 1 and info.pid == pid and not why.value,
                 "PRM 锁占用者不唯一或与核定进程不符")
    finally:
        _require(rm.RmEndSession(session) == 0, "无法完成 PRM 锁归属核实")


@_safe
def wait_exit(pid: int, timeout: float) -> int:
    """Observe the previously identified lock waiter's exit. Never request process termination rights."""
    _require(type(pid) is int and 0 < pid < 2**32 and type(timeout) in (float, int)
             and 0 < timeout < 4294967, "PRM 候锁进程或等待时间无效")
    kernel = ctypes.WinDLL("kernel32.dll", use_last_error=True)
    kernel.OpenProcess.restype = ctypes.c_void_p
    # SYNCHRONIZE | PROCESS_QUERY_LIMITED_INFORMATION. Keep the full handle width on 64-bit Windows.
    handle = ctypes.c_void_p(kernel.OpenProcess(0x00101000, False, pid))
    _require(handle.value, "不能核实 PRM 候锁进程")
    try:
        result = kernel.WaitForSingleObject(handle, ctypes.c_uint32(math.ceil(timeout * 1000)))
        _require(result == 0, "PRM 候锁进程未按时退出或无法核实")
        code = ctypes.c_uint32()
        _require(kernel.GetExitCodeProcess(handle, ctypes.byref(code)), "无法核实 PRM 候锁进程退出码")
        return code.value
    finally:
        _require(kernel.CloseHandle(handle), "无法释放 PRM 候锁进程句柄")


_JOB_EXTENDED_LIMIT_INFO = 9
_LIMIT_BREAKAWAY_OK = 0x00000800
_LIMIT_SILENT_BREAKAWAY_OK = 0x00001000
_LIMIT_KILL_ON_JOB_CLOSE = 0x00002000
_CREATE_BREAKAWAY_FROM_JOB = 0x01000000


class _JobBasicLimitInfo(ctypes.Structure):
    _fields_ = [
        ("per_process_user_time_limit", ctypes.c_int64),
        ("per_job_user_time_limit", ctypes.c_int64),
        ("limit_flags", ctypes.c_uint32),
        ("minimum_working_set_size", ctypes.c_size_t),
        ("maximum_working_set_size", ctypes.c_size_t),
        ("active_process_limit", ctypes.c_uint32),
        ("affinity", ctypes.c_size_t),
        ("priority_class", ctypes.c_uint32),
        ("scheduling_class", ctypes.c_uint32),
    ]
    # Win32 rounds the structure up to 8 bytes even on x86. Some POSIX x86 ABIs do not.
    if ctypes.sizeof(ctypes.c_size_t) == 4 and ctypes.alignment(ctypes.c_int64) == 4:
        _fields_.append(("_padding", ctypes.c_uint32))


class _IoCounters(ctypes.Structure):
    _fields_ = [
        ("read_operation_count", ctypes.c_uint64),
        ("write_operation_count", ctypes.c_uint64),
        ("other_operation_count", ctypes.c_uint64),
        ("read_transfer_count", ctypes.c_uint64),
        ("write_transfer_count", ctypes.c_uint64),
        ("other_transfer_count", ctypes.c_uint64),
    ]


class _JobExtendedLimitInfo(ctypes.Structure):
    _fields_ = [
        ("basic", _JobBasicLimitInfo),
        ("io", _IoCounters),
        ("process_memory", ctypes.c_size_t),
        ("job_memory", ctypes.c_size_t),
        ("peak_process_memory", ctypes.c_size_t),
        ("peak_job_memory", ctypes.c_size_t),
    ]


@_safe
def launch_flags() -> int:
    """A new console alone does not protect the worker when the caller's job closes."""
    console = getattr(subprocess, "CREATE_NEW_CONSOLE", 0x10)
    unknown = "无法核实当前命令行进程作业约束，请改用本机独立 PowerShell 窗口执行"
    kernel = ctypes.WinDLL("kernel32", use_last_error=True)
    kernel.GetCurrentProcess.argtypes = []
    kernel.GetCurrentProcess.restype = ctypes.c_void_p
    kernel.IsProcessInJob.argtypes = [ctypes.c_void_p, ctypes.c_void_p, ctypes.POINTER(ctypes.c_int)]
    kernel.IsProcessInJob.restype = ctypes.c_int
    in_job = ctypes.c_int()
    _require(kernel.IsProcessInJob(kernel.GetCurrentProcess(), None, ctypes.byref(in_job)), unknown)
    if not in_job.value:
        return console

    query = kernel.QueryInformationJobObject
    query.argtypes = [ctypes.c_void_p, ctypes.c_int, ctypes.c_void_p, ctypes.c_uint32,
                      ctypes.POINTER(ctypes.c_uint32)]
    query.restype = ctypes.c_int
    info = _JobExtendedLimitInfo()
    _require(query(None, _JOB_EXTENDED_LIMIT_INFO, ctypes.byref(info), ctypes.sizeof(info), None), unknown)
    flags = info.basic.limit_flags
    # Request explicit breakaway only when necessary. An outer job may deny it.
    if not (flags & _LIMIT_KILL_ON_JOB_CLOSE) or flags & _LIMIT_SILENT_BREAKAWAY_OK:
        return console
    if flags & _LIMIT_BREAKAWAY_OK:
        return console | _CREATE_BREAKAWAY_FROM_JOB
    raise rt._Blocked("当前命令行容器退出时会回收子进程，请改用本机独立 PowerShell 窗口执行")


class NotCreated(rt._Blocked):
    """Windows rejected CreateProcess. A lost receipt does not qualify."""


@_safe
def launch(repo: Path, python: Path, home: Path) -> int:
    """Start the original batch file once, in its own console. The controller verifies its new tree."""
    cmd, script = _sources(repo, python, home)
    drop = {"PYTHONPATH", "PYTHONHOME", "PYTHONINSPECT", "PYTHONSTARTUP", "RELAY_URL", "RELAY_TOKEN",
            "CLAUDE_RELAY_HOME", "WEBOT_PYTHON"}
    env = {k: v for k, v in os.environ.items() if k.upper() not in drop}
    env.update(WEBOT_PYTHON=str(python), CLAUDE_RELAY_HOME=str(home))
    line = f'"{cmd}" /d /v:off /s /c ""{script}""'
    flags = launch_flags()
    try:
        child = subprocess.Popen(line, executable=str(cmd), cwd=repo, env=env, close_fds=True,
                                 creationflags=flags)
    except (FileNotFoundError, PermissionError):
        raise NotCreated("系统拒绝创建 PRM 启动进程，保留记录后按原目录恢复") from None
    return child.pid
