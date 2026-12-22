"""Desktop integration with disposable homes, a real fake child and loopback fixtures only."""
import base64
import concurrent.futures
import http.client
import json
import os
import shutil
import sqlite3
import subprocess
import sys
import threading
import time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from types import SimpleNamespace

import pytest

from src.web import agent_supervisor as sup, agent_views as views, server
from src.agent import watch_instance

SOURCE = "a" * 32
PNG = base64.b64decode("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=")
FAKE = """
import os, sys, time, json
from types import SimpleNamespace
from pathlib import Path
from . import watch_instance, oscompat
home = Path(os.environ["CLAUDE_RELAY_HOME"])
settings = SimpleNamespace(config_file=home/"config.json", agent_home=home/"agent")
lock = oscompat.open_lock(settings.agent_home/"watch.lock")
assert oscompat.try_lock(lock)
assert os.environ["WEBOT_WATCH_LAUNCH"] == "desktop_supervisor"
assert sys.flags.utf8_mode
if os.name == "nt":
    import ctypes
    assert not ctypes.windll.kernel32.GetConsoleWindow()
print("私聊原文 电话 13800138000 sk-test",flush=True)
def daily(enabled, accept):
    if accept():
        status = dict(schema_version=1, state="running", pid=os.getpid(), heartbeat_at=time.time(),
                      mode={"autonomy": "daily" if enabled else "manual"})
        (settings.agent_home/"live_status.json").write_text(json.dumps(status), encoding="utf8")

with watch_instance.running(settings) as flag, watch_instance.daily_listener(daily):
    (home/"started").write_text(os.environ.get("WEBOT_CARD_STYLE",""), encoding="utf8")
    until=time.monotonic()+12
    while not flag.exists() and time.monotonic()<until:
        if (home/"owner-off").exists():
            (home/"owner-off").unlink()
            watch_instance.revoke()
        if (home/"owner-switch").exists():
            (home/"owner-switch").unlink()
            result = watch_instance.request_grant()
            (home/("accepted" if result else "denied")).touch()
        if watch_instance.grant():
            (home/"delegated").touch()
        time.sleep(.01)
    if flag.exists():
        (home/"ended").touch()
lock.close()
"""


@pytest.fixture
def manager(tmp_path, monkeypatch):
    for key in ("RELAY_TOKEN", "RELAY_URL", "WEBOT_BACKUP_DIR"):
        monkeypatch.delenv(key, raising=False)
    repo, home = tmp_path/"repo", tmp_path/"relay"
    runtime = repo / "src/agent"
    runtime.mkdir(parents=True)
    for folder in (runtime, runtime.parent):
        (folder/"__init__.py").touch()
    shutil.copy(watch_instance.__file__, runtime)
    shutil.copy(sup.heartbeat_io.__file__, runtime)
    shutil.copy(sup.oscompat.__file__, runtime)
    (runtime/"watch.py").write_text(FAKE, encoding="utf8")
    (home/"agent").mkdir(parents=True)
    (home/"config.json").write_text('{"agent":{"card_style":"verbose"},"token":"dummy-secret-value"}')
    s = sup.Supervisor(repo, home, lambda: None, probe=lambda *_: SOURCE)
    s.save(dict(agent_python=os.path.abspath(sys.executable), card_style="clean"))
    yield s
    if s.child:
        s.stop(timeout=3)
    s.closing.set()
    if s.monitor:
        s.monitor.join(2)


def wait(check):
    until = time.monotonic()+5
    while time.monotonic() < until:
        if check():
            return
        time.sleep(.02)
    pytest.fail("condition not met")


def test_launch_once_and_cooperative_stop(manager):
    s = manager
    before = s.config_file.read_bytes()
    with concurrent.futures.ThreadPoolExecutor(4) as pool:
        list(pool.map(lambda i: s.start(), range(8)))
    wait(lambda: s.state == "running")
    assert s.busy() and s.child.pid == s.instance()["pid"]
    assert (s.home/"started").read_text() == "clean"
    wait(lambda: s.console)
    assert "13800138000" not in str(s.console)
    with pytest.raises(sup.Problem):
        s.save(dict(agent_python=os.path.abspath(sys.executable)))
    assert s.stop()
    assert not s.busy() and (s.home/"ended").is_file()
    assert not s.instance() and not list(s.agent_home.glob("watch.stop-*"))
    assert s.config_file.read_bytes() == before
    assert "私聊原文" not in (s.agent_home/"watch-console.log").read_text("utf-8")


