"""离线验证读请求分流、审批顺序和超时。平台、模型与微信均为测试替身。"""
import threading

import pytest

from src.live_ops import commands
from src.live_ops.context import local_reply
from src.live_ops.watch import BURST_SEC
from test_live_ops_v2_watch import _Reply, rig, say, wait_for


def send(rig, text, **kwargs):
    say(rig, text, line_id=str(len(rig.relay.lines)), **kwargs)
    rig.watch.step(0)


def sent(rig, text):
    return any(text in message for _, message, _ in rig.relay.sent)


def test_light_reads_skip_an_ongoing_rebuild(rig, monkeypatch):
    entered, release = threading.Event(), threading.Event()

    def blocked(text, images):
        entered.set()
        release.wait(4)
        return "重建处理完毕"

    monkeypatch.setattr(rig.watch.advisor, "ask", blocked)
    try:
        send(rig, "请重建之前那几条")
        assert entered.wait(2)
        send(rig, "当前还能追加多少预算，单条上限是多少？")
        assert sent(rig, "放量单条上限 ¥300") and sent(rig, "当前可用 ¥3000")
        send(rig, "再给2条放量")
        rig.wall.t += BURST_SEC
        rig.watch.step(0)
        assert sent(rig, "每条的预算和时长") and not rig.fake.calls
        send(rig, "只看一下当前素材视频的成交排名")
        assert wait_for(lambda: sent(rig, "6 单"))
        assert sent(rig, "未读到成交单数") and not sent(rig, "重建处理完毕")
        assert [c[3] for c in rig.fake.calls] == ["uni-live-campaigns", "plan-live-videos"]
        assert not rig.store.pending() and not rig.client.calls
    finally:
        release.set()


def test_slow_report_does_not_block_approval(rig, monkeypatch):
    entered, release = threading.Event(), threading.Event()

    def blocked(*, fresh, png, scene):
        assert (fresh, png, scene) == (True, "auto", "overall")
        entered.set()
        assert release.wait(4)
        return {"summary_text": "快报已生成"}

    monkeypatch.setattr(rig.engine, "snapshot", blocked)
    send(rig, "放量 100 1 画面")
    try:
        send(rig, "投 乘方 查数 实时")
        assert entered.wait(2)
        send(rig, "确认 Q1")
        send(rig, "确认 Q1")
        assert len(rig.fake.executed()) == 1 and rig.store.get("Q1")["status"] == "executed"
        assert not sent(rig, "快报已生成") and not sent(rig, "查询未完成")
    finally:
        release.set()
    assert wait_for(lambda: sent(rig, "快报已生成"))
    rig.watch.stop()
    assert not rig.watch._read_thread.is_alive()


def test_failed_read_is_sanitized_and_worker_can_continue(rig, monkeypatch):
    def failed(**kwargs):
        raise OSError("原始报错不能进群")

    monkeypatch.setattr(rig.engine, "snapshot", failed)
    send(rig, "查数")
    send(rig, "素材成交榜")
    assert wait_for(lambda: sent(rig, "查询未完成") and sent(rig, "6 单"))
    assert not sent(rig, "原始报错不能进群")
    for text in ("确认 Q1", "查数 实时\n放量 100 1 画面", "素材成交榜 顺便出卡", "重新审批 Q1"):
        with pytest.raises(commands.RequestError):
            commands.read_command(rig.engine, {}, text)
    assert not rig.store.pending() and not rig.fake.executed()


@pytest.mark.parametrize("text,video,fresh", [
    ("实时素材成交榜", True, True), ("看下实时素材成交排名", True, True),
    ("素材成交榜 实时", True, True), ("素材成交榜", True, False),
    ("查数实时", False, True), ("实时查数", False, True), ("查数", False, False),
])
def test_standalone_queries_keep_target_and_freshness_on_read_thread(rig, monkeypatch, text, video, fresh):
    calls = []

    def read(**kwargs):
        calls.append((threading.current_thread(), kwargs))
        if video:
            return {"plan": {"id": "123456"}, "videos": [{"orders": 3, "material_id": "987654"}]}
        return {"summary_text": "三表快报"}

    monkeypatch.setattr(rig.engine, "video_snapshot" if video else "snapshot", read)
    message = f"投 乘方 123456 {text}"
    assert rig.watch._is_command_or_approval(message)
    send(rig, message)
    assert wait_for(lambda: sent(rig, "3 单" if video else "三表快报"))
    expected = {"scene": "overall", "plan_id": "123456", "fresh": fresh}
    if not video:
        expected["png"] = "auto"
    assert calls == [(rig.watch._read_thread, expected)]
    assert not rig.fake.calls and not rig.client.calls and not rig.store.pending()


