"""propose_deck_fill's preview: what it refuses (and says), and the card it files.  Read-only throughout: not one write tool of the
service is ever called here.  The decks are the real layout: boxes full of ``<label>：<value>`` lines."""

import json
import sys

import pytest

from portable_fs import make_link

from agent_deck_support import (FILE, LINK, MAIN, PRICE, SEND, FakeSlides, allowlist_guard, env, our_fills, other_page, png, shape,  # noqa: F401,E501
                                table, template_page)
from src.agent import slides

DUP = {"duplicate_template": True}
BRAND = "【品牌名】：ACE7CN\n【产品名】：测试贝雷帽\n【产品信息尺码/颜色】：\n【产品卖点】：\n【直播机制】："


def ok(out):
    assert not out.error, out.text
    return out


def refused(out, *words):
    assert out.error, out.text
    for w in words:
        assert w in out.text, (w, out.text)
    return out


def main_with(**values):
    """The big box's full text with the given label values (by label without brackets)."""
    out = []
    for line in MAIN.split("\n"):
        label = line.split("：")[0]
        out.append(f"{label}：{values.get(label.strip('【】'), '')}")
    return "\n".join(out)


def test_a_good_proposal_files_one_item_whose_card_lists_only_the_lines_that_change_and_writes_nothing(env):
    out = ok(env.fill(2, our_fills(), **DUP))
    assert "已列入确认卡 #1 第 1 项" in out.text and "填在线手卡 · 第 2 页（先复制模板页）" in out.text and "什么都没有做" in out.text
    card = env.card()
    assert card.startswith("确认卡 #1（1 项；")
    for line in ("文档：12月5日测试直播手卡（文件 FAKEDECK01）", "第 2 页（共 6 页）",
                 "先复制模板页，再填复制出来的那一页（复制出来的会是第 3 页）",
                 "形状 t-main（有 5 个标签行：改 2 处，其余 3 行不动；写进去的是整个框的新全文）",
                 "  【品牌名】：（空）→「ACE7CN」", "  【产品名】：（空）→「测试贝雷帽」",
                 "形状 t-price（有 4 个标签行：改 2 处，其余 2 行不动；写进去的是整个框的新全文）",
                 "  日常价：（空）→「399 元」", "  直播间价：（空）→「359 元」",
                 "执行前请在页面上看一眼这一页：回「执行」就算你看过了"):
        assert f"   {line}" in card, line
    assert "【产品信息尺码/颜色】：（空）" not in card                                          # (a line that stays is not listed)
    assert card.rstrip().splitlines()[-1].startswith("回「执行 1」")
    row = env.rows()[0]
    payload = json.loads(row["payload"])
    assert row["kind"] == "deck" and row["state"] == "proposed" and json.loads(row["targets"]) == [f"deck|{FILE}|2"]
    assert payload["fills"][0]["text"] == our_fills()[0]["text"]                           # (the FULL new text of the box is what is kept)
    assert payload["page"] == 2 and payload["file_id"] == FILE and payload["link"] == LINK and payload["duplicate_template"] is True
    assert payload["page_count"] == 6 and len(payload["page_digest"]) == 64 and payload["title"] == "12月5日测试直播手卡"
    assert env.fake.writes() == []                                                       # a preview reads and nothing else
    assert set(env.fake.names()) <= set(slides.READ_TOOLS)


def test_the_card_names_the_document_by_its_title_and_the_file_id_of_the_link_without_the_query(env):
    ok(env.call("propose_deck_fill", {"link": LINK + "?_t=1&nlc=1#x", "page": 4,
                                      "fills": [{"shape": "u-main", "text": "【品牌名】：ACE7CN\n【产品名】：测试贝雷帽\n【产品信息尺码/颜色】：\n【产品卖点】：\n【直播机制】："}]}))
    card = env.card()
    assert "文档：12月5日测试直播手卡（文件 FAKEDECK01）" in card and "第 4 页（共 6 页）" in card
    assert "先复制模板页" not in card and "  【产品名】：（空）→「测试贝雷帽」" in card
    assert json.loads(env.rows()[0]["payload"])["link"] == LINK


