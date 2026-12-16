"""P14: the approval console itself (src/agent/ops/): its settings, who may log in and how, the strict CSP and the other
headers, what a request can and cannot reach, the board, and its own tables in agent.db.  The door's side (jobs, WeChat,
feedback) is tests/test_agent_p14_door.py.  Every name, chat and word is invented."""

import dataclasses
import json
import os
import re
import stat

import pytest

from agent_ops_support import Console
from agent_wechat_support import HER, OTHER, PNG

from src.agent import settings as agent_settings
from src.agent.ops import auth as ops_auth
from src.agent.ops import store as ops_store
from src.agent.ops.app import CSP
from src.agent.ops.door import command, item_token, ops_word
from src.agent.proposals import parse_line


@pytest.fixture
def c(tmp_path, monkeypatch):
    console = Console(tmp_path, monkeypatch)
    yield console
    console.stop()


# ── settings ─────────────────────────────────────────────────────────────────────────────────────────────────────────

def test_the_console_is_off_by_default_and_every_key_is_a_typed_field():
    cfg = agent_settings.ops_console_of(None)
    assert cfg["enabled"] is False and cfg["mode"] == "wechat_only" and cfg["host"] == "127.0.0.1"
    assert "ops_console" in {f.name for f in dataclasses.fields(agent_settings.Settings)}
    assert agent_settings.DEFAULTS["ops_console"] == agent_settings.OPS_CONSOLE_DEFAULTS


@pytest.mark.parametrize("section, words", [
    ({"host": "0.0.0.0"}, "不能是 0.0.0.0"),
    ({"host": "169.254.0.5"}, "公网"),
    ({"host": "198.51.100.7"}, "公网"),
    ({"host": "8.8.8.8"}, "公网"),
    ({"host": "::"}, "不能是 0.0.0.0"),
    ({"host": "example.com"}, "内网"),
    ({"mode": "auto"}, "wechat_only"),
    ({"port": 80}, "1024 到 65535"),
    ({"enabled": "yes"}, "true 或 false"),
    ({"public_url": "ftp://x"}, "http://"),
    ({"public_url": "http://u:p@x/ops/"}, "账号密码"),
    ({"public_url": "http://x/ops/?t=1"}, "?"),
    ({"session_hours": 0}, "1 到 168"),
    ({"refresh_sec": 1}, "2 到 120"),
    ({"whatever": 1}, "不认识"),
])
def test_a_wrong_console_section_says_what_to_change(section, words):
    with pytest.raises(agent_settings.SettingsError) as e:
        agent_settings.check_ops_console(section)
    assert words in str(e.value)


@pytest.mark.parametrize("host", ["127.0.0.1", "localhost", "::1", "10.0.0.8", "192.168.1.20", "172.16.3.4", "100.101.102.103",
                                  "fd7a:115c:a1e0::1"])
def test_this_machine_the_home_network_and_tailscale_are_allowed_hosts(host):
    agent_settings.check_ops_console({"host": host})


def test_config_json_carries_the_section_into_settings(tmp_path, monkeypatch):
    monkeypatch.setenv("CLAUDE_RELAY_HOME", str(tmp_path))
    (tmp_path / "config.json").write_text(json.dumps({"agent": {"ops_console": {"enabled": True, "mode": "hybrid",
                                                                                "host": "100.64.1.2", "port": 9001}}}))
    s = agent_settings.load()
    assert s.ops_console["enabled"] is True and s.ops_console["mode"] == "hybrid" and s.ops_console["port"] == 9001
    assert s.ops_console["refresh_sec"] == 5                       # (the rest: the defaults)
    (tmp_path / "config.json").write_text(json.dumps({"agent": {"ops_console": {"host": "0.0.0.0"}}}))
    with pytest.raises(agent_settings.SettingsError):
        agent_settings.load()


# ── who may connect, who may log in ──────────────────────────────────────────────────────────────────────────────────

@pytest.mark.parametrize("ip, ok", [("127.0.0.1", True), ("::1", True), ("192.168.0.9", True), ("10.1.2.3", True),
                                    ("100.88.1.2", True), ("::ffff:127.0.0.1", True), ("fd7a:115c:a1e0::5", True),
                                    ("8.8.8.8", False), ("2001:4860::8888", False), ("0.0.0.0", False), ("", False),
                                    ("nonsense", False), ("203.0.113.9", False), ("169.254.1.1", False), ("0.1.2.3", False),
                                    ("fe80::1", False)])
def test_only_this_machine_the_home_network_and_tailscale_may_connect(ip, ok):
    assert ops_auth.peer_ok(ip) is ok


