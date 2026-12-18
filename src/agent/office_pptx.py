"""Reading and filling a .pptx, as pure functions (the PowerPoint half of ``office.py``, which holds what both halves share).

``pptx_text`` reads a deck as text with a handle for every shape (``s3#2`` = slide 3, shape 2; ``s3#2.1`` = the first shape of the
group 2); ``fill_pptx`` applies a plan to a COPY (text with the first run's formatting kept, a table cell, a picture fitted into its
old box, a template slide duplicated first) and says exactly what it wrote.  Every part of a plan is checked before anything is
written: one handle that does not exist and nothing is made.  python-pptx keeps every part of a deck as it is (tested: no part
dropped, no untouched part changed); slide copying is ``_duplicate_slide`` (what it copies and what it refuses is its docstring).
python-pptx and Pillow are imported inside the functions (``office.need``).  Python 3.9 floor.
"""

from __future__ import annotations

import copy
import io
import os
import re
from pathlib import Path
from typing import Any, Dict, List, Optional, Tuple

from .office import (BAD_XML, CELL_CHARS, CONTROL, MAX_COPIES, MAX_FILLS, NOT_TEXT, OfficeError, OfficeMissing, check_package, clip,
                     fresh_picture, need, parse_ranges, reserve, safe_stem)

MAX_SHAPES_SHOWN, MAX_TABLE_ROWS, MAX_TABLE_COLS = 300, 60, 30      # what one slide shows (a slide of 20000 shapes or a 300 × 300 table is no read)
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
    seen = 0
    for path, shape, _ in _walk(slide.shapes):
        seen += 1
        if seen > MAX_SHAPES_SHOWN:
            out.append(f"  （这一页的形状太多，只列了前 {MAX_SHAPES_SHOWN} 个）")
            break
        key, word = _kind(shape)
        place = f"位置 左 {_cm(shape.left)} 上 {_cm(shape.top)} 宽 {_cm(shape.width)} 高 {_cm(shape.height)} 厘米"
        out.append(f"  s{number}#{path}「{clip(shape.name, 30)}」{word}｜{place}")
        if key == "table":
            table = shape.table
            out[-1] += f"｜{len(table.rows)} 行 × {len(table.columns)} 列"
            for r, row in enumerate(table.rows, 1):
                if r > MAX_TABLE_ROWS:
                    out.append(f"    （表格太大，只列了前 {MAX_TABLE_ROWS} 行）")
                    break
                cells = []
                for c, cell in enumerate(row.cells, 1):
                    if c > MAX_TABLE_COLS:
                        cells.append(f"……（只列了前 {MAX_TABLE_COLS} 列）")
                        break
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


def _strip_slide_tags(slide: Any) -> None:
    """No tag relationship and no tag XML on this slide (PowerPoint repairs shared tag parts)."""
    from pptx.opc.constants import RELATIONSHIP_TYPE as RT
    from pptx.oxml.ns import qn
    for rid, rel in list(slide.part.rels.items()):
        if rel.reltype == RT.TAGS:
            slide.part.drop_rel(rid)
    for tag in ("p:custDataLst", "p:tags"):
        for element in list(slide._element.iter(qn(tag))):
            parent = element.getparent()
            if parent is not None:
                parent.remove(element)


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
        if rel.reltype in (RT.SLIDE_LAYOUT, RT.NOTES_SLIDE, RT.TAGS):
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
    _strip_slide_tags(new)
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


EMU_PER_PIXEL = 9525                 # 914400 EMU to the inch, 96 pixels to the inch


def _fit(box_w: int, box_h: int, width: int, height: int) -> Tuple[int, int]:
    """The picture's size in EMU: shrunk to fit inside the box, never stretched, and never enlarged beyond its own pixels at 96 dpi
    (a 10 × 10 picture in a big box stays a small, sharp picture)."""
    scale = min(box_w / max(width, 1), box_h / max(height, 1), float(EMU_PER_PIXEL))
    return max(1, int(width * scale)), max(1, int(height * scale))


