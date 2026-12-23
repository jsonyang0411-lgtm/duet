"""Probe A, pinned to the c499427 acceptance build. No installed WeBot tree is used.

Run with Python 3.12 -I -B -X utf8 and either --rehearse or --scheduled.
Only --scheduled runs the Windows comparison and creates disposable scheduled tasks.
No normal desktop launch, real user configuration, live gateway or production fallback.
"""
from __future__ import annotations

import argparse
import hashlib
import io
import json
import os
import re
import shutil
import stat
import subprocess
import sys
import tempfile
import time
from importlib import metadata
from pathlib import Path
from zipfile import ZipFile

REVISION = "c499427e48162635b7233e44d5657152d307d71c"
ARCHIVES = {
    "99a9688210b388b0a8ac70501d88ca2495c0b646338256e6ade2757ca9fba103",  # original
    "039b073db89a1a30de019b6e0a9d20027f1a6aa6fef13ee793bf178d81f60f05",  # store
}
EXE = "353ca2dc3d2c804e9d6c1a48695215a8eb6e16b68b9d86429a7a26c9ef61bf80"
WINDOW = "src/web/desktop_window_test.py"
WINDOW_SHA = "76d59d72207809ed4e27962f06cdbd7030d1c34491734f6916e12ed387cfcbac"
UI = "webot-desktop-5"
DLLS = {
    "MSVCP140.dll": "0f885b509a685d2bbfa652fed26b5fb31d88fbdab0a978c641d1c7b8aa460aa9",
    "VCRUNTIME140.dll": "d5e4d9a3e835fa679450145d6a7d94e36573a509317111904d9b3712c30d9066",
    "VCRUNTIME140_1.dll": "1f2d41c4aa5db0bc33ebf7b66d72943a817d7ce6cbe880502a9403823633093f",
    "WCDB.dll": "de80dc7b9117076f7f77e5ab5d6ee8dc44f8d3829c10549a800af2e4e219ebf8",
    "wcdb_api.dll": "6915913a3a9930694e5c821bf58841e17bbad0f56691e307674fb0e31e9d44b8",
    "wx_key.dll": "9a2f2c6a09a3219afa4748a5e7e513d99c607173c3112c5afcc888996b98248c",
}


def require(condition, reason):
    if not condition:
        raise ValueError(reason)


def sha(data):
    return hashlib.sha256(data).hexdigest()


def adapt_window(raw: bytes) -> bytes:
    """Only for the second, disposable copy. Keep the real frozen flag and all demo guards."""
    old = b'if sys.platform != "win32" or not result["frozen"]:'
    new = (b'if sys.platform != "win32" or not auto_close or result["frozen"] or '
           b'os.path.basename(sys.executable).lower() != "pythonw.exe":')
    require(sha(raw) == WINDOW_SHA and raw.count(old) == 1, "window source mismatch")
    return raw.replace(old, new)


def stage(root, archive, dll_dir):
    # Verify the entire immutable byte stream before trusting even one filename or entry point.
    raw = archive.read_bytes()
    digest = sha(raw)
    require(digest in ARCHIVES, "archive SHA-256")
    source = root / "source"
    with ZipFile(io.BytesIO(raw)) as bundle:
        manifest = json.loads(bundle.read("program/manifest.json"))
        require(bundle.read("REVISION.txt").decode().strip() == manifest["commit"] == REVISION, "revision")
        require(manifest["sha256"] == EXE, "EXE manifest")
        pages = [name for name in manifest["bundled_files"] if name.startswith("ui/dist/")]
        expected = pages + ["native/windows/" + name for name in DLLS]
        require(len(pages) == 7 and sorted(expected) == sorted(manifest["bundled_files"]), "UI/DLL list")
        for name in bundle.namelist():
            # Never extract a historical test report or screenshot.
            if name.startswith("source/") or name == "program/webot.exe":
                bundle.extract(name, root)
        for name in pages:
            require((source / name).read_bytes() == bundle.read("source/" + name), "UI file")
    require(sha((root / "program/webot.exe").read_bytes()) == EXE, "EXE SHA-256")
    require((source / "ui/dist/desktop.version").read_text("utf-8").strip() == UI, "UI version")
    require(sha((source / WINDOW).read_bytes()) == WINDOW_SHA, "window source")
    native = source / "native/windows"
    native.mkdir(parents=True, exist_ok=True)
    for name, expected_hash in DLLS.items():
        dll = (dll_dir / name).read_bytes()
        require(sha(dll) == expected_hash, "DLL SHA-256 " + name)
        with (native / name).open("xb") as out:
            out.write(dll)
        require(sha((native / name).read_bytes()) == expected_hash, "staged DLL " + name)
    return dict(archive_sha256=digest, exe_sha256=EXE, dll_sha256=DLLS, ui_files=len(pages), ui=UI)


