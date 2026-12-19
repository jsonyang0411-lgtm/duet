"""Offline upgrade checks. No real downloads, Windows processes or business data."""
import codecs
import json
import os
import subprocess
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import Mock

import pytest

from agent_wechat_support import FakeRelay, make_env
from src.agent import settings, watch, watch_instance
from src.agent.filelock import TryLock
from tools.agent import upgrade as u
from tools.agent import upgrade_watch as control


@pytest.fixture
def config(tmp_path, monkeypatch):
    monkeypatch.setenv("CLAUDE_RELAY_HOME", str(tmp_path))
    path = tmp_path / "config.json"
    path.write_text(json.dumps({"agent": {"pipeline": {"enabled": True}, "readonly_browser": {
        "allowed_domains": ["demo.feishu.cn", "DOCS.QQ.COM"]}}, "custom": ["样例", 17]}), encoding="utf-8")
    return path


def test_validate_accepts_bom_and_absent_allowlist_without_adding_domains(config):
    assert u.validate(codecs.BOM_UTF8 + config.read_bytes()) is None
    assert u.validate(b"{}") is None


@pytest.mark.parametrize("bad", [b"null", b'{"agent":1}', b'{"agent":{},"agent":{}}',
                                 b'{"agent":{"readonly_browser":{"allowed_domains":["*"]}}}', b"["])
def test_bad_config_refused(bad):
    with pytest.raises(u.UpgradeError):
        u.validate(bad)


def test_config_change_is_not_clobbered(config):
    raw = config.read_bytes()
    config.write_bytes(b"{}")
    with pytest.raises(u.UpgradeError, match="变化"):
        u.unchanged(config, raw)
    assert config.read_bytes() == b"{}"


def test_real_dual_check_uses_non_polling_probe(tmp_path, monkeypatch):
    relay = FakeRelay().start()
    try:
        monkeypatch.setenv("CLAUDE_RELAY_HOME", str(tmp_path))
        monkeypatch.delenv("RELAY_URL", raising=False)
        monkeypatch.delenv("RELAY_TOKEN", raising=False)
        st, _ = make_env(tmp_path, relay)
        data = json.loads(st.config_file.read_text())
        data["agent"] = {"provider": st.provider}
        st.config_file.write_bytes(json.dumps(data).encode())
        assert not u.verify(st.config_file).readonly_browser["allowed_domains"]
        assert relay.log == [("GET", "/relay/health"), ("GET", "/relay/events")]
    finally:
        relay.stop()


@pytest.fixture
def harness(config, monkeypatch):
    h = SimpleNamespace(active=True, starts=[], stops=[], checks=[], seen=[])
    def check(path):
        h.checks.append(path)
        return settings.load(path)
    def start(guard):
        assert Path(guard).is_dir() and not h.active
        h.starts.append(config.read_bytes())
        h.active = True
        return Mock(poll=lambda: None), "test-launch"
    def stop(st, busy, expected=None):
        assert busy()
        h.stops.append(expected)
        h.active = False
    monkeypatch.setattr(u, "verify", check)
    monkeypatch.setattr(u, "install", lambda: h.seen.append("deps"))
    monkeypatch.setattr(u, "self_test", lambda: h.seen.append("offline"))
    monkeypatch.setattr(u, "busy", lambda st: h.active)
    monkeypatch.setattr(u, "poll", lambda st: 1)
    monkeypatch.setattr(control, "start", start)
    monkeypatch.setattr(control, "stop", stop)
    monkeypatch.setattr(u, "observe", lambda *args: h.seen.append("ready"))
    return h


@pytest.mark.parametrize("running", [True, False])
def test_upgrade_with_or_without_old_watcher(config, harness, running):
    harness.active = running
    original = config.read_bytes()
    u.upgrade(config)
    assert harness.checks == [config, config]
    assert harness.active and harness.starts == [original]
    assert harness.stops == ([None] if running else [])
    assert harness.seen == ["deps", "offline", "ready"]
    assert not list(config.parent.glob("*.candidate"))
    u.upgrade(config)
    assert not list(config.parent.glob("*.bak-*")) and config.read_bytes() == original


