"""P11 拆包自治: a look that asks the operator to decide something (a ``need_decision`` notice) no longer holds back its plain,
independent reply.  ``autonomy.split_l0`` says which sends of the card may go alone (routine, before every write, nothing of
what is decided or built in its words); ``watch._split_send`` sends them (at night: the schedule) and leaves the rest of the
card to the operator; a card that was only that reply is no card at all.  Every name and number is invented."""

import json

import pytest

from agent_wechat_support import GROUP, HER
from test_agent_autonomy import MATCHED, MORNING, NIGHT, AutoDoor, env, order, send
from test_agent_loop import rep
from test_agent_watch import C, OK_TEXT

from src.agent import autonomy as A
from src.agent import scheduler as S
from src.agent import settings as agent_settings

ASK = ("notify_operator", {"text": "她想要 30% 的佣金，你定一下"})                 # (no level: it needs his decision)
HOLD = "好的老师，我先核对一下，稍后回复您～"


def full(**own):
    return {"auto": {"private": False, "group": False, "ack": False}, "autonomy": {"mode": "full", **own}}


def split(settings, items, state=None, **more):
    return [it["n"] for it in A.split_l0(settings, state if state is not None else full(), items, trusted={"send.routine_ack"}, **{"decisions": 1, **more})]


def numbered(*items):
    for n, it in enumerate(items, 1):
        it["n"] = n
    return list(items)


# ── the rule (autonomy.split_l0) ──

def test_only_a_plain_routine_reply_before_every_write_may_go_ahead_of_his_decision(tmp_path):
    s = env(tmp_path)
    assert split(s, numbered(send(HOLD))) == [1]
    assert split(s, numbered(send(HOLD), order(s))) == [1]                                # (the order waits for him)
    assert split(s, numbered(order(s), send(HOLD))) == []                                 # (a reply after a write may announce it)
    assert split(s, numbered(send(HOLD), order(s), send("好的老师～"))) == [1]
    assert split(s, numbered(send(HOLD, auto_ok=False))) == []                            # (the model did not call it routine)
    assert split(s, numbered(send(HOLD)), decisions=0) == []                              # (no decision: evaluate_bundle decides alone)
    assert split(s, numbered(send(HOLD)), by="sites") == []
    assert split(s, numbered(send(HOLD, deliver_at=NIGHT))) == []                         # (a send for later is his, once)
    assert split(s, numbered(send(HOLD, files=[{"path": "outbox/x.png", "sha256": "0" * 64}]))) == []   # (not the shop's material)
    assert split(s, numbered(send("老师，包邮哦"))) == []                                   # (agent.auto_send's blocked words)


@pytest.mark.parametrize("words", ["好的老师，寄样单已建好啦", "老师单号稍后发您", "好的，链接马上发您", "已安排上了老师",
                                   "这款佣金可以给到 20%", "价格我问一下", "可以给您保价的", "换款没问题", "可以打折的", "给您 9折"])
def test_a_reply_about_what_is_decided_or_built_never_goes_ahead(tmp_path, words):
    s = env(tmp_path)
    assert split(s, numbered(send(words))) == []
    assert A.SPLIT_HELD.search(words)


def test_the_modes_and_the_switch(tmp_path):
    s = env(tmp_path)
    items = numbered(send(HOLD))
    assert split(s, items, {"auto": {"private": True}, "autonomy": {"mode": "manual"}}) == []
    semi_on = {"auto": {"private": True, "group": False, "ack": False}, "autonomy": {"mode": "semi"}}
    semi_off = {"auto": {"private": False, "group": False, "ack": False}, "autonomy": {"mode": "semi"}}
    assert split(s, items, semi_on) == [1] and split(s, items, semi_off) == []           # (semi: the chat's own switch)
    assert split(s, numbered(send(HOLD), send("好的～")), semi_on) == []                   # (semi: agent.auto_send.max_items)
    assert split(env(tmp_path, allow_l0_with_decision_notice=False), items) == []
    assert split(env(tmp_path, auto_kinds=["order"]), items) == []
    assert agent_settings.autonomy_of(object())["allow_l0_with_decision_notice"] is True
    with pytest.raises(agent_settings.SettingsError) as e:
        agent_settings.check_autonomy({"allow_l0_with_decision_notice": "yes"})
    assert "allow_l0_with_decision_notice 要是 true 或 false" in str(e.value)
    agent_settings.check_autonomy({"allow_l0_with_decision_notice": False})


# ── the door ──

