"""Shared setup of tests/test_agent_office_*.py: invented agency forms (an .xlsx and a .pptx) built with openpyxl / python-pptx, a
snapshot of every cell / style / setting of a workbook to compare before and after a fill, and small zip tricks to put into a
package the parts openpyxl does not know.  Not a test module.  Every name, price and word is invented.  The libraries are
imported inside the functions: a test module that needs them calls ``pytest.importorskip`` first.
"""

import hashlib
import io
import re
import zipfile
from pathlib import Path

HEADER = ["品牌", "款号", "标题", "日常价", "是否现货", "直播价"]


def png_bytes(width=40, height=30, colour=(200, 30, 30)):
    from PIL import Image
    buffer = io.BytesIO()
    Image.new("RGB", (width, height), colour).save(buffer, "PNG")
    return buffer.getvalue()


def png_file(path, width=40, height=30, colour=(200, 30, 30)):
    Path(path).write_bytes(png_bytes(width, height, colour))
    return Path(path)


def sha(path):
    return hashlib.sha256(Path(path).read_bytes()).hexdigest()


def package_parts(path):
    with zipfile.ZipFile(path) as z:
        return {name: z.read(name) for name in z.namelist()}


def write_parts(parts, path):
    with zipfile.ZipFile(path, "w", zipfile.ZIP_DEFLATED) as z:
        for name, data in parts.items():
            z.writestr(name, data)
    return Path(path)


def make_form(path, picture=True, extra=None):
    """An invented agency form: a title merged over A1:F1, the header on row 3, ours (品牌 filled) on rows 4-5, empty rows after,
    a drop-down on E4:E50 (是 / 否), a formula column F, hidden row 8 and hidden column G, a long text, a comment, a picture on B6,
    widths, a fill, a number format, a conditional format, a freeze, a defined name, and a second sheet."""
    import openpyxl
    from openpyxl.comments import Comment
    from openpyxl.drawing.image import Image as XImage
    from openpyxl.formatting.rule import CellIsRule
    from openpyxl.styles import Alignment, Border, Font, PatternFill, Side
    from openpyxl.workbook.defined_name import DefinedName
    from openpyxl.worksheet.datavalidation import DataValidation

    wb = openpyxl.Workbook()
    ws = wb.active
    ws.title = "上播表"
    ws.merge_cells("A1:F1")
    ws["A1"] = "测试机构上播表"
    ws["A1"].font = Font(bold=True, size=16, color="FF0000")
    ws.append([])
    ws.append(HEADER)
    for r in range(4, 12):
        ws.cell(r, 1, "ACE7CN" if r < 6 else None)
        ws.cell(r, 4, 100 + r if r < 6 else None)
        ws.cell(r, 6, f"=D{r}*0.9")
    ws["C5"] = "长" * 300
    ws.merge_cells("H4:I4")
    ws.column_dimensions["C"].width = 40
    ws.column_dimensions["G"].hidden = True
    ws.row_dimensions[8].hidden = True
    ws.row_dimensions[6].height = 60
    dv = DataValidation(type="list", formula1='"是,否"', allow_blank=True)
    ws.add_data_validation(dv)
    dv.add("E4:E50")
    ws["A4"].comment = Comment("机构备注：请照例填", "机构")
    ws["C4"].fill = PatternFill("solid", fgColor="FFFF00")
    ws["C4"].border = Border(left=Side(style="thin"))
    ws["D4"].number_format = "0.00"
    ws["D4"].alignment = Alignment(wrap_text=True)
    ws["J1"].number_format = "0%"
    ws.freeze_panes = "A4"
    ws.conditional_formatting.add("D4:D11", CellIsRule(operator="greaterThan", formula=["105"], fill=PatternFill("solid", bgColor="FFC7CE")))
    if picture:
        ws.add_image(XImage(io.BytesIO(png_bytes())), "B6")
    other = wb.create_sheet("说明")
    other.append(["列", "意思"])
    other.append(["日常价", "页面上的售价"])
    wb.defined_names["我们的行"] = DefinedName("我们的行", attr_text="'上播表'!$A$4:$F$5")
    if extra:
        extra(wb, ws)
    wb.save(str(path))
    return Path(path)


