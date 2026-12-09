"""Agencies' online SLIDES on 腾讯文档 (``https://docs.qq.com/slide/D…``): read a deck, and fill our page after the approval.

Brands fill ONE page per product from a blank template page of a shared deck (「X月X日XX直播手卡」): text boxes such as
【品牌名】【产品名】, price, mechanism, selling points; sometimes a table; a product picture.  This module is the one place that
talks to the service about slides, over the SAME transport as the online sheets: ``tools/assistant/tdocs.py`` is loaded by
path (``HttpMcp``, the token file, the ``assistant.json`` keys ``tdocs_token_file`` / ``tdocs_url`` / ``tdocs_timeout_sec``);
nothing of its transport is copied.

``SlideConnector`` has two doors and two allow-lists of service tool names, and nothing else is callable:

* ``read`` (``READ_TOOLS``): looks only; what the READ tools and the preview use.
* ``write`` (``WRITE_TOOLS``): refused unless ``allow`` was set, and ``allow`` is set only by ``run_plan`` (the executor of
  ``kinds.DeckKind``, reached only through the operator's own 「执行」); even then a write may touch only the page and the shape
  ids of the plan (and one duplicate of the page named as the template).  No deletion of pages or shapes, no moving, no theme,
  size, section or comment tool is in either list.

The READ shapes below are what the real service was seen to answer (2026-12-10, on a real deck): ``{"data": {…}, "trace_id": …}``
(unwrapped here; a flat answer is read the same), shapes with ``id`` and lower-case ``type``, ``bounds`` in points (all 0 = unknown),
a table's cells in ONE ``slide_get_text`` of the table shape, ``slide_get_table_info`` does not exist.  A missing ``data`` / ``shapes`` /
``text`` is a failure, never an empty page.  The WRITE tools were NOT seen: ``UNVERIFIED`` lists what is still a guess, and
``propose_deck_fill`` refuses unless config.json has ``agent.deck_writes: "on"`` (``writes_on``).  A write that cannot be read back
stops the whole run (``unknown``: a half-filled page is the operator's to look at; nothing is retried).
"""

from __future__ import annotations

import base64
import hashlib
import io
import json
import os
import re
import struct
import unicodedata
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any, Callable, Dict, List, Optional, Tuple
from urllib.parse import urlparse

from .kinds import plain, safe
from .sendkind import phone_in
from .settings import ASSIST_FILE, load_module

READ_TOOLS = ("slide_get_info", "slide_get_page_info", "slide_get_text", "slide_find_text", "slide_get_group_info",
              "manage.query_file_info")
WRITE_TOOLS = ("slide_duplicate_slide", "slide_insert_text", "slide_delete_text", "slide_set_cell_text", "upload_image",
               "slide_add_image")
DEFAULT_BRAND = "ACE7CN"
MAX_FILLS, MAX_PICTURES, TEXT_MAX = 60, 6, 500
WINDOW = 60                      # pages ``deck_info`` reads at a time
GROUP_DEPTH, GROUP_CALLS = 3, 200
PARAGRAPH = "\r"                 # the service's own paragraph mark (``slide_get_text`` ends with one): a newline is sent as it
PICTURE_SIDE, PICTURE_BYTES, PICTURE_FILE_MAX = 1280, 900 * 1024, 10 * 1024 * 1024
PICTURE_TYPES = {"png": "png", "jpg": "jpg"}
CHANGED = "页面在预览以后变了（有人在改这份文档，或者页被挪了）：什么都没写。"
WRITES_OFF = "在线幻灯片的写入还没有在练习文档上试过：现在只能读（deck_info / deck_page）；要填先请店主让人在练习文档上试一次"
# What is still NOT checked against the real service (2026-12-10: the READ tools were; the WRITE tools were not).  Writing is off
# unless config.json has ``agent.deck_writes: "on"`` (``writes_on``); each item is a line of the practice-deck checklist.
UNVERIFIED = (
    "slide_insert_text：index 是 UTF-16 位置、0 位插入；换行发 \\r 是不是新的一段；新字沿用该处原来的字体、字号、颜色",
    "slide_delete_text：index、count 是 UTF-16；删掉「新字后面的旧字」（不含最后的段落标记）以后，框里的字体、字号、颜色保持不保持",
    "slide_set_cell_text：整格替换（不是追加）；格里的换行发 \\r 对不对；格子原来的样式保不保持",
    "slide_duplicate_slide：只给 page_indexes 时副本在原页紧后面；副本里形状的 id 和原页一样还是全换了（代码两种都认，按顺序一一对应）",
    "upload_image：答复里图片编号的键名（代码依次试 image_id、imageID、imageId、id）",
    "slide_add_image：用 image_id 加 page_index、x、y、w、h（磅）；新图成为页上多出来的一个 picture；位置和大小是不是照给的",
)

_FILE_ID = re.compile(r"^[A-Za-z0-9_-]{4,80}$")
_SHAPE_ID = re.compile(r"^[A-Za-z0-9_.:-]{1,64}$")
_CELL = re.compile(r"^r([1-9][0-9]{0,2})c([1-9][0-9]{0,2})$", re.I)
_BAD = re.compile("[\x00-\x09\x0b-\x1f\x7f-\x9f؜​‎‏  ‪-‮⁠⁦-⁩﻿]")
_MASKED = re.compile(r"〈(?:手机|证件)[0-9０-９]*〉")
_PROMPT = re.compile(r"^\s*(?:[^【】\[\]\n]{0,10}[：:]\s*)?(?:(?:【[^【】\n]{1,30}】|\[[^\[\]\n]{1,30}\])\s*)+$")


class DeckRefused(Exception):
    """What was asked cannot be done (a link, a plan, a page that is not ours): ``str()`` is a plain sentence; nothing was written."""


class DeckConnector(Exception):
    """The service cannot be reached or answered oddly: ``str()`` is a plain sentence; ``kind``: "missing" (no token), "rejected" or ""."""

    def __init__(self, text: str, kind: str = "") -> None:
        super().__init__(text)
        self.kind = kind


class Stop(Exception):
    """A run that must stop after something was written (what went and what did not is the caller's to say)."""


# ── the service, through tdocs.py ────────────────────────────────────────────────────────────────────────────────

def _tdocs():
    """tools/assistant/tdocs.py as a library (the same module object ``kinds._tdocs`` loads)."""
    return load_module("webot_agent_tdocs", ASSIST_FILE.with_name("tdocs.py"))


def _mine(settings) -> dict:
    """assistant.json next to config.json (the keys of ``assist.py doc_settings``); {} when it cannot be read."""
    try:
        data = json.loads((Path(settings.config_file).parent / "assistant.json").read_text(encoding="utf-8-sig"))
    except (OSError, ValueError):
        return {}
    return data if isinstance(data, dict) else {}


