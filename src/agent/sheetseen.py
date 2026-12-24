"""The comparison sheets a chat was already shown, and the codes the operator confirmed for a picture (P12):
``<agent home>/sheets_seen.json`` (0600).

A look at a chat that runs a sheet tool (``compare_sheet`` / ``hat_match`` / ``return_match``) for the same pictures (by
their sha256) with the same other arguments within ``agent.sheet_repeat_hours`` gets the earlier answer again, said so,
with no picture: the door sends the operator no second sheet of the same thing.  A picture he answered with 「认款 …」 /
「退样 …」 (``picks.py``) is kept with its code for as long: a later look naming that picture is told so, and when every
picture of the call is one he confirmed, the sheet is not made at all.  0 hours: nothing is kept or reused.

Standard library only.
"""

from __future__ import annotations

import hashlib
import json
import os
import threading
import time
from pathlib import Path
from typing import Any, Dict, List, Optional

FILE = "sheets_seen.json"
SEEN_KEPT = 200                                  # answers kept (the newest)
CONFIRMED_KEPT = 300                             # pictures he confirmed (the newest)
TEXT_MAX = 12000
REPEAT_HOURS = 24.0                              # agent.sheet_repeat_hours
_LOCK = threading.Lock()


def window_sec(settings: Any) -> float:
    """``agent.sheet_repeat_hours`` in seconds (0: off; a settings object without it: the default)."""
    hours = getattr(settings, "sheet_repeat_hours", REPEAT_HOURS)
    if isinstance(hours, bool) or not isinstance(hours, (int, float)) or not 0 <= hours <= 168:
        hours = REPEAT_HOURS
    return float(hours) * 3600.0


def _path(settings: Any) -> Path:
    return Path(getattr(settings, "home", None) or settings.workspace) / "agent" / FILE


def _load(path: Path) -> Dict[str, Any]:
    try:
        data = json.loads(path.read_text(encoding="utf-8"))
    except (OSError, ValueError):
        data = {}
    data = data if isinstance(data, dict) else {}
    seen = data.get("seen") if isinstance(data.get("seen"), dict) else {}
    confirmed = data.get("confirmed") if isinstance(data.get("confirmed"), dict) else {}
    return {"seen": {k: v for k, v in seen.items() if isinstance(v, dict) and isinstance(v.get("text"), str)
                     and isinstance(v.get("at"), (int, float))},
            "confirmed": {k: v for k, v in confirmed.items() if isinstance(v, dict) and isinstance(v.get("code"), str)
                          and isinstance(v.get("at"), (int, float))}}


def _save(path: Path, data: Dict[str, Any]) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    part = path.with_name(path.name + ".part")
    fd = os.open(str(part), os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600)
    with os.fdopen(fd, "w", encoding="utf-8") as f:
        json.dump(data, f, ensure_ascii=False)
    os.replace(str(part), str(path))


def _fresh(data: Dict[str, Any], now: float, window: float) -> Dict[str, Any]:
    seen = sorted(((k, v) for k, v in data["seen"].items() if 0 <= now - v["at"] <= window), key=lambda kv: kv[1]["at"])
    confirmed = sorted(((k, v) for k, v in data["confirmed"].items() if 0 <= now - v["at"] <= window),
                       key=lambda kv: kv[1]["at"])
    return {"seen": dict(seen[-SEEN_KEPT:]), "confirmed": dict(confirmed[-CONFIRMED_KEPT:])}


def file_sha(path: Path) -> str:
    digest = hashlib.sha256()
    with open(path, "rb") as f:
        for piece in iter(lambda: f.read(1 << 20), b""):
            digest.update(piece)
    return digest.hexdigest()


def key_of(focus: str, tool: str, parts: List[str]) -> str:
    """One call's key: the chat, the tool and its argv with every picture as its sha256 (``parts``)."""
    return hashlib.sha256(json.dumps([focus, tool, parts], ensure_ascii=False).encode("utf-8")).hexdigest()


