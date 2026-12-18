"""src/agent/office.py and the file tools WITHOUT the libraries: openpyxl, python-pptx and Pillow are not part of the agent's
standard-library-only promise and may be missing on the production PC.  A tool that needs one answers ONE plain sentence naming
the package and the command to install it; the rest of the agent (the registry, every other tool) never knows.  Also the pure
helpers of office.py (no library needed) and a Python 3.9 smoke (the system Python has none of the three).  Needs nothing.
"""

import json
import os
import subprocess
import sys
import zipfile
from pathlib import Path

import pytest

from src.agent import office, office_run
from src.agent import settings as agent_settings
from src.agent import tools as agent_tools
from src.agent.base import Ctx

from test_agent_reads import make_settings

from portable_fs import FILE_MODE

ROOT = Path(__file__).resolve().parents[1]
INSTALL = 'python -m pip install openpyxl python-pptx pillow defusedxml "lxml>=5"'
NAMES = ("chat_file", "xlsx_read", "xlsx_fill", "pptx_read", "pptx_fill", "handcard_make")


def dummy_package(path):
    with zipfile.ZipFile(path, "w") as z:
        z.writestr("[Content_Types].xml", "<Types/>")
    return path


@pytest.fixture
def world(tmp_path):
    settings = make_settings(tmp_path)
    agent_settings.prepare(settings)
    dummy_package(settings.workspace / "表.xlsx")
    dummy_package(settings.workspace / "卡.pptx")
    return settings, Ctx(settings=settings, session="s-missing", workspace=settings.workspace)


def block(monkeypatch, *names):
    """The libraries are used only in the child process of the office tools (``office_run``): the child's command gets a first line
    that makes ``import <name>`` fail there, the way a computer without the package would."""
    real = office_run.argv()
    first = "import sys\n" + "".join(f"sys.modules[{name!r}] = None\n" for name in names)
    monkeypatch.setattr(office_run, "argv", lambda: real[:5] + [first + real[5]] + real[6:])


def test_the_registry_registers_every_tool_with_the_three_libraries_absent_and_each_says_one_sentence(world, monkeypatch):
    settings, ctx = world
    block(monkeypatch, "openpyxl", "pptx", "PIL")
    registry = agent_tools.all_tools(settings)
    assert set(NAMES) <= set(registry.names()) and "playbook_read" in registry.names() and "propose_wechat_send" in registry.names()
    calls = [("xlsx_read", {"path": "表.xlsx"}),
             ("xlsx_fill", {"path": "表.xlsx", "sheet": "S", "out_name": "x", "cells": [{"cell": "A1", "value": "x"}]}),
             ("pptx_read", {"path": "卡.pptx"}), ("pptx_fill", {"path": "卡.pptx", "out_name": "x", "fills": [{"shape": "s1#1", "text": "x"}]})]
    for name, args in calls:
        got = registry.call(ctx, name, args)
        assert got.error and INSTALL in got.text and "别的工具不受影响" in got.text and not got.untrusted, name
        assert len(got.text.splitlines()) == 1
    assert not (settings.workspace / "outbox").exists() or not list((settings.workspace / "outbox").iterdir())
    assert not registry.call(ctx, "playbook_list", {}).error and not registry.call(ctx, "list_files", {}).error      # (the rest is unaffected)


@pytest.mark.parametrize("blocked, tool, args, package", [
    ("openpyxl", "xlsx_read", {"path": "表.xlsx"}, "openpyxl"),
    ("pptx", "pptx_read", {"path": "卡.pptx"}, "python-pptx"),
    ("openpyxl", "xlsx_fill", {"path": "表.xlsx", "sheet": "S", "out_name": "x", "cells": [{"cell": "A1", "value": "x"}]}, "openpyxl"),
    ("pptx", "pptx_fill", {"path": "卡.pptx", "out_name": "x", "fills": [{"shape": "s1#1", "text": "x"}]}, "python-pptx"),
])
def test_the_sentence_names_the_package_that_is_missing(world, monkeypatch, blocked, tool, args, package):
    settings, ctx = world
    block(monkeypatch, blocked)
    got = agent_tools.all_tools(settings).call(ctx, tool, args)
    assert got.error and f"还没装 {package}" in got.text and INSTALL in got.text


