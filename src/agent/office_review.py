"""What the visual critic sees of a copy a fill tool made (P13): review pictures and the layout faults, made in the office CHILD only.

``office_worker.py`` is the only module that imports this one (``op: review_xlsx`` / ``review_pptx``; a test checks that nothing
else does), so the libraries it reaches stay in that child with its wall-clock limit: openpyxl and python-pptx come through
``office`` / ``office_pptx`` (the two modules that load them), Pillow is imported inside the functions that draw, and no import
statement here names a package outside the standard library.

``review_xlsx``: the sheet as Excel lays it out, from the file's own row heights, column widths, wrapping, merged ranges and the
pictures' anchors (the same arithmetic as ``office._wrap`` / ``office._fit_box``, so what the fill raised is what is measured):

* ``cramped``: a wrapped text needs more lines than its row is high (an explicit height, or a cell of ours: a viewer that does
  not fit rows by itself, WeChat's preview, shows the first lines only);
* ``cut``: a one-line text wider than its cell with something in the cell to its right (it stops where that cell starts);
* ``no_wrap``: a text of several lines in a cell that does not wrap (it opens as one line);
* ``tiny_picture``: a picture smaller than ``min_picture_px`` on its short side (a hat as a dot);
* ``pending``: 待定 / 待确认 / TBD / 待补 left in a cell; ``placeholder``: a template's sample words (示例、例：、请填写、XXX) in a
  cell of ours; ``hidden``: a cell of ours in a hidden row or column.

The picture is LibreOffice's when it is installed (``soffice --headless --convert-to pdf``, then PyMuPDF or ``pdftoppm`` for the
first pages, or LibreOffice's own PNG of the first page), else a Pillow drawing of the same measurements; a sheet with faults
also gets that drawing with every fault framed red and numbered, and the list under it.

``review_pptx``: the copy's slides as ``office_pptx.preview_pptx`` renders them, and the faults of the shapes the fill wrote:
``overflow`` (the text needs more height than its box: estimated from the box, the insets, the font size and the characters),
``tiny_picture``, ``pending``, ``placeholder`` (a template's sample words, 「XXX」「示例」, left on a page of ours); and of the deck:
``blank_slide`` (no text, no picture: an unfilled template page; or only labels with nothing after their colon),
``duplicate_slide`` (a copy made by this fill whose text is the template's own) and ``template_left`` (the page the copies were
made from, with nothing of ours on it: the empty template is still in the deck).

Every fault is ``{"code", "where", <numbers>, "ours": bool}``; a cell's words leave the child only as the header names and the
values of the rows of ours, at most 40 characters each with phone numbers masked (``office.clip``).  Python 3.9 floor.
"""

from __future__ import annotations

import io
import math
import os
import re
import shutil
import subprocess
import tempfile
from pathlib import Path
from typing import Any, Dict, List, Optional, Sequence, Set, Tuple

from . import office, office_pptx

ROW_CAP, COL_CAP = 2000, 80                       # the part of a sheet that is measured (a form is far smaller)
REGION_ROWS, REGION_COLS = 80, 26                 # … and drawn
DRAW_MAX_W, DRAW_MAX_H = 1800, 2600
HEAD_W, HEAD_H, LEGEND_LINE = 40, 22, 22
LEGEND_MAX = 18
VALUE_CHARS = 40
PENDING = re.compile(r"待定|待确认|待补|\bTBD\b", re.I)
PLACEHOLDER = re.compile(r"示例|^例[：:]|请填写|请输入|[Xx]{3,}")
LABEL_ONLY = re.compile(r"^[^：:\n]{1,16}[：:]\s*$")
EMU_PER_PT, EMU_PER_PX = 12700, 9525
FONTS = ("/System/Library/Fonts/PingFang.ttc", "/System/Library/Fonts/Hiragino Sans GB.ttc",
         "/System/Library/Fonts/STHeiti Light.ttc", "/System/Library/Fonts/Supplemental/Songti.ttc",
         "/System/Library/Fonts/Supplemental/Arial Unicode.ttf", "/Library/Fonts/Arial Unicode.ttf",
         "C:\\Windows\\Fonts\\msyh.ttc", "C:\\Windows\\Fonts\\simhei.ttf", "C:\\Windows\\Fonts\\simsun.ttc",
         "/usr/share/fonts/opentype/noto/NotoSansCJK-Regular.ttc", "/usr/share/fonts/truetype/wqy/wqy-microhei.ttc",
         "/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf")
SOFFICE = ("soffice", "libreoffice", "/Applications/LibreOffice.app/Contents/MacOS/soffice",
           "C:\\Program Files\\LibreOffice\\program\\soffice.exe")


