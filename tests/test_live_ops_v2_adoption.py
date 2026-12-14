"""LiveOps v2 Phase 2 离线测试：大模型建议台账（A1..An）、状态自动同步、采用率快轨与下播归档。

全部离线：千川命令行用 ``RealQc`` / ``FakeQc``，模型用 ``FakeClient``，不发真实请求、不写真实账号或密钥。
"""

from __future__ import annotations

import copy
import json
import sqlite3
from datetime import datetime, timedelta

import pytest

from src.live_ops import commands, settings as live_settings
from src.live_ops.advisor import Advisor, TOOL_NAMES
from src.live_ops.sentinel import Sentinel
from src.live_ops.store import LiveStore, normalize_advice_id
from src.live_ops.watch import handle_fast_command_is_known
from test_live_ops_engine import APPROVER, CUSTOM, HOST, LIMITS, NOBID, PLAN, Clock, RealQc, _real_task
from test_live_ops_v2_sentinel import advance, nobid_task
from test_live_ops_v2_watch import ADMIN_REF, GROUP_REF, FakeClient, FakeRelay, _Reply, wait_for


@pytest.fixture
def rig(tmp_path, monkeypatch):
    home = tmp_path / "home"
    (home / "agent").mkdir(parents=True)
    key = home / "key"
    key.write_text("sk-test-not-real\n", encoding="utf-8")
    ws = tmp_path / "live-ops-workspace"
    ws.mkdir()
    (ws / "limits.json").write_text(json.dumps(LIMITS), encoding="utf-8")
    config = {
        "relay_url": "http://127.0.0.1:8790", "token": "invented",
        "platforms": {"dy": str(tmp_path / "dy"), "node_bin": "/fake/node"},
        "agent": {"provider": {"protocol": "openai", "base_url": "https://api.deepseek.com",
                               "model": "kimi-k3.1-pro", "key_file": str(key)}},
        "live_ops": {"workspace": str(ws), "chat_name": "直播投放专群"},
    }
    (home / "config.json").write_text(json.dumps(config), encoding="utf-8")
    (home / "agent" / "watch.json").write_text(json.dumps(
        {"marks": {GROUP_REF: {"scope": "ignore", "scope_at": 1_800_000_000.0}}}))
    monkeypatch.setenv("CLAUDE_RELAY_HOME", str(home))
    settings = live_settings.load(home / "config.json")
    fake = RealQc()
    fake.tasks[NOBID]["durationHours"] = 1
    clock = Clock()
    wall = type("Wall", (), {"t": 1_800_000_000.0, "__call__": lambda self: self.t})()
    engine = live_settings.load_qc_engine().Engine(ws, copy.deepcopy(LIMITS), fake, now=clock, hostname=lambda: HOST)
    store = LiveStore(ws, now=lambda: clock().timestamp())
    relay = FakeRelay()
    client = FakeClient()
    advisor = Advisor(settings, engine, store, client=client)
    yield type("Rig", (), {"settings": settings, "fake": fake, "clock": clock, "wall": wall, "engine": engine,
                           "store": store, "relay": relay, "client": client, "advisor": advisor, "ws": ws})
    store.close()


def approve(rig, text):
    return commands.execute_approval(rig.engine, rig.store, commands.parse_approval(text), APPROVER)


# ---- 1. 老库无损迁移与关库幂等 ----------------------------------------------------------------------------------------------


def test_legacy_db_migrates_without_losing_approvals_and_closed_store_is_safe(tmp_path):
    ws = tmp_path / "legacy-ws"
    ws.mkdir()
    db_file = ws / "live_ops.db"
    conn = sqlite3.connect(str(db_file))
    conn.executescript("""
        CREATE TABLE approvals (
            plan_id TEXT PRIMARY KEY, digest TEXT NOT NULL, action TEXT NOT NULL,
            group_id TEXT NOT NULL DEFAULT '', source TEXT NOT NULL DEFAULT 'fast',
            status TEXT NOT NULL DEFAULT 'pending', created_at TEXT NOT NULL,
            expires_ts REAL NOT NULL, card_text TEXT NOT NULL, result_json TEXT
        );
        INSERT INTO approvals (plan_id, digest, action, status, created_at, expires_ts, card_text)
        VALUES ('Q7', 'sha256:old', 'plan_roi', 'executed', '2026-12-11T20:00:00+08:00', 1999999999, '旧卡');
    """)
    conn.commit()
    conn.close()

    store = LiveStore(ws, now=lambda: 1_800_000_000.0)
    assert store.get("Q7")["card_text"] == "旧卡"
    tables = {r[0] for r in store._db.execute("SELECT name FROM sqlite_master WHERE type='table'")}
    assert {"approvals", "advice"} <= tables
    rec = store.record_advice(model="kimi-k3.1-pro", kind="verbal", category="观望", summary="先观望一轮")
    assert rec["advice_id"] == "A1" and store.next_advice_id() == "A2"
    store.close()
    store.close()                                       # 重复关闭幂等
    assert store.next_advice_id() == ""
    assert store.get_advice("A1") is None
    assert store.mark_advice("A1", "adopted") is None
    assert store.sync_proposal_advice() == 0
    assert store.list_advice() == []
    assert store.adoption_stats()["total"] == 0
    assert store.record_advice(summary="关库后") == {}


