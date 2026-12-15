"""LiveOps v2 的配置解析与 ``--check`` 自检（``~/.claude-relay/config.json`` 顶层 ``live_ops`` 段）。

只读同事 ``config.json``，不修改 ``src/agent/settings.py``；模型配置缺省复用 ``agent.provider``，
填写 ``live_ops.provider`` 时复用 ``agent.settings.provider_of`` 同一套校验口径。
"""

from __future__ import annotations

import json
import os
import re
import time
from dataclasses import dataclass
from pathlib import Path
from typing import Any, Callable, Dict, List, Optional, Tuple

from src.agent import settings as agent_settings
from src.agent.scope import IGNORE_SEC
from src.agent.settings import SettingsError, load_module
from src.agent.wechat import FEATURES, Relay, RelayError

ROOT = Path(__file__).resolve().parents[2]
QC_ENGINE_FILE = ROOT / "tools" / "live_ops" / "qc_engine.py"
WORKSPACE_FOLDERS = ("plans", "sessions", "inbox", "reports", ".locks", "logs", "cache")
LIVE_KEYS = {
    "workspace", "dy_dir", "chat_name", "chat_ref", "dashboard_snapshot_path", "dashboard_max_age_sec",
    "require_admin_flag", "admin_wxid", "health_check_minutes", "health_notify_target", "provider",
    "advisor_budget_sec",
}
ADVISOR_BUDGET_SEC = 120     # 参谋一问的墙钟预算：超了不再开新的一步，先把已有分析发出去（群里干等两分钟已经算久）


@dataclass
class LiveSettings:
    home: Path
    config_file: Path
    config: Dict[str, Any]
    workspace: Path
    dy_dir: Path
    node_bin: str
    chat_name: str
    chat_ref: str
    dashboard_snapshot_path: str
    dashboard_max_age_sec: int
    require_admin_flag: bool
    health_check_minutes: int
    health_notify_target: str
    provider: Dict[str, Any]
    admin_wxid: str = ""
    advisor_budget_sec: int = ADVISOR_BUDGET_SEC

    @property
    def limits_file(self) -> Path:
        return self.workspace / "limits.json"


def load_qc_engine():
    return load_module("live_ops_qc_engine", QC_ENGINE_FILE)


def _int(value: Any, default: int, low: int, high: int, what: str) -> int:
    if value is None:
        return default
    if isinstance(value, bool) or not isinstance(value, int) or not low <= value <= high:
        raise SettingsError(f"config.json 的 live_ops.{what} 要是 {low} 到 {high} 的整数")
    return value


def _provider_of(config: Dict[str, Any], section: Any) -> Dict[str, Any]:
    if section is None:
        return agent_settings.provider_of(config)
    try:
        return agent_settings.provider_of({"agent": {"provider": section}, "prm_provider": config.get("prm_provider")})
    except SettingsError as e:
        raise SettingsError(str(e).replace("agent.provider", "live_ops.provider")) from None


