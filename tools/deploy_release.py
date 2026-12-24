"""Local inputs, versioned program files and reversible, non-forcing Git operations.

Only the program is rolled back. A business snapshot is evidence, never an install source.
"""
from __future__ import annotations

import json
import os
import shutil
import subprocess
import tempfile
from pathlib import Path

from tools import agent_snapshot as snap, deploy_assets as assets, snapshot_refs
from tools.deploy_apply import (DESKTOP, checked_path, changes, digest, encoded, export, file_info, git,
                                outside, require, revision, value)


def fingerprint(obj):
    return digest(encoded(obj))


def local(path, *, exists=True):
    raw = Path(path).expanduser()
    require(raw.is_absolute() and ".." not in raw.parts and not raw.drive.startswith("\\\\") and raw.name,
            "需要独立的本机绝对路径")
    require(not raw.is_symlink() and not getattr(raw, "is_junction", lambda: False)(), "拒绝链接或目录联接")
    path = raw.resolve(strict=exists)
    require(raw == path, "部署路径包含链接或目录联接")
    return path


def site_for(args):
    require(args.config_source is not None, "部署必须绑定助手 config.json")
    cfg = local(args.config_source)
    home = cfg.parent
    require(cfg.name == "config.json", "助手配置来源错误")
    prefs = local(home / "assistant.json")
    paths = snapshot_refs.roots(home)
    raw = json.loads(local(args.site).read_text("utf-8-sig"))
    require(isinstance(raw, dict) and {"python", "relay_db", "gateway_config"} <= raw.keys()
            and set(raw) <= {"python", "relay_db", "gateway_config", "local_env", "port", "assets", "prm_python"},
            "请核对本机路径清单字段")
    port = raw.pop("port", 7327)
    require(type(port) is int and 0 < port < 65536, "管理端口不正确")
    if "assets" in raw:
        asset_dir = local(raw.pop("assets"))
        require(paths.get("assets", asset_dir) == asset_dir, "素材路径冲突")
        paths["assets"] = asset_dir
    site = {k: str(local(v)) for k, v in raw.items()}
    site.update(port=port, home=str(home), config=str(cfg), assistant=str(prefs),
                repo=str(local(args.repo)), live_exe=str(local(args.live_exe)),
                bot_db=str(local(json.loads(prefs.read_text("utf-8-sig"))["bot_db"])))
    token = json.loads(cfg.read_text("utf-8-sig")).get("token_file")
    if token:
        site["token_file"] = str(local(Path(site["repo"]) / Path(token).expanduser()))
    for k, v in paths.items():
        site[k] = str(local(v, exists=k == "workspace"))
    site.setdefault("assets", "")
    return site


def configuration(site):
    """The receipt binds values by digest. Never serialize credentials or environment variables."""
    home = Path(site["home"])
    root = Path(site["live_exe"]).parent
    paths = [Path(site[k]) for k in ("config", "assistant", "gateway_config", "python")]
    if "prm_python" in site:
        paths.append(local(site["prm_python"]))
        invite = json.loads(local(site["config"]).read_text("utf-8-sig")).get("invite_day_config")
        if invite:
            paths.append(local(invite))
    paths.extend(Path(site[k]) for k in ("local_env", "token_file") if k in site)
    options = [home / "handcards.json", root / "data/launcher.json", root / ".env", root / ".env.local"]
    return fingerprint([site, [file_info(p) for p in paths],
                        [file_info(p) if os.path.lexists(p) else None for p in options]])


def folders(site):
    repo, app = Path(site["repo"]), Path(site["live_exe"]).parent
    return {key + suffix: root / sub for key, root in (("repo", repo), ("app", app)) if key == "repo" or app != repo
            for suffix, sub in (("_ui", assets.DIST), ("_dll", assets.NATIVE))}


def inventory(path):
    if not os.path.lexists(path):
        return None
    local(path)
    assets._check(path)
    for p in path.rglob("*"):
        assets._check(p, directory=p.is_dir())
    return snap.inventory(path)


def surface(site):
    return dict(exe=file_info(Path(site["live_exe"])), trees={k: inventory(p) for k, p in folders(site).items()})


def binding(args):
    site = site_for(args)
    return dict(settings=configuration(site), files=fingerprint(surface(site)))


def isolate(site, state, package):
    repo = Path(site["repo"])
    roots = [Path(site[k]) for k in ("home", "repo", "workspace", "assets", "sheets") if site.get(k)]
    roots += [Path(site[k]).parent for k in ("live_exe", "relay_db", "bot_db")]
    roots.append(Path(value(repo, "rev-parse", "--path-format=absolute", "--git-common-dir")).resolve())
    outside(state, roots + [package])
    for p in roots + [package]:
        outside(p, [state])
    protected = [Path(v) for k, v in site.items() if k not in ("port", "repo") and v]
    for p in folders(site).values():
        outside(p, protected + [package])
        for source in protected + [package]:
            outside(source, [p])
    require(not git(repo, "ls-files", "--", "ui/dist", "native/windows"), "外部资源与 Git 路径重叠")


def checkout(site, branch, commit):
    repo = Path(site["repo"])
    require(value(repo, "symbolic-ref", "--short", "HEAD") == branch and revision(repo, "HEAD") == commit,
            "仓库分支或提交变化")
    require(not git(repo, "status", "--porcelain=v1", "-z", "--untracked-files=all"), "工作树不干净")
    require(not any(line[:1] != b"H" for line in git(repo, "ls-files", "-v", "-z").split(b"\0") if line),
            "存在忽略变更的索引条目")
    return value(repo, "rev-parse", "HEAD^{tree}")


