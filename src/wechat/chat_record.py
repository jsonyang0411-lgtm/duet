"""A forwarded 「聊天记录」 (WeChat's merged forward, an appmsg of type 19) read out of its XML (2026-11-06).

Before, the bot saw only its title (「XX的聊天记录」).  A boss who pulls a creator into a group often forwards his chat
with her first (what she wants, what he agreed to), and her draft could only ask her again.  WeChat writes the
record's messages into the appmsg's ``<recorditem>``: the text of a ``<recordinfo>`` document whose ``<datalist>`` has
one ``<dataitem datatype="…">`` per message forwarded, with ``<sourcename>`` (who wrote it, as the forwarder saw that
person), ``<datadesc>`` (a text's words), ``<datatitle>`` (a link's, a file's title) and ``<dataitemsource>`` (that
person's ids, as far as WeChat writes them: ``fromusr``, ``realchatname`` or a ``hashusername``).  The appmsg's
``<des>`` repeats the first few lines (「名字: 话」) as a preview: read only when ``<recorditem>`` is not there or
cannot be read (``partial``).

``parse`` gives ``{"title", "count", "items": [{"name", "text", "ids"}], "partial"}``, or None (no record, nothing
readable: the message stays what it was, 「[聊天记录] <title>」).  src/edge/text.py makes it one line
(``record_line``); PRM hides the bosses' names in it where they never go to the Mac (src/prm/boss_groups.py
``record_msg``).  Never raises; reads at most RECORD_XML_MAX characters of XML.

``whole`` (读聊天, CLAUDE_RELAY_READ_CHATS, 2026-11-16: the Mac reads a chat on request, src/relay/peek.py) gives the
same record entry by entry, not cut into one line: who, when (``<sourcetime>``, as WeChat wrote it), what kind of
message, its words with their line breaks, and a 聊天记录 forwarded inside it as a record of its own
(``<recordxml>``), so an operator reads what the boss forwarded as he would on the phone.  A picture inside a record
is 「[图片]」 with its place in the record, ``pic`` (「3」, 「3.2」: the 2nd item of a record that is the 3rd item); the
Mac asks for that picture's file by it (2026-11-16, ``picture_item`` gives the item's own identifiers, and
src/wechat/record_pictures.py finds its file on this PC only when one of them proves it is that picture).
"""

from __future__ import annotations

import hashlib
import logging
import re
import time
import xml.etree.ElementTree as ET
from typing import Optional

from ..edge import profile_links

logger = logging.getLogger(__name__)

RECORD_APPMSG = "19"            # the appmsg <type> of a forwarded 聊天记录
NESTED = "17"                   # an item that is a 聊天记录 itself
LINK_ITEM = "5"                 # an item that is a link (a creator's profile link: ``_profile``)
RECORD_ITEMS = 50               # the items kept of one record (the first ones)
RECORD_XML_MAX = 400_000        # a longer <recorditem> is not parsed (its <des> preview is read)
TITLE_CHARS = 60
NAME_CHARS = 30
ITEM_CHARS = 300                # one item's words
ID_CHARS = 100
IDS_KEPT = 4
# what an item that is not text is told as (WeChat's favourite types; the others: 「[消息] <its title>」)
ITEM_LABELS = {"2": "图片", "3": "语音", "4": "视频", "5": "链接", "6": "位置", "7": "音乐", "8": "文件",
               "15": "视频", NESTED: "聊天记录"}
_TITLED = {"链接", "位置", "音乐", "聊天记录"}       # told with their title after the label
_LOGGED: set = set()                                # records whose trouble was logged (each once: they are read again)
LOGGED_KEEP = 500
# ``whole``: a record read for a person (读聊天), not squeezed into a draft's line.  Bounds that only guard against a
# runaway XML: WeChat forwards at most a few hundred messages at once, and a text message is far shorter.
WHOLE_ITEMS = 500               # the entries kept of one record (the first ones)
WHOLE_TEXT_CHARS = 5000         # one entry's words
WHOLE_NAME_CHARS = 60
WHOLE_DEPTH = 3                 # a 聊天记录 inside one inside one ... deeper than this: its title only
# an entry's kind, by WeChat's favourite types (the rest: "other")
ENTRY_KINDS = {"1": "text", "2": "image", "3": "voice", "4": "video", "5": "link", "6": "location", "7": "music",
               "8": "file", "15": "video", NESTED: "record"}
