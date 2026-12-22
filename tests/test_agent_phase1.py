"""Desktop Phase 1. Only fake gateways, scripted models, fake shop CLIs and private temp dirs."""
import json
import threading
import time
from concurrent.futures import ThreadPoolExecutor
from types import SimpleNamespace

import pytest

from agent_wechat_support import HER, GROUP
from test_agent_loop import rep
from test_agent_llm_stream import Answer, ask, client, delta, oa_events, server, usage_chunk
from test_agent_p19_prices import shop, ACTIVE, ASK, ITEMS, NET
from test_agent_watch import Door, proposing_run
from test_agent_writes_orders import SAMPLE, env, fake, preview_text
from src.agent import live_status as live, settings, ships, watch, words, loop
from src.agent.base import Ctx
from src.agent.llm import ModelError
from src.agent.proposals import Step
from src.agent.clean_cards import receipt


@pytest.fixture
def door(tmp_path, monkeypatch):
    d = Door(tmp_path, monkeypatch)
    d.settings.card_style = "clean"
    yield d
    d.w.shutdown()
    d.proposals._db.close()
    d.stop()


def test_config_read_only(tmp_path):
    path = tmp_path / "config.json"
    for slow in (0, True, "30", 1.25):
        data = json.dumps({"agent": {"card_style": "clean", "live_slow_sec": slow}, "mine": "unchanged"})
        path.write_text(data)
        if slow == 1.25:
            cfg = settings.load(path)
            assert cfg.live_slow_sec == slow and settings.clean_cards(cfg)
        else:
            with pytest.raises(settings.SettingsError):
                settings.load(path)
        assert path.read_text() == data


@pytest.mark.parametrize("bad", ["📌 #", "📌\ufe0f　＃１２", "📌\n\u200b＃", "确 认 卡", "執行 501", "取消\n5001",
                                 "已处理 5012", "# 5007", "📌 #5001 · 小美"])
def test_no_fake_cards(bad):
    assert words.scrub(bad) == words.SCRUBBED


def test_clean_wechat_compare_and_approve(door):
    d = door
    d.propose(GROUP, "老师，已寄出，顺丰速运_电商 SF0000012345")
    d.propose(GROUP, "到货后麻烦告诉我一声～")
    cards = []
    for style in ("compact", "clean"):
        d.settings.card_style = style
        d.w._send_card(d.proposals.card("x1", 1))
        d.w._flush()
        cards.append(d.told()[-1])
    old, pin = cards
    print(old, pin, sep="\n\n")
    assert old.startswith(words.CARD_MARK) and "版本 " in old
    assert pin.startswith("📌 #5001 · 小美合作测试群（2 项）\n\n1. ") and "\n\n2. " in pin
    assert pin.endswith(words.CLEAN_HOW.format(b=5001))
    assert "速运" not in pin and "版本" not in pin and words.CARD_MARK not in pin
    assert "<untrusted>" in loop.fence_card(pin).split("第 1 项")[0]
    d.operator_says("看 5001")
    assert d.told()[-1].startswith(words.CARD_MARK) and "版本 " in d.told()[-1]
    d.operator_says("执行 5002", quote=pin)
    assert not d.relay.sends_to(GROUP)
    d.operator_says("执行 2", quote=pin)
    assert d.relay.sends_to(GROUP) == ["到货后麻烦告诉我一声～"]
    assert "✅ #5001" in d.told()[-1]
    d.operator_says("执行", quote=pin)
    assert "预览或范围已变" in d.told()[-1] and len(d.relay.sends_to(GROUP)) == 1
    d.operator_says("取消 5001 的 1")
    assert d.item()["state"] == "cancelled" and not d.client.calls