def test_normalize_advice_id():
    assert normalize_advice_id("a1") == "A1" and normalize_advice_id("Ａ０２") == "A2"
    assert normalize_advice_id("Q1") == "" and normalize_advice_id("") == ""


# ---- 2. 提案自动记账与状态自动同步 ------------------------------------------------------------------------------------------


def test_ai_proposals_record_one_per_batch_and_fast_sentinel_excluded(rig):
    rig.fake.tasks[NOBID]["durationHours"] = 1
    rig.engine.snapshot(fresh=True)                     # 分配 #1
    rig.advisor._prepare_one("heat_stop", {"task": "#1"})
    rig.advisor.registry.call(rig.advisor.ctx, "live_prepare_stack", {"budget": 100, "durations": [1, 1.5, 2], "video": "短檐"})
    rig.advisor.registry.call(rig.advisor.ctx, "live_prepare_rebuild", {"ref": "#1"})

    rows = rig.store.list_advice()
    assert len(rows) == 3 and [r["advice_id"] for r in rows] == ["A3", "A2", "A1"]
    assert [r["kind"] for r in rows] == ["proposal"] * 3
    assert [r["category"] for r in rows] == ["重建", "叠投", "止损"]
    assert rows[0]["plan_ids"] == ["Q5", "Q6"] and rows[0]["group_id"] == "rebuild-Q5"
    assert len(rows[1]["plan_ids"]) == 3 and rows[1]["group_id"] == "stack-Q2"
    assert all(r["model"] == "kimi-k3.1-pro" for r in rows)

    # 快轨与哨兵出单绝不混入 advice 表
    commands.handle_fast_command(rig.engine, rig.store, "放量 100 1.5 短檐")
    commands.rebuild_plans(rig.engine, rig.store, "#1", source="fast")
    commands.stack_plans(rig.engine, rig.store, 100, [1, 2], "短檐", source="sentinel")
    assert len(rig.store.list_advice()) == 3


