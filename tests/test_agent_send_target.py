"""P0. Offline HWND, scripted OCR, invented contact ids and loopback send ledger only."""
import logging
from unittest.mock import Mock

import pytest

from agent_wechat_support import HER
from test_agent_daily import enable
from test_agent_delegation import d
from test_agent_friend_followup import accepted, prepare
from test_agent_send_gate import make
from test_agent_wechat_send import w
from test_quiet_send import CTRL, MAIN, OWN, MainWindowScreen, rig
from src.relay.agent_send import refusal
from src.wechat import chat_chores, chat_screenshot, send_target, wcdb_backend as wcdb
from src.wechat.send_target import focused_search, read_title, search_rows
from src.wechat.window_controller import SendRefused

NAMES = ["LM迟早买手店", "抖音-小圈Lucia", "L"]
TARGET = "wxid_fake_new"
ALIAS = "unique_demo_35"


def row(t, y, x=0.15):
    return dict(t=t, x0=x, x1=x + 0.08, y0=y, y1=y + 0.018)


def results(*names, heading="联系人"):
    return [row("L", 0.04), row(heading, 0.12)] + [row(n, 0.18 + i * 0.065) for i, n in enumerate(names)]


@pytest.fixture
def desk(rig, tmp_path, monkeypatch):
    monkeypatch.chdir(tmp_path)
    backend = wcdb.WcdbBackend(bot_display_name="演示", groups=["*"])
    backend._window = rig.controller
    backend._chat_names = {TARGET: "L"}
    backend._chat_is_group = {TARGET: False}
    backend._session_names = {TARGET: "L"}
    rig.chats = [dict(chat=TARGET, name="L", kind="private")]
    rig.contacts = [dict(username="old", nickName=NAMES[0]), dict(username="other", remark=NAMES[1]),
                    dict(username=TARGET, nickname="L")]
    backend.recent_chats = Mock(return_value=rig.chats)
    backend.with_client = lambda fn: fn(Mock(get_contacts=lambda: rig.contacts))
    rig.backend = backend
    rig.titles = ["L"]
    rig.read = Mock(side_effect=lambda h: rig.titles.pop(0) if len(rig.titles) > 1 else rig.titles[0])
    backend._title_reader = rig.read
    rig.rows = results(*NAMES)
    rig.clicked = []
    # No visible focus border by default. Exercise the guarded exact-row fallback.
    monkeypatch.setattr(send_target, "focused_search", lambda hwnd: None)
    monkeypatch.setattr(send_target, "search_rows", lambda hwnd: rig.rows)
    monkeypatch.setattr(chat_chores.ChatChores, "_click_row", lambda self, h, r, **kw: rig.clicked.append(r))
    return rig


def no_delivery(desk):
    # Only the search term may have gone to Ctrl+F. No outgoing body, attachment or Enter.
    assert not any(text == "货盘" for text, _ in desk.clip)
    assert desk.keys.count(("combo", CTRL, 0x56)) <= 1
    assert ("key", 0x0D) not in desk.keys


@pytest.mark.parametrize("wrong", NAMES[:2] + ["L (2)", "L!", "l", "L…", "L."])
def test_even_if_search_opened_an_old_contact_absent_from_recent(desk, wrong):
    assert wcdb.title_verdict(wrong, "L", set(), False) == "other"
    desk.titles = [wrong, "L"]
    result = desk.backend.send_text(TARGET, "货盘")
    assert isinstance(result, SendRefused) and refusal(result).startswith("WRONG_CHAT:")
    assert desk.read.call_count == 1 and len(desk.clicked) == 1
    no_delivery(desk)


@pytest.mark.parametrize("err", [False, True])
def test_unreadable_fails_closed_every_time(desk, err):
    if err:
        desk.read.side_effect = RuntimeError("no OCR")
    else:
        desk.titles = [""]
    for n in (1, 2):
        desk.keys.clear()
        assert refusal(desk.backend.send_text(TARGET, "货盘")).startswith("UNVERIFIED_TITLE:")
        assert desk.read.call_count == n * wcdb.VERIFY_LOOKS
        no_delivery(desk)


def test_unique_third_row_and_empty_read_can_recover(desk):
    desk.titles = ["", "L"]
    assert desk.backend.send_text(TARGET, "货盘") is True
    assert desk.clicked == [desk.rows[4]]
    assert desk.keys.count(("key", 0x0D)) == 1 and desk.clip[-1][0] == "货盘"
    desk.backend.recent_chats.assert_called_with(limit=0)


