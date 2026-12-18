"""P17. One screen for the operator. Counts come from the local ledgers, never a model."""
from __future__ import annotations

import json
import sqlite3
from contextlib import closing
from datetime import datetime, timedelta
from pathlib import Path

from .pipeline import day, label

PREFIX = "【达人跟进】"


def count(path, sql, *args):
    try:
        with closing(sqlite3.connect(Path(path).resolve().as_uri() + "?mode=ro", uri=True, timeout=0.3)) as db:
            return str(db.execute(sql, args).fetchone()[0])
    except sqlite3.Error:
        return "未知"


def samples(row):
    sent = json.loads(row["shipped_codes"])
    missing = [c for c in json.loads(row["selected_codes"]) if c not in sent]
    if row["order_nos"] != "[]" and missing:
        return "已寄 " + ("、".join(sent) or "未核实") + "，选款待核对 " + "、".join(missing)
    return ""


def render(deals, period, stats, waiting=None):
    now = deals.clock()
    today = day(now)
    rows = deals.rows("stage!='closed' OR d.updated_at>=? ORDER BY d.id", datetime.fromisoformat(today).timestamp())
    live = [r for r in rows if r["live_date"] == today and r["stage"] in ("scheduled", "pre_live_ready")]
    problems = [r for r in live if r["stage"] != "pre_live_ready"]
    due = [r for r in rows if 0 < r["next_action_at"] <= now and r not in live]
    if waiting is None:
        from .proposals import MAX_AGE_SEC
        waiting = count(deals.settings.db_file, "SELECT COUNT(DISTINCT bundle) FROM items WHERE state='proposed' "
                        "AND created_at>=?", now - MAX_AGE_SEC)
    if period == "morning":
        lines = [f"早报 {today}｜今日待播 {len(live)}，就绪 {len(live)-len(problems)}",
                 f"待核对 {len(problems)}｜到期跟进 {len(due)}｜待批卡 {waiting}"]
        lines.extend(label(r) + " · " + (r["issues"] or "待巡检")[:36] for r in problems[:3])
        if due:
            lines.append("跟进 " + "、".join(label(r) for r in due[:3]))
    else:
        yesterday = (datetime.fromtimestamp(now).date() - timedelta(days=1)).isoformat()
        previous = deals.rows("live_at>=? AND live_at<?", datetime.fromisoformat(yesterday).timestamp(),
                              datetime.fromisoformat(today).timestamp())
        known = [r["scene_net"] for r in previous if r["scene_net"] is not None]
        net = f"¥{sum(known):,.2f}（{len(known)}/{len(previous)} 场有数据）" if known else "待补场次数据" if previous else "无已记录场次"
        stats = stats if stats.get("day") == today else {}
        done, cards = stats.get("done", 0), stats.get("cards", 0)
        rate = f"{done/(done+cards):.0%}" if done + cards else "暂无样本"
        rules = count(Path(deals.settings.agent_home) / "memory.db",
                      "SELECT COUNT(*) FROM memories WHERE state='pending_review' AND (expires_at IS NULL OR expires_at>?)", now)
        pending = count(deals.settings.db_file, "SELECT COUNT(*) FROM trust_levels WHERE phase='pending'")
        lines = [f"晚报 {today}｜今日更新 {sum(day(r['updated_at']) == today for r in rows)} 项合作",
                 f"签收 {sum(bool(r['signed_at']) and day(r['signed_at']) == today for r in rows)}｜"
                 f"已播 {sum(bool(r['live_at']) and day(r['live_at']) == today for r in rows)}｜待批卡 {waiting}",
                 f"自动闭环率 {rate}（自动 {done}，提审 {cards}）", f"昨日净成交 {net}",
                 f"新规则待确认 {rules}｜转正申请 {pending}"]
    diffs = [label(r) + " · " + samples(r) for r in rows if r["stage"] != "closed" and samples(r)]
    lines.extend(diffs[:3])
    return PREFIX + "\n".join(lines)
