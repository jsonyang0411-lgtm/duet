"""Functional/E2E tests — verify real HTTP + browser behavior.

These tests start the web server, then verify the full stack (React frontend
+ Python backend) works correctly via real HTTP requests and headless Chromium.

Requirements:  pip install playwright && python -m playwright install chromium
"""

import http.client
import json
import os
import socket
import sys
import threading
import time
from pathlib import Path

import pytest

# ── Helpers ────────────────────────────────────────────────────────────────

SERVER_HOST = "127.0.0.1"
SERVER_PORT = None  # discovered at fixture time
BASE_URL = None


def _find_free_port():
    with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as s:
        s.bind(("127.0.0.1", 0))
        return s.getsockname()[1]


def _start_server(port):
    """Start the web server in a daemon thread. Returns when ready."""
    import traceback
    from src.web.server import _run_server

    start_errors = []

    def _run_catching():
        try:
            _run_server(SERVER_HOST, port)
        except Exception:
            start_errors.append(traceback.format_exc())

    t = threading.Thread(target=_run_catching, daemon=True)
    t.start()

    for _ in range(50):
        if start_errors:
            raise RuntimeError(f"Server thread crashed:\n{start_errors[0]}")
        try:
            conn = http.client.HTTPConnection(SERVER_HOST, port, timeout=0.5)
            conn.request("GET", "/api/status")
            resp = conn.getresponse()
            resp.read()
            conn.close()
            return t
        except Exception:
            time.sleep(0.1)
    raise RuntimeError(f"Server did not start within 5 seconds on port {port}")


def _api_get(path):
    """GET request to test server, bypassing system proxy."""
    conn = http.client.HTTPConnection(SERVER_HOST, SERVER_PORT, timeout=5)
    conn.request("GET", path)
    resp = conn.getresponse()
    data = json.loads(resp.read())
    conn.close()
    return resp.status, data


def _api_post(path, body_dict=None, raw_body=None, timeout=5):
    """POST request to test server, bypassing system proxy."""
    conn = http.client.HTTPConnection(SERVER_HOST, SERVER_PORT, timeout=timeout)
    body = raw_body if raw_body is not None else json.dumps(body_dict or {}).encode()
    conn.request("POST", path, body=body, headers={"Content-Type": "application/json"})
    try:
        resp = conn.getresponse()
        data = json.loads(resp.read())
        conn.close()
        return resp.status, data
    except (TimeoutError, ConnectionError, OSError):
        conn.close()
        raise


@pytest.fixture(scope="module")
def server():
    """Module-level fixture: start the web server once for all tests."""
    global SERVER_PORT, BASE_URL

    ui_dist = Path(__file__).resolve().parent.parent / "ui" / "dist" / "index.html"
    if not ui_dist.exists():
        pytest.skip("UI not built. Run: cd ui && npm run build")

    SERVER_PORT = _find_free_port()
    BASE_URL = f"http://{SERVER_HOST}:{SERVER_PORT}"

    project_root = Path(__file__).resolve().parent.parent
    env_path = project_root / ".env"
    env_existed = env_path.exists()
    if not env_existed:
        env_path.write_text(
            "WECHAT_GROUPS=*\n"
            "ONBOARDING_DONE=true\n"  # skip onboarding → dashboard loads directly
        )

    t = _start_server(SERVER_PORT)
    yield
    if not env_existed and env_path.exists():
        env_path.unlink()


# ── API-level functional tests ──────────────────────────────────────────────

class TestDiagnoseApi:
    """Verify /api/onboarding/diagnose returns correct structure."""

    def test_diagnose_returns_200(self, server):
        status, data = _api_get("/api/onboarding/diagnose")
        assert status == 200
        assert data["ok"] is True
        diag = data["diagnostics"]
        for key in ("python", "requirements", "wechat", "env", "db"):
            assert key in diag, f"Missing diagnostics key: {key}"
            assert "ok" in diag[key]
            assert "value" in diag[key]

    def test_diagnose_python_ok(self, server):
        _, data = _api_get("/api/onboarding/diagnose")
        assert data["diagnostics"]["python"]["ok"] is True
        assert "Python 3" in data["diagnostics"]["python"]["value"]


class TestPostAllowlist:
    """Only the gateway's endpoints take a POST: the chat bot's AI sandbox is gone."""

    def test_the_sandbox_is_gone(self, server):
        conn = http.client.HTTPConnection(SERVER_HOST, SERVER_PORT, timeout=5)
        conn.request("POST", "/api/sandbox/test", body=b"{}", headers={"Content-Type": "application/json"})
        resp = conn.getresponse()
        conn.close()
        assert resp.status == 405

    def test_unknown_post_path_returns_405(self, server):
        conn = http.client.HTTPConnection(SERVER_HOST, SERVER_PORT, timeout=5)
        conn.request("POST", "/api/unknown-path", body=b"{}",
                     headers={"Content-Type": "application/json"})
        resp = conn.getresponse()
        conn.close()
        assert resp.status == 405


# ── Playwright browser-level functional tests ───────────────────────────────

try:
    from playwright.sync_api import sync_playwright
    PLAYWRIGHT_AVAILABLE = True
except ImportError:
    PLAYWRIGHT_AVAILABLE = False


@pytest.fixture(scope="module")
def browser():
    if not PLAYWRIGHT_AVAILABLE:
        pytest.skip("Playwright not installed. Run: pip install playwright")
    with sync_playwright() as p:
        browser = p.chromium.launch(headless=True)
        yield browser
        browser.close()


@pytest.fixture
def page(browser, server):
    context = browser.new_context(viewport={"width": 1440, "height": 900})
    page = context.new_page()
    yield page
    # A page that polls /api/prm through a test's route (page.route) may have a request in flight when the test ends:
    # its handler then fails on the closed page, and Playwright raised that in the NEXT test's fixture
    # (「BrowserContext.new_page: Response has been disposed」, 2026-11-14: one error a run, a different test each
    # time, each passing on its own).  The routes are dropped first, the ones in flight ignored (Playwright's advice).
    for routed in (page, context):
        try:
            routed.unroute_all(behavior="ignoreErrors")
        except Exception:                                   # (the page closed itself, an older Playwright: as before)
            pass
    context.close()


class TestPageLoads:
    def test_index_html_loads(self, page):
        page.goto(BASE_URL, timeout=10000)
        assert page.title() is not None


class TestThemeToggle:
    # The 2026-10 redesign (明日方舟风) is light by default with a dark variant.
    def test_default_theme_is_light(self, page):
        page.goto(BASE_URL, timeout=10000)
        page.wait_for_timeout(1000)
        html_classes = page.evaluate("document.documentElement.className")
        assert "dark" not in html_classes, f"Expected no 'dark' class, got: {html_classes}"

    def test_toggle_switches_to_dark_and_is_remembered(self, page):
        page.goto(BASE_URL, timeout=10000)
        page.wait_for_timeout(1000)
        toggle_btn = page.locator('button[title*="切换"]')
        assert toggle_btn.count() > 0
        toggle_btn.first.click()
        page.wait_for_timeout(300)
        assert "dark" in page.evaluate("document.documentElement.className")
        assert page.evaluate("localStorage.getItem('theme')") == "dark"
        page.reload()
        page.wait_for_timeout(1000)
        assert "dark" in page.evaluate("document.documentElement.className")


class TestSidebarNavigation:
    """The company console: the bot as a relay to Claude Code, plus the PRM copilot's two pages."""

    def test_sidebar_has_the_agent_pages_only(self, page):
        page.goto(BASE_URL, timeout=10000)
        page.wait_for_timeout(1000)
        nav = page.locator("nav.rail").inner_text()
        for label in ("运行状态", "中转代理", "待审批", "合作单", "微信连接", "运行日志"):
            assert label in nav
        for gone in ("系统配置", "功能模块", "高级开关", "回复记录", "群友昵称", "群聊待办"):
            assert gone not in nav

    def test_old_links_land_on_the_status_page(self, page):
        page.goto(f"{BASE_URL}/#/modules/sticky", timeout=10000)
        page.wait_for_timeout(1000)
        text = page.inner_text("body")
        assert "最近的中转任务" in text and "STICKY_MENTION_TTL_SEC" not in text


class TestAgentConsolePages:
    @pytest.fixture
    def relay_with_jobs(self):
        """A running relay (not listening) with one finished and one queued job."""
        import time
        from types import SimpleNamespace
        from src.relay.service import ClaudeRelay
        from src.relay.store import RelayStore
        from src.web import server as web_server

        cfg = SimpleNamespace(
            claude_relay="on", claude_relay_token="t" * 32, claude_relay_host="127.0.0.1", claude_relay_port=0,
            claude_relay_prefix="cc", claude_relay_wxids=[], claude_relay_db=":memory:",
            claude_relay_max_chars=1500, admin_wxid="wxid_me",
        )
        relay = ClaudeRelay(cfg, store=RelayStore(":memory:"))
        for text in ("cc 只回复：收到", "cc @webot 跑一下测试"):
            relay.handle({"chat_id": "wxid_me", "sender_id": "wxid_me", "content": text,
                          "is_group": False, "timestamp": time.time()})
        first = relay.next_job(0)
        relay.finish(first["id"], {"ok": True, "text": "收到", "duration_s": 9.5})
        web_server.register_relay(relay)
        yield relay
        web_server.register_relay(None)

    def test_status_page_shows_the_relay(self, page):
        page.goto(BASE_URL, timeout=10000)
        page.wait_for_timeout(1500)
        text = page.inner_text("body")
        for expected in ("运行状态", "中转 ·", "Mac worker", "最近的中转任务"):
            assert expected in text

    def test_relay_page_lists_jobs_and_cancels_a_queued_one(self, page, relay_with_jobs):
        page.goto(f"{BASE_URL}/#/relay", timeout=10000)
        page.wait_for_timeout(1500)
        text = page.inner_text("body")
        for expected in ("中转代理", "现在的状态", "Mac 端怎么接", "relay_url", "#1", "#2", "跑一下测试", "完成", "排队中"):
            assert expected in text
        page.locator("tr", has_text="跑一下测试").locator("button:has-text('取消')").click()
        page.wait_for_timeout(300)
        page.locator("[role=dialog] button:has-text('取消任务')").click()
        page.wait_for_timeout(1500)
        assert relay_with_jobs.store.get(2)["status"] == "cancelled"
        assert "已取消" in page.inner_text("body")

    def test_relay_page_says_how_the_mac_is_reached(self, page, relay_with_jobs, monkeypatch):
        """cross-network.md: the Mac's network on the state card, and what each address is for."""
        from src.relay import link

        monkeypatch.setattr(link, "this_pc_addresses", lambda: [{"ip": "192.168.1.20", "kind": "lan"},
                                                                {"ip": "100.101.102.103", "kind": "tailscale"}])
        relay_with_jobs.note_worker(None, address="100.70.1.2")
        page.goto(f"{BASE_URL}/#/relay", timeout=10000)
        page.wait_for_timeout(1500)
        text = page.inner_text("body")
        for expected in ("在线 · 经 Tailscale\n100.70.1.2", "http://192.168.1.20:8790", "同一个局域网时用",
                         "http://100.101.102.103:8790", "Tailscale，在不在同一个网络都能用，推荐", "100.64.0.0/10"):
            assert expected in text
        assert "两台都装 Tailscale" not in text                              # there is a Tailscale address
        monkeypatch.setattr(link, "this_pc_addresses", lambda: [{"ip": "192.168.1.20", "kind": "lan"}])
        page.locator("button:has-text('刷新')").first.click()
        page.wait_for_timeout(1000)
        assert "两台都装 Tailscale" in page.inner_text("body")

    def test_relay_settings_generate_a_token_and_show_it_once(self, page):
        page.goto(f"{BASE_URL}/#/relay", timeout=10000)
        page.wait_for_timeout(1500)
        text = page.inner_text("body")
        for expected in ("Claude 中转", "打开中转", "只做中转", "CLAUDE_RELAY_ONLY", "CLAUDE_RELAY_TOKEN", "ADMIN_WXID", "CLAUDE_RELAY_PORT"):
            assert expected in text
        page.locator("button:has-text('随机生成')").click()
        page.wait_for_timeout(300)
        text = page.inner_text("body")
        assert "新 token" in text and "项修改未保存" in text
        page.locator("button:has-text('放弃修改')").click()
        page.wait_for_timeout(300)
        assert "新 token" not in page.inner_text("body")

    def test_wechat_page_has_private_chats_and_the_ocr_switch(self, page):
        page.goto(f"{BASE_URL}/#/wechat", timeout=10000)
        page.wait_for_timeout(1500)
        text = page.inner_text("body")
        for expected in ("微信连接", "微信后端", "读取私聊", "读取哪些群", "从不在群里说话", "OCR_FALLBACK",
                         "数据库读不了时用 OCR", "macOS / Windows"):
            assert expected in text
        # a main setting: the bottom save bar
        page.locator(".toggle-row", has_text="读取私聊").locator('button[role="switch"]').click()
        page.wait_for_timeout(300)
        assert "项修改未保存" in page.inner_text("body")
        page.locator("button:has-text('放弃修改')").first.click()
        page.wait_for_timeout(300)
        assert "项修改未保存" not in page.inner_text("body")
        # an advanced switch: its own save bar
        page.locator(".adv-field", has_text="数据库读不了时用 OCR").locator('button[role="switch"]').click()
        page.wait_for_timeout(300)
        assert "项修改未保存" in page.inner_text("body")
        page.locator("button:has-text('放弃修改')").first.click()
        page.wait_for_timeout(300)
        assert "项修改未保存" not in page.inner_text("body")


# ── 合作单 · 进度表 (2026-11-16): a made-up day for GET /api/prm (tests and the screenshots for the operator). Every
# name, wxid, order number and waybill here is made up. ───────────────────────────────────────────────────────────────

HOUR, DAY = 3600, 86400


def _day_party(pid, name, *, now, stage="talk", wrote=None, registered=None, auto=False, mode="copilot", active=True,
               attention="", unanswered=False, shipment=None, sample=None, events=(), source="", **deal):
    """One creator of GET /api/prm, shaped as ``service.snapshot``'s ``party_out`` makes it."""
    from src.prm.store import MODES, SHIPMENT_STATES, STAGES

    registered = now - 3 * DAY if registered is None else registered
    return {
        "id": pid, "wxid": f"wxid_test_day{pid:02d}", "name": name, "note": "", "active": active, "auto": auto,
        "authorized_at": registered, "has_numbers": False, "source": source,
        "deal": {
            "source": source, "links": [], "id": 100 + pid, "stage": stage, "stage_label": STAGES[stage], "mode": mode,
            "mode_label": MODES[mode], "mode_until": now + 2 * HOUR if mode == "human" else None, "slots": {},
            "legend": [], "stage_proposal": "", "stage_proposal_label": "", "attention": attention,
            "last_message_at": wrote, "unanswered": unanswered, "delivered_at": None, "purged_at": None,
            "purge_due_at": None, "shipment": shipment,
            "shipment_status_label": SHIPMENT_STATES.get((shipment or {}).get("status", ""), ""),
            "events": [{"id": pid * 100 + i, "kind": kind, "name": text, "actor": actor, "at": at, "detail": {}}
                       for i, (kind, text, actor, at) in enumerate(events)],
            "three_party": {}, "draft_note": "", "card_items": None, "sample": sample, **deal,
        },
    }


def progress_day(state, now):
    """GET /api/prm on a made-up working day, changed in place: a red platform action, a boss's group waiting for a
    person, drafts, a holding line sent at night, a hand-made sample order, a sample order partly sent, a creator who
    wrote and was never answered; eight creators under way (one sent 1 of 3 packages), eight new friends who never
    wrote and one stopped creator."""
    shipment = lambda carrier, waybill, status, at: {"carrier": carrier, "waybill": waybill, "status": status,
                                                    "updated_at": at}
    sample = lambda order, status, label, **kw: {"order": order, "status": status, "status_label": label,
                                                 "carrier": kw.pop("carrier", ""), "waybill": kw.pop("waybill", ""),
                                                 "made_at": kw.pop("made_at", now - 4 * DAY),
                                                 "sent_at": kw.pop("sent_at", None), "signed_at": kw.pop("signed_at", None),
                                                 **kw}
    late = "聚水潭寄样单 YP2611120000003 拆成了 3 个包裹，先发了 1 个（顺丰速运 SF0000000000731）：等全部发出，系统再给达人发货通知"
    parties = [
        _day_party(1, "小美测试", now=now, stage="address", wrote=now - 25 * 60, attention="第一次合作，收件地址她说下午再发"),
        _day_party(2, "阿花测试", now=now, stage="talk", wrote=now - 50 * 60),
        _day_party(3, "木子测试", now=now, stage="to_ship", wrote=now - 1 * DAY - 3 * HOUR, attention=late,
                   sample=sample("YP2611120000003", "SENT", "已发货", carrier="顺丰速运", waybill="SF0000000000731",
                                 sent_at=now - DAY, packages={"out": 1, "of": 3})),
        _day_party(4, "可可测试", now=now, stage="transit", wrote=now - 2 * DAY, mode="human",
                   shipment=shipment("中通", "7700000000452", "transit", now - 2 * DAY),
                   sample=sample("YP2611110000002", "SENT", "已发货", carrier="中通", waybill="7700000000452",
                                 sent_at=now - 2 * DAY)),
        _day_party(5, "圆圆测试", now=now, stage="published", wrote=now - 1 * DAY - 6 * HOUR,
                   shipment=shipment("顺丰速运", "SF0000000000518", "delivered", now - 6 * DAY),
                   sample=sample("YP2611050000001", "SIGNED", "已签收", carrier="顺丰速运", waybill="SF0000000000518",
                                 sent_at=now - 8 * DAY, signed_at=now - 6 * DAY)),
        _day_party(6, "小雨测试", now=now, stage="delivered", wrote=now - 3 * HOUR,
                   shipment=shipment("顺丰速运", "SF0000000000604", "delivered", now - 1 * DAY),
                   sample=sample("YP2611090000004", "SIGNED", "已签收", carrier="顺丰速运", waybill="SF0000000000604",
                                 sent_at=now - 3 * DAY, signed_at=now - 1 * DAY)),
        _day_party(7, "七七测试", now=now, stage="agreed", wrote=now - 9 * HOUR, source="boss_group"),
        _day_party(8, "安安测试", now=now, stage="talk", wrote=now - 2 * HOUR, unanswered=True, auto=True),
        _day_party(9, "糖糖测试", now=now, stage="to_ship", wrote=now - 1 * DAY),
        _day_party(10, "小青测试", now=now, stage="hold", wrote=now - 8 * DAY),
    ]
    fresh = ["桃子测试", "米粒测试", "栗子测试", "果冻测试", "布丁测试", "小葵测试", "阿紫测试", "星星测试"]
    for n, name in enumerate(fresh):
        parties.append(_day_party(20 + n, name, now=now, registered=now - (n + 1) * 7 * HOUR, auto=True, events=[
            ("auto_register", "自动登记（新好友，她加我们）", "system", now - (n + 1) * 7 * HOUR)]))
    parties.append(_day_party(40, "快递测试", now=now, active=False, wrote=now - 5 * DAY))
    party_of = {p["id"]: p for p in parties}

    def packet(pid, i, kind_label, ago, **kw):
        return {"id": i, "deal_id": 100 + pid, "party_id": pid, "party_name": party_of[pid]["name"], "status": "pending",
                "kind": "other", "kind_label": kind_label, "route": "review", "text": "（测试草稿）", "created_at": now - ago,
                "needs_attention": False, "reason": "", "tool": "message.send", "platform": None, "channel": "wechat",
                "opening": False, "huopan": False, "handcards": None, "signed": False, **kw}

    pending = [
        packet(1, 51, "收件信息复述", 20 * 60),
        packet(1, 52, "寄样单", 18 * 60, tool="jst.sample_order", platform={"label": "聚水潭 · 达人寄样单"}),
        packet(2, 53, "回复", 45 * 60),
    ]
    red = packet(9, 47, "寄样单", 1 * DAY, status="failed", tool="jst.sample_order", decided_at=now - 20 * HOUR,
                 platform={"label": "聚水潭 · 达人寄样单", "execution": {"finished_at": now - 20 * HOUR}},
                 error="寄样单没有核验成功：聚水潭里没找到这张单，请到聚水潭寄样管理看一眼")
    recent = [{"id": 30 + n, "party_id": 20 + n, "party_name": name, "status": "sent", "sent_at": now - (n + 1) * 7 * HOUR + 40 * 60,
               "kind": "greeting", "kind_label": "打招呼", "text": "（测试开场白）"} for n, name in enumerate(fresh[:5])]
    recent += [{"id": 45, "party_id": 4, "party_name": "可可测试", "status": "sent", "sent_at": now - 5 * HOUR,
                "kind": "other", "kind_label": "回复", "text": "（测试）"}]
    state.update(
        enabled=True, running=True, worker_kinds=["prm"], mac_online=True, parties=parties, pending=pending,
        recent=recent, platform_alerts=[red], candidates=[], auto_register=True,
        night_alerts=[{"deal_id": 107, "party_id": 7, "party_name": "七七测试", "packet": 48,
                       "text": "夜间已自动回了过渡的话，要注意：她问能不能给坑位费", "at": now - 11 * HOUR, "auto": False}],
        group_alerts=[],
        hand_samples=[{"order_no": "YP2611140000009", "platform": "DY", "platform_label": "抖音", "nickname": "豆豆测试",
                       "party_name": "", "carrier": "顺丰速运", "waybill": "SF0000000000890", "sent_at": now - 4 * HOUR,
                       "why": "没登记的达人"}],
        boss_groups={"enabled": True, "why_not": "", "warning": "", "boss": ["老板测试"], "boss_call": "老板",
                     "waiting": 0, "linked": 3, "pending": [
                         {"chat": "test_day_group@chatroom", "name": "老板测试&小鹿测试", "found_at": now - 2 * DAY,
                          "why": "", "size": 4, "members": [{"wxid": "wxid_test_deer", "name": "小鹿测试"},
                                                            {"wxid": "wxid_test_deer2", "name": "小鹿测试的助理"}]}]},
        friend_adds=[], buyin_sync_min=0, auto_mode={"on": False, "since": None, "by": ""},
    )
    return state


