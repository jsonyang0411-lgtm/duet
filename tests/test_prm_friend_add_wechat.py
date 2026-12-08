"""加微信在微信里 (PRM_FRIEND_ADD_AUTO_LINK / PRM_FRIEND_ADD_WECHAT, 2026-11-16; src/prm/friend_add_wechat.py).

The operator: going to the console only to click 「是她」 is a nuisance.  What the bot is sure of it does itself (a new
friend 确定是她 for exactly one record: linked a minute later as 「是她，登记并关联」 does it, the admin told once and how
to undo it); what needs a person is asked once in the admin's own chat and answered there: 「是她 N」 / 「不是她 N」 (the
latter also undoes an automatic link).  Never on 很可能 / 可能, two friends as sure, a stopped creator; nothing without an
admin's own chat or on the Mac's edge side; never a full number or a wxid in a line, an event, the log or a relay job.

The PRM service, the relay, the admin handler and the auto-accept are the real ones; the friend manager is
test_friend_adds' fake.  Every name, id and number is made up (小鹿 / 小青, dy_demo0N, 13800000000 …).
"""

import json
import logging
import time

import pytest

from test_friend_adds import AWEME, PHONE, WECHAT, FakeManager, friend
from test_prm import ADMIN, CREATOR, Clock, config

from src.admin import AdminCommandHandler, help_text
from src.prm import friend_add_wechat as FW
from src.prm import friend_adds as FA
from src.prm.boss_groups import AUTO_STATE, AUTO_TELL_MAX, AUTO_TELL_TRIES, BOSS_SCAN_SEC, BossGroups
from src.prm.service import PrmService, event_out
from src.prm.store import PrmStore
from src.relay.service import ClaudeRelay, MAX_AGE_SEC
from src.relay.store import RelayStore
from src.wechat.friend_manager import AutoFriendService

WAIT = FW.AUTO_WAIT_SEC + 1
BOTH = {"prm_friend_add_auto_link": "on", "prm_friend_add_wechat": "on"}


class World:
    """The PRM service with PRM_FRIEND_ADD on (``settings``: the switches), the admin handler as Bot._wire_friend_adds
    wires it; ``told``: what the bot said in the admin's chat; ``send_ok`` False: WeChat takes nothing."""

    def __init__(self, tmp_path, *, store=None, relay_store=None, clock=None, **settings):
        self.tmp_path = tmp_path
        self.clock = clock or Clock(time.mktime((2026, 11, 16, 10, 0, 0, 0, 0, -1)))
        self.settings = {"prm_friend_add": "on", **settings}
        self.sent, self.send_ok = [], True
        self.relay = ClaudeRelay(config(), store=relay_store or RelayStore(":memory:"), clock=self.clock,
                                 files_dir=tmp_path / "relay")
        self.prm = PrmService(config(**self.settings), self.relay, store=store or PrmStore(":memory:"), clock=self.clock,
                              send=self._send)
        self.store = self.prm.store
        self.adds = self.prm.friend_adds
        self.manager = FakeManager()
        self.auto = AutoFriendService(self.manager, watch=False, enabled=False, wall_clock=self.clock)
        self.admin = AdminCommandHandler(friend_manager=self.manager, auto_friend_service=self.auto)
        self.adds.spawn = lambda fn: fn()
        self.adds.clear_clipboard = lambda text: True
        self.adds.attach(self.admin, self.auto, notify=None)
        self.admin.set_friend_adds(self.adds)
        if self.prm.friend_add_wechat.on:                    # (Bot._wire_friend_adds)
            self.admin.set_friend_add_answers(self.prm.friend_add_wechat)

    def _send(self, chat, text):
        self.sent.append((chat, text))
        return self.send_ok

    def told(self):
        return [text for chat, text in self.sent if chat == ADMIN]

    def round(self, after=WAIT):
        """A while later, one round of PRM's sender thread (what it said in the admin's chat)."""
        before = len(self.told())
        self.clock.now += after
        self.prm.tick()
        return self.told()[before:]

    def say(self, text, **msg):
        """The admin types ``text`` in the admin's chat (``msg``: the message's fields, as the route hands them)."""
        fields = {"message_id": f"a{time.time_ns()}", "chat_id": ADMIN, "sender_id": ADMIN, "content": text,
                  "msg_type": 1, "is_group": False, "timestamp": self.clock.now, "quoted_content": ""}
        fields.update(msg)
        return self.admin.handle(text, msg=fields)

    def sent_one(self, aweme=AWEME, nickname="小鹿", wechat=WECHAT, phone=PHONE):
        """A record pasted and added (a request went out); the gap passes."""
        add_id = self.adds.paste(aweme, nickname, {"wechat": wechat, "phone": phone})["id"]
        self.adds.confirm(add_id)
        self.clock.now += 121
        return add_id

    def record(self, add_id):
        return self.store.friend_add(add_id)

    def events(self, party_id):
        deal = self.store.deal_of(party_id)
        return [e for e in reversed(self.store.events(deal["id"], limit=200))]

    def stop(self):
        self.auto.stop()
        self.prm.stop()
        self.relay.stop()


