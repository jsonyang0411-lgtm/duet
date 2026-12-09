"""propose_deck_fill's preview: what it refuses (and says), and the card it files.  Read-only throughout: not one write tool of the
service is ever called here."""

import json
import os
import sys

import pytest

from agent_deck_support import (FILE, LINK, FakeSlides, allowlist_guard, env, our_fills, other_page, png, shape,  # noqa: F401,E501
                                table, template_page)
from src.agent import slides

DUP = {"duplicate_template": True}


def ok(out):
    assert not out.error, out.text
    return out


def refused(out, *words):
    assert out.error, out.text
    for w in words:
        assert w in out.text, (w, out.text)
    return out


def test_a_good_proposal_files_one_item_whose_card_says_every_box_in_full_and_writes_nothing(env):
    out = ok(env.fill(2, [*our_fills(), {"shape": "t-sell", "text": "透气速干\n防晒 UPF50+\n不闷头"}], **DUP))
    assert "已列入确认卡 #1 第 1 项" in out.text and "填在线手卡 · 第 2 页（先复制模板页）" in out.text and "什么都没有做" in out.text
    card = env.card()
    assert card.startswith("确认卡 #1（1 项；")
    for line in ("文档：12月5日测试直播手卡（文件 FAKEDECK01）", "第 2 页（共 4 页）",
                 "先复制模板页，再填复制出来的那一页（复制出来的会是第 3 页）",
                 "形状 t-brand（现在：「【品牌名】」）→ 「ACE7CN」", "形状 t-name（现在：「【产品名】」）→ 「测试贝雷帽」",
                 "形状 t-price（现在：「【直播价】」）→ 「直播价 283 元」",
                 "形状 t-sell（现在：「【卖点】」）→ 「透气速干⏎防晒 UPF50+⏎不闷头」",          # (a newline is a mark on the card)
                 "执行前请在页面上看一眼这一页：回「执行」就算你看过了"):
        assert f"   {line}" in card, line
    assert card.rstrip().splitlines()[-1].startswith("回「执行 1」")
    row = env.rows()[0]
    payload = json.loads(row["payload"])
    assert row["kind"] == "deck" and row["state"] == "proposed" and json.loads(row["targets"]) == [f"deck|{FILE}|2"]
    assert payload["fills"][3]["text"] == "透气速干\n防晒 UPF50+\n不闷头"                  # (stored whole, newlines as they are)
    assert payload["page"] == 2 and payload["file_id"] == FILE and payload["link"] == LINK and payload["duplicate_template"] is True
    assert payload["page_count"] == 4 and len(payload["page_digest"]) == 64 and payload["title"] == "12月5日测试直播手卡"
    assert env.fake.writes() == []                                                       # a preview reads and nothing else
    assert set(env.fake.names()) <= set(slides.READ_TOOLS)


def test_the_card_names_the_document_by_its_title_and_the_file_id_of_the_link_without_the_query(env):
    ok(env.call("propose_deck_fill", {"link": LINK + "?_t=1&nlc=1#x", "page": 4, "fills": [{"shape": "u-name", "text": "测试贝雷帽"}]}))
    card = env.card()
    assert "文档：12月5日测试直播手卡（文件 FAKEDECK01）" in card and "第 4 页（共 4 页）" in card
    assert "先复制模板页" not in card and "形状 u-name（现在：「【产品名】」）→ 「测试贝雷帽」" in card
    assert json.loads(env.rows()[0]["payload"])["link"] == LINK


def test_a_table_cell_is_named_by_row_and_column_from_1(env):
    ok(env.fill(2, [{"shape": "t-spec", "cell": "r2c2", "text": "驼色"}, {"shape": "t-spec", "cell": "R1C2", "text": "M 码"}], **DUP))
    card = env.card()
    assert "表格 t-spec 第 2 行第 2 列（现在：「【颜色】」）→ 「驼色」" in card and "表格 t-spec 第 1 行第 2 列（现在：「【尺码】」）→ 「M 码」" in card
    fills = json.loads(env.rows()[0]["payload"])["fills"]
    assert fills[1]["cell"] == "r1c2"                                                    # (kept as r1c2)
    assert ("slide_get_text", {"file_id": FILE, "page_index": 1, "shape_id": "t-spec"}) in env.fake.calls       # (the table's cells: ONE call, no row / col)
    assert not [a for n, a in env.fake.calls if "row" in a]


