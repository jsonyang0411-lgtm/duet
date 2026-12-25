#!/usr/bin/env python3
"""Offline probe B. Only synthetic grants and subprocesses started by this file.

Run with Python 3.9+ and --output NEW_DIRECTORY. The driver observes a desktop
fixture and its worker through their shared stdout. Only the desktop holds the
write end of the worker's stdin. No application imports, lease files or sockets.
"""
from __future__ import annotations

import argparse
import concurrent.futures
import json
import math
import os
import queue
import signal
import subprocess
import sys
import threading
import time
from pathlib import Path

CASES = {"close": "正常关闭", "crash": "未捕获异常", "kill": "强制终止", "restart": "子进程自行重启"}
MODES = {"delegated": b"D", "daily": b"A"}
ROUNDS = 20
LIMIT_NS = 50_000_000
TIMEOUT = 10
RESTART = 75
CRASH = "probe B simulated desktop crash"


class Grant:
    """One grant per process. The two flags share one lock and one terminal state."""

    def __init__(self):
        self.lock = threading.Lock()
        self.flags = (False, False)
        self.closed = False

    def snapshot(self):
        with self.lock:
            return self.flags

    def arm(self, mode):
        with self.lock:
            if self.closed or any(self.flags) or mode not in MODES.values():
                return False
            self.flags = (mode == b"D", mode == b"A")
            return True

    def revoke(self):
        with self.lock:
            self.closed = True
            self.flags = (False, False)


def emit(event, grant, **extra):
    delegated, daily = grant.snapshot()
    message = dict(event=event, pid=os.getpid(), delegated=delegated, daily=daily, **extra)
    sys.stdout.buffer.write((json.dumps(message) + "\n").encode("ascii"))
    sys.stdout.buffer.flush()


def await_loss(fd, grant):
    try:
        data = os.read(fd, 1)
    finally:
        grant.revoke()  # deny even on a broken or unreadable channel
    if data not in (b"", b"R"):
        raise ValueError("invalid lifecycle signal")
    return "restart" if data else "eof"


def worker():
    grant = Grant()
    emit("boot", grant, parent=os.getppid())
    initial = os.read(0, 1)
    if not initial:
        emit("manual", grant)
        return 0
    if not grant.arm(initial):
        raise ValueError("invalid initial grant")

    listening = threading.Event()
    outcome = concurrent.futures.Future()

    def listen():
        listening.set()
        try:
            outcome.set_result(await_loss(0, grant))
        except Exception as exc:
            outcome.set_exception(exc)

    reader = threading.Thread(target=listen, daemon=True)
    reader.start()
    if not listening.wait(TIMEOUT):
        raise TimeoutError("listener")
    emit("ready", grant)
    reason = outcome.result(timeout=TIMEOUT)
    emit("cleared", grant, reason=reason)
    if any(grant.arm(m) for m in MODES.values()):
        raise RuntimeError("grant resurrected")
    emit("denied", grant)
    return RESTART if reason == "restart" else 0


def spawn(*args, stdout):
    # Bypass Windows venv launchers. Verify the actual parent PID before kill.
    # Unbuffered pipes also avoid waiting for a stuck reader's buffer lock on close.
    python = getattr(sys, "_base_executable", None) or sys.executable
    return subprocess.Popen(
        [python, "-I", "-B", "-S", "-u", "-X", "utf8", str(Path(__file__).resolve()), *args],
        stdin=subprocess.PIPE, stdout=stdout, stderr=subprocess.STDOUT,
        bufsize=0, close_fds=True, creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0))


def desktop(mode):
    child = spawn("--worker", stdout=sys.stdout)
    child.stdin.write(MODES[mode])
    command = os.read(0, 1)
    if command == b"C":
        child.stdin.close()
        return 0
    if command == b"E":
        # No context manager or cleanup here. Let interpreter teardown close the pipe.
        raise RuntimeError(CRASH)
    if command != b"R":
        raise ValueError("unexpected driver disconnect")
    child.stdin.write(b"R")
    if child.wait(timeout=TIMEOUT) != RESTART:
        raise RuntimeError("expected voluntary restart")
    child.stdin.close()
    # Same executable and entry point, no grant replayed on the new channel.
    fresh = spawn("--worker", stdout=sys.stdout)
    fresh.stdin.close()
    return fresh.wait(timeout=TIMEOUT)


def read_lines(stream, messages, errors):
    try:
        for line in stream:
            if line.startswith(b"{"):
                messages.put(line)
            else:
                errors.append(line.strip())
    except OSError as error:
        errors.append(type(error).__name__.encode())
    finally:
        messages.put(None)


