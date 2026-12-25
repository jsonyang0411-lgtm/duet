"""Keyboard sends. Offline HWND, invented contact ids and loopback send ledger only."""
import logging
from types import SimpleNamespace
from unittest.mock import Mock, patch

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
from src.wechat.window_controller import SendRefused

NAMES = ["LM迟早买手店", "抖音-小圈Lucia", "L"]
TARGET = "wxid_fake_new"
ALIAS = "unique_demo_35"


def row(t, y, x=0.15):
    return dict(t=t, x0=x, x1=x + 0.08, y0=y, y1=y + 0.018)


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
                    dict(username=TARGET, nickname="L", alias=ALIAS)]
    backend.recent_chats = Mock(return_value=rig.chats)
    backend.with_client = lambda fn: fn(Mock(get_contacts=lambda: rig.contacts))
    rig.backend = backend
    from src.wechat.ocr import win_ocr
    rig.read = Mock(side_effect=AssertionError("keyboard sends must not read the screen"))
    backend._title_reader = rig.read
    monkeypatch.setattr(send_target, "read_title", rig.read)
    monkeypatch.setattr(win_ocr, "print_window", rig.read)
    monkeypatch.setattr(chat_chores.ChatChores, "_click_row", rig.read)
    yield rig
    rig.read.assert_not_called()


@pytest.mark.parametrize("name", ["L", *NAMES[:2], "长昵称示例", "🌸", "名字 (3)"])
@pytest.mark.parametrize("quiet", [True, False])
def test_alias_replaces_the_search_term_only(desk, name, quiet, caplog):
    from src.wechat import window_controller as wc
    caplog.set_level(logging.DEBUG)
    desk.backend._chat_names[TARGET] = desk.chats[0]["name"] = name
    desk.contacts[-1]["nickname"] = name
    if not quiet:
        desk.controller._quiet = None
        desk.activate.side_effect = desk.desktop.bring_forward
    with patch.object(wc.time, "sleep") as sleep:
        assert desk.backend.send_text(TARGET, "货盘") is True
    assert desk.clip == [(ALIAS, True), ("货盘", quiet)]
    assert desk.keys == [("combo", CTRL, key) for key in (0x32, 0x46, 0x41, 0x56)] + [
        ("key", 13), ("combo", CTRL, 0x41), ("combo", CTRL, 0x56), ("key", 13)]
    sleep.assert_any_call(desk.controller.SEARCH_POPULATE_DELAY)
    sleep.assert_any_call(desk.controller.SELECT_RESULT_DELAY)
    assert ALIAS not in caplog.text
    assert ALIAS not in repr(desk.backend._check_kwargs(TARGET, name)["check"].search)


def test_l_never_searches_by_nickname_even_with_an_identically_named_window(desk, monkeypatch):
    from src.wechat import window_controller as wc
    desk.windows[OWN] = "L"
    desk.contacts[0]["remark"] = "L"
    screen = MainWindowScreen(desk, chats=NAMES)
    screen.boxes[NAMES[0]] = "未发送的原草稿"
    monkeypatch.setattr(wc, "send_combo", screen.combo)

    def press(key):
        if screen.focus == "search":
            assert screen.search == ALIAS
            screen.chats = ["L"]
            screen.search = "L"  # the simulated directory resolved the alias
        screen.press(key)

    monkeypatch.setattr(wc, "press_key", press)
    assert desk.backend.send_text(TARGET, "货盘") is True
    assert screen.sent == [("L", "货盘")]
    assert screen.boxes[NAMES[0]] == "未发送的原草稿"


@pytest.fixture
def linked(desk, tmp_path):
    """Real candidate judgement, number clearing and PRM schema, with a fake friend manager."""
    from src.prm.store import PrmStore
    from test_friend_adds import World, buyin_event, friend

    path = tmp_path / "fake business.db"
    with patch("test_friend_adds.PrmStore", return_value=PrmStore(path)):
        world = World(tmp_path)
    try:
        add_id = world.adds.offer_from_buyin(buyin_event(contact={"wechat": ALIAS.lower()}))["id"]
        assert world.adds.confirm(add_id)["state"] == "requested"
        world.later(90)
        candidate = world.adds.on_new_friend(friend(wxid=ALIAS, added_at=world.clock.now))
        world.later(61)
        world.adds.link(add_id, ALIAS, actor="auto", auto=candidate)
        assert not world.record(add_id)["wechat"]
        desk.backend._config = SimpleNamespace(prm_copilot="on", prm_db=str(path))
        desk.backend._chat_names = desk.backend._session_names = {ALIAS: "L"}
        desk.backend._chat_is_group = {ALIAS: False}
        desk.chats[0]["chat"] = ALIAS
        desk.contacts[-1] = dict(username=ALIAS, nickname="L", alias="")
        yield world, add_id
    finally:
        world.stop()


