"""Pictures WeChat keeps on disk: find the one a message refers to, and make it readable.

The relay and the PRM copilot forward a picture a person sent (src/relay/attachments.py):
``find_recent_image_path`` looks for the message's picture file (WeChat 4 keeps a chat's
pictures in ``msg/attach/<md5 of the chat id>/<YYYY-MM>/Img``) and ``readable_image``
turns WeChat's ``.dat`` caches into an ordinary picture (``decode_wechat_dat_image``:
WeChat 3's XOR, WeChat 4's AES + XOR through ``src/wechat/image_key.py``).  Decoded
pictures go to ``data/media_cache``.

Which file is a message's own: WeChat 4 writes the name of a picture's files into the message
(``packed_names`` reads it out of ``packed_info_data``); with it the file is found by its name,
without it by the time it was written, and then never one that is another message's.
"""

from __future__ import annotations

import base64
import binascii
import contextlib
import hashlib
import logging
import os
import re
import threading
import time
from collections import OrderedDict
from dataclasses import dataclass
from pathlib import Path
from typing import Any, Iterable, Iterator

from . import wxgf

logger = logging.getLogger(__name__)

IMAGE_MSG_TYPES = {3, 47}
IMAGE_EXTS = {".jpg", ".jpeg", ".png", ".gif", ".webp", ".bmp"}
DAT_EXTS = {".dat"}
MEDIA_EXTS = IMAGE_EXTS | DAT_EXTS
MIN_MEDIA_BYTES = 128
DEFAULT_MAX_IMAGE_BYTES = 5 * 1024 * 1024
MAX_SCANNED_FILES = 30000          # per search root
MAX_PICTURES_TRIED = 6             # candidate pictures (not files) tried before giving up
CACHE_DIR = Path("data") / "media_cache"
_MONTH_DIR = re.compile(r"^(\d{4})-(\d{2})$")
_NAME = re.compile(r"[0-9a-f]{32}")
_NAME_IN_BYTES = re.compile(rb"(?<![0-9a-zA-Z])[0-9a-fA-F]{32}(?![0-9a-zA-Z])")
PACKED_NAMES_MAX = 4               # names read out of one message
PACKED_DEPTH = 6                   # messages inside messages that are opened
CLAIMS_MAX = 4000                  # pictures remembered as some message's own (the oldest go first)

# Which message a picture on disk belongs to, as far as this run has seen: (chat id, the picture's name) -> the
# message's id.  A picture found by time is kept by the message that got it, so the next message of the same second
# takes the next picture; the names a message carries are its own from the first look.
_CLAIMS: dict[tuple[str, str], str] = {}
_CLAIMS_LOCK = threading.Lock()
_NAMES_WORK = [False]              # a name out of a message has named a file on this PC (this run)
# 图片台账 (src/prm/picture_ledger.py, 2026-12-08): the file WeChat wrote behind a readable picture handed out (a .dat
# decoded into CACHE_DIR has its own name and time): ``note_source`` / ``source_of``, so the ledger can say when WeChat
# wrote the file (one stat of it, no walk).  The newest SOURCES_KEPT; nothing else reads it.
SOURCES_KEPT = 512
_SOURCES: "OrderedDict[str, str]" = OrderedDict()
_SOURCES_LOCK = threading.Lock()


def _varint(data: bytes, at: int) -> tuple[int, int]:
    """``(value, next position)`` of the protobuf varint at ``at``; value -1 when it is cut short."""
    value = shift = 0
    while at < len(data) and shift < 64:
        byte = data[at]
        at += 1
        value |= (byte & 0x7F) << shift
        if not byte & 0x80:
            return value, at
        shift += 7
    return -1, at


def _packed_values(data: bytes, depth: int = 0) -> Iterator[bytes]:
    """Every length-delimited value of the protobuf message ``data``, a nested message's own values right after it.
    What is not protobuf ends the walk quietly (a string is tried as a message too, and seldom is one)."""
    at = 0
    while at < len(data):
        tag, at = _varint(data, at)
        if tag < 8:                                    # (cut short, or field number 0: not protobuf)
            return
        wire = tag & 7
        if wire == 0:
            value, at = _varint(data, at)
            if value < 0:
                return
        elif wire == 1:
            at += 8
        elif wire == 5:
            at += 4
        elif wire == 2:
            size, at = _varint(data, at)
            if size < 0 or at + size > len(data):
                return
            value = data[at:at + size]
            at += size
            yield value
            if depth < PACKED_DEPTH and len(value) > 2:
                yield from _packed_values(value, depth + 1)
        else:
            return