def snapshot(path):
    """Everything a person would call 'the file' except the parts of the package: every cell of every sheet (value, type, style
    pieces), merged ranges, widths, hidden flags, validations, conditional formats, freeze, images, charts, defined names."""
    import openpyxl
    wb = openpyxl.load_workbook(str(path), rich_text=True)
    out = {"names": sorted(wb.sheetnames), "defined": sorted(wb.defined_names)}
    for ws in wb.worksheets:
        cells = {}
        for row in ws.iter_rows():
            for c in row:
                cells[c.coordinate] = (None if c.value is None else str(c.value), c.data_type, c.number_format, c.font.b, c.font.sz,
                                       c.fill.fgColor.rgb, c.alignment.wrap_text, c.border.left.style, bool(c.quotePrefix))
        out[ws.title] = {
            "cells": cells,
            "merged": sorted(str(r) for r in ws.merged_cells.ranges),
            "widths": sorted((k, d.width, d.hidden) for k, d in ws.column_dimensions.items()),
            "rows": sorted((k, d.height, d.hidden) for k, d in ws.row_dimensions.items() if d.height or d.hidden),
            "validations": sorted((str(v.sqref), v.type, v.formula1) for v in ws.data_validations.dataValidation),
            "cf": sorted((str(k.sqref), [r.type for r in v]) for k, v in ws.conditional_formatting._cf_rules.items()),
            "freeze": ws.freeze_panes,
            "images": sorted(f"{i.anchor._from.col},{i.anchor._from.row}" for i in ws._images),
            "charts": len(ws._charts),
            "comments": sorted((c.coordinate, c.comment.text) for row in ws.iter_rows() for c in row if c.comment),
        }
    return out


def changed_cells(before, after, sheet):
    a, b = before[sheet]["cells"], after[sheet]["cells"]
    return {coord for coord in set(a) | set(b) if a.get(coord) != b.get(coord)}


def same_but_cells(before, after, sheet):
    """Everything of the snapshot except the cells of ``sheet`` (and its image count) must be as it was."""
    for key in before:
        if key in ("names", "defined"):
            assert before[key] == after[key], key
        elif key != sheet:
            assert before[key] == after[key], key
    for part in before[sheet]:
        if part not in ("cells", "images"):
            assert before[sheet][part] == after[sheet][part], part


# ── a deck ───────────────────────────────────────────────────────────────────────────────────────────────────────

