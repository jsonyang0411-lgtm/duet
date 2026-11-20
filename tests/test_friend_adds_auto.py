"""加百应达人微信 自动加 (PRM_FRIEND_ADD_AUTO, 2026-11-20; src/prm/friend_adds.py ``auto_sweep``).

The operator: 「现在不是得人工到控制台去点击添加好友才能去加好友吗，能改成控制台显示了发起邀约的微信号就自动去添加好友不用我
人才去手动点一次吗」.  A contact the 百应 inbox offers while the switch is on is added by the bot itself, through the same
``confirm`` as 「添加该达人微信」 (the lock, the gap, the day's cap, the pause, one request a record); what must wait
waits for a later round, inside PRM_FRIEND_ADD_AUTO_HOURS only; the admin hears one line when a request went out and
one when it did not work; never the backlog, a pasted record, one a person dropped / edited / looked at in full, never
a second request; a restart re-adds nothing.

The PRM service, the admin handler and the auto-accept are the real ones; the friend manager is test_friend_adds' fake
(no WeChat window).  Every name, id and number is made up.
"""

import json
import logging
import time

import pytest

from test_friend_adds import PHONE, WECHAT, World, buyin_event
from test_prm import config

from src.prm import friend_adds as FA
from src.prm.friend_adds import FriendAdds, friend_adds_out

ON = {"prm_friend_add_auto": "on"}
ROUND = FA.AUTO_ROUND_SEC + 1
SECOND = dict(conversation_id="conv2", message_id="7000000000000000002",
              creator={"aweme_id": "dy_demo02", "uid": "1000000000000002", "nickname": "小青"},
              contact={"wechat": "qwerty88", "phone": "13900000000"},
              invited={"aweme_id": "dy_demo02", "invited_at": "2026-10-29T11:00:00+08:00"})


def at(month, day, hour, minute=0):
    return time.mktime((2026, month, day, hour, minute, 0, 0, 0, -1))


@pytest.fixture
def auto(tmp_path):
    w = World(tmp_path, **ON)
    yield w
    w.stop()


def offer(w, **over):
    return w.adds.offer_from_buyin(buyin_event(**over))["id"]


def sweep(w, after=ROUND):
    """A while later, one 自动加 round (PRM's sender thread)."""
    w.later(after)
    return w.adds.auto_sweep()


def line_of(w, add_id, notes=True):
    rows = friend_adds_out(w.store, w.clock.now, notes=w.adds.auto_notes() if notes else None)
    return next(r for r in rows if r["id"] == add_id)


# ── the switch ────────────────────────────────────────────────────────────────

def test_off_by_default_nothing_is_marked_or_added(tmp_path):
    w = World(tmp_path)
    try:
        add_id = offer(w)
        assert w.record(add_id)["auto_add"] == {} and not w.adds.auto_on
        assert sweep(w) is None and w.manager.calls == []
        assert w.adds.status()["auto"] == {"on": False}
        assert line_of(w, add_id)["auto_add"] == {"waiting": False, "line": ""}
    finally:
        w.stop()


def test_on_without_prm_friend_add_or_on_the_edge_side_it_does_nothing(tmp_path, caplog):
    caplog.set_level(logging.WARNING)
    w = World(tmp_path, prm_friend_add="off", **ON)
    try:
        assert not w.adds.auto_on and w.adds.offer_from_buyin(buyin_event()) is None and sweep(w) is None
        assert "PRM_FRIEND_ADD_AUTO is on but does nothing here (PRM_FRIEND_ADD is off)" in caplog.text
    finally:
        w.stop()
    assert not FA.auto_switch(config(prm_friend_add="on", prm_friend_add_auto="on", wechat_backend="edge"))
    assert FA.auto_switch(config(prm_friend_add="on", prm_friend_add_auto="on"))
    assert not FA.auto_switch(config(prm_friend_add="on"))                       # (an older config object: off)


# ── one marked record, one request, the admin told ────────────────────────────