def verify_report(data, kind, frozen):
    expected = dict(ok=True, frozen=frozen)
    if kind == "selftest":
        expected.update(dual_probe=True, polled=False, stable=True, independent=True)
        if frozen:
            expected.update(ui=UI, native_files=6)
    elif kind == "window":
        expected.update(ui=UI, no_console=True, renderer="edgechromium", pages=5,
                        offline=True, closed=True, automatic=True)
    else:
        raise ValueError("unknown desktop test")
    require(isinstance(data, dict) and not {"error", "stage", "window_error"}.intersection(data), "desktop error")
    for key, value in expected.items():
        require(type(data.get(key)) is type(value) and data[key] == value, "invalid " + key)


FINAL = "OK config_unchanged=true polls=0 temporary_profiles_removed=true"
TASK = re.compile(r"(deleted )?temporary task (WeBot-Offline-[0-9a-f]{32})")


def verify_restart(text, scheduled):
    lines = text.strip().splitlines()
    require(lines and lines[-1] == FINAL, "restart summary")
    expected = ["manual A=2 B=2 OK", "auto A=2 B=2 OK"]
    if scheduled:
        tasks = [m[2] for line in lines if (m := TASK.fullmatch(line)) and not m[1]]
        require(len(tasks) == len(set(tasks)) == 2, "temporary task count")
        for name in tasks:
            expected += ["temporary task " + name, "deleted temporary task " + name]
        expected.append("scheduled A=2 B=2 OK")
    markers = ("manual ", "auto ", "scheduled ", "temporary task ", "deleted temporary task ", "OK ")
    require([line for line in lines if line.startswith(markers)] == expected + [FINAL], "restart evidence")


def environment(folder):
    folder.mkdir()
    empty = folder / "empty.env"
    empty.touch()
    # Pass no inherited model, relay, proxy, lease, browser or Python variables.
    allowed = {"SYSTEMROOT", "WINDIR", "COMSPEC", "OS", "PATH", "PATHEXT", "SYSTEMDRIVE",
               "PROGRAMFILES", "PROGRAMFILES(X86)", "PROGRAMW6432", "COMMONPROGRAMFILES",
               "PROGRAMDATA", "PROCESSOR_ARCHITECTURE", "LANG", "LC_ALL"}
    env = {k: v for k, v in os.environ.items() if k.upper() in allowed}
    for key in ("TEMP", "TMP", "TMPDIR", "HOME", "USERPROFILE", "APPDATA", "LOCALAPPDATA",
                "CLAUDE_RELAY_HOME", "WEBOT_APP_HOME"):
        env[key] = str(folder)
    env.update(WEBOT_ENV_FILE=str(empty), WEBOT_LOCAL_ENV_FILE=str(empty), NO_PROXY="127.0.0.1,localhost,::1")
    return env


def isolated_inputs(kit, temp):
    """On the target PC use only siblings in a fresh local extraction, never a checkout."""
    require(kit.parent == temp and kit.name.startswith("webot-probe-A-")
            and not kit.drive.startswith("\\"), "expected a temporary local kit")
    archive, dlls = kit / "acceptance.zip", kit / "dll"
    for item in [kit, archive, dlls, *(dlls / name for name in DLLS)]:
        attrs = item.lstat()
        require(not stat.S_ISLNK(attrs.st_mode) and
                not getattr(attrs, "st_file_attributes", 0) & stat.FILE_ATTRIBUTE_REPARSE_POINT, "linked input")
    return archive, dlls