def make_deck(path, with_chart_slide=False):
    """An invented agency deck: slide 1 a cover; slide 2 the blank TEMPLATE (a title, a text box with a bold red 28 pt first run
    and a second paragraph, an empty text box whose end mark says 20 pt, a group holding a text box, a 2×3 table, a picture);
    slide 3 an ending with notes."""
    from pptx import Presentation
    from pptx.dml.color import RGBColor
    from pptx.util import Cm, Pt

    prs = Presentation()
    cover = prs.slides.add_slide(prs.slide_layouts[0])
    cover.shapes.title.text = "封面"
    tpl = prs.slides.add_slide(prs.slide_layouts[5])
    tpl.shapes.title.text = "品名"
    box = tpl.shapes.add_textbox(Cm(2), Cm(5), Cm(10), Cm(3))
    box.text_frame.text = "价格：XXX"
    run = box.text_frame.paragraphs[0].runs[0]
    run.font.size, run.font.bold, run.font.color.rgb = Pt(28), True, RGBColor(255, 0, 0)
    box.text_frame.add_paragraph().text = "卖点一"
    empty = tpl.shapes.add_textbox(Cm(2), Cm(9), Cm(5), Cm(1))
    end_mark = empty.text_frame.paragraphs[0]._p.get_or_add_endParaRPr()     # (what PowerPoint writes for an empty box: the size lives here)
    end_mark.set("sz", "2000")
    end_mark.set("lang", "zh-CN")
    group = tpl.shapes.add_group_shape()
    inner = group.shapes.add_textbox(Cm(2), Cm(11), Cm(6), Cm(1))
    inner.text_frame.text = "组合里的字"
    table = tpl.shapes.add_table(2, 3, Cm(14), Cm(5), Cm(9), Cm(3))
    table.table.cell(0, 0).text = "款"
    tpl.shapes.add_picture(str(png_file(Path(path).with_name("tpl.png"), 200, 100, (20, 120, 200))), Cm(14), Cm(10), Cm(6), Cm(3))
    last = prs.slides.add_slide(prs.slide_layouts[1])
    last.shapes.title.text = "结束"
    last.notes_slide.notes_text_frame.text = "备注：开播前对一遍"
    if with_chart_slide:
        from pptx.chart.data import CategoryChartData
        from pptx.enum.chart import XL_CHART_TYPE
        slide = prs.slides.add_slide(prs.slide_layouts[5])
        data = CategoryChartData()
        data.categories = ["a", "b"]
        data.add_series("s", (1, 2))
        slide.shapes.add_chart(XL_CHART_TYPE.COLUMN_CLUSTERED, Cm(2), Cm(4), Cm(10), Cm(6), data)
    prs.save(str(path))
    return Path(path)


def slide_summary(prs):
    """``[(layout name, [(name, kind word, text or table cells)])]`` of every slide: what 'the same slide' means in a test."""
    out = []
    for slide in prs.slides:
        shapes = []
        for shape in slide.shapes:
            if getattr(shape, "has_table", False):
                body = [[c.text for c in row.cells] for row in shape.table.rows]
            elif getattr(shape, "has_text_frame", False):
                body = [p.text for p in shape.text_frame.paragraphs]
            elif shape.shape_type == 6:
                body = [[p.text for p in s.text_frame.paragraphs] for s in shape.shapes]
            elif shape.shape_type == 13:
                body = len(shape.image.blob)
            else:
                body = None
            shapes.append((shape.name, int(shape.shape_type) if shape.shape_type else None, body))
        out.append((slide.slide_layout.name, shapes))
    return out


def inject(path, name, data, rels_of=None, rel_type=None, content_type=None):
    """A package part openpyxl / python-pptx does not model, put into ``path`` with a relationship from ``rels_of`` (e.g.
    ``xl/worksheets/sheet1.xml``) and a content-type override, so a loader that knew its type would find it."""
    parts = package_parts(path)
    parts[name] = data
    if rels_of:
        folder, _, file = rels_of.rpartition("/")
        rel_name = f"{folder}/_rels/{file}.rels"
        rels = parts.get(rel_name, b'<?xml version="1.0" encoding="UTF-8"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"></Relationships>').decode("utf-8")
        target = "/" + name
        rels = rels.replace("</Relationships>", f'<Relationship Id="rIdX9" Type="{rel_type}" Target="{target}"/></Relationships>')
        parts[rel_name] = rels.encode("utf-8")
    if content_type:
        ct = parts["[Content_Types].xml"].decode("utf-8")
        ct = ct.replace("</Types>", f'<Override PartName="/{name}" ContentType="{content_type}"/></Types>')
        parts["[Content_Types].xml"] = ct.encode("utf-8")
    return write_parts(parts, path)


def patch_xml(path, name, old, new):
    parts = package_parts(path)
    text = parts[name].decode("utf-8")
    assert old in text, (name, old)
    parts[name] = text.replace(old, new, 1).encode("utf-8")
    return write_parts(parts, path)


