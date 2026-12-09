"""agent 模式 (AGENT_MODE, 2026-12-09): the route's ``agent`` step (src/routing/steps.py) and the feed it fills.

With the switch on, a message of a chat the read switch (CLAUDE_RELAY_READ_CHATS) allows is recorded as an event the agent
long-polls (no words) and the route ends there, silently: the PRM drafting step never sees it, nothing is answered.  The admin's
own private chat is the exception for what the later steps take as theirs: an explicit ``cc …`` and the admin's commands go on
as ever; every other line of the admin is the agent's.  A failure of the step lets the route go on as without the switch.

Two parts: the step with a real router, relay and admin handler (``Gateway``), and the whole of it with the real WCDB backend over
a fake WeChat database, the relay HTTP server and PRM, wired as Bot.run wires them (tests/test_prm_catchup.py ``World``).
Every name, wxid and word is made up.
"""

import json
import logging
import urllib.error
import urllib.request
from types import SimpleNamespace
from unittest.mock import MagicMock

import pytest

from router_support import ADMIN, BOT, GROUP as ROUTER_GROUP, NOW, RouterCase, admin_msg, group_msg, private_msg
from test_prm import CREATOR
from test_prm_catchup import GROUP, ME, STRANGER, World, text_lines
from test_prm_route_redlines import heard

from src.admin import RELAY_HELP, AdminCommandHandler
from src.bot import Bot as WeBot
from src.config import BotConfig
from src.router import MessageRouter
from src.wechat.wcdb_backend import WcdbBackend
from router_support import TraceSpy
from src.relay import agent_events as feed_module
from src.relay import peek
from src.relay.http import serve
from src.relay.service import ClaudeRelay
from src.relay.store import RelayStore
from src.routing import steps as S
from src.routing.context import RouteContext

TOKEN = "t" * 32
COLLEAGUE = "wxid_colleague9"
SECRET = "机密话语XYZ"


# ── the step, one message at a time ───────────────────────────────────────

class Gateway(RouterCase):
    """A real router, relay and admin handler as the Bot makes them with AGENT_MODE on, and the feed the step fills."""

    def gateway(self, *, relay_only=False, mode="on", read="*", wxids=(), **config):
        router = self.router(**config)
        cfg = SimpleNamespace(
            claude_relay="on", claude_relay_token=TOKEN, claude_relay_host="127.0.0.1", claude_relay_port=0,
            claude_relay_prefix="cc", claude_relay_wxids=list(wxids), claude_relay_db=":memory:",
            claude_relay_max_chars=1500, admin_wxid=ADMIN, claude_relay_only="on" if relay_only else "off",
            claude_relay_read_chats=read, agent_mode=mode)
        self.now = [float(NOW)]
        self.relay = ClaudeRelay(cfg, store=RelayStore(":memory:"), clock=lambda: self.now[0],
                                 reserved=router._admin.is_command, extra_help=RELAY_HELP)
        router._claude_relay = self.relay
        allowed = peek.setting(cfg)
        sessions = {ADMIN: "管理员", ROUTER_GROUP: "测试群", "other@chatroom": "别的群"}         # (what the session list calls them)
        self.events = (feed_module.AgentEvents(cfg, TOKEN, clock=lambda: self.now[0],
                                               chat_ok=lambda chat: allowed.admits(sessions.get(chat, "陌生人")))
                       if mode == "on" else None)
        router._agent_events = self.events
        self.cfg = cfg
        return router

    def jobs(self) -> list:
        return self.relay.store.list_jobs(limit=1000)

    def heard(self) -> list:
        """The feed as the agent gets it: (kind, who, n, the chat's ref) of each event."""
        if self.events is None:
            return []
        return [(e["kind"], e["who"], e["n"], e["ref"]) for e in self.events.answer({"after": ["0"], "limit": ["200"]})[1]["events"]]


GROUP_MESSAGES = [
    dict(content="大家好"),
    dict(content=f"@{BOT} 你好", is_at_mentioned=True),
    dict(content="你刚才说的不对", is_reply_to_bot=True, quoted_content="上一句"),
    dict(content="cc 跑一下测试", sender_id=ADMIN, sender_name="管理员"),
    dict(content="同意好友", sender_id=ADMIN, sender_name="管理员"),
    dict(content="接群", sender_id=ADMIN, sender_name="管理员"),
    dict(content="\"新人\"加入了群聊", is_system_join=True, new_member_id="wxid_new"),
    dict(content="[图片]", msg_type=3),
    dict(content="[语音]", msg_type=34),
]


class TheSwitchOffIsTheRouteOfToday(Gateway):
    def cases(self):
        """Every kind of line the red lines of the route name: a group's, a stranger's, the admin's, a colleague's."""
        out = [group_msg(f"g{i}", **fields) for i, fields in enumerate(GROUP_MESSAGES)]
        for i, text in enumerate(("你好", "cc 跑测试", "同意", "拒绝", "同意好友", "帮助", "查状态", "cc 状态", "1", "[语音] 跑一下。")):
            out.append(admin_msg(f"a{i}", text, **({"msg_type": 34} if text.startswith("[语音]") else {})))
            out.append(private_msg(f"s{i}", text, sender_id="wxid_stranger"))
            out.append(private_msg(f"c{i}", text, sender_id=COLLEAGUE))
        out.append(admin_msg("a-pic", "[图片]", msg_type=3))
        out.append(admin_msg("a-sys", "你撤回了一条消息", msg_type=10000))
        return out

    def run_all(self, router):
        results = []
        for msg in self.cases():
            reply = router.handle(dict(msg))
            results.append((msg["message_id"], reply, self.trace.notes.get("ended_by"), tuple(self.trace.reasons)))
            self.trace.reasons.clear()
        return results, sorted((job["chat_id"], job["text"], job["kind"]) for job in self.jobs())

    def test_every_case_ends_where_it_ended_without_the_step_the_switch_off_or_the_feed_not_open(self):
        for relay_only in (False, True):
            wanted = None
            for how in ("the step is not in the chain", "the step, the switch off (no feed)"):
                router = self.gateway(relay_only=relay_only, mode="off", wxids=(ADMIN, COLLEAGUE))
                if how.startswith("the step is not"):
                    router._route_steps = tuple(step for step in router._route_steps if step.name != "agent")
                else:
                    self.assertIsNone(router._agent_events)
                    self.assertIn("agent", [step.name for step in router._route_steps])
                self.assertIsNone(self.relay.agent_events)
                got = self.run_all(router)
                self.assertTrue(got[1])                                    # (the cases do make relay jobs, and answers)
                self.assertNotIn("agent", [ended for _, _, ended, _ in got[0]])
                if wanted is None:
                    wanted = got
                self.assertEqual(got, wanted, (relay_only, how))

    def test_the_off_step_is_a_pass_and_never_looks_at_the_message(self):
        router = self.gateway(mode="off")
        ctx = RouteContext(router=router, msg=MagicMock(), trace=self.trace)
        assert S.agent(ctx) is None
        bare = SimpleNamespace(_config=SimpleNamespace(admin_wxid=ADMIN))
        assert S.agent(RouteContext(router=bare, msg=private_msg("x", "你好"), trace=self.trace)) is None
        assert S.agent(RouteContext(router=MagicMock(_agent_events=None), msg=private_msg("x", "你好"), trace=self.trace)) is None


