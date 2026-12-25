"""LiveOps v2 全平台只读掉线体检：千川 + 抖店 / 小红书千帆 / 聚水潭 + 直播群 ignore 续期提醒。

- 复用同事 ``src.prm.platforms`` 的只读单行检查（``login_check`` / ``samples_mine_argv``，从不带 ``--execute``），
  探测时短等各平台自己的锁（``platform/cli-<平台>.lock``，``platforms.cli_lock_path``）；哪一把忙就跳过那个平台，不误报掉线也不误报恢复。
- 正常 → 异常立即通知；未恢复每 4 小时提醒一次；北京时间 23:00–08:00 静默，顺延到 08:00 发；恢复立即发一句。
"""

from __future__ import annotations

import contextlib

import json
import os
import time
from datetime import datetime
from pathlib import Path
from typing import Any, Callable, Dict, List, Optional

from src.prm import platforms

from . import settings as live_settings
from . import trace
from .settings import LiveSettings, load_qc_engine

QUIET_START = 23 * 60          # 23:00（含）
QUIET_END = 8 * 60             # 08:00（不含）
REMIND_EVERY_SEC = 4 * 3600.0
EXPIRY_WARN_DAYS = 3.0
LABELS = {"qianchuan": "千川", "dy": "抖店", "xhs": "小红书千帆", "jst": "聚水潭", "live_ignore": "直播群忽略标记"}
VERDICT_WORDS = {"login": "登录失效", "wall": "平台风控/验证码", "wrong_account": "登录账号或店铺不对",
                 "invalid": "命令行参数或版本不符", "error": "读取失败"}


def in_quiet_hours(now: datetime) -> bool:
    minute = now.hour * 60 + now.minute
    return minute >= QUIET_START or minute < QUIET_END


