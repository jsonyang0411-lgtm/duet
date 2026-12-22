"""Regression tests of the second adversarial review of the WeChat door (K2-K10; K1 is tests/test_agent_watch_clock.py): a creator made
invisible through dossier_update (K2), a first look that failed or proposed snoozing the chat (K3), an unreadable dossiers.db hiding every
linked chat (K4), strangers starving a new creator (K5), parcel events lost on a kill and parcels of orders with more than five (K6),
a hand reply / an ignore not voiding the proposed sends (K7), the operator's own session marking without being seen (K8), a parcel look
proposing into any chat without a word (K9), the daily line about ignored chats and the links taking effect at once (K10).  Each scenario is
one of the reviewer's probes (review-stageb/probe_scope.py, probe_ships.py).  All data is invented."""

import json
import time

import pytest

from agent_wechat_support import ADMIN, GROUP, HER, OTHER
from test_agent_loop import rep
from test_agent_ships import ACCOUNT, LEFT, Script, entry, printed
from test_agent_watch import C, Door, M, OK_TEXT, T0
from test_agent_watch_scope import DAY, END_LINE, IGNORED_HEAD, SAYING, link, looked, marks, more_chats, tool_result
from test_agent_watch_ships import MINUTES, NO1, NO2, baseline, out, poll, waiting

from src.agent import dossier, scope
from src.agent import ships as S
from src.agent import watch
from src.agent.dossier import Dossiers
from src.agent.llm import ModelError
from src.agent.tools import dossier_tools
from src.agent.words import framed

DOWN = "达人档案读不了"


@pytest.fixture
def d(tmp_path, monkeypatch):
    door = Door(tmp_path, monkeypatch, begin=False, ours=False)
    door.settings.ships_fast_path = False      # (P10: the looks a parcel gets from the model, whose guards these are; code's
    dossier_tools.register(door.registry, door.settings)                       # own notices: tests/test_agent_p10_ships_fast.py)
    door.script = Script(printed())
    door.w = door.watcher(ships=S.Ships(door.settings, run=door.script, clock=door.clock))
    door.w.start()
    yield door
    door.stop()


def update(*ops, creator="小美", new=None):
    args = {"ops": list(ops)}
    args.update({"new": new} if new else {"creator": creator})
    return ("dossier_update", args)


def tail(ref):
    return f"（…{ref[-4:]}）"


# ── K2: a creator cannot be made invisible ──

def test_k2_a_chat_unlinked_in_a_look_cannot_be_marked_ignore_in_the_same_run_and_the_operator_is_told_of_the_unlink(d):
    """The review's P1a: the 'a linked chat cannot be ignored' guard was walked round by unlinking the chat first."""
    link(d)
    d.client.replies += [rep("", update({"op": "unlink_chat", "ref": HER})), rep("", ("chat_scope", {"chat": HER, "scope": "ignore", "why": "闲聊"})),
                         rep("不用做什么")]
    d.look(HER)
    error, text = tool_result(d, 2)
    assert error and "刚从档案里断开过" in text
    assert marks(d)[HER].get("scope") != "ignore" and d.w.scopes.of(HER, d.clock()) != scope.IGNORE
    told = [t for t in d.told() if "断开了" in t]
    assert len(told) == 1 and "· 「小美测试」" + tail(HER) + "：从「小美」的档案里断开了" in told[0] and told[0].startswith(M)
    d.relay.event(HER, "other", at=T0 + 100)                                    # (her next message is not dropped: the chat is simply unknown again)
    d.step()
    d.step(60)
    assert HER in looked(d)[1:]


def test_k2_the_marks_applied_after_the_look_refuse_a_chat_that_run_unlinked_too(d):
    link(d)
    d.w._marking, d.w._marks_q = {"by": "look", "focus": HER}, []
    d.w._queue_mark(HER, "ignore", "x")
    d.w.scopes.forget_links()
    store = Dossiers(d.settings.agent_home / "dossiers.db")
    store.unlink_chat(1, HER)
    store.close()
    d.w._apply_marks("look", {HER: "小美"})
    assert marks(d).get(HER, {}).get("scope") is None and any("标记没有记" in line for line in d.logs)


