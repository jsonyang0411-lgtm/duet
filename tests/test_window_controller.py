import unittest
from unittest.mock import call, patch

from src.wechat.window_controller import (
    WeChatWindowController,
    WindowCandidate,
    WindowSnapshot,
    _candidate_size,
)


class WeChatWindowControllerTests(unittest.TestCase):
    def setUp(self):
        desktop = patch("src.wechat.window_controller._ensure_default_desktop")
        desktop.start()
        self.addCleanup(desktop.stop)
        for name, value in (("find_chat_window", None), ("_capture_window_state", None),
                            ("_restore_window_state", None)):
            stub = patch.object(WeChatWindowController, name, return_value=value)
            stub.start()
            self.addCleanup(stub.stop)

    def test_navigation_never_accepts_first_result_without_a_match(self):
        controller = WeChatWindowController()

        with (
            patch.object(controller, "_validate_hwnd", return_value=True),
            patch.object(controller, "_foreground_matches", return_value=True),
            patch("src.wechat.window_controller.press_key") as press_key,
            patch("src.wechat.window_controller.send_combo") as send_combo,
            patch.object(controller, "_set_clipboard"),
            patch.object(controller, "_verify_chat_title", return_value=False),
            patch.object(controller, "_current_wechat_foreground_hwnd", return_value=None),
            patch.object(
                controller,
                "get_foreground_info",
                return_value="FG_HWND=12345 title='微信' class='Qt51514QWindowIcon' proc=wechat.exe",
            ),
        ):
            with patch("src.wechat.window_controller.send_target.search_rows", return_value=[]):
                self.assertFalse(controller.navigate_to_chat(12345, "target group"))
            press_key.assert_not_called()

            # Verify Ctrl+F and Ctrl+V combos
            combo_keys = [
                (call[0][0], call[0][1]) for call in send_combo.call_args_list
            ]
            self.assertIn((0x11, 0x46), combo_keys)  # Ctrl+F
            self.assertIn((0x11, 0x56), combo_keys)  # Ctrl+V

    def test_navigate_to_chat_fails_when_wechat_is_not_foreground(self):
        controller = WeChatWindowController()

        with (
            patch.object(controller, "_validate_hwnd", return_value=True),
            patch.object(controller, "_foreground_matches", return_value=False),
            patch("src.wechat.window_controller.press_key"),
            patch("src.wechat.window_controller.send_combo"),
            patch.object(controller, "_set_clipboard"),
            patch.object(controller, "_verify_chat_title", return_value=False),
            patch.object(
                controller,
                "get_foreground_info",
                return_value="FG_HWND=1 title='Explorer' class='CabinetWClass' proc=explorer.exe",
            ),
        ):
            self.assertFalse(controller.navigate_to_chat(12345, "target group"))

    def test_send_message_fails_when_wechat_is_not_foreground(self):
        controller = WeChatWindowController()

        with (
            patch.object(controller, "_validate_hwnd", return_value=True),
            patch.object(controller, "_foreground_matches", return_value=False),
            patch.object(controller, "_set_clipboard") as set_clipboard,
            patch("src.wechat.window_controller.send_combo") as send_combo,
            patch("src.wechat.window_controller.press_key") as press_key,
        ):
            self.assertFalse(controller.send_message(12345, "hello", guard=lambda: None))
            set_clipboard.assert_not_called()
            send_combo.assert_not_called()
            press_key.assert_not_called()

    def test_send_message_uses_keyboard_only(self):
        """Send should use Ctrl+A, Ctrl+V paste + Enter, no mouse clicks."""
        controller = WeChatWindowController()

        with (
            patch.object(controller, "_validate_hwnd", return_value=True),
            patch.object(controller, "_foreground_matches", return_value=True),
            patch.object(controller, "_set_clipboard"),
            patch("src.wechat.window_controller.send_combo") as send_combo,
            patch("src.wechat.window_controller.press_key") as press_key,
            patch.object(controller, "_current_wechat_foreground_hwnd", return_value=None),
        ):
            self.assertTrue(controller.send_message(12345, "hello", guard=lambda: None))

            # Ctrl+A, then Ctrl+V: the paste replaces what the input box holds
            # (a retry's earlier paste, an operator's half-typed draft)
            self.assertEqual(send_combo.call_args_list, [call(0x11, 0x41), call(0x11, 0x56)])

            # Should use Enter to send (not click send button)
            enter_calls = [
                c for c in press_key.call_args_list if c[0][0] == 0x0D
            ]
            self.assertTrue(len(enter_calls) > 0, "Enter key should be pressed to send")

    def test_find_hwnd_rejects_small_wechat_login_prompt(self):
        controller = WeChatWindowController()
        small_prompt = WindowCandidate(
            hwnd=200,
            title="微信",
            class_name="Qt51514QWindowIcon",
            pid=1,
            process_name="weixin.exe",
            rect=(0, 0, 180, 150),   # below 200×200 minimum
            visible=True,
            iconic=False,
            score=150,
            reason="wechat_process+qt_class+visible+too_small(180x150)",
        )

        def enum_windows(callback, ctx):
            callback(200, ctx)

        with (
            patch("src.wechat.window_controller.win32gui.EnumWindows", side_effect=enum_windows),
            patch("src.wechat.window_controller._score_window", return_value=small_prompt),
        ):
            self.assertIsNone(controller.find_hwnd(force=True, wake=False))

    def test_candidate_size_uses_normal_rect_for_minimized_window(self):
        minimized = WindowCandidate(
            hwnd=200,
            title="微信",
            class_name="Qt51514QWindowIcon",
            pid=1,
            process_name="weixin.exe",
            rect=(-32000, -32000, -31840, -31840),
            visible=True,
            iconic=True,
        )

        with patch(
            "src.wechat.window_controller._normal_placement_rect",
            return_value=(100, 100, 1000, 780),
        ):
            self.assertEqual(_candidate_size(minimized), (900, 680))

    def test_send_to_chat_refuses_changed_hwnd_after_navigation(self):
        controller = WeChatWindowController()
        with (
            patch.object(controller, "find_hwnd", return_value=100),
            patch.object(controller, "activate", return_value=True),
            patch.object(controller, "_looks_like_blank_window", return_value=False),
            patch.object(controller, "navigate_to_chat", return_value=200) as navigate,
            patch.object(controller, "send_message") as send,
        ):
            self.assertFalse(controller.send_to_chat("target group", "hello", max_retries=2))
            navigate.assert_called_once()
            send.assert_not_called()

    def test_send_to_chat_restores_minimized_window_after_success(self):
        controller = WeChatWindowController()
        snapshot = WindowSnapshot(hwnd=100, was_visible=True, was_iconic=True)

        with (
            patch.object(controller, "find_hwnd", return_value=100),
            patch.object(controller, "activate", return_value=True),
            patch.object(controller, "_looks_like_blank_window", return_value=False),
            patch.object(controller, "navigate_to_chat", return_value=100),
            patch.object(controller, "_guard", return_value=None),
            patch.object(controller, "_adopt_foreground_hwnd", return_value=100),
            patch.object(controller, "send_message", return_value=True),
            patch.object(controller, "_capture_window_state", return_value=snapshot),
            patch.object(controller, "_restore_window_state") as restore_state,
            patch.object(controller, "_log_failure"),
        ):
            self.assertTrue(controller.send_to_chat("target group", "hello", max_retries=1))
            restore_state.assert_called_once_with(snapshot, 100)

    def test_send_to_chat_restores_minimized_window_after_failure(self):
        controller = WeChatWindowController()
        snapshot = WindowSnapshot(hwnd=100, was_visible=True, was_iconic=True)

        with (
            patch.object(controller, "find_hwnd", return_value=100),
            patch.object(controller, "activate", return_value=True),
            patch.object(controller, "_looks_like_blank_window", return_value=False),
            patch.object(controller, "navigate_to_chat", return_value=False),
            patch.object(controller, "send_message"),
            patch.object(controller, "_capture_window_state", return_value=snapshot),
            patch.object(controller, "_restore_window_state") as restore_state,
            patch.object(controller, "_log_failure"),
        ):
            self.assertFalse(controller.send_to_chat("target group", "hello", max_retries=1))
            restore_state.assert_called_once_with(snapshot, 100)

    def test_send_to_chat_refuses_blank_wechat_window(self):
        controller = WeChatWindowController()

        with (
            patch.object(controller, "find_hwnd", return_value=100),
            patch.object(controller, "activate", return_value=True),
            patch.object(controller, "_looks_like_blank_window", return_value=True),
            patch.object(controller, "navigate_to_chat") as navigate,
            patch.object(controller, "send_message") as send_message,
            patch.object(controller, "_log_failure") as log_failure,
        ):
            self.assertFalse(controller.send_to_chat("target group", "hello", max_retries=1))
            navigate.assert_not_called()
            send_message.assert_not_called()
            log_failure.assert_called_with(
                "target group", "hello", "WeChat window is blank/white", 100
            )



if __name__ == "__main__":
    unittest.main()
