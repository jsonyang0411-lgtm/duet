"""Explicit, reviewed exception for never-executed proposals during a full, manual-only P19 cutover."""
from __future__ import annotations

import hashlib
import json
import shutil
import stat
from pathlib import Path


def fingerprint(value):
    return hashlib.sha256(json.dumps(value, sort_keys=True, ensure_ascii=True).encode()).hexdigest()


def _plain(path, *, directory=False):
    info = path.lstat()
    if (getattr(info, "st_file_attributes", 0) & stat.FILE_ATTRIBUTE_REPARSE_POINT
            or not (stat.S_ISDIR if directory else stat.S_ISREG)(info.st_mode)):
        raise ValueError("附件路径不是普通文件或目录")
    return path


def _root(value):
    path = Path(value).expanduser()
    if not path.is_absolute() or ".." in path.parts or path.drive.startswith("\\\\") or not path.name:
        raise ValueError("须核对本机绝对目录，禁止网络路径或盘根")
    return path


def roots(home, legacy=None):
    config = _plain(home / "config.json")
    data = json.loads(config.read_text("utf-8-sig"))
    work = data.get("agent", {}).get("workspace") or home / "agent/workspace"
    try:
        prefs = _plain(home / "assistant.json")
    except FileNotFoundError:
        settings = {}
    else:
        settings = json.loads(prefs.read_text("utf-8-sig"))
    sheets = str(settings.get("sheets_dir") or "").strip()
    paths = {"workspace": _root(work), "sheets": _root(sheets or home / "assistant/sheets")}
    prm = str(data.get("prm_workspace") or "").strip()
    if prm:
        paths["assets"] = _root(prm) / "assets"
    if legacy:
        paths["old_sheets"] = _root(legacy)
    _plain(paths["workspace"], directory=True)
    return paths


def _owner(row):
    ident, bundle, n, state, kind, key, record, released, payload, images, digest = row
    eligible = (state == "proposed" and kind in ("order", "send") and key == "" and
                json.loads(record) == {} and released == 0)
    return dict(id=ident, bundle=bundle, n=n, state=state, kind=kind, eligible=eligible,
                binding=fingerprint(row))


def references(db):
    owners = {}
    for row in db.execute("SELECT id,bundle,n,state,kind,key,record,released,payload,images,digest FROM items "
                          "WHERE state IN ('proposed','approved','executing','unknown') ORDER BY id"):
        owner = _owner(row)
        owners.setdefault(row[1], []).append(owner)
        data = json.loads(row[8])
        for part in data.get("files", []):
            yield [owner], "files", part["path"], part["sha256"]
        if data.get("spec"):
            yield [owner], "spec", data["spec"], data["spec_sha256"]
        for image in json.loads(row[9]):
            yield [owner], "images", image, None
    if db.execute("SELECT 1 FROM sqlite_master WHERE type='table' AND name='card_files'").fetchone():
        for bundle, paths in db.execute("SELECT bundle,files FROM card_files ORDER BY bundle"):
            if bundle in owners:
                for path in json.loads(paths):
                    yield owners[bundle], "card_files", path, None
    if db.execute("SELECT 1 FROM sqlite_master WHERE type='table' AND name='scheduled_sends'").fetchone():
        for ident, state, raw in db.execute("SELECT id,state,files FROM scheduled_sends "
                                            "WHERE state IN ('pending','sending','delegated') ORDER BY id"):
            for part in json.loads(raw):
                yield [dict(id=ident, state=state, kind="scheduled", eligible=False)], "scheduled", part["path"], part["sha256"]


def _location(paths, field, raw):
    if not isinstance(raw, str) or not raw.strip():
        raise ValueError("附件路径为空")
    path = Path(raw.replace("\\", "/"))
    if ".." in path.parts or path.drive.startswith("\\\\") or any(":" in p for p in path.parts if p != path.anchor):
        raise ValueError("附件路径越界")
    if path.anchor:
        if not path.is_absolute():
            raise ValueError("附件路径未指定本机盘符")
        for name in ("assets", "sheets", "workspace", "old_sheets"):
            if name in paths and paths[name] in path.parents:
                if name == "old_sheets" and (field not in ("images", "card_files") or path.parent != paths[name]):
                    raise ValueError("旧对图目录只可用于直接引用的历史附图")
                return name, path.relative_to(paths[name])
        raise ValueError("绝对路径未归属，历史附图需核实原目录后单独传入")
    if path.parts[:1] == ("assets",):
        if "assets" not in paths:
            raise ValueError("未配置素材库，不能把素材当作缺件")
        return "assets", Path(*path.parts[1:])
    return "workspace", path


def _source(root, rel, old):
    if not rel.name:
        raise ValueError("缺少附件文件名")
    # A missing drive or material root is not proof of a missing file.
    _plain(Path(root.anchor), directory=True)
    if not old:
        _plain(root, directory=True)
    try:
        if old:
            _plain(root, directory=True)
        current = root
        for part in rel.parts[:-1]:
            current = _plain(current / part, directory=True)
        return _plain(current / rel.name)
    except FileNotFoundError as exc:
        if getattr(exc, "winerror", None) not in (None, 2, 3):
            raise
        return None


def scan(db, paths, digest, dest=None):
    entries = []
    for owners, field, raw, expected in references(db):
        name, rel = _location(paths, field, raw)
        path = _source(paths[name], rel, name == "old_sheets")
        if field in ("files", "spec", "scheduled") and not expected:
            raise ValueError("附件缺少原始指纹")
        actual = digest(path) if path else None
        if path and expected and actual != expected:
            raise ValueError("附件与预览不一致")
        if not path and not all(owner["eligible"] for owner in owners):
            raise ValueError("缺失附件涉及不可豁免的卡片或定时任务")
        stored = (Path(name) / rel).as_posix() if path else None
        entries.append(dict(owners=owners, field=field, root=name, ref=fingerprint([raw, expected]),
                            saved=stored, sha256=actual))
        if dest and path:
            copy = dest / stored
            copy.parent.mkdir(parents=True, exist_ok=True)
            shutil.copyfile(path, copy)
            if digest(copy) != actual:
                raise ValueError("附件复制期间发生变化")
    return dict(roots=fingerprint({k: str(v) for k, v in paths.items()}), entries=entries)


def summary(report):
    entries = report["entries"]
    absent = [e for e in entries if not e["saved"]]
    return dict(total=len(entries), present=len(entries)-len(absent), missing=len(absent),
                review=[dict(owners=[(o["bundle"], o["n"], o["kind"]) for o in e["owners"]],
                             field=e["field"], root=e["root"]) for e in absent],
                token=fingerprint(report))


def verify(db, files, report, token):
    if not token or fingerprint(report) != token:
        raise ValueError("迁移附件清单须按原核对码复核，仅可隔离还原")
    rows = list(references(db))
    if len(rows) != len(report["entries"]):
        raise ValueError("附件引用数量不一致")
    for (owners, field, raw, expected), entry in zip(rows, report["entries"]):
        if (owners != entry["owners"] or field != entry["field"] or
                fingerprint([raw, expected]) != entry["ref"]):
            raise ValueError("附件与原卡不符")
        if entry["saved"]:
            if (not entry["sha256"] or files.get("agent/" + entry["saved"]) != entry["sha256"]
                    or (expected and entry["sha256"] != expected)):
                raise ValueError("迁移附件缺失或与预览不符")
        elif entry["sha256"] or not all(o["eligible"] for o in owners):
            raise ValueError("缺件清单含不可豁免的记录")
