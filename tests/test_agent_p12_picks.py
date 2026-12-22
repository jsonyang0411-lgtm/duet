"""P12: his answers in a word, turned into what they stand for by code (src/agent/picks.py), and no second sheet of the
same pictures (src/agent/sheetseen.py, the sheet tools of src/agent/tools/assist_tools.py).

* A sheet he can answer by numbers and letters comes with ``<sheet>.picks.json``; when the door sends it, the map is kept
  in ``watch.json`` and his 「认款 1B」 / 「退样 1A 2C」 / 「全对」 reaches the model as codes (a letter the sheet does not
  have is said back to him; nothing is guessed).
* A decision card (「【需拍板 · …】」 with lettered options) is kept when sent; his 「按推荐」 / 「1B 2A」 goes with the one card
  that waits.
* The same pictures in the same chat within ``agent.sheet_repeat_hours`` get the earlier answer, no picture; pictures he
  confirmed are said, and when all of them are, no sheet is made.

Against the fake relay of agent_wechat_support.py and a recorder in place of ``assist.run``; all data is invented.
"""

import copy
import json
import os
import stat

import pytest

from agent_wechat_support import HER
from test_agent_loop import rep
from test_agent_reads import Recorder, make_settings
from test_agent_watch import Door, M

from src.agent import assist as agent_assist
from src.agent import picks, sheetseen, watchstate
from src.agent import settings as agent_settings
from src.agent import tools as agent_tools
from src.agent.base import Ctx
from src.agent.tools import assist_tools

from portable_fs import FILE_MODE

H = 3600.0
NOW = 1_800_000_000.0
SHA1, SHA2 = "a" * 64, "b" * 64

SAMPLE = {"kind": "sample", "creator": "小美测试",
          "pictures": {"1": "图片/她-1.jpg", "2": "图片/她-2.jpg"}, "shas": {"1": SHA1, "2": SHA2},
          "groups": {"1": {"A": {"code": "A7TEST0001-F", "colour": "米白", "name": "测试贝雷帽", "sent": True},
                           "B": {"code": "a7test0002-f", "colour": "黑色", "name": "测试渔夫帽"}},
                     "2": {"A": {"code": "A7TEST0003-F", "colour": "红色", "name": "测试针织帽"}}},
          "best": {"1": "A", "2": "A"}}
RETURN = {"kind": "return", "creator": "小美测试",
          "pictures": {"1": "她寄回的第 1 顶", "2": "她寄回的第 2 顶", "3": "她寄回的第 3 顶"}, "shas": {"1": SHA1},
          "letters": {"A": {"code": "A7TEST0001-F", "colour": "米白", "name": "测试贝雷帽", "order": "DEMO-ORDER", "n": "1"},
                      "B": {"code": "A7TEST0002-F", "colour": "黑色", "name": "测试渔夫帽"},
                      "C": {"code": "A7TEST0003-F", "colour": "红色", "name": "测试针织帽"}},
          "best": {"1": "A", "2": "C"}}
DECISION = ("【需拍板 · 小美测试】她想再加两顶，寄样单还没发货\n"
            "1. A.[推荐] 加进明天那张单 ｜ B. 下周另开一张\n"
            "2. A.[推荐] 发顺丰 ｜ B. 发中通\n"
            "照推荐回「按推荐」，改选回「1B 2A」")


# ── reading his line ──────────────────────────────────────────────────────────────────────────────────────────────────

@pytest.mark.parametrize("line, parsed", [
    ("退样 1E 2F 3G", ("return", [("1", "E"), ("2", "F"), ("3", "G")])),
    ("退样1e2f", ("return", [("1", "E"), ("2", "F")])),
    ("退样全对", ("return", "all")),
    ("退回 全对。", ("return", "all")),
    ("认款 1A 2B 3A", ("sample", [("1", "A"), ("2", "B"), ("3", "A")])),
    ("选款 12AA", ("sample", [("12", "AA")])),
    ("认款 ２Ｂ", ("sample", [("2", "B")])),
    ("全对", (None, "all")),
    ("都对！", (None, "all")),
    ("退样 1A 1B", None),                       # (a number twice: not guessed which)
    ("退样", None), ("退样 A1", None), ("退样 1A 2", None), ("退样 0A", None),
    ("我觉得退样 1A", None), ("退样 1A\n2B", None), ("1B 2A", None), ("按推荐", None),
    ("认款 " + "1A " * 30, None), (None, None), (3, None),
])
def test_a_sheet_answer_is_read_from_the_whole_line_or_not_at_all(line, parsed):
    assert picks.parse(line) == parsed


