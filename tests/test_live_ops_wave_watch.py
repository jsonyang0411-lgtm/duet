"""守护进程异常恢复和审批落盘顺序，使用离线中继和临时状态目录。"""
import json
import threading

import pytest

from src.agent.wechat import RelayError
from src.live_ops.store import checked_state
from src.live_ops.watch import LiveWatch
from test_live_ops_v2_watch import rig, say


def _restart(rig):
    watch = LiveWatch(rig.settings, rig.engine, rig.store, relay=rig.relay, client=rig.client,
                      clock=rig.wall, mono=rig.wall, start_advisor=False, start_background=False)
    watch.start()
    return watch


@pytest.mark.parametrize("broken", ["", 123, None, []])
def test_corrupt_fields_keep_both_queues_cursor_and_interrupted_ids(rig, broken, caplog):
    path = rig.store.state_path
    raw = {"cursor": 16, "seen": ["already"], "lost": [3], "outbox": [{"id": "g", "text": "group"}],
           "admin_outbox": [{"id": "a", "text": "admin"}], "held_images": [{}],
           "inflight": {"ids": ["Q121"], "trace_id": broken}}
    with pytest.raises(ValueError, match="inflight"):
        checked_state({"inflight": raw["inflight"]})
    payload = json.dumps(raw).encode()
    path.write_bytes(payload)
    watch = _restart(rig)
    recovered = json.loads(path.read_bytes())
    assert recovered["cursor"] == 16 and recovered["seen"] == ["already"] and recovered["lost"] == [3]
    assert recovered["outbox"][0]["id"] == "g" and recovered["admin_outbox"][0]["id"] == "a"
    assert recovered["held_images"] == [] and "inflight" not in recovered
    text = recovered["outbox"][-1]["text"]
    assert "状态文件损坏" in text and "Q121" in text and "审批记录缺失" in text
    assert "原件已另存" in caplog.text
    backup, = path.parent.glob("live_watch.json.corrupt-*")
    assert backup.read_bytes() == payload and not rig.fake.executed()
    watch.stop()


def test_bad_json_retained_once_and_old_commands_not_executed(rig):
    path = rig.store.state_path
    path.write_bytes(b'{"cursor":21,"seen":')
    say(rig, "确认 Q1", "historical")
    watch = _restart(rig)
    assert "historical" in watch.state["seen"] and rig.store.state_damaged
    watch.stop()
    watch = _restart(rig)
    assert not rig.store.state_damaged and not rig.fake.executed()
    backup, = path.parent.glob("live_watch.json.corrupt-*")
    assert backup.read_bytes() == b'{"cursor":21,"seen":'
    watch.stop()


def test_invalid_admin_outbox_does_not_lose_group_replies_or_pending_read(rig):
    path = rig.store.state_path
    path.write_text(json.dumps({"cursor": 21, "reread": True, "admin_outbox": "bad",
                               "outbox": [{"id": "g", "text": "group"}]}))
    state = rig.store.load_state()
    assert state["cursor"] == 21 and state["reread"] and state["admin_outbox"] == []
    assert state["outbox"][0]["id"] == "g"


def test_read_io_error_cannot_reset_state(rig, monkeypatch):
    path = rig.store.state_path
    original = type(path).read_bytes

    def blocked(p):
        if p == path:
            raise PermissionError()
        return original(p)

    monkeypatch.setattr(type(path), "read_bytes", blocked)
    with pytest.raises(PermissionError):
        rig.store.load_state()


def test_missing_card_with_claimed_ledger_does_not_crash_or_retry(rig, monkeypatch):
    rig.store.save_state({"cursor": 8, "inflight": {"ids": ["Q7"], "trace_id": "a" * 16}})
    monkeypatch.setattr(rig.engine, "ledger_latest", lambda: {"Q7": {"state": "claimed", "action": "heat_start"}})
    watch = _restart(rig)
    out = watch.outbox.dump()[0]
    assert len(out) == 1 and "审批记录缺失" in out[0]["text"] and "Q7" in out[0]["text"]
    assert not rig.fake.executed() and "inflight" not in rig.store.load_state()
    watch.stop()


