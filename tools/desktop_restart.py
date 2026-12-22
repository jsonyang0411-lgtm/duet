"""P19.2 offline launcher checks. No bot, model, credentials, live port or business loop."""
import argparse
import hashlib
import json
import os
import secrets
import shutil
import subprocess
import sys
import tempfile
import time
import uuid
from contextlib import ExitStack, closing
from pathlib import Path
from types import SimpleNamespace

SCRIPT = Path(__file__).resolve()
ROOT = SCRIPT.parents[1]
PROFILES = {"A": ("ZTO", "a.example", False), "B": ("SF", "b.example", True)}


def require(value, reason):
    if not value:
        raise RuntimeError(reason)


def isolate(home):
    for key in list(os.environ):
        if key.startswith(("RELAY_", "CLAUDE_RELAY_", "WEBOT_")):
            del os.environ[key]
    env = str(home / "empty.env")
    os.environ.update(CLAUDE_RELAY_HOME=str(home), WEBOT_APP_HOME=str(home),
                      WEBOT_ENV_FILE=env, WEBOT_LOCAL_ENV_FILE=env, NO_PROXY="127.0.0.1,localhost")


def fixture(name, port, token):
    courier, domain, enabled = PROFILES[name]
    return dict(account="fixture-" + name, shop="shop-" + name,
                relay_url=f"http://127.0.0.1:{port}", token=token,
                agent=dict(ops_console=dict(enabled=enabled), autonomy=dict(mode="manual"),
                           sample_logistics=dict(default=courier),
                           readonly_browser=dict(allowed_domains=[domain])))


def probe(home, digest, mode):
    """Invoked from a fresh interpreter each time. Only call the read-only watch entry."""
    import re
    require(mode in ("manual", "auto", "scheduled"), "invalid mode")
    home = home.resolve()
    require(home.name in PROFILES and home.parent.name.startswith("webot-restart-"), "fixture directory")
    raw = (home / "config.json").read_bytes()
    require(hashlib.sha256(raw).hexdigest() == digest, "fixture changed")
    config = json.loads(raw)
    match = re.fullmatch(r"http://127\.0\.0\.1:([0-9]+)", config["relay_url"])
    require(match and config == fixture(home.name, int(match[1]), config["token"]), "fixture mismatch")
    isolate(home)
    from src.agent import settings, watch

    st = settings.load()
    courier, domain, enabled = PROFILES[home.name]
    require(st.home == home and st.config == config and st.config_file == home / "config.json"
            and st.sample_logistics["default"] == courier and st.ops_console["enabled"] is enabled
            and st.readonly_browser["allowed_domains"] == [domain]
            and st.config["agent"]["autonomy"]["mode"] == "manual", "effective settings")
    require(watch.main(["--preflight"]) == 0, "watch preflight")
    if mode != "auto":
        from src.agent import watch_instance
        from src.prm import oscompat
        os.environ["WEBOT_WATCH_LAUNCH"] = "fixture-" + mode
        with oscompat.open_lock(st.agent_home / "watch.lock") as lock:
            require(oscompat.try_lock(lock), "unexpected watcher")
            with watch_instance.running(st) as stop:
                require(stop and watch_instance.current(st)["pid"] == os.getpid(), "missing instance")
        require(not watch_instance.current(st), "instance left behind")
    require((home / "config.json").read_bytes() == raw, "config modified")
    with (home / "checks").open("a", encoding="ascii") as fp:
        fp.write(mode + "\n")


