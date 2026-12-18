"""src/agent/office.py, the Excel half: reading a form as text, filling a COPY by a plan, and what a copy loses.

Every rule of the fill is checked on a real workbook built here with openpyxl (an invented agency form: a merged title, a drop-down
column, a formula column, a picture, hidden rows / columns, a comment): the original is byte for byte as it was, the copy shows
exactly the listed writes and nothing else changed (every cell, style, width, validation, … compared before and after), a formula
never appears from a value, a refused cell stays as it was.  ``test_what_openpyxl_drops`` is where the 'what a round trip loses'
list of the module comes from: each line makes the part and shows it gone.  Needs openpyxl (skipped where it is not installed).
"""

import warnings
import zipfile

import pytest

pytest.importorskip("openpyxl")
pytest.importorskip("PIL")

import openpyxl  # noqa: E402

from src.agent import office  # noqa: E402

from agent_office_support import (SHAPE_XML, SPARKLINE_XML, changed_cells, first_drawing, inject, make_form, package_parts,  # noqa: E402
                                  patch_xml, png_file, same_but_cells, sha, snapshot, write_parts)

from portable_fs import FILE_MODE

SHEET = "上播表"


@pytest.fixture
def form(tmp_path):
    return make_form(tmp_path / "上播表.xlsx")


@pytest.fixture
def outbox(tmp_path):
    return tmp_path / "outbox"


def fill(form, outbox, cells, name="给机构", pictures=(), sheet=SHEET):
    return office.fill_xlsx(form, outbox, name, sheet, cells, list(pictures))


# ── reading ──────────────────────────────────────────────────────────────────────────────────────────────────────

def test_the_form_reads_as_text_with_its_header_columns_dropdown_and_traps(form):
    text = office.xlsx_text(form)
    assert "「上播表」 A1:" in text and "「说明」 A1:B2" in text and "（当前读的这一张）" in text
    assert "表头：第 3 行（这一行有 6 格短文字、几乎没有数字；上面 2 行是标题或说明）" in text
    assert "列：A 品牌｜B 款号｜C 标题｜D 日常价｜E 是否现货｜F 直播价" in text
    assert "格式：D 列 0.00" in text
    assert "合并的格子：A1:F1、H4:I4（只能写左上角那一格）" in text
    assert "下拉 E4:E50：是 / 否" in text
    assert "隐藏的行：8" in text and "隐藏的列：G（里面的格子照常读出来）" in text
    assert "公式：F 列 F4–F11 共 8 格（下面显示的是公式，没有算）" in text
    assert "图片：1 张（不读内容），位置 B6" in text
    assert "批注 A4（机构）：机构备注：请照例填" in text


def test_a_formula_is_shown_not_evaluated_and_a_row_asked_for_reads_as_a_line_of_cells(form):
    text = office.xlsx_text(form, rows="4-5")
    assert "A4=ACE7CN｜D4=104｜F4=〔公式 =D4*0.9〕" in text
    assert "读到的行（4-5，一共" in text
    row8 = office.xlsx_text(form, rows="8")
    assert "（隐藏行）F8=〔公式 =D8*0.9〕" in row8


def test_long_text_is_cut_at_120_characters_with_its_length_said(form):
    line = [x for x in office.xlsx_text(form, rows="5").splitlines() if x.startswith("A5=")][0]
    assert "C5=" + "长" * 120 + "…（共 300 字）" in line


def test_the_cell_cap_stops_a_long_read_and_says_where_to_go_on(form):
    text = office.xlsx_text(form, rows="1-11", max_cells=8)
    assert "（到 8 个格子停了：接着读从第" in text and "rows 写" in text


def test_an_unknown_sheet_names_the_ones_there_is(form):
    with pytest.raises(office.OfficeError) as e:
        office.xlsx_text(form, sheet="没有这张")
    assert "「上播表」" in str(e.value) and "「说明」" in str(e.value)
    assert "说明" in office.xlsx_text(form, sheet="说明") and "【说明】" in office.xlsx_text(form, sheet="说明")


def test_a_sheet_without_a_header_says_so_and_a_hidden_sheet_is_flagged(tmp_path):
    wb = openpyxl.Workbook()
    wb.active.title = "乱"
    wb.active["A1"], wb.active["B2"] = 5, "x"
    wb.create_sheet("藏起来").sheet_state = "hidden"
    wb.save(str(tmp_path / "x.xlsx"))
    text = office.xlsx_text(tmp_path / "x.xlsx")
    assert "表头：没认出来" in text and "「藏起来」 A1:A1（隐藏）" in text