def _packed_bytes(value: Any) -> bytes:
    """The column as bytes: WCDB hands a blob over as bytes, or as hex (as it does a compressed message) or base64
    text."""
    if isinstance(value, (bytes, bytearray, memoryview)):
        return bytes(value)
    raw = str(value or "")
    text = re.sub(r"\s+", "", raw)
    if not text:
        return b""
    if len(text) % 2 == 0 and re.fullmatch(r"[0-9a-fA-F]+", text):
        return bytes.fromhex(text)
    try:
        return base64.b64decode(text, validate=True)
    except (binascii.Error, ValueError):
        return raw.encode("latin-1", errors="ignore")      # (the bytes as text: a length byte may be a space)


def packed_names(value: Any) -> list[str]:
    """The names WeChat 4 gave a picture message's files, out of the message's ``packed_info_data``: 32 hex
    characters each, lower case, as in ``msg/attach/<md5 of the chat id>/<YYYY-MM>/Img/<name>[_h|_t].dat``.

    The column is a small protobuf message; for a picture ``{1: 106, 2: 14, 3: {4: "<name>"}}``.  Read loosely, so
    that a changed layout still gives the name: every length-delimited value that is exactly 32 hex characters
    counts, nested ones too; only when the column is no protobuf at all are its bytes searched for such a run.
    [] when there is none (an older WeChat, an empty column, a message that is not a picture).  The md5 in the
    message's XML is NOT this name (2026-11-24, WeChat 4.1: none of 96 named a file)."""
    try:
        data = _packed_bytes(value)
    except Exception:
        return []
    if not data:
        return []
    found = [v for v in _packed_values(data) if len(v) == 32]
    if not found:
        found = _NAME_IN_BYTES.findall(data)
    names: list[str] = []
    for raw in found:
        try:
            name = raw.decode("ascii").lower()
        except UnicodeDecodeError:
            continue
        if _NAME.fullmatch(name) and name not in names:
            names.append(name)
    return names[:PACKED_NAMES_MAX]


# 读聊天 (src/relay/peek.py, 2026-12-01 review of the assistant's chat reads): a picture looked up for a read is
# claimed in a space of its own (``claims_apart``): the reads see the bot's claims and their own, the bot never sees
# theirs (a read of the later pictures of a same-second burst used to take the earlier ones' files for the bot's own
# later lookups).
_APART: dict[tuple[str, str], str] = {}
_SPACE = threading.local()


@contextlib.contextmanager
def claims_apart():
    """Within it (this thread), ``locate_recent_image_file`` reads the bot's claims and writes its own apart."""
    _SPACE.apart = getattr(_SPACE, "apart", 0) + 1
    try:
        yield
    finally:
        _SPACE.apart -= 1


@contextlib.contextmanager
def quietly():
    """Within it (this thread), a lookup that finds nothing says so at DEBUG instead of INFO (「No picture found…」, a
    file not decoded): the polls of 窗口里点开没下载的图 (PRM_OPEN_PICTURES) while the window waits for a picture's file,
    once a second, would write a line each (one line a wait is the caller's, src/prm/open_pictures.py).  A picture
    found is said as ever."""
    _SPACE.quiet = getattr(_SPACE, "quiet", 0) + 1
    try:
        yield
    finally:
        _SPACE.quiet -= 1


def _say(*args) -> None:
    """``logger.info``, or ``logger.debug`` within ``quietly``."""
    (logger.debug if getattr(_SPACE, "quiet", 0) else logger.info)(*args)


def _claimed(chat_id: str, stem: str) -> str:
    with _CLAIMS_LOCK:
        if getattr(_SPACE, "apart", 0):
            return _CLAIMS.get((chat_id, stem), "") or _APART.get((chat_id, stem), "")
        return _CLAIMS.get((chat_id, stem), "")