class TheStepOn(Gateway):
    def test_a_group_message_is_one_event_and_nothing_else(self):
        for relay_only in (False, True):
            router = self.gateway(relay_only=relay_only)
            for i, fields in enumerate(GROUP_MESSAGES):
                assert router.handle(group_msg(f"g{relay_only}{i}", chat_id=f"{i}@chatroom", **fields)) is None, fields
                assert self.trace.notes["ended_by"] == "agent", fields
            assert self.jobs() == []
            heard = self.heard()
            assert len(heard) == len(GROUP_MESSAGES) and {(k, w) for k, w, _, _ in heard} == {("group", "other"), ("group", "system")}
            assert [w for _, w, _, _ in heard].count("system") == 1                      # (the join line)
            assert self.trace.redacted == "[交给 agent 的消息，内容不记录]" and self.trace.reasons[-1] == "agent"
            assert self.stored(router, f"g{relay_only}0") == 1                             # (kept as ever: persist came first)

    def test_a_strangers_private_message_is_an_event_a_cc_of_hers_too(self):
        router = self.gateway()
        for i, text in enumerate(("你好", "cc 跑一下测试", "同意", "同意好友", "[图片]")):
            assert router.handle(private_msg(f"s{i}", text, sender_id="wxid_stranger",
                                             **({"msg_type": 3} if text == "[图片]" else {}))) is None
            assert self.trace.notes["ended_by"] == "agent"
        assert self.jobs() == []
        [(kind, who, n, ref)] = self.heard()                                    # (one chat, one who, within 3 s: one event)
        assert (kind, who, n, ref) == ("private", "other", 5, peek.chat_ref(TOKEN, "wxid_stranger"))

    def test_the_admins_cc_still_becomes_a_cc_job_and_makes_no_event(self):
        for relay_only in (False, True):
            router = self.gateway(relay_only=relay_only)
            reply = router.handle(admin_msg("a1", "cc 跑一下测试"))
            assert reply and "#" in reply and self.trace.notes["ended_by"] == "claude_relay"
            for i, line in enumerate(("CC 查一下", "/cc 再查", "cc：用冒号", f"{ADMIN}: cc 带着引用前缀", "cc 状态", "cc 帮助")):
                assert router.handle(admin_msg(f"a-{i}", line)) is not None, line
                assert self.trace.notes["ended_by"] == "claude_relay", line
            assert self.heard() == [] and len(self.jobs()) >= 1

    def test_a_voice_that_says_cc_is_a_cc_job_and_one_that_does_not_is_the_agents(self):
        router = self.gateway()
        assert router.handle(admin_msg("v1", "[语音] cc 帮我查一下。", msg_type=34)) is not None
        assert self.trace.notes["ended_by"] == "claude_relay" and self.heard() == [] and len(self.jobs()) == 1
        assert router.handle(admin_msg("v2", "[语音] 随便聊聊。", msg_type=34)) is None
        assert self.trace.notes["ended_by"] == "agent" and len(self.jobs()) == 1 and len(self.heard()) == 1

    def test_the_admins_commands_still_run_and_make_no_event(self):
        for relay_only in (False, True):
            router = self.gateway(relay_only=relay_only)
            for i, text in enumerate(("查状态", "同意好友", f"{ADMIN}: 查状态", "添加好友 abcdef")):
                reply = router.handle(admin_msg(f"c{i}", text))
                assert reply and self.trace.notes["ended_by"] == "admin_command", text
            assert self.heard() == [] and self.jobs() == []
        # the help: the admin's own, as today; with CLAUDE_RELAY_ONLY the relay's (it is no ``is_command``: as before)
        for relay_only, ended in ((False, "admin_command"), (True, "claude_relay")):
            router = self.gateway(relay_only=relay_only)
            assert router.handle(admin_msg("h1", "帮助")) and self.trace.notes["ended_by"] == ended
            assert self.heard() == []

    def test_every_other_line_of_the_admin_is_the_agents_even_with_the_cc_left_out_allowed(self):
        """CLAUDE_RELAY_ONLY (every plain line is a cc task) does not count in AGENT_MODE: explicit cc only."""
        for relay_only in (False, True):
            router = self.gateway(relay_only=relay_only)
            for i, text in enumerate(("你好", "把这个款的价格改一下", "同意", "拒绝", "1", "执行 12", "ccc 不是前缀", "我要 cc 一下")):
                assert router.handle(admin_msg(f"p{i}", text)) is None, text
                assert self.trace.notes["ended_by"] == "agent", text
            assert router.handle(admin_msg("pic", "[图片]", msg_type=3)) is None and self.trace.notes["ended_by"] == "agent"
            assert router.handle(admin_msg("file", "[文件]", msg_type=49, file_name="表.xlsx")) is None
            assert self.trace.notes["ended_by"] == "agent"
            assert self.jobs() == []
            [(kind, who, n, ref)] = self.heard()
            assert (kind, who, n, ref) == ("private", "other", 10, peek.chat_ref(TOKEN, ADMIN))

    def test_an_answer_to_an_approval_claude_asked_stays_the_relays_and_a_plain_agree_is_the_agents(self):
        router = self.gateway()
        assert router.handle(admin_msg("y0", "cc 做点事")) is not None
        running = self.relay.next_job(0, ("admin",))
        self.now[0] += 5
        assert self.relay.ask(running["id"], {"tool": "Bash", "detail": "rm x"})["ask_id"]
        self.now[0] += 5
        assert router.handle(admin_msg("y1", "同意", timestamp=NOW + 10)) is not None
        assert self.trace.notes["ended_by"] == "claude_relay" and self.heard() == []
        assert router.handle(admin_msg("y2", "同意", timestamp=NOW + 10)) is None          # (nothing is pending now)
        assert self.trace.notes["ended_by"] == "agent" and len(self.heard()) == 1

    def test_another_allowed_person_keeps_their_cc_and_has_no_commands(self):
        router = self.gateway(wxids=(ADMIN, COLLEAGUE))
        assert router.handle(private_msg("k1", "cc 跑一下", sender_id=COLLEAGUE)) is not None
        assert self.trace.notes["ended_by"] == "claude_relay" and self.heard() == []
        assert router.handle(private_msg("k2", "同意好友", sender_id=COLLEAGUE)) is None
        assert self.trace.notes["ended_by"] == "agent"
        assert router.handle(private_msg("k3", "cc 跑一下", sender_id="wxid_stranger")) is None      # (not allowed: no task)
        assert self.trace.notes["ended_by"] == "agent" and len(self.jobs()) == 1

    def test_a_chat_the_read_switch_does_not_allow_is_not_heard_and_the_route_is_todays(self):
        router = self.gateway(read="管理员, 测试群")
        asked = []
        real = self.relay.explicit_request
        self.relay.explicit_request = lambda msg: (asked.append(msg["message_id"]), real(msg))[1]
        assert router.handle(admin_msg("a1", "你好")) is None and self.trace.notes["ended_by"] == "agent"
        assert router.handle(group_msg("g1", "大家好")) is None and self.trace.notes["ended_by"] == "agent"
        assert len(self.heard()) == 2
        assert router.handle(private_msg("s1", "你好", sender_id="wxid_stranger")) is None
        assert self.trace.notes["ended_by"] == "silence" and len(self.heard()) == 2 and asked == ["a1"]   # (not even looked at)
        assert router.handle(group_msg("g2", "大家好", chat_id="other@chatroom", group_name="别的群")) is None
        assert self.trace.notes["ended_by"] == "silence" and len(self.heard()) == 2
        # (the admin's cc in a chat not allowed: the relay's as ever; and her commands)
        router = self.gateway(read="测试群")
        assert router.handle(admin_msg("a2", "cc 跑一下")) is not None and self.trace.notes["ended_by"] == "claude_relay"
        assert router.handle(admin_msg("a3", "你好")) is None and self.trace.notes["ended_by"] == "silence"
        assert router.handle(admin_msg("a4", "帮助")) and self.trace.notes["ended_by"] == "admin_command"
        assert self.heard() == []

    def test_wechats_own_lines_are_system_events(self):
        router = self.gateway()
        assert router.handle(private_msg("w1", "你撤回了一条消息", sender_id="wxid_stranger", msg_type=10000)) is None
        assert router.handle(group_msg("w2", "拍了拍你", chat_id="7@chatroom", msg_type=49, msg_subtype=62)) is None
        assert router.handle(group_msg("w3", "红包提示", chat_id="8@chatroom", sender_id="")) is None
        assert router.handle(group_msg("w4", "有人说话", chat_id="9@chatroom")) is None
        assert [(k, w) for k, w, _, _ in self.heard()] == [("private", "system"), ("group", "system"), ("group", "system"),
                                                          ("group", "other")]

    def test_a_merged_burst_counts_its_lines_and_a_duplicate_makes_no_second_event(self):
        router = self.gateway()
        msg = private_msg("b1", "一\n二\n三", sender_id="wxid_stranger", _burst_count=3)
        assert router.handle(dict(msg)) is None
        assert self.heard()[0][2] == 3
        assert router.handle(dict(msg)) is None and self.trace.notes["ended_by"] == "persist"      # (the same message again)
        assert len(self.heard()) == 1 and self.heard()[0][2] == 3

    def test_the_time_of_the_line_is_the_events_time(self):
        router = self.gateway()
        router.handle(private_msg("t1", "你好", sender_id="wxid_stranger", timestamp=NOW - 40))
        router.handle(group_msg("t2", "大家好", chat_id="3@chatroom", timestamp=NOW - 20))
        assert [e["at"] for e in self.events.answer({})[1]["events"]] == [NOW - 40, NOW - 20]