# ── shared: LibreOffice, fonts, the review folder ───────────────────────────────────────────────────────────────

def soffice() -> str:
    """LibreOffice's command on this computer, or ""."""
    for name in SOFFICE:
        found = shutil.which(name) or (name if os.path.isabs(name) and os.path.isfile(name) else "")
        if found:
            return found
    return ""


def native_pages(src: Path, folder: Path, stem: str, pages: int = 2, timeout: float = 90.0) -> List[str]:
    """The first ``pages`` pages of ``src`` as LibreOffice prints them, as PNGs ``<stem>-第N页.png`` in ``folder``; [] when
    LibreOffice is not installed or anything on the way fails (the Pillow drawing is used then).  A profile of its own in a
    temporary folder, so a LibreOffice the person has open is neither used nor disturbed."""
    exe = soffice()
    if not exe:
        return []
    try:
        with tempfile.TemporaryDirectory() as tmp:
            profile = Path(tmp, "profile").resolve().as_uri()
            base = [exe, f"-env:UserInstallation={profile}", "--headless", "--norestore"]
            subprocess.run(base + ["--convert-to", "pdf", "--outdir", tmp, str(Path(src).resolve())],
                           check=True, capture_output=True, timeout=timeout)
            pdf = next(Path(tmp).glob("*.pdf"), None)
            out: List[str] = []
            if pdf is not None:
                out = _pdf_pages(pdf, folder, stem, pages, timeout)
            if not out:                                             # (no PDF reader here: LibreOffice's own picture of page 1)
                subprocess.run(base + ["--convert-to", "png", "--outdir", tmp, str(Path(src).resolve())],
                               check=True, capture_output=True, timeout=timeout)
                png = next(Path(tmp).glob("*.png"), None)
                if png is not None:
                    target = folder / f"{stem}-第1页.png"
                    shutil.copyfile(str(png), str(target))
                    out = [str(target)]
            return out
    except Exception:                                               # (a LibreOffice that hangs, crashes or refuses: drawn instead)
        return []


def _pdf_pages(pdf: Path, folder: Path, stem: str, pages: int, timeout: float) -> List[str]:
    out: List[str] = []
    try:
        import fitz                                                  # (PyMuPDF, when it is installed)
        doc = fitz.open(str(pdf))
        try:
            for n, page in enumerate(doc, 1):
                if n > pages:
                    break
                target = folder / f"{stem}-第{n}页.png"
                page.get_pixmap(matrix=fitz.Matrix(1.5, 1.5), alpha=False).save(str(target))
                out.append(str(target))
        finally:
            doc.close()
        return out
    except Exception:
        pass
    exe = shutil.which("pdftoppm")
    if not exe:
        return []
    try:
        with tempfile.TemporaryDirectory() as tmp:
            subprocess.run([exe, "-png", "-r", "110", "-f", "1", "-l", str(pages), str(pdf), str(Path(tmp, "p"))],
                           check=True, capture_output=True, timeout=timeout)
            for n, png in enumerate(sorted(Path(tmp).glob("p*.png")), 1):
                target = folder / f"{stem}-第{n}页.png"
                shutil.copyfile(str(png), str(target))
                out.append(str(target))
    except Exception:
        return []
    return out


def font(size: int):
    from PIL import ImageFont
    for path in FONTS:
        if os.path.exists(path):
            try:
                return ImageFont.truetype(path, size)
            except OSError:
                continue
    return ImageFont.load_default()


def _length(fnt: Any, text: str) -> float:
    try:
        return float(fnt.getlength(text))
    except Exception:
        return 7.0 * office.text_units(text) / 1.2


def clean_folder(folder: Path) -> Path:
    """The review folder of one copy, made and emptied of the pictures of an earlier review."""
    folder.mkdir(parents=True, exist_ok=True)
    for old in folder.glob("*.png"):
        try:
            old.unlink()
        except OSError:
            pass
    return folder


# ═════════════════════════════════════════════════ xlsx ═════════════════════════════════════════════════════════════

def _hidden(ws: Any) -> Tuple[Set[int], Set[int]]:
    rows = {r for a, b in office._hidden_rows(ws) for r in range(a, b + 1)}
    cols = {c for a, b in office._columns_hidden(ws) for c in range(a, min(b, COL_CAP + 40) + 1)}
    return rows, cols


