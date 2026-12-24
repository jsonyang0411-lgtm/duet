"""Test an old-style live clone, a separate delivery and a fresh verifier process.

Run the two full historical replays explicitly with python -B tests/test_deploy_tools.py
../win-chores-kit. Never run them inside the regular smoke suite.
"""
from __future__ import annotations

import json
import os
import shutil
import socket
import subprocess
import sys
import tempfile
import zipfile
from pathlib import Path

import pytest

ROOT = Path(__file__).resolve().parents[1]
if __name__ == "__main__":
    sys.path.insert(0, str(ROOT))
from tools import deploy_apply as check, deploy_pack as build
from tools.probe_source_desktop import EXE


def live_at(source, base, live):
    live.mkdir()
    check.git(live, "init", "--quiet", "-b", "win-worker")
    check.git(live, "fetch", "--quiet", "--no-tags", str(source), base)
    check.git(live, "checkout", "--quiet", "-B", "win-worker", "FETCH_HEAD")
    assert check.revision(live, "HEAD") == base


def fingerprint(live):
    # Include the object store, index, refs, reflogs and FETCH_HEAD, not just HEAD.
    return {p.relative_to(live).as_posix(): (p.stat().st_mtime_ns, check.file_info(p)["sha256"])
            for p in (live / ".git").rglob("*") if p.is_file()}


def pack_args(repo, base, target, out, exe, scope="worker", *extra):
    return build.parser().parse_args([
        "--repo", str(repo), "--base", base, "--target", target, "--scope", scope,
        "--expect-host", socket.gethostname(), "--out-dir", str(out),
        "--expected-live-exe-sha256", check.file_info(exe)["sha256"], *extra])


def verify_args(out, live, exe):
    path = out / check.MANIFEST
    temp = os.environ.get("WEBOT_TEST_SHORT_ROOT")
    return ["verify", "--repo", str(live), "--manifest", str(path),
            "--manifest-sha256", check.file_info(path)["sha256"], "--live-exe", str(exe),
            *(["--temp-root", temp] if temp else [])]


def invoke(out, args):
    return subprocess.run([sys.executable, "-I", "-B", "-X", "utf8", str(out / check.BOOTSTRAP), *args],
                          cwd=out, check=True)


def replay(kit, tmp, base, target, scope, expected):
    bundle = kit / f"webot-{base}-to-{target}.bundle"
    assert check.file_info(bundle)["sha256"] == expected
    exe, live, out = tmp / "webot.exe", tmp / "live", tmp / "out"
    with zipfile.ZipFile(kit / "webot-acceptance-c499427.zip") as z:
        exe.write_bytes(z.read("program/webot.exe"))
    assert check.file_info(exe)["sha256"] == EXE
    extra = ["--bundle", str(bundle)]
    if scope == "full":
        files = tmp / "files"
        for name, prefix, folder, sha in (
            ("webot-acceptance-17c8e57.zip", "source/ui/dist/", "ui/dist",
             "7ba0a905fbe16e3ffb9473728cbd54cec550a300bf06410eb8c498ccf46607a9"),
            ("webot-probe-A-b6ccc5a.zip", "dll/", "native/windows",
             "138477af3eeeaba65adea523cea13734999b446128c3a8b911b84f694db36211")):
            assert check.file_info(kit / name)["sha256"] == sha
            with zipfile.ZipFile(kit / name) as z:
                for path in z.namelist():
                    if path.startswith(prefix):
                        dest = files / folder / check.checked_path(path[len(prefix):])
                        dest.parent.mkdir(parents=True, exist_ok=True)
                        dest.write_bytes(z.read(path))
        extra += ["--assets-root", str(files), "--test", "tests/test_agent_send_gate.py"]
    m = build.pack(pack_args(ROOT, base, target, out, exe, scope, *extra))
    assert m["commit_count"] == (8 if scope == "worker" else 1)
    live_at(ROOT, m["base"], live)
    assert not (live / "tools/deploy_apply.py").exists()
    before = fingerprint(live)
    args = verify_args(out, live, exe)
    saved = tmp / "saved"
    invoke(out, args + (["--save-assets", str(saved)] if scope == "full" else []))
    if scope == "full":
        for name, info in m["assets"]["files"].items():
            assert check.file_info(saved / name)["sha256"] == info["sha256"]
    invoke(out, [*args, "--check-report", str(out / "verify-report.json")])
    assert before == fingerprint(live)
    report = json.loads((out / "verify-report.json").read_bytes())
    assert report["identity"]["target"] == m["target"] and report["ok"]
    print(scope, base, target, "unchanged .git", len(before), "files", report["seconds"], report["results"],
          flush=True)


