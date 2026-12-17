"""The assistant recognises hats by the picture (tools/assistant/assist.py ``match`` / ``cut``, 2026-12-02).

The owner, watching the window find a group's seven screenshots' hats by their titles (`products <字>`): 「按标题找我们
以前已经犯过错误了，找得特别不准确」.  ``match`` runs the hat index's own ``match --no-stock --json`` (here a fake
hat_match.py answering in its JSON shape, cells too) and says each picture's candidates with the bot's worker's verdicts
(draft_context.verdict / cell_verdict, the thresholds of config.json's ``draft_context``); ``cut`` cuts the cells the
window sees on a screenshot into pictures of their own (real Pillow images here).  Every style, name, code and file
name is made up.
"""

import hashlib
import json
import os
import re
import sys
import textwrap
import time
from pathlib import Path

import pytest

from test_assistant_tool import KIT, ROOT, SETTINGS, TOOL_CMD, _decision, _hook, pc, run, tool  # noqa: F401
from test_prm_draft_context_worker import CODE_A, CODE_B, STYLE_1, hat

try:
    from PIL import Image as PIL
except ImportError:                                   # (cut needs Pillow; match does not)
    PIL = None
needs_pillow = pytest.mark.skipif(PIL is None, reason="no Pillow in this Python")

STYLE_2 = "ACE7CN202699010009"               # made up, as STYLE_1
STYLE_3 = "ACE7CN202699010012"
CODE_D = "A7269901009A-M"
CODE_E = "A7269901012B-F"
SURE = [hat(STYLE_1, "测试药盒帽", 1.25, ("驼色", CODE_A, 2.0), ("深棕", CODE_B, 12.0)),
        hat(STYLE_2, "测试贝雷帽", 1.05, ("黑色", CODE_D, 9.0))]
LOW = [hat(STYLE_1, "测试药盒帽", 1.02, ("驼色", CODE_A, 4.0)), hat(STYLE_2, "测试贝雷帽", 0.98, ("黑色", CODE_D, 6.0))]
TIE = [hat(STYLE_1, "测试药盒帽", 1.19, ("驼色", CODE_A, 2.0)), hat(STYLE_2, "测试贝雷帽", 1.19, ("黑色", CODE_D, 3.0)),
       hat(STYLE_3, "测试渔夫帽", 1.18, ("米白", CODE_E, 5.0))]
SAME_CELL = [hat(STYLE_2, "测试贝雷帽", 1.31, ("黑色", CODE_D, 1.0)), hat(STYLE_1, "测试药盒帽", 1.12, ("驼色", CODE_A, 30.0))]

# hat_match.py's match --json (the real index's shape, 2026-11-26: "cells" on a screenshot it is not sure of, each crop
# written into --out; "sheet" its candidate sheet there), from answers.json: {"match": {<file name>: {"hats", "cells"?,
# "sheet"?}}}; a picture not in it is answered with an error, as the index does for a file it cannot read
FAKE_MATCH = textwrap.dedent("""\
    import json, os, sys, time
    args = sys.argv[1:]
    root = os.path.dirname(os.path.abspath(__file__))
    with open(os.path.join(root, "calls.jsonl"), "a", encoding="utf-8") as f:
        f.write(json.dumps({"args": args, "offline": os.environ.get("HF_HUB_OFFLINE")}, ensure_ascii=False) + "\\n")
    answers = json.load(open(os.path.join(root, "answers.json"), encoding="utf-8"))
    time.sleep(answers.get("sleep", 0))
    if answers.get("exit"):
        sys.stdout.write(answers.get("stdout", ""))
        sys.exit(answers["exit"])
    assert args[0] == "match", args
    out = args[args.index("--out") + 1]
    os.makedirs(out, exist_ok=True)
    photos = args[1:args.index("--top")]
    items = []
    for k, photo in enumerate(photos):
        given = answers["match"].get(os.path.basename(photo))
        if given is None:
            items.append({"photo": photo, "hats": [], "sheet": None, "error": "OSError: cannot identify image file"})
            continue
        item = {"photo": photo, "hats": given["hats"], "sheet": None, "error": None}
        if given.get("sheet"):
            item["sheet"] = os.path.join(out, "match-%d.jpg" % k)
            open(item["sheet"], "wb").write(b"\\xff\\xd8\\xff fake match sheet")
        if "cells" in given:
            item["cells"] = []
            for n, cell in enumerate(given["cells"], 1):
                crop = cell.get("crop") or os.path.join(out, "cell-%d-%d.png" % (k, n))
                if not cell.get("crop"):
                    open(crop, "wb").write(b"\\x89PNG fake cell")
                item["cells"].append({"n": n, "box": [10 * n, 10, 10 * n + 40, 60], "crop": crop,
                                      "hats": cell["hats"], "same": cell.get("same")})
        items.append(item)
    print(json.dumps({"version": 1, "stock": "--no-stock" not in args, "top": int(args[args.index("--top") + 1]),
                      "device": "cpu", "photos": items}, ensure_ascii=False))
""")
NOTE = ("  → 只是按图找的候选：每一顶还要 sheet 出对图单、店主看过说「对」才算；"
        "截图上的标题、聊天里说的款名、聚水潭的商品名只拿来核对，不拿来定编码")


