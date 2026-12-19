"""src/agent/tools/office_tools.py: the Excel / PowerPoint tools as the model calls them (through the registry): what each answers,
that every path argument is confined to the work folder (a ``..``, an absolute path, a link that leaves it), that a name cannot
leave ``outbox/``, that no phone number reaches a file, that the original is never touched, that the answers are fenced as other
people's words.  Needs openpyxl and python-pptx (skipped where they are not installed); the same tools with the libraries absent
are in test_agent_office_missing.py.
"""

import json
import os

import pytest

from portable_fs import make_link

pytest.importorskip("openpyxl")
pytest.importorskip("pptx")
pytest.importorskip("PIL")

from src.agent import settings as agent_settings  # noqa: E402
from src.agent import tools as agent_tools  # noqa: E402
from src.agent.base import LOCAL, Ctx  # noqa: E402
from src.agent.sendkind import file_entry, sheets_of  # noqa: E402

from agent_office_support import make_deck, make_form, png_file, sha, snapshot  # noqa: E402
from test_agent_reads import make_settings  # noqa: E402

TOOLS = ("chat_file", "xlsx_read", "xlsx_fill", "pptx_read", "pptx_fill")


@pytest.fixture
def world(tmp_path):
    settings = make_settings(tmp_path)
    agent_settings.prepare(settings)
    ws = settings.workspace
    registry = agent_tools.all_tools(settings)
    ctx = Ctx(settings=settings, session="s-office", workspace=ws)
    (ws / "文件").mkdir()                                            # (made by chat_file in real use)
    make_form(ws / "文件" / "上播表.xlsx")
    make_deck(ws / "文件" / "手卡.pptx")
    png_file(ws / "图片" / "红.png", 60, 60)

    class World:
        pass
    w = World()
    w.settings, w.ws, w.registry, w.ctx, w.tmp = settings, ws, registry, ctx, tmp_path
    w.call = lambda name, **args: registry.call(ctx, name, args)
    return w


def test_the_five_file_tools_are_registered_local_with_object_schemas_and_no_extra_arguments(world):
    for name in TOOLS:
        tool = world.registry.get(name)
        assert tool is not None and tool.kind == LOCAL and tool.schema["type"] == "object" and tool.schema["additionalProperties"] is False
    assert world.registry.get("xlsx_fill").schema["required"] == ["path", "sheet", "cells", "out_name"]
    assert world.registry.get("pptx_fill").schema["required"] == ["path", "out_name", "fills"]
    odd = world.call("xlsx_read", path="文件/上播表.xlsx", colour="red")
    assert odd.error and "不认识的参数：colour" in odd.text


def test_xlsx_read_answers_with_the_forms_text_fenced_as_other_peoples_words(world):
    got = world.call("xlsx_read", path="文件/上播表.xlsx", rows="4-5")
    assert not got.error and got.untrusted and "表头：第 3 行" in got.text and "A4=ACE7CN" in got.text
    assert world.call("xlsx_read", path="文件/上播表.xlsx", sheet="说明").text.count("【说明】") == 1
    assert world.call("xlsx_read", path="文件/上播表.xlsx", max_cells=0).error
    missing = world.call("xlsx_read", path="文件/没有.xlsx")
    assert missing.error and "没有这个文件" in missing.text and "chat_file" in missing.text
    wrong = world.call("xlsx_read", path="文件/手卡.pptx")
    assert wrong.error and "只处理 .xlsx" in wrong.text
    bad = world.call("xlsx_read", path="文件/上播表.xlsx", sheet="没有这张")
    assert bad.error and bad.untrusted and "「上播表」" in bad.text


def test_xlsx_fill_writes_a_copy_and_answers_what_it_wrote_what_it_refused_and_what_the_copy_lacks(world):
    original = world.ws / "文件" / "上播表.xlsx"
    before, digest = snapshot(original), sha(original)
    got = world.call("xlsx_fill", path="文件/上播表.xlsx", sheet="上播表", out_name="给机构",
                     cells=[{"cell": "A6", "value": "ACE7CN"}, {"cell": "D6", "value": "0.25", "number": True}, {"cell": "A4", "value": "x"},
                            {"cell": "E6", "value": "也许"}])
    assert not got.error and got.untrusted and "视觉自检" in got.text            # (P13: the review pictures, operator-only, come along)
    assert got.images and all("对图单/审阅图/给机构/" in p.as_posix() for p in got.images)
    assert "已经存成副本，原件没动。写了 2 格：" in got.text and "A6: (空) → 「ACE7CN」" in got.text and "D6: (空) → 0.25" in got.text
    assert "没写的 2 处" in got.text and "A4：已经有内容「ACE7CN」" in got.text and "E6：这一格是下拉" in got.text
    assert "有公式（副本里公式还在，但没有算好的值" in got.text
    assert "文件在 outbox/给机构.xlsx" in got.text and "现在还没有发给任何人" in got.text and "propose_wechat_send" in got.text
    assert sha(original) == digest and snapshot(original) == before
    assert (world.ws / "outbox" / "给机构.xlsx").is_file()


