"""Review N2: one small hostile or sloppy .xlsx / .pptx must not hang the single-threaded agent or eat gigabytes.

Two layers.  (a) Bounds judged before any office library touches the file (``office.check_package``: the zip's directory and a
streamed look at the sheet tags, standard library only): the package unpacks to at most 120 MB, one worksheet's XML is at most
30 MB, a sheet's ``<dimension>`` and (summed) its ``<mergeCell>``s cover at most 2,000,000 cells each, a deck has at most 300
slides and a slide's XML at most 10 MB; over a bound: one plain sentence, nothing parsed.  (b) Reading and filling run in a CHILD
process (``office_run`` / ``office_worker``) with a wall-clock limit (30 s a read, 60 s a fill) and are killed with what they
started when it is over; the parent never imports openpyxl / python-pptx; ``iter_rows`` is given ``max_col`` (80 columns) and a
read shows 500 rows at most.  Every file here is invented; nothing is written outside ``tmp_path``.
"""

import json
import os
import subprocess
import sys
import time
import zipfile
from pathlib import Path

import pytest

from src.agent import office, office_run
from src.agent import settings as agent_settings
from src.agent import tools as agent_tools
from src.agent.base import Ctx

from agent_office_support import HEADER_ROW, hostile_xlsx, make_form, package_parts, sheet_xml, write_parts
from test_agent_reads import make_settings

ROOT = Path(__file__).resolve().parents[1]


def needs_libraries():
    pytest.importorskip("openpyxl")
    pytest.importorskip("pptx")
    pytest.importorskip("PIL")


# ── (a) the bounds ───────────────────────────────────────────────────────────────────────────────────────────────

def test_a_merge_of_more_than_two_million_cells_is_refused_before_anything_is_parsed(tmp_path):
    needs_libraries()
    bomb = hostile_xlsx(tmp_path / "合并.xlsx", sheet_xml(after='<mergeCells count="1"><mergeCell ref="A2:Z100000"/></mergeCells>'))
    assert bomb.stat().st_size < 10_000
    with pytest.raises(office.OfficeError, match="合并的格子太多（合起来 2599974 个），我不读：请店主看一下"):
        office.check_package(bomb, ".xlsx")
    for call in (lambda: office_run.xlsx_text(bomb), lambda: office_run.fill_xlsx(bomb, tmp_path / "o", "x", "表", [{"cell": "A9", "value": "x"}])):
        with pytest.raises(office.OfficeError, match="合并的格子太多"):
            call()
    assert not (tmp_path / "o").exists()


def test_many_merges_are_summed_and_the_edge_is_in_and_one_over_is_out(tmp_path):
    ok = hostile_xlsx(tmp_path / "刚好.xlsx", sheet_xml(after='<mergeCells count="2"><mergeCell ref="A1:A1000000"/><mergeCell ref="B1:B1000000"/></mergeCells>'))
    office.check_package(ok, ".xlsx")                                           # (2,000,000: still read)
    over = hostile_xlsx(tmp_path / "多一个.xlsx", sheet_xml(after='<mergeCells count="3"><mergeCell ref="A1:A1000000"/><mergeCell ref="B1:B1000000"/><mergeCell ref="C1:D1"/></mergeCells>'))
    with pytest.raises(office.OfficeError, match="合并的格子太多"):
        office.check_package(over, ".xlsx")
    spread = hostile_xlsx(tmp_path / "三份.xlsx", sheet_xml(after="<mergeCells>" + "".join(
        f'<mergeCell ref="A{i}:Z{i + 30000}"/>' for i in (1, 40000, 80000)) + "</mergeCells>"))        # (each 780,000: 2.3 million together)
    with pytest.raises(office.OfficeError, match="合并的格子太多"):
        office.check_package(spread, ".xlsx")


def test_a_dimension_of_a_whole_sheet_is_refused(tmp_path):
    big = hostile_xlsx(tmp_path / "全表.xlsx", sheet_xml(dimension='<dimension ref="A1:XFD1048576"/>'))
    with pytest.raises(office.OfficeError, match="太大（有一张表标着 17179869184 个格子的范围），我不读：请店主看一下"):
        office.check_package(big, ".xlsx")
    office.check_package(hostile_xlsx(tmp_path / "一般.xlsx", sheet_xml(dimension='<dimension ref="A1:Z5000"/>')), ".xlsx")


