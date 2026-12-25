"""Where the agent's things are, and its settings: the ``agent`` section of the worker's config.json.

    "agent": {
      "provider": {"protocol": "openai", "base_url": "https://api.deepseek.com", "key_file": "…", "model": "deepseek-flash",
                   "image_cache": true, "image_cache_max": 64, "image_cache_bytes": 33554432,
                   "keepalive": true, "keepalive_max": 4, "keepalive_idle_sec": 45,
                   "vision": true, "thinking": "default", "proxy": "none", "timeout_sec": 120, "max_tokens": 16000,
                   "thinking_budget": 0, "temperature": null, "prompt_cache": true, "background_thinking": "",
                   "rate_backoff_sec": [2, 6, 15], "rate_backoff_cap_sec": 30, "stream": true, "stream_idle_sec": 60},
      "readonly_browser": {"allowed_domains": []},  # P18: exact public hostnames, empty disables web reads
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
      "auto_name_group": false,        # uniquely linked, unnamed WeChat groups only
      "delegation_write_receipt": "compact",  # realtime_writes: one alert for confirmed background writes under an owner grant
      "group_name_template": "ACE7CN x {达人名}",  # at most 30 characters after substitution
      "catalog_fresh_hours": 24,      # freshness threshold for the opening check
      "platform_alert_hours": 2,       # a platform whose login is lost is told to the operator once in this many hours
      "platform_alert_max_hours": 12,  # 2026-12-16: an outage that lasts is told again after 2, 4, 8 … hours, never further
                                  # apart than this (0 = always ``platform_alert_hours``); never inside the quiet hours: told
                                  # once when they end if it is still down
      "platform_probe_minutes": 10,    # how often a platform that is down is asked again (read only; 0 = only by what the looks see)
      "inprocess_catalog": true,      # false = use assist.py products in a subprocess
      "reuse_chat_snapshot": true,   # reuse only the initial lookup of a background turn, never a final send check
      "read_cache_sec": 45,            # orders / her_orders / returns / products: the same question within these seconds is
                                  # answered from memory (readcache.py; cleared whenever something is carried out; 0 = off)
      "sheet_fast_sec": 60,            # compare_sheet: how long the hat index gets for every 6 rows before a plain local sheet
                                  # (her picture | the catalogue's main picture, every row 「！要再看」) is made instead; also
                                  # made when the index fails.  0 = as before: the index's own timeout, no local sheet
      "sheet_fetch_workers": 4,        # the local sheet: main pictures not under assets/products/ are downloaded this many
      "sheet_fetch_timeout_sec": 6,    # at a time, each given this long (assist.py reads these three itself)
      "own_public_phones": [],         # P8.6: the SHOP's own public numbers (the return / after-sales warehouse), written only
                                  # in this machine's config.json: a message may carry one of these (sendkind.clean_text lets it
                                  # through, the card shows it whole); any other mobile number is refused as before
      "return_address": "",            # P8.6: the shop's official return address as it is typed to a creator (this machine only);
                                  # propose_wechat_send(append_return_address=true) puts it after the reply.  A mobile number
                                  # written in it counts as one of ``own_public_phones``
      "sample_logistics": {"dy_vip": "SF", "dy": "SF.DIANSHNAG", "xhs": "ZTO", "default": "ZTO", "dy_vip_min_sales": 0,
                           "dy_vip_tags": ["核心达人", …], "dy_vip_accounts": []},
                                  # P8.6: the courier of a sample order nobody named one for (courier.py): 抖音 core creators
                                  # (``dy_vip``; "" requires confirmation), other 抖音 creators, 小红书 creators, anything else.
                                  # A creator is ``dy_vip`` when her account / name is in ``dy_vip_accounts``, a note of her dossier
                                  # has one of ``dy_vip_tags``, or (``dy_vip_min_sales`` > 0) this session's site_tier_check read
                                  # sales of at least that.  A code that ``platforms.jst_logistics`` does not list is never chosen
      "rate_requeue_sec": [60, 120],   # P8.6: a look that ended on the model's rate limit (429 / 529 after llm.py's own tries) is
      "rate_requeue_max": 10,          # put back on the list for a random wait in this window, this many times in a row at most
                                  # (0 = never: the operator is told at once, as before); its lines are read again, nothing is lost
      "autonomy": {"mode": "semi", …}   # the three-level automation (``AUTONOMY_DEFAULTS`` below, ``autonomy.py``): manual =
                                  # every card waits for 「执行」; semi = the private / group switches as before; full = routine
                                  # replies, standard orders and platform actions are carried out by code, the rest is a card.
                                  # ``quiet_hours`` holds every automatic message to a creator back until the morning.
      "ship_note_days": 14,            # P11: words the operator wants sent with her next waybill (dossier_update on_ship_note)
                                  # wait this many days (1–60), then they are dropped unused
      "hat_daemon": {"enabled": false, "idle_sec": 600, "cache_max": 64},
      "hat_auto_refresh": true,        # P15.2 v1 local refresh / P16.1 v2 background catalogue sync
      "ships_fast_path": true,         # P10: a parcel's news that code can settle alone takes no model turn: nobody to tell it to
                                  # (no dossier / no linked chat: code tells the operator once in 7 days, with the candidate chats
                                  # and 「忽略 尾号」), and a standard 「sent」 for her one linked chat (code checks the chat for the
                                  # waybills, then files the usual notice through Proposals); false = every event is a look as before
      "suppress_stale_on_again": true, # P10: she wrote again while a look of her chat ran: what it proposed from the older lines
                                  # (sends, comparison sheets, notices; no order, no platform action) is dropped and the next look
                                  # answers with everything; at most twice in a row
      "card_style": "compact",         # P12: compact = a card says what is decided and nothing twice (a send's boilerplate, a
                                  # filled file's every new cell: counted, only what it overwrites and its warnings one by one;
                                  # the 图 lines of what goes with the card), and a look's summary after a card is not sent;
                                  # verbose = every line as before; clean = shorter WeChat cards, 看 N shows details
      "live_slow_sec": 30,             # desktop: a completed turn over this duration is marked slow
      "quick_answer_hours": 24,        # P12: a return 图鉴 / comparison sheet / decision card sent to the operator can be answered
                                  # this long (1–72) with 「退样 1A 2C」「认款 1A」「全对」「按推荐」「1B 2A」 (picks.py)
      "sheet_repeat_hours": 24,        # P12: the same pictures in the same chat within this long (0–168; 0 = off) get the
                                  # comparison sheet's answer again, without a new sheet sent to the operator (sheetseen.py)
      "critic_max_retries": 2,         # P13: a file the visual critic (critic.py) finds wrong is handed back for rework at most
                                  # this often (0–5); then it goes to the operator with its review pictures and the faults listed
      "critic": {"enabled": true, "min_picture_px": 40, "live_discount": 0.9, "commission_pct": 25, "min_stock": 15,
                 "render_sec": 120, "native": true},
                                  # P13: what the critic checks: a picture smaller than ``min_picture_px`` on its short side, a
                                  # 直播价 other than 日常价 × ``live_discount`` floored, a 佣金 other than the shop's
                                  # ``commission_pct`` %, zero and unknown quantities (``min_stock`` is legacy only)
                                  # ``native``: LibreOffice renders the review pictures when it is installed
      "router": {"enabled": true, "prune_tools": true, "fast_thinking": "low", "fast_max_steps": 4, "fast_model": "", "fast_words": [],
                 "deep_words": [], "fast_max_chars": 40},
                                  # P13: the fast / deep tracks of a look at a chat (router.py): plain greetings, sizes, stock,
                                  # the standard commission, the 货盘, a waybill go ``fast`` (thinking ``fast_thinking``, at
                                  # most ``fast_max_steps`` model requests, ``fast_model`` = "" the same model); files, pictures,
                                  # forms, cards, links, returns and disputes go ``deep`` (as before, with the critic)
      "trust": {"window": 20, "min_samples": 15, "approval_pct": 95, "clean_run": 10,
                "max_error_pct": 15, "consecutive": 2},
                                  # P16: stricter thresholds only. Only WeChat can accept an application.
      "memory": {"enabled": true, "max_items": 8, "max_chars": 1200, "digest_at": "18:00",
                 "daily_limit": 5, "reason_minutes": 5, "poll_sec": 60},
                                  # P15: only reviewed rules enter looks. Local time, deferred during quiet hours.
      "ops_console": {"enabled": false, "mode": "wechat_only", "host": "127.0.0.1", "port": 8765, "public_url": "",
                      "session_hours": 12, "refresh_sec": 5, "remind_minutes": 10, "recent_hours": 6},
                                  # P14: the private approval console (src/agent/ops/), served by the WeChat door itself.  Off
                                  # unless ``enabled``; ``host`` is this machine (127.0.0.1) or an address of the home network /
                                  # Tailscale (never 0.0.0.0, never a public address); ``public_url`` is the address the operator's
                                  # phone opens (put in the WeChat reminders; "" = http://host:port/ops/).  ``mode``: wechat_only =
                                  # every card in WeChat as before (the console mirrors them); hybrid = a card is ONE line in WeChat,
                                  # its pictures and buttons are on the console; console_first = no line per card, one 「【待办 N
                                  # 条】」 reminder at most every ``remind_minutes``.  「执行 N」「看 N」 in WeChat work in every mode.
                                  # ``session_hours``: how long a login lasts; ``refresh_sec``: how often the page asks for news;
                                  # ``recent_hours``: how far back 「最近处理」 goes
    }

``concurrency.bg_workers`` (P10, 1–4): the looks at parcels and picking-site submissions run on a pool of their own, so they
never take a place of the chats' ``chat_workers``; the ERP and the site are polled on a thread of their own too.

``thinking`` is ``default`` (the model thinks when it wants to: an agent's turns are judgement, worth the seconds),
``off`` (the request asks for no thinking: faster, for a provider or a model where thinking misbehaves) or ``low`` (the
``anthropic`` protocol: the smallest thinking budget, 1024 tokens; the ``openai`` protocol has no such word and treats
it as ``default``).  ``thinking_budget`` (``anthropic``, with ``default``): 0 = the server's own, else 1024 up to less
than ``max_tokens``. Use 32000 only for models with at least 32k output. Respect lower 8k/16k limits.  ``background_thinking`` is the level of the door's own looks at a chat (``off`` / ``low`` /
``default``; empty = the same as ``thinking``): they are many and routine, the operator's own session keeps
``thinking``.  ``temperature``: null = each protocol's habit (``openai`` sends 0, ``anthropic`` sends none), else 0–2
(never sent with a request that thinks on a budget).  ``prompt_cache`` (``anthropic``): cache breakpoints on the system
text, the tools and the conversation so far; a gateway that does not take one of these fields answers HTTP 400 once and
the client goes on without it (llm.py).  ``rate_backoff_sec``: after HTTP 429 / 529 the request is made again after each of
these seconds (the server's Retry-After when it is longer, ``rate_backoff_cap_sec`` at most); every thread of the client
waits the same cooldown out before its next request.  ``stream`` (P9.1, on by default): the answer comes as server-sent
events, piece by piece, so a long one does not leave the connection silent until something drops it; ``stream_idle_sec``
(10–300) is how long the client waits for the next piece (``timeout_sec`` stays the wait for the first).  A server that
does not stream is asked without it (llm.py).
``protocol`` is ``openai`` (any OpenAI-compatible chat/completions with tools: DeepSeek, Kimi …) or ``anthropic``.
Nothing here names a vendor: a missing ``provider`` falls back to the drafting provider's key file (``prm_provider``)
with DeepSeek's OpenAI-compatible address, because that is the model the PC runs today.  The key is read from the key
file when a request is made, never kept in a settings object, never logged.

Home is the worker's: ``CLAUDE_RELAY_HOME`` or ``~/.claude-relay``.  The agent's own files are under ``<home>/agent/``:
``agent.db`` (proposals), ``runs/<session>/`` (trajectories, 0600), ``workspace/``.
"""

