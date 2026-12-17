"""LiveOps v2 的快轨口令与显式审批协议（纯代码，零 LLM）。

- 直播专属群内可省略 ``投 `` 前缀；``叠投`` 一次最多 6 条，``重建`` 生成「关停 + 新建」同组两张待批卡。
- 审批只认整行显式审批码（``确认/执行/拒绝/取消/强关 Q1``、``Q1-Q6``、``Q1 Q3``，单次上限 20 张），
  严禁裸单字、模糊词与语音；批量确认按编号升序串行 ``commit``，同组关停失败或被 41 拦截时自动中止后续新建。
"""

from __future__ import annotations

import re
import unicodedata
from dataclasses import dataclass, field
from typing import Any, Dict, List, Mapping, Optional, Sequence

from src.agent.base import clean_terminal

from .store import normalize_advice_id

MAX_STACK = 6
MAX_BATCH = 20

HELP_TEXT = "\n".join([
    "直播快轨口令（可直接发，也可加「投 」前缀）：",
    "· 查数 / 查数 实时：三表战报 + 长图",
    "· 体检：千川端口、账号、在投大计划",
    "· 状态：待批单、本场已加预算与降 ROI 次数",
    "· 采用率 / 采用率 全部 / 采用率 2026-12-12：参谋建议采用率与按模型对比",
    "· 采纳 A1 [原因] / 不采纳 A1 [原因]：回填口头建议结果",
    "· 可在口令前写「乘方」或「全域」，同场景多计划再带大计划 ID",
    "· 放量 100 1.5 短檐（或「画面」投直播间画面）：放量追投出待批卡",
    "· 铺底 100 6 画面（或视频关键词）：按铺底止损线跟踪",
    "· 叠投 100 2,2.5,3 短檐（或「画面」）：一次出多条放量卡（最多 6 条）",
    "· 重建 #15：按原参数出「关停 + 新建」两张卡（支持画面任务）",
    "· 控本 100 4.5 短檐：乘方看综合营销 ROI，全域看净 ROI。按成交出价用「控本 200 出价 30 短檐」",
    "· 起量 200 2 / 改起量 300 3 / 改起量预算 300 / 改起量时长 3 / 结束起量",
    "· 改起量或结束起量可在动作后加起量任务 ID；省略时须只有一条在调控",
    "· 单独出价 #24 30 / 搜索抢首屏 200 4.5（日预算、ROI）",
    "· 结束 #15 / 暂停 #15 / 开启 #15 / 改时长 #15 2 / 改ROI #15 4.5",
    "· 加预算 #24 200 / 改预算 #24 100 / 改出价 #24 30 / 改ROI 21.5",
    "审批：确认 Q1｜确认 Q1-Q3｜确认 Q1 Q3｜拒绝 Q1｜强关 Q1（「同意 Q1」也行；语音与不带单号的「好的」无效）",
])

_APPROVAL_HEAD = re.compile(r"^(确认|执行|拒绝|取消|强关|同意|批准|通过)(.*)$")
_APPROVAL_ALIAS = ("同意", "批准", "通过")            # 口语里的「确认」：必须带 Q 单号才算，单说「同意」不触发
_APPROVAL_SEP = re.compile(r"^[\s:,、]*")              # 动词与单号之间容忍的空白和分隔标点（已 NFKC）
_APPROVAL_AT = re.compile(r"^@\S+\s+")                  # 开头的「@昵称 」
_APPROVAL_WRAP = {"【": "】", "「": "」", "(": ")", "[": "]"}
_APPROVAL_ITEM = re.compile(r"^[Qq](\d+)(?:\s*([-~到至])\s*[Qq]?(\d+))?$")
_MARK_ADVICE = re.compile(r"^(采纳|不采纳)(?:\s+(\S+))?(?:\s+(.*))?$")
_TASK_REF = re.compile(r"^#?\d+$")                     # 任务参数的形状：#编号或数字 ID（真假由引擎核对）


class NotACommand(ValueError):
    """口令词后面跟的是口语（「关 这条」「放量 100元」）：这句不走快轨，交给参谋。"""


def _pct(value: Optional[float]) -> str:
    return f"{value * 100:.1f}%" if value is not None else "—"