def desktop(root, reports, label, pythonw, kind):
    frozen = label == "exe"
    directory = root / ("program" if frozen else label)
    if frozen:
        command = [str(directory / "webot.exe")]
    else:
        # -I would omit the script directory needed to import the local src package.
        command = [str(pythonw), "-E", "-s", "-B", "-X", "utf8", "desktop.py"]
    switch = {"window": "--offline-window-test", "selftest": "--offline-selftest"}[kind]
    report = reports / (label + "-" + kind + ".json")
    png = report.with_suffix(".png")
    require(not report.exists() and not png.exists(), "stale report")
    start = time.monotonic()
    process = subprocess.run([*command, switch, str(report)], cwd=directory, env=environment(root / report.stem),
                             stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL,
                             timeout=120)
    elapsed = round(time.monotonic() - start, 3)
    data = json.loads(report.read_text("utf-8"))
    require(isinstance(data, dict), "report format")
    if kind == "window" and label == "source":
        # On this revision a source launch is rejected before any browser is created.
        require(process.returncode == 1 and data.get("ok") is False and data.get("frozen") is False
                and set(data) == {"ok", "frozen", "error"} and data["error"] == "RuntimeError"
                and not png.exists(), "unexpected original window result")
        return dict(status="原版拒绝源码" if sys.platform == "win32" else "非 Windows 预期拒绝",
                    frozen=False, wall_sec=elapsed)
    verify_report(data, kind, frozen)
    require(process.returncode == 0, "desktop exit")
    if kind == "window":
        require(png.stat().st_size >= 10000 and png.read_bytes().startswith(b"\x89PNG\r\n\x1a\n"), "demo capture")
    return dict(data, status="通过", wall_sec=elapsed)


def pending_tasks(output):
    tasks = [m for line in output.splitlines() if (m := TASK.fullmatch(line))]
    return sorted({m[2] for m in tasks if not m[1]} - {m[2] for m in tasks if m[1]})


def restart(root, scheduled, summary):
    mode = "--scheduled" if scheduled else "--manual-auto"
    # The scheduled helper has its own time limits and unregisters each task in finally.
    try:
        proc = subprocess.run([sys.executable, "-I", "-B", "-X", "utf8", "tools/desktop_restart.py", mode],
                              cwd=root / "source", env=environment(root / "restart"),
                              stdin=subprocess.DEVNULL, stdout=subprocess.PIPE, stderr=subprocess.DEVNULL,
                              timeout=1200)
    except subprocess.TimeoutExpired as exc:
        # Record unpaired names before a still-running descendant can interfere with scratch cleanup.
        summary["pending_tasks"] = pending_tasks((exc.stdout or b"").decode("utf-8", "replace"))
        raise
    text = proc.stdout.decode("utf-8", "replace")
    summary["pending_tasks"] = pending_tasks(text)
    require(proc.returncode == 0, "restart exit")
    verify_restart(text, scheduled)
    summary["restart"] = dict(manual="A=2 B=2", auto="A=2 B=2",
                              scheduled="A=2 B=2" if scheduled else "未测", polls=0,
                              config_unchanged=True, temporary_profiles_removed=True,
                              tasks_deleted=2 if scheduled else 0)


def table(summary):
    rows = summary["rows"]
    fields = ("no_console", "renderer", "pages", "dual_probe", "polled")
    lines = ["# WeBot 探针 A · c499427", "", summary["status"], "",
             "| 隔离路径 | 窗口 | 网关 | " + " | ".join(fields) + " |", "|---|---|---|---|---|---|---|---|"]
    for key, title in [("exe", "原版 EXE"), ("source", "原版源码"), ("adapted", "仅调整自测入口的源码")]:
        win = rows.get(key + "-window", {})
        gate = rows.get(key + "-selftest", {})
        values = [title, win.get("status", "未测"), gate.get("status", "未测")]
        values += [str(win.get(field, "未测")) for field in fields[:3]]
        values += [str(gate.get(field, "未测")) for field in fields[3:]]
        lines.append("| " + " | ".join(values) + " |")
    lines.append("")
    if "restart" in summary:
        r = summary["restart"]
        lines.append(f"虚构配置重启　手动 {r['manual']}，自动 {r['auto']}，计划任务 {r['scheduled']}。"
                     f"已删除临时任务 {r['tasks_deleted']} 个，轮询 0 次，配置未变，临时配置已清理。")
    if summary.get("pending_tasks"):
        lines.append("请在本机核对本次未证明清理的临时任务，见 summary.json。")
    if summary.get("remaining_scratch"):
        lines.append("隔离目录未清理，请只核对本次临时进程及文件。目录名见 summary.json。")
    if "assets" in summary:
        lines.append("已校验同版 EXE、7 个界面文件和 6 个 DLL。仅核对文件，未加载微信数据。")
    lines.extend(["", "原版窗口自测限定打包环境。隔离副本的五页测试只验证模拟界面，"
                  "不证明生产等价，不授权替换 EXE。wall_sec 是整次自测用时。"])
    return "\n".join(lines) + "\n"


