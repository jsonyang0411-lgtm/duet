"""Local graceful handoff for the watcher holding watch.lock. No approval or business commands."""
from __future__ import annotations

import hashlib
import json
import os
import re
import secrets
from contextlib import contextmanager
from pathlib import Path

# Shared with the frozen launcher. Import no agent runtime into the desktop.
ROOT = Path(__file__).resolve().parents[2]


def _owner(settings, root=None):
    paths = (Path(root).resolve() if root else ROOT, Path(settings.config_file).resolve())
    return hashlib.sha256(repr([os.path.normcase(str(p)) for p in paths]).encode()).hexdigest()


def current(settings, root=None):
    try:
        record = json.loads((settings.agent_home / "watch.instance").read_text(encoding="utf-8"))
        if (record["owner"] == _owner(settings, root) and type(record["pid"]) is int
                and re.fullmatch("[0-9a-f]{32}", record["id"])):
            return record
    except (OSError, ValueError, KeyError, TypeError, RecursionError):
        pass
    return None


def request_file(settings, record):
    return settings.agent_home / ("watch.stop-" + record["id"])


@contextmanager
def running(settings):
    """Only the normal watch entry point publishes, after setup and before the first poll."""
    record = {"owner": _owner(settings), "id": secrets.token_hex(16), "pid": os.getpid(),
              "launch": os.environ.get("WEBOT_WATCH_LAUNCH", "")}
    path = settings.agent_home / "watch.instance"
    stop = request_file(settings, record)
    temp = path.with_suffix("." + record["id"])
    try:
        with temp.open("x", encoding="utf-8") as f:
            json.dump(record, f)
        os.replace(temp, path)
    except OSError:
        # Upgrade metadata is optional. Never prevent a normal watch from running.
        yield None
        return
    try:
        yield stop
    finally:
        for item in (path, stop):
            try:
                item.unlink(missing_ok=True)
            except OSError:
                pass