def world_of(tmp_path, **settings):
    return World(tmp_path, **settings)


@pytest.fixture
def auto(tmp_path):
    w = World(tmp_path, prm_friend_add_auto_link="on")
    yield w
    w.stop()


@pytest.fixture
def ask(tmp_path):
    w = World(tmp_path, prm_friend_add_wechat="on")
    yield w
    w.stop()


@pytest.fixture
def both(tmp_path):
    w = World(tmp_path, **BOTH)
    yield w
    w.stop()


def sure_friend(**more):
    """She accepted our request; her name on our side is the record's remark (确定是她)."""
    return friend(name="抖音-小鹿", own_greeting="", **more)


# ── the switches ──────────────────────────────────────────────────────────────

def test_off_by_default_nothing_is_linked_asked_or_a_command(tmp_path):
    w = World(tmp_path)
    try:
        add_id = w.sent_one()
        w.adds.on_new_friend(sure_friend())
        assert w.round() == [] and w.round() == []
        assert w.record(add_id)["state"] == "requested" and w.store.parties() == []
        assert w.say(f"是她 {add_id}") is None and w.say(f"不是她 {add_id}") is None and not w.admin.is_command("是她 1")
        assert not w.prm.friend_add_wechat.on and FW.HELP_LINE not in w.admin.handle("帮助")
        assert w.store.meta_value(AUTO_STATE) is None
    finally:
        w.stop()


def test_the_switches_need_prm_friend_add_and_are_never_on_on_the_edge_side():
    on = {"prm_friend_add": "on", **BOTH}
    assert FA.wechat_switches(config(**on)) == (True, True)
    assert FA.wechat_switches(config(**{**on, "prm_friend_add": "off"})) == (False, False)
    assert FA.wechat_switches(config(**on, wechat_backend="edge")) == (False, False)
    assert FA.wechat_switches(config(prm_friend_add="on")) == (False, False)        # (an older config: off)
    assert FA.wechat_switches(config(prm_friend_add="on", prm_friend_add_wechat="on")) == (False, True)


# ── PRM_FRIEND_ADD_AUTO_LINK: sure, so linked by the bot ──────────────────────

def test_a_sure_one_is_linked_by_the_bot_a_minute_later_and_the_admin_is_told_once(auto, caplog):
    caplog.set_level(logging.INFO)
    w = auto
    add_id = w.sent_one()
    w.adds.on_new_friend(sure_friend())
    assert w.round(after=10) == []                                    # (a minute first: a second friend may come)
    [line] = w.round()
    record = w.record(add_id)
    party = w.store.party_by_wxid("wxid_demo")
    assert (record["state"], record["reason"], record["wxid"], record["party_id"]) == (
        "linked", FA.AUTO_REASON, "wxid_demo", party["id"])
    assert (record["wechat"], record["phone"]) == ("", "")               # (the numbers go, as with a click)
    [link] = w.store.creator_links(party["id"])
    assert (link["account"], link["source"], link["add_id"]) == (AWEME, "friend_add", add_id)
    deal = w.store.deal_of(party["id"])
    assert line == (f"加微信 #{add_id} 已自动关联（确定是她：她在我们这边显示的名字就是加她时写的备注）：新好友「抖音-小鹿」就是"
                    f"百应达人「小鹿」（抖音号 …mo01）→ 达人「抖音-小鹿」（新登记的，合作单 {deal['id']} 号）。"
                    f"不对就回「不是她 {add_id}」撤销关联（她登记的达人身份不撤，要停用到控制台）")
    [event] = [e for e in w.events(party["id"]) if e["kind"] == "friend_add_link"]
    assert event["actor"] == "system" and event["detail"]["auto"] is True
    assert event["detail"]["evidence"] == ["她在我们这边显示的名字就是加她时写的备注"]
    assert event_out(event)["name"] == (f"关联抖音号 {AWEME}（加微信 #{add_id}）：机器人确定是她，自己关联的"
                                        "（她在我们这边显示的名字就是加她时写的备注）")
    assert w.round() == [] and w.round(after=BOSS_SCAN_SEC + 1) == []    # (said once)
    assert FA.REASONS[record["reason"]].startswith("机器人按「确定是她」自己关联的")
    assert "linked by auto to wxid_dem" in caplog.text and "小鹿" not in caplog.text


