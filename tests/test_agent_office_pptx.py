"""src/agent/office.py, the PowerPoint half: reading a deck as text with a handle for every shape, filling a COPY by a plan (text
with the first run's formatting kept, a table cell, a picture fitted into its old box), and copying a template slide (shapes, the
relationships of its picture).  Decks are built here with python-pptx (an invented agency deck: a cover, a blank TEMPLATE slide
with a title, a text box, an empty text box, a group, a table and a picture, an ending with notes).  The original is byte for byte
as it was; one wrong handle makes the whole call write nothing.  Needs python-pptx (skipped where it is not installed).
"""

import zipfile

import pytest

pytest.importorskip("pptx")
pytest.importorskip("PIL")

from pptx import Presentation  # noqa: E402
from pptx.util import Cm  # noqa: E402

from src.agent import office, office_pptx  # noqa: E402

from agent_office_support import make_deck, package_parts, png_file, sha, slide_summary  # noqa: E402

from portable_fs import FILE_MODE


@pytest.fixture
def deck(tmp_path):
    return make_deck(tmp_path / "手卡.pptx")


@pytest.fixture
def outbox(tmp_path):
    return tmp_path / "outbox"


def fill(deck, outbox, fills, copy=None, name="填好", delete_slides=None):
    return office_pptx.fill_pptx(deck, outbox, name, copy, fills, delete_slides)


def run_props(shape):
    return [(r.font.size, r.font.bold, r.font.color.rgb if r.font.color and r.font.color.type else None)
            for p in shape.text_frame.paragraphs for r in p.runs]


# ── reading ──────────────────────────────────────────────────────────────────────────────────────────────────────

def test_a_deck_reads_with_a_handle_a_kind_and_the_text_of_every_shape(deck):
    text = office_pptx.pptx_text(deck, "2")
    assert "文件：手卡.pptx（共 3 页）" in text and "第 2 页（版式：Title Only）" in text
    assert "s2#1「Title 1」占位符 title" in text and "¶1 品名" in text
    assert "s2#2「TextBox 2」文本框｜位置 左 2.0 上 5.0 宽 10.0 高 3.0 厘米" in text and "¶1 价格：XXX" in text and "¶2 卖点一" in text
    assert "s2#3「TextBox 3」文本框" in text and "¶1 （空）" in text
    assert "s2#4「Group 4」组合" in text and "s2#4.1「TextBox 5」文本框" in text and "组合里的字" in text
    assert "s2#5「Table 6」表格｜位置 左 14.0 上 5.0 宽 9.0 高 3.0 厘米｜2 行 × 3 列" in text and "r1c1=款｜r1c2=｜r1c3=" in text
    assert "s2#6「Picture 7」图片｜位置 左 14.0 上 10.0 宽 6.0 高 3.0 厘米｜原图 200×100 像素" in text
    assert "第 1 页" not in text and "第 3 页" not in text
    assert "备注：备注：开播前对一遍" in office_pptx.pptx_text(deck, "3")


def test_slides_are_picked_by_a_range_and_a_missing_one_is_said(deck):
    both = office_pptx.pptx_text(deck, "1,3")
    assert "第 1 页" in both and "第 3 页" in both and "第 2 页" not in both
    assert office_pptx.pptx_text(deck, "2-3").count("第 ") == 2
    with pytest.raises(office.OfficeError, match="一共 3 页"):
        office_pptx.pptx_text(deck, "9")
    with pytest.raises(office.OfficeError, match="看不懂"):
        office_pptx.pptx_text(deck, "二")


def test_a_file_that_is_not_a_pptx_is_refused_in_a_sentence(tmp_path):
    (tmp_path / "旧.ppt").write_bytes(b"\xd0\xcf\x11\xe0 old")
    with pytest.raises(office.OfficeError, match="只能处理 .pptx"):
        office_pptx.pptx_text(tmp_path / "旧.ppt")
    (tmp_path / "坏.pptx").write_bytes(b"nope")
    with pytest.raises(office.OfficeError, match="打不开"):
        office_pptx.pptx_text(tmp_path / "坏.pptx")