@pytest.mark.parametrize("line, answer", [
    ("按推荐", "follow"), ("就按推荐。", "follow"), ("照推荐", "follow"),
    ("1B 2A", [("1", "B"), ("2", "A")]), ("1b", [("1", "B")]), ("２Ａ", [("2", "A")]),
    ("1AA", None), ("1B 1A", None), ("0A", None), ("好的按推荐", None), ("认款 1B", None), ("按推荐\n1B", None),
])
def test_a_decision_answer_is_follow_or_numbered_single_letters(line, answer):
    assert picks.parse_decision(line) == answer


# ── the map beside a sheet ────────────────────────────────────────────────────────────────────────────────────────────

def test_a_map_is_checked_part_by_part_and_a_wrong_one_is_none():
    m = picks.clean_map(SAMPLE)
    assert m["groups"]["1"]["B"] == {"code": "A7TEST0002-F", "colour": "黑色", "name": "测试渔夫帽"}   # (the code made upper)
    assert m["groups"]["1"]["A"]["sent"] == "1" and m["best"] == {"1": "A", "2": "A"} and m["shas"] == {"1": SHA1, "2": SHA2}
    assert picks.clean_map(RETURN)["letters"]["A"]["order"] == "DEMO-ORDER"

    def bad(**change):
        m = copy.deepcopy(SAMPLE)
        m.update(change)
        return picks.clean_map(m)

    assert bad(kind="other") is None and bad(pictures={}) is None and bad(pictures={"01": "x"}) is None
    assert bad(pictures={str(i): "x" for i in range(1, 26)}) is None          # (more than PICTURES_MAX)
    assert bad(groups={"1": {"A": {"code": "x"}}}) is None                     # (not a code)
    assert bad(groups={"3": {"A": {"code": "A7TEST0001-F"}}}) is None          # (a group of a picture it does not have)
    assert bad(groups={"1": {"a": {"code": "A7TEST0001-F"}}}) is None          # (a letter is upper case)
    assert bad(groups={}) is None and picks.clean_map({k: v for k, v in SAMPLE.items() if k != "groups"}) is None
    assert bad(best={"1": "C", "2": "A"})["best"] == {"2": "A"}                # (a first choice the picture lacks: dropped)
    assert bad(shas={"1": "x", "2": SHA2})["shas"] == {"2": SHA2}
    assert picks.clean_map(None) is None and picks.clean_map([]) is None


def test_the_map_beside_a_sheet_is_read_and_a_broken_one_is_not(tmp_path):
    sheet = tmp_path / "sheet-picks.jpg"
    assert picks.read_sidecar(sheet) is None
    picks.sidecar_of(sheet).write_text(json.dumps(SAMPLE, ensure_ascii=False), encoding="utf-8")
    assert picks.sidecar_of(sheet).name == "sheet-picks.jpg.picks.json" and picks.read_sidecar(sheet)["kind"] == "sample"
    picks.sidecar_of(sheet).write_text("{not json", encoding="utf-8")
    assert picks.read_sidecar(sheet) is None


# ── keeping the maps, and what his answer stands for ──────────────────────────────────────────────────────────────────

def test_maps_are_kept_newest_last_at_most_five_and_the_same_map_only_once():
    state = {}
    first = picks.remember(state, picks.clean_map(SAMPLE), chat_ref=HER, now=NOW)
    assert picks.remember(state, picks.clean_map(SAMPLE), chat_ref=HER, now=NOW + 5) == first
    assert len(state["pending_picks"]) == 1 and state["pending_picks"][0]["at"] == NOW + 5
    for i in range(6):
        m = copy.deepcopy(RETURN)
        m["creator"] = f"测试达人{chr(65 + i)}"
        picks.remember(state, picks.clean_map(m), now=NOW + 10 + i)
    assert len(state["pending_picks"]) == picks.PICKS_KEPT and state["pending_picks"][-1]["creator"] == "测试达人F"
    assert picks.newest(state, "sample", 24 * H, NOW + 20) is None             # (pushed out by the newer five)
    assert picks.newest(state, "return", 24 * H, NOW + 20)["creator"] == "测试达人F"
    assert picks.newest(state, None, 1 * H, NOW + 2 * H) is None              # (none answerable after the window)