def test_a_default_value_is_changed_only_with_overwrite_and_the_card_shows_old_and_new(env):
    new = "寄样尺码颜色：M 黑色\n是否七天无理由：否\n有无运费险：有\n能否提供赠品："
    out = refused(env.fill(2, [*our_fills(), {"shape": "t-send", "text": new}], **DUP), "第 2 段「是否七天无理由：」原来有值「是」", "overwrite: true")
    assert env.rows() == []
    ok(env.fill(2, [*our_fills(), {"shape": "t-send", "text": new, "overwrite": True}], **DUP))
    card = env.card()
    assert "  是否七天无理由：原来：「是」→「否」" in card and "  寄样尺码颜色：（空）→「M 黑色」" in card and "  有无运费险：（空）→「有」" in card
    assert "形状 t-send（有 4 个标签行：改 3 处，其余 1 行不动" in card
    # the default kept as it is needs no overwrite
    ok(env.fill(2, [*our_fills(), {"shape": "t-send", "text": "寄样尺码颜色：M\n是否七天无理由：是\n有无运费险：\n能否提供赠品："}], **DUP))


def test_a_fill_that_keeps_every_label_passes_and_the_untouched_lines_are_counted(env):
    price = "日常价：\n直播间价：\n优惠券：\n能否叠加平台券：否"
    ok(env.fill(2, [our_fills()[0], {"shape": "t-price", "text": price}], **DUP))
    assert "形状 t-price（有 4 个标签行：改 1 处，其余 3 行不动" in env.card() and "  能否叠加平台券：（空）→「否」" in env.card()
    ok(env.fill(2, [our_fills()[0], {"shape": "t-price", "text": PRICE}], **DUP))                       # (no change at all in this box)
    assert "形状 t-price：这一框已经是这样，不用写" in env.card()


def test_a_label_may_not_be_dropped_reworded_reordered_or_have_its_colon_changed(env):
    refused(env.fill(2, [{"shape": "t-main", "text": BRAND.replace("【产品信息尺码/颜色】：\n", "")}], **DUP), "写进去的字比原来少了 1 段")
    refused(env.fill(2, [{"shape": "t-main", "text": BRAND.replace("【产品名】", "【商品名】")}], **DUP), "第 2 段原来是标签「【产品名】：」", "一字不能改")
    swapped = BRAND.split("\n")
    swapped[1], swapped[2] = swapped[2], swapped[1]
    refused(env.fill(2, [{"shape": "t-main", "text": "\n".join(swapped)}], **DUP), "第 2 段原来是标签「【产品名】：」", "顺序")
    refused(env.fill(2, [{"shape": "t-main", "text": BRAND.replace("【产品名】：", "【产品名】:")}], **DUP), "第 2 段原来是标签「【产品名】：」")     # (half-width colon)
    refused(env.fill(2, [{"shape": "t-main", "text": BRAND.replace("【产品名】", "产品名")}], **DUP), "一字不能改")                       # (the brackets are part of it)
    refused(env.fill(2, [{"shape": "t-main", "text": "前言一行\n" + BRAND}], **DUP), "第 1 段原来是标签「【品牌名】：」")              # (nothing before the first label)
    refused(env.fill(2, [{"shape": "t-main", "text": BRAND + "\n多写一行"}], **DUP), "多写了 1 段")
    refused(env.fill(2, [{"shape": "t-main", "text": BRAND + "\n【新标签】："}], **DUP), "多写了 1 段")
    refused(env.fill(2, [{"shape": "t-main", "text": BRAND.replace("【品牌名】：ACE7CN", "ACE7CN")}], **DUP), "第 1 段原来是标签「【品牌名】：」")   # (a value without its label)
    assert env.rows() == [] and env.fake.writes() == []


def test_two_labels_on_one_line_keep_both_and_the_values_go_after_them(env):
    ok(env.fill(2, [our_fills()[0], {"shape": "t-size", "text": "尺码表：见下表\n鞋子是否正码正拍 ：是   跟高：3cm"}], **DUP))
    assert "  鞋子是否正码正拍：（空）→「是   跟高：3cm」" in env.card() and "  尺码表：（空）→「见下表」" in env.card()
    refused(env.fill(2, [our_fills()[0], {"shape": "t-size", "text": "尺码表：\n鞋子是否正码正拍 ：是"}], **DUP), "后面原来还有标签「跟高：」")


