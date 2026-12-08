"""The console's settings endpoints:

- GET/POST /api/advanced (src/web/advanced_config.py): sending, relay, PRM, OCR, trace;
- onboarding: a hand-typed WeChat key in step 2, the private chats in step 3 (the last);
- /api/load-config: group/contact names as lists, no chat-bot keys;
- the chat-bot endpoints (sandbox, nicknames, todos, lots, welcome) are gone.

Every test works on temporary .env files; nothing touches the project's .env.
"""

import io
import json
import os
import tempfile
import unittest
from pathlib import Path
from unittest.mock import MagicMock, patch


class _Sock:
    def __init__(self, raw: bytes):
        self._r = io.BytesIO(raw)
        self._w = io.BytesIO()
        self.chunks: list[bytes] = []

    def makefile(self, mode, *a, **k):
        return self._r if mode == "rb" else self._w

    def sendall(self, data):
        self.chunks.append(data)

    def response(self):
        text = b"".join(self.chunks).decode("utf-8", errors="replace")
        head, _, body = text.partition("\r\n\r\n")
        return int(head.split()[1]), (json.loads(body) if body.strip() else None)


def _request(path, method="GET", payload=None, headers=None):
    from src.web.server import _UIHandler

    body = b"" if payload is None else (payload if isinstance(payload, bytes) else json.dumps(payload).encode())
    extra = "".join(f"{k}: {v}\r\n" for k, v in (headers or {}).items())
    raw = (
        f"{method} {path} HTTP/1.1\r\nHost: 127.0.0.1\r\n{extra}"
        + (f"Content-Length: {len(body)}\r\nContent-Type: application/json\r\n" if body else "")
        + "\r\n"
    ).encode() + body
    sock = _Sock(raw)
    _UIHandler(sock, ("127.0.0.1", 9999), MagicMock())
    return sock.response()


class _TempEnv(unittest.TestCase):
    """A temporary shared .env and machine .env.local for each test."""

    shared_text = ""
    local_text = None

    def setUp(self):
        self.dir = Path(tempfile.mkdtemp())
        self.env = self.dir / ".env"
        self.env.write_text(self.shared_text, encoding="utf-8")
        self.local = self.dir / ".env.local"
        if self.local_text is not None:
            self.local.write_text(self.local_text, encoding="utf-8")
        patches = [
            patch("src.web.server._find_or_create_env", return_value=self.env),
            patch("src.web.server._find_or_create_machine_env", return_value=self.local),
            patch("src.config.find_local_env_file", return_value=self.local if self.local_text is not None else None),
            patch.dict(os.environ, {}, clear=False),
        ]
        for p in patches:
            p.start()
            self.addCleanup(p.stop)

    def env_values(self, path=None):
        out = {}
        for line in (path or self.env).read_text(encoding="utf-8").splitlines():
            if "=" in line and not line.lstrip().startswith("#"):
                k, v = line.split("=", 1)
                out[k.strip()] = v.strip()
        return out


class AdvancedGetTests(_TempEnv):
    shared_text = "# comment\nSEND_QUEUE=true\nSEND_QUIET=yes\nCLAUDE_RELAY_TOKEN=abcdefghijkl1234abcd\n"
    local_text = "SEND_QUIET=on\nCLAUDE_RELAY_PROGRESS_MIN=\n"

    def test_returns_every_allow_listed_field_with_normalized_values(self):
        from src.web import advanced_config as adv

        status, body = _request("/api/advanced")
        self.assertEqual(status, 200)
        self.assertTrue(body["ok"])
        fields = {f["key"]: f for g in body["groups"] for f in g["fields"]}
        self.assertEqual(set(fields), set(adv.FIELDS))
        self.assertEqual(fields["SEND_QUEUE"]["value"], "on")              # alias "true"
        self.assertEqual(fields["SEND_QUIET"]["value"], "on")
        self.assertEqual(fields["CLAUDE_RELAY_PROGRESS_MIN"]["value"], "3")  # default
        self.assertEqual(fields["STICKER_PASTE"]["value"], "file")

    def test_only_the_gateways_switches_are_offered(self):
        from src.web import advanced_config as adv

        self.assertEqual([g["id"] for g in adv.GROUPS], ["send", "relay", "prm", "ocr", "trace"])
        for gone in ("PIPELINE_V2", "MEMORY_V2", "MODEL_ROUTE", "PERSONA_EXAMPLES", "WECHAT_EMOJI", "SEND_STICKERS",
                     "SEND_BUBBLES", "PROACTIVE_GATE_MODE", "IMAGE_VISION_ENABLED", "CLAUDE_CHAT_MODEL", "BOT_ALIASES"):
            self.assertNotIn(gone, adv.FIELDS)

    def test_secret_is_masked(self):
        _, body = _request("/api/advanced")
        fields = {f["key"]: f for g in body["groups"] for f in g["fields"]}
        self.assertIn("***", fields["CLAUDE_RELAY_TOKEN"]["value"])
        self.assertNotIn("abcdefghijkl", json.dumps(body))

    def test_reports_keys_overridden_by_env_local(self):
        _, body = _request("/api/advanced")
        self.assertEqual(body["local_overrides"], ["SEND_QUIET"])   # an empty value is not an override


