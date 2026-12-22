"""The saved state of the WeChat door (``<agent home>/watch.json``): its shape and the check that a file read back has it.  Moved out
of ``watch.py``; ``watch`` still offers every name."""

from __future__ import annotations

from typing import Any

from . import health
from . import picks
from .outbox import Outbox
from .scope import clean_mark

SETTLE_SEC = {"private": 8.0, "group": 18.0}       # default quiet time before a chat is looked at (overridable via agent.settle_sec)
# Persist wall-clock limits and event type only, never a monotonic deadline or a friend's nickname.
SAVED_PENDING = ("kind", "since", "n", "tries", "resume", "read_until", "read_tries", "gateway_limit", "friend")
CANDIDATES_KEPT = 8                                 # parcels whose creator had no chat: the candidate chats told to the operator
CANDIDATE_KEEP_SEC = 3 * 86400
SHIPS_KINDS = ("sent", "signed", "changed")         # the kinds of a parcel's news (``ships.py``)
DROPS_KEPT = 300                                    # ignored chats whose dropped events are counted for the daily line
# P10: parcels the operator does not want to hear of again (「忽略 1962」「永久忽略 昵称」), and those nobody could place that he
# was already told of (told once in ``UNMATCHED_TELL_SEC``: an offline or test order is not reported at every change)
IGNORED_ORDERS_KEPT, IGNORED_ORDER_KEEP_SEC = 200, 60 * 86400
IGNORED_NICKNAMES_KEPT = 100
UNMATCHED_KEPT, UNMATCHED_TELL_SEC = 300, 7 * 86400
_ORDER_KEY_MAX, _NICKNAME_MAX = 32, 30


def _int(v: Any) -> bool:
    return isinstance(v, int) and not isinstance(v, bool)


def _num(v: Any) -> bool:
    return isinstance(v, (int, float)) and not isinstance(v, bool)


def _fresh_state() -> dict:
    return {"cursor": None, "source_id": "", "recovery": "", "gaps": [], "rescan_from": 0,
            "legacy_before": 0, "legacy_cursor": 0, "legacy_chats": {},
            "received": 0, "unchecked": [], "last_ok": 0, "recovery_seen": [], "pending": {}, "marks": {}, "admin": {"ref": "", "seen": []}, "alive_at": 0.0, "recent": False,
            "outbox": [], "lost": [], "looks": [], "firsts": [], "ignored": [], "ignored_at": 0.0, "ships_pending": [], "drops": {},
            "drops_day": "", "auto": {"private": False, "group": False, "ack": False}, "autonomy": _fresh_autonomy(),
            "platform_health": health.fresh(), "ship_candidates": [],
            "ignored_orders": {}, "ignored_nicknames": [], "unmatched_told": {},
            "pending_picks": [], "decisions": []}            # (P12: the sheets and decision cards he can answer in a word)


def clean_stamps(value: Any, kept: int, key_max: int = _ORDER_KEY_MAX) -> dict:
    """``{key: when}`` of a saved file (``ignored_orders`` / ``unmatched_told``): a key of letters and digits, a time that is a
    number; a part that is not right is dropped alone, the newest ``kept`` stay."""
    rows = [(k, float(v)) for k, v in (value.items() if isinstance(value, dict) else ())
            if isinstance(k, str) and 4 <= len(k) <= key_max and k.isascii() and k.isalnum() and _num(v)]
    return dict(sorted(rows, key=lambda kv: kv[1])[-kept:])


def clean_nicknames(value: Any) -> list:
    """``ignored_nicknames`` of a saved file: short non-empty strings, no duplicates, the latest ``IGNORED_NICKNAMES_KEPT``."""
    out = []
    for name in value if isinstance(value, list) else []:
        if isinstance(name, str) and name.strip() and len(name) <= _NICKNAME_MAX and name not in out:
            out.append(name)
    return out[-IGNORED_NICKNAMES_KEPT:]


