"""P7.1 / P7.3 and the quiet hours' hard block at the door: the three-level automation (``autonomy.py``).

* the judgement (``evaluate_bundle``): L0 a routine reply, L1 a standard order / platform action with its reply, L2 everything
  that needs the operator; ``manual`` / ``semi`` / ``full``;
* ``notify_operator``'s ``level``: only ``need_decision`` keeps code from carrying a bundle out, and the count lives in the
  run's own ``RunContext``;
* the operator's switch lines, written into ``watch.json`` by code;
* the quiet hours: nothing is typed into a creator's chat by code at night: it waits for the morning (plus 60–300 s), and a
  reply by hand takes the waiting one back;
* the receipts: ``realtime`` one line a closure, ``compact`` a silent ledger summed up later.

The door is the one of tests/test_agent_watch.py with a fake ``order`` and ``platform`` kind (what the ERP and the platforms'
command lines do is not this stage's).  Wall times are made with ``time.mktime``.  All names, codes and words are invented."""

import dataclasses
import hashlib
import json
import re
import time
import types
from pathlib import Path

import pytest

from agent_wechat_support import GROUP, HER, PNG
from test_agent_loop import rep
from test_agent_ships import ACCOUNT, Script, printed
from test_agent_watch import C, Door, M
from test_agent_watch_ships import NO1, out, waiting

from src.agent import autonomy as A
from src.agent import autosend
from src.agent import proposals as P
from src.agent import scheduler as S
from src.agent import selfcheck, critic, trust
from src.agent import settings as agent_settings
from src.agent import ships as ships_mod
from src.agent import watch
from src.agent import watchstate
from src.agent.autosend import NOT_HERS, OTHER_CHAT
from src.agent.base import WRITE, Tool, ToolResult
from src.agent.kinds import Kind, Outcome, Preview

ROOT = Path(__file__).resolve().parent.parent
PLAYBOOK = ROOT / "src" / "agent" / "playbook"
OK_TEXT = "好的老师，收到"
MATCHED = "对图单：全部 2 顶对得上"


def local(day, hour, minute=0, second=0):
    return time.mktime((2027, 1, day, hour, minute, second, 0, 0, -1))


DAY, NIGHT, MORNING = local(16, 10), local(16, 23, 30), local(17, 8)


# ── what the judgement is given ──

def env(tmp_path, **autonomy):
    """A settings object as small as the judgement needs: a work folder, a home, ``agent.autonomy``."""
    work, home = tmp_path / "work", tmp_path / "home"
    work.mkdir(exist_ok=True)
    home.mkdir(exist_ok=True)
    return types.SimpleNamespace(workspace=work, agent_home=home, config={"agent": {"autonomy": autonomy}})


def full(**own):
    return {"auto": {"private": False, "group": False, "ack": False}, "autonomy": {"mode": "full", **own}}


def send(text=OK_TEXT, kind="private", auto_ok=True, files=(), lines=(), **more):
    return {"kind": "send", "state": "proposed", "n": 1, "lines": list(lines),
            "payload": {"ref": HER, "name": "小美测试", "chat_kind": kind, "messages": [text], "files": list(files), "auto_ok": auto_ok, **more}}


def order(settings, hats=2, command="create", action="jst.sample_order", loan=False, logistics=None, lines=(MATCHED,), qty=None, name="spec"):
    spec = {"hats": [{"code": f"A7TEST{i:04d}", **({"qty": qty} if qty else {})} for i in range(hats)], "receiver": {"province": "测试省"}}
    if logistics:
        spec["logistics"] = logistics
    folder = Path(settings.workspace) / "orders"
    folder.mkdir(exist_ok=True)
    (folder / f"{name}.json").write_text(json.dumps(spec, ensure_ascii=False), encoding="utf-8")
    return {"kind": "order", "state": "proposed", "n": 1, "lines": list(lines),
            "payload": {"spec": f"orders/{name}.json", "command": command, "loan": loan, "action": action, "creator": "测试达人", "fingerprint": name}}


def platform(rate=20, action="dy.designated_commission", lines=("佣金 20%",), **more):
    return {"kind": "platform", "state": "proposed", "n": 1, "lines": list(lines),
            "payload": {"action": {"action": action, "item_id": "ITEM-TEST-1", "creator_platform_id": "test_creator_01",
                                   "commission_rate": rate, **more}}}


def verdict(settings, items, state=None, **more):
    return tuple(A.evaluate_bundle(settings, state if state is not None else full(), items, trusted=trust.UNITS, **more))


# ── agent.autonomy ──

def test_the_defaults_are_semi_with_the_night_quiet_and_every_part_can_be_configured(tmp_path):
    cfg = agent_settings.autonomy_of(object())
    assert cfg["mode"] == "semi" and cfg["auto_kinds"] == ["send", "order", "platform"] and cfg["allow_outbox_clean_handcards"] is True
    assert cfg["allow_auto_sample_order"] == {"enabled": True, "max_items_per_order": 5, "allow_repeat_within_7d": False,
                                              "require_all_matched": True, "allow_loan": False, "allowed_express": ["ZTO"]}
    assert cfg["allow_auto_return_order"] is True and cfg["allow_auto_platform"]["max_commission_rate"] == 25
    assert cfg["max_bundle_items"] == 6 and cfg["receipt_mode"] == "compact" and cfg["digest_minutes"] == 120
    assert cfg["quiet_hours"] == {"enabled": True, "start": "23:00", "end": "08:00", "jitter_sec": [60, 300],
                                  "apply_to": ["auto_send", "auto_ack", "ships"]}
    assert agent_settings.AUTONOMY_MODES == ("manual", "semi", "full") and agent_settings.RECEIPT_MODES == ("realtime", "compact")

    s = env(tmp_path, mode="full", max_bundle_items=3, quiet_hours={"start": "22:30"}, allow_auto_platform={"max_commission_rate": 20},
            allow_auto_sample_order={"max_items_per_order": 8, "allowed_express": ["ZTO", "SF"]}, receipt_mode="realtime")
    cfg = agent_settings.autonomy_of(s)
    assert cfg["mode"] == "full" and cfg["max_bundle_items"] == 3 and cfg["receipt_mode"] == "realtime"
    assert cfg["quiet_hours"]["start"] == "22:30" and cfg["quiet_hours"]["end"] == "08:00"              # (one level into the nested objects)
    assert cfg["allow_auto_platform"]["max_commission_rate"] == 20 and cfg["allow_auto_platform"]["enabled"] is True
    assert cfg["allow_auto_sample_order"]["max_items_per_order"] == 8 and cfg["allow_auto_sample_order"]["require_all_matched"] is True
    cfg["quiet_hours"]["start"] = "00:00"
    assert agent_settings.AUTONOMY_DEFAULTS["quiet_hours"]["start"] == "23:00"                          # (a copy: the defaults are nobody's to change)


@pytest.mark.parametrize("section, word", [
    ("full", "要是一个对象"), ({"mood": 1}, "不认识的项：mood"), ({"mode": "auto"}, "mode 只能是"), ({"receipt_mode": "loud"}, "receipt_mode 只能是"),
    ({"auto_kinds": "send"}, "auto_kinds 要是一个字符串的列表"), ({"block_patterns": [1]}, "block_patterns"), ({"hold_words": {}}, "hold_words"),
    ({"allow_outbox_clean_handcards": 1}, "要是 true 或 false"), ({"allow_auto_return_order": "yes"}, "要是 true 或 false"),
    ({"max_bundle_items": 0}, "max_bundle_items"), ({"max_bundle_items": 13}, "max_bundle_items"), ({"digest_minutes": 1}, "digest_minutes"),
    ({"schedule_late_minutes": True}, "schedule_late_minutes"), ({"allow_auto_sample_order": []}, "要是一个对象"),
    ({"allow_auto_sample_order": {"hats": 1}}, "不认识的项：hats"), ({"allow_auto_sample_order": {"enabled": "on"}}, "enabled 要是 true 或 false"),
    ({"allow_auto_sample_order": {"max_items_per_order": 0}}, "max_items_per_order"),
    ({"allow_auto_sample_order": {"allowed_express": "ZTO"}}, "allowed_express"), ({"allow_auto_platform": {"actions": [1]}}, "actions"),
    ({"allow_auto_platform": {"max_commission_rate": 101}}, "0 到 100"), ({"allow_auto_platform": {"max_commission_rate": "25"}}, "0 到 100"),
    ({"allow_auto_platform": {"max_commission_rate": True}}, "0 到 100"), ({"quiet_hours": {"start": "25:00"}}, "HH:MM"),
    ({"quiet_hours": {"end": "8点"}}, "HH:MM"), ({"quiet_hours": {"start": "08:00"}}, "不能一样"), ({"quiet_hours": {"jitter_sec": [300, 60]}}, "jitter_sec"),
    ({"quiet_hours": {"jitter_sec": [60]}}, "jitter_sec"), ({"quiet_hours": {"jitter_sec": [0, 3601]}}, "jitter_sec"),
    ({"quiet_hours": {"apply_to": ["auto_send", "everything"]}}, "apply_to"), ({"quiet_hours": {"enabled": 0}}, "enabled 要是 true 或 false"),
    ({"quiet_hours": {"until": "09:00"}}, "不认识的项：until"),
])
def test_a_section_that_is_written_wrong_is_refused_with_what_to_change(section, word):
    with pytest.raises(agent_settings.SettingsError) as e:
        agent_settings.check_autonomy(section)
    assert "config.json 的 agent.autonomy" in str(e.value) and word in str(e.value)
    broken = types.SimpleNamespace(config={"agent": {"autonomy": section}})
    assert agent_settings.autonomy_of(broken) == agent_settings.autonomy_of(object())      # (changed after the load: the safe defaults)