SHAPE_XML = ('<twoCellAnchor><from><col>7</col><colOff>0</colOff><row>2</row><rowOff>0</rowOff></from>'
             '<to><col>10</col><colOff>0</colOff><row>6</row><rowOff>0</rowOff></to>'
             '<sp macro="" textlink="" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"><nvSpPr><cNvPr id="99" name="填写说明"/>'
             '<cNvSpPr txBox="1"/></nvSpPr><spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="100" cy="100"/></a:xfrm>'
             '<a:prstGeom prst="rect"><a:avLst/></a:prstGeom></spPr><txBody><a:bodyPr/><a:p><a:r><a:t>请填白色格子</a:t></a:r></a:p></txBody></sp>'
             '<clientData/></twoCellAnchor>')
SPARKLINE_XML = ('<extLst><ext uri="{05C60535-1F16-4fd2-B633-F4F36F0B64E0}" xmlns:x14="http://schemas.microsoft.com/office/spreadsheetml/2009/9/main">'
                 '<x14:sparklineGroups xmlns:xm="http://schemas.microsoft.com/office/excel/2006/main"><x14:sparklineGroup>'
                 '<x14:colorSeries rgb="FF376092"/><x14:sparklines><x14:sparkline><xm:f>\'上播表\'!D4:D8</xm:f><xm:sqref>H5</xm:sqref>'
                 '</x14:sparkline></x14:sparklines></x14:sparklineGroup></x14:sparklineGroups></ext></extLst>')


def first_drawing(parts):
    """The drawing part that holds the picture of sheet 1 (openpyxl names it drawing1.xml)."""
    return next(n for n in sorted(parts) if re.match(r"xl/drawings/drawing\d+\.xml$", n) and b"<pic" in parts[n])


# ── hostile files (review N2): small on disk, large for a parser ──────────────────────────────────────────────────────

SHEET_NS = 'xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"'
HEADER_ROW = ('<row r="1"><c r="A1" t="inlineStr"><is><t>品名</t></is></c><c r="B1" t="inlineStr"><is><t>价</t></is></c>'
              '<c r="C1" t="inlineStr"><is><t>备注</t></is></c></row>')


def sheet_xml(rows=HEADER_ROW, after="", dimension=""):
    return (f'<?xml version="1.0" encoding="UTF-8" standalone="yes"?><worksheet {SHEET_NS}>{dimension}'
            f'<sheetData>{rows}</sheetData>{after}</worksheet>')


def hostile_xlsx(path, xml, extra=None):
    """A one-sheet workbook whose sheet XML is ``xml`` (and the extra parts ``{name: bytes}``), written by hand with ``zipfile``
    (no office library: the bounds are tested where none is installed): what the sheet says is not checked by anything but the
    tools under test."""
    main = "http://schemas.openxmlformats.org/officeDocument/2006"
    parts = {
        "[Content_Types].xml": ('<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">'
                               '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>'
                               '<Default Extension="xml" ContentType="application/xml"/>'
                               '<Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>'
                               '<Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>'
                               "</Types>"),
        "_rels/.rels": ('<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">'
                        f'<Relationship Id="rId1" Type="{main}/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>'),
        "xl/workbook.xml": (f'<?xml version="1.0" encoding="UTF-8" standalone="yes"?><workbook {SHEET_NS} xmlns:r="{main}/relationships">'
                            '<sheets><sheet name="表" sheetId="1" r:id="rId1"/></sheets></workbook>'),
        "xl/_rels/workbook.xml.rels": ('<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">'
                                       f'<Relationship Id="rId1" Type="{main}/relationships/worksheet" Target="worksheets/sheet1.xml"/></Relationships>'),
        "xl/worksheets/sheet1.xml": xml,
    }
    parts.update(extra or {})
    with zipfile.ZipFile(path, "w", zipfile.ZIP_DEFLATED) as z:
        for name, data in parts.items():
            z.writestr(name, data.encode("utf-8") if isinstance(data, str) else data)
    return Path(path)
