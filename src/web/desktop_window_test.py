"""Real Windows WebView2, fixture-only HTTP handler. Never enter the normal desktop startup."""
import json
import os
import sys
import threading
import time

from .desktop_selftest import closing_server, isolate, run

PAGES = (("实时运行", "缪缪合作群"), ("确认与跟进", "待确认"),
         ("达人档案", "合作进度"), ("平台体检", "双模型帽子图库"), ("本机设置", "保存本机设置"))


def exercise(evaluate, timeout=12):
    """Only the packaged demo page is eligible for automated navigation."""
    def wait(condition):
        end = time.monotonic() + timeout
        while not evaluate(condition):
            if time.monotonic() >= end:
                raise TimeoutError()
            time.sleep(.1)

    wait("document.querySelector('aside .local')?.innerText.includes('离线演示') === true")
    control = "document.querySelector('aside [aria-label=全权托管]')"
    wait(control + "?.getAttribute('aria-checked') === 'false'")
    evaluate(control + ".click()")
    wait("document.querySelector('dialog[open]')?.innerText.includes('仅模拟开关') === true")
    evaluate("document.querySelector('dialog[open] footer .primary').click()")
    wait(control + ".getAttribute('aria-checked') === 'true'")
    evaluate(control + ".click()")
    wait(control + ".getAttribute('aria-checked') === 'false'")
    for i, (title, text) in enumerate(PAGES):
        evaluate(f"document.querySelectorAll('aside nav button')[{i}].click()")
        wait(f"document.querySelector('main h1')?.innerText === {json.dumps(title)}"
             f" && document.querySelector('main').innerText.includes({json.dumps(text)})"
             " && document.documentElement.scrollWidth <= innerWidth")
    evaluate("document.querySelector('aside nav button').click()")
    wait("document.querySelector('main h1')?.innerText === '实时运行' && "
         "document.querySelector('main').innerText.includes('缪缪合作群') && document.fonts.status === 'loaded'")


def capture(window, path):
    """Capture only this demo WebView, never the user's screen."""
    from Microsoft.Web.WebView2.Core import CoreWebView2CapturePreviewImageFormat
    from System import Action
    from System.IO import MemoryStream

    task = []
    stream = MemoryStream()
    view = window.native.browser.webview

    def begin():
        task.append(view.CoreWebView2.CapturePreviewAsync(CoreWebView2CapturePreviewImageFormat.Png, stream))

    try:
        view.Invoke(Action(begin))
        if not task[0].Wait(8000):
            raise TimeoutError()
        png = bytes(stream.ToArray())
        if not png.startswith(b"\x89PNG") or len(png) < 10000:
            raise ValueError("empty capture")
        with path.open("xb") as output:
            output.write(png)
    finally:
        stream.Dispose()


def run_window(report, factory, *, auto_close):
    def verify(folder, result):
        if sys.platform != "win32" or not result["frozen"]:
            raise RuntimeError("Windows EXE required")
        result["stage"] = "isolation"
        isolate(folder)
        import ctypes
        if ctypes.windll.kernel32.GetConsoleWindow():
            raise RuntimeError("unexpected console")
        # Never reuse a debug port, user profile or environment-supplied browser switches.
        for key in list(os.environ):
            if key.upper().startswith("WEBVIEW2_"):
                del os.environ[key]
        os.environ["WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS"] = "--disable-background-networking --no-proxy-server"
        result["stage"] = "webview"
        import webview
        from tools.desktop_preview import DIST, preview
        from .agent_supervisor import UI_VERSION

        if (DIST / "desktop.version").read_text("utf-8").strip() != UI_VERSION:
            raise ValueError("wrong UI")
        webview.settings["ALLOW_FILE_URLS"] = False
        with closing_server(preview()) as server:
            worker = threading.Thread(target=server.serve_forever, daemon=True)
            worker.start()
            url = f"http://127.0.0.1:{server.server_port}/"
            picker = folder / "WeBot-Demo"
            picker.mkdir()
            result["stage"] = "create"
            window = factory(webview, "WeBot · 离线验收 · 仅模拟数据", url, picker_dir=str(picker))
            passed = threading.Event()

            def check():
                try:
                    result["stage"] = "renderer"
                    if not window.events.loaded.wait(30) or window.gui.renderer != "edgechromium":
                        raise RuntimeError("renderer")
                    result["stage"] = "origin"
                    if window.get_current_url() != url:
                        raise ValueError("origin")
                    result["stage"] = "navigation"
                    exercise(window.evaluate_js)
                    if auto_close:
                        time.sleep(.4)
                        if window.get_current_url() != url:
                            raise ValueError("origin")
                        result["stage"] = "capture"
                        capture(window, report.with_suffix(".png"))
                    result["stage"] = "close"
                    passed.set()
                except Exception as exc:
                    result["window_error"] = type(exc).__name__
                finally:
                    if auto_close or not passed.is_set():
                        window.destroy()

            webview.start(check, gui="edgechromium", private_mode=True, storage_path=str(folder / "view"))
            if not passed.is_set():
                raise RuntimeError("window incomplete")
        worker.join(2)
        if worker.is_alive():
            raise RuntimeError("server still running")
        result.pop("stage")
        result.update(renderer="edgechromium", pages=len(PAGES), ui=UI_VERSION, no_console=True,
                      offline=True, closed=True, automatic=auto_close)

    return run(report, verify)
