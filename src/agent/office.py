"""Reading and filling .xlsx files (and what the .pptx half, ``office_pptx.py``, shares), as pure functions: no model, no network, no agent state.

The rule the tools (``tools/office_tools.py``) are built on: **the model never edits an office file**.  It READS a file as
plain structure (``xlsx_text`` / ``pptx_text``), writes a small plan (which cell, which shape gets which value), and these
functions apply the plan to a COPY and say exactly what they wrote (``fill_xlsx`` / ``fill_pptx``).  The original is only
ever read; the copy is a new file that is never written over another one (``name``, ``name-2`` …).

``openpyxl`` and ``python-pptx`` (and Pillow, which both need) are NOT part of the agent's standard-library-only promise:
they are imported inside the functions that need them (``need``), and a missing one is ONE plain sentence naming the package
and the command (``INSTALL``), never a crash of the rest of the agent.  Python 3.9 floor.  ``defusedxml`` and ``lxml>=5`` are in the
command because they close the XML doors (checked with openpyxl 3.1.5: with defusedxml installed its sheet reader is
``defusedxml``'s ``iterparse``, so a part with a DOCTYPE / entities is refused whatever the system's expat; its ``fromstring`` is
lxml's with ``resolve_entities=False`` and python-pptx's parser too, so external entities are never read).

What a round trip through openpyxl loses was found by test (tests/test_agent_office_xlsx.py, ``test_what_openpyxl_drops``),
not from memory: text boxes and other drawing shapes, sparklines and every other ``extLst`` extension of a sheet (cross-sheet
drop-downs, newer conditional formats), form controls, slicers, embedded objects, threaded comments; charts are written again
from openpyxl's own model (extensions inside a chart go); every formula cell is saved WITHOUT its calculated value.  Images,
merged cells, widths, hidden rows / columns, styles, drop-downs, conditional formats, comments, defined names, tables, other
sheets and cells nobody named survive.  ``xlsx_warnings`` reads the ORIGINAL's package and names what is there, so the
operator is told before a copy goes out.  (python-pptx keeps every part of a deck as it is: office_pptx.py.)
"""

from __future__ import annotations

import datetime
import io
import math
import os
import re
import unicodedata
import warnings
import zipfile
from decimal import Decimal, InvalidOperation
from pathlib import Path
from typing import Any, Dict, List, Optional, Sequence, Tuple

from .phones import INVISIBLE, mask_phones

INSTALL = 'python -m pip install openpyxl python-pptx pillow defusedxml "lxml>=5"'
CELL_CHARS = 2000                 # one value written into a cell / a shape
SHOW_CHARS = 120                  # one value shown to the model
MAX_CELLS, MAX_PICTURES = 400, 30
MAX_FILLS = 400
MAX_COPIES = 30
# What is looked at BEFORE any office library touches a file (``check_package``): a hostile or just sloppy file of a few KB can be
# a zip bomb, a sheet of a million cells, a merge of A2:Z20000 (openpyxl makes one object per merged cell).  Over a bound: one
# plain sentence, nothing parsed.
MAX_UNPACKED = 120 * 1024 * 1024  # the whole package unpacked (as its zip directory declares it)
MAX_SHEET_PART = 30 * 1024 * 1024  # one worksheet's XML
MAX_AREA = 2_000_000              # cells of a sheet's <dimension ref> and, summed, of its <mergeCell ref>s
MAX_SLIDES, MAX_SLIDE_PART = 300, 10 * 1024 * 1024
MAX_PARTS = 20_000                # members of the zip
MAX_COLS, MAX_ROWS_CALL = 80, 500  # what one xlsx_read shows: columns, rows
TOO_LONG = "读这个文件用了太久，停掉了：请店主看一下这个文件（太大，或者里面有毛病）。"
CONTROL = re.compile(r"[\x00-\x09\x0b-\x1f\x7f-\x9f]")
NOT_TEXT = re.compile("[؜​-‏‪-‮⁠-⁩﻿]")
BAD_XML = re.compile("[\ud800-\udfff\ufffe\uffff]")          # (lone surrogates and the two non-characters: no XML file can hold them)
_PLAIN_NUMBER = re.compile(r"^[+-]?(?:\d+(?:\.\d+)?|\.\d+)$")
_CELL = re.compile(r"^([A-Za-z]{1,3})([0-9]{1,7})$")
_UNSAFE_NAME = re.compile(r'[\\/:*?"<>|\x00-\x1f\x7f-\x9f؜‎‏‪-‮⁦-⁩]')
_RESERVED = {"con", "prn", "aux", "nul", "conin$", "conout$", "clock$", *{f"com{i}" for i in range(1, 10)}, *{f"lpt{i}" for i in range(1, 10)}}


def reserved_name(name: Any) -> bool:
    """Is this a Windows device name (``CON``, ``nul``, ``COM1`` …)?  Windows takes it for the device whatever follows the first dot
    (``nul.tar.gz``, ``con.txt``) and whatever spaces stand before the dot (``CON .txt``); superscript digits (``COM¹``) too."""
    first = unicodedata.normalize("NFKC", str(name or "")).split(".")[0].strip(" ").lower()
    return first in _RESERVED


class OfficeError(Exception):
    """A plain Chinese sentence for the model and the operator: what is wrong and what to do.  It may quote words of the file
    (a sheet's name, a cell), so the tools hand it to the model as someone else's words, except ``OfficeMissing``."""


class OfficeMissing(OfficeError):
    """A library is not installed here: one sentence of ours, no word of anybody else's."""


def need(*modules: str):
    """The libraries by name (``openpyxl`` / ``pptx`` / ``PIL``), imported now; ``OfficeError`` with the one sentence when one
    is missing (or blocked: ``sys.modules[name] = None`` makes ``import`` fail the same way)."""
    import importlib
    found = []
    for name in modules:
        try:
            found.append(importlib.import_module(name))
        except ImportError as e:
            missing = str(getattr(e, "name", "") or name).split(".")[0]          # (python-pptx fails on a missing Pillow: name THAT one)
            package = {"pptx": "python-pptx", "PIL": "pillow", "et_xmlfile": "openpyxl"}.get(missing, missing)
            raise OfficeMissing(f"这台电脑还没装 {package}（读写 Office 文件要用）：请店主在这台电脑上运行 {INSTALL}，装好以后再来；"
                              "别的工具不受影响。") from None
    return found[0] if len(found) == 1 else tuple(found)


MAX_PIXELS = 40_000_000


def fresh_picture(path: Path) -> Tuple[bytes, str]:
    """``(bytes, ".png" | ".jpg")``: a NEW picture made from the raster picture at ``path``, decoded and encoded again, so that
    nothing but its pixels goes into a file that is sent on (no EXIF with the place and the camera, no text chunks, no colour
    profile, no appended bytes, no second frame; the EXIF turn is applied first).  A JPEG stays a JPEG, everything else is a PNG.
    ``OfficeMissing`` without Pillow, ``OfficeError`` when it is no picture or too many pixels."""
    need("PIL")
    from PIL import Image, ImageOps
    try:
        with Image.open(path) as source:
            if source.width * source.height > MAX_PIXELS:
                raise OfficeError("这张图太大了（超过 4000 万像素）：换一张小一点的。")
            source.load()
            jpeg = (source.format or "").upper() == "JPEG"
            turned = ImageOps.exif_transpose(source)
            img = turned if turned is not None else source
            if jpeg:
                img = img.convert("RGB")
            elif "A" in img.getbands() or "transparency" in img.info:
                img = img.convert("RGBA")
            elif img.mode not in ("RGB", "L"):
                img = img.convert("RGB")
            fresh = Image.frombytes(img.mode, img.size, img.tobytes())
    except OfficeError:
        raise
    except Exception:                                                   # (Pillow raises several types for a broken or odd picture)
        raise OfficeError(f"{clip(Path(path).name, 40)} 不是能用的图片。") from None
    buffer = io.BytesIO()
    if jpeg:
        fresh.save(buffer, "JPEG", quality=90)
        return buffer.getvalue(), ".jpg"
    fresh.save(buffer, "PNG")
    return buffer.getvalue(), ".png"