@pytest.fixture
def index(pc):
    """The fake hat index's match (written over the sheet tests' fake) and its answers."""
    (pc.index / "hat_match.py").write_text(FAKE_MATCH, encoding="utf-8")

    def answers(**values):
        (pc.index / "answers.json").write_text(json.dumps({"match": {}, **values}, ensure_ascii=False),
                                               encoding="utf-8")

    def calls():
        log = pc.index / "calls.jsonl"
        return [json.loads(line) for line in log.read_text(encoding="utf-8").splitlines()] if log.exists() else []

    answers()
    return type("Index", (), {"answers": staticmethod(answers), "calls": staticmethod(calls)})


def picture(pc, rel: str, data: bytes = b"\xff\xd8\xff a picture") -> str:
    path = pc.ws / rel
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_bytes(data)
    return rel


def match_folders(pc) -> list:
    return sorted(p for p in (pc.ws / "图片").iterdir() if p.name.startswith("认款-"))


# ── match ──────────────────────────────────────────────────────────────────────────────────────────────────────────

def test_a_sure_picture_says_its_candidates_by_the_picture(tool, pc, index, capsys):
    """match: one hat_match.py match run (the index's Python, models offline, the picture's whole path, --top 5,
    --no-stock, --json, --out a new 图片/认款-<time>/ of the work folder), under the platform CLI lock, never a platform
    command, not counted as a read; the verdict the worker's (draft_context.verdict, its default thresholds here), each
    candidate's style, the shop's name, score and colours best first with their codes, the candidate sheet, and what it
    is good for."""
    index.answers(match={"1.jpg": {"hats": SURE, "sheet": True}})
    code, out = run(tool, capsys, "match", "图片/1.jpg")
    assert code == 0, out
    (folder,) = match_folders(pc)
    assert re.fullmatch(r"认款-\d{8}-\d{6}", folder.name)
    assert out.splitlines() == [
        "看图认款（帽子图库按图找最像的款：分数越高越像，色差越小颜色越像；只是候选）：",
        "第 1 张 图片/1.jpg：有把握：是下面第 1 款",
        f"  1. 款 {STYLE_1}「测试药盒帽」 分数 1.250",
        f"     颜色（最像她图上的在前）：驼色 {CODE_A}（色差 2）；深棕 {CODE_B}（色差 12）",
        f"  2. 款 {STYLE_2}「测试贝雷帽」 分数 1.050",
        f"     颜色（最像她图上的在前）：黑色 {CODE_D}（色差 9）",
        f"  候选并排图：图片/{folder.name}/match-0.jpg（她的图和最像的几款放在一起，可以打开看）",
        NOTE]
    (call,) = index.calls()
    assert call["args"] == ["match", str((pc.ws / "图片" / "1.jpg").resolve()), "--top", "5", "--no-stock", "--json",
                            "--out", str(folder.resolve())] and call["offline"] == "1"
    assert pc.node.calls() == [] and tool._reads(time.time()) == []
    assert (pc.home / "platform" / "cli.lock").exists()


def test_an_unsure_picture_and_a_tie_say_so(tool, pc, index, capsys):
    """The worker's 「没把握」 both ways: the best score under photo_min_score; the best two closer than
    photo_min_margin (a candidate as good as the first, or nearly, says so); 「款有把握，颜色没把握」 when the colour
    was never compared (no photo of its own)."""
    picture(pc, "图片/2.jpg")
    picture(pc, "图片/3.jpg")
    no_own = [dict(SURE[0], colours=[dict(SURE[0]["colours"][0], own=False, de=None), SURE[0]["colours"][1]]),
              SURE[1]]
    index.answers(match={"1.jpg": {"hats": LOW}, "2.jpg": {"hats": TIE}, "3.jpg": {"hats": no_own}})
    code, out = run(tool, capsys, "match", "图片/1.jpg", "图片/2.jpg", "图片/3.jpg")
    assert code == 0, out
    lines = out.splitlines()
    assert ("第 1 张 图片/1.jpg：没把握（最像的那款分数也偏低：图库里可能还没有这一款的这种照片，或者不是我们的帽子）："
            "下面几款都只是像，要店主认") in lines
    assert "第 2 张 图片/2.jpg：没把握（最像的两款分数差不多）：下面几款都只是像，要店主认" in lines
    assert f"  2. 款 {STYLE_2}「测试贝雷帽」 分数 1.190（和第 1 款分数一样）" in lines
    assert f"  3. 款 {STYLE_3}「测试渔夫帽」 分数 1.180（和第 1 款分数差不多）" in lines
    assert ("第 3 张 图片/3.jpg：款有把握，颜色没把握（图库里没有这个颜色的单独图，颜色对不了）：款是下面第 1 款，颜色要店主看"
            in lines)
    assert f"     颜色（最像她图上的在前）：驼色 {CODE_A}（没有这个颜色自己的图，颜色没比）；深棕 {CODE_B}（色差 12）" in lines
    assert lines.count(NOTE) == 3 and "候选并排图" not in out