def test_single_rebuild_and_stack_status_sync(rig):
    rig.fake.tasks[NOBID]["durationHours"] = 1
    rig.engine.snapshot(fresh=True)

    # 单卡：executed -> adopted；rejected -> rejected；平台失败 -> failed；超时 -> expired
    p1 = commands.handle_fast_command(rig.engine, rig.store, "改ROI 19.5")
    rig.advisor._record_proposal(category="调ROI", summary="单卡采纳", plan_ids=["Q1"])
    approve(rig, "确认 Q1")
    assert rig.store.get_advice("A1")["status"] == "adopted"

    rig.advisor._prepare_one("heat_stop", {"task": "#1"})
    approve(rig, "拒绝 Q2")
    assert rig.store.get_advice("A2")["status"] == "rejected"

    rig.fake.execute_answer = (2, {"overall": "REFUSED", "executed": False, "platformWrites": 0})
    rig.advisor._prepare_one("plan_roi", {"to": 19.4})
    approve(rig, "确认 Q3")
    assert rig.store.get_advice("A3")["status"] == "failed"
    rig.fake.execute_answer = (0, {"overall": "VERIFIED", "executed": True, "platformWrites": 1})

    rig.advisor._prepare_one("plan_roi", {"to": 19.3})
    advance(rig, 301)
    assert rig.store.sync_proposal_advice(now_ts=rig.clock().timestamp()) >= 1
    assert rig.store.get_advice("A4")["status"] == "expired"

    # 重建：关停 + 新建全成 -> adopted；关停成功但新建平台失败 -> failed
    rig.advisor.registry.call(rig.advisor.ctx, "live_prepare_rebuild", {"ref": "#1"})           # Q5 stop, Q6 start
    approve(rig, "确认 Q5-Q6")
    assert rig.store.get_advice("A5")["status"] == "adopted"

    rig.advisor.registry.call(rig.advisor.ctx, "live_prepare_rebuild", {"ref": "#1"})           # Q7 stop, Q8 start
    approve(rig, "确认 Q7")
    rig.fake.execute_answer = (2, {"overall": "REFUSED", "executed": False, "platformWrites": 0})
    approve(rig, "确认 Q8")
    assert rig.store.get_advice("A6")["status"] == "failed"
    rig.fake.execute_answer = (0, {"overall": "VERIFIED", "executed": True, "platformWrites": 1})

    # 叠投：部分采纳 1/3（剩余过期）-> adopted + note；全拒 -> rejected；全成 -> adopted
    rig.advisor.registry.call(rig.advisor.ctx, "live_prepare_stack", {"budget": 100, "durations": [1, 1.5, 2], "video": "短檐"})   # Q9-Q11
    approve(rig, "确认 Q9")
    assert rig.store.get_advice("A7")["status"] == "adopted" and rig.store.get_advice("A7")["note"] == "部分采纳 1/3"
    approve(rig, "拒绝 Q10")
    advance(rig, 301)
    rig.store.sync_proposal_advice(now_ts=rig.clock().timestamp())
    assert rig.store.get_advice("A7")["status"] == "adopted"

    rig.advisor.registry.call(rig.advisor.ctx, "live_prepare_stack", {"budget": 100, "durations": [1, 2], "video": "短檐"})        # Q12-Q13
    approve(rig, "拒绝 Q12-Q13")
    assert rig.store.get_advice("A8")["status"] == "rejected"

    rig.advisor.registry.call(rig.advisor.ctx, "live_prepare_stack", {"budget": 100, "durations": [1, 2], "video": "短檐"})        # Q14-Q15
    approve(rig, "确认 Q14-Q15")
    assert rig.store.get_advice("A9")["status"] == "adopted" and rig.store.get_advice("A9")["note"] == "全部采纳 2/2"


    # 5. 重建组关停被 41 拦截导致新建 skipped -> 记为 failed（非 expired），关停执行但新建过期也记为 failed
    rig.advisor.registry.call(rig.advisor.ctx, "live_prepare_rebuild", {"ref": "#1"})                                             # Q16-Q17 -> A10
    rig.fake.tasks[NOBID]["metrics"]["total_pay_order_count_for_roi2_assist"]["value"] = 2    # 模拟关前新出单触发 41
    approve(rig, "确认 Q16-Q17")
    assert rig.store.get("Q17")["status"] == "skipped"
    assert rig.store.get_advice("A10")["status"] == "failed" and "跳过" in rig.store.get_advice("A10")["note"]
    rig.fake.tasks[NOBID]["metrics"]["total_pay_order_count_for_roi2_assist"]["value"] = 0
    rig.advisor.registry.call(rig.advisor.ctx, "live_prepare_rebuild", {"ref": "#1"})                                             # Q18-Q19 -> A11
    approve(rig, "确认 Q18")
    advance(rig, 301)
    rig.store.sync_proposal_advice(now_ts=rig.clock().timestamp())
    assert rig.store.get_advice("A11")["status"] == "failed" and "未完成" in rig.store.get_advice("A11")["note"]


# ---- 3. 口头建议工具、防篡改与快轨闭环 ----------------------------------------------------------------------------------------


