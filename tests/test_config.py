"""Tests for config.py — loading, validation, .env resolution, and helpers."""

import os
import sys
import unittest
from pathlib import Path
from tempfile import NamedTemporaryFile
from unittest.mock import MagicMock, patch

# ---------------------------------------------------------------------------
# Test that the config module can be imported even WITHOUT a .env file.
# This guards against the NameError bug where _search_locations was
# referenced before assignment during module-level logging.
# ---------------------------------------------------------------------------


class ConfigModuleImportTests(unittest.TestCase):
    """Smoke tests for module-level import behaviour."""

    def test_import_config_module_without_env_file(self):
        """Importing src.config should succeed even when no .env file exists.

        The module-level code calls find_env_file() and load_dotenv().
        When .env is missing, load_dotenv() is a no-op and the module
        must still load without NameError or AttributeError.
        """
        # The module was already imported by the test runner, so if we got
        # here without an ImportError the scenario is already verified.
        # We still explicitly import to make the test self-documenting.
        import src.config

        self.assertIsNotNone(src.config)
        self.assertTrue(hasattr(src.config, "load_config"))
        self.assertTrue(hasattr(src.config, "BotConfig"))

    def test_config_constants_are_set(self):
        """PROJECT_ROOT must be a Path and the BotConfig class must exist."""
        from src.config import PROJECT_ROOT, BotConfig

        self.assertIsInstance(PROJECT_ROOT, Path)
        self.assertTrue(PROJECT_ROOT.exists())
        self.assertTrue(hasattr(BotConfig, "wechat_backend"))


# ---------------------------------------------------------------------------
# _sanitize_display_name
# ---------------------------------------------------------------------------


class SanitizeDisplayNameTests(unittest.TestCase):
    """Edge-case tests for _sanitize_display_name."""

    def test_empty_string_returns_fallback(self):
        """Empty string → fallback display name."""
        from src.config import _sanitize_display_name

        result = _sanitize_display_name("")
        self.assertEqual(result, "群聊小助手")

    def test_none_returns_fallback(self):
        """None → fallback display name."""
        from src.config import _sanitize_display_name

        result = _sanitize_display_name(None)
        self.assertEqual(result, "群聊小助手")

    def test_normal_name_passes_through(self):
        """Ordinary name should be returned unchanged."""
        from src.config import _sanitize_display_name

        result = _sanitize_display_name("小明")
        self.assertEqual(result, "小明")

    def test_control_characters_are_stripped(self):
        """CR, LF, and other control characters must be removed."""
        from src.config import _sanitize_display_name

        result = _sanitize_display_name("小\x00明\r\n测试")
        self.assertEqual(result, "小明 测试")

    def test_whitespace_collapsed_and_trimmed(self):
        """Multiple spaces → single space; leading/trailing stripped."""
        from src.config import _sanitize_display_name

        result = _sanitize_display_name("   小明    测试   ")
        self.assertEqual(result, "小明 测试")

    def test_excessive_length_truncated_to_128(self):
        """Names longer than 128 chars must be truncated."""
        from src.config import _sanitize_display_name

        long_name = "A" * 200
        result = _sanitize_display_name(long_name)
        self.assertEqual(len(result), 128)
        self.assertTrue(result.startswith("A" * 128))

    def test_only_whitespace_returns_fallback(self):
        """A name consisting only of whitespace → fallback."""
        from src.config import _sanitize_display_name

        result = _sanitize_display_name("   \t  \n  ")
        self.assertEqual(result, "群聊小助手")

    def test_only_control_chars_returns_fallback(self):
        """A name consisting only of stripped control chars → fallback."""
        from src.config import _sanitize_display_name

        result = _sanitize_display_name("\x00\x01\x02\x1f")
        self.assertEqual(result, "群聊小助手")

    def test_exactly_128_chars_kept_intact(self):
        """A name of exactly 128 chars should not be truncated."""
        from src.config import _sanitize_display_name

        name_128 = "A" * 128
        result = _sanitize_display_name(name_128)
        self.assertEqual(len(result), 128)
        self.assertEqual(result, name_128)

    def test_tabs_converted_to_space(self):
        """Tabs should be collapsed to a single space."""
        from src.config import _sanitize_display_name

        result = _sanitize_display_name("hello\tworld")
        self.assertEqual(result, "hello world")

    def test_delete_character_stripped(self):
        """DEL character (0x7f) must be removed."""
        from src.config import _sanitize_display_name

        result = _sanitize_display_name("hello\x7fworld")
        self.assertEqual(result, "helloworld")


# ---------------------------------------------------------------------------
# _decode_wechat_groups
# ---------------------------------------------------------------------------


class DecodeWeChatGroupsTests(unittest.TestCase):
    """Tests for _decode_wechat_groups URL-decoding helper."""

    def test_wildcard_passes_through(self):
        """'*' should be returned as '*'."""
        from src.config import _decode_wechat_groups

        self.assertEqual(_decode_wechat_groups("*"), "*")

    def test_empty_returns_wildcard(self):
        """Empty string or None → '*'."""
        from src.config import _decode_wechat_groups

        self.assertEqual(_decode_wechat_groups(""), "*")
        self.assertEqual(_decode_wechat_groups(None), "*")

    def test_single_encoded_group_decoded(self):
        """Single URL-encoded group name should be decoded."""
        from src.config import _decode_wechat_groups

        result = _decode_wechat_groups("Hello%20World")
        self.assertEqual(result, "Hello World")

    def test_multiple_groups_comma_separated(self):
        """Comma-separated, URL-encoded groups should all be decoded."""
        from src.config import _decode_wechat_groups

        result = _decode_wechat_groups("Hello%20World,%E5%B0%8F%E6%98%8E")
        self.assertEqual(result, "Hello World,小明")

    def test_unencoded_plain_text_preserved(self):
        """Plain (unencoded) text should pass through unchanged."""
        from src.config import _decode_wechat_groups

        result = _decode_wechat_groups("Group1,Group2")
        self.assertEqual(result, "Group1,Group2")

    def test_whitespace_stripped_around_groups(self):
        """Whitespace around each group name is stripped."""
        from src.config import _decode_wechat_groups

        result = _decode_wechat_groups("  Group1  ,  Group2  ")
        self.assertEqual(result, "Group1,Group2")


# ---------------------------------------------------------------------------
# find_env_file
# ---------------------------------------------------------------------------


class FindEnvFileTests(unittest.TestCase):
    """Tests for find_env_file() behaviour."""

    def test_returns_path_when_env_exists_in_project_root(self):
        """Should return PROJECT_ROOT / '.env' if it exists."""
        from src.config import find_env_file, PROJECT_ROOT

        with patch.object(Path, "exists", return_value=True):
            result = find_env_file()
            self.assertIsNotNone(result)
            self.assertEqual(result, PROJECT_ROOT / ".env")

    def test_returns_none_when_no_env_anywhere(self):
        """Should return None when .env does not exist at any location."""
        from src.config import find_env_file

        with patch.object(Path, "exists", return_value=False):
            result = find_env_file()
            self.assertIsNone(result)

    def test_frozen_includes_exe_dir_in_search(self):
        """In frozen mode, EXE directory is included as a search location."""
        from src.config import find_env_file, PROJECT_ROOT

        exe_dir = Path(sys.executable).resolve().parent
        exe_env = exe_dir / ".env"

        with (
            patch.object(sys, "frozen", True, create=True),
            patch.object(Path, "exists", return_value=True),
        ):
            result = find_env_file()
            # When all locations exist, EXE dir is checked first (inserted at
            # position 0) and returned.
            self.assertIsNotNone(result)
            self.assertEqual(result, exe_env)

    def test_frozen_returns_none_when_no_env_anywhere(self):
        """Frozen mode with no .env anywhere → None."""
        from src.config import find_env_file

        with (
            patch.object(sys, "frozen", True, create=True),
            patch.object(Path, "exists", return_value=False),
        ):
            result = find_env_file()
            self.assertIsNone(result)


class FindLocalEnvFileTests(unittest.TestCase):
    """Tests for machine-local env override discovery."""

    def test_explicit_local_env_file_wins(self):
        """WEBOT_LOCAL_ENV_FILE should be used when it exists."""
        from src.config import find_local_env_file

        with NamedTemporaryFile(delete=False) as tmp:
            path = Path(tmp.name)
        try:
            with patch.dict(os.environ, {
                "WEBOT_LOCAL_ENV_FILE": str(path),
            }, clear=False):
                self.assertEqual(find_local_env_file(), path)
        finally:
            path.unlink(missing_ok=True)

    def test_returns_none_when_no_local_env_anywhere(self):
        """No local override file -> None."""
        from src.config import find_local_env_file

        with (
            patch.dict(os.environ, {
                "APPDATA": "",
                "LOCALAPPDATA": "",
                "WEBOT_LOCAL_ENV_FILE": "",
            }, clear=False),
            patch.object(Path, "exists", return_value=False),
        ):
            self.assertIsNone(find_local_env_file())


# ---------------------------------------------------------------------------
# is_onboarding_done
# ---------------------------------------------------------------------------


class IsOnboardingDoneTests(unittest.TestCase):
    """Tests for is_onboarding_done() with various .env states."""

    def test_returns_false_when_no_env_file(self):
        """No .env file → not onboarded."""
        from src.config import is_onboarding_done

        with (
            patch("src.config.find_env_file", return_value=None),
            patch("src.config.find_local_env_file", return_value=None),
        ):
            self.assertFalse(is_onboarding_done())

    def test_returns_false_when_env_has_no_onboarding_key(self):
        """Env exists but no ONBOARDING_DONE key → False."""
        from src.config import is_onboarding_done

        fake_env = Path("/fake/.env")
        fake_env_content = "AI_BACKEND=deepseek\nDEEPSEEK_API_KEY=sk-xxx\n"
        with (
            patch("src.config.find_env_file", return_value=fake_env),
            patch.object(Path, "exists", return_value=True),
            patch.object(Path, "read_text", return_value=fake_env_content),
        ):
            self.assertFalse(is_onboarding_done())

    def test_returns_true_when_onboarding_done_is_true(self):
        """ONBOARDING_DONE=true → True."""
        from src.config import is_onboarding_done

        fake_env = Path("/fake/.env")
        fake_env_content = (
            "AI_BACKEND=deepseek\n"
            "ONBOARDING_DONE=true\n"
        )
        with (
            patch("src.config.find_env_file", return_value=fake_env),
            patch.object(Path, "exists", return_value=True),
            patch.object(Path, "read_text", return_value=fake_env_content),
        ):
            self.assertTrue(is_onboarding_done())

    def test_returns_false_when_onboarding_done_is_false(self):
        """ONBOARDING_DONE=false → False."""
        from src.config import is_onboarding_done

        fake_env = Path("/fake/.env")
        fake_env_content = "ONBOARDING_DONE=false\n"
        with (
            patch("src.config.find_env_file", return_value=fake_env),
            patch.object(Path, "exists", return_value=True),
            patch.object(Path, "read_text", return_value=fake_env_content),
        ):
            self.assertFalse(is_onboarding_done())

    def test_returns_true_when_wcdb_key_exists(self):
        """A real WCDB_KEY should skip repeated key extraction."""
        from src.config import is_onboarding_done

        fake_env = Path("/fake/.env")
        fake_env_content = "ONBOARDING_DONE=false\nWCDB_KEY=" + ("a" * 64) + "\n"
        with (
            patch("src.config.find_env_file", return_value=fake_env),
            patch("src.config.find_local_env_file", return_value=None),
            patch.object(Path, "exists", return_value=True),
            patch.object(Path, "read_text", return_value=fake_env_content),
        ):
            self.assertTrue(is_onboarding_done())

    def test_local_onboarding_done_override_is_used(self):
        """A VM-local ONBOARDING_DONE=true overrides shared false."""
        from src.config import is_onboarding_done

        shared_env = Path("/fake/.env")
        local_env = Path("/fake/.env.local")

        def read_text_side_effect(self, *args, **kwargs):
            if self == shared_env:
                return "ONBOARDING_DONE=false\n"
            if self == local_env:
                return "ONBOARDING_DONE=true\n"
            return ""

        with (
            patch("src.config.find_env_file", return_value=shared_env),
            patch("src.config.find_local_env_file", return_value=local_env),
            patch.object(Path, "exists", return_value=True),
            patch.object(Path, "read_text", read_text_side_effect),
        ):
            self.assertTrue(is_onboarding_done())

    def test_case_insensitive_true(self):
        """ONBOARDING_DONE=TRUE (uppercase) → True."""
        from src.config import is_onboarding_done

        fake_env = Path("/fake/.env")
        fake_env_content = "ONBOARDING_DONE=TRUE\n"
        with (
            patch("src.config.find_env_file", return_value=fake_env),
            patch.object(Path, "exists", return_value=True),
            patch.object(Path, "read_text", return_value=fake_env_content),
        ):
            self.assertTrue(is_onboarding_done())

    def test_whitespace_around_value(self):
        """ONBOARDING_DONE=true (with spaces around value, not key) → True.

        The parser requires ONBOARDING_DONE= prefix with no spaces around
        the equals sign (standard .env format).  Trailing whitespace
        around the value after = is stripped.
        """
        from src.config import is_onboarding_done

        fake_env = Path("/fake/.env")
        fake_env_content = "ONBOARDING_DONE=  true  \n"
        with (
            patch("src.config.find_env_file", return_value=fake_env),
            patch.object(Path, "exists", return_value=True),
            patch.object(Path, "read_text", return_value=fake_env_content),
        ):
            self.assertTrue(is_onboarding_done())

    def test_whitespace_around_equals_sign_returns_false(self):
        """ONBOARDING_DONE = true (spaces around =) → False.

        The current parser requires key=value with no spaces around =.
        This is the standard .env format; spaces around = are invalid.
        """
        from src.config import is_onboarding_done

        fake_env = Path("/fake/.env")
        fake_env_content = "ONBOARDING_DONE = true\n"
        with (
            patch("src.config.find_env_file", return_value=fake_env),
            patch.object(Path, "exists", return_value=True),
            patch.object(Path, "read_text", return_value=fake_env_content),
        ):
            self.assertFalse(is_onboarding_done())