def parse_slide_link(text: Any) -> str:
    """The file id of ``https://docs.qq.com/slide/<id>`` (a query or a ``#`` after it is ignored); DeckRefused otherwise."""
    raw = str(text or "").strip().strip("'\"")
    try:
        u = urlparse(raw)
        host = (u.hostname or "").lower()
    except ValueError:
        host = ""
    if u.scheme not in ("http", "https") or not host:
        raise DeckRefused("链接要是腾讯文档的在线幻灯片：https://docs.qq.com/slide/<文件ID>")
    if host != "docs.qq.com":
        raise DeckRefused(f"只认腾讯文档的在线幻灯片（docs.qq.com/slide/…），这个链接是 {host} 的")
    parts = [p for p in u.path.split("/") if p]
    if len(parts) < 2 or parts[0] != "slide":
        raise DeckRefused("这不是腾讯文档在线幻灯片（slide）的链接：表格用 doc_* 工具，这里只认 https://docs.qq.com/slide/<文件ID>")
    if not _FILE_ID.match(parts[1]):
        raise DeckRefused("链接里的文件 ID 看不懂")
    return parts[1]


def canonical(file_id: str) -> str:
    return f"https://docs.qq.com/slide/{file_id}"


@dataclass
class Allow:
    """What a write may touch: set only by ``run_plan``."""
    pages: set = field(default_factory=set)           # 0-based pages
    shapes: set = field(default_factory=set)          # shape ids (of the page above)
    duplicate_of: Optional[int] = None                # the one page that may be duplicated (the template)


class SlideConnector:
    def __init__(self, file_id: str, transport_: Any) -> None:
        self.file_id = file_id
        self.transport = transport_
        self.allow: Optional[Allow] = None
        self.counts: Dict[str, int] = {}

    def _call(self, tool: str, args: dict) -> dict:
        """One service call.  The slide tools answer ``{"data": {…}, "trace_id": …}`` and ``manage.query_file_info`` answers flat:
        what comes back is the payload (the ``data`` object, or the flat answer).  A ``data`` that is not an object is a failure,
        and so is an ``error`` anywhere: a missing answer is never an empty page."""
        tdocs = _tdocs()
        try:
            data = self.transport.call(tool, {"file_id": self.file_id, **args})
        except tdocs.ConnectorError as e:
            raise DeckConnector(str(e), kind=getattr(e, "kind", "")) from None
        self.counts[tool] = self.counts.get(tool, 0) + 1
        for level in (0, 1):
            if not isinstance(data, dict):
                raise DeckConnector(f"{tool} 的答复不是一个对象")
            if data.get("error") or data.get("success") is False:
                raise DeckConnector(f"{tool} 报错：{_short(data.get('error') or data.get('message') or data, 200)}")
            if level == 0 and "data" in data:
                data = data["data"]
                if not isinstance(data, dict):
                    raise DeckConnector(f"{tool} 的答复里没有 data")
            else:
                break
        return data

    def read(self, tool: str, **args) -> dict:
        if tool not in READ_TOOLS:
            raise DeckRefused(f"不允许读 {tool}：只用 " + "、".join(READ_TOOLS))
        return self._call(tool, args)

    def write(self, tool: str, **args) -> dict:
        if tool not in WRITE_TOOLS:
            raise DeckRefused(f"不允许调用 {tool}：写只用 " + "、".join(WRITE_TOOLS))
        self._guard(tool, args)
        return self._call(tool, args)

    def _guard(self, tool: str, args: dict) -> None:
        """The last gate before a write: the page, the shape, the shape of the call itself must be the plan's."""
        a = self.allow
        if a is None:
            raise DeckRefused(f"{tool} 是写操作：只有照确认卡执行的时候能写")
        bad = ""
        if tool == "slide_duplicate_slide":
            if a.duplicate_of is None or args.get("page_indexes") != [a.duplicate_of] or set(args) - {"page_indexes"}:
                bad = "只能复制说好的那一张模板页，不指定别的位置"
        elif tool == "upload_image":
            if set(args) != {"file_name", "image_base64"} or not re.match(r"^[A-Za-z0-9_-]{1,40}\.(png|jpg)$", str(args["file_name"])):
                bad = "上传图片的参数不对"
        elif args.get("page_index") not in a.pages:
            bad = "不在计划里的页"
        elif tool != "slide_add_image" and args.get("shape_id") not in a.shapes:
            bad = "不在计划里的形状"
        elif tool == "slide_add_image" and not args.get("image_id"):
            bad = "插图要用上传得到的图片编号"
        if bad:
            raise DeckRefused(f"拦下了：{tool} 要碰计划以外的东西（{bad}）")


def connector(settings, file_id: str) -> SlideConnector:
    """A connector for one deck, over the transport of the online sheets (token file, endpoint, timeout as ``assist.py doc``)."""
    tdocs, mine = _tdocs(), _mine(settings)
    given = mine.get("tdocs_token_file")
    token = Path(os.path.expanduser(given)) if isinstance(given, str) and given.strip() else Path(settings.home) / tdocs.TOKEN_FILE
    url = mine.get("tdocs_url")
    url = url.strip() if isinstance(url, str) and re.match(r"^https?://\S+$", url.strip()) else tdocs.ENDPOINT
    seconds = mine.get("tdocs_timeout_sec")
    seconds = float(seconds) if isinstance(seconds, (int, float)) and not isinstance(seconds, bool) and 5 <= seconds <= 300 \
        else tdocs.TIMEOUT_SEC
    try:
        return SlideConnector(file_id, tdocs.transport(token, url=url, timeout=seconds))
    except tdocs.ConnectorError as e:
        raise DeckConnector(str(e), kind=getattr(e, "kind", "")) from None


def writes_on(settings) -> bool:
    """``agent.deck_writes: "on"`` in config.json (read here: settings.py does not carry the key).  Off by default: until the write
    tools have been tried on a practice deck (``UNVERIFIED``), a deck is only read."""
    section = getattr(settings, "config", {}).get("agent")
    return isinstance(section, dict) and section.get("deck_writes") == "on"


def our_brands(settings) -> List[str]:
    """Our brand names: 「ACE7CN」 (what ``assist.py doc`` defaults to) and the bot's ``PRM_FRIEND_ADD_BRAND`` when its .env can be read
    (assistant.json ``bot_env``, else the .env next to the folder of ``bot_db``: the way ``assist.py`` finds its other names)."""
    brands = [DEFAULT_BRAND]
    mine = _mine(settings)
    path = None
    if isinstance(mine.get("bot_env"), str) and mine["bot_env"].strip():
        path = Path(os.path.expanduser(mine["bot_env"].strip()))
    elif isinstance(mine.get("bot_db"), str) and mine["bot_db"].strip():
        path = Path(os.path.expanduser(mine["bot_db"].strip())).parent.parent / ".env"
    if path is not None:
        try:
            text = path.read_text(encoding="utf-8-sig")
        except (OSError, UnicodeDecodeError):
            text = ""
        for line in text.splitlines():
            m = re.match(r"\s*(?:export\s+)?PRM_FRIEND_ADD_BRAND\s*=\s*(.*)$", line)
            if m:
                value = m.group(1).strip()
                if len(value) >= 2 and value[0] == value[-1] and value[0] in "\"'":
                    value = value[1:-1].strip()
                if 3 <= len(value) <= 30 and value.lower() not in {b.lower() for b in brands}:
                    brands.append(value)
    return brands