def check_event(event, name, pid, mode=None):
    if (not isinstance(event, dict) or event.get("event") != name
            or type(event.get("pid")) is not int or event["pid"] <= 0 or event["pid"] != pid
            or event.get("delegated") is not (mode == "delegated")
            or event.get("daily") is not (mode == "daily")):
        raise ValueError("invalid " + name + " evidence")


def measure(case, mode):
    """Measure an upper bound on one driver clock, including scheduling and receipt."""
    with spawn("--desktop", mode, stdout=subprocess.PIPE) as parent:
        messages = queue.Queue()
        errors = []
        reader = threading.Thread(target=read_lines, args=(parent.stdout, messages, errors), daemon=True)
        reader.start()
        deadline = time.monotonic() + TIMEOUT

        def receive(*, end=False):
            try:
                line = messages.get(timeout=max(0, deadline - time.monotonic()))
            except queue.Empty:
                raise TimeoutError("incomplete fixture output") from None
            if (line is None) != end:
                raise ValueError("missing or extra event")
            if not end:
                return json.loads(line)

        try:
            boot = receive()
            pid = boot["pid"]
            check_event(boot, "boot", pid)
            check_event(receive(), "ready", pid, mode)
            if boot["parent"] != parent.pid or parent.poll() is not None:
                raise ValueError("wrong or dead parent")
            start = time.perf_counter_ns()
            if case == "kill":
                parent.kill()  # Only this Popen handle, never a supplied PID.
            else:
                parent.stdin.write({"close": b"C", "crash": b"E", "restart": b"R"}[case])
            cleared = receive()
            latency = time.perf_counter_ns() - start
            check_event(cleared, "cleared", pid)
            if cleared["reason"] != ("restart" if case == "restart" else "eof"):
                raise ValueError("wrong revocation path")
            check_event(receive(), "denied", pid)
            row = dict(pid=pid, parent=parent.pid, reason=cleared["reason"], revoke_ns=latency)
            if case == "restart":
                fresh = receive()
                row.update(fresh_ns=time.perf_counter_ns() - start, fresh_pid=fresh["pid"])
                check_event(fresh, "boot", fresh["pid"])
                if fresh["parent"] != parent.pid or fresh["pid"] == pid:
                    raise ValueError("not a new worker of the same desktop")
                check_event(receive(), "manual", fresh["pid"])
            receive(end=True)
            rc = parent.wait(timeout=TIMEOUT)
            killed = 1 if os.name == "nt" else -signal.SIGKILL
            if rc != {"crash": 1, "kill": killed}.get(case, 0):
                raise ValueError("unexpected parent exit")
            if case == "crash":
                if not errors or errors[-1] != ("RuntimeError: " + CRASH).encode():
                    raise ValueError("no evidence of uncaught exception")
            elif errors:
                raise ValueError("unexpected subprocess output")
            return dict(row, exit_code=rc)
        finally:
            if parent.poll() is None:
                parent.kill()
            reader.join(TIMEOUT)
            if reader.is_alive():
                raise TimeoutError("fixture still owns a write handle")
            if any(b"PermissionError" in line for line in errors):
                raise PermissionError("fixture reported PermissionError")


def trial(case, number):
    mode = "delegated" if number % 2 else "daily"
    row = dict(case=case, round=number, mode=mode)
    try:
        return dict(row, **measure(case, mode))
    except Exception as exc:
        # Never silently discard a slow, incomplete or failed trial.
        return dict(row, error=type(exc).__name__, detail=str(exc)[:160])


def p95(samples):
    return sorted(samples)[math.ceil(len(samples) * 0.95) - 1]


def summarize(rows):
    result = {}
    for case in CASES:
        subset = [r for r in rows if r["case"] == case]
        passed = [r for r in subset if "error" not in r]
        failures = sum(r.get("error") == "PermissionError" for r in subset)
        times = [r["revoke_ns"] for r in passed]
        complete = sorted(r["round"] for r in passed) == list(range(1, ROUNDS + 1))
        summary = dict(valid=len(passed), permission_errors=failures, ok=False)
        if complete and len(subset) == ROUNDS:
            latency = p95(times)
            summary.update(p95_ns=latency, max_ns=max(times), ok=latency < LIMIT_NS)
            if case == "restart":
                summary["fresh_p95_ns"] = p95([r["fresh_ns"] for r in passed])
        result[case] = summary
    return result