def test_the_thresholds_are_the_workers_config(tool, pc, index, capsys):
    """The verdict follows config.json's draft_context, as the worker's does (the PC's index runs with its own
    photo_min_score / photo_min_margin): the same answer is 「没把握」 under a stricter rule."""
    config = json.loads((pc.home / "config.json").read_text(encoding="utf-8"))
    config["draft_context"].update(photo_min_score=1.945, photo_min_margin=0.0925)
    (pc.home / "config.json").write_text(json.dumps(config, ensure_ascii=False), encoding="utf-8")
    index.answers(match={"1.jpg": {"hats": SURE}})
    out = run(tool, capsys, "match", "图片/1.jpg")[1]
    assert "第 1 张 图片/1.jpg：没把握（最像的那款分数也偏低" in out
    assert tool.draft_context.verdict(tool.draft_context.trimmed(SURE), tool.draft_context.DEFAULTS) == "有把握"


def test_a_screenshots_cells_are_said_one_by_one(tool, pc, index, capsys, tmp_path):
    """A screenshot the index finds product pictures in (cells): each its own lines, its crop relative to the work
    folder (inside 图片/认款-<time>/), 「和店里这一款自己的图是同一张」 for the index's exact-photo check (then that hat
    its one candidate), else the cell's own verdict and candidates; a crop outside the --out folder is never printed
    (「小图没存下」); the whole screenshot's ranking only as a reference."""
    outside = tmp_path / "elsewhere.png"
    outside.write_bytes(b"\x89PNG not ours")
    picture(pc, "图片/截图.png", b"\x89PNG a screenshot")
    index.answers(match={"截图.png": {"hats": LOW, "cells": [
        {"hats": SAME_CELL, "same": {"family": STYLE_2, "score": 0.97}},
        {"hats": TIE},
        {"hats": SURE, "crop": str(outside)}]}})
    code, out = run(tool, capsys, "match", "图片/截图.png")
    assert code == 0, out
    (folder,) = match_folders(pc)
    lines = out.splitlines()
    start = lines.index("第 1 张 图片/截图.png：是一张截图，图库在里面找到 3 张商品小图，一张一张认"
                        "（顺序是从上到下、从左到右；不是她要的那几格就用 cut 自己切）：")
    assert lines[start + 1:] == [
        f"  第 1 格 图片/{folder.name}/cell-0-1.png：有把握（和店里这一款自己的图是同一张）：款 {STYLE_2}「测试贝雷帽」",
        f"    1. 款 {STYLE_2}「测试贝雷帽」 分数 1.310",
        f"       颜色（最像她图上的在前）：黑色 {CODE_D}（色差 1）",
        f"  第 2 格 图片/{folder.name}/cell-0-2.png：没把握（最像的两款分数差不多）：下面几款都只是像，要店主认",
        f"    1. 款 {STYLE_1}「测试药盒帽」 分数 1.190",
        f"       颜色（最像她图上的在前）：驼色 {CODE_A}（色差 2）",
        f"    2. 款 {STYLE_2}「测试贝雷帽」 分数 1.190（和第 1 款分数一样）",
        f"       颜色（最像她图上的在前）：黑色 {CODE_D}（色差 3）",
        f"    3. 款 {STYLE_3}「测试渔夫帽」 分数 1.180（和第 1 款分数差不多）",
        f"       颜色（最像她图上的在前）：米白 {CODE_E}（色差 5）",
        "  第 3 格 （小图没存下）：有把握：是下面第 1 款",
        f"    1. 款 {STYLE_1}「测试药盒帽」 分数 1.250",
        f"       颜色（最像她图上的在前）：驼色 {CODE_A}（色差 2）；深棕 {CODE_B}（色差 12）",
        f"    2. 款 {STYLE_2}「测试贝雷帽」 分数 1.050",
        f"       颜色（最像她图上的在前）：黑色 {CODE_D}（色差 9）",
        f"  整张截图当一张图认（不准，只作参考）：1. 款 {STYLE_1}「测试药盒帽」；2. 款 {STYLE_2}「测试贝雷帽」",
        NOTE]
    assert str(outside) not in out and "elsewhere" not in out
    for cell in ("cell-0-1.png", "cell-0-2.png"):           # (a crop printed is a file the window can open and sheet)
        assert (pc.ws / "图片" / folder.name / cell).is_file()