# ── reading what the service says (the shapes below are what the real service was seen to answer, 2026-12-10) ─────

def _short(value: Any, n: int = 80) -> str:
    text = value if isinstance(value, str) else json.dumps(value, ensure_ascii=False, default=str)
    text = plain(text)
    return text if len(text) <= n else text[: n - 1] + "…"


def _first(data: Any, *keys: str) -> Any:
    """The first value of ``keys`` that is there and not empty, in ``data`` or in the object the answer wraps it in."""
    if not isinstance(data, dict):
        return None
    for holder in (data, *(data[w] for w in ("data", "result") if isinstance(data.get(w), dict))):
        for key in keys:
            if holder.get(key) not in (None, "", [], {}):
                return holder[key]
    return None


def _list_of(data: Any, *keys: str) -> list:
    value = _first(data, *keys)
    return value if isinstance(value, list) else []


def _num(value: Any) -> Optional[float]:
    if isinstance(value, bool) or not isinstance(value, (int, float, str)):
        return None
    try:
        return float(value)
    except ValueError:
        return None


def norm_text(raw: Any) -> str:
    """Text as people read it: every paragraph mark a newline, the one at the very end (the service ends a text with one) dropped."""
    text = str(raw or "").replace("\r\n", "\n").replace("\r", "\n").replace("\x0b", "\n")
    return text[:-1] if text.endswith("\n") else text


def utf16(text: str) -> int:
    return len(text.encode("utf-16-le")) // 2


def body_of(raw: Any) -> str:
    """The text of a box without its final paragraph mark (what a delete may cover: the mark itself stays)."""
    text = str(raw or "")
    return text[:-1] if text.endswith(("\r", "\n")) else text


def fillable(text: str) -> bool:
    """Empty, or only the template's prompts (「【品牌名】」, 「价格：【价格】」): a box a fill may replace without asking."""
    lines = [x for x in norm_text(text).split("\n") if x.strip()]
    return all(_PROMPT.match(x) for x in lines)


@dataclass
class Info:
    count: int
    ids: List[str]
    width: Optional[float]
    height: Optional[float]
    title: str


@dataclass
class Shape:
    id: str
    kind: str                                   # upper case: SHAPE, PICTURE, TABLE, GROUP, CONNECTOR, CHART …
    text: str = ""
    box: Optional[Tuple[float, float, float, float]] = None      # x, y, w, h in points; None: not known (a box inherited from the layout reads 0)
    cells: Dict[Tuple[int, int], str] = field(default_factory=dict)      # a table's cells, 0-based (row, col): read with the table
    merged: Dict[Tuple[int, int], Tuple[int, int]] = field(default_factory=dict)   # (row, col) of a merge's continuation -> its anchor cell
    placeholder: bool = False
    parent: str = ""                            # the group this shape was found in ("" at the top of the page)

    @property
    def takes_text(self) -> bool:
        return self.kind not in ("PICTURE", "IMAGE", "TABLE", "GROUP", "CONNECTOR", "CHART", "LINE", "VIDEO")


@dataclass
class Page:
    index: int
    shapes: List[Shape]

    def get(self, shape_id: str) -> Optional[Shape]:
        return next((s for s in self.shapes if s.id == shape_id), None)

    def texts(self) -> List[str]:
        out: List[str] = []
        for s in self.shapes:
            out += [s.text, *s.cells.values()]
        return [norm_text(t) for t in out if str(t).strip()]


def read_info(conn: SlideConnector) -> Info:
    data = conn.read("slide_get_info")
    ids = [str(x) for x in _list_of(data, "slide_ids")]
    said = _num(data.get("slide_count"))
    if said is None and not ids:
        raise DeckConnector("slide_get_info 的答复里读不出页数")
    count = int(said) if said is not None and said >= 0 else len(ids)
    width = height = None
    for w, h in (("w_pt", "h_pt"), ("width_pt", "height_pt")):
        a, b = _num(data.get(w)), _num(data.get(h))
        if a and b:
            width, height = a, b
            break
    title = data.get("title")
    if not isinstance(title, str) or not title.strip():       # (the slide answer has no title: the file's own info does)
        try:
            title = conn.read("manage.query_file_info").get("title")
        except (DeckConnector, DeckRefused):
            title = ""
    return Info(count, ids, width, height, norm_text(title).strip()[:80] if isinstance(title, str) else "")


def _box_of(raw: dict) -> Optional[Tuple[float, float, float, float]]:
    """(x, y, w, h) in points from ``bounds``; None when it is not there or is all 0 (a box inherited from the layout)."""
    holder = raw.get("bounds")
    if not isinstance(holder, dict):
        return None
    got = [_num(holder.get(k)) for k in ("x", "y", "w", "h")]
    if None in got or not any(got):
        return None
    return (got[0], got[1], got[2], got[3])


def parse_shape(raw: Any, parent: str = "") -> Optional[Shape]:
    if not isinstance(raw, dict):
        return None
    sid = raw.get("id", raw.get("shape_id"))
    if isinstance(sid, bool) or not isinstance(sid, (str, int)) or not str(sid).strip():
        return None
    text = raw.get("text")
    return Shape(str(sid).strip(), str(raw.get("type") or "SHAPE").upper(), text if isinstance(text, str) else "", _box_of(raw),
                 placeholder=raw.get("is_placeholder") is True, parent=parent)


def _need_list(data: dict, tool: str, key: str) -> list:
    value = data.get(key)
    if not isinstance(value, list):
        raise DeckConnector(f"{tool} 的答复里没有 {key}（不当成空页）")
    return value


def read_table(conn: SlideConnector, index: int, shape_id: str) -> Tuple[Dict[Tuple[int, int], str], Dict[Tuple[int, int], Tuple[int, int]]]:
    """``(cells, merged)`` of a table in ONE call: ``slide_get_text`` of the table shape without row / col answers every cell
    (``cells``: row, col, text, anchor_row, anchor_col, is_merge_continue).  ``merged`` maps a continuation cell to its anchor."""
    data = conn.read("slide_get_text", page_index=index, shape_id=shape_id)
    cells, merged = {}, {}
    for c in _need_list(data, "slide_get_text", "cells"):
        r, k = (c.get("row"), c.get("col")) if isinstance(c, dict) else (None, None)
        if isinstance(r, bool) or isinstance(k, bool) or not isinstance(r, int) or not isinstance(k, int):
            raise DeckConnector("slide_get_text 的 cells 里有一格读不懂")
        cells[(r, k)] = norm_text(c.get("text") if isinstance(c.get("text"), str) else "")
        if c.get("is_merge_continue") is True:
            ar, ak = c.get("anchor_row"), c.get("anchor_col")
            merged[(r, k)] = (ar, ak) if isinstance(ar, int) and isinstance(ak, int) else (r, k)
    if not cells:
        raise DeckConnector("表格的格子读不出（slide_get_text 的 cells 是空的）")
    return cells, merged