# ── small helpers ────────────────────────────────────────────────────────────────────────────────────────────────

def clip(value: Any, limit: int = SHOW_CHARS) -> str:
    """Text for the model: a phone number written anywhere in it is 「（手机号，已遮）」 (read on the whole text, before it is cut:
    never a piece of a number), a newline is 「⏎」, control characters out, cut at ``limit`` with the full length said."""
    text = CONTROL.sub("", mask_phones(str(value)).replace("\r\n", "\n").replace("\r", "\n")).replace("\n", "⏎")
    return text if len(text) <= limit else f"{text[:limit]}…（共 {len(text)} 字）"


def col_letter(index: int) -> str:
    out = ""
    while index > 0:
        index, rest = divmod(index - 1, 26)
        out = chr(65 + rest) + out
    return out


def col_index(letters: str) -> int:
    n = 0
    for ch in letters.upper():
        n = n * 26 + ord(ch) - 64
    return n


def split_cell(address: Any) -> Tuple[int, int]:
    """``(column, row)`` of an address like ``D7``; ``OfficeError`` for anything else (or outside Excel's grid)."""
    found = _CELL.match(str(address or "").strip())
    if not found:
        raise OfficeError(f"「{clip(address, 20)}」不是格子的地址（写成 D7 这样：列字母加行号）。")
    col, row = col_index(found.group(1)), int(found.group(2))
    if not 1 <= col <= 16384 or not 1 <= row <= 1048576:
        raise OfficeError(f"「{found.group(0)}」超出了表格的范围（最多 XFD 列、1048576 行）。")
    return col, row


def parse_ranges(spec: Any, what: str = "rows", cap: int = 100000) -> List[Tuple[int, int]]:
    """``"6-20"``, ``"6"``, ``"3,6-9"`` as ``[(lo, hi)]`` (1-based, both ends in); [] for nothing asked."""
    text = str(spec or "").replace("，", ",").replace("、", ",").replace("－", "-").replace("–", "-").replace("~", "-").strip()
    if not text:
        return []
    out = []
    for part in text.split(","):
        part = part.strip()
        found = re.fullmatch(r"(\d{1,7})(?:\s*-\s*(\d{1,7}))?", part)
        if not found:
            raise OfficeError(f"「{what}」要写成 6-20 或 3,6-9 这样（只写数字和短横线）：{clip(part, 20)} 看不懂。")
        lo = int(found.group(1))
        hi = int(found.group(2) or lo)
        if lo < 1 or hi < lo or hi > cap:
            raise OfficeError(f"「{what}」里的 {part} 不对（要从 1 起，前面的数不大于后面的，最大 {cap}）。")
        out.append((lo, hi))
    return out


def safe_stem(name: Any, fallback: str, limit: int = 80) -> str:
    """A file name WITHOUT its extension that cannot leave its folder, hold a control character or be a reserved Windows name;
    the stem keeps its extension-like tail out (the caller adds the real one)."""
    text = unicodedata.normalize("NFC", str(name or "")).replace("\\", "/").split("/")[-1]
    text = BAD_XML.sub("", _UNSAFE_NAME.sub("", text))
    text = re.sub(r"\s+", " ", text).strip(" .")
    for ext in (".xlsx", ".pptx"):
        if text.lower().endswith(ext):
            text = text[:-len(ext)].strip(" .")
    text = text[:limit].strip(" .")
    if not text or reserved_name(text):
        text = ("_" + text) if text else fallback
    return text


def clean_filename(name: Any, fallback: str = "文件", limit: int = 80) -> str:
    """A file name someone else chose, made safe: no path parts, no control or bidi characters, the extension kept, at most
    ``limit`` characters in all (the stem is cut, never the extension)."""
    text = unicodedata.normalize("NFC", str(name or "")).replace("\\", "/").split("/")[-1]
    text = BAD_XML.sub("", _UNSAFE_NAME.sub("", text))
    text = re.sub(r"\s+", " ", text).strip(" .")
    stem, dot, ext = text.rpartition(".")
    if not dot:
        stem, ext = text, ""
    ext = re.sub(r"[^0-9A-Za-z]", "", ext)[:8].lower()
    stem = stem.strip(" .")
    if not stem or reserved_name(stem):
        stem = ("_" + stem) if stem else fallback
    room = max(1, limit - (len(ext) + 1 if ext else 0))
    stem = stem[:room].strip(" .") or fallback
    return stem + ("." + ext if ext else "")


def shown_name(name: Any, limit: int = 80) -> str:
    """A file name somebody else chose, as it is SHOWN (to the model, fenced, never used as a path): no path part, no control,
    invisible or direction character, one line, a phone number masked, cut at ``limit``."""
    text = unicodedata.normalize("NFC", str(name or "")).replace("\\", "/").split("/")[-1]
    text = "".join(c for c in text if unicodedata.category(c) not in ("Cc", "Cf", "Cs", "Co") and c not in INVISIBLE)
    return clip(re.sub(r"\s+", " ", text).strip() or "（没有名字）", limit)


def reserve(folder: Path, stem: str, ext: str) -> Path:
    """A NEW file ``<stem><ext>`` in ``folder`` (``-2``, ``-3`` … when the name is taken), created empty with mode 0600 and never
    written over another one (``O_EXCL``): the caller fills it."""
    folder.mkdir(parents=True, exist_ok=True)
    for n in range(1, 1000):
        path = folder / f"{stem}{'' if n == 1 else '-' + str(n)}{ext}"
        try:
            fd = os.open(str(path), os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600)
        except FileExistsError:
            continue
        os.close(fd)
        return path
    raise OfficeError("outbox 里同名的文件太多了：换一个名字。")


def unpacked_size(path: Path) -> int:
    try:
        with zipfile.ZipFile(path) as z:
            return sum(i.file_size for i in z.infolist())
    except (zipfile.BadZipFile, OSError):
        raise OfficeError("这个文件打不开：不是一个完整的 Office 文件（旧版 .xls / .ppt 改了后缀，或者没下载完）。") from None


_START = re.compile(rb"<(?:[A-Za-z0-9_.-]+:)?(mergeCell|dimension)(?=[\s/>])")
_REF = re.compile(rb"""\bref\s*=\s*(?:"([^"]{1,64})"|'([^']{1,64})')""")
_AREA = re.compile(r"^\$?([A-Za-z]{1,3})\$?([0-9]{1,8})(?::\$?([A-Za-z]{1,3})\$?([0-9]{1,8}))?$")
_CHUNK, _TAIL, _MAX_TAG = 1 << 20, 4096, 2000


def _too_big(why: str) -> OfficeError:
    return OfficeError(f"这个文件太大（{why}），我不读：请店主看一下。")


def _ref_area(ref: bytes) -> int:
    found = _AREA.match(ref.decode("ascii", "replace").strip())
    if not found:
        return 0
    c1, r1 = col_index(found.group(1)), int(found.group(2))
    c2, r2 = (col_index(found.group(3)), int(found.group(4))) if found.group(3) else (c1, r1)
    return (abs(c2 - c1) + 1) * (abs(r2 - r1) + 1)


def _sheet_areas(z: zipfile.ZipFile, info: zipfile.ZipInfo) -> Tuple[int, int]:
    """``(the area of the sheet's <dimension ref>, the SUM of the areas of its <mergeCell ref>s)`` found by a regex over the part
    read in pieces of 1 MB (a piece starts with the last 4 KB of the one before, so a tag cut by the end of a piece is read whole
    in the next; never more than the part's declared size is read).  A tag of either name that is not closed within 2000 bytes is
    a file nobody made with Excel: refused, never skipped (that would let a padded tag past the count)."""
    dimension = merged = 0
    tail = b""
    with z.open(info) as f:
        while True:
            piece = f.read(_CHUNK)
            data = tail + piece
            last = not piece
            cut = len(data) if last else max(0, len(data) - _TAIL)
            for found in _START.finditer(data):
                if found.start() >= cut and not last:
                    break
                end = data.find(b">", found.start(), found.start() + _MAX_TAG)
                if end < 0:
                    raise OfficeError("这张表的格式不对（有一个标签长得不正常），我不读：请店主看一下这个文件。")
                ref = _REF.search(data, found.start(), end)
                if ref is None:
                    continue
                area = _ref_area(ref.group(1) or ref.group(2))
                if found.group(1) == b"dimension":
                    dimension = max(dimension, area)
                else:
                    merged += area
            if last:
                return dimension, merged
            tail = data[cut:]