# ── filling ──────────────────────────────────────────────────────────────────────────────────────────────────────

def test_text_replaces_the_text_and_keeps_the_first_runs_font_size_and_colour(deck, outbox):
    before_bytes = sha(deck)
    old = Presentation(str(deck)).slides[1].shapes[1]
    done = fill(deck, outbox, [{"shape": "s2#2", "text": "价格：283\n卖点甲\n卖点乙"}])
    assert sha(deck) == before_bytes                                             # (the original, byte for byte)
    assert done["lines"] == ["s2#2「TextBox 2」: 「价格：XXX⏎卖点一」 → 「价格：283⏎卖点甲⏎卖点乙」"] and done["slides"] == 3
    new = Presentation(str(done["path"])).slides[1].shapes[1]
    assert [p.text for p in new.text_frame.paragraphs] == ["价格：283", "卖点甲", "卖点乙"]
    assert run_props(new)[0] == run_props(old)[0] and run_props(new)[0][:2] == (Pt28(), True)
    assert str(run_props(new)[0][2]) == "FF0000"
    assert done["path"].stat().st_mode & 0o777 == FILE_MODE


def Pt28():
    from pptx.util import Pt
    return Pt(28)


def test_text_font_size_highlight_and_autofit_are_set(deck, outbox, tmp_path):
    from pptx.oxml.xmlchemy import OxmlElement
    prs = Presentation(str(deck))
    run = prs.slides[1].shapes[1].text_frame.paragraphs[0].runs[0]
    props = run._r.get_or_add_rPr()
    highlight = OxmlElement("a:highlight")
    colour = OxmlElement("a:srgbClr")
    colour.set("val", "FFFF00")
    highlight.append(colour)
    props.append(highlight)
    prs.save(str(deck))
    done = fill(deck, outbox, [{"shape": "s2#2", "text": "第一行\n第二行\n第三行", "font_size": 16,
                                "clear_highlight": True}])
    shape = Presentation(str(done["path"])).slides[1].shapes[1]
    assert all(r.font.size.pt == 16 for p in shape.text_frame.paragraphs for r in p.runs)
    assert not shape._element.xpath(".//a:highlight")
    assert shape.text_frame._txBody.bodyPr.find("{http://schemas.openxmlformats.org/drawingml/2006/main}normAutofit") is not None


def test_fewer_lines_drop_the_surplus_paragraphs_and_one_line_stays_one(deck, outbox):
    done = fill(deck, outbox, [{"shape": "s2#2", "text": "只一行"}])
    shape = Presentation(str(done["path"])).slides[1].shapes[1]
    assert [p.text for p in shape.text_frame.paragraphs] == ["只一行"] and run_props(shape)[0][1] is True


def test_an_empty_box_keeps_the_size_its_end_mark_says(deck, outbox):
    done = fill(deck, outbox, [{"shape": "s2#3", "text": "新字"}])
    shape = Presentation(str(done["path"])).slides[1].shapes[2]
    assert shape.text_frame.text == "新字" and shape.text_frame.paragraphs[0].runs[0].font.size == Pt20()
    assert done["lines"] == ["s2#3「TextBox 3」: (空) → 「新字」"]


def Pt20():
    from pptx.util import Pt
    return Pt(20)


def test_a_placeholder_a_group_child_and_a_table_cell_take_text(deck, outbox):
    done = fill(deck, outbox, [{"shape": "s2#1", "text": "贝雷帽"}, {"shape": "s2#4.1", "text": "组里的新字"},
                               {"shape": "s2#5", "cell": "R2C3", "text": "黑色"}])
    prs = Presentation(str(done["path"]))
    slide = prs.slides[1]
    assert slide.shapes.title.text_frame.text == "贝雷帽"
    assert slide.shapes[3].shapes[0].text_frame.text == "组里的新字"
    table = slide.shapes[4].table
    assert table.cell(1, 2).text == "黑色" and table.cell(0, 0).text == "款" and table.cell(1, 0).text == ""
    assert done["lines"][2] == "s2#5「Table 6」 r2c3: (空) → 「黑色」"


