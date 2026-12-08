"""The red lines of the business gateway: a group, a stranger or an old chat setting never gets a reply.

The route (src/routing/steps.py) ends every message that is not a relay task, a
registered creator's or the admin's account command in silence.  These tests run
the real router with the real relay and admin handler.
"""

import importlib.util
import json
import os
from types import SimpleNamespace
from unittest.mock import patch

from router_support import ADMIN, BOT, NOW, RouterCase, admin_msg, group_msg, private_msg

from src.admin import NO_GROUP_LINKS, RELAY_HELP
from src.prm.service import PrmService
from src.prm.store import PrmStore
from src.relay.service import ClaudeRelay
from src.relay.store import RelayStore

# The personal chat line's modules: deleted from this code base.
GONE = (
    "src.persona", "src.personas", "src.persona_examples", "src.pipeline", "src.nickname", "src.proactive",
    "src.trigger", "src.fun", "src.welcome", "src.todo", "src.summarize", "src.integrations", "src.memory",
    "src.vision", "src.web_search", "evals",
)


class GatewayCase(RouterCase):
    def gateway(self, *, relay_only=False, **config):
        router = self.router(**config)
        cfg = SimpleNamespace(
            claude_relay="on", claude_relay_token="t" * 32, claude_relay_host="127.0.0.1", claude_relay_port=0,
            claude_relay_prefix="cc", claude_relay_wxids=[], claude_relay_db=":memory:",
            claude_relay_max_chars=1500, admin_wxid=ADMIN, claude_relay_only="on" if relay_only else "off",
        )
        self.relay = ClaudeRelay(cfg, store=RelayStore(":memory:"), clock=lambda: NOW,
                                 reserved=router._admin.is_command, extra_help=RELAY_HELP)
        router._claude_relay = self.relay
        return router

    def jobs(self) -> int:
        return len(self.relay.store.list_jobs(limit=1000))


GROUP_MESSAGES = [
    dict(content="大家好"),
    dict(content=f"@{BOT} 你好", is_at_mentioned=True),
    dict(content=f"@{BOT}", is_at_mentioned=True),
    dict(content="你刚才说的不对", is_reply_to_bot=True, quoted_content="上一句"),
    dict(content="总结一下"),
    dict(content=f"{BOT} 在吗"),
    dict(content="cc 跑一下测试", sender_id=ADMIN, sender_name="管理员"),
    dict(content="同意好友", sender_id=ADMIN, sender_name="管理员"),
    dict(content="加达人 1", sender_id=ADMIN, sender_name="管理员"),           # 加百应达人微信's commands (功能 R)
    dict(content="待加达人", sender_id=ADMIN, sender_name="管理员"),
    dict(content="接群", sender_id=ADMIN, sender_name="管理员"),               # 接手任何合作群's commands (2026-11-09)
    dict(content="接群 1", sender_id=ADMIN, sender_name="管理员"),
    dict(content="是 1", sender_id=ADMIN, sender_name="管理员"),
    dict(content="不接群 测试群", sender_id=ADMIN, sender_name="管理员"),
    dict(content="是她 1", sender_id=ADMIN, sender_name="管理员"),            # 加微信在微信里's answers (2026-11-16)
    dict(content="不是她 1", sender_id=ADMIN, sender_name="管理员"),
    dict(content=f"@{BOT} 帮助", sender_id=ADMIN, sender_name="管理员", is_at_mentioned=True),
    dict(content="\"新人\"加入了群聊", is_system_join=True, new_member_id="wxid_new"),
    dict(content="[图片]", msg_type=3),
    dict(content="[语音]", msg_type=34),
]


class NoGroupIsEverAnswered(GatewayCase):
    def test_no_group_message_gets_a_reply_or_a_task(self):
        for relay_only in (False, True):
            router = self.gateway(relay_only=relay_only)
            for i, fields in enumerate(GROUP_MESSAGES):
                assert router.handle(group_msg(f"g{relay_only}{i}", **fields)) is None, fields
                assert self.trace.notes["ended_by"] == "silence", fields
            assert self.jobs() == 0

    def test_group_messages_are_still_recorded(self):
        router = self.gateway()
        router.handle(group_msg("g1", f"@{BOT} 你好", is_at_mentioned=True))
        assert self.stored(router, "g1") == 1 and router.messages_processed == 1


