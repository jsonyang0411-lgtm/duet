"""Disposable Git repositories, synthetic six-store snapshot and an in-process desktop double.

No real gateway, worker, platform or Windows process is contacted by this suite.
"""
from __future__ import annotations

import json
import os
import shutil
import sys
import time
from pathlib import Path
from types import SimpleNamespace

import pytest

from test_deploy_assets import make_assets
from test_deploy_audit import _event, _item, _send, _sql, _watch, seed
from test_deploy_tools import delivery, fingerprint, invoke, pack_args, verify_args
from tools import deploy_apply as cli, deploy_cutover as cut, deploy_pack as pack, deploy_release as rel


class Desktop:
    def __init__(self, site):
        self.site = site
        self.calls = []
        self.agent = self.gateway = self.open = self.idle = True
        self.count = 1
        self.clock = 1
        self.hung = False

    def inspect(self):
        if not self.open:
            raise ValueError("offline")
        repo = Path(self.site["repo"])
        exe = cli.file_info(Path(self.site["live_exe"]))
        identity = dict(desktop_pid=3, desktop_birth=1, port=7327, relay_port=7000, exe_sha256=exe["sha256"],
                        ui_sha256=cut.ui_digest(repo), paths_sha256="mock", source_sha256="mock")
        return dict(agent=self.agent, gateway=self.gateway, idle=self.idle, pid=self.count, instance=str(self.count),
                    heartbeat=self.clock, poll=self.clock, identity=identity,
                    version=cli.revision(repo, "HEAD")[:7] if self.agent else "")

    def healthy(self):
        assert self.agent and self.gateway
        if not self.hung:
            self.clock += 1
        return self.inspect()

    def stop_agent(self):
        assert self.agent and self.gateway
        self.calls.append("-agent")
        self.agent = False

    def stop_gateway(self):
        assert not self.agent and self.gateway
        self.calls.append("-gateway")
        self.gateway = False

    def stopped(self):
        assert self.open and not (self.agent or self.gateway)

    def offline(self):
        assert not (self.agent or self.gateway)
        return not self.open

    def start_gateway(self):
        self.stopped()
        self.calls.append("+gateway")
        self.gateway = True
        return self.inspect()

    def start_agent(self):
        assert self.gateway and not self.agent
        self.calls.append("+agent")
        self.agent = True
        self.count += 1
        return self.inspect()


@pytest.fixture
def machine(delivery, tmp_path, monkeypatch, request):
    full = getattr(request, "param", "worker") == "full"
    root = tmp_path.resolve()
    source, live, package, old, m = delivery
    repo, out, state = root / "repo", root / "kit", root / "evidence"
    exe = root / "program/webot.exe"
    (exe.parent / "data").mkdir(parents=True)
    (exe.parent / "data/launcher.json").write_text('{"auto_start_agent":false}', "utf-8")
    shutil.copy2(old, exe)
    shutil.copytree(live, repo)
    with (repo / ".git/info/exclude").open("ab") as f:
        f.write(b"\n/ui/dist/\n/native/windows/\n")
    make_assets(repo, monkeypatch)
    if full:
        new = make_assets(root / "release", monkeypatch)
        (new / "ui/dist/assets/test.js").write_bytes(b"new UI")
        (new / "new.exe").write_bytes(b"fake new desktop")
        next((repo / "native/windows").iterdir()).write_bytes(b"prior DLL")
        m = pack.pack(pack_args(source, m["base"], m["target"], out, exe, "full",
                                "--assets-root", str(new), "--target-exe", str(new / "new.exe")))
        monkeypatch.setattr(cli, "runtime", lambda spec: {"python": spec["python"]})
    else:
        shutil.copytree(package, out)
    data = seed(root)
    home, relay, gateway, _ = data
    _item(data, 1, "proposed")
    _item(data, 2, "unknown")
    photo = home / "agent/workspace/example.jpg"
    photo.write_bytes(b"synthetic attachment")
    _sql(home / "agent/agent.db", "UPDATE items SET images=? WHERE id=1", json.dumps([str(photo)]))
    token_file = home / "fixture.txt"
    token_file.write_bytes(b"synthetic only")
    config = home / "config.json"
    config.write_bytes(cli.encoded(dict(json.loads(config.read_bytes()), token_file=str(token_file))))
    location = root / "paths.json"
    location.write_bytes(cli.encoded(dict(python=str(Path(sys.executable).resolve()), relay_db=str(relay),
                                          gateway_config=str(gateway))))
    args = verify_args(out, repo, exe) + ["--site", str(location), "--config-source", str(home / "config.json")]
    if request.node.name.startswith("test_zip"):
        invoke(out, args)
    else:
        assert cli.main(args) == 0
    user = SimpleNamespace(site=location, repo=repo, live_exe=exe, config_source=home / "config.json")
    site = rel.site_for(user)
    desktop = Desktop(site)
    def interact(wait_for, message):
        desktop.open = not desktop.open
        assert wait_for()
    monkeypatch.setattr(cut, "desktop", interact)
    monkeypatch.setattr(cut, "Runtime", lambda bound: desktop)
    checked = []
    monkeypatch.setattr(rel, "check_setup", lambda config, path: checked.append(path))
    if os.getenv("WEBOT_TEST_HEALTH_WAIT") != "1":
        elapsed = [0]
        monkeypatch.setattr(cut, "time", SimpleNamespace(time=time.time,
                            monotonic=lambda: time.monotonic() + elapsed[0],
                            sleep=lambda n: elapsed.__setitem__(0, elapsed[0] + n)))
    common = [*args[1:], "--state-dir", str(state)]
    def run(command="cutover", *extra, confirm=True):
        return cli.main([command, *common, *(["--confirm-" + command] if confirm else []), *extra])
    def journal():
        return cut.load(state, "deployment.json")
    return SimpleNamespace(**locals())