def test_a_picture_is_replaced_inside_the_old_box_centred_never_stretched_with_its_name_and_place(deck, outbox, tmp_path):
    tall = png_file(tmp_path / "高.png", 100, 300)
    wide = png_file(tmp_path / "宽.png", 300, 100)
    done = fill(deck, outbox, [{"shape": "s2#6", "picture": tall}])
    slide = Presentation(str(done["path"])).slides[1]
    pic = slide.shapes[5]
    assert pic.name == "Picture 7" and pic.shape_type == 13 and len(list(slide.shapes)) == 6        # (same place in the order, same name)
    assert (pic.height, round(pic.width / pic.height, 2)) == (Cm(3), round(100 / 300, 2))           # (fit inside the 6×3 box: height rules)
    assert abs((pic.left + pic.width / 2) - (Cm(14) + Cm(6) / 2)) <= 1 and pic.top == Cm(10)       # (centred)
    assert pic.image.size == (100, 300) and "图片换成 高.png" in done["lines"][0]
    done2 = fill(deck, outbox, [{"shape": "s2#6", "picture": wide}], name="宽")
    pic = Presentation(str(done2["path"])).slides[1].shapes[5]
    assert (pic.width, round(pic.width / pic.height, 2)) == (Cm(6), 3.0) and abs((pic.top + pic.height / 2) - (Cm(10) + Cm(3) / 2)) <= 1


def test_a_replaced_picture_drops_its_old_file_relationship_unless_something_else_uses_it(deck, outbox, tmp_path):
    done = fill(deck, outbox, [{"shape": "s2#6", "picture": png_file(tmp_path / "x.png", 50, 50)}])
    prs = Presentation(str(done["path"]))
    images = [r for r in prs.slides[1].part.rels.values() if r.reltype.endswith("/image")]
    assert len(images) == 1                                                       # (the new one only)
    assert any(n.startswith("ppt/media/") for n in package_parts(done["path"]))


def test_a_picture_used_twice_in_a_slide_can_be_replaced_one_at_a_time_and_both_at_once(tmp_path, outbox):
    """Review N9 (p_pptx3.py): the same image twice in a slide is one relationship; dropping it for the first picture left the
    second pointing at nothing and the copy was refused."""
    from pptx.util import Inches
    red, blue = png_file(tmp_path / "红.png", 200, 100, (255, 0, 0)), png_file(tmp_path / "蓝.png", 100, 200, (0, 0, 255))
    prs = Presentation()
    slide = prs.slides.add_slide(prs.slide_layouts[6])
    slide.shapes.add_picture(str(red), Inches(1), Inches(1), Inches(2), Inches(1))
    slide.shapes.add_picture(str(red), Inches(4), Inches(1), Inches(2), Inches(1))          # (the same file: the same image part and rId)
    prs.save(str(tmp_path / "两张.pptx"))
    first = fill(tmp_path / "两张.pptx", outbox, [{"shape": "s1#1", "picture": blue}], name="一")
    shapes = list(Presentation(str(first["path"])).slides[0].shapes)
    assert [s.image.size for s in shapes] == [(100, 200), (200, 100)]                         # (the second is still the red one)
    both = fill(tmp_path / "两张.pptx", outbox, [{"shape": "s1#1", "picture": blue}, {"shape": "s1#2", "picture": blue}], name="二")
    after = Presentation(str(both["path"])).slides[0]
    assert [s.image.size for s in after.shapes] == [(100, 200), (100, 200)]
    images = [r for r in after.part.rels.values() if r.reltype.endswith("/image")]
    assert len(images) == 1                                                                   # (the red one's relationship went with its last user)