def test_free_paragraphs_stay_and_may_be_added_only_at_the_end_of_a_box_that_ended_in_free_text(env):
    env.fake.edit(1, "t-send", SEND + "\n说明：请填满\n（以上为必填）")                    # a box that ends in a free paragraph
    keep = SEND.replace("是否七天无理由：是", "是否七天无理由：是") + "\n说明：请填满\n（以上为必填）"
    ok(env.fill(2, [our_fills()[0], {"shape": "t-send", "text": keep.replace("能否提供赠品：", "能否提供赠品：有")}], **DUP))
    refused(env.fill(2, [our_fills()[0], {"shape": "t-send", "text": keep.replace("（以上为必填）", "（改了）")}], **DUP), "第 6 段是说明文字", "不能改")
    ok(env.fill(2, [our_fills()[0], {"shape": "t-send", "text": keep + "\n再多一段说明"}], **DUP))
    assert "末尾多写的一段：「再多一段说明」" in env.card()
    refused(env.fill(2, [our_fills()[0], {"shape": "t-send", "text": keep + "\n新标签："}], **DUP), "多写了 1 段")


def test_an_instruction_box_is_never_written_not_even_with_overwrite(env):
    for sid in ("t-white", "t-howto"):
        refused(env.fill(2, [our_fills()[0], {"shape": sid, "text": "改一改"}], **DUP), "是说明文字", "不写（加 overwrite 也不写）")
        refused(env.fill(2, [our_fills()[0], {"shape": sid, "text": "改一改", "overwrite": True}], **DUP), "是说明文字")
    assert env.rows() == []
    ok(env.fill(2, [our_fills()[0], {"shape": "t-white", "text": "请上传官方白底图！"}], **DUP))             # (the same words: nothing to write)
    assert "形状 t-white：这一框已经是这样，不用写" in env.card()


def test_the_box_of_our_own_page_that_holds_just_our_brand_may_be_written_with_overwrite(env):
    refused(env.fill(5, [{"shape": "d-brand", "text": "ACE7CN 官方"}]), "我们的牌子名", "overwrite: true")
    ok(env.fill(5, [{"shape": "d-brand", "text": "ACE7CN 官方", "overwrite": True}]))
    assert "形状 d-brand（现在：「ACE7CN」，我们的牌子名）→ 「ACE7CN 官方」" in env.card()
    env.fake.edit(4, "d-brand", "ACE7CN 夏季款")                                                 # (more than the name: it is words now)
    refused(env.fill(5, [{"shape": "d-brand", "text": "x", "overwrite": True}]), "是说明文字")


def test_empty_boxes_are_written_whatever_their_box_reads(env):
    ok(env.fill(5, [{"shape": "d-ph1", "text": "第一句"}, {"shape": "d-ph2", "text": "第二句"}]))
    card = env.card()
    assert "形状 d-ph1（现在：空着）→ 「第一句」" in card and "形状 d-ph2（现在：空着）→ 「第二句」" in card


# ── the page must be ours, or the blank template to copy ─────────────────────────────────────────────────────────

def test_another_brands_page_is_refused_entirely(env):
    out = refused(env.fill(3, [{"shape": "o-main", "text": BRAND, "overwrite": True}]), "这一页是别的品牌的")
    assert out.untrusted and env.rows() == []                                           # (the refusal may quote the page: fenced)
    refused(env.fill(3, [{"shape": "o-main", "text": BRAND}], **DUP), "这一页是别的品牌的")
    assert env.fake.writes() == []


def test_an_instruction_page_is_not_a_card_page_and_is_neither_written_nor_duplicated(env):
    for page in (1, 6):
        refused(env.fill(page, [{"shape": f"n{1 if page == 1 else 2}-body", "text": "x", "overwrite": True}]), "这一页不是手卡页", "不写，也不复制")
        refused(env.fill(page, [{"shape": f"n{1 if page == 1 else 2}-body", "text": "x"}], **DUP), "这一页不是手卡页")
    env.fake.deck["pages"].append({"slide_id": "blank", "shapes": [shape("b-1", "")]})
    refused(env.fill(7, [{"shape": "b-1", "text": "x"}]), "这一页不是手卡页")
    assert env.rows() == []


def test_the_shared_template_is_never_filled_directly(env):
    refused(env.fill(2, our_fills()), "大家共用的空白模板", "先复制模板页")
    assert env.rows() == []