@pytest.mark.parametrize("rows", [results(*NAMES[:2]), results(*NAMES, "L"), results("L", heading="群聊"),
                                  results("L", heading="聊天记录"), results("L", "L", heading="公众号"),
                                  results("聊天记录", "L"), results("L") + [row("M迟早买手店", 0.18, 0.26)]])
def test_ambiguous_missing_wrong_section_split_or_query_echo(desk, rows):
    desk.rows = rows
    result = desk.backend.send_text(TARGET, "货盘")
    assert refusal(result).startswith("AMBIGUOUS_NAME:") and not desk.clicked and not desk.read.called
    no_delivery(desk)


@pytest.mark.parametrize("source", ["recent", "contacts", "sessions", "listed"])
def test_namesake_outside_watch_list(desk, source):
    if source == "recent":
        desk.chats.append(dict(chat="unknown", name="L"))
    if source == "contacts":
        desk.contacts.append(dict(username="unknown", remark="L"))
    if source == "sessions":
        desk.backend._session_names["unknown"] = "L"
    if source == "listed":
        desk.backend._listed_private_names = lambda: {"unknown": "L"}
    assert refusal(desk.backend.send_text(TARGET, "货盘")).startswith("NAMESAKE:")
    assert not desk.clip and not desk.keys


def test_alias_is_only_a_private_search_term(desk, caplog):
    caplog.set_level(logging.DEBUG)
    desk.contacts[-1]["alias"] = ALIAS
    assert desk.backend.send_text(TARGET, "货盘")
    assert desk.clip == [(ALIAS, True), ("货盘", True)]
    assert ALIAS not in caplog.text and ALIAS not in repr(desk.backend._open_chat_check(TARGET, "L").search)
    desk.titles = [ALIAS]
    blocked = desk.backend.send_text(TARGET, "货盘")
    assert not blocked and ALIAS not in refusal(blocked) and ALIAS not in caplog.text


@pytest.mark.parametrize("alias", ["", "wxid_secret", "WXID_Secret", "bad value", ALIAS])
def test_never_search_by_internal_or_shared_identifier(desk, alias):
    desk.contacts[-1]["alias"] = alias
    desk.contacts[0]["alias"] = ALIAS.upper()
    assert desk.backend.send_text(TARGET, "货盘")
    assert desk.clip[0][0] == "L"


def test_same_name_demands_matching_alias_evidence(desk):
    desk.contacts[-1]["alias"] = ALIAS
    desk.contacts[0]["remark"] = "L"
    assert not desk.backend.send_text(TARGET, "货盘")
    no_delivery(desk)
    desk.rows = results("L") + [row("微信号：" + ALIAS, 0.21)]
    assert desk.backend.send_text(TARGET, "货盘")


def test_substring_in_full_directory_and_not_just_short_names(desk):
    desk.chats[0]["name"] = "四字测试"
    desk.contacts[-1].update(alias=ALIAS, nickname="四字测试")
    desk.contacts[0]["remark"] = "前缀四字测试后缀"
    search = desk.backend._open_chat_check(TARGET, "四字测试").search
    assert search.ambiguous and search.alias == ALIAS


@pytest.mark.parametrize("other", NAMES[:2])
def test_native_title_not_substring(desk, other):
    desk.windows[OWN] = other
    assert not desk.controller._verify_chat_title(OWN, "L")
    desk.windows[OWN] = "L"
    assert desk.controller._verify_chat_title(OWN, "L")


def test_detached_window_also_requires_positive_ocr(desk):
    desk.windows[OWN] = "L"
    desk.titles = [NAMES[1]]
    assert refusal(desk.backend.send_text(TARGET, "货盘")).startswith("WRONG_CHAT:")
    assert not desk.clip and not desk.keys and not desk.clicked
    desk.titles = ["L"]
    assert desk.backend.send_text(TARGET, "货盘")
    assert not desk.clicked and desk.clip == [("货盘", True)]