def test_external_lock_and_matching_instance_are_protected(manager):
    s = manager
    handle = sup.oscompat.open_lock(s.agent_home/"watch.lock")
    try:
        assert sup.oscompat.try_lock(handle)
        s.start()
        assert s.state == "external_running" and not s.child
        with pytest.raises(sup.Problem):
            s.stop()
    finally:
        handle.close()
    record = dict(owner=watch_instance._owner(s,s.repo), pid=os.getpid(), id="a"*32, launch="cmd")
    (s.agent_home/"watch.instance").write_text(json.dumps(record))
    s.start()
    assert s.state == "external_running"
    assert s.stop(closing=True)
    assert not watch_instance.request_file(s,record).exists()


def test_crash_backoff_and_breaker(manager, monkeypatch):
    s = manager
    tick = [1.]
    s.clock = lambda: tick[0]
    launches = []
    def spawn():
        launches.append(tick[0])
        s.child = SimpleNamespace(poll=lambda: 1)
    monkeypatch.setattr(s, "spawn", spawn)
    s.wanted = True
    for now in (1, 2, 6, 7, 8, 22, 23, 24, 200):
        tick[0] = now
        s.tick()
    assert launches == [1, 7, 23]
    assert not s.wanted and s.state == "failed" and "三次" in s.error


def test_restart_never_kills_or_signals_wrong_owner(manager):
    s = manager
    s.child = SimpleNamespace(pid=4321, poll=lambda: None)
    s.instance = lambda: dict(pid=1234, id="b"*32, launch=sup.LAUNCH)
    try:
        assert not s.stop(.05)
        assert not list(s.agent_home.glob("watch.stop-*"))
        with pytest.raises(sup.Problem):
            s.start()
    finally:
        s.child = None


def test_gateway_order_and_source_mismatch(manager, monkeypatch):
    s = manager
    steps = []
    tick = [0.]
    s.clock = lambda: tick[0]
    s.wanted = True
    def probe(*args):
        steps.append("probe")
        if len(steps) == 1:
            raise ConnectionRefusedError()
        return SOURCE
    s.probe = probe
    s.start_gateway = lambda: steps.append("gateway")
    monkeypatch.setattr(s, "spawn", lambda: steps.append("watch"))
    s.tick()
    assert steps == ["probe", "gateway"]
    tick[0] += 2
    s.tick()
    assert steps[-2:] == ["probe", "watch"]
    (s.agent_home / "watch.json").write_text(json.dumps(dict(cursor=1, source_id="c"*32)))
    assert not s.check_link() and "来源" in s.link["reason"]


@pytest.mark.parametrize("case", ["ok", "legacy", "no_admin", "mismatch", "poll", "missing", "redirect"])
def test_health_probe_no_redirect_or_proxy(manager, case):
    paths = []

    class Health(BaseHTTPRequestHandler):
        def do_GET(self):
            paths.append(self.path)
            assert self.headers["Authorization"] == "Bearer dummy"
            if len(paths) == 1:
                body = dict(ok=True, agent=dict(source_probe=case != "legacy", source_id=SOURCE,
                                                admin_ref="" if case == "no_admin" else "fake"),
                            features=["agent_events:1", "agent_send:1", "chat_peek:1"])
            else:
                body = dict(probe=True, source_id="b"*32 if case == "mismatch" else SOURCE)
                if case == "poll":
                    body.update(events=[])
            self.send_response({"missing": 404, "redirect": 302}.get(case, 200) if len(paths) == 2 else 200)
            self.end_headers()
            self.wfile.write(json.dumps(body).encode())

    with ThreadingHTTPServer(("127.0.0.1", 0), Health) as httpd:
        thread = threading.Thread(target=lambda: httpd.serve_forever(.01), daemon=True)
        thread.start()
        cfg = dict(relay_url=f"http://127.0.0.1:{httpd.server_port}", token="dummy")
        try:
            if case == "ok":
                assert sup.gateway(cfg, manager.root) == SOURCE
            else:
                with pytest.raises(sup.Problem):
                    sup.gateway(cfg, manager.root)
        finally:
            httpd.shutdown()
            thread.join(2)
    expected = ["/relay/health?source=1"]
    if case not in ("legacy", "no_admin"):
        expected.append("/relay/events?source=1&probe=1&after=-1")
    assert paths == expected
    with pytest.raises(sup.Problem):
        sup.gateway(dict(relay_url="https://example.invalid", token="dummy"), manager.root)