from __future__ import annotations

import importlib.util
import ipaddress
import json
import os
import re
import sys
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any, Dict, FrozenSet, List, Optional, Tuple
from urllib.parse import urlparse

from .. import chat_vision
from . import phones

ROOT = Path(__file__).resolve().parents[2]          # the checkout
ASSIST_FILE = ROOT / "tools" / "assistant" / "assist.py"
WORKER_FILE = ROOT / "tools" / "claude_relay" / "worker.py"
PLAYBOOK_DIR = Path(__file__).resolve().with_name("playbook")
WORK_FOLDERS = ("图片", "寄样单", "对图单", "outbox")

PROTOCOLS = ("openai", "anthropic")
DEFAULT_PROVIDER = {"protocol": "openai", "base_url": "https://api.deepseek.com", "key_file": "", "model": "deepseek-flash",
                    "image_cache": True, "image_cache_max": 64, "image_cache_bytes": 32 << 20,
                    "keepalive": True, "keepalive_max": 4, "keepalive_idle_sec": 45,
                    "vision": True, "thinking": "default", "proxy": "none", "timeout_sec": 120, "max_tokens": 16000,
                    # P8.5: 0 = no budget named; None = each protocol's own temperature; "" = the looks think as ``thinking`` says
                    "thinking_budget": 0, "temperature": None, "prompt_cache": True, "background_thinking": "",
                    # P8.6: HTTP 429 / 529 is asked again after each of these seconds (a longer Retry-After up to the cap)
                    "rate_backoff_sec": [2, 6, 15], "rate_backoff_cap_sec": 30,
                    # P9.1: the answer as server-sent events; the longest silence between two pieces of it
                    "stream": True, "stream_idle_sec": 60}