def test_zip_worker(machine):
    x = machine
    before = fingerprint(x.repo)
    assert x.run(confirm=False) == 0
    assert fingerprint(x.repo) == before and not x.state.exists() and not x.desktop.calls
    assert x.run() == 0
    assert x.desktop.calls == ["-agent", "-gateway", "+gateway", "+agent"]
    assert x.checked == [x.repo, x.state / "candidate/source", x.repo]
    result = x.journal()["result"]
    assert result["commit"] == x.m["target"] and result["health_gap_seconds"] >= 60
    assert result["operator_seconds"] is None and result["changes"]["old_unknown"] == 1
    assert result["changes"]["old_proposed"] == 1
    assert cut.frozen(x.site) == x.journal()["freeze"]
    assert (x.state / "review/agent/workspace/example.jpg").read_bytes() == x.photo.read_bytes()
    assert x.run("restore", confirm=False) == 0 and len(x.desktop.calls) == 4
    assert x.run("restore") == 0 and x.journal()["result"]["case"] == "B"
    assert cli.revision(x.repo, "win-worker") == x.m["target"]
    assert cli.revision(x.repo, "HEAD") == x.m["base"]
    assert x.run("restore") == 0 and len(x.desktop.calls) == 8


def test_failure_before_merge(machine, monkeypatch):
    x = machine
    real = cut.backup
    def drift(*args):
        sha = real(*args)
        _event(x.data)
        return sha
    monkeypatch.setattr(cut, "backup", drift)
    with pytest.raises(SystemExit):
        x.run()
    assert x.journal()["step"] == "prepared" and cli.revision(x.repo, "HEAD") == x.m["base"]
    assert x.desktop.calls == ["-agent", "-gateway"]
    assert x.run("restore") == 0 and x.journal()["result"]["case"] == "A"
    assert cli.value(x.repo, "symbolic-ref", "--short", "HEAD") == x.m["branch"]
    assert x.journal()["result"]["changes"]["new_events"] == 1


@pytest.mark.parametrize("machine", ["full"], indirect=True)
def test_interrupted_swap(machine, monkeypatch):
    x = machine
    before = rel.surface(x.site)
    original = Path.rename
    def interrupt(path, dest):
        if dest == x.repo / "native/windows" and path.name == "ready":
            raise OSError("offline test interruption")
        return original(path, dest)
    with monkeypatch.context() as patch:
        patch.setattr(Path, "rename", interrupt)
        with pytest.raises(SystemExit):
            x.run()
    assert x.journal()["step"] == "advanced"
    assert cli.revision(x.repo, "HEAD") == x.m["target"]
    assert not (x.repo / "native/windows").exists()
    assert (x.repo / "ui/dist/assets/test.js").read_bytes() == b"new UI"
    assert x.run("restore") == 0 and x.journal()["result"]["case"] == "B"
    assert rel.surface(x.site) == before and cut.frozen(x.site) == x.journal()["freeze"]
    assert cli.revision(x.repo, "HEAD") == x.m["base"]


