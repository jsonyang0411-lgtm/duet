#!/usr/bin/env python3
"""每周的结果周报（2026-11-20）：邀约卡 → 回复 → 加微信 → 合作单 → 寄样的漏斗、谁卖了多少、草稿怎样，一条微信加一个文件。

  python -X utf8 tools\\report\\weekly.py run --config <周报的配置.json>               上一个整周（北京时间周一到周日）
  python -X utf8 tools\\report\\weekly.py run --config <…> --week 2026-W46            指定的那一周（ISO 周）
  python -X utf8 tools\\report\\weekly.py run --config <…> --days 7                   到现在为止的 7 天
  … --no-tell                                                                          只写文件，不发微信
  python -X utf8 tools\\report\\weekly.py run --config <…> --followup                 只看「寄样后跟进」那张表（打印出来）

以前没人收这些数：运营要到四个后台里各看一遍，所以不知道漏斗该调哪一步。由 Windows 的计划任务每周一 09:30 起一次
（``weekly-report.cmd``，docs/windows-worker.md 第二节第 8 条），不靠电脑上的 AI 助手、不靠 worker。

七段（``SECTIONS``），每段自己读、自己出错（读不了的一段写一行「××没读到：原因」，别的照出）：

- 邀约卡：邀约工具的台账（``invite_home`` 的 invites.jsonl 的 attempt / result，follow.jsonl、follow-state.json 的回复和
  拒绝，plans/plan-*.json 里每位的 level）；
- 加微信、合作单、寄样、草稿：机器人的 ``<bot_dir>/data/prm.db``，只读打开（URI ``mode=ro``、``query_only``），机器人同时在写也行；
- 销量：两个平台命令行的「近 7 天」（抖音罗盘的合作达人 ``dy compass talent-list``，小红书的买手数据
  ``xhs trade-data --view cps --sections distributors --date recent_7``），照 worker 的办法跑（``src/prm/platforms.py`` 的
  config / cli_env / run_cli / CliLock，worker 的 config.json 的 platforms，平台命令行的锁 ``<relay_home>/platform/cli.lock``，
  抖音带 ``--expect-shop-id``）；只读，从不带 ``--execute``。哪几位是我们合作单上的达人按 prm.db 里记的抖音号 / 小红书号 /
  平台 ID 对。
- 寄样后跟进（2026-11-24，老板：寄了样的达人要跟进，签收 45 天还没给我们出单的要退样）：拿着我们样品的每位达人一行，
  签收第几天、哪天该退样、签收以后出过单没有、该做什么（``FOLLOWUP_STATES``）。谁拿着样品先看聚水潭自己（这个子账号的
  寄样单，``jst samples --mine``，照 worker 读口令、退样单时的读法：只读、带 ``--expect-uid``、翻页；机器人里没登记的
  达人也在，写「未登记」），再加寄样那一段的源（prm.db 的 sample_orders、hand_samples，和合作单上的运单号 shipments：
  手动建的单 30 天后机器人就忘了），同一个单号、运单号算一张；出单从同样的两条命令的「近 30 天」来（2026-11-25，
  ``followup_window_days``，默认 30：抖音 ``dy compass talent-list … --window=last30``，要 douyin-engineering 197cead
  以后的命令行，小红书 ``--date recent_30``；每个平台为跟进多读一次，销量那一段照旧是近 7 天），按她的抖音号 / 小红书号对；
  一个平台的近 30 天读不了（命令行太旧不认这个参数、超时、没读到、列表没读全）时跟进用销量那一段的近 7 天，表上面一句话说；
  写成 7 就和以前一样只用销量那一段的近 7 天（同一次读，不再跑一遍）。每次读到的窗口和谁在哪个窗口出了单记在 ``dest`` 的
  ``followup-state.json``（``FOLLOWUP_STATE``：只有号码的哈希和日子），窗口没盖住签收以后的每一天就不说她没出单；
  出单的窗口在她签收前一周以上就开始的（近 30 天的窗口）照样是已出单，说明里写着可能是寄样以前卖的。
  微信里只有要做事的时候才有一行；从不给达人发任何东西。
  借样（2026-11-25，运营：明星工作室借去给艺人拍摄、拍完寄回，不卖货）：机器人的消息存档 ``<bot_dir>/data/messages.db``
  （只读）里她的私聊和接手的群里她那边的人写的拍摄 / 归还时间，拍摄日以后返图没有、过了归还日寄回没有，自己一张表；
  聚水潭里昵称对得上她的名字 / 群名的线下单（SELF）是她的借样。存档读不了时一句话，这一段和以前一样。

短的那份经机器人发到管理员自己的微信（``tools/creator_invite/invite.py`` 的 ``admin_teller``，机器人要 CLAUDE_RELAY_NOTIFY=on），
详细的写成 Markdown（``dest``，默认 ``<relay_home>/reports``，0600）。微信和文件里可以有达人的昵称，从不写手机号、微信号、地址、
完整的抖音号 / 小红书号（最多最后 4 位）、口令、UID；标准输出只有个数（``--followup`` 印的那张表和文件里的一样打码）。

只用标准库，macOS 自带的 Python 3.9 能跑。退出码：0 好了；1 报告文件没写成；2 用法或配置不对；3 写好了、没告诉管理员。
"""

from __future__ import annotations

import argparse
import ast
import functools
import hashlib
import importlib.util
import json
import os
import re
import sqlite3
import sys
import time
import unicodedata
from collections import Counter
from datetime import date, datetime, timedelta, timezone
from pathlib import Path
from typing import Callable, Dict, Iterable, List, Optional, Tuple

TOOL_DIR = Path(__file__).resolve().parent
REPO = TOOL_DIR.parents[1]
INVITE_FILE = REPO / "tools" / "creator_invite" / "invite.py"
PLATFORMS_FILE = REPO / "src" / "prm" / "platforms.py"
STORE_FILE = REPO / "src" / "prm" / "store.py"
RESULT_FILE = REPO / "src" / "prm" / "result.py"

BJT = timezone(timedelta(hours=8))
EXIT_OK, EXIT_FAILED, EXIT_USAGE, EXIT_NOT_TOLD = 0, 1, 2, 3
TELL_SOURCE = "weekly"                     # /relay/notify's ``source``
MESSAGE_MAX = 600                          # the WeChat message, at most (the bot takes 1000: NOTIFY_MAX_CHARS)
WHY_CHARS = 60                             # a 「没读到」 reason in the message
NAME_CHARS = 16                            # a creator's name in the message
TOP_IN_MESSAGE = 3                         # the top sellers the message names (the file has ``top``)
KINDS_IN_MESSAGE = 3                       # draft kinds the message names
KIND_MIN_DECIDED = 3                       # a kind the message names had at least this many decisions
SHORT_LINE = 20                            # a 「短句」 draft: at most this many characters, no file, no platform action
PLATFORM_GAP_SEC = 3.0                     # between the two platform reads (a worker job waiting for the lock gets in)
FOLLOW_RUNS = "follow.log"                 # invite.py ``follow_log``: one line a follow run (one skipped at night too)
FOLLOW_TAIL_BYTES = 64 * 1024              # ... read from its end only (it grows by a line every half hour)
FOLLOW_STALE_SEC = 6 * 3600                # no follow run for longer than this before the report: section 1 says so
SAMPLE_SYNC_AT = "sample_sync_at"          # prm_meta: when the bot last asked 聚水潭 (service.sample_sync)
SYNC_RECENT_SEC = 7 * 86400                # ... this recently: the sync runs

SECTIONS = ("invites", "friends", "deals", "samples", "followup", "sales", "drafts")
TITLES = {"invites": "邀约卡", "friends": "加微信", "deals": "合作单", "samples": "寄样", "followup": "寄样后跟进",
          "sales": "销量", "drafts": "草稿"}
PLATFORM_NAMES = {"dy": "抖音", "xhs": "小红书"}

DEFAULTS = {"top": 10, "sections": list(SECTIONS), "cli_lock_wait_seconds": 600, "dy_max_pages": 30,
            "followup_warn_days": 30, "followup_return_days": 45, "jst_max_pages": 5, "followup_window_days": 30}
KEYS = {"bot_dir", "relay_home", "worker_config", "invite_home", "dest", "top", "sections", "cli_lock_wait_seconds",
        "dy_max_pages", "followup_warn_days", "followup_return_days", "jst_max_pages", "followup_window_days"}
# 寄样后跟进 reads the platforms' 近 30 天 (2026-11-25) or, set to 7, only the sales section's 近 7 天 (as before).
FOLLOWUP_WINDOWS = (7, 30)
# (key, low, high) of the whole-number settings.  The two follow-up days stay under FOLLOWUP_KEEP_DAYS: a creator past
# the return day can only be told 该退样 while the sales windows since she signed are still kept.
NUMBERS = (("top", 1, 50), ("cli_lock_wait_seconds", 1, 3600), ("dy_max_pages", 1, 50),
           ("followup_warn_days", 1, 89), ("followup_return_days", 2, 90), ("jst_max_pages", 1, 20))

# What the bot's code calls these (src/prm/service.py, gates.py, friend_adds.py, sample_site.py); not imported: the
# bot's package pulls in the whole service.  tests/test_weekly_report.py checks they are the same.
ROUTE_AUTO, ROUTE_NIGHT, ROUTE_REVIEW = "auto", "night", "review"       # gates.AUTO / NIGHT / REVIEW
ROUTE_OPENING = "opening"                                               # service.OPENING_ROUTE
ROUTE_FOLLOWUP = "followup"                                             # followup_daily.ROUTE (到样跟进名单's lines)
META_AUTO_MODE = "auto_mode"                                            # service.AUTO_MODE (a packet's meta)
META_CHANNEL, GROUP_CHANNEL = "channel", "group"                        # service.GROUP_CHANNEL
META_LANE, LANE_SYSTEM = "lane", "system"                               # store.LANE_SYSTEM
DRAFT_TAGS = (("opening", "开场白"), ("huopan", "补发货盘"), ("handcards", "直播手卡"), ("signed", "签收后问一句"),
              ("site_link", "选款链接"))                                # service.OPENING / HUOPAN / HANDCARDS / SIGNED / SITE_LINK
SAMPLE_TOOL, RETURN_TOOL = "jst.sample_order", "jst.return_order"
ID_TOOLS = (SAMPLE_TOOL, "xhs.direct_plan", "dy.designated_commission", "dy.channel_goods")
DONE_OUTCOMES = ("VERIFIED_SUCCESS", "NO_CHANGE_NEEDED")                # platforms._DONE
FRIEND_STATES = {"offered": "待确认", "needs_view": "要在百应里看了号码再填", "waiting": "等她加我们",
                 "adding": "正在加", "requested": "已发申请，等她通过", "not_found": "微信里搜不到",
                 "known": "已经是微信好友", "failed": "没发出去", "unsure": "不确定申请发出去没有",
                 "blocked": "微信提示操作频繁，已暂停", "linked": "已登记并关联", "dropped": "不加",
                 "expired": "过期了（号码已清除）"}                         # friend_adds.STATES
FRIEND_OPEN = ("offered", "needs_view", "waiting", "adding", "requested", "not_found", "known", "failed", "unsure",
               "blocked")                                               # friend_adds.OPEN
FRIEND_SOURCES = {"paste": "运营手填", "buyin_card": "百应联系方式卡片", "buyin_text": "她在百应打的字"}
FRIEND_AUTO_REASON = "auto_linked"                                      # friend_adds.AUTO_REASON
HAND_PLATFORMS = {"DY": "dy", "XHS": "xhs"}                             # hand_samples.platform (聚水潭's)


class ConfigError(Exception):
    """The report's config cannot be used (the message says why, in Chinese)."""


class Unread(Exception):
    """A source cannot be read: the section (or part) says 「××没读到：<this>」."""


class PlatformStop(Unread):
    """A platform command ran and gave no JSON: ``exit_code`` is its exit code (2: the command line did not know an
    argument; 寄样后跟进 reads that of its 近 30 天 read as an older command line)."""

    def __init__(self, why: str, exit_code=None):
        super().__init__(why)
        self.exit_code = exit_code


# ── loading the repository's own modules by their paths ─────────────────────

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


def _module(name: str, path: Path, what: str):
    try:
        return _load_by_path(name, path)
    except Exception as e:
        raise Unread(f"{what}加载不了（{type(e).__name__}）") from None


def invite_module():
    """tools/creator_invite/invite.py (its ledger's words, the teller); the backup tool loads it under the same name."""
    return _module("webot_invite_tool", INVITE_FILE, "邀约工具")


def platforms_module():
    """src/prm/platforms.py, as the worker loads it (``config``, ``cli_env``, ``run_cli``, ``CliLock``, the exit codes)."""
    return _module("webot_prm_platforms", PLATFORMS_FILE, "平台模块")


def store_module():
    """src/prm/store.py (standard library only): the stages' and modes' Chinese names, the packets' states."""
    return _module("webot_prm_store", STORE_FILE, "合作单模块")


def message_kinds() -> Dict[str, str]:
    """``MESSAGE_KINDS`` of src/prm/result.py, read from its source (that module imports the bot's package): {} when it
    cannot be read (the kinds then show as their codes)."""
    try:
        tree = ast.parse(RESULT_FILE.read_text(encoding="utf-8"))
    except (OSError, SyntaxError, ValueError):
        return {}
    for node in tree.body:
        if isinstance(node, ast.Assign) and any(isinstance(t, ast.Name) and t.id == "MESSAGE_KINDS" for t in node.targets):
            try:
                value = ast.literal_eval(node.value)
            except ValueError:
                return {}
            return {str(k): str(v) for k, v in value.items()} if isinstance(value, dict) else {}
    return {}


# ── the period ──────────────────────────────────────────────────────────────

_WEEK = re.compile(r"^(\d{4})-[Ww](\d{1,2})$")


class Period:
    """[start, end) in Beijing time: a week Monday 00:00 to the next Monday 00:00, or the ``days`` before ``end``."""

    def __init__(self, start: datetime, end: datetime, key: str, label: str, days: Optional[int] = None):
        self.start, self.end, self.key, self.label, self.days = start, end, key, label, days
        self.t0, self.t1 = start.timestamp(), end.timestamp()

    def has(self, ts) -> bool:
        """An epoch time (prm.db's) inside the period."""
        try:
            value = float(ts)
        except (TypeError, ValueError):
            return False
        return self.t0 <= value < self.t1

    def has_dt(self, moment: Optional[datetime]) -> bool:
        return moment is not None and self.start <= moment < self.end


def week_period(monday: datetime) -> Period:
    start = monday.astimezone(BJT).replace(hour=0, minute=0, second=0, microsecond=0)
    end = start + timedelta(days=7)
    year, week, _ = start.isocalendar()[:3]
    label = f"{start:%m-%d}～{(end - timedelta(days=1)):%m-%d}"
    return Period(start, end, f"{year}-W{week:02d}", label)


def period_of(now: datetime, week: Optional[str] = None, days: Optional[int] = None) -> Period:
    """The report's period: ``week`` (ISO, ``YYYY-Www``), the ``days`` ending ``now``, else the last full week (Monday to
    Sunday, Beijing time) before ``now``.  ConfigError for a week not written so or not begun."""
    now = now.astimezone(BJT)
    if week is not None:
        m = _WEEK.match(str(week).strip())
        if not m:
            raise ConfigError(f"--week 要写成 2026-W46 这样（ISO 周），不是「{str(week)[:20]}」")
        try:
            monday = datetime.fromisocalendar(int(m.group(1)), int(m.group(2)), 1)
        except ValueError:
            raise ConfigError(f"没有这一周：{week}") from None
        period = week_period(monday.replace(tzinfo=BJT))
        if period.start >= now:
            raise ConfigError(f"{week} 还没开始")
        if period.end > now:
            period.label += "（还没过完）"
        return period
    if days is not None:
        if not 1 <= int(days) <= 366:
            raise ConfigError("--days 要是 1 到 366")
        start = now - timedelta(days=int(days))
        return Period(start, now, f"{int(days)}d-{now:%Y-%m-%d-%H%M}", f"{start:%m-%d %H:%M}～{now:%m-%d %H:%M}",
                      days=int(days))
    this_monday = (now - timedelta(days=now.weekday())).replace(hour=0, minute=0, second=0, microsecond=0)
    return week_period(this_monday - timedelta(days=7))


def when(text) -> Optional[datetime]:
    """An ISO time of the invite tool's files (Beijing time when it has no zone); None when it is none."""
    if not text:
        return None
    raw = str(text).strip()
    if raw.endswith("Z"):
        raw = raw[:-1] + "+00:00"
    try:
        moment = datetime.fromisoformat(raw)
    except ValueError:
        return None
    return moment if moment.tzinfo else moment.replace(tzinfo=BJT)


# ── the config ──────────────────────────────────────────────────────────────

def _expand(path: str) -> str:
    return os.path.expanduser(os.path.expandvars(str(path)))


def default_relay_home() -> str:
    return os.environ.get("CLAUDE_RELAY_HOME") or str(Path.home() / ".claude-relay")


def load_config(path: str) -> dict:
    """The report's config (JSON, ``tools/report/config.example.json``; keys starting with ``_`` are notes)."""
    try:
        raw = json.loads(Path(_expand(path)).read_text(encoding="utf-8-sig"))
    except OSError as e:
        raise ConfigError(f"读不了配置文件：{e.strerror or e}") from None
    except ValueError as e:
        raise ConfigError(f"配置文件不是 JSON：{e}") from None
    if not isinstance(raw, dict):
        raise ConfigError("配置文件要是一个 JSON 对象")
    unknown = sorted(k for k in raw if not str(k).startswith("_") and k not in KEYS)
    if unknown:
        raise ConfigError(f"不认识的键：{'、'.join(unknown)}")
    cfg = dict(DEFAULTS)
    cfg.update({k: v for k, v in raw.items() if not str(k).startswith("_")})

    def text(key, default):
        value = cfg.get(key)
        if value is None:
            return default
        if not isinstance(value, str):
            raise ConfigError(f"{key} 要是一个路径（字符串）")
        return _expand(value.strip()) if value.strip() else ""

    cfg["relay_home"] = text("relay_home", "") or default_relay_home()
    home = cfg["relay_home"]
    cfg["bot_dir"] = text("bot_dir", "")
    wc = cfg.get("worker_config")
    cfg["worker_config"] = os.path.join(home, "config.json") if wc is None else text("worker_config", "")
    cfg["invite_home"] = text("invite_home", "") or os.path.join(home, "platform", "creator-invites")
    cfg["dest"] = text("dest", "") or os.path.join(home, "reports")
    for key, low, high in NUMBERS:
        value = cfg.get(key)
        if isinstance(value, bool) or not isinstance(value, int) or not low <= value <= high:
            raise ConfigError(f"{key} 要是 {low} 到 {high} 的整数")
    if cfg["followup_warn_days"] >= cfg["followup_return_days"]:
        raise ConfigError("followup_warn_days（该问一句）要比 followup_return_days（该退样）小")
    days = cfg.get("followup_window_days")
    if isinstance(days, bool) or not isinstance(days, int) or days not in FOLLOWUP_WINDOWS:
        raise ConfigError("followup_window_days（寄样后跟进读平台的近几天）要是 7 或 30")
    sections = cfg.get("sections")
    if sections in ("all", None):
        sections = list(SECTIONS)
    if not isinstance(sections, list) or not sections or not all(isinstance(s, str) for s in sections):
        raise ConfigError(f"sections 要是一个列表（{'、'.join(SECTIONS)} 里的几个），或者不写")
    bad = [s for s in sections if s not in SECTIONS]
    if bad:
        raise ConfigError(f"sections 里不认识：{'、'.join(bad)}（能写 {'、'.join(SECTIONS)}）")
    cfg["sections"] = [s for s in SECTIONS if s in sections]
    return cfg


# ── privacy ─────────────────────────────────────────────────────────────────

_CONTROL = re.compile(r"[\x00-\x1f\x7f-\x9f​-‏ -‮⁠-⁯﻿]")
_PHONE = re.compile(r"(?<![\dA-Za-z])(?:\+?86[-\s]?)?1[3-9]\d[-\s]?\d{4}[-\s]?\d{4}(?![\dA-Za-z])")
_LABELLED = re.compile(r"(微信号?|威信|薇信?|[vVwW][xX]|[vV]信|加[vV]|➕[vV]|[vV](?=[:：]))\s*[:：=]?\s*"
                       r"[A-Za-z][-_A-Za-z0-9]{5,19}(?![-_A-Za-z0-9])")
