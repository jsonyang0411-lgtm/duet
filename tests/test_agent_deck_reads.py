"""deck_info / deck_page: what they say about a deck, that they only look, that other people's words come back as untrusted, how a page
is told to be the blank template / ours / another brand's / an instruction page, and how the connector (token, endpoint,
allow-lists) behaves.  The service is the fake of tests/agent_deck_support.py, which answers in the shapes of the real one."""

import json

import pytest

from agent_deck_support import (FILE, LINK, TOKEN, DeckEnv, FakeSlides, allowlist_guard, base_deck, env, shape, table,  # noqa: F401
                                template_page)
from src.agent import slides


def info(env, **args):
    return env.call("deck_info", {"link": LINK, **args})


def page(env, n, link=LINK):
    return env.call("deck_page", {"link": link, "page": n})


def next_call(env, tool):
    return env.fake.counts.get(tool, 0) + 1


def test_deck_info_lists_pages_and_marks_the_template_ours_and_the_instruction_pages(env):
    out = info(env)
    assert not out.error and out.untrusted
    text = out.text
    assert "12月5日测试直播手卡" in text and f"文件 {FILE}" in text and "共 6 页" in text and "960×540 磅" in text
    assert "空白模板页（要填请先复制，不直接填）：第 2 页" in text and "有我们牌子的页：第 4–5 页" in text
    assert "第 1 页【说明页】：「手卡填写指南，请各位仔细阅读」；「品牌须知：」；「请勿直接使用模版」" in text      # (instructions: not another brand's)
    assert "第 2 页【空白模板页】：「日常价：」；「直播间价：」；「优惠券：」" in text
    assert "第 3 页【别的品牌的】：「日常价：199 元」" in text
    assert "第 4 页【有我们的牌子】" in text and "第 5 页【有我们的牌子】：「ACE7CN」" in text and "第 6 页【说明页】" in text
    assert "全文搜索「ACE7CN」找到的页（整份文档）：第 4–5 页" in text
    assert env.fake.writes() == []                                          # only looked


def test_a_long_deck_is_read_in_a_window_and_the_rest_is_said(env):
    env.fake.deck["pages"] = [{"slide_id": f"p{i}", "shapes": [shape(f"p{i}-a", f"第{i}张的字")]} for i in range(130)]
    first = info(env).text
    assert "读了第 1–60 页" in first and "后面还有 70 页没读：要看接着写 from_page=61" in first
    assert env.fake.names().count("slide_get_page_info") == 60
    second = info(env, from_page=61).text
    assert "读了第 61–120 页" in second and "第 61 页" in second and "第 120 页" in second and "第 121 页" not in second
    third = info(env, from_page=121, to_page=999).text
    assert "读了第 121–130 页" in third and "没读" not in third.split("读了第")[1].split("\n")[0]


def test_the_title_comes_from_the_files_own_info_which_is_flat_and_a_failure_there_does_not_stop_a_read(env):
    assert "12月5日测试直播手卡" in info(env).text and "manage.query_file_info" in env.fake.names()      # (slide_get_info has no title)
    env.fake.fail_on("manage.query_file_info", 2)
    out = info(env)
    assert not out.error and "（标题读不出）" in out.text and "共 6 页" in out.text


