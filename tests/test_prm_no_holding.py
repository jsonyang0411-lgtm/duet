"""不发托底回复 (PRM_NO_HOLDING, 2026-11-29; gates.night_reason ``holding``, PrmService.send_holding_replies).

The real case: in 自动模式 the bot answered a creator's 「没有呀」 with a flagged draft that passed the night checks as
one safe holding line (「好的老师～这个我记下啦，稍后跟负责人确认好第一时间回您」), the same words it had sent her on an
evening before; it looked odd.  The user: cancel the holding reply, when unsure just tell me.  With the switch on a
draft the model flagged never goes out by itself (下班时段, 自动模式), no holding reply 「稍等」 is sent at all (by day, in
the window, in 自动模式), the draft jobs tell the Mac (``meta.night.flagged_wait``: worker.night_line, it writes the
full reply) and the waiting draft is told to the admin in WeChat like any other.  Off (the default): as before
(tests/test_prm_night.py).  Every name and number is made up.
"""

import json
import os
from unittest.mock import patch

import pytest

from test_prm import ADMIN, CREATOR, Clock
from test_prm_night import AUTO_LINE, GOES, HOLD_LINE, HOURS, SAMPLE_LINE, SAMPLE_REASON, WAITS, at, drafted, make_bot
from test_prm_night import reply, state
from test_prm_wechat_review import Desk
from test_prm_worker import worker  # noqa: F401  (the fixture: tools/claude_relay/worker.py)

from src.prm import gates

NO_HOLDING = {"prm_no_holding": "on"}


def auto(clock, tmp_path, **prm):
    """No 下班时段 set, 自动模式 switched on in the console."""
    b = make_bot(clock, tmp_path, **prm)
    assert b.prm.set_auto_mode(True)["auto_mode"]["on"] is True
    return b


def stop(b):
    b.prm.stop()
    b.relay.stop()


# ── the setting ───────────────────────────────────────────────────────────

def test_the_switch_is_off_by_default_and_only_off_or_on():
    from src.config import BotConfig, _validate_config, load_config

    assert BotConfig().prm_no_holding == "off"
    for env, want in (({}, "off"), ({"PRM_NO_HOLDING": "on"}, "on"), ({"PRM_NO_HOLDING": "yes"}, "on"),
                      ({"PRM_NO_HOLDING": "0"}, "off")):
        with patch.dict(os.environ, env, clear=True):
            assert load_config().prm_no_holding == want, env
    _validate_config({"prm_no_holding": "on"})
    with pytest.raises(RuntimeError, match="PRM_NO_HOLDING must be off or on"):
        _validate_config({"prm_no_holding": "maybe"})


def test_the_setting_is_shown_after_the_nights_holding_words_off_by_default():
    from src.web import advanced_config as adv

    prm = next(g for g in adv.GROUPS if g["id"] == "prm")
    keys = [f["key"] for f in prm["fields"]]
    assert keys.index("PRM_NO_HOLDING") == keys.index("PRM_NIGHT_HOLDING_TEXT") + 1
    field = prm["fields"][keys.index("PRM_NO_HOLDING")]
    assert (field["type"], field["default"]) == ("onoff", "off")
    assert [r["key"] for r in field["requires"]] == ["PRM_COPILOT"]
    assert adv.check_value("PRM_NO_HOLDING", "maybe") and not adv.check_value("PRM_NO_HOLDING", "on")


def test_night_reason_holds_every_flagged_draft_without_holding():
    words = dict(mode="copilot", unknown_tokens=[], reason="拿不准", waybill="", attachments=[])
    assert gates.night_holding_ok(AUTO_LINE)
    assert gates.night_reason("other", needs_attention=True, text=AUTO_LINE, **words) == ""          # (as before)
    assert gates.night_reason("other", needs_attention=True, text=AUTO_LINE, holding=False,
                              **words) == gates.NO_HOLDING_WHY
    assert gates.night_reason("other", needs_attention=False, text="好的呀～", holding=False, **words) == ""
    assert gates.night_reason("complaint", needs_attention=True, text=AUTO_LINE, holding=False,
                              **words) == "投诉一律等运营"


# ── 自动模式 ───────────────────────────────────────────────────────────────

def test_a_flagged_holding_line_waits_in_auto_mode_and_a_plain_draft_still_goes(tmp_path):
    """The real case: her 「没有呀」, a flagged draft that is one safe holding line: it waits now, nothing reaches her;
    a plain draft goes out by itself as before."""
    b = auto(Clock(at(11, 13, day=29)), tmp_path, **NO_HOLDING)
    try:
        packet = drafted(b, reply("other", AUTO_LINE, needs_attention=True, reason=SAMPLE_REASON), text="没有呀")
        assert state(packet) == WAITS and packet["meta"]["night_held"] == gates.NO_HOLDING_WHY
        assert packet["meta"]["auto_mode"] is True
        assert b.prm.send_approved() == 0 and b.texts == []
        assert b.prm.store.deal(1)["attention"] == SAMPLE_REASON          # (no 「自动回了过渡的话」 notice)
        assert b.prm.snapshot()["night_alerts"] == []
        b.clock.now += 11 * 60
        assert b.prm.send_holding_replies() == 0 and b.texts == []        # no 「稍等」 either
        plain = drafted(b, reply(text="好的呀～"), text="好的")
        assert state(plain) == GOES
        assert b.prm.send_approved() == 1 and b.texts == [(CREATOR, "好的呀～")]
    finally:
        stop(b)