def _merged(ws: Any) -> Tuple[Dict[Tuple[int, int], Tuple[int, int]], Set[Tuple[int, int]]]:
    """``({(row, col) of a top-left: (last row, last col)}, {(row, col) inside a range but not its top-left})``."""
    heads, inside = {}, set()
    for rng in ws.merged_cells.ranges:
        if (rng.max_row - rng.min_row + 1) * (rng.max_col - rng.min_col + 1) > 5000:
            continue
        heads[(rng.min_row, rng.min_col)] = (rng.max_row, rng.max_col)
        for r in range(rng.min_row, rng.max_row + 1):
            for c in range(rng.min_col, rng.max_col + 1):
                if (r, c) != (rng.min_row, rng.min_col):
                    inside.add((r, c))
    return heads, inside


def _coord(cell_or_text: Any) -> str:
    try:
        col, row = office.split_cell(cell_or_text)
    except office.OfficeError:
        return ""
    return f"{office.col_letter(col)}{row}"


def _picture_box(ws: Any, img: Any, col_x, row_y) -> Optional[Tuple[str, float, float, float, float]]:
    """``(cell, left, top, width, height)`` of a picture in sheet pixels, from its anchor (a string for one added in this
    process, a one-cell / two-cell / absolute anchor for one read from a file); None when it cannot be told."""
    anchor = getattr(img, "anchor", None)
    try:
        if isinstance(anchor, str):
            col, row = office.split_cell(anchor)
            return f"{office.col_letter(col)}{row}", col_x(col), row_y(row), float(img.width), float(img.height)
        start = getattr(anchor, "_from", None)
        if start is not None:
            col, row = int(start.col) + 1, int(start.row) + 1
            left = col_x(col) + int(start.colOff or 0) / EMU_PER_PX
            top = row_y(row) + int(start.rowOff or 0) / EMU_PER_PX
            ext = getattr(anchor, "ext", None)
            end = getattr(anchor, "to", None)
            if ext is not None and getattr(ext, "cx", None):
                width, height = int(ext.cx) / EMU_PER_PX, int(ext.cy) / EMU_PER_PX
            elif end is not None:
                right = col_x(int(end.col) + 1) + int(end.colOff or 0) / EMU_PER_PX
                bottom = row_y(int(end.row) + 1) + int(end.rowOff or 0) / EMU_PER_PX
                width, height = right - left, bottom - top
            else:
                width, height = float(img.width), float(img.height)
            return f"{office.col_letter(col)}{row}", left, top, max(0.0, width), max(0.0, height)
        pos, ext = getattr(anchor, "pos", None), getattr(anchor, "ext", None)
        if pos is not None and ext is not None:
            left, top = int(pos.x) / EMU_PER_PX, int(pos.y) / EMU_PER_PX
            return "", left, top, int(ext.cx) / EMU_PER_PX, int(ext.cy) / EMU_PER_PX
    except (AttributeError, TypeError, ValueError, office.OfficeError):
        return None
    return None


def _positions(ws: Any, hidden_rows: Set[int], hidden_cols: Set[int], cols: int, rows: int):
    """``col_x(c)`` / ``row_y(r)``: where column ``c`` / row ``r`` starts, in sheet pixels (hidden ones are 0 wide)."""
    xs, ys = [0.0], [0.0]
    for c in range(1, cols + 2):
        xs.append(xs[-1] + (0.0 if c in hidden_cols else office._col_px(ws, c)))
    for r in range(1, rows + 2):
        ys.append(ys[-1] + (0.0 if r in hidden_rows else office._row_px(ws, r)))

    def col_x(c: int) -> float:
        c = max(1, c)
        return xs[c - 1] if c - 1 < len(xs) else xs[-1] + (c - len(xs)) * office._col_px(ws, c)

    def row_y(r: int) -> float:
        r = max(1, r)
        return ys[r - 1] if r - 1 < len(ys) else ys[-1] + (r - len(ys)) * office._row_px(ws, r)

    return col_x, row_y


def _shown(value: Any) -> str:
    if isinstance(value, float):
        return office.number_text(value)
    return str(value)


