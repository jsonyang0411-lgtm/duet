"""按场次版本回答历史问题。只查询本机复盘档案。"""
from collections import defaultdict
from datetime import date, timedelta

from .recap import metrics, ratio
from .recap_archive import versions
from .recap_report import count, fmt, hypothesis


def matching(root, scope, cutoff=None):
    anchor, scene, account = (scope.get(k) for k in ("anchor_id", "scene", "account"))
    if not all((anchor, scene, account)) or anchor == "0":
        return []
    return sorted((s for s in versions(root, cutoff) if
                   (s["anchor"], s["scene"], s["account"]) == (anchor, scene, account)),
                  key=lambda s: s["first"], reverse=True)


def _comparison(v):
    missing = [name for k, name in (("product", "商品"), ("refund_window", "退款窗口"),
                                    ("price", "价格"), ("phase", "开播阶段"), ("maturity", "回传成熟度"),
                                    ("duration", "场次时长"), ("featured", "主讲品"), ("delivery", "投放方式"))
               if not v.get(k)]
    return "缺" + "、".join(missing) + "，只并列展示" if missing else "同口径核对"


def history(sessions, *, material_id="", task_id="", query="", limit=8):
    """按完整编号定位。文字只筛选候选，不根据标题把不同素材合并。"""
    rows = []
    for s in sessions:
        for r in reversed(s["reports"]):
            evidence = {"session": s["key"], "day": r["day"], "file": s["file"], "cutoff": r["at"],
                        "plan": r["plan"], "source": r["sources"].get("tasks"), "scope": r.get("scope_note"),
                        "observed_from": s["first"], "scene": s["scene"], "anchor": s["anchor"]}
            videos = [dict(v, comparison=_comparison(v)) for v in r["materials"]["rows"]
                      if (not material_id or v["id"] == material_id) and (not query or query in (v.get("title") or ""))]
            ids = {v["id"] for v in videos}
            groups = []
            for g in r["groups"]:
                if material_id and material_id not in g["materials"] or query and not ids.intersection(g["materials"]):
                    continue
                if task_id and task_id not in g["total"]["ids"]:
                    continue
                groups.append({**{k: g[k] for k in ("materials", "purpose", "total", "first", "later", "best", "rest")},
                               "before_second": g["batches"][1]["before"] if g["later"] else None,
                               "test": hypothesis(g) if g["later"] else None})
            relevant = {tid for g in groups for tid in g["total"]["ids"]}
            changes = {tid: d for tid, d in r["changes"].items()
                       if tid == task_id or (not task_id and tid in relevant and d["late"] and d["late"].get("orders"))}
            actions = []
            for a in r.get("actions", []):
                children = [c for c in a["children"] if (c["id"] == task_id if task_id else
                            c["id"] in relevant or not (material_id or query))]
                if children:
                    actions.append({**{k: a.get(k) for k in ("q", "source", "action", "at", "known", "params",
                                                            "state", "since", "evidence", "reason")},
                                    "children": [{k: c.get(k) for k in ("id", "field", "outcome", "evaluation", "delta", "periods")}
                                                 for c in children]})
            if task_id:
                videos = [v for v in videos if any(v["id"] in g["materials"] for g in groups)]
            if not (groups or changes or actions or videos):
                continue
            rows.append(dict(evidence, videos=videos, groups=groups, changes=changes, actions=actions))
        if len(rows) >= limit:
            break
    return rows[:limit]


