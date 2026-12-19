"""P17. Local deal ledger. One writer (the watcher's background worker), no network in transactions."""
from __future__ import annotations

import json
import re
import sqlite3
from contextlib import closing
from datetime import date, datetime, timedelta
from pathlib import Path

from . import dossier, selfcheck
from .phones import mask_phones
from .settings import pipeline_config

HOUR, DAY = 3600, 86400
STAGES = dict(lead="接洽", selecting="选款", sampling="寄样", in_transit="在途", trying="试戴",
              scheduled="已排期", pre_live_ready="播前就绪", live_done="已播", returning="退样中", closed="结案")
SCHEMA = """
CREATE TABLE IF NOT EXISTS deals(
 id INTEGER PRIMARY KEY, creator_id INTEGER NOT NULL, platform TEXT NOT NULL, account TEXT NOT NULL,
 stage TEXT NOT NULL DEFAULT 'lead', live_date TEXT NOT NULL DEFAULT '', selected_codes TEXT NOT NULL DEFAULT '[]',
 order_nos TEXT NOT NULL DEFAULT '[]', next_action_at REAL NOT NULL DEFAULT 0, last_proactive_at REAL NOT NULL DEFAULT 0,
 owner_notes TEXT NOT NULL DEFAULT '', created_at REAL NOT NULL, updated_at REAL NOT NULL,
 signed_at REAL DEFAULT 0, progress_at REAL DEFAULT 0, linked_at REAL DEFAULT 0, cards TEXT DEFAULT '[]',
 checked_at REAL DEFAULT 0, issues TEXT DEFAULT '', live_at REAL DEFAULT 0, reviewed_at REAL DEFAULT 0,
 sales_at REAL DEFAULT 0, net REAL, commission REAL, scene_net REAL, cost REAL, tag TEXT DEFAULT '', tried INTEGER DEFAULT 0,
 overdue INTEGER DEFAULT 0, reminded INTEGER DEFAULT 0, scanned REAL DEFAULT 0);
CREATE INDEX IF NOT EXISTS deals_creator ON deals(creator_id,stage);
CREATE TABLE IF NOT EXISTS deal_orders(no TEXT PRIMARY KEY, deal INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS deal_events(key TEXT PRIMARY KEY, at REAL NOT NULL);
CREATE TABLE IF NOT EXISTS deal_notices(key TEXT PRIMARY KEY, at REAL NOT NULL, kind TEXT, creator INTEGER);
CREATE TABLE IF NOT EXISTS deal_tickets(id INTEGER PRIMARY KEY AUTOINCREMENT, deal INTEGER UNIQUE, at REAL, version REAL);
CREATE TABLE IF NOT EXISTS deal_alerts(key TEXT PRIMARY KEY, deal INTEGER, scene TEXT, issue TEXT, severity TEXT,
 created REAL, delivered REAL DEFAULT 0);
CREATE TABLE IF NOT EXISTS scene_revisions(deal INTEGER, live_at REAL, recorded REAL, net REAL, cost REAL);
CREATE TABLE IF NOT EXISTS deal_labels(creator INTEGER PRIMARY KEY, risk INTEGER DEFAULT 0, vip INTEGER DEFAULT 0);
"""


def day(at):
    return datetime.fromtimestamp(at).date().isoformat()


def label(row):
    return f"D{row['id']} " + mask_phones(" ".join(row["name"].split()))[:14]


def flagged(settings, account, field):
    """Also used at execution-time reauthorization. A failed risk read cannot grant autonomy."""
    enabled = getattr(settings, "pipeline", {}).get("enabled")
    if not enabled and (field != "risk" or not hasattr(settings, "agent_home")):
        return False
    try:
        path = Path(settings.agent_home) / "dossiers.db"
        if not enabled and not path.is_file():
            return False
        with closing(sqlite3.connect(path.resolve().as_uri() + "?mode=ro", uri=True, timeout=0.3)) as db:
            if not enabled and not db.execute("SELECT 1 FROM sqlite_master WHERE name='deal_labels'").fetchone():
                return False
            rows = db.execute("SELECT DISTINCT creator, risk, vip FROM deal_labels JOIN facts ON creator=creator_id "
                              "WHERE kind IN ('dy_no','dy_uid','xhs_no') AND state!='rejected' AND vkey=?",
                              (dossier.akey(account),)).fetchall()
            if field == "risk":
                return any(r[1] for r in rows)
            return bool(len(rows) == 1 and rows[0][2] and not rows[0][1]
                        and dossier.creator_of_account(path, account) == rows[0][0])
    except (OSError, sqlite3.Error):
        return field == "risk"


