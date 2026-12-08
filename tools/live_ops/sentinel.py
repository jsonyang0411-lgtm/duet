#!/usr/bin/env python3
"""直播千川投放的主动哨兵（设计：docs/live-ops-design.md 2.4）。常驻进程，不过模型。

每一轮（``Sentinel.tick``）只通过 ``qc_engine.py`` 的 ``doctor`` / ``snapshot`` / ``prepare`` / ``ledger`` 读数和出单，
通过机器人的 ``POST /relay/live-push`` 推送；它自己从不碰千川命令行，更没有 ``commit``：

- 开播前体检：每天到点跑一次 ``doctor``，有问题才推；
- 战报：大计划在投（``delivery-ok``，千川的 ``DeliveryOk``）时每 ``report_interval_min`` 分钟推一张 PNG 战报 + 摘要，下播即停；
- 止损：放量追投花到 ``nobid_stop_cost_yuan`` 还 0 单 → 出一张关停待批单（审批卡）；控成本追投预算剩不到两成 → 提醒；
  同一条任务的同一种提醒 ``alert_cooldown_min`` 分钟内只推一次；
- 千川拦了（76 验证码 / 77 掉登录 / 79 账号不对）：立刻告警，写 ``.locks/write_pause.json``（引擎 ``commit`` 见到就不执行），
  ``PAUSE_SEC`` 内不再读平台，到点复查，恢复后撤掉标记；别的读失败连续两轮才告警；
- 下播归档：大计划转 ``live-room-off``（``LiveRoomOff``）满 15 分钟，写 ``sessions/<日期>-summary.md`` 并推终版战报。

状态在 ``<workspace>/sentinel_state.json``（重启不丢冷却和场次）。配置读 worker 的 ``~/.claude-relay/config.json``
（``relay_url`` / ``token`` / ``token_file`` / ``live_ops.workspace`` / ``live_ops.dy_dir``），限额读工作区的 ``limits.json``。
"""

from __future__ import annotations

import argparse
import json
import os
import subprocess
import sys
import time
import traceback
import urllib.error
import urllib.parse
import urllib.request
from datetime import datetime
from pathlib import Path
from typing import Any, Callable

HERE = Path(__file__).resolve().parent
if str(HERE) not in sys.path:
    sys.path.insert(0, str(HERE))
import qc_engine  # noqa: E402

LIVE, OFF = qc_engine.LIVE_STATUS, qc_engine.OFF_STATUS
PAUSE_SEC = 300                 # 被千川拦下后，多久复查一次（期间不读平台、不许写）
IDLE_POLL_SEC = 300             # 没开播时多久看一眼（开播后按 limits 的 poll_interval_sec）
ARCHIVE_AFTER_SEC = 900         # 下播多久后归档
LOW_BUDGET_LEFT = 0.2           # 控成本追投预算剩余低于这个比例就提醒
FAILS_BEFORE_ALERT = 2          # 普通读失败连续几轮才告警
ENGINE_TIMEOUT_SEC = 300
STOP_RULE = "nobid_spend_zero_orders"
URGENT_HELP = {
    qc_engine.EXIT_RISK_WALL: "千川出了验证码或在限流：到 9224 Chrome 过一下验证码，或等限流解除",
    qc_engine.EXIT_LOGIN_EXPIRED: "千川登录掉了：到 9224 Chrome 重新登录",
    qc_engine.EXIT_ACCOUNT_MISMATCH: "9224 Chrome 登录的不是绑定的千川账号：换回绑定账号",
}


