"""Tests for WeChat friend management (adding friends, accepting requests, the admin commands).

The WeChat window, the keyboard and the OCR are fakes: the tests pin what the manager
types and clicks, and that it types and clicks nothing it cannot see or is not allowed to.
"""

import os
import tempfile
import threading
import time
import unittest
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import MagicMock, patch

from src.admin import AdminCommandHandler
from src.bot import Bot
from src.config import BotConfig, _validate_config, load_config
from src.wechat import friend_manager
from src.wechat.friend_manager import AutoFriendService, FriendManager
from src.wechat.wcdb_backend import WcdbBackend

HWND = 12345
VK_ESCAPE, VK_RETURN, VK_BACK = 0x1B, 0x0D, 0x08
CTRL, KEY_A, KEY_F, KEY_V = 0x11, 0x41, 0x46, 0x56
WAIT = 5  # seconds; only ever spent when a test is failing


def row(text, x0, y0, x1, y1):
    return {"t": text, "x0": x0, "y0": y0, "x1": x1, "y1": y1}


def centre(r):
    """Where a click on ``r`` lands in a 1000 x 1000 window."""
    return int((r["x0"] + r["x1"]) / 2 * 1000), int((r["y0"] + r["y1"]) / 2 * 1000)


class FakeWindow:
    """The window controller as FriendManager uses it."""

    def __init__(self, hwnd=HWND, activates=True, contacts_open=True):
        self.contacts_calls = 0
        self.hwnd = hwnd
        self.activates = activates
        self.contacts_open = contacts_open
        self.foreground = True
        self.pasted = []
        self.restored = []
        self.activations = 0
        self.find_calls = []             # (force, wake) of every find_hwnd
        self.previous = 777              # the window the user was in
        self.focus_returned = []
        self._desktop = SimpleNamespace(foreground_window=lambda: self.previous)

    def find_hwnd(self, force=False, wake=True):
        self.find_calls.append((force, wake))
        return self.hwnd

    def _return_focus(self, previous):
        self.focus_returned.append(previous)

    def _capture_window_state(self, hwnd):
        return ("state", hwnd)

    def _activate_for_send(self, hwnd):
        self.activations += 1
        return self.activates

    def _restore_window_state(self, snapshot, hwnd):
        self.restored.append(snapshot)

    def _foreground_matches(self, hwnd):
        return self.foreground

    def _goto_contacts_tab(self, hwnd):
        self.contacts_calls += 1
        return self.contacts_open

    def _clipboard_text(self, text, hwnd):
        self.pasted.append(text)


class FakeOcr:
    """One screen per capture(), in order; the last one stays once the list runs out."""

    def __init__(self, *screens, after_capture=None):
        self.screens = list(screens)
        self.captures = 0
        self.hwnds = []              # the window each capture() was asked for (None = the main window)
        self._after = after_capture
        self.inked = {}              # capture number → what the same picture reads with the green drawn dark
        self.agains = []             # the captures that were read again (``again``)

    def capture(self, hwnd=None):
        screen = self.screens[min(self.captures, len(self.screens) - 1)]
        self.captures += 1
        self.hwnds.append(hwnd)
        if self._after:
            self._after(self.captures)
        return screen

    def again(self, change):
        """The last capture()'s picture read once more (the Windows engine's ``again``); [] unless ``inked`` has it."""
        self.agains.append(self.captures)
        rows = self.inked.get(self.captures, [])
        if isinstance(rows, Exception):
            raise rows
        return rows


class FriendTestCase(unittest.TestCase):
    def setUp(self):
        self.clicks = []
        self.keys = []
        self.events = []             # clicks and keys in the order they happened
        for name, record in (("press_key", lambda vk: self._key_event(("key", vk))),
                             ("send_combo", lambda mod, key: self._key_event(("combo", mod, key)))):
            patcher = patch.object(friend_manager, name, side_effect=record)
            patcher.start()
            self.addCleanup(patcher.stop)

    def _key_event(self, event):
        self.keys.append(event)
        self.events.append(event)

    def manager(self, window=None, ocr=None, lock=None, click_ok=True):
        def click(x, y):
            self.clicks.append((x, y))
            self.events.append(("click", x, y))
            return click_ok
        return FriendManager(
            window_controller=window, ocr_engine=ocr, ui_lock=lock, clicker=click,
            rect_of=lambda hwnd: (0, 0, 1000, 1000), sleeper=lambda s: None,
        )

    def assertNothingHappened(self):
        self.assertEqual(self.keys, [])
        self.assertEqual(self.clicks, [])


class AcceptFriendRequestsTests(FriendTestCase):
    NEW_FRIENDS = row("新的朋友", 0.15, 0.12, 0.25, 0.16)

    def test_without_a_window_nothing_happens(self):
        self.assertEqual(self.manager(None, FakeOcr([])).accept_friend_requests(), [])
        self.assertNothingHappened()

    def test_without_ocr_nothing_is_clicked_blind(self):
        window = FakeWindow()
        self.assertEqual(self.manager(window, None).accept_friend_requests(), [])
        self.assertNothingHappened()
        self.assertEqual(window.restored, [])

    def test_window_not_found(self):
        window = FakeWindow(hwnd=None)
        self.assertEqual(self.manager(window, FakeOcr([])).accept_friend_requests(), [])
        self.assertNothingHappened()

    def test_failed_activation_types_and_clicks_nothing_and_puts_the_window_back(self):
        window = FakeWindow(activates=False)
        ocr = FakeOcr([self.NEW_FRIENDS])
        self.assertEqual(self.manager(window, ocr).accept_friend_requests(), [])
        self.assertNothingHappened()
        self.assertEqual(ocr.captures, 0)
        self.assertEqual(window.restored, [("state", HWND)])

    def test_contacts_tab_that_does_not_open_stops_the_run(self):
        window = FakeWindow(contacts_open=False)
        self.assertEqual(self.manager(window, FakeOcr([self.NEW_FRIENDS])).accept_friend_requests(), [])
        self.assertNothingHappened()

    def test_missing_new_friends_entry_is_not_clicked_for_blind(self):
        ocr = FakeOcr([row("别的东西", 0.1, 0.1, 0.2, 0.2)])
        self.assertEqual(self.manager(FakeWindow(), ocr).accept_friend_requests(), [])
        self.assertNothingHappened()

    def test_missing_new_friends_entry_retries_after_scroll_to_top(self):
        ocr = FakeOcr(
            [row("联系人", 0.1, 0.1, 0.2, 0.2)],
            [self.NEW_FRIENDS],
            [row("没有新朋友", 0.5, 0.5, 0.6, 0.6)],
        )
        manager = self.manager(FakeWindow(), ocr)
        manager._scroll_contacts_top = MagicMock()
        self.assertEqual(manager.accept_friend_requests(), [])
        manager._scroll_contacts_top.assert_called_once()
        self.assertEqual(self.clicks, [centre(self.NEW_FRIENDS)])

    def test_no_click_while_wechat_is_not_in_front(self):
        window = FakeWindow()
        window.foreground = False
        self.assertEqual(self.manager(window, FakeOcr([self.NEW_FRIENDS])).accept_friend_requests(), [])
        self.assertNothingHappened()

    def test_nothing_pending(self):
        ocr = FakeOcr([self.NEW_FRIENDS], [row("没有新朋友", 0.5, 0.5, 0.6, 0.6)])
        self.assertEqual(self.manager(FakeWindow(), ocr).accept_friend_requests(), [])
        self.assertEqual(self.clicks, [centre(self.NEW_FRIENDS)])

    def test_accepts_a_request_and_confirms_its_dialog(self):
        accept = row("接受", 0.70, 0.21, 0.76, 0.25)
        confirm = row("确定", 0.52, 0.60, 0.58, 0.64)
        ocr = FakeOcr(
            [self.NEW_FRIENDS],                                                    # contacts list
            [row("张三 申请添加你为朋友", 0.35, 0.20, 0.50, 0.25), accept],        # requests panel
            [row("通过朋友验证", 0.40, 0.30, 0.60, 0.35), confirm],                # dialog
            [row("张三", 0.35, 0.20, 0.50, 0.25)],                                 # button gone
        )
        result = self.manager(FakeWindow(), ocr).accept_friend_requests()
        self.assertEqual([r["status"] for r in result], ["accepted"])
        self.assertEqual(self.clicks, [centre(self.NEW_FRIENDS), centre(accept), centre(confirm)])
        self.assertEqual(self.keys, [])          # no blind Enter

    def test_each_accept_is_told_with_when_and_the_text_beside_its_button(self):
        """AUTO_ACCEPT_FRIENDS and 同意好友 both come here: the new-friend scan hears what the bot let in."""
        first = row("接受", 0.70, 0.21, 0.76, 0.25)
        second = row("接受", 0.70, 0.31, 0.76, 0.35)
        ocr = FakeOcr(
            [self.NEW_FRIENDS],
            [row("张三", 0.35, 0.20, 0.45, 0.22), row("我是张三 13800138000", 0.35, 0.225, 0.60, 0.25), first,
             row("李四", 0.35, 0.30, 0.45, 0.32), second],
            [],                                          # no dialog
            [row("李四", 0.35, 0.26, 0.45, 0.28), row("接受", 0.70, 0.27, 0.76, 0.31)],   # the list moved up
            [],
            [],
        )
        told = []
        manager = self.manager(FakeWindow(), ocr)
        manager._on_accepted = lambda at, label: told.append((at, label))
        before = time.time()
        result = manager.accept_friend_requests()
        self.assertEqual(len(result), 2)
        self.assertEqual([label for _, label in told], ["张三 我是张三 13800138000", "李四"])
        self.assertTrue(all(before <= at <= time.time() for at, _ in told))
        self.assertEqual([at for at, _ in told], [r["timestamp"] for r in result])
        self.assertNotIn("label", result[0])            # the greeting is not handed to whoever logs the result

    def test_a_failing_listener_does_not_stop_the_accepts(self):
        accept = row("接受", 0.70, 0.21, 0.76, 0.25)
        manager = self.manager(FakeWindow(), FakeOcr([self.NEW_FRIENDS], [accept], [], []))
        manager._on_accepted = MagicMock(side_effect=RuntimeError("database locked"))
        self.assertEqual(len(manager.accept_friend_requests()), 1)

    def test_without_a_dialog_the_gone_button_is_enough(self):
        accept = row("接受", 0.70, 0.21, 0.76, 0.25)
        ocr = FakeOcr([self.NEW_FRIENDS], [accept], [], [])
        self.assertEqual(len(self.manager(FakeWindow(), ocr).accept_friend_requests()), 1)
        self.assertEqual(self.keys, [])

    def test_reads_the_screen_again_after_each_click_because_the_list_moves(self):
        first = row("接受", 0.70, 0.20, 0.76, 0.24)
        second = row("接受", 0.70, 0.32, 0.76, 0.36)
        second_moved = row("接受", 0.70, 0.27, 0.76, 0.31)
        ocr = FakeOcr(
            [self.NEW_FRIENDS],
            [second, first],                 # the topmost one goes first
            [],                              # no dialog
            [second_moved],                  # the first is gone and the list moved up
            [],                              # no dialog
            [],                              # the second is gone too
        )
        result = self.manager(FakeWindow(), ocr).accept_friend_requests()
        self.assertEqual(len(result), 2)
        self.assertEqual(self.clicks, [centre(self.NEW_FRIENDS), centre(first), centre(second_moved)])

    def test_a_button_that_is_still_there_is_not_counted_and_not_clicked_again(self):
        accept = row("接受", 0.70, 0.21, 0.76, 0.25)
        ocr = FakeOcr([self.NEW_FRIENDS], [accept], [], [accept])
        self.assertEqual(self.manager(FakeWindow(), ocr).accept_friend_requests(), [])
        self.assertEqual(self.clicks, [centre(self.NEW_FRIENDS), centre(accept)])

    def test_at_most_max_accept_per_run_requests_are_taken(self):
        b1, b2, b3 = (row("接受", 0.70, y, 0.76, y + 0.04) for y in (0.20, 0.30, 0.40))
        b2_up, b3_up = row("接受", 0.70, 0.25, 0.76, 0.29), row("接受", 0.70, 0.35, 0.76, 0.39)
        ocr = FakeOcr([self.NEW_FRIENDS], [b1, b2, b3], [], [b2_up, b3_up], [], [b3_up])
        with patch.object(friend_manager, "MAX_ACCEPT_PER_RUN", 2):
            result = self.manager(FakeWindow(), ocr).accept_friend_requests()
        self.assertEqual(len(result), 2)
        self.assertEqual(len(self.clicks), 3)

    def test_a_slow_screen_gets_a_few_more_looks_before_the_request_counts_as_pending(self):
        accept = row("接受", 0.70, 0.21, 0.76, 0.25)
        ocr = FakeOcr([self.NEW_FRIENDS], [accept], [], [accept], [accept], [])      # gone on the second re-look
        self.assertEqual(len(self.manager(FakeWindow(), ocr).accept_friend_requests()), 1)

    def test_a_button_that_never_goes_away_is_looked_at_a_few_times_and_not_counted(self):
        accept = row("接受", 0.70, 0.21, 0.76, 0.25)
        ocr = FakeOcr([self.NEW_FRIENDS], [accept], [], [accept])                    # the last screen stays
        self.assertEqual(self.manager(FakeWindow(), ocr).accept_friend_requests(), [])
        self.assertEqual(ocr.captures, 2 + 1 + 1 + 3)                                # nav, panel, dialog, after click, 3 re-looks
        self.assertEqual(len(self.clicks), 2)                                        # and never clicked again

    def test_a_click_that_is_not_delivered_ends_the_run(self):
        ocr = FakeOcr([self.NEW_FRIENDS], [row("接受", 0.70, 0.21, 0.76, 0.25)])
        self.assertEqual(self.manager(FakeWindow(), ocr, click_ok=False).accept_friend_requests(), [])
        self.assertEqual(len(self.clicks), 1)

    def test_the_window_is_put_back_and_the_lock_released(self):
        window, lock = FakeWindow(), threading.Lock()
        self.manager(window, FakeOcr([self.NEW_FRIENDS], []), lock).accept_friend_requests()
        self.assertEqual(window.restored, [("state", HWND)])
        self.assertFalse(lock.locked())

    def test_it_waits_for_the_lock_of_the_send_path(self):
        lock = threading.Lock()
        manager = self.manager(FakeWindow(), FakeOcr([self.NEW_FRIENDS], []), lock)
        lock.acquire()
        worker = threading.Thread(target=manager.accept_friend_requests)
        worker.start()
        worker.join(0.2)
        self.assertTrue(worker.is_alive())       # a reply is being typed: the manager waits
        self.assertEqual(self.clicks, [])
        lock.release()
        worker.join(WAIT)
        self.assertFalse(worker.is_alive())
        self.assertEqual(len(self.clicks), 1)


class AddFriendTests(FriendTestCase):
    ENTRY = row("网络查找微信号：newbie", 0.15, 0.15, 0.30, 0.20)
    ADD = row("添加到通讯录", 0.55, 0.70, 0.65, 0.75)
    SEND = row("发送", 0.50, 0.65, 0.58, 0.70)
    SEARCH_BOX = row("搜索", 0.06, 0.04, 0.14, 0.08)

    def test_empty_keyword(self):
        res = self.manager(FakeWindow(), FakeOcr([])).add_friend("   ")
        self.assertFalse(res["ok"])
        self.assertIn("请输入有效", res["message"])
        self.assertNothingHappened()

    def test_overlong_keyword(self):
        res = self.manager(FakeWindow(), FakeOcr([])).add_friend("1" * 200)
        self.assertEqual(res["reason"], "invalid")
        self.assertNothingHappened()

    def test_keyword_is_one_clean_line(self):
        window = FakeWindow()
        self.manager(window, FakeOcr([self.SEARCH_BOX])).add_friend(" 138\n0000 ")
        self.assertEqual(window.pasted, ["138 0000"])

    def test_without_ocr_nothing_is_typed(self):
        res = self.manager(FakeWindow(), None).add_friend("newbie")
        self.assertEqual(res["reason"], "no_ocr")
        self.assertNothingHappened()

    def test_without_a_window(self):
        res = self.manager(FakeWindow(hwnd=None), FakeOcr([])).add_friend("newbie")
        self.assertEqual(res["reason"], "no_window")
        self.assertNothingHappened()

    def test_failed_activation_types_nothing(self):
        window = FakeWindow(activates=False)
        res = self.manager(window, FakeOcr([])).add_friend("newbie")
        self.assertEqual(res["reason"], "no_window")
        self.assertNothingHappened()
        self.assertEqual(window.pasted, [])

    def test_without_a_search_box_on_the_screen_nothing_is_typed_or_clicked(self):
        window = FakeWindow()
        res = self.manager(window, FakeOcr([row("张三", 0.1, 0.2, 0.2, 0.3)])).add_friend("newbie", "你好")
        self.assertEqual(res["reason"], "no_search_box")
        self.assertNothingHappened()
        self.assertEqual(window.pasted, [])

    def test_a_search_word_elsewhere_on_the_screen_is_not_the_search_box(self):
        for other in (row("搜索", 0.60, 0.04, 0.70, 0.08),        # right half: not the search field
                      row("搜索", 0.06, 0.40, 0.14, 0.44),        # a chat called 搜索 in the list
                      row("搜索结果", 0.06, 0.04, 0.20, 0.08)):    # not the placeholder
            self.clicks.clear()
            res = self.manager(FakeWindow(), FakeOcr([other])).add_friend("newbie")
            self.assertEqual(res["reason"], "no_search_box", other)
            self.assertEqual(self.clicks, [])

    def test_the_search_box_is_read_even_when_the_magnifier_comes_out_as_a_letter(self):
        box = row("Q 搜索", 0.06, 0.04, 0.16, 0.08)
        ocr = FakeOcr([box], [row("张三", 0.1, 0.2, 0.2, 0.3)])
        res = self.manager(FakeWindow(), ocr).add_friend("newbie")
        self.assertEqual(res["reason"], "no_search_entry")
        self.assertEqual(self.clicks, [centre(box)])

    def test_the_whole_chain_is_ocr_no_shortcut_no_tab_switch_before_the_first_click(self):
        window = FakeWindow()
        ocr = FakeOcr([self.SEARCH_BOX], [self.ENTRY], [self.ADD], [self.SEND], [])
        self.assertTrue(self.manager(window, ocr).add_friend("newbie", "你好")["ok"])
        self.assertEqual(self.events[0][0], "click")                       # the first thing done is a click on a seen box
        self.assertNotIn(("combo", CTRL, KEY_F), self.keys)                # no Ctrl+F shortcut
        self.assertEqual(window.contacts_calls, 0)                         # no tab navigation outside OCR
        self.assertNotIn(("key", VK_RETURN), self.keys)                    # no blind Enter

    def test_no_network_search_entry_stops_before_any_click(self):
        window = FakeWindow()
        res = self.manager(window, FakeOcr([self.SEARCH_BOX], [row("张三", 0.1, 0.2, 0.2, 0.3)])).add_friend("newbie", "你好")
        self.assertEqual(res["reason"], "no_search_entry")
        self.assertEqual(self.clicks, [centre(self.SEARCH_BOX)])
        self.assertEqual(window.pasted, ["newbie"])      # the greeting was never pasted
        self.assertIn(("key", VK_ESCAPE), self.keys)
        self.assertNotIn(("key", VK_RETURN), self.keys)

    def test_user_not_found(self):
        ocr = FakeOcr([self.SEARCH_BOX], [self.ENTRY], [row("该用户不存在", 0.45, 0.40, 0.55, 0.45)])
        res = self.manager(FakeWindow(), ocr).add_friend("newbie")
        self.assertEqual(res["reason"], "not_found")
        self.assertEqual(self.clicks, [centre(self.SEARCH_BOX), centre(self.ENTRY)])
        self.assertIn(("key", VK_ESCAPE), self.keys)

    def test_already_a_friend(self):
        ocr = FakeOcr([self.SEARCH_BOX], [self.ENTRY], [row("发消息", 0.50, 0.60, 0.60, 0.65), row("音视频通话", 0.50, 0.70, 0.60, 0.75)])
        res = self.manager(FakeWindow(), ocr).add_friend("newbie")
        self.assertEqual(res["reason"], "already_friend")

    def test_no_add_button_is_not_clicked_for_blind(self):
        ocr = FakeOcr([self.SEARCH_BOX], [self.ENTRY], [row("某个资料卡", 0.5, 0.5, 0.6, 0.6)])
        res = self.manager(FakeWindow(), ocr).add_friend("newbie")
        self.assertEqual(res["reason"], "no_add_button")
        self.assertEqual(self.clicks, [centre(self.SEARCH_BOX), centre(self.ENTRY)])

    def test_the_greeting_is_never_pasted_when_no_application_dialog_opened(self):
        window = FakeWindow()
        ocr = FakeOcr([self.SEARCH_BOX], [self.ENTRY], [self.ADD], [row("已发送", 0.5, 0.5, 0.6, 0.6)])
        res = self.manager(window, ocr).add_friend("newbie", "你好")
        self.assertEqual(res["reason"], "no_dialog")
        self.assertEqual(window.pasted, ["newbie"])
        self.assertNotIn(("key", VK_RETURN), self.keys)
        self.assertEqual(self.clicks, [centre(self.SEARCH_BOX), centre(self.ENTRY), centre(self.ADD)])

    def test_sends_the_application_with_the_greeting(self):
        window = FakeWindow()
        ocr = FakeOcr([self.SEARCH_BOX], [self.ENTRY], [self.ADD], [self.SEND], [row("新朋友", 0.1, 0.1, 0.2, 0.2)])
        res = self.manager(window, ocr).add_friend("newbie", "Hello!")
        self.assertTrue(res["ok"])
        self.assertIn("已成功向「newbie」发送好友申请", res["message"])
        self.assertIn("Hello!", res["message"])
        self.assertEqual(window.pasted, ["newbie", "Hello!"])
        self.assertEqual(self.clicks, [centre(self.SEARCH_BOX), centre(self.ENTRY), centre(self.ADD), centre(self.SEND)])
        self.assertEqual(self.keys[:3], [("combo", CTRL, KEY_A), ("key", VK_BACK), ("combo", CTRL, KEY_V)])
        self.assertNotIn(("key", VK_RETURN), self.keys)

    def test_sends_without_a_greeting(self):
        window = FakeWindow()
        ocr = FakeOcr([self.SEARCH_BOX], [self.ENTRY], [self.ADD], [self.SEND], [])
        res = self.manager(window, ocr).add_friend("newbie")
        self.assertTrue(res["ok"])
        self.assertEqual(window.pasted, ["newbie"])
        self.assertNotIn("附言", res["message"])

    def test_a_dialog_that_stays_open_is_not_reported_as_sent(self):
        ocr = FakeOcr([self.SEARCH_BOX], [self.ENTRY], [self.ADD], [self.SEND], [self.SEND])
        res = self.manager(FakeWindow(), ocr).add_friend("newbie")
        self.assertFalse(res["ok"])
        self.assertEqual(res["reason"], "not_sent")

    def test_losing_the_foreground_midway_stops_everything(self):
        window = FakeWindow()

        def lose_foreground(captures):
            window.foreground = False

        ocr = FakeOcr([self.SEARCH_BOX], [self.ENTRY], after_capture=lose_foreground)
        res = self.manager(window, ocr).add_friend("newbie", "你好")
        self.assertEqual(res["reason"], "aborted")
        self.assertEqual(self.clicks, [])
        self.assertEqual(window.pasted, [])
        self.assertEqual(window.restored, [("state", HWND)])

    def test_the_window_is_put_back_and_the_lock_released(self):
        window, lock = FakeWindow(), threading.Lock()
        self.manager(window, FakeOcr([self.SEARCH_BOX], [self.ENTRY], [row("该用户不存在", 0.4, 0.4, 0.5, 0.5)]), lock).add_friend("x")
        self.assertEqual(window.restored, [("state", HWND)])
        self.assertFalse(lock.locked())


