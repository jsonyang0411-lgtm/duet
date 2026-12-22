"""Desktop process ownership. No proposal imports, no execution API, no forced termination."""
from __future__ import annotations

import collections
import http.client
import json
import logging
import logging.handlers
import os
import re
import secrets
import shutil
import sqlite3
import subprocess
import sys
import tempfile
import threading
import time
from contextlib import closing
from pathlib import Path
from urllib.parse import urlsplit

from src.agent import heartbeat_io, watch_instance
from src.prm import oscompat

LAUNCH = "desktop_supervisor"
FIELDS = {"agent_repo_dir", "agent_python", "auto_start_agent", "card_style", "quiet_hours"}
STYLES = ("compact", "clean", "verbose")
QUIET = dict(enabled=True, start="23:00", end="08:00")
FLAGS = getattr(subprocess, "CREATE_NO_WINDOW", 0)
UI_VERSION = "webot-desktop-5"


class Problem(Exception):
    """Only fixed, human-readable messages may be returned to the browser."""


def read(path, limit=4_000_000, strict=False):
    try:
        with path.open("rb") as f:
            data = json.loads(f.read(limit + 1).decode("utf-8-sig"))
        if not isinstance(data, dict) or path.stat().st_size > limit:
            raise ValueError()
        return data
    except FileNotFoundError:
        return {}
    except (ValueError, OSError, RecursionError):
        if strict:
            raise Problem("本机设置无法读取，请检查文件后再试")
        return {}


def repository(path):
    return (path / "src/agent/watch.py").is_file() and (path / "src/agent/watch_instance.py").is_file()


def discover(root, saved):
    choices = (root, root.parent, root / "webot-agent", root.parent / "webot-agent",
               Path.home() / "webot-agent", Path.home() / "Desktop/webot/webot-agent", Path("C:/webot-win-worker"))
    repo = saved.get("agent_repo_dir") or next((str(p) for p in choices if p.is_absolute() and repository(p)), "")
    if not isinstance(repo, str):
        return "", ""
    folder = Path(repo) if repo else root
    exe = "Scripts/python.exe" if os.name == "nt" else "bin/python"
    candidates = (folder.parent / "webot-invite/.venv" / exe, folder / ".venv" / exe)
    py = saved.get("agent_python") or next((str(p) for p in candidates if p.is_file()), None)
    return repo, py or shutil.which("python.exe" if os.name == "nt" else "python3") or ""


def ui_dir(app, repo="", bundled=None):
    candidates = ([Path(repo) / "ui/dist"] if repo else []) + [app / "ui/dist"]
    for folder in candidates:
        try:
            if (folder / "index.html").is_file() and (folder / "desktop.version").read_text("utf-8").strip() == UI_VERSION:
                return folder.resolve()
        except (OSError, ValueError):
            pass
    return (Path(bundled or app) / "ui/dist").resolve()


def validate(values):
    if not isinstance(values, dict) or set(values) - FIELDS:
        raise Problem("只允许修改桌面启动选项、卡片样式和静默时段")
    if type(values.get("auto_start_agent", True)) is not bool or values.get("card_style", "compact") not in STYLES:
        raise Problem("启动选项或卡片样式不正确")
    q = values.get("quiet_hours", QUIET)
    if (not isinstance(q, dict) or set(q) != set(QUIET) or type(q["enabled"]) is not bool
            or q["start"] == q["end"] or not all(re.fullmatch(r"(?:[01]\d|2[0-3]):[0-5]\d", str(q[k])) for k in ("start", "end"))):
        raise Problem("静默时段请填两个不同的时间")
    for key in ("agent_repo_dir", "agent_python"):
        if key not in values:
            continue
        v = values[key]
        if not isinstance(v, str) or not v or v.startswith(("//", "\\\\")) or any(ord(c) < 32 for c in v):
            raise Problem("请指定本机有效路径")
        p = Path(v)
        if not p.is_absolute() or ".." in p.parts:
            raise Problem("请选择本机绝对路径")
        if key == "agent_repo_dir":
            if not repository(p):
                raise Problem("请选择包含助手程序的仓库目录")
        elif not (re.fullmatch(r"python(?:3(?:\.\d+)?)?(?:\.exe)?", p.name, re.I)
                  and p.is_file() and os.access(p, os.X_OK)):
            raise Problem("请选择可运行的本机 Python 解释器")