@pytest.mark.parametrize("state", [None, {}, dict(cursor=0), dict(cursor=True, source_id=SOURCE),
                                   dict(cursor=2, source_id=SOURCE, recovery="pending"),
                                   dict(cursor=0, source_id=SOURCE, recent=True)])
def test_incomplete_checkpoint_blocks_start_unchanged(manager, state):
    path = manager.agent_home / "watch.json"
    path.write_bytes(json.dumps(state).encode() if state is not None else b"{")
    before = path.read_bytes()
    assert not manager.check_link() and not manager.unreachable
    assert before == path.read_bytes()
    path.write_bytes(json.dumps(dict(cursor=0, source_id=SOURCE)).encode())
    assert manager.check_link()


def test_lost_checkpoint_prevents_both_launches(manager):
    path = manager.agent_home / "agent.db"
    db = sqlite3.connect(path)
    try:
        db.execute("CREATE TABLE input_versions(source)")
        db.execute("INSERT INTO input_versions VALUES ('watch')")
        db.commit()
    finally:
        db.close()
    before = path.read_bytes()
    manager.probe = lambda *_: pytest.fail("checkpoint must be checked before contacting gateway")
    manager.wanted = True
    manager.tick()
    assert not manager.wanted and manager.state == "failed"
    assert path.read_bytes() == before and not (manager.agent_home / "watch.json").exists()


@pytest.mark.parametrize("error", [ConnectionRefusedError, TimeoutError])
def test_event_interface_unavailable_after_health(manager, monkeypatch, error):
    class Connection:
        def request(self, method, path, headers):
            if path.startswith("/relay/events"):
                raise error()

        def getresponse(self):
            data = dict(ok=True, agent=dict(source_probe=True, source_id=SOURCE, admin_ref="fake"),
                        features=["agent_events:1", "agent_send:1", "chat_peek:1"])
            return SimpleNamespace(status=200, read=lambda _: json.dumps(data).encode())

        def close(self):
            pass

    monkeypatch.setattr(sup.http.client, "HTTPConnection", lambda *a, **kw: Connection())
    with pytest.raises(sup.Problem, match="事件来源"):
        sup.gateway(dict(relay_url="http://127.0.0.1:1234", token="dummy"), manager.root)


def test_timeout_does_not_start_second_gateway(manager):
    def timeout(*_):
        raise TimeoutError()
    manager.probe = timeout
    manager.start_gateway = lambda: pytest.fail("timeout does not mean the port is free")
    manager.wanted = True
    manager.tick()
    assert not manager.wanted and manager.state == "failed"


def test_offline_executable_entry(tmp_path):
    command = [sys.executable, str(Path(sup.__file__).resolve().parents[2] / "desktop.py"), "--offline-selftest"]
    report = tmp_path / "result.json"
    env = dict(os.environ, RELAY_URL="https://example.invalid", RELAY_TOKEN="not-used")
    subprocess.run(command + [str(report)], cwd=tmp_path, timeout=30, env=env, check=True)
    assert json.loads(report.read_text()) == dict(ok=True, frozen=False, dual_probe=True,
                                                  polled=False, stable=True, independent=True)
    for args in ([], [str(report)], [str(tmp_path / "file.env")]):
        assert subprocess.run(command + args, cwd=tmp_path, timeout=10).returncode == 2
    assert list(tmp_path.iterdir()) == [report]


def test_ui_marker_and_fallback(tmp_path):
    repo, exe, bundle = (tmp_path/p for p in ("repo","exe","internal"))
    for root in (repo,exe):
        d = root/"ui/dist"
        d.mkdir(parents=True)
        (d/"index.html").touch()
        (d/"desktop.version").write_text(sup.UI_VERSION)
    assert sup.ui_dir(exe,repo,bundle) == repo/"ui/dist"
    (repo/"ui/dist/desktop.version").write_text("old")
    assert sup.ui_dir(exe,repo,bundle) == exe/"ui/dist"
    (exe/"ui/dist/index.html").unlink()
    assert sup.ui_dir(exe,repo,bundle) == bundle/"ui/dist"