def test_a_good_section_passes_and_config_json_is_checked_when_it_is_loaded(tmp_path, monkeypatch):
    agent_settings.check_autonomy({})
    agent_settings.check_autonomy({"mode": "manual", "quiet_hours": {"enabled": False, "jitter_sec": [0, 0], "apply_to": []},
                                   "allow_auto_platform": {"enabled": False, "actions": [], "max_commission_rate": 0},
                                   "max_bundle_items": 12, "digest_minutes": 1440, "block_patterns": [], "hold_words": ["要再看"]})
    door = Door(tmp_path, monkeypatch, begin=False)
    try:
        config = Path(door.settings.config_file)
        written = json.loads(config.read_text(encoding="utf-8"))
        config.write_text(json.dumps({**written, "agent": {"autonomy": {"mode": "full", "quiet_hours": {"start": "22:00"}}}}), encoding="utf-8")
        loaded = agent_settings.load(str(config))
        assert agent_settings.autonomy_of(loaded)["mode"] == "full" and agent_settings.autonomy_of(loaded)["quiet_hours"]["start"] == "22:00"
        config.write_text(json.dumps({**written, "agent": {"autonomy": {"mode": "always"}}}), encoding="utf-8")
        with pytest.raises(agent_settings.SettingsError) as e:
            agent_settings.load(str(config))
        assert "agent.autonomy" in str(e.value)
    finally:
        door.stop()


# ── the operator's switch lines ──

def test_the_switch_lines_are_whole_lines_and_nothing_else_is_one():
    parse = A.parse_autonomy_cmd
    assert parse("托管模式 全自动") == parse("托管模式全自动。") == parse("开启全自动") == ("mode", "full")
    assert parse("托管模式 半自动") == parse("托管半自动") == ("mode", "semi")
    assert parse("托管模式 关") == parse("托管模式 关闭") == parse("关闭托管") == ("mode", "manual")
    assert parse("托管状态") == ("status", None)
    assert parse("开启静默") == parse("开静默！") == ("quiet", True) and parse("关闭静默") == parse("关静默") == ("quiet", False)
    assert parse("静默状态") == parse("静默") == ("quiet_status", None)
    assert parse("静默 23:00-08:00") == ("quiet_window", ("23:00", "08:00")) and parse("静默 22：30－07：15") == ("quiet_window", ("22:30", "07:15"))
    assert parse("静默时段 22点到7点") == ("quiet_window", ("22:00", "07:00")) and parse("静默 0:30~6:00") == ("quiet_window", ("00:30", "06:00"))
    assert parse("看定时") == parse("定时列表") == ("sched_list", None)
    assert parse("取消定时 12") == parse("取消定时#12") == parse("取消定时 １２") == ("sched_cancel", 12)
    assert parse("回执实时") == ("receipt", "realtime") and parse("回执精简") == ("receipt", "compact") and parse("自动汇总") == ("digest", None)
    for not_one in ("帮我把托管模式改成全自动好吗", "托管模式 全自动\n谢谢", "静默 08:00-08:00", "静默 25:00-08:00", "取消定时", "取消定时 0",
                    "取消定时 abc", "托管模式 超级自动", "今晚静默一下", "", None, 5, "看定时 " + "啊" * 30):
        assert parse(not_one) is None, not_one
    assert autosend.parse_switch_cmd("自动状态") == ("status", None)           # (the old line is still the old parser's)
    line = lambda text: {"text": text, "quote": None}             # noqa: E731  (code's lines never reach the model as his word)
    assert watch._is_approval_line(line("托管模式 全自动")) and watch._is_approval_line(line("取消定时 3"))
    assert not watch._is_approval_line(line("托管是什么"))


def test_a_switch_line_writes_only_its_own_part_of_the_state():
    state = {"auto": {"private": True, "group": False, "ack": False}}
    assert A.apply_cmd(state, ("mode", "full")) and state["autonomy"] == {"mode": "full"} and state["auto"]["private"] is True
    assert A.apply_cmd(state, ("quiet", False)) and state["autonomy"]["quiet_enabled"] is False
    assert A.apply_cmd(state, ("quiet_window", ("22:00", "07:00")))
    assert state["autonomy"] == {"mode": "full", "quiet_enabled": True, "quiet_start": "22:00", "quiet_end": "07:00"}
    assert A.apply_cmd(state, ("receipt", "realtime")) and state["autonomy"]["receipt"] == "realtime"
    assert not A.apply_cmd(state, ("mode", "turbo")) and not A.apply_cmd(state, ("status", None)) and not A.apply_cmd(state, ("sched_cancel", 1))
    eff = A.effective(object(), state)
    assert eff["mode"] == "full" and eff["quiet_hours"]["start"] == "22:00" and eff["quiet_hours"]["end"] == "07:00" and eff["receipt_mode"] == "realtime"
    assert A.in_quiet(object(), state, local(16, 22, 30), "auto_send") and not A.in_quiet(object(), state, local(17, 7, 30), "auto_ack")


def test_the_receipts_nobody_chose_are_compact_in_full_and_realtime_otherwise(tmp_path):
    assert A.effective(object(), {})["receipt_mode"] == "realtime" and A.effective(object(), {})["mode"] == "semi"
    assert A.effective(object(), full())["receipt_mode"] == "compact"
    assert A.effective(object(), full(receipt="realtime"))["receipt_mode"] == "realtime"
    assert A.effective(env(tmp_path, receipt_mode="realtime"), full())["receipt_mode"] == "realtime"    # (config.json chose)
    assert A.effective(env(tmp_path, receipt_mode="compact"), {})["receipt_mode"] == "compact"
    assert A.effective(env(tmp_path, mode="full"), {})["mode"] == "full" and A.effective(env(tmp_path, mode="full"), {"autonomy": {"mode": "manual"}})["mode"] == "manual"


def test_the_saved_switches_survive_a_bad_part_of_watch_json():
    fresh = watchstate.clean_autonomy(None)
    assert fresh == {"mode": "", "quiet_enabled": None, "quiet_start": "", "quiet_end": "", "receipt": "", "ledger": [], "digest_at": 0.0,
                     "stats": {"day": "", "done": 0, "cards": 0}}
    kept = watchstate.clean_autonomy({"mode": "full", "quiet_enabled": False, "quiet_start": "22:00", "quiet_end": "07:00", "receipt": "compact",
                                      "ledger": [{"at": 5, "text": "甲"}, {"at": "x", "text": "乙"}, "丙"], "digest_at": 7,
                                      "stats": {"day": "2027-01-16", "done": 3, "cards": 1}, "extra": 1})
    assert kept["mode"] == "full" and kept["quiet_enabled"] is False and (kept["quiet_start"], kept["quiet_end"]) == ("22:00", "07:00")
    assert kept["ledger"] == [{"at": 5.0, "text": "甲"}] and kept["digest_at"] == 7.0 and kept["stats"] == {"day": "2027-01-16", "done": 3, "cards": 1}
    assert "extra" not in kept
    for bad in ("full", [1], {"mode": "turbo", "quiet_enabled": "no", "quiet_start": 2300, "receipt": 1, "ledger": "x", "digest_at": "y", "stats": []}):
        assert watchstate.clean_autonomy(bad) == fresh                # (one bad part is dropped alone: never a ValueError)
    state = watchstate.checked_state({"cursor": None, "autonomy": {"mode": "full"}})
    assert state["autonomy"]["mode"] == "full" and watchstate.checked_state({"cursor": None})["autonomy"] == fresh


# ── L0: replies ──