class APictureOrFileOfTheAdminRidesWithTheNextCc(Gateway):
    """The relay holds an allowed person's picture or file for their next cc task (``handle``); with AGENT_MODE the same line is
    also the agent's event, and the hold is the same hold (``hold_attachment``), without the reply CLAUDE_RELAY_ONLY gives."""

    def make_file(self, name="图.png", data=b"\x89PNG\r\n\x1a\n" + b"\x00" * 16):
        import tempfile
        from pathlib import Path

        path = Path(tempfile.mkdtemp(prefix="agent-events-test-")) / name
        path.write_bytes(data)
        return str(path)

    def held(self, chat=ADMIN):
        return [(item.kind, item.msg["message_id"]) for item in self.relay._held.get(chat, [])]

    def test_a_picture_then_cc_takes_the_picture_along_and_the_picture_is_one_event(self):
        for relay_only in (False, True):
            router = self.gateway(relay_only=relay_only)
            picture = admin_msg("pic1", "[图片]", msg_type=3, edge_files=[self.make_file()])
            assert router.handle(picture) is None                                     # (no receipt: the line is the agent's)
            assert self.trace.notes["ended_by"] == "agent" and self.held() == [("image", "pic1")]
            assert len(self.heard()) == 1 and self.jobs() == []
            reply = router.handle(admin_msg("c1", "cc 看这张"))
            assert reply and "带 1 个附件" in reply and self.trace.notes["ended_by"] == "claude_relay"
            [job] = self.jobs()
            assert [f["name"] for f in self.relay.store.files(job["id"])] == ["图片-1.png"]
            assert self.held() == [] and len(self.heard()) == 1                       # (the cc made no event; still one)

    def test_a_file_too_and_several_pictures_with_the_one_cc(self):
        router = self.gateway()
        router.handle(admin_msg("f1", "[文件]", msg_type=49, file_name="表.xlsx", edge_files=[self.make_file("表.xlsx", b"x")]))
        router.handle(admin_msg("p1", "[图片]", msg_type=3, edge_files=[self.make_file()], timestamp=NOW + 5))
        assert self.held() == [("file", "f1"), ("image", "p1")] and self.jobs() == []
        reply = router.handle(admin_msg("c1", "cc 看这两个"))
        assert "带 2 个附件" in reply
        [job] = self.jobs()
        assert sorted(f["name"] for f in self.relay.store.files(job["id"])) == ["图片-2.png", "表.xlsx"]

    def test_the_hold_is_the_one_handle_makes_and_only_for_an_allowed_person_in_a_private_chat(self):
        cases = [(admin_msg("a", "[图片]", msg_type=3, edge_files=["/x.png"]), True),
                 (private_msg("c", "[图片]", sender_id=COLLEAGUE, msg_type=3, edge_files=["/x.png"]), True),
                 (admin_msg("f", "[文件]", msg_type=49, file_name="a.pdf"), True),
                 (private_msg("s", "[图片]", sender_id="wxid_stranger", msg_type=3), False),
                 (group_msg("g", "[图片]", sender_id=ADMIN, msg_type=3), False),
                 (admin_msg("t", "[图片]", msg_type=3, timestamp=NOW - 3600), False),      # (too old: handle does not hold it)
                 (admin_msg("x", "你好"), False), (admin_msg("v", "[语音]", msg_type=34), False)]
        for msg, want in cases:
            self.gateway(wxids=(ADMIN, COLLEAGUE))
            self.assertEqual(self.relay.hold_attachment(dict(msg)), want, msg["message_id"])
            by_hold = {chat: [(i.kind, i.msg["message_id"]) for i in items] for chat, items in self.relay._held.items()}
            self.gateway(wxids=(ADMIN, COLLEAGUE))
            self.relay.handle(dict(msg))
            by_handle = {chat: [(i.kind, i.msg["message_id"]) for i in items] for chat, items in self.relay._held.items()}
            self.assertEqual(by_hold, by_handle, msg["message_id"])

    def test_a_strangers_or_a_groups_picture_is_an_event_and_is_held_for_nobody(self):
        router = self.gateway()
        assert router.handle(private_msg("s1", "[图片]", sender_id="wxid_stranger", msg_type=3)) is None
        assert router.handle(group_msg("g1", "[图片]", msg_type=3)) is None
        assert self.relay._held == {} and len(self.heard()) == 2

    def test_a_feed_that_fails_leaves_the_picture_to_the_relays_own_step_and_it_is_held_once(self):
        router = self.gateway()
        self.events.record = MagicMock(side_effect=RuntimeError("disk full"))
        assert router.handle(admin_msg("pic1", "[图片]", msg_type=3, edge_files=[self.make_file()])) is None
        assert self.trace.notes["ended_by"] != "agent" and self.held() == [("image", "pic1")]      # (held by claude_relay, once)

    def test_a_hold_that_fails_is_one_line_and_the_event_stays(self):
        router = self.gateway()
        self.relay.hold_attachment = MagicMock(side_effect=RuntimeError(f"broken {SECRET}"))
        assert router.handle(admin_msg("pic1", "[图片]", msg_type=3)) is None
        assert self.trace.notes["ended_by"] == "agent" and len(self.heard()) == 1