def benchmark():
    start = time.perf_counter()
    rows = []
    with concurrent.futures.ThreadPoolExecutor(max_workers=len(CASES)) as pool:
        for number in range(1, ROUNDS + 1):
            batch = [pool.submit(trial, case, number) for case in CASES]
            rows.extend(job.result() for job in batch)
            if any("error" in row for row in rows[-len(CASES):]):
                break
    summary = summarize(rows)
    return dict(platform=sys.platform, python=sys.version.split()[0], bits=64 if sys.maxsize > 2**32 else 32,
                kill="TerminateProcess" if os.name == "nt" else "SIGKILL",
                seconds=round(time.perf_counter() - start, 3), target_ns=LIMIT_NS,
                ok=all(s["ok"] for s in summary.values()), summary=summary, trials=rows)


def ms(value):
    return "未计" if value is None else f"{value / 1_000_000:.4f}"


def markdown(report):
    status = "达标" if report["ok"] else "未达标或证据不全"
    lines = [
        "# WeBot 探针 B · 匿名管道失联撤权", "",
        f'{report["platform"]} · Python {report["python"]} ({report["bits"]} 位) · {report["kill"]} · '
        f'{report["seconds"]} 秒 · {status}', "",
        "| 故障 | 有效轮次 | 撤权 P95（ms） | 最大值（ms） | PermissionError | 新进程无权就绪 P95（ms） |",
        "|---|---:|---:|---:|---:|---:|"]
    for case, name in CASES.items():
        s = report["summary"][case]
        fresh = ms(s.get("fresh_p95_ns")) if case == "restart" else "—"
        lines.append(f'| {name} | {s["valid"]}/{ROUNDS} | {ms(s.get("p95_ns"))} | '
                     f'{ms(s.get("max_ns"))} | {s["permission_errors"]} | {fresh} |')
    for r in report["trials"]:
        if "error" in r:
            lines.append(f'\n第 {r["round"]} 轮 {CASES[r["case"]]} 失败，{r["error"]}。详见 JSON。')
    lines += [
        "", "每轮并发四组独立父子进程，奇数轮 delegated，偶数轮 daily。各 20 轮中第 19 小的撤权耗时须低于 50 ms，"
        "且每轮证据齐全、无错误。遇故障当轮结束后停止，缺样本的组不报分位数。", "",
        "驱动在同一进程用高精度时钟从触发故障计到收到清权回执，含调度和传输。前三组由 EOF 撤权。"
        "第四组收到重启信号后主动清权退出，父进程按退出码拉起相同程序，单列从触发到新进程首次无权回执的耗时。"
        "每轮另查旧实例拒绝重新授权。", "",
        "现行 delegated 文件租期上限 10,000 ms，约每 2 秒续租。该上限不是实测 P95，daily 是进程内授权。"
        "本探针没有文件续租，PermissionError 统计出现该错误的轮次，未对照 NTFS 文件争用。", "",
        "## 与 tests/test_web_lease.py 的覆盖对照", "",
        "按 c499427 的 12 个函数、34 个参数化用例分组。行号便于复核，原测试均须保留。", "",
        "| 原测试行号 | 原有边界 | 项数 | 本原型能验证的范围 |",
        "|---|---|---:|---|",
        "| 45、291 | 同一时钟刻度、重试不延长租期 | 2 | 无租期计算 |",
        "| 95、118、187、223 | 首续租与读者并发、读写替换失败、读者占用、读回忙时只发布一次 | 12 | 不写租约，未模拟文件争用 |",
        "| 137 | 替换重试中撤权、过期、换实例或来源、心跳异常、停机、损坏等 | 15 | 仅类比退出及实例隔离，未执行替换重试 |",
        "| 241、254、271、281、303 | 旧请求、清理竞争、等锁停机、忙读后复查撤权标记、显式重新授权 | 5 | 验证旧通道不能复权，新进程无权，未测生产请求协议 |",
        "", "桌面卡死但仍持有写端、写端泄漏、显式降级、在途动作和执行前复核都需要另行验证。"
        "本实验不能单独证明可以移除生产租约。", ""]
    return "\n".join(lines)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--output", type=Path, required=True, help="new report directory")
    args = parser.parse_args()
    args.output.mkdir()
    report = benchmark()
    for name, content in (("report.json", json.dumps(report, indent=2)),
                          ("report.md", markdown(report))):
        with (args.output / name).open("x", encoding="utf-8") as stream:
            stream.write(content)
    print("PASS" if report["ok"] else "FAIL", args.output)
    return 0 if report["ok"] else 1


if __name__ == "__main__":
    if sys.argv[1:2] in (["--worker"], ["--desktop"]):
        # Bound even the initial handshake if a fixture is orphaned or stalls.
        watchdog = threading.Timer(TIMEOUT + 2, os._exit, args=(124,))
        watchdog.daemon = True
        watchdog.start()
        sys.exit(worker() if sys.argv[1] == "--worker" else desktop(sys.argv[2]))
    sys.exit(main())
