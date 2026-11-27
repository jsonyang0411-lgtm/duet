"""A link or mini program card someone shares (WeChat appmsg 4 / 5: a link; 33 / 36: a mini program): more of what its
XML says, and the picture WeChat stored for THIS message.  For 卡片上的运单号 (PRM_CARD_WAYBILL, src/prm/card_waybill.py):
a courier's mini program card (顺丰速运+, 「您的好友分享了一条快递信息」, 2026-11-26) prints the waybill on its picture and
may or may not carry it in its XML too.

``info(appmsg, root)``: what ``wcdb_backend._special_info`` adds as ``special["card"]`` for such a card, nothing for one
that has no more than a title, a type and an address: ``app``, the name of its mini program (``sourcedisplayname``,
``weappinfo/appname`` …, else ``<msg><appinfo><appname>``), and ``texts``, every other text of the card's XML as
``{path: text}`` (``des``, ``weappinfo/pagepath``; an attribute as ``path@name``; a record's items and a quote are not
the card's), each at most TEXT_CHARS, TEXTS_MAX of them, TEXTS_CHARS in all.  Read liberally: what counts of it (only a
waybill's shape) is src/prm/card_waybill.py's to say.

``find_picture``: the card's own picture, proven by its NAME only, never by its time, never the screen:
  (a) a file of the chat's own attach folders (``msg/attach/<md5 of the chat id>``, the month folders around the
      message's and the current one) named by one of the names in the row's ``packed_info_data`` (src/wechat/media.py
      ``packed_names``, as a picture message's files are named: ``<name>.dat``, ``<name>_h.dat`` HD, ``<name>_t.dat``
      the thumbnail), or by an md5 the card's XML gives its thumbnail (``thumb_md5s``);
  (b) a file of WeChat 4's ``cache/<YYYY-MM>/Message/<md5 of the chat id>/Thumb`` whose name carries both the row's
      local id and its time, each as a whole part of the name.
The HD file before the plain one before the thumbnail; decoded as a picture message's is (``media.readable_image``: a
``.dat`` of WeChat 3 or 4, a picture key looked for only for such a proven file).  How WeChat 4 names a card's picture
was not seen yet (2026-11-27): tools/miniapp_probe.py, run on the PC, says which of these is there.
"""

from __future__ import annotations

import hashlib
import logging
import os
import re
import time
from pathlib import Path
from typing import Iterable, Optional

from . import media

logger = logging.getLogger(__name__)

CARD_KINDS = ("33", "36", "4", "5")       # an appmsg's <type>: a mini program (33, 36), a link (4, 5)
TEXT_CHARS = 2000                         # ``info``: one text of the card, at most …
TEXTS_MAX = 60                            # … this many of them …
TEXTS_CHARS = 12000                       # … this many characters in all
APP_CHARS = 40
APP_PATHS = ("sourcedisplayname", "weappinfo/appname", "weappinfo/nickname", "appname")   # below <appmsg>
ROOT_APP_PATHS = ("appinfo/appname",)                                                       # below <msg>
SKIPPED = ("title", "type", "url")        # (``_special_info`` keeps these itself)
SKIP_TAGS = frozenset({"recorditem", "refermsg"})   # (a record's items, a quoted line: not the card's own words)
THUMB_MD5S_MAX = 4
SCAN_FILES_MAX = 20000                    # files looked at for one card
MONTHS_AROUND = 1                         # month folders this many either side of the message's (and the current one)
DEPTH_MAX = 4                             # folders below a chat's attach folder entered
_MONTH = re.compile(r"^(\d{4})-(\d{2})$")
_NAME = re.compile(r"^[0-9a-f]{32}$")
_RANKS = {"_h": 0, "": 1, "_t": 2}        # the HD file, the plain one, the thumbnail: tried in this order
RANK_WORDS = ("HD", "plain", "thumbnail")
HOW_WORDS = {"packed": "named by its packed_info_data", "md5": "named by the thumbnail md5 of its XML",
             "stamp": "named by its local id and time in WeChat's cache"}


def _clean(text) -> str:
    return " ".join(str(text or "").split())


def _leaves(node, prefix: str = ""):
    """``(path, text)`` of every element below ``node`` with text of its own and of every attribute (``path@name``), in
    the order of the document; a record's items and a quoted line (SKIP_TAGS) are not entered."""
    for child in node:
        tag = child.tag if isinstance(child.tag, str) else ""
        if not tag or tag in SKIP_TAGS:
            continue
        path = prefix + tag
        for name, value in child.attrib.items():
            value = str(value or "").strip()
            if value:
                yield f"{path}@{name}", value
        text = (child.text or "").strip()
        if text:
            yield path, text
        yield from _leaves(child, path + "/")


def info(appmsg, root=None) -> dict:
    """``special["card"]`` of a card's ``<appmsg>`` (and its ``<msg>``, ``root``): ``{"app"?, "texts"?}`` (see the
    module's doc); {} when there is nothing besides its title, type and address."""
    if appmsg is None:
        return {}
    app = next((_clean(appmsg.findtext(path)) for path in APP_PATHS if _clean(appmsg.findtext(path))), "")
    if not app and root is not None and root is not appmsg:
        app = next((_clean(root.findtext(path)) for path in ROOT_APP_PATHS if _clean(root.findtext(path))), "")
    texts: dict = {}
    used = 0
    pairs = [(f"@{name}", str(value or "").strip()) for name, value in appmsg.attrib.items()]
    for path, text in [*pairs, *_leaves(appmsg)]:
        if not text or path in SKIPPED:
            continue
        text = text[:TEXT_CHARS]
        if len(texts) >= TEXTS_MAX or used + len(text) > TEXTS_CHARS:
            break
        key, n = path, 2
        while key in texts:
            key, n = f"{path}#{n}", n + 1
        texts[key] = text
        used += len(text)
    out: dict = {}
    if app:
        out["app"] = app[:APP_CHARS]
    if texts:
        out["texts"] = texts
    return out


