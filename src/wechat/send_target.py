"""Positive identification for WeChat sends. Never use a search rank as an identity."""
from __future__ import annotations

import re
import unicodedata
from dataclasses import dataclass, field

AMBIGUOUS_NAME = "微信搜索无法唯一确定目标，发前已拦截。请先设唯一备注或手动发"
UNVERIFIED_TITLE = "无法核实当前微信窗口标题，发前已拦截。请先设唯一备注或手动发"


def key(text):
    # Keep punctuation, emoji and case. In particular L, l, L! and L… are different.
    return "".join(unicodedata.normalize("NFC", str(text or "")).split())


@dataclass(frozen=True)
class Search:
    group: bool | None = None
    alias: str = field(default="", repr=False)
    ambiguous: bool = True
    namesake: bool = False
    changed: bool = False

    @property
    def blocked(self):
        return self.changed or (self.namesake and not self.alias)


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
    ambiguous = len(want) <= 3 or any(want in other for other in others)
    alias = next(iter(aliases)) if len(aliases) == 1 else ""
    if (group or not ambiguous or not re.fullmatch(r"[a-zA-Z][a-zA-Z0-9_-]{5,19}", alias)
            or alias.casefold().startswith("wxid_") or owners.get(alias.casefold()) != {talker}
            or alias.casefold() in others):
        alias = ""
    return Search(group, alias, ambiguous, same)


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


def search_rows(hwnd):
    """Only read the local search panel. Keep coordinates relative to this same HWND."""
    from .ocr.win_ocr import WindowsOcrEngine, print_window, rows_from_lines
    engine = WindowsOcrEngine()
    if not engine.prepare():
        return []
    image = print_window(hwnd)
    width, height = image.size
    panel = image.crop((0, 0, int(width * 0.48), height))
    return rows_from_lines(engine._recognize(panel), image)


_SECTIONS = {"联系人": False, "群聊": True}
_END = ("聊天记录", "相关聊天记录", "公众号", "小程序", "搜一搜", "网络结果", "文件", "收藏", "功能", "服务号", "最近使用", "更多", "展开更多", "搜索更多")


def exact_row(rows, name, search):
    """A whole display line under the correct heading, unique and not part of a split OCR line."""
    section = None
    candidates = []
    rows = sorted(rows, key=lambda row: row["y0"])
    for row in rows:
        text = key(row["t"])
        if not (0 < row["x0"] < row["x1"] < 0.48 and 0 < row["y0"] < row["y1"] < 1):
            continue
        if text in _SECTIONS and row["y0"] >= 0.08:
            section = _SECTIONS[text]
            continue
        if text.startswith(_END):
            section = None
            continue
        if section is None or (search.group is not None and section != search.group):
            continue
        if text != key(name) or row["y0"] < 0.10:
            continue
        if any(r is not row and min(r["y1"], row["y1"]) > max(r["y0"], row["y0"]) for r in rows):
            return None
        candidates.append(row)
    if len(candidates) != 1:
        return None
    target = candidates[0]
    if search.namesake:
        # Even a single visible result may hide another same-name contact.
        below = [r for r in rows if r["y0"] >= target["y1"]]
        if (not search.alias or not below or below[0]["y0"] - target["y1"] > 0.025
                or not re.fullmatch(r"微信号[：:]" + re.escape(search.alias), key(below[0]["t"]))):
            return None
    return target