def test_full_sends_a_routine_reply_and_keeps_every_other_one_for_the_operator(tmp_path):
    s = env(tmp_path)
    assert verdict(s, [send()]) == ("L0", True, "ok") and verdict(s, [send(kind="group")]) == ("L0", True, "ok")
    assert verdict(s, [send(), send("老师，货盘发您啦", files=[{"path": "assets/货盘/测试货盘.png", "sha256": "ab"}])]) == ("L0", True, "ok")
    assert verdict(s, [send(auto_ok=False)]) == ("L2", False, "model_not_auto_ok")
    assert verdict(s, [send(lines=[OTHER_CHAT])]) == ("L2", False, "chat_warning") and verdict(s, [send(lines=[NOT_HERS])])[2] == "chat_warning"
    assert verdict(s, [send(files=[{"path": "outbox/报价.xlsx", "sha256": "ab"}])]) == ("L2", False, "non_asset_file")
    assert verdict(s, [send("老师，这款可以给您保价")])[2] == "blocked:保价" and verdict(s, [send("佣金给到 30% 哦")])[1] is False
    for word in ("改价", "低价", "降价", "破价"):                                         # (``agent.autonomy.block_patterns``)
        assert verdict(s, [send(f"老师，这款可以{word}")]) == ("L2", False, f"blocked:{word}")
    assert verdict(s, [send(deliver_at=NIGHT)]) == ("L2", False, "scheduled")
    assert verdict(s, [{**send(), "state": "stale"}]) == ("L2", False, "not_proposed") and verdict(s, []) == ("L2", False, "empty")
    assert verdict(s, [send()] * 7) == ("L2", False, "too_many_items") and verdict(s, [send()] * 6)[1] is True
    assert verdict(env(tmp_path, max_bundle_items=1), [send(), send()])[2] == "too_many_items"
    assert verdict(s, [{"kind": "doc", "state": "proposed", "payload": {}}]) == ("L2", False, "kind:doc")
    assert verdict(env(tmp_path, auto_kinds=["order"]), [send()]) == ("L2", False, "kind:send")
    assert verdict(s, [send(kind="group")], first_look=True) == ("L2", False, "first_look")           # (a group nobody looked at before)
    assert verdict(s, [send()], first_look=True) == ("L0", True, "ok")
    assert verdict(s, [send(kind="group")], by="ships") == ("L0", True, "ok")
    s.config["agent"]["auto_send"] = {"allow_ships_auto": False}
    assert verdict(s, [send(kind="group")], by="ships") == ("L2", False, "ships_off")


def test_a_handcard_goes_by_itself_only_when_the_renderer_found_nothing_wrong_and_the_picture_is_unchanged(tmp_path):
    s = env(tmp_path)
    folder = Path(s.workspace) / "outbox" / "手卡-20270116-1"
    folder.mkdir(parents=True)
    one, two = folder / "01-测试贝雷帽.png", folder / "02-测试渔夫帽.png"
    one.write_bytes(PNG + b"1")
    two.write_bytes(PNG + b"2")
    sha = {p.name: hashlib.sha256(p.read_bytes()).hexdigest() for p in (one, two)}
    files = [{"path": f"outbox/手卡-20270116-1/{p.name}", "sha256": sha[p.name]} for p in (one, two)]
    assert verdict(s, [send("老师，手卡整理好啦", files=files)]) == ("L2", False, "non_asset_file")       # (nobody vouched for them yet)

    assert selfcheck.record_handcards(s, folder, [one, two], clean=True)
    assert not verdict(s, [send(files=files)])[1]  # P16 requires both the renderer and visual critic
    assert critic.save(s, {"v": 1, "kind": "handcard", "issues": [], "renderer": "png", "standard_terms": True}, list(sha.values()))
    assert not list(folder.glob("*.json")) and (Path(s.agent_home) / "selfcheck" / "手卡-20270116-1.json").exists()   # (never in ``outbox/``)
    assert verdict(s, [send("老师，手卡整理好啦", files=files)]) == ("L0", True, "ok")
    assert verdict(env(tmp_path, allow_outbox_clean_handcards=False), [send(files=files)]) == ("L2", False, "non_asset_file")
    changed = [{**files[0], "sha256": "0" * 64}, files[1]]                                             # (the picture is not the one that was checked)
    assert verdict(s, [send(files=changed)]) == ("L2", False, "non_asset_file")
    for path in ("outbox/手卡-20270116-1/readme.txt", "outbox/别的/01-测试贝雷帽.png", "outbox/手卡-20270116-1/sub/01.png", "手卡-20270116-1/01-测试贝雷帽.png"):
        assert not selfcheck.clean_handcard(s, path, sha[one.name])
    assert not selfcheck.clean_handcard(s, files[0]["path"], None) and not selfcheck.clean_handcard(object(), files[0]["path"], sha[one.name])

    assert selfcheck.record_handcards(s, folder, [one, two], clean=False)                              # (a red 「待定」 or a cut line)
    assert verdict(s, [send("老师，手卡整理好啦", files=files)]) == ("L2", False, "non_asset_file")
    assert not selfcheck.record_handcards(object(), folder, [one], clean=True)                         # (it cannot be written: simply not vouched for)


# ── L1: a standard order, a platform action ──

def test_a_standard_sample_order_with_its_reply_is_done_in_order(tmp_path):
    s = env(tmp_path)
    assert verdict(s, [order(s), send()]) == ("L1", True, "ok") and verdict(s, [order(s)]) == ("L1", True, "ok")
    assert verdict(s, [order(s, hats=5, lines=["对图单：全部 5 顶对得上"])]) == ("L1", True, "ok") and verdict(s, [order(s, logistics="zto")]) == ("L1", True, "ok")
    assert verdict(s, [order(s, action="jst.return_order", lines=["退样单：1 件"])]) == ("L1", True, "ok")
    assert verdict(s, [order(s, lines=["帽子 2 顶"])], by="sites") == ("L2", False, "sheet_unmatched")  # P16 requires a matched sheet


def test_an_order_with_allow_repeat_always_waits_for_his_word_even_in_full_mode(tmp_path):
    s = env(tmp_path, allow_auto_sample_order={"allow_repeat_within_7d": True})
    flagged = order(s)
    flagged["payload"]["allow_repeat"] = True
    assert verdict(s, [flagged, send()]) == ("L2", False, "allow_repeat")
    in_spec = order(s, name="spec2")                                     # (the spec file alone says it: the same)
    path = Path(s.workspace) / "orders" / "spec2.json"
    path.write_text(json.dumps({**json.loads(path.read_text(encoding="utf-8")), "allow_repeat": True}), encoding="utf-8")
    assert verdict(s, [in_spec]) == ("L2", False, "allow_repeat")
    assert A.why_text("allow_repeat") == "包含她曾寄过的商品（已启用 allowRepeat）"
    assert verdict(s, [order(s, name="spec3")]) == ("L1", True, "ok")


def test_an_order_that_is_not_standard_waits_for_the_operator(tmp_path):
    s = env(tmp_path)
    assert verdict(s, [order(s, command="create-again"), send()]) == ("L2", False, "repeat_7d")
    assert verdict(s, [order(s, loan=True)]) == ("L2", False, "loan") and verdict(s, [order(s, action="jst.loan_order")]) == ("L2", False, "loan")
    assert verdict(s, [order(s, hats=6)]) == ("L2", False, "too_many_hats") and verdict(s, [order(s, hats=2, qty=3)]) == ("L2", False, "too_many_hats")
    assert verdict(s, [order(s, hats=0)]) == ("L2", False, "too_many_hats")
    # P8.6: SF is a courier ``agent.sample_logistics`` chooses by itself (抖音 creators) and so standard; one nobody configured is not,
    # and neither is SF once config.json wrote its own narrower ``allowed_express``
    assert verdict(s, [order(s, logistics="YTO")]) == ("L2", False, "express")
    assert verdict(env(tmp_path, allow_auto_sample_order={"allowed_express": ["ZTO"]}), [order(s, logistics="SF")]) == ("L2", False, "express")
    assert verdict(s, [order(s, lines=["对图单：1 顶对得上，1 顶需确认"])]) == ("L2", False, "sheet_unmatched")
    assert verdict(s, [order(s, lines=["帽子 2 顶"])]) == ("L2", False, "sheet_unmatched")              # (no sheet at all is not "all matched")
    assert verdict(s, [order(s, lines=[MATCHED, "A7TEST0001：整款图，颜色要再看"])]) == ("L2", False, "hold:要再看")
    assert verdict(s, [order(s, lines=[MATCHED, "收件和上一张单不一致"])]) == ("L2", False, "hold:不一致")
    assert verdict(s, [order(s, action="jst.something")]) == ("L2", False, "order_kind")
    assert verdict(s, [order(s)], first_look=True) == ("L2", False, "first_look")
    missing = order(s)
    missing["payload"]["spec"] = "orders/nowhere.json"
    assert verdict(s, [missing]) == ("L2", False, "spec_unreadable")
    (Path(s.workspace) / "orders" / "bad.json").write_text("not json", encoding="utf-8")
    missing["payload"]["spec"] = "orders/bad.json"
    assert verdict(s, [missing]) == ("L2", False, "spec_unreadable")
    assert verdict(s, [order(s, action="jst.return_order", loan=True)]) == ("L2", False, "return_off")

    assert verdict(env(tmp_path, allow_auto_sample_order={"enabled": False}), [order(s)]) == ("L2", False, "sample_off")
    assert verdict(env(tmp_path, allow_auto_return_order=False), [order(s, action="jst.return_order")]) == ("L2", False, "return_off")
    assert verdict(env(tmp_path, auto_kinds=["send"]), [order(s), send()]) == ("L2", False, "kind:order")
    wide = env(tmp_path, allow_auto_sample_order={"allow_repeat_within_7d": True, "allow_loan": True, "max_items_per_order": 10,
                                                  "allowed_express": ["ZTO", "SF"], "require_all_matched": False})
    assert verdict(wide, [order(s, command="create-again", hats=8, logistics="SF", lines=["帽子 8 顶"])]) == ("L2", False, "repeat_7d")
    assert verdict(wide, [order(s, loan=True)]) == ("L2", False, "loan")


