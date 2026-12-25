"""参谋的口语线索和按问题裁剪的预读。这里只解释参数，绝不批准执行。"""
from __future__ import annotations

import json
import re
import unicodedata

from .commands import RequestError, budget_inquiry, command_target, explicit_video_pairs, parse_stack_pairs, request_kind

THUMBNAIL_NOTE = "（只拿到缩略图：看不清的地方不要猜，告诉运营）"

PREFETCH_MAX = 12_000
_DURATION_LIST = re.compile(r"(\d+(?:\.\d+)?(?:\s*[,、/]\s*\d+(?:\.\d+)?)+)\s*[,、]?\s*(?:小时|时长)")
_FRAGMENTS = re.compile(r"^(?:[0-9]+(?:\.[0-9]+)?\s*(?:元?[-—–,、/]|小时|[hH])|"
                        r"(?:这条|这个|这张|这几条|这组|刚才那条)(?:素材|视频)?(?:单独|另外|补|再|[,、: ]|$)|"
                        r"(?:然后再给|再给|给多|多给|再加)|"
                        r"(?:补|再补|加|叠)\s*[0-9一二两三四五六]+\s*条|[0-9一二两三四五六]+条放量)")


def fragment(text: str) -> bool:
    """只为容易拆成几条的短句等待补充，普通提问直接进参谋。"""
    _, body = command_target(text)
    body = body.removeprefix("叠投").strip()
    return bool(_FRAGMENTS.match(body) or _MATERIAL.fullmatch(body) or _FRAGMENTS.match(_MATERIAL.sub("", body).strip(" ,、。")))


_MATERIAL_LABEL = r"(?:素材|视频)(?:\s*(?:ID|编号))?"
_MATERIAL_VALUE = r"\s*(尾号)?\s*([0-9]{4,24})(?![0-9]|\s*元?\s*[-—–]\s*\d|\s*元\s*跑)"
_MATERIAL = re.compile(_MATERIAL_LABEL + _MATERIAL_VALUE, re.I)
_CORRECTION = re.compile(r"第\s*([1-6一二两三四五六])\s*(?:条|档)\s*(?:改为|改成|改到|更正为|改)\s*"
                         r"(\d+(?:\.\d+)?)元?\s*[-—–]\s*(\d+(?:\.\d+)?)(?:小时|[hH])?")

_CHANGE_MATERIAL = re.compile(
    rf"[\s,]*(?:改成|改为|换成|换为|更正为|更正成)\s*({_MATERIAL_LABEL})?{_MATERIAL_VALUE}"
    r"(?!\s*(?:元|块|小时|分钟|[hH]\b|[.]\d))", re.I)


def material_clue(text):
    # 只允许紧跟素材的更正省略“素材”，并列编号互不覆盖。省略标签时保留原来的尾号语义。
    clues = []
    end = 0
    text = unicodedata.normalize("NFKC", text)
    while match := _MATERIAL.search(text, end):
        suffix, value = bool(match[1]), match[2]
        end = match.end()
        while change := _CHANGE_MATERIAL.match(text, end):
            suffix = bool(change[2]) or (not change[1] and suffix)
            value, end = change[3], change.end()
        clues.append((suffix, value))
    return clues


def local_reply(engine, store, text):
    """仅在独立文字问题上使用，保留图文、引用、跨句修正所需的参谋上下文。"""
    if "\n" in text or "（引用" in text:
        return ""
    _, body = command_target(text)
    if re.fullmatch(r"(?:(?:(?:然后)?再给|给多|多给|再补|补)?\s*[0-9一二两三四五六]+\s*条放量"
                    r"|(?:(?:然后)?再给|给多|多给|再补)\s*[0-9一二两三四五六]+\s*条)[。!]*", body):
        return "请补充每条的预算和时长，或指定要沿用的原任务。"
    if re.search("小预算|短时长", body) and request_kind(text) in ("general", "heat_start"):
        _, clarify, _ = spoken(text)
        if clarify:
            return clarify
    return budget_inquiry(engine, store, body)


def wants_fresh(text):
    """只认本轮提出的实时要求，排除明确否定的时间词。"""
    body = re.sub(r"(?:不(?:是|必|想|用|要|需要|看|查)?|无需|别)(?:再|看|查|读|用|拉|取|刷新|的)*(?:实时|最新)", "", text.replace(" ", ""))
    return bool(re.search("最新|实时", body))