class AutoFriendServiceTests(unittest.TestCase):
    def test_disabled_service_does_not_touch_the_window(self):
        manager = MagicMock()
        service = AutoFriendService(manager, enabled=False)
        self.assertEqual(service.run_once(), [])
        manager.accept_friend_requests.assert_not_called()

    def test_run_once_returns_what_was_accepted(self):
        manager = MagicMock()
        manager.accept_friend_requests.return_value = [{"status": "accepted"}]
        self.assertEqual(AutoFriendService(manager).run_once(), [{"status": "accepted"}])

    def test_a_failing_check_never_raises(self):
        manager = MagicMock()
        manager.accept_friend_requests.side_effect = RuntimeError("boom")
        self.assertEqual(AutoFriendService(manager).run_once(), [])

    def test_interval_has_a_floor(self):
        self.assertEqual(AutoFriendService(MagicMock(), interval_sec=1)._interval, 10)

    def test_enable_and_disable(self):
        service = AutoFriendService(MagicMock(), enabled=False)
        self.addCleanup(service.stop)
        self.assertFalse(service.enabled)
        service.enable()
        self.assertTrue(service.enabled)
        service.disable()
        self.assertFalse(service.enabled)

    def test_enable_starts_a_worker_that_was_never_started(self):
        service = AutoFriendService(MagicMock(), enabled=False)
        self.addCleanup(service.stop)
        self.assertIsNone(service._thread)
        service.enable()
        self.assertTrue(service._thread.is_alive())

    def test_start_is_idempotent_and_stop_ends_the_worker(self):
        service = AutoFriendService(MagicMock())
        service.start()
        thread = service._thread
        service.start()
        self.assertIs(service._thread, thread)
        service.stop()
        self.assertFalse(thread.is_alive())
        self.assertIsNone(service._thread)

    def test_the_first_check_waits_one_interval(self):
        manager = MagicMock()
        service = AutoFriendService(manager)
        service.start()
        self.addCleanup(service.stop)
        time.sleep(0.1)
        manager.accept_friend_requests.assert_not_called()

    def test_the_worker_checks_every_interval(self):
        ticked = threading.Event()
        manager = MagicMock()
        manager.accept_friend_requests.side_effect = lambda limit=None: ticked.set() or []
        service = AutoFriendService(manager)
        service._interval = 0.01
        service.start()
        self.addCleanup(service.stop)
        self.assertTrue(ticked.wait(WAIT))


class AdminFriendCommandTests(unittest.TestCase):
    def handler(self, friend=True, auto=True):
        self.friend = MagicMock()
        self.friend.add_friend.return_value = {"ok": True, "message": "已成功向「13800000000」发送好友申请"}
        self.friend.accept_friend_requests.return_value = [{"status": "accepted"}]
        self.auto = MagicMock()
        return AdminCommandHandler(
            friend_manager=self.friend if friend else None,
            auto_friend_service=self.auto if auto else None,
        )

    def test_add_friend(self):
        handler = self.handler()
        self.assertIn("已成功向「13800000000」发送好友申请", handler.handle("添加好友 13800000000 请通过"))
        self.friend.add_friend.assert_called_once_with("13800000000", "请通过")

    def test_add_friend_short_form_and_extra_spaces(self):
        handler = self.handler()
        handler.handle("加好友   13800000000")
        self.friend.add_friend.assert_called_once_with("13800000000", "")
    def test_add_friend_with_colon_and_no_spaces(self):
        handler = self.handler()
        handler.handle("添加好友：test_target_001")
        self.friend.add_friend.assert_called_once_with("test_target_001", "")

    def test_add_friend_with_colon_and_reason(self):
        handler = self.handler()
        handler.handle("加好友:test_target_001 合作沟通")
        self.friend.add_friend.assert_called_once_with("test_target_001", "合作沟通")


    def test_add_friend_without_a_target_explains_the_usage(self):
        handler = self.handler()
        reply = handler.handle("添加好友")
        self.assertIn("请指定", reply)
        self.friend.add_friend.assert_not_called()

    def test_accept_friends(self):
        handler = self.handler()
        self.assertIn("已成功同意 1 位", handler.handle("同意好友"))

    def test_accepting_nothing_does_not_claim_there_were_no_requests(self):
        handler = self.handler()
        self.friend.accept_friend_requests.return_value = []
        reply = handler.handle("同意好友")
        self.assertIn("没有同意任何申请", reply)
        self.assertIn("日志", reply)

    def test_auto_accept_switch(self):
        handler = self.handler()
        self.assertIn("已关闭", handler.handle("自动同意好友 关"))
        self.auto.disable.assert_called_once()
        self.assertIn("已开启", handler.handle("自动同意好友  开"))      # two spaces
        self.auto.enable.assert_called_once()
        self.assertIn("已开启", handler.handle("自动同意好友开"))         # no spaces
        self.assertEqual(self.auto.enable.call_count, 2)
        self.assertIn("已关闭", handler.handle("自动同意好友关"))         # no spaces
        self.assertEqual(self.auto.disable.call_count, 2)

    def test_without_the_components_no_command_claims_success(self):
        handler = self.handler(friend=False, auto=False)
        for command in ("添加好友 13800000000", "同意好友", "自动同意好友 开", "关闭自动同意"):
            reply = handler.handle(command)
            self.assertIn("未启用好友管理组件", reply, command)
            self.assertNotIn("已开启", reply)
            self.assertNotIn("已关闭", reply)

    def test_other_commands_are_not_taken(self):
        self.assertIsNone(self.handler().handle("添加好友们的名字"))
        self.friend.add_friend.assert_not_called()

    def test_status_lists_the_bot_lines_and_the_friend_switches(self):
        handler = self.handler()
        self.auto.enabled = True
        handler.set_status(lambda: ["微信：已连接", "已处理消息：12 条"])
        reply = handler.handle("查状态")
        self.assertEqual(reply.splitlines(), ["账号状态：", "微信：已连接", "已处理消息：12 条",
                                              "好友管理：可用", "自动同意好友：开"])
        self.assertTrue(handler.is_command("账号状态"))

    def test_status_without_components_or_with_a_broken_source_still_answers(self):
        handler = self.handler(friend=False, auto=False)
        handler.set_status(lambda: 1 / 0)
        reply = handler.handle("查状态")
        self.assertIn("运行状态读取失败", reply)
        self.assertIn("好友管理：未启用", reply)
        self.assertNotIn("自动同意好友：", reply)

    def test_help_lists_only_account_commands(self):
        reply = self.handler().handle("帮助")
        for word in ("查状态", "添加好友", "同意好友", "自动同意好友"):
            self.assertIn(word, reply)
        for word in ("改名", "昵称", "抽签", "塔罗", "总结", "@bot"):
            self.assertNotIn(word, reply)
        self.assertFalse(self.handler().is_command("帮助"))      # the relay keeps its own help

    def test_set_friend_manager_attaches_both(self):
        handler = AdminCommandHandler()
        friend, auto = MagicMock(), MagicMock()
        friend.accept_friend_requests.return_value = []
        handler.set_friend_manager(friend, auto)
        handler.handle("同意好友")
        handler.handle("开启自动同意")
        friend.accept_friend_requests.assert_called_once()
        auto.enable.assert_called_once()


class FriendConfigTests(unittest.TestCase):
    def test_off_by_default(self):
        self.assertEqual(BotConfig().auto_accept_friends, "off")
        with patch.dict(os.environ, {"ANTHROPIC_API_KEY": "sk-ant-test-key"}, clear=True):
            config = load_config()
        self.assertEqual(config.auto_accept_friends, "off")
        self.assertEqual(config.auto_accept_interval_sec, 300)

    def test_switched_on_from_the_environment(self):
        env = {"ANTHROPIC_API_KEY": "sk-ant-test-key", "AUTO_ACCEPT_FRIENDS": "true", "AUTO_ACCEPT_INTERVAL_SEC": "60"}
        with patch.dict(os.environ, env, clear=True):
            config = load_config()
        self.assertEqual(config.auto_accept_friends, "on")
        self.assertEqual(config.auto_accept_interval_sec, 60)

    def test_valid_values(self):
        _validate_config({"auto_accept_friends": "on", "auto_accept_interval_sec": 300})

    def test_invalid_switch(self):
        with self.assertRaises(RuntimeError):
            _validate_config({"auto_accept_friends": "maybe"})

    def test_invalid_interval(self):
        for value in (5, 86401):
            with self.assertRaises(RuntimeError):
                _validate_config({"auto_accept_interval_sec": value})


class BotFriendWiringTests(unittest.TestCase):
    def start(self, backend, enabled="off"):
        config = BotConfig(auto_accept_friends=enabled, auto_accept_interval_sec=300)
        bot = Bot(config)
        admin = MagicMock()
        bot._start_friend_management(config, backend, admin)
        if bot._auto_friend is not None:
            self.addCleanup(bot._auto_friend.stop)
        return bot, admin

    def test_a_backend_without_a_window_gets_no_friend_management(self):
        bot, admin = self.start(SimpleNamespace())
        self.assertIsNone(bot._friend_mgr)
        self.assertIsNone(bot._auto_friend)
        admin.set_friend_manager.assert_not_called()

    def test_manager_gets_the_backends_window_lock_and_its_own_ocr_engine(self):
        window, lock = FakeWindow(), threading.Lock()
        backend = SimpleNamespace(window_controller=window, window_lock=lock, _ocr=MagicMock(spec=[]))
        with patch("src.wechat.ocr.win_ocr.WindowsOcrEngine") as engine_class:
            bot, admin = self.start(backend)
        engine_class.assert_called_once_with(window=window)
        self.assertIs(bot._friend_mgr._window, window)
        self.assertIs(bot._friend_mgr._ocr, engine_class.return_value)
        self.assertIs(bot._friend_mgr._ui_lock, lock)
        admin.set_friend_manager.assert_called_once_with(bot._friend_mgr, bot._auto_friend)

    def test_the_manager_knows_the_backends_chat_names(self):
        """A chat open in a window of its own is titled with its name: never one of WeChat's dialogs."""
        backend = WcdbBackend(bot_display_name="小助手", groups=["测试群"])
        backend._chat_names = {"room1@chatroom": "达人朋友群", "wxid_a": "小朋友"}
        backend._session_names = {"wxid_b": "阿明", "wxid_a": "小朋友"}
        with patch("src.wechat.ocr.win_ocr.WindowsOcrEngine"):
            bot, _ = self.start(backend)
        self.assertEqual(bot._friend_mgr._chat_names(), ["达人朋友群", "小朋友", "阿明"])
        self.assertTrue(bot._friend_mgr._is_chat_title("达人朋友群 (35)"))
        self.assertFalse(bot._friend_mgr._is_chat_title("通过朋友验证"))

    def test_the_manager_tells_its_accepts_to_the_new_friend_scan(self):
        backend = SimpleNamespace(window_controller=FakeWindow(), window_lock=threading.Lock())
        heard = MagicMock()
        config = BotConfig(auto_accept_friends="off", auto_accept_interval_sec=300)
        bot = Bot(config)
        with patch("src.wechat.ocr.win_ocr.WindowsOcrEngine"):
            bot._start_friend_management(config, backend, MagicMock(), on_accepted=heard)
        self.assertIs(bot._friend_mgr._on_accepted, heard)

    def test_the_worker_runs_only_when_switched_on(self):
        backend = SimpleNamespace(window_controller=FakeWindow(), window_lock=threading.Lock())
        with patch("src.wechat.ocr.win_ocr.WindowsOcrEngine"):
            off, _ = self.start(backend, "off")
            on, _ = self.start(backend, "on")
        self.assertIsNone(off._auto_friend._thread)
        self.assertTrue(on._auto_friend._thread.is_alive())

    def test_a_failing_setup_does_not_stop_the_bot(self):
        backend = SimpleNamespace(window_controller=FakeWindow(), window_lock=threading.Lock())
        with patch("src.wechat.friend_manager.FriendManager", side_effect=RuntimeError("boom")):
            bot, admin = self.start(backend, "on")
        self.assertIsNone(bot._friend_mgr)
        admin.set_friend_manager.assert_not_called()


class WcdbBackendExposesItsWindowTests(unittest.TestCase):
    def test_window_controller_and_lock(self):
        backend = WcdbBackend(bot_display_name="小助手", groups=["测试群"])
        self.assertIs(backend.window_controller, backend._window)
        self.assertIs(backend.window_lock, backend._window_lock)


class WeChat4AddFriendTests(FriendTestCase):
    def test_wechat4_not_found(self):
        manager = self.manager(FakeWindow(), FakeOcr([row("无法找到该用户，请检查你填写的账号是否正确", 0.1, 0.5, 0.8, 0.6)]))
        with patch.object(manager, "_open_add_friend_dialog_wechat4", return_value=999), \
             patch.object(manager, "_focus_window"), \
             patch.object(manager, "_close_window"):
            res = manager._add_friend_wechat4(HWND, "nonexistent", "")
            self.assertFalse(res["ok"])
            self.assertEqual(res["reason"], "not_found")

    def test_wechat4_already_friend(self):
        manager = self.manager(FakeWindow(), FakeOcr([row("朋友资料", 0.1, 0.4, 0.3, 0.45), row("语音聊天", 0.4, 0.8, 0.6, 0.9)]))
        with patch.object(manager, "_open_add_friend_dialog_wechat4", return_value=999), \
             patch.object(manager, "_focus_window"), \
             patch.object(manager, "_close_window"):
            res = manager._add_friend_wechat4(HWND, "friend_user", "")
            self.assertFalse(res["ok"])
            self.assertEqual(res["reason"], "already_friend")

    def test_wechat4_send_success(self):
        add_btn = row("添加到通讯录", 0.4, 0.8, 0.6, 0.9)
        send_btn = row("发送", 0.4, 0.8, 0.6, 0.9)
        ocr = FakeOcr([add_btn], [send_btn], [])
        window = FakeWindow()
        manager = self.manager(window, ocr)
        with patch.object(manager, "_open_add_friend_dialog_wechat4", return_value=999), \
             patch.object(manager, "_focus_window"), \
             patch.object(manager, "_close_window"):
            res = manager._add_friend_wechat4(HWND, "new_friend", "你好呀")
            self.assertTrue(res["ok"])
            self.assertEqual(res["target"], "new_friend")
            self.assertIn("你好呀", res["message"])


class CloseWindowTests(FriendTestCase):
    """_close_window sends Alt+F4 only to a window that has the keyboard (Windows API faked)."""

    def close(self, foreground, visible=True):
        win32gui = MagicMock()
        win32gui.IsWindow.return_value = True
        win32gui.IsWindowVisible.return_value = visible
        win32gui.GetForegroundWindow.return_value = foreground
        win32con = SimpleNamespace(WM_CLOSE=0x10)
        manager = self.manager(FakeWindow(), FakeOcr([]))
        with patch.object(friend_manager, "sys", SimpleNamespace(platform="win32")), \
             patch.dict("sys.modules", {"win32gui": win32gui, "win32con": win32con}), \
             patch.object(manager, "_focus_window"):
            manager._close_window(999)
        return win32gui

    def test_alt_f4_when_the_window_has_the_keyboard(self):
        win32gui = self.close(foreground=999)
        self.assertEqual(self.keys, [("combo", 0x12, 0x73)])
        win32gui.PostMessage.assert_not_called()

    def test_by_message_when_another_window_has_the_keyboard(self):
        win32gui = self.close(foreground=555)
        self.assertEqual(self.keys, [])                  # no Alt+F4 into the other window
        win32gui.PostMessage.assert_called_once_with(999, 0x10, 0, 0)

    def test_a_window_that_is_already_gone_is_left_alone(self):
        win32gui = self.close(foreground=999, visible=False)
        self.assertEqual(self.keys, [])
        win32gui.PostMessage.assert_not_called()


class CaptureTargetTests(FriendTestCase):
    def test_a_dialog_is_captured_by_its_own_handle(self):
        ocr = FakeOcr([row("x", 0, 0, 1, 1)])
        manager = self.manager(FakeWindow(), ocr)
        manager._capture_ocr()
        manager._capture_ocr(777)
        self.assertEqual(ocr.hwnds, [None, 777])

    def test_an_error_inside_capture_is_not_retried_as_a_main_window_capture(self):
        ocr = MagicMock()
        ocr.capture.side_effect = TypeError("boom")
        self.assertEqual(self.manager(FakeWindow(), ocr)._capture_ocr(777), [])
        self.assertEqual(ocr.capture.call_count, 1)


class OneClickAndFrontTests(FriendTestCase):
    """2026-10-29 (geigp's real machine): every button got two clicks (a posted one and a physical one), and a dialog
    behind another window of WeChat's own process stopped the action at once."""

    def test_a_click_on_a_dialog_button_is_one_click(self):
        manager = self.manager(FakeWindow(), FakeOcr([]))
        posted = []
        with patch.object(friend_manager, "post_click_window", side_effect=lambda *a: posted.append(a) or True), \
             patch.object(friend_manager, "sys", SimpleNamespace(platform="win32")):
            manager._click_at(999, 10, 20)
            manager._click_row(999, row("添加到通讯录", 0.4, 0.5, 0.6, 0.55))
        self.assertEqual(len(self.clicks), 2, "one physical click each")
        self.assertEqual(posted, [], "no second, posted click on top of it")

    def test_a_dialog_behind_a_wechat_window_is_brought_forward_and_the_action_goes_on(self):
        window = FakeWindow()
        window.foreground = False
        activated = []

        def activate(hwnd):
            activated.append(hwnd)
            window.foreground = True
            return True
        window.activate = activate
        manager = self.manager(window, FakeOcr([]))
        manager._is_wechat_foreground = lambda hwnd: True               # WeChat's own window is in front
        manager._foreground(999, exact=True)                            # no _Abort
        self.assertEqual(activated, [999])

    def test_a_dialog_that_cannot_be_brought_forward_still_stops_the_action(self):
        window = FakeWindow()
        window.foreground = False
        window.activate = lambda hwnd: False
        manager = self.manager(window, FakeOcr([]))
        manager._is_wechat_foreground = lambda hwnd: True
        with self.assertRaises(friend_manager._Abort):
            manager._foreground(999, exact=True)

    def test_another_program_in_front_is_never_pushed_aside(self):
        window = FakeWindow()
        window.foreground = False
        activated = []
        window.activate = lambda hwnd: activated.append(hwnd)
        manager = self.manager(window, FakeOcr([]))
        manager._is_wechat_foreground = lambda hwnd: False              # the user's own program is in front
        with self.assertRaises(friend_manager._Abort):
            manager._foreground(999, exact=True)
        self.assertEqual(activated, [], "keys never go to the user's window, and it is not taken from them")


class FakeDesktop:
    """A few top-level windows with the win32gui / win32process calls the 4.0 dialog lookup makes."""

    DIALOG_CLASS = "Qt51514QWindowIcon"
    MENU_CLASS = "Qt51514QWindowToolSaveBits"
    PID = 4242

    def __init__(self):
        self.windows = {HWND: {"cls": self.DIALOG_CLASS, "title": "微信", "rect": (0, 0, 1000, 800), "pid": self.PID}}
        self.on_click = []                       # one callback per click: what appears on the screen
        self.clicks = 0

    def add(self, hwnd, cls=DIALOG_CLASS, title="", rect=(100, 100, 600, 700), pid=PID):
        self.windows[hwnd] = {"cls": cls, "title": title, "rect": rect, "pid": pid}

    def click(self, x, y):
        if self.clicks < len(self.on_click):
            self.on_click[self.clicks]()
        self.clicks += 1
        return True

    def modules(self):
        gui, process = MagicMock(), MagicMock()
        gui.IsWindow.side_effect = lambda h: h in self.windows
        gui.IsWindowVisible.return_value = True
        gui.GetClassName.side_effect = lambda h: self.windows[h]["cls"]
        gui.GetWindowText.side_effect = lambda h: self.windows[h]["title"]
        gui.GetWindowRect.side_effect = lambda h: self.windows[h]["rect"]
        gui.EnumWindows.side_effect = lambda cb, extra: [cb(h, extra) for h in list(self.windows)] and None
        process.GetWindowThreadProcessId.side_effect = lambda h: (1, self.windows[h]["pid"])
        return {"win32gui": gui, "win32process": process}


