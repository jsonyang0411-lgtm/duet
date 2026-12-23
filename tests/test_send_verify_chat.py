"""Keyboard sends use local identifiers. Media capture still requires a verified title."""

import logging
import os
from unittest.mock import patch

import pytest

from src.config import BotConfig, _validate_config, load_config
from src.wechat import wcdb_backend
from src.wechat.wcdb_backend import VERIFY_LOOKS, WRONG_CHAT, WcdbBackend, _ocr_key, title_verdict
from src.wechat.window_controller import SendRefused, WeChatWindowController

AMY = "wxid_amy"
OTHERS = {_ocr_key("Amy陈"), _ocr_key("Amy粉丝群")}
PRIVATE = {_ocr_key("Amy"), _ocr_key("Amy陈")}           # the private chats the bot knows (a group asked for)
ROOM = "room1@chatroom"


@pytest.mark.parametrize("title, name, is_group, verdict", [
    ("Amy", "Amy", False, "ok"),
    (" amy ", "Amy", False, "other"),
    ("测试群 (35)", "测试群", True, "ok"),
    ("测试群（35）", "测试群", True, "ok"),
    ("小美", "小美🌸", False, "other"),
    ("Amy陈", "Amy", False, "other"),
    ("Amy粉丝群 (120)", "Amy", False, "other"),
    ("Amy同学群 (8)", "Amy", False, "other"),
    ("Amy同学", "Amy", False, "other"),
    ("", "Amy", False, "unknown"),
    ("……", "Amy", False, "other"),
    ("一个名字非常长的…", "一个名字非常长的达人号", False, "ok"),
    ("测试群二 (5)", "测试群", True, "other"),
    ("Amy同学群 (8", "Amy", False, "other"),
    ("Amy(3", "Amy", False, "other"),
])
def test_what_a_title_says(title, name, is_group, verdict):
    assert title_verdict(title, name, OTHERS, is_group) == verdict
    if not is_group:                                      # (the private chats known play no part in a private send)
        assert title_verdict(title, name, OTHERS, is_group, PRIVATE | {_ocr_key(title)}) == verdict


@pytest.mark.parametrize("title, verdict", [
    ("测试群 (35)", "ok"),
    ("测试群(35", "other"), ("测试群（35", "other"), ("测试群 (35人", "other"), ("测试群(", "other"),
    ("Amy陈", "other"), (" amy ", "other"), ("Amy粉丝群", "other"), ("Amy陈 (3)", "other"),
    ("测试群", "other"), ("Amy同学", "other"), ("Amy同学群 (8)", "other"),
    ("", "unknown"), ("……", "other"),
])
def test_what_a_title_says_when_a_group_was_asked_for(title, verdict):
    assert title_verdict(title, "测试群", OTHERS | {_ocr_key("Amy")}, True, PRIVATE) == verdict


# ── the window: a refusal means nothing is pasted ───────────────────────────────

def controller_sending(check, navigate_calls):
    controller = WeChatWindowController()
    restored = []
    with patch.object(controller, "find_chat_window", return_value=None), \
         patch.object(controller, "_validate_hwnd", return_value=True), \
         patch.object(controller, "_foreground_matches", return_value=True), \
         patch.object(controller, "find_hwnd", return_value=100), \
         patch.object(controller, "activate", return_value=True), \
         patch.object(controller, "_looks_like_blank_window", return_value=False), \
         patch.object(controller, "navigate_to_chat", side_effect=lambda h, n, search=None: navigate_calls.append(n) or 100), \
         patch.object(controller, "_adopt_foreground_hwnd", return_value=100), \
         patch.object(controller, "send_message", return_value=True) as send_message, \
         patch.object(controller, "_capture_window_state", return_value="state"), \
         patch.object(controller, "_restore_window_state", side_effect=lambda s, h: restored.append(s)), \
         patch.object(controller, "_log_failure") as log_failure:
        result = controller.send_to_chat("Amy", "寄样信息", max_retries=2, check=check)
    return result, send_message, restored, log_failure


def test_the_window_pastes_nothing_into_another_chat_and_does_not_search_again():
    refusal = SendRefused("微信搜索「Amy」打开的是「Amy陈」")
    navigated = []
    result, send_message, restored, log_failure = controller_sending(lambda hwnd: refusal, navigated)
    assert result is refusal and not result
    send_message.assert_not_called()
    assert navigated == ["Amy"] and restored == ["state"]
    log_failure.assert_not_called()


def test_the_window_sends_when_the_check_lets_it():
    navigated = []
    result, send_message, _, _ = controller_sending(lambda hwnd: None, navigated)
    assert result is True
    send_message.assert_called_once()
    assert send_message.call_args.args == (100, "寄样信息") and callable(send_message.call_args.kwargs["guard"])


# ── the backend: what it knows of the chats decides ─────────────────────────────

class Directory:
    def get_contacts(self):
        return [{"username": AMY, "alias": "amy_sample"}]

    def get_sessions(self):
        return []