def test_his_answer_is_spelled_out_by_code_with_order_and_item_and_what_he_left_out():
    state = {}
    picks.remember(state, picks.clean_map(RETURN), chat_ref=HER, now=NOW)
    said, told, entry = picks.expand(state, ("return", [("1", "B"), ("2", "A")]), "退样 1B 2A", window=24 * H, now=NOW + 60)
    assert told == "" and entry["kind"] == "return"
    lines = said.splitlines()
    assert lines[0].startswith("（程序把店主这句回复照 ") and "退样图鉴翻成了编码，达人「小美测试」，聊天 " + HER in lines[0]
    assert lines[1] == "  第 1 张图 她寄回的第 1 顶 → B：A7TEST0002-F 黑色 测试渔夫帽"
    assert lines[2] == "  第 2 张图 她寄回的第 2 顶 → A：A7TEST0001-F 米白 测试贝雷帽（寄样单 DEMO-ORDER 第 1 顶）"
    assert lines[3] == "  没说的图：第 3 张（店主没认：不写进单子，要的话问他）" and lines[-1] == "店主原话：退样 1B 2A"
    assert picks.confirmed_codes(entry, ("return", [("1", "B"), ("2", "A")])) == {SHA1: "A7TEST0002-F"}   # (2 has no sha)


def test_all_right_takes_the_first_choice_of_every_picture_or_says_which_has_none():
    state = {}
    picks.remember(state, picks.clean_map(SAMPLE), now=NOW)
    said, told, _ = picks.expand(state, ("sample", "all"), "认款全对", window=24 * H, now=NOW)
    assert told == "" and "  第 1 张图 图片/她-1.jpg → A：A7TEST0001-F 米白 测试贝雷帽（已寄样）" in said
    assert "  第 2 张图 图片/她-2.jpg → A：A7TEST0003-F 红色 测试针织帽" in said and picks.BARE_ALL not in said
    said, told, _ = picks.expand(state, (None, "all"), "全对", window=24 * H, now=NOW)
    assert picks.BARE_ALL in said                                              # (bare 「全对」: the model may know better)
    picks.remember(state, picks.clean_map(RETURN), now=NOW + 1)
    said, told, entry = picks.expand(state, ("return", "all"), "退样全对", window=24 * H, now=NOW + 2)
    assert said == "" and entry is None and "第 3 张图没有首选" in told and "「退样 3A」" in told


def test_a_number_or_letter_the_sheet_does_not_have_is_said_back_and_nothing_is_guessed():
    state = {}
    picks.remember(state, picks.clean_map(SAMPLE), now=NOW)
    said, told, entry = picks.expand(state, ("sample", [("1", "C"), ("9", "A")]), "认款 1C 9A", window=24 * H, now=NOW)
    assert said == "" and entry is None and told.startswith("对图单上没有 1C、9A：这句没有照办。图上的图是第 1、2 张")
    said, told, _ = picks.expand(state, ("sample", [("2", "B")]), "认款 2B", window=24 * H, now=NOW)
    assert said == "" and "没有 2B" in told                                    # (B is picture 1's, not picture 2's)
    said, told, _ = picks.expand(state, ("return", [("1", "A")]), "退样 1A", window=24 * H, now=NOW)
    assert said == "" and told.startswith("最近 24 小时没有发过能这样回的退样图鉴")


def test_the_saved_state_drops_a_wrong_map_or_card_alone():
    good = {"id": "abc", "kind": "sample", "chat_ref": HER, "creator": "小美测试", "map": SAMPLE, "at": NOW}
    state = watchstate.checked_state({"pending_picks": [good, {**good, "map": {"kind": "x"}}, {**good, "at": "now"}, 7],
                                      "decisions": [{"text": DECISION, "at": NOW}, {"text": " ", "at": NOW}, {"at": NOW}]})
    assert len(state["pending_picks"]) == 1 and state["pending_picks"][0]["map"]["groups"]["1"]["B"]["code"] == "A7TEST0002-F"
    assert state["decisions"] == [{"text": DECISION, "at": NOW, "done": False}]
    fresh = watchstate.checked_state({})
    assert fresh["pending_picks"] == [] and fresh["decisions"] == []