# ---------------------------------------------------------------------------
# load_config / _validate_config
# ---------------------------------------------------------------------------


class LoadConfigTests(unittest.TestCase):
    """Tests for load_config() with mocked environment variables."""

    def test_load_config_needs_no_setting_at_all(self):
        """There is no model: an empty environment is a valid configuration."""
        from src.config import load_config, BotConfig

        with patch.dict(os.environ, {}, clear=True):
            config = load_config()
        self.assertIsInstance(config, BotConfig)
        self.assertEqual(config.wechat_backend, "wcdb")
        self.assertEqual(config.wechat_groups, "*")
        self.assertFalse(config.private_chat_enabled)
        self.assertEqual(config.bot_display_name, "群聊小助手")
        self.assertEqual(config.poll_interval_sec, 1.0)
        self.assertEqual(config.dedup_window_sec, 60)
        self.assertEqual((config.claude_relay, config.prm_copilot, config.prm_edge), ("off", "off", "off"))

    def test_old_chat_settings_are_ignored(self):
        """An .env of the chat bot (AI keys, persona, proactive, ...) still loads; nothing of it is read."""
        from src.config import load_config

        env = {"AI_BACKEND": "nonsense", "CHAT_PERSONA_PROFILE": "nonsense", "CHUNK_SIZE": "5",
               "STICKY_MENTION_TTL_SEC": "999", "PIPELINE_V2": "maybe", "MODEL_ROUTE": "x"}
        with patch.dict(os.environ, env, clear=True):
            config = load_config()
        for name in ("ai_backend", "chat_persona_profile", "chunk_size", "sticky_mention_ttl_sec",
                     "pipeline_v2", "model_route", "anthropic_api_key", "deepseek_api_key"):
            self.assertFalse(hasattr(config, name), name)

    def test_load_config_reads_the_chats(self):
        """Groups and private chats are URL-encoded names; private chats are off unless asked for."""
        from src.config import load_config

        with patch.dict(os.environ, {
            "WECHAT_GROUPS": "%E6%B5%8B%E8%AF%95%2C%E7%BE%A4,dev",
            "PRIVATE_CHAT_ENABLED": "true",
            "PRIVATE_CHATS": "wxid_a",
            "BOT_DISPLAY_NAME": "  商务\n号  ",
            "ADMIN_WXID": " wxid_admin ",
        }, clear=True):
            config = load_config()
        self.assertEqual(config.wechat_groups, "测试,群,dev")
        self.assertTrue(config.private_chat_enabled)
        self.assertEqual(config.private_chats, "wxid_a")
        self.assertEqual(config.bot_display_name, "商务 号")
        self.assertEqual(config.admin_wxid, "wxid_admin")

    def test_load_config_with_custom_numeric_values(self):
        """Custom numeric env vars should be parsed correctly."""
        from src.config import load_config

        with patch.dict(os.environ, {
            "POLL_INTERVAL_SEC": "2.5",
            "DEDUP_WINDOW_SEC": "120",
        }, clear=True):
            config = load_config()
            self.assertEqual(config.poll_interval_sec, 2.5)
            self.assertEqual(config.dedup_window_sec, 120)

    def test_load_config_message_burst_defaults(self):
        """Message burst coalescing has conversation-friendly defaults."""
        from src.config import load_config

        with patch.dict(os.environ, {}, clear=True):
            config = load_config()
            self.assertTrue(config.message_burst_enabled)
            self.assertEqual(config.message_burst_window_sec, 2.2)
            self.assertEqual(config.message_burst_max_messages, 5)
            self.assertEqual(config.message_burst_max_chars, 200)

    def test_load_config_message_burst_env_override(self):
        """Message burst settings can be tuned from env."""
        from src.config import load_config

        with patch.dict(os.environ, {
            "MESSAGE_BURST_ENABLED": "false",
            "MESSAGE_BURST_WINDOW_SEC": "3.5",
            "MESSAGE_BURST_MAX_MESSAGES": "4",
            "MESSAGE_BURST_MAX_CHARS": "120",
        }, clear=True):
            config = load_config()
            self.assertFalse(config.message_burst_enabled)
            self.assertEqual(config.message_burst_window_sec, 3.5)
            self.assertEqual(config.message_burst_max_messages, 4)
            self.assertEqual(config.message_burst_max_chars, 120)

    def test_load_config_sending_switches(self):
        """The send switches accept the usual on/off spellings."""
        from src.config import load_config

        with patch.dict(os.environ, {
            "SEND_TYPING_DELAY": "true", "SEND_QUIET": "yes", "SEND_QUEUE": "1", "SEND_KEEP_CLIPBOARD": "off",
            "STICKER_PASTE": "IMAGE",
        }, clear=True):
            config = load_config()
        self.assertEqual((config.send_typing_delay, config.send_quiet, config.send_queue), ("on", "on", "on"))
        self.assertEqual((config.send_keep_clipboard, config.sticker_paste), ("off", "image"))

    def test_load_config_night_window(self):
        """下班时段自动回复: off unless set; the window and the night's holding line are read and stripped."""
        from src.config import load_config

        night_text = "收到～您说的我都记下啦，明早第一时间回复您哈～"
        with patch.dict(os.environ, {}, clear=True):
            config = load_config()
        self.assertEqual((config.prm_night_auto_hours, config.prm_night_holding_text), ("", night_text))
        with patch.dict(os.environ, {"PRM_NIGHT_AUTO_HOURS": " 18:00-09:00 ", "PRM_NIGHT_HOLDING_TEXT": " 收到啦～明早回您 "},
                        clear=True):
            config = load_config()
        self.assertEqual((config.prm_night_auto_hours, config.prm_night_holding_text), ("18:00-09:00", "收到啦～明早回您"))
        with patch.dict(os.environ, {"PRM_NIGHT_HOLDING_TEXT": "  "}, clear=True):
            self.assertEqual(load_config().prm_night_holding_text, night_text)

    def test_load_config_auto_register(self):
        """PRM_AUTO_REGISTER: off unless set, the usual on/off spellings; on without PRM_COPILOT only does nothing
        (the bot still starts: turning the copilot off in a hurry must not stop it)."""
        from src.config import load_config

        with patch.dict(os.environ, {}, clear=True):
            self.assertEqual(load_config().prm_auto_register, "off")
        for raw, value in (("on", "on"), (" yes ", "on"), ("TRUE", "on"), ("1", "on"), ("off", "off"), ("0", "off"),
                           ("", "off")):
            with patch.dict(os.environ, {"PRM_AUTO_REGISTER": raw}, clear=True):
                self.assertEqual(load_config().prm_auto_register, value, raw)


class ValidateConfigTests(unittest.TestCase):
    """Tests for _validate_config() numeric range validation."""

    def test_poll_interval_sec_below_minimum_raises(self):
        """poll_interval_sec < 0.1 → RuntimeError."""
        from src.config import _validate_config

        with self.assertRaises(RuntimeError) as ctx:
            _validate_config({"poll_interval_sec": 0.05})
        self.assertIn("POLL_INTERVAL_SEC", str(ctx.exception))

    def test_poll_interval_sec_at_boundary_passes(self):
        """poll_interval_sec == 0.1 should pass validation."""
        from src.config import _validate_config

        # Should not raise
        _validate_config({"poll_interval_sec": 0.1})

    def test_dedup_window_sec_below_minimum_raises(self):
        """dedup_window_sec < 10 → RuntimeError."""
        from src.config import _validate_config

        with self.assertRaises(RuntimeError):
            _validate_config({"dedup_window_sec": 5})

    def test_message_burst_window_sec_out_of_range_raises(self):
        """message_burst_window_sec should stay within usable latency."""
        from src.config import _validate_config

        with self.assertRaises(RuntimeError) as ctx:
            _validate_config({"message_burst_window_sec": 0.05})
        self.assertIn("MESSAGE_BURST_WINDOW_SEC", str(ctx.exception))

        with self.assertRaises(RuntimeError) as ctx:
            _validate_config({"message_burst_window_sec": 9.0})
        self.assertIn("MESSAGE_BURST_WINDOW_SEC", str(ctx.exception))

    def test_message_burst_limits_out_of_range_raise(self):
        """message_burst limits should avoid huge merged turns."""
        from src.config import _validate_config

        with self.assertRaises(RuntimeError) as ctx:
            _validate_config({"message_burst_max_messages": 99})
        self.assertIn("MESSAGE_BURST_MAX_MESSAGES", str(ctx.exception))

        with self.assertRaises(RuntimeError) as ctx:
            _validate_config({"message_burst_max_chars": 10})
        self.assertIn("MESSAGE_BURST_MAX_CHARS", str(ctx.exception))

    def test_picture_lookup_limits(self):
        """The relay's picture lookup: how far back, how large."""
        from src.config import _validate_config

        for bad, key in (({"image_vision_lookback_sec": 10}, "IMAGE_VISION_LOOKBACK_SEC"),
                         ({"image_vision_max_bytes": 100}, "IMAGE_VISION_MAX_BYTES")):
            with self.assertRaises(RuntimeError) as ctx:
                _validate_config(bad)
            self.assertIn(key, str(ctx.exception))

    def test_multiple_errors_reported_together(self):
        """Multiple invalid values should all appear in error message."""
        from src.config import _validate_config

        with self.assertRaises(RuntimeError) as ctx:
            _validate_config({
                "poll_interval_sec": 0.01,
                "message_burst_max_chars": 5,
                "dedup_window_sec": 3,
            })
        msg = str(ctx.exception)
        self.assertIn("POLL_INTERVAL_SEC", msg)
        self.assertIn("MESSAGE_BURST_MAX_CHARS", msg)
        self.assertIn("DEDUP_WINDOW_SEC", msg)

    def test_empty_kwargs_passes_all_defaults(self):
        """No kwargs → all defaults pass validation."""
        from src.config import _validate_config

        _validate_config({})


# ---------------------------------------------------------------------------
# load_config integration: triggers full _validate_config flow
# ---------------------------------------------------------------------------