def test_a_dropdown_that_points_at_cells_or_a_name_is_resolved(tmp_path):
    from openpyxl.worksheet.datavalidation import DataValidation
    from openpyxl.workbook.defined_name import DefinedName
    wb = openpyxl.Workbook()
    ws = wb.active
    ws.title = "表"
    ws.append(["品牌", "平台", "档位", "备注"])
    lists = wb.create_sheet("选项")
    for i, v in enumerate(["抖音", "小红书", "淘宝"], 1):
        lists.cell(i, 1, v)
    lists["B1"], lists["B2"] = "高", "低"
    wb.defined_names["档位表"] = DefinedName("档位表", attr_text="'选项'!$B$1:$B$2")
    by_range, by_name = DataValidation(type="list", formula1="'选项'!$A$1:$A$3"), DataValidation(type="list", formula1="档位表")
    ws.add_data_validation(by_range)
    ws.add_data_validation(by_name)
    by_range.add("B2:B9")
    by_name.add("C2:C9")
    wb.save(str(tmp_path / "x.xlsx"))
    text = office.xlsx_text(tmp_path / "x.xlsx")
    assert "下拉 B2:B9：抖音 / 小红书 / 淘宝" in text and "下拉 C2:C9：高 / 低" in text
    done = office.fill_xlsx(tmp_path / "x.xlsx", tmp_path / "o", "x", "表", [{"cell": "B2", "value": "淘宝"}, {"cell": "C2", "value": "中"}])
    assert done["lines"] == ["B2: (空) → 「淘宝」"] and "只能填：高 / 低" in done["refused"][0]


def test_a_file_that_is_not_an_xlsx_is_refused_in_a_sentence(tmp_path):
    (tmp_path / "旧.xls").write_bytes(b"\xd0\xcf\x11\xe0 old binary")
    with pytest.raises(office.OfficeError, match="只能处理 .xlsx"):
        office.xlsx_text(tmp_path / "旧.xls")
    (tmp_path / "坏.xlsx").write_bytes(b"not a zip at all")
    with pytest.raises(office.OfficeError, match="打不开"):
        office.xlsx_text(tmp_path / "坏.xlsx")
    zipfile.ZipFile(tmp_path / "空.xlsx", "w").close()
    with pytest.raises(office.OfficeError):
        office.xlsx_text(tmp_path / "空.xlsx")


# ── filling: the copy shows exactly the listed writes ────────────────────────────────────────────────────────────

def test_the_original_is_untouched_and_the_copy_shows_exactly_the_writes_and_nothing_else(form, outbox):
    before_bytes, before = sha(form), snapshot(form)
    done = fill(form, outbox, [{"cell": "A6", "value": "ACE7CN"}, {"cell": "B6", "value": "A7260101001"},
                               {"cell": "D6", "value": "299", "number": True}, {"cell": "E6", "value": "是"},
                               {"cell": "C6", "value": "测试贝雷帽 羊毛"}])
    assert sha(form) == before_bytes                                             # (the original, byte for byte)
    assert done["path"].parent == outbox and done["path"].name == "给机构.xlsx" and done["written"] == 5
    assert done["path"].stat().st_mode & 0o777 == FILE_MODE
    assert done["lines"] == ["A6: (空) → 「ACE7CN」", "B6: (空) → 「A7260101001」", "D6: (空) → 299", "E6: (空) → 「是」",
                             "C6: (空) → 「测试贝雷帽 羊毛」"] and done["refused"] == []
    after = snapshot(done["path"])
    assert changed_cells(before, after, SHEET) == {"A6", "B6", "D6", "E6", "C6"}
    same_but_cells(before, after, SHEET)                                         # (merges, widths, hidden, validation, picture, comment …)
    assert after[SHEET]["images"] == before[SHEET]["images"]
    assert after[SHEET]["cells"]["D6"][:2] == ("299", "n") and after[SHEET]["cells"]["A6"][1] == "s"
    assert after[SHEET]["cells"]["F4"][:2] == ("=D4*0.9", "f")                    # (the formulas stay formulas)


def test_a_cell_that_holds_something_is_refused_unless_the_entry_says_overwrite(form, outbox):
    before = snapshot(form)
    done = fill(form, outbox, [{"cell": "A4", "value": "别的牌子"}, {"cell": "D4", "value": "1"}, {"cell": "A6", "value": "ACE7CN"}])
    assert done["written"] == 1 and done["lines"] == ["A6: (空) → 「ACE7CN」"]
    assert [r.split("：")[0] for r in done["refused"]] == ["A4", "D4"] and "已经有内容「ACE7CN」" in done["refused"][0]
    assert "overwrite" in done["refused"][0]
    assert changed_cells(before, snapshot(done["path"]), SHEET) == {"A6"}
    again = fill(form, outbox, [{"cell": "A4", "value": "别的牌子", "overwrite": True}], name="覆盖")
    assert again["lines"] == ["A4: 「ACE7CN」 → 「别的牌子」（覆盖了原来的内容）"]               # (the old value is in the report)
    assert snapshot(again["path"])[SHEET]["cells"]["A4"][0] == "别的牌子"


