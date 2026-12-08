#!/usr/bin/env python3
"""直播千川投放的确定性执行内核（设计：docs/live-ops-design.md 第二、三节）。

子命令 ``doctor`` / ``snapshot`` / ``prepare`` / ``commit`` / ``ledger``：stdout 只输出一个 UTF-8 JSON 对象，日志走 stderr 与
``<workspace>/logs/qc_engine.log``。``--execute`` 只在 ``commit`` 的 ``_execute`` 一处追加；7 道硬风控全部在本文件，
限额来自 ``limits.json``（启动即按内置 Schema 校验，不合法一律拒绝运行）。

平台读写经由 ``runner(argv) -> DyResult``：生产用 ``node_runner``（Douyin-engineering 的 ``node bin/dy.mjs``），
测试注入离线桩。只用标准库；文件锁复用 ``src/prm/oscompat.py``（按路径加载，不改它）；``snapshot --png`` 的战报图由同目录
``render_card.py`` 画（要 Pillow，画不成只记进 ``problems``，不影响数据）。
"""

from __future__ import annotations

import argparse
import hashlib
import importlib.util
import json
import os
import re
import socket
import subprocess
import sys
import time
from dataclasses import dataclass
from datetime import datetime, timedelta, timezone
from pathlib import Path
from typing import Any, Callable, Optional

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
SUBCOMMANDS = ("doctor", "snapshot", "prepare", "commit", "ledger")
SOURCES = ("fast", "ai", "sentinel")
MAX_STOP_TASKS = 10            # heat-stop 单次最多 10 个任务（平台约束）
NOBID_MIN_BUDGET = 100.0       # 放量追投最低总预算（平台约束）
BUDGET_STEP_MIN = 10.0         # 改预算至少变动 ¥10（平台约束）
EPS = 1e-9
LIVE_STATUS = "delivery-ok"    # 大计划在投（千川 deliveryTypeName "DeliveryOk"）
OFF_STATUS = "live-room-off"   # 直播间已下播（"LiveRoomOff"）
NET_ROI_ACTION = 576           # deepExternalAction：净成交 ROI


class EngineError(Exception):
    """一次运行的非零结局：``code`` 是进程退出码，``extra`` 并入 stdout 的 JSON。"""

    def __init__(self, code: int, message: str, **extra: Any):
        super().__init__(message)
        self.code = code
        self.message = message
        self.extra = extra


