"""Build a self-verifying, offline WeBot delivery from two committed Git revisions."""
from __future__ import annotations

import argparse
import json
import re
import shutil
import subprocess
import sys
import tempfile
import zipfile
from fnmatch import fnmatchcase
from pathlib import Path

if __name__ == "__main__" and not __package__:
    sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from tools import deploy_apply as check, deploy_assets, run_checks


def bootstrap(out):
    # A self-contained zipapp, even if the old checkout has no verifier.
    script = out / check.BOOTSTRAP
    with zipfile.ZipFile(script, "x", compression=zipfile.ZIP_DEFLATED) as z:
        # filelock.load_module reuses webot_oscompat by name. Never import code from the live checkout.
        z.writestr("__main__.py", "import webot_oscompat\nfrom tools.deploy_apply import main\nraise SystemExit(main())\n")
        z.writestr("tools/__init__.py", "")
        for name in ("deploy_apply.py", "deploy_assets.py", "probe_source_desktop.py", "deploy_cutover.py",
                     "deploy_release.py", "deploy_audit.py", "deploy_runtime.py", "deploy_prm.py",
                     "deploy_prm_windows.py", "agent_snapshot.py", "snapshot_refs.py"):
            z.write(Path(__file__).with_name(name), "tools/" + name)
        root = Path(__file__).resolve().parents[1]
        z.write(root / "src/prm/oscompat.py", "webot_oscompat.py")
        for name in ("src/__init__.py", "src/chat_vision.py", "src/agent/__init__.py", "src/agent/filelock.py",
                     "src/agent/settings.py", "src/agent/phones.py"):
            z.write(root / name, name)
    return check.file_info(script)


def handoff(m, sha):
    files = [dict(name=check.MANIFEST, sha256=sha), m["verifier"], m["bundle"]]
    if m["assets"].get("archive"):
        files.append(m["assets"]["archive"])
    if m.get("desktop"):
        files.append(m["desktop"])
    checks = "\n".join(
        "if ((Get-FileHash -Algorithm SHA256 -LiteralPath './{name}').Hash -ine '{sha256}') "
        "{{ throw '校验失败 {name}' }}".format(**item) for item in files)
    cached = len(m["assets"].get("files", {})) - len(m["assets"].get("changed", []))
    cache_prompt = f"$cache = Read-Host '已验资源根目录，需复用 {cached} 个文件'\n" if cached else ""
    cache_arg = " --asset-cache $cache" if cached else ""
    if m["scope"] == "full":
        cache_arg += f" --save-assets ./verified-assets-{m['target'][:7]}"
    return f"""# Windows AI 隔离验收 · {m['target'][:7]}

仅在店主通知验收后执行。目标设备 {m['host']}，分支 {m['branch']}，范围 {m['scope']}。
从 `{m['base']}` 核验到 `{m['target']}`，共 {m['commit_count']} 个提交。
正式 EXE 的 SHA-256 应为 `{m['expected_live_exe_sha256']}`。

从可信渠道核对本单，把本次文件单独放到同一新目录。使用已有的独立 64 位 Python {m['runtime']['python']} 测试环境。
在该目录打开普通 PowerShell。现场路径按本机实际值填写，临时目录用独立的本地短路径。
如用于后续切换，先在本机准备独立 JSON 路径清单，必填 python、relay_db、gateway_config，
可选 local_env、assets、port。若需受控交接现有专用 PRM worker，须在验包前另填 prm_python，
指向已核实的该进程解释器。缺失此字段时外置 worker 仍会阻断切换。除端口号外均填本机绝对路径，不写密钥。
仅验包可留空，但无现场指纹的报告不能用于正式切换。

~~~powershell
$ErrorActionPreference = 'Stop'
{checks}
$repo = Read-Host '正式助手仓库绝对路径'
$exe = Read-Host '当前桌面 EXE 绝对路径'
$cfg = Read-Host '现用 config.json 文件绝对路径'
$site = Read-Host '本机 JSON 路径清单绝对路径，仅验包可留空'
$siteArgs = @()
if ($site) {{ $siteArgs = @('--site', $site) }}
$tmp = Read-Host '已存在的独立短临时目录，路径最多 20 个字符'
{cache_prompt}python -I -B -X utf8 ./{check.BOOTSTRAP} verify --manifest ./{check.MANIFEST} --manifest-sha256 {sha} --repo $repo --live-exe $exe --temp-root $tmp --config-source $cfg{cache_arg} @siteArgs
if ($LASTEXITCODE -ne 0) {{ throw '未通过，保持旧服务并报告' }}
~~~

原进程、配置、业务库、授权及自启全部保留。禁止切换、停写、补发、真实下单或发送消息。
任一步失败立即停止，保留原文件并报告失败阶段。重试用新目录，不覆盖报告。
成功时回报“仅验收通过，未切换”，附 verify-report.json 的提交、资源摘要、各组结果及耗时。
报告只对应本机本次交付，{check.REPORT_VALID_SECONDS // 3600} 小时内可复核。保留 full 生成的独立资源目录供下次验包。桌面真机和实际送达另验。
"""


def select_tests(changed, available, extra):
    tests = set(extra or ())
    for path in changed:
        if path in available and re.fullmatch(r"tests/test_\w+\.py", path):
            tests.add(path)
        related = next((v for k, v in run_checks.RELATED.items() if fnmatchcase(path, k)), ())
        tests.update({f"tests/test_{name}.py" for name in related} & available)
    if "tests/test_desktop_acceptance.py" in available:
        tests.add("tests/test_desktop_acceptance.py")
    check.require(tests <= available, "目标树缺少专项测试")
    return check.test_files(sorted(tests))