PICTURE = "2"                    # an item that is a picture
# ``pic``: an image entry's place, 1-based over the record's dataitems as they stand, a level a record deep
# (at most WHOLE_DEPTH levels, each at most WHOLE_ITEMS)
PIC_HANDLE = re.compile(r"^[1-9][0-9]{0,2}(?:\.[1-9][0-9]{0,2}){0,%d}$" % (WHOLE_DEPTH - 1))
# ``picture_item``: the identifiers WeChat writes of a picture item (each optional), its sizes (the first tag there),
# and the tags never handed on even as a shape (words, names, a face's URL)
PICTURE_IDS = ("dataid", "fullmd5", "head256md5", "thumbfullmd5", "thumbhead256md5")
FULL_SIZE_TAGS = ("datasize", "fullsize", "datafullsize")
THUMB_SIZE_TAGS = ("thumbsize", "thumbfullsize")
UNTOLD_TAGS = frozenset({"sourcename", "datadesc", "datatitle", "sourceheadurl", "datasrcname", "datasrctitle",
                         "dataitemsource", "recordxml", "link", "weburlitem", "locitem"})
FIELDS_KEPT = 40


def _clean(text, limit: int) -> str:
    """One line: each run of white space one space, at most ``limit`` characters."""
    return " ".join(str(text or "").split())[:limit]


def _text(node: Optional[ET.Element], path: str) -> str:
    if node is None:
        return ""
    return str(node.findtext(path, default="") or "").strip()


def _profile(item: ET.Element) -> Optional[dict]:
    """A link item that is a creator's profile link of 小红书 or 抖音 (src/edge/profile_links.py ``classify``: by its
    address in ``<link>`` or ``<weburlitem>``; its title ``<datatitle>``, else ``<weburlitem><title>``): the platform,
    the title, a 小红书 user id; None for any other item.  The address itself goes nowhere: a 小红书 short link has
    ``ref`` (``profile_links.remember_short``: a key of this process, its address kept in memory only, for the short-link
    resolver of PRM_LINK_RESOLVE, 2026-12-02)."""
    if str(item.get("datatype") or "").strip() != LINK_ITEM:
        return None
    url = _text(item, "link") or _text(item, "weburlitem/link") or _text(item, "weburlitem/url")
    title = _text(item, "datatitle") or _text(item, "weburlitem/title")
    profile = profile_links.classify(url, _clean(title, profile_links.TITLE_CHARS))
    if profile is not None and profile["short"] and profile["platform"] == profile_links.XHS:
        profile["ref"] = profile_links.remember_short(url)
    return profile


def _item_words(item: ET.Element) -> str:
    """What one forwarded message says: a text's words; 「[图片]」, 「[链接] 标题」, 「[文件：名字]」 …; 「[消息]」 for a
    message with nothing to tell.  A creator's profile link (``_profile``): 「[链接：小红书主页「<标题>」]」, never its
    address."""
    kind = str(item.get("datatype") or "").strip()
    profile = _profile(item)
    if profile is not None:
        return profile_links.line(profile)
    desc = _clean(_text(item, "datadesc"), ITEM_CHARS)
    title = _clean(_text(item, "datatitle"), ITEM_CHARS)
    if kind == "1":
        return desc or "[消息]"
    label = ITEM_LABELS.get(kind)
    if label == "文件":
        return f"[文件：{title}]" if title else "[文件]"
    if label in _TITLED:
        said = title or desc
        return f"[{label}] {said}" if said else f"[{label}]"
    if label:
        return f"[{label}]"
    said = title or desc
    return f"[消息] {said}" if said else "[消息]"