def test_an_empty_text_is_refused_unless_the_entry_says_it_clears_and_nothing_else_is_written(deck, outbox):
    """Review N11 (p_misc): an empty text silently wiped the text of a shape."""
    for text in ("", "   ", "\n"):
        with pytest.raises(office.OfficeError, match="text 是空的：这样会把这一处原来的字清掉。真要清空，就在这一项里加 \"clear\": true"):
            fill(deck, outbox, [{"shape": "s2#2", "text": text}, {"shape": "s2#3", "text": "好的"}])
    assert not outbox.exists() or list(outbox.iterdir()) == []
    done = fill(deck, outbox, [{"shape": "s2#2", "text": "", "clear": True}])
    assert Presentation(str(done["path"])).slides[1].shapes[1].text_frame.text == "" and done["lines"][0].endswith("→ 「」")
    for entry, words in (({"shape": "s2#2", "text": "字", "clear": True}, "clear: true 是清空"), ({"shape": "s2#2", "text": "", "clear": "yes"}, "clear 要写 true 或 false"),
                         ({"shape": "s2#6", "picture": "x", "clear": True}, "clear 只和 text 一起用")):
        with pytest.raises(office.OfficeError, match=words):
            fill(deck, outbox, [entry])


def test_a_small_picture_is_never_enlarged_beyond_its_pixels_at_96_dpi_in_a_big_box(deck, outbox, tmp_path):
    """Review N11 (p_pptx3.py): a 10 × 10 picture in a 6 × 3 cm box came out 3 × 3 cm: a blur."""
    tiny, small = png_file(tmp_path / "小.png", 10, 10), png_file(tmp_path / "中.png", 80, 40)
    done = fill(deck, outbox, [{"shape": "s2#6", "picture": tiny}])
    pic = Presentation(str(done["path"])).slides[1].shapes[5]
    assert (pic.width, pic.height) == (10 * 9525, 10 * 9525) and abs((pic.left + pic.width / 2) - (Cm(14) + Cm(6) / 2)) <= 1     # (centred, still)
    done2 = fill(deck, outbox, [{"shape": "s2#6", "picture": small}], name="中")
    pic2 = Presentation(str(done2["path"])).slides[1].shapes[5]
    assert (pic2.width, pic2.height) == (80 * 9525, 40 * 9525)
    assert office_pptx._fit(Cm(6), Cm(3), 10000, 10000)[0] <= Cm(3) + 1                          # (a big picture still shrinks to the box)


def test_picture_replaces_a_text_placeholder_and_honours_a_centimetre_box(deck, outbox, tmp_path):
    tall = png_file(tmp_path / "竖图.png", 100, 300)
    done = fill(deck, outbox, [{"shape": "s2#2", "picture": tall}])
    slide = Presentation(str(done["path"])).slides[1]
    pic = slide.shapes[1]
    assert pic.shape_type == 13 and pic.name == "TextBox 2" and len(list(slide.shapes)) == 6
    assert (pic.height, round(pic.width / pic.height, 2)) == (Cm(3), round(100 / 300, 2))
    assert abs((pic.left + pic.width / 2) - (Cm(2) + Cm(10) / 2)) <= 1
    assert abs((pic.top + pic.height / 2) - (Cm(5) + Cm(3) / 2)) <= 1

    wide = png_file(tmp_path / "横图.png", 300, 100)
    done2 = fill(deck, outbox, [{"shape": "s2#3", "picture": wide, "box": [1, 2, 6, 4]}], name="指定框")
    slide2 = Presentation(str(done2["path"])).slides[1]
    pic2 = slide2.shapes[2]
    assert pic2.shape_type == 13 and pic2.name == "TextBox 3"
    assert (pic2.left, pic2.width, round(pic2.width / pic2.height, 2)) == (Cm(1), Cm(6), 3.0)
    assert abs((pic2.top + pic2.height / 2) - (Cm(2) + Cm(4) / 2)) <= 1


def test_picture_with_box_and_no_shape_inserts_on_the_first_slide(deck, outbox, tmp_path):
    tall = png_file(tmp_path / "新图.png", 100, 300)
    done = fill(deck, outbox, [{"picture": tall, "box": [2, 3, 4, 4]}])
    slide = Presentation(str(done["path"])).slides[0]
    pic = list(slide.shapes)[-1]
    assert len(list(slide.shapes)) == 3 and pic.shape_type == 13 and pic.name == "商品图"
    assert pic.height == Cm(4) and round(pic.width / pic.height, 2) == round(100 / 300, 2)
    assert abs((pic.left + pic.width / 2) - (Cm(2) + Cm(4) / 2)) <= 1 and pic.top == Cm(3)
    assert done["inserted"] == [{"shape": "box-1", "path": str(tall)}]