def test_k2_a_look_at_one_chat_links_and_unlinks_that_chat_only(d):
    """The review's P9: from a look at HER a model made 20 chats ours and undid an ignore of another chat."""
    marks(d)[GROUP] = {"scope": "ignore", "scope_at": T0, "why": "无关的群"}
    d.client.replies += [rep("", update({"op": "link_chat", "ref": GROUP, "name": "甲", "kind": "group"}, {"op": "link_chat", "ref": OTHER, "name": "乙"},
                                       {"op": "link_chat", "ref": HER, "name": "小美测试"}, new="测试达人")), rep("不用做什么")]
    d.look(HER)
    error, text = tool_result(d, 1)
    assert text.count("只能连、断正在看的这个聊天") == 2 and "连上了：私聊「小美测试」" in text
    d.w.scopes.forget_links()
    assert dossier.linked_refs(d.settings.agent_home / "dossiers.db") == {HER}
    assert d.w.scopes.of(GROUP, d.clock()) == scope.IGNORE and d.w.scopes.of(OTHER, d.clock()) == scope.FIRST


def test_k2_a_look_at_one_chat_cannot_unlink_another_chat(d):
    link(d, GROUP, "小美合作测试群", "group")
    d.client.replies += [rep("", update({"op": "unlink_chat", "ref": GROUP})), rep("不用做什么")]
    d.look(HER)
    assert "只能连、断正在看的这个聊天" in tool_result(d, 1)[1] and dossier.linked_refs(d.settings.agent_home / "dossiers.db") == {GROUP}


def test_k2_a_look_for_a_parcel_links_and_unlinks_nothing(d):
    link(d, GROUP, "小美合作测试群", "group")
    baseline(d, waiting())
    d.client.replies += [rep("", update({"op": "link_chat", "ref": HER, "name": "甲"}, {"op": "unlink_chat", "ref": GROUP})), rep("不用做什么")]
    poll(d, out())
    error, text = tool_result(d, 1)
    assert text.count("不能连也不能断聊天") == 2 and dossier.linked_refs(d.settings.agent_home / "dossiers.db") == {GROUP}


def test_k2_the_operators_own_session_may_link_and_unlink_any_chat(d):
    link(d, GROUP, "小美合作测试群", "group")
    d.client.replies += [rep("", update({"op": "link_chat", "ref": OTHER, "name": "路人", "kind": "private"}, {"op": "unlink_chat", "ref": GROUP})),
                         rep("好了")]
    d.operator_says("把路人连到小美，把群断开")
    assert dossier.linked_refs(d.settings.agent_home / "dossiers.db") == {OTHER} and "只能连、断" not in tool_result(d, 1)[1]


def test_k2_the_ignored_notice_names_each_chat_with_the_last_4_characters_of_its_ref_and_the_operators_session_has_the_same_text(d):
    d.client.replies += [rep("", ("chat_scope", {"chat": HER, "scope": "ignore", "why": "朋友闲聊"})), rep("好")]
    d.look(HER)
    [told] = d.told()
    assert "· 「小美测试」" + tail(HER) + "：朋友闲聊" in told
    note = json.dumps(d.w._op.history[-1], ensure_ascii=False)
    assert "· 「小美测试」" + tail(HER) + "：朋友闲聊" in note and HER in note and "<untrusted>" in note and "系统记录" in note


# ── K3: a first look that failed or proposed does not snooze the chat for a day ──