def test_xlsx_fill_with_nothing_written_is_an_error_and_makes_no_file(world):
    got = world.call("xlsx_fill", path="文件/上播表.xlsx", sheet="上播表", out_name="空", cells=[{"cell": "A4", "value": "x"}])
    assert got.error and got.untrusted and "一格也没写成，没有生成文件" in got.text and "A4：已经有内容" in got.text
    assert not list((world.ws / "outbox").iterdir())
    for args, words in (({"cells": []}, "没有要写的格子"), ({"cells": "A6"}, "要写成列表"), ({"cells": [{"cell": "A6", "value": "x"}] * 2}, "写了两次"),
                        ({"sheet": ""}, "sheet 写工作表"), ({"out_name": " "}, "out_name 要写")):
        merged = {"path": "文件/上播表.xlsx", "sheet": "上播表", "out_name": "x", "cells": [{"cell": "A6", "value": "x"}], **args}
        got = world.call("xlsx_fill", **merged)
        assert got.error and words in got.text, args


def test_xlsx_fill_puts_a_picture_from_the_work_folder_into_a_cell(world):
    got = world.call("xlsx_fill", path="文件/上播表.xlsx", sheet="上播表", out_name="带图", cells=[{"cell": "A6", "value": "ACE7CN"}],
                     pictures=[{"cell": "B7", "path": "图片/红.png"}])
    assert not got.error and "B7: 放了图 红.png" in got.text
    bad = world.call("xlsx_fill", path="文件/上播表.xlsx", sheet="上播表", out_name="坏图", cells=[{"cell": "A6", "value": "x"}],
                     pictures=[{"cell": "B7", "path": "文件/上播表.xlsx"}])
    assert bad.error and "不是工作目录里的图片文件" in bad.text


def test_xlsx_fill_of_values_already_there_is_no_error_makes_no_file_and_lists_them(world):
    same = world.call("xlsx_fill", path="文件/上播表.xlsx", sheet="上播表", out_name="不变",
                      cells=[{"cell": "A4", "value": "ACE7CN"}, {"cell": "D4", "value": "104", "overwrite": True}])
    assert not same.error and same.untrusted and "什么都不用改，没有生成新文件" in same.text
    assert "- A4: 「ACE7CN」" in same.text and "- D4: 「104」" in same.text and "覆盖" not in same.text
    assert not (world.ws / "outbox").exists() or not list((world.ws / "outbox").iterdir())
    mixed = world.call("xlsx_fill", path="文件/上播表.xlsx", sheet="上播表", out_name="部分",
                       cells=[{"cell": "A4", "value": "ACE7CN"}, {"cell": "A6", "value": "ACE7CN"}])
    assert not mixed.error and "写了 1 格" in mixed.text and "本来就是要写的内容、没有动的 1 格：" in mixed.text and "- A4: 「ACE7CN」" in mixed.text
    refused = world.call("xlsx_fill", path="文件/上播表.xlsx", sheet="上播表", out_name="拒",
                         cells=[{"cell": "A4", "value": "ACE7CN"}, {"cell": "F4", "value": "1"}])
    assert refused.error and "一格也没写成" in refused.text and "F4：这一格是公式" in refused.text and "没有动的 1 格" in refused.text


def test_pptx_fill_deletes_pages_it_is_told_to_and_after_a_copy_says_how_to_delete_the_unused_ones(world):
    copied = world.call("pptx_fill", path="文件/手卡.pptx", out_name="复制", copy_slide={"slide": 2, "times": 2},
                        fills=[{"shape": "s3#1", "text": "贝雷帽"}])
    assert not copied.error and "delete_slides" in copied.text and "不要说删不了" in copied.text and "一共 5 页" in copied.text
    trimmed = world.call("pptx_fill", path="outbox/复制.pptx", out_name="删页", fills=[], delete_slides=[2, 5])
    assert not trimmed.error and "删掉了第 2、5 页（复制以后的页序）" in trimmed.text and "一共 3 页" in trimmed.text
    assert "不要说删不了" not in trimmed.text
    both = world.call("pptx_fill", path="文件/手卡.pptx", out_name="一起", copy_slide={"slide": 2, "times": 1}, fills=[], delete_slides=[2])
    assert not both.error and "删掉了第 2 页" in both.text and "不要说删不了" not in both.text
    assert world.call("pptx_fill", path="文件/手卡.pptx", out_name="多", fills=[], delete_slides=[1, 2, 3]).error


