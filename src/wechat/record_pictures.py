"""读聊天: the file of a picture inside a forwarded 聊天记录, returned only when it is proven to be that picture (2026-11-16).

A picture forwarded inside a 聊天记录 is no message of the chat: WeChat keeps no row of it, only the record's XML (its
``<dataitem datatype="2">``, read by src/wechat/chat_record.py ``picture_item``) with the item's own identifiers.  How
WeChat 4 names and places such a file on disk is not known here (somewhere below the chat's
``msg/attach/<md5 of the chat id>/``, perhaps in a ``Rec`` folder), and a wrong picture is worse than none: these
pictures decide which goods are shipped.  So a file is returned only when it is verified:

  (a) its name (the stem without WeChat's ``_t`` / ``_h`` endings) carries the item's ``fullmd5``,
      ``thumbfullmd5`` or dataid (PROOF_IDS; ``tokens``: at least TOKEN_MIN letters and digits, TOKEN_DISTINCT_MIN of
      them different), or
  (b) the md5 of its picture (a ``.dat`` decoded as src/wechat/media.py decodes one; a plain picture as it is) is
      the item's ``fullmd5`` or ``thumbfullmd5``.

A record that does not say how big the picture is (no ``datasize`` / ``thumbsize``): for (b) the files of a ``Rec``
folder (where a record's files would be) are decoded instead, the ones written nearest to the record message or to now
first (still DECODE_MAX at most, still only an equal md5 proves one).

Never by nearness in time, by order in a folder or by size alone, and never by ``head256md5`` /
``thumbhead256md5``: an md5 of the first 256 bytes only, which two screenshots of one phone can share (HINT_IDS: only
told in ``diag``'s ``seen``, where a name carries one).  The full picture before a thumbnail (a thumbnail
is allowed, as for a picture message: WcdbBackend.chat_image).  Bounded: only the folders ``find`` is given (the chat's
own attach folder), there only the month folders around the record message's month (MONTHS_AROUND), the item's own
month and the current one (folders not named by a month all), at most SCAN_FILES_MAX files looked at; for (b) only a
file whose size is near the item's ``datasize`` / ``thumbsize`` (SIZE_BELOW .. SIZE_ABOVE bytes: a ``.dat`` adds a
few), at most DECODE_MAX of them decoded in one request, and none of them makes the bot search WeChat's memory for a
picture key (only a file proven by its name may: as a picture message's does).

Not found: ``diag``, the facts the next rule can be designed from (the Mac is the only window onto that disk), in
SHAPES only (``shape``: a 32-hex name ``h32``, a number of at most SHORT_NUMBER digits as it is ``#3`` (a place in a
folder, nothing of anyone's), more digits ``d<n>``, anything else ``x<n>``; a month folder relative to the
record message's, ``m0`` / ``m+1``; the literal LITERAL_FOLDERS as they are): which fields the item has and their
shapes, its sizes, the folders looked at with how many files of which extensions, and the DIAG_FILES_NEAR files
nearest in time to the record message plus the DIAG_FILES_NEW newest, each with its folder's shape, its name's shape,
extension, size and seconds from the record message; ``near``: the files decoded for (b) that were not it and what
came of each (``other-md5``, or why it could not be read); ``msg``: which of the record message's own ids (``hints``:
its local id, server id, time) a folder or a file is named by, as written or in hex; ``seen``: which of the item's
identifiers and other long field values (a CDN address …) a name carries or is a part of.  Asked for (``survey``: the
route's ``diag=1``): ``elsewhere``, what the account's other chats' folders hold of it (the same months,
ELSEWHERE_FILES_MAX files at most): how many files carry one of its proof identifiers in their name or are of its size,
and a few of them as shapes; nothing of them is decoded or ever handed over.  Never a file's own name, a wxid, a chat
id or a word.
"""

from __future__ import annotations

import collections
import hashlib
import logging
import os
import re
import time
from dataclasses import dataclass, field
from pathlib import Path
from typing import Optional

from . import image_key, media, wxgf

