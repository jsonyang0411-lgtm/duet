"""Exercise the actual pytest subprocess on synthetic files, never recurse into the repository."""
import json
import os
from pathlib import Path

import pytest

from tools import run_checks as checks


def test_active_covers_the_original_set(monkeypatch):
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
    with pytest.raises(SystemExit):
        checks.main(["--workers", "0"])


def test_fast_core_and_shards(monkeypatch, capsys):
    names = """repo_invariants run_checks agent_autonomy agent_chat_reuse agent_daily agent_delegation
               agent_fast_tools agent_hat_daemon agent_llm agent_llm_perf agent_llm_stream agent_p13_router
               agent_product_catalog agent_reads_playbook agent_scheduler agent_send_gate agent_send_gate_fixes
               agent_send_target agent_writes agent_writes_bundle agent_writes_door agent_writes_who
               desktop_acceptance web_desktop web_lease""".split()
    expected = {f"tests/test_{name}.py" for name in names}
    assert len(expected) == 25
    for name in ("deploy_tools", "source_desktop", "ipc_auth"):
        path = f"tests/test_{name}.py"
        if (checks.ROOT / path).is_file():
            expected.add(path)
    groups = []
    monkeypatch.setattr(checks, "run", lambda parts, discover: groups.extend(parts) or 0)
    assert checks.main(["--fast", "--workers", "6"]) == 0
    assert len(groups) == 6 and sorted(sum(groups, [])) == sorted(expected)
    assert groups[5] == ["tests/test_web_desktop.py"]
    assert {"tests/test_agent_daily.py", "tests/test_web_lease.py"} <= set(groups[0])
    summary = capsys.readouterr().out
    assert "only the core subset" in summary and "2 slow integration files" in summary
    assert f"Skipped {len(set(checks.files()) - expected)} default files" in summary
    groups.clear()
    assert checks.main(["--fast", "--serial"]) == 0
    assert groups == [sorted(expected)]


def test_fast_missing_core_refuses_to_run(tmp_path, monkeypatch, capsys):
    monkeypatch.setattr(checks, "ROOT", tmp_path)
    with pytest.raises(SystemExit):
        checks.main(["--fast"])
    assert "missing --fast tests" in capsys.readouterr().err


@pytest.mark.parametrize("source, expected", [
    ("src/web/agent_supervisor.py", "web_desktop web_lease"),
    ("src/web/desktop_selftest.py", "desktop_acceptance web_desktop"),
    ("src/web/desktop_window_test.py", "desktop_acceptance web_desktop"),
    ("src/web/server.py", "desktop_acceptance web_desktop"),
    ("src/agent/watch_instance.py", "agent_daily agent_delegation desktop_acceptance web_desktop web_lease"),
    ("src/agent/delegation.py", "agent_delegation"),
    ("src/agent/daily.py", "agent_daily"),
    ("desktop.py", "desktop_acceptance web_desktop"),
    ("tools/deploy_pack.py", "deploy_tools"),
    ("tools/deploy_apply.py", "deploy_tools"),
    ("tools/deploy_assets.py", "deploy_tools deploy_assets"),
    ("tools/assistant/bench_hat_daemon.py", "agent_hat_daemon agent_hat_diagnose"),
    ("tools/claude_relay/draft_context.py", "agent_hat_daemon agent_hat_diagnose"),
])
def test_changed_selects_only_related_files(tmp_path, monkeypatch, source, expected):
    monkeypatch.setattr(checks, "ROOT", tmp_path)
    (tmp_path / "tests").mkdir()
    for name in ("repo_invariants", "agent_reads_playbook", "run_checks", "agent_other", "agent_daily",
                 "agent_delegation", "agent_hat_daemon", "agent_hat_diagnose", "desktop_acceptance",
                 "web_desktop", "web_lease", "deploy_tools", "deploy_assets"):
        (tmp_path / "tests" / f"test_{name}.py").touch()
    monkeypatch.setattr(checks, "changes", lambda ref: {source})
    groups = []
    monkeypatch.setattr(checks, "run", lambda parts, discover: groups.extend(parts) or 0)
    assert checks.main(["--changed", "--serial"]) == 0
    assert groups == [sorted([*checks.LINT, *(f"tests/test_{name}.py" for name in expected.split())])]


def test_new_phase_tests_extend_fast_and_changed_only(tmp_path, monkeypatch):
    monkeypatch.setattr(checks, "ROOT", tmp_path)
    (tmp_path / "tests").mkdir()
    for path in checks.FAST_CORE:
        (tmp_path / path).touch()
    default = checks.files()
    fast = checks.files(fast=True)
    for source, name in (("desktop.py", "source_desktop"), ("src/agent/daily.py", "ipc_auth"),
                         ("tools/deploy_pack.py", "deploy_tools")):
        path = f"tests/test_{name}.py"
        (tmp_path / path).touch()
        assert path in checks.changed_targets({source}, default)
        fast.append(path)
    assert checks.files() == default and checks.files(fast=True) == sorted(fast)
    assert sorted(sum(checks.shards(fast, 6, fast=True), [])) == sorted(fast)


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
