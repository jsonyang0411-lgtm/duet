#!/usr/bin/env python3
"""Where does a courier card a creator shares carry its waybill: in its XML, or only on its picture?  One run on the
production PC settles it for PRM_CARD_WAYBILL (卡片上的运单号, src/prm/card_waybill.py).

On 2026-11-26 a creator shared a courier's mini program card (WeChat appmsg 33, 「您的好友分享了一条快递信息」, 顺丰速运+): the
bot saw nothing of it but its title and WeChat's fallback address, and the draft asked her for the waybill again.  The
number is printed on the card's picture; whether its XML has it too, and where WeChat 4 keeps the card's picture, was
never seen.  This probe looks at the newest app messages of kinds 33 / 36 (mini programs) and 4 / 5 (links) in the
account's chats of the last few days and prints, per card, SHAPES only: its kind, the kind of chat, how old it is, the tag
names of its XML (``<appmsg>``'s children, ``<weappinfo>``'s, ``<appattach>``'s thumbnail tags), which fields hold a
token shaped like a waybill (field names, the token masked: its first 2 and last 4 characters), other long numbers of the
XML (field names, shapes), how many names its ``packed_info_data`` gives, which files of the chat's own attach folders
those names (and the thumbnail md5s of its XML) name (suffixes, sizes), the files of WeChat's cache named by its local id
and time, the files of the chat written near it, whether one decodes, and whether Windows' recognizer finds a waybill on
it (masked).  At the end: how many cards had a number in the XML, only on the picture, nowhere.

It imports only what the bot's code had on 2026-11-26 (commit c0376f6), so it can be sent to the PC alone before the
feature: its rules of a waybill are a copy of src/prm/card_waybill.py's (tests/test_prm_card_waybill.py keeps them in
step).

Run it on the Windows PC from the project folder (WeChat logged in; the bot may keep running: the database is only read,
as tools/record_picture_probe.py reads it; no picture key is searched for in WeChat's memory, nothing is written to the
bot's data folder), best after a creator shared such a card and the card was opened once on the PC:

    python -X utf8 tools\\miniapp_probe.py                        # the newest cards of the last 3 days
    python -X utf8 tools\\miniapp_probe.py --days 7 --cards 40 --chat-kind group
    python -X utf8 tools\\miniapp_probe.py --bot-dir D:\\webot\\dist     # where webot.exe, .env and data\\ are
    python -X utf8 tools\\miniapp_probe.py --no-ocr                # without Windows.Media.Ocr

It finds the bot's folder as tools/record_picture_probe.py does: ``dist\\`` beside the project when ``dist\\webot.exe``
is there, else the project folder (``--bot-dir`` wins), and reads that folder's ``.env`` and
``data\\wechat_image_keys.json``.  Send the whole output back: it holds no name, id, word, path or full number.  Exit code
0 when it ran (also when no card was found), 2 when the bot's data cannot be read.
"""

from __future__ import annotations

import argparse
import hashlib
import os
import re
import sys
import tempfile
import time
import unicodedata
import xml.etree.ElementTree as ET
from pathlib import Path
from typing import Callable, Optional
from urllib.parse import unquote

ROOT = Path(__file__).resolve().parent.parent
KINDS = ("private", "group", "all")
CARD_KINDS = ("33", "36", "4", "5")
KIND_WORDS = {"33": "mini program", "36": "mini program", "4": "link", "5": "link"}
DAYS_DEFAULT = 3
CARDS_DEFAULT = 20
CHATS_DEFAULT = 40
NEAR_SEC = 120                       # files of the chat written this close to the card are counted
SCAN_FILES_MAX = 20000               # files looked at for one card
MONTHS_AROUND = 1
PICTURE_MAX_BYTES = 20 * 1024 * 1024
LISTED_MAX = 6                       # a list of fields / files / sizes said at most this long
WAERR = "mp.weixin.qq.com/mp/waerrpage"
LITERAL_FOLDERS = frozenset({"Img", "Rec", "F", "V", "Thumb", "Image", "Video", "File", "Message", "cache"})
SKIP_TAGS = frozenset({"recorditem", "refermsg"})

# ── a copy of src/prm/card_waybill.py's rules (tests/test_prm_card_waybill.py keeps them in step) ──────────────────
COURIER_WORDS = ("快递", "运单", "物流", "包裹", "寄件", "取件", "揽收", "派送", "派件", "顺丰", "中通", "圆通", "韵达",
                 "申通", "极兔", "京东物流", "京东快递", "德邦", "邮政", "EMS", "菜鸟", "丰巢", "驿站", "速运", "速递",
                 "快运", "裹裹")
COURIER_FIELDS = ("des", "sourcedisplayname", "weappinfo/appname", "weappinfo/nickname", "appname")
APP_PATHS = ("sourcedisplayname", "weappinfo/appname", "weappinfo/nickname", "appname")
_PREFIXED = re.compile(r"(?<![0-9A-Za-z])(?:SF\d{12,15}|JD(?:V[A-Za-z]?|X)?\d{10,15}|YT\d{10,15})(?![0-9A-Za-z])",
                       re.IGNORECASE)