@pytest.mark.parametrize("title, name", [
    ("ACE7CN x 陈陈吖 (4)", "ACE7CN x 陈陈吖"),
    ("ACE7CN x 金融民工朱老师(酒窝妈妈) (3)", "ACE7CN x 金融民工朱老师(酒窝妈妈)"),
    ("ACE7CN x 金融民工朱…（3）", "ACE7CN x 金融民工朱老师(酒窝妈妈)"),
])
def test_group_count_and_unique_prefix(desk, title, name):
    group = "demo@chatroom"
    desk.backend._chat_names[group] = name
    desk.backend._chat_is_group[group] = True
    desk.rows = results(name, heading="群聊")
    desk.titles = [title]
    assert desk.backend.send_text(group, "货盘") is True
    assert desk.keys.count(("key", 0x0D)) == 1
    assert wcdb.title_verdict(title, name, set(), False) == "other"


def test_ambiguous_abbreviation_never_enough():
    assert wcdb.title_verdict("ACE7CN x 金融民工朱… (3)", "ACE7CN x 金融民工朱老师",
                             {"ACE7CN x 金融民工朱同学"}, True) == "other"


def test_only_the_top_right_header_can_prove_the_chat(monkeypatch):
    rows = [row("搜索", 0.04, 0.07), row("L", 0.05, 0.16), row("L", 0.16, 0.42)]
    monkeypatch.setattr(chat_screenshot, "_frame", lambda hwnd: (object(), rows))
    assert send_target.read_title(MAIN) == ""
    rows.append(row("LM迟早买手店", 0.045, 0.36))
    assert send_target.read_title(MAIN) == "LM迟早买手店"
    rows[0]["t"] = "L"
    assert send_target.read_title(MAIN) == ""


@pytest.mark.parametrize("titles", [["L", "错窗"], ["L", "L", "错窗"]])
def test_recheck_before_paste_and_before_enter(desk, titles):
    desk.titles = list(titles)
    assert not desk.backend.send_text(TARGET, "货盘")
    assert len(desk.clicked) == 1 and ("key", 0x0D) not in desk.keys
    assert desk.keys.count(("combo", CTRL, 0x56)) == len(titles) - 1


def test_real_gateway_fuse_first_bubble_plus_two_files(make, desk):
    gate = make()
    desk.titles = [NAMES[0]]
    gate.relay.agent_send._send = lambda chat, text: desk.backend.send_text(TARGET, text)
    files = [gate.upload(n)[1]["upload_id"] for n in ["货盘.png", "货盘表.png"]]
    assert gate.post("fuse", gate.ref(), text="货盘", uploads=files)[0] == 202
    gate.settle()
    status = gate.status("fuse")[1]
    assert status["status"] == "failed" and status["error"].startswith("WRONG_CHAT:")
    assert not gate.sent and len(desk.clicked) == 1
    no_delivery(desk)


@pytest.mark.parametrize("code", ["WRONG_CHAT", "UNVERIFIED_TITLE", "AMBIGUOUS_NAME", "NAMESAKE"])
def test_clear_receipt_and_no_second_bubble(w, code):
    w.settings.card_style = "clean"
    w.relay.chats[HER]["name"] = "L"
    w.propose(HER, "您好\n\n请看附件", files=[w.picture("outbox/a.png"), w.picture("outbox/b.png")])
    w.relay.outcomes = ["failed:" + code + ": " + ALIAS]
    result = w.approve()
    assert result.states == ("failed",) and len(w.relay.sends) == 1 and not w.relay.went, result.text
    assert all(x in result.text for x in ("已拦截", "未发任何文字或附件", "备注", "手动发", "L"))
    assert "可能" not in result.text and ALIAS not in result.text


def test_partial_refusal_never_claims_zero(w):
    w.settings.card_style = "clean"
    w.propose(HER, "您好\n\n请看附件")
    w.relay.outcomes = ["sent", "failed:WRONG_CHAT"]
    result = w.approve()
    assert result.states == ("unknown",) and "已有部分发出" in result.text and "未发任何" not in result.text


def test_short_friend_remind_once_and_allow_new_preview_after_rename(d):
    enable(d)
    d.settings.card_style = "clean"
    d.relay.chats[HER]["name"] = "L"
    d.relay.outcomes.append("failed:AMBIGUOUS_NAME")
    prepare(d)
    accepted(d)
    assert d.item()["state"] == "failed" and not d.relay.sends_to(HER)
    assert sum("未发任何文字或附件" in t for t in d.told()) == 1
    d.clock.advance(3601)
    prepare(d)
    accepted(d)
    assert not d.relay.sends_to(HER) and not d.proposals._open_bundles()
    d.relay.chats[HER]["name"] = "演示达人唯一备注"
    d.clock.advance(3601)
    prepare(d)
    accepted(d)
    assert len(d.relay.sends_to(HER)) == 1