def thumb_md5s(appmsg) -> list:
    """The md5s a card's XML gives its thumbnail: the 32-hex values of its tags with both 「thumb」 and 「md5」 in their
    name (``appattach/cdnthumbmd5`` …), lower case, each once, THUMB_MD5S_MAX at most."""
    out: list = []
    if appmsg is None:
        return out
    for el in appmsg.iter():
        tag = el.tag.lower() if isinstance(el.tag, str) else ""
        if "thumb" in tag and "md5" in tag:
            value = (el.text or "").strip().lower()
            if _NAME.match(value) and value not in out:
                out.append(value)
    return out[:THUMB_MD5S_MAX]


def months_of(at: float, now: Optional[float] = None) -> set:
    """The month folders (``YYYY-MM``) a card's files may be in: MONTHS_AROUND either side of ``at``'s month and the
    current one (this PC's local time, as WeChat names them)."""
    out = set()
    for when in (at, time.time() if now is None else now):
        try:
            t = time.localtime(float(when))
        except (TypeError, ValueError, OverflowError, OSError):
            continue
        index = t.tm_year * 12 + t.tm_mon - 1
        for step in range(-MONTHS_AROUND, MONTHS_AROUND + 1):
            year, month = divmod(index + step, 12)
            out.add(f"{year:04d}-{month + 1:02d}")
    return out


def _entries(folder: Path) -> list:
    """The entries of ``folder`` by name ([] when it is not there or cannot be read)."""
    try:
        with os.scandir(folder) as found:
            return sorted(found, key=lambda e: e.name)
    except OSError:
        return []


def _end(stem: str) -> tuple:
    """``(the name without WeChat's _h / _t ending, that ending)`` of a file's stem (lower case)."""
    for end in ("_h", "_t"):
        if stem.endswith(end):
            return stem[:-len(end)], end
    return stem, ""


def _named(folder: Path, wanted: dict, months: set, budget: list, depth: int = 0) -> list:
    """``[(rank, how, path)]``: the files below ``folder`` named by one of ``wanted`` (name -> how it names the card's
    picture), month folders outside ``months`` not entered, at most ``budget[0]`` files looked at."""
    found: list = []
    entries = _entries(folder)
    for entry in entries:
        if budget[0] <= 0:
            break
        try:
            is_dir = entry.is_dir()
        except OSError:
            continue
        if is_dir:
            if depth < DEPTH_MAX and (not _MONTH.match(entry.name) or entry.name in months):
                found += _named(Path(entry.path), wanted, months, budget, depth + 1)
            continue
        budget[0] -= 1
        name, end = _end(Path(entry.name).stem.lower())
        if name in wanted:
            found.append((_RANKS[end], wanted[name], Path(entry.path)))
    return found


def _stamped(accounts: Iterable, chat: str, local_id, create_time, months: set, budget: list) -> list:
    """The files of WeChat 4's ``cache/<month>/Message/<md5 of the chat id>/Thumb`` folders whose name has both the row's
    local id and its time as whole parts (split at anything not a letter or a digit)."""
    local, stamp = str(local_id or "").strip(), str(create_time or "").strip()
    if not chat or not local or not stamp or local == "0":
        return []
    digest = hashlib.md5(chat.encode("utf-8")).hexdigest()
    found: list = []
    for account in accounts:
        for month in sorted(months):
            for entry in _entries(Path(account) / "cache" / month / "Message" / digest / "Thumb"):
                if budget[0] <= 0:
                    return found
                budget[0] -= 1
                parts = set(re.split(r"[^0-9A-Za-z]+", Path(entry.name).stem))
                if local in parts and stamp in parts:
                    found.append(Path(entry.path))
    return found


def find_picture(folders: Iterable, names: Iterable, at: float, *, cache_dir: Path, max_bytes: int,
                 accounts: Iterable = (), chat: str = "", local_id=None, create_time=None) -> tuple:
    """``(path, how)``: a readable picture file of the card (decoded into ``cache_dir``, at most ``max_bytes``) proven to
    be its own by its name (see the module's doc) and how it was found; ``(None, why)`` when none is (``why``: shapes
    and counts only).  ``folders``: the chat's own attach folders; ``names``: ``(name, how)`` pairs, how "packed" (out
    of ``packed_info_data``) or "md5" (``thumb_md5s``); ``accounts``: WeChat's account folders (their ``cache``)."""
    wanted: dict = {}
    for name, how in names:
        name = str(name or "").strip().lower()
        if _NAME.match(name) and name not in wanted:
            wanted[name] = how
    months = months_of(at)
    budget = [SCAN_FILES_MAX]
    found: list = []
    if wanted:
        for folder in folders:
            found += _named(Path(folder), wanted, months, budget)
    unread = 0
    for rank, how, path in sorted(found, key=lambda f: (f[0], str(f[2]))):
        picture = media.readable_image(str(path), cache_dir=cache_dir, max_bytes=max_bytes)
        if picture:
            return picture, f"{HOW_WORDS[how]} ({RANK_WORDS[rank]})"
        unread += 1
    stamped = _stamped(accounts, chat, local_id, create_time, months, budget)
    for path in stamped:
        picture = media.readable_image(str(path), cache_dir=cache_dir, max_bytes=max_bytes)
        if picture:
            return picture, HOW_WORDS["stamp"]
        unread += 1
    why = (f"{len(wanted)} name(s) of it, {len(found) + len(stamped)} file(s) named so"
           + (f", {unread} of them not readable" if unread else "")
           + ("; the file budget ran out" if budget[0] <= 0 else ""))
    return None, why
