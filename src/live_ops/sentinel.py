"""LiveOps v2 主动哨兵：嵌入 ``src.live_ops`` 后台线程，只经 ``qc_engine`` 读数与出 ``prepare`` 待批卡，绝不 ``commit``。

- 开播前体检：每天到 ``pre_live_check_time`` 跑一次 ``doctor``，仅异常推送。
- 放量止损：首次消耗 ≥ 阈值（铺底默认 ¥30，其余默认 ¥25）且 0 单，先在 ``sentinel_state.json`` 的 ``nobid_watch``
  记录过线时间戳；满 ``nobid_confirm_sec``（默认 300s）复查仍在投且仍 0 单才出关停待批卡，期间出单或结束自动清零。
  同一任务已有关停单（``engine.stop_plans``：三路共用的 plans/ 和账本）就不再出：在等批、或执行后 ``STOP_GRACE_SEC``
  宽限内什么都不说；过了宽限现读仍在投只提醒核对。关停预览 ``NO_CHANGE`` 先现读：已结束不告警，仍在投才提醒。
- 控本低预算：仅扫 ``is_running_task``（跳过已暂停与已结束），剩余预算 < 20% 提醒，带冷却。
- 战报：大计划 ``delivery-ok`` 时每 ``report_interval_min`` 分钟推 1 条「摘要 + 三表 PNG 长图」。
- 风控熔断：76 / 77 / 79 立即写 ``.locks/write_pause.json`` 阻断 ``commit``，5 分钟后复查，恢复即撤标记并通知。
- 下播归档：转 ``live-room-off`` 满 15 分钟按场次写复盘并推终版战报，同场不重复归档。
"""

from __future__ import annotations

import json
import os
import time
from datetime import datetime
from pathlib import Path
from typing import Any, Callable, List, Optional
from urllib.parse import urlsplit

from . import trace
from .recap_actions import facts
from .recap_archive import Recorder, archive, open_session, read_samples, session_dir
from .recap_data import stamp
from .settings import LiveSettings, load_qc_engine
from .store import LiveStore

PAUSE_SEC = 300.0
IDLE_POLL_SEC = 300.0
ARCHIVE_AFTER_SEC = 900.0
LOW_BUDGET_LEFT = 0.20
STOP_GRACE_SEC = 600.0     # 同一任务的关停单执行后，给平台状态同步留的宽限：期间不出单、不告警
DONE_STATES = ("verified_success", "uncertain", "claimed")   # 账本里这几种都算「已经关过（或可能已写）」
FAILS_BEFORE_ALERT = 2

URGENT_HELP = {
    76: "千川出了验证码或在限流：在专用浏览器完成验证，或等限流解除",
    77: "千川登录掉了：请在专用浏览器重新登录",
    79: "专用浏览器登录的不是绑定的千川账号：换回绑定账号",
}


def _room(snap: dict) -> str:
    room = str((snap.get("scope") or {}).get("room_id") or "").strip()
    return "" if room == "0" else room


