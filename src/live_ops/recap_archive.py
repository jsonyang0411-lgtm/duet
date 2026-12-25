"""场次采样、只读账本关联和版本索引。采样与 sessions/*.jsonl 的写操作日志隔离。"""
from __future__ import annotations

import gzip
import json
import logging
import os
import re
import tempfile
import threading
import zlib
from collections import defaultdict
from pathlib import Path

from .recap import MEASURES, analyze, difference, ratio, total
from .recap_data import SOURCES, sample, stamp
from .recap_journal import advertiser_key
from .recap_observed import unified_actions
from .recap_report import render, fmt, count


_archive_lock = threading.Lock()


def _publish(path, data, *, exclusive=False):
    path.parent.mkdir(parents=True, exist_ok=True)
    fd, temp = tempfile.mkstemp(dir=path.parent, suffix=".tmp")
    try:
        with os.fdopen(fd, "wb") as out:
            out.write(data)
        if exclusive:
            os.link(temp, path)
        else:
            os.replace(temp, path)
    finally:
        # 发布结果以创建链接或替换文件为准，临时文件占用不能覆盖原结果。
        try:
            Path(temp).unlink(missing_ok=True)
        except OSError as exc:
            logging.getLogger(__name__).warning("清理临时文件失败（%s）", type(exc).__name__)


def _save(path, value):
    data = json.dumps(value, ensure_ascii=False, separators=(",", ":")).encode()
    if path.suffix == ".gz":
        data = gzip.compress(data, compresslevel=1, mtime=0)
    _publish(path, data)


def _read_sample(path):
    """保留损坏的原文件，同秒去重和回放均继续读取其他采样。"""
    try:
        with gzip.open(path, "rt", encoding="utf-8") as src:
            frame = json.load(src)
        if not isinstance(frame, dict) or not all(
                isinstance(frame.get(k), str) and frame[k] for k in ("kind", "at", "seen_at")):
            raise ValueError("复盘采样缺少类型或时间")
        if frame["kind"] == "tasks":
            rows = frame.get("rows")
            if not isinstance(rows, list) or any(
                    not isinstance(r, dict) or not isinstance(r.get("id"), (str, int)) for r in rows):
                raise ValueError("任务采样格式错误")
        return frame
    except (gzip.BadGzipFile, EOFError, zlib.error, ValueError) as exc:
        logging.getLogger(__name__).warning("跳过损坏的复盘采样 %s（%s）", path.name, type(exc).__name__)
        return None


def _key(value):
    return re.sub("[^0-9A-Za-z_-]", "", str(value))


def session_dir(root, session):
    return Path(root) / "sessions" / "recaps" / _key(session["key"])


def open_session(engine, snap):
    scope = snap.get("scope") or {}
    room = scope.get("room_id") or ""
    start = stamp(engine.now())
    pid = snap["plan"]["id"]
    key = f"{engine.day()}-{_key(pid)}-{_key(room if room != '0' and room else start)}"
    return {"day": engine.day(), "plan_id": pid, "account": engine.account_digest(), "key": key,
            "anchor": scope.get("anchor_id"), "scene": scope.get("scene"), "first": start,
            "advertiser_key": advertiser_key(engine.limits["account"]["expect_aavid"]),
            "room": room if room != "0" else "", "last_report_at": None, "off_since": None}