@pytest.mark.parametrize("step", ["install", "verify", "self_test"])
def test_fail_before_stop_keeps_service_and_config(config, harness, monkeypatch, step):
    before = config.read_bytes()
    monkeypatch.setattr(u, step, Mock(side_effect=u.UpgradeError(step)))
    with pytest.raises(u.UpgradeError, match=step):
        u.upgrade(config)
    assert config.read_bytes() == before and not harness.stops and harness.active
    assert not list(config.parent.glob("*.candidate"))


def test_failed_handoff_never_relaunches_the_failed_candidate_as_the_old_service(config, harness, monkeypatch):
    before = config.read_bytes()
    monkeypatch.setattr(u, "observe", Mock(side_effect=[u.UpgradeError("poll"), None]))
    with pytest.raises(u.UpgradeError, match="poll"):
        u.upgrade(config)
    assert config.read_bytes() == before
    assert harness.starts == [before] and harness.stops == [None, "test-launch"]
    assert not harness.active and not list(config.parent.glob("*.restore"))


def test_preflight_detects_concurrent_editor(config, harness, monkeypatch):
    monkeypatch.setattr(u, "self_test", lambda: config.write_bytes(b"{}"))
    with pytest.raises(u.UpgradeError, match="变化"):
        u.upgrade(config)
    assert harness.active and not harness.stops and config.read_bytes() == b"{}"


def test_cooperative_stop_is_scoped_to_one_run(config, monkeypatch):
    st = settings.load(config)
    settings.prepare(st)
    monkeypatch.setenv("WEBOT_WATCH_LAUNCH", "once")
    with watch_instance.running(st) as stop:
        first = watch_instance.current(st)
        assert first["pid"] == os.getpid() and not stop.exists()
        with pytest.raises(u.UpgradeError, match="窗口已变化"):
            control.stop(st, lambda: True, expected="other")
        control.stop(st, lambda: not stop.exists(), expected="once")
        assert stop.exists()
    assert not stop.exists() and watch_instance.current(st) is None
    with watch_instance.running(st) as second:
        assert second != stop and not second.exists()


def test_watcher_honours_stop_between_steps(tmp_path, monkeypatch):
    monkeypatch.setattr(watch.hat_sync, "create", lambda *a: None)
    flag = tmp_path / "stop"
    w = SimpleNamespace(settings=None, stopping=False, upgrade_stop=flag, log=Mock(),
                        step_safely=Mock(side_effect=flag.touch), shutdown=Mock())
    watch.Watcher.serve(w)
    w.step_safely.assert_called_once()
    w.shutdown.assert_called_once_with(wait=True)
    assert w.stopping


def test_locks(config):
    st = settings.load(config)
    lock = TryLock(st.agent_home / "watch.lock")
    assert not u.busy(st)
    assert lock.acquire()
    try:
        assert u.busy(st)
    finally:
        lock.release()
    assert not u.busy(st)


def test_only_original_dedicated_launcher_matches():
    launcher, python = Path("/we bot/start-agent-watch.cmd"), Path("/py/python.exe")
    cmd = dict(ProcessId=50, Name="cmd.exe", CommandLine=f'cmd.exe /d /s /c ""{launcher}""')
    py = dict(ProcessId=51, Name="python.exe", ExecutablePath=str(python), ParentProcessId=50,
              CommandLine='"python" -X utf8 -m src.agent.watch')
    assert control.identify([py, cmd], launcher, python) == (51, 50)
    assert not control.identify([py, cmd, dict(py, ProcessId=52)], launcher, python)
    assert not control.identify([py, cmd], Path("/other/start-agent-watch.cmd"), python)
    assert not control.identify([dict(py, CommandLine=py["CommandLine"]+" --check"), cmd], launcher, python)
    assert not control.identify([py, cmd], launcher, Path("/other/python.exe"))


