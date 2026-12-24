"""Verify offline. Cutover and recovery are separate, explicitly confirmed operations."""
from __future__ import annotations

import argparse
import hashlib
import json
import os
import platform
import re
import shutil
import socket
import struct
import subprocess
import sys
import tempfile
import time
import xml.etree.ElementTree as ET
import zipfile
from importlib import metadata
from pathlib import Path, PurePosixPath

if __name__ == "__main__" and not __package__:
    sys.dont_write_bytecode = True
    sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from tools import deploy_assets

SHARED = {"watch_instance", "heartbeat_io", "creator_fields", "phones"}
REPORT_VALID_SECONDS = 24 * 60 * 60
STEPS = ("lint", "targeted", "parallel")
MANIFEST = "deploy-manifest.json"
BOOTSTRAP = "webot-verify.pyz"
DESKTOP = "webot-desktop.exe"


def require(ok, message):
    if not ok:
        raise ValueError(message)


def digest(raw):
    return hashlib.sha256(raw).hexdigest()


def encoded(data):
    return (json.dumps(data, sort_keys=True, indent=2, ensure_ascii=False, allow_nan=False) + "\n").encode()


def file_info(path):
    require(path.is_file() and not path.is_symlink(), f"缺少普通文件 {path.name}")
    h = hashlib.sha256()
    with path.open("rb") as src:
        for block in iter(lambda: src.read(1024 * 1024), b""):
            h.update(block)
    return dict(name=path.name, size=path.stat().st_size, sha256=h.hexdigest())


def git(repo, *args):
    # Do not run a system fsmonitor or write the index, including during status.
    env = {k: v for k, v in os.environ.items() if not k.upper().startswith("GIT_")}
    env.update(GIT_OPTIONAL_LOCKS="0", GIT_NO_LAZY_FETCH="1", GIT_TERMINAL_PROMPT="0",
               GIT_NO_REPLACE_OBJECTS="1")
    cmd = ["git", "-c", "core.fsmonitor=false", "-c", "core.hooksPath=" + os.devnull]
    if args[0] != "status":
        env.update(GIT_CONFIG_NOSYSTEM="1", GIT_CONFIG_GLOBAL=os.devnull)
    if args[0] == "archive":
        cmd += ["-c", "core.autocrlf=false", "-c", "core.eol=lf"]
    cmd.extend(args)
    result = subprocess.run(cmd, cwd=repo, env=env, stdin=subprocess.DEVNULL,
                            stdout=subprocess.PIPE, stderr=subprocess.PIPE, timeout=180)
    require(result.returncode == 0, f"Git {args[0]} 校验失败 ({result.returncode})")
    return result.stdout


def value(repo, *args):
    return git(repo, *args).decode("utf-8").rstrip("\r\n")


def temporary_repo(source, dest):
    """Read objects via an alternate. All newly written objects and refs belong to dest."""
    objects = value(source, "rev-parse", "--path-format=absolute", "--git-path", "objects")
    require(Path(objects).is_dir() and "\n" not in objects, "源对象目录不可用")
    dest.mkdir()
    git(dest, "init", "--bare", "--quiet")
    (dest / "objects/info/alternates").write_bytes((Path(objects).as_posix() + "\n").encode())
    return dest


def checked_path(name):
    path = PurePosixPath(name)
    require(path.parts and path.as_posix() == name and not path.is_absolute()
            and not re.search(r"[\\:\x00-\x1f]", name)
            and all(p not in (".", "..") and p.lower() != ".git" and not p.endswith((".", " "))
                    for p in path.parts), "非法交付路径")
    return name


def worker_path(name):
    checked_path(name)
    if name.startswith("src/agent/"):
        return name.split("/")[2].split(".")[0].casefold() not in SHARED
    return (name.startswith(("tools/assistant/", "tools/agent/", "tools/claude_relay/", "tests/"))
            or name == "tools/run_checks.py" or bool(re.fullmatch(r"tools/deploy_[a-z0-9_]+\.py", name)))


def revision(repo, rev):
    return value(repo, "rev-parse", "--verify", "--end-of-options", rev + "^{commit}")


