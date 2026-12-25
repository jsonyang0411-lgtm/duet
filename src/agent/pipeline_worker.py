"""Dedicated serial worker. Watch callbacks enqueue only sanitized evidence, never call a platform."""
from __future__ import annotations

import hashlib
import json
import queue
import re
import secrets
from concurrent.futures import ThreadPoolExecutor
from datetime import date, datetime
from pathlib import Path
from types import SimpleNamespace

from . import autonomy, briefing, dossier, ships
from .base import Ctx
from .pipeline import DAY, HOUR, STAGES, Deals, day, eligible, label
from .pipeline_reads import Reads
from .phones import mask_phones

TRY = "老师，样品试戴得怎么样呀？有需要调整的地方随时跟我说～"
BACK = "老师，之前的样品如果近期暂时用不上，方便时辛苦帮忙寄回一下，已经寄回的话忽略就好，谢谢啦～"


class Worker:
    def __init__(self, watch):
        self.watch, self.clock = watch, watch.clock
        self.deals = Deals(watch.settings, self.clock)
        self.db, self.cfg = self.deals.db, self.deals.cfg
        self.reads = Reads(watch.settings)
        self.pool = ThreadPoolExecutor(1, thread_name_prefix="agent-pipeline")
        self.events = queue.SimpleQueue()
        self.future = None
        self.due = watch.mono()
        self.last_returns = self.failed_returns = 0

    def close(self, wait):
        self.pool.shutdown(wait=wait)
        if wait or not self.future or self.future.done():
            self.deals.store.close()
        else:
            self.future.add_done_callback(lambda _: self.deals.store.close())

    def tick(self):
        w = self.watch
        if (w.stopping or not w.admin_ref or (self.future and not self.future.done()) or
                w.admin_dirty or w._operator_future or w._in_flight):
            return
        scan = w.mono() >= self.due
        if not scan and self.events.empty():
            return
        if scan:
            self.due = w.mono() + self.cfg["poll_sec"]
        self.future = self.pool.submit(self.run, scan)

    def run(self, scan=True):
        with self.watch._using_run():
            self._process(scan)

    def _process(self, scan):
        w = self.watch
        try:
            self.deals.receipts()
            while not self.events.empty() and not w.stopping:
                kind, data = self.events.get()
                try:
                    if kind == "command":
                        self.reply(*data)
                    elif kind == "chat":
                        if dossier.linked_creator_ids(self.deals.store.path, data):
                            lines = w.relay.chat(data, 60)["lines"]
                            with self.db:
                                self.deals.chat(data, lines)
                    else:
                        with self.db:
                            if kind == "ship":
                                self.deals.ship(data)
                            elif kind == "site":
                                self.deals.site(data)
                except Exception as exc:
                    w.log(f"跟进 {kind} 未完成（{type(exc).__name__}）")
                    if kind == "command":
                        w.tell("跟进未完成，请先核对跟进清单与待批卡。")
            if scan and not self.paused():
                self.scan()
        except Exception as exc:
            w.log(f"达人跟进本轮中止（{type(exc).__name__}），主循环照常")

    def paused(self):
        return self.watch.stopping or not self.watch.admin_ref or self.watch._alert_quiet()

    def notice(self, key, kind, cid=0):
        if self.paused():
            return False
        now = self.clock()
        if kind != "report":
            start = datetime.fromisoformat(day(now)).timestamp()
            n = self.db.execute("SELECT COUNT(*) FROM deal_notices WHERE kind!='report' AND at>=?", (start,)).fetchone()[0]
            if n >= self.cfg["daily_limit"]:
                return False
            if cid and self.db.execute("SELECT 1 FROM deal_notices WHERE creator=? AND at>?",
                                       (cid, now - self.cfg["cooldown_hours"] * HOUR)).fetchone():
                return False
        return bool(self.db.execute("INSERT OR IGNORE INTO deal_notices VALUES(?,?,?,?)", (key, now, kind, cid)).rowcount)

    def report(self, period):
        with self.watch._state_lock:
            stats = dict(self.watch.state.get("autonomy", {}).get("stats", {}))
        waiting = len(self.watch.proposals._open_bundles()) if self.watch.proposals else None
        text = briefing.render(self.deals, period, stats, waiting)
        if period == "morning":
            from . import opening
            row = opening.today(self.watch.settings, self.clock())
            if row:
                return opening.summary(row) + "\n" + text
        return text

    def reports(self):
        now = self.clock()
        hhmm = datetime.fromtimestamp(now).strftime("%H:%M")
        period = "evening" if hhmm >= self.cfg["evening_at"] else "morning"
        if self.cfg[period] and hhmm >= self.cfg[period + "_at"]:
            if period == "morning" and "opening" in getattr(self.watch, "_in_flight_probes", ()):
                return
            key = period + day(now)
            with self.db:
                if not self.notice(key, "report"):
                    return
                text = self.report(period)
            self.watch.tell(text)

    def refresh_returns(self, force=False):
        if not force and self.last_returns and 0 <= self.clock() - self.last_returns < self.cfg["check_hours"] * HOUR:
            return True
        if self.failed_returns and 0 <= self.clock() - self.failed_returns < self.cfg["check_hours"] * HOUR:
            return False
        try:
            entries = self.reads.returns()
            with self.db:
                for account, at in entries:
                    if not at:
                        raise ValueError()
                    if at >= self.deals.start:
                        self.deals.returned(account, at)
            self.last_returns, self.failed_returns = self.clock(), 0
            return True
        except Exception as exc:
            self.failed_returns, self.last_returns = self.clock(), 0
            self.watch.log(f"退样未核实（{type(exc).__name__}），暂停主动问候和催退")
            return False

    def scan(self):
        now = self.clock()
        due = self.deals.rows("next_action_at>0 AND next_action_at<=? AND scanned<=? "
                              "ORDER BY scanned,next_action_at,d.id LIMIT ?", now, now-self.cfg["poll_sec"], self.cfg["batch_size"])
        returns_ok = None
        if self.db.execute("SELECT 1 FROM deals WHERE signed_at>0 AND stage NOT IN ('returning','closed') LIMIT 1").fetchone():
            returns_ok = self.refresh_returns(force=any(r["stage"] == "trying" for r in due))
        for row in due:
            if self.paused() or self.watch._in_flight or self.watch.admin_dirty or self.watch._operator_future:
                break
            try:
                with self.db:
                    self.db.execute("UPDATE deals SET scanned=? WHERE id=?", (now, row["id"]))
                row = self.deals.get(row["id"])
                if not row or not row["next_action_at"]:
                    continue
                if self.deals.identity(row["account"], row["platform"]) != (row["creator_id"], row["platform"], row["account"]):
                    continue
                if row["stage"] in ("scheduled", "pre_live_ready"):
                    self.check(row)
                elif row["live_at"] and not row["reviewed_at"]:
                    self.review(row)
                elif row["stage"] == "trying":
                    if returns_ok:
                        self.follow(row)
                    else:
                        self.retry(row)
            except Exception as exc:
                self.watch.log(f"跟进 D{row['id']} 未完成（{type(exc).__name__}）")
                self.retry(row)
        if not self.paused():
            if returns_ok:
                self.tickets()
            self.flush_alerts()
            self.reports()

    def retry(self, row):
        with self.db:
            self.db.execute("UPDATE deals SET next_action_at=? WHERE id=?",
                            (self.clock() + self.cfg["check_hours"] * HOUR, row["id"]))

    def check(self, row):
        now = self.clock()
        past = row["live_date"] < day(now)
        uid = self.deals.store.main_uid(row["creator_id"]) or {}
        issues = ["排期已过，请核实下播或改期"] if past else self.reads.check(row, uid.get("value"))
        issues = [mask_phones(issue) for issue in issues]
        detail = "；".join(issues)
        with self.db:
            self.deals.update(row, stage="scheduled" if issues else "pre_live_ready", checked_at=now, issues=detail)
            products = sorted(json.loads(row["selected_codes"]))
            for issue in issues:
                severity = "urgent" if re.search(r"已下架|无在售|库存不足|可售 0", issue) else "review"
                problem = re.sub(r"可售 [0-9]+", "可售待核", issue)
                identity = [row["id"], row["live_date"], products, problem, severity]
                key = hashlib.sha256(json.dumps(identity).encode()).hexdigest()
                self.db.execute("INSERT OR IGNORE INTO deal_alerts(key,deal,scene,issue,severity,created) VALUES(?,?,?,?,?,?)",
                                (key, row["id"], row["live_date"], issue, severity, now))
        self.flush_alerts()

    def flush_alerts(self):
        if self.paused():
            return
        pending = self.db.execute("SELECT DISTINCT deal FROM deal_alerts WHERE delivered=0").fetchall()
        for ident, in pending:
            row = self.deals.get(ident)
            if not row or row["stage"] not in ("scheduled", "pre_live_ready"):
                continue
            alerts = self.db.execute("SELECT key,issue FROM deal_alerts WHERE deal=? AND scene=? AND delivered=0",
                                     (ident, row["live_date"])).fetchall()
            if not alerts or self.paused():
                continue
            products = json.loads(row["selected_codes"])
            scope = ("选款编码 " + "、".join(products[:5]) + (" 等" if len(products) > 5 else "") + "\n") if products else ""
            self.watch.tell(briefing.PREFIX + f"播前修复草稿｜{label(row)} {row['live_date']}\n" + mask_phones(scope) +
                            "\n".join(f"{i}. {issue}" for i, (_, issue) in enumerate(alerts, 1)) +
                            "\n仅巡检，未改库存或计划。")
            with self.db:
                self.db.executemany("UPDATE deal_alerts SET delivered=? WHERE key=?", [(self.clock(), a[0]) for a in alerts])

    def review(self, row):
        sales = self.reads.sales(row)
        net, commission = sales["netAmount"], sales["commission"]
        high = net > 0 and net >= self.reads.threshold(row["platform"])
        tag = "建议核心" if high else "已复盘"
        with self.db:
            self.deals.update(row, tag=tag, net=net, commission=commission, reviewed_at=self.clock())
            self.db.execute("INSERT OR IGNORE INTO history(creator_id,at,kind,text,ref,source) VALUES(?,?,'live',?,?,'播后复盘')",
                            (row["creator_id"], self.clock(), f"近30日净成交 {net:g} 元，佣金 {commission:g} 元，{tag}", f"D{row['id']}"))
            alert = self.notice(f"review:{row['id']}", "review", row["creator_id"])
            if alert:
                self.deals.update(row, last_proactive_at=self.clock())
        if alert:
            extra = f"\n建议核心达人，回「确认核心 D{row['id']}」联动选款 A 档和抖音 VIP 快递。" if high else ""
            self.watch.tell(briefing.PREFIX + f"{label(row)} 播后复盘｜近30日净成交 ¥{net:g}，佣金 ¥{commission:g}。"
                            + self.roi(row) + extra)

    @staticmethod
    def roi(row):
        if row["scene_net"] is None:
            return f"\n单场待补，回「复盘 D{row['id']} 净成交金额 投入金额」。"
        return f"\n单场净成交 ¥{row['scene_net']:g}，投产比 {row['scene_net']/row['cost']:.2f}。"

    def follow(self, row):
        now = self.clock()
        if row["stage"] != "trying":
            return
        if eligible(row, self.cfg, "return", now):
            sales = self.reads.sales(row)
            zero = all(sales[k] == 0 for k in ("netAmount", "orders", "amount"))
            newly_overdue = zero and not row["overdue"]
            with self.db:
                self.db.execute("UPDATE deals SET sales_at=? WHERE id=?", (now, row["id"]))
                self.deals.update(row, overdue=int(zero), net=sales["netAmount"])
                recent = self.deals.rows("creator_id=? AND signed_at>0 ORDER BY signed_at DESC,d.id DESC LIMIT ?",
                                         row["creator_id"], self.cfg["risk_count"])
                if len(recent) == self.cfg["risk_count"] and all(r["overdue"] and not r["live_at"] for r in recent):
                    self.db.execute("INSERT INTO deal_labels(creator,risk) VALUES(?,1) ON CONFLICT(creator) DO UPDATE SET risk=1",
                                    (row["creator_id"],))
                    self.deals.update(row, tag="连续持样未见开播，寄样须 L2")
                self.db.execute("UPDATE deals SET next_action_at=? WHERE id=?", (now + self.cfg["check_hours"] * HOUR, row["id"]))
            # Only a newly established, verified overdue case. Never sweep an old ticket list.
            if newly_overdue and self.watch._run().delegation:
                self.draft(self.deals.get(row["id"]), "return")
        elif eligible(row, self.cfg, "try", now):
            if not self.draft(row, "try"):
                self.retry(row)
        elif now > row["signed_at"] + self.cfg["try_until_hours"] * HOUR:
            with self.db:
                self.deals.update(row, tried=1)

    def tickets(self, manual=False):
        rows = self.deals.rows("stage='trying' AND overdue=1 AND return_pending=0 AND reminded=0 AND live_date='' "
                               "AND sales_at>=? ORDER BY signed_at", self.clock()-self.cfg["check_hours"]*HOUR)
        lines = []
        with self.db:
            for row in rows:
                if self.ignored(row):
                    continue
                old = self.db.execute("SELECT id,at,version FROM deal_tickets WHERE deal=?", (row["id"],)).fetchone()
                if old and old[2] == row["updated_at"] and 0 <= self.clock()-old[1] < self.cfg["list_hours"]*HOUR:
                    if not manual:
                        continue
                    number = old[0]
                else:
                    number = self.db.execute("INSERT OR REPLACE INTO deal_tickets(deal,at,version) VALUES(?,?,?)",
                                             (row["id"], self.clock(), row["updated_at"])).lastrowid
                days = int((self.clock()-row["signed_at"])/DAY)
                lines.append(f"{number}. {label(row)} 持样{days}天 {row['tag']}")
                if not manual and len(lines) >= self.cfg["batch_size"]:
                    break
            if lines and not manual and not self.notice("list:" + day(self.clock()), "list"):
                self.db.rollback()
                return
        if lines:
            self.watch.tell(briefing.PREFIX + "未排期且近30日无成交\n" + "\n".join(lines)
                            + f"\n回「催退 {lines[0].split('.')[0]}」拟稿，可多选，仍需审批。")
        elif manual:
            self.watch.tell("目前没有核实可催退的合作。")

    def ignored(self, row):
        return any(self.watch._ship_ignored({"order_no": no, "nickname": row["name"]})
                   for no in json.loads(row["order_nos"]))

    def draft(self, row, action):
        w, now = self.watch, self.clock()
        if self.paused() or not eligible(row, self.cfg, action, now) or self.ignored(row):
            return False
        cid = row["creator_id"]
        if self.db.execute("SELECT 1 FROM deals WHERE creator_id=? AND id!=? AND stage IN "
                           "('scheduled','pre_live_ready','returning')", (cid, row["id"])).fetchone():
            return False
        chats = dossier.chats_of_account(self.deals.store.path, row["account"]) or []
        target = w._ship_target(chats)
        if (not target or target["ref"] == w.admin_ref or
                self.deals.identity(row["account"], row["platform"]) != (cid, row["platform"], row["account"])):
            return False
        last = {}
        for chat in chats:
            ref = chat["ref"]
            if (ref in w.state["pending"] or ref in w._in_flight or
                    dossier.linked_creator_ids(self.deals.store.path, ref) != [cid]):
                return False
            lines = w.relay.chat(ref, 60)["lines"]
            last[ref] = str(lines[-1]["id"]) if lines else ""
            with self.db:
                self.deals.chat(ref, lines)
            if any(not ln.get("at") or ln["at"] >= now-self.cfg["cooldown_hours"]*HOUR for ln in lines):
                return False
            if action == "try" and (any(l["at"] >= row["signed_at"] and l.get("who") != "me" for l in lines)
                                    or ships.signed_skip(lines, now, w.settings.signed_hello_skip_days)):
                return False
        row = self.deals.get(row["id"])
        if not eligible(row, self.cfg, action, now) or row["creator_id"] != cid:
            return False
        if action == "return":
            sales = self.reads.sales(row)
            if any(sales[k] != 0 for k in ("netAmount", "orders", "amount")):
                with self.db:
                    self.deals.update(row, overdue=0)
                return False
        if self.paused() or any(ref in w.state["pending"] or ref in w._in_flight for ref in last):
            return False
        key = f"{action}:{row['id']}"
        expires = (row["signed_at"] + self.cfg["try_until_hours"] * HOUR if action == "try"
                   else now + self.cfg["list_hours"] * HOUR)
        with self.db:
            if not self.notice(key, action, cid):
                return False
            self.deals.update(row, last_proactive_at=now, **{"tried" if action == "try" else "reminded": 1})
        sid = "pipeline-" + secrets.token_hex(8)
        ctx = Ctx(w.settings, sid, Path(w.settings.workspace), proposals=w.proposals, turn=1, by="pipeline",
                  focus=target["ref"], pipeline=dict(deal=row["id"], last=last, version=row["updated_at"], expires=expires))
        result = w.registry.call(ctx, "propose_wechat_send", {"chat": target["ref"], "text": TRY if action == "try" else BACK})
        if result.error:
            w.tell(briefing.PREFIX + label(row) + " 未列成跟进卡，请人工核对。")
            return False
        if w._run().delegation:
            filed = SimpleNamespace(id=sid, ctx=ctx)
            if w._try_auto_send(filed, False, by="pipeline", label=label(row)):
                return True
        with w._state_lock:
            autonomy.count(w.state, self.clock(), cards=1)
        note = "试戴跟进" if action == "try" else "催退草稿"
        card = w.proposals.card(sid, 1)
        if card:
            w._send_card(card + f"\n{briefing.PREFIX}{label(row)} · {note}，仅本次有效。", full=True)
        return True

    def reply(self, verb, arg):
        tell = self.watch.tell
        if verb in ("运营早报", "运营晚报"):
            return tell(self.report("morning" if verb == "运营早报" else "evening"))
        if verb == "跟进清单":
            rows = self.deals.rows("stage!='closed' ORDER BY next_action_at=0,next_action_at,d.id")
            lines = []
            for row in rows:
                due = datetime.fromtimestamp(row["next_action_at"]).strftime("%m-%d %H:%M") if row["next_action_at"] else ""
                parts = [label(row), STAGES[row["stage"]], row["live_date"], row["tag"], row["owner_notes"],
                         row["issues"], briefing.samples(row), f"下次检查 {due}" if due else ""]
                lines.append(" · ".join(filter(None, parts)))
            return tell("合作跟进\n" + ("\n".join(lines) or "暂无活跃合作"))
        if verb == "催退清单":
            if self.paused() or not self.refresh_returns(force=True):
                return tell("静默中或退样未核实，未更新清单。")
            return self.tickets(manual=True)
        if verb == "催退":
            if self.paused() or len(arg) > self.cfg["batch_size"] or not self.refresh_returns(force=True):
                return tell("静默中、超出单批上限或退样未核实，未拟稿。")
            for number in arg:
                ticket = self.db.execute("SELECT * FROM deal_tickets WHERE id=?", (number,)).fetchone()
                row = self.deals.get(ticket["deal"]) if ticket else None
                if (not row or not row["overdue"] or row["updated_at"] != ticket["version"] or
                        not 0 <= self.clock() - ticket["at"] < self.cfg["list_hours"] * HOUR or not self.draft(row, "return")):
                    tell(f"第 {number} 项已变化、过期或不宜打扰，未拟稿。")
            return
        ident, value = arg
        row = self.deals.get(ident)
        if not row:
            return tell("未找到该合作，请核对跟进清单。")
        with self.db:
            if verb == "排期":
                try:
                    target = date.fromisoformat(value)
                    if target.isoformat() < day(self.clock()) or row["stage"] in ("closed", "live_done", "returning"):
                        raise ValueError()
                except ValueError:
                    return tell("请核对合作状态，排期写「排期 D1 2026-12-25」，日期不能早于今天。")
                self.deals.update(row, stage="scheduled", live_date=target.isoformat(), issues="", overdue=0, checked_at=0)
            elif verb == "复盘":
                if not row["live_at"] or not re.fullmatch(r"\d{1,9}(?:\.\d{1,2})? +\d{1,9}(?:\.\d{1,2})?", value):
                    return tell("仅已播合作可补记。写「复盘 D1 净成交金额 投入金额」，单位元。")
                net, cost = map(float, value.split())
                if cost <= 0:
                    return tell("投入必须大于零。")
                if (row["scene_net"], row["cost"]) != (net, cost):
                    self.db.execute("INSERT INTO scene_revisions VALUES(?,?,?,?,?)",
                                    (ident, row["live_at"], self.clock(), net, cost))
                    self.deals.update(row, scene_net=net, cost=cost)
            elif value:
                return tell("指令有多余内容，未变更。")
            elif verb == "取消排期" and row["stage"] in ("scheduled", "pre_live_ready"):
                self.deals.update(row, live_date="", issues="", stage="trying" if row["signed_at"] else
                                  "in_transit" if row["order_nos"] != "[]" else "selecting")
            elif verb == "下播" and row["stage"] not in ("closed", "live_done", "returning"):
                self.deals.update(row, live_at=self.clock(), live_date=day(self.clock()), stage="live_done", overdue=0, issues="")
            elif verb == "结案":
                self.deals.update(row, stage="closed", overdue=0)
            elif verb in ("确认核心", "取消核心", "解除风险"):
                cid = row["creator_id"]
                self.db.execute("INSERT OR IGNORE INTO deal_labels(creator) VALUES(?)", (cid,))
                if verb == "解除风险":
                    self.db.execute("UPDATE deal_labels SET risk=0 WHERE creator=?", (cid,))
                    self.db.execute("UPDATE deals SET tag='',overdue=0,reminded=1 WHERE creator_id=? AND overdue=1", (cid,))
                else:
                    if verb == "确认核心" and (row["tag"] != "建议核心" or
                            self.db.execute("SELECT risk FROM deal_labels WHERE creator=?", (cid,)).fetchone()[0]):
                        return tell("没有有效的核心建议或仍有持样风险，未升级。")
                    self.db.execute("UPDATE deal_labels SET vip=? WHERE creator=?", (int(verb == "确认核心"), cid))
            else:
                return tell("合作状态已变，未操作。")
        tell(f"{label(row)} 已记录{verb}。" + (self.roi(row) if verb == "复盘" else ""))