class Window:
    """The window as the backend drives it: the search opens a chat, ``check`` looks at it."""

    def __init__(self):
        self.typed = []
        self.shots = []

    def send_to_chat(self, name, text, max_retries=2, check=None):
        refused = check(100) if check is not None else None
        if refused is not None:
            return refused
        self.typed.append((check.search.alias or name, text))
        return True

    def send_file_to_chat(self, name, path, max_retries=2, check=None):
        return self.send_to_chat(name, f"<文件 {path}>", max_retries, check)

    def capture_chat_media(self, name, check=None):
        if check is not None and check(100) is not None:
            return ""
        self.shots.append(name)
        return "shot.png"


@pytest.fixture
def setup(tmp_path, monkeypatch):
    monkeypatch.chdir(tmp_path)
    monkeypatch.setattr(wcdb_backend, "VERIFY_PAUSE_SEC", 0)

    def make(titles, **config):
        backend = WcdbBackend(bot_display_name="小助手", groups=["*"], config=BotConfig(**config))
        backend._chat_names = {AMY: "Amy", "room1@chatroom": "测试群"}
        backend._chat_is_group = {AMY: False, "room1@chatroom": True}
        backend._session_names = {AMY: "Amy", "wxid_amychen": "Amy陈", "room2@chatroom": "Amy粉丝群"}
        backend._window = Window()
        backend.with_client = lambda fn: fn(Directory())
        reads = []
        titles = list(titles)

        def reader(hwnd):
            reads.append(hwnd)
            title = titles.pop(0) if len(titles) > 1 else titles[0]
            if isinstance(title, Exception):
                raise title
            return title
        backend._title_reader = reader
        return backend, reads
    return make


@pytest.mark.parametrize("setting", ["on", "off"])
@pytest.mark.parametrize("title", ["", RuntimeError("OCR unavailable")])
def test_legacy_setting_has_no_effect_on_keyboard_sends(setup, setting, title):
    backend, reads = setup([title], send_verify_chat=setting)
    assert backend.send_text(AMY, "寄样信息") is True
    assert backend.send_file(AMY, "demo.png") is True
    assert backend.send_text(ROOM, "大家好") is True
    assert backend._window.typed == [("amy_sample", "寄样信息"), ("amy_sample", "<文件 demo.png>"), ("测试群", "大家好")]
    assert reads == []


@pytest.mark.parametrize("wrong", ["Amy陈", "Amy同学群 (8)", "A…"])
def test_other_private_or_group_title_stops_media_capture_immediately(setup, wrong):
    backend, reads = setup([wrong, "Amy"])
    assert backend._screenshot_of("Amy", AMY) == ""
    assert reads == [100] and not backend._window.shots


@pytest.mark.parametrize("title", ["", RuntimeError("OCR unavailable")])
def test_unreadable_media_title_never_disables_capture_guard(setup, title):
    backend, reads = setup([title])
    for _ in range(2):
        assert backend._screenshot_of("Amy", AMY) == ""
    assert len(reads) == 2 * VERIFY_LOOKS
    assert not backend._window.shots


def test_transient_empty_media_title_can_recover(setup):
    backend, reads = setup(["", "Amy"])
    assert backend._screenshot_of("Amy", AMY) == "shot.png" and len(reads) == 2


def test_group_media_matches_full_title(setup):
    backend, _ = setup(["测试群 (35)"])
    assert backend._screenshot_of("测试群", ROOM) == "shot.png"


@pytest.mark.parametrize("title", ["测试群(35", "测试群（35", "测试群", "Amy同学", "Amy同学群 (8)"])
def test_group_media_requires_a_positive_title_and_count(setup, title):
    backend, reads = setup([title])
    assert backend._screenshot_of("测试群", ROOM) == ""
    assert not backend._window.typed and len(reads) == 1


@pytest.mark.parametrize("title", ["Amy陈", "Amy", "Amy粉丝群"])
def test_a_group_capture_in_another_chat_is_refused(setup, caplog, title):
    backend, reads = setup([title])
    caplog.set_level(logging.WARNING, logger="src.wechat.wcdb_backend")
    refused = backend._open_chat_check(ROOM, "测试群")(100)
    assert isinstance(refused, SendRefused) and refused.reason == WRONG_CHAT.format(name="测试群", title=title)
    assert backend._window.typed == [] and len(reads) == 1
    [line] = [r.getMessage() for r in caplog.records]
    assert line.startswith(f"Not capturing {ROOM[:8]}…:") and "WRONG_CHAT" in line
    assert ROOM not in line and "测试群" not in line and title not in line


# ── the setting ───────────────────────────────────────────────────────────────

def test_legacy_setting_still_parses():
    assert BotConfig().send_verify_chat == "on"
    with patch.dict(os.environ, {"SEND_VERIFY_CHAT": "off"}, clear=True):
        assert load_config().send_verify_chat == "off"
    with pytest.raises(RuntimeError):
        _validate_config({"send_verify_chat": "maybe"})