def changes(repo, base, target, scope):
    require(scope in ("worker", "full") and base != target, "范围无效或无增量")
    git(repo, "merge-base", "--is-ancestor", base, target)
    git(repo, "diff", "--check", base, target, "--")

    def names(*flags):
        raw = git(repo, "diff", "--name-only", "-z", "--no-renames", *flags, base, target, "--")
        return [checked_path(n.decode()) for n in raw.split(b"\0") if n]

    changed = names()
    if scope == "worker":
        blocked = [name for name in changed if not worker_path(name)]
        require(not blocked, f"worker 越界，请独立验收 full {blocked[:5]}")
    return dict(base=base, target=target, scope=scope, tree=value(repo, "rev-parse", target + "^{tree}"),
                commit_count=int(value(repo, "rev-list", "--count", base + ".." + target)),
                changed_files=changed, added_files=names("--diff-filter=A"))


def test_files(names):
    require(isinstance(names, list) and names and all(
        isinstance(n, str) and re.fullmatch(r"tests/test_[A-Za-z0-9_]+\.py", n) for n in names),
        "专项只允许 tests 内的测试文件")
    return names


def bundle_ref(repo, bundle, target):
    git(repo, "bundle", "verify", str(bundle))
    heads = value(repo, "bundle", "list-heads", str(bundle)).splitlines()
    require(len(heads) == 1, "bundle 必须只有一个引用")
    oid, ref = heads[0].split(" ", 1)
    require(oid == target and ref.startswith("refs/heads/"), "bundle 引用或目标不符")
    git(repo, "check-ref-format", ref)
    return ref


def import_bundle(repo, bundle, manifest):
    info = manifest["bundle"]
    ref = bundle_ref(repo, bundle, manifest["target"])
    require(ref == info["ref"], "bundle 引用不匹配")
    git(repo, "fetch", "--no-tags", "--no-write-fetch-head", "--no-auto-maintenance",
        "--no-recurse-submodules", str(bundle), ref + ":refs/heads/candidate")
    require(revision(repo, "refs/heads/candidate") == manifest["target"], "目标提交不匹配")
    computed = changes(repo, manifest["base"], manifest["target"], manifest["scope"])
    for key, expected in computed.items():
        require(manifest[key] == expected, f"清单与实际提交不符 {key}")


def check_added(repo, names):
    for name in names:
        path = repo / checked_path(name)
        require(not os.path.lexists(path), f"新增文件与本地冲突 {name}")
        for parent in path.parents:
            if parent == repo:
                break
            require(not os.path.lexists(parent) or
                    (parent.is_dir() and not parent.is_symlink() and parent.resolve() == parent),
                    f"新增文件上级路径冲突 {name}")


def export(repo, target, dest):
    # Allow only ordinary files, preserving executable permissions on POSIX.
    archive = dest.parent / "tree.zip"
    git(repo, "archive", "--format=zip", "--output=" + str(archive), target)
    dest.mkdir()
    with zipfile.ZipFile(archive) as z:
        for item in z.infolist():
            if item.is_dir():
                continue
            mode = item.external_attr >> 16
            require(mode >> 12 in (0, 8), "不支持符号链接或特殊文件")
            path = dest / checked_path(item.filename)
            path.parent.mkdir(parents=True, exist_ok=True)
            with path.open("xb") as out, z.open(item) as src:
                shutil.copyfileobj(src, out)
            if mode & 0o111 and os.name != "nt":
                path.chmod(0o755)


def preflight(repo, manifest, live_exe):
    host = socket.gethostname()
    require(host.casefold() == manifest["host"].casefold(), "设备名不符")
    require(Path(value(repo, "rev-parse", "--show-toplevel")).resolve() == repo, "必须指定仓库根目录")
    branch = value(repo, "symbolic-ref", "--short", "HEAD")
    require(branch == manifest["branch"], "正式分支不符")
    require(revision(repo, "HEAD") == manifest["base"], "正式仓库基线不符")
    require(not git(repo, "status", "--porcelain=v1", "-z", "--untracked-files=all"), "正式仓库不干净")
    require(all(entry.startswith(b"H ") for entry in git(repo, "ls-files", "-v", "-z").split(b"\0") if entry),
            "存在忽略变更的索引条目")
    check_added(repo, manifest["added_files"])
    exe = file_info(live_exe)
    require(exe["sha256"] == manifest["expected_live_exe_sha256"], "现场 EXE 摘要不符")
    return dict(host=host, branch=branch, repo=str(repo), live_exe=str(live_exe.resolve()), exe=exe)


def runtime(spec):
    version = f"{sys.version_info.major}.{sys.version_info.minor}"
    bits = struct.calcsize("P") * 8
    require(version == spec["python"] and bits == spec["bits"], "验收 Python 版本或位数不符")
    packages = spec["packages"] + (spec["windows_packages"] if os.name == "nt" else [])
    try:
        installed = {name: metadata.version(name) for name in packages}
    except metadata.PackageNotFoundError as e:
        raise ValueError("缺少验收依赖 " + str(e.name)) from None
    return dict(python=platform.python_version(), bits=bits, platform=sys.platform,
                interpreter=os.path.normcase(os.path.abspath(sys.executable)), packages=installed)


