#!/usr/bin/env python3
"""大脑复盘（2026-12-02）：大脑（PRM_PLAN=on）每一次定了什么、后来人是怎么办的，哪几次要看。

  python3 tools/report/plan_review.py <prm.db | webot-backup-*.zip | 放备份的文件夹> [--days N] [--all] [--json]

店主 2026-12-02：「做 2」= 大脑判错了自己记下来，不用他贴给人看。机器人已经把要用的都记在 ``prm.db`` 里了（``plans``
表的 ``plan`` / ``done``，草稿 ``action_packets``，合作单记录 ``deal_events``，任务 ``tasks``，手动建的单 ``hand_samples``），
所以这里什么都不用机器人多做：只读地把它们对起来（URI ``mode=ro``、``query_only``；备份的 zip 先把 ``data/prm.db`` 解到一个
0700 的临时文件夹，用完删掉；机器人开着时读它正在用的库也行）。PC 每天的备份（tools/backup/backup.py）传到 Mac 以后在 Mac
上跑；PC 上直接对着 ``dist\\data\\prm.db`` 跑也一样。

每个正式版的计划（``mode`` on）一条，看它后面（到她下一个计划、最多 24 小时）发生了什么，归成一种（``VERDICTS``，
前面的先算）：

- 没答上：大脑没答、答不了、没有 worker（``done.fallback``，或者行是 failed），这一批照老办法走的；
- 你没照它办：它开的寄样任务你回了「不办」、那张寄样单你点了「不发」，它那份草稿你点了「不发」，它起的「建链接」没建成；
- 你自己回的：它的草稿没发出去，你在这个聊天里亲手回了她（``operator_message``）；
- 你改了再发：草稿改过才发；
- 它漏了：它没提寄样，后来有人手动建了她的寄样单（48 小时内），或者它没提链接 / 口令，后来你发了「建链接」；
- 它没把握：``sure`` 是 low（什么都没办、草稿等人）；
- 只记了：没有草稿、什么都没起（人工接管、暂停、读晚了的）；
- 草稿没用上：草稿被她后来的话顶掉了、模型说不用回、没发出去，也没人亲手回（不算谁对谁错）；
- 还没结果：草稿、任务还在等；
- 照办了：草稿照原样发了，任务执行了。

输出里有达人的名字和聊天里的话（号码是机器人记的时候就打过码的）：是给店主和帮他调规矩的人看的，只打印，不写进仓库、
不发给任何人。``--json`` 给每个计划一条记录；``--all`` 把「照办了」「只记了」「草稿没用上」「还没结果」的也整条列出来。

改规矩的地方是 ``tools/claude_relay/plan_rules.md``（「容易判错的几种」：每条带出过的事）。
"""
from __future__ import annotations

import argparse
import contextlib
import json
import os
import shutil
import sqlite3
import statistics
import sys
import tempfile
import time
import zipfile
from pathlib import Path
from typing import Optional

DAYS = 2                     # plans of this many days before the newest thing in the database
AFTER_SEC = 24 * 3600        # what happened after a plan is looked for this long (or until her deal's next plan)
MISSED_SEC = 48 * 3600       # an order made by hand, a 「建链接」 of the admin's count as missed this long after a plan
LATE_SEC = 300               # a row still ``asked`` this long after it was made never got its answer
TEXT_CHARS = 120             # one quoted line
LINES_SHOWN = 6              # her lines shown of one plan (the newest)
HAND_SHOWN = 3               # hand replies shown of one plan
BACKUP_GLOB = "webot-backup-*.zip"
DB_MEMBER = "data/prm.db"    # the bot's database inside a backup (``bot/data/prm.db``)

OK, OPEN, VOID, RECORDED, LOW, MISSED, EDITED, HAND, OVERRULED, FALLBACK = (
    "ok", "open", "void", "recorded", "low", "missed", "edited", "hand", "overruled", "fallback")
VERDICTS = (FALLBACK, OVERRULED, HAND, EDITED, MISSED, LOW, RECORDED, VOID, OPEN, OK)      # (the first that fits)
WORDS = {OK: "照办了", OPEN: "还没结果", VOID: "草稿没用上", RECORDED: "只记了", LOW: "它没把握", MISSED: "它漏了",
         EDITED: "你改了再发", HAND: "你自己回的", OVERRULED: "你没照它办", FALLBACK: "没答上"}
