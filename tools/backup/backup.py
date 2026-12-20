#!/usr/bin/env python3
"""每天一份备份（2026-11-20）：生产电脑上重新做不出来的东西打成一个带日期的 zip。

  python -X utf8 tools\\backup\\backup.py run --config <备份的配置.json>      做一份、校验、留最近 keep 份、拷 / 发出去
  python -X utf8 tools\\backup\\backup.py status --config <备份的配置.json>   上一次怎样
  python -X utf8 tools\\backup\\backup.py verify <zip>                        校验一份：CRC、清单、每个数据库再打开查一遍
  python -X utf8 tools\\backup\\backup.py restore <zip> --to <空文件夹>        解到一个空的文件夹，写 RESTORE.md（怎么放回去）

zip 里有（``plan_parts``）：机器人 ``data\\`` 里每个 SQLite 数据库的一致快照（sqlite3 的 backup API，机器人开着也行，从不直接
拷正在用的文件；每个都 ``PRAGMA integrity_check``，prm.db 还记合作单几张、最大几号），``data\\`` 下面一层的 .json，机器人的
``.env``；业务资料目录的 ``kb\\``、``deals\\``、``inbox\\``、``.prm_db``、``assets\\``（不要 ``assets\\products``）；
``.claude-relay\\`` 的 ``config.json``、``handcards.json``、``platform\\creator-invites``（不要工作文件夹、日志、锁）、
``platform\\ledger``、``kb-backup``、``draft-context``、``sample-site``；这次用的备份配置；``MANIFEST.json``（每一样几个文件、
多大，数据库查得怎样，没备份什么、为什么）。zip 里有密钥和达人的个人信息：文件 0600（macOS；Windows 上是用户目录的权限）。

由 Windows 的计划任务每天起一次（不靠 worker：worker 停了也要备份）。失败了（一样读不了、完整性不对、zip 没写成或校验不过、
copy_to / send_to 没成）经机器人的 /relay/notify 给管理员自己的微信发一句中文（借 tools/creator_invite/invite.py 的
``admin_teller``）；成功什么都不说。输出只有个数和大小，从不印文件内容、密钥、达人的名字和号码。

只用标准库，macOS 自带的 Python 3.9 能跑。退出码：0 好了；1 备份不全或没做成；2 用法或配置不对；3 备份好了、拷 / 发没成；
4 另一个备份正在跑。
"""

from __future__ import annotations

import argparse
import hashlib
import importlib.util
import json
import ntpath
import os
import platform as platform_module
import posixpath
import re
import shutil
import socket
import sqlite3
import subprocess
import sys
import tempfile
import time
import zipfile
from datetime import datetime
from pathlib import Path
from typing import Callable, Dict, List, Optional, Tuple

TOOL_DIR = Path(__file__).resolve().parent
REPO = TOOL_DIR.parents[1]
IS_WINDOWS = os.name == "nt"
INVITE_FILE = REPO / "tools" / "creator_invite" / "invite.py"
OSCOMPAT_FILE = REPO / "src" / "prm" / "oscompat.py"

EXIT_OK, EXIT_FAILED, EXIT_USAGE, EXIT_NOT_DELIVERED, EXIT_BUSY = 0, 1, 2, 3, 4

ZIP_NAME = re.compile(r"^webot-backup-(\d{8}-\d{6})(?:-(\d+))?(-partial)?\.zip$")
PART_PREFIX = ".webot-backup-"            # the zip being written: <dest>/.webot-backup-<stamp>.zip.part
SNAP_PREFIX = ".snap-"                    # the databases' snapshots while a backup runs
STATUS_FILE = "last-backup.json"
LOCK_FILE = ".backup.lock"
MANIFEST = "MANIFEST.json"
RESTORE_DOC = "RESTORE.md"
SQLITE_MAGIC = b"SQLite format 3\x00"
DB_SIDE_FILES = ("-wal", "-shm", "-journal")
PRM_DB = "prm.db"
DB_BUSY_SEC = 120                          # how long a snapshot may wait for a read lock (another program writing)
DATA_JSON_MAX = 5 * 1024 * 1024            # data\*.json bigger than this are not small settings
SPACE_MARGIN = 64 * 1024 * 1024
TELL_SOURCE = "backup"                     # /relay/notify's ``source``
COPY_CHUNK = 1024 * 1024
REPLACE_TRIES, REPLACE_PAUSE_SEC = 5, 0.2
# already compressed: stored as they are (deflating them again only costs time)
STORED_EXTS = {".jpg", ".jpeg", ".png", ".gif", ".webp", ".heic", ".mp4", ".mov", ".mp3", ".m4a", ".amr", ".silk",
               ".zip", ".gz", ".7z", ".rar", ".pdf", ".xlsx", ".docx", ".pptx"}

DEFAULTS = {
    "relay_home": "~/.claude-relay",
    "dest": "~/webot-backups",
    "keep": 14,
    "copy_to": "",
    "send_to": "",
    "send_timeout": 1800,
    "tailscale": "",
    "missing_ok": [],
}
KEYS = {"bot_dir", "relay_home", "workspace", "dest", "keep", "copy_to", "send_to", "send_timeout", "tailscale",
        "worker_config", "missing_ok"}
DEVICE_NAME = re.compile(r"^[A-Za-z0-9][A-Za-z0-9._-]{0,62}$")

# what is left out of relay_home, its platform\ folder, the workspace and the bot's data\ (MANIFEST.json says why)
RELAY_LEFT = (
    ("logs", "日志"),
    ("outbox*", "worker 交给机器人的结果：交完就空"),
    ("inbox", "worker 收到的附件：任务做完就不用"),
    ("peek", "读聊天存下的图（只留 7 天）"),
    ("sessions*", "cc 用的会话"),
    ("*.log", "日志"),
    ("*.lock", "锁文件"),
    ("token", "中转口令：和机器人 .env 的 CLAUDE_RELAY_TOKEN 一样（备份里有 .env）"),
    ("deepseek.key", "DeepSeek 密钥：在这台电脑上重新建（docs/windows-worker.md 第二节第 3 条）"),
    ("claude-deepseek", "DeepSeek 用的 Claude Code 设置目录：worker 自己会建"),
    ("restart*", "重启文件"),
    ("*.stop", "停止文件"),
)
PLATFORM_LEFT = (
    ("hat-index", "帽子图库（约 1.4 GB）：能重新装"),
    ("win-pack", "装机用的包：能重新做"),
    ("*.lock", "锁文件"),
    ("*.log", "日志"),
    ("*.stop", "停止文件"),
)
DATA_LEFT = (
    ("*.log", "日志"),
    ("*.log.*", "日志"),
    ("*.jsonl", "记录（日志一类）"),
    ("*-wal", "数据库的日志文件：快照里已经有了"),
    ("*-shm", "数据库的日志文件：快照里已经有了"),
    ("*-journal", "数据库的日志文件：快照里已经有了"),
    ("media_cache", "缓存"),
    ("claude_relay_files", "中转任务的文件（草稿附件、对图单）：重新预览会再做"),
    ("edge_files", "中转任务的文件"),
    ("group-try", "试拉群时的截图"),
    ("models", "语音识别的模型：能重新下载"),
    ("vision_screenshots", "截图"),
)
NOT_LISTED = "不在备份清单里"
INVITE_WORK = re.compile(r"^(work-.*|run-.*|picks-.*|follow-work|brand-work)$", re.IGNORECASE)


class ConfigError(Exception):
    """The backup's settings cannot be used (the message says why, in Chinese)."""


# ── small helpers ───────────────────────────────────────────────────────────

def human(n: int) -> str:
    """A size the way the output says it (counts and sizes only)."""
    n = int(n or 0)
    for unit, size in (("GB", 1024 ** 3), ("MB", 1024 ** 2), ("KB", 1024)):
        if n >= size:
            return f"{n / size:.1f} {unit}"
    return f"{n} B"


def _expand(path: str) -> str:
    return os.path.abspath(os.path.expanduser(str(path).strip()))


def _matches(name: str, pattern: str) -> bool:
    name, pattern = name.casefold(), pattern.casefold()
    if pattern.startswith("*") and pattern.endswith("*") and len(pattern) > 2:
        return pattern[1:-1] in name
    if pattern.startswith("*"):
        return name.endswith(pattern[1:])
    if pattern.endswith("*"):
        return name.startswith(pattern[:-1])
    return name == pattern


def left_reason(name: str, table) -> str:
    for pattern, why in table:
        if _matches(name, pattern):
            return why
    return NOT_LISTED


def inside(child, parent) -> bool:
    """``child`` is ``parent`` or somewhere in it (links resolved, case folded on Windows)."""
    c = os.path.normcase(os.path.realpath(str(child)))
    p = os.path.normcase(os.path.realpath(str(parent)))
    try:
        return os.path.commonpath([c, p]) == p
    except ValueError:                                     # (two drives on Windows)
        return False


def _load_by_path(name: str, path: Path):
    known = sys.modules.get(name)
    if known is not None:
        return known
    spec = importlib.util.spec_from_file_location(name, str(path))
    module = importlib.util.module_from_spec(spec)
    sys.modules[name] = module
    try:
        spec.loader.exec_module(module)
    except BaseException:
        sys.modules.pop(name, None)
        raise
    return module


def _oscompat():
    """src/prm/oscompat.py of this checkout (one module with the worker's and the invite tool's), None when it does not
    load: the backup goes on without its lock and with ``os.path.islink`` (a backup must not depend on much)."""
    try:
        return _load_by_path("webot_oscompat", OSCOMPAT_FILE)
    except Exception:
        return None


def is_link(path) -> bool:
    """A symbolic link, or on Windows a junction or another reparse point: never followed inside a part."""
    compat = _oscompat()
    if compat is not None:
        return compat.is_link(path)
    return os.path.islink(str(path))


def private_file(path: str) -> None:
    if not IS_WINDOWS:
        os.chmod(path, 0o600)


