"""Coordinated handoff for the stock, already running Windows PRM-only worker.

The old process honours restart-prm *after* finishing a job and its result. Its
batch file immediately tries once more. Hold the very same lock until that
second process has waited out LOCK_WAIT_SEC and returned 0. Never kill either
process, edit the batch file, or claim a task as a health check.
"""
from __future__ import annotations

import hashlib
import os
import time
from datetime import datetime, timedelta, timezone
from urllib.parse import urlsplit

from src.agent.filelock import TryLock
from tools import deploy_audit as audit, deploy_prm_windows as win, deploy_runtime as rt
from tools.deploy_release import fingerprint, local
from tools.deploy_runtime import _require, _safe

# The restart/lock contract is a property of these reviewed sources, not of a filename.
_PINNED = {
    "tools/claude_relay/worker.py": "57162b88a47d6cbdf5527f5a2879255e00cc9148aa7c6b95fe177b9335759fa3",
    "tools/claude_relay/start-prm-worker.cmd": win._SCRIPT_SHA,
    "src/prm/oscompat.py": "5dc16e2d856d2c97b77b4f38e9e0a9820b15873a08f5013c3738d83b8c360e6a",
}
_BJT = timezone(timedelta(hours=8))
_FIELDS = ("pid", "birth", "parent", "parent_birth")


def identity(sample):
    return {k: sample[k] for k in _FIELDS}


def progressed(first, second):
    _require(first and second and identity(first) == identity(second)
             and first["connection"] and second["connection"] and first["connection"] != second["connection"],
             "PRM 恢复后实例变化或未观察到新轮询连接")


def _files(repo):
    for name, expected in _PINNED.items():
        path = local(repo / name)
        _require(path.stat().st_size < 2_000_000 and
                 hashlib.sha256(path.read_bytes().replace(b"\r\n", b"\n")).hexdigest() == expected,
                 "PRM 运行脚本或单实例锁协议版本未经验证")


def _outbox(home):
    box = home / "outbox-prm"
    if os.path.lexists(box):
        _require(not any(local(box).iterdir()), "PRM 仍有待回传或异常文件")


def _actions(site):
    # An application in progress may have a real external effect despite an empty relay.
    with audit._open(local(site["bot_db"])) as db:
        _require(not db.execute("SELECT 1 FROM friend_adds WHERE state='adding' LIMIT 1").fetchone(),
                 "网关正在处理加好友")
        _require(not db.execute("SELECT 1 FROM friend_add_attempts WHERE finished_at IS NULL LIMIT 1").fetchone(),
                 "好友申请尚未收尾")
        _require(not db.execute("SELECT 1 FROM action_packets WHERE status IN ('approved','sending','executing') "
                                "LIMIT 1").fetchone(), "旧业务有待执行或进行中的动作")
        _require(not db.execute("SELECT 1 FROM action_packets WHERE status='pending' AND "
                                "json_extract(meta,'$.auto_at') IS NOT NULL LIMIT 1").fetchone(),
                 "旧待批动作有自动执行时间")


def _quiet_business(site):
    _actions(site)
    with audit._open(local(site["relay_db"])) as db:
        _require(not db.execute("SELECT 1 FROM relay_jobs WHERE kind='prm' AND "
                                "(status NOT IN ('done','failed','cancelled','lost') OR delivered<>1) LIMIT 1").fetchone(),
                 "PRM 有未终结或未交付任务")


def _schedule(home, config, *, entering):
    # An empty long poll can start a child immediately BEFORE seeing the restart
    # request. Keep clear of both clocks. Never cancel a child or defer a report.
    now = time.time()
    day = home / "platform/invite-day.json"
    sync = home / "platform/products-sync.json"
    state = rt._json(local(day)) if os.path.lexists(day) else {}
    rt._notifications(home, config)
    if entering:
        hour = int(config.get("invite_day_hour") or 0)
        for at in (now, now + 600):
            when = datetime.fromtimestamp(at, _BJT)
            if config.get("products_sync_hours"):
                _require(time.localtime(at).tm_hour >= 7, "请避开 PRM 夜间商品同步时段")
            if hour and when.hour >= hour:
                _require(state.get("date") == when.date().isoformat() and state.get("ended") is True
                         and not state.get("tell_pending") and state.get("retry") != "waiting",
                         "本日邀约、重试或日报未完成，请等自然收尾")
    return fingerprint([rt._hash_file(local(p)) if os.path.lexists(p) else None for p in (day, sync)])