def check_targeted(xml, tests):
    """A green pytest exit can include a whole module skipped at collection."""
    passed = set()
    no_skip = {"tests/test_agent_send_target.py", "tests/test_agent_send_gate.py"}
    for case in ET.parse(xml).iter("testcase"):
        name = case.get("file", "").replace("\\", "/")
        if case.find("skipped") is not None:
            require(name not in no_skip, f"关键发送用例跳过 {name}")
        elif case.find("failure") is None and case.find("error") is None:
            passed.add(name)
    missing = set(tests) - passed
    require(not missing, f"专项文件没有通过用例 {sorted(missing)}")


def run_tests(tree, tests):
    work = tree.parent
    home, tmp = work / "h", work / "t"
    home.mkdir()
    tmp.mkdir()
    empty = home / ".env"
    empty.touch()
    # No inherited credentials, proxies, production profile, pytest options or parent Git settings.
    keep = {"PATH", "SYSTEMROOT", "WINDIR", "COMSPEC", "PATHEXT", "SYSTEMDRIVE",
            "PROGRAMFILES", "PROGRAMFILES(X86)", "LANG", "LC_ALL", "PLAYWRIGHT_BROWSERS_PATH"}
    env = {k: v for k, v in os.environ.items() if k.upper() in keep}
    if "PLAYWRIGHT_BROWSERS_PATH" not in env:
        if os.name == "nt":
            cache = Path(os.environ.get("LOCALAPPDATA", home))
        else:
            cache = Path.home() / ("Library/Caches" if sys.platform == "darwin" else ".cache")
        if (cache / "ms-playwright").is_dir():
            env["PLAYWRIGHT_BROWSERS_PATH"] = str(cache / "ms-playwright")
    env.update(TMP=str(tmp), TEMP=str(tmp), TMPDIR=str(tmp), HOME=str(home), USERPROFILE=str(home),
               APPDATA=str(home), LOCALAPPDATA=str(home), CLAUDE_RELAY_HOME=str(home),
               WEBOT_APP_HOME=str(home), WEBOT_ENV_FILE=str(empty), WEBOT_LOCAL_ENV_FILE=str(empty),
               PYTHONUTF8="1", PYTHONDONTWRITEBYTECODE="1", PYTHONNOUSERSITE="1",
               NO_PROXY="localhost,127.0.0.1,::1", HF_HUB_OFFLINE="1", TRANSFORMERS_OFFLINE="1",
               GIT_CEILING_DIRECTORIES=str(work), WEBOT_TEST_SHORT_ROOT=str(work.parent))
    if os.name == "nt":
        # Keep pytest's numbered roots directly under the short temp. Otherwise each
        # run_checks shard adds a webot-xxxxxxxx level to the upload filename test.
        env["PYTEST_DEBUG_TEMPROOT"] = str(tmp)
    xml = work / "targeted.xml"
    commands = (["tools/run_checks.py", "--lint"],
                ["-m", "pytest", "-p", "no:cacheprovider", "-q", "--tb=short",
                 "--junitxml", str(xml), "-o", "junit_family=legacy", *tests],
                ["tools/run_checks.py"])
    results = {}
    for step, args in zip(STEPS, commands):
        start = time.monotonic()
        proc = subprocess.run([sys.executable, "-B", "-X", "utf8", *args], cwd=tree, env=env,
                              stdin=subprocess.DEVNULL, stdout=subprocess.PIPE, stderr=subprocess.STDOUT)
        lines = proc.stdout.decode("utf-8", errors="replace").strip().splitlines()
        if proc.returncode:
            print("\n".join(lines[-18:]), file=sys.stderr)
            raise ValueError(f"{step} 退出码 {proc.returncode}")
        if step == "targeted":
            check_targeted(xml, tests)
        summary = lines[-1] if lines else ""
        counts = {key: int(count) for count, key in re.findall(r"(\d+) (passed|failed|skipped|errors?)\b", summary)}
        require(counts.get("passed") and not any(counts.get(k) for k in ("failed", "error", "errors")),
                f"{step} 未确认测试通过")
        results[step] = dict(seconds=round(time.monotonic() - start, 3), summary=summary, counts=counts, code=0)
        print(step, results[step]["summary"], flush=True)
    return results


