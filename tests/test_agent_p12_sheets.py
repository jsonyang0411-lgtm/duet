"""P12: what tools/assistant/assist.py draws for the operator to answer in a word, and the map it leaves beside it.

* ``return-match`` draws the return 图鉴 whether the index found her hats or not: her returned pictures numbered on top,
  every hat of her orders lettered below (A … Z, AA …), the index's first choice framed green; the ``.picks.json`` beside
  each page is what src/agent/picks.py reads.
* ``sheet`` regroups an even-rowed comparison sheet by her picture (A first choice, B, C … the others, 「[已寄样]」 for her
  sent hats); ``match`` / ``sheet`` put the hats of her sent orders first (``--creator`` / ``--priority``).

The pure parts run everywhere; the drawing needs Pillow (skipped without it).  The fakes of tests/test_assistant_tool.py
and tests/test_assistant_returns.py; every name and code is invented.
"""

import json
from pathlib import Path, PurePosixPath, PureWindowsPath

import pytest

from test_assistant_returns import ACCOUNT, NICK, her_pages, index, picture  # noqa: F401 (fixtures)
from test_assistant_tool import pc, run, tool  # noqa: F401 (fixtures)
from test_prm_draft_context_worker import CODE_A, CODE_B, CODE_C, STYLE_1, hat

from src.agent import picks
from src.agent.tools import assist_tools

from portable_fs import FILE_MODE

STYLE_X, CODE_X = "ACE7CN202699010099", "A7269901099A-F"      # (a style in none of her orders: tests/test_assistant_returns.py)


@pytest.fixture
def no_download(tool, monkeypatch):
    """A catalogue picture is never fetched from a test."""
    def refuse(url, platform, timeout):
        raise AssertionError(f"a test fetched {url}")
    monkeypatch.setattr(tool, "fetch_picture", refuse)
    return refuse


def env_of(tmp_path):
    return {"mine": {"sheets_dir": str(tmp_path / "sheets")}, "settings": {}, "catalog": None}


# ── the pure parts ───────────────────────────────────────────────────────────────────────────────────────────────────

def test_letters_go_on_after_z_and_the_map_file_is_the_one_the_agent_reads(tool):
    assert [tool.pick_label(i) for i in (0, 1, 25, 26, 27, 47)] == ["A", "B", "Z", "AA", "AB", "AV"]
    assert tool.PICKS_SIDECAR == picks.SIDECAR and tool.ATLAS_MAX <= picks.CHOICES_MAX


def test_a_sheets_rows_go_together_by_her_picture_her_sent_hats_first(tool):
    pairs = [("图片/1.jpg", "A7TEST0001-F"), ("图片/2.jpg", "A7TEST0004-F"), ("图片/1.jpg", "A7TEST0002-F"),
             ("图片/1.jpg", "A7TEST0003-F")]
    assert tool.grouped_pairs(pairs, {"A7TEST0003-F"}) == [
        ("图片/1.jpg", "A7TEST0003-F"), ("图片/1.jpg", "A7TEST0001-F"), ("图片/1.jpg", "A7TEST0002-F"),
        ("图片/2.jpg", "A7TEST0004-F")]
    assert [c for _, c in tool.grouped_pairs(pairs, set())] == ["A7TEST0001-F", "A7TEST0002-F", "A7TEST0003-F",
                                                                "A7TEST0004-F"]


ENTRIES = [{"order_no": "DEMO-NEW", "daren": {"nickname": "小美测试"},
            "items": [{"code": "a7test0001-f", "colour": "米白 均码", "title": "ACE7CN 测试贝雷帽", "n": 1},
                      {"code": "A7TEST0002-F", "colour": "黑色", "n": 2}]},
           {"order_no": "DEMO-OLD", "items": [{"code": "A7TEST0001-F", "n": 1}, {"code": "", "n": 2},
                                               {"code": "A7TEST0003-F", "name": "聚水潭里的名字", "n": 3}]}]


