"""Offline regression for legacy restart bursts and misleading desktop errors."""
from pathlib import Path
from types import SimpleNamespace

import pytest

from agent_wechat_support import ADMIN, HER, GROUP, OTHER
from test_agent_loop import rep
from test_agent_p19 import fake_door, close_watcher
from src.agent import live_status as live, router
from src.agent.base import READ, Tool, ToolResult
from src.agent.llm import ModelError
from src.agent.tools import assist_tools
from src.web.agent_views import traces
from tools.agent_recovery import review

LIMIT = "最近 10 分钟助手已经读了 30 次平台和聊天：先停一下，过 7 分钟再查（查得太密聚水潭会要验证码，机器人用的是同一个登录）"


def test_review_old_feed_without_waking_historical_chats():
    with fake_door() as (d, _):
        w = d.w
        old = d.clock() - 4 * 86400
        for c in d.relay.chats.values():
            c["last_at"] = old
        d.relay.first = 1296
        d.relay.last = 1295
        d.relay.flags["dropped"] = True
        d.relay.event(HER, at=old, created=old)
        d.relay.event(GROUP, at=old, created=old, n=5)
        d.relay.event(GROUP, at=old+1, created=old+1)
        w.state.update(cursor=1298, source_id="", alive_at=d.clock()-3600)
        d.relay.say(ADMIN, "执行 5001", at=d.clock()-1800)
        w._recover_feed("迁移补扫，待核账")
        w.state["last_ok"] = 0
        w._save()
        w._quarantine()
        w._receive(w.relay.events(w.state["cursor"] or 0, 0, 100))
        assert w.state["received"] == 3 and len(w.state["recovery_seen"]) == 1
        close_watcher(w)
        d.w = None
        home = Path(d.settings.agent_home).parent
        before = review(home)
        assert before["inbox"] == before["chats"] == 0
        assert before["legacy_chats"] == 2 and before["legacy_events"] == 7
        assert before["gaps"] == [[1, 1295, "pruned"]]
        review(home, before["token"])
        d.restart()
        d.step(30)
        assert not d.client.calls and not d.w.state["pending"] and not d.relay.went
        assert d.w.state["autonomy"]["mode"] == "manual"
        d.relay.event(HER, at=d.clock())
        d.step()
        assert d.w.state["pending"][HER]["n"] == 1


def test_preserve_preexisting_pending_and_newer_or_late_messages():
    with fake_door() as (d, _):
        w = d.w
        old = d.clock() - 86400
        w._schedule(HER, "private", old)
        w.state.update(cursor=8, source_id="", alive_at=d.clock()-3600)
        w._recover_feed("迁移补扫，待核账")
        def event(ref, i, **kw):
            w._event(dict(dict(id=i, ref=ref, who="other", at=old, created=old), **kw))
        event(HER, 1)
        event(GROUP, 2, late=True)
        event(OTHER, 3, created=d.clock())
        event(HER, 9)
        assert w.state["legacy_chats"] == {HER: 1}
        assert {r: p["n"] for r, p in w.state["pending"].items()} == {HER: 2, GROUP: 1, OTHER: 1}


@pytest.mark.parametrize("code,out,seconds", [
    (1, LIMIT.replace("平台和聊天：", "平台：平台读取过于频繁，"), 420),
    (1, "网关聊天读取限频，请过 15 秒再读", 15),
    (1, LIMIT, 420), (0, LIMIT, 0), (1, "聊天材料\n"+LIMIT, 0)])
def test_only_cli_refusal_signals_read_limit(monkeypatch, code, out, seconds):
    monkeypatch.setattr(assist_tools, "run_cached", lambda *a: (code, out, ""))
    spec = next(s for s in assist_tools.specs() if s.name == "chat_read")
    result = assist_tools.run_command(None, ["chat"], spec, {})
    assert result.retry_read_sec == seconds