def test_long_card_and_mismatched_quotes(door):
    d = door
    for n in range(3):
        d.propose(HER, str(n) + "分段" * 630)
    d.w._send_card(d.proposals.card("x1", 1))
    d.w._flush()
    assert len(d.told()) >= 3
    for part in d.told():
        assert len(part) <= watch.PART_CHARS
        assert watch.resolve_quoted_approval("取消", part) == "取消 5001"
    assert watch.resolve_quoted_approval("执行", "普通文字\n" + d.told()[0]) is None
    assert watch.resolve_quoted_approval("执行", "📌 #5001234 · 群") is None
    d.operator_says("执行 5001 的 1、3", quote=d.told()[-1])
    assert [m[0] for m in d.relay.sends_to(HER)] == ["0", "2"]


def test_risk_and_readback(env, fake):
    env.settings.card_style = "clean"
    fake.preview = lambda args: (0, preview_text(args[1], extra="白帽现货为 0\n错色需复核\n7 天内重寄\n佣金 28% 特批"), "")
    assert not env.call("propose_sample_order", SAMPLE).error
    card = env.proposals.card("s1", env.turn)
    assert all("⚠️ " + risk in card for risk in ("白帽现货为 0", "错色需复核", "7 天内重寄", "佣金 28% 特批"))
    # This fake reports ZTO even though the sample policy picked SF.
    assert "⚠️ 快递选定 SF.DIANSHNAG，请核对预览中的快递" in card
    assert "聚水潭 / 平台说" not in card and "寄样 2 顶" in card and not fake.writes()
    result = env.proposals.operator_line("s1", "执行 1")
    assert "✅ #1 已完成：寄样单 YP2612090000001（待发货）" == result.text
    assert len(fake.writes()) == 1
    env.proposals._db.close()


def test_real_named_platform_preview(shop):
    env, _, configure, _ = shop
    env.settings.card_style = "clean"
    configure(ACTIVE)
    out = env.call("propose_platform_action", ASK)
    assert not out.error, out.text
    card = env.proposals.card("s1", env.turn)
    print(card)
    assert all(i not in card for i in ITEMS) and "要做的" not in card and "按编码在商品目录" not in card
    assert all(f"测试帽{i}" in card and f"三平台到手 {price} 元" in card for i, price in enumerate(NET))
    assert "4 款" in card and "25%" in card and "共同有效至" in card
    assert all("⚠️" in line for line in card.splitlines() if "跨期" in line)
    assert all(i in env.proposals.operator_line("s1", "看 1").text for i in ITEMS)


@pytest.mark.parametrize("suffix", ["md", "TXT", "Json"])
def test_no_text_attachment(door, suffix):
    ctx = Ctx(door.settings, "s", door.settings.workspace, notify=lambda *a: pytest.fail("unexpected notification"))
    result = door.registry.call(ctx, "notify_operator", {"text": "多款清单", "files": ["outbox/清单." + suffix]})
    assert result.error and ".xlsx" in result.text


def test_model_redaction_and_short_alert(door):
    door.w.tell_model("已整理。assets/款表.xlsx 和 C:\\店铺\\表.xlsx\n📌 #99\nhttps://example.org/assets/a")
    door.w._flush()
    msg = door.told()[-1]
    assert msg.startswith("已整理") and "📌" not in msg and "款表" not in msg and "店铺" not in msg
    assert "https://example.org/assets/a" in msg
    assert "⚠️ 聚水潭掉线" in door.w._alert_words("jst", "连接失败")
    assert "小时" not in door.w._alert_words("jst", "连接失败")
    msg = ships.format_sent_message({"kind": "sent", "parcels": [dict(courier="顺丰速运_电商", waybill="SF000123456")]})
    assert "顺丰 SF000123456" in msg and "电商" not in msg


@pytest.mark.parametrize("state,icon", [("unknown", "⚠️"), ("failed", "❌")])
def test_not_done(state, icon):
    step = Step(1, "操作", False, ["没有完成", "long stdout"], "", state)
    out = receipt(5001, [step], [{"n": 1, "kind": "order"}], [], [], [2], [])
    assert out.startswith(icon) and "stdout" not in out and "未执行第 2 项" in out
    if state == "unknown":
        assert "勿重做" in out and "已处理 5001 的 1" in out


