"""Where the agent's things are, and its settings: the ``agent`` section of the worker's config.json.

    "agent": {
      "provider": {"protocol": "openai", "base_url": "https://api.deepseek.com", "key_file": "…", "model": "deepseek-flash",
                   "vision": true, "thinking": "default", "proxy": "none", "timeout_sec": 120, "max_tokens": 16000,
                   "thinking_budget": 0, "temperature": null, "prompt_cache": true, "background_thinking": ""},
      "max_steps": 40,            # model requests in one turn of the operator
      "workspace": "",            # the work folder; empty = <home>/agent/workspace
      "preview_minutes": 30,      # how long a proposal may wait for 「执行」
      "keep_days": 14,            # trajectories older than this are deleted
      "deck_writes": "off",       # filling an agency's ONLINE slides deck (slides.py reads it itself): "on" only after the
                                  # write tools were tried on a practice deck; reading a deck works either way
      "ships_minutes": 20,        # how often the WeChat door asks 聚水潭 which parcels left / were signed for (ships.py
                                  # reads and clamps it itself: 0 = never, else 5–240)
      "site_poll_minutes": 0,     # picking-site submissions: 0 = off, else 1–240 minutes
      "site_tiers": {"dy": {"low_max_sales": 250000, "low_items": 3}},  # configurable link tiers and item limits
      "heartbeat_sec": 120,      # read-only relay keepalive during a slow model turn; 0 or a negative value disables
      "auto_expire_send_hours": 4,  # pure-send cards become stale after this long; 0 disables only this earlier cleanup
      "operator_coalesce_sec": 4.0,  # operator text/picture/file burst window; approval and switch commands never wait
      "concurrency": {"chat_workers": 3, "tool_workers": 4, "enable_async_operator": True},
      "auto_ack": {"text": "…", "cooldown_sec": 1800, "kinds": ["image", "file"],
                    "keywords": ["手卡", "提报"], "ignore_short_patterns": ["^谢谢[～~]*$"]},
      "continue_on_unverified_independent": true,  # one 「执行」: an item the platform took but could not read back does not
                                  # stop the card's items that do not build on it (another product, another creator); false = stop
      "signed_hello_skip_days": 7,     # a signed-for parcel: no 「收到了吗」 when her linked chat already shows cards, a link /
                                  # 口令 or her own word of it in these days (0 = always ask as before)
      "ship_candidate_groups": 2,      # a parcel whose creator has no dossier: this many chats of the most recently active
      "ship_candidate_recent": 50,     # ``ship_candidate_recent`` whose names look like her nickname go to the operator (0 = none)
      "platform_alert_hours": 2,       # a platform whose login is lost is told to the operator once in this many hours
      "platform_probe_minutes": 10,    # how often a platform that is down is asked again (read only; 0 = only by what the looks see)
      "read_cache_sec": 45,            # orders / her_orders / returns / products: the same question within these seconds is
                                  # answered from memory (readcache.py; cleared whenever something is carried out; 0 = off)
      "sheet_fast_sec": 60,            # compare_sheet: how long the hat index gets for every 6 rows before a plain local sheet
                                  # (her picture | the catalogue's main picture, every row 「！要再看」) is made instead; also
                                  # made when the index fails.  0 = as before: the index's own timeout, no local sheet
      "sheet_fetch_workers": 4,        # the local sheet: main pictures not under assets/products/ are downloaded this many
      "sheet_fetch_timeout_sec": 6,    # at a time, each given this long (assist.py reads these three itself)
      "autonomy": {"mode": "semi", …}   # the three-level automation (``AUTONOMY_DEFAULTS`` below, ``autonomy.py``): manual =
                                  # every card waits for 「执行」; semi = the private / group switches as before; full = routine
                                  # replies, standard orders and platform actions are carried out by code, the rest is a card.
                                  # ``quiet_hours`` holds every automatic message to a creator back until the morning.
    }

``thinking`` is ``default`` (the model thinks when it wants to: an agent's turns are judgement, worth the seconds),
``off`` (the request asks for no thinking: faster, for a provider or a model where thinking misbehaves) or ``low`` (the
``anthropic`` protocol: the smallest thinking budget, 1024 tokens; the ``openai`` protocol has no such word and treats
it as ``default``).  ``thinking_budget`` (``anthropic``, with ``default``): 0 = the server's own, else 1024 up to less
than ``max_tokens``.  ``background_thinking`` is the level of the door's own looks at a chat (``off`` / ``low`` /
``default``; empty = the same as ``thinking``): they are many and routine, the operator's own session keeps
``thinking``.  ``temperature``: null = each protocol's habit (``openai`` sends 0, ``anthropic`` sends none), else 0–2
(never sent with a request that thinks on a budget).  ``prompt_cache`` (``anthropic``): cache breakpoints on the system
text, the tools and the conversation so far; a gateway that does not take one of these fields answers HTTP 400 once and
the client goes on without it (llm.py).
``protocol`` is ``openai`` (any OpenAI-compatible chat/completions with tools: DeepSeek, Kimi …) or ``anthropic``.
Nothing here names a vendor: a missing ``provider`` falls back to the drafting provider's key file (``prm_provider``)
with DeepSeek's OpenAI-compatible address, because that is the model the PC runs today.  The key is read from the key
file when a request is made, never kept in a settings object, never logged.

Home is the worker's: ``CLAUDE_RELAY_HOME`` or ``~/.claude-relay``.  The agent's own files are under ``<home>/agent/``:
``agent.db`` (proposals), ``runs/<session>/`` (trajectories, 0600), ``workspace/``.
"""