def test_a_platform_action_within_the_limit_is_done_and_one_over_it_waits(tmp_path):
    s = env(tmp_path)
    assert verdict(s, [platform(20), send("老师，收到啦")]) == ("L1", True, "ok") and verdict(s, [platform(25)]) == ("L1", True, "ok")
    assert verdict(s, [platform(None, action="dy.channel_goods", title_prefix="【测试专属】")]) == ("L1", True, "ok")
    assert verdict(s, [platform(25, action="xhs.direct_plan", items_from="samples")]) == ("L1", True, "ok")
    assert verdict(s, [platform(26)]) == ("L2", False, "commission_over") and verdict(s, [platform(25.5)]) == ("L2", False, "commission_over")
    assert verdict(s, [platform("25")]) == ("L1", True, "ok") and verdict(s, [platform(True)]) == ("L2", False, "commission_unknown")
    assert verdict(s, [platform(float("nan"))]) == ("L2", False, "commission_unknown")
    assert verdict(s, [platform(20, action="wx.exclusive_price")]) == ("L2", False, "action:wx.exclusive_price")
    assert verdict(s, [platform(None, action="dy.channel_goods", price=199)]) == ("L2", False, "custom_terms")
    assert verdict(s, [platform(25, action="xhs.direct_plan", coupon_discount=8.5)]) == ("L2", False, "custom_terms")
    assert verdict(s, [platform(20, lines=["佣金 20%", "注意：和上一次的冲突"])]) == ("L2", False, "hold:冲突")
    assert verdict(s, [platform(20)], first_look=True) == ("L2", False, "first_look")
    bad = platform(20)
    bad["payload"]["action"] = "dy.designated_commission"
    assert verdict(s, [bad])[1] is False
    assert verdict(env(tmp_path, allow_auto_platform={"enabled": False}), [platform(20)]) == ("L2", False, "platform_off")
    assert verdict(env(tmp_path, allow_auto_platform={"max_commission_rate": 20}), [platform(21)]) == ("L2", False, "commission_over")
    assert verdict(env(tmp_path, allow_auto_platform={"actions": ["wx.exclusive_price"]}), [platform(None, action="wx.exclusive_price")]) == ("L2", False, "nonstandard")
    into = {**platform(None, action="dy.channel_goods", title_prefix="【测试专属】"),          # (2026-12-16) + the boss's 大促
            "run": {"steps": ["create", "bind"], "campaign": {"id": "7000000000000000001", "discount": 15}}}
    assert verdict(s, [into]) == ("L2", False, "campaign") and A.why_text("campaign") != "不在自动范围里"
    assert verdict(s, [{**into, "run": {"steps": ["create", "bind"]}}]) == ("L1", True, "ok")


# ── L2 by the notice, and the three modes ──

def test_only_a_notice_that_needs_a_decision_holds_the_bundle_back(tmp_path):
    s = env(tmp_path)
    assert verdict(s, [order(s), send()], decisions=0) == ("L1", True, "ok")
    assert verdict(s, [order(s), send()], decisions=1) == ("L2", False, "need_decision") and verdict(s, [send()], decisions=2)[2] == "need_decision"


def test_manual_does_nothing_by_itself_and_semi_is_the_door_of_before(tmp_path):
    s = env(tmp_path)
    off = {"auto": {"private": True, "group": True, "ack": True}, "autonomy": {"mode": "manual"}}
    assert verdict(s, [send()], off) == ("L2", False, "manual") and verdict(s, [order(s)], off) == ("L2", False, "manual")
    semi = {"auto": {"private": True, "group": False, "ack": False}, "autonomy": {"mode": "semi"}}
    for items, more in (([send()], {}), ([send(kind="group")], {}), ([send(), send()], {}), ([order(s)], {}), ([send(auto_ok=False)], {}),
                        ([send()], {"decisions": 1}), ([send("老师，包邮哦")], {}), ([send(kind="group")], {"by": "ships"}),
                        ([send()], {"by": "sites"}), ([send(deliver_at=NIGHT)], {})):
        ok, why = autosend.can_auto_send(s, semi["auto"], items, first_look=more.get("first_look", False),
                                         has_notices=more.get("decisions", 0) > 0, by=more.get("by", "look"))
        got = A.evaluate_bundle(s, semi, items, trusted=trust.UNITS, **more)
        assert (got.auto, got.reason) == (ok, why), (items, more)     # (word for word what ``can_auto_send`` says)
    assert verdict(s, [send()], semi) == ("L0", True, "ok") and verdict(s, [send(kind="group")], semi) == ("L2", False, "switch_off:group")
    assert verdict(s, [order(s), send()], semi) == ("L2", False, "too_many_items")                     # (semi never writes an order by itself)
    assert verdict(s, [send("老师，可以改价")], semi) == ("L2", False, "nonstandard")
    assert verdict(s, [send()], {}) == ("L2", False, "switch_off:private")                             # (nothing said anywhere: semi, switches off)


def test_the_reasons_are_said_in_a_few_words_and_still_on_follows_the_switches():
    assert A.why_text("need_decision") == "这一轮有要你拍板的提醒" and A.why_text("blocked:保价") == "回复里有要你把关的词"
    assert A.why_text("hold:要再看") == "预览里有「要再看」" and A.why_text("kind:doc") == "这类动作不在自动范围里"
    assert A.why_text("action:wx.exclusive_price") == "这个平台动作不在自动白名单里" and A.why_text("commission_over") == "佣金超过自动上限"
    assert A.why_text("switch_off:group") == "这类聊天的自动开关关着" and A.why_text("something_new") == "不在自动范围里"
    for code in ("repeat_7d", "loan", "too_many_hats", "express", "sheet_unmatched", "first_look", "scheduled", "model_not_auto_ok",
                 "chat_warning", "non_asset_file", "custom_terms", "commission_unknown", "too_many_items", "manual"):
        assert A.why_text(code) != "不在自动范围里", code
    assert A.still_on(object(), full()) and not A.still_on(object(), {"autonomy": {"mode": "manual"}, "auto": {"private": True}})
    assert A.still_on(object(), {"auto": {"private": True}}) and not A.still_on(object(), {"auto": {"private": False, "ack": True}})


# ── the receipts ──

def test_a_receipt_is_one_line_and_the_ledger_becomes_one_digest(tmp_path):
    s = env(tmp_path)
    items = [order(s), send()]
    line = A.receipt_line(A.bundle_label(items, "这一单"), [A.step_words(it) for it in items])
    assert line == "【已自动办】私聊「小美测试」：已建寄样单 + 已回私聊" and "\n" not in line
    assert A.step_words(order(s, command="create-again")) == "已建寄样单（再寄一张）" and A.step_words(order(s, action="jst.return_order")) == "已建退样单"
    assert A.step_words(platform(20)) == "已建定向佣金" and A.step_words(platform(None, action="dy.channel_goods")) == "已建专属链接"
    assert A.step_words(send(kind="group", files=[{"path": "assets/a.png"}])) == "已回群（附 1 个文件）"
    assert A.step_words(send(), deferred_to=MORNING + 90) == "回复排到 01-17 08:01 后发（静默时段）"
    assert A.bundle_label([platform(20)], "发货通知") == "发货通知" and A.bundle_label([platform(20)], "") == "这一单"

    state = full()
    assert not A.digest_due(s, state, DAY) and A.digest_take(state, DAY) == ""
    A.ledger_add(state, DAY, line)
    A.ledger_add(state, DAY + 600, "【已自动办】群「小美合作测试群」：已回群")
    assert state["autonomy"]["digest_at"] == DAY and not A.digest_due(s, state, DAY + 119 * 60) and A.digest_due(s, state, DAY + 120 * 60)
    assert not A.digest_due(s, state, NIGHT) and A.digest_due(s, state, MORNING)                        # (the operator sleeps too)
    assert A.digest_due(env(tmp_path, digest_minutes=30), state, DAY + 30 * 60)
    text = A.digest_take(state, DAY + 7200)
    assert text.splitlines() == ["【自动汇总】01-16 10:00 到 12:00 自动办了 2 件（都成功，不用你动）：",
                                 "· 10:00 私聊「小美测试」：已建寄样单 + 已回私聊", "· 10:10 群「小美合作测试群」：已回群"]
    assert state["autonomy"]["ledger"] == [] and state["autonomy"]["digest_at"] == DAY + 7200 and not A.digest_due(s, state, DAY + 99999)
    for i in range(A.LEDGER_MAX + 5):
        A.ledger_add(state, DAY + i, f"【已自动办】第 {i} 件")
    assert len(state["autonomy"]["ledger"]) == A.LEDGER_MAX and state["autonomy"]["ledger"][0]["text"].endswith("第 5 件")
    listed = A.digest_take(state, DAY + 9000).splitlines()
    assert len(listed) == A.DIGEST_LINES + 2 and listed[1] == f"（最早的 {A.LEDGER_MAX - A.DIGEST_LINES} 件没列）"

    A.count(state, DAY, done=2)
    A.count(state, DAY + 60, cards=1)
    assert state["autonomy"]["stats"] == {"day": "2027-01-16", "done": 2, "cards": 1}
    status = A.status_text(s, state, DAY + 120, waiting=3, deferred=2).splitlines()
    assert status[0] == "当前：私信自动 关｜群聊自动 关｜自动接话 关" and status[1].startswith("托管模式：全自动")
    assert status[2] == "静默时段：23:00–08:00 开（这段时间不自动给达人发消息）" and status[3].startswith("回执：精简（成功的不逐条说，每 120 分钟汇总一次）")
    assert status[4] == "今天自动办了 2 件，发确认卡 1 张｜待发定时 3 条（其中静默顺延 2 条）"
    assert "今天自动办了 0 件" in A.status_text(s, state, local(17, 10))                               # (a new day starts at nothing)
    assert "现在在静默里，自动要发的排到 01-17 08:00 以后" in A.quiet_text(s, state, NIGHT)
    assert A.quiet_text(s, full(quiet_enabled=False), NIGHT) == "静默时段：关（夜里也照常自动发）"