def read_when(status, check):
    end = time.monotonic() + 5
    last_error = None
    while time.monotonic() < end:
        try:
            view = json.loads(status.path.read_text("utf-8"))
        except (FileNotFoundError, PermissionError) as exc:
            # First publication or a Windows handle conflict during replacement.
            last_error = exc
        else:
            last_error = None
            if check(view):
                return view
        time.sleep(.01)
    if last_error:
        raise last_error
    pytest.fail("timed out waiting for live_status")


def test_watcher_integration(door):
    d = door
    d.w._start_live()
    status = d.w.live
    assert status
    d.relay.event(HER, "other")
    d.step()
    view = read_when(status, lambda v: v["stage"] == "settling")
    assert view["queued"][0]["wait_left_sec"] > 0 and view["mode"]["card_style"] == "clean"
    status.platform("site", True)
    assert status.snapshot()["health"]["wx_shop"]["status"] == "unknown"
    proposing_run(d, "测试回复私聊内容")
    d.step(25)
    pin = d.told()[-1]
    assert pin.startswith("📌 #5001 · 小美测试\n") and "（1 项）" not in pin
    view = read_when(status, lambda v: v["recent"] and v["today"]["waiting_cards"] == 1)
    row = view["recent"][0]
    assert row["card_id"] == 5001 and row["model_calls"] == 3 and row["tool_calls"] == 3
    assert "按图认款与三栏对图" in str(row) and "测试回复私聊内容" not in str(view)
    assert view["today"]["tokens_total"] == 21
    d.operator_says("执行", quote=pin)
    view = read_when(status, lambda v: v["recent"][0]["kind"] == "execution")
    assert view["today"]["waiting_cards"] == 0 and "执行已批准" in str(view)
    d.client.replies += [ModelError("network", "不能记录的原文")]
    d.look()
    assert status.snapshot()["recent"][0]["status"] == "error"
    d.w.shutdown()
    read_when(status, lambda v: v["state"] == "stopped")


def meter():
    return SimpleNamespace(outcome="noop", quiet_deferred=False)


def test_concurrent_status_and_privacy(tmp_path):
    status = live.LiveStatus(SimpleNamespace(agent_home=tmp_path), refresh=None)
    status.start()
    wait = threading.Barrier(3, timeout=5)
    sensitive = ["13800138000", "测试路12号", "sk-secret", "私聊原文不进文件"]

    def run(name, tool):
        with live.tracking(status, "look", meter()):
            live.stage("reading", name=name, kind="group")
            with live.span("tool", tool=tool) as stats:
                if tool == "propose_sample_order":
                    live.stage("proposing")
                wait.wait()
                wait.wait()
                stats.update(error=tool == "hat_match", text=sensitive)
    try:
        with ThreadPoolExecutor(2) as pool:
            futures = [pool.submit(run, "甲群", "hat_match"), pool.submit(run, " ".join(sensitive), "propose_sample_order")]
            wait.wait()
            view = read_when(status, lambda v: len(v["active_jobs"]) == 2 and all(j["detail"] for j in v["active_jobs"]))
            wait.wait()
            for f in futures:
                f.result()
        assert {j["stage"] for j in view["active_jobs"]} == {"thinking", "proposing"}
        assert {j["chat_name"] for j in view["active_jobs"]} == {"甲群", "群聊"}
        status.poll(False)
        final = read_when(status, lambda v: v["stage"] == "degraded")
        assert final["today"]["looked"] == 2 and final["today"]["error_steps"] == 1
        assert {r["status"] for r in final["recent"]} == {"ok", "error"}
        assert all(x not in str(view) + str(final) for x in sensitive)
    finally:
        status.stop()


