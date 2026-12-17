"""P12: the confirmation card made short and every part of a long one answerable.

* A card too long for one message is cut in parts; from the second part on, the second line says whose it is
  (「确认卡 #N（续）」), so his 「取消」 / 「执行」 quoting ANY part reaches the card (a quoted how-to line counts too).
* ``agent.card_style`` compact (the default): a send says what goes once (no 「发到」 line, no boilerplate), a filled form is
  one counting line (new cells by rows, the pictures put in) plus every overwrite and warning in full, the 图 lines of what
  is attached anyway are left out, and a look that filed a card sends no summary after it (it stays in his history).
  verbose: as before.

Against the fake relay of agent_wechat_support.py; all names, codes and texts are invented.
"""

import json

import pytest

from agent_wechat_support import ADMIN, HER, PNG
from test_agent_loop import rep
from test_agent_watch import C, Door, M, OK_TEXT, T0, proposing_run
from test_agent_watch_mail import refuse_operator_sends
from test_agent_wechat_send import World, w  # noqa: F401 (fixture)

from src.agent import changes, watch
from src.agent import settings as agent_settings
from src.agent.lookmsg import PART_CHARS
from src.agent.words import CARD_MARK, MODEL_MARK

SENTENCE = "样品已经安排好了，明天下午发顺丰，到了麻烦老师拍一下开箱。"     # (29 characters)
LONG = [f"第{i}条：" + SENTENCE * 44 for i in (1, 2, 3)]               # (1 280 characters each: three of them fill three parts)


@pytest.fixture
def d(tmp_path, monkeypatch):
    door = Door(tmp_path, monkeypatch)
    yield door
    door.stop()


def long_card_look(d):
    """A look that proposes three long replies to her: one card of three items, cut in parts."""
    d.client.replies += [rep("", *[("propose_wechat_send", {"chat": HER, "text": t}) for t in LONG]), rep("提议了三条回复")]
    d.look()
    parts = [t for t in d.told() if t.startswith(C)]
    assert len(parts) >= 3, parts
    return parts


# ── a card in parts: every part says whose it is ──────────────────────────────────────────────────────────────────────

def test_every_part_of_a_long_card_after_the_first_says_whose_it_is_and_none_is_too_long(d):
    parts = long_card_look(d)
    assert parts[0].startswith(C + "确认卡 #5001（3 项；") and "（续）" not in parts[0]
    for part in parts[1:]:
        assert part.startswith(C + "确认卡 #5001（续）\n"), part[:80]
    assert all(len(p) <= PART_CHARS for p in parts)
    assert "回「执行 5001」全部执行" in parts[-1] and all("回「执行 5001」" not in p for p in parts[:-1])
    body = "".join(p.split("\n", 2 if p is not parts[0] else 1)[-1] for p in parts)
    assert all(t in body.replace("\n", "") for t in LONG)                # (nothing of the card is lost between the parts)


def test_quoting_a_middle_part_of_a_long_card_with_cancel_cancels_that_card(d):
    parts = long_card_look(d)
    middle = parts[1]
    assert "（3 项；" not in middle and "回「执行" not in middle          # (neither the header nor the how-to line is in it)
    calls = len(d.client.calls)
    d.operator_says("取消", quote=middle)
    assert [d.item(5001, n)["state"] for n in (1, 2, 3)] == ["cancelled"] * 3
    assert d.relay.sends_to(HER) == [] and len(d.client.calls) == calls   # (code, not a model turn)
    assert "取消了 #5001" in d.told()[-1]


def test_quoting_the_last_part_of_a_long_card_with_execute_executes_that_card(d):
    parts = long_card_look(d)
    calls = len(d.client.calls)
    d.operator_says("执行", quote=parts[-1])
    assert sorted(d.relay.sends_to(HER)) == sorted(LONG) and len(d.client.calls) == calls
    assert "执行 #5001" in d.told()[-1]