class TheBossGroupIsTheOneException(GatewayCase):
    """老板拉的群 (PRM_BOSS_GROUPS, src/prm/boss_groups.py): a group a boss made with a creator and us, once the bot took it
    over, is the route's one exception: HER lines there become a silent draft job (never a reply).  The boss's and every
    other member's lines there (an @, a cc, the admin's commands, a join line, a picture, a voice) stay unanswered and
    make no job; every other group stays silent; with the switch off nothing changes."""

    BOSS_GROUP = "200000001@chatroom"
    HER = "wxid_creator01"

    def boss_gateway(self, on=True, asks=False):
        from test_prm_boss_groups import BOSS, BOSS_ID, ME, Backend

        router = self.gateway()
        cfg = SimpleNamespace(admin_wxid=ADMIN, claude_relay_wxids=[], prm_copilot="on",
                              prm_boss_groups="on" if on else "off", prm_group_with=BOSS,
                              **({"prm_boss_asks": "on"} if asks else {}))
        self.prm = PrmService(cfg, self.relay, store=PrmStore(":memory:"), clock=lambda: NOW,
                              send=lambda chat, text: self.fail(f"nothing is sent ({chat})"))
        backend = Backend()
        self.prm.boss_groups.attach(backend)
        self.prm.boss_groups.scan()                                     # the baseline
        backend.groups[self.BOSS_GROUP] = {"name": "老板测试、小美", "members": [ME, BOSS_ID, self.HER],
                                           "joined_at": NOW}               # (WeChat's line that we were added)
        self.prm.boss_groups._scanned = 0
        self.prm.boss_groups.scan()                                     # taken over (on)
        router._prm = self.prm
        self.boss_id = BOSS_ID
        return router

    def drafts(self):
        return [j for j in self.relay.store.list_jobs(limit=1000) if j["kind"] == "prm" and j["text"]]

    def test_only_her_lines_in_the_linked_group_become_draft_jobs_and_nothing_is_answered(self):
        router = self.boss_gateway()
        self.assertTrue(self.prm.is_party_group(self.BOSS_GROUP))
        for i, fields in enumerate(GROUP_MESSAGES):                     # the boss, the admin, anyone but her
            fields = {"sender_id": self.boss_id, "sender_name": "老板测试", **fields}
            assert router.handle(group_msg(f"b{i}", chat_id=self.BOSS_GROUP, **fields)) is None, fields
        for i, fields in enumerate(GROUP_MESSAGES):                     # her lines in every other group
            fields = {**fields, "sender_id": self.HER, "sender_name": "小美"}
            assert router.handle(group_msg(f"o{i}", **fields)) is None, fields
            assert self.trace.notes["ended_by"] == "silence", fields
        assert self.drafts() == [] and [j["kind"] for j in self.relay.store.list_jobs(limit=1000)] == ["prm"]
        assert router.handle(group_msg("h1", "老板好，你们家主要卖什么", chat_id=self.BOSS_GROUP, sender_id=self.HER,
                                       sender_name="小美")) is None
        assert self.trace.notes["ended_by"] == "prm" and self.trace.redacted == "[老板拉的群（已接手），内容不记录]"
        [job] = self.drafts()
        assert job["chat_id"] == self.BOSS_GROUP and job["text"].endswith("老板好，你们家主要卖什么")
        assert self.stored(router, "b0") == 1 and self.stored(router, "o0") == 1     # read and kept, never answered

    def test_with_boss_asks_on_the_bosss_at_of_us_there_is_one_more_silent_draft_job(self):
        """PRM_BOSS_ASKS (老板在群里 @ 我们交代的事, 2026-11-23): in the group taken over, the boss's @ of this account (a
        text line with an 「@」 the backend marks) becomes a silent draft job of the group, marked 〔老板交代〕, never an
        answer; his other lines, the admin's @, a quote of our line alone, a join line, a picture, a voice stay as above;
        his @ in every other group stays silent; nothing is sent anywhere."""
        router = self.boss_gateway(asks=True)
        for i, fields in enumerate(GROUP_MESSAGES):                     # the boss, the admin, anyone but her
            fields = {"sender_id": self.boss_id, "sender_name": "老板测试", **fields}
            assert router.handle(group_msg(f"b{i}", chat_id=self.BOSS_GROUP, **fields)) is None, fields
        for i, fields in enumerate(GROUP_MESSAGES):                     # his lines in every other group
            fields = {"sender_id": self.boss_id, "sender_name": "老板测试", **fields}
            assert router.handle(group_msg(f"o{i}", **fields)) is None, fields
            assert self.trace.notes["ended_by"] == "silence", fields
        [job] = self.drafts()
        assert job["chat_id"] == self.BOSS_GROUP and json.loads(job["meta"])["boss_ask"]
        assert [line.split("] ", 1)[1] for line in job["text"].split("\n")] == [f"〔老板交代〕@{BOT} 你好",
                                                                                f"〔老板交代〕@{BOT}"]
        assert {j["kind"] for j in self.relay.store.list_jobs(limit=1000)} == {"prm"}    # (no cc task, no reply)

    def test_with_the_switch_off_the_boss_group_is_one_more_silent_group(self):
        router = self.boss_gateway(on=False)
        self.assertFalse(self.prm.is_party_group(self.BOSS_GROUP))
        for i, fields in enumerate(GROUP_MESSAGES):
            for sender in (self.boss_id, self.HER):
                fields = {**fields, "sender_id": sender}
                assert router.handle(group_msg(f"{sender}{i}", chat_id=self.BOSS_GROUP, **fields)) is None, fields
                assert self.trace.notes["ended_by"] == "silence", fields
        assert self.relay.store.list_jobs(limit=1000) == []