def read_page(conn: SlideConnector, index: int, budget: Optional[List[int]] = None, tables: bool = False) -> Page:
    """Every shape of one page (a group's children right after it).  ``budget``: ``[calls left]`` for group look-ups; ``tables``:
    read each table's cells too (one call each: the page answer has none)."""
    data = conn.read("slide_get_page_info", page_index=index)
    if data.get("page_index") not in (None, index):
        raise DeckConnector("slide_get_page_info 回的不是要的那一页")
    shapes: List[Shape] = []
    seen = set()

    def add(raw_list: list, parent: str, depth: int) -> None:
        for raw in raw_list:
            shape = parse_shape(raw, parent)
            if shape is None or shape.id in seen:
                continue
            seen.add(shape.id)
            shapes.append(shape)
            if shape.kind == "TABLE" and tables:
                shape.cells, shape.merged = read_table(conn, index, shape.id)
            if shape.kind == "GROUP" and depth < GROUP_DEPTH and (budget is None or budget[0] > 0):
                if budget is not None:
                    budget[0] -= 1
                kids = conn.read("slide_get_group_info", group_id=shape.id, page_index=index)
                kept = next((kids[k] for k in ("shapes", "children", "items") if isinstance(kids.get(k), list)), None)
                if kept is None:
                    raise DeckConnector("slide_get_group_info 的答复里没有子形状（不当成空组）")
                add(kept, shape.id, depth + 1)

    add(_need_list(data, "slide_get_page_info", "shapes"), "", 0)
    return Page(index, shapes)


def read_text(conn: SlideConnector, index: int, shape_id: str, row: Optional[int] = None, col: Optional[int] = None) -> str:
    """The text of a shape or a table cell, as the service gives it (a paragraph mark at its end)."""
    return read_text_len(conn, index, shape_id, row, col)[0]


def read_text_len(conn: SlideConnector, index: int, shape_id: str, row: Optional[int] = None, col: Optional[int] = None) -> Tuple[str, Optional[int]]:
    """``(text, length)``: ``length`` is the service's own UTF-16 length of the text, its final paragraph mark counted (None when
    the answer has none)."""
    args: Dict[str, Any] = {"page_index": index, "shape_id": shape_id}
    if row is not None:
        args.update(row=row, col=col)
    data = conn.read("slide_get_text", **args)
    value = data.get("text")
    if not isinstance(value, str):
        raise DeckConnector("slide_get_text 的答复里没有 text（不当成空框）")
    length = data.get("length")
    return value, length if isinstance(length, int) and not isinstance(length, bool) else None


def find_brand_pages(conn: SlideConnector, brand: str) -> Optional[Tuple[List[int], bool]]:
    """``(0-based pages where the service's own search finds ``brand``, whether it says there is more)``; None when the answer has
    no ``matches`` list (the search is a convenience: nothing depends on it)."""
    try:
        data = conn.read("slide_find_text", search=brand)
    except (DeckConnector, DeckRefused):
        return None
    matches = data.get("matches")
    if not isinstance(matches, list):
        return None
    found = sorted({m["page_index"] for m in matches if isinstance(m, dict) and isinstance(m.get("page_index"), int)
                    and not isinstance(m["page_index"], bool)})
    return found, any(isinstance(m, dict) and m.get("has_next") is True for m in matches)


# ── which page is whose ──────────────────────────────────────────────────────────────────────────────────────────

def brand_in(text: str, brands: List[str]) -> bool:
    """A brand named in ``text`` (NFKC, no case, no spaces; a Latin name only as a whole word)."""
    flat = re.sub(r"\s+", "", unicodedata.normalize("NFKC", text)).lower()
    for brand in brands:
        b = re.sub(r"\s+", "", unicodedata.normalize("NFKC", brand)).lower()
        if b and re.search(r"(?<![a-z0-9])" + re.escape(b) + r"(?![a-z0-9])" if re.match(r"^[a-z0-9]", b) else re.escape(b), flat):
            return True
    return False


def classify(page: Page, brands: List[str]) -> str:
    """``ours`` (our brand is named on it) | ``template`` (prompts, and at most four short labels with no letter or digit in them) |
    ``empty`` (no words) | ``other`` (words, and not ours: another brand's).  A guess, and the operator looks at the page: a page
    of another brand with a bare Chinese name and prompts left reads as the template, which is only ever duplicated, never written."""
    texts = page.texts()
    if not texts:
        return "empty"
    if brand_in("\n".join(texts), brands):
        return "ours"
    prompts = [t for t in texts if fillable(t)]
    real = [t for t in texts if not fillable(t)]
    if len(prompts) >= 2 and len(real) <= 4 and all("\n" not in t and len(t) <= 10 and not re.search("[A-Za-z0-9]", t) for t in real):
        return "template"
    return "other"


CLASS_WORDS = {"ours": "有我们的牌子", "template": "空白模板页", "empty": "读不到字", "other": "别的品牌的"}


def first_lines(page: Page, count: int = 3, width: int = 24) -> List[str]:
    out: List[str] = []
    for text in page.texts():
        for line in text.split("\n"):
            if line.strip() and len(out) < count:
                out.append(line.strip()[:width] + ("…" if len(line.strip()) > width else ""))
    return out


def page_digest(page: Page, now: Dict[str, str]) -> str:
    body = {"shapes": [[s.id, s.kind, norm_text(s.text), sorted([r, c, norm_text(t)] for (r, c), t in s.cells.items())]
                       for s in page.shapes],
            "now": {k: norm_text(v) for k, v in sorted(now.items())}}
    return hashlib.sha256(json.dumps(body, ensure_ascii=False, sort_keys=True).encode("utf-8")).hexdigest()


# ── the plan ─────────────────────────────────────────────────────────────────────────────────────────────────────

@dataclass
class Fill:
    shape: str
    text: str
    cell: Optional[Tuple[int, int]] = None        # 0-based (row, col); None: the text of the shape
    overwrite: bool = False

    @property
    def key(self) -> str:
        return self.shape if self.cell is None else f"{self.shape}#{self.cell[0]},{self.cell[1]}"

    @property
    def where(self) -> str:
        return f"形状 {self.shape}" if self.cell is None else f"表格 {self.shape} 第 {self.cell[0] + 1} 行第 {self.cell[1] + 1} 列"