def test_a_formula_cell_is_never_written_not_even_with_overwrite(form, outbox):
    done = fill(form, outbox, [{"cell": "F4", "value": "99", "overwrite": True}, {"cell": "F6", "value": "x"}, {"cell": "A6", "value": "a"}])
    assert [r.split("：")[0] for r in done["refused"]] == ["F4", "F6"] and all("公式" in r for r in done["refused"])
    after = snapshot(done["path"])
    assert after[SHEET]["cells"]["F4"][:2] == ("=D4*0.9", "f") and after[SHEET]["cells"]["F6"][:2] == ("=D6*0.9", "f")


def test_a_cell_inside_a_merged_range_must_be_its_top_left_one(form, outbox):
    done = fill(form, outbox, [{"cell": "I4", "value": "x"}, {"cell": "B1", "value": "y"}, {"cell": "H4", "value": "ok"}])
    assert done["lines"] == ["H4: (空) → 「ok」"]
    assert "只能写它的左上角 H4（合并格 H4:I4）" in done["refused"][0] and "只能写它的左上角 A1" in done["refused"][1]


def test_a_value_starting_with_a_formula_character_is_written_as_text(form, outbox):
    values = {"A6": "=1+1", "A7": "+1+1", "A9": "-2+3", "A10": "@SUM(A1:A3)", "A11": '=HYPERLINK("http://x","y")'}
    done = fill(form, outbox, [{"cell": c, "value": v} for c, v in values.items()])
    assert done["written"] == 5
    after = snapshot(done["path"])
    for coord, value in values.items():
        assert after[SHEET]["cells"][coord][:2] == (value, "s") and after[SHEET]["cells"][coord][8] is True     # text, quote prefix
    sheet_xml = package_parts(done["path"])["xl/worksheets/sheet1.xml"].decode("utf-8")
    assert not any(f"<f>{v.lstrip('=')}" in sheet_xml for v in values.values())             # (no <f> element came from a value)
    assert sheet_xml.count("<f>") == 8                                                       # (only the form's own 8 formulas)


def test_a_plain_number_text_is_text_and_number_true_writes_a_number(form, outbox):
    done = fill(form, outbox, [{"cell": "A6", "value": "-5"}, {"cell": "A7", "value": "0.25", "number": True},
                               {"cell": "A9", "value": "-5", "number": True}, {"cell": "A10", "value": 3}])
    after = snapshot(done["path"])[SHEET]["cells"]
    assert after["A6"][:2] == ("-5", "s") and after["A6"][8] is False                       # (a plain number is no injection: no prefix)
    assert after["A7"][:2] == ("0.25", "n") and after["A9"][:2] == ("-5", "n") and after["A10"][:2] == ("3", "n")
    for n, (bad, words) in enumerate((("25%", "number 为 true"), ("1,000", "number 为 true"), ("=1+1", "number 为 true"),
                                      ("一百", "number 为 true"), ("1e5", "number 为 true"), ("", "是空的"))):
        refused = fill(form, outbox, [{"cell": "A11", "value": bad, "number": True}, {"cell": "A6", "value": "ok"}], name=f"n{n}")
        assert refused["written"] == 1 and refused["refused"][0].startswith("A11：") and words in refused["refused"][0], bad


def test_a_dropdown_column_only_takes_one_of_its_choices(form, outbox):
    done = fill(form, outbox, [{"cell": "E6", "value": "是"}, {"cell": "E7", "value": "也许"}, {"cell": "E9", "value": "否"}])
    assert [x.split(":")[0] for x in done["lines"]] == ["E6", "E9"]
    assert done["refused"] == ["E7：这一格是下拉，只能填：是 / 否（「也许」不是）"]


def test_text_limits_and_control_characters_are_refused_per_cell(form, outbox):
    done = fill(form, outbox, [{"cell": "A6", "value": "x" * 2001}, {"cell": "A7", "value": "a\x07b"}, {"cell": "A9", "value": "ａ‮b"},
                               {"cell": "A10", "value": "x" * 2000}, {"cell": "A11", "value": "第一行\n第二行"}])
    assert [r.split("：")[0] for r in done["refused"]] == ["A6", "A7", "A9"]
    after = snapshot(done["path"])[SHEET]["cells"]
    assert len(after["A10"][0]) == 2000 and after["A11"][0] == "第一行\n第二行"