class TheBossPrivateChatStaysSilent(GatewayCase):
    """老板私聊交代的事 (PRM_BOSS_DM, 2026-11-25): the boss's private chat with this account is read by PRM's sender thread
    with the read-only reader (``chat_lines``), never through the route.  Whatever he sends there (a cc line, the
    admin's commands, a review answer, a picture, a 聊天记录, the ask's line) the route ends in silence and makes no
    relay job, the switch on or off; with it on the sweep makes exactly one draft job of his ask and says one ack in his
    chat; another person's private chat with material and a line makes nothing; the edge (Mac) side has none of it."""

    HER = "wxid_creator01"
    MESSAGES = [
        dict(content="cc 跑一下测试"), dict(content="同意好友"), dict(content="1"), dict(content="执行"),
        dict(content="发 1"), dict(content="帮助"), dict(content="[图片]", msg_type=3), dict(content="[文件]", msg_type=49),
        dict(content="按图给她建寄样单"),
    ]

    def dm_gateway(self, on=True, edge=False, **more):
        from test_prm_boss_dm import CARD, DmBackend, line, record_of
        from test_prm_boss_groups import BOSS, BOSS_ID

        router = self.gateway()
        self.sent = []
        cfg = SimpleNamespace(**{"admin_wxid": ADMIN, "claude_relay_wxids": [], "prm_copilot": "on",
                                 "prm_group_with": BOSS, "prm_boss_dm": "on" if on else "off",
                                 **({"wechat_backend": "edge"} if edge else {}), **more})
        self.now = [float(NOW)]
        self.prm = PrmService(cfg, self.relay, store=PrmStore(":memory:"), clock=lambda: self.now[0],
                              send=lambda chat, text: self.sent.append((chat, text)) or True)
        self.backend = DmBackend()
        self.prm.boss_groups.attach(self.backend)
        router._prm = self.prm
        self.boss_id = BOSS_ID
        self.prm.boss_dm.sweep(self.now[0])                     # (the baseline)
        t = self.now[0] + 60
        self.backend.private[BOSS_ID] = [record_of(t), line(t + 20, "image", "[图片]"),
                                         line(t + 40, "text", "按图给她建寄样单 小红书号：xiaomei_01")]
        self.backend.private["wxid_stranger"] = [record_of(t, sender="wxid_stranger"),
                                                 line(t + 40, "text", "照图建单 小红书号：xiaomei_02",
                                                      sender="wxid_stranger")]
        self.now[0] = t + 60
        return router

    def test_his_private_lines_never_get_a_reply_or_a_task_and_his_ask_is_one_silent_job(self):
        for on in (False, True):
            router = self.dm_gateway(on=on)
            for i, fields in enumerate(self.MESSAGES):
                for who in (self.boss_id, "wxid_stranger"):
                    msg = private_msg(f"p{on}{who}{i}", sender_id=who, sender_name="老板测试", **fields)
                    assert router.handle(msg) is None, (who, fields)
                    assert self.trace.notes["ended_by"] == "silence", (who, fields)
            assert self.relay.store.list_jobs(limit=1000) == []
            for _ in range(5):
                self.now[0] += 60
                self.prm.boss_dm.sweep(self.now[0])
            jobs = self.relay.store.list_jobs(limit=1000)
            if not on:
                assert jobs == [] and self.sent == [] and self.backend.peeks == []
                continue
            [job] = jobs
            assert job["kind"] == "prm" and job["chat_id"] == self.boss_id and json.loads(job["meta"])["boss_dm"]
            assert self.sent == [(self.boss_id, "好的老板")]               # (the ack; nothing to anybody else)
            assert {chat for chat, _, _ in self.backend.peeks} == {self.boss_id}

    def test_a_creator_forwarding_a_record_in_her_chat_is_her_draft_as_before(self):
        router = self.dm_gateway()
        self.prm.register(self.HER, "小美", "")
        msg = private_msg("h1", "[文件]", sender_id=self.HER, sender_name="小美", msg_type=49,
                          special={"type": "record", "title": "群聊的聊天记录",
                                   "record": {"title": "群聊的聊天记录", "count": 1, "partial": False,
                                              "items": [{"name": "小美", "text": "就要这顶", "ids": []}]}})
        assert router.handle(msg) is None and self.trace.notes["ended_by"] == "prm"
        [job] = [j for j in self.relay.store.list_jobs(limit=1000) if j["chat_id"] == self.HER]
        assert "boss_dm" not in json.loads(job["meta"]) and "〔老板私聊交代〕" not in job["text"]

    def test_the_edge_side_and_the_admin_as_the_boss_read_nothing(self):
        for kw in ({"edge": True}, {"admin_wxid": "wxid_boss01"}):
            self.dm_gateway(**kw)
            for _ in range(5):
                self.now[0] += 60
                self.prm.boss_dm.sweep(self.now[0])
            assert self.backend.peeks == [] and self.sent == [] and self.relay.store.list_jobs(limit=1000) == []