@pytest.mark.parametrize("text", [
    "今天素材成交排名", "上场实时素材成交榜", "近七天素材成交榜 实时", "实时素材成交榜怎么样",
    "实时素材成交榜 顺便出卡", "查数实时\n放量 100 1 画面", "实时查数 确认 Q1",
])
def test_ambiguous_history_and_mixed_requests_do_not_enter_read_worker(rig, monkeypatch, text):
    questions = []
    monkeypatch.setattr(rig.watch.advisor, "ask", lambda body, images: questions.append(body) or "已保留原问题")
    send(rig, text)
    assert wait_for(lambda: questions == [text])
    assert rig.watch._read_thread is None and not rig.fake.calls and not rig.store.pending()
    with pytest.raises(commands.RequestError):
        commands.read_command(rig.engine, {}, text)


def test_read_aliases_keep_quotes_and_unfinished_messages(rig, monkeypatch):
    questions = []
    monkeypatch.setattr(rig.watch.advisor, "ask", lambda body, images: questions.append(body) or "已保留上下文")
    send(rig, "查数实时", extra={"quote": "上一场"})
    send(rig, "素材 123456")
    send(rig, "实时素材成交榜")
    rig.wall.t += BURST_SEC
    rig.watch.step(0)
    assert wait_for(lambda: questions == ["查数实时（引用：上一场）", "素材 123456\n实时素材成交榜"])
    assert rig.watch._read_thread is None and not rig.fake.calls and not rig.store.pending()


def test_local_budget_does_not_swallow_adjustments_or_platform_questions(rig):
    commands.handle_fast_command(rig.engine, rig.store, "放量 100 1 画面")
    rig.fake.calls.clear()
    for text in ("剩余额度", "本场还剩多少预算？", "当前还能追加多少预算，单条上限是多少？"):
        result = rig.watch.advisor.ask(text)
        assert "待审批 ¥100" in result and "预计可用 ¥2900" in result
    for text in ("再给2条放量", "三条放量，小预算短时长"):
        assert "预算" in rig.watch.advisor.ask(text)
    for text in ("控本单条上限多少？", "千川账户还剩多少预算", "计划还剩多少预算", "加预算 #3 100",
                 "提高额度上限合适吗？", "还剩多少预算，帮我放量", "看看余额（引用：还剩多少额度）"):
        assert not local_reply(rig.engine, rig.store, text)
    assert not rig.fake.calls and not rig.client.calls


def test_video_analysis_narrows_preload_but_cross_table_questions_do_not(rig):
    rig.watch.advisor.ask("只看一下素材视频的点击率")
    assert [c[3] for c in rig.fake.calls] == ["uni-live-campaigns", "plan-live-videos"]
    assert [tool.name for tool in rig.client.calls[-1]["tools"]] == ["live_videos"]
    rig.fake.calls.clear()
    rig.watch.advisor.ask("看看视频和追投任务的成交对比")
    assert "heat-tasks" in [c[3] for c in rig.fake.calls]


def test_history_questions_retain_cross_session_queries(rig):
    rig.watch.advisor.ask("看下本场视频点击率")
    for text in ("近七天视频点击率多少", "上次直播素材效果怎么样", "上一场视频哪条效果最好？", "视频过去两周的消耗"):
        rig.watch.advisor.ask(text)
        assert "live_dashboard_trend" in {tool.name for tool in rig.client.calls[-1]["tools"]}


@pytest.mark.parametrize("text", ["素材成交榜", "实时素材成交榜", "实时查数"])
def test_ranking_with_held_image_stays_in_context(rig, text):
    send(rig, "[图片]", kind="image")
    send(rig, text)
    assert wait_for(lambda: rig.client.calls)
    assert any(b["type"] == "image" for b in rig.client.calls[0]["messages"][0]["content"])
    assert rig.watch._read_thread is None and not rig.watch.state["held_images"]


def test_advisor_stops_after_prefetch_deadline(rig, monkeypatch):
    def slow(**kwargs):
        rig.wall.t += rig.settings.advisor_budget_sec
        return {"plan": {"id": "123456"}}

    monkeypatch.setattr(rig.engine, "snapshot", slow)
    assert "没查完" in rig.watch.advisor.ask("看看盘面")
    assert not rig.client.calls and not rig.watch.advisor.history
    monkeypatch.setattr(rig.engine, "video_snapshot", slow)
    assert "没查完" in rig.watch.advisor.ask("放量画面-100预算，3条，分别为 12-14-16小时")
    assert not rig.fake.calls and not rig.store.pending()


def test_timeout_between_tools_keeps_history_paired(rig, monkeypatch):
    advisor = rig.watch.advisor
    calls = []
    original = advisor.registry.call

    def slow(ctx, name, args):
        calls.append(name)
        rig.wall.t += rig.settings.advisor_budget_sec
        return original(ctx, name, args)

    monkeypatch.setattr(advisor.registry, "call", slow)
    rig.client.replies += [_Reply("", [("live_ledger", {}), ("live_snapshot", {"fresh": True})]), _Reply("下一问正常")]
    assert "没查完" in advisor.ask("看看盘面")
    assert calls == ["live_ledger"]
    assert [(b["id"], b["error"]) for b in advisor.history[-1]["content"]] == [("c0", False), ("c1", True)]
    assert advisor.ask("再看") == "下一问正常"
