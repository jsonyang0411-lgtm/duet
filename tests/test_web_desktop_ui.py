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
        path.write_text(json.dumps(dict(schema_version=1, state="running", pid=manager.child.pid, mode={"autonomy": "daily"},
                                        heartbeat_at=time.time(), gateway={"last_poll_at": time.time()})))
        page.get_by_text("正在监听微信消息").wait_for()
        page.get_by_text("日常自动中", exact=True).wait_for()
        with page.expect_response(lambda r: r.url.endswith("/api/agent/opening")):
            page.get_by_role("button", name="立即体检").click()
        assert (manager.agent_home / "opening.request").exists()
        state = dict(statuses=dict(dy="ok", jst="login_expired", xhs="offline", site="unconfigured"),
                     checked_at=time.time()+1, synced_at=time.time()-1200, stale=False)
        (manager.agent_home / "opening.json").write_text(json.dumps(state))
        page.get_by_role("button", name="立即体检").wait_for()
        bar = page.locator(".opening")
        assert bar.locator(".lights i").count() == 4
        assert all(word in bar.inner_text() for word in ("在线", "请补登", "离线", "未配置", "最近核实"))
        page.get_by_role("button", name="本机设置").click()
        page.get_by_text("店主微信私聊发送「关闭日常自动」").wait_for()
        page.get_by_role("button", name="实时运行").click()
        page.get_by_role("button", name="停止助手").click()
        page.get_by_role("button", name="确认停止").click()
        page.get_by_text("助手已停止", exact=True).first.wait_for()
        assert not page.get_by_text("日常自动中", exact=True).count()
        assert not manager.busy()


def test_five_pages_readonly_picture_and_first_run():
    with browser_on(preview(setup=True)) as page:
        def button(name):
            page.get_by_role("button", name=name, exact=True).first.click()
        button("自动获取")
        button("下一步")
        page.get_by_placeholder("例如 商务号").fill("模拟账号")
        button("下一步")
        button("以后再设置中转")
        page.get_by_text("缪缪合作群").first.wait_for()
        page.get_by_text("异常任务", exact=True).wait_for()
        button("重试中")
        page.get_by_text("读取限流 · 已排队重试", exact=True).wait_for()
        page.locator(".recordWrap button").first.click()
        page.get_by_text("读取聊天与档案 · 读取限流", exact=True).wait_for()
        button("步骤异常")
        page.get_by_text("处理会话 · 查询库存失败").wait_for()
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


def test_delegation_demo_switch_stays_visible_and_resets():
    with browser_on(preview()) as page:
        page.set_viewport_size(dict(width=900, height=600))
        switch = page.get_by_role("switch", name="全权托管")
        page.get_by_text("离线演示", exact=True).wait_for()
        assert switch.get_attribute("aria-checked") == "false"
        switch.click()
        page.get_by_role("button", name="取消", exact=True).click()
        assert switch.get_attribute("aria-checked") == "false"
        switch.click()
        page.get_by_role("button", name="开启全权托管").click()
        for title in ("确认与跟进", "达人档案", "平台体检", "本机设置", "实时运行"):
            page.locator("aside nav").get_by_role("button", name=title).click()
            assert switch.get_attribute("aria-checked") == "true"
            assert switch.evaluate("e=>e.getBoundingClientRect().bottom < innerHeight && e.scrollWidth<=e.clientWidth")
        switch.click()
        assert switch.get_attribute("aria-checked") == "false"
        switch.click()
        page.get_by_role("button", name="开启全权托管").click()
        page.get_by_role("button", name="停止助手").click()
        page.get_by_role("button", name="确认停止").click()
        page.get_by_role("button", name="启动助手").wait_for()
        assert switch.get_attribute("aria-checked") == "false"


def test_live_page_only_grants_through_desktop_bridge(manager, monkeypatch):
    from src import config
    monkeypatch.setattr(config, "is_onboarding_done", lambda: True)
    monkeypatch.setattr(server, "_agent", manager)
    monkeypatch.setattr(server, "UI_DIR", DIST)
    manager.start()
    from test_web_desktop import wait
    wait(lambda: manager.state == "running")
    (manager.agent_home/"live_status.json").write_text(json.dumps(dict(
        schema_version=1, state="running", pid=manager.child.pid, heartbeat_at=time.time())))
    with browser_on(ThreadingHTTPServer(("127.0.0.1", 0), server._UIHandler)) as page:
        page.get_by_text("正在监听微信消息").wait_for()
        switch = page.get_by_role("switch", name="全权托管")
        switch.click()
        page.get_by_text("请在 WeBot 桌面窗口操作全权托管。").wait_for()
        assert not manager.granted
        page.expose_function("simulateNative", lambda enable: manager.set_delegation(
            manager.delegation_target() if enable else ""))
        page.evaluate("window.pywebview = {api:{set_delegation:window.simulateNative}}")
        switch.click()
        page.get_by_text("接管中 · 点击收回").wait_for()
        assert manager.delegated()
        switch.click()
        page.get_by_text("一键开启 · 自主办理").wait_for()
        assert not manager.granted


