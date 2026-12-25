"""用账本核实执行结果。审批与建议只提供关联，不能单独证明平台已发生变更。"""
from __future__ import annotations

import json
import re
from collections import defaultdict
from datetime import datetime

from .recap import interval, point, ratio
from .recap_data import stamp
from .recap_report import count, fmt, cell
from .recap_observed import SOURCES


def fold_actions(ledger, session, cutoff, plans, approvals, *, frames=(), require_account=False):
    """先按事件可见时刻截断，再按 Q 单折叠。补核仍沿用最初执行时间。"""
    events = defaultdict(list)
    cutoff = stamp(cutoff)
    anchors = {f[k] for f in frames if f["kind"] == "main" for k in ("anchor", "anchor_key") if f.get(k)}
    if session.get("anchor"):
        anchors.add(session["anchor"])
    owned = {row["id"] for f in frames if f["kind"] == "heating" for row in f["rows"]
             if row.get("id") and anchors.intersection((row.get("anchor"), row.get("anchor_key")))}
    for entry in ledger:
        q = entry["plan_id"]
        plan = plans.get(q, {})
        at = stamp(entry.get("claimed_at") or entry["at"])
        known = stamp(entry.get("reviewed_at") or entry["at"])
        if not session["first"][:19] <= at <= session.get("end", cutoff) or known > cutoff:
            continue
        accounts = {r["account_digest"] for r in (entry, plan) if r.get("account_digest")}
        heating = entry["action"].startswith("heating_")
        # 线上账本必须能证明账号。离线回放旧版已归档的 Q 单时仍核对所有可见身份。
        if accounts and accounts != {session["account"]}:
            continue
        if not accounts and (require_account or heating or entry.get("digest")):
            continue
        live_ids = {r["live_plan_id"] for r in (entry, plan) if r.get("live_plan_id")}
        if live_ids and live_ids != {session["plan_id"]}:
            continue
        if not live_ids:
            if not heating:
                continue
            args = (plan.get("calls") or [(None, [])])[0][1]
            anchor = dict(zip(args, args[1:])).get("--aweme")
            targets = {str(t["id"]) for t in plan.get("targets", [])}
            targets.update(str(r["task_id"]) for r in entry.get("results", []) if r.get("task_id"))
            if anchor and anchor not in anchors:
                continue
            if not anchor and not (targets and targets <= owned):
                continue
        if session.get("scene") and any(r.get("scene") and r["scene"] != session["scene"] for r in (entry, plan)):
            continue
        events[q].append((known, entry))
    result = []
    for q, versions in events.items():
        versions.sort(key=lambda pair: pair[0])
        row = versions[-1][1]
        plan, card = plans.get(q, {}), approvals.get(q, {})
        stop = plan.get("requires_stop") or {}
        targets = [str(t["id"]) for t in plan.get("targets", [])]
        results = row.get("results") or []
        children = []
        for i in range(max(len(results), len(targets), 1)):
            detail = results[i] if i < len(results) else {}
            tid = row.get("verified_task_id") or detail.get("task_id") or detail.get("created_id")
            if not tid and i < len(targets):
                tid = targets[i]
            if row["action"] == "plan_roi":
                tid = session["plan_id"]
            outcome = detail.get("outcome")
            if row.get("verified_task_id") and row["state"] == "verified_success":
                outcome = "VERIFIED"
            elif outcome == "VERIFIED" and (detail.get("exit_code") or detail.get("platform_writes") == 0):
                outcome = "UNCERTAIN"
            elif row["state"] == "uncertain" and len(results) == 1 and outcome == "VERIFIED":
                outcome = "UNCERTAIN"
            elif row["state"] == "failed":
                outcome = "FAILED"
            children.append({"id": str(tid or ""), "outcome": outcome or ("未执行" if i else row["state"])})
        calls = plan.get("calls") or []
        args = calls[0][1] if calls else []
        params = {k: v for k, v in zip(args, args[1:]) if k in ("--from", "--to", "--budget", "--duration", "--bid", "--roi", "--videos", "--add-videos", "--remove-videos")}
        result.append({"q": q, "action": row["action"], "at": stamp(row.get("claimed_at") or row["at"]),
                       "known": versions[-1][0], "state": row["state"], "children": children, "params": params,
                       "events": [{"at": time, "state": e["state"]} for time, e in versions],
                       "budget": 0 if row["state"] == "failed" else row.get("budget_delta_yuan"),
                       "group": card.get("group_id") or q, "approval": card.get("status"), "stop": stop.get("plan_id"),
                       "old_ids": stop.get("tasks", []), "replaces": plan.get("replaces")})
    return sorted(result, key=lambda a: a["at"])