def xlsx_faults(ws: Any, ours: Set[str], min_picture_px: int = 40) -> Tuple[List[dict], List[Tuple[str, float, float, float, float, Any]]]:
    """The layout faults of a sheet (``ours``: the cells the fill wrote, pictures included) and its pictures as
    ``(cell, left, top, width, height, image)`` in sheet pixels.  Measured with openpyxl's model only; nothing is drawn."""
    hidden_rows, hidden_cols = _hidden(ws)
    heads, inside = _merged(ws)
    faults: List[dict] = []
    last_row = min(int(ws.max_row or 1), ROW_CAP)
    last_col = min(int(ws.max_column or 1), COL_CAP)
    for (r, c), cell in sorted(ws._cells.items()):
        if r > ROW_CAP or c > COL_CAP or (r, c) in inside:
            continue
        value = cell.value
        if value is None or cell.data_type == "f" or isinstance(value, bool):
            continue
        coord = cell.coordinate
        mine = coord in ours
        if mine and (r in hidden_rows or c in hidden_cols):
            faults.append({"code": "hidden", "where": coord, "ours": True})
        text = value if isinstance(value, str) else (_shown(value) if isinstance(value, (int, float)) else None)
        if text is None or not text.strip():
            continue
        if isinstance(value, str) and PENDING.search(text):
            faults.append({"code": "pending", "where": coord, "text": office.clip(PENDING.search(text).group(0), 8), "ours": mine})
        if mine and isinstance(value, str) and PLACEHOLDER.search(text):
            faults.append({"code": "placeholder", "where": coord, "text": office.clip(PLACEHOLDER.search(text).group(0), 8),
                           "ours": True})
        if r in hidden_rows or c in hidden_cols:
            continue
        alignment = cell.alignment
        wrap, shrink = bool(getattr(alignment, "wrap_text", False)), bool(getattr(alignment, "shrink_to_fit", False))
        chars = office.box_chars(ws, coord)
        if wrap and isinstance(value, str):
            need = office.wrapped_lines(text.strip(), chars) * office.LINE_PT + 4
            have = office.box_points(ws, coord)
            dim = ws.row_dimensions.get(r)
            explicit = dim is not None and bool(dim.height)
            if need > have * 1.1 + 2 and (explicit or mine):
                faults.append({"code": "cramped", "where": coord, "row": r, "need_pt": round(need, 1),
                               "have_pt": round(have, 1), "ours": mine})
            continue
        if isinstance(value, str) and "\n" in text.strip():
            if mine:
                faults.append({"code": "no_wrap", "where": coord, "ours": True})
            continue
        units = office.text_units(text)
        if isinstance(value, str) and units > chars + 0.5 and not shrink and office._right_filled(ws, coord):
            faults.append({"code": "cut", "where": coord, "col": office.col_letter(c), "need_chars": units,
                           "have_chars": round(chars, 1), "ours": mine})
    col_x, row_y = _positions(ws, hidden_rows, hidden_cols, max(last_col, 1) + 30, max(last_row, 1) + 200)
    pictures = []
    for img in list(getattr(ws, "_images", []))[:200]:
        box = _picture_box(ws, img, col_x, row_y)
        if box is None:
            continue
        where, left, top, width, height = box
        pictures.append((where, left, top, width, height, img))
        if min(width, height) < min_picture_px:
            col, row = office.split_cell(where) if where else (0, 0)
            faults.append({"code": "tiny_picture", "where": where or "?", "w": int(width), "h": int(height),
                           "col": office.col_letter(col) if col else "", "row": row, "ours": where in ours})
    return faults, pictures


def _table(ws: Any, ours: Set[str]) -> dict:
    """The header the sheet has (``office._find_header``) and, for the rows of ours, the values of every named column: what the
    parent's 口径 check reads.  At most 60 rows and 40 columns; every word clipped and masked."""
    header = office._find_header(ws)
    if not header:
        return {"header_row": 0, "columns": {}, "rows": {}}
    head = header[0]
    columns: Dict[str, str] = {}
    for cell in next(ws.iter_rows(min_row=head, max_row=head, max_col=office._cols(ws))):
        if cell.value is not None and str(cell.value).strip():
            columns[office.col_letter(cell.column)] = office.clip(str(cell.value).strip(), 30)
        if len(columns) >= 40:
            break
    rows: Dict[str, Dict[str, str]] = {}
    mine = sorted({office.split_cell(c)[1] for c in ours if _coord(c)})
    for r in [x for x in mine if x > head][:60]:
        values = {}
        for letter in columns:
            cell = ws._cells.get((r, office.col_index(letter)))
            if cell is not None and cell.value is not None and cell.data_type != "f" and str(cell.value).strip():
                values[letter] = office.clip(_shown(cell.value).strip(), VALUE_CHARS)
        rows[str(r)] = values
    return {"header_row": head, "columns": columns, "rows": rows}


def _region(ws: Any, ours: Set[str]) -> Tuple[int, int, int, int]:
    """``(first row, last row, first col, last col)`` drawn: from the top (or a little above the cells of ours when they are far
    down) to two rows below the last of them (at least a dozen rows when the sheet has them), at most ``REGION_ROWS`` ×
    ``REGION_COLS``."""
    last_row = max(1, min(int(ws.max_row or 1), ROW_CAP))
    last_col = max(1, min(int(ws.max_column or 1), REGION_COLS))
    spots = [office.split_cell(c) for c in ours if _coord(c)]
    rows = [r for _, r in spots]
    if not rows:
        top, bottom = 1, min(last_row, REGION_ROWS)
    else:
        top = 1 if max(rows) <= REGION_ROWS else max(1, min(rows) - 3)
        bottom = max(max(rows) + 2, min(last_row, top + 11))
    bottom = min(bottom, top + REGION_ROWS - 1)
    right = min(max([last_col] + [c + 1 for c, _ in spots]), REGION_COLS)
    return top, max(top, bottom), 1, max(1, right)


