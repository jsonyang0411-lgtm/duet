#!/usr/bin/env python3
"""直播千川投放的确定性执行内核（设计：docs/live-ops-design.md 第二、三节）。

子命令 ``doctor`` / ``snapshot`` / ``prepare`` / ``commit`` / ``ledger`` / ``task-spec``：stdout 只输出一个 UTF-8 JSON 对象，
日志走 stderr 与 ``<workspace>/logs/qc_engine.log``。``--execute`` 只在 ``commit`` 的 ``_execute`` 一处追加；7 道硬风控全部
在本文件，限额来自 ``limits.json``（启动即按内置 Schema 校验，不合法一律拒绝运行；v2 新增的可选字段缺省自动取默认值）。

v2 升级：退出码 41 结构化区分 ``abort_reason``（新出单 / 重读超时 / 状态变化 / 读数失败）；放量止损区分叠投（默认 ¥25）
与铺底（默认 ¥30）；非 ``--fresh`` 的 ``snapshot`` 在本地缓存过期后可只读复用 2 分钟看板快照（``prepare`` / ``commit``
关前重读 / ``--fresh`` 永远直连千川）；``snapshot`` 补齐主计划自身口径、较上轮增量、素材明细与五分组追投视图。

平台读写经由 ``runner(argv) -> DyResult``：生产用 ``node_runner``（Douyin-engineering 的 ``node bin/dy.mjs``），
测试注入离线桩。只用标准库；文件锁复用 ``src/prm/oscompat.py``（按路径加载，不改它）；``snapshot --png`` 的战报图由同目录
``render_card.py`` 画（要 Pillow，画不成只记进 ``problems``，不影响数据）。
"""

from __future__ import annotations

import argparse
import hashlib
import math
from contextlib import contextmanager
from concurrent.futures import Future, ThreadPoolExecutor
from contextvars import ContextVar, copy_context
from copy import deepcopy
import importlib.util
import json
import logging
import os
import re
import secrets
import socket
import subprocess
import sys
import tempfile
import threading
import time
import unicodedata
from dataclasses import dataclass
from datetime import datetime, timedelta, timezone
from pathlib import Path
from typing import Any, Callable, Optional

try:
    from src.live_ops.trace import span
except ModuleNotFoundError as exc:
    if exc.name != "src":
        raise
    # 单独执行 tools/live_ops/qc_engine.py 时仓库根目录不在模块路径上。
    from contextlib import nullcontext

    def span(stage, **fields):
        return nullcontext(fields)

EXIT_OK = 0
EXIT_ERROR_OR_UNCERTAIN = 1
EXIT_USAGE = 2
EXIT_LIMIT_REJECTED = 40
EXIT_FRESH_READ_ABORTED = 41
EXIT_ALREADY_COMMITTED = 42
EXIT_LOCK_TIMEOUT = 43
EXIT_RISK_WALL = 76
EXIT_LOGIN_EXPIRED = 77
EXIT_ACCOUNT_MISMATCH = 79
EXIT_INTERRUPTED = 130
EXIT_NAMES = {
    EXIT_OK: "OK", EXIT_ERROR_OR_UNCERTAIN: "ERROR_OR_UNCERTAIN", EXIT_USAGE: "USAGE_ERROR",
    EXIT_LIMIT_REJECTED: "LIMIT_REJECTED", EXIT_FRESH_READ_ABORTED: "FRESH_READ_ABORTED",
    EXIT_ALREADY_COMMITTED: "ALREADY_COMMITTED", EXIT_LOCK_TIMEOUT: "LOCK_TIMEOUT", EXIT_RISK_WALL: "RISK_WALL",
    EXIT_LOGIN_EXPIRED: "LOGIN_EXPIRED", EXIT_ACCOUNT_MISMATCH: "ACCOUNT_MISMATCH", EXIT_INTERRUPTED: "INTERRUPTED",
}
URGENT_EXITS = (EXIT_RISK_WALL, EXIT_LOGIN_EXPIRED, EXIT_ACCOUNT_MISMATCH)

BEIJING = timezone(timedelta(hours=8))
SUBCOMMANDS = ("doctor", "snapshot", "prepare", "commit", "ledger", "task-spec")
SOURCES = ("fast", "ai", "sentinel")
MAX_STOP_TASKS = 10            # heat-stop 单次最多 10 个任务（平台约束）
NOBID_MIN_BUDGET = 100.0       # 放量追投最低总预算（平台约束）
BUDGET_STEP_MIN = 10.0         # 改预算至少变动 ¥10（平台约束）
EPS = 1e-9
LIVE_STATUS = "delivery-ok"    # 大计划在投（千川 deliveryTypeName "DeliveryOk"）
OFF_STATUS = "live-room-off"   # 直播间已下播（"LiveRoomOff"）
NET_ROI_ACTION = 576           # deepExternalAction：净成交 ROI
ABORT_REASONS = ("new_orders", "read_too_slow", "status_changed", "read_failed")
HEAT_GROUPS = ("叠投", "放量·画面", "铺底", "控本", "搜索")
SENTINEL_DEFAULTS = {
    "poll_interval_sec": 30,
    "nobid_stop_cost_yuan": 25.0,
    "pudi_stop_cost_yuan": 30.0,
    "nobid_confirm_sec": 300,
}
DEFAULT_DASHBOARD_MAX_AGE_SEC = 150.0
DEFAULT_BUSINESS_DAY_START_HOUR = 6   # 业务日几点切换：夜场一般 3、4 点前下播，6 点前后没有直播
DASHBOARD_CLOCK_SKEW_SEC = 60.0


class EngineError(Exception):
    """一次运行的非零结局：``code`` 是进程退出码，``extra`` 并入 stdout 的 JSON。"""

    def __init__(self, code: int, message: str, **extra: Any):
        super().__init__(message)
        self.code = code
        self.message = message
        if code in (EXIT_LIMIT_REJECTED, EXIT_FRESH_READ_ABORTED):
            extra.setdefault("category", "budget" if any("budget" in v for v in extra.get("violations", [])) else "risk")
            extra.setdefault("summary", message if extra.get("checks") else "风控已拦截，请核对执行权限和最新状态")
        self.extra = extra


def usage(message: str, category="input", **extra) -> EngineError:
    return EngineError(EXIT_USAGE, message, category=category, summary=message, **extra)


def _refusal_code(data):
    # CLI 的 REFUSED 代表状态冲突。仅认可平台明确拒绝且 CLI 复读未发生变更的单目标结果。
    items = data.get("items")
    if (data.get("overall") != "FAILED" or type(data.get("platformWrites")) is not int or data["platformWrites"] != 1
            or not isinstance(items, list) or len(items) != 1 or not isinstance(items[0], dict)
            or items[0].get("outcome") != "FAILED" or items[0].get("notSent") or data.get("anomalies")):
        return None
    detail = str(items[0].get("detail", ""))
    match = re.match(r"the platform refused this write and said why: status_code ([1-9][0-9]{0,8})\b", detail)
    if match and detail.endswith("A later read confirms the value did not change."):
        return int(match[1])


_LOG_LOCK = threading.Lock()
_MISSING_TAB = "未找到千川投放页，请在专用浏览器确认登录并打开对应账户的投放管理"


def _cli_diagnostic(stderr: bytes) -> str:
    # CLI 的错误标识在行首，提示后可能还有很长的堆栈。只保留一条已知诊断或末尾片段。
    text = stderr.decode("utf-8", "replace")
    for line in text.splitlines():
        if line.lstrip().startswith(("[NO_SITE_TAB]", "[IDENTITY_UNVERIFIABLE]")):
            return line[:2000]
    return text[-2000:]


def cli_failure(result, phase, command=""):
    """只提取约定的机器字段。stderr、平台原文、未知返回值都不进群。"""
    data = result.data if isinstance(result.data, dict) else {}
    diagnostic = result.stderr if (
        phase in ("read", "preview", "execute") and not data and result.code == EXIT_ERROR_OR_UNCERTAIN and isinstance(result.stderr, str)
    ) else ""
    if result.code in URGENT_EXITS:
        reason = {76: "遇到平台风控，请先完成验证", 77: "登录过期，请重新登录", 79: "账号不匹配，请核对店铺"}[result.code]
        category = "risk"
    elif _refusal_code(data):
        category, reason = "refused", f"平台明确拒绝（业务码 {_refusal_code(data)}），请核对权限和参数"
    elif data.get("overall") == "REFUSED":
        category, reason = "risk", "当前状态与预览不一致，请重新查数和预览"
    elif data.get("overall") == "FAILED" and data.get("platformWrites") == 0:
        category, reason = "command", "命令未发出，请核对连接和操作条件"
    elif result.stderr == "timeout" or isinstance(result.stderr, str) and result.stderr.startswith(("OSError:", "FileNotFoundError:")):
        category, reason = "command", "命令超时或无法启动，请检查网络和千川连接"
    elif re.search(r"(?m)^[ \t]*\[NO_SITE_TAB\](?:\s|$)", diagnostic):
        category, reason = "command", _MISSING_TAB
    elif re.search(
            r"(?m)^[ \t]*\[IDENTITY_UNVERIFIABLE\] [^\r\n]*\[HTTP_STATUS\] 巨量千川 identity precheck: HTTP 403\b", diagnostic):
        category, reason = "command", "千川账号校验被拒（HTTP 403），请检查专用浏览器的登录状态和账户权限"
    elif not data:
        category, reason = "parse", "没有结构化回包，原因未知，请核对千川连接"
    elif result.code == EXIT_USAGE:
        category, reason = "input", "命令参数未通过校验，请核对参数"
    else:
        category, reason = "command", "命令异常，具体原因未知，请检查网络和千川连接"
    if phase == "execute" and diagnostic and category == "command":
        category, reason = "parse", f"未收到有效写入回执，结果待核对，请勿重发。{reason}"
    code = result.code if result.code in (*URGENT_EXITS, EXIT_USAGE) else EXIT_ERROR_OR_UNCERTAIN
    return EngineError(code, (command + "：" if command else "") + reason, category=category, summary=reason,
                       phase=phase, cli_code=result.code)


def _command_params(plan):
    args = plan["calls"][0][1]
    return dict(zip(args[::2], args[1::2]))


CREATE_ACTIONS = ("heat_start", "boost_start", "search_boost_start", "heating_create")


_BUDGET_KEYS = {
    "heat_start_nobid": "single_nobid_max_yuan", "heat_edit_nobid": "single_nobid_max_yuan",
    "heat_start_custom_deal": "single_custom_daily_max_yuan", "heat_start_custom_net_roi": "single_custom_daily_max_yuan",
    "heat_edit_custom": "single_custom_daily_max_yuan", "boost_start": "single_boost_max_yuan",
    "boost_edit": "single_boost_max_yuan", "search_boost_start": "single_search_boost_max_yuan",
    "heating_create": "single_heating_max_yuan", "heating_edit": "single_heating_max_yuan",
}


# --------------------------------------------------------------------------------------------------------------------
# limits.json：Schema（与设计文档 3.1 一致）与校验

def _obj(required: list, properties: dict) -> dict:
    return {"type": "object", "additionalProperties": False, "required": required, "properties": properties}


def _num(lo: float, hi: Optional[float] = None, kind: str = "number") -> dict:
    spec = {"type": kind, "minimum": lo}
    if hi is not None:
        spec["maximum"] = hi
    return spec


LIMITS_SCHEMA = _obj(
    ["version", "account", "runtime", "approval", "budgets", "roi_guards", "heating_guards", "fresh_read", "sentinel",
     "action_maturity"],
    {
        "version": {"const": 1},
        "account": _obj(["expect_aavid", "expect_shop_id", "cdp_endpoint", "default_live_plan_id"], {
            "expect_aavid": {"type": "string", "pattern": r"^[0-9]{6,24}$"},
            "expect_shop_id": {"type": "string", "pattern": r"^[0-9]{4,24}$"},
            "cdp_endpoint": {"type": "string", "pattern": r"^(http|ws)://127\.0\.0\.1:[0-9]{2,5}(/[^\s]*)?$"},
            "default_live_plan_id": {"type": "string", "pattern": r"^(|[0-9]{6,24})$"},
        }),
        "runtime": _obj(["writer_host", "allow_beta_execute", "snapshot_cache_ttl_sec", "write_lock_timeout_sec"], {
            "writer_host": {"type": "string", "minLength": 1},
            "allow_beta_execute": {"type": "boolean"},
            "snapshot_cache_ttl_sec": _num(5, 120, "integer"),
            "write_lock_timeout_sec": _num(5, 120, "integer"),
            "dashboard_snapshot_path": {"type": "string"},
            "dashboard_max_age_sec": _num(15, 600, "integer"),
            "business_day_start_hour": _num(0, 12, "integer"),
        }),
        "approval": _obj(["approver_wxid", "plan_ttl_sec"], {
            "approver_wxid": {"type": "string", "minLength": 3},
            "plan_ttl_sec": _num(60, 900, "integer"),
        }),
        "budgets": _obj(
            ["single_nobid_max_yuan", "single_custom_daily_max_yuan", "single_boost_max_yuan",
             "single_search_boost_max_yuan", "single_heating_max_yuan", "session_added_budget_cap_yuan",
             "min_custom_budget_to_bid_ratio"],
            {
                "single_nobid_max_yuan": _num(100, 5000),
                "single_custom_daily_max_yuan": _num(100, 5000),
                "single_boost_max_yuan": _num(100, 5000),
                "single_search_boost_max_yuan": _num(100, 2400),
                "single_heating_max_yuan": _num(100, 3000),
                "session_added_budget_cap_yuan": _num(100, 50000),
                "min_custom_budget_to_bid_ratio": _num(5.0),
            }),
        "roi_guards": _obj(
            ["main_plan_max_drop_per_step", "main_plan_max_drops_per_day", "main_plan_min_roi_floor",
             "main_plan_max_raise_pct"],
            {
                "main_plan_max_drop_per_step": _num(0.05, 2.0),
                "main_plan_max_drops_per_day": _num(1, 5, "integer"),
                "main_plan_min_roi_floor": _num(1.0),
                "main_plan_max_raise_pct": _num(0.01, 0.5),
            }),
        "heating_guards": _obj(["max_bid_edits_per_plan_per_day", "max_bid_yuan"], {
            "max_bid_edits_per_plan_per_day": _num(1, 2, "integer"),
            "max_bid_yuan": _num(0.1, 20.0),
        }),
        "fresh_read": _obj(["enabled", "max_age_sec", "abort_on_new_orders"], {
            "enabled": {"type": "boolean"},
            "max_age_sec": _num(1, 30, "integer"),
            "abort_on_new_orders": {"type": "boolean"},
        }),
        "sentinel": _obj(
            ["pre_live_check_time", "report_interval_min", "poll_interval_sec", "nobid_stop_cost_yuan",
             "alert_cooldown_min"],
            {
                "pre_live_check_time": {"type": "string", "pattern": r"^(?:[01][0-9]|2[0-3]):[0-5][0-9]$"},
                "report_interval_min": _num(5, 60, "integer"),
                "poll_interval_sec": _num(15, 300, "integer"),
                "nobid_stop_cost_yuan": _num(10, 200),
                "pudi_stop_cost_yuan": _num(5, 500),
                "nobid_confirm_sec": _num(0, 1800, "integer"),
                "alert_cooldown_min": _num(5, 60, "integer"),
            }),
        "action_maturity": {"type": "object", "additionalProperties": {"enum": ["ga", "beta", "disabled"]}},
    })

_TYPES = {
    "object": lambda v: isinstance(v, dict),
    "string": lambda v: isinstance(v, str),
    "boolean": lambda v: isinstance(v, bool),
    "integer": lambda v: isinstance(v, int) and not isinstance(v, bool),
    "number": lambda v: isinstance(v, (int, float)) and not isinstance(v, bool) and v == v and abs(v) != float("inf"),
}


def schema_problems(value: Any, schema: dict = LIMITS_SCHEMA, at: str = "limits") -> list:
    """``value`` 对照 ``schema``（本文件用到的 JSON Schema 子集）的全部问题，空列表即合法。"""
    problems = []
    if "const" in schema and (value != schema["const"] or isinstance(value, bool)):
        return [f"{at} 必须是 {schema['const']!r}"]
    if "enum" in schema and value not in schema["enum"]:
        return [f"{at} 必须是 {' / '.join(schema['enum'])} 之一"]
    kind = schema.get("type")
    if kind and not _TYPES[kind](value):
        return [f"{at} 类型应为 {kind}"]
    if kind == "string":
        if len(value) < schema.get("minLength", 0):
            problems.append(f"{at} 至少 {schema['minLength']} 个字符")
        if "pattern" in schema and not re.fullmatch(schema["pattern"], value):
            problems.append(f"{at} 格式不对（应匹配 {schema['pattern']}）")
        elif at.endswith(".cdp_endpoint") and not 1 <= int(value.split(":", 2)[2].split("/", 1)[0]) <= 65535:
            problems.append(f"{at} 端口必须为 1 至 65535")
    if kind in ("integer", "number"):
        if "minimum" in schema and value < schema["minimum"]:
            problems.append(f"{at} 不能小于 {schema['minimum']}")
        if "maximum" in schema and value > schema["maximum"]:
            problems.append(f"{at} 不能大于 {schema['maximum']}")
    if kind == "object":
        properties = schema.get("properties", {})
        for name in schema.get("required", []):
            if name not in value:
                problems.append(f"{at}.{name} 缺失")
        extra = schema.get("additionalProperties", True)
        for name, item in value.items():
            if name in properties:
                problems.extend(schema_problems(item, properties[name], f"{at}.{name}"))
            elif extra is False:
                problems.append(f"{at}.{name} 是未知字段")
            elif isinstance(extra, dict):
                problems.extend(schema_problems(item, extra, f"{at}.{name}"))
    return problems


def load_limits(path) -> dict:
    """读并校验 ``limits.json``；读不到、不是 JSON、不合 Schema 都是 ``USAGE_ERROR``（什么都不做）。"""
    try:
        data = json.loads(Path(path).read_text(encoding="utf-8"))
    except (OSError, ValueError) as e:
        raise EngineError(EXIT_USAGE, f"limits.json 读不了（{type(e).__name__}）：{path}", problems=[str(e)])
    problems = schema_problems(data)
    if problems:
        raise EngineError(EXIT_USAGE, "limits.json 不合法，拒绝运行", problems=problems)
    return data


# --------------------------------------------------------------------------------------------------------------------
# 平台命令行

@dataclass
class DyResult:
    code: int
    data: Any = None
    stderr: str = ""