class OpenAddFriendDialogTests(FriendTestCase):
    """The WeChat 4.0 add-friend window is found among the windows of the process without taking a chat for it."""

    CHAT, MENU, DIALOG = 501, 502, 503

    def open(self, desktop, window=None):
        manager = self.manager(window or FakeWindow(), FakeOcr([]))
        manager._clicker = desktop.click
        manager._rect_of = lambda h: (0, 0, 1000, 800)
        with patch.object(friend_manager, "sys", SimpleNamespace(platform="win32")), \
             patch.dict("sys.modules", desktop.modules()):
            return manager._open_add_friend_dialog_wechat4(HWND)

    def appears_after_clicks(self, desktop):
        desktop.on_click = [lambda: desktop.add(self.MENU, cls=FakeDesktop.MENU_CLASS, rect=(10, 60, 200, 300)),
                            lambda: desktop.add(self.DIALOG)]

    def test_opens_the_dialog_through_the_plus_menu_and_returns_the_new_window(self):
        desktop = FakeDesktop()
        self.appears_after_clicks(desktop)
        self.assertEqual(self.open(desktop), self.DIALOG)
        self.assertEqual(self.keys, [("combo", CTRL, 0x31)])             # Ctrl+1, then the two clicks
        self.assertEqual(desktop.clicks, 2)

    def test_a_chat_in_a_window_of_its_own_is_not_taken_for_the_dialog(self):
        desktop = FakeDesktop()
        desktop.add(self.CHAT, title="张三")                              # same class, same size range
        self.appears_after_clicks(desktop)
        self.assertEqual(self.open(desktop), self.DIALOG)
        self.assertEqual(desktop.clicks, 2)                              # it still opened the real dialog

    def test_without_a_new_window_nothing_is_returned_even_if_a_chat_window_fits(self):
        desktop = FakeDesktop()
        desktop.add(self.CHAT, title="张三")
        desktop.on_click = [lambda: desktop.add(self.MENU, cls=FakeDesktop.MENU_CLASS, rect=(10, 60, 200, 300))]
        self.assertIsNone(self.open(desktop))

    def test_the_dialog_is_found_by_its_title_whatever_size_the_process_sees(self):
        """A real machine: 746x1133 physical pixels, which a DPI-aware process sees; the size band would miss it."""
        desktop = FakeDesktop()
        desktop.on_click = [lambda: desktop.add(self.MENU, cls=FakeDesktop.MENU_CLASS, rect=(10, 60, 200, 300)),
                            lambda: desktop.add(self.DIALOG, title="添加朋友", rect=(1545, 470, 2291, 1603))]
        self.assertEqual(self.open(desktop), self.DIALOG)

    def test_without_the_title_a_window_of_the_wrong_size_is_not_the_dialog(self):
        desktop = FakeDesktop()
        desktop.on_click = [lambda: desktop.add(self.MENU, cls=FakeDesktop.MENU_CLASS, rect=(10, 60, 200, 300)),
                            lambda: desktop.add(self.DIALOG, rect=(1545, 470, 2291, 1603))]
        self.assertIsNone(self.open(desktop))

    def test_a_window_titled_plainly_weixin_counts_only_if_it_appears_after_the_click(self):
        """Some 4.x builds title the add-friend window 「微信」 (geigp, 2026-10-29). Other windows of the process are
        titled so too: one that was already open is never taken for the dialog (keys went there), a new one is."""
        desktop = FakeDesktop()
        other = 505
        desktop.add(other, title="微信", rect=(100, 100, 500, 800))              # already open: not the dialog
        desktop.on_click = [lambda: desktop.add(self.MENU, cls=FakeDesktop.MENU_CLASS, rect=(10, 60, 200, 300)),
                            lambda: desktop.add(self.DIALOG, title="微信", rect=(1545, 470, 2291, 1603))]
        self.assertEqual(self.open(desktop), self.DIALOG)
        self.assertEqual(desktop.clicks, 2, "the (+) and 「添加朋友」 were clicked: the old 「微信」 window was not used")
        lone = FakeDesktop()
        lone.add(other, title="Weixin", rect=(100, 100, 500, 800))
        lone.on_click = [lambda: lone.add(self.MENU, cls=FakeDesktop.MENU_CLASS, rect=(10, 60, 200, 300))]
        self.assertIsNone(self.open(lone), "nothing new appeared: no dialog, whatever the old window is called")

    def test_the_application_window_is_not_a_leftover_add_dialog(self):
        desktop = FakeDesktop()
        application = 504
        desktop.add(application, title="申请添加朋友", rect=(100, 100, 500, 800))      # a size that is a candidate
        self.appears_after_clicks(desktop)
        self.assertEqual(self.open(desktop), self.DIALOG)                # not the application window, which only
        self.assertEqual(desktop.clicks, 2)                              # contains the words: the real one was opened

    def test_a_dialog_left_over_from_an_earlier_run_is_reused_by_its_title(self):
        desktop = FakeDesktop()
        desktop.add(self.DIALOG, title="添加朋友")
        self.assertEqual(self.open(desktop), self.DIALOG)
        self.assertEqual(self.keys, [])
        self.assertEqual(desktop.clicks, 0)

    def test_nothing_is_typed_or_clicked_when_wechat_is_not_in_front(self):
        desktop = FakeDesktop()
        window = FakeWindow()
        window.foreground = False
        with self.assertRaises(friend_manager._Abort):
            self.open(desktop, window)
        self.assertEqual(self.keys, [])
        self.assertEqual(desktop.clicks, 0)

    def test_the_menu_is_not_clicked_when_it_never_appears(self):
        desktop = FakeDesktop()
        self.assertIsNone(self.open(desktop))
        self.assertEqual(desktop.clicks, 2)                              # retried the (+)


def badge_picture(*positions):
    """A window picture with red round badges in its left rail."""
    from PIL import Image, ImageDraw
    image = Image.new("RGB", (1000, 800), (240, 240, 240))
    draw = ImageDraw.Draw(image)
    for x, y in positions:
        draw.ellipse((x, y, x + 16, y + 16), fill=(250, 81, 81))
    return image


class LookForNewsTests(FriendTestCase):
    """The silent look: a picture of the window, nothing brought forward, clicked or typed."""

    NEW_FRIENDS = row("新的朋友", 0.15, 0.12, 0.25, 0.16)

    def manager_seeing(self, picture, window=None, ocr=None):
        manager = self.manager(window or FakeWindow(), ocr)
        manager._grab_window = lambda hwnd: picture
        return manager

    def test_without_a_window_it_cannot_tell(self):
        self.assertEqual(self.manager(None, None).look_for_news(), "unknown")

    def test_it_pictures_the_window_without_waking_or_activating_it(self):
        window = FakeWindow()
        manager = self.manager_seeing(badge_picture(), window)
        manager.look_for_news()
        self.assertEqual(window.find_calls, [(False, False)])              # not forced, not woken from the tray
        self.assertEqual(window.activations, 0)
        self.assertNothingHappened()

    def test_it_takes_no_lock_so_it_never_waits_for_a_reply(self):
        lock = threading.Lock()
        manager = self.manager(FakeWindow(), None, lock)
        manager._grab_window = lambda hwnd: badge_picture()
        lock.acquire()
        try:
            self.assertEqual(manager.look_for_news(), "changed")
        finally:
            lock.release()

    def test_a_window_that_cannot_be_pictured_is_unknown(self):
        manager = self.manager(FakeWindow(), None)
        manager._grab_window = lambda hwnd: (_ for _ in ()).throw(RuntimeError("WeChat is minimized"))
        self.assertEqual(manager.look_for_news(), "unknown")

    def test_no_window_found_is_unknown(self):
        self.assertEqual(self.manager_seeing(badge_picture(), FakeWindow(hwnd=None)).look_for_news(), "unknown")

    def test_a_clean_check_settles_the_rail(self):
        manager = self.manager_seeing(badge_picture((40, 120)), ocr=FakeOcr([self.NEW_FRIENDS], []))
        self.assertEqual(manager.look_for_news(), "changed")               # nothing to compare with yet
        manager.accept_friend_requests()                                   # reads the list to its end: nothing there
        self.assertEqual(manager.look_for_news(), "unchanged")

    def test_a_check_that_did_not_finish_leaves_the_rail_unsettled(self):
        manager = self.manager_seeing(badge_picture((40, 120)), FakeWindow(contacts_open=False), FakeOcr([]))
        manager.accept_friend_requests()                                   # the Contacts tab did not open
        self.assertEqual(manager.look_for_news(), "changed")

    def test_a_stuck_request_leaves_the_rail_unsettled_so_the_next_look_asks_again(self):
        accept = row("接受", 0.70, 0.21, 0.76, 0.25)
        manager = self.manager_seeing(badge_picture((40, 120)), ocr=FakeOcr([self.NEW_FRIENDS], [accept], [], [accept]))
        manager.accept_friend_requests()
        self.assertEqual(manager.look_for_news(), "changed")

    def test_a_new_badge_after_a_clean_check_is_news(self):
        pictures = [badge_picture((40, 120))]
        manager = self.manager(FakeWindow(), FakeOcr([self.NEW_FRIENDS], []))
        manager._grab_window = lambda hwnd: pictures[-1]
        manager.accept_friend_requests()
        pictures.append(badge_picture((40, 120), (40, 190)))              # a request arrives
        self.assertEqual(manager.look_for_news(), "changed")


class FocusReturnTests(FriendTestCase):
    NEW_FRIENDS = row("新的朋友", 0.15, 0.12, 0.25, 0.16)

    def test_the_focus_goes_back_to_the_window_the_user_was_in(self):
        window = FakeWindow()
        self.manager(window, FakeOcr([self.NEW_FRIENDS], [])).accept_friend_requests()
        self.assertEqual(window.focus_returned, [777])

    def test_also_when_the_window_could_not_be_brought_forward(self):
        window = FakeWindow(activates=False)
        self.manager(window, FakeOcr([])).accept_friend_requests()
        self.assertEqual(window.focus_returned, [777])

    def test_also_after_an_add_friend(self):
        window = FakeWindow()
        ocr = FakeOcr([row("搜索", 0.06, 0.04, 0.14, 0.08)])
        self.manager(window, ocr).add_friend("newbie")
        self.assertEqual(window.focus_returned, [777])

    def test_nothing_to_go_back_to(self):
        window = FakeWindow()
        window.previous = 0
        self.manager(window, FakeOcr([self.NEW_FRIENDS], [])).accept_friend_requests()
        self.assertEqual(window.focus_returned, [])

    def test_a_focus_that_cannot_be_returned_does_not_fail_the_check(self):
        window = FakeWindow()
        window._return_focus = lambda previous: (_ for _ in ()).throw(OSError("gone"))
        result = self.manager(window, FakeOcr([self.NEW_FRIENDS], [])).accept_friend_requests()
        self.assertEqual(result, [])


class FakeGate:
    def __init__(self, idle=1000.0):
        self.idle = idle
        self.own_input_marked = 0
        self.fail = False

    def idle_seconds(self):
        if self.fail:
            raise OSError("no GetLastInputInfo")
        return self.idle

    def mark_own_input(self):
        self.own_input_marked += 1


class QuietServiceTests(unittest.TestCase):
    """AutoFriendService: look silently, wait for the user to pause, force a check now and then."""

    def setUp(self):
        self.now = 0.0
        self.manager = MagicMock()
        self.manager.accept_friend_requests.return_value = []
        self.manager.look_for_news.return_value = "changed"
        self.gate = FakeGate()

    def service(self, **kw):
        kw.setdefault("idle_gate", self.gate)
        kw.setdefault("idle_sec", 60)
        kw.setdefault("full_check_sec", 900)
        return AutoFriendService(self.manager, interval_sec=300, clock=lambda: self.now, **kw)

    def test_when_nothing_changed_nothing_is_done_and_the_user_is_not_even_asked(self):
        self.manager.look_for_news.return_value = "unchanged"
        gate_calls = []
        self.gate.idle_seconds = lambda: gate_calls.append(1) or 0.0           # busy, but it must not matter
        self.assertEqual(self.service().run_once(), [])
        self.manager.accept_friend_requests.assert_not_called()
        self.assertEqual(gate_calls, [])

    def test_news_and_an_idle_user_means_a_check(self):
        self.manager.accept_friend_requests.return_value = [{"status": "accepted"}]
        self.assertEqual(self.service().run_once(), [{"status": "accepted"}])

    def test_news_while_the_user_is_busy_waits(self):
        service = self.service()
        self.gate.idle = 5.0
        self.assertEqual(service.run_once(), [])
        self.assertTrue(service.postponed)
        self.manager.accept_friend_requests.assert_not_called()
        self.gate.idle = 61.0                                                   # the user paused
        service.run_once()
        self.assertFalse(service.postponed)
        self.manager.accept_friend_requests.assert_called_once()

    def test_a_window_that_cannot_be_pictured_still_gets_a_check_when_the_user_is_idle(self):
        self.manager.look_for_news.return_value = "unknown"
        self.service().run_once()
        self.manager.accept_friend_requests.assert_called_once()

    def test_a_window_that_cannot_be_pictured_waits_for_an_idle_user_too(self):
        self.manager.look_for_news.return_value = "unknown"
        self.gate.idle = 3.0
        service = self.service()
        service.run_once()
        self.assertTrue(service.postponed)
        self.manager.accept_friend_requests.assert_not_called()

    def test_with_the_watch_off_every_tick_is_a_check_but_still_waits_for_the_user(self):
        service = self.service(watch=False)
        self.gate.idle = 2.0
        service.run_once()
        self.manager.look_for_news.assert_not_called()
        self.manager.accept_friend_requests.assert_not_called()
        self.gate.idle = 100.0
        service.run_once()
        self.manager.accept_friend_requests.assert_called_once()

    def test_a_check_is_forced_now_and_then_even_when_nothing_looks_new(self):
        self.manager.look_for_news.return_value = "unchanged"
        service = self.service()
        self.now = 899.0
        service.run_once()
        self.manager.accept_friend_requests.assert_not_called()
        self.now = 901.0                                                        # a badge that is not recognised must not hide a request for good
        service.run_once()
        self.manager.accept_friend_requests.assert_called_once()
        self.now = 1000.0                                                       # and the clock starts again
        service.run_once()
        self.manager.accept_friend_requests.assert_called_once()

    def test_the_forced_check_can_be_switched_off(self):
        self.manager.look_for_news.return_value = "unchanged"
        service = self.service(full_check_sec=0)
        self.now = 10 ** 6
        service.run_once()
        self.manager.accept_friend_requests.assert_not_called()

    def test_without_an_idle_time_there_is_no_waiting(self):
        self.gate.idle = 0.0
        self.service(idle_sec=0).run_once()
        self.manager.accept_friend_requests.assert_called_once()
        self.manager.accept_friend_requests.reset_mock()
        self.service(idle_gate=None).run_once()
        self.manager.accept_friend_requests.assert_called_once()

    def test_idle_time_that_cannot_be_read_does_not_block_the_check(self):
        self.gate.fail = True
        self.service().run_once()
        self.manager.accept_friend_requests.assert_called_once()

    def test_the_checks_own_input_is_marked_so_it_does_not_look_like_the_user(self):
        self.service().run_once()
        self.assertEqual(self.gate.own_input_marked, 1)

    def test_a_tick_that_did_nothing_marks_nothing(self):
        self.manager.look_for_news.return_value = "unchanged"
        self.service().run_once()
        self.assertEqual(self.gate.own_input_marked, 0)

    def test_a_failing_look_never_raises(self):
        self.manager.look_for_news.side_effect = RuntimeError("boom")
        self.assertEqual(self.service().run_once(), [])

    def test_the_worker_asks_again_soon_while_the_user_is_busy_and_after_an_interval_otherwise(self):
        waits = []

        class Event:
            def __init__(self, service):
                self.service = service

            def wait(self, seconds):
                waits.append(seconds)
                if len(waits) == 3:
                    self.service.gate.idle = 100.0                                # the user pauses
                return len(waits) > 4

            def set(self):
                pass

        service = self.service()
        service.gate = self.gate
        self.gate.idle = 1.0
        service._stop_event = Event(service)
        service._run()
        self.assertEqual(waits, [300, friend_manager.POSTPONE_RETRY_SEC, friend_manager.POSTPONE_RETRY_SEC, 300, 300])


class QuietConfigTests(unittest.TestCase):
    def test_defaults(self):
        config = BotConfig()
        self.assertEqual((config.auto_accept_idle_sec, config.auto_accept_watch, config.auto_accept_full_check_sec),
                         (60, "on", 900))

    def test_from_the_environment(self):
        env = {"ANTHROPIC_API_KEY": "sk-ant-test-key", "AUTO_ACCEPT_IDLE_SEC": "30",
               "AUTO_ACCEPT_WATCH": "no", "AUTO_ACCEPT_FULL_CHECK_SEC": "0"}
        with patch.dict(os.environ, env, clear=True):
            config = load_config()
        self.assertEqual((config.auto_accept_idle_sec, config.auto_accept_watch, config.auto_accept_full_check_sec),
                         (30, "off", 0))

    def test_valid_values(self):
        _validate_config({"auto_accept_idle_sec": 0, "auto_accept_watch": "off", "auto_accept_full_check_sec": 0})
        _validate_config({"auto_accept_idle_sec": 3600, "auto_accept_full_check_sec": 60})

    def test_invalid_values(self):
        for bad in ({"auto_accept_idle_sec": -1}, {"auto_accept_idle_sec": 3601}, {"auto_accept_watch": "maybe"},
                    {"auto_accept_full_check_sec": 30}, {"auto_accept_full_check_sec": 86401}):
            with self.assertRaises(RuntimeError, msg=bad):
                _validate_config(bad)

    def test_the_bot_hands_them_to_the_service(self):
        config = BotConfig(auto_accept_friends="off", auto_accept_idle_sec=45, auto_accept_watch="off",
                           auto_accept_full_check_sec=120)
        bot = Bot(config)
        backend = SimpleNamespace(window_controller=FakeWindow(), window_lock=threading.Lock())
        with patch("src.wechat.ocr.win_ocr.WindowsOcrEngine"):
            bot._start_friend_management(config, backend, MagicMock())
        service = bot._auto_friend
        self.assertEqual((service._idle_sec, service._watch, service._full_check_sec), (45.0, False, 120.0))
        self.assertTrue(hasattr(service._idle_gate, "idle_seconds"))



# ── WeChat 4.0's dialogs are never confused with a chat open in a window of its own (win review F7) ──
#
# A chat can be open in a window of its own (SEND_QUIET, or by hand): same process, same window class as
# the dialogs, and its title is the chat's name, 「达人朋友群」 or 「小朋友」 say.  Friend management used to
# take the first window whose title merely contained 验证 / 确定 / 朋友 (申请 / 验证 / 朋友 for the
# application window), clicked into its lower part and pressed Enter there: what an operator had typed in
# that chat, or the greeting, went out to that chat.  Now a dialog is a window that appeared after the
# click that opens it, titled exactly as WeChat titles it, not named like a chat, and nothing is clicked
# or typed into it unless that very window is in front.

CHAT_GROUP, CHAT_PERSON, POPUP, APPLY, ADD_DIALOG = 601, 602, 603, 604, 605


class DesktopWindow(FakeWindow):
    """The window controller over a FakeDesktop: one window at a time is in front (``front``)."""

    def __init__(self, front=HWND):
        super().__init__()
        self.front = front

    def _foreground_matches(self, hwnd):
        return hwnd == self.front


class DialogTestCase(FriendTestCase):
    def setUp(self):
        super().setUp()
        self.desktop = FakeDesktop()
        self.desktop.add(CHAT_GROUP, title="达人朋友群")               # chats open in windows of their own
        self.desktop.add(CHAT_PERSON, title="小朋友")
        self.window = DesktopWindow()
        self.focusable = True                                       # does SetForegroundWindow work?

    def make(self, ocr=None, chat_names=("达人朋友群", "小朋友", "测试群")):
        manager = FriendManager(window_controller=self.window, ocr_engine=ocr or FakeOcr([]), clicker=self.click,
                                rect_of=lambda h: self.desktop.windows[h]["rect"], sleeper=lambda s: None,
                                chat_names=lambda: list(chat_names))
        manager._focus_window = self.focus
        return manager

    def click(self, x, y):
        self.clicks.append((x, y))
        self.events.append(("click", self.window.front, x, y))
        return self.desktop.click(x, y)

    def focus(self, hwnd):
        if self.focusable:
            self.window.front = hwnd

    def _key_event(self, event):                                     # which window had the keyboard
        self.keys.append(event)
        self.events.append((*event, "front", self.window.front))
        if event == ("key", VK_RETURN) and self.window.front == APPLY:
            self.desktop.windows.pop(APPLY, None)                     # WeChat sends the application and closes it

    def run_win32(self, fn, *args):
        with patch.object(friend_manager, "sys", SimpleNamespace(platform="win32")), \
             patch.dict("sys.modules", self.desktop.modules()):
            return fn(*args)


class PopupDialogTests(DialogTestCase):
    def before(self, manager):
        return self.run_win32(manager._window_snapshot, HWND)

    def test_a_chat_window_with_朋友_in_its_name_is_not_the_confirmation_dialog(self):
        manager = self.make()
        before = self.before(manager)
        self.assertIsNone(self.run_win32(manager._find_popup_dialog, HWND, before))     # was the chat (601)

    def test_a_chat_window_that_opens_meanwhile_is_not_it_either(self):
        manager = self.make()
        before = self.before(manager)
        self.desktop.add(606, title="小朋友们")                        # new, but a chat's title
        self.assertIsNone(self.run_win32(manager._find_popup_dialog, HWND, before))

    def test_the_dialog_that_appears_is_found_whatever_order_windows_are_listed_in(self):
        manager = self.make()
        before = self.before(manager)
        self.desktop.add(POPUP, title="通过朋友验证")
        self.assertEqual(self.run_win32(manager._find_popup_dialog, HWND, before), POPUP)

    def test_a_chat_named_like_the_dialog_is_not_it(self):
        manager = self.make(chat_names=("通过朋友验证",))
        before = self.before(manager)
        self.desktop.add(POPUP, title="通过朋友验证")
        self.assertIsNone(self.run_win32(manager._find_popup_dialog, HWND, before))

    def test_without_a_list_of_the_windows_before_the_click_nothing_is_taken(self):
        manager = self.make()
        self.desktop.add(POPUP, title="通过朋友验证")
        self.assertIsNone(self.run_win32(manager._find_popup_dialog, HWND, None))

    def test_nothing_is_clicked_or_typed_unless_the_dialog_itself_is_in_front(self):
        manager = self.make()
        self.desktop.add(POPUP, title="通过朋友验证", rect=(100, 100, 500, 700))
        self.window.front = CHAT_PERSON                               # the chat window has the keyboard
        self.focusable = False                                        # and SetForegroundWindow does not work
        with self.assertRaises(friend_manager._Abort):
            self.run_win32(manager._confirm_popup_dialog, POPUP)
        self.assertNothingHappened()                                 # no click, no Enter into 「小朋友」

    def test_the_dialog_in_front_gets_the_click_and_the_enter(self):
        manager = self.make()
        self.desktop.add(POPUP, title="通过朋友验证", rect=(100, 100, 500, 700))
        self.run_win32(manager._confirm_popup_dialog, POPUP)
        self.assertEqual(self.events, [("click", POPUP, 100 + int(0.318 * 400), 100 + int(0.930 * 600)),
                                       ("key", VK_RETURN, "front", POPUP)])

    def test_an_accept_with_a_chat_window_open_types_only_into_the_dialog(self):
        accept = row("前往验证", 0.70, 0.21, 0.80, 0.25)
        ocr = FakeOcr([AcceptFriendRequestsTests.NEW_FRIENDS],
                      [row("张三 申请添加你为朋友", 0.35, 0.20, 0.50, 0.25), accept],
                      [],                                             # the main window shows no 确定
                      [row("张三", 0.35, 0.20, 0.50, 0.25)])          # the request is gone
        manager = self.make(ocr)
        self.desktop.on_click = [lambda: None,                       # 新的朋友
                                 lambda: self.desktop.add(POPUP, title="通过朋友验证", rect=(100, 100, 500, 700))]
        result = self.run_win32(manager.accept_friend_requests)
        self.assertEqual([r["status"] for r in result], ["accepted"])
        typed = [e for e in self.events if e[0] in ("key", "combo")]
        self.assertEqual(typed, [("key", VK_RETURN, "front", POPUP)])  # the one Enter, into the dialog
        self.assertNotIn(CHAT_PERSON, [e[1] for e in self.events if e[0] == "click"])

    def test_an_accept_whose_dialog_will_not_come_forward_is_stopped_and_the_dialog_closed(self):
        accept = row("前往验证", 0.70, 0.21, 0.80, 0.25)
        ocr = FakeOcr([AcceptFriendRequestsTests.NEW_FRIENDS],
                      [row("张三 申请添加你为朋友", 0.35, 0.20, 0.50, 0.25), accept], [])
        manager = self.make(ocr)
        closed = []
        manager._close_window = closed.append
        self.desktop.on_click = [lambda: None, lambda: self.desktop.add(POPUP, title="通过朋友验证")]
        self.focusable = False
        self.window.front = HWND
        result = self.run_win32(manager.accept_friend_requests)
        self.assertEqual(result, [])
        self.assertEqual([e for e in self.events if e[0] in ("key", "combo")], [])   # no Enter anywhere
        self.assertEqual(closed, [POPUP])                             # cancelled, not left open


