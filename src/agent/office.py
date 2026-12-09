"""Reading and filling .xlsx / .pptx files, as pure functions: no model, no network, no agent state.

The rule the tools (``tools/office_tools.py``) are built on: **the model never edits an office file**.  It READS a file as
plain structure (``xlsx_text`` / ``pptx_text``), writes a small plan (which cell, which shape gets which value), and these
functions apply the plan to a COPY and say exactly what they wrote (``fill_xlsx`` / ``fill_pptx``).  The original is only
ever read; the copy is a new file that is never written over another one (``name``, ``name-2`` …).

``openpyxl`` and ``python-pptx`` (and Pillow, which both need) are NOT part of the agent's standard-library-only promise:
they are imported inside the functions that need them (``need``), and a missing one is ONE plain sentence naming the package
and the command (``INSTALL``), never a crash of the rest of the agent.  Python 3.9 floor.

What a round trip through openpyxl loses was found by test (tests/test_agent_office_xlsx.py, ``test_what_openpyxl_drops``),
not from memory: text boxes and other drawing shapes, sparklines and every other ``extLst`` extension of a sheet (cross-sheet
drop-downs, newer conditional formats), form controls, slicers, embedded objects, threaded comments; charts are written again
from openpyxl's own model (extensions inside a chart go); every formula cell is saved WITHOUT its calculated value.  Images,
merged cells, widths, hidden rows / columns, styles, drop-downs, conditional formats, comments, defined names, tables, other
sheets and cells nobody named survive.  ``xlsx_warnings`` reads the ORIGINAL's package and names what is there, so the
operator is told before a copy goes out; python-pptx keeps every part of a deck as it is (nothing is dropped, tested).
"""

from __future__ import annotations

import copy
import datetime
import math
import os
import re
import unicodedata
import warnings
import zipfile
from decimal import Decimal, InvalidOperation
from pathlib import Path
from typing import Any, Dict, List, Optional, Sequence, Tuple

INSTALL = "python -m pip install openpyxl python-pptx pillow"
CELL_CHARS = 2000                 # one value written into a cell / a shape
SHOW_CHARS = 120                  # one value shown to the model
MAX_CELLS, MAX_PICTURES = 400, 30
MAX_FILLS = 400
MAX_COPIES = 30
MAX_UNPACKED = 300 * 1024 * 1024  # a package that unpacks to more than this is not read (a zip bomb)
_CONTROL = re.compile(r"[\x00-\x09\x0b-\x1f\x7f-\x9f]")
_NOT_TEXT = re.compile("[؜​-‏‪-‮⁠-⁩﻿]")
_PLAIN_NUMBER = re.compile(r"^[+-]?(?:\d+(?:\.\d+)?|\.\d+)$")
_CELL = re.compile(r"^([A-Za-z]{1,3})([0-9]{1,7})$")
_UNSAFE_NAME = re.compile(r'[\\/:*?"<>|\x00-\x1f\x7f-\x9f؜‎‏‪-‮⁦-⁩]')
_RESERVED = {"con", "prn", "aux", "nul", *{f"com{i}" for i in range(1, 10)}, *{f"lpt{i}" for i in range(1, 10)}}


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
        except ImportError:
            package = {"pptx": "python-pptx", "PIL": "pillow"}.get(name, name)
            raise OfficeMissing(f"这台电脑还没装 {package}（读写 Office 文件要用）：请店主在这台电脑上运行 {INSTALL}，装好以后再来；"
                              "别的工具不受影响。") from None
    return found[0] if len(found) == 1 else tuple(found)


# ── small helpers ────────────────────────────────────────────────────────────────────────────────────────────────

def clip(value: Any, limit: int = SHOW_CHARS) -> str:
    """Text for the model: a newline is 「⏎」, control characters out, cut at ``limit`` with the full length said."""
    text = _CONTROL.sub("", str(value).replace("\r\n", "\n").replace("\r", "\n")).replace("\n", "⏎")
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
    text = _UNSAFE_NAME.sub("", text)
    text = re.sub(r"\s+", " ", text).strip(" .")
    for ext in (".xlsx", ".pptx"):
        if text.lower().endswith(ext):
            text = text[:-len(ext)].strip(" .")
    text = text[:limit].strip(" .")
    if not text or text.split(".")[0].lower() in _RESERVED:
        text = ("_" + text) if text else fallback
    return text