def private_dir(path: str) -> None:
    """The folder, made 0700 when this makes it (one that is there keeps its mode: a USB drive's may not change)."""
    if os.path.isdir(path):
        return
    os.makedirs(path, exist_ok=True)
    if not IS_WINDOWS:
        os.chmod(path, 0o700)


def replace_file(src: str, dst: str) -> None:
    """``os.replace``; on Windows a file another program holds (antivirus, an editor) is tried again a few times."""
    for attempt in range(REPLACE_TRIES):
        try:
            os.replace(src, dst)
            return
        except PermissionError:
            if not IS_WINDOWS or attempt == REPLACE_TRIES - 1:
                raise
            time.sleep(REPLACE_PAUSE_SEC)


def write_json_private(path: str, data: dict) -> None:
    folder = os.path.dirname(path) or "."
    fd, tmp = tempfile.mkstemp(prefix=".tmp-", suffix=".json", dir=folder)
    try:
        with os.fdopen(fd, "w", encoding="utf-8", newline="\n") as f:
            json.dump(data, f, ensure_ascii=False, indent=1)
            f.write("\n")
        private_file(tmp)
        replace_file(tmp, path)
    except BaseException:
        try:
            os.unlink(tmp)
        except OSError:
            pass
        raise


def sha256_of(path: str) -> str:
    digest = hashlib.sha256()
    with open(path, "rb") as f:
        for chunk in iter(lambda: f.read(COPY_CHUNK), b""):
            digest.update(chunk)
    return digest.hexdigest()


def tool_commit(repo: Path = REPO) -> str:
    """This checkout's commit (12 characters) read from .git without running git (a scheduled task may not have it on
    its PATH); "" when it cannot be read."""
    try:
        git = repo / ".git"
        if git.is_file():
            text = git.read_text(encoding="utf-8").strip()
            if not text.startswith("gitdir:"):
                return ""
            gitdir = Path(text[len("gitdir:"):].strip())
            gitdir = gitdir if gitdir.is_absolute() else (repo / gitdir)
        else:
            gitdir = git
        head = (gitdir / "HEAD").read_text(encoding="utf-8").strip()
        if not head.startswith("ref:"):
            return head[:12] if re.fullmatch(r"[0-9a-f]{40}", head) else ""
        ref = head[len("ref:"):].strip()
        common = gitdir
        if (gitdir / "commondir").is_file():
            common = (gitdir / (gitdir / "commondir").read_text(encoding="utf-8").strip()).resolve()
        for base in (gitdir, common):
            if (base / ref).is_file():
                return (base / ref).read_text(encoding="utf-8").strip()[:12]
        packed = common / "packed-refs"
        if packed.is_file():
            for line in packed.read_text(encoding="utf-8").splitlines():
                if line.endswith(" " + ref):
                    return line.split()[0][:12]
    except (OSError, ValueError, IndexError):
        pass
    return ""


# ── the settings ────────────────────────────────────────────────────────────

def load_config(path: str) -> dict:
    """The backup's settings (a JSON file; ``config.example.json`` shows it; keys starting with ``_`` are comments).
    ``bot_dir`` is required (never guessed); paths get ``~`` expanded.  ``ConfigError`` says what is wrong."""
    p = Path(_expand(path))
    try:
        raw = json.loads(p.read_text(encoding="utf-8-sig"))
    except OSError as e:
        raise ConfigError(f"读不了备份的配置 {p}：{e.strerror or type(e).__name__}")
    except ValueError as e:
        raise ConfigError(f"备份的配置不是 JSON（{p}）：{e}")
    if not isinstance(raw, dict):
        raise ConfigError(f"备份的配置要是一个 JSON 对象（{p}）")
    unknown = sorted(k for k in raw if not str(k).startswith("_") and k not in KEYS)
    if unknown:
        raise ConfigError("备份的配置里有不认识的键：" + "、".join(unknown))
    cfg = dict(DEFAULTS)
    cfg.update({k: v for k, v in raw.items() if k in KEYS})
    for key in ("bot_dir", "relay_home", "dest", "copy_to", "send_to", "tailscale"):
        if not isinstance(cfg.get(key), str):
            raise ConfigError(f"{key} 要是一行字（路径用 / 或 \\\\）")
    for key in ("workspace", "worker_config"):
        if cfg.get(key) is not None and not isinstance(cfg[key], str):
            raise ConfigError(f"{key} 要是一行字（不写就用默认的）")
    if not cfg["bot_dir"].strip():
        raise ConfigError("配置里要写 bot_dir：机器人 data\\ 和 .env 所在的文件夹（webot.exe 旁边的 dist\\），工具从不猜")
    keep = cfg["keep"]
    if isinstance(keep, bool) or not isinstance(keep, int) or not 1 <= keep <= 365:
        raise ConfigError("keep 要是 1 到 365 的整数（留最近几份；最少 1：最后一份好的从不删）")
    timeout = cfg["send_timeout"]
    if isinstance(timeout, bool) or not isinstance(timeout, (int, float)) or not 10 <= timeout <= 86400:
        raise ConfigError("send_timeout 要是 10 到 86400 的秒数")
    if cfg["send_to"] and not DEVICE_NAME.match(cfg["send_to"].strip()):
        raise ConfigError("send_to 要是 Tailscale 里那台电脑的名字（字母、数字、- . _）")
    missing_ok = cfg["missing_ok"]
    if not isinstance(missing_ok, list) or not all(isinstance(x, str) for x in missing_ok):
        raise ConfigError("missing_ok 要是一列名字（比如 [\"relay/platform/ledger\"]）")
    out = {
        "config": str(p),
        "bot_dir": _expand(cfg["bot_dir"]),
        "relay_home": _expand(cfg["relay_home"] or DEFAULTS["relay_home"]),
        "dest": _expand(cfg["dest"] or DEFAULTS["dest"]),
        "keep": keep,
        "copy_to": _expand(cfg["copy_to"]) if cfg["copy_to"].strip() else "",
        "send_to": cfg["send_to"].strip(),
        "send_timeout": float(timeout),
        "tailscale": _expand(cfg["tailscale"]) if cfg["tailscale"].strip() else "",
        "missing_ok": sorted(set(x.strip() for x in missing_ok if x.strip())),
    }
    out["workspace"] = _expand(cfg["workspace"]) if (cfg.get("workspace") or "").strip() else ""
    worker = cfg.get("worker_config")
    out["worker_config"] = (os.path.join(out["relay_home"], "config.json") if worker is None
                            else (_expand(worker) if worker.strip() else ""))
    if out["copy_to"] and os.path.normcase(os.path.realpath(out["copy_to"])) == \
            os.path.normcase(os.path.realpath(out["dest"])):
        raise ConfigError("copy_to 和 dest 是同一个文件夹：copy_to 要在另一块硬盘（或 U 盘）上")
    return out


def fallback_worker_config(path: str) -> str:
    """Where the worker's config.json is when the backup's own settings do not load (to tell the admin anyway)."""
    try:
        raw = json.loads(Path(_expand(path)).read_text(encoding="utf-8-sig"))
        raw = raw if isinstance(raw, dict) else {}
    except (OSError, ValueError):
        raw = {}
    worker = raw.get("worker_config")
    if isinstance(worker, str):
        return _expand(worker) if worker.strip() else ""
    home = raw.get("relay_home") if isinstance(raw.get("relay_home"), str) and raw["relay_home"].strip() else \
        DEFAULTS["relay_home"]
    return os.path.join(_expand(home), "config.json")


def fallback_dest(path: str) -> str:
    try:
        raw = json.loads(Path(_expand(path)).read_text(encoding="utf-8-sig"))
        dest = raw.get("dest") if isinstance(raw, dict) else None
    except (OSError, ValueError):
        dest = None
    return _expand(dest if isinstance(dest, str) and dest.strip() else DEFAULTS["dest"])


def workspace_of(cfg: dict) -> Tuple[str, str]:
    """``(the business folder, "")`` or ``("", why not)``: the configured ``workspace``, else the worker's config.json
    ``prm_workspace`` (as the worker reads it)."""
    if cfg["workspace"]:
        return cfg["workspace"], ""
    relay_config = os.path.join(cfg["relay_home"], "config.json")
    try:
        raw = json.loads(Path(relay_config).read_text(encoding="utf-8-sig"))
    except (OSError, ValueError):
        raw = None
    value = raw.get("prm_workspace") if isinstance(raw, dict) else None
    if isinstance(value, str) and value.strip():
        return os.path.realpath(_expand(value)), ""
    return "", "不知道业务资料目录在哪：配置没写 workspace，worker 的 config.json 里也没有 prm_workspace"


# ── what goes into the zip ──────────────────────────────────────────────────

# A part's ``skip(rel, name, is_dir)``: None (it goes in) or ``(what, why)``: what MANIFEST.json's left_out calls it
# (under the part's name in the zip) and why it is left out.

def _skip_products(rel: str, name: str, is_dir: bool) -> Optional[Tuple[str, str]]:
    if is_dir and rel.casefold() == "products":
        return "products/", "商品图：夜里的商品目录同步会重新下载"
    return None


def _skip_relay_files(rel: str, name: str, is_dir: bool) -> Optional[Tuple[str, str]]:
    if not is_dir and _matches(name, "*.lock"):
        return "*.lock", "锁文件"
    if not is_dir and _matches(name, "*.log"):
        return "*.log", "日志"
    return None


def _skip_invites(rel: str, name: str, is_dir: bool) -> Optional[Tuple[str, str]]:
    if is_dir and INVITE_WORK.match(name):
        return "work-* run-* picks-* follow-work brand-work/", "邀约工具的工作文件夹（每次跑都重新做）"
    return _skip_relay_files(rel, name, is_dir)