def test_namesake_alias_does_not_bypass_chore_checks(desk):
    desk.contacts[-1]["alias"] = ALIAS
    desk.contacts[0]["remark"] = "L"
    assert desk.backend.chat_target(TARGET)[1]
    assert desk.backend._chore_target(TARGET)[1]["reason"] == "no_name"


def test_waiting_for_window_name_changed_then_fresh_remark(desk):
    new = "仅作测试备注"
    desk.backend.recent_chats.side_effect = [desk.chats, [dict(chat=TARGET, name=new)]]
    assert refusal(desk.backend.send_text(TARGET, "货盘")).startswith("AMBIGUOUS_NAME:")
    assert not desk.clip and not desk.keys
    desk.backend.recent_chats.side_effect = None
    desk.chats[0]["name"] = new
    desk.backend._live_display_name = lambda t: new
    desk.rows, desk.titles = results(new), [new]
    assert desk.backend.send_text(TARGET, "货盘")
    assert desk.clip[0][0] == new


def test_dropdown_reorders_before_click_no_retry(desk, monkeypatch):
    frames = Mock(side_effect=[desk.rows, results(*reversed(NAMES))])
    monkeypatch.setattr(send_target, "search_rows", frames)
    assert refusal(desk.backend.send_text(TARGET, "货盘")).startswith("AMBIGUOUS_NAME:")
    assert frames.call_count == 2 and not desk.clicked
    no_delivery(desk)


@pytest.mark.parametrize("part", [row("…", .04, .45), row("A", .04, .24), row("A", .09, .46)])
def test_never_accept_fragment_of_split_or_clipped_header(monkeypatch, part):
    rows = [row("搜索", .04, .07), row("L", .04, .36), part]
    monkeypatch.setattr(chat_screenshot, "_frame", lambda hwnd: (object(), rows))
    assert send_target.read_title(MAIN) != "L"


def test_owner_outbox_does_not_requeue_a_blocked_card():
    from src.agent.outbox import Outbox
    relay, logs = Mock(), []
    relay.deliver.return_value = ("failed", "UNVERIFIED_TITLE: " + ALIAS)
    box = Outbox(relay, lambda: 0, lambda: 1, logs.append, lambda: None)
    box.add("确认卡", card=5001)
    for _ in range(2):
        box.flush("owner")
    relay.deliver.assert_called_once()
    assert box.lost == [5001] and not box.items and ALIAS not in str(logs)


def test_relay_approval_and_notice_never_retry_a_refusal():
    from test_relay_approval import make_relay, running_job
    relay, clock, sent = make_relay()
    relay._send = Mock(return_value=SendRefused("unverified"))
    job = running_job(relay)
    relay.ask(job, {"tool": "Demo", "detail": "离线审批"})
    relay._notices.append(dict(text="离线通知", next_at=clock.now, tries=0, source="demo", queued_at=clock.now))
    relay.notify_problem = lambda: ""
    relay._send_asks()
    relay._send_notices(clock.now)
    assert relay.ask_status(1, 0) == {"status": "cancelled"} and not relay._notices
    assert relay._send.call_count == 2
    clock.now += 300
    relay._send_asks()
    relay._send_notices(clock.now)
    assert relay._send.call_count == 2


def test_window_crops_and_real_row_coordinates_with_fake_ocr(desk, monkeypatch):
    from src.wechat.ocr import win_ocr
    image = Mock(size=(1000, 1000))
    image.getpixel.return_value = (240, 240, 240)
    image.crop.side_effect = lambda box: box
    engine = Mock()

    def lines(box):
        if box == (0, 0, 480, 1000):
            return [dict(t=t, x=100, y=110+i*60, w=60, h=20) for i, t in enumerate(["联系人", *NAMES])]
        assert box == (0, 0, 1000, 120)
        return [dict(t="搜索", x=70, y=50, w=80, h=18), dict(t="L", x=360, y=50, w=12, h=18)]

    engine._recognize.side_effect = lines
    for mod in (win_ocr, chat_screenshot):
        monkeypatch.setattr(mod, "print_window", lambda hwnd: image)
        monkeypatch.setattr(mod, "WindowsOcrEngine", lambda: engine)
    monkeypatch.setattr(send_target, "search_rows", search_rows)
    monkeypatch.setattr(send_target, "read_title", read_title)
    desk.backend._title_reader = None
    assert desk.backend.send_text(TARGET, "货盘") is True
    assert [(r["t"], r["x0"], r["y0"]) for r in desk.clicked] == [("L", .1, .29)]
    assert desk.keys.count(("key", 0x0D)) == 1