class AdvancedPostTests(_TempEnv):
    shared_text = "AI_BACKEND=deepseek\n# keep me\nSEND_QUEUE=off\nCLAUDE_RELAY_TOKEN=stored-secret-token-0000\n"

    def test_writes_only_posted_keys_and_updates_environment(self):
        before = self.env.read_text(encoding="utf-8")
        status, body = _request("/api/advanced", "POST", {"values": {"SEND_QUEUE": "yes", "CLAUDE_RELAY_PROGRESS_MIN": "6"}})
        self.assertEqual(status, 200)
        self.assertTrue(body["ok"], body)
        self.assertEqual(body["saved"], ["CLAUDE_RELAY_PROGRESS_MIN", "SEND_QUEUE"])
        values = self.env_values()
        self.assertEqual(values["SEND_QUEUE"], "on")                     # written the canonical way
        self.assertEqual(values["CLAUDE_RELAY_PROGRESS_MIN"], "6")
        self.assertEqual(values["AI_BACKEND"], "deepseek")               # an old line stays as it was
        self.assertIn("# keep me", self.env.read_text(encoding="utf-8"))
        self.assertEqual(len(self.env.read_text(encoding="utf-8").splitlines()), len(before.splitlines()) + 1)
        self.assertEqual(os.environ["SEND_QUEUE"], "on")

    def test_rejects_invalid_values_and_writes_nothing(self):
        before = self.env.read_text(encoding="utf-8")
        cases = [
            {"CLAUDE_RELAY_PROGRESS_MIN": "121"},
            {"CLAUDE_RELAY_PROGRESS_MIN": "2.5"},
            {"OCR_POLL_SEC": "0.5"},
            {"SEND_QUIET": "maybe"},
            {"PRM_HOLDING_TEXT": "好\nSEND_QUIET=on"},
            {"CLAUDE_RELAY_WXIDS": "a\u2028CLAUDE_RELAY_TOKEN=attacker"},   # str.splitlines() splits here
            {"CLAUDE_RELAY_HOST": "0.0.0.0 #frag"},                         # dotenv would cut at " #"
            {"STICKER_PASTE": "gif"},
            {"WCDB_KEY": "0" * 64},                                         # not allow-listed
            {"PIPELINE_V2": "single"},                                      # the chat bot's: not any more
        ]
        for values in cases:
            with self.subTest(values=values):
                status, body = _request("/api/advanced", "POST", {"values": values})
                self.assertEqual(status, 200)
                self.assertFalse(body["ok"])
                self.assertIn(next(iter(values)), body["errors"])
        self.assertEqual(self.env.read_text(encoding="utf-8"), before)

    def test_cross_field_check_runs_validate_config(self):
        status, body = _request("/api/advanced", "POST", {"values": {"PRM_COPILOT": "on"}})
        self.assertFalse(body["ok"])
        self.assertIn("PRM_COPILOT", body["errors"])
        status, body = _request("/api/advanced", "POST", {"values": {
            "PRM_COPILOT": "on", "CLAUDE_RELAY": "on", "ADMIN_WXID": "wxid_admin",
        }})
        self.assertTrue(body["ok"], body)

    def test_an_error_is_shown_on_the_field_it_names_not_on_a_shorter_key(self):
        """PRM_FRIEND_ADD_BRAND's message starts with PRM_FRIEND_ADD too (加百应达人微信, 功能 R)."""
        status, body = _request("/api/advanced", "POST", {"values": {"PRM_FRIEND_ADD_BRAND": "牌" * 21}})
        self.assertFalse(body["ok"])
        self.assertIn("PRM_FRIEND_ADD_BRAND", body["errors"])
        self.assertNotIn("PRM_FRIEND_ADD", body["errors"])

    def test_the_group_settings_are_shown_and_their_errors_land_on_them(self):
        """三方群 (src/prm/three_party.py): PRM_GROUP_WITH empty by default (no 「拉三方群」), PRM_GROUP_NAME's default; a bad
        value is refused on its own field."""
        groups = _request("/api/advanced")[1]["groups"]
        fields = {f["key"]: f for g in groups for f in g["fields"]}
        self.assertEqual((fields["PRM_GROUP_WITH"]["value"], fields["PRM_GROUP_NAME"]["value"]), ("", "{品牌}×{昵称}"))
        for key, value in (("PRM_GROUP_WITH", "a,b,c,d"), ("PRM_GROUP_NAME", "三方群")):
            status, body = _request("/api/advanced", "POST", {"values": {key: value}})
            self.assertFalse(body["ok"])
            self.assertEqual(list(body["errors"]), [key], body)

    def test_reply_parts_is_shown_and_its_error_lands_on_it(self):
        """PRM_REPLY_PARTS (src/prm/service.py reply_parts, 2026-10-30): 3 by default; 0 or 6 is refused on its own field."""
        groups = _request("/api/advanced")[1]["groups"]
        fields = {f["key"]: f for g in groups for f in g["fields"]}
        self.assertEqual(fields["PRM_REPLY_PARTS"]["value"], "3")
        for value in ("0", "6"):
            status, body = _request("/api/advanced", "POST", {"values": {"PRM_REPLY_PARTS": value}})
            self.assertFalse(body["ok"])
            self.assertEqual(list(body["errors"]), ["PRM_REPLY_PARTS"], body)

    def test_send_pace_is_shown_after_reply_parts_and_on_by_default(self):
        """PRM_SEND_PACE (发得慢一点, 2026-11-04): an on/off switch right after PRM_REPLY_PARTS, on by default; a bad value is
        refused on its own field."""
        groups = _request("/api/advanced")[1]["groups"]
        keys = [f["key"] for g in groups for f in g["fields"]]
        fields = {f["key"]: f for g in groups for f in g["fields"]}
        self.assertEqual(keys.index("PRM_SEND_PACE"), keys.index("PRM_REPLY_PARTS") + 1)
        self.assertEqual((fields["PRM_SEND_PACE"]["type"], fields["PRM_SEND_PACE"]["value"]), ("onoff", "on"))
        status, body = _request("/api/advanced", "POST", {"values": {"PRM_SEND_PACE": "maybe"}})
        self.assertFalse(body["ok"])
        self.assertEqual(list(body["errors"]), ["PRM_SEND_PACE"], body)

    def test_the_boss_group_settings_are_shown_and_their_errors_land_on_them(self):
        """老板拉的群 (src/prm/boss_groups.py, 2026-10-31): off, 「老板」 and 6 by default; PRM_BOSS_CALL (review 2026-10-31:
        what the Mac is told the boss is called) right after the switch; a bad value is refused on its own field
        (PRM_BOSS_GROUP_MAX's and PRM_BOSS_CALL's messages do not start with PRM_BOSS_GROUPS)."""
        from src.web import advanced_config as adv

        groups = _request("/api/advanced")[1]["groups"]
        fields = {f["key"]: f for g in groups for f in g["fields"]}
        self.assertEqual((fields["PRM_BOSS_GROUPS"]["value"], fields["PRM_BOSS_CALL"]["value"],
                          fields["PRM_BOSS_GROUP_MAX"]["value"]), ("off", "老板", "6"))
        for key in ("PRM_BOSS_GROUP_MAX", "PRM_BOSS_CALL"):
            self.assertEqual(fields[key]["requires"][0]["key"], "PRM_BOSS_GROUPS")
        prm = next(g for g in groups if g["id"] == "prm")
        # (after them: PRM_BOSS_GROUP_PICK (2026-11-13), PRM_GROUP_OPERATORS and PRM_GROUP_ANCHOR (2026-12-02),
        # PRM_LINKED_GROUPS_AUTO, and 2026-11-11's group switches)
        keys = [f["key"] for f in prm["fields"]]
        at = keys.index("PRM_BOSS_GROUPS")
        self.assertEqual(keys[at:at + 8], ["PRM_BOSS_GROUPS", "PRM_BOSS_CALL", "PRM_BOSS_GROUP_MAX",
                                           "PRM_BOSS_GROUP_PICK", "PRM_GROUP_OPERATORS", "PRM_GROUP_ANCHOR",
                                           "PRM_STAFF_CHAT", "PRM_LINKED_GROUPS_AUTO"])
        for key, value in (("PRM_BOSS_GROUP_MAX", "2"), ("PRM_BOSS_GROUP_MAX", "21"), ("PRM_BOSS_GROUPS", "maybe"),
                           ("PRM_BOSS_CALL", "一二三四五六七八九十一")):
            status, body = _request("/api/advanced", "POST", {"values": {key: value}})
            self.assertFalse(body["ok"])
            self.assertEqual(list(body["errors"]), [key], body)
        self.assertEqual(adv.validate_updates({"PRM_BOSS_GROUPS": "on", "PRM_BOSS_GROUP_MAX": "10",
                                               "PRM_BOSS_CALL": "大老板"}, {}), {})
        self.assertEqual(adv.normalize("PRM_BOSS_CALL", ""), "老板")             # (empty: the default)

    def test_linked_groups_auto_is_shown_after_the_boss_groups_off_by_default(self):
        """PRM_LINKED_GROUPS_AUTO (接手任何合作群, decision 2026-11-10): an on/off switch after the 老板拉的群 settings, off by
        default (a group linked by hand: its drafts always wait for a person), used with the copilot on, not with
        PRM_BOSS_GROUPS (a link by hand works whatever that says); a bad value is refused on its own field.  (The two
        switches of 2026-11-11 come after it; PRM_BOSS_GROUP_PICK of 2026-11-13, PRM_GROUP_OPERATORS and
        PRM_GROUP_ANCHOR of 2026-12-02, the boss groups', before it.)"""
        from src.web import advanced_config as adv

        groups = _request("/api/advanced")[1]["groups"]
        prm = next(g for g in groups if g["id"] == "prm")
        keys = [f["key"] for f in prm["fields"]]
        field = prm["fields"][keys.index("PRM_STAFF_CHAT") + 1]
        self.assertEqual((field["key"], field["type"], field["value"]), ("PRM_LINKED_GROUPS_AUTO", "onoff", "off"))
        self.assertEqual(field["requires"][0]["key"], "PRM_COPILOT")
        self.assertIn("一律等你看过再发", field["help"])
        status, body = _request("/api/advanced", "POST", {"values": {"PRM_LINKED_GROUPS_AUTO": "maybe"}})
        self.assertFalse(body["ok"])
        self.assertEqual(list(body["errors"]), ["PRM_LINKED_GROUPS_AUTO"], body)
        self.assertEqual(adv.validate_updates({"PRM_LINKED_GROUPS_AUTO": "on"}, {}), {})
        self.assertEqual(adv.normalize("PRM_LINKED_GROUPS_AUTO", "yes"), "on")

    def test_groups_auto_link_and_her_side_are_shown_last_off_by_default(self):
        """PRM_GROUPS_AUTO_LINK and PRM_GROUP_HER_SIDE (2026-11-11): two on/off switches at the end of the copilot's
        settings, off by default, used with the copilot on (never tied to PRM_BOSS_GROUPS: the groups link themselves
        by the registered creator in them, whatever that says); a bad value is refused on its own field."""
        from src.web import advanced_config as adv

        groups = _request("/api/advanced")[1]["groups"]
        prm = next(g for g in groups if g["id"] == "prm")
        keys = [f["key"] for f in prm["fields"]]
        at = keys.index("PRM_LINKED_GROUPS_AUTO") + 1
        link, side = prm["fields"][at:at + 2]
        self.assertEqual((link["key"], link["type"], link["value"]), ("PRM_GROUPS_AUTO_LINK", "onoff", "off"))
        self.assertEqual((side["key"], side["type"], side["value"]), ("PRM_GROUP_HER_SIDE", "onoff", "off"))
        for field in (link, side):
            self.assertEqual([r["key"] for r in field["requires"]], ["PRM_COPILOT"])
        self.assertIn("恰好只有一位登记过、在用的达人", link["help"])
        self.assertIn("不接群 群名", link["help"])
        self.assertIn("〔她那边的人〕", side["help"])
        for key in ("PRM_GROUPS_AUTO_LINK", "PRM_GROUP_HER_SIDE"):
            status, body = _request("/api/advanced", "POST", {"values": {key: "maybe"}})
            self.assertFalse(body["ok"])
            self.assertEqual(list(body["errors"]), [key], body)
            self.assertEqual(adv.validate_updates({key: "on"}, {}), {})
            self.assertEqual(adv.normalize(key, "yes"), "on")

    def test_the_chats_the_mac_may_read_are_a_text_field_last_in_the_relay_group_empty_by_default(self):
        """CLAUDE_RELAY_READ_CHATS (读聊天, 2026-11-16): a text field right after CLAUDE_RELAY_PROGRESS_MIN, empty (off)
        by default and empty saves as empty, used with the relay on; on without the relay, or too many names, is refused
        on its own field."""
        from src.web import advanced_config as adv

        groups = _request("/api/advanced")[1]["groups"]
        relay = next(g for g in groups if g["id"] == "relay")
        keys = [f["key"] for f in relay["fields"]]
        field = relay["fields"][keys.index("CLAUDE_RELAY_PROGRESS_MIN") + 1]
        self.assertEqual((field["key"], field["type"], field["value"]), ("CLAUDE_RELAY_READ_CHATS", "text", ""))
        self.assertTrue(field["empty_ok"])
        self.assertEqual([r["key"] for r in field["requires"]], ["CLAUDE_RELAY"])
        self.assertIn("tools/claude_relay/peek.py", field["help"])
        self.assertEqual(adv.normalize("CLAUDE_RELAY_READ_CHATS", ""), "")
        on = {"CLAUDE_RELAY": "on", "CLAUDE_RELAY_TOKEN": "t" * 32, "ADMIN_WXID": "wxid_admin"}
        self.assertEqual(adv.validate_updates({"CLAUDE_RELAY_READ_CHATS": "*"}, on), {})
        self.assertEqual(adv.validate_updates({"CLAUDE_RELAY_READ_CHATS": "老板测试,小美合作群"}, on), {})
        self.assertEqual(list(adv.validate_updates({"CLAUDE_RELAY_READ_CHATS": "*"}, {})), ["CLAUDE_RELAY_READ_CHATS"])
        too_many = ",".join(f"聊天{n}" for n in range(51))
        self.assertEqual(list(adv.validate_updates({"CLAUDE_RELAY_READ_CHATS": too_many}, on)),
                         ["CLAUDE_RELAY_READ_CHATS"])

    def test_our_own_people_are_a_text_field_after_her_side_empty_by_default(self):
        """PRM_GROUP_OURS (2026-11-11): our colleagues' names, a text field right after PRM_GROUP_HER_SIDE, empty by
        default (empty saves as empty), used with the copilot on; too many names are refused on its own field."""
        from src.web import advanced_config as adv

        groups = _request("/api/advanced")[1]["groups"]
        prm = next(g for g in groups if g["id"] == "prm")
        keys = [f["key"] for f in prm["fields"]]
        field = prm["fields"][keys.index("PRM_GROUP_HER_SIDE") + 1]
        self.assertEqual((field["key"], field["type"], field["value"]), ("PRM_GROUP_OURS", "text", ""))
        self.assertTrue(field["empty_ok"])
        self.assertEqual([r["key"] for r in field["requires"]], ["PRM_COPILOT"])
        self.assertIn("只存在这台电脑的 .env 里", field["help"])
        status, body = _request("/api/advanced", "POST",
                                {"values": {"PRM_GROUP_OURS": ",".join(f"同事{n}" for n in range(11))}})
        self.assertFalse(body["ok"])
        self.assertEqual(list(body["errors"]), ["PRM_GROUP_OURS"], body)
        self.assertEqual(adv.validate_updates({"PRM_GROUP_OURS": "品牌同事,测试运营"}, {}), {})

    def test_boss_group_pick_and_groups_review_are_shown_off_by_default(self):
        """PRM_BOSS_GROUP_PICK (2026-11-13) right after PRM_BOSS_GROUP_MAX, used with PRM_BOSS_GROUPS and
        PRM_GROUP_HER_SIDE on; PRM_GROUPS_REVIEW right before PRM_REACH_LAST_SPOKE, used with the copilot on; both off by
        default, a bad value refused on its own field."""
        from src.web import advanced_config as adv

        groups = _request("/api/advanced")[1]["groups"]
        prm = next(g for g in groups if g["id"] == "prm")
        keys = [f["key"] for f in prm["fields"]]
        fields = {f["key"]: f for f in prm["fields"]}
        self.assertEqual(keys.index("PRM_BOSS_GROUP_PICK"), keys.index("PRM_BOSS_GROUP_MAX") + 1)
        self.assertEqual(keys.index("PRM_GROUPS_REVIEW"), keys.index("PRM_REACH_LAST_SPOKE") - 1)
        pick, review = fields["PRM_BOSS_GROUP_PICK"], fields["PRM_GROUPS_REVIEW"]
        self.assertEqual((pick["type"], pick["value"], review["type"], review["value"]), ("onoff", "off", "onoff", "off"))
        self.assertEqual([r["key"] for r in pick["requires"]], ["PRM_BOSS_GROUPS", "PRM_GROUP_HER_SIDE"])
        self.assertEqual([r["key"] for r in review["requires"]], ["PRM_COPILOT"])
        self.assertIn("接群 群名", pick["help"])
        self.assertIn("私聊照旧自动回复", review["help"])
        for key in ("PRM_BOSS_GROUP_PICK", "PRM_GROUPS_REVIEW"):
            status, body = _request("/api/advanced", "POST", {"values": {key: "maybe"}})
            self.assertFalse(body["ok"])
            self.assertEqual(list(body["errors"]), [key], body)
            self.assertEqual(adv.validate_updates({key: "on"}, {}), {})
            self.assertEqual(adv.normalize(key, "yes"), "on")

    def test_group_operators_is_shown_right_after_the_pick_off_by_default(self):
        """PRM_GROUP_OPERATORS (运营拉的新群机器人自己接, 2026-12-02): an on/off switch right after PRM_BOSS_GROUP_PICK,
        off by default, Windows only like the pick, used with PRM_BOSS_GROUPS, PRM_BOSS_GROUP_PICK and
        PRM_GROUP_HER_SIDE on; a bad value is refused on its own field."""
        from src.web import advanced_config as adv

        groups = _request("/api/advanced")[1]["groups"]
        prm = next(g for g in groups if g["id"] == "prm")
        keys = [f["key"] for f in prm["fields"]]
        self.assertEqual(keys.index("PRM_GROUP_OPERATORS"), keys.index("PRM_BOSS_GROUP_PICK") + 1)
        field = prm["fields"][keys.index("PRM_GROUP_OPERATORS")]
        self.assertEqual((field["type"], field["value"], field["label"]), ("onoff", "off", "运营拉的新群机器人自己接"))
        self.assertEqual(field["platform"], adv.WCDB_ONLY)
        self.assertEqual([r["key"] for r in field["requires"]],
                         ["PRM_BOSS_GROUPS", "PRM_BOSS_GROUP_PICK", "PRM_GROUP_HER_SIDE"])
        self.assertTrue(all(r["is"] == "on" for r in field["requires"]))
        for said in ("第一个说话的人", "之后没人改挂过", "开一张新的合作单", "没有老板的群也一样", "确认以前这个群的草稿一律等你看",
                     "接群 群名", "照旧等你选"):
            self.assertIn(said, field["help"])
        status, body = _request("/api/advanced", "POST", {"values": {"PRM_GROUP_OPERATORS": "maybe"}})
        self.assertFalse(body["ok"])
        self.assertEqual(list(body["errors"]), ["PRM_GROUP_OPERATORS"], body)
        self.assertEqual(adv.validate_updates({"PRM_GROUP_OPERATORS": "on"}, {}), {})
        self.assertEqual(adv.normalize("PRM_GROUP_OPERATORS", "yes"), "on")

    def test_group_anchor_is_shown_right_after_the_group_operators_off_by_default(self):
        """PRM_GROUP_ANCHOR (合作单挂在群上, 2026-12-02): an on/off switch right after PRM_GROUP_OPERATORS, off by default,
        Windows only like the pick, used with PRM_BOSS_GROUPS, PRM_BOSS_GROUP_PICK and PRM_GROUP_HER_SIDE on (as
        PRM_GROUP_OPERATORS); a bad value is refused on its own field."""
        from src.web import advanced_config as adv

        groups = _request("/api/advanced")[1]["groups"]
        prm = next(g for g in groups if g["id"] == "prm")
        keys = [f["key"] for f in prm["fields"]]
        self.assertEqual(keys.index("PRM_GROUP_ANCHOR"), keys.index("PRM_GROUP_OPERATORS") + 1)
        field = prm["fields"][keys.index("PRM_GROUP_ANCHOR")]
        self.assertEqual((field["type"], field["value"], field["label"]), ("onoff", "off", "合作单挂在群上"))
        self.assertEqual(field["platform"], adv.WCDB_ONLY)
        self.assertEqual([r["key"] for r in field["requires"]],
                         ["PRM_BOSS_GROUPS", "PRM_BOSS_GROUP_PICK", "PRM_GROUP_HER_SIDE"])
        self.assertTrue(all(r["is"] == "on" for r in field["requires"]))
        for said in ("挂在群上", "不用等谁先说话", "从不发私聊", "照旧等你选", "接群 群名", "确认以前这个群的草稿一律等你看",
                     "改完要重启机器人"):
            self.assertIn(said, field["help"])
        status, body = _request("/api/advanced", "POST", {"values": {"PRM_GROUP_ANCHOR": "maybe"}})
        self.assertFalse(body["ok"])
        self.assertEqual(list(body["errors"]), ["PRM_GROUP_ANCHOR"], body)
        self.assertEqual(adv.validate_updates({"PRM_GROUP_ANCHOR": "on"}, {}), {})
        self.assertEqual(adv.normalize("PRM_GROUP_ANCHOR", "yes"), "on")

    def test_staff_chat_is_shown_right_after_the_group_anchor_off_by_default(self):
        """PRM_STAFF_CHAT (对接人的私聊, 2026-12-02): an on/off switch right after PRM_GROUP_ANCHOR, off by default, Windows
        only, used with PRM_GROUP_HER_SIDE on (对接人 are of her side by its rule); a bad value is refused on its own
        field."""
        from src.web import advanced_config as adv

        groups = _request("/api/advanced")[1]["groups"]
        prm = next(g for g in groups if g["id"] == "prm")
        keys = [f["key"] for f in prm["fields"]]
        self.assertEqual(keys.index("PRM_STAFF_CHAT"), keys.index("PRM_GROUP_ANCHOR") + 1)
        field = prm["fields"][keys.index("PRM_STAFF_CHAT")]
        self.assertEqual((field["type"], field["value"], field["label"]), ("onoff", "off", "对接人的私聊"))
        self.assertEqual(field["platform"], adv.WCDB_ONLY)
        self.assertEqual([(r["key"], r["is"]) for r in field["requires"]], [("PRM_GROUP_HER_SIDE", "on")])
        for said in ("对接人", "分给", "什么都不起草", "（对接人）", "一律等你看过再发", "也不回「稍等」",
                     "不在任何接手的群里的人的私聊不读", "改完要重启机器人"):
            self.assertIn(said, field["help"])
        status, body = _request("/api/advanced", "POST", {"values": {"PRM_STAFF_CHAT": "maybe"}})
        self.assertFalse(body["ok"])
        self.assertEqual(list(body["errors"]), ["PRM_STAFF_CHAT"], body)
        self.assertEqual(adv.validate_updates({"PRM_STAFF_CHAT": "on"}, {}), {})
        self.assertEqual(adv.normalize("PRM_STAFF_CHAT", "yes"), "on")

    def test_auto_mode_groups_is_shown_right_before_the_groups_review_off_by_default(self):
        """PRM_AUTO_MODE_GROUPS (自动模式也管群里的话和她那边的人, 2026-11-23): an on/off switch right before PRM_GROUPS_REVIEW
        (its place right after it is PRM_REACH_LAST_SPOKE's: the order the other settings keep) and so after
        PRM_GROUPS_AUTO_ALL, off by default, Windows only like the other group switches, used with the copilot on; a bad
        value is refused on its own field; PRM_GROUPS_REVIEW's help says what it does to it."""
        from src.web import advanced_config as adv

        groups = _request("/api/advanced")[1]["groups"]
        prm = next(g for g in groups if g["id"] == "prm")
        keys = [f["key"] for f in prm["fields"]]
        self.assertEqual(keys.index("PRM_AUTO_MODE_GROUPS"), keys.index("PRM_GROUPS_REVIEW") - 1)
        field = prm["fields"][keys.index("PRM_AUTO_MODE_GROUPS")]
        self.assertEqual((field["type"], field["value"], field["label"]),
                         ("onoff", "off", "自动模式也管群里的话和她那边的人"))
        self.assertEqual(field["platform"], adv.WCDB_ONLY)
        self.assertEqual([r["key"] for r in field["requires"]], ["PRM_COPILOT"])
        for said in ("自动模式开着的时候", "群里的话都先审", "她那边的人", "还没人确认", "手动接的群也自动发", "接群那一刻"):
            self.assertIn(said, field["help"])
        self.assertIn("「自动模式也管群里的话和她那边的人」打开时", prm["fields"][keys.index("PRM_GROUPS_REVIEW")]["help"])
        status, body = _request("/api/advanced", "POST", {"values": {"PRM_AUTO_MODE_GROUPS": "maybe"}})
        self.assertFalse(body["ok"])
        self.assertEqual(list(body["errors"]), ["PRM_AUTO_MODE_GROUPS"], body)
        self.assertEqual(adv.validate_updates({"PRM_AUTO_MODE_GROUPS": "on"}, {}), {})
        self.assertEqual(adv.normalize("PRM_AUTO_MODE_GROUPS", "yes"), "on")

    def test_boss_asks_and_its_ack_are_shown_right_before_the_auto_mode_groups(self):
        """PRM_BOSS_ASKS (老板在群里 @ 我们交代的事, 2026-11-23): an on/off switch, off by default, Windows only, used with the
        copilot on; PRM_BOSS_ASK_ACK right after it, 「好的稍等」 by default, empty saved = no ack (not the default), used
        with PRM_BOSS_ASKS on; both right before PRM_AUTO_MODE_GROUPS (its place after it is PRM_GROUPS_REVIEW's); a bad
        value is refused on its own field."""
        from src.web import advanced_config as adv

        groups = _request("/api/advanced")[1]["groups"]
        prm = next(g for g in groups if g["id"] == "prm")
        keys = [f["key"] for f in prm["fields"]]
        at = keys.index("PRM_BOSS_ASKS")
        self.assertEqual(keys[at:at + 3], ["PRM_BOSS_ASKS", "PRM_BOSS_ASK_ACK", "PRM_AUTO_MODE_GROUPS"])
        asks, ack = prm["fields"][at], prm["fields"][at + 1]
        self.assertEqual((asks["type"], asks["value"], asks["label"]), ("onoff", "off", "老板在群里 @ 我们交代的事也起草"))
        self.assertEqual((ack["type"], ack["value"], ack["label"]), ("text", "好的稍等", "老板交代以后先回的一句"))
        self.assertEqual((asks["platform"], ack["platform"]), (adv.WCDB_ONLY, adv.WCDB_ONLY))
        self.assertEqual([r["key"] for r in asks["requires"]], ["PRM_COPILOT"])
        self.assertEqual([r["key"] for r in ack["requires"]], ["PRM_BOSS_ASKS"])
        self.assertTrue(ack["empty_ok"])
        for said in ("@ 了这个号", "引用回复也算", "转发的聊天记录", "不算她说的话", "等你看过再发", "执行"):
            self.assertIn(said, asks["help"])
        for said in ("30 个字", "空着就不回", "10 分钟最多回一次"):
            self.assertIn(said, ack["help"])
        self.assertEqual(adv.normalize("PRM_BOSS_ASK_ACK", ""), "")              # (set but empty: none)
        self.assertEqual(adv.normalize("PRM_BOSS_ASK_ACK", None), "好的稍等")     # (unset: the default)
        self.assertEqual(adv.normalize("PRM_BOSS_ASKS", "yes"), "on")
        for key, bad in (("PRM_BOSS_ASKS", "maybe"), ("PRM_BOSS_ASK_ACK", "好" * 31)):
            status, body = _request("/api/advanced", "POST", {"values": {key: bad}})
            self.assertFalse(body["ok"])
            self.assertEqual(list(body["errors"]), [key], body)
        self.assertEqual(adv.validate_updates({"PRM_BOSS_ASKS": "on", "PRM_BOSS_ASK_ACK": ""}, {}), {})
        self.assertEqual(adv.validate_updates({"PRM_BOSS_ASK_ACK": "收到老师，马上弄"}, {}), {})

    def test_boss_dm_and_its_ack_are_shown_right_before_the_boss_premise_off_by_default(self):
        """PRM_BOSS_DM and PRM_BOSS_DM_ACK (老板私聊交代的事, 2026-11-25): an on/off switch (off) and its ack (「好的老板」,
        empty allowed), Windows only, right before PRM_BOSS_PREMISE (which keeps its place before PRM_BOSS_ASKS); the
        switch needs the copilot, the ack the switch; the help says what is read, what is said, where the reply goes;
        a bad value is refused on its own field."""
        from src.web import advanced_config as adv

        groups = _request("/api/advanced")[1]["groups"]
        prm = next(g for g in groups if g["id"] == "prm")
        keys = [f["key"] for f in prm["fields"]]
        at = keys.index("PRM_BOSS_DM")
        self.assertEqual(keys[at:at + 4], ["PRM_BOSS_DM", "PRM_BOSS_DM_ACK", "PRM_BOSS_PREMISE", "PRM_BOSS_ASKS"])
        dm, ack = prm["fields"][at], prm["fields"][at + 1]
        self.assertEqual((dm["type"], dm["value"], dm["label"]), ("onoff", "off", "老板在私聊里交代的事也起草（回复发给老板）"))
        self.assertEqual((ack["type"], ack["value"], ack["label"]), ("text", "好的老板", "老板私聊交代以后先回他的一句"))
        self.assertEqual((dm["platform"], ack["platform"]), (adv.WCDB_ONLY, adv.WCDB_ONLY))
        self.assertEqual([r["key"] for r in dm["requires"]], ["PRM_COPILOT"])
        self.assertEqual([r["key"] for r in ack["requires"]], ["PRM_BOSS_DM"])
        self.assertTrue(ack["empty_ok"])
        for said in ("按 wxid 认", "前 15 分钟到后 5 分钟", "只有话没有材料", "发在老板的私聊里", "一律等你看过再发",
                     "管理员的微信里说一句", "寄样已安排", "48 小时", "不建 cc 任务", "管理员 wxid 就是老板的时候不看"):
            self.assertIn(said, dm["help"])
        self.assertEqual(adv.normalize("PRM_BOSS_DM", "yes"), "on")
        status, body = _request("/api/advanced", "POST", {"values": {"PRM_BOSS_DM": "maybe"}})
        self.assertFalse(body["ok"])
        self.assertEqual(list(body["errors"]), ["PRM_BOSS_DM"], body)
        status, body = _request("/api/advanced", "POST", {"values": {"PRM_BOSS_DM_ACK": "好" * 31}})
        self.assertFalse(body["ok"])
        self.assertEqual(list(body["errors"]), ["PRM_BOSS_DM_ACK"], body)
        self.assertEqual(adv.validate_updates({"PRM_BOSS_DM": "on", "PRM_BOSS_DM_ACK": ""}, {}), {})

    def test_boss_premise_is_shown_right_before_the_boss_asks_off_by_default(self):
        """PRM_BOSS_PREMISE (老板私聊转来的聊天记录也算前提, 2026-11-23): an on/off switch, off by default, Windows only, used
        with the copilot on; right before PRM_BOSS_ASKS (PRM_BOSS_ASKS, PRM_BOSS_ASK_ACK and PRM_AUTO_MODE_GROUPS keep
        their places); its help says what it needs and what of the boss's private chat it reads; a bad value is refused
        on its own field."""
        from src.web import advanced_config as adv

        groups = _request("/api/advanced")[1]["groups"]
        prm = next(g for g in groups if g["id"] == "prm")
        keys = [f["key"] for f in prm["fields"]]
        self.assertEqual(keys.index("PRM_BOSS_PREMISE"), keys.index("PRM_BOSS_ASKS") - 1)
        field = prm["fields"][keys.index("PRM_BOSS_PREMISE")]
        self.assertEqual((field["type"], field["value"], field["label"]),
                         ("onoff", "off", "老板私聊转来的聊天记录也算前提，里面的平台号记到合作单上"))
        self.assertEqual(field["platform"], adv.WCDB_ONLY)
        self.assertEqual([r["key"] for r in field["requires"]], ["PRM_COPILOT"])
        for said in ("接手老板拉的群", "有老板在里面的接手的群", "只读老板私聊里他转来的聊天记录", "不看他别的话",
                     "小红书号、抖音号、抖音 UID", "不再问她", "两份记录里的号不一样就都不记", "核实过的号", "平台预览会查一遍"):
            self.assertIn(said, field["help"])
        self.assertEqual(adv.normalize("PRM_BOSS_PREMISE", "yes"), "on")
        status, body = _request("/api/advanced", "POST", {"values": {"PRM_BOSS_PREMISE": "maybe"}})
        self.assertFalse(body["ok"])
        self.assertEqual(list(body["errors"]), ["PRM_BOSS_PREMISE"], body)
        self.assertEqual(adv.validate_updates({"PRM_BOSS_PREMISE": "on"}, {}), {})

    def test_groups_auto_all_is_shown_after_the_wechat_pick_off_by_default(self):
        """PRM_GROUPS_AUTO_ALL (没有登记达人的群也自己接手, 2026-11-18): an on/off switch among the group switches, right after
        PRM_GROUPS_WECHAT_PICK (the places next to PRM_GROUPS_AUTO_LINK and PRM_BOSS_GROUP_PICK are taken by the order the
        other settings keep), off by default, Windows only, used with PRM_GROUPS_AUTO_LINK and PRM_GROUP_HER_SIDE on (the
        setting says so); a bad value is refused on its own field."""
        from src.web import advanced_config as adv

        groups = _request("/api/advanced")[1]["groups"]
        prm = next(g for g in groups if g["id"] == "prm")
        keys = [f["key"] for f in prm["fields"]]
        self.assertEqual(keys.index("PRM_GROUPS_AUTO_ALL"), keys.index("PRM_GROUPS_WECHAT_PICK") + 1)
        field = prm["fields"][keys.index("PRM_GROUPS_AUTO_ALL")]
        self.assertEqual((field["type"], field["value"], field["label"]), ("onoff", "off", "没有登记达人的群也自己接手"))
        self.assertEqual(field["platform"], adv.WCDB_ONLY)
        self.assertEqual([r["key"] for r in field["requires"]], ["PRM_GROUPS_AUTO_LINK", "PRM_GROUP_HER_SIDE"])
        self.assertTrue(all(r["is"] == "on" for r in field["requires"]))
        for said in ("14 天", "确认接群 群名", "接群 群名", "不接群 群名", "一分钟最多接 3 个群"):
            self.assertIn(said, field["help"])
        status, body = _request("/api/advanced", "POST", {"values": {"PRM_GROUPS_AUTO_ALL": "maybe"}})
        self.assertFalse(body["ok"])
        self.assertEqual(list(body["errors"]), ["PRM_GROUPS_AUTO_ALL"], body)
        self.assertEqual(adv.validate_updates({"PRM_GROUPS_AUTO_ALL": "on"}, {}), {})
        self.assertEqual(adv.normalize("PRM_GROUPS_AUTO_ALL", "yes"), "on")

    def test_wechat_alerts_is_shown_right_after_the_deal_commands_off_by_default(self):
        """PRM_WECHAT_ALERTS (网页掉线发微信提醒, 2026-11-19): an on/off switch right after PRM_WECHAT_COMMANDS, off by
        default, Windows only like the other admin-chat switches, used with the copilot on; a bad value is refused on its
        own field."""
        from src.web import advanced_config as adv

        groups = _request("/api/advanced")[1]["groups"]
        prm = next(g for g in groups if g["id"] == "prm")
        keys = [f["key"] for f in prm["fields"]]
        self.assertEqual(keys.index("PRM_WECHAT_ALERTS"), keys.index("PRM_WECHAT_COMMANDS") + 1)
        field = prm["fields"][keys.index("PRM_WECHAT_ALERTS")]
        self.assertEqual((field["type"], field["value"], field["label"]), ("onoff", "off", "网页掉线发微信提醒"))
        self.assertEqual(field["platform"], adv.WCDB_ONLY)
        self.assertEqual([r["key"] for r in field["requires"]], ["PRM_COPILOT"])
        for said in ("管理员 wxid", "连着两轮", "每 4 小时", "23:00–08:00", "回 1 / 2 不会发任何草稿"):
            self.assertIn(said, field["help"])
        status, body = _request("/api/advanced", "POST", {"values": {"PRM_WECHAT_ALERTS": "maybe"}})
        self.assertFalse(body["ok"])
        self.assertEqual(list(body["errors"]), ["PRM_WECHAT_ALERTS"], body)
        self.assertEqual(adv.validate_updates({"PRM_WECHAT_ALERTS": "on"}, {}), {})
        self.assertEqual(adv.normalize("PRM_WECHAT_ALERTS", "yes"), "on")

    def test_group_keep_copilot_is_shown_right_after_the_takeover_time_off_by_default(self):
        """PRM_GROUP_KEEP_COPILOT (群里亲手回话不转人工接管, 2026-11-17): an on/off switch right after PRM_TAKEOVER_MIN, off by
        default, Windows only like the other group switches, used with the copilot on; a bad value is refused on its own
        field."""
        from src.web import advanced_config as adv

        groups = _request("/api/advanced")[1]["groups"]
        prm = next(g for g in groups if g["id"] == "prm")
        keys = [f["key"] for f in prm["fields"]]
        self.assertEqual(keys.index("PRM_GROUP_KEEP_COPILOT"), keys.index("PRM_TAKEOVER_MIN") + 1)
        field = prm["fields"][keys.index("PRM_GROUP_KEEP_COPILOT")]
        self.assertEqual((field["type"], field["value"], field["label"]), ("onoff", "off", "群里亲手回话不转人工接管"))
        self.assertEqual(field["platform"], adv.WCDB_ONLY)
        self.assertEqual([r["key"] for r in field["requires"]], ["PRM_COPILOT"])
        self.assertIn("她的私聊照旧", field["help"])
        status, body = _request("/api/advanced", "POST", {"values": {"PRM_GROUP_KEEP_COPILOT": "maybe"}})
        self.assertFalse(body["ok"])
        self.assertEqual(list(body["errors"]), ["PRM_GROUP_KEEP_COPILOT"], body)
        self.assertEqual(adv.validate_updates({"PRM_GROUP_KEEP_COPILOT": "on"}, {}), {})
        self.assertEqual(adv.normalize("PRM_GROUP_KEEP_COPILOT", "yes"), "on")

    def test_takeover_tell_follows_the_takeover_time_and_the_group_switches_off_by_default(self):
        """PRM_TAKEOVER_TELL (人工接管期间她说话时提醒管理员, 2026-11-24): an on/off switch after PRM_TAKEOVER_MIN and
        PRM_GROUP_KEEP_COPILOT (right after PRM_GROUP_SETTLE_SEC: those three stay one after another), off by default,
        Windows only, used with the copilot on; a bad value is refused on its own field."""
        from src.web import advanced_config as adv

        groups = _request("/api/advanced")[1]["groups"]
        prm = next(g for g in groups if g["id"] == "prm")
        keys = [f["key"] for f in prm["fields"]]
        self.assertEqual(keys.index("PRM_GROUP_KEEP_COPILOT"), keys.index("PRM_TAKEOVER_MIN") + 1)
        self.assertEqual(keys.index("PRM_GROUP_SETTLE_SEC"), keys.index("PRM_GROUP_KEEP_COPILOT") + 1)
        self.assertEqual(keys.index("PRM_TAKEOVER_TELL"), keys.index("PRM_GROUP_SETTLE_SEC") + 1)
        field = prm["fields"][keys.index("PRM_TAKEOVER_TELL")]
        self.assertEqual((field["type"], field["value"], field["label"]),
                         ("onoff", "off", "人工接管期间她说话时提醒管理员"))
        self.assertEqual(field["platform"], adv.WCDB_ONLY)
        self.assertEqual([r["key"] for r in field["requires"]], ["PRM_COPILOT"])
        for said in ("不带她的原话", "一次接管只说一次", "管理员 wxid", "恢复副驾驶"):
            self.assertIn(said, field["help"])
        status, body = _request("/api/advanced", "POST", {"values": {"PRM_TAKEOVER_TELL": "maybe"}})
        self.assertFalse(body["ok"])
        self.assertEqual(list(body["errors"]), ["PRM_TAKEOVER_TELL"], body)
        self.assertEqual(adv.validate_updates({"PRM_TAKEOVER_TELL": "on"}, {}), {})
        self.assertEqual(adv.normalize("PRM_TAKEOVER_TELL", "yes"), "on")

    def test_boss_at_tell_and_its_minutes_follow_the_takeover_tell_off_by_default(self):
        """PRM_BOSS_AT_TELL (老板在群里 @ 我们没人管时提醒管理员, 2026-11-25): an on/off switch right after PRM_TAKEOVER_TELL,
        off by default, Windows only, used with the copilot on; PRM_BOSS_AT_TELL_MIN right after it (int 2-120, default 10,
        used with the switch on); a bad value is refused on its own field."""
        from src.web import advanced_config as adv

        groups = _request("/api/advanced")[1]["groups"]
        prm = next(g for g in groups if g["id"] == "prm")
        keys = [f["key"] for f in prm["fields"]]
        self.assertEqual(keys.index("PRM_BOSS_AT_TELL"), keys.index("PRM_TAKEOVER_TELL") + 1)
        self.assertEqual(keys.index("PRM_BOSS_AT_TELL_MIN"), keys.index("PRM_BOSS_AT_TELL") + 1)
        field = prm["fields"][keys.index("PRM_BOSS_AT_TELL")]
        self.assertEqual((field["type"], field["value"], field["label"]),
                         ("onoff", "off", "老板在群里 @ 我们没人管时提醒管理员"))
        self.assertEqual(field["platform"], adv.WCDB_ONLY)
        self.assertEqual([r["key"] for r in field["requires"]], ["PRM_COPILOT"])
        for said in ("管理员 wxid", "好的稍等", "从不发给老板和达人", "半小时"):
            self.assertIn(said, field["help"])
        minutes = prm["fields"][keys.index("PRM_BOSS_AT_TELL_MIN")]
        self.assertEqual((minutes["type"], minutes["value"], minutes["min"], minutes["max"]), ("int", "10", 2, 120))
        self.assertEqual([r["key"] for r in minutes["requires"]], ["PRM_COPILOT", "PRM_BOSS_AT_TELL"])
        for key, bad in (("PRM_BOSS_AT_TELL", "maybe"), ("PRM_BOSS_AT_TELL_MIN", "1"), ("PRM_BOSS_AT_TELL_MIN", "121")):
            status, body = _request("/api/advanced", "POST", {"values": {key: bad}})
            self.assertFalse(body["ok"])
            self.assertEqual(list(body["errors"]), [key], body)
        self.assertEqual(adv.validate_updates({"PRM_BOSS_AT_TELL": "on", "PRM_BOSS_AT_TELL_MIN": "30"}, {}), {})
        self.assertEqual(adv.normalize("PRM_BOSS_AT_TELL", "yes"), "on")

    def test_owed_tell_and_its_two_minutes_follow_the_boss_at_tell_off_by_default(self):
        """PRM_OWED_TELL (说了「稍等」以后没下文时提醒管理员, 2026-11-25): an on/off switch right after PRM_BOSS_AT_TELL_MIN,
        off by default, Windows only, used with the copilot on; PRM_OWED_TELL_MIN (int 5-240, default 20) and
        PRM_OWED_TELL_AGAIN_MIN (int, 0 or 30-720, default 120) right after it, used with the switch on; a bad value is
        refused on its own field (1-29 for the second by the config's own check)."""
        from src.web import advanced_config as adv

        groups = _request("/api/advanced")[1]["groups"]
        prm = next(g for g in groups if g["id"] == "prm")
        keys = [f["key"] for f in prm["fields"]]
        self.assertEqual(keys.index("PRM_OWED_TELL"), keys.index("PRM_BOSS_AT_TELL_MIN") + 1)
        self.assertEqual(keys.index("PRM_OWED_TELL_MIN"), keys.index("PRM_OWED_TELL") + 1)
        self.assertEqual(keys.index("PRM_OWED_TELL_AGAIN_MIN"), keys.index("PRM_OWED_TELL_MIN") + 1)
        field = prm["fields"][keys.index("PRM_OWED_TELL")]
        self.assertEqual((field["type"], field["value"], field["label"]),
                         ("onoff", "off", "说了「稍等」以后没下文时提醒管理员"))
        self.assertEqual(field["platform"], adv.WCDB_ONLY)
        self.assertEqual([r["key"] for r in field["requires"]], ["PRM_COPILOT"])
        for said in ("管理员 wxid", "从不发给达人和老板", "这段时间不提醒", "不用提醒 名字", "草稿只按字面算"):
            self.assertIn(said, field["help"])
        minutes = prm["fields"][keys.index("PRM_OWED_TELL_MIN")]
        self.assertEqual((minutes["type"], minutes["value"], minutes["min"], minutes["max"]), ("int", "20", 5, 240))
        again = prm["fields"][keys.index("PRM_OWED_TELL_AGAIN_MIN")]
        self.assertEqual((again["type"], again["value"], again["min"], again["max"]), ("int", "120", 0, 720))
        quiet = prm["fields"][keys.index("PRM_OWED_TELL_QUIET")]
        self.assertEqual(keys.index("PRM_OWED_TELL_QUIET"), keys.index("PRM_OWED_TELL_AGAIN_MIN") + 1)
        self.assertEqual((quiet["type"], quiet["value"], quiet.get("empty_ok")), ("text", "23:00-08:00", True))
        self.assertIn("下班时段自动回复", quiet["help"])
        self.assertEqual(adv.normalize("PRM_OWED_TELL_QUIET", ""), "")          # (set empty: never held)
        self.assertEqual(adv.normalize("PRM_OWED_TELL_QUIET", None), "23:00-08:00")
        self.assertEqual(adv.validate_updates({"PRM_OWED_TELL_QUIET": ""}, {}), {})
        self.assertEqual(adv.validate_updates({"PRM_OWED_TELL_QUIET": "22:30-07:30"}, {}), {})
        for f in (minutes, again, quiet):
            self.assertEqual([r["key"] for r in f["requires"]], ["PRM_COPILOT", "PRM_OWED_TELL"])
        for key, bad in (("PRM_OWED_TELL", "maybe"), ("PRM_OWED_TELL_MIN", "4"), ("PRM_OWED_TELL_MIN", "241"),
                         ("PRM_OWED_TELL_AGAIN_MIN", "10"), ("PRM_OWED_TELL_AGAIN_MIN", "721"),
                         ("PRM_OWED_TELL_QUIET", "25:00-08:00"), ("PRM_OWED_TELL_QUIET", "23:00")):
            status, body = _request("/api/advanced", "POST", {"values": {key: bad}})
            self.assertFalse(body["ok"])
            self.assertEqual(list(body["errors"]), [key], body)
        self.assertEqual(adv.validate_updates({"PRM_OWED_TELL": "on", "PRM_OWED_TELL_MIN": "5",
                                               "PRM_OWED_TELL_AGAIN_MIN": "0"}, {}), {})
        self.assertEqual(adv.normalize("PRM_OWED_TELL", "yes"), "on")

    def test_account_find_follows_the_owed_tell_quiet_hours_off_by_default(self):
        """PRM_ACCOUNT_FIND (达人的平台号自己找, 2026-11-26): an on/off switch right after PRM_OWED_TELL_QUIET, off by
        default, Windows only, used with the copilot on; its help names the two answers and that nothing goes to her;
        a bad value is refused on its own field."""
        from src.web import advanced_config as adv

        groups = _request("/api/advanced")[1]["groups"]
        prm = next(g for g in groups if g["id"] == "prm")
        keys = [f["key"] for f in prm["fields"]]
        self.assertEqual(keys.index("PRM_ACCOUNT_FIND"), keys.index("PRM_OWED_TELL_QUIET") + 1)
        field = prm["fields"][keys.index("PRM_ACCOUNT_FIND")]
        self.assertEqual((field["type"], field["value"], field["label"]), ("onoff", "off", "达人的平台号机器人自己找"))
        self.assertEqual(field["platform"], adv.WCDB_ONLY)
        self.assertEqual([r["key"] for r in field["requires"]], ["PRM_COPILOT"])
        for said in ("是这个号 编号", "不是这个号 编号", "管理员 wxid", "什么都不会发给达人或群", "最后 4 位"):
            self.assertIn(said, field["help"])
        status, body = _request("/api/advanced", "POST", {"values": {"PRM_ACCOUNT_FIND": "maybe"}})
        self.assertFalse(body["ok"])
        self.assertEqual(list(body["errors"]), ["PRM_ACCOUNT_FIND"], body)
        self.assertEqual(adv.validate_updates({"PRM_ACCOUNT_FIND": "on"}, {}), {})
        self.assertEqual(adv.normalize("PRM_ACCOUNT_FIND", "yes"), "on")

    def test_link_resolve_follows_the_account_find_off_by_default(self):
        """PRM_LINK_RESOLVE (主页短链接认号, 2026-12-02): an on/off switch right after PRM_ACCOUNT_FIND, off by default,
        Windows only, used with the copilot and PRM_ACCOUNT_FIND on; its help says what is asked, the limits, that no
        address is kept and that nothing is asked while off; a bad value is refused on its own field."""
        from src.web import advanced_config as adv

        groups = _request("/api/advanced")[1]["groups"]
        prm = next(g for g in groups if g["id"] == "prm")
        keys = [f["key"] for f in prm["fields"]]
        self.assertEqual(keys.index("PRM_LINK_RESOLVE"), keys.index("PRM_ACCOUNT_FIND") + 1)
        field = prm["fields"][keys.index("PRM_LINK_RESOLVE")]
        self.assertEqual((field["type"], field["value"], field["label"]), ("onoff", "off", "小红书短链接问一下是谁的主页"))
        self.assertEqual(field["platform"], adv.WCDB_ONLY)
        self.assertEqual([r["key"] for r in field["requires"]], ["PRM_COPILOT", "PRM_ACCOUNT_FIND"])
        for said in ("xhslink.com", "3 下", "5 秒", "一小时最多 12 个", "只问一次", "从不打开主页本身", "编号对上了",
                     "地址不存、不写进日志", "抖音的短链接不问", "一个请求都不发"):
            self.assertIn(said, field["help"])
        self.assertNotIn("！", field["help"])
        status, body = _request("/api/advanced", "POST", {"values": {"PRM_LINK_RESOLVE": "maybe"}})
        self.assertFalse(body["ok"])
        self.assertEqual(list(body["errors"]), ["PRM_LINK_RESOLVE"], body)
        self.assertEqual(adv.validate_updates({"PRM_LINK_RESOLVE": "on"}, {}), {})
        self.assertEqual(adv.normalize("PRM_LINK_RESOLVE", "yes"), "on")

    def test_account_card_follows_the_link_resolve_off_by_default(self):
        """PRM_ACCOUNT_CARD (达人资料卡 · 平台号, 2026-12-02): an on/off switch right after PRM_LINK_RESOLVE (which follows
        PRM_ACCOUNT_FIND), off by default,
        Windows only, used with the copilot on; its help names the commands, that nothing goes to her and the last 4;
        a bad value is refused on its own field."""
        from src.web import advanced_config as adv

        groups = _request("/api/advanced")[1]["groups"]
        prm = next(g for g in groups if g["id"] == "prm")
        keys = [f["key"] for f in prm["fields"]]
        self.assertEqual(keys.index("PRM_ACCOUNT_CARD"), keys.index("PRM_LINK_RESOLVE") + 1)
        field = prm["fields"][keys.index("PRM_ACCOUNT_CARD")]
        self.assertEqual((field["type"], field["value"], field["label"]), ("onoff", "off", "达人资料卡：记下她发过的平台号"))
        self.assertEqual(field["platform"], adv.WCDB_ONLY)
        self.assertEqual([r["key"] for r in field["requires"]], ["PRM_COPILOT"])
        for said in ("号 名字 1", "号 名字 不对", "资料卡 名字", "号 名字 抖音号 号码", "管理员 wxid", "什么都不会发给达人或群",
                     "最后 4 位", "90 天"):
            self.assertIn(said, field["help"])
        status, body = _request("/api/advanced", "POST", {"values": {"PRM_ACCOUNT_CARD": "maybe"}})
        self.assertFalse(body["ok"])
        self.assertEqual(list(body["errors"]), ["PRM_ACCOUNT_CARD"], body)
        self.assertEqual(adv.validate_updates({"PRM_ACCOUNT_CARD": "on"}, {}), {})
        self.assertEqual(adv.normalize("PRM_ACCOUNT_CARD", "yes"), "on")

    def test_picture_text_is_shown_right_after_the_recent_chat_off_by_default(self):
        """PRM_PICTURE_TEXT (认出图片里的字给起草用, 2026-11-23): an on/off switch right after PRM_DRAFT_RECENT_CHAT, off by
        default, Windows only (the help says it reads nothing on a Mac), used with the copilot on; a bad value is
        refused on its own field."""
        from src.web import advanced_config as adv

        groups = _request("/api/advanced")[1]["groups"]
        prm = next(g for g in groups if g["id"] == "prm")
        keys = [f["key"] for f in prm["fields"]]
        self.assertEqual(keys.index("PRM_PICTURE_TEXT"), keys.index("PRM_DRAFT_RECENT_CHAT") + 1)
        field = prm["fields"][keys.index("PRM_PICTURE_TEXT")]
        self.assertEqual((field["type"], field["value"], field["label"]), ("onoff", "off", "认出图片里的字给起草用"))
        self.assertEqual(field["platform"], adv.WCDB_ONLY)
        self.assertEqual([r["key"] for r in field["requires"]], ["PRM_COPILOT"])
        for said in ("只在 Windows 这台电脑上起作用", "Mac 上什么都不读", "（图里的字：…）", "聊天记录", "最多 4 张",
                     "打码", "8 秒", "20 秒"):
            self.assertIn(said, field["help"])
        status, body = _request("/api/advanced", "POST", {"values": {"PRM_PICTURE_TEXT": "maybe"}})
        self.assertFalse(body["ok"])
        self.assertEqual(list(body["errors"]), ["PRM_PICTURE_TEXT"], body)
        self.assertEqual(adv.validate_updates({"PRM_PICTURE_TEXT": "on"}, {}), {})
        self.assertEqual(adv.normalize("PRM_PICTURE_TEXT", "yes"), "on")

    def test_record_pictures_is_shown_right_after_the_picture_text_off_by_default(self):
        """PRM_RECORD_PICTURES (聊天记录里的图也交给起草, 2026-11-23): an on/off switch right after PRM_PICTURE_TEXT, off by
        default, Windows only, used with the copilot on; the help says what goes with the job and what never; a bad
        value is refused on its own field."""
        from src.web import advanced_config as adv

        groups = _request("/api/advanced")[1]["groups"]
        prm = next(g for g in groups if g["id"] == "prm")
        keys = [f["key"] for f in prm["fields"]]
        self.assertEqual(keys.index("PRM_RECORD_PICTURES"), keys.index("PRM_PICTURE_TEXT") + 1)
        field = prm["fields"][keys.index("PRM_RECORD_PICTURES")]
        self.assertEqual((field["type"], field["value"], field["label"]),
                         ("onoff", "off", "聊天记录里的图也交给起草（对图库、模型看图）"))
        self.assertEqual(field["platform"], adv.WCDB_ONLY)
        self.assertEqual([r["key"] for r in field["requires"]], ["PRM_COPILOT"])
        for said in ("只在 Windows 这台电脑上起作用", "最多 4 张", "不算她发的附件", "不会发回给她", "帽子图库",
                     "老板和我们发的不算", "关着（默认）时和以前一样"):
            self.assertIn(said, field["help"])
        status, body = _request("/api/advanced", "POST", {"values": {"PRM_RECORD_PICTURES": "maybe"}})
        self.assertFalse(body["ok"])
        self.assertEqual(list(body["errors"]), ["PRM_RECORD_PICTURES"], body)
        self.assertEqual(adv.validate_updates({"PRM_RECORD_PICTURES": "on"}, {}), {})
        self.assertEqual(adv.normalize("PRM_RECORD_PICTURES", "yes"), "on")

    def test_card_waybill_is_shown_right_after_the_record_pictures_off_by_default(self):
        """PRM_CARD_WAYBILL (读快递小程序卡片上的运单号, 2026-11-27): an on/off switch right after PRM_RECORD_PICTURES, off by
        default, Windows only, used with the copilot on; the help says what the line becomes, that only the card's own
        picture is read and what the drafting model is told; a bad value is refused on its own field."""
        from src.web import advanced_config as adv

        groups = _request("/api/advanced")[1]["groups"]
        prm = next(g for g in groups if g["id"] == "prm")
        keys = [f["key"] for f in prm["fields"]]
        self.assertEqual(keys.index("PRM_CARD_WAYBILL"), keys.index("PRM_OPEN_PICTURES") + 1)   # (2026-12-03)
        field = prm["fields"][keys.index("PRM_CARD_WAYBILL")]
        self.assertEqual((field["type"], field["value"], field["label"]), ("onoff", "off", "读快递小程序卡片上的运单号"))
        self.assertEqual(field["platform"], adv.WCDB_ONLY)
        self.assertEqual([r["key"] for r in field["requires"]], ["PRM_COPILOT"])
        for said in ("只在 Windows 这台电脑上起作用", "（卡片上的运单号：SF…）", "不截屏", "（卡片上的字：…）",
                     "（卡片上的运单号：没读到）", "waerrpage", "不要再请她发", "jst.return_order", "8 秒",
                     "关着（默认）时和以前一样"):
            self.assertIn(said, field["help"])
        status, body = _request("/api/advanced", "POST", {"values": {"PRM_CARD_WAYBILL": "maybe"}})
        self.assertFalse(body["ok"])
        self.assertEqual(list(body["errors"]), ["PRM_CARD_WAYBILL"], body)
        self.assertEqual(adv.validate_updates({"PRM_CARD_WAYBILL": "on"}, {}), {})
        self.assertEqual(adv.normalize("PRM_CARD_WAYBILL", "yes"), "on")

    def test_open_pictures_is_shown_right_after_the_record_pictures_off_by_default(self):
        """PRM_OPEN_PICTURES (没下载的图，机器人自己在微信里点开, 2026-12-03): an on/off switch right after PRM_RECORD_PICTURES,
        off by default, Windows only, used with the copilot on; the help says what is opened, for whom, how often, and
        that nothing is typed into a chat; a bad value is refused on its own field."""
        from src.web import advanced_config as adv

        groups = _request("/api/advanced")[1]["groups"]
        prm = next(g for g in groups if g["id"] == "prm")
        keys = [f["key"] for f in prm["fields"]]
        self.assertEqual(keys.index("PRM_OPEN_PICTURES"), keys.index("PRM_RECORD_PICTURES") + 1)
        field = prm["fields"][keys.index("PRM_OPEN_PICTURES")]
        self.assertEqual((field["type"], field["value"], field["label"]),
                         ("onoff", "off", "没下载的图，机器人自己在微信里点开"))
        self.assertEqual(field["platform"], adv.WCDB_ONLY)
        self.assertEqual([r["key"] for r in field["requires"]], ["PRM_COPILOT"])
        for said in ("只在 Windows 这台电脑上起作用", "聊天记录", "缩略图", "从不在聊天框里打字", "最多点 2 次", "20 秒",
                     "12 次", "关着（默认）时和以前一样"):
            self.assertIn(said, field["help"])
        status, body = _request("/api/advanced", "POST", {"values": {"PRM_OPEN_PICTURES": "maybe"}})
        self.assertFalse(body["ok"])
        self.assertEqual(list(body["errors"]), ["PRM_OPEN_PICTURES"], body)
        self.assertEqual(adv.validate_updates({"PRM_OPEN_PICTURES": "on"}, {}), {})

    def test_picture_fetch_is_shown_right_before_the_catch_up_hours_off_by_default(self):
        """PRM_PICTURE_FETCH (取图排队, 2026-12-08): an on/off switch right before PRM_CATCHUP_HOURS
        (the places among the pictures' settings are pinned by their neighbours' tests), off by default, Windows only, used with the copilot on; the help says what is queued, how
        it is fetched and how often, that the window needs PRM_OPEN_PICTURES, that the admin is told nothing new; a bad
        value is refused on its own field."""
        from src.web import advanced_config as adv

        groups = _request("/api/advanced")[1]["groups"]
        prm = next(g for g in groups if g["id"] == "prm")
        keys = [f["key"] for f in prm["fields"]]
        self.assertEqual(keys.index("PRM_CATCHUP_HOURS"), keys.index("PRM_PICTURE_FETCH") + 1)
        field = prm["fields"][keys.index("PRM_PICTURE_FETCH")]
        self.assertEqual((field["type"], field["value"], field["label"]), ("onoff", "off", "取图排队：图一来就取，取到为止"))
        self.assertEqual(field["platform"], adv.WCDB_ONLY)
        self.assertEqual([r["key"] for r in field["requires"]], ["PRM_COPILOT"])
        for said in ("只在 Windows 这台电脑上起作用", "缩略图", "聊天记录", "48 小时", "每 10 分钟",
                     "「没下载的图，机器人自己在微信里点开」也开着时", "2 分钟后", "15 分钟后", "2 小时后", "最多 30 次",
                     "最多 12 次", "有回复要发时先发回复", "不告诉管理员任何新的话", "关着（默认）时和以前一样"):
            self.assertIn(said, field["help"])
        status, body = _request("/api/advanced", "POST", {"values": {"PRM_PICTURE_FETCH": "maybe"}})
        self.assertFalse(body["ok"])
        self.assertEqual(list(body["errors"]), ["PRM_PICTURE_FETCH"], body)
        self.assertEqual(adv.validate_updates({"PRM_PICTURE_FETCH": "on"}, {}), {})
        self.assertEqual(adv.normalize("PRM_PICTURE_FETCH", "yes"), "on")

    def test_group_auto_name_and_its_template_follow_the_name_wait(self):
        """PRM_GROUP_AUTO_NAME and PRM_GROUP_NAME_TEMPLATE (新群自动起名, 2026-12-03) right after PRM_GROUP_NAME_WAIT_HOURS:
        off by default, Windows only; the template 「{品牌}&{称呼}」, used with the switch on; a template without {称呼}
        is refused on its own field."""
        from src.web import advanced_config as adv

        groups = _request("/api/advanced")[1]["groups"]
        prm = next(g for g in groups if g["id"] == "prm")
        keys = [f["key"] for f in prm["fields"]]
        at = keys.index("PRM_GROUP_NAME_WAIT_HOURS")
        self.assertEqual(keys[at + 1:at + 3], ["PRM_GROUP_AUTO_NAME", "PRM_GROUP_NAME_TEMPLATE"])
        switch, template = prm["fields"][at + 1], prm["fields"][at + 2]
        self.assertEqual((switch["type"], switch["value"], switch["platform"]), ("onoff", "off", adv.WCDB_ONLY))
        self.assertEqual((template["type"], template["value"]), ("text", "{品牌}&{称呼}"))
        self.assertEqual([r["key"] for r in template["requires"]], ["PRM_GROUP_AUTO_NAME"])
        for said in ("每个群每天最多试一次", "只有群主能改", "已经有群名的群从不改", "已给新群起名", "关着（默认）时和以前一样"):
            self.assertIn(said, switch["help"])
        status, body = _request("/api/advanced", "POST", {"values": {"PRM_GROUP_AUTO_NAME": "on",
                                                                    "PRM_GROUP_NAME_TEMPLATE": "{品牌}的群"}})
        self.assertFalse(body["ok"])
        self.assertEqual(list(body["errors"]), ["PRM_GROUP_NAME_TEMPLATE"], body)
        # (the switch off: a template it does not use is no reason to refuse anything, review 2026-12-03 #11)
        self.assertEqual(adv.validate_updates({"PRM_GROUP_NAME_TEMPLATE": "{品牌}的群"}, {}), {})
        self.assertEqual(adv.validate_updates({"PRM_GROUP_AUTO_NAME": "on", "PRM_GROUP_NAME_TEMPLATE": "{称呼}合作群"},
                                              {}), {})

    def test_ship_each_package_is_shown_right_after_the_card_waybill_off_by_default(self):
        """PRM_SHIP_EACH_PACKAGE (分包的单号一包一包告诉达人, 2026-12-01): an on/off switch right after PRM_CARD_WAYBILL, off by
        default, used with the copilot on; the help says it needs the 聚水潭 sync, what a batch's notice says, that a
        label only printed never counts, and what happens to 已签收; a bad value is refused on its own field."""
        from src.web import advanced_config as adv

        groups = _request("/api/advanced")[1]["groups"]
        prm = next(g for g in groups if g["id"] == "prm")
        keys = [f["key"] for f in prm["fields"]]
        self.assertEqual(keys.index("PRM_SHIP_EACH_PACKAGE"), keys.index("PRM_CARD_WAYBILL") + 1)
        field = prm["fields"][keys.index("PRM_SHIP_EACH_PACKAGE")]
        self.assertEqual((field["type"], field["value"], field["label"]), ("onoff", "off", "分包的单号一包一包告诉达人"))
        self.assertEqual([r["key"] for r in field["requires"]], ["PRM_COPILOT"])
        for said in ("PRM_SAMPLE_SYNC_MIN", "只打了面单的不算", "还剩几顶", "最后一批说都发出了", "同一包从不说两次",
                     "先不标已签收", "关着（默认）时和以前一样", "worker 也要更新"):
            self.assertIn(said, field["help"])
        status, body = _request("/api/advanced", "POST", {"values": {"PRM_SHIP_EACH_PACKAGE": "maybe"}})
        self.assertFalse(body["ok"])
        self.assertEqual(list(body["errors"]), ["PRM_SHIP_EACH_PACKAGE"], body)
        self.assertEqual(adv.validate_updates({"PRM_SHIP_EACH_PACKAGE": "on"}, {}), {})
        self.assertEqual(adv.normalize("PRM_SHIP_EACH_PACKAGE", "yes"), "on")

    def test_task_words_is_shown_right_after_the_task_stage_off_by_default(self):
        """PRM_TASK_WORDS (「做事」：管理员说大白话改任务, 2026-12-01): an on/off switch right after PRM_TASKS, off by default,
        Windows only, used with the copilot on and PRM_TASKS not off (shadow or on); the help says how to quote, that
        nothing changes before 「确认」, that a bare 1 is no confirmation, what is out of date; a bad value is refused on
        its own field."""
        from src.web import advanced_config as adv

        groups = _request("/api/advanced")[1]["groups"]
        prm = next(g for g in groups if g["id"] == "prm")
        keys = [f["key"] for f in prm["fields"]]
        self.assertEqual(keys.index("PRM_TASK_WORDS"), keys.index("PRM_TASKS") + 1)
        field = prm["fields"][keys.index("PRM_TASK_WORDS")]
        self.assertEqual((field["type"], field["value"]), ("onoff", "off"))
        self.assertEqual(field["platform"], adv.WCDB_ONLY)
        self.assertEqual([r["key"] for r in field["requires"]], ["PRM_COPILOT", "PRM_TASKS"])
        self.assertEqual(field["requires"][1].get("not"), "off")
        for said in ("引用「任务 T」那条通知", "「#N 草稿」通知", "我理解为", "回「确认」", "回 1 不算确认", "10 分钟",
                     "DeepSeek 不能编编码", "关着（默认）时和以前一模一样", "worker 也要更新"):
            self.assertIn(said, field["help"])
        status, body = _request("/api/advanced", "POST", {"values": {"PRM_TASK_WORDS": "maybe"}})
        self.assertFalse(body["ok"])
        self.assertEqual(list(body["errors"]), ["PRM_TASK_WORDS"], body)
        self.assertEqual(adv.validate_updates({"PRM_TASK_WORDS": "on"}, {}), {})
        self.assertEqual(adv.normalize("PRM_TASK_WORDS", "yes"), "on")

    def test_plan_is_shown_right_after_the_task_words_off_by_default_shadow_and_on(self):
        """PRM_PLAN (大脑试运行, 2026-12-01; 「开」 大脑正式版, 2026-12-02): an enum (off / shadow / on) right after
        PRM_TASK_WORDS, off by default, Windows only, used with the copilot on; the help says what the trial does (records
        and compares, nothing executed or sent) and what 「开」 does (the plan first, its draft and starts follow it, every
        write still behind 「执行」, the old flows when it cannot answer); no value of it is refused but the unknown."""
        from src.web import advanced_config as adv

        groups = _request("/api/advanced")[1]["groups"]
        prm = next(g for g in groups if g["id"] == "prm")
        keys = [f["key"] for f in prm["fields"]]
        self.assertEqual(keys.index("PRM_PLAN"), keys.index("PRM_TASK_WORDS") + 1)
        field = prm["fields"][keys.index("PRM_PLAN")]
        self.assertEqual((field["type"], field["value"], field["options"]), ("enum", "off", ["off", "shadow", "on"]))
        self.assertEqual(field["labels"]["on"], "开（大脑先定，草稿和要做的事跟着它）")
        self.assertEqual(field["platform"], adv.WCDB_ONLY)
        self.assertEqual([r["key"] for r in field["requires"]], ["PRM_COPILOT"])
        self.assertNotIn("refused", field)
        for said in ("试运行", "只记下来", "十分钟后", "（试运行）大脑看", "30 分钟最多一条", "一小时最多 6 条",
                     "什么都不执行、不发给达人", "关着（默认）时和以前一模一样", "worker 也要更新",
                     "打开「开」以后：大脑先定", "最多 40 秒", "「（大脑）…」", "照旧先预览、等你回「执行」",
                     "照老办法走，连着 3 次", "plan.model（空着就是 prm_provider.model）"):
            self.assertIn(said, field["help"])
        self.assertNotIn("没有「开」", field["help"])
        self.assertNotIn("v4-pro", field["help"])                    # (the owner 2026-12-02: 「不要用 pro」)
        self.assertEqual(adv.check_value("PRM_PLAN", "on"), "")
        self.assertEqual(adv.check_value("PRM_PLAN", "maybe"), "只能是 off / shadow / on")
        self.assertEqual(adv.validate_updates({"PRM_PLAN": "shadow"}, {}), {})
        self.assertEqual(adv.validate_updates({"PRM_PLAN": "on"}, {}), {})
        self.assertEqual(adv.normalize("PRM_PLAN", "Shadow"), "shadow")
        self.assertEqual(adv.normalize("PRM_PLAN", "ON"), "on")

    def test_platform_generic_is_shown_right_after_the_plan_off_by_default(self):
        """PRM_PLATFORM_GENERIC (万能工具, 2026-12-03): an on/off switch right after PRM_PLAN, off by default, Windows only,
        used with the copilot on; the help says the three families, that every write is previewed and waits for 「执行」,
        that the worker needs platforms.generic; a bad value is refused on its own field."""
        from src.web import advanced_config as adv

        groups = _request("/api/advanced")[1]["groups"]
        prm = next(g for g in groups if g["id"] == "prm")
        keys = [f["key"] for f in prm["fields"]]
        self.assertEqual(keys.index("PRM_PLATFORM_GENERIC"), keys.index("PRM_PLAN") + 1)
        field = prm["fields"][keys.index("PRM_PLATFORM_GENERIC")]
        self.assertEqual((field["type"], field["value"]), ("onoff", "off"))
        self.assertEqual(field["platform"], adv.WCDB_ONLY)
        self.assertEqual([r["key"] for r in field["requires"]], ["PRM_COPILOT"])
        for said in ("小红书新建定向计划", "往她在跑的计划里加", "抖音指定达人专属佣金", "先预览", "「执行」",
                     "platforms.generic", "关着（默认）时和以前一模一样", "worker 也要更新"):
            self.assertIn(said, field["help"])
        status, body = _request("/api/advanced", "POST", {"values": {"PRM_PLATFORM_GENERIC": "maybe"}})
        self.assertFalse(body["ok"])
        self.assertEqual(list(body["errors"]), ["PRM_PLATFORM_GENERIC"], body)
        self.assertEqual(adv.validate_updates({"PRM_PLATFORM_GENERIC": "on"}, {}), {})
        self.assertEqual(adv.normalize("PRM_PLATFORM_GENERIC", "yes"), "on")

    def test_followup_daily_is_shown_right_after_the_ship_each_package_off_by_default(self):
        """PRM_FOLLOWUP_DAILY (到样跟进名单, 2026-12-01): an on/off switch right after PRM_SHIP_EACH_PACKAGE, off by default,
        Windows only, used with the copilot on; its time right after it (09:30, needs the switch); the help says what is
        listed, how to answer, what the bot cannot see and that nothing goes to her by itself; a bad value is refused on
        its own field."""
        from src.web import advanced_config as adv

        groups = _request("/api/advanced")[1]["groups"]
        prm = next(g for g in groups if g["id"] == "prm")
        keys = [f["key"] for f in prm["fields"]]
        self.assertEqual(keys.index("PRM_FOLLOWUP_DAILY"), keys.index("PRM_SHIP_EACH_PACKAGE") + 1)
        self.assertEqual(keys.index("PRM_FOLLOWUP_DAILY_AT"), keys.index("PRM_FOLLOWUP_DAILY") + 1)
        field = prm["fields"][keys.index("PRM_FOLLOWUP_DAILY")]
        self.assertEqual((field["type"], field["value"], field["label"]), ("onoff", "off", "每天早上发到样跟进名单"))
        self.assertEqual(field["platform"], adv.WCDB_ONLY)
        self.assertEqual([r["key"] for r in field["requires"]], ["PRM_COPILOT"])
        for said in ("没说收到", "收到了没下文", "快到 45 天", "到 45 天", "跟进 1 3", "跟进 2 改 你的话", "跟进 2 不用",
                     "看不到她开没开播", "不回就什么都不发", "管理员 wxid", "关着（默认）时和以前一样",
                     "「改」后面空一格或者加冒号", "请引用那份名单再回", "单独回数字不算", "签收后问一句发的地方"):
            self.assertIn(said, field["help"])
        when = prm["fields"][keys.index("PRM_FOLLOWUP_DAILY_AT")]
        self.assertEqual((when["type"], when["value"]), ("text", "09:30"))
        self.assertEqual([r["key"] for r in when["requires"]], ["PRM_COPILOT", "PRM_FOLLOWUP_DAILY"])
        self.assertEqual(adv.normalize("PRM_FOLLOWUP_DAILY_AT", ""), "09:30")
        for key, bad in (("PRM_FOLLOWUP_DAILY", "maybe"), ("PRM_FOLLOWUP_DAILY_AT", "12:30"),
                         ("PRM_FOLLOWUP_DAILY_AT", "4:00"), ("PRM_FOLLOWUP_DAILY_AT", "早上")):
            status, body = _request("/api/advanced", "POST", {"values": {key: bad}})
            self.assertFalse(body["ok"])
            self.assertEqual(list(body["errors"]), [key], body)
        self.assertEqual(adv.validate_updates({"PRM_FOLLOWUP_DAILY": "on", "PRM_FOLLOWUP_DAILY_AT": "08:00"}, {}), {})
        self.assertEqual(adv.normalize("PRM_FOLLOWUP_DAILY", "yes"), "on")

    def test_sample_site_tiers_is_shown_after_the_handcards_off_by_default(self):
        """PRM_SAMPLE_SITE_TIERS (选款链接按档位定能选几顶, 2026-11-18): an on/off switch right after PRM_HANDCARDS, off by
        default, used with the copilot on (the site's own switches are .env only: the help says it needs
        PRM_SAMPLE_SITE_MIN); a bad value is refused on its own field."""
        from src.web import advanced_config as adv

        groups = _request("/api/advanced")[1]["groups"]
        prm = next(g for g in groups if g["id"] == "prm")
        keys = [f["key"] for f in prm["fields"]]
        self.assertEqual(keys.index("PRM_SAMPLE_SITE_TIERS"), keys.index("PRM_HANDCARDS") + 1)
        field = prm["fields"][keys.index("PRM_SAMPLE_SITE_TIERS")]
        self.assertEqual((field["type"], field["value"], field["label"]), ("onoff", "off", "选款链接按档位定能选几顶"))
        self.assertEqual([r["key"] for r in field["requires"]], ["PRM_COPILOT"])
        for said in ("PRM_SAMPLE_SITE_MIN", "一档「3 款」最多选 3 顶", "开不开专场、哪天播", "「无销售数据」", "请 worker 查",
                     "一分钟后再点一次"):
            self.assertIn(said, field["help"])
        status, body = _request("/api/advanced", "POST", {"values": {"PRM_SAMPLE_SITE_TIERS": "maybe"}})
        self.assertFalse(body["ok"])
        self.assertEqual(list(body["errors"]), ["PRM_SAMPLE_SITE_TIERS"], body)
        self.assertEqual(adv.validate_updates({"PRM_SAMPLE_SITE_TIERS": "on"}, {}), {})
        self.assertEqual(adv.normalize("PRM_SAMPLE_SITE_TIERS", "yes"), "on")

    def test_the_wechat_switches_of_friend_adds_and_boss_groups_are_shown_off_by_default(self):
        """PRM_FRIEND_ADD_AUTO_LINK and PRM_FRIEND_ADD_WECHAT (加微信在微信里, 2026-11-16) right after PRM_FRIEND_ADD_REMARK,
        used with PRM_FRIEND_ADD on; PRM_GROUPS_WECHAT_PICK (老板拉的群在微信里选) right after PRM_GROUP_OURS, used with
        PRM_BOSS_GROUPS on; all off by default, a bad value refused on its own field (never on PRM_FRIEND_ADD's)."""
        from src.web import advanced_config as adv

        groups = _request("/api/advanced")[1]["groups"]
        prm = next(g for g in groups if g["id"] == "prm")
        keys = [f["key"] for f in prm["fields"]]
        fields = {f["key"]: f for f in prm["fields"]}
        at = keys.index("PRM_FRIEND_ADD_REMARK") + 1
        self.assertEqual(keys[at:at + 2], ["PRM_FRIEND_ADD_AUTO_LINK", "PRM_FRIEND_ADD_WECHAT"])
        self.assertEqual(keys.index("PRM_GROUPS_WECHAT_PICK"), keys.index("PRM_GROUP_OURS") + 1)
        for key, needs, said in (("PRM_FRIEND_ADD_AUTO_LINK", "PRM_FRIEND_ADD", "不是她 编号"),
                                 ("PRM_FRIEND_ADD_WECHAT", "PRM_FRIEND_ADD", "是她 编号"),
                                 ("PRM_GROUPS_WECHAT_PICK", "PRM_BOSS_GROUPS", "接群 群名")):
            field = fields[key]
            self.assertEqual((field["type"], field["value"]), ("onoff", "off"), key)
            self.assertEqual([r["key"] for r in field["requires"]], [needs], key)
            self.assertIn(said, field["help"])
            status, body = _request("/api/advanced", "POST", {"values": {key: "maybe"}})
            self.assertFalse(body["ok"])
            self.assertEqual(list(body["errors"]), [key], body)
            self.assertEqual(adv.validate_updates({key: "on"}, {}), {})
            self.assertEqual(adv.normalize(key, "yes"), "on")

    def test_friend_add_auto_and_its_hours_follow_the_wechat_switches_of_friend_adds(self):
        """PRM_FRIEND_ADD_AUTO (百应达人留了号就自动加, 2026-11-20) right after PRM_FRIEND_ADD_WECHAT, used with PRM_FRIEND_ADD
        on, off by default; PRM_FRIEND_ADD_AUTO_HOURS right after it (09:00-22:00, used with PRM_FRIEND_ADD_AUTO on);
        a bad value refused on its own field (the hours' message never lands on the switch's)."""
        from src.web import advanced_config as adv

        groups = _request("/api/advanced")[1]["groups"]
        prm = next(g for g in groups if g["id"] == "prm")
        keys = [f["key"] for f in prm["fields"]]
        fields = {f["key"]: f for f in prm["fields"]}
        at = keys.index("PRM_FRIEND_ADD_WECHAT") + 1
        self.assertEqual(keys[at:at + 2], ["PRM_FRIEND_ADD_AUTO", "PRM_FRIEND_ADD_AUTO_HOURS"])
        switch, hours = fields["PRM_FRIEND_ADD_AUTO"], fields["PRM_FRIEND_ADD_AUTO_HOURS"]
        self.assertEqual((switch["type"], switch["value"], switch["label"]), ("onoff", "off", "百应达人留了号就自动加"))
        self.assertEqual([r["key"] for r in switch["requires"]], ["PRM_FRIEND_ADD"])
        for said in ("添加该达人微信", "从不自动重试", "已自动发好友申请", "不会再加一次", "改完要重启机器人"):
            self.assertIn(said, switch["help"])
        self.assertEqual((hours["type"], hours["value"]), ("text", "09:00-22:00"))
        self.assertEqual([r["key"] for r in hours["requires"]], ["PRM_FRIEND_ADD_AUTO"])
        for key, bad in (("PRM_FRIEND_ADD_AUTO", "maybe"), ("PRM_FRIEND_ADD_AUTO_HOURS", "早上九点")):
            status, body = _request("/api/advanced", "POST", {"values": {key: bad}})
            self.assertFalse(body["ok"])
            self.assertEqual(list(body["errors"]), [key], body)
        self.assertEqual(adv.validate_updates({"PRM_FRIEND_ADD_AUTO": "on", "PRM_FRIEND_ADD_AUTO_HOURS": "08:00-20:00"},
                                              {}), {})
        self.assertEqual(adv.normalize("PRM_FRIEND_ADD_AUTO", "yes"), "on")
        self.assertEqual(adv.normalize("PRM_FRIEND_ADD_AUTO_HOURS", ""), "09:00-22:00")

    def test_reach_last_spoke_is_the_copilots_last_switch_off_by_default(self):
        """PRM_REACH_LAST_SPOKE (2026-11-11): what the bot starts itself goes where her side last spoke; an on/off switch
        at the end of the copilot's settings, off by default, used with the copilot on; a bad value is refused on its own
        field."""
        from src.web import advanced_config as adv

        groups = _request("/api/advanced")[1]["groups"]
        prm = next(g for g in groups if g["id"] == "prm")
        field = prm["fields"][-1]
        self.assertEqual((field["key"], field["type"], field["value"]), ("PRM_REACH_LAST_SPOKE", "onoff", "off"))
        self.assertEqual([r["key"] for r in field["requires"]], ["PRM_COPILOT"])
        self.assertIn("最近一句话", field["help"])
        status, body = _request("/api/advanced", "POST", {"values": {"PRM_REACH_LAST_SPOKE": "maybe"}})
        self.assertFalse(body["ok"])
        self.assertEqual(list(body["errors"]), ["PRM_REACH_LAST_SPOKE"], body)
        self.assertEqual(adv.validate_updates({"PRM_REACH_LAST_SPOKE": "on"}, {}), {})

    def test_wechat_review_is_shown_after_auto_register_off_by_default(self):
        """PRM_WECHAT_REVIEW (微信里审批草稿, src/prm/wechat_review.py, 2026-11-09): an on/off switch right after
        PRM_AUTO_REGISTER, off by default, used with the copilot on; a bad value is refused on its own field; on without
        ADMIN_WXID is not refused (待审批 says why)."""
        from src.web import advanced_config as adv

        groups = _request("/api/advanced")[1]["groups"]
        prm = next(g for g in groups if g["id"] == "prm")
        keys = [f["key"] for f in prm["fields"]]
        self.assertEqual(keys.index("PRM_WECHAT_REVIEW"), keys.index("PRM_AUTO_REGISTER") + 1)
        field = next(f for f in prm["fields"] if f["key"] == "PRM_WECHAT_REVIEW")
        self.assertEqual((field["type"], field["value"], field["requires"][0]["key"]), ("onoff", "off", "PRM_COPILOT"))
        status, body = _request("/api/advanced", "POST", {"values": {"PRM_WECHAT_REVIEW": "maybe"}})
        self.assertFalse(body["ok"])
        self.assertEqual(list(body["errors"]), ["PRM_WECHAT_REVIEW"], body)
        self.assertEqual(adv.validate_updates({"PRM_WECHAT_REVIEW": "on", "ADMIN_WXID": ""}, {}), {})

    def test_the_remark_can_be_saved_empty_and_stays_empty(self):
        """PRM_FRIEND_ADD_REMARK (加百应达人微信, 功能 R): unset shows the default; saved empty it stays empty (no remark),
        where any other empty text field would be its default; a bad one is refused on its own field."""
        def shown():
            groups = _request("/api/advanced")[1]["groups"]
            return next(f for g in groups for f in g["fields"] if f["key"] == "PRM_FRIEND_ADD_REMARK")

        self.assertEqual((shown()["value"], shown()["placeholder"]), ("抖音-{昵称}", "空着：不设备注"))
        status, body = _request("/api/advanced", "POST", {"values": {"PRM_FRIEND_ADD_REMARK": ""}})
        self.assertTrue(body["ok"], body)
        self.assertEqual(self.env_values()["PRM_FRIEND_ADD_REMARK"], "")
        self.assertEqual(shown()["value"], "")
        status, body = _request("/api/advanced", "POST", {"values": {"PRM_FRIEND_ADD_REMARK": "抖音-{昵称}{昵称}"}})
        self.assertFalse(body["ok"])
        self.assertIn("PRM_FRIEND_ADD_REMARK", body["errors"])
        self.assertNotIn("PRM_FRIEND_ADD", body["errors"])
        status, body = _request("/api/advanced", "POST", {"values": {"PRM_FRIEND_ADD_GREETING": ""}})
        self.assertTrue(body["ok"], body)                                       # (the greeting: empty is its default)
        self.assertEqual(self.env_values()["PRM_FRIEND_ADD_GREETING"], "您好，我是{品牌}，百应上联系您的～")

    def test_masked_secret_keeps_the_stored_one(self):
        status, body = _request("/api/advanced", "POST", {"values": {"CLAUDE_RELAY_TOKEN": "stor***0000",
                                                                     "SEND_TYPING_DELAY": "on"}})
        self.assertTrue(body["ok"], body)
        self.assertEqual(body["saved"], ["SEND_TYPING_DELAY"])
        self.assertEqual(self.env_values()["CLAUDE_RELAY_TOKEN"], "stored-secret-token-0000")

    def test_every_duplicate_of_a_key_is_replaced(self):
        self.env.write_text("SEND_QUIET=off\nAI_BACKEND=deepseek\nSEND_QUIET=on\n", encoding="utf-8")
        status, body = _request("/api/advanced", "POST", {"values": {"SEND_QUIET": "off"}})
        self.assertTrue(body["ok"], body)
        self.assertEqual(self.env.read_text(encoding="utf-8"), "SEND_QUIET=off\nAI_BACKEND=deepseek\nSEND_QUIET=off\n")

    def test_cross_origin_post_is_refused(self):
        before = self.env.read_text(encoding="utf-8")
        status, body = _request("/api/advanced", "POST", {"values": {"SEND_TYPING_DELAY": "on"}},
                                headers={"Origin": "http://evil.example"})
        self.assertEqual(status, 403)
        self.assertEqual(self.env.read_text(encoding="utf-8"), before)

    def test_a_get_with_a_body_does_not_write(self):
        before = self.env.read_text(encoding="utf-8")
        status, body = _request("/api/advanced", "GET", {"values": {"SEND_TYPING_DELAY": "on"}})
        self.assertEqual(status, 200)
        self.assertIn("groups", body)
        self.assertEqual(self.env.read_text(encoding="utf-8"), before)

    def test_bad_requests(self):
        for payload in (b"not json", {"values": {}}, {"values": "x"}, ["x"]):
            with self.subTest(payload=payload):
                status, body = _request("/api/advanced", "POST", payload)
                self.assertEqual(status, 200)
                self.assertFalse(body["ok"])