class Part:
    """One thing that goes into the zip: ``kind`` dir (a folder tree), file (one file), dbs (the bot's SQLite
    databases: snapshots), json (the small .json files at the top of the bot's data\\)."""

    def __init__(self, pid: str, label: str, source: str, arc: str, kind: str, required: bool, skip=None):
        self.id, self.label, self.source, self.arc, self.kind = pid, label, source, arc, kind
        self.required, self.skip = required, skip
        self.files: List[Tuple[str, str, int]] = []      # (path, name in the zip, bytes)
        self.problems: List[str] = []
        self.unreadable: Dict[str, int] = {}             # error type -> files not read
        self.vanished = 0
        self.present = False
        self.entries: List[str] = []                     # names written into the zip
        self.bytes = 0

    def manifest(self) -> dict:
        out = {"id": self.id, "label": self.label, "source": self.source, "arc": self.arc, "kind": self.kind,
               "required": self.required, "present": self.present, "files": len(self.entries), "bytes": self.bytes}
        if self.kind != "dir":
            out["entries"] = list(self.entries)
        if self.unreadable:
            out["unreadable"] = dict(self.unreadable)
        if self.vanished:
            out["vanished"] = self.vanished
        if self.problems:
            out["problems"] = list(self.problems)
        return out


def plan_parts(cfg: dict, workspace: str) -> List[Part]:
    bot, relay, ws = cfg["bot_dir"], cfg["relay_home"], workspace
    data = os.path.join(bot, "data")
    parts = [
        Part("bot/data", "机器人数据库", data, "bot/data", "dbs", True),
        Part("bot/data-json", "机器人 data 里的 .json（私聊名单这些小设置）", data, "bot/data", "json", False),
        Part("bot/.env", "机器人设置 .env", os.path.join(bot, ".env"), "bot/.env", "file", True),
    ]
    if ws:
        parts += [
            Part("workspace/kb", "知识库 kb", os.path.join(ws, "kb"), "workspace/kb", "dir", True),
            Part("workspace/deals", "案卷 deals", os.path.join(ws, "deals"), "workspace/deals", "dir", True),
            Part("workspace/inbox", "她发来的附件 inbox", os.path.join(ws, "inbox"), "workspace/inbox", "dir", False),
            Part("workspace/assets", "素材 assets", os.path.join(ws, "assets"), "workspace/assets", "dir", False,
                 _skip_products),
            Part("workspace/.prm_db", "案卷属于哪个数据库 .prm_db", os.path.join(ws, ".prm_db"), "workspace/.prm_db",
                 "file", False),
        ]
    platform_dir = os.path.join(relay, "platform")
    parts += [
        Part("relay/config.json", "worker 设置 config.json", os.path.join(relay, "config.json"),
             "relay/config.json", "file", True),
        Part("relay/handcards.json", "手卡口径 handcards.json", os.path.join(relay, "handcards.json"),
             "relay/handcards.json", "file", False),
        Part("relay/platform/creator-invites", "邀约台账 creator-invites", os.path.join(platform_dir, "creator-invites"),
             "relay/platform/creator-invites", "dir", True, _skip_invites),
        Part("relay/platform/ledger", "平台执行台账 ledger", os.path.join(platform_dir, "ledger"),
             "relay/platform/ledger", "dir", True, _skip_relay_files),
        Part("relay/platform/kb-backup", "知识库的旧版 kb-backup", os.path.join(platform_dir, "kb-backup"),
             "relay/platform/kb-backup", "dir", False, _skip_relay_files),
        Part("relay/platform/draft-context", "对图记忆 draft-context", os.path.join(platform_dir, "draft-context"),
             "relay/platform/draft-context", "dir", False, _skip_relay_files),
        Part("relay/platform/sample-site", "选款网站 sample-site", os.path.join(platform_dir, "sample-site"),
             "relay/platform/sample-site", "dir", False, _skip_relay_files),
        Part("backup/config.json", "这次备份用的配置", cfg["config"], "backup/config.json", "file", False),
    ]
    for part in parts:
        if part.id in cfg["missing_ok"]:
            part.required = False
    return parts


class LeftOut:
    """What was left out and why: ``{(what, why): [files, bytes]}``."""

    def __init__(self):
        self.rows: Dict[Tuple[str, str], List[int]] = {}

    def add(self, what: str, why: str, files: int = 0, size: int = 0) -> None:
        row = self.rows.setdefault((what, why), [0, 0])
        row[0] += files
        row[1] += size

    def manifest(self) -> List[dict]:
        return [{"what": what, "why": why, "files": f, "bytes": b} for (what, why), (f, b) in sorted(self.rows.items())]


def tree_size(path: str, cap: int = 500000) -> Tuple[int, int]:
    """Files and bytes under ``path`` (links not followed; stops counting after ``cap`` files)."""
    files = size = 0
    stack = [path]
    while stack and files < cap:
        folder = stack.pop()
        try:
            with os.scandir(folder) as it:
                entries = list(it)
        except OSError:
            continue
        for entry in entries:
            try:
                if is_link(entry.path):
                    continue
                if entry.is_dir(follow_symlinks=False):
                    stack.append(entry.path)
                elif entry.is_file(follow_symlinks=False):
                    files += 1
                    size += entry.stat(follow_symlinks=False).st_size
            except OSError:
                continue
    return files, size


def _entry_size(path: str) -> Tuple[int, int]:
    try:
        if is_link(path):
            return 1, 0
        if os.path.isdir(path):
            return tree_size(path)
        return 1, os.lstat(path).st_size
    except OSError:
        return 0, 0


def scan_dir(part: Part, left: LeftOut) -> None:
    """The files of a folder part (sorted, links never followed, the part's ``skip`` rules), into ``part.files``."""
    root = part.source
    stack = [(root, "")]
    while stack:
        folder, rel = stack.pop()
        try:
            with os.scandir(folder) as it:
                entries = sorted(it, key=lambda e: e.name)
        except OSError as e:
            if rel:
                part.unreadable[type(e).__name__] = part.unreadable.get(type(e).__name__, 0) + 1
            else:
                part.problems.append(f"{part.label}读不了（{e.strerror or type(e).__name__}）")
            continue
        subfolders = []
        for entry in entries:
            relp = rel + entry.name
            try:
                if is_link(entry.path):
                    left.add(f"{part.arc}/…（链接）", "链接或目录联接：不跟着走", 1, 0)
                    continue
                is_dir = entry.is_dir(follow_symlinks=False)
                skipped = part.skip(relp, entry.name, is_dir) if part.skip else None
                if skipped:
                    files, size = tree_size(entry.path) if is_dir else (1, entry.stat(follow_symlinks=False).st_size)
                    left.add(f"{part.arc}/{skipped[0]}", skipped[1], files, size)
                    continue
                if is_dir:
                    subfolders.append((entry.path, relp + "/"))
                    continue
                if not entry.is_file(follow_symlinks=False):
                    left.add(f"{part.arc}/…（不是普通文件）", "不是普通文件", 1, 0)
                    continue
                part.files.append((entry.path, f"{part.arc}/{relp}", entry.stat(follow_symlinks=False).st_size))
            except FileNotFoundError:
                part.vanished += 1
            except OSError as e:
                part.unreadable[type(e).__name__] = part.unreadable.get(type(e).__name__, 0) + 1
        stack.extend(reversed(subfolders))


def is_sqlite(path: str) -> bool:
    try:
        with open(path, "rb") as f:
            return f.read(len(SQLITE_MAGIC)) == SQLITE_MAGIC
    except OSError:
        return False


def scan_data(dbs: Part, small: Part, left: LeftOut) -> List[str]:
    """The top of the bot's data\\: SQLite files (by their header) into ``dbs``, small .json into ``small``, the rest
    into ``left``.  The databases' paths."""
    found = []
    try:
        with os.scandir(dbs.source) as it:
            entries = sorted(it, key=lambda e: e.name)
    except OSError as e:
        if not isinstance(e, FileNotFoundError):
            dbs.problems.append(f"机器人的 data 文件夹读不了（{e.strerror or type(e).__name__}）")
        return found
    dbs.present = small.present = True
    for entry in entries:
        name = entry.name
        try:
            if is_link(entry.path):
                left.add(f"bot/data/{name}", "链接或目录联接：不跟着走", 1, 0)
                continue
            if entry.is_file(follow_symlinks=False):
                side = any(name.casefold().endswith(s) for s in DB_SIDE_FILES)
                if not side and is_sqlite(entry.path):
                    found.append(entry.path)
                    continue
                size = entry.stat(follow_symlinks=False).st_size
                if name.casefold().endswith(".json"):
                    if size <= DATA_JSON_MAX:
                        small.files.append((entry.path, f"bot/data/{name}", size))
                    else:
                        left.add(f"bot/data/{name}", f"比 {human(DATA_JSON_MAX)} 大，不是小设置", 1, size)
                    continue
                why = left_reason(name, DATA_LEFT)
                left.add(f"bot/data/{name}", "不是 SQLite 数据库，" + why if why == NOT_LISTED else why, 1, size)
            elif entry.is_dir(follow_symlinks=False):
                files, size = tree_size(entry.path)
                left.add(f"bot/data/{name}/", left_reason(name, DATA_LEFT), files, size)
        except OSError:
            left.add(f"bot/data/{name}", "读不了", 1, 0)
    return found


def note_siblings(folder: str, arc: str, keep: set, table, left: LeftOut) -> None:
    """Every entry at the top of ``folder`` that is not one of ``keep`` (names, case folded): left out, and why."""
    try:
        with os.scandir(folder) as it:
            entries = sorted(it, key=lambda e: e.name)
    except OSError:
        return
    for entry in entries:
        if entry.name.casefold() in keep:
            continue
        files, size = _entry_size(entry.path)
        is_dir = entry.is_dir(follow_symlinks=False) and not is_link(entry.path)
        left.add(f"{arc}/{entry.name}{'/' if is_dir else ''}", left_reason(entry.name, table), files, size)


# ── the databases ───────────────────────────────────────────────────────────