def test_picture_box_arguments_are_checked_before_writing(deck, outbox, tmp_path):
    picture = png_file(tmp_path / "图.png", 100, 100)
    for entry in ([{"picture": picture}], [{"picture": picture, "box": [1, 2, 3]}],
                  [{"picture": picture, "box": [-1, 0, 2, 2]}], [{"picture": picture, "box": [0, 0, 0, 2]}],
                  [{"picture": picture, "box": [0, 0, "x", 2]}]):
        with pytest.raises(office.OfficeError):
            fill(deck, outbox, entry)
    assert not outbox.exists() or list(outbox.iterdir()) == []


def test_preview_creates_one_png_per_slide_and_reports_layout_warnings(deck, outbox):
    done = fill(deck, outbox, [{"shape": "s2#2", "text": "很长的文本" * 100}])
    preview = office_pptx.preview_pptx(done["path"], outbox)
    assert preview["renderer"] in ("native", "pillow") and len(preview["images"]) == 3
    assert all(p.endswith(".png") and f"{done['path'].stem}-preview" in p for p in preview["images"])
    assert isinstance(preview["warnings"], list)


def test_powerpoint_com_is_opt_in_and_closes_on_success_and_error(tmp_path, monkeypatch):
    import shutil
    import sys
    import types

    calls = []

    class Deck:
        fail = False

        def Export(self, folder, fmt):
            calls.append("export")
            if self.fail:
                raise RuntimeError("invented export failure")
            (tmp_path / "slide1.png").write_bytes(b"png")

        def Close(self):
            calls.append("close")

    deck = Deck()

    class App:
        def __init__(self):
            self.Presentations = types.SimpleNamespace(Open=lambda path, WithWindow: calls.append("open") or deck)

        def Quit(self):
            calls.append("quit")

    client = types.ModuleType("win32com.client")
    client.DispatchEx = lambda name: calls.append("dispatch") or App()
    package = types.ModuleType("win32com")
    package.client = client
    monkeypatch.setitem(sys.modules, "win32com", package)
    monkeypatch.setitem(sys.modules, "win32com.client", client)
    monkeypatch.setattr(shutil, "which", lambda name: None)
    monkeypatch.setattr(office_pptx.os, "name", "nt")
    monkeypatch.delenv("AGENT_PPTX_COM", raising=False)
    assert office_pptx._native_preview(tmp_path / "demo.pptx", tmp_path) == [] and calls == []

    monkeypatch.setenv("AGENT_PPTX_COM", "1")
    assert office_pptx._native_preview(tmp_path / "demo.pptx", tmp_path) == [str(tmp_path / "slide1.png")]
    assert calls == ["dispatch", "open", "export", "close", "quit"]
    calls.clear()
    deck.fail = True
    assert office_pptx._native_preview(tmp_path / "demo.pptx", tmp_path) == []
    assert calls == ["dispatch", "open", "export", "close", "quit"]


def test_diagnostic_overlap_ignores_blank_boxes_edges_and_small_intersections(tmp_path):
    from pptx.util import Inches

    prs = Presentation()

    def slide_with_boxes(texts, second_left):
        slide = prs.slides.add_slide(prs.slide_layouts[6])
        slide.shapes.add_textbox(Inches(1), Inches(1), Inches(2), Inches(2)).text_frame.text = texts[0]
        slide.shapes.add_textbox(Inches(second_left), Inches(1), Inches(2), Inches(2)).text_frame.text = texts[1]

    slide_with_boxes(("", ""), 1)                 # blank boxes never count as overlapping
    slide_with_boxes(("甲", "乙"), 2.95)          # about a 3 px edge touch
    slide_with_boxes(("甲", "乙"), 2.8)           # > 6 px, but only 10% of the smaller box
    slide_with_boxes(("甲", "乙"), 2.5)           # 25%: a real overlap to inspect
    images, warnings = office_pptx._diagnostic_preview(prs, tmp_path)
    assert len(images) == 4
    assert not any(f"第 {page} 页" in warning for page in (1, 2, 3) for warning in warnings)
    assert sum("第 4 页" in warning and "重叠" in warning for warning in warnings) == 2