class HerThreePartyGroupIsReadOnly(GatewayCase):
    """三方群里的话 (2026-11-02): her own 三方群 (the group 「拉三方群」 made) is read only.  Every line there, the boss's,
    hers, the admin's (an @, a cc, his commands, a join line, a picture, a voice) ends in the copilot's step silently and
    is kept for her private drafts; nothing is answered, no draft job is made; the log never has its words."""

    OURS = "300000001@chatroom"
    HER = "wxid_creator01"

    def three_party_gateway(self):
        router = self.gateway()
        cfg = SimpleNamespace(admin_wxid=ADMIN, claude_relay_wxids=[], prm_copilot="on", prm_group_with="老板测试")
        self.prm = PrmService(cfg, self.relay, store=PrmStore(":memory:"), clock=lambda: NOW,
                              send=lambda chat, text: self.fail(f"nothing is sent ({chat})"))
        party = self.prm.register(self.HER, "小美", "测试达人")
        self.deal_id = self.prm.store.deal_of(party["id"])["id"]
        self.prm.store.update_deal(self.deal_id, NOW, three_party={"state": "created", "at": NOW, "by": "console",
                                                                    "chat": self.OURS})
        router._prm = self.prm
        return router

    def test_every_line_of_her_three_party_group_is_kept_and_never_answered(self):
        router = self.three_party_gateway()
        self.assertFalse(self.prm.is_party_group(self.OURS))           # (not a 老板拉的群 the bot drafts in)
        for i, fields in enumerate(GROUP_MESSAGES):
            for sender in ("wxid_boss01", self.HER):
                line = {"sender_name": "某人", **fields, "sender_id": fields.get("sender_id", sender)}
                assert router.handle(group_msg(f"t{i}{sender}", chat_id=self.OURS, **line)) is None, line
                assert self.trace.notes["ended_by"] == "prm", line
                assert self.trace.redacted == "[她的三方群（只读），内容不记录]"
        assert self.relay.store.list_jobs(limit=1000) == []
        kept = self.prm.store.events(self.deal_id, limit=500, kinds=("group_line",))
        assert kept and all(ev["detail"]["chat"] == self.OURS for ev in kept)
        assert not any("新人" in ev["detail"]["text"] for ev in kept)           # (WeChat's join line is not kept)
        # her lines in any other group stay silent, as ever
        assert router.handle(group_msg("x1", "在吗", sender_id=self.HER)) is None
        assert self.trace.notes["ended_by"] == "silence" and self.relay.store.list_jobs(limit=1000) == []