def test_k3_a_first_look_that_failed_is_tried_again_in_10_minutes_three_times_at_most_then_he_is_told_and_it_rests_24_hours(d):
    """The review's P2a: a model that timed out decided nothing, and the chat was dropped for 24 hours without a word."""
    d.client.replies += [ModelError("timeout", "model timed out")] * 3
    d.look(HER)
    assert d.told() == ["看「小美测试」的新消息时出错了（model timed out），10 分钟后我再试一次"]
    assert d.w.scopes.of(HER, d.clock()) == scope.FIRST and "first_at" not in marks(d)[HER] and HER in d.w.state["pending"]
    d.step(300)
    assert len(d.client.calls) == 1                                             # (not before 10 minutes)
    d.relay.event(HER, "other", at=T0 + 400)                                    # (a new event does not shorten the wait)
    d.step(30)
    assert len(d.client.calls) == 1
    d.step(300)                                                                 # (more than 10 minutes after the first try)
    assert len(d.client.calls) == 2 and len(d.told()) == 1                      # (the second failure is not told again)
    d.step(610)
    assert len(d.client.calls) == 3
    assert d.told()[1:] == ["第一次看「小美测试」试了 3 次都没看成：先放 24 小时，它再有新消息我再试；要我现在看，跟我说一声"]
    assert d.w.scopes.of(HER, d.clock()) == scope.WAIT and HER not in d.w.state["pending"]
    d.look(HER, wait=50)
    assert len(d.client.calls) == 3                                             # (24 hours of rest now)
    d.client.replies += [rep("拿不准")]
    d.step(DAY)
    d.look(HER, wait=50)
    assert len(d.client.calls) == 4 and d.first_text(3).startswith(SAYING)


def test_k3_a_first_look_that_ran_out_of_steps_is_tried_again_too_and_a_restart_keeps_the_wait(d):
    d.settings.max_steps = 2
    d.client.replies += [rep("", ("chat_read", {"target": HER})), rep("还没查完")]
    d.look(HER)
    assert d.told() == ["「小美测试」这次没看完（步数用完了）：10 分钟后我再试一次"] and d.w.scopes.of(HER, d.clock()) == scope.FIRST
    d.restart()
    assert HER in d.w.state["pending"] and d.w.state["marks"][HER]["first_tries"] == 1
    d.step(100)
    assert len(d.client.calls) == 2                                             # (the restart does not bring the retry forward)
    d.client.replies += [rep("不用做什么")]
    d.step(550)
    assert len(d.client.calls) == 3


def test_k3_a_first_look_that_proposed_without_marking_makes_the_chat_ours_by_code(d):
    """The review's P2b: her answer to our own proposal was never looked at."""
    d.client.replies += [rep("", ("propose_wechat_send", {"chat": HER, "text": OK_TEXT})), rep("提议了一条回复")]
    d.look(HER)
    assert d.w.scopes.of(HER, d.clock()) == scope.OURS and marks(d)[HER]["scope"] == "ours" and "first_at" not in marks(d)[HER]
    d.client.replies += [rep("不用做什么")]
    d.clock.advance(600)
    d.look(HER, at=T0 + 700)
    assert len(d.client.calls) == 3 and SAYING not in d.first_text(2)           # (her next words get a normal look)


def test_k3_a_first_look_that_only_asked_the_operator_makes_the_chat_ours_by_code(d):
    d.client.replies += [rep("", ("notify_operator", {"text": "她问能不能加寄，要不要答应？"})), rep("问了店主")]
    d.look(HER)
    assert marks(d)[HER]["scope"] == "ours"


def test_k3_a_first_look_that_ended_normally_with_nothing_proposed_asked_or_marked_still_rests_24_hours(d):
    d.client.replies += [rep("拿不准：像是助理")]
    d.look(HER)
    assert marks(d)[HER]["first_at"] == d.clock() and d.w.scopes.of(HER, d.clock()) == scope.WAIT
    d.look(HER, wait=50)
    assert len(d.client.calls) == 1


# ── K4: an unreadable dossiers.db hides no linked chat ──