def test_a_locked_cell_of_a_protected_sheet_is_not_written(tmp_path, outbox):
    def protect(wb, ws):
        ws.protection.sheet = True
        ws["A6"].protection = openpyxl.styles.Protection(locked=False)
    path = make_form(tmp_path / "p.xlsx", extra=protect)
    done = fill(path, outbox, [{"cell": "A6", "value": "ok"}, {"cell": "A7", "value": "no"}])
    assert done["lines"] == ["A6: (空) → 「ok」"] and "锁定" in done["refused"][0]
    assert "这张表开了保护" in office.xlsx_text(path)


def test_a_mistake_in_the_plan_writes_nothing_and_makes_no_file(form, outbox):
    bad = [([{"cell": "A6", "value": "a"}, {"cell": "A6", "value": "b"}], "写了两次"),
           ([{"cell": "ZZZZ9", "value": "a"}], "不是格子的地址"), ([{"cell": "A0", "value": "a"}], "超出了表格"),
           ([{"cell": "XFE1", "value": "a"}], "超出了表格"), ([{"cell": "A6", "value": "a", "colour": "red"}], "不认识的项"),
           (["A6"], "要是"), ([{"cell": "A6", "value": "a"}] * 2, "写了两次"), ([{"cell": "A%d" % n, "value": "x"} for n in range(1, 402)], "最多 400")]
    for cells, words in bad:
        with pytest.raises(office.OfficeError, match=words):
            fill(form, outbox, cells)
    with pytest.raises(office.OfficeError, match="没有叫「没有」的工作表"):
        fill(form, outbox, [{"cell": "A6", "value": "a"}], sheet="没有")
    assert not outbox.exists() or list(outbox.iterdir()) == []


def test_when_every_cell_is_refused_no_file_is_made(form, outbox):
    done = fill(form, outbox, [{"cell": "A4", "value": "x"}, {"cell": "F4", "value": "x"}])
    assert done["path"] is None and done["written"] == 0 and len(done["refused"]) == 2
    assert not outbox.exists() or list(outbox.iterdir()) == []


def test_the_copy_never_overwrites_a_file_and_its_name_cannot_leave_the_folder(form, outbox):
    first = fill(form, outbox, [{"cell": "A6", "value": "1"}], name="给机构")["path"]
    second = fill(form, outbox, [{"cell": "A6", "value": "2"}], name="给机构")["path"]
    third = fill(form, outbox, [{"cell": "A6", "value": "3"}], name="给机构.xlsx")["path"]
    assert [p.name for p in (first, second, third)] == ["给机构.xlsx", "给机构-2.xlsx", "给机构-3.xlsx"]
    assert snapshot(first)[SHEET]["cells"]["A6"][0] == "1"                       # (the first is still the first)
    for name, expect in (("../../etc/passwd", "passwd"), ("a/b\\c", "c"), ("  ..  ", "副本"), ("CON", "_CON"), ("x\x00y‮", "xy"),
                         ("名" * 200, "名" * 80)):
        got = fill(form, outbox, [{"cell": "A6", "value": "z"}], name=name)["path"]
        assert got.parent == outbox and got.stem.startswith(expect) and got.suffix == ".xlsx", (name, got.name)
    assert sorted(p.name for p in outbox.parent.iterdir()) == ["outbox", "上播表.xlsx"]