def test_confirmed_old_wechat_id_used_for_text_and_picture(desk, linked, tmp_path, monkeypatch, caplog):
    caplog.clear()
    caplog.set_level(logging.DEBUG)
    picture = tmp_path / "catalogue.png"
    picture.write_bytes(b"offline")
    paste = Mock(return_value=True)
    monkeypatch.setattr(desk.controller, "_clipboard_file", paste)
    assert desk.backend.send_text(ALIAS, "货盘") is True
    assert desk.backend.send_file(ALIAS, str(picture)) is True
    assert desk.clip == [(ALIAS, True), ("货盘", True), (ALIAS, True)]
    paste.assert_called_once_with(str(picture), MAIN)
    assert ALIAS not in caplog.text + repr(desk.backend._check_kwargs(ALIAS, "L")["check"].search)


@pytest.mark.parametrize("case", ["no_contact", "no_session", "no_field", "wxid_only", "invalid_alias",
                                  "other_id", "other_alias", "remark", "two_rows", "different_case",
                                  "inactive", "undone", "no_db", "no_attempt", "remark_only", "wrong_candidate",
                                  "tie", "old_request", "unlinked", "revoked_under_lock"])
def test_custom_username_is_never_sufficient_on_its_own(desk, linked, case, tmp_path):
    world, add_id = linked
    if case == "no_contact":
        desk.contacts.pop()
    elif case == "no_session":
        desk.chats.clear()
    elif case == "no_field":
        desk.contacts[-1].pop("alias")
    elif case == "wxid_only":
        desk.contacts[-1] = dict(wxid=ALIAS, alias="")
    elif case == "invalid_alias":
        desk.contacts[-1]["alias"] = "wxid_private"
    elif case == "other_id":
        desk.contacts[0]["username"] = "x" + ALIAS.upper()
    elif case == "other_alias":
        desk.contacts[0]["alias"] = ALIAS.upper()
    elif case == "remark":
        desk.contacts[0]["remark"] = "前缀 " + ALIAS.upper()
    elif case == "two_rows":
        desk.contacts.append(dict(desk.contacts[-1]))
    elif case == "different_case":
        desk.contacts[-1]["username"] = ALIAS.upper()
    elif case == "inactive":
        world.store.update_party(world.record(add_id)["party_id"], active=False)
    elif case == "unlinked":
        record = world.record(add_id)
        assert world.store.delete_creator_link(record["party_id"], record["aweme_id"])
    elif case == "undone":
        world.adds.undo_auto(add_id)
    elif case == "no_db":
        desk.backend._config.prm_db = str(tmp_path / "absent.db")
    elif case == "no_attempt":
        world.store.finish_friend_attempt(world.store.friend_attempts(add_id=add_id)[0]["id"], "error")
    elif case == "revoked_under_lock":
        def contacts(fn):
            if desk.backend.recent_chats.call_count == 2:
                world.adds.undo_auto(add_id)
            return desk.contacts
        desk.backend.with_client = contacts
    else:
        candidate = world.record(add_id)["candidate"]
        if case == "remark_only":
            candidate["evidence"] = ["她在我们这边显示的名字就是加她时写的备注"]
        elif case == "wrong_candidate":
            candidate["wxid"] = TARGET
        elif case == "old_request":
            candidate["at"] = world.record(add_id)["requested_at"] - 1
        else:
            candidate["tie"] = True
        world.store.update_friend_add(add_id, candidate=candidate)
    assert isinstance(desk.backend.send_text(ALIAS, "货盘"), SendRefused)
    assert not desk.keys and not desk.clip and not (tmp_path / "absent.db").exists()


@pytest.mark.parametrize("username", ["wxid_hidden", "WXID_Hidden", "bad", "bad value", "12test6"])
def test_internal_or_invalid_username_never_uses_request_proof(username):
    proof = Mock(return_value=True)
    result = send_target.plan(username, "L", False, set(), [dict(username=username, alias="")],
                              confirm_request=proof)
    assert result.blocked
    proof.assert_not_called()


def test_an_alias_has_priority_and_cannot_overlap_another_custom_account(desk, linked):
    desk.contacts[-1]["alias"] = "other_demo"
    desk.backend._confirmed_request = Mock(side_effect=AssertionError("no fallback with an alias"))
    assert desk.backend.send_text(ALIAS, "货盘") is True
    assert desk.clip[0] == ("other_demo", True)
    desk.contacts.append(dict(username="Other_Demo02", alias=""))
    desk.keys.clear()
    desk.clip.clear()
    assert refusal(desk.backend.send_text(ALIAS, "货盘")) == "AMBIGUOUS_NAME: alias_conflict"
    assert not desk.keys and not desk.clip