def load(config_file: Optional[Path] = None) -> LiveSettings:
    base = agent_settings.home()
    path = Path(config_file) if config_file else base / "config.json"
    try:
        config = json.loads(path.read_text(encoding="utf-8-sig"))
    except FileNotFoundError:
        raise SettingsError(f"没有找到 {path}")
    except (OSError, ValueError) as e:
        raise SettingsError(f"{path} 读不了（{type(e).__name__}）")
    if not isinstance(config, dict):
        raise SettingsError(f"{path} 不是一个对象")
    section = config.get("live_ops") or {}
    if not isinstance(section, dict):
        raise SettingsError("config.json 的 live_ops 要是一个对象")
    unknown = sorted(set(section) - LIVE_KEYS)
    if unknown:
        raise SettingsError(f"config.json 的 live_ops 里有不认识的项：{'、'.join(unknown)}")

    workspace = section.get("workspace")
    if not isinstance(workspace, str) or not workspace.strip():
        raise SettingsError("config.json 的 live_ops.workspace 没写（投放工作区根目录）")
    platforms = config.get("platforms") if isinstance(config.get("platforms"), dict) else {}
    dy_dir = section.get("dy_dir") or platforms.get("dy")
    if not isinstance(dy_dir, str) or not dy_dir.strip():
        raise SettingsError("config.json 的 live_ops.dy_dir 没写，且 platforms.dy 也没有千川命令行目录")
    chat_name, chat_ref = str(section.get("chat_name") or "").strip(), str(section.get("chat_ref") or "").strip()
    if not chat_name and not chat_ref:
        raise SettingsError("config.json 的 live_ops 要填 chat_name 或 chat_ref（直播投放专属群）")
    if chat_ref and not re.fullmatch(r"[0-9a-fA-F]{12}", chat_ref):
        raise SettingsError("config.json 的 live_ops.chat_ref 应是 12 位十六进制聊天引用（可先填 chat_name 跑 --check 查看）")
    node_bin = str(os.environ.get("LIVE_OPS_NODE_BIN") or platforms.get("node_bin") or "node").strip() or "node"
    target = section.get("health_notify_target", "admin")
    if target not in ("admin", "live"):
        raise SettingsError("config.json 的 live_ops.health_notify_target 只能是 admin 或 live")
    require_admin = section.get("require_admin_flag", False)
    if not isinstance(require_admin, bool):
        raise SettingsError("config.json 的 live_ops.require_admin_flag 只能是 true 或 false")
    admin_wxid = section.get("admin_wxid", "")
    if not isinstance(admin_wxid, str):
        raise SettingsError("config.json 的 live_ops.admin_wxid 要是字符串")
    snap_path = section.get("dashboard_snapshot_path", "")
    if not isinstance(snap_path, str):
        raise SettingsError("config.json 的 live_ops.dashboard_snapshot_path 要是文件路径或空串")

    settings = LiveSettings(
        home=base, config_file=path, config=config,
        workspace=Path(workspace).expanduser(),
        dy_dir=Path(dy_dir).expanduser(),
        node_bin=node_bin, chat_name=chat_name, chat_ref=chat_ref,
        dashboard_snapshot_path=snap_path.strip(),
        dashboard_max_age_sec=_int(section.get("dashboard_max_age_sec"), 150, 15, 600, "dashboard_max_age_sec"),
        require_admin_flag=require_admin,
        health_check_minutes=_int(section.get("health_check_minutes"), 60, 0, 1440, "health_check_minutes"),
        health_notify_target=target,
        provider=_provider_of(config, section.get("provider")),
        admin_wxid=admin_wxid.strip(),
        advisor_budget_sec=_int(section.get("advisor_budget_sec"), ADVISOR_BUDGET_SEC, 30, 1800, "advisor_budget_sec"),
    )
    for folder in (settings.workspace, *(settings.workspace / name for name in WORKSPACE_FOLDERS)):
        folder.mkdir(parents=True, exist_ok=True)
        try:
            os.chmod(folder, 0o700)
        except OSError:
            pass
    return settings


def find_chat_ref(relay: Relay, name: str) -> str:
    """按群名精确解析唯一 ``chat_ref``；多个同名群时报错要求改填精确 ``chat_ref``。"""
    key = "".join(name.split()).casefold()
    found = [c for c in relay.chats(name, 50) if "".join(str(c.get("name") or "").split()).casefold() == key]
    if len(found) != 1:
        rows = "".join(f"\n  {c.get('ref')}  {'群聊' if c.get('kind') == 'group' else '私聊'}" for c in found)
        raise RelayError("没有这个名字的聊天" if not found else "这个名字的聊天不止一个，请在 live_ops.chat_ref 填精确 ref：" + rows)
    return str(found[0]["ref"])


def resolve_chat_ref(settings: LiveSettings, relay: Relay) -> str:
    if settings.chat_ref:
        return str(relay.resolve(settings.chat_ref).get("ref") or settings.chat_ref)
    return find_chat_ref(relay, settings.chat_name)