def video_only(text):
    """仅缩小当场素材问题的预读范围，涉及效果分析时仍允许补查其他表。"""
    _, body = command_target(text)
    metric = r"(?:表现|列表|数据|明细|效果|消耗|点击率|净?ROI|成交单数|成交|排名|排行|榜单)"
    return bool(re.fullmatch(
        r"(?:请问|请|帮我|给我)?(?:只|仅)?(?:看一下|查一下|看看|看下|查下|查看|看|查|列出|分析一下|分析下|分析)?"
        r"(?:当前|现在|本场|这场|最新|实时)?(?:的)?(?:视频素材|素材视频|视频|素材)(?:的)?"
        rf"(?:{metric}(?:[及和、/，,]?{metric})?)?"
        r"(?:是多少|有多少|如何|多少|怎么样)?[。!?]*", body.replace(" ", ""), re.I))


def corrected(text):
    """只接受明确的档位编号和成对更正，不能将修改金额当成新增一条。"""
    lines = [line.strip(" ,。") for line in text.splitlines()]
    changes = []
    while lines and (match := _CORRECTION.fullmatch(lines[-1])):
        changes.append(match)
        lines.pop()
    pairs = parse_stack_pairs(" ".join(lines))
    for match in reversed(changes):
        index = int(match[1].translate(str.maketrans("一二两三四五六", "1223456"))) - 1
        if index >= len(pairs):
            return []
        pairs[index] = float(match[2]), float(match[3])
    if changes:
        return parse_stack_pairs(" ".join(f"{b:g}-{d:g}" for b,d in pairs))
    return pairs


def rebuild_changes(text, proposed):
    """只采纳这句话明确给出的统一改动。原任务的名称里也有数字，不能拿来填改动。"""
    _, body = command_target(text)
    # “预算100元改为200元”中的前值只说明原任务；未完整表达新值时不沿用旧值。
    number = r"\d+(?:\.\d+)?"
    edit = r"(?:改成|改为|改到|调到|调整到|降到|提高到|更正为|换成|改)"
    unit = r"(?:小时|h|元|分钟|分|秒|天|万元|万|[%％])"
    # “2小时那条”限定旧任务，不能把旧值当作要重建的时长。
    body = re.sub(r"(?<=\d)\s*块钱?", "元", body)
    body = re.sub(rf"(?<![\d.]){number}\s*(?:小时|h|元)\s*的?[那这]一?条", "那条", body, flags=re.I)
    if re.search(rf"(?<![#\d.]){number}\s*(?:或者?|还是|、|/)\s*{number}\s*元", body):
        raise RequestError("请确认重建后的预算，不能混用档位")
    replacement = (rf"(?:(预算|出价|ROI|时长)\s*(?:从|原来是|原来|是|为)?\s*|(?<![\d.]))"
                   rf"{number}\s*({unit})?\s*[,，]?\s*{edit}\s*(?:\1\s*)?({number})?(?:\s*({unit}))?")

    units = {"时长": "小时", "预算": "元", "出价": "元", "ROI": ""}

    def normalize_change(match):
        field, before, value, after = match.groups()
        if not field and not before:
            return match[0]
        expected = units.get((field or "").upper())
        for raw in (before, after):
            if raw:
                actual = "小时" if raw.lower() == "h" else raw
                if actual not in ("元", "小时") or (expected is not None and expected != actual):
                    raise RequestError("重建前后单位不一致，请明确新预算、出价或时长")
                expected = actual
        if not value:
            raise RequestError("请明确重建后的新数值")
        return f"{field or ''}{value}{expected or ''}"

    body = re.sub(replacement, normalize_change, body, flags=re.I)
    # 带字段和不带字段的金额一起核对；出价后面的“元”只算出价。
    fields = {"时长": "duration", "预算": "budget", "出价": "bid", "ROI": "roi"}
    values = {key: set() for key in fields.values()}
    params = (rf"(预算|出价|ROI|时长)\s*(?:{edit}|到|为|给)?\s*({number})(?:\s*({unit}))?"
              rf"|(?<![\d.-])({number})\s*(元|小时|h\b)")
    for match in re.finditer(params, body, re.I):
        field, value, suffix, implicit, suffix_only = match.groups()
        if field:
            field = field.upper()
            actual = "小时" if (suffix or "").lower() == "h" else suffix
            if actual and actual != units[field]:
                raise RequestError("重建参数单位不一致，请核对预算、出价和时长")
        else:
            field, value = ("预算" if suffix_only == "元" else "时长"), implicit
        values[fields[field]].add(float(value))
    changes = {}
    for label, key in fields.items():
        found = values[key]
        if len(found) > 1 or (key in proposed and found and proposed[key] not in found):
            raise RequestError(f"请核对重建任务各自的{label}，不能混用档位")
        if found:
            changes[key] = found.pop()
        elif key in proposed:
            raise RequestError(f"未找到明确的新{label}，请核对原任务和改动值")
    if re.search(r"降价|降出价|调低出价|提高出价|改出价", body) and "bid" not in changes:
        raise RequestError("请确认重建后的成交出价")
    return changes


