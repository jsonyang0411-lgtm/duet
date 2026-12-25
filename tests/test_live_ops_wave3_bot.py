"""第三批消息、出卡、建议范围与收盘回归。全部使用临时工作区和离线替身。"""
import hashlib
import json
from threading import Event, Thread

import pytest

from src.live_ops import monitor, review, trace
from src.live_ops.commands import RequestError
from src.live_ops.context import material_clue, rebuild_changes, spoken
from test_live_ops_engine import APPROVER, NOBID, PLAN, VIDEO
from test_live_ops_speech import action, arguments, ask, rebuild, rig
from test_live_ops_trace_flow import send
from test_live_ops_v2_sentinel import rig as sentinel_rig
from test_live_ops_v2_watch import _Reply, GROUP_REF, rig as watch_rig


@pytest.mark.parametrize("slow", ["deliver", "upload", "sent"])
def test_relay_wait_does_not_hold_approval_save(watch_rig, monkeypatch, slow):
    r = watch_rig
    from src.agent.wechat import RelayError

    entered, release, saved = Event(), Event(), Event()
    received = []

    def pause():
        entered.set()
        assert release.wait(4)

    def upload(path):
        if slow == "upload":
            pause()
        return "fake-upload"

    def deliver(_id, ref, text, files, wait_sec, uploads=None):
        received.append(text)
        if text == "收到微信确认 Q1":
            if slow == "sent":
                raise RelayError("模拟上传失效", 400)
            if slow == "deliver":
                pause()
        return "sent", ""

    monkeypatch.setattr(r.relay, "upload", upload)
    monkeypatch.setattr(r.relay, "deliver", deliver)
    monkeypatch.setattr(r.relay, "sent", lambda key: pause(), raising=False)
    calls = []
    save = r.store.save_state
    monkeypatch.setattr(r.store, "save_state", lambda state: (calls.append(True), save(state)))
    with trace.bind(r.settings.workspace) as tid:
        r.watch.tell("收到微信确认 Q1", ["fake.png"])
    assert len(calls) == 1
    first = Thread(target=r.watch.outbox.flush, args=(GROUP_REF,))
    first.start()

    def approve():
        r.watch.tell("Q1 已核验")
        r.watch.admin_outbox.add("管理员通知")
        r.watch.outbox.flush(GROUP_REF)
        saved.set()

    second = Thread(target=approve)
    try:
        assert entered.wait(2)
        second.start()
        assert saved.wait(2)
        state = r.store.load_state()
        assert [v["text"] for v in state["outbox"]] == ["收到微信确认 Q1", "Q1 已核验"]
        assert state["outbox"][0]["trace_id"] == tid and state["outbox"][0]["ack"]
        assert state["admin_outbox"][0]["text"] == "管理员通知"
    finally:
        release.set()
        first.join(3)
        if second.ident is not None:
            second.join(3)
    assert not first.is_alive() and not second.is_alive()
    assert received == (["收到微信确认 Q1"] if slow == "sent" else ["收到微信确认 Q1", "Q1 已核验"])


def test_read_queue_is_visible_without_query_text(watch_rig):
    w = watch_rig.watch
    for i in range(8):
        w._reads.put_nowait(({}, "私密查询内容", f"{i:016x}", w.mono() - 4))
    w._queue_read({}, "不应入队")
    status = monitor.snapshot(w, "")
    queued = [v for v in status["active"] if v["stage"] == "queue"]
    assert len(queued) == 8 and all(v["start"] == status["heartbeat"] - 4000 for v in queued)
    assert "私密" not in str(status) and "较多" in w.outbox.dump()[0][0]["text"]


def test_revision_packed_worktree(tmp_path, monkeypatch):
    git = tmp_path / ".repo"
    checkout = git / "worktrees" / "bot"
    checkout.mkdir(parents=True)
    (tmp_path / ".git").write_text("gitdir: .repo/worktrees/bot")
    (checkout / "commondir").write_text("../..")
    (checkout / "HEAD").write_text("ref: refs/heads/bot")
    (git / "packed-refs").write_text("bbbbbbbb refs/heads/oldbot\n123456789 refs/heads/bot\n")
    monkeypatch.setattr(monitor, "__file__", str(tmp_path / "src/live_ops/monitor.py"))
    assert monitor.revision() == "12345678"