class Recorder:
    """巡检首轮确认开播后归入本场，其他线程直接记录已建立场次的读数。"""

    def __init__(self, engine, state):
        self.engine = engine
        self.lock = threading.Lock()
        self.publish(state.get("session"))
        self.local = threading.local()
        engine.recap_sink = self.observe

    def begin(self):
        self.local.pending = []

    def publish(self, session):
        # 仅巡检线程发布场次副本，查询线程不跨线程读取巡检中的可变字典。
        with self.lock:
            self.session = dict(session) if session else None

    def finish(self, session):
        pending, self.local.pending = getattr(self.local, "pending", None) or [], None
        if session:
            self.publish(session)
            for frame in pending:
                self.write(session, frame)

    def write(self, session, frame):
        if not session.get("key") or session["account"] != self.engine.account_digest():
            return
        if frame.get("plan") and frame["plan"] != session["plan_id"]:
            return
        if any(frame.get(k) and session.get(k) and frame[k] != session[k] for k in ("anchor", "room", "scene")):
            return
        directory = session_dir(self.engine.workspace, session)
        frame.update(account=session["account"], plan=session["plan_id"])
        suffix = _key(frame.get("filter", "list"))
        if frame.get("partial"):
            if not frame["rows"]:
                return
            suffix = "part-" + _key(frame["rows"][0]["id"])
        name = f"{_key(frame['at'])}-{frame['kind']}-{suffix}"
        path = directory / "samples" / f"{name}.json.gz"
        # 同一时刻的并发回读不能互相覆盖。相同快照再次命中时不重复落盘。
        with self.lock:
            index = 0
            while path.exists():
                previous = _read_sample(path)
                if previous is not None and dict(previous, seen_at=None) == dict(frame, seen_at=None):
                    return
                index += 1
                path = directory / "samples" / f"{name}-{index:04d}.json.gz"
            _save(path, frame)

    def observe(self, command, data, args, now):
        pending = getattr(self.local, "pending", None)
        with self.lock:
            session = self.session
        if pending is None and not session:
            return

        def record(kind, raw, source, at=now, partial=False):
            frame = sample(kind, raw, at, source)
            frame["seen_at"] = stamp(now)
            if partial:
                frame["partial"] = True
            if pending is not None:
                pending.append(frame)
            else:
                self.write(session, frame)

        if command == "dashboard":
            for kind, raw in (data.get("recap") or {}).items():
                if kind in SOURCES.values():
                    record(kind, raw, "看板/" + kind, raw.get("readAt") or data["observed_at"])
        elif command == "plan-roi-log" and session and "--id" in args:
            plan = args[args.index("--id") + 1]
            raw = data.get("rows")
            complete = (data.get("planId") == plan and data.get("listKey") == "present" and isinstance(raw, list)
                        and data.get("complete", True) is True and data.get("readToEnd", True) is True
                        and not any(data.get(k) for k in ("duplicateIds", "totalExceeded", "moduleErrors", "filterIds",
                                                          "statsMissing", "statsMapMissing"))
                        and all(data.get(k) in (None, len(raw)) for k in ("returned", "total"))
                        and all(isinstance(r, dict) and r.get("modifyTs") for r in raw))
            try:
                rows = [{"at": stamp(r["modifyTs"]), "before": r.get("beforeRoi2Goal")}
                        for r in raw] if complete else []
            except (ValueError, TypeError, AttributeError):
                complete, rows = False, []
            self.write(session, {"kind": "roi_log", "at": stamp(now), "seen_at": stamp(now), "plan": plan,
                                 "day": stamp(now)[:10], "complete": complete, "source": command,
                                 "rows": sorted(rows, key=lambda r: r["at"])})
        elif command == "readback":
            prefix = data["command"].split("-")[0]
            kind = {"heat": "tasks", "search": "search", "boost": "boost", "heating": "heating"}.get(prefix)
            if kind:
                record(kind, {"planId": data.get("planId"), "rows": [data["task"]]}, "回读/" + data["command"], partial=True)
        elif command == "uni-live-campaigns":
            for row in data["rows"]:
                record("main", {"主计划": row, "window": data.get("window"), "complete": data.get("complete")}, command)
        elif command in SOURCES:
            if command != "heating-list" and "--id" in args:
                pid = args[args.index("--id")+1]
                if data.get("planId") and data["planId"] != pid:
                    return
                data = dict(data, planId=pid)
            if command == "plan-live-videos" and "--status" in args:
                status = args[args.index("--status")+1]
                data = dict(data, filters={"status": {"name": status}})
                command_label = command + "/" + status
            else:
                command_label = command
            partial = ((command == "heating-list" and bool(data.get("filterIds")))
                       or (command == "heat-tasks" and "--task" in args))
            record(SOURCES[command], data, command_label, partial=partial)


