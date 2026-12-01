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

2026-11-26, a record that states a size WeChat did not store (the production PC: a record's three pictures as
``<month>/Rec/<16 hex>/Img/0`` … ``2`` of about 1.85 x ``datasize`` and ``0_t`` … ``2_t`` of exactly ``thumbsize`` +
31; no file near ``datasize``, so (b) decoded nothing): only after every step above found nothing, so that whatever they
find is found as before and at the same cost, (b) looks again as for a record without sizes (the fallback pass): the
files of a ``Rec`` folder not decoded yet, the ones named as that kind (a full picture's without ``_t``) and written
nearest to the record message or to now first, the full picture's md5 before the thumbnail's, still only an equal md5
proving one and no key searched for.  Budget: DECODE_MAX for the whole request; the size passes use it as before, the
fallback pass stops at DECODE_MAX - LAYOUT_KEEP decodes in all, the rest is the layout proof's.

A wxgf (WeChat 4.1's HEVC picture inside a ``.dat``) is compared AS STORED (``_stored_wxgf``) wherever an md5 proves a
file (the size passes, the fallback pass, the layout proof): the md5 a record names can only be the stored file's,
never the md5 of the JPEG this program makes of it (until 2026-11-26 that JPEG's md5 was compared: no stored wxgf could
ever be proven, and each candidate cost an HEVC decode, an ffmpeg run on the PC).  Now a wxgf that is not it is only
read; one that is it is made a JPEG once, to be handed over.

(c) The layout proof (``layout_pick``, ``_layout_proof``): inside ONE ``Rec`` folder, its files named by a number N
(``N`` the full picture, ``N_t`` the thumbnail) are the record's N-th picture (counted by pictures, or by items: both
tried, ``_indexings``) when the folder is PROVEN to be this record's: ANOTHER picture of the same record has, at its own
number in it, a file whose picture's md5 is that picture's ``fullmd5`` / ``thumbfullmd5``, every numbered thumbnail of
the folder is the ``thumbsize`` of the picture its number stands for plus one constant of THUMB_OVERHEADS (what the
file format adds alike to each), and no file of it with a known md5 is another picture's than its number's.  This
keeps the principle: the folder is proven by an md5, as (b) proves a file; numbers and sizes then only line its files
up with the record's own items, and a folder of another record that shares that one picture would also need as many
pictures, the same one at the same number and every thumbnail of exactly the same size.  It is never nearness in time,
and never order or size alone: a folder no md5 proves gives nothing.  (The other proof of a folder, a derivation rule
naming it from the record's own ids, is ready but NOT WIRED: ``pick_by_rule``, until the probe shows one.)  The file
handed over is file N, else ``N_t``, decoded without a key search.

(d) The thumbnail proof (``thumbs_pick``; 2026-11-26, after the probe's first run on the production PC: 12 records, 39
pictures).  What it measured: a record's files sit in one ``Rec/<16 hex>/Img`` folder named by the number of the ITEM
(28 of 28; by the picture's own count only 21 of 28); every thumbnail ``N_t`` is exactly the item's ``thumbsize`` + 31
bytes (26 of 26); and the five pictures no md5 could prove (two records) had, as file ``N``, a JPEG 1.8 to 2.6 times
the item's ``datasize`` with another md5: WeChat stored a bigger rendition than the record describes, so ``fullmd5``
can never prove it, and the item has no ``thumbfullmd5``.  (Both records came again in the same chat, 47 s and 14 min
later, forwarded with items that DO match those stored files by md5, in the same folders: so the folder that lined up
was the right one, and for each of the five exactly one of 13 numbered folders lined up.)  So, only after everything
above found nothing: a ``Rec`` folder is taken as this record's when it holds EXACTLY the record's pictures: every
picture of the item's level has its thumbnail there at its own number (both countings tried) with exactly its
``thumbsize`` plus one constant of THUMB_OVERHEADS, the same for all, each ``thumbsize`` stated and at least
THUMB_PROOF_MIN_BYTES, and no numbered file stands at any other number.  A record of THUMBS_MIN pictures or more: that
is enough (two exact sizes of a few thousand possible each, at given numbers, in a chat's few hundred folders: an
accident is not expected in the life of this program; and another folder with exactly these thumbnails at these numbers
holds these very pictures).  A record of ONE picture: one exact size is no proof, so also every file of the folder
must have been written within THUMBS_ALONE_SEC after the record message (WeChat wrote it when the record was opened
then).  Several folders lining up so: taken only when file N is the same size in each (the same pictures stored twice),
else nothing; a folder where a file with a known md5 holds another picture of the record than its number's
(``_misplaced``) is refused, as (c) refuses it.  This is a proof by exact sizes and numbers, not by an md5: the one place where this module takes a file
no md5 names, because the record gives no md5 of what WeChat stored.  The file handed over is file N, else ``N_t``.

Not found but files that may be it are here (``diag``'s ``unproven``, ``stored``: a file of a ``Rec`` folder written
after the record message of exactly the item's ``thumbsize`` plus one of THUMB_OVERHEADS, or a ``Rec`` folder written
within REC_AFTER_SEC after it): the relay, the Mac tool and the draft say so instead of 「not downloaded yet」 (opening
the record again changes nothing).

Never by nearness in time, by order in a folder or by ONE size alone, and never by ``head256md5`` /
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
and a few of them as shapes; nothing of them is decoded or ever handed over.  2026-11-26, for the next rule: ``fallback``
(the fallback pass: how many decoded, whether its share ran out, and each file it decoded: its shape, what came of it
and, with ``survey`` or ``report``, decoded again to say what it is: format, bytes, whether that is ``datasize`` /
``thumbsize``, pixels, whether its md5 or its first 256 bytes' is the item's; ``_payload_facts``); ``record`` (how many
pictures the item's level has, its index among them and among the items); ``rec`` (the ``Rec`` folders written within
REC_AFTER_SEC after the record message, lined up with the item or named by a derivation rule: how many files of which
name shapes, when, and each numbered pair's sizes, the thumbnail's bytes beyond the ``thumbsize`` of the picture its
number stands for, the full file's size over that picture's ``datasize``, whether its md5 is known to be that picture's;
``_rec_facts``); ``layout`` (folders with numbered files seen, lined up); ``derive`` (``rules``: how many derivation
rules were tried: md5 / sha1 / sha256 / as-is of each of the record message's ids, the item's and the first picture's
fields, the record's own values, as written and in hex: ``derive_rules``; ``matched``: the names of the rules whose
answer is a ``Rec`` folder's name, never a value); ``stored`` / ``unproven``.  Never a file's own name, a wxid, a chat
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
# 2026-11-26 (the production PC: a record's three pictures stored at another size than its items say: each full file
# about 1.85 x ``datasize``, each thumbnail exactly ``thumbsize`` + 31 bytes, in ``<month>/Rec/<16 hex>/Img/`` as
# ``0`` ``1`` ``2`` and ``0_t`` ``1_t`` ``2_t``)
LAYOUT_KEEP = 4                     # of DECODE_MAX: what the fallback pass leaves to the layout proof
REC_AFTER_SEC = 300                 # a Rec folder written this soon after the record message may hold its pictures …
CLOCK_SLACK_SEC = 60                # … (a file this much before the record message still counts as after it)
THUMB_OVERHEADS = (0, 31)           # a thumbnail file's bytes beyond the item's ``thumbsize``: a WeChat 4 .dat (V1 /
                                    # V2: a 15-byte head, 16 of AES padding) 31, a plain one or WeChat 3's XOR 0
THUMBS_MIN = 2                      # the thumbnail proof: a record of this many pictures needs nothing else …
THUMBS_ALONE_SEC = 300              # … one of a single picture: its folder written this soon after the record message
THUMB_PROOF_MIN_BYTES = 1024        # … and every ``thumbsize`` at least this (a real thumbnail: sizes that tell apart)
DERIVED_MIN = 12                    # a derivation rule's answer is compared with a folder's name this long or longer
DIAG_FALLBACK_MAX = 12              # diag: the files the fallback pass decoded, told
DIAG_REC_MAX = 6                    # diag: the Rec folders that may hold the record's pictures, told …
DIAG_PAIRS_MAX = 12                 # … and of each, its numbered files
DIAG_DERIVED_MAX = 4                # diag: the folders a derivation rule names, told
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


def _stored_wxgf(path: Path) -> Optional[bytes]:
    """The picture a WeChat 4 ``.dat`` holds AS WECHAT STORED IT when that is a wxgf (WeChat 4.1's HEVC picture) and
    its key is known (never searched for): its bytes, else None (any other file: ``_picture_of`` tells what it is).
    For an md5 proof: the md5 a record names can only be the stored file's, never the md5 of the JPEG this program
    makes of it (``wxgf.to_jpeg``: another file every time the decoder changes), so a wxgf is compared as it is
    stored and made a JPEG only once it is proven (one HEVC decode, by PyAV or an ffmpeg run, costs far more than
    reading the file)."""
    try:
        raw = path.read_bytes()
    except OSError:
        return None
    version = image_key.dat_version(raw)
    account = image_key.account_dir_of(path) if version else None
    if account is None:
        return None
    try:
        aes, xor = image_key._keys.keys(account, need_aes=version == 2, allow_scan=False)
        data = image_key.decode_v4(raw, aes, xor)
    except Exception:
        return None
    return data if data and not media._ext_from_magic(data) and wxgf.is_wxgf(data) else None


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
         survey: Optional[list] = None, record: Optional[dict] = None, report: Optional[dict] = None) -> tuple:
    """``(picture, source, diag)`` of the picture ``item`` (chat_record ``picture_item``) of a record message written
    at ``record_at`` (seconds), looked for below ``folders`` (the chat's own attach folders) only: ``picture`` the
    readable file (``source`` itself, or its picture decoded into ``cache_dir``, data/media_cache), ``source`` the file
    on WeChat's disk, ``diag`` {} — or ``(None, None, diag)`` when no file is proven to be it (see the module's
    docstring).  At most ``max_bytes``.  ``hints``: the record message's own ids (``local_id``, ``server_id``,
    ``create_time``; ``chat``: the chat's id), for ``diag``'s ``msg`` and ``derive`` only; ``survey``: WeChat's
    ``msg/attach`` folders whose other chats' folders ``diag`` also looks at (``elsewhere``), None or empty: not.
    ``record``: the level of the record the item is in (chat_record ``record_context``: its pictures in order, the
    item's place among them, the record's own values), for the layout proof (``layout_pick``) and ``diag``'s ``rec`` /
    ``derive``; None: neither.  ``report``: a dict told how a file found was found (``how``, its shape, its folder's
    layout: tools/record_picture_probe.py); with it or ``survey`` a ``diag`` also describes each file the fallback pass
    decoded (``fallback.files``: decoded again, to say what it is)."""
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
    record = record if isinstance(record, dict) and isinstance(record.get("pictures"), list) else None
    fb = [0, False]                 # the fallback and layout passes' decodes, and whether their share ran out
    fb_near: dict = {}              # the fallback pass's files, per which
    fb_tried: list = []             # the fallback pass's files that were not it: (which, file)
    fb_undecoded: collections.Counter = collections.Counter()
    layout_seen = {"folders": 0, "lined_up": 0, "thumbs": 0}

    def use(f: _File, how: str, scan_keys: bool, md5: str = "", undecodable=None) -> Optional[str]:
        """The readable file of ``f`` (proven by its name or the layout, or by ``md5``: its picture's md5 must be
        that)."""
        if f.size > max_bytes:
            bad.add(f.path)
            problems[f.path] = "too-big"
            if not md5:
                found.append({"how": how, "ext": _ext(f.name), "size": f.size, "problem": "too-big"})
            return None
        stored = _stored_wxgf(f.path) if md5 else None
        if stored is not None:
            # (a wxgf: proven by the md5 of the file WeChat stored; one that is not it is never made a JPEG)
            digests[f.path] = hashlib.md5(stored).hexdigest()
            if digests[f.path] != md5:
                return None
        data, ext, plain, problem = _picture_of(f.path, scan_keys)
        if data is None:
            bad.add(f.path)
            problems[f.path] = problem
            if md5:
                (undecoded if undecodable is None else undecodable)[problem] += 1
            else:
                found.append({"how": how, "ext": _ext(f.name), "size": f.size, "problem": problem})
            return None
        if stored is None:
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

    def by_md5(which: str, fallback: bool = False) -> Optional[tuple]:
        """(b): the files of a size near the full picture's (``datasize``) or the thumbnail's, whose picture's md5
        is the item's ``fullmd5`` / ``thumbfullmd5``.  ``fallback`` (the item states the size and no file near it
        was it): the files of a 「Rec」 folder instead, as when it states none, the ones named as that kind
        (``_t``: a thumbnail) first, within DECODE_MAX - LAYOUT_KEEP decodes in all."""
        size = int(item.get("thumbsize" if which == "thumb" else "datasize") or 0)
        md5 = str(ids.get("thumbfullmd5" if which == "thumb" else "fullmd5") or "")
        if not MD5.match(md5):
            return None
        if size > 0 and not fallback:
            fits = [f for f in scan.files if size - SIZE_BELOW <= f.size <= size + SIZE_ABOVE and f.path not in bad
                    and digests.get(f.path, md5) == md5]
            fits.sort(key=lambda f: (abs(f.size - size), abs(f.mtime - record_at), f.name))
        else:
            # the record does not say how big it is (or WeChat stored it at another size): the files of a 「Rec」
            # folder, the ones written nearest to the record message or to now (a record's pictures may be written
            # only when it is opened) first
            fits = [f for f in scan.files if _in_rec(f)
                    and media.MIN_MEDIA_BYTES <= f.size <= max_bytes and f.path not in bad
                    and digests.get(f.path, md5) == md5]
            if fallback:
                fits.sort(key=lambda f: ((_stem(f.name)[1] == "_t") != (which == "thumb"),
                                         min(abs(f.mtime - record_at), abs(f.mtime - now)), f.name))
            else:
                fits.sort(key=lambda f: (min(abs(f.mtime - record_at), abs(f.mtime - now)), f.name))
        (fb_near if fallback else near)[which] = len(fits)
        for f in fits:
            if fallback:
                if decoded[0] + fb[0] >= DECODE_MAX - LAYOUT_KEEP:
                    fb[1] = True
                    break
                fb[0] += 1
            else:
                if decoded[0] >= DECODE_MAX:
                    decoded[1] = True
                    break
                decoded[0] += 1
            got = use(f, f"md5:{which}", scan_keys=False, md5=md5, undecodable=fb_undecoded if fallback else None)
            if got:
                return got, f, f"md5 ({which}{', another size' if fallback else ''})"
            (fb_tried if fallback else tried).append((which, f))
        return None

    def digest(f: _File) -> Optional[str]:
        """The md5 of ``f``'s picture for the layout proof: known already, else decoded (within DECODE_MAX)."""
        if f.path in digests:
            return digests[f.path]
        if f.path in bad or not media.MIN_MEDIA_BYTES <= f.size <= max_bytes:
            return None
        if decoded[0] + fb[0] >= DECODE_MAX:
            fb[1] = True
            return None
        fb[0] += 1
        stored = _stored_wxgf(f.path)
        if stored is not None:                      # (a wxgf: the md5 of the file as stored, never of our JPEG of it)
            digests[f.path] = hashlib.md5(stored).hexdigest()
            return digests[f.path]
        data, _, _, problem = _picture_of(f.path, False)
        if data is None:
            bad.add(f.path)
            problems[f.path] = problem
            fb_undecoded[problem] += 1
            return None
        digests[f.path] = hashlib.md5(data).hexdigest()
        return digests[f.path]

    def by_layout() -> Optional[tuple]:
        """The layout proof (``layout_pick``, the module's docstring): inside a 「Rec」 folder where ANOTHER picture
        of the same record is proven by its md5 at its own number and every numbered thumbnail is its item's
        ``thumbsize`` plus one constant, file N is the N-th picture."""
        if record is None or len(record["pictures"]) < 2:
            return None
        index = record.get("index")
        for _, files in _rec_groups(scan.files, record_at):
            numbered = _numbered(files)
            if not numbered:
                continue
            layout_seen["folders"] += 1
            for kind, slots in _indexings(record):
                if index not in slots:
                    continue
                n = slots.index(index)
                pick = layout_pick(files, _slot_sizes(record, slots), n)
                if pick is None:
                    continue
                layout_seen["lined_up"] += 1
                proof = _layout_proof(numbered, slots, record["pictures"], index, digest, digests)
                if proof is None:
                    continue
                for f in [pick[0]] + ([numbered[n]["thumb"]] if pick[1] == "full" else []):
                    if decoded[0] + fb[0] >= DECODE_MAX:
                        fb[1] = True
                        return None
                    fb[0] += 1
                    got = use(f, f"layout:{kind}", scan_keys=False)
                    if got:
                        return got, f, f"layout ({kind}: picture {proof + 1} of the record proven by its md5)"
                return None                         # (proven, not usable: told in ``found``)
        return None

    def by_thumbs() -> Optional[tuple]:
        """The thumbnail proof (``thumbs_pick``, the module's docstring (d)): the one 「Rec」 folder that holds exactly
        the record's pictures, every thumbnail at its own number of exactly its ``thumbsize`` plus one constant."""
        if record is None or not record["pictures"]:
            return None
        if any(int(p.get("thumbsize") or 0) < THUMB_PROOF_MIN_BYTES for p in record["pictures"]):
            return None                             # (a picture that states none: the folder cannot be read whole)
        index = record.get("index")
        hits = []
        for _, files in _rec_groups(scan.files, record_at):
            for kind, slots in _indexings(record):
                if index not in slots:
                    continue
                pick = thumbs_pick(files, _slot_sizes(record, slots), slots.index(index), record_at)
                if pick is not None and not _misplaced(_numbered(files), slots, record["pictures"], digests):
                    hits.append((kind, pick, _numbered(files)[slots.index(index)]))
                    break
        layout_seen["thumbs"] = len(hits)
        if not hits or len({pick[0].size for _, pick, _ in hits}) > 1:
            return None                             # (none; or several folders that do not hold the same file)
        kind, pick, pair = hits[0]
        for f in [pick[0]] + ([pair["thumb"]] if pick[1] == "full" else []):
            if decoded[0] + fb[0] >= DECODE_MAX:
                fb[1] = True
                return None
            fb[0] += 1
            got = use(f, f"thumbs:{kind}", scan_keys=False)
            if got:
                return got, f, (f"thumbs ({kind}: the {len(record['pictures'])} thumbnail(s) of the record at their "
                                f"own numbers, +{pick[2]} bytes)")
        return None                                 # (proven, not usable: told in ``found``)

    attempts = [lambda: by_name(False), lambda: by_md5("full"), lambda: by_name(True), lambda: by_md5("thumb")]
    # (only when everything above found nothing, so whatever it finds is found as before and at the same cost)
    if int(item.get("datasize") or 0) > 0:
        attempts.append(lambda: by_md5("full", fallback=True))
    if int(item.get("thumbsize") or 0) > 0:
        attempts.append(lambda: by_md5("thumb", fallback=True))
    attempts.append(by_layout)
    attempts.append(by_thumbs)
    for attempt in attempts:
        got = attempt()
        if got:
            picture, f, how = got
            logger.debug("读聊天: the picture of a 聊天记录 is a file proven by its %s (%d file(s) looked at, %d "
                         "decoded)", how, len(scan.files), decoded[0] + fb[0])
            if report is not None:
                report.update(_found_report(scan, f, how, record, item, hints, record_at, record_m, digests))
            return picture, str(f.path), {}
    diag = _diag(scan, item, told, record_at, now, record_m, found, undecoded, decoded, near)
    diag["near"] = [{"which": which, **_told(f, record_at, record_m),
                     "got": "other-md5" if f.path in digests else problems.get(f.path, "?")}
                    for which, f in tried[:DIAG_NEAR_MAX]]
    diag["msg"] = _hints_seen(scan, hints)
    explain = bool(survey) or report is not None
    diag["fallback"] = {"decoded": fb[0], "cap_hit": fb[1], "near": fb_near, "undecoded": dict(fb_undecoded),
                        "files": [{"which": which, **_told(f, record_at, record_m),
                                   "got": "other-md5" if f.path in digests else problems.get(f.path, "?"),
                                   **(_payload_facts(f.path, ids, item) if explain else {})}
                                  for which, f in fb_tried[:DIAG_FALLBACK_MAX]]}
    diag["layout"] = dict(layout_seen)
    diag.update(_layout_diag(scan, item, record, hints, record_at, record_m, digests))
    if survey:
        diag["elsewhere"] = _elsewhere(survey, folders, months, told, item, record_at, record_m)
    return None, None, diag


# ── the layout of a record's 「Rec」 folder (2026-11-26) ─────────────────────────────────────────────────────────────

def _in_rec(f: _File) -> bool:
    """Is ``f`` below a 「Rec」 folder (REC_FOLDER, any case)?"""
    return any(part.lower() == REC_FOLDER for part in f.folders)


def _rec_name(parts: tuple) -> str:
    """The name of the folder right below a 「Rec」 folder in ``parts`` ("" when none)."""
    for k, part in enumerate(parts[:-1]):
        if part.lower() == REC_FOLDER:
            return parts[k + 1]
    return ""


def _rec_groups(files: list, record_at: float) -> list:
    """``[(folders, [files])]``: the files below 「Rec」 folders, per folder, the one with a file written nearest to
    the record message first."""
    groups: dict = {}
    for f in files:
        if _in_rec(f):
            groups.setdefault(f.folders, []).append(f)
    return sorted(groups.items(), key=lambda kv: (min(abs(f.mtime - record_at) for f in kv[1]), kv[0]))


def _numbered(files: list) -> dict:
    """``{N: {"full": file, "thumb": file}}`` of the files of ONE folder named by a number (at most SHORT_NUMBER
    digits, any extension or none) and that number with WeChat's ``_t`` (a thumbnail).  {} when a number names two
    files of one kind (a folder no layout can be read from)."""
    out: dict = {}
    for f in files:
        _, end, bare = _stem(f.name)
        if not (bare.isascii() and bare.isdigit() and len(bare) <= SHORT_NUMBER) or end not in ("", "_t"):
            continue
        part = "thumb" if end == "_t" else "full"
        pair = out.setdefault(int(bare), {})
        if part in pair:
            return {}
        pair[part] = f
    return out


def _indexings(record: dict) -> list:
    """The ways a folder's numbers may count the record's pictures: ``[(kind, slots)]``, ``slots[N]`` the picture
    (its index in ``record["pictures"]``) number N stands for, None for no picture: ``picture`` (N-th picture) and,
    when the level holds other items too, ``position`` (N-th item)."""
    count = len(record.get("pictures") or [])
    by_picture = list(range(count))
    out = [("picture", by_picture)]
    positions = record.get("positions") or []
    if len(positions) == count and positions != by_picture and all(isinstance(p, int) and p >= 0 for p in positions):
        slots: list = [None] * max(int(record.get("items") or 0), max(positions) + 1)
        for k, p in enumerate(positions):
            slots[p] = k
        out.append(("position", slots))
    return out


def _slot_sizes(record: dict, slots: list) -> list:
    """``layout_pick``'s ``sizes``: the ``thumbsize`` of the picture each number stands for (0: none, or unknown)."""
    pictures = record.get("pictures") or []
    return [int(pictures[k].get("thumbsize") or 0) if k is not None else 0 for k in slots]


def layout_pick(files: list, sizes: list, n: int) -> Optional[tuple]:
    """The structural rule, inside ONE folder ALREADY PROVEN to be the record's (``files``: its files; see the module's
    docstring for the proofs): ``(file, "full" | "thumb", offset)`` of the picture number ``n`` stands for.  ``sizes``:
    the ``thumbsize`` of the record's picture each number stands for (0 where none is, or it states none), in the
    indexing tried (``_indexings``).  Only when every numbered thumbnail ``N_t`` of the folder (``_numbered``) is the
    ``thumbsize`` at its number plus ONE constant of THUMB_OVERHEADS (the folder's ``offset``: what WeChat's file adds
    to every thumbnail of a folder alike), no numbered file stands where no picture with a ``thumbsize`` is, and ``n``
    has its own ``n_t`` so checked: then file ``n`` (the full picture), else ``n_t``.  None otherwise.  On its own it
    proves nothing: sizes and order line a folder's files up with the record's pictures; only a folder proven by an md5
    (or, unwired, by a derivation rule: ``pick_by_rule``) makes file ``n`` the picture."""
    numbered = _numbered(files)
    if n is None or n not in numbered or "thumb" not in numbered[n]:
        return None
    offset = None
    for number, pair in numbered.items():
        if number >= len(sizes) or not sizes[number]:
            return None
        if "thumb" not in pair:
            continue
        extra = pair["thumb"].size - sizes[number]
        if extra not in THUMB_OVERHEADS or (offset is not None and extra != offset):
            return None
        offset = extra
    pair = numbered[n]
    return (pair["full"], "full", offset) if "full" in pair else (pair["thumb"], "thumb", offset)


def thumbs_pick(files: list, sizes: list, n: int, record_at: float) -> Optional[tuple]:
    """The thumbnail proof (the module's docstring, (d)), inside ONE folder (``files``: its files):
    ``(file, "full" | "thumb", offset)`` of the picture number ``n`` stands for, when the folder holds EXACTLY the
    record's pictures.  ``sizes``: the ``thumbsize`` of the record's picture each number stands for (0 where no picture
    is), in the counting tried (``_indexings``); the caller has checked that every picture of the level states one.
    Every number with a picture has its ``N_t`` here, of exactly that ``thumbsize`` (at least THUMB_PROOF_MIN_BYTES)
    plus ONE constant of THUMB_OVERHEADS; no numbered file stands at another number; and the record has THUMBS_MIN
    pictures or more, or every file of the folder was written within THUMBS_ALONE_SEC after ``record_at``
    (CLOCK_SLACK_SEC before it at most).  Then file ``n``, else ``n_t``.  None otherwise."""
    numbered = _numbered(files)
    wanted = [number for number, size in enumerate(sizes) if size]
    if n is None or n not in wanted or set(numbered) != set(wanted):
        return None
    offset = None
    for number in wanted:
        thumb = numbered[number].get("thumb")
        if thumb is None or sizes[number] < THUMB_PROOF_MIN_BYTES:
            return None
        extra = thumb.size - sizes[number]
        if extra not in THUMB_OVERHEADS or (offset is not None and extra != offset):
            return None
        offset = extra
    if len(wanted) < THUMBS_MIN:
        times = [f.mtime for pair in numbered.values() for f in pair.values()]
        if (len(wanted) != 1 or THUMBS_ALONE_SEC <= 0 or min(times) < record_at - CLOCK_SLACK_SEC
                or max(times) > record_at + THUMBS_ALONE_SEC):
            return None
    pair = numbered[n]
    return (pair["full"], "full", offset) if "full" in pair else (pair["thumb"], "thumb", offset)


def _md5s(picture: dict) -> dict:
    """A picture item's md5s that prove a file: ``{"full": fullmd5, "thumb": thumbfullmd5}``, the valid ones."""
    ids = picture.get("ids") if isinstance(picture.get("ids"), dict) else {}
    return {part: str(ids.get(field) or "") for part, field in (("full", "fullmd5"), ("thumb", "thumbfullmd5"))
            if MD5.match(str(ids.get(field) or ""))}


def _layout_proof(numbered: dict, slots: list, pictures: list, index: int, digest, digests: dict) -> Optional[int]:
    """The proof that a lined-up folder (``layout_pick``) is this record's: the index of ANOTHER picture (not
    ``index``) whose own file in it, at its own number (``N`` for the full picture, ``N_t`` for the thumbnail), has
    that picture's md5 (``digest``: known, else decoded); None when none has, or when a file of the folder whose md5
    is known is another picture's than the one its number stands for (it is no folder of this record's layout)."""
    proof = None
    for number in sorted(numbered):
        k = slots[number] if number < len(slots) else None
        if k is None or k == index:
            continue
        wanted = _md5s(pictures[k])
        for part in ("full", "thumb"):
            f = numbered[number].get(part)
            if f is not None and part in wanted and digest(f) == wanted[part]:
                proof = k
                break
        if proof is not None:
            break
    if proof is None or _misplaced(numbered, slots, pictures, digests):
        return None
    return proof


def _misplaced(numbered: dict, slots: list, pictures: list, digests: dict) -> bool:
    """Does a numbered file of the folder whose md5 is known hold ANOTHER picture of the record than the one its number
    stands for?  Such a folder is not laid out as this record (both the layout proof and the thumbnail proof refuse
    it)."""
    owners: dict = {}
    for k, picture in enumerate(pictures):
        for value in _md5s(picture).values():
            owners.setdefault(value, set()).add(k)
    for number, pair in numbered.items():
        here = slots[number] if number < len(slots) else None
        for f in pair.values():
            known = digests.get(f.path)
            if known in owners and here not in owners[known]:
                return True
    return False


# ── how a 「Rec」 folder's name may be derived (2026-11-26, diag only; ``pick_by_rule`` is not wired) ────────────────

_DIGITS = re.compile(r"^-?[0-9]{1,25}$")
_HASHES = ("md5", "sha1", "sha256")


def _clean_name(name) -> str:
    return re.sub(r"[^0-9A-Za-z_@.]", "", str(name or ""))[:40]


def derive_sources(item: dict, record: Optional[dict], hints: Optional[dict]) -> dict:
    """The values a 「Rec」 folder's name might be derived from, by name (``msg.server_id``, ``item.fromnewmsgid``,
    ``pic1.messageuuid``, ``rec.favcreatetime``, ``chat+msg.server_id`` …): the record message's ids (``hints``), the
    item's fields and identifiers, the first picture's of its level, the record's own values (``record["ids"]``), and
    the chat's id joined to each message id.  Never told: only hashed (``derive_rules``)."""
    out: dict = {}

    def put(name: str, value) -> None:
        value = str(value if value is not None else "").strip()
        if value and not _HELD.match(value) and name not in out:
            out[name] = value

    hints = hints if isinstance(hints, dict) else {}
    for key in ("local_id", "server_id", "create_time"):
        put(f"msg.{key}", hints.get(key))
    for name, value in (item.get("fields") or {}).items():
        put(f"item.{_clean_name(name)}", value)
    for name, value in (item.get("ids") or {}).items():
        put(f"item.{_clean_name(name)}", value)
    if record:
        first = (record.get("pictures") or [None])[0]
        if isinstance(first, dict):
            for name, value in (first.get("fields") or {}).items():
                put(f"pic1.{_clean_name(name)}", value)
        for name, value in (record.get("ids") or {}).items():
            put(_clean_name(name), value)
    chat = str(hints.get("chat") or "").strip()
    if chat:
        for key in ("local_id", "server_id", "create_time"):
            if out.get(f"msg.{key}"):
                put(f"chat+msg.{key}", chat + out[f"msg.{key}"])
                put(f"chat_msg.{key}", chat + "_" + out[f"msg.{key}"])
    return out


def _forms(value: str) -> dict:
    """A value as it is written (``dec`` for a number) and, a whole number, in hex (``hex``) and as WeChat's 64-bit
    id in 16 hex digits (``hex64``: two's complement)."""
    forms = {"": value}
    if _DIGITS.match(value):
        number = int(value)
        forms[":hex"] = format(number, "x") if number >= 0 else format(number & 0xFFFFFFFFFFFFFFFF, "x")
        forms[":hex64"] = format(number & 0xFFFFFFFFFFFFFFFF, "016x")
    return forms


def derive_rules(sources: dict) -> dict:
    """``{answer: [rule names]}``: each source value (``derive_sources``), in each of its forms (``_forms``), as it is
    and as the first / middle / last 16 hex digits of its md5, sha1 and sha256 (``md5[8:24]`` the 「16 位 md5」), lower
    case; only answers of DERIVED_MIN characters or more (a shorter folder name could match by accident).  A rule's
    name says which (``md5[:16](msg.server_id:hex)``), never a value."""
    out: dict = {}
    for source, value in sources.items():
        for form, text in _forms(value).items():
            answers = {"as-is": text.lower()}
            data = text.encode("utf-8")
            for algo in _HASHES:
                digest = hashlib.new(algo, data).hexdigest()
                answers[f"{algo}[:16]"], answers[f"{algo}[-16:]"] = digest[:16], digest[-16:]
            answers["md5[8:24]"] = hashlib.md5(data).hexdigest()[8:24]
            for how, answer in answers.items():
                if len(answer) >= DERIVED_MIN:
                    out.setdefault(answer, []).append(f"{how}({source}{form})")
    return out


def rules_count(sources: dict) -> int:
    """How many rules ``derive_rules`` tries over ``sources`` (an answer too short to compare counts too)."""
    return sum(len(_forms(value)) * (2 + 2 * len(_HASHES)) for value in sources.values())


def derive(rule: str, sources: dict) -> str:
    """The answer of the rule named ``rule`` (as ``derive_rules`` names it) over ``sources``, "" when it gives none."""
    for answer, names in derive_rules(sources).items():
        if rule in names:
            return answer
    return ""


def pick_by_rule(files: list, item: dict, record: dict, hints: Optional[dict], rule: str) -> Optional[tuple]:
    """NOT WIRED (2026-11-26): the structural rule in the folder a derivation rule names.  ``files``: the files
    looked at (``_Scan.files``); ``rule``: a rule's name, once the probe (tools/record_picture_probe.py) has shown
    WeChat names a record's 「Rec」 folder so.  The one 「Rec」 folder whose name is that rule's answer over this
    record's own values (``derive``: 64 bits of an md5 or an id: no other record's folder has that name) is this
    record's; inside it ``layout_pick`` gives the picture's file (``(file, "full" | "thumb", offset)``), under the one
    indexing (``_indexings``) its sizes line up with.  None when no folder with numbered files or several are named
    so, or none or both indexings line up.  To wire it: try it in ``find`` after ``by_layout``, with the rule as a
    constant, and say so in the module's docstring."""
    answer = derive(rule, derive_sources(item, record, hints))
    if not answer or not record or not isinstance(record.get("pictures"), list):
        return None
    groups = [(parts, fs) for parts, fs in _rec_groups(files, 0)
              if _rec_name(parts).lower() == answer and _numbered(fs)]
    if len(groups) != 1:
        return None
    picks = []
    for _, slots in _indexings(record):
        if record.get("index") in slots:
            pick = layout_pick(groups[0][1], _slot_sizes(record, slots), slots.index(record.get("index")))
            if pick is not None:
                picks.append(pick)
    return picks[0] if len(picks) == 1 else None


# ── what diag (and the probe's report) says of the layout ───────────────────────────────────────────────────────

def _payload_facts(path: Path, ids: dict, item: dict) -> dict:
    """What a decoded file is (diag's ``fallback.files``; decoded again, no key ever searched for): ``fmt`` its
    picture's format as stored (jpg / png / gif / webp / bmp / wxgf / other), ``bytes`` its length, ``is`` whether that
    is the item's ``datasize`` / ``thumbsize`` (else ""), ``px`` its pixel size when cheaply known, ``md5`` whether its
    md5 is the item's ``fullmd5`` / ``thumbfullmd5`` (else ``other``), ``head256`` whether the md5 of its first 256
    bytes is the item's ``head256md5`` / ``thumbhead256md5`` (None: the item has neither).  {} when it cannot be read."""
    try:
        raw = path.read_bytes()
    except OSError:
        return {}
    data = raw
    version = image_key.dat_version(raw)
    if version:
        account = image_key.account_dir_of(path)
        data = None
        if account is not None:
            try:
                aes, xor = image_key._keys.keys(account, need_aes=version == 2, allow_scan=False)
                data = image_key.decode_v4(raw, aes, xor)
            except Exception:
                data = None
    elif not media._ext_from_magic(raw):
        key = media._infer_xor_key(raw)
        data = bytes(b ^ key for b in raw) if key is not None else None
    if not data:
        return {}
    fmt = media._ext_from_magic(data) or ("wxgf" if data.startswith(b"wxgf") else "other")
    sizes = {int(item.get("datasize") or 0): "datasize", int(item.get("thumbsize") or 0): "thumbsize"}
    digest = hashlib.md5(data).hexdigest()
    md5 = next((name for name in ("fullmd5", "thumbfullmd5") if ids.get(name) == digest), "other")
    heads = [ids.get(name) for name in HINT_IDS if MD5.match(str(ids.get(name) or ""))]
    out = {"fmt": fmt, "bytes": len(data), "is": sizes.get(len(data), "") if len(data) else "", "px": None,
           "md5": md5, "head256": (hashlib.md5(data[:256]).hexdigest() in heads) if heads else None}
    # the NAMES (never a value) of the item's fields that are this stored file's length, its md5 or its first 256
    # bytes' md5: does the record name the rendition WeChat stored under another tag?  (2026-11-26, for the next rule)
    same = {str(len(data)), str(len(raw)), digest, hashlib.md5(data[:256]).hexdigest()}
    named = sorted(_clean_name(name) for name, value in (item.get("fields") or {}).items()
                   if str(value or "").strip().lower() in same)
    if named:
        out["fields"] = named[:6]
    if fmt in ("jpg", "png", "gif", "webp", "bmp"):
        try:
            import io

            from PIL import Image
            with Image.open(io.BytesIO(data)) as picture:
                out["px"] = f"{picture.width}x{picture.height}"
        except Exception:
            pass
    return out


def _rec_facts(parts: tuple, files: list, record: Optional[dict], item: dict, record_at: float, record_m: int,
               digests: dict, rules: dict) -> dict:
    """One 「Rec」 folder as diag tells it (shapes and sizes only): its shape, how many files and of which name shapes
    (``#n`` a number, ``#n_t`` one with ``_t``), when they were written (seconds from the record message), each
    numbered pair (``N``, ``N_t``: their sizes, the thumbnail's bytes beyond the ``thumbsize`` of the picture number
    N stands for counted by pictures ``t_off`` and by items ``t_off_item``, the full file's size over that picture's
    ``datasize`` ``ratio``, whether the full file's md5 is known to be that picture's ``md5``: ``item`` / ``another``
    (another picture's of the record) / ``no`` / None not decoded), the indexings this item lines up in
    (``layout_pick``) and the derivation rules naming it."""
    numbered = _numbered(files)
    pictures = (record or {}).get("pictures") or []
    kinds = dict(_indexings(record)) if record else {}
    owners: dict = {}
    for k, picture in enumerate(pictures):
        for value in _md5s(picture).values():
            owners.setdefault(value, set()).add(k)
    names: collections.Counter = collections.Counter()
    for f in files:
        _, end, bare = _stem(f.name)
        names[("#n" if bare.isascii() and bare.isdigit() and len(bare) <= SHORT_NUMBER else shape(bare)) + end] += 1
    rows = []
    for number in sorted(numbered)[:DIAG_PAIRS_MAX]:
        pair = numbered[number]
        full, thumb = pair.get("full"), pair.get("thumb")
        row = {"n": number, "size": full.size if full else None, "t": thumb.size if thumb else None}
        for key, kind in (("t_off", "picture"), ("t_off_item", "position")):
            slots = kinds.get(kind)
            if slots is None:
                continue
            k = slots[number] if number < len(slots) else None
            thumbsize = int(pictures[k].get("thumbsize") or 0) if k is not None else 0
            row[key] = thumb.size - thumbsize if thumb and thumbsize else None
            if kind == "picture":
                datasize = int(pictures[k].get("datasize") or 0) if k is not None else 0
                row["ratio"] = round(full.size / datasize, 3) if full and datasize else None
                known = digests.get(full.path) if full else None
                row["md5"] = (None if not known else "item" if k is not None and k in owners.get(known, ())
                              else "another" if known in owners else "no")
        rows.append(row)
    lined = []
    if record and record.get("index") is not None:
        for kind, slots in _indexings(record):
            if record["index"] in slots and layout_pick(files, _slot_sizes(record, slots),
                                                        slots.index(record["index"])) is not None:
                lined.append(kind)
    times = [f.mtime - record_at for f in files]
    return {"in": _where(parts, record_m), "files": len(files), "names": dict(names.most_common(DIAG_EXTS_MAX)),
            "dt": [int(min(times)), int(max(times))], "pairs": rows, "pairs_n": len(numbered),
            "lined_up": lined, "derived": sorted(rules.get(_rec_name(parts).lower(), []))[:DIAG_DERIVED_MAX]}


def _stored(scan_files: list, item: dict, record_at: float) -> list:
    """Why a picture not proven may still be on this PC (diag's ``stored``; ``unproven``: any): ``thumb-size`` a file
    of a 「Rec」 folder written after the record message is the item's ``thumbsize`` plus one of THUMB_OVERHEADS (its
    thumbnail, by its exact size); ``rec-after`` a 「Rec」 folder had files written within REC_AFTER_SEC after the
    record message (WeChat wrote a record's pictures then)."""
    thumbsize = int(item.get("thumbsize") or 0)
    after = [f for f in scan_files if _in_rec(f) and f.mtime >= record_at - CLOCK_SLACK_SEC]
    out = []
    if thumbsize > 0 and any(f.size - thumbsize in THUMB_OVERHEADS for f in after):
        out.append("thumb-size")
    if any(f.mtime <= record_at + REC_AFTER_SEC for f in after):
        out.append("rec-after")
    return out


def _layout_diag(scan: _Scan, item: dict, record: Optional[dict], hints: Optional[dict], record_at: float,
                 record_m: int, digests: dict) -> dict:
    """diag's ``stored`` / ``unproven``, ``record`` (the item's place: how many pictures its level has, its index
    among them and among the items), ``rec`` (the 「Rec」 folders written within REC_AFTER_SEC after the record message,
    or lined up with this item, or named by a derivation rule: ``_rec_facts``, the nearest DIAG_REC_MAX) and ``derive``
    (``rules`` tried, the folders a rule names: ``matched``)."""
    stored = _stored(scan.files, item, record_at)
    out: dict = {"stored": stored, "unproven": bool(stored)}
    if record:
        index = record.get("index")
        positions = record.get("positions") or []
        out["record"] = {"pictures": len(record["pictures"]), "index": index, "items": record.get("items"),
                         "position": positions[index] if isinstance(index, int) and index < len(positions) else None}
    sources = derive_sources(item, record, hints)
    rules = derive_rules(sources)
    rows, matched = [], []
    for parts, files in _rec_groups(scan.files, record_at):
        facts = _rec_facts(parts, files, record, item, record_at, record_m, digests, rules)
        soon = any(record_at - CLOCK_SLACK_SEC <= f.mtime <= record_at + REC_AFTER_SEC for f in files)
        if soon or facts["lined_up"] or facts["derived"]:
            rows.append(facts)
        for rule in facts["derived"]:
            matched.append({"rule": rule, "in": facts["in"], "dt": facts["dt"][0], "files": facts["files"]})
    out["rec"] = rows[:DIAG_REC_MAX]
    out["derive"] = {"rules": rules_count(sources), "matched": matched[:DIAG_DERIVED_MAX]}
    return out


def _found_report(scan: _Scan, f: _File, how: str, record: Optional[dict], item: dict, hints: Optional[dict],
                  record_at: float, record_m: int, digests: dict) -> dict:
    """``find``'s ``report`` of a file found: ``how``, the file's shape (``_told``), its number when it is named by
    one (``n``, ``thumb``), the item's place (``record``) and, below a 「Rec」 folder, that folder's ``_rec_facts``
    (``folder``) and the derivation rules tried (``rules``)."""
    _, end, bare = _stem(f.name)
    out = {"how": how, **_told(f, record_at, record_m),
           "n": int(bare) if bare.isascii() and bare.isdigit() and len(bare) <= SHORT_NUMBER else None,
           "thumb": end == "_t"}
    if record:
        index = record.get("index")
        positions = record.get("positions") or []
        out["record"] = {"pictures": len(record["pictures"]), "index": index, "items": record.get("items"),
                         "position": positions[index] if isinstance(index, int) and index < len(positions) else None}
    if _in_rec(f):
        sources = derive_sources(item, record, hints)
        files = [g for g in scan.files if g.folders == f.folders]
        out["folder"] = _rec_facts(f.folders, files, record, item, record_at, record_m, digests,
                                   derive_rules(sources))
        out["rules"] = rules_count(sources)
    return out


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