class AGroupLinkedByHandIsTheOtherException(GatewayCase):
    """接手任何合作群 (src/prm/group_link.py, 2026-11-09): a group the admin linked to a creator by hand in his own chat
    (「接群」, 「接群 1」, 「是 1」), whatever PRM_BOSS_GROUPS says (off here), is the route's other exception: HER lines there
    become a silent draft job (never a reply).  Every other member's lines there (an @, a cc, the admin's commands, a
    join line, a picture, a voice) stay unanswered and make no job; her lines in a group nobody linked stay silent."""

    LINKED = "400000001@chatroom"
    HER = "wxid_creator01"

    def linked_gateway(self):
        from test_group_link import LinkBackend
        from test_prm_boss_groups import ME

        router = self.gateway()
        cfg = SimpleNamespace(admin_wxid=ADMIN, claude_relay_wxids=[], prm_copilot="on", prm_boss_groups="off",
                              prm_group_with="老板测试")
        self.prm = PrmService(cfg, self.relay, store=PrmStore(":memory:"), clock=lambda: NOW,
                              send=lambda chat, text: self.fail(f"nothing is sent ({chat})"))
        backend = LinkBackend()
        backend.groups[self.LINKED] = {"name": "小美合作对接群", "members": [ME, self.HER, "wxid_member"]}
        self.prm.boss_groups.attach(backend)
        router._admin.set_group_links(self.prm.group_links)
        router._prm = self.prm
        assert router.handle(admin_msg("l1", "接群")).startswith("最近有动静、还没接手的群")
        assert router.handle(admin_msg("l2", "接群 1")).startswith("群「小美合作对接群」（3 人）里谁是达人？")
        assert router.handle(admin_msg("l3", "是 1")).startswith("接手了：群「小美合作对接群」→ 小美")
        return router

    def drafts(self):
        return [j for j in self.relay.store.list_jobs(limit=1000) if j["kind"] == "prm" and j["text"]]

    def test_only_her_lines_in_the_group_linked_by_hand_become_draft_jobs(self):
        router = self.linked_gateway()
        self.assertTrue(self.prm.is_party_group(self.LINKED))
        self.assertFalse(self.prm.boss_groups.on)
        for i, fields in enumerate(GROUP_MESSAGES):                     # her 商务, the admin, anyone but her
            fields = {"sender_id": "wxid_member", "sender_name": "群友", **fields}
            assert router.handle(group_msg(f"m{i}", chat_id=self.LINKED, **fields)) is None, fields
        for i, fields in enumerate(GROUP_MESSAGES):                     # her lines in a group nobody linked
            fields = {**fields, "sender_id": self.HER, "sender_name": "小美"}
            assert router.handle(group_msg(f"o{i}", **fields)) is None, fields
            assert self.trace.notes["ended_by"] == "silence", fields
        assert self.drafts() == [] and self.prm.store.boss_group(self.LINKED)["lines"]       # (others: context)
        assert router.handle(group_msg("h1", "这款多少钱呀", chat_id=self.LINKED, sender_id=self.HER,
                                       sender_name="小美")) is None
        assert self.trace.notes["ended_by"] == "prm"
        [job] = self.drafts()
        assert job["chat_id"] == self.LINKED and job["text"].endswith("这款多少钱呀")

    def test_the_admins_link_commands_from_a_group_or_a_stranger_link_nothing(self):
        router = self.gateway()
        cfg = SimpleNamespace(admin_wxid=ADMIN, claude_relay_wxids=[], prm_copilot="on")
        self.prm = PrmService(cfg, self.relay, store=PrmStore(":memory:"), clock=lambda: NOW,
                              send=lambda chat, text: self.fail(f"nothing is sent ({chat})"))
        router._admin.set_group_links(self.prm.group_links)
        router._prm = self.prm
        for i, text in enumerate(("接群", "接群 1", "是 1", "不接", "不接群 测试群")):
            assert router.handle(group_msg(f"g{i}", text, sender_id=ADMIN, sender_name="管理员")) is None, text
            assert router.handle(private_msg(f"p{i}", text)) is None, text
        assert self.prm.boss_groups.offered() is None and self.prm.store.boss_groups() == []
        assert self.jobs() == 0



