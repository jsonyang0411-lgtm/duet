"""Restore pinned native files without executing the upstream bundle. Audit our own EXE."""
import argparse
import hashlib
import json
from pathlib import Path

UPSTREAM = "baf3ae423eeb39dc0a18b76d33aeb142f51885be6f943feed10c0df79657f97a"
DLLS = ("MSVCP140.dll", "VCRUNTIME140.dll", "VCRUNTIME140_1.dll", "WCDB.dll", "wcdb_api.dll", "wx_key.dll")


def digest(path):
    return hashlib.sha256(path.read_bytes()).hexdigest()


def restore(path, dest):
    from PyInstaller.archive.readers import CArchiveReader
    if digest(path) != UPSTREAM:
        raise ValueError("Unexpected v1.0.0 bundle digest")
    archive = CArchiveReader(str(path))
    dest.mkdir(exist_ok=True, parents=True)
    for dll in DLLS:
        with (dest / dll).open("xb") as output:
            output.write(archive.extract("lib\\" + dll))


def check_modules(modules):
    # Only process protocols, display fields and phone masking may cross this boundary.
    shared = {"src.agent.watch_instance", "src.agent.heartbeat_io",
              "src.agent.creator_fields", "src.agent.phones"}
    required = {"src.web.agent_supervisor", "src.web.server", "src.web.desktop_selftest",
                "src.web.agent_api", "src.web.agent_views", "src.web.agent_creators", "src.web.desktop_window_test", "tools.desktop_preview",
                "src.relay.http", "src.relay.agent_events", "src.relay.peek", "src.chat_vision",
                "src.relay.group_naming", "src.wechat.chat_chores",
                "src.wechat.wcdb_backend", "src.wechat.cards", "src.wechat.chat_screenshot",
                "src.wechat.ocr.win_ocr", "src.prm.card_waybill"} | shared
    unexpected = {m for m in modules if m.startswith("src.agent.")} - shared
    if required.difference(modules) or unexpected:
        raise ValueError(f"Missing {required.difference(modules)}, unexpected {unexpected}")
    return required


def audit(path, revision):
    from PyInstaller.archive.readers import CArchiveReader
    archive = CArchiveReader(str(path))
    required = check_modules(archive.open_embedded_archive("PYZ.pyz").toc)
    files = {name.replace("\\", "/"): name for name in archive.toc}
    targets = ["native/windows/" + dll for dll in DLLS]
    targets.extend(p.as_posix() for p in Path("ui/dist").rglob("*") if p.is_file())
    for target in targets:
        if archive.extract(files[target]) != Path(target).read_bytes():
            raise ValueError(f"Packaged file differs: {target}")
    manifest = dict(commit=revision, sha256=digest(path), upstream_sha256=UPSTREAM,
                    bundled_files=sorted(targets), checked_modules=sorted(required))
    (path.parent / "manifest.json").write_text(json.dumps(manifest, indent=2), encoding="utf-8")


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("operation", choices=("restore", "audit"))
    parser.add_argument("exe", type=Path)
    parser.add_argument("--dest", type=Path, default=Path("native/windows"))
    parser.add_argument("--revision")
    args = parser.parse_args()
    if args.operation == "restore":
        restore(args.exe, args.dest)
    else:
        audit(args.exe, args.revision)