def test_a_page_that_is_ours_is_not_duplicated(env):
    refused(env.fill(4, [{"shape": "u-main", "text": BRAND}], **DUP), "已经有我们的牌子了", "不用复制")


def test_a_copy_of_the_template_must_get_our_brand_on_its_brand_line(env):
    refused(env.fill(2, [our_fills()[1]], **DUP), "「品牌」那一行写上我们的牌子")
    refused(env.fill(2, [{"shape": "t-main", "text": BRAND.replace("ACE7CN", "别家牌子")}], **DUP), "「品牌」那一行写上我们的牌子")
    refused(env.fill(2, [{"shape": "t-main", "text": BRAND.replace("【品牌名】：ACE7CN", "【品牌名】：")}], **DUP), "「品牌」那一行写上我们的牌子")
    ok(env.fill(2, [{"shape": "t-main", "text": BRAND.replace("【品牌名】：ACE7CN", "【品牌名】：ace7cn 官方")}], **DUP))


def test_a_page_beyond_the_deck_is_refused_with_the_count(env):
    refused(env.fill(9, [{"shape": "t-main", "text": "x"}], **DUP), "现在有 6 页，没有第 9 页")


def test_the_brand_comes_from_the_bots_env_too(env, tmp_path):
    dot_env = tmp_path / "bot.env"
    dot_env.write_text("PRM_FRIEND_ADD_BRAND=艾斯帽子\n", encoding="utf-8")
    mine = env.home / "assistant.json"
    mine.write_text(json.dumps({**json.loads(mine.read_text(encoding="utf-8")), "bot_env": str(dot_env)}), encoding="utf-8")
    env.fake.edit(2, "o-main", "【品牌名】：艾斯帽子 官方\n【产品名】：测试家居服\n【产品信息尺码/颜色】：S/M/L 灰色\n【产品卖点】：透气柔软\n【直播机制】：买一送一")
    ok(env.fill(3, [{"shape": "o-main", "text": "【品牌名】：艾斯帽子 官方\n【产品名】：测试贝雷帽\n【产品信息尺码/颜色】：S/M/L 灰色\n【产品卖点】：透气柔软\n【直播机制】：买一送一",
                     "overwrite": True}]))


# ── the boxes and the table ──────────────────────────────────────────────────────────────────────────────────────

def test_an_unknown_shape_is_refused_and_the_page_is_named(env):
    refused(env.fill(2, [{"shape": "nope", "text": "x"}], **DUP), "第 2 页上没有形状 nope")
    refused(env.fill(2, [our_fills()[0], {"shape": "nope", "text": "y"}], **DUP), "没有形状 nope")
    assert env.rows() == []


def test_a_shape_of_the_wrong_kind_is_refused(env):
    refused(env.fill(4, [{"shape": "u-pic", "text": "x"}]), "形状 u-pic 是PICTURE，不是文字框")
    refused(env.fill(2, [our_fills()[0], {"shape": "t-table", "text": "x"}], **DUP), "形状 t-table 是表格：要写 cell")
    refused(env.fill(2, [our_fills()[0], {"shape": "t-main", "cell": "r1c1", "text": "x"}], **DUP), "不是表格")
    refused(env.fill(2, [our_fills()[0], {"shape": "t-table", "cell": "r9c9", "text": "x"}], **DUP), "不在表里", "这个表有 3 行 6 列")


def test_a_table_cell_is_named_by_row_and_column_from_1_and_an_empty_cell_needs_no_overwrite(env):
    ok(env.fill(2, [our_fills()[0], {"shape": "t-table", "cell": "r2c2", "text": "155-160"}, {"shape": "t-table", "cell": "R3C6", "text": "50kg"}], **DUP))
    card = env.card()
    assert "表格 t-table 第 2 行第 2 列（现在：空着）→ 「155-160」" in card and "表格 t-table 第 3 行第 6 列（现在：空着）→ 「50kg」" in card
    assert json.loads(env.rows()[0]["payload"])["fills"][1]["cell"] == "r2c2"
    assert ("slide_get_text", {"file_id": FILE, "page_index": 1, "shape_id": "t-table"}) in env.fake.calls       # (the table's cells: ONE call, no row / col)
    assert not [a for n, a in env.fake.calls if "row" in a]


