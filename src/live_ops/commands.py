"""投放口令的文法：显式审批码（不带前缀）和以 LIVE_OPS_PREFIX 开头的口令。

审批码只有「确认 / 执行 / 强关 / 拒绝 / 取消」加 Q 编号这一种写法；「好的」「行」「可以」「同意」永远不是审批。
"""

from __future__ import annotations

import re
from dataclasses import dataclass, field
from typing import Optional

_APPROVE = re.compile(r"^(?:确认|执行)\s*#?(Q\d+)$", re.I)
_FORCE = re.compile(r"^强关\s*#?(Q\d+)$", re.I)
_REJECT = re.compile(r"^(?:拒绝|取消)\s*#?(Q\d+)$", re.I)
_NUMBER = re.compile(r"\d+(?:\.\d+)?")
_REF = re.compile(r"#\d+|\d{4,24}")
_VIDEO_IDS = re.compile(r"\d{6,24}(?:[,，]\d{6,24})*")

HELP = ("投放口令：查数｜体检｜状态｜新场 [场次名]｜收场｜放量 <预算> <时长h> <视频ID或标题关键词>｜关 <#编号>｜"
        "暂停 <#编号>｜开启 <#编号>｜加预算 <#编号> <增加额>｜改ROI <目标值>。其它的话交给参谋。"
        "写操作要审批人打字回「确认 Qxx」才执行。")


@dataclass
class Command:
    kind: str                       # approve | force | reject | fast | local | ai | usage
    plan_id: str = ""               # 审批码的 Qxx
    op: str = ""                    # fast: snapshot | doctor | ledger | prepare；local: status | new_session | help
    action: str = ""                # prepare 的动作
    params: dict = field(default_factory=dict)
    text: str = ""                  # ai: 交给参谋的话；usage: 给人的提示；new_session: 场次名


def parse_code(text: str) -> Optional[Command]:
    """一条显式审批码，或 None。"""
    text = str(text or "").strip()
    for kind, pattern in (("approve", _APPROVE), ("force", _FORCE), ("reject", _REJECT)):
        m = pattern.match(text)
        if m:
            return Command(kind, plan_id=m.group(1).upper())
    return None


def _usage(form: str) -> Command:
    return Command("usage", text=f"格式：{form}")


def parse_command(text: str, prefix: str) -> Optional[Command]:
    """以 ``prefix`` 开头（后面要有空格）的一条投放口令，或 None（不是投放口令）。"""
    m = re.match(rf"^{re.escape(prefix)}(?:\s+(.*))?$", str(text or "").strip(), re.S)
    if not m:
        return None
    rest = (m.group(1) or "").strip()
    if not rest:
        return Command("local", op="help")
    words = rest.split()
    head, args = words[0], words[1:]
    if head in ("查数", "看数") and not args:
        return Command("fast", op="snapshot")
    if head == "体检" and not args:
        return Command("fast", op="doctor")
    if head in ("状态", "待批") and not args:
        return Command("local", op="status")
    if head == "新场":
        return Command("local", op="new_session", text=" ".join(args)[:30])
    if head == "收场" and not args:
        return Command("fast", op="ledger")
    if head == "放量":
        if len(args) < 3 or not _NUMBER.fullmatch(args[0]) or not _NUMBER.fullmatch(args[1]):
            return _usage(f"{prefix} 放量 <预算> <时长h> <视频ID或标题关键词>")
        params = {"mode": "nobid", "budget": float(args[0]), "duration": float(args[1])}
        video = " ".join(args[2:])
        if _VIDEO_IDS.fullmatch(video):
            params["videos"] = video.replace("，", ",").split(",")
        else:
            params["video_keyword"] = video
        return Command("fast", op="prepare", action="heat_start", params=params)
    if head == "关":
        if len(args) != 1 or not _REF.fullmatch(args[0]):
            return _usage(f"{prefix} 关 <#编号或任务ID>")
        return Command("fast", op="prepare", action="heat_stop", params={"task": args[0]})
    if head in ("暂停", "开启"):
        if len(args) != 1 or not _REF.fullmatch(args[0]):
            return _usage(f"{prefix} {head} <#编号或任务ID>")
        return Command("fast", op="prepare", action="heat_switch",
                       params={"task": args[0], "to": "off" if head == "暂停" else "on"})
    if head == "加预算":
        if len(args) != 2 or not _REF.fullmatch(args[0]) or not _NUMBER.fullmatch(args[1]):
            return _usage(f"{prefix} 加预算 <#编号或任务ID> <增加额>")
        return Command("fast", op="prepare", action="heat_edit", params={"task": args[0], "add_budget": float(args[1])})
    if head.upper() == "改ROI":
        if len(args) != 1 or not _NUMBER.fullmatch(args[0]):
            return _usage(f"{prefix} 改ROI <目标值>")
        return Command("fast", op="prepare", action="plan_roi", params={"to": float(args[0])})
    return Command("ai", text=rest)