@dataclass
class Pic:
    shape: str
    path: str
    sha256: str
    overwrite: bool = False


@dataclass
class Plan:
    file_id: str
    page: int                                     # 1-based
    duplicate: bool
    fills: List[Fill]
    pics: List[Pic]

    @staticmethod
    def of(payload: dict) -> "Plan":
        fills = []
        for f in payload.get("fills") or []:
            m = _CELL.match(f["cell"]) if f.get("cell") else None
            fills.append(Fill(f["shape"], f["text"], (int(m.group(1)) - 1, int(m.group(2)) - 1) if m else None,
                              bool(f.get("overwrite"))))
        return Plan(payload["file_id"], int(payload["page"]), bool(payload.get("duplicate_template")), fills,
                    [Pic(p["shape"], p["path"], p.get("sha256", ""), bool(p.get("overwrite"))) for p in payload.get("pictures") or []])


def clean_fill(value: Any, where: str) -> str:
    """The words of one box as they will be written: one paragraph per line, no control or direction characters, no phone number."""
    if not isinstance(value, str):
        raise DeckRefused(f"{where} 的 text 要是一段文字")
    text = "\n".join(line.rstrip() for line in value.replace("\r\n", "\n").replace("\r", "\n").split("\n")).strip()
    if not text:
        raise DeckRefused(f"{where} 的 text 不能是空的（这里不清空格子）")
    norm = unicodedata.normalize("NFKC", text)
    if _BAD.search(text) or _BAD.search(norm):
        raise DeckRefused(f"{where} 的字里有控制字符或看不见的字符（换行以外）：不收")
    if _MASKED.search(norm):
        raise DeckRefused(f"{where} 的字里有〈手机N〉这样的占位符：它是读聊天时看的，不是要写进文档的字")
    if phone_in(text):
        raise DeckRefused(f"{where} 的字里有手机号：不写进别人看得到的文档")
    if len(text) > TEXT_MAX:
        raise DeckRefused(f"{where} 的字有 {len(text)} 个，一个框最多 {TEXT_MAX} 个：拆短，或者请店主自己填")
    return text


def _inside(workspace: Path, rel: Any) -> str:
    root = Path(workspace).resolve()
    try:
        real = (root / str(rel)).resolve(strict=True)
        real.relative_to(root)
        if not real.is_file():
            raise ValueError("not a file")
    except (OSError, ValueError, RuntimeError):
        raise DeckRefused(f"图片 {str(rel)[:60]} 不在工作目录里（或者不存在）：只能用工作目录里的文件") from None
    return str(real.relative_to(root)).replace(os.sep, "/")


def picture_bytes(workspace: Path, rel: str) -> Tuple[bytes, str, Tuple[int, int]]:
    """``(bytes to upload, "png" | "jpg", (width, height))`` of a picture of the work folder: small ones as they are, big ones
    shrunk with Pillow (the longest side 1280, under 900 KB); without Pillow a big one is refused.  The type is read from the
    bytes (``tdocs.picture_kind``), not from the name."""
    path = Path(workspace).resolve() / rel
    kind = _tdocs().picture_kind(path)
    if kind not in PICTURE_TYPES:
        raise DeckRefused(f"图片 {path.name} 只收 png 或 jpg（看内容，不看后缀）")
    try:
        size = path.stat().st_size
        if not 0 < size <= PICTURE_FILE_MAX:
            raise DeckRefused(f"图片 {path.name} 是空的或者超过 10 MB")
        data = path.read_bytes()
    except OSError:
        raise DeckRefused(f"图片 {path.name} 读不了") from None
    wh = _dimensions(data)
    if len(data) <= PICTURE_BYTES and wh and max(wh) <= PICTURE_SIDE:
        return data, PICTURE_TYPES[kind], wh
    try:
        from PIL import Image, ImageOps
    except ImportError:
        raise DeckRefused(f"图片 {path.name} 太大（超过 900 KB 或长边超过 {PICTURE_SIDE} 像素），可跑助手的 Python 没有 Pillow（图像库），缩不了：换一张小的，"
                          "或者请店主自己在页面上插图，或者找装电脑的人在这个 Python 里装上 pillow") from None
    try:
        with Image.open(path) as opened:
            image = ImageOps.exif_transpose(opened)
            alpha = image.mode in ("RGBA", "LA") or (image.mode == "P" and "transparency" in image.info)
            image = image.convert("RGBA" if alpha else "RGB")
            image.thumbnail((PICTURE_SIDE, PICTURE_SIDE))
            for ext, fmt, qualities in (("png", "PNG", (None,)), ("jpg", "JPEG", (88, 80, 70, 60, 50))) if alpha else \
                    (("jpg", "JPEG", (88, 80, 70, 60, 50)),):
                for q in qualities:
                    buf = io.BytesIO()
                    flat = image if ext == "png" else _flatten(Image, image)
                    flat.save(buf, fmt, **({} if q is None else {"quality": q}))
                    if buf.tell() <= PICTURE_BYTES:
                        return buf.getvalue(), ext, image.size
    except DeckRefused:
        raise
    except Exception as e:                                   # (Pillow cannot read it: whatever it raises)
        raise DeckRefused(f"图片 {path.name} 打不开（{type(e).__name__}）") from None
    raise DeckRefused(f"图片 {path.name} 缩不到 900 KB 以下")


def _flatten(Image, image):
    if image.mode != "RGBA":
        return image
    flat = Image.new("RGB", image.size, "white")
    flat.paste(image, mask=image.split()[-1])
    return flat


def _dimensions(data: bytes) -> Optional[Tuple[int, int]]:
    """(width, height) of a PNG or a JPEG, from its header; None when it cannot be told."""
    if data[:8] == b"\x89PNG\r\n\x1a\n" and len(data) >= 24:
        return struct.unpack(">II", data[16:24])
    if data[:3] == b"\xff\xd8\xff":
        i = 2
        while i + 9 < len(data):
            if data[i] != 0xFF:
                i += 1
                continue
            marker = data[i + 1]
            if marker in (0xD8, 0x01) or 0xD0 <= marker <= 0xD7 or marker == 0xFF:
                i += 1 if marker == 0xFF else 2
                continue
            length = struct.unpack(">H", data[i + 2:i + 4])[0]
            if 0xC0 <= marker <= 0xCF and marker not in (0xC4, 0xC8, 0xCC):
                h, w = struct.unpack(">HH", data[i + 5:i + 9])
                return w, h
            i += 2 + length
    return None


def fit_box(box: Tuple[float, float, float, float], size: Tuple[int, int]) -> Tuple[float, float, float, float]:
    """The picture placed in the middle of ``box`` at its own proportions (the service forbids a stretched picture)."""
    x, y, w, h = box
    scale = min(w / size[0], h / size[1])
    pw, ph = size[0] * scale, size[1] * scale
    return round(x + (w - pw) / 2, 2), round(y + (h - ph) / 2, 2), round(pw, 2), round(ph, 2)