def _stats_lines(title: str, stats: Dict[str, Any]) -> List[str]:
    lines = [f"【{title}】",
             f"总建议 {stats['total']}｜采纳 {stats['adopted']}｜拒绝 {stats['rejected']}"
             f"｜过期 {stats['expired']}｜执行未成 {stats['failed']}｜待反馈 {stats['pending']}",
             f"净采用率 {_pct(stats['net_rate'])}｜综合采用率 {_pct(stats['overall_rate'])}"]
    for kind, label in (("proposal", "出卡提案"), ("verbal", "口头建议")):
        sub = stats.get("by_kind", {}).get(kind)
        if sub:
            lines.append(f"· {label} {sub['total']} 条：净 {_pct(sub['net_rate'])} / 综合 {_pct(sub['overall_rate'])}")
    return lines


def _breakdown_lines(title: str, buckets: Dict[str, Dict[str, Any]]) -> List[str]:
    if not buckets:
        return []
    lines = [title]
    for name, sub in buckets.items():
        lines.append(f"· {name}：{sub['total']} 条（采纳 {sub['adopted']} / 拒绝 {sub['rejected']}"
                     f" / 过期 {sub['expired']} / 待反馈 {sub['pending']}）｜净 {_pct(sub['net_rate'])}"
                     f"｜综合 {_pct(sub['overall_rate'])}")
    return lines


def _adoption_report(store: Any, body: str, today: str) -> str:
    if store is None:
        return "建议台账未启用"
    arg = body[len("采用率"):].strip()
    if arg in ("", "今日"):
        today_stats = store.adoption_stats(day=today)
        all_stats = store.adoption_stats(day=None)
        lines = _stats_lines(f"参谋建议采用率 · 今日（{today}）", today_stats)
        lines += [""] + _stats_lines("累计汇总", all_stats)
        lines += _breakdown_lines("累计按模型对比：", all_stats.get("by_model", {}))
        return "\n".join(lines)
    if arg == "全部":
        all_stats = store.adoption_stats(day=None)
        lines = _stats_lines("参谋建议采用率 · 全部周期", all_stats)
        lines += _breakdown_lines("按模型对比：", all_stats.get("by_model", {}))
        lines += _breakdown_lines("按分类拆解：", all_stats.get("by_category", {}))
        return "\n".join(lines)
    if not re.fullmatch(r"\d{4}-\d{2}-\d{2}", arg):
        raise NotACommand(arg)
    day_stats = store.adoption_stats(day=arg)
    lines = _stats_lines(f"参谋建议采用率 · {arg}", day_stats)
    items = list(reversed(store.list_advice(day=arg, limit=20)))
    if items:
        status_words = {"pending": "待反馈", "adopted": "已采纳", "rejected": "未采纳",
                        "expired": "已过期", "failed": "执行未成"}
        lines.append("当日明细：")
        for item in items:
            linked = "、".join(item["plan_ids"]) or "口头"
            lines.append(f"· {item['advice_id']} [{status_words.get(item['status'], item['status'])}] {item['category']}"
                         f"｜{item['model'] or '未记录模型'}｜{item['summary']}（{linked}）")
    else:
        lines.append("当日无建议记录")
    return "\n".join(lines)


def _mark_verbal_advice(store: Any, body: str) -> Optional[str]:
    if not (body.startswith("采纳 ") or body.startswith("不采纳 ") or body in ("采纳", "不采纳")):
        return None
    match = _MARK_ADVICE.match(body)
    token = (match.group(2) or "").strip() if match else ""
    if not match or not token:
        raise ValueError("请写「采纳 A1 [原因]」或「不采纳 A1 [原因]」")
    aid = normalize_advice_id(token)
    if not aid:
        if re.fullmatch(r"[A-Za-z]?\d+", token):
            raise ValueError(f"认不出建议编号「{token[:20]}」：请写 A 开头编号，如「{match.group(1)} A1」")
        return None                             # 自然口语（如「采纳 刚才第一条建议」）交回 AI 参谋处理
    note = (match.group(3) or "").strip()
    row = store.get_advice(aid) if store is not None else None
    if row is None:
        return f"没有找到口头建议 {aid}，可发「采用率 全部」核对编号"
    if row["kind"] != "verbal":
        return (f"{row['advice_id']} 关联待批单 {'、'.join(row['plan_ids'])}，状态以实际审批结果为准，"
                "不能用采纳/不采纳覆盖")
    status = "adopted" if match.group(1) == "采纳" else "rejected"
    updated = store.mark_advice(aid, status, note=note)
    if updated is None:
        return "台账当前不可用，未修改"
    return f"已标记 {aid} 为「{match.group(1)}」" + (f"（{note}）" if note else "") + f"：{row['summary']}"