def test_text_with_a_lone_surrogate_or_a_non_character_is_refused_in_a_deck_too(deck, outbox):
    for bad in ("a\ud800b", "a￾b"):
        with pytest.raises(office.OfficeError, match="存不进文件的字符"):
            fill(deck, outbox, [{"shape": "s2#2", "text": bad}])


def test_one_wrong_handle_makes_the_whole_call_write_nothing(deck, outbox):
    bad = [{"shape": "s2#2", "text": "好的"}, {"shape": "s2#9", "text": "没有这个形状"}, {"shape": "s9#1", "text": "没有这一页"},
           {"shape": "第二页", "text": "不是编号"}, {"shape": "s2#6", "text": "图片写不了字"}, {"shape": "s2#5", "text": "表格要写 cell"},
           {"shape": "s2#2", "cell": "r1c1", "text": "文本框没有 cell"}, {"shape": "s2#5", "cell": "r9c9", "text": "超出"},
           {"shape": "s2#4", "text": "组合写不了字"}, {"shape": "s2#3", "text": "x", "picture": "y"}, {"shape": "s2#3"}, {"shape": "s2#3", "text": "a\x07"}]
    with pytest.raises(office.OfficeError) as e:
        fill(deck, outbox, bad)
    text = str(e.value)
    assert text.startswith("有对不上的，什么都没写：")
    for words in ("s2#9：第 2 页上没有这个形状", "s9#1：这个 PPT 没有第 9 页", "不是形状的编号", "s2#6 是图片，写不了文字", "s2#5 是表格：要写 cell",
                  "s2#2 是文本框，不是表格", "没有 r9c9", "s2#4 是组合，写不了文字", "text 和 picture 写一样", "控制字符"):
        assert words in text, words
    assert not outbox.exists() or list(outbox.iterdir()) == []


def test_a_cell_inside_a_merged_table_cell_is_refused(deck, outbox, tmp_path):
    prs = Presentation(str(deck))
    table = prs.slides[1].shapes[4].table
    table.cell(0, 1).merge(table.cell(0, 2))
    prs.save(str(tmp_path / "m.pptx"))
    assert "r1c2=（横跨 2 列）" in office_pptx.pptx_text(tmp_path / "m.pptx", "2") or "（横跨 2 列）" in office_pptx.pptx_text(tmp_path / "m.pptx", "2")
    with pytest.raises(office.OfficeError, match="合并格里面"):
        fill(tmp_path / "m.pptx", outbox, [{"shape": "s2#5", "cell": "r1c3", "text": "x"}])
    assert fill(tmp_path / "m.pptx", outbox, [{"shape": "s2#5", "cell": "r1c2", "text": "x"}])["lines"]


def test_the_same_place_written_twice_is_refused_and_the_text_limits_hold(deck, outbox):
    with pytest.raises(office.OfficeError, match="写了两次"):
        fill(deck, outbox, [{"shape": "s2#2", "text": "a"}, {"shape": "S2#2", "text": "b"}])
    with pytest.raises(office.OfficeError, match="太长"):
        fill(deck, outbox, [{"shape": "s2#2", "text": "字" * 2001}])
    with pytest.raises(office.OfficeError, match="最多 400"):
        fill(deck, outbox, [{"shape": "s2#2", "text": "a"}] * 401)
    assert fill(deck, outbox, [{"shape": "s2#2", "text": "字" * 2000}])["slides"] == 3
    assert fill(deck, outbox, [{"shape": "s2#2", "text": "", "clear": True}], name="清")["lines"][0].endswith("→ 「」")      # (clearing a prompt says so)


