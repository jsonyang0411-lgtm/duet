"""Isolated CLI and Windows path checks. No real gallery, model downloads or customer data."""
from __future__ import annotations

import json
import os
import subprocess
import sys
import venv
from pathlib import Path
from types import SimpleNamespace

import pytest

from src.agent.filelock import oscompat
from tools.assistant import bench_hat_daemon as bench, hat_refresh as store
from tools.claude_relay import draft_context as dc


@pytest.mark.parametrize("path", [
    "~/kit/venv/bin/python", r"D:\v\bin\python3", "D:/v/bin/python3.12",
    r"D:\v\Scripts\python.exe", "python", "/bin/pythonw", "x/bin/python3/extra",
])
def test_windows_fallback_matches_worker_without_changing_other_platforms(monkeypatch, path):
    worker = oscompat()
    monkeypatch.delitem(sys.modules, "webot_oscompat")
    monkeypatch.setattr(dc, "os", SimpleNamespace(name="nt"))
    assert dc._venv_python(path) == worker.venv_python(path, windows=True)
    monkeypatch.setattr(dc, "os", SimpleNamespace(name="posix"))
    assert dc._venv_python(path) == path
    monkeypatch.setitem(sys.modules, "webot_oscompat", SimpleNamespace(venv_python=lambda p: "override"))
    assert dc._venv_python(path) == "override"


def kit(root, python):
    root.mkdir()
    for name in store.V2_BASE:
        (root / name).write_text("raise RuntimeError('do not execute')", encoding="utf-8")
    (root / "entries.json").write_text('[{"code":"private-entry"}]', encoding="utf-8")
    config = root.parent / "config.json"
    values = dict(hat_index=str(root), hat_python=str(python), model_pick="private-option")
    config.write_text(json.dumps(dict(draft_context=values, token="private-token")), encoding="utf-8-sig")
    return config


def test_diagnose_cli_is_read_only_and_uses_the_active_generation(tmp_path):
    root = tmp_path / "离线 图库"
    config = kit(root, tmp_path / "missing" / "python")
    folder = root / store.V2 / "gen-abcdefgh"
    folder.mkdir(parents=True)
    for name in store.V2_FILES:
        (folder / name).touch()
    (folder / "entries.json").write_text('[{"code":"private-entry"}, {}]', encoding="utf-8")
    store.atomic(folder / "manifest.json", dict(base=store.stamp(root, store.V2_BASE),
                                               files=store.stamp(folder, store.V2_FILES)))
    store.atomic(folder.parent / "current", folder.name)
    before = {p: p.read_bytes() for p in tmp_path.rglob("*") if p.is_file()}
    child = subprocess.run([sys.executable, "-I", "-B", bench.__file__, "--diagnose"], cwd=tmp_path,
                           env=dict(os.environ, CLAUDE_RELAY_HOME=str(tmp_path)), capture_output=True, timeout=15)
    assert child.returncode == 1 and b"private-" not in child.stdout and not child.stderr
    result = json.loads(child.stdout)
    assert result["config"] == str(config)
    assert result["hat_python"]["status"] == "missing" and not result["hat_python"]["executable"]
    assert result["hat_index"]["entries"] == 2 and result["hat_index"]["active"] == str(folder)
    assert all(result["hat_index"]["files"].values())
    assert before == {p: p.read_bytes() for p in tmp_path.rglob("*") if p.is_file()}
    (folder / "views.json").write_text("bad stamp")
    assert bench.diagnose(config)["hat_index"]["status"] == "invalid_generation"


def test_probe_runs_in_private_venv_without_importing_the_kit(tmp_path, monkeypatch, capsys):
    # A fresh stdlib venv with tiny stand-ins, independent of the developer's packages.
    env = tmp_path / "probe"
    venv.EnvBuilder(with_pip=False, symlinks=os.name != "nt").create(env)
    python = env / ("Scripts/python.exe" if os.name == "nt" else "bin/python")
    packages = next(env.rglob("site-packages"))
    for name in bench.DEPENDENCIES:
        (packages / (name + ".py")).write_text(
            "import os, sys\nassert 'PRIVATE_TOKEN' not in os.environ\n"
            "assert os.environ['HF_HUB_OFFLINE'] == os.environ['HAT_NO_JST'] == '1'\n"
            "print('private-noise')\nprint('private-warning', file=sys.stderr)\n")
    monkeypatch.setenv("PRIVATE_TOKEN", "private-value")
    root = tmp_path / "kit"
    config = kit(root, tmp_path / "missing" / "python")
    assert bench.main(["--diagnose", "--config", str(config), "--python", str(python)]) == 0
    out, err = capsys.readouterr()
    assert "private-" not in out and not err
    report = json.loads(out)
    assert report["ok"] and report["overrides"] == ["hat_python"]
    assert report["raw"]["hat_python"] == report["configured"]["hat_python"] == str(tmp_path / "missing" / "python")
    assert report["hat_python"]["version"] == ".".join(str(i) for i in sys.version_info[:3])
    assert report["hat_python"]["path"] == str(python)
    assert set(report["hat_python"]["imports"].values()) == {"ok"}
    assert not list(packages.rglob("*.pyc"))
    (packages / "PIL.py").unlink()
    (packages / "torch.py").write_text("raise RuntimeError('private-failure')")
    (packages / "numpy.py").write_text("import missing_dependent_module")
    (packages / "open_clip.py").write_text("import socket\nsocket.getaddrinfo('localhost', 0)")
    report = bench.diagnose(config, python=python)
    assert not report["ok"] and "private-" not in json.dumps(report)
    assert report["hat_python"]["imports"] == dict(PIL="missing", numpy="missing_dependency",
                                                   torch="import_failed", open_clip="import_failed")