THINKING_LEVELS = ("default", "off", "low")
THINKING_BUDGET_MIN = 1024                           # the messages endpoint takes no smaller budget (``low`` is this one)
DEFAULTS = {**chat_vision.DEFAULTS, "catalog_fresh_hours": 24, "auto_name_group": False, "group_name_template": "ACE7CN x {达人名}", "stock_max_delta": 500, "stock_max_rows": 50, "stock_read_seconds": 900,
            "looks_per_hour": 120, "first_looks_per_hour": 40, "daily_pause_after": 2,
            "delegation_write_receipt": "compact",
            "max_steps": 40, "workspace": "", "preview_minutes": 30, "keep_days": 14, "ships_minutes": 20,
            "site_poll_minutes": 0, "deck_writes": "off", "auto_expire_send_hours": 4.0, "operator_coalesce_sec": 4.0,
            # P8 (each one a typed field of ``Settings`` below)
            "continue_on_unverified_independent": True, "signed_hello_skip_days": 7, "ship_candidate_groups": 2,
            "ship_candidate_recent": 50, "platform_alert_hours": 2.0, "platform_probe_minutes": 10,
            # 2026-12-16 (a typed field too)
            "platform_alert_max_hours": 12.0,
            # P8.5 (typed fields as well; tools/assistant/assist.py reads the three sheet_* ones out of config.json itself)
            "inprocess_catalog": True,
            "read_cache_sec": 45.0, "sheet_fast_sec": 60.0, "sheet_fetch_workers": 4, "sheet_fetch_timeout_sec": 6.0,
            # P8.6 (typed fields too): no number, no address and no creator's name is ever a default here
            "own_public_phones": [], "return_address": "", "rate_requeue_sec": [60.0, 120.0], "rate_requeue_max": 10,
            "sample_logistics": {"dy_vip": "SF", "dy": "SF.DIANSHNAG", "xhs": "ZTO", "default": "ZTO", "dy_vip_min_sales": 0,
                                 "dy_vip_tags": ["核心达人", "高销量", "VIP", "顺丰空运", "顺丰配送"], "dy_vip_accounts": []},
            # P10 (typed fields too)
            "hat_daemon": {"enabled": False, "idle_sec": 600, "cache_max": 64},
            "hat_auto_refresh": True, "hat_sync_minutes": 720, "hat_sync_gap_sec": 4, "ships_fast_path": True, "suppress_stale_on_again": True,
            # P11 (a typed field too)
            "ship_note_days": 14, "reuse_chat_snapshot": True,
            # P12 (typed fields too)
            "sheet_min_side": 128,
            "card_style": "compact", "notice_chars": 150, "live_slow_sec": 30.0, "quick_answer_hours": 24.0, "sheet_repeat_hours": 24.0,
            # P13 (typed fields too): the visual critic and the fast / deep tracks
            "critic_max_retries": 2,
            "critic": {"enabled": True, "min_picture_px": 40, "live_discount": 0.9, "commission_pct": 25.0, "min_stock": 15,
                       "render_sec": 120.0, "native": True},
            "router": {"enabled": True, "prune_tools": True, "fast_thinking": "low", "fast_max_steps": 4, "fast_model": "", "fast_words": [],
                       "deep_words": [], "fast_max_chars": 40},
            "readonly_browser": {"allowed_domains": []},
            "pipeline": {"enabled": False, "poll_sec": 60, "batch_size": 5, "check_hours": 6,
                         "cooldown_hours": 24, "daily_limit": 10, "try_followup_hours": 48,
                         "try_until_hours": 72, "return_remind_days": 14, "review_hours": 48,
                         "risk_count": 2, "min_stock": 1, "list_hours": 24,
                         "morning": True, "morning_at": "09:00", "evening": True, "evening_at": "21:00"},
            "trust": {"window": 20, "min_samples": 15, "approval_pct": 95, "clean_run": 10,
                      "max_error_pct": 15, "consecutive": 2},
            "memory": {"enabled": True, "max_items": 8, "max_chars": 1200, "digest_at": "18:00",
                       "daily_limit": 5, "reason_minutes": 5, "poll_sec": 60},
            # P14 (a typed field too): the private approval console
            "ops_console": {"enabled": False, "mode": "wechat_only", "host": "127.0.0.1", "port": 8765, "public_url": "",
                            "session_hours": 12, "refresh_sec": 5, "remind_minutes": 10, "recent_hours": 6}}
