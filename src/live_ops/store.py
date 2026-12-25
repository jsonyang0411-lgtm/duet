"""LiveOps v2 的独立存储：``<workspace>/live_ops.db``（审批单）与 ``<workspace>/live_watch.json``（0600 门状态）。

审批编号 ``Q1..Qn`` 与达人 Agent 的 ``#5001+`` 彻底分离；数据库写入用进程内可重入锁串行化，
状态文件原子替换并收紧为 0600，不记录密钥、token 或完整手机号。
"""

from __future__ import annotations

import json
import logging
import math
import os
import re
import secrets
import sqlite3
import threading
import time
import unicodedata
from datetime import datetime, timedelta, timezone
from pathlib import Path
from typing import Any, Callable, Dict, List, Optional

from src.agent.outbox import Outbox

from . import trace

BEIJING = timezone(timedelta(hours=8))

SEEN_KEPT = 300
HELD_IMAGE_TTL_SEC = 600.0
ADVICE_CATEGORIES = ("止损", "叠投", "铺底", "控本", "调ROI", "起量", "搜索", "重建", "观望", "其他")
ADVICE_STATUSES = ("pending", "adopted", "rejected", "expired", "failed")
_ADVICE_ID = re.compile(r"^A0*(\d+)$")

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
    budget_delta REAL,
    result_json TEXT
);
CREATE INDEX IF NOT EXISTS approvals_group ON approvals(group_id);
CREATE TABLE IF NOT EXISTS advice (
    advice_id TEXT PRIMARY KEY,
    day TEXT NOT NULL,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    model TEXT NOT NULL DEFAULT '',
    kind TEXT NOT NULL DEFAULT 'verbal',
    category TEXT NOT NULL DEFAULT '其他',
    summary TEXT NOT NULL,
    rationale TEXT NOT NULL DEFAULT '',
    group_id TEXT NOT NULL DEFAULT '',
    plan_ids_json TEXT NOT NULL DEFAULT '[]',
    status TEXT NOT NULL DEFAULT 'pending',
    note TEXT NOT NULL DEFAULT ''
);
CREATE INDEX IF NOT EXISTS advice_day ON advice(day);
CREATE INDEX IF NOT EXISTS advice_model ON advice(model);
"""


def normalize_advice_id(raw: Any) -> str:
    """``a1`` / ``Ａ１`` / ``A01`` → ``A1``；不是 ``A<数字>`` 返回空串。"""
    text = re.sub(r"\s+", "", unicodedata.normalize("NFKC", str(raw or ""))).upper()
    match = _ADVICE_ID.match(text)
    return f"A{int(match.group(1))}" if match else ""


def _advice_row(row: sqlite3.Row) -> Dict[str, Any]:
    item = dict(row)
    for key in ("scope_account", "scope_plan", "scope_scene"):
        item.pop(key, None)
    try:
        ids = json.loads(item.get("plan_ids_json") or "[]")
        item["plan_ids"] = [str(x) for x in ids] if isinstance(ids, list) else []
    except (ValueError, TypeError):
        item["plan_ids"] = []
    return item


def _rate_summary(counts: Dict[str, int]) -> Dict[str, Any]:
    adopted, rejected, expired = counts.get("adopted", 0), counts.get("rejected", 0), counts.get("expired", 0)
    net_denom = adopted + rejected
    overall_denom = adopted + rejected + expired
    return {
        "total": sum(counts.get(k, 0) for k in ADVICE_STATUSES),
        "adopted": adopted, "rejected": rejected, "expired": expired,
        "failed": counts.get("failed", 0), "pending": counts.get("pending", 0),
        "net_rate": round(adopted / net_denom, 4) if net_denom else None,
        "overall_rate": round(adopted / overall_denom, 4) if overall_denom else None,
    }


def fresh_state() -> dict:
    return {"cursor": None, "seen": [], "outbox": [], "lost": [], "admin_outbox": [], "held_images": []}


def checked_state(data: Any) -> dict:
    if not isinstance(data, dict):
        raise ValueError("not an object")
    state = fresh_state()
    if data.get("cursor") is not None and (isinstance(data["cursor"], bool) or not isinstance(data["cursor"], int)):
        raise ValueError("cursor")
    state["cursor"] = data.get("cursor")
    if not isinstance(data.get("reread", False), bool):
        raise ValueError("reread")
    if data.get("reread"):
        state["reread"] = True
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
                             "thumbnail": bool(x.get("thumbnail")), "line_id": x.get("line_id", ""),
                             **{k: x[k] for k in ("owner", "trace_id") if isinstance(x.get(k), str)}} for x in held]
    if "inflight" in data:
        item = data["inflight"]
        if (not isinstance(item, dict) or not isinstance(item.get("ids"), list)
                or not all(isinstance(pid, str) and re.fullmatch("Q[0-9]+", pid) for pid in item["ids"])
                or not isinstance(item.get("trace_id"), str)
                or not re.fullmatch("[0-9a-f]{16}", item["trace_id"])):
            raise ValueError("inflight")
        state["inflight"] = item
    return state


class LiveStore:
    def __init__(self, workspace: Path, now: Callable[[], float] = time.time) -> None:
        self.workspace = Path(workspace)
        self.now = now
        self.db_path = self.workspace / "live_ops.db"
        self.state_path = self.workspace / "live_watch.json"
        self.state_damaged = False
        self._lock = threading.RLock()
        self._closed = False
        self._db = sqlite3.connect(str(self.db_path), check_same_thread=False)
        self._db.row_factory = sqlite3.Row
        with self._lock, self._db:
            self._db.execute("PRAGMA journal_mode=WAL")
            self._db.executescript(_SCHEMA)
            if "budget_delta" not in {r[1] for r in self._db.execute("PRAGMA table_info(approvals)")}:
                self._db.execute("ALTER TABLE approvals ADD COLUMN budget_delta REAL")
            columns = {r[1] for r in self._db.execute("PRAGMA table_info(advice)")}
            for column in ("scope_account", "scope_plan", "scope_scene"):
                if column not in columns:
                    self._db.execute(f"ALTER TABLE advice ADD COLUMN {column} TEXT NOT NULL DEFAULT ''")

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
                    "INSERT INTO approvals (plan_id, digest, action, group_id, source, status, created_at, expires_ts, card_text, budget_delta)"
                    " VALUES (?, ?, ?, ?, ?, 'pending', ?, ?, ?, ?)",
                    (plan["plan_id"], plan["digest"], plan["action"], group_id, source,
                     created_at, float(plan["expires_ts"]), plan["card_text"], plan.get("budget_delta_yuan")))

        trace.event("card", plan_id=plan["plan_id"], action=plan["action"], source=source,
                    group=group_id, expires=round(plan["expires_ts"] * 1000), preview_only=bool(plan.get("preview_only")))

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

        category = result.get("category", "") if isinstance(result, dict) else ""
        trace.event("result", plan_id=plan_id, status=status, category=category,
                    ok=status not in ("failed", "uncertain", "skipped"))

    def pending(self, now_ts: Optional[float] = None) -> List[Dict[str, Any]]:
        now = self.now() if now_ts is None else now_ts
        with self._lock:
            if self._closed:
                return []
            rows = [dict(r) for r in self._db.execute(
                "SELECT * FROM approvals WHERE status = 'pending' AND expires_ts >= ? ORDER BY CAST(SUBSTR(plan_id, 2) AS INTEGER)",
                (now,)).fetchall()]
        return rows

    def forecast(self, ledger, cards=(), *, account="", plan_id="", scene=""):
        # 老卡缺少金额列时只认原始计划文件，已经入账的单即使审批库还没同步也不重复计入。
        pending = {r["plan_id"]: r for r in self.pending()}
        pending.update({r["plan_id"]: r for r in cards})
        counted = {r["plan_id"] for r in ledger["rows"]}
        total = 0.0
        for pid, row in pending.items():
            if pid in counted or row.get("preview_only") or "仅预览，试用操作" in row["card_text"]:
                continue
            amount = row.get("budget_delta_yuan", row.get("budget_delta"))
            if amount is None or account or plan_id or scene:
                try:
                    plan = row
                    if not row.get("account_digest") or amount is None:
                        if not re.fullmatch("Q[0-9]+", pid):
                            return None
                        plan = json.loads((self.workspace / "plans" / f"{pid}.json").read_text("utf-8"))
                    if not isinstance(plan, dict) or (row.get("digest") and row["digest"] != plan.get("digest")):
                        return None
                    if account and plan.get("account_digest") != account:
                        if not plan.get("account_digest"):
                            return None
                        continue
                    if (plan_id and plan_id != plan.get("live_plan_id")) or (scene and scene != plan.get("scene")):
                        continue
                    amount = plan["budget_delta_yuan"]
                except (OSError, ValueError, KeyError, TypeError):
                    return None
            try:
                if type(amount) not in (int, float) or not math.isfinite(amount):
                    return None
                total += amount
            except OverflowError:
                return None
        return round(total, 2) if math.isfinite(total) else None

    def group_items(self, group_id: str) -> List[Dict[str, Any]]:
        with self._lock:
            if self._closed:
                return []
            return [dict(r) for r in self._db.execute(
                "SELECT * FROM approvals WHERE group_id = ? ORDER BY CAST(SUBSTR(plan_id, 2) AS INTEGER)",
                (group_id,)).fetchall()]

    def recent(self, limit: int = 10) -> List[Dict[str, Any]]:
        with self._lock:
            if self._closed:
                return []
            return [dict(r) for r in self._db.execute(
                "SELECT * FROM approvals ORDER BY CAST(SUBSTR(plan_id, 2) AS INTEGER) DESC LIMIT ?", (limit,)).fetchall()]

    # ---- 大模型建议台账（A1..An） ----
    def _now_iso(self) -> str:
        return datetime.fromtimestamp(self.now(), BEIJING).isoformat(timespec="seconds")

    def _today(self) -> str:
        return datetime.fromtimestamp(self.now(), BEIJING).strftime("%Y-%m-%d")

    def next_advice_id(self) -> str:
        with self._lock:
            if self._closed:
                return ""
            row = self._db.execute(
                "SELECT advice_id FROM advice ORDER BY CAST(SUBSTR(advice_id, 2) AS INTEGER) DESC LIMIT 1").fetchone()
            return f"A{int(row['advice_id'][1:]) + 1}" if row else "A1"

    def record_advice(self, *, day: str = "", model: str = "", kind: str = "verbal", category: str = "其他",
                      summary: str, rationale: str = "", group_id: str = "", plan_ids=(), scope=None) -> Dict[str, Any]:
        if kind not in ("proposal", "verbal"):
            raise ValueError("kind 只能是 proposal 或 verbal")
        summary = str(summary or "").strip()[:120]
        if not summary:
            raise ValueError("建议摘要不能为空")
        category = category if category in ADVICE_CATEGORIES else "其他"
        ids = list(dict.fromkeys(str(x) for x in (plan_ids or ()) if str(x)))
        scope = scope or {}
        # 出卡建议优先取卡本身的范围，不能沿用上一轮预读的其他计划。
        if ids:
            scopes = set()
            for pid in ids:
                try:
                    if not re.fullmatch("Q[0-9]+", pid):
                        continue
                    p = json.loads((self.workspace / "plans" / f"{pid}.json").read_text("utf-8"))
                    if isinstance(p, dict):
                        scopes.add((p.get("account_digest"), p.get("live_plan_id"), p.get("scene")))
                except (OSError, ValueError, TypeError):
                    continue
            if scopes:
                scope = dict(zip(("account", "plan_id", "scene"), scopes.pop())) if len(scopes) == 1 else {}
        identity = tuple(str(scope.get(key) or "") for key in ("account", "plan_id", "scene"))
        with self._lock:
            if self._closed:
                return {}
            with self._db:
                aid = self.next_advice_id()
                now_iso = self._now_iso()
                self._db.execute(
                    "INSERT INTO advice (advice_id, day, created_at, updated_at, model, kind, category, summary,"
                    " rationale, group_id, plan_ids_json, status, note, scope_account, scope_plan, scope_scene)"
                    " VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending', '', ?, ?, ?)",
                    (aid, day or self._today(), now_iso, now_iso, str(model or ""), kind, category, summary,
                     str(rationale or "").strip()[:300], str(group_id or ""), json.dumps(ids, ensure_ascii=False), *identity))
            return self.get_advice(aid) or {}

    def get_advice(self, advice_id: str) -> Optional[Dict[str, Any]]:
        aid = normalize_advice_id(advice_id)
        if not aid:
            return None
        with self._lock:
            if self._closed:
                return None
            row = self._db.execute("SELECT * FROM advice WHERE advice_id = ?", (aid,)).fetchone()
            return _advice_row(row) if row else None

    def mark_advice(self, advice_id: str, status: str, note: str = "") -> Optional[Dict[str, Any]]:
        if status not in ADVICE_STATUSES:
            raise ValueError(f"status 只能是 {' / '.join(ADVICE_STATUSES)}")
        aid = normalize_advice_id(advice_id)
        if not aid:
            return None
        with self._lock:
            if self._closed:
                return None
            with self._db:
                cur = self._db.execute("UPDATE advice SET status = ?, note = ?, updated_at = ? WHERE advice_id = ?",
                                       (status, str(note or "")[:300], self._now_iso(), aid))
            return self.get_advice(aid) if cur.rowcount else None

    def sync_proposal_advice(self, now_ts: Optional[float] = None) -> int:
        """按 ``approvals`` 实况幂等同步待反馈的出卡建议（单卡 / 叠投组 / 重建组）。"""
        now = self.now() if now_ts is None else now_ts
        changed = 0
        with self._lock:
            if self._closed:
                return 0
            rows = self._db.execute(
                "SELECT * FROM advice WHERE kind = 'proposal' AND (status IN ('pending','failed')"
                " OR (status = 'adopted' AND group_id LIKE 'stack-%'))").fetchall()
            for row in rows:
                item = _advice_row(row)
                ids = item["plan_ids"]
                if not ids:
                    continue
                marks = ",".join("?" for _ in ids)
                approvals = {r["plan_id"]: dict(r) for r in self._db.execute(
                    f"SELECT * FROM approvals WHERE plan_id IN ({marks})", ids).fetchall()}
                linked = [approvals[pid] for pid in ids if pid in approvals]
                if not linked:
                    continue
                statuses = [r["status"] for r in linked]
                n = len(ids)
                m_exec = sum(s == "executed" for s in statuses)
                m_rej = sum(s in ("rejected", "cancelled") for s in statuses)
                m_fail = sum(s in ("failed", "uncertain") for s in statuses)     # 结果不确定的单也算「执行未成」，不能落到「过期」
                m_skip = sum(s == "skipped" for s in statuses)
                unexpired_pending = [r for r in linked if r["status"] == "pending" and float(r["expires_ts"]) >= now]
                group_id = item["group_id"]
                new_status, note = "", ""
                if group_id.startswith("rebuild-"):
                    if m_rej:
                        new_status = "rejected"
                        if m_exec:
                            note = "关停已执行，新建被拒绝"
                    elif m_fail or m_skip:
                        new_status = "failed"
                        note = "关停被拦截，新建已跳过" if (m_skip and not m_exec) else "关停已执行但新建未完成"
                    elif m_exec == n:
                        new_status = "adopted"
                        note = "关停与新建均已执行"
                    elif len(linked) < n:
                        new_status, note = "failed", "审批单不完整，无法核实重建结果"
                    elif not unexpired_pending:
                        if m_exec:
                            new_status = "failed"
                            note = "关停已执行但新建已过期未完成"
                        else:
                            new_status = "expired"
                else:
                    if m_exec:
                        new_status = "adopted"
                        if n > 1:
                            note = f"全部采纳 {m_exec}/{n}" if m_exec == n else f"部分采纳 {m_exec}/{n}"
                    elif len(linked) < n:
                        new_status, note = "failed", "审批单不完整，无法核实执行结果"
                    elif not unexpired_pending:
                        if m_fail or m_skip:
                            new_status = "failed"
                        elif m_rej:
                            new_status = "rejected"
                        else:
                            new_status = "expired"
                if item["status"] == "failed" and new_status != "adopted":
                    continue
                if new_status and (new_status != item["status"] or (note and note != item["note"])):
                    with self._db:
                        self._db.execute(
                            "UPDATE advice SET status = ?, note = CASE WHEN ? != '' THEN ? ELSE note END, updated_at = ?"
                            " WHERE advice_id = ?",
                            (new_status, note, note, self._now_iso(), item["advice_id"]))
                    if new_status != item["status"]:
                        changed += 1
        return changed

    def recap_advice(self, first: str, cutoff: str, *, scope=None) -> List[Dict[str, Any]]:
        """只读建议关联，不触发审批状态同步；旧时点看不到后来才更新的反馈。"""
        with self._lock:
            if self._closed:
                return []
            where, params = "", (first[:19], cutoff[:19])
            if scope is not None:
                identity = tuple(str(scope.get(k) or "") for k in ("account", "plan_id", "scene"))
                if not all(identity):
                    return []
                where = " AND scope_account=? AND scope_plan=? AND scope_scene=?"
                params += identity
            rows = self._db.execute(
                "SELECT advice_id, plan_ids_json, group_id, created_at, updated_at, status FROM advice "
                "WHERE substr(created_at,1,19) BETWEEN ? AND ?" + where + " ORDER BY created_at, advice_id",
                params).fetchall()
            items = []
            for r in rows:
                item = _advice_row(r)
                if r["updated_at"][:19] > cutoff[:19]:
                    item["status"] = "pending"
                # 审批表没有逐次变更时间，只能证明这次读取时的状态。
                cards = {}
                for q in item["plan_ids"]:
                    card = self._db.execute(
                        "SELECT created_at, status FROM approvals WHERE plan_id = ?", (q,)).fetchone()
                    if card and card["created_at"][:19] <= cutoff[:19]:
                        cards[q] = dict(card)
                item.update(approvals=cards, approvals_at=self._now_iso())
                items.append(item)
            return items

    def list_advice(self, day: Optional[str] = None, limit: int = 50) -> List[Dict[str, Any]]:
        self.sync_proposal_advice()
        with self._lock:
            if self._closed:
                return []
            if day:
                rows = self._db.execute(
                    "SELECT * FROM advice WHERE day = ? ORDER BY CAST(SUBSTR(advice_id, 2) AS INTEGER) DESC LIMIT ?",
                    (day, limit)).fetchall()
            else:
                rows = self._db.execute(
                    "SELECT * FROM advice ORDER BY CAST(SUBSTR(advice_id, 2) AS INTEGER) DESC LIMIT ?", (limit,)).fetchall()
            return [_advice_row(r) for r in rows]

    def adoption_stats(self, day: Optional[str] = None) -> Dict[str, Any]:
        self.sync_proposal_advice()
        with self._lock:
            if self._closed:
                return {"scope": day or "all", **_rate_summary({}),
                        "by_kind": {}, "by_model": {}, "by_category": {}}
            if day:
                rows = self._db.execute("SELECT * FROM advice WHERE day = ?", (day,)).fetchall()
            else:
                rows = self._db.execute("SELECT * FROM advice").fetchall()
        buckets: Dict[str, Dict[str, Dict[str, int]]] = {"kind": {}, "model": {}, "category": {}}
        total_counts: Dict[str, int] = {}
        for row in rows:
            status = row["status"]
            total_counts[status] = total_counts.get(status, 0) + 1
            for key, field in (("kind", row["kind"]), ("model", row["model"] or "未记录"), ("category", row["category"])):
                counts = buckets[key].setdefault(field, {})
                counts[status] = counts.get(status, 0) + 1
        return {
            "scope": day or "all", **_rate_summary(total_counts),
            "by_kind": {k: _rate_summary(v) for k, v in sorted(buckets["kind"].items())},
            "by_model": {k: _rate_summary(v) for k, v in sorted(buckets["model"].items())},
            "by_category": {k: _rate_summary(v) for k, v in sorted(buckets["category"].items())},
        }

    # ---- 门状态（0600） ----
    def load_state(self) -> dict:
        self.state_damaged = False
        try:
            payload = self.state_path.read_bytes()
        except FileNotFoundError:
            return fresh_state()
        # 读权限、磁盘故障和备份失败一律上抛，不能把未读出的状态当成空白。
        raw = None
        try:
            raw = json.loads(payload)
            return checked_state(raw)
        except (ValueError, OverflowError, RecursionError):
            backup = self.state_path.with_name(f"{self.state_path.name}.corrupt-{time.time_ns()}")
            fd = os.open(str(backup), os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600)
            with os.fdopen(fd, "wb") as out:
                out.write(payload)
            self.state_damaged = True
            logging.getLogger(__name__).error("直播守护状态损坏，原件已另存 %s，请核对中断的审批", backup.name)
        state = fresh_state()
        if isinstance(raw, dict):
            # 逐字段复用原校验，损坏的图片或追踪号不应连带清空游标、两个发件箱。
            for key in (*state, "reread", "inflight"):
                if key not in raw:
                    continue
                try:
                    state[key] = checked_state({key: raw[key]}).get(key, False)
                except (ValueError, OverflowError):
                    if key == "reread":
                        # 不能证明已读完，恢复时只补读，不自动执行这一批确认。
                        state[key] = True
                    elif key == "inflight" and isinstance(raw[key], dict):
                        ids = raw[key].get("ids")
                        if isinstance(ids, list):
                            valid = [pid for pid in ids if isinstance(pid, str) and re.fullmatch("Q[0-9]+", pid)]
                            if valid:
                                state[key] = {"ids": valid, "trace_id": secrets.token_hex(8)}
                    elif key == "seen":
                        # 已读列表不可用时必须重新建立基线，避免把旧口令当新审批。
                        state["cursor"] = None
        return state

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
