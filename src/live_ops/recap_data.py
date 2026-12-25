"""只把千川的原始读数投影成复盘事实。文件回放和日常采集共用，不访问平台。"""
from __future__ import annotations

import json
import math
import zipfile
from datetime import datetime, timedelta, timezone
from pathlib import Path

BEIJING = timezone(timedelta(hours=8))
SOURCES = {"uni-live-campaigns": "main", "heat-tasks": "tasks", "plan-live-videos": "videos",
           "boost-tasks": "boost", "search-boost-tasks": "search", "heating-list": "heating"}
FIELDS = {"cost": "costYuan", "orders": "payOrderCount", "gmv": "payOrderGmvYuan",
          "net": "netOrderAmountYuan", "net_orders": "netOrderCount", "net_roi": "netRoi",
          "refund_percent": "refundRatePercent"}
ASSIST = {"cost": "stat_cost", "orders": "total_pay_order_count",
          "gmv": "total_pay_order_gmv_include_coupon", "net": "total_order_settle_amount",
          "net_orders": "total_order_settle_count", "net_roi": "total_prepay_and_pay_settle_roi2_1h_assist"}


def stamp(value):
    """统一到北京时间，固定微秒位数，允许按字典序截断。"""
    if isinstance(value, (int, float)) or str(value).isdigit():
        epoch = float(value)
        try:
            value = datetime.fromtimestamp(epoch / 1000 if abs(epoch) >= 10**11 else epoch, BEIJING)
        except (OverflowError, OSError) as exc:
            raise ValueError("复盘时间超出范围") from exc
    if isinstance(value, str):
        value = datetime.fromisoformat(value.replace("Z", "+00:00"))
    if value.tzinfo:
        value = value.astimezone(BEIJING).replace(tzinfo=None)
    return value.isoformat(timespec="microseconds")


def _optional_stamp(value):
    if not value:
        return ""
    try:
        return stamp(value)
    except (ValueError, TypeError, AttributeError, OverflowError):
        return ""


def number(value):
    if isinstance(value, dict):
        if (value.get("known") is False or value.get("estimated") or value.get("controlType", 1) != 1
                or ("valueStr" in value and str(value["valueStr"] or "").strip() in ("", "-", "—", "－"))):
            return None
        value = value.get("value")
    if value is None or isinstance(value, bool):
        return None
    try:
        n = float(value)
        return n if math.isfinite(n) else None
    except (TypeError, ValueError):
        return None


def stats(raw):
    return {key: number((raw or {}).get(field)) for key, field in FIELDS.items()}


def _id(value):
    return str(value) if value and str(value) != "0" else ""


def identity(main):
    anchor = main.get("aweme") if isinstance(main.get("aweme"), dict) else {}
    room = main.get("room") if isinstance(main.get("room"), dict) else {}
    return {"plan": _id(main.get("id")), "scene": main.get("scene") or {1: "overall", 0: "uni"}.get(main.get("adlabScene")),
            "anchor": _id(anchor.get("id")), "anchor_key": _id(anchor.get("uniqueId")),
            "name": anchor.get("name") or "", "room": _id(room.get("id")), "room_status": room.get("statusName")}


def _row(kind, row):
    created = _optional_stamp(row.get("createTimeText") or row.get("createTime"))
    if kind == "videos":
        return dict(stats(row.get("overall")), id=_id(row.get("materialId")), video_id=row.get("videoId"),
                    # 上传时间不能证明本场新建，缺创建时间时保留未知。
                    created=created,
                    title=row.get("title"), product=row.get("productId"), refund_window="1h" if any(
                        "_1h" in k for k in row.get("metrics") or {}) else None)
    status = row.get("status") or {}
    if not isinstance(status, dict):
        status = {"name": str(status)}
    mode = row.get("mode") or {}
    if not isinstance(mode, dict):
        mode = {"name": str(mode)}
    metrics = row.get("metrics") or {}
    ended = status.get("ended") if type(status.get("ended")) is bool else None
    if status.get("group") in ("ended", "deleted"):
        ended = True
    elif status.get("group") in ("running", "paused", "pending"):
        ended = False if ended is None else ended
    item = {"id": _id(row.get("id")), "name": row.get("name") or "",
            "status": status.get("name") or status.get("delivery") or status.get("group"),
            "status_detail": status.get("detail"), "status_group": status.get("group"),
            "switch": status.get("switch"), "ended": ended,
            "created": created, "budget": number(row.get("budgetYuan")),
            "bid": number(row.get("bidYuan")), "target": number(row.get("ecpRoi2Goal"))}
    if kind in ("tasks", "boost", "search"):
        item.update(start=row.get("startTimeText"), end=row.get("endTimeText"))
    if kind == "heating":
        anchor = row.get("anchor") or {}
        return dict(item, anchor=_id(anchor.get("id")), anchor_key=_id(anchor.get("uniqueId")),
                    cost=number(metrics.get("cost")), shows=number(metrics.get("show")),
                    views=number(metrics.get("effectiveViewCount")))
    for key, name in ASSIST.items():
        suffix = "_for_roi2_1h_assist" if key in ("net", "net_orders") else "_for_roi2_assist"
        item[key] = number(metrics.get(name if key == "net_roi" else name + suffix))
    if kind == "tasks":
        mats = row.get("materials") or []
        original = bool(mats)
        if (isinstance(mats, list) and item["cost"] == item["orders"] == item["gmv"] == 0
                and item["net"] in (0, None)
                and all(isinstance(m, dict) and type(m.get("invalid")) is bool for m in mats)):
            mats = [m for m in mats if not m["invalid"]]
        valid = (row.get("materialsComplete") is not False and isinstance(mats, list) and bool(mats)
                 and all(isinstance(m, dict) and m.get("invalid", False) is False for m in mats))
        room = valid and all(m.get("kind") in ("room", "live") for m in mats)
        video = valid and all(m.get("kind") == "video" and _id(m.get("materialId")) for m in mats)
        ids = [_id(m.get("materialId")) for m in mats] if video else []
        mode_name = mode.get("name")
        custom = mode.get("code") == 0 or mode_name in ("custom", "控成本追投")
        nobid = mode.get("code") == 7 or mode_name in ("nobid", "放量追投")
        item.update(materials=ids, video_ids=[m.get("videoId") for m in mats] if video else [], room=room,
                    material_known=room or video,
                    material_unavailable=row.get("materialsComplete") is False or (original and not (video or room)),
                    channel="控成本追投" if custom else "画面放量" if nobid and room else
                    "视频放量" if nobid and video else "未归类",
                    goal=(row.get("goal") or {}).get("deepExternalAction"))
    return item