def schedule(text, at):
    """A positive, dated statement only. Relative dates are relative to the line, not the poll."""
    text = re.sub(r"\s+", "", text)
    if re.search(r"[?？]|可能|不|没|暂|待定|取消|再看|预计|计划中|吗|如果|要是|推迟|或者|能否|大概", text):
        return ""
    tokens = re.findall(r"今天|今晚|明天|明晚|后天|后晚|(?:\d{4}[-年])?\d{1,2}[月/-]\d{1,2}[日号]?", text)
    if len(tokens) != 1 or not re.search(r"开播|直播|排期|[天晚号日]播", text):
        return ""
    today = datetime.fromtimestamp(at).date()
    token = tokens[0]
    if token[0] in "今明后":
        return (today + timedelta(days="今明后".index(token[0]))).isoformat()
    numbers = list(map(int, re.findall(r"\d+", token)))
    try:
        target = date(*(numbers if len(numbers) == 3 else [today.year, *numbers]))
        if len(numbers) == 2 and today.month == 12 and target.month == 1:
            target = target.replace(year=today.year + 1)
        return target.isoformat() if target >= today else ""
    except ValueError:
        return ""


def codes(values):
    return list(dict.fromkeys(str(v) for v in values if re.fullmatch(r"[\w./-]{1,64}", str(v or ""))))