logger = logging.getLogger(__name__)

TOKEN_MIN = 16                      # a shorter id is never looked for in a name (it could match by accident)
TOKEN_DISTINCT_MIN = 6              # nor one of a few characters repeated (WeChat's zeros for "none")
SCAN_FILES_MAX = 20000              # files looked at in one request
NAMED_TRIED_MAX = 6                 # files proven by their name that are tried (decoded) in one request
DECODE_MAX = 24                     # files of a near size decoded for (b) in one request
SIZE_BELOW, SIZE_ABOVE = 16, 48     # (b): a file of size datasize - SIZE_BELOW .. datasize + SIZE_ABOVE is decoded
MONTHS_AROUND = 1                   # month folders this many either side of the record message's
DIAG_FILES_NEAR = 45                # diag: the files nearest in time to the record message …
DIAG_FILES_NEW = 15                 # … and the newest others
DIAG_FOLDERS_MAX = 40
DIAG_EXTS_MAX = 8
DIAG_SKIPPED_MAX = 24
DIAG_FOUND_MAX = 8
DIAG_NEAR_MAX = 12                  # diag: the files decoded for (b) that were not it, told
DIAG_ELSEWHERE_MAX = 10             # diag (``survey``): the size-matched files of other chats' folders told …
DIAG_ELSEWHERE_NAMED = 5            # … and the name-matched ones
ELSEWHERE_FILES_MAX = 20000         # (``survey``) files of other chats' folders looked at
SHORT_NUMBER = 4                    # a name of at most this many digits is told as it is (「#3」)
HINT_LONG = 8                       # a message id of this many characters is also looked for inside a name
REC_FOLDER = "rec"                  # where a record's files would be (lower case): (b) without a size looks there
LITERAL_FOLDERS = frozenset({"Img", "Rec", "F", "V", "Thumb", "Image", "Video", "File"})
PROOF_IDS = ("fullmd5", "dataid", "thumbfullmd5")             # (a): a name carrying one of these is that picture
HINT_IDS = ("head256md5", "thumbhead256md5")                  # an md5 of 256 bytes: looked for in names for diag only
THUMB_IDS = frozenset({"thumbfullmd5"})
MD5 = re.compile(r"^[0-9a-f]{32}$")
_MONTH = re.compile(r"^(\d{4})-(\d{2})$")
_HEX = re.compile(r"^[0-9a-fA-F]+$")
_EXT = re.compile(r"^\.[a-z0-9]{1,5}$")
_HELD = re.compile(r"^<(\d+)>$")


def shape(text) -> str:
    """What a name looks like, never the name: ``#<number>`` at most SHORT_NUMBER digits (as they are), ``d<n>``
    more digits, ``h<n>`` hex (``h32`` an md5), ``x<n>`` anything else (``n`` its length), ``e`` empty."""
    text = str(text or "")
    if not text:
        return "e"
    if text.isascii() and text.isdigit():
        return f"#{text}" if len(text) <= SHORT_NUMBER else f"d{len(text)}"
    if _HEX.match(text):
        return f"h{len(text)}"
    return f"x{len(text)}"


def tokens(ids: Optional[dict]) -> dict:
    """The item's identifiers a file's name may carry: ``{field: token}`` (lower case letters and digits only), only
    the ones of TOKEN_MIN characters or more with TOKEN_DISTINCT_MIN different ones, each token once."""
    out: dict[str, str] = {}
    for name, value in (ids or {}).items():
        token = re.sub(r"[^0-9a-z]", "", str(value or "").lower())
        if len(token) >= TOKEN_MIN and len(set(token)) >= TOKEN_DISTINCT_MIN and token not in out.values():
            out[str(name)] = token
    return out


def _stem(name: str) -> tuple[str, str, str]:
    """A file's name as (a) compares it: its stem in lower case letters and digits, WeChat's ``_t`` (thumbnail) /
    ``_h`` (HD) ending off; that ending ("" when none); and the stem as it is without it (``diag``'s shape)."""
    stem = Path(name).stem.lower()
    end = stem[-2:] if stem.endswith(("_t", "_h")) else ""
    bare = stem[:len(stem) - len(end)]
    return re.sub(r"[^0-9a-z]", "", bare), end, bare