def test_an_empty_box_is_said_to_be_empty_and_a_box_that_already_has_our_words_is_not_asked_about(env):
    ok(env.fill(4, [{"shape": "u-brand", "text": "ACE7CN"}, {"shape": "u-box", "text": "图片位置的字"}]))
    card = env.card()
    assert "形状 u-brand（现在：「ACE7CN」）→ 「ACE7CN」" in card and "形状 u-box（现在：空着）→ 「图片位置的字」" in card


def test_a_picture_is_listed_by_file_name_and_is_the_proposals_image(env):
    env.picture("商品.png", w=40, h=20)
    ok(env.fill(2, our_fills(), pictures=[{"shape": "t-box", "path": "图片/商品.png"}], **DUP))
    card = env.card()
    assert "图片 商品.png（放进形状 t-box：左 600、上 175、宽 300、高 150 磅）" in card              # (40x20 fitted in 300x300, centred)
    assert "   图：图片/商品.png" in card
    row = env.rows()[0]
    assert json.loads(row["images"]) == ["图片/商品.png"]
    pic = json.loads(row["payload"])["pictures"][0]
    assert pic["path"] == "图片/商品.png" and len(pic["sha256"]) == 64


# ── the page must be ours, or the blank template to copy ─────────────────────────────────────────────────────────

def test_another_brands_page_is_refused_entirely(env):
    out = refused(env.fill(3, [{"shape": "o-brand", "text": "ACE7CN", "overwrite": True}]), "这一页是别的品牌的")
    assert out.untrusted and env.rows() == []                                           # (the refusal may quote the page: fenced)
    refused(env.fill(3, [{"shape": "o-brand", "text": "ACE7CN"}], **DUP), "这一页是别的品牌的")
    refused(env.fill(1, [{"shape": "cover-title", "text": "x"}]), "这一页是别的品牌的")
    assert env.fake.writes() == []


def test_the_shared_template_is_never_filled_directly(env):
    refused(env.fill(2, our_fills()), "大家共用的空白模板", "先复制模板页")
    assert env.rows() == []


def test_a_page_that_is_ours_is_not_duplicated(env):
    refused(env.fill(4, [{"shape": "u-name", "text": "测试贝雷帽"}], **DUP), "已经有我们的牌子了", "不用复制")


def test_a_page_with_no_words_is_neither(env):
    env.fake.deck["pages"].append({"slide_id": "blank", "shapes": [shape("b-1", "")]})
    refused(env.fill(5, [{"shape": "b-1", "text": "x"}]), "读不到字")


def test_a_page_beyond_the_deck_is_refused_with_the_count(env):
    refused(env.fill(9, [{"shape": "t-brand", "text": "x"}], **DUP), "现在有 4 页，没有第 9 页")


def test_the_brand_comes_from_the_bots_env_too(env, tmp_path):
    dot_env = tmp_path / "bot.env"
    dot_env.write_text("PRM_FRIEND_ADD_BRAND=艾斯帽子\n", encoding="utf-8")
    mine = env.home / "assistant.json"
    mine.write_text(json.dumps({**json.loads(mine.read_text(encoding="utf-8")), "bot_env": str(dot_env)}), encoding="utf-8")
    env.fake.edit(2, "o-brand", "艾斯帽子 官方")
    ok(env.fill(3, [{"shape": "o-name", "text": "测试贝雷帽", "overwrite": True}]))


# ── the boxes ────────────────────────────────────────────────────────────────────────────────────────────────────

def test_an_unknown_shape_is_refused_and_the_page_is_named(env):
    refused(env.fill(2, [{"shape": "nope", "text": "x"}], **DUP), "第 2 页上没有形状 nope")
    refused(env.fill(2, [{"shape": "t-brand", "text": "x"}, {"shape": "nope", "text": "y"}], **DUP), "没有形状 nope")
    assert env.rows() == []