def test_the_agencys_header_row_and_first_column_need_overwrite_and_the_card_shows_old_and_new(env):
    refused(env.fill(2, [our_fills()[0], {"shape": "t-table", "cell": "r1c2", "text": "XS"}], **DUP), "表格 t-table 第 1 行第 2 列 里已经有字：「xs」", "overwrite: true")
    refused(env.fill(2, [our_fills()[0], {"shape": "t-table", "cell": "r2c1", "text": "身高"}], **DUP), "「建议身高」")
    ok(env.fill(2, [our_fills()[0], {"shape": "t-table", "cell": "r1c2", "text": "XS", "overwrite": True},
                    {"shape": "t-table", "cell": "r2c1", "text": "身高", "overwrite": True}], **DUP))
    card = env.card()
    assert "表格 t-table 第 1 行第 2 列：原来：「xs」→「XS」" in card and "表格 t-table 第 2 行第 1 列：原来：「建议身高」→「身高」" in card


def test_a_merged_cell_is_refused_and_its_anchor_is_named(env):
    env.fake.deck["pages"][1]["shapes"][5] = table("t-table", [["尺码", "xs"], ["建议身高", ""]], merged=[(1, 1, 1, 0)])
    refused(env.fill(2, [our_fills()[0], {"shape": "t-table", "cell": "r2c2", "text": "155"}], **DUP), "合并格的一部分", "r2c1")
    ok(env.fill(2, [our_fills()[0], {"shape": "t-table", "cell": "r2c1", "text": "身高", "overwrite": True}], **DUP))


@pytest.mark.parametrize("value, why", [
    ("联系 13800138000 下单", "手机号"), ("电话 138 0013 8000", "手机号"), ("电话 １３８００１３８０００", "手机号"), ("〈手机1〉", "〈手机N〉"),
    ("a\x00b", "控制字符"), ("a\x1bb", "控制字符"), ("a‮b", "控制字符"), ("a​b", "控制字符"), ("a b", "控制字符"),
])
def test_a_text_the_card_could_not_show_safely_is_refused(env, value, why):
    refused(env.fill(2, [{"shape": "t-main", "text": main_with(品牌名="ACE7CN", 产品名=value)}], **DUP), why)
    assert env.rows() == [] and env.fake.writes() == []


def test_empty_and_wrong_typed_and_too_long_texts_are_refused(env):
    for value, why in (("", "不能是空的"), ("   ", "不能是空的"), (7, "要是一段文字"), ("字" * 501, "501 个")):
        refused(env.fill(5, [{"shape": "d-ph1", "text": value}]), why)
    ok(env.fill(5, [{"shape": "d-ph1", "text": "字" * 500}]))
    ok(env.fill(5, [{"shape": "d-ph2", "text": "一\r\n二\r三\n\n四  \n"}]))
    assert json.loads(env.rows()[1]["payload"])["fills"][0]["text"] == "一\n二\n三\n\n四"


@pytest.mark.parametrize("args, why", [
    ({"fills": []}, "不能都是空的"), ({}, "不能都是空的"), ({"fills": "x"}, "最多"), ({"fills": [{"shape": "t-main"}]}, "text"),
    ({"fills": [{"shape": "t-main", "text": "x", "color": "red"}]}, "要是 {shape, text}"),
    ({"fills": [{"shape": "", "text": "x"}]}, "形状 id"), ({"fills": [{"shape": "a b", "text": "x"}]}, "形状 id"),
    ({"fills": [{"shape": "t-main", "text": "x", "overwrite": "yes"}]}, "overwrite"),
    ({"fills": [{"shape": "t-table", "cell": "2,3", "text": "x"}]}, "r2c3"), ({"fills": [{"shape": "t-table", "cell": "r0c1", "text": "x"}]}, "r2c3"),
    ({"fills": [{"shape": "t-main", "text": "x"}, {"shape": "t-main", "text": "y"}]}, "写了两次"),
    ({"fills": [{"shape": f"s{i}", "text": "x"} for i in range(61)]}, "最多 60"),
    ({"fills": [{"shape": "t-main", "text": "x"}], "duplicate_template": "true"}, "true 或 false"),
    ({"fills": [{"shape": "t-main", "text": "x"}], "save": True}, "不认识"),
])
def test_malformed_arguments_are_refused_before_the_service_is_asked(env, args, why):
    out = env.call("propose_deck_fill", {"link": LINK, "page": 2, **args})
    refused(out, why)
    assert env.fake.calls == [] and env.rows() == []


