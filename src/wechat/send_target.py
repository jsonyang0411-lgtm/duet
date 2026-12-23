"""Local search keys for keyboard sends. Title OCR is for read-only media capture."""
from __future__ import annotations

import re
import unicodedata
from dataclasses import dataclass, field

AMBIGUOUS_NAME = "无法用微信号或完整群名定位，发前已拦截。请核对后手动发"
UNVERIFIED_TITLE = "无法确认微信窗口或焦点，发前已拦截。请核对后手动发"


def key(text):
    # Keep punctuation, emoji and case. In particular L, l, L! and L… are different.
    return "".join(unicodedata.normalize("NFC", str(text or "")).split())


@dataclass(frozen=True)
class Search:
    group: bool
    alias: str = field(default="", repr=False)
    namesake: bool = False
    changed: bool = False
    conflict: bool = False

    @property
    def blocked(self):
        return self.changed or self.conflict or (self.namesake if self.group else not self.alias)


def plan(talker, name, group, known, contacts):
    """Include nicknames as well as remarks. Never return a raw contact record."""
    aliases, owners = set(), {}
    for row in contacts or ():
        if not isinstance(row, dict):
            continue
        who = str(row.get("username") or row.get("userName") or row.get("user_name") or row.get("wxid") or "")
        for field_name in ("remark", "displayName", "display_name", "nickName", "nickname", "nick_name", "name"):
            if row.get(field_name):
                known.add((who, str(row[field_name])))
        alias = str(row.get("alias") or "").strip()
        if alias:
            owners.setdefault(alias.casefold(), set()).add(who)
            if who == talker:
                aliases.add(alias)
    want = key(name).casefold()
    others = {key(n).casefold() for who, n in known if who != talker and n}
    same = want in others
    alias = next(iter(aliases)) if len(aliases) == 1 else ""
    if (group or not talker or not re.fullmatch(r"[a-zA-Z][a-zA-Z0-9_-]{5,19}", alias)
            or alias.casefold().startswith("wxid_") or owners.get(alias.casefold()) != {talker}
            or any(alias.casefold() in other for other in others)
            or any(alias.casefold() in value and ids != {talker} for value, ids in owners.items())):
        alias = ""
    # Never substitute a nickname for a missing private alias. For group names,
    # reject known matches that could rank ahead of the requested group.
    conflict = group and (not want or name == talker or any(c in name for c in "\r\n\0")
                          or any(want in other for other in others))
    return Search(group, alias, namesake=same, conflict=conflict)


def title_verdict(title, name, others, is_group, private=frozenset()):
    from .chat_chores import split_count
    raw = str(title or "").strip()
    if not raw:
        return "unknown"
    shown, count = split_count(raw)
    if is_group != (count is not None) or count == 0:
        return "other"
    read, want = key(shown), key(name)
    if not read or not want:
        return "other"
    if read == want:
        return "ok"
    # Only a visible ellipsis and a substantial, unique whole prefix can prove truncation.
    prefix = re.sub(r"(?:…+|\.{3,})$", "", read)
    if (prefix != read and len(prefix) >= 6 and len(prefix) < len(want) and want.startswith(prefix)
            and not any(key(other).casefold().startswith(prefix.casefold()) for other in others)):
        return "ok"
    return "other"


def read_title(hwnd, separate=False):
    """PrintWindow header band only. Require a cleared left search box in the main window."""
    from . import chat_chores as chores
    from .chat_screenshot import _frame
    image, rows = _frame(hwnd)
    if image is None:
        return ""
    edge = chores.list_edge(rows)
    if bool(edge) == separate:
        return ""
    # Filter on the original header coordinates. Do not turn a clipped fragment of
    # a name, a second line, or a stray piece of the search box into a short title.
    left = 0 if separate else max(0.25, edge + 0.06)
    band = []
    for r in rows:
        if not r["t"].strip() or r["y0"] >= chores.HEADER_Y1 or r["x1"] <= left:
            continue
        if r["x0"] < left or r["y1"] > 0.12:
            return ""
        if r["t"].strip() in chores.MORE_TEXTS:
            if r["x0"] > 0.85:
                continue  # top-right menu
            return ""
        band.append(r)
    title, parts = chores.header_title(band)
    if not parts or len(parts) != len(band) or parts[0]["x0"] > (0.20 if separate else 0.65):
        return ""
    return title