def read_samples(directory, cutoff=None):
    limit = stamp(cutoff) if cutoff else None
    prior = {}
    for path in sorted((directory / "samples").glob("*.json.gz")):
        frame = _read_sample(path)
        if frame is None or (limit and max(frame["at"], frame["seen_at"]) > limit):
            continue
        # 历史结束任务在每次巡检重复出现，共享未变化的行，原始文件逐次保留。
        if frame["kind"] == "tasks":
            for i, row in enumerate(frame["rows"]):
                if row["id"] in prior and prior[row["id"]] == row:
                    frame["rows"][i] = prior[row["id"]]
                else:
                    prior[row["id"]] = row
        yield frame


def _subtract(end, start):
    out = dict(end)
    for field in (*MEASURES, "views", "shows"):
        out[field] = difference(end.get(field), start.get(field))
        if out[field] is not None and out[field] < 0:
            out[field] = None
    out.update(net_roi=ratio(out["net"], out["cost"]), refund_percent=None)
    return out


def _since_first(frames):
    """同日后场只展示各来源首次读数以来的可见变化，单场总量仍然未知。"""
    bases = {}
    for frame in frames:
        if frame.get("partial"):
            continue
        key = (frame["kind"], frame.get("filter"))
        if frame["complete"]:
            bases.setdefault(key, frame)
        base = bases.get(key, {"rows": [], "complete": False})
        out = dict(frame)
        if frame["kind"] == "main":
            for field in ("basic", "overall"):
                out[field] = _subtract(frame[field], base.get(field, {}))
            out["marketing"] = {}
        else:
            prior = {r["id"]: r for r in base["rows"]}
            out["rows"] = [_subtract(row, prior[row["id"]]) if row["id"] in prior else row
                           if base["complete"] and base["at"] <= (row.get("created") or "") <= frame["at"] else _subtract(row, {})
                           for row in frame["rows"]]
            if "room_stats" in frame:
                out["room_stats"] = _subtract(frame["room_stats"], base.get("room_stats", {}))
        yield out


def versions(root, cutoff=None):
    """截止时间以前，同一场的最新一版。"""
    limit = stamp(cutoff) if cutoff else None
    for folder in sorted((Path(root) / "sessions" / "recaps").glob("*/versions")):
        paths = sorted(folder.glob("*.json"), reverse=True)
        for path in paths:
            if limit and path.stem > _key(limit):
                continue
            report = json.loads(path.read_text(encoding="utf-8"))
            if not limit or report["closed"] <= limit:
                yield report
                break


def build_reports(frames, session, previous, verified):
    by_day = defaultdict(list)
    for f in frames:
        if f["kind"] != "roi_log":
            by_day[f["day"]].append(f)
    reports = []
    for day, part in sorted(by_day.items()):
        repeat = any(r["account"] == session["account"] and r["plan_id"] == session["plan_id"]
                     and r["key"] != session["key"] and day in r["days"]
                     and r.get("first", "") <= session.get("first", "") for r in previous)
        data = analyze(list(_since_first(part)) if repeat else part, verified=verified)
        if repeat:
            data["day_overall"] = next((f["overall"] for f in reversed(part) if f["kind"] == "main"), {})
            data["scope_note"] = "同日多播，单场无法准确拆分。以下仅列各来源首次观测以来的增量，不计入周总计。"
        reports.append(data)
    return reports


def report_actions(reports):
    return [a for r in reports for a in r.get("actions", [])]


def assign_actions(reports, actions):
    """按发起日期列入对应日。跨零点的同一动作在场次中只出现一次。"""
    days = {r["day"]: r for r in reports}
    for r in reports:
        r["actions"] = []
    for a in actions:
        days.get(a["at"][:10], reports[-1])["actions"].append(a)