def test_deck_page_marks_where_values_go_on_the_template_page(env):
    out = page(env, 2)
    assert not out.error and out.untrusted
    t = out.text
    assert t.splitlines()[0].startswith("第 2 页（共 6 页）【空白模板页】")
    assert "形状 t-main · SHAPE（位置 左 10、上 140、宽 200、高 200 磅）：可填（有 5 个空着的标签）" in t
    assert "    第 1 段：「【品牌名】：」" in t and "    第 3 段：「【产品信息尺码/颜色】：」" in t and "    第 5 段：「【直播机制】：」" in t
    assert "形状 t-price · SHAPE" in t and "：可填（有 4 个空着的标签）" in t
    assert "形状 t-size · SHAPE" in t and "第 2 段：「鞋子是否正码正拍 ：   跟高：」" in t       # (two labels on one line: both empty)
    assert "形状 t-send · SHAPE" in t and "：可填（有 3 个空着的标签）" in t and "第 2 段：「是否七天无理由：是」" in t        # (one default value)
    assert "形状 t-white · SHAPE" in t and "：说明，不写" in t and "「请上传官方白底图！」" in t
    assert "形状 t-howto · SHAPE" in t and "：说明，不写" in t
    assert "形状 t-pic · PICTURE" in t and "：一张图" in t
    assert "形状 t-table · TABLE" in t and "r1c1：「尺码」" in t and "r1c6：「xl」" in t and "r2c1：「建议身高」" in t and "r3c6：「」" in t
    assert env.fake.writes() == []


def test_deck_page_shows_our_page_a_box_that_holds_just_our_name_and_boxes_that_are_empty(env):
    t = page(env, 5).text
    assert t.splitlines()[0].startswith("第 5 页（共 6 页）【有我们的牌子】")
    assert "形状 d-brand · SHAPE" in t and "：只写着我们牌子名的框（要改写 overwrite）" in t
    assert "形状 d-ph1 · SHAPE（位置不知道：页面给的是 0，框是从版式继承的）：空着" in t and "形状 d-ph2 · SHAPE（位置不知道" in t
    t = page(env, 4).text
    assert "形状 u-main · SHAPE" in t and "：可填（有 4 个空着的标签）" in t and "第 1 段：「【品牌名】：ACE7CN」" in t


def test_deck_page_shows_another_brands_filled_page_and_a_group(env):
    env.fake.deck["pages"][2]["shapes"].append({"id": "o-grp", "type": "group", "x": 5.0, "y": 5.0, "w": 50.0, "h": 50.0,
                                                "children": [shape("o-kid", "活动：组里的字", x=6.0, y=6.0, w=20.0, h=10.0)]})
    t = page(env, 3).text
    assert t.splitlines()[0].startswith("第 3 页（共 6 页）【别的品牌的】")
    assert "形状 o-pic · PICTURE" in t and "一张图" in t
    assert "形状 o-grp · GROUP" in t and "  形状 o-kid · SHAPE" in t and "「活动：组里的字」" in t         # (the child is indented under its group)
    assert "「【品牌名】：MOON TEST HOME」" in t and "「日常价：199 元」" in t


def test_the_instruction_page_says_it_is_not_a_card_page(env):
    t = page(env, 1).text
    assert t.splitlines()[0].startswith("第 1 页（共 6 页）【说明页】")
    assert "：说明，不写" in t and "「品牌须知：」" in t


def test_a_long_text_is_read_whole_and_cut_for_display_and_a_newline_is_a_paragraph_of_its_own(env):
    env.fake.edit(1, "t-main", "【品牌名】：" + "字" * 700 + "\n【产品名】：")
    t = page(env, 2).text
    assert "第 1 段：「【品牌名】：" in t and "…」" in t and "字" * 700 not in t and "第 2 段：「【产品名】：」" in t
    env.fake.edit(1, "t-howto", "说明" + "字" * 300)                      # (longer than the page answer carries: read whole by slide_get_text)
    assert "字" * 300 in page(env, 2).text
    assert [a for n, a in env.fake.calls if n == "slide_get_text" and a["shape_id"] == "t-howto" and "row" not in a]


def test_a_tables_cells_are_one_call_of_slide_get_text_without_row_and_col(env):
    page(env, 2)
    table_reads = [a for n, a in env.fake.calls if n == "slide_get_text" and a["shape_id"] == "t-table"]
    assert table_reads == [{"file_id": FILE, "page_index": 1, "shape_id": "t-table"}]          # (the page answer has no cells: one read of the table)
    assert not [a for n, a in env.fake.calls if "row" in a]


