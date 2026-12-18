"""参谋的口语线索和按问题裁剪的预读。这里只解释参数，绝不批准执行。"""
from __future__ import annotations

import json
import re
import unicodedata

from .commands import command_target, parse_stack_pairs

THUMBNAIL_NOTE = "（只拿到缩略图：看不清的地方不要猜，告诉运营）"

PREFETCH_MAX = 12_000
_DURATION_LIST = re.compile(r"(\d+(?:\.\d+)?(?:\s*[,、/]\s*\d+(?:\.\d+)?)+)\s*[,、]?\s*(?:小时|时长)")
_FRAGMENTS = re.compile(r"^(?:[0-9]+(?:\.[0-9]+)?\s*(?:元?[-—–,、/]|小时|[hH])|"
                        r"(?:这条|这个|这张|这几条|这组|刚才那条)(?:单独|另外|补|再|$)|"
                        r"(?:补|再补|加|叠)\s*[0-9一二两三四五六]+\s*条|[0-9一二两三四五六]+条放量)")


def fragment(text: str) -> bool:
    """只为容易拆成几条的短句等待补充，普通提问直接进参谋。"""
    _, body = command_target(text)
    return bool(_FRAGMENTS.match(body.removeprefix("叠投").strip()))


def spoken(text: str):
    """返回预算时长对、必须先追问的原因、给参谋的提示。"""
    text = unicodedata.normalize("NFKC", text.replace(THUMBNAIL_NOTE, "")).strip()
    if re.search(r"先不(?:要)?(?:投|出卡|开|建)|不要(?:投|出卡|出单)|只读|算了|先等等", text):
        return [], "只分析，不出卡。", ""
    bare = " ".join(line.strip() for line in text.splitlines()
                    if line.strip(" ,。") not in ("这条单独操作一下", "这条单独操作", "看看能不能把它打起来"))
    if not bare:
        return [], "请先确认这条素材要做的操作和参数。", ""
    pairs = parse_stack_pairs(bare)
    if pairs:
        amounts = "、".join(f"{b:g}元×{d:g}小时" for b, d in pairs)
        return pairs, "", f"识别出同一素材的放量叠投档位 {amounts}，合计 {sum(b for b, _ in pairs):g} 元。" \
            "按原顺序用 live_prepare_stack 一次提案。先从标题核实唯一素材，无法唯一定位就追问。"
    if len(re.findall(r"\d{2,}(?:\.\d+)?元?\s*[-—–]\s*\d", bare)) >= 2:
        return [], "预算、时长或条数没有对齐，请核实每档金额、时长和条数。", ""
    if (("小预算" in text and not re.search(r"\d+\s*元|预算\s*\d+", text))
            or ("短时长" in text and not re.search(r"\d+\s*(小时|[hH])|时长\s*\d+", text))):
        return [], "请追问每条的具体预算和总时长，不能用历史金额代填。", ""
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
    counts = {key: len(snapshot.get(key) or []) for key in _COLUMNS}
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