def test_json_is_the_structured_result(tool, pc, index, capsys):
    """--json: each picture's verdict, candidates (rank, style, name, score, near, colours with codes), cells (crop
    relative to the work folder, same) and the note; a picture the index cannot read has its error."""
    picture(pc, "图片/坏.jpg")
    index.answers(match={"1.jpg": {"hats": TIE, "cells": [{"hats": SAME_CELL, "same": {"family": STYLE_2,
                                                                                        "score": 0.98}}]}})
    code, out = run(tool, capsys, "match", "图片/1.jpg", "图片/坏.jpg", "--json")
    assert code == 0, out
    data = json.loads(out)
    (folder,) = match_folders(pc)
    first, second = data["pictures"]
    assert first["picture"] == "图片/1.jpg" and first["verdict"] == "没把握（最像的两款分数差不多）"
    assert [(c["rank"], c["family"], c["near"]) for c in first["candidates"]] == [
        (1, STYLE_1, ""), (2, STYLE_2, "tie"), (3, STYLE_3, "near")]
    assert first["candidates"][0]["colours"] == [{"colour": "驼色", "codes": [CODE_A], "de": 2.0, "own": True}]
    (cell,) = first["cells"]
    assert cell["crop"] == f"图片/{folder.name}/cell-0-1.png" and cell["same"] == {"family": STYLE_2,
                                                                                   "name": "测试贝雷帽"}
    assert cell["verdict"] == "有把握（和店里这一款自己的图是同一张）" and len(cell["candidates"]) == 1
    assert second == {"n": 2, "picture": "图片/坏.jpg", "error": "OSError: cannot identify image file"}
    assert "sheet" in data["note"] and "不拿来定编码" in data["note"]


def test_pictures_it_cannot_take_are_refused_one_line_each(tool, pc, index, capsys, tmp_path, monkeypatch):
    """Not there, outside the work folder (a whole path, ../, a link out of it), not an image: one line each, nothing
    run, no folder made; more than 12 pictures, or not run in a work folder (no 图片/): one line."""
    (tmp_path / "outside.jpg").write_bytes(b"\xff\xd8\xff not hers")
    picture(pc, "图片/笔记.jpg", b"just some words")
    link = pc.ws / "图片" / "link.jpg"
    try:
        link.symlink_to(tmp_path / "outside.jpg")
    except OSError:
        link = None
    given = ["图片/1.jpg", "图片/没有.jpg", str(tmp_path / "outside.jpg"), "../outside.jpg", "图片/笔记.jpg",
             *(["图片/link.jpg"] if link else [])]
    code, out = run(tool, capsys, "match", *given)
    assert code == 1
    assert out.splitlines() == [
        "「图片/没有.jpg」找不到这张图，不认",
        f"「{tmp_path / 'outside.jpg'}」不在工作目录里，不认",
        "「../outside.jpg」不在工作目录里，不认",
        "「图片/笔记.jpg」不是图片（认得的是 jpg、png、gif、bmp、webp），不认",
        *(["「图片/link.jpg」不在工作目录里，不认"] if link else []),
        "什么都没认：把上面几张改对（路径照 chat 印的、或者 图片/ 里的文件名）或者去掉，再跑一次"]
    assert index.calls() == [] and match_folders(pc) == []
    code, out = run(tool, capsys, "match", *["图片/1.jpg"] * 13)
    assert code == 1 and out.strip() == "一次最多认 12 张图（这次 13 张）：分几次认" and index.calls() == []
    monkeypatch.chdir(tmp_path)
    code, out = run(tool, capsys, "match", str(pc.ws / "图片" / "1.jpg"))
    assert code == 1 and "要在工作目录里跑" in out and "没有「图片」文件夹" in out and index.calls() == []