def clean_filename(name: Any, fallback: str = "文件", limit: int = 80) -> str:
    """A file name someone else chose, made safe: no path parts, no control or bidi characters, the extension kept, at most
    ``limit`` characters in all (the stem is cut, never the extension)."""
    text = unicodedata.normalize("NFC", str(name or "")).replace("\\", "/").split("/")[-1]
    text = _UNSAFE_NAME.sub("", text)
    text = re.sub(r"\s+", " ", text).strip(" .")
    stem, dot, ext = text.rpartition(".")
    if not dot:
        stem, ext = text, ""
    ext = re.sub(r"[^0-9A-Za-z]", "", ext)[:8].lower()
    stem = stem.strip(" .")
    if not stem or stem.lower() in _RESERVED:
        stem = ("_" + stem) if stem else fallback
    room = max(1, limit - (len(ext) + 1 if ext else 0))
    stem = stem[:room].strip(" .") or fallback
    return stem + ("." + ext if ext else "")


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


def check_package(path: Path, suffix: str) -> None:
    if path.suffix.lower() != suffix:
        what = {".xlsx": "Excel", ".pptx": "PowerPoint"}[suffix]
        old = {".xlsx": ".xls / .xlsm", ".pptx": ".ppt / .pptm"}[suffix]
        raise OfficeError(f"只能处理 {suffix} 的 {what} 文件（{old} 不行：请店主在 {what} 里另存为 {suffix}）：{clip(path.name, 60)}")
    if unpacked_size(path) > MAX_UNPACKED:
        raise OfficeError("这个文件解开以后太大了（超过 300 MB）：不读。")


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
    return out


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
        return number_text(value)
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


def _find_header(ws: Any) -> Optional[Tuple[int, str, bool]]:
    """``(row, why, second level follows)`` of the header row: the first of the top 25 rows with at least three short text cells
    and hardly anything else (a title merged over the columns is not one)."""
    top = min(ws.max_row or 0, 25)
    titles = {r.min_row for r in ws.merged_cells.ranges if r.min_row == r.max_row and r.max_col - r.min_col >= 2}
    scored: List[Tuple[int, int]] = []
    marks: Dict[int, bool] = {}
    for r, row in enumerate(ws.iter_rows(min_row=1, max_row=top), 1):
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
        cells = [(c.column, _show(c, 30)) for c in next(ws.iter_rows(min_row=row, max_row=row))]
        lines.append("列：" + "｜".join(f"{col_letter(col)} {text}" for col, text in cells if text)[:1500])
        formats = {}
        for r in range(row + 1, min(row + 4, (ws.max_row or row) + 1)):
            for c in next(ws.iter_rows(min_row=r, max_row=r)):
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
    shown, last, cut_at = 0, (ws.max_row or 1), None
    body: List[str] = []
    for lo, hi in spans:
        for r in range(lo, min(hi, last) + 1):
            cells = [(c, _show(c)) for c in next(ws.iter_rows(min_row=r, max_row=r))]
            texts = [f"{c.coordinate}={t}" for c, t in cells if t is not None]
            if shown + len(texts) > limit and shown:
                cut_at = r
                break
            shown += len(texts)
            body.append(("（隐藏行）" if r in hidden_flat else "") + ("｜".join(texts) if texts else f"第 {r} 行：（空）"))
        if cut_at:
            break
    shown_spans = [(a, min(b, last)) for a, b in spans if a <= last] or spans
    lines.append(f"读到的行（{'、'.join(f'{a}-{b}' if a != b else str(a) for a, b in shown_spans)}，一共 {shown} 个有内容的格子）：")
    lines += body or ["（这一段没有内容）"]
    if cut_at:
        lines.append(f"（到 {limit} 个格子停了：接着读从第 {cut_at} 行起，rows 写 {cut_at}-{cut_at + 30}）")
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
        return value, number_text(value), False
    text = value.replace("\r\n", "\n").replace("\r", "\n").strip()
    if not text:
        raise _Refused("value 是空的（这里不清格子）")
    if _CONTROL.search(text) or _NOT_TEXT.search(text):
        raise _Refused("value 里有控制字符或看不见的字符")
    if len(text) > CELL_CHARS:
        raise _Refused(f"value 太长（{len(text)} 字，一格最多 {CELL_CHARS}）")
    if flag:
        number = plain_number(text)
        if number is None:
            raise _Refused(f"number 为 true 时 value 要是 0.25 这样的小数或整数（「{clip(text, 20)}」不是；25% 要写成 0.25，千分位逗号不要）")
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