def _relay(port, desktop):
    # This endpoint also contains job details. Only use it on a verified running
    # gateway, discard the body and never serialize it into the journal.
    status = rt._http(port, desktop, "/api/relay")
    _require(status.get("ok") is True and status.get("running") is True and status.get("listening") is True
             and isinstance(status.get("worker_kinds"), list), "PRM 网关运行证据不完整")
    age = status.get("mac_last_seen_sec")
    return ("prm" in status["worker_kinds"] and status.get("mac_online") is True
            and type(age) in (float, int) and 0 <= age <= 40)


class Controller:
    @_safe
    def __init__(self, site, manifest, save):
        self.site, self.save = site, save
        self.home, self.repo, self.python = (local(site[k]) for k in ("home", "repo", "prm_python"))
        _require(not any(p.lower().startswith(("tools/claude_relay/", "src/prm/", "tools/creator_invite/"))
                         for p in manifest["changed_files"]), "本次切换涉及 PRM 运行代码，须单独验证交接协议")
        _files(self.repo)
        self.config = rt._json(local(self.home / "config.json"))
        self.port = urlsplit(self.config["relay_url"]).port or 80
        self.lock = TryLock(local(self.home / "worker-prm.lock"))
        self.state = {}
        self.first = None

    def bind(self, state):
        _require(state.get("phase") in ("pausing", "held", "launching", "started", "running")
                 and state.get("original") and state.get("schedule"), "PRM 交接记录缺失")
        self.state = dict(state)

    def _record(self, phase, **fields):
        self.state = dict(self.state, phase=phase, **fields)
        self.save(dict(self.state))

    def _observe(self, procs, desktop):
        return win.observe(procs, self.repo, self.python, self.home, self.port, desktop)

    def _owner(self, sample):
        _require(rt._held(self.lock.path), "PRM 实例未持有单实例锁")
        win.check_owner(self.home, sample["pid"])

    @_safe
    def check(self, procs, desktop):
        """Read-only; return a live exemption only for this proven, dedicated instance."""
        sample = self._observe(procs, desktop)
        phase = self.state.get("phase")
        _outbox(self.home)
        if not sample:
            _require(phase in ("pausing", "held"), "未发现已绑定的独立 PRM 实例，禁止猜测或重复拉起")
            _actions(self.site)
            if self.lock.handle is not None:
                _require(os.path.samestat(os.fstat(self.lock.handle.fileno()), self.lock.path.stat()),
                         "PRM 单实例锁路径变化")
            else:
                _require(not rt._held(self.lock.path), "PRM 仍有未识别的锁占用者")
            _require(_schedule(self.home, self.config, entering=False) == self.state["schedule"],
                     "暂停期间 PRM 调度记录漂移")
            return None
        _require(phase != "held" and self.lock.handle is None and desktop, "PRM 暂停期间发生重拉")
        if phase == "started":
            _require(sample["parent"] == self.state["launcher"], "PRM 启动来源变化")
        elif phase == "launching":
            raise rt._Blocked("PRM 启动回执不明，须先人工核实启动来源")
        else:
            expected = self.state.get("active") or self.first or identity(sample)
            _require(identity(sample) == expected, "PRM 实例、启动时间或父进程变化")
        self._owner(sample)
        _require(sample["connection"] and _relay(self.site["port"], desktop), "PRM 轮询未就绪或网关未见此类任务")
        if not self.first:
            self.first = identity(sample)
        return sample

    @_safe
    def preflight(self):
        _require(self.first, "未核实原 PRM 实例")
        win.launch_flags()
        _quiet_business(self.site)
        _schedule(self.home, self.config, entering=True)
        _outbox(self.home)
        return dict(managed=True, active=True, polling=True)

    def _take_lock(self, old):
        marker = self.home / "restart-prm"
        # Preserve an older empty, regular restart signal if one was present.
        before = local(marker).stat() if os.path.lexists(marker) else None
        if before:
            _require(marker.is_file() and before.st_nlink == 1 and not before.st_size
                     and before.st_mtime < time.time() - 90, "PRM 重启请求已存在或来源不明")
            os.utime(marker, None)
        else:
            marker.touch(exist_ok=False)
        ours = marker.stat()
        try:
            deadline = time.monotonic() + 45
            while not self.lock.acquire():
                _require(time.monotonic() < deadline, "PRM 未自然交锁，请核实原进程和任务，不要强杀")
                time.sleep(.025)
        finally:
            current = local(marker).stat()
            _require(os.path.samestat(ours, current) and current.st_mtime_ns == ours.st_mtime_ns
                     and not current.st_size and current.st_nlink == 1, "PRM 交接标记被其他操作改变")
            if before:
                os.utime(marker, ns=(before.st_atime_ns, before.st_mtime_ns))
            else:
                marker.unlink()
        # A waiter normally spends 60s in wait_for_locks before returning 0.
        waiter = None
        deadline = time.monotonic() + 100
        while time.monotonic() < deadline:
            procs, _ = rt._inventory()
            sample = self._observe(procs, 0)
            if sample:
                _require(sample["parent"] == old["parent"] and sample["parent_birth"] == old["parent_birth"]
                         and not sample["connection"], "PRM 重拉来源不明或仍在接单")
                if identity(sample) != old:
                    _require(sample["birth"] > old["birth"] and (not waiter or identity(sample) == waiter),
                             "PRM 候锁进程变化")
                    waiter = identity(sample)
                    _require(win.wait_exit(sample["pid"], 75) == 0, "PRM 候锁实例异常退出，不能确认启动脚本停止重拉")
            elif waiter:
                _require(procs.get(old["parent"], {}).get("birth") == old["parent_birth"],
                         "PRM 启动脚本提前退出")
                return
            time.sleep(1)
        raise rt._Blocked("未确认 PRM 候锁进程正常结束，禁止继续")

    @_safe
    def pause(self, status):
        desktop = status["identity"]["desktop_pid"] if status else 0
        if not status or not status.get("prm"):
            # A new restore process has no open file descriptors from its predecessor.
            _require(self.state.get("phase") in ("pausing", "held"), "缺少 PRM 暂停依据")
            self._relock(desktop)
            return
        self.preflight()
        _files(self.repo)
        old = identity(status["prm"])
        procs, _ = rt._inventory()
        current = self.check(procs, desktop)
        _require(current and identity(current) == old, "PRM 暂停前实例已变")
        schedule = _schedule(self.home, self.config, entering=True)
        _quiet_business(self.site)
        self._record("pausing", original=old, active=old, launcher=None, schedule=schedule, requested=time.time(),
                     resumed=None)
        self._take_lock(old)
        self._relock(desktop)

    def _relock(self, desktop):
        _require(self.lock.handle is not None or self.lock.acquire(), "PRM 锁被其他实例抢占")
        procs, _ = rt._inventory()
        _require(self.check(procs, desktop) is None, "PRM 尚未完全退出")
        if self.state["phase"] != "held":
            self._record("held", active=None)

    @_safe
    def resume(self, status):
        _require(status["gateway"], "恢复 PRM 前须先核实网关")
        desktop = status["identity"]["desktop_pid"]
        if status.get("prm"):
            # Restore A before the old worker stopped, or after a recorded launch.
            sample = status["prm"]
            _require(self.state.get("phase") in ("pausing", "started", "running"),
                     "PRM 运行状态与暂停记录不符")
            self._record("running", active=identity(sample))
            return
        _require(self.state.get("phase") in ("held", "pausing"), "缺少 PRM 原实例记录")
        self._relock(desktop)
        _files(self.repo)
        _require(_schedule(self.home, self.config, entering=False) == self.state["schedule"],
                 "调度状态发生变化，禁止重放")
        win.launch_flags()
        # Write intent BEFORE releasing the gate. A crash here must never cause a blind second launch.
        self._record("launching")
        self.lock.release()
        try:
            launcher = win.launch(self.repo, self.python, self.home)
        except win.NotCreated as exc:
            # Only a confirmed CreateProcess rejection is retryable in a subsequent confirmed restore.
            self._record("held", active=None)
            raise rt._Blocked(str(exc)) from None
        self._record("started", launcher=launcher)
        deadline = time.monotonic() + 90
        seen = None
        while time.monotonic() < deadline:
            procs, _ = rt._inventory()
            try:
                sample = self._observe(procs, desktop)
            except win.Busy as exc:
                # Never grant a writer exemption here. Only wait on this launcher's exact child.
                sample = dict(exc.worker, connection=0)
            if sample:
                _require(sample["parent"] == launcher and sample["birth"] > self.state["original"]["birth"]
                         and (not seen or identity(sample) == seen), "PRM 非本次启动或发生重拉")
                seen = identity(sample)
                if sample["connection"] and _relay(self.site["port"], desktop) and not self._in_flight():
                    self._owner(sample)
                    _outbox(self.home)
                    self._record("running", active=seen, resumed=time.time())
                    return
            else:
                _require(not seen and launcher in procs, "PRM 启动失败，勿重复启动")
            time.sleep(1)
        raise rt._Blocked("PRM 启动后未见有效网关轮询，禁止重复启动")

    def _in_flight(self):
        with audit._open(local(self.site["relay_db"])) as db:
            return db.execute("SELECT 1 FROM relay_jobs WHERE kind='prm' AND "
                              "(status IN ('pending','running') OR delivered=0) LIMIT 1").fetchone() is not None

    def close(self):
        self.lock.release()