class WhatTheStepAsksTheRelayAndTheAdminHandler(Gateway):
    """``ClaudeRelay.explicit_request`` and ``AdminCommandHandler.takes`` decide what stays the later steps': they must say what
    ``handle`` and ``handle`` of the handler would do, without doing it."""

    CASES = [
        ("cc 跑一下", {}, True), ("CC 跑一下", {}, True), ("/cc 跑一下", {}, True), ("cc", {}, True), ("cc：用冒号", {}, True),
        (f"{ADMIN}: cc 带引用前缀", {}, True), ("ccc 不是前缀", {}, False), ("你好", {}, False), ("同意", {}, False),
        ("同意 3", {}, False), ("cc 同意", {}, True), ("1", {}, False), ("[语音] cc 跑一下。", {"msg_type": 34}, True),
        ("[语音] 随便聊聊。", {"msg_type": 34}, False), ("[语音]", {"msg_type": 34}, False), ("[图片]", {"msg_type": 3}, False),
        ("[文件]", {"msg_type": 49, "file_name": "表.xlsx"}, False),
    ]

    def test_it_says_what_handle_would_take_as_an_explicit_request_without_taking_it(self):
        for text, extra, want in self.CASES:
            for sender in (ADMIN, COLLEAGUE):
                self.gateway(wxids=(ADMIN, COLLEAGUE))
                msg = private_msg("m1", text, sender_id=sender, **extra)
                before = len(self.jobs())
                self.assertEqual(self.relay.explicit_request(msg), want, (text, sender))
                self.assertEqual(len(self.jobs()), before)                    # (nothing was queued by asking)
                self.assertEqual(self.relay.handle(dict(msg))[0], want, (text, sender))   # (CLAUDE_RELAY_ONLY off)
        self.gateway(wxids=(ADMIN,))
        for msg in (private_msg("o1", "cc 跑一下", sender_id="wxid_stranger"), group_msg("o2", "cc 跑一下", sender_id=ADMIN),
                    private_msg("o3", "cc 跑一下", sender_id=COLLEAGUE)):
            self.assertFalse(self.relay.explicit_request(msg))
            self.assertFalse(self.relay.handle(dict(msg))[0])
        old = admin_msg("o4", "cc 跑一下", timestamp=NOW - 3600)
        self.assertTrue(self.relay.explicit_request(old))                     # (an old request: the relay drops it itself)
        self.assertEqual(self.relay.handle(dict(old)), (True, None))

    def test_a_pending_approval_makes_an_agree_the_relays_and_an_old_one_is_not(self):
        router = self.gateway()
        router.handle(admin_msg("j0", "cc 做点事"))
        running = self.relay.next_job(0, ("admin",))
        self.now[0] += 5
        self.relay.ask(running["id"], {"tool": "Bash", "detail": "rm x"})
        for text, want in (("同意", True), ("拒绝", True), (f"同意 {running['id']}", True), (f"同意 {running['id'] + 5}", False),
                           ("好", True), ("好的呀", False), ("随便聊聊", False)):
            self.assertEqual(self.relay.explicit_request(admin_msg("p", text, timestamp=NOW + 10)), want, text)
        self.assertFalse(self.relay.explicit_request(admin_msg("p", "同意", timestamp=NOW - 100)))     # (typed before it was asked)
        self.assertEqual(self.relay.handle(admin_msg("p", "同意", timestamp=NOW - 100))[0], False)

    def test_the_handler_says_what_it_would_run_as_a_command_without_running_it(self):
        from src.admin import AdminCommandHandler

        admin = AdminCommandHandler()
        for text in ("帮助", "help", "命令", "查状态", "账号状态", "同意好友", "自动同意好友 开", "添加好友 abcdef", "接群", "  查状态  "):
            self.assertTrue(admin.takes(text, admin_msg("t", text)), text)
        for text in ("", "你好", "cc 帮助", "查状态吗", "是 1", "不接", "把这个款的价格改一下", "执行 12"):
            self.assertFalse(admin.takes(text), text)
        # (the same words the admin_command step runs: it takes exactly these)
        self.assertEqual(admin.takes("接群"), admin.handle("接群") is not None)
        self.assertEqual(admin.takes("是 1"), admin.handle("是 1") is not None)

    def test_a_quote_or_a_state_the_handler_needs_the_message_for_is_asked_with_it(self):
        taken = []
        admin = MagicMock(takes=MagicMock(side_effect=lambda content, msg: taken.append((content, msg["message_id"])) or content == "任务 T 1"))
        router = self.gateway(admin=admin)
        router.handle(admin_msg("q1", f"{ADMIN}: 任务 T 1"))
        assert taken[:1] == [("任务 T 1", "q1")]                                      # (stripped of the quote prefix, with the message)
        assert self.heard() == [] and self.trace.notes["ended_by"] != "agent"


class TheStepsBeforeItStayBefore(Gateway):
    def test_the_accounts_own_name_the_review_and_the_duplicate_come_first(self):
        router = self.gateway()
        assert router.handle(group_msg("s1", "我自己", sender_name=BOT)) is None
        assert self.trace.notes["ended_by"] == "self_message" and self.heard() == []
        review = MagicMock(on=True)
        review.answer.side_effect = lambda msg, is_command=None: ((True, "#12 已批准", None) if msg["content"] == "1"
                                                                    else (False, None, None))
        router._prm = SimpleNamespace(wechat_review=review, handle=lambda msg: self.fail("PRM never sees it"))
        assert router.handle(admin_msg("w1", "1")) == "#12 已批准"
        assert self.trace.notes["ended_by"] == "wechat_review" and self.heard() == [] and self.stored(router, "w1") == 0
        assert router.handle(admin_msg("w2", "你好")) is None and self.trace.notes["ended_by"] == "agent"
        assert self.stored(router, "w2") == 1                                       # (stored first, then the agent's)
        edge = MagicMock(handle=MagicMock(return_value=True))
        router._edge = edge
        assert router.handle(private_msg("e1", "你好", sender_id="wxid_creator")) is None
        assert self.trace.notes["ended_by"] == "edge" and len(self.heard()) == 1    # (PRM_EDGE: not with this switch; the edge first)

    def test_the_prm_step_is_never_reached_by_a_message_the_agent_has(self):
        router = self.gateway()
        router._prm = SimpleNamespace(handle=lambda msg: self.fail("PRM must not draft it"), is_party_chat=lambda c: True,
                                      is_party_group=lambda c: True)
        for msg in (private_msg("a", "你好", sender_id="wxid_creator"), group_msg("b", "好的老板"), admin_msg("c", "你好")):
            assert router.handle(msg) is None and self.trace.notes["ended_by"] == "agent"


