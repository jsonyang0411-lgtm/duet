"""The saved state of the WeChat door (``<agent home>/watch.json``): its shape and the check that a file read back has it.  Moved out
of ``watch.py``; ``watch`` still offers every name."""

from __future__ import annotations

from typing import Any

from .outbox import Outbox
from .scope import clean_mark

SETTLE_SEC = {"private": 20.0, "group": 45.0}      # quiet time before a chat is looked at
SAVED_PENDING = ("kind", "since", "n", "tries")      # what is kept of a waiting chat (its times are monotonic: not kept)


def _int(v: Any) -> bool:
    return isinstance(v, int) and not isinstance(v, bool)


def _num(v: Any) -> bool:
    return isinstance(v, (int, float)) and not isinstance(v, bool)


def _fresh_state() -> dict:
    return {"cursor": None, "pending": {}, "marks": {}, "admin": {"ref": "", "seen": []}, "alive_at": 0.0, "recent": False,
            "outbox": [], "lost": [], "looks": [], "firsts": [], "ignored": [], "ignored_at": 0.0}


def checked_state(data: Any) -> dict:
    """The saved state when every part of it has the type it should (an unknown key is dropped); ``ValueError`` when not."""
    if not isinstance(data, dict):
        raise ValueError("not an object")
    rules = {
        "cursor": lambda v: v is None or _int(v),
        "pending": lambda v: isinstance(v, dict) and all(
            isinstance(r, str) and isinstance(p, dict) and p.get("kind") in SETTLE_SEC and _num(p.get("since")) and _int(p.get("n"))
            and _int(p.get("tries", 0)) for r, p in v.items()),
        "marks": lambda v: isinstance(v, dict) and all(isinstance(r, str) for r in v),
        "admin": lambda v: isinstance(v, dict) and isinstance(v.get("ref", ""), str) and isinstance(v.get("seen", []), list)
                           and all(isinstance(x, str) for x in v.get("seen", [])),
        "alive_at": _num, "recent": lambda v: isinstance(v, bool), "outbox": lambda v: isinstance(v, list), "lost": lambda v: isinstance(v, list),
        "looks": lambda v: isinstance(v, list) and all(_num(x) for x in v), "firsts": lambda v: isinstance(v, list) and all(_num(x) for x in v),
        "ignored": lambda v: isinstance(v, list) and all(isinstance(x, dict) and isinstance(x.get("label"), str) and isinstance(x.get("why"), str)
                                                          for x in v),
        "ignored_at": _num}
    state = _fresh_state()
    for key, ok in rules.items():
        if key in data:
            if not ok(data[key]):
                raise ValueError(key)
            state[key] = data[key]
    if not Outbox.valid(state["outbox"], state["lost"]):
        raise ValueError("outbox")
    state["admin"] = {"ref": state["admin"].get("ref", ""), "seen": list(state["admin"].get("seen", []))}
    state["marks"] = {r: clean_mark(m) for r, m in state["marks"].items()}          # (one mark that is not right is dropped alone)
    state["ignored"] = [{"label": x["label"], "why": x["why"]} for x in state["ignored"]]
    return state