from __future__ import annotations

import importlib.util
import json
import os
import re
import sys
from dataclasses import dataclass
from pathlib import Path
from typing import Any, Dict, Optional
from urllib.parse import urlparse

ROOT = Path(__file__).resolve().parents[2]          # the checkout
ASSIST_FILE = ROOT / "tools" / "assistant" / "assist.py"
WORKER_FILE = ROOT / "tools" / "claude_relay" / "worker.py"
PLAYBOOK_DIR = Path(__file__).resolve().with_name("playbook")
WORK_FOLDERS = ("图片", "寄样单", "对图单", "outbox")

PROTOCOLS = ("openai", "anthropic")
DEFAULT_PROVIDER = {"protocol": "openai", "base_url": "https://api.deepseek.com", "key_file": "", "model": "deepseek-flash",
                    "vision": True, "thinking": "default", "proxy": "none", "timeout_sec": 120, "max_tokens": 16000,
                    # P8.5: 0 = no budget named; None = each protocol's own temperature; "" = the looks think as ``thinking`` says
                    "thinking_budget": 0, "temperature": None, "prompt_cache": True, "background_thinking": ""}
THINKING_LEVELS = ("default", "off", "low")
THINKING_BUDGET_MIN = 1024                           # the messages endpoint takes no smaller budget (``low`` is this one)
DEFAULTS = {"max_steps": 40, "workspace": "", "preview_minutes": 30, "keep_days": 14, "ships_minutes": 20,
            "site_poll_minutes": 0, "deck_writes": "off", "auto_expire_send_hours": 4.0, "operator_coalesce_sec": 4.0,
            # P8 (each one a typed field of ``Settings`` below)
            "continue_on_unverified_independent": True, "signed_hello_skip_days": 7, "ship_candidate_groups": 2,
            "ship_candidate_recent": 50, "platform_alert_hours": 2.0, "platform_probe_minutes": 10,
            # P8.5 (typed fields as well; tools/assistant/assist.py reads the three sheet_* ones out of config.json itself)
            "read_cache_sec": 45.0, "sheet_fast_sec": 60.0, "sheet_fetch_workers": 4, "sheet_fetch_timeout_sec": 6.0}