if __name__ == "__main__":
    for case in (("a626954", "046919b", "worker", "40c282643e848a61223e15556e02b6b21c5b65bce5be2fbf1ebbca69b9eb2f63"),
                 ("046919b", "17c8e57", "full", "0b3edf7d10b8774e43744ca86603ed23bf69f3a998a544d0c0f3a4160ac04d14")):
        with tempfile.TemporaryDirectory(prefix="wb-history-") as folder:
            replay(Path(sys.argv[1]).resolve(), Path(folder), *case)


@pytest.fixture(scope="module")
def delivery(tmp_path_factory):
    root = tmp_path_factory.mktemp("dep")
    source, live, out, exe = [root / n for n in ("source", "live", "output", "old.exe")]
    exe.write_bytes(b"offline fixture, never execute")
    source.mkdir()
    check.git(source, "init", "--quiet", "-b", "sample")
    check.git(source, "config", "user.name", "Offline")
    check.git(source, "config", "user.email", "offline@example.invalid")
    (source / "tools").mkdir()
    (source / "tests").mkdir()
    (source / ".gitignore").write_bytes(b"tools/deploy_new.py\n")
    (source / "tools/run_checks.py").write_bytes((
        "import os, sys, tempfile, pathlib\n"
        "assert 'RELAY_TOKEN' not in os.environ and 'WEBOT_OWNER_LEASE' not in os.environ\n"
        "assert not pathlib.Path('.git').exists()\n"
        "assert pathlib.Path(os.environ['CLAUDE_RELAY_HOME']).parent == pathlib.Path.cwd().parent\n"
        "assert os.environ['TEMP'] == os.environ['TMP'] == os.environ['TMPDIR']\n"
        "assert sys.argv[1:] in ([], ['--lint'])\n"
        "print('1 passed in 0.01s')\n").encode())
    check.git(source, "add", ".")
    check.git(source, "commit", "-qm", "base")
    base = check.revision(source, "HEAD")
    live_at(source, base, live)
    (source / "tools/deploy_new.py").write_bytes(b"example = 1\n")
    (source / "tests/test_new.py").write_bytes((
        "def test_sample():\n"
        "    from pathlib import Path\n"
        "    assert Path('tools/deploy_new.py').read_bytes() == b'example = 1\\n'\n").encode())
    check.git(source, "add", "-f", "tools/deploy_new.py", "tests/test_new.py")
    check.git(source, "commit", "-qm", "sample")
    target = check.revision(source, "HEAD")
    m = build.pack(pack_args(source, base, target, out, exe))
    assert m["commit_count"] == 1 and m["targeted_tests"] == ["tests/test_new.py"]
    assert m["changed_files"] == m["added_files"] == ["tests/test_new.py", "tools/deploy_new.py"]
    assert m["bundle"]["ref"].endswith(target[:7])
    assert not (live / ".git/objects" / target[:2] / target[2:]).exists()
    return source, live, out, exe, m


def test_first_run_and_verify_report(delivery, tmp_path, monkeypatch):
    _, live, out, exe, m = delivery
    handoff = (out / f"webot-update-{m['target'][:7]}.md").read_text(encoding="utf-8")
    assert all(sha in handoff for sha in (m["bundle"]["sha256"], m["verifier"]["sha256"],
                                        check.file_info(out / check.MANIFEST)["sha256"]))
    assert "--send" not in handoff and "cutover" not in handoff
    before = fingerprint(live)
    monkeypatch.setenv("RELAY_TOKEN", "fixture")
    monkeypatch.setenv("WEBOT_OWNER_LEASE", "fixture")
    report = tmp_path / "report.json"
    args = verify_args(out, live, exe)
    invoke(out, [*args, "--report", str(report)])
    data = json.loads(report.read_bytes())
    assert data["ok"] and set(data["results"]) == set(check.STEPS)
    assert check.main([*args, "--check-report", str(report)]) == 0
    with pytest.raises(ValueError, match="过期"):
        check.validate_report(data, data["identity"], data["expires"])
    for field in ("host", "repo", "tree", "base", "target", "assets_sha256", "config_source", "manifest_sha256"):
        with pytest.raises(ValueError, match="不匹配"):
            check.validate_report(data, dict(data["identity"], **{field: "different"}), data["completed"])
    data["results"]["targeted"]["code"] = 1
    with pytest.raises(ValueError, match="未全部通过"):
        check.validate_report(data, data["identity"], data["completed"])
    assert fingerprint(live) == before
    with pytest.raises(ValueError):
        check.revision(live, m["target"])


@pytest.mark.parametrize("name", [
    "src/config.py", "src/bot.py", "src/web/server.py", "src/relay/http.py",
    "src/wechat/backend.py", "desktop.py", "ui/src/Main.ts", "requirements-dev.txt",
    "build.spec", "src/prm/a.py", "new-file", "src/agent/watch_instance.py",
    "src/agent/creator_fields.py", "src/agent/phones.py", "src/agent/heartbeat_io.py",
])
def test_unknown_and_shared_require_full(name):
    assert not check.worker_path(name)