class HealthWatch:
    def __init__(self, settings: LiveSettings, engine: Any, send: Callable[[str, str], Any], *,
                 live_chat_ref: str = "", clock: Callable[[], float] = time.time,
                 sleep: Callable[[float], Any] = time.sleep, lock_wait_sec: float = 3.0,
                 log: Optional[Callable[[str], Any]] = None) -> None:
        self.settings, self.engine, self.send = settings, engine, send
        self.live_chat_ref = live_chat_ref
        self.clock, self._sleep = clock, sleep
        self.lock_wait_sec = lock_wait_sec
        self.log = log or (lambda msg: print(time.strftime("%H:%M:%S ") + "[health] " + msg, flush=True))
        self.qc = load_qc_engine()
        self.state_path = self.settings.workspace / "health_state.json"
        self.stopping = False
        self.state = self._load()

    def _load(self) -> dict:
        try:
            data = json.loads(self.state_path.read_text(encoding="utf-8"))
            if isinstance(data, dict) and isinstance(data.get("sources"), dict):
                return {"sources": data["sources"]}
        except (OSError, ValueError):
            pass
        return {"sources": {}}

    def _save(self) -> None:
        tmp = self.state_path.with_name(self.state_path.name + ".tmp")
        fd = os.open(str(tmp), os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600)
        with os.fdopen(fd, "w", encoding="utf-8") as f:
            json.dump(self.state, f, ensure_ascii=False)
        os.replace(str(tmp), str(self.state_path))
        os.chmod(str(self.state_path), 0o600)

    # ---- 只读探测 ----
    def probe(self) -> Dict[str, Optional[str]]:
        """``{source: None | 异常原因}``；平台命令行锁忙时不含 dy/xhs/jst 键（本轮跳过，不改变原状态）。"""
        found: Dict[str, Optional[str]] = {}
        try:
            with trace.span("background_tool", name="live_doctor") as event:
                report, code = self.engine.doctor()
                event.update(exit_code=code, ok=code == self.qc.EXIT_OK)
            ok = code == self.qc.EXIT_OK and report.get("tab_status") == "on-site" and report.get("account_verified")
            found["qianchuan"] = None if ok else "；".join(report.get("problems") or [f"退出码 {code}"])
        except Exception as e:
            found["qianchuan"] = f"体检异常（{type(e).__name__}）"

        cfg = platforms.config(self.settings.config)
        # 平台锁按平台各一把（platforms.cli_lock_path）：和助手、worker 抢的是同一把；哪一把忙就只跳过那一个平台
        try:
            with contextlib.ExitStack() as held:
                names = [n for n in ("dy", "xhs") if n in cfg["dirs"]]
                for name in names:
                    held.enter_context(platforms.CliLock(platforms.cli_lock_path(self.settings.home, name), wait=self.lock_wait_sec))
                if names:
                    with trace.span("background_tool", name="login_check"):
                        result = platforms.login_check(cfg, sleep=self._sleep)
                    for name in ("dy", "xhs"):
                        if name in result["platforms"]:
                            stop = result["platforms"][name]["stopped"]
                            found[name] = None if stop is None else VERDICT_WORDS.get(stop["verdict"], stop["verdict"])
        except TimeoutError:
            self.log("平台命令行锁忙：本轮跳过抖店/千帆探测，不误报")
        except Exception as e:
            self.log(f"平台探测出错（{type(e).__name__}）：本轮跳过，不误报")
        try:
            if "jst" in cfg["dirs"]:
                with platforms.CliLock(platforms.cli_lock_path(self.settings.home, "jst"), wait=self.lock_wait_sec):
                    with trace.span("background_tool", name="samples_mine"):
                        run = platforms.run_cli(platforms.samples_mine_argv(cfg) + ["--page-size=1"], cfg["dirs"]["jst"],
                                            timeout=60.0, env=platforms.cli_env(cfg), interruptible=True)
                    data = platforms.parse_json(run.stdout)
                    if run.exit_code == 0 and not run.error and not run.stopped and isinstance(data, dict) and isinstance(data.get("rows"), list):
                        found["jst"] = None
                    else:
                        verdict = platforms._EXIT_VERDICT.get(run.exit_code)
                        found["jst"] = VERDICT_WORDS.get(verdict, platforms._exit_problem(run)[:120])
        except TimeoutError:
            self.log("平台命令行锁忙：本轮跳过聚水潭探测，不误报")
        except Exception as e:
            self.log(f"平台探测出错（{type(e).__name__}）：本轮跳过，不误报")

        if self.live_chat_ref:
            days = live_settings.ignore_remaining_days(self.settings, self.live_chat_ref, now=float(self.clock()))
            group = self.settings.chat_name or "直播投放专群"
            if days is None:
                found["live_ignore"] = f"达人助手未忽略「{group}」（或已满 30 天过期）：请发「忽略『{group}』」"
            elif days < EXPIRY_WARN_DAYS:
                found["live_ignore"] = (f"达人助手对「{group}」的忽略还剩 {days:.1f} 天到期，"
                                        f"到期后会抢答：请提前再发一次「忽略『{group}』」续期")
            else:
                found["live_ignore"] = None
        return found

    # ---- 状态迁移与提醒 ----
    def tick(self) -> Dict[str, Optional[str]]:
        ts = float(self.clock())
        now = datetime.fromtimestamp(ts, self.qc.BEIJING)
        quiet = in_quiet_hours(now)
        target = self.settings.health_notify_target
        found = self.probe()
        for source, reason in found.items():
            entry = self.state["sources"].get(source)
            if not isinstance(entry, dict):
                entry = self.state["sources"][source] = {}
            was_down = bool(entry.get("down"))
            last = entry.get("last_notice")
            if not was_down or type(last) not in (int, float) or not 0 <= last <= ts:
                last = entry["last_notice"] = 0.0
            if reason is None:
                if last:
                    if self.send(target, f"✅ {LABELS[source]}已恢复（{entry.get('reason') or '异常'}）。") is False:
                        continue
                self.state["sources"][source] = {"down": False, "reason": "", "since": 0.0, "last_notice": 0.0}
                continue
            if not was_down:
                entry.update(down=True, reason=reason, since=ts, last_notice=0.0)
            elif reason != entry.get("reason"):
                entry["reason"] = reason
            due = not last or ts - last >= REMIND_EVERY_SEC
            if due and not quiet:
                head = f"⚠️ {LABELS[source]}异常" if not last else f"⚠️ {LABELS[source]}还没恢复"
                if self.send(target, f"{head}：{entry['reason']}") is not False:
                    entry["last_notice"] = ts
        self._save()
        return found

    def run(self) -> None:
        minutes = self.settings.health_check_minutes
        if minutes <= 0:
            return
        while not self.stopping:
            try:
                with trace.bind(self.settings.workspace), trace.span("health"):
                    self.tick()
            except Exception as e:
                self.log(f"tick 出错（{type(e).__name__}: {e}）")
            deadline = time.monotonic() + minutes * 60.0
            while not self.stopping and time.monotonic() < deadline:
                self._sleep(min(1.0, max(0.0, deadline - time.monotonic())))
