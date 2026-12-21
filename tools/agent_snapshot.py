"""Offline only. Stop all writers first. Restore only into a new, isolated directory."""
from __future__ import annotations

import argparse
import hashlib
import json
import shutil
import sqlite3
import stat
import time
from contextlib import closing, ExitStack
from pathlib import Path

from src.agent.filelock import TryLock
from tools import snapshot_refs

DATABASES = ("agent.db", "dossiers.db", "memory.db")
STATE = ("watch.json", "ships.json", "site_subs.json")


def readonly(path):
    return closing(sqlite3.connect(path.resolve().as_uri() + "?mode=ro", uri=True))


def digest(path):
    h = hashlib.sha256()
    with path.open("rb") as stream:
        for chunk in iter(lambda: stream.read(1024 * 1024), b""):
            h.update(chunk)
    return h.hexdigest()


def inventory(root, *, skip_manifest=False):
    if root.is_symlink() or not root.is_dir():
        raise ValueError("缺少目录或路径异常")
    result = {}
    for path in root.rglob("*"):
        if path.is_symlink():
            raise ValueError("快照不能包含链接")
        if path.is_file() and not (skip_manifest and path == root / "manifest.json"):
            result[path.relative_to(root).as_posix()] = digest(path)
    return result


GATEWAY = ("relay.db", "agent_events.db", "agent_send.db")


SITE = "site_subs.json"


def missing(path):
    try:
        info = path.lstat()
    except FileNotFoundError:
        return True
    if not stat.S_ISREG(info.st_mode) or getattr(info, "st_file_attributes", 0) & stat.FILE_ATTRIBUTE_REPARSE_POINT:
        raise ValueError("状态或配置路径异常")
    return False


def site_disabled(config):
    value = json.loads(config.read_text("utf-8-sig"))
    section = value.get("agent", {}) if isinstance(value, dict) else None
    minutes = section.get("site_poll_minutes", 0) if isinstance(section, dict) else None
    if type(minutes) not in (int, float) or minutes != 0:
        raise ValueError("无法确认选款站轮询关闭，不能缺少订阅状态")


def site_absent(agent):
    if not missing(agent / (SITE + ".tmp")):
        raise ValueError("订阅状态存在未完成的临时文件")
    return missing(agent / SITE)


def verify(root, *, full=False, reviewed=None):
    if not (root / "platform/ledger").is_dir() or (root / "manifest.json").is_symlink():
        raise ValueError("缺少执行账或清单异常")
    files = json.loads((root / "manifest.json").read_text("utf-8"))
    if inventory(root, skip_manifest=True) != files:
        raise ValueError("快照不完整或校验不符")
    absent = []
    handoff = None
    databases = [root / "agent" / name for name in DATABASES]
    if full or "machine/point.json" in files:
        required = {"gateway/" + name for name in GATEWAY} | {"machine/config.json", "machine/point.json"}
        if not required.issubset(files):
            raise ValueError("缺少网关、配置或停写记录")
        for name in ("point.json", "config.json"):
            if not isinstance(json.loads((root / "machine" / name).read_text("utf-8-sig")), dict):
                raise ValueError("本机配置或停写记录格式错误")
        point = json.loads((root / "machine/point.json").read_text("utf-8-sig"))
        absent = point.get("absent_state", [])
        handoff = point.get("retire_proposed")
        if handoff is not None and not full:
            raise ValueError("迁移快照必须全库隔离还原")
        if absent != []:
            if absent != [SITE] or not site_absent(root / "agent"):
                raise ValueError("缺席记录与快照不一致")
            site_disabled(root / "machine/config.json")
        databases.extend(root / "gateway" / name for name in GATEWAY)
        if not (root / "gateway/agent_send_uploads").is_dir():
            raise ValueError("缺少网关上传目录")
        for name, table in zip(GATEWAY, ("relay_jobs", "agent_events", "agent_sends")):
            with readonly(root / "gateway" / name) as db:
                db.execute(f"SELECT 1 FROM {table} LIMIT 1")
    for name in (*DATABASES, *STATE):
        if name in absent:
            continue
        if "agent/" + name not in files:
            raise ValueError("缺少助手数据库或状态")
        if name in STATE:
            json.loads((root / "agent" / name).read_text("utf-8"))
    for path in databases:
        with readonly(path) as db:
            if db.execute("PRAGMA integrity_check").fetchall() != [("ok",)]:
                raise ValueError("数据库校验失败")
    with readonly(root / "agent/agent.db") as db:
        if handoff is not None:
            snapshot_refs.verify(db, files, handoff, reviewed)
        elif reviewed is not None:
            raise ValueError("不是已核对的迁移快照")
        return dict(db.execute("SELECT state,count(*) FROM items GROUP BY state"))