def test_actual_sender_redacted_and_engine_approver_unchanged(watch_rig):
    r = watch_rig
    receiver = "模拟操作人甲"
    send(r, "放量 100 1.5 短檐", sender=receiver)
    send(r, "确认 Q1", sender=receiver)
    assert r.engine.ledger_rows()[-1]["approved_by"] == APPROVER
    records = list(review.read_events(r.settings.workspace))
    assert any(row.get("actual_sender") == hashlib.sha256(receiver.encode()).hexdigest()[:16]
               for row in records if row["stage"] == "approval")
    assert receiver not in str(records)


@pytest.mark.parametrize("text", ["别投画面", "不要放量画面", "不用直播间画面", "先别用画面"])
def test_negative_room_never_previews(rig, text):
    text += "，100预算，3条，分别为12-14-16小时"
    ask(rig, text, action("heat_start", material="live", budget=100, duration=2))
    assert not rig.store.pending() and not rig.fake.executed()


def test_two_equal_bids_consume_exactly_two_slots(rig):
    call = action("heat_start", mode="custom", goal="deal", budget=300, bid=54, videos=[VIDEO])
    reply = ask(rig, "给多2条，出价一条54，一条54", call, call)
    assert "尚未出卡" not in reply and len(rig.store.pending()) == 2
    assert [arguments(rig, p)["--bid"] for p in ("Q1", "Q2")] == ["54", "54"]
    assert not rig.fake.executed()


def test_corrected_material_or_conflicting_materials(rig):
    line = f"素材123456，改为视频{VIDEO} 100-1 100-2"
    assert material_clue(line) == [(False, VIDEO)]
    assert len(spoken(line)[0]) == 2
    rig.advisor.ask(line)
    assert [arguments(rig, p)["--videos"] for p in ("Q1", "Q2")] == [VIDEO] * 2
    assert spoken("视频1234 素材4567 100-1 100-2")[1]


@pytest.mark.parametrize(("line", "values"), [
    ("重建 #1 预算100元改为200元", {"budget": 200}),
    ("重建 #1 出价从54改成56，时长1小时改到2小时", {"bid": 56, "duration": 2}),
    ("重建 #1 ROI 5.8调到6", {"roi": 6}),
])
def test_rebuild_never_uses_old_value(line, values):
    assert rebuild_changes(line, values) == values
    with pytest.raises(RequestError):
        rebuild_changes(line, {k: v - 1 for k, v in values.items()})


@pytest.mark.parametrize("wrong", [rebuild("#900"), action("heat_bid", task="#900", to=42)])
def test_wrong_proposal_does_not_replace_corrected_edit_or_history(rig, wrong):
    body = "预算调整为200元，请核实后再审批。"
    rig.client.replies += [_Reply("", [wrong]), _Reply("", [action("heat_edit", task=NOBID, budget=200)]),
                           _Reply(body)]
    answer = rig.advisor.ask("这条调整一下")
    assert body in answer and "Q1" in answer and "预览未通过" not in answer
    assert body in str(rig.advisor.history[-1])
    assert [r["action"] for r in rig.store.pending()] == ["heat_edit"]
    assert not rig.fake.executed()


def test_corrected_edit_cannot_bypass_failed_rebuild_guard(rig):
    answer = ask(rig, "这条调整一下", rebuild("#900"), action("heat_edit", task=NOBID, budget=200),
                 action("heat_start", material="live", budget=100, duration=1))
    assert "Q1" in answer and "预览未通过" not in answer
    assert [r["action"] for r in rig.store.pending()] == ["heat_edit"] and not rig.fake.executed()


@pytest.mark.parametrize("reverse", [False, True])
def test_independent_stop_failure_remains_visible_with_new_card(rig, reverse):
    calls = [action("heat_stop", task="#900"), action("heat_start", material="live", budget=100, duration=2)]
    if reverse:
        calls.reverse()
    answer = ask(rig, "关掉旧的，另外加一条独立的画面放量", *calls)
    assert "已有 Q1" in answer and "预览未通过" in answer
    assert [r["action"] for r in rig.store.pending()] == ["heat_start"] and not rig.fake.executed()


