"""Build ui/ first. Exercise the new pages without a production gateway, model or profile."""
import json
import threading
import time
from contextlib import contextmanager
from http.server import ThreadingHTTPServer

import pytest

from src.web import server
from test_web_desktop import manager
from tools.desktop_preview import DIST, preview

playwright = pytest.importorskip("playwright.sync_api")
pytestmark = pytest.mark.skipif(not (DIST/"desktop.version").is_file(), reason="先在 ui 目录运行 npm run build")


@contextmanager
def browser_on(httpd):
    with httpd, playwright.sync_playwright() as p:
        worker = threading.Thread(target=lambda: httpd.serve_forever(.02), daemon=True)
        worker.start()
        try:
            browser = p.chromium.launch()
            base = f"http://127.0.0.1:{httpd.server_port}"
            page = browser.new_page(viewport=dict(width=1280, height=850), locale="zh-CN",
                                    permissions=["clipboard-write", "clipboard-read"])
            errors = []
            page.on("pageerror", lambda e: errors.append(str(e)))
            page.on("response", lambda r: errors.append(r.status) if r.status >= 400 else None)
            page.route("**/*", lambda r: r.continue_() if r.request.url.startswith(base+"/") else r.abort())
            page.set_default_timeout(6500)
            page.goto(base)
            yield page
            assert not errors, errors
            browser.close()
        finally:
            httpd.shutdown()
            worker.join(2)


def test_real_handler_with_fake_process(manager, monkeypatch):
    from src import config
    monkeypatch.setattr(config, "is_onboarding_done", lambda: True)
    monkeypatch.setattr(server, "_agent", manager)
    monkeypatch.setattr(server, "UI_DIR", DIST)
    with browser_on(ThreadingHTTPServer(("127.0.0.1", 0), server._UIHandler)) as page:
        page.get_by_role("button", name="启动助手").click()
        page.get_by_text("助手心跳超时").wait_for()
        path = manager.agent_home / "live_status.json"
        path.write_text(json.dumps(dict(schema_version=1, state="running", pid=manager.child.pid,
                                        heartbeat_at=time.time(), gateway={"last_poll_at": time.time()})))
        page.get_by_text("正在监听微信消息").wait_for()
        page.get_by_role("button", name="停止助手").click()
        page.get_by_role("button", name="确认停止").click()
        page.get_by_text("助手已停止", exact=True).first.wait_for()
        assert not manager.busy()


def test_four_pages_readonly_picture_and_first_run():
    with browser_on(preview(setup=True)) as page:
        def button(name):
            page.get_by_role("button", name=name, exact=True).first.click()
        button("自动获取")
        button("下一步")
        page.get_by_placeholder("例如 商务号").fill("模拟账号")
        button("下一步")
        button("以后再设置中转")
        page.get_by_text("缪缪合作群").first.wait_for()
        button("偏慢")
        page.wait_for_function('document.querySelectorAll(".recordWrap").length === 1')
        page.locator(".recordWrap button").first.click()
        page.get_by_text("调用时间线").wait_for()
        assert page.locator(".track").count() == 5
        button("全部")
        page.get_by_label("搜索调用记录").fill("5028")
        page.get_by_text("缪缪合作群").first.wait_for()
        page.get_by_role("button", name="确认与跟进").click()
        page.locator(".cardRow").first.click()
        button("复制「执行 5028」")
        assert page.evaluate("navigator.clipboard.readText()") == "执行 5028"
        page.locator(".thumbnail").click()
        button("放大")
        assert page.locator(".photo img").evaluate("img=>img.clientWidth>img.parentNode.clientWidth")
        page.keyboard.press("Escape")
        page.keyboard.press("Escape")
        button("平台体检")
        page.get_by_text("双模型帽子图库").wait_for()
        button("本机设置")
        button("紧凑")
        button("保存本机设置")
        page.get_by_text("已保存", exact=False).wait_for()
        button("检查更新")
        page.get_by_text("当前版本", exact=False).wait_for()
        button("查看排错日志")
        button("脱敏控制台")
        page.get_by_text("未连接网关", exact=False).wait_for()
        page.keyboard.press("Escape")
        button("实时运行")
        page.set_viewport_size(dict(width=900, height=600))
        page.get_by_text("缪缪合作群").first.wait_for()
        assert page.evaluate("document.body.scrollWidth<=innerWidth")


def test_webview_acceptance_navigation_on_fixture_only():
    from src.web.desktop_window_test import exercise
    with browser_on(preview()) as page:
        exercise(page.evaluate)
        assert page.locator("main h1").inner_text() == "实时运行"
