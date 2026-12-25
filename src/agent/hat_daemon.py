"""Share the kit process between isolated assist.py reads, without importing worker or ML code."""
from __future__ import annotations

import atexit
import contextlib
import json
import os
import subprocess
import threading
import time
from pathlib import Path

from tools.assistant.hat_daemon import HANDLE, RUNTIME, HatDaemon

_clients = {}
_lock = threading.Lock()
_epoch = 0
_READS = {"match", "sheet", "return-match", "preview", "preview-again"}


def close_all():
    global _epoch
    with _lock:
        _epoch += 1
        for client in _clients.values():
            client.close()
        _clients.clear()


atexit.register(close_all)


def _request(config, argv, timeout, epoch):
    if (timeout <= 0 or len(argv) < 7 or argv[1] != "-B" or Path(argv[2]).resolve() != RUNTIME
            or argv[6] not in ("match", "sheet")):
        return None
    python, root = os.path.abspath(argv[0]), Path(argv[3]).resolve()
    key = python, root
    with _lock:
        if epoch != _epoch:
            return None
        client = _clients.get(key)
        if client is None or (client.idle_sec, client.cache_max) != (config["idle_sec"], config["cache_max"]):
            if client is not None:
                client.close()
            client = _clients[key] = HatDaemon(python, root, config["idle_sec"], config["cache_max"])
    # Leave a part of the caller's existing deadline for one-shot fallback.
    return client.request(argv[4], json.loads(argv[5]), argv[6:], timeout * .8)


def _serve(pipe, config, deadline, epoch):
    with pipe:
        try:
            while True:
                argv, timeout = json.loads(pipe.recv_bytes())
                result = _request(config, argv, min(timeout, deadline - time.monotonic()), epoch)
                pipe.send_bytes(json.dumps(result, ensure_ascii=False).encode("utf-8"))
        except (EOFError, OSError, ValueError, TypeError, subprocess.SubprocessError):
            return


@contextlib.contextmanager
def bridge(settings, argv, env, timeout):
    """Only lend a private, non-pickle pipe to the five read-only assist commands."""
    config = getattr(settings, "hat_daemon", None)
    env.pop(HANDLE, None)
    if not config or not config.get("enabled") or not argv or argv[0] not in _READS:
        yield {}
        return
    from multiprocessing import Pipe
    from .settings import DEFAULTS
    config = {**DEFAULTS["hat_daemon"], **config}
    try:
        agent, child = Pipe(duplex=True)
    except OSError:
        yield {}
        return
    with child:
        handle = child.fileno()
        if os.name == "nt":
            os.set_handle_inheritable(handle, True)
            startup = subprocess.STARTUPINFO()
            startup.lpAttributeList = {"handle_list": [handle]}
            kwargs = {"startupinfo": startup}
        else:
            kwargs = {"pass_fds": (handle,)}
        env[HANDLE] = str(handle)
        deadline = time.monotonic() + timeout
        threading.Thread(target=_serve, args=(agent, config, deadline, _epoch), daemon=True).start()
        yield kwargs
