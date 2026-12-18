"""Offline only. Stop all writers first. Restore only into a new, isolated directory."""
from __future__ import annotations

import argparse
import hashlib
import json
import shutil
import sqlite3
from contextlib import closing, ExitStack
from pathlib import Path

from src.agent.filelock import TryLock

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


def inventory(root):
    result = {}
    for path in root.rglob("*"):
        if path.is_symlink():
            raise ValueError("快照不能包含链接")
        if path.is_file() and path != root / "manifest.json":
            result[path.relative_to(root).as_posix()] = digest(path)
    return result


def verify(root):
    if not (root / "platform/ledger").is_dir() or (root / "manifest.json").is_symlink():
        raise ValueError("缺少执行账或清单异常")
    files = json.loads((root / "manifest.json").read_text("utf-8"))
    if inventory(root) != files or not all("agent/" + name in files for name in (*DATABASES, *STATE)):
        raise ValueError("快照不完整或校验不符")
    for name in STATE:
        json.loads((root / "agent" / name).read_text("utf-8"))
    for name in DATABASES:
        with readonly(root / "agent" / name) as db:
            if db.execute("PRAGMA integrity_check").fetchall() != [("ok",)]:
                raise ValueError("数据库校验失败")
    with readonly(root / "agent/agent.db") as db:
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


def snapshot(home, target, workspace=None, assets=None, sheets=None):
    agent = home / "agent"
    workspace = workspace or agent / "workspace"
    ledger = home / "platform/ledger"
    if not agent.is_dir() or not ledger.is_dir():
        raise ValueError("缺少助手目录或执行账")
    if home.resolve() in target.resolve().parents:
        raise ValueError("快照必须独立保存")
    with ExitStack() as stack:
        for name in ("watch.lock", "execute.lock"):
            lock = TryLock(agent / name)
            if not lock.acquire():
                raise RuntimeError("仍有写入实例")
            stack.callback(lock.release)
        target.mkdir(mode=0o700)
        dest = target / "agent"
        dest.mkdir()
        for name in DATABASES:
            with readonly(agent / name) as source, closing(sqlite3.connect(dest / name)) as out:
                source.backup(out)
                out.execute("PRAGMA journal_mode=DELETE")
        for name in STATE:
            shutil.copyfile(agent / name, dest / name)
        shutil.copytree(ledger, target / "platform/ledger", symlinks=True)
        with readonly(dest / "agent.db") as db:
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
        (target / "manifest.json").write_text(json.dumps(inventory(target), sort_keys=True), "utf-8")
        return verify(target)


def restore(source, target):
    verify(source)
    if source.resolve() in target.resolve().parents:
        raise ValueError("请使用独立目录")
    target.mkdir(mode=0o700)
    shutil.copytree(source, target, dirs_exist_ok=True, symlinks=True)
    return verify(target)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("action", choices=["snapshot", "restore"])
    parser.add_argument("source", type=Path)
    parser.add_argument("target", type=Path)
    parser.add_argument("--workspace", type=Path)
    parser.add_argument("--assets", type=Path)
    parser.add_argument("--sheets", type=Path)
    args = parser.parse_args()
    print(snapshot(args.source, args.target, args.workspace, args.assets, args.sheets) if args.action == "snapshot"
          else restore(args.source, args.target))