def usage(message: str) -> EngineError:
    return EngineError(EXIT_USAGE, message)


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
            "cdp_endpoint": {"type": "string", "pattern": r"^(http|ws)://127\.0\.0\.1:[0-9]{2,5}(/.*)?$"},
            "default_live_plan_id": {"type": "string", "pattern": r"^(|[0-9]{6,24})$"},
        }),
        "runtime": _obj(["writer_host", "allow_beta_execute", "snapshot_cache_ttl_sec", "write_lock_timeout_sec"], {
            "writer_host": {"type": "string", "minLength": 1},
            "allow_beta_execute": {"type": "boolean"},
            "snapshot_cache_ttl_sec": _num(5, 120, "integer"),
            "write_lock_timeout_sec": _num(5, 120, "integer"),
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
            "max_age_sec": _num(1, 15, "integer"),
            "abort_on_new_orders": {"type": "boolean"},
        }),
        "sentinel": _obj(
            ["pre_live_check_time", "report_interval_min", "poll_interval_sec", "nobid_stop_cost_yuan",
             "alert_cooldown_min"],
            {
                "pre_live_check_time": {"type": "string", "pattern": r"^[0-2][0-9]:[0-5][0-9]$"},
                "report_interval_min": _num(5, 60, "integer"),
                "poll_interval_sec": _num(30, 300, "integer"),
                "nobid_stop_cost_yuan": _num(10, 200),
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
        if "pattern" in schema and not re.search(schema["pattern"], value):
            problems.append(f"{at} 格式不对（应匹配 {schema['pattern']}）")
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


def node_runner(dy_dir: str, cdp_endpoint: str, timeout: float = 120.0) -> Callable[[list], DyResult]:
    """生产 runner：在 Douyin-engineering 目录下跑 ``argv``，CDP 端口钉死为 ``limits.account.cdp_endpoint``。"""
    def run(argv: list) -> DyResult:
        env = dict(os.environ, DY_CDP_ENDPOINT=cdp_endpoint)
        try:
            done = subprocess.run(argv, cwd=dy_dir, env=env, capture_output=True, timeout=timeout)
        except subprocess.TimeoutExpired:
            return DyResult(EXIT_ERROR_OR_UNCERTAIN, None, "timeout")
        except OSError as e:
            return DyResult(EXIT_ERROR_OR_UNCERTAIN, None, f"{type(e).__name__}: {e}")
        text = done.stdout.decode("utf-8", "replace").strip()
        try:
            data = json.loads(text) if text else None
        except ValueError:
            data = None
        return DyResult(done.returncode, data, done.stderr.decode("utf-8", "replace")[-2000:])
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
        value = value.get("value")
    if isinstance(value, bool) or value is None:
        return None
    if isinstance(value, (int, float)):
        return float(value)
    if isinstance(value, str) and re.fullmatch(r"-?\d+(\.\d+)?", value.strip()):
        return float(value.strip())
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


def norm_row(row: dict) -> dict:
    """千川读命令的一行 → 引擎只认的那几个字段（读不到的是 None，绝不猜）。"""
    mode_text = _word(row.get("mode")).casefold()
    goal = row.get("goal") if isinstance(row.get("goal"), dict) else {}
    goal_text = " ".join(str(v) for v in (_word(row.get("goal")), goal.get("deepExternalActionName"),
                                          goal.get("externalActionName")) if v).casefold()
    net_roi_goal = NET_ROI_ACTION in (goal.get("deepExternalAction"), goal.get("code"))
    materials = row.get("materials") if isinstance(row.get("materials"), list) else []
    first = materials[0] if materials and isinstance(materials[0], dict) else {}
    stats = row.get("stats") if isinstance(row.get("stats"), dict) else {}
    overall = next((o for o in (stats.get("overall"), row.get("overall")) if isinstance(o, dict)), {})   # 整体口径（含追投）

    def stat(name: str, exact: tuple, contains: tuple) -> Optional[float]:
        value = _number(overall.get(name))
        return value if value is not None else _pick(row, exact, contains)

    status, status_text, ended = _status(row.get("status"))
    return {
        "id": _first(row, ("id", "task_id", "materialId", "legoMid")),
        "name": _first(row, ("name", "title")),
        "status": status, "status_text": status_text, "ended": ended,
        "mode": "nobid" if ("nobid" in mode_text or "放量" in mode_text) else
                "custom" if ("custom" in mode_text or "控成本" in mode_text) else None,
        "goal": "net-roi" if (net_roi_goal or "净" in goal_text or "net" in goal_text) else
                "deal" if ("成交" in goal_text or "deal" in goal_text) else None,
        "budget": _yuan(row, "budget"),
        "bid": _yuan(row, "bid"),
        "roi": _pick(row, ("ecpRoi2Goal", "roi2Goal", "roiGoal", "roi_goal", "roi")),
        "cost": stat("costYuan", ("cost",), ("stat_cost",)),
        "orders": stat("payOrderCount", ("orders",), ("pay_order_count",)),
        "net_roi": stat("netRoi", ("net_roi",), ("settle_roi2", "net_roi")),
        "pay_roi": stat("payRoi", ("pay_roi",), ("pay_order_roi2",)),
        "video_label": str(first.get("name") or first.get("title") or row.get("video_label") or ""),
        "video_id": _first(first, ("id", "materialId", "legoMid")) or str(row.get("video_id") or ""),
    }


def _rows(data: Any) -> list:
    if isinstance(data, list):
        return [r for r in data if isinstance(r, dict)]
    if isinstance(data, dict):
        if isinstance(data.get("rows"), list):
            return [r for r in data["rows"] if isinstance(r, dict)]
        if isinstance(data.get("listings"), list):
            return [r for part in data["listings"] for r in _rows(part)]
    return []


def _ended(status: str) -> bool:
    low = status.casefold()
    return any(w in low for w in ("end", "done", "finish", "stop", "delete", "结束", "完成", "删除", "终止"))


def _check(rule: str, passed: bool, detail: str) -> dict:
    return {"rule": rule, "passed": bool(passed), "detail": detail}


def _mark(check: dict) -> str:
    return f"{check['detail']} {'✅' if check['passed'] else '❌'}"


# --------------------------------------------------------------------------------------------------------------------
# 引擎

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
    "boost_stop": "结束一键起量", "search_boost_start": "新建搜索抢首屏", "search_boost_edit_roi": "搜索抢首屏改 ROI",
    "search_boost_switch": "搜索抢首屏开关", "heating_create": "新建直播加热", "heating_switch": "直播加热开关",
    "heating_bid": "直播加热改出价", "heating_edit": "修改直播加热",
}


class Engine:
    def __init__(self, workspace, limits: dict, runner: Callable[[list], DyResult], *,
                 now: Callable[[], datetime] = None, hostname: Callable[[], str] = socket.gethostname,
                 clock: Callable[[], float] = time.monotonic, sleep: Callable[[float], None] = time.sleep):
        self.workspace = Path(workspace)
        self.limits = limits
        self.runner = runner
        self.now = now or (lambda: datetime.now(BEIJING))
        self.hostname = hostname
        self.clock = clock
        self.sleep = sleep
        self.lock_timeout = float(limits["runtime"]["write_lock_timeout_sec"])
        self.plans_dir = self.workspace / "plans"
        self.sessions_dir = self.workspace / "sessions"
        self.ledger_path = self.workspace / "qc_ledger.jsonl"
        self.lock_path = self.workspace / ".locks" / "qc_write.lock"
        self.cache_path = self.workspace / "cache" / "snapshot.json"
        self.pause_path = self.workspace / ".locks" / "write_pause.json"
        for folder in (self.plans_dir, self.sessions_dir, self.lock_path.parent, self.cache_path.parent,
                       self.workspace / "logs", self.workspace / "reports"):
            folder.mkdir(parents=True, exist_ok=True)

    # ---- 基础 ---------------------------------------------------------------------------------------------------

    def log(self, text: str) -> None:
        line = f"{self.now().isoformat(timespec='seconds')} {text}"
        print(line, file=sys.stderr)
        try:
            with open(self.workspace / "logs" / "qc_engine.log", "a", encoding="utf-8") as f:
                f.write(line + "\n")
        except OSError:
            pass

    def day(self) -> str:
        return self.now().strftime("%Y-%m-%d")

    def aavid_tail(self) -> str:
        return self.limits["account"]["expect_aavid"][-4:]

    def writer_host_ok(self) -> bool:
        return self.hostname().casefold() == self.limits["runtime"]["writer_host"].casefold()

    def require_writer_host(self) -> None:
        """风控 1：只有写主机能生成 / 执行计划。"""
        if not self.writer_host_ok():
            raise EngineError(EXIT_LIMIT_REJECTED, "本机不是写主机，只能查数", violations=["writer_host"])

    def qc(self, command: str, args: list, execute: bool = False) -> DyResult:
        """一条千川命令：账号身份四个参数每次都带；``execute`` 只有 ``_execute`` 传 True。"""
        account = self.limits["account"]
        argv = ["node", "bin/dy.mjs", "qianchuan", command, *args, "--aavid", account["expect_aavid"],
                "--expect-shop-id", account["expect_shop_id"], "--expect-aavid", account["expect_aavid"], "--no-open"]
        if execute:
            argv.append("--execute")
        self.log(f"dy {command} execute={execute}")
        result = self.runner(argv)
        self.log(f"dy {command} -> {result.code}")
        return result

    def read(self, command: str, args: list) -> list:
        result = self.qc(command, args)
        if result.code in URGENT_EXITS:
            raise EngineError(result.code, f"千川读取被拦（{EXIT_NAMES[result.code]}）：{command}")
        if result.code != 0:
            raise EngineError(EXIT_USAGE if result.code == EXIT_USAGE else EXIT_ERROR_OR_UNCERTAIN,
                              f"千川读取失败（{command}，退出码 {result.code}）")
        return [norm_row(r) for r in _rows(result.data)]

    def read_target(self, kind: str, plan_id: str, target_id: str) -> dict:
        """单个对象的现状（基线和关前重读都走这里）。"""
        command, needs_plan = TARGET_READS[kind]
        rows = self.read(command, ["--id", plan_id] if needs_plan else (["--bid", "all"] if kind == "plan" else []))
        for row in rows:
            if row["id"] == target_id:
                return row
        raise usage(f"对象不存在：{kind} {target_id}")

    def main_plan_id(self, given: Any = None) -> str:
        chosen = str(given or self.limits["account"]["default_live_plan_id"] or "")
        if chosen:
            if not re.fullmatch(r"\d{6,24}", chosen):
                raise usage("plan_id 应为数字")
            return chosen
        live = [r for r in self.read("uni-live-campaigns", ["--bid", "all"]) if r["status"] == LIVE_STATUS]
        if len(live) != 1:
            raise usage(f"投放中的直播大计划有 {len(live)} 个，请指定 plan_id 或在 limits.json 填 default_live_plan_id")
        return live[0]["id"]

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

    def _append(self, path: Path, row: dict) -> None:
        with open(path, "a", encoding="utf-8") as f:
            f.write(json.dumps(row, ensure_ascii=False, sort_keys=True) + "\n")
            f.flush()
            os.fsync(f.fileno())

    def counted_today(self) -> list:
        """今天算数的账本行：除了确定没写出去的（failed），其余都算（含 claimed、uncertain）。"""
        return [r for r in self.ledger_latest().values() if r.get("day") == self.day() and r.get("state") != "failed"]

    def session_added(self) -> float:
        return sum(float(r.get("budget_delta_yuan") or 0) for r in self.counted_today())

    def roi_drops_today(self) -> int:
        return sum(1 for r in self.counted_today() if r.get("counters", {}).get("roi_drop"))

    def heating_bid_edits_today(self, heating_id: str) -> int:
        return sum(1 for r in self.counted_today() if r.get("counters", {}).get("heating_bid_plan") == heating_id)

    # ---- 会话内短编号 -------------------------------------------------------------------------------------------

    def _index_path(self) -> Path:
        return self.sessions_dir / f"{self.day()}-index.json"

    def _index(self) -> dict:
        try:
            return json.loads(self._index_path().read_text(encoding="utf-8"))
        except (OSError, ValueError):
            return {"next": 1, "map": {}}

    def short_numbers(self, task_ids: list) -> dict:
        """给任务发 ``#n``：只增不复用，落盘。"""
        index = self._index()
        for task_id in task_ids:
            if task_id not in index["map"]:
                index["map"][task_id] = index["next"]
                index["next"] += 1
        self._index_path().write_text(json.dumps(index, ensure_ascii=False), encoding="utf-8")
        return index["map"]

    def task_id(self, given: Any) -> str:
        """``#3`` 或任务 ID → 任务 ID。"""
        text = str(given or "").strip()
        if text.startswith("#"):
            for task_id, number in self._index()["map"].items():
                if str(number) == text[1:]:
                    return task_id
            raise usage(f"今天没有 {text} 这个编号，先「查数」")
        if not re.fullmatch(r"\d{4,24}", text):
            raise usage(f"任务 ID 应为数字或 #编号：{text[:30]!r}")
        return text

    # ---- 风控检查（3.3 第 2、3 道） ------------------------------------------------------------------------------

    def maturity(self, key: str) -> str:
        return self.limits["action_maturity"].get(key, "disabled")    # 没登记的动作当禁用

    def check_single(self, limit_key: str, budget: float) -> dict:
        cap = self.limits["budgets"][limit_key]
        return _check("single_budget_cap", budget <= cap + EPS, f"单条 ¥{fmt(budget)} ≤ ¥{fmt(cap)}")

    def check_session(self, delta: float) -> dict:
        cap = self.limits["budgets"]["session_added_budget_cap_yuan"]
        total = self.session_added() + delta
        return _check("session_budget_cap", total <= cap + EPS, f"本场累计 ¥{fmt(total)} / ¥{fmt(cap)}")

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

    def _heat_start(self, p: dict) -> dict:
        plan = self.main_plan_id(p.get("plan_id"))
        mode = self._choice(p, "mode", ("nobid", "custom"), "nobid")
        budget = self._need(p, "budget")
        args = ["--id", plan, "--mode", mode]
        if mode == "nobid":
            duration = self._need(p, "duration")
            if abs(duration * 2 - round(duration * 2)) > EPS:
                raise usage("时长按 0.5 小时步进")
            videos = self._videos(plan, p)
            checks = [_check("nobid_min_budget", budget + EPS >= NOBID_MIN_BUDGET, f"预算 ¥{fmt(budget)} ≥ ¥100"),
                      self.check_single("single_nobid_max_yuan", budget)]
            args += ["--material", "video", "--videos", ",".join(videos), "--budget", fmt(budget),
                     "--duration", fmt(duration)]
            return {"key": "heat_start_nobid", "calls": [["heat-start", args]], "checks": checks, "delta": budget,
                    "lines": [f"对象：大计划 {plan} → 视频 {','.join(videos)}",
                              f"参数：放量｜总预算 ¥{fmt(budget)}｜时长 {fmt(duration)}h"]}
        goal = self._choice(p, "goal", ("deal", "net-roi"))
        material = self._choice(p, "material", ("video", "live"), "video")
        args += ["--goal", goal, "--material", material]
        if material == "video":
            args += ["--videos", ",".join(self._ids(p.get("videos"), "videos"))]
        args += ["--budget", fmt(budget)]
        checks = [self.check_single("single_custom_daily_max_yuan", budget)]
        if goal == "deal":
            bid = self._need(p, "bid")
            checks.append(self.check_ratio(budget, bid))
            args += ["--bid", fmt(bid)]
            words = f"成交出价 ¥{fmt(bid)}"
        else:
            roi = self._need(p, "roi")
            args += ["--roi", fmt(roi)]
            words = f"净 ROI 目标 {fmt(roi)}"
        return {"key": "heat_start_custom_deal" if goal == "deal" else "heat_start_custom_net_roi",
                "calls": [["heat-start", args]], "checks": checks, "delta": budget,
                "lines": [f"对象：大计划 {plan}（{material}）", f"参数：控成本｜日预算 ¥{fmt(budget)}｜{words}"]}

    def _videos(self, plan: str, p: dict) -> list:
        """``videos``（ID）或 ``video_keyword``（标题里的字，在这个计划的视频里必须只对上一条）。"""
        keyword = p.get("video_keyword")
        if not keyword:
            return self._ids(p.get("videos"), "videos")
        keyword = self._text(p, "video_keyword")
        found = [r for r in self.read("plan-live-videos", ["--id", plan]) if keyword in r["name"] and r["id"]]
        if len(found) != 1:
            raise usage(f"标题带「{keyword}」的视频有 {len(found)} 条，要正好 1 条：换个说法或直接给视频 ID")
        return self._ids(found[0]["id"], "videos")

    def _heat_stop(self, p: dict) -> dict:
        plan = self.main_plan_id(p.get("plan_id"))
        given = p.get("task") if isinstance(p.get("task"), list) else [p.get("task")]
        tasks = [self.task_id(t) for t in given]
        if len(tasks) > MAX_STOP_TASKS or len(set(tasks)) != len(tasks):
            raise usage(f"一次最多结束 {MAX_STOP_TASKS} 个任务，且不能重复")
        targets = [["heat_task", plan, t, self.read_target("heat_task", plan, t)] for t in tasks]
        return {"key": "heat_stop", "calls": [["heat-stop", ["--id", plan, "--task", t]] for t in tasks],   # 逐条串行
                "checks": [], "delta": 0.0, "fresh": True, "targets": targets,
                "lines": [f"对象：{self._label(row)}（已消耗 ¥{fmt(row['cost'] or 0)}｜{fmt(row['orders'] or 0)} 单）"
                          for _, _, _, row in targets] + ["注意：结束后不可恢复"]}

    @staticmethod
    def _label(row: dict) -> str:
        return f"任务 {row['id']}" + (f"（{row['video_label'] or row['name']}）" if row["video_label"] or row["name"] else "")

    def _heat_switch(self, p: dict) -> dict:
        plan = self.main_plan_id(p.get("plan_id"))
        task = self.task_id(p.get("task"))
        to = self._choice(p, "to", ("on", "off"))
        row = self.read_target("heat_task", plan, task)
        system_paused = to == "on" and ("system" in row["status"].casefold() or "系统" in row["status"])
        return {"key": "heat_switch", "beta": system_paused, "calls": [["heat-switch", ["--id", plan, "--task", task, "--to", to]]],
                "checks": [], "delta": 0.0, "fresh": to == "off", "targets": [["heat_task", plan, task, row]],
                "lines": [f"对象：{self._label(row)}", f"参数：{'开启' if to == 'on' else '暂停'}"]}

    def _heat_edit(self, p: dict) -> dict:
        plan = self.main_plan_id(p.get("plan_id"))
        task = self.task_id(p.get("task"))
        row = self.read_target("heat_task", plan, task)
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
        if budget is None and not changes:
            raise usage("没有要改的内容")
        args, checks, words, delta, fresh = ["--id", plan, "--task", task], [], [], 0.0, False
        if budget is not None:
            current = row["budget"]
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
            words.append(f"{key} → {fmt(value)}")
        bid = self._need(p, "bid") if "bid" in changes else row["bid"]
        if row["mode"] == "custom" and bid is not None and row["goal"] != "net-roi":
            effective = budget if budget is not None else row["budget"]
            if effective is not None:
                checks.append(self.check_ratio(effective, bid))
        return {"key": "heat_edit_nobid" if row["mode"] == "nobid" else "heat_edit_custom",
                "calls": [["heat-edit", args]], "checks": checks, "delta": delta, "fresh": fresh,
                "targets": [["heat_task", plan, task, row]],
                "lines": [f"对象：{self._label(row)}", "参数：" + "｜".join(words)]}

    def _retarget(self, p: dict, kind: str, plan: str, target: str, command: str, id_args: list, field: str,
                  key: str, what: str) -> dict:
        """改一个数（出价 / ROI）的共用草稿：``--to`` 带 ``--from`` 防漂移，往下改要关前重读。"""
        row = self.read_target(kind, plan, target)
        to = self._need(p, "to")
        frm = self._need(p, "from") if p.get("from") is not None else row[field]
        if frm is None:
            raise usage(f"读不到当前{what}，请带 from")
        if abs(to - frm) < EPS:
            raise usage(f"{what}已经是 {fmt(to)}")
        return {"key": key, "calls": [[command, [*id_args, "--to", fmt(to), "--from", fmt(frm)]]], "checks": [],
                "delta": 0.0, "fresh": to < frm, "targets": [[kind, plan, target, row]], "to": to, "from": frm, "row": row,
                "lines": [f"对象：{kind} {target}", f"参数：{what} {fmt(frm)} → {fmt(to)}"]}

    def _heat_bid(self, p: dict) -> dict:
        plan = self.main_plan_id(p.get("plan_id"))
        task = self.task_id(p.get("task"))
        draft = self._retarget(p, "heat_task", plan, task, "heat-bid", ["--id", plan, "--task", task], "bid",
                               "heat_bid", "出价")
        if draft["row"]["budget"] is not None:
            draft["checks"].append(self.check_ratio(draft["row"]["budget"], draft["to"]))
        return draft

    def _plan_roi(self, p: dict) -> dict:
        plan = self.main_plan_id(p.get("plan_id"))
        draft = self._retarget(p, "plan", plan, plan, "plan-roi", ["--id", plan], "roi", "plan_roi", "ROI 目标")
        draft["checks"] += self.check_roi(draft["from"], draft["to"])
        draft["counters"] = {"roi_drop": draft["to"] < draft["from"]}
        return draft

    def _boost_start(self, p: dict) -> dict:
        plan = self.main_plan_id(p.get("plan_id"))
        budget, duration = self._need(p, "budget"), self._need(p, "duration")
        name, target = self._text(p, "name"), self._choice(p, "target", ("buy", "popularity"))
        main = self.read_target("plan", plan, plan)
        checks = [self.check_single("single_boost_max_yuan", budget),
                  _check("boost_le_plan_budget", main["budget"] is None or budget <= main["budget"] + EPS,
                         "大计划未设日预算" if main["budget"] is None else
                         f"起量 ¥{fmt(budget)} ≤ 大计划日预算 ¥{fmt(main['budget'])}")]
        return {"key": "boost_start", "checks": checks, "delta": budget,
                "calls": [["boost-start", ["--id", plan, "--budget", fmt(budget), "--duration", fmt(duration),
                                           "--name", name, "--target", target]]],
                "lines": [f"对象：大计划 {plan}", f"参数：一键起量「{name}」｜¥{fmt(budget)}｜{fmt(duration)}h｜{target}"]}

    def _boost_edit(self, p: dict) -> dict:
        plan = self.main_plan_id(p.get("plan_id"))
        args, checks, delta, words, targets = ["--id", plan], [], 0.0, [], []
        current = None
        if p.get("task") is not None:
            task = self._ids(p.get("task"), "task")[0]
            row = self.read_target("boost_task", plan, task)
            current, targets = row["budget"], [["boost_task", plan, task, row]]
            args += ["--task", task]
        if p.get("budget") is None and p.get("duration") is None:
            raise usage("没有要改的内容")
        if p.get("budget") is not None:
            budget = self._need(p, "budget")
            checks.append(self.check_single("single_boost_max_yuan", budget))
            delta = budget if current is None else max(0.0, budget - current)
            args += ["--budget", fmt(budget)]
            words.append(f"预算 → ¥{fmt(budget)}")
        if p.get("duration") is not None:
            args += ["--duration", fmt(self._need(p, "duration"))]
            words.append(f"时长 → {fmt(self._need(p, 'duration'))}h")
        return {"key": "boost_edit", "calls": [["boost-edit", args]], "checks": checks, "delta": delta,
                "targets": targets, "lines": [f"对象：大计划 {plan} 的一键起量", "参数：" + "｜".join(words)]}

    def _boost_stop(self, p: dict) -> dict:
        plan = self.main_plan_id(p.get("plan_id"))
        task = self._ids(p.get("from"), "from")[0]
        row = self.read_target("boost_task", plan, task)
        return {"key": "boost_stop", "calls": [["boost-stop", ["--id", plan, "--from", task]]], "checks": [],
                "delta": 0.0, "fresh": True, "targets": [["boost_task", plan, task, row]],
                "lines": [f"对象：一键起量任务 {task}", "参数：结束"]}

    def _search_boost_start(self, p: dict) -> dict:
        plan = self.main_plan_id(p.get("plan_id"))
        budget, roi, name = self._need(p, "budget"), self._need(p, "roi"), self._text(p, "name")
        return {"key": "search_boost_start", "checks": [self.check_single("single_search_boost_max_yuan", budget)],
                "delta": budget,
                "calls": [["search-boost-start", ["--id", plan, "--budget", fmt(budget), "--roi", fmt(roi), "--name", name]]],
                "lines": [f"对象：大计划 {plan}", f"参数：搜索抢首屏「{name}」｜¥{fmt(budget)}｜ROI {fmt(roi)}"]}

    def _search_boost_edit_roi(self, p: dict) -> dict:
        plan = self.main_plan_id(p.get("plan_id"))
        task = self._ids(p.get("task"), "task")[0]
        return self._retarget(p, "search_boost_task", plan, task, "search-boost-edit-roi",
                              ["--id", plan, "--task", task], "roi", "search_boost_edit_roi", "ROI 目标")

    def _search_boost_switch(self, p: dict) -> dict:
        plan = self.main_plan_id(p.get("plan_id"))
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
        return {"key": "heating_edit", "calls": [["heating-edit", args]], "checks": checks, "delta": delta,
                "fresh": fresh, "counters": counters, "targets": [["heating_plan", "", heating, row]],
                "lines": [f"对象：直播加热 {heating}", "参数：" + "｜".join(words)]}

    # ---- prepare ------------------------------------------------------------------------------------------------

    def prepare(self, action: str, params: dict, requester: str = "", source: str = "fast") -> dict:
        self.require_writer_host()
        if action not in TITLES:
            raise usage(f"没有 {action!r} 这个动作")
        if not isinstance(params, dict):
            raise usage("--params 应为 JSON 对象")
        draft = getattr(self, f"_{action}")(params)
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
        argvs = []
        for command, args in draft["calls"]:                       # 预览：不带 --execute，什么都不写
            result = self.qc(command, args)
            overall = result.data.get("overall") if isinstance(result.data, dict) else None
            if result.code in URGENT_EXITS:
                raise EngineError(result.code, f"千川预览被拦（{EXIT_NAMES[result.code]}）")
            if result.code == EXIT_USAGE or overall in ("REFUSED", "NO_CHANGE"):
                raise usage(f"千川预览不通过（{command}：{overall or '参数被拒'}）")
            if result.code != 0:
                raise EngineError(EXIT_ERROR_OR_UNCERTAIN, f"千川预览失败（{command}，退出码 {result.code}）")
            argvs.append(["node", "bin/dy.mjs", "qianchuan", command, *args])
        targets = [{"kind": kind, "plan_id": plan, "id": target, "cost": row["cost"], "orders": row["orders"],
                    "status": row["status"]} for kind, plan, target, row in draft.get("targets", [])]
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
        plan_id = self._save_new_plan(plan)
        minutes = max(1, round(self.limits["approval"]["plan_ttl_sec"] / 60))
        shown = [c for c in checks if c["rule"] != "account_bound"]
        card = [f"【待审批 {plan_id}｜{TITLES[action]}】", *draft["lines"]]
        if shown:
            card.append("风控：" + "｜".join(_mark(c) for c in shown))
        if maturity == "beta":
            card.append("⚠️ beta 命令：执行后请到千川页面核对一眼")
        card.append(f"回复「确认 {plan_id}」执行，回复「拒绝 {plan_id}」取消（{minutes}分钟有效，语音无效）")
        (self.plans_dir / f"{plan_id}.card.txt").write_text("\n".join(card), encoding="utf-8")   # （参谋出的单：worker 从这里取卡）
        baseline = {"cost": targets[0]["cost"], "orders": targets[0]["orders"]} if targets else {}
        return {"ok": True, "plan_id": plan_id, "digest": plan["digest"], "action": action, "maturity": maturity,
                "requires_page_verify": plan["requires_page_verify"], "requires_fresh_read": fresh,
                "expires_at": plan["expires_at"], "expires_ts": plan["expires_ts"], "baseline_metrics": baseline, "budget_delta_yuan": delta,
                "checks": checks, "dy_argv_preview": argvs[0] if len(argvs) == 1 else argvs,
                "card_text": "\n".join(card)}

    @staticmethod
    def plan_digest(plan: dict) -> str:
        """计划里除 ``digest`` 外全部内容的指纹：落盘后改一个字，``commit`` 都对不上。"""
        body = {k: v for k, v in plan.items() if k != "digest"}
        text = json.dumps(body, ensure_ascii=False, sort_keys=True, separators=(",", ":"))
        return "sha256:" + hashlib.sha256(text.encode("utf-8")).hexdigest()

    def _save_new_plan(self, plan: dict) -> str:
        """发 ``Qn``（只增）并独占创建计划文件。"""
        numbers = [int(m.group(1)) for f in self.plans_dir.iterdir() if (m := re.fullmatch(r"Q(\d+)\.json", f.name))]
        number = max(numbers, default=0) + 1
        while True:
            plan["plan_id"] = f"Q{number}"
            plan["digest"] = self.plan_digest(plan)
            try:
                with open(self.plans_dir / f"Q{number}.json", "x", encoding="utf-8") as f:
                    json.dump(plan, f, ensure_ascii=False, indent=1)
                return plan["plan_id"]
            except FileExistsError:
                number += 1

    # ---- commit -------------------------------------------------------------------------------------------------

    def commit(self, plan_id: str, digest: str, approved_by: str, force_close: bool = False) -> dict:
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
        if force_close and not (plan["requires_fresh_read"] and self._fresh_aborted(plan_id)):
            raise usage("强关只用于刚被「新出单」拦下的关停单")
        # 3. 串行写锁
        oscompat = _load_oscompat()
        handle = oscompat.open_lock(self.lock_path)
        try:
            deadline = self.clock() + self.lock_timeout
            while not oscompat.try_lock(handle):
                if self.clock() >= deadline:
                    raise EngineError(EXIT_LOCK_TIMEOUT, "有另一条写操作在途，请稍后重试")
                self.sleep(0.2)
            try:
                return self._commit_locked(plan, approved_by, force_close)
            finally:
                oscompat.unlock(handle)
        finally:
            handle.close()

    def require_not_paused(self) -> None:
        """哨兵（sentinel.py）撞上验证码 / 掉登录 / 账号不对时写下的暂停标记还没到期：不执行。读不懂的标记也按暂停算。"""
        if not self.pause_path.exists():
            return
        try:
            pause = json.loads(self.pause_path.read_text(encoding="utf-8"))
            code, until = int(pause["code"]), float(pause["until"])
        except (OSError, ValueError, KeyError, TypeError):
            raise EngineError(EXIT_ERROR_OR_UNCERTAIN, f"写暂停标记读不懂，不执行；确认千川正常后删掉 {self.pause_path}")
        if self.now().timestamp() < until:
            name = EXIT_NAMES.get(code, str(code))
            raise EngineError(code if code in URGENT_EXITS else EXIT_ERROR_OR_UNCERTAIN,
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

    def _fresh_aborted(self, plan_id: str) -> bool:
        return self._fresh_abort_path(plan_id).exists()

    def _commit_locked(self, plan: dict, approved_by: str, force_close: bool) -> dict:
        plan_id, digest = plan["plan_id"], plan["digest"]
        self._replay_guard(plan_id, digest)                                    # 4. 持锁后再查一次账本
        checks = []                                                            # 出单后别的单可能已执行：计数类重算
        if plan["budget_delta_yuan"] > 0:
            checks.append(self.check_session(plan["budget_delta_yuan"]))
        counters = plan["counters"]
        if counters.get("roi_drop"):
            used, cap = self.roi_drops_today(), self.limits["roi_guards"]["main_plan_max_drops_per_day"]
            checks.append(_check("roi_drops_per_day", used < cap, f"今日已降 {used} / {cap} 次"))
        if counters.get("heating_bid_plan"):
            used = self.heating_bid_edits_today(counters["heating_bid_plan"])
            cap = self.limits["heating_guards"]["max_bid_edits_per_plan_per_day"]
            checks.append(_check("heating_bid_edits_per_day", used < cap, f"今日已改价 {used} / {cap} 次"))
        failed = [c for c in checks if not c["passed"]]
        if failed:
            raise EngineError(EXIT_LIMIT_REJECTED, "被硬风控拦截：" + "；".join(c["detail"] for c in failed),
                              violations=[c["rule"] for c in failed], checks=checks)
        fresh = self.limits["fresh_read"]
        if plan["requires_fresh_read"] and fresh["enabled"] and not force_close:    # 5 / 风控 6. 关前重读
            read_at = self.clock()
            reasons = self._fresh_reasons(plan) if fresh["abort_on_new_orders"] else []
            if self.clock() - read_at > fresh["max_age_sec"]:
                reasons.append("重读耗时过长，数据已不新鲜")
            if reasons:
                self._fresh_abort_path(plan_id).write_text(self.now().isoformat(timespec="seconds"), encoding="utf-8")
                raise EngineError(EXIT_FRESH_READ_ABORTED, f"刚新出单已拦截：{'；'.join(reasons)}。强关请发「强关 {plan_id}」",
                                  plan_id=plan_id, reasons=reasons)
        base = {"plan_id": plan_id, "digest": digest, "action": plan["action"], "day": self.day(),
                "budget_delta_yuan": plan["budget_delta_yuan"], "counters": counters, "approved_by": approved_by,
                "force_close": force_close}
        self._append(self.ledger_path, {**base, "state": "claimed", "at": self.now().isoformat(timespec="seconds")})  # 6
        state, code, results = self._execute(plan)                             # 7
        receipt = self._receipt(plan, state, results)
        row = {**base, "state": state, "exit_code": code, "results": results, "receipt": receipt,
               "at": self.now().isoformat(timespec="seconds")}
        self._append(self.ledger_path, row)                                    # 8
        self._append(self.sessions_dir / f"{self.day()}.jsonl", row)
        if code != EXIT_OK:
            raise EngineError(code, receipt, plan_id=plan_id, state=state, results=results, receipt=receipt)
        return {"ok": True, "plan_id": plan_id, "state": state, "results": results, "receipt": receipt,
                "requires_page_verify": plan["requires_page_verify"]}

    def _fresh_reasons(self, plan: dict) -> list:
        """每个目标现读一次；成交数涨了、状态变了、或读不出成交数，都算拦截理由。"""
        reasons = []
        for target in plan["targets"]:
            row = self.read_target(target["kind"], target["plan_id"], target["id"])
            before, now = target["orders"], row["orders"]
            if before is None or now is None:
                reasons.append(f"{target['id']} 读不到成交数")
            elif now > before:
                reasons.append(f"{target['id']} 成交 {fmt(before)} → {fmt(now)} 单")
            elif row["status"] != target["status"]:
                reasons.append(f"{target['id']} 状态已变为 {row['status'] or '未知'}")
        return reasons

    def _execute(self, plan: dict) -> tuple:
        """本文件唯一带 ``--execute`` 的地方。逐条串行，第一条不是「已核实成功」就停，绝不重试。"""
        results, state, code = [], "verified_success", EXIT_OK
        for command, args in plan["calls"]:
            try:
                result = self.qc(command, args, execute=True)
            except KeyboardInterrupt:
                results.append({"command": command, "outcome": "INTERRUPTED"})
                state, code = "uncertain", EXIT_INTERRUPTED
                break
            overall = result.data.get("overall") if isinstance(result.data, dict) else None
            results.append({"command": command, "exit_code": result.code, "outcome": overall})
            if result.code == 0 and overall in ("VERIFIED", "NO_CHANGE"):
                continue
            nothing_sent = (result.code in (EXIT_USAGE, EXIT_ACCOUNT_MISMATCH) or overall == "REFUSED"
                            or (isinstance(result.data, dict) and result.data.get("platformWrites") == 0))
            state = "failed" if nothing_sent and len(results) == 1 else "uncertain"
            code = result.code if result.code in (*URGENT_EXITS, EXIT_INTERRUPTED) else EXIT_ERROR_OR_UNCERTAIN
            break
        return state, code, results

    def _receipt(self, plan: dict, state: str, results: list) -> str:
        title, plan_id = TITLES[plan["action"]], plan["plan_id"]
        done = sum(1 for r in results if r.get("outcome") in ("VERIFIED", "NO_CHANGE"))
        if state == "verified_success":
            text = f"✅ {plan_id}｜{title} 已执行并核实（{done}/{len(plan['calls'])}）"
            if plan["requires_page_verify"]:
                text += "\n⚠️ 本命令属 beta 首次/观察期写命令，请到千川页面核对一眼"
            return text
        if state == "failed":
            return f"❌ {plan_id}｜{title} 未执行（{results[-1].get('outcome') or '平台拒绝'}），没有写入。需要的话重新出单"
        return (f"⚠️ {plan_id}｜{title} 结果不确定（已核实 {done}/{len(plan['calls'])}）。"
                "不要重发，请先到千川页面核对实际状态")

    # ---- snapshot / doctor / ledger -----------------------------------------------------------------------------

    def snapshot(self, fresh: bool = False, plan_id: str = None, png: str = None) -> dict:
        ttl = self.limits["runtime"]["snapshot_cache_ttl_sec"]
        picture = self._png_target(png) if png else None
        if not fresh:
            try:
                cached = json.loads(self.cache_path.read_text(encoding="utf-8"))
                if self.now().timestamp() - cached["at"] <= ttl and plan_id in (None, cached["data"]["plan"]["id"]):
                    return self._with_png({**cached["data"], "from_cache": True}, picture)
            except (OSError, ValueError, KeyError, TypeError):
                pass
        plan_id = self.main_plan_id(plan_id)
        main = self.read_target("plan", plan_id, plan_id)
        heat = self.read("heat-tasks", ["--id", plan_id])
        problems, extra = [], {}
        for key, command, args in (("videos", "plan-live-videos", ["--id", plan_id]),
                                   ("boost_tasks", "boost-tasks", ["--id", plan_id]),
                                   ("search_boost_tasks", "search-boost-tasks", ["--id", plan_id]),
                                   ("heating_plans", "heating-list", [])):
            try:
                extra[key] = self.read(command, args)
            except EngineError as e:
                if e.code in URGENT_EXITS:
                    raise
                extra[key] = []
                problems.append(e.message)
        numbers = self.short_numbers([r["id"] for r in heat if not r["ended"]])
        threshold = self.limits["sentinel"]["nobid_stop_cost_yuan"]
        heat_tasks, alerts = [], []
        for row in heat:
            task = {"short_no": numbers.get(row["id"]), "task_id": row["id"], "mode": row["mode"], "goal": row["goal"],
                    "status": row["status_text"] or row["status"], "ended": row["ended"],
                    "video_label": row["video_label"] or row["name"],
                    "video_id": row["video_id"], "budget": row["budget"], "cost": row["cost"], "orders": row["orders"],
                    "net_roi": row["net_roi"]}
            heat_tasks.append(task)
            if (row["mode"] == "nobid" and not row["ended"] and row["orders"] == 0
                    and row["cost"] is not None and row["cost"] + EPS >= threshold):
                alerts.append({"rule": "nobid_spend_zero_orders", "severity": "warn", "target_type": "heat_task",
                               "short_no": task["short_no"], "task_id": row["id"],
                               "summary": f"#{task['short_no']} 已花 ¥{fmt(row['cost'])} · 0单｜{task['video_label']}"})
        alerted = {a["task_id"] for a in alerts}                   # 给人看的顺序：预警的、在投的（花得多的在前）、已结束的
        heat_tasks.sort(key=lambda t: (t["task_id"] not in alerted, t["ended"], -(t["cost"] or 0)))
        active = sum(1 for t in heat_tasks if not t["ended"])
        shown = lambda value: "—" if value is None else fmt(value)                                  # noqa: E731
        now = self.now()
        data = {
            "ok": True, "snapshot_at": now.isoformat(timespec="seconds"), "from_cache": False,
            "plan": {"id": main["id"], "name": main["name"], "status": main["status"],
                     "status_text": main["status_text"], "roi_goal": main["roi"],
                     "budget": main["budget"], "overall_cost": main["cost"], "overall_orders": main["orders"],
                     "overall_pay_roi": main["pay_roi"], "overall_net_roi": main["net_roi"]},
            "heat_tasks": heat_tasks, **extra, "alerts": alerts, "problems": problems,
            "summary_text": (f"{now.strftime('%H:%M')} 直播快报｜消耗 ¥{shown(main['cost'])} / "
                             f"{shown(main['orders'])}单 / 净ROI {shown(main['net_roi'])}｜"
                             f"追投 在投 {active} / 总 {len(heat_tasks)}｜预警 {len(alerts)} 条"),
            "png_path": None,
        }
        self.cache_path.write_text(json.dumps({"at": now.timestamp(), "data": data}, ensure_ascii=False), encoding="utf-8")
        return self._with_png(data, picture)

    def _png_target(self, given: str) -> Path:
        """``--png``：``auto``（``reports/snap-年月日-时分秒.png``）或工作区 ``reports/`` 下的一个 .png，别处不写。"""
        reports = self.workspace / "reports"
        path = reports / f"snap-{self.now().strftime('%Y%m%d-%H%M%S')}.png" if given == "auto" else Path(given)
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
        tabs = self.runner(["node", "bin/dy.mjs", "doctor", "--site", "qianchuan"])
        sites = tabs.data.get("sites") if isinstance(tabs.data, dict) else None
        if tabs.code == 0 and isinstance(sites, list) and sites and isinstance(sites[0], dict):
            report["tab_status"] = str(sites[0].get("tab") or "unknown")
        if report["tab_status"] != "on-site":
            problems.append(f"调试 Chrome 里千川页签状态：{report['tab_status']}（应为 on-site）")
            code = EXIT_LOGIN_EXPIRED if report["tab_status"] == "login-page" else EXIT_ERROR_OR_UNCERTAIN
        else:
            try:
                rows = self.read("uni-live-campaigns", ["--bid", "all"])       # 带 --expect-*：账号不对即 79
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
        return {"ok": True, "day": self.day(), "session_added_budget_yuan": round(self.session_added(), 2),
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
            runner = node_runner(dy_dir, limits["account"]["cdp_endpoint"])
        engine = Engine(args.workspace, limits, runner, **engine_options)
        if args.command == "doctor":
            return engine.doctor()
        if args.command == "ledger":
            return engine.ledger(), EXIT_OK
        if args.command == "snapshot":
            return engine.snapshot(args.fresh, args.plan_id, args.png), EXIT_OK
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
    sys.exit(main())