def test_a_tag_cut_by_the_end_of_a_piece_is_still_counted_and_a_padded_or_unclosed_tag_is_refused(tmp_path):
    """The count is made over pieces of 1 MB; a hostile file puts its merge exactly across a boundary, padded."""
    pad = " " * (office._CHUNK - len(sheet_xml().split("<sheetData>")[0]) - 700)
    cut = hostile_xlsx(tmp_path / "跨界.xlsx", sheet_xml(rows=pad, after='<mergeCells count="1"><mergeCell ' + 'x="' + "y" * 500 + '" ref="A1:Z100000"/></mergeCells>'))
    assert cut.stat().st_size < 50_000
    with pytest.raises(office.OfficeError, match="合并的格子太多"):
        office.check_package(cut, ".xlsx")
    padded = hostile_xlsx(tmp_path / "加长.xlsx", sheet_xml(after='<mergeCells><mergeCell ' + 'x="' + "y" * 5000 + '" ref="A1:Z100000"/></mergeCells>'))
    with pytest.raises(office.OfficeError, match="格式不对"):
        office.check_package(padded, ".xlsx")


def test_a_worksheet_over_30_mb_and_a_package_over_120_mb_are_refused_by_their_declared_sizes(tmp_path):
    big_sheet = hostile_xlsx(tmp_path / "大表.xlsx", sheet_xml(rows=" " * (31 * 1024 * 1024)))
    assert big_sheet.stat().st_size < 200_000
    with pytest.raises(office.OfficeError, match="太大（有一张表的数据超过 30 MB），我不读"):
        office.check_package(big_sheet, ".xlsx")
    big_package = hostile_xlsx(tmp_path / "大包.xlsx", sheet_xml(), extra={"xl/media/big.bin": b"\0" * (121 * 1024 * 1024)})
    assert big_package.stat().st_size < 400_000
    with pytest.raises(office.OfficeError, match="太大（解开以后超过 120 MB），我不读"):
        office.check_package(big_package, ".xlsx")
    office.check_package(hostile_xlsx(tmp_path / "三十.xlsx", sheet_xml(rows=" " * (29 * 1024 * 1024))), ".xlsx")


def test_a_deck_of_more_than_300_slides_or_with_a_slide_of_more_than_10_mb_is_refused(tmp_path):
    needs_libraries()
    from agent_office_support import make_deck
    base = make_deck(tmp_path / "底.pptx")
    parts = package_parts(base)
    many = dict(parts)
    for n in range(4, 305):
        many[f"ppt/slides/slide{n}.xml"] = b"<p:sld/>"
    write_parts(many, tmp_path / "多页.pptx")
    with pytest.raises(office.OfficeError, match="太大（304 页，超过 300 页），我不读"):
        office.check_package(tmp_path / "多页.pptx", ".pptx")
    heavy = dict(parts)
    heavy["ppt/slides/slide2.xml"] = parts["ppt/slides/slide2.xml"] + b" " * (11 * 1024 * 1024)
    write_parts(heavy, tmp_path / "大页.pptx")
    with pytest.raises(office.OfficeError, match="太大（有一页的内容超过 10 MB），我不读"):
        office.check_package(tmp_path / "大页.pptx", ".pptx")
    office.check_package(base, ".pptx")


def test_a_file_that_is_no_zip_is_one_sentence_and_the_old_checks_hold(tmp_path):
    (tmp_path / "坏.xlsx").write_bytes(b"not a zip")
    with pytest.raises(office.OfficeError, match="打不开"):
        office.check_package(tmp_path / "坏.xlsx", ".xlsx")
    with pytest.raises(office.OfficeError, match="只能处理 .xlsx"):
        office.check_package(tmp_path / "x.csv", ".xlsx")


# ── what one read shows ──────────────────────────────────────────────────────────────────────────────────────────

def test_a_sheet_with_one_cell_in_the_last_column_shows_80_columns_and_says_so(tmp_path):
    """Review N2 (p_wide.py): ``iter_rows`` without ``max_col`` made 16384 cells a row (1.6 GB for 400 rows)."""
    needs_libraries()
    rows = HEADER_ROW + ('<row r="1048576"><c r="XFD1048576" t="inlineStr"><is><t>x</t></is></c></row>')
    wide = hostile_xlsx(tmp_path / "宽.xlsx", sheet_xml(rows=rows))
    started = time.time()
    text = office.xlsx_text(wide, rows="1-400")
    assert time.time() - started < 10
    assert "这张表有 16384 列，这里只读前 80 列" in text and "A1=品名" in text and "读到的行（1-400" in text
    assert text.count("\n") < 1000 and len(text) < 20_000