def pack(args):
    repo = args.repo.resolve(strict=True)
    base, target = (check.revision(repo, v) for v in (args.base, args.target))
    m = check.changes(repo, base, target, args.scope)
    check.require(re.fullmatch("[0-9a-f]{64}", args.expected_live_exe_sha256), "现场 EXE SHA-256 无效")
    check.require(re.fullmatch(r"[\w.-]+", args.expect_host), "设备名无效")
    check.git(repo, "check-ref-format", "--branch", args.branch)
    check.require(args.scope == "full" or not (args.assets_root or args.previous_manifest or args.target_exe),
                  "worker 不附带桌面资源")
    check.require(args.scope != "full" or args.assets_root, "full 必须用 --assets-root 指定与目标对应的独立资源")
    check.require(not args.send or args.send == args.expect_host, "发送目标与预期设备不一致")
    available = set(check.git(repo, "ls-tree", "-r", "-z", "--name-only", target).decode().split("\0"))
    tests = select_tests(m["changed_files"], available, args.test)
    m.update(schema=1, branch=args.branch, host=args.expect_host, targeted_tests=tests,
             expected_live_exe_sha256=args.expected_live_exe_sha256, assets={},
             runtime=dict(python="3.12", bits=64, packages=["pytest", "python-dotenv", "Pillow"],
                          windows_packages=["pywin32", "openpyxl", "python-pptx", "playwright"]))
    out = args.out_dir.resolve()
    check.outside(out, [repo])
    check.require(not out.exists() or (out.is_dir() and not any(out.iterdir())), "交付目录须为空")
    out.parent.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory(prefix="webot-pack-", dir=out.parent) as tmp:
        scratch = Path(tmp)
        stage = scratch / "delivery"
        stage.mkdir()
        mirror = check.temporary_repo(repo, scratch / "git")
        bundle = stage / f"webot-{base[:7]}-to-{target[:7]}.bundle"
        if args.bundle:
            shutil.copyfile(args.bundle, bundle)
        else:
            ref = "refs/heads/webot-" + target[:7]
            check.git(mirror, "update-ref", ref, target)
            check.git(mirror, "bundle", "create", str(bundle), ref, "^" + base)
        m["bundle"] = dict(check.file_info(bundle), ref=check.bundle_ref(mirror, bundle, target))
        if args.scope == "full":
            if args.target_exe:
                check.file_info(args.target_exe)
                shutil.copyfile(args.target_exe, stage / check.DESKTOP)
                m["desktop"] = check.file_info(stage / check.DESKTOP)
            prior = json.loads(args.previous_manifest.read_bytes())["assets"] if args.previous_manifest else None
            m["assets"] = deploy_assets.pack(args.assets_root, stage, prior)
            m["runtime"]["packages"] += ["pywebview", "psutil", "pyperclip", "zstandard", "openai"]
            m["runtime"]["windows_packages"] += ["pythonnet", "comtypes", "uiautomation"]
        m["verifier"] = bootstrap(stage)
        raw = check.encoded(m)
        check.write_new(stage / check.MANIFEST, raw)
        check.write_new(stage / f"webot-update-{target[:7]}.md", handoff(m, check.digest(raw)).encode())
        if not out.exists():
            stage.rename(out)
        else:
            for path in stage.iterdir():
                with path.open("rb") as src, (out / path.name).open("xb") as dst:
                    shutil.copyfileobj(src, dst)
    if args.send:
        send(out, m)
    return m


def send(out, m):
    targets = subprocess.run(["tailscale", "file", "cp", "--targets"], capture_output=True,
                             text=True, check=True, timeout=30)
    lines = [line.casefold() for line in targets.stdout.splitlines()]
    check.require(any("doupi" in row.split() and "offline" not in row for row in lines), "未确认 doupi 可用")
    names = [m["bundle"]["name"], check.BOOTSTRAP]
    if m["assets"].get("archive"):
        names.append(m["assets"]["archive"]["name"])
    if m.get("desktop"):
        names.append(check.DESKTOP)
    names.extend([check.MANIFEST, f"webot-update-{m['target'][:7]}.md"])
    for name in names:
        subprocess.run(["tailscale", "file", "cp", "--verbose", "--name", name, str(out / name), "doupi:"],
                       check=True, timeout=180)


def parser():
    p = argparse.ArgumentParser(description=__doc__, allow_abbrev=False)
    p.add_argument("--repo", type=Path, default=Path.cwd())
    p.add_argument("--base", required=True)
    p.add_argument("--target", required=True)
    p.add_argument("--scope", choices=("worker", "full"), required=True)
    p.add_argument("--out-dir", type=Path, required=True, help="新的独立交付目录或空目录")
    p.add_argument("--expected-live-exe-sha256", required=True, type=str.lower)
    p.add_argument("--branch", default="win-worker")
    p.add_argument("--expect-host", default="doupi")
    p.add_argument("--test", action="append", help="追加目标版本内的 tests/test_*.py，可多次指定")
    p.add_argument("--bundle", type=Path, help="复用已有历史增量，缺省从提交构建")
    p.add_argument("--assets-root", type=Path, help="含 ui/dist 与 native/windows 的目录")
    p.add_argument("--target-exe", type=Path, help="full 正式切换使用的同版已验桌面 EXE，只验包可省略")
    p.add_argument("--previous-manifest", type=Path, help="与接收端资源缓存对应的上次 full 清单")
    p.add_argument("--send", choices=["doupi"], help="显式选择才通过 Tailscale 发送")
    return p


def main(argv=None):
    p = parser()
    args = p.parse_args(argv)
    try:
        m = pack(args)
    except (ValueError, OSError, KeyError, TypeError, subprocess.SubprocessError) as exc:
        p.exit(1, f"交付中止 {exc}\n")
    print(args.out_dir, m["scope"], m["target"], check.digest(check.encoded(m)))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