def test_the_atlas_has_one_cell_per_code_of_her_orders_newest_order_first_and_at_most_48(tool):
    cells, left = tool.atlas_cells(ENTRIES, {"A7TEST0002-F": ("测试渔夫帽", "黑色 均码")})
    assert left == 0 and cells == [
        {"code": "A7TEST0001-F", "colour": "米白", "name": "测试贝雷帽", "order": "DEMO-NEW", "n": "1"},
        {"code": "A7TEST0002-F", "colour": "黑色", "name": "测试渔夫帽", "order": "DEMO-NEW", "n": "2"},
        {"code": "A7TEST0003-F", "colour": "", "name": "聚水潭里的名", "order": "DEMO-OLD", "n": "3"}]
    many = [{"order_no": "DEMO", "items": [{"code": f"A7TEST{i:04d}-F", "n": i} for i in range(1, 51)]}]
    cells, left = tool.atlas_cells(many, {})
    assert len(cells) == tool.ATLAS_MAX == 48 and left == 2


def test_a_pictures_first_choice_is_its_best_ranked_hat_of_hers_by_code_before_style(tool):
    letters = {"A": {"code": "A7TEST0001-F"}, "B": {"code": "A7TEST0002-F"}, "C": {"code": "A7TEST0003-F"}}
    result = [{"n": 1, "candidates": [{"rank": 2, "items": [{"code": "A7TEST0002-F", "how": "style"},
                                                            {"code": "A7TEST0001-F", "how": "code"}]}]},
              {"n": 2, "candidates": [{"rank": 1, "items": [{"code": "A7TEST0003-F", "how": "style"}]}]},
              {"n": 3, "candidates": []}, {"n": 4, "error": "图库读不出"}]
    assert tool.atlas_best(result, letters) == {"1": "A", "2": "C"}


@pytest.mark.parametrize("root", [PurePosixPath("/x"), PureWindowsPath("C:/x")], ids=["posix", "windows"])
def test_the_atlas_lines_name_every_page_the_letters_and_the_green_frames_as_the_agent_finds_them(tool, root):
    mapping = {"letters": {"A": {"code": "A7TEST0001-F", "colour": "米白"}, "B": {"code": "A7TEST0002-F"}},
               "best": {"2": "B", "1": "A"}}
    pages = [root / "atlas-1.jpg", root / "atlas-2.jpg"]
    lines = tool.atlas_lines(pages, mapping, "")
    assert lines[0].startswith(f"退样图鉴：{pages[0]}（第 1/2 页；只给店主看")
    assert lines[1].startswith(f"退样图鉴：{pages[1]}（第 2/2 页；") and "「退样 1A 2C」" in lines[1]
    assert lines[2:] == ["  图鉴上的字母：A A7TEST0001-F 米白；B A7TEST0002-F", "  绿框（图库的首选）：第 1 张 → A；第 2 张 → B"]
    assert [m[1] for m in assist_tools._SHEET.findall("\n".join(lines))] == [str(p) for p in pages]
    assert tool.atlas_lines([], {}, "她的单里没有带编码的帽子") == ["退样图鉴：没做（她的单里没有带编码的帽子）"]
    assert tool.atlas_lines([], {}, "") == []


def test_a_grouped_sheet_says_its_picture_and_every_groups_letters(tool):
    mapping = {"pictures": {"1": "图片/1.jpg", "2": "图片/2.jpg"},
               "groups": {"1": {"A": {"code": "A7TEST0003-F", "sent": True}, "B": {"code": "A7TEST0001-F"}},
                          "2": {"A": {"code": "A7TEST0004-F"}}}}
    lines = tool.grouped_lines(["对图单：/s/sheet-1.jpg（只给运营看）", "  第 1 行 A7TEST0003-F：√"], "/s/sheet-1.jpg",
                               "/s/sheet-1-picks.jpg", mapping)
    assert lines[0] == "对图单：/s/sheet-1-picks.jpg（只给运营看）" and "「全对」或「认款 1A 2B」" in lines[1]
    assert lines[-2:] == ["  第 1 顶 图片/1.jpg：A A7TEST0003-F [已寄样]；B A7TEST0001-F", "  第 2 顶 图片/2.jpg：A A7TEST0004-F"]


