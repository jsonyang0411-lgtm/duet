"""Heartbeat file I/O shared by the watcher and the frozen desktop."""
from __future__ import annotations

import json
import time


def retry_busy(operation, *args):
    # On Windows a reader and an atomic replace can briefly deny each other
    # access. Only retry PermissionError, with at most 75 ms of added sleep.
    for delay in (.005, .010, .020, .040):
        try:
            return operation(*args)
        except PermissionError:
            time.sleep(delay)
    return operation(*args)


def _read(path, limit):
    # Close the handle before decoding. Check the bytes from this same snapshot,
    # since a later stat could already refer to the next heartbeat.
    with path.open("rb") as f:
        return f.read(limit + 1)


def read_snapshot(path, limit=16_000_000):
    raw = retry_busy(_read, path, limit)
    if len(raw) > limit:
        raise ValueError("oversized heartbeat")
    data = json.loads(raw.decode("utf-8-sig"))
    if not isinstance(data, dict) or data.get("schema_version") != 1:
        raise ValueError("invalid heartbeat")
    return data