class ApplyDialogTests(DialogTestCase):
    def test_a_chat_window_is_not_the_application_window(self):
        manager = self.make()
        before = self.run_win32(manager._window_snapshot, HWND)
        self.desktop.add(ADD_DIALOG, title="添加朋友")
        self.assertIsNone(self.run_win32(manager._find_apply_dialog, HWND, ADD_DIALOG, before))   # was 601

    def test_the_application_window_that_appears_is_found(self):
        manager = self.make()
        before = self.run_win32(manager._window_snapshot, HWND)
        self.desktop.add(ADD_DIALOG, title="添加朋友")
        self.desktop.add(606, title="申请添加朋友们的群")              # a chat that opened meanwhile
        self.desktop.add(APPLY, title="申请添加朋友")
        self.assertEqual(self.run_win32(manager._find_apply_dialog, HWND, ADD_DIALOG, before), APPLY)

    def add_friend(self, apply_comes_forward=True):
        """The 4.0 add-friend flow with 「小朋友」 open in its own window: search, 添加到通讯录, greeting, 确定."""
        add_button = row("添加到通讯录", 0.4, 0.8, 0.6, 0.9)
        ocr = FakeOcr([add_button], [row("发送添加朋友申请", 0.1, 0.1, 0.5, 0.2)], [])
        manager = self.make(ocr)
        self.desktop.add(ADD_DIALOG, title="添加朋友", rect=(200, 100, 600, 800))
        self.window.front = ADD_DIALOG
        closed = []
        manager._close_window = lambda h: closed.append(h) or self.desktop.windows.pop(h, None)

        def application_opens():
            self.desktop.add(APPLY, title="申请添加朋友", rect=(200, 100, 600, 900))
            if not apply_comes_forward:
                self.focusable = False
                self.window.front = CHAT_PERSON                       # say the chat window got the keyboard

        self.desktop.on_click = [lambda: None, application_opens]     # the search box, 添加到通讯录
        manager._open_add_friend_dialog_wechat4 = lambda hwnd: ADD_DIALOG
        manager._is_window_visible = lambda h: h in self.desktop.windows
        result = self.run_win32(manager._add_friend_wechat4, HWND, "wxid_target", "你好呀")
        return result, closed

    def test_the_greeting_goes_only_into_the_application_window(self):
        result, closed = self.add_friend()
        typed_into = {e[-1] for e in self.events if e[0] in ("key", "combo")}
        self.assertTrue(result["ok"], result)
        self.assertEqual(typed_into, {ADD_DIALOG, APPLY})             # never 「小朋友」 (602)
        self.assertEqual(self.window.pasted, ["wxid_target", "你好呀"])

    def test_a_click_that_brings_the_dialog_forward_is_enough_when_setforegroundwindow_was_not(self):
        """SetForegroundWindow may be refused; WeChat's main window is in front, so the click on the search box
        goes ahead (it only moves the focus) and brings the dialog forward: then the keys are allowed."""
        add_button = row("添加到通讯录", 0.4, 0.8, 0.6, 0.9)
        ocr = FakeOcr([add_button], [row("发送添加朋友申请", 0.1, 0.1, 0.5, 0.2)], [])
        manager = self.make(ocr)
        self.desktop.add(ADD_DIALOG, title="添加朋友", rect=(200, 100, 600, 800))
        self.focusable = False
        self.window.front = HWND                                       # the main window, as after the menu
        manager._close_window = lambda h: self.desktop.windows.pop(h, None)

        def search_box_clicked():
            self.window.front = ADD_DIALOG                            # Windows activates the clicked window

        def application_opens():
            self.desktop.add(APPLY, title="申请添加朋友", rect=(200, 100, 600, 900))
            self.window.front = APPLY                                 # WeChat activates its new window

        self.desktop.on_click = [search_box_clicked, application_opens]
        manager._open_add_friend_dialog_wechat4 = lambda hwnd: ADD_DIALOG
        manager._is_window_visible = lambda h: h in self.desktop.windows
        gui = self.desktop.modules()
        gui["win32gui"].GetForegroundWindow.side_effect = lambda: self.window.front
        with patch.object(friend_manager, "sys", SimpleNamespace(platform="win32")), \
             patch.dict("sys.modules", gui):
            result = manager._add_friend_wechat4(HWND, "wxid_target", "你好呀")
        self.assertTrue(result["ok"], result)
        self.assertEqual({e[-1] for e in self.events if e[0] in ("key", "combo")}, {ADD_DIALOG, APPLY})

    def test_an_application_window_that_is_not_in_front_gets_nothing_and_both_dialogs_close(self):
        with self.assertRaises(friend_manager._Abort):
            self.add_friend(apply_comes_forward=False)
        self.assertNotIn(CHAT_PERSON, {e[-1] for e in self.events if e[0] in ("key", "combo")})
        self.assertEqual(self.window.pasted, ["wxid_target"])         # the greeting was never pasted


# ── The remark (备注) of a request (加百应达人微信, 2026-10-29) ───────────────────────────────
#
# add_friend's ``remark`` goes into the 「备注」 field of WeChat 4.0's application window.  That window has no UIA
# controls and nobody has seen yet where its remark field is, so the field is found by OCR (a label reading 备注 /
# 备注名 / 设置备注, its input the first row right below it) or not at all: nothing is clicked for it then, and the
# request goes out as before.  Without a remark the window is driven exactly as it was.

class RemarkFieldTests(unittest.TestCase):
    LABEL = row("备注", 0.05, 0.30, 0.10, 0.33)
    NICK = row("小鹿🌸", 0.06, 0.36, 0.20, 0.39)

    def test_the_first_row_right_below_the_label_is_the_input(self):
        field, why = friend_manager._remark_field([row("发送添加朋友申请", 0.05, 0.08, 0.40, 0.11), self.LABEL,
                                                   row("标签", 0.05, 0.50, 0.10, 0.53), self.NICK])
        self.assertEqual((field, why), (self.NICK, ""))

    def test_the_label_may_read_otherwise(self):
        for text in ("备注名", "设置备注", "备 注：", "备注:"):
            field, _ = friend_manager._remark_field([row(text, 0.05, 0.30, 0.12, 0.33), self.NICK])
            self.assertEqual(field, self.NICK, text)

    def test_nothing_is_guessed(self):
        cases = {
            "no label": [row("备注信息", 0.05, 0.30, 0.15, 0.33), self.NICK],
            "the label beside its input": [self.LABEL, row("小鹿", 0.20, 0.30, 0.40, 0.33), row("标签", 0.05, 0.36, 0.10, 0.39)],
            "too far below": [self.LABEL, row("小鹿", 0.06, 0.43, 0.20, 0.46)],
            "not under the label": [self.LABEL, row("小鹿", 0.50, 0.36, 0.70, 0.39)],
            "the next label (an empty field)": [self.LABEL, row("标签", 0.05, 0.36, 0.10, 0.39)],
            "a button": [self.LABEL, row("确定", 0.06, 0.36, 0.12, 0.39)],
            "a placeholder like a label": [self.LABEL, row("备注名", 0.06, 0.36, 0.14, 0.39)],
            "the friend permissions": [self.LABEL, row("设置朋友权限", 0.05, 0.36, 0.20, 0.39)],
        }
        for case, rows in cases.items():
            field, why = friend_manager._remark_field(rows)
            self.assertIsNone(field, case)
            self.assertTrue(why, case)

    def test_the_topmost_label_counts_and_a_row_above_it_is_never_its_input(self):
        rows = [row("我是测试号", 0.06, 0.25, 0.30, 0.28), self.LABEL, self.NICK, row("备注", 0.05, 0.70, 0.10, 0.73)]
        self.assertEqual(friend_manager._remark_field(rows)[0], self.NICK)

    def test_the_log_names_only_the_windows_own_words(self):
        rows = [row("发送添加朋友申请", 0.05, 0.08, 0.40, 0.11), row("我是测试号", 0.06, 0.13, 0.30, 0.16),
                row("小鹿🌸", 0.06, 0.36, 0.20, 0.39), row("确定", 0.30, 0.90, 0.40, 0.95)]
        self.assertEqual(friend_manager._landmarks(rows), "发送添加朋友申请@0.08, 确定@0.90")


class RemarkTests(DialogTestCase):
    GREETING_ROWS = [row("发送添加朋友申请", 0.1, 0.1, 0.5, 0.2)]          # what ApplyDialogTests' window shows
    LABEL = row("备注", 0.05, 0.30, 0.10, 0.33)
    NICK = row("小鹿🌸", 0.06, 0.36, 0.20, 0.39)                          # her nickname, pre-filled in the field
    FIELD_ROWS = [row("发送添加朋友申请", 0.05, 0.08, 0.40, 0.11), row("我是测试号", 0.06, 0.13, 0.30, 0.16), LABEL, NICK,
                  row("标签", 0.05, 0.47, 0.10, 0.50)]
    # The 4.0 add with 「小朋友」 open in its own window, as it was before the remark (captured on 1a7037e): the search
    # box, the number, Enter; 添加到通讯录; the greeting box, the greeting; the green 确定 by position; Enter.
    BEFORE = [("click", ADD_DIALOG, 340, 182), ("combo", CTRL, KEY_A, "front", ADD_DIALOG),
              ("key", VK_BACK, "front", ADD_DIALOG), ("combo", CTRL, KEY_V, "front", ADD_DIALOG),
              ("key", VK_RETURN, "front", ADD_DIALOG), ("click", ADD_DIALOG, 400, 695),
              ("click", APPLY, 320, 244), ("combo", CTRL, KEY_A, "front", APPLY), ("key", VK_BACK, "front", APPLY),
              ("combo", CTRL, KEY_V, "front", APPLY), ("click", APPLY, 334, 846), ("key", VK_RETURN, "front", APPLY)]

    def add(self, apply_rows, *remark, on_remark_click=None, clicker=None):
        """``_add_friend_wechat4`` (ApplyDialogTests' set-up); ``apply_rows``: what OCR reads in the application window;
        ``on_remark_click``: what happens on the third click (the remark field's, when it is clicked)."""
        ocr = FakeOcr([row("添加到通讯录", 0.4, 0.8, 0.6, 0.9)], apply_rows, [])
        manager = self.make(ocr)
        self.desktop.add(ADD_DIALOG, title="添加朋友", rect=(200, 100, 600, 800))
        self.window.front = ADD_DIALOG
        self.closed = []
        manager._close_window = lambda h: self.closed.append(h) or self.desktop.windows.pop(h, None)
        self.desktop.on_click = [lambda: None, lambda: self.desktop.add(APPLY, title="申请添加朋友", rect=(200, 100, 600, 900)),
                                 on_remark_click or (lambda: None)]
        self.desktop.clicks = 0
        if clicker is not None:
            manager._clicker = clicker
        manager._open_add_friend_dialog_wechat4 = lambda hwnd: ADD_DIALOG
        manager._is_window_visible = lambda h: h in self.desktop.windows
        return self.run_win32(manager._add_friend_wechat4, HWND, "wxid_target", "你好呀", *remark)

    @staticmethod
    def remark_events(field=NICK):
        """The remark's click (the field's centre in the 400 x 800 application window at 200, 100) and its keys."""
        x = 200 + int((field["x0"] + field["x1"]) / 2 * 400)
        y = 100 + int((field["y0"] + field["y1"]) / 2 * 800)
        return [("click", APPLY, x, y), ("combo", CTRL, KEY_A, "front", APPLY), ("key", VK_BACK, "front", APPLY),
                ("combo", CTRL, KEY_V, "front", APPLY)]

    def test_without_a_remark_the_window_is_driven_exactly_as_before(self):
        for rows in (self.GREETING_ROWS, self.FIELD_ROWS):            # a remark field on the screen changes nothing
            with self.subTest(rows=len(rows)):
                self.setUp()
                for remark in ((), ("",)):
                    self.events.clear()
                    self.window.pasted.clear()
                    result = self.add(rows, *remark)
                    self.assertEqual(self.events, self.BEFORE)
                    self.assertEqual(self.window.pasted, ["wxid_target", "你好呀"])
                    self.assertEqual(sorted(result), ["message", "ok", "target"])        # no remark_set either

    def test_the_remark_goes_into_the_field_below_its_label_before_the_greeting(self):
        with self.assertLogs("src.wechat.friend_manager", level="INFO") as logs:
            result = self.add(self.FIELD_ROWS, "抖音-小鹿")
        self.assertTrue(result["ok"], result)
        self.assertIs(result["remark_set"], True)
        self.assertEqual(self.events, self.BEFORE[:6] + self.remark_events() + self.BEFORE[6:])
        self.assertEqual(self.window.pasted, ["wxid_target", "抖音-小鹿", "你好呀"])
        self.assertNotIn(CHAT_PERSON, {e[-1] for e in self.events if e[0] in ("key", "combo")})
        self.assertTrue(any("the remark was typed" in line for line in logs.output))
        self.assertFalse(any("小鹿" in line for line in logs.output))                   # her name never in the log

    def test_no_field_on_the_screen_means_no_click_for_it_and_the_request_goes_as_before(self):
        cases = {"no label": self.GREETING_ROWS,
                 "nothing below the label": [self.LABEL, row("标签", 0.05, 0.47, 0.10, 0.50)],
                 "the label beside its input": [self.LABEL, row("小鹿", 0.20, 0.30, 0.40, 0.33)]}
        for case, rows in cases.items():
            with self.subTest(case=case):
                self.setUp()
                with self.assertLogs("src.wechat.friend_manager", level="INFO") as logs:
                    result = self.add(rows, "抖音-小鹿")
                self.assertTrue(result["ok"], result)
                self.assertIs(result["remark_set"], False)
                self.assertEqual(self.events, self.BEFORE)
                self.assertEqual(self.window.pasted, ["wxid_target", "你好呀"])
                said = [r for r in logs.records if "no remark field (备注) was seen" in r.getMessage()]
                self.assertEqual([r.levelname for r in said], ["INFO"], logs.output)

    def test_a_remark_click_that_is_not_delivered_leaves_the_remark_out_not_the_request(self):
        clicks = []

        def clicker(x, y):
            clicks.append((x, y))
            self.events.append(("click", self.window.front, x, y))
            self.desktop.click(x, y)
            return len(clicks) != 3                                   # the remark field's click is lost
        result = self.add(self.FIELD_ROWS, "抖音-小鹿", clicker=clicker)
        self.assertTrue(result["ok"], result)
        self.assertIs(result["remark_set"], False)
        self.assertEqual(self.events, self.BEFORE[:6] + self.remark_events()[:1] + self.BEFORE[6:])
        self.assertEqual(self.window.pasted, ["wxid_target", "你好呀"])

    def test_an_error_while_typing_the_remark_does_not_fail_the_request(self):
        real = self.window._clipboard_text

        def clipboard(text, hwnd):
            if text == "抖音-小鹿":
                raise OSError("OpenClipboard failed")
            real(text, hwnd)
        self.window._clipboard_text = clipboard
        with self.assertLogs("src.wechat.friend_manager", level="WARNING"):
            result = self.add(self.FIELD_ROWS, "抖音-小鹿")
        self.assertTrue(result["ok"], result)
        self.assertIs(result["remark_set"], False)
        self.assertEqual(self.window.pasted, ["wxid_target", "你好呀"])               # the greeting still went in

    def test_the_application_window_losing_the_keyboard_still_stops_everything(self):
        def chat_takes_the_keyboard():
            self.focusable = False
            self.window.front = CHAT_PERSON
        with self.assertRaises(friend_manager._Abort):
            self.add(self.FIELD_ROWS, "抖音-小鹿", on_remark_click=chat_takes_the_keyboard)
        self.assertNotIn(CHAT_PERSON, {e[-1] for e in self.events if e[0] in ("key", "combo")})
        self.assertEqual(self.window.pasted, ["wxid_target"])                          # neither remark nor greeting
        self.assertEqual(self.closed, [APPLY, ADD_DIALOG])

    def test_add_friend_answers_remark_set_only_when_a_remark_was_asked(self):
        manager = self.make()
        manager._is_wechat4 = lambda hwnd: True
        given = []

        def wechat4(hwnd, keyword, message, remark=""):
            given.append(remark)
            return {"ok": True, "target": keyword, "message": "已成功", **({"remark_set": True} if remark else {})}
        manager._add_friend_wechat4 = wechat4
        self.assertNotIn("remark_set", manager.add_friend("wxid_target", "你好呀"))
        self.assertIs(manager.add_friend("wxid_target", "你好呀", remark=" 抖音-\n小鹿 ")["remark_set"], True)
        self.assertIs(manager.add_friend("wxid_target", "你好呀", remark="抖" * 40)["remark_set"], True)
        self.assertEqual(given, ["", "抖音- 小鹿", "抖" * friend_manager.REMARK_MAX_CHARS])
        failed = manager.add_friend(" ", "你好呀", remark="抖音-小鹿")                    # (before the window: invalid)
        self.assertEqual((failed["reason"], failed["remark_set"]), ("invalid", False))


class RemarkOnTheSingleWindowUiTests(FriendTestCase):
    """The single-window UI (WeChat 3.x): its application dialog is not read for a remark; said once, the request as
    before."""

    # The 3.x add of AddFriendTests.test_sends_the_application_with_the_greeting, as it was (captured on 1a7037e)
    BEFORE = [("click", 100, 60), ("combo", CTRL, KEY_A), ("key", VK_BACK), ("combo", CTRL, KEY_V), ("click", 224, 175),
              ("click", 600, 725), ("combo", CTRL, KEY_A), ("combo", CTRL, KEY_V), ("click", 540, 675), ("key", VK_ESCAPE)]

    def run_add(self, manager, **kw):
        self.events.clear()
        window = manager._window
        window.pasted.clear()
        manager._ocr = FakeOcr([AddFriendTests.SEARCH_BOX], [AddFriendTests.ENTRY], [AddFriendTests.ADD],
                               [AddFriendTests.SEND], [])
        return manager.add_friend("newbie", "Hello!", **kw)

    def test_the_remark_is_left_out_and_said_once(self):
        manager = self.manager(FakeWindow(), FakeOcr([]))
        self.assertNotIn("remark_set", self.run_add(manager))
        self.assertEqual(self.events, self.BEFORE)
        with self.assertLogs("src.wechat.friend_manager", level="INFO") as logs:
            for _ in range(2):
                result = self.run_add(manager, remark="抖音-小鹿")
                self.assertTrue(result["ok"])
                self.assertIs(result["remark_set"], False)
                self.assertEqual(self.events, self.BEFORE)
                self.assertEqual(manager._window.pasted, ["newbie", "Hello!"])
        self.assertEqual(sum("(said once)" in line for line in logs.output), 1)


# ── An unexpected error inside a friend action (win review F8) ─────────────────────
#
# A pywin32 error (a window handle gone, a dialog closed meanwhile) is not an _Abort: it used to go all
# the way up, the admin heard nothing at all, and WeChat 4.0's add-friend window stayed open.  Now the
# admin is told 「…出错…（详见日志）」, the dialogs opened are closed, and the window is put back, the
# focus returned and the window lock released as before.

PYWIN_ERROR = OSError("pywintypes.error (1400, 'GetWindowRect', '无效的窗口句柄')")


class BoomWindow(FakeWindow):
    def _goto_contacts_tab(self, hwnd):
        raise PYWIN_ERROR


class UnexpectedErrorTests(FriendTestCase):
    def setUp(self):
        super().setUp()
        self.lock = threading.Lock()

    def manager(self, window=None, ocr=None, lock=None, click_ok=True):
        return super().manager(window, ocr, lock=self.lock, click_ok=click_ok)

    def assertPutBack(self, window):
        self.assertEqual(window.restored, [("state", HWND)])
        self.assertEqual(window.focus_returned, [777])
        self.assertFalse(self.lock.locked())

    def test_the_admin_hears_about_an_error_while_accepting(self):
        window = BoomWindow()
        admin = AdminCommandHandler(friend_manager=self.manager(window, FakeOcr([])))
        reply = admin.handle("同意好友")
        self.assertIn("出错", reply)
        self.assertIn("详见日志", reply)
        self.assertPutBack(window)

    def test_requests_accepted_before_the_error_are_still_reported(self):
        accept = row("接受", 0.70, 0.21, 0.76, 0.25)
        second = row("接受", 0.70, 0.31, 0.76, 0.35)
        ocr = FakeOcr([AcceptFriendRequestsTests.NEW_FRIENDS], [accept, second], [], [second], [second])
        window = FakeWindow()
        manager = self.manager(window, ocr)
        clicks = []

        def click(x, y):
            clicks.append((x, y))
            if len(clicks) == 3:                                      # the second accept: the handle is gone
                raise PYWIN_ERROR
            return True
        manager._clicker = click
        results = []
        real = manager.accept_friend_requests
        manager.accept_friend_requests = lambda: results.append(real()) or results[-1]
        reply = AdminCommandHandler(friend_manager=manager).handle("同意好友")
        self.assertEqual(len(results[0]), 1)                          # the first one went through
        self.assertIn("1400", results[0].error)
        self.assertEqual(reply, "同意好友时出错，已停止，之前已同意 1 位（详见日志）")
        self.assertPutBack(window)

    def test_an_error_in_the_add_friend_window_closes_it_and_tells_the_admin(self):
        window = FakeWindow()
        manager = self.manager(window, FakeOcr([]))
        closed = []
        manager._close_window = closed.append
        manager._is_wechat4 = lambda hwnd: True
        manager._open_add_friend_dialog_wechat4 = lambda hwnd: 999
        manager._focus_window = lambda hwnd: None
        manager._rect_of = lambda hwnd: (_ for _ in ()).throw(PYWIN_ERROR)
        result = manager.add_friend("wxid_target", "你好")
        self.assertEqual((result["ok"], result["reason"]), (False, "error"))
        self.assertIn("详见日志", result["message"])
        self.assertEqual(closed, [999])                                # the 「添加朋友」 window is not left open
        reply = AdminCommandHandler(friend_manager=manager).handle("添加好友 wxid_target 你好")
        self.assertIn("出错", reply)
        self.assertEqual(window.restored, [("state", HWND)] * 2)
        self.assertFalse(self.lock.locked())

    def test_an_error_before_the_window_is_taken_still_gets_an_answer(self):
        window = FakeWindow()
        window.find_hwnd = lambda force=False, wake=True: (_ for _ in ()).throw(PYWIN_ERROR)
        admin = AdminCommandHandler(friend_manager=self.manager(window, FakeOcr([])))
        self.assertIn("出错", admin.handle("同意好友"))
        self.assertIn("出错", admin.handle("添加好友 wxid_target"))
        self.assertFalse(self.lock.locked())

    def test_a_window_that_cannot_be_put_back_still_gets_the_focus_returned(self):
        window = BoomWindow()
        window._restore_window_state = lambda snapshot, hwnd: (_ for _ in ()).throw(PYWIN_ERROR)
        admin = AdminCommandHandler(friend_manager=self.manager(window, FakeOcr([])))
        self.assertIn("出错", admin.handle("同意好友"))
        self.assertEqual(window.focus_returned, [777])
        self.assertFalse(self.lock.locked())

    def test_the_auto_accept_worker_just_logs_it(self):
        service = AutoFriendService(self.manager(BoomWindow(), FakeOcr([])), watch=False)
        self.assertEqual(service.run_once(), [])
        self.assertFalse(self.lock.locked())