def snapshot_db(src: str, dst: str, *, busy_sec: float = DB_BUSY_SEC, clock=time.monotonic) -> str:
    """A consistent copy of the live SQLite database ``src`` into ``dst`` with the backup API (opened read-only:
    nothing is written into ``src``), in one step (a WAL database's writers go on meanwhile; a rollback-journal one
    waits for the step, milliseconds for this bot's; at most ``busy_sec`` for a read lock).  "" or why not."""
    deadline = clock() + busy_sec

    def progress(status, remaining, total):
        if clock() > deadline:
            raise TimeoutError

    def copy(source) -> None:
        try:
            target = sqlite3.connect(dst)
            try:
                source.backup(target, pages=-1, progress=progress)
            finally:
                target.close()
        finally:
            source.close()

    uri = Path(src).resolve().as_uri() + "?mode=ro"
    try:
        try:
            copy(sqlite3.connect(uri, uri=True, timeout=30))
        except sqlite3.OperationalError as e:
            # an older SQLite cannot open a WAL database read-only while no -wal / -shm are there (the bot is down,
            # nobody has it open): then an ordinary connection, as the bot's own at its start (it writes no page)
            if "unable to open" not in str(e) or os.path.exists(src + "-wal"):
                raise
            _drop(dst)
            copy(sqlite3.connect(src, timeout=30))
    except TimeoutError:
        return f"{int(busy_sec)} 秒都拿不到读锁（别的程序一直在写）"
    except sqlite3.Error as e:
        return f"{type(e).__name__}: {str(e)[:120]}"
    except OSError as e:
        return f"{type(e).__name__}: {e.strerror or ''}"
    return ""


def check_db(path: str, prm: bool) -> dict:
    """``PRAGMA integrity_check`` of a snapshot (``integrity``: "ok" or its first lines) and, for prm.db, the counts
    a restore is compared with (``prm``: deals, the highest deal number, parties, the database's id)."""
    out: dict = {}
    try:
        conn = sqlite3.connect(path)                     # (our own copy, never the live file)
    except sqlite3.Error as e:
        return {"integrity": f"打不开：{type(e).__name__}: {str(e)[:120]}"}
    try:
        try:
            rows = [str(r[0]) for r in conn.execute("PRAGMA integrity_check").fetchall()]
            out["integrity"] = "ok" if rows == ["ok"] else "；".join(rows[:3])[:300] or "没有结果"
        except sqlite3.Error as e:
            out["integrity"] = f"{type(e).__name__}: {str(e)[:120]}"
        if prm:
            try:
                out["prm"] = prm_counts(conn)
            except sqlite3.Error as e:
                out["prm_error"] = f"{type(e).__name__}: {str(e)[:120]}"
    finally:
        conn.close()
    return out


def prm_counts(conn) -> dict:
    """The console's 合作单 count and highest number (``deals``: every deal, ``max_deal``: the highest id ever given,
    sqlite_sequence's too), the creators (``parties``, ``active_parties``, ``max_party``) and prm_meta's ``db_id``
    (the workspace's .prm_db holds the same: src/prm/store.py)."""
    one = lambda sql: conn.execute(sql).fetchone()[0]      # noqa: E731
    seq = {}
    try:
        seq = {str(n): int(s or 0) for n, s in conn.execute(
            "SELECT name, seq FROM sqlite_sequence WHERE name IN ('deals', 'parties')").fetchall()}
    except sqlite3.Error:
        pass
    row = conn.execute("SELECT value FROM prm_meta WHERE key = 'db_id'").fetchone()
    return {"deals": int(one("SELECT COUNT(*) FROM deals")),
            "max_deal": max(int(one("SELECT MAX(id) FROM deals") or 0), seq.get("deals", 0)),
            "parties": int(one("SELECT COUNT(*) FROM parties")),
            "active_parties": int(one("SELECT COUNT(*) FROM parties WHERE active = 1")),
            "max_party": max(int(one("SELECT MAX(id) FROM parties") or 0), seq.get("parties", 0)),
            "db_id": str(row[0]) if row else ""}


def prm_line(prm: dict) -> str:
    return (f"合作单 {prm.get('deals', 0)} 张（最大 {prm.get('max_deal', 0)} 号），"
            f"达人 {prm.get('parties', 0)} 位（在用 {prm.get('active_parties', 0)} 位）")


def marker_state(workspace: str, db_id: str) -> str:
    """The workspace's .prm_db against prm.db's id: match / mismatch / missing / unknown (as the worker reads it)."""
    if not workspace or not db_id:
        return "unknown"
    try:
        text = Path(workspace, ".prm_db").read_text(encoding="utf-8-sig")
    except FileNotFoundError:
        return "missing"
    except OSError:
        return "unknown"
    lines = text.strip().splitlines()
    return "match" if lines and lines[0].strip().lower() == db_id.lower() else "mismatch"


MARKER_SAID = {"match": "和 prm.db 对得上", "mismatch": "和 prm.db 对不上（业务资料目录的案卷属于另一个机器人数据库？）",
               "missing": "业务资料目录里没有（worker 还没接过任务）", "unknown": "没比（没有业务资料目录或 prm.db）"}


# ── the zip ─────────────────────────────────────────────────────────────────

def _compress_type(name: str) -> int:
    return zipfile.ZIP_STORED if os.path.splitext(name)[1].casefold() in STORED_EXTS else zipfile.ZIP_DEFLATED


def add_file(zf: zipfile.ZipFile, path: str, arc: str) -> int:
    """``path`` into the zip as ``arc`` (UTF-8 name; read in chunks).  Its bytes; OSError when it cannot be read."""
    with open(path, "rb") as src:
        info = zipfile.ZipInfo.from_file(path, arc, strict_timestamps=False)
        info.compress_type = _compress_type(arc)
        with zf.open(info, "w") as dst:
            shutil.copyfileobj(src, dst, COPY_CHUNK)
    return info.file_size


def zip_counts(names: List[str], manifest: dict) -> List[str]:
    """What does not add up between a zip's names and its manifest (each part's files, the total)."""
    nameset = set(names)
    problems = []
    for part in manifest.get("parts", []):
        if part.get("kind") == "dir":
            n = sum(1 for x in names if x.startswith(part["arc"] + "/"))
        else:
            entries = part.get("entries") or []
            n = sum(1 for x in entries if x in nameset)
            if n != len(entries):
                problems.append(f"{part.get('label', part.get('id'))}：清单写的 {len(entries) - n} 个文件 zip 里没有")
                continue
        if n != part.get("files"):
            problems.append(f"{part.get('label', part.get('id'))}：清单写 {part.get('files')} 个文件，zip 里 {n} 个")
    total = len([x for x in names if x != MANIFEST])
    want = (manifest.get("totals") or {}).get("files")
    if total != want:
        problems.append(f"zip 里一共 {total} 个文件，清单写 {want} 个")
    return problems


def read_back(path: str) -> Tuple[List[str], Optional[dict], List[str]]:
    """Read a zip back: every CRC, the manifest, each part's count.  ``(problems, manifest, names)``."""
    try:
        with zipfile.ZipFile(path) as zf:
            if zf.testzip() is not None:
                return ["压缩包里有文件的 CRC 不对（坏了）"], None, []
            names = zf.namelist()
            if MANIFEST not in names:
                return ["压缩包里没有 MANIFEST.json"], None, names
            manifest = json.loads(zf.read(MANIFEST).decode("utf-8"))
    except (zipfile.BadZipFile, zipfile.LargeZipFile) as e:
        return [f"不是好的 zip（{type(e).__name__}）"], None, []
    except (OSError, EOFError, ValueError, RuntimeError) as e:
        return [f"压缩包读不了（{type(e).__name__}）"], None, []
    except Exception as e:                                # (zlib.error and the like: a damaged file)
        return [f"压缩包读不了（{type(e).__name__}）"], None, []
    if not isinstance(manifest, dict):
        return ["MANIFEST.json 不对"], None, names
    return zip_counts(names, manifest), manifest, names


def zip_name(stamp: str, n: int = 0, partial: bool = False) -> str:
    return f"webot-backup-{stamp}{'-' + str(n) if n else ''}{'-partial' if partial else ''}.zip"


def _zip_key(name: str) -> Tuple[str, int]:
    m = ZIP_NAME.match(name)
    return (m.group(1), int(m.group(2) or 0)) if m else ("", 0)


def prune(folder: str, keep: int) -> List[str]:
    """Retention after a good backup: the newest ``keep`` good zips stay (the newest good one always: keep ≥ 1), older
    good ones go, and partial ones older than the newest good one go.  Only names this tool makes are touched.  The
    names deleted."""
    try:
        names = [n for n in os.listdir(folder) if ZIP_NAME.match(n)]
    except OSError:
        return []
    good = sorted((n for n in names if not ZIP_NAME.match(n).group(3)), key=_zip_key, reverse=True)
    if not good:
        return []
    keep = max(1, int(keep))
    doomed = good[keep:]
    newest = _zip_key(good[0])
    doomed += [n for n in names if ZIP_NAME.match(n).group(3) and _zip_key(n) < newest]
    deleted = []
    for name in sorted(doomed):
        try:
            os.unlink(os.path.join(folder, name))
            deleted.append(name)
        except OSError:
            pass
    return deleted


def clean_leftovers(dest: str) -> int:
    """Half-written zips and snapshot folders of a run that died (under the lock: nobody else is writing them)."""
    removed = 0
    try:
        names = os.listdir(dest)
    except OSError:
        return 0
    for name in names:
        path = os.path.join(dest, name)
        try:
            if name.startswith(PART_PREFIX) and name.endswith(".part"):
                os.unlink(path)
                removed += 1
            elif name.startswith(SNAP_PREFIX) and os.path.isdir(path) and not is_link(path):
                shutil.rmtree(path, ignore_errors=True)
                removed += 1
        except OSError:
            pass
    return removed


# ── copy and send ───────────────────────────────────────────────────────────