def test_k4_with_the_dossiers_unreadable_every_unmarked_chat_is_looked_at_as_a_normal_look_and_he_is_told_once(d):
    """The review's P3: a linked chat was unknown, got one first look and then a silent 24 hours."""
    link(d)
    path = d.settings.agent_home / "dossiers.db"
    good = path.read_bytes()
    path.write_bytes(b"x" * 4096)
    d.w.scopes.forget_links()
    d.client.replies += [rep("不用做什么")] * 4
    for i in range(3):
        d.look(HER, at=T0 + i * 1000)
        d.step(1800)
    assert len(d.client.calls) == 3 and all(SAYING not in d.first_text(i) for i in range(3))
    told = [t for t in d.told() if DOWN in t]
    assert told == [f"{DOWN}（DatabaseError）：这段时间每个聊天我都照常看，不会标成不看"]
    path.write_bytes(good)                                                      # (readable again: back to the rules; a new outage is told again)
    d.w.scopes.forget_links()
    assert d.w.scopes.of(HER, d.clock()) == scope.OURS and d.w.scopes.of(OTHER, d.clock()) == scope.FIRST
    d.step(1)
    path.write_bytes(b"y" * 4096)
    d.step(120)
    assert len([t for t in d.told() if DOWN in t]) == 2


def test_k4_an_ignore_is_refused_when_it_is_applied_while_the_dossiers_cannot_be_read(d):
    """The review's P3b: the tool said no, then the file went away before the mark was applied, and the linked chat was ignored."""
    link(d)
    d.w._marking, d.w._marks_q = {"by": "look", "focus": HER}, []
    d.w._queue_mark(HER, "ignore", "x")
    (d.settings.agent_home / "dossiers.db").write_bytes(b"x" * 4096)
    d.w._apply_marks("look")
    assert marks(d).get(HER, {}).get("scope") is None and d.w.scopes.of(HER, d.clock()) == scope.OURS


def test_k4_a_marked_ignore_chat_stays_ignored_during_the_outage_and_an_ours_one_stays_ours(d):
    marks(d)[OTHER] = {"scope": "ignore", "scope_at": T0, "why": "闲聊"}
    marks(d)[GROUP] = {"scope": "ours", "scope_at": T0}
    (d.settings.agent_home / "dossiers.db").write_bytes(b"x" * 4096)
    d.w.scopes.forget_links()
    assert d.w.scopes.of(OTHER, d.clock()) == scope.IGNORE and d.w.scopes.of(GROUP, d.clock()) == scope.OURS and d.w.scopes.of(HER, d.clock()) == scope.OURS


# ── K5: strangers do not starve a new creator ──

def test_k5_private_chats_get_their_first_look_before_groups_and_he_is_told_once_an_hour_how_many_wait(d):
    """The review's P8: 20 noisy groups held a new creator's first look for hours."""
    d.settings.first_looks_per_hour = 12
    d.restart()
    groups = more_chats(d, 14, kind="group")
    d.client.replies += [rep("拿不准") for _ in range(40)]
    for ref in groups[:12]:
        d.relay.event(ref, "other", at=T0)
    d.step()
    d.step(50)
    assert looked(d) == groups[:12]
    for ref in groups[12:]:                                                     # two more groups, then a creator's private chat
        d.relay.event(ref, "other", at=T0 + 100)
    d.relay.event(HER, "other", at=T0 + 100)
    d.step()
    d.step(50)
    assert len(d.client.calls) == 12 and len(d.w.state["pending"]) == 3
    told = [t for t in d.told() if "第一次看的新聊天已经看了 12 个" in t]
    assert told == ["这一小时第一次看的新聊天已经看了 12 个，还有 3 个没看过的聊天在等下一个小时（私聊先看，群后看）"]
    d.step(500)
    d.step(500)
    assert len([t for t in d.told() if "第一次看的新聊天" in t]) == 1           # (once an hour)
    d.step(3600)
    assert looked(d)[12] == HER and set(looked(d)[13:]) == set(groups[12:])     # (her chat first, the groups after it)


# ── K6: the parcels of a kill, and orders of more than five parcels ──