def panel42(height=1230, scale=1):
    """Synthetic Contacts tab. Fixed-size dropdown on a resizable window, no real account data."""
    from src.wechat.ocr.win_ocr import rows_from_lines
    image = Mock(size=(1514 * scale, height))
    image.getpixel.return_value = (240, 240, 240)
    lines = [
        (ALIAS, 95, 40, 126, 13), ("联 系 人", 76, 79, 45, 14),
        ("小麦芽", 130, 122, 52, 16), ("微信号: " + ALIAS, 130, 152, 182, 14),
        ("群聊", 76, 197, 31, 14), ("演示群", 130, 240, 52, 16),
        ("包含:小麦芽(微信号: " + ALIAS + ")", 130, 269, 266, 14),
        ("搜索网络结果", 108, 315, 90, 14), (ALIAS, 103, 354, 126, 13),
        ("小麦芽", 136, 402, 52, 16),  # background list visible below the panel
    ]
    return rows_from_lines([dict(t=t, x=x*scale, y=y*scale, w=w*scale, h=h*scale)
                            for t, x, y, w, h in lines], image)


@pytest.mark.parametrize("height,scale", [(900, 1), (1230, 1), (1440, 1), (2160, 1), (2160, 1.5)])
def test_contacts_dropdown_on_resized_wechat42(desk, height, scale, caplog):
    desk.backend._chat_names[TARGET] = desk.backend._session_names[TARGET] = "小麦芽"
    desk.chats[0]["name"] = "小麦芽"
    desk.contacts[-1].update(alias=ALIAS, nickname="小麦芽")
    desk.rows, desk.titles = panel42(height, scale), ["小麦芽"]
    assert desk.backend.send_text(TARGET, "货盘") is True
    assert desk.clicked == [desk.rows[2]]
    assert desk.clip == [(ALIAS, True), ("货盘", True)] and ALIAS not in caplog.text
    assert desk.keys.count(("key", 0x0D)) == 1


def test_tall_dropdown_must_not_confuse_query_network_or_background_with_a_result():
    rows = panel42()
    find = send_target.exact_row
    contact = send_target.Search(False, ALIAS)
    assert find(rows, "小麦芽", send_target.Search(False, ALIAS, namesake=True)) is rows[2]
    assert find(rows, ALIAS, contact) is None
    assert find(rows, "演示群", contact) is None
    assert find(rows, "小麦芽", send_target.Search(True)) is None
    assert find(rows[1:], "小麦芽", contact) is None  # no anchor above high section
    assert find(rows[:1] + rows[2:], "小麦芽", contact) is None
    assert find(rows[:2] + rows[4:], "小麦芽", contact) is None
    assert find(rows[:4] + rows[7:], "小麦芽", contact) is rows[2]
    assert find(rows[:2] + rows[7:], "小麦芽", contact) is None
    assert find(rows + [row("小麦芽", .146)], "小麦芽", contact) is None
    assert find(rows + [row("店", .101, .13)], "小麦芽", contact) is None
    rows[3]["t"] = "微信号：another_demo"
    assert find(rows, "小麦芽", contact) is None


def test_tall_dropdown_still_requires_positive_chat_title(desk, caplog):
    desk.contacts[-1]["alias"] = ALIAS
    desk.rows = panel42()
    desk.rows[2]["t"] = "L"
    desk.titles = ["其他好友"]
    assert refusal(desk.backend.send_text(TARGET, "货盘")).startswith("WRONG_CHAT:")
    assert desk.clicked == [desk.rows[2]] and ALIAS not in caplog.text
    no_delivery(desk)


def test_split_alias_must_be_complete_and_on_the_contact_detail_line(caplog):
    rows = panel42()
    search = send_target.Search(False, ALIAS, namesake=True)
    rows[3].update(t="微信号：", x1=.117)
    value = dict(rows[3], t=ALIAS, x0=.12, x1=.20)
    assert send_target.exact_row(rows + [value], "小麦芽", search) is rows[2]
    assert send_target.exact_row(rows + [value, dict(value, t="X", x0=.21, x1=.22)], "小麦芽", search) is None
    assert send_target.exact_row(rows, "小麦芽", search) is None
    assert "alias not verified" in caplog.text and ALIAS not in caplog.text