def test_a_merged_cell_is_shown_with_its_anchor(env):
    env.fake.deck["pages"][1]["shapes"][5] = table("t-table", [["尺码", "xs"], ["建议身高", ""]], merged=[(1, 1, 1, 0)])
    out = page(env, 2).text
    assert "r2c2：「」（合并格的一部分，要写就写 r2c1）" in out and "r1c2：「xs」" in out


def test_the_real_shapes_ids_lower_case_types_the_data_wrapper_and_a_box_that_reads_zero(env):
    env.fake.deck["pages"][1]["shapes"][0].update(x=0.0, y=0.0, w=0.0, h=0.0)
    assert "形状 t-price · SHAPE（位置不知道：页面给的是 0，框是从版式继承的）" in page(env, 2).text
    assert info(env).text.count("【空白模板页】") == 1
    env.fake.wrap = False                                                 # the same deck answered flat (no data wrapper) is read the same
    assert "形状 t-main · SHAPE" in page(env, 2).text and "共 6 页" in info(env).text


def test_an_answer_without_its_data_is_a_failure_and_never_an_empty_page(env):
    env.fake.replace[("slide_get_page_info", next_call(env, "slide_get_page_info"))] = {}
    out = page(env, 2)
    assert out.error and "没有 shapes（不当成空页）" in out.text
    env.fake.replace[("slide_get_page_info", next_call(env, "slide_get_page_info"))] = {"shapes": None}
    assert page(env, 2).error
    env.fake.replace[("slide_get_text", next_call(env, "slide_get_text") + 1)] = {"shape_id": "t-main"}      # (the 1st read is the table, the 2nd the big box)
    out = env.fill(2, [{"shape": "t-main", "text": "【品牌名】：ACE7CN\n【产品名】：\n【产品信息尺码/颜色】：\n【产品卖点】：\n【直播机制】："}], duplicate_template=True)
    assert out.error and "没有 text（不当成空框）" in out.text and env.rows() == []
    env.fake.replace[("slide_get_info", next_call(env, "slide_get_info"))] = {"w_pt": 960}
    assert info(env).error


def test_a_data_that_is_not_an_object_or_an_error_in_the_answer_is_a_failure(env):
    real = env.fake._wrapped
    env.fake._wrapped = lambda name, body: {"data": None, "trace_id": "t"} if name == "slide_get_info" else real(name, body)
    out = info(env)
    assert out.error and "没有 data" in out.text
    env.fake._wrapped = real
    env.fake.fail_on("slide_get_info", next_call(env, "slide_get_info"), "body")
    assert "slide_get_info 报错" in info(env).text
    env.fake.fail_on("slide_get_info", next_call(env, "slide_get_info"), "rpc")
    text = info(env).text
    assert "报错" in text and "boom" in text


def test_the_search_says_when_it_has_more(env):
    env.fake.replace[("slide_find_text", 1)] = {"matches": [{"page_index": 3, "shape_id": "u-main", "context": "x", "index": "0", "length": "6", "has_next": True}],
                                               "search": "ACE7CN"}
    assert "第 4 页（搜索说后面还有，没列全）" in info(env).text
    env.fake.replace[("slide_find_text", 2)] = {"nothing": 1}
    assert "全文搜索" not in info(env).text


@pytest.mark.parametrize("args, why", [
    ({"link": "https://docs.qq.com/sheet/DAbc123?tab=BB08J2", "page": 1}, "slide"),
    ({"link": "https://docs.qq.com/doc/DAbc123", "page": 1}, "slide"),
    ({"link": "https://www.kdocs.cn/l/abc", "page": 1}, "kdocs"),
    ({"link": "https://example.com/slide/DAbc123", "page": 1}, "example.com"),
    ({"link": "docs.qq.com/slide/DAbc123", "page": 1}, "链接"),
    ({"link": f"{LINK}", "page": 0}, "page"),
    ({"link": f"{LINK}", "page": True}, "page"),
    ({"link": f"{LINK}", "page": 99}, "只有 6 页"),
    ({"link": f"{LINK}", "page": 1, "write": True}, "不认识"),
])
def test_bad_links_and_pages_are_refused_before_or_after_one_read(env, args, why):
    out = env.call("deck_page", args)
    assert out.error and why in out.text, out.text
    assert env.fake.writes() == []