def test_pptx_read_and_fill_answer_in_the_same_way(world):
    read = world.call("pptx_read", path="文件/手卡.pptx", slides="2")
    assert not read.error and read.untrusted and "s2#2「TextBox 2」文本框" in read.text
    original = world.ws / "文件" / "手卡.pptx"
    digest = sha(original)
    got = world.call("pptx_fill", path="文件/手卡.pptx", out_name="填好", copy_slide={"slide": 2, "times": 1},
                     fills=[{"shape": "s3#1", "text": "贝雷帽"}, {"shape": "s3#6", "picture": "图片/红.png"}])
    assert not got.error and got.untrusted
    assert "已经存成副本，原件没动。复制了第 2 页 1 份：新的是第 3 页" in got.text and "一共 4 页。改了 2 处：" in got.text
    assert "s3#1「Title 1」: 「品名」 → 「贝雷帽」" in got.text and "视觉自检" in got.text
    assert "文件在 outbox/填好.pptx" in got.text and "现在还没有发给任何人" in got.text and sha(original) == digest
    wrong = world.call("pptx_fill", path="文件/手卡.pptx", out_name="错", fills=[{"shape": "s2#99", "text": "x"}])
    assert wrong.error and wrong.untrusted and "什么都没写" in wrong.text and not (world.ws / "outbox" / "错.pptx").exists()
    assert world.call("pptx_fill", path="文件/手卡.pptx", out_name="x", fills="s2#2").error


def test_pptx_preview_tool_returns_page_images(world):
    made = world.call("pptx_fill", path="文件/手卡.pptx", out_name="自检", fills=[{"shape": "s2#2", "text": "多行\n文本"}])
    assert not made.error
    got = world.call("pptx_preview", path="outbox/自检.pptx")
    assert not got.error and len(got.images) == 3 and "view_image" in got.text
    assert world.call("pptx_preview", path="文件/手卡.pptx").error


def test_pptx_fill_schema_accepts_picture_box_without_shape(world):
    schema = world.registry.get("pptx_fill").schema["properties"]["fills"]["items"]
    assert schema["properties"]["box"]["minItems"] == 4 and schema["properties"]["box"]["maxItems"] == 4
    got = world.call("pptx_fill", path="文件/手卡.pptx", out_name="坐标插图",
                     fills=[{"picture": "图片/红.png", "box": [1, 2, 4, 4]}])
    assert not got.error and "第 1 页新插图" in got.text and (world.ws / "outbox" / "坐标插图.pptx").is_file()


# ── every path argument stays inside the work folder ─────────────────────────────────────────────────────────────

@pytest.fixture
def outside(world):
    folder = world.tmp / "外面"
    folder.mkdir()
    make_form(folder / "别人的.xlsx")
    make_deck(folder / "别人的.pptx")
    png_file(folder / "别人的.png", 30, 30)
    world.outside_files = sorted(p.name for p in folder.iterdir())                 # (what must still be all that is there)
    return folder


def test_every_path_argument_of_every_tool_refuses_a_way_out_of_the_work_folder(world, outside):
    check_escapes(world, outside, ["../外面/别人的.xlsx", "文件/../../外面/别人的.xlsx",
                                   str(outside / "别人的.xlsx"), "/etc/hosts", "~/x.xlsx"])


def test_every_tool_refuses_links_outside_the_work_folder(world, outside):
    for ext in ("xlsx", "pptx", "png"):
        make_link(world.ws / "文件" / f"链接.{ext}", outside / f"别人的.{ext}")
    make_link(world.ws / "文件" / "外面", outside)
    check_escapes(world, outside, ["文件/链接.xlsx", "文件/外面/别人的.xlsx"])