class LoadConfigValidationIntegrationTests(unittest.TestCase):
    """load_config() → _validate_config() integration."""

    def test_invalid_poll_interval_in_env_raises(self):
        """Setting POLL_INTERVAL_SEC=0.01 via env should trigger validation error."""
        from src.config import load_config

        with patch.dict(os.environ, {"POLL_INTERVAL_SEC": "0.01"}, clear=True):
            with self.assertRaises(RuntimeError) as ctx:
                load_config()
            self.assertIn("POLL_INTERVAL_SEC", str(ctx.exception))

    def test_invalid_message_burst_window_in_env_raises(self):
        """Setting MESSAGE_BURST_WINDOW_SEC=99 via env should fail."""
        from src.config import load_config

        with patch.dict(os.environ, {"MESSAGE_BURST_WINDOW_SEC": "99"}, clear=True):
            with self.assertRaises(RuntimeError) as ctx:
                load_config()
            self.assertIn("MESSAGE_BURST_WINDOW_SEC", str(ctx.exception))

    def test_a_night_window_that_is_none_stops_the_start(self):
        """PRM_NIGHT_AUTO_HOURS that is not HH:MM-HH:MM: the bot refuses to start (it never guesses an hour)."""
        from src.config import load_config

        for value in ("18-9", "18:00-18:00", "晚上"):
            with patch.dict(os.environ, {"PRM_NIGHT_AUTO_HOURS": value}, clear=True):
                with self.assertRaises(RuntimeError) as ctx:
                    load_config()
                self.assertIn("PRM_NIGHT_AUTO_HOURS", str(ctx.exception))

    def test_an_auto_register_that_is_no_switch_stops_the_start(self):
        """PRM_AUTO_REGISTER is on or off; anything else is refused (never guessed)."""
        from src.config import load_config

        for value in ("always", "全部", "2"):
            with patch.dict(os.environ, {"PRM_AUTO_REGISTER": value}, clear=True):
                with self.assertRaises(RuntimeError) as ctx:
                    load_config()
                self.assertIn("PRM_AUTO_REGISTER must be off or on", str(ctx.exception))



class FriendAddConfigTests(unittest.TestCase):
    """加百应达人微信 (PRM_FRIEND_ADD, CODEBASE_REFERENCE 功能 R): off by default; its numbers stay in their ranges."""

    def test_defaults_and_what_the_env_says(self):
        from src.config import BotConfig, load_config

        self.assertEqual((BotConfig().prm_friend_add, BotConfig().prm_friend_add_daily_max,
                          BotConfig().prm_friend_add_gap_sec, BotConfig().prm_friend_add_brand),
                         ("off", 10, 120, ""))
        with patch.dict(os.environ, {}, clear=True):
            config = load_config()
        self.assertEqual(config.prm_friend_add, "off")
        self.assertEqual(config.prm_friend_add_greeting, "您好，我是{品牌}，百应上联系您的～")
        with patch.dict(os.environ, {"PRM_FRIEND_ADD": "yes", "PRM_FRIEND_ADD_DAILY_MAX": "5",
                                     "PRM_FRIEND_ADD_GAP_SEC": "300", "PRM_FRIEND_ADD_GREETING": " 你好{昵称} ",
                                     "PRM_FRIEND_ADD_BRAND": " 测试品牌 "}, clear=True):
            config = load_config()
        self.assertEqual((config.prm_friend_add, config.prm_friend_add_daily_max, config.prm_friend_add_gap_sec,
                          config.prm_friend_add_greeting, config.prm_friend_add_brand),
                         ("on", 5, 300, "你好{昵称}", "测试品牌"))

    def test_values_out_of_range_are_refused(self):
        from src.config import _validate_config

        _validate_config({"prm_friend_add": "on", "prm_friend_add_daily_max": 30, "prm_friend_add_gap_sec": 30})
        for key, value, name in (("prm_friend_add", "maybe", "PRM_FRIEND_ADD"),
                                 ("prm_friend_add_daily_max", 0, "PRM_FRIEND_ADD_DAILY_MAX"),
                                 ("prm_friend_add_daily_max", 31, "PRM_FRIEND_ADD_DAILY_MAX"),
                                 ("prm_friend_add_gap_sec", 29, "PRM_FRIEND_ADD_GAP_SEC"),
                                 ("prm_friend_add_gap_sec", 3601, "PRM_FRIEND_ADD_GAP_SEC"),
                                 ("prm_friend_add_greeting", "", "PRM_FRIEND_ADD_GREETING"),
                                 ("prm_friend_add_greeting", "长" * 61, "PRM_FRIEND_ADD_GREETING"),
                                 ("prm_friend_add_brand", "牌" * 21, "PRM_FRIEND_ADD_BRAND")):
            with self.assertRaises(RuntimeError) as ctx:
                _validate_config({key: value})
            self.assertIn(name, str(ctx.exception))

    def test_the_remark_has_a_default_and_set_but_empty_is_none(self):
        """PRM_FRIEND_ADD_REMARK (the remark she gets in our WeChat, 2026-10-29): unset is 「抖音-{昵称}」, set but empty is
        no remark; otherwise {昵称} once and at most 10 other characters."""
        from src.config import BotConfig, _validate_config, load_config

        self.assertEqual(BotConfig().prm_friend_add_remark, "抖音-{昵称}")
        for env, expected in (({}, "抖音-{昵称}"), ({"PRM_FRIEND_ADD_REMARK": ""}, ""),
                              ({"PRM_FRIEND_ADD_REMARK": " 百应-{昵称} "}, "百应-{昵称}")):
            with patch.dict(os.environ, env, clear=True):
                self.assertEqual(load_config().prm_friend_add_remark, expected, env)
        for good in ("", "抖音-{昵称}", "{昵称}", "一二三四五六七八九十{昵称}"):
            _validate_config({"prm_friend_add_remark": good})
        for bad in ("抖音", "{昵称}-{昵称}", "一二三四五六七八九十一{昵称}"):
            with self.assertRaises(RuntimeError) as ctx:
                _validate_config({"prm_friend_add_remark": bad})
            self.assertIn("PRM_FRIEND_ADD_REMARK", str(ctx.exception))



class GroupConfigTests(unittest.TestCase):
    """三方群 (src/prm/three_party.py, 2026-10-30): nobody to put in (no 「拉三方群」) by default; at most 3 different names;
    the suggested group name holds {昵称} once."""

    def test_defaults_and_what_the_env_says(self):
        from src.config import BotConfig, load_config

        self.assertEqual((BotConfig().prm_group_with, BotConfig().prm_group_name), ("", "{品牌}×{昵称}"))
        with patch.dict(os.environ, {}, clear=True):
            config = load_config()
        self.assertEqual((config.prm_group_with, config.prm_group_name), ("", "{品牌}×{昵称}"))
        with patch.dict(os.environ, {"PRM_GROUP_WITH": " 老板测试，王总 ", "PRM_GROUP_NAME": " {昵称}的群 "}, clear=True):
            config = load_config()
        self.assertEqual((config.prm_group_with, config.prm_group_name), ("老板测试，王总", "{昵称}的群"))
        with patch.dict(os.environ, {"PRM_GROUP_NAME": ""}, clear=True):
            self.assertEqual(load_config().prm_group_name, "{品牌}×{昵称}")

    def test_bad_values_are_refused(self):
        from src.config import _validate_config

        for good in ("", "老板测试", "老板测试,王总、李 四"):
            _validate_config({"prm_group_with": good})
        for good in ("{品牌}×{昵称}", "{昵称}", "合作一二三四五六七八九十{昵称}"):
            _validate_config({"prm_group_name": good})
        for key, value, name in (("prm_group_with", "a,b,c,d", "PRM_GROUP_WITH"),
                                 ("prm_group_with", "老板测试,老板测试", "PRM_GROUP_WITH"),
                                 ("prm_group_with", "长" * 21, "PRM_GROUP_WITH"),
                                 ("prm_group_with", "🌸", "PRM_GROUP_WITH"),
                                 ("prm_group_name", "三方群", "PRM_GROUP_NAME"),
                                 ("prm_group_name", "{昵称}{昵称}", "PRM_GROUP_NAME"),
                                 ("prm_group_name", "一二三四五六七八九十一二三{昵称}", "PRM_GROUP_NAME")):
            with self.assertRaises(RuntimeError) as ctx:
                _validate_config({key: value})
            self.assertIn(name, str(ctx.exception))


    def test_our_own_people_are_a_list_of_names_like_the_bosses(self):
        """PRM_GROUP_OURS (2026-11-11): our colleagues' names, empty by default, white space at either end dropped, at
        most 10 different names of 1-20 characters (split as PRM_GROUP_WITH's)."""
        from src.config import BotConfig, _validate_config, load_config

        self.assertEqual(BotConfig().prm_group_ours, "")
        with patch.dict(os.environ, {"PRM_GROUP_OURS": " 品牌同事，测试运营 "}, clear=True):
            self.assertEqual(load_config().prm_group_ours, "品牌同事，测试运营")
        for good in ("", "品牌同事", ",".join(f"同事{n}" for n in range(10))):
            _validate_config({"prm_group_ours": good})
        for bad in (",".join(f"同事{n}" for n in range(11)), "品牌同事,品牌同事", "长" * 21, "🌸"):
            with self.assertRaises(RuntimeError) as ctx:
                _validate_config({"prm_group_ours": bad})
            self.assertIn("PRM_GROUP_OURS", str(ctx.exception))


class ReplyPartsConfigTests(unittest.TestCase):
    """PRM_REPLY_PARTS (src/prm/service.py reply_parts, 2026-10-30): a reply in up to 3 messages by default, 1-5."""

    def test_defaults_and_what_the_env_says(self):
        from src.config import BotConfig, load_config

        self.assertEqual(BotConfig().prm_reply_parts, 3)
        with patch.dict(os.environ, {}, clear=True):
            self.assertEqual(load_config().prm_reply_parts, 3)
        with patch.dict(os.environ, {"PRM_REPLY_PARTS": "1"}, clear=True):
            self.assertEqual(load_config().prm_reply_parts, 1)

    def test_bad_values_are_refused(self):
        from src.config import _validate_config

        for good in (1, 3, 5):
            _validate_config({"prm_reply_parts": good})
        for bad in (0, 6, -1):
            with self.assertRaises(RuntimeError) as ctx:
                _validate_config({"prm_reply_parts": bad})
            self.assertIn("PRM_REPLY_PARTS", str(ctx.exception))


class ReadChatsConfigTests(unittest.TestCase):
    """读聊天 (CLAUDE_RELAY_READ_CHATS, src/relay/peek.py, 2026-11-16): off by default; * / on = every chat; else at
    most 50 chat names of 1-40 characters; needs CLAUDE_RELAY=on; never on the Mac's edge side."""

    RELAY = {"claude_relay": "on", "claude_relay_token": "t" * 32, "admin_wxid": "wxid_admin",
             "claude_relay_prefix": "cc"}

    def test_off_by_default_and_what_the_env_says(self):
        from src.config import BotConfig, load_config, read_chats_names

        self.assertEqual(BotConfig().claude_relay_read_chats, "")
        with patch.dict(os.environ, {}, clear=True):
            self.assertEqual(load_config().claude_relay_read_chats, "")
        env = {"CLAUDE_RELAY": "on", "CLAUDE_RELAY_TOKEN": "t" * 32, "ADMIN_WXID": "wxid_admin",
               "CLAUDE_RELAY_READ_CHATS": " 老板测试， 小美 合作群 "}
        with patch.dict(os.environ, env, clear=True):
            self.assertEqual(load_config().claude_relay_read_chats, "老板测试， 小美 合作群")
        for raw, names in (("", None), ("off", None), ("OFF", None), (" , ，", None), ("*", ["*"]), ("on", ["*"]),
                           ("ON", ["*"]), ("老板测试,*", ["*"]), ("老板测试， 小美  合作群 ", ["老板测试", "小美 合作群"])):
            self.assertEqual(read_chats_names(raw), names, raw)

    def test_what_is_refused(self):
        from src.config import _validate_config

        for good in ("", "off", "*", "老板测试", ",".join(f"聊天{n}" for n in range(50)), "长" * 40):
            _validate_config({**self.RELAY, "claude_relay_read_chats": good})
        _validate_config({"claude_relay": "off", "claude_relay_read_chats": "off"})
        for values in ({"claude_relay": "off", "claude_relay_read_chats": "*"},
                       {**self.RELAY, "claude_relay_read_chats": ",".join(f"聊天{n}" for n in range(51))},
                       {**self.RELAY, "claude_relay_read_chats": "老板测试," + "长" * 41}):
            with self.assertRaises(RuntimeError) as ctx:
                _validate_config(values)
            self.assertIn("CLAUDE_RELAY_READ_CHATS", str(ctx.exception))

    def test_it_never_counts_on_the_macs_edge_side_or_without_the_relay(self):
        from types import SimpleNamespace

        from src.relay.peek import setting

        on = SimpleNamespace(claude_relay="on", claude_relay_read_chats="老板测试, 小美合作群")
        self.assertEqual(setting(on).keys, frozenset({"老板测试", "小美合作群"}))
        self.assertTrue(setting(SimpleNamespace(claude_relay="on", claude_relay_read_chats="*")).every)
        for off in (SimpleNamespace(claude_relay="on", claude_relay_read_chats="*", wechat_backend="edge"),
                    SimpleNamespace(claude_relay="off", claude_relay_read_chats="*"),
                    SimpleNamespace(claude_relay="on", claude_relay_read_chats=""),
                    SimpleNamespace(claude_relay="on")):
            self.assertIsNone(setting(off))