@pytest.fixture
def d(tmp_path, monkeypatch):
    door = AutoDoor(tmp_path, monkeypatch)
    door.operator_says("托管模式 全自动")
    door.operator_says("回执实时")
    yield door
    door.stop()


def test_a_card_of_only_the_plain_reply_is_no_card_he_gets_the_decision_alone(d):
    told = len(d.told())
    d.client.replies += [rep("", ASK, ("propose_wechat_send", {"chat": HER, "text": HOLD, "auto_ok": True})), rep("问店主了")]
    d.now_look()
    said = d.told()[told:]
    assert d.relay.sends_to(HER) == [HOLD] and d.item()["state"] == "done"
    assert said[0] == "【已自动办】私聊「小美测试」：已回私聊" and not any(t.startswith(C) for t in said)
    assert sum("她想要 30% 的佣金" in t for t in said) == 1 and "问店主了" not in "\n".join(said)
    assert d.auto()["stats"]["done"] == 1 and d.auto()["stats"]["cards"] == 0


def test_the_reply_goes_and_the_order_waits_on_the_card_with_its_reason(d):
    told = len(d.told())
    d.client.replies += [rep("", ASK, ("propose_wechat_send", {"chat": HER, "text": HOLD, "auto_ok": True}),
                              ("propose_sample_order", {})), rep("列好了")]
    d.now_look()
    said = d.told()[told:]
    assert d.relay.sends_to(HER) == [HOLD] and d.order.ran == []
    assert [d.item(n=1)["state"], d.item(n=2)["state"]] == ["done", "proposed"]
    card = next(t for t in said if t.startswith(C))
    assert card.startswith(C + "确认卡 #5001") and card.endswith("（全自动没直接办：这一轮有要你拍板的提醒）")
    assert d.auto()["stats"]["cards"] == 1
    d.operator_says("执行 5001")
    assert len(d.order.ran) == 1 and d.relay.sends_to(HER) == [HOLD]                      # (the reply is not sent twice)


def test_a_reply_after_the_order_or_about_it_waits_with_the_card(d):
    told = len(d.told())
    d.client.replies += [rep("", ASK, ("propose_sample_order", {}),
                              ("propose_wechat_send", {"chat": HER, "text": "好的老师，马上给您寄～", "auto_ok": True})), rep("列好了")]
    d.now_look()
    assert d.relay.sends_to(HER) == [] and d.order.ran == []
    assert d.told()[told].startswith(C + "确认卡 #5001")
    told = len(d.told())
    d.client.replies += [rep("", ASK, ("propose_wechat_send", {"chat": HER, "text": "老师，佣金我问一下哈", "auto_ok": True})),
                         rep("问店主了")]
    d.now_look()
    assert d.relay.sends_to(HER) == [] and d.told()[told].startswith(C + "确认卡 #5002")


def test_at_night_the_plain_reply_is_put_on_the_morning_schedule(d):
    d.at(NIGHT)
    told = len(d.told())
    d.client.replies += [rep("", ASK, ("propose_wechat_send", {"chat": HER, "text": HOLD, "auto_ok": True})), rep("问店主了")]
    d.now_look()
    row, = d.schedule()
    assert d.relay.sends_to(HER) == [] and (row["source"], row["bundle"]) == (S.QUIET_DEFER, 5001)
    assert d.item()["state"] == "stale" and "静默时段" in d.item()["result"]
    said = d.told()[told:]
    assert said[0] == f"【已自动办】私聊「小美测试」：回复排到 {S.fmt_when(row['deliver_at'])} 后发（静默时段）"
    assert not any(t.startswith(C) for t in said) and any("她想要 30% 的佣金" in t for t in said)
    d.at(row["deliver_at"] + 1)
    d.step()
    assert d.relay.sends_to(HER) == [HOLD] and row["deliver_at"] > MORNING


def test_compact_receipts_put_it_in_the_ledger_and_an_info_notice_changes_nothing(d):
    d.operator_says("回执汇总")
    told = len(d.told())
    d.client.replies += [rep("", ASK, ("propose_wechat_send", {"chat": GROUP, "text": HOLD, "auto_ok": True})), rep("问店主了")]
    d.now_look(GROUP, wait=50)
    said = d.told()[told:]
    assert d.relay.sends_to(GROUP) == [HOLD] and not any(t.startswith(C) for t in said)
    assert any("已回群" in line for line in json.dumps(d.auto()["ledger"], ensure_ascii=False).split("\\n"))
    assert len(said) == 1 and "她想要 30% 的佣金" in said[0]                               # (only the decision: no receipt now)