def test_sixty_fills_are_allowed_and_a_wrong_page_number_or_link_is_not(env):
    env.fake.deck["pages"][3]["shapes"] += [shape(f"u-x{i}", "") for i in range(60)]
    ok(env.fill(4, [{"shape": f"u-x{i}", "text": f"字{i}"} for i in range(60)]))
    for page in (0, -1, True, "2", None, 2.0):
        refused(env.call("propose_deck_fill", {"link": LINK, "page": page, "fills": [{"shape": "t-main", "text": "x"}]}), "page")
    refused(env.call("propose_deck_fill", {"link": "https://docs.qq.com/sheet/DAbc123", "page": 2, "fills": [{"shape": "a", "text": "x"}]}), "slide")


def test_without_proposals_a_tool_refuses_plainly(env):
    out = env.call("propose_deck_fill", {"link": LINK, "page": 2, "fills": [{"shape": "t-main", "text": "x"}]}, env.ctx(proposals=None))
    refused(out, "确认卡", "什么都没做")
    assert env.fake.calls == []


# ── pictures ─────────────────────────────────────────────────────────────────────────────────────────────────────

def test_a_picture_is_listed_by_file_name_and_is_the_proposals_image(env):
    env.picture("商品.png", w=40, h=20)
    ok(env.fill(2, our_fills(), pictures=[{"shape": "t-pic", "path": "图片/商品.png", "overwrite": True}], **DUP))
    card = env.card()
    assert "图片 商品.png（放进形状 t-pic：左 600、上 175、宽 300、高 150 磅）" in card              # (40x20 fitted in 300x300, centred)
    assert "   图：图片/商品.png" in card
    row = env.rows()[0]
    assert json.loads(row["images"]) == ["图片/商品.png"]
    pic = json.loads(row["payload"])["pictures"][0]
    assert pic["path"] == "图片/商品.png" and len(pic["sha256"]) == 64 and pic["overwrite"] is True


def test_a_picture_outside_the_work_folder_or_of_another_type_is_refused(env, tmp_path):
    outside = png(tmp_path / "elsewhere.png")
    pic = lambda path: [{"shape": "t-pic", "path": path, "overwrite": True}]   # noqa: E731
    for path in (str(outside), "../../elsewhere.png", "图片/不存在.png", "/etc/hosts", ""):
        refused(env.fill(2, our_fills(), pictures=pic(path), **DUP), "工作目录")
    (env.settings.workspace / "图片" / "not.png").write_bytes(b"GIF89a" + b"\x00" * 20)
    refused(env.fill(2, our_fills(), pictures=pic("图片/not.png"), **DUP), "只收 png 或 jpg")
    (env.settings.workspace / "图片" / "empty.png").write_bytes(b"")
    refused(env.fill(2, our_fills(), pictures=pic("图片/empty.png"), **DUP), "png 或 jpg")
    assert env.rows() == [] and env.fake.calls == []


def test_a_picture_link_outside_the_work_folder_is_refused(env, tmp_path):
    make_link(env.settings.workspace / "图片" / "link.png", png(tmp_path / "elsewhere.png"))
    pictures = [{"shape": "t-pic", "path": "图片/link.png", "overwrite": True}]
    refused(env.fill(2, our_fills(), pictures=pictures, **DUP), "工作目录")
    assert env.rows() == [] and env.fake.calls == []


def test_at_most_six_pictures_and_only_into_a_picture_box_or_an_empty_one(env):
    env.picture("a.png")
    many = [{"shape": "t-pic", "path": "图片/a.png", "overwrite": True}] * 7
    refused(env.fill(2, our_fills(), pictures=many, **DUP), "最多")
    refused(env.fill(2, our_fills(), pictures=[{"shape": "t-pic", "path": "图片/a.png"}], **DUP), "已经是一张图", "overwrite")
    ok(env.fill(2, our_fills(), pictures=[{"shape": "t-pic", "path": "图片/a.png", "overwrite": True}], **DUP))
    refused(env.fill(2, our_fills(), pictures=[{"shape": "t-white", "path": "图片/a.png"}], **DUP), "不是空的图片框")        # (words are in it)
    refused(env.fill(2, our_fills(), pictures=[{"shape": "nope", "path": "图片/a.png"}], **DUP), "没有形状 nope")
    refused(env.fill(2, our_fills(), pictures=[{"shape": "t-table", "path": "图片/a.png"}], **DUP), "TABLE")
    env.fake.deck["pages"][3]["shapes"].append(shape("u-slot", "", x=600.0, y=100.0, w=100.0, h=100.0))
    ok(env.fill(4, [our_fills("u")[1]], pictures=[{"shape": "u-slot", "path": "图片/a.png"}]))               # (an empty text box takes a picture)