def _ids(item: ET.Element) -> list[str]:
    """The ids WeChat wrote of an item's person (``<dataitemsource>``'s children: a wxid, a hash of one), lower case,
    each once."""
    source = item.find("dataitemsource")
    found: list[str] = []
    for child in list(source) if source is not None else []:
        value = "".join(str(child.text or "").split()).lower()
        if 4 <= len(value) <= ID_CHARS and value not in found:
            found.append(value)
    return found[:IDS_KEPT]


def _recordinfo(appmsg: ET.Element) -> Optional[ET.Element]:
    """The ``<recordinfo>`` the appmsg's ``<recorditem>`` holds (its text is a document of its own), or None."""
    raw = str(appmsg.findtext("recorditem", default="") or "").strip()
    if not raw:
        inline = appmsg.find("recorditem/recordinfo")           # (written as XML, not as text)
        return inline
    if len(raw) > RECORD_XML_MAX:
        return None
    try:
        root = ET.fromstring(raw)
    except ET.ParseError:
        logger.debug("A forwarded 聊天记录's <recorditem> could not be parsed", exc_info=True)
        return None
    return root if root.tag == "recordinfo" else root.find(".//recordinfo")


def _preview(appmsg: ET.Element) -> list[dict]:
    """The items of the appmsg's ``<des>`` preview, 「名字: 话」 a line (a line without a name: the words only)."""
    return _preview_lines(str(appmsg.findtext("des", default="") or ""))


def _preview_lines(text: str) -> list[dict]:
    """``_preview`` of a text: a record's ``<des>``, or a nested record's ``<datadesc>`` (``whole``)."""
    items = []
    for line in str(text or "").splitlines():
        line = line.strip()
        if not line:
            continue
        name, words = "", line
        for mark in (": ", "：", ":"):
            if mark in line:
                head, tail = line.split(mark, 1)
                if head.strip() and len(head.strip()) <= NAME_CHARS:
                    name, words = head, tail
                break
        items.append({"name": _clean(name, NAME_CHARS), "text": _clean(words, ITEM_CHARS) or "[消息]", "ids": []})
    return items[:RECORD_ITEMS]


def _shape(appmsg: ET.Element) -> str:
    """What a record's XML looks like, for the log when it could not be read whole: the appmsg's tags and how long its
    ``<recorditem>`` is, the tag it starts with; never a name or a word of it."""
    raw = str(appmsg.findtext("recorditem", default="") or "").strip()
    start = raw[:raw.find(">") + 1] if raw.startswith("<") and 0 < raw.find(">") <= 40 else ""
    start = start if start and all(ch.isalnum() or ch in "<>/?=\"'._- " for ch in start) else ("text" if raw else "none")
    return (f"tags {','.join(sorted({child.tag for child in appmsg})) or '-'}; recorditem {len(raw)} chars, starts "
            f"{start}; inline recordinfo {appmsg.find('recorditem/recordinfo') is not None}")


def _log_once(appmsg: ET.Element, said: str) -> None:
    """One INFO line for a record that could not be read whole (``_shape``: no name, no word of it), once per record
    (the same rows are read again at each poll)."""
    raw = str(appmsg.findtext("recorditem", default="") or "")
    key = hashlib.md5(f"{len(raw)}|{raw[:200]}|{appmsg.findtext('des', default='')}".encode("utf-8")).hexdigest()
    if key in _LOGGED:
        return
    if len(_LOGGED) >= LOGGED_KEEP:
        _LOGGED.clear()
    _LOGGED.add(key)
    logger.info("A forwarded 聊天记录 could not be read whole (%s): %s", _shape(appmsg), said)


def _parsed_item(node: ET.Element) -> dict:
    """One item of ``parse``: ``{"name", "text", "ids"}``, and ``"profile"`` (``_profile``: platform, title, a 小红书 user
    id) only for a creator's profile link: every other item as before."""
    item = {"name": _clean(_text(node, "sourcename"), NAME_CHARS), "text": _item_words(node), "ids": _ids(node)}
    profile = _profile(node)
    if profile is not None:
        item["profile"] = profile
    return item