def gateway(config, repo):
    """No proxy, redirects or remote hosts. Never pass the credential to the UI."""
    url = urlsplit(os.environ.get("RELAY_URL") or config.get("relay_url") or "")
    token = os.environ.get("RELAY_TOKEN") or config.get("token")
    if config.get("token_file") and not os.environ.get("RELAY_TOKEN"):
        token = (repo / Path(config["token_file"]).expanduser()).read_text("utf-8").strip()
    if url.scheme != "http" or url.hostname not in ("127.0.0.1", "localhost") or url.username or url.path.strip("/") or not token:
        raise Problem("请检查助手的本机网关地址和连接凭据")

    def fetch(path):
        conn = http.client.HTTPConnection("127.0.0.1", url.port or 80, timeout=1)
        try:
            conn.request("GET", path, headers={"Authorization": "Bearer " + token})
            response = conn.getresponse()
            if response.status != 200:
                raise Problem("微信网关拒绝连接，请核对连接凭据、端口和网关版本")
            raw = response.read(65537)
            if len(raw) > 65536:
                raise Problem("微信网关返回内容过大")
            data = json.loads(raw)
            if not isinstance(data, dict):
                raise Problem("微信网关返回格式异常")
            return data
        finally:
            conn.close()

    data = fetch("/relay/health?source=1")
    agent = data.get("agent") or {}
    source = agent.get("source_id")
    features = {"chat_peek:1", "agent_send:1", "agent_events:1"}.issubset(data.get("features") or [])
    if (data.get("ok") is not True or not features or not agent.get("admin_ref")
            or agent.get("source_probe") is not True or not isinstance(source, str)
            or not re.fullmatch("[0-9a-f]{32}", source)):
        raise Problem("微信网关缺少来源校验、店主会话或收发能力，请核对网关版本及开关")
    # Only a gateway advertising this read-only protocol may be probed. Never poll.
    try:
        event = fetch("/relay/events?source=1&probe=1&after=-1")
    except (OSError, ValueError, http.client.HTTPException) as exc:
        raise Problem("事件来源探测失败，请检查微信网关") from exc
    if event.get("probe") is not True or "events" in event or event.get("source_id") != source:
        raise Problem("微信网关的事件与健康接口来源不一致或无效")
    return source


def checkpoint(home):
    """Reject stale state before attempting to start either process. Watch still validates the full schema."""
    path = home / "watch.json"
    if path.exists():
        state = read(path, 32_000_000, strict=True)
        cursor, source = state.get("cursor"), state.get("source_id")
        if (type(cursor) is not int or cursor < 0 or not isinstance(source, str)
                or not re.fullmatch("[0-9a-f]{32}", source)):
            raise Problem("收件游标或网关来源无效，请先核对迁移与恢复状态")
        if state.get("recovery", "") != "" or state.get("recent", False) is not False:
            raise Problem("收件状态待核对，请先完成只读补扫和核账")
        return source
    db = home / "agent.db"
    if db.exists():
        try:
            with closing(sqlite3.connect(db.resolve().as_uri() + "?mode=ro", timeout=.25, uri=True)) as conn:
                if (conn.execute("SELECT 1 FROM sqlite_master WHERE type='table' AND name='input_versions'").fetchone()
                        and conn.execute("SELECT 1 FROM input_versions WHERE source='watch' LIMIT 1").fetchone()):
                    raise Problem("已启用的助手缺少收件状态，请先隔离核账")
        except sqlite3.Error as exc:
            raise Problem("无法核实收件记录，请先隔离核账") from exc
    return None


def diagnostic(line):
    # A log line can contain arbitrary model replies, tracebacks and paths.
    # Project onto known events instead of trying to blacklist every possible secret.
    message = re.sub(r"^\d\d:\d\d:\d\d ", "", line.strip())
    if message in {"静默时段：自动接话不发", "收件状态待核对，暂停手动处理", "桌面状态暂不可用，继续监听",
                   "收到本机升级请求，等待当前任务完成后停止", "收到停止的信号：做完手上这一件就停"}:
        return message
    for pattern, label in (
        ("ModuleNotFoundError|ImportError", "缺少运行依赖"),
        ("config.json|SettingsError|配置", "请检查助手配置"),
        ("PermissionError|没有权限", "本机访问权限不足"),
        ("另一个窗口", "其他窗口正在运行"),
        ("网关|机器人那边不通|RelayError|ConnectionError", "微信网关连接异常"),
        ("监听|开始看微信", "正在监听微信"),
        ("收到.*停止|升级请求", "已收到停止请求"),
        ("Error|Exception|出错", "运行步骤异常"),
    ):
        if re.search(pattern, line):
            return label
    return "助手输出已隐藏"