def check_package(path: Path, suffix: str, *, snapshot=None) -> None:
    """The file is the kind asked for and not too big to be read here, judged from the zip's own directory and a streamed look at
    each worksheet's ``<dimension>`` / ``<mergeCell>`` tags (no office library, no XML parser): the package unpacks to at most
    ``MAX_UNPACKED``, one worksheet's XML is at most ``MAX_SHEET_PART``, the dimension and the merged cells (summed) cover at most
    ``MAX_AREA`` cells each; a deck has at most ``MAX_SLIDES`` slides, one slide's XML at most ``MAX_SLIDE_PART``.  ``OfficeError``
    with one sentence when not."""
    if path.suffix.lower() != suffix:
        what = {".xlsx": "Excel", ".pptx": "PowerPoint"}[suffix]
        old = {".xlsx": ".xls / .xlsm", ".pptx": ".ppt / .pptm"}[suffix]
        raise OfficeError(f"只能处理 {suffix} 的 {what} 文件（{old} 不行：请店主在 {what} 里另存为 {suffix}）：{clip(path.name, 60)}")
    try:
        with zipfile.ZipFile(snapshot if snapshot is not None else path) as z:
            infos = z.infolist()
            if len(infos) > MAX_PARTS or sum(i.file_size for i in infos) > MAX_UNPACKED:
                raise _too_big("解开以后超过 120 MB")
            if suffix == ".xlsx":
                for info in infos:
                    if not re.match(r"xl/worksheets/[^/]+\.xml$", info.filename):
                        continue
                    if info.file_size > MAX_SHEET_PART:
                        raise _too_big("有一张表的数据超过 30 MB")
                    dimension, merged = _sheet_areas(z, info)
                    if dimension > MAX_AREA:
                        raise _too_big(f"有一张表标着 {dimension} 个格子的范围")
                    if merged > MAX_AREA:
                        raise OfficeError(f"这张表里合并的格子太多（合起来 {merged} 个），我不读：请店主看一下。")
            else:
                slides = [i for i in infos if re.match(r"ppt/slides/slide[0-9]+\.xml$", i.filename)]
                if len(slides) > MAX_SLIDES:
                    raise _too_big(f"{len(slides)} 页，超过 {MAX_SLIDES} 页")
                big = next((i for i in slides if i.file_size > MAX_SLIDE_PART), None)
                if big is not None:
                    raise _too_big("有一页的内容超过 10 MB")
    except (zipfile.BadZipFile, OSError, RuntimeError):
        raise OfficeError("这个文件打不开：不是一个完整的 Office 文件（旧版 .xls / .ppt 改了后缀，或者没下载完）。") from None


def number_text(value: Any) -> str:
    if isinstance(value, float):
        return f"{value:.12g}"
    return str(value)


def plain_number(text: str) -> Optional[Any]:
    """An int or a float for a plain decimal text (``"0.25"``, ``"-5"``), else None (``25%``, ``1,000``, ``=1+1`` are not)."""
    norm = unicodedata.normalize("NFKC", str(text)).strip()
    if not _PLAIN_NUMBER.match(norm):
        return None
    try:
        number = Decimal(norm)
    except InvalidOperation:
        return None
    if number == number.to_integral_value() and "." not in norm:
        return int(number)
    value = float(number)
    return value if math.isfinite(value) else None


# ═════════════════════════════════════════════════ xlsx ═════════════════════════════════════════════════════════════

def xlsx_warnings(path: Path) -> List[str]:
    """What the ORIGINAL holds that a copy saved through openpyxl will not have (or not as it is): one plain sentence each,
    from the package's own parts (so it also works before anything is loaded).  Each line is backed by a test that makes the
    part and shows it gone after a round trip."""
    out: List[str] = []
    with zipfile.ZipFile(path) as z:
        names = z.namelist()

        def text_of(name: str, cap: int = 6_000_000) -> str:
            try:
                with z.open(name) as f:
                    return f.read(cap).decode("utf-8", "replace")
            except (KeyError, OSError):
                return ""

        shapes = sum(len(re.findall(r"<(?:[A-Za-z0-9]+:)?(?:sp|cxnSp|grpSp)[\s>/]", text_of(n)))
                     for n in names if re.match(r"xl/drawings/drawing\d*\.xml$", n))
        if shapes:
            out.append(f"有文本框 / 形状 {shapes} 个（存的副本里没有，原来的位置是空的）")
        charts = [n for n in names if re.match(r"xl/charts/chart\d*\.xml$", n)]
        if charts:
            out.append(f"有图表 {len(charts)} 个（副本里的图表是重新生成的：样子可能有出入，图表里的特殊格式会丢）")
        sheets = [n for n in names if re.match(r"xl/worksheets/sheet\d*\.xml$", n)]
        if any("<extLst" in text_of(n) for n in sheets):
            out.append("有 Excel 2010 以后的扩展（迷你图、引用别的表的下拉、新式条件格式、数据条样式）（副本里没有这些）")
        if any(re.search(r"<f[\s>]", text_of(n)) for n in sheets):
            out.append("有公式（副本里公式还在，但没有算好的值：用 Excel / WPS 打开才会算出来，微信里直接预览可能是空白）")
        if any(n.startswith(("xl/ctrlProps/", "xl/activeX/")) for n in names):
            out.append("有表单控件 / ActiveX（按钮、复选框）（副本里没有）")
        if any(n.startswith(("xl/slicers/", "xl/slicerCaches/", "xl/timelines/")) for n in names):
            out.append("有切片器 / 日程表（副本里没有）")
        if any(n.startswith("xl/embeddings/") for n in names):
            out.append("有嵌入的对象（别的文件放在表里）（副本里没有）")
        if any(n.startswith("xl/threadedComments/") for n in names):
            out.append("有新式的会话批注（副本里没有；老式批注还在）")
        if any(n.startswith("xl/pivotTables/") for n in names):
            out.append("有数据透视表（存成副本以后的样子没验证过：发出去之前请店主打开看一眼）")
        if "xl/vbaProject.bin" in names:
            out.append("有宏（VBA 程序）（副本里没有）")
        if any(n.startswith("xl/richData/") for n in names):
            out.append("有放在单元格里的图片 / 数据类型（副本里这些格子是空的或者出错）")
        elif "xl/metadata.xml" in names:
            out.append("有动态数组 / 数据类型的标记（metadata）（副本里没有）")
        if "xl/connections.xml" in names:
            out.append("有外部数据连接（副本里没有）")
        if any(n.startswith("xl/persons/") for n in names):
            out.append("有批注人的名单（新式会话批注用的）（副本里没有）")
        if any("<legacyDrawingHF" in text_of(n) for n in sheets):
            out.append("页眉 / 页脚里有图（副本里没有）")
    return out


def xlsx_cannot_fill(path: Path) -> str:
    """A sentence when a copy saved through openpyxl would SILENTLY lose what makes the file work (a macro project, pictures
    inside cells): such a file is not filled by the tools at all, the shop fills it by hand; else ``""``."""
    with zipfile.ZipFile(path) as z:
        names = z.namelist()
    what = []
    if "xl/vbaProject.bin" in names:
        what.append("宏（VBA 程序）")
    if any(n.startswith("xl/richData/") for n in names):
        what.append("放在单元格里的图片")
    if not what:
        return ""
    return (f"这份表里有{'和'.join(what)}：存成副本会把它悄悄丢掉，发出去的就不是机构的那份表了。这一份不用 xlsx_fill 填，"
            "请店主自己在 Excel 里填（要读它里面写了什么，还可以用 xlsx_read）。")