def test_a_box_whose_position_cannot_be_read_or_is_in_the_wrong_unit_gets_no_picture(env):
    env.picture("a.png")
    pic = [{"shape": "t-pic", "path": "图片/a.png", "overwrite": True}]
    env.fake.deck["pages"][1]["shapes"][1].update(x=600.0 * 12700, y=100.0 * 12700, w=300.0 * 12700, h=300.0 * 12700)       # (EMU, not points)
    refused(env.fill(2, our_fills(), pictures=pic, **DUP), "单位对不上")
    env.fake.deck["pages"][1]["shapes"][1].update(x=600.0, y=100.0, w=0.0, h=300.0)
    refused(env.fill(2, our_fills(), pictures=pic, **DUP), "框大小读不出")
    env.fake.deck["pages"][1]["shapes"][1].update(x=0.0, y=0.0, w=0.0, h=0.0)
    refused(env.fill(2, our_fills(), pictures=pic, **DUP), "框大小读不出", "页面给的是 0")
    env.fake.deck["pages"][4]["shapes"][2]["text"] = "\r"                                       # (an inherited placeholder: no box)
    refused(env.fill(5, [{"shape": "d-ph1", "text": "x"}], pictures=[{"shape": "d-ph1", "path": "图片/a.png"}]), "框大小读不出")


def test_a_big_picture_is_shrunk_with_pillow_and_refused_without_it(env, monkeypatch):
    PIL = pytest.importorskip("PIL.Image")
    import random
    rnd = random.Random(1)
    big = PIL.new("RGB", (1800, 1200))
    big.putdata([(rnd.randrange(256), rnd.randrange(256), rnd.randrange(256)) for _ in range(1800 * 1200)])
    path = env.settings.workspace / "图片" / "big.png"
    big.save(path)
    assert path.stat().st_size > 900 * 1024
    data, ext, size = slides.picture_bytes(env.settings.workspace, "图片/big.png")
    assert ext == "jpg" and len(data) <= 900 * 1024 and max(size) <= 1280 and size[0] / size[1] == pytest.approx(1.5, abs=0.01)
    pic = [{"shape": "t-pic", "path": "图片/big.png", "overwrite": True}]
    ok(env.fill(2, our_fills(), pictures=pic, **DUP))
    assert "宽 300、高 199.92 磅" in env.card()                                              # (the proportions of the picture, not of the box)
    monkeypatch.setitem(sys.modules, "PIL", None)
    monkeypatch.setitem(sys.modules, "PIL.Image", None)
    refused(env.fill(2, our_fills(), pictures=pic, **DUP), "没有 Pillow", "太大")
    env.picture("small.png")
    ok(env.fill(2, our_fills(), pictures=[{"shape": "t-pic", "path": "图片/small.png", "overwrite": True}], **DUP))      # (a small one needs none)


# ── the same thing twice ─────────────────────────────────────────────────────────────────────────────────────────

def test_the_same_proposal_twice_is_said_to_be_on_a_card_already_and_a_different_one_is_not(env):
    ok(env.fill(2, our_fills(), **DUP))
    refused(env.fill(2, our_fills(), **DUP), "同样的内容已经在确认卡 #1 第 1 项上了")
    assert len(env.rows()) == 1
    ok(env.fill(2, [our_fills()[0], {"shape": "t-price", "text": "日常价：299 元\n直播间价：\n优惠券：\n能否叠加平台券："}], **DUP))
    ok(env.fill(4, [{"shape": "u-main", "text": BRAND}]))
    assert len(env.rows()) == 3


def test_a_connector_problem_files_nothing_and_says_it_plainly(env):
    env.fake.fail_on("slide_get_page_info", 1)
    refused(env.fill(2, our_fills(), **DUP), "预览没通过", "slide_get_page_info 报错")
    assert env.rows() == []
    ok(env.fill(2, our_fills(), **DUP))                                                   # (and the next try is fine)