@pytest.mark.parametrize("other", [False, True])
def test_shared_console_never_receives_signal(other):
    kernel = Mock()
    def processes(ids, n):
        group = [55, 56, os.getpid()] + ([57] if other else [])
        ids[:len(group)] = group
        return len(group)
    kernel.GetConsoleProcessList.side_effect = processes
    assert control.interrupt((55, 56), kernel) == (not other)
    assert kernel.GenerateConsoleCtrlEvent.called == (not other)


@pytest.mark.parametrize("fault", ["stale", "restarted", "other", "ok"])
def test_stability_needs_same_launch_and_new_poll(config, monkeypatch, fault):
    st = settings.load(config)
    record = {"launch": "abc", "pid": 72, "id": "one"}
    after = dict(record, id="two") if fault == "restarted" else record
    monkeypatch.setattr(watch_instance, "current", Mock(side_effect=[record, record, after]))
    monkeypatch.setattr(u, "busy", lambda st: True)
    monkeypatch.setattr(u, "poll", Mock(side_effect=[10, 11, 11 if fault == "stale" else 20]))
    clock = Mock()
    monkeypatch.setattr(u, "time", clock)
    clock.strftime.return_value = "t"
    window = Mock(poll=lambda: None)
    if fault == "ok":
        u.observe(st, window, "abc", 9)
        assert sum(c.args[0] for c in clock.sleep.call_args_list) == 60
    else:
        with pytest.raises(u.UpgradeError):
            u.observe(st, window, "other" if fault == "other" else "abc", 9)


@pytest.mark.parametrize("fresh", [True, False])
def test_dependency_install_is_conditional_binary_only(monkeypatch, fresh):
    commands = []
    def run(args, timeout=0):
        commands.append(args)
        missing = fresh and args[:2] == ["-I", "-c"] and not args[-1].startswith("import openpyxl,")
        return subprocess.CompletedProcess(args, int(missing), b"")
    monkeypatch.setattr(u, "run", run)
    u.install()
    installs = [cmd for cmd in commands if "install" in cmd]
    assert len(installs) == (2 if fresh else 0)
    if fresh:
        assert "--only-binary=:all:" in installs[0] and "-c" in installs[0]
        assert installs[1][-1] == "chromium"
    assert all("-I" in cmd for cmd in commands)


def test_isolated_offline_exercise():
    pytest.importorskip("openpyxl")
    pytest.importorskip("playwright.sync_api")
    if u.run(["-I", "-c", "from playwright.sync_api import sync_playwright\n"
              "with sync_playwright() as p: p.chromium.launch(chromium_sandbox=True).close()"]).returncode:
        pytest.skip("requires working isolated Chromium")
    result = u.run(["tools/agent/upgrade.py", "--self-test"])
    assert result.returncode == 0 and "离线自检通过" in result.stdout.decode("utf-8")


def test_preflight_blocks_legacy_gateway_and_unsafe_cursors_before_any_switch(tmp_path, monkeypatch):
    monkeypatch.setenv("CLAUDE_RELAY_HOME", str(tmp_path))
    monkeypatch.delenv("RELAY_URL", raising=False)
    monkeypatch.delenv("RELAY_TOKEN", raising=False)
    relay = FakeRelay().start()
    try:
        st, _ = make_env(tmp_path, relay)
        data = json.loads(st.config_file.read_text())
        data["agent"] = {"provider": st.provider}
        original = json.dumps(data).encode()
        st.config_file.write_bytes(original)
        path = st.agent_home / "watch.json"
        for module, name in ((u, "install"), (u, "activate"), (control, "stop")):
            monkeypatch.setattr(module, name, Mock(side_effect=AssertionError("must stop at preflight")))
        good = relay.source_id
        for source, state in (("", {"cursor": 2}), (good, {"cursor": 2}),
                              (good, {"cursor": 2, "source_id": "b" * 32}),
                              (good, {"cursor": 2, "source_id": good, "recovery": "历史裁剪"}),
                              (good, None)):
            relay.source_id = source
            saved = json.dumps(state).encode() if state else b"{"
            path.write_bytes(saved)
            with pytest.raises(u.UpgradeError, match="preflight"):
                u.upgrade(st.config_file)
            assert st.config_file.read_bytes() == original and path.read_bytes() == saved
            assert not list(st.config_file.parent.glob("*.candidate"))
        path.write_text(json.dumps({"cursor": 2, "source_id": good}), encoding="utf-8")
        u.verify(st.config_file)
        assert relay.log == [("GET", "/relay/health")] * 6 + [("GET", "/relay/events")]
    finally:
        relay.stop()


