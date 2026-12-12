"""LiveOps v2 的独立存储：``<workspace>/live_ops.db``（审批单）与 ``<workspace>/live_watch.json``（0600 门状态）。

审批编号 ``Q1..Qn`` 与达人 Agent 的 ``#5001+`` 彻底分离；数据库写入用进程内可重入锁串行化，
状态文件原子替换并收紧为 0600，不记录密钥、token 或完整手机号。
"""

from __future__ import annotations

import json
import os
import sqlite3
import threading
import time
from datetime import datetime, timedelta, timezone
from pathlib import Path
from typing import Any, Callable, Dict, List, Optional

from src.agent.outbox import Outbox

BEIJING = timezone(timedelta(hours=8))

SEEN_KEPT = 300
HELD_IMAGE_TTL_SEC = 600.0

_SCHEMA = """
CREATE TABLE IF NOT EXISTS approvals (
    plan_id TEXT PRIMARY KEY,
    digest TEXT NOT NULL,
    action TEXT NOT NULL,
    group_id TEXT NOT NULL DEFAULT '',
    source TEXT NOT NULL DEFAULT 'fast',
    status TEXT NOT NULL DEFAULT 'pending',
    created_at TEXT NOT NULL,
    expires_ts REAL NOT NULL,
    card_text TEXT NOT NULL,
    result_json TEXT
);
CREATE INDEX IF NOT EXISTS approvals_group ON approvals(group_id);
"""


def fresh_state() -> dict:
    return {"cursor": None, "seen": [], "outbox": [], "lost": [], "admin_outbox": [], "held_images": []}


def checked_state(data: Any) -> dict:
    if not isinstance(data, dict):
        raise ValueError("not an object")
    state = fresh_state()
    if data.get("cursor") is not None and (isinstance(data["cursor"], bool) or not isinstance(data["cursor"], int)):
        raise ValueError("cursor")
    state["cursor"] = data.get("cursor")
    if not isinstance(data.get("seen", []), list) or not all(isinstance(x, str) for x in data.get("seen", [])):
        raise ValueError("seen")
    state["seen"] = list(data.get("seen", []))[-SEEN_KEPT:]
    if not Outbox.valid(data.get("outbox", []), data.get("lost", [])) or not Outbox.valid(data.get("admin_outbox", []), []):
        raise ValueError("outbox")
    state["outbox"], state["lost"] = data.get("outbox", []), [int(x) for x in data.get("lost", [])]
    state["admin_outbox"] = data.get("admin_outbox", [])
    held = data.get("held_images", [])
    if not isinstance(held, list) or not all(
            isinstance(x, dict) and isinstance(x.get("path"), str) and isinstance(x.get("at"), (int, float))
            and not isinstance(x.get("at"), bool) and isinstance(x.get("line_id", ""), str) for x in held):
        raise ValueError("held_images")
    state["held_images"] = [{"path": x["path"], "at": float(x["at"]),
                             "thumbnail": bool(x.get("thumbnail")), "line_id": x.get("line_id", "")} for x in held]
    return state