class AllowListMatchesValidateConfig(unittest.TestCase):
    """The table's ranges must agree with src/config.py::_validate_config.

    Range checks happen twice: per field in advanced_config.check_value and,
    as a backstop, in _validate_config. If someone changes one and not the
    other, either the console offers values the bot refuses or refuses values
    the bot accepts; probing the boundaries through _validate_config alone
    catches both.
    """

    def _validate_only(self, key, value, **extra):
        from src.config import _validate_config
        from src.web import advanced_config as adv

        merged = {k: adv.normalize(k, None) for k in adv.FIELDS}
        merged[key] = value
        merged.update(extra)
        try:
            _validate_config(adv._kwargs(merged))
        except RuntimeError as exc:
            return str(exc)
        return ""

    def test_numeric_boundaries(self):
        from src.web import advanced_config as adv

        for key, field in adv.FIELDS.items():
            if field["type"] not in ("int", "float"):
                continue
            step = 1 if field["type"] == "int" else 0.01
            lo, hi = field["min"], field["max"]
            with self.subTest(key=key):
                self.assertEqual(self._validate_only(key, str(lo)), "", f"{key}={lo} should pass")
                self.assertNotEqual(self._validate_only(key, str(lo - step)), "", f"{key} below min should fail")
                if field.get("max_exclusive"):
                    self.assertNotEqual(self._validate_only(key, str(hi)), "", f"{key}={hi} should fail")
                    self.assertEqual(self._validate_only(key, str(round(hi - step, 4))), "")
                else:
                    self.assertEqual(self._validate_only(key, str(hi)), "", f"{key}={hi} should pass")
                    self.assertNotEqual(self._validate_only(key, str(hi + step)), "", f"{key} above max should fail")

    def test_every_option_and_default_is_accepted(self):
        from src.web import advanced_config as adv

        for key, field in adv.FIELDS.items():
            with self.subTest(key=key):
                self.assertEqual(adv.check_value(key, field["default"]), "")
                for option in field.get("options", []):
                    self.assertEqual(adv.check_value(key, option), "")
                    self.assertEqual(self._validate_only(key, option), "")


