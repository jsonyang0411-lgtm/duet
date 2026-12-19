"""Why the assistant's comparison sheet failed, and the Windows ways it failed (tools/assistant/assist.py ``sheet``,
``match``, doctor's sheet trial; 2026-12-04).

The real case: on the shop's PC `sheet` of six ordinary pictures and their codes said only 「对图单没做成：hat_match.py
出错（退出码 0）」 (the same pictures and codes made a sheet on the Mac).  Every way a zero exit could still fail is now
its own sentence, and the real Windows ones are got round: what the child printed is read as bytes (UTF-8, else GBK),
the child runs with PYTHONUTF8 / PYTHONIOENCODING, the JSON is found among lines around it, the --out folder is
absolute, a sheet path that does not open is looked for in the run's own folder.  A fake hat_match.py here prints
exactly the bytes a test gives (an encoding, lines around the JSON, a path, an exit code, stderr); every path, phone
number, user name and code is made up.  What these tests cannot show: the real hat index on the real PC (doctor's trial
says it there).
"""

import json
import os
import textwrap
import time
from pathlib import Path

import pytest

from platform_fakes import rule
from test_assistant_tool import PHONE, pc, run, tool  # noqa: F401
from test_prm_draft_context_worker import CODE_A, CODE_B

# hat_match.py `sheet` (and `match`) as the test says: the document's encoding, text before / after it, the sheet path
# it says, whether it writes the sheet, the exit code, stderr; every call logged with the environment it was given
FAKE = textwrap.dedent("""\
    import json, os, sys, time
    args = sys.argv[1:]
    root = os.path.dirname(os.path.abspath(__file__))
    a = json.load(open(os.path.join(root, "answers.json"), encoding="utf-8"))
    out = args[args.index("--out") + 1]
    seen = {}
    if args[0] == "sheet":
        pairs = [x.rpartition("=") for x in args[1:args.index("--json")]]
        seen = {p: (os.path.isfile(p), open(p, "rb").read(8).hex() if os.path.isfile(p) else "") for p, _, _ in pairs}
    with open(os.path.join(root, "calls.jsonl"), "a", encoding="utf-8") as f:
        f.write(json.dumps({"args": args, "cwd": os.getcwd(), "seen": seen, "env": {k: os.environ.get(k) for k in (
            "PYTHONUTF8", "PYTHONIOENCODING", "HAT_NO_JST", "HF_HUB_OFFLINE")}}, ensure_ascii=False) + "\\n")
    time.sleep(a.get("sleep", 0))
    if args[0] == "sheet":
        sheet = os.path.join(out, "sheet-20261204-101010.jpg")
        if a.get("write", True):
            os.makedirs(out, exist_ok=True)
            open(sheet, "wb").write(b"\\xff\\xd8\\xff fake sheet")
        rows = [{"n": n, "photo": p, "code": c, "colour": "驼色", "ok": True, "note": "√ 图对得上（款第 1，颜色第 1）"}
                for n, (p, _, c) in enumerate(pairs, 1)][:a.get("rows", 99)]
        doc = {"version": 1, "rows": rows, "sheet": a.get("sheet", sheet)}
    else:
        photos = args[1:args.index("--top")]
        doc = {"version": 1, "photos": [{"photo": p, "hats": [], "sheet": None, "error": None} for p in photos]}
    for key in a.get("drop", []):
        doc.pop(key, None)
    doc.update(a.get("add", {}))
    text = a.get("before", "") + json.dumps(doc, ensure_ascii=False) + "\\n" + a.get("after", "")
    if "stdout" in a:
        text = a["stdout"]
    sys.stdout.buffer.write(text.encode(a.get("encoding", "utf-8")))
    sys.stderr.buffer.write(a.get("stderr", "").encode("utf-8"))
    sys.stdout.flush()
    sys.exit(a.get("exit", 0))
""")