def copy_zip(zip_path: str, folder: str, digest: str) -> dict:
    """The zip into ``copy_to`` (a temporary name, then renamed; its sha256 checked).  ``{"ok", "to" | "why"}``."""
    name = os.path.basename(zip_path)
    try:
        private_dir(folder)
    except OSError as e:
        return {"ok": False, "why": f"copy_to 建不了（{e.strerror or type(e).__name__}：U 盘、移动硬盘没插？）"}
    tmp = os.path.join(folder, PART_PREFIX + name + ".part")
    try:
        fd = os.open(tmp, os.O_WRONLY | os.O_CREAT | os.O_TRUNC | getattr(os, "O_BINARY", 0), 0o600)
        with open(zip_path, "rb") as src, os.fdopen(fd, "wb") as dst:
            shutil.copyfileobj(src, dst, COPY_CHUNK)
            dst.flush()
            os.fsync(dst.fileno())
        if sha256_of(tmp) != digest:
            os.unlink(tmp)
            return {"ok": False, "why": "拷过去的和原来的不一样（sha256 对不上）"}
        replace_file(tmp, os.path.join(folder, name))
    except OSError as e:
        try:
            os.unlink(tmp)
        except OSError:
            pass
        return {"ok": False, "why": f"拷不过去（{e.strerror or type(e).__name__}）"}
    return {"ok": True, "to": folder}


def find_tailscale(configured: str = "", *, which=shutil.which, isfile=os.path.isfile, windows: bool = IS_WINDOWS,
                   environ=None) -> str:
    """The tailscale command line: the configured one, on the PATH, or where the installer puts it (Windows:
    ``C:\\Program Files\\Tailscale\\tailscale.exe``; macOS: the app's).  "" when there is none."""
    if configured:
        return configured if isfile(configured) else ""
    found = which("tailscale")
    if found:
        return found
    environ = os.environ if environ is None else environ
    if windows:
        bases = [environ.get("ProgramFiles", ""), environ.get("ProgramW6432", ""), r"C:\Program Files"]
        candidates = [ntpath.join(b, "Tailscale", "tailscale.exe") for b in bases if b]
    else:
        candidates = ["/Applications/Tailscale.app/Contents/MacOS/Tailscale", "/usr/local/bin/tailscale",
                      "/opt/homebrew/bin/tailscale"]
    for candidate in candidates:
        if isfile(candidate):
            return candidate
    return ""


def run_program(argv: List[str], timeout: float) -> Tuple[Optional[int], str]:
    """Runs a program (no shell, no window on Windows, nothing on its stdin).  ``(exit code | None on timeout,
    what it said)``."""
    extra = {"creationflags": getattr(subprocess, "CREATE_NO_WINDOW", 0)} if IS_WINDOWS else {}
    try:
        done = subprocess.run(argv, stdin=subprocess.DEVNULL, capture_output=True, timeout=timeout, **extra)
    except subprocess.TimeoutExpired:
        return None, ""
    except OSError as e:
        return -1, e.strerror or type(e).__name__
    said = (done.stderr or b"").decode("utf-8", "replace").strip() or (done.stdout or b"").decode("utf-8", "replace")
    return done.returncode, said.strip()


def send_zip(zip_path: str, device: str, *, timeout: float, tailscale: str = "", runner=run_program,
             finder=find_tailscale) -> dict:
    """``tailscale file cp <zip> <device>:`` (Taildrop: to another computer of the same tailnet).  ``{"ok", …}``."""
    exe = finder(tailscale)
    if not exe:
        return {"ok": False, "why": "这台电脑上找不到 tailscale（装了 Tailscale 吗？）"}
    code, said = runner([exe, "file", "cp", zip_path, f"{device}:"], timeout)
    if code is None:
        return {"ok": False, "why": f"tailscale 超时（{int(timeout)} 秒）"}
    if code != 0:
        first = said.splitlines()[0][:120] if said else ""
        return {"ok": False, "why": f"tailscale 退出码 {code}" + (f"：{first}" if first else "")}
    return {"ok": True, "to": device}


# ── telling the admin ───────────────────────────────────────────────────────

def default_teller(worker_config: str) -> Optional[Callable[[str], tuple]]:
    """``tell(text) -> (told, why not)`` through the bot (POST /relay/notify) with the invite tool's
    ``admin_teller`` (loaded only when there is something to tell); None when there is no worker config.json."""
    if not worker_config:
        return None

    def tell(text: str) -> tuple:
        try:
            invite = _load_by_path("webot_invite_tool", INVITE_FILE)
        except Exception as e:
            return False, f"邀约工具加载不了，发不了微信：{type(e).__name__}: {str(e)[:120]}"
        teller = invite.admin_teller(worker_config, TELL_SOURCE)
        return teller(text) if teller else (False, "没有 worker 的 config.json")
    return tell


DELIVERY = ("没拷到 copy_to", "没发到 ")


def failure_line(status: dict) -> str:
    """The one Chinese line to the admin's WeChat when a backup did not go well (no names, no paths)."""
    problems = status.get("problems") or ["不知道为什么"]
    when = str(status.get("at", ""))[5:16].replace("T", " ")
    delivered_only = bool(status.get("zip")) and status.get("complete") and all(p.startswith(DELIVERY) for p in problems)
    if status.get("config_error"):
        head = f"备份没做（{when}）：配置有问题：{problems[0]}"
    elif delivered_only:
        head = f"备份做好了（{when}），但{problems[0]}"
    else:
        head = f"备份没成功（{when}）：{problems[0]}"
    more = f"；另有 {len(problems) - 1} 项" if len(problems) > 1 else ""
    last = status.get("last_good") or {}
    tail = (f"。上次成功的是 {str(last.get('at', ''))[5:16].replace('T', ' ')} 的" if last.get("at")
            else "。还没有成功过的备份")
    return (head[:200] + more + tail + "，详情在 last-backup.json")


def tell_failure(status: dict, teller, err) -> dict:
    text = failure_line(status)
    if teller is None:
        told = {"ok": False, "why": "没配 worker 的 config.json：没告诉管理员"}
    else:
        try:
            ok, why = teller(text)
        except Exception as e:                           # (telling never stops anything)
            ok, why = False, f"{type(e).__name__}: {str(e)[:120]}"
        told = {"ok": bool(ok), "why": "" if ok else str(why)[:300]}
    print("备份有问题：" + text, file=err)
    if not told["ok"]:
        print("（没发到管理员微信：" + told["why"] + "）", file=err)
    return told


# ── one run ─────────────────────────────────────────────────────────────────

def _now() -> datetime:
    return datetime.now().astimezone()


def read_status(dest: str) -> dict:
    try:
        data = json.loads(Path(dest, STATUS_FILE).read_text(encoding="utf-8-sig"))
        return data if isinstance(data, dict) else {}
    except (OSError, ValueError):
        return {}


class Lock:
    """One backup at a time per ``dest`` (oscompat's file lock: released when the process ends)."""

    def __init__(self, dest: str):
        self.path, self.handle, self.compat = os.path.join(dest, LOCK_FILE), None, _oscompat()

    def take(self) -> bool:
        if self.compat is None:
            return True
        try:
            self.handle = self.compat.open_lock(self.path)
        except OSError:                                  # (dest not writable: writing the zip says so)
            return True
        try:
            if self.compat.try_lock(self.handle):
                return True
        except OSError:                                  # (LockUnavailable: no lock on this system)
            return True
        self.handle.close()
        self.handle = None
        return False

    def release(self) -> None:
        if self.handle is not None:
            try:
                self.compat.unlock(self.handle)
            except OSError:
                pass
            self.handle.close()
            self.handle = None


def run_backup(cfg: dict, *, teller=None, runner=run_program, finder=find_tailscale, now=_now, out=None,
               err=None) -> int:
    """``backup.py run``: one backup (see the module's docstring).  The exit code."""
    out = sys.stdout if out is None else out
    err = sys.stderr if err is None else err
    started = now()
    stamp = started.strftime("%Y%m%d-%H%M%S")
    dest = cfg["dest"]
    previous = read_status(dest)
    status = {"version": 1, "at": started.isoformat(timespec="seconds"), "ok": False, "complete": False, "zip": "",
              "bytes": 0, "files": 0, "sha256": "", "problems": [], "warnings": [], "parts": [], "databases": [],
              "copied": None, "sent": None, "deleted": [], "told": None,
              "last_good": previous.get("last_good") if isinstance(previous.get("last_good"), dict) else None}
    if previous.get("ok") and previous.get("zip"):
        status["last_good"] = {"at": previous.get("at"), "zip": previous.get("zip")}
    try:
        private_dir(dest)
    except OSError as e:
        status["problems"].append(f"备份的地方建不了（{e.strerror or type(e).__name__}）")
        status["told"] = tell_failure(status, teller, err)
        return EXIT_FAILED
    lock = Lock(dest)
    if not lock.take():
        print("另一个备份正在跑（同一个 dest）：这次不做", file=err)
        return EXIT_BUSY
    try:
        code = _run_locked(cfg, status, stamp, started, runner=runner, finder=finder, out=out)
        if status["problems"]:
            status["told"] = tell_failure(status, teller, err)
        try:
            write_json_private(os.path.join(dest, STATUS_FILE), status)
        except OSError as e:
            print(f"{STATUS_FILE} 写不了（{e.strerror or type(e).__name__}）", file=err)
            code = code or EXIT_FAILED
        return code
    finally:
        lock.release()


