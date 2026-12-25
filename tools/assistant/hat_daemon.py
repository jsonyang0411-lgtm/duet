"""Private, line-framed connection to a single read-only hat kit.

The Agent owns the child. A short-lived assist.py can borrow it via an
inherited handle, never a listening port or a filesystem rendezvous.
"""
from __future__ import annotations

import json
import os
import queue
import subprocess
import threading
import time
from pathlib import Path

HANDLE = "WEBOT_HAT_CHANNEL"
RUNTIME = Path(__file__).with_name("hat_runtime.py").resolve()
_channel = None


def active():
    return _channel is not None or HANDLE in os.environ


def borrow(argv, timeout):
    """In assist.py only. Return None on failure so the existing run_hat can take over."""
    global _channel
    if _channel is None and HANDLE not in os.environ:
        return None
    try:
        if _channel is None:
            from multiprocessing import connection
            handle = int(os.environ.pop(HANDLE))
            if os.name == "nt":
                os.set_handle_inheritable(handle, False)
                _channel = connection.PipeConnection(handle)
            else:
                os.set_inheritable(handle, False)
                _channel = connection.Connection(handle)
        _channel.send_bytes(json.dumps([argv, timeout]).encode())
        if _channel.poll(timeout):
            return json.loads(_channel.recv_bytes())
    except (OSError, EOFError, ValueError, TypeError):
        pass
    # Never interpret a late match reply as the following sheet's response.
    if _channel is not None:
        _channel.close()
        _channel = None
    return None


def corresponds(result, args):
    """Check each original and SKU, not just the number of returned rows."""
    if not isinstance(result, dict) or "error" in result:
        return False
    if args[0] == "match":
        photos = result.get("photos")
        return (isinstance(photos, list) and all(isinstance(r, dict) and isinstance(r.get("hats"), list) for r in photos)
                and [r.get("photo") for r in photos] == args[1:args.index("--top")])
    rows = result.get("rows")
    return (isinstance(rows, list) and isinstance(result.get("sheet"), str) and bool(result["sheet"])
            and all(isinstance(r, dict) and isinstance(r.get("ok"), bool) for r in rows)
            and [[r.get("photo"), r.get("code")] for r in rows] ==
            [arg.rsplit("=", 1) for arg in args[1:args.index("--json")]])


class HatDaemon:
    def __init__(self, python, root, idle_sec=600, cache_max=64):
        self.python, self.root = str(python), Path(root).resolve()
        self.idle_sec, self.cache_max = idle_sec, cache_max
        self.lock = threading.Lock()
        self.proc = None
        self.sequence = 0
        self.closed = threading.Event()

    def _start(self):
        from src.agent.filelock import oscompat
        flags = oscompat().new_group()
        if os.name == "nt":
            flags["creationflags"] |= subprocess.CREATE_NO_WINDOW
        self.proc = subprocess.Popen(
            [self.python, "-B", "-X", "utf8", str(RUNTIME), "--daemon", str(self.root),
             "--idle-sec", str(self.idle_sec), "--cache-max", str(self.cache_max)],
            cwd=str(self.root), stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.DEVNULL,
            env=dict(os.environ, HAT_NO_JST="1", HF_HUB_OFFLINE="1", TRANSFORMERS_OFFLINE="1",
                     TOKENIZERS_PARALLELISM="false", PYTHONUTF8="1", PYTHONIOENCODING="utf-8"), **flags)

        # Reap an idle exit even if there is no later request or shutdown
        # for hours. Popen.wait can also be called by close() concurrently.
        threading.Thread(target=self.proc.wait, daemon=True).start()

    def _stop(self, *, force):
        from src.agent.filelock import oscompat
        proc, self.proc = self.proc, None
        if proc is None:
            return
        if not force:
            try:
                proc.stdin.close()
                proc.wait(timeout=2)
            except (OSError, subprocess.TimeoutExpired):
                pass
        if proc.poll() is None:
            oscompat().kill_tree(proc)
            proc.wait(timeout=5)
        for stream in (proc.stdin, proc.stdout):
            try:
                stream.close()
            except OSError:
                pass

    def close(self):
        self.closed.set()
        if not self.lock.acquire(blocking=False):
            from src.agent.filelock import oscompat
            proc = self.proc
            if proc is not None and proc.poll() is None:
                oscompat().kill_tree(proc)
            self.lock.acquire()
        try:
            self._stop(force=False)
        finally:
            self.lock.release()

    def request(self, generation, options, args, timeout):
        """A single budget for queueing, loading, writing and reading. Never retry a bad wire."""
        deadline = time.monotonic() + timeout
        if not self.lock.acquire(timeout=timeout):
            return None
        valid = False
        try:
            if self.closed.is_set():
                return None
            if self.proc is None or self.proc.poll() is not None:
                self._stop(force=True)
                self._start()
            if self.closed.is_set():
                return None
            proc = self.proc
            self.sequence += 1
            frame = dict(id=self.sequence, generation=str(generation), options=options, args=args)
            data = (json.dumps(frame, ensure_ascii=False, allow_nan=False) + "\n").encode("utf-8")
            answer = queue.Queue()

            def exchange():
                try:
                    proc.stdin.write(data)
                    proc.stdin.flush()
                    line = proc.stdout.readline()
                    answer.put(json.loads(line) if line.endswith(b"\n") else None)
                except (OSError, ValueError):
                    answer.put(None)

            threading.Thread(target=exchange, daemon=True).start()
            response = answer.get(timeout=max(0, deadline - time.monotonic()))
            if isinstance(response, dict) and type(response.get("id")) is int and response["id"] == self.sequence:
                result = response.get("result")
                if corresponds(result, args):
                    valid = True
                    return result
        except (OSError, ValueError, TypeError, queue.Empty, subprocess.SubprocessError):
            pass
        finally:
            try:
                if not valid:
                    self._stop(force=True)
            finally:
                self.lock.release()
        return None
