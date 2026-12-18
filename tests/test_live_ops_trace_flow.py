"""从群消息到审批回执的离线验收，微信、模型和千川均为测试替身。"""
import json

import pytest

from src.agent.llm import ModelError
from src.live_ops import review, trace
from src.live_ops.context import fragment, spoken, prefetch_body, PREFETCH_MAX, THUMBNAIL_NOTE
from src.live_ops.watch import BURST_SEC, ACK_TEXT
from test_live_ops_v2_watch import rig, say, wait_for, _Reply

PAIRS = "150-1.5  200-2 250-2.5"
STACK = ("live_prepare_stack", {"budget": [150, 200, 250], "durations": [1.5, 2, 2.5], "video": "短檐"})


def send(rig, text, sender="投手甲", kind="text"):
    say(rig, text, str(len(rig.relay.lines)), kind=kind, extra={"sender": sender})
    rig.watch.step(0)


def finish(rig):
    rig.wall.t += BURST_SEC
    rig.watch.step(0)


def test_image_message_trace_approval_and_report(rig, monkeypatch, capsys):
    rig.fake.plan.update(scene="overall", adlabScene=1)
    reply = _Reply("", [("live_videos", {"fresh": True}), STACK])
    reply.timing = {"first_chunk_ms": 4, "reasoning_ms": 12, "untrusted": "隐私"}
    rig.client.replies += [reply, _Reply("核对参数")]
    send(rig, "[图片]", kind="image")
    send(rig, PAIRS)
    rig.wall.t += 2
    send(rig, "补3条")
    assert not rig.client.calls and rig.watch._wait() == BURST_SEC
    assert sum(x == ACK_TEXT for _, x, _ in rig.relay.sent) == 1
    finish(rig)
    assert wait_for(lambda: any("合计 ¥600" in s for _, s, _ in rig.relay.sent))
    blocks = rig.client.calls[0]["messages"][0]["content"]
    assert blocks[0]["text"] == PAIRS + "\n补3条" and sum(b["type"] == "image" for b in blocks) == 1
    assert not rig.fake.executed()
    assert not any(c[3] in ("boost-tasks", "heat-tasks", "heating-list") for c in rig.fake.calls)
    send(rig, "确认 Q1-Q3")
    assert len(rig.fake.executed()) == 3
    rows = list(review.read_events(rig.settings.workspace))
    events = review.linked(rows, "Q2")
    assert {r["stage"] for r in events} >= {
        "image", "message", "attachment", "merge", "join", "queue", "send", "advisor", "prefetch",
        "model", "tool", "cli", "decision", "commit", "result", "approval", "card"}
    for stage in ("commit", "write_lock", "execute"):
        assert len([e for e in events if e["stage"] == stage]) == 3
    assert "消息至出卡" in review.report(events)
    assert any(e.get("reasoning_ms") == 12 for e in events)
    assert [e["name"] for e in events if e["stage"] == "tool"] == ["live_videos", "live_prepare_stack"]
    material = next(e for e in events if e.get("name") == "live_videos")
    assert [e["name"] for e in events if e["parent"] == material["span"]] == ["uni-live-campaigns", "plan-live-videos"]
    assert any(e.get("ms") == 5000 for e in events if e["stage"] == "merge")
    assert "等审批" in review.report(events) and "P95" in review.report(events)
    raw = (rig.settings.workspace / "logs" / trace.LOG_NAME).read_text(encoding="utf-8")
    assert all(s not in raw for s in ("短檐", "投手甲", PAIRS, "隐私", "核对参数", "确认 Q", "wxid_", ".png"))
    monkeypatch.setattr("sys.argv", ["review", "--workspace", str(rig.settings.workspace), "--id", "q2"])
    review.main()
    detail = capsys.readouterr().out
    assert "reasoning_ms=12" in detail and "commit" in detail and "等审批 Q2" in detail


@pytest.mark.parametrize("lines,word", [
    (["1.2,2,2.5", "1.5、2/2.5，时长", "看看能不能把它打起来"], "1.5、2、2.5"),
    (["这条单独操作一下", "3条放量，小预算，短时长，叠投出来"], "预算"),
    ([PAIRS, "补2条"], "条数"),
    ([PAIRS, "先不投"], "不出卡"),
])
def test_ambiguous_fragments_cannot_be_filled_in_by_model(rig, lines, word):
    rig.client.replies += [_Reply("", [STACK]), _Reply("还需核对")]
    for line in lines:
        send(rig, line)
    assert not rig.client.calls
    finish(rig)
    assert wait_for(lambda: len(rig.client.calls) == 2)
    result = rig.client.calls[1]["messages"][-1]["content"][0]
    assert result["error"] and word in result["text"]
    assert not rig.store.pending() and not rig.fake.executed()