def test_its_job_tells_the_mac_a_flagged_draft_waits(tmp_path):
    clock = Clock(at(14, 30, day=30))
    on, off = auto(clock, tmp_path / "on", **NO_HOLDING), auto(clock, tmp_path / "off")
    try:
        for b, want in ((on, {"auto": True, "at": "14:30", "flagged_wait": True}), (off, {"auto": True, "at": "14:30"})):
            b.prm.handle(b.msg("佣金能给多少呀"))
            job = b.worker_takes()
            meta = job["meta"] if isinstance(job["meta"], dict) else json.loads(job["meta"])
            assert meta["night"] == want
    finally:
        stop(on)
        stop(off)


# ── 下班时段 ───────────────────────────────────────────────────────────────

def test_a_flagged_holding_line_waits_in_the_night_window_and_no_holding_reply_goes(tmp_path):
    clock = Clock(at(21, 30))
    b = make_bot(clock, tmp_path, prm_night_auto_hours=HOURS, **NO_HOLDING)
    try:
        packet = drafted(b, reply("other", SAMPLE_LINE, needs_attention=True, reason=SAMPLE_REASON,
                                  stage_proposal="agreed"), text="好呀，可以寄来看看")
        assert state(packet) == WAITS and packet["meta"]["night_held"] == gates.NO_HOLDING_WHY
        held = drafted(b, reply("money", "可以给到 30%～"), text="那 30% 呢")
        assert state(held) == WAITS
        clock.now += 11 * 60
        assert b.prm.send_holding_replies() == 0 and b.texts == []
        assert b.prm.send_approved() == 0
        assert not [e for e in b.prm.store.events(1) if e["kind"] == "holding_reply"]
        plain = drafted(b, reply(text="好的呀～"), text="好的")
        assert state(plain) == GOES                                      # (a plain draft: as before)
    finally:
        stop(b)


def test_switched_off_the_flagged_holding_line_goes_as_before(tmp_path):
    clock = Clock(at(21, 30))
    b = make_bot(clock, tmp_path, prm_night_auto_hours=HOURS)
    try:
        packet = drafted(b, reply("other", HOLD_LINE, needs_attention=True, reason=SAMPLE_REASON))
        assert state(packet) == GOES
        held = drafted(b, reply("money", "可以给到 30%～"), text="那 30% 呢")
        clock.now += 11 * 60
        assert state(held) == WAITS and b.prm.send_holding_replies() == 1
    finally:
        stop(b)


# ── by day ────────────────────────────────────────────────────────────────

def test_by_day_no_holding_reply_goes_either(tmp_path):
    clock = Clock(at(14, 0, day=30))
    on, off = make_bot(clock, tmp_path / "on", **NO_HOLDING), make_bot(clock, tmp_path / "off")
    try:
        for b in (on, off):
            assert state(drafted(b, reply("money", "可以给到 30%～"))) == WAITS
        clock.now += 11 * 60
        assert on.prm.send_holding_replies() == 0 and on.texts == []
        assert off.prm.send_holding_replies() == 1 and len(off.texts) == 1    # (off: 「稍等」 as before)
    finally:
        stop(on)
        stop(off)


# ── the admin hears of it in WeChat ───────────────────────────────────────

def test_the_waiting_flagged_draft_is_told_to_the_admin_in_wechat(tmp_path):
    clock = Clock(at(11, 13, day=29))
    desk = Desk(clock, tmp_path, **NO_HOLDING)
    try:
        desk.prm.register(CREATOR, "小美", "测试达人")
        assert desk.prm.set_auto_mode(True)["auto_mode"]["on"] is True
        desk.her("没有呀")
        packet = desk.mac(message_kind="other", reply_draft=AUTO_LINE, needs_attention=True, reason=SAMPLE_REASON)
        assert (packet["status"], packet["meta"]["night_held"]) == ("pending", gates.NO_HOLDING_WHY)
        assert desk.review.sweep() == 1
        [notice] = [t for t in desk.told() if t.startswith(f"#{packet['id']} 草稿")]
        assert AUTO_LINE in notice and SAMPLE_REASON in notice
        assert desk.prm.send_approved() == 0 and desk.to(CREATOR) == []
        clock.now += 11 * 60
        assert desk.prm.send_holding_replies() == 0 and desk.to(CREATOR) == []
        assert desk.to(ADMIN) == desk.told()
    finally:
        desk.stop()


# ── the Mac's prompt ──────────────────────────────────────────────────────

def test_the_night_line_says_a_flagged_draft_waits_only_when_the_job_says_so(worker):
    auto_before = ("现在是自动模式（本机时间 14:30）：运营暂时不在电脑前，满足条件的回复会直接发给达人，"
                   "按 kb/ 里自动模式的规则写，过渡的话不说「明早」。")
    night_before = "现在是下班时段（本机时间 21:30，下班时段 18:00–09:00）：运营不在，满足条件的回复会直接发给达人，按 kb/ 里下班时段的规则写。"
    assert worker.night_line({"night": {"auto": True, "at": "14:30"}}) == auto_before
    assert worker.night_line({"night": {"window": "18:00-09:00", "at": "21:30"}}) == night_before
    for flag in (False, "true", 1, None):
        assert worker.night_line({"night": {"auto": True, "at": "14:30", "flagged_wait": flag}}) == auto_before
    assert worker.night_line({"night": {"auto": True, "at": "14:30", "flagged_wait": True}}) == (
        auto_before + worker.NO_HOLDING_LINE)
    assert worker.night_line({"night": {"window": "18:00-09:00", "at": "21:30", "flagged_wait": True}}) == (
        night_before + worker.NO_HOLDING_LINE)
    assert "不会自己发出去" in worker.NO_HOLDING_LINE and "写完整" in worker.NO_HOLDING_LINE
    assert worker.night_line({}) == ""