@pytest.mark.parametrize("content", [
    "private-invalid", '["private-value"]', '{"draft_context":"private-value"}',
    '{"draft_context":{"hat_python":{"token":"private-token"}}}',
    '{"draft_context":{"hat_index":"https://example.invalid?secret=private-token"}}',
    '{"draft_context":{"hat_python":"private-token\\n"}}',
])
def test_bad_configuration_never_logs_values_or_runs_a_probe(tmp_path, monkeypatch, caplog, content):
    monkeypatch.setattr(bench, "_interpreter", lambda _: pytest.fail("should not launch"))
    config = tmp_path / "config.json"
    assert bench.diagnose(config)["error"] == "config_missing"
    config.write_text(content)
    result = bench.diagnose(config)
    assert not result["ok"] and "private-" not in json.dumps(result) + caplog.text


def test_diagnose_without_config_requires_both_explicit_paths(tmp_path):
    config = tmp_path / "missing.json"
    assert bench.diagnose(config, index=tmp_path)["error"] == "config_missing"
    result = bench.diagnose(config, index=tmp_path, python=tmp_path / "missing" / "python")
    assert result["config_missing"] and not result["ok"]
    assert result["hat_python"]["status"] == "missing" and result["hat_index"]["status"] == "missing_files"
    for value in (r"\\host\share\python", "https:/host/private-token", "a?key=private-token"):
        assert bench.diagnose(config, python=Path(value)) == {"ok": False, "error": "invalid_path"}


def test_diagnose_uses_worker_expansion_and_reports_local_errors_separately(tmp_path, monkeypatch):
    monkeypatch.setenv("HOME", str(tmp_path))
    monkeypatch.setenv("USERPROFILE", str(tmp_path))
    config = tmp_path / "config.json"
    config.write_text(json.dumps(dict(draft_context={"hat_python": " ~/kit/bin/python3 ", "hat_index": "~/kit"})))
    def denied(_):
        raise PermissionError("private-error")
    monkeypatch.setattr(bench, "_interpreter", denied)
    result = bench.diagnose(config)
    assert result["raw"]["hat_python"] == " ~/kit/bin/python3 "
    assert result["configured"]["hat_python"] == str(tmp_path / ("kit/Scripts/python.exe" if os.name == "nt"
                                                                  else "kit/bin/python3"))
    assert result["hat_index"]["path"] == str(tmp_path / "kit")
    assert result["hat_python"]["status"] == "unreadable" and "private-" not in json.dumps(result)


@pytest.mark.parametrize("failure", ["launch_failed", "timeout", "incomplete"])
def test_probe_errors_are_redacted_and_bounded(tmp_path, monkeypatch, failure):
    def run(args, **kwargs):
        assert kwargs["timeout"] <= 60 and kwargs["stdin"] == subprocess.DEVNULL
        assert kwargs["stderr"] == subprocess.DEVNULL and "-I" in args and "-B" in args
        if failure == "launch_failed":
            raise OSError("private-launch")
        if failure == "timeout":
            raise subprocess.TimeoutExpired(args, 60, output=b"version 3.12.1\nprivate-output")
        return SimpleNamespace(stdout=b"version private-output\ntorch private-error\n", returncode=0)

    monkeypatch.setattr(bench.subprocess, "run", run)
    root = tmp_path / "kit"
    config = kit(root, sys.executable)
    (root / "entries.json").write_text("private-invalid")
    result = bench.diagnose(config)
    assert not result["ok"] and result["hat_python"]["status"] == failure
    assert result["hat_index"]["status"] == "invalid_entries"
    if failure == "timeout":
        assert result["hat_python"]["version"] == "3.12.1"
    assert "private-" not in json.dumps(result)


def test_legacy_benchmark_never_reads_config_or_probes(tmp_path, monkeypatch):
    calls = []
    monkeypatch.setattr(bench, "run", lambda root, python, out: calls.append((root, python, out.is_dir())))
    monkeypatch.setattr(bench, "diagnose", lambda *a: pytest.fail("unexpected diagnosis"))
    assert bench.main(["--index", str(tmp_path)]) == 0
    assert bench.main(["--index", str(tmp_path), "--python", "custom"]) == 0
    assert calls == [(tmp_path.resolve(), Path(sys.executable).absolute(), True),
                     (tmp_path.resolve(), Path("custom").absolute(), True)]
    for args in ([], ["--index", str(tmp_path), "--config", "unused"]):
        with pytest.raises(SystemExit) as raised:
            bench.main(args)
        assert raised.value.code == 2
