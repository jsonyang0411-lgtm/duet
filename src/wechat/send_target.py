"""Positive identification for WeChat sends. Never use a search rank as an identity."""
from __future__ import annotations

import logging
import re
import unicodedata
from dataclasses import dataclass, field

logger = logging.getLogger(__name__)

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
    direct: bool = False

    @property
    def blocked(self):
        return self.changed or (self.namesake and not self.alias)


def plan(talker, name, group, known, contacts, *, complete=False):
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
    contained = any(want in other for other in others)
    ambiguous = len(want) <= 3 or contained
    alias = next(iter(aliases)) if len(aliases) == 1 else ""
    if (group or not re.fullmatch(r"[a-zA-Z][a-zA-Z0-9_-]{5,19}", alias)
            or alias.casefold().startswith("wxid_") or owners.get(alias.casefold()) != {talker}
            or alias.casefold() in others):
        alias = ""
    # A search may include groups containing this contact. The result is only
    # navigation: the sending guard must still prove the chat type and title.
    unique_group = group and talker.endswith("@chatroom") and name != talker and not contained
    direct = bool(complete and want and not same and (alias or unique_group)
                  and not any(c in name for c in "\r\n\0"))
    return Search(group, alias, ambiguous, same, direct=direct)


def _search_outline(image):
    """Locate the focused WeChat search field, without reading the list or its text."""
    from PIL import ImageChops
    width, height = image.size
    crop = image.crop((0, 0, int(width * 0.48), int(height * 0.2))).convert("RGB")
    red, green, blue = crop.split()
    mask = ImageChops.multiply(ImageChops.subtract(green, red).point(lambda v: 255 if v >= 60 else 0),
                               ImageChops.subtract(green, blue).point(lambda v: 255 if v >= 40 else 0))
    pixels = mask.tobytes()
    lines = []
    for y in range(crop.height):
        for span in re.finditer(b"\xff{80,}", pixels[y * crop.width:(y + 1) * crop.width]):
            x, end = span.span()
            if 0 < x < width * 0.2 and end < crop.width:
                lines.append((y, x, end))

    def vertical(lo, hi, top, bottom):
        return any(all(mask.getpixel((i, j)) for j in range(top, bottom)) for i in range(lo, hi))

    # Thin rounded rectangle: both long edges and both sides, not a solid button.
    for top, x, end in lines:
        for bottom, left, right in lines:
            h = bottom - top
            if not (16 <= h <= 120 and 3 * h <= end - x <= 20 * h and abs(x - left) <= 3 and abs(end - right) <= 3):
                continue
            y0, y1 = top + h // 4, bottom - h // 4
            if (vertical(max(0, x - h // 2), x + 2, y0, y1)
                    and vertical(end - 2, min(end + h // 2, crop.width), y0, y1)
                    and not mask.crop((x + 4, top + 3, end - 4, bottom - 3)).getbbox()):
                return (x, top, end, bottom)
    return None


def focused_search(hwnd):
    """In-memory field bounds and contents for a before/after comparison, never logged."""
    from .ocr.win_ocr import print_window
    image = print_window(hwnd)
    box = _search_outline(image)
    if not box:
        return None
    x, y, end, bottom = box
    inset = (bottom - y) // 2
    return (image.size, box), image.crop((x + inset, y + 2, end - inset, bottom - 2)).tobytes()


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
_END = ("聊天记录", "相关聊天记录", "公众号", "小程序", "搜一搜", "网络结果", "搜索网络结果", "网络查找",
        "文件", "收藏", "功能", "服务号", "最近使用", "更多", "展开更多", "搜索更多")


def _below_query(rows, heading, query):
    """The search field and first heading move together with DPI, not with window height."""
    line = heading["y1"] - heading["y0"]
    return any(key(r["t"]) == query and 0 < r["x0"] < r["x1"] < 0.48
               and 0 < r["y0"] < r["y1"] and r["x0"] <= heading["x1"]
               and 0 < heading["y0"] - r["y1"] <= 4 * line for r in rows)


def _alias_matches(rows, target, search):
    # Same-name contacts need explicit proof. A group membership hit or network
    # result can repeat the alias farther down, so only inspect the adjacent line.
    detail = next((r for r in rows if r["y0"] >= target["y1"]), None)
    if not detail or detail["y0"] - target["y1"] > min(0.025, 2 * (target["y1"] - target["y0"])):
        return not search.namesake
    # WinRT can split the grey label and highlighted value. Never accept a
    # matching prefix with extra characters on the same line.
    parts = [r for r in rows if r["y0"] < detail["y1"] and r["y1"] > detail["y0"]]
    parts.sort(key=lambda r: r["x0"])
    label = "".join(key(r["t"]) for r in parts)
    if not search.namesake and not label.startswith("微信号"):
        return True
    return bool(search.alias and re.fullmatch(r"微信号[：:]" + re.escape(search.alias), label))


def exact_row(rows, name, search):
    """A whole display line under the correct heading, unique and not part of a split OCR line."""
    heading = None
    query = key(search.alias or name)
    saw_heading = False
    candidates = []
    rows = sorted(rows, key=lambda row: row["y0"])
    for row in rows:
        text = key(row["t"])
        if not (0 < row["x0"] < row["x1"] < 0.48 and 0 < row["y0"] < row["y1"] < 1):
            continue
        if text in _SECTIONS:
            # WeChat 4.2 at 1230px: heading at 79px, first name at 122px. In the
            # search-box band require the exact query above, never use the echo as a label.
            heading = None
            if (search.group is None or _SECTIONS[text] == search.group) and (
                    (row["y0"] >= 0.08 and text != query) or _below_query(rows, row, query)):
                heading = row
                saw_heading = True
            continue
        if text.startswith(_END):
            heading = None
            continue
        if heading is None or row["y0"] <= heading["y1"] or text != key(name):
            continue
        if any(r is not row and min(r["y1"], row["y1"]) > max(r["y0"], row["y0"]) for r in rows):
            logger.warning("WeChat search refused: split or overlapping result")
            return None
        candidates.append(row)
    if len(candidates) != 1:
        logger.warning("WeChat search refused: rows=%d valid_section=%s matches=%d",
                       len(rows), saw_heading, len(candidates))
        return None
    target = candidates[0]
    if (search.alias or search.namesake) and not _alias_matches(rows, target, search):
        logger.warning("WeChat search refused: alias not verified")
        return None
    return target