_KNOWN = re.compile(r"^(?:SF|JD|YT)")
_SHAPE = re.compile(r"^(?:SF\d{12,15}|JD(?:V[A-Z]?|X)?\d{10,15}|YT\d{10,15})$")
_OTHER = re.compile(r"^(?:[A-Z]{2,4}\d{9,16}|\d{12,15})$")
_PHONE = re.compile(r"^[A-Z]{0,4}(?:86)?1[3-9]\d{9}$")
_RETURN_WAYBILL = re.compile(r"^[A-Za-z0-9]{8,30}$")
_LABEL = re.compile(
    r"(?:(?:运|快递|物流|面)单(?:编号|号码|号)?|(?:快递|物流)(?:编号|号码|号)|(?<![\u4e00-\u9fff])单号"
    r"|(?<![A-Za-z])(?:waybill|tracking)(?:[ _]?(?:no|number|num))?(?![A-Za-z]))"
    r"[\s:：#＃=＝/|｜]*(?:(?:是|为)[\s:：]*)?(?:[（(][^（）()]{1,8}[）)][\s:：]*)?"
    r"(?P<v>[A-Za-z0-9](?:[ \-]?[A-Za-z0-9]){7,40})", re.IGNORECASE)
_URL_PARAM = re.compile(r"(?:^|[?&;#/])([A-Za-z_][\w\-]{0,40})=([^&#;\s\"']{1,80})")
_JSON_PARAM = re.compile(r"[\"']([A-Za-z_][\w\-]{0,40})[\"']\s*:\s*[\"']?([^\"'&,;}\]\s]{1,80})")
PARAM_NAMES = frozenset({
    "waybill", "waybillno", "waybillnum", "waybillnumber", "waybillcode", "waybillid", "waybillnos", "mailno", "mailnum",
    "mailnos", "billno", "billnum", "billcode", "expressno", "expressnum", "expressnumber", "expresscode", "expno",
    "trackingno", "trackingnum", "trackingnumber", "trackingcode", "trackno", "tracknum", "logisticsno", "logisticno",
    "logisticsnum", "logisticscode", "kdno", "kddh", "ydh", "yundanhao", "yundan", "postid", "wbno", "sfno", "shipno",
    "shipmentno", "deliveryno", "deliverynum", "consignmentno", "nu"})
PARAM_ENDS = ("waybill", "waybillno", "waybillnum", "waybillnumber", "waybillcode", "mailno", "billno", "expressno",
              "expressnumber", "trackingno", "trackingnumber", "logisticsno")
GENERIC_PARAMS = frozenset({"no", "num", "number", "lid"})
_LONG = re.compile(r"(?<![0-9A-Za-z])[A-Za-z]{0,4}\d{10,}(?![0-9])")     # any long number (for the report only)
_HEX_BLOB = re.compile(r"^[0-9a-fA-F]{24,}$")
_IDENT = re.compile(r"^[A-Za-z_][A-Za-z0-9_]{0,24}$")


def number(value) -> str:
    """``value`` as jst.return_order takes a waybill (NFKC, spaces and dashes out, upper case, 8–30 letters or digits)
    when that has a courier's shape and is no mobile number, else "" (card_waybill ``number``)."""
    if isinstance(value, bool) or not isinstance(value, (str, int)):
        return ""
    text = re.sub(r"[\s\-－—–]", "", unicodedata.normalize("NFKC", str(value))).upper()
    if not _RETURN_WAYBILL.match(text) or _PHONE.match(text):
        return ""
    return text if (_SHAPE if _KNOWN.match(text) else _OTHER).match(text) else ""


def param_like(name: str, courier_card: bool = False) -> bool:
    key = re.sub(r"[_\-]", "", str(name or "")).lower()
    if key in GENERIC_PARAMS:
        return bool(courier_card)
    return key in PARAM_NAMES or key.endswith(PARAM_ENDS)


def tokens(text, *, params: bool = True, courier_card: bool = False) -> list:
    """``[(how, waybill)]`` in one text, in order of their place, each waybill once: how "prefix", "label" or
    "param <name>" (card_waybill ``waybills``' rules, which give the waybills alone)."""
    raw = unicodedata.normalize("NFKC", str(text or ""))
    decoded = unicodedata.normalize("NFKC", unquote(raw)) if "%" in raw else ""
    found: list = []
    for part in (raw, decoded):
        if not part:
            continue
        hits = [(m.start(), "prefix", number(m.group(0))) for m in _PREFIXED.finditer(part)]
        for m in _LABEL.finditer(part):
            value = m.group("v")
            hits.append((m.start("v"), "label", number(value) or number(re.split(r"[ \-]", value)[0])))
        if params:
            for pattern in (_URL_PARAM, _JSON_PARAM):
                hits += [(m.start(2), "param " + (m.group(1) if _IDENT.match(m.group(1)) else "?"),
                          number(unquote(m.group(2)))) for m in pattern.finditer(part)
                         if param_like(m.group(1), courier_card)]
        for _, how, got in sorted(hits, key=lambda h: h[0]):
            if got and got not in [n for _, n in found]:
                found.append((how, got))
    return found