def test_k6_parcel_events_not_yet_looked_at_survive_a_kill_in_the_middle_of_the_looks(d):
    """The review's P6a: the state of the ERP was saved before the looks, so a kill after the first lost the other two for good."""
    n3 = "YP2612010000003"
    baseline(d, waiting(), waiting(NO2, wb="ZT0000000012"), waiting(n3, wb="ZT0000000013"))
    d.client.replies += [KeyboardInterrupt()]
    d.script.put(printed(out(), out(NO2, wb="ZT0000000012"), out(n3, wb="ZT0000000013")))
    with pytest.raises(KeyboardInterrupt):
        d.step(MINUTES)
    saved = json.loads((d.settings.agent_home / "watch.json").read_text(encoding="utf-8"))
    assert [e["order_no"] for e in saved["ships_pending"]] == [NO1, NO2, n3]    # (all three, the interrupted one too)
    d.w = d.watcher(ships=S.Ships(d.settings, run=d.script, clock=d.clock))
    d.w.start()
    d.client.replies += [rep("不用做什么") for _ in range(3)]
    d.step()
    texts = [d.first_text(i) for i in range(1, 4)]
    assert [n in t for n, t in zip((NO1, NO2, n3), texts)] == [True] * 3 and d.w.state["ships_pending"] == []
    assert not any("没有看" in t for t in d.told())
    d.step(MINUTES)
    assert len(d.client.calls) == 4                                             # (and not again)


def test_k6_an_event_whose_look_failed_is_off_the_list_the_operator_was_told(d):
    baseline(d, waiting())
    d.client.replies += [ModelError("network", "连不上模型")]
    poll(d, out())
    assert d.w.state["ships_pending"] == [] and any("出错了" in t for t in d.told())


def test_k6_an_event_that_cannot_be_read_back_from_the_file_is_dropped_with_a_word_not_tried_for_ever(d):
    d.w.state["ships_pending"].append({"kind": "sent", "order_no": NO1, "parcels": "x", "account": ACCOUNT})
    d.step()
    assert d.w.state["ships_pending"] == [] and any("读不懂" in t for t in d.told())


def test_k6_an_order_of_more_than_five_parcels_counts_all_its_packages():
    """The review's P12: the command prints five waybills, the order has seven packages."""
    e = entry("YP2612010000009", "WAITING_SEND", [("中通", f"ZT00000002{i:02d}", LEFT + i) for i in range(5)])
    e["packages"] = 7
    o = S.parse_orders(printed(e))[0]
    assert o["total"] == 7
    book = {}
    S._step(book, o, 1000.0)
    msg = S.first_message({"kind": "sent", "order_no": o["no"], "platform": "DY", "account": "x", "nickname": "n",
                           "parcels": [{"courier": "中通", "waybill": "ZT0000000201"}], "left": 5, "total": o["total"]})
    assert "7 个包裹里发出了 5 个" in msg and "其余的仓库还在安排" in msg
    e["packages"] = 3                                                          # (fewer packages than waybills: the waybills win)
    assert S.parse_orders(printed(e))[0]["total"] == 5


# ── K7: a hand reply, or an ignore, voids what was proposed for that chat ──

def test_k7_a_hand_reply_in_a_chat_marked_ignore_still_voids_what_was_proposed_for_it(d):
    """The review's P11: the look proposed a reply and (after an injection) marked the same chat ignore."""
    marks(d)[HER] = {"scope": "ignore", "scope_at": T0, "why": "无关"}
    d.propose(HER)
    d.relay.event(HER, "me", at=T0 + 100)
    d.step()
    assert d.item()["state"] == "stale" and "你刚才亲手回了这个聊天" in d.told()[0]
    d.operator_says("执行 5001")
    assert d.relay.sends_to(HER) == []


def test_k7_marking_a_chat_ignore_voids_its_proposed_sends_and_the_operator_is_told_which(d):
    d.client.replies += [rep("", ("propose_wechat_send", {"chat": HER, "text": OK_TEXT}), ("chat_scope", {"chat": HER, "scope": "ignore", "why": "无关"})),
                         rep("提议了，也标了")]
    d.look(HER)
    assert d.item()["state"] == "stale"
    voided = [t for t in d.told() if "作废了" in t]
    assert len(voided) == 1 and "这个聊天标成「不用看」了" in voided[0] and "#5001 第 1 项：发微信 · 「小美测试」私聊" in voided[0]
    d.operator_says("执行 5001")
    assert d.relay.sends_to(HER) == []