def _set_paragraph(p: Any, line: str, font_size: Any = None, clear_highlight: bool = False) -> None:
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
    props = run.find(qn("a:rPr"))
    if font_size is not None:
        if props is None:
            props = run.makeelement(qn("a:rPr"), {})
            run.insert(0, props)
        props.set("sz", str(int(round(float(font_size) * 100))))
    if clear_highlight:
        if props is not None:
            for element in props.findall(qn("a:highlight")):
                props.remove(element)
        end = p.find(qn("a:endParaRPr"))
        if end is not None:
            for element in end.findall(qn("a:highlight")):
                end.remove(element)


def _set_text(text_frame: Any, text: str, font_size: Any = None, clear_highlight: bool = False) -> None:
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
        _set_paragraph(p, line, font_size, clear_highlight)
    if len(text) > 60 or "\n" in text:
        props = body.find(qn("a:bodyPr"))
        if props is not None:
            for tag in ("a:noAutofit", "a:spAutoFit"):
                for element in props.findall(qn(tag)):
                    props.remove(element)
            if props.find(qn("a:normAutofit")) is None:
                props.append(props.makeelement(qn("a:normAutofit"), {}))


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


def _picture_box(value: Any, label: str) -> Optional[Tuple[int, int, int, int]]:
    """``[left_cm, top_cm, width_cm, height_cm]`` as EMU, or None; no negative origins or empty boxes."""
    if value is None:
        return None
    if not isinstance(value, (list, tuple)) or len(value) != 4:
        raise OfficeError(f"{label}：box 要写 [左, 上, 宽, 高] 4 个厘米数")
    out = []
    for n, v in enumerate(value):
        if isinstance(v, bool) or not isinstance(v, (int, float)) or v != v or abs(v) == float("inf"):
            raise OfficeError(f"{label}：box 里要是数字厘米数")
        if (n < 2 and v < 0) or (n >= 2 and v <= 0):
            raise OfficeError(f"{label}：box 的左/上不能是负数，宽/高要大于 0")
        out.append(int(round(float(v) * 360000)))
    if out[2] < 1 or out[3] < 1:
        raise OfficeError(f"{label}：box 的宽/高太小了")
    return tuple(out)