def _load_xlsx(path: Path, rich: bool):
    openpyxl = need("openpyxl")
    caught: List[str] = []
    with warnings.catch_warnings(record=True) as seen:
        warnings.simplefilter("always")
        try:
            wb = openpyxl.load_workbook(str(path), rich_text=rich)
        except (OSError, ValueError, KeyError, zipfile.BadZipFile) as e:
            raise OfficeError(f"这个 Excel 打不开（{type(e).__name__}）：可能是加了密码、坏了，或者不是 .xlsx。") from None
        except Exception as e:                                        # (openpyxl raises its own types for a broken file)
            raise OfficeError(f"这个 Excel 读不了（{type(e).__name__}）：可能是加了密码或者文件坏了。") from None
    for item in seen:
        text = str(item.message)
        if "extension is not supported" in text or "not supported" in text:
            caught.append("openpyxl 说：" + clip(text, 80) + "（存副本时会去掉）")
    return wb, caught


def _show(cell: Any, limit: int = SHOW_CHARS) -> Optional[str]:
    """One cell as the model reads it, or None for an empty one; a formula is shown as the formula, never evaluated."""
    value = cell.value
    if value is None:
        return None
    if cell.data_type == "f":
        formula = value if isinstance(value, str) else str(getattr(value, "text", "") or "数组公式")
        return "〔公式 " + clip(formula if formula.startswith("=") else "=" + formula, limit) + "〕"
    if isinstance(value, bool):
        return "TRUE" if value else "FALSE"
    if isinstance(value, datetime.datetime):
        return (value.date().isoformat() if value.time() == datetime.time(0) else value.isoformat(" ", "seconds"))
    if isinstance(value, (datetime.date, datetime.time)):
        return value.isoformat()
    if isinstance(value, (int, float)):
        return mask_phones(number_text(value))
    text = str(value)
    return clip(text, limit) if text.strip() else None


def _columns_hidden(ws) -> List[Tuple[int, int]]:
    spans = []
    for key, dim in ws.column_dimensions.items():
        if getattr(dim, "hidden", False):
            lo = int(dim.min or col_index(key))
            hi = int(dim.max or lo)
            spans.append((lo, hi))
    return sorted(spans)


def _spans_text(spans: Sequence[Tuple[int, int]], letters: bool = False) -> str:
    def one(a: int, b: int) -> str:
        left, right = (col_letter(a), col_letter(b)) if letters else (str(a), str(b))
        return left if a == b else f"{left}-{right}"
    return "、".join(one(a, b) for a, b in spans[:30]) + ("……" if len(spans) > 30 else "")


def _hidden_rows(ws) -> List[Tuple[int, int]]:
    rows = sorted(r for r, dim in ws.row_dimensions.items() if getattr(dim, "hidden", False))
    spans: List[Tuple[int, int]] = []
    for r in rows:
        if spans and spans[-1][1] == r - 1:
            spans[-1] = (spans[-1][0], r)
        else:
            spans.append((r, r))
    return spans


def _choices(dv: Any, wb: Any, ws: Any) -> Optional[List[str]]:
    """The choices of a drop-down: the quoted list in the file, or the cells a range / a defined name points at; None when
    they cannot be read (then nothing is guessed)."""
    formula = str(getattr(dv, "formula1", "") or "").strip()
    if len(formula) >= 2 and formula[0] == formula[-1] == '"':
        return [part.strip() for part in formula[1:-1].split(",")]
    formula = formula[1:] if formula.startswith("=") else formula
    try:
        named = None
        for scope in (getattr(ws, "defined_names", None), getattr(wb, "defined_names", None)):
            if scope is not None and formula in scope:
                named = scope[formula].attr_text
                break
        formula = named or formula
        found = re.match(r"^(?:(?:'((?:[^']|'')+)'|([^'!]+))!)?\$?([A-Za-z]{1,3})\$?(\d+)(?::\$?([A-Za-z]{1,3})\$?(\d+))?$",
                         formula.strip())
        if not found:
            return None
        sheet = (found.group(1) or found.group(2) or "").replace("''", "'")
        target = wb[sheet] if sheet else ws
        c1, r1 = col_index(found.group(3)), int(found.group(4))
        c2, r2 = col_index(found.group(5) or found.group(3)), int(found.group(6) or found.group(4))
        if (c2 - c1 + 1) * (r2 - r1 + 1) > 500:
            return None
        out = []
        for row in target.iter_rows(min_row=r1, max_row=r2, min_col=c1, max_col=c2):
            out.extend(str(c.value).strip() for c in row if c.value is not None and str(c.value).strip())
        return out or None
    except (KeyError, AttributeError, ValueError):
        return None


def _validations(ws: Any, wb: Any) -> List[Tuple[Any, List[Any], Optional[List[str]]]]:
    """``[(validation, [cell ranges], choices | None)]`` of the list drop-downs of a sheet."""
    out = []
    for dv in getattr(ws.data_validations, "dataValidation", None) or []:
        if getattr(dv, "type", None) == "list":
            out.append((dv, list(dv.sqref.ranges), _choices(dv, wb, ws)))
    return out


def _cols(ws: Any) -> int:
    """How many columns are looked at: the sheet's own, at most ``MAX_COLS`` (``iter_rows`` without it makes a cell for every
    column up to the widest one in the sheet: a single cell in XFD makes 16384 per row)."""
    return max(1, min(MAX_COLS, int(ws.max_column or 1)))


def _find_header(ws: Any) -> Optional[Tuple[int, str, bool]]:
    """``(row, why, second level follows)`` of the header row: the first of the top 25 rows with at least three short text cells
    and hardly anything else (a title merged over the columns is not one)."""
    top = min(ws.max_row or 0, 25)
    titles = {r.min_row for r in ws.merged_cells.ranges if r.min_row == r.max_row and r.max_col - r.min_col >= 2}
    scored: List[Tuple[int, int]] = []
    marks: Dict[int, bool] = {}
    for r, row in enumerate(ws.iter_rows(min_row=1, max_row=top, max_col=_cols(ws)), 1):
        texts = others = 0
        for c in row:
            v = c.value
            if v is None or (isinstance(v, str) and not v.strip()):
                continue
            if c.data_type != "f" and isinstance(v, str) and len(v.strip()) <= 40 and not re.fullmatch(r"[\d.,%\s+-]+", v.strip()):
                texts += 1
            else:
                others += 1
        ok = texts >= 3 and texts >= 0.7 * (texts + others) and not (r in titles and texts + others <= 1)
        marks[r] = ok
        if ok:
            scored.append((r, texts))
    if not scored:
        return None
    best = max(t for _, t in scored)
    row, texts = next((r, t) for r, t in scored if t >= 0.6 * best)
    above = row - 1
    why = f"这一行有 {texts} 格短文字、几乎没有数字" + (f"；上面 {above} 行是标题或说明" if above else "")
    return row, why, bool(marks.get(row + 1))