@dataclass
class _File:
    path: Path
    folders: tuple                  # the folder names below the chat's folder
    name: str
    size: int
    mtime: float


@dataclass
class _Scan:
    """What one request looked at below the chat's folders."""
    months: set
    left: int = SCAN_FILES_MAX
    hit: bool = False               # stopped at SCAN_FILES_MAX
    files: list = field(default_factory=list)
    folders: list = field(default_factory=list)       # every folder entered (its names below the chat's folder)
    skipped: list = field(default_factory=list)       # month folders not entered (their month index)

    def walk(self, root: Path) -> None:
        """Every file below ``root`` (symlinks not followed), month folders outside ``months`` not entered."""
        stack = [(root, ())]
        while stack and not self.hit:
            here, parts = stack.pop()
            try:
                with os.scandir(here) as found:
                    entries = sorted(found, key=lambda entry: entry.name)
            except OSError:
                continue
            self.folders.append(parts)
            below = []
            for entry in entries:
                try:
                    if entry.is_dir(follow_symlinks=False):
                        month = _MONTH.match(entry.name)
                        index = int(month.group(1)) * 12 + int(month.group(2)) if month else None
                        if index is not None and index not in self.months:
                            self.skipped.append(index)
                        else:
                            below.append((Path(entry.path), parts + (entry.name,)))
                        continue
                    if not entry.is_file(follow_symlinks=False):
                        continue
                    if self.left <= 0:
                        self.hit = True
                        return
                    self.left -= 1
                    stat = entry.stat(follow_symlinks=False)
                except OSError:
                    continue
                self.files.append(_File(Path(entry.path), parts, entry.name, int(stat.st_size), float(stat.st_mtime)))
            stack.extend(reversed(below))


def _picture_of(path: Path, scan_keys: bool) -> tuple[Optional[bytes], str, bool, str]:
    """``(picture, ext, plain, problem)`` of one file: a plain picture as it is (``plain``), WeChat 3's XOR, WeChat 4's
    AES + XOR (src/wechat/image_key.py; ``scan_keys``: a missing V2 key may be searched for in WeChat's memory);
    ``problem`` a short code when it is no picture that can be read."""
    try:
        raw = path.read_bytes()
    except OSError:
        return None, "", False, "unreadable"
    if len(raw) < media.MIN_MEDIA_BYTES:
        return None, "", False, "small"
    version = image_key.dat_version(raw)
    if version:
        account = image_key.account_dir_of(path)
        data = None
        if account is not None:
            try:
                aes, xor = image_key._keys.keys(account, need_aes=version == 2, allow_scan=scan_keys)
                data = image_key.decode_v4(raw, aes, xor)
            except Exception:
                logger.debug("读聊天: a WeChat 4 picture of a 聊天记录 could not be decoded", exc_info=True)
        ext = media._ext_from_magic(data or b"")
        if ext:
            return data, ext, False, ""
        if data is None:
            return None, "", False, f"v{version}-no-key"
        if wxgf.is_wxgf(data):                      # (WeChat 4.1's HEVC picture: src/wechat/wxgf.py)
            picture = wxgf.to_jpeg(data)
            if picture:
                return picture, "jpg", False, ""
        return None, "", False, f"v{version}-" + ("wxgf" if data.startswith(b"wxgf") else "not-a-picture")
    ext = media._ext_from_magic(raw)
    if ext:
        return raw, ext, True, ""
    key = media._infer_xor_key(raw)
    if key is not None:
        data = bytes(b ^ key for b in raw)
        ext = media._ext_from_magic(data)
        if ext:
            return data, ext, False, ""
    return None, "", False, "unknown"


