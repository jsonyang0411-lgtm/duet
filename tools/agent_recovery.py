"""Offline reconciliation. Default is read-only. Resume only after reviewing the stopped instance."""
from __future__ import annotations

import argparse
import hashlib
import json
import os
import re
import sqlite3
import tempfile
import time
from collections import Counter
from contextlib import ExitStack, closing
from pathlib import Path

from src.agent.filelock import TryLock
from src.agent.watchstate import checked_state
from tools.agent_snapshot import readonly


def report(db, raw):
    state = checked_state(json.loads(raw))
    items = db.execute("SELECT id,bundle,n,state,digest,key,updated_at FROM items ORDER BY id").fetchall()
    schedules = db.execute("SELECT id,state,updated_at FROM scheduled_sends ORDER BY id").fetchall()
    rights = db.execute("SELECT unit,phase,reset_at FROM trust_levels ORDER BY unit").fetchall()
    pending = db.execute("SELECT count(*) FROM inbox").fetchone()[0]
    token = hashlib.sha256(raw + json.dumps([items, schedules, rights, pending]).encode()).hexdigest()
    return dict(source_known=bool(re.fullmatch("[0-9a-f]{32}", state["source_id"])),
                would_invalidate=sum(r[3] in ("proposed", "approved") for r in items),
                would_cancel=sum(r[1] == "pending" for r in schedules),
                would_reset=sum(r[1] != "manual" for r in rights),
                reason=state["recovery"], cursor=state["cursor"], gaps=state["gaps"], unchecked=state["unchecked"],
                received=state["received"], inbox=pending, chats=len(state["pending"]),
                legacy_chats=len(state["legacy_chats"]), legacy_events=sum(state["legacy_chats"].values()),
                approvals=[key for key, approval in state["recovery_seen"] if approval],
                items=dict(Counter(row[3] for row in items)), schedules=dict(Counter(row[1] for row in schedules)),
                review=[[b, n, status] for _, b, n, status, *_ in items
                        if status in ("unknown", "executing", "approved", "proposed")],
                trust={unit: phase for unit, phase, _ in rights}, token=token)


def review(home, resume_reviewed=None):
    agent = home / "agent"
    path, database = agent / "watch.json", agent / "agent.db"
    if resume_reviewed is None:
        with readonly(database) as db:
            db.execute("BEGIN")
            return report(db, path.read_bytes())
    if not database.is_file() or not path.is_file():
        raise ValueError("缺少恢复记录")
    with ExitStack() as stack:
        for name in ("watch.lock", "execute.lock"):
            lock = TryLock(agent / name)
            if not lock.acquire():
                raise RuntimeError("仍有写入实例")
            stack.callback(lock.release)
        raw = path.read_bytes()
        data = json.loads(raw)
        state = checked_state(data)
        with closing(sqlite3.connect(database)) as db, db:
            db.execute("BEGIN IMMEDIATE")
            summary = report(db, raw)
            if summary["token"] != resume_reviewed:
                raise ValueError("记录有变，重新核对")
            if (not state["recovery"] or state["recent"] or not state["last_ok"] or state["cursor"] is None
                    or not re.fullmatch("[0-9a-f]{32}", state["source_id"]) or summary["inbox"]
                    or summary["items"].get("executing") or summary["schedules"].get("sending")):
                raise ValueError("来源或收件未核实，或仍在执行，保持只读")
            # A crash before replacing watch.json leaves the recovery hold in force.
            now = time.time()
            why = "补漏后仅恢复人工模式，请重新预览"
            db.execute("UPDATE items SET state='stale',result=?,updated_at=? WHERE state IN ('proposed','approved')", (why, now))
            db.execute("UPDATE scheduled_sends SET state='cancelled',reason=?,updated_at=? WHERE state='pending'", (why, now))
            db.execute("UPDATE trust_levels SET phase='manual',reset_at=(SELECT COALESCE(MAX(seq),0) FROM trust_samples) "
                       "WHERE phase<>'manual'")
        data.update(recovery="", legacy_before=0, legacy_cursor=0, auto=dict(private=False, group=False, ack=False),
                    autonomy=dict(state["autonomy"], mode="manual"))
        with tempfile.NamedTemporaryFile("w", dir=agent, encoding="utf8", delete=False) as out:
            json.dump(data, out, ensure_ascii=False)
            out.flush()
            os.fsync(out.fileno())
        os.replace(out.name, path)
        return review(home)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("home", type=Path)
    parser.add_argument("--resume-reviewed", help="确认已核对清单，旧卡失效、取消待发、降至人工审批")
    args = parser.parse_args()
    print(json.dumps(review(args.home, args.resume_reviewed), ensure_ascii=False, indent=2))