# ── decision cards ────────────────────────────────────────────────────────────────────────────────────────────────────

def test_a_decision_answer_goes_with_the_one_card_that_waits():
    assert picks.is_decision(DECISION) and not picks.is_decision("她要两顶") and picks.options_of(DECISION) == [{"A", "B"}] * 2
    state = {}
    picks.remember_decision(state, DECISION, now=NOW)
    said, told = picks.anchor(state, "follow", "按推荐", window=24 * H, now=NOW + 60)
    assert told == "" and "店主照推荐办（每一条都选卡上标「推荐」的那个）" in said and "她想再加两顶" in said
    assert said.endswith("店主原话：按推荐") and state["decisions"][0]["done"] is True
    assert picks.anchor(state, "follow", "按推荐", window=24 * H, now=NOW + 61) == ("", "")   # (answered: none waits)


def test_a_decision_answer_names_options_the_card_has_or_is_said_back():
    state = {}
    picks.remember_decision(state, DECISION, now=NOW)
    for answer, bad in (([("1", "C")], "1C"), ([("3", "A")], "3A"), ([("1", "B"), ("2", "Z")], "2Z")):
        said, told = picks.anchor(state, answer, "x", window=24 * H, now=NOW)
        assert said == "" and told.startswith(f"那张决策卡上没有 {bad}") and state["decisions"][0]["done"] is False
    said, told = picks.anchor(state, [("1", "B"), ("2", "A")], "1B 2A", window=24 * H, now=NOW)
    assert told == "" and "店主选了：第 1 条选 B，第 2 条选 A（没说的条照推荐）" in said


def test_no_card_or_two_waiting_cards_or_an_old_one_leave_his_words_as_they_are():
    state = {}
    assert picks.anchor(state, "follow", "按推荐", window=24 * H, now=NOW) == ("", "")
    picks.remember_decision(state, DECISION, now=NOW)
    assert picks.anchor(state, "follow", "按推荐", window=1 * H, now=NOW + 2 * H) == ("", "")
    picks.remember_decision(state, DECISION.replace("加两顶", "加三顶"), now=NOW + 1)
    assert picks.anchor(state, "follow", "按推荐", window=24 * H, now=NOW + 2) == ("", "")
    for i in range(7):
        picks.remember_decision(state, DECISION, now=NOW + 10 + i)
    assert len(state["decisions"]) == picks.DECISIONS_KEPT


# ── the door: a sheet he can answer, a decision card ──────────────────────────────────────────────────────────────────

@pytest.fixture
def d(tmp_path, monkeypatch):
    door = Door(tmp_path, monkeypatch)
    yield door
    door.stop()


def sheet_look(d, m=SAMPLE):
    """A look that makes the (fake) comparison sheet, with ``m`` beside it, and asks him to look at it."""
    picks.sidecar_of(d.sheet).write_text(json.dumps(m, ensure_ascii=False), encoding="utf-8")
    d.client.replies += [rep("", ("chat_read", {"target": HER}), ("compare_sheet", {})),
                         rep("", ("notify_operator", {"text": "她发的两张图对好了，请看对图单"})), rep("请店主认款")]
    d.look()
    assert d.relay.went[-1][2] == ["对图单.png"]


def model_read(d):
    return json.dumps(d.client.calls[-1]["messages"][-1], ensure_ascii=False)


def test_his_pick_on_a_sheet_the_door_sent_reaches_the_model_as_codes_and_is_kept_as_confirmed(d):
    sheet_look(d)
    kept = d.w.state["pending_picks"]
    assert len(kept) == 1 and kept[0]["kind"] == "sample" and kept[0]["chat_ref"] == HER
    d.client.replies += [rep("好的，按 A7TEST0002-F 写进单子")]
    d.operator_says("认款 1B")
    said = model_read(d)
    assert "第 1 张图 图片/她-1.jpg → B：A7TEST0002-F 黑色 测试渔夫帽" in said and "店主原话：认款 1B" in said
    assert "没说的图：第 2 张" in said and f"聊天 {HER}" in said
    assert d.told()[-1] == M + "好的，按 A7TEST0002-F 写进单子"
    kept = sheetseen.confirmed(d.settings, [SHA1, SHA2], now=d.clock())     # (picture 2 was not answered: not kept)
    assert list(kept) == [SHA1] and kept[SHA1]["code"] == "A7TEST0002-F"