def _readable(f: _File, data: bytes, ext: str, plain: bool, cache_dir: Path) -> str:
    """The file to hand over: a plain picture with a picture's extension as it is, else its picture written to
    ``cache_dir`` (as src/wechat/media.py writes a decoded ``.dat``: named by its sha1)."""
    if plain and f.path.suffix.lower() in media.IMAGE_EXTS:
        return str(f.path)
    cache_dir.mkdir(parents=True, exist_ok=True)
    out = cache_dir / f"{hashlib.sha1(data).hexdigest()}.{ext}"
    if not out.exists():
        out.write_bytes(data)
    return str(out)


def find(folders: list, item: dict, *, record_at: float, now: Optional[float] = None,
         cache_dir: Optional[Path] = None, max_bytes: int = 20 * 1024 * 1024, hints: Optional[dict] = None,
         survey: Optional[list] = None) -> tuple:
    """``(picture, source, diag)`` of the picture ``item`` (chat_record ``picture_item``) of a record message written
    at ``record_at`` (seconds), looked for below ``folders`` (the chat's own attach folders) only: ``picture`` the
    readable file (``source`` itself, or its picture decoded into ``cache_dir``, data/media_cache), ``source`` the file
    on WeChat's disk, ``diag`` {} — or ``(None, None, diag)`` when no file is proven to be it (see the module's
    docstring).  At most ``max_bytes``.  ``hints``: the record message's own ids (``local_id``, ``server_id``,
    ``create_time``), for ``diag``'s ``msg`` only; ``survey``: WeChat's ``msg/attach`` folders whose other chats'
    folders ``diag`` also looks at (``elsewhere``), None or empty: not."""
    now = time.time() if now is None else float(now)
    cache = Path(cache_dir) if cache_dir is not None else media.CACHE_DIR
    record_at = float(record_at or 0) or now
    record_m = media._month_index(record_at)
    months = {record_m + d for d in range(-MONTHS_AROUND, MONTHS_AROUND + 1)} | {media._month_index(now)}
    if int(item.get("at") or 0) > 0:
        months.add(media._month_index(int(item["at"])))
    scan = _Scan(months, left=SCAN_FILES_MAX)
    for folder in folders:
        scan.walk(Path(folder))
    ids = item.get("ids") if isinstance(item.get("ids"), dict) else {}
    told = tokens(ids)
    found: list[dict] = []           # files proven to be it that could not be used (diag)
    undecoded: collections.Counter = collections.Counter()
    bad: set = set()                # files that are no picture this PC can read (never decoded again)
    digests: dict = {}              # file -> the md5 of its picture, once decoded
    problems: dict = {}             # file -> why it is no picture this PC can read
    tried: list = []                # (b)'s files that were not it: (which, file)
    decoded = [0, False]            # (b)'s decodes, and whether DECODE_MAX left some undecoded
    named_left = [NAMED_TRIED_MAX]  # (a)'s

    def use(f: _File, how: str, scan_keys: bool, md5: str = "") -> Optional[str]:
        """The readable file of ``f`` (proven by its name, or by ``md5``: its picture's md5 must be that)."""
        if f.size > max_bytes:
            bad.add(f.path)
            problems[f.path] = "too-big"
            if not md5:
                found.append({"how": how, "ext": _ext(f.name), "size": f.size, "problem": "too-big"})
            return None
        data, ext, plain, problem = _picture_of(f.path, scan_keys)
        if data is None:
            bad.add(f.path)
            problems[f.path] = problem
            if md5:
                undecoded[problem] += 1
            else:
                found.append({"how": how, "ext": _ext(f.name), "size": f.size, "problem": problem})
            return None
        digests[f.path] = hashlib.md5(data).hexdigest()
        if md5 and digests[f.path] != md5:
            return None
        if len(data) > max_bytes:
            bad.add(f.path)
            found.append({"how": how, "ext": _ext(f.name), "size": f.size, "problem": "too-big"})
            return None
        return _readable(f, data, ext, plain, cache)

    named = []
    for f in scan.files:
        if f.size < media.MIN_MEDIA_BYTES:
            continue
        stem, end, _ = _stem(f.name)
        hits = [name for name, token in told.items() if name in PROOF_IDS and token in stem]
        if hits:
            thumb = end == "_t" or all(name in THUMB_IDS for name in hits)
            named.append((2 if thumb else 0 if end == "_h" else 1, f.name, f, hits[0]))
    named.sort(key=lambda row: row[:2])
    near: dict = {}

    def by_name(thumbs: bool) -> Optional[tuple]:
        """(a): the files whose name carries a token, the full picture's (HD first) or the thumbnails."""
        for _, _, f, hit in [row for row in named if (row[0] == 2) == thumbs]:
            if named_left[0] <= 0:
                break
            named_left[0] -= 1
            got = use(f, f"name:{hit}", scan_keys=True)
            if got:
                return got, f, f"name ({hit})"
        return None

    def by_md5(which: str) -> Optional[tuple]:
        """(b): the files of a size near the full picture's (``datasize``) or the thumbnail's, whose picture's md5
        is the item's ``fullmd5`` / ``thumbfullmd5``."""
        size = int(item.get("thumbsize" if which == "thumb" else "datasize") or 0)
        md5 = str(ids.get("thumbfullmd5" if which == "thumb" else "fullmd5") or "")
        if not MD5.match(md5):
            return None
        if size > 0:
            fits = [f for f in scan.files if size - SIZE_BELOW <= f.size <= size + SIZE_ABOVE and f.path not in bad
                    and digests.get(f.path, md5) == md5]
            fits.sort(key=lambda f: (abs(f.size - size), abs(f.mtime - record_at), f.name))
        else:
            # the record does not say how big it is: the files of a 「Rec」 folder, the ones written nearest to the
            # record message or to now (a record's pictures may be written only when it is opened) first
            fits = [f for f in scan.files if any(part.lower() == REC_FOLDER for part in f.folders)
                    and media.MIN_MEDIA_BYTES <= f.size <= max_bytes and f.path not in bad
                    and digests.get(f.path, md5) == md5]
            fits.sort(key=lambda f: (min(abs(f.mtime - record_at), abs(f.mtime - now)), f.name))
        near[which] = len(fits)
        for f in fits:
            if decoded[0] >= DECODE_MAX:
                decoded[1] = True
                break
            decoded[0] += 1
            got = use(f, f"md5:{which}", scan_keys=False, md5=md5)
            if got:
                return got, f, f"md5 ({which})"
            tried.append((which, f))
        return None

    for attempt in (lambda: by_name(False), lambda: by_md5("full"), lambda: by_name(True), lambda: by_md5("thumb")):
        got = attempt()
        if got:
            picture, f, how = got
            logger.debug("读聊天: the picture of a 聊天记录 is a file proven by its %s (%d file(s) looked at, %d "
                         "decoded)", how, len(scan.files), decoded[0])
            return picture, str(f.path), {}
    diag = _diag(scan, item, told, record_at, now, record_m, found, undecoded, decoded, near)
    diag["near"] = [{"which": which, **_told(f, record_at, record_m),
                     "got": "other-md5" if f.path in digests else problems.get(f.path, "?")}
                    for which, f in tried[:DIAG_NEAR_MAX]]
    diag["msg"] = _hints_seen(scan, hints)
    if survey:
        diag["elsewhere"] = _elsewhere(survey, folders, months, told, item, record_at, record_m)
    return None, None, diag