def attachments(db):
    for payload, images in db.execute("SELECT payload,images FROM items WHERE state IN "
                                      "('proposed','approved','executing','unknown')"):
        data = json.loads(payload)
        yield from data.get("files", [])
        if data.get("spec"):
            yield {"path": data["spec"], "sha256": data["spec_sha256"]}
        for image in json.loads(images):
            yield {"path": image}
    if db.execute("SELECT 1 FROM sqlite_master WHERE name='card_files'").fetchone():
        for files, in db.execute("SELECT files FROM card_files WHERE bundle IN (SELECT bundle FROM items "
                                 "WHERE state IN ('proposed','approved','executing','unknown'))"):
            for path in json.loads(files):
                yield {"path": path}
    if db.execute("SELECT 1 FROM sqlite_master WHERE name='scheduled_sends'").fetchone():
        for files, in db.execute("SELECT files FROM scheduled_sends WHERE state IN ('pending','sending')"):
            yield from json.loads(files)


def review(home, legacy=None):
    paths = snapshot_refs.roots(home, legacy)
    with readonly(home / "agent/agent.db") as db:
        db.execute("BEGIN")
        return snapshot_refs.summary(snapshot_refs.scan(db, paths, digest))


def check_retired(source, home, reviewed):
    """Read-only gate after agent_recovery, before launching a writer."""
    if not reviewed:
        raise ValueError("缺少迁移附件核对码")
    verify(source, full=True, reviewed=reviewed)
    query = "SELECT id,bundle,n,kind,digest,key,record,released,state FROM items"
    with readonly(source / "agent/agent.db") as old, readonly(home / "agent/agent.db") as live:
        current = {row[0]: row for row in live.execute(query)}
        previous = list(old.execute(query))
    counts = {"retired": 0, "unknown": 0}
    for row in previous:
        state = row[-1]
        if state in ("proposed", "approved", "unknown"):
            wanted = "unknown" if state == "unknown" else "stale"
            if current.get(row[0]) != (*row[:-1], wanted):
                raise ValueError("旧卡未失效或历史执行证据变化，禁止启动")
            counts["unknown" if wanted == "unknown" else "retired"] += 1
    if (any(row[-1] in ("proposed", "approved", "executing") for row in current.values())
            or sum(row[-1] == "unknown" for row in current.values()) != counts["unknown"]):
        raise ValueError("仍有在途、待批或新增未决项，禁止启动")
    return counts