FAULT_WORDS = {"cramped": "挤行", "cut": "截断", "no_wrap": "没换行", "tiny_picture": "图片过小", "pending": "待定",
               "placeholder": "模板示例字", "hidden": "写在隐藏行列", "overflow": "字装不下", "blank_slide": "空白模板页",
               "duplicate_slide": "没填的复制页", "template_left": "没删的模板页"}


LEGEND_HEAD = "审阅图（按文件里的真实行高、列宽、换行和插图尺寸画的；蓝框 = 这次写的格子，红框 = 要看的问题）"


def _draw_xlsx(ws: Any, region: Tuple[int, int, int, int], faults: List[dict], ours: Set[str], pictures: list,
               target: Path) -> str:
    """The Pillow drawing of ``region``: the grid at the file's own widths and heights, the words as they fit (a red 「…」 where
    they do not), the pictures at their size, the cells of ours framed blue, every fault framed red and numbered, the list
    under it.  The path written."""
    from PIL import Image, ImageDraw
    top, bottom, left, right = region
    hidden_rows, hidden_cols = _hidden(ws)
    heads, inside = _merged(ws)
    widths = {c: (0.0 if c in hidden_cols else office._col_px(ws, c)) for c in range(left, right + 1)}
    heights = {r: (0.0 if r in hidden_rows else office._row_px(ws, r)) for r in range(top, bottom + 1)}
    total_w, total_h = sum(widths.values()) or 1.0, sum(heights.values()) or 1.0
    scale = min(1.0, (DRAW_MAX_W - HEAD_W) / total_w, (DRAW_MAX_H - HEAD_H - LEGEND_LINE * (LEGEND_MAX + 2)) / total_h)
    scale = max(scale, 0.2)
    xs, ys = {left: HEAD_W}, {top: HEAD_H}
    for c in range(left, right + 1):
        xs[c + 1] = xs[c] + widths[c] * scale
    for r in range(top, bottom + 1):
        ys[r + 1] = ys[r] + heights[r] * scale
    listed = [f for f in faults if f.get("where") and _in_region(f["where"], region)][:LEGEND_MAX]
    small, body = font(12), font(max(9, int(14 * scale)))
    legend = [LEGEND_HEAD] + [f"{n}. {f['where']} {FAULT_WORDS.get(f['code'], f['code'])}" + _numbers(f)
                              for n, f in enumerate(listed, 1)]
    width = max(int(xs[right + 1]) + 2, 480, *(int(_length(small, line)) + 16 for line in legend))   # (the list fits whole)
    height = int(ys[bottom + 1]) + LEGEND_LINE * (len(listed) + 2) + 8
    canvas = Image.new("RGB", (width, height), "white")
    draw = ImageDraw.Draw(canvas)
    for c in range(left, right + 1):
        if widths[c]:
            draw.text((xs[c] + 3, 3), office.col_letter(c), fill=(110, 110, 110), font=small)
    for r in range(top, bottom + 1):
        if heights[r]:
            draw.text((4, ys[r] + 2), str(r), fill=(110, 110, 110), font=small)
    for c in range(left, right + 2):
        draw.line([(xs[c], HEAD_H), (xs[c], ys[bottom + 1])], fill=(222, 222, 222))
    for r in range(top, bottom + 2):
        draw.line([(HEAD_W, ys[r]), (xs[right + 1], ys[r])], fill=(222, 222, 222))

    def box_of(coord: str) -> Optional[Tuple[float, float, float, float]]:
        col, row = office.split_cell(coord)
        if not (top <= row <= bottom and left <= col <= right):
            return None
        last_r, last_c = heads.get((row, col), (row, col))
        return xs[col], ys[row], xs[min(last_c, right) + 1], ys[min(last_r, bottom) + 1]

    for (r, c), cell in sorted(ws._cells.items()):
        if not (top <= r <= bottom and left <= c <= right) or (r, c) in inside or cell.value is None:
            continue
        if r in hidden_rows or c in hidden_cols:
            continue
        box = box_of(cell.coordinate)
        if box is None:
            continue
        text = ("〔公式〕" if cell.data_type == "f" else office.clip(_shown(cell.value), 300).replace("⏎", "\n"))
        wrap = bool(getattr(cell.alignment, "wrap_text", False))
        x0, y0, x1, y1 = box
        if not wrap and isinstance(cell.value, str):         # (one line: it runs over the empty cells to its right, as Excel)
            needed = _length(body, text.replace("\n", " ")) + 6
            last_c = heads.get((r, c), (r, c))[1]
            while x1 - x0 < needed and last_c + 1 <= right and _empty(ws, r, last_c + 1):
                last_c += 1
                x1 = xs[last_c + 1]
        _text_in_box(canvas, text, wrap, (x0, y0, x1, y1), body)
    origin_x = sum(0.0 if c in hidden_cols else office._col_px(ws, c) for c in range(1, left))
    origin_y = sum(0.0 if r in hidden_rows else office._row_px(ws, r) for r in range(1, top))
    for where, pl, pt, pw, ph, img in pictures:
        try:
            col_left = xs.get(left, HEAD_W)
            x, y = HEAD_W + (pl - origin_x) * scale, HEAD_H + (pt - origin_y) * scale
            w, h = max(1, int(pw * scale)), max(1, int(ph * scale))
            if x + w < col_left or y + h < HEAD_H or y > ys[bottom + 1] or x > xs[right + 1]:
                continue
            pic = Image.open(io.BytesIO(img._data())).convert("RGB")
            pic = pic.resize((w, h))
            canvas.paste(pic, (int(x), int(y)))
        except Exception:
            continue
    for coord in sorted(ours):
        box = box_of(coord) if _coord(coord) else None
        if box is not None:
            draw.rectangle(box, outline=(40, 110, 220), width=2)
    for n, fault in enumerate(listed, 1):
        box = box_of(fault["where"])
        if box is None:
            continue
        draw.rectangle(box, outline=(215, 30, 30), width=3)
        tag = str(n)                                          # (the number in the top-right corner: the words stay readable)
        tag_w = 8 + 8 * len(tag)
        x = max(box[0], box[2] - tag_w)
        draw.rectangle((x, box[1], x + tag_w, box[1] + 16), fill=(215, 30, 30))
        draw.text((x + 4, box[1] + 1), tag, fill="white", font=small)
    y = ys[bottom + 1] + 8
    draw.text((8, y), legend[0], fill=(60, 60, 60), font=small)
    for fault, line in zip(listed, legend[1:]):
        y += LEGEND_LINE
        draw.text((8, y), line, fill=(215, 30, 30) if fault.get("ours") else (150, 90, 0), font=small)
    canvas.save(str(target), "PNG")
    return str(target)