def test_a_bare_all_right_takes_the_first_choices_and_a_wrong_letter_or_kind_is_said_back_without_a_model_turn(d):
    sheet_look(d)
    calls = len(d.client.calls)
    d.operator_says("认款 1Z")
    assert d.told()[-1].startswith("对图单上没有 1Z：这句没有照办") and len(d.client.calls) == calls
    d.operator_says("退样 1A")
    assert d.told()[-1].startswith("最近 24 小时没有发过能这样回的退样图鉴") and len(d.client.calls) == calls
    d.client.replies += [rep("好的")]
    d.operator_says("全对")
    said = model_read(d)
    assert "→ A：A7TEST0001-F 米白 测试贝雷帽（已寄样）" in said and "→ A：A7TEST0003-F 红色 测试针织帽" in said
    assert "没说退样还是认款" in said


def test_with_nothing_to_answer_his_all_right_and_follow_are_ordinary_words(d):
    d.client.replies += [rep("你是说哪件事？"), rep("好的")]
    d.operator_says("全对")
    assert "全对" in model_read(d) and "程序把店主这句回复" not in model_read(d)
    d.operator_says("按推荐")
    assert "按推荐" in model_read(d) and "决策卡" not in model_read(d)


def test_a_sheets_map_is_answerable_only_for_quick_answer_hours_and_survives_a_restart(d):
    sheet_look(d)
    d.w._save()
    d.restart()
    assert d.w.state["pending_picks"][0]["map"]["groups"]["1"]["B"]["code"] == "A7TEST0002-F"
    d.settings.quick_answer_hours = 1.0
    d.clock.advance(2 * H)
    calls = len(d.client.calls)
    d.operator_says("认款 1B")
    assert d.told()[-1].startswith("最近 1 小时没有发过能这样回的对图单") and len(d.client.calls) == calls


def test_a_decision_card_the_model_sent_is_what_his_follow_or_letters_answer(d):
    d.client.replies += [rep("", ("notify_operator", {"text": DECISION})), rep("问了店主")]
    d.look()
    assert d.told()[-1].startswith(M + "关于「小美测试」：【需拍板 · 小美测试】") and "1. A.[推荐] 加进明天那张单" in d.told()[-1]
    assert len(d.w.state["decisions"]) == 1
    calls = len(d.client.calls)
    d.operator_says("1C")
    assert d.told()[-1].startswith("那张决策卡上没有 1C") and len(d.client.calls) == calls
    d.client.replies += [rep("好的，加进明天那张单，发中通")]
    d.operator_says("1A 2B")
    said = model_read(d)
    assert "店主选了：第 1 条选 A，第 2 条选 B" in said and "她想再加两顶" in said and "店主原话：1A 2B" in said
    assert d.w.state["decisions"][0]["done"] is True
    d.client.replies += [rep("你是说哪件事？")]
    d.operator_says("按推荐")                                                 # (that card is answered: ordinary words)
    assert "决策卡" not in model_read(d)


# ── no second sheet of the same pictures ──────────────────────────────────────────────────────────────────────────────

PIC = "图片/1.jpg"


@pytest.fixture
def st(tmp_path):
    settings = make_settings(tmp_path)
    agent_settings.prepare(settings)
    (settings.workspace / "图片").mkdir(parents=True, exist_ok=True)
    (settings.workspace / "图片" / "1.jpg").write_bytes(b"\xff\xd8\xff" + b"one")
    (settings.workspace / "图片" / "2.jpg").write_bytes(b"\xff\xd8\xff" + b"two")
    return settings


@pytest.fixture
def run(monkeypatch):
    recorder = Recorder()
    monkeypatch.setattr(agent_assist, "run", recorder)
    return recorder


@pytest.fixture
def registry(st):
    return agent_tools.all_tools(st)


