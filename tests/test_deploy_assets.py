"""Synthetic release resources only. Do not load DLLs or launch a desktop."""
import hashlib
import json
import stat
import zipfile
from pathlib import Path
from types import SimpleNamespace

import pytest

from tools import deploy_assets as dep


def make_assets(root, monkeypatch):
    dist = root / dep.DIST
    (dist / "assets").mkdir(parents=True)
    (dist / "desktop.version").write_bytes(b"webot-desktop-5\r\n")
    (dist / "index.html").write_bytes(b'<script type="module" src="/assets/test.js"></script>'
                                      b'<link href="./assets/test.css" rel="stylesheet">')
    for name in ("assets/test.js", "assets/test.css", "favicon.png", "logo-1024.png", "logo-128.png"):
        (dist / name).write_bytes(name.encode())
    (root / dep.NATIVE).mkdir(parents=True)
    monkeypatch.setattr(dep, "DLLS", {name: hashlib.sha256(name.encode()).hexdigest() for name in dep.DLLS})
    for name in dep.DLLS:
        (root / dep.NATIVE / name).write_bytes(name.encode())
    return root


def _snapshot(root):
    return {p.relative_to(root).as_posix(): p.read_bytes() for p in root.rglob("*") if p.is_file()}


def test_full_same_and_renamed_assets(tmp_path, monkeypatch):
    root = make_assets(tmp_path / "root", monkeypatch)
    package, cache = tmp_path / "package", tmp_path / "cache"
    cache.mkdir()
    version = json.loads(json.dumps(dep.pack(root, package)))
    assert len(version["changed"]) == len(version["files"]) == 13
    dep.stage(version, package, None, cache)
    before = _snapshot(cache)
    assert before == _snapshot(root)

    same = dep.pack(root, tmp_path / "same", version)
    assert same["archive"] is None and not same["changed"] and not list((tmp_path / "same").iterdir())
    dest = tmp_path / "source"
    dest.mkdir()
    with pytest.raises(ValueError, match="缓存"):
        dep.stage(same, tmp_path / "same", None, dest)
    dep.stage(same, tmp_path / "same", cache, dest)
    assert _snapshot(dest) == before

    index = root / "ui/dist/index.html"
    index.write_bytes(index.read_bytes().replace(b"test.js", b"new.js"))
    (root / "ui/dist/assets/test.js").rename(root / "ui/dist/assets/new.js")
    delta = dep.pack(root, tmp_path / "delta", same)
    with zipfile.ZipFile(tmp_path / "delta" / dep.ARCHIVE) as z:
        assert z.namelist() == delta["changed"] == ["ui/dist/assets/new.js", "ui/dist/index.html"]
    newer = tmp_path / "newer"
    (newer / "ui").mkdir(parents=True)
    dep.stage(delta, tmp_path / "delta", cache, newer)
    assert _snapshot(newer) == _snapshot(root)
    assert _snapshot(cache) == before
    with pytest.raises(ValueError, match="已存在"):
        dep.stage(delta, tmp_path / "delta", cache, newer)


@pytest.mark.parametrize("name,content", [
    ("native/windows/wx_key.dll", None),
    ("native/windows/WCDB.dll", b"not the pinned file"),
    ("ui/dist/index.html", b'<script src="/assets/missing.js"></script>'),
    ("ui/dist/desktop.version", b"old"),
    ("ui/dist/assets/test.css", None),
    ("ui/dist/favicon.png", b""),
])
def test_invalid_source_rejected_before_pack(tmp_path, monkeypatch, name, content):
    source = make_assets(tmp_path / "source", monkeypatch)
    if content is None:
        (source / name).unlink()
    else:
        (source / name).write_bytes(content)
    with pytest.raises(ValueError):
        dep.pack(source, tmp_path / "out")
    assert not (tmp_path / "out").exists()


@pytest.mark.parametrize("damage", ["dll", "cache", "package", "archive_path", "archive_link", "manifest_path"])
def test_invalid_assets_never_staged(tmp_path, monkeypatch, damage):
    source = make_assets(tmp_path / "source", monkeypatch)
    package, dest = tmp_path / "package", tmp_path / "dest"
    dest.mkdir()
    assets = dep.pack(source, package)
    archive = package / dep.ARCHIVE
    if damage == "cache":
        package = tmp_path / "same"
        assets = dep.pack(source, package, assets)
        (source / "ui/dist/logo-128.png").write_bytes(b"changed")
    elif damage == "dll":
        assets["files"]["native/windows/wx_key.dll"]["sha256"] = "0" * 64
    elif damage == "package":
        archive.write_bytes(archive.read_bytes() + b"extra")
    elif damage == "manifest_path":
        assets["files"]["ui/dist/assets/../escape.js"] = assets["files"].pop("ui/dist/assets/test.js")
    else:
        with zipfile.ZipFile(archive, "w") as z:
            for name in assets["changed"]:
                entry = zipfile.ZipInfo(name)
                if name.endswith(".js"):
                    if damage == "archive_path":
                        entry = zipfile.ZipInfo("../escape.js")
                    else:
                        entry.external_attr = stat.S_IFLNK << 16
                z.writestr(entry, (source / name).read_bytes())
        assets["archive"].update(size=archive.stat().st_size, sha256=hashlib.sha256(archive.read_bytes()).hexdigest())
    with pytest.raises(ValueError):
        dep.stage(assets, package, source, dest)
    assert not list(dest.iterdir()) and not (tmp_path / "escape.js").exists()


def test_reject_reparse_point_without_windows_symlink_privilege(tmp_path, monkeypatch):
    root = make_assets(tmp_path / "root", monkeypatch)
    package, dest = tmp_path / "package", tmp_path / "dest"
    assets = dep.pack(root, package)
    blocked = dest / "native"
    blocked.mkdir(parents=True)
    original = Path.lstat

    def lstat(path):
        if path == blocked:
            return SimpleNamespace(st_mode=stat.S_IFDIR, st_file_attributes=stat.FILE_ATTRIBUTE_REPARSE_POINT)
        return original(path)

    monkeypatch.setattr(Path, "lstat", lstat)
    with pytest.raises(ValueError, match="链接"):
        dep.stage(assets, package, None, dest)
    assert not _snapshot(dest)


def test_reject_symlink_at_cache_or_destination(tmp_path, monkeypatch):
    root = make_assets(tmp_path / "root", monkeypatch)
    package, dest = tmp_path / "package", tmp_path / "dest"
    assets = dep.pack(root, package)
    dest.mkdir()
    outside = tmp_path / "outside"
    outside.mkdir()
    try:
        (dest / "ui").symlink_to(outside, target_is_directory=True)
    except OSError:
        pytest.skip("directory symlinks require a Windows privilege")
    with pytest.raises(ValueError, match="链接"):
        dep.stage(assets, package, None, dest)
    assert not list(outside.iterdir())
    cache = tmp_path / "cache"
    cache.mkdir()
    (cache / "native").symlink_to(root / "native", target_is_directory=True)
    other = tmp_path / "same"
    same = dep.pack(root, other, assets)
    with pytest.raises(ValueError, match="链接"):
        dep.stage(same, other, cache, outside)
    assert not list(outside.iterdir())