def test_clock_p95_rollover_and_fail_open(tmp_path):
    tick = [1800000000.]
    status = live.LiveStatus(SimpleNamespace(agent_home=tmp_path, live_slow_sec=29), lambda: tick[0], lambda: tick[0])
    for i in range(1, 41):
        with live.tracking(status, "look", meter()):
            with live.span("llm", step=1, total=2) as stats:
                tick[0] += i
                stats["usage"] = {"in": 30, "out": 2, "key": "secret"}
    view = status.snapshot()
    assert len(view["recent"]) == 30 and view["recent"][0]["badge"] == "偏慢"
    assert view["today"]["p95_sec"] == 38 and view["today"]["tokens_total"] == 1280
    assert view["recent"][0]["spans"][0]["duration_ms"] == 40000
    assert "secret" not in str(view)
    tick[0] += 86400
    assert status.snapshot()["today"]["tokens_total"] == 0
    status.path.mkdir()
    status._write(view)
    assert not list(tmp_path.glob(".live-*"))


def test_stream_on_loopback(tmp_path, server):
    status = live.LiveStatus(SimpleNamespace(agent_home=tmp_path))
    server.add(Answer(oa_events(delta(reasoning_content="私密推理"), delta(content="测试"),
                                delta(tool_calls=[{"index": 0, "id": "c1", "function": {"name": "lookup", "arguments": "{}"}}]),
                                delta(finish="tool_calls"), usage_chunk(11, 8))))
    with live.tracking(status, "operator", meter()):
        with live.span("llm", step=1) as stats:
            stats["usage"] = ask(client(tmp_path, server)).usage
    row = status.snapshot()["recent"][0]
    s = row["spans"][0]
    assert s["ttft_ms"] <= s["first_tool_ms"] <= s["duration_ms"] and s["think_ms"] >= 0
    assert row["tokens_in"] == 11 and row["tokens_out"] == 8
    assert "私密推理" not in str(row)


def test_decision_does_not_authorize(door):
    from src.agent import picks, sheetseen
    from test_agent_p12_picks import DECISION, SAMPLE as SHEET, SHA1, SHA2
    picks.sidecar_of(door.sheet).write_text(json.dumps(SHEET), encoding="utf-8")
    door.client.replies += [rep("", ("chat_read", {"target": HER}), ("compare_sheet", {})),
                            rep("", ("notify_operator", {"text": DECISION + "\n或回全对"})), rep("请店主决定")]
    door.look()
    assert door.told()[-1].endswith("回「按推荐」选方案，按图单编号回复认图（均不建单）")
    door.client.replies += [rep("收到"), rep("收到")]
    door.operator_says("按推荐")
    assert not sheetseen.confirmed(door.settings, [SHA1, SHA2], now=door.clock())
    task = picks.scope(door.w.state["pending_picks"][-1])
    door.operator_says("全对")
    assert set(sheetseen.confirmed(door.settings, [SHA1, SHA2], now=door.clock(), scope=task)) == {SHA1, SHA2}
    assert not door.proposals.waiting() and not door.relay.sends_to(HER)


def test_restart_same_day_keeps_counts_without_importing_text(tmp_path):
    cfg = SimpleNamespace(agent_home=tmp_path)
    status = live.LiveStatus(cfg)
    with live.tracking(status, "look", meter()):
        with live.span("llm", step=1) as trace:
            trace.update(usage={"in": 1, "out": 2})
    status._write(dict(status.snapshot(), recent=[{"test": "untrusted"}]))
    fresh = live.LiveStatus(cfg)
    assert fresh.snapshot()["today"] == status.snapshot()["today"]
    assert "untrusted" not in str(fresh.snapshot())


def test_retry_counted_separately(tmp_path, server):
    from test_agent_llm_stream import as_json
    status = live.LiveStatus(SimpleNamespace(agent_home=tmp_path))
    server.add(as_json({"error": {"message": "stream_options not supported"}}, 400),
               Answer(oa_events(delta(content="完成"), delta(finish="stop"), usage_chunk(6, 3))))
    with live.tracking(status, "operator", meter()):
        with live.span("llm", step=1) as stats:
            stats["usage"] = ask(client(tmp_path, server)).usage
    view = status.snapshot()
    assert view["today"]["model_calls"] == 2 and view["today"]["tokens_total"] == 9
    assert [s["status"] for s in view["recent"][0]["spans"]] == ["recovered", "ok"]
    assert view["today"]["error_steps"] == view["today"]["errors"] == 0
    assert view["today"]["recovered_steps"] == 1