def waybills(text, *, params: bool = True, courier_card: bool = False) -> list:
    """The waybills of one text (card_waybill ``waybills``)."""
    return [got for _, got in tokens(text, params=params, courier_card=courier_card)]


# ── the bot's folder and database (as tools/record_picture_probe.py opens them) ──────────────────────────────────

def bot_dir_of(root: Path = ROOT, given: str = "") -> Path:
    """The bot's folder (its .env and data\\): ``given``, else ``dist`` beside the project when webot.exe is there,
    else the project folder."""
    if given:
        return Path(given).expanduser()
    dist = root / "dist"
    return dist if (dist / "webot.exe").is_file() else root


class Stop(Exception):
    """The bot's data cannot be read: what is printed (exit code 2)."""


def open_backend(bot_dir: Path):
    """The bot's WCDB backend over WeChat's database, read-only, its picture keys never searched for nor saved, its
    decoded pictures kept in a folder of its own: ``(backend, keys file exists)``.  Windows only; Stop when the bot's
    settings or WeChat's database cannot be read."""
    if not bot_dir.is_dir():
        raise Stop("FAIL the bot's folder is not there (--bot-dir)")
    env = bot_dir / ".env"
    if env.is_file():
        os.environ["WEBOT_ENV_FILE"] = str(env)
    os.chdir(bot_dir)                                  # data\ is relative to the bot's folder, as for the bot
    sys.path.insert(0, str(ROOT))
    try:
        from src.config import load_config
        from src.wechat import image_key, media
        from src.wechat.wcdb_backend import WcdbBackend
        from src.wechat.wcdb_client import WcdbNativeClient
        config = load_config()
    except Exception as e:                                # noqa: BLE001 - the reason is the answer
        raise Stop(f"FAIL the bot's code or its .env cannot be loaded ({type(e).__name__}): run it from the project "
                   "folder on the bot's PC") from None

    class ReadOnlyKeys(image_key.ImageKeys):
        def _save(self, data: dict) -> None:           # (the bot's key file is read, never written)
            return None

    image_key._keys = ReadOnlyKeys(scan=lambda block: None)
    media.CACHE_DIR = Path(tempfile.mkdtemp(prefix="miniapp-probe-"))
    try:
        backend = WcdbBackend(bot_display_name=config.bot_display_name, groups=["*"], poll_sec=0, config=config)
        client = WcdbNativeClient()
        client.init()
        client.open()
    except Exception as e:                                # noqa: BLE001 - the reason is the answer
        raise Stop(f"FAIL WeChat's database cannot be opened ({type(e).__name__}): WeChat logged in on this PC? "
                   "WECHAT_DATA_DIR in the bot's .env right?") from None
    backend._client = client
    return backend, image_key.KEYS_FILE.is_file()


# ── what is looked at ───────────────────────────────────────────────────────────────────────────────────────────

def parse(row: dict):
    """``(root, appmsg)`` of a row's XML (zstd unpacked, a group line's ``<sender>:`` before it skipped), or (None,
    None)."""
    from src.wechat import wcdb_backend as W

    content = str(row.get("message_content", row.get("content", "")) or "")
    xml_text = W._extract_xml_document(W._decompress_zstd_hex(content) or content)
    if not xml_text:
        return None, None
    try:
        root = ET.fromstring(xml_text)
    except ET.ParseError:
        return None, None
    return root, (root if root.tag == "appmsg" else root.find("appmsg"))


def kind_of(appmsg) -> str:
    return str(appmsg.findtext("type") or "").strip() if appmsg is not None else ""


def leaves(node, prefix: str = ""):
    """``(path, text)`` of every element below ``node`` with text of its own and of every attribute (``path@name``); a
    record's items and a quoted line are not entered."""
    for child in node:
        tag = child.tag if isinstance(child.tag, str) else ""
        if not tag or tag in SKIP_TAGS:
            continue
        path = prefix + tag
        for name, value in child.attrib.items():
            if str(value or "").strip():
                yield f"{path}@{name}", str(value).strip()
        if (child.text or "").strip():
            yield path, child.text.strip()
        yield from leaves(child, path + "/")