def test_online_sheet_limit_uses_its_own_refusal_status(monkeypatch):
    refusal = "拒绝：" + LIMIT.replace("平台和聊天：", "平台：平台读取过于频繁，")
    monkeypatch.setattr(assist_tools, "run_cached", lambda *a: (2, refusal, ""))
    spec = next(s for s in assist_tools.specs() if s.name == "doc_info")
    assert assist_tools.run_command(None, ["doc", "info"], spec, {}).retry_read_sec == 420


def test_prefetch_wait_survives_restart_and_coalesces_new_messages():
    with fake_door() as (d, mp):
        read = d.registry.get("chat_read")
        mp.setattr(read, "run", lambda *a: ToolResult("private", error=True, retry_read_sec=420))
        d.w._start_live()
        d.look()
        assert not d.client.calls and not d.told()
        snap = d.w.live.snapshot()
        assert snap["today"]["requeues"] == 1 and snap["today"]["errors"] == 0
        assert snap["recent"][0]["status"] == "waiting" and "读取限流" in snap["recent"][0]["summary"]
        close_watcher(d.w)
        d.restart()
        assert d.w.state["pending"][HER]["gateway_limit"] is True
        d.relay.event(HER)
        d.step(30)
        assert d.w.state["pending"][HER]["n"] == 2 and not d.told() and not d.client.calls
        mp.setattr(read, "run", lambda *a: ToolResult("聊天示例"))
        d.client.replies.append(rep("已核实"))
        d.step(391)
        assert not d.w.state["pending"] and len(d.client.calls) == 1 and not d.told()


def test_limit_mid_turn_does_not_generate_a_request_for_help():
    with fake_door() as (d, mp):
        def read(ctx, args):
            return ToolResult("ok") if args.get("last") == 20 else ToolResult("private", error=True, retry_read_sec=120)
        mp.setattr(d.registry.get("chat_read"), "run", read)
        d.w._start_live()
        d.client.replies += [rep("", ("chat_read", {"target": HER})), rep("不要调用")]
        d.look()
        assert len(d.client.calls) == 1 and not d.told() and HER in d.w.state["pending"]
        row = d.w.live.snapshot()["recent"][0]
        assert row["status"] == "waiting" and row["error_steps"] == 0
        assert traces({"recent": [row]}, {"status": "waiting"})[0]["spans"][-1]["reason"] == "读取限流"


def test_retry_exhausted_is_visible():
    with fake_door() as (d, mp):
        mp.setattr(d.registry.get("chat_read"), "run", lambda *a: ToolResult("private", error=True, retry_read_sec=60))
        d.settings.rate_requeue_max = 1
        d.w._start_live()
        d.look()
        d.step(61)
        assert HER not in d.w.state["pending"] and len(d.told()) == 1
        snap = d.w.live.snapshot()
        assert snap["today"]["errors"] == 1 and snap["recent"][0]["status"] == "error"
        assert "读取限流" in snap["recent"][0]["summary"]


def test_failed_retry_and_execution_are_not_hidden(tmp_path):
    status = live.LiveStatus(SimpleNamespace(agent_home=tmp_path))
    with live.tracking(status, "look", SimpleNamespace(outcome="error")):
        with pytest.raises(ModelError), live.span("llm"):
            live.begin_request()
            live.failed_request()
            live.begin_request()
            raise ModelError("auth", "sensitive")
        with live.span("execution", bundle=5001) as stats:
            stats["error"] = True
    view = status.snapshot()
    assert view["today"]["errors"] == 1 and view["today"]["error_steps"] == 3
    assert "模型鉴权失败" in str(view) and "sensitive" not in str(view)