def test_an_automatic_link_suggests_her_remark_when_it_is_not_on_her(auto):
    """She added us herself (the 微信号 she gave is the new friend's: 确定): linked by the bot, and the line suggests
    setting her remark on the phone, as the console does; her 微信号 is in no line."""
    w = auto
    add_id = w.adds.paste("dy_demo02", "小青", {"wechat": "qingqing_01"})["id"]
    w.adds.on_new_friend(friend(wxid="qingqing_01", how="manual", name="青青"))
    [line] = w.round()
    assert line.startswith(f"加微信 #{add_id} 已自动关联（确定是她：她给的微信号就是这个新好友的微信号）：新好友「青青」")
    assert "；建议在手机微信里给她设备注「抖音-小青」。不对就回" in line and "qingqing_01" not in line
    assert w.record(add_id)["state"] == "linked" and w.record(add_id)["wechat"] == ""


def test_a_record_an_operator_linked_meanwhile_is_neither_asked_about_nor_linked_again(both):
    w = both
    add_id = w.sent_one()
    w.adds.on_new_friend(friend(own_greeting=""))
    w.adds.link(add_id, "wxid_demo", "小鹿")
    assert w.round() == [] and w.adds.mark_told(add_id, "wxid_demo") is False
    assert [p["wxid"] for p in w.store.parties()] == ["wxid_demo"]


def test_never_by_itself_on_likely_or_possible(auto):
    w = auto
    likely = w.sent_one()
    w.adds.on_new_friend(friend(own_greeting=""))                      # the only request waiting: 很可能
    waiting = w.adds.paste("dy_demo02", "小青", {})["id"]               # she adds us naming 百应: 可能
    w.adds.on_new_friend(friend(wxid="wxid_qing", how="manual", verify_text="我是小青", name="青青"))
    assert w.record(likely)["candidate"]["level"] == "likely" and w.record(waiting)["candidate"]["level"] == "possible"
    assert w.round() == [] and w.round() == []
    assert w.record(likely)["state"] == "requested" and w.record(waiting)["state"] == "waiting"
    assert w.store.parties() == []


def test_two_new_friends_as_sure_for_one_record_are_never_linked_by_the_bot(auto):
    w = auto
    add_id = w.sent_one()
    w.adds.on_new_friend(sure_friend())
    w.adds.on_new_friend(sure_friend(wxid="wxid_twin"))               # (the same remark: as sure)
    held = w.record(add_id)["candidate"]
    assert (held["wxid"], held["tie"]) == ("wxid_demo", True)
    assert w.round() == [] and w.record(add_id)["state"] == "requested" and w.store.parties() == []


def test_two_records_tied_for_one_friend_give_nobody_a_candidate(auto):
    w = auto
    first, second = w.sent_one(), w.sent_one(aweme="dy_demo02", nickname="小青", wechat="abcdefgh")
    w.store.update_friend_add(second, now=w.clock.now, remark="抖音-小鹿")        # (as an older record might have)
    assert w.adds.on_new_friend(sure_friend()) is None
    assert w.round() == [] and w.store.parties() == []