# This is the only watch target in the disposable supervisor repository.
# It holds a real lock after preflight but cannot poll, send, start a bot or run a tool.
STUB = """
import ctypes, os, subprocess, sys, time
from pathlib import Path
from types import SimpleNamespace
from . import watch_instance, oscompat
home = Path(os.environ["CLAUDE_RELAY_HOME"])
if home != Path.cwd().parent or os.environ.get("WEBOT_WATCH_LAUNCH") != "desktop_supervisor":
    raise SystemExit(2)
if os.name == "nt" and ctypes.windll.kernel32.GetConsoleWindow():
    raise SystemExit(3)
settings = SimpleNamespace(agent_home=home/"agent", config_file=home/"config.json")
with oscompat.open_lock(settings.agent_home/"watch.lock") as lock:
    if not oscompat.try_lock(lock):
        raise SystemExit(4)
    subprocess.run([sys.executable, "-I", "-B", "-X", "utf8", PROBE, "--probe", str(home), DIGEST, "auto"],
                   timeout=30, check=True, creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0))
    with watch_instance.running(settings) as stop:
        end = time.monotonic()+25
        while time.monotonic() < end and not stop.exists():
            time.sleep(.05)
        if not stop.exists():
            raise SystemExit(5)
"""


def autostart(repo, home):
    from src.web.agent_supervisor import Supervisor

    def no_gateway():
        raise RuntimeError("offline gateway missing")

    manager = Supervisor(repo, home, no_gateway)
    require(Path(manager.repo) == repo and manager.settings()["auto_start_agent"] is True, "launcher")
    manager.run(auto=True)
    try:
        until = time.monotonic() + 35
        while manager.state not in ("running", "backoff", "failed") and time.monotonic() < until:
            time.sleep(.05)
        require(manager.state == "running" and manager.busy(), "auto start failed")
        child = manager.child
    finally:
        stopped = manager.stop(closing=True)
        manager.monitor.join(3)
    require(stopped and child.poll() == 0 and not manager.busy() and not manager.instance(), "stop failed")


def prepare(stack, base, name):
    from src.relay.agent_events import AgentEvents
    from src.relay.http import serve
    from src.web import agent_supervisor as sup
    from src.web.desktop_selftest import closing_server

    home = base / name
    (home / "agent").mkdir(parents=True)
    (home / "empty.env").touch()
    token = secrets.token_hex(32)
    cfg = SimpleNamespace(claude_relay="on", claude_relay_read_chats="*", admin_wxid="fixture-" + name)
    feed = stack.enter_context(closing(AgentEvents(cfg, token, db=str(home / "events.db"))))
    relay = SimpleNamespace(agent_events=feed, features=["chat_peek:1", "agent_send:1", "agent_events:1"])
    server = stack.enter_context(closing_server(serve(relay, "127.0.0.1", 0, token)))
    raw = json.dumps(fixture(name, server.server_port, token)).encode()
    digest = hashlib.sha256(raw).hexdigest()
    (home / "config.json").write_bytes(raw)
    state = json.dumps(dict(cursor=0, source_id=feed.source_id)).encode()
    (home / "agent/watch.json").write_bytes(state)
    repo = home / "fixture"
    package = repo / "src/agent"
    package.mkdir(parents=True)
    for folder in (package, package.parent):
        (folder / "__init__.py").touch()
    for module in (sup.watch_instance, sup.heartbeat_io, sup.oscompat):
        shutil.copy(module.__file__, package)
    (package / "watch.py").write_text(f"PROBE = {str(SCRIPT)!r}\nDIGEST = {digest!r}\n" + STUB, encoding="utf-8")
    (repo / "data").mkdir()
    launcher = json.dumps(dict(agent_repo_dir=str(repo), agent_python=os.path.abspath(sys.executable),
                               auto_start_agent=True)).encode()
    (repo / "data/launcher.json").write_bytes(launcher)
    return SimpleNamespace(name=name, home=home, repo=repo, raw=raw, state=state, digest=digest,
                           launcher=launcher, feed=feed, runs=[])


def verify(p, mode=None):
    if mode:
        p.runs.append(mode)
    require((p.home / "config.json").read_bytes() == p.raw and (p.home / "agent/watch.json").read_bytes() == p.state
            and (p.repo / "data/launcher.json").read_bytes() == p.launcher, "profile modified")
    require(p.feed.last_poll_at is None and (p.home / "checks").read_text().splitlines() == p.runs,
            "poll or missing preflight")