def test_a_contact_from_baiying_is_added_by_the_bot_itself_once(auto, caplog):
    caplog.set_level(logging.DEBUG)
    add_id = offer(auto)
    record = auto.record(add_id)
    assert record["state"] == "offered" and record["auto_add"] == {"at": auto.clock.now}
    assert auto.manager.calls == []                                     # (not in the offer itself: the round does it)
    assert sweep(auto) == {"added": add_id, "left": None, "waiting": 0, "why": ""}
    assert auto.manager.calls == [(WECHAT, "您好，百应上联系您的～")] and auto.manager.remarks == ["抖音-小鹿"]
    record = auto.record(add_id)
    assert record["state"] == "requested" and record["auto_add"]["tried_at"] == auto.clock.now
    [attempt] = auto.store.friend_attempts()
    assert (attempt["by"], attempt["kind"], attempt["reason"]) == ("auto", "wechat", "ok")
    assert auto.told == ["加微信 #1 已自动发好友申请：百应达人「小鹿」，微信号 ab****yz；今天已加 1/10"]
    for _ in range(3):                                                  # never a second request
        sweep(auto, 600)
    assert len(auto.manager.calls) == 1 and len(auto.told) == 1
    assert WECHAT not in caplog.text and PHONE not in caplog.text


@pytest.mark.parametrize("admin", ["", "12345678@chatroom", "wxid_creator_demo1"])
def test_no_line_when_admin_wxid_is_no_admin_s_own_chat_and_the_add_goes_on(tmp_path, admin):
    """ADMIN_WXID empty, a group's id or a registered creator's wxid (PrmService.admin_chat_ok): the bot still adds
    (the console shows it), but no line about it goes to that chat."""
    w = World(tmp_path, admin_wxid=admin, **ON)
    try:
        if admin.startswith("wxid_"):
            w.store.add_party(admin, "某位达人")
        add_id = offer(w)
        sweep(w)
        assert w.record(add_id)["state"] == "requested" and w.told == []
    finally:
        w.stop()


def test_prm_s_sender_thread_runs_the_round(auto):
    add_id = offer(auto)
    auto.later(ROUND)
    auto.prm.tick()
    assert auto.record(add_id)["state"] == "requested" and len(auto.manager.calls) == 1


def test_the_phone_is_used_when_she_left_only_a_phone(auto):
    add_id = offer(auto, contact={"phone": PHONE})
    sweep(auto)
    assert auto.manager.calls == [(PHONE, "您好，百应上联系您的～")]
    assert auto.told == [f"加微信 #{add_id} 已自动发好友申请：百应达人「小鹿」，手机 138****0000；今天已加 1/10"]


def test_a_record_without_a_number_gets_one_later_and_is_added_then(auto):
    add_id = offer(auto, contact={"unavailable": True, "why": "read-failed"})
    assert auto.record(add_id)["state"] == "needs_view" and auto.record(add_id)["auto_add"] == {}
    assert sweep(auto)["added"] is None
    same = offer(auto, source="buyin_text", message_id="7000000000000000009", contact={"wechat": WECHAT})
    assert same == add_id and auto.record(add_id)["state"] == "offered" and auto.record(add_id)["auto_add"]["at"]
    sweep(auto)
    assert auto.record(add_id)["state"] == "requested" and len(auto.manager.calls) == 1


# ── which records: never the backlog, a pasted one, one a person handled ─────

def test_the_backlog_and_pasted_records_are_never_added_by_the_bot(auto):
    backlog, _ = auto.store.add_friend_add(state="offered", source="buyin_card", conversation_id="conv0",
                                           message_id="6999999999999999999", aweme_id="dy_demo09", nickname="旧的",
                                           wechat="oldone77", masked={"wechat": "ol****77"}, greeting="您好")
    pasted = auto.paste(aweme="dy_demo03")
    for _ in range(3):
        assert sweep(auto, 600)["added"] is None
    assert auto.manager.calls == [] and auto.told == []
    assert auto.adds.auto_notes() == {}
    assert line_of(auto, backlog["id"])["reason_text"] == "" and line_of(auto, pasted)["reason_text"] == ""


def test_an_operator_s_edit_or_drop_makes_it_a_person_s_record(auto):
    edited, dropped = offer(auto), offer(auto, **SECOND)
    auto.adds.act(edited, "edit", {"contact": {"wechat": "newone99"}})
    auto.adds.act(dropped, "drop")
    assert auto.record(edited)["auto_add"] == {} and auto.record(edited)["state"] == "offered"
    for _ in range(3):
        sweep(auto, 600)
    assert auto.manager.calls == [] and auto.told == []
    assert auto.adds.confirm(edited)["state"] == "requested"          # (the button works as ever)


def test_a_look_at_the_full_number_stops_the_bot_s_add_quietly(auto):
    add_id = offer(auto)
    auto.adds.reveal(add_id)
    assert sweep(auto)["added"] is None and auto.manager.calls == [] and auto.told == []
    item = line_of(auto, add_id)
    assert item["reason_text"] == f"{FA.AUTO_LEFT_HEAD}：{FA.AUTO_REVEALED}"
    assert item["auto_add"] == {"waiting": False, "line": item["reason_text"]}


