"""Exercise the actual pytest subprocess on synthetic files, never recurse into the repository."""
import json
import os
from pathlib import Path

import pytest

from tools import run_checks as checks


def test_active_and_fast_cover_the_original_set(monkeypatch):
    original = {checks.LINT[0]} | {p.relative_to(checks.ROOT).as_posix() for stem in ("agent", "sample_site")
                                   for p in (checks.ROOT / "tests").glob(f"test_{stem}*.py")}
    assert set(checks.files()) == original | {"tests/test_run_checks.py"}
    groups = []
    monkeypatch.setattr(checks, "run", lambda parts, discover: groups.extend(parts) or 0)
    monkeypatch.setattr(os, "cpu_count", lambda: 24)
    assert checks.main([]) == 0 and len(groups) == 6
    assert sorted(sum(groups, [])) == checks.files()
    assert len({i for i, group in enumerate(groups) for name in group
                if name in checks.SEEDS}) == 4
    groups.clear()
    assert checks.main(["--fast", "--serial"]) == 0
    assert groups == [sorted(set(checks.files()) - checks.SLOW)]
    with pytest.raises(SystemExit):
        checks.main(["--workers", "0"])


def test_changed_includes_lint_and_falls_back(monkeypatch):
    monkeypatch.setattr(checks, "changes", lambda ref: {"src/agent/settings.py"} if ref == "before" else {"CHANGELOG"})
    groups = []
    monkeypatch.setattr(checks, "run", lambda parts, discover: groups.extend(parts) or 0)
    assert checks.main(["--changed", "before", "--workers", "1"]) == 0
    assert groups == [sorted([*checks.LINT, "tests/test_agent_settings.py"])]
    groups.clear()
    assert checks.main(["--changed"]) == 0
    assert sorted(sum(groups, [])) == sorted(set(checks.files()) - checks.SLOW)


def test_changed_module_skip_runs_with_invariants(tmp_path, monkeypatch, capsys):
    monkeypatch.setattr(checks, "ROOT", tmp_path)
    (tmp_path / "tests").mkdir()
    for target in checks.LINT:
        (tmp_path / target).write_text("def test_ok(): pass\n")
    optional = "tests/test_agent_optional.py"
    (tmp_path / optional).write_text("import pytest\nlib = pytest.importorskip('webot_nonexistent_fixture')\n")
    monkeypatch.setattr(checks, "changes", lambda ref: {optional})
    assert checks.main(["--changed", "--workers", "6"]) == 0
    assert "2 passed, 0 failed, 0 errors, 1 skipped" in capsys.readouterr().out


def test_parallel_isolation_failure_propagation_and_serial(tmp_path, monkeypatch, capsys):
    monkeypatch.setattr(checks, "ROOT", tmp_path)
    tests = tmp_path / "tests"
    tests.mkdir()
    for i in range(2):
        (tests / f"test_agent_{i}.py").write_text(
            "import os, json, pathlib, tempfile\n"
            "def test_env():\n"
            "    keys = ['TMPDIR', 'TEMP', 'TMP', 'CLAUDE_RELAY_HOME', 'PYTEST_ADDOPTS']\n"
            "    assert tempfile.gettempdir() == os.environ['TMPDIR']\n"
            f"    pathlib.Path('{i}.json').write_text(json.dumps([os.environ[k] for k in keys]))\n"
            f"    assert {i} == 0, 'broken-shard'\n", encoding="utf-8")
    for workers in (2, 1):
        assert checks.main(["--workers", str(workers)]) == 1
        out = capsys.readouterr().out
        assert "1 passed, 1 failed" in out and "broken-shard" in out
        a, b = (json.loads((tmp_path / f"{i}.json").read_text()) for i in (0, 1))
        assert all((x == y) == (workers == 1) for x, y in zip(a, b))
        assert not Path(a[0]).exists() and not Path(b[0]).exists()


def test_all_uses_directory_discovery_and_respects_ignore(tmp_path, monkeypatch, capsys):
    monkeypatch.setattr(checks, "ROOT", tmp_path)
    tests = tmp_path / "tests"
    tests.mkdir()
    (tests / "conftest.py").write_text("collect_ignore = ['test_ignore.py']\n")
    (tests / "test_ignore.py").write_text("raise AssertionError\n")
    for i in range(4):
        (tests / f"test_other{i}.py").write_text("def test_ok(): pass\n")
    assert checks.main(["--all", "--workers", "2"]) == 0
    assert "4 passed" in capsys.readouterr().out