class AContactsPrivateChatIsReadNeverAnswered(GatewayCase):
    """对接人的私聊 (PRM_STAFF_CHAT, 2026-12-02, src/prm/staff_chat.py): a stranger's private chat stays unanswered unless
    she is a 对接人 by the contract's rule: of her side (PRM_GROUP_HER_SIDE) in a group the bot drafts in, and WeChat has
    her private chat.  Then her lines (a cc line, the admin's commands, a review answer, a picture, a voice alike) end in
    silence as a creator's do: kept for her burst, never a reply, never a relay job of the route; nothing is drafted
    before the sender thread routes the burst.  Anybody else's private chat, and hers with the switch off, stay as
    before: silence, nothing kept."""

    LINKED = "400000002@chatroom"
    HER = "wxid_creator01"
    SIDE = "wxid_member"
    MESSAGES = [dict(content="cc 跑一下测试"), dict(content="同意好友"), dict(content="1"), dict(content="执行"),
                dict(content="发 1"), dict(content="帮助"), dict(content="接群"), dict(content="[图片]", msg_type=3),
                dict(content="[语音]", msg_type=34), dict(content="老师，小美这边想寄样")]

    def staff_gateway(self, on=True):
        from test_group_link import LinkBackend
        from test_prm_boss_groups import ME

        router = self.gateway()
        cfg = SimpleNamespace(admin_wxid=ADMIN, claude_relay_wxids=[], prm_copilot="on", prm_boss_groups="off",
                              prm_group_with="老板测试", prm_group_her_side="on",
                              prm_staff_chat="on" if on else "off")
        self.prm = PrmService(cfg, self.relay, store=PrmStore(":memory:"), clock=lambda: NOW,
                              send=lambda chat, text: self.fail(f"nothing is sent ({chat})"))
        backend = LinkBackend(friends=(self.SIDE, "wxid_stranger"))
        backend.groups[self.LINKED] = {"name": "小美合作对接群", "members": [ME, self.HER, self.SIDE]}
        self.prm.boss_groups.attach(backend)
        router._admin.set_group_links(self.prm.group_links)
        router._prm = self.prm
        assert router.handle(admin_msg("s1", "接群")).startswith("最近有动静、还没接手的群")
        assert router.handle(admin_msg("s2", "接群 1")).startswith("群「小美合作对接群」（3 人）里谁是达人？")
        assert "小美" in router.handle(admin_msg("s3", "是 1"))
        self.prm.staff_chat.refresh()
        return router

    def test_her_sides_private_lines_are_kept_silently_and_a_strangers_stay_silent(self):
        for on in (True, False):
            router = self.staff_gateway(on=on)
            jobs = len(self.relay.store.list_jobs(limit=1000))
            assert (self.SIDE in self.prm.private_wxids()) is on and "wxid_stranger" not in self.prm.private_wxids()
            for i, fields in enumerate(self.MESSAGES):
                assert router.handle(private_msg(f"k{on}{i}", sender_id=self.SIDE, sender_name="测试商务",
                                                 **fields)) is None, fields
                assert self.trace.notes["ended_by"] == ("prm" if on else "silence"), fields
                assert router.handle(private_msg(f"x{on}{i}", **fields)) is None, fields
                assert self.trace.notes["ended_by"] == "silence", fields
            assert len(self.relay.store.list_jobs(limit=1000)) == jobs          # (no cc task, no draft yet)
            kept = json.loads(self.prm.store.meta_value("staff_chat") or "{}").get("chats") or {}
            assert set(kept) == ({self.SIDE} if on else set())
            assert len(kept.get(self.SIDE, {}).get("lines") or []) == (len(self.MESSAGES) if on else 0)


