"""只用本地假中继、虚构回执和临时归档复现并发及回放边界。"""
import json
import threading
import time
from concurrent.futures import ThreadPoolExecutor

import pytest

from src.agent.outbox import MAX_MESSAGES
from src.live_ops import recap_journal as journal
from src.live_ops.recap_actions import fold_actions
from src.live_ops.recap_archive import _save, archive, session_dir
from src.live_ops.watch import LiveOutbox, ThreadSafeOutbox
from test_live_ops_recap import AT, DAY, inputs
from test_live_ops_unified import SESSION, event
from tools.live_ops import render_card, sync_actions
from tools.live_ops.replay import replay_session


@pytest.mark.parametrize("cards,upload", [(False, False), (True, False), (True, True)])
def test_occupied_head_survives_overflow_and_missing_receipt(tmp_path, cards, upload):
    started, resume = threading.Event(), threading.Event()
    calls = []

    class Relay:
        def upload(self, path):
            started.set()
            assert resume.wait(5)
            return "uploaded"

        def deliver(self, sid, *args, **kwargs):
            calls.append(sid)
            started.set()
            assert resume.wait(5)
            return "unknown", ""

    lock = threading.RLock()
    box = LiveOutbox(Relay(), time.monotonic, lambda: 5, lambda line: None, lambda: None,
                     workspace=tmp_path, lock=lock)
    queue = ThreadSafeOutbox(box, lock)
    # 第一条暂缓，真正发出的是第二条。即使第一条是卡、第二条是普通消息也不能丢失在途项。
    head = 0 if cards and not upload else 1
    box.hold = lambda msg: head == 1 and msg["text"] == "0"
    for i in range(MAX_MESSAGES):
        box.add(str(i), ["image"] if upload and i == 1 else [], card=i + 1 if cards or not i else 0)
    sid = box.items[head]["id"]
    with ThreadPoolExecutor(2) as pool:
        future = pool.submit(queue.flush, "test")
        try:
            assert started.wait(3)
            pool.submit(box.add, "more", [], 99).result(timeout=2)
            items, lost = queue.dump()
            assert len(items) == MAX_MESSAGES
            assert sid in {m["id"] for m in items} and head + 1 not in lost
        finally:
            resume.set()
        future.result(timeout=3)
    items, lost = queue.dump()
    assert calls == [sid]
    assert sid in {m["id"] for m in items} and head + 1 not in lost
    assert lost == ([2 - head] if cards else [])
    if upload:
        assert next(m for m in items if m["id"] == sid)["uploads"] == ["uploaded"]


def test_failure_releases_head_for_later_eviction(tmp_path):
    class Relay:
        def deliver(self, *args, **kwargs):
            raise TimeoutError

    lock = threading.RLock()
    box = LiveOutbox(Relay(), time.monotonic, lambda: 5, lambda line: None, lambda: None,
                     workspace=tmp_path, lock=lock)
    box.add("首条", card=1)
    with pytest.raises(TimeoutError):
        ThreadSafeOutbox(box, lock).flush("test")
    for i in range(MAX_MESSAGES):
        box.add("后续", card=i + 2)
    assert box.lost == [1]


def test_two_syncs_cannot_replace_a_receipt(tmp_path, monkeypatch):
    row = event()
    dest = tmp_path / journal.event_path(row)
    monkeypatch.setattr(journal, "journal_dir", lambda: tmp_path)
    barrier = threading.Barrier(2)
    original = sync_actions._publish

    def publish(path, *args, **kwargs):
        if path == dest and not path.exists():
            barrier.wait(3)
        return original(path, *args, **kwargs)

    monkeypatch.setattr(sync_actions, "_publish", publish)

    def receive(data):
        try:
            sync_actions.receive(json.dumps(data).encode())
            return True
        except ValueError:
            return False

    with ThreadPoolExecutor(2) as pool:
        results = list(pool.map(receive, [row, dict(row, reason="复核")]))
    assert sorted(results) == [False, True]
    old = dest.read_bytes()
    same = json.loads(old)
    same.pop("received")
    assert receive(same) and dest.read_bytes() == old


def test_status_and_number_rendering():
    paused = dict(short_no=3, ended=False, status="Pause", status_text="已暂停")
    running = dict(short_no=4, ended=False, status="running")
    assert "在投 1 / 总 2" in render_card.heat_title([paused, running])
    assert render_card._groups({}, [paused, running])["叠投"]["running"] == [running]
    for bad in (float("nan"), float("inf"), True, None):
        assert render_card.num(bad) == render_card.pct(bad) == "—"
        assert render_card.signed(bad) == ""
    assert render_card.num(0) == "0"


def test_replay_preserves_heating_ownership_evidence(tmp_path):
    session = dict(SESSION)
    frames = [dict(f, seen_at=f["at"]) for f in inputs()]
    point = frames[0]
    frames.append(dict(point, kind="heating", rows=[dict(id="21", anchor=session["anchor"], cost=0)]))
    for frame in frames:
        _save(session_dir(tmp_path, session) / "samples" / (frame["kind"] + ".json.gz"), frame)
    row = dict(plan_id="Q810", action="heating_edit", at=DAY+"T17:12:00", account_digest=session["account"],
               state="verified_success", results=[{"outcome": "VERIFIED", "task_id": "21"}])
    actions = fold_actions([row], session, AT, {}, {}, frames=frames, require_account=True)
    assert len(actions) == 1
    archive(tmp_path, session, frames, AT, actions=actions)
    ledger = tmp_path / "qc_ledger.jsonl"
    ledger.write_text(json.dumps(row), encoding="utf-8")
    assert "Q810" in replay_session(tmp_path, session["key"])
    ledger.write_text(json.dumps(dict(row, account_digest="other")), encoding="utf-8")
    assert "Q810" not in replay_session(tmp_path, session["key"])
