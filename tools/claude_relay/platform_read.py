"""万能工具 Part A (2026-12-03): the drafting model's platform reads, an MCP server over stdio.

worker.py starts the drafting Claude with this script in ``--mcp-config`` (server ``platform``) only while config.json's
``platforms.generic.reads`` is on, and allows exactly its two tools (``--allowedTools``; the guard hook allows them too
and checks the view again).  Two tools:

- ``platform_read(view, args)``: one of the curated read views of src/prm/generic.py (``generic.VIEWS``): a fixed
  command of a platform CLI, the arguments each checked, the answer projected to its safe fields.  This script builds
  the argv itself (never a shell), appends the identity flags of config.json (聚水潭 ``--expect-uid``, 抖音
  ``--expect-shop-id``; 小红书 has none), runs it under the worker's shared ``cli.lock`` (busy for a minute: a plain
  answer), never with ``--execute``.  Each read goes into the job's provenance log (0600).
- ``platform_help(cli, command)``: the ``--help`` of a command a view or a family uses (local, nothing sent).

Its environment (set by the worker): ``PRM_READ_JOB`` (the job), ``PRM_READ_CONFIG`` (config.json), ``CLAUDE_RELAY_HOME``,
``PRM_WORKSPACE`` (the catalogue), ``PRM_READ_KNOWN`` (her ids the bot gave the job), ``PRM_READ_DEADLINE`` (when the reads
end: the job's own timeout less a margin), ``PRM_READ_DAY_LOCK`` (the batch invite's day lock), and the basics (PATH, HOME
…).  Claude Code hands a stdio server its own environment too, the provider's key with it: no key or token of it ever
reaches a CLI (``generic.read_env``).  A stop (SIGTERM / SIGHUP / SIGINT, or its stdin closed) stops the running CLI
first (``platforms.stop_running``); a CLI holds the lock's descriptor itself, so the lock is never free while one runs.  Standard library only, Python 3.9; it imports nothing of the bot but
src/prm/platforms.py (and through it generic.py), loaded by their paths.
"""

from __future__ import annotations

import importlib.util
import json
import os
import queue
import signal
import sys
import threading
from pathlib import Path

PLATFORMS_FILE = Path(__file__).resolve().parents[2] / "src" / "prm" / "platforms.py"
PROTOCOL = "2024-11-05"


def load_platforms():
    spec = importlib.util.spec_from_file_location("webot_prm_platforms", str(PLATFORMS_FILE))
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


def tools(generic) -> list:
    views = "；".join(f"{name}：{spec['about']}（args：{'、'.join(spec['args'])}）" for name, spec in generic.VIEWS.items())
    return [
        {"name": generic.READ_TOOL,
         "description": "只读查平台（不会改任何东西）。view 是下面之一，args 是它的参数（对象）。" + views,
         "inputSchema": {"type": "object", "properties": {
             "view": {"type": "string", "enum": list(generic.VIEW_NAMES)},
             "args": {"type": "object"}}, "required": ["view", "args"]}},
        {"name": generic.HELP_TOOL,
         "description": "看一条平台命令的 --help（只在本机，不联网）：cli 是 xhs / dy / jst，command 是命令（比如 direct-plan）。",
         "inputSchema": {"type": "object", "properties": {"cli": {"type": "string"}, "command": {"type": "string"}},
                         "required": ["cli", "command"]}},
    ]