@dataclass
class FastResult:
    text: str
    plans: List[Dict[str, Any]] = field(default_factory=list)
    png_path: str = ""


def strip_prefix(text: str) -> str:
    value = str(text or "").strip()
    if value == "投":
        return ""
    if value.startswith("投") and len(value) > 1 and value[1] in " \t　":
        return value[1:].strip()
    return value


def normalize_command_body(text: str) -> str:
    """去掉 ``投 `` 前缀并归一化空白与全角字符；容忍「改 roi」「加 预算」「改 预算」等多打的空格。"""
    parts = unicodedata.normalize("NFKC", strip_prefix(text)).split()
    if len(parts) >= 2 and parts[0] in ("改", "加") and parts[1].casefold() in ("预算", "roi"):
        merged = "改ROI" if parts[1].casefold() == "roi" else f"{parts[0]}预算"
        return " ".join([merged, *parts[2:]])
    return " ".join(parts)


def command_target(text: str) -> tuple:
    """群指令、守护门和参谋使用同一份场景前缀。"""
    body = normalize_command_body(text)
    match = re.match(r"^(乘方|全域)\s*(?:(\d{6,24})\s+)?", body)
    if not match:
        return {}, body
    target = {"scene": "overall" if match[1] == "乘方" else "uni"}
    if match[2]:
        target["plan_id"] = match[2]
    return target, normalize_command_body(body[match.end():])


def parse_approval(text: str) -> Optional[Dict[str, Any]]:
    """整行解析显式审批码；不是审批格式返回 ``None``，是审批格式但编号非法返回带 ``error`` 的字典。

    容忍开头的「@昵称」「请」、整句括号包裹，以及动词与单号之间 0 个或多个空白 / 冒号 / 逗号 / 顿号；
    这些宽松写法必须紧跟 ``Q<数字>`` 才算审批，「确认一下数据」「取消叠投那条」之类仍交回参谋。多行消息一律不认。
    """
    raw = str(text or "").strip()
    if not raw or "\n" in raw:
        return None
    norm = unicodedata.normalize("NFKC", raw).strip().removesuffix("。").strip()
    loose = False
    at = _APPROVAL_AT.match(norm)
    if at:
        norm, loose = norm[at.end():], True
    if norm[:1] in _APPROVAL_WRAP and norm.endswith(_APPROVAL_WRAP[norm[0]]):
        norm, loose = norm[1:-1].strip().removesuffix("。").strip(), True
    if norm.startswith("请"):
        norm, loose = norm[1:], True
    match = _APPROVAL_HEAD.match(norm)
    if not match:
        return None
    verb, rest = match.group(1), match.group(2)
    if verb in _APPROVAL_ALIAS:
        verb, loose = "确认", True
    tail = rest[_APPROVAL_SEP.match(rest).end():].strip()
    if not re.match(r"[Qq]\d", tail):
        if loose or (rest and not rest[0].isspace()):
            return None                         # 没紧跟单号的口语交回参谋；只有「确认」「确认 xx」这类老格式回提示
        if not tail:
            return {"verb": verb, "error": f"「{verb}」后面要带单号，例如「{verb} Q1」或「{verb} Q1-Q3」"}
    numbers: List[int] = []
    for token in re.split(r"[\s,，、]+", tail):
        if not token:
            continue
        item = _APPROVAL_ITEM.match(token)
        if not item:
            return {"verb": verb, "error": f"认不出单号「{token[:20]}」：请写 Q1、Q1-Q3 或 Q1 Q3"}
        first = int(item.group(1))
        if item.group(2):
            last = int(item.group(3))
            if last < first:
                return {"verb": verb, "error": f"范围 {token} 不能倒序，请从小到大写"}
            if last - first + 1 > MAX_BATCH:
                return {"verb": verb, "error": f"单次最多处理 {MAX_BATCH} 张，{token} 超了"}
            numbers.extend(range(first, last + 1))
        else:
            numbers.append(first)
    unique = sorted(set(numbers))
    if not unique:
        return {"verb": verb, "error": "没有可处理的单号"}
    if len(unique) > MAX_BATCH:
        return {"verb": verb, "error": f"单次最多处理 {MAX_BATCH} 张，这次有 {len(unique)} 张"}
    return {"verb": verb, "numbers": unique, "plan_ids": [f"Q{n}" for n in unique],
            "force_close": verb == "强关"}