def test_a_picture_is_placed_in_its_cell_shrunk_to_fit_and_the_old_picture_stays(form, outbox, tmp_path):
    big = png_file(tmp_path / "大图.png", 800, 600)
    done = fill(form, outbox, [], pictures=[{"cell": "B7", "path": big}])
    assert done["written"] == 0 and done["path"] is not None and len(done["pictures"]) == 1
    wb = openpyxl.load_workbook(str(done["path"]))
    images = wb[SHEET]._images
    assert len(images) == 2 and sorted(f"{i.anchor._from.col},{i.anchor._from.row}" for i in images) == ["1,5", "1,6"]
    placed = next(i for i in images if i.anchor._from.row == 6)
    shown_w, shown_h = placed.anchor.ext.width / 9525, placed.anchor.ext.height / 9525          # (the size it is DRAWN at, in pixels)
    # (P11) row 7 (15 pt) is first raised to 100 pt: the picture is as wide as its column, not a dot of 26×20 pixels
    assert wb[SHEET].row_dimensions[7].height == 100 and wb[SHEET].row_dimensions[6].height == 60
    assert 60 <= shown_w <= 64 + 1 and shown_h <= 100 * 96 / 72 + 1 and abs(shown_w / shown_h - 800 / 600) < 0.15
    assert "放了图 大图.png" in done["pictures"][0] and "第 7 行拉高了好放图" in done["pictures"][0] and "格子很小" not in done["pictures"][0]
    banner = png_file(tmp_path / "横幅.png", 1600, 100)
    thin = fill(form, outbox, [], pictures=[{"cell": "B9", "path": banner}], name="横幅")
    assert "格子很小" in thin["pictures"][0]                                     # (a narrow column still makes a banner small: it is said)
    tall = png_file(tmp_path / "x.png", 100, 100)
    nothing = fill(form, outbox, [], pictures=[{"cell": "B6", "path": tall}, {"cell": "A4", "path": tall}, {"cell": "I4", "path": tall}], name="拒")
    assert nothing["path"] is None and len(nothing["refused"]) == 3
    assert "已经有一张图" in nothing["refused"][0] and "已经有内容" in nothing["refused"][1] and "合并格" in nothing["refused"][2]


def test_a_picture_in_a_tall_row_keeps_its_ratio_and_is_never_enlarged(form, outbox, tmp_path):
    small = png_file(tmp_path / "小.png", 20, 10)
    done = fill(form, outbox, [], pictures=[{"cell": "C9", "path": small}])
    image = next(i for i in openpyxl.load_workbook(str(done["path"]))[SHEET]._images if i.anchor._from.row == 8)
    assert (image.anchor.ext.width / 9525, image.anchor.ext.height / 9525) == (20, 10)


def test_a_picture_row_is_raised_only_when_low_and_a_merged_box_counts_all_its_rows(tmp_path, outbox):
    def shape(wb, ws):
        ws.row_dimensions[9].height = 120
        ws.merge_cells("H10:H12")
        ws.row_dimensions[11].height = 40                                        # (the box H10:H12 is 15 + 40 + 15 = 70 pt)
    path = make_form(tmp_path / "高.xlsx", extra=shape)
    pic = png_file(tmp_path / "p.png", 300, 300)
    done = fill(path, outbox, [], pictures=[{"cell": "C9", "path": pic}, {"cell": "H10", "path": pic}, {"cell": "J13", "path": pic}])
    rows = openpyxl.load_workbook(str(done["path"]))[SHEET].row_dimensions
    assert rows[9].height == 120                                                 # (tall enough: left as it was)
    assert rows[10].height == 45 and rows[11].height == 40                       # (the box made 100 pt by its first row)
    assert rows[13].height == 100
    assert "拉高" not in done["pictures"][0] and "第 10 行拉高了" in done["pictures"][1] and "第 13 行拉高了" in done["pictures"][2]
    again = fill(done["path"], outbox, [], pictures=[{"cell": "K13", "path": pic}], name="再放")
    assert openpyxl.load_workbook(str(again["path"]))[SHEET].row_dimensions[13].height == 100 and "拉高" not in again["pictures"][0]


def test_a_long_or_several_line_text_is_wrapped_and_its_row_raised_to_fit_never_lowered(form, outbox):
    title = "测试贝雷帽" * 10                                                     # (50 wide characters in column C, 40 wide: 3 lines)
    done = fill(form, outbox, [{"cell": "C7", "value": title}, {"cell": "A9", "value": "第一行\n第二行"}, {"cell": "A10", "value": "x" * 2000},
                               {"cell": "C6", "value": "两行\n的字"}, {"cell": "B9", "value": "短"}, {"cell": "C4", "value": title}])
    assert done["written"] == 6 and done["refused"] == []
    ws = openpyxl.load_workbook(str(done["path"]))[SHEET]
    assert ws["C7"].alignment.wrap_text is True and ws["C7"].alignment.vertical == "center"
    assert ws.row_dimensions[7].height == 3 * 15 + 4
    assert ws.row_dimensions[9].height == 2 * 15 + 4 and ws["A9"].alignment.wrap_text is True
    assert ws.row_dimensions[10].height == 220                                   # (never higher than this)
    assert ws.row_dimensions[6].height == 60 and ws["C6"].alignment.wrap_text is True   # (high enough already: never lowered)
    assert not ws["B9"].alignment.wrap_text                                      # (a short text is left as it is)
    assert ws["C4"].fill.fgColor.rgb.endswith("FFFF00") and ws["C4"].border.left.style == "thin"   # (its other styles kept)


