"""核对口语更正和哨兵复查。只用临时文件、模拟千川和内存通知。"""
import json

import pytest

from src.live_ops.context import material_clue, wants_fresh
from src.live_ops.sentinel import Sentinel
from test_live_ops_v2_sentinel import advance, rig  # noqa: F401


@pytest.mark.parametrize("text, expected", [
    ("素材 1111111，改为 2222222", [(False, "2222222")]),
    ("视频 ID 1111111改成２２２２，再看素材3333", [(False, "2222"), (False, "3333")]),
    ("素材 1001，视频 1002 改成 2002，更正为 3002", [(False, "1001"), (False, "3002")]),
    ("视频尾号1111换成2222", [(True, "2222")]),
    ("视频尾号1111换成素材2222222", [(False, "2222222")]),
    ("素材1111111，改为 1000-1", [(False, "1111111")]),
    ("素材1111111改为1000元", [(False, "1111111")]),
    ("素材1111111改为1000块钱", [(False, "1111111")]),
    ("素材1111111 预算改成2000", [(False, "1111111")]),
    ("投放改为 2222222", []),
])
def test_adjacent_material_correction(text, expected):
    assert material_clue(text) == expected


@pytest.mark.parametrize("text", ["不是实时", "不用拉实时", "不要拉取最新数据", "不用再拉实时的"])
def test_fresh_excludes_negated_fetch_only(text):
    assert not wants_fresh(text)
    assert wants_fresh(text + "，改查最新")


def test_invalid_pause_notifies_without_removing_guard_or_waiting(rig):
    s = rig.sentinel
    s._trip(77, rig.wall.t)
    s._save()
    s.pause_path.write_text("{", encoding="utf-8")
    rig.sent.clear()
    fresh = Sentinel(rig.settings, rig.engine, rig.store, rig.notify, clock=rig.wall)
    assert fresh.state["paused_until"] == fresh.state["paused_code"] == 0
    assert len(rig.sent) == 1 and "暂停标记" in rig.sent[0][0]
    fresh.tick()
    fresh.tick()
    assert rig.fake.calls and s.pause_path.read_text() == "{"
    assert sum("暂停标记" in t for t, _ in rig.sent) == 1
    assert not any("恢复正常" in t for t, _ in rig.sent)
    with pytest.raises(s.qc.EngineError):
        rig.engine.require_not_paused()


def _offline(rig):
    s = rig.sentinel
    s.state["doctor_day"] = rig.engine.day()
    rig.engine.limits["account"]["default_live_plan_id"] = ""
    rig.fake.plan["status"] = {"deliveryTypeName": "LiveRoomOff"}
    s._trip(77, rig.wall.t)
    return s


@pytest.mark.parametrize("raises", [False, True])
def test_temporary_doctor_failure_extends_guard_silently_until_verified(rig, raises):
    s = _offline(rig)
    original = rig.engine.doctor
    def doctor():
        if raises:
            raise s.qc.EngineError(1, "读失败")
        return {"account_verified": False}, 1
    rig.engine.doctor = doctor
    for _ in range(3):
        advance(rig, 301)
        s.tick()
        assert s.state["paused_code"] == 77 and s.state["paused_until"] == rig.wall.t + 300
        assert json.loads(s.pause_path.read_bytes())["until"] == rig.wall.t + 300
        with pytest.raises(s.qc.EngineError):
            rig.engine.require_not_paused()
    assert len(rig.sent) == 1
    rig.engine.doctor = original
    advance(rig, 301)
    s.tick()
    assert len(rig.sent) == 2 and "恢复正常" in rig.sent[-1][0]
    assert not s.pause_path.exists()


def test_new_urgent_doctor_code_supersedes_previous_reason(rig):
    s = _offline(rig)
    rig.engine.doctor = lambda: ({"account_verified": False}, 79)
    advance(rig, 301)
    s.tick()
    assert s.state["paused_code"] == 79
    assert len(rig.sent) == 2 and "79" in rig.sent[-1][0]