def _run_locked(cfg: dict, status: dict, stamp: str, started: datetime, *, runner, finder, out) -> int:
    dest = cfg["dest"]
    clean_leftovers(dest)
    problems, warnings = status["problems"], status["warnings"]
    workspace, why = workspace_of(cfg)
    if why:
        problems.append(why)
    relay_ws, _ = workspace_of(dict(cfg, workspace=""))
    if cfg["workspace"] and relay_ws and os.path.normcase(os.path.realpath(cfg["workspace"])) != \
            os.path.normcase(relay_ws):
        warnings.append("配置的 workspace 和 worker 的 prm_workspace 不是同一个文件夹")
    parts = plan_parts(cfg, workspace)
    left = LeftOut()
    by_id = {p.id: p for p in parts}
    db_paths: List[str] = []

    # what is there
    for part in parts:
        if part.kind == "dbs":
            db_paths = scan_data(part, by_id["bot/data-json"], left)
        elif part.kind == "json":
            continue
        elif part.kind == "file":
            if os.path.isfile(part.source) and not is_link(part.source):
                part.present = True
                try:
                    part.files.append((part.source, part.arc, os.path.getsize(part.source)))
                except FileNotFoundError:
                    part.present = False
                except OSError as e:
                    part.unreadable[type(e).__name__] = part.unreadable.get(type(e).__name__, 0) + 1
        elif os.path.isdir(part.source):
            part.present = True
            scan_dir(part, left)
    for part in parts:
        if part.required and not part.present:
            problems.append(f"找不到{part.label}")
    if os.path.isdir(cfg["relay_home"]):
        note_siblings(cfg["relay_home"], "relay", {"config.json", "handcards.json", "platform",
                      os.path.basename(cfg["config"]).casefold() if inside(cfg["config"], cfg["relay_home"]) else ""},
                      RELAY_LEFT, left)
        platform_dir = os.path.join(cfg["relay_home"], "platform")
        if os.path.isdir(platform_dir):
            note_siblings(platform_dir, "relay/platform",
                          {"creator-invites", "ledger", "kb-backup", "draft-context", "sample-site"}, PLATFORM_LEFT, left)
    if workspace and os.path.isdir(workspace):
        note_siblings(workspace, "workspace", {"kb", "deals", "inbox", "assets", ".prm_db"}, (), left)
    for key in ("dest", "copy_to"):
        if cfg[key] and any(inside(cfg[key], p.source) for p in parts if p.kind in ("dir", "dbs") and p.present):
            problems.append(f"{key} 在要备份的文件夹里面（备份会把自己也装进去）：换一个地方")
            problems.extend(part_problems(parts))
            return _finish(cfg, status, None, parts, [], left, out, EXIT_FAILED)

    snaps = tempfile.mkdtemp(prefix=SNAP_PREFIX + stamp + "-", dir=dest)
    try:
        databases = []
        dbs = by_id["bot/data"]
        names = [os.path.basename(p) for p in db_paths]
        if dbs.present and PRM_DB not in [n.casefold() for n in names] and "bot/data/prm.db" not in cfg["missing_ok"]:
            problems.append("机器人的 data 里没有 prm.db（bot_dir 写对了吗？）")
        for path in db_paths:
            name = os.path.basename(path)
            snap = os.path.join(snaps, name)
            info = {"name": name, "arc": f"bot/data/{name}", "bytes": os.path.getsize(path)}
            failed = snapshot_db(path, snap)
            if failed:
                info["error"] = failed
                problems.append(f"数据库 {name} 读不了：{failed}")
                databases.append(info)
                continue
            info.update(check_db(snap, prm=name.casefold() == PRM_DB))
            info["bytes"] = os.path.getsize(snap)
            if info.get("integrity") != "ok":
                problems.append(f"数据库 {name} 完整性检查不通过")
            if info.get("prm_error"):
                problems.append(f"{name} 里读不出合作单：{info['prm_error']}")
            dbs.files.append((snap, info["arc"], info["bytes"]))
            databases.append(info)
        status["databases"] = databases
        prm = next((d.get("prm") for d in databases if d["name"].casefold() == PRM_DB and d.get("prm")), None)
        status["prm_db_marker"] = marker_state(workspace, (prm or {}).get("db_id", ""))
        if status["prm_db_marker"] == "mismatch":
            warnings.append(".prm_db 和 prm.db 对不上：业务资料目录的案卷属于另一个机器人数据库？（docs/windows-worker.md 第二节第 5 条）")

        # room
        need = sum(size for p in parts for _, _, size in p.files) + SPACE_MARGIN
        try:
            free = shutil.disk_usage(dest).free
        except OSError:
            free = None
        if free is not None and free < need:
            problems.append(f"备份的地方空间不够（要大约 {human(need)}，只剩 {human(free)}）")
            problems.extend(part_problems(parts))
            return _finish(cfg, status, None, parts, databases, left, out, EXIT_FAILED)
        zip_path = write_zip(cfg, status, stamp, started, parts, databases, left)
        code = EXIT_OK if not problems else EXIT_FAILED
        return _finish(cfg, status, zip_path, parts, databases, left, out, code, runner=runner,
                       finder=finder)
    finally:
        shutil.rmtree(snaps, ignore_errors=True)


def build_manifest(cfg: dict, status: dict, started: datetime, parts: List[Part], databases: list,
                   left: LeftOut) -> dict:
    files = sum(len(p.entries) for p in parts)
    return {
        "tool": "webot backup", "version": 1,
        "created": started.isoformat(timespec="seconds"),
        "host": socket.gethostname(),
        "os": os.name, "platform": platform_module.platform(terse=True), "python": platform_module.python_version(),
        "commit": tool_commit(),
        "zip": status.get("zip", ""),
        "complete": not status["problems"],
        "sources": {"bot_dir": cfg["bot_dir"], "workspace": next((os.path.dirname(p.source) for p in parts
                                                                  if p.id == "workspace/kb"), ""),
                    "relay_home": cfg["relay_home"], "config": cfg["config"]},
        "parts": [p.manifest() for p in parts],
        "databases": databases,
        "prm_db_marker": status.get("prm_db_marker", "unknown"),
        "left_out": left.manifest(),
        "problems": list(status["problems"]),
        "warnings": list(status["warnings"]),
        "totals": {"files": files, "bytes": sum(p.bytes for p in parts)},
    }


def write_zip(cfg: dict, status: dict, stamp: str, started: datetime, parts: List[Part], databases: list,
              left: LeftOut) -> Optional[str]:
    """Writes the zip under a temporary name, reads it back (CRC, manifest, counts), renames it.  Its path, or None
    (``status["problems"]`` says why; nothing half-written is left)."""
    dest, problems = cfg["dest"], status["problems"]
    tmp = os.path.join(dest, f"{PART_PREFIX}{stamp}.zip.part")
    try:
        fd = os.open(tmp, os.O_WRONLY | os.O_CREAT | os.O_TRUNC | getattr(os, "O_BINARY", 0), 0o600)
        with os.fdopen(fd, "wb") as raw:
            with zipfile.ZipFile(raw, "w", compression=zipfile.ZIP_DEFLATED, compresslevel=6, allowZip64=True,
                                 strict_timestamps=False) as zf:
                for part in parts:
                    for path, arc, _ in part.files:
                        try:
                            part.bytes += add_file(zf, path, arc)
                            part.entries.append(arc)
                        except FileNotFoundError:
                            part.vanished += 1
                        except OSError as e:
                            part.unreadable[type(e).__name__] = part.unreadable.get(type(e).__name__, 0) + 1
                problems.extend(part_problems(parts))
                status["complete"] = not problems
                name = zip_name(stamp, partial=not status["complete"])
                n = 0
                while os.path.exists(os.path.join(dest, name)):
                    n += 1
                    name = zip_name(stamp, n, partial=not status["complete"])
                status["zip"] = name
                manifest = build_manifest(cfg, status, started, parts, databases, left)
                zf.writestr(MANIFEST, json.dumps(manifest, ensure_ascii=False, indent=1))
            raw.flush()                                  # (after the central directory: the zip is whole on disk)
            os.fsync(raw.fileno())
    except (OSError, ValueError, RuntimeError, zipfile.LargeZipFile) as e:
        _drop(tmp)
        status["zip"], status["complete"] = "", False
        reason = getattr(e, "strerror", None) or type(e).__name__
        problems.append(f"压缩包没写成（{reason}{'：磁盘满了？' if getattr(e, 'errno', None) == 28 else ''}）")
        return None
    status["manifest"] = {"files": manifest["totals"]["files"], "bytes": manifest["totals"]["bytes"]}
    bad, _, _ = read_back(tmp)
    if bad:
        _drop(tmp)
        status["zip"], status["complete"] = "", False
        problems.append("压缩包校验不过：" + bad[0])
        return None
    final = os.path.join(dest, status["zip"])
    try:
        replace_file(tmp, final)
    except OSError as e:
        _drop(tmp)
        status["zip"], status["complete"] = "", False
        problems.append(f"压缩包改不了名（{e.strerror or type(e).__name__}）")
        return None
    status["bytes"] = os.path.getsize(final)
    status["files"] = manifest["totals"]["files"]
    status["sha256"] = sha256_of(final)
    return final


def part_problems(parts: List[Part]) -> List[str]:
    """What each part could not read (its folder, how many files and why: never their names)."""
    said = []
    for part in parts:
        said.extend(part.problems)
        if part.unreadable:
            n = sum(part.unreadable.values())
            said.append(f"{part.label}有 {n} 个文件读不了（{'、'.join(sorted(part.unreadable))}）")
    return said


def _drop(path: str) -> None:
    try:
        os.unlink(path)
    except OSError:
        pass


def _same_disk(a: str, b: str) -> bool:
    try:
        return os.stat(a).st_dev == os.stat(b).st_dev
    except OSError:
        return False