def at_chat(st, ref=HER):
    return Ctx(settings=st, session="s-look", workspace=st.workspace, focus=ref)


def sheet_answer(st, run, name="sheet-1.jpg"):
    folder = st.home / "assistant" / "sheets" / "20261216-101500"
    folder.mkdir(parents=True, exist_ok=True)
    (folder / name).write_bytes(b"\xff\xd8\xff" + name.encode())
    run.answer = (0, f"对图单：{folder / name}（只给运营看，不发给达人）\n  第 1 行 A7TEST0001-F：√", "")
    return folder / name


def compare(registry, ctx, *pictures):
    return registry.call(ctx, "compare_sheet", {"pairs": [{"picture": p, "code": "A7TEST0001-F"} for p in pictures]})


def test_the_same_pictures_in_the_same_chat_get_the_earlier_answer_and_no_second_picture(st, run, registry):
    sheet = sheet_answer(st, run)
    first = compare(registry, at_chat(st), PIC)
    assert [p.resolve() for p in first.images] == [sheet.resolve()] and len(run.calls) == 1
    again = compare(registry, at_chat(st), PIC)
    assert again.images == [] and len(run.calls) == 1 and not again.error
    assert "已经对同样的图跑过一次 compare_sheet" in again.text and "第 1 行 A7TEST0001-F：√" in again.text
    path = st.home / "agent" / sheetseen.FILE
    assert stat.S_IMODE(os.stat(path).st_mode) == FILE_MODE and "A7TEST0001" in path.read_text(encoding="utf-8")
    compare(registry, at_chat(st, ref="f3" * 6), PIC)                          # (another chat: its own sheet)
    registry.call(at_chat(st), "hat_match", {"pictures": [PIC]})               # (another tool: its own answer)
    assert len(run.calls) == 3
    (st.workspace / "图片" / "1.jpg").write_bytes(b"\xff\xd8\xff" + b"changed")
    compare(registry, at_chat(st), PIC)                                        # (the picture changed: made again)
    assert len(run.calls) == 4


def test_no_chat_a_failed_or_pictureless_answer_or_zero_hours_keep_nothing(st, run, registry):
    sheet_answer(st, run)
    plain = Ctx(settings=st, session="s-op", workspace=st.workspace)
    compare(registry, plain, PIC)
    compare(registry, plain, PIC)                                              # (his own session: no chat, always made)
    assert len(run.calls) == 2
    run.answer = (1, "", "hat_match.py 出错")
    assert compare(registry, at_chat(st), PIC).error
    run.answer = (0, "对图单没做成：图库没有这一款", "")
    compare(registry, at_chat(st), PIC)
    sheet_answer(st, run)
    assert compare(registry, at_chat(st), PIC).images and len(run.calls) == 5  # (neither of the two was kept)
    st.sheet_repeat_hours = 0.0
    compare(registry, at_chat(st), "图片/2.jpg")
    compare(registry, at_chat(st), "图片/2.jpg")
    assert len(run.calls) == 7


def test_pictures_he_confirmed_are_said_and_all_of_them_confirmed_makes_no_sheet(st, run, registry):
    sheet_answer(st, run)
    sha = sheetseen.file_sha(st.workspace / "图片" / "1.jpg")
    sheetseen.confirm(st, {sha: "A7TEST0002-F"})
    done = compare(registry, at_chat(st), PIC)
    assert done.text.startswith(assist_tools.ALL_CONFIRMED) and "图片/1.jpg 是 A7TEST0002-F" in done.text
    assert done.images == [] and run.calls == []
    both = compare(registry, at_chat(st), PIC, "图片/2.jpg")
    assert len(run.calls) == 1 and both.images and both.text.startswith("（店主 ") and "图片/1.jpg 是 A7TEST0002-F" in both.text


