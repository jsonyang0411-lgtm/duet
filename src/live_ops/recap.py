"""按截止时刻重算投放表现。金额合计和比率使用十进制，只有输出时舍入。"""
from __future__ import annotations

import re
from collections import defaultdict
from datetime import datetime
from decimal import Decimal, ROUND_HALF_UP

from .recap_data import stamp

PAY = ("cost", "orders", "gmv")
MEASURES = PAY + ("net", "net_orders")
CHANNELS = ("主计划自身", "视频放量", "画面放量", "控成本追投", "一键起量", "搜索抢首屏")


def decimal(value):
    return Decimal(str(value))


def rounded(value):
    return float(value.quantize(Decimal("0.01"), rounding=ROUND_HALF_UP))


def ratio(a, b):
    return rounded(decimal(a) / decimal(b)) if a is not None and b and b > 0 else None


def total(rows, key):
    values = [r.get(key) for r in rows]
    if None not in values:
        return rounded(sum(map(decimal, values), Decimal(0)))


def difference(end, start):
    if end is not None and start is not None:
        return rounded(decimal(end) - decimal(start))


def metrics(rows):
    values = {k: total(rows, k) for k in MEASURES}
    cost = values["cost"]
    zero = [r for r in rows if r.get("orders") == 0]
    return dict(values, count=len(rows), pay_roi=ratio(values["gmv"], cost), net_roi=ratio(values["net"], cost),
                cpa=ratio(cost, values["orders"]), net_cpa=ratio(cost, values["net_orders"]),
                ids=[r["id"] for r in rows if r.get("id")], zero_count=len(zero), zero_cost=total(zero, "cost"),
                zero_ids=[r["id"] for r in zero if r.get("id")])


def _status(gaps, delta):
    if gaps or any(v is None for v in delta.values()):
        return "缺数据"
    return "有差额" if any(delta.values()) else "已对平"


def _materials(frames, overall):
    by_id, counts, gaps = {}, {}, []
    base = frames.get("ok", {})
    if not base.get("complete"):
        gaps.append("视频默认列表缺失或不完整")
    for key in ("ok", "disabled", "deleted"):
        part = frames.get(key, {})
        if key != "ok" and not base.get("all_status"):
            if not part.get("complete") and not part.get("supplement"):
                gaps.append({"disabled": "缺已暂停或不可投列表", "deleted": "缺已删除列表"}[key])
        old = len(by_id)
        for row in part.get("rows", []):
            mid = row["id"]
            if not mid:
                gaps.append("缺完整素材 ID")
                continue
            if mid in by_id and any(row.get(k) != by_id[mid].get(k) for k in MEASURES):
                gaps.append(f"素材 {mid} 重复读数不一致")
            by_id.setdefault(mid, row)
        counts[key] = len(by_id) - old
    videos = [dict(r, net_cpa=ratio(r.get("cost"), r.get("net_orders")),
                   net_roi=r.get("net_roi") if r.get("net_roi") is not None else ratio(r.get("net"), r.get("cost")))
              for r in by_id.values()]
    room = base.get("room_stats") or {}
    amount = total(videos, "cost")
    cost = total([{"cost": amount}, room], "cost")
    delta = difference(overall.get("cost"), cost)
    if room.get("cost") is None:
        gaps.append("直播画面缺消耗")
    if amount is None:
        gaps.append("视频缺消耗")
    paid = total(videos + [room], "gmv")
    verified_sales = paid is not None and paid == overall.get("gmv")
    return {"rows": videos, "room": room, "counts": counts, "video_cost": amount, "cost": cost, "gap": delta,
            "net": total(videos + [room], "net") if verified_sales and not gaps else None,
            "net_orders": total(videos + [room], "net_orders") if verified_sales and not gaps else None,
            "status": _status(gaps, {"cost": delta}), "issues": gaps}