@pytest.mark.parametrize("alias", ["", None, "wxid_secret", "WXID_Secret", "bad value", "x", ALIAS])
def test_invalid_or_shared_alias_never_falls_back_to_nickname(desk, alias):
    desk.contacts[-1]["alias"] = alias
    desk.contacts[0]["alias"] = ALIAS.upper()
    desk.windows[OWN] = "L"
    result = desk.backend.send_text(TARGET, "货盘")
    assert refusal(result).startswith("AMBIGUOUS_NAME:")
    assert not desk.clip and not desk.keys


@pytest.mark.parametrize("case", ["two", "other_name", "unavailable", "missing", "lost_under_lock"])
def test_unusable_directory_never_opens_a_contact(desk, case):
    if case == "two":
        desk.contacts.append(dict(username=TARGET, alias="second_demo"))
    elif case == "other_name":
        desk.contacts[0]["remark"] = ALIAS
    elif case == "unavailable":
        desk.backend.with_client = Mock(side_effect=RuntimeError(ALIAS))
    elif case == "missing":
        desk.contacts.pop()
    else:
        desk.backend.with_client = Mock(side_effect=[desk.contacts, []])
    assert not desk.backend.send_text(TARGET, "货盘")
    assert not desk.keys and not desk.clip


@pytest.mark.parametrize("key", ["username", "userName", "user_name", "wxid"])
def test_lookup_uses_the_bound_contact_not_the_nickname(desk, key):
    desk.contacts[-1] = {key: TARGET, "alias": ALIAS, "nickname": "改过昵称"}
    desk.contacts[0].update(alias="another_demo", nickname="L")
    desk.backend.recent_chats.return_value = None
    assert desk.backend.send_text(TARGET, "货盘")
    assert desk.clip[0] == (ALIAS, True)


@pytest.mark.parametrize("name", ["群", "读书群二号", "ACE7CN x 测试达人（合作）", "演示群🌱"])
def test_full_group_name_without_ocr(desk, name):
    group = "demo@chatroom"
    desk.backend._chat_names[group] = name
    desk.chats.append(dict(chat=group, name=name))
    desk.contacts.append(dict(username=group, alias="ignore_group"))
    assert desk.backend.send_text(group, "货盘") is True
    assert desk.clip == [(name, True), ("货盘", True)]
    assert desk.keys.count(("key", 13)) == 2


@pytest.mark.parametrize("other", ["测试群", "测试群分组", "前缀测试群"])
def test_known_group_conflicts_do_not_use_search_rank(desk, other):
    group = "demo@chatroom"
    desk.backend._chat_names[group] = "测试群"
    desk.chats.append(dict(chat="other@chatroom", name=other))
    assert not desk.backend.send_text(group, "货盘")
    assert not desk.keys and not desk.clip


def test_changed_group_while_waiting_for_lock(desk):
    group = "demo@chatroom"
    desk.backend._chat_names[group] = "测试群"
    desk.backend.recent_chats.side_effect = [desk.chats, [dict(chat=group, name="新群名")]]
    assert not desk.backend.send_text(group, "货盘")
    assert not desk.keys and not desk.clip


@pytest.mark.parametrize("group", [False, True])
@pytest.mark.parametrize("part", ["text", "file", "reply", "sticker"])
def test_all_outgoing_paths_use_the_same_keyboard_search(desk, group, part, tmp_path, monkeypatch):
    chat, query = TARGET, ALIAS
    if group:
        chat, query = "demo@chatroom", "合作群"
        desk.backend._chat_names[chat] = query
    name = desk.backend._chat_names[chat]
    path = tmp_path / "demo.png"
    path.write_bytes(b"offline")
    paste = Mock(return_value=True)
    monkeypatch.setattr(desk.controller, "_clipboard_file", paste)
    if part == "text":
        result = desk.backend.send_text(chat, "货盘")
    elif part == "reply":
        result = desk.backend._send_part(name, chat, "货盘")
    elif part == "file":
        result = desk.backend.send_file(chat, str(path))
    else:
        result = desk.backend._send_file_part(name, chat, str(path))
    assert result is True and desk.keys.count(("key", 13)) == 2
    if part in ("sticker", "file"):
        paste.assert_called_once_with(str(path), MAIN)
        assert desk.clip == [(query, True)]
    else:
        assert desk.clip == [(query, True), ("货盘", True)]