def test_a_cell_that_already_holds_the_value_is_not_written_and_not_called_an_overwrite(form, outbox):
    done = fill(form, outbox, [{"cell": "A4", "value": "ACE7CN"}, {"cell": "D4", "value": "104"}, {"cell": "D5", "value": "105", "number": True},
                               {"cell": "A5", "value": " ACE7CN ", "overwrite": True}])
    assert done["path"] is None and done["written"] == 0 and done["refused"] == [] and done["lines"] == []
    assert done["unchanged"] == ["A4: 「ACE7CN」", "D4: 「104」", "D5: 「105」", "A5: 「ACE7CN」"]
    assert not outbox.exists() or list(outbox.iterdir()) == []
    mixed = fill(form, outbox, [{"cell": "A4", "value": "ACE7CN"}, {"cell": "A6", "value": "ACE7CN"},
                                {"cell": "D4", "value": "104元", "overwrite": True}, {"cell": "A5", "value": "别的"}])
    assert mixed["written"] == 2 and mixed["unchanged"] == ["A4: 「ACE7CN」"] and [r.split("：")[0] for r in mixed["refused"]] == ["A5"]
    assert mixed["lines"] == ["A6: (空) → 「ACE7CN」", "D4: 「104」 → 「104元」（覆盖了原来的内容）"]
    after = snapshot(mixed["path"])[SHEET]["cells"]
    assert after["A4"][:2] == ("ACE7CN", "s") and after["D5"][:2] == ("105", "n")


# ── what openpyxl keeps and what it drops: found by making the part and round-tripping it ───────────────────────────

def roundtrip(path, tmp_path):
    out = tmp_path / "rt.xlsx"
    with warnings.catch_warnings():
        warnings.simplefilter("ignore")
        openpyxl.load_workbook(str(path), rich_text=True).save(str(out))
    return out


def test_what_openpyxl_keeps_on_a_round_trip(form, tmp_path):
    before, after = snapshot(form), snapshot(roundtrip(form, tmp_path))
    assert before == after                                                       # (cells, styles, merges, widths, hidden, validations, cf, …)
    original, copy = package_parts(form), package_parts(roundtrip(form, tmp_path))
    media = [n for n in original if n.startswith("xl/media/")]
    assert media and all(original[n] == copy[n] for n in media)                  # (the picture's bytes are identical)


def test_the_original_has_no_warning_but_the_formulas_one(form):
    assert office.xlsx_warnings(form) == ["有公式（副本里公式还在，但没有算好的值：用 Excel / WPS 打开才会算出来，微信里直接预览可能是空白）"]


def test_what_openpyxl_drops(form, tmp_path):
    """Each line of ``xlsx_warnings`` has its part here: made, named by the warning, and gone after the round trip."""
    # a text box (a drawing shape)
    shape = tmp_path / "shape.xlsx"
    parts = package_parts(form)
    drawing = first_drawing(parts)
    parts[drawing] = parts[drawing].decode("utf-8").replace("</wsDr>", SHAPE_XML + "</wsDr>").encode("utf-8")
    write_parts(parts, shape)
    assert any("文本框 / 形状 1 个" in w for w in office.xlsx_warnings(shape))
    assert "填写说明" not in package_parts(roundtrip(shape, tmp_path))[drawing].decode("utf-8")
    assert "填写说明" in package_parts(shape)[drawing].decode("utf-8")
    # an Excel 2010 extension (sparklines)
    spark = tmp_path / "spark.xlsx"
    write_parts(package_parts(form), spark)
    patch_xml(spark, "xl/worksheets/sheet1.xml", "</worksheet>", SPARKLINE_XML + "</worksheet>")
    assert any("Excel 2010 以后的扩展" in w for w in office.xlsx_warnings(spark))
    assert "sparkline" not in package_parts(roundtrip(spark, tmp_path))["xl/worksheets/sheet1.xml"].decode("utf-8")
    # the calculated value of a formula
    cached = tmp_path / "cached.xlsx"
    write_parts(package_parts(form), cached)
    patch_xml(cached, "xl/worksheets/sheet1.xml", "<f>D4*0.9</f><v></v>", "<f>D4*0.9</f><v>93.6</v>")
    assert openpyxl.load_workbook(str(cached), data_only=True)[SHEET]["F4"].value == 93.6
    assert openpyxl.load_workbook(str(roundtrip(cached, tmp_path)), data_only=True)[SHEET]["F4"].value is None
    assert openpyxl.load_workbook(str(roundtrip(cached, tmp_path)))[SHEET]["F4"].value == "=D4*0.9"
    # parts openpyxl has no model for: form controls, slicers, embedded objects, threaded comments
    for name, words, rel in (("xl/ctrlProps/ctrlProp1.xml", "表单控件", "http://schemas.microsoft.com/office/2006/relationships/ctrlProp"),
                             ("xl/slicers/slicer1.xml", "切片器", "http://schemas.microsoft.com/office/2007/relationships/slicer"),
                             ("xl/embeddings/oleObject1.bin", "嵌入的对象", "http://schemas.openxmlformats.org/officeDocument/2006/relationships/oleObject"),
                             ("xl/threadedComments/threadedComment1.xml", "会话批注", "http://schemas.microsoft.com/office/2017/10/relationships/threadedComment")):
        path = tmp_path / (name.split("/")[1] + ".xlsx")
        write_parts(package_parts(form), path)
        inject(path, name, b"<x/>", rels_of="xl/worksheets/sheet1.xml", rel_type=rel, content_type="application/xml")
        assert any(words in w for w in office.xlsx_warnings(path)), name
        assert name in package_parts(path) and name not in package_parts(roundtrip(path, tmp_path)), name