def _number(text: str, what: str) -> float:
    try:
        value = float(text)
    except ValueError:
        raise NotACommand(text) from None
    if value <= 0:
        raise ValueError(f"{what}要大于 0")
    return value


def _task(token: str) -> str:
    if not _TASK_REF.match(token):
        raise NotACommand(token)
    return token


def _video_param(token: str) -> Dict[str, Any]:
    value = token.strip()
    if not value:
        raise ValueError("缺视频 ID、标题关键词或「画面」")
    if value in ("画面", "直播间画面"):
        return {"material": "live"}
    return {"videos": [value]} if re.fullmatch(r"\d{4,24}", value) else {"video_keyword": value}


def _register(store: Any, plan: Dict[str, Any], group_id: str = "") -> None:
    if store is not None:
        store.register(plan, group_id=group_id, source=plan.get("source") or "fast")


def stack_plans(engine: Any, store: Any, budget: float, durations: List[float], video: str = "",
                source: str = "fast", videos: Optional[List[str]] = None,
                target: Optional[dict] = None) -> List[Dict[str, Any]]:
    """叠投：同一素材按多个时长各出一张放量追投卡。素材二选一：``video``（单个 ID / 标题关键词 / 「画面」）
    或 ``videos``（视频 ID 列表，每张卡都挂这一整组）。"""
    if not 1 <= len(durations) <= MAX_STACK:
        raise ValueError(f"叠投一次 1–{MAX_STACK} 条，这次有 {len(durations)} 条")
    video = str(video or "").strip()
    ids = [str(v).strip() for v in videos or [] if str(v).strip()]
    if bool(video) == bool(ids):
        raise ValueError("素材要传 video（单个视频 ID、标题关键词或「画面」）或 videos（视频 ID 列表）其中一个，不能都传也不能都不传")
    material = {"videos": ids} if ids else _video_param(video)
    target = target or {}
    plans = []
    for index, duration in enumerate(durations, 1):
        params = {"mode": "nobid", "budget": budget, "duration": duration, "stack": True,
                  "name_suffix": f"-{index}", **material, **target}
        plan = engine.prepare("heat_start", params, source=source)
        if index == 1:
            target = {"plan_id": plan["live_plan_id"], "scene": plan["scene"]}
            if "video_keyword" in material:
                material = {"videos": plan["videos"], "video_title": video}
        plans.append(plan)
    group_id = f"stack-{plans[0]['plan_id']}"
    for plan in plans:
        if store is not None:
            store.register(plan, group_id=group_id, source=source)
        plan["group_id"] = group_id
    return plans


def rebuild_plans(engine: Any, store: Any, ref: str, source: str = "fast", target: Optional[dict] = None) -> List[Dict[str, Any]]:
    spec = engine.inspect_task_for_rebuild(ref, **(target or {}))
    target = {"plan_id": spec["plan_id"], "scene": spec["scene"]}
    stop = engine.prepare("heat_stop", {"task": spec["task_id"], **target}, source=source)
    material = spec.get("material") or "video"
    params: Dict[str, Any] = {**target, "mode": "custom" if spec["mode"] != "nobid" else "nobid",
                              "budget": spec["budget_yuan"], "material": material,
                              "video_title": spec.get("video_title") or "",
                              "avoid_name": spec.get("name") or ""}
    if material != "live":
        params["videos"] = spec["video_ids"]
    if spec["mode"] == "nobid":
        params["duration"] = spec["duration_hours"]
        params["pudi"] = "铺底" in spec["name"]
    elif spec["mode"] == "custom_net_roi":
        params.update(goal="net-roi", roi=spec["target_roi"])
    else:
        params.update(goal="deal", bid=spec["bid_yuan"])
    start = engine.prepare("heat_start", params, source=source)
    if spec["scene"] == "overall" and (stop["preview_only"] or start["preview_only"]):
        raise ValueError("乘方重建包含尚未开放执行的试用操作，未登记关停或新建卡")
    group_id = f"rebuild-{stop['plan_id']}"
    _register(store, stop, group_id=group_id)
    _register(store, start, group_id=group_id)
    stop["group_id"] = start["group_id"] = group_id
    return [stop, start]