class Sentinel:
    """``engine(args) -> (退出码, JSON 或 None)``；``push(body) -> (HTTP 状态, 回答)``；``now() -> 带时区的 datetime``。"""

    def __init__(self, workspace, limits: dict, engine: Callable[[list], tuple], push: Callable[[dict], tuple], *,
                 now: Callable[[], datetime] = None, log: Callable[[str], None] = None):
        self.workspace = Path(workspace)
        self.conf = limits["sentinel"]
        self.engine = engine
        self.push = push
        self.now = now or (lambda: datetime.now(qc_engine.BEIJING))
        self.log = log or (lambda text: print(text, file=sys.stderr))
        self.state_path = self.workspace / "sentinel_state.json"
        self.pause_path = self.workspace / ".locks" / "write_pause.json"
        self.pause_path.parent.mkdir(parents=True, exist_ok=True)
        self.state = {"doctor_day": "", "session": None, "cooldowns": {}, "fail_streak": 0, "paused_until": 0,
                      "paused_code": 0}
        try:
            saved = json.loads(self.state_path.read_text(encoding="utf-8"))
            self.state.update({k: saved[k] for k in self.state if k in saved})
        except (OSError, ValueError, TypeError):
            pass

    # ---- 基础 ---------------------------------------------------------------------------------------------------

    @staticmethod
    def _write(path: Path, data: dict) -> None:
        tmp = path.with_name(path.name + ".tmp")
        tmp.write_text(json.dumps(data, ensure_ascii=False), encoding="utf-8")
        os.replace(tmp, path)

    def _send(self, kind: str, text: str, **extra: Any) -> bool:
        try:
            status, answer = self.push({"source": "sentinel", "kind": kind, "text": text, **extra})
        except Exception as e:
            status, answer = 0, {"error": f"{type(e).__name__}: {e}"}
        if status != 200:
            self.log(f"push {kind} -> {status} {answer}")
        return status == 200

    def _cooling(self, key: str, ts: float) -> bool:
        return ts - self.state["cooldowns"].get(key, float("-inf")) < self.conf["alert_cooldown_min"] * 60

    def _alert(self, key: str, text: str, ts: float) -> None:
        """同一个 ``key`` 冷却期内只推一次；没推出去不算，下一轮再推。"""
        if not self._cooling(key, ts) and self._send("alert", text):
            self.state["cooldowns"][key] = ts

    def _engine(self, args: list, ts: float) -> tuple:
        """跑一次引擎。76 / 77 / 79：告警并暂停；暂停后头一次读成功：撤掉暂停。"""
        code, answer = self.engine(args)
        answer = answer if isinstance(answer, dict) else {}
        if code in qc_engine.URGENT_EXITS:
            self.state["paused_until"], self.state["paused_code"] = ts + PAUSE_SEC, code
            self._write(self.pause_path, {"code": code, "until": ts + PAUSE_SEC, "at": ts})
            self._alert(f"exit:{code}", f"🚨 {URGENT_HELP[code]}（退出码 {code}）。处理好之前哨兵和写操作都停着，"
                                        f"每 {PAUSE_SEC // 60} 分钟自动复查一次。", ts)
        elif code == qc_engine.EXIT_OK and self.state["paused_code"] and args[0] in ("doctor", "snapshot"):
            self.state["paused_until"], self.state["paused_code"] = 0, 0
            self.pause_path.unlink(missing_ok=True)
            self._send("alert", "✅ 千川恢复正常，哨兵继续巡检，写操作已放开。")
        return code, answer

    # ---- 一轮 ---------------------------------------------------------------------------------------------------

    def tick(self) -> None:
        now = self.now()
        ts = now.timestamp()
        try:
            if ts < self.state["paused_until"]:
                return
            self._pre_live_check(now, ts)
            if ts >= self.state["paused_until"]:
                self._poll(now, ts)
        finally:
            horizon = self.conf["alert_cooldown_min"] * 60
            self.state["cooldowns"] = {k: v for k, v in self.state["cooldowns"].items() if ts - v < horizon}
            self._write(self.state_path, self.state)

    def _pre_live_check(self, now: datetime, ts: float) -> None:
        day = now.strftime("%Y-%m-%d")
        if self.state["doctor_day"] == day or now.strftime("%H:%M") < self.conf["pre_live_check_time"]:
            return
        code, report = self._engine(["doctor"], ts)
        self.state["doctor_day"] = day
        if code in qc_engine.URGENT_EXITS:
            return                                       # 已经告警
        if code != qc_engine.EXIT_OK or not report.get("ok"):
            problems = [str(p) for p in report.get("problems") or []] or [str(report.get("message") or f"退出码 {code}")]
            self._alert("doctor", "开播前体检有问题：\n" + "\n".join(f"· {p}" for p in problems), ts)

    def _poll(self, now: datetime, ts: float) -> None:
        session = self.state["session"]
        code, snap = self._engine(["snapshot", "--fresh", *(["--plan-id", session["plan_id"]] if session else [])], ts)
        if code in qc_engine.URGENT_EXITS:
            return
        if code == qc_engine.EXIT_USAGE and not session:      # 没有在投的直播大计划：还没开播
            self.state["fail_streak"] = 0
            return
        if code != qc_engine.EXIT_OK:
            self.state["fail_streak"] += 1
            if self.state["fail_streak"] >= FAILS_BEFORE_ALERT:
                self._alert("read_failed", f"⚠️ 哨兵连续 {self.state['fail_streak']} 轮读不到千川数据："
                                           f"{snap.get('message') or f'退出码 {code}'}。请看一眼 9224 Chrome。", ts)
            return
        self.state["fail_streak"] = 0
        plan = snap.get("plan") or {}
        if plan.get("status") == LIVE:
            if not session:
                session = self.state["session"] = {"day": now.strftime("%Y-%m-%d"), "plan_id": plan["id"],
                                                   "last_report_at": None, "off_since": None}
            session["off_since"] = None
            self._stop_loss(snap, ts)
            self._low_budget(snap, ts)
            self._report(snap, session, ts)
        elif session and plan.get("status") == OFF:
            if session["off_since"] is None:
                session["off_since"] = ts
            elif ts - session["off_since"] >= ARCHIVE_AFTER_SEC:
                self._archive(session, ts)

    # ---- 止损与提醒 ---------------------------------------------------------------------------------------------

    def _stop_loss(self, snap: dict, ts: float) -> None:
        for alert in snap.get("alerts") or []:
            task_id = str(alert.get("task_id") or "")
            key = f"{STOP_RULE}:{task_id}"
            if alert.get("rule") != STOP_RULE or not task_id or self._cooling(key, ts):
                continue
            params = json.dumps({"task": task_id, "plan_id": snap["plan"]["id"]})
            code, plan = self._engine(["prepare", "--action", "heat_stop", "--params", params, "--source", "sentinel"], ts)
            if code in qc_engine.URGENT_EXITS:
                return
            if code != qc_engine.EXIT_OK:
                self._alert(key, f"🚨 {alert.get('summary')}，但关停单没出成：{plan.get('message') or f'退出码 {code}'}。"
                                 "请到千川页面手动处理。", ts)
                continue
            card = f"🚨 止损预警：{alert.get('summary')}\n{plan['card_text']}"
            if self._send("approval_card", card, plan={"plan_id": plan["plan_id"], "digest": plan["digest"],
                                                       "action": plan["action"], "expires_at": plan["expires_ts"]}):
                self.state["cooldowns"][key] = ts

    def _low_budget(self, snap: dict, ts: float) -> None:
        for task in snap.get("heat_tasks") or []:
            budget, cost = task.get("budget"), task.get("cost")
            if task.get("mode") != "custom" or task.get("short_no") is None or not budget or cost is None:
                continue                                  # （没有短编号 = 已结束的任务）
            left = 1 - cost / budget
            if left < LOW_BUDGET_LEFT:
                number = task["short_no"]
                self._alert(f"custom_budget_low:{task.get('task_id')}",
                            f"⚠️ 控成本 #{number}（{task.get('video_label') or task.get('task_id')}）预算只剩 "
                            f"{max(0.0, left) * 100:.0f}%（已花 ¥{qc_engine.fmt(cost)} / ¥{qc_engine.fmt(budget)}）。"
                            f"要续量发「投 加预算 #{number} <金额>」。", ts)

    # ---- 战报与归档 ---------------------------------------------------------------------------------------------

    @staticmethod
    def _summary(snap: dict, title: str = "") -> str:
        lines = [title + str(snap.get("summary_text") or "")]
        if not snap.get("png_path"):                      # 没有图：在投的任务写进文字里（引擎已把预警的、花得多的排在前）
            for task in [t for t in snap.get("heat_tasks") or [] if t.get("short_no") is not None][:8]:
                lines.append(f"#{task['short_no']} {task.get('video_label') or task.get('task_id')}｜"
                             f"{'放量' if task.get('mode') == 'nobid' else '控成本'}｜"
                             f"¥{task.get('cost')} / {task.get('orders')} 单")
        lines += [f"⚠️ {alert.get('summary')}" for alert in snap.get("alerts") or []]
        return "\n".join(line for line in lines if line)

    def _push_report(self, snap: dict, title: str = "") -> bool:
        extra = {"image_path": snap["png_path"]} if snap.get("png_path") else {}
        return self._send("report", self._summary(snap, title), **extra)

    def _report(self, snap: dict, session: dict, ts: float) -> None:
        last = session["last_report_at"]
        if last is not None and ts - last < self.conf["report_interval_min"] * 60:
            return
        code, shot = self._engine(["snapshot", "--png", "auto", "--plan-id", session["plan_id"]], ts)   # 刚读过：走缓存
        if self._push_report(shot if code == qc_engine.EXIT_OK else snap):
            session["last_report_at"] = ts

    def _archive(self, session: dict, ts: float) -> None:
        code, snap = self._engine(["snapshot", "--fresh", "--png", "auto", "--plan-id", session["plan_id"]], ts)
        if code != qc_engine.EXIT_OK:
            return                                        # 下一轮再试
        _, ledger = self._engine(["ledger"], ts)
        path = self.workspace / "sessions" / f"{session['day']}-summary.md"
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text(self._summary_md(session, snap, ledger), encoding="utf-8")
        self._push_report(snap, "📋 下播复盘｜")
        self.state["session"] = None

    @staticmethod
    def _summary_md(session: dict, snap: dict, ledger: dict) -> str:
        def n(value: Any) -> str:
            return "—" if value is None else qc_engine.fmt(value) if isinstance(value, (int, float)) else str(value)

        plan = snap.get("plan") or {}
        lines = [
            f"# {session['day']} 直播投放复盘", "",
            f"- 大计划：{plan.get('name') or ''}（{plan.get('id')}），收场状态 {plan.get('status_text') or plan.get('status')}",
            f"- 整体：消耗 ¥{n(plan.get('overall_cost'))}｜成交 {n(plan.get('overall_orders'))} 单｜"
            f"净 ROI {n(plan.get('overall_net_roi'))}｜支付 ROI {n(plan.get('overall_pay_roi'))}｜"
            f"ROI 目标 {n(plan.get('roi_goal'))}",
            f"- 当日新增预算：¥{n(ledger.get('session_added_budget_yuan'))} / "
            f"¥{n(ledger.get('session_added_budget_cap_yuan'))}｜降 ROI {n(ledger.get('roi_drops_today'))} 次",
            f"- 终版快照：{snap.get('snapshot_at')}", "",
            "## 素材追投", "", "| # | 素材 | 类型 | 预算 | 消耗 | 成交 | 净ROI | 状态 |", "|---|---|---|---|---|---|---|---|",
        ]
        for task in snap.get("heat_tasks") or []:
            lines.append(f"| {n(task.get('short_no'))} | {task.get('video_label') or task.get('task_id')} | "
                         f"{'放量' if task.get('mode') == 'nobid' else '控成本'} | {n(task.get('budget'))} | "
                         f"{n(task.get('cost'))} | {n(task.get('orders'))} | {n(task.get('net_roi'))} | "
                         f"{task.get('status') or '—'} |")
        lines += ["", "## 写操作", "", "| 单号 | 动作 | 结果 | 新增预算 | 时间 |", "|---|---|---|---|---|"]
        for row in ledger.get("rows") or []:
            lines.append(f"| {row.get('plan_id')} | {row.get('action')} | {row.get('state')} | "
                         f"{n(row.get('budget_delta_yuan'))} | {row.get('at')} |")
        return "\n".join(lines) + "\n"

    # ---- 常驻 ---------------------------------------------------------------------------------------------------

    def run(self, sleep: Callable[[float], None] = time.sleep) -> None:
        while True:
            try:
                self.tick()
            except Exception:
                self.log("tick failed:\n" + traceback.format_exc())
            sleep(self.conf["poll_interval_sec"] if self.state["session"]
                  else max(self.conf["poll_interval_sec"], IDLE_POLL_SEC))