def parse(appmsg: Optional[ET.Element]) -> Optional[dict]:
    """A forwarded 聊天记录's contents from its ``<appmsg>`` (of type RECORD_APPMSG): ``{"title", "count", "items":
    [{"name", "text", "ids"}], "partial"}`` (``count``: how many messages it holds, ``items`` the first RECORD_ITEMS;
    ``partial``: only the ``<des>`` preview was readable; an item that is a creator's profile link also has
    ``profile``).  None for another appmsg, or a record with nothing readable.  Never raises."""
    try:
        if appmsg is None or _text(appmsg, "type") != RECORD_APPMSG:
            return None
        info = _recordinfo(appmsg)
        title = _clean(_text(info, "title") or _text(appmsg, "title"), TITLE_CHARS)
        if info is not None:
            data = info.find("datalist")
            nodes = [n for n in (list(data) if data is not None else []) if n.tag == "dataitem"]
            items = [_parsed_item(n) for n in nodes[:RECORD_ITEMS]]
            try:
                count = int(str(data.get("count") or "").strip()) if data is not None else 0
            except ValueError:
                count = 0
            if items:
                return {"title": title, "count": max(count, len(nodes)), "items": items, "partial": False}
        items = _preview(appmsg)
        _log_once(appmsg, f"its preview gives {len(items)} line(s)" if items else "only its title is told")
        if items:
            return {"title": title, "count": len(items), "items": items, "partial": True}
        return None
    except Exception:
        logger.debug("A forwarded 聊天记录 could not be read", exc_info=True)
        return None


# ── 读聊天: a record read whole (src/relay/peek.py) ────────────────────────────────────────────────────────────────

def _whole_text(text) -> str:
    """A text entry's words as written: each line's runs of white space one space, its line breaks kept (blank lines at
    either end dropped), at most WHOLE_TEXT_CHARS (cut with 「…」)."""
    lines = [" ".join(line.split()) for line in str(text or "").splitlines()]
    while lines and not lines[0]:
        lines.pop(0)
    while lines and not lines[-1]:
        lines.pop()
    said = "\n".join(lines)
    return said if len(said) <= WHOLE_TEXT_CHARS else said[:WHOLE_TEXT_CHARS - 1].rstrip() + "…"


def _entry_at(item: ET.Element) -> str:
    """When the forwarded message was written, as the record says: its ``<sourcetime>`` as WeChat wrote it
    (「2026-11-6 10:20」), else its ``<srcMsgCreateTime>`` (seconds) in this PC's time; "" when it has neither."""
    said = _clean(_text(item, "sourcetime"), 40)
    if said:
        return said
    try:
        stamp = int(_text(item, "srcMsgCreateTime") or 0)
    except ValueError:
        stamp = 0
    if stamp > 1e11:                                     # (milliseconds)
        stamp //= 1000
    return time.strftime("%Y-%m-%d %H:%M", time.localtime(stamp)) if stamp > 0 else ""


def _entry(item: ET.Element, depth: int, place: str = "") -> dict:
    """One forwarded message of a record read whole: ``{"who", "at", "kind", "text"}`` (``kind``: ENTRY_KINDS, else
    "other"; a text's words whole, any other kind its short line, 「[图片]」 …), for a picture its ``pic`` (``place``:
    「3」, 「3.2」) and, for a 聊天记录 inside it, ``record`` (``whole``'s shape) when its contents can be read."""
    kind = ENTRY_KINDS.get(str(item.get("datatype") or "").strip(), "other")
    text = (_whole_text(_text(item, "datadesc")) or "[消息]") if kind == "text" else _item_words(item)
    entry = {"who": _clean(_text(item, "sourcename"), WHOLE_NAME_CHARS), "at": _entry_at(item), "kind": kind,
             "text": text}
    if kind == "image" and place:
        entry["pic"] = place
    if kind == "record":
        nested = _nested(item, depth + 1, place)
        if nested is not None:
            entry["record"] = nested
    return entry