def test_the_kept_answers_and_confirmations_last_for_the_window_only(tmp_path):
    st = make_settings(tmp_path)
    key = sheetseen.key_of(HER, "compare_sheet", [SHA1 + "=A7TEST0001-F"])
    assert key != sheetseen.key_of("f3" * 6, "compare_sheet", [SHA1 + "=A7TEST0001-F"])
    assert key != sheetseen.key_of(HER, "hat_match", [SHA1 + "=A7TEST0001-F"])
    sheetseen.store(st, key, "对图单：x", now=NOW)
    assert sheetseen.lookup(st, key, now=NOW + 23 * H)["text"] == "对图单：x"
    assert sheetseen.lookup(st, key, now=NOW + 25 * H) is None
    sheetseen.confirm(st, {SHA1: "A7TEST0001-F"}, now=NOW)
    assert sheetseen.confirmed(st, [SHA1, SHA2], now=NOW + H) == {SHA1: {"code": "A7TEST0001-F", "at": NOW}}
    assert sheetseen.confirmed(st, [SHA1], now=NOW + 25 * H) == {}
    st.sheet_repeat_hours = 2.0
    assert sheetseen.window_sec(st) == 2 * H and sheetseen.lookup(st, key, now=NOW + 3 * H) is None
    st.sheet_repeat_hours = "x"
    assert sheetseen.window_sec(st) == sheetseen.REPEAT_HOURS * H             # (not a number: the default)


def test_a_return_answer_attaches_two_pages_of_its_atlas_and_one_sheet(st, run, registry):
    folder = st.home / "assistant" / "sheets" / "20261216-101500"
    folder.mkdir(parents=True)
    for name in ("atlas-1.jpg", "atlas-2.jpg", "atlas-3.jpg", "sheet-1.jpg", "sheet-2.jpg"):
        (folder / name).write_bytes(b"\xff\xd8\xff" + name.encode())
    run.answer = (0, "\n".join([f"退样图鉴：{folder / 'atlas-1.jpg'}（第 1 页）", f"退样图鉴：{folder / 'atlas-2.jpg'}（第 2 页）",
                                f"退样图鉴：{folder / 'atlas-3.jpg'}（第 3 页）", f"对图单：{folder / 'sheet-1.jpg'}（x）",
                                f"对图单：{folder / 'sheet-2.jpg'}（x）"]), "")
    result = registry.call(Ctx(settings=st, session="s-op", workspace=st.workspace), "return_match",
                           {"pictures": [PIC], "creators": ["小美测试"]})
    assert [p.name for p in result.images] == ["atlas-1.jpg", "atlas-2.jpg", "sheet-1.jpg"]


def test_her_sent_codes_go_to_the_sheet_tools_as_arguments(st, run, registry):
    run.answer = (0, "{}", "")
    plain = Ctx(settings=st, session="s-op", workspace=st.workspace)
    registry.call(plain, "hat_match", {"pictures": [PIC], "creator": "小美测试", "priority_codes": ["a7test0001-f"]})
    assert run.calls[-1] == ["match", PIC, "--priority", "A7TEST0001-F", "--creator", "小美测试"]
    registry.call(plain, "compare_sheet", {"pairs": [{"picture": PIC, "code": "A7TEST0002-F"}], "creator": "小美测试"})
    assert run.calls[-1][-2:] == ["--creator", "小美测试"]
    assert registry.call(plain, "hat_match", {"pictures": [PIC], "priority_codes": ["no good"]}).error


def test_quoted_all_targets_one_version_among_two_sheets_and_a_return_atlas(d):
    sheet_look(d)
    first = d.w.state["pending_picks"][0]
    quote = d.told()[-1]
    assert "对图单 #" + first["id"] in quote
    another = copy.deepcopy(SAMPLE)
    another["best"]["1"] = "B"
    picks.remember(d.w.state, picks.clean_map(another), chat_ref=HER, task="later", now=d.clock())
    picks.remember(d.w.state, picks.clean_map(RETURN), chat_ref=HER, now=d.clock())
    d.client.replies += [rep("只确认了这张对图单。")]
    before = len(d.told())
    d.operator_says("全对", quote=quote)
    assert len(d.told()) == before + 1 and "未确认" not in d.told()[-1]
    said = model_read(d)
    assert first["id"] in said and "A7TEST0001-F" in said and "A7TEST0002-F" not in said
    assert "建单和发送仍须另行审批" in said
    assert not sheetseen.confirmed(d.settings, [SHA1], now=d.clock(), scope="later")
    assert not d.proposals._open_bundles()