def test_spoken_recognition_preserves_corrections_and_explicit_budget():
    assert fragment("乘方 " + PAIRS)
    pairs, reason, _ = spoken("这条单独操作一下\n" + PAIRS + THUMBNAIL_NOTE + "\n补3条")
    assert not reason and pairs == [(150, 1.5), (200, 2), (250, 2.5)]
    for text in ("小预算，每条2小时", "短时长，每条100元", "改时长，1.5、2、2.5小时"):
        assert spoken(text)[1]
    assert not spoken("预算 150，14、16、18 小时，放量")[1]


def test_queue_does_not_mix_senders_images_and_history(rig):
    send(rig, "[图片]", kind="image")
    send(rig, PAIRS)
    send(rig, "补3条", sender="投手乙")
    finish(rig)
    assert wait_for(lambda: len(rig.client.calls) == 2)
    first, second = [c["messages"] for c in rig.client.calls]
    assert any(b["type"] == "image" for b in first[0]["content"])
    assert len(second) == 1 and not any(b["type"] == "image" for b in second[0]["content"])


def test_complete_fast_command_replaces_pending_fragments_without_double_cards(rig):
    send(rig, PAIRS)
    send(rig, "叠投 " + PAIRS + " 画面")
    finish(rig)
    assert len(rig.store.pending()) == 3 and not rig.client.calls and not rig.fake.executed()


def test_approval_during_burst_cannot_authorize_new_cards(rig, monkeypatch):
    send(rig, "放量 100 1 画面")
    rig.client.replies += [_Reply("", [STACK]), _Reply("已收到")]
    send(rig, PAIRS)
    original = rig.watch._say_running

    def with_concurrent_cards(parsed):
        rig.watch._finish_burst()
        assert wait_for(lambda: rig.store.get("Q4"))
        original(parsed)

    monkeypatch.setattr(rig.watch, "_say_running", with_concurrent_cards)
    send(rig, "确认 Q1-Q4")
    assert len(rig.fake.executed()) == 1
    assert [r["plan_id"] for r in rig.store.pending()] == ["Q2", "Q3", "Q4"]


def test_message_age_not_carried_over_and_old_approval_stays_blocked(rig):
    send(rig, "帮助")
    rig.wall.t += 601
    send(rig, "叠投 " + PAIRS + " 画面")
    assert len(rig.store.pending()) == 3
    say(rig, "确认 Q1-Q3", "old", at=rig.wall() - 10000)
    rig.relay.event_batches[-1].update(dropped=True, events=[])
    rig.watch.step(0)
    assert not rig.fake.executed() and len(rig.store.pending()) == 3


def test_tool_failure_and_model_error_do_not_capture_text(rig):
    error = ModelError("network", "私密输入")
    error.timing = {"attempts": 2, "retry_wait_ms": 2000}
    rig.client.replies += [_Reply("", [("secret_tool_name", {})]), error]
    rig.watch.advisor.ask("隐私提问")
    rows = list(review.read_events(rig.settings.workspace))
    assert any(r.get("name") == "unknown" and not r["ok"] for r in rows)
    assert any(not r["ok"] and r.get("attempts") == 2 for r in rows)
    assert all(s not in str(rows) for s in ("私密输入", "隐私提问", "secret_tool_name"))
    assert not trace.current_id()


def test_tracing_failure_does_not_block_fast_command(rig, monkeypatch):
    def unavailable(*args):
        raise OSError()
    monkeypatch.setattr(trace, "_sink", unavailable)
    send(rig, "放量 100 1 画面")
    assert len(rig.store.pending()) == 1 and not rig.fake.executed()