def build_payload(settings, workspace: Path, args: dict) -> dict:
    """The proposal's payload from the model's arguments (nothing is read from the service here); DeckRefused says what is wrong."""
    extra = sorted(set(args) - {"link", "page", "fills", "duplicate_template", "pictures"})
    if extra:
        raise DeckRefused("不认识这些参数：" + "、".join(map(str, extra)))
    file_id = parse_slide_link(args.get("link"))
    page = args.get("page")
    if isinstance(page, bool) or not isinstance(page, int) or not 1 <= page <= 2000:
        raise DeckRefused("page 写页面上看到的页码（从 1 数的整数）")
    dup = args.get("duplicate_template", False)
    if not isinstance(dup, bool):
        raise DeckRefused("duplicate_template 只能是 true 或 false")
    fills_in, pics_in = args.get("fills") or [], args.get("pictures") or []
    if not isinstance(fills_in, list) or not isinstance(pics_in, list) or len(fills_in) > MAX_FILLS or len(pics_in) > MAX_PICTURES:
        raise DeckRefused(f"fills 最多 {MAX_FILLS} 项、pictures 最多 {MAX_PICTURES} 张")
    if not fills_in and not pics_in:
        raise DeckRefused("fills 和 pictures 不能都是空的：要填什么？")
    fills, seen = [], set()
    for i, f in enumerate(fills_in, 1):
        where = f"fills 第 {i} 项"
        if not isinstance(f, dict) or set(f) - {"shape", "text", "cell", "overwrite"}:
            raise DeckRefused(f"{where} 要是 {{shape, text}}（表格再加 cell，要盖掉原来的字再加 overwrite）")
        shape = str(f.get("shape") or "").strip()
        if not _SHAPE_ID.match(shape):
            raise DeckRefused(f"{where} 的 shape 要写这一页上的形状 id（deck_page 列出来的）")
        cell = f.get("cell")
        if cell is not None and not (isinstance(cell, str) and _CELL.match(cell.strip())):
            raise DeckRefused(f"{where} 的 cell 写成 r2c3（第 2 行第 3 列，从 1 数）")
        if f.get("overwrite") is not None and not isinstance(f["overwrite"], bool):
            raise DeckRefused(f"{where} 的 overwrite 只能是 true 或 false")
        item = {"shape": shape, "text": clean_fill(f.get("text"), where)}
        if cell is not None:
            item["cell"] = cell.strip().lower()
        if f.get("overwrite"):
            item["overwrite"] = True
        key = (shape, item.get("cell"))
        if key in seen:
            raise DeckRefused(f"{where}：同一个框写了两次")
        seen.add(key)
        fills.append(item)
    pics = []
    for i, p in enumerate(pics_in, 1):
        where = f"pictures 第 {i} 张"
        if not isinstance(p, dict) or set(p) - {"shape", "path", "overwrite"}:
            raise DeckRefused(f"{where} 要是 {{shape, path}}（图片已经在那里要盖上去再加 overwrite）")
        shape = str(p.get("shape") or "").strip()
        if not _SHAPE_ID.match(shape):
            raise DeckRefused(f"{where} 的 shape 要写这一页上图片框的形状 id")
        rel = _inside(workspace, p.get("path"))
        data, _, _ = picture_bytes(workspace, rel)
        pics.append({"shape": shape, "path": rel, "sha256": hashlib.sha256((Path(workspace).resolve() / rel).read_bytes()).hexdigest(),
                     **({"overwrite": True} if p.get("overwrite") is True else {})})
    return {"link": canonical(file_id), "file_id": file_id, "page": page, "duplicate_template": dup, "fills": fills,
            "pictures": pics}


# ── looking at the page now, and judging the plan against it ────────────────────────────────────────────────────

@dataclass
class Look:
    info: Info
    page: Optional[Page]
    klass: str
    now: Dict[str, str]                         # key of a fill -> what its box holds now (as the service says it)
    problems: List[str]
    lines: List[str]
    digest: str = ""
    pictures: Dict[int, Any] = field(default_factory=dict)      # index in the plan's pictures -> (data, ext, size, placed box)


def _show(text: str, limit: int = 60) -> str:
    t = plain(norm_text(text))
    return t if len(t) <= limit else t[:limit - 1] + "…"