def test_the_copy_never_overwrites_a_file_and_its_name_cannot_leave_the_folder(deck, outbox):
    names = [fill(deck, outbox, [{"shape": "s2#2", "text": str(i)}], name="../../给机构")["path"].name for i in range(3)]
    assert names == ["给机构.pptx", "给机构-2.pptx", "给机构-3.pptx"] and sorted(p.name for p in outbox.parent.iterdir()) == ["outbox", "tpl.png", "手卡.pptx"]


# ── copying a template slide ─────────────────────────────────────────────────────────────────────────────────────

def test_a_template_slide_is_copied_with_its_shapes_texts_and_picture_and_opens_again(deck, outbox):
    done = fill(deck, outbox, [], copy={"slide": 2, "times": 3})
    assert done["slides"] == 6 and done["copied"] == "复制了第 2 页 3 份：新的是第 3、4、5 页（原来第 3 页起的往后顺延 3 页）"
    template, copied = Presentation(str(deck)), Presentation(str(done["path"]))                    # (re-loaded from disk)
    before, after = slide_summary(template), slide_summary(copied)
    assert len(after) == 6
    assert after[0] == before[0] and after[1] == before[1] and after[5] == before[2]                 # (cover, template, ending: as they were)
    for n in (2, 3, 4):
        assert after[n] == before[1], n                                                              # (same shapes, texts, table, picture bytes)
    assert [len(list(s.shapes)) for s in copied.slides] == [2, 6, 6, 6, 6, 2]
    assert copied.slides[2].shapes[5].image.blob == copied.slides[1].shapes[5].image.blob            # (the picture comes through)
    assert copied.slides[5].notes_slide.notes_text_frame.text == "备注：开播前对一遍"


def test_a_copied_slide_has_every_relationship_its_xml_points_at_and_a_picture_of_its_own_id(deck, outbox):
    done = fill(deck, outbox, [], copy={"slide": 2, "times": 2})
    copied = Presentation(str(done["path"]))
    ns = "{http://schemas.openxmlformats.org/officeDocument/2006/relationships}"
    for slide in list(copied.slides)[1:4]:
        ids = {v for el in slide._element.iter() for k, v in el.attrib.items() if k.startswith(ns)}
        assert ids and ids <= set(slide.part.rels.keys()), slide.slide_id
        assert len({s.shape_id for s in slide.shapes}) == len(list(slide.shapes))
    assert {s.slide_layout.name for s in copied.slides} == {"Title Slide", "Title Only", "Title and Content"}
    parts = package_parts(done["path"])
    assert sum(1 for n in parts if n.startswith("ppt/slides/slide") and n.endswith(".xml")) == 5


def test_copied_slides_drop_tag_relationships_and_custom_tag_xml(deck, outbox, tmp_path):
    from pptx.oxml import parse_xml
    from pptx.oxml.ns import nsdecls, qn
    from pptx.opc.constants import RELATIONSHIP_TYPE as RT
    from pptx.opc.packuri import PackURI
    from pptx.opc.package import Part

    prs = Presentation(str(deck))
    slide = prs.slides[1]
    tag_part = Part(PackURI("/ppt/tags/tag1.xml"), "application/vnd.openxmlformats-officedocument.presentationml.tags+xml",
                    blob=b'<p:tagLst xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main"/>', package=prs.part.package)
    rid = slide.part.relate_to(tag_part, RT.TAGS)
    slide._element.append(parse_xml(f'<p:custDataLst {nsdecls("p", "r")}><p:tags r:id="{rid}"/></p:custDataLst>'))
    tagged = tmp_path / "带标签.pptx"
    prs.save(str(tagged))

    done = fill(tagged, outbox, [], copy={"slide": 2, "times": 3})
    copied = Presentation(str(done["path"]))
    for slide in list(copied.slides)[2:5]:
        assert not list(slide._element.iter(qn("p:custDataLst")))
        assert not list(slide._element.iter(qn("p:tags")))
        assert all(rel.reltype != RT.TAGS for rel in slide.part.rels.values())
    assert any(rel.reltype == RT.TAGS for rel in copied.slides[1].part.rels.values())   # the original template is untouched