@pytest.fixture
def hat(pc):
    (pc.index / "hat_match.py").write_text(FAKE, encoding="utf-8")

    def answers(**values):
        (pc.index / "answers.json").write_text(json.dumps(values, ensure_ascii=False), encoding="utf-8")

    def calls():
        log = pc.index / "calls.jsonl"
        return [json.loads(l) for l in log.read_text(encoding="utf-8").splitlines()] if log.exists() else []

    answers()
    return type("Hat", (), {"answers": staticmethod(answers), "calls": staticmethod(calls)})


def sheet(tool, capsys, *pairs) -> tuple:
    return run(tool, capsys, "sheet", *(pairs or (f"图片/1.jpg={CODE_A}",)))


def sheets(pc) -> list:
    root = pc.home / "assistant" / "sheets"
    return sorted(p for p in root.iterdir()) if root.is_dir() else []


def failed(out: str) -> str:
    line = next(l for l in out.splitlines() if l.startswith("对图单没做成："))
    return line[len("对图单没做成："):]


# ── what used to be 「出错（退出码 0）」 ─────────────────────────────────────────────────────────────────────────────

def test_the_child_runs_in_utf8_with_an_absolute_out_folder(tool, pc, hat, capsys):
    """The ordinary run: the child told PYTHONUTF8=1 / PYTHONIOENCODING=utf-8 (the tool's own -X utf8 never reaches
    it), its models offline, run in the hat index's folder, --out an absolute new folder; the sheet is said."""
    code, out = sheet(tool, capsys)
    assert code == 0 and "对图单：" in out and f"第 1 行 {CODE_A}" in out, out
    (call,) = hat.calls()
    assert call["env"] == {"PYTHONUTF8": "1", "PYTHONIOENCODING": "utf-8", "HAT_NO_JST": None, "HF_HUB_OFFLINE": "1"}
    assert Path(call["cwd"]).resolve() == pc.index.resolve()
    folder = call["args"][call["args"].index("--out") + 1]
    assert os.path.isabs(folder) and Path(folder).parent == pc.home / "assistant" / "sheets"


def test_a_relative_sheets_dir_is_one_folder_for_both(tool, pc, hat, capsys):
    """assistant.json's sheets_dir written relative (「对图单」): it used to reach the child relative, resolved against
    the hat index's folder there and against the work folder here: the sheet was never found.  Now --out is absolute
    (the work folder's 对图单/)."""
    data = json.loads((pc.home / "assistant.json").read_text(encoding="utf-8"))
    (pc.home / "assistant.json").write_text(json.dumps({**data, "sheets_dir": "对图单"}, ensure_ascii=False),
                                            encoding="utf-8")
    code, out = sheet(tool, capsys)
    assert code == 0, out
    folder = Path(hat.calls()[0]["args"][-1])
    assert folder.is_absolute() and folder.parent.resolve() == (pc.ws / "对图单").resolve()
    assert list((pc.ws / "对图单").glob("*/sheet-*.jpg"))


def test_a_gbk_answer_with_chinese_and_spaces_in_its_paths_is_read(tool, pc, hat, capsys):
    """A child that wrote its pipe in GBK (a Chinese Windows' code page, a child Python not in UTF-8 mode) with the
    paths in Chinese and with a space (the work folder's 图片/, a sheets_dir like 「对图单 文件夹」): read as GBK, the
    sheet found where it says.  Read as UTF-8 with the rest replaced (as before) its path never opened."""
    data = json.loads((pc.home / "assistant.json").read_text(encoding="utf-8"))
    target = pc.ws / "对图单 文件夹"
    (pc.home / "assistant.json").write_text(json.dumps({**data, "sheets_dir": str(target)}, ensure_ascii=False),
                                            encoding="utf-8")
    (pc.ws / "图片" / "她的 图").mkdir()
    (pc.ws / "图片" / "她的 图" / "第1张.jpg").write_bytes(b"\xff\xd8\xff her picture")
    hat.answers(encoding="gbk")
    code, out = sheet(tool, capsys, f"图片/她的 图/第1张.jpg={CODE_A}")
    assert code == 0 and str(target) in out and "第 1 行" in out and "√" in out, out
    photo, sep, sku = hat.calls()[0]["args"][1].rpartition("=")
    assert sep == "=" and sku == CODE_A
    assert Path(photo) == (pc.ws / "图片" / "她的 图" / "第1张.jpg").resolve()