CONCURRENCY_DEFAULTS = {"chat_workers": 3, "tool_workers": 4, "enable_async_operator": True}
AUTONOMY_MODES = ("manual", "semi", "full")
RECEIPT_MODES = ("realtime", "compact")
QUIET_KINDS = ("auto_send", "auto_ack", "ships")
AUTONOMY_DEFAULTS: Dict[str, Any] = {
    "mode": "semi",                                     # manual | semi | full (the operator's 「托管模式 …」 overrides it in watch.json)
    "auto_kinds": ["send", "order", "platform"],        # what ``full`` may carry out by itself at all
    "allow_outbox_clean_handcards": True,               # outbox/手卡-…/ pictures whose self-check found no 待定 and nothing cut
    "allow_auto_sample_order": {"enabled": True, "max_items_per_order": 5, "allow_repeat_within_7d": False,
                                "require_all_matched": True, "allow_loan": False, "allowed_express": ["ZTO"]},
    "allow_auto_return_order": True,
    "allow_auto_platform": {"enabled": True, "actions": ["dy.designated_commission", "dy.channel_goods", "xhs.direct_plan"],
                            "max_commission_rate": 25},
    "max_bundle_items": 6,
    "block_patterns": ["改价", "低价", "降价", "破价"],     # words that hold a reply for the operator, besides agent.auto_send's
    "hold_words": ["需确认", "要再看", "没有这个编码", "整款图", "保价", "冲突", "对不上", "不一致"],   # on an order's / a platform
                                                        # action's card: the preview is not plain, the operator looks first
    "receipt_mode": "compact",                          # realtime | compact (not written: compact in ``full``, realtime in ``semi``)
    "digest_minutes": 120,                              # compact: how often the silent successes are summed up for the operator
    "schedule_late_minutes": 180,                       # a scheduled message this long past its time is not sent any more
    "quiet_hours": {"enabled": True, "start": "23:00", "end": "08:00", "jitter_sec": [60, 300],
                    "apply_to": ["auto_send", "auto_ack", "ships"]},
}
_HHMM = re.compile(r"^([01]?[0-9]|2[0-3]):[0-5][0-9]$")


class SettingsError(Exception):
    """config.json cannot be used as it is; ``str()`` says what to change, in plain words."""


def home() -> Path:
    return Path(os.environ.get("CLAUDE_RELAY_HOME") or Path.home() / ".claude-relay")


def load_module(name: str, path: Path):
    """A module of this checkout by its path, once per process (as the worker and assist.py load their neighbours)."""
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


@dataclass
class Settings:
    home: Path                 # the worker's home
    config: Dict[str, Any]     # the whole config.json (platform tools need its other sections)
    config_file: Path
    provider: Dict[str, Any]
    max_steps: int
    preview_minutes: int
    keep_days: int
    workspace: Path
    continue_on_unverified_independent: bool = True    # proposals._approve: independent items go on past an unverified one
    signed_hello_skip_days: int = 7                    # ships.signed_skip: how far back her chat is read (0 = off)
    ship_candidate_groups: int = 2                     # ships.candidates: how many chats are suggested (0 = off)
    ship_candidate_recent: int = 50                    # … out of this many recently active chats
    platform_alert_hours: float = 2.0                  # health.PlatformHealth: one alert per platform in this window
    platform_probe_minutes: int = 10                   # … and how often a platform that is down is asked again (0 = never)
    read_cache_sec: float = 45.0                       # assist_tools.run_cached: the page-walking reads' short memory (0 = off)
    sheet_fast_sec: float = 60.0                       # assist.py sheet: the hat index's time for every 6 rows (0 = no local sheet)
    sheet_fetch_workers: int = 4                       # … the local sheet's downloads at a time
    sheet_fetch_timeout_sec: float = 6.0               # … and how long each one gets

    @property
    def agent_home(self) -> Path:
        return self.home / "agent"

    @property
    def db_file(self) -> Path:
        return self.agent_home / "agent.db"

    @property
    def runs_dir(self) -> Path:
        return self.agent_home / "runs"

    @property
    def local_playbook(self) -> Path:
        """Cards that must not be in the repository (the return address …): read before the repository's."""
        return self.agent_home / "playbook"


def _int(value, default: int, low: int, high: int, what: str) -> int:
    if value is None:
        return default
    if isinstance(value, bool) or not isinstance(value, int) or not low <= value <= high:
        raise SettingsError(f"config.json 的 agent.{what} 要是 {low} 到 {high} 的整数")
    return value


LOCAL_HOSTS = ("127.0.0.1", "localhost")