def xlsx_text(path: Path, sheet: str = "", rows: Any = "", max_cells: int = MAX_CELLS) -> str:
    """The workbook as text the model can reason about (see ``tools/office_tools.py`` ``xlsx_read``): the sheets with their used
    ranges, then for the chosen sheet the header it took (and why), the columns, number formats, merged ranges, drop-downs,
    hidden rows / columns, formula columns, images and comments, and the rows asked for as ``A6=…｜B6=…``.  Long text is cut at
    120 characters with its full length said; formulas are shown, never evaluated."""
    check_package(path, ".xlsx")
    wb, caught = _load_xlsx(path, rich=False)
    names = wb.sheetnames
    if sheet:
        if sheet not in names:
            raise OfficeError(f"没有叫「{clip(sheet, 30)}」的工作表。有这些：{'、'.join('「' + clip(n, 30) + '」' for n in names)}")
        ws = wb[sheet]
    else:
        ws = wb.active if wb.active is not None and wb.active.sheet_state == "visible" else next(
            (w for w in wb.worksheets if w.sheet_state == "visible"), wb.worksheets[0])
    lines = [f"文件：{clip(path.name, 60)}（{len(names)} 个工作表）", "工作表："]
    for w in wb.worksheets:
        mark = "（当前读的这一张）" if w is ws else ""
        state = "" if w.sheet_state == "visible" else f"（{'隐藏' if w.sheet_state == 'hidden' else '深度隐藏'}）"
        lines.append(f"- 「{clip(w.title, 30)}」 {w.dimensions}{state}{mark}")
    notes = xlsx_warnings(path) + caught
    if notes:
        lines.append("注意（原件里有这些，用 xlsx_fill 存副本时会丢或者变样）：")
        lines += [f"- {n}" for n in notes]
    lines.append(f"【{clip(ws.title, 30)}】")
    if ws.protection.sheet:
        lines.append("这张表开了保护：锁定的格子不写。")
    header = _find_header(ws)
    if header:
        row, why, second = header
        lines.append(f"表头：第 {row} 行（{why}）" + (f"；下一行（第 {row + 1} 行）也全是短文字，可能是表头的第二层" if second else ""))
        cells = [(c.column, _show(c, 30)) for c in next(ws.iter_rows(min_row=row, max_row=row, max_col=_cols(ws)))]
        lines.append("列：" + "｜".join(f"{col_letter(col)} {text}" for col, text in cells if text)[:1500])
        formats = {}
        for r in range(row + 1, min(row + 4, (ws.max_row or row) + 1)):
            for c in next(ws.iter_rows(min_row=r, max_row=r, max_col=_cols(ws))):
                if c.number_format and c.number_format != "General" and c.column not in formats:
                    formats[c.column] = c.number_format
        if formats:
            lines.append("格式：" + "、".join(f"{col_letter(c)} 列 {f}" for c, f in sorted(formats.items())[:20]))
    else:
        lines.append("表头：没认出来（下面的行照原样列，由你判断哪一行是表头）")
    merged = sorted(ws.merged_cells.ranges, key=lambda r: (r.min_row, r.min_col))
    if merged:
        lines.append("合并的格子：" + "、".join(str(r) for r in merged[:30]) + ("……" if len(merged) > 30 else "") + "（只能写左上角那一格）")
    for dv, ranges, choices in _validations(ws, wb)[:20]:
        where = "、".join(str(r) for r in ranges[:6])
        lines.append(f"下拉 {where}：" + (" / ".join(clip(c, 20) for c in choices[:40]) if choices else "（选项读不出来）"))
    hidden_rows, hidden_cols = _hidden_rows(ws), _columns_hidden(ws)
    if hidden_rows:
        lines.append("隐藏的行：" + _spans_text(hidden_rows))
    if hidden_cols:
        lines.append("隐藏的列：" + _spans_text(hidden_cols, letters=True) + "（里面的格子照常读出来）")
    formulas: Dict[int, List[int]] = {}
    for c in ws._cells.values():
        if c.data_type == "f":
            formulas.setdefault(c.column, []).append(c.row)
    if formulas:
        lines.append("公式：" + "；".join(f"{col_letter(c)} 列 {col_letter(c)}{min(r)}–{col_letter(c)}{max(r)} 共 {len(r)} 格"
                                         for c, r in sorted(formulas.items())[:10]) + "（下面显示的是公式，没有算）")
    images = list(getattr(ws, "_images", []))
    if images:
        where = []
        for img in images[:10]:
            anchor = getattr(img, "anchor", None)
            marker = getattr(anchor, "_from", None)
            where.append(f"{col_letter(marker.col + 1)}{marker.row + 1}" if marker is not None else str(anchor or "?"))
        lines.append(f"图片：{len(images)} 张（不读内容），位置 " + "、".join(where))
    if getattr(ws, "_charts", None):
        lines.append(f"图表：{len(ws._charts)} 个（不读内容）")
    comments = [c for c in ws._cells.values() if c.comment is not None]
    for c in sorted(comments, key=lambda c: (c.row, c.column))[:10]:
        lines.append(f"批注 {c.coordinate}（{clip(c.comment.author or '', 12)}）：{clip(c.comment.text, 100)}")
    spans = parse_ranges(rows)
    if not spans:
        start = header[0] if header else 1
        spans = [(start, start + 15)]
    limit = max(1, min(int(max_cells), 2000))
    hidden_flat = {r for a, b in hidden_rows for r in range(a, b + 1)}
    shown, last, cut_at, row_cap_at, rows_done = 0, (ws.max_row or 1), None, None, 0
    cols = _cols(ws)
    body: List[str] = []
    for lo, hi in spans:
        for r in range(lo, min(hi, last) + 1):
            if rows_done >= MAX_ROWS_CALL:
                row_cap_at = r
                break
            cells = [(c, _show(c)) for c in next(ws.iter_rows(min_row=r, max_row=r, max_col=cols))]
            texts = [f"{c.coordinate}={t}" for c, t in cells if t is not None]
            if shown + len(texts) > limit and shown:
                cut_at = r
                break
            shown += len(texts)
            rows_done += 1
            body.append(("（隐藏行）" if r in hidden_flat else "") + ("｜".join(texts) if texts else f"第 {r} 行：（空）"))
        if cut_at or row_cap_at:
            break
    shown_spans = [(a, min(b, last)) for a, b in spans if a <= last] or spans
    if int(ws.max_column or 0) > MAX_COLS:
        lines.append(f"（这张表有 {ws.max_column} 列，这里只读前 {MAX_COLS} 列：后面的列看不到，要用的话请店主看一下）")
    lines.append(f"读到的行（{'、'.join(f'{a}-{b}' if a != b else str(a) for a, b in shown_spans)}，一共 {shown} 个有内容的格子）：")
    lines += body or ["（这一段没有内容）"]
    if cut_at:
        lines.append(f"（到 {limit} 个格子停了：接着读从第 {cut_at} 行起，rows 写 {cut_at}-{cut_at + 30}）")
    elif row_cap_at:
        lines.append(f"（一次最多读 {MAX_ROWS_CALL} 行，到这里停了：接着读从第 {row_cap_at} 行起，rows 写 {row_cap_at}-{row_cap_at + 30}）")
    elif spans and spans[-1][1] < last and not parse_ranges(rows):
        lines.append(f"（后面还有，到第 {last} 行：用 rows 指定）")
    return "\n".join(lines)


class _Refused(Exception):
    pass


def _value_of(entry: dict) -> Tuple[Any, str, bool]:
    """``(what to write, how it is shown, text guard)`` for one entry's value, or ``_Refused``.  A string is ALWAYS written as
    text (never a formula); one that starts with = + - @ and is not a plain number also gets the quote prefix, so it stays
    text when somebody edits the cell; ``number: true`` writes a plain decimal as a number."""
    value = entry.get("value")
    flag = entry.get("number", False)
    if not isinstance(flag, bool):
        raise _Refused("number 要写 true 或 false")
    if isinstance(value, bool) or value is None or not isinstance(value, (str, int, float)):
        raise _Refused("value 要写成文字或数字（不能是空的、true / false、列表）")
    if isinstance(value, (int, float)):
        if isinstance(value, float) and not math.isfinite(value):
            raise _Refused("这个数不是正常的数")
        if isinstance(value, int) and len(str(abs(value))) > 15:
            raise _Refused("这个数超过 15 位：Excel 存不准（后面几位会变），写成文字")
        return value, number_text(value), False
    text = value.replace("\r\n", "\n").replace("\r", "\n").strip()
    if not text:
        raise _Refused("value 是空的（这里不清格子）")
    if CONTROL.search(text) or NOT_TEXT.search(text) or BAD_XML.search(text):
        raise _Refused("value 里有控制字符、看不见的字符或者存不进文件的字符")
    if len(text) > CELL_CHARS:
        raise _Refused(f"value 太长（{len(text)} 字，一格最多 {CELL_CHARS}）")
    if flag:
        number = plain_number(text)
        if number is None:
            raise _Refused(f"number 为 true 时 value 要是 0.25 这样的小数或整数（「{clip(text, 20)}」不是；25% 要写成 0.25，千分位逗号不要）")
        if isinstance(number, int) and len(str(abs(number))) > 15:
            raise _Refused("这个数超过 15 位：Excel 存不准（后面几位会变），不加 number: true，写成文字")
        return number, number_text(number), False
    guard = text[0] in "=+-@" and plain_number(text) is None
    return text, "「" + clip(text, 60) + "」", guard