def test_routing_signal_is_not_a_business_failure(tmp_path):
    fast = router.FastRegistry(None, deep=["handcard_make"])
    result = fast.call(None, "handcard_make", {})
    assert result.error and result.issue == "route"
    status = live.LiveStatus(SimpleNamespace(agent_home=tmp_path))
    with live.tracking(status, "look", SimpleNamespace(outcome="noop")):
        with live.span("tool", tool="handcard_make") as stats:
            stats.update(error=True, reason=result.issue)
    row = status.snapshot()["recent"][0]
    assert row["status"] == "ok" and row["spans"][0]["reason"] == "转完整处理"


def test_previous_outage_is_not_a_current_probe():
    with fake_door() as (d, _):
        d.w.health.note_down("site", d.clock())
        d.w._start_live()
        snap = d.w.live.snapshot()
        assert not snap["alerts"] and snap["health"]["site"]["checked_at"] == 0
        d.w._platform_down("site")
        assert "选款网站掉线" in d.w.live.snapshot()["alerts"]
        d.w._platform_up("site")
        assert not d.w.live.snapshot()["alerts"]


def test_duplicate_recovery_silent_but_preserves_held_chats():
    with fake_door() as (d, _):
        for ref in (HER, OTHER):
            d.w.health.note_down("dy", d.clock(), hold=dict(ref=ref, since=d.clock(), kind="private", n=1))
            d.w._platform_up("dy")
            d.w._flush()
        assert len([x for x in d.told() if "平台恢复" in x]) == 1
        assert set(d.w.state["pending"]) == {HER, OTHER}


def test_other_chats_wait_without_repeated_cli_or_model_calls():
    with fake_door() as (d, mp):
        calls = []
        def limited(ctx, args):
            calls.append(args)
            return ToolResult("private", error=True, retry_read_sec=120)
        mp.setattr(d.registry.get("chat_read"), "run", limited)
        d.look()
        d.look(GROUP)
        assert len(calls) == 1 and not d.told() and not d.client.calls
        assert d.w.state["pending"][GROUP]["due"] == d.w.state["pending"][HER]["due"]


def test_limit_after_proposal_never_requeues_or_auto_executes():
    with fake_door() as (d, mp):
        def read(ctx, args):
            if args.get("before"):
                return ToolResult("private", error=True, retry_read_sec=120)
            return ToolResult("ok")
        mp.setattr(d.registry.get("chat_read"), "run", read)
        d.client.replies += [rep("", ("chat_read", {"target": HER})),
                             rep("", ("propose_wechat_send", {"chat": HER, "text": "测试提议"})),
                             rep("", ("chat_read", {"target": HER, "before": 100}))]
        d.look()
        assert not d.w.state["pending"] and not d.relay.sends_to(HER)
        assert d.item()["state"] == "proposed" and d.told()


def test_site_tier_does_not_report_site_health_from_a_profile():
    from src.agent.health import signals
    assert not signals("site_tier_check", {}, "来自档案：选款网站登录失效")
    assert signals("site_tier_check", {}, "连接超时", True) == {"jst": "连接超时"}


def test_old_day_totals_and_malformed_optional_counters(tmp_path):
    cfg = SimpleNamespace(agent_home=tmp_path)
    status = live.LiveStatus(cfg)
    status._write(dict(status.snapshot(), today={"errors": 3, "error_steps": 4}))
    today = live.LiveStatus(cfg).snapshot()["today"]
    assert today["errors"] == 3 and today["error_steps"] == 4 and today["requeues"] == 0
    status._write(dict(status.snapshot(), today=None))
    assert live.LiveStatus(cfg).snapshot()["today"]["errors"] == 0


def test_platform_wait_does_not_block_other_chats():
    with fake_door() as (d, _):
        d.registry.add(Tool("platform_probe", "查平台", {"type": "object", "properties": {}}, READ,
                            lambda *a: ToolResult("busy", error=True, retry_read_sec=120)))
        d.client.replies += [rep("", ("platform_probe", {})), rep("ok")]
        d.look()
        d.look(GROUP)
        assert len(d.client.calls) == 2
        assert HER in d.w.state["pending"] and GROUP not in d.w.state["pending"]