class LiveStore:
    def __init__(self, workspace: Path, now: Callable[[], float] = time.time) -> None:
        self.workspace = Path(workspace)
        self.now = now
        self.db_path = self.workspace / "live_ops.db"
        self.state_path = self.workspace / "live_watch.json"
        self._lock = threading.RLock()
        self._closed = False
        self._db = sqlite3.connect(str(self.db_path), check_same_thread=False)
        self._db.row_factory = sqlite3.Row
        with self._lock, self._db:
            self._db.execute("PRAGMA journal_mode=WAL")
            self._db.executescript(_SCHEMA)

    def close(self) -> None:
        with self._lock:
            if not self._closed:
                self._closed = True
                self._db.close()

    # ---- 审批单 ----
    def register(self, plan: Dict[str, Any], group_id: str = "", source: str = "fast") -> None:
        created_at = plan.get("created_at") or datetime.now(BEIJING).isoformat(timespec="seconds")
        with self._lock:
            if self._closed:
                return
            with self._db:
                self._db.execute(
                    "INSERT OR REPLACE INTO approvals (plan_id, digest, action, group_id, source, status, created_at, expires_ts, card_text)"
                    " VALUES (?, ?, ?, ?, ?, 'pending', ?, ?, ?)",
                    (plan["plan_id"], plan["digest"], plan["action"], group_id, source,
                     created_at, float(plan["expires_ts"]), plan["card_text"]))

    def get(self, plan_id: str) -> Optional[Dict[str, Any]]:
        with self._lock:
            if self._closed:
                return None
            row = self._db.execute("SELECT * FROM approvals WHERE plan_id = ?", (plan_id,)).fetchone()
            return dict(row) if row else None

    def mark(self, plan_id: str, status: str, result: Any = None) -> None:
        text = json.dumps(result, ensure_ascii=False, default=str) if result is not None else None
        with self._lock:
            if self._closed:
                return
            with self._db:
                self._db.execute("UPDATE approvals SET status = ?, result_json = ? WHERE plan_id = ?",
                                 (status, text, plan_id))

    def pending(self, now_ts: Optional[float] = None) -> List[Dict[str, Any]]:
        now = self.now() if now_ts is None else now_ts
        with self._lock:
            if self._closed:
                return []
            rows = [dict(r) for r in self._db.execute(
                "SELECT * FROM approvals WHERE status = 'pending' AND expires_ts >= ? ORDER BY CAST(SUBSTR(plan_id, 2) AS INTEGER)",
                (now,)).fetchall()]
        return rows

    def group_items(self, group_id: str) -> List[Dict[str, Any]]:
        with self._lock:
            if self._closed:
                return []
            return [dict(r) for r in self._db.execute(
                "SELECT * FROM approvals WHERE group_id = ? ORDER BY CAST(SUBSTR(plan_id, 2) AS INTEGER)",
                (group_id,)).fetchall()]

    def group_heat_stop(self, group_id: str) -> Optional[Dict[str, Any]]:
        """只读查询同组（如 ``rebuild-Q1``）的关停单 ``heat_stop``，供跨轮单独确认新建卡前联锁核对。"""
        if not group_id:
            return None
        with self._lock:
            if self._closed:
                return None
            row = self._db.execute(
                "SELECT * FROM approvals WHERE group_id = ? AND action = 'heat_stop' ORDER BY CAST(SUBSTR(plan_id, 2) AS INTEGER) LIMIT 1",
                (group_id,)).fetchone()
            return dict(row) if row else None

    def recent(self, limit: int = 10) -> List[Dict[str, Any]]:
        with self._lock:
            if self._closed:
                return []
            return [dict(r) for r in self._db.execute(
                "SELECT * FROM approvals ORDER BY CAST(SUBSTR(plan_id, 2) AS INTEGER) DESC LIMIT ?", (limit,)).fetchall()]

    # ---- 门状态（0600） ----
    def load_state(self) -> dict:
        try:
            raw = json.loads(self.state_path.read_text(encoding="utf-8"))
            return checked_state(raw)
        except (OSError, ValueError):
            return fresh_state()

    def save_state(self, state: dict) -> None:
        with self._lock:
            if self._closed:
                return
        self.state_path.parent.mkdir(parents=True, exist_ok=True)
        tmp = self.state_path.with_name(self.state_path.name + ".tmp")
        fd = os.open(str(tmp), os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600)
        try:
            with os.fdopen(fd, "w", encoding="utf-8") as f:
                json.dump(state, f, ensure_ascii=False)
            os.replace(str(tmp), str(self.state_path))
            os.chmod(str(self.state_path), 0o600)
        except OSError:
            try:
                tmp.unlink(missing_ok=True)
            except OSError:
                pass
            raise