def _same(choice: Any, value: Any) -> bool:
    a, b = str(choice).strip(), str(value).strip()
    if a == b:
        return True
    try:
        return float(a) == float(b)
    except ValueError:
        return False


WRAP_CHARS = 18                  # (P11) a written text longer than this, or of several lines, is wrapped and its row made higher
LINE_PT = 15.0                   # … a line of text in points
ROW_MAX_PT = 220.0               # … but a row is never made higher than this for it
PICTURE_ROW_MIN_PT = 95.0        # a picture's rows lower than this together …
PICTURE_ROW_PT = 100.0           # … are raised to this before the picture is fitted in
PICTURE_MIN_PX = 40              # (P13) a picture that would come out smaller than this on its short side …
PICTURE_COL_MAX_CHARS = 28.0     # … gets its column made wider (never narrower), at most to this many characters
LAYOUT_ROW_MAX_PT = 409.0        # (P13) ``layout``: Excel's highest row …
LAYOUT_COL_MAX_CHARS = 100.0     # … and the widest column ``layout`` may ask for
LAYOUT_MAX = 60                  # … and at most this many rows / columns in one call


def _col_px(ws: Any, index: int) -> float:
    for key, dim in ws.column_dimensions.items():
        lo = int(dim.min or col_index(key))
        hi = int(dim.max or lo)
        if lo <= index <= hi and getattr(dim, "customWidth", False) and dim.width:
            return dim.width * 7 + 5
    default = getattr(ws.sheet_format, "defaultColWidth", None) or 8.43
    return default * 7 + 5


def _row_px(ws: Any, index: int) -> float:
    dim = ws.row_dimensions.get(index)
    points = (dim.height if dim is not None and dim.height else None) or getattr(ws.sheet_format, "defaultRowHeight", None) or 15
    return points * 96 / 72