def read_look(conn: SlideConnector, settings, payload: dict) -> Look:
    """Read the deck as it is now and judge the plan against it (read-only): the problems, the card's lines, the digest."""
    plan, brands = Plan.of(payload), our_brands(settings)
    info = read_info(conn)
    if not 1 <= plan.page <= info.count:
        return Look(info, None, "", {}, [f"这份文档现在有 {info.count} 页，没有第 {plan.page} 页。"], [])
    page = read_page(conn, plan.page - 1, [GROUP_CALLS], tables=True)
    klass = classify(page, brands)
    problems: List[str] = []
    if klass == "other":
        problems.append(f"这一页是别的品牌的（页面上有字，可是没有我们的牌子「{brands[0]}」，也不是空白模板）：不写。")
    elif klass == "empty":
        problems.append("这一页上读不到字（看不出是空白模板还是谁的）：不写。")
    elif klass == "template" and not plan.duplicate:
        problems.append("这一页是大家共用的空白模板：不能直接填。要填请先复制模板页（duplicate_template 写 true），填复制出来的那一页。")
    elif klass == "ours" and plan.duplicate:
        problems.append("这一页已经有我们的牌子了，不是空白模板：不用复制，直接填（duplicate_template 不写）。")
    now: Dict[str, str] = {}
    lines = [f"文档：{info.title or '（标题读不出）'}（文件 {plan.file_id}）", f"第 {plan.page} 页（共 {info.count} 页）"]
    if plan.duplicate:
        lines.append(f"先复制模板页，再填复制出来的那一页（复制出来的会是第 {plan.page + 1} 页）")
    for f in plan.fills:
        shape = page.get(f.shape)
        if shape is None:
            problems.append(f"第 {plan.page} 页上没有形状 {f.shape}（deck_page 能列出这一页的形状）。")
            continue
        if f.cell is None and shape.kind == "TABLE":
            problems.append(f"形状 {f.shape} 是表格：要写 cell（比如 r2c3）。")
            continue
        if f.cell is None and not shape.takes_text:
            problems.append(f"形状 {f.shape} 是{shape.kind}，不是文字框：不写。")
            continue
        if f.cell is not None and shape.kind != "TABLE":
            problems.append(f"形状 {f.shape} 是{shape.kind}，不是表格：不能写格子。")
            continue
        if f.cell is not None:                                  # (a table's cells came with the table: one call)
            r, c = f.cell
            if (r, c) not in shape.cells:
                problems.append(f"{f.where} 不在表里（这个表有 {max(k[0] for k in shape.cells) + 1} 行 {max(k[1] for k in shape.cells) + 1} 列）：不写。")
                continue
            if (r, c) in shape.merged:
                ar, ac = shape.merged[(r, c)]
                problems.append(f"{f.where} 是合并格的一部分：要写它左上角的那一格（r{ar + 1}c{ac + 1}），这一格不写。")
                continue
            cur = shape.cells[(r, c)]
        else:
            try:
                cur = read_text(conn, plan.page - 1, f.shape)
            except DeckConnector as e:
                problems.append(f"{f.where} 现在的字读不出（{e}）：不写。")
                continue
        now[f.key] = cur
        if not fillable(cur) and norm_text(cur) != f.text and not f.overwrite:
            problems.append(f"{f.where} 里已经有字：「{_show(cur)}」。要盖掉它，这一项写 overwrite: true（盖之前先问店主）；不然换一个空的框。")
        lines.append(f"{f.where}（现在：{'空着' if not norm_text(cur).strip() else '「' + _show(cur) + '」'}）→ 「{f.text}」")
    placed: Dict[int, Any] = {}
    for i, p in enumerate(plan.pics):
        shape = page.get(p.shape)
        if shape is None:
            problems.append(f"第 {plan.page} 页上没有形状 {p.shape}（图片要放进这一页上的图片框）。")
            continue
        if shape.kind not in ("PICTURE", "IMAGE") and not shape.takes_text:
            problems.append(f"形状 {p.shape} 是{shape.kind}：图片只放进图片框或空框。")
            continue
        if shape.kind in ("PICTURE", "IMAGE") and not p.overwrite:
            problems.append(f"形状 {p.shape} 已经是一张图：盖上去要写 overwrite: true（盖之前先问店主）。")
            continue
        if shape.takes_text and not fillable(shape.text):
            problems.append(f"形状 {p.shape} 里有字「{_show(shape.text)}」：不是空的图片框，图不盖在字上。")
            continue
        if shape.box is None or not shape.box[2] > 0 or not shape.box[3] > 0:
            problems.append(f"形状 {p.shape} 的框大小读不出（页面给的是 0：它的位置是从版式继承的）：图不放进这样的框，请店主自己在页面上放图。")
            continue
        if info.width and (shape.box[0] + shape.box[2] > info.width * 1.5 or shape.box[1] + shape.box[3] > (info.height or 0) * 1.5):
            problems.append(f"形状 {p.shape} 的位置（{shape.box}）超出了页面：单位对不上，不放图。")
            continue
        try:
            data, ext, size = picture_bytes(Path(settings.workspace), p.path)
        except DeckRefused as e:
            problems.append(str(e))
            continue
        box = fit_box(shape.box, size)
        placed[i] = (data, ext, size, box)
        lines.append(f"图片 {Path(p.path).name}（放进形状 {p.shape}：左 {box[0]:g}、上 {box[1]:g}、宽 {box[2]:g}、高 {box[3]:g} 磅）")
    lines.append("执行前请在页面上看一眼这一页：回「执行」就算你看过了")
    return Look(info, page, klass, now, problems, [safe(x) for x in lines], page_digest(page, now), placed)


def verify_pictures(settings, payload: dict) -> str:
    """A sentence when a picture of the proposal is gone or was changed since the preview, else ``""``."""
    for p in payload.get("pictures") or []:
        try:
            data = (Path(settings.workspace).resolve() / p["path"]).read_bytes()
        except OSError:
            return f"图片 {Path(p['path']).name} 不见了"
        if hashlib.sha256(data).hexdigest() != p.get("sha256"):
            return f"图片 {Path(p['path']).name} 在提议以后被改过"
    return ""


def preview(settings, payload: dict) -> dict:
    """``{"ok", "lines", "problems", "payload", "images", "retry"}`` of the plan against the deck as it is now (read-only)."""
    try:
        plan = Plan.of(payload)
        look = read_look(connector(settings, plan.file_id), settings, payload)
    except DeckConnector as e:
        return {"ok": False, "problems": [str(e)], "retry": str(e), "lines": [], "payload": {}, "images": []}      # (not the plan's fault: it waits)
    except DeckRefused as e:
        return {"ok": False, "problems": [str(e)], "retry": "", "lines": [], "payload": {}, "images": []}
    if look.problems:
        return {"ok": False, "problems": [safe(x) for x in look.problems], "retry": "", "lines": [], "payload": {}, "images": []}
    return {"ok": True, "lines": look.lines, "problems": [], "retry": "", "images": [p["path"] for p in payload.get("pictures") or []],
            "payload": {"title": look.info.title, "page_count": look.info.count, "page_digest": look.digest}}


# ── carrying the plan out (only from the operator's 「执行」) ─────────────────────────────────────────────────────

@dataclass
class Result:
    state: str                          # done | failed | unknown
    lines: List[str]
    note: str
    record: Dict[str, Any]
    result: str


def _signature(shape: Shape) -> tuple:
    return (shape.kind, tuple(round(v, 1) for v in shape.box) if shape.box else None, norm_text(shape.text),
            tuple(sorted((k, norm_text(v)) for k, v in shape.cells.items())))