def test_verbal_tools_cap_hint_and_proposal_tamper_guard(rig):
    rig.client.replies += [
        _Reply("① 盘面诊断：整体平稳\n② 原因思考：刚过冷启动\n③ 下一步建议：先观望\n\n"
               + "\n".join(f"〔记账｜观望〕建议 {i}" for i in range(1, 5))),
    ]
    reply = rig.advisor.ask("只读分析，先不要出单")
    assert "已记入参谋建议台账：A1、A2、A3" in reply and "【待审批" not in reply
    assert "记账" not in reply.split("📝")[0] and reply.startswith("① 盘面诊断")
    assert len(rig.client.calls) == 1                   # 记台账不再多来回一次
    assert len(rig.store.list_advice()) == 3            # 第 4 条被每轮 3 条上限拦下
    assert all(r["kind"] == "verbal" for r in rig.store.list_advice())
    assert rig.fake.executed() == []

    # live_mark_advice 回填口头建议，禁止篡改带卡提案
    res = rig.advisor.registry.call(rig.advisor.ctx, "live_mark_advice",
                                    {"advice_id": "a1", "outcome": "adopted", "note": "认同先观望"})
    assert res.error is False and rig.store.get_advice("A1")["note"] == "认同先观望"
    rig.advisor._prepare_one("heat_stop", {"task": NOBID})
    res2 = rig.advisor.registry.call(rig.advisor.ctx, "live_mark_advice",
                                     {"advice_id": "A4", "outcome": "rejected", "note": "想改"})
    assert res2.error is True and "实际审批结果为准" in res2.text
    assert rig.store.get_advice("A4")["status"] == "pending"


def test_fast_track_adoption_commands_and_approval_isolation(rig):
    rig.client.replies += [
        _Reply("建议控本先跑完当前预算\n〔记账｜控本〕控本任务先不加预算"),
    ]
    rig.advisor.ask("控本要不要加预算")
    rig.advisor._prepare_one("heat_stop", {"task": NOBID})   # A2 带卡提案

    for cmd in ("采用率", "采用率 全部", f"采用率 {rig.engine.day()}"):
        assert handle_fast_command_is_known(cmd) is True
        out = commands.handle_fast_command(rig.engine, rig.store, cmd).text
        assert "|" not in out and "**" not in out and "#" not in out
        assert "净采用率" in out and "综合采用率" in out

    assert commands.handle_fast_command(rig.engine, rig.store, "投 采纳 A1 预算还够").text.startswith("已标记 A1 为「采纳」")
    assert rig.store.get_advice("A1")["note"] == "预算还够"
    blocked = commands.handle_fast_command(rig.engine, rig.store, "不采纳 Ａ２ 不想停").text
    assert "实际审批结果为准" in blocked and rig.store.get_advice("A2")["status"] == "pending"
    missing = commands.handle_fast_command(rig.engine, rig.store, "采纳 A99").text
    assert "没有找到" in missing
    # 自然口语「采纳 刚才那条建议」放行回 AI 参谋，不误拦截报错；误写非 A 编号（如 采纳 Q1）才快轨报错提示
    assert commands.handle_fast_command(rig.engine, rig.store, "采纳 刚才那条建议") is None
    assert commands.handle_fast_command(rig.engine, rig.store, "不采纳 你的第一条，因为在线涨了") is None
    with pytest.raises(ValueError, match="A 开头编号"):
        commands.handle_fast_command(rig.engine, rig.store, "采纳 Q1")
    # A1 绝不进入 Qxx 审批执行
    parsed = commands.parse_approval("确认 A1")
    assert "error" in parsed and rig.fake.executed() == []


# ---- 4. 按模型横向统计与下播复盘归档 ------------------------------------------------------------------------------------------