class AgentSendConfigTests(unittest.TestCase):
    """发送门 (AGENT_SEND, src/relay/agent_send.py, 2026-12-09): off by default; on needs CLAUDE_RELAY=on and a 读聊天 switch
    (CLAUDE_RELAY_READ_CHATS: the agent may send only into the chats it may read); never with PRM_EDGE=on; on the Mac's edge
    side it counts as off (``agent_send.problem``)."""

    RELAY = {"claude_relay": "on", "claude_relay_token": "t" * 32, "admin_wxid": "wxid_admin",
             "claude_relay_prefix": "cc"}

    def test_off_by_default_and_what_the_env_says(self):
        from src.config import BotConfig, load_config

        self.assertEqual(BotConfig().agent_send, "off")
        with patch.dict(os.environ, {}, clear=True):
            self.assertEqual(load_config().agent_send, "off")
        for raw, want in (("on", "on"), ("YES", "on"), ("true", "on"), ("off", "off"), ("", "off"), ("0", "off")):
            env = {"CLAUDE_RELAY": "on", "CLAUDE_RELAY_TOKEN": "t" * 32, "ADMIN_WXID": "wxid_admin",
                   "CLAUDE_RELAY_READ_CHATS": "*", "AGENT_SEND": raw}
            with patch.dict(os.environ, env, clear=True):
                self.assertEqual(load_config().agent_send, want, raw)

    def test_what_is_refused(self):
        from src.config import _validate_config

        for good in ("*", "on", "小美", "小美, 老板测试"):
            _validate_config({**self.RELAY, "agent_send": "on", "claude_relay_read_chats": good})
        _validate_config({"agent_send": "off"})
        for values, word in (({"agent_send": "maybe"}, "AGENT_SEND must be off or on"),
                             ({**self.RELAY, "agent_send": "on"}, "CLAUDE_RELAY_READ_CHATS"),
                             ({**self.RELAY, "agent_send": "on", "claude_relay_read_chats": "off"}, "CLAUDE_RELAY_READ_CHATS"),
                             ({"agent_send": "on", "claude_relay": "off", "claude_relay_read_chats": "*"}, "CLAUDE_RELAY=on"),
                             ({**self.RELAY, "agent_send": "on", "claude_relay_read_chats": "*", "prm_edge": "on"}, "PRM_EDGE"),
                             # (G10: the Mac's edge side has no WeChat to send with: a config error, as for AGENT_MODE)
                             ({**self.RELAY, "agent_send": "on", "claude_relay_read_chats": "*", "wechat_backend": "edge"},
                              "WECHAT_BACKEND=edge")):
            with self.assertRaises(RuntimeError) as ctx:
                _validate_config(values)
            self.assertIn(word, str(ctx.exception), values)
        _validate_config({**self.RELAY, "agent_send": "on", "claude_relay_read_chats": "*", "wechat_backend": "wcdb"})

    def test_where_the_settings_stop_it(self):
        from types import SimpleNamespace

        from src.relay.agent_send import problem, wanted

        ok = SimpleNamespace(agent_send="on", claude_relay="on", claude_relay_read_chats="*")
        self.assertTrue(wanted(ok))
        self.assertEqual(problem(ok), "")
        for over in ({"wechat_backend": "edge"}, {"prm_edge": "on"}, {"claude_relay_read_chats": ""},
                     {"claude_relay_read_chats": "off"}, {"claude_relay": "off"}):
            self.assertNotEqual(problem(SimpleNamespace(**{**vars(ok), **over})), "", over)
        self.assertFalse(wanted(SimpleNamespace()))
        self.assertFalse(wanted(SimpleNamespace(agent_send="off")))


class AgentModeConfigTests(unittest.TestCase):
    """agent 模式 (AGENT_MODE, src/relay/agent_events.py, 2026-12-09): off by default; on needs CLAUDE_RELAY=on and a 读聊天 switch
    (CLAUDE_RELAY_READ_CHATS: the agent hears and reads only the chats it may read); never with PRM_EDGE=on or on the Mac's
    edge side (WECHAT_BACKEND=edge); there the feed counts as off (``agent_events.problem``)."""

    RELAY = {"claude_relay": "on", "claude_relay_token": "t" * 32, "admin_wxid": "wxid_admin",
             "claude_relay_prefix": "cc"}

    def test_off_by_default_and_what_the_env_says(self):
        from src.config import BotConfig, load_config

        self.assertEqual(BotConfig().agent_mode, "off")
        with patch.dict(os.environ, {}, clear=True):
            self.assertEqual(load_config().agent_mode, "off")
        for raw, want in (("on", "on"), ("YES", "on"), ("true", "on"), ("off", "off"), ("", "off"), ("0", "off")):
            env = {"CLAUDE_RELAY": "on", "CLAUDE_RELAY_TOKEN": "t" * 32, "ADMIN_WXID": "wxid_admin",
                   "CLAUDE_RELAY_READ_CHATS": "*", "AGENT_MODE": raw}
            with patch.dict(os.environ, env, clear=True):
                self.assertEqual(load_config().agent_mode, want, raw)

    def test_what_is_refused(self):
        from src.config import _validate_config

        for good in ("*", "on", "小美", "小美, 老板测试"):
            _validate_config({**self.RELAY, "agent_mode": "on", "claude_relay_read_chats": good})
        _validate_config({"agent_mode": "off"})
        for values, word in (({"agent_mode": "maybe"}, "AGENT_MODE must be off or on"),
                             ({**self.RELAY, "agent_mode": "on"}, "CLAUDE_RELAY_READ_CHATS"),
                             ({**self.RELAY, "agent_mode": "on", "claude_relay_read_chats": "off"}, "CLAUDE_RELAY_READ_CHATS"),
                             ({"agent_mode": "on", "claude_relay": "off", "claude_relay_read_chats": "*"}, "CLAUDE_RELAY=on"),
                             ({**self.RELAY, "agent_mode": "on", "claude_relay_read_chats": "*", "wechat_backend": "edge"},
                              "AGENT_MODE=on cannot go on the Mac's edge side"),
                             ({**self.RELAY, "agent_mode": "on", "claude_relay_read_chats": "*", "prm_edge": "on"}, "PRM_EDGE")):
            with self.assertRaises(RuntimeError) as ctx:
                _validate_config(values)
            self.assertIn(word, str(ctx.exception), values)

    def test_where_the_settings_stop_it(self):
        from types import SimpleNamespace

        from src.relay.agent_events import problem, wanted

        ok = SimpleNamespace(agent_mode="on", claude_relay="on", claude_relay_read_chats="*")
        self.assertTrue(wanted(ok))
        self.assertEqual(problem(ok), "")
        for over in ({"wechat_backend": "edge"}, {"prm_edge": "on"}, {"claude_relay_read_chats": ""},
                     {"claude_relay_read_chats": "off"}, {"claude_relay": "off"}):
            self.assertNotEqual(problem(SimpleNamespace(**{**vars(ok), **over})), "", over)
        self.assertFalse(wanted(SimpleNamespace()))
        self.assertFalse(wanted(SimpleNamespace(agent_mode="off")))

    def test_the_env_example_has_the_switch_off(self):
        from pathlib import Path

        text = (Path(__file__).resolve().parents[1] / ".env.example").read_text(encoding="utf-8")
        self.assertIn("\nAGENT_MODE=off\n", text)


