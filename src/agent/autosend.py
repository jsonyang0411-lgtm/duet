"""Configurable auto-send switches (``private`` / ``group``) and policy checks for the WeChat door.

Nothing of the policy is frozen in code: ``config.json``'s ``agent.auto_send`` can override any rule (e.g. allow ``outbox/``
files once handcards/tables are trusted, allow first-look replies, or customize ``block_patterns``), and the agent's playbook
decides what routine replies merit ``auto_ok=true``.  Switches live in ``watch.json`` (default both off) and are toggled live
from the operator's own WeChat chat without restarting.
"""

from __future__ import annotations

import re
from typing import Any, Dict, List, Optional, Tuple

from .proposals import _FULL
from .tools.wechat_tools import NOT_HERS, OTHER_CHAT
from .words import framed

DEFAULT_POLICY: Dict[str, Any] = {
    "allowed_kinds": ["send"],
    "allow_outbox": False,
    "allow_first_look": False,
    "allow_first_look_private": True,
    "allow_ships_auto": True,
    "allow_with_notices": False,
    "max_items": 1,
    "require_model_ok": True,
    "block_patterns": [
        "坑位", "保底", "返现", "保价", "8.5折", "85折",
        "免费寄", "送您", "包邮", "没货", "缺货", "补货",
        "图看不清", "重拍", "重发", "垫付", "报销",
        r"YP\d{6,}", r"(?:2[6-9]|[3-9]\d)%",
    ],
}

_SWITCH_CMDS: Dict[str, Tuple[str, Optional[Dict[str, bool]]]] = {
    "开私信自动": ("set", {"private": True}),
    "打开私信自动": ("set", {"private": True}),
    "私信自动开": ("set", {"private": True}),
    "开私聊自动": ("set", {"private": True}),
    "打开私聊自动": ("set", {"private": True}),
    "私聊自动开": ("set", {"private": True}),
    "开私自动": ("set", {"private": True}),
    "关私信自动": ("set", {"private": False}),
    "关闭私信自动": ("set", {"private": False}),
    "私信自动关": ("set", {"private": False}),
    "关私聊自动": ("set", {"private": False}),
    "关闭私聊自动": ("set", {"private": False}),
    "私聊自动关": ("set", {"private": False}),
    "关私自动": ("set", {"private": False}),
    "开群聊自动": ("set", {"group": True}),
    "打开群聊自动": ("set", {"group": True}),
    "群聊自动开": ("set", {"group": True}),
    "开群自动": ("set", {"group": True}),
    "打开群自动": ("set", {"group": True}),
    "关群聊自动": ("set", {"group": False}),
    "关闭群聊自动": ("set", {"group": False}),
    "群聊自动关": ("set", {"group": False}),
    "关群自动": ("set", {"group": False}),
    "关闭群自动": ("set", {"group": False}),
    "开全部自动": ("set", {"private": True, "group": True}),
    "打开全部自动": ("set", {"private": True, "group": True}),
    "全部自动开": ("set", {"private": True, "group": True}),
    "关全部自动": ("set", {"private": False, "group": False}),
    "关闭全部自动": ("set", {"private": False, "group": False}),
    "全部自动关": ("set", {"private": False, "group": False}),
    "自动状态": ("status", None),
    "看自动状态": ("status", None),
    "自动开关": ("status", None),
}


def policy_of(settings: Any) -> Dict[str, Any]:
    """Effective auto-send policy: ``DEFAULT_POLICY`` merged with ``config.json``'s optional ``agent.auto_send``."""
    cfg = (getattr(settings, "config", None) or {}).get("agent") or {}
    custom = cfg.get("auto_send") if isinstance(cfg, dict) else None
    out = dict(DEFAULT_POLICY)
    if isinstance(custom, dict):
        for key in DEFAULT_POLICY:
            if key in custom:
                out[key] = custom[key]
    return out