def test_a_quote_names_its_card_by_the_header_the_continued_line_or_the_how_to_line_and_by_nothing_else():
    how_to = "回「执行 5007」全部执行｜「执行 5007 的 1、3」只执行这几项｜「取消 5007」不做"
    assert watch.resolve_quoted_approval("取消", f"{CARD_MARK}\n确认卡 #5007（续）\n   内容：……") == "取消 5007"
    assert watch.resolve_quoted_approval("执行 2", f"{CARD_MARK}\n确认卡 #5007（续）\n   内容：……") == "执行 5007 的 2"
    assert watch.resolve_quoted_approval("执行", f"{CARD_MARK}\n   内容：……\n{how_to}") == "执行 5007"      # (a part of
    assert watch.resolve_quoted_approval("不发", f"{CARD_MARK}\n   内容：……\n{how_to}") == "取消 5007"      #  an old card)
    assert watch.resolve_quoted_approval("取消", f"{CARD_MARK}\n   内容：……\n只执行这几项｜「取消 5007」不做") == "取消 5007"
    assert watch.resolve_quoted_approval("取消", f"{CARD_MARK}\n确认卡 #5007（续）\n{how_to.replace('5007', '5008')}") \
        == "取消 5007"                                                       # (the first line that names one decides)
    # what is not a card's own line names nothing: an item's indented value, a model's message, no mark
    assert watch.resolve_quoted_approval("取消", f"{CARD_MARK}\n   内容：说一下确认卡 #5009 的事") is None
    assert watch.resolve_quoted_approval("取消", f"{CARD_MARK}\n   内容：｜「取消 5009」不做") is None
    assert watch.resolve_quoted_approval("取消", f"{CARD_MARK}\n   内容：回「执行 5009」") is None
    assert watch.resolve_quoted_approval("取消", f"{CARD_MARK}\n1. 发文件 · 表｜「取消 5009」") is None   # (an item's title)
    assert watch.resolve_quoted_approval("取消", f"{MODEL_MARK}\n确认卡 #5007（续）") is None
    assert watch.resolve_quoted_approval("取消", f"确认卡 #5007（续）\n{how_to}") is None


@pytest.mark.parametrize("gap", [" ", "\n", "\r\n"])
def test_quote_prefers_the_header_and_checks_the_whole_legacy_footer(gap):
    mark = f"  {CARD_MARK}{gap}"
    footer = "回「执行 5177」全部执行｜「执行 5177 的 1、3」只执行这几项｜「取消 5177」不做"
    tail = f"内容：提及确认卡 #5009{gap}{footer}  "
    assert watch.resolve_quoted_approval("执行1", mark + tail) == "执行 5177 的 1"
    for header in ("确认卡 #5178（2 项；24 小时内有效）", "确认卡 #5178（续）"):
        assert watch.resolve_quoted_approval("取消", mark + header + gap + tail) == "取消 5178"
    for fake in (f"1. 发微信{gap}确认卡 #5009（续）", f"内容：{footer}", f"内容：{gap}{footer} 后面还有正文",
                 f"内容：{gap}{footer.replace('取消 5177', '取消 5009')}", "1. 发文件 · 表｜「取消 5009」不做",
                 "确认卡 #5177000（续）", "内容：只执行这几项｜「取消 5009」不做"):
        assert watch.resolve_quoted_approval("执行", mark + fake) is None, fake
        assert not watch._is_approval_line({"text": "改成：新的话", "quote": mark + fake}), fake


# ── compact cards: a send ─────────────────────────────────────────────────────────────────────────────────────────────