def test_the_parts_the_review_found_lost_are_warned_about_and_each_is_gone_after_a_round_trip(form, tmp_path):
    """Review N8 (p_loss.py): a macro project, the marks of in-cell pictures, connections, the people of threaded comments, a
    header / footer picture: made, named by the warning, gone after the round trip."""
    cases = [("xl/connections.xml", "外部数据连接", "http://schemas.openxmlformats.org/officeDocument/2006/relationships/connections"),
             ("xl/persons/person.xml", "批注人的名单", "http://schemas.microsoft.com/office/2017/10/relationships/person"),
             ("xl/metadata.xml", "metadata", "http://schemas.openxmlformats.org/officeDocument/2006/relationships/sheetMetadata")]
    for name, words, rel in cases:
        path = tmp_path / (name.split("/")[-1] + ".xlsx")
        write_parts(package_parts(form), path)
        inject(path, name, b"<x/>", rels_of="xl/workbook.xml", rel_type=rel, content_type="application/xml")
        assert any(words in w for w in office.xlsx_warnings(path)), name
        assert name in package_parts(path) and name not in package_parts(roundtrip(path, tmp_path)), name
        assert office.xlsx_cannot_fill(path) == ""                      # (a warning, not a refusal)
    header = tmp_path / "header.xlsx"
    write_parts(package_parts(form), header)
    patch_xml(header, "xl/worksheets/sheet1.xml", "</worksheet>", '<legacyDrawingHF xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" r:id="rIdH1"/></worksheet>')
    assert any("页眉 / 页脚里有图" in w for w in office.xlsx_warnings(header))
    assert "legacyDrawingHF" not in package_parts(roundtrip(header, tmp_path))["xl/worksheets/sheet1.xml"].decode("utf-8")


