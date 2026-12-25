"""Local authenticated group requests. ChatChores owns the backend window_lock (non-reentrant)."""
import json
import re
import sqlite3
import time
from contextlib import closing

from .peek import chat_ref

NO_CLICK = {"not_listed", "no_list", "list_did_not_move", "too_far", "no_chores", "unreadable", "namesake",
            "too_many", "off_screen", "ambiguous", "no_window", "no_ocr", "unsupported", "no_windows", "not_in_front"}


def request(door, body, write):
    fields = {"ref", "name", "members"} if write else {"ref"}
    if not isinstance(body, dict) or set(body) != fields or not re.fullmatch("[0-9a-f]{12}", str(body.get("ref"))):
        return 400, {}
    if door._spend():
        return 429, {}
    ref = body["ref"]
    status, target = door.resolve(ref)
    if status != 200:
        return status, {}
    reader, chat = door._reader, target["chat"]
    if target["kind"] != "group" or not chat.endswith("@chatroom"):
        return 403, {}
    live = reader.live_group_name(chat)
    if live is None:
        return 503, {}
    if live and write:
        return 200, {"ok": False, "reason": "has_name", "name": live}
    policy = json.loads(door._config_path.read_text(encoding="utf-8-sig")).get("agent", {})
    if policy.get("auto_name_group", False) is not True:
        return 403, {}
    members = reader.group_members(chat)
    if not members:
        return 503, {}
    refs = sorted(chat_ref(door._token, m["wxid"]) for m in members)
    if live:
        return 200, {"ok": False, "reason": "has_name", "name": live, "members": refs}
    with closing(sqlite3.connect(door._config_path.with_name("group-attempts.db"))) as db:
        db.execute("CREATE TABLE IF NOT EXISTS attempts(ref TEXT PRIMARY KEY, tries INTEGER, at REAL, denied INTEGER)")
        tries, at, denied = db.execute("SELECT tries,at,denied FROM attempts WHERE ref=?", (ref,)).fetchone() or (0, 0, 0)
        reason = "refused" if denied else "limit" if tries >= 3 else "cooldown" if time.time() - at < 180 else ""
        if reason or not write:
            return 200, {"ok": not reason, "reason": reason, "members": refs, "name": ""}
        name = body["name"]
        template = policy.get("group_name_template", "ACE7CN x {达人名}")
        prefix, _, suffix = template.partition("{达人名}")
        if (not isinstance(name, str) or not 1 < len(name) <= 30 or not (prefix + suffix).strip()
                or not re.fullmatch(re.escape(prefix) + ".+" + re.escape(suffix), name)
                or re.search(r"\d{6}|[\x00-\x1f{}]", name) or name != " ".join(name.split())
                or body["members"] != refs or any(name == m.get("name") for m in members)):
            return 409, {}
        # Reserve before touching the window so an interrupted call cannot reset the budget.
        with db:
            db.execute("INSERT OR REPLACE INTO attempts VALUES(?,?,?,0)", (ref, tries + 1, time.time()))
        result = reader.name_group(chat, name)
        code = result.get("reason") or "failed"
        with db:
            db.execute("UPDATE attempts SET tries=?,denied=?,at=? WHERE ref=?",
                       (tries + int(code not in NO_CLICK), int(code == "refused"), time.time(), ref))
        if not result.get("ok"):
            return 200, {"ok": False, "reason": code}
        for _ in range(10):
            live = reader.live_group_name(chat)
            if live:
                break
            time.sleep(.5)
        if live != name:
            return 200, {"ok": False, "reason": "unverified"}
        with door._lock:
            door._listing = None
        return 200, {"ok": True, "name": live}