QUIET = (OK, OPEN, VOID, RECORDED)            # not listed in full without ``--all``
TOOL_WORDS = {"sample_order": "寄样", "exclusive_link": "专属链接", "xhs_code": "小红书口令", "return_order": "退样单",
              "send_assets": "发资料", "find_account": "找她的平台号", "platform_other": "别的平台操作（万能工具）"}
FALLBACK_WORDS = {"timeout": "40 秒没答", "failed": "答不了", "no_worker": "没有 worker 接"}
STATUS_WORDS = {"sent": "发出去了", "dropped": "你点了不发", "superseded": "被顶掉、没发", "pending": "还在等你",
                "approved": "批了、还没发", "sending": "正在发", "executing": "平台上正在执行", "failed": "没发出去",
                "no_reply": "模型说不用回"}
TASK_WORDS = {"done": "执行了", "done_by_hand": "有人手动建了单", "dropped": "你回了不办", "ended": "没办成",
              "open": "还在办", "preparing": "在准备", "ready": "准备好了、等你执行", "waiting_admin": "在等你回",
              "waiting_creator": "在等她回", "executing": "正在建单"}
NO_PLANS = "这份数据库里还没有大脑正式版（PRM_PLAN=on）的计划"


class Unusable(Exception):
    """The source cannot be read (the message is the whole answer)."""


# ── the source ────────────────────────────────────────────────────────────

def newest_backup(folder: Path) -> Path:
    zips = sorted(folder.glob(BACKUP_GLOB), key=lambda p: p.name)
    if not zips:
        raise Unusable(f"{folder} 里没有 {BACKUP_GLOB}")
    return zips[-1]


@contextlib.contextmanager
def opened(source):
    """``(connection, label)`` of a prm.db, a backup zip, or a folder of backups (its newest): read only, a zip's
    database in a private folder that is removed afterwards."""
    path = Path(source).expanduser()
    if path.is_dir():
        path = newest_backup(path)
    if not path.is_file():
        raise Unusable(f"没有这个文件：{path}")
    tmp = None
    try:
        db_file = path
        if zipfile.is_zipfile(path):
            tmp = Path(tempfile.mkdtemp(prefix="plan-review-"))
            os.chmod(tmp, 0o700)
            with zipfile.ZipFile(path) as z:
                names = [n for n in z.namelist() if n.replace("\\", "/").endswith(DB_MEMBER)]
                if not names:
                    raise Unusable(f"{path.name} 里没有 {DB_MEMBER}")
                db_file = tmp / "prm.db"
                with z.open(sorted(names, key=len)[0]) as src, open(db_file, "wb") as dst:
                    shutil.copyfileobj(src, dst)
            os.chmod(db_file, 0o600)
        try:
            db = sqlite3.connect(f"file:{db_file.as_posix()}?mode=ro", uri=True)
            db.row_factory = sqlite3.Row
            db.execute("PRAGMA query_only = ON")
            db.execute("SELECT COUNT(*) FROM sqlite_master").fetchone()
        except sqlite3.Error as e:
            raise Unusable(f"{path.name} 打不开（{type(e).__name__}）") from None
        try:
            yield db, path.name
        finally:
            db.close()
    finally:
        if tmp is not None:
            shutil.rmtree(tmp, ignore_errors=True)


# ── reading ───────────────────────────────────────────────────────────────

def loaded(text, default):
    try:
        value = json.loads(text) if isinstance(text, str) and text else default
    except ValueError:
        return default
    return value if isinstance(value, type(default)) else default


def cut(text, limit: int = TEXT_CHARS) -> str:
    text = " ".join(str(text or "").split())
    return text if len(text) <= limit else text[:limit - 1] + "…"


def columns(db, table: str) -> set:
    try:
        return {r[1] for r in db.execute(f"PRAGMA table_info({table})")}
    except sqlite3.Error:
        return set()


def newest_time(db) -> float:
    """When the database was last written, as far as its rows say (a backup's own "now")."""
    newest = 0.0
    for table, column in (("deal_events", "at"), ("plans", "created_at"), ("plans", "planned_at"),
                          ("action_packets", "created_at"), ("action_packets", "decided_at")):
        try:
            got = db.execute(f"SELECT MAX({column}) FROM {table}").fetchone()[0]
        except sqlite3.Error:
            continue
        newest = max(newest, float(got or 0))
    return newest or time.time()