@pytest.mark.parametrize("reverse", [False, True])
@pytest.mark.parametrize("request_text", [
    "将 #900 的出价调到42元，同时将 #1 的预算调到200元",
    "调一下 #900 出价42元，#1 预算200元",
    "出价调到42元，同时给另一个加预算到200元",
])
def test_failed_bid_is_not_a_tool_correction_for_another_task(rig, request_text, reverse):
    calls = [action("heat_bid", task="#900", to=42), action("heat_edit", task=NOBID, budget=200)]
    rig.client.replies += [_Reply("", calls[::-1] if reverse else calls), _Reply("两项都已完成")]
    answer = rig.advisor.ask(request_text)
    assert "预览未通过" in answer and "Q1" in answer
    assert "两项都已完成" not in answer and "两项都已完成" not in str(rig.advisor.history[-1])
    assert [r["action"] for r in rig.store.pending()] == ["heat_edit"] and not rig.fake.executed()


def test_trend_refreshes_scope_and_omits_other_accounts_or_plans(rig):
    engine, a = rig.engine, rig.advisor
    a._recap_scope = {}
    current = dict(account_digest=engine.account_digest(), scene="uni", live_plan_id=PLAN, action="heat_bid")
    folder = engine.workspace / "sessions"
    folder.mkdir(exist_ok=True)
    items = [{**current, "plan_id": f"Q{i}", **fields} for i, fields in enumerate(
        ({}, {"account_digest": "wrong"}, {"live_plan_id": "other"}, {"scene": "overall"}))]
    (folder / "2026-12-08.jsonl").write_text("\n".join(map(json.dumps, items)))
    answer = a.registry.call(a.ctx, "live_dashboard_trend", {})
    assert a._recap_scope["plan_id"] == PLAN
    assert "Q0" in str(answer) and all(f"Q{i}" not in str(answer) for i in [1, 2, 3])


def test_room_changed_during_closing_is_never_mixed(sentinel_rig, monkeypatch):
    r = sentinel_rig
    s = r.sentinel
    s.tick()
    session = s.state["session"]
    session["room"] = "111"
    seen = []
    monkeypatch.setattr(s, "_save_report", lambda old, frame: seen.append((old["room"], frame)))
    monkeypatch.setattr(r.engine, "snapshot", lambda **kw: {"scope": {"room_id": "222"},
                        "plan": {"status": s.qc.OFF_STATUS, "id": PLAN}})
    s._archive(session, r.wall())
    assert seen == [("111", None)]
    assert s.recorder.session is None and s.state["session"] is None


@pytest.mark.parametrize("text", ["?", "？"])
def test_clock_guard_matches_normalized_help(text):
    from src.live_ops.watch import handle_fast_command_is_known
    assert handle_fast_command_is_known(text)


def test_prompt_only_rebuilt_when_scope_changes(rig, monkeypatch):
    a = rig.advisor
    calls = []
    original = a.system_prompt
    monkeypatch.setattr(a, "system_prompt", lambda: calls.append(a._recap_scope.copy()) or original())
    ask(rig, "分析一下", ("live_snapshot", {}))
    assert len(calls) == 1 and calls[0]["plan_id"] == PLAN


def test_unknown_room_does_not_count_as_consecutive_offline(sentinel_rig, monkeypatch):
    r = sentinel_rig
    s = r.sentinel
    s.tick()
    session = s.state["session"]
    session["off_since"] = r.wall() - 2000
    monkeypatch.setattr(r.engine, "snapshot", lambda **kw: {"plan": {"status": "disable", "id": PLAN}})
    s.tick()
    assert session["off_since"] is None and s.state["session"] is session
    assert not r.fake.executed()


@pytest.mark.parametrize("budgets", [(400, 150), (150, 400)])
def test_card_and_failed_tier_override_model_claim_in_reply_and_history(rig, budgets):
    calls = [action("heat_start", mode="nobid", budget=b, duration=2, videos=[VIDEO]) for b in budgets]
    rig.client.replies += [_Reply("", calls), _Reply("两档均已完成")]
    reply = rig.advisor.ask("帮我处理这批")
    assert "已有 Q1" in reply and "400 元×2h 受阻" in reply and "尚未执行" in reply
    assert "两档均已完成" not in reply and "两档均已完成" not in str(rig.advisor.history[-1])
    assert len(rig.store.pending()) == 1 and not rig.fake.executed()