def _dataitems(info: Optional[ET.Element]) -> list:
    """A ``<recordinfo>``'s ``<dataitem>`` nodes, in order."""
    data = info.find("datalist") if info is not None else None
    return [n for n in (list(data) if data is not None else []) if n.tag == "dataitem"]


def _whole_of(info: ET.Element, depth: int, title: str, place: str = "") -> Optional[dict]:
    """The entries of a ``<recordinfo>`` (``whole``), None when it has none; ``place``: the record's own place in
    the record around it ("" at the top), before each entry's number in its ``pic``."""
    data = info.find("datalist")
    nodes = _dataitems(info)
    entries = [_entry(n, depth, f"{place}.{number}" if place else str(number))
               for number, n in enumerate(nodes[:WHOLE_ITEMS], 1)]
    if not entries:
        return None
    try:
        count = int(str(data.get("count") or "").strip()) if data is not None else 0
    except ValueError:
        count = 0
    return {"title": _clean(_text(info, "title") or title, TITLE_CHARS), "count": max(count, len(nodes)),
            "partial": False, "entries": entries}


def _from_preview(items: list[dict], title: str) -> Optional[dict]:
    """``whole``'s shape of a preview's lines (only the first few messages, ``partial``)."""
    if not items:
        return None
    return {"title": title, "count": len(items), "partial": True,
            "entries": [{"who": i["name"], "at": "", "kind": "text", "text": i["text"]} for i in items]}


def _nested_info(item: ET.Element) -> Optional[ET.Element]:
    """The ``<recordinfo>`` of a 聊天记录 forwarded inside a record (WeChat writes it in the item's ``<recordxml>``, as
    XML or as text), or None."""
    info = item.find("recordxml/recordinfo")
    if info is None:
        raw = str(item.findtext("recordxml", default="") or "").strip()
        if raw and len(raw) <= RECORD_XML_MAX:
            try:
                root = ET.fromstring(raw)
                info = root if root.tag == "recordinfo" else root.find(".//recordinfo")
            except ET.ParseError:
                info = None
    return info


def _nested(item: ET.Element, depth: int, place: str = "") -> Optional[dict]:
    """A 聊天记录 forwarded inside a record: its own ``<recordinfo>`` (``_nested_info``), else the lines of its
    ``<datadesc>`` preview (no ``pic`` in them); None deeper than WHOLE_DEPTH or with nothing in it."""
    if depth > WHOLE_DEPTH:
        return None
    title = _clean(_text(item, "datatitle"), TITLE_CHARS)
    info = _nested_info(item)
    found = _whole_of(info, depth, title, place) if info is not None else None
    return found or _from_preview(_preview_lines(_text(item, "datadesc")), title)


def whole(appmsg: Optional[ET.Element]) -> Optional[dict]:
    """A forwarded 聊天记录 entry by entry, for a person to read (读聊天): ``{"title", "count", "partial", "entries":
    [{"who", "at", "kind", "text", "record"?}]}``.  Unlike ``parse`` nothing is squeezed: a text keeps its line breaks
    and up to WHOLE_TEXT_CHARS, up to WHOLE_ITEMS entries are kept (``count`` says how many it holds), and a record
    inside it is an entry with its own ``record`` (up to WHOLE_DEPTH deep).  A picture in it is 「[图片]」 with its
    ``pic`` (its place: 「3」, 「3.2」 a record deep; ``picture_item`` reads it back).  Only the
    ``<des>`` preview readable: those lines, ``partial`` (logged once as ``parse`` does).  None for another appmsg or
    a record with nothing readable.  Never raises."""
    try:
        if appmsg is None or _text(appmsg, "type") != RECORD_APPMSG:
            return None
        info = _recordinfo(appmsg)
        title = _clean(_text(info, "title") or _text(appmsg, "title"), TITLE_CHARS)
        found = _whole_of(info, 1, title) if info is not None else None
        if found is not None:
            return found
        items = _preview(appmsg)
        _log_once(appmsg, f"its preview gives {len(items)} line(s)" if items else "only its title is told")
        return _from_preview(items, title)
    except Exception:
        logger.debug("A forwarded 聊天记录 could not be read whole", exc_info=True)
        return None