def test_a_read_shows_500_rows_at_most_and_says_where_to_go_on(tmp_path):
    needs_libraries()
    import openpyxl
    wb = openpyxl.Workbook()
    ws = wb.active
    ws.title = "长"
    ws.append(["品名", "价格", "备注"])
    for n in range(2, 800):
        ws.append([f"款{n}", n, "x"])
    wb.save(str(tmp_path / "长.xlsx"))
    text = office.xlsx_text(tmp_path / "长.xlsx", rows="1-700", max_cells=2000)
    body = [line for line in text.splitlines() if line.startswith("A")]
    assert len(body) == 500 and "一次最多读 500 行，到这里停了：接着读从第 501 行起，rows 写 501-531" in text
    assert "A500=款500" in text and "A501=" not in text
    more = office.xlsx_text(tmp_path / "长.xlsx", rows="501-700", max_cells=2000)
    assert "A501=款501" in more and "A700=款700" in more and "一次最多读" not in more


def test_a_slide_with_20000_shapes_or_a_300_by_300_table_shows_a_part_and_says_so(tmp_path):
    needs_libraries()
    from pptx import Presentation
    from pptx.util import Cm
    from src.agent import office_pptx
    prs = Presentation()
    slide = prs.slides.add_slide(prs.slide_layouts[6])
    table = slide.shapes.add_table(100, 40, Cm(1), Cm(1), Cm(20), Cm(10))
    for n in range(400):
        slide.shapes.add_textbox(Cm(1), Cm(1), Cm(1), Cm(1)).text_frame.text = f"t{n}"
    prs.save(str(tmp_path / "大.pptx"))
    text = office_pptx.pptx_text(tmp_path / "大.pptx")
    assert "表格太大，只列了前 60 行" in text and "只列了前 30 列" in text and "这一页的形状太多，只列了前 300 个" in text
    assert table is not None and len(text) < 100_000


# ── (b) the child process ────────────────────────────────────────────────────────────────────────────────────────

def test_the_parent_never_imports_an_office_library_it_starts_a_child_that_does(tmp_path):
    needs_libraries()
    make_form(tmp_path / "表.xlsx")
    code = ("import sys\n"
            "sys.path.insert(0, %r)\n"
            "from src.agent import office_run, tools\n"
            "from src.agent import office, office_pptx\n"
            "text = office_run.xlsx_text(__import__('pathlib').Path(%r))\n"
            "bad = [m for m in ('openpyxl', 'pptx', 'PIL', 'lxml', 'defusedxml') if m in sys.modules]\n"
            "print('TEXT', '表头：第 3 行' in text, 'IMPORTED', bad)\n" % (str(ROOT), str(tmp_path / "表.xlsx")))
    done = subprocess.run([sys.executable, "-X", "utf8", "-I", "-c", code], capture_output=True, text=True, cwd=str(tmp_path), timeout=120)
    assert done.returncode == 0, done.stderr
    assert done.stdout.strip().endswith("TEXT True IMPORTED []"), done.stdout


def test_the_child_has_a_short_environment_and_the_command_is_isolated_utf8_with_no_checkout_folder_on_its_path(monkeypatch):
    monkeypatch.setenv("AGENT_TEST_SECRET_KEY", "sk-not-for-the-child")
    environment = office_run._env()
    assert "AGENT_TEST_SECRET_KEY" not in environment and "PATH" in environment and set(environment) <= {k for k in os.environ}
    command = office_run.argv()
    assert command[1:4] == ["-X", "utf8", "-I"] and command[4] == "-c" and command[-1] == str(ROOT)
    assert "sys.path.insert" not in command[5] and command[5].count("sys.path") == 1       # (only the user site is put on the path, last:
    assert "office_worker.main()" in command[5]                                            #  src / src.agent are made packages by their folders)


@pytest.mark.skipif(not os.path.exists("/usr/bin/python3"), reason="no system python")
def test_the_child_of_a_system_python_still_finds_a_package_installed_with_pip_user(tmp_path):
    """``-I`` hides the user site: where ``pip install --user`` puts openpyxl on a computer without the right to install for
    everybody.  The boot string puts that one folder back (last), so the child does not say 「还没装」 about an installed package."""
    home = tmp_path / "home"
    home.mkdir()
    env = {**{k: v for k, v in os.environ.items() if k in ("PATH", "LANG")}, "HOME": str(home), "USERPROFILE": str(home), "APPDATA": str(home)}
    probe = subprocess.run(["/usr/bin/python3", "-c", "import site; print(site.getusersitepackages())"], capture_output=True, text=True, env=env, timeout=60)
    user_site = Path(probe.stdout.strip())
    user_site.mkdir(parents=True)
    (user_site / "only_in_the_user_site.py").write_text("VALUE = 41 + 1\n", encoding="utf-8")
    code = office_run.BOOT.replace("office_worker.main()", "print(__import__('only_in_the_user_site').VALUE)").replace(
        "from src.agent import office_worker;", "")
    done = subprocess.run(["/usr/bin/python3", "-X", "utf8", "-I", "-c", code, str(ROOT)], capture_output=True, text=True, env=env, timeout=60, cwd=str(tmp_path))
    assert done.returncode == 0 and done.stdout.strip() == "42", done.stderr
    without = subprocess.run(["/usr/bin/python3", "-X", "utf8", "-I", "-c", "import only_in_the_user_site"], capture_output=True, text=True, env=env, timeout=60)
    assert without.returncode != 0                                                   # (plain -I really does not see it)