def weekly(sessions, start, off=()):
    days = [(date.fromisoformat(start) + timedelta(days=i)).isoformat() for i in range(7)]
    included, skipped, buckets = [], [], defaultdict(list)
    prior = defaultdict(dict)
    last_week = (date.fromisoformat(start) - timedelta(days=7)).isoformat()
    for s in sorted(sessions, key=lambda v: v["first"]):
        scope = (s["account"], s["anchor"] or s["key"], s["scene"])
        if last_week <= s["day"] < start:
            for r in s["reports"]:
                if r["status"] != "已对平" or r.get("scope_note"):
                    continue
                for g in r["groups"]:
                    if g["later"] and g["materials"]:
                        prior[scope][tuple(g["materials"]), g["purpose"], g["goal"]] = (s, g)
            continue
        if s["day"] not in days:
            continue
        included.append(s)
        if any(r.get("scope_note") or r["status"] != "已对平" for r in s["reports"]):
            skipped.append(s["key"])
            continue
        buckets[scope].append(s)
    found = {s["day"] for s in included}
    missing = [d for d in days if d not in found and d not in off]
    lines = [f"# {start} 至 {days[-1]} 千川直播周报", "",
             "明确未开播日 " + ("、".join(d for d in days if d in off and d not in found) or "无记录"),
             "缺档日 " + ("、".join(missing) or "无"), "待复核，未计入合计 " + ("、".join(skipped) or "无"), ""]
    for s in included:
        lines.append(f"- {s['key']} · {s['file']} · 截止 {s['closed']} · 消耗 {fmt(s['totals']['cost'])} 元")
        if s["revision"]:
            lines.append(f"  - 较上一版修正 {fmt(s['revision']['cost'])} 元、{count(s['revision']['orders'])} 单")
        for r in s["reports"]:
            for issue in r["issues"] + r["materials"]["issues"]:
                lines.append("  - " + issue)
            if r["materials"]["gap"]:
                lines.append(f"  - 素材差额 {fmt(r['materials']['gap'])} 元")
    for scope, group in buckets.items():
        _, anchor, scene = scope
        totals = metrics([s["totals"] for s in group])
        lines += ["", f"## 达人 {anchor} · {scene}", "",
                  f"可核对 {len(group)} 场，共 {fmt(totals['cost'])} 元、{count(totals['orders'])} 单，"
                  f"支付 ROI {fmt(totals['pay_roi'])}，净 ROI {fmt(totals['net_roi'])}。"]
        by_video, channels, video_costs = defaultdict(list), defaultdict(list), defaultdict(list)
        for s in group:
            for r in s["reports"]:
                for name, channel in r["channels"].items():
                    channels[name].append((s, r, channel))
                for v in r["materials"]["rows"]:
                    video_costs[v["id"], v.get("product"), v.get("refund_window")].append((s, v))
                for g in r["groups"]:
                    if g["later"]:
                        by_video[tuple(g["materials"]), g["purpose"], g["goal"]].append((s, g))
        for name, parts in channels.items():
            m = metrics([row for _, _, row in parts])
            share = ratio(100 * m["cost"], totals["cost"]) if m["cost"] is not None else None
            lines.append(f"- {name} · 消耗 {fmt(m['cost'])} 元，占比 {fmt(share)}%，净单成本 {fmt(m['net_cpa'])} 元")
            if len(parts) > 1:
                for s, r, row in parts:
                    pct = ratio(100 * row["cost"], r["overall"]["cost"]) if row["cost"] is not None else None
                    lines.append(f"  - {s['key']} · {r['day']} 占比 {fmt(pct)}%，净单成本 {fmt(row['net_cpa'])} 元")
        for (mid, product, window), items in video_costs.items():
            if len(items) < 2:
                continue
            lines.append(f"### 素材 {mid} · 商品 {product or '待核对'} · 退款窗口 {window or '待核对'}")
            for s, row in items:
                lines.append(f"- {s['key']} · 消耗 {fmt(row['cost'])} 元，净单成本 {fmt(row['net_cpa'])} 元，"
                             f"净 ROI {fmt(row['net_roi'])}，退款率 {fmt(row['refund_percent'])}%。{_comparison(row)}")
        for key, (past, before) in prior[scope].items():
            lines += ["", f"上周待验证 · {past['key']} · {past['closed']} · {hypothesis(before)}"]
            if key not in by_video:
                lines.append("本周没有同素材、同目的的已核实后续批次，证据不足。")
            for current, after in by_video.get(key, []):
                batch = after["batches"][1]
                observed = batch["before"]
                reading = f"追加前读数 {observed['at']}" if observed else "缺少追加前读数"
                lines.append(f"- {current['key']} · {batch['created']} · {reading}，"
                             f"后续零单消耗由上周 {fmt(before['later']['zero_cost'])} 元到本场 "
                             f"{fmt(after['later']['zero_cost'])} 元。依据 {'、'.join(after['later']['ids'])}。"
                             "有追加记录，缺少人工核对与对照证据，暂不能判断是否改善。")
        for (ids, purpose, _), items in by_video.items():
            lines.append(f"### {purpose} {' + '.join(ids) or '直播画面'}")
            paid = [s["key"] for s, g in items if (g["later"]["orders"] or 0) > 0]
            zero = [s["key"] for s, g in items if g["later"]["orders"] == 0]
            if len(items) > 1:
                lines.append(f"后续有支付的场次 {'、'.join(paid) or '无'}。后续零单的场次 {'、'.join(zero) or '无'}。")
            for s, g in items:
                lines.append(f"- {s['key']} 首批支付 ROI {fmt(g['first']['pay_roi'])}，"
                             f"后续支付 ROI {fmt(g['later']['pay_roi'])}、{count(g['later']['orders'])} 单，"
                             f"零单消耗 {fmt(g['later']['zero_cost'])} 元。依据 {'、'.join(g['later']['ids'])}")
            lines.append(hypothesis(items[-1][1]) + " 未记录对照条件时，验证结果为证据不足。")
    return "\n".join(lines) + "\n"