class BossGroupsConfigTests(unittest.TestCase):
    """老板拉的群 (src/prm/boss_groups.py, 2026-10-31): off by default, groups of at most 6 by default, 3-20."""

    def test_defaults_and_what_the_env_says(self):
        from src.config import BotConfig, load_config

        self.assertEqual((BotConfig().prm_boss_groups, BotConfig().prm_boss_group_max), ("off", 6))
        with patch.dict(os.environ, {}, clear=True):
            config = load_config()
        self.assertEqual((config.prm_boss_groups, config.prm_boss_group_max), ("off", 6))
        with patch.dict(os.environ, {"PRM_BOSS_GROUPS": "on", "PRM_BOSS_GROUP_MAX": "8"}, clear=True):
            config = load_config()
        self.assertEqual((config.prm_boss_groups, config.prm_boss_group_max), ("on", 8))

    def test_bad_values_are_refused(self):
        from src.config import _validate_config

        for good in ({"prm_boss_groups": "on"}, {"prm_boss_groups": "off"}, {"prm_boss_group_max": 3},
                     {"prm_boss_group_max": 20}):
            _validate_config(good)
        # on without PRM_COPILOT or PRM_GROUP_WITH only does nothing (the console says why): not refused
        _validate_config({"prm_boss_groups": "on", "prm_copilot": "off", "prm_group_with": ""})
        for key, value, name in (("prm_boss_groups", "maybe", "PRM_BOSS_GROUPS"), ("prm_boss_group_max", 2, "PRM_BOSS_GROUP_MAX"),
                                 ("prm_boss_group_max", 21, "PRM_BOSS_GROUP_MAX")):
            with self.assertRaises(RuntimeError) as ctx:
                _validate_config({key: value})
            self.assertIn(name, str(ctx.exception))

    def test_linked_groups_auto_is_off_by_default_and_only_off_or_on(self):
        """PRM_LINKED_GROUPS_AUTO (接手任何合作群, decision 2026-11-10): off by default (a group linked by hand: its drafts
        always wait for a person), the usual yes / no spellings, anything else refused."""
        from src.config import BotConfig, _validate_config, load_config

        self.assertEqual(BotConfig().prm_linked_groups_auto, "off")
        for env, want in (({}, "off"), ({"PRM_LINKED_GROUPS_AUTO": "on"}, "on"), ({"PRM_LINKED_GROUPS_AUTO": "yes"}, "on"),
                          ({"PRM_LINKED_GROUPS_AUTO": "0"}, "off")):
            with patch.dict(os.environ, env, clear=True):
                self.assertEqual(load_config().prm_linked_groups_auto, want, env)
        _validate_config({"prm_linked_groups_auto": "on"})
        with self.assertRaises(RuntimeError) as ctx:
            _validate_config({"prm_linked_groups_auto": "maybe"})
        self.assertIn("PRM_LINKED_GROUPS_AUTO must be off or on", str(ctx.exception))

    def test_groups_auto_link_and_her_side_are_off_by_default_and_only_off_or_on(self):
        """PRM_GROUPS_AUTO_LINK (the groups link themselves when it is clear whose they are), PRM_GROUP_HER_SIDE (her
        team's lines in a linked group count as hers) and PRM_REACH_LAST_SPOKE (what the bot starts goes where her side
        last spoke), 2026-11-11: all off by default, the usual yes / no spellings, anything else refused."""
        from src.config import BotConfig, _validate_config, load_config

        for field, name in (("prm_groups_auto_link", "PRM_GROUPS_AUTO_LINK"), ("prm_group_her_side", "PRM_GROUP_HER_SIDE"),
                            ("prm_reach_last_spoke", "PRM_REACH_LAST_SPOKE")):
            self.assertEqual(getattr(BotConfig(), field), "off")
            for env, want in (({}, "off"), ({name: "on"}, "on"), ({name: "yes"}, "on"), ({name: "0"}, "off")):
                with patch.dict(os.environ, env, clear=True):
                    self.assertEqual(getattr(load_config(), field), want, env)
            _validate_config({field: "on"})
            with self.assertRaises(RuntimeError) as ctx:
                _validate_config({field: "maybe"})
            self.assertIn(f"{name} must be off or on", str(ctx.exception))

    def test_boss_group_pick_and_groups_review_are_off_by_default_and_only_off_or_on(self):
        """PRM_BOSS_GROUP_PICK (老板拉的群里机器人自己选人) and PRM_GROUPS_REVIEW (群里的话都先审), 2026-11-13: off by default,
        the usual yes / no spellings, anything else refused (on without the switches they need is not refused: the
        console and 「接群」 say why)."""
        from src.config import BotConfig, _validate_config, load_config

        for field, name in (("prm_boss_group_pick", "PRM_BOSS_GROUP_PICK"), ("prm_groups_review", "PRM_GROUPS_REVIEW")):
            self.assertEqual(getattr(BotConfig(), field), "off")
            for env, want in (({}, "off"), ({name: "on"}, "on"), ({name: "yes"}, "on"), ({name: "0"}, "off")):
                with patch.dict(os.environ, env, clear=True):
                    self.assertEqual(getattr(load_config(), field), want, env)
            _validate_config({field: "on"})
            with self.assertRaises(RuntimeError) as ctx:
                _validate_config({field: "maybe"})
            self.assertIn(f"{name} must be off or on", str(ctx.exception))

    def test_group_operators_is_off_by_default_and_only_off_or_on(self):
        """PRM_GROUP_OPERATORS (运营拉的新群机器人自己接), 2026-12-02: off by default, the usual yes / no spellings, anything
        else refused (on without PRM_BOSS_GROUPS, PRM_BOSS_GROUP_PICK or PRM_GROUP_HER_SIDE is not refused: it only does
        nothing, as the pick)."""
        from src.config import BotConfig, _validate_config, load_config

        self.assertEqual(BotConfig().prm_group_operators, "off")
        name = "PRM_GROUP_OPERATORS"
        for env, want in (({}, "off"), ({name: "on"}, "on"), ({name: "yes"}, "on"), ({name: "0"}, "off"),
                          ({name: "OFF"}, "off")):
            with patch.dict(os.environ, env, clear=True):
                self.assertEqual(load_config().prm_group_operators, want, env)
        _validate_config({"prm_group_operators": "on"})
        with self.assertRaises(RuntimeError) as ctx:
            _validate_config({"prm_group_operators": "maybe"})
        self.assertIn("PRM_GROUP_OPERATORS must be off or on", str(ctx.exception))

    def test_group_anchor_is_off_by_default_and_only_off_or_on(self):
        """PRM_GROUP_ANCHOR (合作单挂在群上), 2026-12-02: off by default, the usual yes / no spellings, anything else
        refused (on without PRM_BOSS_GROUPS, PRM_BOSS_GROUP_PICK or PRM_GROUP_HER_SIDE is not refused: it only does
        nothing, as the pick and PRM_GROUP_OPERATORS)."""
        from src.config import BotConfig, _validate_config, load_config

        self.assertEqual(BotConfig().prm_group_anchor, "off")
        name = "PRM_GROUP_ANCHOR"
        for env, want in (({}, "off"), ({name: "on"}, "on"), ({name: "yes"}, "on"), ({name: "0"}, "off"),
                          ({name: "OFF"}, "off")):
            with patch.dict(os.environ, env, clear=True):
                self.assertEqual(load_config().prm_group_anchor, want, env)
        _validate_config({"prm_group_anchor": "on"})
        with self.assertRaises(RuntimeError) as ctx:
            _validate_config({"prm_group_anchor": "maybe"})
        self.assertIn("PRM_GROUP_ANCHOR must be off or on", str(ctx.exception))

    def test_staff_chat_is_off_by_default_and_only_off_or_on(self):
        """PRM_STAFF_CHAT (对接人的私聊), 2026-12-02: off by default, the usual yes / no spellings, anything else refused (on
        without PRM_GROUP_HER_SIDE is not refused: it only does nothing)."""
        from src.config import BotConfig, _validate_config, load_config

        self.assertEqual(BotConfig().prm_staff_chat, "off")
        name = "PRM_STAFF_CHAT"
        for env, want in (({}, "off"), ({name: "on"}, "on"), ({name: "yes"}, "on"), ({name: "0"}, "off"),
                          ({name: "OFF"}, "off")):
            with patch.dict(os.environ, env, clear=True):
                self.assertEqual(load_config().prm_staff_chat, want, env)
        _validate_config({"prm_staff_chat": "on"})
        with self.assertRaises(RuntimeError) as ctx:
            _validate_config({"prm_staff_chat": "maybe"})
        self.assertIn("PRM_STAFF_CHAT must be off or on", str(ctx.exception))

    def test_groups_auto_all_is_off_by_default_and_only_off_or_on(self):
        """PRM_GROUPS_AUTO_ALL (没有登记达人的群也自己接手), 2026-11-18: off by default, the usual yes / no spellings, anything
        else refused (on without PRM_GROUPS_AUTO_LINK or PRM_GROUP_HER_SIDE is not refused: it only does nothing, the
        setting and the log say why)."""
        from src.config import BotConfig, _validate_config, load_config

        self.assertEqual(BotConfig().prm_groups_auto_all, "off")
        name = "PRM_GROUPS_AUTO_ALL"
        for env, want in (({}, "off"), ({name: "on"}, "on"), ({name: "yes"}, "on"), ({name: "0"}, "off"),
                          ({name: "OFF"}, "off")):
            with patch.dict(os.environ, env, clear=True):
                self.assertEqual(load_config().prm_groups_auto_all, want, env)
        _validate_config({"prm_groups_auto_all": "on"})
        _validate_config({"prm_groups_auto_all": "on", "prm_groups_auto_link": "off", "prm_group_her_side": "off"})
        with self.assertRaises(RuntimeError) as ctx:
            _validate_config({"prm_groups_auto_all": "maybe"})
        self.assertIn("PRM_GROUPS_AUTO_ALL must be off or on", str(ctx.exception))

    def test_wechat_alerts_is_off_by_default_and_only_off_or_on(self):
        """PRM_WECHAT_ALERTS (掉线提醒), 2026-11-19: off by default, the usual yes / no spellings, anything else refused."""
        from src.config import BotConfig, _validate_config, load_config

        self.assertEqual(BotConfig().prm_wechat_alerts, "off")
        name = "PRM_WECHAT_ALERTS"
        for env, want in (({}, "off"), ({name: "on"}, "on"), ({name: "yes"}, "on"), ({name: "0"}, "off"),
                          ({name: "OFF"}, "off")):
            with patch.dict(os.environ, env, clear=True):
                self.assertEqual(load_config().prm_wechat_alerts, want, env)
        _validate_config({"prm_wechat_alerts": "on"})
        _validate_config({"prm_wechat_alerts": "off"})
        with self.assertRaises(RuntimeError) as ctx:
            _validate_config({"prm_wechat_alerts": "maybe"})
        self.assertIn("PRM_WECHAT_ALERTS must be off or on", str(ctx.exception))

    def test_picture_text_is_off_by_default_and_only_off_or_on(self):
        """PRM_PICTURE_TEXT (认出图片里的字给起草用), 2026-11-23: off by default, the usual yes / no spellings, anything else
        refused."""
        from src.config import BotConfig, _validate_config, load_config

        self.assertEqual(BotConfig().prm_picture_text, "off")
        name = "PRM_PICTURE_TEXT"
        for env, want in (({}, "off"), ({name: "on"}, "on"), ({name: "yes"}, "on"), ({name: "0"}, "off"),
                          ({name: "OFF"}, "off")):
            with patch.dict(os.environ, env, clear=True):
                self.assertEqual(load_config().prm_picture_text, want, env)
        _validate_config({"prm_picture_text": "on"})
        _validate_config({"prm_picture_text": "off"})
        with self.assertRaises(RuntimeError) as ctx:
            _validate_config({"prm_picture_text": "maybe"})
        self.assertIn("PRM_PICTURE_TEXT must be off or on", str(ctx.exception))

    def test_record_pictures_is_off_by_default_and_only_off_or_on(self):
        """PRM_RECORD_PICTURES (聊天记录里的图也交给起草), 2026-11-23: off by default, the usual yes / no spellings, anything
        else refused."""
        from src.config import BotConfig, _validate_config, load_config

        self.assertEqual(BotConfig().prm_record_pictures, "off")
        name = "PRM_RECORD_PICTURES"
        for env, want in (({}, "off"), ({name: "on"}, "on"), ({name: "yes"}, "on"), ({name: "0"}, "off"),
                          ({name: "OFF"}, "off")):
            with patch.dict(os.environ, env, clear=True):
                self.assertEqual(load_config().prm_record_pictures, want, env)
        _validate_config({"prm_record_pictures": "on"})
        _validate_config({"prm_record_pictures": "off"})
        with self.assertRaises(RuntimeError) as ctx:
            _validate_config({"prm_record_pictures": "maybe"})
        self.assertIn("PRM_RECORD_PICTURES must be off or on", str(ctx.exception))

    def test_card_waybill_is_off_by_default_and_only_off_or_on(self):
        """PRM_CARD_WAYBILL (卡片上的运单号), 2026-11-27: off by default, the usual yes / no spellings, anything else refused;
        the Mac's edge side never has it on (src/prm/card_waybill.py ``switch_on``)."""
        from types import SimpleNamespace

        from src.config import BotConfig, _validate_config, load_config
        from src.prm.card_waybill import switch_on

        self.assertEqual(BotConfig().prm_card_waybill, "off")
        name = "PRM_CARD_WAYBILL"
        for env, want in (({}, "off"), ({name: "on"}, "on"), ({name: "yes"}, "on"), ({name: "0"}, "off"),
                          ({name: "OFF"}, "off")):
            with patch.dict(os.environ, env, clear=True):
                self.assertEqual(load_config().prm_card_waybill, want, env)
        _validate_config({"prm_card_waybill": "on"})
        _validate_config({"prm_card_waybill": "off"})
        with self.assertRaises(RuntimeError) as ctx:
            _validate_config({"prm_card_waybill": "maybe"})
        self.assertIn("PRM_CARD_WAYBILL must be off or on", str(ctx.exception))
        self.assertTrue(switch_on(BotConfig(prm_card_waybill="on")))
        self.assertFalse(switch_on(BotConfig(prm_card_waybill="on", wechat_backend="edge")))
        self.assertFalse(switch_on(BotConfig()) or switch_on(SimpleNamespace()))

    def test_open_pictures_is_off_by_default_and_only_off_or_on(self):
        """PRM_OPEN_PICTURES (窗口里点开没下载的图), 2026-12-03: off by default, the usual yes / no spellings, anything else
        refused; the Mac's edge side never has it on (src/prm/open_pictures.py ``switch_on``)."""
        from types import SimpleNamespace

        from src.config import BotConfig, _validate_config, load_config
        from src.prm.open_pictures import switch_on

        self.assertEqual(BotConfig().prm_open_pictures, "off")
        name = "PRM_OPEN_PICTURES"
        for env, want in (({}, "off"), ({name: "on"}, "on"), ({name: "yes"}, "on"), ({name: "0"}, "off")):
            with patch.dict(os.environ, env, clear=True):
                self.assertEqual(load_config().prm_open_pictures, want, env)
        _validate_config({"prm_open_pictures": "on"})
        with self.assertRaises(RuntimeError) as ctx:
            _validate_config({"prm_open_pictures": "maybe"})
        self.assertIn("PRM_OPEN_PICTURES must be off or on", str(ctx.exception))
        self.assertTrue(switch_on(BotConfig(prm_open_pictures="on")))
        self.assertFalse(switch_on(BotConfig(prm_open_pictures="on", wechat_backend="edge")))
        self.assertFalse(switch_on(BotConfig()) or switch_on(SimpleNamespace()))

    def test_picture_fetch_is_off_by_default_and_only_off_or_on(self):
        """PRM_PICTURE_FETCH (取图排队), 2026-12-08: off by default, the usual yes / no spellings, anything else refused;
        on only with the copilot on Windows, never the Mac's edge side (src/prm/picture_fetch.py ``switch_on``)."""
        from types import SimpleNamespace

        from src.config import BotConfig, _validate_config, load_config
        from src.prm.picture_fetch import switch_on

        self.assertEqual(BotConfig().prm_picture_fetch, "off")
        name = "PRM_PICTURE_FETCH"
        for env, want in (({}, "off"), ({name: "on"}, "on"), ({name: "yes"}, "on"), ({name: "0"}, "off")):
            with patch.dict(os.environ, env, clear=True):
                self.assertEqual(load_config().prm_picture_fetch, want, env)
        _validate_config({"prm_picture_fetch": "on"})
        with self.assertRaises(RuntimeError) as ctx:
            _validate_config({"prm_picture_fetch": "maybe"})
        self.assertIn("PRM_PICTURE_FETCH must be off or on", str(ctx.exception))
        self.assertTrue(switch_on(BotConfig(prm_picture_fetch="on", prm_copilot="on")))
        self.assertFalse(switch_on(BotConfig(prm_picture_fetch="on", prm_copilot="on", wechat_backend="edge")))
        self.assertFalse(switch_on(BotConfig(prm_picture_fetch="on")))                 # (the copilot off)
        self.assertFalse(switch_on(BotConfig(prm_copilot="on")) or switch_on(SimpleNamespace()))

    def test_group_auto_name_is_off_by_default_and_its_template_holds_her_name_once(self):
        """PRM_GROUP_AUTO_NAME / PRM_GROUP_NAME_TEMPLATE (新群自动起名), 2026-12-03: off by default; the template
        「{品牌}&{称呼}」 by default (unset or empty), {称呼} once, {品牌} at most once, at most 10 other characters."""
        from src.config import BotConfig, _validate_config, load_config

        self.assertEqual((BotConfig().prm_group_auto_name, BotConfig().prm_group_name_template), ("off", "{品牌}&{称呼}"))
        for env, want in (({}, ("off", "{品牌}&{称呼}")), ({"PRM_GROUP_AUTO_NAME": "yes"}, ("on", "{品牌}&{称呼}")),
                          ({"PRM_GROUP_NAME_TEMPLATE": " "}, ("off", "{品牌}&{称呼}")),
                          ({"PRM_GROUP_NAME_TEMPLATE": "{称呼}合作群"}, ("off", "{称呼}合作群"))):
            with patch.dict(os.environ, env, clear=True):
                got = load_config()
                self.assertEqual((got.prm_group_auto_name, got.prm_group_name_template), want, env)
        for good in ("{品牌}&{称呼}", "{称呼}", "{称呼}合作群", "{品牌}·{称呼}专属群", ""):
            _validate_config({"prm_group_auto_name": "on", "prm_group_name_template": good})
        for bad in ("{品牌}", "{称呼}{称呼}", "{品牌}{品牌}{称呼}", "{称呼}{昵称}", "{称呼}这是一个很长很长的后缀啊"):
            with self.assertRaises(RuntimeError) as ctx:
                _validate_config({"prm_group_auto_name": "on", "prm_group_name_template": bad})
            self.assertIn("PRM_GROUP_NAME_TEMPLATE must hold {称呼} once", str(ctx.exception))
            _validate_config({"prm_group_name_template": bad})       # (the switch off: a typo never stops the bot)
        with self.assertRaises(RuntimeError) as ctx:
            _validate_config({"prm_group_auto_name": "maybe"})
        self.assertIn("PRM_GROUP_AUTO_NAME must be off or on", str(ctx.exception))

    def test_ship_each_package_is_off_by_default_and_only_off_or_on(self):
        """PRM_SHIP_EACH_PACKAGE (分包的单号一包一包告诉达人), 2026-12-01: off by default, the usual yes / no spellings, anything
        else refused (a config object without it is off: tests/test_prm_ship_each_package.py)."""
        from src.config import BotConfig, _validate_config, load_config

        self.assertEqual(BotConfig().prm_ship_each_package, "off")
        name = "PRM_SHIP_EACH_PACKAGE"
        for env, want in (({}, "off"), ({name: "on"}, "on"), ({name: "yes"}, "on"), ({name: "0"}, "off"),
                          ({name: "OFF"}, "off")):
            with patch.dict(os.environ, env, clear=True):
                self.assertEqual(load_config().prm_ship_each_package, want, env)
        _validate_config({"prm_ship_each_package": "on"})
        _validate_config({"prm_ship_each_package": "off"})
        with self.assertRaises(RuntimeError) as ctx:
            _validate_config({"prm_ship_each_package": "maybe"})
        self.assertIn("PRM_SHIP_EACH_PACKAGE must be off or on", str(ctx.exception))

    def test_task_words_is_off_by_default_and_takes_on_or_off_only(self):
        """PRM_TASK_WORDS (「做事」：管理员说大白话改任务, 2026-12-01): off by default, the usual yes / no spellings, anything
        else refused (only meaningful with PRM_TASKS shadow / on: tests/test_prm_task_words.py)."""
        from src.config import BotConfig, _validate_config, load_config

        self.assertEqual(BotConfig().prm_task_words, "off")
        for env, want in (({}, "off"), ({"PRM_TASK_WORDS": "on"}, "on"), ({"PRM_TASK_WORDS": "yes"}, "on"),
                          ({"PRM_TASK_WORDS": "0"}, "off"), ({"PRM_TASK_WORDS": ""}, "off")):
            with patch.dict(os.environ, env, clear=True):
                self.assertEqual(load_config().prm_task_words, want, env)
        _validate_config({"prm_task_words": "on"})
        _validate_config({"prm_task_words": "off"})
        with self.assertRaises(RuntimeError) as ctx:
            _validate_config({"prm_task_words": "maybe"})
        self.assertIn("PRM_TASK_WORDS must be off or on", str(ctx.exception))

    def test_platform_generic_is_off_by_default_and_takes_on_or_off_only(self):
        """PRM_PLATFORM_GENERIC (万能工具, 2026-12-03): off by default, the usual yes / no spellings, anything else refused
        (tests/test_prm_platform_generic_flow.py)."""
        from src.config import BotConfig, _validate_config, load_config

        self.assertEqual(BotConfig().prm_platform_generic, "off")
        for env, want in (({}, "off"), ({"PRM_PLATFORM_GENERIC": "on"}, "on"), ({"PRM_PLATFORM_GENERIC": "yes"}, "on"),
                          ({"PRM_PLATFORM_GENERIC": "0"}, "off"), ({"PRM_PLATFORM_GENERIC": ""}, "off")):
            with patch.dict(os.environ, env, clear=True):
                self.assertEqual(load_config().prm_platform_generic, want, env)
        _validate_config({"prm_platform_generic": "on"})
        with self.assertRaises(RuntimeError) as ctx:
            _validate_config({"prm_platform_generic": "maybe"})
        self.assertIn("PRM_PLATFORM_GENERIC must be off or on", str(ctx.exception))

    def test_plan_is_off_by_default_takes_shadow_and_on(self):
        """PRM_PLAN (大脑试运行, 2026-12-01; 「on」 大脑正式版, 2026-12-02): off by default, shadow the trial, on the binding
        plan; anything else refused (tests/test_prm_plan.py, tests/test_prm_plan_on.py)."""
        from src.config import BotConfig, _validate_config, load_config

        self.assertEqual(BotConfig().prm_plan, "off")
        for env, want in (({}, "off"), ({"PRM_PLAN": "shadow"}, "shadow"), ({"PRM_PLAN": "Shadow"}, "shadow"),
                          ({"PRM_PLAN": "0"}, "off"), ({"PRM_PLAN": ""}, "off"), ({"PRM_PLAN": "on"}, "on"),
                          ({"PRM_PLAN": "ON"}, "on"), ({"PRM_PLAN": "yes"}, "on")):
            with patch.dict(os.environ, env, clear=True):
                self.assertEqual(load_config().prm_plan, want, env)
        _validate_config({"prm_plan": "off"})
        _validate_config({"prm_plan": "shadow"})
        _validate_config({"prm_plan": "on"})
        with self.assertRaises(RuntimeError) as ctx:
            _validate_config({"prm_plan": "maybe"})
        self.assertIn("PRM_PLAN must be off, shadow or on, got maybe", str(ctx.exception))
        self.assertNotIn("这一版只有", str(ctx.exception))

    def test_followup_daily_is_off_by_default_its_time_a_morning_one(self):
        """PRM_FOLLOWUP_DAILY (到样跟进名单, 2026-12-01): off by default, the usual yes / no spellings, anything else
        refused; PRM_FOLLOWUP_DAILY_AT 09:30 by default (empty too), HH:MM from 05:00 to 11:59 only (a config object
        without them: off, 09:30: tests/test_prm_followup_daily.py)."""
        from src.config import BotConfig, _validate_config, load_config

        config = BotConfig()
        self.assertEqual((config.prm_followup_daily, config.prm_followup_daily_at), ("off", "09:30"))
        for env, want in (({}, ("off", "09:30")), ({"PRM_FOLLOWUP_DAILY": "on"}, ("on", "09:30")),
                          ({"PRM_FOLLOWUP_DAILY": "yes", "PRM_FOLLOWUP_DAILY_AT": " 08:15 "}, ("on", "08:15")),
                          ({"PRM_FOLLOWUP_DAILY": "0", "PRM_FOLLOWUP_DAILY_AT": ""}, ("off", "09:30"))):
            with patch.dict(os.environ, env, clear=True):
                loaded = load_config()
                self.assertEqual((loaded.prm_followup_daily, loaded.prm_followup_daily_at), want, env)
        for good in ({"prm_followup_daily": "on"}, {"prm_followup_daily": "off"}, {"prm_followup_daily_at": "05:00"},
                     {"prm_followup_daily_at": "11:59"}, {"prm_followup_daily_at": "7:30"}, {"prm_followup_daily_at": ""}):
            _validate_config(good)
        with self.assertRaises(RuntimeError) as ctx:
            _validate_config({"prm_followup_daily": "maybe"})
        self.assertIn("PRM_FOLLOWUP_DAILY must be off or on", str(ctx.exception))
        for bad in ("04:59", "12:00", "18:00", "09:60", "9", "09:30-10:00", "nine"):
            with self.assertRaises(RuntimeError) as ctx:
                _validate_config({"prm_followup_daily_at": bad})
            self.assertIn("PRM_FOLLOWUP_DAILY_AT must be HH:MM between 05:00 and 11:59", str(ctx.exception))

    def test_group_keep_copilot_is_off_by_default_and_only_off_or_on(self):
        """PRM_GROUP_KEEP_COPILOT (群里亲手回话不转人工接管), 2026-11-17: off by default, the usual yes / no spellings, anything
        else refused."""
        from src.config import BotConfig, _validate_config, load_config

        self.assertEqual(BotConfig().prm_group_keep_copilot, "off")
        name = "PRM_GROUP_KEEP_COPILOT"
        for env, want in (({}, "off"), ({name: "on"}, "on"), ({name: "yes"}, "on"), ({name: "0"}, "off"),
                          ({name: "OFF"}, "off")):
            with patch.dict(os.environ, env, clear=True):
                self.assertEqual(load_config().prm_group_keep_copilot, want, env)
        _validate_config({"prm_group_keep_copilot": "on"})
        _validate_config({"prm_group_keep_copilot": "off"})
        with self.assertRaises(RuntimeError) as ctx:
            _validate_config({"prm_group_keep_copilot": "maybe"})
        self.assertIn("PRM_GROUP_KEEP_COPILOT must be off or on", str(ctx.exception))

    def test_takeover_tell_is_off_by_default_and_only_off_or_on(self):
        """PRM_TAKEOVER_TELL (人工接管期间她说话时提醒管理员), 2026-11-24: off by default, the usual yes / no spellings, anything
        else refused; never on the Mac's edge side (src/prm/takeover_tell.py ``switch_on``)."""
        from types import SimpleNamespace

        from src.config import BotConfig, _validate_config, load_config
        from src.prm.takeover_tell import switch_on

        self.assertEqual(BotConfig().prm_takeover_tell, "off")
        name = "PRM_TAKEOVER_TELL"
        for env, want in (({}, "off"), ({name: "on"}, "on"), ({name: "yes"}, "on"), ({name: "0"}, "off"),
                          ({name: "OFF"}, "off")):
            with patch.dict(os.environ, env, clear=True):
                self.assertEqual(load_config().prm_takeover_tell, want, env)
        _validate_config({"prm_takeover_tell": "on"})
        _validate_config({"prm_takeover_tell": "off"})
        with self.assertRaises(RuntimeError) as ctx:
            _validate_config({"prm_takeover_tell": "maybe"})
        self.assertIn("PRM_TAKEOVER_TELL must be off or on", str(ctx.exception))
        self.assertTrue(switch_on(SimpleNamespace(prm_takeover_tell="on")))
        self.assertFalse(switch_on(SimpleNamespace(prm_takeover_tell="on", wechat_backend="edge")))
        self.assertFalse(switch_on(SimpleNamespace(prm_takeover_tell="off")))
        self.assertFalse(switch_on(SimpleNamespace()))                  # (a config object without it: off)

    def test_boss_at_tell_is_off_by_default_and_its_minutes_2_to_120(self):
        """PRM_BOSS_AT_TELL (老板在群里 @ 我们没人管时提醒管理员), 2026-11-25: off by default, the usual yes / no spellings,
        anything else refused; PRM_BOSS_AT_TELL_MIN 10 by default, 2-120; never on the Mac's edge side
        (src/prm/boss_at_tell.py ``switch_on``)."""
        from types import SimpleNamespace

        from src.config import BotConfig, _validate_config, load_config
        from src.prm.boss_at_tell import minutes_of, switch_on

        self.assertEqual((BotConfig().prm_boss_at_tell, BotConfig().prm_boss_at_tell_min), ("off", 10))
        name = "PRM_BOSS_AT_TELL"
        for env, want in (({}, ("off", 10)), ({name: "on"}, ("on", 10)), ({name: "yes", f"{name}_MIN": "5"}, ("on", 5)),
                          ({name: "0"}, ("off", 10)), ({name: "OFF", f"{name}_MIN": "120"}, ("off", 120))):
            with patch.dict(os.environ, env, clear=True):
                config = load_config()
                self.assertEqual((config.prm_boss_at_tell, config.prm_boss_at_tell_min), want, env)
        _validate_config({"prm_boss_at_tell": "on", "prm_boss_at_tell_min": 2})
        _validate_config({"prm_boss_at_tell": "off", "prm_boss_at_tell_min": 120})
        with self.assertRaises(RuntimeError) as ctx:
            _validate_config({"prm_boss_at_tell": "maybe"})
        self.assertIn("PRM_BOSS_AT_TELL must be off or on", str(ctx.exception))
        for bad in (1, 121, 0):
            with self.assertRaises(RuntimeError) as ctx:
                _validate_config({"prm_boss_at_tell_min": bad})
            self.assertIn("PRM_BOSS_AT_TELL_MIN must be between 2 and 120 minutes", str(ctx.exception))
        self.assertTrue(switch_on(SimpleNamespace(prm_boss_at_tell="on")))
        self.assertFalse(switch_on(SimpleNamespace(prm_boss_at_tell="on", wechat_backend="edge")))
        self.assertFalse(switch_on(SimpleNamespace()))                  # (a config object without it: off)
        self.assertEqual(minutes_of(SimpleNamespace(prm_boss_at_tell_min=7)), 7)

    def test_account_find_is_off_by_default_on_or_off_and_never_on_the_edge_side(self):
        """PRM_ACCOUNT_FIND (达人的平台号自己找, 2026-11-26): off by default, on / off (yes / 1 read as on), anything else
        refused; never on the Mac's edge side, nor without the copilot (src/prm/account_find.py ``switch_on``)."""
        from types import SimpleNamespace

        from src.config import BotConfig, _validate_config, load_config
        from src.prm.account_find import switch_on

        self.assertEqual(BotConfig().prm_account_find, "off")
        for env, want in (({}, "off"), ({"PRM_ACCOUNT_FIND": "on"}, "on"), ({"PRM_ACCOUNT_FIND": "yes"}, "on"),
                          ({"PRM_ACCOUNT_FIND": "0"}, "off")):
            with patch.dict(os.environ, env, clear=True):
                self.assertEqual(load_config().prm_account_find, want, env)
        _validate_config({"prm_account_find": "on"})
        with self.assertRaises(RuntimeError) as ctx:
            _validate_config({"prm_account_find": "maybe"})
        self.assertIn("PRM_ACCOUNT_FIND must be off or on", str(ctx.exception))
        self.assertTrue(switch_on(SimpleNamespace(prm_account_find="on")))
        self.assertFalse(switch_on(SimpleNamespace(prm_account_find="on", wechat_backend="edge")))
        self.assertFalse(switch_on(SimpleNamespace(prm_account_find="on", prm_copilot="off")))
        self.assertFalse(switch_on(SimpleNamespace()))                  # (a config object without it: off)

    def test_link_resolve_is_off_by_default_on_or_off_and_only_on_the_wcdb_backend(self):
        """PRM_LINK_RESOLVE (主页短链接认号, 2026-12-02; part of PRM_ACCOUNT_FIND): off by default, on / off (yes / 1 read
        as on), anything else refused; only on the WCDB backend (src/prm/link_resolve.py ``switch_on``), and nothing of it
        without PRM_ACCOUNT_FIND (src/prm/account_find.py makes no resolver then)."""
        from types import SimpleNamespace

        from src.config import BotConfig, _validate_config, load_config
        from src.prm.link_resolve import switch_on

        self.assertEqual(BotConfig().prm_link_resolve, "off")
        for env, want in (({}, "off"), ({"PRM_LINK_RESOLVE": "on"}, "on"), ({"PRM_LINK_RESOLVE": "yes"}, "on"),
                          ({"PRM_LINK_RESOLVE": "0"}, "off")):
            with patch.dict(os.environ, env, clear=True):
                self.assertEqual(load_config().prm_link_resolve, want, env)
        _validate_config({"prm_link_resolve": "on"})
        with self.assertRaises(RuntimeError) as ctx:
            _validate_config({"prm_link_resolve": "maybe"})
        self.assertIn("PRM_LINK_RESOLVE must be off or on", str(ctx.exception))
        self.assertTrue(switch_on(SimpleNamespace(prm_link_resolve="on")))
        self.assertTrue(switch_on(SimpleNamespace(prm_link_resolve="on", wechat_backend="wcdb")))
        self.assertFalse(switch_on(SimpleNamespace(prm_link_resolve="on", wechat_backend="edge")))
        self.assertFalse(switch_on(SimpleNamespace(prm_link_resolve="on", wechat_backend="mac")))
        self.assertFalse(switch_on(SimpleNamespace()))                  # (a config object without it: off)

    def test_account_card_is_off_by_default_on_or_off_and_never_on_the_edge_side(self):
        """PRM_ACCOUNT_CARD (达人资料卡 · 平台号, 2026-12-02): off by default, on / off (yes / 1 read as on), anything else
        refused; never on the Mac's edge side, nor without the copilot (src/prm/account_card.py ``switch_on``)."""
        from types import SimpleNamespace

        from src.config import BotConfig, _validate_config, load_config
        from src.prm.account_card import switch_on

        self.assertEqual(BotConfig().prm_account_card, "off")
        for env, want in (({}, "off"), ({"PRM_ACCOUNT_CARD": "on"}, "on"), ({"PRM_ACCOUNT_CARD": "yes"}, "on"),
                          ({"PRM_ACCOUNT_CARD": "0"}, "off")):
            with patch.dict(os.environ, env, clear=True):
                self.assertEqual(load_config().prm_account_card, want, env)
        _validate_config({"prm_account_card": "on"})
        with self.assertRaises(RuntimeError) as ctx:
            _validate_config({"prm_account_card": "maybe"})
        self.assertIn("PRM_ACCOUNT_CARD must be off or on", str(ctx.exception))
        self.assertTrue(switch_on(SimpleNamespace(prm_account_card="on")))
        self.assertFalse(switch_on(SimpleNamespace(prm_account_card="on", wechat_backend="edge")))
        self.assertFalse(switch_on(SimpleNamespace(prm_account_card="on", prm_copilot="off")))
        self.assertFalse(switch_on(SimpleNamespace()))                  # (a config object without it: off)

    def test_owed_tell_is_off_by_default_its_minutes_5_to_240_and_again_0_or_30_to_720(self):
        """PRM_OWED_TELL (说了「稍等」以后没下文时提醒管理员), 2026-11-25: off by default, the usual yes / no spellings,
        anything else refused; PRM_OWED_TELL_MIN 20 by default, 5-240; PRM_OWED_TELL_AGAIN_MIN 120 by default, 0 (no
        second line) or 30-720; never on the Mac's edge side (src/prm/owed_tell.py ``switch_on``)."""
        from types import SimpleNamespace

        from src.config import BotConfig, _validate_config, load_config
        from src.prm.owed_tell import again_of, minutes_of, switch_on

        config = BotConfig()
        self.assertEqual((config.prm_owed_tell, config.prm_owed_tell_min, config.prm_owed_tell_again_min),
                         ("off", 20, 120))
        name = "PRM_OWED_TELL"
        for env, want in (({}, ("off", 20, 120)), ({name: "on"}, ("on", 20, 120)),
                          ({name: "yes", f"{name}_MIN": "5", f"{name}_AGAIN_MIN": "0"}, ("on", 5, 0)),
                          ({name: "0", f"{name}_AGAIN_MIN": "720"}, ("off", 20, 720))):
            with patch.dict(os.environ, env, clear=True):
                loaded = load_config()
                self.assertEqual((loaded.prm_owed_tell, loaded.prm_owed_tell_min, loaded.prm_owed_tell_again_min),
                                 want, env)
        _validate_config({"prm_owed_tell": "on", "prm_owed_tell_min": 5, "prm_owed_tell_again_min": 0})
        _validate_config({"prm_owed_tell": "off", "prm_owed_tell_min": 240, "prm_owed_tell_again_min": 30})
        with self.assertRaises(RuntimeError) as ctx:
            _validate_config({"prm_owed_tell": "maybe"})
        self.assertIn("PRM_OWED_TELL must be off or on", str(ctx.exception))
        for bad in (4, 241, 0):
            with self.assertRaises(RuntimeError) as ctx:
                _validate_config({"prm_owed_tell_min": bad})
            self.assertIn("PRM_OWED_TELL_MIN must be between 5 and 240 minutes", str(ctx.exception))
        for bad in (1, 29, 721, -5):
            with self.assertRaises(RuntimeError) as ctx:
                _validate_config({"prm_owed_tell_again_min": bad})
            self.assertIn("PRM_OWED_TELL_AGAIN_MIN must be 0 (no second line) or between 30 and 720 minutes",
                          str(ctx.exception))
        self.assertTrue(switch_on(SimpleNamespace(prm_owed_tell="on")))
        self.assertFalse(switch_on(SimpleNamespace(prm_owed_tell="on", wechat_backend="edge")))
        self.assertFalse(switch_on(SimpleNamespace()))                  # (a config object without it: off)
        self.assertEqual((minutes_of(SimpleNamespace(prm_owed_tell_min=7)), again_of(SimpleNamespace())), (7, 120))
        # PRM_OWED_TELL_QUIET: 23:00-08:00 by default, set empty = never held, HH:MM-HH:MM or refused
        self.assertEqual(BotConfig().prm_owed_tell_quiet, "23:00-08:00")
        for env, want in (({}, "23:00-08:00"), ({"PRM_OWED_TELL_QUIET": ""}, ""),
                          ({"PRM_OWED_TELL_QUIET": " 22:00-07:00 "}, "22:00-07:00")):
            with patch.dict(os.environ, env, clear=True):
                self.assertEqual(load_config().prm_owed_tell_quiet, want, env)
        _validate_config({"prm_owed_tell_quiet": ""})
        _validate_config({"prm_owed_tell_quiet": "00:00-06:00"})
        for bad in ("23:00", "25:00-08:00", "08:00-08:00", "nonsense"):
            with self.assertRaises(RuntimeError) as ctx:
                _validate_config({"prm_owed_tell_quiet": bad})
            self.assertIn("PRM_OWED_TELL_QUIET must be HH:MM-HH:MM", str(ctx.exception))

    def test_auto_mode_groups_is_off_by_default_and_only_off_or_on(self):
        """PRM_AUTO_MODE_GROUPS (自动模式也管群里的话和她那边的人), 2026-11-23: off by default, the usual yes / no spellings,
        anything else refused (on without PRM_GROUPS_REVIEW or PRM_GROUP_HER_SIDE is not refused: it only lifts nothing)."""
        from src.config import BotConfig, _validate_config, load_config

        self.assertEqual(BotConfig().prm_auto_mode_groups, "off")
        name = "PRM_AUTO_MODE_GROUPS"
        for env, want in (({}, "off"), ({name: "on"}, "on"), ({name: "yes"}, "on"), ({name: "0"}, "off"),
                          ({name: "OFF"}, "off")):
            with patch.dict(os.environ, env, clear=True):
                self.assertEqual(load_config().prm_auto_mode_groups, want, env)
        _validate_config({"prm_auto_mode_groups": "on"})
        _validate_config({"prm_auto_mode_groups": "on", "prm_groups_review": "off", "prm_group_her_side": "off"})
        with self.assertRaises(RuntimeError) as ctx:
            _validate_config({"prm_auto_mode_groups": "maybe"})
        self.assertIn("PRM_AUTO_MODE_GROUPS must be off or on", str(ctx.exception))

    def test_boss_asks_is_off_by_default_and_its_ack_is_a_short_line_or_none(self):
        """PRM_BOSS_ASKS (老板在群里 @ 我们交代的事), 2026-11-23: off by default, the usual yes / no spellings, anything else
        refused; PRM_BOSS_ASK_ACK 「好的稍等」 by default, spaces folded, empty = no ack at all (never the default then),
        more than 30 characters refused on its own name."""
        from src.config import BotConfig, _validate_config, load_config

        self.assertEqual((BotConfig().prm_boss_asks, BotConfig().prm_boss_ask_ack), ("off", "好的稍等"))
        name = "PRM_BOSS_ASKS"
        for env, want in (({}, "off"), ({name: "on"}, "on"), ({name: "yes"}, "on"), ({name: "0"}, "off"),
                          ({name: "OFF"}, "off")):
            with patch.dict(os.environ, env, clear=True):
                self.assertEqual(load_config().prm_boss_asks, want, env)
        for env, want in (({}, "好的稍等"), ({"PRM_BOSS_ASK_ACK": ""}, ""), ({"PRM_BOSS_ASK_ACK": "   "}, ""),
                          ({"PRM_BOSS_ASK_ACK": " 收到  老师稍等 "}, "收到 老师稍等"), ({"PRM_BOSS_ASK_ACK": "好" * 30}, "好" * 30)):
            with patch.dict(os.environ, env, clear=True):
                self.assertEqual(load_config().prm_boss_ask_ack, want, env)
        _validate_config({"prm_boss_asks": "on", "prm_boss_ask_ack": ""})
        _validate_config({"prm_boss_asks": "off", "prm_boss_ask_ack": "好" * 30})
        with self.assertRaises(RuntimeError) as ctx:
            _validate_config({"prm_boss_asks": "maybe"})
        self.assertIn("PRM_BOSS_ASKS must be off or on", str(ctx.exception))
        with self.assertRaises(RuntimeError) as ctx:
            _validate_config({"prm_boss_ask_ack": "好" * 31})
        self.assertIn("PRM_BOSS_ASK_ACK must be at most 30 characters", str(ctx.exception))
        with patch.dict(os.environ, {"PRM_BOSS_ASK_ACK": "好" * 31}, clear=True), self.assertRaises(RuntimeError):
            load_config()

    def test_boss_dm_is_off_by_default_and_its_ack_at_most_30_characters(self):
        """PRM_BOSS_DM (老板私聊交代的事, 2026-11-25): off by default, the usual yes / no spellings, anything else refused;
        PRM_BOSS_DM_ACK 「好的老板」 by default, white space folded, empty allowed (none), over 30 characters refused."""
        from src.config import BotConfig, _validate_config, load_config

        self.assertEqual((BotConfig().prm_boss_dm, BotConfig().prm_boss_dm_ack), ("off", "好的老板"))
        name = "PRM_BOSS_DM"
        for env, want in (({}, "off"), ({name: "on"}, "on"), ({name: "yes"}, "on"), ({name: "0"}, "off")):
            with patch.dict(os.environ, env, clear=True):
                self.assertEqual(load_config().prm_boss_dm, want, env)
        with patch.dict(os.environ, {"PRM_BOSS_DM_ACK": "  收到   老板 "}, clear=True):
            self.assertEqual(load_config().prm_boss_dm_ack, "收到 老板")
        with patch.dict(os.environ, {"PRM_BOSS_DM_ACK": ""}, clear=True):
            self.assertEqual(load_config().prm_boss_dm_ack, "")
        with patch.dict(os.environ, {"PRM_BOSS_DM_ACK": "好" * 31}, clear=True), self.assertRaises(RuntimeError):
            load_config()
        _validate_config({"prm_boss_dm": "on", "prm_boss_dm_ack": "好" * 30})
        with self.assertRaises(RuntimeError) as ctx:
            _validate_config({"prm_boss_dm": "maybe"})
        self.assertIn("PRM_BOSS_DM must be off or on", str(ctx.exception))

    def test_boss_premise_is_off_by_default_and_only_off_or_on(self):
        """PRM_BOSS_PREMISE (老板私聊转来的聊天记录也算前提), 2026-11-23: off by default, the usual yes / no spellings, anything
        else refused."""
        from src.config import BotConfig, _validate_config, load_config

        self.assertEqual(BotConfig().prm_boss_premise, "off")
        name = "PRM_BOSS_PREMISE"
        for env, want in (({}, "off"), ({name: "on"}, "on"), ({name: "yes"}, "on"), ({name: "0"}, "off"),
                          ({name: "OFF"}, "off")):
            with patch.dict(os.environ, env, clear=True):
                self.assertEqual(load_config().prm_boss_premise, want, env)
        _validate_config({"prm_boss_premise": "on"})
        with self.assertRaises(RuntimeError) as ctx:
            _validate_config({"prm_boss_premise": "maybe"})
        self.assertIn("PRM_BOSS_PREMISE must be off or on", str(ctx.exception))

    def test_the_wechat_switches_of_friend_adds_and_boss_groups_are_off_by_default_and_only_off_or_on(self):
        """PRM_FRIEND_ADD_AUTO_LINK, PRM_FRIEND_ADD_WECHAT (加微信在微信里) and PRM_GROUPS_WECHAT_PICK (老板拉的群在微信里选),
        2026-11-16: off by default, the usual yes / no spellings, anything else refused; on without PRM_FRIEND_ADD /
        PRM_BOSS_GROUPS (or ADMIN_WXID) is not refused: they only do nothing then (``friend_adds.wechat_switches``)."""
        from src.config import BotConfig, _validate_config, load_config

        for field, name in (("prm_friend_add_auto_link", "PRM_FRIEND_ADD_AUTO_LINK"),
                            ("prm_friend_add_wechat", "PRM_FRIEND_ADD_WECHAT"),
                            ("prm_groups_wechat_pick", "PRM_GROUPS_WECHAT_PICK")):
            self.assertEqual(getattr(BotConfig(), field), "off")
            for env, want in (({}, "off"), ({name: "on"}, "on"), ({name: "yes"}, "on"), ({name: "0"}, "off")):
                with patch.dict(os.environ, env, clear=True):
                    self.assertEqual(getattr(load_config(), field), want, env)
            _validate_config({field: "on"})                       # (PRM_FRIEND_ADD / PRM_BOSS_GROUPS off: not refused)
            with self.assertRaises(RuntimeError) as ctx:
                _validate_config({field: "maybe"})
            self.assertIn(f"{name} must be off or on", str(ctx.exception))
        from src.prm.friend_adds import wechat_switches
        self.assertEqual(wechat_switches(BotConfig(prm_friend_add_auto_link="on", prm_friend_add_wechat="on")),
                         (False, False))                           # (PRM_FRIEND_ADD off: nothing of it)

    def test_friend_add_auto_is_off_by_default_and_its_hours_are_hh_mm_hh_mm(self):
        """PRM_FRIEND_ADD_AUTO (加百应达人微信 自动加, 2026-11-20): off by default, the usual yes / no spellings, anything
        else refused; on without PRM_FRIEND_ADD is not refused (it only does nothing: ``friend_adds.auto_switch``).
        PRM_FRIEND_ADD_AUTO_HOURS: 09:00-22:00 by default and when empty, HH:MM-HH:MM like PRM_SIGNED_HELLO_HOURS."""
        from src.config import BotConfig, _validate_config, load_config
        from src.prm.friend_adds import auto_switch

        self.assertEqual((BotConfig().prm_friend_add_auto, BotConfig().prm_friend_add_auto_hours), ("off", "09:00-22:00"))
        name = "PRM_FRIEND_ADD_AUTO"
        for env, want in (({}, "off"), ({name: "on"}, "on"), ({name: "yes"}, "on"), ({name: "0"}, "off")):
            with patch.dict(os.environ, env, clear=True):
                self.assertEqual(load_config().prm_friend_add_auto, want, env)
        hours = "PRM_FRIEND_ADD_AUTO_HOURS"
        for env, want in (({}, "09:00-22:00"), ({hours: ""}, "09:00-22:00"), ({hours: " 08:30-21:00 "}, "08:30-21:00")):
            with patch.dict(os.environ, env, clear=True):
                self.assertEqual(load_config().prm_friend_add_auto_hours, want, env)
        _validate_config({"prm_friend_add_auto": "on"})            # (PRM_FRIEND_ADD off: not refused)
        _validate_config({"prm_friend_add_auto_hours": "20:00-02:00"})
        with self.assertRaises(RuntimeError) as ctx:
            _validate_config({"prm_friend_add_auto": "maybe"})
        self.assertIn("PRM_FRIEND_ADD_AUTO must be off or on", str(ctx.exception))
        for bad in ("9点到22点", "09:00-09:00", "25:00-26:00"):
            with self.assertRaises(RuntimeError) as ctx:
                _validate_config({"prm_friend_add_auto_hours": bad})
            self.assertIn("PRM_FRIEND_ADD_AUTO_HOURS must be HH:MM-HH:MM", str(ctx.exception))
        self.assertFalse(auto_switch(BotConfig(prm_friend_add_auto="on")))   # (PRM_FRIEND_ADD off: nothing of it)
        self.assertTrue(auto_switch(BotConfig(prm_friend_add="on", prm_friend_add_auto="on")))

    def test_what_the_mac_is_told_the_boss_is_called(self):
        """PRM_BOSS_CALL (review 2026-10-31): the bosses' names (PRM_GROUP_WITH) never leave this PC; a group job calls
        him this.  「老板」 by default and when empty, white space collapsed, 1 to 10 characters."""
        from src.config import BotConfig, _validate_config, load_config

        self.assertEqual(BotConfig().prm_boss_call, "老板")
        for env, want in (({}, "老板"), ({"PRM_BOSS_CALL": ""}, "老板"), ({"PRM_BOSS_CALL": "  大  老板 "}, "大 老板"),
                          ({"PRM_BOSS_CALL": "一二三四五六七八九十"}, "一二三四五六七八九十")):
            with patch.dict(os.environ, env, clear=True):
                self.assertEqual(load_config().prm_boss_call, want, env)
        _validate_config({"prm_boss_call": "大老板"})
        for bad in ("", "   ", "一二三四五六七八九十一"):
            with self.assertRaises(RuntimeError) as ctx:
                _validate_config({"prm_boss_call": bad})
            self.assertIn("PRM_BOSS_CALL", str(ctx.exception))
        with patch.dict(os.environ, {"PRM_BOSS_CALL": "一二三四五六七八九十一"}, clear=True):
            with self.assertRaises(RuntimeError):
                load_config()