def spoken(text: str):
    """返回预算时长对、必须先追问的原因、给参谋的提示。"""
    text = unicodedata.normalize("NFKC", text.replace(THUMBNAIL_NOTE, "")).strip()
    kind = request_kind(text)
    if kind == "limits":
        return [], "额度说明只用于核对，不会自动补投。", ""
    if kind in ("analysis", "consult"):
        reason = "只分析，不出卡。" if kind == "analysis" else "仅回答咨询，不出卡。"
        if "时长" in text and (matches := _DURATION_LIST.findall(text)):
            reason += "原话最后一组时长为 " + re.sub(r"\s*[,、/]\s*", "、", matches[-1]) + " 小时。"
        return [], reason, ""
    if kind == "heat_start" and (pairs := explicit_video_pairs(command_target(text)[1])):
        return pairs, "", "只给原话指定的视频出卡，禁止使用直播间画面。"
    if len(set(material_clue(text))) > 1 and len(re.findall(r"\d+元?\s*[-—–]\s*\d", text)) >= 2:
        return [], "请只确认每档对应哪条素材。", ""
    bare = "\n".join(line.strip() for line in text.splitlines()
                    if line.strip(" ,。") not in ("这条单独操作一下", "这条单独操作"))
    if not bare or re.fullmatch(r"(?:(?:这条|这个)(?:素材|视频)?|(?:然后)?再给|给多|多给)[,。 ]*", bare):
        return [], "请先确认这条素材要做的操作和参数。", ""
    if kind == "rebuild":
        return [], "", "必须先核对所有原任务，使用 live_prepare_rebuild 一次提交全部编号，不能拆成独立卡。"
    if re.search(r"出(?:审批|待批)?卡", bare):
        bare = re.sub(r"[, \n]*(?:但|先|但先)?(?:别|不要|不)执行[。!]*$", "", bare)
    bare = re.sub(r"^(?:只|先|请|帮我|给我)?出(?:审批|待批)?卡[, :\n]*", "", bare)
    bare = re.sub(r"[, \n]*(?:只|先|请|帮我|给我)?出(?:审批|待批)?卡[。!]*$", "", bare)
    bare = _MATERIAL.sub("", _CHANGE_MATERIAL.sub("", bare)).strip(" ,、。")
    pairs = corrected(bare)
    if pairs:
        amounts = "、".join(f"{b:g}元×{d:g}小时" for b, d in pairs)
        if "画面" in bare:
            return pairs, "", f"直播间画面放量 {amounts}，按原顺序出卡。"
        return pairs, "", f"识别出同一素材的放量叠投档位 {amounts}，合计 {sum(b for b, _ in pairs):g} 元。" \
            "按原顺序用 live_prepare_stack 一次提案。先从标题核实唯一素材，无法唯一定位就追问。"
    if (len(re.findall(r"\d{2,}(?:\.\d+)?\s*元?\s*[-—–]\s*\d|元\s*跑\s*\d", bare)) >= 2
            or ("画面" in bare and "分别" in bare and "预算" in bare)):
        if re.search(r"[0-9一二两三四五六]+\s*条", bare):
            return [], "条数与已给档位不一致，请只确认条数或补齐缺少的档位。", ""
        return [], "请核对没有明确配对的预算和时长。", ""
    if re.fullmatch(r"(?:(?:这条|这个)(?:素材|视频)?[, ]*)?(?:(?:然后)?再给|给多|多给|再补)\s*[0-9一二两三四五六]+\s*条(?:放量)?", bare):
        return [], "请补充这几条的预算和时长，或指定要沿用的原任务。", ""
    if (("小预算" in text and not re.search(r"\d+\s*元|预算\s*\d+", text))
            or ("短时长" in text and not re.search(r"\d+\s*(小时|[hH])|时长\s*\d+", text))):
        return [], "请确认每条的具体预算和总时长，不能用历史金额代填。", ""
    matches = _DURATION_LIST.findall(re.sub(r"预算\s*\d+(?:\.\d+)?\s*元?", "预算", text))
    if matches:
        values = [float(x) for x in re.split(r"[,、/]", matches[-1])]
        if any(not 0.5 <= x <= 24 or x % 0.5 for x in values):
            return [], "时长要在 0.5 到 24 小时之间，按半小时一档，请核实。", ""
        hint = "以最后明确标注时长的一组为准，分别为 " + "、".join(f"{x:g}" for x in values) + " 小时。"
        if re.search("改|调整", text) and len(re.findall(r"#\d+|\d{6,}", text)) < len(values):
            return [], hint + "先核实每个时长对应的任务编号。", ""
        if not re.search(r"(改|调整|新建|叠投|再补|放量|补\d+条)", text):
            return [], hint + "先问是新增还是修改，若为修改需明确每条任务的对应关系。", ""
        return [], "", hint
    if re.fullmatch(r"(?:\d+(?:\.\d+)?\s*[,、/]\s*)+\d+(?:\.\d+)?", text):
        return [], "这组数字还没标明含义，请确认参数和对应任务。", ""
    return [], "", ""