def fill_pptx(src: Path, folder: Path, out_name: str, copy_slide: Any, fills: Any, delete_slides: Any = None) -> dict:
    """Apply a plan to a COPY of ``src`` saved as a new file in ``folder``: ``{"path", "lines", "card", "inserted", "copied",
    "slides", "filled", "copies", "template"}`` (``card``: the changes with every new text in full; ``inserted``: the pictures
    put in, shape and source path; each is made anew from its pixels: ``office.fresh_picture``; ``filled``: the handles written,
    ``copies`` / ``template``: the pages of the copies made and of the slide they copy, counted in the saved deck, 0 / [] when
    none: what the visual critic of P13 reads).

    ``copy_slide`` = ``{"slide": 4, "times": 3}`` or None: slide 4 is duplicated 3 times, the copies standing right after it (the
    handles of ``fills`` count the slides of the deck AFTER that).  ``fills`` = ``[{"shape": "s5#2", "text": "…"}]``
    (a text box / placeholder / shape: the first run's formatting stays, ``\\n`` starts a new paragraph),
    ``{"shape": "s5#7", "cell": "r2c3", "text": "…"}`` (a table cell) or ``{"shape": "s5#4", "picture": Path}`` (replace a picture
    or remove an ordinary text/shape placeholder, centred in its box).  ``box: [left_cm, top_cm, width_cm, height_cm]`` overrides
    the rectangle; ``picture + box`` without ``shape`` inserts on slide 1.  ALL of it is checked before anything is written."""
    if not isinstance(fills, (list, tuple)) or (not fills and not copy_slide and not delete_slides):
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
    copy_pages: List[int] = []
    template_page = 0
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
        copy_pages, template_page = [at + k for k in range(1, times + 1)], at
    if delete_slides is not None:
        if not isinstance(delete_slides, (list, tuple)) or any(
                isinstance(n, bool) or not isinstance(n, int) for n in delete_slides):
            raise OfficeError("delete_slides 要写复制后的页码列表，例如 [1, 5]。")
        pages = sorted(set(delete_slides), reverse=True)
        if any(n < 1 or n > len(prs.slides) for n in pages):
            raise OfficeError("delete_slides 里有超出这份 PPT 页数的页码。")
        if len(pages) >= len(prs.slides):
            raise OfficeError("delete_slides 不能把整份 PPT 都删掉：至少保留 1 页。")
        ids = prs.slides._sldIdLst
        for n in pages:
            slide_id = ids[n - 1]
            rid = slide_id.rId
            ids.remove(slide_id)
            prs.part.drop_rel(rid)
        for slide in prs.slides:
            _strip_slide_tags(slide)
        gone = set(pages)

        def moved(page: int) -> int:
            return 0 if page in gone else page - sum(1 for g in gone if g < page)
        copy_pages = [moved(n) for n in copy_pages if moved(n)]
        template_page = moved(template_page) if template_page else 0
    work: List[Tuple[Any, Any, Any, dict, str]] = []
    problems: List[str] = []
    fresh: Dict[str, bytes] = {}
    seen = set()
    for n, entry in enumerate(fills, 1):
        label = f"fills 第 {n} 项"
        try:
            if not isinstance(entry, dict):
                raise OfficeError(f"{label}要是 {{\"shape\": …, \"text\": …}}")
            extra = sorted(set(entry) - {"shape", "text", "cell", "picture", "clear", "box", "font_size", "clear_highlight"})
            if extra:
                raise OfficeError(f"{label}里有不认识的项：{'、'.join(extra)}")
            if ("text" in entry) == ("picture" in entry):
                raise OfficeError(f"{label}：text 和 picture 写一样（写文字用 text，换图用 picture）")
            box = _picture_box(entry.get("box"), label)
            if "text" in entry and box is not None:
                raise OfficeError(f"{label}：box 只和 picture 一起用")
            if entry.get("shape"):
                slide, shape, parent = _find_shape(prs, entry.get("shape"))
                key, word = _kind(shape)
                handle = str(entry["shape"]).strip().lower()
            else:
                if "picture" not in entry or box is None:
                    raise OfficeError(f"{label}：不写 shape 时要用 picture 和 box（在第 1 页插图）")
                slide, shape, parent, key, word = prs.slides[0], None, prs.slides[0].shapes, "picture", "新插图"
                handle = f"box-{n}"
            if box is not None:
                entry = {**entry, "box": box}
            where = (handle, str(entry.get("cell") or "").lower())
            if where in seen:
                raise OfficeError(f"{handle} 写了两次：每一处只写一次")
            seen.add(where)
            if "picture" in entry:
                if key in ("group", "table", "chart", "media"):
                    raise OfficeError(f"{handle} 是{word}，这里不能放图：请选普通文本框或形状")
                path = entry["picture"]
                if "clear" in entry:
                    raise OfficeError(f"{handle}：clear 只和 text 一起用")
                if not isinstance(path, Path) or not path.is_file():
                    raise OfficeError(f"{handle}：找不到要换上去的图")
                try:
                    fresh[handle] = fresh_picture(path)[0]            # (only the pixels of the picture go into the deck)
                except OfficeError as e:
                    if isinstance(e, OfficeMissing):
                        raise
                    raise OfficeError(f"{handle}：{clip(path.name, 40)} 不是能用的图片") from None
            else:
                text = entry["text"]
                if not isinstance(text, str):
                    raise OfficeError(f"{handle}：text 要写成文字")
                text = text.replace("\r\n", "\n").replace("\r", "\n")
                font_size = entry.get("font_size")
                if font_size is not None and (isinstance(font_size, bool) or not isinstance(font_size, (int, float))
                                              or not 1 <= font_size <= 200):
                    raise OfficeError(f"{handle}：font_size 要是 1–200 磅的数字")
                if entry.get("clear_highlight") not in (None, True, False):
                    raise OfficeError(f"{handle}：clear_highlight 要写 true 或 false")
                clear = entry.get("clear")
                if clear not in (None, True, False):
                    raise OfficeError(f"{handle}：clear 要写 true 或 false")
                if not text.strip() and clear is not True:
                    raise OfficeError(f"{handle}：text 是空的：这样会把这一处原来的字清掉。真要清空，就在这一项里加 \"clear\": true")
                if text.strip() and clear is True:
                    raise OfficeError(f"{handle}：clear: true 是清空，text 要写成空的")
                if CONTROL.search(text) or NOT_TEXT.search(text) or BAD_XML.search(text):
                    raise OfficeError(f"{handle}：文字里有控制字符、看不见的字符或者存不进文件的字符")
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
    card: List[str] = []                              # (the same changes with every new text IN FULL: what the operator's card shows)
    inserted: List[dict] = []
    for n, (slide, shape, parent, entry, key) in enumerate(work, 1):
        handle = str(entry["shape"]).strip().lower() if entry.get("shape") else f"box-{n}"
        label = f"{handle}「{clip(shape.name, 30)}」" if shape is not None else "第 1 页新插图"
        if "picture" in entry:
            _replace_picture(slide, shape, parent, fresh[handle], box=entry.get("box"))
            where = "指定厘米框内" if entry.get("box") else "原来的框里"
            lines.append(f"{label}: 图片换成 {clip(entry['picture'].name, 40)}（移掉原占位框，放在{where}，缩到框内居中）"
                         if shape is not None else f"{label}: 新增图片 {clip(entry['picture'].name, 40)}（放在指定厘米框内居中）")
            card.append(lines[-1])
            inserted.append({"shape": handle, "path": str(entry["picture"])})
            continue
        text = entry["text"].replace("\r\n", "\n").replace("\r", "\n")
        if key == "table":
            found = _TABLE_CELL.match(str(entry["cell"]).strip())
            frame = shape.table.cell(int(found.group(1)) - 1, int(found.group(2)) - 1).text_frame
            label += f" r{found.group(1)}c{found.group(2)}"
        else:
            frame = shape.text_frame
        old = "\n".join(_paragraphs(frame))
        _set_text(frame, text, entry.get("font_size"), entry.get("clear_highlight") is True)
        lines.append(f"{label}: " + (f"「{clip(old, 60)}」" if old.strip() else "(空)") + f" → 「{clip(text, 60)}」")
        card.append(f"{label}: " + (f"「{clip(old, 60)}」" if old.strip() else "(空)") + " → 「" + text.replace("\n", "⏎") + "」")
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
    filled = sorted({str(entry["shape"]).strip().lower() for _, _, _, entry, _ in work if entry.get("shape")})
    return {"path": out, "lines": lines, "card": card, "inserted": inserted, "copied": copied, "slides": len(prs.slides),
            "filled": filled, "copies": copy_pages, "template": template_page}