def facts(engine, store, session, cutoff, *, frames=()):
    ledger = engine.ledger_rows()
    plans, approvals = {}, {}
    for row in ledger:
        pid = row["plan_id"]
        if pid in plans or not re.fullmatch("Q[0-9]+", pid):
            continue
        if stamp(row["at"]) < session["first"][:19]:
            continue
        path = engine.plans_dir / (pid + ".json")
        if path.is_file():
            plan = json.loads(path.read_text(encoding="utf-8"))
            if plan.get("digest") == row.get("digest") == engine.plan_digest(plan):
                plans[pid] = plan
        if store:
            approvals[pid] = store.get(pid) or {}
    actions = fold_actions(ledger, session, cutoff, plans, approvals, frames=frames, require_account=True)
    advice = store.recap_advice(session["first"][:19], cutoff, scope=session) if store else []
    return actions, advice


def verified_creations(actions):
    return {c["id"]: a for a in actions if a["action"] == "heat_start" and a["state"] == "verified_success"
            for c in a["children"] if c["outcome"] == "VERIFIED" and c["id"]}


def _points(series, at):
    before = [p for p in series if max(p["at"], p.get("seen_at") or "") < at]
    after = [p for p in series if p["at"] >= at]
    result = {"上次读取": before[-2] if len(before) > 1 else None,
              "操作前": before[-1] if before else None, "回读": after[0] if after else None}
    for minutes in (5, 15):
        # 使用到达观察时长后的首个采样，显示实际时间，过远的读数不代替该观察点。
        def distance(p):
            return (datetime.fromisoformat(p["at"]) - datetime.fromisoformat(at)).total_seconds() - minutes * 60
        result[f"约{minutes}分钟"] = next((p for p in after if 0 <= distance(p) <= 60), None)
    result["收盘"] = after[-1] if after else None
    return result


def _series(frames, ids):
    data = defaultdict(list)
    anchors = {f[k] for f in frames if f["kind"] == "main" for k in ("anchor", "anchor_key") if f.get(k)}
    for f in sorted(frames, key=lambda x: x["at"]):
        if f["kind"] == "main":
            for key in ("basic", "overall"):
                p = point(f, f[key])
                p.update(target=f["target"], budget=f.get("budget"), marketing_roi=f["marketing"].get("roi"),
                         share=ratio(f["basic"].get("cost"), f["overall"].get("cost")))
                data[key, f["plan"]].append(p)
        elif f["kind"] not in ("videos", "roi_log"):
            for row in f["rows"]:
                if row["id"] not in ids:
                    continue
                if f["kind"] == "heating" and not anchors.intersection((row.get("anchor"), row.get("anchor_key"))):
                    continue
                data[f["kind"], row["id"]].append(point(f, row))
    return data