def run(args, reports):
    summary = dict(revision=REVISION, windows_run=args.scheduled, python=sys.version.split()[0], rows={},
                   probe_completed=False, production_equivalence=None, status="未完成")
    step = "inputs"
    root = None
    try:
        with tempfile.TemporaryDirectory(prefix="wb-a-") as tmp:
            root = Path(tmp).resolve()
            summary["assets"] = stage(root, args.archive, args.dll_dir)
            pythonw = Path(sys.executable)
            if args.scheduled:
                step = "pythonw"
                pythonw = pythonw.with_name("pythonw.exe")
                require(pythonw.is_file(), "missing pythonw")
                summary["packages"] = {}
                for name in ("pywebview", "pythonnet", "pywin32"):
                    try:
                        summary["packages"][name] = metadata.version(name)
                    except metadata.PackageNotFoundError:
                        summary["packages"][name] = None

            def check(label, kind):
                nonlocal step
                step = label + "-" + kind
                summary["rows"][step] = desktop(root, reports, label, pythonw, kind)

            check("source", "selftest")
            check("source", "window")
            if args.scheduled:
                check("exe", "selftest")
                check("exe", "window")
            step = "restart"
            restart(root, args.scheduled, summary)
            if args.scheduled:
                step = "adaptation"
                copy = root / "adapted"
                shutil.copytree(root / "source", copy)
                window = copy / WINDOW
                updated = adapt_window(window.read_bytes())
                window.write_bytes(updated)
                summary["adapted_window_sha256"] = sha(updated)
                check("adapted", "selftest")
                check("adapted", "window")
            step = "cleanup"
        summary["probe_completed"] = True
        summary["status"] = ("Windows 隔离对照完成。原版窗口自测拒绝源码，适配副本与 EXE 均通过。"
                             if args.scheduled else "本地预演完成。Windows 窗口和计划任务待验。")
        return 0
    except (OSError, ValueError, subprocess.SubprocessError) as exc:
        if root and root.exists():
            summary["remaining_scratch"] = root.name
        if step.endswith(("-window", "-selftest")):
            summary["rows"][step] = dict(status="未通过")
        reason = str(exc) if type(exc) is ValueError else type(exc).__name__
        summary["status"] = f"停止于 {step}（{reason}），请核对本次隔离证据。"
        return 1
    finally:
        with (reports / "summary.json").open("x", encoding="utf-8") as out:
            json.dump(summary, out, ensure_ascii=False, indent=2)
        with (reports / "summary.md").open("x", encoding="utf-8") as out:
            out.write(table(summary))
        print(summary["status"], flush=True)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--archive", type=Path, help="local rehearsal: original c499427 acceptance ZIP or verified store ZIP")
    parser.add_argument("--dll-dir", type=Path, help="local rehearsal: directory with the six pinned DLLs")
    mode = parser.add_mutually_exclusive_group(required=True)
    mode.add_argument("--rehearse", action="store_true", help="no native window or scheduled task")
    mode.add_argument("--scheduled", action="store_true", help="doupi only: run both windows and temporary on-demand tasks")
    args = parser.parse_args()
    if args.scheduled:
        if (sys.platform != "win32" or os.environ.get("COMPUTERNAME", "").lower() != "doupi"
                or sys.version_info[:2] != (3, 12) or sys.maxsize <= 2**32 or not sys.flags.isolated):
            parser.error("requires doupi Windows x64 Python 3.12 -I")
        if args.archive or args.dll_dir:
            parser.error("Windows comparison only accepts the bundled files")
        try:
            args.archive, args.dll_dir = isolated_inputs(Path(__file__).absolute().parent, Path(tempfile.gettempdir()))
        except (ValueError, OSError):
            parser.error("extract the complete kit into a new local TEMP/webot-probe-A-<unique> folder")
    elif not args.archive or not args.dll_dir:
        parser.error("--rehearse requires --archive and --dll-dir")
    reports = Path(tempfile.mkdtemp(prefix="webot-probe-A-results-")).resolve()
    print("Reports:", reports, flush=True)
    return run(args, reports)


if __name__ == "__main__":
    sys.exit(main())