def _empty(ws: Any, row: int, col: int) -> bool:
    cell = ws._cells.get((row, col))
    return cell is None or cell.value is None or (isinstance(cell.value, str) and not cell.value.strip())


def _numbers(fault: dict) -> str:
    code = fault["code"]
    if code == "cramped":
        return f"：要 {fault['need_pt']:g} 磅高，只有 {fault['have_pt']:g} 磅"
    if code == "cut":
        return f"：要 {fault['need_chars']} 字宽，只有 {fault['have_chars']:g}"
    if code == "tiny_picture":
        return f"：只有 {fault['w']}×{fault['h']} 像素"
    if code in ("pending", "placeholder"):
        return f"：「{fault.get('text', '')}」"
    return ""


def _in_region(coord: str, region: Tuple[int, int, int, int]) -> bool:
    try:
        col, row = office.split_cell(coord)
    except office.OfficeError:
        return False
    return region[0] <= row <= region[1] and region[2] <= col <= region[3]


def _text_in_box(canvas: Any, text: str, wrap: bool, box: Tuple[float, float, float, float], fnt: Any) -> None:
    """Draw ``text`` clipped to ``box`` (wrapped by width when ``wrap``); a red 「…」 in the corner when it does not fit."""
    from PIL import Image, ImageDraw
    x0, y0, x1, y1 = (int(v) for v in box)
    w, h = max(1, x1 - x0 - 4), max(1, y1 - y0 - 2)
    lines: List[str] = []
    for part in text.split("\n") if wrap else [text.replace("\n", " ")]:
        if not wrap:
            lines.append(part)
            continue
        line = ""
        for ch in part:
            if line and _length(fnt, line + ch) > w:
                lines.append(line)
                line = ch
            else:
                line += ch
        lines.append(line)
    try:
        step = int(fnt.size * 1.25)
    except AttributeError:
        step = 14
    patch = Image.new("RGB", (w, h), "white")
    pen = ImageDraw.Draw(patch)
    fits = True
    for i, line in enumerate(lines):
        if (i + 1) * step > h + 2 and i:
            fits = False
            break
        pen.text((1, i * step), line, fill=(20, 20, 20), font=fnt)
    if lines and _length(fnt, lines[0]) > w and not wrap:
        fits = False
    canvas.paste(patch, (x0 + 2, y0 + 1))
    if not fits:
        ImageDraw.Draw(canvas).text((max(x0 + 2, x1 - 16), max(y0, y1 - 16)), "…", fill=(215, 30, 30), font=fnt)