class OnboardingManualKeyTests(_TempEnv):
    shared_text = ""
    local_text = ""

    def setUp(self):
        super().setUp()
        from src.web import server

        saved = dict(server._onboarding_data)
        self.addCleanup(lambda: (server._onboarding_data.clear(), server._onboarding_data.update(saved)))

    def test_rejects_a_malformed_key(self):
        status, body = _request("/api/onboarding/step2", "POST", {"bot_display_name": "bot", "wcdb_key": "abc"})
        self.assertFalse(body["ok"])
        self.assertNotIn("WCDB_KEY", self.env_values(self.local))

    def test_stores_a_typed_key_like_an_extracted_one(self):
        from src.web import server

        key = "ab" * 32
        status, body = _request("/api/onboarding/step2", "POST", {"bot_display_name": "bot", "wcdb_key": key})
        self.assertTrue(body["ok"], body)
        self.assertEqual(self.env_values(self.local)["WCDB_KEY"], key)
        self.assertEqual(server._onboarding_data["key"], key)
        self.assertEqual(os.environ["WCDB_KEY"], key)

    def test_without_a_key_nothing_is_written_to_the_machine_env(self):
        status, body = _request("/api/onboarding/step2", "POST", {"bot_display_name": "bot"})
        self.assertTrue(body["ok"])
        self.assertEqual(self.local.read_text(encoding="utf-8"), "")