def fill_xlsx(src: Path, folder: Path, out_name: str, sheet: str, cells: Any, pictures: Any = ()) -> dict:
    """Apply a plan to a COPY of ``src`` saved as a new file in ``folder``; ``{"path", "lines", "refused", "pictures",
    "warnings", "written"}`` (``path`` None when nothing could be written: then no file was made).

    ``cells`` = ``[{"cell": "D7", "value": "…", "overwrite": bool, "number": bool}]``; ``pictures`` = ``[{"cell": "B7",
    "path": Path}]`` (the caller has confined the paths).  A structural mistake (no such sheet, a bad address, a cell named
    twice, too many entries) raises ``OfficeError`` and nothing is written; a cell the rules refuse is skipped and listed:
    one that already holds something (unless ``overwrite``, then the old value is in the report), a formula cell (never), a
    cell inside a merged range that is not its top-left one, a locked cell of a protected sheet, a drop-down column given
    something that is not one of its choices.  Everything not named is saved as it was (see the module doc for what openpyxl
    cannot keep, and ``warnings``)."""
    check_package(src, ".xlsx")
    if not isinstance(cells, (list, tuple)) or not cells and not pictures:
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
    inside: Dict[str, str] = {}
    for rng in ws.merged_cells.ranges:
        top = f"{col_letter(rng.min_col)}{rng.min_row}"
        for r in range(rng.min_row, rng.max_row + 1):
            for c in range(rng.min_col, rng.max_col + 1):
                if (r, c) != (rng.min_row, rng.min_col):
                    inside[f"{col_letter(c)}{r}"] = f"{top}（合并格 {rng}）"
    validations = _validations(ws, wb)
    anchored = set()
    for img in getattr(ws, "_images", []):
        marker = getattr(getattr(img, "anchor", None), "_from", None)
        if marker is not None:
            anchored.add(f"{col_letter(marker.col + 1)}{marker.row + 1}")
    lines: List[str] = []
    refused: List[str] = []
    todo: List[Tuple[str, Any, bool]] = []
    protected = bool(ws.protection.sheet)
    for coord, entry in plan:
        why = None
        try:
            value, shown, guard = _value_of(entry)
            cell = ws[coord]
            if coord in inside:
                why = f"在合并格里面，只能写它的左上角 {inside[coord]}"
            elif cell.data_type == "f":
                why = "这一格是公式，不写"
            elif protected and getattr(cell.protection, "locked", True):
                why = "表有保护，这一格是锁定的，不写"
            else:
                old = _show(cell, 60)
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
                todo.append((coord, value, guard))
        except _Refused as e:
            why = str(e)
        if why:
            refused.append(f"{coord}：{why}")
    picture_lines: List[str] = []
    placed: List[Tuple[str, Any]] = []
    for coord, path in pics:
        why = None
        cell = ws[coord]
        if coord in inside:
            why = f"在合并格里面，只能放在它的左上角 {inside[coord]}"
        elif coord in anchored:
            why = "这一格已经有一张图了，没放"
        elif cell.data_type == "f" or _show(cell, 20) is not None:
            why = f"这一格已经有内容「{_show(cell, 20)}」，没放"
        else:
            img = openpyxl.drawing.image.Image(str(path))
            width, height = _fit_box(ws, coord, img.width, img.height)
            img.width, img.height = width, height
            placed.append((coord, img))
            small = "（格子很小，图只有 %d×%d 像素：要大一点请店主在 Excel 里拉大这一行 / 列）" % (width, height) if min(width, height) < 30 else ""
            picture_lines.append(f"{coord}: 放了图 {clip(path.name, 40)}（{width}×{height} 像素，缩到格子里）{small}")
        if why:
            refused.append(f"{coord}（图 {clip(path.name, 40)}）：{why}")
    if not todo and not placed:
        return {"path": None, "lines": [], "refused": refused, "pictures": [], "warnings": [], "written": 0}
    for coord, value, guard in todo:
        cell = ws[coord]
        cell.value = value
        if isinstance(value, str):
            cell.data_type = "s"                      # (a string is text, whatever it starts with: never a formula)
            if guard:
                cell.quotePrefix = True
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
    return {"path": out, "lines": lines, "refused": refused, "pictures": picture_lines,
            "warnings": xlsx_warnings(src) + caught, "written": len(todo)}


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