def test_a_compact_send_card_says_what_goes_once_and_a_verbose_one_as_before(w):
    assert not w.propose(text=OK_TEXT).error
    card = w.proposals.card("s1", w.turn)
    assert card.splitlines() == ["确认卡 #5001（1 项；24 小时内有效，放久了先重新预览）", "1. 发微信 · 「小美测试」私聊",
                                 f"   内容：{OK_TEXT}",
                                 "回「执行 5001」全部执行｜「执行 5001 的 1、3」只执行这几项｜「取消 5001」不做"]
    w.settings.card_style = "verbose"
    assert not w.propose(text="另一句话").error
    card = w.proposals.card("s1", w.turn)
    assert "发到：「小美测试」的私聊" in card and "第 1 条（共 1 条）：另一句话" in card and "一个字不改" in card
    assert "超过 24 小时作废" in card


# ── compact cards: a filled form ──────────────────────────────────────────────────────────────────────────────────────

COLUMNS = "ABCDEFGHIJKL"


def filled_form(w, over=(), warnings=(), pictures=3):
    """``outbox/选品表-已填.xlsx`` with the record a fill tool leaves: 36 new cells (A2:L4), the pictures put in, ``over``
    (overwrites) and ``warnings``.  The send door reads the record, not the cells: invented bytes do."""
    out = w.work / "outbox" / "选品表-已填.xlsx"
    out.parent.mkdir(parents=True, exist_ok=True)
    out.write_bytes(b"PK\x03\x04" + "编造的表格内容".encode("utf-8") * 40)
    put = []
    for i in range(1, pictures + 1):
        picture = w.work / "图片" / f"款{i}.png"
        picture.parent.mkdir(parents=True, exist_ok=True)
        picture.write_bytes(PNG + bytes([i]))
        put.append({"path": f"图片/款{i}.png", "sha256": changes.sha256_of(picture)})
    writes = [f"{c}{r}: (空) → 「值{c}{r}」" for r in (2, 3, 4) for c in COLUMNS] + list(over)
    changes.write(out, "达人选品表.xlsx", writes, put, list(warnings))
    return "outbox/选品表-已填.xlsx"


def test_a_36_cell_fill_is_one_counting_line_on_a_compact_card(w):
    assert not w.propose(text="老师，表格填好了", files=[filled_form(w)]).error
    card = w.proposals.card("s1", w.turn)
    assert ("   表格变更：由「达人选品表.xlsx」填出，新增 36 格（第 2–4 行）、插图 3 张（款1.png、款2.png、款3.png）、无覆盖（详见附件）"
            in card.splitlines())
    assert "(空) →" not in card and "改了" not in card and "填出来的" not in card
    assert len(card.splitlines()) <= 10                              # (header, item, 内容, 附件, the line, its 图 lines, how-to)
    assert all(not line.startswith("   图：") or line[len("   图："):] in (
        "outbox/选品表-已填.xlsx", "图片/款1.png", "图片/款2.png", "图片/款3.png") for line in card.splitlines())


def test_a_compact_card_still_lists_every_overwrite_and_every_warning_in_full(w):
    over = ["Q3: 「旧的链接说明」 → 「新的链接说明」（覆盖了原来的内容）", "R4: 「8」 → 「12」（覆盖了原来的内容）"]
    rel = filled_form(w, over=over, warnings=["表里找不到「直播日期」这一栏"], pictures=5)
    assert not w.propose(text="老师，表格填好了", files=[rel]).error
    lines = w.proposals.card("s1", w.turn).splitlines()
    assert ("   表格变更：由「达人选品表.xlsx」填出，新增 36 格（第 2–4 行）、插图 5 张（款1.png、款2.png、款3.png…）、覆盖 2 处（详见附件）"
            in lines)
    assert "     覆盖：Q3: 「旧的链接说明」 → 「新的链接说明」（覆盖了原来的内容）" in lines
    assert "     覆盖：R4: 「8」 → 「12」（覆盖了原来的内容）" in lines
    assert "     副本里没有或者变了样：表里找不到「直播日期」这一栏" in lines


