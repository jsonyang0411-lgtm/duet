"""直播守护补读、健康告警与只读入口，使用临时状态和模拟中继。"""
import json
from pathlib import Path
import runpy
import threading

import pytest

from src.live_ops import monitor
from test_live_ops_engine import NOBID_START
from test_live_ops_v2_watch import ADMIN_REF, rig, say, wait_for
from test_live_ops_wave_watch import _restart


@pytest.mark.parametrize("dropped, clock", [(False, True), (False, False), (True, False)])
def test_old_lines_do_not_ack_new_event_or_forget_its_clock(rig, dropped, clock):
    say(rig, "状态", "old")
    rig.watch.step(0)
    old = rig.store.load_state()["cursor"]
    rig.relay.sent.clear()
    say(rig, "体检", "new")
    event = rig.relay.event_batches[0]
    if not clock:
        event["events"][0].pop("created")
    line = rig.relay.lines.pop()
    rig.watch.step(0)
    if dropped:
        rig.relay.event_batches.append({"events": [], "last": event["last"], "dropped": True})
    rig.watch.step(0)
    pending = rig.store.load_state()
    assert pending["cursor"] == old and pending["reread"] and "new" not in pending["seen"]
    rig.relay.lines.append(line)
    rig.watch.step(0)
    done = rig.store.load_state()
    assert done["cursor"] == event["last"] and not done.get("reread") and "new" in done["seen"]
    assert wait_for(lambda: rig.relay.sent)
    rig.watch.step(0)
    assert len(rig.relay.sent) == 1 and ("千川体检" if clock else "无法判断") in rig.relay.sent[0][1]
    assert (rig.watch._read_thread is not None) == clock and not rig.fake.executed()


@pytest.mark.parametrize("bad", [0, "false", None, {}])
def test_corrupt_reread_never_uses_newly_registered_card(rig, bad):
    rig.store.save_state({"cursor": 12, "seen": ["old"], "reread": bad})
    state = rig.store.load_state()
    assert state.get("reread") is True and state["seen"] == ["old"] and state["cursor"] == 12
    say(rig, "确认 Q1", "approval")
    rig.store.register(rig.engine.prepare("heat_start", NOBID_START))
    watch = _restart(rig)
    try:
        watch.step(0)
        assert rig.store.get("Q1")["status"] == "pending" and not rig.fake.executed()
        assert "未自动执行" in rig.relay.sent[-1][1] and not rig.store.load_state().get("reread")
    finally:
        watch.stop()


@pytest.mark.parametrize("entry", [{"down": True}, {"down": True, "last_notice": None},
                                    {"down": True, "last_notice": "bad"}, []])
def test_health_missing_notice_or_recipient_does_not_suppress_alarm(rig, monkeypatch, entry):
    rig.settings.health_notify_target = "admin"
    health = rig.watch.health
    health.state["sources"]["qianchuan"] = entry
    monkeypatch.setattr(health, "probe", lambda: {"qianchuan": "离线"})
    with monkeypatch.context() as unavailable:
        unavailable.setattr(rig.relay, "health", lambda: {"agent": {}})
        health.tick()
        assert not rig.relay.sent and not health.state["sources"]["qianchuan"].get("last_notice")
    health.tick()
    health.tick()
    assert len(rig.relay.sent) == 1
    assert rig.relay.sent[0][0] == ADMIN_REF and "千川异常" in rig.relay.sent[0][1]
    assert health.state["sources"]["qianchuan"]["last_notice"] == rig.wall()
    monkeypatch.setattr(health, "probe", lambda: {"qianchuan": None})
    health.tick()
    assert len(rig.relay.sent) == 2 and "千川已恢复" in rig.relay.sent[-1][1]


def test_recovery_without_prior_notice_does_not_send(rig, monkeypatch):
    health = rig.watch.health
    health.state["sources"]["qianchuan"] = {"down": True}
    monkeypatch.setattr(health, "probe", lambda: {"qianchuan": None})
    health.tick()
    assert not health.state["sources"]["qianchuan"]["down"] and not rig.relay.sent


@pytest.mark.parametrize("query", ["体检", "查数 实时", "查数实时", "实时查数", "看下实时素材成交排名", "投 乘方 123456 素材成交榜"])
def test_no_clock_blocks_read_before_queueing(rig, query):
    say(rig, query)
    rig.relay.event_batches[0]["events"][0].pop("created")
    rig.watch.step(0)
    assert rig.watch._read_thread is None and not rig.watch._burst and not rig.fake.executed()
    assert len(rig.relay.sent) == 1 and "无法判断" in rig.relay.sent[0][1]


def test_doctor_runs_in_read_thread_and_does_not_block_polling(rig, monkeypatch):
    entered, release = threading.Event(), threading.Event()
    workers = []
    original = rig.engine.doctor

    def slow_doctor():
        workers.append(threading.current_thread())
        entered.set()
        assert release.wait(4)
        return original()

    monkeypatch.setattr(rig.engine, "doctor", slow_doctor)
    say(rig, "投 体检")
    try:
        rig.watch.step(0)
        assert entered.wait(2) and workers == [rig.watch._read_thread]
        say(rig, "状态", "next")
        rig.watch.step(0)
        assert "next" in rig.store.load_state()["seen"] and rig.relay.sent
    finally:
        release.set()
    assert wait_for(lambda: any("千川体检" in text for _, text, _ in rig.relay.sent))
    assert not rig.fake.executed() and not rig.store.pending()


def test_status_roundtrip_through_mac_reader(rig):
    reader = Path(__file__).resolve().parents[1] / "liveops-local/reader.py"
    if not reader.exists():
        pytest.skip("本机监控组件未随此副本安装")
    read = runpy.run_path(str(reader))["state"]
    rig.store.register(rig.engine.prepare("heat_start", NOBID_START))
    rig.watch._reads.put(({}, "不应展示的查数原文", "abcd1234", rig.wall() - 1))
    monitor.publish(rig.watch, "12345678")
    root = rig.settings.workspace
    raw = (root / "logs/live_status.json").read_text(encoding="utf-8")
    state = read(root)
    assert "不应展示" not in raw and "不应展示" not in str(state)
    assert state == {k: v for k, v in json.loads(raw).items() if k != "pid"}
    assert state["pending"][0]["plan_id"] == "Q1" and state["pending"][0]["action"] == "heat_start"
    assert state["active"][0]["trace_id"] == "abcd1234" and state["active"][0]["stage"] == "queue"