def test_copies_and_fills_work_together_by_the_slide_numbers_after_the_copy(deck, outbox, tmp_path):
    done = fill(deck, outbox, [{"shape": "s2#1", "text": "一号"}, {"shape": "s3#1", "text": "二号"}, {"shape": "s4#1", "text": "三号"},
                               {"shape": "s3#6", "picture": png_file(tmp_path / "红.png", 60, 60, (255, 0, 0))},
                               {"shape": "s4#5", "cell": "r2c1", "text": "格"}], copy={"slide": 2, "times": 2})
    prs = Presentation(str(done["path"]))
    assert [s.shapes.title.text_frame.text for s in list(prs.slides)[:4]] == ["封面", "一号", "二号", "三号"]
    assert prs.slides[2].shapes[5].image.size == (60, 60) and prs.slides[1].shapes[5].image.size == (200, 100)    # (the template's picture is its own)
    assert prs.slides[3].shapes[4].table.cell(1, 0).text == "格" and prs.slides[1].shapes[4].table.cell(1, 0).text == ""
    assert prs.slides[4].shapes.title.text_frame.text == "结束" or len(prs.slides) == 5


def test_a_slide_with_a_chart_is_not_copied_and_nothing_is_written(tmp_path, outbox):
    path = make_deck(tmp_path / "图表.pptx", with_chart_slide=True)
    with pytest.raises(office.OfficeError, match="第 4 页里有图表，复制不了"):
        fill(path, outbox, [], copy={"slide": 4, "times": 1})
    assert not outbox.exists() or list(outbox.iterdir()) == []
    assert fill(path, outbox, [], copy={"slide": 2, "times": 1})["slides"] == 5            # (the other slides still copy)


def test_delete_slides_removes_example_pages_and_all_remaining_tags(deck, outbox):
    done = fill(deck, outbox, [], copy={"slide": 2, "times": 2}, delete_slides=[3, 5])
    from pptx.opc.constants import RELATIONSHIP_TYPE as RT
    prs = Presentation(str(done["path"]))
    assert done["slides"] == 3
    assert all(rel.reltype != RT.TAGS for slide in prs.slides for rel in slide.part.rels.values())
    with pytest.raises(office.OfficeError, match="至少保留 1 页"):
        fill(deck, outbox, [], delete_slides=[1, 2, 3])
    with pytest.raises(office.OfficeError, match="超出"):
        fill(deck, outbox, [], delete_slides=[9])


def test_the_copy_arguments_are_checked(deck, outbox):
    for copy, words in (({"slide": 9, "times": 1}, "没有第 9 页"), ({"slide": 2, "times": 0}, "1 以上"), ({"slide": 2, "times": 31}, "最多复制"),
                        ({"slide": 2}, "1 以上"), ({"slide": 2, "times": 1, "x": 1}, "copy_slide 写成"), ({"slide": True, "times": 1}, "1 以上"),
                        ("2", "copy_slide 写成")):
        with pytest.raises(office.OfficeError, match=words):
            fill(deck, outbox, [], copy=copy)


# ── what python-pptx keeps ───────────────────────────────────────────────────────────────────────────────────────

def test_a_fill_loses_no_part_of_the_deck_and_changes_no_part_it_did_not_touch(tmp_path, outbox):
    path = make_deck(tmp_path / "图表.pptx", with_chart_slide=True)
    before = package_parts(path)
    done = fill(path, outbox, [{"shape": "s3#1", "text": "改了结束页"}])
    after = package_parts(done["path"])
    assert set(before) == set(after)                                              # (nothing dropped: media, chart, notes, layouts, theme …)
    changed = sorted(n for n in before if before[n] != after[n])
    assert changed == ["ppt/slides/slide3.xml"], changed
    assert [n for n in before if n.startswith(("ppt/charts/", "ppt/media/", "ppt/embeddings/"))]
