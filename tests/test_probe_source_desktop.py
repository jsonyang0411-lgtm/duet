"""Check the probe's evidence gates without starting a desktop, subprocess or scheduled task."""
from pathlib import Path

import pytest

from tools import probe_source_desktop as p


UI = "webot-desktop-5"
WINDOW = dict(offline=True, closed=True, automatic=True, no_console=True,
              renderer="edgechromium", pages=5, ui=UI)
SELFTEST = dict(dual_probe=True, stable=True, independent=True, polled=False)


@pytest.mark.parametrize("frozen", [False, True])
@pytest.mark.parametrize("kind", ["selftest", "window"])
def test_reports_require_fresh_typed_evidence_for_each_mode(kind, frozen):
    data = dict(WINDOW if kind == "window" else SELFTEST, ok=True, frozen=frozen)
    if kind == "selftest" and frozen:
        data.update(ui=UI, native_files=6)
    p.verify_report(data.copy(), kind, frozen)
    for key, value in data.items():
        missing = data.copy()
        del missing[key]
        with pytest.raises(ValueError):
            p.verify_report(missing, kind, frozen)
        # Numeric 0/1 and integral floats compare equal in Python but are different JSON types.
        if type(value) is bool:
            invalid = [not value, int(value)]
        elif type(value) is int:
            invalid = [value - 1, float(value)]
        else:
            invalid = ["unsupported"]
        for wrong in invalid:
            with pytest.raises(ValueError):
                p.verify_report({**data, key: wrong}, kind, frozen)


MANUAL = "manual A=2 B=2 OK"
AUTO = "auto A=2 B=2 OK"
SCHEDULED = "scheduled A=2 B=2 OK"
FINAL = "OK config_unchanged=true polls=0 temporary_profiles_removed=true"
A, B = ("WeBot-Offline-" + ch * 32 for ch in "ab")
TASKS = [f"temporary task {A}", f"deleted temporary task {A}",
         f"temporary task {B}", f"deleted temporary task {B}"]
FULL = "\r\n".join([MANUAL, AUTO, *TASKS, SCHEDULED, FINAL]) + "\r\n"
LOCAL = "\n".join([MANUAL, AUTO, FINAL])


def test_restart_modes_require_distinct_proof():
    assert p.verify_restart("diagnostic\n" + FULL, True) is None
    assert p.verify_restart(LOCAL, False) is None
    with pytest.raises(ValueError):
        p.verify_restart(LOCAL, True)
    with pytest.raises(ValueError):
        p.verify_restart(FULL, False)


@pytest.mark.parametrize("bad", [
    FULL.replace(MANUAL, ""), FULL.replace(AUTO, "auto A=1 B=2 OK"),
    FULL.replace(SCHEDULED, ""), FULL.replace("polls=0", "polls=1"),
    FULL.replace("config_unchanged=true", "config_unchanged=false"),
    FULL.replace("temporary_profiles_removed=true", "temporary_profiles_removed=false"),
    FULL + "post-check failure", FULL.replace(B, A),
    FULL.replace(B, B[:-1]), FULL.replace(A, A.upper()),
    FULL.replace(TASKS[1], ""), FULL.replace(TASKS[3], TASKS[1]),
    FULL.replace(TASKS[0], TASKS[0] + "\n" + TASKS[0]),
])
def test_scheduled_restart_rejects_partial_or_ambiguous_output(bad):
    with pytest.raises(ValueError):
        p.verify_restart(bad, True)


def test_adaptation_changes_only_the_guard_in_the_pinned_fixture():
    path = Path(__file__).resolve().parents[1] / "src/web/desktop_window_test.py"
    raw = path.read_bytes().replace(b"\r\n", b"\n")
    old = b'if sys.platform != "win32" or not result["frozen"]:'
    new = (b'if sys.platform != "win32" or not auto_close or result["frozen"] or '
           b'os.path.basename(sys.executable).lower() != "pythonw.exe":')
    assert raw.count(old) == 1
    adapted = p.adapt_window(raw)
    assert adapted == raw.replace(old, new)
    compile(adapted, str(path), "exec")
    for changed in (raw + b"\n", raw.replace(b"edgechromium", b"wrong"), adapted):
        with pytest.raises(ValueError):
            p.adapt_window(changed)