def _cards_text(plans: List[Dict[str, Any]], tail: str = "") -> str:
    parts = [p["card_text"] for p in plans]
    if len(plans) > 1:
        ids = " ".join(p["plan_id"] for p in plans)      # 逐张 prepare 期间别路可能插单，单号不一定连续，不写首尾区间
        parts.append(f"以上 {len(plans)} 张可一起回「确认 {ids}」按顺序执行。")
    if tail:
        parts.append(tail)
    return "\n\n".join(parts)


_STACK_PARAMS = re.compile(r"总预算 ¥([\d.]+)｜时长 ([\d.]+)h｜名称 (.+)")
_STACK_TARGET = re.compile(r"→ 视频 (\S+)|（(直播间画面)）")
_CARD_TTL = re.compile(r"（(\d+)分钟有效")
_CARD_BOILERPLATE = ("【待审批", "对象：", "参数：", "回复「")


def _stack_target(card: str) -> str:
    found = _STACK_TARGET.search(card)
    if not found:
        return ""
    if found.group(2):
        return found.group(2)
    ids = found.group(1).split(",")
    return "视频 " + "、".join(ids[:3]) + (f" 等 {len(ids)} 条" if len(ids) > 3 else "")


def _stack_card(items: List[Dict[str, Any]]) -> str:
    """同一叠投组的多张待批卡合成一条：概述一行、每张一行、末尾一句合批提示；
    卡里的警告 / 风控未过等行跟在各自那一行下面，不丢。"""
    first = items[0]["card_text"]
    params = _STACK_PARAMS.search(first)
    head = f"叠投 {len(items)} 条"
    scope = re.search(r"｜((?:乘方|全域)·大计划 \d+)$", first.splitlines()[0])
    detail = "，".join(x for x in (_stack_target(first), scope[1] if scope else "", f"每条预算 ¥{params.group(1)}" if params else "") if x)
    if params and scope:
        detail += f"，合计 ¥{float(params[1]) * len(items):g}"
    lines = [f"{head}：{detail}" if detail else head]
    for item in items:
        card = item["card_text"]
        found = _STACK_PARAMS.search(card)
        row = [item["plan_id"]] + ([f"时长 {found.group(2)}h", f"预算 ¥{found.group(1)}", found.group(3)] if found else [])
        lines.append("｜".join(row))
        lines += [line for line in card.splitlines()
                  if not line.startswith(_CARD_BOILERPLATE) and (not line.startswith("风控：") or "❌" in line)]
    numbers = [re.fullmatch(r"Q(\d+)", item["plan_id"]) for item in items]
    nums = [int(m.group(1)) for m in numbers if m]
    consecutive = len(nums) == len(items) and all(b - a == 1 for a, b in zip(nums, nums[1:]))
    ref = f"Q{nums[0]}-Q{nums[-1]}" if consecutive else " ".join(item["plan_id"] for item in items)
    ttl = _CARD_TTL.search(first)
    if not any("仅预览，试用操作" in item["card_text"] for item in items):
        lines.append(f"回复「确认 {ref}」全部执行，也可单张确认" + (f"；{ttl.group(1)} 分钟有效" if ttl else ""))
    return "\n".join(lines)


