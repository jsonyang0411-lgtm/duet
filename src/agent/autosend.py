"""Configurable auto-send switches (``private`` / ``group`` / ``ack``) and policy checks for the WeChat door.

Nothing of the policy is frozen in code: ``config.json``'s ``agent.auto_send`` can override any rule (e.g. allow ``outbox/``
files once handcards/tables are trusted, allow first-look replies, or customize ``block_patterns``), and the agent's playbook
decides what routine replies merit ``auto_ok=true``.  Switches live in ``watch.json`` (default both off) and are toggled live
from the operator's own WeChat chat without restarting.
"""

from __future__ import annotations

import re
from typing import Any, Callable, Dict, List, Optional, Sequence, Tuple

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

DEFAULT_ACK_POLICY: Dict[str, Any] = {
    "text": "好的老师，收到，这边马上帮您核对处理，稍等一下～",
    "cooldown_sec": 1800.0,
    "kinds": ["image", "file"],
    "keywords": ["手卡", "提报", "口令", "链接", "佣金", "机制", "寄样", "退样", "选款", "单号", "帮看", "麻烦", "@ACE"],
    "ignore_short_patterns": [r"^(?:好的|收到|谢谢|ok|辛苦了)[。！!～~\s]*$"],
}


_SWITCH_CMDS: Dict[str, Tuple[str, Optional[Dict[str, bool]]]] = {
    "开启私信自动": ("set", {"private": True}),
    "开启私聊自动": ("set", {"private": True}),
    "开启群聊自动": ("set", {"group": True}),
    "开启群自动": ("set", {"group": True}),
    "开启自动接话": ("set", {"ack": True}),
    "停用自动接话": ("set", {"ack": False}),
    "开启全部自动": ("set", {"private": True, "group": True}),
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
    "开自动接话": ("set", {"ack": True}),
    "打开自动接话": ("set", {"ack": True}),
    "自动接话开": ("set", {"ack": True}),
    "关自动接话": ("set", {"ack": False}),
    "关闭自动接话": ("set", {"ack": False}),
    "自动接话关": ("set", {"ack": False}),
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


def policy_of(settings: Any, *, daily: bool = False) -> Dict[str, Any]:
    """Effective auto-send policy: ``DEFAULT_POLICY`` merged with ``config.json``'s optional ``agent.auto_send``."""
    cfg = (getattr(settings, "config", None) or {}).get("agent") or {}
    custom = cfg.get("auto_send") if isinstance(cfg, dict) else None
    out = dict(DEFAULT_POLICY)
    if daily:
        out["block_patterns"] = []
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
    a = "开" if switches.get("ack") else "关"
    return f"私信自动 {p}｜群聊自动 {g}｜自动接话 {a}"


def auto_ack_policy(settings: Any) -> Dict[str, Any]:
    """Effective fixed acknowledgement policy, optionally overridden by ``config.json``'s ``agent.auto_ack``."""
    cfg = (getattr(settings, "config", None) or {}).get("agent") or {}
    custom = cfg.get("auto_ack") if isinstance(cfg, dict) else None
    out = dict(DEFAULT_ACK_POLICY)
    if isinstance(custom, dict):
        for key in DEFAULT_ACK_POLICY:
            if key in custom:
                out[key] = custom[key]
    return out


def should_auto_ack(settings: Any, switches: Dict[str, bool], lines: List[dict], *, group: bool,
                    first_look: bool, manual: bool, spoke_since: bool, since: float,
                    last_ack_at: float = 0.0, now: float = 0.0) -> bool:
    """Whether a confirmed group has new work that merits ONE deterministic acknowledgement before the model turn."""
    pol = auto_ack_policy(settings)
    try:
        cooldown = max(0.0, float(pol.get("cooldown_sec", 1800.0)))
    except (TypeError, ValueError):
        cooldown = DEFAULT_ACK_POLICY["cooldown_sec"]
    if (not switches.get("ack") or not group or first_look or manual or spoke_since
            or (last_ack_at and now - last_ack_at < cooldown)):
        return False
    kinds = {str(k) for k in (pol.get("kinds") or ())} if isinstance(pol.get("kinds"), (list, tuple)) else set()
    keywords = [str(k) for k in (pol.get("keywords") or ()) if str(k)] if isinstance(pol.get("keywords"), (list, tuple)) else []
    ignores = [str(p) for p in (pol.get("ignore_short_patterns") or ()) if str(p)] \
        if isinstance(pol.get("ignore_short_patterns"), (list, tuple)) else []
    for line in lines:
        if not isinstance(line, dict) or line.get("who") in ("me", "agent", None, "") or line.get("kind") == "system":
            continue
        try:
            at = float(line.get("at") or 0)
        except (TypeError, ValueError):
            continue
        if at < since:
            continue
        kind = str(line.get("kind") or "")
        attached = bool(line.get("has_image")) or kind in kinds
        text = str(line.get("text") or "").strip()
        if not attached and any(_whole_match(p, text) for p in ignores):
            continue
        if attached or any(word in text for word in keywords):
            return True
    return False


def _whole_match(pattern: str, text: str) -> bool:
    try:
        return re.fullmatch(pattern, text, re.IGNORECASE) is not None
    except re.error:
        return pattern == text


def can_auto_send(settings: Any, switches: Dict[str, bool], items: List[dict], *,
                  first_look: bool = False, has_notices: bool = False, by: str = "look") -> Tuple[bool, str]:
    """``(ok, reason)``: whether a background look's proposed bundle may execute automatically under current switches and policy."""
    if not items:
        return False, "empty"
    if by == "sites":
        return False, "site_review"
    pol = policy_of(settings)
    max_items = int(pol.get("max_items", 1))
    if max_items < 1 or len(items) > max_items:
        return False, "too_many_items"
    if has_notices and not pol.get("allow_with_notices", False):
        return False, "has_notices"
    allowed_kinds = set(pol.get("allowed_kinds") or ())
    allow_first = bool(pol.get("allow_first_look", False))
    allow_first_private = bool(pol.get("allow_first_look_private", True))
    allow_ships_auto = bool(pol.get("allow_ships_auto", True))
    for it in items:
        if it.get("state") != "proposed":
            return False, "not_proposed"
        if it.get("kind") not in allowed_kinds:
            return False, f"kind:{it.get('kind')}"
        if it.get("kind") != "send":
            continue
        payload = it.get("payload") or {}
        if payload.get("deliver_at"):
            return False, "scheduled"                       # a send for a later time is approved by the operator, once
        chat_kind = "group" if payload.get("chat_kind") == "group" else "private"
        if first_look and not (allow_first or (chat_kind == "private" and allow_first_private)):
            return False, "first_look"
        ships_ok = by == "ships" and allow_ships_auto and any(switches.get(k) for k in ("private", "group"))
        if not (switches.get(chat_kind) or ships_ok):
            return False, f"switch_off:{chat_kind}"
        why = send_block_reason(pol, it)
        if why:
            return False, why
    return True, "ok"


def send_block_reason(pol: Dict[str, Any], it: dict, file_ok: Optional[Callable[[dict], bool]] = None,
                      more_patterns: Sequence[str] = ()) -> str:
    """Why the WORDS and FILES of one proposed send keep it for the operator (``""``: nothing does): the model did not mark it
    routine, the card carries a chat warning, a file is not the shop's own material, a blocked word.  ``file_ok``: a say on a file
    that is not under ``assets/`` (``autonomy.py``: a clean handcard); ``more_patterns``: blocked words besides the policy's."""
    payload = it.get("payload") or {}
    if bool(pol.get("require_model_ok", True)) and not payload.get("auto_ok"):
        return "model_not_auto_ok"
    lines = it.get("lines") or []
    if any(w in lines for w in (OTHER_CHAT, NOT_HERS)):
        return "chat_warning"
    allow_outbox = bool(pol.get("allow_outbox", False))
    for f in payload.get("files") or []:
        entry = f if isinstance(f, dict) else {"path": f}
        path = str(entry.get("path") or "").replace("\\", "/")
        if allow_outbox or path.startswith("assets/") or (file_ok is not None and file_ok(entry)):
            continue
        return "non_asset_file"
    body = "\n".join(str(m) for m in (payload.get("messages") or []))
    return blocked_pattern(body, [*(pol.get("block_patterns") or ()), *more_patterns])


def blocked_pattern(body: str, patterns: Sequence[str]) -> str:
    for pat in (str(p) for p in patterns if str(p)):
        try:
            if re.search(pat, body, re.IGNORECASE):
                return f"blocked:{pat}"
        except re.error:
            if pat in body:
                return f"blocked:{pat}"
    return ""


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