def reconcile(main, latest, video_frames):
    overall = main.get("overall", {})
    basic = main.get("basic", {})
    gaps = []
    nobid = main.get("scene") == "overall" and main.get("bid") == "nobid"
    for key, label in (("main", "主计划"), ("tasks", "追投"), ("boost", "一键起量"), ("search", "搜索")):
        if nobid and key != "main":
            continue
        if not latest.get(key, {}).get("complete"):
            gaps.append(f"{label}列表缺失或不完整")
    buckets = defaultdict(list)
    buckets["主计划自身"].append(basic)
    seen = set()
    for key, default in (("tasks", "未归类"), ("boost", "一键起量"), ("search", "搜索抢首屏")):
        for row in latest.get(key, {}).get("rows", []):
            if not row["id"] or row["id"] in seen:
                gaps.append("缺任务 ID 或跨渠道重复 " + row["id"])
                continue
            seen.add(row["id"])
            buckets[row.get("channel", default)].append(row)
    if buckets["未归类"]:
        gaps.append(f"有 {len(buckets['未归类'])} 条追投缺投放类型或素材信息，按未归类列示")
    channels = {}
    for key in (*CHANNELS, "未归类"):
        if (nobid and key != "主计划自身") or (key == "未归类" and not buckets[key]):
            continue
        source = {"一键起量": "boost", "搜索抢首屏": "search", "主计划自身": "main"}.get(key, "tasks")
        rows = buckets[key]
        channels[key] = metrics(rows)
        if not rows and not latest.get(source, {}).get("complete"):
            channels[key] = {k: [] if isinstance(v, list) else None for k, v in channels[key].items()}
        if rows:
            missing = [label for k, label in zip(PAY, ("消耗", "支付单数", "含券支付 GMV")) if channels[key][k] is None]
            if missing:
                gaps.append(f"{key}缺{'、'.join(missing)}")
    delta = {k: difference(overall.get(k), total(channels.values(), k)) for k in PAY}
    if any(overall.get(k) is None for k in PAY):
        gaps.append("整体缺消耗、支付单或含券 GMV")
    materials = _materials(video_frames, overall)
    heat = latest.get("heating", {})
    anchors = {main.get("anchor"), main.get("anchor_key")} - {"", None}
    paid, unknown = [], []
    for row in heat.get("rows", []):
        ids = {row.get("anchor"), row.get("anchor_key")} - {"", None}
        if anchors.intersection(ids):
            paid.append(row)
        elif not ids or not anchors:
            unknown.append(row)
    known = bool(heat.get("complete") and anchors and not unknown and main.get("complete"))
    spent = total(paid, "cost") if known else None
    invested = total([overall, {"cost": spent}], "cost")
    net = overall.get("net")
    origin = "主计划整体净成交额"
    if net is None:
        net = materials["net"]
        origin = "视频及画面整体净成交额合计" if net is not None else "缺净成交额"
    net_orders = overall.get("net_orders")
    if net_orders is None:
        net_orders = materials["net_orders"]
    return {"overall": dict(overall, net_orders=net_orders, pay_roi=ratio(overall.get("gmv"), overall.get("cost")), net=net,
                            net_source=origin), "channels": channels, "gap": delta, "issues": gaps,
            "status": _status(gaps, delta), "basic_share": ratio(100 * decimal(basic["cost"]), overall.get("cost"))
            if basic.get("cost") is not None else None, "materials": materials,
            "heating": {"cost": spent, "count": sum((r.get("cost") or 0) > 0 for r in paid),
                        "ids": [r["id"] for r in paid if r.get("cost")], "unassigned": total(unknown, "cost"),
                        "invested": invested, "pay_roi": ratio(overall.get("gmv"), invested), "net_roi": ratio(net, invested),
                        "status": "已核对" if spent is not None else "缺数据或归属待核对"}}


def _purpose(row):
    if row["channel"] == "控成本追投":
        return "控本"
    name = row.get("name") or ""
    if "铺底" in name:
        return "铺底"
    return "叠投" if "叠投" in name else "放量"


def _observed_batches(frames):
    """旧归档只认同一操作的前后完整清单差集，并核对创建时间，不以相近时间推测批次。"""
    before, batches = {}, {}
    for f in frames:
        if not f["complete"]:
            continue
        label = f["source"].split("_", 1)[-1].removesuffix(".json").lower()
        pair = re.fullmatch(r"(.+?)(before|check|after\d*|执行前\d*|重建回读\d*)", label)
        if not pair:
            continue
        name, stage = pair.groups()
        if stage.startswith(("before", "check", "执行前")):
            before[name] = f
        elif name in before:
            prev = before.pop(name)
            old = {r["id"] for r in prev["rows"]}
            for row in f["rows"]:
                if row["id"] not in old and prev["at"] <= row["created"] <= f["at"]:
                    batches[row["id"]] = (name, prev["source"], f["source"])
    return batches


def _before(frames, at, ids):
    for f in reversed(frames):
        if max(f["at"], f.get("seen_at") or "") >= at or not f["complete"]:
            continue
        rows = [r for r in f["rows"] if r["id"] in ids]
        if rows and len(rows) == len(ids):
            return dict(metrics(rows), at=f["at"], source=f["source"])