# ── Auto-accept: a daily cap, and it stops when WeChat holds the account back ─────────────
#
# AUTO_ACCEPT_FRIENDS took at most 10 a check, every interval, with no daily limit, and did not know
# 「操作过于频繁」 when WeChat said it.  Now at most AUTO_ACCEPT_DAILY_MAX (50) a day (kept across
# restarts), the admin is told when it is reached (once a day), and a risk prompt (or a request that
# stays pending three checks in a row) pauses it until the admin switches it on again.

from src.wechat.friend_manager import AcceptResult, RISK_MARKERS  # noqa: E402

DAY = 86400


class CountingManager:
    """accept_friend_requests as the service sees it: ``batches`` of results, the limit it was given."""

    def __init__(self, *batches):
        self.batches = list(batches)
        self.limits = []

    def look_for_news(self):
        return "changed"

    def accept_friend_requests(self, limit=None):
        self.limits.append(limit)
        batch = self.batches.pop(0) if self.batches else AcceptResult()
        if isinstance(batch, AcceptResult):
            return batch[:limit] if limit is not None and len(batch) > limit else batch
        result = AcceptResult({"status": "accepted", "timestamp": 0.0} for _ in range(min(batch, limit or batch)))
        return result


def risky(n=0, text="操作过于频繁，请稍后再试"):
    result = AcceptResult({"status": "accepted", "timestamp": 0.0} for _ in range(n))
    result.risk = text
    return result


def stuck():
    result = AcceptResult()
    result.stuck = True
    return result


class DailyCapTests(unittest.TestCase):
    def setUp(self):
        self.tmp = Path(tempfile.mkdtemp())
        self.now = time.mktime((2026, 10, 28, 9, 0, 0, 0, 0, -1))
        self.told = []

    def service(self, manager, daily_max=5, **kw):
        return AutoFriendService(manager, watch=False, daily_max=daily_max, state_path=self.tmp / "auto_accept.json",
                                 notify=self.told.append, wall_clock=lambda: self.now, **kw)

    def test_at_most_the_daily_max_is_accepted_and_the_admin_is_told_once(self):
        manager = CountingManager(3, 3, 3)
        service = self.service(manager)
        self.assertEqual(len(service.run_once()), 3)
        self.assertEqual(len(service.run_once()), 2)                  # only what is left of the day's 5
        self.assertEqual(manager.limits, [5, 2])
        self.assertEqual(service.run_once(), [])                      # capped: the window is not touched
        self.assertEqual(manager.limits, [5, 2])
        self.assertEqual(len(self.told), 1)
        self.assertIn("上限 5", self.told[0])
        self.assertIn("明天", self.told[0])

    def test_the_count_outlives_a_restart_and_starts_again_the_next_day(self):
        self.service(CountingManager(5)).run_once()
        manager = CountingManager(5)
        restarted = self.service(manager)
        self.assertEqual(restarted.run_once(), [])                    # the same day: still capped
        self.assertEqual(manager.limits, [])
        self.now += DAY
        self.assertEqual(len(restarted.run_once()), 5)                # the next day
        self.assertEqual(len(self.told), 2)                           # told once each day

    def test_a_risk_prompt_pauses_it_until_the_admin_switches_it_on(self):
        manager = CountingManager(risky(1), 2)
        service = self.service(manager)
        self.assertEqual(len(service.run_once()), 1)
        self.assertEqual(len(self.told), 1)
        self.assertIn("操作过于频繁", self.told[0])
        self.assertIn("自动同意好友 开", self.told[0])
        self.assertEqual(service.run_once(), [])                      # paused
        self.assertEqual(self.service(CountingManager(2)).run_once(), [])   # also after a restart
        self.now += DAY
        self.assertEqual(service.run_once(), [])                      # and the next day
        service.enable()
        self.addCleanup(service.stop)
        self.assertEqual(len(service.run_once()), 2)

    def test_a_request_that_stays_pending_three_checks_in_a_row_pauses_it_too(self):
        manager = CountingManager(stuck(), stuck(), stuck(), 1)
        service = self.service(manager)
        for _ in range(3):
            service.run_once()
        self.assertEqual(len(self.told), 1)
        self.assertIn("连续 3 次", self.told[0])
        self.assertEqual(service.run_once(), [])

    def test_a_stuck_check_followed_by_an_accept_starts_counting_again(self):
        manager = CountingManager(stuck(), stuck(), 1, stuck(), stuck(), 1)
        service = self.service(manager)
        for _ in range(6):
            service.run_once()
        self.assertEqual(self.told, [])

    def test_status_says_how_far_the_day_is(self):
        service = self.service(CountingManager(2), daily_max=50)
        service.run_once()
        self.assertEqual(service.status_note(), "今天已自动同意 2/50")
        service.pause("微信提示「操作过于频繁」", tell=False)
        self.assertIn("已暂停", service.status_note())

    def test_a_state_file_that_cannot_be_read_starts_afresh(self):
        (self.tmp / "auto_accept.json").write_text("{not json", encoding="utf-8")
        self.assertEqual(len(self.service(CountingManager(1)).run_once()), 1)

    def test_a_notifier_that_fails_does_not_stop_the_service(self):
        service = AutoFriendService(CountingManager(5), watch=False, daily_max=5,
                                    notify=lambda text: 1 / 0, wall_clock=lambda: self.now)
        self.assertEqual(len(service.run_once()), 5)
        self.assertEqual(service.run_once(), [])


class RiskPromptTests(FriendTestCase):
    NEW_FRIENDS = row("新的朋友", 0.15, 0.12, 0.25, 0.16)

    def test_a_risk_prompt_after_the_click_stops_the_run(self):
        accept = row("接受", 0.70, 0.21, 0.76, 0.25)
        second = row("接受", 0.70, 0.31, 0.76, 0.35)
        ocr = FakeOcr([self.NEW_FRIENDS], [accept, second], [],
                      [accept, second, row("操作过于频繁，请稍后再试", 0.4, 0.5, 0.6, 0.55)])
        result = self.manager(FakeWindow(), ocr).accept_friend_requests()
        self.assertEqual(list(result), [])                            # not counted
        self.assertEqual(result.risk, "操作过于频繁，请稍后再试")
        self.assertEqual(len(self.clicks), 2)                         # 新的朋友 and the first 接受: no second one

    def test_a_greeting_that_was_on_the_screen_before_is_no_risk_prompt(self):
        accept = row("接受", 0.70, 0.21, 0.76, 0.25)
        greeting = row("你好，我最近操作频繁，请稍后再试试", 0.35, 0.20, 0.60, 0.25)
        ocr = FakeOcr([self.NEW_FRIENDS], [greeting, accept], [], [greeting])
        result = self.manager(FakeWindow(), ocr).accept_friend_requests()
        self.assertEqual(len(result), 1)
        self.assertEqual(result.risk, "")

    def test_the_limit_is_kept_and_a_limit_of_nothing_does_not_touch_the_window(self):
        accept = row("接受", 0.70, 0.21, 0.76, 0.25)
        second = row("接受", 0.70, 0.31, 0.76, 0.35)
        ocr = FakeOcr([self.NEW_FRIENDS], [accept, second], [], [second], [second])
        window = FakeWindow()
        result = self.manager(window, ocr).accept_friend_requests(limit=1)
        self.assertEqual(len(result), 1)
        self.assertEqual(len(self.clicks), 2)                         # 新的朋友, one 接受
        window2 = FakeWindow()
        self.assertEqual(self.manager(window2, FakeOcr([])).accept_friend_requests(limit=0), [])
        self.assertEqual(window2.activations, 0)

    def test_a_request_that_stays_pending_is_marked(self):
        accept = row("接受", 0.70, 0.21, 0.76, 0.25)
        ocr = FakeOcr([self.NEW_FRIENDS], [accept])
        result = self.manager(FakeWindow(), ocr).accept_friend_requests()
        self.assertEqual(list(result), [])
        self.assertTrue(result.stuck)

    def test_risk_texts_are_matched_without_spaces(self):
        self.assertTrue(any(m in friend_manager._clean_text("操作 过于 频繁") for m in RISK_MARKERS))
        self.assertEqual(friend_manager._risk_line([row("你的帐号存在异常", 0, 0, 1, 1)]), "你的帐号存在异常")
        self.assertEqual(friend_manager._risk_line([row("已添加", 0, 0, 1, 1)]), "")

    def test_adding_a_friend_while_wechat_holds_the_account_back_says_so(self):
        manager = self.manager(FakeWindow(), FakeOcr([row("操作过于频繁，请稍后再试", 0.1, 0.5, 0.8, 0.6)]))
        with patch.object(manager, "_open_add_friend_dialog_wechat4", return_value=999), \
             patch.object(manager, "_focus_window"), patch.object(manager, "_close_window") as close:
            res = manager._add_friend_wechat4(HWND, "wxid_target", "")
        self.assertEqual((res["ok"], res["reason"]), (False, "risk"))
        self.assertIn("操作过于频繁", res["message"])
        close.assert_called_once_with(999)


class AdminRiskAndCapTests(unittest.TestCase):
    def setUp(self):
        self.friend = MagicMock()
        self.auto = AutoFriendService(CountingManager(), watch=False, daily_max=50, wall_clock=lambda: 0.0)
        self.handler = AdminCommandHandler(friend_manager=self.friend, auto_friend_service=self.auto)

    def test_a_risk_prompt_during_a_manual_accept_is_reported_and_pauses_the_auto_accept(self):
        self.friend.accept_friend_requests.return_value = risky(1)
        reply = self.handler.handle("同意好友")
        self.assertIn("操作过于频繁", reply)
        self.assertIn("已同意 1 位", reply)
        self.assertIn("自动同意好友也已暂停", reply)
        self.assertIn("已暂停", self.auto.status_note())

    def test_a_risk_prompt_while_adding_pauses_the_auto_accept_too(self):
        self.friend.add_friend.return_value = {"ok": False, "reason": "risk", "message": "微信提示「操作过于频繁」…"}
        self.assertIn("操作过于频繁", self.handler.handle("添加好友 13800000000"))
        self.assertIn("已暂停", self.auto.status_note())

    def test_status_and_switching_on_say_where_the_day_stands(self):
        self.auto._enabled = True
        self.assertIn("自动同意好友：开（今天已自动同意 0/50）", self.handler.handle("查状态"))
        self.auto.pause("微信提示「操作过于频繁」", tell=False)
        self.addCleanup(self.auto.stop)
        reply = self.handler.handle("自动同意好友 开")
        self.assertTrue(reply.startswith("自动同意好友申请功能已开启"), reply)
        self.assertNotIn("已暂停", self.auto.status_note())          # switching on lifts the pause


class DailyMaxConfigTests(unittest.TestCase):
    def test_default_and_from_the_environment(self):
        self.assertEqual(BotConfig().auto_accept_daily_max, 50)
        env = {"ANTHROPIC_API_KEY": "sk-ant-test-key", "AUTO_ACCEPT_DAILY_MAX": "30"}
        with patch.dict(os.environ, env, clear=True):
            self.assertEqual(load_config().auto_accept_daily_max, 30)

    def test_out_of_range(self):
        _validate_config({"auto_accept_daily_max": 1})
        _validate_config({"auto_accept_daily_max": 300})
        for value in (0, -5, 301):
            with self.assertRaises(RuntimeError):
                _validate_config({"auto_accept_daily_max": value})

    def test_the_bot_passes_the_cap_the_state_file_and_the_admins_chat(self):
        config = BotConfig(auto_accept_friends="off", auto_accept_daily_max=20, admin_wxid="wxid_admin",
                           db_path=str(Path(tempfile.mkdtemp()) / "messages.db"))
        sent = []
        backend = SimpleNamespace(window_controller=FakeWindow(), window_lock=threading.Lock(),
                                  send_text=lambda chat, text: sent.append((chat, text)) or True)
        bot = Bot(config)
        with patch("src.wechat.ocr.win_ocr.WindowsOcrEngine"):
            bot._start_friend_management(config, backend, MagicMock())
        service = bot._auto_friend
        self.assertEqual(service._daily_max, 20)
        self.assertEqual(service._state_path, Path(config.db_path).parent / "auto_accept_state.json")
        service._notify("今天到上限了")
        self.assertEqual(sent, [("wxid_admin", "今天到上限了")])


class AddFriendCheckedTests(unittest.TestCase):
    """add_friend_checked (加百应达人微信 adds this way, src/prm/friend_adds.py): the admin's 添加好友 without its words;
    the command itself answers word for word as before (AdminFriendCommandTests, AdminRiskAndCapTests)."""

    def test_without_a_friend_manager_it_says_so_and_adds_nothing(self):
        handler = AdminCommandHandler()
        res = handler.add_friend_checked("13800000000", "你好")
        self.assertEqual((res["ok"], res["reason"]), (False, "no_manager"))
        self.assertFalse(handler.can_add_friends)

    def test_an_exception_is_an_error_and_is_logged(self):
        friend = MagicMock()
        friend.add_friend.side_effect = RuntimeError("the window handle went away")
        with self.assertLogs("src.admin", level="ERROR"):
            res = AdminCommandHandler(friend_manager=friend).add_friend_checked("13800000000")
        self.assertEqual(res["reason"], "error")
        self.assertEqual(res["message"], "添加好友时出错，已中止（详见日志）：请在微信里看一下申请发出去没有")

    def test_a_risk_prompt_pauses_the_auto_accept_and_says_so(self):
        friend = MagicMock()
        answer = {"ok": False, "reason": "risk", "message": "微信提示「操作过于频繁」…"}
        friend.add_friend.return_value = answer
        auto = AutoFriendService(CountingManager(), watch=False, daily_max=50, wall_clock=lambda: 0.0)
        handler = AdminCommandHandler(friend_manager=friend, auto_friend_service=auto)
        res = handler.add_friend_checked("13800000000", "你好")
        friend.add_friend.assert_called_once_with("13800000000", "你好")
        self.assertIn("自动同意好友也已暂停", res["paused"])
        self.assertEqual(auto.paused_why(), "添加好友时微信提示操作太频繁")
        self.assertNotIn("paused", answer)                          # the manager's own answer is left alone
        self.assertTrue(handler.can_add_friends)

    def test_an_answer_that_went_through_is_passed_on_as_it_is(self):
        friend = MagicMock()
        friend.add_friend.return_value = {"ok": True, "target": "abcdefyz", "message": "已成功向「abcdefyz」发送好友申请"}
        res = AdminCommandHandler(friend_manager=friend).add_friend_checked("abcdefyz", "")
        self.assertEqual(res, {"ok": True, "target": "abcdefyz", "message": "已成功向「abcdefyz」发送好友申请"})

    def test_a_remark_is_passed_on_only_when_there_is_one_and_never_by_the_admins_command(self):
        friend = MagicMock()
        friend.add_friend.return_value = {"ok": True, "target": "abcdefyz", "message": "已成功", "remark_set": True}
        handler = AdminCommandHandler(friend_manager=friend)
        res = handler.add_friend_checked("abcdefyz", "你好", remark="抖音-小鹿")
        friend.add_friend.assert_called_once_with("abcdefyz", "你好", remark="抖音-小鹿")
        self.assertIs(res["remark_set"], True)
        for call in (lambda: handler.add_friend_checked("abcdefyz", "你好", remark=""),
                     lambda: handler.handle("添加好友 abcdefyz 你好"), lambda: handler.handle("加好友：abcdefyz 你好")):
            friend.reset_mock()
            call()
            friend.add_friend.assert_called_once_with("abcdefyz", "你好")       # exactly the call it always was

    def test_create_group_checked_has_the_same_breaker(self):
        """三方群 (src/prm/three_party.py) makes its group this way: no manager, an exception, a risk prompt."""
        self.assertEqual(AdminCommandHandler().create_group_checked(["老板测试"])["reason"], "no_manager")
        friend = MagicMock()
        friend.create_group.side_effect = RuntimeError("the window handle went away")
        with self.assertLogs("src.admin", level="ERROR"):
            res = AdminCommandHandler(friend_manager=friend).create_group_checked(["老板测试"])
        self.assertEqual((res["reason"], res["message"]), ("error", "拉群时出错，已中止（详见日志）：请在微信里看一下群建了没有"))
        friend = MagicMock()
        friend.create_group.return_value = {"ok": False, "reason": "risk", "message": "微信提示「操作过于频繁」…"}
        auto = AutoFriendService(CountingManager(), watch=False, daily_max=50, wall_clock=lambda: 0.0)
        res = AdminCommandHandler(friend_manager=friend, auto_friend_service=auto).create_group_checked(
            ["小美测试", "老板测试"], dry_run=True)
        friend.create_group.assert_called_once_with(["小美测试", "老板测试"], dry_run=True)
        self.assertIn("自动同意好友也已暂停", res["paused"])
        self.assertEqual(auto.paused_why(), "拉群时微信提示操作太频繁")
        friend = MagicMock()
        friend.create_group.return_value = {"ok": True, "picked": ["小美测试"], "message": "群建好了"}
        self.assertEqual(AdminCommandHandler(friend_manager=friend).create_group_checked(["小美测试"]),
                         {"ok": True, "picked": ["小美测试"], "message": "群建好了"})

    def test_paused_why_only_reads(self):
        auto = AutoFriendService(CountingManager(), watch=False, wall_clock=lambda: 0.0)
        self.assertEqual(auto.paused_why(), "")
        auto.pause("微信提示「操作过于频繁」", tell=False)
        for _ in range(2):                                           # reading it changes nothing
            self.assertEqual(auto.paused_why(), "微信提示「操作过于频繁」")
        self.assertIn("已暂停", auto.status_note())


class BotFriendAddsWiringTests(unittest.TestCase):
    """Bot.run gives 加百应达人微信 the admin handler, the auto-accept service and the admin's notifier."""

    def test_the_friend_adds_get_the_handler_and_the_auto_accept(self):
        config = BotConfig(admin_wxid="wxid_admin")
        bot = Bot(config)
        bot._auto_friend = object()
        prm = SimpleNamespace(friend_adds=MagicMock(), three_party=MagicMock())
        admin = AdminCommandHandler()
        backend = SimpleNamespace(send_text=lambda chat, text: True)
        bot._wire_friend_adds(config, backend, admin, prm)
        handler, auto, notify = prm.friend_adds.attach.call_args.args
        self.assertIs(handler, admin)
        self.assertIs(auto, bot._auto_friend)
        self.assertTrue(callable(notify))
        self.assertIs(admin._friend_adds, prm.friend_adds)
        # 三方群 (src/prm/three_party.py): the same handler and auto-accept, and the backend
        prm.three_party.attach.assert_called_once_with(admin, bot._auto_friend, backend)

    def test_the_friend_add_answers_are_handed_over_only_while_a_switch_counts(self):
        """加微信在微信里 (2026-11-16): 「是她 N」 / 「不是她 N」 reach the admin handler only while FriendAddWechat is on."""
        config = BotConfig(admin_wxid="wxid_admin")
        for on in (True, False):
            answers = SimpleNamespace(on=on, help_line="\n  是她", admin_command=MagicMock(return_value=None))
            prm = SimpleNamespace(friend_adds=MagicMock(), three_party=MagicMock(), friend_add_wechat=answers)
            admin = AdminCommandHandler()
            Bot(config)._wire_friend_adds(config, SimpleNamespace(send_text=lambda chat, text: True), admin, prm)
            self.assertIs(admin._friend_add_answers, answers if on else None)

    def test_without_the_prm_nothing_is_wired(self):
        admin = AdminCommandHandler()
        Bot(BotConfig())._wire_friend_adds(BotConfig(), SimpleNamespace(), admin, None)
        self.assertIsNone(admin._friend_adds)
        self.assertIn("没打开", admin.handle("待加达人"))



MENU, PICKER, OTHER = 607, 608, 609