def review_xlsx(src: Path, folder: Path, sheet: str = "", cells: Sequence[str] = (), min_picture_px: int = 40,
                native: bool = True, timeout: float = 90.0) -> dict:
    """The review of one filled copy: ``{"images", "renderer", "faults", "sheet", "table", "region"}`` (``images``: LibreOffice's
    pages when it rendered, then the drawing when there are faults; the drawing alone otherwise)."""
    office.need("openpyxl", "PIL")
    office.check_package(src, ".xlsx")
    wb, _ = office._load_xlsx(src, rich=False)
    if sheet and sheet in wb.sheetnames:
        ws = wb[sheet]
    else:
        ws = wb.active if wb.active is not None and wb.active.sheet_state == "visible" else next(
            (w for w in wb.worksheets if w.sheet_state == "visible"), wb.worksheets[0])
    ours = {_coord(c) for c in cells or () if _coord(c)}
    faults, pictures = xlsx_faults(ws, ours, int(min_picture_px))
    folder = clean_folder(Path(folder))
    stem = office.safe_stem(src.stem, "审阅")
    images = native_pages(src, folder, stem, 2, timeout) if native else []
    renderer = "native" if images else "pillow"
    region = _region(ws, ours)
    if not images or faults:
        images.append(_draw_xlsx(ws, region, faults, ours, pictures, folder / f"{stem}-诊断.png"))
    return {"images": images, "renderer": renderer, "faults": faults[:200], "sheet": office.clip(ws.title, 30),
            "table": _table(ws, ours), "region": list(region)}


# ═════════════════════════════════════════════════ pptx ═════════════════════════════════════════════════════════════

def _first_points(frame: Any) -> float:
    for p in frame.paragraphs:
        for run in p.runs:
            if run.font.size is not None:
                return float(run.font.size.pt)
    return 18.0


def text_fit(shape: Any) -> Optional[Tuple[float, float, float]]:
    """``(needed points, available points, font points)`` of a text box: the lines its paragraphs take in the box's inner width
    (a CJK character one em, anything else half), 1.2 em a line; None for a shape without words or without a size."""
    frame = getattr(shape, "text_frame", None) if getattr(shape, "has_text_frame", False) else None
    if frame is None or not frame.text.strip() or not shape.width or not shape.height:
        return None
    points = _first_points(frame)

    def inset(name: str, default: int) -> float:
        value = getattr(frame, name, None)
        return float(default if value is None else value)

    inner_w = (shape.width - inset("margin_left", 91440) - inset("margin_right", 91440)) / EMU_PER_PT
    inner_h = (shape.height - inset("margin_top", 45720) - inset("margin_bottom", 45720)) / EMU_PER_PT
    if inner_w <= 1 or inner_h <= 1:
        return None
    lines = 0
    for paragraph in office_pptx._paragraphs(frame):
        wide = office.text_units(paragraph) * 0.5 * points
        lines += max(1, math.ceil(wide / inner_w))
    return lines * points * 1.2, inner_h, points


def _slide_words(slide: Any) -> Tuple[List[str], bool, int]:
    """``(the texts of its text shapes and table cells, has a picture, how many shapes can hold text)``."""
    texts: List[str] = []
    picture, holders = False, 0
    for _, shape, _ in office_pptx._walk(slide.shapes):
        key, _ = office_pptx._kind(shape)
        if key == "picture" or hasattr(shape, "image"):
            picture = True
        elif key == "table":
            holders += 1
            for row in shape.table.rows:
                texts.extend(cell.text for cell in row.cells)
        elif getattr(shape, "has_text_frame", False) and key != "group":
            holders += 1
            texts.append("\n".join(office_pptx._paragraphs(shape.text_frame)))
    return texts, picture, holders