def alive(pid):
    if not 0 < pid < 2**31:
        return False
    if os.name == "nt":
        import ctypes
        kernel = ctypes.WinDLL("kernel32", use_last_error=True)
        kernel.OpenProcess.restype = ctypes.c_void_p
        handle = kernel.OpenProcess(0x100000, False, pid)  # SYNCHRONIZE
        if not handle:
            return ctypes.get_last_error() == 5
        try:
            return kernel.WaitForSingleObject(ctypes.c_void_p(handle), 0) == 258
        finally:
            kernel.CloseHandle(ctypes.c_void_p(handle))
    try:
        os.kill(pid, 0)  # POSIX existence probe, never use on Windows
    except ProcessLookupError:
        return False
    except PermissionError:
        return True
    return True


class Supervisor:
    def __init__(self, root, home, start_gateway, probe=gateway, clock=time.monotonic):
        self.root, self.home = Path(root).resolve(), Path(home).resolve()
        self.agent_home = self.home / "agent"
        self.config_file = self.home / "config.json"
        self.launcher = self.root / "data/launcher.json"
        self.start_gateway, self.probe, self.clock = start_gateway, probe, clock
        self.lock = threading.RLock()
        self.controls = threading.RLock()
        self.closing = threading.Event()
        self.stop_requested = threading.Event()
        self.source = None
        self.child = self.monitor = None
        self.lease_dir = None
        self.lease = self.owner_request = None
        self.granted = self.bound = ""
        self.renew_at = 0.
        self.wanted = self.stopping = self.booting = False
        self.state, self.error = "stopped", ""
        self.link = dict(ok=False, reason="尚未连接", compatible=False)
        self.next_try = self.gateway_at = self.last_probe = float("-inf")
        self.failures = collections.deque()
        self.logs = collections.deque(maxlen=500)
        self.console = collections.deque(maxlen=500)
        self.attempt = 0
        self.saved = read(self.launcher)
        self.repo, self.python = discover(self.root, self.saved)
        self.original_config = self.config_stamp()
        self.seen = collections.deque(maxlen=60)

    def config_stamp(self):
        try:
            st = self.config_file.stat()
            return st.st_mtime_ns, st.st_size
        except OSError:
            return None

    def settings(self):
        with self.lock:
            agent = read(self.config_file).get("agent") or {}
            autonomy = agent.get("autonomy") or {}
            hours = {**QUIET, **(autonomy.get("quiet_hours") or {}), **self.saved.get("quiet_hours", {})}
            return dict(agent_repo_dir=self.repo, agent_python=self.python,
                        auto_start_agent=self.saved.get("auto_start_agent", True),
                        card_style=self.saved.get("card_style", agent.get("card_style", "compact")),
                        quiet_hours={k: hours[k] for k in QUIET})

    def save(self, values):
        validate(values)
        with self.lock:
            if {"agent_repo_dir", "agent_python"} & values.keys() and (self.child or self.wanted or self.busy()):
                raise Problem("请先停止助手，再修改启动路径")
            old = read(self.launcher, strict=True)
            if old != self.saved:
                raise Problem("本机设置已由其他窗口修改，请重新打开桌面端")
            new = {**old, **values}
            self.launcher.parent.mkdir(parents=True, exist_ok=True)
            with tempfile.NamedTemporaryFile(mode="w", encoding="utf-8", dir=self.launcher.parent, delete=False) as f:
                temp = Path(f.name)
                try:
                    json.dump(new, f, ensure_ascii=False, indent=2)
                    f.close()
                    os.replace(temp, self.launcher)
                finally:
                    f.close()
                    temp.unlink(missing_ok=True)
            self.saved = new
            self.repo, self.python = discover(self.root, new)
            return self.settings()

    def busy(self):
        record = self.instance()
        if record and alive(record["pid"]):
            return True
        path = self.agent_home / "watch.lock"
        try:
            with path.open("r+b") as handle:
                return not oscompat.try_lock(handle)
        except FileNotFoundError:
            return False
        except OSError:
            raise Problem("无法核对助手锁，暂不启动")

    def instance(self):
        return watch_instance.current(self, self.repo)

    def note(self, msg):
        self.logs.append(time.strftime("%H:%M:%S") + "  " + msg)

    def output(self, child):
        handler = None
        try:
            handler = logging.handlers.RotatingFileHandler(self.agent_home / "watch-console.log",
                                                          maxBytes=5*1024*1024, backupCount=2, encoding="utf-8")
        except OSError:
            self.note("日志文件暂不可写")
        try:
            with child.stdout as stream:
                for line in iter(lambda: stream.readline(8192), ""):
                    msg = time.strftime("%H:%M:%S") + "  " + diagnostic(line)
                    self.console.append(msg)
                    if handler:
                        handler.emit(logging.LogRecord("watch", 20, "", 0, msg, (), None))
        finally:
            if handler:
                handler.close()

    def check_link(self):
        self.last_probe = self.clock()
        self.unreachable = False
        try:
            prior = checkpoint(self.agent_home)
            source = self.probe(read(self.config_file, strict=True), Path(self.repo))
            if prior and source != prior:
                raise Problem("微信网关来源已变化，请先核对迁移与恢复状态")
            if self.granted and self.source and self.source != source:
                raise Problem("托管期间网关来源已变化")
            self.source = source
            self.link = dict(ok=True, compatible=True, reason="来源校验通过")
        except Problem as e:
            self.link = dict(ok=False, compatible=False, reason=str(e))
        except ConnectionRefusedError:
            self.unreachable = True
            self.link = dict(ok=False, compatible=False, reason="网关未连接，请检查微信登录和本机端口")
        except (ValueError, TypeError, AttributeError, RecursionError, OSError, http.client.HTTPException):
            self.link = dict(ok=False, compatible=False, reason="网关未连接，请检查微信登录和本机端口")
        return self.link["ok"]

    def fail(self, message):
        now = self.clock()
        while self.failures and now - self.failures[0] >= 120:
            self.failures.popleft()
        self.failures.append(now)
        self.error = message
        if len(self.failures) >= 3:
            self.wanted = False
            self.state = "failed"
            self.error += "。两分钟内连续失败三次，已停止重试"
        else:
            delay = (5, 15, 30)[min(self.attempt, 2)]
            self.attempt += 1
            self.next_try = now + delay
            self.state = "backoff"
            self.error += f"，{delay} 秒后重试"
        self.note(self.error)

    def delegation_target(self):
        if (self.lease and self.child and self.state == "running" and not self.stopping
                and not self.stop_requested.is_set() and not self.closing.is_set()
                and self.link["ok"] and self.child.poll() is None):
            record = self.instance()
            if (record and record.get("delegation") == 1 and record.get("launch") == LAUNCH
                    and record["pid"] == self.child.pid):
                return record["id"]
        return ""

    def daily_target(self):
        if self.lease and self.child and self.state == "running" and not self.stopping and self.child.poll() is None:
            record = self.instance()
            if (record and record.get("daily") == 1 and record.get("launch") == LAUNCH
                    and record["pid"] == self.child.pid):
                return record["id"]
        return ""

    def set_daily(self, target, enabled):
        with self.lock:
            if (not target or type(enabled) is not bool or self.closing.is_set() or target != self.daily_target()
                    or self.delegated() or (enabled and (not self.check_link() or not self._healthy_for_grant()
                                                         or target != self.daily_target()))):
                return False
            try:
                if not watch_instance.request_daily(self.lease, target, enabled):
                    return False
            except OSError:
                return False
            self.note("日常自动已开启" if enabled else "日常自动已关闭")
            return True

    def _healthy_for_grant(self):
        from .agent_views import heartbeat
        data = heartbeat(self)
        stamp = data.get("heartbeat_at")
        return (self.child and data.get("pid") == self.child.pid and data.get("state") == "running"
                and data.get("stage") != "degraded" and isinstance(stamp, (int, float))
                and -2 <= time.time() - stamp <= 15)

    def delegated(self):
        return bool(self.granted and watch_instance.read_grant(self.lease, self.bound) == self.granted)

    def _wechat_grant(self):
        """Under the supervisor lock. Consume a single request even on refusal."""
        path = self.owner_request
        if not path or not path.exists():
            return
        try:
            target = self.delegation_target()
            token = watch_instance.read_grant(path, target)
            if (not token or self.granted or self.closing.is_set() or not self.check_link()
                    or not self._healthy_for_grant() or self.delegation_target() != target
                    or watch_instance.read_grant(path, target) != token):
                return
            os.replace(path, self.lease)
            self.bound, self.granted = target, token
            self.renew_at = 0
            self.note("店主已通过微信开启本次运行的全权托管")
        except OSError:
            self.note("微信托管授权未完成，请核对助手状态")
        finally:
            path.unlink(missing_ok=True)

    def withdraw(self):
        if self.granted:
            self._retire(self.bound, self.granted)

    def _retire(self, instance, token):

        def remove_owned():
            # Only this supervisor publishes under self.lock. Recheck ownership
            # on every cleanup attempt, including after a sharing violation.
            try:
                data = json.loads(self.lease.read_bytes())
            except FileNotFoundError:
                return
            except (ValueError, RecursionError):
                return
            if isinstance(data, dict) and (data.get("instance"), data.get("token")) == (instance, token):
                self.lease.unlink(missing_ok=True)

        try:
            # Mark before any cleanup wait. Keep this token denied even if a
            # stale copy is restored, and never remove another token's file.
            try:
                (self.lease.parent / token).touch()
            except OSError:
                remove_owned()
                raise
            try:
                heartbeat_io.retry_busy(remove_owned)
            except OSError as exc:
                self.note(f"托管已撤权，清理受阻 errno={exc.errno}")
        finally:
            if (instance, token) == (self.bound, self.granted):
                self.granted = self.bound = ""
                self.renew_at = 0
                self.note("全权托管已收回")

    def renew(self, *, existing=False):
        """First publication or maintenance under self.lock. Only maintenance can retry."""
        token, instance = self.granted, self.bound
        temp = self.lease.with_suffix(".tmp")
        now = time.monotonic()
        due = not existing or now >= self.renew_at
        until = watch_instance.lease_clock() + watch_instance.LIFETIME
        # Never move either the grant expiry or the retry deadline on contention.
        deadline = now + .2
        previous = None
        attempts, published, stage = 0, False, "identity"

        def validate():
            nonlocal previous, stage
            stage = "identity"
            if ((instance, token) != (self.bound, self.granted) or self.delegation_target() != instance
                    or watch_instance.marker_exists(watch_instance.request_file(self, {"id": instance}))):
                raise ValueError()
            if due or attempts > 1:
                stage = "heartbeat"
                if not self._healthy_for_grant():
                    raise ValueError()
            stage = "read"
            data = watch_instance.checked_lease(self.lease, instance)
            if data["token"] != token:
                raise ValueError()
            if previous is None:
                previous = data["until"]
            if data["until"] != (until if published else previous) or watch_instance.lease_clock() >= previous:
                raise ValueError()
            if attempts > 1 and time.monotonic() > deadline:
                stage = "timeout"
                raise ValueError()

        def attempt():
            nonlocal attempts, stage, published
            attempts += 1
            if existing:
                if attempts > 1:
                    stage = "timeout"
                    if time.monotonic() > deadline:
                        raise ValueError()
                    stage = "source"
                    if not self.link["ok"] or not self.check_link():
                        raise ValueError()
                validate()
            if not due or published:
                return
            stage = "write"
            temp.write_text(json.dumps(dict(instance=instance, token=token, until=until)), encoding="utf-8")
            if existing:
                validate()
            stage = "replace"
            os.replace(temp, self.lease)
            published = True
            if existing:
                validate()

        try:
            if existing:
                heartbeat_io.retry_busy(attempt)
            else:
                attempt()
            if due:
                self.renew_at = now + 2
        except (OSError, ValueError, KeyError, TypeError, RecursionError, OverflowError) as exc:
            if not existing:
                raise
            self.note(f"托管续租中止 {stage} {type(exc).__name__} errno={getattr(exc, 'errno', None)} "
                      f"winerror={getattr(exc, 'winerror', None)} attempts={attempts}")
            self._retire(instance, token)
        finally:
            if due and not published:
                try:
                    heartbeat_io.retry_busy(lambda: temp.unlink(missing_ok=True))
                except OSError as exc:
                    self.note(f"托管临时文件清理受阻 errno={exc.errno}")

    def set_delegation(self, target=""):
        with self.lock:
            if self.owner_request:
                self.owner_request.unlink(missing_ok=True)
            self.withdraw()
            if target:
                if target != self.delegation_target() or not self.check_link() or not self._healthy_for_grant():
                    return False
                self.bound, self.granted = target, secrets.token_hex(16)
                try:
                    self.renew()
                except OSError:
                    self.withdraw()
                    raise
                self.note("店主已开启本次运行的全权托管")
            return True

    def spawn(self):
        env = dict(os.environ, PYTHONUTF8="1", PYTHONUNBUFFERED="1", WEBOT_WATCH_LAUNCH=LAUNCH,
                   CLAUDE_RELAY_HOME=str(self.home))
        self.withdraw()
        self.lease_dir = tempfile.TemporaryDirectory(prefix="webot-owner-")
        self.lease = Path(self.lease_dir.name) / "lease.json"
        env[watch_instance.LEASE] = str(self.lease)
        env[watch_instance.REQUEST] = secrets.token_hex(16)
        self.owner_request = self.lease.with_name(env[watch_instance.REQUEST] + ".request")
        for key in ("WEBOT_CARD_STYLE", "WEBOT_QUIET_HOURS", "PYTHONHOME", "PYTHONPATH"):
            env.pop(key, None)
        if self.saved.get("card_style"):
            env["WEBOT_CARD_STYLE"] = self.saved["card_style"]
        if "quiet_hours" in self.saved:
            env["WEBOT_QUIET_HOURS"] = json.dumps(self.saved["quiet_hours"])
        self.agent_home.mkdir(parents=True, exist_ok=True)
        self.console.clear()
        # Windows 同一虚拟环境的 python.exe 会再起子进程，导致托管 PID 与心跳不符。
        # 直接启动当前解释器的本体，保留虚拟环境，其他指定解释器仍原样启动。
        executable = None
        if (os.name == "nt" and sys.prefix != sys.base_prefix and Path(self.python) == Path(sys.executable)
                and not getattr(sys, "frozen", False) and getattr(sys, "_base_executable", None)):
            executable = sys._base_executable
            env["__PYVENV_LAUNCHER__"] = self.python
        self.child = subprocess.Popen([self.python, "-X", "utf8", "-m", "src.agent.watch"], executable=executable,
                                      cwd=self.repo, creationflags=FLAGS, env=env, stdin=subprocess.DEVNULL,
                                      stdout=subprocess.PIPE, stderr=subprocess.STDOUT, encoding="utf-8", errors="replace")
        self.launched_at = self.clock()
        self.state, self.error = "starting", ""
        self.note("正在启动助手")
        threading.Thread(target=self.output, args=(self.child,), daemon=True).start()

    def tick(self):
        with self.lock:
            now = self.clock()
            if self.child and self.child.poll() is not None:
                self.withdraw()
                self.child = None
                self.stopping = False
                if self.wanted and not self.busy():
                    reason = next((m[10:] for m in reversed(self.console) if "隐藏" not in m), "助手意外退出")
                    self.fail(reason)
            if self.child:
                record = self.instance()
                if self.stopping:
                    self.state = "stopping"
                    self.request_stop(self.child)
                elif record and record["pid"] == self.child.pid and record.get("launch") == LAUNCH:
                    if self.state != "running":
                        self.note("助手已接管监听")
                    self.state = "running"
                    if now - self.launched_at > 120:
                        self.attempt = 0
                if now - self.last_probe >= 5:
                    self.check_link()
                # The worker can complete a revocation and receive a new explicit
                # owner command between ticks. Retire the marked token first.
                if (self.granted and self.owner_request and self.owner_request.exists()
                        and (self.lease.parent / self.granted).exists()):
                    self.withdraw()
                if self.granted:
                    self.renew(existing=True)
                    if not self.granted:
                        # Never use a concurrent request to undo this tick's withdrawal.
                        if self.owner_request:
                            self.owner_request.unlink(missing_ok=True)
                        return
                self._wechat_grant()
                return
            if self.busy():
                self.wanted = False
                self.state, self.error = "external_running", "检测到其他窗口正在运行。关闭旧窗口后可由本窗口托管"
                if now - self.last_probe >= 5:
                    self.check_link()
                return
            if not self.wanted or self.closing.is_set():
                if self.state != "failed":
                    self.state, self.error = "stopped", ""
                if now - self.last_probe >= 10:
                    self.check_link()
                return
            if now < self.next_try:
                return
            try:
                if read(self.launcher, strict=True) != self.saved:
                    raise Problem("桌面设置已变化，请重新打开窗口")
                validate(self.settings())
                if not self.check_link():
                    if not self.unreachable:
                        self.wanted, self.booting = False, False
                        self.state, self.error = "failed", self.link["reason"]
                        self.note(self.error)
                        return
                    if not self.booting:
                        self.start_gateway()
                        self.gateway_at, self.booting = now, True
                        self.note("正在连接微信网关")
                    if now - self.gateway_at < 25:
                        self.state = "connecting"
                        self.next_try = now + 1
                        return
                    self.booting = False
                    self.fail(self.link["reason"])
                    return
                self.booting = False
                if self.busy():
                    return
                self.spawn()
            except (Problem, OSError, ValueError, TypeError, AttributeError) as e:
                self.fail(str(e) if isinstance(e, Problem) else "启动失败，请检查助手路径和本机配置")

    def run(self, auto=False):
        with self.lock:
            if self.monitor is not None:
                return
            self.wanted = auto
            self.monitor = threading.Thread(target=self._loop, daemon=True, name="desktop-watch")
            self.monitor.start()

    def _loop(self):
        while not self.closing.is_set():
            try:
                self.tick()
            except Exception:
                with self.lock:
                    self.wanted = False
                    self.state, self.error = "failed", "无法核对本机运行状态，请检查目录权限"
            self.closing.wait(.5)

    def start(self):
        with self.controls, self.lock:
            if self.stopping or self.closing.is_set():
                raise Problem("助手正在收尾，请稍后再试")
            if self.child or self.wanted:
                return
            if self.busy():
                self.tick()
                return
            self.attempt, self.next_try = 0, 0
            self.failures.clear()
            self.booting = False
            self.wanted = True
            self.state, self.error = "starting", ""
            self.run(auto=True)

    def request_stop(self, child):
        record = self.instance()
        if record and record["pid"] == child.pid and record.get("launch") == LAUNCH:
            watch_instance.request_file(self, record).touch(exist_ok=True)

    def stop(self, timeout=8, closing=False):
        deadline = time.monotonic() + timeout
        if not self.controls.acquire(timeout=timeout):
            return False
        try:
            self.stop_requested.set()  # tick may be holding the lock during a bounded retry
            return self._stop_until(deadline, closing)
        finally:
            self.stop_requested.clear()
            self.controls.release()

    def _stop_until(self, deadline, closing):
        with self.lock:
            self.withdraw()
            self.wanted, self.booting = False, False
            child = self.child
            if not child:
                if self.busy() and not closing:
                    raise Problem("助手由其他窗口启动，请回原窗口停止")
                if closing:
                    self.closing.set()
                self.state, self.error = "stopped", ""
                return True
            self.stopping = True
            self.state = "stopping"
        while time.monotonic() < deadline:
            if child.poll() is not None:
                if not self.busy():
                    with self.lock:
                        self.child, self.stopping = None, False
                        self.state, self.error = "stopped", ""
                        self.note("助手已安全停止")
                        if closing:
                            self.closing.set()
                    return True
            else:
                self.request_stop(child)
            time.sleep(max(0, min(.05, deadline - time.monotonic())))
        self.error = "助手仍在收尾，请稍后再关闭窗口"
        return False

    def status(self):
        with self.lock:
            return dict(state=self.state, message=self.error, gateway=dict(self.link),
                        delegated=self.delegated(), can_delegate=bool(self.delegation_target()),
                        can_daily=bool(self.daily_target()),
                        retry_in=max(0, round(self.next_try-self.clock())) if self.state == "backoff" else 0)