def clock(at, day: bool = True) -> str:
    try:
        return time.strftime("%m-%d %H:%M" if day else "%H:%M", time.localtime(float(at)))
    except (TypeError, ValueError, OverflowError, OSError):
        return "?"


def plan_rows(db, since: float) -> list:
    if not {"mode", "done", "plan", "lines"} <= columns(db, "plans"):
        return []
    return [dict(r) for r in db.execute(
        "SELECT * FROM plans WHERE mode = 'on' AND created_at >= ? ORDER BY created_at, id", (since,))]


def events(db, deal_id: int, start: float, end: float, kinds: tuple) -> list:
    marks = ",".join("?" for _ in kinds)
    return [{"kind": r["kind"], "actor": r["actor"], "at": float(r["at"]), "detail": loaded(r["detail"], {})}
            for r in db.execute(f"SELECT kind, actor, at, detail FROM deal_events WHERE deal_id = ? AND at >= ? AND at < ?"
                                f" AND kind IN ({marks}) ORDER BY at, id", (deal_id, start, end, *kinds))]


def record(db, row: dict, next_at: Optional[float], asof: float) -> dict:
    """One plan and what came of it."""
    plan, done = loaded(row["plan"], {}), loaded(row["done"], {})
    start = float(row["created_at"])
    end = min(next_at if next_at is not None else asof + 1, start + AFTER_SEC)
    party = db.execute("SELECT name FROM parties WHERE id = ?", (row["party_id"],)).fetchone()
    actions = [a for a in plan.get("actions") or [] if isinstance(a, dict) and a.get("tool")]
    tools = [str(a["tool"]) for a in actions]
    out = {"id": int(row["id"]), "at": start, "name": (party["name"] if party else "") or f"达人 {row['party_id']}",
           "deal": int(row["deal_id"]), "group": str(row["chat_id"] or "").endswith("@chatroom"),
           "state": row["state"], "problem": cut(row["problem"]), "fallback": str(done.get("fallback") or ""),
           "seconds": (float(row["planned_at"]) - start) if row["planned_at"] else None,
           "lines": [{"who": str(x.get("who") or "她"), "text": cut(x.get("text"))}
                     for x in loaded(row["lines"], []) if isinstance(x, dict)][-LINES_SHOWN:],
           "read": cut(plan.get("read"), 200), "reply": cut(plan.get("reply"), 200), "sure": str(plan.get("sure") or ""),
           "ask": cut(plan.get("ask_admin"), 200), "tools": tools,
           "actions": [{"tool": str(a["tool"]), "what": cut((a.get("args") or {}).get("what")
                                                              if isinstance(a.get("args"), dict) else ""),
                        "why": cut(a.get("why"))} for a in actions],
           "draft": None, "task": None, "link": done.get("link"), "find": bool(done.get("find")),
           "asked": bool(done.get("asked")), "hand": [], "missed": [], "settled": bool(done)}
    if done.get("draft"):
        p = db.execute("SELECT id, status, edited, text, final_text, route, kind, tool FROM action_packets WHERE id = ?",
                       (int(done["draft"]),)).fetchone()
        if p is not None:
            out["draft"] = {"id": int(p["id"]), "status": p["status"], "edited": bool(p["edited"]),
                            "text": cut(p["text"], 200), "final": cut(p["final_text"], 200),
                            "by_bot": p["status"] == "sent" and (p["route"] or "review") != "review",
                            "route": p["route"] or "", "kind": p["kind"] or "", "tool": p["tool"] or ""}
    if done.get("task") and columns(db, "tasks"):
        t = db.execute("SELECT id, state, close_why, packet_id FROM tasks WHERE id = ?", (int(done["task"]),)).fetchone()
        if t is not None:
            order = (db.execute("SELECT status FROM action_packets WHERE id = ?", (int(t["packet_id"]),)).fetchone()
                     if t["packet_id"] else None)
            out["task"] = {"id": int(t["id"]), "state": t["state"], "why": t["close_why"] or "",
                           "order": int(t["packet_id"]) if t["packet_id"] else None,
                           "order_status": order["status"] if order is not None else ""}
    chat = str(row["chat_id"] or "")
    for e in events(db, row["deal_id"], start, end, ("operator_message",)):
        where = str(e["detail"].get("chat") or "")
        if where and chat and where != chat:           # (a hand reply in another chat of hers answers something else)
            continue
        out["hand"].append({"at": e["at"], "text": cut(e["detail"].get("text"))})
    late = start + MISSED_SEC
    if "sample_order" not in tools and columns(db, "hand_samples"):
        for h in db.execute("SELECT order_no, created_at FROM hand_samples WHERE deal_id = ? AND created_at >= ?"
                            " AND created_at < ? ORDER BY created_at", (row["deal_id"], start, late)):
            out["missed"].append({"what": "sample_order", "at": float(h["created_at"]),
                                  "how": f"有人手动建了她的寄样单（尾号 {str(h['order_no'])[-4:]}）"})
    if not {"exclusive_link", "xhs_code"} & set(tools):
        for e in events(db, row["deal_id"], start, late, ("link_cmd",)):
            if e["actor"] == "admin":
                out["missed"].append({"what": "exclusive_link", "at": e["at"], "how": "你发了「建链接」"})
    out["link_ends"] = [{"state": str(e["detail"].get("state") or ""), "why": cut(e["detail"].get("why"), 60)}
                        for e in events(db, row["deal_id"], start, end, ("link_cmd_end",))] if out["link"] else []
    out["verdict"] = verdict(out, asof)
    return out


