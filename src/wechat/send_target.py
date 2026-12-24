"""Local search keys for keyboard sends. Title OCR is for read-only media capture."""
from __future__ import annotations

import re
import unicodedata
from dataclasses import dataclass, field

AMBIGUOUS_NAME = "无法用微信号或完整群名定位，发前已拦截。请核对后手动发"
UNVERIFIED_TITLE = "无法确认微信窗口或焦点，发前已拦截。请核对后手动发"

# Fixed protocol details only. No contact data or search terms in logs or refusals.
PRIVATE_BLOCKS = {
    "contacts_unavailable": "未读到微信通讯录",
    "contact_missing": "通讯录里还没找到这个好友",
    "alias_missing": "通讯录没有可用的微信号，也未能从好友申请核实",
    "alias_invalid": "通讯录里的微信号格式无效",
    "alias_ambiguous": "同一好友的通讯录记录不一致",
    "alias_conflict": "微信号与其他联系人或聊天的搜索结果可能重叠",
}


def _public_id(value):
    return bool(re.fullmatch(r"[a-zA-Z][a-zA-Z0-9_-]{5,19}", value) and not value.casefold().startswith("wxid_"))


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
    issue: str = ""

    @property
    def blocked(self):
        return self.changed or self.conflict or (self.namesake if self.group else not self.alias)

    @property
    def refusal(self):
        return PRIVATE_BLOCKS.get(self.issue, AMBIGUOUS_NAME)


def plan(talker, name, group, known, contacts, *, confirm_request=None):
    """Include nicknames as well as remarks. Never return a raw contact record."""
    aliases, other_ids = set(), set()
    matches = []
    complete = True
    for row in contacts or ():
        if not isinstance(row, dict):
            complete = False
            continue
        username = row.get("username") or row.get("userName") or row.get("user_name")
        who = str(username or row.get("wxid") or "")
        if not who:
            complete = False
        for field_name in ("remark", "displayName", "display_name", "nickName", "nickname", "nick_name", "name"):
            if row.get(field_name):
                known.add((who, str(row[field_name])))
        alias = str(row.get("alias") or "").strip()
        if who == talker:
            matches.append((username, row.get("alias", False)))
            if alias:
                aliases.add(alias)
        else:
            if alias:
                other_ids.add(alias.casefold())
            if _public_id(who):
                other_ids.add(who.casefold())
    want = key(name).casefold()
    others = {key(n).casefold() for who, n in known if who != talker and n}
    same = want in others
    if group:
        conflict = (not want or name == talker or any(c in name for c in "\r\n\0")
                    or any(want in other for other in others))
        return Search(True, namesake=same, conflict=conflict)

    def reject(issue):
        return Search(False, namesake=same, issue=issue)

    if not contacts:
        return reject("contacts_unavailable")
    if not talker or not matches:
        return reject("contact_missing")
    if len(aliases) > 1:
        return reject("alias_ambiguous")
    if aliases:
        alias = next(iter(aliases))
        if not _public_id(alias):
            return reject("alias_invalid")
    else:
        # A bare chat id, even one shaped like a WeChat ID, is never proof. Only a single
        # exact username row with an explicitly empty alias can use the verified request.
        if len(matches) != 1:
            return reject("alias_ambiguous")
        username, raw = matches[0]
        if (not complete or username != talker or raw not in ("", None) or not _public_id(talker)
                or confirm_request is None or confirm_request(talker) is not True):
            return reject("alias_missing")
        alias = talker
    query = alias.casefold()
    if any(query in value for value in other_ids) or any(query in other for other in others):
        return reject("alias_conflict")
    return Search(False, alias, namesake=same)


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