def test_she_is_sure_already_no_request_goes_out(auto):
    add_id = offer(auto)
    auto.store.update_friend_add(add_id, candidate={"wxid": "wxid_newfriend01", "level": "sure", "name": "小鹿"})
    out = sweep(auto)
    assert out["left"] == add_id and auto.manager.calls == [] and auto.told == []
    assert auto.record(add_id)["auto_add"]["left"] == FA.AUTO_SURE and auto.record(add_id)["auto_add"]["quiet"]


# ── what makes it wait (and then go), with the console saying why ────────────

def test_the_second_waits_for_the_gap_then_goes_and_waiting_is_never_told(auto):
    first, second = offer(auto), offer(auto, **SECOND)
    assert line_of(auto, first)["reason_text"] == f"{FA.AUTO_HEAD}：几秒内就加"
    assert line_of(auto, second)["reason_text"] == f"{FA.AUTO_HEAD}：前面还有 1 条在等"
    assert sweep(auto)["added"] == first                                # (the older first)
    out = sweep(auto)
    assert out == {"added": None, "left": None, "waiting": 1, "why": "gap"}
    item = line_of(auto, second)
    assert item["reason_text"].startswith(f"{FA.AUTO_HEAD}：离上一次加好友") and "再等" in item["reason_text"]
    assert item["auto_add"]["waiting"] is True and auto.adds.status()["auto"]["waiting"] == 1
    assert len(auto.told) == 1                                          # no line for "waiting for the gap"
    sweep(auto, 120)
    assert auto.record(second)["state"] == "requested"
    assert [c[0] for c in auto.manager.calls] == [WECHAT, "qwerty88"]
    assert auto.told[1] == f"加微信 #{second} 已自动发好友申请：百应达人「小青」，微信号 qw****88；今天已加 2/10"


def test_the_day_s_cap_waits_for_tomorrow(tmp_path):
    w = World(tmp_path, prm_friend_add_daily_max=1, **ON)
    try:
        first, second = offer(w), offer(w, **SECOND)
        sweep(w)
        assert sweep(w, 600)["why"] == "daily"
        assert "到了每天的上限 1" in line_of(w, second)["reason_text"] and w.record(second)["state"] == "offered"
        w.clock.now = at(10, 30, 10)
        sweep(w)
        assert w.record(second)["state"] == "requested" and len(w.manager.calls) == 2
    finally:
        w.stop()


def test_outside_its_hours_nothing_is_added_until_they_start(auto):
    auto.clock.now = at(10, 29, 22, 30)
    add_id = offer(auto)
    assert sweep(auto)["why"] == "hours" and auto.manager.calls == []
    assert line_of(auto, add_id)["reason_text"] == (
        f"{FA.AUTO_HEAD}：只在 09:00–22:00 之间自动加（PRM_FRIEND_ADD_AUTO_HOURS，这台电脑的时间），到点再加")
    auto.clock.now = at(10, 30, 8, 59)
    assert sweep(auto, 0)["why"] == "hours"
    auto.clock.now = at(10, 30, 9, 0)
    sweep(auto, 0)
    assert auto.record(add_id)["state"] == "requested" and auto.told[0].startswith(f"加微信 #{add_id} 已自动发好友申请")


def test_its_hours_follow_the_setting(tmp_path):
    w = World(tmp_path, prm_friend_add_auto_hours="20:00-02:00", **ON)
    try:
        add_id = offer(w)                                               # (10:00: outside)
        assert sweep(w)["why"] == "hours" and w.adds.status()["auto"]["hours"] == "20:00-02:00"
        w.clock.now = at(10, 30, 1, 30)                                 # (past midnight: inside)
        sweep(w, 0)
        assert w.record(add_id)["state"] == "requested"
    finally:
        w.stop()
    assert FA.auto_hours(config(prm_friend_add_auto_hours="早上")) == (540, 1320)   # (a bad one: the default)


def test_the_pause_makes_it_wait_until_the_admin_switches_the_auto_accept_on(auto):
    add_id = offer(auto)
    auto.auto.pause("测试暂停", tell=False)
    assert sweep(auto)["why"] == "paused" and auto.manager.calls == []
    assert "自动同意好友暂停着" in line_of(auto, add_id)["reason_text"]
    assert "已开启" in auto.admin.handle("自动同意好友 开")
    auto.admin.handle("自动同意好友 关")
    sweep(auto)
    assert auto.record(add_id)["state"] == "requested"