def test_her_sent_codes_are_the_given_ones_and_those_of_her_orders_shipped_in_60_days(tool, monkeypatch):
    codes, said = tool.sent_codes({}, [], ["a7test0001-f", "A7TEST0001-F"])
    assert codes == {"A7TEST0001-F"} and said == "给定的已寄样编码 1 个"
    for bad in (["not a code"], [f"A7TEST{i:04d}-F" for i in range(tool.PRIORITY_MAX + 1)]):
        with pytest.raises(tool.Refused):
            tool.sent_codes({}, [], bad)
    asked = []
    monkeypatch.setattr(tool, "her_orders", lambda env, wants, days, pages, now: asked.append((wants, days, pages)) or
                        {"rows": [], "complete": True, "stop": ""})
    monkeypatch.setattr(tool, "her_entries", lambda rows, names: [{"order_no": "DEMO"}])
    monkeypatch.setattr(tool.draft_context, "confirmed_codes", lambda data: ["A7TEST0001-F", "A7TEST0002-F"])
    codes, said = tool.sent_codes({"catalog": None}, ["小美测试"], ["A7TEST0001-F"])
    assert codes == {"A7TEST0001-F", "A7TEST0002-F"} and asked == [(["小美测试"], tool.SENT_DAYS, tool.SENT_PAGES)]
    assert said == "给定的已寄样编码 1 个；她近 60 天已寄出的单里有 1 个编码"

    def refused(*args):
        raise tool.Refused("聚水潭没登录")
    monkeypatch.setattr(tool, "her_orders", refused)
    assert tool.sent_codes({"catalog": None}, ["小美测试"], []) == (set(), "她近 60 天的寄样单这次没读到（聚水潭没登录）：照常认")


def test_the_hats_of_her_sent_orders_come_first_in_a_match_marked_with_their_colours_first(tool):
    raw = [hat(STYLE_X, "测试渔夫帽", 1.30, ("白色", CODE_X, 3.0)),
           hat(STYLE_1, "测试贝雷帽", 1.10, ("黑色", CODE_A, 6.0), ("咖啡", CODE_B, 2.0))]
    usual = [{"rank": 1, "family": STYLE_X, "name": "测试渔夫帽", "score": 1.3, "near": "", "colours": []}]
    first = tool.sent_first(raw, usual, {CODE_B})
    assert [(c["rank"], c.get("sent")) for c in first] == [(2, True), (1, None)]
    assert [c["colour"] for c in first[0]["colours"]] == ["咖啡", "黑色"]
    assert tool.sent_first(raw, usual, {"A7TEST9999-F"}) == usual
    lines = tool.candidate_lines(first, "  ")
    assert lines[0] == f"  2. 款 {STYLE_1}「测试贝雷帽」 分数 1.100 [已寄样]（她寄样单里有，图库排第 2）"


# ── through the commands (the fake hat index) ────────────────────────────────────────────────────────────────────────

def test_match_with_her_sent_codes_asks_the_wider_ranking_and_puts_hers_first(tool, pc, index, capsys, no_download):
    picture(pc, "图片/1.jpg")
    index.answers(match={"1.jpg": [hat(STYLE_X, "测试渔夫帽", 1.30, ("白色", CODE_X, 3.0)),
                                   hat(STYLE_1, "测试贝雷帽", 1.10, ("黑色", CODE_A, 6.0), ("咖啡", CODE_B, 2.0))]})
    code, out = run(tool, capsys, "match", "图片/1.jpg", "--priority", CODE_B.lower())
    assert code == 0, out
    args = index.calls()[-1]["args"]
    assert args[args.index("--top") + 1] == str(tool.RETURN_TOP)
    assert "（已寄样优先：给定的已寄样编码 1 个；标 [已寄样] 的排在前面，仍要按图核对）" in out
    lines = out.splitlines()
    first = next(i for i, line in enumerate(lines) if line.startswith("第 1 张 图片/1.jpg："))
    assert lines[first + 1] == f"  2. 款 {STYLE_1}「测试贝雷帽」 分数 1.100 [已寄样]（她寄样单里有，图库排第 2）"
    code, out = run(tool, capsys, "match", "图片/1.jpg")                     # (without: as before)
    assert code == 0 and "[已寄样]" not in out and index.calls()[-1]["args"][index.calls()[-1]["args"].index("--top") + 1] \
        == str(tool.MATCH_TOP)