class Deals:
    def __init__(self, settings, clock):
        self.settings, self.clock = settings, clock
        self.cfg = pipeline_config(settings.pipeline)
        self.store = dossier.Dossiers(Path(settings.agent_home) / "dossiers.db", clock)
        self.db = self.store.db
        self.db.executescript(SCHEMA)
        with self.db:
            columns = {r[1] for r in self.db.execute("PRAGMA table_info(deals)")}
            for name, spec in (("shipped_codes", "TEXT DEFAULT '[]'"), ("return_pending", "INTEGER DEFAULT 0")):
                if name not in columns:
                    self.db.execute(f"ALTER TABLE deals ADD COLUMN {name} {spec}")
            self.db.execute("INSERT OR IGNORE INTO deal_events VALUES('start',?)", (clock(),))
        self.start = self.db.execute("SELECT at FROM deal_events WHERE key='start'").fetchone()[0]

    def rows(self, where="1", *args):
        return [dict(r) for r in self.db.execute(
            "SELECT d.*,c.name FROM deals d JOIN creators c ON c.id=d.creator_id WHERE c.merged_into IS NULL AND " + where, args)]

    def get(self, ident):
        return next(iter(self.rows("d.id=?", ident)), None)

    def update(self, row, **changes):
        changes = {k: v for k, v in changes.items() if row[k] != v}
        if not changes:
            return row
        if row["stage"] == "pre_live_ready" and "selected_codes" in changes:
            changes.setdefault("stage", "scheduled")
        if "stage" in changes or "live_date" in changes or "selected_codes" in changes:
            changes.setdefault("checked_at", 0)
        changes["updated_at"] = self.clock()
        row.update(changes)
        cfg, signed = self.cfg, row["signed_at"]
        due = 0
        if row["stage"] != "closed" and row["live_at"] and not row["reviewed_at"]:
            due = row["live_at"] + cfg["review_hours"] * HOUR
        elif row["stage"] in ("scheduled", "pre_live_ready"):
            due = max((datetime.fromisoformat(row["live_date"]) - timedelta(days=2)).timestamp(),
                      row["checked_at"] + cfg["check_hours"] * HOUR)
        elif row["stage"] == "trying" and signed and not row["reminded"]:
            due = signed + (cfg["return_remind_days"] * DAY if row["tried"] or row["progress_at"] >= signed
                            else cfg["try_followup_hours"] * HOUR)
        changes["next_action_at"] = row["next_action_at"] = due
        self.db.execute("UPDATE deals SET " + ",".join(k + "=?" for k in changes) + " WHERE id=?",
                        (*changes.values(), row["id"]))
        return row

    def once(self, key):
        return self.db.execute("INSERT OR IGNORE INTO deal_events VALUES(?,?)", (key, self.clock())).rowcount

    def identity(self, account, platform=""):
        if not account or str(account).startswith("…"):
            return None
        hits = self.db.execute("SELECT DISTINCT f.creator_id,f.kind,f.value FROM facts f JOIN creators c "
                               "ON c.id=f.creator_id WHERE c.merged_into IS NULL AND f.state IN ('checked','confirmed') "
                               "AND f.kind IN ('dy_no','xhs_no','dy_uid') AND f.vkey=?", (dossier.akey(account),)).fetchall()
        hits = [r for r in hits if not platform or r[1].startswith(platform + "_")]
        if len(hits) != 1:
            return None
        cid, kind, value = hits[0]
        if kind == "dy_uid":
            return self.unique_account(cid, "dy")
        return cid, kind.split("_")[0], value

    def unique_account(self, cid, platform=""):
        kinds = [platform + "_no"] if platform else ["dy_no", "xhs_no"]
        facts = [f for f in self.store.facts(cid, kinds) if f["state"] in ("checked", "confirmed")]
        return self.identity(facts[0]["value"], facts[0]["kind"].split("_")[0]) if len(facts) == 1 else None

    def for_chat(self, ref, create=False):
        ids = dossier.linked_creator_ids(self.store.path, ref)
        if len(ids) != 1:
            return None
        active = self.rows("creator_id=? AND stage NOT IN ('closed','returning','live_done')", ids[0])
        if len(active) == 1:
            return active[0]
        if not active and create:
            return self.open(self.unique_account(ids[0]))
        return None

    def open(self, who, new_order=False, created_at=None):
        if not who:
            return None
        rows = self.rows("creator_id=? AND platform=? AND account=? AND stage NOT IN ('closed','returning') "
                         "ORDER BY d.id DESC", *who)
        if rows and rows[0]["stage"] != "live_done" and (not new_order or rows[0]["order_nos"] == "[]"):
            return rows[0]
        now = self.clock()
        ident = self.db.execute("INSERT INTO deals(creator_id,platform,account,created_at,updated_at) VALUES(?,?,?,?,?)",
                                (*who, created_at or now, now)).lastrowid
        return self.get(ident)

    def site(self, sub):
        if sub.get("kind") == "general" or not sub.get("id") or sub.get("platform") not in ("dy", "xhs"):
            return
        who = self.identity(sub["account"], sub["platform"])
        if who and self.once("site:" + str(sub["id"])):
            row = self.open(who)
            if row["order_nos"] != "[]":
                row = self.open(who, new_order=True)
            stage = "selecting" if row["stage"] == "lead" else row["stage"]
            self.update(row, stage=stage, selected_codes=json.dumps(codes(sub["codes"])), progress_at=self.clock())

    def ship(self, order):
        no, at = order["no"], self.clock()
        platform = order["platform"].lower()
        if platform not in ("dy", "xhs") or not no:
            return
        who = self.identity(order["account"], platform)
        if not who:
            return
        old = self.db.execute("SELECT deal FROM deal_orders WHERE no=?", (no,)).fetchone()
        status = order["status"]
        signed = order.get("signed_at") or 0
        if not old:
            if status == "DELETED" or (status == "SIGNED" and not order.get("fresh") and signed < self.start):
                return
            row = self.open(who, new_order=True, created_at=order.get("created_at"))
            self.db.execute("INSERT INTO deal_orders VALUES(?,?)", (no, row["id"]))
        else:
            row = self.get(old[0])
            if not row or (row["creator_id"], row["platform"], row["account"]) != who or row["stage"] in ("returning", "closed"):
                return
        stage, signed_at = row["stage"], row["signed_at"]
        if status == "DELETED":
            return self.update(row, stage="closed")
        if status == "SIGNED" and not signed_at:
            signed_at = signed if 0 < signed <= at else at
        want = "trying" if signed_at else "in_transit" if status == "SENT" else "sampling"
        if list(STAGES).index(stage) < list(STAGES).index(want):
            stage = want
        packed = json.dumps(codes(order.get("codes", [])))
        shipped = packed if status in ("SENT", "SIGNED") and order.get("codes") else row["shipped_codes"]
        self.update(row, stage=stage, signed_at=signed_at, order_nos=json.dumps([no]), shipped_codes=shipped,
                    selected_codes=packed if row["selected_codes"] == "[]" else row["selected_codes"])

    def chat(self, ref, lines):
        for line in sorted(lines, key=lambda x: x.get("at") or 0):
            at, text = line.get("at"), str(line.get("text") or "")
            if (not isinstance(at, (float, int)) or at < self.start or at > self.clock() or
                    line.get("who") in ("", "me", None) or line.get("kind") != "text"):
                continue
            target = schedule(text, at)
            done = re.fullmatch(r"(?:今天|刚刚|刚|已经|我们)*(?:下播了?|播完了?|直播结束了?)[啦哈啊哦。！!～~]*", text.strip())
            back = re.fullmatch(r"(?:样品|帽子|样衣)(?:都|已|已经)*(?:寄回|退回)(?:去了|了|去)?[。！!～~]*", text.strip())
            picking = re.search(r"选款|选帽|想寄样", text)
            lead = re.search(r"想合作|合作邀约|合作对接|对接直播", text)
            cancel = re.fullmatch(r"(?:今天|明天|后天|今晚|明晚|这场)?(?:直播取消了?|取消直播|取消排期|不开播了|不播了)[。！!～~]*", text.strip())
            if not self.once(f"chat:{ref}:{line.get('id') or at}"):
                continue
            row = self.for_chat(ref, bool(target or picking or lead))
            if not row or at < row["progress_at"]:
                continue
            change = dict(progress_at=at)
            if target and row["stage"] != "live_done":
                change.update(stage="scheduled", live_date=target, overdue=0)
            elif cancel and row["stage"] in ("scheduled", "pre_live_ready"):
                change.update(stage="trying" if row["signed_at"] else "sampling", live_date="", issues="")
            elif done and not row["live_at"]:
                change.update(stage="live_done", live_at=at, live_date=day(at), overdue=0)
            elif back:
                change.update(stage="returning", overdue=0)
            elif picking and row["stage"] == "lead":
                change.update(stage="selecting")
            self.update(row, **change)

    def receipts(self):
        """Only verified, completed actions. Replaying the overlapping window is harmless."""
        path = Path(self.settings.db_file)
        if not path.exists():
            return
        with closing(sqlite3.connect(path.resolve().as_uri() + "?mode=ro", uri=True)) as db:
            cursor = self.db.execute("SELECT at FROM deal_events WHERE key='cursor'").fetchone()
            since = max(self.start, cursor[0] - self.cfg["poll_sec"] if cursor else self.start)
            events = db.execute("SELECT 'done:'||id,kind,payload,record,updated_at FROM items WHERE state='done' AND "
                                "kind IN ('order','platform','send') AND updated_at>=? ORDER BY updated_at,id", (since,)).fetchall()
            if db.execute("SELECT 1 FROM sqlite_master WHERE name='scheduled_sends'").fetchone():
                events.extend((f"scheduled:{ident}", "send", json.dumps(dict(ref=ref, files=json.loads(files))), "", at)
                              for ident, ref, files, at in db.execute("SELECT id,chat_ref,files,updated_at FROM scheduled_sends "
                                  "WHERE state='sent' AND files!='[]' AND updated_at>=?", (since,)))
                events.sort(key=lambda event: event[-1])
        with self.db:
            for ident, kind, raw, record, at in events:
                if not self.once(ident):
                    continue
                payload = json.loads(raw)
                if kind == "send":
                    row = self.for_chat(payload["ref"])
                    if row and at >= row["created_at"] and not payload.get("deliver_at"):
                        cards = [selfcheck.handcard_item(self.settings, f) for f in payload.get("files", [])]
                        if any(cards):
                            self.update(row, cards=json.dumps(codes(json.loads(row["cards"]) + cards)), checked_at=0)
                    continue
                action = payload["action"] if kind == "platform" else payload
                name = action["action"]
                who = self.identity(action.get("creator_platform_id") or action.get("creator"))
                if not who:
                    continue
                if name == "jst.sample_order":
                    no = json.loads(record).get("made", {}).get("寄样单号")
                    if no:
                        self.ship(dict(no=no, platform=who[1], account=who[2], status="INIT", created_at=at))
                elif name == "jst.return_order":
                    self.returned(who[2], at)
                elif name in ("dy.channel_goods", "xhs.direct_plan") and who[1] == name.split(".")[0]:
                    row = self.open(who, created_at=at)
                    self.update(row, linked_at=at, checked_at=0, progress_at=max(at, row["progress_at"]),
                                stage="scheduled" if row["stage"] == "pre_live_ready" else row["stage"])
            if events:
                self.db.execute("INSERT OR REPLACE INTO deal_events VALUES('cursor',?)", (events[-1][-1],))

    def returned(self, account, at):
        matching = self.rows("account=? COLLATE NOCASE AND stage NOT IN ('closed','returning') AND d.created_at<=?",
                             account, at)
        for row in matching:
            # JST returns do not identify the original order. Freeze reminders on ambiguous matches too.
            if len(matching) > 1 or row["live_date"] or row["return_pending"]:
                self.update(row, return_pending=1, overdue=0, owner_notes="退样原单待核对")
            else:
                self.update(row, stage="returning", overdue=0, owner_notes="退样待仓库核收")