# ═════════════════════════════════════════════════ pptx ═════════════════════════════════════════════════════════════

_REL_NS = "{http://schemas.openxmlformats.org/officeDocument/2006/relationships}"
_HANDLE = re.compile(r"^s(\d{1,3})#(\d{1,3}(?:\.\d{1,3})*)$", re.I)
_TABLE_CELL = re.compile(r"^r(\d{1,3})c(\d{1,3})$", re.I)
_COPY_WHY = {"chart": "图表", "diagramData": "SmartArt", "diagramLayout": "SmartArt", "diagramColors": "SmartArt",
             "diagramQuickStyle": "SmartArt", "video": "视频", "audio": "音频", "media": "视频或音频", "oleObject": "嵌入的对象",
             "package": "嵌入的文件", "comments": "批注", "vmlDrawing": "老式的控件或批注", "slide": "指向别的页的链接"}


def _load_pptx(path: Path):
    pptx = need("pptx")
    check_package(path, ".pptx")
    try:
        return pptx.Presentation(str(path))
    except Exception as e:                                             # (python-pptx raises several types for a broken package)
        raise OfficeError(f"这个 PPT 打不开（{type(e).__name__}）：可能加了密码、文件坏了，或者不是 .pptx。") from None


def _cm(emu: Any) -> str:
    return "?" if emu is None else f"{emu / 360000:.1f}"


def _walk(shapes: Any, prefix: str = ""):
    """``(index path, shape, the collection it sits in)`` for every shape, groups followed (``2.1`` = first shape of group 2)."""
    from pptx.enum.shapes import MSO_SHAPE_TYPE
    for i, shape in enumerate(shapes, 1):
        path = f"{prefix}{i}"
        yield path, shape, shapes
        try:
            is_group = shape.shape_type == MSO_SHAPE_TYPE.GROUP
        except NotImplementedError:
            is_group = False
        if is_group:
            yield from _walk(shape.shapes, path + ".")


def _kind(shape: Any) -> Tuple[str, str]:
    """``(key, Chinese name)`` of what a shape is."""
    from pptx.enum.shapes import MSO_SHAPE_TYPE
    try:
        shape_type = shape.shape_type
    except NotImplementedError:
        shape_type = None
    if shape_type == MSO_SHAPE_TYPE.GROUP:
        return "group", "组合"
    if getattr(shape, "has_table", False):
        return "table", "表格"
    if getattr(shape, "has_chart", False):
        return "chart", "图表"
    if shape_type == MSO_SHAPE_TYPE.PICTURE:
        return "picture", "图片"
    if shape_type in (MSO_SHAPE_TYPE.MEDIA,):
        return "media", "视频 / 音频"
    if getattr(shape, "is_placeholder", False):
        try:
            name = shape.placeholder_format.type.name.lower()
        except (AttributeError, ValueError):
            name = "?"
        if name == "picture" or hasattr(shape, "image"):
            return "picture", f"图片（占位符 {name}）"
        return "placeholder", f"占位符 {name}"
    if shape_type == MSO_SHAPE_TYPE.TEXT_BOX:
        return "textbox", "文本框"
    if getattr(shape, "has_text_frame", False):
        return "shape", "形状（带文字）"
    return "other", "其他"


def _paragraphs(text_frame: Any) -> List[str]:
    return [p.text.replace("\x0b", "⏎") for p in text_frame.paragraphs]