class TestPrmPages:
    """待审批 and 合作单 against a running PRM service (in memory: nothing is written to data/)."""

    @pytest.fixture
    def prm(self, tmp_path):
        import json as _json
        import time as _time
        from types import SimpleNamespace
        from src.prm.service import SETTLE_SEC, PrmService
        from src.prm.store import PrmStore
        from src.relay.service import ClaudeRelay
        from src.relay.store import RelayStore
        from src.web import server as web_server

        class Clock:
            now = _time.time()

            def __call__(self):
                return self.now

        clock = Clock()
        cfg = SimpleNamespace(
            claude_relay="on", claude_relay_token="t" * 32, claude_relay_host="127.0.0.1", claude_relay_port=0,
            claude_relay_prefix="cc", claude_relay_wxids=[], claude_relay_db=":memory:",
            claude_relay_max_chars=1500, admin_wxid="wxid_admin", prm_copilot="on", prm_db=":memory:",
        )
        sent = []
        # (its files in the test's own folder: GET /api/prm/file serves only what is inside it, review 2026-11-10)
        relay = ClaudeRelay(cfg, store=RelayStore(":memory:"), clock=clock, files_dir=tmp_path / "relay")
        service = PrmService(cfg, relay, store=PrmStore(":memory:"), clock=clock,
                             send=lambda c, t: sent.append((c, t)) or True, send_file=lambda c, p: True)
        service.register("wxid_creator01", "小美", "618 防晒")
        for text, reply in (("收件人小美 13812345678", "确认一下：小美，手机〈手机1〉"), ("在吗", "在的，有什么可以帮你？")):
            service.handle({"chat_id": "wxid_creator01", "sender_id": "wxid_creator01", "content": text,
                            "msg_type": 1, "is_group": False, "timestamp": clock.now})
            clock.now += SETTLE_SEC + 1
            job = relay.next_job(0, ("prm",))
            draft = {"intent": "要样品", "slots": {"收件人": "小美"}, "stage_proposal": "address",
                     "message_kind": "address_confirm", "reply_draft": reply, "attachments_to_send": [],
                     "needs_attention": False, "reason": "收件信息齐了"}
            relay.finish(job["id"], {"ok": True, "text": _json.dumps(draft, ensure_ascii=False)})
            relay.tick()
        web_server.register_prm(service)
        yield SimpleNamespace(service=service, sent=sent, relay=relay, clock=clock)
        web_server.register_prm(None)
        relay.stop()

    # 合作单 (2026-11-16): the 进度表 is the page's top card; 「登记达人」 and 「全部名单」 (the old 「已登记的达人」 table) are
    # closed at first, and so is the 进度表's 「刚加上、还没回的」 (a creator who never wrote is listed there).
    @staticmethod
    def _unfold(page, what):
        """Open 「登记达人」 or 「全部名单」 (its 「展开」)."""
        button = page.locator(f"button[aria-label='展开{what}']")
        button.wait_for()
        button.click()

    @staticmethod
    def _fresh(page):
        """Open the 进度表's 「刚加上、还没回的」 (no change when it is open)."""
        toggle = page.locator(".prm-pg-toggle")
        toggle.wait_for()
        if toggle.get_attribute("aria-expanded") != "true":
            toggle.click()

    def test_review_page_shows_the_draft_and_sends_it(self, page, prm):
        # the first draft was superseded by the second message; one waits
        page.goto(f"{BASE_URL}/#/review", timeout=10000)
        page.wait_for_timeout(1500)
        text = page.inner_text("body")
        for expected in ("待审批", "小美 · 收件信息复述", "在的，有什么可以帮你？", "建议阶段：收集收件信息", "收件人：小美", "已过时"):
            assert expected in text
        assert "13812345678" not in text
        page.locator(".prm-draft button:has-text('改了再发')").click()
        page.locator("textarea[aria-label='修改要发的内容']").fill("在的，小美你好～")
        page.locator(".prm-draft button:has-text('确认发送')").click()
        page.wait_for_timeout(1500)
        packet = prm.service.store.packet(2)
        assert packet["status"] == "approved" and packet["final_text"] == "在的，小美你好～" and packet["edited"]
        assert "发送中" in page.inner_text("body")

    def test_review_page_says_a_draft_goes_out_as_several_messages(self, page, prm):
        """PRM_REPLY_PARTS (2026-10-30): a draft with blank lines says 「会分 N 条发」; while it is edited the line says
        how the text will go; a draft of one paragraph says nothing."""
        import json as _json
        from src.prm.service import SETTLE_SEC

        prm.service._reply_parts = 3                                       # (PRM_REPLY_PARTS=3)
        page.goto(f"{BASE_URL}/#/review", timeout=10000)
        page.wait_for_timeout(1500)
        assert "条发（空一行就是分开发" not in page.inner_text("body")       # 「在的，有什么可以帮你？」: one message
        prm.service.handle({"chat_id": "wxid_creator01", "sender_id": "wxid_creator01", "content": "均价多少呀",
                            "msg_type": 1, "is_group": False, "timestamp": prm.clock.now})
        prm.clock.now += SETTLE_SEC + 1
        job = prm.relay.next_job(0, ("prm",))
        d = {"intent": "问价", "slots": {}, "stage_proposal": "", "message_kind": "faq",
             "reply_draft": "好呀～\n\n贝雷帽 399 元，小礼帽 269 元\n\n你平时主要在抖音还是小红书呀？",
             "attachments_to_send": [], "needs_attention": False, "reason": "kb/products.md"}
        prm.relay.finish(job["id"], {"ok": True, "text": _json.dumps(d, ensure_ascii=False)})
        prm.relay.tick()
        page.reload()
        page.wait_for_timeout(1500)
        card = page.locator(".prm-draft", has_text="贝雷帽 399 元")
        assert "会分 3 条发（空一行就是分开发，最多 3 条）" in card.inner_text()
        card.locator("button:has-text('改了再发')").click()
        card.locator("textarea[aria-label='修改要发的内容']").fill("好呀～贝雷帽 399 元")
        page.wait_for_timeout(300)
        assert "整段一条发（空一行就是分开发，最多 3 条）" in card.inner_text()

    def test_review_page_shows_a_sample_orders_photo_sheet_to_the_operators_only(self, page, prm, tmp_path):
        """PRM_DRAFT_CONTEXT (2026-11-09): a sample order's draft with the Mac's photo sheet (``meta.operator_files``)
        shows it as a picture in its platform block (GET /api/prm/file?…&kind=operator), says it is only for the
        operators, says a sheet whose file is gone was cleaned up; a hat with no picture behind it leaves 「批准并执行」
        off."""
        import struct
        import zlib
        from src.prm import platforms

        def chunk(kind, data):
            return struct.pack(">I", len(data)) + kind + data + struct.pack(">I", zlib.crc32(kind + data) & 0xFFFFFFFF)

        sheet = tmp_path / "relay" / "outfiles" / "job-77" / "对图单-77.png"
        sheet.parent.mkdir(parents=True)
        sheet.write_bytes(b"\x89PNG\r\n\x1a\n" + chunk(b"IHDR", struct.pack(">IIBBBBB", 1, 1, 8, 2, 0, 0, 0))
                          + chunk(b"IDAT", zlib.compress(b"\x00\xff\x00\x00")) + chunk(b"IEND", b""))
        action = platforms.check_action({"action": "jst.sample_order", "shop": "dy", "items": [
            {"item_id": "3000000000000000102", "skus": [{"sku_id": "3100000000000000202", "qty": 1}]}],
            "creator_platform": "dy", "creator_account": "test_daren_01"})
        preview = {"version": 1, "action": action, "verdict": "blocked",
                   "problems": ["A7269901002A-F（均码粉色）这顶没有照片对过，先核对再建"],
                   "facts": [{"label": "对图", "value": "A7269901001A-F 驼色：对的是这次发的 图片-1.jpg（图库里第 1 款、第 1 个"
                                                        "颜色）；√ 图对得上（款第 1，颜色第 1）"}],
                   "steps": [], "run": {}, "previewed_at": prm.clock.now}
        files = [{"name": "对图单-77.png", "path": str(sheet), "why": "寄样单里每一顶和她发的图并排对比；只给运营看，不发给达人"},
                 {"name": "对图单-70.jpg", "path": str(sheet.parent / "gone.jpg"), "why": "上一份"}]
        pid = prm.service.store.add_packet(
            deal_id=1, party_id=1, job_id=None, chat_id="wxid_creator01", kind="money", text="寄样单建好啦",
            attachments=[], intent="寄样", slots={}, stage_proposal="", needs_attention=False, reason="",
            tool="jst.sample_order", platform={"action": action, "preview": preview}, meta={"operator_files": files},
            now=prm.clock.now)
        page.goto(f"{BASE_URL}/#/review", timeout=10000)
        page.wait_for_timeout(1500)
        card = page.locator(".prm-draft", has_text="寄样单建好啦")
        box = card.locator(".prm-platform")
        text = box.inner_text()
        for expected in ("这顶没有照片对过，先核对再建", "√ 图对得上", "只给运营看（不发给达人）：寄样单里每一顶和她发的图并排对比",
                         "对图单-70.jpg（图已经清理掉了）"):
            assert expected in text, expected
        img = box.locator("img")
        assert img.count() == 1 and img.get_attribute("src") == f"/api/prm/file?packet={pid}&kind=operator&n=0"
        page.wait_for_function("() => document.querySelector('.prm-operator-file img').naturalWidth > 0")
        assert img.evaluate("el => el.naturalWidth") == 1                 # the page got the picture and decoded it
        assert card.locator("button:has-text('批准并执行')").is_disabled()
        assert "对图单" not in card.locator(".row .tag").all_inner_texts().__str__()   # no attachment tag for it

    def test_review_page_confirms_a_held_hat_and_takes_it_back(self, page, prm):
        """PRM_DRAFT_CONTEXT 「对过图了」 (2026-11-09): a sample order the Mac held for two hats' photos shows
        「对过图了，用 <编码>」 for each under its platform block; a click keeps the confirmation for her deal and the card
        says 「已确认 <编码>，还有 1 顶扣着：都确认完自动重新预览」 with 「撤销」, which takes it back.  The last held hat
        confirmed (2026-11-10): the bot asks the Mac for the new preview itself, the card shows it under way (「正在重新
        预览」, the buttons off) instead of 「点「重新预览」按确认再核」.  A draft whose preview went by the confirmation
        says so, and once it is taken back 批准并执行 goes off and the card says to preview it again (nothing previews it
        by itself then)."""
        from src.prm import platforms

        code, other = "A7269901001B-F", "A7269901002A-F"
        prm.service._draft_context = True                                   # (PRM_DRAFT_CONTEXT=on)
        store = prm.service.store
        action = platforms.check_action({"action": "jst.sample_order", "shop": "dy", "items": [
            {"item_id": "3000000000000000102", "skus": [{"sku_id": "3100000000000000203", "qty": 1}]}],
            "creator_platform": "dy", "creator_account": "test_daren_01"})
        held = {"version": 1, "action": action, "verdict": "blocked", "steps": [], "run": {}, "facts": [],
                "problems": [f"{c}（均码咖啡）对图没把握（款有把握，颜色没把握）：先核对再建；"
                             "对过图后，在控制台这份草稿上点这顶旁边的「对过图了」" for c in (code, other)],
                "previewed_at": prm.clock.now}
        pid = store.add_packet(
            deal_id=1, party_id=1, job_id=None, chat_id="wxid_creator01", kind="money", text="寄样单建好啦",
            attachments=[], intent="寄样", slots={}, stage_proposal="", needs_attention=False, reason="",
            tool="jst.sample_order", platform={"action": action, "preview": held},
            meta={"draft_context": {"v": 3, "gated": True}, "photo_held": [code, other]}, now=prm.clock.now)
        page.goto(f"{BASE_URL}/#/review", timeout=10000)
        page.wait_for_timeout(1500)
        card = page.locator(".prm-draft", has_text="寄样单建好啦")
        box = card.locator(".prm-photo-held")
        assert "Mac 对图扣着的帽子" in box.inner_text()
        box.locator(f"button:has-text('对过图了，用 {code}')").click()
        page.wait_for_timeout(1000)
        assert [r["code"] for r in store.photo_confirmations(1)] == [code]
        assert f"已确认 {code}，还有 1 顶扣着：都确认完自动重新预览" in box.inner_text()
        assert not store.packet(pid)["platform"].get("previewing")           # (a hat still held: nothing previewed)
        box.locator("button:has-text('撤销')").click()
        page.wait_for_timeout(1000)
        assert store.photo_confirmations(1) == []
        assert box.locator(f"button:has-text('对过图了，用 {code}')").count() == 1
        # both confirmed: the bot previews the order again by itself, and the card shows it
        for c in (code, other):
            box.locator(f"button:has-text('对过图了，用 {c}')").click()
            page.wait_for_timeout(1000)
        assert sorted(r["code"] for r in store.photo_confirmations(1)) == sorted([code, other])
        assert store.packet(pid)["platform"]["previewing"]
        job = prm.relay.next_job(0, ("prm",))
        assert job["meta"]["op"] == "platform_preview" and job["meta"]["packet_id"] == pid
        text = card.inner_text()
        assert f"已确认 {code}，正在重新预览（按确认再核）" in text and f"已确认 {other}，正在重新预览（按确认再核）" in text
        assert "正在重新预览…" in text and "点「重新预览」按确认再核" not in text
        assert card.locator("button:has-text('重新预览')").is_disabled()
        assert card.locator(".prm-photo-held button:has-text('撤销')").first.is_disabled()
        # no worker on the Mac heard from for a while (review 2026-11-10): the card says the new preview waits for it
        prm.clock.now += 300
        page.reload()
        page.wait_for_timeout(1500)
        card = page.locator(".prm-draft", has_text="寄样单建好啦")
        text = card.locator(".prm-photo-held").inner_text()
        assert f"已确认 {code}；Mac 现在不在线，重新预览要等它上线" in text and "正在重新预览（按确认再核）" not in text
        prm.relay.note_worker(None, kinds=("prm",))                         # (it is back)
        page.reload()
        page.wait_for_timeout(1500)
        card = page.locator(".prm-draft", has_text="寄样单建好啦")
        assert f"已确认 {code}，正在重新预览（按确认再核）" in card.locator(".prm-photo-held").inner_text()
        # its preview went by the confirmation (ready): taken back, 批准并执行 goes off
        assert store.unconfirm_photo(1, other)
        ready = {**held, "verdict": "ready", "problems": [], "run": {"steps": ["create"]}}
        assert store.set_platform(pid, {"action": action, "preview": ready}, ("pending",))
        assert store.merge_packet_meta(pid, {"photo_held": [], "photo_confirmed": [code]})
        page.reload()
        page.wait_for_timeout(1500)
        card = page.locator(".prm-draft", has_text="寄样单建好啦")
        assert f"已确认 {code}：这份预览按确认核过" in card.locator(".prm-photo-held").inner_text()
        assert not card.locator("button:has-text('批准并执行')").is_disabled()
        card.locator(".prm-photo-held button:has-text('撤销')").click()
        page.wait_for_timeout(1000)
        text = card.inner_text()
        assert f"撤销了 {code} 的「对过图了」：点「重新预览」再核" in text
        assert card.locator("button:has-text('批准并执行')").is_disabled()
        assert not store.packet(pid)["platform"].get("previewing")           # (an undo previews nothing by itself)
        assert not card.locator("button:has-text('重新预览')").is_disabled()   # (the button, as ever)

    def test_review_page_shows_everything_the_merged_branches_put_on_one_draft(self, page, prm, tmp_path):
        """合并 draft-context (2026-11-10): one waiting draft with every part the merged branches give a card: a group
        linked by hand whose redrafts reached the cap (「重新起草」), told to the admin's WeChat (已发到微信), with 直播手卡
        (「手卡」, each card a picture) and a sample order the Mac held a hat of for its photo (the sheet in the platform
        block, 「对过图了，用 <编码>」): every part shows on the card, the button keeps the confirmation, 批准并执行 stays off."""
        import re
        import struct
        import zlib
        from src.prm import platforms

        def png(path):
            def chunk(kind, data):
                return (struct.pack(">I", len(data)) + kind + data
                        + struct.pack(">I", zlib.crc32(kind + data) & 0xFFFFFFFF))
            path.parent.mkdir(parents=True, exist_ok=True)
            path.write_bytes(b"\x89PNG\r\n\x1a\n" + chunk(b"IHDR", struct.pack(">IIBBBBB", 1, 1, 8, 2, 0, 0, 0))
                             + chunk(b"IDAT", zlib.compress(b"\x00\xff\x00\x00")) + chunk(b"IEND", b""))
            return path

        code = "A7269901001B-F"
        prm.service._draft_context = True                                   # (PRM_DRAFT_CONTEXT=on)
        store = prm.service.store
        sheet = png(tmp_path / "relay" / "outfiles" / "job-78" / "对图单-78-扣着的.png")
        cards = [png(tmp_path / "relay" / "outfiles" / "job-78" / name) for name in ("手卡_01_测试帽.png", "手卡_02_测试帽二.png")]
        action = platforms.check_action({"action": "jst.sample_order", "shop": "dy", "items": [
            {"item_id": "3000000000000000102", "skus": [{"sku_id": "3100000000000000203", "qty": 1}]}],
            "creator_platform": "dy", "creator_account": "test_daren_01"})
        held = {"version": 1, "action": action, "verdict": "blocked", "steps": [], "run": {}, "facts": [],
                "problems": [f"{code}（均码咖啡）对图没把握（款有把握，颜色没把握）：先核对再建；"
                             "对过图后，在控制台这份草稿上点这顶旁边的「对过图了」"], "previewed_at": prm.clock.now}
        pid = store.add_packet(
            deal_id=1, party_id=1, job_id=None, chat_id="test_group_33@chatroom", kind="money",
            text="寄样单和手卡都在这儿啦", intent="寄样", slots={}, stage_proposal="", needs_attention=False, reason="",
            attachments=[{"name": c.name, "path": str(c), "size": c.stat().st_size, "sha256": ""} for c in cards],
            tool="jst.sample_order", platform={"action": action, "preview": held},
            meta={"channel": "group", "group_name": "小美合作对接群", "group_manual": True, "unheard": 2,
                  "handcards": {"ok": True, "count": 2, "note": "做了 2 张手卡", "problems": [], "cuts": [],
                                "promo_until": "", "catalog_at": None, "console": False},
                  "draft_context": {"v": 3, "gated": True}, "photo_held": [code],
                  "operator_files": [{"name": sheet.name, "path": str(sheet), "why": "扣着的那几顶：只给运营看"}]},
            now=prm.clock.now)

        def told(state):
            for p in state["pending"]:
                if p["id"] == pid:
                    p["wechat_at"] = prm.clock.now

        self._serve_prm(page, told)
        page.goto(f"{BASE_URL}/#/review", timeout=10000)
        card = page.locator(".prm-draft", has_text="寄样单和手卡都在这儿啦")
        card.wait_for()
        assert card.locator(".prm-wechat-tag").inner_text() == "已发到微信"
        assert card.locator(".prm-group-tag").inner_text().strip() == "群里 · 小美合作对接群"
        assert card.locator(".tag", has_text=re.compile(r"^手卡$")).count() == 1
        assert "群里别人又说了 2 句，这份草稿没听到" in card.locator(".prm-unheard").inner_text()
        assert card.locator(".prm-unheard button:has-text('重新起草')").count() == 1
        box = card.locator(".prm-platform")
        assert box.locator("img").get_attribute("src") == f"/api/prm/file?packet={pid}&kind=operator&n=0"
        assert "只给运营看（不发给达人）：扣着的那几顶" in box.inner_text()
        pictures = card.locator(".prm-handcards img")
        assert pictures.count() == 2
        assert pictures.nth(1).get_attribute("src") == f"/api/prm/file?packet={pid}&kind=attachment&n=1"
        page.wait_for_function("() => [...document.querySelectorAll('.prm-draft img')].length >= 3 && "
                               "[...document.querySelectorAll('.prm-draft img')].every((i) => i.complete && i.naturalWidth > 0)")
        assert card.locator("button:has-text('批准并执行')").is_disabled()
        card.locator(f".prm-photo-held button:has-text('对过图了，用 {code}')").click()
        page.wait_for_timeout(1000)
        assert [r["code"] for r in store.photo_confirmations(1)] == [code]
        # (its one held hat: the bot previews it again by itself, 2026-11-10)
        assert f"已确认 {code}，正在重新预览（按确认再核）" in card.locator(".prm-photo-held").inner_text()
        assert store.packet(pid)["platform"]["previewing"]
        assert card.locator("button:has-text('批准并执行')").is_disabled()

    @staticmethod
    def _platform_draft(prm) -> dict:
        """She agrees to 20%; the Mac drafts 「专属佣金 20% 设好啦～」 with a 专属佣金 action, previewed: the draft waits."""
        import json as _json
        from src.prm import platforms
        from src.prm.service import SETTLE_SEC

        action = platforms.check_action({"action": "dy.designated_commission", "item_id": "3000000000000000101",
                                         "creator_platform_id": "5100000000000002", "commission_rate": 20})
        preview = {"version": 1, "action": action, "verdict": "ready", "problems": [],
                   "facts": [{"label": "将写入", "value": "fixed commission 20%; ends never"}],
                   "steps": [{"name": "designated", "label": "百应 · 建指定达人佣金策略", "execute": False,
                              "command": "node bin/dy.mjs buyin promotion-strategy-create-designated --to=20",
                              "exit_code": 0, "seconds": 2.1, "verdict": "ready", "outcome": "", "problems": [],
                              "facts": [], "raw": '{"overall": "PREVIEW_ONLY"}'}],
                   "run": {"steps": ["designated"]}, "catalog": {"synced_at": 1.0, "title": "测试主品"},
                   "previewed_at": prm.clock.now}
        prm.service.handle({"chat_id": "wxid_creator01", "sender_id": "wxid_creator01", "content": "好的就按 20%",
                            "msg_type": 1, "is_group": False, "timestamp": prm.clock.now})
        prm.clock.now += SETTLE_SEC + 1
        job = prm.relay.next_job(0, ("prm",))
        d = {"intent": "谈妥专属佣金", "slots": {"佣金": "20%"}, "stage_proposal": "agreed", "message_kind": "money",
             "reply_draft": "专属佣金 20% 设好啦～", "attachments_to_send": [], "needs_attention": False,
             "reason": "kb/合作政策.md", "platform": preview}
        prm.relay.finish(job["id"], {"ok": True, "text": _json.dumps(d, ensure_ascii=False)})
        prm.relay.tick()
        return prm.service.store.packet_for_job(job["id"])

    def test_review_page_runs_a_platform_action_once_and_shows_it_red_when_unverified(self, page, prm):
        import json as _json

        packet = self._platform_draft(prm)
        page.goto(f"{BASE_URL}/#/review", timeout=10000)
        page.wait_for_timeout(1500)
        card = page.locator(".prm-draft", has_text="平台动作")
        text = card.inner_text()
        for expected in ("平台动作：抖音百应 · 指定达人专属佣金", "预览通过，可以批准执行", "佣金率（%）", "20%", "测试主品",
                         "fixed commission 20%", "平台上核验成功以后才发给达人"):
            assert expected in text
        assert card.locator("button:has-text('发送')").count() == 0
        card.locator("button:has-text('看预览明细')").click()
        assert "promotion-strategy-create-designated" in card.inner_text()
        card.locator("button:has-text('批准并执行')").click()
        page.wait_for_timeout(300)
        dialog = page.locator("[role=dialog]")
        assert "只执行一次，不会自动重试" in dialog.inner_text()
        dialog.locator("button:has-text('执行')").click()
        page.wait_for_timeout(1500)
        assert prm.service.store.packet(packet["id"])["status"] == "executing"
        assert "平台执行中" in page.inner_text("body")
        # the Mac: the write went out, the read-back did not prove it -> red, nothing sent
        mac_job = prm.relay.next_job(0, ("prm",))
        assert mac_job["meta"]["op"] == "platform_execute"
        rec = {"version": 1, "op": "platform_execute", "outcome": "ACCEPTED_UNVERIFIED", "key": mac_job["meta"]["key"],
               "problems": ["读回没证实"], "facts": [], "steps": [], "created": {}, "finished_at": prm.clock.now}
        prm.relay.finish(mac_job["id"], {"ok": True, "text": _json.dumps(rec, ensure_ascii=False)})
        prm.relay.tick()
        page.wait_for_timeout(5000)                               # the page polls every 4 s
        alerts = page.locator(".prm-alerts").inner_text()
        assert "要人工处理" in alerts and "ACCEPTED_UNVERIFIED" in alerts and "没有发微信" in alerts
        page.locator(".prm-alerts button:has-text('我已处理')").click()
        page.wait_for_timeout(1500)
        assert page.locator(".prm-alerts").count() == 0
        assert prm.sent == []

    def test_review_page_shows_a_channel_links_agreement_sku_by_sku(self, page, prm, tmp_path, monkeypatch):
        """专属链接 the shop's way (2026-11-09): the card shows what the Mac worked out: the prefix with its count, each
        SKU's daily price → channel price, its stock and what the main product can spare, a colour without stock, the
        CLI's own warnings, and in the detail both commands (the read and the preview with the agreement)."""
        import json as _json
        from platform_fakes import (DY_ITEM2, DY_SKU2, DY_SKU2B, FakeNode, catalog, dy_agreed_preview, dy_bound_list,
                                    dy_read_preview, rule)
        from src.prm import platforms
        from src.prm.service import SETTLE_SEC

        node = FakeNode(tmp_path / "mac", monkeypatch)
        node.rules([
            rule(["channel-goods-list"], dy_bound_list(item=DY_ITEM2)),
            rule(["channel-goods-create"], dy_read_preview([(DY_SKU2, "均码黑色", "315.00", 500),
                                                            (DY_SKU2B, "均码咖啡", "290.00", 0)], item=DY_ITEM2),
                 execute=False, agreement=False),
            rule(["channel-goods-create"], dy_agreed_preview([(DY_SKU2, "均码黑色", "315.00", "283.00", 100, 500),
                                                              (DY_SKU2B, "均码咖啡", "290.00", "261.00", 0, 0)],
                                                             item=DY_ITEM2), execute=False, agreement=True)])
        preview = platforms.preview({"action": "dy.channel_goods", "item_id": DY_ITEM2,
                                     "creator_platform_id": "5100000000000002", "title_prefix": "小美专属"},
                                    platforms.config(node.settings()), catalog=catalog())
        assert preview["verdict"] == "ready", preview
        prm.service.handle({"chat_id": "wxid_creator01", "sender_id": "wxid_creator01", "content": "要链接，前缀：小美专属",
                            "msg_type": 1, "is_group": False, "timestamp": prm.clock.now})
        prm.clock.now += SETTLE_SEC + 1
        job = prm.relay.next_job(0, ("prm",))
        d = {"intent": "要专属链接", "slots": {}, "stage_proposal": "", "message_kind": "money",
             "reply_draft": "您的专属链接：{链接}", "attachments_to_send": [], "needs_attention": False,
             "reason": "kb/合作政策.md", "platform": preview}
        prm.relay.finish(job["id"], {"ok": True, "text": _json.dumps(d, ensure_ascii=False)})
        prm.relay.tick()
        page.goto(f"{BASE_URL}/#/review", timeout=10000)
        page.wait_for_timeout(1500)
        card = page.locator(".prm-draft", has_text="平台动作")
        text = card.inner_text()
        for expected in ("平台动作：抖店 · 达人专属链接（渠道品）并绑定达人", "预览通过，可以批准执行",
                         "标题前缀：【小美专属】（10/12 个字符，汉字算 2 个）", "渠道类型：专属达人带货：只绑这一位达人，库存不共享",
                         f"SKU {DY_SKU2} 均码黑色：日常价 315.00 元 → 渠道价 283.00 元；库存 100 件（主商品可分 500 件）",
                         f"SKU {DY_SKU2B} 均码咖啡：日常价 290.00 元 → 渠道价 261.00 元；库存 0 件（主商品可分 0 件）",
                         "提醒：", "主商品这个颜色没有可分的库存", "有效期：长期有效", "仅支持预览查看",
                         "每个颜色的库存（件）", "每个 SKU 日常价的 9 折，取整到元"):
            assert expected in text, expected
        card.locator("button:has-text('看预览明细')").click()
        detail = card.inner_text()
        assert "抖店 · 查她是不是已经绑在这个商品的渠道品上" in detail and "她还没绑在这个商品的渠道品上" in detail
        assert "抖店 · 读主商品的 SKU、日常价和可分库存" in detail and "--sale-channel=kol" in detail
        assert "抖店 · 按约定建渠道品" in detail and "--agreement=" in detail

    def test_review_page_keeps_an_edited_reply_whose_execution_could_not_be_queued(self, page, prm):
        """改了再执行 whose job the relay certainly did not queue (the draft waits again: 微信里审批草稿, third verification):
        the edited words are kept for the next try in the edit box; the card still shows, and 批准并执行 still runs, the
        draft as drafted."""
        from unittest.mock import patch

        edited = "专属佣金 20% 已经设好，明天 0 点生效～"
        packet = self._platform_draft(prm)
        page.goto(f"{BASE_URL}/#/review", timeout=10000)
        card = page.locator(".prm-draft", has_text="平台动作")
        card.wait_for()
        assert card.locator(".prm-kept-edit").count() == 0
        card.locator("button:has-text('改了再执行')").click()
        card.locator("textarea[aria-label='修改要发的内容']").fill(edited)
        with patch.object(prm.relay, "submit", side_effect=RuntimeError("队列坏了")):
            card.locator("button:has-text('确认并执行')").click()
            page.locator("[role=dialog] button:has-text('执行')").click()
            page.get_by_text("没能排进 Mac 的任务队列").first.wait_for()
        assert prm.service.store.packet(packet["id"])["final_text"] == edited
        page.reload()
        card = page.locator(".prm-draft", has_text="平台动作")
        card.locator(".prm-kept-edit").wait_for()
        assert "专属佣金 20% 设好啦～" in card.locator(".prm-text").inner_text()
        card.locator("button:has-text('改了再执行')").click()
        assert card.locator("textarea[aria-label='修改要发的内容']").input_value() == edited
        assert card.locator(".prm-kept-edit").count() == 0

    def test_review_page_refuses_a_decision_for_what_the_card_showed_once_the_draft_changed(self, page, prm):
        """2026-12-01 (review of b737566 #1: a 「做事」 order prepared again keeps its number, so a card opened before ran
        an order it never showed): every decision on a draft's content sends back the ``version`` the card showed when
        its box opened; the draft previewed again meanwhile: refused in one line (「这份草稿的内容刚换过…」), the edit
        box and the dialog close, the draft still waits, and the card of now runs it."""
        packet = self._platform_draft(prm)
        page.goto(f"{BASE_URL}/#/review", timeout=10000)
        card = page.locator(".prm-draft", has_text="平台动作")
        card.wait_for()
        card.locator("button:has-text('改了再执行')").click()
        card.locator("textarea[aria-label='修改要发的内容']").fill("专属佣金 20% 设好啦，明天生效～")
        # (meanwhile its content changes on the same number: a new preview's answer)
        assert prm.service.store.edit_platform(packet["id"], lambda d: {**d, "previews": 1, "preview": {
            **d["preview"], "previewed_at": d["preview"]["previewed_at"] + 60}}, ("pending",))
        card.locator("button:has-text('确认并执行')").click()
        page.locator("[role=dialog] button:has-text('执行')").click()
        page.get_by_text("这份草稿的内容刚换过（重新预览了），看过新的内容再点").first.wait_for()
        page.wait_for_timeout(1000)                       # (the card reloads)
        assert page.locator("[role=dialog]").count() == 0
        assert card.locator("textarea[aria-label='修改要发的内容']").count() == 0
        assert prm.service.store.packet(packet["id"])["status"] == "pending"
        assert prm.service.store.packet(packet["id"])["final_text"] is None
        card.locator("button:has-text('批准并执行')").click()
        page.locator("[role=dialog] button:has-text('执行')").click()
        page.get_by_text("已批准，Mac 正在平台上执行").first.wait_for()
        assert prm.service.store.packet(packet["id"])["status"] == "executing"

    def test_review_page_runs_a_sample_order_with_an_empty_reply_and_sends_her_nothing(self, page, prm):
        """「改了再执行」 with every word taken out (2026-11-28, the user: make and audit the order, send her nothing): the
        dialog says nothing goes to her, the order runs, the card says so while it runs; verified, nothing is sent and
        「最近处理过的」 says 已执行 · 没发消息 (no 「标为发错了」: nothing went out).  Its words: a zero-width space only,
        which is nothing to send (2026-12-01)."""
        import json as _json
        from platform_fakes import DY_ITEM2, DY_SKU2
        from src.prm import platforms
        from src.prm.service import SETTLE_SEC

        action = platforms.check_action({
            "action": "jst.sample_order", "shop": "dy", "creator_platform": "dy", "creator_account": "test_daren_01",
            "logistics": "ZTO", "items": [{"item_id": DY_ITEM2, "skus": [{"sku_id": DY_SKU2, "qty": 1}]}],
            "receiver": {"name": "小美", "phone": "〈手机1〉", "province": "广东省", "city": "佛山市", "district": "南海区",
                         "address": "某某路100号"}})
        preview = {"version": 1, "action": action, "requested": None, "verdict": "ready", "problems": [],
                   "facts": [{"label": "快递", "value": "中通"}], "steps": [], "run": {"steps": ["create", "audit"]},
                   "catalog": {"synced_at": 1.0, "title": "测试药盒帽"}, "previewed_at": prm.clock.now}
        prm.service.handle({"chat_id": "wxid_creator01", "sender_id": "wxid_creator01", "content": "能寄这顶吗",
                            "msg_type": 1, "is_group": False, "timestamp": prm.clock.now})
        prm.clock.now += SETTLE_SEC + 1
        job = prm.relay.next_job(0, ("prm",))
        d = {"intent": "要寄样", "slots": {}, "stage_proposal": "", "message_kind": "other",
             "reply_draft": "谢谢老师～已经给老师安排上啦", "attachments_to_send": [], "needs_attention": False,
             "reason": "kb/寄样.md", "platform": preview}
        prm.relay.finish(job["id"], {"ok": True, "text": _json.dumps(d, ensure_ascii=False)})
        prm.relay.tick()
        packet = prm.service.store.packet_for_job(job["id"])
        page.goto(f"{BASE_URL}/#/review", timeout=10000)
        card = page.locator(".prm-draft", has_text=f"DRAFT #{packet['id']}")     # (its words are taken out below)
        card.wait_for()
        assert "谢谢老师～已经给老师安排上啦" in card.inner_text()
        card.locator("button:has-text('改了再执行')").click()
        # (a zero-width space left behind is no word either: the dialog and the server agree, 2026-12-01)
        card.locator("textarea[aria-label='修改要发的内容']").fill("\u200b")
        card.locator("button:has-text('确认并执行')").click()
        dialog = page.locator("[role=dialog]")
        assert "回复是空的：平台读回核验成功（VERIFIED_SUCCESS）以后什么都不发给达人" in dialog.inner_text()
        dialog.locator("button:has-text('执行')").click()
        page.get_by_text("回复是空的，核验成功后什么都不发给达人").first.wait_for()
        assert (prm.service.store.packet(packet["id"])["status"], prm.service.store.packet(packet["id"])["final_text"]
                ) == ("executing", "")
        mac_job = prm.relay.next_job(0, ("prm",))
        assert mac_job["meta"]["op"] == "platform_execute" and mac_job["meta"]["run"]["steps"] == ["create", "audit"]
        rec = {"version": 1, "op": "platform_execute", "outcome": "VERIFIED_SUCCESS", "key": mac_job["meta"]["key"],
               "problems": [], "facts": [], "steps": [], "created": {"sample_order_no": "YP2611280000001"},
               "finished_at": prm.clock.now}
        prm.relay.finish(mac_job["id"], {"ok": True, "text": _json.dumps(rec, ensure_ascii=False)})
        prm.relay.tick()
        assert prm.service.store.packet(packet["id"])["outcome"] == "nothing_sent" and prm.sent == []
        page.reload()
        row = page.locator(".prm-recent tr", has_text=f"#{packet['id']}")
        row.wait_for()
        assert "已执行 · 没发消息" in row.inner_text() and row.locator("button:has-text('标为发错了')").count() == 0
        assert prm.sent == []

    def test_review_page_drops_a_draft_after_asking(self, page, prm):
        page.goto(f"{BASE_URL}/#/review", timeout=10000)
        page.wait_for_timeout(1500)
        page.locator(".prm-draft button:has-text('不发')").click()
        page.wait_for_timeout(300)
        page.locator("[role=dialog] button:has-text('不发')").click()
        page.wait_for_timeout(1500)
        assert prm.service.store.packet(2)["status"] == "dropped"
        assert "现在没有要审批的草稿" in page.inner_text("body") and prm.sent == []

    def test_review_page_copies_a_baiying_draft_and_marks_it_sent_by_hand(self, page, prm):
        """抖音百应私信（PRM_BUYIN_SYNC_MIN）：草稿卡片是「百应私信 · 运营手动发」，号码只显示占位符；复制 / 改了再复制
        拿到带完整号码的字（记一笔），已在百应发了 → 已发出（运营手动），不发要确认；机器人在微信里什么都不发。"""
        import json as _json
        import re as _re
        from src.prm import platforms
        from src.prm.service import BUYIN_SYNC_CHAT

        service, relay, clock = prm.service, prm.relay, prm.clock
        service.creator_directory = lambda: [{"wxid": "wxid_creator01", "platform": "DY", "platform_no": "xiaomei_dy",
                                              "platform_uid": ""}]

        def baiying(cid, mid, text, reply):
            relay.submit(BUYIN_SYNC_CHAT, BUYIN_SYNC_CHAT, "读抖音百应私信（精选联盟）", kind="prm",
                         meta={"op": "buyin_inbox"}, fresh=True, input_closed=True)
            poll = relay.next_job(0, ("prm",))
            convo = platforms.im_conversation({"conversationId": cid, "creator": {"awemeId": "xiaomei_dy",
                                                                                   "nickname": "小美的抖音"},
                                               "messages": [{"id": mid, "at": clock.now, "from": "creator", "text": text}]})
            relay.finish(poll["id"], {"ok": True, "text": _json.dumps(platforms.im_result(conversations=[convo]),
                                                                       ensure_ascii=False)})
            relay.tick()
            job = relay.next_job(0, ("prm",))
            assert job["meta"]["channel"] == "buyin"
            d = {"intent": "问佣金", "slots": {}, "stage_proposal": "", "message_kind": "faq", "reply_draft": reply,
                 "attachments_to_send": [], "needs_attention": False, "reason": "kb/合作政策.md"}
            relay.finish(job["id"], {"ok": True, "text": _json.dumps(d, ensure_ascii=False)})
            relay.tick()
            return service.store.packet_for_job(job["id"])

        first = baiying("conv_a", "a1", "佣金多少？我电话 13900001111", "你好呀，佣金 20%，电话〈手机2〉是你的吗？")
        second = baiying("conv_b", "b1", "第二个会话里问的", "好的收到～")
        page.context.grant_permissions(["clipboard-read", "clipboard-write"])
        page.goto(f"{BASE_URL}/#/review", timeout=10000)
        page.wait_for_timeout(1500)
        card = page.locator(".prm-buyin", has_text="佣金多少")
        text = card.inner_text()
        for expected in ("百应私信 · 运营手动发", "小美 · 百应私信", "她在百应说", "百应里的昵称：小美的抖音", "〈手机2〉",
                         "你好呀，佣金 20%", "机器人不能在百应里发消息"):
            assert expected in text, expected
        assert "13900001111" not in page.inner_text("body")
        assert card.locator("button:has-text('发送')").count() == 0
        head = card.locator(".card-head h2").bounding_box()            # 宽屏：两个标签和标题在同一行
        assert all(abs(t.bounding_box()["y"] - head["y"]) < head["height"] for t in card.locator(".card-head .tag").all())
        page.set_viewport_size({"width": 390, "height": 844})          # 手机宽度：右上角的两个标签折到下一行，不被截掉
        page.wait_for_timeout(300)
        box = card.bounding_box()
        for tag in card.locator(".card-head .tag").all():
            t = tag.bounding_box()
            assert box["x"] <= t["x"] and t["x"] + t["width"] <= min(box["x"] + box["width"], 390), (t, box)
        page.set_viewport_size({"width": 1440, "height": 900})
        card.locator("button").filter(has_text=_re.compile(r"^\s*复制\s*$")).click()
        page.wait_for_timeout(1000)
        assert "13900001111" in card.locator("textarea[aria-label='已复制的内容']").input_value()
        assert service.store.events(first["deal_id"], kinds=("buyin_copy",))
        card.locator("button:has-text('改了再复制')").click()
        card.locator("textarea[aria-label='修改要复制的内容']").fill("改过的：电话〈手机2〉")
        card.locator("button:has-text('复制改好的')").click()
        page.wait_for_timeout(1000)
        assert card.locator("textarea[aria-label='已复制的内容']").input_value() == "改过的：电话13900001111"
        card.locator("button:has-text('已在百应发了')").click()
        page.wait_for_timeout(1500)
        done = service.store.packet(first["id"])
        assert (done["status"], done["outcome"], done["final_text"]) == ("sent", "sent_by_hand", "改过的：电话〈手机2〉")
        row = page.locator(".prm-recent tr", has_text=f"#{first['id']}")
        assert "已在百应手动发" in row.inner_text() and row.locator("button:has-text('标为发错了')").count() == 0
        other = page.locator(".prm-buyin", has_text="第二个会话里问的")
        other.locator("button:has-text('不发')").click()
        page.wait_for_timeout(300)
        page.locator("[role=dialog] button:has-text('不发')").click()
        page.wait_for_timeout(1500)
        assert service.store.packet(second["id"])["status"] == "dropped"
        assert page.locator(".prm-buyin").count() == 0 and prm.sent == []

    def test_review_page_marks_our_baiying_invites_and_counts_others_contact_cards(self, page, prm):
        """百应私信：没登记的达人里我们邀约的（Mac 按邀约台账认出来的）写「我们邀约的 · 抖音号」和邀约时间；别人邀约的会话里
        的联系方式卡片只说有几张、不归我们处理；店里同事邀约的（Mac 说 ``other_invite``）不列名字、只说有几位；号码哪儿都不
        显示。号码、抖音号、名字都是编的。"""
        import json as _json
        from src.prm import platforms
        from src.prm.service import BUYIN_SYNC_CHAT

        service, relay, clock = prm.service, prm.relay, prm.clock
        service._buyin_sec = 600                                     # PRM_BUYIN_SYNC_MIN=10
        relay.submit(BUYIN_SYNC_CHAT, BUYIN_SYNC_CHAT, "读抖音百应私信（精选联盟）", kind="prm",
                     meta={"op": "buyin_inbox"}, fresh=True, input_closed=True)
        poll = relay.next_job(0, ("prm",))
        card = {"wechat": "zq_test_wx_83", "phone": "13700001234"}
        convs = [platforms.im_conversation(c) for c in (
            {"conversationId": "conv_inv", "creator": {"buyinId": "1777000000000000042", "awemeId": "invited_test_dy",
                                                       "nickname": "邀约的测试达人"},
             "invited": {"aweme_id": "invited_test_dy", "invited_at": "2026-10-29T15:00:00+08:00",
                         "plan_id": "PTEST-plan-0001"},
             "messages": [{"id": "i1", "at": clock.now, "from": "creator", "kind": "contact", "contact": card}]},
            {"conversationId": "conv_other", "creator": {"buyinId": "1777000000000000043", "nickname": "别人的测试达人"},
             "messages": [{"id": "o1", "at": clock.now, "from": "creator", "kind": "contact", "contact": card}]},
            {"conversationId": "conv_colleague", "creator": {"buyinId": "1777000000000000044", "nickname": "同事邀约的测试达人"},
             "other_invite": True,
             "messages": [{"id": "c1", "at": clock.now, "from": "creator", "kind": "text", "text": "你好"}]})]
        relay.finish(poll["id"], {"ok": True, "text": _json.dumps(platforms.im_result(conversations=convs),
                                                                   ensure_ascii=False)})
        relay.tick()
        page.goto(f"{BASE_URL}/#/review", timeout=10000)
        page.wait_for_timeout(1500)
        text = page.inner_text("body")
        for expected in ("百应里有 2 位没登记的达人发了消息",
                         "邀约的测试达人（我们邀约的 · 抖音号 invited_test_dy · 10-29 15:00 邀约）", "别人的测试达人",
                         "别人邀约的会话里有 1 张联系方式卡片，不归我们处理",
                         "另有 1 位是店里同事邀约的（卡片不是我们这边发的），她们的回复不归我们管"):
            assert expected in text, expected
        assert "同事邀约的测试达人" not in text
        assert "zq_test_wx_83" not in text and "13700001234" not in text

    def test_deals_page_registers_and_disables_a_creator(self, page, prm):
        page.goto(f"{BASE_URL}/#/deals", timeout=10000)
        page.wait_for_timeout(1500)
        row = page.locator(".prm-progress .prm-prow", has_text="小美")             # 进行中: she wrote
        assert "意向沟通" in row.inner_text() and "AI 建议：收集收件信息" in row.inner_text()
        assert page.locator("input[aria-label='达人 wxid']").count() == 0          # both cards closed at first
        assert page.locator(".prm-parties tr").count() == 0
        self._unfold(page, "全部名单")
        self._unfold(page, "登记达人")
        text = page.inner_text("body")
        for expected in ("合作单", "登记达人", "全部名单", "已登记的达人 1 位", "小美", "wxid_creator01", "意向沟通",
                         "AI 建议：收集收件信息", "达人副驾驶", "PRM_COPILOT"):
            assert expected in text
        page.locator("input[aria-label='达人 wxid']").fill("wxid_admin")
        page.locator("input[aria-label='称呼']").fill("管理员")
        page.locator(".prm-register button:has-text('登记')").click()
        page.wait_for_timeout(800)
        assert "管理员或能用 cc 中转的人" in page.inner_text("body")
        page.locator("input[aria-label='达人 wxid']").fill("wxid_newcreator")
        page.locator("input[aria-label='称呼']").fill("阿花")
        page.locator(".prm-register button:has-text('登记')").click()
        page.wait_for_timeout(1500)
        assert prm.service.is_party_chat("wxid_newcreator") and "阿花" in page.inner_text("body")
        page.locator("tr", has_text="阿花").locator("button:has-text('停用')").click()
        page.wait_for_timeout(1500)
        assert not prm.service.is_party_chat("wxid_newcreator") and "已停用" in page.inner_text("body")

    def test_deals_page_offers_new_friends_first_and_registering_one_drafts_her_messages(self, page, prm, tmp_path):
        """登记达人: new friends first, tagged, with their greeting (masked) and how; registering one is
        still a click of a person, and her messages since she was added become one draft job."""
        from src.prm.service import SETTLE_SEC
        from src.wechat.new_friends import NewFriendService, NewFriendStore
        from src.web import server as web_server

        now = prm.clock.now
        store = NewFriendStore(str(tmp_path / "messages.db"))
        store.add(wxid="wxid_new01", name="阿花", remark="", how="auto_accept", kind="pc", added_at=now - 60,
                  verify_from=now - 65, verify_text="我是阿花，电话 138****8000", found_at=now - 50)

        class Backend:                          # the WCDB backend reads her chat back on its next poll
            def catch_up_chat(self, talker, name, since, sink):
                sink([{"message_id": "m1", "chat_id": talker, "sender_id": talker, "content": "我是阿花，电话 13800138000",
                       "msg_type": 1, "is_group": False, "timestamp": now - 65},
                      {"message_id": "m2", "chat_id": talker, "sender_id": talker, "content": "想合作",
                       "msg_type": 1, "is_group": False, "timestamp": now - 30}])

        service = NewFriendService(Backend(), store, clock=prm.clock)
        service.set_catch_up_sink(prm.service.take_new_friend)
        prm.service.on_registered = service.registered
        web_server.register_new_friends(service)
        try:
            page.goto(f"{BASE_URL}/#/deals", timeout=10000)
            page.wait_for_timeout(1500)
            todo = page.locator(".prm-todo", has_text="1 位新加的好友还没登记")       # (进度表: 要你处理的)
            assert "阿花" in todo.inner_text() and page.locator(".prm-new-friend").count() == 0
            todo.locator("button:has-text('去登记')").click()
            card = page.locator(".prm-new-friend", has_text="阿花")
            text = card.inner_text()
            for expected in ("新好友", "阿花", "wxid_new01", "机器人自动通过的", "验证消息：我是阿花，电话 138****8000"):
                assert expected in text
            assert "13800138000" not in page.inner_text("body")
            options = page.locator("select[aria-label='从最近的私聊里选'] option").all_inner_texts()
            assert options[1] == "新好友 · 阿花（wxid_new01）"
            assert prm.relay.next_job(0, ("prm",)) is None and not prm.service.is_party_chat("wxid_new01")   # nothing yet
            card.locator("button:has-text('选这个')").click()
            assert page.locator("input[aria-label='达人 wxid']").input_value() == "wxid_new01"
            assert page.locator("input[aria-label='称呼']").input_value() == "阿花"
            register = page.locator(".prm-register").inner_text()
            assert "阿花 是新加的好友" in register and "最多 12 小时内的" in register and "不要登记" in register
            page.locator(".prm-register button:has-text('登记')").click()
            page.wait_for_timeout(1200)
            assert "加好友以来对方发的消息会合成一份草稿" in page.inner_text("body")
            assert prm.service.is_party_chat("wxid_new01") and page.locator(".prm-new-friend").count() == 0
            assert page.locator(".prm-todo", has_text="新加的好友").count() == 0
            prm.clock.now += SETTLE_SEC + 1
            job = prm.relay.next_job(0, ("prm",))
            assert job["meta"]["new_friend"] == {"from": now - 65, "count": 2}
            assert [line.split("] ", 1)[1] for line in job["text"].split("\n")] == [
                "（加好友时的验证消息）我是阿花，电话 〈手机1〉", "想合作"]
        finally:
            web_server.register_new_friends(None)

    def test_deals_page_tags_a_friend_the_bot_registered_and_stops_her_for_good(self, page, prm, tmp_path):
        """PRM_AUTO_REGISTER: the register card says the switch is on, the friend the bot registered is no candidate
        and is tagged 自动登记 in the list; 停用 takes her off, she comes back among the new friends marked 已停用,
        and the bot never registers her again."""
        from types import SimpleNamespace
        from src.wechat.new_friends import NewFriendService, NewFriendStore
        from src.web import server as web_server

        now = prm.clock.now
        store = NewFriendStore(str(tmp_path / "messages.db"))
        store.add(wxid="wxid_new02", name="阿青", remark="", how="requested", kind="requested", added_at=now - 60,
                  verify_from=None, verify_text="", found_at=now - 50)
        web_server.register_new_friends(NewFriendService(SimpleNamespace(), store, clock=prm.clock))
        prm.service._auto_register = True                       # PRM_AUTO_REGISTER=on, as the console shows it
        try:
            assert prm.service.auto_register_friend({"wxid": "wxid_new02", "name": "阿青", "how": "requested"})
            page.goto(f"{BASE_URL}/#/deals", timeout=10000)
            page.wait_for_timeout(1500)
            self._fresh(page)                                              # she never wrote: 刚加上、还没回的
            fresh = page.locator(".prm-pg-fresh .prm-prow", has_text="阿青")
            assert fresh.locator(".tag", has_text="自动登记").count() == 1
            self._unfold(page, "登记达人")
            self._unfold(page, "全部名单")
            assert "新好友自动登记已打开" in page.locator(".prm-register").inner_text()
            assert page.locator(".prm-new-friend").count() == 0              # registered: not offered
            row = page.locator(".prm-parties tr", has_text="阿青")
            assert row.locator(".tag", has_text="自动登记").count() == 1
            assert "自动登记（新好友，我们加她）" in row.inner_text()
            assert page.locator(".prm-parties tr", has_text="小美").locator(".tag", has_text="自动登记").count() == 0
            row.locator("button:has-text('停用')").click()
            page.wait_for_timeout(1500)
            assert not prm.service.is_party_chat("wxid_new02") and "已停用" in row.inner_text()
            again = page.locator(".prm-new-friend", has_text="阿青")
            assert again.locator(".tag", has_text="已停用").count() == 1    # offered again, marked stopped
            assert prm.service.auto_register_friend({"wxid": "wxid_new02", "name": "阿青", "how": "requested"}) is None
            assert prm.service.store.party_by_wxid("wxid_new02", include_inactive=True)["active"] == 0
        finally:
            web_server.register_new_friends(None)

    def test_deals_page_asks_for_an_opening_and_the_review_page_tags_it(self, page, prm):
        """开场白: a creator who has not written has 「写开场白」 in her deal (小美, who wrote, has none); a click asks
        the Mac for our first line, whose draft waits in 待审批 tagged 开场白; asked again meanwhile, it says why not."""
        import json as _json
        from src.prm.service import SETTLE_SEC

        prm.service.register("wxid_quiet01", "小青")
        page.goto(f"{BASE_URL}/#/deals", timeout=10000)
        page.wait_for_timeout(1500)
        page.locator("button[aria-label='展开 小美']").click()
        page.wait_for_timeout(300)
        assert page.locator(".prm-opening").count() == 0                    # she wrote: her messages are drafted
        self._fresh(page)                                                  # (she never wrote: 刚加上、还没回的)
        page.locator("button[aria-label='展开 小青']").click()
        page.wait_for_timeout(300)
        block = page.locator(".prm-opening")
        assert "她还没跟我们说过话" in block.inner_text()
        block.locator("button:has-text('写开场白')").click()
        page.wait_for_timeout(1200)
        assert "已请 Mac 写开场白" in page.inner_text("body")
        prm.clock.now += SETTLE_SEC + 1
        job = prm.relay.next_job(0, ("prm",))
        assert job["meta"]["opening"] == {"how": "", "by": "console"} and job["text"] == ""
        block.locator("button:has-text('写开场白')").click()                # while it is being written
        page.wait_for_timeout(1200)
        assert "她的草稿正在写" in page.inner_text("body")
        draft = {"intent": "开场白：先打招呼", "slots": {}, "stage_proposal": "", "message_kind": "greeting",
                 "reply_draft": "小青你好呀～我是 ACE7CN 的", "attachments_to_send": [], "needs_attention": False,
                 "reason": "kb/合作政策.md 场景 A1"}
        prm.relay.finish(job["id"], {"ok": True, "text": _json.dumps(draft, ensure_ascii=False)})
        prm.relay.tick()
        page.goto(f"{BASE_URL}/#/review", timeout=10000)
        page.wait_for_timeout(1500)
        card = page.locator(".prm-draft", has_text="小青你好呀")
        assert card.locator(".tag", has_text="开场白").count() == 1
        assert "这一条：开场白：先打招呼" in card.inner_text()
        assert page.locator(".prm-draft", has_text="在的，有什么可以帮你？").locator(".tag", has_text="开场白").count() == 0

    def test_deals_page_offers_an_opening_to_a_creator_who_wrote_but_was_never_answered(self, page, prm):
        """2026-11-02: 小美 wrote, her waiting draft is dropped and nothing of ours ever went out: her deal shows 「开场白」
        all the same, saying why, and a click asks the Mac for an opening that knows she wrote (``wrote``)."""
        from src.prm.service import SETTLE_SEC

        [waiting] = prm.service.store.packets(("pending",))
        assert prm.service.decide(waiting["id"], "drop")["ok"]
        page.goto(f"{BASE_URL}/#/deals", timeout=10000)
        page.wait_for_timeout(1500)
        page.locator("button[aria-label='展开 小美']").click()
        page.wait_for_timeout(300)
        block = page.locator(".prm-opening")
        text = block.inner_text()
        assert "她说过话" in text and "可我们还没正式回过她" in text and "她还没跟我们说过话" not in text
        block.locator("button:has-text('写开场白')").click()
        page.wait_for_timeout(1200)
        assert "已请 Mac 写开场白" in page.inner_text("body")
        prm.clock.now += SETTLE_SEC + 1
        job = prm.relay.next_job(0, ("prm",))
        assert job["meta"]["opening"] == {"how": "", "by": "console", "wrote": True} and job["text"] == ""

    def test_deals_page_asks_for_the_huopan_again_and_the_review_page_tags_it(self, page, prm):
        """补发货盘 (2026-11-04): every opened deal has 「补发货盘」 with its hint; 小美's draft waits, so the click says why
        not; once it is dropped a click asks the Mac for a draft that sends her the 货盘 again, which waits in 待审批
        tagged 补发货盘; a person having the chat, the button is off and says why."""
        import json as _json
        from src.prm.service import SETTLE_SEC

        page.goto(f"{BASE_URL}/#/deals", timeout=10000)
        page.wait_for_timeout(1500)
        page.locator("button[aria-label='展开 小美']").click()
        page.wait_for_timeout(300)
        block = page.locator(".prm-huopan")
        text = block.inner_text()
        assert "附上货盘图（对方是商务、助理时再加 Excel）" in text and "不会自动发" in text and "7 天内发过货盘的不再发" in text
        block.locator("button:has-text('补发货盘')").click()
        page.wait_for_timeout(1200)
        assert "「待审批」里已经有她的草稿：先处理那一份" in page.inner_text("body")
        [waiting] = prm.service.store.packets(("pending",))
        assert prm.service.decide(waiting["id"], "drop")["ok"]
        block.locator("button:has-text('补发货盘')").click()
        page.wait_for_timeout(1200)
        assert "已请 Mac 写补发货盘的草稿" in page.inner_text("body")
        prm.clock.now += SETTLE_SEC + 1
        job = prm.relay.next_job(0, ("prm",))
        assert job["meta"]["huopan"] == {"by": "console"} and job["text"] == ""
        draft = {"intent": "补发货盘：问她看中哪几款", "slots": {}, "stage_proposal": "", "message_kind": "material",
                 "reply_draft": "老师您好～给您补一份我们当季的货盘", "attachments_to_send": [], "needs_attention": False,
                 "reason": "kb 第 3.0 节"}
        prm.relay.finish(job["id"], {"ok": True, "text": _json.dumps(draft, ensure_ascii=False)})
        prm.relay.tick()
        page.goto(f"{BASE_URL}/#/review", timeout=10000)
        page.wait_for_timeout(1500)
        card = page.locator(".prm-draft", has_text="给您补一份我们当季的货盘")
        assert card.locator(".tag", has_text="补发货盘").count() == 1
        assert card.locator(".tag", has_text="开场白").count() == 0
        assert "这一条：补发货盘：问她看中哪几款" in card.inner_text()
        assert prm.service.deal_action("mode", {"deal_id": 1, "mode": "human"})["ok"]
        page.goto(f"{BASE_URL}/#/deals", timeout=10000)
        page.wait_for_timeout(1500)
        page.locator("button[aria-label='展开 小美']").click()
        page.wait_for_timeout(300)
        block = page.locator(".prm-huopan")
        assert block.locator("button:has-text('补发货盘')").is_disabled() and "先恢复副驾驶" in block.inner_text()

    def test_deals_page_sends_a_pick_link_and_the_review_page_tags_it_and_her_site_order(self, page, prm):
        """选款网站 (PRM_SAMPLE_SITE_MIN, 2026-11-13): with the switch off an opened deal shows no 「发选款链接」; on, the
        block is there and a click (her waiting draft dropped first) asks the Mac for her link, whose sentence waits in
        待审批 tagged 选款链接; the sample order she picked on the site waits tagged 网站选款, 「批准并执行」 on (no photo
        check stands in its way)."""
        import json as _json
        from src.prm.service import SETTLE_SEC
        from test_prm_sample_site import ACCOUNT, order_answer, pull_answer, submission

        page.goto(f"{BASE_URL}/#/deals", timeout=10000)
        page.wait_for_timeout(1500)
        page.locator("button[aria-label='展开 小美']").click()
        page.wait_for_timeout(300)
        assert page.locator(".prm-site-link").count() == 0                    # off by default: nothing is shown
        prm.service.sample_site._sec = 300                                    # (PRM_SAMPLE_SITE_MIN=5)
        [waiting] = prm.service.store.packets(("pending",))
        assert prm.service.decide(waiting["id"], "drop")["ok"]
        page.reload()
        page.wait_for_timeout(1500)
        page.locator("button[aria-label='展开 小美']").click()
        page.wait_for_timeout(300)
        block = page.locator(".prm-site-link")
        assert "不用对图" in block.inner_text() and "不会自动发" in block.inner_text()
        block.locator("button:has-text('发选款链接')").click()
        page.wait_for_timeout(1200)
        assert "已请 Mac 建选款链接" in page.inner_text("body")
        prm.clock.now += SETTLE_SEC + 1
        job = prm.relay.next_job(0, ("prm",))
        assert job["meta"]["site_link"]["by"] == "console" and job["text"] == ""
        line = ("老师，我们把在售的款式放在这个页面了，您看看喜欢哪几款，直接在上面选就可以：\n"
                "https://xuan.example.test/s/" + "A" * 32)
        draft = {"intent": "发选款链接（最多选 3 顶，14 天内有效）", "slots": {}, "stage_proposal": "",
                 "message_kind": "other", "reply_draft": line, "attachments_to_send": [], "needs_attention": False,
                 "reason": ""}
        prm.relay.finish(job["id"], {"ok": True, "text": _json.dumps(draft, ensure_ascii=False)})
        prm.relay.tick()
        # she picked two hats on the site: a round, then her order's draft from the Mac
        assert prm.service.store.add_creator_link(1, ACCOUNT, source="console")
        prm.clock.now += 120
        assert prm.service.sample_site.sweep() is not None
        job = prm.relay.next_job(0, ("prm",))
        prm.relay.finish(job["id"], {"ok": True, "text": _json.dumps(pull_answer(submission()), ensure_ascii=False)})
        prm.relay.tick()
        job = prm.relay.next_job(0, ("prm",))
        assert job["meta"]["op"] == "site_order"
        prm.relay.finish(job["id"], {"ok": True, "text": _json.dumps(order_answer(), ensure_ascii=False)})
        prm.relay.tick()
        page.goto(f"{BASE_URL}/#/review", timeout=10000)
        page.wait_for_timeout(1500)
        card = page.locator(".prm-draft", has_text="直接在上面选就可以")
        assert card.locator(".tag", has_text="选款链接").count() == 1
        assert "这一条：发选款链接" in card.inner_text()
        order = page.locator(".prm-draft", has_text="您选的款我们收到啦")
        assert order.locator(".tag", has_text="网站选款").count() == 1
        assert "这一条：选款网站：她自己选了 2 顶" in order.inner_text()
        assert order.locator("button:has-text('批准并执行')").is_enabled()
        assert "Mac 没有对图" not in order.inner_text()

    def test_deals_page_sends_a_pick_link_by_her_tier_and_asks_first_for_a_ten_hat_one(self, page, prm):
        """PRM_SAMPLE_SITE_TIERS (选款网站, 2026-11-18): the 「发选款链接」 block says her 档位 from the 达人名单.  「无销售数据」:
        the button is off and says why; 一档「3 款」: a click sends at once (3 hats), the draft's card says so as 依据;
        二档「问专场」: a click asks first (her conditions, 专场 or not, which day), 「再想想」 sends nothing, 「条件说定了，发链接」
        asks the Mac for a 10-hat link, whose draft's card says it as 要特别注意."""
        import json as _json
        from src.prm.service import SETTLE_SEC

        site = prm.service.sample_site
        site._sec, site._tiers = 300, True                                  # (PRM_SAMPLE_SITE_MIN=5, ..._TIERS=on)
        row = {"wxid": "wxid_creator01", "platform": "DY", "platform_no": "xiaomei_dy01", "platform_uid": "",
               "tier": "无销售数据", "sales_label": "", "profile_note": "", "profile_checked_at": 1761400000.0}
        prm.service.creator_directory = lambda: [dict(row)]
        prm.service.tiers_looked_up = True
        [waiting] = prm.service.store.packets(("pending",))
        assert prm.service.decide(waiting["id"], "drop")["ok"]

        def opened():
            page.goto(f"{BASE_URL}/#/deals", timeout=10000)
            page.reload()                                                   # (the same page again: read it anew)
            page.wait_for_timeout(1500)
            page.locator("button[aria-label='展开 小美']").click()
            page.wait_for_timeout(300)
            return page.locator(".prm-site-link")

        def link_back(most):
            prm.clock.now += SETTLE_SEC + 1
            job = prm.relay.next_job(0, ("prm",))
            assert job["meta"]["site_link"]["max"] == most
            line = ("老师，我们把在售的款式放在这个页面了，您看看喜欢哪几款，直接在上面选就可以：\n"
                    "https://xuan.example.test/s/" + "A" * 32)
            draft = {"intent": f"发选款链接（最多选 {most} 顶，14 天内有效）", "slots": {}, "stage_proposal": "",
                     "message_kind": "other", "reply_draft": line, "attachments_to_send": [], "needs_attention": False,
                     "reason": ""}
            prm.relay.finish(job["id"], {"ok": True, "text": _json.dumps(draft, ensure_ascii=False)})
            prm.relay.tick()
            page.goto(f"{BASE_URL}/#/review", timeout=10000)
            page.wait_for_timeout(1500)
            return page.locator(".prm-draft", has_text=f"最多选 {most} 顶，14 天内有效")

        block = opened()
        assert "她的档位是「无销售数据」" in block.locator(".prm-site-tier").inner_text()
        assert block.locator("button:has-text('发选款链接')").is_disabled()

        row.update(tier="3 款", sales_label="近 30 日销售总额 1w-5w（聚水潭，11-18 查）")
        block = opened()
        assert "按档位：她是一档「3 款」，近 30 日销售总额 1w-5w" in block.inner_text() and "最多选 3 顶" in block.inner_text()
        block.locator("button:has-text('发选款链接')").click()
        page.wait_for_timeout(1200)
        assert page.locator(".dialog").count() == 0                         # (3 hats: nothing to ask first)
        assert "已请 Mac 建选款链接（最多选 3 顶）" in page.inner_text("body")
        card = link_back(3)
        assert "依据：按档位：她是一档「3 款」" in card.inner_text() and "要特别注意" not in card.inner_text()
        [link] = [p for p in prm.service.store.packets(("pending",)) if p["meta"].get("site_link")]
        assert prm.service.decide(link["id"], "drop")["ok"]

        row.update(tier="问专场", sales_label="")
        block = opened()
        assert "二档「问专场」；链接最多选 10 顶（想选多少选多少），发之前先和她说定条件（开不开专场、哪天播）" in block.inner_text()
        block.locator("button:has-text('发选款链接')").click()
        page.wait_for_timeout(300)
        dialog = page.locator(".dialog")
        assert "给 小美 发最多选 10 顶的选款链接？" in dialog.inner_text() and "说定了再发" in dialog.inner_text()
        dialog.locator("button:has-text('再想想')").click()
        page.wait_for_timeout(500)
        prm.clock.now += SETTLE_SEC + 1
        assert prm.relay.next_job(0, ("prm",)) is None                      # 「再想想」: nothing asked of the Mac
        block.locator("button:has-text('发选款链接')").click()
        page.wait_for_timeout(300)
        page.locator(".dialog button:has-text('条件说定了，发链接')").click()
        page.wait_for_timeout(1200)
        assert "已请 Mac 建选款链接（最多选 10 顶）" in page.inner_text("body")
        card = link_back(10)
        assert "要特别注意：按档位：她是二档「问专场」；链接最多选 10 顶" in card.inner_text()
        assert card.locator(".tag", has_text="选款链接").count() == 1

    def test_deals_page_looks_her_tier_up_first_on_a_copilot_bot(self, page, prm):
        """PRM_SAMPLE_SITE_TIERS on a co-pilot bot (its 达人名单 does not look 档位 up: the worker does, op tier_lookup):
        her 档位 not known yet, the block says a click looks it up first and the button is on; the click queues one
        look-up (no link) and says so; once the worker's answer is in, the block says her 档位."""
        import json as _json

        site = prm.service.sample_site
        site._sec, site._tiers = 300, True                                  # (PRM_SAMPLE_SITE_MIN=5, ..._TIERS=on)
        prm.service.creator_directory = lambda: [{"wxid": "wxid_creator01", "platform": "DY",
                                                  "platform_no": "xiaomei_dy01", "tier": "", "profile_checked_at": None}]
        [waiting] = prm.service.store.packets(("pending",))
        assert prm.service.decide(waiting["id"], "drop")["ok"]
        page.goto(f"{BASE_URL}/#/deals", timeout=10000)
        page.wait_for_timeout(1500)
        page.locator("button[aria-label='展开 小美']").click()
        page.wait_for_timeout(300)
        block = page.locator(".prm-site-link")
        assert "点「发选款链接」会先按她的抖音号 xiaomei_dy01 去聚水潭查" in block.locator(".prm-site-tier").inner_text()
        button = block.locator("button:has-text('发选款链接')")
        assert button.is_enabled()
        button.click()
        page.wait_for_timeout(1200)
        assert "已经请 worker 按她的抖音号 xiaomei_dy01 去聚水潭查了" in page.inner_text("body")
        job = prm.relay.next_job(0, ("prm",))
        meta = _json.loads(job["meta"]) if isinstance(job["meta"], str) else job["meta"]
        assert meta == {"op": "tier_lookup", "platform": "DY", "account": "xiaomei_dy01",
                        "prm_db": prm.service.store.db_identity()}            # (the database's, 2026-11-19)
        answer = {"version": 1, "op": "tier_lookup", "platform": "DY", "account": "xiaomei_dy01", "found": True,
                  "sales30d": {"available": True, "min": 60000, "label": "5w-10w"}, "liveAvg": None, "stopped": None}
        prm.relay.finish(job["id"], {"ok": True, "text": _json.dumps(answer)})
        prm.relay.tick()
        page.reload()
        page.wait_for_timeout(1500)
        page.locator("button[aria-label='展开 小美']").click()
        page.wait_for_timeout(300)
        assert "按档位：她是一档「3 款」" in page.locator(".prm-site-link .prm-site-tier").inner_text()

    def test_deals_page_asks_for_handcards_and_the_review_page_shows_the_cards(self, page, prm, tmp_path):
        """直播手卡 (PRM_HANDCARDS, 2026-11-09): an opened deal has 「直播手卡」 with her latest sample order's product ticked;
        小美's draft waits, so a click says why not; once it is dropped a click with one more typed product id asks the
        Mac for both; the draft that comes back is tagged 「手卡」 in 待审批 and shows each card as a picture (GET
        /api/prm/file, kind attachment) with the Mac's note; cards that were not made: tagged so, 「发送」 off, why; cards
        whose 双11 line is past its end date: shown, 「发送」 off, 「改了再发」 sends only the edited words after a confirm
        (review 2026-11-09, round 2).  Switched off: no block."""
        import io
        import json as _json
        import re
        from PIL import Image
        from platform_fakes import DY_ITEM, DY_SKU
        from test_prm_sample_sync import verified_order
        from src.prm import handcards as hc
        from src.prm.service import SETTLE_SEC

        prm.relay._files_dir = tmp_path / "relay"                          # (this test's own folder for the cards)
        prm.service._handcards = True                                      # (PRM_HANDCARDS=on)
        verified_order(prm.service)
        page.goto(f"{BASE_URL}/#/deals", timeout=10000)
        page.wait_for_timeout(1500)
        page.locator("button[aria-label='展开 小美']").click()
        page.wait_for_timeout(300)
        block = page.locator(".prm-handcards")
        text = block.inner_text()
        assert "直播手卡" in text and "不会自动发" in text and "寄了 1 个 SKU" in text and DY_ITEM in text
        assert block.locator(f"input[aria-label='做手卡：商品 {DY_ITEM}']").is_checked()
        block.locator("button:has-text('做手卡')").click()
        page.wait_for_timeout(1200)
        assert "「待审批」里已经有她的草稿：先处理那一份" in page.inner_text("body")
        [waiting] = prm.service.store.packets(("pending",))
        assert prm.service.decide(waiting["id"], "drop")["ok"]
        block.locator("input[aria-label='小美 做手卡的其他商品 ID']").fill("3000000000000000901")
        block.locator("button:has-text('做手卡')").click()
        page.wait_for_timeout(1200)
        assert "已请 Mac 做 2 款手卡" in page.inner_text("body")
        prm.clock.now += SETTLE_SEC + 1
        job = prm.relay.next_job(0, ("prm",))
        assert job["meta"]["handcards"]["items"] == [{"item_id": DY_ITEM, "sku_ids": [DY_SKU]},
                                                     {"item_id": "3000000000000000901", "sku_ids": []}]
        names = ["手卡_01_测试帽.png", "手卡_02_测试帽二.png"]
        for name, colour in zip(names, ((200, 40, 40), (40, 60, 200))):
            buf = io.BytesIO()
            Image.new("RGB", (160, 120), colour).save(buf, "PNG")
            body = buf.getvalue()
            assert prm.relay.outfile(job["id"], name, io.BytesIO(body).read, len(body))
        made = hc.made_block(True, cards=names, note="做了 2 张手卡（小美专属，抖音）\n待定（卡上红字）：没有")
        draft = {"intent": "做手卡", "slots": {}, "stage_proposal": "", "message_kind": "material",
                 "reply_draft": "老师，手卡整理好啦～", "attachments_to_send": names, "attachments_named": names,
                 "needs_attention": False, "reason": "kb 手卡那一节", "handcards_made": made}
        prm.relay.finish(job["id"], {"ok": True, "text": _json.dumps(draft, ensure_ascii=False)})
        prm.relay.tick()
        page.goto(f"{BASE_URL}/#/review", timeout=10000)
        page.wait_for_timeout(1500)
        card = page.locator(".prm-draft", has_text="老师，手卡整理好啦～")
        assert card.locator(".tag", has_text=re.compile(r"^手卡$")).count() == 1
        pictures = card.locator(".prm-handcards img")
        assert pictures.count() == 2
        packet = prm.service.store.packet_for_job(job["id"])
        assert pictures.nth(1).get_attribute("src") == f"/api/prm/file?packet={packet['id']}&kind=attachment&n=1"
        page.wait_for_timeout(500)
        assert pictures.nth(0).evaluate("img => img.complete && img.naturalWidth") == 160
        note = card.locator(".prm-handcards").inner_text()
        assert "手卡 2 张：看过卡片再发" in note and "待定（卡上红字）：没有" in note
        assert prm.service.store.move(packet["id"], ("pending",), "approved", decided_at=prm.clock.now)
        page.reload(timeout=10000)                                         # (approved, not sent yet: going out)
        page.wait_for_timeout(1500)
        assert card.locator(".prm-handcards-line").inner_text() == "手卡 2 张随这条一起发出"
        assert prm.service.store.move(packet["id"], ("approved",), "pending", decided_at=None)
        page.reload(timeout=10000)
        page.wait_for_timeout(1500)
        assert "这一条：做手卡" in card.inner_text()
        assert card.locator("button:has-text('发送')").first.is_enabled()
        assert prm.service.decide(packet["id"], "drop")["ok"]
        assert prm.service.deal_action("handcards", {"deal_id": 1, "items": []})["ok"]
        prm.clock.now += SETTLE_SEC + 1
        job = prm.relay.next_job(0, ("prm",))
        failed = hc.made_block(False, problems=["出图出错了（退出码 1）"])
        draft = {**draft, "reply_draft": "老师，手卡在这儿～", "attachments_to_send": [], "attachments_named": [],
                 "handcards_made": failed}
        prm.relay.finish(job["id"], {"ok": True, "text": _json.dumps(draft, ensure_ascii=False)})
        prm.relay.tick()
        page.reload(timeout=10000)                                         # (already on 待审批: read it again)
        page.wait_for_timeout(1500)
        card = page.locator(".prm-draft", has_text="老师，手卡在这儿～")
        assert card.locator(".tag", has_text=re.compile(r"^手卡没做成$")).count() == 1 and card.locator("img").count() == 0
        assert "手卡没做成：出图出错了（退出码 1）" in card.inner_text()
        assert card.locator("button:has-text('发送')").first.is_disabled()
        assert "改了再发，或者不发" in card.inner_text()
        assert prm.service.decide(prm.service.store.packet_for_job(job["id"])["id"], "drop")["ok"]
        assert prm.service.deal_action("handcards", {"deal_id": 1, "items": []})["ok"]
        prm.clock.now += SETTLE_SEC + 1
        job = prm.relay.next_job(0, ("prm",))
        for name in names:
            buf = io.BytesIO()
            Image.new("RGB", (160, 120), (90, 90, 90)).save(buf, "PNG")
            assert prm.relay.outfile(job["id"], name, io.BytesIO(buf.getvalue()).read, len(buf.getvalue()))
        old = hc.made_block(True, cards=names, note="做了 2 张手卡", promo_until="2026-01-01")
        draft = {**draft, "reply_draft": "老师，手卡又整理好啦～", "attachments_to_send": names, "attachments_named": names,
                 "handcards_made": old}
        prm.relay.finish(job["id"], {"ok": True, "text": _json.dumps(draft, ensure_ascii=False)})
        prm.relay.tick()
        page.reload(timeout=10000)
        page.wait_for_timeout(1500)
        expired = prm.service.store.packet_for_job(job["id"])["id"]
        card = page.locator(".prm-draft", has_text=re.compile(rf"DRAFT #{expired}(?!\d)"))   # (its words change below)
        assert "老师，手卡又整理好啦～" in card.inner_text() and card.locator(".prm-handcards img").count() == 2
        assert "手卡上的双11价已过期，请重新做手卡（卡上的双11 那一行到 2026-01-01 为止）" in card.inner_text()
        assert card.locator("button:has-text('发送')").first.is_disabled()
        card.locator("button:has-text('改了再发')").click()               # (round 2: only the edited words go)
        card.locator("textarea[aria-label='修改要发的内容']").fill("老师，双11 的价过了，手卡我重新做好再发您～")
        card.locator("button:has-text('确认发送')").click()
        dialog = page.locator("[role=dialog]")
        assert "过期的手卡不会发出，只发这段话" in dialog.inner_text()
        dialog.locator("button:has-text('再想想')").click()
        assert prm.service.store.packet_for_job(job["id"])["status"] == "pending"
        card.locator("button:has-text('确认发送')").click()
        page.locator("[role=dialog] button:has-text('只发这段话')").click()
        page.wait_for_timeout(800)
        packet = prm.service.store.packet_for_job(job["id"])
        assert packet["status"] == "approved" and packet["attachments"] == []
        assert packet["final_text"] == "老师，双11 的价过了，手卡我重新做好再发您～"
        page.reload(timeout=10000)                                         # (round 3: its line says what is true)
        page.wait_for_timeout(1500)
        line = card.locator(".prm-handcards-line").inner_text()
        assert line == "过期的手卡没有附上：这条只发改过的话" and card.locator("img").count() == 0
        prm.service._handcards = False
        page.goto(f"{BASE_URL}/#/deals", timeout=10000)
        page.wait_for_timeout(1500)
        page.locator("button[aria-label='展开 小美']").click()
        page.wait_for_timeout(300)
        assert page.locator(".prm-handcards").count() == 0

    def test_deals_page_says_a_line_by_hand_in_a_group_takes_nothing_over_when_the_switch_is_on(self, page, prm):
        """群里亲手回话不转人工接管 (PRM_GROUP_KEEP_COPILOT, 2026-11-17): an opened deal's 「谁来回复」 hint says a line by hand
        takes the deal over for PRM_TAKEOVER_MIN; with the switch on (``group_keep_copilot`` of /api/prm) it adds that a
        line typed in a group the bot took over does not."""
        extra = "（在机器人接手的群里亲手打的不算：副驾驶照常开着，她等审的群草稿会带上你的话重写）"
        page.goto(f"{BASE_URL}/#/deals", timeout=10000)
        page.wait_for_timeout(1500)
        page.locator("button[aria-label='展开 小美']").click()
        page.wait_for_timeout(300)
        text = page.locator(".prm-deal").inner_text()
        assert "你用这个微信号亲手回了达人，会自动切到人工接管 120 分钟。" in text and extra not in text
        prm.service._group_keep_copilot = True
        try:
            page.reload(timeout=10000)
            page.wait_for_timeout(1500)
            page.locator("button[aria-label='展开 小美']").click()
            page.wait_for_timeout(300)
            assert f"会自动切到人工接管 120 分钟{extra}。" in page.locator(".prm-deal").inner_text()
        finally:
            prm.service._group_keep_copilot = False

    def test_deals_page_edits_saves_and_shows_the_draft_note(self, page, prm):
        """起草备注 (2026-10-31): an opened deal shows its note (none yet) with the hint; 「写备注」 opens the field, 「保存」
        keeps it through the deal action (its lines, as the bot keeps them) and her next draft job carries it; more than
        300 characters, or the bot refusing, says why right there and keeps nothing; saved empty, it is cleared."""
        from src.prm.service import SETTLE_SEC

        store = prm.service.store
        page.goto(f"{BASE_URL}/#/deals", timeout=10000)
        page.wait_for_timeout(1500)
        page.locator("button[aria-label='展开 小美']").click()
        page.wait_for_timeout(300)
        block = page.locator(".prm-draft-note")
        text = block.inner_text()
        assert "起草备注" in text and "（没有）" in text
        assert "写给 Mac 起草时看的，比如她签名里的要求：直接发链接和 brief、不接语音" in text
        hint = "寄样单里没对过图的那顶不在备注里确认：对过图后，在控制台这份草稿上点这顶旁边的「对过图了」"
        assert hint not in text and block.locator(".prm-confirm-hint").count() == 0   # (PRM_DRAFT_CONTEXT off: review C-8)
        prm.service._draft_context = True
        page.reload(timeout=10000)
        page.wait_for_timeout(1500)
        page.locator("button[aria-label='展开 小美']").click()
        page.wait_for_timeout(300)
        block = page.locator(".prm-draft-note")
        assert hint in block.inner_text()                                    # (on: the hint)
        prm.service._draft_context = False
        block.locator("button:has-text('写备注')").click()
        field = block.locator("textarea[aria-label='小美 的起草备注']")
        field.fill("长" * 301)
        assert "301/300 字" in block.inner_text()
        block.locator("button:has-text('保存')").click()
        page.wait_for_timeout(500)
        assert "起草备注最多 300 个字（现在 301 个）" in block.inner_text() and store.deal(1)["draft_note"] == ""
        field.fill("直接发链接和brief，感兴趣的会回复！\n勿催视频，不接语音")
        block.locator("button:has-text('保存')").click()
        page.wait_for_timeout(1500)
        kept = "直接发链接和brief，感兴趣的会回复！\n勿催视频，不接语音"
        assert store.deal(1)["draft_note"] == kept
        assert kept in block.inner_text() and block.locator("textarea").count() == 0
        assert "改起草备注" in page.locator(".prm-deal").inner_text()            # the deal's record
        prm.service.handle({"chat_id": "wxid_creator01", "sender_id": "wxid_creator01", "content": "佣金多少",
                            "msg_type": 1, "is_group": False, "timestamp": prm.clock.now})
        prm.clock.now += SETTLE_SEC + 1
        assert prm.relay.next_job(0, ("prm",))["meta"]["note"] == kept
        # the bot says no: said in the field, the note kept as it was
        prm.service.set_draft_note = lambda *a, **k: {"ok": False, "error": "测试：现在不能改"}
        block.locator("button:has-text('改备注')").click()
        block.locator("textarea[aria-label='小美 的起草备注']").fill("")
        block.locator("button:has-text('保存')").click()
        page.wait_for_timeout(800)
        assert "测试：现在不能改" in block.inner_text() and store.deal(1)["draft_note"] == kept
        del prm.service.set_draft_note
        block.locator("button:has-text('保存')").click()                    # saved empty: cleared
        page.wait_for_timeout(1500)
        assert store.deal(1)["draft_note"] == "" and "（没有）" in block.inner_text()

    def test_deals_page_makes_a_three_party_group_after_asking_and_tries_one_first(self, page, prm):
        """三方群 (src/prm/three_party.py, 2026-10-30): with PRM_GROUP_WITH set, a deal has 「拉三方群」 and 「先试一下」; the
        group is made only after the confirmation, which names who goes in and the suggested name; made, the deal
        shows it with 「复制群名」; 「群已经不在了」 takes it back; one the bot is unsure of asks 「建好了 / 没建成」.
        Every name is made up."""
        from types import SimpleNamespace
        from test_prm_three_party_chat import Watching
        from test_three_party import Admin, Auto
        from src.prm.three_party import ThreeParty

        service = prm.service
        service.three_party = ThreeParty(service.store, SimpleNamespace(prm_group_with="老板测试",
                                                                         prm_friend_add_brand="品牌测试"))
        backend = Watching()                                              # (a backend that reads groups: 三方群里的话)
        admin = Admin(backend)
        service.three_party.attach(admin, Auto(), backend)
        service.three_party.spawn = lambda fn: fn()
        service.three_party._sleep = lambda s: None
        deal_id = service.store.deal_of(service.store.party_by_wxid("wxid_creator01")["id"])["id"]
        page.goto(f"{BASE_URL}/#/deals", timeout=10000)
        page.wait_for_timeout(1500)
        page.locator("button[aria-label='展开 小美']").click()
        page.wait_for_timeout(300)
        block = page.locator(".prm-group")
        assert "勾上她和 老板测试" not in block.inner_text() and "老板测试" in block.inner_text()
        block.locator("button:has-text('先试一下')").click()
        page.wait_for_timeout(1200)
        assert admin.calls == [(["小美测试", "老板测试"], True)]
        assert "试过：" in block.inner_text()
        block.locator("button:has-text('拉三方群')").click()
        page.wait_for_timeout(300)
        dialog = page.locator(".dialog, [role='dialog']").last
        text = dialog.inner_text()
        assert "老板测试" in text and "「品牌测试×小美」" in text and "不会自动重试" in text
        assert len(admin.calls) == 1                                      # nothing before the confirmation
        dialog.locator("button:has-text('拉群')").click()
        page.wait_for_timeout(1500)
        assert admin.calls[-1] == (["小美测试", "老板测试"], False)
        text = block.inner_text()
        assert "三方群已建好" in text and "「品牌测试×小美」" in text and block.locator("button:has-text('复制群名')").count() == 1
        assert "机器人在读这个群（只读，不在群里说话）：群里谁说了什么，会交给她私聊的草稿" in text
        assert block.locator("button:has-text('拉三方群')").count() == 0
        block.locator("button:has-text('群已经不在了')").click()
        page.wait_for_timeout(1200)
        assert block.locator("button:has-text('拉三方群')").count() == 1
        service.store.update_deal(deal_id, None, three_party={"state": "unsure", "at": prm.clock.now,
                                                             "why": "点了「完成」以后「发起群聊」窗口还在"})
        page.reload(timeout=10000)
        page.wait_for_timeout(1500)
        page.locator("button[aria-label='展开 小美']").click()
        page.wait_for_timeout(300)
        block = page.locator(".prm-group")
        assert "不确定建没建成：点了「完成」以后「发起群聊」窗口还在" in block.inner_text()
        block.locator("button:has-text('建好了')").click()
        page.wait_for_timeout(1200)
        assert "三方群已建好" in block.inner_text() and "手动标的" in block.inner_text()
        assert "机器人不知道这是哪个群（手动标的），读不到群里的话" in block.inner_text() and "起草备注" in block.inner_text()
        assert service.store.deal(deal_id)["three_party"]["state"] == "created"

    def test_deals_page_runs_a_deal_stage_mode_waybill_and_numbers(self, page, prm):
        store = prm.service.store
        page.goto(f"{BASE_URL}/#/deals", timeout=10000)
        page.wait_for_timeout(1500)
        page.locator("button[aria-label='展开 小美']").click()
        page.wait_for_timeout(300)
        detail = page.locator(".prm-deal")
        text = detail.inner_text()
        for expected in ("谁来回复", "副驾驶：Mac 起草", "寄样", "还没有运单号", "号码", "显示完整号码"):
            assert expected in text
        assert "13812345678" not in page.inner_text("body")
        # the AI's stage, then a person takes the chat and gives it back
        detail.locator("button:has-text('采纳 AI 建议：收集收件信息')").click()
        page.wait_for_timeout(1200)
        assert store.deal(1)["stage"] == "address"
        assert detail.locator("select[aria-label='小美 的阶段']").input_value() == "address"
        detail.locator("[aria-label='小美 的模式'] button:has-text('人工接管')").click()
        page.wait_for_timeout(1200)
        assert store.deal(1)["mode"] == "human" and "人工接管中" in detail.inner_text()
        detail.locator("button:has-text('恢复副驾驶')").click()
        page.wait_for_timeout(1200)
        assert store.deal(1)["mode"] == "copilot"
        # a waybill: the shipping notice waits in 待审批; then the parcel moves
        detail.locator("input[aria-label='小美 的快递公司']").fill("顺丰")
        detail.locator("input[aria-label='小美 的运单号']").fill("SF1234567890123")
        detail.locator("button:has-text('填运单号并起草发货通知')").click()
        page.wait_for_timeout(1500)
        assert store.latest_shipment(1)["waybill"] == "SF1234567890123" and store.deal(1)["stage"] == "shipped"
        assert "SF1234567890123 · 已寄出" in detail.inner_text()
        detail.locator("select[aria-label='小美 的物流状态']").select_option("delivered")
        detail.locator("button:has-text('更新物流')").click()
        page.wait_for_timeout(1500)
        text = detail.inner_text()
        assert store.deal(1)["delivered_at"] and "后自动清除收件信息" in text and "已签收" in text
        assert "控制台 更新物流：SF1234567890123 已签收" in text
        # the full number, written down; and hidden again
        detail.locator("button:has-text('显示完整号码')").click()
        page.wait_for_timeout(800)
        assert "〈手机1〉 13812345678" in detail.inner_text()
        assert [e["kind"] for e in store.events(1, limit=1)] == ["reveal"]
        detail.locator("button:has-text('隐藏')").click()
        assert "13812345678" not in page.inner_text("body")
        page.goto(f"{BASE_URL}/#/review", timeout=10000)
        page.wait_for_timeout(1500)
        notice = page.locator(".prm-draft", has_text="寄出、物流通知")
        assert "系统里的运单号：SF1234567890123" in notice.inner_text() and "系统生成" in notice.inner_text()

    def test_review_page_marks_a_sent_message_wrong_and_shows_the_gates(self, page, prm):
        assert prm.service.decide(2, "send")["ok"]
        prm.service.send_approved()
        page.goto(f"{BASE_URL}/#/review", timeout=10000)
        page.wait_for_timeout(1500)
        gates = page.locator(".prm-gates").inner_text()
        for expected in ("自动发送门槛", "收件信息复述", "先审后发", "29/30", "一直先审"):
            assert expected in gates
        recent = page.locator(".prm-recent")
        assert "已发出 · 未确认" in recent.inner_text()
        recent.locator("button:has-text('标为发错了')").click()
        page.wait_for_timeout(300)
        page.locator("[role=dialog] button:has-text('标为发错了')").click()
        page.wait_for_timeout(1500)
        assert prm.service.store.packet(2)["wrong"] is True
        assert "发错了" in recent.inner_text() and "标为发错了" not in recent.inner_text()
        assert [e["kind"] for e in prm.service.store.events(1, limit=1)] == ["wrong"]

    def test_review_page_switches_auto_mode_on_after_asking_and_off_with_one_press(self, page, prm):
        """自动模式 (2026-10-30): the switch at the top of 待审批 asks first and says what happens; on, 待审批 and 合作单 say
        since when, the night status line says it is what applies, the draft waiting already still waits, and what it
        sent by itself is tagged 自动模式发出 (its 标为发错了 says so); off is one press, no question."""
        import json as _json
        import time as _time
        from src.prm.service import SETTLE_SEC

        page.goto(f"{BASE_URL}/#/review", timeout=10000)
        bar = page.locator(".prm-auto")
        bar.get_by_text("自动模式关着").wait_for()
        bar.locator("button:has-text('打开自动模式')").click()
        dialog = page.locator("[role=dialog]")
        text = dialog.inner_text()
        for expected in ("打开自动模式？", "不经你审批直接发出", "拿不准的只回一句过渡的话",
                         "投诉、平台动作、新好友的第一份草稿、开场白", "再按一下「关掉自动模式」就关掉"):
            assert expected in text
        dialog.locator("button:has-text('再想想')").click()
        dialog.wait_for(state="detached")
        assert prm.service.auto_mode["on"] is False                           # nothing until it is confirmed
        bar.locator("button:has-text('打开自动模式')").click()
        dialog.locator("button:has-text('打开自动模式')").click()
        since = _time.strftime("%H:%M", _time.localtime(prm.clock.now))
        bar.get_by_text(f"自动模式开着（{since} 打开）").wait_for()
        assert prm.service.auto_mode["on"] is True and bar.locator("button:has-text('关掉自动模式')").count() == 1
        assert "下班时段自动回复：关着（自动模式开着，照下班时段的规则自动发）" in page.locator(".prm-gates").inner_text()
        assert prm.service.store.packet(2)["status"] == "pending"              # the draft waiting already still waits
        # her next message is drafted in 自动模式 and goes out by itself
        prm.service.handle({"chat_id": "wxid_creator01", "sender_id": "wxid_creator01", "content": "好的谢谢",
                            "msg_type": 1, "is_group": False, "timestamp": prm.clock.now})
        prm.clock.now += SETTLE_SEC + 1
        job = prm.relay.next_job(0, ("prm",))
        assert job["meta"]["night"]["auto"] is True
        draft = {"intent": "道谢", "slots": {}, "stage_proposal": "", "message_kind": "greeting",
                 "reply_draft": "不客气呀～有事随时找我哈", "attachments_to_send": [], "needs_attention": False,
                 "reason": "kb/合作政策.md"}
        prm.relay.finish(job["id"], {"ok": True, "text": _json.dumps(draft, ensure_ascii=False)})
        prm.relay.tick()
        assert prm.service.send_approved() == 1 and prm.sent[-1] == ("wxid_creator01", "不客气呀～有事随时找我哈")
        page.reload()
        row = page.locator(".prm-recent tr", has_text="不客气呀")
        row.locator(".tag", has_text="自动模式发出").wait_for()
        assert "夜间自动发出" not in page.locator(".prm-recent").inner_text()
        row.locator("button:has-text('标为发错了')").click()
        assert "这条是自动模式自动发出的" in dialog.inner_text()
        dialog.locator("button:has-text('不标')").click()
        dialog.wait_for(state="detached")
        # 合作单 says it is on too
        page.goto(f"{BASE_URL}/#/deals", timeout=10000)
        page.locator(".prm-auto-note").get_by_text(f"自动模式开着（{since} 打开）").wait_for()
        # off: one press, no question
        page.goto(f"{BASE_URL}/#/review", timeout=10000)
        bar.locator("button:has-text('关掉自动模式')").click()
        bar.get_by_text("自动模式关着").wait_for()
        assert dialog.count() == 0 and prm.service.auto_mode["on"] is False


    @pytest.fixture
    def night(self):
        """A running PRM service at 21:30 (this machine's clock) with the 下班时段 18:00-09:00 on: a flagged draft went
        out as one holding line, a plain 20% one went out, a 30% one waits."""
        import json as _json
        import time as _time
        from types import SimpleNamespace
        from src.prm.service import SETTLE_SEC, PrmService
        from src.prm.store import PrmStore
        from src.relay.service import ClaudeRelay
        from src.relay.store import RelayStore
        from src.web import server as web_server

        class Clock:
            now = _time.mktime((2026, 10, 29, 21, 30, 0, 0, 0, -1))

            def __call__(self):
                return self.now

        clock = Clock()
        cfg = SimpleNamespace(
            claude_relay="on", claude_relay_token="t" * 32, claude_relay_host="127.0.0.1", claude_relay_port=0,
            claude_relay_prefix="cc", claude_relay_wxids=[], claude_relay_db=":memory:",
            claude_relay_max_chars=1500, admin_wxid="wxid_admin", prm_copilot="on", prm_db=":memory:",
            prm_night_auto_hours="18:00-09:00",
        )
        sent = []
        relay = ClaudeRelay(cfg, store=RelayStore(":memory:"), clock=clock)
        service = PrmService(cfg, relay, store=PrmStore(":memory:"), clock=clock,
                             send=lambda c, t: sent.append((c, t)) or True, send_file=lambda c, p: True)
        service.register("wxid_creator01", "小美", "测试达人")
        line = "好呀～您的意向我都记下啦！明早我第一时间拉个小群，一起跟您敲定选款和寄样细节哈！"
        for text, more in (("好呀，可以寄来看看", {"reply_draft": line, "needs_attention": True,
                                                   "reason": "已进入寄样阶段，请运营拉三方群"}),
                           ("佣金多少呀", {"reply_draft": "我们达人合作的佣金是 20%～", "message_kind": "money"}),
                           ("能给 30% 吗", {"reply_draft": "可以给到 30%～", "message_kind": "money"})):
            service.handle({"chat_id": "wxid_creator01", "sender_id": "wxid_creator01", "content": text,
                            "msg_type": 1, "is_group": False, "timestamp": clock.now})
            clock.now += SETTLE_SEC + 1
            job = relay.next_job(0, ("prm",))
            draft = {"intent": "问合作", "slots": {}, "stage_proposal": "", "message_kind": "other",
                     "attachments_to_send": [], "needs_attention": False, "reason": "kb/合作政策.md", **more}
            relay.finish(job["id"], {"ok": True, "text": _json.dumps(draft, ensure_ascii=False)})
            relay.tick()
            service.send_approved()
        web_server.register_prm(service)
        yield SimpleNamespace(service=service, sent=sent, relay=relay, clock=clock)
        web_server.register_prm(None)
        relay.stop()

    def test_review_page_shows_the_night_window_its_sends_and_the_notice_until_seen_to(self, page, night):
        page.goto(f"{BASE_URL}/#/review", timeout=10000)
        page.get_by_text("下班时段自动回复：18:00–09:00（现在是下班时段）").wait_for()
        alerts = page.locator(".prm-night-alerts").inner_text()
        assert "小美 · 夜间自动回了过渡的话（#1）" in alerts and "要注意：已进入寄样阶段，请运营拉三方群" in alerts
        recent = page.locator(".prm-recent")
        assert recent.inner_text().count("夜间自动发出") == 2 and "要注意" in recent.inner_text()
        waiting = page.locator(".prm-draft", has_text="可以给到 30%").inner_text()
        assert "夜间没有自动发：说到了「30%」（超过 25%）" in waiting
        assert [t for _, t in night.sent] == ["好呀～您的意向我都记下啦！明早我第一时间拉个小群，一起跟您敲定选款和寄样细节哈！",
                                              "我们达人合作的佣金是 20%～"]
        page.locator(".prm-night-alerts button:has-text('已处理')").click()
        page.locator(".prm-night-alerts").wait_for(state="detached")
        assert night.service.store.deal(1)["attention"] == ""
        assert night.service.store.events(1, limit=1)[0]["kind"] == "night_done"
        recent.locator("tr", has_text="佣金是 20%").locator("button:has-text('标为发错了')").click()
        dialog = page.locator("[role=dialog]")
        assert "这条是下班时段自动发出的" in dialog.inner_text()
        dialog.locator("button:has-text('标为发错了')").click()
        page.wait_for_timeout(1500)
        assert night.service.store.packet(2)["wrong"] is True
        assert night.service.store.events(1, limit=1)[0]["detail"]["night"] is True

    @pytest.fixture
    def opening_auto(self):
        """A running PRM service with PRM_OPENING_AUTO_MIN=30, by day (2026-11-02): 小红's 开场白 went out by itself after
        its 30 minutes; 小美's waits with its time; 小青's says 包邮 and waits for a person."""
        import json as _json
        import time as _time
        from types import SimpleNamespace
        from src.prm.service import OPENING_AUTO_GRACE_SEC, SETTLE_SEC, PrmService
        from src.prm.store import PrmStore
        from src.relay.service import ClaudeRelay
        from src.relay.store import RelayStore
        from src.web import server as web_server

        class Clock:
            # today at 12:00 (the page shows the time alone for today; real time minus 3 hours was yesterday before 03:00)
            now = _time.mktime(_time.localtime()[:3] + (12, 0, 0, 0, 0, -1))

            def __call__(self):
                return self.now

        clock = Clock()
        cfg = SimpleNamespace(
            claude_relay="on", claude_relay_token="t" * 32, claude_relay_host="127.0.0.1", claude_relay_port=0,
            claude_relay_prefix="cc", claude_relay_wxids=[], claude_relay_db=":memory:",
            claude_relay_max_chars=1500, admin_wxid="wxid_admin", prm_copilot="on", prm_db=":memory:",
            prm_opening_auto_min=30,
        )
        sent = []
        relay = ClaudeRelay(cfg, store=RelayStore(":memory:"), clock=clock)
        service = PrmService(cfg, relay, store=PrmStore(":memory:"), clock=clock,
                             send=lambda c, t: sent.append((c, t)) or True, send_file=lambda c, p: True)

        def opening(wxid, name, text):
            party = service.register(wxid, name, "测试达人")
            party = service.store.party_by_wxid(wxid)
            assert service.ask_opening(service.store.deal_of(party["id"])["id"])["ok"]
            clock.now += SETTLE_SEC + 1
            job = relay.next_job(0, ("prm",))
            draft = {"intent": "开场白", "slots": {}, "stage_proposal": "", "message_kind": "greeting", "reply_draft": text,
                     "attachments_to_send": [], "needs_attention": False, "reason": "kb/合作政策.md 场景 A"}
            relay.finish(job["id"], {"ok": True, "text": _json.dumps(draft, ensure_ascii=False)})
            relay.tick()

        opening("wxid_creator03", "小红", "你好呀～我是 ACE7CN 的运营，有兴趣了解一下我们家的帽子吗？")
        clock.now += 30 * 60 + OPENING_AUTO_GRACE_SEC
        assert service.send_due_openings() == 1 and service.send_approved() == 1
        opening("wxid_creator01", "小美", "你好呀～我是 ACE7CN 的运营，先发几款当季现货给你看看～")
        opening("wxid_creator02", "小青", "你好呀～我们家帽子都包邮哦～")
        web_server.register_prm(service)
        yield SimpleNamespace(service=service, sent=sent, relay=relay, clock=clock)
        web_server.register_prm(None)
        relay.stop()

    def test_review_page_says_when_a_first_line_goes_by_itself_and_why_one_waits(self, page, opening_auto):
        import time as _time

        waiting = next(p for p in opening_auto.service.store.packets(("pending",)) if "先发几款" in p["text"])
        when = _time.strftime("%H:%M", _time.localtime(waiting["meta"]["auto_at"]))
        page.goto(f"{BASE_URL}/#/review", timeout=10000)
        page.get_by_text("先发几款当季现货给你看看").wait_for()
        card = page.locator(".prm-draft", has_text="先发几款当季现货给你看看").inner_text()
        assert f"给新好友的第一句话：{when} 还没人处理就照原样自动发给她" in card
        held = page.locator(".prm-draft", has_text="都包邮哦").inner_text()
        assert "这份不会自动发，等你：说到了「包邮」" in held and "还没人处理就照原样自动发给她" not in held
        recent = page.locator(".prm-recent", has_text="有兴趣了解一下我们家的帽子吗")
        assert "开场白自动发出" in recent.inner_text()
        assert [t for _, t in opening_auto.sent] == ["你好呀～我是 ACE7CN 的运营，有兴趣了解一下我们家的帽子吗？"]
        # 自动模式's banner says first lines go too when the setting is on
        opening_auto.service.set_auto_mode(True)
        page.reload()
        page.locator(".prm-auto", has_text="自动模式开着（").wait_for()
        assert "新好友的第一份草稿、开场白满足条件也直接发；投诉、平台动作照旧等你。" in page.locator(".prm-auto").inner_text()

    # ── 加百应达人微信 (PRM_FRIEND_ADD, 功能 R): the 加微信 cards, the paste form, 登记达人's 抖音号 ───────────
    @staticmethod
    def _friend_adds_on(prm):
        """Switch 加百应达人微信 on for this in-memory service, a fake friend manager behind the real admin handler."""
        from types import SimpleNamespace
        from src.admin import AdminCommandHandler
        from src.prm.friend_adds import FriendAdds

        class Manager:                                  # (a 4.0 application window whose 「备注」 field OCR saw)
            def __init__(self):
                self.calls = []
                self.remarks = []

            def add_friend(self, keyword, message="", remark=""):
                self.calls.append((keyword, message))
                self.remarks.append(remark)
                return {"ok": True, "target": keyword, "message": f"已成功向「{keyword}」发送好友申请",
                        **({"remark_set": True} if remark else {})}

        manager = Manager()
        adds = FriendAdds(prm.service.store, SimpleNamespace(prm_friend_add="on"), clock=prm.clock,
                          register=prm.service.register, spawn=lambda fn: fn(), clear_clipboard=lambda text: False)
        adds.attach(AdminCommandHandler(friend_manager=manager), None, None)
        prm.service.friend_adds = adds
        prm.service.on_buyin_contact = adds.offer_from_buyin              # (the 百应 inbox's hook, as PrmService wires it)
        return adds, manager

    def test_review_page_adds_a_baiying_contact_once_after_its_confirmation(self, page, prm):
        adds, manager = self._friend_adds_on(prm)
        adds.paste("dy_demo01", "小鹿", {"wechat": "abcdefyz", "phone": "13800000000"})
        page.goto(f"{BASE_URL}/#/review", timeout=10000)
        page.wait_for_timeout(1500)
        card = page.locator(".prm-friend-add", has_text="小鹿")
        text = card.inner_text()
        for expected in ("加微信 · 小鹿", "抖音号 dy_demo01", "运营手动填的", "微信号 ab****yz", "手机 138****0000", "待确认",
                         "添加该达人微信", "我在手机上加了", "请她加我们", "不加"):
            assert expected in text, expected
        assert "今天控制台已加 0/10" in page.inner_text("body") and "abcdefyz" not in page.inner_text("body")
        assert card.locator("input[aria-label='#1 的附言']").input_value() == "您好，百应上联系您的～"
        remark = card.locator(".prm-remark").inner_text()                        # the remark, next to the greeting
        assert "备注：抖音-小鹿" in remark and "认出「备注」栏就填进去" in remark
        card.locator("button:has-text('显示完整')").click()                      # written down, this page only
        page.wait_for_timeout(800)
        assert "abcdefyz" in card.inner_text() and len(adds._store.friend_add(1)["reveals"]) == 1
        card.locator("button:has-text('隐藏')").click()
        card.locator("[aria-label='#1 用哪个加'] button:has-text('微信号')").click()
        card.locator("button:has-text('添加该达人微信')").click()
        page.wait_for_timeout(300)
        dialog = page.locator("[role=dialog]")
        said = dialog.inner_text()
        assert "搜索 ab****yz" in said and "不会自动重试" in said and "别动键盘鼠标" in said
        assert "附言：您好，百应上联系您的～；备注：抖音-小鹿" in said
        assert manager.calls == []                                               # nothing before 确定添加
        dialog.locator("button:has-text('确定添加')").click()
        page.wait_for_timeout(1500)
        assert manager.calls == [("abcdefyz", "您好，百应上联系您的～")] and manager.remarks == ["抖音-小鹿"]
        assert adds._store.friend_add(1)["state"] == "requested"
        text = page.locator(".prm-friend-add", has_text="小鹿").inner_text()
        assert "已发申请" in text and "她已经通过了，我来选是哪个聊天" in text and "添加该达人微信" not in text
        assert "备注：抖音-小鹿（已填进好友申请）" in text
        assert "今天控制台已加 1/10" in page.inner_text("body")

    def test_review_page_drops_a_contact_after_asking_and_links_another_to_her_chat(self, page, prm):
        adds, manager = self._friend_adds_on(prm)
        adds.paste("dy_demo01", "小鹿", {"wechat": "abcdefyz"})
        adds.paste("dy_demo02", "小青", {"phone": "13900000000"})
        adds.confirm(2)                                                          # (sent: waits for her)
        page.context.grant_permissions(["clipboard-read", "clipboard-write"])
        page.goto(f"{BASE_URL}/#/review", timeout=10000)
        page.wait_for_timeout(1500)
        page.locator(".prm-friend-add", has_text="小鹿").locator("button:has-text('不加')").click()
        page.wait_for_timeout(300)
        assert "号码会马上清除" in page.locator("[role=dialog]").inner_text()
        page.locator("[role=dialog] button:has-text('不加')").click()
        page.wait_for_timeout(1500)
        assert adds._store.friend_add(1)["state"] == "dropped" and adds._store.friend_add(1)["wechat"] == ""
        assert page.locator(".prm-friend-add", has_text="小鹿").count() == 0
        page.locator(".prm-friend-add", has_text="小青").locator("button:has-text('她已经通过了，我来选是哪个聊天')").click()
        page.wait_for_timeout(300)
        dialog = page.locator("[role=dialog]")
        assert "dy_demo02" in dialog.inner_text()
        dialog.locator("input[aria-label='#2 关联的 wxid']").fill("wxid_xiaoqing")
        dialog.locator("button:has-text('是她，登记并关联')").click()
        page.wait_for_timeout(1500)
        party = prm.service.store.party_by_wxid("wxid_xiaoqing")
        assert party["name"] == "小青" and adds._store.friend_add(2)["state"] == "linked"
        assert [l["account"] for l in prm.service.store.creator_links(party["id"])] == ["dy_demo02"]
        # a chat picked by hand (how she came is not known): the card stays and suggests her remark on the phone
        card = page.locator(".prm-friend-add", has_text="小青")
        assert "已登记并关联" in card.inner_text()
        assert "建议在手机微信里给她设备注：抖音-小青" in card.locator(".prm-remark-hint").inner_text()
        card.locator("button:has-text('复制备注')").click()
        page.wait_for_timeout(500)
        assert page.evaluate("navigator.clipboard.readText()") == "抖音-小青"
        card.locator("button:has-text('备注设好了')").click()
        page.wait_for_timeout(1500)
        assert adds._store.friend_add(2)["remark_set"] is True
        assert page.locator(".prm-friend-add").count() == 0 and len(manager.calls) == 1

    def test_deals_page_pastes_a_contact_and_registers_a_creator_with_her_douyin_id(self, page, prm):
        adds, _ = self._friend_adds_on(prm)
        page.goto(f"{BASE_URL}/#/deals", timeout=10000)
        page.wait_for_timeout(1500)
        form = page.locator(".prm-friend-paste")
        assert "手动登记百应达人留的联系方式" in form.inner_text() and "可能记一次「查看」" in form.inner_text()
        assert form.locator("button:has-text('记下来')").is_disabled()          # the 抖音号 is required
        form.locator("input[aria-label='百应达人的抖音号']").fill("有中文")
        form.locator("button:has-text('记下来')").click()
        page.wait_for_timeout(800)
        assert "要填她的抖音号" in page.inner_text("body") and adds._store.friend_adds() == []
        form.locator("input[aria-label='百应达人的抖音号']").fill("dy_demo03")
        form.locator("input[aria-label='她留的微信号']").fill("1abc")
        form.locator("button:has-text('记下来')").click()
        page.wait_for_timeout(800)
        assert "字母开头" in page.inner_text("body") and adds._store.friend_adds() == []
        form.locator("input[aria-label='她留的微信号']").fill("abcdefgh")
        form.locator("input[aria-label='百应昵称']").fill("小白")
        form.locator("button:has-text('记下来')").click()
        page.wait_for_timeout(1200)
        [record] = adds._store.friend_adds()
        assert (record["aweme_id"], record["nickname"], record["wechat"], record["state"]) == (
            "dy_demo03", "小白", "abcdefgh", "offered")
        assert "到「待审批 › 加微信」确认添加" in page.inner_text("body")
        self._unfold(page, "登记达人")
        register = page.locator(".prm-register")
        register.locator("input[aria-label='达人 wxid']").fill("wxid_xiaohua")
        register.locator("input[aria-label='称呼']").fill("小花")
        register.locator("input[aria-label='达人抖音号（可选）']").fill("dy_demo05")
        register.locator("button:has-text('登记')").click()
        page.wait_for_timeout(1500)
        party = prm.service.store.party_by_wxid("wxid_xiaohua")
        assert [(l["account"], l["source"]) for l in prm.service.store.creator_links(party["id"])] == [("dy_demo05", "register")]
        self._fresh(page)
        page.locator("button[aria-label='展开 小花']").click()
        page.wait_for_timeout(500)
        detail = page.locator(".prm-deal")
        assert "登记时填的：抖音号 dy_demo05" in detail.inner_text()
        detail.locator(".prm-links button:has-text('取消关联')").click()
        page.wait_for_timeout(1500)
        assert prm.service.store.creator_links(party["id"]) == []

    def test_review_page_shows_who_may_be_her_and_only_an_operator_links_her(self, page, prm, tmp_path):
        """功能 R step 5: a new friend that fits a record is shown on its card (how sure, why); 不是她 clears it;
        是她，登记并关联 registers her; 登记达人's list marks the new friend and 选这个 brings her 抖音号."""
        from src.wechat.new_friends import NewFriendService, NewFriendStore
        from src.web import server as web_server

        adds, _ = self._friend_adds_on(prm)
        adds.paste("dy_demo01", "小鹿", {"wechat": "abcdefyz"})
        adds.confirm(1)
        now = prm.clock.now
        store = NewFriendStore(str(tmp_path / "messages.db"))
        for wxid, name in (("wxid_wrong01", "路人甲"), ("wxid_xiaolu", "小鹿🌸")):
            store.add(wxid=wxid, name=name, remark="", how="requested", kind="requested", added_at=now, verify_from=None,
                      verify_text="", found_at=now)
        web_server.register_new_friends(NewFriendService(object(), store, clock=prm.clock))
        try:
            adds.on_new_friend({"wxid": "wxid_wrong01", "name": "路人甲", "how": "requested", "own_greeting": "",
                                "added_at": now})
            page.goto(f"{BASE_URL}/#/review", timeout=10000)
            page.wait_for_timeout(1500)
            card = page.locator(".prm-friend-add", has_text="小鹿")
            note = card.locator(".prm-candidate").inner_text()
            assert "新好友「路人甲」" in note and "很可能是她" in note and "只有这一条在等她通过" in note
            card.locator(".prm-candidate button:has-text('不是她')").click()
            page.wait_for_timeout(1200)
            assert adds._store.friend_add(1)["rejected"] == ["wxid_wrong01"] and card.locator(".prm-candidate").count() == 0
            assert prm.service.store.parties()[1:] == []                  # nobody registered by itself
            adds.on_new_friend({"wxid": "wxid_xiaolu", "name": "小鹿🌸", "how": "requested",
                                "own_greeting": "您好，百应上联系您的～", "added_at": now + 5})
            page.goto(f"{BASE_URL}/#/deals", timeout=10000)
            page.wait_for_timeout(1500)
            self._unfold(page, "登记达人")
            row = page.locator(".prm-new-friend", has_text="wxid_xiaolu")
            assert "确定是她：百应的小鹿（#1）" in row.inner_text()
            row.locator("button:has-text('选这个')").click()
            assert page.locator("input[aria-label='达人抖音号（可选）']").input_value() == "dy_demo01"
            page.goto(f"{BASE_URL}/#/review", timeout=10000)
            page.wait_for_timeout(1500)
            card = page.locator(".prm-friend-add", has_text="小鹿")
            assert "确定是她" in card.locator(".prm-candidate").inner_text()
            card.locator(".prm-candidate button:has-text('是她，登记并关联')").click()
            page.wait_for_timeout(1500)
            party = prm.service.store.party_by_wxid("wxid_xiaolu")
            assert party["name"] == "小鹿" and adds._store.friend_add(1)["state"] == "linked"
            assert [l["account"] for l in prm.service.store.creator_links(party["id"])] == ["dy_demo01"]
            assert adds._store.friend_add(1)["remark_set"] is True       # she accepted our request, which had it
            assert page.locator(".prm-friend-add").count() == 0          # (so nothing to set on the phone)
        finally:
            web_server.register_new_friends(None)

    def test_with_the_switch_off_the_pages_have_nothing_of_it(self, page, prm):
        page.goto(f"{BASE_URL}/#/deals", timeout=10000)
        page.wait_for_timeout(1500)
        assert page.locator(".prm-friend-paste").count() == 0
        assert page.locator("input[aria-label='达人抖音号（可选）']").count() == 0
        page.goto(f"{BASE_URL}/#/review", timeout=10000)
        page.wait_for_timeout(1500)
        assert page.locator(".prm-friend-adds").count() == 0

    def test_review_page_says_who_left_a_contact_and_the_baiying_draft_names_its_record(self, page, prm):
        """加百应达人微信第 7 步：「待审批」页百应那一行说没登记的达人里有几位留了联系方式（见下面的「加微信」），我们邀约的
        达人发的联系方式卡片成了一张加微信卡；百应草稿卡上说这个会话留过的联系方式是哪一条加微信、到哪一步了；完整号码哪儿都
        不显示；草稿排在加微信卡上面（2026-11-05）。号码、抖音号、名字都是编的。"""
        import json as _json
        from src.prm import platforms
        from src.prm.service import BUYIN_SYNC_CHAT

        self._friend_adds_on(prm)
        service, relay, clock = prm.service, prm.relay, prm.clock
        service._buyin_sec = 600                                     # PRM_BUYIN_SYNC_MIN=10
        service.creator_directory = lambda: [{"wxid": "wxid_creator01", "platform": "DY", "platform_no": "xiaomei_dy",
                                              "platform_uid": ""}]
        # she left her card in 百应 before she was registered, and was linked since
        early, _ = service.store.add_friend_add(state="linked", now=clock.now, source="buyin_card",
                                                conversation_id="conv_reg", message_id="r0", aweme_id="xiaomei_dy",
                                                nickname="小美的抖音", masked={"wechat": "zq****83"})
        relay.submit(BUYIN_SYNC_CHAT, BUYIN_SYNC_CHAT, "读抖音百应私信（精选联盟）", kind="prm",
                     meta={"op": "buyin_inbox"}, fresh=True, input_closed=True)
        poll = relay.next_job(0, ("prm",))
        card = {"wechat": "zq_test_wx_83", "phone": "13700001234"}
        convs = [platforms.im_conversation(c) for c in (
            {"conversationId": "conv_inv", "creator": {"buyinId": "1777000000000000042", "awemeId": "invited_test_dy",
                                                       "nickname": "邀约的测试达人"},
             "invited": {"aweme_id": "invited_test_dy", "invited_at": "2026-10-29T15:00:00+08:00",
                         "plan_id": "PTEST-plan-0001"},
             "messages": [{"id": "i1", "at": clock.now, "from": "creator", "kind": "contact", "contact": card}]},
            {"conversationId": "conv_reg", "creator": {"awemeId": "xiaomei_dy", "nickname": "小美的抖音"},
             "messages": [{"id": "r1", "at": clock.now, "from": "creator", "text": "样品什么时候到？"}]})]
        relay.finish(poll["id"], {"ok": True, "text": _json.dumps(platforms.im_result(conversations=convs),
                                                                   ensure_ascii=False)})
        relay.tick()
        job = relay.next_job(0, ("prm",))
        assert job["meta"]["channel"] == "buyin" and job["meta"]["creator"]["douyin_ids"] == ["xiaomei_dy"]
        d = {"intent": "问样品", "slots": {}, "stage_proposal": "", "message_kind": "faq", "reply_draft": "这两天就到哦",
             "attachments_to_send": [], "needs_attention": False, "reason": "kb/合作政策.md"}
        relay.finish(job["id"], {"ok": True, "text": _json.dumps(d, ensure_ascii=False)})
        relay.tick()
        page.goto(f"{BASE_URL}/#/review", timeout=10000)
        page.wait_for_timeout(1500)
        text = page.inner_text("body")
        for expected in ("百应里有 1 位没登记的达人发了消息", "其中 1 位留了联系方式，见下面的「加微信」",
                         "加微信 · 邀约的测试达人", "微信号 zq****83", "手机 137****1234"):
            assert expected in text, expected
        draft = page.locator(".prm-buyin", has_text="样品什么时候到")
        assert (f"她在这个会话里留了联系方式（微信号 zq****83）→「加微信 #{early['id']}」：已登记并关联"
                in draft.inner_text())
        # the drafts first, the 加微信 cards under them (2026-11-05: the user scrolled past them to reach the drafts)
        assert draft.bounding_box()["y"] < page.locator(".prm-friend-adds").bounding_box()["y"]
        assert "zq_test_wx_83" not in text and "13700001234" not in text

    def test_review_page_says_which_hand_made_sample_orders_shipped_until_seen(self, page, prm):
        """手动建的寄样单（2026-11-05）：发了货、运单号没填进任何合作单的，「待审批」顶上一行（单号、快递和运单号、谁、
        为什么），「复制运单号」，「知道了」以后不再出现；查不了手动建的单时顶上说为什么。号码、名字都是编的。"""
        from src.prm.service import HAND_PROBLEMS

        store, now = prm.service.store, prm.clock.now
        store.add_hand_sample("YP2611050000009", platform="DY", account="test_daren_09", nickname="测试达人九",
                              applied_at=now - 86400, status="SENT", state="waiting", now=now)
        store.update_hand_sample("YP2611050000009", now, state="listed", why="没登记的达人", carrier="顺丰速运_电商",
                                 waybill="SF0000000009", sent_at=now - 600)
        prm.service._sample_sync_sec = 3600
        prm.service._hand_problem = HAND_PROBLEMS["old_worker"]
        page.goto(f"{BASE_URL}/#/review", timeout=10000)
        page.wait_for_timeout(1500)
        line = page.locator(".prm-hand-samples .banner", has_text="YP2611050000009")
        text = line.inner_text()
        assert "寄样单 YP2611050000009 已发货：顺丰速运_电商 SF0000000009" in text, text
        assert "测试达人九 · 抖音：没登记的达人" in text and "手动建的寄样单" in text
        assert "复制运单号" in text and "知道了" in text
        assert "Mac 上的 worker 还是旧版本" in page.inner_text("body")
        # (at the top: above the drafts)
        draft = page.locator(".prm-draft").first
        assert line.bounding_box()["y"] < draft.bounding_box()["y"]
        line.locator("button:has-text('知道了')").click()
        page.wait_for_timeout(1200)
        assert page.locator(".prm-hand-samples").count() == 0
        assert store.hand_sample("YP2611050000009")["dismissed_at"] is not None

    # ── 老板拉的群 (PRM_BOSS_GROUPS, 功能 U): the fields the PRM side adds to /api/prm (``boss_groups``, a packet's
    # ``channel`` "group" / ``group_name``, ``source`` "boss_group", ``three_party.by`` "boss") and its two POSTs are
    # served here by interception; everything else is the running in-memory service. Names and ids are made up. ──────
    @staticmethod
    def _serve_prm(page, change):
        """GET /api/prm as the running service answers it, then changed in place by ``change(state)``."""
        def answer(route):
            response = route.fetch()
            state = response.json()
            change(state)
            route.fulfill(response=response, json=state)

        page.route("**/api/prm", answer)

    def test_review_page_tags_a_group_draft_and_asks_before_it_goes_into_the_group(self, page, prm):
        """A draft of her line in the boss's group (``channel`` "group") is tagged 「群里 · <群名>」 (a long name ends in …
        inside the card at phone width); 发送 and 确认发送 ask first and say it goes in that group, not her private chat,
        where the boss sees it; 再想想 sends nothing; the history row says 群里."""
        name = "小美的测试群（老板测试、测试达人、品牌测试的运营号）"

        def group(state):
            for p in state["pending"] + state["recent"]:
                if p["id"] == 2:
                    p.update(channel="group", group_name=name)

        self._serve_prm(page, group)
        page.goto(f"{BASE_URL}/#/review", timeout=10000)
        card = page.locator(".prm-draft", has=page.locator(".prm-group-tag"))
        tag = card.locator(".tag", has_text="群里 · 小美的测试群")
        tag.wait_for()
        assert "在的，有什么可以帮你？" in card.inner_text() and page.locator(".prm-group-tag").count() == 1
        page.set_viewport_size({"width": 390, "height": 844})                     # 手机宽度：长群名不把标签挤出卡片
        page.wait_for_timeout(300)
        box, t = card.bounding_box(), tag.bounding_box()
        assert box["x"] <= t["x"] and t["x"] + t["width"] <= min(box["x"] + box["width"], 390), (t, box)
        page.set_viewport_size({"width": 1440, "height": 900})
        card.locator("button:has-text('发送')").click()
        dialog = page.locator("[role=dialog]")
        text = dialog.inner_text()
        for expected in ("#2 发到群里？", f"老板拉的群「{name}」", "不是她的私聊", "老板和群里的人都看得到"):
            assert expected in text, expected
        dialog.locator("button:has-text('再想想')").click()
        dialog.wait_for(state="detached")
        assert prm.service.store.packet(2)["status"] == "pending"                # nothing before 发到群里
        card.locator("button:has-text('改了再发')").click()
        card.locator("textarea[aria-label='修改要发的内容']").fill("在的～群里也可以直接问我")
        card.locator("button:has-text('确认发送')").click()
        assert "老板和群里的人都看得到" in dialog.inner_text()
        assert prm.service.store.packet(2)["status"] == "pending"
        dialog.locator("button:has-text('发到群里')").click()
        page.get_by_text("已确认，正在发到群里").wait_for()
        packet = prm.service.store.packet(2)
        assert packet["status"] == "approved" and packet["final_text"] == "在的～群里也可以直接问我" and packet["edited"]
        assert prm.service.send_approved() == 1
        page.reload()
        row = page.locator(".prm-recent tr", has_text="群里也可以直接问我")
        row.wait_for()
        assert "群里 · 收件信息复述" in row.inner_text()
        assert "群里" not in page.locator(".prm-recent tr", has_text="#1").inner_text()   # another one: as before

    def test_review_page_says_the_drafts_go_to_wechat_and_tags_the_ones_told(self, page, prm):
        """微信里审批草稿 (PRM_WECHAT_REVIEW, src/prm/wechat_review.py): off (the running service here), 待审批 has nothing of
        it; on, a line at the top says the drafts also go to the admin's WeChat and how to answer there, and a draft
        told is tagged 已发到微信; drafts that could not be told are counted; without ADMIN_WXID the line says why."""
        from src.prm.wechat_review import NO_ADMIN_WHY

        page.goto(f"{BASE_URL}/#/review", timeout=10000)
        card = page.locator(".prm-draft", has_text="在的，有什么可以帮你？")
        card.wait_for()
        assert page.locator(".prm-wechat-review").count() == 0 and card.locator(".prm-wechat-tag").count() == 0
        shown = {"status": {"on": True, "why": "", "open": 1, "unsent": 0, "unsure": 0, "older": 0}, "told": True}

        def wechat(state):
            state["wechat_review"] = shown["status"]
            for p in state["pending"]:
                p["wechat_at"] = p["created_at"] if shown["told"] else None

        self._serve_prm(page, wechat)
        page.reload()
        line = page.locator(".prm-wechat-review")
        line.wait_for()
        assert line.inner_text().strip() == (
            "草稿也发到管理员微信里了：引用通知回 1 发出、2 不发、改 + 你的话，带平台动作的回「执行」")
        tag = card.locator(".prm-wechat-tag")
        assert tag.inner_text() == "已发到微信" and "和这里点是同一个决定" in tag.get_attribute("title")
        assert "回 1 / 2 / 改" in tag.get_attribute("title")
        shown.update(status={"on": True, "why": "", "open": 0, "unsent": 2, "unsure": 1, "older": 3}, told=False)
        page.reload()
        page.get_by_text("有 2 份试了几次都没发到微信，请在这里处理").wait_for()
        text = line.inner_text()
        assert "有 1 份发到微信时机器人停了（或者出错），不确定管理员收到没有" in text
        assert "打开开关以前就在等的 3 份没发到微信，请在这里处理" in text
        assert card.locator(".prm-wechat-tag").count() == 0
        shown.update(status={"on": True, "why": NO_ADMIN_WHY, "open": 0, "unsent": 0, "unsure": 0, "older": 0})
        page.reload()
        page.get_by_text("没填管理员 wxid（ADMIN_WXID）").wait_for()
        assert "回 1 发出" not in line.inner_text()

    def test_review_page_says_what_wechat_can_do_for_a_draft_told_there(self, page, prm):
        """「已发到微信」's tooltip (2026-11-10): a platform draft 「执行」 runs from WeChat only when the bot says so
        (``wechat_execute``); one it does not is told that it cannot run from WeChat, never 「引用通知回「执行」」; a draft
        whose pictures did not reach the chat (``wechat_console``) is the console's, only 不发 there.  A sample order
        whose held hats its notice numbered (``wechat_photo``, 2026-11-10): 「对过图 1」 quoting it confirms them; one
        being previewed again: a fresh notice follows."""
        packet = self._platform_draft(prm)
        shown = {"execute": False, "console": False, "photo": False, "previewing": False}

        def told(state):
            for p in state["pending"]:
                if p["id"] == packet["id"]:
                    p.update(wechat_at=prm.clock.now, wechat_execute=shown["execute"], wechat_console=shown["console"])
                    if shown["photo"]:
                        p["wechat_photo"] = True
                    p["platform"]["previewing"] = shown["previewing"]

        self._serve_prm(page, told)
        page.goto(f"{BASE_URL}/#/review", timeout=10000)
        card = page.locator(".prm-draft", has_text="专属佣金 20% 设好啦～")
        card.wait_for()
        title = card.locator(".prm-wechat-tag").get_attribute("title")
        assert "这一份微信里不能执行" in title and "引用通知回「执行」" not in title
        shown.update(execute=True)
        page.reload()
        card.wait_for()
        assert "引用通知回「执行」/ 2 也行" in card.locator(".prm-wechat-tag").get_attribute("title")
        shown.update(console=True)
        page.reload()
        card.wait_for()
        title = card.locator(".prm-wechat-tag").get_attribute("title")
        assert "要看的图没发过去" in title and "只能回 2 不发" in title and "引用通知回「执行」" not in title
        shown.update(execute=False, console=False, photo=True)
        page.reload()
        card.wait_for()
        title = card.locator(".prm-wechat-tag").get_attribute("title")
        assert "引用那条通知回「对过图 1」这样也能确认" in title and "自己重新预览、再发一条通知" in title
        assert "引用通知回「执行」" not in title
        shown.update(previewing=True)
        page.reload()
        card.wait_for()
        title = card.locator(".prm-wechat-tag").get_attribute("title")
        assert "正在重新预览，新的预览出来以后会再发一条通知" in title and "对过图" not in title

    @pytest.mark.parametrize("channel", [None, "private"], ids=["no-channel", "private"])
    def test_review_page_shows_and_sends_a_private_draft_exactly_as_before(self, page, prm, channel):
        """A draft without ``channel`` (a bot from before) or for her private chat looks as it did and 发送 sends it at
        once, with no question."""
        page.goto(f"{BASE_URL}/#/review", timeout=10000)
        card = page.locator(".prm-draft", has_text="在的，有什么可以帮你？")
        card.wait_for()
        before = card.inner_text()

        def private(state):
            for p in state["pending"]:
                p.pop("group_name", None)
                if channel is None:
                    p.pop("channel", None)
                else:
                    p["channel"] = channel

        self._serve_prm(page, private)
        page.reload()
        card.wait_for()
        assert card.inner_text() == before and "群里" not in before
        card.locator("button:has-text('发送')").click()
        page.get_by_text("已确认，正在发送").wait_for()
        assert page.locator("[role=dialog]").count() == 0
        assert prm.service.store.packet(2)["status"] == "approved"

    def test_deals_page_tags_a_creator_the_boss_introduced_and_her_group_block_says_so(self, page, prm):
        """A creator taken over from a boss's group (``source`` "boss_group", on her party or her deal) is tagged 老板介绍
        in the list (one registered by hand is not); her 三方群 block says 老板拉的群 (``by`` "boss") and what the bot does
        there, without the suggested name and 「复制群名」 of a group we made."""
        import time as _time

        prm.service.register("wxid_quiet01", "小青")
        prm.service.register("wxid_test_red", "小红")
        now = prm.clock.now

        def boss(state):
            state["three_party"] = {"enabled": True, "with": ["老板测试"], "why": "", "busy": None,
                                    "name_template": "品牌测试×{昵称}"}
            for p in state["parties"]:
                if p["wxid"] == "wxid_creator01":
                    p["source"] = "boss_group"
                    p["deal"]["three_party"] = {"state": "created", "label": "已建好", "at": now, "by": "boss",
                                                "why": "老板拉的群", "chat_name": "小美的测试群", "made": True}
                if p["wxid"] == "wxid_test_red" and p.get("deal"):
                    p["deal"]["source"] = "boss_group"

        self._serve_prm(page, boss)
        page.goto(f"{BASE_URL}/#/deals", timeout=10000)
        page.locator(".prm-progress .prm-prow", has_text="小美").locator(".tag", has_text="老板介绍").wait_for()
        self._unfold(page, "全部名单")
        page.locator(".prm-parties tr", has_text="wxid_creator01").locator(".tag", has_text="老板介绍").wait_for()
        assert page.locator(".prm-parties tr", has_text="wxid_test_red").locator(".tag", has_text="老板介绍").count() == 1
        assert page.locator(".prm-parties tr", has_text="wxid_quiet01").locator(".tag", has_text="老板介绍").count() == 0
        page.locator(".prm-progress button[aria-label='展开 小美']").click()
        block = page.locator(".prm-group")
        since = _time.strftime("%H:%M", _time.localtime(now))
        text = block.inner_text()
        for expected in (f"老板拉的群（{since} 发现）：微信里叫「小美的测试群」", "之后由我们跟她对接", "她在群里说的话照常起草",
                         "回复发在群里，老板也看得到", "老板和别人说的话不起草"):
            assert expected in text, expected
        assert "三方群已建好" not in text and "品牌测试×小美" not in text
        assert block.locator("button:has-text('复制群名')").count() == 0 and block.locator("button:has-text('拉三方群')").count() == 0
        assert block.locator("button:has-text('群已经不在了')").count() == 1
        # (PRM_BOSS_GROUPS off here: the bot would refuse 「不接了」, so there is none, 2026-11-09)
        assert block.locator("button:has-text('不接了')").count() == 0 and "不接了" not in text
        page.locator(".prm-parties button[aria-label='展开 小红']").click()       # a deal with no group: as before
        assert page.locator(".prm-group button:has-text('拉三方群')").count() == 1

    def test_deals_page_asks_which_member_she_is_in_a_boss_group_and_drops_one_after_asking(self, page, prm):
        """The 「老板拉的群」 card at the top of 合作单 lists the boss's groups with more than one person who may be her:
        是她 posts {chat, wxid} at once (taken over, the group leaves the list and is counted); 这个群不是达人 asks first
        and only then posts {chat}; one line counts the groups taken over and those waiting for her; 待审批 says a group
        waits for a person."""
        now = prm.clock.now
        bg = {"enabled": True, "why_not": "", "boss": ["老板测试"], "waiting": 1, "linked": 2, "pending": [
            {"chat": "test_group_01@chatroom", "name": "老板测试的小群", "found_at": now,
             "members": [{"wxid": "wxid_test_a", "name": "测试达人"}, {"wxid": "wxid_test_b", "name": "测试助理"}]},
            {"chat": "test_group_02@chatroom", "name": "老板测试的家人群", "found_at": now,
             "members": [{"wxid": "wxid_test_c", "name": "测试亲戚"}, {"wxid": "wxid_test_d", "name": ""}]}]}
        posted = []

        def answer(route):
            action = route.request.url.rsplit("/", 1)[1]
            body = route.request.post_data_json
            posted.append((route.request.method, action, body))
            bg["pending"] = [g for g in bg["pending"] if g["chat"] != body["chat"]]
            if action == "pick":
                bg["linked"] += 1
            route.fulfill(status=200, content_type="application/json",
                          body=json.dumps({"ok": True, **({"party_id": 9, "deal_id": 9} if action == "pick" else {})}))

        self._serve_prm(page, lambda state: state.update(boss_groups=json.loads(json.dumps(bg))))
        page.route("**/api/prm/boss-groups/*", answer)
        page.goto(f"{BASE_URL}/#/review", timeout=10000)
        page.get_by_text("老板拉了 2 个新群，群里不止一个人可能是她：到「合作单」页顶上的「老板拉的群」里选哪个是她").wait_for()
        page.goto(f"{BASE_URL}/#/deals", timeout=10000)
        card = page.locator(".prm-boss-groups")
        card.wait_for()
        assert card.bounding_box()["y"] < page.locator(".prm-register").bounding_box()["y"]    # at the top
        # (进度表, 2026-11-16: each waiting group is a row of 要你处理的, above the card; 「看群」 goes to the card)
        waiting = page.locator(".prm-progress .prm-todo", has_text="老板拉的群")
        assert waiting.count() == 2 and "要你选群里哪个是她" in waiting.first.inner_text()
        assert page.locator(".prm-progress").bounding_box()["y"] < card.bounding_box()["y"]
        waiting.filter(has_text="老板测试的小群").locator("button:has-text('看群')").click()
        page.locator(".prm-boss-groups.prm-flash").wait_for()
        text = card.inner_text()
        for expected in ("老板拉的群", "老板（老板测试）", "老板测试的小群", "测试达人", "wxid_test_a", "测试助理",
                         "老板测试的家人群", "测试亲戚", "（没有名字）", "wxid_test_d",
                         "已接手 2 个群；1 个群在等她进群或者等群里有消息（机器人每分钟再看一次）", "2 个群要你选哪个是她"):
            assert expected in text, expected
        first = card.locator(".prm-boss-group", has_text="老板测试的小群")
        assert first.locator("button:has-text('是她')").count() == 2
        for row in (first, card.locator(".prm-boss-group", has_text="老板测试的家人群")):   # (no ``why``: as before)
            assert "群里不止一个人可能是她，点哪个是她" in row.inner_text() and row.locator(".note").count() == 0
        assert "群里不止一个人可能是她时，在下面点哪个是她。" in text
        first.locator(".prm-boss-member", has_text="测试达人").locator("button:has-text('是她')").click()
        page.get_by_text("已接手「老板测试的小群」：测试达人 登记成达人").wait_for()
        assert posted == [("POST", "pick", {"chat": "test_group_01@chatroom", "wxid": "wxid_test_a"})]
        page.locator(".prm-progress .prm-todo", has_text="老板测试的小群").wait_for(state="detached")   # (seen to)
        assert page.locator("[role=dialog]").count() == 0                         # 是她: one press, no question
        card.get_by_text("已接手 3 个群", exact=False).wait_for()
        assert card.locator(".prm-boss-group", has_text="老板测试的小群").count() == 0
        second = card.locator(".prm-boss-group", has_text="老板测试的家人群")
        second.locator("button:has-text('这个群不是达人')").click()
        dialog = page.locator("[role=dialog]")
        assert "「老板测试的家人群」不是达人的群？" in dialog.inner_text() and "以后不再问" in dialog.inner_text()
        dialog.locator("button:has-text('再想想')").click()
        dialog.wait_for(state="detached")
        assert len(posted) == 1                                                    # nothing before the confirmation
        second.locator("button:has-text('这个群不是达人')").click()
        dialog.locator("button:has-text('不是达人')").click()
        page.get_by_text("记下了：「老板测试的家人群」不是达人的群").wait_for()
        assert posted[1:] == [("POST", "ignore", {"chat": "test_group_02@chatroom"})]
        card.locator(".prm-boss-group").first.wait_for(state="detached")
        assert "要你选" not in card.inner_text() and "已接手 3 个群；1 个群在等她进群" in card.inner_text()
        page.goto(f"{BASE_URL}/#/review", timeout=10000)
        page.locator(".prm-draft").first.wait_for()
        assert "老板拉了" not in page.inner_text("body")

    def test_deals_page_says_why_the_bot_did_not_take_a_boss_group_over(self, page, prm):
        """A pending group the bot did not take over by itself shows its own ``why`` (she was stopped, registering
        failed, she has a 三方群 already…) and 是她 still works there; 「群里不止一个人可能是她」 only for a group with no
        ``why`` and more than one member listed (the hint above the groups too); ``boss_call`` leaves the card's name."""
        import time as _time

        now = prm.clock.now
        found = f"{_time.strftime('%H:%M', _time.localtime(now))} 发现"
        stopped = "她在达人名单里停用过：要接手的话请在这里点「是她」"
        failed = "没登记成：测试用的原因"
        has_group = "她已经有三方群：测试用的说明"

        def group(n, why, *members):
            return {"chat": f"test_group_1{n}@chatroom", "name": f"测试群{n}", "found_at": now, "size": len(members) + 2,
                    "why": why, "members": [{"wxid": f"wxid_test_{n}{m}", "name": f"测试成员{n}{m}"} for m in members]}

        bg = {"enabled": True, "why_not": "", "boss": ["老板测试"], "boss_call": "测试总", "waiting": 0, "linked": 0,
              "pending": [group(1, stopped, "a"), group(2, failed, "a", "b"), group(3, "", "a", "b"), group(4, "", "a"),
                          group(5, has_group)]}
        posted = []

        def answer(route):
            body = route.request.post_data_json
            posted.append((route.request.url.rsplit("/", 1)[1], body))
            bg["pending"] = [g for g in bg["pending"] if g["chat"] != body["chat"]]
            route.fulfill(status=200, content_type="application/json",
                          body=json.dumps({"ok": True, "party_id": 9, "deal_id": 9}))

        self._serve_prm(page, lambda state: state.update(boss_groups=json.loads(json.dumps(bg))))
        page.route("**/api/prm/boss-groups/*", answer)
        page.goto(f"{BASE_URL}/#/deals", timeout=10000)
        card = page.locator(".prm-boss-groups")
        card.wait_for()
        assert card.locator(".card-head h2").inner_text() == "老板拉的群"            # (whatever boss_call is)
        rows = {n: card.locator(".prm-boss-group", has_text=f"测试群{n}") for n in range(1, 6)}
        for n, why in ((1, stopped), (2, failed), (5, has_group)):
            assert rows[n].locator(".note").inner_text() == why, n
            assert "不止一个人" not in rows[n].inner_text() and found in rows[n].inner_text(), n
        assert rows[3].locator(".note").count() == 0
        assert f"{found}：群里不止一个人可能是她，点哪个是她" in rows[3].inner_text()
        assert rows[4].locator(".note").count() == 0 and "不止一个人" not in rows[4].inner_text()
        assert found in rows[4].inner_text() and rows[4].locator("button:has-text('是她')").count() == 1
        assert rows[5].locator("button:has-text('是她')").count() == 0
        assert "群里不止一个人可能是她时，在下面点哪个是她。" in card.inner_text()
        buttons = card.locator("button").all()
        assert len(buttons) == 11 and not any(b.is_disabled() for b in buttons)    # 6 是她, 5 这个群不是达人
        rows[1].locator("button:has-text('是她')").click()                         # (her own why says so)
        page.get_by_text("已接手「测试群1」：测试成员1a 登记成达人").wait_for()
        assert posted == [("pick", {"chat": "test_group_11@chatroom", "wxid": "wxid_test_1a"})]
        rows[1].wait_for(state="detached")
        rows[3].locator(".prm-boss-member", has_text="测试成员3b").locator("button:has-text('是她')").click()
        rows[3].wait_for(state="detached")
        assert posted[1:] == [("pick", {"chat": "test_group_13@chatroom", "wxid": "wxid_test_3b"})]
        # no group left that more than one may be her: nothing says so, the hint neither
        assert card.locator(".prm-boss-group").count() == 3 and "不止一个人" not in card.inner_text()
        # 待审批's line above the drafts: groups with a why of their own are not 「不止一个人可能是她」
        page.goto(f"{BASE_URL}/#/review", timeout=10000)
        page.get_by_text("老板拉了 3 个新群，要你看一眼：到「合作单」页顶上的「老板拉的群」里选哪个是她").wait_for()
        assert "不止一个人" not in page.locator("body").inner_text()

    def test_deals_page_warns_of_an_unknown_boss_name_and_its_buttons_stay_on(self, page, prm):
        """Second review 2026-10-31 F3: ``warning`` (a name of PRM_GROUP_WITH no one contact has: no group is taken over
        by itself) is a warning note on the card while every 是她 and 这个群不是达人 stays on (only ``why_not`` turns them
        off); a group held for that very reason does not say it again, one held for its own reason (「拿不准」) does;
        是她 posts {chat, wxid}; 待审批 says the groups wait for a look."""
        now = prm.clock.now
        warning = ("PRM_GROUP_WITH 里的「老板二」在这个微信里找不到 / 有重名：认出来以前，老板拉的群不会自动接手"
                   "（找到的群在这里等你点「是她」）")
        maybe = "拿不准是不是新拉的群：是的话点「是她」"

        def group(n, why):
            return {"chat": f"test_group_2{n}@chatroom", "name": f"测试群2{n}", "found_at": now, "size": 3, "why": why,
                    "members": [{"wxid": f"wxid_test_2{n}a", "name": f"测试成员2{n}a"}]}

        bg = {"enabled": True, "why_not": "", "warning": warning, "boss": ["老板测试", "老板二"], "boss_call": "老板",
              "waiting": 1, "linked": 0, "pending": [group(1, warning), group(2, maybe)]}
        posted = []

        def answer(route):
            body = route.request.post_data_json
            posted.append((route.request.url.rsplit("/", 1)[1], body))
            bg["pending"] = [g for g in bg["pending"] if g["chat"] != body["chat"]]
            route.fulfill(status=200, content_type="application/json",
                          body=json.dumps({"ok": True, "party_id": 9, "deal_id": 9}))

        self._serve_prm(page, lambda state: state.update(boss_groups=json.loads(json.dumps(bg))))
        page.route("**/api/prm/boss-groups/*", answer)
        page.goto(f"{BASE_URL}/#/deals", timeout=10000)
        card = page.locator(".prm-boss-groups")
        card.locator(".note", has_text="「老板二」").first.wait_for()
        notes = card.locator(".note").all_inner_texts()
        assert notes.count(warning) == 1 and notes.count(maybe) == 1, notes          # (said once, above the groups)
        rows = {n: card.locator(".prm-boss-group", has_text=f"测试群2{n}") for n in (1, 2)}
        assert rows[1].locator(".note").count() == 0 and rows[2].locator(".note").inner_text() == maybe
        assert "1 个群在等她进群或者等群里有消息（机器人每分钟再看一次）" in card.inner_text()
        buttons = card.locator("button").all()
        assert len(buttons) == 4 and not any(b.is_disabled() for b in buttons)    # 2 是她, 2 这个群不是达人
        rows[1].locator("button:has-text('是她')").click()
        page.get_by_text("已接手「测试群21」：测试成员21a 登记成达人").wait_for()
        assert posted == [("pick", {"chat": "test_group_21@chatroom", "wxid": "wxid_test_21a"})]
        rows[1].wait_for(state="detached")
        assert card.locator(".note", has_text="「老板二」").count() == 1            # (still warned of: still not known)
        page.goto(f"{BASE_URL}/#/review", timeout=10000)
        page.get_by_text("老板拉了 1 个新群，要你看一眼：到「合作单」页顶上的「老板拉的群」里选哪个是她").wait_for()

    def test_deals_page_says_why_boss_groups_cannot_run_and_has_nothing_of_them_when_off(self, page, prm):
        """On but unable to run, the card says why (and its buttons are off: a stopped bot lists the groups it found);
        off, or a bot without the field, neither page has anything of it."""
        variant = {}

        def serve(state):
            state.pop("boss_groups", None)                                         # (a bot from before has none)
            state.update(variant)

        self._serve_prm(page, serve)
        variant["boss_groups"] = {"enabled": True, "why_not": "先在设置里填 PRM_GROUP_WITH（老板在这个微信里的名字）",
                                  "boss": [], "pending": [], "waiting": 0, "linked": 0}
        page.goto(f"{BASE_URL}/#/deals", timeout=10000)
        card = page.locator(".prm-boss-groups")
        card.get_by_text("先在设置里填 PRM_GROUP_WITH（老板在这个微信里的名字）").wait_for()
        assert "还没有发现老板新拉的群" in card.inner_text() and card.locator("button").count() == 0
        variant["boss_groups"] = {"enabled": True, "why_not": "机器人没有运行", "boss": ["老板测试"], "waiting": 0,
                                  "linked": 1, "pending": [
                                      {"chat": "test_group_01@chatroom", "name": "老板测试的小群", "found_at": prm.clock.now,
                                       "members": [{"wxid": "wxid_test_a", "name": "测试达人"},
                                                   {"wxid": "wxid_test_b", "name": "测试助理"}]}]}
        page.reload()
        card.get_by_text("机器人没有运行").wait_for()
        buttons = card.locator("button").all()
        assert len(buttons) == 3 and all(b.is_disabled() for b in buttons)
        for off in ({"boss_groups": {"enabled": False, "why_not": "", "boss": ["老板测试"], "waiting": 0, "linked": 0,
                                     "pending": [{"chat": "test_group_01@chatroom", "name": "老板测试的小群",
                                                  "found_at": prm.clock.now, "members": []}]}},
                    {}):                                                           # off; a bot from before
            variant.clear()
            variant.update(off)
            page.goto(f"{BASE_URL}/#/review", timeout=10000)                 # (another page: read again)
            page.locator(".prm-draft").first.wait_for()
            assert "老板拉了" not in page.inner_text("body")
            page.goto(f"{BASE_URL}/#/deals", timeout=10000)
            page.locator(".prm-progress .prm-prow", has_text="小美").wait_for()   # (read)
            above_the_settings = "".join(page.locator(".page .card:not(.adv-group), .page .note").all_inner_texts())
            assert card.count() == 0 and "老板拉的群" not in above_the_settings

    # ── 接手任何合作群 (2026-11-09, src/prm/group_link.py): the admin's open 「接群」 question (``boss_groups.manual``),
    # a deal's group linked by hand (``three_party.by`` "manual", ``deal.linked_groups``), a draft for such a group
    # (``group_manual``); served by interception like the boss's groups above. Names and ids are made up. ──────────
    def test_deals_page_shows_the_admins_jie_qun_question_with_the_switch_off(self, page, prm):
        """PRM_BOSS_GROUPS off (``enabled`` False) and the admin asked who in a group she is: the card is there all the
        same, named 合作群, with the group, its size, until when, who may be her (已登记 / 停用过 tags) and 「是她」 for each
        (posts {chat, wxid} at once, toast without a 开场白), and 「不接」 (posts {chat}, no question)."""
        now = prm.clock.now
        manual = {"chat": "test_group_31@chatroom", "name": "测试合作对接群", "size": 4, "asked_at": now,
                  "until": now + 1800, "three_party": False,
                  "members": [{"wxid": "wxid_test_31a", "name": "测试达人甲", "registered": True, "stopped": False},
                              {"wxid": "wxid_test_31b", "name": "测试商务", "registered": False, "stopped": False},
                              {"wxid": "wxid_test_31c", "name": "测试达人乙", "registered": False, "stopped": True}]}
        bg = {"enabled": False, "why_not": "", "warning": "", "boss": ["老板测试"], "boss_call": "老板", "pending": [],
              "waiting": 0, "linked": 0, "manual": [manual]}
        posted = []

        def answer(route):
            body = route.request.post_data_json
            posted.append((route.request.url.rsplit("/", 1)[1], body))
            bg.pop("manual", None)
            route.fulfill(status=200, content_type="application/json", body=json.dumps({"ok": True}))

        self._serve_prm(page, lambda state: state.update(boss_groups=json.loads(json.dumps(bg))))
        page.route("**/api/prm/boss-groups/*", answer)
        page.goto(f"{BASE_URL}/#/deals", timeout=10000)
        card = page.locator(".prm-boss-groups")
        card.wait_for()
        assert card.locator(".card-head h2").inner_text() == "合作群"
        text = card.inner_text()
        for expected in ("测试合作对接群", "4 人", "你在微信里发的「接群」", "前有效", "测试达人甲", "已登记", "wxid_test_31b",
                         "停用过", "也可以在微信里回「是 编号」"):
            assert expected in text, expected
        assert "老板拉的群" not in text and card.locator("button:has-text('是她')").count() == 3
        card.locator(".prm-boss-member", has_text="测试商务").locator("button:has-text('是她')").click()
        page.get_by_text("已接手「测试合作对接群」：测试商务 登记成达人，之后她在群里说的话会起草").wait_for()
        assert posted == [("pick", {"chat": "test_group_31@chatroom", "wxid": "wxid_test_31b"})]
        assert page.locator("[role=dialog]").count() == 0
        card.wait_for(state="detached")                                           # (nothing left to show)
        bg["manual"] = [manual]
        page.reload()
        card.locator("button:has-text('不接')").click()
        page.get_by_text("好的，「测试合作对接群」不接了").wait_for()
        assert posted[1:] == [("ignore", {"chat": "test_group_31@chatroom"})] and page.locator("[role=dialog]").count() == 0

    def test_deals_page_shows_the_question_the_groups_scan_asks(self, page, prm):
        """群自己接上 (PRM_GROUPS_AUTO_LINK, 2026-11-11): a group the bot's own scan found with two registered creators in it
        is a question on the same card (``by`` "scan", no ``until``): it says the bot saw it (not 「你在微信里发的」), has no
        「前有效」, the same 「是她」 for each member and 「不接」; a deal's group the scan linked says 机器人自动接的."""
        now = prm.clock.now
        asked = {"chat": "test_group_41@chatroom", "name": "测试双达人群", "size": 4, "asked_at": now, "until": None,
                 "three_party": False, "by": "scan",
                 "members": [{"wxid": "wxid_test_41a", "name": "测试达人甲", "registered": True, "stopped": False},
                             {"wxid": "wxid_test_41b", "name": "测试达人乙", "registered": True, "stopped": False},
                             {"wxid": "wxid_test_41c", "name": "测试商务", "registered": False, "stopped": False}]}
        bg = {"enabled": False, "why_not": "", "warning": "", "boss": [], "boss_call": "老板", "pending": [],
              "waiting": 0, "linked": 0, "manual": [asked]}
        posted = []

        def answer(route):
            posted.append((route.request.url.rsplit("/", 1)[1], route.request.post_data_json))
            bg.pop("manual", None)
            route.fulfill(status=200, content_type="application/json", body=json.dumps({"ok": True}))

        def state_of(state):
            state.update(boss_groups=json.loads(json.dumps(bg)))
            for p in state["parties"]:
                if p["wxid"] == "wxid_creator01":
                    p["deal"]["linked_groups"] = [{"chat": "test_group_42@chatroom", "name": "测试自动接的群", "at": now,
                                                   "auto": True}]

        self._serve_prm(page, state_of)
        page.route("**/api/prm/boss-groups/*", answer)
        page.goto(f"{BASE_URL}/#/deals", timeout=10000)
        card = page.locator(".prm-boss-groups")
        card.wait_for()
        assert card.locator(".card-head h2").inner_text() == "合作群"
        text = card.inner_text()
        for expected in ("测试双达人群", "4 人", "机器人看到的群：里面不止一位登记过的达人，没自动接", "测试达人甲", "已登记",
                         "不是合作群就点「不接」，机器人以后不再自己接它"):
            assert expected in text, expected
        assert "你在微信里发" not in text and "前有效" not in text
        assert card.locator("button:has-text('是她')").count() == 3
        page.locator("button[aria-label='展开 小美']").click()
        linked = page.locator(".prm-linked-group")
        linked.wait_for()
        assert "「测试自动接的群」" in linked.inner_text() and "机器人自动接的" in linked.inner_text()
        card.locator(".prm-boss-member", has_text="测试达人乙").locator("button:has-text('是她')").click()
        page.get_by_text("已接手「测试双达人群」：测试达人乙，之后她在群里说的话会起草").wait_for()
        assert posted == [("pick", {"chat": "test_group_41@chatroom", "wxid": "wxid_test_41b"})]
        bg["manual"] = [asked]
        page.reload()
        card.locator("button:has-text('不接')").click()
        page.get_by_text("好的，「测试双达人群」不接了").wait_for()
        assert posted[1:] == [("ignore", {"chat": "test_group_41@chatroom"})]

    def test_boss_groups_card_shows_the_groups_the_bot_took_over_by_choosing_and_moves_them(self, page, prm):
        """老板拉的群里机器人自己选人 (PRM_BOSS_GROUP_PICK, 2026-11-13): with ``pick`` the card says the bot takes such groups
        over itself; a group it took over so and nobody confirmed (``picked``) says the deal, whom it hangs on and why,
        has 「改挂到这位」 on each other member of her side (POST pick) and 「是她的群」 (deal action group_confirm); her
        deal says so too; the admin's 「接群」 of it (``rehook``) asks 「改挂到谁」 with 「不改」."""
        now = prm.clock.now
        picked = {"chat": "test_group_81@chatroom", "name": "测试达人&测试品牌", "size": 5, "deal_id": 1, "call": "测试达人",
                  "how": "她那边第一个在群里说话的人", "hook": {"wxid": "wxid_test_81a", "name": "测试助理"},
                  "members": [{"wxid": "wxid_test_81b", "name": "测试达人"}, {"wxid": "wxid_test_81c", "name": "测试运营"}]}
        bg = {"enabled": True, "why_not": "", "warning": "", "boss": ["老板测试"], "boss_call": "老板", "pending": [],
              "waiting": 0, "linked": 1, "pick": True, "picked": [picked]}
        posted = []

        def answer(route):
            posted.append((route.request.url.rsplit("/", 1)[1], route.request.post_data_json))
            route.fulfill(status=200, content_type="application/json", body=json.dumps({"ok": True}))

        def deal_answer(route):
            if route.request.method == "POST":
                posted.append(("deals", route.request.post_data_json))
                route.fulfill(status=200, content_type="application/json", body=json.dumps({"ok": True}))
            else:
                route.fallback()

        def state_of(state):
            state.update(boss_groups=json.loads(json.dumps(bg)))
            for p in state["parties"]:
                if p["wxid"] == "wxid_creator01" and p.get("deal"):
                    p["deal"]["unconfirmed_groups"] = [{"chat": picked["chat"], "name": picked["name"],
                                                        "picked": picked["how"]}]

        self._serve_prm(page, state_of)
        page.route("**/api/prm/boss-groups/*", answer)
        page.route("**/api/prm/deals", deal_answer)
        page.goto(f"{BASE_URL}/#/deals", timeout=10000)
        card = page.locator(".prm-boss-groups")
        card.wait_for()
        assert "机器人自己接手：群名里有其中一个人的名字就挂在这个人身上" in card.inner_text()
        row = card.locator(".prm-picked-group")
        text = row.inner_text()
        for expected in ("测试达人&测试品牌", "5 人", "机器人自己接手的，还没确认",
                         "合作单「测试达人」挂在「测试助理」身上（她那边第一个在群里说话的人）", "私聊只算挂着的这个人的"):
            assert expected in text, expected
        assert row.locator("button:has-text('改挂到这位')").count() == 2
        row.locator(".prm-boss-member", has_text="测试运营").locator("button:has-text('改挂到这位')").click()
        page.get_by_text("改好了：「测试达人&测试品牌」的合作单改挂在「测试运营」身上").wait_for()
        assert posted == [("pick", {"chat": "test_group_81@chatroom", "wxid": "wxid_test_81c"})]
        row.locator("button:has-text('是她的群')").click()
        page.get_by_text("记下了：「测试达人&测试品牌」是她的群").wait_for()
        assert posted[-1] == ("deals", {"deal_id": 1, "action": "group_confirm", "chat": "test_group_81@chatroom"})
        page.locator("button[aria-label='展开 小美']").click()
        mine = page.locator(".prm-unconfirmed-group")
        mine.wait_for()
        assert "是机器人自己选人接手的老板拉的群（她那边第一个在群里说话的人）" in mine.inner_text()
        # the admin's 「接群 <群名>」 of it: the same card asks 「改挂到谁」
        bg.update(picked=[], manual=[{"chat": picked["chat"], "name": picked["name"], "size": 5, "asked_at": now,
                                      "until": now + 1800, "three_party": False, "rehook": True,
                                      "members": [{"wxid": "wxid_test_81b", "name": "测试达人", "registered": False,
                                                   "stopped": False}]}])
        page.reload()
        ask = page.locator(".prm-manual-group")
        ask.wait_for()
        assert "你在微信里发的「接群」：改挂到谁" in ask.inner_text() and ask.locator("button:has-text('是她')").count() == 0
        ask.locator("button:has-text('不改')").click()
        page.get_by_text("好的，「测试达人&测试品牌」不改了").wait_for()
        assert posted[-1] == ("ignore", {"chat": "test_group_81@chatroom"})

    def test_a_held_draft_says_why_and_a_group_the_scan_linked_is_confirmed_on_the_deal(self, page, prm):
        """Review 2026-11-11 #1, #2: a draft that always waits says why on its card by day too (``hold``); a group the
        scan linked by itself that nobody confirmed is said on her deal with 「是她的群」 (deal action ``group_confirm``)."""
        from src.prm.service import AUTO_UNCONFIRMED_HELD

        def state_of(state):
            for p in state["pending"]:
                if p["id"] == 2:
                    p.update(channel="group", group_name="测试自动接的群", group_manual=True, hold=AUTO_UNCONFIRMED_HELD)
            for p in state["parties"]:
                if p["wxid"] == "wxid_creator01" and p.get("deal"):
                    p["deal"]["unconfirmed_groups"] = [{"chat": "test_group_71@chatroom", "name": "测试自动接的群"}]

        posted = []

        def answer(route):
            if route.request.method == "POST":
                posted.append(route.request.post_data_json)
                route.fulfill(status=200, content_type="application/json", body=json.dumps({"ok": True}))
            else:
                route.fallback()

        self._serve_prm(page, state_of)
        page.route("**/api/prm/deals", answer)
        page.goto(f"{BASE_URL}/#/review", timeout=10000)
        hold = page.locator(".prm-draft .prm-hold")
        hold.wait_for()
        assert hold.inner_text() == f"要你看过再发：{AUTO_UNCONFIRMED_HELD}"
        page.goto(f"{BASE_URL}/#/deals", timeout=10000)
        page.locator("button[aria-label='展开 小美']").click()
        row = page.locator(".prm-unconfirmed-group")
        row.wait_for()
        assert "「测试自动接的群」是机器人自动接的，还没人确认是她的群" in row.inner_text()
        row.locator("button:has-text('是她的群')").click()
        page.get_by_text("记下了：「测试自动接的群」是她的群").wait_for()
        assert posted and posted[-1]["action"] == "group_confirm" and posted[-1]["chat"] == "test_group_71@chatroom"

    def test_deals_page_says_whose_lines_are_drafted_with_her_side_off_and_on(self, page, prm):
        """她那边的人 (PRM_GROUP_HER_SIDE, 2026-11-11): the hints of the groups card (the admin's 「接群」 question, the 老板拉的群
        card) and of her deal's linked group say 「别人说的话不起草」 with the switch off, and with it on that her side's lines
        are drafted too (a group over PRM_BOSS_GROUP_MAX: not; the toast after 「是她」 too); our people, the boss and other
        creators never."""
        now = prm.clock.now
        asked = {"chat": "test_group_61@chatroom", "name": "测试对接群", "size": 4, "asked_at": now, "until": now + 1800,
                 "three_party": False,
                 "members": [{"wxid": "wxid_test_61a", "name": "测试达人甲", "registered": True, "stopped": False}]}
        big = {**asked, "chat": "test_group_62@chatroom", "name": "测试大群", "size": 12}
        bg = {"enabled": True, "why_not": "", "warning": "", "boss": ["老板测试"], "boss_call": "老板", "pending": [],
              "waiting": 0, "linked": 0, "manual": [asked, big]}

        def state_of(state):
            state.update(boss_groups=json.loads(json.dumps(bg)))
            for p in state["parties"]:
                if p["wxid"] == "wxid_creator01" and p.get("deal"):
                    p["deal"]["linked_groups"] = [{"chat": "test_group_63@chatroom", "name": "测试手动接的群", "at": now}]

        posted = []

        def answer(route):
            posted.append(route.request.post_data_json)
            route.fulfill(status=200, content_type="application/json", body=json.dumps({"ok": True}))

        self._serve_prm(page, state_of)
        page.route("**/api/prm/boss-groups/*", answer)
        page.goto(f"{BASE_URL}/#/deals", timeout=10000)
        card = page.locator(".prm-boss-groups")
        rows = card.locator(".prm-manual-group")
        rows.first.wait_for()
        assert all("；别人说的话不起草。" in rows.nth(n).inner_text() for n in range(2))
        assert card.locator(".prm-others-line").inner_text() == "老板和别人说的话不起草。"
        page.locator("button[aria-label='展开 小美']").click()
        linked = page.locator(".prm-linked-group")
        linked.wait_for()
        assert "别人说的话不起草。" in linked.inner_text() and "她那边" not in linked.inner_text()
        bg.update(her_side=True, max=6)
        page.reload()
        rows.first.wait_for()
        side = "她那边别的人（助理、商务）说的话也起草；我们自己的人和别的登记过的达人说的话不起草。"
        assert side in rows.nth(0).inner_text()
        assert "；别人说的话不起草。" in rows.nth(1).inner_text() and "她那边" not in rows.nth(1).inner_text()   # (12 > 6)
        assert card.locator(".prm-others-line").inner_text() == (
            "她那边别的人（助理、商务）说的话也起草（群超过 6 人时只起草她本人的）；老板、我们自己的人和别的登记过的达人说的话不起草。")
        page.locator("button[aria-label='展开 小美']").click()
        linked.wait_for()
        assert "她那边别的人（助理、商务）说的话也起草（群超过 6 人时只起草她本人的）" in linked.inner_text()
        rows.nth(0).locator("button:has-text('是她')").click()
        page.get_by_text("已接手「测试对接群」：测试达人甲，之后她和她那边的人在群里说的话会起草").wait_for()
        assert posted == [{"chat": "test_group_61@chatroom", "wxid": "wxid_test_61a"}]

    def test_deals_page_warns_of_a_name_of_ours_no_contact_has_and_says_why_a_group_was_asked_about(self, page, prm):
        """我们自己的人 (PRM_GROUP_OURS, 2026-11-11): a name no one contact has is said on the groups card (``ours_warning``)
        even with PRM_BOSS_GROUPS off and nothing to choose; a group the scan asks about with only one registered creator
        says why it was not linked by itself (``why``)."""
        now = prm.clock.now
        warning = "PRM_GROUP_OURS 里的「测试同事」在这个微信里找不到 / 有重名：认出来以前，机器人不自己接群"
        bg = {"enabled": False, "why_not": "", "warning": "", "boss": [], "boss_call": "老板", "pending": [],
              "waiting": 0, "linked": 0, "ours": ["测试同事"], "ours_warning": warning}

        def state_of(state):
            state.update(boss_groups=json.loads(json.dumps(bg)))

        self._serve_prm(page, state_of)
        page.goto(f"{BASE_URL}/#/deals", timeout=10000)
        card = page.locator(".prm-boss-groups")
        card.wait_for()
        assert card.locator(".prm-ours-warning").inner_text() == warning
        assert card.locator(".prm-manual-group").count() == 0
        bg["manual"] = [{"chat": "test_group_51@chatroom", "name": "测试单达人群", "size": 3, "asked_at": now,
                         "until": None, "three_party": False, "by": "scan",
                         "why": "PRM_GROUP_OURS 里有名字还没认出来，分不清群里谁是我们自己的人",
                         "members": [{"wxid": "wxid_test_51a", "name": "测试达人甲", "registered": True, "stopped": False},
                                     {"wxid": "wxid_test_51b", "name": "测试同事", "registered": False,
                                      "stopped": False}]}]
        page.reload()
        row = page.locator(".prm-manual-group")
        row.wait_for()
        assert "机器人看到的群：没自动接" in row.inner_text() and "不止一位" not in row.inner_text()
        assert row.locator(".prm-ask-why").inner_text() == ("为什么没自动接：PRM_GROUP_OURS 里有名字还没认出来，"
                                                            "分不清群里谁是我们自己的人")

    def test_deals_page_has_the_jie_qun_question_above_the_bosss_groups_and_its_buttons_on(self, page, prm):
        """PRM_BOSS_GROUPS on, the scan unable to run (``why_not``: its buttons off): the admin's open question is on the
        「老板拉的群」 card all the same, its 「是她」 on; her deal's own 三方群 says so."""
        now = prm.clock.now
        bg = {"enabled": True, "why_not": "先在设置里填 PRM_GROUP_WITH（老板在这个微信里的名字）", "warning": "", "boss": [],
              "boss_call": "老板", "pending": [], "waiting": 0, "linked": 0, "manual": [
                  {"chat": "test_group_32@chatroom", "name": "品牌测试×测试达人", "size": 3, "asked_at": now,
                   "until": now + 1800, "three_party": True,
                   "members": [{"wxid": "wxid_test_32a", "name": "测试达人", "registered": True, "stopped": False}]}]}
        self._serve_prm(page, lambda state: state.update(boss_groups=json.loads(json.dumps(bg))))
        page.goto(f"{BASE_URL}/#/deals", timeout=10000)
        card = page.locator(".prm-boss-groups")
        card.locator(".prm-manual-group").wait_for()
        assert card.locator(".card-head h2").inner_text() == "老板拉的群"
        row = card.locator(".prm-manual-group")
        assert "这是她的三方群（「拉三方群」建的，现在只读）" in row.inner_text()
        assert not row.locator("button:has-text('是她')").is_disabled()
        assert card.locator(".prm-manual-group").bounding_box()["y"] < card.locator(".note").first.bounding_box()["y"]

    def test_deals_page_says_a_group_linked_by_hand_and_stops_it(self, page, prm):
        """A deal whose 三方群 is a group the admin linked by hand (``by`` "manual") says 手动接的群 (not 老板拉的群) and what
        the bot does there, with 「群已经不在了」 and 「不接了」 (the deal action ``group_unlink`` without a chat: it stays her
        三方群, read only); a group linked by hand that is not her 三方群 (``linked_groups``) has a line of its own whose
        「不接了」 posts ``group_unlink`` with its chat."""
        import time as _time

        prm.service.register("wxid_test_red", "小红")
        now = prm.clock.now
        posted = []

        def linked(state):
            state["three_party"] = {"enabled": True, "with": ["老板测试"], "why": "", "busy": None,
                                    "name_template": "品牌测试×{昵称}"}
            for p in state["parties"]:
                if p["wxid"] == "wxid_creator01":
                    p["deal"]["three_party"] = {"state": "created", "label": "已建好", "at": now, "by": "manual",
                                                "why": "手动接的群", "chat_name": "小美的对接群", "made": True}
                if p["wxid"] == "wxid_test_red" and p.get("deal"):
                    p["deal"]["linked_groups"] = [{"chat": "test_group_33@chatroom", "name": "小红和商务的群", "at": now}]

        answers = [{"ok": True, "three_party": True, "reading": True},
                   {"ok": True, "three_party": True, "reading": False}]

        def deal_post(route):
            posted.append(route.request.post_data_json)
            answer = answers.pop(0) if answers else {"ok": True}
            route.fulfill(status=200, content_type="application/json", body=json.dumps(answer))

        self._serve_prm(page, linked)
        page.route("**/api/prm/deals", deal_post)
        page.goto(f"{BASE_URL}/#/deals", timeout=10000)
        page.locator("button[aria-label='展开 小美']").click()
        block = page.locator(".prm-group")
        since = _time.strftime("%H:%M", _time.localtime(now))
        text = block.inner_text()
        assert f"手动接的群（{since} 接手）：微信里叫「小美的对接群」" in text and "运营在微信里接手了这个群" in text
        assert "老板拉的群" not in text and "三方群已建好" not in text and block.locator("button:has-text('复制群名')").count() == 0
        assert page.locator(".prm-linked-groups").count() == 0
        assert "「不接了」：不再起草，它还是她的三方群，机器人只读" in text
        block.locator("button:has-text('不接了')").click()
        page.get_by_text("记下了：这个群不接了，群里她的话不再起草；它还是她的三方群，机器人只读").wait_for()
        assert posted[-1]["action"] == "group_unlink" and "chat" not in posted[-1] and posted[-1]["deal_id"]
        # (the bot answers it reads no group on this PC: the toast says so, not 「机器人只读」, 2026-11-09)
        block.locator("button:has-text('不接了')").click()
        page.get_by_text("记下了：这个群不接了，群里她的话不再起草；它还是她的三方群，这台电脑读不了群，群里的话交不到她私聊的草稿").wait_for()
        self._fresh(page)
        page.locator("button[aria-label='展开 小红']").click()
        line = page.locator(".prm-linked-group")
        line.wait_for()
        assert f"「小红和商务的群」（{since} 接手）" in line.inner_text()
        assert page.locator(".prm-group button:has-text('拉三方群')").count() == 1      # (no 三方群 of hers: as before)
        line.locator("button:has-text('不接了')").click()
        page.get_by_text("记下了：「小红和商务的群」不接了，群里的话不再起草").wait_for()
        assert posted[-1]["action"] == "group_unlink" and posted[-1]["chat"] == "test_group_33@chatroom"

    def test_deals_page_offers_bu_jie_le_on_a_boss_group_only_with_prm_boss_groups_on(self, page, prm):
        """The 老板拉的群 block's 「不接了」 (2026-11-09) is there while PRM_BOSS_GROUPS is on (``boss_groups.enabled``) and
        posts the deal action ``group_unlink`` without a chat."""
        now = prm.clock.now
        posted = []

        def boss(state):
            state["three_party"] = {"enabled": True, "with": ["老板测试"], "why": "", "busy": None,
                                    "name_template": "品牌测试×{昵称}"}
            state["boss_groups"] = {**(state.get("boss_groups") or {}), "enabled": True, "why_not": "", "warning": "",
                                    "boss": ["老板测试"], "boss_call": "老板", "pending": [], "waiting": 0, "linked": 1}
            for p in state["parties"]:
                if p["wxid"] == "wxid_creator01":
                    p["deal"]["three_party"] = {"state": "created", "label": "已建好", "at": now, "by": "boss",
                                                "why": "老板拉的群", "chat_name": "小美的测试群", "made": True}

        def deal_post(route):
            posted.append(route.request.post_data_json)
            route.fulfill(status=200, content_type="application/json",
                          body=json.dumps({"ok": True, "three_party": True, "reading": True}))

        self._serve_prm(page, boss)
        page.route("**/api/prm/deals", deal_post)
        page.goto(f"{BASE_URL}/#/deals", timeout=10000)
        page.locator("button[aria-label='展开 小美']").click()
        block = page.locator(".prm-group")
        block.locator("button:has-text('不接了')").click()
        page.get_by_text("记下了：这个群不接了，群里她的话不再起草；它还是她的三方群，机器人只读").wait_for()
        assert posted[-1]["action"] == "group_unlink" and "chat" not in posted[-1]

    def test_review_page_offers_a_redraft_for_a_group_draft_that_did_not_hear_the_group(self, page, prm):
        """A group draft whose automatic redrafts reached the cap (``unheard``, 2026-11-09) says how many lines of the
        group it did not hear, and 「重新起草」 posts the packet action ``redraft``; a draft without it has neither."""
        posted = []

        def capped(state):
            for p in state["pending"]:
                if p["id"] == 2:
                    p.update(channel="group", group_name="小美合作对接群", group_manual=True, unheard=4)

        def packet_post(route):
            posted.append(route.request.post_data_json)
            route.fulfill(status=200, content_type="application/json",
                          body=json.dumps({"ok": True, "status": "redrafted"}))

        self._serve_prm(page, capped)
        page.route("**/api/prm/packets", packet_post)
        page.goto(f"{BASE_URL}/#/review", timeout=10000)
        hint = page.locator(".prm-unheard")
        hint.wait_for()
        assert hint.count() == 1 and "群里别人又说了 4 句，这份草稿没听到" in hint.inner_text()
        hint.locator("button:has-text('重新起草')").click()
        page.get_by_text("在重新起草：写好的新草稿会换掉这一份").wait_for()
        assert posted[-1] == {"id": 2, "action": "redraft"}

    def test_review_page_lists_her_lines_a_closed_group_left_unanswered_until_done(self, page, prm):
        """接手任何合作群 (2026-11-09): her lines in a group whose link ended before they were answered are never answered
        in another chat: the 待审批 page lists them (``group_alerts``) until 「已处理」 posts ``group_left_done``."""
        posted = []

        def alerts(state):
            state["group_alerts"] = [{"deal_id": 1, "party_id": 1, "party_name": "小美", "chat": "test_group_33@chatroom",
                                      "text": "她在群「小美合作对接群」里还有 2 句话没回（群已经不接了），要回的话请到群里直接回",
                                      "at": prm.clock.now}]

        def deal_post(route):
            posted.append(route.request.post_data_json)
            route.fulfill(status=200, content_type="application/json", body=json.dumps({"ok": True}))

        self._serve_prm(page, alerts)
        page.route("**/api/prm/deals", deal_post)
        page.goto(f"{BASE_URL}/#/review", timeout=10000)
        banner = page.locator(".prm-group-alerts")
        banner.wait_for()
        text = banner.inner_text()
        assert "小美 · 不接的群里还有话没回" in text and "还有 2 句话没回" in text and "不会在她的私聊里回" in text
        banner.locator("button:has-text('已处理')").click()
        page.get_by_text("已标为处理过了").wait_for()
        assert posted[-1] == {"action": "group_left_done", "deal_id": 1, "chat": "test_group_33@chatroom"}

    def test_review_page_says_a_draft_goes_into_a_group_linked_by_hand(self, page, prm):
        """A draft for a group the admin linked by hand (``group_manual``): the tag and the question before it goes say
        群「…」 and that the group sees it, never 老板拉的群; a boss group's draft keeps its words."""
        def group(state):
            for p in state["pending"] + state["recent"]:
                if p["id"] == 2:
                    p.update(channel="group", group_name="小美合作对接群", group_manual=True)

        self._serve_prm(page, group)
        page.goto(f"{BASE_URL}/#/review", timeout=10000)
        card = page.locator(".prm-draft", has=page.locator(".prm-group-tag"))
        tag = card.locator(".prm-group-tag")
        tag.wait_for()
        assert tag.get_attribute("title") == "发在群「小美合作对接群」里（不是她的私聊），群里的人都看得到"
        card.locator("button:has-text('发送')").click()
        dialog = page.locator("[role=dialog]")
        text = dialog.inner_text()
        assert "这条回复会发在群「小美合作对接群」里，不是她的私聊：群里的人都看得到。" in text and "老板" not in text
        dialog.locator("button:has-text('再想想')").click()
        dialog.wait_for(state="detached")
        assert prm.service.store.packet(2)["status"] == "pending"

    def test_review_and_deals_pages_say_why_what_the_bot_started_goes_to_the_group(self, page, prm):
        """PRM_REACH_LAST_SPOKE (2026-11-11): a draft the bot started that goes to the group because her side last spoke
        there (``reach`` "last_spoke") says so on its card, in its tag and in the question before it goes; her deal says
        where what the bot starts goes now and why (``deal.reach``); a group draft without ``reach`` says nothing of it."""
        reach = {"where": "group", "name": "小美合作对接群", "why": "last_spoke"}

        def state_of(state):
            for p in state["pending"] + state["recent"]:
                if p["id"] == 2:
                    p.update(channel="group", group_name="小美合作对接群", group_manual=True, reach="last_spoke")
            for p in state["parties"]:
                if p["wxid"] == "wxid_creator01" and p.get("deal"):
                    p["deal"]["reach"] = dict(reach)

        self._serve_prm(page, state_of)
        page.goto(f"{BASE_URL}/#/review", timeout=10000)
        card = page.locator(".prm-draft", has=page.locator(".prm-group-tag"))
        card.wait_for()
        why = "她那边最近是在这个群里说的话，所以机器人主动发的这一条也发在群里。"
        assert why in card.locator(".prm-reach-why").inner_text()
        assert why in card.locator(".prm-group-tag").get_attribute("title")
        card.locator("button:has-text('发送')").click()
        dialog = page.locator("[role=dialog]")
        assert why in dialog.inner_text()
        dialog.locator("button:has-text('再想想')").click()
        dialog.wait_for(state="detached")
        page.goto(f"{BASE_URL}/#/deals", timeout=10000)
        page.locator("button[aria-label='展开 小美']").click()
        line = page.locator(".prm-reach")
        line.wait_for()
        assert "现在发在群「小美合作对接群」里：她那边最近是在这个群里说的话" in line.inner_text()
        reach.update(where="private", why="last_private")
        page.reload()
        page.locator("button[aria-label='展开 小美']").click()
        page.locator(".prm-reach", has_text="现在发在她的私聊里：她最近是在私聊里说的话").wait_for()

    def test_deals_page_shows_the_boss_group_settings(self, page, prm):
        """老板拉的群's two settings (src/web/advanced_config.py, the PRM side of 功能 U) show in 合作单's settings: the
        switch, and the group size with its range. Runs once that side is merged (src/prm/boss_groups.py exists)."""
        import importlib.util

        if importlib.util.find_spec("src.prm.boss_groups") is None:
            pytest.skip("功能 U 的 PRM 部分（src/prm/boss_groups.py、advanced_config 的两项设置）还没合进来")
        page.goto(f"{BASE_URL}/#/deals", timeout=10000)
        group = page.locator("#adv-prm")
        switch = group.locator(".adv-field").filter(has=page.get_by_text("PRM_BOSS_GROUPS", exact=True))
        switch.wait_for()
        assert switch.locator("button[role=switch]").count() == 1
        size = group.locator(".adv-field").filter(has=page.get_by_text("PRM_BOSS_GROUP_MAX", exact=True))
        assert "范围 3–20" in size.inner_text()

    # ── 合作单 · 进度表 (2026-11-16): the made-up day of ``progress_day`` served by interception; names made up ──────
    def _day(self, page, now, change=None):
        def serve(state):
            progress_day(state, now)
            if change:
                change(state)

        self._serve_prm(page, serve)
        page.goto(f"{BASE_URL}/#/deals", timeout=10000)
        page.locator(".prm-progress .prm-todo").first.wait_for()
        return page.locator(".prm-progress")

    def test_deals_page_progress_lists_what_waits_first_and_the_creators_in_three_groups(self, page, prm):
        """The 进度表 is the page's top card: 要你处理的 (a red platform action first, the boss's group waiting for a person,
        one row of drafts per creator, a holding line, a hand-made order, one she wrote and was never answered, what
        deals' notices say), 进行中 (furthest first: stage, 寄样 from her sample order, 最后动静, 待办), 刚加上、还没回的
        closed with its count; the stopped creator only in the full list.  A row opens her deal card under the 进度表,
        「打开合作单」 too, 「看群」 goes to the 「老板拉的群」 card, 「去待审批」 to 待审批.  Light and dark."""
        card = self._day(page, prm.clock.now)
        tops = [page.locator(sel).bounding_box()["y"] for sel in (".prm-progress", ".prm-boss-groups", ".prm-register",
                                                                    ".prm-parties")]
        assert tops == sorted(tops)                                              # the page's top card
        text = card.inner_text()
        assert "要你处理的 9 件 · 进行中 10 位 · 刚加上、还没回的 8 位 · 已停用 1 位（在下面的全部名单里）" in text
        assert "快递测试" not in text and "wxid_" not in text
        todo = card.locator(".prm-todo")
        assert [t.locator(".tag").inner_text() for t in todo.all()] == [
            "平台动作", "老板拉的群", "草稿", "草稿", "过渡话", "寄样单", "没回她", "要注意", "要注意"]
        red = todo.nth(0)
        assert "need" in red.get_attribute("class") and "糖糖测试 聚水潭 · 达人寄样单要人工处理" in red.inner_text()
        assert "寄样单没有核验成功" in red.inner_text() and red.locator("button:has-text('去待审批')").count() == 1
        boss = todo.nth(1).inner_text()
        assert "「老板测试&小鹿测试」 要你选群里哪个是她" in boss and "看群" in boss
        assert "小美测试 2 份草稿等你审" in todo.nth(3).inner_text() and "收件信息复述、聚水潭 · 达人寄样单" in todo.nth(3).inner_text()
        assert "七七测试 夜间自动回了过渡的话" in todo.nth(4).inner_text()
        assert "豆豆测试 手动建的寄样单发货了，没填进合作单" in todo.nth(5).inner_text()
        assert "安安测试 她说了话，我们还没正式回过她" in todo.nth(6).inner_text()
        assert "拆成了 3 个包裹" in todo.nth(8).inner_text() and "木子测试 合作单上的提醒" in todo.nth(8).inner_text()
        going = card.locator(".prm-pg-going .prm-prow")
        assert [r.locator("b").first.inner_text() for r in going.all()] == [
            "圆圆测试", "小雨测试", "可可测试", "糖糖测试", "木子测试", "小美测试", "七七测试", "阿花测试", "安安测试", "小青测试"]
        muzi = going.filter(has_text="木子测试")
        assert "待寄出" in muzi.inner_text() and "发了 1/3 包" in muzi.inner_text() and "顺丰速运 SF…0731" in muzi.inner_text()
        assert "拆成了 3 个包裹，发出了 1 个" in muzi.locator("td").nth(2).get_attribute("title")
        assert "聚水潭寄样单 YP2611120000003 拆成了 3" in muzi.locator(".prm-pcell-todo").inner_text()
        assert "已签收" in going.filter(has_text="圆圆测试").locator("td").nth(2).inner_text()
        keke = going.filter(has_text="可可测试").inner_text()
        assert "人工接管" in keke and "运输中" in keke and "中通 …0452" in keke and "· 我们" in keke
        xiaomei = going.filter(has_text="小美测试").inner_text()
        assert "收集收件信息" in xiaomei and "寄样单草稿等你审" in xiaomei and "2 份草稿等你审" in xiaomei and "· 她" in xiaomei
        assert going.filter(has_text="小青测试").locator("td").nth(2).inner_text() == "—"
        assert going.filter(has_text="七七测试").locator(".tag", has_text="老板介绍").count() == 1
        # 刚加上、还没回的: closed, its count; opened, newest first, the 开场白 we sent
        fresh = card.locator(".prm-pg-fresh")
        toggle = fresh.locator(".prm-pg-toggle")
        assert "8 位" in toggle.inner_text() and toggle.get_attribute("aria-expanded") == "false"
        assert fresh.locator(".prm-prow").count() == 0
        toggle.click()
        rows = fresh.locator(".prm-prow")
        assert [r.locator("b").first.inner_text() for r in rows.all()] == [
            "桃子测试", "米粒测试", "栗子测试", "果冻测试", "布丁测试", "小葵测试", "阿紫测试", "星星测试"]
        assert "· 我们" in rows.first.inner_text() and rows.first.locator(".tag", has_text="自动登记").count() == 1
        assert "自动登记（新好友，她加我们）" in rows.last.inner_text()
        toggle.click()
        assert fresh.locator(".prm-prow").count() == 0
        # a row opens her deal card under the 进度表; again closes it
        muzi.locator("td").nth(1).click()
        deal = page.locator(".prm-deal-card")
        assert "木子测试 的合作单" in deal.inner_text()
        assert card.bounding_box()["y"] < deal.bounding_box()["y"] < page.locator(".prm-boss-groups").bounding_box()["y"]
        assert muzi.locator("button[aria-label='收起 木子测试']").get_attribute("aria-expanded") == "true"
        muzi.locator("button[aria-label='收起 木子测试']").click()
        deal.wait_for(state="detached")
        todo.filter(has_text="安安测试").locator("button:has-text('打开合作单')").click()
        assert "安安测试 的合作单" in deal.inner_text() and "她说过话" in page.locator(".prm-opening").inner_text()
        todo.nth(1).locator("button:has-text('看群')").click()
        page.locator(".prm-boss-groups.prm-flash").wait_for()
        # the full list: everybody, the stopped one with 恢复
        self._unfold(page, "全部名单")
        assert page.locator(".prm-parties tbody tr").count() == 19
        stopped = page.locator(".prm-parties tr", has_text="快递测试")
        assert "已停用" in stopped.inner_text() and stopped.locator("button:has-text('恢复')").count() == 1
        # light and dark
        light = red.evaluate("e => getComputedStyle(e).backgroundColor")
        page.locator('button[title*="切换"]').first.click()
        page.wait_for_timeout(300)
        assert red.evaluate("e => getComputedStyle(e).backgroundColor") != light
        page.locator('button[title*="切换"]').first.click()
        red.locator("button:has-text('去待审批')").click()
        page.wait_for_url("**/#/review")

    def test_deals_page_progress_says_when_nothing_waits_and_who_is_not_under_way(self, page, prm):
        """Empty: 要你处理的 says there is nothing to do, 进行中 that nobody is registered (or nobody under way yet), 刚加上、
        还没回的 counts 0 and says so opened; a creator who never wrote and is at the start is there, not under way."""
        variant = {"parties": []}

        def serve(state):
            state.update(pending=[], platform_alerts=[], night_alerts=[], group_alerts=[], hand_samples=[],
                         candidates=[], friend_adds=[])
            for p in state["parties"]:                                    # 小美 never wrote, nothing on her deal
                p["deal"].update(last_message_at=None, stage="talk", stage_proposal="", attention="", events=[],
                                 unanswered=False)
            state.update(variant)

        self._serve_prm(page, serve)
        page.goto(f"{BASE_URL}/#/deals", timeout=10000)
        card = page.locator(".prm-progress")
        card.get_by_text("现在没有要你处理的事").wait_for()
        assert "还没有登记达人：在下面的「登记达人」里登记。" in card.inner_text()
        assert "刚加上、还没回的 0 位" in card.inner_text() and card.locator(".prm-todo, .prm-prow").count() == 0
        card.locator(".prm-pg-toggle").click()
        card.get_by_text("没有刚加上、还没回的达人。").wait_for()
        variant.clear()
        page.reload()
        card.get_by_text("还没有进行中的达人：她回了话、寄了样，就会出现在这里。").wait_for()
        assert "现在没有要你处理的事" in card.inner_text() and "刚加上、还没回的 1 位" in card.inner_text()
        self._fresh(page)
        assert card.locator(".prm-pg-fresh .prm-prow", has_text="小美").count() == 1

    def test_deals_page_progress_fits_a_phone(self, page, prm):
        """390 px wide: no sideways scroll of the page (the tables become stacked rows inside the card), every row
        inside the card, the deal card opens from a row all the same."""
        page.set_viewport_size({"width": 390, "height": 844})
        card = self._day(page, prm.clock.now)
        self._fresh(page)
        widths = "[document.documentElement.scrollWidth, document.documentElement.clientWidth," \
                 " document.querySelector('.main-scroll').scrollWidth, document.querySelector('.main-scroll').clientWidth]"
        page_w, page_cw, main_w, main_cw = page.evaluate(widths)
        assert page_w <= page_cw and main_w <= main_cw
        box = card.bounding_box()
        for row in card.locator(".prm-todo, .prm-prow").all():
            b = row.bounding_box()
            assert box["x"] <= b["x"] and b["x"] + b["width"] <= box["x"] + box["width"] + 0.5, b
        assert card.locator(".prm-pg-going thead").is_hidden()
        card.locator(".prm-pg-going .prm-prow", has_text="木子测试").locator("td").nth(1).click()
        page.locator(".prm-deal-card", has_text="木子测试 的合作单").wait_for()
        page_w, page_cw, main_w, main_cw = page.evaluate(widths)
        assert page_w <= page_cw and main_w <= main_cw