def check_escapes(world, outside, paths):
    for bad in paths:
        sheet = bad
        deck = bad.replace(".xlsx", ".pptx")
        picture = bad.replace(".xlsx", ".png")
        calls = [("xlsx_read", {"path": sheet}),
                 ("xlsx_fill", {"path": sheet, "sheet": "上播表", "out_name": "x", "cells": [{"cell": "A6", "value": "x"}]}),
                 ("xlsx_fill", {"path": "文件/上播表.xlsx", "sheet": "上播表", "out_name": "x", "cells": [{"cell": "A6", "value": "x"}],
                                "pictures": [{"cell": "B7", "path": picture}]}),
                 ("pptx_read", {"path": deck}),
                 ("pptx_fill", {"path": deck, "out_name": "x", "fills": [{"shape": "s2#2", "text": "x"}]}),
                 ("pptx_fill", {"path": "文件/手卡.pptx", "out_name": "x", "fills": [{"shape": "s2#6", "picture": picture}]})]
        for name, args in calls:
            got = world.call(name, **args)
            assert got.error, (name, bad)
            assert "不在工作目录里" in got.text or "没有这个文件" in got.text or "不是工作目录里的图片文件" in got.text, (name, bad, got.text)
    assert not list((world.ws / "outbox").iterdir()) and not list(outside.glob("*-2*"))
    assert sorted(p.name for p in outside.iterdir()) == world.outside_files


def test_a_symlink_to_a_file_inside_the_work_folder_is_fine(world):
    make_link(world.ws / "文件" / "同一个.xlsx", world.ws / "文件" / "上播表.xlsx")
    assert not world.call("xlsx_read", path="文件/同一个.xlsx").error


def test_the_name_of_the_copy_cannot_leave_outbox(world, outside):
    got = world.call("xlsx_fill", path="文件/上播表.xlsx", sheet="上播表", out_name="../../../外面/逃", cells=[{"cell": "A6", "value": "x"}])
    assert not got.error and "文件在 outbox/逃.xlsx" in got.text and not (outside / "逃.xlsx").exists()


def test_outbox_itself_cannot_be_a_way_out(world, outside):
    (world.ws / "outbox").rmdir()
    make_link(world.ws / "outbox", outside)
    refused = world.call("xlsx_fill", path="文件/上播表.xlsx", sheet="上播表", out_name="x", cells=[{"cell": "A6", "value": "x"}])
    assert refused.error and "不在工作目录里" in refused.text
    assert sorted(p.name for p in outside.iterdir()) == world.outside_files


# ── no phone number is shown to the model (review N5) ──────────────────────────────────────────────────────────────

def test_the_reads_show_a_phone_number_in_any_cell_shape_text_or_comment_as_masked(world):
    import openpyxl
    from openpyxl.comments import Comment
    from pptx.util import Cm
    path = world.ws / "文件" / "含号码.xlsx"
    wb = openpyxl.Workbook()
    ws = wb.active
    ws.title = "表"
    ws.append(["品名", "联系", "备注", "x"])
    ws.append(["甲", "13800138000", "请打 +86 139-0000-1111 找小王", 13800138001])
    ws.append(["乙", "壹叁捌零零壹叁捌零零零", "138 0013 8002", "单号 3000000000000000901"])
    ws["A3"].comment = Comment("她的电话 138 0013 8003", "机构")
    ws["D1"] = "13800138004"
    wb.save(str(path))
    from pptx import Presentation
    prs = Presentation()
    slide = prs.slides.add_slide(prs.slide_layouts[5])
    slide.shapes.title.text = "联系 13800138005"
    box = slide.shapes.add_textbox(Cm(1), Cm(5), Cm(10), Cm(2))
    box.text_frame.text = "电话 138-0013-8006 / 备用 +8613800138007"
    table = slide.shapes.add_table(1, 2, Cm(1), Cm(8), Cm(8), Cm(2))
    table.table.cell(0, 0).text = "138 0013 8008"
    slide.notes_slide.notes_text_frame.text = "私下联系 13800138009"
    prs.save(str(world.ws / "文件" / "含号码.pptx"))
    xlsx = world.call("xlsx_read", path="文件/含号码.xlsx", rows="1-5")
    pptx = world.call("pptx_read", path="文件/含号码.pptx")
    for got in (xlsx, pptx):
        assert not got.error and got.untrusted and "（手机号，已遮）" in got.text
    for digits in ("1380013800", "139-0000", "13900001111", "壹叁捌", "138 0013", "138-0013"):
        assert digits not in xlsx.text and digits not in pptx.text, digits
    assert "单号 3000000000000000901" in xlsx.text and "品名" in xlsx.text and "请打" in xlsx.text and "找小王" in xlsx.text


# ── no phone number reaches a file ───────────────────────────────────────────────────────────────────────────────