def test_pillow_missing_is_named_when_the_other_library_is_there(world, monkeypatch):
    pytest.importorskip("openpyxl")
    pytest.importorskip("pptx")
    settings, ctx = world
    block(monkeypatch, "PIL")
    registry = agent_tools.all_tools(settings)
    assert "还没装 pillow" in registry.call(ctx, "xlsx_fill", {"path": "表.xlsx", "sheet": "S", "out_name": "x", "cells": [{"cell": "A1", "value": "x"}]}).text
    assert "还没装 pillow" in registry.call(ctx, "pptx_fill", {"path": "卡.pptx", "out_name": "x", "fills": [{"shape": "s1#1", "text": "x"}]}).text


def test_a_fresh_process_with_the_libraries_blocked_still_imports_and_registers_every_tool(tmp_path):
    home = tmp_path / "home"
    home.mkdir()
    (home / "config.json").write_text("{}", encoding="utf-8")
    code = ("import json, sys\n"
            "for n in ('openpyxl', 'pptx', 'PIL'): sys.modules[n] = None\n"
            "sys.path.insert(0, %r)\n"
            "from src.agent import settings, tools\n"
            "from src.agent.tools import office_tools, handcard_tools\n"
            "print(json.dumps(tools.all_tools(settings.load()).names()))\n" % str(ROOT))
    done = subprocess.run([sys.executable, "-X", "utf8", "-c", code], capture_output=True, text=True, cwd=str(tmp_path),
                          env={**os.environ, "CLAUDE_RELAY_HOME": str(home)}, timeout=120)
    assert done.returncode == 0, done.stderr
    assert set(NAMES) <= set(json.loads(done.stdout.splitlines()[-1]))


@pytest.mark.skipif(not os.path.exists("/usr/bin/python3"), reason="no system python")
def test_python_3_9_imports_the_modules_runs_the_pure_helpers_and_says_what_is_missing(tmp_path):
    """The system Python is the PC's floor (3.9).  With the three libraries blocked (this Mac's system Python happens to have two of
    them): the modules import, the helpers work, the tools answer the missing-library sentence."""
    home = tmp_path / "home39"
    home.mkdir()
    (home / "config.json").write_text(json.dumps({}), encoding="utf-8")
    dummy_package(tmp_path / "表.xlsx")
    code = ("import json, sys\n"
            "for n in ('openpyxl', 'pptx', 'PIL'): sys.modules[n] = None\n"
            "sys.path.insert(0, %r)\n"
            "from src.agent import office, settings, tools\n"
            "from src.agent.base import Ctx\n"
            "from pathlib import Path\n"
            "st = settings.load(); settings.prepare(st)\n"
            "registry = tools.all_tools(st)\n"
            "from src.agent import office_run\n"
            "real = office_run.argv()\n"
            "first = 'import sys\\nfor n in (\"openpyxl\", \"pptx\", \"PIL\"): sys.modules[n] = None\\n'\n"
            "office_run.argv = lambda: real[:5] + [first + real[5]] + real[6:]\n"
            "ctx = Ctx(settings=st, session='s39', workspace=st.workspace)\n"
            "out = {'names': registry.names()}\n"
            "out['helpers'] = [office.clip('a\\nb' * 100, 10), office.col_letter(27), office.col_index('AB'), office.split_cell('d7'),\n"
            "                  office.parse_ranges('3,6-9'), office.plain_number('0.25'), office.plain_number('25%%'),\n"
            "                  office.safe_stem('../../x.xlsx', 'f'), office.clean_filename('a/b\\\\c' + 'n' * 200 + '.XLSX'), office.number_text(2.0)]\n"
            "(st.workspace / 'x.xlsx').write_bytes((Path(%r)).read_bytes())\n"
            "out['read'] = registry.call(ctx, 'xlsx_read', {'path': 'x.xlsx'}).text\n"
            "print(json.dumps(out, ensure_ascii=False))\n" % (str(ROOT), str(tmp_path / "表.xlsx")))
    done = subprocess.run(["/usr/bin/python3", "-X", "utf8", "-c", code], capture_output=True, text=True, cwd=str(tmp_path),
                          env={**os.environ, "CLAUDE_RELAY_HOME": str(home)}, timeout=120)
    assert done.returncode == 0, done.stderr
    out = json.loads(done.stdout.splitlines()[-1])
    assert set(NAMES) <= set(out["names"])
    assert out["helpers"][1:7] == ["AA", 28, [4, 7], [[3, 3], [6, 9]], 0.25, None]
    assert out["helpers"][0].startswith("a⏎b") and out["helpers"][0].endswith("字）") and out["helpers"][7] == "x"
    assert out["helpers"][8].endswith(".xlsx") and len(out["helpers"][8]) <= 80 and "/" not in out["helpers"][8] and out["helpers"][9] == "2"
    assert INSTALL in out["read"] and "还没装 openpyxl" in out["read"]