# --------------------------------------------------------------------------------------------------------------------
# 生产接线：引擎走子进程，推送走本机的中转

def subprocess_engine(workspace: Path, dy_dir: str = "") -> Callable[[list], tuple]:
    env = {**os.environ, "LIVE_OPS_WORKSPACE": str(workspace), **({"LIVE_OPS_DY_DIR": dy_dir} if dy_dir else {})}

    def run(args: list) -> tuple:
        try:
            done = subprocess.run([sys.executable, "-X", "utf8", str(HERE / "qc_engine.py"), "--workspace",
                                   str(workspace), *args], capture_output=True, timeout=ENGINE_TIMEOUT_SEC, env=env)
            answer = json.loads(done.stdout.decode("utf-8", "replace").strip() or "null")
        except (subprocess.TimeoutExpired, OSError, ValueError) as e:
            return qc_engine.EXIT_ERROR_OR_UNCERTAIN, {"message": f"引擎没给出结果（{type(e).__name__}）"}
        return done.returncode, answer if isinstance(answer, dict) else None
    return run


def push_url(relay_url: str) -> str:
    """``/relay/live-push`` 只收本机来的请求：哨兵和机器人在同一台机器，一律走 127.0.0.1（端口取 ``relay_url`` 的）。"""
    port = urllib.parse.urlsplit(relay_url).port or 8790
    return f"http://127.0.0.1:{port}/relay/live-push"


