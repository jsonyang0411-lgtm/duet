"""Post-pull Windows upgrade. No git operations, no installer prompts, no real business calls in the self-test."""
from __future__ import annotations

import contextlib
import json
import subprocess
import sys
import tempfile
import time
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
if __name__ == "__main__":
    sys.path.insert(0, str(ROOT))

from src.agent import settings, watch_instance
from src.agent.filelock import TryLock
from src.agent.wechat import Relay
from tools.agent import upgrade_watch as watch
from tools.agent.upgrade_watch import UpgradeError

DOMAINS = ("docs.qq.com", "item.taobao.com", "detail.tmall.com", "www.xiaohongshu.com", "store.weixin.qq.com")
PYTHON = [sys.executable, "-B", "-X", "utf8"]


_log = None


def report(text):
    line = time.strftime("%Y-%m-%d %H:%M:%S ") + text
    print(line, flush=True)
    if _log is not None:
        with contextlib.suppress(OSError):
            with _log.open("a", encoding="utf-8") as output:
                output.write(line + "\n")


def unique(items):
    obj = {}
    for key, value in items:
        if key in obj:
            raise UpgradeError("配置有重复字段，已停止，未覆盖原件。")
        obj[key] = value
    return obj


def validate(raw):
    """Validate without generating or writing any configuration."""
    try:
        data = json.loads(raw.decode("utf-8-sig"), object_pairs_hook=unique)
        browser = data.get("agent", {}).get("readonly_browser", {})
        hosts = settings.browser_config(browser)["allowed_domains"]
    except (AttributeError, ValueError, settings.SettingsError):
        raise UpgradeError("配置或网页白名单格式异常，请检查 config.json。") from None
    if not set(DOMAINS).issubset(hosts):
        report("部分网页未授权，保留本机原有白名单，相关读取仍受限。")


def unchanged(path, original):
    if path.is_symlink() or path.read_bytes() != original:
        raise UpgradeError("本机配置已变化，停止切换，不覆盖配置。")


def run(args, timeout=90):
    return subprocess.run([*PYTHON, *args], cwd=ROOT, stdin=subprocess.DEVNULL,
                          stdout=subprocess.PIPE, stderr=subprocess.STDOUT, timeout=timeout)


def require(args, error, timeout=90):
    try:
        result = run(args, timeout)
    except subprocess.TimeoutExpired:
        raise UpgradeError(error + "（超时）") from None
    if result.returncode:
        raise UpgradeError(error + f"（退出码 {result.returncode}）")
    return result.stdout.decode("utf-8", "replace")


def verify(path):
    st = settings.load(path)
    for module in ("src.agent", "src.agent.watch"):
        flag = "--preflight" if module == "src.agent.watch" else "--check"
        error = f"{module} {flag} 未通过，请检查本机配置和机器人连接。"
        if module == "src.agent.watch":
            error += "请单独运行此检查核对 P19 网关双接口和旧游标，勿手改收件状态。"
        output = require(["-m", module, "--config", str(path), flag], error + " 请继续使用原目录和原依赖。")
        if module == "src.agent" and any(name not in output for name in ("readonly_browser", "readonly_sandbox")):
            raise UpgradeError("未加载两个 P18 工具，请检查是否拉取完整。")
    return st


def install():
    missing = []
    for module, package in (("playwright.sync_api", "playwright>=1.49"), ("openpyxl", "openpyxl>=3.1")):
        if run(["-I", "-c", f"import {module}"]).returncode:
            missing.append(package)
    if missing:
        report("正在补齐 " + "、".join(missing) + " 及必需依赖，安装期间请保持联网。")
        pip = ["-I", "-m", "pip", "--disable-pip-version-check", "--no-input"]
        error = "请检查助手 Python 是否有 pip、是否可写以及网络连接。"
        require([*pip, "check"], "原环境依赖冲突或缺少 pip。" + error)
        # Constrain installed distributions so an unrelated package cannot be upgraded or downgraded.
        pinned = require([*pip, "list", "--format=freeze"], error)
        with tempfile.TemporaryDirectory() as tmp:
            constraints = Path(tmp) / "installed.txt"
            constraints.write_text(pinned, encoding="utf-8")
            require([*pip, "install", "--only-binary=:all:", "-c", str(constraints), *missing],
                    "依赖安装未完成，保留原有包版本。" + error, 600)
        require([*pip, "check"], "新增依赖检查未通过。")
    require(["-I", "-c", "import openpyxl, playwright.sync_api"], "隔离 Python 无法导入依赖，请核对 WEBOT_PYTHON。")
    if run(["-I", "-c", "from playwright.sync_api import sync_playwright\n"
            "with sync_playwright() as p: p.chromium.launch(chromium_sandbox=True).close()"]).returncode:
        report("正在安装 Playwright 配套 Chromium，可能需几分钟。")
        require(["-I", "-m", "playwright", "install", "chromium"], "Chromium 安装失败，请检查网络和磁盘空间。", 900)