def _told(f: _File, record_at: float, record_m: int) -> dict:
    """One file as ``diag`` tells it: its folders' shapes, its name's shape, extension, size, seconds from the record
    message."""
    _, end, bare = _stem(f.name)
    return {"in": _where(f.folders, record_m), "name": shape(bare) + end, "ext": _ext(f.name), "size": f.size,
            "dt": int(f.mtime - record_at)}


def _plain(text) -> str:
    return re.sub(r"[^0-9a-z]", "", str(text or "").lower())


def _carried(token: str, stems: set, folder_names: set) -> list:
    """Where a token shows in ``diag``'s ``seen``: a file's name carries it (``file``) or is a part of it
    (``file-part``: a name of TOKEN_MIN characters or more), the same of a folder's name."""
    where = []
    if any(token in stem for stem in stems):
        where.append("file")
    elif any(len(stem) >= TOKEN_MIN and stem in token for stem in stems):
        where.append("file-part")
    if any(token in name for name in folder_names):
        where.append("folder")
    elif any(len(name) >= TOKEN_MIN and name in token for name in folder_names):
        where.append("folder-part")
    return where


def _hints_seen(scan: _Scan, hints: Optional[dict]) -> dict:
    """``diag``'s ``msg``: which of the record message's own ids (whole numbers; ``hints``) a folder or a file is
    named by, as written (``dec``) or in hex: ``{"local_id": ["folder:dec"]}``; an id of HINT_LONG characters or more
    also when a name only carries it (``in-folder`` / ``in-file``).  Never the ids themselves."""
    names = {part.lower() for parts in scan.folders for part in parts}
    stems = {_stem(f.name)[2] for f in scan.files}
    out = {}
    for key, value in (hints or {}).items():
        text = str(value if value is not None else "").strip()
        if not (text.isascii() and text.isdigit()) or len(text) > 30 or int(text) <= 0:
            continue
        where = []
        for form, token in (("dec", text), ("hex", format(int(text), "x"))):
            if token in names:
                where.append(f"folder:{form}")
            elif len(token) >= HINT_LONG and any(token in name for name in names):
                where.append(f"in-folder:{form}")
            if token in stems:
                where.append(f"file:{form}")
            elif len(token) >= HINT_LONG and any(token in stem for stem in stems):
                where.append(f"in-file:{form}")
        if where:
            out[re.sub(r"[^0-9A-Za-z_]", "", str(key))[:20]] = where
    return out