def test_the_index_missing_failing_or_slow_is_one_line(tool, pc, index, capsys, monkeypatch):
    """No hat_match.py: said, nothing run; the index failing (an exit code, no JSON) or out of time: one line, exit 1,
    the empty folder gone.  The timeout stops the run: the fake would sleep a minute, the run ends long before (the
    margin is wide: under a loaded full suite Python's own start took seconds and a 4.5 s bound once failed)."""
    index.answers(exit=3, stdout="Traceback (most recent call last): …")
    code, out = run(tool, capsys, "match", "图片/1.jpg")
    assert (code, out.strip()) == (1, "看图认款没做成：帽子图库出错（退出码 3）") and match_folders(pc) == []
    index.answers(sleep=60)
    monkeypatch.setattr(tool, "MATCH_TIMEOUT_MAX", 1)
    started = time.monotonic()
    code, out = run(tool, capsys, "match", "图片/1.jpg")
    assert (code, out.strip()) == (1, "看图认款没做成：帽子图库超时了（1 秒）：图多就分几次认") and match_folders(pc) == []
    assert time.monotonic() - started < 30
    (pc.index / "hat_match.py").unlink()
    code, out = run(tool, capsys, "match", "图片/1.jpg")
    assert code == 1 and out.startswith("看图认款没做成：") and "没有帽子图库" in out and "请店主找装电脑的人修好图库" in out
    assert len(out.strip().splitlines()) == 1 and match_folders(pc) == []


def test_match_writes_only_its_folder_in_pictures(tool, pc, index, capsys):
    """Nothing but 图片/认款-<time>/ in the work folder (the index's crops and sheets), nothing in the tool's home but
    its own folder and the lock; the bot's database untouched; the folder is written down for its 7 days."""
    index.answers(match={"1.jpg": {"hats": SURE, "sheet": True, "cells": [{"hats": SURE}]}})
    before_ws = {p for p in pc.ws.rglob("*")}
    before_db = hashlib.sha256(pc.db.read_bytes()).hexdigest()
    assert run(tool, capsys, "match", "图片/1.jpg")[0] == 0
    (folder,) = match_folders(pc)
    new = {p.relative_to(pc.ws).as_posix() for p in pc.ws.rglob("*")} - {p.relative_to(pc.ws).as_posix()
                                                                           for p in before_ws}
    assert new == {f"图片/{folder.name}", f"图片/{folder.name}/match-0.jpg", f"图片/{folder.name}/cell-0-1.png"}
    assert hashlib.sha256(pc.db.read_bytes()).hexdigest() == before_db
    written = sorted(str(p.relative_to(pc.home)) for p in pc.home.rglob("*") if p.is_file())
    assert all(w.startswith("assistant") or w in ("config.json", "assistant.json", os.path.join("platform", "cli.lock"),
                                                    os.path.join("platform", "cli-jst.lock"))
               for w in written), written
    made = json.loads((pc.home / "assistant" / "chatpics.json").read_text(encoding="utf-8"))
    assert str(folder.resolve()) in made


# ── cut ────────────────────────────────────────────────────────────────────────────────────────────────────────────

QUARTERS = {(1, 1): (230, 20, 20), (1, 2): (20, 200, 20), (2, 1): (20, 20, 230), (2, 2): (240, 220, 20)}