def collect(backend, kind: str, chats_max: int, cards_max: int, days: float, now: float) -> Optional[list]:
    """The newest ``cards_max`` link and mini program cards of the last ``days`` in the newest ``chats_max`` chats of
    ``kind``: ``[{"chat", "kind", "at", "row", "root", "appmsg", "type"}]``, newest first; None when the chats cannot be
    listed."""
    from src.wechat import wcdb_backend as W

    chats = backend.recent_chats(limit=0)
    if chats is None:
        return None
    since = now - days * 86400
    found = []
    for chat in [c for c in chats if kind == "all" or c.get("kind") == kind][:chats_max]:
        def keep(row) -> bool:
            if W._message_local_type(row) != 49 or W._row_time(row) < since:
                return False
            root, appmsg = parse(row)
            return kind_of(appmsg) in CARD_KINDS

        read = backend._peek_rows(chat["chat"], keep, cards_max)
        for row in (read or ((), False))[0]:
            root, appmsg = parse(row)
            found.append({"chat": chat["chat"], "kind": chat.get("kind") or "private", "at": float(W._row_time(row)),
                          "row": row, "root": root, "appmsg": appmsg, "type": kind_of(appmsg)})
    found.sort(key=lambda c: -c["at"])
    return found[:cards_max]


def months_of(at: float, now: float) -> set:
    out = set()
    for when in (at, now):
        t = time.localtime(when)
        index = t.tm_year * 12 + t.tm_mon - 1
        for step in range(-MONTHS_AROUND, MONTHS_AROUND + 1):
            year, month = divmod(index + step, 12)
            out.add(f"{year:04d}-{month + 1:02d}")
    return out


def shape(text) -> str:
    """What a name looks like, never the name: ``#n`` a number of up to 4 digits, ``d<n>`` more digits, ``h<n>`` hex,
    ``x<n>`` anything else."""
    text = str(text or "")
    if not text:
        return "e"
    if text.isascii() and text.isdigit():
        return f"#{text}" if len(text) <= 4 else f"d{len(text)}"
    if re.fullmatch(r"[0-9a-fA-F]+", text):
        return f"h{len(text)}"
    return f"x{len(text)}"


def folder_shape(rel: Path, at: float) -> str:
    """A folder below a chat's attach folder as a shape: a month as ``m0`` / ``m+1`` (from the card's month), the
    literal LITERAL_FOLDERS as they are, anything else ``shape``."""
    t = time.localtime(at)
    here = t.tm_year * 12 + t.tm_mon
    parts = []
    for part in rel.parts:
        m = re.match(r"^(\d{4})-(\d{2})$", part)
        if m:
            step = int(m.group(1)) * 12 + int(m.group(2)) - here
            parts.append(f"m{step:+d}" if step else "m0")
        else:
            parts.append(part if part in LITERAL_FOLDERS else shape(part))
    return "/".join(parts) or "."


def _end(stem: str) -> tuple:
    for end in ("_h", "_t"):
        if stem.endswith(end):
            return stem[:-len(end)], end
    return stem, ""


def walk(folders, months: set, budget: list):
    """``(folder, path, stat)`` of every file below ``folders`` (month folders outside ``months`` not entered), at most
    ``budget[0]`` files."""
    for folder in folders:
        for dirpath, dirnames, filenames in os.walk(folder):
            dirnames[:] = sorted(d for d in dirnames if not re.match(r"^\d{4}-\d{2}$", d) or d in months)
            for name in sorted(filenames):
                budget[0] -= 1
                if budget[0] < 0:
                    return
                path = Path(dirpath) / name
                try:
                    yield Path(folder), path, path.stat()
                except OSError:
                    continue


def packed_shape(value) -> str:
    if value is None:
        return "no such column"
    if isinstance(value, (bytes, bytearray, memoryview)):
        return f"bytes, {len(bytes(value))} long"
    text = str(value)
    if not text.strip():
        return "empty"
    return f"{'hex text' if re.fullmatch(r'[0-9a-fA-F]+', text.strip()) else 'text'}, {len(text.strip())} long"


def mask(token: str) -> str:
    """A number as the probe says it: its first 2 and last 4 characters."""
    token = str(token or "")
    return f"{token[:2]}…{token[-4:]}" if len(token) > 6 else "…"


def picture_facts(path: str) -> str:
    try:
        from PIL import Image
        with Image.open(path) as img:
            return f"{(img.format or '?').lower()} {img.size[0]}x{img.size[1]}"
    except Exception as e:                                # noqa: BLE001 - only reported
        return f"not a picture Pillow opens ({type(e).__name__})"


