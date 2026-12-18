"""离线复盘 LiveOps。当日看分布，用 --id Q123 或链路号展开各步。"""

from __future__ import annotations

import argparse
import json
import math
from collections import defaultdict
from datetime import date, datetime, timedelta
from pathlib import Path
from statistics import median

from .trace import LOG_NAME, _ZONE


def read_events(workspace):
    for suffix in (".3", ".2", ".1", ""):
        path = Path(workspace) / "logs" / (LOG_NAME + suffix)
        if not path.exists():
            continue
        with path.open(encoding="utf-8", errors="replace") as lines:
            for line in lines:
                try:
                    row = json.loads(line)
                    row["start"] = datetime.fromisoformat(row["at"])
                    row["end"] = row["start"] + timedelta(milliseconds=row["ms"])
                    if row["stage"] in ("queue", "merge"):
                        row["end"] = row["start"]
                        row["start"] -= timedelta(milliseconds=row["ms"])
                    yield row
                except (TypeError, ValueError, KeyError, OverflowError):
                    continue  # 文件仍在追加，末行可能不完整


def linked(rows, key):
    """通过图片、续句和审批编号把跨线程、跨日的事件串起来。"""
    edges = defaultdict(set)
    for r in rows:
        t = r["trace_id"]
        for other in (r.get("related"), r.get("plan_id")):
            if other:
                edges[t].add(other)
                edges[other].add(t)
    found, todo = set(), [key]
    while todo:
        t = todo.pop()
        if t not in found:
            found.add(t)
            todo.extend(edges[t] - found)
    return [r for r in rows if r["trace_id"] in found]


def intervals(rows):
    """机器人回复按收消息至末次正文送达计算，人工等待按卡片送达至收到审批计算。"""
    inputs, delivered, cards = {}, {}, {}
    for r in rows:
        tid = r["trace_id"]
        if r["stage"] == "message":
            inputs[tid] = r["start"]
        elif r["stage"] == "send" and r["ok"] and not r.get("ack"):
            delivered[tid] = r["end"]
        elif r["stage"] == "card":
            cards[r["plan_id"]] = tid
    for tid in dict.fromkeys(cards.values()):
        if tid in inputs and tid in delivered:
            yield "消息至出卡", tid, round((delivered[tid] - inputs[tid]).total_seconds() * 1000)
    for tid, when in delivered.items():
        if tid in inputs:
            yield "消息至回复", tid, round((when - inputs[tid]).total_seconds() * 1000)
    for r in rows:
        if r["stage"] != "decision":
            continue
        received, sent = inputs.get(r["trace_id"]), delivered.get(cards.get(r["plan_id"]))
        if sent and received and received >= sent:
            cards.pop(r["plan_id"])
            yield "等审批", r["plan_id"], round((received - sent).total_seconds() * 1000)


def abnormal(row):
    if row.get("ok") is not False:
        return False
    if row["stage"] == "blocked" and row.get("reason") in ("invalid_approval","wrong_id","not_seen","expired"):
        return False
    if row.get("category") in ("budget","risk","input","target") and not row.get("write_started"):
        return row["stage"] in ("cli", "execute", "review")
    return True


def report(rows, detail=False):
    if not rows:
        return "没有匹配的追踪记录"
    rows = sorted(rows, key=lambda r: r["start"])
    lines = []
    samples = defaultdict(list)
    outcomes = defaultdict(int)
    errors = defaultdict(int)
    failed = {r["trace_id"] for r in rows if abnormal(r)}
    for r in rows:
        label = r["stage"] + (" " + r["name"] if r.get("name") else "")
        if r["stage"] == "cli":
            label += " 写入" if r["execute"] else " 只读/预览"
        if detail:
            extra = " ".join(f"{k}={v}" for k, v in r.items() if k not in {
                "at", "start", "end", "trace_id", "span", "parent", "stage", "name", "execute", "ms", "ok"})
            status = "正常" if r["ok"] else "异常" if abnormal(r) else "拦截"
            lines.append(f"{r['at']} {r['trace_id']} {label} {r['ms']}ms {status} {extra}".rstrip())
        if r["stage"] not in ("card", "result", "decision", "attachment", "join", "superseded"):
            if abnormal(r):
                label += "（异常）"
                errors[label] += 1
            samples[label].append(r["ms"])
        elif r["stage"] == "result":
            outcomes[r["status"]] += 1
        if r["stage"] == "model":
            for k in ("first_chunk_ms", "first_text_ms", "first_tool_ms", "reasoning_ms", "retry_wait_ms"):
                if k in r:
                    samples[k].append(r[k])
    slow = []
    for label, key, ms in intervals(rows):
        if detail:
            lines.append(f"{label} {key} {ms}ms")
        group = "异常" if key in failed else "正常"
        samples[label if label == "等审批" else f"{label}（{group}）"].append(ms)
        if label == "消息至回复":
            slow.append((ms, key))
    if not detail:
        if outcomes:
            lines.append("审批结果  " + "  ".join(f"{status} {n}" for status, n in sorted(outcomes.items())))
        lines.append("阶段｜次数｜异常｜均值｜中位数｜P95｜最长（毫秒，各阶段有嵌套）")
        for label, values in sorted(samples.items()):
            values.sort()
            n = len(values)
            lines.append(f"{label}｜{n}｜{errors[label]}｜{sum(values)/n:.1f}｜{median(values):g}｜{values[math.ceil(n*.95)-1]}｜{values[-1]}")
        lines.extend(f"慢回复 {key} {ms}ms" for ms, key in sorted(slow, reverse=True)[:5])
    return "\n".join(lines)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--workspace", type=Path)
    choice = parser.add_mutually_exclusive_group()
    choice.add_argument("--day", type=date.fromisoformat, default=datetime.now(_ZONE).date(), help="北京时间自然日")
    choice.add_argument("--id", help="链路号或 Q 单号")
    args = parser.parse_args()
    if not args.workspace:
        from .settings import load
        args.workspace = load().workspace
    rows = read_events(args.workspace)
    if args.id:
        key = args.id.upper() if args.id.lower().startswith("q") else args.id.lower()
        print(report(linked(list(rows), key), True))
    else:
        print(report([r for r in rows if r["start"].date() == args.day]))


if __name__ == "__main__":
    main()