def test_model_breakdown_in_fast_commands_and_offline_summary(rig):
    day = rig.engine.day()
    # kimi：1 采纳 + 1 拒绝 + 1 过期 -> 净 50.0% / 综合 33.3%
    for status in ("adopted", "rejected", "expired"):
        rig.store.record_advice(day=day, model="kimi-k3.1-pro", kind="verbal", category="观望", summary=f"kimi {status}")
        aid = rig.store.list_advice(limit=1)[0]["advice_id"]
        rig.store.mark_advice(aid, status, "原因")
    # claude：2 采纳 + 0 拒绝 + 1 过期 -> 净 100.0% / 综合 66.7%
    for status in ("adopted", "adopted", "expired"):
        rig.store.record_advice(day=day, model="claude-sonnet", kind="proposal", category="调ROI", summary=f"claude {status}")
        aid = rig.store.list_advice(limit=1)[0]["advice_id"]
        rig.store.mark_advice(aid, status, "")

    today_text = commands.handle_fast_command(rig.engine, rig.store, "采用率").text
    assert "kimi-k3.1-pro：3 条" in today_text and "净 50.0%｜综合 33.3%" in today_text
    assert "claude-sonnet：3 条" in today_text and "净 100.0%｜综合 66.7%" in today_text
    all_text = commands.handle_fast_command(rig.engine, rig.store, "采用率 全部").text
    assert "按分类拆解" in all_text and "净采用率" in all_text
    day_text = commands.handle_fast_command(rig.engine, rig.store, f"采用率 {day}").text
    assert "当日明细" in day_text and "kimi-k3.1-pro" in day_text and "claude-sonnet" in day_text

    # 下播归档 Markdown 表
    rig.fake.tasks = {NOBID: _real_task(NOBID, "叠投-爵士-100-1h", "nobid", 10.0, 2, 100)}
    sent = Sentinel(rig.settings, rig.engine, rig.store, lambda t, f: None, clock=rig.wall)
    snap = rig.engine.snapshot(fresh=True)
    md = sent._summary_md({"day": day, "plan_id": PLAN}, snap, rig.engine.ledger())
    assert "## 大模型建议与采用率" in md and "累计按模型对比" in md and "当日建议明细" in md
    kimi_row = next(ln for ln in md.splitlines() if ln.startswith("| kimi-k3.1-pro |"))
    claude_row = next(ln for ln in md.splitlines() if ln.startswith("| claude-sonnet |"))
    assert "| 3 | 1 | 1 | 1 | 0 | 0 | 50.0% | 33.3% |" in kimi_row
    assert "| 3 | 2 | 0 | 1 | 0 | 0 | 100.0% | 66.7% |" in claude_row

    # 无建议时归档明确写无记录
    empty_ws = rig.ws / "empty-check"
    empty_ws.mkdir()
    (empty_ws / "limits.json").write_text(json.dumps(LIMITS), encoding="utf-8")
    empty_store = LiveStore(empty_ws)
    try:
        empty_sent = Sentinel(rig.settings, rig.engine, empty_store, lambda t, f: None, clock=rig.wall)
        empty_md = empty_sent._summary_md({"day": day, "plan_id": PLAN}, snap, rig.engine.ledger())
        assert "本场无大模型建议记录" in empty_md
    finally:
        empty_store.close()


# ---- 2026-12-14：参谋一整场的历史不再越堆越大，每一步的耗时写进日志 ----------------------------------------------------

def test_advisor_compacts_older_asks_and_logs_where_the_time_went(rig, tmp_path, caplog):
    from src.agent import compact
    shot = tmp_path / "shot.png"
    shot.write_bytes(b"\x89PNG\r\n\x1a\n" + b"0" * 20)
    for n in range(1, 4):
        rig.client.replies += [_Reply("", (("live_ledger", {}),)), _Reply(f"第 {n} 次看完")]
        rig.advisor.ask(f"第 {n} 次看盘", images=[str(shot)])
    rig.advisor.history[2]["content"][0]["text"] = "数" * 20_000      # (a big snapshot of the first ask)
    with caplog.at_level("INFO", logger="src.live_ops.advisor"):
        rig.client.replies.append(_Reply("第 4 次看完"))
        assert "第 4 次看完" in rig.advisor.ask("第 4 次看盘")
    sent = rig.client.calls[-1]["messages"]
    assert sent[0]["content"][1] == {"type": "text", "text": compact.OLD_PICTURE}
    assert len(sent[2]["content"][0]["text"]) < 1_600
    assert sent[4]["content"][1]["type"] == "image" and sent[8]["content"][1]["type"] == "image"   # the last two asks whole
    logged = caplog.text
    assert "参谋历史压缩：图 1 张、结果 1 条" in logged
    assert "参谋第 1 步" in logged and "参谋一轮（答完）共" in logged and "sk-test-not-real" not in logged


# ---- 2026-12-14：少和模型来回几次（预读、台账从回复里摘、中途分析不丢、答空重问） ---------------------------------------

def _text_blocks(message):
    return [b["text"] for b in message["content"] if b.get("type") == "text"]