class Sentinel:
    def __init__(self, settings: LiveSettings, engine: Any, store: LiveStore,
                 notify: Callable[[str, List[str]], Any], *, clock: Callable[[], float] = time.time,
                 sleep: Callable[[float], Any] = time.sleep, log: Optional[Callable[[str], Any]] = None) -> None:
        self.settings, self.engine, self.store = settings, engine, store
        self.notify = notify
        self.clock, self._sleep = clock, sleep
        self.log = log or (lambda msg: print(time.strftime("%H:%M:%S ") + "[sentinel] " + msg, flush=True))
        self.qc = load_qc_engine()
        self.cdp_port = urlsplit(engine.limits["account"]["cdp_endpoint"]).port
        self.state_path = self.settings.workspace / "sentinel_state.json"
        self.pause_path = self.settings.workspace / ".locks" / "write_pause.json"
        self.stopping = False
        self.state = self._load()
        self.recorder = Recorder(engine, self.state)

    # ---- 状态 ----
    def _fresh(self) -> dict:
        return {"doctor_day": "", "session": None, "nobid_watch": {}, "cooldowns": {},
                "fail_streak": 0, "paused_until": 0.0, "paused_code": 0}

    def _load(self) -> dict:
        state = self._fresh()
        try:
            saved = json.loads(self.state_path.read_text(encoding="utf-8"))
            if isinstance(saved, dict):
                for key in state:
                    if key == "session" and isinstance(saved.get(key), dict):
                        if {"day", "plan_id", "off_since", "last_report_at"} <= saved[key].keys():
                            state[key] = saved[key]
                    elif key in saved and isinstance(saved[key], type(state[key])):
                        state[key] = saved[key]
        except (OSError, ValueError):
            pass
        # _trip 先落暂停标记，再存巡检状态。若中途退出，要恢复尚未复查的暂停。
        try:
            code, until = self.qc.read_write_pause(self.pause_path)
            if until >= state["paused_until"]:
                state.update(paused_code=code, paused_until=until)
        except FileNotFoundError:
            pass
        except (OSError, ValueError):
            # 无法确认来源时保留标记，由执行引擎继续拦截，不能误报已解除。
            state.update(paused_code=0, paused_until=0.0)
            message = "哨兵暂停标记异常，写操作仍受限，已保留原文件，请人工核查。"
            self.log(message)
            self.notify(message, [])
        return state

    def _save(self) -> None:
        self._save_json(self.state_path, self.state)

    @staticmethod
    def _save_json(path: Path, value: dict) -> None:
        tmp = path.with_name(path.name + ".tmp")
        fd = os.open(str(tmp), os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600)
        with os.fdopen(fd, "w", encoding="utf-8") as f:
            json.dump(value, f, ensure_ascii=False, allow_nan=False)
            f.flush()
            os.fsync(f.fileno())
        os.chmod(tmp, 0o600)
        os.replace(tmp, path)

    # ---- 提醒与冷却 ----
    def _cooling(self, key: str, ts: float) -> bool:
        horizon = float(self.engine.limits["sentinel"]["alert_cooldown_min"]) * 60.0
        return ts - float(self.state["cooldowns"].get(key, float("-inf"))) < horizon

    def _alert(self, key: str, text: str, ts: float) -> None:
        if not self._cooling(key, ts):
            self.notify(text, [])
            self.state["cooldowns"][key] = ts

    def _pause(self, code: int, ts: float) -> None:
        until = ts + PAUSE_SEC
        self.pause_path.parent.mkdir(parents=True, exist_ok=True)
        self._save_json(self.pause_path, {"code": code, "until": until, "at": ts})
        self.state["paused_until"], self.state["paused_code"] = until, code

    def _trip(self, code: int, ts: float) -> None:
        self._pause(code, ts)
        self.state["cooldowns"].pop(f"exit:{code}", None)
        self._alert(f"exit:{code}", f"🚨 {URGENT_HELP.get(code, '千川读取被拦')}（退出码 {code}，浏览器端口 {self.cdp_port}）。"
                                    f"写操作已暂停，{int(PAUSE_SEC // 60)} 分钟后自动复查。", ts)

    def _recover(self) -> None:
        self.pause_path.unlink(missing_ok=True)
        code = self.state["paused_code"]
        self.state["paused_until"], self.state["paused_code"] = 0.0, 0
        self.state["cooldowns"].pop(f"exit:{code}", None)
        self.notify("✅ 千川恢复正常，哨兵继续巡检，写操作已放开。", [])

    def _call(self, fn: Callable, *args: Any, **kwargs: Any) -> tuple:
        with trace.span("background_tool", name=fn.__name__) as stats:
            try:
                return fn(*args, **kwargs), None
            except self.qc.EngineError as e:
                if fn.__name__ == "snapshot" and e.code == self.qc.EXIT_USAGE and "在投大计划有 0 个" in e.message:
                    stats.update(status="idle")
                else:
                    stats.update(ok=False, error=type(e).__name__, **trace.failure(e))
                return None, e

    # ---- 一轮巡检 ----
    def tick(self) -> None:
        ts = float(self.clock())
        now = self.engine.now()
        horizon = float(self.engine.limits["sentinel"]["alert_cooldown_min"]) * 60.0
        self.state["cooldowns"] = {k: v for k, v in self.state["cooldowns"].items() if ts - v < horizon}
        try:
            if ts < float(self.state["paused_until"]):
                return
            self._pre_live_check(now, ts)
            if ts >= float(self.state["paused_until"]):
                self._poll(ts)
        finally:
            self._save()

    def _pre_live_check(self, now: datetime, ts: float) -> None:
        day = now.strftime("%Y-%m-%d")
        conf = self.engine.limits["sentinel"]
        if self.state["doctor_day"] == day or now.strftime("%H:%M") < conf["pre_live_check_time"]:
            return
        self.state["doctor_day"] = day
        result, err = self._call(self.engine.doctor)
        if err is not None:
            if err.code in self.qc.URGENT_EXITS:
                self._trip(err.code, ts)
                return
            self._alert("doctor", f"开播前体检有问题：\n· {err.message}", ts)
            return
        report, code = result
        if code != self.qc.EXIT_OK or not report.get("ok"):
            problems = [str(p) for p in report.get("problems") or []] or [f"退出码 {code}"]
            self._alert("doctor", "开播前体检有问题：\n" + "\n".join(f"· {p}" for p in problems), ts)

    def _poll(self, ts: float) -> None:
        # 配了看板热快照时走 fresh=False 优先复用新鲜 JSON 防双倍打千川触发 76；没配看板时照旧直读。
        # 已建场次后透传 plan_id：default_live_plan_id 为空时下播在投为 0 也能读到该计划的 OFF_STATUS 并按时归档。
        kwargs: dict = {"fresh": bool(self.state["paused_code"]) or not self.settings.dashboard_snapshot_path}
        known = self.state["session"] or {}
        known_plan = known.get("plan_id")
        if known.get("scene"):
            kwargs["scene"] = known["scene"]
        if known_plan:
            kwargs["plan_id"] = str(known_plan)
        self.recorder.begin()
        snap, err = self._call(self.engine.snapshot, **kwargs)
        if err is not None:
            self.recorder.finish(None)
            if err.code in self.qc.URGENT_EXITS:
                self._trip(err.code, ts)
                return
            if err.code == self.qc.EXIT_USAGE and not self.state["session"] and "在投大计划有 0 个" in err.message:
                # 零在投与账号可用是两件事，不能用旧快照或任意参数错误解除暂停。
                self.state["fail_streak"] = 0
                if self.state["paused_code"]:
                    check, problem = self._call(self.engine.doctor)
                    code = problem.code if problem is not None else check[1]
                    if problem is None and code == self.qc.EXIT_OK and check[0].get("account_verified"):
                        self._recover()
                    elif code in self.qc.URGENT_EXITS:
                        self._trip(code, ts)
                    else:
                        # 临时读失败不代表再次掉线。延长写保护，不重发上一次的急停原因。
                        self._pause(self.state["paused_code"], ts)
                return
            self.state["fail_streak"] += 1
            if self.state["fail_streak"] >= FAILS_BEFORE_ALERT:
                self._alert("read_failed", f"⚠️ 哨兵连续 {self.state['fail_streak']} 轮读不到千川数据："
                                           f"{err.message}。专用浏览器端口 {self.cdp_port}。", ts)
            return
        if self.state["paused_code"]:
            self._recover()
        self.state["fail_streak"] = 0
        plan = snap["plan"]
        session = self.state["session"]
        scope = snap.get("scope") or {}
        room = _room(snap)
        live = plan["status"] == self.qc.LIVE_STATUS
        if session and "key" not in session:
            session.update({**open_session(self.engine, snap), **session})
        if session and room and room != session.get("room"):
            self._seal_previous(session)
            session = None
        if live and not session:
            self.state["session"] = session = open_session(self.engine, snap)
            session["room"] = room
        # 下播时平台会清空房号。仍在播但房号消失时，只做计划级风控，不把读数算给上一个房间。
        matched = self._accept_snapshot(session, snap)
        if live:
            session["off_since"] = None
            self._stop_loss(snap, ts)
            if self.state["paused_code"]:
                return
            self._low_budget(snap, ts)
            if matched:
                self._report(snap, ts)
        elif session and str(scope.get("room_status")).lower() != "living" and (
                plan["status"] == self.qc.OFF_STATUS
                or str(scope.get("room_status")).lower() in ("off", "finished", "ended", "closed")):
            session = self.state["session"]
            if session["off_since"] is None:
                session["off_since"] = ts
            elif ts - float(session["off_since"]) >= ARCHIVE_AFTER_SEC:
                self._archive(session, ts)
        elif session:
            # 状态未知或直播间仍开播，不累计为连续下播。
            session["off_since"] = None

    # ---- 止损、低预算、战报与归档 ----
    def _stop_loss(self, snap: dict, ts: float) -> None:
        confirm_sec = float(self.qc.sentinel_setting(self.engine.limits, "nobid_confirm_sec"))
        over = {t["task_id"]: t for t in snap["heat_tasks"]
                if t["mode"] == "nobid" and self.qc.is_running_task(t) and t["orders"] == 0
                and t["cost"] is not None and t["cost"] + self.qc.EPS >= float(t["stop_loss_threshold"])}
        watch = self.state["nobid_watch"]
        unknown = {t["task_id"] for t in snap["heat_tasks"] if self.qc.is_running_task(t)
                   and t["mode"] == "nobid" and t.get("orders") in (0, None)
                   and (t.get("orders") is None or t.get("cost") is None)}
        for gone in watch.keys() - over.keys() - unknown:
            del watch[gone]                                     # 期间出单、结束或回落：立即清除观察记录
        for task_id, task in over.items():
            first = watch.get(task_id)
            if first is None:
                watch[task_id] = ts
                first = ts
            if ts - float(first) + self.qc.EPS < confirm_sec:
                continue
            key = f"stop:{task_id}"
            prior = self._prior_stop(task_id)
            if prior is not None:
                if not self._after_stop(prior, task, snap, ts):
                    return
                continue
            # 预览失败后隔一轮再试，避免每轮都创建无效卡，也不必等整个告警冷却期。
            retry = f"{key}:prepare"
            interval = float(self.qc.sentinel_setting(self.engine.limits, "poll_interval_sec"))
            if self._cooling(key, ts) or ts - self.state["cooldowns"].get(retry, float("-inf")) < 2 * interval:
                continue
            self.state["cooldowns"][retry] = ts
            plan, err = self._call(self.engine.prepare, "heat_stop",
                                   {"task": task_id, "plan_id": snap["plan"]["id"],
                                    "scene": snap["plan"].get("scene", "uni")}, source="sentinel")
            if err is not None:
                if err.code in self.qc.URGENT_EXITS:
                    self._trip(err.code, ts)
                    return
                if (err.extra or {}).get("overall") == "NO_CHANGE":
                    if not self._no_change(task, snap, ts):
                        return
                    continue
                self._alert(f"{key}:err", f"🚨 #{task['short_no']} 已花 ¥{self.qc.fmt(task['cost'])} · 0单，"
                                          f"但关停单没出成：{trace.failure(err)['summary']}。仅预览，未写入。", ts)
                continue
            baseline = plan.get("baseline_metrics") or {}
            orders, cost = baseline.get("orders"), baseline.get("cost")
            self.store.register(plan, source="sentinel")
            if (orders != 0 or cost is None or cost + self.qc.EPS < float(task["stop_loss_threshold"])
                    or baseline.get("running") is not True):
                # 现读缺数时留住已等待的时间，但绝不把未知当成零单推动关停。
                clear = (orders is not None and orders > 0 or baseline.get("running") is False
                         or cost is not None and cost + self.qc.EPS < float(task["stop_loss_threshold"]))
                reason = "已出单、暂停、结束或消耗回落" if clear else "现读指标不全"
                self.store.mark(plan["plan_id"], "cancelled", {"why": reason})
                if clear:
                    watch.pop(task_id, None)
                else:
                    self._alert(f"{key}:err", f"⚠️ #{task['short_no']} 止损复核缺数据，保留观察，未发关停卡，请核对。", ts)
                continue
            self.notify(f"🚨 止损预警：#{task['short_no']} 已花 ¥{self.qc.fmt(cost)} · 0单"
                        f"（满 {int(confirm_sec)}s 二次确认仍 0 单，阈值 ¥{self.qc.fmt(task['stop_loss_threshold'])}）\n"
                        f"{plan['card_text']}", [])
            self.state["cooldowns"][key] = ts

    def _prior_stop(self, task_id: str) -> Optional[dict]:
        """这个任务已有的关停单：执行过的（或可能已写）优先，其次还在等批的；都没有是 None。

        AI、快轨、哨兵出的单共用 ``plans/`` 和账本，所以别人刚关过、或别人的单还在等批，哨兵都不再出第二张。
        本机账本读不懂时按「有」算（宁可少出一张单，也不重复写）。
        """
        try:
            plans = self.engine.stop_plans(task_id)
        except Exception as e:   # （账本坏了：commit 也会停，这里只是不再出单）
            self.log(f"读不了关停记录（{type(e).__name__}），任务 {task_id} 这轮不出关停单")
            return {"plan_id": "?", "kind": "unknown"}
        now = self.engine.now().timestamp()
        done = [p for p in plans if p["state"] in DONE_STATES]
        if done:
            latest = max(done, key=lambda p: p["at_ts"] or 0.0)
            at = latest.get("at_ts")
            age = now - at if at is not None and at <= now else STOP_GRACE_SEC
            return {**latest, "kind": "done", "age": age}
        for p in plans:
            if p["state"] is None and p["expires_ts"] >= now:
                row = self.store.get(p["plan_id"])
                if row is None or row["status"] == "pending":
                    return {**p, "kind": "pending"}
        return None

    def _after_stop(self, prior: dict, task: dict, snap: dict, ts: float) -> bool:
        """任务已有关停单时：绝不再出单。执行过的过了宽限仍读到在投，现读一次核实再提醒。返回 False 表示已熔断、本轮停。"""
        if prior["kind"] == "unknown":
            self._alert(f"stop:{task['task_id']}:err",
                        f"⚠️ #{task['short_no']} 关停记录异常，无法确认是否已关停，请到千川核对。", ts)
            return True
        if prior["kind"] != "done" or prior["age"] < STOP_GRACE_SEC:
            return True                                         # 在等批 / 刚执行完：等平台同步，不出单也不告警
        row, err = self._call(self.engine.read_target, "heat_task", snap["plan"]["id"], task["task_id"],
                              scene=snap["plan"].get("scene"))
        if err is not None:
            if err.code in self.qc.URGENT_EXITS:
                self._trip(err.code, ts)
                return False
            self._alert(f"stop:{task['task_id']}:err", f"⚠️ #{task['short_no']} 关停后无法核实最新状态，请到千川核对。", ts)
            return True
        if not self.qc.is_running_task(row):
            self.state["nobid_watch"].pop(task["task_id"], None)
            return True
        how = "已执行并核实" if prior["state"] == "verified_success" else "已执行、结果不确定"
        cost, orders = (self.qc.fmt(row[k]) if row.get(k) is not None else "未知" for k in ("cost", "orders"))
        self._alert(f"stop:{task['task_id']}:after",
                    f"⚠️ {prior['plan_id']}（结束素材追投 #{task['short_no']}）{how}，但最新状态仍在投"
                    f"（已花 ¥{cost} · {orders}单）。"
                    f"不会再自动出关停单，请到千川页面核对。", ts)
        return True

    def _no_change(self, task: dict, snap: dict, ts: float) -> bool:
        """关停预览说「无需变更」：现读一次真实状态。已结束 / 已暂停就清掉观察记录、不告警；仍在投才提醒。"""
        row, err = self._call(self.engine.read_target, "heat_task", snap["plan"]["id"], task["task_id"],
                              scene=snap["plan"].get("scene"))
        if err is not None and err.code in self.qc.URGENT_EXITS:
            self._trip(err.code, ts)
            return False
        if err is None and not self.qc.is_running_task(row):
            self.state["nobid_watch"].pop(task["task_id"], None)
            self.log(f"#{task['short_no']} 关停预览无需变更，现读已不在投，不再处理")
            return True
        now = "读不到最新状态" if err is not None else "最新状态仍在投"
        self._alert(f"stop:{task['task_id']}:err",
                    f"⚠️ #{task['short_no']} 关停预览说「无需变更」，但{now}。没有出关停单，请到千川页面核对实际状态。", ts)
        return True

    def _low_budget(self, snap: dict, ts: float) -> None:
        for task in snap["heat_tasks"]:
            budget, cost = task.get("budget"), task.get("cost")
            if (task.get("mode") != "custom" or not self.qc.is_running_task(task)
                    or not budget or cost is None):
                continue                                        # 仅调控中；跳过已暂停与已结束
            left = 1.0 - cost / budget
            if left < LOW_BUDGET_LEFT:
                number = task.get("short_no")
                self._alert(f"custom_budget_low:{task['task_id']}",
                            f"⚠️ 控成本 #{number}（{task.get('name') or task.get('video_label')}）预算只剩 "
                            f"{max(0.0, left) * 100:.0f}%（已花 ¥{self.qc.fmt(cost)} / ¥{self.qc.fmt(budget)}）。"
                            f"要续量发「加预算 #{number} <金额>」。", ts)

    def _accept_snapshot(self, session, snap):
        matched = self._matches_room(session, snap)
        if not matched:
            self.recorder.publish(None)
        else:
            scope = snap.get("scope") or {}
            for field, key in (("anchor", "anchor_id"), ("scene", "scene")):
                if scope.get(key) and not session.get(field):
                    session[field] = scope[key]
            if _room(snap) and snap.get("snapshot_at") and snap.get("summary_text"):
                # 重启后换房仍有末次同房摘要，不保存会被覆盖的截图路径。
                session["last_room_snapshot"] = {k: snap[k] for k in ("scope", "plan", "snapshot_at", "summary_text")}
        try:
            self.recorder.finish(session if matched else None)
        except OSError as exc:
            self.log(f"复盘采样失败 {type(exc).__name__}")
        return matched

    def _matches_room(self, session, snap):
        if not session or not snap or session["plan_id"] != snap["plan"]["id"]:
            return False
        room = _room(snap)
        if room == session.get("room", ""):
            return True
        scope = snap.get("scope") or {}
        return (str(scope.get("room_id")) == "0" and snap["plan"]["status"] == self.qc.OFF_STATUS
                and str(scope.get("room_status")).lower() != "living")

    def _seal_previous(self, session):
        self.recorder.publish(None)
        last = session.pop("last_room_snapshot", None)
        try:
            if last and _room(last) and self._matches_room(session, last) and last.get("summary_text"):
                # 看板的采样时间可能略早于本机首次识别房间的时刻。
                session["end"] = max(session["first"], stamp(last["snapshot_at"]))
            else:
                last = None
        except (KeyError, TypeError, AttributeError, ValueError):
            self.log("换房前摘要不完整，只归档本场采样")
            last = None
        self._save_report(session, last)
        self.state["session"] = None
        self.state["nobid_watch"] = {}

    def _report_snapshot(self, session, *, closing=False):
        # 收盘复核、生成长图也会触发多张分表采样，读完主计划核对房号后才能写入本场。
        self.recorder.begin()
        kwargs = {"closing": True} if closing else {}
        snap, err = self._call(self.engine.snapshot, fresh=closing, plan_id=session["plan_id"],
                               scene=session.get("scene"), png="auto", **kwargs)
        return snap, err, self._accept_snapshot(session, snap)

    def _report(self, snap: dict, ts: float) -> None:
        session = self.state["session"]
        interval = float(self.engine.limits["sentinel"]["report_interval_min"]) * 60.0
        last = session["last_report_at"]
        if last is not None and ts - float(last) < interval:
            return
        shot, err, matched = self._report_snapshot(session)
        if err is not None and err.code in self.qc.URGENT_EXITS:
            self._trip(err.code, ts)
            return
        data = shot if matched else snap
        files = [data["png_path"]] if data.get("png_path") else []
        self.notify(data["summary_text"], files)
        session["last_report_at"] = ts

    def _archive(self, session: dict, ts: float) -> None:
        snap, err, matched = self._report_snapshot(session, closing=True)
        if err is not None:
            if err.code in self.qc.URGENT_EXITS:
                self._trip(err.code, ts)
            return
        if not matched:
            if _room(snap):
                self._seal_previous(session)
                self._save()
            else:
                session["off_since"] = None
            return
        room_status = str((snap.get("scope") or {}).get("room_status")).lower()
        if (snap["plan"]["status"] == self.qc.LIVE_STATUS or room_status == "living"
                or (snap["plan"]["status"] != self.qc.OFF_STATUS and room_status not in ("off", "finished", "ended", "closed"))):
            session["off_since"] = None
            return
        # ROI 日志没有操作人。只在下播补读一次，失败也保留已取得的收盘快照。
        args = ["--id", session["plan_id"]]
        _, err = self._call(self.engine.read, "plan-roi-log", args, scene=session.get("scene"))
        if err is not None:
            if err.code in self.qc.URGENT_EXITS:
                self._trip(err.code, ts)
                return
            self.engine._observe("plan-roi-log", {"rows": []}, args)
        self.recorder.publish(None)
        session.pop("last_room_snapshot", None)
        saved = self._save_report(session, snap)
        self.state["session"] = None
        self.state["nobid_watch"] = {}
        self._save()
        if not saved:
            return
        files = [snap["png_path"]] if snap.get("png_path") else []
        self.notify("📋 下播复盘｜" + snap["summary_text"], files)

    def _save_report(self, session, snap):
        directory = session_dir(self.settings.workspace, session)
        if any((directory / "versions").glob("*.json")):
            return False
        closed = stamp(self.engine.now())
        if snap and session.get("end"):
            appendix = f"换房前末次同房快照（{snap['snapshot_at']}，未取得下播终值）\n\n{snap['summary_text']}"
        else:
            appendix = self._summary_md(session, snap, self.engine.ledger()) if snap else ""
        try:
            frames = list(read_samples(directory, closed))
            actions, advice = facts(self.engine, self.store, session, closed, frames=frames)
            archive(self.settings.workspace, session, frames, closed, actions=actions, advice=advice, appendix=appendix)
        except (OSError, ValueError, TypeError, KeyError, AttributeError) as exc:
            self.log(f"自动复盘数据不完整 {type(exc).__name__}")
            path = self.settings.workspace / "sessions" / f"{session['key']}-summary.md"
            if not path.exists():
                path.write_text("投放复盘缺数据，请核对本场原始采样。\n" + appendix, encoding="utf-8")
        return True

    def _summary_md(self, session: dict, snap: dict, ledger: dict) -> str:
        fmt = lambda v: "—" if v is None else self.qc.fmt(v) if isinstance(v, (int, float)) else str(v)  # noqa: E731
        plan = snap["plan"]
        basic = plan.get("basic") or {}
        deltas = snap.get("deltas") or {}
        lines = [
            f"## {session['day']} 直播投放复盘附录（平台日快照，账本与采用率按业务日汇总）", "",
            f"- 大计划：{plan.get('name') or ''}（{plan['id']}），收场状态 {plan.get('status_text') or plan['status']}",
            f"- 整体：消耗 ¥{fmt(plan.get('overall_cost'))}（较上轮 {fmt(deltas.get('overall_cost_delta'))}）｜"
            f"成交 {fmt(plan.get('overall_orders'))} 单｜净 ROI {fmt(plan.get('overall_net_roi'))}｜"
            f"支付 ROI {fmt(plan.get('overall_pay_roi'))}｜"
            + (f"综合营销 ROI {fmt(plan.get('marketing_roi'))}｜ROI 目标 {fmt(plan.get('roi_goal'))}（对照综合营销 ROI）"
               if plan.get("scene") == "overall" else f"ROI 目标 {fmt(plan.get('roi_goal'))}"),
            f"- 主计划自身：消耗 ¥{fmt(basic.get('basic_cost'))}｜成交 {fmt(basic.get('basic_orders'))} 单｜"
            f"净 ROI {fmt(basic.get('basic_net_roi'))}",
            f"- 机器人账本业务日新增预算已核实 ¥{fmt(ledger.get('verified_yuan'))}｜待复核占用 ¥{fmt(ledger.get('uncertain_yuan'))}｜"
            f"上限 ¥{fmt(ledger.get('session_added_budget_cap_yuan'))}｜降 ROI {ledger.get('roi_drops_today')} 次",
            f"- 终版快照：{snap['snapshot_at']}", "",
            "## 分组追投", "",
        ]
        for name, group in (snap.get("heat_groups") or {}).items():
            inactive = group.get("inactive_summary") or {}
            lines.append(f"- {name}：合计消耗 ¥{fmt(group.get('cost'))}｜成交 {fmt(group.get('orders'))} 单｜"
                         f"净 ROI {fmt(group.get('net_roi'))}｜在跑 {len(group.get('running') or [])} 条，"
                         f"已暂停/结束 {inactive.get('count', 0)} 条")
        lines += ["", "## 素材追投明细", "", "| # | 素材 | 类型 | 预算 | 消耗 | 成交 | 净ROI | 状态 |",
                  "|---|---|---|---|---|---|---|---|"]
        for task in snap["heat_tasks"]:
            lines.append(f"| {fmt(task.get('short_no'))} | {task.get('name') or task.get('video_label')} | "
                         f"{'放量' if task.get('mode') == 'nobid' else '控本'} | {fmt(task.get('budget'))} | "
                         f"{fmt(task.get('cost'))} | {fmt(task.get('orders'))} | {fmt(task.get('net_roi'))} | "
                         f"{task.get('status') or '—'} |")
        lines += ["", "## 机器人写操作", "", "| 单号 | 动作 | 结果 | 新增预算 | 时间 |", "|---|---|---|---|---|"]
        for row in ledger.get("rows") or []:
            lines.append(f"| {row.get('plan_id')} | {row.get('action')} | {row.get('state')} | "
                         f"{fmt(row.get('budget_delta_yuan'))} | {row.get('at')} |")
        lines += self._adoption_md(session["day"])
        return "\n".join(lines) + "\n"

    @staticmethod
    def _cell(text: Any) -> str:
        return str(text or "").replace("|", "／").replace("\n", " ") or "—"

    def _adoption_md(self, day: str) -> List[str]:
        pct = lambda v: "—" if v is None else f"{v * 100:.1f}%"          # noqa: E731
        status_words = {"pending": "待反馈", "adopted": "已采纳", "rejected": "未采纳",
                        "expired": "已过期", "failed": "执行未成"}
        head = ["", "## 大模型建议与采用率", ""]
        if self.store is None or not hasattr(self.store, "adoption_stats"):
            return head + ["本场无大模型建议记录。"]
        today = self.store.adoption_stats(day=day)
        overall = self.store.adoption_stats(day=None)
        items = list(reversed(self.store.list_advice(day=day, limit=50)))
        if today["total"] == 0 and overall["total"] == 0:
            return head + ["本场无大模型建议记录。"]

        lines = head + [f"### 当日汇总（{day}）", ""]
        if today["total"] == 0:
            lines.append("当日无大模型建议记录。")
        else:
            lines += [
                f"- 共 {today['total']} 条：已采纳 {today['adopted']}｜未采纳 {today['rejected']}"
                f"｜已过期 {today['expired']}｜执行未成 {today['failed']}｜待反馈 {today['pending']}",
                f"- 净采用率 {pct(today['net_rate'])}｜综合采用率 {pct(today['overall_rate'])}",
            ]
            for kind, label in (("proposal", "出卡提案"), ("verbal", "口头建议")):
                sub = today.get("by_kind", {}).get(kind)
                if sub:
                    lines.append(f"- {label}：{sub['total']} 条（采纳 {sub['adopted']} / 拒绝 {sub['rejected']}"
                                 f" / 过期 {sub['expired']} / 执行未成 {sub['failed']} / 待反馈 {sub['pending']}），"
                                 f"净采用率 {pct(sub['net_rate'])}，综合采用率 {pct(sub['overall_rate'])}")
        lines += ["", "### 累计按模型对比", "",
                  "| 模型 | 建议数 | 采纳 | 拒绝 | 过期 | 执行未成 | 待反馈 | 净采用率 | 综合采用率 |",
                  "|---|---|---|---|---|---|---|---|---|"]
        for model, sub in overall.get("by_model", {}).items():
            lines.append(f"| {self._cell(model)} | {sub['total']} | {sub['adopted']} | {sub['rejected']}"
                         f" | {sub['expired']} | {sub['failed']} | {sub['pending']}"
                         f" | {pct(sub['net_rate'])} | {pct(sub['overall_rate'])} |")
        if items:
            lines += ["", "### 当日建议明细", "",
                      "| 编号 | 时间 | 模型 | 类型 | 分类 | 关联单号 | 摘要 | 结果 | 备注 |",
                      "|---|---|---|---|---|---|---|---|---|"]
            for item in items:
                kind_label = "出卡提案" if item["kind"] == "proposal" else "口头建议"
                lines.append(
                    f"| {item['advice_id']} | {item['created_at'][11:16]} | {self._cell(item['model'])}"
                    f" | {kind_label} | {self._cell(item['category'])}"
                    f" | {self._cell('、'.join(item['plan_ids']) or '口头')}"
                    f" | {self._cell(item['summary'])} | {status_words.get(item['status'], item['status'])}"
                    f" | {self._cell(item['note'])} |")
        return lines

    # ---- 后台循环 ----
    def run(self) -> None:
        while not self.stopping:
            try:
                with trace.bind(self.settings.workspace), trace.span("sentinel"):
                    self.tick()
            except Exception as e:
                self.log(f"tick 出错（{type(e).__name__}: {e}）")
            interval = (float(self.qc.sentinel_setting(self.engine.limits, "poll_interval_sec"))
                        if self.state["session"] else IDLE_POLL_SEC)
            deadline = time.monotonic() + interval
            while not self.stopping and time.monotonic() < deadline:
                self._sleep(min(0.5, max(0.0, deadline - time.monotonic())))