def test_uncertain_non_creation_is_reported_without_inflight(rig, monkeypatch):
    rig.store.register({"plan_id": "Q7", "digest": "x", "action": "heat_stop",
                        "expires_ts": rig.wall() + 60, "card_text": "test"})
    rig.store.mark("Q7", "uncertain")
    monkeypatch.setattr(rig.engine, "ledger_latest", lambda: {"Q7": {"state": "claimed", "action": "heat_stop"}})
    watch = _restart(rig)
    assert "Q7" in watch.outbox.dump()[0][0]["text"] and not rig.fake.executed()
    watch.stop()


@pytest.mark.parametrize("empty", [False, True])
def test_restart_after_failed_or_empty_chat_reloads_before_advancing_cursor(rig, monkeypatch, empty):
    say(rig, "状态", "lost")
    event = rig.relay.event_batches[0]
    original = rig.relay.chat
    before = rig.watch.state["cursor"]

    def missing(*args):
        if empty:
            return {"lines": []}
        raise RelayError("busy", 503)

    monkeypatch.setattr(rig.relay, "chat", missing)
    if empty:
        rig.watch.step(0)
    else:
        with pytest.raises(RelayError):
            rig.watch.step(0)
    # 即使后台发件箱触发落盘也保留进度和待补读标记。
    rig.watch._save()
    state = rig.store.load_state()
    assert state["cursor"] == before and state["reread"] and "lost" not in state["seen"]
    monkeypatch.setattr(rig.relay, "chat", original)
    rig.relay.event_batches.append(event)
    watch = _restart(rig)
    watch.step(0)
    restored = rig.store.load_state()
    assert "lost" in restored["seen"] and not restored.get("reread")
    assert restored["cursor"] == event["last"] and rig.relay.sent
    watch.stop()


def test_concurrent_save_cannot_mark_commit_seen_before_registration(rig, monkeypatch):
    plan = rig.engine.prepare("heat_start", {"mode": "nobid", "budget": 100, "duration": 1, "videos": ["74123456789"]})
    rig.store.register(plan)
    say(rig, "确认 Q1", "approval")
    original = rig.watch._say_running
    samples = []

    def capture(parsed):
        worker = threading.Thread(target=rig.watch._save)
        worker.start()
        worker.join(timeout=3)
        samples.append(json.loads(rig.store.state_path.read_bytes()))
        original(parsed)
        samples.append(json.loads(rig.store.state_path.read_bytes()))

    monkeypatch.setattr(rig.watch, "_say_running", capture)
    rig.watch.step(0)
    before, after = samples
    assert "approval" not in before["seen"] and "inflight" not in before
    assert "approval" in after["seen"] and after["inflight"]["ids"] == ["Q1"]
    assert "inflight" not in rig.store.load_state() and len(rig.fake.executed()) == 1
    rig.watch.step(0)
    assert len(rig.fake.executed()) == 1


def test_restarted_unread_approval_never_uses_new_card_as_original(rig):
    # 同批前一句已出卡，进程在处理确认前退出。这张卡在原批次开始时不可见。
    rig.store.save_state({"cursor": 0, "reread": True})
    say(rig, "确认 Q1", "interrupted")
    plan = rig.engine.prepare("heat_start", {"mode": "nobid", "budget": 100, "duration": 1, "videos": ["74123456789"]})
    rig.store.register(plan)
    watch = _restart(rig)
    watch.step(0)
    assert not rig.fake.executed() and rig.store.get("Q1")["status"] == "pending"
    assert "未自动执行" in rig.relay.sent[-1][1]
    say(rig, "确认 Q1", "manual")
    watch.step(0)
    assert len(rig.fake.executed()) == 1
    watch.stop()


def test_empty_chat_waits_for_new_events_while_keeping_on_disk_cursor(rig, monkeypatch):
    say(rig, "状态", "a")
    cursor = rig.watch.state["cursor"]
    event_id = rig.relay.event_batches[-1]["last"]
    calls = []
    real = rig.relay.events

    def events(after, wait, limit):
        calls.append(after)
        return real(after, wait, limit)

    monkeypatch.setattr(rig.relay, "events", events)
    monkeypatch.setattr(rig.relay, "chat", lambda *args: {"lines": []})
    rig.watch.step(0)
    rig.watch.step(0)
    assert calls == [cursor, event_id]
    assert rig.store.load_state()["cursor"] == cursor