def test_a_stopped_creator_or_a_douyin_id_of_another_creator_is_never_linked_by_the_bot(auto):
    w = auto
    stopped = w.prm.register("wxid_demo", "停用测试", "测试")
    w.prm.set_active(stopped["id"], False)
    add_id = w.sent_one()
    w.adds.on_new_friend(sure_friend())
    assert w.round() == [] and w.record(add_id)["state"] == "requested"
    assert not w.store.party(stopped["id"])["active"]
    second = w.adds.paste("dy_demo02", "小青", {"wechat": "abcdefgh"})["id"]
    other = w.prm.register("wxid_other_creator", "小青", "测试")
    w.store.add_creator_link(other["id"], "dy_demo02", source="register", now=w.clock.now)
    w.adds.on_new_friend(friend(wxid="abcdefgh", how="manual"))       # (the 微信号 she gave: sure)
    assert w.record(second)["candidate"]["level"] == "sure"
    assert w.round() == [] and w.record(second)["state"] == "offered"
    assert w.adds.auto_why_not(w.record(second)) == "这个抖音号已经关联了另一位达人"


# ── PRM_FRIEND_ADD_WECHAT: asked about in the admin's chat ────────────────────

def test_a_likely_one_is_asked_about_once_and_shi_ta_links_her(ask):
    w = ask
    add_id = w.sent_one()
    w.adds.on_new_friend(friend(own_greeting="", name="小鹿🌸"))
    [line] = w.round()
    assert line == (f"加微信 #{add_id}：新好友「小鹿🌸」很可能是百应达人「小鹿」（抖音号 …mo01）：她通过了我们的申请，现在只有这一条在"
                    f"等她通过。是她就回「是她 {add_id}」（登记并关联），不是就回「不是她 {add_id}」")
    assert w.round() == [] and w.record(add_id)["state"] == "requested"            # (asked once, linked by nobody)
    answer = w.say(f"是她 {add_id}")
    party = w.store.party_by_wxid("wxid_demo")
    deal = w.store.deal_of(party["id"])
    assert answer == (f"好的，#{add_id} 登记并关联了：新好友「小鹿🌸」→ 达人「小鹿🌸」（新登记的，合作单 {deal['id']} 号），"
                      f"抖音号 …mo01")                       # (she accepted our request, its remark on her: no hint)
    record = w.record(add_id)
    assert (record["state"], record["reason"], record["party_id"]) == ("linked", "ok", party["id"])
    [event] = [e for e in w.events(party["id"]) if e["kind"] == "friend_add_link"]
    assert event["actor"] == "admin" and "auto" not in event["detail"]
    assert w.say(f"是她 {add_id}") == f"#{add_id} 已经关联过了"
    assert w.say("是她 99") == "没有加微信 #99 这一条"


def test_a_sure_one_is_asked_about_while_the_bot_does_not_link_by_itself(ask):
    w = ask
    add_id = w.sent_one()
    w.adds.on_new_friend(sure_friend())
    [line] = w.round()
    assert line.startswith(f"加微信 #{add_id}：新好友「抖音-小鹿」确定是百应达人「小鹿」（抖音号 …mo01）：她在我们这边显示的名字")
    assert "没自动关联" not in line and w.record(add_id)["state"] == "requested"


def test_with_both_on_a_sure_one_the_bot_cannot_link_is_asked_about_and_says_why(both):
    w = both
    add_id = w.sent_one()
    w.adds.on_new_friend(sure_friend())
    w.adds.on_new_friend(sure_friend(wxid="wxid_twin"))
    [line] = w.round()
    assert line == (f"加微信 #{add_id}：新好友「抖音-小鹿」确定是百应达人「小鹿」（抖音号 …mo01）：她在我们这边显示的名字就是加她时写"
                    f"的备注（没自动关联：还有一个新好友也一样对得上这一条）。是她就回「是她 {add_id}」（登记并关联），"
                    f"不是就回「不是她 {add_id}」")
    assert w.say(f"不是她 {add_id}") == (f"好的：#{add_id} 的新好友「抖音-小鹿」不是她，以后不再当作 #{add_id} 的人；"
                                       f"#{add_id} 还在「已发申请，等她通过」")
    record = w.record(add_id)
    assert record["candidate"] == {} and record["rejected"] == ["wxid_demo"] and w.store.parties() == []
    assert w.say(f"不是她 {add_id}").startswith(f"#{add_id} 现在没有在微信里问你的新好友")


def test_a_record_that_only_keeps_her_chat_says_so(ask):
    w = ask
    add_id = w.sent_one()
    w.adds.act(add_id, "link_on_accept", {"on": False})
    w.adds.on_new_friend(friend(own_greeting="", name="小鹿🌸"))
    [line] = w.round()
    assert f"是她就回「是她 {add_id}」（只记下是哪个聊天，这一条不登记）" in line
    assert w.say(f"是她 {add_id}") == f"好的，#{add_id} 记下了：新好友「小鹿🌸」就是她（这一条不登记，只记下是哪个聊天）"
    assert w.record(add_id)["wxid"] == "wxid_demo" and w.store.parties() == []