def look(backend, card: dict, reader, now: float, read_words: bool) -> tuple:
    """One card's lines (shapes only) and its facts for the summary: ``(lines, facts)``."""
    from src.wechat import media, wcdb_backend as W

    row, root, appmsg = card["row"], card["root"], card["appmsg"]
    at = card["at"]
    lines = [f"kind {card['type']} ({KIND_WORDS.get(card['type'], '?')}), {card['kind']} chat, {age(now - at)} old"]
    facts = {"type": card["type"], "xml": False, "picture": False, "found": "", "decoded": False, "ocr": False,
             "courier": False}
    if appmsg is None:
        lines.append("  its XML cannot be read")
        return lines, facts
    pairs = [(f"@{k}", str(v).strip()) for k, v in appmsg.attrib.items() if str(v or "").strip()] + list(leaves(appmsg))
    texts = {p: t for p, t in pairs}
    app = next((str(appmsg.findtext(p) or "").strip() for p in APP_PATHS if str(appmsg.findtext(p) or "").strip()),
               "") or (str(root.findtext("appinfo/appname") or "").strip() if root is not None else "")
    said = [texts.get("title"), app, *(texts.get(f) for f in COURIER_FIELDS)]
    hits = [w for w in COURIER_WORDS if w.upper() in " ".join(t for t in said if t).upper()]
    facts["courier"] = bool(hits)
    where = [f for f in ("title", "des") if any(w.upper() in str(texts.get(f) or "").upper() for w in COURIER_WORDS)]
    where += ["app"] if app and any(w.upper() in app.upper() for w in COURIER_WORDS) else []
    lines.append(f"  courier words: {', '.join(where) if where else 'none'}; its mini program's name: "
                 f"{'there' if app else 'none'}")
    lines.append("  appmsg tags: " + (", ".join(sorted({c.tag for c in appmsg if isinstance(c.tag, str)})) or "none"))
    weapp = appmsg.find("weappinfo")
    if weapp is not None:
        lines.append("  weappinfo tags: " + (", ".join(sorted({c.tag for c in weapp if isinstance(c.tag, str)}))
                                             or "none"))
    attach = appmsg.find("appattach")
    if attach is not None:
        thumbs = sorted({c.tag for c in attach if isinstance(c.tag, str) and "thumb" in c.tag.lower()
                         and (c.text or "").strip()})
        lines.append("  appattach thumb tags: " + (", ".join(thumbs) or "none"))
    url = str(texts.get("url") or "")
    lines.append("  url: " + ("WeChat's fallback (waerrpage)" if WAERR in url else "other http(s)"
                              if url.lower().startswith(("http://", "https://")) else "other" if url else "none"))
    found = []
    for path, text in pairs:
        for how, got in tokens(text, courier_card=facts["courier"]):
            if got not in [g for _, _, g in found]:
                found.append((path, how, got))
    facts["xml"] = bool(found)
    lines.append("  waybill in the XML: " + ("; ".join(f"{p} {mask(g)} ({h})" for p, h, g in found[:LISTED_MAX])
                                            if found else "none"))
    taken = {g for _, _, g in found}
    longs = []
    for path, text in pairs:
        if _HEX_BLOB.match(text):
            continue
        for m in _LONG.finditer(unicodedata.normalize("NFKC", text)):
            token = m.group(0).upper()
            if token not in taken:
                letters = re.match(r"^[A-Z]*", token).group(0)
                longs.append(f"{path} {letters + '+' if letters else ''}d{len(token) - len(letters)}")
    if longs:
        lines.append(f"  other long numbers in the XML (not taken): {'; '.join(longs[:LISTED_MAX])}"
                     + (f" (+{len(longs) - LISTED_MAX})" if len(longs) > LISTED_MAX else ""))
    # its picture: by name (packed_info_data, the thumbnail md5s of its XML), by local id and time (WeChat's cache)
    packed = row.get("packed_info_data", row.get("packedInfoData"))
    names = {n: "packed" for n in media.packed_names(packed)}
    md5s = []
    for el in appmsg.iter():
        tag = el.tag.lower() if isinstance(el.tag, str) else ""
        value = (el.text or "").strip().lower()
        if "thumb" in tag and "md5" in tag and re.fullmatch(r"[0-9a-f]{32}", value) and value not in names:
            md5s.append(value)
            names[value] = "md5"
    lines.append(f"  packed_info_data: {packed_shape(packed)}, {sum(1 for h in names.values() if h == 'packed')} "
                 f"name(s); thumbnail md5s in the XML: {len(md5s)}")
    folders = backend._peek_attach_folders(card["chat"])
    months = months_of(at, now)
    budget = [SCAN_FILES_MAX]
    named, near, near_files = [], {}, []
    for folder, path, stat in walk(folders, months, budget):
        stem, end = _end(path.stem.lower())
        if stem in names:
            named.append((("_h", "", "_t").index(end), names[stem], path, stat, folder))
        if abs(stat.st_mtime - at) <= NEAR_SEC:
            key = f"{folder_shape(path.parent.relative_to(folder), at)} {end or 'plain'}{path.suffix.lower()}"
            near.setdefault(key, []).append(stat.st_size)
            near_files.append((key, path, stat))
    named.sort(key=lambda n: (n[0], str(n[2])))
    lines.append("  files named by them: " + ("; ".join(
        f"{folder_shape(p.parent.relative_to(f), at)} {end_word(rank)}{p.suffix.lower()} {s.st_size} B "
        f"({'+' if s.st_mtime >= at else '-'}{abs(int(s.st_mtime - at))} s; {how})"
        for rank, how, p, s, f in named[:LISTED_MAX]) if named else "none")
        + ("; the file budget ran out" if budget[0] < 0 else ""))
    lines.append(f"  files of this chat written within {NEAR_SEC} s of it: " + ("; ".join(
        f"{k} x{len(v)} ({', '.join(str(b) for b in sorted(v)[:3])} B)" for k, v in sorted(near.items())[:LISTED_MAX])
        if near else "none"))
    accounts = [r.parent.parent for r in backend._peek_attach_roots()]
    stamped, cached = stamp_files(accounts, card["chat"], row.get("local_id", row.get("localId")), int(at), months)
    lines.append(f"  WeChat's cache: {cached} Thumb file(s) of this chat in the months around it, {len(stamped)} named "
                 "by its local id and time" + (": " + "; ".join(f"{p.suffix.lower() or '-'} {size} B"
                                                             for p, size in stamped[:LISTED_MAX]) if stamped else ""))
    candidates = [(f"{how}, {end_word(rank)}", p) for rank, how, p, s, f in named] + [("stamp", p) for p, _ in stamped]
    picture = None
    for how, path in candidates:
        try:
            picture = media.readable_image(str(path), cache_dir=media.CACHE_DIR, max_bytes=PICTURE_MAX_BYTES)
        except Exception:                                 # noqa: BLE001 - only reported
            picture = None
        if picture:
            facts.update(picture=True, found=how.split(",")[0], decoded=True)
            lines.append(f"  picture: decoded ({how}): {picture_facts(picture)}")
            break
    if not picture:
        lines.append("  picture: " + ("none decoded of " + str(len(candidates)) if candidates else "no file proven to be it"))
        facts["found"] = "none" if not candidates else facts["found"] or candidates[0][0].split(",")[0]
    lines += near_checks(near_files, attach, at, reader, read_words, facts)
    if not picture:
        lines.append("  ocr: not run (no picture)")
    elif not read_words:
        lines.append("  ocr: not run (--no-ocr)")
    elif reader is None or not getattr(reader, "available", False):
        lines.append("  ocr: not run (no Windows.Media.Ocr on this computer)")
    elif not (facts["courier"] or facts["xml"]):
        lines.append("  ocr: not run (not a courier's card)")
    else:
        result = reader.attempt(picture, cached=False)
        text = result.text or ""
        got = waybills(text, params=False)
        facts["ocr"] = bool(got)
        courier_seen = any(w.upper() in text.upper() for w in COURIER_WORDS)
        lines.append(f"  ocr: {result.how} in {result.seconds:.1f} s, {len(text)} character(s), courier words "
                     f"{'yes' if courier_seen else 'no'}, waybill: "
                     + (", ".join(mask(g) for g in got[:LISTED_MAX]) if got else "none")
                     + (f" ({result.error})" if result.error else ""))
    return lines, facts