class TheDraftAnswersAreTheAdminsAlone(GatewayCase):
    """微信里审批草稿 (PRM_WECHAT_REVIEW, src/prm/wechat_review.py): with a draft told to the admin's chat, only the
    admin's own one-to-one chat decides it.  Every group message (an @, a cc, the admin's commands, his 「发 1」 or his
    quote of the notification there) and every stranger's or cc user's 「发 1」 / quote stays silent and decides
    nothing, CLAUDE_RELAY_ONLY on or off; the admin's own answer is the one that counts."""

    HER = "wxid_creator01"

    def review_gateway(self, relay_only=False, **extra):
        router = self.gateway(relay_only=relay_only, **extra)
        cfg = SimpleNamespace(admin_wxid=ADMIN, claude_relay_wxids=[], prm_copilot="on", prm_wechat_review="on",
                              claude_relay_only="on" if relay_only else "off")     # (Bot.run: one config for both)
        self.told = []
        self.prm = PrmService(cfg, self.relay, store=PrmStore(":memory:"), clock=lambda: NOW,
                              send=lambda chat, text: self.told.append((chat, text)) or True)
        party = self.prm.register(self.HER, "小美", "测试达人")
        deal = self.prm.store.deal_of(party["id"])
        self.number = self.prm.store.add_packet(
            deal_id=deal["id"], party_id=party["id"], job_id=None, chat_id=self.HER, kind="other", text="在的～",
            attachments=[], intent="", slots={}, stage_proposal="", needs_attention=False, reason="")
        self.prm.wechat_review.sweep()
        [(chat, text)] = self.told
        self.head = text.split("\n")[0]
        assert chat == ADMIN and self.head == f"#{self.number} 草稿 · 小美 · 私聊"
        router._prm = self.prm
        return router

    def answers(self):
        n = self.number
        return [dict(content="1", msg_type=49, quoted_content=self.head), dict(content=f"发 {n}"),
                dict(content=f"改 {n} 好的老师"), dict(content=f"不发 {n}"), dict(content="1"), dict(content="好"),
                dict(content=f"执行 {n}"), dict(content="执行", msg_type=49, quoted_content=self.head)]

    def test_no_group_message_and_nobody_else_decides_a_draft(self):
        for relay_only in (False, True):
            router = self.review_gateway(relay_only=relay_only)
            for i, fields in enumerate(GROUP_MESSAGES + self.answers()):
                for sender in (ADMIN, "wxid_member"):
                    line = {"sender_name": "某人", **fields, "sender_id": fields.get("sender_id", sender)}
                    assert router.handle(group_msg(f"g{relay_only}{i}{sender}", **line)) is None, line
                    assert self.trace.notes["ended_by"] == "silence", line
            for i, fields in enumerate(self.answers()):
                for sender in ("wxid_stranger", "wxid_helper"):
                    assert router.handle(private_msg(f"p{relay_only}{i}{sender}", sender_id=sender, **fields)) is None
            assert self.prm.store.packet(self.number)["status"] == "pending" and self.jobs() == 0
            assert len(self.told) == 1                                       # (nothing more was said to anyone)

    def test_the_admins_own_answer_is_the_one_that_counts(self):
        router = self.review_gateway(relay_only=True)
        self.prm.wechat_review.note_sent(ADMIN, self.head)                  # (the notification: the last thing said)
        assert "#1" in router.handle(admin_msg("a0", "1"))                   # relay only: a bare 1 is Claude's task
        assert self.prm.store.packet(self.number)["status"] == "pending" and self.jobs() == 1
        assert router.handle(admin_msg("a1", "1", msg_type=49, quoted_content=self.head)) == (
            f"#{self.number} 已批准，正在发给 小美")
        assert self.trace.notes["ended_by"] == "wechat_review" and self.stored(router, "a1") == 0
        assert self.prm.store.packet(self.number)["status"] == "approved" and self.jobs() == 1
        assert "#2" in router.handle(admin_msg("a2", "跑一下测试"))           # every other line: as before