def _used_elsewhere(slide: Any, rid: str, old: Any) -> bool:
    """Does anything of the slide's XML outside ``old`` (an element and everything inside it) point at the relationship ``rid``
    (``r:embed`` / ``r:link`` / ``r:id`` …)?  A picture used twice in a slide shares one relationship."""
    inside = set(old.iter())                     # (the set keeps the elements alive: lxml hands out one proxy per live node)
    return any(e not in inside and any(k.startswith(_REL_NS) and v == rid for k, v in e.attrib.items()) for e in slide._element.iter())


def _replace_picture(slide: Any, old: Any, parent: Any, data: bytes, box: Any = None) -> None:
    """Fit a new picture, centred, into ``box`` or the old shape's box.  A text/ordinary shape is removed just like an old
    picture; ``old=None`` inserts directly.  Only an old picture's now-unused file relationship is dropped."""
    from PIL import Image
    with Image.open(io.BytesIO(data)) as img:
        width, height = img.size
    if box is not None:
        left, top, box_w, box_h = box
    else:
        left, top, box_w, box_h = old.left, old.top, old.width, old.height
    w, h = _fit(box_w, box_h, width, height)
    new = parent.add_picture(io.BytesIO(data), left + (box_w - w) // 2, top + (box_h - h) // 2, w, h)
    if old is None:
        new.name = "商品图"
        return
    old._element.addprevious(new._element)
    new.name = old.name
    try:
        rid = old._element.blip_rId
    except AttributeError:
        rid = None
    if rid and not _used_elsewhere(slide, rid, old._element):
        try:
            slide.part.drop_rel(rid)                         # (before the element goes: python-pptx counts only r:id, so the check above is ours)
        except (AttributeError, KeyError):
            pass
    old._element.getparent().remove(old._element)


def _native_preview(src: Path, folder: Path) -> List[str]:
    """Real slide PNGs through LibreOffice + PyMuPDF when present.  PowerPoint COM is opt-in: an unactivated copy can
    open a modal activation window and hang a worker.  [] means use the Pillow fallback."""
    try:
        import fitz
        import shutil
        import subprocess
        import tempfile
        exe = shutil.which("soffice") or shutil.which("libreoffice")
        if exe:
            with tempfile.TemporaryDirectory() as tmp:
                subprocess.run([exe, "--headless", "--convert-to", "pdf", "--outdir", tmp, str(src.resolve())],
                               check=True, capture_output=True, timeout=90)
                pdf = next(Path(tmp).glob("*.pdf"), None)
                if pdf is not None:
                    doc = fitz.open(str(pdf))
                    out = []
                    for n, page in enumerate(doc, 1):
                        path = folder / ("page-%02d.png" % n)
                        page.get_pixmap(matrix=fitz.Matrix(1.5, 1.5), alpha=False).save(str(path))
                        out.append(str(path))
                    doc.close()
                    if out:
                        return out
    except Exception:
        pass
    if os.name == "nt" and os.environ.get("AGENT_PPTX_COM") == "1":
        app = deck = None
        try:
            import win32com.client
            app = win32com.client.DispatchEx("PowerPoint.Application")
            deck = app.Presentations.Open(str(src.resolve()), WithWindow=False)
            deck.Export(str(folder), "PNG")
            files = sorted(folder.glob("*.png"), key=lambda p: [int(x) if x.isdigit() else x for x in re.split(r"(\d+)", p.name)])
            if files:
                return [str(p) for p in files]
        except Exception:
            pass
        finally:
            if deck is not None:
                try:
                    deck.Close()
                except Exception:
                    pass
            if app is not None:
                try:
                    app.Quit()
                except Exception:
                    pass
    return []


def _preview_font(size: int):
    from PIL import ImageFont
    for path in ("/System/Library/Fonts/PingFang.ttc", "C:\\Windows\\Fonts\\msyh.ttc", "/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf"):
        if os.path.exists(path):
            try:
                return ImageFont.truetype(path, size)
            except OSError:
                pass
    return ImageFont.load_default()


def _significant_overlap(a: Tuple[int, int, int, int], b: Tuple[int, int, int, int]) -> bool:
    """More than a 6 px edge touch on both axes, covering over 15% of the smaller box."""
    width = min(a[2], b[2]) - max(a[0], b[0])
    height = min(a[3], b[3]) - max(a[1], b[1])
    if width <= 6 or height <= 6:
        return False
    area_a = max(0, a[2] - a[0]) * max(0, a[3] - a[1])
    area_b = max(0, b[2] - b[0]) * max(0, b[3] - b[1])
    return width * height > min(area_a, area_b) * 0.15


def _diagnostic_preview(prs: Any, folder: Path) -> Tuple[List[str], List[str]]:
    """Pillow layout diagrams from real EMU coordinates, with approximate text-overflow / overlap warnings."""
    from PIL import Image, ImageDraw
    images, warnings = [], []
    for page, slide in enumerate(prs.slides, 1):
        width = min(1200, max(640, int(prs.slide_width / 360000 * 24)))
        height = max(360, int(width * prs.slide_height / prs.slide_width))
        sx, sy = width / prs.slide_width, height / prs.slide_height
        canvas = Image.new("RGB", (width, height), "white")
        draw = ImageDraw.Draw(canvas)
        font = _preview_font(max(10, width // 80))
        boxes, overlap_boxes = [], []
        for handle, shape, _parent in _walk(slide.shapes):
            left, top = int(shape.left * sx), int(shape.top * sy)
            right, bottom = int((shape.left + shape.width) * sx), int((shape.top + shape.height) * sy)
            entry = (handle, shape, (left, top, right, bottom))
            boxes.append(entry)
            text = shape.text_frame.text if getattr(shape, "has_text_frame", False) else ""
            if text.strip() or hasattr(shape, "image"):
                overlap_boxes.append(entry)
        for handle, shape, box in boxes:
            left, top, right, bottom = box
            text = shape.text_frame.text if getattr(shape, "has_text_frame", False) else ""
            points = next((r.font.size.pt for p in getattr(shape, "text_frame", []).paragraphs
                           for r in p.runs if r.font.size is not None), 18.0) if text else 18.0
            chars = max(1, int((right - left) / max(4, points * width / prs.slide_width * 0.55)))
            lines = sum(max(1, int(len(line) / chars) + 1) for line in text.split("\n")) if text else 0
            needed = lines * points * 1.25
            available = (bottom - top) / sy / 12700 if sy else 0
            overflow = bool(text and needed > available * 1.08)
            overlap = (bool(text.strip()) or hasattr(shape, "image")) and any(
                other is not shape and _significant_overlap(box, b) for _h, other, b in overlap_boxes)
            colour = (190, 40, 40) if overflow or overlap else (170, 170, 170)
            if overflow:
                warnings.append(f"第 {page} 页 {handle}：文字可能超出框（估算 {needed:.0f} > {available:.0f} 磅）")
            if overlap:
                warnings.append(f"第 {page} 页 {handle}：与其他形状重叠，请打开预览图核对")
            draw.rectangle(box, outline=colour, width=2)
            if hasattr(shape, "image"):
                try:
                    from PIL import Image as PILImage
                    import io as _io
                    pic = PILImage.open(_io.BytesIO(shape.image.blob)).convert("RGB")
                    pic.thumbnail((max(1, right - left), max(1, bottom - top)))
                    canvas.paste(pic, (left, top))
                except Exception:
                    pass
            if text:
                try:
                    draw.text((left + 3, top + 3), text[:500], fill="black", font=font)
                except UnicodeError:
                    draw.text((left + 3, top + 3), text[:500].encode("ascii", "replace").decode(), fill="black", font=font)
        path = folder / ("page-%02d.png" % page)
        canvas.save(path, "PNG")
        images.append(str(path))
    return images, warnings


def preview_pptx(src: Path, folder: Path) -> dict:
    """Render every slide to ``<stem>-preview/page-N.png``; never alter the deck.  Read-only except those previews."""
    need("pptx", "PIL")
    prs = _load_pptx(src)
    folder = folder / (src.stem + "-preview")
    folder.mkdir(parents=True, exist_ok=True)
    images = _native_preview(src, folder)
    if images:
        return {"images": images, "warnings": [], "renderer": "native"}
    images, warnings = _diagnostic_preview(prs, folder)
    return {"images": images, "warnings": warnings, "renderer": "pillow"}