def run_task_pair(folder, definition, user, p):
    """Create only, no trigger or password. Never replace or stop any existing task."""
    name = "WeBot-Offline-" + uuid.uuid4().hex
    print("temporary task", name, flush=True)
    task = folder.RegisterTaskDefinition(name, definition, 2, user, None, 3)  # CREATE, INTERACTIVE_TOKEN
    try:
        for _ in range(2):
            task.Run("")
            deadline = time.monotonic() + 60
            while time.monotonic() < deadline:
                lines = (p.home / "checks").read_text().splitlines()
                if task.State == 3 and len(lines) > len(p.runs):  # TASK_STATE_READY
                    require(task.LastTaskResult == 0, "task returned failure")
                    verify(p, "scheduled")
                    break
                time.sleep(.25)
            else:
                raise TimeoutError("scheduled fixture did not finish")
    finally:
        folder.DeleteTask(name, 0)
        print("deleted temporary task", name, flush=True)


def scheduled_pair(p):
    import win32api
    import win32con
    import win32security
    from win32com.client.dynamic import Dispatch

    python = Path(sys.executable).with_name("pythonw.exe")
    require(python.is_file(), "test interpreter needs pythonw.exe")
    token = win32security.OpenProcessToken(win32api.GetCurrentProcess(), win32con.TOKEN_QUERY)
    try:
        user = win32security.ConvertSidToStringSid(win32security.GetTokenInformation(token, win32security.TokenUser)[0])
    finally:
        token.Close()
    service = Dispatch("Schedule.Service")
    service.Connect()
    definition = service.NewTask(0)
    definition.Principal.UserId = user
    definition.Principal.LogonType = 3
    definition.Principal.RunLevel = 0
    definition.Settings.ExecutionTimeLimit = "PT1M"
    definition.Settings.DisallowStartIfOnBatteries = False
    definition.Settings.StopIfGoingOnBatteries = False
    action = definition.Actions.Create(0)
    action.Path = str(python)
    action.WorkingDirectory = str(p.home)
    action.Arguments = subprocess.list2cmdline(["-I", "-B", "-X", "utf8", str(SCRIPT),
                                               "--probe", str(p.home), p.digest, "scheduled"])
    run_task_pair(service.GetFolder(chr(92)), definition, user, p)


def exercise(base, scheduled):
    isolate(base)
    (base / "empty.env").touch()
    with ExitStack() as stack:
        profiles = [prepare(stack, base, name) for name in PROFILES]
        require(profiles[0].feed.source_id != profiles[1].feed.source_id, "shared source")
        for mode in ("manual", "auto"):
            for _ in range(2):
                for p in profiles:
                    if mode == "manual":
                        subprocess.run([sys.executable, "-I", "-B", "-X", "utf8", str(SCRIPT),
                                        "--probe", str(p.home), p.digest, mode], check=True, cwd=base,
                                       stdout=subprocess.DEVNULL, timeout=40)
                    else:
                        autostart(p.repo, p.home)
                    verify(p, mode)
            print(mode, "A=2 B=2 OK", flush=True)
        if scheduled:
            for p in profiles:
                scheduled_pair(p)
            print("scheduled A=2 B=2 OK", flush=True)
        for p in profiles:
            verify(p)


if __name__ == "__main__":
    sys.path.insert(0, str(ROOT))
    parser = argparse.ArgumentParser()
    action = parser.add_mutually_exclusive_group(required=True)
    action.add_argument("--manual-auto", action="store_true")
    action.add_argument("--scheduled", action="store_true", help="also run temporary Windows on-demand tasks")
    action.add_argument("--probe", nargs=3, help=argparse.SUPPRESS)
    args = parser.parse_args()
    if args.probe:
        probe(Path(args.probe[0]), args.probe[1], args.probe[2])
    else:
        require(not args.scheduled or os.name == "nt", "Windows required")
        with tempfile.TemporaryDirectory(prefix="webot-restart-") as tmp:
            exercise(Path(tmp).resolve(), args.scheduled)
        print("OK config_unchanged=true polls=0 temporary_profiles_removed=true")