def test_untrusted_bundle_rejected_before_any_process_or_extraction(tmp_path, monkeypatch):
    archive = tmp_path / "not-accepted.zip"
    archive.write_bytes(b"untrusted")
    monkeypatch.setattr(p.subprocess, "run", lambda *a, **kw: pytest.fail("unexpected launch"))
    with pytest.raises(ValueError, match="archive SHA"):
        p.stage(tmp_path, archive, tmp_path)
    assert list(tmp_path.iterdir()) == [archive]


def test_pinned_archive_still_requires_matching_dll_bytes(tmp_path, monkeypatch):
    import json
    from zipfile import ZipFile

    # Tiny fixture with its own trusted digests. No executable from the fixture is ever run.
    archive = tmp_path / "fake.zip"
    pages = ["ui/dist/desktop.version"] + [f"ui/dist/{i}" for i in range(6)]
    manifest = dict(commit=p.REVISION, sha256=p.sha(b"fixture"),
                    bundled_files=pages + ["native/windows/" + name for name in p.DLLS])
    with ZipFile(archive, "w") as z:
        z.writestr("REVISION.txt", p.REVISION)
        z.writestr("program/manifest.json", json.dumps(manifest))
        z.writestr("program/webot.exe", b"fixture")
        z.writestr("program/window-test.json", b"old evidence")
        z.writestr("source/" + p.WINDOW, b"for test")
        for name in pages:
            z.writestr("source/" + name, UI)
    monkeypatch.setattr(p, "ARCHIVES", {p.sha(archive.read_bytes())})
    monkeypatch.setattr(p, "EXE", manifest["sha256"])
    monkeypatch.setattr(p, "WINDOW_SHA", p.sha(b"for test"))
    (tmp_path / "MSVCP140.dll").write_bytes(b"wrong")
    with pytest.raises(ValueError, match="DLL SHA"):
        p.stage(tmp_path, archive, tmp_path)
    assert not (tmp_path / "program/window-test.json").exists()