_DIGITS = re.compile(r"\d{6,}")


def tail(value) -> str:
    """A platform account by its last 4 characters at most (a short one by half of it)."""
    text = str(value or "").strip()
    if not text:
        return ""
    keep = 4 if len(text) > 6 else max(1, len(text) // 2)
    return "…" + text[-keep:]


@functools.lru_cache(maxsize=8)
def _ids_pattern(ids: frozenset):
    """One pattern for every known id (the longest first), not inside a longer ASCII word, any case."""
    values = sorted(ids, key=len, reverse=True)
    return re.compile(r"(?<![A-Za-z0-9_.-])(?:" + "|".join(re.escape(v) for v in values) + r")(?![A-Za-z0-9_.-])",
                      re.IGNORECASE) if values else None


def scrub(text, ids: Iterable[str] = ()) -> str:
    """Text that leaves this computer (a nickname, the message, the file): each known platform id (5 characters or more,
    not inside a longer ASCII word) by its last characters, phone numbers and labelled WeChat ids hidden, any run of 6
    digits or more hidden."""
    out = str(text or "")
    pattern = _ids_pattern(frozenset(str(i).strip() for i in ids if i and len(str(i).strip()) >= 5))
    if pattern is not None:
        out = pattern.sub(lambda m: tail(m.group(0)), out)
    out = _PHONE.sub("〈手机〉", out)
    out = _LABELLED.sub(lambda m: m.group(1) + "〈已隐去〉", out)
    return _DIGITS.sub("〈数字〉", out)


def clean_name(name, ids: Iterable[str] = (), limit: int = 24) -> str:
    """A creator's nickname for the report: one line, no control characters, ``scrub``-ed, at most ``limit`` characters,
    nothing that breaks a Markdown table."""
    text = " ".join(_CONTROL.sub(" ", str(name or "")).split())
    text = scrub(text, ids).replace("|", "｜").replace("`", "'")
    return (text[:limit] + "…") if len(text) > limit else (text or "（没有名字）")


# ── money and counts ────────────────────────────────────────────────────────

def yuan(fen: Optional[int], cents: bool = False) -> str:
    if fen is None:
        return "?"
    if cents:
        return f"¥{fen / 100:,.2f}"
    return f"¥{round(fen / 100):,}"


def pct(part: int, whole: int) -> str:
    return f"{100 * part / whole:.1f}%" if whole else "—"


def joined(pairs: Iterable[Tuple[str, int]], sep: str = "、") -> str:
    return sep.join(f"{k} {v}" for k, v in pairs if v)


# ── one section's result ────────────────────────────────────────────────────

class Section:
    """What one section says: ``lines`` the message's (variants, longest first: the message takes a shorter one when it
    is too long), ``md`` the file's, ``data`` the numbers (tests), or ``why`` when its source could not be read."""

    def __init__(self, name: str):
        self.name, self.title = name, TITLES[name]
        self.ok, self.why = True, ""
        self.lines: List[List[str]] = []          # one entry per message line: its variants
        self.md: List[str] = []
        self.data: dict = {}
        self.source = ""                          # where the numbers come from (the file says it)

    def unread(self, why: str) -> "Section":
        self.ok, self.why = False, str(why)
        return self

    def line(self, *variants: str) -> None:
        self.lines.append([v for v in variants if v])


def unread_line(title: str, why: str) -> str:
    why = " ".join(str(why).split())
    return f"{title}没读到：{why[:WHY_CHARS]}{'…' if len(why) > WHY_CHARS else ''}"


# ── the context: config, period, the database, the platforms ────────────────

class Ctx:
    def __init__(self, cfg: dict, period: Period, now: datetime, *, runner=None,
                 sleep: Callable[[float], None] = time.sleep):
        self.cfg, self.period, self.now = cfg, period, now
        self.runner, self.sleep = runner, sleep
        self._db: Optional[sqlite3.Connection] = None
        self._db_why = ""
        self._archive: Optional[sqlite3.Connection] = None
        self._archive_why = ""
        self._ours: Optional[dict] = None
        self.ids: set = set()                     # every platform id seen: hidden in whatever leaves this computer
        self._platforms_used = False
        self._sales: Dict[str, object] = {}       # platform -> sales_part's answer, or what it raised (read once)
        self._sales30: Dict[str, object] = {}     # ... its 近 30 天 (寄样后跟进 only, followup_window_days 30)
        self.followup_state: Optional[dict] = None   # what section_followup would keep (run_report writes it)

    # the bot's database, read only
    def db(self) -> sqlite3.Connection:
        if self._db is not None:
            return self._db
        if self._db_why:
            raise Unread(self._db_why)
        try:
            self._db = open_db(self.cfg.get("bot_dir") or "")
        except Unread as e:
            self._db_why = str(e)
            raise
        return self._db

    # the bot's message archive, read only (寄样后跟进's 借样: the studios' requests, the pictures back)
    def archive(self) -> sqlite3.Connection:
        if self._archive is not None:
            return self._archive
        if self._archive_why:
            raise Unread(self._archive_why)
        try:
            self._archive = open_archive(self.cfg.get("bot_dir") or "")
        except Unread as e:
            self._archive_why = str(e)
            raise
        return self._archive

    def close(self) -> None:
        for name in ("_db", "_archive"):
            conn = getattr(self, name)
            if conn is not None:
                try:
                    conn.close()
                except sqlite3.Error:
                    pass
                setattr(self, name, None)

    def rows(self, sql: str, args: tuple = ()) -> List[dict]:
        try:
            return [dict(r) for r in self.db().execute(sql, args).fetchall()]
        except sqlite3.OperationalError as e:
            missing = re.search(r"no such (table|column): (\S+)", str(e))
            if missing:
                raise Unread(f"数据库里没有 {missing.group(2)}（机器人太旧，或者不是它的 prm.db）") from None
            raise Unread(f"读数据库出错：{str(e)[:80]}") from None
        except sqlite3.DatabaseError as e:
            raise Unread(f"读数据库出错：{str(e)[:80]}") from None

    def has_table(self, name: str) -> bool:
        return bool(self.rows("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?", (name,)))

    # who is ours (prm.db)
    def ours(self) -> Optional[dict]:
        """``{"dy": {抖音号 lower: {deal ids}}, "dy_uid": {UID: …}, "xhs": {…}, "xhs_uid": {…}}`` of the registered creators
        (``our_ids``); None when the database cannot be read (who is ours is not known then)."""
        if self._ours is None:
            try:
                self._ours = our_ids(self)
            except Unread:
                self._ours = {}
        return self._ours or None

    # a platform's last 7 days, read once a run (the sales section and the follow-up both use it)
    def sales(self, platform: str) -> dict:
        """``sales_part(self, platform)``, run once: a second call gives the same answer, or raises again what the
        first one raised (``Unread`` or another error), so the platform CLI runs once a report."""
        return self._once(self._sales, platform, 7)

    # a platform's last 30 days, read once a run for the follow-up (the sales section stays on the 7 days)
    def sales30(self, platform: str) -> dict:
        """``sales_part(self, platform, days=30)``, run once as ``sales`` is."""
        return self._once(self._sales30, platform, 30)

    def _once(self, cache: Dict[str, object], platform: str, days: int) -> dict:
        if platform not in cache:
            try:
                cache[platform] = sales_part(self, platform, days)
            except Exception as e:
                cache[platform] = e
        known = cache[platform]
        if isinstance(known, Exception):
            raise known
        return known


def open_db(bot_dir: str) -> sqlite3.Connection:
    """``<bot_dir>/data/prm.db`` opened read only (URI ``mode=ro``, ``query_only``; the bot may write meanwhile: a read
    waits up to 15 s for its lock).  Unread when it is not there or not a database."""
    if not bot_dir:
        raise Unread("没配 bot_dir（webot.exe 所在的文件夹，旁边有 data）")
    path = Path(bot_dir) / "data" / "prm.db"
    if not path.is_file():
        raise Unread("bot_dir 的 data 里没有 prm.db")
    try:
        conn = sqlite3.connect(path.resolve().as_uri() + "?mode=ro", uri=True, timeout=15)
        conn.row_factory = sqlite3.Row
        conn.execute("PRAGMA query_only = ON")
        conn.execute("SELECT COUNT(*) FROM sqlite_master").fetchone()
    except sqlite3.Error as e:
        raise Unread(f"prm.db 打不开：{str(e)[:80]}") from None
    return conn


ARCHIVE = "messages.db"                    # <bot_dir>/data: the bot's message archive (src/db/schema.py ``messages``)


def open_archive(bot_dir: str) -> sqlite3.Connection:
    """``<bot_dir>/data/messages.db`` (the bot's message archive: every line the route stored, src/db/schema.py) opened
    read only the way ``open_db`` opens prm.db.  A WAL database with no ``-shm`` beside it (nobody has it open: the bot
    is not running) cannot be opened read only by an older SQLite (macOS's own Python 3.9: 3.43, "unable to open
    database file"): then it is opened as immutable (nothing writes it meanwhile).  Unread when it is not there or not
    a database."""
    if not bot_dir:
        raise Unread("没配 bot_dir")
    path = Path(bot_dir) / "data" / ARCHIVE

    def connect(query: str) -> sqlite3.Connection:
        conn = sqlite3.connect(path.resolve().as_uri() + query, uri=True, timeout=15)
        try:
            conn.row_factory = sqlite3.Row
            conn.execute("PRAGMA query_only = ON")
            conn.execute("SELECT COUNT(*) FROM sqlite_master").fetchone()
        except sqlite3.Error:
            conn.close()
            raise
        return conn
    if not path.is_file():
        raise Unread(f"bot_dir 的 data 里没有 {ARCHIVE}")
    try:
        return connect("?mode=ro")
    except sqlite3.OperationalError as e:
        why = e
        if not path.with_name(path.name + "-shm").exists():
            try:
                return connect("?mode=ro&immutable=1")
            except sqlite3.Error:
                pass
    except sqlite3.Error as e:
        why = e
    raise Unread(f"{ARCHIVE} 打不开：{str(why)[:80]}")


def _json(text, empty):
    try:
        value = json.loads(text or "")
    except (TypeError, ValueError):
        return empty
    return value if isinstance(value, type(empty)) else empty


def _float(text) -> Optional[float]:
    """A number prm_meta keeps as text (``str(value)``); None when it is none."""
    try:
        value = float(text)
    except (TypeError, ValueError):
        return None
    return value if value == value else None              # (not NaN)


def _platform_no(execution: dict) -> str:
    """Her 抖音号 / 小红书号 in a sample order's own CLI answer (``daren.platformNo`` of a step's raw JSON), as
    service._platform_no reads it."""
    for step in execution.get("steps") or []:
        raw = step.get("raw") if isinstance(step, dict) else None
        if not isinstance(raw, str) or "platformNo" not in raw:
            continue
        try:
            data = json.loads(raw)
        except ValueError:
            continue
        daren = data.get("daren") if isinstance(data, dict) and isinstance(data.get("daren"), dict) else {}
        if daren.get("platformNo"):
            return str(daren["platformNo"])
    return ""


def our_ids(ctx: Ctx) -> dict:
    """Who our registered creators are on the platforms, as prm.db knows it (what ``service.sample_creator_ids`` and
    ``_creator_ids`` read, and the hand-made orders and 百应 conversations tied to a creator):

    - verified (or already so) platform actions of hers: a sample order's ``creator_platform`` (dy / xhs) with its
      ``creator_account`` / ``creator_uid`` (the action's and the execution's ``created``) and 聚水潭's ``platformNo``;
      a 专属佣金 / 专属链接's ``creator_platform_id`` (抖音 UID); a 定向计划's (小红书号) and its plan's buyer ``userId``;
    - ``creator_links`` (her 抖音号 an operator confirmed; a 百应 conversation id is no platform UID: left out);
    - ``hand_samples`` whose waybill went into her deal; ``buyin_threads`` tied to her (their 抖音号).

    Accounts compare without case; each maps to the deals of the creator."""
    deal_of: Dict[int, int] = {}
    for r in ctx.rows("SELECT party_id, MIN(id) AS deal_id FROM deals GROUP BY party_id"):
        deal_of[int(r["party_id"])] = int(r["deal_id"])
    out: Dict[str, Dict[str, set]] = {"dy": {}, "dy_uid": {}, "xhs": {}, "xhs_uid": {}}

    def add(kind: str, value, party) -> None:
        value = str(value or "").strip()
        if not value or party is None or int(party) not in deal_of:
            return
        key = value.lower() if kind in ("dy", "xhs") else value
        out[kind].setdefault(key, set()).add(deal_of[int(party)])
        ctx.ids.add(value)

    marks = ", ".join("?" * len(ID_TOOLS))
    for r in ctx.rows(f"SELECT party_id, tool, platform FROM action_packets WHERE tool IN ({marks})", ID_TOOLS):
        data = _json(r["platform"], {})
        action = data.get("action") if isinstance(data.get("action"), dict) else {}
        execution = data.get("execution") if isinstance(data.get("execution"), dict) else {}
        if execution.get("outcome") not in DONE_OUTCOMES:
            continue
        created = execution.get("created") if isinstance(execution.get("created"), dict) else {}
        party = r["party_id"]
        if r["tool"] == SAMPLE_TOOL:
            platform = action.get("creator_platform")
            if platform not in ("dy", "xhs"):
                continue
            for value in (created.get("creator_account"), action.get("creator_account"), _platform_no(execution)):
                add(platform, value, party)
            for value in (created.get("creator_uid"), action.get("creator_uid")):
                add(platform + "_uid", value, party)
        elif r["tool"] == "xhs.direct_plan":
            add("xhs", action.get("creator_platform_id"), party)
            preview = data.get("preview") if isinstance(data.get("preview"), dict) else {}
            run = preview.get("run") if isinstance(preview.get("run"), dict) else {}
            add("xhs_uid", run.get("buyer_id"), party)
        else:                                               # dy.designated_commission / dy.channel_goods: her UID
            add("dy_uid", action.get("creator_platform_id"), party)
    if ctx.has_table("creator_links"):
        for r in ctx.rows("SELECT party_id, platform, account, uid, uid_source FROM creator_links"):
            platform = r["platform"] if r["platform"] in ("dy", "xhs") else "dy"
            add(platform, r["account"], r["party_id"])
            if r["uid"] and r["uid_source"] != "buyin_im":
                add(platform + "_uid", r["uid"], r["party_id"])
    if ctx.has_table("hand_samples"):
        for r in ctx.rows("SELECT party_id, platform, account FROM hand_samples WHERE party_id IS NOT NULL"):
            platform = HAND_PLATFORMS.get(str(r["platform"] or "").upper())
            if platform:
                add(platform, r["account"], r["party_id"])
    if ctx.has_table("buyin_threads"):
        for r in ctx.rows("SELECT party_id, aweme_id FROM buyin_threads WHERE party_id IS NOT NULL"):
            add("dy", r["aweme_id"], r["party_id"])
    return out


# ── 1 邀约卡 (the invite tool's ledger) ──────────────────────────────────────

def read_jsonl(path: Path) -> Tuple[List[dict], int]:
    """A JSON-lines file's objects and how many lines were not one (a line cut by a crash)."""
    try:
        text = path.read_text(encoding="utf-8-sig")
    except OSError as e:
        raise Unread(f"{path.name} 读不了：{e.strerror or e}") from None
    out, bad = [], 0
    for line in text.splitlines():
        if not line.strip():
            continue
        try:
            rec = json.loads(line)
        except ValueError:
            bad += 1
            continue
        if isinstance(rec, dict):
            out.append(rec)
        else:
            bad += 1
    return out, bad


def bjt_minute(moment: Optional[datetime]) -> str:
    """``MM-DD HH:MM`` in Beijing time ("" for none)."""
    return moment.astimezone(BJT).strftime("%m-%d %H:%M") if moment is not None else ""


def age_words(seconds: float) -> str:
    """How long, in hours (under two days) or days."""
    hours = int(seconds // 3600)
    return f"{hours} 小时" if hours < 48 else f"{hours // 24} 天"


def last_follow_run(home: Path, state) -> Optional[datetime]:
    """When ``invite.py follow`` last ran, as its own files say it: the newest ``at`` of follow.log's last lines (one
    line a run, a round skipped outside its hours or while cards go out too) and follow-state.json's ``checked_at``
    (written by every round inside the hours, one that could not check too).  Never the files' modification times: a
    ledger copied from another computer has new or old ones whatever ran (2026-11-20: no round for 22 hours, and
    nothing said so).  None when neither tells."""
    times = []
    if isinstance(state, dict):
        times.append(when(state.get("checked_at")))
    try:
        with open(home / FOLLOW_RUNS, "rb") as f:
            f.seek(0, os.SEEK_END)
            f.seek(max(0, f.tell() - FOLLOW_TAIL_BYTES))
            tail = f.read().decode("utf-8", "replace")
    except OSError:
        tail = ""
    for line in tail.splitlines():
        try:
            rec = json.loads(line)
        except ValueError:
            continue                                      # (the first line of the tail may be cut)
        if isinstance(rec, dict):
            times.append(when(rec.get("at")))
    times = [t for t in times if t is not None]
    return max(times) if times else None


def plan_levels(home: Path) -> Dict[str, int]:
    """抖音号 → 带货等级 from the plan files (``plans/plan-*.json``: each creator's ``level``, the newest plan last)."""
    levels: Dict[str, int] = {}
    folder = home / "plans"
    for path in sorted(folder.glob("plan-*.json")) if folder.is_dir() else []:
        try:
            plan = json.loads(path.read_text(encoding="utf-8-sig"))
        except (OSError, ValueError):
            continue
        if not isinstance(plan, dict):
            continue
        for key in ("creators", "spare"):
            for c in plan.get(key) or []:
                if not isinstance(c, dict) or not c.get("aweme_id"):
                    continue
                try:
                    levels[str(c["aweme_id"])] = int(c.get("level"))
                except (TypeError, ValueError):
                    continue
    return levels


def section_invites(ctx: Ctx) -> Section:
    s = Section("invites")
    inv = invite_module()
    home = Path(ctx.cfg["invite_home"])
    path = home / "invites.jsonl"
    if not path.exists():
        raise Unread("没有邀约台账 invites.jsonl（invite_home）")
    records, bad = read_jsonl(path)
    confirmed, not_delivered = tuple(inv.CONFIRMED_OUTCOMES), inv.NOT_DELIVERED
    attempts: Dict[str, dict] = {}
    for rec in records:
        if rec.get("event") == "attempt" and rec.get("attempt"):
            attempts[rec["attempt"]] = {"aweme": str(rec.get("aweme_id") or ""), "at": when(rec.get("at")),
                                        "category": rec.get("category"), "sent": None, "outcome": None}
        elif rec.get("event") == "result" and rec.get("attempt") in attempts:
            attempts[rec["attempt"]].update(sent=rec.get("sent"), outcome=rec.get("outcome"))   # (the last one counts)
    p = ctx.period
    week = [a for a in attempts.values() if p.has_dt(a["at"])]
    w = {"sent": sum(1 for a in week if a["sent"] is not False),
         "verified": sum(1 for a in week if a["outcome"] in confirmed),
         "not_delivered": sum(1 for a in week if a["outcome"] == not_delivered),
         "unknown": sum(1 for a in week if a["sent"] is None)}
    upto = [a for a in attempts.values() if a["at"] is not None and a["at"] < p.end]
    cards = [a for a in upto if a["sent"] is not False]
    creators: Dict[str, dict] = {}
    for a in sorted(cards, key=lambda a: a["at"]):
        creators.setdefault(a["aweme"], a)
    ctx.ids.update(a["aweme"] for a in attempts.values())

    # 回复 (4 已建联) / 拒绝 (3) and when: follow.jsonl's changes, follow-state.json's state for what the log does not have
    first: Dict[str, Dict[int, Optional[datetime]]] = {}
    notes = []
    log_path, state_path = home / inv.FOLLOW_LOG, home / inv.FOLLOW_STATE
    follow_read = False
    state = {}
    if log_path.is_file():
        changes, _ = read_jsonl(log_path)
        follow_read = True
        for c in changes:
            aweme, to, at = str(c.get("aweme_id") or ""), c.get("to"), when(c.get("at"))
            if aweme and isinstance(to, int):
                known = first.setdefault(aweme, {})
                if to not in known or (at is not None and (known[to] is None or at < known[to])):
                    known[to] = at
    if state_path.is_file():
        try:
            state = json.loads(state_path.read_text(encoding="utf-8-sig"))
        except (OSError, ValueError) as e:
            state = {}
            notes.append(f"follow-state.json 读不了（{type(e).__name__}）")
        follow_read = follow_read or bool(state)
        entries = state.get("creators") if isinstance(state, dict) and isinstance(state.get("creators"), dict) else {}
        for aweme, entry in entries.items():
            status = entry.get("status") if isinstance(entry, dict) else None
            # (a reply or a refusal the log does not have; 1 / 2 are no answer: the card is still there or waits)
            if status in (3, 4) and status not in first.get(aweme, {}):
                first.setdefault(aweme, {})[status] = when(entry.get("changed_at")) or when(entry.get("checked_at"))
        problem = state.get("problem") if isinstance(state, dict) else None
        if isinstance(problem, dict) and problem.get("why"):
            at = bjt_minute(when(problem.get("at")))
            notes.append(f"follow 最近一次查不了{f'（{at}）' if at else ''}：{str(problem['why'])[:80]}")
    if not follow_read:
        notes.append("没有 follow 的记录（follow.jsonl、follow-state.json）：回复和拒绝没读到")
    # How fresh the replies are: a follow that stopped running (the PC's scheduler, a ledger copied from another
    # computer) leaves this week's replies short, and only its own files tell when it last ran.
    ran = last_follow_run(home, state) if follow_read else None
    stale = ran is not None and (ctx.now - ran).total_seconds() > FOLLOW_STALE_SEC
    stale_md = stale_short = ""
    if stale:
        age = age_words((ctx.now - ran).total_seconds())
        stale_md = f"follow 从 {bjt_minute(ran)} 起没跑过（{age}）：回复和拒绝只记到那时候，这一周的回复数会偏少"
        stale_short = f"（follow {age}没跑）"

    def happened(status: int, inside: bool) -> set:
        out = set()
        for aweme, known in first.items():
            if status not in known:
                continue
            at = known[status]
            if (p.has_dt(at) if inside else (at is None or at < p.end)):
                out.add(aweme)
        return out

    replies_week, refusals_week = happened(4, True), happened(3, True)
    others_week = sum(1 for known in first.values() for st, at in known.items() if st not in (1, 2, 3, 4) and p.has_dt(at))
    replied, refused = happened(4, False) & set(creators), happened(3, False) & set(creators)
    s.data = {"week": {**w, "replies": len(replies_week), "refusals": len(refusals_week), "other_changes": others_week},
              "total": {"cards": len(cards), "creators": len(creators), "replies": len(replied),
                        "refusals": len(refused)}}
    rate = pct(len(replied), len(creators))
    s.data["total"]["rate"] = rate
    s.data["follow"] = {"last_run": ran.astimezone(BJT).isoformat(timespec="seconds") if ran is not None else None,
                        "stale": stale}

    # by 带货等级 (the plans) and by 类 (the attempt's category)
    levels = plan_levels(home)
    by_level: Dict[str, List[int]] = {}
    by_cat: Dict[str, List[int]] = {}
    names = getattr(inv, "CATEGORY_NAMES", {})
    for aweme, a in creators.items():
        lv = levels.get(aweme)
        key = f"LV{lv}" if lv is not None else "不知道等级"
        cat = names.get(a.get("category"), "不知道哪一类")
        for table, k in ((by_level, key), (by_cat, cat)):
            row = table.setdefault(k, [0, 0, 0])
            row[0] += 1
            row[1] += aweme in replied
            row[2] += aweme in refused
    s.data["levels"] = {k: tuple(v) for k, v in by_level.items()}
    s.data["categories"] = {k: tuple(v) for k, v in by_cat.items()}

    s.source = ("邀约台账 invites.jsonl：attempt 的时间在这一周的卡（result 取最后一行）；follow.jsonl / follow-state.json："
                "按钮变成 4「已建联」算回复、3「已拒绝」算拒绝，时间在这一周的算这一周；累计到这一周结束为止，回复率 = 回复的人 ÷ 发出过卡的人；"
                "等级来自 plans/plan-*.json 里每位的 level；follow 最后一次跑是 follow.log 最后几行和 follow-state.json 的 "
                f"checked_at 里最新的时间（不看文件的修改时间），离生成超过 {FOLLOW_STALE_SEC // 3600} 小时就写出来")
    week_text = (f"发出 {w['sent']} 张（核实到了 {w['verified']}、没送到 {w['not_delivered']}、不知道 {w['unknown']}）"
                 if w["sent"] or w["not_delivered"] else "这一周没发卡")
    answers = f"回复 {len(replies_week)}、拒绝 {len(refusals_week)}{stale_short}" if follow_read else "回复没读到"
    total = f"累计 {len(cards)} 张 / {len(creators)} 位，回复 {len(replied)} 位（{rate}）" if follow_read else \
        f"累计 {len(cards)} 张 / {len(creators)} 位"
    s.line(f"邀约卡：{week_text}；{answers}；{total}",
           f"邀约卡：发出 {w['sent']} 张；{answers}；累计回复率 {rate if follow_read else '—'}")
    md = [f"- 这一周发出 **{w['sent']}** 张（核实到了 {w['verified']}、不知道发出去没有 {w['unknown']}）；"
          f"没送到 {w['not_delivered']} 张（平台收下了请求、她的按钮还是「邀约带货」）",
          f"- 这一周达人回复 **{len(replies_week)}** 位、拒绝 {len(refusals_week)} 位"
          + (f"、别的状态变化 {others_week} 次" if others_week else "") if follow_read else "- 回复和拒绝：没读到",
          f"- 累计到这一周结束：发出 {len(cards)} 张、{len(creators)} 位达人；回复 {len(replied)} 位（**{rate}**）、"
          f"拒绝 {len(refused)} 位（{pct(len(refused), len(creators))}）"]
    if stale_md:
        md.insert(2, f"- **{stale_md}**")
    if bad:
        md.append(f"- 台账里有 {bad} 行读不懂（多半是一行写到一半），没算")
    md += [f"- {n}" for n in notes]
    for title, table in (("按带货等级（清单里的 level）", by_level), ("按类（发卡时的分类）", by_cat)):
        if table and (len(table) > 1 or "不知道" not in next(iter(table))):
            md += ["", f"{title}：", "", "| | 发过卡 | 回复 | 回复率 | 拒绝 |", "|---|---:|---:|---:|---:|"]
            for k in sorted(table, key=lambda x: (x.startswith("不知道"), x)):
                n, rep, ref = table[k]
                md.append(f"| {k} | {n} | {rep} | {pct(rep, n)} | {ref} |")
    if not levels:
        md.append("- 没读到清单文件（plans/plan-*.json）：不按等级分")
    s.md = md
    return s


# ── 2 加微信 (prm.db friend_adds) ────────────────────────────────────────────

def section_friends(ctx: Ctx) -> Section:
    s = Section("friends")
    rows = ctx.rows("SELECT state, source, reason, candidate, created_at, requested_at, linked_at FROM friend_adds")
    p = ctx.period
    made = [r for r in rows if p.has(r["created_at"])]
    requested = [r for r in rows if p.has(r["requested_at"])]
    linked = [r for r in rows if r["state"] == "linked" and p.has(r["linked_at"])]
    auto = sum(1 for r in linked if r["reason"] == FRIEND_AUTO_REASON)
    now_states = Counter(r["state"] for r in rows if r["state"] in FRIEND_OPEN)
    accepted = sum(1 for r in rows if r["state"] in FRIEND_OPEN and _json(r["candidate"], {}))
    attempts = ctx.rows("SELECT reason FROM friend_add_attempts WHERE at >= ? AND at < ?", (p.t0, p.t1)) \
        if ctx.has_table("friend_add_attempts") else []
    tries = Counter(str(a["reason"] or "") for a in attempts)
    sources = Counter(r["source"] for r in made)
    s.data = {"made": len(made), "requested": len(requested), "linked": len(linked), "auto_linked": auto,
              "waiting_accept": now_states.get("requested", 0), "waiting_her": now_states.get("waiting", 0),
              "blocked": now_states.get("blocked", 0), "accepted_unlinked": accepted, "tries": sum(tries.values()),
              "risk": tries.get("risk", 0)}
    s.source = ("prm.db 的 friend_adds：created_at（新记录）、requested_at（发出好友申请）、linked_at（登记并关联）在这一周；"
                "「现在」是读的这一刻的 state；friend_add_attempts 是这一周每次加好友的结果")
    blocked = now_states.get("blocked", 0)
    now_text = joined((("等她通过", now_states.get("requested", 0)), ("等她加我们", now_states.get("waiting", 0)),
                       ("通过了没关联", accepted), ("被微信限制", blocked)))
    s.line(f"加微信：新记录 {len(made)}、发申请 {len(requested)}、关联 {len(linked)}"
           + (f"；现在 {now_text}" if now_text else ""),
           f"加微信：新 {len(made)}、申请 {len(requested)}、关联 {len(linked)}")
    md = [f"- 这一周新记录 **{len(made)}** 条" + (f"（{joined((FRIEND_SOURCES.get(k, k or '其他'), v) for k, v in sources.items())}）"
                                               if sources else ""),
          f"- 这一周发出好友申请 **{len(requested)}** 条；加好友 {sum(tries.values())} 次"
          + (f"（{joined((REASON_WORDS.get(k, k or '还没结束'), v) for k, v in tries.most_common())}）" if tries else ""),
          f"- 这一周登记并关联 **{len(linked)}** 位" + (f"（其中机器人自己关联的 {auto} 位）" if auto else ""),
          "- 现在：" + (joined((FRIEND_STATES.get(k, k), v) for k, v in sorted(now_states.items())) or "没有没结束的记录")
          + (f"；其中 {accepted} 位已经通过、有候选、还没关联" if accepted else "")]
    if tries.get("risk"):
        md.append(f"- 这一周微信提示「操作过于频繁」{tries['risk']} 次：加好友暂停过")
    s.md = md
    return s


REASON_WORDS = {"ok": "发出申请", "not_found": "搜不到", "already_friend": "已经是好友", "risk": "风控", "restart": "机器人停了",
                "not_sent": "可能没发出", "no_dialog": "没出申请窗口", "error": "出错"}


# ── 3 合作单 (prm.db deals) ──────────────────────────────────────────────────

def section_deals(ctx: Ctx) -> Section:
    s = Section("deals")
    try:
        store = store_module()
        stages, modes = dict(store.STAGES), dict(store.MODES)
    except Unread:
        stages, modes = {}, {}
    rows = ctx.rows("SELECT d.id, d.stage, d.mode, d.mode_until, d.created_at, p.active FROM deals d "
                    "LEFT JOIN parties p ON p.id = d.party_id")
    p = ctx.period
    new = sorted(int(r["id"]) for r in rows if p.has(r["created_at"]))
    top = max((int(r["id"]) for r in rows), default=0)
    live = [r for r in rows if r["active"]]
    stopped = len(rows) - len(live)
    order = list(stages) or sorted({r["stage"] for r in live})
    counts = Counter(r["stage"] for r in live)
    now_ts = ctx.now.timestamp()
    human = sum(1 for r in live if r["mode"] == "human" and r["mode_until"] and float(r["mode_until"]) > now_ts)
    paused = sum(1 for r in live if r["mode"] == "paused")
    moves = Counter()
    for e in ctx.rows("SELECT detail FROM deal_events WHERE kind = 'stage' AND at >= ? AND at < ?", (p.t0, p.t1)):
        to = _json(e["detail"], {}).get("to")
        if to:
            moves[to] += 1
    ordered = [(stages.get(k, k), counts[k]) for k in order if counts.get(k)] + \
              [(stages.get(k, k), v) for k, v in counts.items() if k not in order and v]
    s.data = {"new": len(new), "max": top, "stages": dict(counts), "stopped": stopped, "human": human, "paused": paused,
              "moves": dict(moves)}
    s.source = ("prm.db 的 deals：created_at 在这一周的是新合作单；阶段是读的这一刻的（只算在用的达人，停用的另数）；"
                "deal_events 里这一周的「stage」变化是这一周进到哪一步")
    stage_text = joined(ordered)
    s.line(f"合作单：新 {len(new)} 张（到 #{top}）；现在 {stage_text or '没有'}" + (f"（停用 {stopped}）" if stopped else ""),
           f"合作单：新 {len(new)} 张（到 #{top}）；现在 {joined(ordered[:4]) or '没有'}{'…' if len(ordered) > 4 else ''}",
           f"合作单：新 {len(new)} 张（到 #{top}）")
    md = [f"- 这一周新开 **{len(new)}** 张" + (f"（#{new[0]}–#{new[-1]}）" if new else "") + f"；最大的编号 #{top}",
          "", "| 阶段（现在） | 张数 |", "|---|---:|"]
    md += [f"| {k} | {v} |" for k, v in ordered] or ["| （没有） | 0 |"]
    md.append("")
    if stopped:
        md.append(f"- 另有 {stopped} 张是停用的达人的，没算进上面")
    if human or paused:
        md.append(f"- 现在{modes.get('human', '人工接管')} {human} 张、{modes.get('paused', '暂停')} {paused} 张")
    if moves:
        md.append("- 这一周进到：" + joined((stages.get(k, k), v) for k, v in moves.most_common()))
    s.md = md
    return s


# ── 4 寄样 (prm.db action_packets, sample_orders, hand_samples) ──────────────

def _done_at(packet: dict, execution: dict) -> float:
    for value in (execution.get("finished_at"), packet.get("decided_at"), packet.get("created_at")):
        if isinstance(value, (int, float)):
            return float(value)
    return 0.0


def verified_actions(ctx: Ctx, tools: Tuple[str, ...]) -> List[dict]:
    """The platform actions of ``tools`` whose execution was verified (or already so: ``DONE_OUTCOMES``), the way the
    sample section counts sample and return orders: each ``{"id", "party", "tool", "action", "created", "at"}`` (``at``:
    ``_done_at``; the action and the execution's ``created`` are {} when they are none)."""
    marks = ", ".join("?" * len(tools))
    out = []
    for r in ctx.rows(f"SELECT id, party_id, tool, status, platform, created_at, decided_at FROM action_packets "
                      f"WHERE tool IN ({marks})", tuple(tools)):
        data = _json(r["platform"], {})
        execution = data.get("execution") if isinstance(data.get("execution"), dict) else {}
        if execution.get("outcome") not in DONE_OUTCOMES:
            continue
        out.append({"id": r["id"], "party": r["party_id"], "tool": r["tool"],
                    "action": data.get("action") if isinstance(data.get("action"), dict) else {},
                    "created": execution.get("created") if isinstance(execution.get("created"), dict) else {},
                    "at": _done_at(r, execution)})
    return out


def section_samples(ctx: Ctx) -> Section:
    s = Section("samples")
    p = ctx.period
    made: Dict[str, str] = {}
    returns, return_states = 0, Counter()
    bot_ever = False                                      # (the bot made one itself, whenever)
    for v in verified_actions(ctx, (SAMPLE_TOOL, RETURN_TOOL)):
        bot_ever = bot_ever or v["tool"] == SAMPLE_TOOL
        if not p.has(v["at"]):
            continue
        created = v["created"]
        if v["tool"] == SAMPLE_TOOL:                     # (verified: the order is there, whether the reply went or not)
            made[str(created.get("sample_order_no") or f"packet-{v['id']}")] = v["action"].get("creator_platform") or "?"
        else:
            numbers = [n for n in str(created.get("return_order_no") or "").split("、") if n.strip()]
            returns += len(numbers) or 1
            return_states[str(created.get("return_status") or "")] += 1
    orders = ctx.rows("SELECT order_no, made_at, status, sent_at, signed_at, done, applied FROM sample_orders") \
        if ctx.has_table("sample_orders") else []
    sent = [o for o in orders if p.has(o["sent_at"])]
    signed = [o for o in orders if p.has(o["signed_at"])]
    dead = Counter()
    for o in orders:
        if p.has(o["made_at"]) or o["order_no"] in made:
            mark = str(_json(o["applied"], {}).get("dead") or "")
            if mark:
                dead["删除" if mark.startswith("DELETED") else "驳回"] += 1
    on_way = sum(1 for o in orders if o["sent_at"] and not o["signed_at"] and not o["done"])
    hands = ctx.rows("SELECT applied_at, sent_at, state FROM hand_samples") if ctx.has_table("hand_samples") else []
    hand_made = sum(1 for h in hands if p.has(h["applied_at"]))
    hand_sent = sum(1 for h in hands if p.has(h["sent_at"]))
    by_platform = Counter(made.values())
    # Is the bot's 聚水潭 sync running?  Hand-made orders are only ever read by it; its last round is kept in prm_meta.
    synced_at = _float(next((r["value"] for r in ctx.rows("SELECT value FROM prm_meta WHERE key = ?", (SAMPLE_SYNC_AT,))),
                            None)) if ctx.has_table("prm_meta") else None
    sync_runs = bool(hands) or (synced_at is not None and ctx.now.timestamp() - synced_at <= SYNC_RECENT_SEC)
    orders_split = (("（都是手动建的）" if not made else f"（机器人建 {len(made)}、手动建 {hand_made}）") if hand_made else "")
    s.data = {"made": len(made), "made_by_platform": dict(by_platform), "sent": len(sent), "signed": len(signed),
              "dead": dict(dead), "on_way": on_way, "hand_made": hand_made, "hand_sent": hand_sent, "returns": returns,
              "orders": len(made) + hand_made, "orders_split": orders_split, "sync_runs": sync_runs}
    s.source = ("prm.db：这一周的寄样单 = 机器人建的 + 手动建的。机器人建的 = 聚水潭寄样单草稿批准执行、核验成功"
                "（action_packets 的 jst.sample_order，执行结束在这一周）；手动建的单是 hand_samples（机器人的聚水潭同步读到的、"
                "这个子账号自己在聚水潭建的，申请时间在这一周）；机器人建的单寄出、签收来自同一个同步（sample_orders 的 sent_at / "
                "signed_at，要开着 PRM_SAMPLE_SYNC_MIN），手动建的单只知道寄出（hand_samples 的 sent_at）；退样单是核验成功的 "
                "jst.return_order")
    plat = joined((PLATFORM_NAMES.get(k, k), v) for k, v in by_platform.items())
    if hand_made and made:
        split = (f"（机器人建 {len(made)}：{plat}；手动建 {hand_made}）" if len(by_platform) > 1
                 else f"（机器人建 {len(made)}、手动建 {hand_made}）")
    else:
        split = orders_split or (f"（{plat}）" if len(by_platform) > 1 else "")
    total = len(made) + hand_made
    sent_all = len(sent) + hand_sent
    tail_text = f"；退样 {returns}" if returns else ""
    s.line(f"寄样：寄样单 {total}{split}、寄出 {sent_all}、签收 {len(signed)}{tail_text}；在路上 {on_way}",
           f"寄样：寄样单 {total}、寄出 {sent_all}、签收 {len(signed)}")
    md = [f"- 这一周的寄样单 **{total}** 张：机器人建的 {len(made)} 张" + (f"（{plat}）" if plat else "")
          + f"、手动建的 {hand_made} 张",
          f"- 这一周寄出 **{sent_all}** 张（机器人建的 {len(sent)}、手动建的 {hand_sent}）、签收 **{len(signed)}** 张"
          f"（签收只知道机器人建的单）；机器人建的单现在在路上 {on_way} 张"]
    if not orders:                                        # (the sync blamed only with no sign of it running)
        md.append("- 机器人自己还没建过寄样单（sample_orders 里一张都没有）；下面手动建的单是机器人的聚水潭同步读到的"
                  if sync_runs and not bot_ever else
                  "- sample_orders 里一张都没有：聚水潭同步在跑，但机器人建过的单一张都没进它的单子（太旧的、合作单清理过的不进）"
                  if sync_runs else
                  "- sample_orders 里一张都没有：寄出、签收要开着机器人的聚水潭同步（PRM_SAMPLE_SYNC_MIN）才有")
    md.append(f"- 这一周手动建的单 {hand_made} 张、寄出 {hand_sent} 张")
    if dead:
        md.append("- 这一周建的单里被" + joined(dead.items()) + "（聚水潭）")
    if returns:
        md.append(f"- 这一周建了退样单 {returns} 张" + (f"（{joined((k or '状态没读到', v) for k, v in return_states.items())}）"
                                                    if return_states else ""))
    s.md = md
    return s


# ── 寄样后跟进 (after 4 寄样: who holds our samples, since when, has she sold since; a state file) ──
#
# The boss, 2026-11-24: creators who got samples are followed up; one who has not sold for us
# ``followup_return_days`` after the samples were signed for sends them back.  Nothing goes to a creator: the
# operators see who is due (the file's table, one line of the message).

FOLLOWUP_STATE = "followup-state.json"     # in ``dest``: the sales windows read and who sold in which (no name, no id)
FOLLOWUP_KIND, FOLLOWUP_VERSION = "webot-weekly-followup", 1
FOLLOWUP_KEEP_DAYS = 120                   # windows that ended longer ago than this are dropped from the state file
FOLLOWUP_ESTIMATE_DAYS = 3                 # no signed time: shipped + this many days (the row says it is an estimate)
FOLLOWUP_SLACK_DAYS = 1                    # the platforms' 近7天 / 近30天 end yesterday, or a day earlier: not needed
FOLLOWUP_WINDOW_MAX_DAYS = 31              # a window longer than this is no 近7天 / 近30天 (not kept)
NAMES_IN_MESSAGE = 3                       # names of one state in the message, then 「等 N 位」
RETURN_DUE, ASK, UNKNOWN, NORMAL, SOLD, RETURNED = "该退样", "该问一句", "不知道", "正常", "已出单", "已退样"
FOLLOWUP_STATES = (RETURN_DUE, ASK, UNKNOWN, NORMAL, SOLD, RETURNED)   # the table's order
OTHER_PLATFORMS = {"KS": "快手", "WXSPH": "视频号"}                       # service.HAND_PLATFORM_LABELS: no sales read
ID_WORDS = {"dy": "抖音号 / UID", "xhs": "小红书号 / 买手 ID"}
_STATE_KEY = re.compile(r"^(dy|dy_uid|xhs|xhs_uid):[0-9a-f]{24}$")
DAY = timedelta(days=1)


def bjt_date(ts) -> date:
    return datetime.fromtimestamp(float(ts), BJT).date()


def _day(text) -> Optional[date]:
    """A day the platforms write (``2026-11-09``, or ``20261109``); None when it is none."""
    raw = str(text or "").strip()
    if re.fullmatch(r"\d{8}", raw):
        raw = f"{raw[:4]}-{raw[4:6]}-{raw[6:]}"
    if not re.fullmatch(r"\d{4}-\d{2}-\d{2}", raw[:10]):
        return None
    try:
        return date.fromisoformat(raw[:10])
    except ValueError:
        return None


def _window(pair) -> Optional[Tuple[date, date]]:
    """A window ``(begin, end)`` (both days in it) from a platform's answer or the state file; None when it is not one."""
    if not isinstance(pair, (list, tuple)) or len(pair) != 2:
        return None
    begin, end = _day(pair[0]), _day(pair[1])
    if begin is None or end is None or end < begin or (end - begin).days > FOLLOWUP_WINDOW_MAX_DAYS:
        return None
    return begin, end


def mmdd(day: date) -> str:
    return f"{day:%m-%d}"


def span(begin: date, end: date) -> str:
    return mmdd(begin) if begin == end else f"{mmdd(begin)}～{mmdd(end)}"


def followup_key(kind: str, value: str) -> str:
    """A creator's key in the state file: the kind of id the report matches her by (``our_ids``: dy, dy_uid, xhs,
    xhs_uid) and a hash of the id (never the 抖音号 / 小红书号 / UID itself)."""
    digest = hashlib.sha256(f"webot-followup\n{kind}\n{value}".encode("utf-8")).hexdigest()
    return f"{kind}:{digest[:24]}"


def load_followup_state(path: Path) -> Tuple[Dict[str, set], Dict[str, set], str]:
    """The state file: ``(read, sold, why)``: the windows read whole per platform, the windows each creator key had
    orders of ours in, and why the file was not used ("" when it was, or is not there yet).  Unreadable, not JSON, or
    of another shape: empty (it is written anew); a window or key not of its shape is left out."""
    empty: Tuple[Dict[str, set], Dict[str, set]] = ({}, {})
    try:
        data = path.read_bytes()
    except FileNotFoundError:
        return (*empty, "")
    except OSError as e:
        return (*empty, f"读不了（{e.strerror or type(e).__name__}）")
    try:
        raw = json.loads(data.decode("utf-8-sig"))
    except ValueError:                                    # (UnicodeDecodeError too)
        return (*empty, "不是 JSON")
    if (not isinstance(raw, dict) or raw.get("kind") != FOLLOWUP_KIND or raw.get("version") != FOLLOWUP_VERSION
            or not isinstance(raw.get("read"), dict) or not isinstance(raw.get("sold"), dict)):
        return (*empty, "不是周报写的样子")
    read = {p: {w for w in map(_window, v) if w} for p, v in raw["read"].items()
            if p in PLATFORM_NAMES and isinstance(v, list)}
    sold = {k: {w for w in map(_window, v) if w} for k, v in raw["sold"].items()
            if isinstance(k, str) and _STATE_KEY.match(k) and isinstance(v, list)}
    return read, sold, ""


def dump_followup_state(read: Dict[str, set], sold: Dict[str, set]) -> dict:
    def windows(ws) -> list:
        return [[a.isoformat(), b.isoformat()] for a, b in sorted(ws)]
    return {"kind": FOLLOWUP_KIND, "version": FOLLOWUP_VERSION,
            "read": {p: windows(ws) for p, ws in sorted(read.items()) if ws},
            "sold": {k: windows(ws) for k, ws in sorted(sold.items()) if ws}}


def row_sold(r: dict) -> bool:
    """Did one sales row (``dy_rows`` / ``xhs_rows``) have orders?  Any figure it gives above 0; a row on the list with
    no figure it can read (an amount written as text, 「1.2万」) is a sale; every figure 0: none."""
    figures = [v for v in (r.get("orders"), r.get("gmv")) if v is not None]
    return any(v > 0 for v in figures) if figures else True


def row_keys(ours: dict, platform: str, r: dict) -> List[Tuple[str, str]]:
    """The ids of ours a sales row matched by (as ``mark_ours`` matches: her account any case, her platform id)."""
    out = []
    account = str(r.get("account") or "").strip().lower()
    if account and account in ours.get(platform, {}):
        out.append((platform, account))
    uid = str(r.get("uid") or "").strip()
    if uid and uid in ours.get(platform + "_uid", {}):
        out.append((platform + "_uid", uid))
    return out


def prm_orders(ctx: Ctx) -> Tuple[Dict[int, List[dict]], Dict[int, dict], Dict[int, int]]:
    """The sample orders prm.db knows, by party, from what the sample section reads and the deals' waybills:
    ``(orders, parties, party_of)``: each order ``{"no", "platform", "made", "sent", "signed", "waybill",
    "waybills", "account"?, "shipment"?, "source"}``; ``parties`` {party: {"deal" (her first), "name", "active"}};
    ``party_of`` {deal: party}.

    - ``sample_orders`` (the bot's own, verified): sent ``sent_at``, signed ``signed_at`` (an order kept as signed by
      hand: the deal's ``delivered_at`` after it was made); a deleted one is none;
    - ``hand_samples`` tied to her (``party_id``): sent ``sent_at``; signed only when 签收后问一句 noted it
      (``signed_hellos``, ``hand`` 1);
    - ``shipments`` (the waybills in her deal: the sync's, an operator's): the same waybill is the same order (one
      without a waybill takes the deal's next waybill since it was made); one of no order is an order of its own (a
      hand-made order the bot forgot after 30 days, a waybill typed in); marked 已签收 (``delivered``): signed then."""
    parties: Dict[int, dict] = {}
    party_of: Dict[int, int] = {}
    deals: Dict[int, dict] = {}
    for d in ctx.rows("SELECT d.*, p.name AS party_name, p.active AS party_active FROM deals d "
                      "LEFT JOIN parties p ON p.id = d.party_id"):
        party, deal = int(d["party_id"]), int(d["id"])
        party_of[deal] = party
        deals[deal] = d
        if party not in parties or deal < parties[party]["deal"]:
            parties[party] = {"deal": deal, "name": d.get("party_name") or "", "active": bool(d.get("party_active"))}
    platform_of = {int(v["id"]): v["action"].get("creator_platform") for v in verified_actions(ctx, (SAMPLE_TOOL,))}
    orders: Dict[int, List[dict]] = {}

    def add(party, **order) -> None:
        if party is not None and int(party) in parties:
            order.setdefault("waybills", {order["waybill"]} if order.get("waybill") else set())
            orders.setdefault(int(party), []).append(order)

    if ctx.has_table("sample_orders"):
        for r in ctx.rows("SELECT order_no, packet_id, deal_id, party_id, made_at, status, waybill, sent_at, signed_at, "
                          "done, applied FROM sample_orders"):
            if r["done"] == "deleted" or r["status"] == "DELETED":
                continue                                  # (deleted in 聚水潭: the samples never went)
            signed = r["signed_at"]
            if signed is None and _json(r["applied"], {}).get("signed") == "by_hand":
                marked = (deals.get(int(r["deal_id"])) or {}).get("delivered_at")
                signed = marked if marked is not None and float(marked) >= float(r["made_at"]) else None
            add(r["party_id"], no=str(r["order_no"]), platform=platform_of.get(int(r["packet_id"])),
                made=r["made_at"], sent=r["sent_at"], signed=signed, waybill=str(r["waybill"] or ""), source="bot")
    hellos = {}
    if ctx.has_table("signed_hellos"):
        hellos = {str(h["order_no"]): h["signed_at"]
                  for h in ctx.rows("SELECT order_no, signed_at FROM signed_hellos WHERE hand = 1")}
    if ctx.has_table("hand_samples"):
        for r in ctx.rows("SELECT order_no, platform, account, waybill, sent_at, applied_at, party_id FROM hand_samples "
                          "WHERE party_id IS NOT NULL"):
            code = str(r["platform"] or "").upper()
            add(r["party_id"], no=str(r["order_no"]), platform=HAND_PLATFORMS.get(code) or code or None,
                made=r["applied_at"] if r["applied_at"] is not None else r["sent_at"], sent=r["sent_at"],
                signed=hellos.get(str(r["order_no"])), waybill=str(r["waybill"] or ""), account=str(r["account"] or ""),
                source="hand")
    if ctx.has_table("shipments"):
        for sh in ctx.rows("SELECT id, deal_id, waybill, status, created_at, updated_at FROM shipments ORDER BY id"):
            party = party_of.get(int(sh["deal_id"]))
            if party is None:
                continue
            delivered = sh["updated_at"] if sh["status"] == "delivered" else None
            mine = orders.get(party, [])
            same = next((o for o in mine if o["waybill"] and o["waybill"] == sh["waybill"]), None)
            if same is None:
                same = next((o for o in sorted(mine, key=lambda o: -float(o["made"] or 0))
                             if not o["waybill"] and not o.get("shipment")
                             and float(o["made"] or 0) <= float(sh["created_at"]) + 1), None)
            if same is not None:
                same["shipment"] = sh["id"]
                same["sent"] = same["sent"] if same["sent"] is not None else sh["created_at"]
                same["signed"] = same["signed"] if same["signed"] is not None else delivered
                if sh["waybill"]:
                    same["waybills"].add(str(sh["waybill"]))
                continue
            add(party, no="", platform=None, made=sh["created_at"], sent=sh["created_at"], signed=delivered,
                waybill=str(sh["waybill"] or ""), shipment=sh["id"], source="typed")
    return orders, parties, party_of


def jst_samples(ctx: Ctx) -> dict:
    """This sub-account's sample orders in 聚水潭, read the way the worker reads them for a 口令 or a 退样单
    (``platforms._mine_rows``): ``jst samples --mine --status=WAITING_SEND,SENT,SIGNED --page-size=100 [--page=N]
    --expect-uid=…`` (``platforms.plan_samples_argv``: read-only, no receiver, the sub-account checked), each page the
    company's newest 100 such orders kept to the ones of creators this sub-account follows, PLAN_SAMPLES_GAP_SEC before
    each call (called too fast 聚水潭 answers an empty list: an empty first page is asked once more after
    PLAN_SAMPLES_EMPTY_SEC), each call under the platform CLI lock (``run_platform``), up to ``jst_max_pages`` pages
    while it says ``hasNext``.  ``{"rows", "pages", "more" (a page after the last read), "why" (a later page that could
    not be read)}``; Unread when the first page cannot be read (the sub-account's id never in the reason)."""
    plat = platforms_module()
    pcfg = plat.config(worker_settings(ctx))

    def read(page: int, pause: float) -> dict:
        try:
            return run_platform(ctx, "jst", plat.plan_samples_argv(pcfg, page)[2:], pause=pause)
        except Unread as e:
            raise Unread(plat._hide_uid(str(e), pcfg)) from None
    rows, pages, more, why = [], 0, False, ""
    for page in range(1, int(ctx.cfg["jst_max_pages"]) + 1):
        try:
            data = read(page, plat.PLAN_SAMPLES_GAP_SEC)
            if page == 1 and isinstance(data.get("rows"), list) and plat._samples_empty(data):
                data = read(page, plat.PLAN_SAMPLES_EMPTY_SEC)
            if not isinstance(data.get("rows"), list):
                raise Unread("聚水潭命令行的回答格式不对（没有 rows）")
            if page == 1 and plat._samples_empty(data):
                raise Unread("聚水潭给的寄样单列表是空的（可能是调得太快了）")
        except Unread as e:
            if page == 1:
                raise
            why, more = f"第 {page} 页没读到（{e}）", True
            break
        rows += [r for r in data["rows"] if isinstance(r, dict)]
        pages, more = page, bool(data.get("hasNext"))
        if not more:
            break
    return {"rows": rows, "pages": pages, "more": more, "why": why}


JST_PLATFORMS = {"DY": "dy", "XHS": "xhs"}                # 聚水潭's platforms whose sales the report reads
OFFLINE = "SELF"                                          # platforms.RETURN_OFFLINE: an offline order, no platform account
OFFLINE_WHY = "线下单：没有平台号，出单读不到"


def jst_order(plat, row: dict) -> Optional[Tuple[dict, dict]]:
    """One row of `jst samples --mine` as ``(order, who)``, or None when it is no order that went out: deleted, not
    sent yet (a rejected one that is not sent or signed for either), or with no time at all.  ``platforms.
    mine_sample_info`` reads the row (its waybills, times, creator); sent = ``sendTime``, else its first package's,
    else (SENT with no time) when it was made; ``who``: her platform (DY / XHS / KS / WXSPH, ``SELF`` offline, "" not
    known), 抖音号 / 小红书号, 聚水潭 creator id and nickname."""
    info = plat.mine_sample_info(row)
    if info is None or info["status"] == "DELETED":
        return None
    shipped = info["status"] in ("SENT", "SIGNED") or (not info["reason"] and (info["ships"] or info["sent_at"]))
    if not shipped:
        return None
    raw = row.get("daren") if isinstance(row.get("daren"), dict) else {}
    named = str(raw.get("platform") or row.get("platform") or "").strip().upper()
    code = info["daren"]["platform"] or (OFFLINE if named == OFFLINE else "")
    sends = sorted(s["sent_at"] for s in info["ships"] if s["sent_at"] is not None)
    sent = info["sent_at"] if info["sent_at"] is not None else (sends[0] if sends else None)
    if sent is None and info["signed_at"] is None:
        sent = info["applied_at"]
        if sent is None:
            return None
    bills = {s["waybill"] for s in info["ships"]}
    daren_id = str(raw.get("darenId") or "").strip()
    order = {"no": info["order_no"], "platform": JST_PLATFORMS.get(code) or code or None, "made": info["applied_at"],
             "sent": sent, "signed": info["signed_at"], "waybill": info["ships"][0]["waybill"] if info["ships"] else "",
             "waybills": bills, "source": "jst"}
    who = {"code": code, "number": info["daren"]["platform_no"], "id": daren_id if len(daren_id) <= 40 else "",
           "nick": info["daren"]["nickname"]}
    return order, who


def merge_order(orders: List[dict], new: dict) -> None:
    """``new`` (聚水潭's) into a creator's ``orders``: the same order number is one order, and so is a waybill-only
    shipment of hers with one of its waybills; 聚水潭's times, platform and waybills win where it has them."""
    same = next((o for o in orders if o.get("no") and o["no"] == new["no"]), None)
    if same is None and new["waybills"]:
        same = next((o for o in orders if not o.get("no") and o.get("waybill") in new["waybills"]), None)
    if same is None:
        orders.append(new)
        return
    same["no"], same["source"] = new["no"], "jst"
    for key in ("sent", "signed", "made"):
        if new[key] is not None:
            same[key] = new[key]
    same["platform"] = new["platform"] or same.get("platform")
    same["waybills"] = set(same.get("waybills") or ()) | new["waybills"]
    same["waybill"] = same.get("waybill") or new["waybill"]


def followup_people(ctx: Ctx, notes: List[str]) -> List[dict]:
    """Everyone our samples went to: 聚水潭's orders of this sub-account (``jst_samples``) first, one creator a
    (platform, 抖音号 / 小红书号), and the orders only prm.db knows (``prm_orders``).  A creator whose number is a
    registered creator's (``Ctx.ours``: one deal), or whose order number or waybill is one of prm.db's, is that creator
    (her deal number; 聚水潭's nickname as her name); one in no deal is 「未登记」.  Each ``{"party", "deals", "name",
    "active", "orders", "numbers" ({(kind, number)}: her ids to match sales by), "own" (ids to hide in her name),
    "jst"}``.  聚水潭 not read: a note, and only what prm.db knows."""
    plat = platforms_module()
    orders, parties, party_of = prm_orders(ctx)
    ours = ctx.ours() or {}
    people: Dict[tuple, dict] = {}

    def person(key: tuple, **fields) -> dict:
        if key not in people:
            people[key] = {"party": None, "deals": [], "name": "", "named": False, "active": True, "orders": [],
                           "numbers": set(), "own": set(), "jst": False, "nicks": set(), **fields}
        return people[key]

    def of_party(party: int) -> dict:
        p = parties[party]
        return person(("party", party), party=party, deals=[p["deal"]], name=p["name"], active=p["active"])

    for party, mine in orders.items():
        who = of_party(party)
        who["orders"] += mine
        who["own"] |= {o["account"] for o in mine if o.get("account")}
    by_no = {o["no"]: party for party, mine in orders.items() for o in mine if o.get("no")}
    by_bill = {b: party for party, mine in orders.items() for o in mine for b in o["waybills"]}
    try:
        read = jst_samples(ctx)
    except Unread as e:
        notes.append(f"聚水潭的寄样单这次没读到（{e}）：下面只有机器人自己知道的")
        read = None
    except Exception as e:                                # (聚水潭's surprise never stops the section)
        notes.append(f"聚水潭的寄样单这次没读到（出错了：{type(e).__name__}）：下面只有机器人自己知道的")
        read = None
    if read is not None:
        if read["why"]:
            notes.append(f"聚水潭的寄样单{read['why']}：更早的单这次没有")
        elif read["more"]:
            notes.append(f"聚水潭的寄样单只读了 {read['pages']} 页（jst_max_pages），更早的还有：更早寄的单这次没有")
        # one creator = (platform, number): every order of hers goes to one row (2026-11-24 dry run on real data: one of
        # her three orders carried the waybill on a deal, that one order joined the deal's row, the other two made a
        # second 「未登记」 row with the same nickname and the wrong clock)
        creators: Dict[tuple, dict] = {}
        for row in read["rows"]:
            got = jst_order(plat, row)
            if got is None:
                continue
            order, who = got
            kind = order["platform"] if order["platform"] in PLATFORM_NAMES else ""
            number = who["number"].lower()
            tag = number or (f"id:{who['id']}" if who["id"] else f"nick:{who['nick']}" if who["nick"]
                             else f"order:{order['no']}")
            group = creators.setdefault((who["code"], tag), {"kind": kind, "number": number, "tag": tag,
                                                             "code": who["code"], "items": []})
            group["items"].append((order, who))
        for group in creators.values():
            kind, number = group["kind"], group["number"]
            deals = sorted(ours.get(kind, {}).get(number, set())) if kind and number else []
            tied: Dict[int, int] = {}                     # item -> the party prm.db ties it to (its number or waybill)
            for n, (order, _) in enumerate(group["items"]):
                party = by_no.get(order["no"]) or next((by_bill[b] for b in order["waybills"] if b in by_bill), None)
                if party is not None and party in parties:
                    tied[n] = party
            candidates = {party_of[d] for d in deals if party_of.get(d) in parties} | set(tied.values())
            note = ""
            if len(candidates) > 1:                       # (two deals: kept apart, never guessed; each row says so)
                words = "、".join(f"#{parties[p]['deal']}" for p in sorted(candidates, key=lambda p: parties[p]["deal"]))
                note = f"聚水潭里她同一个号码的单连着 {words} 几张合作单：没有合在一起，请核对"
            for n, (order, who) in enumerate(group["items"]):
                if len(candidates) == 1:
                    one = of_party(next(iter(candidates)))
                elif n in tied:
                    one = of_party(tied[n])
                else:
                    one = person(("jst", group["code"], group["tag"]), deals=deals)
                if note:
                    one.setdefault("notes", set()).add(note)
                if not one["named"] and who["nick"]:
                    one["name"], one["named"] = who["nick"], True   # (her newest order's: 聚水潭 lists newest first)
                if who["nick"]:
                    one["nicks"].add(who["nick"])                 # (借样: an offline order is a studio's by its name)
                if kind and number:
                    one["numbers"].add((kind, number))
                one["own"] |= {v for v in (who["number"], who["id"]) if v}
                one["jst"] = True
                ctx.ids.update(v for v in (who["number"], who["id"]) if v)
                merge_order(one["orders"], order)
    return list(people.values())


def holder_clock(orders: List[dict], end: float) -> Optional[dict]:
    """A creator's clock from her orders that went out (sent or signed) before ``end``: the order whose signed time
    (else its sent time + FOLLOWUP_ESTIMATE_DAYS: ``estimate``) is the latest; ``went``: when her latest order went out;
    None when none went out."""
    went = [o for o in orders if any(t is not None and float(t) < end for t in (o["sent"], o["signed"]))]
    if not went:
        return None
    for o in went:
        o["estimate"] = o["signed"] is None
        o["clock"] = float(o["signed"]) if o["signed"] is not None else float(o["sent"]) + FOLLOWUP_ESTIMATE_DAYS * 86400
    latest = max(went, key=lambda o: o["clock"])
    return {"orders": went, "clock": latest["clock"], "estimate": latest["estimate"], "sent": latest["sent"],
            "went": max(float(o["sent"] if o["sent"] is not None else o["signed"]) for o in went),
            "platforms": {o["platform"] for o in went if o["platform"]}}


def return_orders(ctx: Ctx) -> Tuple[Dict[int, dict], Dict[str, dict]]:
    """Her latest 退样单, as the sample section counts them (a verified ``jst.return_order``) before the report's end:
    by party, and by the number it was made for (``creator_platform_id``, any case): ``{…: {"at", "status"}}``."""
    by_party: Dict[int, dict] = {}
    by_number: Dict[str, dict] = {}
    for v in verified_actions(ctx, (RETURN_TOOL,)):
        if v["at"] >= ctx.period.t1:
            continue
        found = {"at": v["at"], "status": str(v["created"].get("return_status") or "")}
        number = str(v["action"].get("creator_platform_id") or "").strip().lower()
        for table, key in ((by_party, int(v["party"]) if v["party"] is not None else None), (by_number, number)):
            if key is not None and key != "" and (key not in table or v["at"] > table[key]["at"]):
                table[key] = found
    return by_party, by_number


def missing_days(windows: Iterable[Tuple[date, date]], start: date, stop: date) -> List[Tuple[date, date]]:
    """The runs of days from ``start`` to ``stop`` (both in) no window covers."""
    if start > stop:
        return []
    covered = set()
    for a, b in windows:
        day = max(a, start)
        while day <= min(b, stop):
            covered.add(day)
            day += DAY
    runs, day = [], start
    while day <= stop:
        if day not in covered:
            first = day
            while day + DAY <= stop and day + DAY not in covered:
                day += DAY
            runs.append((first, day))
        day += DAY
    return runs


def gap_words(name: str, runs: List[Tuple[date, date]], first_read: Optional[date], start: date,
              horizon: date) -> str:
    """Why a platform's sales since ``start`` are not all known: never read, the report began reading later (it says
    since which day it watches), the windows kept do not go back that far, or the runs of days not read."""
    if first_read is None:
        return f"还没读到过{name}的销量"
    if runs[0][0] == start and start < horizon:
        head = f"签收以后的{name}销量只留最近 {FOLLOWUP_KEEP_DAYS} 天的记录，{span(start, runs[0][1])} 的不知道"
    elif runs[0][0] == start and first_read > start:
        head = f"周报从 {mmdd(first_read)} 起才记{name}的销量，{span(start, runs[0][1])} 的不知道"
    else:
        head = ""
    rest = runs[1:] if head else runs
    tail_text = ("、".join(span(a, b) for a, b in rest[:3]) + ("等" if len(rest) > 3 else "")
                 + f" 的{name}销量没读到") if rest else ""
    return "；".join(t for t in (head, tail_text) if t)


_WXID = re.compile(r"wxid_[A-Za-z0-9_-]+", re.IGNORECASE)


def party_name(name, own: Iterable[str], ids: Iterable[str] = (), limit: int = 24) -> str:
    """A registered creator's name (the bot's ``parties.name``) for the report: her own ids (``own``, 4 characters or
    more) by their last characters wherever they stand (the bot names a creator 「抖音-<抖音号>」 when her nickname is no
    use: ``scrub`` leaves an id after a 「-」 as it is), any ``wxid_…`` hidden (「新好友 wxid_…」 of PRM_AUTO_REGISTER),
    then ``clean_name``."""
    text = str(name or "")
    for value in sorted({str(v).strip() for v in own if v and len(str(v).strip()) >= 4}, key=len, reverse=True):
        text = re.sub(re.escape(value), lambda m: tail(m.group(0)), text, flags=re.IGNORECASE)
    return clean_name(_WXID.sub("〈微信id〉", text), ids, limit)


def names_text(rows: List[dict], ids: Iterable[str]) -> str:
    names = [party_name(r["name"], r["own"], ids, NAME_CHARS) for r in rows[:NAMES_IN_MESSAGE]]
    return "、".join(names) + (f"等 {len(rows)} 位" if len(rows) > NAMES_IN_MESSAGE else "")


PLACE_NAMES = {**PLATFORM_NAMES, **OTHER_PLATFORMS, OFFLINE: "线下"}


# ── 借样 (in 寄样后跟进, 2026-11-25): a celebrity styling studio borrows pieces for an artist's shoot ──
#
# The operator, 2026-11-25: one kind of offline order is a loan, not a sale.  The studio sends the pieces back; what
# counts is in the chat: the shoot date and the return date its request wrote, pictures of the shoot back (返图) after
# it, the pieces back by the return date (the boss lends again on exactly that).  A loan's row never says anything
# about sales.  Read from the bot's message archive (``ARCHIVE``): the lines the route stored of the chats that belong
# to a deal (her private chat, the groups linked to a deal); its text never leaves this computer, only days and counts.

TEXT_TYPE, PICTURE_TYPE = 1, 3             # messages.msg_type: a text, a picture
LOAN = "借样"
LOAN_BACK, LOAN_PICTURES, LOAN_UNKNOWN, LOAN_SHOT, LOAN_NOT_YET, LOAN_RETURNED = (
    "该寄回", "该返图", "不知道", "已返图", "还没到拍摄日", "已寄回")
LOAN_STATES = (LOAN_BACK, LOAN_PICTURES, LOAN_UNKNOWN, LOAN_SHOT, LOAN_NOT_YET, LOAN_RETURNED)   # the table's order
LOAN_YEAR_BACK_DAYS = 30                   # a date with no year: the first such day on or after the message's day - this
LOAN_REPEAT_DAYS = 3                       # the same dates asked again within this many days: one loan
LOAN_KEEP_DAYS = FOLLOWUP_KEEP_DAYS        # requests written at most this long before the report's end are read
LOAN_NAME_MIN = 4                          # an offline order's nickname and her name / her group's: this much in common
NO_REQUEST_WHY = "聊天记录里没找到拍摄 / 归还时间"
ARCHIVE_WHY = "机器人的消息存档这次没读到（{}）：借样的拍摄 / 返图没法看"
LOOK_AT_PICTURES = "要人看一眼是不是这次拍摄的图"
# The labels of a request (labels and separators vary a little: 「归还时间：12/8」「还样时间 12月8日」「归还日期:2026-12-08」),
# the date after one (with or without a year: 12/5, 12.5, 12-5, 12月5日, 2026-12-05, 2026年12月5日; a few words between
# the label and the date, never a line), what a waybill looks like in her text (letters, then 10 digits or more: never
# a phone number, a postcode, a date written 20261205).
_LOAN_RETURN = re.compile(r"(?:归还|还样)(?:时间|日期)")
_LOAN_SHOOT = re.compile(r"拍摄(?:时间|日期)")
_LOAN_DATE = re.compile(r"[^\d\n]{0,8}?(?:(\d{4})\s*[-/.年]\s*)?(\d{1,2})\s*[-/.月]\s*(\d{1,2})(?!\d)")
_LOAN_WAYBILL = re.compile(r"(?<![A-Za-z0-9])[A-Za-z]{0,4}\d{10,}[A-Za-z0-9]*(?![A-Za-z0-9])")


def loan_day(year, month: int, day: int, written: date) -> Optional[date]:
    """The day a request means: as written when it has a year; else the first such day on or after the message's day
    minus LOAN_YEAR_BACK_DAYS (written on 12-28, 「1/5」 is next January's).  None when it is no day."""
    if year:
        try:
            return date(int(year), month, day)
        except ValueError:
            return None
    floor = written - timedelta(days=LOAN_YEAR_BACK_DAYS)
    for y in range(floor.year, floor.year + 5):           # (a 2/29: the next leap year's)
        try:
            found = date(y, month, day)
        except ValueError:
            continue
        if found >= floor:
            return found
    return None


def labelled_day(label, text: str, written: date) -> Optional[date]:
    """The day after the first ``label`` of ``text`` that has one on its line (``_LOAN_DATE``)."""
    for m in label.finditer(text):
        found = _LOAN_DATE.match(text, m.end())
        if found:
            day = loan_day(found.group(1), int(found.group(2)), int(found.group(3)), written)
            if day is not None:
                return day
    return None


def loan_request(text, written: date) -> Optional[Tuple[Optional[date], date]]:
    """``(shoot date or None, return date)`` of a studio's request (a text with a return date: 归还时间 / 归还日期 /
    还样时间 / 还样日期 and a date; its shoot date after 拍摄时间 / 拍摄日期); None when it is none."""
    text = str(text or "")
    back = labelled_day(_LOAN_RETURN, text, written)
    if back is None:
        return None
    return labelled_day(_LOAN_SHOOT, text, written), back


def waybill_said(text) -> bool:
    """Does her text carry a waybill-like number (``_LOAN_WAYBILL``, never a phone number)?"""
    return any(not _PHONE.fullmatch(m.group(0)) for m in _LOAN_WAYBILL.finditer(str(text or "")))


def name_key(text) -> str:
    """A name reduced to its letters, digits and Chinese characters, lower case (full-width as half-width)."""
    return "".join(ch for ch in unicodedata.normalize("NFKC", str(text or "")).lower() if ch.isalnum())


def names_meet(a, b) -> bool:
    """Two names the same once reduced (``name_key``): one contains the other, LOAN_NAME_MIN characters at least
    (「MOSS ATELIER」 and a group 「测试帽子&moss atelier」: invented)."""
    short, long_ = sorted((name_key(a), name_key(b)), key=len)
    return len(short) >= LOAN_NAME_MIN and short in long_


def day_start(day: date) -> float:
    return datetime(day.year, day.month, day.day, tzinfo=BJT).timestamp()


def loan_sources(ctx: Ctx) -> Tuple[Dict[int, dict], List[dict]]:
    """Who and where (prm.db): the registered creators with a deal ``{party: {"wxid", "name", "active", "deal" (her
    first, as the table writes her), "names" (hers and her groups': an offline order's nickname is matched to them)}}``,
    and the chats that belong to a deal ``[{"chat", "party", "deal", "side"}]``: her private chat (``parties.wxid``: her
    lines are hers, this account's are not), and every group linked to a deal (``boss_groups.deal_id``).  ``side``: who
    of the chat is her side.  In a group that is its members as the bot keeps them (``boss_groups.members``: the bot
    never keeps this account among them, ``boss_groups.clean_members``) and her own wxid, but the bosses
    (``boss_groups.boss``: the bosses of PRM_GROUP_WITH the bot found there, and a member named like one of them)."""
    parties: Dict[int, dict] = {}
    for r in ctx.rows("SELECT p.id, p.wxid, p.name, p.active, MIN(d.id) AS deal FROM parties p "
                      "JOIN deals d ON d.party_id = p.id GROUP BY p.id"):
        name = str(r["name"] or "")
        parties[int(r["id"])] = {"wxid": str(r["wxid"] or ""), "name": name, "active": bool(r["active"]),
                                 "deal": int(r["deal"]), "names": [name] if name else []}
    chats = [{"chat": info["wxid"], "party": party, "deal": info["deal"], "side": {info["wxid"]}}
             for party, info in parties.items() if info["wxid"] and not info["wxid"].endswith("@chatroom")]
    if not ctx.has_table("boss_groups"):
        return parties, chats
    party_of = {int(r["id"]): int(r["party_id"]) for r in ctx.rows("SELECT id, party_id FROM deals")}
    for g in ctx.rows("SELECT chat, name, deal_id, members, boss FROM boss_groups WHERE deal_id IS NOT NULL"):
        deal = int(g["deal_id"])
        party = party_of.get(deal)
        if party not in parties or not str(g["chat"] or ""):
            continue
        members = [m for m in _json(g["members"], []) if isinstance(m, dict)]
        bosses = [b for b in _json(g["boss"], []) if isinstance(b, dict)]
        boss_ids = {str(b.get("wxid") or "") for b in bosses}
        boss_names = {name_key(b.get("name")) for b in bosses} - {""}
        side = {str(m.get("wxid") or "") for m in members if name_key(m.get("name")) not in boss_names}
        side = {w for w in (side | {parties[party]["wxid"]}) - boss_ids if w and not w.endswith("@chatroom")}
        chats.append({"chat": str(g["chat"]), "party": party, "deal": deal, "side": side})
        if g["name"]:
            parties[party]["names"].append(str(g["name"]))
    return parties, chats


def archive_lines(ctx: Ctx, chat: str, since: float) -> List[dict]:
    """A chat's lines in the archive from ``since`` to the report's end, oldest first."""
    try:
        rows = ctx.archive().execute(
            "SELECT sender_id, content, msg_type, timestamp FROM messages WHERE chat_id = ? AND timestamp >= ? "
            "AND timestamp < ? ORDER BY timestamp, id", (chat, since, ctx.period.t1)).fetchall()
    except sqlite3.OperationalError as e:
        missing = re.search(r"no such (table|column): (\S+)", str(e))
        if missing:
            raise Unread(f"{ARCHIVE} 里没有 {missing.group(2)}") from None
        raise Unread(f"读 {ARCHIVE} 出错：{str(e)[:80]}") from None
    except sqlite3.DatabaseError as e:
        raise Unread(f"读 {ARCHIVE} 出错：{str(e)[:80]}") from None
    return [dict(r) for r in rows]


def find_loans(ctx: Ctx, chats: List[dict]) -> Dict[int, List[dict]]:
    """Every creator's loans: one a request (``loan_request``) her side wrote in a chat of hers (``loan_sources``)
    within LOAN_KEEP_DAYS before the report's end, the same dates asked again within LOAN_REPEAT_DAYS one loan (in any
    chat of hers).  Each loan: when and where it was asked, its dates, ``pictures`` (picture messages of her side in
    those chats from the shoot day on, 00:00 Beijing time, or from the request when it has no shoot date, to the
    report's end) and ``back`` (what shows the pieces came back, ``{"how", "at", "status"}``: a verified 退样单 of hers
    after the request, or a text of her side in those chats from the shoot day on with a waybill-like number; one such
    thing is one loan's, the oldest one still out it can be)."""
    p = ctx.period
    since = p.t1 - LOAN_KEEP_DAYS * 86400
    asked: List[dict] = []
    heard: Dict[str, List[dict]] = {}                     # chat -> her side's lines
    for c in chats:
        lines = [r for r in archive_lines(ctx, c["chat"], since) if str(r["sender_id"] or "") in c["side"]]
        heard[c["chat"]] = lines
        for r in lines:
            if r["msg_type"] != TEXT_TYPE:
                continue
            got = loan_request(r["content"], bjt_date(r["timestamp"]))
            if got is not None:
                r["request"] = True
                asked.append({"party": c["party"], "deal": c["deal"], "chats": {c["chat"]}, "at": float(r["timestamp"]),
                              "last": float(r["timestamp"]), "asked": bjt_date(r["timestamp"]), "shoot": got[0],
                              "ret": got[1]})
    loans: Dict[int, List[dict]] = {}
    for q in sorted(asked, key=lambda q: q["at"]):
        mine = loans.setdefault(q["party"], [])
        same = next((x for x in mine if (x["shoot"], x["ret"]) == (q["shoot"], q["ret"])
                     and q["at"] - x["last"] <= LOAN_REPEAT_DAYS * 86400), None)
        if same is None:
            mine.append(q)
        else:
            same["chats"] |= q["chats"]
            same["last"] = q["at"]
    returns: Dict[int, List[dict]] = {}
    for v in verified_actions(ctx, (RETURN_TOOL,)) if loans else ():
        if v["party"] is not None and v["at"] < p.t1:
            returns.setdefault(int(v["party"]), []).append(
                {"how": "return_order", "at": v["at"], "chat": None, "status": str(v["created"].get("return_status") or "")})
    for party, mine in loans.items():
        for x in mine:
            x["from"] = day_start(x["shoot"]) if x["shoot"] else x["at"]
            x["pictures"] = sum(1 for chat in x["chats"] for r in heard.get(chat, ())
                                if r["msg_type"] == PICTURE_TYPE and float(r["timestamp"]) >= x["from"])
            x["back"] = None
        found = list(returns.get(party, []))
        for chat in {chat for x in mine for chat in x["chats"]}:
            found += [{"how": "waybill", "at": float(r["timestamp"]), "chat": chat, "status": ""}
                      for r in heard.get(chat, ())
                      if r["msg_type"] == TEXT_TYPE and not r.get("request") and waybill_said(r["content"])]
        for thing in sorted(found, key=lambda t: t["at"]):
            for x in mine:                                # (oldest first: pieces come back in the order they went)
                start = x["at"] if thing["how"] == "return_order" else x["from"]
                if x["back"] is None and thing["at"] >= start and (thing["chat"] is None or thing["chat"] in x["chats"]):
                    x["back"] = thing
                    break
    return loans


def loan_state(x: dict, end_day: date) -> str:
    """One state of a loan on the report's end day.  Its 「拍摄日」 for the pictures is the shoot date, the return date
    when the request has none.  该寄回 past the return date with nothing back (it outranks the pictures); 还没到拍摄日
    on or before the shoot date (none: on or before the return date, no picture yet); 该返图 past it with no picture of
    her side since; 已寄回 the pieces back (and the pictures, once owed); 已返图 pictures, the pieces not due yet."""
    ref = x["shoot"] or x["ret"]
    back, pictures = x["back"], x["pictures"]
    if back is None and end_day > x["ret"]:
        return LOAN_BACK
    if back is None and end_day <= ref and (x["shoot"] or not pictures):
        return LOAN_NOT_YET
    if end_day > ref and not pictures:
        return LOAN_PICTURES
    return LOAN_RETURNED if back is not None else LOAN_SHOT


def offline_party(one: dict, end: float, parties: Dict[int, dict], loans: Dict[int, list]) -> Optional[int]:
    """The creator whose loan a holder's offline orders are: every order of hers that went out is 聚水潭's ``SELF``, and
    one creator's names (``names_meet``: her name, her groups' names) meet the nickname of those orders (a holder
    tied to a deal by an order number or a waybill: that creator's, when she has a loan or her names meet).  None
    when no creator, or more than one, does."""
    h = holder_clock(one["orders"], end)
    if h is None or h["platforms"] != {OFFLINE}:
        return None
    nicks = set(one["nicks"])                             # (聚水潭's nicknames of her orders: never her name in the bot)

    def meets(party: int) -> bool:
        return any(names_meet(n, m) for n in nicks for m in parties[party]["names"])
    if one["party"] is not None:
        party = int(one["party"])
        return party if party in parties and (party in loans or meets(party)) else None
    found = [party for party in parties if meets(party)]
    return found[0] if len(found) == 1 else None


def loan_rows(ctx: Ctx, people: List[dict], keys_of: Dict[int, set]) -> Tuple[List[dict], List[dict]]:
    """The loan rows, and the holders whose offline orders are a loan's (they leave the selling table).  Raises when
    the archive cannot be read (the section then stays as it was)."""
    p = ctx.period
    end_day = p.end.astimezone(BJT).date()
    parties, chats = loan_sources(ctx)
    loans = find_loans(ctx, chats)
    taken: Dict[int, List[dict]] = {}
    for one in people:
        party = offline_party(one, p.t1, parties, loans)
        if party is not None:
            taken.setdefault(party, []).append(one)
    rows = []
    for party in sorted(set(loans) | set(taken)):
        info = parties[party]
        mine = sorted(loans.get(party, []), key=lambda x: x["at"])
        own = {v for _, v in keys_of.get(info["deal"], ())}
        went = []                                         # her offline orders that went out
        for one in taken.get(party, []):
            own |= one["own"] | {v for _, v in one["numbers"]}
            h = holder_clock(one["orders"], p.t1)
            went += [float(o["sent"] if o["sent"] is not None else o["signed"]) for o in h["orders"]]
        shares: Dict[int, List[float]] = {}               # each order: the latest loan asked before the day it went
        for at in went:
            n = max((i for i, x in enumerate(mine) if x["asked"] <= bjt_date(at)), default=0)
            shares.setdefault(n, []).append(at)
        base = {"party": party, "name": info["name"], "own": sorted(own), "active": info["active"]}
        for n, x in enumerate(mine or [None]):
            orders = shares.get(n, [])
            why = []
            if x is None:                                 # (offline orders, no request in her chats)
                row = {**base, "deal": info["deal"], "state": LOAN_UNKNOWN, "asked": None, "shoot": None, "ret": None,
                       "pictures": None, "back": None, "pictures_cell": "—", "back_cell": "—"}
                why.append(NO_REQUEST_WHY)
            else:
                state = loan_state(x, end_day)
                ref = x["shoot"] or x["ret"]
                pictures, back = x["pictures"], x["back"]
                looked = f"返图 {pictures} 张：{LOOK_AT_PICTURES}" if pictures else ""
                if state == LOAN_BACK:
                    why.append(f"过了归还日 {(end_day - x['ret']).days} 天，没看到寄回（没有退样单，她那边也没发运单号）")
                    if end_day > ref:
                        why.append(looked or "也还没返图")
                elif state == LOAN_PICTURES:
                    why.append(f"拍摄日过了 {(end_day - x['shoot']).days} 天，她那边还没发过图" if x["shoot"] else
                               f"过了归还日 {(end_day - x['ret']).days} 天，她那边一张图都没发过（没写拍摄日）")
                elif looked:
                    why.append(looked)
                if back is not None:
                    why.append(f"寄回：{mmdd(bjt_date(back['at']))} 核验成功的退样单"
                               + (f"（{back['status']}）" if back["status"] else "") if back["how"] == "return_order"
                               else f"寄回：她那边 {mmdd(bjt_date(back['at']))} 在聊天里发了运单号")
                row = {**base, "deal": x["deal"], "state": state, "asked": x["asked"], "shoot": x["shoot"],
                       "ret": x["ret"], "pictures": pictures, "back": back,
                       "pictures_cell": f"{pictures} 张" if pictures else "没有" if end_day > ref else "—",
                       "back_cell": (("退样单 " if back["how"] == "return_order" else "运单号 ") + mmdd(bjt_date(back["at"])))
                       if back is not None else "没有" if end_day > x["ret"] else "—"}
            if orders:
                why.append(f"线下单 {len(orders)} 张，最新一张 {mmdd(bjt_date(max(orders)))} 寄出")
            if not info["active"]:
                why.append("达人已停用")
            row.update(why=why, orders=len(orders))
            rows.append(row)

    def due(r: dict):
        return (r["ret"] if r["state"] == LOAN_BACK else r["shoot"] or r["ret"]) or date.max
    rows.sort(key=lambda r: (LOAN_STATES.index(r["state"]), due(r), r["deal"], r["asked"] or date.max))
    return rows, [one for ones in taken.values() for one in ones]


def loan_names(rows: List[dict], ids: Iterable[str]) -> str:
    """The creators of these loans for the message: each once, NAMES_IN_MESSAGE at most, then 「等 N 位」."""
    seen, names = set(), []
    for r in rows:
        if r["party"] not in seen:
            seen.add(r["party"])
            names.append(party_name(r["name"], r["own"], ids, NAME_CHARS))
    return "、".join(names[:NAMES_IN_MESSAGE]) + (f"等 {len(names)} 位" if len(names) > NAMES_IN_MESSAGE else "")


LOAN_SOURCE = ("借样（明星工作室借去给艺人拍摄、拍完寄回，不卖货：不看出单）：机器人的消息存档（bot_dir 的 data/messages.db，只读）"
               "里她的私聊和接手的群（prm.db 的 boss_groups）里她那边的人发的、带「归还时间 / 归还日期 / 还样时间 / 还样日期」和日子的那条"
               "（不是我们：机器人记的群成员里没有这个号；不是老板：boss_groups.boss），拍摄日是「拍摄时间 / 拍摄日期」后面的，没写年份的"
               f"是那条消息往前 {LOAN_YEAR_BACK_DAYS} 天以后的第一个这一天，同样的日子 {LOAN_REPEAT_DAYS} 天里又发一次算一笔；返图 = "
               "拍摄那天（没写拍摄日：那条消息）起她那边在那个聊天里发的图片张数；寄回 = 那条以后核验成功的退样单，或者拍摄那天起她那边"
               "发了像运单号的号码；聚水潭里昵称和她的名字 / 她的群名对得上的线下单（SELF）算她的借样，不再列在上面的表里")


FOLLOWUP_EARLY_DAYS = 6                    # a 近7天 window that reaches her signed day begins at most this many days before


def followup_sales30(ctx: Ctx, platform: str, today: date) -> Tuple[Optional[dict], str, str, Optional[dict]]:
    """A platform's 近 30 天 for the follow-up: ``(got, why, note, partial)``.  ``got`` the answer when it can be used
    (a window, read whole); else None, ``why`` why not (short), ``note`` the line above the table when the 7 days are
    used instead, and ``partial`` the answer of a list not read whole (used only when the 7 days cannot be read either).
    An exit code 2 is the command line not knowing the 30 days' argument: an older command line on this computer."""
    name = PLATFORM_NAMES[platform]
    try:
        got = ctx.sales30(platform)
    except PlatformStop as e:
        if e.exit_code == 2:
            option = DY_WINDOW_30 if platform == "dy" else "--date=recent_30"
            return (None, f"命令行是旧版本，不认 {option}",
                    f"这台电脑上的{name}命令行是旧版本（不认 {option}，读不了近 30 天）：这次{name}只读了近 7 天", None)
        why = str(e)
    except Unread as e:
        why = str(e)
    except Exception as e:
        why = f"出错了：{type(e).__name__}"
    else:
        window = _window(got.get("window"))
        if window is None or window[1] > today:
            why = "命令行没说近 30 天是哪几天"
        elif not got.get("complete"):
            count = got.get("count")
            read = len(got.get("rows") or [])
            seen = f"（平台说一共 {count} 位，读到 {read} 位）" if isinstance(count, int) and count > read else ""
            return (None, "列表没读全", f"{name}近 30 天的列表没读全{seen}：这次{name}用的是近 7 天", got)
        else:
            return got, "", "", None
    return None, why, f"{name}近 30 天的销量没读到（{why}）：这次{name}用的是近 7 天", None


def section_followup(ctx: Ctx) -> Section:
    s = Section("followup")
    cfg, p = ctx.cfg, ctx.period
    warn, back = int(cfg["followup_warn_days"]), int(cfg["followup_return_days"])
    notes: List[str] = []
    people = followup_people(ctx, notes)                  # (prm.db not read: the section is not, the state stays)
    returned, returned_by_number = return_orders(ctx)
    ours = ctx.ours() or {}
    keys_of: Dict[int, set] = {}                          # deal -> the ids of hers the report matches by
    for kind, values in ours.items():
        for value, deal_ids in values.items():
            for deal_id in deal_ids:
                keys_of.setdefault(deal_id, set()).add((kind, value))
    loans: List[dict] = []                                # 借样: the archive read, the offline orders of a loan moved
    lent: List[dict] = []
    try:
        loans, lent = loan_rows(ctx, people, keys_of)
    except Unread as e:                                   # (not read: one note, the section as it was)
        notes.append(ARCHIVE_WHY.format(e))
    except Exception as e:
        notes.append(ARCHIVE_WHY.format(f"出错了：{type(e).__name__}"))
    people = [one for one in people if not any(one is x for x in lent)]
    known: Dict[str, set] = {kind: set(values) for kind, values in ours.items()}
    for one in people:                                    # (her 聚水潭 number matches her sales, registered or not)
        for kind, value in one["numbers"]:
            known.setdefault(kind, set()).add(value)
    read, sold, state_why = load_followup_state(Path(cfg["dest"]) / FOLLOWUP_STATE)
    today = ctx.now.astimezone(BJT).date()
    if state_why:
        notes.append(f"以前的跟进记录（{FOLLOWUP_STATE}）{state_why}：当作没有，这次重新记")
    want30 = cfg["followup_window_days"] == 30
    for platform in ("dy", "xhs"):                        # this run's windows: 近 30 天, else the sales section's 7
        name = PLATFORM_NAMES[platform]
        got, why30, note30, partial = (followup_sales30(ctx, platform, today) if want30 else (None, "", "", None))
        if got is None:                                   # (setting 7, or the 30 days not read: the 7 days, as before)
            try:
                got = ctx.sales(platform)
            except Exception as e:
                why = str(e) if isinstance(e, Unread) else f"出错了：{type(e).__name__}"
                if partial is not None:                   # (part of the 30 days' list is still something)
                    notes.append(f"{name}近 30 天的列表没读全，近 7 天的也没读到（{why}）：用读到的近 30 天")
                    got = partial
                else:
                    also = f"；近 30 天的：{why30}" if why30 and why30 != why else ""
                    notes.append(f"这次{name}的销量没读到（{why}{also}）：出单只看以前记下的")
                    continue
            else:
                if note30:
                    notes.append(note30)
        window = _window(got.get("window"))
        if window is None or window[1] > today:
            notes.append(f"{name}命令行没说这次的销量是哪几天：这次的没记")
            continue
        if got.get("complete"):
            read.setdefault(platform, set()).add(window)
        else:
            notes.append(f"{name} {span(*window)} 的列表没读全：读到的出单记下了，没读到的人这几天算不知道")
        for r in got.get("rows") or []:
            if row_sold(r):
                for key in row_keys(known, platform, r):
                    sold.setdefault(followup_key(*key), set()).add(window)
    horizon = today - timedelta(days=FOLLOWUP_KEEP_DAYS)
    read = {k: {w for w in ws if w[1] >= horizon} for k, ws in read.items()}
    sold = {k: {w for w in ws if w[1] >= horizon} for k, ws in sold.items()}

    end_day = p.end.astimezone(BJT).date()
    need_end = end_day - timedelta(days=1 + FOLLOWUP_SLACK_DAYS)
    rows, keep = [], set()
    for one in people:
        h = holder_clock(one["orders"], p.t1)
        if h is None:
            continue
        clock = bjt_date(h["clock"])
        elapsed = (end_day - clock).days
        keys = set(one["numbers"])
        for deal_id in one["deals"]:
            keys |= keys_of.get(deal_id, set())
        hashed = {followup_key(k, v) for k, v in keys}
        sold_in = sorted(w for k in hashed for w in sold.get(k, ()) if w[1] >= clock and w[0] < end_day)
        platforms = set(h["platforms"]) or {kind.split("_")[0] for kind, _ in keys}
        offline = platforms == {OFFLINE}
        unknown = []                                      # why "nothing sold" cannot be said
        if not platforms:
            unknown.append("不知道样品是哪个平台的（合作单上只有运单号），也没有她的抖音号 / 小红书号：对不上销量")
        for plat in sorted(platforms):
            if plat == OFFLINE:
                unknown.append(OFFLINE_WHY)
            elif plat not in PLATFORM_NAMES:
                unknown.append(f"{OTHER_PLATFORMS.get(plat, plat)}的销量周报读不到")
            elif not any(kind in (plat, plat + "_uid") for kind, _ in keys):
                unknown.append(f"没有她的{ID_WORDS[plat]}：对不上{PLATFORM_NAMES[plat]}的销量")
            else:
                windows = [w for w in read.get(plat, ()) if w[0] < end_day]
                runs = missing_days(windows, clock, need_end)
                if runs:
                    first = min((w[0] for w in windows), default=None)
                    unknown.append(gap_words(PLATFORM_NAMES[plat], runs, first, clock, horizon))
        backs = [returned.get(one["party"])] + [returned_by_number.get(v) for _, v in keys]
        backs = [b for b in backs if b is not None and b["at"] >= h["went"] - 1]   # (an earlier batch's: not this one)
        back_at = max(backs, key=lambda b: b["at"]) if backs else None
        if back_at is not None:
            state = RETURNED
        elif offline:                                     # (no platform account: never 该退样 by this rule)
            state = UNKNOWN
        elif sold_in:
            state = SOLD
        elif elapsed < warn:
            state = NORMAL
        elif elapsed < back:
            state = ASK
        elif not unknown:
            state = RETURN_DUE
        else:
            state = UNKNOWN
        if state != RETURNED:
            keep |= hashed
        why = []
        if h["estimate"] and h["sent"] is not None:
            why.append(f"签收日是估的：{mmdd(bjt_date(h['sent']))} 寄出 + {FOLLOWUP_ESTIMATE_DAYS} 天")
        if state == UNKNOWN and offline:
            why.append(OFFLINE_WHY)
        elif state == UNKNOWN:
            why.append("过了退样日，但" + "；".join(unknown) + "：不能说她没出单")
        elif state in (NORMAL, ASK) and unknown:
            why += unknown
        if state == SOLD and sold_in[-1][0] < clock - timedelta(days=FOLLOWUP_EARLY_DAYS):
            # (a 近 30 天 window: she sells for us and is no return candidate, but the sale may be from before)
            why.append(f"出单的那段 {span(*sold_in[-1])} 从签收前 {(clock - sold_in[-1][0]).days} 天就开始了："
                       "可能是寄样以前卖的")
        if back_at is not None:
            why.append(f"退样单 {mmdd(bjt_date(back_at['at']))}" + (f"（{back_at['status']}）" if back_at["status"] else ""))
        why += sorted(one.get("notes") or ())
        if not one["active"]:
            why.append("达人已停用")
        sold_text = (f"有（{span(*sold_in[-1])}）" if sold_in else "没看到" if unknown else "没有")
        rows.append({"party": one["party"], "deal": one["deals"][0] if one["deals"] else None, "deals": one["deals"],
                     "registered": bool(one["deals"]), "name": one["name"],
                     "own": sorted({v for _, v in keys} | one["own"]), "state": state, "elapsed": elapsed,
                     "clock": clock, "estimate": h["estimate"], "return_on": clock + timedelta(days=back),
                     "orders": len(h["orders"]), "platforms": sorted(platforms), "sold": sold_text,
                     "unknown": unknown, "why": why, "jst": one["jst"]})
    rows.sort(key=lambda r: (FOLLOWUP_STATES.index(r["state"]), -r["elapsed"],
                             r["deal"] if r["deal"] is not None else 10 ** 9, r["name"]))
    for one in lent:                                      # (a loan's offline holder still holds: her windows stay)
        keys = set(one["numbers"])
        for deal_id in one["deals"]:
            keys |= keys_of.get(deal_id, set())
        keep |= {followup_key(k, v) for k, v in keys}
    # what is kept: the windows read, and the windows of the creators who still hold samples (FOLLOWUP_KEEP_DAYS)
    ctx.followup_state = dump_followup_state(read, {k: ws for k, ws in sold.items() if k in keep})

    counts = Counter(r["state"] for r in rows)
    held = len(rows) - counts[RETURNED]
    unregistered = sum(1 for r in rows if not r["registered"] and r["state"] != RETURNED)
    s.data = {"rows": rows, "counts": dict(counts), "held": held, "unregistered": unregistered, "notes": notes,
              "warn": warn, "return": back, "loans": loans}
    jst_read = not any(n.startswith("聚水潭的寄样单这次没读到") for n in notes)
    lent_md = loans_md(s, loans, ctx.ids, p) if loans else None
    if not rows:
        s.md = [("- 除了借样，" if loans else "- ") + "现在没有达人拿着我们的样品（"
                + ("聚水潭里这个子账号的寄样单、" if jst_read else "")
                + "机器人建的寄样单、手动建的单、合作单上的运单号，都没有寄出去的）"]
        s.md += [f"- {n}" for n in notes if n.startswith(("以前的跟进记录", "聚水潭的寄样单", "机器人的消息存档"))]
        if lent_md is not None:
            s.md[1:1] = lent_md[:1]
            s.md += lent_md[1:]
            s.source = LOAN_SOURCE
            loan_line(s, loans, ctx.ids)
        return s
    s.source = ("聚水潭：这个子账号的寄样单（jst samples --mine，只读、不带收件人、核对子账号；待发货、已发货、已签收的，"
                "每页是公司最新的 100 张里这个子账号跟进的达人的，最多读 jst_max_pages 页：更早的单看不到），"
                "一位达人 = 平台 + 抖音号 / 小红书号；号码对得上机器人里登记的达人就写她的合作单号，不然写「未登记」；"
                "线下单（SELF）没有平台号。再加 prm.db：机器人建的寄样单（sample_orders：签收 signed_at、寄出 sent_at）、"
                "手动建的单（hand_samples 里关联到她的；签收只有开着「签收后问一句」时 signed_hellos 记的）、她合作单上的运单号"
                "（shipments：手动建的单 30 天后机器人就忘了，运单号还在合作单上；标了已签收的算签收）；同一个单号、同一个运单号"
                "算一张，时间以聚水潭的为准。一位达人几张单只看签收最晚的那张；没有签收时间按寄出 + "
                f"{FOLLOWUP_ESTIMATE_DAYS} 天估。出单 = 两个平台命令行「近 {30 if want30 else 7} 天」的销量里有她（按她的抖音号 / 小红书号，"
                "登记了的"
                "再加销量那一段认的号码、平台 ID；成交金额或订单数不是 0），窗口到了她签收那天就算"
                + ("（窗口在她签收前一周以上就开始的，说明里写着：可能是寄样以前卖的）；一个平台的近 30 天读不了"
                   "（命令行太旧、没读到、列表没读全）时这次用销量那一段的近 7 天，表上面说一句"
                   if want30 else "") + "；每次读到的窗口和谁出了单记在 "
                f"{FOLLOWUP_STATE}（和报告在一起，只有号码的哈希和日子，留 {FOLLOWUP_KEEP_DAYS} 天）。窗口没盖住签收以后的每一天，"
                "就不说她没出单：过了退样日是「不知道」。已退样 = 她最近一次寄样以后有核验成功的聚水潭退样单（jst.return_order：机器人"
                "建的；手动在聚水潭建的退样单这里看不到）")
    states = "、".join((f"{st} **{counts[st]}**" if st in (RETURN_DUE, ASK) else f"{st} {counts[st]}")
                       for st in FOLLOWUP_STATES[:-1] if counts[st])
    extra = "；".join(x for x in ((f"其中 {unregistered} 位没在机器人里登记" if unregistered else ""),
                                 (f"另有已退样 {counts[RETURNED]} 位" if counts[RETURNED] else "")) if x)
    md = [f"- 拿着我们样品的 **{held}** 位" + (f"（{extra}）" if extra else "")
          + (f"：{states}" if states else "")
          + f"（签收后第 {warn} 天该问一句、第 {back} 天该退样；天数算到 {p.end.astimezone(BJT):%m-%d %H:%M}）"]
    md += [f"- {n}" for n in notes]
    md += ["", "| 状态 | 达人 | 合作单 | 平台 | 寄样单 | 签收 | 签收后 | 退样日 | 出单 | 说明 |",
           "|---|---|---|---|---:|---|---:|---|---|---|"]
    for r in rows:
        name = party_name(r["name"], r["own"], ctx.ids)
        plats = "、".join(PLACE_NAMES.get(x, x) for x in r["platforms"]) or "?"
        deal = "、".join(f"#{d}" for d in r["deals"]) if r["registered"] else "未登记"
        signed = mmdd(r["clock"]) + ("（估）" if r["estimate"] else "")
        days = f"{r['elapsed']} 天" if r["elapsed"] >= 0 else "还没到"
        why = "；".join(r["why"]).replace("|", "｜")
        md.append(f"| {r['state']} | {name} | {deal} | {plats} | {r['orders']} | {signed} | {days} | "
                  f"{mmdd(r['return_on'])} | {r['sold']} | {why} |")
    if lent_md is not None:                               # (借样: its count under the holders', its own table below)
        md[1:1] = lent_md[:1]
        md += lent_md[1:]
        s.source += "。" + LOAN_SOURCE
    s.md = md
    due, ask = [r for r in rows if r["state"] == RETURN_DUE], [r for r in rows if r["state"] == ASK]
    if due or ask:                                        # (the message has a line only when there is something to do)
        head = f"寄样跟进：持样 {held} 位"

        def part(label: str, group: List[dict], names: bool) -> str:
            if not group:
                return ""
            return f"；{label} {len(group)} 位" + (f"（{names_text(group, ctx.ids)}）" if names else "")
        s.line(head + part(RETURN_DUE, due, True) + part(ASK, ask, True),
               head + part(RETURN_DUE, due, True) + part(ASK, ask, False),
               head + part(RETURN_DUE, due, False) + part(ASK, ask, False))
    loan_line(s, loans, ctx.ids)
    return s


def loans_md(s: Section, loans: List[dict], ids: Iterable[str], p: Period) -> List[str]:
    """The loans in the file: the count line (it goes under the holders' one), then their own table (a loan says nothing
    of sales: the holders' columns do not fit it).  ``s.data`` gets them."""
    counts = Counter(r["state"] for r in loans)
    s.data.update(loans=loans, loan_counts=dict(counts))
    states = "、".join((f"{st} **{counts[st]}**" if st in (LOAN_BACK, LOAN_PICTURES) else f"{st} {counts[st]}")
                       for st in LOAN_STATES if counts[st])
    out = [f"- 借样 **{len(loans)}** 笔：{states}（明星工作室借去给艺人拍摄、拍完寄回，不卖货：看拍摄日以后返图没有、"
           f"过了归还日寄回没有，不看出单；天数算到 {p.end.astimezone(BJT):%m-%d %H:%M}）",
           "", f"**{LOAN}**（提的那天、拍摄、归还是她那边在聊天里写的；返图是拍摄那天起她那边发的图片张数）：", "",
           "| 状态 | 达人 | 合作单 | 类型 | 提的那天 | 拍摄 | 归还 | 返图 | 寄回 | 说明 |",
           "|---|---|---|---|---|---|---|---|---|---|"]
    for r in loans:
        cells = [mmdd(d) if d is not None else "—" for d in (r["asked"], r["shoot"], r["ret"])]
        why = "；".join(r["why"]).replace("|", "｜")
        out.append(f"| {r['state']} | {party_name(r['name'], r['own'], ids)} | #{r['deal']} | {LOAN} | "
                   + " | ".join(cells) + f" | {r['pictures_cell']} | {r['back_cell']} | {why} |")
    return out


def loan_line(s: Section, loans: List[dict], ids: Iterable[str]) -> None:
    """The message's line of the loans, only when one is due: 「借样：该寄回 1 笔（<name>）；该返图 1 笔（<name>）」
    (names masked as the holders' line's; shorter forms first given up, like it)."""
    back = [r for r in loans if r["state"] == LOAN_BACK]
    pictures = [r for r in loans if r["state"] == LOAN_PICTURES]
    if not back and not pictures:
        return

    def part(label: str, group: List[dict], names: bool) -> str:
        return (f"{label} {len(group)} 笔" + (f"（{loan_names(group, ids)}）" if names else "")) if group else ""

    def line(*names: bool) -> str:
        return "借样：" + "；".join(x for x in (part(LOAN_BACK, back, names[0]), part(LOAN_PICTURES, pictures, names[1]))
                                  if x)
    s.line(line(True, True), line(True, False), line(False, False))


# ── 6 草稿 (prm.db action_packets) ──────────────────────────────────────────

AUTO_WORDS = {"gate": "门槛自动", "night": "下班时段", "auto_mode": "自动模式", "opening": "开场白到点"}


def draft_outcome(r: dict) -> str:
    """What became of one draft: unchanged / edited / dropped (a person decided), auto (went by itself: ``auto_*``),
    superseded, waiting, failed, no_reply, buyin."""
    status, route = r["status"], r.get("route") or ROUTE_REVIEW
    if status in ("approved", "sending", "sent"):
        if route == ROUTE_AUTO:
            return "auto_gate"
        if route == ROUTE_NIGHT:
            return "auto_auto_mode" if _json(r.get("meta"), {}).get(META_AUTO_MODE) else "auto_night"
        if route == ROUTE_OPENING:
            return "auto_opening"
        return "edited" if r.get("edited") else "unchanged"
    return {"dropped": "dropped", "superseded": "superseded", "pending": "waiting", "executing": "waiting",
            "failed": "failed", "no_reply": "no_reply"}.get(status, status)


def draft_groups(r: dict, kinds: Dict[str, str]) -> List[str]:
    """Which groups one draft counts in: its kind (``MESSAGE_KINDS``), and its tags (开场白, 补发货盘, 直播手卡, 签收后问一句,
    选款链接, 群里, 带平台动作, 机器人自己起的, 短句)."""
    meta = _json(r.get("meta"), {})
    out = [kinds.get(r["kind"], r["kind"] or "其他")]
    out += [label for key, label in DRAFT_TAGS if meta.get(key)]
    if meta.get(META_CHANNEL) == GROUP_CHANNEL:
        out.append("群里")
    if r["tool"] != "message.send":
        out.append("带平台动作")
    if meta.get(META_LANE) == LANE_SYSTEM:
        out.append("机器人自己起的")
    attachments = _json(r.get("attachments"), [])
    if r["tool"] == "message.send" and not attachments and 0 < len(str(r.get("text") or "")) <= SHORT_LINE:
        out.append(f"短句（{SHORT_LINE} 字以内）")
    return out


def section_drafts(ctx: Ctx) -> Section:
    s = Section("drafts")
    p = ctx.period
    rows = ctx.rows("SELECT * FROM action_packets WHERE created_at >= ? AND created_at < ?", (p.t0, p.t1))
    buyin = [r for r in rows if r["tool"] == "buyin.reply"]
    # (到样跟进名单's lines: the admin's 「跟进 N」 in WeChat, no draft of the Mac's: no part of these numbers)
    rows = [r for r in rows if r["tool"] != "buyin.reply" and r.get("route") != ROUTE_FOLLOWUP]
    kinds = message_kinds()
    outcomes = Counter(draft_outcome(r) for r in rows)
    autos = sum(v for k, v in outcomes.items() if k.startswith("auto_"))
    decided = outcomes["unchanged"] + outcomes["edited"] + outcomes["dropped"]
    groups: Dict[str, Counter] = {}
    for r in rows:
        o = draft_outcome(r)
        for g in draft_groups(r, kinds):
            groups.setdefault(g, Counter())[o] += 1
    wrong = sum(1 for r in rows if r.get("wrong"))
    in_wechat = Counter()
    if ctx.has_table("wechat_reviews"):
        for w in ctx.rows("SELECT decision FROM wechat_reviews WHERE answered_at >= ? AND answered_at < ?", (p.t0, p.t1)):
            if w["decision"]:
                in_wechat[w["decision"]] += 1
    share = pct(outcomes["unchanged"], decided)
    s.data = {"made": len(rows), "outcomes": dict(outcomes), "decided": decided, "share": share, "auto": autos,
              "groups": {g: dict(c) for g, c in groups.items()}, "wrong": wrong, "buyin": len(buyin),
              "in_wechat": dict(in_wechat)}
    s.source = ("prm.db 的 action_packets：created_at 在这一周的草稿（百应私信的另数）；原样发 = 人点了发送、没改字；"
                "原样率 = 原样发 ÷（原样发 + 改了再发 + 不发），只算人做了决定的；自动发 = 门槛自动、下班时段、自动模式、"
                "开场白到点自动发（route auto / night / opening）；类别是起草时 worker 给的 kind，加上几个标签")
    ranked = []
    for g, c in groups.items():
        n = c["unchanged"] + c["edited"] + c["dropped"]
        if n >= KIND_MIN_DECIDED:
            ranked.append((c["unchanged"] / n, n, g, c["unchanged"]))
    ranked.sort(key=lambda x: (-x[0], -x[1], x[2]))
    best = "，".join(f"{g} {u}/{n}" for _, n, g, u in ranked[:KINDS_IN_MESSAGE])
    auto_text = f"；自动发 {autos}" if autos else ""
    main = (f"草稿：{len(rows)} 份；人决定的 {decided} 份里原样发 {outcomes['unchanged']}（{share}）、"
            f"改了 {outcomes['edited']}、不发 {outcomes['dropped']}{auto_text}")
    s.line(main + (f"；原样率高的：{best}" if best else ""), main,
           f"草稿：{len(rows)} 份，原样率 {share}")
    md = [f"- 这一周写了 **{len(rows)}** 份草稿" + (f"（另有百应私信的 {len(buyin)} 份）" if buyin else ""),
          f"- 人做了决定的 {decided} 份：原样发 **{outcomes['unchanged']}**、改了再发 {outcomes['edited']}、"
          f"不发 {outcomes['dropped']}；原样率 **{share}**",
          f"- 自动发出 {autos} 份（" + (joined((AUTO_WORDS[k[5:]], outcomes[k]) for k in
                                         ("auto_gate", "auto_night", "auto_auto_mode", "auto_opening")) or "没有") + "）",
          f"- 被她的新消息顶掉 {outcomes['superseded']}、还在等 {outcomes['waiting']}、没发出去 {outcomes['failed']}、"
          f"不用回 {outcomes['no_reply']}" + (f"；标为发错了 {wrong}" if wrong else "")]
    if in_wechat:
        md.append("- 在管理员微信里决定的：" + joined(((WECHAT_DECISIONS.get(k, k), v) for k, v in in_wechat.items())))
    md += ["", "每一类的原样率（只算人做了决定的；一份草稿可以在几类里）：", "",
           "| 类别 | 写了 | 人决定 | 原样发 | 改了 | 不发 | 原样率 | 自动发 |", "|---|---:|---:|---:|---:|---:|---:|---:|"]
    for g, c in sorted(groups.items(), key=lambda kv: (-sum(kv[1].values()), kv[0])):
        n = c["unchanged"] + c["edited"] + c["dropped"]
        a = sum(v for k, v in c.items() if k.startswith("auto_"))
        md.append(f"| {g} | {sum(c.values())} | {n} | {c['unchanged']} | {c['edited']} | {c['dropped']} | "
                  f"{pct(c['unchanged'], n)} | {a} |")
    s.md = md
    return s


WECHAT_DECISIONS = {"send": "发原稿", "edit": "改了发", "drop": "不发", "execute": "执行"}


# ── 5 销量 (the two platform CLIs, read only) ───────────────────────────────

def worker_settings(ctx: Ctx) -> dict:
    path = ctx.cfg.get("worker_config") or ""
    if not path:
        raise Unread("没配 worker 的 config.json：不知道平台命令行在哪")
    try:
        raw = json.loads(Path(path).read_text(encoding="utf-8-sig"))
    except OSError:
        raise Unread("读不了 worker 的 config.json") from None
    except ValueError:
        raise Unread("worker 的 config.json 不是 JSON") from None
    if not isinstance(raw, dict):
        raise Unread("worker 的 config.json 不是一个对象")
    return raw


def stop_reason(plat, run) -> str:
    """Why a platform command gave nothing (its exit code as the worker reads it; never an id: long digit runs hidden)."""
    said = " ".join(str(run.stderr or "").split())
    if run.error:
        return _DIGITS.sub("〈数字〉", str(run.error))[:120]
    if run.stopped == "timeout":
        return "命令超时，被停下了"
    if "[CDP_UNREACHABLE]" in said or "[NO_BROWSER]" in said:
        return "调试 Chrome 连不上（没开，或者端口不对）"
    if "[IDENTITY_UNVERIFIABLE]" in said:
        return "核对不了调试 Chrome 里登录的是哪家店（多半是罗盘 / 抖店掉登录了）"
    verdict = plat._EXIT_VERDICT.get(run.exit_code)
    if verdict:
        return plat.VERDICTS[verdict]
    if run.exit_code == 2:
        return "命令行说参数不对（退出码 2）：多半是命令行太旧，没有这个命令"
    meaning = plat.EXIT_CODES.get(run.exit_code, "")
    first = re.sub(r"\d{6,}", "〈数字〉", said)[:100]
    return f"退出码 {run.exit_code}" + (f"（{meaning}）" if meaning else "") + (f"：{first}" if first else "")


CLI_NAMES = {**PLATFORM_NAMES, "jst": "聚水潭"}


def run_platform(ctx: Ctx, platform: str, tail_args: List[str], pause: Optional[float] = None) -> dict:
    """One read-only command of a platform CLI, the way the worker runs one (``platforms.config`` of the worker's
    config.json, its node, folder, environment and preview timeout) under the platform CLI lock
    (``<relay_home>/platform/cli.lock``, waited for ``cli_lock_wait_seconds``; taken for this one command).  Its JSON,
    or Unread why not.  ``pause``: seconds waited before it whatever ran before (聚水潭's ``samples``, as the worker
    does: called too fast it answers an empty list); else PLATFORM_GAP_SEC after an earlier platform command."""
    plat = platforms_module()
    pcfg = plat.config(worker_settings(ctx))
    if platform not in pcfg["dirs"]:
        why = pcfg["missing"].get(platform)
        raise Unread(f"命令行用不了：{why[:60]}" if why else
                     f"这台电脑没配{CLI_NAMES[platform]}命令行（worker 的 config.json 的 platforms.{platform}）")
    if pause is not None:
        ctx.sleep(pause)
    elif ctx._platforms_used:
        ctx.sleep(PLATFORM_GAP_SEC)
    ctx._platforms_used = True
    argv = [pcfg["node"], plat.CLI_FILES[platform], *tail_args]
    lock = plat.CliLock(Path(ctx.cfg["relay_home"]) / "platform" / "cli.lock", wait=float(ctx.cfg["cli_lock_wait_seconds"]))
    runner = ctx.runner or plat.run_cli
    try:
        with lock:
            run = runner(argv, pcfg["dirs"][platform], timeout=pcfg.get("preview_timeout_sec", 300),
                         env=plat.cli_env(pcfg))
    except TimeoutError:
        raise Unread(f"平台命令行的锁 {ctx.cfg['cli_lock_wait_seconds']} 秒没等到（worker 的平台命令在跑）") from None
    except plat.oscompat.LockUnavailable:
        raise Unread("这台电脑上拿不了平台命令行的锁：什么都没跑") from None
    data = plat.parse_json(run.stdout) if run.exit_code == 0 and not run.error and not run.stopped else None
    if not isinstance(data, dict):
        raise PlatformStop(stop_reason(plat, run) if (run.exit_code or run.error or run.stopped) else "命令没有输出 JSON",
                           run.exit_code)
    return data


DY_WINDOW_30 = "--window=last30"           # dy compass talent-list's 近30天 (douyin-engineering 197cead and later)


def dy_argv(ctx: Ctx, pcfg_shop: str, days: int = 7) -> List[str]:
    """``dy compass talent-list``'s arguments: its 近7天 (the command line's default), or with ``days`` 30 the same
    arguments and ``--window=last30``."""
    shop = [f"--expect-shop-id={pcfg_shop}"] if pcfg_shop else []
    return ["compass", "talent-list", f"--max-pages={ctx.cfg['dy_max_pages']}", *shop,
            *([DY_WINDOW_30] if days == 30 else [])]


XHS_ARGS = ["trade-data", "--view=cps", "--sections=distributors", "--date=recent_7", "--all", "--page-size=200",
            "--max-pages=5"]
XHS_ARGS_30 = [("--date=recent_30" if a == "--date=recent_7" else a) for a in XHS_ARGS]   # (the same, 近30天)


def _metric(metrics: dict, key: str) -> Tuple[Optional[int], str]:
    m = metrics.get(key) if isinstance(metrics.get(key), dict) else {}
    value = m.get("value")
    ok = isinstance(value, int) and not isinstance(value, bool)
    return (value if ok else None), str(m.get("text") or "")


def dy_rows(data: dict) -> dict:
    """``dy compass talent-list``'s answer as the report's rows (``{name, account, uid, gmv, gmv_text, orders,
    refund}``, money in fen), its window, whether the list is complete and ``count``, the platform's own count of rows
    (its ``total``; None when it gives none).  Unread when it is not that shape."""
    rows = data.get("rows")
    if not isinstance(rows, list):
        raise Unread("抖音命令行的回答格式不对（没有 rows）")
    columns = [c for c in data.get("columns") or [] if isinstance(c, dict)]
    order_key = next((str(c.get("indicator")) for c in columns if "订单" in str(c.get("label") or "")), "")
    labels = {str(c.get("indicator")): str(c.get("label") or "") for c in columns}
    out = []
    for r in rows:
        if not isinstance(r, dict):
            continue
        metrics = r.get("metrics") if isinstance(r.get("metrics"), dict) else {}
        gmv, gmv_text = _metric(metrics, "pay_gmv")
        refund, _ = _metric(metrics, "refund_success_gmv")
        orders = _metric(metrics, order_key)[0] if order_key else None
        out.append({"name": str(r.get("name") or ""), "account": str(r.get("awemeId") or ""),
                    "uid": str(r.get("authorId") or ""), "gmv": gmv, "gmv_text": gmv_text, "orders": orders,
                    "refund": refund})
    window = data.get("window") if isinstance(data.get("window"), dict) else {}
    count = _count(data.get("total"))
    return {"rows": out, "window": (str(window.get("begin") or ""), str(window.get("end") or "")),
            "complete": _complete(data.get("complete") is not False, out, count), "count": count,
            "orders_label": labels.get(order_key, "") if order_key else "",
            "gmv_label": labels.get("pay_gmv") or "成交金额"}


def _fen(value) -> Optional[int]:
    if isinstance(value, bool) or not isinstance(value, (int, float)):
        return None
    return int(round(float(value) * 100))


def _count(value) -> Optional[int]:
    if isinstance(value, bool) or not isinstance(value, (int, float)):
        return None
    return int(value)


def _complete(flag: bool, rows: list, count: Optional[int]) -> bool:
    """Is the list read whole?  The command line's own word, or the rows read are at least the platform's own count of
    rows (``count``; 2026-11-21: 22 rows read of the 22 the platform counted came out as 「列表没读全」 because the command
    line's flag was false).  An unknown count leaves the flag as it is."""
    return bool(flag) or (count is not None and count >= 0 and len(rows) >= count)


def xhs_rows(data: dict) -> dict:
    """``xhs trade-data --view cps --sections distributors``' answer as the report's rows (money in fen); ``count``: the
    platform's own count of rows (the block's ``paging.count``; None when it gives none)."""
    sections = data.get("sections") if isinstance(data.get("sections"), list) else []
    section = next((x for x in sections if isinstance(x, dict) and x.get("name") == "distributors"), None)
    blocks = section.get("blocks") if isinstance(section, dict) and isinstance(section.get("blocks"), list) else []
    block = blocks[0] if blocks and isinstance(blocks[0], dict) else None
    if block is None or not isinstance(block.get("rows"), list):
        raise Unread("小红书命令行的回答格式不对（没有买手列表 distributors）")
    out = []
    for r in block["rows"]:
        if not isinstance(r, dict):
            continue
        out.append({"name": str(r.get("nickName") or ""), "account": str(r.get("redId") or ""),
                    "uid": str(r.get("userId") or ""), "gmv": _fen(r.get("payGmv")),
                    "gmv_text": "" if r.get("payGmv") is None else str(r.get("payGmv")), "orders": _count(r.get("payPkgCnt")),
                    "refund": _fen(r.get("payRefundAmt"))})
    date = data.get("date") if isinstance(data.get("date"), dict) else {}
    window = date.get("window") if isinstance(date.get("window"), dict) else {}
    paging = block.get("paging") if isinstance(block.get("paging"), dict) else {}
    count = _count(paging.get("count"))
    return {"rows": out, "window": (str(window.get("start") or ""), str(window.get("end") or "")),
            "complete": _complete(data.get("complete") is not False and paging.get("complete") is not False, out, count),
            "count": count, "orders_label": "支付订单数", "gmv_label": "支付金额"}


def mark_ours(ctx: Ctx, platform: str, rows: List[dict]) -> Optional[bool]:
    """Each row's ``deals`` (our deals she is in, by her account / platform id; [] when none); False when who is ours
    could not be read (the database)."""
    ours = ctx.ours()
    for r in rows:
        ctx.ids.update(v for v in (r["account"], r["uid"]) if v)
    if ours is None:
        for r in rows:
            r["deals"] = None
        return False
    for r in rows:
        deals = set(ours[platform].get(r["account"].lower(), set())) if r["account"] else set()
        deals |= ours[platform + "_uid"].get(r["uid"], set()) if r["uid"] else set()
        r["deals"] = sorted(deals)
    return True


def sales_part(ctx: Ctx, platform: str, days: int = 7) -> dict:
    """One platform's last 7 days (``days`` 30: its last 30, for the follow-up): rows, totals, the top ``top`` by
    成交金额, ours and not ours.  Unread on a stop."""
    plat = platforms_module()
    if platform == "dy":
        shop = plat.config(worker_settings(ctx)).get("dy_expect_shop_id") or ""
        got = dy_rows(run_platform(ctx, "dy", dy_argv(ctx, shop, days)))
        got["shop_checked"] = bool(shop)
    else:
        got = xhs_rows(run_platform(ctx, "xhs", list(XHS_ARGS_30 if days == 30 else XHS_ARGS)))
        got["shop_checked"] = None
    rows = got["rows"]
    known = mark_ours(ctx, platform, rows)
    rows.sort(key=lambda r: (r["gmv"] is None, -(r["gmv"] or 0)))
    valued = [r for r in rows if r["gmv"] is not None]
    total = sum(r["gmv"] for r in valued)
    ours = [r for r in valued if r.get("deals")]
    got.update(total=total, people=len(rows), unvalued=len(rows) - len(valued), refunds=sum(r["refund"] or 0 for r in rows),
               ours_people=len([r for r in rows if r.get("deals")]), ours_total=sum(r["gmv"] for r in ours),
               known=known, top=rows[:ctx.cfg["top"]])
    return got


def section_sales(ctx: Ctx) -> Section:
    s = Section("sales")
    s.source = ("两个平台命令行的「近 7 天」（平台自己的窗口：一般是昨天往前 7 天，不一定正好是上面那一周）："
                "抖音 = 罗盘「合作达人」（dy compass talent-list，按成交金额排）；小红书 = 数据中心「买手数据」的买手列表"
                "（xhs trade-data --view cps --sections distributors --date recent_7）；「我们的」= 达人的抖音号 / 小红书号 / "
                "平台 ID 在机器人的合作单记录里（寄样单、专属佣金、关联的抖音号…），其余是老板那边的")
    parts, read = {}, 0
    for platform in ("dy", "xhs"):
        name = PLATFORM_NAMES[platform]
        try:
            parts[platform] = got = ctx.sales(platform)
            read += 1
        except Unread as e:
            parts[platform] = {"why": str(e)}
            s.line(unread_line(name, str(e)))
            s.md.append(f"### {name}\n\n{name}没读到：{e}\n")
            continue
        except Exception as e:                            # (one platform's surprise never stops the other)
            parts[platform] = {"why": f"{type(e).__name__}"}
            s.line(unread_line(name, f"出错了（{type(e).__name__}）"))
            s.md.append(f"### {name}\n\n{name}没读到：出错了（{type(e).__name__}）\n")
            continue
        begin, end = got["window"]
        window = f"{begin[5:]}～{end[5:]}" if begin and end else "近7天"
        known = got["known"] is not False
        ours = (f"；我们的 {got['ours_people']} 位 {yuan(got['ours_total'])}（{pct(got['ours_total'], got['total'])}）"
                if known else "；分不出哪些是我们的（数据库没读到）")
        top3 = "、".join(f"{clean_name(r['name'], ctx.ids, NAME_CHARS)} "
                        f"{yuan(r['gmv']) if r['gmv'] is not None else (r['gmv_text'][:10] or '—')}"
                        + ("（我们）" if r.get("deals") else "") for r in got["top"][:TOP_IN_MESSAGE])
        head = f"{name}近7天（{window}）：{got['people']} 位成交 {yuan(got['total'])}"
        s.line(head + ours + (f"；前 {min(TOP_IN_MESSAGE, len(got['top']))}：{top3}" if top3 else ""), head + ours, head)
        s.md += _sales_md(ctx, name, got, window)
    s.data = {k: ({kk: vv for kk, vv in v.items() if kk not in ("rows", "top")} if "why" not in v else v)
              for k, v in parts.items()}
    s.data["top"] = {k: [{"name": r["name"], "gmv": r["gmv"], "deals": r.get("deals")} for r in v.get("top", [])]
                     for k, v in parts.items()}
    if not read:
        raise Unread("；".join(f"{PLATFORM_NAMES[k]}：{v['why']}" for k, v in parts.items()))
    return s


def _sales_md(ctx: Ctx, name: str, got: dict, window: str) -> List[str]:
    known = got["known"] is not False
    lines = [f"### {name}（{window}）", "",
             f"- {got['people']} 位达人 / 买手成交 **{yuan(got['total'], True)}**，退款 {yuan(got['refunds'], True)}",
             (f"- 我们合作单上的 {got['ours_people']} 位：{yuan(got['ours_total'], True)}（{pct(got['ours_total'], got['total'])}）；"
              f"老板那边的 {got['people'] - got['ours_people']} 位：{yuan(got['total'] - got['ours_total'], True)}")
             if known else "- 分不出哪些是我们的：机器人的数据库没读到"]
    if got["unvalued"]:
        lines.append(f"- {got['unvalued']} 位的金额是平台写成的文字（像「1.2万」），没算进合计")
    if not got["complete"]:
        listed = got.get("count")                         # (the platform's own count of rows; ``total`` is money)
        lines.append(f"- 列表没读全（平台说一共 {listed} 位）：合计只是读到的那些" if isinstance(listed, int) and listed >= 0
                     else "- 列表没读全：合计只是读到的那些")
    if got.get("shop_checked") is False:
        lines.append("- worker 的 config.json 没配 dy_expect_shop_id：没核对登录的是哪家店")
    orders_label = got.get("orders_label") or "订单"
    lines += ["", f"| 名次 | 达人 | 号码（后几位） | {got['gmv_label']} | {orders_label} | 退款 | 合作单 |",
              "|---:|---|---|---:|---:|---:|---|"]
    for i, r in enumerate(got["top"], 1):
        gmv = yuan(r["gmv"], True) if r["gmv"] is not None else (clean_name(r["gmv_text"], ctx.ids, 12)
                                                                  if r["gmv_text"] else "—")
        deal = ("、".join(f"#{d}" for d in r["deals"]) if r.get("deals") else "老板那边的") if r.get("deals") is not None \
            else "?"
        lines.append(f"| {i} | {clean_name(r['name'], ctx.ids)} | {tail(r['account']) or '—'} | {gmv} | "
                     f"{r['orders'] if r['orders'] is not None else '—'} | "
                     f"{yuan(r['refund'], True) if r['refund'] is not None else '—'} | {deal} |")
    if not got["top"]:
        lines.append("| — | （这 7 天没有成交） | | | | | |")
    lines.append("")
    return lines


# ── the report ──────────────────────────────────────────────────────────────

BUILDERS = {"invites": section_invites, "friends": section_friends, "deals": section_deals,
            "samples": section_samples, "followup": section_followup, "sales": section_sales, "drafts": section_drafts}
DEGRADE = ("sales", "drafts", "followup", "deals", "invites", "friends", "samples")   # who gives up words first
QUIET_UNREAD = ("followup",)               # its 「没读到」 stays in the file: the message has its line only when it is due
DROPPABLE = ("followup",)                  # still too long once every section is at its shortest: this line goes first


def build_section(ctx: Ctx, name: str) -> Section:
    try:
        return BUILDERS[name](ctx)
    except Unread as e:
        return Section(name).unread(str(e))
    except Exception as e:                                # (a section's surprise: it alone is not read)
        return Section(name).unread(f"出错了（{type(e).__name__}）")


def build_sections(ctx: Ctx) -> List[Section]:
    return [build_section(ctx, name) for name in ctx.cfg["sections"]]


def file_name(period: Period) -> str:
    return f"weekly-{period.key}.md"


# (section, the number's keys in its data, the label, the key of a note after the number or "").  The last step is the
# week's sample orders of both kinds: the bot's own and the ones made by hand (2026-11-21: with only the bot's, a week of
# hand-made orders read 「建寄样单 0」).
FUNNEL = (("invites", ("week", "sent"), "发卡", ""), ("invites", ("week", "replies"), "回复", ""),
          ("friends", ("linked",), "关联微信", ""), ("deals", ("new",), "新合作单", ""),
          ("samples", ("orders",), "寄样单", "orders_split"))


def funnel(sections: List[Section]) -> str:
    """The week's funnel in one line (``FUNNEL``: cards → replies → WeChat friends linked → new deals → sample orders,
    who made them when that matters), "?" for a step whose section was not read; "" when no step's section is in the
    report."""
    by = {s.name: s for s in sections}
    steps = []
    for name, path, label, note in FUNNEL:
        if name not in by:
            continue
        value = by[name].data if by[name].ok else None
        for key in path:
            value = value.get(key) if isinstance(value, dict) else None
        said = by[name].data.get(note) if note and by[name].ok and isinstance(value, int) else ""
        steps.append(f"{label} {value if isinstance(value, int) else '?'}{said if isinstance(said, str) else ''}")
    return ("漏斗：" + " → ".join(steps)) if steps else ""


def message(sections: List[Section], period: Period, fname: str, ids: Iterable[str] = (),
            limit: int = MESSAGE_MAX) -> str:
    """The short form for the admin's WeChat: a head, one or two lines a section (or 「××没读到：原因」; not for
    ``QUIET_UNREAD``), the file's name.  At most ``limit`` characters: sections give up their longer variants (``DEGRADE``
    order), then the ``DROPPABLE`` lines go, then the end is cut (the funnel line, the first, stays)."""
    ids = list(ids)
    head = f"周报 {period.label}（北京时间）"
    foot = f"详细见 {fname}"
    entries = []                                          # [section name, variants, chosen index]
    line = funnel(sections)
    if line:
        entries.append(["funnel", [line], 0])
    for s in sections:
        if not s.ok:
            if s.name not in QUIET_UNREAD:
                entries.append([s.name, [unread_line(s.title, s.why)], 0])
            continue
        for variants in s.lines:
            entries.append([s.name, variants, 0])

    def text() -> str:
        body = [scrub(e[1][e[2]], ids) for e in entries]
        return "\n".join([head, *body, foot])

    out = text()
    for name in DEGRADE * 3:
        if len(out) <= limit:
            break
        for e in entries:
            if e[0] == name and e[2] < len(e[1]) - 1 and len(out) > limit:
                e[2] += 1
                out = text()
    if len(out) > limit and any(e[0] in DROPPABLE for e in entries):
        entries[:] = [e for e in entries if e[0] not in DROPPABLE]
        out = text()
    if len(out) > limit:
        out = out[:limit - 1] + "…"
    return out


def markdown(sections: List[Section], period: Period, now: datetime, ids: Iterable[str] = ()) -> str:
    ids = list(ids)
    lines = [f"# 周报 {period.key}（{period.start:%Y-%m-%d %H:%M} ～ {period.end:%Y-%m-%d %H:%M}，北京时间）", "",
             f"生成于 {now.astimezone(BJT):%Y-%m-%d %H:%M}。「这一周」= 从 {period.start:%m-%d %H:%M} 起、"
             f"到 {period.end:%m-%d %H:%M} 以前（不含）；「现在」= 生成这一刻。只读，没有改任何东西。", ""]
    unread = [s for s in sections if not s.ok]
    if funnel(sections):
        lines += [f"**{funnel(sections)}**（这一周：发出的卡、回复的达人、登记并关联的微信、新开的合作单、寄样单（机器人建的和手动建的））",
                  ""]
    if unread:
        lines += ["没读到的：" + "；".join(f"{s.title}（{s.why}）" for s in unread), ""]
    for n, s in enumerate(sections, 1):
        lines += [f"## {n}. {s.title}", ""]
        if not s.ok:
            lines += [f"{s.title}没读到：{s.why}", ""]
            continue
        if s.source:
            lines += [f"> 数从哪来：{s.source}", ""]
        lines += [*s.md, ""]
    lines += ["---", "",
              "号码只写最后几位，没有手机号、微信号、地址和 UID；达人的名字照平台上的昵称。这份文件只在这台电脑上（0600）。", ""]
    return scrub("\n".join(lines), ids)


REPLACE_TRIES, REPLACE_PAUSE_SEC = 5, 0.2
O_BINARY = getattr(os, "O_BINARY", 0)


def write_private(path: Path, text: str) -> None:
    """The report file (0600; the same bytes on macOS and Windows: ``O_BINARY``, ``newline="\\n"``), written next to it
    and moved into place (a file held by an editor or a virus scanner on Windows: tried again a few times)."""
    path.parent.mkdir(parents=True, exist_ok=True)
    try:
        os.chmod(str(path.parent), 0o700)
    except OSError:
        pass
    part = path.with_name(path.name + ".part")
    fd = os.open(str(part), os.O_WRONLY | os.O_CREAT | os.O_TRUNC | O_BINARY, 0o600)
    with os.fdopen(fd, "w", encoding="utf-8", newline="\n") as f:
        f.write(text)
    os.chmod(str(part), 0o600)
    for attempt in range(REPLACE_TRIES):
        try:
            os.replace(str(part), str(path))
            return
        except PermissionError:
            if attempt == REPLACE_TRIES - 1:
                raise
            time.sleep(REPLACE_PAUSE_SEC)


def default_teller(worker_config: str) -> Optional[Callable[[str], tuple]]:
    """``tell(text) -> (told, why not)`` through the bot (POST /relay/notify) with the invite tool's ``admin_teller``;
    None when there is no worker config.json to find the bot by."""
    if not worker_config:
        return None

    def tell(text: str) -> tuple:
        try:
            invite = invite_module()
        except Unread as e:
            return False, str(e)
        teller = invite.admin_teller(worker_config, TELL_SOURCE)
        return teller(text) if teller else (False, "没有 worker 的 config.json")
    return tell


def run_report(cfg: dict, period: Period, *, now: datetime, tell: bool = True, teller=None, runner=None,
               sleep: Callable[[float], None] = time.sleep, out=None, err=None) -> int:
    out = sys.stdout if out is None else out
    err = sys.stderr if err is None else err
    ctx = Ctx(cfg, period, now, runner=runner, sleep=sleep)
    try:
        sections = build_sections(ctx)
    finally:
        ctx.close()
    fname = file_name(period)
    path = Path(cfg["dest"]) / fname
    code = EXIT_OK
    written = ""
    try:
        write_private(path, markdown(sections, period, now, ctx.ids))
        written = str(path)
    except OSError as e:
        code = EXIT_FAILED
        print(f"周报文件没写成：{e.strerror or e}", file=err)
    if ctx.followup_state is not None:                   # (the follow-up read prm.db: what it keeps for next week)
        try:
            write_private(Path(cfg["dest"]) / FOLLOWUP_STATE,
                          json.dumps(ctx.followup_state, ensure_ascii=False, sort_keys=True) + "\n")
        except OSError as e:                              # (never stops the report: next week reads what is there)
            print(f"寄样跟进的记录没写成：{e.strerror or e}", file=err)
    text = message(sections, period, fname if written else "（报告文件没写成）", ctx.ids)
    read = [s for s in sections if s.ok]
    print(f"周报 {period.key}（{period.label}）：{len(read)}/{len(sections)} 段读到了"
          + ("" if len(read) == len(sections) else "；没读到：" + "、".join(s.title for s in sections if not s.ok))
          + (f"；写在 {written}" if written else "") + f"；微信那条 {len(text)} 字", file=out)
    if not tell:
        print("没发微信（--no-tell）", file=out)
        return code
    if teller is None:
        print("没告诉管理员：没配 worker 的 config.json（worker_config）", file=err)
        return code or EXIT_NOT_TOLD
    try:
        ok, why = teller(text)
    except Exception as e:                                # (telling never raises: the file is there)
        ok, why = False, f"{type(e).__name__}"
    if ok:
        print("已发到管理员微信", file=out)
        return code
    print(f"没告诉管理员：{str(why)[:200]}", file=err)
    return code or EXIT_NOT_TOLD


def followup_markdown(section: Section, period: Period, ids: Iterable[str] = ()) -> str:
    """The follow-up section alone (``--followup``): its heading with the time it counts to, where the numbers come
    from, its lines; ``scrub``-ed as the file is."""
    lines = [f"## {section.title}（截至 {period.end.astimezone(BJT):%Y-%m-%d %H:%M}，北京时间）", ""]
    if not section.ok:
        lines += [f"{section.title}没读到：{section.why}", ""]
    else:
        if section.source:
            lines += [f"> 数从哪来：{section.source}", ""]
        lines += [*section.md, ""]
    lines += ["只看了一眼：跟进记录没改，没告诉管理员。", ""]
    return scrub("\n".join(lines), list(ids))


def run_followup(cfg: dict, period: Period, *, now: datetime, runner=None, sleep: Callable[[float], None] = time.sleep,
                 out=None) -> int:
    """``--followup``: the follow-up section of the same sources (prm.db, the two platform CLIs read only, the state
    file) printed; the state file is not written, no report file, nobody told.  Always 0 (what it could not read, it
    says)."""
    out = sys.stdout if out is None else out
    ctx = Ctx(cfg, period, now, runner=runner, sleep=sleep)
    try:
        section = build_section(ctx, "followup")
    finally:
        ctx.close()
    print(followup_markdown(section, period, ctx.ids), file=out)
    return EXIT_OK


# ── the command line ────────────────────────────────────────────────────────

def _utf8_stdio() -> None:
    for stream in (sys.stdout, sys.stderr):
        if hasattr(stream, "reconfigure"):
            try:
                stream.reconfigure(encoding="utf-8", errors="replace")
            except (OSError, ValueError):
                pass


def main(argv=None, *, now: Optional[datetime] = None, teller_for=default_teller, runner=None,
         sleep: Callable[[float], None] = time.sleep, out=None, err=None) -> int:
    out = sys.stdout if out is None else out
    err = sys.stderr if err is None else err
    parser = argparse.ArgumentParser(prog="weekly.py", description="webot 的每周周报")
    sub = parser.add_subparsers(dest="command")
    p_run = sub.add_parser("run", help="做一份周报，发到管理员微信")
    p_run.add_argument("--config", required=True, help="周报的配置（JSON，照 tools/report/config.example.json）")
    which = p_run.add_mutually_exclusive_group()
    which.add_argument("--week", help="哪一周（ISO 周，像 2026-W46）；不写是上一个整周")
    which.add_argument("--days", type=int, help="到现在为止的 N 天（1–366）")
    p_run.add_argument("--no-tell", action="store_true", help="只写文件，不发微信")
    p_run.add_argument("--followup", action="store_true",
                       help="只看「寄样后跟进」那张表（印出来，天数算到现在；不写文件、不改跟进记录、不发微信）")
    try:
        args = parser.parse_args(argv)
    except SystemExit as e:
        return EXIT_USAGE if e.code else EXIT_OK
    if args.command != "run":
        parser.print_help(file=err)
        return EXIT_USAGE
    moment = (now or datetime.now(BJT)).astimezone(BJT)
    try:
        cfg = load_config(args.config)
        if args.followup and args.week is None and args.days is None:
            period = period_of(moment, days=7)            # (on demand: counted to now)
        else:
            period = period_of(moment, week=args.week, days=args.days)
    except ConfigError as e:
        print(f"周报的配置不对：{e}", file=err)
        return EXIT_USAGE
    if args.followup:
        return run_followup(cfg, period, now=moment, runner=runner, sleep=sleep, out=out)
    return run_report(cfg, period, now=moment, tell=not args.no_tell,
                      teller=None if args.no_tell else teller_for(cfg["worker_config"]), runner=runner, sleep=sleep,
                      out=out, err=err)


if __name__ == "__main__":
    _utf8_stdio()
    sys.exit(main())