@pytest.mark.parametrize("stage", ["read", "recheck", "select"])
def test_search_failures_only_log_the_stage(desk, monkeypatch, caplog, stage):
    desk.contacts[-1]["alias"] = ALIAS
    error = RuntimeError(ALIAS)
    if stage == "select":
        monkeypatch.setattr(chat_chores.ChatChores, "_click_row", Mock(side_effect=error))
    else:
        frames = [error] if stage == "read" else [desk.rows, error]
        monkeypatch.setattr(send_target, "search_rows", Mock(side_effect=frames))
    result = desk.backend.send_text(TARGET, "货盘")
    assert refusal(result).startswith("AMBIGUOUS_NAME:")
    assert "stage=" + stage in caplog.text and ALIAS not in caplog.text + refusal(result)
    no_delivery(desk)


def search_image(typed, scale=1, *, active=True, filled=False):
    """Invented Qt field. No real screenshots, contact data or OCR results."""
    from PIL import Image, ImageDraw
    frame = Image.new("RGB", (1514 * scale, 1230 * scale), "#eeeeee")
    draw = ImageDraw.Draw(frame)
    box = tuple(c * scale for c in (62, 30, 324, 63))
    green = "#07c160"
    draw.rounded_rectangle(box, radius=6*scale, width=scale, outline=green if active else "#dddddd",
                           fill=green if filled else "white")
    if typed:
        draw.rectangle(tuple(c * scale for c in (95, 40, 200, 52)), fill="black")
    return frame


@pytest.fixture
def direct(desk, monkeypatch):
    from src.wechat.ocr import win_ocr
    desk.contacts[-1]["alias"] = ALIAS
    desk.frames = Mock(side_effect=[search_image(False), search_image(True), search_image(False, active=False)])
    monkeypatch.setattr(win_ocr, "print_window", desk.frames)
    monkeypatch.setattr(send_target, "focused_search", focused_search)
    desk.dropdown = Mock(side_effect=AssertionError("unique queries must skip the dropdown"))
    monkeypatch.setattr(send_target, "search_rows", desk.dropdown)
    return desk


@pytest.mark.parametrize("scale", [1, 2])
def test_only_focused_outline_is_a_search_box(scale):
    assert send_target._search_outline(search_image(True, scale))
    assert not send_target._search_outline(search_image(True, scale, active=False))
    assert not send_target._search_outline(search_image(True, scale, filled=True))


@pytest.mark.parametrize("name", ["L", "演示唯一长昵称"])
def test_private_unique_alias_opens_without_dropdown_then_checks_title(direct, name, caplog):
    direct.backend._chat_names[TARGET] = direct.backend._session_names[TARGET] = name
    direct.contacts[-1]["nickname"] = direct.chats[0]["name"] = name
    direct.titles = [name]
    assert direct.backend.send_text(TARGET, "货盘") is True
    assert direct.clip == [(ALIAS, True), ("货盘", True)]
    assert not direct.clicked and not direct.dropdown.called and direct.read.call_count == 3
    assert direct.keys.count(("key", 0x0D)) == 2 and ALIAS not in caplog.text


@pytest.mark.parametrize("other", ["L (5)", "L店", "演示群 (3)", "", "L…"])
def test_alias_search_may_open_a_group_or_wrong_contact_but_never_sends(direct, other):
    direct.titles = [other]
    result = direct.backend.send_text(TARGET, "货盘")
    assert refusal(result).startswith("WRONG_CHAT:" if other else "UNVERIFIED_TITLE:")
    assert direct.clip == [(ALIAS, True)] and not direct.dropdown.called
    assert direct.keys.count(("key", 0x0D)) == 1  # search only
    assert direct.keys.count(("combo", CTRL, 0x56)) == 1


@pytest.mark.parametrize("title", ["唯一演示群 (3)", "唯一演示群", "唯一演示群分群 (4)"])
def test_group_search_uses_full_name_and_still_checks_group_type(direct, title):
    group, name = "example@chatroom", "唯一演示群"
    direct.chats.append(dict(chat=group, name=name, kind="group"))
    direct.backend._chat_names[group] = name
    direct.backend._chat_is_group[group] = True
    direct.titles = [title]
    result = direct.backend.send_text(group, "货盘")
    ok = title == "唯一演示群 (3)"
    assert bool(result) == ok and not direct.dropdown.called and not direct.clicked
    assert direct.clip[0][0] == name and len(direct.clip) == 1 + int(ok)
    assert direct.keys.count(("key", 0x0D)) == 1 + int(ok)