def test_changed_implementation_includes_unmodified_special_tests(tmp_path):
    expected = {"tests/test_web_desktop.py", "tests/test_web_lease.py", "tests/test_deploy_tools.py"}
    assert build.select_tests(["src/web/agent_supervisor.py", "tools/deploy_pack.py"],
                              expected | {"tests/test_other.py"}, []) == sorted(expected)
    xml = tmp_path / "targeted.xml"
    xml.write_bytes(b'<testsuite><testcase file="tests/test_example.py"/>'
                    b'<testcase file="tests/test_other.py"><skipped/></testcase></testsuite>')
    with pytest.raises(ValueError, match="test_other"):
        check.check_targeted(xml, ["tests/test_example.py", "tests/test_other.py"])


def test_pack_checks_real_range_and_requires_assets(delivery, tmp_path):
    source, _, _, exe, m = delivery
    for name in ("src/config.py", "src/agent/watch_instance.py", "requirements.txt"):
        path = source / name
        path.parent.mkdir(exist_ok=True, parents=True)
        path.write_bytes(b"# changed\n")
    check.git(source, "add", ".")
    check.git(source, "commit", "-qm", "gateway")
    args = pack_args(source, m["base"], "HEAD", tmp_path / "blocked", exe)
    with pytest.raises(ValueError, match="worker"):
        build.pack(args)
    args.scope = "full"
    args.assets_root = tmp_path / "missing"
    with pytest.raises((ValueError, OSError)):
        build.pack(args)
    assert not args.out_dir.exists()


@pytest.mark.parametrize("damage,reason", [
    ("base", "基线"), ("host", "设备"), ("branch", "分支"), ("dirty", "不干净"),
    ("untracked", "不干净"), ("ignored", "冲突"), ("bundle", "bundle 摘要"),
    ("bootstrap", "引导脚本"), ("exe", "EXE"), ("tree", "tree"), ("files", "changed_files"),
    ("manifest", "manifest"), ("report", "独立"), ("temp", "独立"),
])
def test_block_before_any_candidate_execution(delivery, tmp_path, monkeypatch, capsys, damage, reason):
    _, original, package, original_exe, m = delivery
    live = shutil.copytree(original, tmp_path / "live")
    out = shutil.copytree(package, tmp_path / "kit")
    exe = tmp_path / "webot.exe"
    shutil.copyfile(original_exe, exe)
    manifest = out / check.MANIFEST
    data = json.loads(manifest.read_bytes())
    if damage in ("host", "branch", "base", "tree", "files"):
        data["changed_files" if damage == "files" else damage] = "0" * 40
        manifest.write_bytes(check.encoded(data))
    elif damage in ("bundle", "bootstrap", "exe"):
        path = {"bundle": out / m["bundle"]["name"], "bootstrap": out / check.BOOTSTRAP, "exe": exe}[damage]
        path.write_bytes(b"corrupt")
    elif damage in ("dirty", "ignored", "untracked"):
        name = {"dirty": ".gitignore", "ignored": "tools/deploy_new.py", "untracked": "not-tracked"}[damage]
        (live / name).write_bytes(b"private")
    args = verify_args(out, live, exe)
    if damage == "manifest":
        manifest.write_bytes(manifest.read_bytes() + b"\n")
    if damage == "report":
        args += ["--report", str(live / ".git/report.json")]
    if damage == "temp":
        args += ["--temp-root", str(live)]
    monkeypatch.setattr(check, "run_tests", lambda *_: pytest.fail("must refuse before running tests"))
    before = fingerprint(live)
    with pytest.raises(SystemExit) as exc:
        check.main(args)
    assert exc.value.code == 1 and reason in capsys.readouterr().err
    assert not (out / "verify-report.json").exists() and before == fingerprint(live)


def test_send_requires_visible_device_and_only_manifest_files(delivery, monkeypatch):
    _, _, package, _, m = delivery
    calls = []
    def run(cmd, **kwargs):
        calls.append(cmd)
        return subprocess.CompletedProcess(cmd, 0, stdout="100.0.0.1 doupi windows\n")
    monkeypatch.setattr(build.subprocess, "run", run)
    build.send(package, m)
    assert calls[0] == ["tailscale", "file", "cp", "--targets"]
    assert len(calls) == 5 and all(c[-1] == "doupi:" for c in calls[1:])
    assert calls[-1][-2].endswith(".md")
    monkeypatch.setattr(build.subprocess, "run", lambda cmd, **kw:
                        subprocess.CompletedProcess(cmd, 0, stdout="100.0.0.1 doupi2 windows"))
    with pytest.raises(ValueError, match="doupi"):
        build.send(package, m)