def _elsewhere(roots: list, folders: list, months: set, told: dict, item: dict, record_at: float,
               record_m: int) -> dict:
    """``diag``'s ``elsewhere`` (``survey``): the chats' folders in ``roots`` (WeChat's ``msg/attach``) but this
    chat's own (``folders``), the same months, ELSEWHERE_FILES_MAX files at most: how many files carry one of the item's
    proof identifiers in their name (``name:<id>``) or are of its size (``size:full`` / ``size:thumb``), and a few of
    them as shapes (``in``: 「other/…」, the other chat's folder itself never named).  Nothing is decoded and nothing
    of them is ever handed over: it only says where else such files are."""
    own = {str(Path(folder)).lower() for folder in folders}
    sizes = {"full": int(item.get("datasize") or 0), "thumb": int(item.get("thumbsize") or 0)}
    scan = _Scan(months, left=ELSEWHERE_FILES_MAX)
    counts: collections.Counter = collections.Counter()
    named, sized = [], []
    for root in roots:
        try:
            with os.scandir(root) as found:
                beside = sorted(entry.path for entry in found if entry.is_dir(follow_symlinks=False))
        except OSError:
            continue
        for path in beside:
            if scan.hit:
                break
            if str(Path(path)).lower() in own:
                continue
            before = len(scan.files)
            scan.walk(Path(path))
            for f in scan.files[before:]:
                stem = _stem(f.name)[0]
                why = next((f"name:{name}" for name, token in told.items() if name in PROOF_IDS and token in stem), "")
                if not why:
                    why = next((f"size:{which}" for which, size in sizes.items()
                                if size > 0 and size - SIZE_BELOW <= f.size <= size + SIZE_ABOVE), "")
                if not why:
                    continue
                counts[why] += 1
                row = {**_told(f, record_at, record_m), "why": why}
                row["in"] = "other/" + row["in"]
                (named if why.startswith("name:") else sized).append(row)
    return {"scanned": len(scan.files), "budget_hit": scan.hit, "counts": dict(counts),
            "files": named[:DIAG_ELSEWHERE_NAMED] + sized[:DIAG_ELSEWHERE_MAX]}