NEAR_CHECKED_MAX = 4                 # (2026-11-27, second run) files written near a card that are decoded and compared


def near_checks(near_files, attach, at: float, reader, read_words: bool, facts: dict) -> list:
    """Second run (2026-11-27: the first found no file proven by name, and one ``Img/<name>_t.dat`` of the chat written
    within NEAR_SEC of the card): for each such file (NEAR_CHECKED_MAX at most, the closest in time first) whether it
    can be proven to be the card's picture by what it IS: decoded, is its md5 the XML's ``cdnthumbmd5``; is its size the
    XML's ``cdnthumblength`` (+ 0 or + 31, the V2 .dat's overhead seen for a record's thumbnails); are its pixels the
    XML's ``cdnthumbwidth`` x ``cdnthumbheight``; and what Windows' recognizer finds on it (a waybill, masked).  Shapes,
    sizes and yes / no only.  ``facts`` gets ``near_md5`` / ``near_size`` / ``near_ocr`` (counts)."""
    import hashlib
    from src.wechat import media

    def tag(name: str) -> str:
        return str(attach.findtext(name) or "").strip() if attach is not None else ""

    want_md5 = tag("cdnthumbmd5").lower()
    try:
        want_len = int(tag("cdnthumblength") or 0)
    except ValueError:
        want_len = 0
    want_dims = (tag("cdnthumbwidth"), tag("cdnthumbheight"))
    out = [f"  XML thumbnail: md5 {'there' if want_md5 else 'none'}, length {want_len or 'none'}, "
           f"pixels {'x'.join(want_dims) if all(want_dims) else 'none'}"]
    facts.update(near_md5=0, near_size=0, near_ocr=0, near_decoded=0)
    ordered = sorted(near_files, key=lambda f: abs(f[2].st_mtime - at))[:NEAR_CHECKED_MAX]
    for key, path, stat in ordered:
        said = [f"  near file {key} {stat.st_size} B ({'+' if stat.st_mtime >= at else '-'}"
                f"{abs(int(stat.st_mtime - at))} s)"]
        extra = stat.st_size - want_len if want_len else None
        size_ok = extra in (0, 31)
        said.append("size = XML length" + (f" + {extra}" if extra else "") + (" (match)" if size_ok else "")
                    if extra is not None else "size: no XML length")
        facts["near_size"] += 1 if size_ok else 0
        try:
            picture = media.readable_image(str(path), cache_dir=media.CACHE_DIR, max_bytes=PICTURE_MAX_BYTES)
        except Exception as e:                            # noqa: BLE001 - only reported
            picture, why = None, type(e).__name__
        else:
            why = "not decoded"
        if not picture:
            said.append(why)
            out.append("; ".join(said))
            continue
        facts["near_decoded"] += 1
        try:
            with open(picture, "rb") as f:
                digest = hashlib.md5(f.read()).hexdigest()
        except OSError:
            digest = ""
        md5_ok = bool(want_md5) and digest == want_md5
        facts["near_md5"] += 1 if md5_ok else 0
        said.append(f"decoded {picture_facts(picture)}; md5 = XML md5: {'yes' if md5_ok else 'no'}")
        try:
            from PIL import Image
            with Image.open(picture) as img:
                dims_ok = all(want_dims) and (str(img.size[0]), str(img.size[1])) == want_dims
        except Exception:                                 # noqa: BLE001 - only reported
            dims_ok = False
        said.append(f"pixels = XML's: {'yes' if dims_ok else 'no'}")
        if not read_words:
            said.append("ocr: not run (--no-ocr)")
        elif reader is None or not getattr(reader, "available", False):
            said.append("ocr: not run (no Windows.Media.Ocr)")
        else:
            result = reader.attempt(picture, cached=False)
            text = result.text or ""
            got = waybills(text, params=False)
            facts["near_ocr"] += 1 if got else 0
            courier_seen = any(w.upper() in text.upper() for w in COURIER_WORDS)
            said.append(f"ocr: {result.how}, {len(text)} character(s), courier words {'yes' if courier_seen else 'no'}, "
                        "waybill: " + (", ".join(mask(g) for g in got[:LISTED_MAX]) if got else "none"))
        out.append("; ".join(said))
    if not ordered:
        out.append("  near files checked: none")
    return out


