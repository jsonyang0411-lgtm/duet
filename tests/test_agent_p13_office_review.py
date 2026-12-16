"""P13: what the visual critic sees, with the office libraries (skipped where openpyxl, python-pptx or Pillow are missing).

* ``office.fill_xlsx``: ``layout`` makes rows higher / columns wider only; a one-line text cut by its right neighbour is wrapped;
  a picture that would be a dot gets its column made wider;
* ``office_review`` (the office CHILD's module): the faults of a sheet (挤行、截断、没换行、图片过小、待定、模板示例字、隐藏行列)
  and of a deck (字装不下、待定、空白模板页、没填的复制页), the Pillow diagnosis drawing, the header and the rows of ours;
* ``office_pptx.fill_pptx`` says which places it filled and where its copies stand after a deletion;
* through the tools: ``xlsx_fill`` answers with the critic's verdict and its pictures; a rework with ``layout`` on the copy keeps the
  whole record (the card still lists every write) and the lineage; ``propose_wechat_send`` refuses the faulty copy and takes the
  fixed one.  All names and numbers are invented."""

import json
from pathlib import Path

import pytest

openpyxl = pytest.importorskip("openpyxl")
pytest.importorskip("pptx")
pytest.importorskip("PIL")

from openpyxl.drawing.image import Image as XImage  # noqa: E402
from openpyxl.styles import Alignment  # noqa: E402
from PIL import Image  # noqa: E402

from src.agent import changes, critic, office, office_pptx, office_review, office_run  # noqa: E402
from src.agent import settings as agent_settings  # noqa: E402
from src.agent import tools as agent_tools  # noqa: E402
from src.agent.base import Ctx  # noqa: E402

from agent_office_support import make_deck, make_form, png_bytes, png_file  # noqa: E402
from test_agent_reads import make_settings  # noqa: E402


def sheet(tmp_path, build, name="表.xlsx"):
    wb = openpyxl.Workbook()
    ws = wb.active
    ws.title = "表"
    build(ws)
    path = tmp_path / name
    wb.save(str(path))
    return path


def load(path, title="表"):
    return openpyxl.load_workbook(str(path))[title]


# ── office.fill_xlsx: layout, the wrap of a cut text, the wider column of a picture ──

def test_layout_makes_rows_higher_and_columns_wider_but_never_lower_or_narrower(tmp_path):
    def build(ws):
        ws.append(["款号", "标题"])
        ws.row_dimensions[2].height = 40
        ws.column_dimensions["B"].width = 30
    src = sheet(tmp_path, build)
    done = office.fill_xlsx(src, tmp_path, "版面", "表", [], (), {"row_height": {"2": 20, "3": 64}, "col_width": {"A": 24, "B": 10}})
    ws = load(done["path"])
    assert ws.row_dimensions[3].height == 64 and ws.row_dimensions[2].height == 40
    assert ws.column_dimensions["A"].width == 24 and ws.column_dimensions["B"].width == 30
    assert done["layout"] == ["第 3 行 15 → 64 磅", "第 A 列 8.4 → 24 字宽"] and done["written"] == 0
    for bad in ({"row_height": {"x": 20}}, {"col_width": {"A": 500}}, {"row_height": {"2": True}}, {"colour": {}}, ["A"]):
        with pytest.raises(office.OfficeError):
            office.fill_xlsx(src, tmp_path, "坏", "表", [], (), bad)


def test_a_one_line_text_cut_by_its_right_neighbour_is_wrapped_and_its_row_raised(tmp_path):
    def build(ws):
        ws.append(["款号", "标题", "价"])
        ws.append([None, None, 199])
    src = sheet(tmp_path, build)
    done = office.fill_xlsx(src, tmp_path, "包", "表", [{"cell": "B2", "value": "法式复古羊毛贝雷帽"}, {"cell": "A2", "value": "A1"}])
    ws = load(done["path"])
    assert ws["B2"].alignment.wrap_text is True and ws.row_dimensions[2].height > 15
    assert not ws["A2"].alignment.wrap_text                                           # (it fits: left alone)