def test_parse_slide_link_takes_the_id_and_drops_the_rest():
    assert slides.parse_slide_link("https://docs.qq.com/slide/DUXlzdGVV_-x?_t=1&nlc=1#p") == "DUXlzdGVV_-x"
    assert slides.parse_slide_link("  'http://docs.qq.com/slide/DUXlzdGVV'  ") == "DUXlzdGVV"
    for bad in ("", None, "https://docs.qq.com/slide/", "https://docs.qq.com/slide/a b", "https://docs.qq.com.evil.example/slide/DAbc123",
                "https://docs.qq.com/slide/D", "ftp://docs.qq.com/slide/DAbc123", "https://user@evil.example/slide/DAbc123"):
        with pytest.raises(slides.DeckRefused):
            slides.parse_slide_link(bad)
    assert slides.canonical("DAbc123") == "https://docs.qq.com/slide/DAbc123"


def test_the_token_file_is_the_sheets_one_and_its_value_is_the_authorization(env):
    assert not info(env).error
    assert {r["auth"] for r in env.fake.requests} == {TOKEN}


def test_a_missing_token_is_one_plain_sentence_and_nothing_is_called(tmp_path, monkeypatch):
    e = DeckEnv(tmp_path, monkeypatch, token=False)
    try:
        monkeypatch.setattr(slides._tdocs(), "which", lambda name: None)         # (no mcporter on this PATH either)
        out = info(e)
        assert out.error and "token 没放好" in out.text and TOKEN not in out.text
        assert e.fake.requests == []
        out = e.fill(2, [{"shape": "t-main", "text": "x"}], duplicate_template=True)
        assert out.error and "token 没放好" in out.text and e.rows() == []
    finally:
        e.close()


def test_a_wrong_token_is_a_plain_sentence_and_never_shows_the_token(env):
    env.token.write_text("another-token\n", encoding="utf-8")
    out = info(env)
    assert out.error and "不认这个 token" in out.text and "another-token" not in out.text and TOKEN not in out.text


def test_sse_answers_are_read_too(tmp_path, monkeypatch):
    e = DeckEnv(tmp_path, monkeypatch, mode="sse")
    try:
        assert "共 6 页" in info(e).text and "第 2 页（共 6 页）" in page(e, 2).text
    finally:
        e.close()


def test_the_service_erroring_is_said_not_raised(env):
    env.fake.fail_on("slide_get_page_info", 1)
    out = info(env)
    assert out.error and out.untrusted and "读不了这份文档" in out.text and "slide_get_page_info 报错" in out.text
    env.fake.http_on("slide_get_info", 2, 500)        # (the 2nd: deck_info above made the 1st)
    out = page(env, 2)
    assert out.error and "HTTP 500" in out.text


def test_a_service_answer_of_an_unexpected_shape_does_not_crash_a_read(env):
    env.fake.replace[("slide_get_page_info", 1)] = {"page_index": 1, "shapes": [
        "not a shape", {"id": ""}, {"id": 7, "type": "SHAPE", "text": "数字的 id\r"},
        {"id": "ok", "type": "shape", "text": "一段字", "bounds": {"x": 1, "y": 2, "w": 3, "h": 4}}, {"shape_id": "old", "type": "picture"}]}
    t = page(env, 2).text
    assert "形状 7 · SHAPE" in t and "「数字的 id」" in t and "形状 ok · SHAPE（位置 左 1、上 2、宽 3、高 4 磅）" in t and "形状 old · PICTURE" in t


def test_a_page_answer_for_another_page_is_refused(env):
    env.fake.replace[("slide_get_page_info", 1)] = {"page_index": 3, "shapes": []}
    out = page(env, 2)
    assert out.error and "回的不是要的那一页" in out.text


# ── the connector itself ──────────────────────────────────────────────────────────────────────────────────────────