def test_background_heartbeat_and_tool_workers(door, monkeypatch):
    monkeypatch.setattr(live, "HEARTBEAT", .1)
    door.w._start_live()
    status = door.w.live
    door.client.replies += [rep("", ("chat_read", {"target": HER}), ("chat_read", {"target": HER})),
                            rep("", ("no_such_tool_sensitive_name", {})), rep("结束")]
    door.look()
    view = read_when(status, lambda v: v["recent"])
    row = view["recent"][0]
    assert row["tool_calls"] == 3 and row["error_steps"] == 1
    assert "no_such_tool" not in str(view) and row["status"] == "error"
    door.clock.advance(5)
    read_when(status, lambda v: v["heartbeat_at"] > view["heartbeat_at"])
    door.w.state["recovery"] = "原始错误不能外泄"
    view = read_when(status, lambda v: v["stage"] == "degraded")
    assert "原始错误" not in str(view)


def test_heartbeat_poll_tolerates_busy_file_but_not_bad_json(tmp_path, monkeypatch):
    status = live.LiveStatus(SimpleNamespace(agent_home=tmp_path))
    status._write(status.snapshot())
    original = type(tmp_path).open
    failures = [PermissionError(13, "busy"), FileNotFoundError()]

    def opening(path, *args, **kwargs):
        if path == status.path and failures:
            raise failures.pop()
        return original(path, *args, **kwargs)

    monkeypatch.setattr(type(tmp_path), "open", opening)
    assert read_when(status, lambda v: True)["state"] == "running"
    assert not failures
    status.path.write_text("{")
    with pytest.raises(json.JSONDecodeError):
        read_when(status, lambda v: True)


def test_heartbeat_restart_after_busy_read(tmp_path, monkeypatch):
    cfg = SimpleNamespace(agent_home=tmp_path)
    status = live.LiveStatus(cfg)
    status.today["looked"] = 7
    status._write(status.snapshot())
    original = type(tmp_path).read_text
    attempts = []

    def busy(path, *args, **kwargs):
        if path == status.path:
            attempts.append(path)
            if len(attempts) == 1:
                raise PermissionError(13, "busy")
        return original(path, *args, **kwargs)

    monkeypatch.setattr(type(tmp_path), "read_text", busy)
    assert live.LiveStatus(cfg, clock=lambda: status.started).today["looked"] == 7
    assert len(attempts) == 2


@pytest.mark.parametrize("persistent", [False, True])
def test_heartbeat_replace_contention(tmp_path, monkeypatch, persistent):
    status = live.LiveStatus(SimpleNamespace(agent_home=tmp_path))
    status._write(status.snapshot())
    original = live.os.replace
    attempts = []

    def busy(src, dst):
        if dst == status.path:
            attempts.append(src)
            assert json.loads(dst.read_text("utf-8"))["state"] == "running"
            if persistent or len(attempts) <= 2:
                raise PermissionError(13, "busy")
        return original(src, dst)

    monkeypatch.setattr(live.os, "replace", busy)
    status.closed = True
    status._write(status.snapshot())
    assert 3 <= len(attempts) <= 5 and len(set(attempts)) == 1
    assert json.loads(status.path.read_text("utf-8"))["state"] == ("running" if persistent else "stopped")
    assert not list(tmp_path.glob(".live-*"))


def test_clean_draft_link_and_timer_preserved():
    item = {"kind": "platform", "n": 1}
    action = Step(1, "共链", True, ["已做好", "可复制草稿", "抖音（大小号共用） https://example.org/link"], "", "done")
    text = receipt(9, [action], [item], [], [], [], [])
    assert "未发送" in text and "https://example.org/link" in text
    action.lines = ["定时 #8，尚未发出"]
    item.update(kind="send", payload={"deliver_at": 123})
    assert "尚未发出" in receipt(9, [action], [item], [], [], [], [])