class SampleSiteTiersConfigTests(unittest.TestCase):
    def test_the_tiers_switch_is_off_by_default_and_only_off_or_on(self):
        """PRM_SAMPLE_SITE_TIERS (选款链接按档位定能选几顶), 2026-11-18: off by default, the usual yes / no spellings, anything
        else refused; on with the site off (PRM_SAMPLE_SITE_MIN 0) is not refused: it only does nothing then."""
        from src.config import BotConfig, _validate_config, load_config

        self.assertEqual(BotConfig().prm_sample_site_tiers, "off")
        name = "PRM_SAMPLE_SITE_TIERS"
        for env, want in (({}, "off"), ({name: "on"}, "on"), ({name: "yes"}, "on"), ({name: "0"}, "off"),
                          ({name: "OFF"}, "off")):
            with patch.dict(os.environ, env, clear=True):
                self.assertEqual(load_config().prm_sample_site_tiers, want, env)
        _validate_config({"prm_sample_site_tiers": "on", "prm_sample_site_min": 0})
        _validate_config({"prm_sample_site_tiers": "on", "prm_sample_site_min": 5})
        with self.assertRaises(RuntimeError) as ctx:
            _validate_config({"prm_sample_site_tiers": "maybe"})
        self.assertIn("PRM_SAMPLE_SITE_TIERS must be off or on", str(ctx.exception))
        with patch.dict(os.environ, {name: "maybe"}, clear=True):
            with self.assertRaises(RuntimeError):
                load_config()


if __name__ == "__main__":
    unittest.main()