def task(look):
    """Keep retries with the triggering batch, including when the same chat resumes it."""
    ref = str(look.get("ref") or "")
    return key_of(ref, "look", [str(look["since"])]) if ref and look.get("since") else ref


def lookup(settings: Any, key: str, now: Optional[float] = None) -> Optional[Dict[str, Any]]:
    """``{"text", "at"}`` of the same call within the window, else None."""
    window = window_sec(settings)
    if window <= 0:
        return None
    now = time.time() if now is None else float(now)
    with _LOCK:
        got = _load(_path(settings))["seen"].get(key)
    return got if got is not None and 0 <= now - got["at"] <= window else None


def store(settings: Any, key: str, text: str, now: Optional[float] = None) -> None:
    window = window_sec(settings)
    if window <= 0:
        return
    now = time.time() if now is None else float(now)
    with _LOCK:
        path = _path(settings)
        data = _load(path)
        data["seen"][key] = {"text": str(text)[:TEXT_MAX], "at": now}
        try:
            _save(path, _fresh(data, now, window))
        except OSError:
            pass                                    # (not kept: the next look makes its sheet again, as before)


def confirm(settings: Any, codes: Dict[str, str], now: Optional[float] = None, *, scope=None, multiple=()) -> None:
    """Only one-to-one matches can answer a future lookup. Retire retries for multi-colour photos too."""
    window = window_sec(settings)
    if window <= 0 or not (codes or multiple):
        return
    now = time.time() if now is None else float(now)
    with _LOCK:
        path = _path(settings)
        data = _load(path)
        for sha, code in codes.items():
            key = sha if scope is None else key_of(scope, "confirmed", [sha])
            data["confirmed"][key] = {"code": str(code)[:64], "at": now, "sha": sha}
        for sha in multiple:
            # Supersede a previous single choice (including legacy unscoped entries) in the same update.
            data["confirmed"].pop(sha, None)
            data["confirmed"].pop(key_of(scope, "confirmed", [sha]), None)
            data["seen"][key_of(scope, "handled", [sha])] = {"text": "", "at": now}
        try:
            _save(path, _fresh(data, now, window))
        except OSError:
            pass


def confirmed(settings: Any, shas: List[str], now: Optional[float] = None, *, scope=None) -> Dict[str, Dict[str, Any]]:
    """``{sha256: {"code", "at"}}`` of these pictures he confirmed within the window."""
    window = window_sec(settings)
    if window <= 0 or not shas:
        return {}
    now = time.time() if now is None else float(now)
    with _LOCK:
        kept = _load(_path(settings))["confirmed"]
    result = {}
    for key, row in kept.items():
        sha = row.get("sha", key)
        if sha not in shas or not 0 <= now - row["at"] <= window:
            continue
        if scope is not None and key not in (sha, key_of(scope, "confirmed", [sha])):
            continue
        result[sha] = {"code": row["code"], "at": row["at"]}
    return result


def handled(settings, scope, shas, now=None):
    """Decision-only answers retire the attached retries without choosing a SKU."""
    window = window_sec(settings)
    if window <= 0 or not shas:
        return
    now = time.time() if now is None else float(now)
    with _LOCK:
        path = _path(settings)
        data = _load(path)
        for sha in set(shas):
            data["seen"][key_of(scope, "handled", [sha])] = {"text": "", "at": now}
        try:
            _save(path, _fresh(data, now, window))
        except OSError:
            pass


def outstanding(settings, scope, shas, now=None):
    window = window_sec(settings)
    if window <= 0 or not shas:
        return set(shas)
    now = time.time() if now is None else float(now)
    with _LOCK:
        data = _fresh(_load(_path(settings)), now, window)
    return {sha for sha in shas if sha not in data["confirmed"]
            and key_of(scope, "confirmed", [sha]) not in data["confirmed"]
            and key_of(scope, "handled", [sha]) not in data["seen"]}