# ── the door ──

class FakeKind(Kind):
    """A kind whose executor only says what it was asked to do (``fail``: the next run does not get done)."""

    def __init__(self, settings, name, done):
        super().__init__(settings)
        self.name, self.done, self.ran, self.fail = name, done, [], False

    def title(self, payload):
        return str(payload.get("title") or self.name)

    def preview(self, payload, held=None):
        return Preview(True, list(payload.get("card") or []))

    def execute(self, item, key, say, held):
        self.ran.append(item["payload"])
        if self.fail:
            return Outcome("failed", ["没做成：测试平台说现在不行"], "没做成", {}, "没做成")
        return Outcome("done", [self.done], self.done, {"ok": True}, self.done)


class AutoDoor(Door):
    """The door of tests/test_agent_watch.py at ten in the morning, with the two fake kinds and the tools that file them."""

    def __init__(self, tmp_path, monkeypatch, **kw):
        super().__init__(tmp_path, monkeypatch, begin=False)
        self.order, self.platform = FakeKind(self.settings, "order", "寄样单建好了（测试单）"), FakeKind(self.settings, "platform", "专属佣金开好了（测试）")
        obj = {"type": "object", "properties": {}}
        self.registry.add(Tool("propose_sample_order", "建寄样单", obj, WRITE, self._order))
        self.registry.add(Tool("propose_platform_action", "平台动作", obj, WRITE, self._platform))
        self.clock.t = DAY
        monkeypatch.setattr(S, "wall", self.clock)
        self.kw = kw
        self.begin()
        self.graduate("send.routine_ack", "send.standard_qa", "send.waybill", "order.sample_std", "platform.dy_link_std")

    def watcher(self, **kw):
        w = super().watcher(**{**self.kw, **kw})
        self.proposals.kinds.update(order=self.order, platform=self.platform)
        return w

    def begin(self):
        if getattr(self, "kw", None) is None:                        # (the base class's own call, before the kinds are made)
            return None
        return super().begin()

    def _order(self, ctx, args):
        made = order(self.settings, hats=int(args.get("hats", 2)), command=args.get("command", "create"), name=args.get("name", "spec"),
                     lines=args.get("lines") or (MATCHED,))
        payload = {**made["payload"], "title": "建寄样单 · 测试达人", "card": made["lines"]}
        return ToolResult(ctx.proposals.propose(ctx, "order", payload["title"], made["lines"], payload))

    def _platform(self, ctx, args):
        made = platform(args.get("rate", 20))
        payload = {**made["payload"], "title": "开专属佣金 · 测试达人", "card": made["lines"], "fingerprint": f"pf-{args.get('rate', 20)}"}
        return ToolResult(ctx.proposals.propose(ctx, "platform", payload["title"], made["lines"], payload))

    def now_look(self, ref=HER, wait=25.0):
        self.look(ref, wait=wait, at=int(self.clock()))

    def at(self, when):
        assert when >= self.clock.t
        self.clock.t = when

    def auto(self):
        return self.w.state["autonomy"]

    def schedule(self, **where):
        return [r for r in self.w.sched._q("SELECT * FROM scheduled_sends ORDER BY id") if all(r[k] == v for k, v in where.items())]


@pytest.fixture
def d(tmp_path, monkeypatch):
    door = AutoDoor(tmp_path, monkeypatch)
    yield door
    door.stop()


def reply(d, chat=HER, text=OK_TEXT, said="回好了", **more):
    d.client.replies += [rep("", ("propose_wechat_send", {"chat": chat, "text": text, "auto_ok": True, **more})), rep(said)]


def test_the_mode_lines_are_code_s_and_stay_over_a_restart(d):
    d.operator_says("托管模式 全自动")
    said = d.told()[-1].splitlines()
    assert said[0] == "已更新。托管模式：全自动" and said[1] == "当前：私信自动 关｜群聊自动 关｜自动接话 关" and said[2].startswith("托管模式：全自动")
    assert d.auto()["mode"] == "full" and d.client.calls == []
    saved = json.loads((d.settings.agent_home / "watch.json").read_text(encoding="utf-8"))
    assert saved["autonomy"]["mode"] == "full"
    d.restart()
    assert d.auto()["mode"] == "full"

    d.operator_says("静默 22:30-07:00")
    assert d.told()[-1] == "已更新。静默时段：22:30–07:00 开（这段时间不自动给达人发消息）"
    d.operator_says("关闭静默")
    assert d.told()[-1] == "已更新。静默时段：关（夜里也照常自动发）" and d.auto()["quiet_enabled"] is False
    d.operator_says("静默状态")
    assert d.told()[-1] == "静默时段：关（夜里也照常自动发）"
    d.operator_says("开启静默")
    assert d.told()[-1] == "已更新。静默时段：22:30–07:00 开（这段时间不自动给达人发消息）"
    d.operator_says("回执实时")
    assert d.told()[-1].startswith("已更新。回执：实时\n") and d.auto()["receipt"] == "realtime"
    d.restart()
    assert (d.auto()["mode"], d.auto()["quiet_enabled"], d.auto()["quiet_start"], d.auto()["quiet_end"], d.auto()["receipt"]) == (
        "full", True, "22:30", "07:00", "realtime")

    d.operator_says("自动状态")
    status = d.told()[-1].splitlines()
    assert status[0].startswith("当前：") and status[1].startswith("托管模式：全自动") and status[2].startswith("静默时段：22:30–07:00 开")
    assert status[3] == "回执：实时（每办一件说一行）" and status[4].startswith("今天自动办了 0 件，发确认卡 0 张｜待发定时 0 条")
    d.operator_says("托管模式 半自动")
    assert d.told()[-1].startswith("已更新。托管模式：半自动") and d.auto()["mode"] == "semi"
    d.operator_says("托管模式 关")
    assert d.told()[-1].startswith("已更新。托管模式：关") and d.auto()["mode"] == "manual" and d.client.calls == []


def test_full_sends_a_routine_reply_and_says_one_line(d):
    d.operator_says("托管模式 全自动")
    d.operator_says("回执实时")
    told = len(d.told())
    reply(d)
    d.now_look()
    assert d.relay.sends_to(HER) == [OK_TEXT] and d.item()["state"] == "done"
    assert d.told()[told:] == ["【已自动办】私聊「小美测试」：已回私聊"]                 # (one line; no card, no model's summary)
    assert d.auto()["stats"]["done"] == 1 and d.auto()["stats"]["cards"] == 0


def test_full_keeps_a_reply_that_is_not_routine_on_a_card_that_says_why(d):
    d.operator_says("托管模式 全自动")
    told = len(d.told())
    d.client.replies += [rep("", ("propose_wechat_send", {"chat": HER, "text": "老师，这款可以给您降价", "auto_ok": True})), rep("列好了")]
    d.now_look()
    card = d.told()[told]
    assert d.relay.sends_to(HER) == [] and card.startswith(C + "确认卡 #5001") and card.endswith("（全自动没直接办：回复里有要你把关的词）")
    assert d.auto()["stats"] == {"day": "2027-01-16", "done": 0, "cards": 1}
    d.operator_says("执行 5001")
    assert d.relay.sends_to(HER) == ["老师，这款可以给您降价"]                           # (his to decide: and he did)