def check_setup(site, repo):
    env = {k: v for k, v in os.environ.items() if not k.upper().startswith(("PYTHON", "WEBOT_", "RELAY_"))}
    env.update(CLAUDE_RELAY_HOME=site["home"], PYTHONNOUSERSITE="1", NO_PROXY="localhost,127.0.0.1,::1")
    for module, extra in (("src.agent", []), ("src.agent.watch", ["--preflight"])):
        result = subprocess.run([site["python"], "-B", "-X", "utf8", "-m", module,
                                 "--config", site["config"], "--check", *extra], cwd=repo, env=env,
                                stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL,
                                stderr=subprocess.DEVNULL, timeout=90)
        require(result.returncode == 0, "助手配置或网关事件来源预检失败")


def prepare(site, m, state, package, cache):
    """Stage both complete program sets. No branch, checkout or service changes here."""
    repo = Path(site["repo"])
    old, new = state / "original", state / "candidate"
    old.mkdir()
    new.mkdir()
    files = surface(site)
    for key, folder in folders(site).items():
        if files["trees"][key] is not None:
            shutil.copytree(folder, old / key, symlinks=True)
            require(inventory(old / key) == files["trees"][key], "原资源备份不符")
    shutil.copy2(site["live_exe"], old / DESKTOP)
    require(file_info(old / DESKTOP)["sha256"] == m["expected_live_exe_sha256"], "原 EXE 备份不符")
    export(repo, m["base"], old / "source")
    info = m["bundle"]
    bundle = new / checked_path(info["name"])
    shutil.copyfile(package / bundle.name, bundle)
    require(file_info(bundle)["sha256"] == info["sha256"], "暂存包不符")
    git(repo, "fetch", "--no-tags", "--no-write-fetch-head", "--no-auto-maintenance",
        "--no-recurse-submodules", str(bundle), info["ref"])
    actual = changes(repo, m["base"], m["target"], m["scope"])
    require(all(m[k] == v for k, v in actual.items()), "正式导入对象与验收报告不符")
    require(not git(repo, "ls-tree", "-r", m["target"], "--", "ui/dist", "native/windows"), "目标占用外部资源目录")
    export(repo, m["target"], new / "source")
    expected = json.loads(json.dumps(files))
    if m["scope"] == "full":
        assets.stage(m["assets"], package, cache, new)
        shutil.copy2(package / DESKTOP, new / DESKTOP)
        require(file_info(new / DESKTOP) == m["desktop"], "候选 EXE 不符")
        expected["exe"].update(sha256=m["desktop"]["sha256"], size=m["desktop"]["size"])
        for key, contents in files["trees"].items():
            if key.startswith("repo_") or contents is not None:
                sub = assets.DIST if key.endswith("_ui") else assets.NATIVE
                expected["trees"][key] = inventory(new / sub)
    check_setup(site, repo)
    check_setup(site, new / "source")
    return files, expected


def verify_backup(site, state, original):
    exe = state / "original" / DESKTOP
    require(file_info(exe)["sha256"] == original["exe"]["sha256"], "旧版 EXE 备份已变")
    for key, contents in original["trees"].items():
        require(inventory(state / "original" / key) == contents, "旧版资源备份已变")


def install_assets(site, state, original, candidate, *, restore):
    """Swap only exact, known files with the desktop offline. Keep displaced trees as evidence."""
    wanted = original if restore else candidate
    other = candidate if restore else original
    for key, folder in folders(site).items():
        current = inventory(folder)
        if current == wanted["trees"][key]:
            continue
        require(current == other["trees"][key] or (restore and current is None),
                "外部资源不属于本次交付，停止替换")
        src = (state / "original" / key if restore else
               state / "candidate" / (assets.DIST if key.endswith("_ui") else assets.NATIVE))
        require(inventory(src) == wanted["trees"][key], "待装配资源与清单不一致")
        folder.parent.mkdir(parents=True, exist_ok=True)
        local(folder.parent)
        # Staging and quarantine are on the destination volume, even if evidence is on another drive.
        root = Path(site["repo"] if key.startswith("repo_") else site["live_exe"]).parent
        if folder.parent.stat().st_dev == state.stat().st_dev:
            root = state
        outside(root, [Path(site["repo"])])
        hold = Path(tempfile.mkdtemp(prefix=".webot-swap-", dir=root))
        if wanted["trees"][key] is not None:
            shutil.copytree(src, hold / "ready", symlinks=True)
            require(inventory(hold / "ready") == wanted["trees"][key], "复制资源失败")
        if current is not None:
            folder.rename(hold / "prior")
        if wanted["trees"][key] is not None:
            (hold / "ready").rename(folder)
        # Move verified old bytes out of the checkout, never delete an unknown directory.
        if root != state:
            shutil.move(str(hold), str(state / hold.name))
    exe = Path(site["live_exe"])
    if file_info(exe) != wanted["exe"]:
        require(file_info(exe) == other["exe"], "现场 EXE 非预期版本")
        src = state / ("original" if restore else "candidate") / DESKTOP
        with tempfile.TemporaryDirectory(dir=exe.parent) as tmp:
            staged = Path(tmp) / exe.name
            shutil.copy2(src, staged)
            require(file_info(staged) == wanted["exe"], "待安装 EXE 校验失败")
            os.replace(staged, exe)
    require(surface(site) == wanted, "程序成套核验未通过")


def restore_branch(site, m, name):
    """Preserve the target branch and its reflog; never reset the original branch."""
    repo = Path(site["repo"])
    if revision(repo, "HEAD") == m["base"]:
        return
    checkout(site, m["branch"], m["target"])
    git(repo, "switch", "--no-overwrite-ignore", "-c", name, m["base"])
    checkout(site, name, m["base"])
