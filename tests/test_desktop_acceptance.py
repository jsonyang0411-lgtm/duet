"""Offline acceptance entry points. No task registration or native desktop during pytest."""
import json
import os
import subprocess
import sys
from pathlib import Path
from types import SimpleNamespace

import pytest

from src.web.desktop_window_test import exercise
from tools import desktop_restart as restart

ROOT = Path(__file__).resolve().parents[1]


@pytest.mark.parametrize("mode", ["--offline-window", "--offline-window-test"])
def test_source_refuses_native_window_and_never_falls_through(mode, tmp_path):
    path = tmp_path / "window.json"
    args = [sys.executable, str(ROOT / "desktop.py"), mode]
    assert subprocess.run(args, cwd=tmp_path, timeout=10).returncode == 2
    assert subprocess.run(args + [str(path)], cwd=tmp_path, timeout=10).returncode == 1
    first = path.read_bytes()
    assert json.loads(first) == dict(ok=False, frozen=False, error="RuntimeError")
    assert subprocess.run(args + [str(path)], cwd=tmp_path, timeout=10).returncode == 2
    assert path.read_bytes() == first and list(tmp_path.iterdir()) == [path]


def test_automation_fails_closed_outside_demo():
    calls = []
    with pytest.raises(TimeoutError):
        exercise(lambda js: calls.append(js), timeout=0)
    assert len(calls) == 1 and "离线演示" in calls[0] and "click" not in calls[0]


def test_manual_and_supervisor_restart_with_stale_environment(tmp_path):
    env = dict(os.environ, CLAUDE_RELAY_HOME=str(tmp_path), RELAY_URL="https://example.invalid",
               RELAY_TOKEN="bad", WEBOT_WATCH_LAUNCH="desktop_supervisor", WEBOT_CARD_STYLE="verbose")
    original = tmp_path / "config.json"
    original.write_bytes(b"do not open")
    outcome = subprocess.run([sys.executable, "-I", "-B", "-X", "utf8", str(restart.SCRIPT), "--manual-auto"],
                             cwd=tmp_path, env=env, capture_output=True, timeout=140, check=True)
    assert b"manual A=2 B=2 OK" in outcome.stdout and b"auto A=2 B=2 OK" in outcome.stdout
    assert b"polls=0" in outcome.stdout and b"scheduled" not in outcome.stdout
    assert list(tmp_path.iterdir()) == [original] and original.read_bytes() == b"do not open"


@pytest.mark.parametrize("fail", ["", "register", "run", "exit"])
def test_scheduled_task_is_create_only_scoped_and_removed(fail, tmp_path):
    log = []
    checks = tmp_path / "checks"
    checks.touch()
    p = SimpleNamespace(home=tmp_path, runs=[], repo=tmp_path, raw=b"", state=b"", launcher=b"",
                        feed=SimpleNamespace(last_poll_at=None))
    for name in ["config.json", "agent/watch.json", "data/launcher.json"]:
        (tmp_path / name).parent.mkdir(exist_ok=True)
        (tmp_path / name).touch()

    class Folder:
        def RegisterTaskDefinition(self, name, definition, flags, user, password, logon):
            assert name.startswith("WeBot-Offline-")
            assert (flags, user, password, logon) == (2, "current", None, 3)
            log.append(name)
            if fail == "register":
                raise RuntimeError()
            return SimpleNamespace(Run=self.run, State=3, LastTaskResult=int(fail == "exit"))

        def run(self, args):
            if fail == "run":
                raise RuntimeError()
            with checks.open("a") as fp:
                fp.write("scheduled\n")

        def DeleteTask(self, name, flags):
            assert flags == 0
            log.append(name)

    if fail:
        with pytest.raises(RuntimeError):
            restart.run_task_pair(Folder(), object(), "current", p)
    else:
        restart.run_task_pair(Folder(), object(), "current", p)
        assert p.runs == ["scheduled", "scheduled"]
    assert len(log) == (1 if fail == "register" else 2) and len(set(log)) == 1


def test_native_picker_begins_in_fixture_without_saving(tmp_path):
    from desktop import desktop_window
    options = {}
    def create(**kwargs):
        options.update(kwargs)
        def choose(kind, directory):
            assert kind == 2 and directory == str(tmp_path)
            return [directory]
        return SimpleNamespace(create_file_dialog=choose)
    fake = SimpleNamespace(create_window=create, FOLDER_DIALOG=2)
    desktop_window(fake, "fixture", "http://127.0.0.1:1/", picker_dir=str(tmp_path))
    assert options["min_size"] == (900, 600)
    assert options["js_api"].choose_repository() == str(tmp_path)
    assert list(tmp_path.iterdir()) == []