def test_sheet_with_her_sent_codes_puts_her_hats_first_in_each_group(tool, pc, index, capsys, no_download):
    for name in ("1.jpg", "2.jpg"):
        picture(pc, f"图片/{name}")
    code, out = run(tool, capsys, "sheet", f"图片/1.jpg={CODE_A}", f"图片/2.jpg={CODE_C}", f"图片/1.jpg={CODE_B}",
                    "--priority", CODE_B)
    assert code == 0, out
    call = index.calls()[-1]["args"]
    pairs = [a.rpartition("=") for a in call[1:call.index("--json")]]
    assert [(Path(p).name, c) for p, _, c in pairs] == [("1.jpg", CODE_B), ("1.jpg", CODE_A), ("2.jpg", CODE_C)]
    assert "（已寄样优先：给定的已寄样编码 1 个）" in out


# ── the drawing (Pillow) ─────────────────────────────────────────────────────────────────────────────────────────────

@pytest.fixture
def pil():
    return pytest.importorskip("PIL.Image")


def jpeg(pil, path, colour="red", size=(60, 80)):
    path.parent.mkdir(parents=True, exist_ok=True)
    pil.new("RGB", size, colour).save(str(path), "JPEG")
    return path


def test_the_return_atlas_draws_the_shipped_hats_in_pages_of_24_with_the_map_the_agent_reads(tool, tmp_path, pil,
                                                                                             no_download):
    codes = [f"A7TEST{i:04d}-F" for i in range(1, 31)]
    entries = [{"order_no": "DEMO-NEW", "status": "SENT", "daren": {"nickname": "小美测试"},
                "items": [{"code": c, "n": k, "colour": "米白"} for k, c in enumerate(codes[:20], 1)]},
               {"order_no": "DEMO-WAIT", "status": "WAITING_SEND", "items": [{"code": "A7TEST9001-F", "n": 1}]},
               {"order_no": "DEMO-NO", "status": "SENT", "reason": "缺货", "items": [{"code": "A7TEST9002-F", "n": 1}]},
               {"order_no": "DEMO-OLD", "status": "INIT", "ships": [{"carrier": "中通", "waybill": "ZT0000000001"}],
                "items": [{"code": c, "n": k} for k, c in enumerate(codes[20:], 1)]}]      # (a waybill: it went out)
    her = [jpeg(pil, tmp_path / "work" / "图片" / f"{n}.jpg") for n in (1, 2)]
    result = [{"n": 1, "picture": "图片/1.jpg", "path": str(her[0]),
               "candidates": [{"rank": 1, "items": [{"code": codes[27], "how": "code"}]}]},
              {"n": 2, "picture": "图片/2.jpg", "path": str(her[1]), "error": "图库读不出"}]
    pages, mapping, said = tool.return_atlas(env_of(tmp_path), result, entries)
    assert said == "" and len(pages) == 2 and all(p.is_file() and p.suffix == ".jpg" for p in pages)
    with pil.open(pages[0]) as first:
        assert first.width == tool.ATLAS_COLS * tool.ATLAS_CELL
    letters = list(mapping["letters"])
    assert letters[:2] == ["A", "B"] and letters[-2:] == ["AC", "AD"] and len(letters) == 30
    assert [c["code"] for c in mapping["letters"].values()] == codes      # (not out yet, rejected: never drawn)
    assert mapping["letters"]["AB"] == {"code": codes[27], "order": "DEMO-OLD", "n": "8"} and mapping["best"] == {"1": "AB"}
    assert mapping["letters"]["A"]["colour"] == "米白"
    assert mapping["pictures"] == {"1": "图片/1.jpg", "2": "图片/2.jpg"} and mapping["creator"] == "小美测试"
    assert set(mapping["shas"]) == {"1", "2"}
    for page in pages:
        kept = picks.read_sidecar(page)
        assert kept is not None and kept["kind"] == "return" and kept["best"] == {"1": "AB"} and len(kept["letters"]) == 30
        assert picks.sidecar_of(page).stat().st_mode & 0o777 == FILE_MODE
    none_out = [{"order_no": "DEMO", "status": "SIGNED", "items": [{"code": "", "n": 1}]}, entries[1], entries[2]]
    assert tool.return_atlas(env_of(tmp_path), result, none_out) == ([], {}, "她已寄出的单里没有带编码的帽子")