def end_word(rank: int) -> str:
    return ("_h", "plain", "_t")[rank]


def stamp_files(accounts, chat: str, local_id, create_time: int, months: set) -> tuple:
    """``([(file, its size)] named by both, how many Thumb files are there)``: WeChat 4's
    ``cache/<month>/Message/<md5 of the chat>/Thumb`` files whose name has both the row's local id and its time as whole
    parts (src/wechat/cards.py ``_stamped``)."""
    local, stamp = str(local_id or "").strip(), str(create_time or "").strip()
    digest = hashlib.md5(chat.encode("utf-8")).hexdigest()
    named, count = [], 0
    for account in accounts:
        for month in sorted(months):
            folder = Path(account) / "cache" / month / "Message" / digest / "Thumb"
            try:
                entries = sorted(folder.iterdir()) if folder.is_dir() else []
            except OSError:
                continue
            for path in entries:
                count += 1
                parts = set(re.split(r"[^0-9A-Za-z]+", path.stem))
                if local and local != "0" and local in parts and stamp in parts:
                    try:
                        named.append((path, path.stat().st_size))
                    except OSError:
                        continue
    return named, count


# ── what is said ───────────────────────────────────────────────────────────────────────────────────────────────

def age(seconds: float) -> str:
    seconds = max(0, int(seconds))
    if seconds < 3600:
        return f"{seconds // 60} min"
    if seconds < 86400:
        return f"{seconds // 3600} h {seconds % 3600 // 60} min"
    return f"{seconds // 86400} d {seconds % 86400 // 3600} h"


def summary(all_facts: list) -> list:
    kinds = {}
    for f in all_facts:
        kinds[f["type"]] = kinds.get(f["type"], 0) + 1
    xml = sum(1 for f in all_facts if f["xml"])
    picture_only = sum(1 for f in all_facts if not f["xml"] and f["ocr"])
    nowhere = len(all_facts) - xml - picture_only
    found = {}
    for f in all_facts:
        key = f["found"] or "none"
        found[key] = found.get(key, 0) + 1
    courier = [f for f in all_facts if f["courier"]]
    return [
        f"summary: {len(all_facts)} card(s) ({', '.join(f'{k}: {v}' for k, v in sorted(kinds.items())) or '-'}); "
        f"a waybill in the XML: {xml}; only on the picture: {picture_only}; nowhere: {nowhere}",
        f"courier cards: {len(courier)} (in the XML: {sum(1 for f in courier if f['xml'])}, only on the picture: "
        f"{sum(1 for f in courier if not f['xml'] and f['ocr'])}, nowhere: "
        f"{sum(1 for f in courier if not f['xml'] and not f['ocr'])})",
        "its picture: " + ", ".join(f"{k} {v}" for k, v in sorted(found.items())) + f"; decoded "
        f"{sum(1 for f in all_facts if f['decoded'])} of {len(all_facts)}",
        f"files written near a card: decoded {sum(f.get('near_decoded', 0) for f in all_facts)}, md5 = the XML's "
        f"{sum(f.get('near_md5', 0) for f in all_facts)}, size = the XML's length (+0 / +31) "
        f"{sum(f.get('near_size', 0) for f in all_facts)}, a waybill read on it {sum(f.get('near_ocr', 0) for f in all_facts)}",
    ]