def _address_ok(url: str) -> bool:
    """https:// with a host; http:// only when the PARSED host is exactly the local machine (a prefix test let
    ``http://127.0.0.1.attacker.example`` and ``http://127.0.0.1@attacker.example`` through: the key goes with the request)."""
    try:
        parsed = urlparse(url.strip())
        host = parsed.hostname
        parsed.port                                       # (a port that is not a number raises ValueError here)
    except ValueError:
        return False
    if not host or parsed.username is not None or parsed.password is not None:
        return False
    return parsed.scheme == "https" or (parsed.scheme == "http" and host in LOCAL_HOSTS)


def provider_of(config: Dict[str, Any]) -> Dict[str, Any]:
    section = (config.get("agent") or {}).get("provider")
    if section is not None and not isinstance(section, dict):
        raise SettingsError("config.json 的 agent.provider 要是一个对象")
    out = {**DEFAULT_PROVIDER, **(section or {})}
    unknown = sorted(set(out) - set(DEFAULT_PROVIDER))
    if unknown:
        raise SettingsError(f"config.json 的 agent.provider 里有不认识的项：{'、'.join(unknown)}")
    if out["protocol"] not in PROTOCOLS:
        raise SettingsError(f"config.json 的 agent.provider.protocol 只能是 {' / '.join(PROTOCOLS)}")
    if not out["key_file"]:
        out["key_file"] = str((config.get("prm_provider") or {}).get("key_file") or "")
    for name in ("base_url", "model"):
        if not isinstance(out[name], str) or not out[name].strip():
            raise SettingsError(f"config.json 的 agent.provider.{name} 没写")
    if not _address_ok(str(out["base_url"])):
        raise SettingsError("config.json 的 agent.provider.base_url 要以 https:// 开头（本机测试用的 http:// 只能是 127.0.0.1 或 localhost）")
    if out["proxy"] not in ("none", "env"):
        raise SettingsError("config.json 的 agent.provider.proxy 只能是 none（直连）或 env（走系统代理）")
    if out["thinking"] not in THINKING_LEVELS:
        raise SettingsError("config.json 的 agent.provider.thinking 只能是 default（让模型自己想）、low（少想一点）或 off（不想，快一点）")
    out["timeout_sec"] = _int(out["timeout_sec"], 120, 5, 900, "provider.timeout_sec")
    out["max_tokens"] = _int(out["max_tokens"], 16000, 200, 64000, "provider.max_tokens")
    out["vision"] = bool(out["vision"])
    background = out["background_thinking"]
    if background is None:
        background = out["background_thinking"] = ""
    if background != "" and background not in THINKING_LEVELS:
        raise SettingsError("config.json 的 agent.provider.background_thinking 只能是 off / low / default，或者不写（跟 thinking 一样）")
    budget = out["thinking_budget"]
    if budget is None:
        budget = out["thinking_budget"] = 0
    if isinstance(budget, bool) or not isinstance(budget, int) or (budget != 0 and budget < THINKING_BUDGET_MIN):
        raise SettingsError(f"config.json 的 agent.provider.thinking_budget 要是 0（不限定）或不小于 {THINKING_BUDGET_MIN} 的整数")
    needed = max(budget, THINKING_BUDGET_MIN if "low" in (out["thinking"], background) else 0)
    if needed and out["max_tokens"] <= needed:
        raise SettingsError(f"config.json 的 agent.provider.max_tokens 要大于思考预算（{needed}）：预算算在 max_tokens 里面")
    temperature = out["temperature"]
    if temperature is not None and (not _real(temperature) or not 0 <= temperature <= 2):
        raise SettingsError("config.json 的 agent.provider.temperature 要是 0 到 2 的数字，或者不写")
    if not isinstance(out["prompt_cache"], bool):
        raise SettingsError("config.json 的 agent.provider.prompt_cache 要是 true 或 false")
    return out


def concurrency_of(settings: Any) -> Dict[str, Any]:
    section = (getattr(settings, "config", None) or {}).get("agent") or {}
    configured = section.get("concurrency") if isinstance(section, dict) else None
    return {**CONCURRENCY_DEFAULTS, **(configured if isinstance(configured, dict) else {})}


def _real(value: Any) -> bool:
    return isinstance(value, (int, float)) and not isinstance(value, bool) and value == value and abs(value) != float("inf")


def _strings(value: Any) -> bool:
    return isinstance(value, list) and all(isinstance(x, str) and x for x in value)