def test_a_request_from_outside_is_refused_before_anything(c):
    for path in ("/ops/", "/ops/login", "/ops/static/ops.css", "/ops/api/version"):
        page = c.get(path, remote="203.0.113.9")
        assert page.code == 403 and "Tailscale" in page.body


def test_the_token_and_the_secret_are_private_files_made_once(c):
    for path in (c.auth.token_path, c.auth.secret_path):
        assert path.exists() and len(path.read_text().strip()) >= 32
        if os.name != "nt":
            assert stat.S_IMODE(path.stat().st_mode) == 0o600
    again = ops_auth.Auth(c.d.settings.agent_home)
    assert again.token() == c.auth.token()                          # (the same files: the same key)


def test_without_a_login_the_board_sends_to_the_login_page_and_the_api_says_401(c):
    page = c.get("/ops/")
    assert page.code == 303 and page.location == "/ops/login"
    assert c.get("/ops/api/version").code == 401
    assert c.get("/ops").location == "/ops/"
    login = c.get("/ops/login")
    assert login.code == 200 and 'name="token"' in login.body and 'type="password"' in login.body


def test_a_wrong_token_is_refused_and_counted_the_right_one_gives_a_strict_cookie(c):
    page = c.post("/ops/login", {"token": "x" * 40})
    assert page.code == 401 and "没登录上" in page.body and not page.header("Set-Cookie")
    assert c.logs == ["工作台：有一次没登录上"] and c.auth.token() not in " ".join(c.logs)
    page = c.login()
    cookie = page.header("Set-Cookie")
    assert cookie.startswith(ops_auth.COOKIE + "=v1.") and "HttpOnly" in cookie and "SameSite=Strict" in cookie
    assert "Path=/ops/" in cookie and "Secure" not in cookie       # (plain http on this machine)
    assert c.get("/ops/").code == 200


def test_too_many_failed_logins_lock_the_door_for_a_while(c):
    for _ in range(ops_auth.FAIL_LIMIT):
        assert c.post("/ops/login", {"token": "wrong-" * 6}).code == 401
    page = c.post("/ops/login", {"token": c.auth.token()})
    assert page.code == 429 and "试错太多次" in page.body              # (even the right token waits: nobody guesses on)
    c.d.clock.advance(ops_auth.FAIL_WINDOW_SEC + 1)
    assert c.post("/ops/login", {"token": c.auth.token()}).code == 303


def test_a_session_cookie_cannot_be_forged_stretched_or_used_after_logout(c):
    value, sid = c.auth.new_session(12)
    assert c.auth.session(value) == sid
    head, tail = value.rsplit(".", 1)
    assert c.auth.session(head + "." + ("0" * len(tail))) is None                    # (a forged signature)
    parts = value.split(".")
    assert c.auth.session(".".join([parts[0], str(int(parts[1]) + 9 * 86400), parts[2], parts[3]])) is None
    c.d.clock.advance(13 * 3600)
    assert c.auth.session(value) is None                                              # (expired)
    c.login()
    assert c.get("/ops/").code == 200
    page = c.post("/ops/logout", {"csrf": c.csrf()})
    assert page.code == 303 and "Max-Age=0" in page.header("Set-Cookie")
    assert c.get("/ops/").code == 303                                                 # (the old cookie is dead)


def test_rotating_the_token_ends_every_session(c):
    c.login()
    old = c.auth.token()
    assert c.auth.rotate() != old
    assert c.get("/ops/").code == 303 and not c.auth.token_ok(old)


def test_a_one_time_link_logs_in_once_within_ten_minutes(c):
    code = c.auth.new_once()
    page = c.get("/ops/login", query=f"once={code}")
    assert page.code == 200 and f'value="{code}"' in page.body and "进入工作台" in page.body   # (a button: a link preview never spends it)
    assert c.post("/ops/login", {"once": code}).code == 303
    assert c.post("/ops/login", {"once": code}).code == 401                          # (spent)
    late = c.auth.new_once()
    c.d.clock.advance(ops_auth.ONCE_SEC + 1)
    assert c.post("/ops/login", {"once": late}).code == 401                          # (too late)


def test_a_post_needs_the_sessions_csrf_token_and_this_origin(c):
    c.login()
    c.d.propose(HER, text="测试的一句话")
    page = c.post("/ops/act", {"csrf": "0" * 32, "bundle": "5001", "op": "approve", "n": "1", "d1": c.digest()})
    assert page.code == 303 and page.location == "/ops/?msg=csrf"
    page = c.post("/ops/act", {"csrf": c.csrf(), "bundle": "5001", "op": "approve", "n": "1", "d1": c.digest()},
                  origin="http://evil.example")
    assert page.code == 403
    assert c.d.item()["state"] == "proposed" and c.d.relay.went == []
    other = ops_auth.Auth(c.d.settings.agent_home, clock=c.d.clock)                 # (a csrf token of another session does not do)
    _, sid = other.new_session(1)
    assert not c.auth.csrf_ok(sid, c.csrf())


