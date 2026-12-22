"""Process identity, graceful stop and short-lived owner authorization. No business commands."""
from __future__ import annotations

import hashlib
import json
import os
import re
import secrets
import threading
import time
from contextlib import contextmanager
from pathlib import Path

from . import heartbeat_io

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
REQUEST = "WEBOT_OWNER_REQUEST"
LIFETIME = 10
_instance = ""


def lease_clock():
    # macOS Python 3.9's monotonic() starts near zero in each process. Read
    # the same uptime as the newer desktop, independent of the wall clock.
    if hasattr(time, "CLOCK_UPTIME_RAW"):
        return time.clock_gettime(time.CLOCK_UPTIME_RAW)
    return time.monotonic()


def marker_exists(path):
    # Path.exists may treat an inaccessible marker as missing.
    try:
        path.stat()
    except FileNotFoundError:
        return False
    return True


def checked_lease(path, instance):
    """One fresh read. Let the supervisor distinguish contention from revocation."""
    data = json.loads(path.read_text(encoding="utf-8"))
    token = data["token"]
    # Compare deadlines in the same form we publish. Subtracting on the
    # issuing tick can round a valid 10 s lease above its own limit.
    now = lease_clock()
    if (not instance or data["instance"] != instance or not re.fullmatch("[a-f0-9]{32}", token)
            or not now < data["until"] <= now + LIFETIME or marker_exists(path.parent / token)):
        raise ValueError("invalid lease")
    return data


def read_grant(path, instance):
    if not instance:
        return ""
    try:
        return heartbeat_io.retry_busy(checked_lease, path, instance)["token"]
    except (OSError, TypeError, ValueError, RecursionError, KeyError, OverflowError):
        return ""


def grant():
    path = os.environ.get(LEASE)
    return read_grant(Path(path), _instance) if path and _instance else ""


def _request_path():
    name = os.environ.get(REQUEST, "")
    if _instance and os.environ.get(LEASE) and re.fullmatch("[a-f0-9]{32}", name):
        return Path(os.environ[LEASE]).with_name(name + ".request")
    return None


def request_grant():
    """Only a running supervised watcher can ask. The supervisor alone publishes the lease.

    Moving the request and cancelling it compete for the same file. A slow probe
    cannot turn a timed-out request into a grant later.
    """
    path = _request_path()
    if path is None:
        return False
    token = secrets.token_hex(16)
    temp = path.with_suffix("." + token)
    until = lease_clock() + LIFETIME
    try:
        with temp.open("x", encoding="utf-8") as f:
            json.dump(dict(instance=_instance, token=token, until=until), f)
        os.replace(temp, path)
        while path.exists() and lease_clock() < until:
            time.sleep(.05)
    finally:
        temp.unlink(missing_ok=True)
        path.unlink(missing_ok=True)
    return grant() == token


def revoke():
    pending = _request_path()
    if pending:
        pending.unlink(missing_ok=True)
    token = grant()
    if token:
        (Path(os.environ[LEASE]).parent / token).touch()


def request_daily(lease, instance, enabled):
    """Desktop → this worker only. A timeout and acceptance compete for the same file."""
    if not instance or type(enabled) is not bool:
        return False
    token = secrets.token_hex(16)
    name = "on" if enabled else "off"
    path = lease.with_name(f"daily-{name}-{token}.switch")
    temp, accepted = path.with_suffix(".writing"), path.with_suffix(".accepted")
    until = lease_clock() + LIFETIME
    try:
        with temp.open("x", encoding="utf-8") as f:
            json.dump(dict(instance=instance, token=token, until=until), f)
        os.replace(temp, path)
        while path.exists() and lease_clock() < until:
            time.sleep(.05)
        path.unlink(missing_ok=True)
        return accepted.exists()
    finally:
        for item in (temp, path, accepted):
            item.unlink(missing_ok=True)


@contextmanager
def daily_listener(apply):
    """Keep desktop controls responsive even during the long poll. No HTTP or model input."""
    request = _request_path()
    if request is None:
        yield
        return
    instance = _instance
    stop = threading.Event()

    def handle(path):
        match = re.fullmatch(r"daily-(on|off)-([0-9a-f]{32})\.switch", path.name)
        if not match or read_grant(path, instance) != match[2]:
            return

        def accept():
            if stop.is_set() or instance != _instance or read_grant(path, instance) != match[2]:
                return False
            os.replace(path, path.with_suffix(".accepted"))
            return True

        try:
            apply(match[1] == "on", accept)
        finally:
            path.unlink(missing_ok=True)

    def listen():
        while not stop.wait(.2):
            try:
                for path in request.parent.glob("daily-*.switch"):
                    handle(path)
            except Exception:
                # A busy ledger or a cancelled request must not disable later revocation.
                continue

    thread = threading.Thread(target=listen, daemon=True, name="daily-switch")
    thread.start()
    try:
        yield
    finally:
        stop.set()
        thread.join(timeout=1)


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
        record["daily"] = 1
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