def test_an_info_notice_does_not_hold_the_bundle_back_and_a_plain_one_does(d):
    d.operator_says("托管模式 全自动")
    d.operator_says("回执实时")
    told = len(d.told())
    d.client.replies += [rep("", ("notify_operator", {"text": "小美问了发货时间，我已经照常回了", "level": "info"}),
                              ("propose_wechat_send", {"chat": HER, "text": OK_TEXT, "auto_ok": True})), rep("回好了")]
    d.now_look()
    said = d.told()[told:]
    assert d.relay.sends_to(HER) == [OK_TEXT]
    assert said[0] == "【已自动办】私聊「小美测试」：已回私聊" and any("小美问了发货时间" in t for t in said[1:])    # (told, and nothing waited for it)
    assert not any(t.startswith(C) for t in said)

    told = len(d.told())
    d.client.replies += [rep("", ("notify_operator", {"text": "她想要 30% 的佣金，你定一下"}),          # (no level: the careful one)
                              ("propose_wechat_send", {"chat": HER, "text": "好的老师，我问一下哈", "auto_ok": True})), rep("问店主了")]
    d.now_look()
    said = d.told()[told:]
    # P11: the plain reply needs none of his decision: it goes by itself, and he gets the decision alone (no card)
    assert d.relay.sends_to(HER) == [OK_TEXT, "好的老师，我问一下哈"]
    assert said[0] == "【已自动办】私聊「小美测试」：已回私聊" and not any(t.startswith(C) for t in said)
    assert any("她想要 30% 的佣金" in t for t in said[1:])

    d.settings.config["agent"]["autonomy"] = {"allow_l0_with_decision_notice": False}       # (the switch off: as before P11)
    told = len(d.told())
    d.client.replies += [rep("", ("notify_operator", {"text": "她想要 30% 的佣金，你定一下"}),
                              ("propose_wechat_send", {"chat": HER, "text": "好的老师，我再问一下哈", "auto_ok": True})), rep("问店主了")]
    d.now_look()
    said = d.told()[told:]
    assert d.relay.sends_to(HER) == [OK_TEXT, "好的老师，我问一下哈"]                       # (nothing more went by itself)
    assert said[0].startswith(C + "确认卡 #5003") and said[0].endswith("（全自动没直接办：这一轮有要你拍板的提醒）")
    assert any("她想要 30% 的佣金" in t for t in said[1:])


def test_the_tool_takes_the_two_levels_and_refuses_any_other(d):
    tool = {t.name: t for t in d.registry.tools()}["notify_operator"]
    assert tool.schema["properties"]["level"]["enum"] == ["info", "need_decision"] and "level" not in tool.schema.get("required", [])
    seen = []
    from src.agent.base import Ctx
    ctx = Ctx(settings=d.settings, session="n1", workspace=Path(d.settings.workspace), proposals=d.proposals, turn=1,
              notify=lambda text, files=(), level="need_decision": seen.append((text, level)))
    assert not d.registry.call(ctx, "notify_operator", {"text": "甲", "level": "info"}).error
    assert not d.registry.call(ctx, "notify_operator", {"text": "乙", "level": "need_decision"}).error
    assert not d.registry.call(ctx, "notify_operator", {"text": "丙"}).error
    assert seen == [("甲", "info"), ("乙", "need_decision"), ("丙", "need_decision")]
    for bad in ("urgent", "INFO", 1, ["info"], True):
        res = d.registry.call(ctx, "notify_operator", {"text": "丁", "level": bad})
        assert res.error and "level" in res.text, bad
    assert len(seen) == 3                                             # (a level that is not one of the two: nothing was handed over)
    assert not d.registry.call(ctx, "notify_operator", {"text": "己", "level": ""}).error and seen[-1] == ("己", "need_decision")
    old = []                                                          # (a caller of before, whose ``notify`` takes two things)
    ctx.notify = lambda text, files=(): old.append(text)
    assert not d.registry.call(ctx, "notify_operator", {"text": "戊"}).error and old == ["戊"]


def test_the_count_of_decisions_is_the_run_s_own_and_never_the_watcher_s(d):
    one, two = watch.RunContext(marking={"by": "look", "focus": HER}), watch.RunContext(marking={"by": "look", "focus": GROUP})
    with d.w._using_run(one):
        d.w._queue_notice("要你定", [])
        d.w._queue_notice("告诉你一声", [], "info")
        assert d.w._run() is one
    with d.w._using_run(two):
        d.w._queue_notice("告诉你一声", [], "info")
    assert (one.decisions, one.levels) == (1, ["need_decision", "info"]) and (two.decisions, two.levels) == (0, ["info"])
    assert one.held_why == "" and {"levels", "decisions", "held_why"} <= {f.name for f in dataclasses.fields(watch.RunContext)}
    assert not {"levels", "decisions", "held_why", "notice_levels"} & set(vars(d.w))          # (P6: no shared mutable field on the watcher)
    fresh = watch.RunContext(marking={})
    assert fresh.levels == [] and fresh.levels is not one.levels and fresh.decisions == 0


def test_full_builds_a_standard_order_then_tells_her_in_the_cards_order(d):
    d.operator_says("托管模式 全自动")
    d.operator_says("回执实时")
    told = len(d.told())
    d.client.replies += [rep("", ("propose_sample_order", {})), rep("", ("propose_wechat_send", {"chat": HER, "text": OK_TEXT, "auto_ok": True})),
                         rep("建好并告诉她了")]
    d.now_look()
    assert len(d.order.ran) == 1 and d.relay.sends_to(HER) == [OK_TEXT]
    assert [d.item(n=1)["state"], d.item(n=2)["state"]] == ["done", "done"] and d.item(n=1)["kind"] == "order"
    assert d.told()[told:] == ["【已自动办】私聊「小美测试」：已建寄样单 + 已回私聊"]

    told = len(d.told())
    d.client.replies += [rep("", ("propose_platform_action", {"rate": 25})),
                         rep("", ("propose_wechat_send", {"chat": HER, "text": "老师，收到啦", "auto_ok": True})), rep("开好了")]
    d.now_look()
    assert len(d.platform.ran) == 1 and d.relay.sends_to(HER)[-1] == "老师，收到啦"
    assert d.told()[told:] == ["【已自动办】私聊「小美测试」：已建定向佣金 + 已回私聊"] and d.auto()["stats"]["done"] == 2


def test_a_step_that_is_not_done_stops_the_reply_after_it_and_goes_to_the_operator(d):
    d.operator_says("托管模式 全自动")
    told = len(d.told())
    d.order.fail = True
    d.client.replies += [rep("", ("propose_sample_order", {})), rep("", ("propose_wechat_send", {"chat": HER, "text": OK_TEXT, "auto_ok": True})),
                         rep("建好并告诉她了")]
    d.now_look()
    said = d.told()[told:]
    assert len(d.order.ran) == 1 and d.relay.sends_to(HER) == []                          # (she is NOT told that her sample is on its way)
    assert said[0].startswith("自动办理未完成：\n") and "没做成：测试平台说现在不行" in said[0]
    assert d.item(n=1)["state"] == "failed" and d.item(n=2)["state"] == "proposed"
    assert said[1].startswith(C + "确认卡 #5001") and OK_TEXT in said[1]                   # (what is left of the card is his)
    assert d.auto()["stats"]["done"] == 0 and d.auto()["ledger"] == []                    # (never only in a digest)


def test_an_order_or_a_commission_out_of_the_standard_is_a_card_with_its_reason(d):
    d.operator_says("托管模式 全自动")
    told = len(d.told())
    d.client.replies += [rep("", ("propose_sample_order", {"command": "create-again", "name": "again"})),
                         rep("", ("propose_wechat_send", {"chat": HER, "text": OK_TEXT, "auto_ok": True})), rep("列好了")]
    d.now_look()
    assert d.order.ran == [] and d.relay.sends_to(HER) == []
    assert d.told()[told].startswith(C + "确认卡 #5001") and d.told()[told].endswith("（全自动没直接办：7 天内再寄（加寄 / 换款））")

    told = len(d.told())
    d.client.replies += [rep("", ("propose_platform_action", {"rate": 30})), rep("列好了")]
    d.now_look()
    assert d.platform.ran == [] and d.told()[told].endswith("（全自动没直接办：佣金超过自动上限）")
    told = len(d.told())
    d.client.replies += [rep("", ("propose_sample_order", {"hats": 6, "name": "many"})), rep("列好了")]
    d.now_look()
    assert d.order.ran == [] and d.told()[told].endswith("（全自动没直接办：顶数超过自动上限）")
    d.operator_says("执行 5003")
    assert len(d.order.ran) == 1                                                          # (with his word it is done)


def test_semi_and_manual_never_write_an_order_by_themselves(d):
    d.operator_says("开全部自动")
    d.client.replies += [rep("", ("propose_sample_order", {})), rep("列好了")]
    d.now_look()
    assert d.order.ran == [] and any(t.startswith(C + "确认卡 #5001") for t in d.told())
    assert not any("全自动没直接办" in t for t in d.told())                                # (the line of full only)
    reply(d)
    d.now_look()
    assert d.relay.sends_to(HER) == [OK_TEXT] and d.told()[-1].startswith("【自动已发】私聊「小美测试」：")      # (semi: the receipt of before)

    d.operator_says("托管模式 关")
    told = len(d.told())
    reply(d, text="好的老师～")
    d.now_look()
    assert d.relay.sends_to(HER) == [OK_TEXT] and d.told()[told].startswith(C + "确认卡 #5003")      # (the switches are on: manual wins)


# ── the quiet hours ──