@pytest.fixture
def api(manager, monkeypatch):
    monkeypatch.setattr(server, "_agent", manager)
    with ThreadingHTTPServer(("127.0.0.1", 0), server._UIHandler) as httpd:
        thread = threading.Thread(target=lambda: httpd.serve_forever(.02), daemon=True)
        thread.start()
        def call(path, body=None, **headers):
            c = http.client.HTTPConnection("127.0.0.1",httpd.server_port,timeout=5)
            try:
                c.request("GET" if body is None else "POST", "/api/agent/"+path,
                          body=None if body is None else json.dumps(body),headers={"Content-Type":"application/json",**headers})
                r = c.getresponse()
                data = r.read()
                return r.status, json.loads(data) if "application/json" in r.headers["Content-Type"] else data
            finally:
                c.close()
        yield call
        httpd.shutdown()
        thread.join(2)


def test_safe_methods_and_settings(manager, api):
    before = manager.config_file.read_bytes()
    assert api("live",Origin="http://127.0.0.1:8080")[0] == 403
    assert api("live",Host="foreign.invalid")[0] == 403
    assert api("start")[0] == 405
    assert api("cards",{})[0] == 405
    assert api("approve",{})[0] == 405
    assert api("delegation",{"enabled": True})[0] == 405
    assert api("settings",{"delegated": True})[0] == 409
    for obj in (dict(mode="full"),dict(auto_start_agent=1),dict(agent_python="/bin/sh"),
                dict(quiet_hours={"enabled":True,"start":"01:00","end":"01:00"})):
        assert api("settings",obj)[0] == 409
    assert api("settings",dict(auto_start_agent=False))[1]["card_style"] == "clean"
    assert not api("settings")[1]["auto_start_agent"]
    assert "dummy-secret-value" not in str(api("settings"))
    assert api("upgrade/check",{})[1]["compatible"]
    assert before == manager.config_file.read_bytes()
    assert not (manager.agent_home/"agent.db").exists()


def test_api_start_restart_stop(api, manager):
    assert api("start",{})[0] == 200
    wait(lambda: manager.state == "running")
    first = manager.instance()["id"]
    assert api("restart",{})[0] == 200
    wait(lambda: manager.state == "running")
    assert manager.instance()["id"] != first
    assert api("stop",{})[0] == 200 and not manager.busy()


def test_cards_images_and_pipeline(manager, api):
    home = manager.agent_home
    d = home/"workspace/outbox"
    d.mkdir(parents=True)
    (d/"hat.png").write_bytes(PNG)
    (d/"bad.png").write_bytes(b"<script>")
    (home/"private.png").write_bytes(PNG)
    files = ["outbox/hat.png","outbox/../private.png", str(home/"private.png"), "outbox/bad.png"]
    try:
        (d/"link.png").symlink_to(home/"private.png")
        files.append("outbox/link.png")
    except OSError:
        pass
    path = home/"agent.db"
    with sqlite3.connect(path) as c:
        c.execute("CREATE TABLE items(bundle,n,kind,title,lines,images,payload,state,result,created_at,updated_at)")
        for n, state, ago in [(5,"proposed",0),(6,"done",0),(7,"proposed",90000)]:
            c.execute("INSERT INTO items VALUES(?,?,?,?,?,?,?,?,?,?,?)",(n,1,"order","预览寄样","[]",json.dumps(files),
                      '{"secret":"notvisible"}',state,"",time.time()-ago,time.time()))
    c.close()
    with sqlite3.connect(home/"dossiers.db") as c:
        c.executescript("CREATE TABLE creators(id,name,merged_into);INSERT INTO creators VALUES(1,'测试',NULL);"
                        "CREATE TABLE deals(id,creator_id,stage,live_date,issues,next_action_at,updated_at,signed_at,live_at);")
        c.execute("INSERT INTO deals VALUES(1,1,'scheduled',?,'待核价',0,0,0,0)",(time.strftime("%Y-%m-%d"),))
    c.close()
    before = path.read_bytes()
    with views.db(path) as ro, pytest.raises(sqlite3.OperationalError):
        ro.execute("DELETE FROM items")
    listing = api("cards")[1]
    assert len(listing["waiting"]) == 1 and len(listing["recent"]) == 2
    assert listing["operations"]["risks"][0]["issue"] == "待核价"
    assert listing["operations"]["risks"][0]["creator_id"] == 1
    detail = api("cards/5")[1]
    assert len(detail["images"]) == 2 and "notvisible" not in str(detail)
    assert api("asset?card=5&idx=0") == (200, PNG)
    for query in ("card=5&idx=1","card=5&idx=2","card=5&idx=-1","card=5&idx=../private.png","card=5&idx=0&path=x",
                  "card=5&idx=0&idx=0","card=9&idx=0"):
        assert api("asset?"+query)[0] == 404
    assert path.read_bytes() == before