def test_the_record_itself_keeps_every_write_and_a_verbose_card_lists_them_as_before(w):
    rel = filled_form(w)
    state, record = changes.check(w.work / rel)
    assert state == "ok" and len(record["writes"]) == 36
    verbose = changes.card_lines(record)
    assert verbose[0] == "这份文件是从「达人选品表.xlsx」填出来的，改了 36 处：" and verbose[1] == "  A2: (空) → 「值A2」"
    assert "  ……还有 6 处" in verbose and len([x for x in verbose if "(空) →" in x]) == changes.SHOWN_WRITES
    w.settings.card_style = "verbose"
    assert not w.propose(text="老师，表格填好了", files=[rel]).error
    assert "  A2: (空) → 「值A2」" in w.proposals.card("s1", w.turn)


def test_compact_lines_count_a_deck_and_cut_a_long_list_of_overwrites():
    deck = {"file": "手卡-已填.pptx", "source": "手卡模板.pptx", "pictures": [{"path": "图片/款1.png", "sha256": "0" * 64}],
            "writes": ["handle「标题」: (空) → 「测试贝雷帽」", "handle「价格」: 「59」 → 「49」",
                       "handle「主图」: 图片换成 款1.png"], "warnings": []}
    assert changes.compact_lines(deck) == ["PPT 变更：由「手卡模板.pptx」填出，改了 2 处文字、插图 1 张（款1.png）、无覆盖（详见附件）"]
    many = {"file": "表.xlsx", "source": "模板.xlsx", "pictures": [],
            "writes": [f"B{r}: 「旧{r}」 → 「新{r}」（覆盖了原来的内容）" for r in range(2, 34)], "warnings": []}
    lines = changes.compact_lines(many)
    assert lines[0] == "表格变更：由「模板.xlsx」填出，覆盖 32 处（详见附件）"
    assert len(lines) == 1 + changes.SHOWN_WRITES + 1 and lines[-1] == "  ……还有 2 处覆盖：发之前请打开文件看一眼"
    one = {"file": "表.xlsx", "source": "模板.xlsx", "writes": ["C7: (空) → 「x」"], "pictures": [], "warnings": []}
    assert changes.compact_lines(one) == ["表格变更：由「模板.xlsx」填出，新增 1 格（第 7 行）、无覆盖（详见附件）"]
    assert changes.card_lines(one, compact=True) == changes.compact_lines(one)


# ── compact cards at the door: no 图 line for what goes with the card, no summary after it ───────────────────────────

CARD = """确认卡 #5003（1 项；24 小时内有效，放久了先重新预览）
1. 发微信 · 「小美测试」私聊
   内容：表格填好了
   附件：选品表-已填.xlsx
   图：outbox/选品表-已填.xlsx
   图：图片/款1.png
   图：图片/款2.png
   图：assets/货盘/货盘.png
回「执行 5003」全部执行｜「执行 5003 的 1、3」只执行这几项｜「取消 5003」不做"""


def test_a_compact_card_at_the_door_leaves_out_the_picture_lines_of_what_goes_with_it(d):
    sent = d.settings.workspace / "图片" / "款1.png"
    sent.parent.mkdir(parents=True, exist_ok=True)
    sent.write_bytes(PNG)
    d.w._send_card(CARD, [str(sent)])
    d.step()
    told = d.told()
    assert len(told) == 1 and "图：图片/款2.png" in told[0]               # (not attached, not named: still said)
    for gone in ("图：outbox/选品表-已填.xlsx", "图：图片/款1.png", "图：assets/货盘/货盘.png"):
        assert gone not in told[0]
    assert "附件：选品表-已填.xlsx" in told[0] and "回「执行 5003」" in told[0]
    d.settings.card_style = "verbose"
    d.w._send_card(CARD, [str(sent)])
    d.step()
    assert all(f"图：{x}" in d.told()[-1] for x in ("outbox/选品表-已填.xlsx", "图片/款2.png", "assets/货盘/货盘.png"))


LONG_SUMMARY = "我看了她最近的话：她要两顶米白色的贝雷帽，地址没变，" * 4 + "提议了一条回复，等你批准。"