def test_the_friend_manager_not_there_yet_makes_it_wait(tmp_path):
    w = World(tmp_path, manager=False, **ON)
    try:
        add_id = offer(w)
        assert sweep(w)["why"] == "no_manager" and w.manager.calls == []
        assert "这台电脑还没有好友管理组件" in line_of(w, add_id)["reason_text"]
    finally:
        w.stop()


# ── when it does not work: a person, told once, never tried again ────────────

def test_wechat_s_risk_prompt_pauses_everything_and_the_blocked_one_is_never_tried_again(auto):
    auto.manager.answers = ["risk"]
    first, second = offer(auto), offer(auto, **SECOND)
    sweep(auto)
    assert auto.record(first)["state"] == "blocked"
    assert auto.told == [f"自动加百应达人微信（#{first}）时微信提示「操作过于频繁」：自动同意好友、控制台加好友和自动加都暂停了。"
                         "先别再加好友、同意好友，过几个小时再发「自动同意好友 开」继续。"]
    assert sweep(auto, 3600)["why"] == "paused" and len(auto.manager.calls) == 1
    auto.admin.handle("自动同意好友 开")
    auto.admin.handle("自动同意好友 关")
    sweep(auto)
    assert auto.record(second)["state"] == "requested"
    for _ in range(3):
        sweep(auto, 600)
    assert auto.record(first)["state"] == "blocked" and len(auto.manager.calls) == 2


@pytest.mark.parametrize("reason, state, said", [
    ("not_found", "not_found", "自动加没加上（百应达人「小鹿」，微信号 ab****yz）：微信里搜不到这个号：号可能不对，或者她关了"
                               "「可以通过微信号 / 手机号搜到我」。要人处理：控制台「待审批 › 加微信」（不会自动再试）"),
    ("already_friend", "known", "自动加没加上（百应达人「小鹿」，微信号 ab****yz）：她已经是微信好友，不用加。"
                                "要人处理：控制台「待审批 › 加微信」（不会自动再试）"),
    ("no_window", "failed", "自动加没加上（百应达人「小鹿」，微信号 ab****yz）：没找到微信窗口，或者切不到前台，什么也没做。"
                            "要人处理：控制台「待审批 › 加微信」（不会自动再试）"),
    ("not_sent", "unsure", "自动加了，但不确定申请发出去没有（百应达人「小鹿」，微信号 ab****yz）：申请窗口还开着，申请可能没发出去。"
                           "先到微信里看一眼，再在控制台「待审批 › 加微信」点「发出去了」或「没发出去」（不会自动再试）"),
])
def test_an_add_that_did_not_work_is_told_once_and_left_for_a_person(auto, reason, state, said):
    auto.manager.answers = [reason]
    add_id = offer(auto)
    sweep(auto)
    assert auto.record(add_id)["state"] == state
    assert auto.told == [f"加微信 #{add_id} {said}"]
    for _ in range(3):
        sweep(auto, 600)
    assert len(auto.manager.calls) == 1 and len(auto.told) == 1


def test_a_thread_that_cannot_start_is_told(auto):
    def broken(fn):
        raise RuntimeError("no thread")
    auto.adds.spawn = broken
    add_id = offer(auto)
    sweep(auto)
    assert auto.record(add_id)["state"] == "failed" and auto.manager.calls == []
    assert auto.told == [f"加微信 #{add_id} 自动加没加上（百应达人「小鹿」，微信号 ab****yz）：机器人没能开始加（详见日志），"
                         "什么也没做。要人处理：控制台「待审批 › 加微信」（不会自动再试）"]


# ── a person's click wins ──────────────────────────────────────────────────────

def test_a_click_on_a_waiting_record_adds_it_now_and_the_bot_never_adds_it_again(auto):
    first, second = offer(auto), offer(auto, **SECOND)
    auto.adds.confirm(second)                                           # (an operator was quicker)
    assert [a["by"] for a in auto.store.friend_attempts()] == ["console"]
    assert sweep(auto)["why"] == "gap"                                  # (the click counts for the gap too)
    sweep(auto, 120)
    assert auto.record(first)["state"] == "requested"
    for _ in range(3):
        sweep(auto, 600)
    assert [c[0] for c in auto.manager.calls] == ["qwerty88", WECHAT]
    assert len(auto.told) == 1 and auto.told[0].startswith(f"加微信 #{first} ")   # (no line for the click)