# ── 读聊天: one picture of a record, by its ``pic`` (src/wechat/record_pictures.py finds its file) ──────────────────

def _number(text) -> int:
    """A size WeChat wrote, as a whole number of bytes; 0 when it is none."""
    raw = str(text or "").strip()
    return int(raw) if raw.isascii() and raw.isdigit() and len(raw) <= 15 else 0


def _dataid(item: ET.Element) -> str:
    """An item's ``dataid`` (an attribute, or a tag of its own), lower case, "" when it has none."""
    value = str(item.get("dataid") or "").strip() or _text(item, "dataid")
    return "".join(value.split()).lower()[:ID_CHARS]


def _all_dataids(info: Optional[ET.Element], depth: int = 1) -> list:
    """The ``dataid`` of every item of a record, a record inside it too (as deep as ``whole`` reads)."""
    found = []
    for node in _dataitems(info)[:WHOLE_ITEMS]:
        found.append(_dataid(node))
        if str(node.get("datatype") or "").strip() == NESTED and depth < WHOLE_DEPTH:
            found += _all_dataids(_nested_info(node), depth + 1)
    return found


def _picture_ids(item: ET.Element, dataids: Optional[list] = None) -> dict:
    """``picture_item``'s answer for one picture ``<dataitem>``; ``dataids``: the record's (a ``dataid`` another item
    has too is no proof of this picture: left out of ``ids``, ``dataid_shared``)."""
    ids = {}
    for name in PICTURE_IDS:
        value = str(item.get(name) or "").strip() or _text(item, name)
        if value:
            ids[name] = "".join(value.split()).lower()[:ID_CHARS]
    shared = bool(ids.get("dataid")) and (dataids or []).count(ids.get("dataid")) > 1
    if shared:
        del ids["dataid"]
    sizes = {}
    for key, tags in (("datasize", FULL_SIZE_TAGS), ("thumbsize", THUMB_SIZE_TAGS)):
        sizes[key] = next((n for n in (_number(_text(item, tag)) for tag in tags) if n), 0)
    stamp = _number(_text(item, "srcMsgCreateTime"))
    stamp = stamp // 1000 if stamp > 1e11 else stamp                       # (milliseconds)
    fields = {}
    for name, value in item.attrib.items():
        fields["@" + str(name)] = str(value or "").strip()
    for child in item:
        tag = str(child.tag or "")
        if tag in UNTOLD_TAGS or tag in fields:
            continue
        fields[tag] = (f"<{len(child)}>" if len(child) else str(child.text or "").strip())
    return {"ids": ids, "datasize": sizes["datasize"], "thumbsize": sizes["thumbsize"], "at": stamp,
            "fields": dict(list(fields.items())[:FIELDS_KEPT]), "dataid_shared": shared}


def picture_item(appmsg: Optional[ET.Element], place: str) -> Optional[dict]:
    """The picture item at ``place`` (``whole``'s ``pic``: 「3」, 「3.2」) of a forwarded 聊天记录's ``<appmsg>``::

        {"ids": {"dataid" | "fullmd5" | "head256md5" | "thumbfullmd5" | "thumbhead256md5": value (lower case)},
         "datasize": bytes or 0, "thumbsize": bytes or 0, "at": its own srcMsgCreateTime (seconds) or 0,
         "fields": {"@attribute" | tag: its value as written ("<n>" for a tag holding n others)},
         "dataid_shared": bool}

    (``ids`` only the ones it has, and not its ``dataid`` when another item of the record has the same one:
    ``dataid_shared``, an id that is not this picture's own proves nothing; ``fields``: what the item has, for
    record_pictures' shapes, never its words, names or a face's URL: UNTOLD_TAGS).  Counted as ``whole`` counts:
    1-based over the dataitems as they stand, within the WHOLE_ITEMS kept, a record inside one through its
    ``<recordxml>``, at most WHOLE_DEPTH levels.  None for a place that is malformed, out of range, or not a picture
    (datatype PICTURE), and for another appmsg.  Never raises."""
    try:
        place = str(place or "").strip()
        if appmsg is None or _text(appmsg, "type") != RECORD_APPMSG or not PIC_HANDLE.match(place):
            return None
        info = _recordinfo(appmsg)
        dataids = _all_dataids(info)
        steps = [int(step) for step in place.split(".")]
        node = None
        for level, number in enumerate(steps, 1):
            nodes = _dataitems(info)
            if not 1 <= number <= min(len(nodes), WHOLE_ITEMS):
                return None
            node = nodes[number - 1]
            if level < len(steps):
                if str(node.get("datatype") or "").strip() != NESTED:
                    return None
                info = _nested_info(node)
        if node is None or str(node.get("datatype") or "").strip() != PICTURE:
            return None
        return _picture_ids(node, dataids)
    except Exception:
        logger.debug("A picture of a forwarded 聊天记录 could not be read", exc_info=True)
        return None