def cards_text(items: Sequence[Mapping[str, Any]]) -> str:
    """待批卡发群正文：同一叠投组（``group_id`` 以 ``stack-`` 开头、≥2 张）合并成一条摘要，其余卡原文。

    ``items`` 是带 ``plan_id`` / ``card_text`` / ``group_id`` 的 plan 或 store 行；快轨叠投口令和参谋出卡都走这里。"""
    stacks: Dict[str, List[Mapping[str, Any]]] = {}
    for item in items:
        group = item.get("group_id") or ""
        if group.startswith("stack-"):
            stacks.setdefault(group, []).append(item)
    parts, merged = [], set()
    for item in items:
        group = item.get("group_id") or ""
        if len(stacks.get(group, ())) < 2:
            parts.append(item["card_text"])
        elif group not in merged:
            merged.add(group)
            parts.append(_stack_card(stacks[group]))
    return "\n\n".join(parts)


def format_abort(plan_id: str, extra: Dict[str, Any], message: str) -> str:
    """退出码 41 按 ``abort_reason`` 渲染中文提示，绝不把超时写成刚新出单。"""
    reason = extra.get("abort_reason")
    if reason == "new_orders":
        return (f"⚠️ {plan_id} 刚新出单已拦截（{extra.get('baseline_orders')} → {extra.get('current_orders')} 单）。"
                f"确认要强关请发「强关 {plan_id}」")
    if reason == "read_too_slow":
        return (f"⚠️ {plan_id} 关前重读超时已拦截（耗时 {extra.get('elapsed_sec')}s > 上限 {extra.get('max_age_sec')}s，"
                f"不是新出单）。确认无误请发「强关 {plan_id}」")
    if reason == "status_changed":
        return f"⚠️ {plan_id} 任务状态已变为 {extra.get('current_status') or '未知'}，本次操作已拦截"
    if reason == "read_failed":
        return f"⚠️ {plan_id} 关前重读失败：{extra.get('detail') or '读不到成交数'}，已拦截"
    return f"⚠️ {plan_id} 关前重读拦截：{message}"


def handle_fast_command(engine: Any, store: Any, text: str, source: str = "fast") -> Optional[FastResult]:
    """识别并执行快轨口令；不是快轨口令返回 ``None``（交给 AI 参谋）。

    参数解析不了（口语）也返回 ``None``；参数能解析但越界（如预算 0、叠投 7 条）抛 ``ValueError``，
    引擎出单失败抛 ``EngineError``，都由调用方如实回群。"""
    try:
        return _fast_command(engine, store, text, source)
    except NotACommand:
        return None


