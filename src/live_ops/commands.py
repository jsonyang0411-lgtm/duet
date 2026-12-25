"""LiveOps v2 的快轨口令与显式审批协议（纯代码，零 LLM）。

- 直播专属群内可省略 ``投 `` 前缀；``叠投`` 一次最多 6 条，``重建`` 生成「关停 + 新建」同组待批卡。
- 审批只认整行显式审批码（``确认/执行/拒绝/取消/强关 Q1``、``Q1-Q6``、``Q1 Q3``，单次上限 20 张），
  严禁裸单字、模糊词与语音；批量确认按编号升序串行 ``commit``，同组关停失败或被 41 拦截时自动中止后续新建。
"""

from __future__ import annotations

import json
import math
from contextlib import nullcontext
import re
import unicodedata
from dataclasses import dataclass, field
from decimal import Decimal
from typing import Any, Dict, List, Mapping, Optional, Sequence, Tuple, Union


from . import trace
from .store import normalize_advice_id

MAX_STACK = 6
MAX_BATCH = 20

HELP_TEXT = "\n".join([
    "直播快轨口令（可直接发，也可加「投 」前缀）：",
    "· 查数 / 查数 实时：三表战报 + 长图",
    "· 体检：千川端口、账号、在投大计划",
    "· 状态：待批单、已核实与待复核预算、剩余额度",
    "· 复核 Q89：只读核对新建追投。确认未创建后发「重新审批 Q89」申请新卡",
    "· 采用率 / 采用率 全部 / 采用率 2026-12-12：参谋建议采用率与按模型对比",
    "· 采纳 A1 [原因] / 不采纳 A1 [原因]：回填口头建议结果",
    "· 可在口令前写「乘方」或「全域」，同场景多计划再带大计划 ID",
    "· 放量 100 1.5 短檐（或「画面」投直播间画面）：放量追投出待批卡",
    "· 铺底 100 6 画面（或视频关键词）：按铺底止损线跟踪",
    "· 叠投 100 2,2.5,3 短檐（或「画面」）：一次出多条放量卡（最多 6 条）",
    "· 叠投 150-1.5 200-2 250-2.5 短檐：每条分别写「预算（元）-时长（小时）」",
    "· 重建 #15 #16：全部旧任务关停成功后才能按原参数新建（支持画面）",
    "· 控本 100 4.5 短檐：乘方看综合营销 ROI，全域看净 ROI。按成交出价用「控本 200 出价 30 短檐」",
    "· 起量 200 2 / 改起量 300 3 / 改起量预算 300 / 改起量时长 3 / 暂停起量 / 结束起量",
    "· 改起量、暂停起量或结束起量可在动作后加起量任务 ID；省略时须只有一条在调控",
    "· 单独出价 #24 30 / 搜索抢首屏 200 4.5（日预算、ROI）",
    "· 结束 #15 / 暂停 #15 / 开启 #15 / 改时长 #15 2 / 改ROI #15 4.5",
    "· 改素材 #24 视频ID1,视频ID2（完整替换） / 改素材 #24 唯一标题关键词",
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


class RequestError(ValueError):
    def __init__(self, message, category="input", **details):
        super().__init__(message)
        self.extra = dict(category=category, summary=message, write_started=False, **details)


def preview_error(exc):
    failure = trace.failure(exc)
    title = {"budget": "预算风控", "risk": "风控拦截", "input": "输入校验", "target": "目标匹配",
             "command": "网络或命令异常", "parse": "结果解析失败", "refused": "平台明确拒绝"}
    tier = f"第 {failure['tier']} 条" if failure.get("tier") else ""
    return (f"{tier}{title.get(failure['category'], '原因未知')}：{failure['summary']}。"
            "本次仅预览，未写入，无需退款、回滚或补投。请核对后重新预览。")


def budget_text(engine, store, cards=()):
    ledger = engine.ledger()
    pending = store.forecast(ledger, cards, account=engine.account_digest())
    cap = ledger["session_added_budget_cap_yuan"]
    left = cap - ledger["session_added_budget_yuan"]
    def yuan(value):
        return "¥" + f"{value:.2f}".rstrip("0").rstrip(".")
    return (f"本场额度 {yuan(cap)}｜已核实 {yuan(ledger['verified_yuan'])}｜待复核占用 {yuan(ledger['uncertain_yuan'])}"
            f"｜待审批 {yuan(pending) if pending is not None else '待核对'}｜当前可用 {yuan(left)}"
            f"｜若全部执行预计可用 {yuan(left-pending) if pending is not None else '待核对'}")


def budget_inquiry(engine, store, body):
    """仅回答机器人的新增额度。计划余额、平台消耗或调价建议仍交给参谋。"""
    parts = re.split(r"[,、?。!]+", body.replace(" ", "").strip(",、?。!"))
    if not all(re.fullmatch(
            r"(?:请问|帮我查一下|查一下|看一下|查下|看下|查)?(?:现在|当前|本场|这场|机器人){0,2}"
            r"(?:(?:还(?:能|可以)(?:追加|新增|加|投)多少(?:预算|额度)?)"
            r"|(?:(?:还剩|剩余|可用)(?:多少)?(?:预算|额度)(?:还有|还剩|有|是)?(?:多少)?)"
            r"|(?:(?:预算|额度)(?:还剩|剩余|还有|还可用|还能追加)多少)"
            r"|(?:(?:放量)?(?:单条|本场)?(?:预算|额度)?上限(?:是|有)?(?:多少)?))"
            r"(?:元|钱)?(?:呢)?", part) for part in parts):
        return ""
    try:
        cap = engine.limits["budgets"]["single_nobid_max_yuan"]
        return f"机器人放量单条上限 ¥{cap:g}\n" + budget_text(engine, store)
    except (OSError, ValueError, KeyError, TypeError):
        return "本轮未能核对配置或账本，未出卡、未执行。请发「状态」核对。"


def add_forecast(engine, store, plans):
    if store is None or not any(p.get("budget_delta_yuan", 0) > 0 for p in plans):
        return
    line = budget_text(engine, store, plans)
    for plan in plans:
        if plan.get("budget_delta_yuan", 0) > 0:
            plan["card_text"] += "\n" + line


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
                     f" / 过期 {sub['expired']} / 执行未成 {sub['failed']} / 待反馈 {sub['pending']}）｜净 {_pct(sub['net_rate'])}"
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
        raise RequestError("请写「采纳 A1 [原因]」或「不采纳 A1 [原因]」")
    aid = normalize_advice_id(token)
    if not aid:
        if re.fullmatch(r"[A-Za-z]?\d+", token):
            raise RequestError(f"认不出建议编号：请写 A 开头编号，如「{match.group(1)} A1」")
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


def requested_edit(text: str) -> str:
    """限定修改字段时，按动作后的字段判断，避免把「这条素材」当成换素材。"""
    _, body = command_target(text)
    match = re.search(r"(?:只|仅|改为|改成|,)\s*(?:加|改|调(?:整)?)(?:一下)?(预算|时长|出价|素材)", body)
    return match[1] if match else ""


# 只识别直接修饰“画面”的否定词；“告别画面”“识别画面”等标题不能误判。
_ROOM_VERB = r"(?:再|把|给我?|帮我|直接|自动|先|考虑|选择?|做|用|放量|加投|补投|投|上|开|[这那](?:个|条|场)?)"
_ROOM_VETO = re.compile(
    r"(?:不(?:要|用|准|许|必|能|想|需要|是|该)?|取消|禁止|无需|(?<![\u4e00-\u9fff])别"
    rf"|(?:先|请|就|都|千万|还是|暂时|再)别|别(?=\s*{_ROOM_VERB}))"
    rf"\s*(?:{_ROOM_VERB}\s*)*(?:直播间)?画面(?:\s*(?:补投|加投|放量))?"
    rf"|(?:直播间)?画面\s*(?:先|暂时)?(?:不要|不用|不该|不是|取消|别|禁止|无需|不)\s*(?:{_ROOM_VERB}\s*)*(?=\W|$|了|吧)")


def explicit_video_pairs(body: str) -> List[Tuple[float, float]]:
    """只放行完整的“否定画面，给指定素材放量”两句，后续仍要核对素材归属。"""
    parts = re.split(r"[,;。]", body, maxsplit=1)
    if len(parts) != 2 or not _ROOM_VETO.fullmatch(parts[0].strip()):
        return []
    match = re.fullmatch(r"(?:只|改|换|再)?给\s*(?:素材|视频)\s*(?:ID|编号)?\s*[0-9]{4,24}"
                         r"\s*(?:放量|补投|加投)\s*(.+)", parts[1].strip(" 。!"), re.I)
    if not match:
        return []
    tiers = re.sub(r"\s*[-—–]\s*", "-", match[1])
    single = _STACK_PAIR.fullmatch(tiers)
    pairs = [(float(single[1]), float(single[2]))] if single else _pair_values(tiers)
    try:
        _check_stack_values(pairs)
    except RequestError:
        return []
    return pairs


def request_kind(text: str) -> str:
    """审批另走整句口令。快轨与参谋共用同一判断，避免否定词被当作素材关键词。"""
    _, body = command_target(text)
    if _ROOM_VETO.search(body):
        return "heat_start" if explicit_video_pairs(body) else "analysis"
    if re.search(r"额度|上限", body) and re.search(r"改|调|提|升|放开|更新|增加|变了", body):
        return "limits"
    if re.search(r"(?:别|不(?:要|用|必|准|许)?|无需|禁止|取消|没让你)\s*(?:再|给我|自动|直接|急着|主动|先|给这条)?\s*"
                 r"(?:出卡|出单|生成|提案|操作|动|重建|投|开|建|加|补|改|调整|跑(?!快)|上|下单)"
                 r"|先等等|等一下再|先等下|算了|只读|仅供参考|暂缓|先不做|暂不处理|不做任何|不能(?:关|停|结束|投|改|执行|出卡)|暂时不用", body):
        return "analysis"
    if re.search(r"\?|[吗么][。! ]*$|请问|要不要|可不可以|行不行|是否|值不值|该不该|能不能|怎么样|合适不|可行不"
                 r"|怎么|为什么|如果|假如|假设|能否|有没有|会不会|多少|你觉得|建议不建议|想问|合不合适|好不好|行吗|如何|是不是|可否|划算不|没问题吧|有必要|需要不需要", body):
        return "consult"
    if re.search(r"只(?:是|想)?(?:看|问|算|分析|讨论|咨询|复盘|了解)|(?:仅|先)(?:讨论|咨询)|先观察|先观望", body):
        return "analysis"
    if re.search(r"分析|讨论|咨询|建议|复盘|评估|算一下|算算|看下|看看|看一下|看盘|查一下|给个方案|考虑一下|预估|研究一下"
                 r"|(?:不(?:要|用)?|别|禁止)\s*(?:直接|自动)?执行", body) and not re.search(
                     r"出(?:审批|待批)?卡(?!方案|逻辑|流程|条件|规则)|(?:请|直接|帮我|给我|先|只)出单|生成.*卡", body):
        return "analysis"
    if re.search(r"(?:别|不(?:要|用|准|必|许)?|无需|禁止)\s*(?:再|给我|直接|自动)?\s*(?:关|停|结束|撤)", body):
        field = requested_edit(body)
        if field:
            return "heat_bid" if field == "出价" else "heat_edit"
        return "analysis"
    if re.fullmatch(r"(?:好的?|收到|同意|确认|执行|都上吧|试一下|试试|可以|没问题|[Qq]\d+)[。!]*", body) or re.search(
            r"(?:确认|同意|执行|批准|强关|取消|拒绝)\s*(?:一下)?\s*[Qq]\d", body):
        return "analysis"
    closing = re.search(r"关掉|关了|关停|全关|都关|结束|停掉|先关|先停|(?:^| )关(?:$| |#)|(?:这|那)(?:条|几条)关", body)
    if closing and re.search(r"独立|无关|另外(?:再)?(?:加|投|开|新建).*(?:其他|别的|另一)", body):
        return "general"
    if re.search(r"重建|重开|重投|重新(?:给|建|开|投|上|跑|来)|先停.*再(?:开|投|建)", body) or (
            closing and re.search(r"新建|再(?:按.*)?(?:投|开|给|建|跑)|开新|建新|换成|另(?:外)?(?:加|投|开|建)", body)):
        return "rebuild"
    if closing and not re.search(r"起量|加热|抢首屏", body):
        return "heat_stop"
    if re.search(r"(?:只|仅)(?:改|调|加)", body) and (field := requested_edit(body)):
        return "heat_bid" if field == "出价" else "heat_edit"
    if re.fullmatch(r"大计划\s*(?:微调\s*[*×]\s*1\.\d+|(?:再)?(?:调高|上调|提升|提一手)\s*\d+(?:\.\d+)?%)", body):
        return "plan_roi"
    if re.search(r"给多|多给|再给|再补|加投|补投", body):
        return "heat_start"
    return "general"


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
            return {"verb": verb, "error": f"认不出单号：请写 Q1、Q1-Q3 或 Q1 Q3"}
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
    if not math.isfinite(value) or value <= 0:
        raise RequestError(f"{what}要大于 0")
    return value


def _task(token: str) -> str:
    if not _TASK_REF.match(token):
        raise NotACommand(token)
    return token


def _task_refs(engine, args):
    refs = [_task(t) for t in re.split(r"[,、\s]+", " ".join(args))]
    return list(dict.fromkeys(engine.task_id(t) for t in refs))


def _video_param(token: str) -> Dict[str, Any]:
    value = token.strip()
    if not value:
        raise RequestError("缺视频 ID、标题关键词或「画面」")
    if value in ("画面", "直播间画面"):
        return {"material": "live"}
    return {"videos": [value]} if re.fullmatch(r"\d{4,24}", value) else {"video_keyword": value}


def _register(store: Any, plan: Dict[str, Any], group_id: str = "") -> None:
    if store is not None:
        store.register(plan, group_id=group_id, source=plan.get("source") or "fast")


_STACK_PAIR = re.compile(r"(\d+(?:\.\d+)?)元?[-—–](\d+(?:\.\d+)?)(?:小时|[hH])?")
_STACK_COUNT = re.compile(r"(?<!\d)(?:(?:再?补|给多|多给|再给|再加|加)\s*)?([1-6一二两三四五六])\s*条(?:放量)?")
_CHINESE_COUNT = str.maketrans("一二两三四五六", "1223456")


_STACK_PREFIX = re.compile(r"^(?:(?:这条|这个|刚才那条)(?:素材|视频)?|然后(?:再)?给(?:我)?|再给(?:我)?|"
                           r"给多|多给|再补|再加|叠投|放量|帮我|给我|请|再来)\s*[,、: ]*")
_STACK_ROOM = re.compile(r"(?:放量(?:直播间)?画面|(?:直播间)?画面放量)[- ,]*(\d+(?:\.\d+)?)元?预算[, ]*"
                         r"([1-6一二两三四五六])条[, ]*分别(?:为|是)?\s*(\d+(?:\.\d+)?(?:\s*[-、,]\s*\d+(?:\.\d+)?)+)\s*小时")


def _pair_values(text: str) -> List[Tuple[float, float]]:
    """只认完整的多组「元-小时」，不可把日期、修正说明中的部分数字拼成预算。"""
    text = re.sub(r"\s*[-—–]\s*", "-", text.strip())
    parts = re.split(r"\s*[,、;/]\s*|\s+", text)
    if len(parts) < 2:
        return []
    pairs = []
    for part in parts:
        match = _STACK_PAIR.fullmatch(part)
        if not match:
            return []
        pairs.append((float(match[1]), float(match[2])))
    return pairs


def _check_stack_values(pairs: List[Tuple[float, float]]) -> None:
    if not 1 <= len(pairs) <= MAX_STACK:
        raise RequestError(f"叠投一次 1–{MAX_STACK} 条，这次有 {len(pairs)} 条")
    for i, (amount, hours) in enumerate(pairs, 1):
        if (type(amount) not in (int, float) or not 100 <= amount < math.inf
                or round(amount, 2) != amount):
            raise RequestError(f"叠投第 {i} 条预算至少 100 元，最多两位小数")
        if type(hours) not in (int, float) or not 0.5 <= hours <= 24 or hours % 0.5:
            raise RequestError(f"叠投第 {i} 条时长应为 0.5–24 小时，按 0.5 小时步进")


def parse_stack_pairs(text: str) -> List[Tuple[float, float]]:
    """给参谋提取整句的叠投参数。明确的条数必须与档位数一致，未指定的素材由参谋核实。"""
    _, body = command_target(text)
    body = body.strip(" ,、。")
    room = _STACK_ROOM.fullmatch(body)
    if room:
        hours = re.split(r"\s*[-、,]\s*", room[3])
        body = room[2] + "条 " + " ".join(f"{room[1]}-{h}" for h in hours)
    body = re.sub(r"[, ]*(?:各一条|各1条)$", "", body)
    body = re.sub(r"(\d+(?:\.\d+)?)\s*元\s*跑\s*(\d+(?:\.\d+)?)\s*小时", r"\1-\2h", body)
    body = re.sub(r"\s*\+\s*", " ", body)
    while prefix := _STACK_PREFIX.match(body):
        body = body[prefix.end():]
    count = _STACK_COUNT.search(body)
    if count:
        if count.start() and count.end() < len(body):
            return []
        body = (body[:count.start()] + body[count.end():]).strip(" ,、。")
    pairs = _pair_values(body)
    if count and int(count[1].translate(_CHINESE_COUNT)) != len(pairs):
        return []
    try:
        _check_stack_values(pairs)
    except ValueError:
        return []
    return pairs


def stack_plans(engine: Any, store: Any, budget: Union[float, List[float]], durations: List[float], video: str = "",
                source: str = "fast", videos: Optional[List[str]] = None,
                target: Optional[dict] = None) -> List[Dict[str, Any]]:
    """同一素材按多档时长出一组卡。单个预算应用于每条，预算列表与时长一一对应。"""
    budgets = budget if isinstance(budget, list) else [budget] * len(durations)
    if len(budgets) != len(durations):
        raise RequestError("叠投的预算和时长数量必须一致")
    pairs = list(zip(budgets, durations))
    _check_stack_values(pairs)
    video = str(video or "").strip()
    ids = [str(v).strip() for v in videos or [] if str(v).strip()]
    if bool(video) == bool(ids):
        raise RequestError("素材要传 video（单个视频 ID、标题关键词或「画面」）或 videos（视频 ID 列表）其中一个，不能都传也不能都不传")
    if store is not None:
        failures = []
        for i, amount in enumerate(budgets, 1):
            check = engine.check_single("single_nobid_max_yuan", amount)
            if not check["passed"]:
                failures.append(f"第 {i} 条 " + check["detail"])
        group_check = engine.check_session(sum(budgets))
        if not group_check["passed"]:
            failures.append("整组" + group_check["detail"])
        if failures:
            raise RequestError("叠投超出预算限制，未出卡：" + "；".join(failures), "budget")
    material = {"videos": ids} if ids else _video_param(video)
    target = target or {}
    if store is not None:
        # 仅标记预览中断的组。原话重发时不为已成功的档位再发一轮卡。
        fingerprint = engine.plan_digest({"account": engine.account_digest(), "day": engine.day(),
                                          "target": target, "material": material,
                                          "pairs": [(float(b), float(d)) for b, d in pairs]})
        partial_group = "stack-partial-" + fingerprint.split(":")[1]
        prior = [row for row in store.group_items(partial_group)
                 if row["status"] in ("executed", "uncertain")
                 or row["status"] == "pending" and row["expires_ts"] >= store.now()]
        if prior:
            ids_text = "、".join(row["plan_id"] for row in prior)
            missing = next((line.split("。")[0] for line in prior[-1]["card_text"].splitlines()
                            if line.startswith("缺少")), "请核对缺失档位")
            raise RequestError(f"已有 {ids_text}，{missing}，请只申请缺失档位", "risk")
    plans = []
    parallel = (engine.prepare_stack(pairs, material, target, source)
                if len(pairs) > 1 and callable(getattr(getattr(engine, "runner", None), "preview_stack", None)) else None)
    for index, (amount, duration) in enumerate(pairs, 1):
        params = {"mode": "nobid", "budget": amount, "duration": duration, "stack": True,
                  "name_suffix": f"-{index}", **material, **target}
        try:
            plan = next(parallel) if parallel is not None else engine.prepare("heat_start", params, source=source)
        except Exception as exc:
            failure = trace.failure(exc)
            if failure["category"] == "target" or not plans:
                if hasattr(exc, "extra"):
                    exc.extra["tier"] = index
                raise
            # 同一场景已验证成功的档位保留原卡，不自动重跑整组。
            missing = "、".join(f"第 {i} 条 {b:g} 元×{h:g}h" for i, (b,h) in enumerate(pairs[index-1:], index))
            plans[-1]["missing"] = f"缺少{missing}。{preview_error(exc)}只需重新申请缺失档位。"
            trace.event("partial", ok=False, tier=index, **{k:v for k,v in failure.items() if k != "tier"})
            break
        if index == 1:
            target = {"plan_id": plan["live_plan_id"], "scene": plan["scene"]}
            if "video_keyword" in material:
                material = {"videos": plan["videos"], "video_title": video}
        plans.append(plan)
    group_id = f"stack-{plans[0]['plan_id']}"
    add_forecast(engine, store, plans)
    if plans[-1].get("missing"):
        if store is not None:
            group_id = partial_group
        plans[-1]["card_text"] += "\n" + plans[-1]["missing"]
    for plan in plans:
        if store is not None:
            store.register(plan, group_id=group_id, source=source)
        plan["group_id"] = group_id
    return plans


def _rebuild_params(spec, changes):
    material = spec["material"]
    params = {"plan_id": spec["plan_id"], "scene": spec["scene"],
              "mode": "custom" if spec["mode"] != "nobid" else "nobid",
              "budget": spec["budget_yuan"], "material": material,
              "video_title": spec["video_title"], "avoid_name": spec["name"]}
    if material != "live":
        params["videos"] = spec["video_ids"]
    if spec["mode"] == "nobid":
        params.update(duration=spec["duration_hours"], pudi="铺底" in spec["name"])
    elif spec["mode"] == "custom_net_roi":
        params.update(goal="net-roi", roi=spec["target_roi"])
    else:
        params.update(goal="deal", bid=spec["bid_yuan"])
    for key, value in changes.items():
        if key not in ("budget", "duration", "bid", "roi") or key not in params or type(value) not in (float, int):
            raise RequestError("重建只能修改原模式支持的预算、时长、出价或 ROI，请核对")
        params[key] = value
    if params["mode"] == "nobid":
        _check_stack_values([(params["budget"], params["duration"])])
    return params


def rebuild_plans(engine, store, ref, source="fast", target=None, changes=None):
    """同一轮重建用一张批量关停卡。全部预览成功后才登记，所有新卡都依赖整张关停卡。"""
    refs = ref if isinstance(ref, list) else [ref]
    ids = list(dict.fromkeys(engine.task_id(t) for t in refs))
    if not 1 <= len(ids) <= MAX_STACK:
        raise RequestError(f"一次可重建 1–{MAX_STACK} 个不同的任务")
    specs = engine.rebuild_specs(ids, **(target or {}))
    target = {"plan_id": specs[0]["plan_id"], "scene": specs[0]["scene"]}
    params = [_rebuild_params(spec, changes or {}) for spec in specs]
    budget = engine.check_session(sum(p["budget"] for p in params))
    if not budget["passed"]:
        raise RequestError("重建整组" + budget["detail"], "budget")
    stop = engine.prepare("heat_stop", {"task": ids, **target}, source=source)
    required = {"plan_id": stop["plan_id"], "digest": stop["digest"], "tasks": ids}
    plans = [stop] + [engine.prepare("heat_start", p, source=source, requires_stop=required) for p in params]
    if any(p["preview_only"] for p in plans):
        raise RequestError("重建包含尚未开放执行的试用操作，未登记关停或新建卡")
    group_id = f"rebuild-{stop['plan_id']}"
    add_forecast(engine, store, plans)
    for plan in plans:
        plan["group_id"] = group_id
        _register(store, plan, group_id=group_id)
    return plans


def _cards_text(plans: List[Dict[str, Any]], tail: str = "") -> str:
    parts = [p["card_text"] for p in plans]
    if len(plans) > 1:
        ids = " ".join(p["plan_id"] for p in plans)      # 逐张 prepare 期间别路可能插单，单号不一定连续，不写首尾区间
        parts.append(f"以上 {len(plans)} 张可一起回「确认 {ids}」按顺序执行。")
    if tail:
        parts.append(tail)
    return "\n\n".join(parts)


_STACK_PARAMS = re.compile(r"总预算 ¥(\d+(?:\.\d+)?)｜时长 (\d+(?:\.\d+)?)h｜名称 (.+)")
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
    params = [_STACK_PARAMS.search(item["card_text"]) for item in items]
    head = f"叠投 {len(items)} 条"
    scope = re.search(r"｜((?:乘方|全域)·大计划 \d+)$", first.splitlines()[0])
    details = [_stack_target(first), scope[1] if scope else ""]
    if all(params):
        amounts = [Decimal(p[1]) for p in params]
        if len(set(amounts)) == 1:
            details.append(f"每条预算 ¥{amounts[0]}")
        details.append(f"合计 ¥{sum(amounts)}")
    detail = "，".join(x for x in details if x)
    overview = next((x for x in first.splitlines() if x.startswith("本场额度 ")), "")
    limit = re.search(r"单条 ¥[0-9.]+ ≤ (¥[0-9.]+)", first)
    if limit:
        detail += "｜单条上限 " + limit[1]
    if overview:
        detail += "｜待审批｜" + overview
    lines = [f"{head}：{detail}" if detail else head]
    for item, found in zip(items, params):
        card = item["card_text"]
        row = [item["plan_id"]] + ([f"时长 {found.group(2)}h", f"预算 ¥{found.group(1)}", found.group(3)] if found else [])
        lines.append("｜".join(row))
        lines += [line for line in card.splitlines()
                  if not line.startswith((*_CARD_BOILERPLATE, "本场额度 ")) and (not line.startswith("风控：") or "❌" in line)]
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
        with engine.preview_turn() if hasattr(engine, "preview_turn") else nullcontext():
            return _fast_command(engine, store, text, source)
    except NotACommand:
        return None


READ_COMMANDS = ("查数", "查数 实时", "体检")
_REALTIME_ALIASES = ("查数实时", "实时查数")
VIDEO_RANK = re.compile(
    r"(?:请|帮我|给我)?(?:只|仅)?(?:看一下|查一下|看看|看下|查下|查看|看|查|列出|排一下|排)?"
    r"(?:当前|现在|本场|最新|实时)?(?:素材视频|视频素材|视频|素材)(?:的)?(?:按)?(?:成交(?:单量|订单|单数)?|出单)"
    r"(?:排行榜|排名|排行|榜单|榜|排序)(?: ?(?:最新|实时))?[?。!]*")


def standalone_read(body: str) -> bool:
    """口语查数和素材排名须先排除图片、引用和合句，再分流到只读线程。"""
    return body in _REALTIME_ALIASES or VIDEO_RANK.fullmatch(body) is not None


def read_command(engine, target, body):
    """只读线程只接受这些独立查询，不转发审批、预览或带上下文的对话。"""
    if body == "体检":
        report, code = engine.doctor()
        lines = [f"千川体检（退出码 {code}）：{'正常' if report['ok'] else '有异常'}",
                 f"· 调试 Chrome：{report['cdp_endpoint']}（{report['tab_status']}）",
                 f"· 账号归属：{'已核对' if report['account_verified'] else '未核对'}（尾号 {report['aavid_tail']}）",
                 f"· 写主机：{'是' if report['writer_host_ok'] else '否（只能查数）'}",
                 f"· 在投大计划：{report['live_plans_found']} 个"]
        lines += [f"· 问题：{p}" for p in report.get("problems") or []]
        return FastResult("\n".join(lines))
    if body in ("查数", "查数 实时") or body in _REALTIME_ALIASES:
        snap = engine.snapshot(fresh=body != "查数", png="auto", **target)
        return FastResult(snap["summary_text"], png_path=snap.get("png_path") or "")
    if VIDEO_RANK.fullmatch(body):
        snap = engine.video_snapshot(fresh="实时" in body or "最新" in body, **target)
        source = snap.get("cache_source")
        if snap.get("from_cache") or source in ("dashboard", "engine"):
            origin = {"dashboard": "看板缓存", "engine": "引擎缓存"}.get(source, "缓存")
        else:
            origin = "实时直查" if snap.get("from_cache") is False or source == "live" else "来源未知"
        stamp = f"{origin}｜{snap.get('snapshot_at') or '读数时间未知'}"
        rows = []
        for row in snap["videos"]:
            n = row.get("orders") if isinstance(row, dict) else None
            if type(n) in (int, float) and n >= 0 and math.isfinite(n):
                rows.append(row)
        if not rows:
            return FastResult(f"未读到素材成交单数，无法排名。\n{stamp}")
        rows.sort(key=lambda row: row["orders"], reverse=True)
        lines = [f"大计划 {snap['plan']['id']}｜素材成交前 {min(10, len(rows))} 条", stamp]
        for i, row in enumerate(rows[:10], 1):
            title = " ".join((row.get("title") or "").split())[:32]
            lines.append(f"{i}. {row['orders']:g} 单｜{row['material_id']} {title}".strip())
        if len(rows) < len(snap["videos"]):
            lines.append(f"另有 {len(snap['videos'])-len(rows)} 条未读到成交单数，未计入排名。")
        return FastResult("\n".join(lines))
    raise RequestError("不支持的只读查询")


def _fast_command(engine: Any, store: Any, text: str, source: str) -> Optional[FastResult]:
    target, body = command_target(text)
    if body in ("", "帮助", "help", "?"):              # body 已 NFKC，全角「？」在这里是半角
        return FastResult(HELP_TEXT)
    if body in READ_COMMANDS:
        return read_command(engine, target, body)
    review = re.fullmatch(r"(复核|重新审批)\s*[Qq]([0-9]{1,12})", body)
    if review:
        pid = f"Q{int(review[2])}"
        row = store.get(pid)
        if not row or row["action"] != "heat_start":
            return FastResult(f"{pid} 没有新建追投审批记录。"+valid_cards(store))
        trace.event("review_request", plan_id=pid)
        if review[1] == "复核":
            message = review_receipt(engine, store, pid)
            return FastResult(message)
        new = engine.reapprove(pid, store)
        if new["status"] != "pending":
            return FastResult(f"{pid} 已关联 {new['plan_id']}，请核对该卡的处理结果")
        return FastResult(new["card_text"]+"\n"+budget_text(engine, store), plans=[new])
    if body == "状态":
        pending = store.pending() if store is not None else []
        ledger = engine.ledger()
        paused = engine.pause_path.exists()
        lines = [f"待审批 {len(pending)} 张：" + ("、".join(r["plan_id"] for r in pending) or "无"),
                 budget_text(engine, store) + f"｜今日已降 ROI {ledger['roi_drops_today']} 次",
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

    intent = request_kind(body)
    if intent in ("analysis", "consult", "limits") or (intent == "rebuild" and not body.startswith("重建 ")):
        return None
    parts = body.split()
    if not parts:
        return None
    cmd, args = parts[0], parts[1:]
    if cmd in ("放量", "铺底") and len(args) == 3:
        action = "heat_start"
        params = {"mode": "nobid", "budget": _number(args[0], "预算"), "duration": _number(args[1], "时长"),
                  "pudi": cmd == "铺底", **_video_param(args[2])}
    elif cmd == "叠投" and len(args) >= 2:
        if parse_stack_pairs(body) or re.search(r"出卡|出单|给多|再给|这条", body):
            return None  # 还缺素材，交给参谋结合截图和上文核实
        pairs = _pair_values(" ".join(args[:-1]))
        if pairs:
            if _STACK_PAIR.match(args[-1]) or _STACK_COUNT.fullmatch(args[-1]) or re.fullmatch(r"\d{1,3}", args[-1]):
                return None                       # 末尾还是档位或条数，缺少明确素材
            budget = [amount for amount, _ in pairs]
            durations = [hours for _, hours in pairs]
        elif len(args) == 3:
            budget = _number(args[0], "预算")
            durations = [_number(x, "时长") for x in re.split(r"[,，、/]+", args[1]) if x.strip()]
        else:
            return None
        plans = stack_plans(engine, store, budget, durations, args[-1], source=source, target=target)
        return FastResult(cards_text(plans), plans=plans)
    elif cmd == "重建" and args:
        plans = rebuild_plans(engine, store, _task_refs(engine, args), source=source, target=target)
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
    elif cmd in ("暂停起量", "暂停一键起量", "一键起量暂停", "起量暂停") and len(args) <= 1:
        action, params = "boost_pause", ({"from": args[0]} if args else {})
    elif cmd == "结束起量" and len(args) <= 1:
        action, params = "boost_stop", ({"from": args[0]} if args else {})
    elif cmd in ("搜索抢首屏", "抢首屏") and len(args) == 2:
        action = "search_boost_start"
        params = {"budget": _number(args[0], "日预算"), "roi": _number(args[1], "目标 ROI"),
                  "name": f"搜索抢首屏-{engine.now().strftime('%H%M')}"}
    elif cmd in ("单独出价", "改出价") and len(args) == 2:
        action, params = "heat_bid", {"task": _task(args[0]), "to": _number(args[1], "成交出价")}
    elif cmd in ("关", "关停", "结束") and args:
        action, params = "heat_stop", {"task": _task_refs(engine, args)}
    elif cmd in ("暂停", "开启") and len(args) == 1:
        action, params = "heat_switch", {"task": _task(args[0]), "to": "off" if cmd == "暂停" else "on"}
    elif cmd in ("改素材", "修改素材", "换素材") and len(args) >= 2:
        action, params = "heat_edit", {"task": _task(args[0])}
        value = " ".join(args[1:])
        if re.fullmatch(r"[0-9,、 ]+", value):
            params["videos"] = re.split(r" *, *| *、 *| +", value)
        elif len(args) == 2 and not re.search(r"[,、]", value) and value not in ("画面", "直播间画面"):
            params["video_keyword"] = value
        else:
            raise RequestError("请给出全部保留的视频 ID，或一个能唯一匹配的标题关键词")
    elif cmd in ("加预算", "改预算", "改时长", "改ROI") and len(args) == 2:
        action = "heat_edit"
        key = {"加预算": "add_budget", "改预算": "budget", "改时长": "duration", "改ROI": "roi"}[cmd]
        params = {"task": _task(args[0]), key: _number(args[1], cmd)}
    elif cmd == "改ROI" and len(args) == 1:
        action, params = "plan_roi", {"to": _number(args[0], "目标 ROI")}
    else:
        return None
    plan = engine.prepare(action, {**params, **target}, source=source)
    add_forecast(engine, store, [plan])
    _register(store, plan)
    return FastResult(plan["card_text"], plans=[plan])


def valid_cards(store):
    available = [r["plan_id"] for r in store.pending() if "仅预览，试用操作" not in r["card_text"]]
    return "当前有效待批卡：" + ("、".join(available) or "无")


def review_receipt(engine, store, pid):
    try:
        entry = engine.review_creation(pid)
    except Exception as exc:
        trace.event("review_error", plan_id=pid, ok=False, **trace.failure(exc))
        message = f"⚠️ {pid} 本次复核未完成，{trace.failure(exc)['summary']}。请核对千川后再发「复核 {pid}」"
        if (engine.ledger_latest().get(pid, {}).get("state") in ("claimed", "uncertain")
                and (store.get(pid) or {}).get("status") == "pending"):
            store.mark(pid, "uncertain", {"receipt": message})
        return message
    status = {"verified_success": "executed", "failed": "failed"}.get(entry["state"], "uncertain")
    if store.get(pid)["status"] != status or status == "uncertain":
        store.mark(pid, status, {"receipt": entry["receipt"], "task_id": entry.get("verified_task_id"),
                                 "reviewed_at": entry.get("reviewed_at")})
    return entry["receipt"]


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
    handled_tasks = {}
    for plan_id in parsed["plan_ids"]:
        trace.event("decision", plan_id=plan_id, verb=verb)
        row = store.get(plan_id) if store is not None else None
        if row and row["status"] == "pending" and row.get("expires_ts") is not None and row["expires_ts"] < store.now():
            trace.event("blocked", plan_id=plan_id, reason="expired", ok=False)
            lines.append(f"· {plan_id} 已过期。"+valid_cards(store))
            continue
        if row and row["status"] == "pending" and "known" in parsed and parsed["known"].get(plan_id) != row["digest"]:
            trace.event("blocked", plan_id=plan_id, reason="not_seen", ok=False)
            lines.append(f"· {plan_id} 收到指令时尚未登记或已变更，请核对最新卡片后重新发送。"+valid_cards(store))
            continue
        if row is None:
            trace.event("blocked", plan_id=plan_id, reason="wrong_id", ok=False)
            lines.append(f"· {plan_id} 不存在或未登记。"+valid_cards(store))
            continue
        group_id = row.get("group_id") or ""
        if group_id and verb in ("确认", "执行", "强关") and row["status"] in ("uncertain", "failed"):
            stopped_groups[group_id] = plan_id
        if row["status"] != "pending" and row["action"] == "heat_start" and hasattr(store, "group_items"):
            replacement = store.group_items("retry-" + plan_id)
            if replacement:
                new = replacement[-1]
                lines.append(f"{plan_id} 已关联 {new['plan_id']}，旧口令不会执行新卡。" +
                             (valid_cards(store) if new["status"] == "pending" else "新卡已处理。"))
                continue
            if row["status"] in ("executed", "failed", "uncertain"):
                receipt = json.loads(row.get("result_json") or "{}").get("receipt")
                if receipt:
                    lines.append(receipt + "（未重复操作）")
                    continue
        if row["status"] == "uncertain":
            lines.append(f"⚠️ {plan_id} 上次执行结果不确定，不重复操作：请先到千川页面核对实际状态")
            continue
        if row["status"] != "pending":
            lines.append(f"· {plan_id} 已处理（{row['status']}），不重复操作。"+valid_cards(store))
            continue
        if group_id and group_id in stopped_groups:
            store.mark(plan_id, "skipped", {"why": stopped_groups[group_id]})
            stopped = store.get(stopped_groups[group_id])
            reason = "未关停成功" if stopped and stopped["action"] == "heat_stop" else (
                "上次执行失败" if stopped and stopped["status"] == "failed" else "结果不确定")
            lines.append(f"⏭ {plan_id} 已跳过：同组 {stopped_groups[group_id]} {reason}")
            continue
        if verb in ("拒绝", "取消"):
            store.mark(plan_id, "rejected" if verb == "拒绝" else "cancelled")
            lines.append(f"已{verb} {plan_id}，不执行")
            continue
        if verb in ("确认", "执行", "强关") and group_id.startswith("rebuild-") and row["action"] != "heat_stop":
            stops = [s for s in store.group_items(group_id) if s["action"] == "heat_stop"]
            if len(stops) != 1 or group_id != "rebuild-" + stops[0]["plan_id"]:
                lines.append(f"⛔ {plan_id} 未找到唯一关联的关停卡，禁止新建。")
                continue
            stop_row = stops[0]
            if stop_row["status"] != "executed":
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
            with trace.span("commit", plan_id=plan_id) as event:
                scope = {"handled_tasks": handled_tasks} if row["action"] in ("heat_stop", "heat_edit", "heat_bid", "heat_switch") else {}
                done = engine.commit(plan_id, row["digest"], approver_id,
                                     force_close=bool(parsed.get("force_close")), **scope)
                event["status"] = done.get("state", "")
        except Exception as e:
            code = getattr(e, "code", 1)
            extra = getattr(e, "extra", {}) or {}
            message = trace.failure(e)["summary"]
            if extra.get("resolved"):
                review_receipt(engine, store, extra["resolved"])
            if code not in (41, 42) and "state" not in extra and hasattr(engine, "ledger_latest"):
                try:
                    previous = engine.ledger_latest().get(plan_id, {})
                except (OSError, ValueError, KeyError, TypeError):
                    # 无法核验账本时不把异常当成未写入。
                    previous = {"state": "uncertain"}
                if previous.get("state") == "verified_success" and previous.get("digest") == row["digest"]:
                    store.mark(plan_id, "executed", previous)
                    lines.append(previous.get("receipt") or f"✅ {plan_id} 账本已核实执行成功")
                    continue
                if previous.get("state") in ("claimed", "uncertain", "verified_success"):
                    extra = {"state": "uncertain", "receipt": f"{plan_id} 执行中断，待复核"}
            if code == 41:
                lines.append(format_abort(plan_id, extra, message))
                if group_id:
                    stopped_groups[group_id] = plan_id
            elif code == 42:
                lines.append(_replayed(store, plan_id, extra))
                if group_id and extra.get("state") != "verified_success":
                    stopped_groups[group_id] = plan_id
            elif row["action"] == "heat_start" and extra.get("state") in ("failed", "uncertain"):
                lines.append(review_receipt(engine, store, plan_id))
                if group_id and store.get(plan_id)["status"] == "uncertain":
                    stopped_groups[group_id] = plan_id
            elif extra.get("state") == "uncertain":
                store.mark(plan_id, "uncertain", extra)
                lines.append(extra.get("receipt") or message)
                if group_id:
                    stopped_groups[group_id] = plan_id
            else:
                store.mark(plan_id, "failed", {"code": code, **trace.failure(e)})
                lines.append(f"❌ {plan_id} 未执行成（{code}）：{message}")
                if group_id and row["action"] == "heat_stop":
                    stopped_groups[group_id] = plan_id
            continue
        store.mark(plan_id, "executed", done)
        lines.append(done["receipt"])            # 回执自己带 ✅（qc_engine._receipt），这里不再加
    if store is not None and hasattr(store, "sync_proposal_advice"):
        store.sync_proposal_advice()
    if len(parsed["plan_ids"]) > 1:
        counts = {}
        for pid in parsed["plan_ids"]:
            status = (store.get(pid) or {}).get("status")
            label = {"executed":"已核实", "uncertain":"待复核", "pending":"未执行", "failed":"失败",
                     "skipped":"跳过", "rejected":"拒绝", "cancelled":"取消"}.get(status, "无效")
            counts[label] = counts.get(label, 0) + 1
        lines.append("汇总｜"+"，".join(f"{k} {n} 张" for k,n in counts.items()))
    return "\n".join(lines)