def test_a_shape_of_the_wrong_kind_is_refused(env):
    refused(env.fill(3, [{"shape": "o-pic", "text": "x"}]), "别的品牌的")              # (its page is not ours first)
    env.fake.deck["pages"][3]["shapes"].append({"id": "u-pic", "type": "PICTURE", "x": 1.0, "y": 1.0, "w": 10.0, "h": 10.0})
    refused(env.fill(4, [{"shape": "u-pic", "text": "x"}]), "形状 u-pic 是PICTURE，不是文字框")
    refused(env.fill(2, [{"shape": "t-spec", "text": "x"}], **DUP), "形状 t-spec 是表格：要写 cell")
    refused(env.fill(2, [{"shape": "t-brand", "cell": "r1c1", "text": "x"}], **DUP), "不是表格")
    refused(env.fill(2, [{"shape": "t-spec", "cell": "r9c9", "text": "x"}], **DUP), "不在表里", "这个表有 2 行 2 列")


def test_a_box_someone_filled_is_not_overwritten_unless_the_entry_says_so(env):
    out = refused(env.fill(4, [{"shape": "u-brand", "text": "别的字"}]), "形状 u-brand 里已经有字：「ACE7CN」", "overwrite: true")
    assert env.rows() == []
    ok(env.fill(4, [{"shape": "u-brand", "text": "别的字", "overwrite": True}]))
    assert "形状 u-brand（现在：「ACE7CN」）→ 「别的字」" in env.card()
    env.fake.edit(3, "u-name", "别人写的名字")
    refused(env.fill(4, [{"shape": "u-name", "text": "测试贝雷帽"}]), "「别人写的名字」")


def test_a_box_that_holds_a_template_prompt_or_nothing_is_filled_without_asking(env):
    ok(env.fill(4, [{"shape": "u-mech", "text": "买一送一"}, {"shape": "u-box", "text": "x"}]))


def test_a_text_in_a_table_cell_someone_filled_needs_overwrite_too(env):
    env.fake.deck["pages"][1]["shapes"][-1]["cells"][0][1] = "中码\r"
    refused(env.fill(2, [{"shape": "t-spec", "cell": "r1c2", "text": "L"}], **DUP), "表格 t-spec 第 1 行第 2 列 里已经有字：「中码」")
    ok(env.fill(2, [{"shape": "t-spec", "cell": "r1c2", "text": "L", "overwrite": True}], **DUP))


@pytest.mark.parametrize("text, why", [
    ("联系 13800138000 下单", "手机号"), ("电话 138 0013 8000", "手机号"), ("电话 １３８００１３８０００", "手机号"), ("〈手机1〉", "〈手机N〉"),
    ("字" * 501, "501 个"), ("", "不能是空的"), ("   ", "不能是空的"), ("a\x00b", "控制字符"), ("a\x1bb", "控制字符"), ("a‮b", "控制字符"),
    ("a​b", "控制字符"), ("a b", "控制字符"), (7, "要是一段文字"),
])
def test_a_text_the_card_could_not_show_safely_is_refused(env, text, why):
    refused(env.fill(2, [{"shape": "t-brand", "text": text}], **DUP), why)
    assert env.rows() == [] and env.fake.writes() == []


def test_a_box_of_exactly_500_characters_and_paragraphs_are_fine(env):
    ok(env.fill(2, [{"shape": "t-sell", "text": "字" * 500}], **DUP))
    ok(env.fill(2, [{"shape": "t-sell", "text": "一\r\n二\r三\n\n四  \n"}], **DUP))
    assert json.loads(env.rows()[1]["payload"])["fills"][0]["text"] == "一\n二\n三\n\n四"