def self_test():
    """Only invented data and an offline Chromium, with no pytest needed on a colleague's PC."""
    from src.agent import readonly
    from src.agent.base import Ctx, ToolError
    from src.agent.tools import all_tools

    require(["-I", "-c", """import base64, runpy
b = runpy.run_path("tools/readonly_browser.py")
r = b["render"]("https://demo.example/sheet/test", ["demo.example"],
    b"<body>price39<script>document.body.innerText='changed'</script></body>", "screenshot", 0)
if "price39" not in r["text"] or not base64.b64decode(r["png"]).startswith(b"\\x89PNG"):
    raise ValueError()
"""], "隔离 Chromium 渲染失败，请检查浏览器安装与系统沙箱。")
    try:
        readonly.worker("browser", dict(action="open_url", url="https://denied.example/sheet/x", offset=0, domains=[]))
    except ToolError as exc:
        if "未获准" not in str(exc):
            raise
    else:
        raise UpgradeError("白名单拦截自检失败。")
    with tempfile.TemporaryDirectory() as tmp:
        root = Path(tmp).resolve()
        st = settings.Settings(root, {}, root / "config.json", {}, 40, 30, 14, root)
        ctx = Ctx(st, "offline", root)
        book, csv = root / "a.xlsx", root / "b.csv"
        require(["-I", "-c", "import openpyxl,sys; w=openpyxl.Workbook(); w.active.append(['color','qty']); "
                 "w.active.append(['blue',21]); w.save(sys.argv[1])", str(book)], "Excel 自检样表生成失败。")
        csv.write_bytes(b"color,qty\nblue,4\n")
        files = []
        for path in (book, csv):
            readonly.remember_table(ctx, path, path.read_bytes())
            files.append({"path": path.name, "columns": ["color", "qty"]})
        result = all_tools(st).call(ctx, "readonly_sandbox", {
            "code": "balance(tables[0],tables[1],'color','qty')", "files": files})
        if result.error or json.loads(result.text) != {"blue": "17"}:
            raise UpgradeError("Excel、CSV 混合对账自检失败。")
    report("离线自检通过。隔离浏览器截图、越权拦截、Excel 和 CSV 对账均正常。")


def busy(st):
    lock = TryLock(st.agent_home / "watch.lock")
    if not lock.acquire():
        return True
    lock.release()
    return False


def poll(st):
    stamp = Relay(st).health().get("agent", {}).get("last_poll_at")
    return float(stamp or 0)


def observe(st, window, launch, previous):
    for _ in range(60):
        if window.poll() is not None:
            break
        if busy(st) and watch_instance.current(st) and poll(st) > previous:
            break
        time.sleep(1)
    else:
        raise UpgradeError("未等到新版助手开始轮询。")
    record = watch_instance.current(st)
    if not record or record.get("launch") != launch or window.poll() is not None:
        raise UpgradeError("无法核实新助手的进程归属。")
    first = poll(st)
    report(f"助手 PID {record['pid']} 已启动，正在观察 60 秒，请保留新窗口。")
    for _ in range(12):
        time.sleep(5)
        if window.poll() is not None or not busy(st):
            raise UpgradeError("助手提前退出或释放了运行锁。")
    if watch_instance.current(st) != record or not poll(st) > first:
        raise UpgradeError("助手进程有变化或轮询时间没有更新。")
    report("常驻验收通过。单实例稳定，机器人轮询已更新。")


def activate(path, original, st, guard):
    unchanged(path, original)
    if busy(st):
        watch.stop(st, lambda: busy(st))
    window = None
    try:
        if busy(st):
            raise UpgradeError("已有其他窗口启动，未继续切换。")
        unchanged(path, original)
        previous = poll(st)
        window, launch = watch.start(guard)
        observe(st, window, launch, previous)
        unchanged(path, original)
    except (Exception, KeyboardInterrupt):
        if window is not None and window.poll() is None:
            watch.stop(st, lambda: busy(st), expected=launch)
        report("未放行。请保存新增记录，核对原目录、网关、数据和独立依赖兼容后再恢复原版。")
        raise


def upgrade(path):
    original = path.read_bytes()
    validate(original)
    verify(path)
    unchanged(path, original)
    install()
    self_test()
    unchanged(path, original)
    st = verify(path)
    with tempfile.TemporaryDirectory(prefix="webot-switch-") as guard:
        activate(path, original, st, guard)


def main():
    global _log
    try:
        if sys.argv[1:] == ["--self-test"]:
            self_test()
            return 0
        if sys.argv[1:] or sys.platform != "win32":
            raise UpgradeError("一键升级仅供 Windows 使用。离线自检可用 --self-test。")
        path = settings.home().resolve() / "config.json"
        if not path.is_file() or path.is_symlink():
            raise UpgradeError("未找到可安全更新的本机 config.json，请先完成助手首次配置。")
        lock = TryLock(path.parent / "agent" / "upgrade.lock")
        if not lock.acquire():
            raise UpgradeError("另一个升级窗口正在运行，请勿重复启动。")
        _log = path.parent / "agent" / "upgrade.log"
        report("开始升级本机微信助手。日志保存在助手数据目录的 agent/upgrade.log。")
        try:
            upgrade(path)
        finally:
            lock.release()
        report("升级完成，保留本机配置与原有访问权限。请保留微信助手窗口。")
        return 0
    except UpgradeError as exc:
        report(str(exc))
    except (Exception, KeyboardInterrupt) as exc:
        report(f"升级中断（{type(exc).__name__}）。请核对配置、助手窗口和轮询状态。")
    return 1


if __name__ == "__main__":
    sys.exit(main())