def fill_xlsx(src: Path, folder: Path, out_name: str, sheet: str, cells: Any, pictures: Any = (), layout: Any = None) -> dict:
    """Apply a plan to a COPY of ``src`` saved as a new file in ``folder``; ``{"path", "lines", "card", "refused", "pictures",
    "inserted", "warnings", "written", "unchanged", "layout"}`` (``path`` None when nothing could be written: then no file was
    made; ``card`` the writes with every value in full, ``inserted`` the pictures put in: cell and source path; each is made anew
    from its pixels; ``unchanged`` the cells that already held exactly the value: not written, not called an overwrite;
    ``layout`` what was made higher / wider, one line each).

    The layout follows what is put in (P11): a picture's rows lower than ``PICTURE_ROW_MIN_PT`` are first raised to
    ``PICTURE_ROW_PT`` (the picture keeps all its pixels and is drawn shrunk to the cell); a written text of several lines or
    longer than ``WRAP_CHARS`` is wrapped and its row raised to the lines it takes (at most ``ROW_MAX_PT``).  P13: so is a
    shorter text that is wider than its cell when the cell to its right holds something (or gets something in this plan) or it
    is more than twice as wide (a narrow column of CJK words was cut by its neighbour); a picture that would still come out
    under ``PICTURE_MIN_PX`` on its short side gets its column made wider (at most ``PICTURE_COL_MAX_CHARS``; only a column
    that has a width entry of its own or none at all: one shared by several columns is left alone).  ``layout`` =
    ``{"row_height": {"7": 64}, "col_width": {"C": 24}}`` (the visual critic's rework, applied before anything is written):
    rows at most ``LAYOUT_ROW_MAX_PT`` points, columns at most ``LAYOUT_COL_MAX_CHARS`` characters.  Rows are only ever made
    higher and columns only wider; a ``layout`` alone (no cells, no pictures) still makes a copy.

    ``cells`` = ``[{"cell": "D7", "value": "…", "overwrite": bool, "number": bool}]``; ``pictures`` = ``[{"cell": "B7",
    "path": Path}]`` (the caller has confined the paths).  A structural mistake (no such sheet, a bad address, a cell named
    twice, too many entries) raises ``OfficeError`` and nothing is written; a cell the rules refuse is skipped and listed:
    one that already holds something (unless ``overwrite``, then the old value is in the report), a formula cell (never), a
    cell inside a merged range that is not its top-left one, a locked cell of a protected sheet, a drop-down column given
    something that is not one of its choices.  Everything not named is saved as it was (see the module doc for what openpyxl
    cannot keep, and ``warnings``)."""
    check_package(src, ".xlsx")
    refusal = xlsx_cannot_fill(src)
    if refusal:
        raise OfficeError(refusal)
    rows_asked, cols_asked = _layout_plan(layout)
    if not isinstance(cells, (list, tuple)) or not cells and not pictures and not (rows_asked or cols_asked):
        raise OfficeError("cells 要写成列表：[{\"cell\": \"D7\", \"value\": \"…\"}]。")
    if len(cells) > MAX_CELLS:
        raise OfficeError(f"一次最多 {MAX_CELLS} 格（写了 {len(cells)}）：分几次。")
    if len(pictures or ()) > MAX_PICTURES:
        raise OfficeError(f"一次最多放 {MAX_PICTURES} 张图。")
    plan: List[Tuple[str, dict]] = []
    seen = set()
    for n, entry in enumerate(cells, 1):
        if not isinstance(entry, dict):
            raise OfficeError(f"cells 第 {n} 项要是 {{\"cell\": …, \"value\": …}}。")
        extra = sorted(set(entry) - {"cell", "value", "overwrite", "number"})
        if extra:
            raise OfficeError(f"cells 第 {n} 项里有不认识的项：{'、'.join(extra)}（只有 cell、value、overwrite、number）。")
        col, row = split_cell(entry.get("cell"))
        coord = f"{col_letter(col)}{row}"
        if coord in seen:
            raise OfficeError(f"{coord} 写了两次：每一格只写一次。")
        seen.add(coord)
        plan.append((coord, entry))
    pics: List[Tuple[str, Path]] = []
    for n, entry in enumerate(pictures or (), 1):
        col, row = split_cell(entry.get("cell") if isinstance(entry, dict) else None)
        pics.append((f"{col_letter(col)}{row}", entry["path"]))
    openpyxl = need("openpyxl", "PIL")[0]
    wb, caught = _load_xlsx(src, rich=True)
    if sheet not in wb.sheetnames:
        raise OfficeError(f"没有叫「{clip(sheet, 30)}」的工作表。有这些：{'、'.join('「' + clip(n, 30) + '」' for n in wb.sheetnames)}")
    ws = wb[sheet]
    merges = [(rng.min_col, rng.min_row, rng.max_col, rng.max_row, str(rng)) for rng in ws.merged_cells.ranges]
    layout_lines, layout_skipped = _apply_layout(ws, rows_asked, cols_asked)   # (P13: the critic's rework, before anything is fitted)

    def inside_of(coord: str) -> Optional[str]:
        """``"<top left>（合并格 <range>）"`` when ``coord`` is a merged cell that is not its range's top-left one (looked up for
        the cells of the plan only: a sheet of a million merged cells is not walked)."""
        col, row = split_cell(coord)
        for c1, r1, c2, r2, text in merges:
            if c1 <= col <= c2 and r1 <= row <= r2 and (col, row) != (c1, r1):
                return f"{col_letter(c1)}{r1}（合并格 {text}）"
        return None

    validations = _validations(ws, wb)
    anchored = set()
    for img in getattr(ws, "_images", []):
        marker = getattr(getattr(img, "anchor", None), "_from", None)
        if marker is not None:
            anchored.add(f"{col_letter(marker.col + 1)}{marker.row + 1}")
    lines: List[str] = []
    card: List[str] = []                                  # (the same writes with every value IN FULL: what the card of the operator shows)
    refused: List[str] = list(layout_skipped)
    unchanged: List[str] = []                             # (P11: the cells that already held exactly the value: not written)
    todo: List[Tuple[str, Any, bool]] = []
    protected = bool(ws.protection.sheet)
    for coord, entry in plan:
        why = None
        try:
            value, shown, guard = _value_of(entry)
            cell = ws[coord]
            if inside_of(coord):
                why = f"在合并格里面，只能写它的左上角 {inside_of(coord)}"
            elif cell.data_type == "f":
                why = "这一格是公式，不写"
            elif protected and getattr(cell.protection, "locked", True):
                why = "表有保护，这一格是锁定的，不写"
            else:
                old = _show(cell, 60)
                if old is not None and _unchanged(cell, value):     # (P11: the same thing already there: no write, no "overwrite")
                    unchanged.append(f"{coord}: 「{old}」")
                    continue
                if old is not None and entry.get("overwrite") is not True:
                    why = f"已经有内容「{old}」，没写（要盖掉就在这一项里加 \"overwrite\": true，旧的会写进报告）"
                else:
                    for dv, ranges, choices in validations:
                        if any(coord in r for r in ranges):
                            if choices is None:
                                why = "这一格有下拉，可选项读不出来，没写"
                            elif not any(_same(c, value) for c in choices):
                                why = "这一格是下拉，只能填：" + " / ".join(clip(c, 20) for c in choices[:12]) + f"（「{clip(value, 20)}」不是）"
                            break
            if why is None:
                lines.append(f"{coord}: " + (f"「{old}」 → {shown}（覆盖了原来的内容）" if old is not None else f"(空) → {shown}"))
                full = ("「" + value.replace("\n", "⏎") + "」") if isinstance(value, str) else shown
                card.append(f"{coord}: " + (f"「{old}」 → {full}（覆盖了原来的内容）" if old is not None else f"(空) → {full}"))
                todo.append((coord, value, guard))
        except _Refused as e:
            why = str(e)
        if why:
            refused.append(f"{coord}：{why}")
    picture_lines: List[str] = []
    placed: List[Tuple[str, Any]] = []
    inserted: List[dict] = []
    for coord, path in pics:
        why = None
        cell = ws[coord]
        if inside_of(coord):
            why = f"在合并格里面，只能放在它的左上角 {inside_of(coord)}"
        elif coord in anchored:
            why = "这一格已经有一张图了，没放"
        elif cell.data_type == "f" or _show(cell, 20) is not None:
            why = f"这一格已经有内容「{_show(cell, 20)}」，没放"
        else:
            data, _ = fresh_picture(path)                 # (only the pixels go into the file)
            img = openpyxl.drawing.image.Image(io.BytesIO(data))
            raised = _room_for_picture(ws, coord)         # (P11: a row of 15 pt would make a hat a 20×20 dot)
            width, height = _fit_box(ws, coord, img.width, img.height)
            wider = ""
            if min(width, height) < PICTURE_MIN_PX:       # (P13: a narrow column still makes a dot: it is made wider)
                wider = _widen_for_picture(ws, coord, img.width, img.height)
                if wider:
                    width, height = _fit_box(ws, coord, img.width, img.height)
                    layout_lines.append(f"第 {wider} 列拉宽了好放 {coord} 的图")
            img.width, img.height = width, height
            placed.append((coord, img))
            inserted.append({"cell": coord, "path": str(path)})
            small = "（格子很小，图只有 %d×%d 像素：要大一点请店主在 Excel 里拉大这一行 / 列）" % (width, height) if min(width, height) < 30 else ""
            taller = f"，第 {raised} 行拉高了好放图" if raised else ""
            taller += f"，第 {wider} 列拉宽了" if wider else ""
            picture_lines.append(f"{coord}: 放了图 {clip(path.name, 40)}（{width}×{height} 像素，缩到格子里{taller}）{small}")
        if why:
            refused.append(f"{coord}（图 {clip(path.name, 40)}）：{why}")
    if not todo and not placed and not layout_lines:
        return {"path": None, "lines": [], "card": [], "refused": refused, "pictures": [], "inserted": [], "warnings": [], "written": 0,
                "unchanged": unchanged, "layout": []}
    planned = {coord for coord, _, _ in todo}
    for coord, value, guard in todo:
        cell = ws[coord]
        cell.value = value
        if isinstance(value, str):
            cell.data_type = "s"                      # (a string is text, whatever it starts with: never a formula)
            if guard:
                cell.quotePrefix = True
            if "\n" in value or len(value) > WRAP_CHARS or _cut_by_width(ws, coord, value, planned):
                _wrap(openpyxl, ws, cell, coord, value)   # (P11: read whole when the file opens; P13: also a narrow cell's)
    for coord, img in placed:
        ws.add_image(img, coord)
    out = reserve(folder, safe_stem(out_name, "副本"), ".xlsx")
    try:
        wb.save(str(out))
        check, _ = _load_xlsx(out, rich=True)
        back = check[sheet]
        for coord, value, guard in todo:
            got = back[coord].value
            if (str(got) != str(value)) if isinstance(value, str) else (got != value):
                raise OfficeError(f"存下来以后读回 {coord} 对不上：这份副本不能用，已经删掉。")
    except BaseException:
        try:
            out.unlink()
        except OSError:
            pass
        raise
    try:
        os.chmod(str(out), 0o600)
    except OSError:
        pass
    return {"path": out, "lines": lines, "card": card, "refused": refused, "pictures": picture_lines, "inserted": inserted,
            "warnings": xlsx_warnings(src) + caught, "written": len(todo), "unchanged": unchanged, "layout": layout_lines}


def _unchanged(cell: Any, value: Any) -> bool:
    """The cell already holds ``value`` (a formula never does): a text as text (spaces at the ends aside); a number, or a
    plain-number text, as the number a number cell holds (that cell is left a number)."""
    old = cell.value
    if old is None or cell.data_type == "f" or isinstance(old, bool) or isinstance(value, bool):
        return False
    if isinstance(old, str):
        return isinstance(value, str) and old.replace("\r\n", "\n").strip() == value.strip()
    if not isinstance(old, (int, float)):
        return False                                      # (a date, a time, rich text: written only on purpose)
    number = plain_number(value) if isinstance(value, str) else value
    return number is not None and float(number) == float(old)


def _box(ws: Any, coord: str) -> Tuple[int, int, int, int]:
    """``(first col, first row, last col, last row)`` of the cell, or of the merged range it heads."""
    col, row = split_cell(coord)
    for rng in ws.merged_cells.ranges:
        if (rng.min_col, rng.min_row) == (col, row):
            return col, row, rng.max_col, rng.max_row
    return col, row, col, row


def _row_pt(ws: Any, index: int) -> float:
    dim = ws.row_dimensions.get(index)
    return float((dim.height if dim is not None and dim.height else None) or getattr(ws.sheet_format, "defaultRowHeight", None) or 15)


def _room_for_picture(ws: Any, coord: str) -> int:
    """A picture's rows lower than ``PICTURE_ROW_MIN_PT`` together: its first row raised so the box is
    ``PICTURE_ROW_PT`` high (rows are only ever made higher, never lower); the row raised, or 0."""
    col, row, _, last = _box(ws, coord)
    high = sum(_row_pt(ws, r) for r in range(row, last + 1))
    if high >= PICTURE_ROW_MIN_PT:
        return 0
    ws.row_dimensions[row].height = _row_pt(ws, row) + (PICTURE_ROW_PT - high)
    return row


def text_units(text: str) -> int:
    """How wide a text is in Excel's character widths: a CJK (wide / full-width) character counts two."""
    return sum(2 if unicodedata.east_asian_width(ch) in ("W", "F") else 1 for ch in str(text))