def command(text):
    if not isinstance(text, str):
        return None
    text = text.strip(" \t　")
    if text in ("跟进清单", "催退清单", "运营早报", "运营晚报"):
        return text, ""
    match = re.fullmatch(r"催退[ \t　]*([1-9]\d{0,8}(?:[、，, \t]+[1-9]\d{0,8})*)", text)
    if match:
        return "催退", list(dict.fromkeys(map(int, re.findall(r"\d+", match[1]))))
    match = re.fullmatch(r"(排期|下播|结案|取消排期|确认核心|取消核心|解除风险|复盘) +D([1-9]\d{0,8})(?: +([^\r\n]+))?", text)
    if match:
        return match[1], (int(match[2]), match[3] or "")
    return None


def eligible(row, cfg, action, now):
    if not row or row["stage"] != "trying" or row["live_date"] or not row["signed_at"] or row["live_at"]:
        return False
    elapsed = now - row["signed_at"]
    if action == "try":
        return (not row["tried"] and row["progress_at"] < row["signed_at"]
                and cfg["try_followup_hours"] * HOUR <= elapsed <= cfg["try_until_hours"] * HOUR)
    return not row.get("return_pending") and not row["reminded"] and elapsed >= cfg["return_remind_days"] * DAY


def guard(settings, payload, relay, now):
    """A late approval cannot follow a new message, a re-link, a return or a new schedule."""
    meta = payload["pipeline"]
    cfg = getattr(settings, "pipeline", {})
    if not cfg.get("enabled"):
        return "达人跟进已关闭"
    try:
        from . import autonomy
        watch_path = Path(settings.agent_home) / "watch.json"
        state = json.loads(watch_path.read_text(encoding="utf-8")) if watch_path.is_file() else {}
        if autonomy.in_quiet(settings, state, now, ""):
            return "当前在静默时段"
        path = Path(settings.agent_home) / "dossiers.db"
        with closing(sqlite3.connect(path.resolve().as_uri() + "?mode=ro", uri=True)) as db:
            db.row_factory = sqlite3.Row
            row = db.execute("SELECT * FROM deals WHERE id=?", (meta["deal"],)).fetchone()
            if (not row or row["return_pending"] or row["stage"] != "trying" or row["live_date"] or row["updated_at"] != meta["version"] or
                    now > meta["expires"] or dossier.linked_creator_ids(path, payload["ref"]) != [row["creator_id"]] or
                    dossier.creator_of_account(path, row["account"]) != row["creator_id"]):
                return "跟进已过期或合作状态有变化"
            if db.execute("SELECT 1 FROM deals WHERE creator_id=? AND id!=? AND stage IN "
                          "('scheduled','pre_live_ready','returning')", (row["creator_id"], row["id"])).fetchone():
                return "另有排期或退样，请先核实"
            if payload["ref"] not in meta["last"] or set(meta["last"]) != {
                    r[0] for r in db.execute("SELECT ref FROM links WHERE creator_id=?", (row["creator_id"],))}:
                return "合作聊天已变化"
            for ref, last in meta["last"].items():
                lines = relay.chat(ref, 1)["lines"]
                if (str(lines[-1]["id"]) if lines else "") != last:
                    return "已有新消息，请重新核对跟进"
    except Exception:
        return "未能复核跟进对象或聊天"
    return ""