def _fast_command(engine: Any, store: Any, text: str, source: str) -> Optional[FastResult]:
    target, body = command_target(text)
    if body in ("", "帮助", "help", "?"):              # body 已 NFKC，全角「？」在这里是半角
        return FastResult(HELP_TEXT)
    if body == "体检":
        report, code = engine.doctor()
        lines = [f"千川体检（退出码 {code}）：{'正常' if report['ok'] else '有异常'}",
                 f"· 调试 Chrome：{report['cdp_endpoint']}（{report['tab_status']}）",
                 f"· 账号归属：{'已核对' if report['account_verified'] else '未核对'}（尾号 {report['aavid_tail']}）",
                 f"· 写主机：{'是' if report['writer_host_ok'] else '否（只能查数）'}",
                 f"· 在投大计划：{report['live_plans_found']} 个"]
        lines += [f"· 问题：{p}" for p in report.get("problems") or []]
        return FastResult("\n".join(lines))
    if body in ("查数", "查数 实时"):
        snap = engine.snapshot(fresh=body.endswith("实时"), png="auto", **target)
        return FastResult(snap["summary_text"], png_path=snap.get("png_path") or "")
    if body == "状态":
        pending = store.pending() if store is not None else []
        ledger = engine.ledger()
        paused = engine.pause_path.exists()
        lines = [f"待审批 {len(pending)} 张：" + ("、".join(r["plan_id"] for r in pending) or "无"),
                 f"本场已用新增预算 ¥{ledger['session_added_budget_yuan']} / ¥{ledger['session_added_budget_cap_yuan']}"
                 f"｜今日已降 ROI {ledger['roi_drops_today']} 次",
                 f"写暂停：{'⚠️ 暂停中' if paused else '正常'}"]
        for row in pending[:5]:
            first_line = row["card_text"].splitlines()[0] if row["card_text"] else ""
            lines.append(f"· {row['plan_id']} {first_line}")
        return FastResult("\n".join(lines))
    if body == "采用率" or body.startswith("采用率 "):
        return FastResult(_adoption_report(store, body, engine.day()))
    marked = _mark_verbal_advice(store, body)
    if marked is not None:
        return FastResult(marked)

    parts = body.split()
    if not parts:
        return None
    cmd, args = parts[0], parts[1:]
    if cmd in ("放量", "铺底") and len(args) == 3:
        action = "heat_start"
        params = {"mode": "nobid", "budget": _number(args[0], "预算"), "duration": _number(args[1], "时长"),
                  "pudi": cmd == "铺底", **_video_param(args[2])}
    elif cmd == "叠投" and len(args) == 3:
        durations = [_number(x, "时长") for x in re.split(r"[,，、/]+", args[1]) if x.strip()]
        plans = stack_plans(engine, store, _number(args[0], "预算"), durations, args[2], source=source, target=target)
        return FastResult(cards_text(plans), plans=plans)
    elif cmd == "重建" and len(args) == 1:
        plans = rebuild_plans(engine, store, _task(args[0]), source=source, target=target)
        return FastResult(_cards_text(plans), plans=plans)
    elif cmd == "控本" and (len(args) == 3 or (len(args) == 4 and args[1] == "出价")):
        action = "heat_start"
        goal = ({"goal": "deal", "bid": _number(args[2], "成交出价")} if len(args) == 4 else
                {"goal": "net-roi", "roi": _number(args[1], "目标 ROI")})
        params = {"mode": "custom", "budget": _number(args[0], "预算"), **goal, **_video_param(args[-1])}
    elif cmd in ("起量", "一键起量") and len(args) == 2:
        action = "boost_start"
        params = {"budget": _number(args[0], "预算"), "duration": _number(args[1], "时长"),
                  "name": f"起量-{engine.now().strftime('%H%M')}", "target": "buy"}
    elif cmd in ("改起量", "改起量预算", "改起量时长"):
        keys = {"改起量": ("budget", "duration"), "改起量预算": ("budget",), "改起量时长": ("duration",)}[cmd]
        if len(args) not in (len(keys), len(keys) + 1):
            return None
        action = "boost_edit"
        params = {"task": args[0]} if len(args) > len(keys) else {}
        params.update({k: _number(v, cmd) for k, v in zip(keys, args[-len(keys):])})
    elif cmd == "结束起量" and len(args) <= 1:
        action, params = "boost_stop", ({"from": args[0]} if args else {})
    elif cmd in ("搜索抢首屏", "抢首屏") and len(args) == 2:
        action = "search_boost_start"
        params = {"budget": _number(args[0], "日预算"), "roi": _number(args[1], "目标 ROI"),
                  "name": f"搜索抢首屏-{engine.now().strftime('%H%M')}"}
    elif cmd in ("单独出价", "改出价") and len(args) == 2:
        action, params = "heat_bid", {"task": _task(args[0]), "to": _number(args[1], "成交出价")}
    elif cmd in ("关", "关停", "结束", "暂停", "开启") and len(args) == 1:
        action = "heat_switch" if cmd in ("暂停", "开启") else "heat_stop"
        params = {"task": _task(args[0])}
        if action == "heat_switch":
            params["to"] = "off" if cmd == "暂停" else "on"
    elif cmd in ("加预算", "改预算", "改时长", "改ROI") and len(args) == 2:
        action = "heat_edit"
        key = {"加预算": "add_budget", "改预算": "budget", "改时长": "duration", "改ROI": "roi"}[cmd]
        params = {"task": _task(args[0]), key: _number(args[1], cmd)}
    elif cmd == "改ROI" and len(args) == 1:
        action, params = "plan_roi", {"to": _number(args[0], "目标 ROI")}
    else:
        return None
    plan = engine.prepare(action, {**params, **target}, source=source)
    _register(store, plan)
    return FastResult(plan["card_text"], plans=[plan])