def test_sidebar_follows_owner_request_without_native_click(manager, monkeypatch):
    from src import config
    from test_web_desktop import wait
    monkeypatch.setattr(config, "is_onboarding_done", lambda: True)
    monkeypatch.setattr(server, "_agent", manager)
    monkeypatch.setattr(server, "UI_DIR", DIST)
    with browser_on(ThreadingHTTPServer(("127.0.0.1", 0), server._UIHandler)) as page:
        manager.start()
        wait(lambda: manager.state == "running")
        (manager.agent_home/"live_status.json").write_text(json.dumps(dict(
            schema_version=1, state="running", pid=manager.child.pid, heartbeat_at=time.time())))
        page.get_by_text("正在监听微信消息").wait_for()
        switch = page.get_by_role("switch", name="全权托管")
        assert switch.get_attribute("aria-checked") == "false"
        (manager.home/"owner-switch").touch()
        page.get_by_text("接管中 · 点击收回").wait_for()
        assert switch.get_attribute("aria-checked") == "true" and manager.delegated()
        (manager.home/"owner-off").touch()
        page.get_by_text("一键开启 · 自主办理").wait_for()
        assert switch.get_attribute("aria-checked") == "false" and not manager.delegated()


def test_creator_search_filters_and_detail_at_minimum_width():
    with browser_on(preview()) as page:
        page.set_viewport_size(dict(width=900, height=600))
        def click(name):
            page.get_by_role("button", name=name, exact=True).click()
        page.get_by_role("button",name="确认与跟进").click()
        click("查看达人档案 夏日衣橱")
        page.locator(".collab").first.wait_for()
        assert page.get_by_label("搜索达人").input_value() == "#121"
        assert page.locator(".identity h2").first.inner_text() == "夏日衣橱"
        click("达人档案")
        page.locator(".collab").first.wait_for()
        assert page.locator(".roster>button").count() == 8
        assert page.evaluate("document.body.scrollWidth<=innerWidth && document.querySelector('aside').scrollHeight<=innerHeight")
        search = page.get_by_label("搜索达人")
        for value in ("青柠老师", "6210", "120", "#120", "青柠穿搭合作群"):
            search.fill(value)
            assert page.locator(".roster>button").count() == 1
        click("档案资料")
        page.get_by_text("小红书号", exact=False).wait_for()
        click("往来记录")
        click("只看寄退样")
        assert page.locator(".pastEvent").count() == 2
        search.fill("未录入测试")
        page.get_by_text("未找到匹配的达人").wait_for()
        assert not page.locator(".dossier").count()
        search.fill("")
        page.get_by_label("达人平台").select_option("抖音")
        assert page.locator(".roster>button").count() == 3
        page.get_by_role("button", name="待跟进 3").click()
        assert page.locator(".roster>button").count() == 2
        page.locator(".roster>button").first.click()
        click("档案资料")
        page.get_by_text("共用聊天").wait_for()
        assert "青柠" not in page.locator(".dossier").inner_text()
        with page.expect_response(lambda r: r.url.endswith("/api/agent/creators/121")) as updated:
            page.get_by_role("button", name="刷新", exact=True).click()
        assert updated.value.ok
        assert page.get_by_role("button", name="档案资料").get_attribute("aria-pressed") == "true"
        page.get_by_text("共用聊天").wait_for()
        click("合作进度")
        page.locator(".collab").first.wait_for()