def test_at_night_a_reply_waits_for_the_morning_and_goes_then_with_its_jitter(d):
    d.operator_says("托管模式 全自动")
    d.operator_says("回执实时")
    d.at(NIGHT)
    told = len(d.told())
    reply(d)
    d.now_look()
    row, = d.schedule()
    assert d.relay.sends_to(HER) == [] and (row["source"], row["state"], row["chat_ref"], row["bundle"]) == (S.QUIET_DEFER, S.PENDING, HER, 5001)
    assert 60 <= row["deliver_at"] - MORNING <= 300                                        # (the end of the window plus 60–300 s)
    assert d.item()["state"] == "stale" and "静默时段：排到 01-17 08:0" in d.item()["result"] and "定时 #1" in d.item()["result"]
    assert d.told()[told:] == [f"【已自动办】私聊「小美测试」：回复排到 {S.fmt_when(row['deliver_at'])} 后发（静默时段）"]
    assert any("静默时段：#5001 要发的话排到" in line for line in d.logs)
    d.operator_says("执行 5001")
    assert d.relay.sends_to(HER) == []                                                    # (nothing of it waits for 「执行」 either)

    d.step(3600)
    d.at(MORNING)
    d.step()
    d.step(59)
    assert d.relay.sends_to(HER) == []                                                    # (08:00:59: not yet)
    told = len(d.told())
    d.at(row["deliver_at"] + 1)
    d.step()
    assert d.relay.sends_to(HER) == [OK_TEXT] and d.schedule()[0]["state"] == S.SENT
    assert d.told()[told:] == [f"【定时已发】私聊「小美测试」（定时 #1，静默顺延的回复）：\n{OK_TEXT}"]
    d.step(600)
    d.restart()
    d.step(600)
    assert d.relay.sends_to(HER) == [OK_TEXT]                                             # (once)


def test_the_block_holds_in_semi_too_and_for_a_group(d):
    d.operator_says("开全部自动")
    d.client.replies += [rep("不用做什么")]
    d.now_look(GROUP, wait=50)                                                             # (so the group is not looked at for the first time at night)
    d.at(NIGHT)
    told = len(d.told())
    reply(d, chat=GROUP, text="收到老师，稍等～")
    d.now_look(GROUP, wait=50)
    row, = d.schedule()
    assert d.relay.sends_to(GROUP) == [] and row["chat_kind"] == "group" and row["source"] == S.QUIET_DEFER
    assert d.told()[told:] == [f"【已自动办】群「小美合作测试群」：回复排到 {S.fmt_when(row['deliver_at'])} 后发（静默时段）"]
    d.at(row["deliver_at"] + 1)
    d.step()
    assert d.relay.sends_to(GROUP) == ["收到老师，稍等～"]


def test_at_night_the_order_is_still_built_and_only_the_message_waits(d):
    d.operator_says("托管模式 全自动")
    d.operator_says("回执实时")
    d.at(NIGHT)
    told = len(d.told())
    d.client.replies += [rep("", ("propose_sample_order", {})), rep("", ("propose_wechat_send", {"chat": HER, "text": OK_TEXT, "auto_ok": True})),
                         rep("建好了")]
    d.now_look()
    row, = d.schedule()
    assert len(d.order.ran) == 1 and d.item(n=1)["state"] == "done" and d.relay.sends_to(HER) == []
    assert d.told()[told:] == [f"【已自动办】私聊「小美测试」：已建寄样单 + 回复排到 {S.fmt_when(row['deliver_at'])} 后发（静默时段）"]
    d.at(row["deliver_at"] + 1)
    d.step()
    assert d.relay.sends_to(HER) == [OK_TEXT] and len(d.order.ran) == 1


def test_at_night_an_order_that_fails_schedules_no_reply(d):
    d.operator_says("托管模式 全自动")
    d.at(NIGHT)
    d.order.fail = True
    told = len(d.told())
    d.client.replies += [rep("", ("propose_sample_order", {})), rep("", ("propose_wechat_send", {"chat": HER, "text": OK_TEXT, "auto_ok": True})),
                         rep("建好了")]
    d.now_look()
    assert d.schedule() == [] and d.item(n=2)["state"] == "proposed" and d.told()[told].startswith("自动办理未完成：")
    d.at(MORNING + 400)
    d.step()
    assert d.relay.sends_to(HER) == []


def test_a_reply_by_hand_takes_the_waiting_reply_back(d):
    d.operator_says("托管模式 全自动")
    d.at(NIGHT)
    reply(d)
    d.now_look()
    row, = d.schedule()
    told = len(d.told())
    d.relay.event(HER, "me", at=int(d.clock()) + 5)
    d.step()
    assert d.schedule()[0]["state"] == S.CANCELLED and d.schedule()[0]["reason"] == watch.HAND_WHY
    assert d.told()[told:] == ["你刚才亲手回了这个聊天：静默时段里排着要自动发过去的 1 条回复（定时 #1）也取消了，不会再发。"]
    d.at(row["deliver_at"] + 1)
    d.step()
    d.step(600)
    assert d.relay.sends_to(HER) == []                                                    # (not said twice)


def test_a_newer_reply_for_the_same_chat_replaces_the_one_that_waits(d):
    d.operator_says("托管模式 全自动")
    d.at(NIGHT)
    reply(d, text="好的老师，我看一下")
    d.now_look()
    d.step(600)
    reply(d, text="好的老师，我先核对一下")
    d.now_look()
    first, second = d.schedule()
    assert (first["state"], first["reason"]) == (S.CANCELLED, watch.NEWER_WHY) and second["state"] == S.PENDING
    d.at(second["deliver_at"] + 1)
    d.step()
    assert d.relay.sends_to(HER) == ["好的老师，我先核对一下"]


def test_switching_the_quiet_hours_off_lets_the_waiting_replies_go_and_manual_drops_them(d):
    d.operator_says("托管模式 全自动")
    d.at(NIGHT)
    reply(d)
    d.now_look()
    d.operator_says("静默状态")
    assert "现在在静默里" in d.told()[-1] and "现在排着 1 条自动回复，静默结束以后发（回「看定时」看清单）。" in d.told()[-1]
    d.operator_says("看定时")
    assert d.told()[-1].startswith("待发的定时消息 1 条") and "#1 静默顺延 01-17 08:0" in d.told()[-1]
    d.operator_says("关闭静默")
    assert d.told()[-1] == "已更新。静默时段：关（夜里也照常自动发）\n排着的 1 条自动回复现在就发。"
    d.step(1)
    assert d.relay.sends_to(HER) == [OK_TEXT]

    d.operator_says("开启静默")
    reply(d, text="好的老师，辛苦啦")
    d.now_look()
    assert len(d.schedule(state=S.PENDING)) == 1
    d.operator_says("托管模式 关")
    assert "静默时段里排着的 1 条自动回复也取消了，不会再发。" in d.told()[-1] and d.schedule(state=S.PENDING) == []
    d.at(MORNING + 400)
    d.step()
    assert d.relay.sends_to(HER) == [OK_TEXT]


def test_a_reply_that_waits_is_not_sent_when_the_automation_was_switched_off_meanwhile(d):
    d.operator_says("开私信自动")
    d.at(NIGHT)
    reply(d)
    d.now_look()
    row, = d.schedule()
    d.operator_says("关全部自动")
    told = len(d.told())
    d.at(row["deliver_at"] + 1)
    d.step()
    assert d.relay.sends_to(HER) == [] and d.schedule()[0]["state"] == S.CANCELLED
    assert d.told()[told:] == ["【定时没发】给私聊「小美测试」的定时 #1（静默顺延的回复）没有发：自动已经关了。要回她请你自己回。"]


def test_a_window_moved_later_keeps_the_reply_waiting_for_its_new_end(d):
    d.operator_says("托管模式 全自动")
    d.at(NIGHT)
    reply(d)
    d.now_look()
    d.operator_says("静默 23:00-09:30")
    row, = d.schedule()
    d.at(row["deliver_at"] + 1)                                                            # (08:0x: still quiet now)
    d.step()
    moved, = d.schedule()
    assert d.relay.sends_to(HER) == [] and moved["state"] == S.PENDING and 60 <= moved["deliver_at"] - local(17, 9, 30) <= 300
    d.at(moved["deliver_at"] + 1)
    d.step()
    assert d.relay.sends_to(HER) == [OK_TEXT]


def test_the_acknowledgement_is_not_typed_at_night_and_not_in_manual(d):
    d.operator_says("开自动接话")
    d.client.replies += [rep("不用做什么")] * 3
    at = int(d.clock())
    d.relay.say(GROUP, "麻烦做手卡", who="other", at=at)
    d.look(GROUP, wait=50, at=at)
    assert len(d.relay.sends_to(GROUP)) == 1                                              # (by day it is said, as before)
    d.w.state["marks"][GROUP]["acked_at"] = 0
    d.at(NIGHT)
    at = int(d.clock())
    d.relay.say(GROUP, "再帮忙做一张手卡", who="other", at=at)
    d.look(GROUP, wait=50, at=at)
    assert len(d.relay.sends_to(GROUP)) == 1 and "静默时段：自动接话不发" in d.logs
    assert "程序这一轮已经在群里先回过一句" not in d.first_text(1)
    d.at(local(17, 10))
    d.operator_says("托管模式 关")
    at = int(d.clock())
    d.relay.say(GROUP, "麻烦再做手卡", who="other", at=at)
    d.look(GROUP, wait=50, at=at)
    assert len(d.relay.sends_to(GROUP)) == 1