def test_the_two_allow_lists_are_what_the_report_says_and_do_not_overlap():
    assert set(slides.READ_TOOLS) == {"slide_get_info", "slide_get_page_info", "slide_get_text", "slide_find_text",
                                      "slide_get_group_info", "manage.query_file_info"}
    assert "slide_get_table_info" not in slides.READ_TOOLS + slides.WRITE_TOOLS                  # (the service has no such tool)
    assert set(slides.WRITE_TOOLS) == {"slide_duplicate_slide", "slide_insert_text", "slide_delete_text", "slide_set_cell_text",
                                       "slide_set_text_property", "upload_image", "slide_add_image"}
    assert not set(slides.READ_TOOLS) & set(slides.WRITE_TOOLS)
    for forbidden in ("slide_remove_slide", "slide_remove_shapes", "slide_move_slide", "slide_set_theme", "slide_set_slide_size",
                      "slide_add_comment", "slide_remove_sections", "slide_find_replace_text", "slide_undo_ai_edit"):
        assert forbidden not in slides.READ_TOOLS + slides.WRITE_TOOLS


def test_the_read_door_refuses_every_write_tool_and_the_write_door_refuses_without_a_plan(env):
    conn = slides.connector(env.settings, FILE)
    for tool in slides.WRITE_TOOLS + ("slide_remove_slide", "slide_move_slide", "sheet.set_range_value"):
        with pytest.raises(slides.DeckRefused):
            conn.read(tool)
    with pytest.raises(slides.DeckRefused):
        conn.write("slide_get_text", page_index=0, shape_id="x")                    # (not on the write list)
    with pytest.raises(slides.DeckRefused):
        conn.write("slide_remove_slide", page_index=1)
    for tool, args in (("slide_insert_text", {"page_index": 1, "shape_id": "t-main", "index": 0, "text": "x"}),
                       ("slide_duplicate_slide", {"page_indexes": [1]}),
                       ("upload_image", {"file_name": "a.png", "image_base64": ""})):
        with pytest.raises(slides.DeckRefused):
            conn.write(tool, **args)                                                # (allow is None: a read-only connector)
    assert env.fake.calls == []


def test_a_write_may_touch_only_the_page_and_the_shapes_of_the_plan(env):
    conn = slides.connector(env.settings, FILE)
    conn.allow = slides.Allow(pages={1}, shapes={"t-main"}, duplicate_of=1)
    for tool, args in (("slide_insert_text", {"page_index": 2, "shape_id": "t-main", "index": 0, "text": "x"}),     # another page
                       ("slide_insert_text", {"page_index": 1, "shape_id": "t-price", "index": 0, "text": "x"}),     # another shape
                       ("slide_delete_text", {"page_index": 1, "shape_id": "t-price", "index": 0, "count": 1}),
                       ("slide_set_cell_text", {"page_index": 1, "shape_id": "t-table", "row": 0, "col": 0, "text": "x"}),
                       ("slide_duplicate_slide", {"page_indexes": [2]}),                                           # not the template
                       ("slide_duplicate_slide", {"page_indexes": [1, 2]}),
                       ("slide_duplicate_slide", {"page_indexes": [1], "target_page_index": 0}),
                       ("upload_image", {"file_name": "../x.png", "image_base64": ""}),
                       ("upload_image", {"file_name": "a.png", "image_base64": "", "extra": 1}),
                       ("slide_add_image", {"page_index": 3, "image_id": "I", "x": 0, "y": 0, "w": 1, "h": 1}),
                       ("slide_add_image", {"page_index": 1, "x": 0, "y": 0, "w": 1, "h": 1})):
        with pytest.raises(slides.DeckRefused):
            conn.write(tool, **args)
    assert env.fake.calls == []
    conn.write("slide_insert_text", page_index=1, shape_id="t-main", index=0, text="ACE7CN")
    assert env.fake.names() == ["slide_insert_text"]