# 按需保留定位素材、核对任务和判断效果需要的字段，长表按整行取舍。
_COLUMNS = {
    "videos": "material_id title upload_time cost orders net_roi impressions ctr cpm",
    "heat_tasks": "short_no task_id name status end_time budget duration_hours mode goal bid roi cost orders net_roi",
    "boost_tasks": "id name status budget duration_hours cost orders",
    "search_boost_tasks": "id name status budget roi cost orders",
    "heating_plans": "id name status budget cost orders",
}


def prefetch_body(snapshot, ledger, text, has_image):
    def encode(value):
        return json.dumps(value, ensure_ascii=False, default=str, separators=(",", ":"))

    data = {"live_snapshot": snapshot, "live_ledger": ledger}
    body = encode(data)
    if len(body) <= PREFETCH_MAX:
        return body
    focus = "heat_tasks"
    if re.search("搜索|首屏", text):
        focus = "search_boost_tasks"
    elif "起量" in text:
        focus = "boost_tasks"
    elif "加热" in text:
        focus = "heating_plans"
    elif re.search("素材|视频|叠投|补.{1,3}条|单独操作", text) or (has_image and "时长" not in text):
        focus = "videos"
    snap = {k: snapshot[k] for k in ("snapshot_at", "plan", "summary_text", "from_cache", "cache_source",
                                      "alerts", "problems", "deltas", "heat_groups", "boost_summary") if k in snapshot}
    book = {k: v for k, v in ledger.items() if k != "rows"}
    data = {"live_snapshot": snap, "live_ledger": book}
    counts = {key: len(snapshot[key]) if snapshot.get(key) is not None else None for key in _COLUMNS}
    counts["ledger"] = len(ledger.get("rows") or [])
    snap["row_totals"] = counts
    for key in ("heat_groups", "deltas", "boost_summary", "alerts", "problems"):
        if len(encode(data)) <= PREFETCH_MAX // 3:
            break
        snap.pop(key, None)
    if len(encode(data)) > PREFETCH_MAX:
        raise ValueError("快照概要过大，需要按需查询")
    left = PREFETCH_MAX - len(encode(data))
    for key in dict.fromkeys([focus, "videos", "heat_tasks", *list(_COLUMNS), "ledger"]):
        table = ledger.get("rows", []) if key == "ledger" else snapshot.get(key, [])
        if not table:
            continue
        if key == "heat_tasks":
            requested = set(re.findall(r"#(\d+)", text))
            table = sorted(table, key=lambda r: (str(r.get("short_no")).lstrip("#") not in requested, bool(r.get("ended"))))
        if key == "ledger":
            table = reversed(table)
        fields = _COLUMNS[key].split() if key in _COLUMNS else "plan_id action state budget_delta_yuan at".split()
        name = "rows" if key == "ledger" else key
        rows = []
        overhead = len(encode(name)) + 4
        for row in table:
            entry = {k: row[k] for k in fields if row.get(k) is not None}
            cost = len(encode(entry)) + (1 if rows else overhead)
            if cost > left:
                break
            left -= cost
            rows.append(entry)
        if rows:
            (book if key == "ledger" else snap)[name] = rows
    return encode(data)