def clean_candidates(value: Any) -> list:
    """``ship_candidates`` of a saved file: ``[{"at", "tail", "event", "chats": [{"ref", "name", "kind"}]}]``, a part that is
    not right dropped alone (``ships.candidates``: the chats suggested to the operator for a parcel nobody could place)."""
    out = []
    for e in value if isinstance(value, list) else []:
        if not (isinstance(e, dict) and _num(e.get("at")) and isinstance(e.get("tail"), str) and isinstance(e.get("event"), dict)
                and e["event"].get("kind") in SHIPS_KINDS and isinstance(e["event"].get("order_no"), str)):
            continue
        chats = [{"ref": c["ref"], "name": str(c.get("name") or "")[:80], "kind": "group" if c.get("kind") == "group" else "private"}
                 for c in (e.get("chats") if isinstance(e.get("chats"), list) else [])
                 if isinstance(c, dict) and isinstance(c.get("ref"), str) and c["ref"]]
        if chats:
            out.append({"at": float(e["at"]), "tail": e["tail"][:8], "event": e["event"], "chats": chats[:5]})
    return out[-CANDIDATES_KEPT:]


def _fresh_autonomy() -> dict:
    """The operator's own switches of the automation (``autonomy.py``).  ``mode`` / ``receipt`` "" and ``quiet_enabled`` None:
    he has not said, ``config.json``'s ``agent.autonomy`` (or its default) is in force.  ``ledger``: successes nobody was told
    at once (``compact``), until the next digest; ``stats``: today's tally."""
    return {"mode": "", "quiet_enabled": None, "quiet_start": "", "quiet_end": "", "receipt": "", "ledger": [], "digest_at": 0.0,
            "stats": {"day": "", "done": 0, "cards": 0}}


def clean_autonomy(value: Any) -> dict:
    """The saved switches with every part that is not what it should be back at "not said" (one bad part is dropped alone:
    the rest of ``watch.json`` is not thrown away over it)."""
    out, value = _fresh_autonomy(), value if isinstance(value, dict) else {}
    if value.get("mode") == "daily":  # a fresh owner command is required in each watcher
        out["mode"] = "manual"
    if value.get("mode") in ("manual", "semi", "full"):
        out["mode"] = value["mode"]
    if isinstance(value.get("quiet_enabled"), bool):
        out["quiet_enabled"] = value["quiet_enabled"]
    for key in ("quiet_start", "quiet_end"):
        if isinstance(value.get(key), str) and len(value[key]) <= 5:
            out[key] = value[key]
    if value.get("receipt") in ("realtime", "compact"):
        out["receipt"] = value["receipt"]
    if isinstance(value.get("ledger"), list):
        out["ledger"] = [{"at": float(e["at"]), "text": e["text"][:300]} for e in value["ledger"][-200:]
                         if isinstance(e, dict) and _num(e.get("at")) and isinstance(e.get("text"), str)]
    if _num(value.get("digest_at")):
        out["digest_at"] = float(value["digest_at"])
    stats = value.get("stats")
    if isinstance(stats, dict) and isinstance(stats.get("day"), str) and _int(stats.get("done", 0)) and _int(stats.get("cards", 0)):
        out["stats"] = {"day": stats["day"][:10], "done": int(stats.get("done", 0)), "cards": int(stats.get("cards", 0))}
    return out