def test_the_brand_is_ace7cn_and_also_the_bots_friend_add_brand_when_its_env_can_be_read(env, tmp_path):
    assert slides.our_brands(env.settings) == ["ACE7CN"]
    dot_env = tmp_path / "bot.env"
    dot_env.write_text("PRM_GROUP_WITH=老板\nexport PRM_FRIEND_ADD_BRAND='艾斯帽子'\n", encoding="utf-8")
    mine = env.home / "assistant.json"
    data = json.loads(mine.read_text(encoding="utf-8"))
    mine.write_text(json.dumps({**data, "bot_env": str(dot_env)}), encoding="utf-8")
    assert slides.our_brands(env.settings) == ["ACE7CN", "艾斯帽子"]
    dot_env.write_text("PRM_FRIEND_ADD_BRAND=ab\n", encoding="utf-8")                  # (too short to be a name)
    assert slides.our_brands(env.settings) == ["ACE7CN"]
    mine.write_text(json.dumps({**data, "bot_env": str(tmp_path / "missing.env")}), encoding="utf-8")
    assert slides.our_brands(env.settings) == ["ACE7CN"]


# ── label lines and the page kinds ───────────────────────────────────────────────────────────────────────────────

def lines(*pars):
    return [slides.label_line(p) for p in pars]


def test_a_label_line_is_a_label_a_colon_and_a_value():
    one = slides.label_line("【品牌名】：")
    assert (one.label, one.colon, one.value) == ("【品牌名】", "：", "")
    two = slides.label_line("日常价: 199 元 ")
    assert (two.label, two.colon, two.value) == ("日常价", ":", "199 元")
    three = slides.label_line("鞋子是否正码正拍 ：   跟高：")
    assert (three.label, three.colon, three.value) == ("鞋子是否正码正拍", "：", "跟高：") and slides.blank_value(three.value)
    assert slides.label_line("是否七天无理由：是").value == "是" and not slides.blank_value("是")
    assert slides.label_line("品牌名：NOT:JUST").value == "NOT:JUST"                          # (the FIRST colon)
    assert slides.blank_value("") and slides.blank_value("  ") and slides.blank_value("跟高：  尺码：") and not slides.blank_value("跟高：3")
    assert lines("请上传官方白底图！", "辛苦复制后填写，不要删掉别人的手卡，尺码表一定要填写。", "：值", "", "只有字") == [None] * 5
    assert slides.label_line("12:30 开播") is None and slides.label_line("比例 3:2") is None            # (half-width between digits: not a colon)
    assert slides.label_line("这是一个超过十六个字的很长很长很长的名字：值") is None and slides.label_line("注意。：值") is None
    assert slides.label_line("【这是一个十六个字以内的括号标签】：值").label == "【这是一个十六个字以内的括号标签】"
    assert slides.label_line("品牌须知：") is not None                                          # (it is a label line; it is no 品牌 line)


def test_the_brand_line_is_a_short_label_with_pinpai_in_it_and_not_a_notice():
    for label in ("品牌名", "【品牌名】", "品牌", "品牌名称", "品牌名字", "* 品牌名"):
        assert slides.is_brand_label(label), label
    for label in ("品牌须知", "品牌介绍", "品牌说明", "产品名", "品牌调性要求", "日常价", "这个品牌的名称是什么呢"):
        assert not slides.is_brand_label(label), label


def page_of(*texts):
    return slides.Page(0, [slides.Shape(f"s{i}", "SHAPE", t + "\r") for i, t in enumerate(texts)])