class AFailingFeedLeavesTheRouteAsItWas(Gateway):
    def without_the_step(self, **kw):
        router = self.gateway(mode="off", **kw)
        router._route_steps = tuple(step for step in router._route_steps if step.name != "agent")
        return router

    def test_a_feed_that_raises_lets_every_message_go_on_to_the_later_steps(self):
        cases = [admin_msg("f1", "你好"), admin_msg("f2", "cc 跑一下"), admin_msg("f3", "查状态"),
                 private_msg("f4", "你好", sender_id="wxid_stranger"), group_msg("f5", "大家好")]
        for relay_only in (False, True):
            want = []
            router = self.without_the_step(relay_only=relay_only)
            for msg in cases:
                want.append((router.handle(dict(msg, message_id="w" + msg["message_id"])), self.trace.notes["ended_by"]))
            router = self.gateway(relay_only=relay_only)
            self.events.record = MagicMock(side_effect=RuntimeError(f"disk full {SECRET}"))
            got = []
            for msg in cases:
                got.append((router.handle(dict(msg)), self.trace.notes["ended_by"]))
            self.assertEqual(got, want)
            self.assertNotIn("agent", [ended for _, ended in got])
            self.assertEqual(self.events.record.call_count, 3)          # (f1, f4, f5: the cc and the command never got there)

    def test_a_check_that_raises_does_the_same_and_logs_one_line_without_any_words(self):
        records = []

        class Catch(logging.Handler):
            def emit(self, record):
                records.append(record.getMessage())

        handler = Catch()
        logging.getLogger("src.router").addHandler(handler)
        try:
            router = self.gateway()
            self.relay.explicit_request = MagicMock(side_effect=RuntimeError(f"broken {SECRET}"))
            assert router.handle(admin_msg("e1", f"总结 {SECRET}")) is None
            assert self.trace.notes["ended_by"] == "silence" and self.heard() == []         # (as without the step)
        finally:
            logging.getLogger("src.router").removeHandler(handler)
        [line] = [r for r in records if "AGENT_MODE" in r]
        assert "RuntimeError" in line and SECRET not in " ".join(records) and ADMIN not in " ".join(records)

    def test_a_feed_that_was_closed_is_not_a_step_any_more(self):
        router = self.gateway()
        self.events.close()
        assert router.handle(private_msg("z1", "你好", sender_id="wxid_stranger")) is None
        assert self.trace.notes["ended_by"] == "silence"
        assert router.handle(admin_msg("z2", "cc 跑一下")) is not None and self.trace.notes["ended_by"] == "claude_relay"


# ── the whole of it: the real backend, router, relay, PRM, the relay's HTTP ─

GUEST = "wxid_guest07"                  # (not "wxid_me…": that is ours)


@pytest.fixture
def world(tmp_path, monkeypatch):
    monkeypatch.chdir(tmp_path)
    w = World(tmp_path)
    w.servers = []
    w.plain = []
    yield w
    for server in w.servers:
        server.shutdown()
        server.server_close()
    for run in w.plain:
        run.stop()
    w.stop()


class PlainRun:
    """A run of the bot without PRM_COPILOT (the relay and the router alone): the WCDB backend over the fake WeChat, wired as
    ``Run`` of tests/test_prm_catchup.py is, minus PRM (no private filter, no own-message hook)."""

    prm = None

    def __init__(self, world, **settings):
        self.world = world
        config = BotConfig(private_chat_enabled=True, private_chats="*", admin_wxid=ADMIN, bot_display_name=BOT,
                           claude_relay="on", claude_relay_token=TOKEN, claude_relay_host="127.0.0.1", claude_relay_port=0,
                           claude_relay_db=":memory:", **settings)
        self.router = MessageRouter(store=world.messages, admin_handler=AdminCommandHandler(), config=config,
                                    tracer=TraceSpy())
        self.relay = ClaudeRelay(config, store=RelayStore(":memory:"), clock=world.clock, files_dir=world.tmp / "relay-plain",
                                 send=lambda chat, text: world.sent.append((chat, text)) or True,
                                 reserved=self.router._admin.is_command, extra_help=RELAY_HELP)
        self.router._claude_relay = self.relay
        self.backend = WcdbBackend(bot_display_name=BOT, groups=["*"], store=world.messages, config=config)
        self.backend._client = world.wechat
        self.backend._send_and_confirm = lambda name, chat, text: world.sent.append((chat, text)) or True
        self.backend._resolve_groups()
        self.backend._prime_known_ids()
        self.backend._running = True

    def poll(self, flush=True):
        for chat, name in list(self.backend._chat_names.items()):
            self.backend._poll_group(name, chat, self.router.handle)
        if flush:
            for msg in self.backend._burst.flush_all():
                self.backend._dispatch_message(msg, self.router.handle)

    def stop(self):
        self.backend._running = False
        self.relay.stop()


def agent_run(world, mode="on", read="*", own_hook=None, prm=True, **settings):
    """A run of the bot wired as Bot.run wires it with AGENT_MODE ``mode`` (the real ``Bot._wire_agent_events``); ``own_hook``:
    what the backend's own-message hook is (PRM's, as ``Run`` set it, when none is given); ``prm`` False: no PRM_COPILOT."""
    settings = dict(agent_mode=mode, claude_relay_read_chats=read, **settings)
    run = world.run(private_chats="*", **settings) if prm else PlainRun(world, **settings)
    if not prm:
        world.plain.append(run)
    heard(run.backend)
    if own_hook is not None:
        run.backend.set_own_message_hook(own_hook)
    run.relay.set_chat_reader(run.backend)
    run.server = serve(run.relay, "127.0.0.1", 0, TOKEN)
    run.relay._server = run.server                                              # (up, as ``ClaudeRelay.start`` leaves it)
    world.servers.append(run.server)
    run.opened = WeBot._wire_agent_events(run.router._config, run.router, run.relay, run.backend)
    run.url = "http://%s:%s" % run.server.server_address[:2]
    return run


def call(run, path):
    req = urllib.request.Request(run.url + path, headers={"Authorization": f"Bearer {TOKEN}"})
    try:
        with urllib.request.build_opener(urllib.request.ProxyHandler({})).open(req, timeout=10) as resp:
            return resp.status, json.loads(resp.read() or b"null")
    except urllib.error.HTTPError as e:
        return e.code, json.loads(e.read() or b"null")