def verdict(r: dict, asof: float) -> str:
    draft, task = r["draft"] or {}, r["task"] or {}
    if r["state"] == "failed" or r["fallback"]:
        return FALLBACK
    if r["state"] == "asked" or not r["settled"]:
        return FALLBACK if asof - r["at"] > LATE_SEC else OPEN
    link_refused = bool(r["link"]) and r["link"] != "started"
    link_dropped = any(e["state"] in ("dropped", "refused", "failed") for e in r.get("link_ends") or [])
    if (task.get("state") == "dropped" or task.get("order_status") == "dropped" or draft.get("status") == "dropped"
            or link_refused or link_dropped):
        return OVERRULED
    sent = draft.get("status") == "sent"
    if r["hand"] and not sent:
        return HAND
    if sent and draft.get("edited"):
        return EDITED
    if r["missed"]:
        return MISSED
    if r["sure"] == "low":
        return LOW
    started = bool(task) or r["link"] == "started" or r["find"] or r["asked"]
    if not draft and not started:
        return RECORDED
    if draft.get("status") in ("superseded", "no_reply", "failed") and task.get("state") != "done":
        return VOID                                    # (her next words replaced it, the writer wrote none, not sent)
    if (draft.get("status") in ("pending", "approved", "sending", "executing")
            or task.get("state") in ("open", "preparing", "ready", "waiting_admin", "waiting_creator", "executing")):
        return OPEN
    return OK


def review(db, days: float = DAYS) -> dict:
    asof = newest_time(db)
    rows = plan_rows(db, asof - days * 86400)
    after: dict = {}
    records = []
    for row in reversed(rows):                         # (newest first: each row learns its deal's next plan)
        records.append(record(db, row, after.get(row["deal_id"]), asof))
        after[row["deal_id"]] = float(row["created_at"])
    records.reverse()
    counts = {v: sum(1 for r in records if r["verdict"] == v) for v in VERDICTS}
    seconds = sorted(r["seconds"] for r in records if r["seconds"] is not None and r["seconds"] >= 0)
    return {"asof": asof, "days": days, "plans": records, "counts": counts,
            "seconds": {"median": statistics.median(seconds), "max": seconds[-1], "n": len(seconds)} if seconds else None,
            "has_table": bool({"mode", "done"} <= columns(db, "plans"))}


# ── saying it ─────────────────────────────────────────────────────────────