def test_an_even_rowed_comparison_sheet_is_regrouped_by_her_picture_with_its_map(tool, tmp_path, pil, no_download):
    her1, her2 = (jpeg(pil, tmp_path / "work" / "图片" / f"{n}.jpg") for n in (1, 2))
    pairs = [(str(her1), "A7TEST0003-F"), (str(her1), "A7TEST0001-F"), (str(her2), "A7TEST0004-F")]
    sheet = jpeg(pil, tmp_path / "sheets" / "x" / "sheet-1.jpg", "white", (600, 3 * 120))
    grouped, mapping = tool.group_sheet(env_of(tmp_path), sheet, pairs, {"A7TEST0003-F"})
    assert grouped == sheet.with_name("sheet-1-picks.jpg") and grouped.is_file()
    assert mapping["kind"] == "sample" and mapping["best"] == {"1": "A", "2": "A"}
    assert mapping["groups"] == {"1": {"A": {"code": "A7TEST0003-F", "sent": True}, "B": {"code": "A7TEST0001-F"}},
                                 "2": {"A": {"code": "A7TEST0004-F"}}}
    assert mapping["pictures"] == {"1": her1.as_posix(), "2": her2.as_posix()} and set(mapping["shas"]) == {"1", "2"}
    assert picks.read_sidecar(grouped)["groups"]["1"]["A"]["sent"] == "1"
    with pil.open(grouped) as made:
        assert made.width == tool.PICK_LEFT + 600 and made.height > 3 * 120
    for size in ((600, 3 * 120 + 1), (600, 3 * 90)):                       # (rows not one height; rows too low)
        other = jpeg(pil, tmp_path / "sheets" / "x" / f"sheet-{size[1]}.jpg", "white", size)
        assert tool.group_sheet(env_of(tmp_path), other, pairs, set()) == (None, None)


def test_return_match_draws_the_atlas_of_her_orders_and_says_its_letters(tool, pc, index, capsys, pil, no_download):
    pc.node.rules(her_pages())
    picture(pc, "图片/退回/1.jpg")
    index.answers(match={"1.jpg": [hat(STYLE_1, "测试贝雷帽", 1.40, ("黑色", CODE_A, 2.0))]})
    code, out = run(tool, capsys, "return-match", "图片/退回/1.jpg", "--creator", ACCOUNT)
    assert code == 0, out
    pages = [Path(m[1]) for m in assist_tools._SHEET.findall(out) if m[0] == "退样图鉴"]
    assert len(pages) == 1 and pages[0].is_file()
    kept = picks.read_sidecar(pages[0])
    letter = next(k for k, c in kept["letters"].items() if c["code"] == CODE_A)
    assert kept["creator"] == NICK and kept["best"] == {"1": letter} and kept["pictures"] == {"1": "图片/退回/1.jpg"}
    assert f"  绿框（图库的首选）：第 1 张 → {letter}" in out and f"{letter} {CODE_A}" in out
    assert out.index("退样图鉴：") < out.index("对图单：")                     # (the 图鉴 first: what he answers)
    code, out = run(tool, capsys, "return-match", "图片/退回/1.jpg", "--creator", ACCOUNT, "--json")
    data = json.loads(out)
    assert code == 0 and len(data["atlas"]) == 1 and data["atlas_best"] == {"1": letter} and data["atlas_problem"] == ""