@pytest.mark.parametrize("machine", ["full"], indirect=True)
def test_after_new_write(machine):
    x = machine
    before = rel.surface(x.site)
    assert x.run() == 0 and x.exe.read_bytes() == b"fake new desktop"
    _event(x.data)
    _send(x.data, "new")
    _item(x.data, 3, "proposed")
    with pytest.raises(SystemExit):
        x.run("restore", "--accept-compatibility", "unseen")
    first = x.journal()["increment"]
    assert not x.desktop.open and x.journal()["step"] == "review-increment"
    assert cli.revision(x.repo, "HEAD") == x.m["target"]
    _event(x.data)
    with pytest.raises(SystemExit):
        x.run("restore", "--accept-compatibility", first["proof"])
    saved = x.journal()["increment"]
    assert saved["proof"] != first["proof"] and not x.desktop.open
    assert (x.state / first["name"] / "snapshot/manifest.json").is_file()
    with pytest.raises(SystemExit):
        x.run("restore", "--accept-compatibility", saved["proof"])
    assert saved["new_send_ids_sha256"] == [cli.digest(b"new")]
    assert x.run("restore", "--accept-compatibility", saved["proof"], "--reviewed-send", cli.digest(b"new")) == 0
    assert x.journal()["result"]["case"] == "C" and x.journal()["reviewed"]["reviewed_sends"] == 1
    assert rel.surface(x.site) == before and cut.frozen(x.site) == saved["freeze"]
    assert cli.revision(x.repo, "HEAD") == x.m["base"]
    assert cut.inspect_data(x.site)["summary"]["items"]["proposed"] == 2


def test_preflight_refuses_drift(machine):
    x = machine
    def blocked():
        with pytest.raises(SystemExit):
            x.run()
        assert not x.desktop.calls and not x.state.exists()
    x.desktop.idle = False
    blocked()
    x.desktop.idle = True
    _watch(x.home, autonomy={"mode": "full"})
    blocked()
    _watch(x.home, autonomy={"mode": "manual"})
    for path in (x.home / "config.json", x.token_file, x.repo / "ui/dist/assets/test.js", x.location,
                 x.out / "verify-report.json", x.home / "assistant.json"):
        raw = path.read_bytes()
        if path == x.location:
            path.write_bytes(cli.encoded(dict(json.loads(raw), port=7001)))
        elif path.name == "verify-report.json":
            r = json.loads(raw)
            r["completed"] -= 48 * 3600
            r["expires"] -= 48 * 3600
            del r["sha256"]
            path.write_bytes(cli.encoded(dict(r, sha256=rel.fingerprint(r))))
        else:
            path.write_bytes(raw + b"\n")
        blocked()
        path.write_bytes(raw)
    cli.git(x.repo, "update-index", "--skip-worktree", "tools/run_checks.py")
    blocked()


def test_health_requires_advancing_poll_and_heartbeat(machine):
    x = machine
    x.desktop.hung = True
    with pytest.raises(SystemExit):
        x.run()
    assert x.journal()["step"] == "starting" and "result" not in x.journal()
    (x.state / "review/agent/watch.json").write_bytes(b"{}")
    with pytest.raises(SystemExit):
        x.run("restore")
    assert x.desktop.calls == ["-agent", "-gateway", "+gateway", "+agent"]


def test_precheck_rejects_unbound_report_and_overlap(machine):
    x = machine
    for key in ("bot_db", "assistant", "assets", "workspace", "relay_db"):
        with pytest.raises(ValueError):
            rel.isolate(dict(x.site, **{key: str(x.repo / "ui/dist/business")}), x.state, x.out)
    report = x.out / "verify-report.json"
    raw = json.loads(report.read_bytes())
    del raw["identity"]["site"], raw["sha256"]
    report.write_bytes(cli.encoded(dict(raw, sha256=rel.fingerprint(raw))))
    with pytest.raises(SystemExit):
        x.run()
    assert not x.state.exists() and not x.desktop.calls
