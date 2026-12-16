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
    return Path(settings.home) / "agent" / FILE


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


def confirm(settings: Any, codes: Dict[str, str], now: Optional[float] = None) -> None:
    """Keep ``{picture sha256: code}`` the operator confirmed (``picks.confirmed_codes``)."""
    window = window_sec(settings)
    if window <= 0 or not codes:
        return
    now = time.time() if now is None else float(now)
    with _LOCK:
        path = _path(settings)
        data = _load(path)
        for sha, code in codes.items():
            data["confirmed"][sha] = {"code": str(code)[:64], "at": now}
        try:
            _save(path, _fresh(data, now, window))
        except OSError:
            pass


def confirmed(settings: Any, shas: List[str], now: Optional[float] = None) -> Dict[str, Dict[str, Any]]:
    """``{sha256: {"code", "at"}}`` of these pictures he confirmed within the window."""
    window = window_sec(settings)
    if window <= 0 or not shas:
        return {}
    now = time.time() if now is None else float(now)
    with _LOCK:
        kept = _load(_path(settings))["confirmed"]
    return {sha: kept[sha] for sha in shas if sha in kept and 0 <= now - kept[sha]["at"] <= window}
