"""P18 workers. Only JSON crosses the pipe. No command, cwd or environment from the model."""
from __future__ import annotations

import hashlib
import json
import os
import re
import subprocess
import sys
import tempfile
import time
from pathlib import Path

from .base import ToolError
from .filelock import oscompat
from .settings import ROOT

MAX_INPUT = 512 * 1024
MAX_FILE = 4 * 1024 * 1024
LINK = re.compile(r"""https://[a-zA-Z0-9._~:/?#@!$&'*+,;=%-]+""")


def remember_links(ctx, text):
    if getattr(ctx.settings, "readonly_browser", {}).get("allowed_domains"):
        for link in LINK.findall(text):
            if len(link) <= 2048 and len(ctx.read_links) < 256:
                ctx.read_links.add(link.rstrip(".,;"))


def remember_table(ctx, path: Path, data: bytes):
    """Only deliveries observed in this session. A shared workspace listing grants no access."""
    if path.suffix.lower() in (".csv", ".xlsx") and 0 < len(data) <= MAX_FILE:
        root = Path(ctx.workspace).resolve()
        if root in path.parents and len(ctx.read_tables) < 64:
            ctx.read_tables[path.relative_to(root).as_posix()] = hashlib.sha256(data).digest()


def remaining(deadline):
    left = deadline - time.monotonic()
    if left <= 0:
        raise ToolError("只读计算超过 15 秒，已停止。")
    return left


def worker(kind: str, request: dict, deadline=None) -> dict:
    browser = kind == "browser"
    if kind not in ("browser", "sandbox"):
        raise ValueError(kind)
    raw = json.dumps(request, ensure_ascii=False, allow_nan=False).encode("utf-8")
    if len(raw) > MAX_INPUT:
        raise ToolError("数据超过 512 KiB，请分批核对。")
    limit = 30 if browser else 15
    cmd = [sys.executable, "-I", "-B", "-X", "utf8"]
    keep = {"SYSTEMROOT", "WINDIR", "SYSTEMDRIVE"}
    if browser:
        keep.update({"PATH", "HOME", "USERPROFILE", "LOCALAPPDATA", "PLAYWRIGHT_BROWSERS_PATH"})
    else:
        cmd.append("-S")
    cmd.append(str(ROOT / "tools" / f"readonly_{kind}.py"))
    kill = oscompat()
    options = dict(kill.new_group())
    if sys.platform == "win32":
        options["creationflags"] = options.get("creationflags", 0) | subprocess.CREATE_NO_WINDOW
    with tempfile.TemporaryDirectory(prefix="webot-read-") as folder:
        env = {k: v for k, v in os.environ.items() if k.upper() in keep}
        env.update(TMPDIR=folder, TEMP=folder, TMP=folder)
        try:
            proc = subprocess.Popen(cmd, cwd=folder, env=env, stdin=subprocess.PIPE, stdout=subprocess.PIPE,
                                    stderr=subprocess.DEVNULL, **options)
        except OSError:
            raise ToolError("只读子进程启动失败，请检查 Python 环境。") from None
        try:
            out, _ = proc.communicate(raw, timeout=min(limit, remaining(deadline)) if deadline else limit)
        except BaseException as exc:
            kill.kill_tree(proc)
            proc.wait(timeout=5)
            if isinstance(exc, subprocess.TimeoutExpired):
                raise ToolError(f"只读任务超过 {limit} 秒，已停止。") from None
            raise
    try:
        result = json.loads(out) if not proc.returncode and len(out) <= (5 * 1024 * 1024 if browser else 65536) else None
    except ValueError:
        result = None
    if not isinstance(result, dict) or not isinstance(result.get("text"), str):
        raise ToolError("只读任务异常退出或结果超限，没有采用结果。")
    if result.get("error"):
        raise ToolError(result["text"], untrusted=True)
    return result
