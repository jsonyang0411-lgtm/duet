"""Versioned UI and native assets outside Git. Never extract arbitrary ZIP paths."""
from __future__ import annotations

import hashlib
import io
import re
import stat
import zipfile
import zlib
from html.parser import HTMLParser
from pathlib import Path

from tools.probe_source_desktop import DLLS, UI

ARCHIVE = "deploy-assets.zip"
DIST = "ui/dist/"
NATIVE = "native/windows/"
PAGES = {"desktop.version", "index.html", "favicon.png", "logo-1024.png", "logo-128.png"}


def _require(ok, message):
    if not ok:
        raise ValueError(message)


def _check(path, directory=True):
    info = path.lstat()
    linked = getattr(info, "st_file_attributes", 0) & stat.FILE_ATTRIBUTE_REPARSE_POINT
    valid = stat.S_ISDIR(info.st_mode) if directory else stat.S_ISREG(info.st_mode) and info.st_nlink == 1
    _require(valid and not linked, f"资源路径类型错误或存在链接 {path.name}")


def _read(root, name):
    path = root
    _check(path)
    for part in name.split("/")[:-1]:
        path /= part
        _check(path)
    path = root / name
    _check(path, directory=False)
    return path.read_bytes()


def _meta(data):
    return {"size": len(data), "sha256": hashlib.sha256(data).hexdigest()}


def _names(names):
    # Only the two Vite output names vary. Restrict these before any filesystem lookup.
    fixed = {DIST + name for name in PAGES} | {NATIVE + name for name in DLLS}
    variable = set(names) - fixed
    _require(fixed <= set(names) and len(variable) == 2, "需要完整的 7 个 UI 文件与 6 个 DLL")
    for ext in ("js", "css"):
        pattern = DIST + r"assets/(?!(?i:con|prn|aux|nul|com\d|lpt\d)\.)[a-zA-Z0-9_-]+\." + ext
        _require(any(re.fullmatch(pattern, name) for name in variable), "UI 资源名称或路径不符")


def _manifest(assets):
    _require(isinstance(assets, dict), "缺少资源清单")
    files = assets.get("files")
    _require(isinstance(files, dict) and all(isinstance(name, str) for name in files), "资源清单格式错误")
    _names(files)
    for name, item in files.items():
        _require(isinstance(item, dict) and type(item.get("size")) is int and item["size"] > 0
                 and isinstance(item.get("sha256"), str) and re.fullmatch("[0-9a-f]{64}", item["sha256"]),
                 f"资源摘要格式错误 {name}")
    for name, digest in DLLS.items():
        _require(files[NATIVE + name]["sha256"] == digest, f"DLL 固定摘要不符 {name}")
    return files


class _References(HTMLParser):
    def __init__(self):
        super().__init__()
        self.scripts = set()
        self.links = set()

    def handle_starttag(self, tag, attrs):
        if tag in ("script", "link"):
            key = "src" if tag == "script" else "href"
            url = dict(attrs).get(key) or ""
            if url:
                ref = url.removeprefix("./") if url.startswith("./") else url.removeprefix("/")
                (self.scripts if tag == "script" else self.links).add(DIST + ref)


def _verify_ui(data):
    _require(data[DIST + "desktop.version"].decode("utf-8").strip() == UI, "桌面 UI 版本不符")
    refs = _References()
    refs.feed(data[DIST + "index.html"].decode("utf-8"))
    refs.close()
    _require(refs.scripts == {name for name in data if name.endswith(".js")}
             and refs.links <= data.keys(), "桌面 HTML 引用资源不符")


def pack(root: Path, out: Path, previous: dict | None = None) -> dict:
    """Always hash the complete local release. The ZIP contains only changed files."""
    for folder in ("", "ui", "ui/dist", "ui/dist/assets", "native", "native/windows"):
        _check(root / folder)
    names = {DIST + path.name for path in (root / DIST).iterdir() if path.name != "assets"}
    names.update(DIST + "assets/" + path.name for path in (root / DIST / "assets").iterdir())
    names.update(NATIVE + path.name for path in (root / NATIVE).iterdir())
    _names(names)
    data = {name: _read(root, name) for name in sorted(names)}
    files = {name: _meta(raw) for name, raw in data.items()}
    _manifest({"files": files})
    _verify_ui(data)
    prior = _manifest(previous) if previous is not None else {}
    changed = [name for name in files if files[name] != prior.get(name)]
    out.mkdir(parents=True, exist_ok=True)
    _check(out)
    result = dict(files=files, changed=changed, archive=None)
    if changed:
        buffer = io.BytesIO()
        with zipfile.ZipFile(buffer, "w") as archive:
            for name in changed:
                archive.writestr(zipfile.ZipInfo(name), data[name], compress_type=zipfile.ZIP_DEFLATED)
        raw = buffer.getvalue()
        with (out / ARCHIVE).open("xb") as stream:
            stream.write(raw)
        result["archive"] = dict(name=ARCHIVE, **_meta(raw))
    return result


def _unpack(raw, changed, files):
    try:
        with zipfile.ZipFile(io.BytesIO(raw)) as archive:
            entries = archive.infolist()
            _require([item.orig_filename for item in entries] == changed, "资源包文件清单不符")
            for item in entries:
                _require(stat.S_IFMT(item.external_attr >> 16) in (0, stat.S_IFREG)
                         and not (item.external_attr & stat.FILE_ATTRIBUTE_REPARSE_POINT)
                         and item.file_size == files[item.filename]["size"], "资源包文件类型或长度不符")
            return {name: archive.read(name) for name in changed}
    except (zipfile.BadZipFile, RuntimeError, zlib.error, EOFError) as error:
        raise ValueError("资源 ZIP 无法读取") from error


def stage(assets: dict, package: Path, cache: Path | None, destination: Path) -> None:
    """Materialize only verified bytes in a fresh, isolated source export."""
    files = _manifest(assets)
    changed = assets.get("changed")
    _require(isinstance(changed, list) and changed == sorted(name for name in files if name in changed),
             "增量资源清单不符")
    data = {}
    if changed:
        raw = _read(package, ARCHIVE)
        meta = assets.get("archive")
        _require(isinstance(meta, dict) and type(meta.get("size")) is int
                 and meta == dict(name=ARCHIVE, **_meta(raw)), "资源包摘要不符")
        data = _unpack(raw, changed, files)
    else:
        _require("archive" in assets and assets["archive"] is None, "无增量时不应声明资源包")
    for name, item in files.items():
        if name not in data:
            if cache is None:
                raise ValueError(f"缺少资源缓存 {name}")
            data[name] = _read(cache, name)
        _require(_meta(data[name]) == item, f"资源摘要不符 {name}")
    _verify_ui(data)

    # An exported source tree may have ui/ and native/, never the ignored output trees.
    _check(destination)
    for folder in (destination / DIST, destination / NATIVE):
        if folder.parent.exists() or folder.parent.is_symlink():
            _check(folder.parent)
        _require(not folder.exists() and not folder.is_symlink(), "资源目标目录已存在")
    (destination / DIST / "assets").mkdir(parents=True)
    (destination / NATIVE).mkdir(parents=True)
    for name, raw in data.items():
        with (destination / name).open("xb") as stream:
            stream.write(raw)