def run_plan(settings, item: dict, say: Callable[[str], Any]) -> Result:
    """Read the deck again; page count or digest changed: write nothing.  Else duplicate the template when asked (the copy must
    be the page right after it and equal to it), then write the plan in order, each box read back; the first mismatch or
    error stops everything.  ``failed``: nothing was written.  ``unknown``: something may have been (what went is listed)."""
    payload, ref = item["payload"], f"{item['bundle']} 的 {item['n']}"
    plan = Plan.of(payload)
    went: List[str] = []
    todo = [f.where for f in plan.fills] + [f"图片 {Path(p.path).name}" for p in plan.pics]
    state = {"wrote": False, "page": plan.page}

    def failed(why: str, *more: str) -> Result:
        return Result("failed", [f"没有写，什么都没改：{why}", *more], f"没写，什么都没改：{why}", {"went": 0, "total": len(todo)}, "没写")

    def unknown(why: str) -> Result:
        left = todo[len(went):]
        lines = [f"结果不确定：{why}",
                 f"到页面上看一眼（第 {state['page']} 页）：已经写好并读回核对过的 {len(went)} 处" + ("：" + "、".join(went) if went else "") + "。",
                 ("停在这一处（写没写进去不确定）：" + left[0] + "；后面没写的：" + ("、".join(left[1:]) or "（没有了）")) if left
                 else "每一处都写完了，只是最后核对没通过。",
                 f"半填的页面由你看了定；程序不会再试，也别再提同样的事。看过了回「已处理 {ref}」。"]
        return Result("unknown", lines, f"结果不确定：做了 {len(went)} 处、共 {len(todo)} 处；不要再提同样的事，等运营看过页面",
                      {"went": len(went), "total": len(todo), "page": state["page"]}, f"结果不确定（做了 {len(went)}/{len(todo)} 处）")

    if not writes_on(settings):
        return failed(WRITES_OFF)
    try:
        conn = connector(settings, plan.file_id)
        look = read_look(conn, settings, payload)
        if look.problems:
            return failed("；".join(look.problems), "要写请让助手重新提议。")
        if look.info.count != payload.get("page_count") or look.digest != payload.get("page_digest"):
            return failed(CHANGED, *look.lines[:-1], "要写请让助手照现在的样子重新提议。")
    except (DeckConnector, DeckRefused) as e:
        return failed(f"{e}")
    idx = plan.page - 1
    shapes = {f.shape for f in plan.fills} | {p.shape for p in plan.pics}
    conn.allow = Allow(pages={idx}, shapes=set(shapes), duplicate_of=idx if plan.duplicate else None)
    try:
        if plan.duplicate:
            say("正在复制模板页…")
            state["wrote"] = True
            conn.write("slide_duplicate_slide", page_indexes=[idx])
            if read_info(conn).count != look.info.count + 1:
                raise Stop("复制以后页数不是多一页（别人也在改？）：多出来的页和它们的位置请你看一眼")
            before, copy = look.page, read_page(conn, idx + 1, [GROUP_CALLS], tables=True)
            again = read_page(conn, idx, [GROUP_CALLS], tables=True)
            if [(s.id, _signature(s)) for s in again.shapes] != [(s.id, _signature(s)) for s in before.shapes]:
                raise Stop("复制以后模板页变了（别人也在改？）：先看一眼")
            if [_signature(s) for s in copy.shapes] != [_signature(s) for s in before.shapes]:
                raise Stop(f"模板页后面的第 {plan.page + 1} 页和模板页不一样（也许不是刚复制出来的）：我没有往里写")
            mapping = {a.id: b.id for a, b in zip(before.shapes, copy.shapes)}
            state["page"] = plan.page + 1
            idx += 1
            conn.allow = Allow(pages={idx}, shapes={mapping[s] for s in shapes if s in mapping})
            plan.fills = [Fill(mapping.get(f.shape, f.shape), f.text, f.cell, f.overwrite) for f in plan.fills]
            plan.pics = [Pic(mapping.get(p.shape, p.shape), p.path, p.sha256, p.overwrite) for p in plan.pics]
            if any(f.shape not in mapping.values() for f in plan.fills) or any(p.shape not in mapping.values() for p in plan.pics):
                raise Stop("复制出来的页上找不到要填的形状")
        else:
            mapping = {}
        for i, f in enumerate(plan.fills, 1):
            say(f"正在写第 {i} 处（共 {len(todo)} 处）：{f.where} …")
            _write_fill(conn, idx, f, state)
            went.append(f.where)
        for j, p in enumerate(plan.pics, len(plan.fills) + 1):
            say(f"正在放第 {j} 处（共 {len(todo)} 处）：图片 {Path(p.path).name} …")
            _write_picture(conn, idx, p, look.pictures.get(j - len(plan.fills) - 1), state)
            went.append(f"图片 {Path(p.path).name}")
    except Stop as e:
        return unknown(str(e)) if state["wrote"] else failed(str(e))
    except (DeckConnector, DeckRefused) as e:
        return failed(f"{e}") if not state["wrote"] else unknown(f"做到这里出了错（{e}）：这一步写没写进去不知道")
    where = f"第 {state['page']} 页" + ("（复制出来的）" if plan.duplicate else "")
    return Result("done", [f"已填好 {where}：{len(went)} 处，每一处写完都读回核对过，和确认卡上的一样。", *[f"  {x}" for x in went],
                           "文字有没有超出框、版面好不好看，程序看不出：请到页面上看一眼。"],
                  f"已填好{where}，{len(went)} 处都读回核对过", {"went": len(went), "total": len(todo), "page": state["page"]}, "已填好，读回核对通过")


def _write_fill(conn: SlideConnector, idx: int, f: Fill, state: dict) -> None:
    cell = (f.cell[0], f.cell[1]) if f.cell else (None, None)
    raw, length = read_text_len(conn, idx, f.shape, *cell)
    if norm_text(raw) != f.text:
        if length is not None and length != utf16(raw):          # (the delete below counts in UTF-16: the two counts must agree)
            raise Stop(f"{f.where} 现在的字，服务说长 {length}，我数是 {utf16(raw)}：对不上，不敢删，没写这一处")
        service = f.text.replace("\n", PARAGRAPH)
        state["wrote"] = True
        if f.cell:
            conn.write("slide_set_cell_text", page_index=idx, shape_id=f.shape, row=f.cell[0], col=f.cell[1], text=service)
        else:
            conn.write("slide_insert_text", page_index=idx, shape_id=f.shape, index=0, text=service)
            old = body_of(raw)
            if old:
                conn.write("slide_delete_text", page_index=idx, shape_id=f.shape, index=utf16(service), count=utf16(old))
    back = norm_text(read_text(conn, idx, f.shape, *cell))
    if back != f.text:
        raise Stop(f"{f.where} 写进去以后读回来是「{_show(back, 120)}」，和要写的「{_show(f.text, 120)}」不一样：停下，后面的没写")


def _write_picture(conn: SlideConnector, idx: int, p: Pic, ready: Any, state: dict) -> None:
    """Upload the picture and put it over its box (at its own proportions), then look at the page: exactly one new picture, there."""
    if ready is None:
        raise Stop(f"图片 {Path(p.path).name} 的位置在预览时没算出来：没放")
    data, ext, _, box = ready
    before = read_page(conn, idx, [GROUP_CALLS])
    if before.get(p.shape) is None:
        raise Stop(f"图片框 {p.shape} 找不到了")
    state["wrote"] = True
    up = conn.write("upload_image", file_name=f"card-{p.sha256[:8]}.{ext}", image_base64=base64.b64encode(data).decode("ascii"))
    image_id = _first(up, "image_id", "imageID", "imageId", "id")
    if not isinstance(image_id, str) or not image_id:
        raise Stop("上传图片以后读不出图片编号：图没放")
    conn.write("slide_add_image", page_index=idx, image_id=image_id, x=box[0], y=box[1], w=box[2], h=box[3])
    after = read_page(conn, idx, [GROUP_CALLS])
    old_ids = {s.id for s in before.shapes}
    new = [s for s in after.shapes if s.id not in old_ids and s.kind in ("PICTURE", "IMAGE")]
    if len(new) != 1:
        raise Stop(f"放图以后页面上多出来的图片是 {len(new)} 张（应该是 1 张）：请到页面上看一眼")
    got = new[0].box
    if got is not None and (abs(got[0] + got[2] / 2 - (box[0] + box[2] / 2)) > 3 or abs(got[1] + got[3] / 2 - (box[1] + box[3] / 2)) > 3):
        raise Stop(f"放进去的图不在要放的位置上（读回来是 {got}）：请到页面上看一眼")