CONTEXT_VALUES_MAX = 60              # ``record_context``'s ``ids``: at most this many values …
CONTEXT_VALUE_CHARS = 400            # … each at most this long (record_pictures only hashes them, never tells one)


def _leaves(node: Optional[ET.Element], prefix: str, out: dict, skip=frozenset()) -> None:
    """``out[prefix + tag]`` (``prefix + "@" + attribute``) = the value of each attribute and childless child of
    ``node`` written with a value (the first of a tag), at most CONTEXT_VALUES_MAX in ``out``."""
    if node is None:
        return
    pairs = [("@" + str(name), value) for name, value in node.attrib.items()]
    pairs += [(str(child.tag or ""), child.text) for child in node if not len(child) and child.tag not in skip]
    for name, value in pairs:
        value = str(value or "").strip()
        if value and name and prefix + name not in out and len(out) < CONTEXT_VALUES_MAX:
            out[prefix + name] = value[:CONTEXT_VALUE_CHARS]


def record_context(appmsg: Optional[ET.Element], place: str) -> Optional[dict]:
    """读聊天 (2026-11-26, src/wechat/record_pictures.py's layout facts and rule): the level of a forwarded 聊天记录 that
    the picture at ``place`` (``picture_item``'s) is in::

        {"pictures": [picture_item's answer of each picture item of that level, in order],
         "index": this picture's place among them (0-based),
         "positions": each picture's place among that level's dataitems (0-based), "items": how many dataitems it has,
         "ids": {"appmsg.<tag>" | "rec.<tag>" | "holder.<tag>": value}}

    ``ids``: the record's own values, for record_pictures to test whether a folder's name is derived from one (only
    hashed there, never told): the appmsg's (its ``<recorditem>`` and ``<des>`` aside), the level's ``<recordinfo>``'s
    (its ``<datalist>`` aside) and, a record deep, the item holding that level's (``holder``).  Counted as
    ``picture_item`` counts; None where it gives None.  Never raises."""
    try:
        place = str(place or "").strip()
        if picture_item(appmsg, place) is None:
            return None
        info = _recordinfo(appmsg)
        ids: dict = {}
        _leaves(appmsg, "appmsg.", ids, skip=frozenset({"recorditem", "des"}))
        holder = None
        steps = [int(step) for step in place.split(".")]
        for number in steps[:-1]:
            holder = _dataitems(info)[number - 1]
            info = _nested_info(holder)
        _leaves(info, "rec.", ids, skip=frozenset({"datalist"}))
        _leaves(holder, "holder.", ids, skip=UNTOLD_TAGS)
        nodes = _dataitems(info)[:WHOLE_ITEMS]
        dataids = _all_dataids(_recordinfo(appmsg))
        positions = [n for n, node in enumerate(nodes) if str(node.get("datatype") or "").strip() == PICTURE]
        return {"pictures": [_picture_ids(nodes[n], dataids) for n in positions],
                "index": positions.index(steps[-1] - 1), "positions": positions, "items": len(nodes), "ids": ids}
    except Exception:
        logger.debug("The level of a picture of a forwarded 聊天记录 could not be read", exc_info=True)
        return None