@pytest.mark.parametrize("before, after", [
    ("loading model {'device': 'cpu'} [1/2]\n", ""),
    ("", "Warning: some library printed this after the JSON\n"),
    ("UserWarning: x\n[W NNPACK] Could not initialize\n", "done in 3.2 s\n"),
])
def test_lines_printed_around_the_json_are_left_aside(tool, pc, hat, capsys, before, after):
    """A library's line on stdout before or after the document (a ``{`` or ``[`` in it too): the document is found."""
    hat.answers(before=before, after=after)
    code, out = sheet(tool, capsys)
    assert code == 0 and "对图单：" in out, out


def test_a_path_that_does_not_open_is_found_in_the_runs_own_folder(tool, pc, hat, capsys):
    """The path it says cannot be opened here (mangled on the way, relative to its own folder, another drive's): the
    sheet it wrote into the run's own new --out folder is the one; a relative path that is there in its cwd too."""
    hat.answers(sheet="C:\\Users\\某人\\对\ufffd\ufffd单\\sheet-1.jpg")
    code, out = sheet(tool, capsys)
    assert code == 0 and "对图单：" in out, out
    (pc.index / "rel").mkdir()
    (pc.index / "rel" / "s.jpg").write_bytes(b"\xff\xd8\xff")
    hat.answers(sheet="rel/s.jpg", write=False)
    code, out = sheet(tool, capsys)
    assert code == 0 and str(pc.index / "rel" / "s.jpg") in out, out


@pytest.mark.parametrize("answers, said", [
    ({"stdout": ""}, "hat_match.py 退出码 0，可什么都没印（stdout 是空的）"),
    ({"stdout": "", "stderr": "warn\nTraceback: C:\\Users\\张三\\hat\\x.py\nphone " + PHONE + "\n"},
     "hat_match.py 退出码 0，可什么都没印（stdout 是空的；stderr（"),
    ({"stdout": "sheet: /x/sheet.jpg\n"}, "hat_match.py 退出码 0，可印出来的不是 JSON（stdout 20 字节，开头是「sheet: /x/sheet.jpg」"),
    ({"stdout": "对图单：已经做好\n", "encoding": "gbk"}, "，是 GBK 编码，开头是「对图单：已经做好」"),
    ({"add": {"error": "bad --labels"}}, "hat_match.py 退出码 0，说「bad --labels」"),
    ({"drop": ["rows"]}, "hat_match.py 退出码 0，可它的 JSON 里没有 rows（有：version、sheet）"),
    ({"rows": 1}, "hat_match.py 给了 1 行，要的是 2 行"),
    ({"drop": ["sheet"], "write": False}, "hat_match.py 退出码 0，可它的 JSON 里没有 sheet（对图单的路径）"),
    ({"sheet": "/nowhere/sheet.jpg", "write": False}, "hat_match.py 说对图单在「/nowhere/sheet.jpg」，这台电脑上没有这个文件"),
    ({"sheet": "C:\\Users\\张三\\x\ufffd.jpg", "write": False}, "路径里有解不开的字（输出的编码不对）"),
    ({"exit": 3, "stdout": "", "stderr": "Traceback (most recent call last):\nValueError: boom\n"},
     "hat_match.py 出错（退出码 3）；stderr（"),
    ({"exit": 2, "stdout": json.dumps({"version": 1, "error": "bad pair 'x': want <photo>=<itemCode>"})},
     "hat_match.py 出错（退出码 2），说「bad pair 'x': want <photo>=<itemCode>」"),
])
def test_every_failure_says_which_case_it_is(tool, pc, hat, capsys, answers, said):
    """Each way it can still fail, its own sentence (sizes, the encoding, what stdout began with, the last lines of
    stderr): never only 「出错（退出码 0）」; user folders and phone numbers masked; no sheet folder left behind."""
    hat.answers(**answers)
    two = (f"图片/1.jpg={CODE_A}", f"图片/1.jpg={CODE_B}") if answers.get("rows") == 1 else ()
    code, out = sheet(tool, capsys, *two)
    assert code == 1, out
    reason = failed(out)
    assert said in reason, reason
    assert "出错（退出码 0）" not in out and "张三" not in out and PHONE not in out
    if "张三" in answers.get("stderr", ""):
        assert "C:\\Users\\<用户>\\hat\\x.py" in reason and "139****1111" in reason
    assert sheets(pc) == []