def test_heartbeat_busy_read_never_reuses_last_good_status(tmp_path, monkeypatch):
    s = SimpleNamespace(agent_home=tmp_path, child=SimpleNamespace(pid=42))
    path = tmp_path / "live_status.json"
    data = dict(schema_version=1, state="running", pid=42, heartbeat_at=time.time())
    path.write_text(json.dumps(data))
    original = Path.open
    attempts = []

    def busy(p, *args, **kwargs):
        if p == path:
            attempts.append(p)
            if len(attempts) != 3:
                raise PermissionError(13, "busy")
        return original(p, *args, **kwargs)

    with monkeypatch.context() as patch:
        patch.setattr(Path, "open", busy)
        assert sup.Supervisor._healthy_for_grant(s)
        assert not sup.Supervisor._healthy_for_grant(s)
        assert 4 <= len(attempts) <= 8
    for raw in ("{", "[]", json.dumps(dict(data, schema_version=2)), json.dumps(dict(data, stage="degraded"))):
        path.write_text(raw)
        assert not sup.Supervisor._healthy_for_grant(s)


def test_heartbeat_limit_applies_to_the_bytes_read(tmp_path):
    path = tmp_path / "live_status.json"
    raw = b'{"schema_version":1}'
    path.write_bytes(raw)
    assert views.heartbeat_io.read_snapshot(path, len(raw)) == {"schema_version": 1}
    path.write_bytes(raw + b" ")
    with pytest.raises(ValueError):
        views.heartbeat_io.read_snapshot(path, len(raw))


def test_lost_heartbeat_and_trace_filter(manager,api):
    manager.state="external_running"
    data = dict(schema_version=1,state="running",day=time.strftime("%Y-%m-%d"), heartbeat_at=time.time()-16,
                recent=[dict(id="job-1",chat_name="测试群",summary="测试",at=time.time(),card_id=5001,status="slow",
                             secret="private",spans=[dict(tool="hat_match",label="按图认款",args="private",duration_ms=3)])],
                active_jobs=[dict(chat_name="13800138000",text="private")])
    path = manager.agent_home/"live_status.json"
    path.write_text(json.dumps(data))
    assert not api("live")[1]["fresh"]
    data.update(heartbeat_at=time.time())
    path.write_text(json.dumps(data))
    status = api("live")[1]
    assert status["fresh"] and "13800138000" not in str(status) and "private" not in str(status)
    assert not api("traces?status=error")[1]["records"]
    for word in ("%235001","hat_match","%E6%B5%8B%E8%AF%95"):
        result = api("traces?q="+word+"&status=slow")[1]
        assert len(result["records"]) == 1 and "private" not in str(result)
    assert api("logs?console=1")[0] == 200


def test_incompatible_gateway_does_not_launch_again(manager, monkeypatch):
    s = manager
    s.wanted = True
    s.probe = lambda *_: "c"*32
    (s.agent_home/"watch.json").write_text(json.dumps(dict(cursor=1, source_id=SOURCE)))
    s.start_gateway = lambda: pytest.fail("must not launch over another gateway")
    monkeypatch.setattr(s, "spawn", lambda: pytest.fail("unexpected child"))
    s.tick()
    assert not s.wanted and s.state == "failed" and "来源" in s.error