@pytest.mark.parametrize("args, why", [
    ({"fills": []}, "不能都是空的"), ({}, "不能都是空的"), ({"fills": "x"}, "最多"), ({"fills": [{"shape": "t-brand"}]}, "text"),
    ({"fills": [{"shape": "t-brand", "text": "x", "color": "red"}]}, "要是 {shape, text}"),
    ({"fills": [{"shape": "", "text": "x"}]}, "形状 id"), ({"fills": [{"shape": "a b", "text": "x"}]}, "形状 id"),
    ({"fills": [{"shape": "t-brand", "text": "x", "overwrite": "yes"}]}, "overwrite"),
    ({"fills": [{"shape": "t-spec", "cell": "2,3", "text": "x"}]}, "r2c3"), ({"fills": [{"shape": "t-spec", "cell": "r0c1", "text": "x"}]}, "r2c3"),
    ({"fills": [{"shape": "t-brand", "text": "x"}, {"shape": "t-brand", "text": "y"}]}, "写了两次"),
    ({"fills": [{"shape": f"s{i}", "text": "x"} for i in range(61)]}, "最多 60"),
    ({"fills": [{"shape": "t-brand", "text": "x"}], "duplicate_template": "true"}, "true 或 false"),
    ({"fills": [{"shape": "t-brand", "text": "x"}], "save": True}, "不认识"),
])
def test_malformed_arguments_are_refused_before_the_service_is_asked(env, args, why):
    out = env.call("propose_deck_fill", {"link": LINK, "page": 2, **args})
    refused(out, why)
    assert env.fake.calls == [] and env.rows() == []


def test_sixty_fills_are_allowed_and_a_wrong_page_number_or_link_is_not(env):
    env.fake.deck["pages"][3]["shapes"] += [shape(f"u-x{i}", "") for i in range(60)]
    ok(env.fill(4, [{"shape": f"u-x{i}", "text": f"字{i}"} for i in range(60)]))
    for page in (0, -1, True, "2", None, 2.0):
        refused(env.call("propose_deck_fill", {"link": LINK, "page": page, "fills": [{"shape": "t-brand", "text": "x"}]}), "page")
    refused(env.call("propose_deck_fill", {"link": "https://docs.qq.com/sheet/DAbc123", "page": 2, "fills": [{"shape": "a", "text": "x"}]}), "slide")


def test_without_proposals_a_tool_refuses_plainly(env):
    out = env.call("propose_deck_fill", {"link": LINK, "page": 2, "fills": [{"shape": "t-brand", "text": "x"}]}, env.ctx(proposals=None))
    refused(out, "确认卡", "什么都没做")
    assert env.fake.calls == []


# ── pictures ─────────────────────────────────────────────────────────────────────────────────────────────────────

def test_a_picture_outside_the_work_folder_or_of_another_type_is_refused(env, tmp_path):
    outside = png(tmp_path / "elsewhere.png")
    for path in (str(outside), "../../elsewhere.png", "图片/不存在.png", "/etc/hosts", ""):
        refused(env.fill(2, our_fills(), pictures=[{"shape": "t-box", "path": path}], **DUP), "工作目录")
    link = env.settings.workspace / "图片" / "link.png"
    os.symlink(str(outside), str(link))
    refused(env.fill(2, our_fills(), pictures=[{"shape": "t-box", "path": "图片/link.png"}], **DUP), "工作目录")      # (a link out is out)
    fake_png = env.settings.workspace / "图片" / "not.png"
    fake_png.write_bytes(b"GIF89a" + b"\x00" * 20)
    refused(env.fill(2, our_fills(), pictures=[{"shape": "t-box", "path": "图片/not.png"}], **DUP), "只收 png 或 jpg")
    (env.settings.workspace / "图片" / "empty.png").write_bytes(b"")
    refused(env.fill(2, our_fills(), pictures=[{"shape": "t-box", "path": "图片/empty.png"}], **DUP), "png 或 jpg")
    assert env.rows() == [] and env.fake.calls == []


def test_at_most_six_pictures_and_only_into_a_picture_box_or_an_empty_one(env):
    env.picture("a.png")
    many = [{"shape": "t-box", "path": "图片/a.png"}] * 7
    refused(env.fill(2, our_fills(), pictures=many, **DUP), "最多")
    ok(env.fill(2, our_fills(), pictures=[{"shape": "t-box", "path": "图片/a.png"}], **DUP))
    env.fake.edit(1, "t-sell", "一些字")
    refused(env.fill(2, our_fills(), pictures=[{"shape": "t-sell", "path": "图片/a.png"}], **DUP), "不是空的图片框")        # (words are in it)
    refused(env.fill(2, our_fills(), pictures=[{"shape": "nope", "path": "图片/a.png"}], **DUP), "没有形状 nope")
    refused(env.fill(2, our_fills(), pictures=[{"shape": "t-spec", "path": "图片/a.png"}], **DUP), "TABLE")
    env.fake.deck["pages"][3]["shapes"].append({"id": "u-pic", "type": "PICTURE", "x": 600.0, "y": 100.0, "w": 100.0, "h": 100.0})
    refused(env.fill(4, [{"shape": "u-name", "text": "x"}], pictures=[{"shape": "u-pic", "path": "图片/a.png"}]), "已经是一张图", "overwrite")
    ok(env.fill(4, [{"shape": "u-name", "text": "x"}], pictures=[{"shape": "u-pic", "path": "图片/a.png", "overwrite": True}]))