def sample(kind, data, at, source, *, full=None):
    """一次读取一个时间点。只有结构完整的列表才可对账，单目标回读只作时序证据。"""
    at = stamp(at)
    window = data.get("window") or {}
    start = _optional_stamp(data.get("day") or data.get("date") or window.get("startDate") or window.get("start") or at)
    day = (start or at)[:10]
    end = _optional_stamp(window.get("endDate") or window.get("end") or day)
    rows = data.get("rows")
    if full is None:
        full = data.get("列表完整", data.get("complete")) is True
    if (data.get("readToEnd") is False or data.get("duplicateIds") or data.get("totalExceeded")
            or data.get("statsMapMissing") or data.get("filterIds") or data.get("moduleErrors")
            or any(isinstance(n, dict) and (n.get("moduleErrors") or n.get("statsMissing"))
                   for n in data.get("notes") or [])):
        full = False
    if isinstance(rows, list) and any(data.get(k) not in (None, len(rows)) for k in ("returned", "total")):
        full = False
    frame = {"kind": kind, "at": at, "day": day, "source": source, "plan": _id(data.get("planId")),
             "window": [window.get("start"), window.get("end")], "complete": full and
             bool(start) and end[:10] == day}
    if kind == "main":
        main = data["主计划"]
        raw = main.get("stats") or {}
        status = main.get("status") or {}
        if not isinstance(status, dict):
            status = {"delivery": str(status)}
        scope = identity(main)
        marketing = (raw.get("overallMarketing") or {}).get("overall") or {}
        if scope["scene"] != "overall":
            marketing = {}
        bid = {7: "nobid", 0: "custom"}.get(main.get("smartBidType"), main.get("bid"))
        frame.update(scope, overall=stats(raw.get("overall")), basic=stats(raw.get("basic")), bid=bid,
                     target=None if bid == "nobid" else number(main.get("roi2Goal")), budget=number(main.get("budgetYuan")),
                     status=status.get("delivery"), switch=status.get("switch"),
                     marketing={k: number(marketing.get(k)) for k in ("roi", "costYuan", "settleAmountYuan")})
        return frame
    if not isinstance(rows, list):
        frame["complete"] = False
        rows = []
    by_id = {}
    for i, raw in enumerate(rows):
        if kind == "tasks" and data.get("materialsComplete") is False and (
                not raw.get("materials") or raw.get("id") in (data.get("missingMaterialIds") or [])):
            raw = dict(raw, materialsComplete=False)
        row = _row(kind, raw)
        key = row["id"]
        if not key or key in by_id and by_id[key] != row:
            frame["complete"] = False
        by_id[key or f"?{i}"] = row
    frame["rows"] = list(by_id.values())
    status = (data.get("filters") or {}).get("status") or {}
    if not isinstance(status, dict):
        status = {"name": str(status)}
    if kind == "videos":
        frame["filter"] = "ok" if data.get("all_status") else status.get("name", "ok")
        frame["room_stats"] = stats((data.get("liveRoom") or {}).get("overall"))
        frame["all_status"] = data.get("all_status") is True
    if kind in ("tasks", "search") and status and str(status.get("code")) != "30":
        frame["complete"] = False
    return frame


def archive_inputs(directory: Path, cutoff=None):
    """从已有归档读取收盘及分时证据。按内嵌读取时间截断，禁止拿晚到文件补早期缺口。"""
    limit = stamp(cutoff) if cutoff else None
    seen = {}

    def ingest(name, raw):
        data = json.loads(raw)
        at = stamp(data["读取时间"])
        if limit and at > limit:
            return
        supplement = name.startswith("补查-")
        kind = "videos" if supplement else SOURCES.get(data.get("来源"))
        if not kind:
            return
        frame = sample(kind, data, at, name)
        if frame["day"] != at[:10]:
            return  # 同一压缩包里也有另一天的对照查询
        if supplement and "列表完整" not in data and "complete" not in data and isinstance(data.get("rows"), list):
            frame["supplement"] = True
        seen.setdefault((kind, frame.get("filter"), at, frame["plan"]), frame)

    timeline = directory / "本场分时快照.zip"
    if timeline.is_file():
        with zipfile.ZipFile(timeline) as z:
            for name in sorted(z.namelist()):
                if name.endswith(".json"):
                    ingest(name, z.read(name))
    for pattern in ("关停前-*.json", "关停后-*.json", "补查-*.json"):
        for path in sorted(directory.glob(pattern)):
            ingest(path.name, path.read_bytes())
    return sorted(seen.values(), key=lambda f: f["at"])