def test_each_ask_carries_the_snapshot_and_ledger_read_beforehand(rig, caplog):
    from src.live_ops.advisor import PREFETCH_HEAD, PREFETCH_OLD
    with caplog.at_level("INFO", logger="src.live_ops.advisor"):
        rig.client.replies.append(_Reply("第 1 次看完"))
        rig.advisor.ask("现在投流效果怎么样")
    first = rig.client.calls[0]["messages"][0]
    texts = _text_blocks(first)
    assert texts[0] == "现在投流效果怎么样" and texts[1].startswith(PREFETCH_HEAD)
    data = json.loads(texts[1].split("<untrusted>\n", 1)[1].rsplit("\n</untrusted>", 1)[0])
    assert set(data) == {"live_snapshot", "live_ledger"} and data["live_snapshot"]["summary_text"]
    assert "参谋预读快照和账本" in caplog.text
    for n in (2, 3, 4):
        rig.client.replies.append(_Reply(f"第 {n} 次看完"))
        rig.advisor.ask(f"第 {n} 次看盘")
    sent = rig.client.calls[-1]["messages"]
    assert _text_blocks(sent[0]) == ["现在投流效果怎么样", PREFETCH_OLD]       # 和 compact 一样：之前的两问留整
    assert all(_text_blocks(sent[i])[1].startswith(PREFETCH_HEAD) for i in (2, 4, 6))


def test_a_prefetch_that_fails_says_why_and_the_ask_goes_on(rig):
    from src.live_ops.advisor import PREFETCH_HEAD

    def broken(**kwargs):
        raise RuntimeError("千川连不上 sk-abcdefghijkl")
    rig.engine.snapshot = broken
    rig.client.replies.append(_Reply("读不到数，我先说说思路"))
    assert "读不到数" in rig.advisor.ask("看下盘面")
    block = _text_blocks(rig.client.calls[0]["messages"][0])[1]
    assert block.startswith("【程序预读数据没读成：千川连不上") and "sk-abcdefghijkl" not in block
    assert not block.startswith(PREFETCH_HEAD)


def test_advice_lines_are_taken_from_the_answer_without_another_round_trip(rig):
    rig.client.replies.append(_Reply(
        "① 盘面诊断：主计划健康\n③ 下一步建议：先关叠投 #1\n\n"
        "〔记账｜止损〕关停 0 单的叠投 #1\n【记账:观望】主计划先不动\n〔记账｜瞎写〕给渔夫帽开小额测试"))
    reply = rig.advisor.ask("要不要关")
    assert len(rig.client.calls) == 1
    body, ledger = reply.split("📝")
    assert "记账" not in body and body.strip().endswith("先关叠投 #1")
    assert "A1、A2、A3" in ledger
    rows = {r["advice_id"]: r for r in rig.store.list_advice()}
    assert [rows[i]["category"] for i in ("A1", "A2", "A3")] == ["止损", "观望", "其他"]
    assert rows["A1"]["summary"] == "关停 0 单的叠投 #1" and all(r["kind"] == "verbal" for r in rows.values())


def test_an_answer_without_advice_lines_records_nothing(rig):
    rig.client.replies.append(_Reply("已记入台账（其实没记）"))
    reply = rig.advisor.ask("随便聊聊")
    assert "📝" not in reply and rig.store.list_advice() == []


def test_analysis_written_while_calling_a_tool_is_not_lost(rig):
    analysis = "① 盘面诊断：" + "主计划自身净 ROI 最好，追投拖后腿。" * 6
    rig.client.replies += [
        _Reply("我先看下数据", (("live_ledger", {}),)),
        _Reply(analysis, (("live_videos", {}),)),
        _Reply("要关就回我一句。"),
    ]
    reply = rig.advisor.ask("要不要关")
    assert reply.startswith(analysis) and reply.endswith("要关就回我一句。") and "我先看下数据" not in reply
    rig.client.replies += [_Reply(analysis, (("live_ledger", {}),)), _Reply("最后的答复更完整：" + analysis)]
    again = rig.advisor.ask("再看一次")
    assert again == "最后的答复更完整：" + analysis                  # 最后那句不比它短：不重复


def test_an_empty_answer_is_asked_again_once(rig):
    from src.agent.llm import ModelError
    rig.client.replies += [ModelError("bad_answer", "模型的答复是空的。"), _Reply("这次答上来了")]
    assert rig.advisor.ask("看下盘面") == "这次答上来了"
    assert len(rig.client.calls) == 2
    rig.client.replies += [ModelError("bad_answer", "模型的答复是空的。")] * 2
    assert "参谋暂时没答上来：模型的答复是空的" in rig.advisor.ask("再看")
    cut = ModelError("bad_answer", "模型的答复被截断，一个字都没出来（max_tokens 可能太小）。")
    rig.client.replies.append(cut)
    calls = len(rig.client.calls)
    assert "被截断" in rig.advisor.ask("再看一次") and len(rig.client.calls) == calls + 1   # 截断不重问