def test_an_answer_names_only_the_candidate_the_line_named(ask):
    """A better candidate came after the line was sent: 「是她 N」 links nobody until the line about her is sent; one
    nobody asked about in WeChat (the console's own) is not linked from here either."""
    w = ask
    add_id = w.sent_one()
    w.adds.on_new_friend(friend(wxid="wxid_maybe", own_greeting=""))                     # likely: asked
    assert len(w.round()) == 1
    w.adds.on_new_friend(sure_friend(wxid="wxid_sure"))                                  # sure: replaces it
    assert w.say(f"是她 {add_id}").startswith(f"#{add_id} 现在没有在微信里问你的新好友")
    assert w.record(add_id)["state"] == "requested"
    [line] = w.round()
    assert "确定是" in line
    assert w.say(f"是她 {add_id}").startswith(f"好的，#{add_id} 登记并关联了")
    assert w.record(add_id)["wxid"] == "wxid_sure"


# ── 「不是她 N」 undoes the bot's own link ─────────────────────────────────────

def test_bu_shi_ta_undoes_the_bots_own_link_and_says_what_was_not_undone(both):
    w = both
    add_id = w.sent_one()
    w.adds.on_new_friend(sure_friend())
    assert len(w.round()) == 1
    party = w.store.party_by_wxid("wxid_demo")
    answer = w.say(f"不是她 {add_id}")
    assert answer == (f"撤销了 #{add_id} 的自动关联：新好友「抖音-小鹿」不再是 #{add_id} 的人，以后也不再当作 #{add_id} 的人；"
                      f"抖音号 …mo01 不再关联到达人「抖音-小鹿」；#{add_id} 回到「已发申请，等她通过」（号码关联时已经按规定清掉了，"
                      "要再加得重新填号）。没撤销的：她还是登记的达人「抖音-小鹿」（这次自动关联时新登记的；不是达人的话到控制台"
                      "「达人名单」停用）；已经派的草稿照旧。")
    record = w.record(add_id)
    assert (record["state"], record["reason"], record["wxid"], record["party_id"]) == (
        "requested", FA.UNDONE_REASON, "", None)
    assert record["rejected"] == ["wxid_demo"] and record["candidate"] == {} and record["closed_at"] is None
    assert w.store.creator_links(party["id"]) == [] and w.store.party(party["id"])["active"]
    [unlinked] = [e for e in w.events(party["id"]) if e["kind"] == "creator_unlinked"]
    # (第四次复查 2026-12-05: the unlink's place in the store's own order, ``seq``)
    assert (unlinked["actor"], unlinked["detail"]) == ("admin", {"account": AWEME, "seq": unlinked["detail"]["seq"]})
    assert isinstance(unlinked["detail"]["seq"], int) and unlinked["detail"]["seq"] > 0
    assert w.adds.on_new_friend(sure_friend()) is None                    # (never offered for it again)
    assert w.say(f"不是她 {add_id}").startswith(f"#{add_id} 现在没有在微信里问你的新好友")
    assert w.round() == []


def test_undoing_a_link_to_a_creator_registered_before_keeps_her_and_says_so(both):
    """PRM_AUTO_REGISTER registered the new friend before: the bot's link only added her 抖音号; undone, she stays as she
    was."""
    w = both
    add_id = w.sent_one()
    party = w.prm.auto_register_friend({"wxid": "wxid_demo", "name": "抖音-小鹿", "how": "requested"})
    w.adds.on_new_friend(sure_friend())
    [line] = w.round()
    assert "→ 达人「抖音-小鹿」（已登记的，只补了关联，合作单 " in line
    assert w.say(f"不是她 {add_id}").endswith("没撤销的：她还是登记的达人「抖音-小鹿」（原来就登记了；不是达人的话到控制台「达人名单」"
                                            "停用）；已经派的草稿照旧。")
    assert w.store.creator_links(party["id"]) == [] and [p["id"] for p in w.store.parties()] == [party["id"]]