class OnboardingStep3WithMachineEnv(_TempEnv):
    """With a separate machine .env.local the key stays out of the shared .env."""
    shared_text = ""
    local_text = ""

    def test_key_goes_to_the_machine_env_only(self):
        from src.web import server

        saved = dict(server._onboarding_data)
        self.addCleanup(lambda: (server._onboarding_data.clear(), server._onboarding_data.update(saved)))
        key = "cd" * 32
        _request("/api/onboarding/step2", "POST", {"bot_display_name": "bot", "wcdb_key": key})
        status, body = _request("/api/onboarding/step3", "POST", {"private_chat_enabled": True})
        self.assertTrue(body["ok"], body)
        self.assertNotIn("WCDB_KEY", self.env_values())
        self.assertEqual(self.env_values()["ONBOARDING_DONE"], "true")
        self.assertEqual(self.env_values(self.local)["WCDB_KEY"], key)


class OnboardingWritesOnlyTheGatewaysKeys(_TempEnv):
    shared_text = ""
    local_text = ""

    def test_step3_writes_the_private_chats_and_no_chat_switch(self):
        from src.web import server

        saved = dict(server._onboarding_data)
        self.addCleanup(lambda: (server._onboarding_data.clear(), server._onboarding_data.update(saved)))
        _request("/api/onboarding/step2", "POST", {"bot_display_name": "商务号", "wechat_groups": "*"})
        status, body = _request("/api/onboarding/step3", "POST", {"private_chat_enabled": True,
                                                                   "private_chats": "wxid_me"})
        self.assertTrue(body["ok"], body)
        values = self.env_values()
        self.assertEqual((values["PRIVATE_CHAT_ENABLED"], values["PRIVATE_CHATS"]), ("true", "wxid_me"))
        self.assertEqual(values["BOT_DISPLAY_NAME"], "商务号")
        for gone in ("AI_BACKEND", "DEEPSEEK_API_KEY", "FUN_ENABLED", "PROACTIVE_ENABLED", "STICKY_MENTION_ENABLED",
                     "FOLLOWUP_LISTEN_ENABLED", "WEB_SEARCH_ENABLED", "MODEL_ROUTE"):
            self.assertNotIn(gone, values)

    def test_there_is_no_fourth_step(self):
        status, body = _request("/api/onboarding/step4", "POST", {"fun_enabled": True})
        self.assertEqual(status, 405)