def feed_of(run):
    """The agent's view: (kind, who, n, ref) of each event, oldest first; None while the path is an unknown one."""
    status, body = call(run, "/relay/events?after=0&limit=200")
    if status == 404:
        return None
    assert status == 200
    return [(e["kind"], e["who"], e["n"], e["ref"]) for e in body["events"]]


def ref(chat):
    return peek.chat_ref(TOKEN, chat)


def prm_jobs(world):
    return [job for job in world.jobs() if job["kind"] == "prm"]


def play(world, run):
    """The same inputs, in the same order, whatever the switch: her private lines, a stranger's, the admin's cc, a command and
    a plain line, a group's, and one line of this account's own in her chat.  What the bot did."""
    t = world.clock.now
    script = [(CREATOR, CREATOR, "你好，想合作", 0), (STRANGER, STRANGER, "在吗", 20), (ADMIN, ADMIN, "cc 查一下今天的订单", 40),
              (ADMIN, ADMIN, "帮助", 60), (ADMIN, ADMIN, "把这个款的价格改一下", 80), (GROUP, GUEST, "大家好", 100),
              (CREATOR, ME, "我这边运营回你一下", 120)]
    for chat, sender, text, delay in script:
        world.wechat.say(chat, sender, text, t + delay)
        world.clock.now = t + delay
        run.poll()
    return {"sent": [(chat, text.split("\n")[0][:12]) for chat, text in world.sent],
            "jobs": [(job["kind"], job["chat_id"], text_lines(job) if job["kind"] == "prm" and job["text"] else job["text"])
                     for job in world.jobs()],
            "mode": world.prm_store.deal(1)["mode"], "taken_over": len(world.events("takeover")) > 0}


def test_the_switch_off_changes_nothing_and_the_path_is_unknown(world):
    world.register()
    plain = world.run(private_chats="*")                                        # no AGENT_MODE at all
    heard(plain.backend)
    plain_result = play(world, plain)
    plain.stop()
    fresh = World(world.tmp)
    fresh.servers, fresh.plain = world.servers, world.plain
    fresh.register()
    off = agent_run(fresh, mode="off")                                          # the switch off, the wiring called
    assert off.opened is False and off.relay.agent_events is None and off.router._agent_events is None
    assert feed_of(off) is None and call(off, "/relay/events") == (404, {"error": "not found"})
    health = call(off, "/relay/health")[1]
    assert "agent_events:1" not in health["features"] and "agent" not in health
    assert play(fresh, off) == plain_result
    # (what today is: her draft job, the admin's cc task, the operator's line took her chat over)
    assert [job[0] for job in plain_result["jobs"]] == ["prm", "admin"] and plain_result["taken_over"]
    assert plain_result["mode"] != "copilot" and plain_result["sent"]
    fresh.stop()


def test_the_switch_on_a_registered_creators_private_line_is_an_event_and_is_not_drafted_or_answered(world, caplog):
    world.register()
    caplog.set_level(logging.DEBUG)
    run = agent_run(world)
    assert run.opened is True and run.relay.agent_events is not None
    health = call(run, "/relay/health")[1]
    assert "agent_events:1" in health["features"] and health["agent"]["admin_ref"] == ref(ADMIN)
    world.wechat.say(CREATOR, CREATOR, "你好，想合作，电话 13800001111", world.clock.now)
    run.poll()
    assert feed_of(run) == [("private", "other", 1, ref(CREATOR))]
    assert world.jobs() == [] and world.sent == []                              # not drafted, not answered
    assert world.events("creator_message") == [] and world.prm_store.deal(1)["mode"] == "copilot"
    assert world.stored(CREATOR) == 1                                           # (kept as ever)
    body = json.dumps(call(run, "/relay/events?after=0")[1])
    assert "13800001111" not in body and CREATOR not in body and "想合作" not in body
    ours = [r.getMessage() for r in caplog.records if r.name in ("src.relay.agent_events", "src.relay.service")
            and "AGENT_MODE" in r.getMessage()]
    assert ours and all(word not in " ".join(ours) for word in ("想合作", "13800001111", CREATOR, "小美", ADMIN))


def test_a_stranger_and_a_group_line_are_events_too_and_her_cc_in_her_chat_is_never_a_cc_task(world):
    world.register()
    run = agent_run(world)
    t = world.clock.now
    world.wechat.say(STRANGER, STRANGER, "在吗，想问个事", t)
    world.wechat.say(GROUP, GUEST, f"@{BOT} 你好", t + 1)
    world.wechat.say(CREATOR, CREATOR, "cc 帮我查一下订单", t + 2)
    world.clock.now += 10
    run.poll()
    got = feed_of(run)
    assert sorted(got) == sorted([("private", "other", 1, ref(STRANGER)), ("group", "other", 1, ref(GROUP)),
                                  ("private", "other", 1, ref(CREATOR))])
    assert world.jobs() == [] and world.sent == []


def test_in_a_group_the_old_engine_took_over_her_line_is_an_event_not_a_draft_job(world):
    """老板拉的群 (PRM_BOSS_GROUPS): without AGENT_MODE her line there is a draft job of the group
    (tests/test_prm_route_redlines.py); with it the agent hears the group instead."""
    from test_prm_boss_groups import BOSS, BOSS_ID, Backend

    world.register()
    run = agent_run(world, prm_boss_groups="on", prm_group_with=BOSS)
    fake = Backend(own=ME)
    run.prm.boss_groups.attach(fake)
    run.prm.boss_groups.scan()
    fake.groups[GROUP] = {"name": "测试群", "members": [ME, BOSS_ID, CREATOR], "joined_at": world.clock.now}
    run.prm.boss_groups._scanned = 0
    assert run.prm.boss_groups.scan() == 1 and run.prm.is_party_group(GROUP)
    world.clock.now += 10
    world.wechat.say(GROUP, BOSS_ID, "大家好，以后由运营跟你对接", world.clock.now)
    run.poll()
    world.clock.now += 10
    world.wechat.say(GROUP, CREATOR, "好的老板", world.clock.now)
    run.poll()
    assert [job for job in world.jobs() if job["text"]] == [] and world.sent == []
    got = feed_of(run)
    assert got and {(k, w, r) for k, w, _, r in got} == {("group", "other", ref(GROUP))}
    assert sum(n for _, _, n, _ in got) == 2 and world.stored(GROUP) >= 2


def test_the_admins_cc_is_still_a_cc_task_a_command_still_runs_and_a_plain_line_is_the_agents(world):
    world.register()
    run = agent_run(world, claude_relay_only="on")                               # (the convenience of leaving cc out: not here)
    t = world.clock.now
    for n, text in enumerate(("cc 查一下今天的订单", "查状态", "把这个款的价格改一下")):
        world.wechat.say(ADMIN, ADMIN, text, t + n * 10)
        world.clock.now = t + n * 10
        run.poll()
    assert [job["kind"] for job in world.jobs()] == ["admin"]                    # the cc task, and nothing of the plain line
    assert feed_of(run) == [("private", "other", 1, ref(ADMIN))]                 # only the plain line
    assert [chat for chat, _ in world.sent] == [ADMIN, ADMIN]                    # the cc's receipt and the status
    assert world.sent[1][1].startswith("账号状态")
    assert call(run, "/relay/health")[1]["agent"]["admin_ref"] == ref(ADMIN)