def http_push(url: str, token: str, timeout: float = 30.0) -> Callable[[dict], tuple]:
    opener = urllib.request.build_opener(urllib.request.ProxyHandler({}))        # 本机请求不走系统代理

    def push(body: dict) -> tuple:
        request = urllib.request.Request(url, data=json.dumps(body, ensure_ascii=False).encode("utf-8"), method="POST")
        request.add_header("Authorization", f"Bearer {token}")
        request.add_header("Content-Type", "application/json; charset=utf-8")
        try:
            with opener.open(request, timeout=timeout) as response:
                return response.status, json.loads(response.read() or b"null")
        except urllib.error.HTTPError as e:
            try:
                return e.code, json.loads(e.read() or b"null")
            except ValueError:
                return e.code, None
        except (OSError, ValueError) as e:
            return 0, {"error": f"{type(e).__name__}: {e}"}
    return push


def load_settings(path: Path) -> dict:
    """worker 的 config.json 里哨兵要的几项（``RELAY_URL`` / ``RELAY_TOKEN`` / ``LIVE_OPS_WORKSPACE`` 环境变量优先）。"""
    raw = json.loads(path.read_text(encoding="utf-8-sig")) if path.exists() else {}
    live = raw.get("live_ops") if isinstance(raw.get("live_ops"), dict) else {}
    token = os.environ.get("RELAY_TOKEN") or str(raw.get("token") or "")
    if not token and raw.get("token_file"):
        token = Path(os.path.expanduser(str(raw["token_file"]))).read_text(encoding="utf-8-sig").strip()
    settings = {"relay_url": os.environ.get("RELAY_URL") or str(raw.get("relay_url") or ""), "token": token,
                "workspace": os.environ.get("LIVE_OPS_WORKSPACE") or os.path.expanduser(str(live.get("workspace") or "")),
                "dy_dir": os.path.expanduser(str(live.get("dy_dir") or ""))}
    missing = [key for key in ("relay_url", "token", "workspace") if not settings[key]]
    if missing:
        raise SystemExit(f"{path} 里缺 {' / '.join(missing)}（workspace 是 live_ops.workspace）")
    return settings


