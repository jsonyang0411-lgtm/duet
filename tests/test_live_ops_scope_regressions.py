"""离线复现跨计划预算、指令作用范围及哨兵重启时的边界。"""

import json
from types import SimpleNamespace

import pytest

from src.live_ops.advisor import Advisor
from src.live_ops.commands import RequestError, budget_text, request_kind
from src.live_ops.context import material_clue, rebuild_changes, spoken
from src.live_ops.sentinel import Sentinel
from src.live_ops.store import LiveStore
from test_live_ops_v2_sentinel import NOBID, _no_change_runner, advance, nobid_task, rig  # noqa: F401


def test_advisor_forecasts_the_whole_account_not_just_the_visible_plan():
    store = LiveStore.__new__(LiveStore)
    store.pending = lambda: [
        dict(plan_id=f"Q{i}", live_plan_id=plan, account_digest=account, scene=scene,
             budget_delta_yuan=amount, card_text="预览")
        for i, (account, plan, scene, amount) in enumerate([
            ("a", "1", "uni", 100), ("a", "2", "overall", 400), ("b", "1", "uni", 600),
            ("a", "3", "overall", 200)])]
    engine = SimpleNamespace(account_digest=lambda: "a", ledger=lambda: dict(
        rows=[{"plan_id": "Q3"}], session_added_budget_yuan=200, session_added_budget_cap_yuan=1000,
        verified_yuan=200, uncertain_yuan=0))
    ledger = Advisor._ledger(SimpleNamespace(engine=engine, store=store, _recap_scope={"plan_id": "1", "scene": "uni"}))
    assert ledger["pending_yuan"] == 500 and ledger["projected_yuan"] == 300
    assert "若全部执行预计可用 ¥300" in budget_text(engine, store)


@pytest.mark.parametrize("change", ["1小时改为2h", "1h改到2小时", "时长从1H调到2", "1小时改为2", "时长1h改到时长2小时"])
def test_duration_edits_have_one_unit(change):
    assert rebuild_changes("重建 #1 " + change, {}) == {"duration": 2}


@pytest.mark.parametrize("change", ["1小时改成200元", "100元改成2小时", "预算100元改成2小时", "时长1小时改成200元",
                                    "出价54改2h", "预算100改到", "1小时改成30分钟"])
def test_ambiguous_or_incomplete_edit_requires_clarification(change):
    with pytest.raises(RequestError):
        rebuild_changes("重建 #1 " + change, {})


@pytest.mark.parametrize(("text", "ids"), [
    ("视频1234改成视频5678，视频9101改成视频1111", ["5678", "1111"]),
    ("视频1234 视频5678改成视频9090", ["1234", "9090"]),
    ("视频1234，改为视频5678改成素材9090", ["9090"]),
])
def test_material_correction_does_not_erase_other_targets(text, ids):
    line = text + " 100-1 100-2"
    assert material_clue(line) == [(False, identifier) for identifier in ids]
    if len(ids) > 1:
        assert not spoken(line)[0] and spoken(line)[1]


@pytest.mark.parametrize("title", ["告别画面", "识别画面", "特别画面"])
def test_room_negation_does_not_match_inside_title(title):
    assert request_kind("放量 100 2 " + title) != "analysis"


@pytest.mark.parametrize("negative", ["先别用画面", "不用直播间画面", "不必用画面", "画面不要", "画面先别投",
                                      "不许再给我用画面", "不选画面", "不考虑画面", "千万别用画面", "这条别用画面", "咱别放量画面"])
def test_explicit_room_veto_is_never_a_write_request(negative):
    assert request_kind(negative + "，放量100元2小时") == "analysis"


def test_restart_after_pause_mark_before_state_save(rig):
    rig.sentinel._trip(77, rig.wall.t)
    fresh = Sentinel(rig.settings, rig.engine, rig.store, rig.notify, clock=rig.wall)
    assert fresh.state["paused_code"] == 77
    advance(rig, 20)
    fresh.tick()
    assert not rig.fake.calls and fresh.pause_path.exists()
    advance(rig, 281)
    fresh.tick()
    assert fresh.state["paused_code"] == 0 and not fresh.pause_path.exists()
    assert any("恢复正常" in t for t, _ in rig.sent)


def test_damaged_pause_mark_is_not_removed_as_a_successful_recovery(rig):
    rig.sentinel._trip(77, rig.wall.t)
    rig.sentinel._save()
    rig.sentinel.pause_path.write_text(json.dumps({"code": 77, "until": "bad"}))
    advance(rig, 305)
    fresh = Sentinel(rig.settings, rig.engine, rig.store, rig.notify, clock=rig.wall)
    fresh.tick()
    assert fresh.pause_path.exists()
    assert not any("恢复正常" in t for t, _ in rig.sent)


def test_failed_stop_preview_has_its_own_cooldown(rig, monkeypatch):
    rig.fake.tasks = {NOBID: nobid_task()}
    rig.sentinel.tick()
    advance(rig, 301)
    original = rig.engine.prepare
    attempts = []

    def fail(*args, **kwargs):
        attempts.append(rig.wall.t)
        raise rig.sentinel.qc.EngineError(2, "模拟预览失败")

    monkeypatch.setattr(rig.engine, "prepare", fail)
    for _ in range(4):
        rig.sentinel.tick()
        advance(rig, 30)
    assert len(attempts) == 2 and not rig.store.pending()
    assert sum("关停单没出成" in text for text, _ in rig.sent) == 1
    monkeypatch.setattr(rig.engine, "prepare", original)
    rig.sentinel.tick()
    assert len(rig.store.pending()) == 1 and not rig.fake.executed()


def test_contradictory_no_change_also_throttles_the_next_preview(rig, monkeypatch):
    rig.fake.tasks = {NOBID: nobid_task()}
    rig.sentinel.tick()
    advance(rig, 301)
    _no_change_runner(rig, end_it=False)
    prepare = rig.engine.prepare
    attempts = []

    def count(*args, **kwargs):
        attempts.append(rig.wall.t)
        return prepare(*args, **kwargs)

    monkeypatch.setattr(rig.engine, "prepare", count)
    rig.sentinel.tick()
    advance(rig, 30)
    rig.sentinel.tick()
    assert len(attempts) == 1 and not rig.store.pending()
    assert any("无需变更" in msg for msg, _ in rig.sent)