def _same_age(members, history):
    """按各任务自身创建时刻对齐，只报告实际观察到的读数，不插值。"""
    values = {}
    for minutes in (5, 15):
        points = []
        for task in members:
            if not task["created"]:
                continue
            began = datetime.fromisoformat(task["created"])
            for p in history.get(task["id"], []):
                seconds = (datetime.fromisoformat(p["at"]) - began).total_seconds()
                if minutes * 60 <= seconds <= minutes * 60 + 60 and p["cost"] is not None:
                    points.append(dict(p, id=task["id"], elapsed=seconds))
                    break
        if points and len(points) == len(members):
            values[str(minutes)] = dict(metrics(points), observations=[
                {k: p[k] for k in ("id", "at", "elapsed", "source")} for p in points])
    return values


def groups(tasks, frames, verified, history):
    observed = _observed_batches(frames)
    grouped = defaultdict(list)
    for row in tasks:
        if not row.get("material_known") or row.get("mixed") or not row.get("id"):
            continue
        if row["created"][:10] != frames[-1]["day"] and row.get("cost") == 0 and row.get("orders") == 0:
            continue
        ids = tuple(sorted(set(row["materials"])))
        purpose = _purpose(row)
        if purpose == "放量" and verified.get(row["id"], {}).get("group", "").startswith("stack-"):
            purpose = "叠投"
        key = (row["channel"], row.get("goal"), purpose, ids)
        grouped[key].append(row)
    results = []
    for (channel, goal, purpose, ids), rows in grouped.items():
        rows.sort(key=lambda r: (r["created"], r["id"]))
        batches = defaultdict(list)
        rebuild, added = [], []
        for r in rows:
            item = verified.get(r["id"])
            evidence = observed.get(r["id"])
            batch = (item or {}).get("group") or (evidence[0] if evidence else "")
            batches[batch].append(r)
            if evidence:
                r["batch_evidence"] = evidence[1:]
            if (item and item.get("stop")) or (evidence and not item and "重建" in r["name"]):
                rebuild.append(r)
            elif evidence and not item and "追加" in r["name"]:
                added.append(r)
        blocks, prior = [], set()
        for label, members in batches.items():
            at = members[0]["created"]
            blocks.append(dict(metrics(members), batch=label or "批次待确认", created=at,
                               age=_same_age(members, history) if label else {},
                               before=_before(frames, at, prior) if prior else None))
            if prior and "" not in batches:
                first_ids = {r["id"] for r in next(iter(batches.values()))}
                blocks[-1]["first_before"] = _before(frames, at, first_ids)
                blocks[-1]["later_before"] = _before(frames, at, prior - first_ids)
            prior.update(r["id"] for r in members)
        first, *later_batches = batches.values()
        later = [r for members in later_batches for r in members]
        ranked = [r for r in rows if r.get("cost") and r.get("gmv") is not None]
        best = max(ranked, key=lambda r: decimal(r["gmv"]) / decimal(r["cost"]), default=None)
        splits = bool("" not in batches and all(r["created"] for r in rows))
        results.append({"channel": channel, "purpose": purpose, "goal": goal, "materials": list(ids),
                        "total": metrics(rows), "batches": blocks, "first": metrics(first) if splits else None,
                        "later": metrics(later) if splits and later else None,
                        "rebuilt": metrics(rebuild), "added": metrics(added),
                        "best": metrics([best]) if best else None,
                        "rest": metrics([r for r in rows if r is not best]) if best else None})
    return sorted(results, key=lambda g: -(g["total"]["cost"] or 0))


def interval(a, b):
    seconds = (datetime.fromisoformat(b["at"]) - datetime.fromisoformat(a["at"])).total_seconds()
    delta = {k: difference(b.get(k), a.get(k)) for k in (*MEASURES, "views", "shows")}
    reasons = []
    if a["day"] != b["day"]:
        reasons.append("跨日重置")
    if a.get("caliber") != b.get("caliber"):
        reasons.append("数据口径切换")
    if a.get("target") != b.get("target") or a.get("bid") != b.get("bid"):
        reasons.append("目标或出价改变")
    if sorted(a.get("materials") or []) != sorted(b.get("materials") or []):
        reasons.append("素材切换")
    if delta["cost"] is None or seconds <= 0:
        reasons.append("缺消耗或时长")
    elif delta["cost"] < 0:
        reasons.append("消耗回退")
    for k, label in (("orders", "支付单量"), ("gmv", "成交额")):
        if delta[k] is not None and delta[k] < 0:
            reasons.append(label + "回退")
    if reasons:
        return {"from": a["at"], "to": b["at"], "break": "、".join(reasons)}
    # 退款会让净值回落，保留实测变化和独立的支付指标，不拿回落值算净单成本。
    net_fell = any(delta[k] is not None and delta[k] < 0 for k in ("net", "net_orders"))
    return dict(delta, seconds=seconds, pay_roi=ratio(delta["gmv"], delta["cost"]), net_fell=net_fell,
                cost_per_min=ratio(delta["cost"], seconds / 60), orders_per_min=ratio(delta["orders"], seconds / 60),
                net_cpa=None if net_fell else ratio(delta["cost"], delta["net_orders"]), cpa=ratio(delta["cost"], delta["orders"]),
                view_cost=ratio(delta["cost"], delta["views"]), **{"from": a["at"], "to": b["at"]})