SAMPLE_LOGISTICS_DEFAULTS: Dict[str, Any] = DEFAULTS["sample_logistics"]
CRITIC_DEFAULTS: Dict[str, Any] = DEFAULTS["critic"]
ROUTER_DEFAULTS: Dict[str, Any] = DEFAULTS["router"]
OPS_CONSOLE_DEFAULTS: Dict[str, Any] = DEFAULTS["ops_console"]
OPS_MODES = ("wechat_only", "hybrid", "console_first")   # P14: agent.ops_console.mode
CRITIC_RETRIES_MAX = 5
WORDS_MAX = 60                                       # (router.fast_words / deep_words: at most this many, each 1–20 characters)
SAMPLE_TIERS = ("dy_vip", "dy", "xhs", "default")    # the couriers of ``agent.sample_logistics`` (``dy_vip`` may be "")
RETURN_ADDRESS_MAX = 400
_COURIER = re.compile(r"^[A-Za-z0-9_.\-]{1,30}$")   # a courier code of 聚水潭 (SF, ZTO …), as ``platforms.jst_logistics`` writes them
CONCURRENCY_DEFAULTS = {"chat_workers": 3, "tool_workers": 4, "enable_async_operator": True, "bg_workers": 1}
BG_WORKERS_MAX = 4                                   # (P10: the parcels' and submissions' own pool: 1–4)
AUTONOMY_MODES = ("manual", "semi", "full")
RECEIPT_MODES = ("realtime", "compact")
CARD_STYLES = ("compact", "verbose", "clean")                  # P12: agent.card_style
QUIET_KINDS = ("auto_send", "auto_ack", "ships")
AUTONOMY_DEFAULTS: Dict[str, Any] = {
    "mode": "semi",                                     # manual | semi | full (the operator's 「托管模式 …」 overrides it in watch.json)
    "auto_kinds": ["send", "order", "platform"],        # what ``full`` may carry out by itself at all
    "allow_outbox_clean_handcards": True,               # outbox/手卡-…/ pictures whose self-check found no 待定 and nothing cut
    "allow_auto_sample_order": {"enabled": True, "max_items_per_order": 5, "allow_repeat_within_7d": False,
                                "require_all_matched": True, "allow_loan": False, "allowed_express": ["ZTO"]},
    "allow_auto_return_order": True,
    "allow_l0_with_decision_notice": True,               # P11: a look that also asks him to decide something may still send its
                                                        # plain, independent reply by itself (``autonomy.split_l0``)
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
    chat_screenshot_enabled: bool = DEFAULTS["chat_screenshot_enabled"]
    chat_screenshot_per_turn: int = DEFAULTS["chat_screenshot_per_turn"]
    chat_screenshot_interval_sec: int = DEFAULTS["chat_screenshot_interval_sec"]
    chat_screenshot_per_hour: int = DEFAULTS["chat_screenshot_per_hour"]
    stock_max_delta: int = 500
    stock_max_rows: int = 50
    stock_read_seconds: int = 900
    continue_on_unverified_independent: bool = True    # proposals._approve: independent items go on past an unverified one
    reuse_chat_snapshot: bool = DEFAULTS["reuse_chat_snapshot"]
    signed_hello_skip_days: int = 7                    # ships.signed_skip: how far back her chat is read (0 = off)
    ship_candidate_groups: int = 2                     # ships.candidates: how many chats are suggested (0 = off)
    ship_candidate_recent: int = 50                    # … out of this many recently active chats
    platform_alert_hours: float = 2.0                  # health.PlatformHealth: one alert per platform in this window
    platform_alert_max_hours: float = 12.0             # … that doubles while the outage lasts, up to this (0 = no doubling)
    platform_probe_minutes: int = 10                   # … and how often a platform that is down is asked again (0 = never)
    inprocess_catalog: bool = True
    read_cache_sec: float = 45.0                       # assist_tools.run_cached: the page-walking reads' short memory (0 = off)
    sheet_fast_sec: float = 60.0                       # assist.py sheet: the hat index's time for every 6 rows (0 = no local sheet)
    sheet_fetch_workers: int = 4                       # … the local sheet's downloads at a time
    sheet_fetch_timeout_sec: float = 6.0               # … and how long each one gets
    own_public_phones: Tuple[str, ...] = ()            # sendkind.clean_text: the shop's own public numbers, 11 digits each
    return_address: str = ""                           # wechat_tools: what ``append_return_address`` puts after a reply
    rate_requeue_sec: Tuple[float, float] = (60.0, 120.0)   # watch._requeue_rate: the window a rate-limited look waits in
    rate_requeue_max: int = 10                         # … and how often in a row (0 = never)
    sample_logistics: Dict[str, Any] = field(default_factory=lambda: sample_logistics_of(None))   # courier.choose
    hat_daemon: Dict[str, Any] = field(default_factory=lambda: DEFAULTS["hat_daemon"].copy())
    hat_auto_refresh: bool = True
    hat_sync_minutes: int = DEFAULTS["hat_sync_minutes"]
    hat_sync_gap_sec: int = 4
    ships_fast_path: bool = True                       # watch._ships_fast: a parcel's news code settles alone takes no model turn
    suppress_stale_on_again: bool = True               # watch._stale_gates: a look overtaken by her newer lines says nothing
    ship_note_days: int = 14                           # dossier_update(on_ship_note): how long the words wait for her next waybill
    notice_chars: int = 150                           # background notices to the owner only
    card_style: str = "compact"                        # P12: compact = cards without what they say twice; verbose = as before
    live_slow_sec: float = 30.0
    quick_answer_hours: float = 24.0                   # picks.py: how long a sheet's map / a decision card can be answered
    sheet_min_side: int = 128  # minimum short edge of a chat photo or cut for recognition
    sheet_repeat_hours: float = 24.0                   # sheetseen.py: the same pictures in one chat get no new sheet (0 = off)
    critic_max_retries: int = 2                        # P13 critic.py: reworks of a file the critic finds wrong, then the operator
    critic: Dict[str, Any] = field(default_factory=lambda: critic_of(None))     # P13 critic.py: what it checks and how it renders
    router: Dict[str, Any] = field(default_factory=lambda: router_of(None))     # P13 router.py: the fast / deep tracks of a look
    readonly_browser: Dict[str, list] = field(default_factory=lambda: {"allowed_domains": []})
    pipeline: Dict[str, Any] = field(default_factory=lambda: dict(DEFAULTS["pipeline"]))
    trust: Dict[str, int] = field(default_factory=lambda: dict(DEFAULTS["trust"]))
    memory: Dict[str, Any] = field(default_factory=lambda: dict(DEFAULTS["memory"]))
    ops_console: Dict[str, Any] = field(default_factory=lambda: ops_console_of(None))   # P14 ops/: the private approval console
    looks_per_hour: int = DEFAULTS["looks_per_hour"]
    first_looks_per_hour: int = DEFAULTS["first_looks_per_hour"]
    catalog_fresh_hours: int = DEFAULTS["catalog_fresh_hours"]
    auto_name_group: bool = DEFAULTS["auto_name_group"]
    group_name_template: str = DEFAULTS["group_name_template"]
    daily_pause_after: int = DEFAULTS["daily_pause_after"]
    delegation_write_receipt: str = DEFAULTS["delegation_write_receipt"]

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
    for name in ("image_cache", "keepalive"):
        if not isinstance(out[name], bool):
            raise SettingsError(f"config.json 的 agent.provider.{name} 要是 true 或 false")
    for name in ("image_cache_max", "image_cache_bytes", "keepalive_max", "keepalive_idle_sec"):
        if type(out[name]) is not int or not 1 <= out[name] <= DEFAULT_PROVIDER[name]:
            raise SettingsError(f"config.json 的 agent.provider.{name} 要是 1 到 {DEFAULT_PROVIDER[name]} 的整数")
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
    waits = out["rate_backoff_sec"]
    if not (isinstance(waits, list) and len(waits) <= 6 and all(_real(x) and 0 <= x <= 120 for x in waits)):
        raise SettingsError("config.json 的 agent.provider.rate_backoff_sec 要是最多 6 个 0 到 120 的秒数（限流后隔多久再问；[] = 不再问）")
    cap = out["rate_backoff_cap_sec"]
    if not _real(cap) or not 1 <= cap <= 300:
        raise SettingsError("config.json 的 agent.provider.rate_backoff_cap_sec 要是 1 到 300 的秒数")
    out["rate_backoff_sec"] = [float(x) for x in waits]
    if not isinstance(out["stream"], bool):
        raise SettingsError("config.json 的 agent.provider.stream 要是 true（边写边收，长答复不容易断）或 false（等写完一次收）")
    idle = out["stream_idle_sec"]
    if not _real(idle) or not 10 <= idle <= 300:
        raise SettingsError("config.json 的 agent.provider.stream_idle_sec 要是 10 到 300 的秒数（边写边收时，两段之间最多等多久）")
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
    for key in ("allow_outbox_clean_handcards", "allow_auto_return_order", "allow_l0_with_decision_notice"):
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


def _own_phones(value: Any) -> Tuple[str, ...]:
    """``agent.own_public_phones`` as 11-digit numbers; ``SettingsError`` when an entry is not ONE mobile number (``+86``,
    spaces and dashes are fine: it is read by the reader every outgoing text is read by, ``phones.py``)."""
    if value is None:
        return ()
    if not isinstance(value, list) or len(value) > 20:
        raise SettingsError("config.json 的 agent.own_public_phones 要是手机号的列表（最多 20 个）")
    out: List[str] = []
    for one in value:
        found = phones.phone_numbers(one) if isinstance(one, str) else []
        if len(set(found)) != 1 or re.sub(r"[0-9+\-() \t]", "", str(one)):
            raise SettingsError("config.json 的 agent.own_public_phones 每一项写一个手机号（11 位，1 开头；可以带 +86、空格、横线），"
                                "只写店铺自己公开的退样 / 售后电话")
        out.append(found[0])
    return tuple(dict.fromkeys(out))


def own_phones(settings: Any) -> FrozenSet[str]:
    """The numbers a message may carry: ``agent.own_public_phones`` and the ones written in ``agent.return_address`` (both
    are the operator's own words in this machine's config.json).  Empty for a settings object that has neither."""
    out = set()
    for one in getattr(settings, "own_public_phones", None) or ():
        out.update(phones.phone_numbers(str(one)))
    out.update(phones.phone_numbers(return_address_of(settings)))
    return frozenset(out)


def return_address_of(settings: Any) -> str:
    value = getattr(settings, "return_address", "")
    return value.strip() if isinstance(value, str) else ""


def check_sample_logistics(section: Any, platforms_section: Any = None) -> None:
    """``agent.sample_logistics`` as config.json wrote it; ``SettingsError`` saying what to change.  A courier written here
    must be one ``platforms.jst_logistics`` lists when that list is there (the order would be refused at its preview)."""
    where = "config.json 的 agent.sample_logistics"
    if not isinstance(section, dict):
        raise SettingsError(f"{where} 要是一个对象")
    unknown = sorted(set(section) - set(SAMPLE_LOGISTICS_DEFAULTS))
    if unknown:
        raise SettingsError(f"{where} 里有不认识的项：{'、'.join(unknown)}")
    listed = platforms_section.get("jst_logistics") if isinstance(platforms_section, dict) else None
    listed = [listed] if isinstance(listed, str) else listed if isinstance(listed, list) else []
    allowed = {c.upper() for c in listed if isinstance(c, str) and _COURIER.match(c)}
    for tier in SAMPLE_TIERS:
        if tier not in section:
            continue
        code = section[tier]
        if code == "" and tier == "dy_vip":
            continue
        if not isinstance(code, str) or not _COURIER.match(code):
            raise SettingsError(f"{where}.{tier} 要写聚水潭的快递代码（比如 SF、ZTO）" + ("，或者留空（先核对服务）" if tier == "dy_vip" else ""))
        if allowed and code.upper() not in allowed:
            raise SettingsError(f"{where}.{tier} 写的 {code} 不在 platforms.jst_logistics 里（{'、'.join(sorted(allowed))}）：两边要对得上")
    sales = section.get("dy_vip_min_sales")
    if sales is not None and (not _real(sales) or sales < 0):
        raise SettingsError(f"{where}.dy_vip_min_sales 要是不小于 0 的数字（0 = 不按销售额认）")
    for key, most in (("dy_vip_tags", 30), ("dy_vip_accounts", 500)):
        if key in section and not (isinstance(section[key], list) and len(section[key]) <= most
                                   and all(isinstance(x, str) and x.strip() and len(x) <= 60 for x in section[key])):
            raise SettingsError(f"{where}.{key} 要是一个字符串的列表（最多 {most} 个）")


def sample_logistics_of(settings: Any) -> Dict[str, Any]:
    """The effective ``agent.sample_logistics``: the defaults with what the settings object holds over them (couriers in upper
    case).  A section that does not pass ``check_sample_logistics`` counts as not written."""
    written = getattr(settings, "sample_logistics", None)
    try:
        check_sample_logistics(written if written is not None else {})
    except SettingsError:
        written = {}
    out = {k: (list(v) if isinstance(v, list) else v) for k, v in {**SAMPLE_LOGISTICS_DEFAULTS, **(written or {})}.items()}
    for tier in SAMPLE_TIERS:
        out[tier] = str(out[tier]).upper()
    return out


def check_critic(section: Any) -> None:
    """``agent.critic`` as config.json wrote it (P13); ``SettingsError`` saying what to change."""
    where = "config.json 的 agent.critic"
    if not isinstance(section, dict):
        raise SettingsError(f"{where} 要是一个对象")
    unknown = sorted(set(section) - set(CRITIC_DEFAULTS))
    if unknown:
        raise SettingsError(f"{where} 里有不认识的项：{'、'.join(unknown)}")
    for key in ("enabled", "native"):
        if key in section and not isinstance(section[key], bool):
            raise SettingsError(f"{where}.{key} 要是 true 或 false")
    _int(section.get("min_picture_px"), 40, 8, 400, "critic.min_picture_px")
    _int(section.get("min_stock"), 15, 0, 100000, "critic.min_stock")
    for key, low, high, words in (("live_discount", 0.5, 1.0, "0.5 到 1 的小数（直播价至少是日常价的几成：0.9 = 9 折）"),
                                  ("commission_pct", 0, 100, "0 到 100 的数字（店里的佣金口径，百分比：25 = 25%）"),
                                  ("render_sec", 20, 600, "20 到 600 的秒数（出一张审阅图最多等多久）")):
        value = section.get(key)
        if value is not None and (not _real(value) or not low <= value <= high):
            raise SettingsError(f"{where}.{key} 要是 {words}")


def critic_of(settings: Any) -> Dict[str, Any]:
    """The effective ``agent.critic``: the defaults with what the settings object holds over them.  A section that does not
    pass ``check_critic`` counts as not written (the safe defaults: the critic on)."""
    written = getattr(settings, "critic", None)
    try:
        check_critic(written if written is not None else {})
    except SettingsError:
        written = {}
    return {**CRITIC_DEFAULTS, **(written or {})}


def critic_retries(settings: Any) -> int:
    """``agent.critic_max_retries`` of a settings object (the default for one without it, or with a value out of range)."""
    value = getattr(settings, "critic_max_retries", DEFAULTS["critic_max_retries"])
    if isinstance(value, bool) or not isinstance(value, int) or not 0 <= value <= CRITIC_RETRIES_MAX:
        return int(DEFAULTS["critic_max_retries"])
    return value


def _words(value: Any) -> bool:
    return (isinstance(value, list) and len(value) <= WORDS_MAX
            and all(isinstance(x, str) and 1 <= len(x.strip()) <= 20 for x in value))


def check_router(section: Any) -> None:
    """``agent.router`` as config.json wrote it (P13); ``SettingsError`` saying what to change."""
    where = "config.json 的 agent.router"
    if not isinstance(section, dict):
        raise SettingsError(f"{where} 要是一个对象")
    unknown = sorted(set(section) - set(ROUTER_DEFAULTS))
    if unknown:
        raise SettingsError(f"{where} 里有不认识的项：{'、'.join(unknown)}")
    for flag in ("enabled", "prune_tools"):
        if flag in section and not isinstance(section[flag], bool):
            raise SettingsError(f"{where}.{flag} 要是 true 或 false")
    if section.get("fast_thinking", ROUTER_DEFAULTS["fast_thinking"]) not in THINKING_LEVELS:
        raise SettingsError(f"{where}.fast_thinking 只能是 off（不想，最快）、low（少想一点）或 default（跟平时一样）")
    _int(section.get("fast_max_steps"), 4, 2, 20, "router.fast_max_steps")
    _int(section.get("fast_max_chars"), 40, 4, 200, "router.fast_max_chars")
    model = section.get("fast_model", "")
    if not isinstance(model, str) or len(model) > 80 or re.search(r"[\x00-\x1f\x7f\s]", model):
        raise SettingsError(f"{where}.fast_model 要是模型的名字（跟 provider 同一家，不带空格），或者留空（跟 provider.model 一样）")
    for key in ("fast_words", "deep_words"):
        if key in section and not _words(section[key]):
            raise SettingsError(f"{where}.{key} 要是字的列表（最多 {WORDS_MAX} 个，每个 1 到 20 个字）")


def router_of(settings: Any) -> Dict[str, Any]:
    """The effective ``agent.router``: the defaults with what the settings object holds over them (lists copied).  A section
    that does not pass ``check_router`` counts as not written."""
    written = getattr(settings, "router", None)
    try:
        check_router(written if written is not None else {})
    except SettingsError:
        written = {}
    return {k: (list(v) if isinstance(v, list) else v) for k, v in {**ROUTER_DEFAULTS, **(written or {})}.items()}


def ops_host_ok(host: Any) -> bool:
    """P14: may the console listen on ``host``?  ``localhost`` or an address literal of this machine (loopback), the home
    network (10/8, 172.16/12, 192.168/16, IPv6 fc00::/7) or Tailscale (100.64.0.0/10); never 0.0.0.0 / ``::`` (every
    address at once) and never a public one."""
    if not isinstance(host, str) or not host or len(host) > 64:
        return False
    return host.strip().lower() == "localhost" or ops_address_ok(host)


OPS_NETWORKS = tuple(ipaddress.ip_network(n) for n in ("127.0.0.0/8", "10.0.0.0/8", "172.16.0.0/12", "192.168.0.0/16",
                                                       "100.64.0.0/10", "::1/128", "fc00::/7"))


def ops_address_ok(value: Any) -> bool:
    """P14: is ``value`` an address of this machine, the home network or Tailscale (``OPS_NETWORKS``, nothing wider: not the
    documentation or link-local ranges Python also calls private)?  An IPv4 address written as IPv6 counts as itself."""
    try:
        addr = ipaddress.ip_address(str(value or "").strip())
    except ValueError:
        return False
    if addr.version == 6 and addr.ipv4_mapped is not None:
        addr = addr.ipv4_mapped
    return any(addr in net for net in OPS_NETWORKS if net.version == addr.version)


def _ops_url_ok(url: Any) -> bool:
    if url == "":
        return True
    if not isinstance(url, str) or len(url) > 200 or re.search(r"[\x00-\x20\x7f]", url):
        return False
    parts = urlparse(url)
    return parts.scheme in ("http", "https") and bool(parts.hostname) and not parts.username and not parts.password \
        and not parts.query and not parts.fragment


def trust_config(section: Any) -> Dict[str, int]:
    """Trust thresholds may be tightened. Config never names a graduated unit."""
    if not isinstance(section, dict) or set(section) - set(DEFAULTS["trust"]):
        raise SettingsError("config.json 的 agent.trust 要是一个对象，且只能包含已知配置项")
    cfg = {}
    for name, low, high in (("window", 15, 100), ("min_samples", 15, 100), ("approval_pct", 95, 100),
                            ("clean_run", 10, 100), ("max_error_pct", 0, 15), ("consecutive", 1, 2)):
        cfg[name] = _int(section.get(name), DEFAULTS["trust"][name], low, high, "trust." + name)
    if cfg["clean_run"] > cfg["min_samples"]:
        raise SettingsError("config.json 的 agent.trust.clean_run 不得大于 min_samples")
    if cfg["window"] < cfg["min_samples"]:
        raise SettingsError("config.json 的 agent.trust.window 不得小于 min_samples")
    return cfg


def browser_config(section: Any) -> Dict[str, list]:
    if not isinstance(section, dict) or set(section) - {"allowed_domains"}:
        raise SettingsError("agent.readonly_browser 只能设置 allowed_domains")
    hosts = section.get("allowed_domains", [])
    if not isinstance(hosts, list) or len(hosts) > 64:
        raise SettingsError("agent.readonly_browser.allowed_domains 要是最多 64 个完整域名的列表")
    result = []
    for host in hosts:
        if not isinstance(host, str) or len(host) > 253 or not re.fullmatch(
                r"(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}", host, re.I | re.ASCII
        ) or host.lower().endswith((".localhost", ".local", ".internal", ".lan", ".home", ".arpa")):
            raise SettingsError("agent.readonly_browser.allowed_domains 只接受完整公网域名，不填网址、通配符或 IP")
        result.append(host.lower())
    return {"allowed_domains": list(dict.fromkeys(result))}


def pipeline_config(section: Any) -> Dict[str, Any]:
    base = DEFAULTS["pipeline"]
    if not isinstance(section, dict) or set(section) - set(base):
        raise SettingsError("config.json 的 agent.pipeline 只能包含已知配置项")
    cfg = {**base, **section}
    for name in ("enabled", "morning", "evening"):
        if not isinstance(cfg[name], bool):
            raise SettingsError(f"agent.pipeline.{name} 要是 true 或 false")
    for name in ("morning_at", "evening_at"):
        if not isinstance(cfg[name], str) or not _HHMM.fullmatch(cfg[name]):
            raise SettingsError(f"agent.pipeline.{name} 要写成 HH:MM")
        cfg[name] = cfg[name].zfill(5)
    if cfg["morning_at"] >= cfg["evening_at"]:
        raise SettingsError("agent.pipeline 早报时间要早于晚报")
    for key, low, high in (("poll_sec", 10, 600), ("batch_size", 1, 20), ("check_hours", 1, 12),
                           ("cooldown_hours", 1, 168), ("daily_limit", 1, 100), ("try_followup_hours", 1, 168),
                           ("try_until_hours", 2, 336), ("return_remind_days", 1, 365), ("review_hours", 1, 168),
                           ("risk_count", 2, 20), ("min_stock", 1, 10000), ("list_hours", 1, 72)):
        if cfg[key] is None:
            raise SettingsError(f"agent.pipeline.{key} 不能为空")
        _int(cfg[key], base[key], low, high, "pipeline." + key)
    if cfg["try_followup_hours"] >= cfg["try_until_hours"] or cfg["try_until_hours"] >= cfg["return_remind_days"] * 24:
        raise SettingsError("agent.pipeline 请按试戴开始、试戴截止、催退的先后设置时间")
    return cfg


def memory_config(section: Any) -> Dict[str, Any]:
    where = "config.json 的 agent.memory"
    if not isinstance(section, dict) or set(section) - set(DEFAULTS["memory"]):
        raise SettingsError(f"{where} 要是一个对象，且只能包含已知配置项")
    cfg = {**DEFAULTS["memory"], **section}
    if not isinstance(cfg["enabled"], bool):
        raise SettingsError(f"{where}.enabled 要是 true 或 false")
    if not isinstance(cfg["digest_at"], str) or not _HHMM.fullmatch(cfg["digest_at"]):
        raise SettingsError(f"{where}.digest_at 要写成 HH:MM")
    for name, low, high in (("max_items", 1, 8), ("max_chars", 1, 1200), ("daily_limit", 1, 5),
                            ("reason_minutes", 5, 10), ("poll_sec", 5, 600)):
        cfg[name] = _int(cfg[name], DEFAULTS["memory"][name], low, high, "memory." + name)
    return cfg


def check_ops_console(section: Any) -> None:
    """``agent.ops_console`` as config.json wrote it (P14); ``SettingsError`` saying what to change."""
    where = "config.json 的 agent.ops_console"
    if not isinstance(section, dict):
        raise SettingsError(f"{where} 要是一个对象")
    unknown = sorted(set(section) - set(OPS_CONSOLE_DEFAULTS))
    if unknown:
        raise SettingsError(f"{where} 里有不认识的项：{'、'.join(unknown)}")
    if "enabled" in section and not isinstance(section["enabled"], bool):
        raise SettingsError(f"{where}.enabled 要是 true 或 false")
    if section.get("mode", "wechat_only") not in OPS_MODES:
        raise SettingsError(f"{where}.mode 只能是 wechat_only（卡照旧全发微信）、hybrid（微信一行提醒，工作台看图点按钮）"
                            "或 console_first（只在工作台审批，微信隔一阵提醒一次待办）")
    if "host" in section and not ops_host_ok(section["host"]):
        raise SettingsError(f"{where}.host 只能是本机（127.0.0.1）或家里内网 / Tailscale 的地址（10.x、192.168.x、100.x …），"
                            "不能是 0.0.0.0，也不能是公网地址")
    _int(section.get("port"), 8765, 1024, 65535, "ops_console.port")
    if not _ops_url_ok(section.get("public_url", "")):
        raise SettingsError(f"{where}.public_url 要是 http:// 或 https:// 开头的地址（手机上打开工作台用的，不带账号密码和 ? 后面的东西），"
                            "或者留空")
    _int(section.get("session_hours"), 12, 1, 168, "ops_console.session_hours")
    _int(section.get("refresh_sec"), 5, 2, 120, "ops_console.refresh_sec")
    _int(section.get("remind_minutes"), 10, 1, 240, "ops_console.remind_minutes")
    _int(section.get("recent_hours"), 6, 1, 72, "ops_console.recent_hours")


def ops_console_of(settings: Any) -> Dict[str, Any]:
    """The effective ``agent.ops_console``: the defaults with what the settings object holds over them.  A section that does
    not pass ``check_ops_console`` counts as not written (the safe defaults: the console off)."""
    written = getattr(settings, "ops_console", None)
    try:
        check_ops_console(written if written is not None else {})
    except SettingsError:
        written = {}
    return {**OPS_CONSOLE_DEFAULTS, **(written or {})}


def _desktop_preferences(section):
    """Process-only display and quiet hours. Never accept permissions from the launcher."""
    if os.environ.get("WEBOT_WATCH_LAUNCH") != "desktop_supervisor":
        return
    style = os.environ.get("WEBOT_CARD_STYLE")
    if style in CARD_STYLES:
        section["card_style"] = style
    quiet = os.environ.get("WEBOT_QUIET_HOURS")
    if quiet:
        try:
            hours = json.loads(quiet)
            if not isinstance(hours, dict) or set(hours) != {"enabled", "start", "end"}:
                raise ValueError()
            check_autonomy({"quiet_hours": hours})
        except (ValueError, TypeError, RecursionError) as exc:
            raise SettingsError("桌面静默时段无效") from exc
        cfg = section["autonomy"] = dict(section.get("autonomy") or {})
        cfg["quiet_hours"] = {**(cfg.get("quiet_hours") or {}), **hours}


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
        _int(concurrency.get("bg_workers"), 1, 1, BG_WORKERS_MAX, "concurrency.bg_workers")
        if "enable_async_operator" in concurrency and not isinstance(concurrency["enable_async_operator"], bool):
            raise SettingsError("config.json 的 agent.concurrency.enable_async_operator 要是 true 或 false")
    if section.get("autonomy") is not None:
        check_autonomy(section["autonomy"])
    if config_file is None and os.environ.get("WEBOT_WATCH_LAUNCH") == "desktop_supervisor":
        _desktop_preferences(section)
        config["agent"] = section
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
    try:
        vision = chat_vision.limits(section)
    except ValueError as exc:
        raise SettingsError(str(exc)) from None
    receipt = section.get("delegation_write_receipt", DEFAULTS["delegation_write_receipt"])
    if receipt not in ("compact", "realtime_writes"):
        raise SettingsError("config.json 的 agent.delegation_write_receipt 只能是 compact / realtime_writes")
    naming = section.get("auto_name_group", DEFAULTS["auto_name_group"])
    template = section.get("group_name_template", DEFAULTS["group_name_template"])
    if type(naming) is not bool or not isinstance(template, str) or template.count("{达人名}") != 1 or not template.replace("{达人名}", "").strip():
        raise SettingsError("auto_name_group 须为布尔值，group_name_template 须有品牌和一个 {达人名}")
    tolerant = section.get("continue_on_unverified_independent")
    if tolerant is not None and not isinstance(tolerant, bool):
        raise SettingsError("config.json 的 agent.continue_on_unverified_independent 要是 true 或 false")
    alert_hours = section.get("platform_alert_hours")
    if alert_hours is not None and (not _real(alert_hours) or not 0 <= alert_hours <= 48):
        raise SettingsError("config.json 的 agent.platform_alert_hours 要是 0 到 48 的小时数（0 = 每次都提醒）")
    alert_max = section.get("platform_alert_max_hours")
    if alert_max is not None and (not _real(alert_max) or not 0 <= alert_max <= 72):
        raise SettingsError("config.json 的 agent.platform_alert_max_hours 要是 0 到 72 的小时数（0 = 不拉长，一直按 "
                            "platform_alert_hours 的间隔提醒）")
    seconds = {}
    for key, low, high, unit in (("read_cache_sec", 0, 600, "秒（0 = 不记）"), ("sheet_fast_sec", 0, 900, "秒（0 = 不限时、不出本地简版）"),
                                 ("sheet_fetch_timeout_sec", 1, 30, "秒")):
        value = section.get(key)
        if value is not None and (not _real(value) or not low <= value <= high):
            raise SettingsError(f"config.json 的 agent.{key} 要是 {low} 到 {high} 的{unit}")
        seconds[key] = float(DEFAULTS[key] if value is None else value)
    own = _own_phones(section.get("own_public_phones"))
    address = section.get("return_address")
    if address is None:
        address = ""
    if isinstance(address, str):
        address = address.replace("\r\n", "\n").strip()
    if not isinstance(address, str) or len(address) > RETURN_ADDRESS_MAX or re.search(r"[\x00-\x09\x0b-\x1f\x7f{}｛｝]", address):
        raise SettingsError(f"config.json 的 agent.return_address 要是一段文字（店铺官方的退样收件信息，最多 {RETURN_ADDRESS_MAX} 个字，"
                            "不带花括号和控制字符）")
    window = section.get("rate_requeue_sec")
    if window is None:
        window = DEFAULTS["rate_requeue_sec"]
    if not (isinstance(window, list) and len(window) == 2 and all(_real(x) for x in window) and 5 <= window[0] <= window[1] <= 3600):
        raise SettingsError("config.json 的 agent.rate_requeue_sec 要是 [最少秒, 最多秒]（5 到 3600，前一个不大于后一个）")
    logistics = section.get("sample_logistics")
    if logistics is not None:
        check_sample_logistics(logistics, config.get("platforms"))
    hours = {}
    for key, low, high in (("quick_answer_hours", 1, 72), ("sheet_repeat_hours", 0, 168)):
        value = section.get(key)
        if value is not None and (not _real(value) or not low <= value <= high):
            raise SettingsError(f"config.json 的 agent.{key} 要是 {low} 到 {high} 的小时数")
        hours[key] = float(DEFAULTS[key] if value is None else value)
    slow = section.get("live_slow_sec", DEFAULTS["live_slow_sec"])
    if not _real(slow) or not 0 < slow <= 86400:
        raise SettingsError("agent.live_slow_sec 请填大于零且不超过一天的秒数")
    style = section.get("card_style")
    if style is not None and style not in CARD_STYLES:
        raise SettingsError(f"config.json 的 agent.card_style 只能是 {' / '.join(CARD_STYLES)}（compact：卡上不重复；verbose：照旧全列；clean：微信极简）")
    daemon = section.get("hat_daemon", {})
    if not isinstance(daemon, dict) or set(daemon) - set(DEFAULTS["hat_daemon"]):
        raise SettingsError("config.json 的 agent.hat_daemon 只能设置 enabled、idle_sec、cache_max")
    daemon = {**DEFAULTS["hat_daemon"], **daemon}
    if not isinstance(daemon["enabled"], bool):
        raise SettingsError("config.json 的 agent.hat_daemon.enabled 要是 true 或 false")
    switches = {}
    for key in ("inprocess_catalog", "reuse_chat_snapshot", "ships_fast_path", "suppress_stale_on_again", "hat_auto_refresh"):
        value = section.get(key)
        if value is not None and not isinstance(value, bool):
            raise SettingsError(f"config.json 的 agent.{key} 要是 true 或 false")
        switches[key] = DEFAULTS[key] if value is None else value
    critic = section.get("critic")
    if critic is not None:
        check_critic(critic)
    router = section.get("router")
    if router is not None:
        check_router(router)
    ops = section.get("ops_console")
    if ops is not None:
        check_ops_console(ops)
    provider = provider_of(config)
    if (router or {}).get("fast_thinking") == "low" and provider["max_tokens"] <= THINKING_BUDGET_MIN:
        raise SettingsError(f"config.json 的 agent.provider.max_tokens 要大于思考预算（{THINKING_BUDGET_MIN}）：router.fast_thinking 写了 low")
    return Settings(
        home=base, config=config, config_file=path, provider=provider, **vision, auto_name_group=naming, group_name_template=template,
        looks_per_hour=_int(section.get("looks_per_hour"), DEFAULTS["looks_per_hour"], 1, 3600, "looks_per_hour"),
        first_looks_per_hour=_int(section.get("first_looks_per_hour"), DEFAULTS["first_looks_per_hour"], 1, 3600, "first_looks_per_hour"),
        catalog_fresh_hours=_int(section.get("catalog_fresh_hours"), DEFAULTS["catalog_fresh_hours"], 1, 720, "catalog_fresh_hours"),
        daily_pause_after=_int(section.get("daily_pause_after"), DEFAULTS["daily_pause_after"], 2, 100, "daily_pause_after"),
        delegation_write_receipt=receipt,
        stock_max_delta=_int(section.get("stock_max_delta"), DEFAULTS["stock_max_delta"], 1, 10000000, "stock_max_delta"),
        stock_max_rows=_int(section.get("stock_max_rows"), DEFAULTS["stock_max_rows"], 1, 100, "stock_max_rows"),
        stock_read_seconds=_int(section.get("stock_read_seconds"), DEFAULTS["stock_read_seconds"], 30, 3600, "stock_read_seconds"),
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
        platform_alert_max_hours=float(DEFAULTS["platform_alert_max_hours"] if alert_max is None else alert_max),
        platform_probe_minutes=_int(section.get("platform_probe_minutes"), DEFAULTS["platform_probe_minutes"], 0, 240,
                                    "platform_probe_minutes"),
        read_cache_sec=seconds["read_cache_sec"], sheet_fast_sec=seconds["sheet_fast_sec"],
        sheet_fetch_workers=_int(section.get("sheet_fetch_workers"), DEFAULTS["sheet_fetch_workers"], 1, 8, "sheet_fetch_workers"),
        sheet_fetch_timeout_sec=seconds["sheet_fetch_timeout_sec"],
        own_public_phones=own, return_address=address,
        rate_requeue_sec=(float(window[0]), float(window[1])),
        rate_requeue_max=_int(section.get("rate_requeue_max"), DEFAULTS["rate_requeue_max"], 0, 100, "rate_requeue_max"),
        sample_logistics={k: (list(v) if isinstance(v, list) else v) for k, v in {**SAMPLE_LOGISTICS_DEFAULTS, **(logistics or {})}.items()},
        ship_note_days=_int(section.get("ship_note_days"), DEFAULTS["ship_note_days"], 1, 60, "ship_note_days"),
        live_slow_sec=float(slow),
        notice_chars=_int(section.get("notice_chars"), DEFAULTS["notice_chars"], 80, 4000, "notice_chars"),
        card_style=DEFAULTS["card_style"] if style is None else style,
        sheet_min_side=_int(section.get("sheet_min_side"), DEFAULTS["sheet_min_side"], 96, 512, "sheet_min_side"),
        quick_answer_hours=hours["quick_answer_hours"], sheet_repeat_hours=hours["sheet_repeat_hours"],
        critic_max_retries=_int(section.get("critic_max_retries"), DEFAULTS["critic_max_retries"], 0, CRITIC_RETRIES_MAX,
                                "critic_max_retries"),
        critic={**CRITIC_DEFAULTS, **(critic or {})},
        router={k: (list(v) if isinstance(v, list) else v) for k, v in {**ROUTER_DEFAULTS, **(router or {})}.items()},
        readonly_browser=browser_config(section.get("readonly_browser", {})),
        pipeline=pipeline_config(section.get("pipeline", {})),
        trust=trust_config(section.get("trust", {})),
        memory=memory_config(section.get("memory", {})),
        ops_console={**OPS_CONSOLE_DEFAULTS, **(ops or {})},
        hat_daemon=dict(enabled=daemon["enabled"],
                        idle_sec=_int(daemon.get("idle_sec"), DEFAULTS["hat_daemon"]["idle_sec"], 1, 86400, "hat_daemon.idle_sec"),
                        cache_max=_int(daemon.get("cache_max"), DEFAULTS["hat_daemon"]["cache_max"], 0, 256, "hat_daemon.cache_max")),
        hat_sync_minutes=_int(section.get("hat_sync_minutes"), DEFAULTS["hat_sync_minutes"], 30, 720, "hat_sync_minutes"),
        hat_sync_gap_sec=_int(section.get("hat_sync_gap_sec"), 4, 3, 30, "hat_sync_gap_sec"),
        **switches)


def clean_cards(settings: Any) -> bool:
    return getattr(settings, "card_style", None) == "clean"


def compact_cards(settings: Any) -> bool:
    """P12: does this machine show compact cards (``agent.card_style``; the default, also for a settings object without the
    field)?  ``verbose`` keeps every line as before."""
    return getattr(settings, "card_style", DEFAULTS["card_style"]) != "verbose"


def prepare(settings: Settings) -> None:
    """The agent's folders, private to this user (0700 where the system knows modes)."""
    for folder in (settings.agent_home, settings.runs_dir, settings.workspace, *(settings.workspace / n for n in WORK_FOLDERS)):
        folder.mkdir(parents=True, exist_ok=True)
        try:
            os.chmod(folder, 0o700)
        except OSError:
            pass
