"""素材榜与分析。复用离线的模型、千川和群消息替身。"""
import json

import pytest

from src.live_ops import commands
from src.live_ops.context import wants_fresh
from test_live_ops_v2_watch import _Reply, rig


@pytest.mark.parametrize("source, label", [("engine", "引擎缓存"), ("dashboard", "看板缓存"), ("live", "实时直查")])
def test_rank_time_and_invalid_orders(rig, monkeypatch, source, label):
    bad = [True, False, None, "3", float("inf"), float("nan"), -1, {}]
    rows = [{"orders": n, "material_id": "不应上榜"} for n in bad]
    rows += [{"orders": n, "material_id": str(i)} for i, n in enumerate([0, 7, 6.0])]
    stamp = "2026-12-01T11:12:13+08:00"
    monkeypatch.setattr(rig.engine, "video_snapshot", lambda **kw: {
        "plan": {"id": "123456"}, "from_cache": source != "live", "cache_source": source,
        "snapshot_at": stamp, "videos": rows,
    })
    ranked = commands.read_command(rig.engine, {}, "素材成交榜").text
    assert label in ranked and stamp in ranked and "不应上榜" not in ranked
    assert "另有 8 条" in ranked
    assert ranked.index("7 单") < ranked.index("6 单") < ranked.index("0 单")
    del rows[len(bad):]
    empty = commands.read_command(rig.engine, {}, "素材成交榜").text
    assert "无法排名" in empty and label in empty and stamp in empty


@pytest.mark.parametrize("text", ["最新素材成交榜", "素材成交排名 最新", "实时素材成交排名"])
def test_rank_followup_and_explicit_fresh(rig, monkeypatch, text):
    calls = []

    def read(**kw):
        calls.append(kw)
        return {"plan": {"id": "123456"}, "from_cache": False, "videos": [{"material_id": "34567", "orders": 6}]}

    monkeypatch.setattr(rig.engine, "video_snapshot", read)
    question = "投 乘方 123456 " + text
    advisor = rig.watch.advisor
    reply = advisor.ask(question)
    assert calls == [{"scene": "overall", "plan_id": "123456", "fresh": True}]
    assert not rig.client.calls and not rig.store.pending() and "6 单" in reply
    assert [m["role"] for m in advisor.history] == ["user", "assistant"]
    assert advisor.history[0]["content"][0]["text"] == question
    assert advisor.history[1]["content"][0]["text"] == reply
    advisor.ask("第一条是哪一个？")
    assert rig.client.calls[-1]["messages"][1]["content"][0]["text"] == reply


@pytest.mark.parametrize("mode", ["before", "after", "error"])
def test_local_rank_deadline_or_safe_failure(rig, monkeypatch, mode):
    advisor = rig.watch.advisor
    seen = []

    def read(**kw):
        seen.append(kw)
        if mode == "error":
            raise OSError("原始错误和私密数据")
        rig.wall.t += rig.settings.advisor_budget_sec
        return {"plan": {"id": "123456"}, "videos": []}

    monkeypatch.setattr(rig.engine, "video_snapshot", read)
    if mode == "before":
        monkeypatch.setattr(advisor, "_timed_out", lambda: True)
    reply = advisor.ask("素材成交排名")
    assert bool(seen) == (mode != "before")
    assert not rig.client.calls and not rig.fake.executed()
    if mode == "error":
        assert "查询未完成" in reply and "私密数据" not in reply
        assert advisor.history[-1]["content"][0]["text"] == reply
    else:
        assert "没查完" in reply and not advisor.history
    trace = (rig.settings.workspace / "logs" / "live_trace.jsonl").read_text(encoding="utf-8")
    record = next(e for e in map(json.loads, trace.splitlines()) if e["stage"] == "advisor")
    assert not record["ok"] and record["cards"] == 0 and "私密数据" not in trace


@pytest.mark.parametrize("text", ["分析素材效果", "看看视频净 ROI", "视频表现怎么样", "分析素材效果和净ROI"])
def test_analysis_can_read_other_tables_but_never_prepare(rig, text):
    rig.client.replies += [_Reply("", [("live_prepare_action", {"action": "plan_roi", "params": {"to": 19.5}})]),
                           _Reply("查询结束")]
    assert rig.watch.advisor.ask(text) == "查询结束"
    tools = {tool.name for tool in rig.client.calls[0]["tools"]}
    assert {"live_videos", "live_snapshot", "live_dashboard_trend", "live_read_note"} <= tools
    assert not any(t.startswith("live_prepare") for t in tools)
    assert not rig.store.pending() and not rig.fake.executed()
    assert rig.client.calls[1]["messages"][-1]["content"][0]["error"] is True


@pytest.mark.parametrize("text", ["不要实时", "不用最新", "别看实时", "无需刷新最新", "不必实时", "不需要实时"])
def test_negated_fresh(text):
    assert not wants_fresh(text)
    assert wants_fresh(text + "，改查最新数据")
    assert not commands.standalone_read(text + "素材成交榜")


def test_current_analysis_followup_cannot_fall_back_to_old_snapshot(rig, monkeypatch):
    flags = []

    def videos(**kw):
        flags.append(kw["fresh"])
        return {"plan": {"id": "123456"}, "videos": []}

    monkeypatch.setattr(rig.engine, "video_snapshot", videos)
    monkeypatch.setattr(rig.engine, "snapshot", videos)
    rig.client.replies += [_Reply("", [("live_snapshot", {})]), _Reply("核对完毕")]
    assert rig.watch.advisor.ask("分析实时素材净ROI") == "核对完毕"
    assert flags == [True, True]