def test_a_sheet_that_runs_too_long_is_stopped_and_said(tool, pc, hat, capsys, monkeypatch):
    real = tool.draft_context.options
    monkeypatch.setattr(tool.draft_context, "options", lambda s: {**real(s), "sheet_timeout_sec": 1})
    hat.answers(sleep=30)
    started = time.monotonic()
    code, out = sheet(tool, capsys)
    assert code == 1 and failed(out).startswith("超时（hat_match.py 跑了 1 秒还没完，停下了）"), out
    assert time.monotonic() - started < 20


def test_the_preview_says_the_same_case(tool, pc, hat, capsys):
    """A sample order's preview with her picture: the same sentence in its 「不能建」, no fingerprint."""
    from test_assistant_tool import base_rules, write_spec
    pc.node.rules(base_rules())
    hat.answers(stdout="")
    code, out = run(tool, capsys, "preview", write_spec(pc))
    assert code == 1 and "对图单没做成（hat_match.py 退出码 0，可什么都没印" in out and "指纹" not in out


# ── match: the same reading ────────────────────────────────────────────────────────────────────────────────────────

def test_match_reads_the_same_way_and_says_the_same_cases(tool, pc, hat, capsys):
    """match: a GBK answer with lines around it is read; an empty one, one that is not JSON, one without photos or
    with the wrong count each say what happened."""
    hat.answers(encoding="gbk", before="loading {x}\n")
    code, out = run(tool, capsys, "match", "图片/1.jpg")
    assert code == 0, out
    assert hat.calls()[-1]["env"]["PYTHONUTF8"] == "1"
    for answers, said in (({"stdout": ""}, "帽子图库退出码 0，可什么都没印"),
                          ({"stdout": "no json"}, "帽子图库退出码 0，可印出来的不是 JSON"),
                          ({"drop": ["photos"]}, "可它的 JSON 里没有 photos（有：version）"),
                          ({"stdout": json.dumps({"version": 1, "photos": []})}, "帽子图库给了 0 张图的结果，要的是 1 张")):
        hat.answers(**answers)
        code, out = run(tool, capsys, "match", "图片/1.jpg")
        assert code == 1 and out.startswith("看图认款没做成：") and said in out, (answers, out)


# ── doctor's trial ─────────────────────────────────────────────────────────────────────────────────────────────────