@pytest.mark.parametrize("value", ["13800138000", "联系 138 0013 8000", "138-0013-8000", "１３８００１３８０００", "〈手机1〉", "电话〈手机2〉"])
def test_a_phone_number_or_its_placeholder_is_never_written_into_a_file(world, value):
    xlsx = world.call("xlsx_fill", path="文件/上播表.xlsx", sheet="上播表", out_name="号", cells=[{"cell": "A6", "value": value}])
    pptx = world.call("pptx_fill", path="文件/手卡.pptx", out_name="号", fills=[{"shape": "s2#2", "text": value}])
    for got in (xlsx, pptx):
        assert got.error and "手机号" in got.text
    assert not list((world.ws / "outbox").iterdir())


@pytest.mark.parametrize("value", [13800138000, 13800138000.0, 1.3800138e10, "+86 138 0013 8000", "86-13800138000", "138\n0013\n8000", "138*0013*8000",
                                   "壹叁捌零零壹叁捌零零零", "(+86)13800138000", "138（0013）8000", "138​0013​8000", "13800138000, 13 件"])
def test_a_phone_number_in_the_forms_the_review_found_is_never_written_into_a_file_a_json_number_included(world, value):
    """Review N3 (p_numphone.py / p_phone.py): the old guard read strings only, one separator at a time."""
    xlsx = world.call("xlsx_fill", path="文件/上播表.xlsx", sheet="上播表", out_name="号", cells=[{"cell": "A6", "value": value}])
    pptx = world.call("pptx_fill", path="文件/手卡.pptx", out_name="号", fills=[{"shape": "s2#2", "text": value}])
    for got in (xlsx, pptx):
        assert got.error and "手机号" in got.text, (value, got.text)
    assert not list((world.ws / "outbox").iterdir())


def test_a_phone_number_is_not_hidden_in_the_name_of_a_copy(world):
    for name in ("13800138000", "给 138 0013 8000", "+86 139-0000-1111"):
        xlsx = world.call("xlsx_fill", path="文件/上播表.xlsx", sheet="上播表", out_name=name, cells=[{"cell": "A6", "value": "x"}])
        pptx = world.call("pptx_fill", path="文件/手卡.pptx", out_name=name, fills=[{"shape": "s2#2", "text": "x"}])
        assert xlsx.error and pptx.error and "手机号" in xlsx.text and "手机号" in pptx.text
    assert not list((world.ws / "outbox").iterdir())


def test_a_number_that_is_not_a_phone_is_a_fine_value_even_as_a_json_number(world):
    got = world.call("xlsx_fill", path="文件/上播表.xlsx", sheet="上播表", out_name="数",
                     cells=[{"cell": "B6", "value": 123456789012345}, {"cell": "B7", "value": 0.25}, {"cell": "B8", "value": 75123456789012}])
    assert not got.error, got.text


def test_a_long_id_that_is_not_a_phone_number_is_fine(world):
    got = world.call("xlsx_fill", path="文件/上播表.xlsx", sheet="上播表", out_name="编号",
                     cells=[{"cell": "B6", "value": "3000000000000000901"}, {"cell": "B7", "value": "A7260101001A-M"}])
    assert not got.error


def test_the_files_the_copies_are_made_of_stay_under_the_work_folder_only(world):
    world.call("xlsx_fill", path="文件/上播表.xlsx", sheet="上播表", out_name="甲", cells=[{"cell": "A6", "value": "x"}])
    world.call("pptx_fill", path="文件/手卡.pptx", out_name="乙", fills=[{"shape": "s2#2", "text": "x"}])
    assert sorted(p.name for p in (world.ws / "outbox").iterdir()) == ["乙.pptx", "乙.pptx.changes.json", "甲.xlsx", "甲.xlsx.changes.json"]
    assert sorted(p.name for p in world.tmp.iterdir()) == ["home"]
    assert json.dumps(os.listdir(str(world.tmp)), ensure_ascii=False) == '["home"]'


def test_a_copy_made_here_is_a_file_the_send_door_accepts_and_the_received_original_is_one_too(world):
    """The last step of the plan is ``propose_wechat_send`` with the copy in ``files``: its file check takes ours."""
    world.call("xlsx_fill", path="文件/上播表.xlsx", sheet="上播表", out_name="给机构", cells=[{"cell": "A6", "value": "x"}])
    world.call("pptx_fill", path="文件/手卡.pptx", out_name="手卡", fills=[{"shape": "s2#2", "text": "x"}])
    for rel in ("outbox/给机构.xlsx", "outbox/手卡.pptx"):
        entry = file_entry(world.ws, rel, sheets_of(world.settings))
        assert entry["path"] == rel and entry["size"] > 0 and len(entry["sha256"]) == 64