def node_runner(dy_dir: str, cdp_endpoint: str, timeout: float = 120.0, node_bin: str = "") -> Callable[[list], DyResult]:
    """生产 runner：在 Douyin-engineering 目录下跑 ``argv``，CDP 端口钉死为 ``limits.account.cdp_endpoint``。

    ``node_bin``（或环境变量 ``LIVE_OPS_NODE_BIN``）适配 Windows 上 Node 不在 PATH、装在自定义目录的场景。
    """
    binary = str(node_bin or os.environ.get("LIVE_OPS_NODE_BIN") or "node").strip() or "node"

    def run(argv: list) -> DyResult:
        env = dict(os.environ, DY_CDP_ENDPOINT=cdp_endpoint)
        if "--execute" in argv:
            env["DY_LIVE_OPS_ORIGIN"] = "robot"
        cmd = [binary, *argv[1:]] if argv and argv[0] == "node" else list(argv)
        try:
            done = subprocess.run(cmd, cwd=dy_dir, env=env, capture_output=True, timeout=timeout)
        except subprocess.TimeoutExpired:
            return DyResult(EXIT_ERROR_OR_UNCERTAIN, None, "timeout")
        except OSError as e:
            return DyResult(EXIT_ERROR_OR_UNCERTAIN, None, f"{type(e).__name__}: {e}")
        text = done.stdout.decode("utf-8", "replace").strip()
        try:
            data = json.loads(text) if text else None
        except ValueError:
            data = None
        return DyResult(done.returncode, data, _cli_diagnostic(done.stderr))
    def preview_stack(tiers, account):
        payload = {"tiers": tiers, "aavid": account["expect_aavid"], "shop": account["expect_shop_id"]}
        try:
            done = subprocess.run([binary, "bin/heat-previews.mjs"], cwd=dy_dir,
                                  env=dict(os.environ, DY_CDP_ENDPOINT=cdp_endpoint),
                                  input=json.dumps(payload).encode(), capture_output=True,
                                  timeout=45 + timeout * ((len(tiers) + 1) // 2))
        except (OSError, subprocess.TimeoutExpired) as exc:
            raise cli_failure(DyResult(EXIT_ERROR_OR_UNCERTAIN, None, "timeout"), "preview") from exc
        if done.returncode:
            raise cli_failure(DyResult(done.returncode, None, _cli_diagnostic(done.stderr)), "preview")
        try:
            answer = json.loads(done.stdout)
            if answer == {"serial": True}:
                return None
            rows = answer["results"]
            if not isinstance(rows, list) or not 1 <= len(rows) <= len(tiers):
                raise ValueError()
            for args, row in zip(tiers, rows):
                if type(row["code"]) is not int or not isinstance(row["stderr"], str):
                    raise ValueError()
                data = row["data"]
                if row["code"] == 0 and isinstance(data, dict) and data.get("overall") == "PREVIEW_ONLY":
                    # 不可投的预览没有请求体，交给原有逐项检查说明原因。
                    if any(item.get("blocked") or item.get("unlocated") for item in data["items"]):
                        continue
                    params = dict(zip(args[::2], args[1::2]))
                    body = data["request"]["body"]
                    if (body["Budget"] != round(float(params["--budget"]) * 100000)
                            or body["Duration"] != round(float(params["--duration"]) * 3600)):
                        raise ValueError()
                    if "--material" in params:
                        requested = data["requestedValues"]
                        videos = params["--videos"].split(",") if "--videos" in params else []
                        if (requested["material"] != params["--material"]
                                or requested.get("videos", []) != videos
                                or data["plan"]["id"] != params["--id"]):
                            raise ValueError()
            return [DyResult(row["code"], row["data"], row["stderr"]) for row in rows]
        except (KeyError, TypeError, ValueError, AttributeError) as exc:
            raise usage("双页面预览返回异常，请重新核对", "parse") from exc

    if (Path(dy_dir) / "bin" / "heat-previews.mjs").is_file():
        run.preview_stack = preview_stack
    return run


def _load_by_path(name: str, path: Path):
    if name in sys.modules:
        return sys.modules[name]
    spec = importlib.util.spec_from_file_location(name, str(path))
    module = importlib.util.module_from_spec(spec)
    sys.modules[name] = module
    try:
        spec.loader.exec_module(module)
    except BaseException:
        sys.modules.pop(name, None)
        raise
    return module


def _load_oscompat():
    return _load_by_path("webot_oscompat", Path(__file__).resolve().parents[2] / "src" / "prm" / "oscompat.py")


def _load_render_card():
    return _load_by_path("live_ops_render_card", Path(__file__).resolve().parent / "render_card.py")


# --------------------------------------------------------------------------------------------------------------------
# 小工具

def fmt(x: float) -> str:
    """金额 / ROI 写进命令行和卡片的样子：最多两位小数，不带多余的 0。"""
    text = f"{float(x):.2f}".rstrip("0").rstrip(".")
    return text or "0"


def _number(value: Any) -> Optional[float]:
    if isinstance(value, dict):
        if (value.get("known") is False or value.get("controlType", 1) != 1
                or ("valueStr" in value and str(value["valueStr"] or "").strip() in ("", "-", "—", "－"))):
            return None
        value = value.get("value")
    if isinstance(value, bool) or value is None:
        return None
    if isinstance(value, (int, float)):
        try:
            return float(value) if math.isfinite(value) else None
        except OverflowError:
            return None
    if isinstance(value, str) and re.fullmatch(r"-?\d+(\.\d+)?", value.strip()):
        value = float(value.strip())
        return value if math.isfinite(value) else None
    return None


def _pick(row: dict, exact: tuple, contains: tuple = ()) -> Optional[float]:
    """行里的一个数：先按字段名精确找（行本身、再 ``metrics``），再按 ``metrics`` 的键名片段找。"""
    metrics = row.get("metrics") if isinstance(row.get("metrics"), dict) else {}
    for name in exact:
        for holder in (row, metrics):
            if name in holder and _number(holder[name]) is not None:
                return _number(holder[name])
    for key, value in metrics.items():
        if any(part in key for part in contains) and _number(value) is not None:
            return _number(value)
    return None


def _word(value: Any) -> str:
    if isinstance(value, dict):
        value = next((value[k] for k in ("deliveryTypeName", "name", "text", "delivery", "group", "code")
                      if value.get(k) not in (None, "")), None)
    return "" if value is None else str(value)


def status_word(text: str) -> str:
    """状态的统一写法：``DeliveryOk`` / ``delivery-ok`` → ``delivery-ok``，``LiveRoomOff`` → ``live-room-off``；中文原样。"""
    if re.fullmatch(r"[A-Za-z0-9_-]+", text):
        return re.sub(r"(?<=[a-z0-9])(?=[A-Z])", "-", text).lower()
    return text


def _status(value: Any) -> tuple:
    """``(统一写法的状态, 给人看的状态, 是否已结束)``。千川的状态有三种样子：大计划 / 直播加热
    ``{switch, delivery, deliveryTypeName}``，追投 / 抢首屏 ``{code, group, name, detail}``，一键起量 ``{code, name, ended, deleted}``。"""
    word = status_word(_word(value))
    shown, flagged = word, False
    if isinstance(value, dict):
        shown = next((str(value[k]) for k in ("delivery", "name", "text") if value.get(k) not in (None, "")), word)
        flagged = value.get("group") in ("ended", "deleted") or value.get("ended") is True or value.get("deleted") is True
    return word, shown, flagged or _ended(word)


def _first(row: dict, keys: tuple) -> str:
    for key in keys:
        if row.get(key) not in (None, ""):
            return str(row[key])
    return ""


def _yuan(row: dict, name: str) -> Optional[float]:
    """预算 / 出价：行里有 ``<name>Yuan`` 就只认它（同一行的 ``budget`` / ``bid`` 是 1/100000 元的原始值，不能当元用）。"""
    return _pick(row, (f"{name}Yuan",)) if f"{name}Yuan" in row else _pick(row, (name,))


def _overall_inferred(data: Any) -> bool:
    """预览结果顶层 ``warnings`` 里有命令行的「乘方推直播间请求体是按全域推断的」警告（起量人气目标、搜索抢首屏新建等）。"""
    warnings = data.get("warnings") if isinstance(data, dict) else None
    return isinstance(warnings, list) and any(isinstance(w, str) and w.startswith("INFERRED for a 乘方") for w in warnings)


def _active_materials(materials: Any) -> list:
    """换素材的基线只认有效视频的 materialId，缺行或类型不明就不出单。"""
    if not isinstance(materials, list) or not materials:
        return []
    ids = []
    for item in materials:
        if not isinstance(item, dict) or item.get("kind") != "video" or not isinstance(item.get("invalid"), bool):
            return []
        if not item["invalid"]:
            video = str(item.get("materialId", ""))
            if not re.fullmatch(r"[1-9][0-9]{3,23}", video):
                return []
            ids.append(video)
    return sorted(ids)


def norm_row(row: dict) -> dict:
    """千川读命令的一行 → 引擎只认的那几个字段（读不到的是 None，绝不猜）。"""
    mode_text = _word(row.get("mode")).casefold()
    plan_bid = {7: "nobid", 0: "custom"}.get(row.get("smartBidType"))
    if plan_bid:
        mode_text = plan_bid
    goal = row.get("goal") if isinstance(row.get("goal"), dict) else {}
    goal_text = " ".join(str(v) for v in (_word(row.get("goal")), goal.get("deepExternalActionName"),
                                          goal.get("externalActionName")) if v).casefold()
    net_roi_goal = NET_ROI_ACTION in (goal.get("deepExternalAction"), goal.get("code"))
    materials = row.get("materials") if isinstance(row.get("materials"), list) else []
    first = materials[0] if materials and isinstance(materials[0], dict) else {}
    stats = row.get("stats") if isinstance(row.get("stats"), dict) else {}
    overall = next((o for o in (stats.get("overall"), row.get("overall")) if isinstance(o, dict)), {})   # 整体口径（含追投）
    basic_raw = next((b for b in (stats.get("basic"), row.get("basic")) if isinstance(b, dict)), {})
    # 乘方（adlabScene 1）：ROI 目标对照的是综合营销 ROI（stats.overallMarketing.overall.roi），不是净成交 ROI
    scene_text, ad_scene = _word(row.get("scene")), _number(row.get("adlabScene"))
    scene = "overall" if (scene_text == "overall" or ad_scene == 1) else \
        "uni" if (scene_text == "uni" or ad_scene == 0) else None
    marketing = stats.get("overallMarketing") if isinstance(stats.get("overallMarketing"), dict) else {}
    marketing_overall = marketing.get("overall") if isinstance(marketing.get("overall"), dict) and scene == "overall" else {}
    basic = None
    if basic_raw:
        basic = {
            "cost": _pick({"metrics": basic_raw}, ("costYuan", "cost"), ("stat_cost", "cost")),
            "orders": _pick({"metrics": basic_raw}, ("payOrderCount", "orders"), ("pay_order_count",)),
            "gmv": _pick({"metrics": basic_raw}, ("payOrderGmvYuan", "gmv"), ("pay_order_gmv",)),
            "pay_roi": _number(basic_raw.get("payRoi")),
            "net_roi": _number(basic_raw.get("netRoi")),
        }

    def stat(name: str, exact: tuple, contains: tuple) -> Optional[float]:
        value = _number(overall.get(name))
        return value if value is not None else _pick(row, exact, contains)

    status, status_text, ended = _status(row.get("status"))
    duration = _number(row.get("durationHours")) or _number(row.get("duration_hours"))
    if duration is None:
        seconds = _number(row.get("durationSeconds"))
        if seconds is not None:
            duration = seconds / 3600.0
    aweme = row.get("aweme") if isinstance(row.get("aweme"), dict) else {}
    room = row.get("room") if isinstance(row.get("room"), dict) else {}
    material_kind = _first(first, ("kind",)) or _first(row, ("material", "material_kind"))
    material = "live" if material_kind in ("room", "live") else ("video" if material_kind else "")
    video_ids = [_first(m, ("id", "materialId", "legoMid", "videoId")) if isinstance(m, dict)
                 and m.get("kind") not in ("room", "live") and not m.get("invalid") else "" for m in materials]
    return {
        "video_ids": video_ids if material != "live" else [],
        "active_materials": _active_materials(materials),
        "material_ids": [str(m.get("materialId") or "") for m in materials
                         if isinstance(m, dict) and m.get("kind") == "video"],
        "anchor_id": _first(aweme, ("id",)),
        "room_id": _first(room, ("id",)),
        "room_status": _first(room, ("statusName",)),
        "id": _first(row, ("id", "task_id", "materialId", "legoMid")),
        "name": _first(row, ("name", "title")),
        "status": status, "status_text": status_text, "ended": ended,
        "status_code": row["status"].get("code") if isinstance(row.get("status"), dict) else None,
        "running": row["status"].get("running") if isinstance(row.get("status"), dict) else None,
        "mode": "nobid" if ("nobid" in mode_text or "放量" in mode_text) else
                "custom" if ("custom" in mode_text or "控成本" in mode_text) else None,
        "goal": "net-roi" if (net_roi_goal or "净" in goal_text or "net" in goal_text) else
                "deal" if ("成交" in goal_text or "deal" in goal_text) else None,
        "budget": _yuan(row, "budget"),
        "bid": _yuan(row, "bid"),
        "roi": None if plan_bid == "nobid" else _pick(row, ("ecpRoi2Goal", "roi2Goal", "roiGoal", "roi_goal", "roi")),
        "cost": stat("costYuan", ("cost",), ("stat_cost",)),
        "orders": stat("payOrderCount", ("orders",), ("pay_order_count",)),
        "gmv": stat("payOrderGmvYuan", ("gmv",), ("pay_order_gmv",)),
        "net_gmv": stat("netOrderAmountYuan", ("net_gmv",), ("settle_gmv", "net_order_amount")),
        "net_roi": stat("netRoi", ("net_roi",), ("settle_roi2", "net_roi")),
        "pay_roi": stat("payRoi", ("pay_roi",), ("pay_order_roi2",)),
        "impressions": stat("liveShowCount", ("impressions", "show_cnt"), ("show_cnt", "live_show_count")),
        "clicks": stat("liveClickCount", ("clicks", "click_cnt"), ("click_cnt",)),
        "watch": stat("liveWatchCount", ("watch",), ("live_watch_count",)),
        "cpm": _pick(row, ("cpm", "cpmYuan"), ("cpm",)),
        "ctr": _pick(row, ("ctr", "ctrPercent"), ("ctr",)),
        "basic": basic,
        "scene": scene,
        "marketing_roi": _number(marketing_overall.get("roi")),
        "marketing_cost": _number(marketing_overall.get("costYuan")),
        "marketing_settle_amount": _number(marketing_overall.get("settleAmountYuan")),
        "material": material,
        "duration_hours": duration,
        "created_ts": _number(row.get("createTime")),
        "start_time": _number(row.get("startTime")),
        "end_time": _number(row.get("endTime")),
        "end_time_text": _first(row, ("endTimeText", "end_time_text")),
        "upload_time": _first(row, ("uploadTime", "createTime", "upload_time")),   # 素材行才有：素材进计划的时间
        "video_label": str(first.get("name") or first.get("title") or row.get("video_label") or ""),
        # 直播间画面（kind=room）的 materialId 是画面 ID，不是视频 ID，绝不放进 video_id
        "video_id": "" if material == "live" else (_first(first, ("id", "materialId", "legoMid", "videoId"))
                                                 or str(row.get("video_id") or "")),
    }


def _check_live_preview(command: str, args: list, data: dict, main: dict) -> None:
    """起量预算与时长各有一个预览项，逐项核对；结束起量的 targetId 是计划 ID。"""
    items = data.get("items")
    expected = sum(k in args for k in ("--budget", "--duration")) if command == "boost-edit" else 1
    if (data.get("overall") != "PREVIEW_ONLY" or data.get("executed") is not False
            or data.get("platformWrites") != 0 or not isinstance(items, list) or not items
            or not all(isinstance(item, dict) for item in items)):
        raise usage(f"{command} 预览结果不完整，不出单", "parse")
    target = args[args.index("--task") + 1] if "--task" in args else main["id"]
    for item in items:
        if item.get("unlocated"):
            raise usage(f"{command} 找不到指定对象，请核对任务编号", "target")
        if item.get("blocked"):
            state = data.get("state")
            reason = state[0].get("roiLockedBecause") if (command == "plan-roi" and isinstance(state, list)
                                                         and state and isinstance(state[0], dict)) else None
            if command == "heat-stop" and isinstance(data.get("task"), dict):
                task = data["task"]
                flag = task.get("finishFlag")
                detail = str(item.get("detail") or "")
                if str(task.get("id")) == str(item.get("targetId")) == target:
                    if flag == "not carried" and 'no "finish" flag' in detail:
                        reason = "千川未给该追投提供「结束调控」"
                        status = task.get("status")
                        if isinstance(status, dict) and status.get("group") == "paused":
                            reason += "，当前已暂停，无需重复暂停"
                        elif f"heat-switch --id <plan> --task {target} --to off" in detail:
                            reason += f"。若要停止消耗，可另发「暂停 {target}」申请可恢复的暂停"
                    elif isinstance(flag, dict) and (flag.get("visible") is False or flag.get("editable") is False):
                        reason = "千川未开放该追投的「结束调控」"
                        if isinstance(flag.get("reason"), str) and flag["reason"].strip():
                            reason += "，" + " ".join(flag["reason"].split())[:80]
            if command in ("boost-start", "search-boost-start") and isinstance(data.get("checks"), dict):
                flag = data["checks"].get("createFlag")
                if isinstance(flag, dict):
                    create = flag.get("create")
                    reason = (create.get("reason") if isinstance(create, dict) else None) or flag.get("reason")
                    if isinstance(reason, str):
                        reason = " ".join(reason.split())[:100]
            summary = "千川未开放该操作，请核对任务状态和权限"
            if (command == "heat-start" and isinstance(data.get("checks"), dict)
                    and data["checks"].get("nameExists") is True):
                summary = reason = "千川已有同名任务，请核对原任务后更换名称"
            elif command == "heat-stop" and reason:
                summary = reason.split("，", 1)[0] if isinstance(flag, dict) else reason
            elif command == "plan-roi" and reason:
                summary = "当前计划的 ROI 已锁定，请核对可修改时间"
            raise EngineError(EXIT_USAGE, f"{command} 预览被拦，{reason or '当前对象不允许此操作'}，不出单",
                              category="refused", summary=summary, target_id=target)
        if item.get("outcome") != "PREVIEW" or item.get("blocked") is not False or item.get("unlocated") is not False:
            raise usage(f"{command} 预览不可执行，请重新查数", "parse")
        if str(item.get("targetId")) != target:
            raise usage(f"{command} 预览的大计划、场景或任务不匹配，请重新查数", "target")
    parents = data.get("state") if command == "plan-roi" else [data.get("plan")]
    if (len(items) != expected or not isinstance(parents, list) or len(parents) != 1
            or not isinstance(parents[0], dict) or str(parents[0].get("id")) != main["id"]
            or parents[0].get("scene") != main["scene"] or parents[0].get("marGoal", 2) != 2):
        raise usage(f"{command} 预览的大计划、场景或任务不匹配，请重新查数", "target")
    if command in ("boost-stop", "boost-pause", "boost-edit", "heat-bid", "heat-edit"):
        task = data.get("task")
        wanted = args[args.index("--from") + 1] if command in ("boost-stop", "boost-pause") else target
        if not isinstance(task, dict) or str(task.get("id")) != wanted:
            raise usage(f"{command} 预览任务不匹配，请重新查数", "target")
    if command == "boost-pause" and (data.get("optType") != 2 or data.get("to") != "paused"
                                      or task.get("deliveryType") != 0):
        raise usage("暂停起量的操作或状态不匹配，请重新查数", "target")
    if command == "heat-edit" and "--videos" in args:
        to = data.get("to")
        if not isinstance(to, dict) or to.get("videos") != args[args.index("--videos") + 1].split(","):
            raise usage("追投预览的目标素材不匹配，请重新查数", "target")
    if command == "boost-edit":
        steps = data.get("steps")
        fields = {key for key in ("budget", "duration") if "--" + key in args}
        if not isinstance(steps, dict) or set(steps) != fields or any(
                not isinstance(step, dict) or step.get("outcome") != "PREVIEW" for step in steps.values()):
            raise usage("起量预览的修改项不匹配，请重新查数", "target")


def _rows(data: Any) -> list:
    if isinstance(data, list):
        return [r for r in data if isinstance(r, dict)]
    if isinstance(data, dict):
        if isinstance(data.get("rows"), list):
            return [r for r in data["rows"] if isinstance(r, dict)]
        if isinstance(data.get("listings"), list):
            return [dict(r, scene=part["scene"]) if part.get("scene") in ("uni", "overall") else r
                    for part in data["listings"] for r in _rows(part)]
    return []


def _ended(status: str) -> bool:
    low = status.casefold()
    return any(w in low for w in ("end", "done", "finish", "stop", "delete", "结束", "完成", "删除", "终止"))


def sentinel_setting(limits: dict, key: str) -> Any:
    """``limits.sentinel`` 的可选配置：旧版 ``limits.json`` 没写 v2 新字段时取默认值。"""
    section = limits.get("sentinel") if isinstance(limits.get("sentinel"), dict) else {}
    return section.get(key, SENTINEL_DEFAULTS[key])


def is_pudi_task(name: Any) -> bool:
    return "铺底" in str(name or "")


def stop_loss_threshold(limits: dict, task_name: Any) -> float:
    """放量止损线：任务名含「铺底」用 ``pudi_stop_cost_yuan``（默认 ¥30），其余放量用 ``nobid_stop_cost_yuan``（默认 ¥25）。"""
    key = "pudi_stop_cost_yuan" if is_pudi_task(task_name) else "nobid_stop_cost_yuan"
    return float(sentinel_setting(limits, key))


def heat_group_of(row: dict) -> str:
    """只有能确认素材类型的放量才进入视频或画面小计。"""
    name = f"{row.get('name') or ''} {row.get('video_label') or ''}"
    if "搜索" in name or "首屏" in name or row.get("source") == "search_boost":
        return "搜索"
    if is_pudi_task(name):
        return "铺底"
    if row.get("mode") == "custom":
        return "控本"
    if row.get("materials_complete") is False:
        return "放量·素材未知"
    if row.get("mode") == "nobid" and (row.get("material") in ("live", "room") or any(w in name for w in ("画面", "直投"))):
        return "放量·画面"
    return "叠投"


def is_running_task(task: dict) -> bool:
    """是否仍在调控中（已暂停与已结束都归入非在跑小计）。"""
    if task.get("ended"):
        return False
    status = f"{task.get('status') or ''} {task.get('status_text') or ''}".casefold()
    return "paused" not in status and "暂停" not in status


def _parse_iso_ts(value: Any) -> Optional[float]:
    """解析 ISO 8601 UTC / 带时区时间戳（如 ``2026-12-10T15:58:49.090Z``）为 epoch 秒；非法返回 None。"""
    if not isinstance(value, str) or not value.strip():
        return None
    text = value.strip()
    if text.endswith(("Z", "z")):
        text = text[:-1] + "+00:00"
    try:
        dt = datetime.fromisoformat(text)
    except ValueError:
        return None
    if dt.tzinfo is None:
        return None
    return dt.timestamp()


def _hhmm_duration(start_text: Any, end_text: Any) -> Optional[float]:
    """``HH:mm`` 起止差（支持跨午夜，如 15:04 → 03:04 = 12h）；相等（如 00:00 → 00:00）返回 None。"""
    if not isinstance(start_text, str) or not isinstance(end_text, str):
        return None
    m1 = re.fullmatch(r"(\d{1,2}):(\d{2})", start_text.strip())
    m2 = re.fullmatch(r"(\d{1,2}):(\d{2})", end_text.strip())
    if not m1 or not m2:
        return None
    s_min = int(m1.group(1)) * 60 + int(m1.group(2))
    e_min = int(m2.group(1)) * 60 + int(m2.group(2))
    if s_min >= 24 * 60 or e_min >= 24 * 60 or s_min == e_min:
        return None
    diff = (e_min - s_min) % (24 * 60)
    hours = diff / 60.0
    return round(hours * 2) / 2 if abs(hours * 2 - round(hours * 2)) < 1e-6 else round(hours, 2)


def _dashboard_task_status(item: dict, *, in_ended_list: bool = False) -> dict:
    raw_status = str(item.get("status") or "").strip()
    is_running = item.get("isRunning")
    if is_running is True or raw_status == "调控中":
        return {"group": "running", "name": raw_status or "调控中"}
    if "暂停" in raw_status:
        return {"group": "paused", "name": raw_status}
    if in_ended_list or _ended(raw_status):
        return {"group": "ended", "name": raw_status or "调控结束"}
    return {"group": "paused" if is_running is False else "running", "name": raw_status}


def _dashboard_task_row(item: dict, *, mode: Optional[str] = None, material: str = "",
                        in_ended_list: bool = False) -> dict:
    cost = _number(item.get("cost"))
    nroi = _number(item.get("nroi") if item.get("nroi") is not None else item.get("net_roi"))
    net_gmv = _number(item.get("netGmv") if item.get("netGmv") is not None else item.get("net_gmv"))
    if net_gmv is None and cost is not None and nroi is not None:
        net_gmv = round(cost * nroi, 2)
    roi_goal = _number(item.get("roiGoal") if item.get("roiGoal") is not None else item.get("roi_goal"))
    start_text, end_text = item.get("startTime"), item.get("endTime")
    same_zero = str(start_text or "").strip() == "00:00" and str(end_text or "").strip() == "00:00"
    mapped = {
        "id": item.get("id"),
        "name": item.get("name") or "",
        "status": _dashboard_task_status(item, in_ended_list=in_ended_list),
        "mode": mode,
        "goal": "net-roi" if (mode == "custom" and roi_goal is not None) else None,
        "material": "" if item.get("materialsComplete") is False else material,
        "materials": [{"kind": "video", "materialId": mid} for mid in item.get("materialIds") or []],
        "createTime": item.get("createTime"),
        "budgetYuan": item.get("budget"),
        "roi2Goal": roi_goal,
        "cost": cost,
        "orders": item.get("ord") if item.get("ord") is not None else item.get("orders"),
        "gmv": item.get("gmv"),
        "net_gmv": net_gmv,
        "net_roi": nroi,
        "pay_roi": item.get("roi"),
        "impressions": item.get("show"),
        "clicks": item.get("clk"),
        "cpm": item.get("cpm"),
        "ctr": item.get("ctr"),
        "durationHours": _hhmm_duration(start_text, end_text),
        "endTimeText": "" if same_zero else (str(end_text).strip() if end_text else ""),
    }
    row = norm_row(mapped)
    if item.get("materialsComplete") is False:
        row.update(materials_complete=False, material="", video_ids=[], video_id="", material_ids=[])
    if item.get("netGmv") is None and item.get("net_gmv") is None and net_gmv is not None:
        row["net_estimated"] = True
    return row


def _merge_dashboard_videos(video_main: list, video_assist: list) -> list:
    """合并看板 ``videoMain``（主计划口径）与 ``videoAssist``（追投口径）为大计划整体素材明细。"""
    merged: dict[str, dict] = {}

    def _add(part: dict, *, is_main: bool) -> None:
        mid = _first(part, ("materialId", "id", "videoId"))
        if not mid:
            return
        cost = _number(part.get("cost"))
        show = _number(part.get("show"))
        clk = _number(part.get("clk"))
        orders = _number(part.get("ord"))
        gmv = _number(part.get("gmv"))
        net_gmv = _number(part.get("netGmv"))
        if mid not in merged:
            merged[mid] = {
                "materialId": mid, "title": str(part.get("title") or ""),
                "cost": cost, "show": show, "clk": clk, "ord": orders, "gmv": gmv,
                "netGmv": net_gmv, "basic_cost": cost if is_main else None,
                "single": True, "cpm": _number(part.get("cpm")), "ctr": _number(part.get("ctr")),
                "pay_roi": _number(part.get("payRoi")),
            }
            return
        cur = merged[mid]
        cur["single"] = False
        if not cur["title"] and part.get("title"):
            cur["title"] = str(part.get("title"))
        for field, value in (("cost", cost), ("show", show), ("clk", clk), ("ord", orders), ("gmv", gmv), ("netGmv", net_gmv)):
            prev = cur[field]
            cur[field] = round(prev + value, 2) if prev is not None and value is not None else None
        if is_main:
            cur["basic_cost"] = cur["cost"]

    for row in video_main:
        if isinstance(row, dict):
            _add(row, is_main=True)
    for row in video_assist:
        if isinstance(row, dict):
            _add(row, is_main=False)

    out = []
    for item in merged.values():
        cost, net_gmv = item["cost"], item["netGmv"]
        net_roi = round(net_gmv / cost, 2) if cost and cost > 0 and net_gmv is not None else None
        mapped = {
            "materialId": item["materialId"],
            "title": item["title"],
            "cost": cost,
            "orders": item["ord"],
            "gmv": item["gmv"],
            "net_gmv": net_gmv,
            "net_roi": net_roi,
            "pay_roi": item["pay_roi"] if item["single"] and item["pay_roi"] is not None else (
                round(item["gmv"] / cost, 2) if cost and cost > 0 and item["gmv"] is not None else None),
            "impressions": item["show"],
            "clicks": item["clk"],
            "cpm": item["cpm"] if item["single"] else None,      # 双口径合并后交给 _videos_view 重算
            "ctr": item["ctr"] if item["single"] else None,
        }
        if item["basic_cost"] is not None:
            mapped["basic"] = {"costYuan": item["basic_cost"]}
        out.append(norm_row(mapped))
    return out


def _parse_qianchuan_dashboard(raw: dict, mtime: float, max_age_sec: float, now: float) -> Optional[dict]:
    """解析 ``C:\\eng\\qianchuan-dashboard`` 实时落盘 JSON（顶层含 ``meta`` / ``overviewRows`` / ``chase``）。

    时间新鲜度严格以 ``meta.updatedAt``（UTC ISO）与文件 ``mtime`` 双重约束，绝不使用本地 ``updatedTime``。
    """
    meta = raw.get("meta")
    chase = raw.get("chase")
    if not isinstance(meta, dict) or not isinstance(chase, dict) or meta.get("complete") is not True:
        return None
    sections = meta.get("sections", {})
    if (meta.get("error") or not isinstance(sections, dict)
            or any(not isinstance(v, dict) or v.get("status") == "error" for v in sections.values())):
        return None
    plan_id = str(meta.get("planId") or "").strip()
    if not plan_id:
        return None
    updated_raw = meta.get("updatedAt")
    if updated_raw is None:                     # meta.updatedAt 必填：缺失时绝不退化为仅凭 mtime 放行
        return None
    updated_ts = _parse_iso_ts(updated_raw)
    if updated_ts is None:
        return None
    if meta.get("day") != datetime.fromtimestamp(updated_ts, BEIJING).date().isoformat():
        return None
    if max(mtime, updated_ts) - now > DASHBOARD_CLOCK_SKEW_SEC:
        return None
    if now - min(mtime, updated_ts) > float(max_age_sec):
        return None

    delivery = str(meta.get("deliveryStatus") or "").strip()
    room = str(meta.get("roomStatus") or "").strip().casefold()
    # 直播间开播时计划仍可能系统暂停，只有计划本身的状态能确认在投。
    if delivery == "投放中":
        status_obj = {"deliveryTypeName": "DeliveryOk", "delivery": delivery}
    elif any(w in delivery for w in ("未开播", "下播", "结束")) or room in ("off", "finished", "ended", "closed"):
        status_obj = {"deliveryTypeName": "LiveRoomOff", "delivery": delivery or "关联直播间未开播"}
    else:
        status_obj = {"delivery": delivery}

    overview_rows = raw.get("overviewRows") if isinstance(raw.get("overviewRows"), list) else []
    total_row = next((r for r in overview_rows if isinstance(r, dict)
                      and (r.get("highlight") == "total" or "总达成" in str(r.get("label") or ""))), None)
    main_row = next((r for r in overview_rows if isinstance(r, dict)
                     and (r.get("highlight") == "main" or "主计划达成" in str(r.get("label") or ""))), None)
    stats: dict[str, Any] = {}
    if total_row is not None:
        stats["overall"] = {
            "costYuan": total_row.get("cost"),
            "payOrderCount": total_row.get("ord"),
            "payOrderGmvYuan": total_row.get("gmv"),
            "netRoi": total_row.get("netRoi"),
            "payRoi": meta.get("payRoi"),
            "netOrderAmountYuan": meta.get("netGmv"),
        }
    if main_row is not None:
        stats["basic"] = {
            "costYuan": main_row.get("cost"),
            "payOrderCount": main_row.get("ord"),
            "payOrderGmvYuan": main_row.get("gmv"),
            "netRoi": main_row.get("netRoi"),
        }
    # 乘方：采集器在 meta.scene 标 "overall"，综合营销三项放 meta.overallMarketing；缺失 / 非 dict 如实为 None，由 norm_row 兜住
    marketing = meta.get("overallMarketing")
    if isinstance(marketing, dict):
        stats["overallMarketing"] = {"overall": marketing}
    plan = norm_row({
        "id": plan_id,
        "name": str(meta.get("planName") or ""),
        "status": status_obj,
        "roi2Goal": meta.get("roi2Goal"),
        "smartBidType": meta.get("smartBidType"),
        "budgetYuan": meta.get("budgetYuan"),
        "scene": meta.get("scene"),
        "aweme": {"id": meta.get("awemeId")},
        "room": {"id": meta.get("roomId"), "statusName": meta.get("roomStatus")},
        "stats": stats,
    })

    heat: list[dict] = []
    # 看板只有叠投（非画面）和放量·画面两桶能确定素材；铺底、控本两桶画面和视频都有，看板不给素材字段，留空不猜
    bucket_specs = (
        ("dieTou", "nobid", "video"),
        ("liveHeat", "nobid", "live"),
        ("unknown", "nobid", ""),
        ("puDi", "nobid", ""),
        ("kongBen", "custom", ""),
    )
    for bucket_key, mode, material in bucket_specs:
        bucket = chase.get(bucket_key)
        if not isinstance(bucket, dict):
            continue
        for list_name, is_ended_list in (("running", False), ("ended", True)):
            rows = bucket.get(list_name)
            if not isinstance(rows, list):
                continue
            for item in rows:
                if isinstance(item, dict) and item.get("id"):
                    if bucket_key == "unknown":
                        item = dict(item, materialsComplete=False)
                    heat.append(_dashboard_task_row(item, mode=mode, material=material, in_ended_list=is_ended_list))

    if meta.get("complete") is True and (
            plan["orders"] is None or plan["cost"] is None
            or any(t["orders"] is None or t["cost"] is None for t in heat)):
        return None
    search_raw = chase.get("search") if isinstance(chase.get("search"), list) else []
    boost_raw = chase.get("boost") if isinstance(chase.get("boost"), list) else []
    video_main = raw.get("videoMain") if isinstance(raw.get("videoMain"), list) else []
    video_assist = raw.get("videoAssist") if isinstance(raw.get("videoAssist"), list) else []
    if plan["scene"] == "overall":
        # 乘方 videoMain 已是整体口径，不能再叠加追投，也不能充当基础消耗。
        videos = [norm_row({"materialId": r["materialId"], "title": r.get("title"), "cost": r.get("cost"),
                            "orders": r.get("ord"), "impressions": r.get("show"), "clicks": r.get("click"),
                            "watch": r.get("watch"), "pay_roi": r.get("payRoi"),
                            "gmv": r.get("gmv"), "net_gmv": r.get("netGmv"), "net_roi": r.get("roi"),
                            "cpm": r.get("cpm")})
                  for r in video_main if isinstance(r, dict) and r.get("materialId")]
    else:
        videos = _merge_dashboard_videos(video_main, video_assist)
    heating_raw = raw["plans"].get("heating") if isinstance(raw.get("plans"), dict) else None
    if not isinstance(heating_raw, list) or any(not isinstance(r, dict) or not r.get("id") for r in heating_raw):
        return None
    extra = {
        "videos": videos,
        "boost_tasks": [_dashboard_task_row(r) for r in boost_raw if isinstance(r, dict) and r.get("id")],
        "search_boost_tasks": [_dashboard_task_row(r) for r in search_raw if isinstance(r, dict) and r.get("id")],
        "heating_plans": [norm_row(dict(r, impressions=r.get("show"), clicks=r.get("click")))
                          for r in heating_raw],
    }
    return {"plan": plan, "heat": heat, "extra": extra, "dashboard_mtime": mtime,
            "observed_at": updated_raw, "recap": raw.get("recap"), "sampled_at": min(mtime, updated_ts),
            "materials_complete": (meta.get("materialsComplete") is not False or
                                   (plan["scene"] == "overall" and plan["mode"] == "nobid" and not heat)) and
                                  all(t.get("materials_complete", True) for t in heat)}


def _snapshot_incomplete(part):
    """采集声明完整仍须核对范围和模块异常。局部结果只供看板展示。"""
    notes = part.get("notes")
    if notes is not None and (not isinstance(notes, list) or any(
            isinstance(n, dict) and (n.get("moduleErrors") or n.get("statsMissing")) for n in notes)):
        return True
    return (part.get("readToEnd", True) is not True or part.get("complete", True) is not True
            or part.get("status") == "error" or bool((part.get("filters") or {}).get("taskIds"))
            or any(part.get(k) for k in ("error", "problems", "filterIds", "duplicateIds", "totalExceeded",
                                         "moduleErrors", "statsMissing", "statsMapMissing")))


def _local_snapshot(raw, plan_id, account, mtime, max_age, now):
    """按编号读取本地采集明细。展示表省略停投历史，不能用它拼出另一个计划的任务。"""
    pid = plan_id or raw["meta"]["planId"]
    view = raw["planSnapshots"][pid]["meta"]
    inputs = raw["recaps"][pid]
    main = inputs["main"]
    plan = main["主计划"]
    day = datetime.fromtimestamp(now, BEIJING).date().isoformat()
    at = _parse_iso_ts(view["updatedAt"])
    if (raw["meta"]["complete"] is not True
            or any(_snapshot_incomplete(p) for p in (raw["meta"], view, inputs, main, plan))
            or raw["meta"]["day"] != day or _parse_iso_ts(raw["meta"]["updatedAt"]) != at
            or not at or not pid or not main.get("aavid") or not main.get("shopId")
            or str(main["aavid"]) != str(account["expect_aavid"])
            or str(main["shopId"]) != str(account["expect_shop_id"])
            or main["complete"] is not True or view["complete"] is not True
            or view["planId"] != pid or plan["id"] != pid or view["scene"] != plan["scene"]
            or str((plan.get("room") or {}).get("id") or "") != str(view["roomId"])
            or str((plan.get("aweme") or {}).get("id") or "") != str(view["awemeId"])
            or plan["scene"] not in SCENES or view["bid"] != plan["bid"] or plan["bid"] not in ("custom", "nobid")
            or {"custom": 0, "nobid": 7}.get(plan["bid"]) != plan["smartBidType"]
            or view["day"] != day or main["window"]["start"] != day or main["window"]["end"] != day
            or abs(_parse_iso_ts(main["readAt"]) - at) >= 0.001
            or not -DASHBOARD_CLOCK_SKEW_SEC <= now - at <= max_age):
        return None
    sections = view["sections"]
    # 分时在部分场景下不可用，允许省略或明确标为不支持。未知分区无法核对完整性。
    known = {"heat", "boost", "search", "videos", "heating", "hourly"}
    top = raw["meta"].get("sections", {})
    for table in (sections, top):
        if not isinstance(table, dict) or table.keys() - known:
            return None
    if "sections" in inputs and inputs["sections"] != sections:
        return None
    # 顶层可能展示另一条主计划，只有同一计划的分时状态才能交叉核对。
    hourly_states = set()
    for parent in (sections, inputs, top if raw["meta"].get("planId") == pid else {}):
        if "hourly" in parent:
            hourly = parent["hourly"]
            if (not isinstance(hourly, dict) or _snapshot_incomplete(hourly)
                    or hourly.get("status") not in ("ok", "empty", "unsupported", "skipped")):
                return None
            hourly_states.add(hourly["status"])
    if len(hourly_states) > 1:
        return None
    nobid = plan["scene"] == "overall" and plan["bid"] == "nobid"
    rows = {}
    sources = (("heat", "tasks", "heat-tasks"), ("boost_tasks", "boost", "boost-tasks"),
               ("search_boost_tasks", "search", "search-boost-tasks"), ("videos", "videos", "plan-live-videos"),
               ("heating_plans", "heating", "heating-list"))
    for out, key, cmd in sources:
        part = inputs[key]
        name = "heat" if key == "tasks" else key
        section = sections[name]
        if (part.get("status", section["status"]) != section["status"]
                or _snapshot_incomplete(part) or _snapshot_incomplete(section)):
            return None
        if nobid and key in ("tasks", "boost", "search"):
            if section["status"] != "unsupported" or part["rows"] != []:
                return None
            continue
        ts = _parse_iso_ts(part["readAt"])
        if (section["status"] != ("ok" if part["rows"] else "empty")
                or not ts or not -DASHBOARD_CLOCK_SKEW_SEC <= now - ts <= max_age
                or _parse_iso_ts(section["readAt"]) != ts or not isinstance(part["rows"], list)
                or type(part["returned"]) is not int or part["returned"] != len(part["rows"])
                or (part.get("total") is not None and type(part["total"]) is not int)
                or (key != "heating" and part["planId"] != pid)):
            return None
        if key == "videos":
            if (part["all_status"] is not True or part["window"]["startDate"] != day
                    or part["window"]["endDate"] != day):
                return None
        elif (part.get("day") or part.get("date")) != day:
            return None
        if key == "tasks" and part["filters"]["status"]["code"] != 30:
            return None
        rows[out] = Engine._listing(part, cmd, [], True, report=True)
        if key == "videos":
            # 复盘保留所有状态；日常查数对齐直查默认的投放中、不含 AIGC 成片范围。
            selected = []
            for original, video in zip(part["rows"], rows[out]):
                status = str(original["status"]["code"])
                if status not in ("1", "2", "3"):
                    return None
                if status == "1":
                    kind = str(original["videoType"]["code"])
                    if kind not in ("2", "3", "4", "5", "10"):
                        return None
                    if kind not in ("4", "10"):
                        selected.append(video)
            rows[out] = selected
    heat = rows.pop("heat", [])
    complete = nobid or (inputs["tasks"].get("materialsComplete") is True
                          and view.get("materialsComplete", True) is True
                          and not inputs["tasks"].get("missingMaterialIds")
                          and all(r.get("materials_complete", True) for r in heat))
    return {"plan": norm_row(plan), "heat": heat, "extra": rows, "sampled_at": min(mtime, at),
            "dashboard_mtime": mtime, "materials_complete": complete}


def _load_dashboard_snapshot(path, max_age_sec: float = DEFAULT_DASHBOARD_MAX_AGE_SEC, *,
                             now_ts: Optional[float] = None, plan_id="", account=None) -> Optional[dict]:
    """只读复用 2 分钟看板落盘的 JSON；返回规范化后的 ``{"plan", "heat", "extra", "dashboard_mtime"}`` 或 ``None``。

    同时支持两类结构：① ``qianchuan-dashboard`` 真实格式（``meta`` + ``overviewRows`` + ``chase``，用 ``meta.updatedAt``
    与文件 ``mtime`` 双校验）；② 千川原生投影或引擎同构格式（``plan`` + ``heat_tasks``，按文件 ``mtime`` 校验）。
    任何读不了 / 过期 / 格式不对都返回 ``None``，由调用方回退直连千川，绝不抛错中断读数。
    """
    if not path:
        return None
    try:
        file = Path(path)
        mtime = file.stat().st_mtime
        now = time.time() if now_ts is None else now_ts
        age = now - mtime
        if age > float(max_age_sec) or age < -DASHBOARD_CLOCK_SKEW_SEC:
            return None
        raw = json.loads(file.read_text(encoding="utf-8"))
        if not isinstance(raw, dict):
            return None
        if account and ("planSnapshots" in raw or "recaps" in raw):
            return _local_snapshot(raw, plan_id, account, mtime, float(max_age_sec), now)
        # 旧单计划文件缺少账号证据时只能回源，不能让展示文件覆盖本机完整基线。
        if account:
            identity = raw.get("meta", raw)
            if (str(identity.get("aavid")) != str(account["expect_aavid"])
                    or str(identity.get("shopId")) != str(account["expect_shop_id"])):
                return None
        if isinstance(raw.get("meta"), dict) and isinstance(raw.get("chase"), dict):
            return _parse_qianchuan_dashboard(raw, mtime, max_age_sec, now)
        if raw.get("complete") is not True or raw.get("problems"):
            return None
        sampled_at = _parse_iso_ts(raw["snapshot_at"]) if "snapshot_at" in raw else mtime
        if sampled_at is None or not -DASHBOARD_CLOCK_SKEW_SEC <= now - sampled_at <= float(max_age_sec):
            return None
        plan_raw = raw.get("plan")
        heat_raw = raw.get("heat_tasks", raw.get("heat"))
        if not isinstance(plan_raw, dict) or not isinstance(heat_raw, list):
            return None
        if not _first(plan_raw, ("id", "plan_id", "task_id")):
            return None
        extra = {}
        for key in ("videos", "boost_tasks", "search_boost_tasks", "heating_plans"):
            value = raw.get(key)
            if not isinstance(value, list) or any(not isinstance(item, dict) for item in value):
                return None
            extra[key] = [_cached_norm_row(r) for r in value if isinstance(r, dict)]
        return {
            "plan": _cached_norm_row(plan_raw, is_plan=True),
            "heat": [_cached_norm_row(r) for r in heat_raw if isinstance(r, dict)],
            "extra": extra,
            "dashboard_mtime": mtime, "sampled_at": min(mtime, sampled_at),
        }
    except (OSError, ValueError, TypeError, KeyError, IndexError, AttributeError, OverflowError, EngineError):
        return None


def read_write_pause(path: Path) -> tuple[int, float]:
    """哨兵恢复和执行前检查使用同一份暂停标记校验。"""
    pause = json.loads(path.read_text(encoding="utf-8"))
    if not isinstance(pause, dict):
        raise ValueError("暂停标记格式错误")
    code, until = pause.get("code"), pause.get("until")
    if (type(code) is not int or code not in URGENT_EXITS
            or type(until) not in (float, int) or not 0 < until < float("inf")):
        raise ValueError("暂停原因或截至时间无效")
    try:
        datetime.fromtimestamp(until, BEIJING)
    except (OSError, OverflowError) as exc:
        raise ValueError("暂停时间超出范围") from exc
    return code, float(until)


def _write_json_atomic(path: Path, payload: Any) -> None:
    """同目录写唯一 ``.tmp`` 后 ``os.replace`` 原子替换：并发读永远看到完整 JSON，也兼容守护门与单次 CLI 并行。"""
    tmp = path.with_name(f"{path.name}.{os.getpid()}.{threading.get_ident()}.tmp")
    try:
        tmp.write_text(json.dumps(payload, ensure_ascii=False), encoding="utf-8")
        os.replace(str(tmp), str(path))
    except OSError:
        try:
            tmp.unlink(missing_ok=True)
        except OSError:
            pass
        raise


def _clip_task_name(text: str, max_weight: int = 100, max_chars: int = 60) -> str:
    """按千川页面任务名规则截断：加权长度 ≤100（汉字/全角算 2，其余算 1）且 ≤60 字符。"""
    out, weight = [], 0
    for ch in str(text):
        w = 2 if unicodedata.east_asian_width(ch) in ("W", "F") else 1
        if len(out) >= max_chars or weight + w > max_weight:
            break
        out.append(ch)
        weight += w
    return "".join(out)


def _clean_name_part(text: Any, limit: int = 12) -> str:
    """只保留中日韩/字母与数字（去空白、emoji、控制符与标点），最多 ``limit`` 字。"""
    kept = [c for c in str(text or "") if unicodedata.category(c)[0] in ("L", "N")]
    return "".join(kept)[:limit]


def _task_duration_hours(row: dict) -> Optional[float]:
    duration = row.get("duration_hours")
    if duration is not None:
        return duration
    start, end = row.get("start_time"), row.get("end_time")
    if start is not None and end is not None and end > start:
        hours = (end - start) / 3600.0
        if abs(hours * 2 - round(hours * 2)) < 1e-6:
            return round(hours * 2) / 2
    return None


def _cached_norm_row(row: dict, is_plan: bool = False) -> dict:
    """看板 JSON 可能是千川原始行，也可能是本引擎 ``snapshot`` 持久化后的行：统一成 ``norm_row`` 的形状。"""
    if "overall_cost" in row or ("task_id" in row and "budget" in row and "status" in row):
        mapped = {
            "id": row.get("id") or row.get("task_id"),
            "name": row.get("name") or row.get("video_label") or "",
            "status": row.get("status"),
            "mode": row.get("mode"),
            "goal": row.get("goal"),
            "budgetYuan": row.get("budget"),
            "bidYuan": row.get("bid"),
            "roi2Goal": row.get("roi_goal", row.get("roi")),
            "adlabScene": 1 if row.get("scene") == "overall" else None,
            "materials": ([{"id": row["video_id"], "name": row.get("video_label") or ""}] if row.get("video_id") else []),
            "material": row.get("material"),
            "durationHours": row.get("duration_hours"),
            "endTime": row.get("end_time"),
            "endTimeText": row.get("end_time_text"),
        }
        if is_plan:
            mapped["stats"] = {"overall": {
                "costYuan": row.get("overall_cost"), "payOrderCount": row.get("overall_orders"),
                "payRoi": row.get("overall_pay_roi"), "netRoi": row.get("overall_net_roi"),
            }}
            if row.get("basic"):
                mapped["stats"]["basic"] = row["basic"]
            if row.get("scene") == "overall":
                mapped["stats"]["overallMarketing"] = {"overall": {
                    "roi": row.get("marketing_roi"), "costYuan": row.get("marketing_cost"),
                    "settleAmountYuan": row.get("marketing_settle_amount")}}
        else:
            mapped["cost"] = row.get("cost")
            mapped["orders"] = row.get("orders")
            mapped["net_roi"] = row.get("net_roi")
            mapped["ctr"] = row.get("ctr")
            if row.get("ended"):
                mapped["status"] = {"code": 51, "group": "ended", "name": row.get("status") or "已结束"}
        return norm_row(mapped)
    return norm_row(row)


def _check(rule: str, passed: bool, detail: str) -> dict:
    return {"rule": rule, "passed": bool(passed), "detail": detail}


def _mark(check: dict) -> str:
    return f"{check['detail']} {'✅' if check['passed'] else '❌'}"


# --------------------------------------------------------------------------------------------------------------------
# 引擎

# 直播大计划列表：全域推广与千川乘方两张表都读（乘方计划只在 --scene overall 里）
SCENES = {"overall": "乘方", "uni": "全域"}
OVERALL_ACTIONS = {"plan_roi", "heat_start", "heat_edit", "heat_switch", "heat_stop", "heat_bid",
                   "boost_start", "boost_edit", "boost_pause", "boost_stop", "search_boost_start"}
PLAN_LIST_ARGS = ["--scene", "all", "--bid", "all", "--no-availability"]
LIST_TITLES = {"uni-live-campaigns": "大计划", "boost-tasks": "一键起量", "heat-tasks": "追投任务",
               "plan-live-videos": "素材", "search-boost-tasks": "搜索起量", "heating-list": "画面加热"}

TARGET_READS = {
    "plan": ("uni-live-campaigns", False),
    "heat_task": ("heat-tasks", True),
    "boost_task": ("boost-tasks", True),
    "search_boost_task": ("search-boost-tasks", True),
    "heating_plan": ("heating-list", False),
}
TITLES = {
    "heat_start": "新建素材追投", "heat_stop": "结束素材追投", "heat_switch": "追投开关", "heat_edit": "修改素材追投",
    "heat_bid": "追投改出价", "plan_roi": "大计划改 ROI", "boost_start": "新建一键起量", "boost_edit": "修改一键起量",
    "boost_pause": "暂停一键起量", "boost_stop": "结束一键起量", "search_boost_start": "新建搜索抢首屏", "search_boost_edit_roi": "搜索抢首屏改 ROI",
    "search_boost_switch": "搜索抢首屏开关", "heating_create": "新建直播加热", "heating_switch": "直播加热开关",
    "heating_bid": "直播加热改出价", "heating_edit": "修改直播加热",
}


class Engine:
    def __init__(self, workspace, limits: dict, runner: Callable[[list], DyResult], *,
                 now: Callable[[], datetime] = None, hostname: Callable[[], str] = socket.gethostname,
                 clock: Callable[[], float] = time.monotonic, sleep: Callable[[float], None] = time.sleep,
                 dashboard_snapshot_path: str = "", dashboard_max_age_sec: Optional[float] = None,
                 node_bin: str = ""):
        self.workspace = Path(workspace)
        self.limits = limits
        self.runner = runner
        self._turn = ContextVar("preview_reads", default=None)
        self.recap_sink = None
        self._snapshots = {}
        self._lock = threading.RLock()           # 守护门主线程 / 参谋线程 / 哨兵线程共享：串行化短编号索引与快照缓存读写
        self.node_bin = str(node_bin or os.environ.get("LIVE_OPS_NODE_BIN") or "node").strip() or "node"
        self.now = now or (lambda: datetime.now(BEIJING))
        self.hostname = hostname
        self.clock = clock
        self.sleep = sleep
        runtime = limits["runtime"]
        self.lock_timeout = float(runtime["write_lock_timeout_sec"])
        self.day_start_hour = int(runtime.get("business_day_start_hour", DEFAULT_BUSINESS_DAY_START_HOUR))
        self.dashboard_snapshot_path = (
            dashboard_snapshot_path or os.environ.get("LIVE_OPS_DASHBOARD_SNAPSHOT_PATH")
            or runtime.get("dashboard_snapshot_path") or "")
        max_age = dashboard_max_age_sec
        if max_age is None:
            max_age = os.environ.get("LIVE_OPS_DASHBOARD_MAX_AGE_SEC") or runtime.get("dashboard_max_age_sec")
        self.dashboard_max_age_sec = float(max_age) if max_age not in (None, "") else DEFAULT_DASHBOARD_MAX_AGE_SEC
        self.plans_dir = self.workspace / "plans"
        self.sessions_dir = self.workspace / "sessions"
        self.ledger_path = self.workspace / "qc_ledger.jsonl"
        self.lock_path = self.workspace / ".locks" / "qc_write.lock"
        self.cache_path = self.workspace / "cache" / "snapshot.json"
        self.dashboard_cache_path = self.cache_path.with_name("dashboard_snapshot.json")
        self.pause_path = self.workspace / ".locks" / "write_pause.json"
        for folder in (self.plans_dir, self.sessions_dir, self.lock_path.parent, self.cache_path.parent,
                       self.workspace / "logs", self.workspace / "reports"):
            folder.mkdir(parents=True, exist_ok=True)

    # ---- 基础 ---------------------------------------------------------------------------------------------------

    def log(self, text: str) -> None:
        line = f"{self.now().isoformat(timespec='seconds')} {text}"
        print(line, file=sys.stderr)
        try:
            with _LOG_LOCK, open(self.workspace / "logs" / "qc_engine.log", "a", encoding="utf-8") as f:
                f.write(line + "\n")
        except OSError:
            pass

    def _business_day(self, at: datetime) -> str:
        return (at - timedelta(hours=self.day_start_hour)).strftime("%Y-%m-%d")

    def day(self) -> str:
        """业务日：每天 ``business_day_start_hour`` 点（默认 6 点）切换，夜场过 0 点还是同一天。

        账本统计、``#编号``、场次日志、复盘文件名都按它；它是引擎自己算的，不依赖哨兵在跑。
        """
        return self._business_day(self.now())

    def _counted_since(self) -> float:
        """限额统计从哪一刻算起（epoch 秒）：本业务日开始与今天自然日 0 点取较早的那个。

        0 点到切换钟点之间的写操作同时算进前后两个业务日：夜场过 0 点不清零，也绝不比按自然日统计更松。
        """
        now = self.now()
        midnight = now.replace(hour=0, minute=0, second=0, microsecond=0)
        start = midnight + timedelta(hours=self.day_start_hour)
        if now < start:
            start -= timedelta(days=1)
        return min(midnight, start).timestamp()

    def aavid_tail(self) -> str:
        return self.limits["account"]["expect_aavid"][-4:]

    def writer_host_ok(self) -> bool:
        return self.hostname().casefold() == self.limits["runtime"]["writer_host"].casefold()

    def require_writer_host(self) -> None:
        """风控 1：只有写主机能生成 / 执行计划。"""
        if not self.writer_host_ok():
            raise EngineError(EXIT_LIMIT_REJECTED, "本机不是写主机，只能查数", violations=["writer_host"])

    def _run_cli(self, argv: list, command: str, execute: bool = False) -> DyResult:
        with span("cli", name=command, execute=execute) as event:
            try:
                result = self.runner(argv)
            except (OSError, subprocess.SubprocessError) as exc:
                raise EngineError(EXIT_ERROR_OR_UNCERTAIN, "命令运行异常", category="command",
                                  summary="网络或命令异常，请检查连接", write_started=execute) from exc
            event["exit_code"] = result.code
            event["ok"] = result.code == EXIT_OK
            return result

    def qc(self, command: str, args: list, execute: bool = False) -> DyResult:
        """一条千川命令：账号身份四个参数每次都带；``execute`` 只有 ``_execute`` 传 True。"""
        account = self.limits["account"]
        argv = [self.node_bin, "bin/dy.mjs", "qianchuan", command, *args, "--aavid", account["expect_aavid"],
                "--expect-shop-id", account["expect_shop_id"], "--expect-aavid", account["expect_aavid"], "--no-open"]
        if execute:
            argv.append("--execute")
        self.log(f"dy {command} execute={execute}")
        result = self._run_cli(argv, command, execute)
        self.log(f"dy {command} -> {result.code}")
        return result

    @contextmanager
    def preview_turn(self):
        """只在同一轮预览内共享完整的大计划表及同条件素材。执行、复核及后台巡检各自重新读取。"""
        token = self._turn.set({})
        try:
            yield
        finally:
            self._turn.reset(token)

    def _observe(self, command, data, args):
        if self.recap_sink is None or not isinstance(data, dict):
            return
        try:
            self.recap_sink(command, data, args, self.now())
        except Exception as exc:
            # 只读旁路故障不能改变关停检查或使已经执行的写入丢失回执。
            self.log(f"复盘采样失败 {command} {type(exc).__name__}")

    def _read_key(self, command, args, scene):
        at = self.now()
        return self.account_digest(), (at.date(), self._business_day(at)), scene, command, tuple(args)

    def read(self, command: str, args: list, *, scene=None, complete=False, fresh=False) -> list:
        cache = self._turn.get() if command in ("uni-live-campaigns", "plan-live-videos") else None
        key = self._read_key(command, args, scene)
        if fresh and cache is not None:
            # 同一份全场景计划表可能同时按默认场景和选中场景索引。
            for cached_key in tuple(cache):
                if cached_key[:2] == key[:2] and cached_key[3:] == key[3:]:
                    cache.pop(cached_key, None)
        if cache is not None and key in cache:
            return cache[key]
        result = self.qc(command, args)
        if result.code == EXIT_USAGE and "--scene" in args and "unknown option --scene" in (result.stderr or ""):
            # 旧版 Douyin-engineering（2026-12-16 生产 PC 上的 563ce2e）没有 --scene：只读全域推广那张表，
            # 千川乘方的计划读不到，直到那边的命令行更新；不退回就连全域的计划、自检都读不了
            self.log(f"dy {command}: 命令行不认 --scene，这次只读全域推广的表（千川乘方的计划读不到：请更新 Douyin-engineering）")
            i = args.index("--scene")
            args = args[:i] + args[i + 2:]
            result = self.qc(command, args)
        return self._read_result(command, args, result, scene, complete, key)

    def _read_result(self, command, args, result, scene, complete, key, *, report=False):
        if result.code != 0:
            raise cli_failure(result, "read", command)
        data = result.data
        if not isinstance(data, (list, dict)) or (isinstance(data, dict) and
                not any(isinstance(data.get(k), list) for k in ("rows", "listings"))):
            raise usage(f"{command} 查询没有结构化列表，原因未知，请重新查数", "parse")
        rows = self._listing(data, command, args, complete or command == "plan-live-videos", report=report)
        if isinstance(data, dict):
            parent = data.get("plan") or {}
            window = data.get("window") or {}
            if scene and isinstance(parent, dict) and parent.get("scene") not in (None, scene):
                raise usage("任务列表与计划场景不符", "target")
            if isinstance(window, dict):
                day = args[args.index("--date") + 1] if "--date" in args else key[1][0].isoformat()
                for date in (data.get("day"), data.get("date"), window.get("startDate"), window.get("endDate"),
                             window.get("start"), window.get("end")):
                    if date and str(date)[:10] != day:
                        raise usage("查询日期与请求不一致，请重新查数", "target")
        if command == "heat-tasks" and "--task" in args:
            parent = data.get("plan")
            pid = args[args.index("--id") + 1]
            if (not isinstance(parent, dict) or parent.get("id") != pid or data.get("planId") != pid
                    or parent.get("scene") not in SCENES or (scene and parent["scene"] != scene)
                    or data.get("day") != args[args.index("--date") + 1]):
                raise usage("追投查询计划、场景或日期不一致", "target")
            ids = args[args.index("--task") + 1].split(",")
            if not rows:
                raise usage("没找到指定追投任务，请重新查数", "target")
            if sorted(r["id"] for r in rows) != sorted(ids):
                raise usage("追投任务缺失、重复或返回了其他任务，请重新查数", "target")
        if self.recap_sink is not None:
            self._observe(command, {**data, "rows": _rows(data)} if isinstance(data, dict) else {}, args)
        cache = self._turn.get() if command in ("uni-live-campaigns", "plan-live-videos") else None
        if cache is not None and isinstance(data, dict) and data.get("complete") is True and tuple(args) == key[-1]:
            cache[key] = rows

        return rows

    @staticmethod
    def _listing(data, command, args, complete, *, report=False):
        meta = data if isinstance(data, dict) else {}
        parts = meta.get("listings", [])
        if not isinstance(parts, list) or any(not isinstance(p, dict) for p in parts):
            raise usage("大计划列表结构错误，请重新查数", "parse")
        raw = _rows(data)

        def intact(part, count):
            return (part.get("complete") is True and part.get("readToEnd") is not False
                    and not any(part.get(k) for k in ("duplicateIds", "totalExceeded", "moduleErrors", "statsMapMissing"))
                    and all(part.get(k) in (None, count) for k in ("returned", "total"))
                    and ("rows" not in part or isinstance(part["rows"], list) and len(part["rows"]) == count))

        full = intact(meta, len(raw)) and all("rows" in p and intact(p, len(_rows(p))) for p in parts)
        if command == "uni-live-campaigns" and "listings" in meta and "--scene" in args:
            views = {(p.get("scene"), p.get("bid")) for p in parts}
            bids = {"custom": 0, "nobid": 7}
            expected = {(scene, bid) for scene in ("uni", "overall") for bid in bids}
            full = full and len(parts) == len(expected) and views == expected and all(
                row.get("scene", part["scene"]) == part["scene"]
                and row.get("smartBidType", bids[part["bid"]]) == bids[part["bid"]]
                for part in parts for row in _rows(part))
        if "--id" in args and meta.get("planId") not in (None, args[args.index("--id") + 1]):
            raise usage("任务列表的大计划不匹配，请重新查数", "target")
        if not full and (complete or "complete" in meta):
            title = LIST_TITLES.get(command, "任务")
            raise usage(f"{title}列表不完整，请重新查数", "parse")
        rows = [norm_row(r) for r in raw]
        if full and (any(not row["id"] for row in rows) or len({r["id"] for r in rows}) != len(rows)):
            raise usage("查询结果编号重复或缺失", "target")
        if command == "heat-tasks":
            missing = set(meta.get("missingMaterialIds") or [])
            for item, row in zip(raw, rows):
                mats = item.get("materials") or []
                # 仅报表允许取当前挂载。全量历史有成交或消耗时，不能将历史贡献转给剩下的视频。
                if (report and isinstance(mats, list) and row["cost"] == row["orders"] == row["gmv"] == 0
                        and row["net_gmv"] in (0, None)
                        and all(isinstance(m, dict) and type(m.get("invalid")) is bool for m in mats)
                        and any(m["invalid"] for m in mats)
                        and all(m.get("kind") == "video" and re.fullmatch(r"[1-9][0-9]*", str(m.get("materialId", "")))
                                for m in mats if not m["invalid"])):
                    mats = [m for m in mats if not m["invalid"]]
                    row.update(norm_row(dict(item, materials=mats)))
                known = (isinstance(mats, list) and bool(mats) and all(isinstance(m, dict) and m.get("invalid", False) is False for m in mats)
                         and (all(m.get("kind") in ("live", "room") for m in mats)
                              or all(m.get("kind") in (None, "video") and mid not in ("", "0")
                                     for m, mid in zip(mats, row["video_ids"])) and len(mats) == len(row["video_ids"])))
                if row["id"] in missing or item.get("materialsComplete") is False:
                    row["active_materials"] = []
                    known = False
                if not known:
                    row.update(materials_complete=False, material="", video_ids=[], video_id="", material_ids=[], video_label="")
        return rows

    def _heat_targets(self, plan, ids, scene=None):
        ids = list(ids)
        if not ids or len(set(ids)) != len(ids) or any(not re.fullmatch(r"[0-9]{1,32}", tid) for tid in ids):
            raise usage("追投任务编号缺失或重复", "target")
        day = self.now().date()
        args = ["--id", plan, "--task", ",".join(ids), "--date", day.isoformat()]
        rows = self.read("heat-tasks", args, complete=True, scene=scene)
        if self.now().date() != day:
            raise usage("定向复核跨越日期，请重新查数", "target")
        return {row["id"]: row for row in rows}

    def read_target(self, kind: str, plan_id: str, target_id: str, scene=None) -> dict:
        """单个对象的现状（基线和关前重读都走这里）。"""
        if kind == "heat_task":
            return self._heat_targets(plan_id, [target_id], scene)[target_id]
        command, needs_plan = TARGET_READS[kind]
        args = ["--id", plan_id] if needs_plan else (PLAN_LIST_ARGS if kind == "plan" else [])
        if command == "boost-tasks":
            args += ["--max-pages", "50"]
        rows = self.read(command, args, scene=scene)
        for row in rows:
            if row["id"] == target_id:
                return row
        raise usage(f"对象不存在：{kind} {target_id}")

    def _chosen_plan_id(self, given: Any, scene: str) -> str:
        if scene is not None and (not isinstance(scene, str) or scene not in SCENES):
            raise usage("场景应为 overall（乘方）或 uni（全域）")
        chosen = str(given or (self.limits["account"]["default_live_plan_id"] if not scene else "") or "")
        if chosen and not re.fullmatch(r"\d{6,24}", chosen):
            raise usage("plan_id 应为数字")
        return chosen

    def live_plan(self, given: Any = None, scene: str = None, *, fresh=False) -> dict:
        """场景认大计划。指定场景时不能被另一个场景的默认计划截走。"""
        chosen = self._chosen_plan_id(given, scene)
        rows = self.read("uni-live-campaigns", PLAN_LIST_ARGS, scene=scene, fresh=fresh)
        cache = self._turn.get()
        if scene is None and cache and rows is cache.get(self._read_key("uni-live-campaigns", PLAN_LIST_ARGS, None)):
            selected = [r for r in rows if (r["id"] == chosen if chosen else r["status"] == LIVE_STATUS)]
            if len(selected) == 1 and selected[0]["scene"] in SCENES:
                cache[self._read_key("uni-live-campaigns", PLAN_LIST_ARGS, selected[0]["scene"])] = rows
        if chosen:
            matches = [r for r in rows if r["id"] == chosen]
            if len(matches) != 1 or (scene and matches[0]["scene"] != scene):
                raise usage(f"大计划 {chosen} 不存在、重复或场景已变化，请重新查数", "target")
            return matches[0]
        live = [r for r in rows if r["status"] == LIVE_STATUS and (not scene or r["scene"] == scene)]
        if len(live) != 1:
            choices = "、".join(f"{SCENES.get(r['scene'], '未知')} {r['id']}" for r in live[:6])
            raise usage(f"{SCENES.get(scene, '')}在投大计划有 {len(live)} 个。{choices} 请指定场景或大计划 ID", "target")
        return live[0]

    # ---- 账本 ---------------------------------------------------------------------------------------------------

    def ledger_rows(self) -> list:
        if not self.ledger_path.exists():
            return []
        rows = []
        for line in self.ledger_path.read_text(encoding="utf-8").splitlines():
            if line.strip():
                rows.append(json.loads(line))       # 账本坏了就让它炸：宁可全停，不能带着读不懂的账本去写
        return rows

    def ledger_latest(self) -> dict:
        """每个 plan_id 的最后一行（claimed 之后没有结果行 = 执行中断，按「可能已写」算）。"""
        latest = {}
        for row in self.ledger_rows():
            latest[row["plan_id"]] = row
        return latest

    def stop_plans(self, task_id: str) -> list:
        """点到素材追投任务 ``task_id`` 的每张结束单（``heat_stop``）和它在账本里的结局，只读本机文件、不读千川。

        AI、快轨、哨兵出的单都落在 ``plans/``、执行都记进同一本账，所以这里是三路共享的「这个任务关过没有」。
        每项：``plan_id``、``expires_ts``、``state``（账本最后一行的 state；没执行过是 None）、``at_ts``（那一行的时间）。
        """
        latest = self.ledger_latest()
        found = []
        for path in self.plans_dir.glob("Q*.json"):
            if not re.fullmatch(r"Q\d+\.json", path.name):
                continue
            try:
                plan = json.loads(path.read_text(encoding="utf-8"))
            except (OSError, ValueError):
                plan = None
            # 已知非关停单不会影响止损。无法辨别的坏卡不允许无声跳过。
            if not isinstance(plan, dict) or not plan.get("action"):
                if (latest.get(path.stem) or {}).get("action") not in (None, "heat_stop"):
                    continue
                raise ValueError(f"损坏的审批卡 {path.stem}")
            if plan["action"] != "heat_stop":
                continue
            if (plan.get("plan_id") != path.stem or not isinstance(plan.get("targets"), list)
                    or not plan["targets"] or plan.get("digest") != self.plan_digest(plan)):
                raise ValueError(f"损坏的关停卡 {path.stem}")
            if plan.get("account_digest") and plan["account_digest"] != self.account_digest():
                continue
            if not any(isinstance(t, dict) and str(t.get("id")) == str(task_id) for t in plan["targets"]):
                continue
            row = latest.get(plan["plan_id"]) or {}
            found.append({"plan_id": plan.get("plan_id"), "expires_ts": float(plan.get("expires_ts") or 0),
                          "state": row.get("state"), "at_ts": _parse_iso_ts(row.get("at"))})
        return found

    def _append(self, path: Path, row: dict) -> None:
        with open(path, "a", encoding="utf-8") as f:
            f.write(json.dumps(row, ensure_ascii=False, sort_keys=True) + "\n")
            f.flush()
            os.fsync(f.fileno())

    def counted_today(self) -> list:
        """本业务日算数的账本行：除了确定没写出去的（failed），其余都算（含 claimed、uncertain）。

        按每行的 ``at`` 判断是否落在统计窗口（见 ``_counted_since``），不看行里的 ``day``：升级前按自然日写的行照样算对。
        ``at`` 读不懂的行一律算上。
        """
        since = self._counted_since()
        rows = []
        for row in self.ledger_latest().values():
            at = _parse_iso_ts(row.get("at"))
            if row.get("state") != "failed" and (at is None or at >= since):
                rows.append(row)
        return rows

    def session_added(self) -> float:
        return sum(float(r.get("budget_delta_yuan") or 0) for r in self.counted_today())

    def roi_drops_today(self) -> int:
        return sum(1 for r in self.counted_today() if r.get("counters", {}).get("roi_drop"))

    def heating_bid_edits_today(self, heating_id: str) -> int:
        return sum(1 for r in self.counted_today() if r.get("counters", {}).get("heating_bid_plan") == heating_id)

    # ---- 会话内短编号 -------------------------------------------------------------------------------------------
    # 每个业务日一份 ``sessions/<业务日>-index.json``：{"next", "map": {任务ID: 号}, "retired": [上一场用过的号]}。
    # 新业务日重新编号时跳过 ``retired``：上一场卡片里的 #n 在新的一天要么还是原任务，要么查不到被拒，不会换成别的任务。

    def _index_path(self) -> Path:
        return self.sessions_dir / f"{self.day()}-index.json"

    def _read_cache(self, *, dashboard=False) -> Optional[dict]:
        """看板样本仅供增量使用，旧版写进直查文件的看板数据也不能当直查基线。"""
        path = self.dashboard_cache_path if dashboard else self.cache_path
        with self._lock:
            try:
                cached = json.loads(path.read_text(encoding="utf-8"))
                if not isinstance(cached, dict) or not isinstance(cached.get("data"), dict):
                    return None
                data = cached["data"]
                if data.get("from_cache") is not dashboard or (data.get("cache_source") == "dashboard") != dashboard:
                    return None
                return cached
            except (OSError, ValueError):
                return None

    def _index(self) -> dict:
        with self._lock:
            path = self._index_path()
            current = self._read_index(path)
            if current is not None and isinstance(current.get("retired"), list):
                return current
            # 本业务日还没编过号（或是升级前旧代码按自然日写的同名文件）：从头编，避开最近还可能被引用的号。
            # 要避开的：上一份编号文件、日期在今天之后的（升级当晚 0 点后旧代码写的），以及同名旧文件里发过的号。
            others = sorted(f for f in self.sessions_dir.glob("*-index.json")
                            if re.fullmatch(r"\d{4}-\d{2}-\d{2}-index\.json", f.name) and f.name != path.name)
            sources = [f for f in others if f.name > path.name]
            earlier = [f for f in others if f.name < path.name]
            if earlier:
                sources.append(earlier[-1])
            retired = set((current or {}).get("map", {}).values())
            for source in sources:
                retired.update((self._read_index(source) or {}).get("map", {}).values())
            return {"next": 1, "map": {}, "retired": sorted(n for n in retired if isinstance(n, int))}

    @staticmethod
    def _read_index(path: Path) -> Optional[dict]:
        try:
            index = json.loads(path.read_text(encoding="utf-8"))
        except (OSError, ValueError):
            return None
        return index if isinstance(index, dict) and isinstance(index.get("map"), dict) else None

    def short_numbers(self, task_ids: list) -> dict:
        """给任务发 ``#n``：只增不复用，持锁读改写并原子落盘。"""
        with self._lock:
            index = self._index()
            retired = set(index["retired"])
            for task_id in task_ids:
                if task_id not in index["map"]:
                    while index["next"] in retired:
                        index["next"] += 1
                    index["map"][task_id] = index["next"]
                    index["next"] += 1
            _write_json_atomic(self._index_path(), index)
            return index["map"]

    def task_id(self, given: Any) -> str:
        """``#3`` 或任务 ID → 任务 ID。"""
        text = str(given or "").strip()
        if text.startswith("#"):
            with self._lock:
                index = self._index()
            for task_id, number in index["map"].items():
                if str(number) == text[1:]:
                    return task_id
            if text[1:] in {str(n) for n in index["retired"]}:
                raise usage(f"{text} 是上一场的编号，现在不一定是同一个任务，先「查数」")
            raise usage(f"今天没有 {text} 这个编号，先「查数」")
        if not re.fullmatch(r"\d{4,24}", text):
            raise usage("任务 ID 应为数字或 #编号")
        return text

    # ---- 风控检查（3.3 第 2、3 道） ------------------------------------------------------------------------------

    def maturity(self, key: str) -> str:
        return self.limits["action_maturity"].get(key, "disabled")    # 没登记的动作当禁用

    def check_single(self, limit_key: str, budget: float) -> dict:
        cap = self.limits["budgets"][limit_key]
        passed = budget <= cap + EPS
        detail = (f"单条 ¥{fmt(budget)} ≤ ¥{fmt(cap)}" if passed else
                  f"{fmt(budget)} 元，超过单条上限 {fmt(cap)} 元，超出 {fmt(budget-cap)} 元")
        return _check("single_budget_cap", passed, detail)

    def check_session(self, delta: float) -> dict:
        cap = self.limits["budgets"]["session_added_budget_cap_yuan"]
        total = self.session_added() + delta
        detail = f"本场累计 ¥{fmt(total)} / ¥{fmt(cap)}"
        if total > cap + EPS:
            detail += f"，超出 {fmt(total-cap)} 元"
        return _check("session_budget_cap", total <= cap + EPS, detail)

    def check_ratio(self, budget: float, bid: float) -> dict:
        ratio = self.limits["budgets"]["min_custom_budget_to_bid_ratio"]
        return _check("budget_bid_ratio", budget + EPS >= bid * ratio,
                      f"预算 ¥{fmt(budget)} ≥ {fmt(ratio)}×出价 ¥{fmt(bid)}")

    def check_heating_bid(self, heating_id: str, bid: float) -> list:
        guards = self.limits["heating_guards"]
        used = self.heating_bid_edits_today(heating_id)
        return [_check("heating_max_bid", bid <= guards["max_bid_yuan"] + EPS,
                       f"出价 ¥{fmt(bid)} ≤ ¥{fmt(guards['max_bid_yuan'])}"),
                _check("heating_bid_edits_per_day", used < guards["max_bid_edits_per_plan_per_day"],
                       f"今日已改价 {used} / {guards['max_bid_edits_per_plan_per_day']} 次")]

    def check_roi(self, frm: float, to: float) -> list:
        guards = self.limits["roi_guards"]
        if to < frm:
            used = self.roi_drops_today()
            return [_check("roi_drop_step", frm - to <= guards["main_plan_max_drop_per_step"] + EPS,
                           f"单次降 {fmt(frm - to)} ≤ {fmt(guards['main_plan_max_drop_per_step'])}"),
                    _check("roi_floor", to + EPS >= guards["main_plan_min_roi_floor"],
                           f"目标 {fmt(to)} ≥ 底线 {fmt(guards['main_plan_min_roi_floor'])}"),
                    _check("roi_drops_per_day", used < guards["main_plan_max_drops_per_day"],
                           f"今日已降 {used} / {guards['main_plan_max_drops_per_day']} 次")]
        pct = (to - frm) / frm
        return [_check("roi_raise_pct", pct <= guards["main_plan_max_raise_pct"] + EPS,
                       f"提幅 {pct * 100:.1f}% ≤ {guards['main_plan_max_raise_pct'] * 100:.0f}%")]

    # ---- prepare：各动作的草稿 -----------------------------------------------------------------------------------
    # 草稿：key（成熟度键）、calls（千川命令，不含 --execute）、checks、delta（新增预算）、fresh（关前要不要重读）、
    # targets（[kind, plan_id, id, 基线行]）、counters（当日计数）、lines（卡片正文）、beta（强制按 beta 算）。

    @staticmethod
    def _need(p: dict, key: str, positive: bool = True) -> float:
        value = _number(p.get(key)) if not isinstance(p.get(key), dict) else None
        if value is None or (positive and value <= 0):
            raise usage(f"参数 {key} 应为{'正' if positive else ''}数")
        return value

    @staticmethod
    def _ids(value: Any, what: str) -> list:
        items = value if isinstance(value, list) else str(value or "").split(",")
        ids = [str(v).strip() for v in items if str(v).strip()]
        if not ids or any(not re.fullmatch(r"\d{4,24}", v) for v in ids):
            raise usage(f"参数 {what} 应为数字 ID（多个用逗号）")
        return ids

    @staticmethod
    def _choice(p: dict, key: str, options: tuple, default: str = None) -> str:
        value = p.get(key, default)
        if value not in options:
            raise usage(f"参数 {key} 应为 {' / '.join(options)}")
        return value

    @staticmethod
    def _text(p: dict, key: str) -> str:
        value = p.get(key)
        if not isinstance(value, str) or not value.strip() or len(value) > 60 or value.startswith("-"):
            raise usage(f"参数 {key} 应为 1–60 字的文字")
        return value.strip()

    def _heat_task_name(self, p: dict, *, mode: str, material: str, budget: float,
                        duration: Optional[float] = None, goal: Optional[str] = None,
                        bid: Optional[float] = None, roi: Optional[float] = None,
                        videos: Optional[list] = None) -> str:
        """``heat-start`` 必填 ``--name``：显式 ``name`` 合法非空直接用；否则按规范自动生成且避开 ``avoid_name``。"""
        avoid = str(p.get("avoid_name") or "").strip()
        if p.get("name") is not None and str(p.get("name")).strip():
            name = self._text(p, "name")
            if any(unicodedata.category(c)[0] in ("C", "Z") for c in name) or any(
                    unicodedata.category(c) == "So" for c in name):
                raise usage("参数 name 不能含空白、控制字符或 emoji")
            if _clip_task_name(name) != name:
                raise usage("参数 name 过长（加权长度不能超过 100，汉字算 2）")
            if name == avoid:
                raise usage("参数 name 不能与原任务完全重名")
            return name
        day = self.now().strftime("%m%d")
        suffix = re.sub(r"[^0-9A-Za-z-]", "", str(p.get("name_suffix") or ""))[:10]
        keyword = str(p.get("video_keyword") or p.get("video_title") or "")
        if material == "live":
            target = "铺底画面" if "铺底" in keyword else "直播间画面"
        else:
            target = _clean_name_part(keyword, 10)
            if not target:
                ids = videos or (p.get("videos") if isinstance(p.get("videos"), list) else [])
                target = f"素材{str(ids[0])[-4:]}" if ids else "视频"
        if mode == "nobid":
            prefix = "铺底" if p.get("pudi") or "铺底" in target else ("叠投" if p.get("stack") else "放量")
            spec = f"{fmt(budget)}-{fmt(duration)}h"
        elif goal == "net-roi":
            label = "综合营销ROI" if p["scene"] == "overall" else "净ROI"
            prefix, spec = "控本", f"{fmt(budget)}-{label}{fmt(roi)}"
        else:
            prefix, spec = "控本", f"{fmt(budget)}-出价{fmt(bid)}"
        # 同日同素材同档位也可能是不同的追投。预览前定名，截短时始终保留标识和档位。
        tail = f"-{day}-{secrets.token_hex(6)}{suffix}"
        base = _clip_task_name(f"{prefix}-{target}-{spec}", 100 - len(tail), 60 - len(tail))
        if base + tail == avoid:
            raise usage("新任务与原任务重名，请重新预览", "risk")
        return base + tail

    def _heat_start(self, p: dict) -> dict:
        plan = p["plan_id"]
        mode = self._choice(p, "mode", ("nobid", "custom"), "nobid")
        budget = self._need(p, "budget")
        if not isinstance(p.get("pudi", False), bool):
            raise usage("pudi 应为布尔值")
        if p.get("pudi") and (mode != "nobid" or (p.get("name") and "铺底" not in str(p["name"]))):
            raise usage("铺底只适用于放量追投，指定名称时请带上铺底")
        args = ["--id", plan, "--mode", mode]
        if mode == "nobid":
            duration = self._need(p, "duration")
            if abs(duration * 2 - round(duration * 2)) > EPS:
                raise usage("时长按 0.5 小时步进")
            material = self._choice(p, "material", ("video", "live"), "video")
            checks = [_check("nobid_min_budget", budget + EPS >= NOBID_MIN_BUDGET, f"预算 ¥{fmt(budget)} ≥ ¥100"),
                      self.check_single("single_nobid_max_yuan", budget)]
            args += ["--material", material]
            if material == "video":
                videos = self._videos(plan, p)
                args += ["--videos", ",".join(videos)]
                target_line = f"对象：大计划 {plan} → 视频 {','.join(videos)}"
            else:
                videos = None
                target_line = f"对象：大计划 {plan}（直播间画面）"
            task_name = self._heat_task_name(p, mode=mode, material=material, budget=budget,
                                             duration=duration, videos=videos)
            args += ["--budget", fmt(budget), "--duration", fmt(duration), "--name", task_name]
            return {"key": "heat_start_nobid", "videos": videos, "calls": [["heat-start", args]], "checks": checks, "delta": budget,
                    "lines": [target_line, f"参数：放量｜总预算 ¥{fmt(budget)}｜时长 {fmt(duration)}h｜名称 {task_name}"]}
        goal = self._choice(p, "goal", ("deal", "net-roi"))
        material = self._choice(p, "material", ("video", "live"), "video")
        args += ["--goal", goal, "--material", material]
        if material == "video":
            videos = self._videos(plan, p)
            args += ["--videos", ",".join(videos)]
        else:
            videos = None
        args += ["--budget", fmt(budget)]
        checks = [self.check_single("single_custom_daily_max_yuan", budget)]
        if goal == "deal":
            bid = self._need(p, "bid")
            checks.append(self.check_ratio(budget, bid))
            args += ["--bid", fmt(bid)]
            words = f"成交出价 ¥{fmt(bid)}"
            roi = None
        else:
            roi = self._need(p, "roi")
            bid = None
            args += ["--roi", fmt(roi)]
            label = "综合营销 ROI" if p["scene"] == "overall" else "净 ROI"
            words = f"{label} 目标 {fmt(roi)}"
        task_name = self._heat_task_name(p, mode=mode, material=material, budget=budget,
                                         goal=goal, bid=bid, roi=roi, videos=videos)
        args += ["--name", task_name]
        target_label = "直播间画面" if material == "live" else "视频 " + ",".join(videos)
        return {"key": "heat_start_custom_deal" if goal == "deal" else "heat_start_custom_net_roi",
                "calls": [["heat-start", args]], "checks": checks, "delta": budget,
                "lines": [f"对象：大计划 {plan}（{target_label}）",
                          f"参数：控成本｜日预算 ¥{fmt(budget)}｜{words}｜名称 {task_name}"]}

    def _videos(self, plan: str, p: dict) -> list:
        """``videos``（ID）或 ``video_keyword``（标题里的字，在这个计划的视频里必须只对上一条）。"""
        keyword = p.get("video_keyword")
        if not keyword:
            return self._ids(p.get("videos"), "videos")
        keyword = self._text(p, "video_keyword")
        found = [r for r in self.read("plan-live-videos", self._video_args({"id": plan, "scene": p["scene"]}),
                                     scene=p["scene"], complete=True) if keyword in r["name"] and r["id"]]
        if len(found) != 1:
            raise usage(f"匹配到 {len(found)} 条素材，请提供唯一标题或视频 ID", "target", target_id=plan,
                        candidates=[r["id"] for r in found if re.fullmatch(r"\d{4,24}", r["id"])][:6])
        return self._ids(found[0]["id"], "videos")

    def _heat_stop(self, p: dict) -> dict:
        plan = p["plan_id"]
        given = p.get("task") if isinstance(p.get("task"), list) else [p.get("task")]
        tasks = [self.task_id(t) for t in given]
        if len(tasks) > MAX_STOP_TASKS or len(set(tasks)) != len(tasks):
            raise usage(f"一次最多结束 {MAX_STOP_TASKS} 个任务，且不能重复")
        if not tasks:
            raise usage("请选择要结束的任务")
        rows = self._heat_targets(plan, tasks, p["scene"])
        targets = [["heat_task", plan, t, rows[t]] for t in tasks]

        def shown(value):
            return fmt(value) if value is not None else "—"

        return {"key": "heat_stop", "calls": [["heat-stop", ["--id", plan, "--task", t]] for t in tasks],   # 逐条串行
                "checks": [], "delta": 0.0, "fresh": True, "targets": targets,
                "lines": [f"对象：{self._label(row)}（已消耗 ¥{shown(row['cost'])}｜{shown(row['orders'])} 单）"
                          for _, _, _, row in targets] + ["注意：结束后不可恢复"]}

    @staticmethod
    def _label(row: dict) -> str:
        return f"任务 {row['id']}" + (f"（{row['video_label'] or row['name']}）" if row["video_label"] or row["name"] else "")

    def _heat_switch(self, p: dict) -> dict:
        plan = p["plan_id"]
        task = self.task_id(p.get("task"))
        to = self._choice(p, "to", ("on", "off"))
        row = self.read_target("heat_task", plan, task, p["scene"])
        system_paused = to == "on" and ("system" in row["status"].casefold() or "系统" in row["status"])
        return {"key": "heat_switch", "beta": system_paused, "calls": [["heat-switch", ["--id", plan, "--task", task, "--to", to]]],
                "checks": [], "delta": 0.0, "fresh": to == "off", "targets": [["heat_task", plan, task, row]],
                "lines": [f"对象：{self._label(row)}", f"参数：{'开启' if to == 'on' else '暂停'}"]}

    def _heat_edit(self, p: dict) -> dict:
        plan = p["plan_id"]
        task = self.task_id(p.get("task"))
        row = self.read_target("heat_task", plan, task, p["scene"])
        if row["mode"] is None:
            raise usage("认不出这个任务是放量还是控成本，不改")
        changes = [k for k in ("duration", "bid", "roi") if p.get(k) is not None]
        if len(changes) > 1:
            raise usage("duration / bid / roi 一次只能改一个")
        budget = None
        if p.get("add_budget") is not None:
            if row["budget"] is None:
                raise usage("读不到当前预算，不能按增加额改")
            budget = row["budget"] + self._need(p, "add_budget")
        elif p.get("budget") is not None:
            budget = self._need(p, "budget")
        replace = p.get("videos") is not None or p.get("video_keyword") is not None
        if "duration" in changes:
            hours = self._need(p, "duration")
            if row["mode"] != "nobid" or not 0.5 <= hours <= 24 or abs(hours * 2 - round(hours * 2)) > EPS:
                raise usage("仅放量任务能改时长，0.5 到 24 小时，按 0.5 小时步进")
        if "bid" in changes or "roi" in changes:
            if row["mode"] != "custom" or row["goal"] != ("deal" if "bid" in changes else "net-roi"):
                raise usage("出价或 ROI 与当前追投模式不符，请核对任务")
        if budget is None and not changes and not replace:
            raise usage("没有要改的内容")
        args, checks, words, delta, fresh = ["--id", plan, "--task", task], [], [], 0.0, False
        if budget is not None:
            current = row["budget"]
            checks.append(_check("budget_min", budget + EPS >= NOBID_MIN_BUDGET, "追投预算不低于 ¥100"))
            checks.append(_check("budget_step_min", current is None or abs(budget - current) + EPS >= BUDGET_STEP_MIN,
                                 f"预算变动 ≥ ¥{fmt(BUDGET_STEP_MIN)}"))
            checks.append(self.check_single("single_nobid_max_yuan" if row["mode"] == "nobid"
                                            else "single_custom_daily_max_yuan", budget))
            delta = budget if current is None else max(0.0, budget - current)
            args += ["--budget", fmt(budget)]
            words.append(f"预算 ¥{fmt(current) if current is not None else '?'} → ¥{fmt(budget)}")
        for key in changes:
            value = self._need(p, key)
            if key in ("bid", "roi"):
                fresh = fresh or row[key] is None or value < row[key]      # 降出价 / 降 ROI（读不到现值按降算）
            args += [f"--{key}", fmt(value)]
            labels = {"duration": "时长（小时）", "bid": "成交出价（元）",
                      "roi": "综合营销 ROI 目标" if p["scene"] == "overall" else "净 ROI 目标"}
            words.append(f"{labels[key]} → {fmt(value)}")
        bid = self._need(p, "bid") if "bid" in changes else row["bid"]
        if row["mode"] == "custom" and bid is not None and row["goal"] != "net-roi":
            effective = budget if budget is not None else row["budget"]
            if effective is not None:
                checks.append(self.check_ratio(effective, bid))
        if replace:
            before = row["active_materials"]
            if not before:
                raise usage("需要能读到有效视频素材的追投任务，画面任务不支持换视频")
            if p.get("video_keyword") is not None and p.get("videos") is not None:
                raise usage("请只传完整视频 ID 列表或单个标题关键词")
            if p.get("videos") is not None:
                supplied = p["videos"]
                if not isinstance(supplied, list) or any(not re.fullmatch(r"[1-9][0-9]{3,23}", str(x)) for x in supplied):
                    raise usage("请给出修改后要保留的完整视频 ID 列表")
            videos = self._videos(plan, p)
            if len(videos) > 20 or len(set(videos)) != len(videos):
                raise usage("每条追投最多 20 个不同的视频 ID")
            if sorted(videos) == before:
                raise usage("有效素材没有变化，无需替换")
            args += ["--videos", ",".join(videos)]
            words.append("替换全部视频 " + ",".join(before) + " → " + ",".join(videos))
            fresh = True
        draft = {"key": "heat_edit_nobid" if row["mode"] == "nobid" else "heat_edit_custom",
                 "calls": [["heat-edit", args]], "checks": checks, "delta": delta, "fresh": fresh,
                 "targets": [["heat_task", plan, task, row]],
                 "lines": [f"对象：{self._label(row)}", "参数：" + "｜".join(words)]}
        if replace:
            draft.update(videos=videos, videos_from=before)
        if budget is not None:
            draft["budget_from"] = row["budget"]          # 预算按出单时的现值落成绝对值：commit 前要核对没变过
        return draft

    def _retarget(self, p: dict, kind: str, plan: str, target: str, command: str, id_args: list, field: str,
                  key: str, what: str, row: dict = None) -> dict:
        """改一个数（出价 / ROI）的共用草稿：``--to`` 带 ``--from`` 防漂移，往下改要关前重读。"""
        row = row or self.read_target(kind, plan, target, p.get("scene"))
        to = self._need(p, "to")
        frm = row[field]
        if frm is None or frm <= 0:
            raise usage(f"读不到有效的当前{what}，请重新查数")
        if p.get("from") is not None and abs(self._need(p, "from") - frm) > EPS:
            raise usage(f"指定的原值与千川当前{what}不一致，请重新查数")
        if abs(to - frm) < EPS:
            raise usage(f"{what}已经是 {fmt(to)}")
        return {"key": key, "calls": [[command, [*id_args, "--to", fmt(to), "--from", fmt(frm)]]], "checks": [],
                "delta": 0.0, "fresh": to < frm, "targets": [[kind, plan, target, row]], "to": to, "from": frm, "row": row,
                "lines": [f"对象：{kind} {target}", f"参数：{what} {fmt(frm)} → {fmt(to)}"]}

    def _heat_bid(self, p: dict) -> dict:
        plan = p["plan_id"]
        task = self.task_id(p.get("task"))
        draft = self._retarget(p, "heat_task", plan, task, "heat-bid", ["--id", plan, "--task", task], "bid",
                               "heat_bid", "成交出价（元）")
        draft["lines"][0] = f"对象：{self._label(draft['row'])}"
        if draft["row"]["budget"] is not None:
            draft["checks"].append(self.check_ratio(draft["row"]["budget"], draft["to"]))
        return draft

    def _plan_roi(self, p: dict, main: dict) -> dict:
        plan = p["plan_id"]
        label = "综合营销 ROI 目标" if main["scene"] == "overall" else "ROI 目标"
        draft = self._retarget(p, "plan", plan, plan, "plan-roi", ["--id", plan], "roi", "plan_roi", label, main)
        draft["checks"] += self.check_roi(draft["from"], draft["to"])
        draft["counters"] = {"roi_drop": draft["to"] < draft["from"]}
        return draft

    def _boost_start(self, p: dict, main: dict) -> dict:
        plan = p["plan_id"]
        budget, duration = self._need(p, "budget"), self._need(p, "duration")
        name, target = self._text(p, "name"), self._choice(p, "target", ("buy", "popularity"))
        label = "直播间购买" if target == "buy" else "直播间人气"
        checks = [self.check_single("single_boost_max_yuan", budget),
                  _check("boost_le_plan_budget", main["budget"] is None or budget <= main["budget"] + EPS,
                         "大计划未设日预算" if main["budget"] is None else
                         f"起量 ¥{fmt(budget)} ≤ 大计划日预算 ¥{fmt(main['budget'])}")]
        return {"key": "boost_start", "checks": checks, "delta": budget,
                "calls": [["boost-start", ["--id", plan, "--budget", fmt(budget), "--duration", fmt(duration),
                                           "--name", name, "--target", target]]],
                "lines": [f"对象：大计划 {plan}", f"参数：一键起量「{name}」｜¥{fmt(budget)}｜{fmt(duration)}h｜{label}"]}

    def _boost_task(self, plan: str, given: Any) -> dict:
        rows = self.read("boost-tasks", ["--id", plan, "--max-pages", "50"], complete=True)
        if given is not None:
            if not re.fullmatch(r"\d{4,24}", str(given)):
                raise usage("请指定一个一键起量任务 ID")
            rows = [r for r in rows if r["id"] == str(given)]
        active = [r for r in rows if r["running"] is True and not r["ended"] and r["id"]]
        if len(active) != 1:
            choices = "、".join(r["id"] for r in active[:6])
            raise usage(f"没有唯一调控中的一键起量任务，请核对任务 ID。{choices}")
        return active[0]

    def _boost_edit(self, p: dict) -> dict:
        plan = p["plan_id"]
        row = self._boost_task(plan, p.get("task"))
        task, current = row["id"], row["budget"]
        args, checks, delta, words = ["--id", plan, "--task", task], [], 0.0, []
        if p.get("budget") is not None:
            budget = self._need(p, "budget")
            if current is None:
                raise usage("读不到当前起量预算，无法修改")
            if abs(budget - current) > EPS:
                checks.append(_check("budget_step_min", abs(budget - current) + EPS >= BUDGET_STEP_MIN,
                                     f"起量预算变动 ≥ ¥{fmt(BUDGET_STEP_MIN)}"))
                checks.append(self.check_single("single_boost_max_yuan", budget))
                delta = max(0.0, budget - current)
                args += ["--budget", fmt(budget)]
                words.append(f"预算 ¥{fmt(current)} → ¥{fmt(budget)}")
        if p.get("duration") is not None:
            duration = self._need(p, "duration")
            if row["duration_hours"] is None or abs(duration - row["duration_hours"]) > EPS:
                args += ["--duration", fmt(duration)]
                words.append(f"时长 → {fmt(duration)}h")
        if not words:
            raise usage("起量任务没有要改的内容")
        draft = {"key": "boost_edit", "calls": [["boost-edit", args]], "checks": checks, "delta": delta,
                 "targets": [["boost_task", plan, task, row]],
                 "lines": [f"对象：一键起量任务 {task}", "参数：" + "｜".join(words)]}
        if "--budget" in args:
            draft["budget_from"] = current
        return draft

    def _boost_pause(self, p: dict) -> dict:
        if p["scene"] != "overall":
            raise usage("暂停起量仅支持乘方直播计划")
        plan = p["plan_id"]
        row = self._boost_task(plan, p.get("from"))
        task = row["id"]
        return {"key": "boost_pause", "calls": [["boost-pause", ["--id", plan, "--from", task]]], "checks": [],
                "delta": 0.0, "fresh": True, "targets": [["boost_task", plan, task, row]],
                "lines": [f"对象：一键起量任务 {task}", "参数：暂停起量"]}

    def _boost_stop(self, p: dict) -> dict:
        plan = p["plan_id"]
        row = self._boost_task(plan, p.get("from"))
        task = row["id"]
        return {"key": "boost_stop", "calls": [["boost-stop", ["--id", plan, "--from", task]]], "checks": [],
                "delta": 0.0, "fresh": True, "targets": [["boost_task", plan, task, row]],
                "lines": [f"对象：一键起量任务 {task}", "参数：结束", "注意：结束后不可恢复"]}

    def _search_boost_start(self, p: dict) -> dict:
        plan = p["plan_id"]
        budget, roi, name = self._need(p, "budget"), self._need(p, "roi"), self._text(p, "name")
        return {"key": "search_boost_start", "checks": [self.check_single("single_search_boost_max_yuan", budget)],
                "delta": budget,
                "calls": [["search-boost-start", ["--id", plan, "--budget", fmt(budget), "--roi", fmt(roi), "--name", name]]],
                "lines": [f"对象：大计划 {plan}", f"参数：搜索抢首屏「{name}」｜日预算 ¥{fmt(budget)}｜ROI {fmt(roi)}"]}

    def _search_boost_edit_roi(self, p: dict) -> dict:
        plan = p["plan_id"]
        task = self._ids(p.get("task"), "task")[0]
        return self._retarget(p, "search_boost_task", plan, task, "search-boost-edit-roi",
                              ["--id", plan, "--task", task], "roi", "search_boost_edit_roi", "ROI 目标")

    def _search_boost_switch(self, p: dict) -> dict:
        plan = p["plan_id"]
        task = self._ids(p.get("task"), "task")[0]
        to = self._choice(p, "to", ("on", "off"))
        row = self.read_target("search_boost_task", plan, task)
        return {"key": "search_boost_switch", "checks": [], "delta": 0.0, "fresh": to == "off",
                "calls": [["search-boost-switch", ["--id", plan, "--task", task, "--to", to]]],
                "targets": [["search_boost_task", plan, task, row]],
                "lines": [f"对象：搜索抢首屏任务 {task}", f"参数：{'继续' if to == 'on' else '暂停'}"]}

    def _heating_create(self, p: dict) -> dict:
        budget = self._need(p, "budget")
        name, mode, aweme = self._text(p, "name"), self._text(p, "mode"), self._text(p, "aweme")
        args = ["--mode", mode, "--name", name, "--aweme", aweme, "--budget", fmt(budget)]
        checks = [self.check_single("single_heating_max_yuan", budget)]
        if p.get("bid") is not None:
            bid = self._need(p, "bid")
            cap = self.limits["heating_guards"]["max_bid_yuan"]
            checks.append(_check("heating_max_bid", bid <= cap + EPS, f"出价 ¥{fmt(bid)} ≤ ¥{fmt(cap)}"))
            args += ["--bid", fmt(bid)]
        args += ["--videos", ",".join(self._ids(p.get("videos"), "videos"))]
        if p.get("spec") is not None:
            args += ["--spec", self._text(p, "spec")]
        return {"key": "heating_create", "calls": [["heating-create", args]], "checks": checks, "delta": budget,
                "lines": [f"对象：新直播加热「{name}」（{aweme}）", f"参数：{mode}｜预算 ¥{fmt(budget)}"]}

    def _heating_switch(self, p: dict) -> dict:
        heating = self._ids(p.get("id"), "id")[0]
        to = self._choice(p, "to", ("on", "off"))
        row = self.read_target("heating_plan", "", heating)
        return {"key": "heating_switch", "calls": [["heating-switch", ["--id", heating, "--to", to]]], "checks": [],
                "delta": 0.0, "fresh": to == "off", "targets": [["heating_plan", "", heating, row]],
                "lines": [f"对象：直播加热 {heating}", f"参数：{'开启' if to == 'on' else '暂停'}"]}

    def _heating_bid(self, p: dict) -> dict:
        heating = self._ids(p.get("id"), "id")[0]
        draft = self._retarget(p, "heating_plan", "", heating, "heating-bid", ["--id", heating], "bid",
                               "heating_bid", "出价")
        draft["checks"] += self.check_heating_bid(heating, draft["to"])
        draft["counters"] = {"heating_bid_plan": heating}
        return draft

    def _heating_edit(self, p: dict) -> dict:
        heating = self._ids(p.get("id"), "id")[0]
        row = self.read_target("heating_plan", "", heating)
        video_keys = [k for k in ("videos", "add_videos", "remove_videos") if p.get(k) is not None]
        if len(video_keys) > 1:
            raise usage("videos / add_videos / remove_videos 一次只能用一个")
        args, checks, words, delta, fresh, counters = ["--id", heating], [], [], 0.0, False, {}
        for key in video_keys:
            args += ["--" + key.replace("_", "-"), ",".join(self._ids(p.get(key), key))]
            words.append(key)
        if p.get("bid") is not None:
            bid = self._need(p, "bid")
            checks += self.check_heating_bid(heating, bid)
            counters = {"heating_bid_plan": heating}
            fresh = row["bid"] is None or bid < row["bid"]
            args += ["--bid", fmt(bid)]
            words.append(f"出价 → ¥{fmt(bid)}")
        if p.get("budget") is not None:
            budget = self._need(p, "budget")
            checks.append(self.check_single("single_heating_max_yuan", budget))
            delta = budget if row["budget"] is None else max(0.0, budget - row["budget"])
            args += ["--budget", fmt(budget)]
            words.append(f"预算 → ¥{fmt(budget)}")
        if not words:
            raise usage("没有要改的内容")
        return {"key": "heating_edit", **({"budget_from": row["budget"]} if "--budget" in args else {}),
                "calls": [["heating-edit", args]], "checks": checks, "delta": delta,
                "fresh": fresh, "counters": counters, "targets": [["heating_plan", "", heating, row]],
                "lines": [f"对象：直播加热 {heating}", "参数：" + "｜".join(words)]}

    # ---- prepare ------------------------------------------------------------------------------------------------

    def prepare(self, action: str, params: dict, requester: str = "", source: str = "fast",
                *, requires_stop=None) -> dict:
        with span("prepare", action=action if action in TITLES else "unknown", write_started=False) as step:
            try:
                return self._prepare(action, params, requester, source, step, requires_stop=requires_stop)
            except EngineError as exc:
                exc.extra.setdefault("phase", step.get("phase", "validate"))
                exc.extra.setdefault("write_started", False)
                raise

    def _prepare(self, action, params, requester, source, step, replaces="", requires_stop=None):
        prepared = self._build_draft(action, params, step, replaces=replaces)
        return self._finish_prepare(action, requester, source, step, replaces, *prepared, requires_stop=requires_stop)

    def prepare_stack(self, pairs, material, target, source):
        """同组只选一次计划和素材。先校验全部档位，再预览，最后按输入顺序发号。"""
        with span("prepare", action="heat_start", write_started=False) as step:
            main = None
            drafts = []
            for index, (amount, duration) in enumerate(pairs, 1):
                params = {**material, **target, "mode": "nobid", "budget": amount, "duration": duration,
                          "stack": True, "name_suffix": f"-{index}"}
                prepared = self._build_draft("heat_start", params, step, main)
                main, draft = prepared[:2]
                if "video_keyword" in material:
                    material = {"videos": draft["videos"], "video_title": material["video_keyword"]}
                drafts.append(prepared)
            if not drafts:
                raise usage("请提供叠投档位")
            group_budget = self.check_session(sum(d[3] for d in drafts))
            if not group_budget["passed"]:
                raise EngineError(EXIT_LIMIT_REJECTED, "叠投合计被硬风控拦截：" + group_budget["detail"],
                                  violations=[group_budget["rule"]], checks=[group_budget])
            tiers = [draft["calls"][0][1] for _, draft, *_ in drafts]
            step["phase"] = "preview"
            # 同工作区只允许一组双页预览。正式投放仍独立走原有写锁。
            oscompat = _load_oscompat()
            with oscompat.open_lock(self.lock_path.with_name("qc_preview.lock")) as handle:
                if not oscompat.try_lock(handle):
                    raise usage("已有一组叠投在预览，请稍后再试", "risk")
                try:
                    with span("cli", name="heat-start", execute=False) as event:
                        results = self.runner.preview_stack(tiers, self.limits["account"])
                        event["ok"] = results is not None and all(r.code == 0 for r in results)
                finally:
                    oscompat.unlock(handle)
            if results is None:
                self.log("独立页面未就绪，本组改用串行预览")
            else:
                for result in results:
                    if result.code in URGENT_EXITS:
                        raise cli_failure(result, "preview")
                if len(results) != len(drafts):
                    raise usage("叠投预览档位数不一致，停止出卡", "parse")
        for index, prepared in enumerate(drafts):
            with span("prepare", action="heat_start", write_started=False) as step:
                plan = self._finish_prepare("heat_start", "", source, step, "", *prepared,
                                            preview=results[index] if results is not None else None)
            yield plan

    def _build_draft(self, action, params, step, main=None, replaces=""):
        self.require_writer_host()
        if action not in TITLES:
            raise usage("不支持该投放动作，请核对口令")
        if not isinstance(params, dict):
            raise usage("--params 应为 JSON 对象")
        if not action.startswith("heating_"):
            step["phase"] = "match"
            if main is None:
                main = self.live_plan(params.get("plan_id"), params.get("scene"))
            step["target_id"] = main["id"]
            if main["scene"] not in SCENES:
                raise usage("无法核实大计划场景，请检查千川 CLI 版本并重新查数")
            if main["scene"] == "overall" and action not in OVERALL_ACTIONS:
                raise usage(f"乘方暂未开放{TITLES[action]}，不出执行卡")
            params = dict(params, plan_id=main["id"], scene=main["scene"])
        if action == "plan_roi":
            draft = self._plan_roi(params, main)
        elif action == "boost_start":
            draft = self._boost_start(params, main)
        else:
            draft = getattr(self, f"_{action}")(params)
        step["phase"] = "check"
        maturity = self.maturity(draft["key"])
        if maturity == "disabled":
            raise EngineError(EXIT_LIMIT_REJECTED, f"动作 {draft['key']} 已禁用", violations=["action_disabled"])
        if maturity == "ga" and draft.get("beta"):
            maturity = "beta"
        delta = round(float(draft["delta"]), 2)
        checks = [_check("account_bound", True, f"aavid 尾号 {self.aavid_tail()}"), *draft["checks"]]
        if delta > 0:
            checks.append(self.check_session(delta))
        failed = [c for c in checks if not c["passed"]]
        if failed:
            raise EngineError(EXIT_LIMIT_REJECTED, "被硬风控拦截：" + "；".join(c["detail"] for c in failed),
                              violations=[c["rule"] for c in failed], checks=checks)
        if action in CREATE_ACTIONS:
            self._check_duplicate({"action": action, "calls": draft["calls"],
                                   "live_plan_id": main["id"] if main else None, "replaces": replaces})
        return main, draft, maturity, delta, checks

    def _finish_prepare(self, action, requester, source, step, replaces, main, draft, maturity, delta, checks, preview=None, requires_stop=None):
        step["phase"] = "preview"
        argvs, inferred = [], False
        for command, args in draft["calls"]:                       # 预览：不带 --execute，什么都不写
            if "--task" in args:
                step["target_id"] = args[args.index("--task")+1]
            result = preview if preview is not None else self.qc(command, args)
            overall = result.data.get("overall") if isinstance(result.data, dict) else None
            if overall == "NO_CHANGE":
                raise EngineError(EXIT_USAGE, f"{command} 已是目标状态，无需变更", overall=overall,
                                  category="input", summary="已是目标状态，无需变更")
            if overall == "PREVIEW_ONLY" and action in OVERALL_ACTIONS and isinstance(result.data, dict):
                _check_live_preview(command, args, result.data, main)
            if result.code != 0 or overall == "REFUSED" or not isinstance(result.data, dict):
                raise cli_failure(result, "preview")
            if overall != "PREVIEW_ONLY":
                raise usage("预览结果不完整，原因未知，请重新预览", "parse")
            if "videos_from" in draft and _active_materials(result.data["task"].get("materials")) != draft["videos_from"]:
                raise usage("追投预览时原素材已变化，请重新查数")
            inferred = inferred or _overall_inferred(result.data)
            argvs.append([self.node_bin, "bin/dy.mjs", "qianchuan", command, *args])
        if inferred and maturity == "ga":                          # 乘方计划的请求体按全域推断、没实抓：复用 plan maturity 降级，commit 现有逻辑照 beta 拦
            maturity = "beta"
        targets = [{"kind": kind, "plan_id": plan, "id": target, "cost": row["cost"], "orders": row["orders"],
                    "status": row["status"], **({"status_code": row["status_code"]} if action == "heat_stop" else {})}
                   for kind, plan, target, row in draft.get("targets", [])]
        fresh = bool(draft.get("fresh"))
        now = self.now()
        expires = now + timedelta(seconds=self.limits["approval"]["plan_ttl_sec"])
        plan = {
            "action": action, "maturity_key": draft["key"], "maturity": maturity,
            "requires_page_verify": maturity == "beta", "requires_fresh_read": fresh,
            "calls": draft["calls"], "targets": targets, "budget_delta_yuan": delta,
            "counters": draft.get("counters", {}), "aavid_tail": self.aavid_tail(),
            "created_at": now.isoformat(timespec="seconds"), "expires_at": expires.isoformat(timespec="seconds"),
            "expires_ts": expires.timestamp(), "requester": requester, "source": source,
        }
        plan["account_digest"] = self.account_digest()
        if main is not None:
            plan["live_plan_id"], plan["scene"] = main["id"], main["scene"]
            if action in OVERALL_ACTIONS and action != "heat_stop":
                plan["parameters"] = draft["lines"][1].removeprefix("参数：")
        if "videos_from" in draft:
            plan["videos_from"] = draft["videos_from"]
        if "budget_from" in draft:
            plan["budget_from"] = draft["budget_from"]
        if action in ("heat_edit", "boost_edit", "heating_edit"):
            plan["edit_from"] = self._edit_baseline(plan, draft["targets"][0][3])
        if requires_stop:
            plan["requires_stop"] = requires_stop
        if replaces:
            plan["replaces"] = replaces
        plan_id = self._save_new_plan(plan)
        step["plan_id"] = plan_id
        minutes = max(1, round(self.limits["approval"]["plan_ttl_sec"] / 60))
        shown = [c for c in checks if c["rule"] != "account_bound"]
        card = [f"【待审批 {plan_id}｜{TITLES[action]}】{self._scope(plan)}", *draft["lines"]]
        if requires_stop:
            card.append(f"须先核实 {requires_stop['plan_id']} 中的全部旧任务已关停，才能新建。")
        if replaces:
            card.append(f"关联旧单 {replaces}，须在微信重新确认")
        if shown:
            card.append("风控：" + "｜".join(_mark(c) for c in shown))
        if inferred:
            card.append("⚠️ 乘方计划的这个操作还没实抓验证，按试用处理" + ("" if self.limits["runtime"]["allow_beta_execute"] else "，不会执行"))
        locked = maturity == "beta" and not self.limits["runtime"]["allow_beta_execute"]
        if locked:
            card.append(f"仅预览，试用操作未开放执行。回复「拒绝 {plan_id}」取消（{minutes}分钟有效）")
        else:
            if maturity == "beta":
                card.append("⚠️ beta 命令：执行后请到千川页面核对一眼")
            card.append(f"回复「确认 {plan_id}」执行，回复「拒绝 {plan_id}」取消（{minutes}分钟有效，语音无效）")
        (self.plans_dir / f"{plan_id}.card.txt").write_text("\n".join(card), encoding="utf-8")   # （参谋出的单：worker 从这里取卡）
        baseline = {"cost": targets[0]["cost"], "orders": targets[0]["orders"]} if targets else {}
        if action == "heat_stop" and source == "sentinel" and targets:
            row = draft["targets"][0][-1]
            baseline["running"] = (is_running_task(row) and row.get("running") is not False
                                   if row.get("status") else None)
        return {"ok": True, "plan_id": plan_id, "digest": plan["digest"], "action": action,
                "live_plan_id": plan.get("live_plan_id"), "scene": plan.get("scene"), "videos": draft.get("videos"), "maturity": maturity,
                "requires_page_verify": plan["requires_page_verify"], "requires_fresh_read": fresh,
                "expires_at": plan["expires_at"], "expires_ts": plan["expires_ts"], "baseline_metrics": baseline, "budget_delta_yuan": delta,
                "checks": checks, "dy_argv_preview": argvs[0] if len(argvs) == 1 else argvs,
                "preview_only": locked, "card_text": "\n".join(card)}

    def account_digest(self) -> str:
        account = self.limits["account"]
        return self.plan_digest({k: account[k] for k in ("expect_aavid", "expect_shop_id")})

    @staticmethod
    def _scope(plan: dict) -> str:
        return f"｜{SCENES[plan['scene']]}·大计划 {plan['live_plan_id']}" if plan.get("scene") else ""

    @staticmethod
    def plan_digest(plan: dict) -> str:
        """计划里除 ``digest`` 外全部内容的指纹：落盘后改一个字，``commit`` 都对不上。"""
        body = {k: v for k, v in plan.items() if k != "digest"}
        text = json.dumps(body, ensure_ascii=False, sort_keys=True, separators=(",", ":"))
        return "sha256:" + hashlib.sha256(text.encode("utf-8")).hexdigest()

    def _save_new_plan(self, plan: dict) -> str:
        """先写完临时文件，再以不覆盖同号卡的方式原子发布。"""
        numbers = [int(m.group(1)) for f in self.plans_dir.iterdir() if (m := re.fullmatch(r"Q(\d+)\.json", f.name))]
        number = max(numbers, default=0) + 1
        while True:
            plan["plan_id"] = f"Q{number}"
            plan["digest"] = self.plan_digest(plan)
            fd, tmp = tempfile.mkstemp(dir=self.plans_dir, suffix=".tmp")
            try:
                with os.fdopen(fd, "w", encoding="utf-8") as f:
                    json.dump(plan, f, ensure_ascii=False, indent=1)
                    f.flush()
                    os.fsync(f.fileno())
                try:
                    os.link(tmp, self.plans_dir / f"Q{number}.json")
                except FileExistsError:
                    number += 1
                    continue
                return plan["plan_id"]
            finally:
                # 发布结果以创建链接或替换文件为准，临时文件占用不能覆盖原结果。
                try:
                    os.unlink(tmp)
                except OSError as exc:
                    logging.getLogger(__name__).warning("清理临时文件失败（%s）", type(exc).__name__)

    # ---- commit -------------------------------------------------------------------------------------------------

    def commit(self, plan_id: str, digest: str, approved_by: str, force_close: bool = False, *,
               handled_tasks=None) -> dict:
        if not re.fullmatch(r"Q\d+", plan_id or ""):
            raise usage("--plan-id 应为 Q 加数字")
        self._replay_guard(plan_id, digest)
        try:
            plan = json.loads((self.plans_dir / f"{plan_id}.json").read_text(encoding="utf-8"))
        except (OSError, ValueError):
            raise usage(f"没有 {plan_id} 这张计划")
        # 1. 指纹、有效期
        if plan.get("plan_id") != plan_id or plan.get("digest") != digest or self.plan_digest(plan) != digest:
            raise usage(f"{plan_id} 的指纹对不上（计划被改过，或审批的不是这一张）")
        if self.now().timestamp() > plan["expires_ts"]:
            raise usage(f"{plan_id} 已过期，请重新出单")
        # 2. 审批人、写主机、成熟度
        if approved_by != self.limits["approval"]["approver_wxid"]:
            raise EngineError(EXIT_LIMIT_REJECTED, "不是审批人，不执行", violations=["approver"])
        self.require_writer_host()
        self.require_not_paused()
        maturity = self.maturity(plan["maturity_key"])
        if maturity == "ga" and plan["maturity"] == "beta":
            maturity = "beta"
        if maturity == "disabled" or (maturity == "beta" and not self.limits["runtime"]["allow_beta_execute"]):
            raise EngineError(EXIT_LIMIT_REJECTED, f"{plan['maturity_key']} 是 {maturity}，未放开执行",
                              violations=["action_disabled" if maturity == "disabled" else "beta_locked"])
        if (plan.get("account_digest") != self.account_digest()
                or (not plan["action"].startswith("heating_")
                    and (not plan.get("live_plan_id") or plan.get("scene") not in SCENES))):
            raise usage("旧卡缺少场景或账号已变化，请重新出单")
        if force_close and not (plan["requires_fresh_read"] and self._fresh_aborted(plan)):
            raise usage("强关只用于刚被关前重读拦截的单")
        # 旧卡也可能重叠。整卡审批不能擅自改写部分目标，同批出现交叉时整张后卡停下。
        if handled_tasks is not None:
            keys = []
            if not isinstance(plan.get("targets"), list):
                raise usage("审批目标缺失，请重新出单", "risk")
            for target in plan["targets"]:
                if not isinstance(target, dict) or not target.get("kind"):
                    raise usage("审批目标格式错误，请重新出单", "risk")
                if target["kind"] == "heat_task":
                    if (target.get("plan_id") != plan.get("live_plan_id") or not target.get("plan_id")
                            or not isinstance(target.get("id"), str) or not target["id"].isdigit()):
                        raise usage("追投目标或所属计划不符，请重新出单", "risk")
                    keys.append((plan["account_digest"], plan["scene"], target["plan_id"], target["id"]))
            for key in keys:
                if key in handled_tasks:
                    raise usage(f"与本轮 {handled_tasks[key]} 的追投目标重复，本卡未执行，请核对剩余目标", "risk")
            handled_tasks.update(dict.fromkeys(keys, plan_id))
        # 3. 串行写锁
        with self._write_lock(plan_id), self.preview_turn():
            return self._commit_locked(plan, approved_by, force_close)

    @contextmanager
    def _write_lock(self, plan_id):
        oscompat = _load_oscompat()
        handle = oscompat.open_lock(self.lock_path)
        try:
            with span("write_lock", plan_id=plan_id):
                deadline = self.clock() + self.lock_timeout
                while not oscompat.try_lock(handle):
                    if self.clock() >= deadline:
                        raise EngineError(EXIT_LOCK_TIMEOUT, "有另一条写操作在途，请稍后重试")
                    self.sleep(0.2)
            try:
                yield
            finally:
                oscompat.unlock(handle)
        finally:
            handle.close()

    def _all_heat(self, plan, date):
        pid = plan["live_plan_id"]
        args = ["--id", pid, "--status", "all-including-deleted", "--date", date, "--page-size", "100"]
        result = self.qc("heat-tasks", args)
        if result.code or not isinstance(result.data, dict):
            raise cli_failure(result, "read")
        data = result.data
        parent = data.get("plan")
        filters = data.get("filters")
        status = filters.get("status") if isinstance(filters, dict) else None
        if (not isinstance(parent, dict) or not isinstance(status, dict) or data.get("planId") != pid or parent.get("id") != pid or parent.get("scene") != plan["scene"]
                or data.get("day") != date or status.get("code") != 30 or not isinstance(data.get("rows"), list)):
            raise usage("未核实计划、场景、日期或含删除的查询范围", "target")
        rows = self._listing(data, "heat-tasks", args, True)
        self._observe("heat-tasks", data, args)
        if len({r["id"] for r in rows}) != len(data["rows"]) or any(
                not re.fullmatch(r"[0-9]{1,32}", r["id"]) for r in rows):
            raise usage("任务列表缺少唯一编号", "parse")
        return rows

    def _original(self, entry, *, allow_other_account=False):
        pid = entry["plan_id"]
        if not re.fullmatch(r"Q[0-9]+", pid):
            raise usage("审批单号不正确")
        try:
            plan = json.loads((self.plans_dir / f"{pid}.json").read_text(encoding="utf-8"))
        except (OSError, ValueError):
            raise usage(f"原单 {pid} 无法读取，请核实", "target")
        if (not isinstance(plan, dict) or plan.get("plan_id") != pid or plan.get("action") != entry["action"]
                or (not allow_other_account and plan.get("account_digest") != self.account_digest())
                or plan.get("digest") != entry["digest"] or self.plan_digest(plan) != entry["digest"]):
            raise usage("原单指纹或账号不一致，无法核实", "target")
        return plan

    def _check_rebuild(self, plan):
        """在写锁内以关停单指纹和逐项回执为准，单独确认、重启或重新审批也不能绕过。"""
        required = plan.get("requires_stop")
        if not required:
            return
        pid = required["plan_id"]
        stop = self.ledger_latest().get(pid, {})
        results = stop.get("results") or []
        if (stop.get("state") != "verified_success" or stop.get("action") != "heat_stop"
                or stop.get("digest") != required["digest"]
                or stop.get("live_plan_id") != plan["live_plan_id"] or stop.get("scene") != plan["scene"]
                or not results or [r.get("task_id") for r in results] != required["tasks"]
                or any(r.get("command") != "heat-stop" or r.get("outcome") != "VERIFIED"
                       or not r.get("ended_verified") for r in results)):
            raise usage(f"未核实 {pid} 全部关停成功，禁止重建", "risk")

    def _check_duplicate(self, plan):
        """未知结果不因改名或重新发一遍建单指令绕过。不同档位不互相拦截。"""
        def signature(p):
            args = _command_params(p)
            args.pop("--name", None)
            if "--videos" in args:
                args["--videos"] = sorted(args["--videos"].split(","))
            return args
        latest = self.ledger_latest()
        replaced = {row["replaces"] for row in latest.values() if row.get("replaces")}
        for pid, entry in latest.items():
            if entry["action"] != plan["action"] or entry.get("live_plan_id") != plan.get("live_plan_id"):
                continue
            pending = entry["state"] in ("claimed", "uncertain")
            retry = (entry["action"] == "heat_start" and entry["state"] == "failed"
                     and entry.get("reviewed_from") in ("claimed", "uncertain") and entry.get("day") == self.day()
                     and pid not in replaced and pid != plan.get("replaces") and self._not_created(entry))
            if not (pending or retry):
                continue
            original = self._original(entry, allow_other_account=True)
            # 旧加热单缺少账户标识，只对同一档位保守拦截，不能拖累其他档位。
            if (original.get("account_digest") not in (None, self.account_digest())
                    or signature(plan) != signature(original)):
                continue
            if pending:
                hint = f"请先发「复核 {pid}」" if entry["action"] == "heat_start" else "请先到千川核实，不能重复创建"
                raise usage(f"同档 {pid} 结果待复核，{hint}", "risk")
            raise usage(f"同档 {pid} 已确认未创建，请发「重新审批 {pid}」关联原单并核对迟到结果", "risk")

    @staticmethod
    def _not_created(entry):
        results = entry.get("results") or []
        if len(results) != 1:
            return False
        r = results[0]
        if r.get("command") != "heat-start" or r.get("created_id") or r.get("task_id") or r.get("conflict"):
            return False
        if type(r.get("platform_writes")) is not int:
            return False
        if r["platform_writes"] == 0:
            return r.get("outcome") in ("REFUSED", "FAILED", None)
        return r["platform_writes"] == 1 and r.get("outcome") == "FAILED" and bool(r.get("refusal_code"))

    @staticmethod
    def _creation_window(entry, now):
        """按北京自然日查创建窗口。秒级时间允许前后 2 秒误差，保留原有回执后 120 秒上限。"""
        started, ended = _parse_iso_ts(entry.get("claimed_at")), _parse_iso_ts(entry.get("at"))
        if started is None or started < 2 or ended is None or not started <= ended <= now + 2:
            raise usage("无法核实创建时间范围", "target")
        lower, upper = started - 2, min(now + 2, ended + 120)
        first = datetime.fromtimestamp(lower, BEIJING).date()
        last = datetime.fromtimestamp(min(upper, now), BEIJING).date()
        if (last - first).days not in (0, 1):
            raise usage("创建时间范围异常", "target")
        return lower, upper, sorted({first.isoformat(), last.isoformat()})

    @staticmethod
    def _match_creation(plan, entry, rows, now):
        args = _command_params(plan)
        lower, upper, _ = Engine._creation_window(entry, now)
        before = entry.get("before_ids")
        if not isinstance(before, list) or not all(isinstance(tid, str) and re.fullmatch(r"[0-9]{1,32}", tid) for tid in before):
            return None, "缺少写前基线"
        known = set(before)
        if len(entry.get("results") or []) > 1:
            return None, "同一审批存在多份创建回执"
        detail = (entry.get("results") or [{}])[0]
        if detail.get("created_id") and detail.get("task_id") and detail["created_id"] != detail["task_id"]:
            return None, "创建回包与复读得到的任务编号不一致"
        if detail.get("conflict"):
            return None, "创建回执中的写入证据冲突"
        wanted = detail.get("created_id") or detail.get("task_id")
        candidates = {r["id"] for r in rows if r["id"] not in known and
                      (r["id"] == wanted if wanted else r["name"] == args["--name"])}
        if not candidates:
            return None, None  # 列表完整但没有候选，不单独作为未创建的证据
        if len(candidates) != 1:
            return None, "有多条同名新任务"

        def matches(value, key):
            return value is not None and math.isclose(value, float(args[key]), rel_tol=0, abs_tol=EPS)

        # 同个任务可能连续两日都有统计。允许每日消耗等变化，每份创建证据都必须吻合。
        tid = candidates.pop()
        found = [r for r in rows if r["id"] == tid]
        for row in found:
            if (row["created_ts"] is None or not lower <= row["created_ts"] <= upper
                    or row["created_ts"] != found[0]["created_ts"]
                    or row["name"] != args["--name"] or row["mode"] != args["--mode"]
                    or row["material"] != args["--material"] or not matches(row["budget"], "--budget")
                    or sorted(row["video_ids"]) != sorted(args.get("--videos", "").split(",") if "--videos" in args else [])):
                return None, "名称、素材、预算或创建时间未对齐"
            if args["--mode"] == "nobid":
                if not matches(_task_duration_hours(row), "--duration"):
                    return None, "时长未对齐"
            elif row["goal"] != args["--goal"] or any(not matches(row[k], "--"+k) for k in ("bid", "roi") if "--"+k in args):
                return None, "控本目标或出价未对齐"
        return tid, ""

    def _session_path(self, row):
        # 复核可能跨越业务日。按原账本记录时间归档，reviewed_at 只表示核实时间。
        original = row.get("day")
        if isinstance(original, str) and re.fullmatch(r"[0-9]{4}-[0-9]{2}-[0-9]{2}", original):
            try:
                datetime.strptime(original, "%Y-%m-%d")
            except ValueError:
                pass
            else:
                return self.sessions_dir / f"{original}.jsonl"
        epoch = _parse_iso_ts(row.get("at"))
        if epoch is None:
            raise usage("账本缺少原始业务时间，无法确定归档日期", "risk")
        day = self._business_day(datetime.fromtimestamp(epoch, BEIJING))
        return self.sessions_dir / f"{day}.jsonl"

    def _resolve(self, entry, state, task_id=""):
        """补偿行沿用原始业务时间和金额，按 Q 取最后一行，只计算一次。"""
        at = self.now().isoformat(timespec="seconds")
        pid = entry["plan_id"]
        receipt = (f"✅ {pid} 已核实创建，千川任务 {task_id}，未重复写入" if task_id else
                   f"{pid} 已确认未创建，该笔预算不再占用。需要时发「重新审批 {pid}」申请新卡")
        if state == "failed" and entry.get("results"):
            receipt += "。" + entry["results"][0].get("summary", "已核实无写入")
        row = dict(entry, state=state, reviewed_from=entry["state"], reviewed_at=at,
                   verified_task_id=task_id, receipt=receipt)
        path = self._session_path(row)
        self._append(self.ledger_path, row)
        self._append(path, row)
        return row

    def review_creation(self, pid):
        with self._write_lock(pid), span("review", plan_id=pid, write_started=False) as stats:
            entry = self.ledger_latest().get(pid)
            if not entry or entry["action"] != "heat_start":
                raise usage("该编号没有新建追投执行记录，请核对原审批单")
            plan = self._original(entry)
            if entry["state"] == "verified_success" or entry.get("reviewed_at"):
                return entry
            if self._not_created(entry) and entry["results"][0]["platform_writes"] == 0:
                stats.update(status="not_created")
                return self._resolve(entry, "failed")
            at = self.now()
            scope = f"大计划 {plan['live_plan_id']} 全部追投（含删除）"
            try:
                _, _, dates = self._creation_window(entry, at.timestamp())
                scope = "、".join(dates) + " " + scope
                rows = [row for date in dates for row in self._all_heat(plan, date)]
                scope += f"共 {len({r['id'] for r in rows})} 条"
                task_id, why = self._match_creation(plan, entry, rows, at.timestamp())
                if task_id:
                    stats.update(status="verified_success", target_id=task_id)
                    return self._resolve(entry, "verified_success", task_id)
                if why is None and self._not_created(entry):
                    stats.update(status="not_created")
                    return self._resolve(entry, "failed")
            except EngineError as exc:
                stats.update(ok=False, category=exc.extra.get("category", "unknown"), exit_code=exc.code)
                why = exc.extra.get("summary", "列表未读全")
            why = why or "暂未查到新增任务"
            stats.update(status="uncertain", summary=why)
            cause = (entry.get("results") or [{}])[0].get("summary", "执行中断，原因未知")
            receipt = (f"⚠️ {pid} 结果不确定，待复核。{cause}。{at:%H:%M:%S} 查 {scope}，{why}。"
                       f"保留预算占用，请核对千川任务号和创建时间，可再发「复核 {pid}」。不会自动补投")
            return dict(entry, state="uncertain", receipt=receipt)

    def reapprove(self, pid, store):
        """只生成关联预览，不能把旧确认传给新单。"""
        with self.preview_turn():
            entry = self.ledger_latest().get(pid)
            if not entry or entry["action"] != "heat_start" or entry["state"] != "failed" or not self._not_created(entry):
                raise usage(f"{pid} 缺少未创建的明确证据，不能重新审批，请先复核", "risk")
            plan = self._original(entry)
            if not entry.get("reviewed_at") or not isinstance(entry.get("before_ids"), list) or not entry.get("claimed_at"):
                raise usage(f"{pid} 未完成复核或缺少写前记录，不能重新审批", "risk")
            group = f"retry-{pid}"
            prior = store.group_items(group)
            if prior and (prior[-1]["status"] != "pending" or prior[-1]["expires_ts"] >= self.now().timestamp()):
                return prior[-1]
            args = _command_params(plan)
            params = {k[2:]: v for k, v in args.items() if k not in ("--id", "--videos")}
            params.update(plan_id=plan["live_plan_id"], scene=plan["scene"])
            if "--videos" in args:
                params["videos"] = args["--videos"].split(",")
            with span("prepare", action="heat_start", related=pid, write_started=False) as step:
                main, draft, maturity, delta, checks = self._build_draft("heat_start", params, step, replaces=pid)
                command, argv = draft["calls"][0]
                preview = self.qc(command, argv)
                # 网络预览不占用写锁。持锁后确认复核结论和关联单均未变化，再落盘。
                with self._write_lock(pid):
                    if self.ledger_latest().get(pid) != entry or plan["account_digest"] != self.account_digest():
                        raise usage(f"{pid} 原单或账号已变化，请重新核对", "risk")
                    latest = store.group_items(group)
                    if latest != prior:
                        raise usage(f"{pid} 关联审批已变化，请查待确认列表", "risk")
                    # 预览期间其他审批组也可能出现同档在途单，旧单本身未必会变。
                    self._check_duplicate({"action": "heat_start", "calls": draft["calls"],
                                           "live_plan_id": plan["live_plan_id"], "replaces": pid})
                    # 预览期间其他组可能已占用本场额度，以锁内读数更新审批卡。
                    budget = self.check_session(delta)
                    if not budget["passed"]:
                        raise EngineError(EXIT_LIMIT_REJECTED, "被硬风控拦截：" + budget["detail"],
                                          violations=[budget["rule"]], checks=[budget])
                    checks = [budget if c["rule"] == budget["rule"] else c for c in checks]
                    new = self._finish_prepare("heat_start", "", "fast", step, pid,
                                               main, draft, maturity, delta, checks, preview=preview,
                                               requires_stop=plan.get("requires_stop"))
                    store.register(new, group_id=group)
                    return store.get(new["plan_id"])

    def _late_check(self, plan, rows):
        pid = plan["replaces"]
        entry = self.ledger_latest().get(pid)
        if not entry or entry["state"] != "failed" or not self._not_created(entry):
            raise usage(f"{pid} 的结果已经变化，禁止补投", "risk")
        old = self._original(entry)
        if _command_params(old) != _command_params(plan) or not isinstance(entry.get("before_ids"), list):
            raise usage("原任务参数或写前基线无法核实，未执行", "risk")
        at = self.now()
        _, _, dates = self._creation_window(entry, at.timestamp())
        today = at.astimezone(BEIJING).date().isoformat()
        # 取写前基线的请求本身也可能跨零点，此时不能假定它读的是新一天。
        if dates != [today]:
            rows = [row for date in dates for row in self._all_heat(old, date)]
        task_id, why = self._match_creation(old, entry, rows, at.timestamp())
        if task_id:
            self._resolve(entry, "verified_success", task_id)
            raise usage(f"{pid} 已核实创建，任务 {task_id}，新卡未执行", "risk", resolved=pid)
        if why is not None:
            raise usage(f"{pid} {why}，禁止重复投放", "risk")

    def require_not_paused(self) -> None:
        """哨兵（sentinel.py）撞上验证码 / 掉登录 / 账号不对时写下的暂停标记还没到期：不执行。读不懂的标记也按暂停算。"""
        try:
            code, until = read_write_pause(self.pause_path)
        except FileNotFoundError:
            return
        except (OSError, ValueError):
            raise EngineError(EXIT_ERROR_OR_UNCERTAIN, f"写暂停标记读不懂，不执行；确认千川正常后删掉 {self.pause_path}")
        if self.now().timestamp() < until:
            name = EXIT_NAMES.get(code, str(code))
            raise EngineError(code,
                              f"哨兵发现千川异常（{name}），写操作暂停到 "
                              f"{datetime.fromtimestamp(until, BEIJING).strftime('%H:%M')}，没有执行；处理好后重新出单")

    def _replay_guard(self, plan_id: str, digest: str) -> None:
        """风控 7：账本里有这个 ``plan_id`` 或 ``digest`` 就不再执行，原样报上次的结果。"""
        for row in reversed(self.ledger_rows()):
            if row["plan_id"] == plan_id or row["digest"] == digest:
                state = "uncertain" if row["state"] == "claimed" else row["state"]
                raise EngineError(EXIT_ALREADY_COMMITTED, f"{row['plan_id']} 已执行过（{state}），不重放",
                                  plan_id=row["plan_id"], state=state, receipt=row.get("receipt", ""))

    def _fresh_abort_path(self, plan_id: str) -> Path:
        return self.plans_dir / f"{plan_id}.fresh-aborted"

    def _fresh_aborted(self, plan: dict) -> bool:
        try:
            marker = json.loads(self._fresh_abort_path(plan["plan_id"]).read_text(encoding="utf-8"))
        except (OSError, ValueError):
            return False
        if not isinstance(marker, dict) or marker.get("digest") != plan["digest"]:
            return False
        at = _parse_iso_ts(marker.get("at"))
        created = _parse_iso_ts(plan["created_at"])
        now = self.now().timestamp()
        return (marker.get("abort_reason") in ABORT_REASONS and at is not None and created is not None
                and created <= at <= now <= plan["expires_ts"]
                and now - at <= self.limits["approval"]["plan_ttl_sec"])

    def _commit_locked(self, plan: dict, approved_by: str, force_close: bool) -> dict:
        plan_id, digest = plan["plan_id"], plan["digest"]
        self._replay_guard(plan_id, digest)                                    # 4. 持锁后再查一次账本
        self._check_rebuild(plan)
        checks = []                                                            # 出单后别的单可能已执行：计数类重算
        if self.now().timestamp() > plan["expires_ts"]:
            raise usage(f"{plan_id} 已过期，请重新出单")
        if plan.get("account_digest") != self.account_digest():
            raise usage("账号已变化，请重新出单")
        if force_close and not self._fresh_aborted(plan):
            raise usage("强关只用于刚被关前重读拦截的单")
        key = _BUDGET_KEYS.get(plan["maturity_key"])
        params = _command_params(plan)
        if key and "--budget" in params:
            checks.append(self.check_single(key, float(params["--budget"])))
        if plan["budget_delta_yuan"] > 0:
            checks.append(self.check_session(plan["budget_delta_yuan"]))
        counters = ({"heating_bid_plan": params["--id"]} if self._changes_heating_bid(plan["action"], params)
                    else plan["counters"])
        checks.extend(self._recheck_terms(plan, params))
        failed = [c for c in checks if not c["passed"]]
        if failed:
            raise EngineError(EXIT_LIMIT_REJECTED, "被硬风控拦截：" + "；".join(c["detail"] for c in failed),
                              violations=[c["rule"] for c in failed], checks=checks)
        fresh = self.limits["fresh_read"]
        if plan["requires_fresh_read"] and fresh["enabled"] and not force_close:    # 5 / 风控 6. 关前重读
            read_at = self.clock()
            max_age = fresh["max_age_sec"]
            abort = self._fresh_check(plan) if fresh["abort_on_new_orders"] else None
            elapsed = round(self.clock() - read_at, 3)
            if abort is None and elapsed > max_age:
                abort = {"abort_reason": "read_too_slow", "elapsed_sec": elapsed, "max_age_sec": max_age,
                         "detail": f"关前重读耗时 {elapsed:.2f}s，超过上限 {max_age}s"}
            if abort is not None:
                self._fresh_abort_path(plan_id).write_text(
                    json.dumps({"at": self.now().isoformat(timespec="seconds"), "digest": digest, **abort}, ensure_ascii=False),
                    encoding="utf-8")
                messages = {
                    "new_orders": f"刚新出单已拦截：{abort['detail']}。强关请发「强关 {plan_id}」",
                    "read_too_slow": f"关前重读超时已拦截：{abort['detail']}。确认无误请发「强关 {plan_id}」",
                    "status_changed": f"任务状态已变化，本次操作拦截：{abort['detail']}。确认无误请发「强关 {plan_id}」",
                    "read_failed": f"关前重读失败已拦截：{abort['detail']}。确认无误请发「强关 {plan_id}」",
                }
                raise EngineError(EXIT_FRESH_READ_ABORTED, messages[abort["abort_reason"]],
                                  plan_id=plan_id, reasons=[abort["detail"]], **abort)
        base = {"plan_id": plan_id, "digest": digest, "action": plan["action"], "day": self.day(),
                "budget_delta_yuan": plan["budget_delta_yuan"], "counters": counters, "approved_by": approved_by,
                "force_close": force_close, "account_digest": plan["account_digest"]}
        if plan.get("scene"):
            base.update(live_plan_id=plan["live_plan_id"], scene=plan["scene"])
        if plan["action"] in CREATE_ACTIONS:
            self._check_duplicate(plan)
        if plan["action"] == "heat_start":
            if plan.get("replaces"):
                base["replaces"] = plan["replaces"]
            with span("baseline", plan_id=plan_id):
                rows = self._all_heat(plan, self.now().date().isoformat())
                base["before_ids"] = [r["id"] for r in rows]
                if plan.get("replaces"):
                    self._late_check(plan, rows)
                if any(row["name"] == params["--name"] for row in rows):
                    raise usage("写入前发现同名任务，已停止新建，请核对原任务", "risk")
        if self.now().timestamp() > plan["expires_ts"]:
            raise usage(f"{plan_id} 已过期，请重新出单")
        self.require_not_paused()
        base["claimed_at"] = self.now().isoformat(timespec="seconds")
        self._append(self.ledger_path, {**base, "state": "claimed", "at": self.now().isoformat(timespec="seconds")})  # 6
        with span("execute", plan_id=plan_id) as event:
            state, code, results = self._execute(plan, check_stop=(
                plan["action"] == "heat_stop" and fresh["enabled"] and fresh["abort_on_new_orders"] and not force_close))
            write_started = any(r.get("platform_writes") != 0 for r in results)
            event.update(status=state, exit_code=code, ok=state == "verified_success",
                         write_started=write_started, category=results[-1].get("category", ""),
                         target_id=results[-1].get("task_id", ""))
        if state == "verified_success" and all(r["outcome"] == "NO_CHANGE" for r in results):
            base.update(budget_delta_yuan=0.0, counters={})
        receipt = self._receipt(plan, state, results)
        row = {**base, "state": state, "exit_code": code, "results": results, "receipt": receipt,
               "at": self.now().isoformat(timespec="seconds")}
        self._append(self.ledger_path, row)                                    # 8
        self._append(self._session_path(row), row)
        if code != EXIT_OK:
            raise EngineError(code, receipt, plan_id=plan_id, state=state, results=results, receipt=receipt,
                              category=results[-1].get("category", "unknown"), write_started=write_started,
                              summary=results[-1].get("summary", "执行中断，请先核对千川"))
        return {"ok": True, "plan_id": plan_id, "state": state, "results": results, "receipt": receipt,
                "requires_page_verify": plan["requires_page_verify"]}

    @staticmethod
    def _edit_baseline(plan, row):
        """只绑定本次实际编辑的字段，预算和素材另行比较。追投时长可由起止时间计算。"""
        args = _command_params(plan)
        fields = {}
        if plan["action"] == "heat_edit":
            fields.update(mode=row["mode"], goal=row["goal"])
        for field in ("bid", "roi"):
            if "--" + field in args:
                fields[field] = row[field]
        if "--duration" in args:
            fields["duration_hours"] = _task_duration_hours(row)
        return fields

    @staticmethod
    def _changes_heating_bid(action, params):
        return action == "heating_bid" or (action == "heating_edit" and "--bid" in params)

    @staticmethod
    def _same_term(before, now):
        if type(before) in (int, float) and type(now) in (int, float):
            return abs(before - now) <= EPS
        return type(before) is type(now) and before == now

    def _recheck_terms(self, plan, params):
        """持写锁按现在的限制和目标值复核。发生漂移必须重新审批，不改写旧卡。"""
        action, pid = plan["action"], plan["plan_id"]
        main = None if action.startswith("heating_") else self.live_plan(plan["live_plan_id"], plan["scene"])
        checks = []
        budget = float(params["--budget"]) if "--budget" in params else None
        if action in ("boost_start", "boost_edit") and budget is not None and main["budget"] is not None:
            checks.append(_check("boost_le_plan_budget", budget <= main["budget"] + EPS,
                                 f"起量 ¥{fmt(budget)} ≤ 大计划日预算 ¥{fmt(main['budget'])}"))
        if action == "heat_start" and "--bid" in params:
            checks.append(self.check_ratio(budget, float(params["--bid"])))
        if action == "heating_create" and "--bid" in params:
            cap = self.limits["heating_guards"]["max_bid_yuan"]
            checks.append(_check("heating_max_bid", float(params["--bid"]) <= cap + EPS,
                                 f"加热出价上限 ¥{fmt(cap)}"))
        if self._changes_heating_bid(action, params):
            bid = float(params["--bid" if action == "heating_edit" else "--to"])
            checks.extend(self.check_heating_bid(params["--id"], bid))

        if action in ("heat_edit", "boost_edit", "heating_edit", "heat_bid", "heating_bid",
                      "plan_roi", "search_boost_edit_roi"):
            target = plan["targets"][0]
            current = (main if action == "plan_roi" else
                       self.read_target(target["kind"], target["plan_id"], target["id"], plan.get("scene")))
            if action in ("heat_edit", "boost_edit", "heating_edit"):
                if "edit_from" not in plan:
                    raise usage(f"{pid} 旧卡缺少编辑前的基准，请重新出单")
                if "videos_from" in plan and current["active_materials"] != plan["videos_from"]:
                    raise usage(f"{pid} 原素材已变化或无法核实，没有执行，请重新出单")
                if "budget_from" in plan and not self._same_term(plan["budget_from"], current["budget"]):
                    before, now = plan["budget_from"], current["budget"]
                    shown = lambda v: "?" if v is None else f"¥{fmt(v)}"  # noqa: E731
                    raise usage(f"{pid} 出单时预算 {shown(before)}，现在是 {shown(now)}，已经变了，没有执行；请重新出单")
                baseline, old = self._edit_baseline(plan, current), plan["edit_from"]
                if (not isinstance(old, dict) or baseline.keys() != old.keys()
                        or any(not self._same_term(old[k], value) for k, value in baseline.items())):
                    raise usage(f"{pid} 编辑对象的原值已变化，未执行，请重新出单")
            else:
                field = "roi" if action in ("plan_roi", "search_boost_edit_roi") else "bid"
                if current[field] is None or abs(current[field] - float(params["--from"])) > EPS:
                    raise usage(f"{pid} 原值已变化或无法核实，未执行，请重新出单")
                if action == "plan_roi":
                    checks.extend(self.check_roi(current["roi"], float(params["--to"])))
            if action in ("heat_bid", "heat_edit") and current["mode"] == "custom" and current["goal"] != "net-roi":
                bid = params.get("--bid", params.get("--to", current["bid"]))
                amount = current["budget"] if budget is None else budget
                if bid is not None and amount is not None:
                    checks.append(self.check_ratio(amount, float(bid)))
                elif "--bid" in params or "--to" in params or budget is not None:
                    raise usage(f"{pid} 无法核实预算与出价，请重新查数")
        return checks

    def _fresh_check(self, plan: dict) -> Optional[dict]:
        """同一计划一次定向重读全部目标（永远直连千川），返回第一个命中的结构化拦截原因，全部通过返回 ``None``。

        优先级：新出单（``new_orders``）> 状态变化（``status_changed``）> 读不到成交数（``read_failed``）。
        重读耗时由调用方用同一把 ``clock`` 计时，单独归 ``read_too_slow``，绝不混进新出单。
        """
        unreadable = changed = None
        groups = {}
        for target in plan["targets"]:
            if target["kind"] == "heat_task":
                groups.setdefault(target["plan_id"], []).append(target["id"])
        try:
            heat = {pid: self._heat_targets(pid, ids, plan.get("scene")) for pid, ids in groups.items()}
        except EngineError as exc:
            if exc.code in URGENT_EXITS:
                raise
            return {"abort_reason": "read_failed", "detail": exc.extra.get("summary", "无法核实任务列表")}
        for target in plan["targets"]:
            try:
                row = (heat[target["plan_id"]][target["id"]] if target["kind"] == "heat_task"
                       else self.read_target(target["kind"], target["plan_id"], target["id"], plan.get("scene")))
            except EngineError as exc:
                if exc.code in URGENT_EXITS:
                    raise
                unreadable = unreadable or {"abort_reason": "read_failed", "target_id": target["id"],
                                            "detail": exc.extra.get("summary", "无法核实任务")}
                continue
            before, now = target["orders"], row["orders"]
            if before is None or now is None:
                if unreadable is None:
                    unreadable = {"abort_reason": "read_failed", "target_id": target["id"],
                                  "detail": f"{target['id']} 读不到成交数（基线 {before}，现读 {now}）"}
            elif plan["action"] == "heat_stop" and (
                    type(target.get("status_code")) is not int or target["status_code"] < 0
                    or min(now, before) < 0 or int(now) != now or int(before) != before):
                unreadable = unreadable or {"abort_reason": "read_failed", "target_id": target["id"],
                                            "detail": "追投缺少有效的状态码或订单基线，请重新出卡"}
            elif now > before:
                return {"abort_reason": "new_orders", "target_id": target["id"],
                        "baseline_orders": before, "current_orders": now,
                        "detail": f"{target['id']} 成交 {fmt(before)} → {fmt(now)} 单"}
            elif (not row["status"] or row["status"] != target["status"]
                  or (plan["action"] == "heat_stop" and row.get("status_code") != target["status_code"])):
                changed = changed or {"abort_reason": "status_changed", "target_id": target["id"],
                                      "current_status": row["status"] or "未知",
                                      "detail": f"{target['id']} 状态已变为 {row['status_text'] or row['status'] or '未知'}"}
        return changed or unreadable

    @staticmethod
    def _matches_no_change(command, args, data):
        """执行模式下一次只发一个目标。创建命令与带原任务约束的起量关停不返回无需变更。"""
        if command.endswith(("-start", "-create")) or (command == "boost-stop" and "--from" in args):
            return False
        if data.get("executed") is not True or ("command" in data and data["command"] != command):
            return False
        # CLI 以 --task 为目标时按任务核对，起量暂停的 --from 只是约束，目标仍是 --id。
        params = dict(zip(args[::2], args[1::2]))
        target = params.get("--task", params.get("--id"))
        items = data.get("items")
        if not target or not isinstance(items, list) or len(items) != 1:
            return False
        item = items[0]
        if (not isinstance(item, dict) or item.get("outcome") != "NO_CHANGE_NEEDED"
                or item.get("targetId") != target):
            return False
        if command == "boost-edit":
            # 同时编辑预算、时长也只返回一个总目标，另有各步的独立写入次数。
            steps = data.get("steps")
            return isinstance(steps, dict) and bool(steps) and all(
                isinstance(step, dict) and step.get("outcome") == "NO_CHANGE_NEEDED"
                and type(step.get("platformWrites")) is int and step["platformWrites"] == 0
                for step in steps.values())
        return True

    def _execute(self, plan: dict, *, check_stop=False) -> tuple:
        """本文件唯一带 ``--execute`` 的地方。逐条串行，第一条不是「已核实成功」就停，绝不重试。"""
        results, state, code = [], "verified_success", EXIT_OK
        targets = {t["id"]: t for t in plan["targets"]}
        for command, args in plan["calls"]:
            # 批量预检只挡住批次开始前的变化。每次关停还要让 CLI 就地校验最新成交和状态。
            if command == "heat-stop" and results:
                reason, note, blocked_code = None, "", EXIT_ERROR_OR_UNCERTAIN
                if self.now().timestamp() > plan["expires_ts"]:
                    reason, note = "expired", "审批已过期"
                else:
                    try:
                        self.require_not_paused()
                    except EngineError as exc:
                        reason, note, blocked_code = "paused", "系统已暂停写入", exc.code
                if reason:
                    tid = args[args.index("--task") + 1]
                    results.append({"command": command, "task_id": tid, "abort_reason": reason, "category": "risk",
                                    "platform_writes": 0, "outcome": "FAILED", "exit_code": blocked_code,
                                    "summary": f"{note}，任务 {tid} 未关停"})
                    return "uncertain", blocked_code, results
            if check_stop:
                target = targets[args[args.index("--task") + 1]]
                args = [*args, "--expect-orders", str(int(target["orders"])),
                        "--expect-status", str(target["status_code"]), "--expect-scene", plan["scene"],
                        "--max-read-age-sec", str(self.limits["fresh_read"]["max_age_sec"])]
            try:
                result = self.qc(command, args, execute=True)
            except KeyboardInterrupt:
                results.append({"command": command, "outcome": "INTERRUPTED"})
                state, code = "uncertain", EXIT_INTERRUPTED
                break
            overall = result.data.get("overall") if isinstance(result.data, dict) else None
            if overall not in (None, "VERIFIED", "NO_CHANGE", "FAILED", "REFUSED", "PARTIAL", "UNCERTAIN", "ACCEPTED_UNVERIFIED"):
                overall = "UNKNOWN"
            detail = {"command": command, "exit_code": result.code, "outcome": overall}
            data = result.data if isinstance(result.data, dict) else {}
            if type(data.get("platformWrites")) is int:
                detail["platform_writes"] = data["platformWrites"]
            readback = data.get("readBack")
            if isinstance(readback, dict) and isinstance(readback.get("task"), dict):
                self._observe("readback", {"task": readback["task"], "planId": plan.get("live_plan_id"),
                                           "command": command}, args)
            if isinstance(readback, dict) and re.fullmatch(r"[0-9]{1,32}", str(readback.get("createdId"))):
                detail["created_id"] = str(readback["createdId"])
            if command in ("heat-start", "boost-start", "search-boost-start") and re.fullmatch(r"[0-9]{1,32}", str(data.get("taskId"))):
                detail["task_id"] = str(result.data["taskId"])
            elif command in ("boost-stop", "boost-pause"):
                detail["task_id"] = args[args.index("--from") + 1]
            elif "--task" in args:
                detail["task_id"] = args[args.index("--task") + 1]
            guard = data.get("guard")
            if (check_stop and isinstance(guard, dict) and overall == "FAILED" and detail.get("platform_writes") == 0
                    and str(guard.get("target_id")) == detail["task_id"] and guard.get("abort_reason") in ABORT_REASONS):
                reason = guard["abort_reason"]
                note = {"new_orders": "新增成交", "status_changed": "状态已变化",
                        "read_failed": "读数不完整", "read_too_slow": "读取超时"}[reason]
                detail.update(category="risk", abort_reason=reason, summary=f"任务 {detail['task_id']} 写前{note}，未关停")
                results.append(detail)
                state, code = ("uncertain" if len(results) > 1 else "failed"), EXIT_ERROR_OR_UNCERTAIN
                break
            if command == "heat-stop" and overall == "VERIFIED":
                task = readback.get("task") if isinstance(readback, dict) else None
                parent = data.get("plan")
                detail["ended_verified"] = (
                    isinstance(task, dict) and str(task.get("id")) == detail["task_id"]
                    and isinstance(task.get("status"), dict) and task["status"].get("group") == "ended"
                    and isinstance(parent, dict) and str(parent.get("id")) == plan["live_plan_id"]
                    and parent.get("scene") == plan["scene"] and not data.get("anomalies")
                    and data.get("executed") is True and detail.get("platform_writes") == 1)
                if result.code == 0 and not detail["ended_verified"]:
                    detail.update(outcome="UNCERTAIN", summary="关停回读未能核实目标与结束状态")
                    results.append(detail)
                    state, code = "uncertain", EXIT_ERROR_OR_UNCERTAIN
                    break
            if command == "boost-edit" and isinstance(result.data, dict):
                steps = result.data.get("steps")
                if isinstance(steps, dict):
                    detail["verified_fields"] = [label for key, label in (("budget", "预算"), ("duration", "时长"))
                                                 if isinstance(steps.get(key), dict)
                                                 and steps[key].get("outcome") == "VERIFIED_SUCCESS"]
            results.append(detail)
            # executed 表示运行模式。只有明确零写入且没有冲突证据时，才可释放预算和次数。
            stop, summary, items = data.get("stop", {}), data.get("summary", {}), data.get("items", [])
            zero_writes = (detail.get("platform_writes") == 0 and not data.get("anomalies")
                           and not detail.get("verified_fields") and not detail.get("created_id")
                           and not (command.endswith("-start") and detail.get("task_id"))
                           and isinstance(stop, dict) and not stop.get("writeSent")
                           and isinstance(summary, dict) and not summary.get("wroteToPlatform")
                           and ("overall" not in summary or summary["overall"] == overall)
                           and isinstance(items, list))
            if overall == "NO_CHANGE":
                if result.code == 0 and zero_writes and self._matches_no_change(command, args, data):
                    continue
                detail.update(outcome="UNCERTAIN", conflict=True, category="command",
                              summary="无需变更回执不完整或与本次操作不一致，请先复核")
                code = result.code if result.code in (*URGENT_EXITS, EXIT_INTERRUPTED) else EXIT_ERROR_OR_UNCERTAIN
                return "uncertain", code, results
            if result.code == 0 and overall == "VERIFIED":
                if command != "heat-start":
                    continue
                task = detail.get("task_id")
                parent = data.get("plan")
                back = data.get("readBack")
                # 平台未直接返回新编号时，CLI 可以通过名称和写前基线找回唯一新任务。
                if (data.get("executed") is True
                        and detail.get("platform_writes") == 1 and task and int(task) > 0
                        and not data.get("anomalies") and isinstance(parent, dict)
                        and str(parent.get("id")) == plan["live_plan_id"] and parent.get("scene") == plan["scene"]
                        and isinstance(back, dict) and back.get("problems") == []
                        and (str(back.get("createdId")) == task or ("createdId" not in back and back.get("lookup") == "name"))
                        and isinstance(back.get("task"), dict) and str(back["task"].get("id")) == task):
                    continue
                detail.update(outcome="UNCERTAIN", category="command", summary="追投创建回执不完整或不一致，请先复核")
                return "uncertain", EXIT_ERROR_OR_UNCERTAIN, results
            if command == "heat-start":
                parent = data.get("plan")
                refusal = _refusal_code(data)
                if (refusal and str(items[0].get("targetId")) == plan["live_plan_id"]
                        and isinstance(parent, dict) and parent.get("id") == plan["live_plan_id"]
                        and parent.get("scene") == plan["scene"]):
                    detail["refusal_code"] = refusal
                if detail.get("platform_writes") == 0 and (
                        not zero_writes or not isinstance(parent, dict) or parent.get("id") != plan["live_plan_id"]
                        or parent.get("scene") != plan["scene"]
                        or any(not isinstance(it, dict) or it.get("outcome") not in ("FAILED", "STATE_CONFLICT")
                               or str(it.get("targetId")) != plan["live_plan_id"] for it in items)):
                    detail["conflict"] = True
            issue = cli_failure(result, "execute")
            detail.update(category=issue.extra["category"], summary=issue.extra["summary"])
            nothing_sent = zero_writes and not detail.get("conflict") and overall in ("REFUSED", "FAILED")
            state = "failed" if nothing_sent and len(results) == 1 else "uncertain"
            code = result.code if result.code in (*URGENT_EXITS, EXIT_INTERRUPTED) else EXIT_ERROR_OR_UNCERTAIN
            break
        return state, code, results

    def _receipt(self, plan: dict, state: str, results: list) -> str:
        title, plan_id = TITLES[plan["action"]] + self._scope(plan), plan["plan_id"]
        task_ids = [r["task_id"] for r in results if r.get("task_id")]
        if task_ids and not results[-1].get("abort_reason"):
            title += "｜任务 " + "、".join(task_ids)
        if plan.get("parameters"):
            title += "｜" + plan["parameters"]
        done = sum(1 for r in results if r.get("outcome") in ("VERIFIED", "NO_CHANGE"))
        if state == "verified_success":
            text = f"✅ {plan_id}｜{title} 已执行并核实（{done}/{len(plan['calls'])}）"
            unchanged = sum(r["outcome"] == "NO_CHANGE" for r in results)
            if unchanged == done:
                return f"✅ {plan_id}｜{title} 已是目标状态，无需变更"
            if unchanged:
                text += f"（其中 {unchanged} 项无需变更）"
            if plan["requires_page_verify"]:
                text += "\n⚠️ 本命令属 beta 首次/观察期写命令，请到千川页面核对一眼"
            return text
        if results and results[-1].get("abort_reason"):
            verified = "、".join(r["task_id"] for r in results[:-1])
            remaining = "、".join(args[args.index("--task") + 1] for _, args in plan["calls"][len(results):])
            completed = f"（{verified}）" if verified else ""
            skipped = f"。后续任务未执行（{remaining}）" if remaining else ""
            return (f"⚠️ {plan_id}｜{title} 已核实 {done}/{len(plan['calls'])}{completed}。"
                    f"{results[-1]['summary']}{skipped}。请重新查数，只为剩余任务出卡")
        if state == "failed":
            return f"❌ {plan_id}｜{title} 明确失败，没有写入。{results[-1]['summary']}"
        if results and results[-1].get("verified_fields"):
            fields = "、".join(results[-1]["verified_fields"])
            return f"⚠️ {plan_id}｜{title} 仅{fields}已核实，其余结果不确定。不要重发，请先到千川页面核对实际状态"
        return (f"⚠️ {plan_id}｜{title} 结果不确定（已核实 {done}/{len(plan['calls'])}）。"
                f"{results[-1].get('summary', '执行中断')}。不要重发，请先到千川页面核对实际状态")

    # ---- snapshot / doctor / ledger -----------------------------------------------------------------------------

    def _snapshot_source(self, fresh: bool, plan_id: str, scene: str) -> tuple:
        """快照和素材共用计划选择。只指定场景时，先查在投计划是否唯一，不能凭一份缓存代选。"""
        if fresh:
            return "live", self.live_plan(plan_id, scene, fresh=True)
        expected = self._chosen_plan_id(plan_id, scene)
        main = self.live_plan(scene=scene) if scene and not expected else None
        if main:
            expected = main["id"]

        def matches(plan, cached_scene=None):
            return (bool(plan.get("id")) and (not expected or expected == plan["id"])
                    and (not scene or scene == plan.get("scene", cached_scene))
                    and (not main or plan.get("status") == main["status"]))

        cached = self._read_cache()
        now = self.now()
        ts = now.timestamp()
        ttl = self.limits["runtime"]["snapshot_cache_ttl_sec"]
        dash = _load_dashboard_snapshot(self.dashboard_snapshot_path, self.dashboard_max_age_sec, now_ts=ts,
                                        plan_id=expected, account=self.limits["account"])
        if dash is not None:
            sampled = datetime.fromtimestamp(dash["sampled_at"], BEIJING)
            if (not matches(dash["plan"]) or sampled.date() != now.date()
                    or self._business_day(sampled) != self._business_day(now)):
                dash = None

        def usable(sample):
            try:
                return (sample is not None and sample.get("account") == self.account_digest()
                        and sample.get("business_day") == self._business_day(now)
                        and sample.get("date") == now.date().isoformat() and type(sample["at"]) in (float, int)
                        and not sample["data"].get("problems") and sample["data"].get("complete") is True
                        and matches(sample["data"]["plan"], sample.get("scene")))
            except (KeyError, TypeError, AttributeError):
                return False

        # 看板文件可能被旧快照替换。按同一计划比较两个来源，不能回退到更早的读数。
        if dash:
            prior = self._read_cache(dashboard=True)
            if (usable(prior) and prior["data"]["plan"]["id"] == dash["plan"]["id"]
                    and prior["at"] > dash["sampled_at"]):
                dash = None
                if not usable(cached) or cached["at"] < prior["at"]:
                    cached = None
        if usable(cached):
            if dash and cached["data"]["plan"]["id"] == dash["plan"]["id"] and cached["at"] > dash["sampled_at"]:
                dash = None
            if not dash and 0 <= ts - cached["at"] <= ttl:
                return "engine", cached["data"]
        if dash:
            self._observe("dashboard", dash, [])
            return "dashboard", dash
        return "live", main or self.live_plan(plan_id, scene)

    @staticmethod
    def _video_args(main: dict) -> list:
        video_args = ["--id", main["id"]]
        if main["scene"] == "overall":
            # 乘方默认列缺基础消耗、展示、观看与成交单，使用看板已验证的素材指标。
            video_args += ["--metrics", "stat_cost_for_roi2,basic_stat_cost_for_roi2_v2,live_show_count_for_roi2_v2,"
                           "live_watch_count_for_roi2_v2,total_pay_order_count_for_roi2,total_order_settle_amount_for_roi2_1h,"
                           "total_pay_order_gmv_include_coupon_for_roi2,live_cvr_rate_for_roi2_v2,"
                           "total_prepay_and_pay_order_roi2,total_prepay_and_pay_settle_roi2_1h"]
        return video_args

    def videos(self, fresh: bool = False, plan_id: str = None, scene: str = None) -> list:
        """素材专查。只读现成快照或素材表，不改整场快照、任务编号和下次增量的基线。"""
        return self.video_snapshot(fresh, plan_id, scene)["videos"]

    @staticmethod
    def _snapshot_scope(main):
        return {k: main.get(k) for k in ("scene", "anchor_id", "room_id", "room_status")}

    def video_snapshot(self, fresh: bool = False, plan_id: str = None, scene: str = None) -> dict:
        """参谋只需按图挑素材时，带回同一份数据对应的大计划，供出卡再次核对。"""
        source, data = self._snapshot_source(fresh, plan_id, scene)
        if source == "engine":
            if isinstance(data.get("videos"), list) and not any("plan-live-videos" in p for p in data.get("problems", [])):
                return {"plan": data["plan"], "scope": data.get("scope"), "videos": data["videos"], "snapshot_at": data.get("snapshot_at"),
                        "from_cache": True, "cache_source": source}
            source, data = "live", self.live_plan(plan_id, scene)
        if source == "dashboard":
            main, rows = data["plan"], data["extra"]["videos"]
        else:
            main = data
            rows = self.read("plan-live-videos", self._video_args(main), complete=True, scene=main["scene"], fresh=fresh)
        return {"plan": {k: main.get(k) for k in ("id", "scene", "status", "name")}, "scope": self._snapshot_scope(main),
                "videos": self._videos_view(rows), "from_cache": source == "dashboard", "cache_source": source,
                "snapshot_at": (datetime.fromtimestamp(data["sampled_at"], BEIJING) if source == "dashboard"
                                else self.now()).isoformat(timespec="seconds")}

    def snapshot(self, fresh: bool = False, plan_id: str = None, png: str = None, scene: str = None, *,
                 closing: bool = False) -> dict:
        """三表快照。普通查询选取同场最新的有效缓存，无可用样本时直连千川。

        硬规则：``--fresh``、``prepare`` 预览基线与 ``commit`` 关前重读永远直连千川，绝不使用看板缓存。
        """
        picture = self._png_target(png) if png else None
        if fresh or closing:
            data = self._collect_snapshot(True, plan_id, scene, closing)
        else:
            # 仅合并同一引擎同时到达的普通查询。锁内不等网络，也不跨账号、日期、场景复用。
            key = (self.account_digest(), self.day(), self.now().date(), scene, self._chosen_plan_id(plan_id, scene))
            with self._lock:
                pending = self._snapshots.get(key)
                if pending is None:
                    self._snapshots[key] = future = Future()
            if pending is not None:
                data = deepcopy(pending.result())
            else:
                try:
                    data = self._collect_snapshot(False, plan_id, scene, False)
                    future.set_result(deepcopy(data))
                except BaseException as exc:
                    future.set_exception(exc)
                    raise
                finally:
                    with self._lock:
                        del self._snapshots[key]
        return self._with_png(data, picture)

    def _collect_snapshot(self, fresh, plan_id, scene, closing):
        sampled_at = self.now()
        source, data = self._snapshot_source(fresh, plan_id, scene)
        if source == "engine":
            return {**data, "from_cache": True, "cache_source": source}
        if source == "dashboard":
            problems = [] if data.get("materials_complete", True) else ["部分追投素材缺失，无法完整归因"]
            return self._assemble_snapshot(data["plan"], data["heat"], data["extra"], problems,
                                           from_cache=True, cache_source=source,
                                           sampled_at=datetime.fromtimestamp(data["sampled_at"], BEIJING))
        main = data
        plan_id = main["id"]
        all_states = ["--status", "all-including-deleted"] if closing else []
        videos = self._video_args(main)
        if closing:
            videos += ["--video-type", "all", "--status", "ok,disabled,deleted", "--page-size", "100"]
            if "--metrics" in videos:
                videos[videos.index("--metrics")+1] += ",total_order_settle_count_for_roi2_1h,total_refund_order_gmv_for_roi2_1h_rate"
        queries = [("heat", "heat-tasks", ["--id", plan_id, "--date", sampled_at.date().isoformat(), *all_states]),
                   ("videos", "plan-live-videos", videos),
                   ("boost_tasks", "boost-tasks", ["--id", plan_id, "--max-pages", "50"]),
                   ("search_boost_tasks", "search-boost-tasks", ["--id", plan_id, *all_states]),
                   ("heating_plans", "heating-list", all_states)]
        # 乘方放量详情页没有调控页签，独立的直播加热仍按账户查询。
        if main["scene"] == "overall" and main["mode"] == "nobid":
            queries = [q for q in queries if q[0] in ("videos", "heating_plans")]
        # 只把相互独立的只读命令分到工作线程。归档、结果判定和编号仍由发起线程依次处理。
        with ThreadPoolExecutor(max_workers=len(queries)) as pool:
            pending = [(key, cmd, args, pool.submit(copy_context().run, self.qc, cmd, args))
                       for key, cmd, args in queries]
        problems, extra = [], {}
        for key, cmd, args, job in pending:
            error = job.exception()
            if isinstance(error, EngineError) and error.code in URGENT_EXITS:
                raise error
            if error is None and job.result().code in URGENT_EXITS:
                raise cli_failure(job.result(), "read", cmd)
        if sampled_at.date() != self.now().date() or self._business_day(sampled_at) != self.day():
            raise usage("查询跨越日期或场次边界，请重新查数", "target")
        for key, cmd, args, job in pending:
            try:
                result = job.result()
                rows = self._read_result(cmd, args, result, main["scene"], True,
                                         self._read_key(cmd, args, main["scene"]), report=True)
                if cmd == "heat-tasks" and (result.data.get("materialsComplete") is False
                                            or any(r.get("materials_complete") is False for r in rows)):
                    problems.append("部分追投素材缺失，无法完整归因")
            except EngineError as e:
                if e.code in URGENT_EXITS or key == "heat":
                    raise
                rows = None
                problems.append(e.message if e.message.startswith(cmd) else f"{cmd}：{e.message}")
                self._observe(cmd, {"complete": False, "rows": []}, args)
            extra[key] = rows
        return self._assemble_snapshot(main, extra.pop("heat", []), extra, problems, from_cache=False,
                                       cache_source=None, sampled_at=sampled_at)

    def _previous_snapshot(self, plan_id: str, main=None, sampled_at=None, *, dashboard=False) -> Optional[dict]:
        """持久化快照里的上一份同计划、同场次数据（用于算较上轮增量）。"""
        cached = self._read_cache(dashboard=dashboard)
        try:
            prev = cached["data"] if cached is not None else None
            if (not isinstance(prev, dict) or prev.get("complete") is not True or prev.get("problems")
                    or prev["plan"]["id"] != plan_id or cached.get("account") != self.account_digest()):
                return None
            at = sampled_at or self.now()
            if (self._business_day(datetime.fromisoformat(prev["snapshot_at"])) != self._business_day(at)
                    or cached["at"] >= at.timestamp()):
                return None
            scope = prev.get("scope") or {}
            if main and any(scope.get(k) != main.get(k) for k in ("room_id", "anchor_id", "scene")):
                return None
            return prev
        except (KeyError, TypeError, ValueError):
            return None

    @staticmethod
    def _delta(current: Optional[float], previous: Optional[float]) -> Optional[float]:
        if current is None or previous is None:
            return None
        return round(current - previous, 2)

    def _assemble_snapshot(self, main: dict, heat: list, extra: dict, problems: list, *,
                           from_cache: bool, cache_source: Optional[str], sampled_at: datetime) -> dict:
        plan_id = main["id"]
        now = sampled_at
        with self._lock:
            self.short_numbers([r["id"] for r in heat if not r["ended"]])
            numbers = self._index()["map"]
            prev = self._previous_snapshot(plan_id, main, sampled_at)
            if from_cache:
                # 普通看板沿用上一个可比较的样本；实时查询只能与直查比较。
                prior = self._previous_snapshot(plan_id, main, sampled_at, dashboard=True)
                if prior and (not prev or prior["snapshot_at"] > prev["snapshot_at"]):
                    prev = prior
        if main.get("orders") is None or main.get("cost") is None:
            problems.append("大计划成交或消耗未知")
        if any(t.get("orders") is None or t.get("cost") is None for t in heat):
            problems.append("部分追投成交或消耗未知")
        heat_tasks, alerts = [], []
        for row in heat:
            task_name = row["name"] or row["video_label"]
            group = heat_group_of(row)
            threshold = stop_loss_threshold(self.limits, task_name)
            task = {"short_no": numbers.get(row["id"]), "task_id": row["id"], "mode": row["mode"], "goal": row["goal"],
                    "group": group, "status": row["status_text"] or row["status"], "ended": row["ended"],
                    "video_label": row["video_label"] or row["name"], "video_id": row["video_id"],
                    "video_ids": row.get("video_ids"), "material_ids": row.get("material_ids"),
                    "gmv": row.get("gmv"), "created_ts": row.get("created_ts"),
                    "net_estimated": bool(row.get("net_estimated")),
                    "name": task_name, "material": row.get("material") or "",
                    "materials_complete": row.get("materials_complete", True),
                    "budget": row["budget"], "bid": row["bid"], "roi": row["roi"],
                    "duration_hours": _task_duration_hours(row),
                    "start_time": row.get("start_time"), "end_time_ts": row.get("end_time"),
                    "cost": row["cost"], "orders": row["orders"], "net_gmv": row.get("net_gmv"),
                    "remaining": (round(row["budget"] - row["cost"], 2) if row["budget"] is not None and row["cost"] is not None else None),
                    "net_roi": row["net_roi"], "ctr": row.get("ctr"),
                    "end_time": row.get("end_time_text") or row.get("end_time"),
                    "stop_loss_threshold": threshold}
            heat_tasks.append(task)
            if (row["mode"] == "nobid" and is_running_task(row) and row["orders"] == 0
                    and row["cost"] is not None and row["cost"] + EPS >= threshold):
                alerts.append({"rule": "nobid_spend_zero_orders", "severity": "warn", "target_type": "heat_task",
                               "short_no": task["short_no"], "task_id": row["id"], "group": group,
                               "threshold": threshold, "cost": row["cost"], "orders": 0,
                               "summary": f"#{task['short_no']} 已花 ¥{fmt(row['cost'])} · 0单｜{task['video_label']}"})
        alerted = {a["task_id"] for a in alerts}                   # 给人看的顺序：预警的、在投的（花得多的在前）、已结束的
        heat_tasks.sort(key=lambda t: (t["task_id"] not in alerted, t["ended"], -(t["cost"] or 0)))
        active = sum(1 for t in heat_tasks if is_running_task(t))

        basic = self._basic_view(main, now)
        videos = self._videos_view(extra["videos"]) if extra.get("videos") is not None else None
        nobid = main["scene"] == "overall" and main["mode"] == "nobid"
        if nobid:
            extra.update(boost_tasks=None, search_boost_tasks=None)
        boost_tasks = [r for r in (extra.get("boost_tasks") or [])]
        boost_summary = self._sum_rows(boost_tasks)
        boost_summary["running"] = sum(1 for r in boost_tasks if not r["ended"])
        if extra.get("boost_tasks") is None:
            boost_summary.update(count=None, running=None)
        heat_groups = self._heat_groups_view(heat_tasks, extra.get("search_boost_tasks") or [], alerted)
        if extra.get("search_boost_tasks") is None:
            heat_groups["搜索"].update(count=None, running=None, inactive_summary=None)
        if nobid:
            for group in heat_groups.values():
                group.update(count=None, running=None, inactive_summary=None)
        deltas = self._deltas_view(prev, main, basic, heat_groups, boost_summary)
        shown = lambda value: "—" if value is None else fmt(value)                                  # noqa: E731
        data = {
            "ok": True, "complete": not problems, "snapshot_at": now.isoformat(timespec="seconds"), "from_cache": from_cache,
            "scope": self._snapshot_scope(main),
            "plan": {"id": main["id"], "name": main["name"], "status": main["status"],
                     "status_text": main["status_text"], "roi_goal": main["roi"],
                     "budget": main["budget"], "overall_cost": main["cost"], "overall_orders": main["orders"],
                     "overall_pay_roi": main["pay_roi"], "overall_net_roi": main["net_roi"],
                     "overall_gmv": main.get("gmv"), "basic": basic,
                     **({"scene": "overall", "mode": main["mode"], "marketing_roi": main["marketing_roi"],
                         "marketing_cost": main["marketing_cost"],
                         "marketing_settle_amount": main["marketing_settle_amount"]} if main["scene"] == "overall" else {})},
            "deltas": deltas, "heat_groups": heat_groups, "boost_summary": boost_summary,
            "heat_tasks": heat_tasks, **{**extra, "videos": videos}, "alerts": alerts, "problems": problems,
            "summary_text": (f"{now.strftime('%H:%M')} 直播快报｜消耗 ¥{shown(main['cost'])} / "
                             f"{shown(main['orders'])}单 / 净ROI {shown(main['net_roi'])}｜"
                             f"{'综合营销ROI ' + shown(main['marketing_roi']) + '｜' if main['scene'] == 'overall' else ''}"
                             + ("乘方放量，追投和调速不适用" if nobid else
                                f"追投 在投 {active} / 总 {len(heat_tasks)}｜预警 {len(alerts)} 条")),
            "png_path": None,
        }
        if cache_source:
            data["cache_source"] = cache_source
        with self._lock:
            # 全域快照正文不带 scene，缓存命中时仍需核对真实场景。
            if problems:
                missing = [LIST_TITLES.get(p.split("：", 1)[0], p) for p in problems]
                data["summary_text"] += "｜数据不全（" + "、".join(missing) + "）"
            else:
                path = self.dashboard_cache_path if from_cache else self.cache_path
                cached = self._read_cache(dashboard=from_cache)
                if (not cached or cached.get("account") != self.account_digest()
                        or not isinstance(cached.get("at"), (int, float)) or cached["at"] <= now.timestamp()):
                    # 看板只用于算增量，不再存一份素材和任务明细。
                    baseline = data
                    if from_cache:
                        baseline = {k: data[k] for k in ("from_cache", "cache_source", "complete", "snapshot_at",
                                                         "scope", "plan", "boost_summary")}
                        baseline["heat_groups"] = {name: {"cost": group["cost"]} for name, group in heat_groups.items()}
                    _write_json_atomic(path, {"at": now.timestamp(), "scene": main.get("scene"),
                                             "account": self.account_digest(), "business_day": self._business_day(now),
                                             "date": now.date().isoformat(), "data": baseline})
        return data

    @staticmethod
    def _sum_rows(rows: list) -> dict:
        """合计一组行。任一行缺少该项时，合计保留未知。"""
        def total(key: str) -> Optional[float]:
            values = [r[key] for r in rows if r.get(key) is not None]
            return round(sum(values), 2) if values and len(values) == len(rows) else None
        cost, net_gmv = total("cost"), total("net_gmv")
        net_roi = round(net_gmv / cost, 2) if net_gmv is not None and cost else None
        return {"count": len(rows), "cost": cost, "orders": total("orders"), "net_roi": net_roi}

    @staticmethod
    def _basic_view(main: dict, now: datetime) -> dict:
        raw = main.get("basic") or {}
        cost, overall = raw.get("cost"), main.get("cost")
        share = round(cost / overall, 4) if cost is not None and overall else None
        return {"basic_cost": cost, "basic_orders": raw.get("orders"), "basic_gmv": raw.get("gmv"),
                "basic_net_roi": raw.get("net_roi"), "basic_pay_roi": raw.get("pay_roi"),
                "basic_cost_share": share}

    @staticmethod
    def _videos_view(rows: list) -> list:
        """表 2 · 大计划素材明细：按消耗降序（读不到消耗的排最后），CPM / CTR 有平台原值用原值，否则按展现换算。"""
        def metrics(row: dict) -> dict:
            cost, impressions, clicks = row.get("cost"), row.get("impressions"), row.get("clicks")
            cpm = row.get("cpm")
            if cpm is None and cost is not None and impressions:
                cpm = round(cost / impressions * 1000, 2)
            ctr = row.get("ctr")
            if ctr is None and clicks is not None and impressions:
                ctr = round(clicks / impressions * 100, 2)
            net_roi = row.get("net_roi")
            if net_roi is None and cost and row.get("net_gmv") is not None:
                net_roi = round(row["net_gmv"] / cost, 2)
            return {"material_id": row["id"], "title": row["name"], "upload_time": row.get("upload_time") or "",
                    "cost": cost,
                    "basic_cost": (row.get("basic") or {}).get("cost"), "impressions": impressions,
                    "cpm": cpm, "ctr": ctr, "orders": row.get("orders"), "net_roi": net_roi}
        enriched = [{**row, **metrics(row)} for row in rows]
        enriched.sort(key=lambda r: (r["cost"] is None, -(r["cost"] or 0)))
        return enriched

    def _heat_groups_view(self, heat_tasks: list, search_rows: list, alerted: set) -> dict:
        """表 3 · 五分组追投视图：在跑（调控中）逐条列，已暂停 / 已结束合并小计。"""
        buckets = {name: [] for name in HEAT_GROUPS}
        for task in heat_tasks:
            buckets.setdefault(task["group"], []).append(task)
        for row in search_rows:
            buckets["搜索"].append({
                "short_no": None, "task_id": row["id"], "mode": row["mode"], "goal": row["goal"],
                "group": "搜索", "status": row["status_text"] or row["status"], "ended": row["ended"],
                "video_label": row["name"], "name": row["name"], "video_id": "",
                "budget": row["budget"], "cost": row["cost"], "orders": row["orders"], "net_gmv": row.get("net_gmv"),
                "remaining": (round(row["budget"] - row["cost"], 2) if row["budget"] is not None and row["cost"] is not None else None),
                "net_roi": row["net_roi"], "ctr": row.get("ctr"), "end_time": row.get("end_time_text") or row.get("end_time"),
                "target_roi": row.get("roi"), "source": "search_boost",
            })
        groups = {}
        for name, items in buckets.items():
            running, inactive = [], []
            for item in items:
                if is_running_task(item):
                    number = item.get("short_no")
                    running.append({
                        "short_no": number, "short_id": f"#{number}" if number is not None else None,
                        "task_id": item["task_id"], "name": item["name"], "video_label": item.get("video_label") or "",
                        "video_id": item.get("video_id") or "", "mode": item["mode"], "goal": item.get("goal"),
                        "status": item["status"], "budget": item["budget"], "cost": item["cost"],
                        "remaining": item.get("remaining"), "ctr": item.get("ctr"), "end_time": item.get("end_time"),
                        "orders": item["orders"], "net_roi": item["net_roi"],
                        "target_roi": item.get("target_roi"),
                        "warning": str(item["task_id"]) in alerted,
                    })
                else:
                    inactive.append(item)
            summary = self._sum_rows(inactive)
            groups[name] = {"running": running, "inactive_summary": summary, **self._sum_rows(items)}
        return groups

    def _deltas_view(self, prev: Optional[dict], main: dict, basic: dict, groups: dict, boost: dict) -> dict:
        result = {"prev_snapshot_at": prev.get("snapshot_at") if prev else None,
                  "overall_cost_delta": None, "overall_orders_delta": None, "basic_cost_delta": None,
                  "group_cost_deltas": {name: None for name in (*groups, "一键起量")}}
        if prev is None:
            return result
        prev_plan = prev.get("plan") or {}
        result["overall_cost_delta"] = self._delta(main.get("cost"), prev_plan.get("overall_cost"))
        result["overall_orders_delta"] = self._delta(main.get("orders"), prev_plan.get("overall_orders"))
        result["basic_cost_delta"] = self._delta(basic.get("basic_cost"), (prev_plan.get("basic") or {}).get("basic_cost"))
        prev_groups = prev.get("heat_groups") or {}
        for name in groups:
            prev_cost = (prev_groups.get(name) or {}).get("cost")
            if prev_cost is None and prev_groups:
                # 上一份快照若只有 heat_tasks（如看板直出），按分组重新汇总再比
                prev_cost = self._sum_rows([t for t in prev.get("heat_tasks", []) if t.get("group") == name])["cost"]
            result["group_cost_deltas"][name] = self._delta(groups[name]["cost"], prev_cost)
        result["group_cost_deltas"]["一键起量"] = self._delta(boost["cost"], (prev.get("boost_summary") or {}).get("cost"))
        return result

    # ---- task-spec：重建参数只读提取 -----------------------------------------------------------------------------

    def rebuild_specs(self, ids, plan_id=None, scene=None):
        """关联出卡只使用同一次完整查询中的原任务，不拿缓存补齐缺失素材。"""
        main = self.live_plan(plan_id, scene)
        rows = self._heat_targets(main["id"], ids, main["scene"])
        return [self._rebuild_spec(main, tid, rows[tid]) for tid in ids]

    def inspect_task_for_rebuild(self, ref: Any, plan_id: Any = None, scene: str = None) -> dict:
        """按 ``#N`` 或任务 ID 提取重建原追投任务所需的参数；缺必填参数抛退出码 ``2``。全程只读，绝不带 ``--execute``。"""
        task_id = self.task_id(ref)
        main = self.live_plan(plan_id, scene)
        row = self._heat_targets(main["id"], [task_id], main["scene"])[task_id]
        return self._rebuild_spec(main, task_id, row)

    def _rebuild_spec(self, main, task_id, row):
        chosen_plan = main["id"]
        with self._lock:
            short_no = self._index()["map"].get(task_id)
        if row["mode"] == "nobid":
            spec_mode = "nobid"
        elif row["mode"] == "custom" and row["goal"] == "net-roi":
            spec_mode = "custom_net_roi"
        elif row["mode"] == "custom":
            spec_mode = "custom_deal"
        else:
            spec_mode = None
        duration = _task_duration_hours(row)
        name = row.get("name") or ""
        material = "live" if row.get("material") in ("live", "room") else "video"
        video_ids = [] if material == "live" else row.get("video_ids") or []
        video_id = video_ids[0] if video_ids else ""
        video_title = "直播间画面" if material == "live" else (row.get("video_label") or "")
        if video_id and not video_title:
            try:
                match = next((v for v in self.read("plan-live-videos", self._video_args(main), scene=main["scene"], complete=True) if v["id"] == video_id), None)
                video_title = match["name"] if match else ""
            except EngineError as e:
                if e.code in URGENT_EXITS:
                    raise
        spec = {
            "ok": True, "task_id": task_id, "short_no": short_no,
            "short_id": f"#{short_no}" if short_no is not None else str(task_id),
            "plan_id": chosen_plan, "scene": main["scene"], "name": name,
            "mode": spec_mode, "material": material, "budget_yuan": row.get("budget"), "duration_hours": duration,
            "target_roi": row.get("roi"), "bid_yuan": row.get("bid"),
            "video_id": video_id, "video_ids": video_ids, "video_title": video_title,
            "status": row.get("status_text") or row.get("status") or "",
        }
        missing = []
        if spec_mode is None:
            missing.append("追投模式（认不出放量 / 控成本）")
        if spec["budget_yuan"] is None:
            missing.append("预算 budget_yuan")
        if material == "video" and (not video_id or not all(video_ids) or len(set(video_ids)) != len(video_ids)):
            missing.append("素材视频 ID video_id")
        if spec_mode == "nobid" and duration is None:
            missing.append("时长 duration_hours（需平台给出 0.5h 步进的起止时间或时长）")
        if spec_mode == "custom_net_roi" and spec["target_roi"] is None:
            missing.append("目标 ROI target_roi")
        if spec_mode == "custom_deal" and spec["bid_yuan"] is None:
            missing.append("成交出价 bid_yuan")
        if missing:
            raise usage(f"任务 {task_id} 缺少重建必填参数：{'；'.join(missing)}，不猜参数，请补齐后再重建")
        return spec

    def _png_target(self, given: str) -> Path:
        """``--png``：``auto``（``reports/snap-年月日-时分秒.png``）或工作区 ``reports/`` 下的一个 .png，别处不写。"""
        reports = self.workspace / "reports"
        path = reports / f"snap-{self.now().strftime('%Y%m%d-%H%M%S')}-{secrets.token_hex(4)}.png" if given == "auto" else Path(given)
        if not path.is_absolute():
            path = self.workspace / path
        if path.suffix.lower() != ".png" or path.resolve().parent != reports.resolve():
            raise usage("--png 只能是 auto 或工作区 reports/ 下的 .png")
        return path

    def _with_png(self, data: dict, picture: Optional[Path]) -> dict:
        """画战报图；画不成（没 Pillow、没中文字体……）数据照给，原因记进 ``problems``。"""
        if picture is None:
            return data
        try:
            _load_render_card().render(data, picture)
        except Exception as e:
            self.log(f"render_card failed: {type(e).__name__}: {e}")
            return {**data, "problems": [*data.get("problems", []), f"战报图没画成：{e}"]}
        return {**data, "png_path": picture.as_posix()}

    def doctor(self) -> tuple:
        """``(报告, 退出码)``：只读；76 / 77 / 79 原样作为退出码。"""
        account = self.limits["account"]
        problems, code = [], EXIT_OK
        report = {"ok": False, "checked_at": self.now().isoformat(timespec="seconds"),
                  "cdp_endpoint": account["cdp_endpoint"], "tab_status": "unknown", "account_verified": False,
                  "aavid_tail": self.aavid_tail(), "writer_host_ok": self.writer_host_ok(), "live_plans_found": 0,
                  "problems": problems}
        if not report["writer_host_ok"]:
            problems.append("本机不是写主机（只能查数，不能出单 / 执行）")
        tabs = self._run_cli([self.node_bin, "bin/dy.mjs", "doctor", "--site", "qianchuan"], "doctor")
        sites = tabs.data.get("sites") if isinstance(tabs.data, dict) else None
        if tabs.code == 0 and isinstance(sites, list) and sites and isinstance(sites[0], dict):
            report["tab_status"] = str(sites[0].get("tab") or "unknown")
        if report["tab_status"] != "on-site":
            problems.append({"none": _MISSING_TAB,
                             "login-page": "千川停在登录页，请在专用浏览器登录后打开投放管理"}.get(
                                 report["tab_status"], "无法核实千川页签，请检查专用浏览器连接"))
            code = EXIT_LOGIN_EXPIRED if report["tab_status"] == "login-page" else EXIT_ERROR_OR_UNCERTAIN
        else:
            try:
                rows = self.read("uni-live-campaigns", PLAN_LIST_ARGS)       # 带 --expect-*：账号不对即 79
                report["account_verified"] = True
                report["live_plans_found"] = sum(1 for r in rows if r["status"] == LIVE_STATUS)
            except EngineError as e:
                problems.append(e.message)
                code = e.code
        report["ok"] = code == EXIT_OK and report["writer_host_ok"]
        return report, code

    def ledger(self) -> dict:
        rows = [{k: r.get(k) for k in ("plan_id", "action", "state", "budget_delta_yuan", "at", "receipt")}
                for r in self.counted_today()]
        used = sum(r["budget_delta_yuan"] or 0 for r in rows)
        confirmed = sum(r["budget_delta_yuan"] or 0 for r in rows if r["state"] == "verified_success")
        return {"ok": True, "day": self.day(), "session_added_budget_yuan": round(used, 2),
                "verified_yuan": round(confirmed, 2), "uncertain_yuan": round(used-confirmed, 2),
                "session_added_budget_cap_yuan": self.limits["budgets"]["session_added_budget_cap_yuan"],
                "roi_drops_today": self.roi_drops_today(), "rows": rows}


# --------------------------------------------------------------------------------------------------------------------
# 命令行

class _Parser(argparse.ArgumentParser):
    def error(self, message):
        raise usage(message)


def build_parser() -> argparse.ArgumentParser:
    parser = _Parser(prog="qc_engine.py", allow_abbrev=False, add_help=False)
    parser.add_argument("--workspace", default=os.environ.get("LIVE_OPS_WORKSPACE", ""))
    parser.add_argument("--limits", default="")
    sub = parser.add_subparsers(dest="command", parser_class=_Parser)
    sub.add_parser("doctor", allow_abbrev=False, add_help=False)
    sub.add_parser("ledger", allow_abbrev=False, add_help=False)
    snapshot = sub.add_parser("snapshot", allow_abbrev=False, add_help=False)
    snapshot.add_argument("--fresh", action="store_true")
    snapshot.add_argument("--png", default="")
    snapshot.add_argument("--plan-id", default=None)
    prepare = sub.add_parser("prepare", allow_abbrev=False, add_help=False)
    prepare.add_argument("--action", required=True)
    prepare.add_argument("--params", required=True)
    prepare.add_argument("--requester", default="")
    prepare.add_argument("--source", choices=SOURCES, default="fast")
    commit = sub.add_parser("commit", allow_abbrev=False, add_help=False)
    commit.add_argument("--plan-id", required=True)
    commit.add_argument("--digest", required=True)
    commit.add_argument("--approved-by", required=True)
    commit.add_argument("--force-close", action="store_true")
    task_spec = sub.add_parser("task-spec", allow_abbrev=False, add_help=False)
    task_spec.add_argument("--ref", required=True)
    task_spec.add_argument("--plan-id", default=None)
    return parser


def _params(text: str) -> dict:
    try:
        if text.startswith("@"):
            text = Path(text[1:]).read_text(encoding="utf-8")
        return json.loads(text)
    except (OSError, ValueError) as e:
        raise usage(f"--params 读不了（{type(e).__name__}）")


def run(argv: list, runner: Callable[[list], DyResult] = None, **engine_options: Any) -> tuple:
    """``(stdout 的 JSON 对象, 退出码)``。"""
    try:
        args = build_parser().parse_args(argv)
        if args.command not in SUBCOMMANDS:
            raise usage(f"子命令应为 {' / '.join(SUBCOMMANDS)}")
        if not args.workspace:
            raise usage("缺 --workspace（或环境变量 LIVE_OPS_WORKSPACE）")
        limits = load_limits(args.limits or Path(args.workspace) / "limits.json")
        if runner is None:
            dy_dir = os.environ.get("LIVE_OPS_DY_DIR") or str(Path.home() / "Douyin-engineering")
            node_bin = str(engine_options.get("node_bin") or os.environ.get("LIVE_OPS_NODE_BIN") or "node").strip() or "node"
            runner = node_runner(dy_dir, limits["account"]["cdp_endpoint"], node_bin=node_bin)
        engine = Engine(args.workspace, limits, runner, **engine_options)
        if args.command == "doctor":
            return engine.doctor()
        if args.command == "ledger":
            return engine.ledger(), EXIT_OK
        if args.command == "snapshot":
            return engine.snapshot(args.fresh, args.plan_id, args.png), EXIT_OK
        if args.command == "task-spec":
            return engine.inspect_task_for_rebuild(args.ref, args.plan_id), EXIT_OK
        if args.command == "prepare":
            return engine.prepare(args.action, _params(args.params), args.requester, args.source), EXIT_OK
        return engine.commit(args.plan_id, args.digest, args.approved_by, args.force_close), EXIT_OK
    except EngineError as e:
        return {"ok": False, "exit_code": e.code, "error": EXIT_NAMES.get(e.code, "ERROR"), "message": e.message,
                **e.extra}, e.code
    except KeyboardInterrupt:
        return {"ok": False, "exit_code": EXIT_INTERRUPTED, "error": "INTERRUPTED", "message": "被中断"}, EXIT_INTERRUPTED
    except Exception as e:                                   # 任何没料到的错都不算成功
        return {"ok": False, "exit_code": EXIT_ERROR_OR_UNCERTAIN, "error": "ERROR_OR_UNCERTAIN",
                "message": f"内部错误（{type(e).__name__}）：{e}"}, EXIT_ERROR_OR_UNCERTAIN


def main(argv: list = None) -> int:
    result, code = run(sys.argv[1:] if argv is None else argv)
    sys.stdout.write(json.dumps(result, ensure_ascii=False) + "\n")
    return code


if __name__ == "__main__":
    # Windows 管道默认可能使用系统代码页，独立命令也必须输出 UTF-8 JSON。
    sys.stdout.reconfigure(encoding="utf-8")
    sys.exit(main())