def test_creator_paging_and_same_name_by_number(monkeypatch):
    from tools import desktop_preview as demo
    monkeypatch.setattr(demo, "PEOPLE", demo.PEOPLE + [("青柠穿搭", "快手", "接洽")] * 3)
    with browser_on(preview()) as page:
        page.get_by_role("button", name="达人档案", exact=True).click()
        page.locator(".collab").first.wait_for()
        assert page.locator(".roster>button").count() == 10
        page.get_by_role("button", name="下一页").click()
        assert page.locator(".roster>button").count() == 1
        page.get_by_text("快手 · D161", exact=True).wait_for()
        page.get_by_label("搜索达人").fill("青柠穿搭")
        assert page.locator(".roster>button").count() == 4
        page.get_by_label("搜索达人").fill("120")
        page.get_by_text("小红书 · D151", exact=True).wait_for()
        assert page.locator(".roster>button").count() == 1
        assert "快手" not in page.locator(".dossier").inner_text()


def test_daily_demo_and_full_are_mutually_exclusive():
    with browser_on(preview()) as page:
        page.get_by_text("离线演示", exact=True).wait_for()
        daily = page.get_by_role("switch", name="日常自动")
        full = page.get_by_role("switch", name="全权托管")
        daily.click()
        page.get_by_text("单达人合作群主动询问时，可报标准 25% 佣金、直播日常价 9 折", exact=False).wait_for()
        page.get_by_text("可自动发新好友开场白和货盘。货盘只发一张对应平台的 TOP30 图，平台不明须确认。").wait_for()
        page.get_by_text("默认仅为归属唯一的无名群自动起名，可在配置中关闭。").wait_for()
        page.get_by_role("button", name="取消", exact=True).click()
        assert daily.get_attribute("aria-checked") == "false"
        daily.click()
        page.get_by_role("button", name="开启日常自动").click()
        page.get_by_role("button", name="本机设置").click()
        page.get_by_text("店主微信私聊发送「关闭日常自动」").wait_for()
        page.get_by_text("货盘按平台只发一张 TOP30 图，平台不明须确认。").wait_for()
        page.get_by_text("默认仅为归属唯一的无名群自动起名，可在配置中关闭。").wait_for()
        assert full.get_attribute("aria-checked") == "false"
        for width, height in [(1280, 850), (1024, 768), (900, 600)]:
            page.set_viewport_size(dict(width=width, height=height))
            assert daily.get_attribute("aria-checked") == "true"
            assert page.evaluate("document.body.scrollWidth<=innerWidth && document.querySelector('aside').scrollHeight<=innerHeight")
            assert daily.evaluate("e=>e.scrollWidth<=e.clientWidth && e.getBoundingClientRect().bottom<innerHeight")
        full.click()
        page.get_by_role("button", name="开启全权托管").click()
        assert daily.is_disabled() and daily.get_attribute("aria-checked") == "false"
        full.click()
        assert daily.get_attribute("aria-checked") == "false"
        daily.click()
        page.get_by_role("button", name="开启日常自动").click()
        page.get_by_role("button", name="实时运行").click()
        page.get_by_role("button", name="停止助手").click()
        page.get_by_role("button", name="确认停止").click()
        page.get_by_role("button", name="启动助手").wait_for()
        assert daily.get_attribute("aria-checked") == "false"


def test_daily_button_needs_native_and_live_confirmation(manager, monkeypatch):
    from src import config
    from test_web_desktop import wait
    monkeypatch.setattr(config, "is_onboarding_done", lambda: True)
    monkeypatch.setattr(server, "_agent", manager)
    monkeypatch.setattr(server, "UI_DIR", DIST)
    manager.start()
    wait(lambda: manager.state == "running")
    changes = []

    def switch(enabled):
        changes.append(enabled)
        return manager.set_daily(manager.daily_target(), enabled)

    (manager.agent_home/"live_status.json").write_text(json.dumps(dict(
        schema_version=1, state="running", pid=manager.child.pid, heartbeat_at=time.time(), mode={"autonomy": "manual"})))
    with browser_on(ThreadingHTTPServer(("127.0.0.1", 0), server._UIHandler)) as page:
        page.get_by_text("正在监听微信消息").wait_for()
        daily = page.get_by_role("switch", name="日常自动")
        daily.click()
        page.get_by_text("请在 WeBot 桌面窗口操作日常自动。").wait_for()
        assert not changes and not manager.granted
        page.expose_function("simulateDaily", switch)
        page.evaluate("window.pywebview={api:{set_daily:window.simulateDaily}}")
        daily.click()
        page.get_by_text("日常自动中", exact=True).wait_for()
        assert daily.get_attribute("aria-checked") == "true" and not manager.granted
        daily.click()
        page.get_by_text("本机工作区", exact=True).wait_for()
        assert changes == [True, False] and daily.get_attribute("aria-checked") == "false"