@pytest.mark.parametrize("lose_at", [1, 2, 3, 4, 5, 6, 7])
def test_focus_loss_never_sends_or_retries(desk, lose_at, monkeypatch):
    from src.wechat import window_controller as wc

    def record(*args):
        desk.keys.append(args)
        if len(desk.keys) == lose_at:
            desk.desktop.foreground = 777

    monkeypatch.setattr(wc, "send_combo", record)
    monkeypatch.setattr(wc, "press_key", record)
    assert isinstance(desk.backend.send_text(TARGET, "货盘"), SendRefused)
    assert desk.keys.count((13,)) == int(lose_at >= 5)
    assert desk.keys.count((CTRL, 0x32)) == 1


def test_search_exception_never_exposes_alias(desk, monkeypatch, caplog):
    monkeypatch.setattr(desk.controller, "_set_clipboard", Mock(side_effect=RuntimeError(ALIAS)))
    result = desk.backend.send_text(TARGET, "货盘")
    assert isinstance(result, SendRefused) and ALIAS not in caplog.text + refusal(result)
    assert ("key", 13) not in desk.keys


@pytest.mark.parametrize("other", NAMES[:2])
def test_native_title_not_substring(desk, other):
    desk.windows[OWN] = other
    assert not desk.controller._verify_chat_title(OWN, "L")
    desk.windows[OWN] = "L"
    assert desk.controller._verify_chat_title(OWN, "L")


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


def test_real_gateway_fuse_first_bubble_plus_two_files(make, desk):
    gate = make()
    desk.contacts[-1].pop("alias")
    gate.relay.agent_send._send = lambda chat, text: desk.backend.send_text(TARGET, text)
    files = [gate.upload(n)[1]["upload_id"] for n in ["货盘.png", "货盘表.png"]]
    assert gate.post("fuse", gate.ref(), text="货盘", uploads=files)[0] == 202
    gate.settle()
    status = gate.status("fuse")[1]
    assert status["status"] == "failed" and status["error"] == "AMBIGUOUS_NAME: alias_missing"
    assert not gate.sent and not desk.clip and not desk.keys


@pytest.mark.parametrize("case", list(send_target.PRIVATE_BLOCKS))
def test_private_block_receipt_matches_the_directory_failure(desk, w, case, caplog):
    if case == "contacts_unavailable":
        desk.contacts.clear()
    elif case == "contact_missing":
        desk.contacts.pop()
    elif case == "alias_missing":
        desk.contacts[-1]["alias"] = ""
    elif case == "alias_invalid":
        desk.contacts[-1]["alias"] = "wxid_secret"
    elif case == "alias_ambiguous":
        desk.contacts.append(dict(username=TARGET, alias="other_demo"))
    elif case == "alias_conflict":
        desk.contacts[0]["remark"] = ALIAS
    error = refusal(desk.backend.send_text(TARGET, "货盘"))
    assert error == "AMBIGUOUS_NAME: " + case
    assert "reason=" + case in caplog.text and ALIAS not in caplog.text
    assert not desk.clip and not desk.keys
    w.settings.card_style = "clean"
    w.propose(HER, "货盘", files=[w.picture("outbox/a.png")])
    w.relay.outcomes = ["failed:" + error]
    result = w.approve()
    assert result.states == ("failed",) and send_target.PRIVATE_BLOCKS[case] in result.text
    assert "完整群名" not in result.text and "未发任何文字或附件" in result.text


def test_renaming_a_contact_is_not_a_reason_to_resend_after_directory_failure(d):
    enable(d)
    prepare(d)
    accepted(d)
    assert d.item()["state"] == "proposed" and not d.relay.sends_to(HER)
    d.relay.outcomes.append("failed:AMBIGUOUS_NAME: contact_missing")
    d.operator_says("执行 5001")
    assert d.item()["state"] == "failed"
    d.relay.chats[HER]["name"] = "演示达人改名"
    d.clock.advance(3601)
    prepare(d)
    accepted(d)
    assert not d.relay.sends_to(HER) and not d.proposals._open_bundles()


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
    if code == "AMBIGUOUS_NAME":
        assert "微信号" in result.text and "不按备注搜索" in result.text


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
    prepare(d)
    accepted(d)
    assert d.item()["state"] == "proposed" and not d.relay.sends_to(HER)
    d.relay.outcomes.append("failed:AMBIGUOUS_NAME")
    d.operator_says("执行 5001")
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
    assert not d.relay.sends_to(HER)
    d.operator_says("执行 5002")
    assert len(d.relay.sends_to(HER)) == 1


def test_namesake_alias_does_not_bypass_chore_checks(desk):
    desk.contacts[-1]["alias"] = ALIAS
    desk.contacts[0]["remark"] = "L"
    assert desk.backend.chat_target(TARGET)[1]
    assert desk.backend._chore_target(TARGET)[1]["reason"] == "no_name"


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