def evaluate(actions, advice, frames):
    obs = _series(frames, {c["id"] for a in actions for c in a["children"]})
    lines = ["## 操作前后与建议结果", "",
             "时间为北京时间。直接调用按命令发起时刻记录。平台变化可能来自手动操作或系统调控，"
             "仅有快照时列出变化区间。同期动作、回传或缺少对照时，不单独归因。"]
    for a in actions:
        family = a["action"].split("_")[0]
        kind = {"plan": "basic", "heat": "tasks", "search": "search", "heating": "heating", "boost": "boost"}[family]
        source = a.get("source", "robot")
        observed = "evidence" in a
        label = SOURCES[source]
        lines += ["", f"### {label} · {a['action']} · {a['state']} · {a['q']}", ""]
        if observed:
            when = f"{a['since']} 至 {a['at']}" if a.get("since") else a["at"]
            lines.append(f"变化时间 {when}。依据 {cell(a['evidence'])}，可见于 {a['known']}。")
        else:
            prefix = "审批组" if source == "robot" else "调用分组"
            group = f"{prefix} {a['group']}。" if a["group"] else ""
            lines.append(f"发起 {a['at']}，记录可见 {a['known']}。{group}")
            if a.get("returned"):
                writes = a["writes"] if a["writes"] is not None else "未知"
                lines.append(f"CLI 返回 {a['returned']}，结果 {a['overall']}，平台写请求 {writes} 次。")
            if a.get("reason"):
                lines.append("操作目的 · " + cell(a["reason"]))
        if a["params"]:
            lines.append("，".join(k.removeprefix("--") + "=" + cell(str(v)) for k, v in a["params"].items()))
        if a["action"] == "heat_bid":
            lines.append("按下方读数核对起量时刻。缺商品价格或主计划暂停联动记录时，无法单独判断出价贡献。")
        if a["stop"]:
            lines.append(f"依赖关停 {a['stop']}，旧任务 {'、'.join(a['old_ids'])}，分别核对。")
        for c in a["children"]:
            tid = c["id"]
            step = {"budget": " · 预算", "duration": " · 时长"}.get(c.get("field"), "")
            lines.append(f"- {tid or '缺任务编号'}{step} · {c['outcome']}")
            if c.get("before") is not None or c.get("after") is not None:
                lines.append(f"  - 原值 {c.get('before', '—')}，回读 {c.get('after', '—')}")
            if c["outcome"] not in ("VERIFIED", "OBSERVED") or not tid:
                c["evaluation"] = {"NO_CHANGE": "未变化", "FAILED": "失败", "未执行": "未执行",
                                   "VERIFIED": "缺目标编号"}.get(c["outcome"], "待复核")
                lines.append("  - " + c["evaluation"])
                continue
            c["evaluation"] = "数据不足"
            for scope in ([kind, "overall"] if kind == "basic" else [kind]):
                series = obs[scope, tid]
                pts = _points(series, a["at"])
                if observed and a.get("since"):
                    pts["操作前"] = next((p for p in series if p["at"] == a["since"]), None)
                c.setdefault("points", {})[scope] = pts
                if a["action"] == "heat_bid":
                    start = next((p for p in series if p["at"] >= a["at"] and pts["操作前"] and
                                  p["day"] == pts["操作前"]["day"] and p["cost"] is not None and
                                  pts["操作前"]["cost"] is not None and p["cost"] > pts["操作前"]["cost"]), None)
                    lines.append("  - 调价后首次观察到消耗增加 " + (start["at"] if start else "未确认"))
                title = {"overall": "整体", "basic": "主计划自身", "tasks": "追投", "search": "搜索",
                         "heating": "加热", "boost": "一键起量"}[scope]
                lines.append("  - " + title + " · " + "，".join(
                    f"{name} {p['at'][11:19]}（{fmt(p['cost'])} 元、{count(p['orders'])} 单）"
                    if p else name + " 缺失" for name, p in pts.items()))
                for name in ("操作前", "回读"):
                    p = pts[name]
                    if p:
                        values = [f"{label} {fmt(p[key])}" for label, key in
                                  (("目标", "target"), ("综合营销 ROI", "marketing_roi"), ("出价", "bid"),
                                   ("预算", "budget"), ("主计划占比", "share"))
                                  if p.get(key) is not None]
                        lines.append(f"  - {name} · {p['source']} · {p.get('status') or '—'} " + "、".join(values))
                periods = [("操作前", pts["上次读取"], pts["操作前"]),
                           ("即时变化", pts["操作前"], pts["回读"]),
                           ("约5分钟", pts["回读"], pts["约5分钟"]),
                           ("约15分钟", pts["回读"], pts["约15分钟"]),
                           ("回读至收盘", pts["回读"], pts["收盘"])]
                for name, start, end in periods:
                    if not start or not end or end["at"] <= start["at"]:
                        continue
                    delta = interval(start, end)
                    c.setdefault("periods", {}).setdefault(scope, {})[name] = delta
                    if "break" in delta:
                        lines.append(f"  - {name} · {delta['break']}，该区间不比较。")
                        continue
                    if name not in ("操作前", "即时变化") and delta["views" if scope == "heating" else "orders"] is not None:
                        c["evaluation"] = "可观察"
                        c.setdefault("delta", {})[scope] = delta
                    others = [b["q"] for b in actions if b["q"] != a["q"] and b["state"] not in ("failed", "no_change")
                              and start["at"] <= b["at"] <= end["at"]]
                    delta["other_actions"] = others
                    concurrent = "、".join(others[:3]) or "未记录"
                    if len(others) > 3:
                        concurrent += f" 等 {len(others)} 条"
                    specific = (f"展示 {count(delta['shows'])}，有效看播 {count(delta['views'])}，"
                                f"看播成本 {fmt(delta['view_cost'])} 元，人群及成交贡献待核对" if scope == "heating" else
                                f"{count(delta['orders'])} 单，每分钟 {fmt(delta['orders_per_min'])} 单，"
                                f"支付 ROI {fmt(delta['pay_roi'])}，净成交额变化 {fmt(delta['net'])} 元，"
                                f"支付单成本 {fmt(delta['cpa'])} 元，净单成本 {fmt(delta['net_cpa'])} 元")
                    if delta.get("net_fell"):
                        specific += "，净值回落，可能含退款"
                    lines.append(f"  - {name} · {delta['seconds']:.1f} 秒内增量 {fmt(delta['cost'])} 元，"
                                 f"每分钟 {fmt(delta['cost_per_min'])} 元，{specific}。"
                                 f"同期其他动作 {concurrent}。")
    if advice:
        lines.append("审批记录为读表时的状态，不代表操作当时的状态。")
        lines += ["", "| 建议 | 运营反馈 | 执行结果 | 可观察结果 | 评价限制 |", "|---|---|---|---|---|"]
        by_id = {a["q"]: a for a in actions}
        for item in advice:
            ids = item["plan_ids"]
            cards = item.get("approvals", {})
            states = [q + (" 审批记录 " + cards[q]["status"] if q in cards else "") + " " +
                      by_id.get(q, {}).get("state", "未见执行") for q in ids]
            if cards and item.get("approvals_at"):
                states.append("读表时间 " + item["approvals_at"])
            results = [c["evaluation"] for q in ids for c in by_id.get(q, {}).get("children", [])]
            feedback = {"adopted": "已采纳", "pending": "未反馈", "rejected": "未采纳",
                        "expired": "已过期", "failed": "未完成"}.get(item["status"], item["status"])
            lines.append(f"| {item['advice_id']} | {feedback} | {'、'.join(states) or '口头反馈'} | "
                         f"{'、'.join(results) or '无执行证据'} | 无独立对照 |")
    return "\n".join(lines)