def _finish(cfg: dict, status: dict, zip_path: Optional[str], parts: List[Part], databases: list, left: LeftOut,
            out, code: int, *, runner=run_program, finder=find_tailscale) -> int:
    problems = status["problems"]
    status["parts"] = [{"id": p.id, "label": p.label, "present": p.present, "files": len(p.entries), "bytes": p.bytes}
                       for p in parts]
    status["left_out"] = len(left.rows)
    if zip_path:
        if cfg["copy_to"]:
            status["copied"] = copy_zip(zip_path, cfg["copy_to"], status["sha256"])
            if not status["copied"]["ok"]:
                problems.append("没拷到 copy_to：" + status["copied"]["why"])
        if cfg["send_to"]:
            status["sent"] = send_zip(zip_path, cfg["send_to"], timeout=cfg["send_timeout"], tailscale=cfg["tailscale"],
                                      runner=runner, finder=finder)
            if not status["sent"]["ok"]:
                problems.append(f"没发到 {cfg['send_to']}：" + status["sent"]["why"])
        if not cfg["send_to"] and _same_disk(cfg["dest"], cfg["bot_dir"]):
            if not cfg["copy_to"]:
                status["warnings"].append("备份和机器人在同一块硬盘上：硬盘坏了一起丢。配 copy_to（另一块盘）或 send_to（另一台电脑）")
            elif _same_disk(cfg["copy_to"], cfg["bot_dir"]):
                status["warnings"].append("copy_to 也和机器人在同一块硬盘上：硬盘坏了一起丢。copy_to 要在另一块盘（或 U 盘）上")
    if not problems:
        status["ok"] = True
        status["deleted"] = prune(cfg["dest"], cfg["keep"])
        if cfg["copy_to"]:
            status["deleted"] += [f"copy_to: {n}" for n in prune(cfg["copy_to"], cfg["keep"])]
        status["last_good"] = {"at": status["at"], "zip": status["zip"]}
    elif code == EXIT_OK:                                # (the zip is good: only copy_to / send_to went wrong)
        code = EXIT_NOT_DELIVERED
    print_run(status, databases, left, out)
    return code


def print_run(status: dict, databases: list, left: LeftOut, out) -> None:
    """Counts and sizes only."""
    if status["zip"]:
        print(f"备份 {status['zip']}：{status['files']} 个文件，{human(status['bytes'])}"
              f"（压缩前 {human((status.get('manifest') or {}).get('bytes', 0))}），校验通过"
              + ("" if status["complete"] else "，不全（见下面的问题）"), file=out)
    else:
        print("备份没做成", file=out)
    for db in databases:
        said = db.get("error") or ("完整性 ok" if db.get("integrity") == "ok" else "完整性检查不通过")
        if db.get("prm"):
            said += "，" + prm_line(db["prm"])
        print(f"  数据库 {db['name']}：{said}，{human(db.get('bytes', 0))}", file=out)
    if status.get("prm_db_marker"):
        print(f"  .prm_db：{MARKER_SAID.get(status['prm_db_marker'], status['prm_db_marker'])}", file=out)
    for part in status["parts"]:
        if part["id"] == "bot/data":
            continue
        print(f"  {part['label']}：" + (f"{part['files']} 个文件，{human(part['bytes'])}" if part["present"] else "没有"),
              file=out)
    rows = left.manifest()
    if rows:
        size = sum(r["bytes"] for r in rows)
        print(f"  没备份的 {len(rows)} 样，{human(size)}（为什么见 MANIFEST.json 的 left_out）", file=out)
    if status.get("copied"):
        print("  拷到 copy_to：" + ("好了（sha256 对得上）" if status["copied"]["ok"] else status["copied"]["why"]), file=out)
    if status.get("sent"):
        print("  发到另一台电脑：" + (f"{status['sent']['to']} 收下了" if status["sent"]["ok"] else status["sent"]["why"]),
              file=out)
    if status["ok"]:
        print(f"  留着最近的，删了 {len(status['deleted'])} 个旧的", file=out)
    for warning in status["warnings"]:
        print("  注意：" + warning, file=out)
    for problem in status["problems"]:
        print("  有问题：" + problem, file=out)
    if status["problems"]:
        print("  有问题时什么旧备份都不删", file=out)


# ── status / verify / restore ───────────────────────────────────────────────

def show_status(cfg: dict, out) -> int:
    status = read_status(cfg["dest"])
    if not status:
        print(f"还没有备份过（{cfg['dest']} 里没有 {STATUS_FILE}）", file=out)
        return EXIT_FAILED
    when = str(status.get("at", ""))[:16].replace("T", " ")
    print(f"上一次备份：{when}，" + ("成功" if status.get("ok") else "有问题"), file=out)
    if status.get("zip"):
        print(f"  {status['zip']}：{status.get('files', 0)} 个文件，{human(status.get('bytes', 0))}"
              + ("" if status.get("complete") else "（不全）"), file=out)
    for db in status.get("databases") or []:
        if db.get("prm"):
            print(f"  {db['name']}：{prm_line(db['prm'])}", file=out)
    for key, word in (("copied", "拷到 copy_to"), ("sent", "发到另一台电脑")):
        if status.get(key):
            print(f"  {word}：" + ("好了" if status[key].get("ok") else status[key].get("why", "")), file=out)
    for problem in status.get("problems") or []:
        print("  有问题：" + problem, file=out)
    if status.get("told") and not status.get("ok"):
        print("  管理员微信：" + ("告诉了" if status["told"].get("ok") else "没告诉到（" + status["told"].get("why", "") + "）"),
              file=out)
    last = status.get("last_good") or {}
    if not status.get("ok"):
        print("  上次成功：" + (f"{str(last.get('at', ''))[:16].replace('T', ' ')}（{last.get('zip', '')}）"
                                if last.get("at") else "还没有"), file=out)
    return EXIT_OK if status.get("ok") else EXIT_FAILED


def verify_zip(path: str, out, err) -> int:
    """``backup.py verify``: CRCs, the manifest, each part's count, and every database snapshot opened again (in a
    temporary folder, removed afterwards) with its integrity check and counts against the manifest's."""
    problems, manifest, names = read_back(path)
    if manifest is None:
        print("校验不过：" + "；".join(problems), file=err)
        return EXIT_FAILED
    print(f"{os.path.basename(path)}：CRC 都对，{len([n for n in names if n != MANIFEST])} 个文件", file=out)
    print(f"  备份时间 {str(manifest.get('created', ''))[:16].replace('T', ' ')}，电脑 {manifest.get('host', '')}，"
          f"工具 {manifest.get('commit') or '不知道'}" + ("" if manifest.get("complete") else "；这份备份当时就不全"), file=out)
    temp = tempfile.mkdtemp(prefix="webot-verify-")
    try:
        if not IS_WINDOWS:
            os.chmod(temp, 0o700)
        with zipfile.ZipFile(path) as zf:
            for db in manifest.get("databases") or []:
                if db.get("error") or db.get("arc") not in names:
                    continue
                target = os.path.join(temp, "db-" + re.sub(r"[^A-Za-z0-9._-]", "_", db["name"]))
                with zf.open(db["arc"]) as src, open(target, "wb") as dst:
                    shutil.copyfileobj(src, dst, COPY_CHUNK)
                now = check_db(target, prm=db["name"].casefold() == PRM_DB)
                said = "完整性 ok" if now.get("integrity") == "ok" else "完整性检查不通过"
                if now.get("integrity") != "ok":
                    problems.append(f"{db['name']} 完整性检查不通过")
                if now.get("prm"):
                    said += "，" + prm_line(now["prm"])
                    if now["prm"] != db.get("prm"):
                        problems.append(f"{db['name']} 的数和备份时记下的不一样")
                        said += "（和备份时记下的不一样）"
                    else:
                        said += "，和备份时记下的一样"
                print(f"  {db['name']}：{said}", file=out)
    except (OSError, zipfile.BadZipFile, sqlite3.Error) as e:
        problems.append(f"数据库解不出来（{type(e).__name__}）")
    finally:
        shutil.rmtree(temp, ignore_errors=True)
    if problems:
        for problem in problems:
            print("  有问题：" + problem, file=out)
        return EXIT_FAILED
    print("  每一样的文件数都和清单一样", file=out)
    return EXIT_OK


def safe_member(name: str) -> bool:
    """A name in our zip that can be unpacked under the staging folder (no absolute path, drive, ``..``, ``\\``)."""
    if not name or name.endswith("/") or name.startswith("/") or "\\" in name or ":" in name or "\x00" in name:
        return False
    return all(piece not in ("", ".", "..") for piece in name.split("/"))


def restore_zip(path: str, to: str, out, err) -> int:
    """``backup.py restore``: unpacks a checked zip into an EMPTY folder (``--to``; made when it is not there) and
    writes RESTORE.md with the manual steps.  Never writes anywhere else, never into a live folder."""
    problems, manifest, names = read_back(path)
    if manifest is None or problems:
        print("这份备份校验不过，不解：" + "；".join(problems), file=err)
        return EXIT_FAILED
    target = _expand(to)
    if os.path.exists(target) and (not os.path.isdir(target) or os.listdir(target)):
        print(f"--to 要是一个空的文件夹（或者还不存在）：{target} 不是空的，什么都没写", file=err)
        return EXIT_USAGE
    for key, source in (manifest.get("sources") or {}).items():
        if key != "config" and source and (inside(target, source) or inside(source, target)):
            print(f"--to 不能在机器人、业务资料目录或 .claude-relay 里面（{target}）：先解到别处，再照 RESTORE.md 放回去",
                  file=err)
            return EXIT_USAGE
    bad = [n for n in names if not safe_member(n)]
    if bad:
        print(f"压缩包里有 {len(bad)} 个名字不对的文件（不是这个工具做的？），什么都没写", file=err)
        return EXIT_FAILED
    private_dir(target)
    with zipfile.ZipFile(path) as zf:
        for name in names:
            dst = os.path.join(target, *name.split("/"))
            os.makedirs(os.path.dirname(dst), exist_ok=True)
            fd = os.open(dst, os.O_WRONLY | os.O_CREAT | os.O_EXCL | getattr(os, "O_BINARY", 0), 0o600)
            with zf.open(name) as src, os.fdopen(fd, "wb") as f:
                shutil.copyfileobj(src, f, COPY_CHUNK)
    doc = os.path.join(target, RESTORE_DOC)
    with open(doc, "w", encoding="utf-8", newline="\n") as f:
        f.write(restore_doc(manifest, target, os.path.basename(path)))
    private_file(doc)
    print(f"解到 {target}：{len(names)} 个文件；怎么放回去见 {RESTORE_DOC}（里面有密钥和达人的个人信息：用完删掉这个文件夹）",
          file=out)
    return EXIT_OK