def write_new(path, contents):
    with path.open("xb") as out:
        out.write(contents)


def validate_report(report, identity, now):
    require(isinstance(report, dict) and report.get("identity") == identity, "验收报告来源或版本不匹配")
    until = report["completed"] + REPORT_VALID_SECONDS
    require(report["completed"] <= now < until and report.get("expires") == until, "验收报告过期或时间异常")
    results = report["results"]
    require(report.get("ok") is True and set(results) == set(STEPS)
            and all(results[key]["code"] == 0 and results[key]["counts"].get("passed", 0) > 0
                    and not any(results[key]["counts"].get(k) for k in ("failed", "error", "errors"))
                    for key in STEPS), "验收未全部通过")
    require(report.get("sha256") == digest(encoded({k: v for k, v in report.items() if k != "sha256"})),
            "报告内容有变更")


def outside(path, roots):
    for root in roots:
        require(path != root and root not in path.parents, "验收输出和临时目录必须独立于正式仓库")


def verify(args):
    start = time.monotonic()
    raw = args.manifest.read_bytes()
    require(digest(raw) == args.manifest_sha256, "交接单与 manifest 摘要不符")
    manifest = json.loads(raw)
    require(manifest["schema"] == 1 and manifest["scope"] in ("worker", "full"), "清单版本或范围错误")
    base, target = manifest["base"], manifest["target"]
    require(all(re.fullmatch("[0-9a-f]{40}", v) for v in (base, target)), "提交格式错误")
    repo = args.repo.resolve(strict=True)
    package = args.manifest.resolve().parent
    live = preflight(repo, manifest, args.live_exe)
    runtime_info = runtime(manifest["runtime"])
    tests = test_files(manifest["targeted_tests"])
    require(file_info(package / BOOTSTRAP) == manifest["verifier"], "引导脚本摘要不符")
    if "desktop" in manifest:
        require(manifest["scope"] == "full" and file_info(package / DESKTOP) == manifest["desktop"],
                "配套桌面程序校验失败")
    name = f"webot-{base[:7]}-to-{target[:7]}.bundle"
    bundle = package / name
    info = manifest["bundle"]
    require(file_info(bundle) == {k: info[k] for k in ("name", "sha256", "size")}, "bundle 摘要不符")
    cache = args.asset_cache.resolve(strict=True) if args.asset_cache else None
    config = args.config_source.resolve(strict=True) if args.config_source else None
    identity = dict(**live, base=base, target=target, tree=manifest["tree"], scope=manifest["scope"],
                    manifest_sha256=args.manifest_sha256, runtime=runtime_info,
                    assets_sha256=digest(encoded(manifest["assets"])), config_source=str(config) if config else None)
    if getattr(args, "site", None):
        from tools.deploy_release import binding
        identity["site"] = binding(args)
    report_path = args.check_report or args.report or package / "verify-report.json"
    if args.check_report:
        previous = json.loads(report_path.read_bytes())
        validate_report(previous, identity, time.time())
    else:
        require(not os.path.lexists(report_path), "报告已存在，请使用新的 --report 路径")
    short = args.temp_root or (Path.home() if os.name == "nt" else Path(tempfile.gettempdir()))
    short = short.resolve(strict=True)
    roots = [repo, Path(value(repo, "rev-parse", "--absolute-git-dir")).resolve(),
             Path(value(repo, "rev-parse", "--path-format=absolute", "--git-common-dir")).resolve()]
    outside(short, roots)
    outside(report_path.resolve(), roots)
    if args.save_assets:
        require(not args.check_report and manifest["scope"] == "full", "仅 full 首次验收可另存资源")
        outside(args.save_assets.resolve(), roots)
        require(not os.path.lexists(args.save_assets), "另存资源必须使用新目录")
    if os.name == "nt":
        require(len(str(short)) <= 20, "请指定不超过 20 字符的本地 --temp-root")
    with tempfile.TemporaryDirectory(prefix="w", dir=short) as tmp:
        work = Path(tmp)
        mirror = temporary_repo(repo, work / "g")
        # Import the same bytes we checked, without ever fetching into the live worktree.
        staged = work / name
        shutil.copyfile(bundle, staged)
        require(file_info(staged)["sha256"] == info["sha256"], "bundle 在校验期间发生变化")
        import_bundle(mirror, staged, manifest)
        tree = work / "s"
        export(mirror, target, tree)
        require(all((tree / n).is_file() for n in tests), "候选版本缺少指定专项")
        if manifest["scope"] == "full":
            deploy_assets.stage(manifest["assets"], package, cache, tree)
        else:
            require(manifest["assets"] == {}, "worker 不能夹带桌面资源")
        if args.check_report:
            validate_report(previous, identity, time.time())
            return previous
        results = run_tests(tree, tests)
    require(preflight(repo, manifest, args.live_exe) == live, "验收中现场发生变化")
    if "site" in identity:
        require(binding(args) == identity["site"], "验收期间部署配置发生变化")
    if args.save_assets:
        # Recheck delivery bytes instead of trusting files exposed to the test processes.
        args.save_assets.mkdir()
        deploy_assets.stage(manifest["assets"], package, cache, args.save_assets)
    now = int(time.time())
    report = dict(identity=identity, ok=True, completed=now, expires=now + REPORT_VALID_SECONDS,
                  seconds=round(time.monotonic() - start, 3), results=results)
    report["sha256"] = digest(encoded(report))
    write_new(report_path, encoded(report))
    return report


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__, allow_abbrev=False)
    parser.add_argument("command", choices=["verify", "cutover", "restore"])
    parser.add_argument("--manifest", required=True, type=Path)
    parser.add_argument("--manifest-sha256", required=True, help="来自可信交接单的清单摘要")
    parser.add_argument("--repo", required=True, type=Path)
    parser.add_argument("--live-exe", required=True, type=Path)
    parser.add_argument("--config-source", type=Path, help="助手 config.json，配合 --site 校验现场指纹")
    parser.add_argument("--site", type=Path, help="本机路径清单；启用后同时核对配置与外部资源指纹")
    parser.add_argument("--state-dir", type=Path, help="本机独立受限目录，切换时新建，恢复时使用原目录")
    parser.add_argument("--confirm-cutover", action="store_true", help="明确同意停写及快进")
    parser.add_argument("--confirm-restore", action="store_true", help="明确同意停写并成套恢复，保留业务库")
    parser.add_argument("--accept-compatibility", help="隔离确认增量兼容后给出的本次证据摘要")
    parser.add_argument("--reviewed-send", action="append", default=[], help="逐项核过的新增 send_id 的 SHA-256，可多次给出")
    parser.add_argument("--operator-seconds", type=float, help="独立计量的人工操作秒数，未提供时记为未计时")
    parser.add_argument("--asset-cache", type=Path, help="包含 ui/dist 和 native/windows 的已验资源根")
    parser.add_argument("--save-assets", type=Path, help="full 验收通过后另存独立资源副本供下次增量使用")
    parser.add_argument("--temp-root", type=Path, help="已有的独立短临时目录")
    report = parser.add_mutually_exclusive_group()
    report.add_argument("--report", type=Path, help="默认在包旁新建 verify-report.json")
    report.add_argument("--check-report", type=Path, help="复核报告与当前现场，仅核验，不重跑测试")
    args = parser.parse_args(argv)
    if args.command != "verify":
        if not (args.site and args.state_dir and args.config_source):
            parser.error("切换与恢复要求 --site、--config-source、--state-dir")
        if (args.save_assets or args.report or args.confirm_cutover and args.command != "cutover"
                or (args.confirm_restore or args.accept_compatibility) and args.command != "restore"
                or args.reviewed_send and not args.accept_compatibility):
            parser.error("确认开关或验收参数与当前命令不符")
        from tools.deploy_cutover import run
        try:
            print(json.dumps(run(args), ensure_ascii=False, allow_nan=False))
        except Exception as exc:
            # No raw records, secret-bearing subprocess output or site paths in handoff logs.
            from tools.deploy_runtime import _Blocked
            safe = type(exc) is ValueError or type(exc).__name__ == "_Blocked" or isinstance(exc, _Blocked)
            message = str(exc) if safe else type(exc).__name__
            parser.exit(1, f"部署阻断 {message}。保留现场，按状态目录核对恢复步骤。\n")
        return 0
    if args.confirm_cutover or args.confirm_restore or args.accept_compatibility or args.state_dir or args.reviewed_send:
        parser.error("verify 不接受停写和恢复参数")
    try:
        result = verify(args)
    except (ValueError, OSError, KeyError, TypeError, ET.ParseError, subprocess.SubprocessError, zipfile.BadZipFile) as exc:
        parser.exit(1, f"验收阻断 {exc}\n")
    print(f"仅验收通过，未切换。目标 {result['identity']['target']}，报告摘要 {result['sha256']}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
