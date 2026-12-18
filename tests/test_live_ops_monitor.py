"""验证 Mac 本地监控所读的在途调用、合句和心跳。"""
import json
import time
from threading import Event, Thread

from src.agent.llm import _ChatTiming, observe_progress
from src.live_ops import monitor, trace
from test_live_ops_v2_watch import rig


def test_active_spans_isolated_and_stream_progress(rig, tmp_path):
    ws = rig.settings.workspace
    ready, done = Event(), Event()

    def work():
        with trace.bind(ws), trace.span("advisor"):
            with trace.span("model", step=2, args="私密输入"), observe_progress(trace.progress):
                _ChatTiming().mark("reasoning")
                ready.set()
                done.wait(5)

    t = Thread(target=work)
    t.start()
    try:
        assert ready.wait(3)
        assert not trace.running(tmp_path / "other")
        monitor.publish(rig.watch, "12345678")
        text = (ws / "logs/live_status.json").read_text(encoding="utf8")
        assert "私密" not in text
        data = json.loads(text)
        parent, child = data["active"]
        assert child["parent"] == parent["span"] and child["phase"] == "reasoning"
        assert child["progress"] >= child["start"] and data["version"] == "12345678"
    finally:
        done.set()
        t.join()
    assert trace.running(ws) == []


def test_queue_and_pending_never_export_message_or_digest(rig, monkeypatch):
    monkeypatch.setattr(rig.watch.store, "pending", lambda: [
        dict(plan_id="Q7", action="heat_start", expires_ts=time.time()+50, digest="私密摘要", card_text="私密卡")])
    with trace.bind(rig.settings.workspace):
        rig.watch._enqueue_advisor("补3条", [], "私密昵称")
    status = monitor.snapshot(rig.watch, "")
    assert status["active"][0]["stage"] == "merge"
    assert set(status["pending"][0]) == {"plan_id", "action", "expires"}
    assert "私密" not in json.dumps(status, ensure_ascii=False)
    assert "补3条" not in json.dumps(status, ensure_ascii=False)


def test_idle_snapshot_is_not_a_stalled_call(rig):
    from src.live_ops import review

    def snapshot():
        raise rig.watch.sentinel.qc.EngineError(rig.watch.sentinel.qc.EXIT_USAGE, "在投大计划有 0 个。")

    with trace.bind(rig.settings.workspace):
        result, err = rig.watch.sentinel._call(snapshot)
    assert result is None and err is not None
    event = list(review.read_events(rig.settings.workspace))[-1]
    assert event["ok"] and event["status"] == "idle"