def _pptx_slide_text(slide: Any, number: int) -> List[str]:
    out = [f"第 {number} 页（版式：{clip(slide.slide_layout.name, 30)}）"]
    for path, shape, _ in _walk(slide.shapes):
        key, word = _kind(shape)
        place = f"位置 左 {_cm(shape.left)} 上 {_cm(shape.top)} 宽 {_cm(shape.width)} 高 {_cm(shape.height)} 厘米"
        out.append(f"  s{number}#{path}「{clip(shape.name, 30)}」{word}｜{place}")
        if key == "table":
            table = shape.table
            out[-1] += f"｜{len(table.rows)} 行 × {len(table.columns)} 列"
            for r, row in enumerate(table.rows, 1):
                cells = []
                for c, cell in enumerate(row.cells, 1):
                    if cell.is_spanned:
                        continue
                    span = f"（横跨 {cell.span_width} 列）" if cell.is_merge_origin and cell.span_width > 1 else ""
                    cells.append(f"r{r}c{c}={clip(cell.text, 80)}{span}")
                out.append("    " + "｜".join(cells))
        elif key == "picture":
            try:
                width, height = shape.image.size
                out[-1] += f"｜原图 {width}×{height} 像素"
            except (AttributeError, ValueError, KeyError):
                out[-1] += "｜（还没有图）"
        elif getattr(shape, "has_text_frame", False) and key != "group":
            for n, text in enumerate(_paragraphs(shape.text_frame)[:12], 1):
                out.append(f"    ¶{n} " + (clip(text) if text.strip() else "（空）"))
    if slide.has_notes_slide and slide.notes_slide.notes_text_frame is not None:
        notes = slide.notes_slide.notes_text_frame.text.strip()
        if notes:
            out.append("  备注：" + clip(notes, 200))
    return out


def pptx_text(path: Path, slides: Any = "", budget: int = 14000) -> str:
    """The deck as text (see ``tools/office_tools.py`` ``pptx_read``): per slide its layout, every shape with its handle
    (``s3#2`` = slide 3, shape 2; ``s3#2.1`` = the first shape of the group 2), kind, position, its text paragraph by paragraph,
    a table's cells as ``r1c1=…``, a picture's size, the notes."""
    prs = _load_pptx(path)
    total = len(prs.slides)
    spans = parse_ranges(slides, "slides", cap=2000) or [(1, total)]
    wanted = [n for a, b in spans for n in range(a, min(b, total) + 1)]
    if not wanted:
        raise OfficeError(f"这个 PPT 一共 {total} 页，没有你要的那几页。")
    lines = [f"文件：{clip(path.name, 60)}（共 {total} 页）"]
    used = len(lines[0])
    for n in wanted:
        chunk = _pptx_slide_text(prs.slides[n - 1], n)
        used += sum(len(x) + 1 for x in chunk)
        if used > budget and len(lines) > 1:
            lines.append(f"（太长了，读到第 {n - 1} 页：接着读用 slides 写 {n}-{min(total, n + 5)}）")
            break
        lines += chunk
    return "\n".join(lines)


def _slide_copy_refusal(slide: Any) -> Optional[str]:
    from pptx.opc.constants import RELATIONSHIP_TYPE as RT
    allowed = {RT.SLIDE_LAYOUT, RT.IMAGE, RT.HYPERLINK, RT.NOTES_SLIDE, RT.TAGS}
    for rel in slide.part.rels.values():
        if rel.reltype not in allowed:
            tail = rel.reltype.rsplit("/", 1)[-1]
            return _COPY_WHY.get(tail, f"「{tail}」这种内容")
    return None


def _duplicate_slide(prs: Any, index: int) -> Any:
    """A copy of slide ``index`` (0-based) appended to the deck: its shapes (deep copies), its background, transition and timing,
    and the relationships its XML points at (pictures, links), the ids rewritten to the new slide's.  The picture FILES are shared
    with the template, as PowerPoint's own duplicate does.  Notes are not copied.  Refuses a slide with things it cannot copy
    faithfully (charts, media, SmartArt, embedded objects, comments)."""
    from pptx.opc.constants import RELATIONSHIP_TYPE as RT
    src = prs.slides[index]
    why = _slide_copy_refusal(src)
    if why:
        raise OfficeError(f"第 {index + 1} 页里有{why}，复制不了（复制出来会不准）：请店主在 PowerPoint 里自己复制这一页，再来填。")
    new = prs.slides.add_slide(src.slide_layout)
    ids: Dict[str, str] = {}
    for rid, rel in list(src.part.rels.items()):
        if rel.reltype in (RT.SLIDE_LAYOUT, RT.NOTES_SLIDE):
            continue
        ids[rid] = (new.part.relate_to(rel.target_ref, rel.reltype, is_external=True) if rel.is_external
                    else new.part.relate_to(rel.target_part, rel.reltype))
    root, origin = new._element, src._element
    tree, source_tree = root.cSld.spTree, origin.cSld.spTree           # (the new slide's shape tree OBJECT stays: python-pptx caches it)
    for child in list(tree):
        tree.remove(child)
    for child in source_tree:
        tree.append(copy.deepcopy(child))
    for child in list(root.cSld):
        if child is not tree:
            root.cSld.remove(child)
    for child in origin.cSld:
        if child is not source_tree:
            (root.cSld.insert(0, copy.deepcopy(child)) if child.tag.endswith("}bg") else root.cSld.append(copy.deepcopy(child)))
    for child in list(root):
        if child is not root.cSld:
            root.remove(child)
    for child in origin:
        if child is not origin.cSld:
            root.append(copy.deepcopy(child))
    for key, value in origin.attrib.items():
        root.set(key, value)
    for key, value in origin.cSld.attrib.items():
        root.cSld.set(key, value)
    for element in root.iter():
        for key, value in list(element.attrib.items()):
            if key.startswith(_REL_NS) and value in ids:
                element.set(key, ids[value])
    return new