def restore_doc(manifest: dict, staging: str, zip_file: str) -> str:
    """RESTORE.md: what is in the staging folder and, step by step, how to put each part back by hand."""
    windows = manifest.get("os") == "nt"
    here = ntpath if IS_WINDOWS else posixpath
    there = ntpath if windows else posixpath
    src = manifest.get("sources") or {}
    day = str(manifest.get("created", ""))[:10].replace("-", "")
    old = f"old-{day}"
    dbs = {d.get("name"): d for d in manifest.get("databases") or []}
    prm = (dbs.get(PRM_DB) or {}).get("prm")
    lines = [f"# 从备份恢复：{zip_file}", "",
             "这个文件夹是 `backup.py restore` 从备份里解出来的，**什么都还没放回去**。里面有机器人的密钥（`bot/.env`、"
             "`relay/config.json`）和达人的个人信息（数据库、案卷、她发来的附件）：放回去以后把这个文件夹删掉，不要拷到别处、"
             "不要发给别人。", "",
             f"- 备份时间：{str(manifest.get('created', ''))[:16].replace('T', ' ')}（电脑 {manifest.get('host', '')}，"
             f"{'Windows' if windows else 'macOS'}，备份工具 {manifest.get('commit') or '不知道版本'}）"]
    if prm:
        lines.append(f"- 机器人数据库 prm.db：完整性 {(dbs.get(PRM_DB) or {}).get('integrity')}，{prm_line(prm)}")
    lines.append(f"- 业务资料目录的 .prm_db：{MARKER_SAID.get(manifest.get('prm_db_marker'), '没比')}")
    lines.append("- 备份时的问题：" + ("没有" if not manifest.get("problems")
                                       else "；".join(manifest["problems"]) + "（这份备份不全）"))
    if windows != IS_WINDOWS:
        lines.append(f"- 这份备份是在 {'Windows' if windows else 'macOS'} 上做的，下面「放到」和命令是那台电脑的写法；"
                     "这个文件夹在这台电脑上，命令里它的路径要换成那台电脑上的")
    lines += ["", "## 一、先停下所有在写这些文件的程序", ""]
    if windows:
        lines += ["1. 写草稿的 worker：在它的窗口里按 Ctrl+C，等到「worker stopped」，问 `Terminate batch job (Y/N)?` 时按 Y。"
                  "别的 worker 窗口、`start-follow.cmd` 的窗口也这样停（不要直接关窗口）。",
                  "2. 机器人：关掉 webot.exe（任务管理器「详细信息」里没有 webot.exe 了才算停了）。",
                  "3. 计划任务 `webot-backup` 正在跑的话，等它跑完。"]
    else:
        lines += ["1. worker：在它的终端窗口里按 Ctrl+C，等到「worker stopped」。",
                  "2. 机器人：退出它（从源码跑的在终端里 Ctrl+C）。"]
    lines += ["", "## 二、只放回坏了或丢了的那几样", "",
              "原来的东西**先改名留着**，不要直接覆盖、也不要先删：放回去出了问题还能换回来。换了电脑或文件夹的，把「放到」换成新的地方。"
              + ("命令在命令提示符（cmd）里跑；`robocopy` 的退出码 0–7 都算成功。" if windows else ""), "",
              "| 这里的 | 放到 | 是什么 |", "|---|---|---|"]
    steps: List[str] = []
    bases = {"bot": src.get("bot_dir", ""), "workspace": src.get("workspace", ""), "relay": src.get("relay_home", "")}

    def target_of(arc: str) -> str:
        head, _, rest = arc.partition("/")
        base = bases.get(head) or f"<{head}>"
        return there.join(base, *rest.split("/")) if rest else base

    def staged(arc: str) -> str:
        return here.join(staging, *arc.split("/"))

    for part in manifest.get("parts") or []:
        if not part.get("files") or part.get("id") == "backup/config.json":
            continue
        arcs = part.get("entries") if part.get("kind") != "dir" else [part["arc"]]
        for arc in arcs:
            dst = target_of(arc)
            name = there.basename(dst)
            lines.append(f"| `{arc}` | `{dst}` | {part.get('label', '')} |")
            title = f"### {part.get('label', '')}" + (f"：{arc.rsplit('/', 1)[-1]}" if part.get("kind") in ("dbs", "json")
                                                       else "")
            steps += ["", title, ""]
            if part.get("kind") == "dir":
                steps += ([f"    if exist \"{dst}\" ren \"{dst}\" \"{name}.{old}\"",
                           f"    robocopy \"{staged(arc)}\" \"{dst}\" /E"] if windows else
                          [f"    [ -e \"{dst}\" ] && mv \"{dst}\" \"{dst}.{old}\"",
                           f"    cp -Rp \"{staged(arc)}\" \"{dst}\""])
            else:
                if part.get("kind") == "dbs":
                    steps.append(f"    （同一个文件夹里的 {name}-wal、{name}-shm、{name}-journal 也一样改名：它们属于原来那个"
                                 "数据库，留着会弄坏放回去的这一份）")
                sides = DB_SIDE_FILES if part.get("kind") == "dbs" else ()
                for side in ("",) + tuple(sides):
                    steps.append(f"    if exist \"{dst}{side}\" ren \"{dst}{side}\" \"{name}{side}.{old}\"" if windows
                                 else f"    [ -e \"{dst}{side}\" ] && mv \"{dst}{side}\" \"{dst}{side}.{old}\"")
                steps.append(f"    copy \"{staged(arc)}\" \"{dst}\"" if windows else f"    cp -p \"{staged(arc)}\" \"{dst}\"")
    lines += steps
    lines += ["", "## 三、启动、核对", ""]
    if windows:
        lines.append("1. 从原来的文件夹启动机器人：桌面上的「启动webot」快捷方式（就是 `"
                     + there.join(src.get("bot_dir", "<bot_dir>"), "webot.exe") + "`），不要用 start.bat。")
    else:
        lines.append("1. 启动机器人。")
    if prm:
        lines.append(f"2. 控制台「合作单」页：一共 {prm.get('deals')} 张、最大的是 {prm.get('max_deal')} 号，和备份时一样才往下走。"
                     "对不上（比如从 1 号重新开始）马上关掉机器人，照 `docs/windows-worker.md` 第二节第 5 条查。")
    else:
        lines.append("2. 控制台「合作单」页：看一眼合作单都在、编号接着原来的。")
    lines += ["3. `python -X utf8 tools\\claude_relay\\worker.py --check --kinds prm`：「case files' bot database (.prm_db)」"
              "那一行是 `match`（不是 `MISMATCH`）。" if windows else
              "3. `python3 tools/claude_relay/worker.py --check --kinds prm`：「case files' bot database (.prm_db)」那一行是 `match`。",
              "4. 再启动 worker（Windows：双击 `start-prm-worker.cmd`）。",
              f"5. 都好了：几天以后删掉改名留着的旧东西（`*.{old}`）和这个文件夹。", ""]
    left = manifest.get("left_out") or []
    if left:
        lines += ["## 没在备份里的", "", "这些在备份的时候就没装进来（重新装、重新下载、或者用不着）：", ""]
        lines += [f"- `{row.get('what')}`：{row.get('why')}" for row in left]
        lines.append("")
    return "\n".join(lines)


# ── the command line ────────────────────────────────────────────────────────

def _utf8_stdio() -> None:
    for stream in (sys.stdout, sys.stderr):
        if hasattr(stream, "reconfigure"):
            try:
                stream.reconfigure(errors="replace")
            except (OSError, ValueError):
                pass


def main(argv=None, *, teller_for=default_teller, runner=run_program, finder=find_tailscale, now=_now, out=None,
         err=None) -> int:
    out = sys.stdout if out is None else out
    err = sys.stderr if err is None else err
    parser = argparse.ArgumentParser(prog="backup.py", description="webot 的每天备份")
    sub = parser.add_subparsers(dest="command")
    p_run = sub.add_parser("run", help="做一份备份")
    p_run.add_argument("--config", required=True, help="备份的配置（JSON，照 tools/backup/config.example.json）")
    p_status = sub.add_parser("status", help="上一次备份怎样")
    p_status.add_argument("--config", required=True)
    p_verify = sub.add_parser("verify", help="校验一份备份")
    p_verify.add_argument("zip")
    p_restore = sub.add_parser("restore", help="解到一个空的文件夹，写 RESTORE.md")
    p_restore.add_argument("zip")
    p_restore.add_argument("--to", required=True, help="一个空的（或者还不存在的）文件夹")
    try:
        args = parser.parse_args(argv)
    except SystemExit as e:
        return EXIT_USAGE if e.code else EXIT_OK
    if not args.command:
        parser.print_help(file=err)
        return EXIT_USAGE
    if args.command in ("verify", "restore"):
        zip_path = _expand(args.zip)
        if not os.path.isfile(zip_path):
            print(f"没有这个文件：{zip_path}", file=err)
            return EXIT_USAGE
        if args.command == "verify":
            return verify_zip(zip_path, out, err)
        return restore_zip(zip_path, args.to, out, err)
    try:
        cfg = load_config(args.config)
    except ConfigError as e:
        print(f"备份的配置不对：{e}", file=err)
        if args.command == "run":
            status = {"at": now().isoformat(timespec="seconds"), "ok": False, "config_error": True,
                      "problems": [str(e)], "zip": ""}
            dest = fallback_dest(args.config)
            previous = read_status(dest) if os.path.isdir(dest) else {}
            status["last_good"] = ({"at": previous.get("at"), "zip": previous.get("zip")} if previous.get("ok")
                                   else previous.get("last_good"))
            status["told"] = tell_failure(status, teller_for(fallback_worker_config(args.config)), err)
            if os.path.isdir(dest):
                try:
                    write_json_private(os.path.join(dest, STATUS_FILE), status)
                except OSError:
                    pass
        return EXIT_USAGE
    if args.command == "status":
        return show_status(cfg, out)
    return run_backup(cfg, teller=teller_for(cfg["worker_config"]), runner=runner, finder=finder, now=now, out=out,
                      err=err)


if __name__ == "__main__":
    _utf8_stdio()
    sys.exit(main())