def test_creator_directory_and_chat_vision_stay_independent_of_the_assistant_runtime(tmp_path):
    # Fresh interpreter: other tests have already loaded the proposal engine.
    code = """
import json, sys
sys.path.insert(0, sys.argv[1])
from src.web import agent_creators
from src.relay import http, peek
from src.wechat import chat_screenshot, cards
cards.summary({"special": {}})
print(json.dumps(sorted(m for m in sys.modules if m.startswith('src.agent.'))))
"""
    modules = subprocess.check_output([sys.executable, "-I", "-B", "-c", code, str(ROOT)],
                                      cwd=tmp_path, timeout=20, text=True)
    assert set(json.loads(modules)) == {"src.agent.watch_instance", "src.agent.heartbeat_io",
                                        "src.agent.creator_fields", "src.agent.phones"}


def test_desktop_bundle_requires_chat_vision_without_agent_business_code():
    from tools.windows_bundle import check_modules

    modules = {"src.web.agent_supervisor", "src.web.server", "src.web.desktop_selftest",
               "src.web.agent_api", "src.web.agent_views", "src.web.agent_creators",
               "src.web.desktop_window_test", "tools.desktop_preview", "src.relay.http",
               "src.relay.agent_events", "src.relay.peek", "src.chat_vision", "src.wechat.wcdb_backend",
               "src.relay.group_naming", "src.wechat.chat_chores",
               "src.wechat.cards", "src.wechat.chat_screenshot", "src.wechat.ocr.win_ocr",
               "src.prm.card_waybill", "src.agent.watch_instance", "src.agent.heartbeat_io",
               "src.agent.creator_fields", "src.agent.phones"}
    assert check_modules(modules | {"src", "src.agent"}) == modules
    with pytest.raises(ValueError, match="src.wechat.chat_screenshot"):
        check_modules(modules - {"src.wechat.chat_screenshot"})
    with pytest.raises(ValueError, match="src.relay.group_naming"):
        check_modules(modules - {"src.relay.group_naming"})
    with pytest.raises(ValueError, match="src.agent.opening"):
        check_modules(modules | {"src.agent.opening"})
    with pytest.raises(ValueError, match="src.agent.tools.wechat_tools"):
        check_modules(modules | {"src.agent.tools.wechat_tools"})


def test_desktop_status_imports_only_shared_agent_modules():
    code = """
import sys
import src.web.agent_api, src.relay.http, src.relay.group_naming
shared = {'src.agent.watch_instance', 'src.agent.heartbeat_io', 'src.agent.creator_fields', 'src.agent.phones'}
assert {m for m in sys.modules if m.startswith('src.agent.')} <= shared
"""
    subprocess.run([sys.executable, "-B", "-c", code], cwd=ROOT, timeout=15, check=True)


@pytest.mark.parametrize("origin, fresh, body, expected", [
    ("http://127.0.0.1:8787", True, b"{}", 200),
    ("http://127.0.0.1:8787", False, b"{}", 409),
    ("http://127.0.0.1:8787", True, b'{"url":"fake"}', 409),
    ("https://other.invalid", True, b"{}", 403),
])
def test_desktop_check_only_signals_local_watcher(tmp_path, monkeypatch, origin, fresh, body, expected):
    from email.message import Message
    from io import BytesIO
    from src.web import agent_api

    headers, responses = Message(), []
    headers["Host"] = "127.0.0.1:8787"
    headers["Origin"] = origin
    headers["Content-Type"] = "application/json"
    headers["Content-Length"] = str(len(body))
    addr = ("127.0.0.1", 8787)
    h = SimpleNamespace(server=SimpleNamespace(server_address=addr), client_address=addr, headers=headers,
                        path="/api/agent/opening", command="POST", rfile=BytesIO(body), wfile=BytesIO(),
                        _forbid_cross_origin=lambda: responses.append(403), send_response=responses.append,
                        send_header=lambda *a: None, end_headers=lambda: None)
    monkeypatch.setattr(agent_api.views, "live", lambda s: dict(fresh=fresh))
    agent_api.handle(h, SimpleNamespace(agent_home=tmp_path))
    assert responses == [expected]
    assert (tmp_path / "opening.request").exists() == (expected == 200)
    assert not (tmp_path / "opening.json").exists()
