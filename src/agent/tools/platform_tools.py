"""READ views of the platform CLIs: ``platform_read`` and ``platform_help``, over ``src/prm/generic.py``.

The code path is the one of tools/claude_relay/platform_read.py's server: the worker's own modules (loaded by path,
nothing of config.json's relay settings is needed), ``platforms.config`` of config.json, the catalogue of
``prm_workspace``, a ``lock(wait)`` on the worker's shared ``<home>/platform/cli.lock``, and ``generic.do_read`` with
everything it enforces itself: the checked views and arguments, a creator argument only for one of hers (``known``), the
identity flags (聚水潭 ``--expect-uid``, 抖音 ``--expect-shop-id``), the cool-down after any job's exit 76 / 77 / 79, the
global rate, the batch invite's day lock, the safe projections.  Only the old ``platforms.generic.reads`` switch (the
drafting model's gate) does not apply, and never ``--execute``.

``ctx.known``: what a read's answer vouches for as hers is the identity fields it found (``generic.who_in``: a 千帆
buyer's userId, 聚水潭's uid / 号), never every token of an answer that looks like an id (an item id, an order
number).  ``do_read`` logs them per job; they are copied into ``ctx.known`` so the next turn's job still knows them.

The job id is a positive number made of the session and the turn, so a turn's reads keep their provenance log and the
budget (``generic.READS_PER_JOB``, 8) is per turn of the operator, not per session.  ``read_job_id`` says it.
"""

from __future__ import annotations

import hashlib
import json
from pathlib import Path
from typing import Optional

from .. import settings as agent_settings
from ..base import READ, Ctx, Registry, Tool, ToolResult
from .local_tools import fit_text

NO_PLATFORM = ("这台电脑上平台查询用不了（没有 worker 的平台模块，或者 config.json 里没配平台命令行）：查不了平台，只能用别的工具和已经知道的。"
               "这不等于这件事做不了：要在平台上办的请店主手动办，别跟达人说「做不了」「这边不支持」。")
JOB_BASE = 10 ** 10                    # (above any job number of the relay: the provenance logs are shared files)


def read_job_id(ctx: Ctx) -> int:
    """The job number this turn's reads are logged under (``<home>/platform/reads/job-<n>.jsonl``)."""
    digest = hashlib.sha256(f"{ctx.session}:{ctx.turn}".encode("utf-8")).hexdigest()
    return JOB_BASE + int(digest[:10], 16) % JOB_BASE


class Env:
    """The worker's platform modules and this computer's platform settings, as ``platform_read.Server`` builds them."""

    def __init__(self, settings):
        worker = agent_settings.load_module("webot_agent_worker", agent_settings.WORKER_FILE)
        self.platforms = getattr(worker, "platforms", None)
        if self.platforms is None:
            raise RuntimeError("no platforms module")
        self.generic = self.platforms.generic
        self.home = Path(settings.home)
        config = settings.config if isinstance(settings.config, dict) else {}
        self.cfg = self.platforms.config(config)
        self.gen = self.cfg.get("generic") or self.generic.settings_of({})
        workspace = str(config.get("prm_workspace") or "").strip()
        self.catalog = self.platforms.load_catalog(Path(workspace).expanduser()) if workspace else None
        try:
            self.day_lock = str(worker.invite_day_lock(config))
        except Exception:
            self.day_lock = ""

    def lock(self, wait, cli=""):
        return self.platforms.CliLock(self.platforms.cli_lock_path(self.home, cli), wait=wait)


# The batch invite's day run (``invite.py day``) holds the Douyin 百应 CLI for hours: only the reads of that CLI (and the
# CLI-less ones, which ``do_read`` lets through anyway) wait for it.  千帆 (xhs), 聚水潭 (jst) and 微信小店 have CLIs of
# their own, each under its own lock (``Env.lock``): a batch invite must never stop them.
DAY_LOCK_CLIS = ("dy", "buyin", "")


def _env(settings) -> Optional[Env]:
    try:
        return Env(settings)
    except Exception:
        return None


def _read(ctx: Ctx, args: dict) -> ToolResult:
    env = _env(ctx.settings)
    if env is None:
        return ToolResult(NO_PLATFORM, error=True)
    job = read_job_id(ctx)
    given = args.get("args")
    if isinstance(given, str):                   # (a model that wrote the arguments as a JSON text)
        try:
            given = json.loads(given)
        except ValueError:
            given = None
    spec = env.generic.VIEWS.get(args.get("view")) or {}
    cli = str(spec.get("cli") or "")
    try:
        text, is_error = env.generic.do_read(args.get("view"), given, cfg=env.cfg, gen=env.gen, home=env.home,
                                             job_id=job, catalog=env.catalog, lock=lambda wait: env.lock(wait, cli), known=ctx.known,
                                             day_lock=env.day_lock if cli in DAY_LOCK_CLIS else "")
    except Exception as e:                       # (no file lock on this system …: a sentence, never a traceback)
        return ToolResult(f"这一次没查成（{type(e).__name__}）：平台查询出了问题，先不要再试。", error=True)
    ctx.known.update(env.generic.log_ids(env.generic.log_entries(env.home, job)))
    return ToolResult(fit_text(text), error=bool(is_error))


def _help(ctx: Ctx, args: dict) -> ToolResult:
    env = _env(ctx.settings)
    if env is None:
        return ToolResult(NO_PLATFORM, error=True)
    try:
        text, is_error = env.generic.do_help(args.get("cli"), args.get("command"), cfg=env.cfg)
    except Exception as e:
        return ToolResult(f"这一次没查成（{type(e).__name__}）。", error=True)
    return ToolResult(fit_text(text), error=bool(is_error))


def views_of(settings) -> dict:
    """``generic.VIEWS`` (name → spec), or {} when the worker's modules cannot be loaded."""
    try:
        worker = agent_settings.load_module("webot_agent_worker", agent_settings.WORKER_FILE)
        return dict(worker.platforms.generic.VIEWS)
    except Exception:
        return {}


def register(registry: Registry, settings) -> None:
    views = views_of(settings)
    listing = "\n".join(f"- {name}：{spec['about']}（args：{'、'.join(spec['args']) or '无'}）" for name, spec in views.items())
    view = {"type": "string", **({"enum": list(views)} if views else {})}
    registry.add(Tool(
        "platform_read",
        "只读查平台（聚水潭、小红书千帆、抖音百应 / 抖店、本机商品目录），不会改任何东西。view 是下面之一，args 是它的参数（对象）。"
        "查她的东西（她的寄样单、定向计划、专属链接、买手专属券）只能查已经知道是她的号：先用 find_creator、creator_card，"
        "或者 xhs.find_buyer / jst.find / jst.lookup 找到她。平台要验证码、登录失效、限流时它会说，那一小时里不要再试。\n" + listing,
        {"type": "object", "properties": {"view": view, "args": {"type": "object"}}, "required": ["view", "args"]},
        READ, _read, parallel_safe=False))
    registry.add(Tool(
        "platform_help", "看一条平台命令的 --help（只在本机，不联网）：cli 是 xhs / dy / jst，command 是命令（比如 direct-plans）。",
        {"type": "object", "properties": {"cli": {"type": "string"}, "command": {"type": "string"}},
         "required": ["cli", "command"]}, READ, _help))