class LoadConfigNames(_TempEnv):
    shared_text = (
        "CHAT_PERSONA_PROFILE=custom\n"                 # an old chat-bot line: never read, never shown
        "WECHAT_GROUPS=%E6%B5%8B%E8%AF%95%2C%E7%BE%A4,%E8%AF%BB%E4%B9%A6%E7%BE%A4\n"
        "PRIVATE_CHATS=*\n"
    )

    def test_names_come_back_as_lists(self):
        _, body = _request("/api/load-config")
        cfg = body["config"]
        self.assertEqual(cfg["wechat_groups_list"], ["测试,群", "读书群"])
        self.assertEqual(cfg["private_chats_list"], [])
        self.assertFalse([k for k in cfg if k.startswith(("chat_", "yang_", "feishu_", "todo_"))])

    def test_saving_leaves_the_old_lines_alone(self):
        _, body = _request("/api/load-config")
        status, res = _request("/api/config", "POST", dict(body["config"]))
        self.assertTrue(res["ok"], res)
        self.assertEqual(self.env_values()["CHAT_PERSONA_PROFILE"], "custom")


class TheChatEndpointsAreGone(_TempEnv):
    def test_they_answer_nothing(self):
        for path in ("/api/sandbox/test", "/api/nicknames", "/api/todos/action", "/api/lots", "/api/welcome/templates"):
            with self.subTest(path=path):
                status, body = _request(path, "POST", {"message": "你好"})
                self.assertEqual(status, 405)
        for path in ("/api/nicknames/groups", "/api/todos", "/api/lots", "/api/welcome/templates"):
            with self.subTest(path=path):
                try:
                    status, body = _request(path)
                except ValueError:              # not JSON: the console page, no API behind the path
                    continue
                self.assertNotEqual((status, (body or {}).get("ok")), (200, True))


if __name__ == "__main__":
    unittest.main()
