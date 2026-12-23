"""A send needs positive evidence of the requested private or group title."""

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

class Window:
    """The window as the backend drives it: the search opens a chat, ``check`` looks at it."""

    def __init__(self):
        self.typed = []
        self.shots = []

    def send_to_chat(self, name, text, max_retries=2, check=None):
        refused = check(100) if check is not None else None
        if refused is not None:
            return refused
        self.typed.append((name, text))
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


def test_the_chat_asked_for_is_sent_to(setup):
    backend, reads = setup(["Amy"])
    assert backend.send_text(AMY, "寄样信息") is True
    assert backend._window.typed == [("Amy", "寄样信息")] and reads == [100]


def test_another_known_chat_is_refused_and_nothing_is_typed(setup):
    backend, reads = setup(["Amy陈"])
    result = backend.send_text(AMY, "寄样信息")
    assert isinstance(result, SendRefused) and not result
    assert "「Amy陈」" in result.reason and "「Amy」" in result.reason
    assert backend._window.typed == []
    assert len(reads) == 1


def test_a_screen_that_shows_another_chat_refuses_immediately(setup):
    backend, reads = setup(["Amy陈", "Amy"])
    assert isinstance(backend.send_text(AMY, "寄样信息"), SendRefused)
    assert len(reads) == 1 and not backend._window.typed


def test_a_group_opened_for_a_private_chat_is_refused(setup):
    backend, _ = setup(["Amy同学群 (8)"])
    assert not backend.send_text(AMY, "寄样信息")
    assert backend._window.typed == []


@pytest.mark.parametrize("title", ["", "Amy同学", "A…", RuntimeError("OCR unavailable")])
def test_no_positive_match_refuses_every_time_even_with_legacy_off_setting(setup, title):
    backend, reads = setup([title], send_verify_chat="off")
    for text in ("第一句", "第二句"):
        assert isinstance(backend.send_text(AMY, text), SendRefused)
    assert len(reads) == 2 * (VERIFY_LOOKS if not title or isinstance(title, Exception) else 1)
    assert not backend._window.typed


def test_a_transient_empty_title_can_recover(setup):
    backend, reads = setup(["", "Amy"])
    assert backend.send_text(AMY, "寄样信息") is True and len(reads) == 2


def test_files_and_screenshots_are_checked_too(setup, tmp_path):
    backend, _ = setup(["Amy陈"])
    assert not backend.send_file(AMY, str(tmp_path / "a.png"))
    assert backend._screenshot_of("Amy", AMY) == ""
    assert backend._window.typed == [] and backend._window.shots == []


def test_a_group_is_checked_against_its_own_title(setup):
    backend, _ = setup(["测试群 (35)"])
    assert backend.send_text("room1@chatroom", "大家好") is True


@pytest.mark.parametrize("title", ["测试群(35", "测试群（35", "测试群", "Amy同学", "Amy同学群 (8)"])
def test_group_requires_a_positive_title_and_count(setup, title):
    backend, reads = setup([title])
    assert isinstance(backend.send_text(ROOM, "大家好"), SendRefused)
    assert not backend._window.typed and len(reads) == 1


@pytest.mark.parametrize("title", ["Amy陈", "Amy", "Amy粉丝群"])
def test_a_group_send_into_another_chat_is_refused(setup, caplog, title):
    backend, reads = setup([title])
    caplog.set_level(logging.WARNING, logger="src.wechat.wcdb_backend")
    refused = backend.send_text(ROOM, "大家好")
    assert isinstance(refused, SendRefused) and refused.reason == WRONG_CHAT.format(name="测试群", title=title)
    assert backend._window.typed == [] and len(reads) == 1
    [line] = [r.getMessage() for r in caplog.records]
    assert line.startswith(f"Not sending to {ROOM[:8]}…:") and "WRONG_CHAT" in line
    assert ROOM not in line and "测试群" not in line and title not in line


# ── the setting ───────────────────────────────────────────────────────────────

def test_legacy_setting_still_parses():
    assert BotConfig().send_verify_chat == "on"
    with patch.dict(os.environ, {"SEND_VERIFY_CHAT": "off"}, clear=True):
        assert load_config().send_verify_chat == "off"
    with pytest.raises(RuntimeError):
        _validate_config({"send_verify_chat": "maybe"})