def _check_rels(prs: Any) -> None:
    """Every relationship id a slide's XML points at exists in the slide's relationships (a copy that lost one would not open)."""
    for number, slide in enumerate(prs.slides, 1):
        rels = slide.part.rels
        for element in slide._element.iter():
            for key, value in element.attrib.items():
                if key.startswith(_REL_NS) and value not in rels:
                    raise OfficeError(f"第 {number} 页里有一处图片或链接找不到它的文件：这份副本不能用，没有保存。")


def _fit(box_w: int, box_h: int, width: int, height: int) -> Tuple[int, int]:
    scale = min(box_w / max(width, 1), box_h / max(height, 1))
    return max(1, int(width * scale)), max(1, int(height * scale))


def _set_paragraph(p: Any, line: str) -> None:
    """The paragraph's text becomes ``line`` in its FIRST run (that run's font, size and colour stay); the other runs, breaks and
    fields of the paragraph go.  A paragraph with no run gets one that carries what its end-of-paragraph mark says."""
    from pptx.oxml.ns import qn
    for tag in ("a:br", "a:fld"):
        for element in p.findall(qn(tag)):
            p.remove(element)
    runs = p.findall(qn("a:r"))
    if runs:
        run = runs[0]
        for extra in runs[1:]:
            p.remove(extra)
    else:
        run = p.makeelement(qn("a:r"), {})
        end = p.find(qn("a:endParaRPr"))
        if end is not None:
            props = copy.deepcopy(end)
            props.tag = qn("a:rPr")
            run.append(props)
            end.addprevious(run)
        else:
            p.append(run)
    t = run.find(qn("a:t"))
    if t is None:
        t = run.makeelement(qn("a:t"), {})
        run.append(t)
    t.text = line


def _set_text(text_frame: Any, text: str) -> None:
    from pptx.oxml.ns import qn
    body = text_frame._txBody
    lines = text.split("\n")
    paras = body.findall(qn("a:p"))
    while len(paras) < len(lines):
        clone = copy.deepcopy(paras[-1])
        paras[-1].addnext(clone)
        paras.append(clone)
    for extra in paras[len(lines):]:
        body.remove(extra)
    for p, line in zip(paras, lines):
        _set_paragraph(p, line)


def _find_shape(prs: Any, handle: Any) -> Tuple[Any, Any, str]:
    """``(slide, shape, the collection it sits in)`` of a handle, or ``OfficeError``."""
    found = _HANDLE.match(str(handle or "").strip())
    if not found:
        raise OfficeError(f"「{clip(handle, 20)}」不是形状的编号（写成 s5#2：第 5 页的第 2 个形状；pptx_read 里每个形状前面都有）")
    page, path = int(found.group(1)), found.group(2)
    if not 1 <= page <= len(prs.slides):
        raise OfficeError(f"{found.group(0)}：这个 PPT 没有第 {page} 页（现在一共 {len(prs.slides)} 页）")
    slide = prs.slides[page - 1]
    for where, shape, parent in _walk(slide.shapes):
        if where == path:
            return slide, shape, parent
    raise OfficeError(f"{found.group(0)}：第 {page} 页上没有这个形状")