def test_prefetch_reserves_room_for_videos_and_selected_tasks():
    tasks = [dict(short_no=i, name="任务" * 30, status="结束", ended=True, description="无关" * 50) for i in range(100)]
    videos = [dict(material_id=str(i), title="短檐" * 10, description="无关" * 50) for i in range(19)]
    snap = dict(plan={"id": "1"}, heat_tasks=tasks, videos=videos, summary_text="概要")
    for question in ("单独操作这个素材", "查追投 #99"):
        body = prefetch_body(snap, {"rows": []}, question, False)
        data = json.loads(body)["live_snapshot"]
        assert len(body) <= PREFETCH_MAX and data["row_totals"]["videos"] == 19
        if "素材" in question:
            assert len(data["videos"]) == 19 and data["videos"][0]["title"] == videos[0]["title"]
        else:
            assert data["heat_tasks"][0]["short_no"] == 99
    assert tasks[0]["short_no"] == 0


@pytest.mark.parametrize("same_poll", [True, False])
def test_stack_receipt_does_not_split_delayed_image(rig, monkeypatch, same_poll):
    """微信先返回文字，发送回执阻塞 3.11 秒，随后才拿到同一人的高清图。"""
    original = rig.relay.deliver

    def deliver(send_id, ref, text, *args, **kwargs):
        if text == ACK_TEXT:
            rig.wall.t += 3.11
        return original(send_id, ref, text, *args, **kwargs)

    monkeypatch.setattr(rig.relay, "deliver", deliver)
    rig.fake.plan.update(scene="overall", adlabScene=1)
    text = "2条放量，150-1.5 200-2小时"
    assert spoken(text)[0] == [(150, 1.5), (200, 2)]
    assert spoken("3条放量，150-1.5 200-2小时")[1]
    rig.client.replies += [_Reply("", [("live_prepare_stack", {
        "budget": [150, 200], "durations": [1.5, 2], "video": "短檐"})]), _Reply("已核对")]
    say(rig, text, "text", extra={"sender": "甲"})
    if not same_poll:
        rig.watch.step(0)
        assert rig.watch._burst and not rig.client.calls
    say(rig, "[图片]", "pic", kind="image", extra={"sender": "甲"})
    rig.watch.step(0)
    finish(rig)
    assert wait_for(lambda: len(rig.client.calls) == 2)
    blocks = rig.client.calls[0]["messages"][0]["content"]
    assert blocks[0]["text"] == text and sum(b["type"] == "image" for b in blocks) == 1
    assert not rig.watch.state["held_images"]
    assert all("接着发一句" not in t for _, t, _ in rig.relay.sent)
    assert len(rig.store.pending()) == 2 and not rig.fake.executed()
    assert not any(c[3] == "heat-tasks" for c in rig.fake.calls)


@pytest.mark.parametrize("text,amounts,hours", [
    ("这条，100-1.5 150-2小时", [100, 150], [1.5, 2]),
    ("这条素材，150-1.5,200-2,250-2.5", [150, 200, 250], [1.5, 2, 2.5]),
    ("然后再给300-4小时，400-6小时", [300, 400], [4, 6]),
])
def test_live_chat_picture_then_spoken_tiers(rig, text, amounts, hours, monkeypatch):
    monkeypatch.setitem(rig.engine.limits["budgets"], "single_nobid_max_yuan", 1000)
    rig.fake.plan.update(scene="overall", adlabScene=1)
    rig.client.replies += [_Reply("", [("live_prepare_stack", {
        "budget": amounts, "durations": hours, "video": "短檐"})]), _Reply("已核对")]
    send(rig, "[图片]", kind="image")
    send(rig, text)
    finish(rig)
    assert wait_for(lambda: any(f"合计 ¥{sum(amounts)}" in t for _, t, _ in rig.relay.sent))
    blocks = rig.client.calls[0]["messages"][0]["content"]
    assert blocks[0]["text"] == text and sum(b["type"] == "image" for b in blocks) == 1
    assert len(rig.store.pending()) == len(amounts) and not rig.fake.executed()
    for line in ("确认 Q1？", "执行", "好的", "同意这两条", "确认 Q1 先不投"):
        send(rig, line)
    assert not rig.fake.executed()
    send(rig, "确认 Q1")
    assert len(rig.fake.executed()) == 1


def test_spoken_tiers_with_followup_negation_cannot_create_cards(rig):
    rig.client.replies += [_Reply("", [STACK]), _Reply("只分析")]
    send(rig, "这条素材，150-1.5,200-2,250-2.5")
    send(rig, "先别投，只看看效果")
    finish(rig)
    assert wait_for(lambda: len(rig.client.calls) == 2)
    assert not rig.store.pending() and not rig.fake.executed()