@pytest.mark.parametrize("reason", ["unchanged", "blur", "resize", "exception", "stuck"])
def test_no_send_if_focus_or_opening_is_not_proven(direct, reason, caplog):
    before, after = search_image(False), search_image(True)
    second = {"unchanged": before, "blur": search_image(True, active=False), "resize": search_image(True, 2),
              "exception": RuntimeError(ALIAS), "stuck": after}[reason]
    direct.frames.side_effect = [before, second] + [after] * 4
    assert not direct.backend.send_text(TARGET, "货盘")
    assert direct.clip == [(ALIAS, True)] and not direct.dropdown.called and not direct.read.called
    assert direct.keys.count(("key", 0x0D)) == int(reason == "stuck")
    assert ALIAS not in caplog.text


def test_duplicate_or_ambiguous_search_is_not_direct(desk):
    desk.contacts[-1]["alias"] = ALIAS
    desk.contacts[0]["remark"] = "L"
    assert not desk.backend._open_chat_check(TARGET, "L").search.direct
    desk.contacts[0].pop("remark")
    desk.contacts[0]["alias"] = ALIAS.upper()
    assert not desk.backend._open_chat_check(TARGET, "L").search.direct
    desk.contacts[0].pop("alias")
    desk.chats.append(dict(chat="other@chatroom", name="合作群一号"))
    assert not desk.backend._open_chat_check("team@chatroom", "合作群").search.direct
    assert desk.backend._open_chat_check("team@chatroom", "合作群一号").search.blocked
    desk.backend.recent_chats.return_value = None
    assert not desk.backend._open_chat_check(TARGET, "L").search.direct


def test_lost_focus_before_navigation_enter(direct):
    def capture(hwnd):
        if direct.frames.call_count == 2:
            direct.desktop.foreground = 777
        return search_image(direct.frames.call_count == 2)
    direct.frames.side_effect = capture
    assert not direct.backend.send_text(TARGET, "货盘")
    no_delivery(direct)


@pytest.mark.parametrize("opened", ["L", "L买手店", "包含该好友的群 (3)"])
def test_separate_search_and_send_enters(direct, monkeypatch, opened):
    from src.wechat import window_controller as wc
    screen = MainWindowScreen(direct, chats=[opened])
    screen.boxes[opened] = "未发送的原草稿"
    before = search_image(False)
    filled = search_image(True)
    closed = search_image(False, active=False)
    direct.frames.side_effect = lambda h: (filled if screen.search else before) if screen.focus == "search" else closed
    direct.backend._title_reader = lambda h: screen.chat
    monkeypatch.setattr(wc, "send_combo", screen.combo)

    def press(vk):
        if screen.focus == "search":
            assert screen.search == ALIAS
            screen.search = opened  # mock WeChat's alias lookup returning the candidate
        screen.press(vk)

    monkeypatch.setattr(wc, "press_key", press)
    result = direct.backend.send_text(TARGET, "货盘")
    assert not direct.dropdown.called
    if opened == "L":
        assert result is True and screen.sent == [("L", "货盘")]
    else:
        assert refusal(result).startswith("WRONG_CHAT:")
        assert not screen.sent and screen.boxes[opened] == "未发送的原草稿"


def test_slow_open_waits_without_another_navigation_enter(direct):
    filled = search_image(True)
    direct.frames.side_effect = [search_image(False), filled, filled, filled, search_image(False, active=False)]
    assert direct.backend.send_text(TARGET, "货盘") is True
    assert direct.keys.count(("key", 0x0D)) == 2 and not direct.dropdown.called


@pytest.mark.parametrize("titles", [["L", "另一人"], ["L", "L", "另一人"]])
def test_direct_open_rechecks_before_paste_and_send_enter(direct, titles):
    direct.titles = list(titles)
    assert refusal(direct.backend.send_text(TARGET, "货盘")).startswith("WRONG_CHAT:")
    assert direct.keys.count(("key", 0x0D)) == 1
    assert direct.keys.count(("combo", CTRL, 0x56)) == len(titles) - 1