@pytest.mark.parametrize("quote", ["[图片]", "对图单 #111111111111", "退样图鉴 #111111111111", "two"])
def test_missing_stale_ambiguous_or_wrong_quote_asks_only_once(d, quote):
    sheet_look(d)
    if quote == "two":
        second = picks.remember(d.w.state, picks.clean_map(RETURN), chat_ref=HER, now=d.clock())
        quote = d.told()[-1] + " 退样图鉴 #" + second
    calls, told = len(d.client.calls), len(d.told())
    d.operator_says("全对", quote=quote)
    assert len(d.client.calls) == calls and len(d.told()) == told + 1 and "未确认任何图" in d.told()[-1]
    assert not sheetseen.confirmed(d.settings, [SHA1, SHA2], now=d.clock())


def test_sheet_version_preserves_approval_header_and_partial_multi_quote(d, monkeypatch):
    from src.agent.watch import CARD_MARK, _quoted_card
    picks.sidecar_of(d.sheet).write_text(json.dumps(SAMPLE, ensure_ascii=False), encoding="utf-8")
    sent = []
    monkeypatch.setattr(d.w.mail, "add", lambda body, files, card: sent.append(body))
    d.w._post([CARD_MARK + "\n确认卡 #5001（1 项）\n正文"], [d.sheet], 5001)
    assert _quoted_card(sent[0]) == 5001
    tag = "对图单 #" + d.w.state["pending_picks"][0]["id"]
    assert tag in sent[0] and picks.sheet_reply(tag + " 全对")[1] == picks.sheet_reply("全对", sent[0])[1]
    assert picks.sheet_reply("全对", "多张图单 " + tag + "、退")[1] is False


@pytest.mark.parametrize("quoted", ["9001", "9002"])
def test_caption_or_image_id_binds_to_first_pending_even_after_restart(d, quoted):
    from agent_wechat_support import ADMIN
    sheet_look(d)
    tag = d.w.state["pending_picks"][0]["id"]
    assert f"回「对图单 #{tag[:4]} 全对」" in d.told()[-1]
    d.relay.say(ADMIN, d.told()[-1], who="me", at=int(d.clock()), server_id="9001")
    d.relay.say(ADMIN, "[图片]", who="me", at=int(d.clock()), kind="image", server_id="9002")
    second = picks.remember(d.w.state, picks.clean_map(dict(SAMPLE, creator="测试乙")), now=d.clock())
    d.w._save()
    d.restart()
    d.operator_says("全对")
    assert "多张" in d.told()[-1]
    for who, pid in (("小美测试", tag), ("测试乙", second)):
        assert who in d.told()[-1] and f"对图单 #{pid[:4]} 全对" in d.told()[-1]
    d.operator_says(f"对图单 #{second[:4]} 全对", quote="[消息]", quoted_server_id=quoted)
    assert "未确认任何图" in d.told()[-1]
    d.client.replies.append(rep("已认图"))
    d.operator_says("全对", quote="[消息]", quoted_server_id=quoted)
    assert tag in model_read(d) and "小美测试" in model_read(d)
    assert [e["id"] for e in d.w.ops_picks()] == [second]
    d.restart()
    d.operator_says("全对", quote="[消息]", quoted_server_id=quoted)
    assert "未确认任何图" in d.told()[-1]
    d.client.replies.append(rep("已认图"))
    d.operator_says("全对")
    assert "测试乙" in model_read(d) and not d.w.ops_picks()


def test_short_tag_and_expired_or_colliding_prefix(d):
    sheet_look(d)
    pid = d.w.state["pending_picks"][0]["id"]
    for bad in ("xyz", "abcdef1234567", "1111"):
        d.operator_says(f"对图单 #{bad} 全对")
        assert "未确认任何图" in d.told()[-1]
    d.client.replies.append(rep("已认图"))
    d.operator_says(f"对图单 #{pid[:4].upper()} 全对")
    assert pid in model_read(d)
    picks.remember(d.w.state, picks.clean_map(SAMPLE), task="other", now=d.clock())
    other = d.w.state["pending_picks"][-1]
    other["id"] = pid[:4] + "12345678"
    assert "未确认任何图" in d.w._quick_answer(f"对图单 #{pid[:4]} 全对")[1]
    d.clock.advance(25 * H)
    assert "未确认任何图" in d.w._quick_answer("对图单 #" + other["id"] + " 全对")[1]
