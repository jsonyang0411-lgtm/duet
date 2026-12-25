"""
Desktop application entry point.

Uses Edge WebView2 (built into Windows 10/11) for a native window.
Falls back to browser if WebView2 is unavailable.

Usage:
    python desktop.py
    webot.exe  (packaged version)
"""
import os
import sys
import threading
import time
import webbrowser
from pathlib import Path

PROJECT_ROOT = Path(__file__).resolve().parent

if sys.platform == "win32":
    try:
        import ctypes
        ctypes.windll.shcore.SetProcessDpiAwareness(2)
    except Exception:
        try:
            import ctypes
            ctypes.windll.user32.SetProcessDPIAware()
        except Exception:
            pass

if getattr(sys, "frozen", False):
    PROJECT_ROOT = Path(sys.executable).resolve().parent


def _write_crash_log(exc_info: str) -> None:
    """Write crash details to a file for windowed-mode debugging."""
    try:
        crash_dir = PROJECT_ROOT / "data"
        crash_dir.mkdir(parents=True, exist_ok=True)
        crash_path = crash_dir / "crash.log"
        with open(crash_path, "a", encoding="utf-8") as f:
            f.write(f"\n{'='*60}\n")
            f.write(f"Crash at {time.strftime('%Y-%m-%d %H:%M:%S')}\n")
            f.write(exc_info)
            f.write(f"\n{'='*60}\n\n")
    except Exception:
        pass  # last resort — can't even write crash log


def start_bot():
    """Start bot in background thread (signal-safe)."""
    import traceback
    sys.path.insert(0, str(PROJECT_ROOT))

    from src.web.server import (
        start_web_server, update_status,
        register_bot, _bot_exited,
    )
    web_thread = start_web_server()

    try:
        from src.config import load_config
        config = load_config()
        update_status(wechat_backend=config.wechat_backend)
        from src.bot import Bot
        bot = Bot(config)
        # Bot.run() calls _register_backend() during init — no patch needed
        register_bot(thread=threading.current_thread(), backend=None)
        bot.run()
        # Bot exited normally (e.g., no groups found)
        update_status(running=False)
    except SystemExit:
        update_status(running=False)
    except Exception as e:
        update_status(running=False, error=str(e))
        exc_info = traceback.format_exc()
        _write_crash_log(exc_info)
    finally:
        # Always reset bot control state so the user can restart
        # via the web UI (or auto-restart will work next launch)
        _bot_exited()


def desktop_window(webview, title, url, *, picker_dir="", supervisor=None):
    class Picker:
        def set_daily(self, enabled):
            if (supervisor is None or type(enabled) is not bool
                    or (window.get_current_url() or "").rstrip("/") != url.rstrip("/")):
                return False
            with supervisor.lock:
                target = supervisor.daily_target()
                if not target or supervisor.delegated():
                    return False
            if enabled and not window.create_confirmation_dialog(
                    "开启日常自动？", "已有待批卡和开启前已排队的发货通知不会自动发出。\n"
                    "新查到的发货，核实后自动发送。同一轮、同一平台账号、同一聊天的多笔发货合成一条。\n"
                    "可发送简单回复。达人在私聊或单达人合作群主动询问时，可报标准 25% 佣金、直播日常价 9 折、已核实的当期活动及截止日和赠品小配件。\n"
                    "可自动发新好友开场白和货盘。货盘只发一张对应平台的 TOP30 图，平台不明须确认。\n"
                    "默认仅为归属唯一的无名群自动起名，可在配置中关闭。\n"
                    "特批、建单和平台操作仍需确认。重启后失效。"):
                return False
            return supervisor.set_daily(target, enabled)

        def set_delegation(self, enabled):
            # This bridge requires an explicit click in the native dialog.
            # Neither a browser request nor a message to the model can do so.
            if supervisor is None or type(enabled) is not bool:
                return False
            if not enabled:
                return supervisor.set_delegation()
            with supervisor.lock:
                target = supervisor.delegation_target()
            if not target or (window.get_current_url() or "").rstrip("/") != url.rstrip("/"):
                return False
            if not window.create_confirmation_dialog(
                    "开启全权托管？", "本次运行内，助手将自主查证、回复、接案、承诺价格、建单及写入平台，无需逐项确认。"
                    "已执行的操作无法撤回。仅处理监听范围内的新提议，停止或重启后失效。"):
                return False
            return supervisor.set_delegation(target)

        def choose_repository(self):
            result = window.create_file_dialog(webview.FOLDER_DIALOG, directory=picker_dir)
            return result[0] if result else ""

    window = webview.create_window(title=title, url=url, width=1280, height=800,
                                   min_size=(900, 600), js_api=Picker())
    return window