def test_the_child_runs_in_the_temp_folder_and_the_isolated_flags_hold_for_the_real_command(tmp_path, monkeypatch):
    """What the real command is made of, run with a worker body that reports instead of reading a file."""
    code = ("import os, sys, json; print(json.dumps({'ok': True, 'result': {'text': json.dumps({'flags': [sys.flags.isolated, sys.flags.utf8_mode], "
            "'cwd': os.getcwd(), 'src': 'src' in sys.modules}) }}))")
    real = office_run.argv()
    monkeypatch.setattr(office_run, "argv", lambda: real[:5] + [code])
    seen = json.loads(office_run.call({"op": "xlsx_text"}, 20)["text"])
    assert seen["flags"] == [1, 1] and Path(seen["cwd"]).resolve() == Path(__import__("tempfile").gettempdir()).resolve()


def test_a_child_that_hangs_is_killed_with_what_it_started_and_the_sentence_says_so(tmp_path, monkeypatch):
    if os.name == "nt":
        pytest.skip("the process group is POSIX; the Windows tree kill is oscompat's own (tested there)")
    pidfile = tmp_path / "孙.pid"
    code = ("import os, subprocess, sys, time\n"
            "kid = subprocess.Popen([sys.executable, '-c', 'import os, sys, time; open(sys.argv[1], \"w\").write(str(os.getpid())); time.sleep(120)', %r])\n"
            "while not os.path.exists(%r) or not open(%r).read():\n"
            "    time.sleep(0.05)\n"
            "time.sleep(120)\n" % (str(pidfile), str(pidfile), str(pidfile)))
    monkeypatch.setattr(office_run, "argv", lambda: [sys.executable, "-c", code])
    started = time.time()
    with pytest.raises(office.OfficeError) as e:
        office_run.call({"op": "xlsx_text"}, 3)
    assert str(e.value) == office.TOO_LONG and "用了太久，停掉了" in str(e.value)
    assert time.time() - started < 20
    grandchild = int(pidfile.read_text())
    for _ in range(50):
        try:
            os.kill(grandchild, 0)
        except OSError:
            break
        time.sleep(0.1)
    else:
        os.kill(grandchild, 9)
        pytest.fail("the grandchild of the child was left running")


def test_a_child_that_dies_or_answers_nonsense_is_one_sentence_without_a_trace(monkeypatch):
    for code, words in (("import sys; sys.exit(3)", "退出码 3"), ("print('not json')", "没有答出来"), ("print('[1, 2]')", "没有答出来"),
                        ("import sys; sys.stderr.write('Traceback /secret/path'); sys.exit(1)", "退出码 1")):
        monkeypatch.setattr(office_run, "argv", lambda code=code: [sys.executable, "-c", code])
        with pytest.raises(office.OfficeError) as e:
            office_run.call({"op": "xlsx_text"}, 20)
        assert words in str(e.value) and "secret" not in str(e.value) and "Traceback" not in str(e.value)


def test_the_tools_answer_the_time_limit_as_one_plain_sentence_and_make_no_file(tmp_path, monkeypatch):
    settings = make_settings(tmp_path)
    agent_settings.prepare(settings)
    registry, ctx = agent_tools.all_tools(settings), Ctx(settings=settings, session="s-limit", workspace=settings.workspace)
    (settings.workspace / "文件").mkdir()
    hostile_xlsx(settings.workspace / "文件" / "表.xlsx", sheet_xml())
    monkeypatch.setattr(office_run, "argv", lambda: [sys.executable, "-c", "import time; time.sleep(60)"])
    monkeypatch.setattr(office_run, "READ_SEC", 1.5)
    monkeypatch.setattr(office_run, "FILL_SEC", 1.5)
    read = registry.call(ctx, "xlsx_read", {"path": "文件/表.xlsx"})
    fill = registry.call(ctx, "xlsx_fill", {"path": "文件/表.xlsx", "sheet": "表", "out_name": "x", "cells": [{"cell": "A9", "value": "x"}]})
    for got in (read, fill):
        assert got.error and "读这个文件用了太久，停掉了" in got.text and "Traceback" not in got.text
    assert not list((settings.workspace / "outbox").iterdir())


def test_the_limits_of_a_read_and_a_fill_are_30_and_60_seconds():
    assert (office_run.READ_SEC, office_run.FILL_SEC) == (30.0, 60.0)