def said(r: dict) -> list:
    """One plan in full."""
    where = "群里" if r["group"] else "私聊"
    out = [f"── 计划 {r['id']} · {clock(r['at'])} · {r['name']}（{where}，合作单 {r['deal']}）· {WORDS[r['verdict']]}"]
    out += [f"  {x['who']}：{x['text']}" for x in r["lines"]] or ["  （她的话没记下）"]
    if r["verdict"] == FALLBACK:
        why = FALLBACK_WORDS.get(r["fallback"], "") or ("没答" if r["state"] == "asked" else "答不了")
        out.append(f"  大脑{why}" + (f"：{r['problem']}" if r["problem"] else "") + "；这一批照老办法走的")
    else:
        out.append(f"  大脑读成：{r['read'] or '（没写）'}")
        acts = "、".join(TOOL_WORDS.get(a["tool"], a["tool"]) + (f"（{a['what']}）" if a["what"] else "")
                        for a in r["actions"]) or "什么都不用办"
        out.append(f"  要办：{acts}；把握{'低' if r['sure'] == 'low' else '高'}" + (f"；要问你：{r['ask']}" if r["ask"] else ""))
        if r["reply"]:
            out.append(f"  它想回：{r['reply']}")
    draft = r["draft"]
    if draft:
        status = STATUS_WORDS.get(draft["status"], draft["status"])
        if draft["status"] == "sent":
            status = ("机器人自己发的" if draft["by_bot"] else "你发的") + ("（改过）" if draft["edited"] else "（照原样）")
        out.append(f"  草稿 #{draft['id']}：{status}：{draft['text'] or '（空的）'}")
        if draft["status"] == "sent" and draft["edited"] and draft["final"]:
            out.append(f"  发出去的是：{draft['final']}")
    elif r["verdict"] != FALLBACK:
        out.append("  没有草稿")
    for h in r["hand"][:HAND_SHOWN]:
        out.append(f"  你 {clock(h['at'], day=False)} 亲手回的：{h['text']}")
    if len(r["hand"]) > HAND_SHOWN:
        out.append(f"  （你亲手回的还有 {len(r['hand']) - HAND_SHOWN} 句）")
    task = r["task"]
    if task:
        line = f"  任务 {task['id']}：{TASK_WORDS.get(task['state'], task['state'])}"
        if task["order"]:
            line += f"（寄样单草稿 #{task['order']}：{STATUS_WORDS.get(task['order_status'], task['order_status'] or '?')}）"
        out.append(line)
    if r["link"]:
        ends = "；".join(f"{e['state']}" + (f"（{e['why']}）" if e["why"] else "") for e in r.get("link_ends") or [])
        out.append("  建链接：" + ("起了" if r["link"] == "started" else f"没起：{cut(r['link'], 80)}") + (f"；后来 {ends}" if ends else ""))
    if r["find"]:
        out.append("  找她的平台号：去找了")
    for m in r["missed"]:
        out.append(f"  后来（{clock(m['at'])}）{m['how']}：大脑没提{TOOL_WORDS.get(m['what'], m['what'])}")
    return out


def report(result: dict, label: str, everything: bool = False) -> list:
    plans = result["plans"]
    if not plans:
        return [f"大脑复盘（{label}）：" + (NO_PLANS if not result["has_table"] else
                                        f"到 {clock(result['asof'])} 为止的 {result['days']:g} 天里没有大脑正式版的计划")]
    out = [f"大脑复盘（{label}）：{clock(plans[0]['at'])} 到 {clock(result['asof'])}，大脑定了 {len(plans)} 次",
           "  " + " ｜ ".join(f"{WORDS[v]} {result['counts'][v]}" for v in reversed(VERDICTS) if result["counts"][v])]
    if result["seconds"]:
        s = result["seconds"]
        out.append(f"  答一次用时：中位 {s['median']:.1f} 秒，最长 {s['max']:.1f} 秒（等它最多 40 秒）")
    look = [r for r in plans if everything or r["verdict"] not in QUIET]
    out.append(f"要看的 {len(look)} 个：" if not everything else f"全部 {len(look)} 个：")
    if not look:
        out[-1] = "没有要看的。"
    for r in look:
        out += said(r)
    return out


def main(argv=None) -> int:
    ap = argparse.ArgumentParser(description="大脑复盘：大脑定了什么、后来人怎么办的（只读）")
    ap.add_argument("source", help="prm.db、备份的 zip，或者放备份的文件夹（取最新的一个）")
    ap.add_argument("--days", type=float, default=DAYS, help=f"看最近几天（默认 {DAYS}）")
    ap.add_argument("--all", action="store_true", help="照办了的、只记了的、还没结果的也整条列出来")
    ap.add_argument("--json", action="store_true", help="每个计划一条记录（JSON）")
    args = ap.parse_args(argv)
    if not 0 < args.days <= 90:
        print("--days 要在 0 到 90 之间", file=sys.stderr)
        return 2
    try:
        with opened(args.source) as (db, label):
            result = review(db, args.days)
            if args.json:
                print(json.dumps(result, ensure_ascii=False, indent=1))
            else:
                print("\n".join(report(result, label, args.all)))
    except Unusable as e:
        print(str(e), file=sys.stderr)
        return 2
    except sqlite3.Error as e:
        print(f"数据库读不了（{type(e).__name__}）", file=sys.stderr)
        return 2
    return 0


if __name__ == "__main__":
    sys.exit(main())