def test_a_click_while_the_bot_s_own_add_runs_is_refused(tmp_path):
    w = World(tmp_path, run_now=False, **ON)
    try:
        add_id = offer(w)
        sweep(w)
        assert w.record(add_id)["state"] == "adding" and len(w.queued) == 1
        with pytest.raises(FA.FriendAddError, match="已经在加了"):
            w.adds.confirm(add_id)
        w.queued.pop()()
        assert w.record(add_id)["state"] == "requested" and len(w.manager.calls) == 1
    finally:
        w.stop()


# ── a restart, the switch going off ───────────────────────────────────────────

def restarted(w, **settings):
    adds = FriendAdds(w.store, config(**{"prm_friend_add": "on", **settings}), clock=w.clock)
    adds.spawn = lambda fn: fn()
    adds.clear_clipboard = lambda text: True
    moved = adds.start()
    told = []
    adds.attach(w.admin, w.auto, notify=told.append)
    return adds, told, moved


def test_a_restart_re_adds_nothing_and_still_adds_what_waited(tmp_path):
    w = World(tmp_path, run_now=False, **ON)
    try:
        cut, waiting = offer(w), offer(w, **SECOND)
        sweep(w)                                                        # (#1's add is in the middle: the bot stops)
        assert w.record(cut)["state"] == "adding"
        adds, told, moved = restarted(w, **ON)
        assert moved == 1 and w.record(cut)["state"] == "unsure" and w.record(cut)["auto_add"]["owed"] == "restart"
        w.later(200)
        assert adds.auto_sweep()["added"] == waiting                    # (the one that waited: added once)
        assert told[0] == (f"加微信 #{cut} 自动加的时候机器人停了，不确定申请发出去没有（百应达人「小鹿」，微信号 ab****yz）。"
                           "先到微信里看一眼，再在控制台「待审批 › 加微信」点「发出去了」或「没发出去」")
        assert told[1].startswith(f"加微信 #{waiting} 已自动发好友申请")
        for _ in range(3):
            w.later(600)
            adds.auto_sweep()
        assert [c[0] for c in w.manager.calls] == ["qwerty88"] and len(told) == 2   # (#1 never again)
        assert "owed" not in w.record(cut)["auto_add"]
    finally:
        w.stop()


def test_the_switch_off_at_a_restart_makes_the_waiting_ones_ordinary_and_on_again_does_not_bring_them_back(auto):
    add_id = offer(auto)
    auto.adds.auto_sweep = lambda *a, **k: None                         # (stopped before its round)
    updated = auto.record(add_id)["updated_at"]
    adds, told, _ = restarted(auto)                                     # PRM_FRIEND_ADD_AUTO off now
    assert auto.record(add_id)["auto_add"] == {} and auto.record(add_id)["updated_at"] == updated
    assert adds.auto_sweep() is None and adds.auto_notes() == {}
    assert line_of(auto, add_id, notes=False)["reason_text"] == ""
    again, told, _ = restarted(auto, **ON)                              # on again: it is backlog now
    auto.later(600)
    assert again.auto_sweep()["added"] is None and auto.manager.calls == [] and told == []


def test_the_stopped_console_says_the_bot_adds_it_when_it_runs(auto):
    add_id = offer(auto)
    item = line_of(auto, add_id, notes=False)
    assert item["reason_text"] == FA.AUTO_STOPPED and item["auto_add"] == {"waiting": True, "line": FA.AUTO_STOPPED}


# ── the console, and never a full number ──────────────────────────────────────

def test_the_console_s_snapshot_shows_the_wait_and_never_a_full_number(auto, caplog):
    caplog.set_level(logging.DEBUG)
    offer(auto)
    second = offer(auto, **SECOND)
    sweep(auto)
    sweep(auto)
    d = auto.prm.snapshot()
    item = next(r for r in d["friend_adds"] if r["id"] == second)
    assert item["state"] == "offered" and item["reason_text"].startswith(f"{FA.AUTO_HEAD}：离上一次加好友")
    assert d["friend_add_status"]["auto"]["on"] is True and d["friend_add_status"]["auto"]["waiting"] == 1
    said = json.dumps(d, ensure_ascii=False) + "\n".join(auto.told) + caplog.text
    for number in (WECHAT, PHONE, "qwerty88", "13900000000"):
        assert number not in said