def test_an_expired_record_linked_by_the_bot_and_undone_expires_again(both):
    w = both
    add_id = w.sent_one()
    w.clock.now += 14 * 86400 + 10
    w.adds.sweep(force=True)
    assert w.record(add_id)["state"] == "expired"
    closed = w.record(add_id)["closed_at"]
    w.adds.on_new_friend(sure_friend())
    assert len(w.round()) == 1 and w.record(add_id)["state"] == "linked"
    w.say(f"不是她 {add_id}")
    assert (w.record(add_id)["state"], w.record(add_id)["closed_at"]) == ("expired", closed)


def test_a_link_by_a_person_is_not_undone_from_wechat(both):
    w = both
    add_id = w.sent_one()
    w.adds.on_new_friend(friend(own_greeting=""))
    w.adds.link(add_id, "wxid_demo", "小鹿")                             # (the console's 「是她」)
    assert w.say(f"不是她 {add_id}") == f"#{add_id} 是有人确认关联的，不是机器人自动关联的：要取消请到控制台"
    assert w.record(add_id)["state"] == "linked" and w.store.creator_links()
    automatic = w.sent_one(aweme="dy_demo02", nickname="小青", wechat="abcdefgh")
    w.adds.on_new_friend(friend(wxid="wxid_qing", name="抖音-小青", own_greeting=""))
    assert len(w.round()) == 1
    assert w.say(f"是她 {automatic}") == (f"#{automatic} 已经自动关联好了（新好友「抖音-小青」）：不对的话回「不是她 {automatic}」撤销")


# ── which lines are answers ───────────────────────────────────────────────────

def test_only_typed_lines_of_the_admins_own_chat_written_lately_are_answers(ask):
    w = ask
    add_id = w.sent_one()
    w.adds.on_new_friend(friend(own_greeting=""))
    w.round()
    n = add_id
    assert w.say(f"[语音] 是她 {n}", msg_type=34) == f"「是她」「不是她」要打字发（语音不算，免得听错）：比如「是她 {n}」"
    assert w.say(f"是她 {n}", msg_type=49, quoted_content="wxid_admin: 加微信 #1：…") == (
        f"引用的消息不算：不引用，直接打字发「是她 {n}」")
    assert w.say(f"是她 {n}", timestamp=w.clock.now - MAX_AGE_SEC - 120) == (
        f"这条「是她 {n}」是 {round((MAX_AGE_SEC + 120) / 60)} 分钟前写的（微信这会儿才读到），太久了，没做：要做的话请再发一次")
    assert w.say(f"是她 {n}\n顺便问一下") == FW.MORE_TEXT
    for text in (f"是她 {n}？", f"是她 {n}吗", "是她吗", "是她", f"是她们 {n}", f"不是她的 {n}", f"是她 {n}…"):
        assert w.say(text) is None, text
    assert w.say(f"是她 {n}", is_group=True, chat_id="room@chatroom") is None          # (a group)
    assert w.say(f"是她 {n}", sender_id=CREATOR, chat_id=CREATOR) is None              # (somebody else's chat)
    assert w.record(add_id)["state"] == "requested"
    for text in (f"是她 {n}", f"不是她 #{n}", f"是她{n}。", f"不是她 ＃{n}！"):
        assert w.admin.is_command(text), text
    assert w.say(f"是她 #{n}。").startswith(f"好的，#{n} 登记并关联了")


def test_an_admin_wxid_that_is_no_admins_own_chat_gets_nothing(tmp_path):
    for admin, setup in (("", None), ("room@chatroom", None), (CREATOR, "creator")):
        w = World(tmp_path, admin_wxid=admin, **BOTH)
        try:
            if setup == "creator":
                w.store.add_party(CREATOR, "小美", "测试", now=w.clock.now)         # (ADMIN_WXID is hers)
            add_id = w.sent_one()
            w.adds.on_new_friend(sure_friend())
            assert w.round() == [] and w.sent == [] and w.record(add_id)["state"] == "requested", admin
            assert w.prm.friend_add_wechat.sweep() is None
            if admin:
                assert w.say(f"是她 {add_id}", sender_id=admin, chat_id=admin) is None, admin
        finally:
            w.stop()


def test_the_edge_side_has_neither(tmp_path):
    w = World(tmp_path, wechat_backend="edge", **BOTH)
    try:
        add_id = w.sent_one()
        w.adds.on_new_friend(sure_friend())
        assert not w.prm.friend_add_wechat.on and w.round() == [] and w.record(add_id)["state"] == "requested"
    finally:
        w.stop()


