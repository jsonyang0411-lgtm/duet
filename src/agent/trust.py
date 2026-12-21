"""P16. Per-action authority in agent.db. Only the owner's live WeChat command can grant it.

An item contributes once. A later correction replaces its success. The cursor, results,
transitions and notices commit together. Automatic attempts are bound to the item at
the executing transition so a crash and recovery to 'unknown' still cost a failure.
"""
from __future__ import annotations

import contextlib
import json
import re
import sqlite3
import time
from collections import Counter

from . import autonomy
from .settings import trust_config

ANOMALY_WINDOW = 10
UNITS = {
    "send.routine_ack": "常规接话", "send.standard_qa": "标准问答", "send.waybill": "核实运单",
    "send.clean_handcard": "自检手卡", "order.return_std": "标准退样", "order.sample_std": "标准寄样",
    "platform.xhs_plan_std": "小红书计划与券", "platform.dy_link_std": "抖店佣金与渠道品",
    "office.sheet_clean": "自检表格",
}
MANUAL = frozenset(u for u in UNITS if u.startswith(("order.", "platform.")))
OK, MODIFIED, REJECTED, FAILED = "approved_as_is", "modified", "rejected", "exec_failed"
SCHEMA = """
CREATE TABLE IF NOT EXISTS trust_levels (
 unit TEXT PRIMARY KEY, phase TEXT NOT NULL DEFAULT 'manual', reset_at INTEGER NOT NULL DEFAULT 0);
CREATE TABLE IF NOT EXISTS trust_samples (
 seq INTEGER PRIMARY KEY AUTOINCREMENT, item INTEGER NOT NULL UNIQUE, unit TEXT NOT NULL,
 outcome TEXT NOT NULL, automatic INTEGER NOT NULL, at REAL NOT NULL);
CREATE INDEX IF NOT EXISTS trust_recent ON trust_samples(unit,seq);
CREATE TABLE IF NOT EXISTS trust_cursor (id INTEGER PRIMARY KEY, last_event INTEGER NOT NULL);
INSERT OR IGNORE INTO trust_cursor VALUES (1,0);
CREATE TABLE IF NOT EXISTS trust_attempts (item INTEGER PRIMARY KEY, unit TEXT NOT NULL, schedule INTEGER UNIQUE);
CREATE TABLE IF NOT EXISTS trust_notices (
 id INTEGER PRIMARY KEY AUTOINCREMENT, unit TEXT NOT NULL, item INTEGER NOT NULL, reason TEXT NOT NULL);
"""


def command(text):
    if not isinstance(text, str):
        return None
    text = text.strip(" \t　")
    if text == "信任状态":
        return text, ""
    found = re.fullmatch(r"(同意转正|拒绝转正|降级)[ \t　]+([a-z_]+\.[a-z_]+)", text)
    if found:
        return found.groups()
    found = re.fullmatch(r"纠偏[ \t　]+#?([1-9]\d{0,8})(?:[ \t　]*的[ \t　]*([1-9]\d?))?(?:[：:]([^\r\n]{1,200}))?", text)
    if found:
        return "纠偏", found.groups()
    return None


def _item(row):
    it = dict(row)
    for key in ("payload", "run", "lines"):
        it[key] = json.loads(it[key])
    return it


def _rate(rows):
    n = len(rows)
    good = sum(r["outcome"] == OK for r in rows)
    return f"{good}/{n}（{good / n:.1%}）" if n else "暂无样本"