def fill_pptx(src: Path, folder: Path, out_name: str, copy_slide: Any, fills: Any) -> dict:
    """Apply a plan to a COPY of ``src`` saved as a new file in ``folder``: ``{"path", "lines", "copied", "slides"}``.

    ``copy_slide`` = ``{"slide": 4, "times": 3}`` or None: slide 4 is duplicated 3 times, the copies standing right after it (the
    handles of ``fills`` count the slides of the deck AFTER that).  ``fills`` = ``[{"shape": "s5#2", "text": "…"}]``
    (a text box / placeholder / shape: the first run's formatting stays, ``\\n`` starts a new paragraph),
    ``{"shape": "s5#7", "cell": "r2c3", "text": "…"}`` (a table cell) or ``{"shape": "s5#4", "picture": Path}`` (replace a picture
    keeping its box: fit inside, centred, never stretched).  ALL of it is checked before anything is written: one handle that
    does not exist, one shape that cannot take that, and nothing is made."""
    if not isinstance(fills, (list, tuple)) or (not fills and not copy_slide):
        raise OfficeError("fills 要写成列表：[{\"shape\": \"s5#2\", \"text\": \"…\"}]。")
    if len(fills) > MAX_FILLS:
        raise OfficeError(f"一次最多 {MAX_FILLS} 处（写了 {len(fills)}）：分几次。")
    if copy_slide is not None:
        if not isinstance(copy_slide, dict) or set(copy_slide) - {"slide", "times"}:
            raise OfficeError("copy_slide 写成 {\"slide\": 4, \"times\": 3}（复制第 4 页 3 份）。")
        for key in ("slide", "times"):
            v = copy_slide.get(key)
            if isinstance(v, bool) or not isinstance(v, int) or v < 1:
                raise OfficeError(f"copy_slide 的 {key} 要是 1 以上的整数。")
        if copy_slide["times"] > MAX_COPIES:
            raise OfficeError(f"一次最多复制 {MAX_COPIES} 份。")
    need("pptx", "PIL")
    prs = _load_pptx(src)
    copied = ""
    if copy_slide:
        at, times = copy_slide["slide"], copy_slide["times"]
        if at > len(prs.slides):
            raise OfficeError(f"这个 PPT 没有第 {at} 页（一共 {len(prs.slides)} 页）。")
        if len(prs.slides) + times > 400:
            raise OfficeError("复制以后页数太多了（超过 400 页）。")
        ids = prs.slides._sldIdLst
        for k in range(1, times + 1):
            _duplicate_slide(prs, at - 1)
            made = ids[-1]
            ids.remove(made)
            ids.insert(at - 1 + k, made)
        copied = (f"复制了第 {at} 页 {times} 份：新的是第 {'、'.join(str(at + k) for k in range(1, times + 1))} 页"
                  f"（原来第 {at + 1} 页起的往后顺延 {times} 页）")
    work: List[Tuple[Any, Any, Any, dict, str]] = []
    problems: List[str] = []
    seen = set()
    for n, entry in enumerate(fills, 1):
        label = f"fills 第 {n} 项"
        try:
            if not isinstance(entry, dict):
                raise OfficeError(f"{label}要是 {{\"shape\": …, \"text\": …}}")
            extra = sorted(set(entry) - {"shape", "text", "cell", "picture"})
            if extra:
                raise OfficeError(f"{label}里有不认识的项：{'、'.join(extra)}")
            if ("text" in entry) == ("picture" in entry):
                raise OfficeError(f"{label}：text 和 picture 写一样（写文字用 text，换图用 picture）")
            slide, shape, parent = _find_shape(prs, entry.get("shape"))
            key, word = _kind(shape)
            handle = str(entry["shape"]).strip().lower()
            where = (handle, str(entry.get("cell") or "").lower())
            if where in seen:
                raise OfficeError(f"{handle} 写了两次：每一处只写一次")
            seen.add(where)
            if "picture" in entry:
                if key != "picture":
                    raise OfficeError(f"{handle} 是{word}，不是图片：换图只能换图片的框")
                path = entry["picture"]
                if not isinstance(path, Path) or not path.is_file():
                    raise OfficeError(f"{handle}：找不到要换上去的图")
                try:
                    from PIL import Image
                    with Image.open(path) as img:
                        img.verify()
                except Exception:
                    raise OfficeError(f"{handle}：{clip(path.name, 40)} 不是能用的图片") from None
            else:
                text = entry["text"]
                if not isinstance(text, str):
                    raise OfficeError(f"{handle}：text 要写成文字")
                text = text.replace("\r\n", "\n").replace("\r", "\n")
                if _CONTROL.search(text) or _NOT_TEXT.search(text):
                    raise OfficeError(f"{handle}：文字里有控制字符或看不见的字符")
                if len(text) > CELL_CHARS:
                    raise OfficeError(f"{handle}：文字太长（{len(text)} 字，一处最多 {CELL_CHARS}）")
                if key == "table":
                    found = _TABLE_CELL.match(str(entry.get("cell") or "").strip())
                    if not found:
                        raise OfficeError(f"{handle} 是表格：要写 cell（r2c3 = 第 2 行第 3 列）")
                    r, c = int(found.group(1)), int(found.group(2))
                    table = shape.table
                    if not (1 <= r <= len(table.rows) and 1 <= c <= len(table.columns)):
                        raise OfficeError(f"{handle} 只有 {len(table.rows)} 行 {len(table.columns)} 列，没有 r{r}c{c}")
                    if table.cell(r - 1, c - 1).is_spanned:
                        raise OfficeError(f"{handle} 的 r{r}c{c} 在合并格里面，只能写合并格左上角那一格")
                elif entry.get("cell"):
                    raise OfficeError(f"{handle} 是{word}，不是表格：不用写 cell")
                elif not getattr(shape, "has_text_frame", False) or key in ("group", "picture"):
                    raise OfficeError(f"{handle} 是{word}，写不了文字")
            work.append((slide, shape, parent, entry, key))
        except OfficeError as e:
            problems.append(str(e))
    if problems:
        raise OfficeError("有对不上的，什么都没写：\n" + "\n".join("- " + p for p in problems[:20]) + ("\n……" if len(problems) > 20 else ""))
    lines: List[str] = []
    for slide, shape, parent, entry, key in work:
        label = f"{str(entry['shape']).strip().lower()}「{clip(shape.name, 30)}」"
        if "picture" in entry:
            _replace_picture(slide, shape, parent, entry["picture"])
            lines.append(f"{label}: 图片换成 {clip(entry['picture'].name, 40)}（放在原来的框里，缩到框内居中）")
            continue
        text = entry["text"].replace("\r\n", "\n").replace("\r", "\n")
        if key == "table":
            found = _TABLE_CELL.match(str(entry["cell"]).strip())
            frame = shape.table.cell(int(found.group(1)) - 1, int(found.group(2)) - 1).text_frame
            label += f" r{found.group(1)}c{found.group(2)}"
        else:
            frame = shape.text_frame
        old = "\n".join(_paragraphs(frame))
        _set_text(frame, text)
        lines.append(f"{label}: " + (f"「{clip(old, 60)}」" if old.strip() else "(空)") + f" → 「{clip(text, 60)}」")
    _check_rels(prs)
    out = reserve(folder, safe_stem(out_name, "副本"), ".pptx")
    try:
        prs.save(str(out))
        back = _load_pptx(out)
        if len(back.slides) != len(prs.slides):
            raise OfficeError("存下来以后页数对不上：这份副本不能用，已经删掉。")
        _check_rels(back)
        for slide, shape, parent, entry, key in work:
            if "text" not in entry:
                continue
            _, again, _ = _find_shape(back, entry["shape"])
            frame = (again.table.cell(int(_TABLE_CELL.match(entry["cell"].strip()).group(1)) - 1,
                                      int(_TABLE_CELL.match(entry["cell"].strip()).group(2)) - 1).text_frame
                     if key == "table" else again.text_frame)
            if "\n".join(_paragraphs(frame)) != entry["text"].replace("\r\n", "\n").replace("\r", "\n"):
                raise OfficeError(f"存下来以后读回 {entry['shape']} 对不上：这份副本不能用，已经删掉。")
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
    return {"path": out, "lines": lines, "copied": copied, "slides": len(prs.slides)}


def _replace_picture(slide: Any, old: Any, parent: Any, path: Path) -> None:
    """A new picture in the old one's box (fit inside, centred, never stretched) at the old one's place in the stacking order,
    carrying its name; the old one goes (and its file relationship when nothing else uses it)."""
    from PIL import Image
    with Image.open(path) as img:
        width, height = img.size
    left, top, box_w, box_h = old.left, old.top, old.width, old.height
    w, h = _fit(box_w, box_h, width, height)
    name = old.name
    new = parent.add_picture(str(path), left + (box_w - w) // 2, top + (box_h - h) // 2, w, h)
    old._element.addprevious(new._element)
    new.name = name
    try:
        slide.part.drop_rel(old._element.blip_rId)               # (before the element goes: only an id nothing else uses is dropped)
    except (AttributeError, KeyError):
        pass
    old._element.getparent().remove(old._element)