def _replayed(store: Any, plan_id: str, extra: Dict[str, Any]) -> str:
    """退出码 42（账本里已有这张单）：按账本 ``state`` 回话，只有核实成功才算已执行。"""
    state = extra.get("state")
    if state == "verified_success":
        store.mark(plan_id, "executed", extra)
        return f"· {plan_id} 此前已执行过，未重复写入"
    if state == "failed":
        store.mark(plan_id, "failed", extra)
        return f"❌ {plan_id} 上次执行没写出去，千川没有改动；这张单不能再用，需要的话重新出单"
    store.mark(plan_id, "uncertain", extra)                # claimed / uncertain：可能已写
    return f"⚠️ {plan_id} 上次执行结果不确定，不重复操作：请先到千川页面核对实际状态"


def execute_approval(engine: Any, store: Any, parsed: Dict[str, Any], approver_id: str) -> str:
    """按编号升序串行处理一批显式审批码，返回合并为 1 条的回执。"""
    verb = parsed["verb"]
    lines: List[str] = []
    stopped_groups: Dict[str, str] = {}
    for plan_id in parsed["plan_ids"]:
        row = store.get(plan_id) if store is not None else None
        if row is None:
            lines.append(f"· {plan_id} 不存在或没登记在直播待批库里")
            continue
        if row["status"] == "uncertain":
            lines.append(f"⚠️ {plan_id} 上次执行结果不确定，不重复操作：请先到千川页面核对实际状态")
            continue
        if row["status"] != "pending":
            lines.append(f"· {plan_id} 已处理（{row['status']}），不重复操作")
            continue
        group_id = row.get("group_id") or ""
        if group_id and group_id in stopped_groups:
            store.mark(plan_id, "skipped", {"why": stopped_groups[group_id]})
            reason = "未关停成功" if group_id.startswith("rebuild-") else "结果不确定"
            lines.append(f"⏭ {plan_id} 已跳过：同组 {stopped_groups[group_id]} {reason}")
            continue
        if verb in ("拒绝", "取消"):
            store.mark(plan_id, "rejected" if verb == "拒绝" else "cancelled")
            lines.append(f"已{verb} {plan_id}，不执行")
            continue
        if verb in ("确认", "执行", "强关") and group_id.startswith("rebuild-") and row["action"] != "heat_stop":
            stop_row = store.group_heat_stop(group_id) if store is not None else None
            if stop_row is not None and stop_row["status"] != "executed":
                stop_id, stop_status = stop_row["plan_id"], stop_row["status"]
                if stop_status == "pending":
                    lines.append(f"⏸ {plan_id} 暂不执行：同组关停单 {stop_id} 仍待审批，请先回「确认 {stop_id}」"
                                 f"关停原任务（{plan_id} 保留待批；若不再新建请回「拒绝 {plan_id}」）")
                else:
                    store.mark(plan_id, "skipped", {"why": f"同组关停单 {stop_id} 状态为 {stop_status}，原任务未关停成功"})
                    lines.append(f"⛔ {plan_id} 已拦截不执行：同组关停单 {stop_id} 状态为 {stop_status}，"
                                 f"原任务未关停成功，不允许误建（如需重建请重新发「重建」口令）")
                continue
        try:
            done = engine.commit(plan_id, row["digest"], approver_id, force_close=bool(parsed.get("force_close")))
        except Exception as e:
            code = getattr(e, "code", 1)
            extra = getattr(e, "extra", {}) or {}
            message = clean_terminal(str(e))[:160]
            if code == 41:
                lines.append(format_abort(plan_id, extra, message))
                if group_id:
                    stopped_groups[group_id] = plan_id
            elif code == 42:
                lines.append(_replayed(store, plan_id, extra))
            elif extra.get("state") == "uncertain":
                store.mark(plan_id, "uncertain", extra)
                lines.append(extra.get("receipt") or message)
                if group_id:
                    stopped_groups[group_id] = plan_id
            else:
                store.mark(plan_id, "failed", {"code": code, "error": message})
                lines.append(f"❌ {plan_id} 未执行成（{code}）：{message}")
                if group_id and row["action"] == "heat_stop":
                    stopped_groups[group_id] = plan_id
            continue
        store.mark(plan_id, "executed", done)
        lines.append(done["receipt"])            # 回执自己带 ✅（qc_engine._receipt），这里不再加
    if store is not None and hasattr(store, "sync_proposal_advice"):
        store.sync_proposal_advice()
    return "\n".join(lines)