class Server:
    def __init__(self, platforms, environ=None):
        self.P = platforms
        self.G = platforms.generic
        env = os.environ if environ is None else environ
        self.home = Path(env.get("CLAUDE_RELAY_HOME") or (Path.home() / ".claude-relay"))
        try:
            self.job = int(env.get("PRM_READ_JOB") or 0)
        except ValueError:
            self.job = 0
        self.workspace = env.get("PRM_WORKSPACE") or ""
        try:
            settings = json.loads(Path(env.get("PRM_READ_CONFIG") or "").read_text(encoding="utf-8"))
        except (OSError, ValueError):
            settings = {}
        self.cfg = platforms.config(settings if isinstance(settings, dict) else {})
        self.gen = self.cfg.get("generic") or self.G.settings_of({})
        self.known = [k for k in str(env.get("PRM_READ_KNOWN") or "").split(",") if k.strip()]
        try:
            self.deadline = float(env.get("PRM_READ_DEADLINE") or "") or None
        except ValueError:
            self.deadline = None
        self.day_lock = env.get("PRM_READ_DAY_LOCK") or ""
        # (the replay's lower per-job budget, tools/claude_relay/generic_replay.py; a drafting job never sets it.  Not a
        # whole number: no reads at all, never more than READS_PER_JOB)
        raw_budget = env.get("PRM_READ_BUDGET")
        try:
            self.budget = None if raw_budget is None else max(0, int(raw_budget))
        except ValueError:
            self.budget = 0
        self.closed = False                              # (stdin closed: no new CLI starts)

    def call(self, name: str, args: dict) -> tuple:
        if self.closed:
            return "会话已经结束：不再查平台", True
        if not self.gen.get("reads") or self.job <= 0:
            return "这台电脑没开平台查询（config.json 的 platforms.generic.reads），或者任务没有编号：查不了", True
        if name == self.G.READ_TOOL:
            catalog = self.P.load_catalog(self.workspace) if self.workspace else None
            def lock(wait):
                return self.P.CliLock(self.home / "platform" / "cli.lock", wait=wait)
            return self.G.do_read(args.get("view"), args.get("args"), cfg=self.cfg, gen=self.gen, home=self.home,
                                  job_id=self.job, catalog=catalog, lock=lock, known=self.known,
                                  deadline=self.deadline, day_lock=self.day_lock,
                                  **({"budget": self.budget} if self.budget is not None else {}))
        if name == self.G.HELP_TOOL:
            return self.G.do_help(args.get("cli"), args.get("command"), cfg=self.cfg)
        return f"没有这个工具：{str(name)[:40]}", True

    def handle(self, message: dict):
        """The answer to one JSON-RPC message (None for a notification)."""
        ident, method = message.get("id"), message.get("method")
        if ident is None:
            return None
        if method == "initialize":
            params = message.get("params") if isinstance(message.get("params"), dict) else {}
            return {"jsonrpc": "2.0", "id": ident, "result": {
                "protocolVersion": str(params.get("protocolVersion") or PROTOCOL), "capabilities": {"tools": {}},
                "serverInfo": {"name": self.G.SERVER, "version": "1"}}}
        if method == "ping":
            return {"jsonrpc": "2.0", "id": ident, "result": {}}
        if method == "tools/list":
            return {"jsonrpc": "2.0", "id": ident, "result": {"tools": tools(self.G)}}
        if method == "tools/call":
            params = message.get("params") if isinstance(message.get("params"), dict) else {}
            arguments = params.get("arguments") if isinstance(params.get("arguments"), dict) else {}
            try:
                text, error = self.call(str(params.get("name") or ""), arguments)
            except Exception as e:                       # never a traceback to the model, never a silent read
                text, error = f"查询出错了（{type(e).__name__}）：这一次没查成", True
            return {"jsonrpc": "2.0", "id": ident, "result": {"content": [{"type": "text", "text": text}],
                                                              "isError": bool(error)}}
        return {"jsonrpc": "2.0", "id": ident, "error": {"code": -32601, "message": f"no method {method}"}}


def _stop(platforms) -> None:
    """Stop the CLI a read runs now (and what it started), then this process."""
    try:
        platforms.stop_running(grace=3.0)
    finally:
        os._exit(0)


def main() -> int:
    platforms = load_platforms()
    for key in [k for k in os.environ if platforms.generic.SECRET_ENV.search(k)]:
        os.environ.pop(key, None)                        # (the provider's key: never to a CLI)
    server = Server(platforms)
    for name in ("SIGTERM", "SIGHUP", "SIGINT"):
        if hasattr(signal, name):
            signal.signal(getattr(signal, name), lambda *_: _stop(platforms))
    lines: "queue.Queue" = queue.Queue()

    def read_stdin() -> None:
        for got in sys.stdin:
            lines.put(got)
        server.closed = True
        lines.put(None)
        platforms.stop_running(grace=3.0)                # (stdin closed: the session is over, a CLI running stops)

    threading.Thread(target=read_stdin, daemon=True).start()
    while True:
        line = lines.get()
        if line is None:
            break
        line = line.strip()
        if not line:
            continue
        try:
            message = json.loads(line)
        except ValueError:
            continue
        if not isinstance(message, dict):
            continue
        answer = server.handle(message)
        if answer is not None:
            sys.stdout.write(json.dumps(answer, ensure_ascii=True) + "\n")
            sys.stdout.flush()
    return 0


if __name__ == "__main__":
    sys.exit(main())