def page_words(prs: Any, filled: Sequence[str] = (), copies: Sequence[int] = ()) -> Dict[str, str]:
    """The words of the pages of ours (a shape in ``filled`` is on it, or it is a copy), ``office.clip``-ped: what the parent's
    口径 check reads (佣金 / 日常价 / 直播价 written as 「标签：值」)."""
    pages = {int(m.group(1)) for m in (re.match(r"^s(\d+)#", str(h).strip().lower()) for h in filled or ()) if m}
    pages |= {int(p) for p in copies or ()}
    out: Dict[str, str] = {}
    for page, slide in enumerate(prs.slides, 1):
        if page in pages and len(out) < 60:
            texts, _, _ = _slide_words(slide)
            out[str(page)] = office.clip("\n".join(t for t in texts if t.strip()), 600)
    return out


def pptx_faults(prs: Any, filled: Sequence[str] = (), copies: Sequence[int] = (), template: int = 0,
                min_picture_px: int = 40) -> List[dict]:
    """The faults of a deck: the shapes in ``filled`` (handles like ``s5#2``) and the slides in ``copies`` are ours."""
    ours = {str(h).strip().lower() for h in filled or ()}
    copied = {int(p) for p in copies or ()}
    pages_of_ours = {int(m.group(1)) for m in (re.match(r"^s(\d+)#", h) for h in ours) if m} | copied
    faults: List[dict] = []
    words: Dict[int, str] = {}
    for page, slide in enumerate(prs.slides, 1):
        texts, picture, holders = _slide_words(slide)
        whole = "\n".join(t for t in texts if t.strip())
        words[page] = whole
        lines = [line.strip() for t in texts for line in t.split("\n") if line.strip()]
        if holders and not whole.strip() and not picture:
            faults.append({"code": "blank_slide", "where": f"第 {page} 页", "page": page, "ours": True})
        elif len(lines) >= 2 and all(LABEL_ONLY.match(line) for line in lines):
            faults.append({"code": "blank_slide", "where": f"第 {page} 页", "page": page, "labels": True, "ours": True})
        for handle, shape, _ in office_pptx._walk(slide.shapes):
            full = f"s{page}#{handle}"
            mine = full in ours or page in copied
            key, _ = office_pptx._kind(shape)
            if (key == "picture" or hasattr(shape, "image")) and full in ours and shape.width and shape.height:
                w, h = shape.width / EMU_PER_PX, shape.height / EMU_PER_PX
                if min(w, h) < min_picture_px:
                    faults.append({"code": "tiny_picture", "where": full, "w": int(w), "h": int(h), "ours": True})
                continue
            if not getattr(shape, "has_text_frame", False) or key == "group":
                continue
            text = shape.text_frame.text
            found = PENDING.search(text or "")
            if found:
                faults.append({"code": "pending", "where": full, "text": office.clip(found.group(0), 8), "ours": mine})
            sample = PLACEHOLDER.search(text or "") if page in pages_of_ours else None
            if sample:
                faults.append({"code": "placeholder", "where": full, "text": office.clip(sample.group(0), 8), "ours": True})
            fit = text_fit(shape) if full in ours else None
            if fit is not None:
                need, have, points = fit
                if need > have * 1.25:
                    faults.append({"code": "overflow", "where": full, "need_pt": round(need, 1), "have_pt": round(have, 1),
                                   "font_pt": round(points, 1), "ours": True})
    if template and template in words and not any(h.startswith(f"s{template}#") for h in ours) \
            and not any(f["code"] == "blank_slide" and f.get("page") == template for f in faults):
        faults.append({"code": "template_left", "where": f"第 {template} 页", "page": template, "ours": True})
    if template and template in words:
        for page in sorted(copied):
            if page in words and words[page].strip() and words[page] == words[template] \
                    and not any(f["code"] == "blank_slide" and f.get("page") == page for f in faults):
                faults.append({"code": "duplicate_slide", "where": f"第 {page} 页", "page": page, "ours": True})
    return faults


def review_pptx(src: Path, folder: Path, filled: Sequence[str] = (), copies: Sequence[int] = (), template: int = 0,
                min_picture_px: int = 40, native: bool = True) -> dict:
    """The review of one filled deck: ``{"images", "renderer", "faults", "slides", "words"}``: the pages as ``office_pptx``
    renders them (LibreOffice + PyMuPDF, else its Pillow drawing from the real coordinates), ``pptx_faults`` and
    ``page_words``."""
    office.need("pptx", "PIL")
    prs = office_pptx._load_pptx(src)
    folder = clean_folder(Path(folder))
    images = office_pptx._native_preview(src, folder) if native else []
    renderer = "native" if images else "pillow"
    if not images:
        images, _ = office_pptx._diagnostic_preview(prs, folder)
    faults = pptx_faults(prs, filled, copies, template, int(min_picture_px))
    return {"images": images[:12], "renderer": renderer, "faults": faults[:200], "slides": len(prs.slides),
            "words": page_words(prs, filled, copies)}