class Trust:
    def __init__(self, settings, clock=time.time):
        self.settings, self.clock = settings, clock
        self.cfg = trust_config(getattr(settings, "trust", {}))
        with contextlib.closing(self._connect()) as db:
            db.executescript(SCHEMA)
            db.executemany("INSERT OR IGNORE INTO trust_levels(unit) VALUES (?)", [(u,) for u in UNITS])

    def _connect(self):
        db = sqlite3.connect(str(self.settings.db_file), timeout=5, isolation_level=None)
        db.row_factory = sqlite3.Row
        return db

    @contextlib.contextmanager
    def transaction(self):
        with contextlib.closing(self._connect()) as db, db:
            db.execute("BEGIN IMMEDIATE")
            self._sync(db)
            yield db

    def _rows(self, db, unit):
        return db.execute("SELECT * FROM trust_samples WHERE unit=? ORDER BY seq DESC LIMIT ?",
                          (unit, self.cfg["window"])).fetchall()

    def _eligible(self, rows, reset):
        # A refusal or demotion starts a fresh probation. Automatic successes never elect themselves.
        if any(r["outcome"] != OK for r in rows[:self.cfg["clean_run"]]):
            return False
        rows = [r for r in rows if r["seq"] > reset and not r["automatic"]]
        good = sum(r["outcome"] == OK for r in rows)
        return len(rows) >= self.cfg["min_samples"] and good * 100 >= self.cfg["approval_pct"] * len(rows)

    @staticmethod
    def _reset(db, unit):
        # Deferred replies cannot revive after a future promotion.
        if db.execute("SELECT 1 FROM trust_attempts WHERE unit=? AND schedule IS NOT NULL", (unit,)).fetchone():
            db.execute("DELETE FROM trust_attempts WHERE unit=? AND schedule IN "
                       "(SELECT id FROM scheduled_sends WHERE state='pending')", (unit,))
        db.execute("UPDATE trust_levels SET phase='manual',reset_at=(SELECT COALESCE(MAX(seq),0) FROM trust_samples) "
                   "WHERE unit=?", (unit,))
        db.execute("DELETE FROM trust_notices WHERE unit=? AND reason=''", (unit,))

    def _record(self, db, item, unit, outcome, automatic=False):
        if outcome not in (OK, MODIFIED, REJECTED, FAILED) or item <= 0:
            return
        previous = db.execute("SELECT * FROM trust_samples WHERE item=?", (item,)).fetchone()
        if previous:
            if previous["outcome"] != OK or outcome not in (MODIFIED, REJECTED):
                return
            unit, automatic = previous["unit"], previous["automatic"]
        if unit not in UNITS or unit in MANUAL:
            return
        if previous:
            db.execute("DELETE FROM trust_samples WHERE item=?", (item,))
        db.execute("INSERT INTO trust_samples(item,unit,outcome,automatic,at) VALUES(?,?,?,?,?)",
                   (item, unit, outcome, int(automatic), self.clock()))
        level = db.execute("SELECT * FROM trust_levels WHERE unit=?", (unit,)).fetchone()
        rows = self._rows(db, unit)
        if level["phase"] == "auto":
            recent = rows[:ANOMALY_WINDOW]
            bad = sum(r["outcome"] != OK for r in recent)
            streak = self.cfg["consecutive"]
            if len(recent) >= streak and all(r["outcome"] != OK for r in recent[:streak]):
                why = f"连续 {streak} 次异常"
            elif bad * 100 > self.cfg["max_error_pct"] * len(recent):
                why = f"最近 {len(recent)} 次有 {bad} 次异常，超过 {self.cfg['max_error_pct']}%"
            else:
                return
            count = Counter(r["outcome"] for r in recent)
            why += f"（修改 {count[MODIFIED]}、驳回 {count[REJECTED]}、执行失败或未核实 {count[FAILED]}）"
            self._reset(db, unit)
            db.execute("INSERT INTO trust_notices(unit,item,reason) VALUES(?,?,?)", (unit, item, why))
        elif self._eligible(rows, level["reset_at"]):
            if level["phase"] == "manual":
                db.execute("UPDATE trust_levels SET phase='pending' WHERE unit=?", (unit,))
                db.execute("INSERT INTO trust_notices(unit,item,reason) VALUES(?,?,'')", (unit, item))
        elif level["phase"] == "pending":
            db.execute("UPDATE trust_levels SET phase='manual' WHERE unit=?", (unit,))
            db.execute("DELETE FROM trust_notices WHERE unit=? AND reason=''", (unit,))

    def _sync(self, db):
        # P14 feedback is durable even if the web console is disabled. Only settled approvals count.
        cursor = db.execute("SELECT last_event FROM trust_cursor WHERE id=1").fetchone()[0]
        events = db.execute("SELECT id,item_id,verdict,state FROM feedback_events WHERE id>? ORDER BY id", (cursor,))
        for event in events:
            item, verdict, state = event["item_id"], event["verdict"], event["state"]
            if verdict == "approved":
                verdict = OK if state == "done" else FAILED if state in ("failed", "unknown") else ""
            if verdict and item:
                row = db.execute("SELECT * FROM items WHERE id=?", (item,)).fetchone()
                if row:
                    self._record(db, item, autonomy.unit_of(self.settings, _item(row)), verdict)
            cursor = event["id"]
        db.execute("UPDATE trust_cursor SET last_event=? WHERE id=1 AND last_event<>?", (cursor, cursor))
        for attempt in db.execute("SELECT * FROM trust_attempts ORDER BY item").fetchall():
            item, schedule = attempt["item"], attempt["schedule"]
            if schedule:
                row = db.execute("SELECT state FROM scheduled_sends WHERE id=?", (schedule,)).fetchone()
            else:
                row = db.execute("SELECT state FROM items WHERE id=?", (item,)).fetchone()
            if row and row["state"] in ("pending", "delegated", "sending", "executing"):
                continue
            if row and row["state"] in ("sent", "done", "failed", "unknown"):
                self._record(db, item, attempt["unit"], OK if row["state"] in ("sent", "done") else FAILED, True)
            db.execute("DELETE FROM trust_attempts WHERE item=?", (item,))

    def allowed(self):
        with self.transaction() as db:
            return {r[0] for r in db.execute("SELECT unit FROM trust_levels WHERE phase='auto'") if r[0] in UNITS and r[0] not in MANUAL}

    def authorize(self, db, item, schedule=None):
        """Called inside the same transaction that claims execution. A revoked permission wins."""
        self._sync(db)
        unit = autonomy.unit_of(self.settings, item)
        if unit not in UNITS or unit in MANUAL or not db.execute("SELECT 1 FROM trust_levels WHERE unit=? AND phase='auto'", (unit,)).fetchone():
            return False
        db.execute("INSERT INTO trust_attempts(item,unit,schedule) VALUES(?,?,?)", (item["id"], unit, schedule))
        return True

    def overrides(self, voided, waiting):
        """A hand reply replaced exactly these unsent items. P15 already has the timestamped hand signal."""
        with self.transaction() as db:
            for bundle, n, _ in voided:
                row = db.execute("SELECT * FROM items WHERE bundle=? AND n=?", (bundle, n)).fetchone()
                if row:
                    self._record(db, row["id"], autonomy.unit_of(self.settings, _item(row)), REJECTED)
            for schedule in waiting:
                row = db.execute("SELECT * FROM trust_attempts WHERE schedule=?", (schedule["id"],)).fetchone()
                if row:
                    self._record(db, row["item"], row["unit"], REJECTED, True)

    def deferred(self, schedule):
        with self.transaction() as db:
            row = db.execute("SELECT i.*,a.unit FROM items i JOIN trust_attempts a ON a.item=i.id "
                             "JOIN trust_levels l ON l.unit=a.unit WHERE a.schedule=? AND l.phase='auto'", (schedule,)).fetchone()
            return bool(row and row["state"] == "stale" and autonomy.unit_of(self.settings, _item(row)) == row["unit"])

    def reply(self, verb, unit):
        if verb == "信任状态":
            return self.status()
        if unit not in UNITS:
            return "没有这个信任单元，请回「信任状态」查看。"
        with self.transaction() as db:
            level = db.execute("SELECT * FROM trust_levels WHERE unit=?", (unit,)).fetchone()
            if verb == "降级":
                self._reset(db, unit)
                return f"{unit} 已降级为 L2 人工审批。"
            if unit in MANUAL:
                return f"{unit} 固定为 L2，须逐次人工审批，不能转正。"
            if level["phase"] != "pending" or verb not in ("同意转正", "拒绝转正"):
                return f"{unit} 没有待确认的转正申请，权限未变。"
            if verb == "拒绝转正":
                self._reset(db, unit)
                return f"已拒绝转正 {unit}，保留 L2 人工审批。"
            if not self._eligible(self._rows(db, unit), level["reset_at"]):
                self._reset(db, unit)
                return "不再达标，仍需人工审批。"
            db.execute("UPDATE trust_levels SET phase='auto' WHERE unit=?", (unit,))
            db.execute("DELETE FROM trust_notices WHERE unit=? AND reason=''", (unit,))
            return f"{unit} 已转正，仍受托管模式、开关和商业红线限制。回「降级 {unit}」可撤回。"

    def status(self):
        lines = [f"信任状态｜近 {self.cfg['window']} 次原样通过率（自动仍受托管开关限制）"]
        with self.transaction() as db:
            levels = dict(db.execute("SELECT unit,phase FROM trust_levels"))
            for unit, label in UNITS.items():
                phase = "manual" if unit in MANUAL else levels[unit]
                level = ("L0" if unit.startswith(("send.", "office.")) else "L1") + "自动" if phase == "auto" else (
                    "L2待转正" if phase == "pending" else "L2人工")
                lines.append(f"{label} {unit}｜{level} {_rate(self._rows(db, unit))}")
            recent = db.execute("SELECT i.bundle,i.n,s.unit FROM trust_samples s JOIN items i ON i.id=s.item "
                                "WHERE s.automatic=1 AND s.outcome=? ORDER BY s.seq DESC LIMIT 5", (OK,)).fetchall()
            if recent:
                lines.append("最近自动办（回「纠偏 卡号 的 项号：原因」记录错误，不重做）")
                lines.extend(f"#{r['bundle']} 的 {r['n']} {UNITS[r['unit']]}" for r in recent)
        return "\n".join(lines)

    def correction(self, bundle, n):
        with self.transaction() as db:
            rows = db.execute("SELECT s.item FROM trust_samples s JOIN items i ON i.id=s.item WHERE i.bundle=? "
                              "AND (? IS NULL OR i.n=?) AND s.outcome=? AND s.automatic=1", (bundle, n, n, OK)).fetchall()
            return rows[0][0] if len(rows) == 1 else None

    def notices(self):
        with self.transaction() as db:
            out = []
            for row in db.execute("SELECT * FROM trust_notices ORDER BY id"):
                unit, reason = row["unit"], row["reason"]
                if unit in MANUAL and not reason:
                    continue
                if reason:
                    text = f"【自动熔断】{UNITS[unit]} {unit} 已降级为 L2 人工审批。{reason}。"
                else:
                    text = (f"【转正申请】{UNITS[unit]} {unit} 原样通过 {_rate(self._rows(db, unit))}，"
                            f"最近 {self.cfg['clean_run']} 次无异常。仍需你确认。\n同意转正 {unit}\n拒绝转正 {unit}")
                out.append((row["id"], text, unit, row["item"], reason))
            return out

    def queued(self, notice):
        with contextlib.closing(self._connect()) as db:
            db.execute("DELETE FROM trust_notices WHERE id=?", (notice,))