class NoStrangerIsEverAnswered(GatewayCase):
    def test_a_private_chat_that_is_no_task_ends_in_silence(self):
        router = self.gateway()
        for i, text in enumerate(("你好", "在吗？", "cc 跑一下测试", "帮助", "同意好友", "总结一下", "加达人 1", "待加达人",
                                  "接群", "接群 1", "是 1", "不接", "不接群 测试群", "是她 1", "不是她 1")):
            assert router.handle(private_msg(f"p{i}", text)) is None, text
        assert self.jobs() == 0

    def test_the_admin_chatting_without_cc_gets_no_reply(self):
        router = self.gateway()
        assert router.handle(admin_msg("a1", "今天天气怎么样")) is None
        assert self.trace.notes["ended_by"] == "silence"


class WhatIsAnswered(GatewayCase):
    def test_the_admins_cc_task_gets_its_receipt(self):
        router = self.gateway()
        receipt = router.handle(admin_msg("a1", "cc 跑一下测试"))
        assert receipt and "#1" in receipt and self.jobs() == 1

    def test_relay_only_takes_every_line_of_the_admin_but_the_account_commands(self):
        router = self.gateway(relay_only=True)
        assert "未启用好友管理组件" in router.handle(admin_msg("a1", "添加好友 abc 你好"))
        assert "未启用好友管理组件" in router.handle(admin_msg("a1b", "添加好友：test_wxid_001 附言"))
        assert router.handle(admin_msg("a2", "查状态")).startswith("账号状态")
        assert self.jobs() == 0                                              # nothing went to the Mac
        assert "#1" in router.handle(admin_msg("a3", "跑一下测试"))
        assert "#2" in router.handle(admin_msg("a4", "cc 添加好友 是什么功能"))   # with cc: a task too
        assert self.relay.store.get(2)["text"] == "添加好友 是什么功能"
        help_text = router.handle(admin_msg("a5", "帮助"))
        assert "不用打 cc" in help_text and "添加好友 号码 [备注=名字] [附言]" in help_text and "查状态" in help_text
        assert "加达人 编号" in help_text
        assert "没打开" in router.handle(admin_msg("a6", "加达人 1"))          # a command, never a task for the Mac
        assert self.jobs() == 2
        assert "接群 / 接群 编号或群名 / 不接群 群名" in help_text
        assert router.handle(admin_msg("a7", "接群")) == NO_GROUP_LINKS      # (no copilot here): a command all the same
        assert self.jobs() == 2
        assert "#3" in router.handle(admin_msg("a8", "是 1"))                # no question open: her words go to the Mac


class OldChatSettingsDoNothing(GatewayCase):
    OLD_ENV = {
        "AI_BACKEND": "deepseek", "DEEPSEEK_API_KEY": "", "CHAT_PERSONA_PROFILE": "custom",
        "CHAT_PERSONA_NAME": "某某", "PROACTIVE_ENABLED": "true", "WELCOME_ENABLED": "true",
        "PIPELINE_V2": "single", "MEMORY_V2": "on", "TRIGGER_KEYWORDS": "总结一下", "FUN_ENABLED": "true",
        "TODO_ENABLED": "true", "WEB_SEARCH_ENABLED": "true", "SEND_STICKERS": "on", "MODEL_ROUTE": "local",
        "BOT_DISPLAY_NAME": BOT, "ADMIN_WXID": ADMIN,
    }

    def test_an_old_env_file_loads_without_any_ai_key_and_its_chat_switches_are_gone(self):
        from src.config import load_config
        with patch.dict(os.environ, self.OLD_ENV, clear=True):
            config = load_config()
        for name in ("ai_backend", "chat_persona_profile", "proactive_enabled", "welcome_enabled",
                     "pipeline_v2", "memory_v2", "trigger_keywords", "fun_enabled", "todo_enabled",
                     "web_search_enabled", "send_stickers", "model_route"):
            assert not hasattr(config, name), name
        router = self.gateway(bot_display_name=config.bot_display_name)
        assert router.handle(group_msg("g1", "总结一下")) is None
        assert router.handle(group_msg("g2", f"@{BOT} 你好", is_at_mentioned=True)) is None

    def test_the_router_has_no_model_and_the_chat_modules_are_gone(self):
        router = self.router()
        for name in ("_summarizer", "_detector", "_nicks", "_proactive_gate", "_memory_worker", "_todo"):
            assert not hasattr(router, name), name
        for module in GONE:
            assert importlib.util.find_spec(module) is None, module