def _ext(name: str) -> str:
    ext = Path(name).suffix.lower()
    return ext if _EXT.match(ext) else ("" if not ext else ".x")


def _label(name: str, record_m: int) -> str:
    """One folder's name as a shape: a month relative to the record message's (``m0``, ``m+1``), a literal one of
    LITERAL_FOLDERS, else ``shape``."""
    month = _MONTH.match(name)
    if month:
        return _month_label(int(month.group(1)) * 12 + int(month.group(2)), record_m)
    return name if name in LITERAL_FOLDERS else shape(name)


def _month_label(index: int, record_m: int) -> str:
    return "m0" if index == record_m else f"m{index - record_m:+d}"


def _where(parts: tuple, record_m: int) -> str:
    return "/".join(_label(part, record_m) for part in parts) or "."


def _diag(scan: _Scan, item: dict, told: dict, record_at: float, now: float, record_m: int, found: list,
          undecoded, decoded: list, near: dict) -> dict:
    """The facts of a picture not found (shapes only: the module's docstring)."""
    fields = {}
    for name, value in (item.get("fields") or {}).items():
        name = re.sub(r"[^0-9A-Za-z_@]", "", str(name))[:30]
        held = _HELD.match(str(value or ""))
        if name:
            fields[name] = f"c{held.group(1)}" if held else shape(value)
    folders: dict[str, dict] = {}
    for parts in scan.folders:
        row = folders.setdefault(_where(parts, record_m), {"n": 0, "files": 0, "exts": collections.Counter()})
        row["n"] += 1
    for f in scan.files:
        row = folders.setdefault(_where(f.folders, record_m), {"n": 0, "files": 0, "exts": collections.Counter()})
        row["files"] += 1
        row["exts"][_ext(f.name) or "-"] += 1
    shown = sorted(scan.files, key=lambda f: (abs(f.mtime - record_at), f.name))[:DIAG_FILES_NEAR]
    newest = [f for f in sorted(scan.files, key=lambda f: (-f.mtime, f.name)) if f not in shown][:DIAG_FILES_NEW]
    seen = {}
    stems = {_stem(f.name)[0] for f in scan.files} - {""}
    folder_names = {_plain(part) for parts in scan.folders for part in parts} - {""}
    # the item's identifiers, then its other long field values (a CDN address …): which of them a name carries
    extra = tokens({"field:" + re.sub(r"[^0-9A-Za-z_@]", "", str(name))[:30]: value
                    for name, value in (item.get("fields") or {}).items() if not _HELD.match(str(value or ""))})
    for name, token in list(told.items()) + [(n, t) for n, t in extra.items() if t not in told.values()]:
        where = _carried(token, stems, folder_names)
        if where:
            seen[name] = where
    return {
        "v": 1,
        "item": {"fields": fields, "datasize": int(item.get("datasize") or 0),
                 "thumbsize": int(item.get("thumbsize") or 0), "tokens": sorted(told),
                 "dataid_shared": bool(item.get("dataid_shared")),
                 "at": int(int(item["at"]) - record_at) if int(item.get("at") or 0) > 0 else None},
        "age": int(now - record_at),
        "folders_found": sum(1 for parts in scan.folders if parts == ()),
        "months": [_month_label(m, record_m) for m in sorted(scan.months)],
        "skipped_months": [_month_label(m, record_m) for m in sorted(set(scan.skipped))][:DIAG_SKIPPED_MAX],
        "scanned": len(scan.files), "budget_hit": scan.hit,
        "decoded": decoded[0], "decode_cap_hit": decoded[1],
        "near_size": near, "undecoded": dict(undecoded), "seen": seen, "found": found[:DIAG_FOUND_MAX],
        "folders": [{"path": path, "n": row["n"], "files": row["files"],
                     "exts": dict(row["exts"].most_common(DIAG_EXTS_MAX))}
                    for path, row in sorted(folders.items())][:DIAG_FOLDERS_MAX],
        "files": [_told(f, record_at, record_m) for f in shown + newest],
    }