def _claim(chat_id: str, stem: str, owner: str, sure: bool = False) -> None:
    """``stem`` is ``owner``'s picture from now on: the first message to get one by time keeps it, and ``sure``
    (the message names it) takes it from a message that only got it by time."""
    if not owner or not stem:
        return
    with _CLAIMS_LOCK:
        claims = _APART if getattr(_SPACE, "apart", 0) else _CLAIMS
        if sure:
            claims[(chat_id, stem)] = owner
        else:
            claims.setdefault((chat_id, stem), owner)
        if len(claims) > CLAIMS_MAX:
            for key in list(claims)[:CLAIMS_MAX // 8]:
                del claims[key]


def forget_claims() -> None:
    """Forget which picture is whose, and that names work (a test starts clean)."""
    with _CLAIMS_LOCK:
        _CLAIMS.clear()
        _APART.clear()
        _NAMES_WORK[0] = False
    with _SOURCES_LOCK:
        _SOURCES.clear()


def note_source(readable: str, source: str) -> None:
    """图片台账: ``readable`` (a picture handed out: a .dat decoded into CACHE_DIR, or the file itself) is WeChat's file
    ``source``.  Never raises."""
    if not readable or not source:
        return
    try:
        with _SOURCES_LOCK:
            _SOURCES.pop(str(readable), None)
            _SOURCES[str(readable)] = str(source)
            while len(_SOURCES) > SOURCES_KEPT:
                _SOURCES.popitem(last=False)
    except Exception:
        pass


def source_of(readable: str) -> str:
    """The file WeChat wrote behind ``readable`` as ``note_source`` was told, "" when not told."""
    with _SOURCES_LOCK:
        return _SOURCES.get(str(readable or ""), "")


def picture_version(readable: str) -> str:
    """"thumbnail" or "original" for a picture ``find_recent_image_path`` handed out (the WeChat file behind it,
    ``note_source``: WeChat 4 names a thumbnail's file ``…_t``, ``_stem_and_rank``); "" when the file behind it is not
    known (nothing told, or it was told long ago)."""
    source = source_of(readable)
    if not source:
        return ""
    return "thumbnail" if _stem_and_rank(Path(source).name)[1] == 2 else "original"


def find_existing_media_path_from_message(
    raw_msg: dict[str, Any],
    wechat_data_dir: str = "",
) -> str:
    """Find an explicit local media path inside a raw WCDB message, if any."""
    bases = _candidate_bases(wechat_data_dir)
    for value in _iter_string_values(raw_msg):
        value = value.strip().strip('"').strip("'")
        if not _looks_like_media_path_hint(value):
            continue
        for path in _expand_path_hint(value, bases):
            if _is_candidate_media_file(path):
                return str(path)
    return ""


def find_recent_image_path(config: Any, media_records: list[dict]) -> str:
    """Resolve the best local image path for recent media DB rows."""
    max_bytes = int(
        getattr(config, "image_vision_max_bytes", DEFAULT_MAX_IMAGE_BYTES)
        or DEFAULT_MAX_IMAGE_BYTES
    )
    cache_dir = CACHE_DIR
    wechat_data_dir = str(getattr(config, "wechat_data_dir", "") or "")
    lookback_sec = int(getattr(config, "image_vision_lookback_sec", 900) or 900)
    allow_thumbnail = bool(getattr(config, "image_allow_thumbnail", True))

    for record in media_records:
        media_path = str(record.get("media_path", "") or "").strip()
        prepared = readable_image(
            media_path, cache_dir=cache_dir, max_bytes=max_bytes,
        )
        if prepared:
            note_source(prepared, media_path)
            return prepared

    for record in media_records:
        timestamp = int(record.get("timestamp", 0) or 0)
        media_hint = str(record.get("media_hint", "") or "")
        bases = [
            str(record.get("media_base_dir", "") or "").strip(),
            wechat_data_dir,
        ]
        seen_bases: set[str] = set()
        for base in bases:
            key = base.lower()
            if not base or key in seen_bases:
                continue
            seen_bases.add(key)
            located = locate_recent_image_file(
                wechat_data_dir=base,
                timestamp=timestamp,
                lookback_sec=lookback_sec,
                max_bytes=max_bytes,
                cache_dir=cache_dir,
                media_hint=media_hint,
                chat_id=str(record.get("chat_id", "") or ""),
                allow_thumbnail=allow_thumbnail,
                names=_names_of(record),
                owner=str(record.get("message_id", "") or ""),
            )
            if located:
                return located

    return ""


def find_named_image_path(config: Any, record: dict) -> str:
    """The full picture a message names (``media_names``), found by that name only, never by its time (2026-12-05,
    look again by name: a picture message whose plain file was not there yet when it was handled, its thumbnail only,
    is looked for again later; before any name has named a file this run, ``find_recent_image_path`` would take the
    picture nearest in time, another message's of the same burst).  In the bases ``find_recent_image_path`` looks in
    (its ``media_path``, a fixed path the first look tried already, is not looked at); never a thumbnail.  "" when the
    message names none, or no such file is here."""
    if not _names_of(record):
        return ""
    max_bytes = int(getattr(config, "image_vision_max_bytes", DEFAULT_MAX_IMAGE_BYTES) or DEFAULT_MAX_IMAGE_BYTES)
    wechat_data_dir = str(getattr(config, "wechat_data_dir", "") or "")
    seen: set[str] = set()
    for base in (str(record.get("media_base_dir", "") or "").strip(), wechat_data_dir):
        if not base or base.lower() in seen:
            continue
        seen.add(base.lower())
        located = locate_recent_image_file(
            wechat_data_dir=base, timestamp=int(record.get("timestamp", 0) or 0),
            lookback_sec=int(getattr(config, "image_vision_lookback_sec", 900) or 900), max_bytes=max_bytes,
            cache_dir=CACHE_DIR, media_hint=str(record.get("media_hint", "") or ""),
            chat_id=str(record.get("chat_id", "") or ""), allow_thumbnail=False, names=_names_of(record),
            owner=str(record.get("message_id", "") or ""), by_name=True)
        if located:
            return located
    return ""


def find_named_image_paths(config: Any, records: list) -> dict:
    """``find_named_image_path`` for several messages at once (取图排队's looks by name, PRM_PICTURE_FETCH, 2026-12-08):
    the messages of one chat looked for by ONE walk of that chat's attach folder (``msg/attach/<md5>``: the walk is the
    cost, not the names), each by its own names only, never a thumbnail, never another picture by its time — the very
    rules of ``find_named_image_path``, which a chat with no folder of its own (WeChat 3) still gets one by one.
    ``{message id: readable picture}`` of the ones found."""
    out: dict = {}
    max_bytes = int(getattr(config, "image_vision_max_bytes", DEFAULT_MAX_IMAGE_BYTES) or DEFAULT_MAX_IMAGE_BYTES)
    wechat_data_dir = str(getattr(config, "wechat_data_dir", "") or "")
    lookback = int(getattr(config, "image_vision_lookback_sec", 900) or 900)
    chats: dict = {}
    for record in records or []:
        if isinstance(record, dict) and _names_of(record):
            chats.setdefault(str(record.get("chat_id", "") or ""), []).append(record)
    for chat_id, recs in chats.items():
        left = list(recs)
        bases: list = []
        for base in [str(r.get("media_base_dir", "") or "").strip() for r in recs] + [wechat_data_dir]:
            if base and base.lower() not in {b.lower() for b in bases}:
                bases.append(base)
        chat_md5 = hashlib.md5(chat_id.encode("utf-8")).hexdigest() if chat_id else ""
        had_folder = False
        for base in bases:
            if not left:
                break
            folders = [a / "msg" / "attach" / chat_md5 for a in _candidate_bases(base)
                       if chat_md5 and (a / "msg" / "attach" / chat_md5).is_dir()]
            if not folders:
                continue
            had_folder = True
            wanted = sorted({n for r in left for n in _names_of(r)})
            target = int(left[0].get("timestamp", 0) or 0)
            budget = [MAX_SCANNED_FILES]
            pictures: list = []
            for folder in folders:
                pictures += _walk_pictures(folder, target_ts=target, lookback_sec=lookback, hint="", budget=budget,
                                           names=wanted)
            groups: dict = {}
            for picture in pictures:
                groups.setdefault(picture.stem, []).append(picture)
            for record in list(left):
                names, owner = _names_of(record), str(record.get("message_id", "") or "")
                for name in names:
                    _claim(chat_id, name, owner, sure=True)
                own = sorted((files for stem, files in groups.items() if stem in names),
                             key=lambda files: min(f.diff for f in files))
                for files in own[:MAX_PICTURES_TRIED]:
                    found = ""
                    for picture in sorted(files, key=lambda f: (f.rank, f.diff)):
                        if picture.rank == 2:
                            continue                   # (only its thumbnail: never this)
                        found = readable_image(str(picture.path), cache_dir=CACHE_DIR, max_bytes=max_bytes)
                        if found:
                            note_source(found, str(picture.path))
                            _say("Picture found in the chat's folder: %s (%s, named by the message, one walk for %d)",
                                 picture.path.name, ("HD", "plain", "thumbnail")[picture.rank], len(recs))
                            break
                    if found:
                        out[owner] = found
                        left.remove(record)
                        break
        if not had_folder:                             # (no folder of the chat's own: one by one, as ever)
            for record in left:
                path = find_named_image_path(config, record)
                if path:
                    out[str(record.get("message_id", "") or "")] = path
    return out


def _names_of(record: dict) -> list[str]:
    """The names the message carries for its picture's files (``media_names``, set by the backend from
    ``packed_names``); a string of several, as a database row would keep them, is split."""
    names = record.get("media_names") or []
    if isinstance(names, str):
        names = re.split(r"[^0-9a-zA-Z]+", names)
    if not isinstance(names, (list, tuple)):
        return []
    return [n for n in dict.fromkeys(str(n).strip().lower() for n in names) if _NAME.fullmatch(n)]


@dataclass
class _Picture:
    """One file that may be (a version of) the picture asked for."""
    path: Path
    mtime: float
    diff: float            # seconds from the message
    stem: str              # the picture's name without the _h / _t of WeChat 4's HD / thumbnail
    rank: int              # 0 HD (_h), 1 the plain file, 2 thumbnail (_t)


def _stem_and_rank(name: str) -> tuple[str, int]:
    stem = Path(name).stem.lower()
    if stem.endswith("_h"):
        return stem[:-2], 0
    if stem.endswith("_t"):
        return stem[:-2], 2
    return stem, 1


def _month_index(ts: float) -> int:
    t = time.localtime(ts)
    return t.tm_year * 12 + t.tm_mon


def _walk_pictures(root: Path, *, target_ts: int, lookback_sec: int, hint: str, budget: list[int],
                   names: Iterable[str] = ()) -> list[_Picture]:
    """The picture files below ``root`` that fit the message's time (or whose name carries its md5, or is one of
    the ``names`` the message gives its files: those whenever they were written).

    WeChat 4 keeps a month per folder (``2026-10``): months more than one away from the message's are
    not entered, so years of older pictures cannot use up the file budget before the new ones are seen.
    """
    found: list[_Picture] = []
    month = _month_index(target_ts)
    wanted = set(names)
    for dirpath, dirnames, filenames in os.walk(root):
        keep = []
        for d in dirnames:
            if d in {"cache", "Cache", "Backup", "backup"}:
                continue
            m = _MONTH_DIR.match(d)
            if m and abs(int(m.group(1)) * 12 + int(m.group(2)) - month) > 1:
                continue
            keep.append(d)
        dirnames[:] = sorted(keep, key=lambda d: (0 if d.lower() in {"emoji", "customemotion", "image", "img"} else 1,
                                                 d.lower()))
        for filename in filenames:
            budget[0] -= 1
            if budget[0] < 0:
                return found
            path = Path(dirpath) / filename
            if path.suffix.lower() not in MEDIA_EXTS:
                continue
            try:
                stat = path.stat()
            except OSError:
                continue
            if stat.st_size < MIN_MEDIA_BYTES:
                continue
            diff = abs(float(stat.st_mtime) - target_ts)
            stem, rank = _stem_and_rank(filename)
            if not (hint and hint in path.name.lower()) and stem not in wanted and diff > lookback_sec:
                continue
            found.append(_Picture(path, float(stat.st_mtime), diff, stem, rank))
    return found


def locate_recent_image_file(
    *,
    wechat_data_dir: str,
    timestamp: int,
    lookback_sec: int = 900,
    max_bytes: int = DEFAULT_MAX_IMAGE_BYTES,
    cache_dir: Path | None = None,
    media_hint: str = "",
    chat_id: str = "",
    allow_thumbnail: bool = True,
    names: Iterable[str] = (),
    owner: str = "",
    by_name: bool = False,
) -> str:
    """Find a recent image-like file in WeChat's local media cache and make it readable.

    WeChat 4 keeps a conversation's pictures in ``msg/attach/<md5 of the chat id>/<YYYY-MM>/Img``.
    With ``chat_id`` that folder is searched alone (another chat's picture that happens to be
    closer in time is never taken); only when no such folder exists, as with WeChat 3, is
    everything searched.  The files of one picture (``x_h.dat`` HD, ``x.dat``, ``x_t.dat``
    thumbnail) are one candidate, its best version first.  ``allow_thumbnail=False`` never
    returns a thumbnail.

    Which candidate is the message's own picture:

    - the one the message names: its files are called one of ``names`` (``packed_names``), or their
      name carries ``media_hint`` (the md5 in the message).  Only that picture is tried then,
      whenever its files were written; when it cannot be read (only its thumbnail is there and none
      is wanted, no key for it) the answer is "", never a neighbour's picture.
    - ``names`` given and no file called so: once a name out of a message has named a file on this PC
      (this run), the picture is not on this PC (not downloaded yet) and the answer is "".  Before
      that (a WeChat whose names are not the files') the next rule decides; ``by_name`` (``find_named_image_path``,
      a look again by name): "" all the same, never a picture by its time.
    - else the nearest in time, as before; a candidate that cannot be decoded (a sticker in WeChat's
      own wxgf format, a missing key) is skipped for the next one.  With ``owner`` (the message's id)
      the picture found is that message's from then on: asked again it gets the same one, another
      message never gets it, and neither does it get a picture that carries another message's name.

    (2026-11-24: six pictures sent within one second were all given the file nearest in time.  Named,
    each gets its own; by time, taken in the order they were sent, each gets the next one.)
    """
    if not wechat_data_dir:
        return ""
    target_ts = int(timestamp or 0)
    if target_ts <= 0:
        return ""

    hint = re.sub(r"[^0-9a-zA-Z]", "", media_hint).lower()
    wanted = [n for n in dict.fromkeys(str(n).strip().lower() for n in names or ()) if _NAME.fullmatch(n)]
    owner = str(owner or "")
    cache = cache_dir or CACHE_DIR
    base = Path(wechat_data_dir)
    budget = [MAX_SCANNED_FILES]
    pictures: list[_Picture] = []

    chat_folders = []
    if chat_id:
        chat_md5 = hashlib.md5(chat_id.encode("utf-8")).hexdigest()
        chat_folders = [a / "msg" / "attach" / chat_md5 for a in _candidate_bases(str(base))
                        if (a / "msg" / "attach" / chat_md5).is_dir()]
    if chat_folders:
        for folder in chat_folders:
            pictures += _walk_pictures(folder, target_ts=target_ts, lookback_sec=lookback_sec, hint=hint, budget=budget,
                                       names=wanted)
        where = f"the chat's folder ({len(chat_folders)})"
    else:
        for root in _candidate_media_roots(base):
            if root.exists() and root.is_dir():
                budget = [MAX_SCANNED_FILES]
                pictures += _walk_pictures(root, target_ts=target_ts, lookback_sec=lookback_sec, hint=hint,
                                           budget=budget, names=wanted)
        where = "all of WeChat's media folders" + (" (this chat has no folder of its own)" if chat_id else "")

    groups: dict[str, list[_Picture]] = {}
    for picture in pictures:
        groups.setdefault(picture.stem, []).append(picture)
    for name in wanted:                                # (what a message names is its own, on this PC yet or not)
        _claim(chat_id, name, owner, sure=True)

    def nearness(files: list[_Picture]) -> float:
        return min(f.diff for f in files) + (30 if all(f.path.suffix.lower() in DAT_EXTS for f in files) else 0)

    own = [files for stem, files in groups.items()
           if stem in wanted or (hint and any(hint in f.path.name.lower() for f in files))]
    if any(stem in wanted for stem in groups):
        with _CLAIMS_LOCK:
            _NAMES_WORK[0] = True
    absent = bool(wanted) and not own and (_NAMES_WORK[0] or bool(by_name))
    if own:
        how = "named by the message"
        candidates = sorted(own, key=nearness)
    elif absent:
        how = ""
        candidates = []
    else:
        how = "the nearest in time"
        kept = {stem: _claimed(chat_id, stem) for stem in groups} if owner else {}
        candidates = sorted((files for stem, files in groups.items() if kept.get(stem, "") in ("", owner)),
                            key=lambda files: (0 if owner and kept.get(files[0].stem) == owner else 1, nearness(files)))

    problems: list[str] = []
    for files in candidates[:MAX_PICTURES_TRIED]:
        for picture in sorted(files, key=lambda f: (f.rank, f.diff)):
            if picture.rank == 2 and not allow_thumbnail:
                problems.append(f"{picture.path.name}: only a thumbnail, not wanted")
                continue
            prepared = readable_image(str(picture.path), cache_dir=cache, max_bytes=max_bytes)
            if prepared:
                _claim(chat_id, picture.stem, owner, sure=bool(own))
                note_source(prepared, str(picture.path))        # (图片台账: when WeChat wrote it, 2026-12-08)
                logger.info("Picture found in %s: %s (%s, %.0f s from the message, %s)", where, picture.path.name,
                            ("HD", "plain", "thumbnail")[picture.rank], picture.diff, how)
                return prepared
            problems.append(f"{picture.path.name}: could not be read")
    if absent:
        problems.insert(0, "the message names its picture's file, and no file of that name is on this PC "
                           "(not downloaded yet): no other picture is taken for it")
    elif own:
        problems.insert(0, "only the picture the message names is tried")
    elif len(candidates) < len(groups):
        problems.append(f"{len(groups) - len(candidates)} picture(s) left alone: they are other messages'")
    _say("No picture found in %s for %s (message time %d, window %d s): %d file(s) fit%s", where,
                chat_id or "an unknown chat", target_ts, lookback_sec, len(pictures),
                "; " + "; ".join(problems[:4]) if problems else "")
    return ""


def readable_image(
    path: str,
    *,
    cache_dir: Path,
    max_bytes: int = DEFAULT_MAX_IMAGE_BYTES,
) -> str:
    """An ordinary picture file for ``path`` (a WeChat .dat decoded into ``cache_dir``), or ""."""
    if not path:
        return ""
    p = Path(path)
    if not p.exists() or not p.is_file():
        return ""
    try:
        if p.stat().st_size > max_bytes:
            return ""
    except OSError:
        return ""

    suffix = p.suffix.lower()
    if suffix in IMAGE_EXTS:
        return str(p)
    if suffix in DAT_EXTS:
        decoded = decode_wechat_dat_image(p, cache_dir)
        if decoded and decoded.exists():
            try:
                if decoded.stat().st_size <= max_bytes:
                    return str(decoded)
            except OSError:
                return ""
    return ""


def decode_wechat_dat_image(path: Path, cache_dir: Path) -> Path | None:
    """Decode WeChat .dat image caches: the XOR-obfuscated ones of WeChat 3, and WeChat 4's
    AES + XOR ones (``src/wechat/image_key.py``; the first V2 picture may take a memory search)."""
    try:
        raw = path.read_bytes()
    except OSError:
        return None
    if len(raw) < MIN_MEDIA_BYTES:
        return None

    from .image_key import dat_version, decode_file
    direct_ext = _ext_from_magic(raw)
    if dat_version(raw):
        try:
            decoded = decode_file(path, raw)
        except Exception:
            logger.exception("Decoding the WeChat 4 picture %s failed", path)
            decoded = None
        ext = _ext_from_magic(decoded or b"")
        if not ext and wxgf.is_wxgf(decoded):
            # (WeChat 4.1 keeps a received picture's plain file in its own wxgf format, an HEVC picture: src/wechat/wxgf.py)
            picture = wxgf.to_jpeg(decoded)
            if picture:
                decoded, ext = picture, "jpg"
        if not ext:
            _say("WeChat 4 picture %s (V%d) not decoded: %s", path.name, dat_version(raw), _dat_problem(decoded))
            return None
    elif direct_ext:
        decoded = raw
        ext = direct_ext
    else:
        key = _infer_xor_key(raw)
        if key is None:
            return None
        decoded = bytes(b ^ key for b in raw)
        ext = _ext_from_magic(decoded)
        if not ext:
            return None

    cache_dir.mkdir(parents=True, exist_ok=True)
    digest = hashlib.sha1(decoded).hexdigest()
    out = cache_dir / f"{digest}.{ext}"
    if not out.exists():
        out.write_bytes(decoded)
    return out


def _dat_problem(decoded: bytes | None) -> str:
    if decoded is None:
        return "no key for it (V2: the AES key was not found) or the file is cut short"
    if decoded.startswith(b"wxgf"):
        return f"WeChat's own wxgf format (a sticker or an HEVC picture); not supported: {wxgf.why_not(decoded)}"
    return f"decrypted, but it is not a picture it starts with {decoded[:4].hex()}"


def _candidate_bases(wechat_data_dir: str) -> list[Path]:
    if not wechat_data_dir:
        return []
    base = Path(wechat_data_dir)
    bases = [base]
    try:
        if base.exists() and base.is_dir():
            bases.extend(
                child for child in base.iterdir()
                if child.is_dir() and child.name.startswith("wxid_")
            )
    except OSError:
        pass
    return bases


def _candidate_media_roots(base: Path) -> list[Path]:
    accounts = _candidate_bases(str(base))
    roots: list[Path] = []
    for account in accounts:
        roots.extend([
            account / "msg" / "image",
            account / "msg" / "emoji",
            account / "msg" / "file",
            account / "msg" / "attach",
            account / "FileStorage" / "Image",
            account / "FileStorage" / "CustomEmotion",
            account / "FileStorage" / "Temp",
            account / "MsgAttach",
            account,
        ])
    # Some Windows WeChat builds keep downloaded custom emojis outside the
    # account DB directory.
    home = Path.home()
    roots.extend([
        home / "Documents" / "WeChat Files",
        home / "Documents" / "xwechat_files",
        home / "AppData" / "Roaming" / "Tencent" / "WeChat",
        home / "AppData" / "Local" / "Tencent" / "WeChat",
    ])
    seen: set[str] = set()
    unique: list[Path] = []
    for root in roots:
        key = str(root).lower()
        if key not in seen:
            seen.add(key)
            unique.append(root)
    return unique


def _iter_string_values(value: Any, depth: int = 0):
    if depth > 3:
        return
    if isinstance(value, str):
        yield value
        return
    if isinstance(value, dict):
        for item in value.values():
            yield from _iter_string_values(item, depth + 1)
    elif isinstance(value, (list, tuple)):
        for item in value:
            yield from _iter_string_values(item, depth + 1)


def _looks_like_media_path_hint(value: str) -> bool:
    if not value or len(value) > 500:
        return False
    lower = value.lower().replace("/", "\\")
    return any(ext in lower for ext in MEDIA_EXTS)


def _expand_path_hint(value: str, bases: list[Path]):
    p = Path(value)
    if p.is_absolute():
        yield p
    for base in bases:
        yield base / value
        yield base / value.replace("/", "\\")


def _is_candidate_media_file(path: Path) -> bool:
    try:
        return (
            path.exists()
            and path.is_file()
            and path.suffix.lower() in MEDIA_EXTS
            and path.stat().st_size >= MIN_MEDIA_BYTES
        )
    except OSError:
        return False


def _infer_xor_key(raw: bytes) -> int | None:
    for magic in (b"\xff\xd8\xff", b"\x89PNG\r\n\x1a\n", b"GIF8", b"RIFF"):
        key = raw[0] ^ magic[0]
        sample = bytes(b ^ key for b in raw[: max(len(magic), 12)])
        if sample.startswith(magic):
            if magic == b"RIFF" and sample[8:12] != b"WEBP":
                continue
            return key
    return None


def _ext_from_magic(data: bytes) -> str:
    if data.startswith(b"\xff\xd8\xff"):
        return "jpg"
    if data.startswith(b"\x89PNG\r\n\x1a\n"):
        return "png"
    if data.startswith(b"GIF8"):
        return "gif"
    if data.startswith(b"RIFF") and data[8:12] == b"WEBP":
        return "webp"
    if data.startswith(b"BM"):
        return "bmp"
    return ""