def check_autonomy(section: Any) -> None:
    """``agent.autonomy`` as config.json wrote it; ``SettingsError`` saying what to change."""
    where = "config.json 的 agent.autonomy"
    if not isinstance(section, dict):
        raise SettingsError(f"{where} 要是一个对象")
    unknown = sorted(set(section) - set(AUTONOMY_DEFAULTS))
    if unknown:
        raise SettingsError(f"{where} 里有不认识的项：{'、'.join(unknown)}")
    if section.get("mode", "semi") not in AUTONOMY_MODES:
        raise SettingsError(f"{where}.mode 只能是 {' / '.join(AUTONOMY_MODES)}")
    if section.get("receipt_mode", "compact") not in RECEIPT_MODES:
        raise SettingsError(f"{where}.receipt_mode 只能是 {' / '.join(RECEIPT_MODES)}")
    for key in ("auto_kinds", "block_patterns", "hold_words"):
        if key in section and not _strings(section[key]):
            raise SettingsError(f"{where}.{key} 要是一个字符串的列表")
    for key in ("allow_outbox_clean_handcards", "allow_auto_return_order"):
        if key in section and not isinstance(section[key], bool):
            raise SettingsError(f"{where}.{key} 要是 true 或 false")
    for key, low, high in (("max_bundle_items", 1, 12), ("digest_minutes", 5, 1440), ("schedule_late_minutes", 5, 1440)):
        _int(section.get(key), AUTONOMY_DEFAULTS[key], low, high, f"autonomy.{key}")
    for key in ("allow_auto_sample_order", "allow_auto_platform", "quiet_hours"):
        part = section.get(key)
        if part is None:
            continue
        if not isinstance(part, dict):
            raise SettingsError(f"{where}.{key} 要是一个对象")
        unknown = sorted(set(part) - set(AUTONOMY_DEFAULTS[key]))
        if unknown:
            raise SettingsError(f"{where}.{key} 里有不认识的项：{'、'.join(unknown)}")
        for name, default in AUTONOMY_DEFAULTS[key].items():
            if name in part and isinstance(default, bool) and not isinstance(part[name], bool):
                raise SettingsError(f"{where}.{key}.{name} 要是 true 或 false")
    sample = section.get("allow_auto_sample_order") or {}
    _int(sample.get("max_items_per_order"), 5, 1, 50, "autonomy.allow_auto_sample_order.max_items_per_order")
    if "allowed_express" in sample and not _strings(sample["allowed_express"]):
        raise SettingsError(f"{where}.allow_auto_sample_order.allowed_express 要是一个字符串的列表")
    platform = section.get("allow_auto_platform") or {}
    if "actions" in platform and not _strings(platform["actions"]):
        raise SettingsError(f"{where}.allow_auto_platform.actions 要是一个字符串的列表")
    rate = platform.get("max_commission_rate")
    if rate is not None and (not _real(rate) or not 0 <= rate <= 100):
        raise SettingsError(f"{where}.allow_auto_platform.max_commission_rate 要是 0 到 100 的数字")
    quiet = section.get("quiet_hours") or {}
    for name in ("start", "end"):
        if name in quiet and not (isinstance(quiet[name], str) and _HHMM.match(quiet[name])):
            raise SettingsError(f"{where}.quiet_hours.{name} 要写成 HH:MM（比如 23:00）")
    if "start" in quiet or "end" in quiet:
        merged = {**AUTONOMY_DEFAULTS["quiet_hours"], **quiet}
        if merged["start"] == merged["end"]:
            raise SettingsError(f"{where}.quiet_hours 的 start 和 end 不能一样（不要静默就写 enabled: false）")
    jitter = quiet.get("jitter_sec")
    if jitter is not None and not (isinstance(jitter, list) and len(jitter) == 2 and all(_real(x) for x in jitter)
                                   and 0 <= jitter[0] <= jitter[1] <= 3600):
        raise SettingsError(f"{where}.quiet_hours.jitter_sec 要是 [最少秒, 最多秒]（0 到 3600，前一个不大于后一个）")
    kinds = quiet.get("apply_to")
    if kinds is not None and not (_strings(kinds) and set(kinds) <= set(QUIET_KINDS)):
        raise SettingsError(f"{where}.quiet_hours.apply_to 只能列 {' / '.join(QUIET_KINDS)}")