class TestWechatGapAlert:
    """电脑微信掉线的提醒（Windows：机器人自己记的，副驾驶模式的控制台也有）：每页顶上一直显示到运营点「看过了」，
    还没恢复的那段没有按钮（src/wechat/presence.py，真的 /api/wechat-gaps）。"""

    @pytest.fixture
    def presence(self, tmp_path):
        from types import SimpleNamespace
        from src.wechat.presence import PresenceStore, WechatPresence
        from src.web import server as web_server

        store = PresenceStore(str(tmp_path / "messages.db"))
        service = WechatPresence(store, lambda: {"online": None})
        web_server.register_presence(service)
        yield SimpleNamespace(store=store, service=service)
        web_server.register_presence(None)
        store.close()

    def test_a_gap_shows_until_seen_and_the_one_going_on_has_no_button(self, page, presence):
        now = time.time()
        closed = presence.store.add_gap(now - 3600, "offline_while_running", "找不到微信主窗口", now - 3500)
        presence.store.close_gap(closed["id"], now - 1800)
        presence.store.add_gap(now - 600, "stopped_with_bot", "机器人启动时电脑微信没开", now - 500)
        page.goto(f"{BASE_URL}/#/review", timeout=10000)
        page.get_by_text("不在线（约 30 分钟）", exact=False).wait_for()
        alerts = page.locator(".gap-alerts").inner_text()
        for words in ("还没恢复", "机器人在运行，发现电脑微信不在线了", "可能没收到", "手机微信上把达人的私聊看一遍",
                      "同步最近的聊天记录"):
            assert words in alerts
        assert page.locator(".gap-alerts button:has-text('看过了')").count() == 1, "还没恢复的那段不能点掉"
        page.locator(".gap-alerts button:has-text('看过了')").click()
        page.get_by_text("不在线（约 30 分钟）", exact=False).wait_for(state="detached")
        assert presence.store.gap(closed["id"])["seen_at"] is not None
        assert "还没恢复" in page.locator(".gap-alerts").inner_text()