def test_k7_the_operator_marking_a_chat_ignore_voids_its_sends_too(d):
    d.propose(OTHER)
    d.client.replies += [rep("", ("chat_scope", {"chat": OTHER, "scope": "ignore", "why": "他说不用看"})), rep("好")]
    d.operator_says("路人那个聊天不用看了")
    assert d.item()["state"] == "stale" and any("这个聊天标成「不用看」了" in t for t in d.told())


# ── K8: an ignore made in the operator's own session is told in the batch ──

def test_k8_an_ignore_mark_made_in_the_operators_session_is_in_the_batched_message(d):
    """The review's P10: an innocent line, a mark by the model, and he was never told."""
    marks(d)[HER] = {"scope": "ours", "scope_at": T0}
    d.client.replies += [rep("", ("chat_scope", {"chat": HER, "scope": "ignore", "why": "闲聊"})), rep("好的")]
    d.operator_says("谢谢，那个先放着")
    told = d.told()
    assert marks(d)[HER]["scope"] == "ignore" and len(told) == 2
    assert told[1].startswith(M + IGNORED_HEAD) and "· 「小美测试」" + tail(HER) + "：闲聊" in told[1] and told[1].endswith(END_LINE)


# ── K9: a parcel look proposing into a chat the creator's dossier does not link ──

def test_k9_a_parcel_look_that_proposes_into_a_chat_not_linked_to_the_creator_says_so_on_the_card(d):
    """The review's P6b: a stranger's chat, and not a word of warning."""
    baseline(d, waiting())
    d.client.replies += [rep("", ("propose_wechat_send", {"chat": OTHER, "text": OK_TEXT})), rep("提议了")]
    poll(d, out())
    [card] = d.told()                                     # (P12 compact: the card alone)
    assert card.startswith(C + "确认卡 #5001") and "注意：这个聊天没有连在这位达人的档案上" in card and "路人测试" in card


def test_k9_a_chat_the_dossier_links_to_that_creators_account_gets_no_such_line(d):
    store = Dossiers(d.settings.agent_home / "dossiers.db")
    cid = store.create("小美")
    store.add_fact(cid, "dy_no", ACCOUNT, source="测试", who="店主", state="confirmed")
    store.link_chat(cid, HER, "小美测试", "private")
    other = store.create("小丽")
    store.link_chat(other, OTHER, "路人测试", "private")
    store.close()
    baseline(d, waiting())
    d.client.replies += [rep("", ("propose_wechat_send", {"chat": HER, "text": OK_TEXT}), ("propose_wechat_send", {"chat": OTHER, "text": "您好"})),
                         rep("提议了")]
    poll(d, out())
    card = d.told()[0]
    hers, theirs = card.split("2. ")
    assert "注意：这个聊天没有连在这位达人的档案上" not in hers and "注意：这个聊天没有连在这位达人的档案上" in theirs      # (another creator's chat: no)


def test_k9_an_unreadable_dossier_adds_the_line_and_a_partial_account_is_matched_by_its_end(d, tmp_path):
    store = Dossiers(d.settings.agent_home / "dossiers.db")
    cid = store.create("小美")
    store.add_fact(cid, "dy_no", ACCOUNT, source="测试", who="店主", state="confirmed")
    store.link_chat(cid, HER, "小美测试", "private")
    store.close()
    path = d.settings.agent_home / "dossiers.db"
    assert dossier.chat_belongs_to_account(path, HER, ACCOUNT) and dossier.chat_belongs_to_account(path, HER.upper(), ACCOUNT.upper())
    assert dossier.chat_belongs_to_account(path, HER, "…" + ACCOUNT[-4:]) and not dossier.chat_belongs_to_account(path, HER, "…abcd")
    assert not dossier.chat_belongs_to_account(path, OTHER, ACCOUNT) and not dossier.chat_belongs_to_account(path, HER, "")
    path.write_bytes(b"x" * 4096)
    baseline(d, waiting())
    d.client.replies += [rep("", ("propose_wechat_send", {"chat": HER, "text": OK_TEXT})), rep("提议了")]
    poll(d, out())
    assert any(t.startswith(C + "确认卡 #5001") and "注意：这个聊天没有连在这位达人的档案上" in t for t in d.told())