def test_a_chat_outside_the_read_switch_makes_no_event_and_takes_todays_route(world):
    world.register()
    run = agent_run(world, read="管理员, 测试群")
    t = world.clock.now
    world.wechat.say(CREATOR, CREATOR, "你好，想合作", t)                          # her chat is not listed
    world.wechat.say(STRANGER, STRANGER, "在吗", t + 1)
    world.wechat.say(GROUP, GUEST, "大家好", t + 2)                               # the group is
    world.clock.now += 10
    run.poll()
    assert feed_of(run) == [("group", "other", 1, ref(GROUP))]
    [job] = prm_jobs(world)                                                      # hers is drafted, as today
    assert job["chat_id"] == CREATOR and text_lines(job) == ["你好，想合作"] and world.sent == []


def operator_types(world, run, chat, text, after=20):
    """An operator's hand: a line of this account's own in ``chat``, ``after`` seconds later, read by the poll loop."""
    world.clock.now += after
    world.wechat.say(chat, ME, text, world.clock.now)
    run.poll()


@pytest.mark.parametrize("prm", [True, False], ids=["PRM_COPILOT on", "PRM_COPILOT off"])
def test_the_operators_hand_in_any_chat_the_agent_reads_is_one_me_event(world, prm):
    """A stranger's private chat, a group that is read but watched by nobody, her chat, the admin's own chat: the backend tells the
    own-line feed of each own line it finds, before the filters of the own-message hook (which wants a registered creator's chat
    or a watched group), with PRM_COPILOT on or off; each line makes exactly one event, however often the chat is read again."""
    world.register()
    run = agent_run(world, prm=prm)
    t = world.clock.now
    operator_types(world, run, STRANGER, "我是运营，稍后回复你", after=10)
    operator_types(world, run, GROUP, "群里的运营说一句", after=10)
    operator_types(world, run, CREATOR, "我这边运营回你一下", after=10)
    operator_types(world, run, ADMIN, "好的，已经交给 Mac", after=10)                 # (the bot's own notice in the admin's chat)
    for _ in range(3):
        run.poll()                                                                    # (read again: nothing new)
    assert sorted(feed_of(run)) == sorted([("private", "me", 1, ref(STRANGER)), ("group", "me", 1, ref(GROUP)),
                                           ("private", "me", 1, ref(CREATOR)), ("private", "me", 1, ref(ADMIN))])
    assert world.jobs() == [] and world.sent == [] and t < world.clock.now
    run.poll()
    assert len(feed_of(run)) == 4                                                     # (and still four)


@pytest.mark.parametrize("prm", [True, False], ids=["PRM_COPILOT on", "PRM_COPILOT off"])
def test_an_own_line_in_a_chat_the_read_switch_does_not_allow_makes_no_event(world, prm):
    run = agent_run(world, prm=prm, read="管理员")
    operator_types(world, run, STRANGER, "我是运营", after=10)
    operator_types(world, run, ADMIN, "好的", after=10)
    assert feed_of(run) == [("private", "me", 1, ref(ADMIN))]


def test_the_own_message_hook_is_not_wrapped_or_changed_and_hears_what_it_heard_before(world):
    """The feed is its own callback: the hook stays the backend's own-message hook (the same object), and it is told the same
    lines (the same filters) with AGENT_MODE on as with it off; PRM, behind it, takes the chat over as before."""
    def script(w, mode):
        w.register()
        hooked, holder = [], []

        def spy(msg):
            hooked.append((msg["chat_id"], msg["is_group"], msg["msg_type"], msg["content"], msg["message_id"]))
            return holder[0].prm.on_own_message(msg)                                # (what PRM wired: it still gets the line)

        run = agent_run(w, mode=mode, own_hook=spy)
        holder.append(run)
        t = w.clock.now
        for n, (chat, sender, text) in enumerate(((CREATOR, CREATOR, "你好，想合作"), (STRANGER, ME, "运营回路人"),
                                                  (CREATOR, ME, "运营回她"), (GROUP, ME, "群里的运营"), (ADMIN, ME, "通知"),
                                                  (CREATOR, ME, "运营又回她"))):
            w.clock.now = t + (n + 1) * 10
            w.wechat.say(chat, sender, text, w.clock.now)
            run.poll()
        assert run.backend._own_message_hook is spy                                  # (not wrapped)
        return run, hooked

    start = world.clock.now                    # (both runs on the same clock: a World starts at the wall clock's second, and
    off, off_hooked = script(world, "off")     #  the message ids compared below are made from the lines' times)
    assert off.backend._own_line_feed is None and off.relay.agent_events is None
    fresh = World(world.tmp)
    fresh.clock.now = start
    fresh.servers, fresh.plain = world.servers, world.plain
    on, on_hooked = script(fresh, "on")
    assert on.backend._own_line_feed == on.relay.agent_events.own_line
    assert off_hooked == on_hooked and [h[3] for h in on_hooked] == ["运营回她", "运营又回她"]       # (the filter is the same)
    assert feed_of(on) == [("private", "other", 1, ref(CREATOR)), ("private", "me", 1, ref(STRANGER)),
                           ("private", "me", 1, ref(CREATOR)), ("group", "me", 1, ref(GROUP)),
                           ("private", "me", 1, ref(ADMIN)), ("private", "me", 1, ref(CREATOR))]
    assert fresh.prm_store.deal(1)["mode"] == world.prm_store.deal(1)["mode"] != "copilot"      # (PRM took the chat over, both)
    assert [e["kind"] for e in fresh.events()] == [e["kind"] for e in world.events()] and world.events("takeover")
    fresh.stop()


def test_the_hook_hears_a_line_first_and_the_feed_after_it(world):
    world.register()
    order = []
    run = agent_run(world, own_hook=lambda msg: order.append(("hook", msg["content"])))
    real = run.backend._own_line_feed
    run.backend.set_own_line_feed(lambda msg: (order.append(("feed", msg["content"])), real(msg))[1])
    operator_types(world, run, CREATOR, "我是运营，稍后回复你")
    operator_types(world, run, STRANGER, "运营回路人")
    assert order == [("hook", "我是运营，稍后回复你"), ("feed", "我是运营，稍后回复你"), ("feed", "运营回路人")]
    assert sorted(feed_of(run)) == sorted([("private", "me", 1, ref(CREATOR)), ("private", "me", 1, ref(STRANGER))])