def parse_switch_cmd(text: Any) -> Optional[Tuple[str, Optional[Dict[str, bool]]]]:
    """Whole-line switch command from the operator's chat, else None."""
    if not isinstance(text, str):
        return None
    cleaned = text.translate(_FULL).strip()
    if "\n" in cleaned or "\r" in cleaned or len(cleaned) > 20:
        return None
    cleaned = cleaned.rstrip("。！!～~？?").replace(" ", "").strip()
    return _SWITCH_CMDS.get(cleaned)


def status_line(switches: Dict[str, bool]) -> str:
    p = "开" if switches.get("private") else "关"
    g = "开" if switches.get("group") else "关"
    return f"私信自动 {p}｜群聊自动 {g}"


def can_auto_send(settings: Any, switches: Dict[str, bool], items: List[dict], *,
                  first_look: bool = False, has_notices: bool = False, by: str = "look") -> Tuple[bool, str]:
    """``(ok, reason)``: whether a background look's proposed bundle may execute automatically under current switches and policy."""
    if not items:
        return False, "empty"
    pol = policy_of(settings)
    max_items = int(pol.get("max_items", 1))
    if max_items < 1 or len(items) > max_items:
        return False, "too_many_items"
    if has_notices and not pol.get("allow_with_notices", False):
        return False, "has_notices"
    allowed_kinds = set(pol.get("allowed_kinds") or ())
    patterns = [str(p) for p in (pol.get("block_patterns") or ()) if str(p)]
    allow_outbox = bool(pol.get("allow_outbox", False))
    allow_first = bool(pol.get("allow_first_look", False))
    allow_first_private = bool(pol.get("allow_first_look_private", True))
    allow_ships_auto = bool(pol.get("allow_ships_auto", True))
    require_model_ok = bool(pol.get("require_model_ok", True))
    for it in items:
        if it.get("state") != "proposed":
            return False, "not_proposed"
        if it.get("kind") not in allowed_kinds:
            return False, f"kind:{it.get('kind')}"
        if it.get("kind") != "send":
            continue
        payload = it.get("payload") or {}
        chat_kind = "group" if payload.get("chat_kind") == "group" else "private"
        if first_look and not (allow_first or (chat_kind == "private" and allow_first_private)):
            return False, "first_look"
        ships_ok = by == "ships" and allow_ships_auto and any(switches.values())
        if not (switches.get(chat_kind) or ships_ok):
            return False, f"switch_off:{chat_kind}"
        if require_model_ok and not payload.get("auto_ok"):
            return False, "model_not_auto_ok"
        lines = it.get("lines") or []
        if any(w in lines for w in (OTHER_CHAT, NOT_HERS)):
            return False, "chat_warning"
        for f in payload.get("files") or []:
            path = str((f.get("path") if isinstance(f, dict) else f) or "").replace("\\", "/")
            if not allow_outbox and not path.startswith("assets/"):
                return False, "non_asset_file"
        body = "\n".join(str(m) for m in (payload.get("messages") or []))
        for pat in patterns:
            try:
                if re.search(pat, body, re.IGNORECASE):
                    return False, f"blocked:{pat}"
            except re.error:
                if pat in body:
                    return False, f"blocked:{pat}"
    return True, "ok"


def auto_receipt(items: List[dict]) -> str:
    """One concise 2-line notice for the operator's WeChat after an automatic send succeeded."""
    parts: List[str] = []
    for it in items:
        p = it.get("payload") or {}
        who = framed(p.get("name") or "")
        label = f"群{who}" if p.get("chat_kind") == "group" else f"私聊{who}"
        msgs = [str(m).strip() for m in (p.get("messages") or []) if str(m).strip()]
        files = p.get("files") or []
        body = " / ".join(msgs)
        if len(body) > 120:
            body = body[:117] + "…"
        extra = f"（附 {len(files)} 个文件）" if files else ""
        parts.append(f"【自动已发】{label}{extra}：\n{body or '（仅文件）'}")
    return "\n".join(parts)
