"""同计划换房时，战报和采样始终留在各自的场次。"""

import pytest

from src.live_ops.recap_archive import read_samples, session_dir, versions
from src.live_ops.sentinel import Sentinel
from test_live_ops_v2_sentinel import advance, rig  # noqa: F401


def _room(r, room, cost):
    r.fake.plan.update(room={"id": room, "statusName": "Living"})
    r.fake.plan["stats"]["overall"]["costYuan"] = cost


@pytest.mark.parametrize("closing", [False, True])
def test_same_plan_switch_seals_previous_room_with_its_last_snapshot_after_restart(rig, closing):
    _room(rig, "111", 10)
    rig.sentinel.tick()
    advance(rig, 70)
    _room(rig, "111", 22)
    rig.sentinel.tick()
    s = Sentinel(rig.settings, rig.engine, rig.store, rig.notify, clock=rig.wall)
    old = s.state["session"]
    directory = session_dir(rig.ws, old)
    before = list(read_samples(directory))
    advance(rig, 70)
    _room(rig, "222", 99999)
    if closing:
        s._archive(old, rig.wall())
        assert s.state["session"] is None
        s.tick()
    else:
        s.tick()
    report, = versions(rig.ws)
    assert report["room"] == "111"
    assert report["first"] <= report["end"] < report["closed"]
    assert list(read_samples(directory)) == before
    text = (rig.ws / "sessions" / report["file"]).read_text()
    assert "换房前" in text and "¥22" in text and "99999" not in text
    assert s.state["session"]["room"] == "222" and s.recorder.session["room"] == "222"
    assert not rig.fake.executed()


def test_last_verified_report_read_is_used_when_room_changes(rig):
    s = rig.sentinel
    _room(rig, "111", 10)
    s.tick()
    advance(rig, 70)
    _room(rig, "111", 25)
    snap, err, matched = s._report_snapshot(s.state["session"], closing=True)
    assert not err and matched and "¥25" in snap["summary_text"]
    advance(rig, 70)
    _room(rig, "222", 99999)
    s.tick()
    report, = versions(rig.ws)
    text = (rig.ws / "sessions" / report["file"]).read_text()
    assert "¥25" in text and "99999" not in text
    assert not rig.fake.executed()


@pytest.mark.parametrize("room", ["0", "", None, "  "])
def test_empty_room_during_live_does_not_attach_unknown_samples_to_previous_room(rig, room):
    s = rig.sentinel
    _room(rig, "111", 10)
    s.tick()
    old = s.state["session"]
    directory = session_dir(rig.ws, old)
    before = list(read_samples(directory))
    advance(rig, 1000)
    _room(rig, room, 99999)
    rig.sent.clear()
    s.tick()
    assert list(read_samples(directory)) == before
    assert old["room"] == "111" and s.recorder.session is None
    assert not any("直播快报" in text for text, _ in rig.sent)
    advance(rig, 70)
    _room(rig, "111", 22)
    s.tick()
    assert s.state["session"] is old and s.recorder.session["room"] == "111"
    assert len(list(read_samples(directory))) > len(before)
    assert not rig.fake.executed()


def test_known_room_after_unknown_does_not_relabel_unscoped_samples(rig):
    s = rig.sentinel
    _room(rig, "0", 10)
    s.tick()
    old = s.state["session"]
    advance(rig, 70)
    _room(rig, "111", 22)
    s.tick()
    assert s.state["session"]["room"] == "111"
    assert s.state["session"]["key"] != old["key"] and not old["room"]
    assert not rig.fake.executed()


@pytest.mark.parametrize("closing,room", [(False, "222"), (False, ""), (True, "")])
def test_second_read_never_mixes_unconfirmed_rows_or_png_into_previous_room(rig, closing, room):
    s = rig.sentinel
    _room(rig, "111", 10)
    s.tick()
    session = s.state["session"]
    directory = session_dir(rig.ws, session)
    first = rig.engine.snapshot()
    before = list(read_samples(directory))
    advance(rig, 1000)
    _room(rig, room, 99999)
    rig.sent.clear()
    if closing:
        session["off_since"] = rig.wall() - 901
        s._archive(session, rig.wall())
        assert session["off_since"] is None and not rig.sent
    else:
        s._report(first, rig.wall())
        assert rig.sent == [(first["summary_text"], [])]
    assert s.state["session"] is session
    assert list(read_samples(directory)) == before
    assert s.recorder.session is None and not list(versions(rig.ws))
    assert not rig.fake.executed()