def test_doctor_runs_one_real_sheet_of_a_grey_picture(tool, pc, hat, capsys):
    """doctor (online): one sheet of a generated grey PNG (in the work folder's 图片/, its name with Chinese and a
    space) and a code of the catalogue, HAT_NO_JST=1 (no 聚水潭 call), the way `sheet` runs it; 「能做」; its
    picture and its sheet gone afterwards, the work folder as it was, not counted as a read."""
    pc.node.rules([rule(["samples", "--mine"], {"rows": [], "hasNext": False}), rule(["fxg"], {}),
                   rule(["items"], {"rows": []})])
    before = sorted(p.relative_to(pc.ws) for p in pc.ws.rglob("*"))
    code, out = run(tool, capsys, "doctor")
    line = next(l for l in out.splitlines() if l.startswith("对图单试跑"))
    assert line.startswith("对图单试跑（一张灰图）：能做（编码 ") and "路上绕过了" not in line, out
    (call,) = [c for c in hat.calls() if c["args"][0] == "sheet"]
    assert call["env"]["HAT_NO_JST"] == "1" and call["env"]["PYTHONUTF8"] == "1"
    (picture, (there, head)), = call["seen"].items()
    assert there and head.startswith("89504e47") and "/图片/助手自检-" in picture.replace("\\", "/")
    assert picture.endswith("自检 灰图.png")
    assert sorted(p.relative_to(pc.ws) for p in pc.ws.rglob("*")) == before and sheets(pc) == []
    reads = pc.home / "assistant" / "reads.json"
    assert len(json.loads(reads.read_text(encoding="utf-8"))["at"]) == len(
        [c for c in pc.node.calls() if "--execute" not in c["argv"]])


def test_doctor_says_how_the_trial_got_round_or_where_it_failed(tool, pc, hat, capsys):
    """A GBK answer: 「能做」 and what was got round; an answer it cannot use: the exact case, and doctor's verdict
    says something cannot be done (exit 1); offline: no trial at all."""
    pc.node.rules([rule(["samples", "--mine"], {"rows": [], "hasNext": False}), rule(["fxg"], {}),
                   rule(["items"], {"rows": []})])
    hat.answers(encoding="gbk", after="bye\n")
    out = run(tool, capsys, "doctor")[1]
    line = next(l for l in out.splitlines() if l.startswith("对图单试跑"))
    assert "能做" in line and "GBK" in line and "挑出了 JSON" in line, line
    hat.answers(stdout="")
    code, out = run(tool, capsys, "doctor")
    line = next(l for l in out.splitlines() if l.startswith("对图单试跑"))
    assert code == 1 and "没做成（编码 " in line and "hat_match.py 退出码 0，可什么都没印" in line, line
    assert "结论：有的事做不了" in out
    n = len(hat.calls())
    out = run(tool, capsys, "doctor", "--offline")[1]
    assert "对图单试跑" not in out and len(hat.calls()) == n


def test_the_kit_says_the_trial_and_the_fix():
    """README and 安装.md: the doctor line of the sheet trial, and what an exit-0 failure now says."""
    root = Path(__file__).resolve().parents[1] / "tools" / "assistant"
    readme = (root / "README.md").read_text(encoding="utf-8")
    assert "对图单试跑" in readme and "PYTHONUTF8" in readme
    setup = (root / "workfolder" / "安装.md").read_text(encoding="utf-8")
    assert "对图单试跑（一张灰图）：能做" in setup


@pytest.mark.skipif(not Path("/usr/bin/python3").exists(), reason="no system Python here")
def test_the_sheet_reading_runs_on_the_system_python_39(pc, hat):
    """macOS's /usr/bin/python3 (3.9), isolated: a GBK answer with a line before it is read; an empty one is said."""
    import subprocess
    from test_assistant_tool import TOOL
    env = {**os.environ, "CLAUDE_RELAY_HOME": str(pc.home)}
    argv = ["/usr/bin/python3", "-I", "-X", "utf8", str(TOOL), "sheet", f"图片/1.jpg={CODE_A}"]
    hat.answers(encoding="gbk", before="loading {x}\n")
    done = subprocess.run(argv, capture_output=True, timeout=120, env=env, cwd=str(pc.ws))
    out = done.stdout.decode("utf-8")
    assert done.returncode == 0 and "对图单：" in out, (out, done.stderr.decode("utf-8"))
    hat.answers(stdout="")
    done = subprocess.run(argv, capture_output=True, timeout=120, env=env, cwd=str(pc.ws))
    assert done.returncode == 1 and "可什么都没印" in done.stdout.decode("utf-8")