class TestOnboardingForTheAgentConsole:
    def test_three_steps_end_with_the_relay(self, page):
        """Every request of the wizard is answered here: nothing is written to .env."""
        import json as _json
        posted = {}

        def ok(route, body=None):
            req = route.request
            if req.method == "POST":
                posted[req.url.split("/api/", 1)[1]] = req.post_data_json if req.post_data else None
            route.fulfill(status=200, content_type="application/json", body=_json.dumps(body or {"ok": True}))

        diag = {k: {"ok": True, "value": "ok"} for k in ("python", "requirements", "wechat", "env", "db")}
        page.route("**/api/onboarding/status", lambda r: ok(r, {"ok": True, "onboarding_done": False, "steps": {}}))
        page.route("**/api/onboarding/diagnose", lambda r: ok(r, {"ok": True, **diag}))
        page.route("**/api/onboarding/step*", lambda r: ok(r))
        page.route("**/api/advanced", lambda r: ok(r))
        page.goto(BASE_URL, timeout=10000)
        page.wait_for_timeout(1000)
        nav = page.locator("nav.rail").inner_text()
        assert "中转设置" in nav and "AI 服务" not in nav and "功能" not in nav

        page.locator("button:has-text('我已经有密钥，手动填写')").click()
        page.locator("input[type=password]").fill("a" * 64)
        page.locator("button:has-text('下一步')").click()
        page.wait_for_timeout(300)
        page.locator("input[placeholder='例如 商务号']").fill("机器人账号")
        page.locator("button:has-text('下一步')").click()
        page.wait_for_timeout(500)
        text = page.inner_text("body")
        assert "第 3 步，共 3 步" in text and "你的 wxid" in text
        page.locator("input[placeholder='wxid_…']").fill("wxid_owner123")
        page.locator("button:has-text('完成')").click()
        page.wait_for_timeout(1500)

        step3 = posted["onboarding/step3"]
        assert step3["private_chat_enabled"] is True and step3["private_chats"] == "wxid_owner123"
        assert set(step3) == {"message_burst_enabled", "private_chat_enabled", "private_chats"}   # no chat switch
        assert "onboarding/step4" not in posted
        values = posted["advanced"]["values"]
        assert values["CLAUDE_RELAY"] == "on" and values["ADMIN_WXID"] == "wxid_owner123"
        assert values["CLAUDE_RELAY_ONLY"] == "on"                     # the default of the agent console
        assert len(values["CLAUDE_RELAY_TOKEN"]) >= 40 and values["CLAUDE_RELAY_PORT"] == "8790"