def main():
    try:                                                         # 在黑窗口里点一下不能把机器人的日志（和它自己）挂住
        from src.agent.console import no_quick_edit
        no_quick_edit()
    except Exception:
        pass
    # ── Set CWD to app home directory ──────────────────────────────
    # Regardless of how the app is launched (double-click EXE / CLI /
    # shortcut), fix the current working directory to the application
    # directory so all relative paths (data/, .env, etc.) resolve
    # correctly and data survives across sessions.
    if getattr(sys, "frozen", False):
        os.chdir(str(Path(sys.executable).resolve().parent))
    else:
        os.chdir(str(PROJECT_ROOT))

    # Check if onboarding is needed
    from src.config import is_onboarding_done
    onboarding_needed = not is_onboarding_done()

    # Always start web server (needed for both onboarding and dashboard)
    from src.web.server import start_web_server, start_desktop_agent, close_desktop, _bound, _agent
    web_thread = start_web_server()

    # Never attach to an unrelated process that already owns 7327.

    # Wait for web server to be HTTP-ready (not just TCP socket bound).
    # A raw TCP check only confirms the port is bound, but the HTTP handler
    # may not have entered serve_forever() yet — causing "无法连接服务器"
    # when the webview loads too early.  We poll /api/status instead.
    import urllib.request as _urllib_request
    ready = False
    for i in range(60 if web_thread and _bound.wait(4) else 0):
        try:
            req = _urllib_request.urlopen(
                "http://127.0.0.1:7327/api/status", timeout=2
            )
            req.close()
            ready = True
            break
        except Exception:
            time.sleep(0.25)

    if not ready:
        _write_crash_log("Web server HTTP readiness timeout (60 attempts)")
        try:
            import ctypes
            ctypes.windll.user32.MessageBoxW(
                0,
                "Web 服务器启动超时，请检查端口 7327 是否被占用。\n\n"
                "详情见 data/crash.log",
                "webot — 启动失败",
                0x10,
            )
        except Exception:
            pass
        return

    start_desktop_agent(not onboarding_needed)
    title = "WeBot · 微信助手"

    def closing():
        try:
            return close_desktop()
        except Exception:
            _write_crash_log("助手尚未安全退出，请稍后重试")
            return False

    # Try native WebView2, fall back to browser
    try:
        import webview
        window = desktop_window(webview, title, "http://127.0.0.1:7327", supervisor=_agent)
        window.events.closing += closing
        webview.start(gui="edgechromium")
    except Exception as e:
        logger_available = False
        try:
            from src.web.server import logger
            logger.warning("WebView2 不可用，正在使用浏览器: %s", e)
            logger_available = True
        except Exception:
            pass
        if not logger_available:
            _write_crash_log(f"WebView2 unavailable: {e}\nFalling back to browser.")
        webbrowser.open("http://127.0.0.1:7327")
        try:
            while True:
                time.sleep(1)
        except KeyboardInterrupt:
            while not closing():
                time.sleep(1)


if __name__ == "__main__":
    if len(sys.argv) > 1:
        if len(sys.argv) != 3:
            sys.exit(2)
        mode, report = sys.argv[1], Path(sys.argv[2])
        if mode == "--offline-selftest":
            from src.web.desktop_selftest import run
            sys.exit(run(report))
        if mode in ("--offline-window", "--offline-window-test"):
            from src.web.desktop_window_test import run_window
            sys.exit(run_window(report, desktop_window, auto_close=mode == "--offline-window-test"))
        sys.exit(2)
    main()
