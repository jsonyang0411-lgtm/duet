"""Windows watch lifecycle for upgrade.py. Only the dedicated start-agent-watch.cmd console."""
from __future__ import annotations

import ctypes
import json
import os
import re
import secrets
import subprocess
import sys
import time
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
LAUNCHER = ROOT / "tools" / "agent" / "start-agent-watch.cmd"


class UpgradeError(Exception):
    pass


def identify(rows, launcher, python):
    """Require one exact watch invocation and its own cmd window, never an unrelated Python or --chat."""
    processes = {row["ProcessId"]: row for row in rows}
    found = []
    for pid, row in processes.items():
        command = (row.get("CommandLine") or "").strip()
        if not re.fullmatch(r'(?:"[^"]+"|\S+)\s+-X\s+utf8\s+-m\s+src\.agent\.watch', command):
            continue
        if Path(row.get("ExecutablePath") or "") != python:
            continue
        parent = processes.get(row["ParentProcessId"], {})
        line = (parent.get("CommandLine") or "").strip()
        # Explorer and cmd /d /s /c both quote the entire batch call.
        match = re.fullmatch(r'(?:"[^"]+"|\S+)\s+(?:/[ds]\s+)*/[ck]\s+(.+)', line, re.I)
        if (parent.get("Name", "").lower() == "cmd.exe" and match
                and Path(match.group(1).strip('" ')) == launcher):
            found.append((pid, parent["ProcessId"]))
    return found[0] if len(found) == 1 else None


def instance():
    # Fixed query, no config or model arguments interpolated. Never print raw process data.
    ps = Path(os.environ["SystemRoot"]) / "System32/WindowsPowerShell/v1.0/powershell.exe"
    query = """$ErrorActionPreference='Stop'
[Console]::OutputEncoding=[Text.UTF8Encoding]::new($false)
$s=(Get-Process -Id $PID).SessionId
$a=@(Get-CimInstance Win32_Process -Filter "SessionId=$s AND ((Name='python.exe' AND CommandLine LIKE '%src.agent.watch%') OR (Name='cmd.exe' AND CommandLine LIKE '%start-agent-watch.cmd%'))" |
    Select-Object Name,ProcessId,ParentProcessId,ExecutablePath,CommandLine)
ConvertTo-Json -InputObject $a -Compress"""
    result = subprocess.run([str(ps), "-NoProfile", "-NonInteractive", "-Command", query],
                            capture_output=True, timeout=20)
    if result.returncode:
        raise UpgradeError("无法核对助手的启动窗口，未强行停止任何进程。")
    return identify(json.loads(result.stdout.decode("utf-8-sig")), LAUNCHER, Path(sys.executable))


def interrupt(pair, kernel):
    """Called in a child. A Ctrl+C event is console-wide, so require the exact console membership first."""
    pid, cmd = pair
    kernel.FreeConsole()
    if not kernel.AttachConsole(pid):
        return False
    try:
        ids = (ctypes.c_uint32 * 4)()
        if kernel.GetConsoleProcessList(ids, len(ids)) != 3 or set(ids[:3]) != {pid, cmd, os.getpid()}:
            return False
        if not kernel.SetConsoleCtrlHandler(None, True):
            return False
        return bool(kernel.GenerateConsoleCtrlEvent(0, 0))
    finally:
        kernel.FreeConsole()


def start(guard):
    if not LAUNCHER.is_file():
        raise UpgradeError("找不到微信助手的启动脚本。")
    cmd = Path(os.environ["SystemRoot"]) / "System32/cmd.exe"
    launch = secrets.token_hex(16)
    env = {**os.environ, "WEBOT_PYTHON": sys.executable, "WEBOT_WATCH_LAUNCH": launch,
           "WEBOT_UPGRADE_GUARD": str(guard)}
    window = subprocess.Popen(f'"{cmd}" /d /s /c ""{LAUNCHER}""', cwd=ROOT, env=env,
                              creationflags=subprocess.CREATE_NEW_CONSOLE)
    return window, launch


def stop(st, busy, expected=None):
    from src.agent import watch_instance

    if not busy():
        return
    record = watch_instance.current(st)
    if expected is not None and (not record or record.get("launch") != expected):
        raise UpgradeError("正在运行的窗口已变化，请核实助手状态。")
    if record:
        watch_instance.request_file(st, record).touch(exist_ok=True)
        sent = True
    else:
        # First upgrade from 73fd625 or older. Never broadcast to a shared terminal.
        if (st.agent_home / "watch.instance").exists():
            raise UpgradeError("现有助手来自其他目录或状态无法验证，未切换。")
        pair = instance()
        sent = bool(pair and subprocess.run(
            [sys.executable, "-I", "-B", str(Path(__file__).resolve()), *map(str, pair)],
            timeout=30, capture_output=True).returncode == 0)
    if not sent:
        print("无法独立确认旧窗口。请只在原微信助手窗口按一次 Ctrl+C，本程序会自动继续。", flush=True)
    else:
        print("已请求原助手做完当前任务后退出，请勿再次按 Ctrl+C。", flush=True)
    for _ in range(300):
        if not busy():
            return
        time.sleep(1)
    raise UpgradeError("等待原助手释放锁超时，未强杀进程，请查看原助手窗口。")


if __name__ == "__main__":
    # Re-check the pair right before attaching. PID alone never authorises a signal.
    pair = tuple(map(int, sys.argv[1:]))
    sys.exit(0 if pair == instance() and interrupt(pair, ctypes.windll.kernel32) else 1)