def task_history(frames):
    history, last, mixed = defaultdict(list), {}, set()
    for frame in frames:
        for i, row in enumerate(frame["rows"]):
            tid = row["id"]
            if not tid:
                continue
            if row["created"][:10] != frame["day"] and row["cost"] == row["orders"] == 0 and tid not in history:
                continue
            row = frame["rows"][i] = dict(row)
            prior = last.get(tid)
            if row["material_known"]:
                if prior and (sorted(prior["materials"]), prior["room"]) != (sorted(row["materials"]), row["room"]):
                    mixed.add(tid)
                last[tid] = dict(row, material_at=frame["at"])
            elif prior and not row["materials"] and not row.get("material_unavailable"):
                row.update({k: prior[k] for k in ("materials", "video_ids", "room", "material_known", "channel", "material_at")})
            if tid in mixed:
                row["mixed"] = True
            if row["created"][:10] == frame["day"] or row.get("cost") or tid in history:
                history[tid].append(point(frame, row))
    return history


def point(frame, row):
    return {**{k: row.get(k) for k in (*MEASURES, "status", "ended", "materials", "target", "bid", "budget",
                                        "views", "shows", "net_roi", "switch")},
            **{k: frame.get(k) for k in ("at", "day", "source", "caliber", "seen_at")}}


def analyze(samples, *, cutoff=None, verified=None):
    """每次只分析同一平台日、计划、达人、场景的数据。"""
    limit = stamp(cutoff) if cutoff else None
    frames = sorted((f for f in samples if not limit or max(f["at"], f.get("seen_at") or "") <= limit),
                    key=lambda f: f["at"])
    if not frames:
        raise ValueError("截止时刻前没有读数")
    for key in ("plan", "day", "anchor", "scene", "account"):
        if len({f[key] for f in frames if f.get(key)}) > 1:
            raise ValueError(f"不能合并不同范围的 {key}")
    latest, videos, task_frames, rooms = {}, {}, [], set()
    for frame in frames:
        if frame.get("room"):
            rooms.add(frame["room"])
        kind = frame["kind"]
        if kind == "tasks":
            frame = dict(frame, rows=list(frame["rows"]))
            task_frames.append(frame)
        if frame.get("partial"):
            continue
        if kind == "videos":
            videos[frame.get("filter", "ok")] = frame
        else:
            latest[kind] = frame
    if len(rooms) > 1:
        raise ValueError("存在多个直播间场次，需先分场")
    history = task_history(task_frames)
    main = latest.get("main", {})
    tasks = [dict(r) for r in latest.get("tasks", {}).get("rows", [])]
    for row in tasks:
        if row["id"] in (verified or {}):
            row["creation"] = verified[row["id"]].get("q")
    changes = {}
    for tid, series in history.items():
        stop = next((b for a, b in zip(series, series[1:]) if a["ended"] is False and b["ended"] is True), None)
        breaks = [d for a, b in zip(series, series[1:]) if "break" in (d := interval(a, b))]
        if stop or breaks:
            changes[tid] = {"before_end": series[series.index(stop) - 1] if stop else None,
                            "ended": stop, "last": series[-1], "breaks": breaks,
                            "late": interval(stop, series[-1]) if stop and stop != series[-1] else None}
    closing = {**latest, **videos}
    return {**reconcile(main, latest, videos), "day": frames[-1]["day"], "at": frames[-1]["at"],
            "room": next(iter(rooms), ""), "anchor": main.get("anchor"), "name": main.get("name"),
            "scene": main.get("scene"), "bid": main.get("bid"), "plan": main.get("plan"), "marketing": main.get("marketing", {}),
            "target": main.get("target"), "sources": {k: {t: f.get(t) for t in ("at", "source", "window", "complete")}
                                                   for k, f in closing.items()},
            "groups": groups(tasks, task_frames, verified or {}, history), "tasks": tasks, "changes": changes,
            "history": dict(history)}