def test_every_answer_carries_the_strict_csp_and_the_other_headers(c):
    c.login()
    for page in (c.get("/ops/"), c.get("/ops/login"), c.get("/ops/static/ops.js"), c.get("/ops/nothing"),
                 c.get("/ops/api/version"), c.get("/ops/", remote="203.0.113.1")):
        assert page.header("Content-Security-Policy") == CSP
        assert page.header("X-Frame-Options") == "DENY" and page.header("X-Content-Type-Options") == "nosniff"
    assert "script-src 'self'" in CSP and "style-src 'self'" in CSP and "unsafe" not in CSP and "frame-ancestors 'none'" in CSP


def test_the_pages_have_no_inline_script_style_or_handler(c):
    c.login()
    c.d.propose(HER, text="<script>alert(1)</script> 测试")
    body = c.board()
    assert not re.search(r"<script(?![^>]*\bsrc=)[^>]*>", body) and not re.search(r"\sstyle=", body)
    assert not re.search(r"\son[a-z]+=", body)
    assert "&lt;script&gt;alert(1)&lt;/script&gt;" in body and "<script>alert" not in body     # (her words, escaped)


def test_static_files_are_served_with_their_type_and_nothing_else_is(c):
    css, js = c.get("/ops/static/ops.css"), c.get("/ops/static/ops.js")
    assert css.code == 200 and css.header("Content-Type").startswith("text/css")
    assert js.code == 200 and js.header("Content-Type").startswith("application/javascript")
    for path in ("/ops/static/../store.py", "/ops/static/ops.py", "/ops/static/%2e%2e/auth.py"):
        assert c.get(path).code == 404


# ── the board and the pictures ───────────────────────────────────────────────────────────────────────────────────────

def test_the_board_lists_the_waiting_cards_with_a_box_per_item_and_its_preview(c):
    c.login()
    c.d.propose(HER, text="第一条测试")
    c.d.propose(OTHER, text="第二条测试", session="x2")
    body = c.board()
    assert 'id="b5001"' in body and 'id="b5002"' in body and "第一条测试" in body and "第二条测试" in body
    assert 'name="n" value="1" form="f5001" checked' in body and 'name="d1"' in body
    assert "达人在等回复" in body and "微调并重新预览" in body and "驳回并记原因" in body
    for tag in ops_store.TAGS:
        assert f'value="{tag}"' in body


def test_a_card_about_to_expire_comes_first(c):
    c.d.settings.config["agent"]["auto_expire_send_hours"] = 0      # (no earlier clean-up of pure-send cards here)
    c.d.propose(HER, text="早的那条测试")
    c.d.clock.advance(23.5 * 3600)
    c.d.propose(OTHER, text="新的那条测试", session="x2")
    c.login()
    body = c.board()
    assert body.index('id="b5001"') < body.index('id="b5002"') and "还剩 30 分钟" in body


def test_a_card_of_a_look_still_running_is_not_shown_yet(c):
    c.login()
    c.d.propose(HER, text="还在看的测试", session="running")
    c.w._live_sessions.add("running")
    assert 'id="b5001"' not in c.board()
    c.w._live_sessions.discard("running")
    assert 'id="b5001"' in c.board()


def test_pictures_are_looked_up_by_number_and_only_allowed_files_are_shown(c, tmp_path):
    c.login()
    ws = c.d.settings.workspace
    (ws / "outbox").mkdir(parents=True, exist_ok=True)
    (ws / "outbox" / "手卡.png").write_bytes(PNG)
    outside = tmp_path / "秘密.png"
    outside.write_bytes(PNG)
    c.d.propose(HER, text="带图的测试", files=["outbox/手卡.png"])
    item = c.d.item()
    c.d.proposals._set(item["id"], images=["outbox/手卡.png", str(outside), "../秘密.png", "outbox/没有.png"])
    body = c.board()
    assert f"/ops/img/i/{item['id']}/0" in body and f"/ops/img/i/{item['id']}/1" not in body
    page = c.get(f"/ops/img/i/{item['id']}/0")
    assert page.code == 200 and page.body == PNG and page.header("Content-Type") == "image/png"
    for k in (1, 2, 3, 9):
        assert c.get(f"/ops/img/i/{item['id']}/{k}").code == 404
    c.w.ops_store.set_card_files(5001, [str(c.d.sheet), str(outside)])
    assert c.get("/ops/img/b/5001/0").body == PNG and c.get("/ops/img/b/5001/1").code == 404
    assert "/ops/img/b/5001/0" in c.board()