def snapshot(home, target, workspace=None, assets=None, sheets=None, *, relay_db=None, local_settings=None,
             reviewed=None, legacy=None):
    if legacy and not reviewed:
        raise ValueError("历史对图目录仅用于核对过的迁移快照")
    if reviewed is not None:
        if not reviewed or not relay_db or any((workspace, assets, sheets)):
            raise ValueError("迁移快照须用真实配置的目录及六库")
        paths = snapshot_refs.roots(home, legacy)
        workspace, assets, sheets = paths["workspace"], paths.get("assets"), paths["sheets"]
    agent = home / "agent"
    workspace = workspace or agent / "workspace"
    ledger = home / "platform/ledger"
    if not agent.is_dir() or not ledger.is_dir():
        raise ValueError("缺少助手目录或执行账")
    if local_settings and not relay_db:
        raise ValueError("附加设置仅随全库快照保存")
    roots = [p for p in (home, workspace, assets, sheets, local_settings, legacy, relay_db.parent if relay_db else None) if p]
    if any(p.resolve() in target.resolve().parents for p in roots):
        raise ValueError("快照必须独立保存")
    with ExitStack() as stack:
        for name in ("watch.lock", "execute.lock"):
            lock = TryLock(agent / name)
            if not lock.acquire():
                raise RuntimeError("仍有写入实例")
            stack.callback(lock.release)
        dest = target / "agent"
        sources = [(agent / name, dest / name) for name in DATABASES]
        if relay_db:
            sources.append((relay_db, target / "gateway/relay.db"))
            sources.extend((relay_db.with_name(name), target / "gateway" / name) for name in GATEWAY[1:])
            if len({p.resolve() for p, _ in sources}) != len(sources):
                raise ValueError("网关主库和事件库必须独立")
        # Reserve all SQLite writers before reading any database. Backup from separate read-only handles.
        for path, _ in sources:
            if path.is_symlink() or not path.is_file() or not path.stat().st_size:
                raise ValueError("缺少数据库或路径异常")
            guard = stack.enter_context(closing(sqlite3.connect(path.resolve().as_uri() + "?mode=rw", uri=True, timeout=0)))
            guard.execute("BEGIN IMMEDIATE")
        target.mkdir(mode=0o700)
        dest.mkdir()
        # Only a full snapshot has the frozen config to prove the site was off.
        absent = [SITE] if relay_db and site_absent(agent) else []
        frozen = {}
        for name in STATE:
            if name in absent:
                continue
            path = agent / name
            if missing(path):
                raise ValueError("缺少必需的助手状态")
            frozen[path] = digest(path)
            json.loads(path.read_text("utf-8"))
        original_ledger = inventory(ledger)
        if relay_db:
            machine = target / "machine"
            machine.mkdir()
            (target / "gateway").mkdir()
            uploads = relay_db.with_name("agent_send_uploads")
            original_uploads = inventory(uploads)
            shutil.copytree(uploads, target / "gateway/agent_send_uploads", symlinks=True)
            config = home / "config.json"
            if missing(config):
                raise ValueError("缺少本机配置")
            frozen[config] = digest(config)
            shutil.copyfile(config, machine / "config.json")
            point = {"stopped_at": time.time(), "databases": len(sources)}
            if absent:
                site_disabled(machine / "config.json")
                point["absent_state"] = absent
            (machine / "point.json").write_text(json.dumps(point), "utf-8")
            if local_settings:
                original_settings = inventory(local_settings)
                shutil.copytree(local_settings, machine / "settings", symlinks=True)
        for path, copy in sources:
            with readonly(path) as source, closing(sqlite3.connect(copy)) as out:
                source.backup(out)
                out.execute("PRAGMA journal_mode=DELETE")
        for name in STATE:
            if name not in absent:
                shutil.copyfile(agent / name, dest / name)
        shutil.copytree(ledger, target / "platform/ledger", symlinks=True)
        with readonly(dest / "agent.db") as db:
            if reviewed is not None:
                if snapshot_refs.fingerprint(snapshot_refs.scan(db, paths, digest)) != reviewed:
                    raise ValueError("附件或卡片变化，请重新核对")
                handoff = snapshot_refs.scan(db, paths, digest, dest)
                if snapshot_refs.fingerprint(handoff) != reviewed:
                    raise ValueError("附件或卡片变化，请重新核对")
                point["retire_proposed"] = handoff
                (machine / "point.json").write_text(json.dumps(point), "utf-8")
            else:
                for entry in attachments(db):
                    rel = Path(entry["path"])
                    root, folder = workspace, "workspace"
                    if rel.parts[:1] == ("assets",):
                        if not assets:
                            raise ValueError("需提供素材目录")
                        root, folder, rel = assets, "assets", Path(*rel.parts[1:])
                    source = (root / rel).resolve()
                    if rel.is_absolute() and assets and assets.resolve() in source.parents:
                        root, folder = assets, "assets"
                    elif rel.is_absolute() and sheets and sheets.resolve() in source.parents:
                        root, folder = sheets, "sheets"
                    copy = dest / folder / source.relative_to(root.resolve())
                    copy.parent.mkdir(parents=True, exist_ok=True)
                    shutil.copyfile(source, copy)
                    if entry.get("sha256") and digest(copy) != entry["sha256"]:
                        raise ValueError("附件与预览不一致")
        for path, sha in frozen.items():
            copy = dest / path.name if path.parent == agent else target / "machine" / path.name
            if missing(path) or digest(path) != sha or digest(copy) != sha:
                raise ValueError("停写期间配置或状态发生变化")
        if original_ledger != inventory(ledger) or inventory(target / "platform/ledger") != original_ledger:
            raise ValueError("停写期间执行账发生变化")
        if relay_db and (original_uploads != inventory(uploads)
                         or inventory(target / "gateway/agent_send_uploads") != original_uploads):
            raise ValueError("停写期间网关上传目录发生变化")
        if local_settings and (original_settings != inventory(local_settings)
                               or inventory(machine / "settings") != original_settings):
            raise ValueError("停写期间附加设置发生变化")
        if relay_db and site_absent(agent) != bool(absent):
            raise ValueError("停写期间订阅状态发生变化")
        if reviewed is not None and review(home, legacy)["token"] != reviewed:
            raise ValueError("停写期间附件或卡片变化")
        (target / "manifest.json").write_text(json.dumps(inventory(target, skip_manifest=True), sort_keys=True), "utf-8")
        return verify(target, full=bool(relay_db), reviewed=reviewed)