def test_the_page_classes_by_the_brand_line():
    brands = ["ACE7CN"]
    assert slides.classify(page_of("【品牌名】：\n【产品名】：", "日常价："), brands) == "template"
    assert slides.classify(page_of("【品牌名】：   \n【产品名】：x"), brands) == "template"
    assert slides.classify(page_of("【品牌名】：ACE7CN\n【产品名】："), brands) == "ours"
    assert slides.classify(page_of("品牌名：ace7cn 官方"), brands) == "ours" and slides.classify(page_of("品牌名：ＡＣＥ７ＣＮ"), brands) == "ours"
    assert slides.classify(page_of("【品牌名】：MOON TEST HOME\n【产品名】：测试家居服"), brands) == "other"
    assert slides.classify(page_of("品牌名：XACE7CNX"), brands) == "other"                  # (a Latin name only as a whole word)
    assert slides.classify(page_of("【品牌名】：别家", "我们 ACE7CN 的同款"), brands) == "other"      # (the brand line decides, not a mention)
    assert slides.classify(page_of("品牌名：别家", "品牌：ACE7CN"), brands) == "ours"
    assert slides.classify(page_of("ACE7CN"), brands) == "ours"                              # (no brand line: our brand named on the page)
    assert slides.classify(page_of("ACE7CN", ""), brands) == "ours"
    assert slides.classify(page_of("品牌须知：\n请勿直接使用模版"), brands) == "note"            # (an instruction page is no one's)
    assert slides.classify(page_of("手卡填写指南，请各位仔细阅读"), brands) == "note"
    assert slides.classify(page_of(), brands) == "note" and slides.classify(page_of("", "  "), brands) == "note"
    assert slides.classify(page_of("12月5日直播手卡"), brands) == "note"
    assert slides.classify(slides.Page(0, [slides.Shape("t", "TABLE", cells={(0, 0): "品牌名", (0, 1): ""})]), brands) == "note"     # (a table is no brand line)


def test_the_five_kinds_of_page_of_the_fake_deck(env):
    conn = slides.connector(env.settings, FILE)
    kinds = [slides.classify(slides.read_page(conn, i, tables=True), ["ACE7CN"]) for i in range(6)]
    assert kinds == ["note", "template", "other", "ours", "ours", "note"]


def test_a_text_box_is_a_label_box_a_blank_one_a_brand_one_or_a_note():
    brands = ["ACE7CN"]
    assert slides.box_mark("日常价：\n直播间价：199", False, brands) == ("labels", 1, 2)
    assert slides.box_mark("【品牌名】：\n【产品名】：", False, brands) == ("labels", 2, 2)
    assert slides.box_mark("鞋子是否正码正拍 ：   跟高：", False, brands) == ("labels", 1, 1)
    assert slides.box_mark("", False, brands) == slides.box_mark(" \r", False, brands) == ("blank", 0, 0)
    assert slides.box_mark("ACE7CN", True, brands) == ("brand", 0, 0) and slides.box_mark("ACE7CN", False, brands) == ("note", 0, 0)
    assert slides.box_mark("ACE7CN 官方", True, brands) == ("note", 0, 0)
    assert slides.box_mark("请上传官方白底图！", True, brands) == ("note", 0, 0)


def test_a_bracket_label_with_no_colon_after_it_is_a_label_line_too():
    # (the agency template the skill live-handcard fills: 「【品牌名】」 then the value straight after it)
    for par, label, colon, value in (("【品牌名】", "【品牌名】", "", ""), ("【品牌名】ACE7CN", "【品牌名】", "", "ACE7CN"),
                                     ("【寄样尺码/颜色】 M 黑色", "【寄样尺码/颜色】", "", "M 黑色"),
                                     ("【品牌名】：ACE7CN", "【品牌名】", "：", "ACE7CN"), ("直播口令：dbis1", "直播口令", "：", "dbis1")):
        line = slides.label_line(par)
        assert line is not None and (line.label, line.colon, line.value) == (label, colon, value), par
    problems, _ = slides.judge_box("形状 m", "【品牌名】\r【产品名】\r【直播卖点】（面料，设计）\r",
                                   "【品牌名】ACE7CN\n【产品名】礼帽\n【直播卖点】（面料，设计）", False, False, ["ACE7CN"])
    assert problems == []
    problems, _ = slides.judge_box("形状 m", "【品牌名】\r【产品名】\r", "ACE7CN\n【产品名】礼帽", False, False, ["ACE7CN"])
    assert problems and "标签" in problems[0]