def test_help_names_the_answers_while_a_switch_is_on(ask):
    assert help_text(FW.HELP_LINE) == ask.admin.handle("帮助") and "是她 <编号> / 不是她 <编号>" in ask.admin.handle("帮助")


# ── the queue: retried, capped, kept across a restart ─────────────────────────

def test_a_line_wechat_did_not_take_is_tried_again_and_a_restart_keeps_it(tmp_path):
    w = World(tmp_path, **BOTH)
    try:
        add_id = w.sent_one()
        w.adds.on_new_friend(sure_friend())
        w.send_ok = False
        assert len(w.round()) == 1                                       # tried, not taken
        owed = json.loads(w.store.meta_value(AUTO_STATE))["owed"]
        assert [item[0] for item in owed] == [f"friend_add:{add_id}"] and owed[0][2] == "friend_add"
        assert w.round(after=10) == []                                   # (again a scan's while later)
        assert len(w.round(after=BOSS_SCAN_SEC + 1)) == 1
        w.prm.stop()
        w.send_ok = True
        again = World(tmp_path, store=w.store, clock=w.clock, **BOTH)    # the bot restarted, the switches on
        try:
            [line] = again.round()
            assert line == owed[0][1] and json.loads(again.store.meta_value(AUTO_STATE))["owed"] == []
        finally:
            again.stop()
    finally:
        w.stop()


def test_a_restart_with_the_switches_off_drops_the_lines_owed(tmp_path):
    w = World(tmp_path, **BOTH)
    try:
        w.sent_one()
        w.adds.on_new_friend(sure_friend())
        w.send_ok = False
        w.round()
        w.prm.stop()
        BossGroups(w.store, config(prm_friend_add="on"), clock=w.clock)          # restarted with both off
        assert json.loads(w.store.meta_value(AUTO_STATE))["owed"] == []
    finally:
        w.stop()


def test_at_most_a_rounds_worth_of_lines_at_once(ask):
    w = ask
    ids = [w.adds.paste(f"dy_demo1{n}", f"测试{n}", {})["id"] for n in range(AUTO_TELL_MAX + 1)]
    for n, add_id in enumerate(ids):
        w.adds.on_new_friend(friend(wxid=f"wxid_new{n}", how="manual", name=f"抖音-测试{n}"))
    assert len(w.round()) == AUTO_TELL_MAX
    assert len(w.round(after=BOSS_SCAN_SEC + 1)) == 1
    assert AUTO_TELL_TRIES > 1


# ── never a full number or a wxid ─────────────────────────────────────────────

def test_no_full_number_nor_wxid_in_a_line_an_event_the_log_or_a_relay_job(tmp_path, caplog):
    """Her 微信号 is the new friend's wxid (确定) and shows in her WeChat name too, her phone in the 百应 nickname: every
    line, event, log line and relay job has them masked; also when the bot links her itself and the admin undoes it."""
    caplog.set_level(logging.DEBUG)
    w = World(tmp_path, **BOTH)
    try:
        number, phone = "meimei_88", "13900001111"
        asked = w.adds.paste("dy_demo03", f"小美{phone}", {"wechat": number, "phone": phone})["id"]
        w.adds.on_new_friend(friend(wxid=number, how="manual", name=f"美美 {number}"))     # sure: her 微信号
        w.adds.on_new_friend(friend(wxid="wxid_twin3", how="manual", name="抖音-dy_demo03"))      # (as sure: a tie)
        linked = w.sent_one()
        w.adds.on_new_friend(sure_friend())
        lines = w.round()
        assert len(lines) == 2 and any("没自动关联" in line for line in lines)
        w.say(f"是她 {asked}")
        w.say(f"不是她 {linked}")
        w.clock.now += 120
        w.prm.tick()
        everything = "\n".join([*w.told(), *(json.dumps(e, ensure_ascii=False) for p in w.store.parties()
                                             for e in w.events(p["id"])),
                                caplog.text,
                                *(f"{j['text']} {j['meta']}" for j in w.relay.store.list_jobs(limit=100))])
        for secret in (number, phone, WECHAT, PHONE, "wxid_demo", "wxid_twin3"):
            assert secret not in everything, secret
        assert "me****88" in "\n".join(w.told())
    finally:
        w.stop()