def system_python_has(*modules):
    if not os.path.exists("/usr/bin/python3"):
        return False
    done = subprocess.run(["/usr/bin/python3", "-c", "import " + ", ".join(modules)], capture_output=True, timeout=60)
    return done.returncode == 0


@pytest.mark.skipif(not system_python_has("openpyxl", "PIL"), reason="the system python 3.9 has no openpyxl / pillow")
def test_python_3_9_reads_and_fills_a_workbook_when_openpyxl_is_there(tmp_path):
    home = tmp_path / "home39"
    home.mkdir()
    (home / "config.json").write_text("{}", encoding="utf-8")
    code = ("import json, sys\n"
            "sys.path.insert(0, %r); sys.path.insert(0, %r)\n"
            "from src.agent import office\n"
            "from pathlib import Path\n"
            "from agent_office_support import make_form, sha\n"
            "form = make_form(Path(%r) / 'f.xlsx'); digest = sha(form)\n"
            "text = office.xlsx_text(form, rows='4-5')\n"
            "done = office.fill_xlsx(form, Path(%r) / 'outbox', '给机构', '上播表', [{'cell': 'A6', 'value': '=1+1'}, {'cell': 'D6', 'value': '0.25', 'number': True},\n"
            "                                                                          {'cell': 'A4', 'value': 'x'}])\n"
            "print(json.dumps({'text': text, 'lines': done['lines'], 'refused': done['refused'], 'same': digest == sha(form)}, ensure_ascii=False))\n"
            % (str(ROOT), str(ROOT / "tests"), str(tmp_path), str(tmp_path)))
    done = subprocess.run(["/usr/bin/python3", "-X", "utf8", "-c", code], capture_output=True, text=True, cwd=str(tmp_path),
                          env={**os.environ, "CLAUDE_RELAY_HOME": str(home)}, timeout=120)
    assert done.returncode == 0, done.stderr
    out = json.loads(done.stdout.splitlines()[-1])
    assert "表头：第 3 行" in out["text"] and out["lines"] == ["A6: (空) → 「=1+1」", "D6: (空) → 0.25"] and out["same"] is True
    assert out["refused"][0].startswith("A4：已经有内容")


# ── the pure helpers ─────────────────────────────────────────────────────────────────────────────────────────────

def test_cell_addresses_and_ranges():
    assert [office.col_letter(n) for n in (1, 26, 27, 52, 703, 16384)] == ["A", "Z", "AA", "AZ", "AAA", "XFD"]
    assert [office.col_index(c) for c in ("a", "Z", "aa", "XFD")] == [1, 26, 27, 16384]
    assert office.split_cell(" d7 ") == (4, 7) and office.split_cell("XFD1048576") == (16384, 1048576)
    for bad in ("", "7", "D", "D0", "D-1", "AAAA1", "XFE1", "A1048577", "A1:B2", "$A$1", None, 5):
        with pytest.raises(office.OfficeError):
            office.split_cell(bad)
    assert office.parse_ranges("") == [] and office.parse_ranges(None) == [] and office.parse_ranges("6") == [(6, 6)]
    assert office.parse_ranges("3，6－9、12") == [(3, 3), (6, 9), (12, 12)] and office.parse_ranges(" 4 - 5 ") == [(4, 5)]
    for bad in ("0", "5-3", "a", "1-", "-3", "1,,", "9999999999"):
        with pytest.raises(office.OfficeError):
            office.parse_ranges(bad)