def test_the_version_changes_when_an_item_does(c):
    c.login()
    first = json.loads(c.get("/ops/api/version").body)["v"]
    c.d.propose(HER, text="新来的测试")
    assert json.loads(c.get("/ops/api/version").body)["v"] != first


def test_a_form_that_does_not_read_right_does_nothing(c):
    c.login()
    c.d.propose(HER, text="测试")
    csrf = c.csrf()
    for form in ({"csrf": csrf, "bundle": "5001", "op": "launch", "n": "1"},
                 {"csrf": csrf, "bundle": "x", "op": "approve", "n": "1"},
                 {"csrf": csrf, "bundle": "5001", "op": "approve", "n": "1", "d1": "zz"}):
        assert c.post("/ops/act", form).location == "/ops/?msg=bad"
    assert c.post("/ops/act", {"csrf": csrf, "bundle": "5001", "op": "approve"}).location.startswith("/ops/?msg=none")
    assert c.post("/ops/modify", {"csrf": csrf, "item": "1", "digest": c.digest(), "text": "  "}).location == "/ops/?msg=empty"
    assert c.post("/ops/picks", {"csrf": csrf, "pick": "abc"}).location == "/ops/?msg=nopick"
    assert c.call("POST", "/ops/act", raw=b"x" * (70 * 1024)).location == "/ops/?msg=bad"
    assert c.w._ops_queue == [] and c.d.item()["state"] == "proposed"


# ── its own tables ────────────────────────────────────────────────────────────────────────────────────────────────────

def test_a_feedback_row_masks_phone_numbers_and_keeps_the_unit(c):
    c.d.propose(HER, text="测试")
    item = c.w.ops_store.bundle(5001)[0]
    rid = c.w.ops_store.record("console", "rejected", item, "cancelled", "认错款", "她的号 13900000000 不对", before="x" * 5000)
    row = c.w.ops_store.feedback()[0]
    assert row["id"] == rid and row["unit"] == "send" and row["tag"] == "认错款" and "13900000000" not in row["reason"]
    assert len(row["before"]) == ops_store.TEXT_MAX
    c.w.ops_store.record("wechat", "rejected", item, "cancelled", "随便写的", "原因")
    assert c.w.ops_store.feedback()[0]["tag"] == "其他" and c.w.ops_store.feedback()[0]["reason"] == "随便写的：原因"
    with pytest.raises(ValueError):
        c.w.ops_store.record("model", "approved", item)


@pytest.mark.parametrize("kind, payload, unit", [
    ("send", {"deliver_at": 1.0}, "send:scheduled"), ("order", {"action": "jst.sample_order"}, "order:jst.sample_order"),
    ("platform", {"action": {"action": "dy.channel_goods"}}, "platform:dy.channel_goods"), ("doc", {}, "doc"),
])
def test_the_unit_of_an_item_names_what_kind_of_write_it_is(kind, payload, unit):
    assert ops_store.unit_of(kind, payload) == unit


def test_the_store_reads_an_empty_database_without_the_proposals_tables(tmp_path):
    from test_agent_llm import make_settings
    s = make_settings(tmp_path, 1)
    store = ops_store.OpsStore(s)
    assert store.open_cards() == [] and store.recent(6) == [] and store.bundle(5001) == [] and store.version()
    store.close()


# ── the commands it builds ───────────────────────────────────────────────────────────────────────────────────────────

def test_the_commands_always_name_their_items_and_read_as_commands():
    assert command("执行", 5012, [3, 1]) == "执行 5012 的 1、3"
    assert command("取消", 5012, [12, 1, 2]) == "取消 5012 的 1、2、12-12"           # (「12」 could read as 1 and 2)
    assert item_token(9) == "9" and item_token(11) == "11-11"
    for line in (command("执行", 5012, list(range(1, 13))), command("取消", 5001, [2])):
        verb, bundle, items = parse_line(line)
        assert verb in ("执行", "取消") and bundle in (5012, 5001) and items


@pytest.mark.parametrize("text, yes", [("工作台", True), ("工作台。", True), ("打开工作台", True), (" 审批台 ", True),
                                       ("工作台在哪", False), ("工作台\n执行 5001", False), (None, False)])
def test_the_console_word_is_a_whole_line(text, yes):
    assert ops_word(text) is yes