def test_windows_no_console_launch_contract(manager, monkeypatch):
    import io
    s = manager
    called = {}
    def run(args, **kwargs):
        called.update(args=args, **kwargs)
        return SimpleNamespace(stdout=io.StringIO("ModuleNotFoundError: hidden-name"))
    monkeypatch.setattr(sup, "FLAGS", 0x08000000)
    monkeypatch.setattr(sup.subprocess, "Popen", run)
    s.spawn()
    s.child = None
    wait(lambda: s.console)
    assert called["args"] == [s.python, "-X", "utf8", "-m", "src.agent.watch"]
    assert called["creationflags"] == 0x08000000 and called["cwd"] == s.repo
    if os.name == "nt" and sys.prefix != sys.base_prefix:
        assert called["executable"] == sys._base_executable
        assert called["env"]["__PYVENV_LAUNCHER__"] == sys.executable
    else:
        assert called["executable"] is None
    assert called["env"]["PYTHONUTF8"] == "1" and called["env"]["WEBOT_CARD_STYLE"] == "clean"
    assert "缺少运行依赖" in s.console[-1] and "hidden-name" not in s.console[-1]


def test_desktop_close_waits_before_gateway(manager,monkeypatch):
    order=[]
    monkeypatch.setattr(server,"_agent",manager)
    monkeypatch.setattr(server,"signal_shutdown",lambda:order.append("shutdown"))
    monkeypatch.setattr(server._bot_control,"is_running",lambda:True)
    monkeypatch.setattr(server,"_stop_bot",lambda:order.append("gateway"))
    monkeypatch.setattr(manager,"stop",lambda closing:False)
    assert not server.close_desktop() and not order
    monkeypatch.setattr(manager,"stop",lambda closing:order.append("child") or closing)
    assert server.close_desktop() and order == ["child","shutdown","gateway"]


def test_read_only_check_and_saved_config_conflict(manager,api):
    manager.config_file.write_text('{"token":"never-echo-this-secret","agent":{}}')
    manager.launcher.write_text('{"other":"preserve"}')
    response=api("upgrade/check",{})[1]
    assert response["changed"] and response["config_changed"] and "never-echo" not in str(response)
    assert api("settings",{"card_style":"compact"})[0]==409
    assert json.loads(manager.launcher.read_text())=={"other":"preserve"}


def test_log_projection_and_bound(manager,api):
    import io
    s=manager
    s.output(SimpleNamespace(stdout=io.StringIO("private-content\n"*510+"收件状态待核对，暂停手动处理\n")))
    assert len(s.console)==500
    assert not api("logs")[1]["console"]
    lines = api("logs?console=1")[1]["console"]
    assert len(lines)==200 and "private-content" not in str(lines) and "暂停手动处理" in lines[-1]


def test_native_grant_lifecycle(manager):
    from desktop import desktop_window

    s = manager
    old = s.config_file.read_bytes(), s.launcher.read_bytes()
    s.start()
    wait(lambda: s.state == "running")
    instance = s.delegation_target()
    assert instance and not s.delegated()
    options = {}
    answers = []
    origin = "http://127.0.0.1:7327"
    window = SimpleNamespace(get_current_url=lambda: origin + "/",
                             create_confirmation_dialog=lambda *args: answers.pop(0))

    def create(**kwargs):
        options.update(kwargs)
        return window

    desktop_window(SimpleNamespace(create_window=create), "fixture", origin, supervisor=s)
    control = options["js_api"].set_delegation
    assert not control("yes")
    answers.extend([True, False, True, True])
    assert not control(True)  # no heartbeat
    path = s.agent_home / "live_status.json"
    path.write_text(json.dumps(dict(schema_version=1, state="running", pid=s.child.pid, heartbeat_at=time.time())))
    assert not control(True) and not s.delegated()
    assert control(True)
    wait(lambda: (s.home/"delegated").exists())
    assert s.status()["delegated"]
    assert s.granted not in str(views.live(s))
    first = s.granted
    assert control(False) and not s.delegated() and not s.lease.exists()
    assert control(True) and s.granted != first
    assert not answers and s.stop()
    assert not s.status()["delegated"] and not s.lease.exists()
    s.start()
    wait(lambda: s.state == "running")
    assert not s.set_delegation(instance) and not s.granted
    assert old == (s.config_file.read_bytes(), s.launcher.read_bytes())