def test_a_hook_that_fails_still_leaves_the_line_in_the_feed_and_a_failing_feed_never_breaks_the_hook(world, caplog):
    world.register()
    caplog.set_level(logging.WARNING)
    failing = agent_run(world, own_hook=lambda msg: (_ for _ in ()).throw(RuntimeError("prm broke")))
    operator_types(world, failing, CREATOR, "运营回一句")
    assert "The own-message hook failed" in caplog.text                              # (the backend logs it as it always did)
    assert feed_of(failing) == [("private", "me", 1, ref(CREATOR))]
    failing.stop()
    caplog.clear()
    called = []
    fresh = World(world.tmp)
    fresh.servers, fresh.plain = world.servers, world.plain
    fresh.register()
    run = agent_run(fresh, own_hook=lambda msg: called.append(msg["content"]))
    run.relay.agent_events.record = MagicMock(side_effect=RuntimeError(f"broken {SECRET}"))      # (the feed's database fails)
    operator_types(fresh, run, CREATOR, "运营又回一句")
    assert called == ["运营又回一句"] and "an own line could not be put in the feed" in caplog.text
    assert SECRET not in caplog.text and "The own-message hook failed" not in caplog.text and CREATOR not in caplog.text
    caplog.clear()
    run.backend.set_own_line_feed(lambda msg: (_ for _ in ()).throw(RuntimeError(f"feed broke {SECRET}")))
    operator_types(fresh, run, CREATOR, "运营第三句")                                 # (the callback itself raises)
    assert called == ["运营又回一句", "运营第三句"] and "The own-line feed failed" in caplog.text
    run.backend.set_own_line_feed(None)
    operator_types(fresh, run, STRANGER, "之后照常读")                                # (the poll loop went on)
    assert called == ["运营又回一句", "运营第三句"]
    fresh.stop()


def test_the_backend_without_a_feed_tells_the_hook_as_before(world):
    """``set_own_line_feed`` unset (the default): ``_tell_own_message`` is the hook's alone."""
    world.register()
    run = world.run(private_chats="*")
    assert run.backend._own_line_feed is None
    seen = []
    run.backend.set_own_message_hook(lambda msg: seen.append(msg["content"]))
    operator_types(world, run, CREATOR, "运营回她")
    operator_types(world, run, STRANGER, "运营回路人")
    assert seen == ["运营回她"]


def http(run, method, path, body=None, data=None):
    payload = data if data is not None else None if body is None else json.dumps(body, ensure_ascii=False).encode()
    req = urllib.request.Request(run.url + path, data=payload, method=method, headers={"Authorization": f"Bearer {TOKEN}"})
    try:
        with urllib.request.build_opener(urllib.request.ProxyHandler({})).open(req, timeout=10) as resp:
            return resp.status, json.loads(resp.read() or b"null")
    except urllib.error.HTTPError as e:
        return e.code, json.loads(e.read() or b"null")


def test_what_the_agent_sent_through_the_door_comes_back_through_the_real_backend_as_agent(world):
    """The real backend over the fake WeChat, the door as Bot.run opens it (AGENT_SEND with the PRM's note) and the feed: a text
    and a picture the door sent are read back as own lines and are ``agent``; the same words an operator types afterwards are
    ``me`` (and take her chat over, as ever); one read back after 120 s is ``me`` too."""
    world.register()
    run = agent_run(world, agent_send="on")
    assert WeBot._wire_agent_send(run.router._config, run.relay, run.prm) is True
    assert run.relay.agent_send._expecter == run.relay.agent_events.expect

    def shows(chat, text):                                                      # (WeChat shows what the bot sent, as a line of ours)
        world.sent.append((chat, text))
        world.wechat.say(chat, ME, text, world.clock.now)
        return True

    def shows_file(chat, path):
        world.wechat.say(chat, ME, "", world.clock.now, local_type=3)
        return True

    run.relay.agent_send._send, run.relay.agent_send._send_file = shows, shows_file

    def round_(times=1):
        for _ in range(times):
            world.clock.now += 3
            run.relay.tick()
            run.poll()

    up = http(run, "POST", "/relay/send/uploads?name=" + urllib.request.quote("图.png"), data=b"\x89PNG\r\n\x1a\n" + b"\0" * 32)[1]
    assert http(run, "POST", "/relay/send", {"send_id": "s1", "ref": ref(CREATOR), "text": "你好呀，样品链接在这里",
                                              "uploads": [up["upload_id"]]})[0] == 202
    round_(3)
    assert http(run, "GET", "/relay/sends/s1")[1]["status"] == "sent"
    assert feed_of(run) == [("private", "agent", 2, ref(CREATOR))]
    assert world.prm_store.deal(1)["mode"] == "copilot" and not world.events("takeover")     # (noted: no takeover)
    operator_types(world, run, CREATOR, "你好呀，样品链接在这里", after=60)                      # the same words by hand
    assert feed_of(run) == [("private", "agent", 2, ref(CREATOR)), ("private", "me", 1, ref(CREATOR))]
    assert world.events("takeover")                                                     # (an operator's hand: PRM took the chat over)
    assert http(run, "POST", "/relay/send", {"send_id": "s2", "ref": ref(STRANGER), "text": "晚到的一句"})[0] == 202
    world.clock.now += 3
    run.relay.tick()                                                                    # (sent now, read back after 130 s)
    world.clock.now += 130
    run.poll()
    assert feed_of(run)[-1] == ("private", "me", 1, ref(STRANGER))


def test_a_failing_feed_leaves_the_route_working_as_today(world):
    world.register()
    run = agent_run(world)
    run.relay.agent_events.record = MagicMock(side_effect=RuntimeError("disk full"))
    t = world.clock.now
    for n, (chat, text) in enumerate(((CREATOR, "你好，想合作"), (STRANGER, "在吗"), (ADMIN, "随便聊聊"), (ADMIN, "cc 查一下订单"))):
        world.wechat.say(chat, chat, text, t + n * 10)
        world.clock.now = t + n * 10
        run.poll()
    assert [(j["kind"], j["chat_id"]) for j in world.jobs()] == [("prm", CREATOR), ("admin", ADMIN)]     # drafted, cc task, as today
    assert text_lines(world.jobs()[0]) == ["你好，想合作"] and world.sent and {c for c, _ in world.sent} == {ADMIN}
    assert call(run, "/relay/events?after=0")[1]["events"] == []


def test_a_draft_that_waited_when_the_switch_was_turned_on_stays_where_it_was(world):
    """What the old engine had in hand stays in the console: a draft waiting for review is not touched by the switch, and
    her lines after it are the agent's (they do not push the waiting draft out of date)."""
    world.register()
    first = world.run(private_chats="*")                                         # AGENT_MODE not on yet
    heard(first.backend)
    world.wechat.say(CREATOR, CREATOR, "你好，想合作", world.clock.now)
    first.poll()
    world.mac_drafts(first)
    [waiting] = world.prm_store.packets(("pending",))
    first.stop()
    second = agent_run(world)                                                    # the bot restarted with AGENT_MODE on
    world.clock.now += 30
    world.wechat.say(CREATOR, CREATOR, "还在吗？", world.clock.now)
    second.poll()
    assert feed_of(second) == [("private", "other", 1, ref(CREATOR))]
    assert world.prm_store.packet(waiting["id"])["status"] == "pending" and len(prm_jobs(world)) == 1