# ── K10: the daily line, and the links at once ──

def local(hour, day=15):
    """A time that is ``hour`` o'clock on the ``day``th of a month, whatever time zone this computer is in."""
    return time.mktime((2027, 1, day, hour, 0, 0, 0, 0, -1))


def test_k10_once_a_day_after_nine_he_is_told_which_ignored_chats_still_had_events(d):
    d.w.daily_hour = 9
    d.clock.t = local(8)
    for ref in (HER, OTHER):
        marks(d)[ref] = {"scope": "ignore", "scope_at": d.clock(), "why": "闲聊"}
    d.relay.chats[OTHER]["name"] = "路人测试"
    for _ in range(3):
        d.relay.event(HER, "other", at=T0)
    d.relay.event(OTHER, "system", at=T0)
    d.step()
    assert d.told() == []                                                      # (before nine: nothing)
    d.clock.t = local(10)
    d.step()
    [line] = d.told()
    assert line.splitlines()[0] == "这一天里有 2 个我标成「不用看」的聊天又有了新消息，我都没有看：" and line.endswith(END_LINE)
    assert "· 「小美测试」" + tail(HER) + "：3 次" in line and "· 「路人测试」" + tail(OTHER) + "：1 次" in line
    assert line.index("小美测试") < line.index("路人测试")                         # (the busier one first)
    assert HER in json.dumps(d.w._op.history[-1], ensure_ascii=False)         # (and the operator's session can carry out 「把 … 重新看起来」)
    d.relay.event(HER, "other", at=T0)
    d.step(60)
    assert len(d.told()) == 1                                                  # (at most once a calendar day)
    d.clock.t = local(10, day=16)
    d.step()
    assert len(d.told()) == 2 and "· 「小美测试」" + tail(HER) + "：1 次" in d.told()[1]       # (the next day: what came since)
    d.clock.t = local(11, day=17)
    d.step()
    d.clock.t = local(10, day=18)
    d.step()
    assert len(d.told()) == 2                                                  # (days without events: nothing)


def test_k10_the_daily_line_lists_eight_chats_at_most(d):
    d.w.daily_hour = 9
    d.clock.t = local(10)
    refs = more_chats(d, 10)
    for ref in refs:
        marks(d)[ref] = {"scope": "ignore", "scope_at": d.clock(), "why": "闲聊"}
        d.relay.event(ref, "other", at=T0)
    d.step()
    [line] = [t for t in d.told() if "我都没有看" in t]
    assert line.count("\n· ") + line.startswith("· ") == 8 and "还有 2 个没列出来" in line and "这一天里有 10 个" in line


def test_k10_a_link_made_by_any_dossier_update_takes_effect_at_once_not_after_60_seconds(d):
    assert d.w.scopes.of(GROUP, d.clock()) == scope.FIRST                      # (the links are cached now)
    d.client.replies += [rep("", update({"op": "link_chat", "ref": GROUP, "name": "小美合作测试群", "kind": "group"}, new="小美")), rep("连好了")]
    d.operator_says("把这个群连到小美")
    assert d.w.scopes.of(GROUP, d.clock()) == scope.OURS
    store = Dossiers(d.settings.agent_home / "dossiers.db")                   # (any code of this process that changes the dossiers says so)
    store.unlink_chat(1, GROUP)
    store.close()
    assert d.w.scopes.of(GROUP, d.clock()) == scope.FIRST