def restore(source, target, *, full=False, reviewed=None):
    verify(source, full=full, reviewed=reviewed)
    if source.resolve() in target.resolve().parents:
        raise ValueError("请使用独立目录")
    target.mkdir(mode=0o700)
    shutil.copytree(source, target, dirs_exist_ok=True, symlinks=True)
    return verify(target, full=full, reviewed=reviewed)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("action", choices=["review", "snapshot", "restore", "check-retired"])
    parser.add_argument("source", type=Path)
    parser.add_argument("target", type=Path, nargs="?")
    parser.add_argument("--legacy-sheets", type=Path, help="已核对的旧对图单直接父目录")
    parser.add_argument("--reviewed-proposed", help="仅本次迁移使用，旧待批将全部失效，须给出独立核对的附件清单摘要")
    parser.add_argument("--workspace", type=Path)
    parser.add_argument("--assets", type=Path)
    parser.add_argument("--sheets", type=Path)
    parser.add_argument("--relay-db", type=Path, help="停写后的网关主库，事件库位于同目录")
    parser.add_argument("--local-settings", type=Path, help="经核对的附加设置目录，不含活库和登录凭证")
    parser.add_argument("--full", action="store_true", help="要求同时包含网关主库、事件库、发送库、上传目录和本机配置")
    args = parser.parse_args()
    if args.action == "review":
        if any((args.target, args.reviewed_proposed, args.workspace, args.assets, args.sheets, args.relay_db, args.local_settings)):
            parser.error("预检只接收家目录和可选旧对图目录")
        print(json.dumps(review(args.source, args.legacy_sheets), ensure_ascii=False))
    elif not args.target or (args.reviewed_proposed is not None and not args.full):
        parser.error("需要目标目录，迁移核对必须指定 --full")
    elif args.action == "check-retired":
        print(json.dumps(check_retired(args.source, args.target, args.reviewed_proposed)))
    elif args.action == "snapshot":
        if args.full and not args.relay_db:
            parser.error("全库快照需要 --relay-db")
        print(snapshot(args.source, args.target, args.workspace, args.assets, args.sheets,
                       relay_db=args.relay_db, local_settings=args.local_settings,
                       reviewed=args.reviewed_proposed, legacy=args.legacy_sheets))
    else:
        print(restore(args.source, args.target, full=args.full or bool(args.relay_db), reviewed=args.reviewed_proposed))