def test_a_picture_that_would_be_a_dot_gets_its_column_made_wider(tmp_path):
    def build(ws):
        ws.append(["图"])
        ws.column_dimensions["A"].width = 2
    src = sheet(tmp_path, build)
    picture = png_file(tmp_path / "帽.png", 200, 200)
    done = office.fill_xlsx(src, tmp_path, "图", "表", [], [{"cell": "A2", "path": picture}])
    ws = load(done["path"])
    assert ws.column_dimensions["A"].width > 2 and any("第 A 列拉宽了" in line for line in done["layout"])
    faults, pictures = office_review.xlsx_faults(ws, {"A2"})
    assert pictures and not [f for f in faults if f["code"] == "tiny_picture"]


# ── office_review: a sheet ──

def faulty_form(tmp_path):
    def build(ws):
        ws.append(["款号", "标题", "卖点", "佣金", "现货", "备注", "图"])
        ws.append(["A1", "羊毛贝雷帽超级长的名字一直写下去", "这是一段很长很长的卖点文字，需要好几行才能放下" * 2, "30%", 10, "待定", None])
        ws.append(["A2", "示例：渔夫帽", "第一行\n第二行", "25%", 10, "", None])
        ws["C2"].alignment = Alignment(wrap_text=True)
        ws.row_dimensions[2].height = 18
        ws["Z9"] = "藏起来"
        ws.column_dimensions["Z"].hidden = True
        image = XImage(__import__("io").BytesIO(png_bytes(20, 20)))
        image.width = image.height = 20
        ws.add_image(image, "G2")
        ws["B5"] = "机构自己的很长很长很长的说明文字"
        ws["C5"] = "挡住"
    return sheet(tmp_path, build)


def test_the_faults_of_a_sheet_are_measured_and_the_templates_own_are_not_ours(tmp_path):
    ws = load(faulty_form(tmp_path))
    ours = {"A2", "B2", "C2", "D2", "E2", "F2", "G2", "A3", "B3", "C3", "Z9"}
    faults, pictures = office_review.xlsx_faults(ws, ours, 40)
    got = {(f["code"], f["where"]): f for f in faults}
    assert got[("cramped", "C2")]["ours"] and got[("cramped", "C2")]["have_pt"] == 18.0
    assert got[("cut", "B2")]["ours"] and got[("cut", "B2")]["col"] == "B"
    assert got[("no_wrap", "C3")]["ours"] and got[("pending", "F2")]["text"] == "待定"
    assert got[("placeholder", "B3")]["text"] == "示例" and got[("hidden", "Z9")]["ours"]
    assert got[("tiny_picture", "G2")]["w"] == 20 and len(pictures) == 1
    assert got[("cut", "B5")]["ours"] is False                                        # (the template's own: measured, not ours)


def test_review_xlsx_draws_the_diagnosis_and_reads_the_header_and_our_rows_masked(tmp_path):
    def extra(ws):
        ws.append(["款号", "佣金", "联系"])
        ws.append(["A1", "30%", "电话 13800001234"])
    src = sheet(tmp_path, extra, "联系.xlsx")
    got = office_review.review_xlsx(src, tmp_path / "审阅", "表", ["A2", "B2", "C2"], native=False)
    assert got["renderer"] == "pillow" and len(got["images"]) == 1 and got["images"][0].endswith("联系-诊断.png")
    with Image.open(got["images"][0]) as drawn:
        assert drawn.size[0] >= 480 and drawn.size[1] > 100
    assert got["table"]["header_row"] == 1 and got["table"]["columns"] == {"A": "款号", "B": "佣金", "C": "联系"}
    assert got["table"]["rows"]["2"]["B"] == "30%" and "13800001234" not in json.dumps(got, ensure_ascii=False)
    again = office_review.review_xlsx(faulty_form(tmp_path), tmp_path / "审阅", "表", ["C2"], native=False)
    assert len(list((tmp_path / "审阅").glob("*.png"))) == 1 and again["faults"]       # (the folder holds this review only)


def test_the_diagnosis_of_a_narrow_sheet_is_wide_enough_for_its_whole_list(tmp_path):
    def narrow(ws):
        ws.append(["款号", "说明"])
        ws.append(["T1", "待定"])
        ws.column_dimensions["A"].width = ws.column_dimensions["B"].width = 6
    got = office_review.review_xlsx(sheet(tmp_path, narrow, "窄.xlsx"), tmp_path / "审阅", "表", ["B2"], native=False)
    small = office_review.font(12)
    lines = [office_review.LEGEND_HEAD] + [f"{f['where']} {office_review.FAULT_WORDS[f['code']]}" for f in got["faults"]]
    with Image.open(got["images"][0]) as drawn:
        assert drawn.size[0] >= max(office_review._length(small, line) for line in lines) + 8