def screenshot(pc, name="图片/截图.png", size=(400, 300)) -> Path:
    """A picture of four coloured quarters (red | green over blue | yellow)."""
    width, height = size
    image = PIL.new("RGB", size)
    for (row, col), colour in QUARTERS.items():
        image.paste(colour, ((col - 1) * width // 2, (row - 1) * height // 2, col * width // 2, row * height // 2))
    path = pc.ws / name
    path.parent.mkdir(parents=True, exist_ok=True)
    image.save(path)
    return path


def colour_of(path: Path) -> tuple:
    with PIL.open(path) as image:
        return image.convert("RGB").getpixel((image.width // 2, image.height // 2))


def near(a, b) -> bool:
    return all(abs(x - y) <= 30 for x, y in zip(a, b))


@needs_pillow
def test_cut_splits_the_box_into_its_grid_beside_the_picture(tool, pc, capsys):
    """cut <图> 0,0,1,1 --grid 2x2: four pieces <原名>-切-1..4.jpg beside it, in reading order, each its place and size
    and the colour of its quarter; one box without a grid is 「整个框」; the picture itself never written."""
    path = screenshot(pc)
    before = hashlib.sha256(path.read_bytes()).hexdigest()
    code, out = run(tool, capsys, "cut", "图片/截图.png", "0,0,1,1", "--grid", "2x2")
    assert code == 0, out
    assert out.splitlines() == [
        "切好了：图片/截图.png（400×300 像素）左 0、上 0、右 1、下 1 这一块，分成 2 列 2 行，4 张：",
        "  图片/截图-切-1.jpg：第 1 行第 1 列（200×150 像素）",
        "  图片/截图-切-2.jpg：第 1 行第 2 列（200×150 像素）",
        "  图片/截图-切-3.jpg：第 2 行第 1 列（200×150 像素）",
        "  图片/截图-切-4.jpg：第 2 行第 2 列（200×150 像素）",
        "（先看一眼切出来的图，切歪了就改数字再切；对了再 match 这几张认款，每一张配它自己的编码出 sheet）"]
    for n, place in enumerate(((1, 1), (1, 2), (2, 1), (2, 2)), 1):
        piece = pc.ws / "图片" / f"截图-切-{n}.jpg"
        with PIL.open(piece) as image:
            assert image.size == (200, 150) and image.format == "JPEG"
        assert near(colour_of(piece), QUARTERS[place]), (n, colour_of(piece))
    code, out = run(tool, capsys, "cut", "图片/截图.png", "0.5,0,1,0.5")
    assert code == 0 and "  图片/截图-切-1.jpg：整个框（200×150 像素）" in out.splitlines()
    assert near(colour_of(pc.ws / "图片" / "截图-切-1.jpg"), QUARTERS[(1, 2)])
    # (the rerun's one piece overwrote its own first one, the earlier cut's other three are gone, the picture is as it was)
    assert sorted(p.name for p in (pc.ws / "图片").iterdir() if "切" in p.name) == ["截图-切-1.jpg"]
    assert hashlib.sha256(path.read_bytes()).hexdigest() == before
    code, out = run(tool, capsys, "cut", "图片/截图.png", "0.1,0,0.15,1")       # (exactly 5 %: taken)
    assert code == 0 and "  图片/截图-切-1.jpg：整个框（20×300 像素）" in out.splitlines()


@needs_pillow
def test_cut_uneven_boxes_and_grids_cover_the_box(tool, pc, capsys):
    """A box that does not divide evenly: the pieces share it out to the pixel (3 columns of a 301-pixel box)."""
    screenshot(pc, "图片/宽.png", size=(301, 200))
    code, out = run(tool, capsys, "cut", "图片/宽.png", "0,0,1,1", "--grid", "3x1")
    assert code == 0, out
    sizes = [PIL.open(pc.ws / "图片" / f"宽-切-{n}.jpg").size for n in (1, 2, 3)]
    assert sum(w for w, _ in sizes) == 301 and {h for _, h in sizes} == {200} and max(w for w, _ in sizes) - min(
        w for w, _ in sizes) <= 1


@needs_pillow
@pytest.mark.parametrize("box, said", [
    ("0,0,1", "要写成 左,上,右,下 四个 0 到 1 的数"), ("a,b,c,d", "要写成 左,上,右,下"), ("nan,0,1,1", "要写成"),
    ("0.5,0,0.4,1", "要 0 ≤ 左 < 右 ≤ 1、0 ≤ 上 < 下 ≤ 1"), ("0,0,1.2,1", "要 0 ≤ 左 < 右 ≤ 1"),
    ("0,0.5,1,0.5", "要 0 ≤ 左 < 右 ≤ 1、0 ≤ 上 < 下 ≤ 1"), ("0,0,0.04,1", "框太小了：宽、高都至少要 0.05"),
    ("0,0.2,1,0.24", "框太小了")])
def test_cut_refuses_a_box_that_is_not_one(tool, pc, capsys, box, said):
    screenshot(pc)
    code, out = run(tool, capsys, "cut", "图片/截图.png", box)
    assert code == 1 and said in out and len(out.strip().splitlines()) == 1
    assert not any("切" in p.name for p in (pc.ws / "图片").iterdir())


@needs_pillow
@pytest.mark.parametrize("grid", ["5x1", "0x2", "2by2", "x", "22"])
def test_cut_refuses_a_grid_that_is_not_one(tool, pc, capsys, grid):
    screenshot(pc)
    code, out = run(tool, capsys, "cut", "图片/截图.png", "0,0,1,1", "--grid", grid)
    assert code == 1 and out.strip() == "--grid 要写成 列x行，各 1 到 4（比如 2x2、3x1）"
    assert not any("切" in p.name for p in (pc.ws / "图片").iterdir())


@needs_pillow
def test_cut_refuses_what_is_outside_pictures_not_an_image_or_too_small(tool, pc, capsys, tmp_path):
    """Only pictures in the work folder's 图片/ (not the work folder's other files, not elsewhere), only images; pieces
    of at least 20 pixels each way; nothing written for any of these."""
    screenshot(pc, "外面.png")
    screenshot(pc, "../别处.png")
    picture(pc, "图片/笔记.jpg", b"just some words")
    screenshot(pc, "图片/小.png", size=(60, 60))
    for given, said in (("外面.png", "「外面.png」不在工作目录的「图片」文件夹里，不切（只切工作目录 图片/ 里的图）"),
                        (str(tmp_path / "别处.png"), "不在工作目录的「图片」文件夹里，不切"),
                        ("图片/没有.png", "「图片/没有.png」找不到这张图，不切"),
                        ("图片/笔记.jpg", "「图片/笔记.jpg」不是图片（认得的是 jpg、png、gif、bmp、webp），不切")):
        code, out = run(tool, capsys, "cut", given, "0,0,1,1")
        assert code == 1 and said in out and len(out.strip().splitlines()) == 1, (given, out)
    code, out = run(tool, capsys, "cut", "图片/小.png", "0,0,1,1", "--grid", "4x4")
    assert code == 1 and out.strip() == "切出来的每一块太小了（15×15 像素，至少 20）：框大一点或者格子少一点"
    assert not any("切" in p.name for p in pc.ws.rglob("*")) and not any("切" in p.name for p in tmp_path.glob("*"))


@needs_pillow
def test_cut_without_pillow_says_so(tool, pc, capsys, monkeypatch):
    """No Pillow in the Python that runs the tool: one line (what the owner can do), exit 1, nothing written; doctor's
    cut line says it too."""
    screenshot(pc)
    monkeypatch.setitem(sys.modules, "PIL", None)
    code, out = run(tool, capsys, "cut", "图片/截图.png", "0,0,1,1")
    assert (code, out.strip()) == (1, tool.NO_PILLOW)
    assert "没有 Pillow" in out and "另存为" in out
    assert not any("切" in p.name for p in (pc.ws / "图片").iterdir())
    assert "切图（cut）：用不了：跑助手的 Python 没有 Pillow" in run(tool, capsys, "doctor", "--offline")[1]


def test_doctor_says_whether_match_can_run_without_running_it(tool, pc, index, capsys):
    """doctor's hat index line names match too, from hat_match.py being there (nothing is run)."""
    out = run(tool, capsys, "doctor", "--offline")[1]
    assert f"帽子图库（对图单 sheet、看图认款 match）：能用（{pc.index}）" in out
    (pc.index / "hat_match.py").unlink()
    out = run(tool, capsys, "doctor", "--offline")[1]
    line = next(l for l in out.splitlines() if l.startswith("帽子图库"))
    assert "没有帽子图库" in line and line.endswith("：sheet、match 都用不了")
    assert index.calls() == []


def test_the_pictures_of_match_and_the_pieces_of_chat_pictures_go_after_seven_days(tool, pc, capsys):
    """prune: a 认款-<time> folder written down 8 days ago loses the index's files (and their pieces) and goes; a chat
    read's folder loses its NN.jpg and their pieces NN-切-N.jpg; a file of anyone else's keeps its folder; a picture the
    owner saved in 图片/ and its pieces stay."""
    pics = pc.ws / "图片"
    matched = pics / "认款-20261120-101010"
    chat = pics / "0a1b2c3d4e5f-20261120-101010"
    kept = pics / "认款-20261121-101010"
    for folder, names in ((matched, ("match-0.jpg", "cell-0-1.png", "cell-0-1-切-1.jpg")),
                          (chat, ("01.jpg", "01-切-1.jpg", "01-切-12.jpg")),
                          (kept, ("match-0.jpg", "她的笔记.txt"))):
        folder.mkdir()
        for name in names:
            (folder / name).write_bytes(b"x")
        tool.note_pictures(folder)
    picture(pc, "图片/1-切-1.jpg")
    made_file = pc.home / "assistant" / "chatpics.json"
    made = json.loads(made_file.read_text(encoding="utf-8"))
    made = {k: time.time() - 8 * 86400 for k in made}
    made_file.write_text(json.dumps(made), encoding="utf-8")
    run(tool, capsys, "products", CODE_A)
    assert not matched.exists() and not chat.exists()
    assert kept.exists() and sorted(p.name for p in kept.iterdir()) == ["她的笔记.txt"]
    assert (pics / "1.jpg").exists() and (pics / "1-切-1.jpg").exists()


# ── the work folder kit ────────────────────────────────────────────────────────────────────────────────────────────

NEW_ALLOW = [f"{shell}({TOOL_CMD} {command} *)" for shell in ("Bash", "PowerShell") for command in ("match", "cut")]


def test_the_settings_and_the_hook_let_match_and_cut_run():
    """settings.json: the four allow lines next to sheet's (both shells); the hook leaves them to the settings; joined
    to another command, with --yes, or another script: denied or asked as every other command."""
    data = json.loads(SETTINGS.read_text(encoding="utf-8"))
    allow = data["permissions"]["allow"]
    assert set(NEW_ALLOW) <= set(allow)
    for shell in ("Bash", "PowerShell"):
        sheet = allow.index(f"{shell}({TOOL_CMD} sheet *)")
        assert allow[sheet + 1:sheet + 3] == [f"{shell}({TOOL_CMD} match *)", f"{shell}({TOOL_CMD} cut *)"]
    hook = _hook()
    hook.TOOL = Path("C:/webot-win-worker/tools/assistant/assist.py")
    for command in ("match 图片/1.jpg 图片/0a1b2c3d4e5f-20261202-101010/02.jpg", "match 图片/截图-切-1.jpg --json",
                    "cut 图片/截图.jpg 0,0.1,1,0.6", "cut 图片/截图.jpg 0.05,0.2,0.95,0.55 --grid 3x1"):
        assert hook.decide("Bash", f"{TOOL_CMD} {command}") == (None, ""), command
        for shell in ("Bash", "PowerShell"):
            assert _decision(f"{TOOL_CMD} {command}", shell) == "allow", (shell, command)
    for bad in (f"{TOOL_CMD} match 图片/1.jpg && dir", f"{TOOL_CMD} cut 图片/1.jpg 0,0,1,1; python x.py",
                "python -X utf8 寄样单/assist.py match 图片/1.jpg"):
        assert hook.decide("Bash", bad)[0] == "deny", bad
        assert _decision(bad, "Bash") != "allow", bad
    asked = f"{TOOL_CMD} cut 图片/1.jpg 0,0,1,1 --yes"
    assert hook.decide("Bash", asked)[0] == "ask" and _decision(asked, "Bash") == "ask"


def test_the_kit_says_candidates_come_from_the_picture():
    """CLAUDE.md: 5.2 by the picture (read, look, cut, match, sheet, the owner looks), a title or name never chooses a
    code (products only to cross-check after the picture, a disagreement goes to the owner), 「店主说了编码，直接用」 kept;
    the commands listed in section 4 with their notes; rules/对图.md: match first, names only cross-check, screenshots
    cut, the owner's own saving only as the fallback; 说明.md tells the owner; 安装.md's section has the four lines of
    settings.json."""
    text = (KIT / "CLAUDE.md").read_text(encoding="utf-8")
    steps = text[text.index("### 5.2"):text.index("### 5.3")]
    order = [steps.index(word) for word in ("chat <ref>", "自己先看每一张图", "`cut`", "`match`", "sheet 图片/", "店主说「对」")]
    assert order == sorted(order)
    assert "从不拿标题、名字来定编码" in steps and "店主说了编码，直接用" in steps
    assert "`products <标题里的字>` 只在图已经给了候选以后拿来**核对**" in steps and "请他定" in steps
    assert "红圈" in steps and "请店主每一格单独存一张" not in steps
    commands = text[text.index("## 4."):text.index("## 5.")]
    assert f"{TOOL_CMD} match 图片/" in commands and f"{TOOL_CMD} cut 图片/" in commands and "--grid" in commands
    assert "- `match`：看图认款" in commands and "- `cut`：把 `图片/` 里一张图的一块切下来" in commands
    rules = (KIT / "rules" / "对图.md").read_text(encoding="utf-8")
    assert "**候选编码先按图认：`match`。**" in rules and "只拿来核对" in rules and "用 `cut` 一格切成一张" in rules
    assert "请店主把每一格单独存一张图，每一格配它自己的编码" not in rules and "再请店主把那一格单独存一张图" in rules
    assert "**每一顶都按图对，绝不按名字。**" in rules and "从不让达人重拍" in rules     # (the rest kept)
    assert "按图本身认帽子" in (KIT / "说明.md").read_text(encoding="utf-8")
    install = (KIT / "安装.md").read_text(encoding="utf-8")
    section = install[install.index("### 已经装过的电脑：加上看图认款"):]
    section = section[:section.find("\n### ", 1)] if "\n### " in section else section   # (up to the next update's section)
    lines = re.findall(r'^\s*"((?:Bash|PowerShell)\(.*\))",$', section, re.M)
    assert lines == NEW_ALLOW
    assert "rules\\对图.md" in section and "帽子图库（对图单 sheet、看图认款 match）：能用" in section
    assert "切图（cut）：能用" in install[install.index("## 5. 跑一次 doctor"):install.index("## 6.")]
    readme = (ROOT / "tools" / "assistant" / "README.md").read_text(encoding="utf-8")
    assert "| `match 图 … [--json]` |" in readme and "| `cut 图 左,上,右,下 [--grid 列x行]` |" in readme
