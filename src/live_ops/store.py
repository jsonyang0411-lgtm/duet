"""``data/live_ops.db``：待审批的投放计划和它们的事件流水（docs/live-ops-design.md 4.2 第 4 点）。"""

from __future__ import annotations

import sqlite3
import threading
import time
from pathlib import Path
from typing import Optional

OPEN_STATES = ("pending", "fresh_aborted")       # 还能被确认 / 拒绝的
_SCHEMA = """
CREATE TABLE IF NOT EXISTS live_ops_plans (
    plan_id TEXT PRIMARY KEY,
    action TEXT NOT NULL,
    digest TEXT NOT NULL,
    requester_chat_id TEXT NOT NULL,
    approver_chat_id TEXT NOT NULL,
    source TEXT NOT NULL,
    status TEXT NOT NULL,
    card_text TEXT NOT NULL,
    budget_delta REAL NOT NULL DEFAULT 0,
    created_at REAL NOT NULL,
    expires_at REAL NOT NULL,
    decided_at REAL,
    decided_by TEXT,
    commit_job_id INTEGER,
    result_text TEXT
);
CREATE INDEX IF NOT EXISTS idx_live_plans_status ON live_ops_plans(status, expires_at);
CREATE TABLE IF NOT EXISTS live_ops_events (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    plan_id TEXT,
    kind TEXT NOT NULL,
    actor TEXT NOT NULL,
    detail TEXT NOT NULL,
    created_at REAL NOT NULL
);
"""


class LiveOpsStore:
    def __init__(self, path: str | Path = "data/live_ops.db"):
        if str(path) != ":memory:":
            Path(path).parent.mkdir(parents=True, exist_ok=True)
        self._conn = sqlite3.connect(str(path), check_same_thread=False)
        self._conn.row_factory = sqlite3.Row
        self._lock = threading.Lock()
        with self._lock:
            self._conn.executescript(_SCHEMA)
            self._conn.commit()

    def close(self) -> None:
        with self._lock:
            self._conn.close()

    def add_plan(self, *, plan_id: str, action: str, digest: str, requester: str, approver: str, source: str,
                 card_text: str, budget_delta: float, expires_at: float, now: Optional[float] = None) -> bool:
        """登记一张待审批的单；同一个 ``plan_id`` 已经在了就不动它（False）。"""
        now = time.time() if now is None else now
        with self._lock:
            cur = self._conn.execute(
                "INSERT OR IGNORE INTO live_ops_plans (plan_id, action, digest, requester_chat_id, approver_chat_id,"
                " source, status, card_text, budget_delta, created_at, expires_at)"
                " VALUES (?, ?, ?, ?, ?, ?, 'pending', ?, ?, ?, ?)",
                (plan_id, action, digest, requester, approver, source, card_text, float(budget_delta), now,
                 float(expires_at)))
            self._conn.commit()
            return cur.rowcount == 1

    def get(self, plan_id: str) -> Optional[dict]:
        with self._lock:
            row = self._conn.execute("SELECT * FROM live_ops_plans WHERE plan_id = ?", (plan_id,)).fetchone()
        return dict(row) if row else None

    def move(self, plan_id: str, to: str, *, only_from: tuple = (), **fields) -> bool:
        """把单改成 ``to``；给了 ``only_from`` 就只在它现在是其中一种状态时改（两条「确认」只有一条改得成）。"""
        names = [f"{k} = ?" for k in fields]
        sql = f"UPDATE live_ops_plans SET status = ?{''.join(', ' + n for n in names)} WHERE plan_id = ?"
        args = [to, *fields.values(), plan_id]
        if only_from:
            sql += f" AND status IN ({', '.join('?' * len(only_from))})"
            args += list(only_from)
        with self._lock:
            cur = self._conn.execute(sql, args)
            self._conn.commit()
            return cur.rowcount == 1

    def expire(self, now: float) -> int:
        with self._lock:
            cur = self._conn.execute(
                f"UPDATE live_ops_plans SET status = 'expired' WHERE expires_at < ? AND status IN"
                f" ({', '.join('?' * len(OPEN_STATES))})", (now, *OPEN_STATES))
            self._conn.commit()
            return cur.rowcount

    def open_plans(self) -> list[dict]:
        with self._lock:
            rows = self._conn.execute(
                f"SELECT * FROM live_ops_plans WHERE status IN ({', '.join('?' * len(OPEN_STATES))}, 'committing')"
                " ORDER BY created_at", OPEN_STATES).fetchall()
        return [dict(r) for r in rows]

    def add_event(self, plan_id: str, kind: str, actor: str, detail: str = "", now: Optional[float] = None) -> None:
        with self._lock:
            self._conn.execute(
                "INSERT INTO live_ops_events (plan_id, kind, actor, detail, created_at) VALUES (?, ?, ?, ?, ?)",
                (plan_id, kind, actor, detail[:500], time.time() if now is None else now))
            self._conn.commit()

    def events(self, plan_id: str) -> list[dict]:
        with self._lock:
            rows = self._conn.execute("SELECT * FROM live_ops_events WHERE plan_id = ? ORDER BY id",
                                      (plan_id,)).fetchall()
        return [dict(r) for r in rows]