def test_review_xlsx_runs_in_the_office_child(tmp_path):
    got = office_run.review_xlsx(faulty_form(tmp_path), tmp_path / "看", "表", ["C2", "G2"], 40, False, 60)
    assert got["renderer"] == "pillow" and {f["code"] for f in got["faults"]} >= {"cramped", "tiny_picture"}
    assert Path(got["images"][0]).is_file()


# ── office_review: a deck ──

def test_fill_pptx_says_what_it_filled_and_where_the_copies_stand_after_a_deletion(tmp_path):
    deck = make_deck(tmp_path / "手卡.pptx")
    done = office_pptx.fill_pptx(deck, tmp_path, "填", {"slide": 2, "times": 2}, [{"shape": "s3#1", "text": "贝雷帽"}], [1])
    assert done["filled"] == ["s3#1"] and done["copies"] == [2, 3] and done["template"] == 1 and done["slides"] == 4
    plain = office_pptx.fill_pptx(deck, tmp_path, "填2", None, [{"shape": "s2#1", "text": "贝雷帽"}])
    assert plain["copies"] == [] and plain["template"] == 0


def test_the_faults_of_a_deck_overflow_pending_blank_and_unfilled_copies(tmp_path):
    from pptx import Presentation
    from pptx.util import Cm, Pt
    prs = Presentation()
    one = prs.slides.add_slide(prs.slide_layouts[6])
    box = one.shapes.add_textbox(Cm(1), Cm(1), Cm(6), Cm(1.2))
    box.text_frame.text = "商品名：羊毛贝雷帽，" + "超长的商品描述文字" * 8
    box.text_frame.paragraphs[0].runs[0].font.size = Pt(18)
    one.shapes.add_textbox(Cm(1), Cm(3), Cm(6), Cm(1.2)).text_frame.text = "卖点：待定"
    two = prs.slides.add_slide(prs.slide_layouts[6])
    two.shapes.add_textbox(Cm(1), Cm(1), Cm(6), Cm(1.2)).text_frame.text = "商品名："
    two.shapes.add_textbox(Cm(1), Cm(3), Cm(6), Cm(1.2)).text_frame.text = "卖点："
    three = prs.slides.add_slide(prs.slide_layouts[6])
    three.shapes.add_textbox(Cm(1), Cm(1), Cm(6), Cm(1.2)).text_frame.text = "价格：199"
    four = prs.slides.add_slide(prs.slide_layouts[6])
    four.shapes.add_textbox(Cm(1), Cm(1), Cm(6), Cm(1.2)).text_frame.text = "价格：199"
    path = tmp_path / "看.pptx"
    prs.save(str(path))
    faults = office_review.pptx_faults(Presentation(str(path)), ["s1#1", "s1#2"], [2, 4], 3)
    got = {(f["code"], f["where"]): f for f in faults}
    assert got[("overflow", "s1#1")]["font_pt"] == 18.0 and got[("pending", "s1#2")]["text"] == "待定"
    assert got[("blank_slide", "第 2 页")]["labels"] is True and ("duplicate_slide", "第 4 页") in got
    assert ("template_left", "第 3 页") in got                                       # (the page copied from, nothing of ours on it)
    filled_template = office_review.pptx_faults(Presentation(str(path)), ["s1#1", "s3#1"], [4], 3)
    assert not [f for f in filled_template if f["code"] == "template_left"]
    review = office_run.review_pptx(path, tmp_path / "审", ["s1#1", "s1#2"], [2, 4], 3, 40, False)
    assert review["renderer"] == "pillow" and len(review["images"]) == 4 and review["slides"] == 4
    assert set(review["words"]) == {"1", "2", "4"} and "待定" in review["words"]["1"]


# ── through the tools ──

@pytest.fixture
def world(tmp_path):
    settings = make_settings(tmp_path)
    agent_settings.prepare(settings)
    settings.critic = {**agent_settings.CRITIC_DEFAULTS, "native": False}
    ws = settings.workspace
    (ws / "文件").mkdir()
    make_form(ws / "文件" / "上播表.xlsx")

    class World:
        pass

    w = World()
    w.settings, w.ws, w.registry = settings, ws, agent_tools.all_tools(settings)
    w.ctx = Ctx(settings=settings, session="s-p13", workspace=ws, turn=1)
    w.call = lambda name, **args: w.registry.call(w.ctx, name, args)
    return w