@pytest.mark.parametrize("why", ["stale", "expired", "revoked", "source"])
def test_lease_cannot_resurrect(manager, why):
    s = manager
    s.start()
    wait(lambda: s.state == "running")
    with s.lock:
        path = s.agent_home / "live_status.json"
        path.write_text(json.dumps(dict(schema_version=1, state="running", pid=s.child.pid, heartbeat_at=time.time())))
        assert s.set_delegation(s.delegation_target())
        s.renew_at = 0
        s.tick()
        assert s.renew_at > 0 and s.delegated()
        s.renew_at = 0
        if why == "stale":
            path.unlink()
        elif why == "expired":
            data = json.loads(s.lease.read_text())
            s.lease.write_text(json.dumps(dict(data, until=watch_instance.lease_clock() - 1)))
        elif why == "revoked":
            (s.lease.parent / s.granted).touch()
        else:
            s.link["ok"] = False
            s.last_probe = s.clock()
        s.tick()
        assert not s.granted and not s.lease.exists()


@pytest.mark.parametrize("persistent", [False, True])
def test_withdraw_denies_before_retrying_a_busy_lease(manager, tmp_path, monkeypatch, persistent):
    s = manager
    s.lease = tmp_path / "lease.json"
    instance, token = "a"*32, "b"*32
    s.bound, s.granted = instance, token
    s.renew()
    assert watch_instance.read_grant(s.lease, instance) == token
    unlink = Path.unlink
    attempts = []

    def busy(path, **kwargs):
        if path == s.lease:
            if attempts:
                assert not watch_instance.read_grant(path, instance)
            attempts.append(path)
            if persistent or len(attempts) == 1:
                raise PermissionError("reader still open")
        return unlink(path, **kwargs)

    with monkeypatch.context() as patch:
        patch.setattr(Path, "unlink", busy)
        s.withdraw()
    assert 1 < len(attempts) <= 6
    assert not s.granted and not s.bound and s.lease.exists() == persistent
    assert not watch_instance.read_grant(s.lease, instance)


@pytest.mark.parametrize("python", [os.path.abspath(sys.executable)] + (
    ["/usr/bin/python3"] if sys.platform == "darwin" and Path("/usr/bin/python3").is_file() else []))
def test_wechat_request_crosses_the_real_child_boundary(manager, python):
    s = manager
    s.save(dict(agent_python=python))
    s.start()
    wait(lambda: s.state == "running")
    (s.home/"owner-switch").touch()
    wait(lambda: (s.home/"denied").exists())  # no heartbeat
    assert not s.delegated() and not s.owner_request.exists()
    (s.agent_home/"live_status.json").write_text(json.dumps(
        dict(schema_version=1, state="running", pid=s.child.pid, heartbeat_at=time.time())))
    (s.home/"owner-switch").touch()
    wait(lambda: (s.home/"accepted").exists())
    assert s.status()["delegated"] and not s.owner_request.exists()
    assert s.set_delegation() and not s.delegated()
    assert s.stop()


@pytest.mark.parametrize("why", ["expired", "other", "malformed", "stop", "source", "cancel", "late"])
def test_desktop_discards_invalid_wechat_request(manager, why, monkeypatch):
    s = manager
    s.start()
    wait(lambda: s.state == "running")
    with s.lock:
        path = s.owner_request
        (s.agent_home/"live_status.json").write_text(json.dumps(
            dict(schema_version=1, state="running", pid=s.child.pid, heartbeat_at=time.time())))
        req = dict(instance=s.delegation_target(), token="c"*32, until=watch_instance.lease_clock()+9)
        if why == "expired":
            req["until"] = watch_instance.lease_clock()-1
        elif why == "other":
            req["instance"] = "b"*32
        elif why == "stop":
            s.stopping = True
        elif why == "source":
            monkeypatch.setattr(s, "check_link", lambda: False)
        elif why == "late":
            def slow_check():
                path.unlink()  # the child cancelled during the supervisor probe
                return True
            monkeypatch.setattr(s, "check_link", slow_check)
        path.write_text("{" if why == "malformed" else json.dumps(req))
        if why == "cancel":
            assert s.set_delegation()
        s._wechat_grant()
        assert not s.granted and not path.exists() and not s.lease.exists()
        s.stopping = False