def main(argv: list = None) -> int:
    parser = argparse.ArgumentParser(prog="sentinel.py", description="直播千川投放哨兵")
    parser.add_argument("--config", default=str(Path.home() / ".claude-relay" / "config.json"))
    parser.add_argument("--once", action="store_true", help="只跑一轮就退出")
    args = parser.parse_args(argv)
    settings = load_settings(Path(args.config))
    workspace = Path(settings["workspace"])
    try:
        limits = qc_engine.load_limits(workspace / "limits.json")
    except qc_engine.EngineError as e:
        raise SystemExit(f"{e.message}：{'；'.join(e.extra.get('problems', []))}")
    (workspace / "logs").mkdir(parents=True, exist_ok=True)

    def log(text: str) -> None:
        line = f"{datetime.now(qc_engine.BEIJING).isoformat(timespec='seconds')} {text}"
        print(line, file=sys.stderr, flush=True)
        try:
            with open(workspace / "logs" / "sentinel.log", "a", encoding="utf-8") as f:
                f.write(line + "\n")
        except OSError:
            pass

    sentinel = Sentinel(workspace, limits, subprocess_engine(workspace, settings["dy_dir"]),
                        http_push(push_url(settings["relay_url"]), settings["token"]), log=log)
    oscompat = qc_engine._load_oscompat()
    handle = oscompat.open_lock(workspace / ".locks" / "sentinel.lock")
    try:
        if not oscompat.try_lock(handle):                 # 两个哨兵会把每张卡推两遍
            print("已经有一个哨兵在跑，这个不启动", file=sys.stderr)
            return 0
        log(f"sentinel started; workspace {workspace}; push {push_url(settings['relay_url'])}")
        try:
            if args.once:
                sentinel.tick()
            else:
                sentinel.run()
        except KeyboardInterrupt:
            return 130
        return 0
    finally:
        handle.close()


if __name__ == "__main__":
    sys.exit(main())