def test_xlsx_fill_answers_with_the_verdict_and_a_layout_rework_keeps_the_record_and_the_lineage(world):
    long_text = "卖点很长很长需要好几行" * 3
    first = world.call("xlsx_fill", path="文件/上播表.xlsx", sheet="上播表", out_name="给机构",
                       cells=[{"cell": "A6", "value": "ACE7CN"}, {"cell": "B6", "value": long_text}])
    assert not first.error, first.text
    assert "视觉自检" in first.text and first.images and all("对图单/审阅图/给机构" in p.as_posix() for p in first.images)
    out = world.ws / "outbox" / "给机构.xlsx"
    verdict = critic.verdict_of(world.settings, critic._sha(out))
    assert verdict["kind"] == "xlsx" and verdict["lineage"] == "xlsx:给机构" and verdict["source"] == "文件/上播表.xlsx"
    assert set(verdict["ours"]) == {"A6", "B6"}

    layout = world.call("xlsx_fill", path="outbox/给机构.xlsx", sheet="上播表", out_name="给机构", cells=[],
                        layout={"col_width": {"B": 60}, "row_height": {"7": 120}})
    assert not layout.error, layout.text
    assert "版面：第 B 列" in layout.text and "版面：第 7 行 15 → 120 磅" in layout.text
    again = world.ws / "outbox" / "给机构-2.xlsx"
    state, record = changes.check(again)
    assert state == "ok" and record["source"] == "上播表.xlsx" and record["writes"][0] == "A6: (空) → 「ACE7CN」"
    assert any(w.startswith("B6: ") for w in record["writes"])                       # (the first copy's writes are still listed)
    second = critic.verdict_of(world.settings, critic._sha(again))
    assert second["lineage"] == "xlsx:给机构" and set(second["ours"]) >= {"A6", "B6"}
    assert not world.call("xlsx_fill", path="文件/上播表.xlsx", sheet="上播表", out_name="x", cells=[], layout="宽一点").text == ""
    assert world.call("xlsx_fill", path="文件/上播表.xlsx", sheet="上播表", out_name="x", cells=[], layout="宽一点").error


def test_the_critic_off_answers_as_before_p13(world):
    world.settings.critic = {**world.settings.critic, "enabled": False}
    got = world.call("xlsx_fill", path="文件/上播表.xlsx", sheet="上播表", out_name="关", cells=[{"cell": "A6", "value": "ACE7CN"}])
    assert not got.error and "视觉自检" not in got.text and got.images == []
    assert critic.verdict_of(world.settings, critic._sha(world.ws / "outbox" / "关.xlsx")) is None


def test_pptx_fill_answers_with_the_decks_verdict(world):
    make_deck(world.ws / "文件" / "手卡.pptx")
    got = world.call("pptx_fill", path="文件/手卡.pptx", out_name="手卡成品", copy_slide={"slide": 2, "times": 1},
                     fills=[{"shape": "s3#1", "text": "贝雷帽"}])
    assert not got.error, got.text
    assert "视觉自检发现" in got.text and "第 2 页 是复制用的模板页，没填还留在里面" in got.text and "delete_slides 写 [2]" in got.text
    assert "s3#2 还是模板的示例字「XXX」" in got.text                                 # (the copy still says the template's 「价格：XXX」)
    verdict = critic.verdict_of(world.settings, critic._sha(world.ws / "outbox" / "手卡成品.pptx"))
    assert verdict["kind"] == "pptx" and verdict["copies"] == [3] and verdict["template"] == 2 and "s3#1" in verdict["ours"]
    gone = world.call("pptx_fill", path="outbox/手卡成品.pptx", out_name="手卡成品", fills=[
        {"shape": "s2#2", "text": "价格：199"}], delete_slides=[2])     # (the rework the critic asked for: pages counted after the deletion)
    assert not gone.error, gone.text
    again = critic.verdict_of(world.settings, critic._sha(world.ws / "outbox" / "手卡成品-2.pptx"))
    assert again["lineage"] == "pptx:手卡成品" and again["copies"] == [2] and again["template"] == 0
    assert not [i for i in again["issues"] if i["code"] in ("template_left", "placeholder")], again["issues"]