def test_a_file_with_a_macro_project_or_pictures_in_cells_is_not_filled_at_all_but_is_still_read(form, tmp_path, outbox):
    """Review N8: the copy would silently lose them (p_loss.py, p_incell.py); the shop fills such a file by hand."""
    vba = tmp_path / "macro.xlsx"
    write_parts(package_parts(form), vba)
    inject(vba, "xl/vbaProject.bin", b"MACRO-BYTES", rels_of="xl/workbook.xml", rel_type="http://schemas.microsoft.com/office/2006/relationships/vbaProject",
           content_type="application/vnd.ms-office.vbaProject")
    cell = tmp_path / "incell.xlsx"
    write_parts(package_parts(form), cell)
    inject(cell, "xl/richData/rdrichvalue.xml", b"<rvData/>", rels_of="xl/workbook.xml",
           rel_type="http://schemas.microsoft.com/office/2022/10/relationships/richValueRel", content_type="application/xml")
    inject(cell, "xl/metadata.xml", b"<metadata/>", rels_of="xl/workbook.xml",
           rel_type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/sheetMetadata", content_type="application/xml")
    for path, words in ((vba, "宏（VBA 程序）"), (cell, "放在单元格里的图片")):
        assert any(words.split("（")[0] in w for w in office.xlsx_warnings(path)), path.name
        with pytest.raises(office.OfficeError) as e:
            fill(path, outbox, [{"cell": "A6", "value": "x"}])
        assert words in str(e.value) and "请店主自己在 Excel 里填" in str(e.value)
        assert not outbox.exists() or not list(outbox.iterdir())
        assert "表头：第 3 行" in office.xlsx_text(path)                      # (reading is fine)


@pytest.mark.parametrize("cell, why", [
    ({"cell": "C2", "value": "1" + "0" * 400, "number": True}, "超过 15 位"), ({"cell": "C2", "value": "9" * 20, "number": True}, "超过 15 位"),
    ({"cell": "C2", "value": 10 ** 400}, "超过 15 位"), ({"cell": "D2", "value": "a￾b"}, "存不进文件的字符"), ({"cell": "D2", "value": "a￿b"}, "存不进文件的字符"),
    ({"cell": "D2", "value": "a\ud800b"}, "存不进文件的字符"), ({"cell": "D2", "value": "\udfff"}, "存不进文件的字符")])
def test_the_three_crashes_of_the_review_are_plain_refusals_of_that_cell(form, outbox, cell, why):
    """Review N11 (p_misc3.py): a 400-digit number (OverflowError), U+FFFE / U+FFFF (ValueError from the XML writer) and a lone
    surrogate (UnicodeEncodeError) ended the whole call with a trace; now that cell is refused and listed, the others are written."""
    done = fill(form, outbox, [cell, {"cell": "B9", "value": "好的"}])
    assert done["written"] == 1 and done["lines"] == ["B9: (空) → 「好的」"]
    assert len(done["refused"]) == 1 and why in done["refused"][0] and done["refused"][0].startswith(cell["cell"])


def test_a_15_digit_number_still_goes_in_as_a_number(form, outbox):
    done = fill(form, outbox, [{"cell": "D9", "value": "123456789012345", "number": True}, {"cell": "D10", "value": 999999999999999}])
    assert done["written"] == 2 and not done["refused"]


def test_a_charts_extension_is_dropped_and_the_chart_is_warned_about(tmp_path):
    from openpyxl.chart import BarChart, Reference
    wb = openpyxl.Workbook()
    ws = wb.active
    ws.append(["a", 1])
    ws.append(["b", 2])
    chart = BarChart()
    chart.add_data(Reference(ws, min_col=2, min_row=1, max_row=2))
    ws.add_chart(chart, "D2")
    wb.save(str(tmp_path / "c.xlsx"))
    patch_xml(tmp_path / "c.xlsx", "xl/charts/chart1.xml", "</chartSpace>",
              '<extLst><ext uri="{x}" xmlns:c16r3="http://schemas.microsoft.com/office/drawing/2017/03/chart"><c16r3:dataDisplayOptions16/>'
              "</ext></extLst></chartSpace>")
    assert any("图表 1 个" in w for w in office.xlsx_warnings(tmp_path / "c.xlsx"))
    kept = package_parts(roundtrip(tmp_path / "c.xlsx", tmp_path))["xl/charts/chart1.xml"]
    assert b"barChart" in kept and b"dataDisplayOptions16" not in kept                      # (the chart stays, its extension goes)


def test_rich_text_inside_a_cell_survives_a_fill(tmp_path, outbox):
    wb = openpyxl.Workbook()
    wb.active.title = "S"
    wb.active.append(["标题", "a", "b"])
    wb.active.append(["x", "y", "z"])
    wb.save(str(tmp_path / "r.xlsx"))
    patch_xml(tmp_path / "r.xlsx", "xl/worksheets/sheet1.xml", "<is><t>x</t></is>", "<is><r><rPr><b/></rPr><t>粗</t></r><r><t>细</t></r></is>")
    done = office.fill_xlsx(tmp_path / "r.xlsx", outbox, "r", "S", [{"cell": "D2", "value": "ok"}])
    kept = package_parts(done["path"])["xl/worksheets/sheet1.xml"].decode("utf-8")
    assert "<is><r><rPr><b" in kept and kept.count("<r>") == 2                              # (the bold run is still a run)
    plain = tmp_path / "plain.xlsx"
    with warnings.catch_warnings():
        warnings.simplefilter("ignore")
        openpyxl.load_workbook(str(tmp_path / "r.xlsx")).save(str(plain))                   # (without rich_text=True the runs are flattened: why the fill asks for it)
    assert "<r>" not in package_parts(plain)["xl/worksheets/sheet1.xml"].decode("utf-8")


def test_the_answer_of_a_fill_carries_what_the_original_has_that_the_copy_does_not(form, outbox, tmp_path):
    spark = tmp_path / "spark.xlsx"
    write_parts(package_parts(form), spark)
    patch_xml(spark, "xl/worksheets/sheet1.xml", "</worksheet>", SPARKLINE_XML + "</worksheet>")
    done = fill(spark, outbox, [{"cell": "A6", "value": "x"}])
    joined = "\n".join(done["warnings"])
    assert "Excel 2010 以后的扩展" in joined and "没有算好的值" in joined and "Sparkline" in joined