def test_creator_directory_missing_or_legacy_is_read_only(manager, api):
    from src.agent.dossier import Dossiers
    path = manager.agent_home / "dossiers.db"
    assert api("creators")[1] == dict(ok=True, available=False, records=[])
    assert api("creators/5")[0] == 404 and not path.exists()
    assert api("creators", {})[0] == api("creators/1", {})[0] == 405
    assert api("creators", Origin="https://foreign.invalid")[0] == 403
    assert api("creators/1?path=test")[0] == api("creators/1%20or%201")[0] == 404
    store = Dossiers(path)
    try:
        cid = store.create("薄荷", aliases=["小薄荷"])
        store.add_fact(cid, "prefers", "喜欢米色", source="测试", who="店主")
        store.add_history(cid, "return", "退样在途", source="测试")
    finally:
        store.close()
    before = path.read_bytes()
    assert api("creators")[1]["records"][0]["aliases"] == ["小薄荷"]
    record = api(f"creators/{cid}")[1]
    assert record["deals"] == [] and not record["pipeline"]
    assert record["history"][0]["kind"] == "退样" and record["notes"][0]["text"] == "喜欢米色"
    assert path.read_bytes() == before


def test_creator_identity_shared_chats_redaction_and_cooperation(manager, api):
    from src.agent.dossier import Dossiers
    from src.agent.pipeline import SCHEMA
    path = manager.agent_home / "dossiers.db"
    store = Dossiers(path)
    now = time.time()
    ref = "d1"*6
    try:
        cid = store.create("同名测试")
        other = store.create("同名测试", allow_same_name=True)
        obsolete = store.create("已合并达人")
        store.merge(other, obsolete)
        for i in (cid, other):
            store.link_chat(i, ref, "测试合作群", kind="group")
        for kind, value, state in [("dy_uid", "1234567890123456789", "confirmed"),
                                   ("dy_uid", "577777799998888", "heard"),
                                   ("xhs_no", "fake_5566", "checked"), ("xhs_no", "fake_5577", "heard"),
                                   ("ks_no", "other_9999", "rejected"),
                                   ("todo", "核对库存", "heard"), ("promise", "查清再回复", "heard")]:
            store.add_fact(cid, kind, value, source="测试来源", who="店主", state=state)
        store.verify_uid(cid, "1234567890123456789", "operator_confirmed")
        store.add_history(cid, "sample_order", "本地寄样记录", source="私密来源")
        store.add_history(cid, "koulin", "切勿返回", source="私密来源")
        store.db.executescript(SCHEMA)
        with store.db as db:
            db.execute("UPDATE facts SET done_at=? WHERE kind='promise'", (now,))
            db.execute("UPDATE creators SET note=? WHERE id=?", ("备忘 13800138000 wxid_test", cid))
            db.execute("INSERT INTO deal_labels VALUES(?,1,0)", (cid,))
            db.execute("INSERT INTO deals(creator_id,platform,account,stage,created_at,updated_at,order_nos,selected_codes,"
                       "live_date,issues,reviewed_at,net,commission) VALUES (?,'xhs','fake_5566','scheduled',?,?,?,?,?,?,?,?,?)",
                       (cid, now, now, '["YP123456789"]', '["MJ-1"]', "2026-12-25", "核对直播券", now, 580.5, 120))
    finally:
        store.close()
    before = path.read_bytes()
    records = api("creators")[1]["records"]
    assert {r["id"] for r in records} == {cid, other}
    summary = next(r for r in records if r["id"] == cid)
    assert summary["active"] == 1 and summary["todo"] == 1 and summary["due"] and summary["risk"]
    assert set(summary["platforms"]) == {"抖音", "小红书"} and summary["stage"] == "已排期"
    data = api(f"creators/{cid}")[1]
    assert data["conflicts"] == ["小红书号"]
    assert next(a for a in data["accounts"] if a["main"])["tail"] == "…6789"
    assert data["links"][0]["shared"] and len(data["tasks"]) == 1
    deal = data["deals"][0]
    assert deal["orders"] == 1 and deal["selected"] == ["MJ-1"] and deal["shipped"] == []
    assert deal["net"] == 580.5 and deal["commission"] == 120 and deal["date"] == "2026-12-25"
    assert not api(f"creators/{other}")[1]["deals"] and api(f"creators/{obsolete}")[0] == 404
    for secret in (ref, "fake_5566", "13800138000", "wxid_test", "切勿返回", "YP123456789", "私密来源",
                   "1234567890123456789", "查清再回复", "…9999"):
        assert secret not in str([records, data])
    assert path.read_bytes() == before