def checked_state(data: Any) -> dict:
    """The saved state when every part of it has the type it should (an unknown key is dropped); ``ValueError`` when not."""
    if not isinstance(data, dict):
        raise ValueError("not an object")
    rules = {
        "cursor": lambda v: v is None or (_int(v) and v >= 0),
        "source_id": lambda v: isinstance(v, str), "recovery": lambda v: isinstance(v, str),
        "gaps": lambda v: isinstance(v, list), "rescan_from": _num, "received": _int,
        "legacy_before": _num, "legacy_cursor": _int,
        "legacy_chats": lambda v: isinstance(v, dict) and all(
            isinstance(k, str) and _int(n) and n > 0 for k, n in v.items()),
        "unchecked": lambda v: isinstance(v, list), "last_ok": _num, "recovery_seen": lambda v: isinstance(v, list),
        "pending": lambda v: isinstance(v, dict) and all(
            isinstance(r, str) and isinstance(p, dict) and p.get("kind") in SETTLE_SEC and _num(p.get("since")) and _int(p.get("n"))
            and _int(p.get("tries", 0)) and _num(p.get("read_until", 0))
            and all(type(p.get(key, False)) is bool for key in ("gateway_limit", "friend"))
            and _int(p.get("read_tries", 0)) and p.get("read_tries", 0) >= 0 for r, p in v.items()),
        "marks": lambda v: isinstance(v, dict) and all(isinstance(r, str) for r in v),
        "admin": lambda v: isinstance(v, dict) and isinstance(v.get("ref", ""), str) and isinstance(v.get("seen", []), list)
                           and all(isinstance(x, str) for x in v.get("seen", [])),
        "alive_at": _num, "recent": lambda v: isinstance(v, bool), "outbox": lambda v: isinstance(v, list), "lost": lambda v: isinstance(v, list),
        "looks": lambda v: isinstance(v, list) and all(_num(x) for x in v), "firsts": lambda v: isinstance(v, list) and all(_num(x) for x in v),
        "ignored": lambda v: isinstance(v, list) and all(isinstance(x, dict) and isinstance(x.get("label"), str) and isinstance(x.get("why"), str)
                                                          and isinstance(x.get("ref", ""), str) and x.get("kind", "ignore") in ("ignore", "unlink")
                                                          for x in v),
        "ignored_at": _num,
        "ships_pending": lambda v: isinstance(v, list) and all(isinstance(x, dict) and x.get("kind") in SHIPS_KINDS
                                                                and isinstance(x.get("order_no"), str) for x in v),
        "drops": lambda v: isinstance(v, dict) and all(isinstance(r, str) and isinstance(c, dict) and _int(c.get("n")) and _num(c.get("at"))
                                                       for r, c in v.items()),
        "drops_day": lambda v: isinstance(v, str),
        "auto": lambda v: isinstance(v, dict) and all(isinstance(v.get(k, False), bool) for k in ("private", "group", "ack")),
        "autonomy": lambda v: True, "platform_health": lambda v: True, "ship_candidates": lambda v: True,
        "ignored_orders": lambda v: True, "ignored_nicknames": lambda v: True, "unmatched_told": lambda v: True,
        "pending_picks": lambda v: True, "decisions": lambda v: True}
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
    state["ignored"] = [{"label": x["label"], "why": x["why"], "ref": x.get("ref", ""), "kind": x.get("kind", "ignore")} for x in state["ignored"]]
    state["drops"] = {r: {"n": c["n"], "at": c["at"]} for r, c in list(state["drops"].items())[-DROPS_KEPT:]}
    state["auto"] = {"private": bool(state["auto"].get("private", False)), "group": bool(state["auto"].get("group", False)),
                     "ack": bool(state["auto"].get("ack", False))}
    state["autonomy"] = clean_autonomy(state["autonomy"])
    state["platform_health"] = health.clean(state["platform_health"])
    state["ship_candidates"] = clean_candidates(state["ship_candidates"])
    state["ignored_orders"] = clean_stamps(state["ignored_orders"], IGNORED_ORDERS_KEPT)
    state["ignored_nicknames"] = clean_nicknames(state["ignored_nicknames"])
    state["unmatched_told"] = clean_stamps(state["unmatched_told"], UNMATCHED_KEPT)
    state["pending_picks"] = picks.clean_picks(state["pending_picks"])     # (one that is not right is dropped alone)
    state["decisions"] = picks.clean_decisions(state["decisions"])
    return state