def ignore_remaining_days(settings: LiveSettings, chat_ref: str, now: Optional[float] = None) -> Optional[float]:
    """达人 ``watch.json`` 的 ``marks[chat_ref]`` 中 ``ignore`` 标记的剩余有效天数；未忽略或已过期返回 ``None``。"""
    path = settings.home / "agent" / "watch.json"
    try:
        data = json.loads(path.read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return None
    marks = data.get("marks") if isinstance(data, dict) else None
    mark = marks.get(chat_ref) if isinstance(marks, dict) and chat_ref else None
    if not isinstance(mark, dict) or mark.get("scope") != "ignore":
        return None
    at = mark.get("scope_at")
    if isinstance(at, bool) or not isinstance(at, (int, float)):
        return None
    ts = time.time() if now is None else now
    elapsed = ts - min(float(at), ts)
    if elapsed >= IGNORE_SEC:
        return None
    return max(0.0, (IGNORE_SEC - elapsed) / 86400.0)


def watch_ignores(settings: LiveSettings, chat_ref: str, now: Optional[float] = None) -> bool:
    """达人 ``watch.json`` 的 ``marks[chat_ref]`` 是否在 30 天（``IGNORE_SEC``）有效期内标为 ``ignore``。"""
    return ignore_remaining_days(settings, chat_ref, now=now) is not None


def check(settings: LiveSettings, relay: Optional[Relay] = None,
          runner: Optional[Callable[[list], Any]] = None,
          hostname: Optional[Callable[[], str]] = None) -> Tuple[List[str], List[str], str]:
    """``(自检行, 问题列表, 直播群 ref)``：机器人三特性、直播群唯一解析、达人已忽略、千川体检、模型密钥可读。"""
    lines: List[str] = []
    problems: List[str] = []
    own_relay = relay is None
    if relay is None:
        try:
            relay = Relay(settings)
        except RelayError as e:
            return [f"机器人：连不上（{e}）"], [str(e)], ""
    try:
        health = relay.health()
        features = health.get("features") or []
        for feature, what in FEATURES.items():
            ok = feature in features
            lines.append(f"机器人 {feature}（{what}）：{'✅' if ok else '❌'}")
            if not ok:
                problems.append(f"机器人未开启 {what}（{feature}）")
        try:
            ref = resolve_chat_ref(settings, relay)
            chat = relay.resolve(ref)
            lines.append(f"直播专属群：✅ {chat.get('name') or settings.chat_name}（{ref}，{chat.get('kind')}）")
        except RelayError as e:
            ref = ""
            problems.append(f"直播专属群解析失败：{e}")
        if ref:
            remaining = ignore_remaining_days(settings, ref)
            ignored = remaining is not None
            days_text = f"（剩余 {remaining:.1f} 天）" if remaining is not None else ""
            lines.append(f"达人 watch.json 已忽略直播群：{'✅' if ignored else '❌ 未忽略或已过期'}{days_text}")
            if not ignored:
                problems.append(f"达人 watch.json 未将「{settings.chat_name or ref}」标为 ignore（或已满 30 天过期）："
                                f"请先在管理员私聊给达人助手发「忽略『{settings.chat_name or '直播投放专群'}』」，防止两个 Agent 抢答")
    finally:
        if own_relay:
            pass

    qc = load_qc_engine()
    try:
        limits = qc.load_limits(settings.limits_file)
        lines.append(f"limits.json：✅（{settings.limits_file}）")
        eng = qc.Engine(settings.workspace, limits, runner or qc.node_runner(
            str(settings.dy_dir), limits["account"]["cdp_endpoint"], node_bin=settings.node_bin),
            dashboard_snapshot_path=settings.dashboard_snapshot_path,
            dashboard_max_age_sec=settings.dashboard_max_age_sec,
            node_bin=settings.node_bin,
            **({"hostname": hostname} if hostname else {}))
        report, code = eng.doctor()
        ok = code == qc.EXIT_OK and report.get("ok")
        lines.append(f"千川 doctor：{'✅' if ok else '❌'}（端口 {report['cdp_endpoint']}，在投大计划 {report['live_plans_found']} 个）")
        if not ok:
            problems.append("千川体检未通过：" + "；".join(report.get("problems") or [f"退出码 {code}"]))
    except qc.EngineError as e:
        problems.append(f"limits.json 或千川体检失败：{e.message}")
    except Exception as e:
        problems.append(f"千川体检异常（{type(e).__name__}）")

    key_file = str(settings.provider.get("key_file") or "")
    try:
        if not key_file:
            raise OSError("未配置 key_file")
        key = Path(os.path.expanduser(key_file)).read_text(encoding="utf-8-sig").splitlines()[0].strip()
        if not key:
            raise OSError("密钥文件为空")
        lines.append(f"模型配置（{settings.provider['protocol']} / {settings.provider['model']}）：✅ 密钥可读")
    except (OSError, IndexError, UnicodeDecodeError) as e:
        problems.append(f"模型密钥不可读（{key_file or '未配置'}：{e}）")
    return lines, problems, ref