def run(backend, kind: str = "all", days: float = DAYS_DEFAULT, cards_max: int = CARDS_DEFAULT,
        chats_max: int = CHATS_DEFAULT, reader=None, read_words: bool = True, say: Callable[[str], None] = print,
        now: Optional[float] = None) -> int:
    """The probe over ``backend`` (the bot's WcdbBackend; the tests give one over a made-up database), ``reader`` the
    recognizer (src/prm/picture_text.py PictureText; None: none): its blocks and summary said line by line; 0, or 2
    when the chats cannot be listed."""
    now = time.time() if now is None else now
    cards = collect(backend, kind, chats_max, cards_max, days, now)
    if cards is None:
        say("FAIL the bot cannot read WeChat's database now (the chats cannot be listed)")
        return 2
    say(f"miniapp_probe: the {cards_max} newest link / mini program card(s) of the last {days:g} day(s) in the newest "
        f"{chats_max} chat(s) ({kind}): {len(cards)} found")
    every = []
    for n, card in enumerate(cards, 1):
        try:
            lines, facts = look(backend, card, reader, now, read_words)
        except Exception as e:                            # noqa: BLE001 - only reported
            lines = [f"kind {card['type']}: could not be looked at ({type(e).__name__})"]
            facts = {"type": card["type"], "xml": False, "picture": False, "found": "error", "decoded": False,
                     "ocr": False, "courier": False}
        every.append(facts)
        say(f"[{n}] {lines[0]}")
        for line in lines[1:]:
            say(line)
    say("")
    for line in summary(every):
        say(line)
    return 0


def main(argv=None, backend=None, reader=None) -> int:
    for stream in (sys.stdout, sys.stderr):
        if (getattr(stream, "encoding", "") or "").lower().replace("-", "") != "utf8":
            try:
                stream.reconfigure(encoding="utf-8", errors="replace")
            except (AttributeError, ValueError):
                pass
    parser = argparse.ArgumentParser(
        description="Where a courier card a creator shares (a WeChat mini program card, appmsg 33 / 36, or a link, 4 / "
                    "5) carries its waybill: in its XML or only on its picture, and which file is its picture. Read-only; "
                    "prints shapes only (no names, ids, words, paths or full numbers).")
    parser.add_argument("--days", type=float, default=DAYS_DEFAULT, help="cards of the last N days (default 3)")
    parser.add_argument("--cards", type=int, default=CARDS_DEFAULT, help="how many cards at most (default 20)")
    parser.add_argument("--chats", type=int, default=CHATS_DEFAULT, help="the newest chats looked in (default 40)")
    parser.add_argument("--chat-kind", choices=KINDS, default="all", help="private, group or all (default)")
    parser.add_argument("--no-ocr", action="store_true", help="do not run Windows.Media.Ocr on the card's picture")
    parser.add_argument("--bot-dir", default="", help="the folder of webot.exe, its .env and data\\")
    args = parser.parse_args(argv)
    if not (0 < args.days <= 60 and 1 <= args.cards <= 200 and 1 <= args.chats <= 500):
        parser.error("--days 0-60, --cards 1-200, --chats 1-500")
    if backend is None:
        bot_dir = bot_dir_of(ROOT, args.bot_dir)
        print(f"bot folder: {'dist (beside webot.exe)' if bot_dir.name.lower() == 'dist' else 'as given' if args.bot_dir else 'the project folder'}")
        try:
            backend, keys = open_backend(bot_dir)
        except Stop as stop:
            print(stop)
            return 2
        except Exception as e:                            # noqa: BLE001 - the reason is the answer
            print(f"FAIL WeChat's database cannot be opened ({type(e).__name__})")
            return 2
        print(f"picture keys file of the bot: {'there' if keys else 'NOT THERE (V2 files cannot be decoded)'}")
    if reader is None and not args.no_ocr:
        try:
            from src.prm.picture_text import PictureText
            reader = PictureText()
        except Exception as e:                            # noqa: BLE001 - only reported
            print(f"the recognizer cannot be loaded ({type(e).__name__}): no OCR")
    return run(backend, args.chat_kind, args.days, args.cards, args.chats, reader=reader, read_words=not args.no_ocr)


if __name__ == "__main__":
    sys.exit(main())