@pytest.mark.parametrize("shop,courier,domains", [("alpha", "ZTO", ["docs.qq.com"]), ("beta", "SF", ["store.weixin.qq.com"])])
def test_two_machines_keep_their_own_config_and_permissions(config, harness, shop, courier, domains, monkeypatch):
    raw = codecs.BOM_UTF8 + json.dumps({"account": shop, "shop": shop, "courier": courier,
                                       "agent": {"readonly_browser": {"allowed_domains": domains}}}).encode()
    config.write_bytes(raw)
    for _ in range(2):
        u.upgrade(config)
        assert config.read_bytes() == raw and settings.load(config).readonly_browser["allowed_domains"] == domains
    monkeypatch.setattr(u, "verify", Mock(side_effect=u.UpgradeError("stop")))
    with pytest.raises(u.UpgradeError):
        u.upgrade(config)
    assert config.read_bytes() == raw and harness.starts == [raw, raw] and len(harness.stops) == 2


def test_direct_launch_and_upgrade_stop_before_switch_on_incompatible_event_interface(tmp_path, monkeypatch):
    monkeypatch.setenv("CLAUDE_RELAY_HOME", str(tmp_path))
    for key in ("RELAY_URL", "RELAY_TOKEN"):
        monkeypatch.delenv(key, raising=False)
    relay = FakeRelay().start()
    try:
        st, _ = make_env(tmp_path, relay)
        data = json.loads(st.config_file.read_text())
        data["agent"] = {"provider": st.provider}
        original = json.dumps(data).encode()
        st.config_file.write_bytes(original)
        for module, name in ((u, "install"), (control, "stop"), (watch, "Watcher")):
            monkeypatch.setattr(module, name, Mock(side_effect=AssertionError("unexpected activation")))
        for advertised, event_source in [(False, relay.source_id), (True, ""), (True, "b" * 32)]:
            relay.source_probe, relay.event_source = advertised, event_source
            assert watch.main(["--config", str(st.config_file)]) == 1
            with pytest.raises(u.UpgradeError):
                u.upgrade(st.config_file)
            assert st.config_file.read_bytes() == original
            if not advertised:
                assert all(path != "/relay/events" for _, path in relay.log)
    finally:
        relay.stop()


def test_legacy_checkpoint_can_only_enter_deliberate_reconciliation(tmp_path, monkeypatch):
    monkeypatch.setenv("CLAUDE_RELAY_HOME", str(tmp_path))
    for k in ("RELAY_URL", "RELAY_TOKEN"):
        monkeypatch.delenv(k, raising=False)
    relay = FakeRelay().start()
    try:
        st, _ = make_env(tmp_path, relay)
        data = json.loads(st.config_file.read_text())
        data["agent"] = {"provider": st.provider}
        st.config_file.write_bytes(json.dumps(data).encode())
        path = st.agent_home / "watch.json"
        old = b'{"cursor":0}'
        path.write_bytes(old)
        args = ["--config", str(st.config_file)]
        assert watch.main(args) == 1 and path.read_bytes() == old
        busy = TryLock(st.agent_home / "execute.lock")
        assert busy.acquire()
        try:
            assert watch.main(args + ["--reconcile-only"]) == 1 and path.read_bytes() == old
        finally:
            busy.release()
        assert watch.main(args + ["--reconcile-only"]) == 0
        saved = json.loads(path.read_bytes())
        assert saved["recovery"] and saved["source_id"] == relay.source_id
        assert watch.main(args) == 1
        assert all(method == "GET" for method, _ in relay.log)
    finally:
        relay.stop()