def archive(root, session, frames, closed, *, actions=(), advice=(), appendix="", manual=()):
    """版本只追加。报告用同一批已落盘读数，复核不会改写原报告或发通知。"""
    with _archive_lock:
        return _archive(root, dict(session), frames, closed, actions, advice, appendix, manual)


def _archive(root, session, frames, closed, actions, advice, appendix, manual):
    from .recap_actions import evaluate, verified_creations
    closed = stamp(closed)
    folder = session_dir(root, session)
    folder.mkdir(parents=True, exist_ok=True)
    path = folder / "versions" / (_key(closed) + ".json")
    if path.is_file():
        return json.loads(path.read_text(encoding="utf-8"))
    previous = list(versions(root, closed))
    old = next((r for r in previous if r["key"] == session["key"]), None)
    frames = [f for f in frames if max(f["at"], f.get("seen_at") or "") <= closed]
    for field, target in (("plan", "plan_id"), ("account", "account"), ("room", "room"), ("anchor", "anchor"), ("scene", "scene")):
        if session.get(target) and any(f.get(field) and f[field] != session[target] for f in frames):
            raise ValueError(f"复盘范围不一致 {field}")
    prior = report_actions(old["reports"]) if old else []
    actions, gaps = unified_actions(frames, session, closed, actions, prior, manual)
    reports = build_reports(frames, session, previous, verified_creations(actions))
    if not reports:
        raise ValueError("本场没有真实平台读数")
    feedback = evaluate(actions, advice, frames)
    totals = {k: total([r["overall"] for r in reports], k) for k in MEASURES}
    totals["pay_roi"] = ratio(totals["gmv"], totals["cost"])
    totals["net_roi"] = ratio(totals["net"], totals["cost"])
    lines = [f"场次 {session['key']} · 业务日 {session['day']} · 首次观测 {session['first']}"]
    if len(reports) > 1:
        lines.append(f"跨零点，按平台自然日分别核算。已观测合计消耗 {fmt(totals['cost'])} 元，"
                     f"支付 {count(totals['orders'])} 单，支付 ROI {fmt(totals['pay_roi'])}，净 ROI {fmt(totals['net_roi'])}。")
    revision = {k: difference(totals[k], old["totals"][k]) for k in MEASURES} if old else None
    if old:
        lines.append(f"复核时间 {closed}，上一版本 {old['file']}。消耗变化 {fmt(revision['cost'])} 元、"
                     f"支付变化 {count(revision['orders'])} 单、GMV 变化 {fmt(revision['gmv'])} 元。")
    if gaps:
        lines.append(f"有 {gaps} 份 CLI 记录无法解析，操作明细可能不全。")
    if any(f["kind"] == "roi_log" and not f["complete"] for f in frames):
        lines.append("未取得平台 ROI 修改日志，仅依据执行凭据和采样核对。")
    assign_actions(reports, actions)
    for r in reports:
        r["room"] = session.get("room") or r["room"]
        lines.append(render(r))
    lines.extend([feedback, appendix])
    text = "\n\n".join(lines)
    filename = f"{session['day']}-summary.md"
    if old or (Path(root) / "sessions" / filename).exists():
        filename = f"{session['key']}-{_key(closed)}-summary.md"
    report = {**session, "end": session.get("end", closed), "closed": closed, "days": [r["day"] for r in reports], "file": filename,
              "totals": totals, "reports": [{k: v for k, v in r.items() if k not in ("tasks", "history")}
                                           for r in reports], "summary": text[:1500],
              "advice": list(advice), "revision": revision}
    target = Path(root) / "sessions" / filename
    # 完整正文先就位，版本索引最后发布。失败只回滚本次创建的文件，不覆盖已有复盘。
    _publish(target, text.encode(), exclusive=True)
    try:
        _save(path, report)
    except Exception:
        target.unlink()
        raise
    return report