def test_plain_numbers_text_cutting_and_names():
    assert [office.plain_number(t) for t in ("0.25", "-5", "+3", "10", ".5", " 7 ", "１２")] == [0.25, -5, 3, 10, 0.5, 7, 12]
    assert all(office.plain_number(t) is None for t in ("25%", "1,000", "=1+1", "1e5", "一百", "", "5-3", "∞", "0x10"))
    assert isinstance(office.plain_number("10"), int) and isinstance(office.plain_number("0.5"), float)
    assert office.number_text(2.0) == "2" and office.number_text(0.1 + 0.2) == "0.3" and office.number_text(7) == "7"
    assert office.clip("短") == "短" and office.clip("a\nb\x07c") == "a⏎bc"
    long = office.clip("字" * 130)
    assert long == "字" * 120 + "…（共 130 字）"
    assert office.safe_stem("../../etc/passwd", "f") == "passwd" and office.safe_stem("给机构.xlsx", "f") == "给机构"
    assert office.safe_stem("给机构.PPTX", "f") == "给机构" and office.safe_stem("", "副本") == "副本" and office.safe_stem("..", "副本") == "副本"
    assert office.safe_stem("CON", "f") == "_CON" and office.safe_stem("nul.txt", "f") == "_nul.txt" and len(office.safe_stem("名" * 300, "f")) == 80
    assert office.safe_stem("a\x00b‮c/d\\e", "f") == "e" and office.safe_stem("x‮y", "f") == "xy"


def test_a_file_name_someone_else_chose_is_made_safe_and_keeps_its_extension():
    assert office.clean_filename("上播表.xlsx") == "上播表.xlsx"
    assert office.clean_filename("../../etc/cron.d/x.xlsx") == "x.xlsx" and office.clean_filename("a\\b\\c.PPTX") == "c.pptx"
    assert office.clean_filename("报价\x00单‮.xlsx") == "报价单.xlsx" and office.clean_filename("a<b>:c|d?.xlsx") == "abcd.xlsx"
    assert office.clean_filename("") == "文件" and office.clean_filename("...") == "文件" and office.clean_filename(None, "未命名") == "未命名"
    assert office.clean_filename("CON.xlsx") == "_CON.xlsx" and office.clean_filename("无扩展名") == "无扩展名"
    got = office.clean_filename("很" * 200 + ".xlsx")
    assert len(got) == 80 and got.endswith("很.xlsx") and got.endswith(".xlsx")
    assert office.clean_filename("x." + "e" * 30) == "x.eeeeeeee" and office.clean_filename("a.x y").endswith(".xy")


def test_a_reserved_name_is_never_taken_over_and_the_file_is_private(tmp_path):
    first = office.reserve(tmp_path / "o", "给机构", ".xlsx")
    first.write_bytes(b"mine")
    second = office.reserve(tmp_path / "o", "给机构", ".xlsx")
    third = office.reserve(tmp_path / "o", "给机构", ".xlsx")
    assert [p.name for p in (first, second, third)] == ["给机构.xlsx", "给机构-2.xlsx", "给机构-3.xlsx"]
    assert first.read_bytes() == b"mine" and second.read_bytes() == b"" and second.stat().st_mode & 0o777 == FILE_MODE


def test_a_package_that_is_not_one_is_refused_in_a_sentence(tmp_path):
    (tmp_path / "x.xlsx").write_bytes(b"plain text")
    (tmp_path / "x.csv").write_text("a,b", encoding="utf-8")
    with pytest.raises(office.OfficeError, match="完整的 Office 文件"):
        office.check_package(tmp_path / "x.xlsx", ".xlsx")
    with pytest.raises(office.OfficeError, match="只能处理 .xlsx"):
        office.check_package(tmp_path / "x.csv", ".xlsx")
    with pytest.raises(office.OfficeError, match="只能处理 .pptx"):
        office.check_package(tmp_path / "x.xlsx", ".pptx")


@pytest.mark.parametrize("name", ["nul.tar.gz", "con.txt", "CON .txt", "COM1.xlsx.bak", "lpt9.a.b", "AUX", "COM¹.xlsx", "ＣＯＮ.xlsx", "clock$.xlsx", "conin$"])
def test_a_windows_device_name_is_reserved_by_the_part_before_the_first_dot(name):
    """Review N11 (p_names.py): ``nul.tar.gz`` is the device NUL on Windows too; the old check looked at the part before the LAST dot."""
    assert office.reserved_name(name)
    assert office.clean_filename(name, "文件").startswith("_")
    assert office.safe_stem(name, "副本").startswith("_")


@pytest.mark.parametrize("name", ["console.xlsx", "confirm", "com10.xlsx", "aux1.xlsx", "给机构.nul", "a.con.xlsx", "communication.pptx"])
def test_a_name_that_only_begins_like_a_device_is_not_reserved(name):
    assert not office.reserved_name(name)
    assert not office.clean_filename(name, "文件").startswith("_") and not office.safe_stem(name, "副本").startswith("_")