class CreateGroupTests(DialogTestCase):
    """三方群 (2026-10-30): WeChat 4.0's (+) → 「发起群聊」 → the picker, a window of its own.  Each member is found by the
    one row of the list reading exactly that name and read back among the picked ones; 「完成」 only once everybody, and
    nobody else, is picked.  Nothing is clicked that OCR did not read, nothing typed unless the picker is in front.
    Every name is made up."""

    PICKER_RECT = (300, 100, 1100, 800)                               # 800 x 700
    MENU_ROWS = [row("发起群聊", 0.2, 0.08, 0.8, 0.25), row("添加朋友", 0.2, 0.42, 0.8, 0.58),
                 row("新建笔记", 0.2, 0.76, 0.8, 0.92)]
    BOX = row("搜索", 0.05, 0.05, 0.12, 0.08)
    DONE = row("完成", 0.62, 0.92, 0.70, 0.96)
    CANCEL = row("取消", 0.80, 0.92, 0.88, 0.96)
    EMPTY = [BOX, row("请勾选需要添加的联系人", 0.55, 0.05, 0.90, 0.08), DONE, CANCEL]

    def at(self, r, rect=PICKER_RECT):
        left, top, right, bottom = rect
        return left + int((r["x0"] + r["x1"]) / 2 * (right - left)), top + int((r["y0"] + r["y1"]) / 2 * (bottom - top))

    @staticmethod
    def listed(name, y=0.20):
        return row(name, 0.10, y, 0.30, y + 0.03)

    @staticmethod
    def picked(name, y=0.15):
        return row(name, 0.58, y, 0.75, y + 0.03)

    def searched(self, name, *hits, picked=()):
        """The picker after the name was typed: the box holds it, ``hits`` in the list, ``picked`` on the right."""
        return [row(name, 0.05, 0.05, 0.20, 0.08), *hits, *picked, self.DONE, self.CANCEL]

    def flow(self, a="老板测试", b="小美测试", *, after_a=None, after_b=None, final=None, hits_a=None, hits_b=None):
        """The OCR screens of a run picking ``a`` then ``b``."""
        pa, pb = self.picked(a), self.picked(b, y=0.20)
        return [self.MENU_ROWS, self.EMPTY,
                self.searched(a, *(hits_a if hits_a is not None else [self.listed(a)])),
                after_a if after_a is not None else [self.BOX, pa, self.DONE, self.CANCEL],
                self.searched(b, *(hits_b if hits_b is not None else [self.listed(b)]), picked=[pa]),
                after_b if after_b is not None else [self.BOX, pa, pb, self.DONE, self.CANCEL],
                final if final is not None else [self.BOX, row("已选择2个联系人", 0.55, 0.05, 0.85, 0.08), pa, pb,
                                                 self.DONE, self.CANCEL]]

    MENU_RECT = (10, 60, 210, 300)                                     # 200 x 240
    MENU_AGAIN_RECT = (30, 80, 230, 320)                               # the menu opened a second time: elsewhere

    def create(self, screens, members=("老板测试", "小美测试"), *, dry_run=False, done_closes=True, item_opens=None,
               opens_on=1, sleep=None, read_closes_menu=False, menu_comes_back=True, inked=None):
        """One create_group run.  ``opens_on``: the click that opens the picker (1: the first one on the menu item; 2:
        the second, the first one did nothing and the menu stayed).  ``sleep``: the manager's sleeper (a fake clock).
        ``read_closes_menu``: the (+) menu is gone once it has been read (the real PC, 2026-11-14); the next click on
        the (+) shows it again at MENU_AGAIN_RECT (``menu_comes_back``) or nothing does."""
        closes = (lambda n: self.desktop.windows.pop(MENU, None) if n == 1 else None) if read_closes_menu else None
        self.ocr = FakeOcr(*screens, after_capture=closes)
        self.ocr.last_image = getattr(self, "ocr_picture", None)          # (the engine's picture of its last capture)
        self.ocr.inked = dict(inked or {})                                 # (capture number → its second read)
        manager = self.make(self.ocr)
        if sleep is not None:
            manager._sleep = sleep
        self.closed = []
        manager._close_window = lambda h: self.closed.append(h) or self.desktop.windows.pop(h, None)
        manager._is_window_visible = lambda h: h in self.desktop.windows

        def open_picker():
            self.desktop.windows.pop(MENU, None)                            # the menu closes on its item
            (item_opens or (lambda: self.desktop.add(PICKER, title="发起群聊", rect=self.PICKER_RECT)))()

        def done():
            if done_closes:
                self.desktop.windows.pop(PICKER, None)                     # WeChat makes the group, the picker goes
        again = []
        if read_closes_menu:                                               # the (+) once more (_plus_menu: twice at most)
            again = ([lambda: self.desktop.add(MENU, cls=FakeDesktop.MENU_CLASS, rect=self.MENU_AGAIN_RECT)]
                     if menu_comes_back else [lambda: None, lambda: None])
        self.desktop.on_click = ([lambda: self.desktop.add(MENU, cls=FakeDesktop.MENU_CLASS, rect=self.MENU_RECT)]
                                 + again + [lambda: None] * (opens_on - 1) + [open_picker] + [lambda: None] * 4 + [done])
        self.desktop.clicks = 0
        return self.run_win32(lambda: manager.create_group(list(members), dry_run=dry_run))

    def clicks_on(self):
        return [(e[2], e[3]) for e in self.events if e[0] == "click"]

    def test_both_are_found_picked_read_back_and_done_is_clicked_once(self):
        result = self.create(self.flow())
        self.assertEqual(result["ok"], True, result)
        self.assertEqual(result["picked"], ["老板测试", "小美测试"])
        menu_item = (10 + int(0.5 * 200), 60 + int((0.08 + 0.25) / 2 * 240))
        self.assertEqual(self.clicks_on(), [(280, 56), menu_item, self.at(self.BOX), self.at(self.listed("老板测试")),
                                            self.at(self.BOX), self.at(self.listed("小美测试")), self.at(self.DONE)])
        self.assertEqual(self.window.pasted, ["老板测试", "小美测试"])
        typed = [e for e in self.events if e[0] in ("key", "combo") and e[1:3] != (CTRL, 0x31)]
        self.assertEqual(typed, [("combo", CTRL, KEY_A, "front", PICKER), ("key", VK_BACK, "front", PICKER),
                                 ("combo", CTRL, KEY_V, "front", PICKER)] * 2)
        self.assertEqual(self.closed, [])                                  # WeChat closed it after 完成
        self.assertNotIn(PICKER, self.desktop.windows)

    def test_a_try_stops_before_done_and_closes_the_picker(self):
        result = self.create(self.flow(), dry_run=True)
        self.assertEqual((result["ok"], result["dry_run"]), (True, True))
        self.assertIn("没有建群", result["message"])
        self.assertNotIn(self.at(self.DONE), self.clicks_on())
        self.assertEqual(self.closed, [PICKER])

    def test_a_name_that_is_only_part_of_a_row_is_never_clicked(self):
        result = self.create(self.flow(hits_a=[self.listed("老板测试2"), self.listed("大老板测试", y=0.26)]))
        self.assertEqual(result["reason"], "not_found")
        self.assertEqual(self.clicks_on()[2:], [self.at(self.BOX)])        # the box, nothing in the list
        self.assertEqual(self.closed, [PICKER])

    def test_a_list_still_filtering_is_looked_at_once_more(self):
        screens = self.flow()
        screens.insert(2, self.searched("老板测试"))                      # typed, the list not filtered yet
        result = self.create(screens)
        self.assertEqual(result["ok"], True, result)
        self.assertEqual(self.clicks_on()[3], self.at(self.listed("老板测试")))

    def test_two_rows_of_the_same_name_pick_nobody(self):
        """Spaces, case and emoji OCR cannot read do not tell two contacts apart: nobody is picked."""
        result = self.create(self.flow(hits_a=[self.listed("老板 测试"), self.listed("老板测试🌸", y=0.26)]))
        self.assertEqual(result["reason"], "namesake")
        self.assertIn("2 个同名的", result["message"])
        self.assertEqual(self.clicks_on()[2:], [self.at(self.BOX)])
        self.assertEqual(self.closed, [PICKER])

    def test_the_typed_name_in_the_search_box_is_not_a_row_of_the_list(self):
        result = self.create(self.flow(hits_a=[]))
        self.assertEqual(result["reason"], "not_found")
        self.assertEqual(self.clicks_on()[2:], [self.at(self.BOX)])

    def test_a_click_that_does_not_show_the_member_among_the_picked_stops(self):
        screens = self.flow(after_a=[self.BOX, self.listed("老板测试"), self.DONE, self.CANCEL])
        screens.insert(3, screens[3])                                      # looked at once more: still not among them
        result = self.create(screens)
        self.assertEqual(result["reason"], "not_picked")
        self.assertNotIn(self.at(self.DONE), self.clicks_on())
        self.assertEqual(self.closed, [PICKER])

    def test_somebody_else_among_the_picked_stops_before_done(self):
        final = [self.BOX, self.picked("老板测试"), self.picked("小美测试", y=0.20), self.picked("别人", y=0.25),
                 self.DONE, self.CANCEL]
        result = self.create(self.flow(final=final))
        self.assertEqual(result["reason"], "extra")
        self.assertNotIn(self.at(self.DONE), self.clicks_on())
        self.assertEqual(self.closed, [PICKER])

    def test_a_member_missing_from_the_read_back_stops_before_done(self):
        result = self.create(self.flow(final=[self.BOX, self.picked("老板测试"), self.DONE, self.CANCEL]))
        self.assertEqual(result["reason"], "not_picked")
        self.assertIn("小美测试", result["message"])
        self.assertNotIn(self.at(self.DONE), self.clicks_on())

    def test_a_window_without_a_search_box_or_without_done_and_cancel_is_not_the_picker(self):
        for first in ([self.BOX], [self.BOX, row("联系人", 0.05, 0.24, 0.19, 0.27)], [self.DONE, self.CANCEL]):
            with self.subTest(first=first):
                self.setUp()
                screens = self.flow()
                screens[1] = first
                result = self.create(screens)
                self.assertEqual(result["reason"], "no_picker")
                self.assertEqual(len(self.clicks_on()), 2)                 # the (+) and the menu item only
                self.assertEqual(self.window.pasted, [])
                self.assertEqual(self.closed, [PICKER])

    # The picker as the real PC read it when it had just opened (WeChat 4.1, 2026-11-14): the magnifier a 「0」 before
    # 「搜索」, the list's heading, the title on the right, 「取消」; 「完成」 greyed out and not read.
    REAL_OPEN = [row("0搜索", 0.05, 0.085, 0.15, 0.115), row("联系人", 0.05, 0.235, 0.19, 0.265),
                 row("发起群聊", 0.46, 0.085, 0.60, 0.115), row("取消", 0.76, 0.885, 0.84, 0.915)]

    @staticmethod
    def shape(text, r):
        """A row as ``_picker_shapes`` writes it: L / R, the text given, where its centre is."""
        x, y = (r["x0"] + r["x1"]) / 2, (r["y0"] + r["y1"]) / 2
        return f"{'L' if x < 0.5 else 'R'} {text}@({x:.2f},{y:.2f})"

    def test_the_picker_whose_done_is_greyed_out_when_it_opens_is_still_the_picker(self):
        """Real PC 2026-11-14: the picker was found by its title, then closed as 「不像「发起群聊」」: nobody is picked
        yet, 「完成」 is greyed out and OCR does not read it.  The search box with 「取消」 is enough to start; 「完成」
        is read (and needed) once everybody is picked."""
        for dry_run in (False, True):
            with self.subTest(dry_run=dry_run):
                self.setUp()
                screens = self.flow()
                screens[1] = self.REAL_OPEN
                result = self.create(screens, dry_run=dry_run)
                self.assertEqual(result["ok"], True, result)
                self.assertEqual(self.clicks_on()[2], self.at(self.REAL_OPEN[0]))     # the box where 「0搜索」 was read
                self.assertEqual(self.window.pasted, ["老板测试", "小美测试"])
                if dry_run:
                    self.assertEqual((result["done_read"], self.closed), (True, [PICKER]))
                    self.assertNotIn(self.at(self.DONE), self.clicks_on())
                else:
                    self.assertEqual(self.clicks_on()[-1], self.at(self.DONE))

    def real_search(self, name):
        """The picker as the real PC read it while a name was searched (WeChat 4.1, 2026-11-14): the box, under it a
        line repeating the name in quotation marks, then the one contact: its checkbox read as a letter, a mark
        before the name."""
        hit = row("“" + name, 0.11, 0.225, 0.19, 0.255)
        return [row("Q搜", 0.07, 0.085, 0.11, 0.115), row(f'"{name}"', 0.05, 0.145, 0.11, 0.175),
                row("O", 0.06, 0.225, 0.08, 0.255), hit, self.REAL_OPEN[2], self.REAL_OPEN[3]], hit

    def test_the_line_repeating_the_searched_name_in_quotes_is_not_a_second_contact(self):
        """Real PC 2026-11-14: the try stopped as a namesake: under the search box WeChat repeats what was typed in
        quotation marks, and that line read as the member's name beside the one contact of that name."""
        screens = self.flow()
        screens[1] = self.REAL_OPEN
        (screens[2], hit_a), (screens[4], hit_b) = self.real_search("老板测试"), self.real_search("小美测试")
        screens[4] = screens[4] + [self.picked("老板测试")]
        result = self.create(screens, dry_run=True)
        self.assertEqual(result["ok"], True, result)
        clicks = self.clicks_on()
        self.assertEqual((clicks[3], clicks[5]), (self.at(hit_a), self.at(hit_b)))   # the contact's row, not the line
        self.assertEqual(self.window.pasted, ["老板测试", "小美测试"])

    def test_only_a_name_between_two_quotation_marks_is_that_line(self):
        from src.wechat.friend_manager import _is_query_echo
        for text in ('"老板测试"', "“老板测试”", "「老板测试」", "' 老板 测试 '", '"老板测试🌸"'):
            self.assertTrue(_is_query_echo({"t": text}, "老板测试"), text)
        for text in ("“老板测试", "老板测试”", "老板测试", '"大老板测试"', '"老板测试2"', "(老板测试)", '""', '"'):
            self.assertFalse(_is_query_echo({"t": text}, "老板测试"), text)

    def test_two_contacts_of_the_name_are_still_namesakes_beside_that_line(self):
        screens = self.flow()
        rows, _hit = self.real_search("老板测试")
        screens[2] = rows + [row("老板测试", 0.11, 0.305, 0.19, 0.335)]
        result = self.create(screens)
        self.assertEqual(result["reason"], "namesake")
        self.assertIn("2 个同名的", result["message"])

    # The picker as the real PC read it with somebody picked (WeChat 4.1, 2026-11-14): on the right only the title,
    # the window's own count and 「取消」: neither a picked one's name nor 「完成」 is read there.
    def real_right(self, count):
        said = [row(f"已选择{count}个联系人", 0.78, 0.085, 0.98, 0.115)] if count else []
        return [self.REAL_OPEN[2], *said, self.REAL_OPEN[3]]

    def real_flow(self, a="老板测试", b="小美测试", *, after_a=1, after_b=2, final=2):
        """A run on that picker: each search shows what was picked before it, each click the count after it."""
        (search_a, hit_a), (search_b, hit_b) = self.real_search(a), self.real_search(b)
        box = row("Q" + b, 0.07, 0.085, 0.15, 0.115)
        return ([self.MENU_ROWS, self.REAL_OPEN, search_a[:4] + self.real_right(0), [box, *self.real_right(after_a)],
                 search_b[:4] + self.real_right(1), [box, *self.real_right(after_b)], [box, *self.real_right(final)]],
                hit_a, hit_b)

    def picture(self, colour=(7, 193, 96), box=None, cancel=None):
        """The picker's picture (PICKER_RECT's size) with a button of ``colour`` where 「完成」 is and a grey 「取消」."""
        from PIL import Image, ImageDraw
        image = Image.new("RGB", (800, 700), (247, 247, 247))
        draw = ImageDraw.Draw(image)
        x0, y0, x1, y1 = box or (0.62, 0.92, 0.70, 0.96)
        draw.rectangle((int(x0 * 800), int(y0 * 700) - 6, int(x1 * 800) - 1, int(y1 * 700) + 6), fill=colour)
        cx0, cy0, cx1, cy1 = cancel or (0.76, 0.885, 0.84, 0.915)
        draw.rectangle((int(cx0 * 800), int(cy0 * 700) - 6, int(cx1 * 800) - 1, int(cy1 * 700) + 6), fill=(226, 226, 226))
        return image

    def test_a_pick_is_checked_by_the_windows_own_count_when_no_name_is_read_among_the_picked(self):
        """Real PC 2026-11-14: she was clicked, the window said 「已选择1个联系人」, and the try stopped as 「已选的人里没
        读到」: the picked ones' names are not read on the right.  The count one more than before her is the check."""
        screens, hit_a, hit_b = self.real_flow()
        result = self.create(screens, dry_run=True)
        self.assertEqual(result["ok"], True, result)
        clicks = self.clicks_on()
        self.assertEqual((clicks[3], clicks[5]), (self.at(hit_a), self.at(hit_b)))
        self.assertEqual(self.window.pasted, ["老板测试", "小美测试"])
        self.assertEqual(self.closed, [PICKER])

    def test_a_count_that_does_not_move_is_looked_at_once_more_and_then_stops(self):
        screens, _hit_a, _hit_b = self.real_flow(after_b=1)               # after the second click the count is still 1
        lagging = list(screens)
        lagging.insert(6, screens[6])                                      # 2 at the second look
        self.assertEqual(self.create(lagging, dry_run=True)["ok"], True)
        self.setUp()
        stuck = list(screens)
        stuck.insert(6, screens[5])                                        # still 1 at the second look
        with self.assertLogs("src.wechat.friend_manager", level="INFO") as logs:
            result = self.create(stuck, dry_run=True)
        self.assertEqual(result["reason"], "not_picked")
        self.assertIn("已选人数没有变（还是 1 个）", result["message"])
        self.assertIn("the window's count: 1, 1 before her", "\n".join(logs.output))
        self.assertEqual((len(self.clicks_on()), self.closed), (6, [PICKER]))   # nothing after her row
        self.setUp()
        late, _a, _b = self.real_flow()
        late.insert(3, [row("Q老板测试", 0.07, 0.085, 0.15, 0.115), *self.real_right(0)])   # the count not drawn yet
        self.assertEqual(self.create(late, dry_run=True)["ok"], True)

    def test_a_count_that_jumps_or_does_not_fit_stops_before_anything_else_is_clicked(self):
        cases = (
            ("two at one click", dict(after_a=2), "extra", "点了「老板测试」以后微信显示已选择 2 个（之前是 0 个）", 4),
            ("one too many at the end", dict(final=3), "extra", "勾完以后微信显示已选择 3 个，应该是 2 个", 6),
            ("one gone at the end", dict(final=1), "not_picked", "勾完以后微信显示已选择 1 个，应该是 2 个", 6),
        )
        for name, flow, reason, said, clicks in cases:
            with self.subTest(name):
                self.setUp()
                screens, _a, _b = self.real_flow(**flow)
                result = self.create(screens)
                self.assertEqual(result["reason"], reason)
                self.assertIn(said, result["message"])
                self.assertEqual((len(self.clicks_on()), self.closed), (clicks, [PICKER]))
        self.setUp()
        screens, _a, _b = self.real_flow()
        screens[4] = screens[4][:4] + self.real_right(2)                  # two picked before the second one is clicked
        result = self.create(screens)
        self.assertEqual(result["reason"], "extra")
        self.assertIn("勾「小美测试」以前微信显示已选择 2 个，应该是 1 个", result["message"])
        self.assertEqual(len(self.clicks_on()), 5)                         # her row is never clicked

    def test_done_that_ocr_does_not_read_is_found_by_its_green_left_of_cancel(self):
        """Real PC 2026-11-14: 「完成」 was not read with nobody picked nor with somebody picked (white on WeChat's
        green); 「取消」 beside it was.  The widest green stretch left of 「取消」, at its height, is clicked once."""
        screens, _a, _b = self.real_flow()
        with self.assertLogs("src.wechat.friend_manager", level="INFO") as logs:
            self.ocr_picture = self.picture(box=(0.62, 0.885, 0.70, 0.915))
            result = self.create(screens)
        self.assertEqual(result["ok"], True, result)
        cancel = self.REAL_OPEN[3]
        done = {"x0": 0.62, "x1": 0.70, "y0": cancel["y0"], "y1": cancel["y1"]}
        self.assertEqual(self.clicks_on()[-1], self.at(done))
        self.assertEqual(self.closed, [])                                  # WeChat closed it after 完成
        self.assertIn("完成 was not read; clicked where the window is green left of 取消 (0.62-0.70", "\n".join(logs.output))

    def test_a_try_says_done_was_found_by_its_colour(self):
        screens, _a, _b = self.real_flow()
        self.ocr_picture = self.picture(box=(0.62, 0.885, 0.70, 0.915))
        with self.assertLogs("src.wechat.friend_manager", level="INFO") as logs:
            result = self.create(screens, dry_run=True)
        self.assertEqual((result["ok"], result["done_read"], result["done_by"]), (True, True, "colour"))
        self.assertNotIn("真拉的时候会停在这一步", result["message"])
        self.assertIn("完成 found by its colour", "\n".join(logs.output))
        self.assertNotIn(self.at({"x0": 0.62, "x1": 0.70, "y0": 0.885, "y1": 0.915}), self.clicks_on())   # a try: not clicked

    def test_no_green_button_left_of_cancel_is_no_done_and_the_log_says_what_is_there(self):
        """A disabled button's pale green, a thin green line, a stretch too narrow, no picture: nothing is clicked."""
        from PIL import Image, ImageDraw
        line = Image.new("RGB", (800, 700), (247, 247, 247))
        ImageDraw.Draw(line).line((500, 630, 560, 630), fill=(7, 193, 96), width=1)
        cases = (
            ("pale", self.picture(colour=(181, 236, 207), box=(0.62, 0.885, 0.70, 0.915)), "#b0e0c0"),
            ("narrow", self.picture(box=(0.66, 0.885, 0.68, 0.915)), "#00c060"),
            ("a line", line, "#00c060"),
            ("no picture", None, "no picture of the window kept"),
        )
        for name, picture, seen in cases:
            with self.subTest(name):
                self.setUp()
                screens, _a, _b = self.real_flow()
                self.ocr_picture = picture
                with self.assertLogs("src.wechat.friend_manager", level="INFO") as logs:
                    result = self.create(screens)
                self.assertEqual(result["reason"], "no_done")
                self.assertEqual((len(self.clicks_on()), self.closed), (6, [PICKER]))    # nothing after the two rows
                line_said = next(l for l in logs.output if "nor found by its colour" in l)
                self.assertIn(seen, line_said)

    def test_the_colours_along_a_line_are_told_by_place(self):
        from src.wechat.friend_manager import _colour_runs, _is_button_green
        self.assertTrue(_is_button_green((7, 193, 96)) and _is_button_green((26, 173, 25, 255)))
        for other in ((181, 236, 207), (247, 247, 247), (226, 226, 226), (0, 0, 0), (250, 81, 81), (87, 107, 149)):
            self.assertFalse(_is_button_green(other), other)
        line = [(247, 247, 247)] * 100 + [(7, 193, 96)] * 60 + [(247, 247, 247)] * 40
        self.assertEqual(_colour_runs(line, 400, 800), "0.62-0.70 #00c060")
        self.assertEqual(_colour_runs([(247, 247, 247)] * 50, 400, 800), "one colour only")
        self.assertEqual(_colour_runs([], 400, 800), "nothing")

    # The picker as the real PC read it while 「抖音-<昵称>」 was searched (WeChat 4.1, 2026-11-16): the box holds the
    # name with a Chinese character where the dash is; WeChat searched it as two words, each with a list of its own
    # under the word in quotation marks: two other 「抖音-…」 contacts and 「查看全部」 under 「抖音」, then her row under
    # her nickname, read WITHOUT 「抖音」 (the dash a 「一」), then the groups.
    DASHED = "抖音-小美测试"

    def dashed_search(self, her="一小美测试", count=1):
        hit = row(her, 0.15, 0.535, 0.29, 0.565)
        return [row("9", 0.07, 0.085, 0.09, 0.115), row("抖音一小美测试", 0.09, 0.085, 0.21, 0.115),
                row("\"抖音'", 0.05, 0.145, 0.11, 0.175), row("．其他甲ab", 0.17, 0.225, 0.27, 0.255),
                row("．其他乙", 0.17, 0.325, 0.25, 0.355), row("查看全部（12）", 0.05, 0.405, 0.17, 0.435),
                row('"小美测试"', 0.05, 0.455, 0.15, 0.485), hit, row("相关群聊", 0.05, 0.605, 0.13, 0.635),
                row("品牌×小美测试（合作群）", 0.15, 0.685, 0.39, 0.715), *self.real_right(count)], hit

    def dashed_flow(self, her="一小美测试"):
        """A run on the real picker picking 「老板测试」, then 「抖音-小美测试」: the screens, her row as it was read."""
        screens, _hit_a, _hit_b = self.real_flow(b=self.DASHED)
        screens[4], hit = self.dashed_search(her)
        return screens, hit

    def test_a_row_read_without_the_part_the_search_matched_is_read_again_with_the_green_dark(self):
        """Real PC 2026-11-16: the boss was picked, then the try stopped as 「没搜到」: her row was in the list, read
        without 「抖音」 (the part the search matched is drawn green beside the rest in black).  The same picture read
        again with the green drawn dark reads her whole name: that row is clicked, where it is."""
        screens, _ = self.dashed_flow()
        whole, hit = self.dashed_search("抖音一小美测试")
        with self.assertLogs("src.wechat.friend_manager", level="DEBUG") as logs:
            result = self.create(screens, members=("老板测试", self.DASHED), dry_run=True, inked={5: whole})
        self.assertEqual(result["ok"], True, result)
        self.assertEqual(self.clicks_on()[5], self.at(hit))                # her row, read at the second read
        self.assertEqual(self.window.pasted, ["老板测试", self.DASHED])     # her whole name was enough
        self.assertEqual(self.ocr.agains, [5])                             # the fifth capture: the look with no row of hers
        text = "\n".join(logs.output)
        self.assertIn("after the search 1 row(s) read as the member (rows: ", text)
        self.assertIn("read again with the green drawn dark: ", text)
        self.assertIn(self.shape("〈名字≈〉", hit), text)                   # her name, the dash read as 「一」
        self.assertIn(self.shape("中中中中中", hit), text)                 # ... and as it was read at first
        self.assertNotIn("小美测试", text)
        self.assertNotIn("老板测试", text)

    def test_a_dash_of_her_name_read_as_a_character_is_still_her_name(self):
        """Real PC 2026-11-16: the dash of 「抖音-<昵称>」 was read as a Chinese character in the search box."""
        screens, hit = self.dashed_flow("抖音一小美测试")
        result = self.create(screens, members=("老板测试", self.DASHED), dry_run=True)
        self.assertEqual(result["ok"], True, result)
        self.assertEqual(self.clicks_on()[5], self.at(hit))
        self.assertEqual(self.ocr.agains, [])                              # read at once: no second read
        from src.wechat.friend_manager import _name_keys, _pick_key
        self.assertEqual(_name_keys("抖音-小美测试"), {"抖音小美测试", "抖音一小美测试"})
        self.assertEqual(_name_keys("老板测试"), {"老板测试"})
        self.assertEqual(_name_keys("A-B_c"), {"abc", "a一bc", "ab一c", "a一b一c"})
        self.assertEqual(_name_keys("🌸"), frozenset())
        self.assertEqual(_pick_key("抖音ー小美 测试🌸"), "抖音一小美测试")   # the long-vowel mark is a dash too
        for other in ("一小美测试", "抖音一小美测试2", "抖音二小美测试", "快手一小美测试"):
            self.assertNotIn(_pick_key(other), _name_keys("抖音-小美测试"), other)

    def test_her_name_not_read_as_a_whole_is_searched_once_more_by_its_longest_part(self):
        """Her whole name typed shows no row that reads as it (twice, with the green drawn dark too): the longest part
        of her name is typed, one list; the row clicked there still reads as her whole name."""
        screens, _ = self.dashed_flow()
        screens.insert(5, screens[4])                                      # the second look at the same list
        alone = row("抖音-小美测试", 0.15, 0.225, 0.29, 0.255)
        screens.insert(6, [row("9小美测试", 0.07, 0.085, 0.17, 0.115), row('"小美测试"', 0.05, 0.145, 0.15, 0.175), alone,
                           *self.real_right(1)])
        with self.assertLogs("src.wechat.friend_manager", level="INFO") as logs:
            result = self.create(screens, members=("老板测试", self.DASHED), dry_run=True)
        self.assertEqual(result["ok"], True, result)
        self.assertEqual(self.window.pasted, ["老板测试", self.DASHED, "小美测试"])
        clicks = self.clicks_on()
        self.assertEqual(clicks[4:7], [self.at(self.REAL_OPEN[0]), self.at(self.REAL_OPEN[0]), self.at(alone)])
        self.assertEqual(self.ocr.agains, [5, 6])                          # both looks at her whole name's lists
        self.assertIn("0 row(s) read as the member after her whole name was typed; the longest part of it (4 of its 7 "
                      "characters) is searched once more", "\n".join(logs.output))
        self.assertNotIn("小美测试", "\n".join(logs.output))

    def test_her_row_in_both_lists_is_one_contact_and_two_of_her_name_in_one_list_are_namesakes(self):
        """Her whole name as two words can show her row under each word: the longest part alone is one list.  Two rows
        of her name in that one list are two contacts: nobody is picked."""
        from src.wechat.friend_manager import _search_token
        for name, part in (("抖音-小美测试", "小美测试"), ("抖音-小美", "小美"), ("小美 Amy🌸穿搭", "Amy"), ("ab-cd-ef", "ef"),
                           ("老板测试", ""), ("老板测试🌸", ""), ("抖音-美", "抖音"), ("a-b", "")):
            self.assertEqual(_search_token(name), part, name)
        twice = row("抖音-小美测试", 0.15, 0.225, 0.29, 0.255)
        alone = row("抖音-小美测试", 0.15, 0.225, 0.29, 0.255)
        for case, second, reason in (("one contact", [alone], None),
                                     ("namesakes", [alone, row("抖音－小美测试", 0.15, 0.325, 0.29, 0.355)], "namesake")):
            with self.subTest(case):
                self.setUp()
                screens, hit = self.dashed_flow("抖音-小美测试")
                screens[4] = screens[4][:3] + [twice] + screens[4][3:]     # under 「抖音」 too
                screens.insert(5, [row("9小美测试", 0.07, 0.085, 0.17, 0.115), row('"小美测试"', 0.05, 0.145, 0.15, 0.175),
                                   *second, *self.real_right(1)])
                result = self.create(screens, members=("老板测试", self.DASHED), dry_run=True)
                self.assertEqual(self.window.pasted, ["老板测试", self.DASHED, "小美测试"])
                if reason is None:
                    self.assertEqual(result["ok"], True, result)
                    self.assertEqual(self.clicks_on()[6], self.at(alone))
                else:
                    self.assertEqual(result["reason"], reason)
                    self.assertIn("2 个同名的", result["message"])
                    self.assertEqual(len(self.clicks_on()), 6)             # the box twice for her, no row
                    self.assertEqual(self.closed, [PICKER])

    def test_a_row_that_never_reads_as_her_whole_name_is_never_clicked(self):
        """Neither read shows her whole name, with her whole name typed or its longest part: nothing is clicked (the
        row that reads as a part of her name could be somebody else's), and the line says what both reads gave."""
        part = row("一小美测试", 0.15, 0.225, 0.29, 0.255)
        engines = (("the second read shows the same", {n: [part] for n in (5, 6, 7, 8)}, "L 中中中中中@(0.22,0.24)"),
                   ("the second read fails", {n: RuntimeError("no") for n in (5, 6, 7, 8)}, "no row"))
        for case, inked, said in engines:
            with self.subTest(case):
                self.setUp()
                screens, _ = self.dashed_flow()
                screens[4:5] = [screens[4]] * 2 + [[row("9小美测试", 0.07, 0.085, 0.17, 0.115), part, *self.real_right(1)]] * 2
                with self.assertLogs("src.wechat.friend_manager", level="INFO") as logs:
                    result = self.create(screens, members=("老板测试", self.DASHED), dry_run=True, inked=inked)
                self.assertEqual(result["reason"], "not_found")
                self.assertEqual(self.window.pasted, ["老板测试", self.DASHED, "小美测试"])
                self.assertEqual(len(self.clicks_on()), 6)                 # (+), the item, box, the boss, box, box
                self.assertEqual(self.closed, [PICKER])
                line = next(l for l in logs.output if "a member's name was not read in the list" in l)
                self.assertIn("with the green drawn dark: " + said, line)
                self.assertNotIn("小美测试", "\n".join(logs.output))

    def test_an_engine_that_cannot_read_a_picture_again_is_as_before(self):
        class OnlyCaptures:
            def __init__(self, inner):
                self.capture, self.last_image = inner.capture, None
        screens, _ = self.dashed_flow()
        manager_ocr = []
        make = self.make
        self.make = lambda ocr: manager_ocr.append(OnlyCaptures(ocr)) or make(manager_ocr[-1])
        result = self.create(screens, members=("老板测试", "小美测试2"), dry_run=True)
        self.assertEqual(result["reason"], "not_found")
        self.assertEqual(self.ocr.agains, [])

    def test_green_is_drawn_dark_and_nothing_else_changes(self):
        from PIL import Image
        from src.wechat.friend_manager import _dark_ink
        colours = [(7, 193, 96), (6, 173, 86), (131, 224, 175), (0, 0, 0), (255, 255, 255), (247, 247, 247),
                   (153, 153, 153), (250, 81, 81), (87, 107, 149), (255, 200, 0)]
        image = Image.new("RGB", (len(colours), 1))
        image.putdata(colours)
        inked = _dark_ink(image)
        out = [inked.getpixel((x, 0)) for x in range(len(colours))]
        self.assertEqual((out[0], out[1]), ((0, 0, 0), (0, 0, 0)))          # WeChat's green, a darker green: black
        self.assertLess(sum(out[2]), sum(colours[2]) * 0.6)                # a green edge pixel: darker, not black
        self.assertGreater(sum(out[2]), 0)
        self.assertEqual(out[3:], colours[3:])                             # black, white, greys, red, blue, yellow: as they were
        self.assertEqual(image.getpixel((0, 0)), (7, 193, 96))             # the picture itself is not changed

    # The picker's list as the real PC read it when it opened (2026-11-16, round 5): the contacts' names start at one
    # place; two rows start left of it, an avatar's picture read as letters in front of the name.
    OPEN_LIST = [REAL_OPEN[0], REAL_OPEN[1], row("甲乙丙丁", 0.14, 0.365, 0.21, 0.395), row("《戊己庚", 0.115, 0.455, 0.20, 0.485),
                 row("辛壬癸子丑", 0.141, 0.525, 0.23, 0.555), row("寅卯．辰巳", 0.139, 0.615, 0.22, 0.645),
                 row("9a午未申酉", 0.10, 0.695, 0.21, 0.725), REAL_OPEN[2], REAL_OPEN[3]]

    @staticmethod
    def worded(words, y, **more):
        """A row of the second read: ``words`` as (text, x0, x1), the line's text their texts joined."""
        r = row("".join(w[0] for w in words), words[0][1], y, words[-1][2], y + 0.03)
        r["words"] = [{"t": t, "x0": x0, "x1": x1} for t, x0, x1 in words]
        r.update(more)
        return r

    @classmethod
    def her_row(cls, before=(("aa", 0.10, 0.118),), name="抖音．小美测试", start=0.14):
        """Her row as the second read gave it: what OCR made of her avatar, then her name from where the names start."""
        words, x = list(before), start
        for ch in name:
            wide = 0.008 if ch in "．-" else 0.0165
            words.append((ch, x, x + wide))
            x += wide
        return cls.worded(words, 0.535)

    def avatar_flow(self, her, open_list=None):
        """Round 5: the list as it opened, the boss picked, her whole name searched: the first read garbles her row (a
        part in green beside a part in black), the second read (the green drawn dark) is ``her``."""
        screens, _ = self.dashed_flow("乱小美测试")
        screens[1] = open_list if open_list is not None else self.OPEN_LIST
        second = [r for r in screens[4] if r["t"] != "乱小美测试"] + [row("O", 0.06, 0.535, 0.08, 0.565), her]
        return screens, second

    def test_letters_read_from_her_avatar_in_front_of_her_name_are_left_out(self):
        """Real PC 2026-11-16 (round 5): with the green drawn dark her row read as her whole name, with two letters in
        front of it: her avatar's picture (the same row read 「9a<name>」 in the list as it opened).  The second read
        says where each word is; the names of the list start where most of its rows start, and what was read left of
        that is not part of a name.  What is left reads as her whole name: that row is clicked."""
        her = self.her_row()
        screens, second = self.avatar_flow(her)
        with self.assertLogs("src.wechat.friend_manager", level="DEBUG") as logs:
            result = self.create(screens, members=("老板测试", self.DASHED), dry_run=True, inked={5: second})
        self.assertEqual(result["ok"], True, result)
        self.assertEqual(self.clicks_on()[5], self.at(her))
        self.assertEqual(self.window.pasted, ["老板测试", self.DASHED])     # her whole name was enough
        text = "\n".join(logs.output)
        self.assertIn("the list's rows start at 0.050, 0.050, 0.100, 0.115, 0.139, 0.140, 0.141: the names at 0.140)", text)
        self.assertIn(self.shape("aa|〈名字≈〉", her), text)
        self.assertNotIn("小美测试", text)

    def test_only_what_is_left_of_the_names_column_is_left_out_and_the_rest_must_be_her_whole_name(self):
        from src.wechat.friend_manager import _name_of_row
        cases = (
            ("a contact whose name begins with those letters", self.her_row(before=(), name="aa抖音．小美测试")),
            ("another name that ends with hers behind an avatar's letter", self.her_row(name="大抖音．小美测试")),
            ("a part of her name only", self.her_row(name="．小美测试", start=0.173)),
            ("a letter of another name left of the column, no gap after it",
             self.her_row(before=(("大", 0.123, 0.139),))),
            ("no word's place (the plain script read it)", row("aa抖音．小美测试", 0.10, 0.535, 0.26, 0.565)),
        )
        for case, her in cases:
            with self.subTest(case):
                self.setUp()
                screens, second = self.avatar_flow(her)
                screens[4:5] = [screens[4]] * 2 + [[row("9小美测试", 0.07, 0.085, 0.17, 0.115), *self.real_right(1)]] * 2
                result = self.create(screens, members=("老板测试", self.DASHED), dry_run=True, inked={5: second, 6: second})
                self.assertEqual(result["reason"], "not_found")
                self.assertEqual(len(self.clicks_on()), 6)                 # (+), the item, box, the boss, box, box
                self.assertEqual(self.closed, [PICKER])
        self.setUp()                                                       # a list too short to say where names start,
        short = [r for r in self.OPEN_LIST if r["t"] not in ("辛壬癸子丑", "寅卯．辰巳")]
        screens, second = self.avatar_flow(self.her_row(), open_list=short)   # and the search's list is too
        screens[4:5] = [screens[4]] * 2 + [[row("9小美测试", 0.07, 0.085, 0.17, 0.115), *self.real_right(1)]] * 2
        with self.assertLogs("src.wechat.friend_manager", level="DEBUG") as logs:
            result = self.create(screens, members=("老板测试", self.DASHED), dry_run=True, inked={5: second, 6: second})
        self.assertEqual(result["reason"], "not_found")
        self.assertIn("the names at an unknown place)", "\n".join(logs.output))
        self.assertIn("where the names start is not known", "\n".join(logs.output))
        her = self.her_row()
        self.assertEqual(_name_of_row(her, 0.14), "抖音．小美测试")
        self.assertEqual(_name_of_row(her, None), "aa抖音．小美测试")
        self.assertEqual(_name_of_row(self.her_row(before=()), 0.14), "抖音．小美测试")   # starts at the column: as it is
        self.assertEqual(_name_of_row(row("aa小美", 0.10, 0.5, 0.2, 0.53), 0.14), "aa小美")
        near = self.her_row(before=(("aa", 0.117, 0.135),))                 # 0.005 before her name: not an avatar's gap
        self.assertEqual(_name_of_row(near, 0.14), "aa抖音．小美测试")
        self.assertEqual(_name_of_row(self.her_row(before=(("aa", 0.112, 0.130),)), 0.14), "抖音．小美测试")   # 0.010 (the
        #                                                                     real PC's, 2026-11-16): an avatar's gap

    def test_a_list_too_short_as_it_opened_leaves_the_column_to_the_rows_of_the_search(self):
        """The list as it opened shows too few rows to say where names start; the second read of the search does (her
        row and three more start there): her avatar's letters are left out all the same, and the try's log says where
        each row that starts left of the column has its gap (numbers only)."""
        her = self.her_row()
        screens, second = self.avatar_flow(her, open_list=self.REAL_OPEN)
        more = [self.worded([(ch, 0.14 + 0.0165 * i, 0.1565 + 0.0165 * i) for i, ch in enumerate(name)], y)
                for name, y in (("甲乙丙", 0.225), ("丁戊己庚", 0.325), ("辛壬癸", 0.685))]
        with self.assertLogs("src.wechat.friend_manager", level="DEBUG") as logs:
            result = self.create(screens, members=("老板测试", self.DASHED), dry_run=True, inked={5: second + more})
        self.assertEqual(result["ok"], True, result)
        self.assertEqual(self.clicks_on()[5], self.at(her))
        text = "\n".join(logs.output)
        self.assertIn("the names at an unknown place)", text)             # as it opened
        self.assertIn("names start at 0.140; rows that start left of it: x=0.100 y=0.55 1 word(s) left, gap 0.022", text)
        self.assertNotIn("小美测试", text)

    def test_the_names_start_where_most_rows_of_the_list_start(self):
        from src.wechat.friend_manager import _name_column

        def rows(*starts, right=False, top=0.3, text="甲乙丙"):
            return [row(text, x + (0.5 if right else 0), top + 0.05 * i, x + 0.08 + (0.5 if right else 0), top + 0.05 * i + 0.03)
                    for i, x in enumerate(starts)]
        self.assertAlmostEqual(_name_column(self.OPEN_LIST, 0.115), 0.14, places=3)
        self.assertAlmostEqual(_name_column(rows(0.10, 0.14, 0.141, 0.139, 0.142, 0.118)), 0.1405, places=4)
        self.assertAlmostEqual(_name_column(rows(0.10, 0.101, 0.102, 0.14, 0.141, 0.142)), 0.141, places=4)   # as many: the right one
        self.assertAlmostEqual(_name_column(rows(0.10, 0.101, 0.102, 0.103, 0.14, 0.141, 0.142)), 0.1015, places=4)
        self.assertIsNone(_name_column(rows(0.14, 0.141, 0.10)))                      # two rows are not enough
        self.assertIsNone(_name_column(rows(0.14, 0.15, 0.16, 0.17)))                 # no three within the gap
        self.assertIsNone(_name_column(rows(0.14, 0.141, 0.142, right=True)))         # the picked ones do not count
        self.assertIsNone(_name_column(rows(0.14, 0.141, 0.142), top=0.9))            # nor what is above the list
        self.assertIsNone(_name_column(rows(0.14, 0.141, 0.142, text="O")))           # nor a checkbox read as a letter
        self.assertIsNone(_name_column(rows(0.05, 0.051, 0.052, 0.053)))              # nor a search's headings
        self.assertAlmostEqual(_name_column(rows(0.05, 0.05, 0.05, 0.05, 0.14, 0.141, 0.142)), 0.141, places=4)
        self.assertIsNone(_name_column([]))

    def test_a_try_run_at_debug_level_shows_the_rows_of_every_step_without_a_name(self):
        """tools/friend_admin.py --group-try sets the level: one run on the real PC shows how every step reads."""
        with self.assertLogs("src.wechat.friend_manager", level="DEBUG") as logs:
            result = self.create(self.flow(), dry_run=True)
        self.assertEqual(result["ok"], True, result)
        text = "\n".join(logs.output)
        for said in ("as it opened (rows: ", "after the search 1 row(s) read as the member (rows: ",
                     "after the click on the member's row (rows: ", "the read-back once everybody is picked (rows: "):
            self.assertIn(said, text)
        self.assertEqual(text.count("after the search 1 row(s)"), 2)
        self.assertNotIn("老板测试", text)
        self.assertNotIn("小美测试", text)

    def test_a_try_says_when_done_is_not_read_once_everybody_is_picked(self):
        """「先试一下」 never clicks 「完成」, but a real run needs it: a try that does not read it says so."""
        pa, pb = self.picked("老板测试"), self.picked("小美测试", y=0.20)
        with self.assertLogs("src.wechat.friend_manager", level="INFO") as logs:
            result = self.create(self.flow(final=[self.BOX, pa, pb, self.CANCEL]), dry_run=True)
        self.assertEqual((result["ok"], result["dry_run"], result["done_read"]), (True, True, False))
        self.assertIn("勾好以后没认出「完成」按钮，真拉的时候会停在这一步", result["message"])
        text = "\n".join(logs.output)
        self.assertIn("完成 NOT found: a real run would stop here; along 取消's line: no picture of the window kept", text)
        self.assertEqual(result["done_by"], "")
        self.assertIn(self.shape("〈名字〉", pa) + "; " + self.shape("〈名字〉", pb), text)
        self.assertNotIn("老板测试", text)
        self.assertNotIn("小美测试", text)
        self.assertEqual(self.closed, [PICKER])

    def test_a_real_run_still_needs_done_once_everybody_is_picked(self):
        pa, pb = self.picked("老板测试"), self.picked("小美测试", y=0.20)
        screens = self.flow(final=[self.BOX, pa, pb, self.CANCEL])
        screens[1] = self.REAL_OPEN
        with self.assertLogs("src.wechat.friend_manager", level="INFO") as logs:
            result = self.create(screens)
        self.assertEqual(result["reason"], "no_done")
        self.assertNotIn(self.at(self.DONE), self.clicks_on())
        self.assertEqual(self.closed, [PICKER])
        self.assertIn("完成 was not read after picking", "\n".join(logs.output))
        self.assertNotIn("老板测试", "\n".join(logs.output))

    def test_a_step_that_stops_logs_the_rows_it_read_without_a_name(self):
        """What OCR read around a member's name shows in the log (a checkbox read as a digit, a mark after it), the
        name and every other contact's do not."""
        ticked, big = row("0老板测试", 0.06, 0.20, 0.30, 0.23), self.listed("大老板测试", y=0.26)
        same, marked = self.listed("老板 测试", y=0.26), row("老板测试x", 0.58, 0.15, 0.78, 0.18)
        other = self.picked("Amy2号", y=0.25)
        cases = (
            ("not found", dict(hits_a=[ticked, big]), "not_found", "a member's name was not read in the list",
             (self.shape("9〈名字〉", ticked), self.shape("中〈名字〉", big), self.shape("完成", self.DONE))),
            ("namesake", dict(hits_a=[self.listed("老板测试"), same]), "namesake",
             "2 rows of the list read as the member's name",
             (self.shape("〈名字〉", self.listed("老板测试")) + "; " + self.shape("〈名字〉", same),)),
            ("not picked", dict(after_a=[self.BOX, self.listed("老板测试"), marked, self.DONE, self.CANCEL]),
             "not_picked", "a member was clicked but neither read among the picked ones nor counted",
             (self.shape("〈名字〉a", marked), "the window's count: none, 0 before her")),
            ("somebody else", dict(final=[self.BOX, self.picked("老板测试"), self.picked("小美测试", y=0.20), other,
                                          self.DONE, self.CANCEL]),
             "extra", "the picked ones read back are not the members", (self.shape("aaa9中", other),)),
        )
        for name, flow, reason, said, shapes in cases:
            with self.subTest(name):
                self.setUp()
                screens = self.flow(**flow)
                if name == "not found":
                    screens.insert(2, screens[2])                          # the list is looked at twice: the same both times
                if name == "not picked":
                    screens.insert(3, screens[3])                          # and so are the picked ones
                with self.assertLogs("src.wechat.friend_manager", level="INFO") as logs:
                    result = self.create(screens)
                self.assertEqual(result["reason"], reason)
                line = next(line for line in logs.output if said in line)
                for shape in shapes:
                    self.assertIn(shape, line)
                text = "\n".join(logs.output)
                for hidden in ("老板测试", "小美测试", "大老板", "Amy", "amy"):
                    self.assertNotIn(hidden, text)

    def test_the_shape_of_a_text_hides_every_character_of_a_name(self):
        from src.wechat.friend_manager import _picker_shapes, _shape
        self.assertEqual(_shape("小美 Amy_01 🌸×"), "中中aaa_99🌸×")
        self.assertEqual(_shape("中" * 40), "中" * 24)
        self.assertEqual(_picker_shapes([]), "no row")
        rows = [row("搜索", 0.05, 0.05, 0.12, 0.08), row("○ 小美 Amy", 0.10, 0.20, 0.30, 0.23),
                row("小美AMY ×", 0.58, 0.15, 0.75, 0.18), row("别人", 0.58, 0.25, 0.75, 0.28)]
        box, ticked, picked, other = rows
        self.assertEqual(_picker_shapes(rows, ["小美 Amy"]), "; ".join((
            self.shape("搜索", box), self.shape("○〈名字〉", ticked), self.shape("〈名字〉×", picked),
            self.shape("中中", other))))
        self.assertEqual(_picker_shapes(rows), "; ".join((
            self.shape("搜索", box), self.shape("○中中aaa", ticked), self.shape("中中aaa×", picked),
            self.shape("中中", other))))
        self.assertTrue(_picker_shapes(rows).startswith("L 搜索@(") and "; R 中中@(" in _picker_shapes(rows))
        many = [row("甲", 0.1, 0.01 * n, 0.2, 0.01 * n + 0.005) for n in range(33)]
        self.assertTrue(_picker_shapes(many).endswith("; and 3 more"))

    def test_the_icons_ocr_reads_before_the_items_are_dropped(self):
        """Real PC 2026-11-02 (WeChat 4.1): the (+) menu read as 「0发起群聊」「&+添加朋友」「写笔记」 (the icons as
        characters): its 「发起群聊」 is clicked; a row with more than the item's words (or more than an icon before it)
        is none."""
        screens = self.flow()
        screens[0] = [row("0发起群聊", 0.2, 0.08, 0.8, 0.25), row("&+添加朋友", 0.2, 0.42, 0.8, 0.58),
                      row("写笔记", 0.2, 0.76, 0.8, 0.92)]
        result = self.create(screens)
        self.assertEqual(result["ok"], True, result)
        self.assertEqual(self.clicks_on()[1], (10 + int(0.5 * 200), 60 + int((0.08 + 0.25) / 2 * 240)))
        for read in ("0发起群聊吧", "我的发起群聊", "abcd发起群聊"):
            with self.subTest(read=read):
                self.setUp()
                screens = self.flow()
                screens[0] = [row(read, 0.2, 0.08, 0.8, 0.25), row("&+添加朋友", 0.2, 0.42, 0.8, 0.58)]
                result = self.create(screens)
                self.assertEqual(result["reason"], "no_picker")
                self.assertEqual(self.clicks_on(), [(280, 56)])            # the (+) only: nothing in the menu

    def test_a_menu_read_without_the_item_is_not_clicked(self):
        screens = self.flow()
        screens[0] = [row("添加朋友", 0.2, 0.1, 0.8, 0.4), row("新建笔记", 0.2, 0.6, 0.8, 0.9)]
        result = self.create(screens)
        self.assertEqual(result["reason"], "no_picker")
        self.assertIn("没有建群（「+」菜单里没认出「发起群聊」这一项，什么也没点）", result["message"])
        self.assertEqual(self.clicks_on(), [(280, 56)])
        self.assertIn(("key", VK_ESCAPE, "front", HWND), self.events)      # the menu is closed

    def test_a_menu_ocr_reads_nothing_of_is_clicked_at_its_top_item_and_only_the_pickers_own_title_counts(self):
        screens = self.flow()
        screens[0] = []
        result = self.create(screens)
        self.assertEqual(result["ok"], True, result)
        self.assertEqual(self.clicks_on()[1], (10 + 100, 60 + int(0.17 * 240)))
        for title in ("微信", "添加朋友"):
            with self.subTest(title=title):
                self.setUp()
                result = self.create(screens, item_opens=lambda t=title: self.desktop.add(OTHER, title=t))
                self.assertEqual(result["reason"], "no_picker")
                self.assertEqual(len(self.clicks_on()), 2)
                self.assertEqual(self.window.pasted, [])
                self.assertEqual(self.closed, [OTHER] if title == "添加朋友" else [])
                self.assertIn("（菜单上的字没认出来，点了最上面一项，" + ("打开的却是「添加朋友」，已关掉）" if title == "添加朋友"
                                                                 else "出现了 1 个认不出的窗口，没有动它们）"),
                              result["message"])
                self.assertEqual(self.ocr.hwnds, [MENU, HWND], "the new window is not read: only its title counts")

    # ── 2026-11-12: the real PC's 4.1 never showed a window titled like the picker ──

    MENU_ITEM = (10 + int(0.5 * 200), 60 + int((0.08 + 0.25) / 2 * 240))  # 「发起群聊」 of MENU_ROWS, the menu 200 x 240

    def miss_line(self, logs):
        """The one log line of a run that found no picker."""
        lines = [line for line in logs.output if "no 「发起群聊」 window appeared" in line]
        self.assertEqual(len(lines), 1, logs.output)
        return lines[0]

    def test_the_pickers_title_read_on_the_real_pc_is_taken_by_its_title(self):
        """Real PC 2026-11-12 (WeChat 4.1): the picker is a new top-level window titled exactly 「微信发起群聊」, class
        Qt51514QWindowIcon, 794 x 610; every run ended in no_picker while that title was not among the picker's."""
        rect = (300, 100, 1094, 710)                                       # 794 x 610
        for dry_run in (False, True):
            with self.subTest(dry_run=dry_run):
                self.setUp()
                with self.assertLogs("src.wechat.friend_manager", level="INFO") as logs:
                    result = self.create(self.flow(), dry_run=dry_run, item_opens=lambda: self.desktop.add(
                        PICKER, cls=FakeDesktop.DIALOG_CLASS, title="微信发起群聊", rect=rect))
                self.assertEqual(result["ok"], True, result)
                self.assertIn("found by its title at look 1", "\n".join(logs.output))
                self.assertEqual(self.ocr.hwnds[:2], [MENU, PICKER])      # no read to recognise it: its title did
                self.assertEqual(self.clicks_on()[:4], [(280, 56), self.MENU_ITEM, self.at(self.BOX, rect),
                                                        self.at(self.listed("老板测试"), rect)])
                self.assertEqual(self.window.pasted, ["老板测试", "小美测试"])
                if dry_run:
                    self.assertEqual(self.closed, [PICKER])               # 「先试一下」: closed, 完成 never clicked
                    self.assertNotIn(self.at(self.DONE, rect), self.clicks_on())
                else:
                    self.assertEqual(self.clicks_on()[-1], self.at(self.DONE, rect))
                    self.assertEqual(self.closed, [])

    def test_a_picker_of_another_title_and_class_is_recognised_by_what_it_shows(self):
        """A new window of WeChat's showing a 搜索 box and 完成 is the picker, whatever its title and class; it is only
        read (OCR) before it is used, and 「先试一下」 still closes it without 完成."""
        for dry_run in (False, True):
            with self.subTest(dry_run=dry_run):
                self.setUp()
                screens = self.flow()
                screens.insert(1, self.EMPTY)                                 # read once while it is waited for
                with self.assertLogs("src.wechat.friend_manager", level="INFO") as logs:
                    result = self.create(screens, dry_run=dry_run, item_opens=lambda: self.desktop.add(
                        PICKER, cls="Qt51514QWindow", title="选择群成员", rect=self.PICKER_RECT))
                self.assertEqual(result["ok"], True, result)
                self.assertEqual(self.ocr.hwnds[:3], [MENU, PICKER, PICKER])
                self.assertEqual(self.clicks_on()[:3], [(280, 56), self.MENU_ITEM, self.at(self.BOX)])
                self.assertEqual(self.window.pasted, ["老板测试", "小美测试"])
                text = "\n".join(logs.output)
                self.assertIn("(Qt51514QWindow, 800x700, title other(5 chars)) shows a 搜索 box and 完成", text)
                self.assertNotIn("选择群成员", text)
                if dry_run:
                    self.assertEqual(self.closed, [PICKER])
                    self.assertNotIn(self.at(self.DONE), self.clicks_on())
                else:
                    self.assertEqual(self.clicks_on()[-1], self.at(self.DONE))
                    self.assertEqual(self.closed, [])

    def test_with_the_menu_unread_a_window_of_another_title_counts_by_what_it_shows(self):
        """Clicked by its place (2026-11-11: 「the WeChat window is too small (164x164)」 for the menu's OCR), a new
        window of another title showing 搜索 and 完成 is the picker too; one titled plainly 「微信」 is not (the test
        above: some builds title the add-friend window so)."""
        screens = self.flow()
        screens[0] = []
        screens.insert(1, self.EMPTY)
        result = self.create(screens, item_opens=lambda: self.desktop.add(PICKER, title="选择群成员", rect=self.PICKER_RECT))
        self.assertEqual(result["ok"], True, result)
        self.assertEqual(self.clicks_on()[1], (10 + 100, 60 + int(0.17 * 240)))

    def test_a_picker_that_shows_two_seconds_after_the_click_is_still_found(self):
        clock = {"now": 0.0, "at": None}

        def sleep(seconds):
            clock["now"] += seconds
            if clock["at"] is not None and clock["now"] >= clock["at"]:
                clock["at"] = None
                self.desktop.add(PICKER, title="发起群聊", rect=self.PICKER_RECT)

        def later():
            clock["at"] = clock["now"] + 2.0
        result = self.create(self.flow(), item_opens=later, sleep=sleep)
        self.assertEqual(result["ok"], True, result)
        self.assertEqual(self.clicks_on()[:3], [(280, 56), self.MENU_ITEM, self.at(self.BOX)])   # the menu closed: no
                                                                                                 # second click

    def test_the_picker_is_not_waited_for_much_longer_than_three_seconds(self):
        clock = {"now": 0.0, "clicked": None}

        def sleep(seconds):
            clock["now"] += seconds

        def opened():
            clock["clicked"] = clock["now"]
        result = self.create(self.flow(), item_opens=opened, sleep=sleep)
        self.assertEqual(result["reason"], "no_picker")
        self.assertTrue(3.0 <= clock["now"] - clock["clicked"] <= 3.5, clock)

    def test_a_menu_that_closed_while_it_was_read_is_opened_again_and_its_item_clicked_at_once(self):
        """Real PC 2026-11-14 (the packaged bot): 「发起群聊」 was read in the (+) menu, the click on it opened nothing
        and the menu was gone (the likely cause: the PowerShell child that reads it opened a window of its own, WeChat
        lost the focus, the popup closed and the click fell where it had been).  The menu is opened once more and the item
        clicked at the place it was read at, in the menu as it stands now, with nothing read in between."""
        for dry_run in (False, True):
            with self.subTest(dry_run=dry_run):
                self.setUp()
                with self.assertLogs("src.wechat.friend_manager", level="INFO") as logs:
                    result = self.create(self.flow(), dry_run=dry_run, read_closes_menu=True)
                self.assertEqual(result["ok"], True, result)
                left, top, right, bottom = self.MENU_AGAIN_RECT
                item = (left + int(0.5 * (right - left)), top + int((0.08 + 0.25) / 2 * (bottom - top)))
                self.assertNotEqual(item, self.MENU_ITEM)
                self.assertEqual(self.clicks_on()[:4], [(280, 56), (280, 56), item, self.at(self.BOX)])
                self.assertEqual(self.ocr.hwnds[:2], [MENU, PICKER])      # the menu is read once: not again
                self.assertEqual(self.window.pasted, ["老板测试", "小美测试"])
                text = "\n".join(logs.output)
                self.assertIn("the (+) menu closed while it was read", text)
                self.assertNotIn("clicked once more", text)               # not the second click on an open menu
                self.assertEqual(self.closed, [PICKER] if dry_run else [])

    def test_a_menu_read_without_a_word_that_closed_meanwhile_is_clicked_at_the_items_place_once_it_is_back(self):
        screens = self.flow()
        screens[0] = []
        result = self.create(screens, read_closes_menu=True)
        self.assertEqual(result["ok"], True, result)
        left, top, right, bottom = self.MENU_AGAIN_RECT
        self.assertEqual(self.clicks_on()[:3], [(280, 56), (280, 56), (left + 100, top + int(0.17 * 240))])

    def test_a_menu_that_closed_while_it_was_read_and_does_not_come_back_clicks_nothing_more(self):
        with self.assertLogs("src.wechat.friend_manager", level="INFO") as logs:
            result = self.create(self.flow(), read_closes_menu=True, menu_comes_back=False)
        self.assertEqual(result["reason"], "no_picker")
        self.assertEqual(result["message"], "没打开微信的「发起群聊」窗口，什么也没勾，没有建群"
                                            "（「+」菜单在认字的时候自己关了，再点「+」菜单没有出来，什么也没点）")
        self.assertEqual(self.clicks_on(), [(280, 56)] * 3)                # the (+) only: never where the menu was
        self.assertEqual(self.ocr.hwnds, [MENU])
        self.assertEqual(self.window.pasted, [])
        self.assertIn("the (+) menu closed while it was read", "\n".join(logs.output))

    def test_a_menu_opened_again_whose_item_opens_nothing_says_so(self):
        with self.assertLogs("src.wechat.friend_manager", level="INFO") as logs:
            result = self.create([self.MENU_ROWS, [self.BOX]], read_closes_menu=True, item_opens=lambda: None)
        self.assertEqual(result["reason"], "no_picker")
        self.assertEqual(result["message"], "没打开微信的「发起群聊」窗口，什么也没勾，没有建群"
                                            "（菜单在认字的时候关过一次、重新打开以后点了「发起群聊」以后什么窗口也没出现）")
        self.assertEqual(len(self.clicks_on()), 3)                         # (+), (+), the item: no click after that
        line = self.miss_line(logs)
        for said in ("item: read in the menu", "the menu closed while it was read: yes, opened again",
                     "second click: no", "the (+) menu (200x240) still open at the end: no"):
            self.assertIn(said, line)

    def test_a_click_that_left_the_menu_open_is_made_once_more(self):
        with self.assertLogs("src.wechat.friend_manager", level="INFO") as logs:
            result = self.create(self.flow(), opens_on=2)
        self.assertEqual(result["ok"], True, result)
        self.assertEqual(self.clicks_on()[:4], [(280, 56), self.MENU_ITEM, self.MENU_ITEM, self.at(self.BOX)])
        self.assertIn("by its title at look", "\n".join(logs.output))
        self.assertIn("(after a second click)", "\n".join(logs.output))

    def test_the_item_is_clicked_at_most_twice_and_the_message_says_the_menu_stayed_open(self):
        with self.assertLogs("src.wechat.friend_manager", level="INFO") as logs:
            result = self.create(self.flow(), opens_on=3)
        self.assertEqual(result["reason"], "no_picker")
        self.assertEqual(self.clicks_on(), [(280, 56), self.MENU_ITEM, self.MENU_ITEM])
        self.assertTrue(result["message"].endswith("什么也没勾，没有建群（点了两次「发起群聊」，菜单没有关）"), result["message"])
        self.assertEqual(self.window.pasted, [])
        line = self.miss_line(logs)
        for said in ("item: read in the menu", "the menu closed while it was read: no", "second click: yes",
                     "the (+) menu (200x240) still open at the end: yes", "new WeChat windows: none"):
            self.assertIn(said, line)

    def test_a_new_window_that_does_not_show_the_picker_is_neither_used_nor_closed(self):
        tip = 610
        not_picker = [self.BOX, self.CANCEL]                               # a search box, but no 完成

        def opens():
            self.desktop.add(OTHER, title="测试窗口", rect=self.PICKER_RECT)
            self.desktop.add(tip, cls="Qt51514QWindowToolTipSaveBits", title="", rect=(300, 300, 420, 340))
        with self.assertLogs("src.wechat.friend_manager", level="INFO") as logs:
            result = self.create([self.MENU_ROWS, not_picker, not_picker, [self.BOX]], item_opens=opens)
        self.assertEqual(result["reason"], "no_picker")
        self.assertTrue(result["message"].endswith("没有建群（点了「发起群聊」，出现了 2 个认不出的窗口，没有动它们）"),
                        result["message"])
        self.assertEqual(self.ocr.hwnds, [MENU, OTHER, OTHER, HWND])      # read twice (the small one never), then the
        self.assertEqual(self.clicks_on(), [(280, 56), self.MENU_ITEM])    # main window; no second click: one opened
        self.assertIn(OTHER, self.desktop.windows)
        self.assertIn(tip, self.desktop.windows)
        self.assertEqual(self.closed, [])
        self.assertEqual(self.window.pasted, [])
        self.assertEqual([k for k in self.keys if k[1:3] != (CTRL, 0x31)], [])
        line = self.miss_line(logs)
        self.assertIn("Qt51514QWindowIcon 800x700 title other(4 chars) read 2x: 搜索 yes, 完成 no; "
                      "Qt51514QWindowToolTipSaveBits 120x40 title empty", line)
        self.assertNotIn("测试窗口", "\n".join(logs.output))

    def test_each_way_of_missing_the_picker_says_which_in_the_message(self):
        in_main = [row("发起群聊", 0.40, 0.02, 0.55, 0.05), self.BOX, self.DONE, self.CANCEL]
        cases = (
            ("nothing opened", [self.MENU_ROWS, [self.BOX]], lambda: None, "（点了「发起群聊」以后什么窗口也没出现）",
             "new WeChat windows: none; the main window reads 「发起群聊」 no, a 搜索 box yes, 完成/确定 no"),
            ("drawn in the main window", [self.MENU_ROWS, in_main], lambda: None,
             "（点了「发起群聊」，选人的界面像是开在微信主窗口里，机器人还不会在那里选人）",
             "the main window reads 「发起群聊」 yes, a 搜索 box yes, 完成/确定 yes"),
            ("a chat opened", [self.MENU_ROWS, [self.BOX]],
             lambda: self.desktop.add(OTHER, title="小朋友", rect=self.PICKER_RECT),
             "（点了「发起群聊」，出现了 1 个认不出的窗口，没有动它们）", "Qt51514QWindowIcon 800x700 title chat;"),
        )
        for name, screens, opens, clause, said in cases:
            with self.subTest(name):
                self.setUp()
                with self.assertLogs("src.wechat.friend_manager", level="INFO") as logs:
                    result = self.create(screens, item_opens=opens)
                self.assertEqual(result["reason"], "no_picker")
                self.assertEqual(result["message"], "没打开微信的「发起群聊」窗口，什么也没勾，没有建群" + clause)
                self.assertEqual(self.clicks_on(), [(280, 56), self.MENU_ITEM])
                self.assertEqual(self.ocr.hwnds, [MENU, HWND])             # the chat is not read: the main window once
                self.assertEqual(self.closed, [])
                line = self.miss_line(logs)
                self.assertIn("second click: no", line)
                self.assertIn("still open at the end: no", line)
                self.assertIn(said, line)
                self.assertNotIn("小朋友", "\n".join(logs.output))

    def test_with_the_item_read_a_new_dialog_titled_plainly_weixin_is_the_picker(self):
        result = self.create(self.flow(), item_opens=lambda: self.desktop.add(PICKER, title="微信", rect=self.PICKER_RECT))
        self.assertEqual(result["ok"], True, result)

    def test_a_chat_open_in_a_window_of_its_own_is_never_taken_for_the_picker(self):
        result = self.create(self.flow(), item_opens=lambda: self.desktop.add(PICKER, title="小朋友", rect=self.PICKER_RECT))
        self.assertEqual(result["reason"], "no_picker")
        self.assertEqual(self.window.pasted, [])

    def test_nothing_is_typed_unless_the_picker_itself_is_in_front(self):
        self.focusable = False                                             # SetForegroundWindow does not work
        result = self.create(self.flow())
        self.assertEqual(result["reason"], "aborted")
        self.assertEqual(self.window.pasted, [])
        self.assertEqual([e for e in self.events if e[0] in ("key", "combo") and e[1:3] != (CTRL, 0x31)], [])
        self.assertEqual(self.closed, [PICKER])

    def test_a_picker_still_open_after_done_says_the_group_may_not_exist(self):
        result = self.create(self.flow(), done_closes=False)
        self.assertEqual(result["reason"], "not_created")
        self.assertIn("在微信里看一眼", result["message"])
        self.assertEqual(self.clicks_on().count(self.at(self.DONE)), 1)    # ONE click on 完成, never again
        self.assertEqual(self.closed, [PICKER])

    def test_a_risk_prompt_while_searching_stops(self):
        screens = self.flow()
        screens[2] = [*screens[2], row("操作过于频繁，请稍后再试", 0.3, 0.5, 0.7, 0.55)]
        result = self.create(screens)
        self.assertEqual(result["reason"], "risk")
        self.assertIn("操作过于频繁", result["message"])
        self.assertEqual(self.clicks_on()[2:], [self.at(self.BOX)])

    def test_the_names_are_checked_before_anything_is_touched(self):
        manager = self.make(FakeOcr([]))
        for members in ([], ["🌸"], ["小美", " 小美 "], ["a", "b", "c", "d", "e"], ["x" * 70]):
            with self.subTest(members=members):
                self.assertEqual(self.run_win32(manager.create_group, members)["reason"], "invalid")
        self.assertEqual(self.clicks, [])
        self.assertEqual(self.keys, [])

    def test_the_single_window_ui_is_not_driven(self):
        self.desktop.windows[HWND]["cls"] = "WeChatMainWndForPC"
        result = self.create(self.flow())
        self.assertEqual(result["reason"], "unsupported")
        self.assertEqual(self.clicks, [])
        self.assertEqual(self.keys, [])

    def test_no_name_is_ever_logged(self):
        with self.assertLogs("src.wechat.friend_manager", level="INFO") as logs:
            self.create(self.flow(hits_a=[]))
            self.setUp()
            self.create(self.flow(final=[self.BOX, self.picked("老板测试"), self.picked("小美测试", y=0.2),
                                         self.picked("别人家", y=0.25), self.DONE, self.CANCEL]))
            self.setUp()
            self.create(self.flow())
        text = "\n".join(logs.output)
        for name in ("老板测试", "小美测试", "别人家"):
            self.assertNotIn(name, text)


if __name__ == "__main__":
    unittest.main()
