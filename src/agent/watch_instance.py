"""Process identity, graceful stop and short-lived owner authorization. No business commands."""
from __future__ import annotations

import hashlib
import json
import os
import re
import secrets
import time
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


# Each supervised process has its own private temporary directory. A dead desktop
# cannot renew, and a restarted worker cannot inherit another instance's grant.
LEASE = "WEBOT_OWNER_LEASE"
LIFETIME = 10
_instance = ""


def read_grant(path, instance):
    if not instance:
        return ""
    try:
        data = json.loads(path.read_text(encoding="utf-8"))
        token = data["token"]
        if (data["instance"] == instance and re.fullmatch("[a-f0-9]{32}", token)
                and 0 < data["until"] - time.monotonic() <= LIFETIME
                and not (path.parent / token).exists()):
            return token
    except (OSError, TypeError, ValueError, RecursionError, KeyError):
        pass
    return ""


def grant():
    path = os.environ.get(LEASE)
    return read_grant(Path(path), _instance) if path and _instance else ""


def revoke():
    token = grant()
    if token:
        (Path(os.environ[LEASE]).parent / token).touch()


def request_file(settings, record):
    return settings.agent_home / ("watch.stop-" + record["id"])


@contextmanager
def running(settings):
    """Only the normal watch entry point publishes, after setup and before the first poll."""
    global _instance
    record = {"owner": _owner(settings), "id": secrets.token_hex(16), "pid": os.getpid(),
              "launch": os.environ.get("WEBOT_WATCH_LAUNCH", "")}
    if record["launch"] == "desktop_supervisor" and os.environ.get(LEASE):
        record["delegation"] = 1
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
        _instance = record["id"] if record.get("delegation") else ""
        yield stop
    finally:
        _instance = ""
        for item in (path, stop):
            try:
                item.unlink(missing_ok=True)
            except OSError:
                pass