def test_a_compact_look_sends_the_card_and_the_notice_but_not_the_summary_which_stays_in_his_history(d):
    proposing_run(d)
    d.client.replies.insert(2, rep("", ("notify_operator", {"text": "她问能不能下周再寄，我先没答应"})))
    d.client.replies[-1:] = [rep(LONG_SUMMARY)]
    d.look()
    told = d.told()
    assert len(told) == 2 and told[0].startswith(C + "确认卡 #5001") and told[1] == M + "关于「小美测试」：她问能不能下周再寄，我先没答应"
    history = json.dumps(d.w._op.history, ensure_ascii=False)
    assert "我看了她最近的话" in history and "这段没有发" in history


def test_a_verbose_look_still_sends_a_long_summary_after_the_card(d):
    d.settings.card_style = "verbose"
    proposing_run(d)
    d.client.replies.insert(2, rep("", ("notify_operator", {"text": "她问能不能下周再寄，我先没答应"})))
    d.client.replies[-1:] = [rep(LONG_SUMMARY)]
    d.look()
    told = d.told()
    assert len(told) == 3 and told[0].startswith(C) and told[1].startswith(M + "我看了她最近的话")
    assert told[2] == M + "关于「小美测试」：她问能不能下周再寄，我先没答应"


def test_a_compact_card_that_never_got_through_is_told_with_the_next_message_that_does(d, monkeypatch):
    """No summary waits behind a compact card: the notice of a card that never got through comes, as outbox.py says,
    right after the next message to him that does (here: the answer to his own line)."""
    proposing_run(d)
    refuse_operator_sends(d, monkeypatch, 404, {"error": "not found", "why": "这个号的聊天列表里没有这个 ref"},
                          until=lambda: d.clock() > T0 + 2000)
    d.look()
    for _ in range(10):
        d.step(100)
    assert d.w.mail.lost == [5001] and d.relay.sends_to(ADMIN) == []
    d.step(2000)
    assert d.told() == [] and d.w.mail.lost == [5001]                   # (nothing was behind the card: still remembered)
    d.operator_says("待办")
    told = d.told()
    assert len(told) == 2 and "5001" in told[0] and told[1] == "确认卡 #5001 之前没发到你这里，回「看 5001」可以再看一遍"
    d.operator_says("看 5001")
    assert d.told()[-1].startswith(C + "确认卡 #5001（1 项；24 小时内有效")

# ── the settings ──────────────────────────────────────────────────────────────────────────────────────────────────────

def test_card_style_and_the_two_answer_windows_are_settings_whose_values_are_checked(tmp_path):
    home = tmp_path / "h"
    home.mkdir()
    config = home / "config.json"

    def load(agent):
        config.write_text(json.dumps({"agent": agent}), encoding="utf-8")
        return agent_settings.load(config)

    st = load({})
    assert (st.card_style, st.quick_answer_hours, st.sheet_repeat_hours) == ("compact", 24.0, 24.0)
    assert agent_settings.compact_cards(st) and agent_settings.compact_cards(object())   # (no such field: the default)
    st = load({"card_style": "verbose", "quick_answer_hours": 6, "sheet_repeat_hours": 0})
    assert (st.card_style, st.quick_answer_hours, st.sheet_repeat_hours) == ("verbose", 6.0, 0.0)
    assert not agent_settings.compact_cards(st)
    for bad in ({"card_style": "short"}, {"card_style": 1}, {"quick_answer_hours": 0}, {"quick_answer_hours": 73},
                {"quick_answer_hours": True}, {"sheet_repeat_hours": -1}, {"sheet_repeat_hours": 169},
                {"sheet_repeat_hours": "24"}):
        with pytest.raises(agent_settings.SettingsError):
            load(bad)
    assert {"card_style", "quick_answer_hours", "sheet_repeat_hours"} <= set(agent_settings.DEFAULTS)