def autonomy_written(settings: Any) -> Dict[str, Any]:
    """``agent.autonomy`` exactly as config.json has it ({} when it has none, or it is not an object)."""
    section = (getattr(settings, "config", None) or {}).get("agent") or {}
    written = section.get("autonomy") if isinstance(section, dict) else None
    return written if isinstance(written, dict) else {}


def autonomy_of(settings: Any) -> Dict[str, Any]:
    """The effective ``agent.autonomy``: the defaults with what config.json wrote over them (one level into the nested
    objects).  A section that does not pass ``check_autonomy`` (config.json is checked when it is loaded; this is for a
    settings object somebody changed afterwards) counts as not written: the safe defaults."""
    written = autonomy_written(settings)
    try:
        check_autonomy(written)
    except SettingsError:
        written = {}
    out: Dict[str, Any] = {}
    for key, default in AUTONOMY_DEFAULTS.items():
        value = written.get(key, default)
        if isinstance(default, dict):
            out[key] = {k: (list(v) if isinstance(v, list) else v) for k, v in {**default, **(value or {})}.items()}
        else:
            out[key] = list(value) if isinstance(value, list) else value
    return out


def load(config_file: Optional[Path] = None) -> Settings:
    base = home()
    path = Path(config_file) if config_file else base / "config.json"
    try:
        config = json.loads(path.read_text(encoding="utf-8-sig"))
    except FileNotFoundError:
        raise SettingsError(f"没有找到 {path}")
    except (OSError, ValueError) as e:
        raise SettingsError(f"{path} 读不了（{type(e).__name__}）")
    if not isinstance(config, dict):
        raise SettingsError(f"{path} 不是一个对象")
    section = config.get("agent") or {}
    if not isinstance(section, dict):
        raise SettingsError("config.json 的 agent 要是一个对象")
    unknown = sorted(set(section) - set(DEFAULTS) - {"provider", "auto_send", "auto_ack", "settle_sec", "heartbeat_sec", "site_tiers",
                                                     "concurrency", "autonomy"})
    if unknown:
        raise SettingsError(f"config.json 的 agent 里有不认识的项：{'、'.join(unknown)}")
    if section.get("auto_send") is not None and not isinstance(section.get("auto_send"), dict):
        raise SettingsError("config.json 的 agent.auto_send 要是一个对象")
    if section.get("settle_sec") is not None and not isinstance(section.get("settle_sec"), dict):
        raise SettingsError("config.json 的 agent.settle_sec 要是一个对象")
    if section.get("auto_ack") is not None and not isinstance(section.get("auto_ack"), dict):
        raise SettingsError("config.json 的 agent.auto_ack 要是一个对象")
    if section.get("site_tiers") is not None and not isinstance(section.get("site_tiers"), dict):
        raise SettingsError("config.json 的 agent.site_tiers 要是一个对象")
    concurrency = section.get("concurrency")
    if concurrency is not None:
        if not isinstance(concurrency, dict):
            raise SettingsError("config.json 的 agent.concurrency 要是一个对象")
        unknown = sorted(set(concurrency) - set(CONCURRENCY_DEFAULTS))
        if unknown:
            raise SettingsError(f"config.json 的 agent.concurrency 里有不认识的项：{'、'.join(unknown)}")
        _int(concurrency.get("chat_workers"), 3, 1, 32, "concurrency.chat_workers")
        _int(concurrency.get("tool_workers"), 4, 1, 32, "concurrency.tool_workers")
        if "enable_async_operator" in concurrency and not isinstance(concurrency["enable_async_operator"], bool):
            raise SettingsError("config.json 的 agent.concurrency.enable_async_operator 要是 true 或 false")
    if section.get("autonomy") is not None:
        check_autonomy(section["autonomy"])
    _int(section.get("site_poll_minutes"), 0, 0, 240, "site_poll_minutes")
    heartbeat = section.get("heartbeat_sec")
    if heartbeat is not None and (isinstance(heartbeat, bool) or not isinstance(heartbeat, (int, float))
                                  or heartbeat != heartbeat or abs(heartbeat) == float("inf")):
        raise SettingsError("config.json 的 agent.heartbeat_sec 要是一个数字（秒，0 或负数关闭）")
    for key, low, high, unit in (("auto_expire_send_hours", 0, 24, "小时（0 关闭提前清理）"),
                                 ("operator_coalesce_sec", 0, 15, "秒")):
        value = section.get(key)
        if value is not None and (isinstance(value, bool) or not isinstance(value, (int, float))
                                  or value != value or abs(value) == float("inf") or not low <= value <= high):
            raise SettingsError(f"config.json 的 agent.{key} 要是 {low} 到 {high} 的{unit}")
    workspace = section.get("workspace") or ""
    if not isinstance(workspace, str):
        raise SettingsError("config.json 的 agent.workspace 要是一个文件夹的路径")
    tolerant = section.get("continue_on_unverified_independent")
    if tolerant is not None and not isinstance(tolerant, bool):
        raise SettingsError("config.json 的 agent.continue_on_unverified_independent 要是 true 或 false")
    alert_hours = section.get("platform_alert_hours")
    if alert_hours is not None and (not _real(alert_hours) or not 0 <= alert_hours <= 48):
        raise SettingsError("config.json 的 agent.platform_alert_hours 要是 0 到 48 的小时数（0 = 每次都提醒）")
    seconds = {}
    for key, low, high, unit in (("read_cache_sec", 0, 600, "秒（0 = 不记）"), ("sheet_fast_sec", 0, 900, "秒（0 = 不限时、不出本地简版）"),
                                 ("sheet_fetch_timeout_sec", 1, 30, "秒")):
        value = section.get(key)
        if value is not None and (not _real(value) or not low <= value <= high):
            raise SettingsError(f"config.json 的 agent.{key} 要是 {low} 到 {high} 的{unit}")
        seconds[key] = float(DEFAULTS[key] if value is None else value)
    return Settings(
        home=base, config=config, config_file=path, provider=provider_of(config),
        max_steps=_int(section.get("max_steps"), DEFAULTS["max_steps"], 1, 200, "max_steps"),
        preview_minutes=_int(section.get("preview_minutes"), DEFAULTS["preview_minutes"], 1, 240, "preview_minutes"),
        keep_days=_int(section.get("keep_days"), DEFAULTS["keep_days"], 1, 365, "keep_days"),
        workspace=Path(workspace).expanduser() if workspace else base / "agent" / "workspace",
        continue_on_unverified_independent=DEFAULTS["continue_on_unverified_independent"] if tolerant is None else tolerant,
        signed_hello_skip_days=_int(section.get("signed_hello_skip_days"), DEFAULTS["signed_hello_skip_days"], 0, 60,
                                    "signed_hello_skip_days"),
        ship_candidate_groups=_int(section.get("ship_candidate_groups"), DEFAULTS["ship_candidate_groups"], 0, 5,
                                   "ship_candidate_groups"),
        ship_candidate_recent=_int(section.get("ship_candidate_recent"), DEFAULTS["ship_candidate_recent"], 1, 200,
                                   "ship_candidate_recent"),
        platform_alert_hours=float(DEFAULTS["platform_alert_hours"] if alert_hours is None else alert_hours),
        platform_probe_minutes=_int(section.get("platform_probe_minutes"), DEFAULTS["platform_probe_minutes"], 0, 240,
                                    "platform_probe_minutes"),
        read_cache_sec=seconds["read_cache_sec"], sheet_fast_sec=seconds["sheet_fast_sec"],
        sheet_fetch_workers=_int(section.get("sheet_fetch_workers"), DEFAULTS["sheet_fetch_workers"], 1, 8, "sheet_fetch_workers"),
        sheet_fetch_timeout_sec=seconds["sheet_fetch_timeout_sec"])


def prepare(settings: Settings) -> None:
    """The agent's folders, private to this user (0700 where the system knows modes)."""
    for folder in (settings.agent_home, settings.runs_dir, settings.workspace, *(settings.workspace / n for n in WORK_FOLDERS)):
        folder.mkdir(parents=True, exist_ok=True)
        try:
            os.chmod(folder, 0o700)
        except OSError:
            pass