@pytest.mark.parametrize("fast", [True, False], ids=["code-s-own-words", "the-model-s-words"])
def test_the_parcel_s_notice_waits_for_the_morning_too(tmp_path, monkeypatch, fast):
    from src.agent.dossier import Dossiers
    script = Script(printed())
    door = AutoDoor(tmp_path, monkeypatch, ships=None)
    door.settings.ships_fast_path = fast                      # (P10: a plain parcel to a chat of her file is code's own notice)
    try:
        door.w = door.watcher(ships=ships_mod.Ships(door.settings, run=script, clock=door.clock))
        door.w.start()
        store = Dossiers(door.settings.agent_home / "dossiers.db")
        cid = store.create("小美测试")
        store.add_fact(cid, "dy_no", ACCOUNT, source="测试", who="店主", state="confirmed")
        store.link_chat(cid, GROUP, "小美合作测试群", "group")
        store.close()
        script.put(printed(waiting(NO1)))                                                  # (the invented order of tests/test_agent_watch_ships.py)
        door.step()                                                                        # (the first poll only learns the orders)
        door.operator_says("托管模式 全自动")
        door.operator_says("回执实时")
        door.at(NIGHT)
        if fast:
            words = "老师，快递单号出来了：中通 ZT0000000011"
        else:
            words = "老师，样品已发出～\n中通 ZT0000000011"
            door.client.replies += [rep("", ("propose_wechat_send", {"chat": GROUP, "text": words, "auto_ok": True})), rep("已同步")]
        script.put(printed(out(NO1)))
        door.step(20 * 60)
        row, = door.schedule()
        assert door.relay.sends_to(GROUP) == [] and row["source"] == S.QUIET_DEFER and row["chat_ref"] == GROUP
        assert A.in_quiet(door.settings, door.w.state, door.clock(), "ships")
        door.at(row["deliver_at"] + 1)
        door.step()
        assert door.relay.sends_to(GROUP) == [words]
        assert (door.client.calls == []) is fast                                           # (code's own notice asked no model)
    finally:
        door.stop()


# ── compact: the silent ledger and its digest ──

def test_compact_says_nothing_for_a_success_and_sums_it_up_later(d):
    d.operator_says("托管模式 全自动")                                                     # (full, nobody chose the receipts: compact)
    told = len(d.told())
    reply(d)
    d.now_look()
    d.client.replies += [rep("", ("propose_sample_order", {})), rep("", ("propose_wechat_send", {"chat": HER, "text": "老师，明白啦", "auto_ok": True})),
                         rep("", ("notify_operator", {"text": "顺手看了一下：她的地址和上次一样", "level": "info"})), rep("都办好了")]
    d.step(300)
    d.now_look()
    assert d.relay.sends_to(HER) == [OK_TEXT, "老师，明白啦"] and len(d.order.ran) == 1
    assert d.told()[told:] == []                                                           # (two closures and a plain report: not a word)
    assert [e["text"] for e in d.auto()["ledger"]] == [
        "【已自动办】私聊「小美测试」：已回私聊", "【已自动办】私聊「小美测试」：已建寄样单 + 已回私聊",
        d.auto()["ledger"][2]["text"]] and "助手说：顺手看了一下：她的地址和上次一样" in d.auto()["ledger"][2]["text"]
    d.restart()
    assert len(d.auto()["ledger"]) == 3                                                    # (kept in ``watch.json``)

    d.at(DAY + 119 * 60)
    d.step()
    assert d.told()[told:] == []
    d.at(DAY + 121 * 60)
    d.step()
    digest, = d.told()[told:]
    lines = digest.splitlines()
    assert lines[0].startswith("【自动汇总】01-16 10:00 到 12:01 自动办了 3 件（都成功，不用你动）：") and len(lines) == 4
    assert "私聊「小美测试」：已建寄样单 + 已回私聊" in lines[2] and d.auto()["ledger"] == []
    d.step(7200)
    assert len(d.told()) == told + 1                                                       # (an empty ledger is no digest)


def test_compact_still_tells_at_once_what_needs_him(d):
    d.operator_says("托管模式 全自动")
    told = len(d.told())
    d.order.fail = True
    d.client.replies += [rep("", ("propose_sample_order", {})), rep("", ("propose_wechat_send", {"chat": HER, "text": OK_TEXT, "auto_ok": True})),
                         rep("建好了")]
    d.now_look()
    assert d.told()[told].startswith("自动办理未完成：") and d.told()[told + 1].startswith(C)       # (a failure: now, not in two hours)
    told = len(d.told())
    d.client.replies += [rep("", ("notify_operator", {"text": "她要线下借两顶，你看行不行"})), rep("问店主了")]
    d.step(300)
    d.now_look()
    assert any("她要线下借两顶" in t for t in d.told()[told:])                              # (a decision: now)
    assert not any("线下借两顶" in e["text"] for e in d.auto()["ledger"])


def test_the_digest_waits_for_the_morning_and_the_operator_can_ask_for_it(d):
    d.operator_says("托管模式 全自动")
    d.operator_says("自动汇总")
    assert d.told()[-1] == "现在没有还没汇总的自动办理记录。"
    d.at(local(16, 22, 0))
    reply(d)
    d.now_look()
    assert d.relay.sends_to(HER) == [OK_TEXT]
    told = len(d.told())
    d.at(local(17, 0, 30))                                                                 # (two and a half hours later, in the night)
    d.step()
    assert d.told()[told:] == []
    d.at(MORNING + 1)
    d.step()
    said = d.told()[told:]
    assert len(said) == 1 and said[0].startswith("【自动汇总】01-16 22:00 到 08:00 自动办了 1 件")    # (the clock started at the first success)
    reply(d, text="好的老师～")
    d.now_look()
    d.operator_says("自动汇总")
    assert d.told()[-1].startswith("【自动汇总】") and "已回私聊" in d.told()[-1] and d.auto()["ledger"] == []


# ── what this stage must keep ──

def test_autosend_still_exports_everything_it_did():
    for name in ("DEFAULT_POLICY", "DEFAULT_ACK_POLICY", "policy_of", "auto_ack_policy", "parse_switch_cmd", "can_auto_send", "should_auto_ack",
                 "auto_receipt", "status_line", "OTHER_CHAT", "NOT_HERS"):
        assert hasattr(autosend, name), name
    assert callable(autosend.send_block_reason)                      # (new: the content checks both judgements share)
    assert autosend.status_line({"private": True}) == "私信自动 开｜群聊自动 关｜自动接话 关"
    item = send()
    assert autosend.can_auto_send(object(), {"private": True}, [item]) == (True, "ok")
    assert autosend.can_auto_send(object(), {}, [item]) == (False, "switch_off:private")
    assert autosend.can_auto_send(object(), {"private": True}, [send(deliver_at=NIGHT)]) == (False, "scheduled")
    assert autosend.auto_receipt([item]).startswith("【自动已发】私聊「小美测试」：")


def test_the_proposals_the_tools_and_the_playbook_stay_inside_their_bounds(d):
    assert [m for m in dir(P.Proposals) if not m.startswith("_")] == ["card", "operator_line", "propose", "stale_sends", "waiting"]
    root = ROOT / "src" / "agent"
    bad = re.compile(r"\.stale_sends\(|\.deliver\(|\.upload\(|\.operator_line\(|\bRelay\(|\.relay\(|\.kinds\b|\.send\(")
    for path in sorted((root / "tools").glob("*.py")):
        assert not bad.search(path.read_text(encoding="utf-8")), path.name
    for name in ("autonomy.py", "scheduler.py", "selfcheck.py"):     # (they judge, keep and record: none of them sends or executes)
        text = (root / name).read_text(encoding="utf-8")
        assert not re.search(r"\.deliver\(|\.upload\(|\.operator_line\(|\bRelay\(|\bkind\.execute\(|\.stale_sends\(", text), name
    cards = sorted(PLAYBOOK.glob("*.md"))
    assert len(cards) == 10 and cards[0].name == "00-核心.md"
    core = cards[0].read_text(encoding="utf-8")
    assert len(core) < 2500 and len(core.splitlines()) <= 60
    rest = [c.read_text(encoding="utf-8") for c in cards[1:]]
    assert sum(len(t) for t in rest) < 20100       # (20000 + 店主 2026-12-14 的「报备收样回一句」)
    assert all(len(t.splitlines()) <= 80 for t in rest)
    for card in cards:
        assert card.read_text(encoding="utf-8").rstrip().splitlines()[-1].startswith("来源："), card.name
    wechat = (PLAYBOOK / "08-微信里做事.md").read_text(encoding="utf-8")
    assert "propose_scheduled_send" in wechat and "level" in wechat and "静默" in wechat
    assert M and "propose_scheduled_send" in d.registry.names()