def box_chars(ws: Any, coord: str) -> float:
    """How many character widths fit across the cell (or the merged range it heads), at least 4."""
    col, _, last_col, _ = _box(ws, coord)
    return max(4.0, sum((_col_px(ws, c) - 5) / 7 for c in range(col, last_col + 1)))


def wrapped_lines(text: str, chars: float) -> int:
    """The lines a wrapped text takes in ``chars`` character widths (each of its own lines at least one)."""
    return sum(max(1, math.ceil(text_units(part) / max(chars, 1.0))) for part in str(text).split("\n"))


def box_points(ws: Any, coord: str) -> float:
    """How high the cell (or the merged range it heads) is, in points."""
    _, row, _, last_row = _box(ws, coord)
    return sum(_row_pt(ws, r) for r in range(row, last_row + 1))


def _wrap(openpyxl: Any, ws: Any, cell: Any, coord: str, value: str) -> None:
    """Wrap the cell's text (centred up and down, the rest of its alignment kept) and make its row high enough for the lines
    the text takes in the cell's width (a CJK character counts two), at most ``ROW_MAX_PT``; never lower."""
    old = cell.alignment
    cell.alignment = openpyxl.styles.Alignment(horizontal=old.horizontal, vertical="center", wrap_text=True,
                                               shrink_to_fit=False, indent=old.indent, text_rotation=old.text_rotation)
    _, row, _, _ = _box(ws, coord)
    need = min(ROW_MAX_PT, wrapped_lines(value, box_chars(ws, coord)) * LINE_PT + 4)
    have = box_points(ws, coord)
    if need > have:
        ws.row_dimensions[row].height = _row_pt(ws, row) + (need - have)


def _right_filled(ws: Any, coord: str, planned: Any = ()) -> bool:
    """Does the cell right of ``coord`` (or of the merged range it heads) hold something now, or get something in this plan?
    (Looked up without making a cell: ``ws.cell`` would add one to the sheet.)"""
    _, row, last_col, _ = _box(ws, coord)
    if f"{col_letter(last_col + 1)}{row}" in planned:
        return True
    right = ws._cells.get((row, last_col + 1))
    return right is not None and right.value is not None and str(right.value).strip() != ""


def _cut_by_width(ws: Any, coord: str, value: str, planned: Any = ()) -> bool:
    """(P13) A one-line text wider than its cell that would be cut where it stands: the cell to its right holds something
    (or gets something in this plan), or the text is more than twice the cell's width."""
    if "\n" in value:
        return False
    units, room = text_units(value), box_chars(ws, coord)
    if units <= room:
        return False
    return units > 2 * room or _right_filled(ws, coord, planned)


def _own_col_dim(ws: Any, index: int) -> Any:
    """The width entry of column ``index`` that can be changed alone: its own (made when it has none), or None when one entry
    covers it together with other columns (changing that would change them too; splitting it is not done here)."""
    covering = []
    for key, dim in ws.column_dimensions.items():
        lo = int(dim.min or col_index(key))
        hi = int(dim.max or lo)
        if lo <= index <= hi:
            covering.append((dim, lo, hi))
    if not covering:
        return ws.column_dimensions[col_letter(index)]
    if len(covering) == 1 and covering[0][1] == covering[0][2] == index:
        return covering[0][0]
    return None


def _widen_for_picture(ws: Any, coord: str, width: int, height: int) -> str:
    """(P13) Make the picture's first column wide enough for the picture to fill its box's height (at most
    ``PICTURE_COL_MAX_CHARS``; only ever wider): the column's letter, or "" when nothing was changed."""
    col, row, last_col, last_row = _box(ws, coord)
    box_h = sum(_row_px(ws, r) for r in range(row, last_row + 1))
    want = width * min(1.0, box_h / max(height, 1))
    others = sum(_col_px(ws, c) for c in range(col + 1, last_col + 1))
    chars = min(PICTURE_COL_MAX_CHARS, (want - others - 5) / 7)
    if chars <= (_col_px(ws, col) - 5) / 7 + 0.01:
        return ""
    dim = _own_col_dim(ws, col)
    if dim is None:
        return ""
    dim.width = round(chars, 2)
    return col_letter(col)


def _layout_plan(layout: Any) -> Tuple[List[Tuple[int, float]], List[Tuple[str, float]]]:
    """``layout`` as asked (``{"row_height": {"7": 64}, "col_width": {"C": 24}}``): ``([(row, points)], [(letter, chars)])``;
    ``OfficeError`` for anything else (nothing is written then)."""
    if layout in (None, {}):
        return [], []
    if not isinstance(layout, dict) or set(layout) - {"row_height", "col_width"}:
        raise OfficeError("layout 写成 {\"row_height\": {\"7\": 64}, \"col_width\": {\"C\": 24}}（行高写磅数，列宽写字数；只会调高 / 调宽）。")
    rows: List[Tuple[int, float]] = []
    cols: List[Tuple[str, float]] = []
    for key, out, cap, word in (("row_height", rows, LAYOUT_ROW_MAX_PT, "磅"), ("col_width", cols, LAYOUT_COL_MAX_CHARS, "字宽")):
        part = layout.get(key) or {}
        if not isinstance(part, dict) or len(part) > LAYOUT_MAX:
            raise OfficeError(f"layout.{key} 要写成对象（最多 {LAYOUT_MAX} 项）。")
        for name, value in part.items():
            if isinstance(value, bool) or not isinstance(value, (int, float)) or not math.isfinite(value) or not 0 < value <= cap:
                raise OfficeError(f"layout.{key} 的 {clip(name, 10)} 要写 0 到 {cap:g} 的{word}数。")
            text = str(name).strip()
            if key == "row_height":
                if not re.fullmatch(r"[1-9][0-9]{0,6}", text) or int(text) > 1048576:
                    raise OfficeError(f"layout.row_height 的「{clip(name, 10)}」要写行号（如 \"7\"）。")
                out.append((int(text), float(value)))
            else:
                if not re.fullmatch(r"[A-Za-z]{1,3}", text) or col_index(text) > 16384:
                    raise OfficeError(f"layout.col_width 的「{clip(name, 10)}」要写列字母（如 \"C\"）。")
                out.append((text.upper(), float(value)))
    return rows, cols


def _apply_layout(ws: Any, rows: List[Tuple[int, float]], cols: List[Tuple[str, float]]) -> Tuple[List[str], List[str]]:
    """Make the rows higher / the columns wider as asked (never lower, never narrower): ``(one line per change, what was left
    alone)``: a column whose width entry is shared with other columns is not changed."""
    lines: List[str] = []
    skipped: List[str] = []
    for row, points in rows:
        old = _row_pt(ws, row)
        if points > old + 0.01:
            ws.row_dimensions[row].height = round(points, 2)
            lines.append(f"第 {row} 行 {old:g} → {points:g} 磅")
    for letter, chars in cols:
        index = col_index(letter)
        old = (_col_px(ws, index) - 5) / 7
        if chars <= old + 0.01:
            continue
        dim = _own_col_dim(ws, index)
        if dim is None:
            skipped.append(f"第 {letter} 列（版面）：跟旁边的列共用一个宽度，没有改（要宽一点请店主在 Excel 里拉）")
            continue
        dim.width = round(chars, 2)
        lines.append(f"第 {letter} 列 {old:.1f} → {chars:g} 字宽")
    return lines, skipped


def _fit_box(ws: Any, coord: str, width: int, height: int) -> Tuple[int, int]:
    """A picture's size in pixels, shrunk (never stretched, never enlarged) to fit its cell, or the merged range it heads."""
    col, row = split_cell(coord)
    c2, r2 = col, row
    for rng in ws.merged_cells.ranges:
        if (rng.min_col, rng.min_row) == (col, row):
            c2, r2 = rng.max_col, rng.max_row
    box_w = sum(_col_px(ws, c) for c in range(col, c2 + 1))
    box_h = sum(_row_px(ws, r) for r in range(row, r2 + 1))
    scale = min(box_w / max(width, 1), box_h / max(height, 1), 1.0)
    return max(1, int(width * scale)), max(1, int(height * scale))