@pytest.mark.parametrize("failed", ["", "window", "poll", "tasks"])
def test_full_flow_is_isolated_and_only_uses_new_evidence(tmp_path, monkeypatch, failed):
    import json
    from types import SimpleNamespace

    reports = tmp_path / "reports"
    reports.mkdir()
    expected = (Path(__file__).resolve().parents[1] / p.WINDOW).read_bytes().replace(b"\r\n", b"\n")
    monkeypatch.setenv("CLAUDE_RELAY_HOME", "forbidden")
    monkeypatch.setenv("WEBOT_OWNER_LEASE", "old")
    monkeypatch.setenv("RELAY_TOKEN", "old")
    monkeypatch.setenv("WEBVIEW2_USER_DATA_FOLDER", "old")
    monkeypatch.setenv("HTTPS_PROXY", "old")
    monkeypatch.setattr(p.sys, "executable", str(tmp_path / "python.exe"))
    (tmp_path / "pythonw.exe").touch()
    seen = []

    def stage(root, *args):
        window = root / "source" / p.WINDOW
        window.parent.mkdir(parents=True)
        window.write_bytes(expected)
        (root / "program").mkdir()
        return {}

    def simulate(cmd, *, cwd, env, **kw):
        assert "forbidden" not in env.values() and "old" not in env.values()
        assert Path(env["CLAUDE_RELAY_HOME"]).parent == cwd.parent
        assert Path(env["WEBOT_ENV_FILE"]).read_bytes() == b""
        if cmd[-1] == "--scheduled":
            assert cmd == [p.sys.executable, "-I", "-B", "-X", "utf8", "tools/desktop_restart.py", "--scheduled"]
            text = FULL.replace(TASKS[-1], "") if failed == "tasks" else FULL
            seen.append("restart")
            return SimpleNamespace(returncode=0, stdout=text.encode())
        report = Path(cmd[-1])
        assert report.parent == reports and not report.exists()
        frozen = cwd.name == "program"
        if frozen:
            assert cmd[0] == str(cwd / "webot.exe")
        else:
            assert Path(cmd[0]).name == "pythonw.exe" and cmd[-3] == "desktop.py"
            assert (cwd / p.WINDOW).read_bytes() == (expected if cwd.name == "source" else p.adapt_window(expected))
            assert (cwd.parent / "source" / p.WINDOW).read_bytes() == expected
        seen.append(report.stem)
        if cmd[-2] == "--offline-selftest":
            data = dict(SELFTEST, ok=True, frozen=frozen, polled=failed == "poll")
            if frozen:
                data.update(ui=UI, native_files=6)
        else:
            assert cmd[-2] == "--offline-window-test"
            if cwd.name == "source":
                data = dict(ok=False, frozen=False, error="RuntimeError")
            else:
                data = dict(WINDOW, ok=True, frozen=frozen)
                if not (failed == "window" and cwd.name == "adapted"):
                    report.with_suffix(".png").write_bytes(b"\x89PNG\r\n\x1a\n" + bytes(10000))
        report.write_text(json.dumps(data), "utf-8")
        return SimpleNamespace(returncode=int(not data["ok"]))

    monkeypatch.setattr(p, "stage", stage)
    monkeypatch.setattr(p.subprocess, "run", simulate)
    code = p.run(SimpleNamespace(scheduled=True, archive=None, dll_dir=None), reports)
    summary = json.loads((reports / "summary.json").read_text("utf-8"))
    assert code == int(bool(failed)) and summary["probe_completed"] is (not failed)
    assert summary["production_equivalence"] is None
    if failed == "poll":
        assert seen == ["source-selftest"]
    elif failed == "tasks":
        assert summary["pending_tasks"] == [B] and seen[-1] == "restart"
    else:
        assert seen == ["source-selftest", "source-window", "exe-selftest", "exe-window", "restart",
                        "adapted-selftest", "adapted-window"]
        result = (reports / "summary.md").read_text("utf-8")
        assert result.count("edgechromium") == (1 if failed else 2)
        assert "原版源码" in result and "未测" in result


def test_inputs_must_stay_in_the_disposable_kit(tmp_path):
    kit = tmp_path / "webot-probe-A-example"
    dlls = kit / "dll"
    dlls.mkdir(parents=True)
    archive = kit / "acceptance.zip"
    archive.touch()
    for name in p.DLLS:
        (dlls / name).touch()
    assert p.isolated_inputs(kit, tmp_path) == (archive, dlls)
    with pytest.raises(ValueError):
        p.isolated_inputs(kit, tmp_path.parent)
    with pytest.raises(ValueError):
        p.isolated_inputs(tmp_path / "checkout", tmp_path)


def test_reparse_point_input_cannot_redirect_reads(tmp_path, monkeypatch):
    from types import SimpleNamespace

    kit = tmp_path / "webot-probe-A-linked"
    monkeypatch.setattr(Path, "lstat", lambda x: SimpleNamespace(st_mode=0, st_file_attributes=1024))
    with pytest.raises(ValueError, match="linked"):
        p.isolated_inputs(kit, tmp_path)


def test_restart_timeout_reports_only_unpaired_fixture_tasks(tmp_path, monkeypatch):
    def interrupt(*args, **kwargs):
        output = ("unrelated log line\n" + "\n".join(TASKS[:3])).encode()
        raise p.subprocess.TimeoutExpired("scheduled", 1200, output=output)

    monkeypatch.setattr(p.subprocess, "run", interrupt)
    summary = {}
    with pytest.raises(p.subprocess.TimeoutExpired):
        p.restart(tmp_path, True, summary)
    assert summary == {"pending_tasks": [B]}