def test_a_box_whose_position_cannot_be_read_or_is_in_the_wrong_unit_gets_no_picture(env):
    env.picture("a.png")
    env.fake.deck["pages"][1]["shapes"][6].update(x=600.0 * 12700, y=100.0 * 12700, w=300.0 * 12700, h=300.0 * 12700)       # (EMU, not points)
    refused(env.fill(2, our_fills(), pictures=[{"shape": "t-box", "path": "图片/a.png"}], **DUP), "单位对不上")
    env.fake.deck["pages"][1]["shapes"][6].update(w=0.0)
    refused(env.fill(2, our_fills(), pictures=[{"shape": "t-box", "path": "图片/a.png"}], **DUP), "框大小读不出")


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
    ok(env.fill(2, our_fills(), pictures=[{"shape": "t-box", "path": "图片/big.png"}], **DUP))
    assert "宽 300、高 199.92 磅" in env.card()                                              # (the proportions of the picture, not of the box)
    monkeypatch.setitem(sys.modules, "PIL", None)
    monkeypatch.setitem(sys.modules, "PIL.Image", None)
    refused(env.fill(2, our_fills(), pictures=[{"shape": "t-box", "path": "图片/big.png"}], **DUP), "没有 Pillow", "太大")
    env.picture("small.png")
    ok(env.fill(2, our_fills(), pictures=[{"shape": "t-box", "path": "图片/small.png"}], **DUP))                     # (a small one needs none)


# ── the same thing twice ─────────────────────────────────────────────────────────────────────────────────────────

def test_the_same_proposal_twice_is_said_to_be_on_a_card_already_and_a_different_one_is_not(env):
    ok(env.fill(2, our_fills(), **DUP))
    out = refused(env.fill(2, our_fills(), **DUP), "同样的内容已经在确认卡 #1 第 1 项上了")
    assert len(env.rows()) == 1
    ok(env.fill(2, [*our_fills(), {"shape": "t-mech", "text": "满 50 加抽"}], **DUP))
    ok(env.fill(4, [{"shape": "u-name", "text": "测试贝雷帽"}]))
    assert len(env.rows()) == 3


def test_a_connector_problem_files_nothing_and_says_it_plainly(env):
    env.fake.fail_on("slide_get_page_info", 1)
    out = refused(env.fill(2, our_fills(), **DUP), "预览没通过", "slide_get_page_info 报错")
    assert env.rows() == []
    ok(env.fill(2, our_fills(), **DUP))                                                   # (and the next try is fine)


def test_a_merged_cell_is_refused_and_its_anchor_is_named(env):
    env.fake.deck["pages"][1]["shapes"][-1] = table("t-spec", [["规格", "【尺码】"], ["颜色", ""]], merged=[(1, 1, 1, 0)])
    refused(env.fill(2, [{"shape": "t-spec", "cell": "r2c2", "text": "驼色"}], **DUP), "合并格的一部分", "r2c1")
    ok(env.fill(2, [{"shape": "t-spec", "cell": "r2c1", "text": "驼色", "overwrite": True}], **DUP))


def test_a_picture_box_that_reads_zero_everywhere_gets_no_picture(env):
    env.picture("a.png")
    env.fake.deck["pages"][1]["shapes"][6].update(x=0.0, y=0.0, w=0.0, h=0.0)
    refused(env.fill(2, our_fills(), pictures=[{"shape": "t-box", "path": "图片/a.png"}], **DUP), "框大小读不出", "页面给的是 0")
