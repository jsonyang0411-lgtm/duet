"""P10: a parcel's news that code settles alone, with no model turn: nobody a look could tell (fast path 1: code tells the
operator once in seven days, with the candidate chats and the answers), or a standard 「sent」 for her one linked chat (fast
path 2: code reads the chat for the waybills, then files the notice in the shop's words through ``propose_wechat_send``
like any reply); and the operator's 「忽略 尾号」「永久忽略 昵称」「取消忽略 …」.  The door of tests/test_agent_watch_ships.py
with ``agent.ships_fast_path`` on (the default).  Every name, number and ref is invented."""

import json

import pytest

from agent_wechat_support import ADMIN, GROUP, HER
from test_agent_loop import rep
from test_agent_ships import ACCOUNT, LEFT, Script, entry, printed
from test_agent_watch import Door, T0
from test_agent_watch_ships import NO1, NO2, baseline, left_event, out, poll, waiting

from src.agent import ships as S
from src.agent import watch
from src.agent.dossier import Dossiers
from src.agent.tools.wechat_tools import NOT_HERS
from src.agent.watchstate import checked_state

G2, G3 = "f3" * 6, "a7" * 6
DAY_SEC = 86400
NOTICE = "老师，快递单号出来了：中通 ZT0000000011"


@pytest.fixture
def d(tmp_path, monkeypatch):
    door = Door(tmp_path, monkeypatch, begin=False)
    door.script = Script(printed())
    door.w = door.watcher(ships=S.Ships(door.settings, run=door.script, clock=door.clock))
    door.w.start()
    yield door
    door.stop()


def link_her(door, *refs, nick="测试达人"):
    store = Dossiers(door.settings.agent_home / "dossiers.db")
    cid = store.create(nick)
    store.add_fact(cid, "dy_no", ACCOUNT, source="测试", who="店主", state="confirmed")
    for ref in refs:
        store.link_chat(cid, ref, door.relay.chats[ref]["name"], door.relay.chats[ref]["kind"])
    store.close()


def more_groups(door):
    for ref, name, last in ((G2, "小美二群测试", T0 - 100), (G3, "小美三群测试", T0 - 900)):
        door.relay.chats[ref] = {"ref": ref, "name": name, "kind": "group", "last_at": last}
        door.relay.lines[ref] = []


def unplaced(door, nick="小美"):
    """A parcel that left for somebody no dossier knows."""
    baseline(door, waiting(nick=nick))
    poll(door, out(nick=nick))


def signed(no=NO1, nick="小美"):
    return entry(no, "SIGNED", [("中通", "ZT0000000011", LEFT)], nick=nick)


def part(sent):
    """An order of two parcels and three hats: the first parcel (one hat) left, or not yet."""
    row = entry(NO1, "WAITING_SEND", [("中通", "ZT0000000011", LEFT if sent else None)], unshipped=1)
    row["items"][0].update(count=3, sent=1 if sent else 0)
    return row


def look_at(door, event):
    """A parcel's look by hand, then a round of the door (what it said goes out)."""
    door.w._ships_look(event)
    door.step()


def items(door):
    return [door.proposals._item(row) for row in door.proposals._q("SELECT * FROM items ORDER BY id")]


# ── the shop's words for a parcel that left (``ships.format_sent_message``) ──

def sent(*parcels, left=None, total=None, hats=None):
    e = {"kind": "sent", "order_no": NO1, "platform": "DY", "account": ACCOUNT, "nickname": "测试达人",
         "parcels": [{"courier": c, "waybill": w} for c, w in parcels],
         "left": len(parcels) if left is None else left, "total": len(parcels) if total is None else total}
    if hats is not None:
        e.update(total_hats=hats[0], sent_hats=hats[1], remaining_hats=hats[2])
    return e


def test_the_notice_of_a_whole_order_names_its_couriers_and_waybills_and_nothing_else():
    assert S.format_sent_message(sent(("中通", "ZT0000000011"))) == NOTICE
    assert S.format_sent_message(sent(("中通", "ZT0000000011"), hats=(2, 2, 0))) == NOTICE
    two = S.format_sent_message(sent(("中通", "ZT0000000011"), ("韵达", "YD0000000022")))
    assert two == "老师，快递单号出来了：\n中通 ZT0000000011\n韵达 YD0000000022"
    for words in (NOTICE, two):                                                          # (no order number, no day, no hats)
        assert NO1 not in words and "YP" not in words and "顶" not in words and "到货" not in words


def test_a_part_of_the_order_says_so_and_counts_the_hats_still_to_come_only_where_that_may_be_said():
    e = sent(("中通", "ZT0000000011"), hats=(3, 1, 2))
    assert S.format_sent_message(e) == "老师，是分批发出的哈～这次发出的是：中通 ZT0000000011，还剩 2 顶在安排～"
    assert S.format_sent_message(e, private=True) == "老师，是分批发出的哈～这次发出的是：中通 ZT0000000011，其余的仓库在安排～"
    e = sent(("中通", "ZT0000000011"), left=1, total=2)                                  # (no count of hats: the parcels say it)
    assert S.format_sent_message(e) == "老师，是分批发出的哈～这次发出的是：中通 ZT0000000011，其余的仓库在安排～"


@pytest.mark.parametrize("event", [sent(("中通", "")), sent(("", "ZT0000000011")), sent(("中通", "ZT00****0011")), sent(),
                                   {**sent(("中通", "ZT0000000011")), "kind": "signed"}, {"kind": "sent", "parcels": "x"},
                                   "不是事件", None])
def test_no_notice_when_code_cannot_vouch_for_every_parcel(event):
    assert S.format_sent_message(event) == "" and S.sent_parcels(event) is None


# ── fast path 1: nobody a look could tell ──

def test_a_parcel_nobody_can_place_is_told_by_code_with_the_candidates_and_the_answers(d):
    more_groups(d)
    unplaced(d)
    assert d.client.calls == []                                                          # (no model)
    [told] = d.told()
    lines = told.splitlines()
    assert lines[0] == "【寄样没对上】寄样单 …0001（抖音，昵称「小美」）发出了：没对上唯一一位达人的档案（没有档案，或者对上好几位），我没法告诉她。"
    assert "只是像，不是结论" in lines[1] and lines[2].startswith("1. 群「") and lines[3].startswith("2. 群「")
    assert f"（ref {GROUP}）" in told and f"（ref {G2}）" in told and G3 not in told and ADMIN not in told
    assert lines[-1] == "回「连第1个」或「连第2个」：连到她的档案再接着办｜回「忽略 0001」：这一单以后不再提醒｜回「永久忽略 小美」：这个昵称都不提醒"
    assert NO1 not in told and len(lines) == 5
    [kept] = d.w.state["ship_candidates"]
    assert kept["tail"] == "0001" and [c["ref"] for c in kept["chats"]] == [GROUP, G2] and kept["event"]["order_no"] == NO1
    assert d.w.state["ships_pending"] == [] and list(d.w.state["unmatched_told"]) == [NO1]
    assert any("没问模型" in line for line in d.logs) and [r for r, _, _ in d.relay.went] == [ADMIN]


def test_without_a_candidate_the_notice_offers_only_the_ignores(d):
    d.settings.ship_candidate_groups = 0
    unplaced(d, nick="完全不相干")
    [told] = d.told()
    assert "只是像" not in told and "连第" not in told and d.w.state["ship_candidates"] == []
    assert told.splitlines()[-1] == "回「忽略 0001」：这一单以后不再提醒｜回「永久忽略 完全不相干」：这个昵称都不提醒"


def test_a_nickname_too_long_to_type_back_is_not_offered_for_the_permanent_ignore(d):
    unplaced(d, nick="一个特别特别特别长的测试昵称一个特别特别特别长的测试昵称")
    assert "永久忽略" not in d.told()[0] and "回「忽略 0001」" in d.told()[0]


def test_a_creator_whose_file_links_no_chat_is_told_so(d):
    link_her(d)                                                                          # (her file, and no chat in it)
    look_at(d, left_event())
    [told] = d.told()
    assert told.splitlines()[0].endswith("发出了：她的档案里没连着聊天，我没法告诉她。") and d.client.calls == []


def test_the_operator_picks_a_candidate_of_code_s_notice_as_of_a_look_s(d):
    more_groups(d)
    unplaced(d)
    d.client.replies += [rep("连上了：小美合作测试群，提议了一条发货通知")]
    d.operator_says("连第1个")
    assert len(d.client.calls) == 1 and d.w.state["ship_candidates"] == []
    asked = json.dumps(d.client.calls[-1]["messages"], ensure_ascii=False)
    for words in ("店主回了「连第1个」", f"它的 ref：{GROUP}", "中通 ZT0000000011", "dossier_search", "propose_wechat_send"):
        assert words in asked, words
    assert G2 not in asked and "连上了" in d.told()[-1]


def test_the_same_order_is_told_once_in_seven_days_whatever_else_happens_to_it(d):
    e = left_event(nick="小美")
    look_at(d, e)
    look_at(d, {**e, "kind": "signed"})                                             # (signed now: the same order, no word)
    assert len(d.told()) == 1 and d.client.calls == [] and any("7 天内已经说过" in line for line in d.logs)
    look_at(d, {**e, "order_no": NO2})                                              # (another order of hers is news)
    assert len(d.told()) == 2 and "寄样单 …0002" in d.told()[1]
    d.w.state["unmatched_told"][NO1] -= 7 * DAY_SEC                                      # (a week on)
    look_at(d, {**e, "kind": "signed"})
    assert len(d.told()) == 3 and "寄样单 …0001" in d.told()[2] and "签收了：" in d.told()[2]
    assert d.client.calls == []


def test_with_the_switch_off_a_parcel_nobody_can_place_is_a_look_as_before(d):
    d.settings.ships_fast_path = False
    d.client.replies += [rep("", ("notify_operator", {"text": "这单寄样不知道是哪位达人的，请告诉我是哪个聊天"})), rep("问了店主")]
    unplaced(d)
    assert len(d.client.calls) == 2 and d.first_text().startswith("【寄样有动静】") and d.w.state["unmatched_told"] == {}
    assert "没对上聊天" in d.told()[-1]                                                  # (the look's own word, then the candidates)


# ── fast path 2: a plain parcel for her one linked chat ──

def test_a_plain_parcel_for_her_one_group_is_code_s_notice_on_a_card_and_goes_on_execute(d):
    link_her(d, GROUP, HER)                                                              # (her group is chosen over her private chat)
    baseline(d, waiting())
    poll(d, out())
    assert d.client.calls == [] and d.w.state["ships_pending"] == []
    [card] = d.told()
    assert NOTICE in card and "确认卡 #5001" in card and NOT_HERS not in card and NO1 not in card
    [item] = items(d)
    assert item["kind"] == "send" and item["state"] == "proposed" and item["payload"]["ref"] == GROUP
    assert any("没问模型" in line for line in d.logs)
    d.operator_says("执行 5001")
    assert d.relay.sends_to(GROUP) == [NOTICE] and d.relay.sends_to(HER) == []


def test_a_waybill_already_in_her_chat_means_there_is_nothing_to_do(d):
    link_her(d, GROUP)
    baseline(d, waiting())
    d.relay.say(GROUP, "老师，中通 ZT0000000011，注意查收～", who="me", at=int(d.clock()))
    poll(d, out())
    assert d.client.calls == [] and d.told() == [] and items(d) == [] and d.w.state["ships_pending"] == []
    assert any("运单号聊天里已经有了" in line for line in d.logs)


def test_a_part_of_the_order_counts_the_hats_to_come_in_her_group(d):
    link_her(d, GROUP)
    baseline(d, part(sent=False))
    poll(d, part(sent=True))
    assert d.client.calls == [] and "老师，是分批发出的哈～这次发出的是：中通 ZT0000000011，还剩 2 顶在安排～" in d.told()[0]


def test_in_her_private_chat_no_number_of_hats_is_said(d):
    link_her(d, HER)                                                                     # (no group: her private chat)
    baseline(d, part(sent=False))
    poll(d, part(sent=True))
    [card] = d.told()
    assert "老师，是分批发出的哈～这次发出的是：中通 ZT0000000011，其余的仓库在安排～" in card and "还剩" not in card
    assert items(d)[0]["payload"]["ref"] == HER


@pytest.mark.parametrize("case", ["two-groups", "chat-unreadable", "no-courier", "switch-off"])
def test_anything_that_is_not_plain_is_the_look_s_as_before(d, case):
    more_groups(d)
    link_her(d, GROUP, *([G2] if case == "two-groups" else []))
    courier = "" if case == "no-courier" else "中通"
    baseline(d, entry(NO1, "WAITING_SEND", [(courier, "ZT0000000011", None)]))
    if case == "chat-unreadable":
        del d.relay.chats[GROUP]                                                         # (the bot no longer lists it: 404)
    if case == "switch-off":
        d.settings.ships_fast_path = False
    d.client.replies += [rep("不用做什么")]
    poll(d, entry(NO1, "SENT", [(courier, "ZT0000000011", LEFT)]))
    assert len(d.client.calls) == 1 and d.first_text().startswith("【寄样有动静】") and items(d) == []
    assert (case == "chat-unreadable") is any("发货通知前读聊天没读成" in line for line in d.logs)


def test_a_signed_parcel_or_a_changed_waybill_is_still_the_look_s(d):
    link_her(d, GROUP)
    baseline(d, out())
    d.client.replies += [rep("不用做什么")]
    poll(d, signed(nick="测试达人"))
    assert len(d.client.calls) == 1 and "已经签收了" in d.first_text()


# ── 「忽略 尾号」「永久忽略 昵称」「取消忽略 …」 ──

@pytest.mark.parametrize("line, parsed", [
    ("忽略 0001", ("order", "0001")), ("忽略单 0001", ("order", "0001")), ("忽略寄样单尾号 0001", ("order", "0001")),
    ("忽略 …0001", ("order", "0001")), ("忽略 YP2612010000001。", ("order", "YP2612010000001")), ("忽略　０００１", ("order", "0001")),
    ("永久忽略 小美", ("nickname", "小美")), ("忽略昵称「小美」", ("nickname", "小美")), ("永久忽略 Test Girl", ("nickname", "TestGirl")),
    ("取消忽略 0001", ("unignore", "0001")), ("取消忽略昵称 小美", ("unignore", "小美")),
    ("忽略", None), ("忽略 他", None), ("忽略这个群", None), ("永久忽略这个群", None), ("永久忽略 群里的人", None), ("永久忽略 她", None),
    ("忽略 0001 和 0002", None), ("帮我忽略 0001", None), ("忽略 0001\n再看看", None), ("忽略 12", None), (None, None),
])
def test_the_ignore_lines_are_read_by_code_and_nothing_else_is(line, parsed):
    assert watch._parse_ignore_cmd(line) == parsed


def test_ignoring_an_order_by_its_end_keeps_its_whole_number_and_its_news_is_dropped(d):
    unplaced(d)
    d.operator_says("忽略 0001")
    assert d.told()[-1] == "已忽略寄样单 …0001，之后不再提醒。" and d.client.calls == []                 # (code's own answer)
    assert list(d.w.state["ignored_orders"]) == [NO1] and d.w.state["ship_candidates"] == []
    told = len(d.told())
    poll(d, signed())
    assert len(d.told()) == told and d.client.calls == [] and d.w.state["ships_pending"] == []
    assert any("忽略名单里" in line for line in d.logs)


def test_a_nickname_ignored_for_good_silences_her_next_orders_and_the_list_takes_it_back(d):
    d.operator_says("永久忽略 小 美")
    assert d.told()[-1] == "已永久忽略昵称「小美」的寄样单提醒。" and d.w.state["ignored_nicknames"] == ["小美"]
    d.operator_says("忽略昵称 小美")                                                     # (once on the list is enough)
    assert d.w.state["ignored_nicknames"] == ["小美"]
    unplaced(d)
    assert len(d.told()) == 2 and d.client.calls == [] and d.w.state["unmatched_told"] == {}
    d.operator_says("取消忽略 小美")
    assert d.told()[-1] == "已取消忽略「小美」：之后有动静照常提醒。" and d.w.state["ignored_nicknames"] == []
    d.operator_says("取消忽略 小美")
    assert d.told()[-1] == "忽略名单里没有「小美」。"
    look_at(d, left_event(NO2, nick="小美"))
    assert d.told()[-1].startswith("【寄样没对上】寄样单 …0002")


def test_the_ignore_list_holds_with_the_switch_off_too(d):
    d.settings.ships_fast_path = False
    d.operator_says("忽略 0001")
    assert d.w.state["ignored_orders"] == {"0001": d.clock()}                            # (no parcel told ends so: kept as typed)
    unplaced(d)
    assert d.client.calls == [] and d.told() == ["已忽略寄样单 …0001，之后不再提醒。"]
    d.operator_says("取消忽略 0001")
    assert d.w.state["ignored_orders"] == {}


def test_an_order_ignored_two_months_ago_is_news_again(d):
    d.operator_says("忽略 0001")
    d.w.state["ignored_orders"]["0001"] -= 61 * DAY_SEC
    look_at(d, left_event(nick="小美"))
    assert d.w.state["ignored_orders"] == {} and d.told()[-1].startswith("【寄样没对上】寄样单 …0001")


def test_the_lists_stay_over_a_restart_and_a_part_that_cannot_be_read_back_is_dropped_alone(d):
    d.operator_says("忽略 0001")
    d.operator_says("永久忽略 小美")
    look_at(d, left_event(NO2, nick="阿花测试"))
    d.w = d.watcher(ships=S.Ships(d.settings, run=d.script, clock=d.clock))
    d.w.start()
    assert list(d.w.state["ignored_orders"]) == ["0001"] and d.w.state["ignored_nicknames"] == ["小美"]
    assert list(d.w.state["unmatched_told"]) == [NO2]
    saved = json.loads((d.settings.agent_home / "watch.json").read_text(encoding="utf-8"))
    saved.update(ignored_orders={"0001": 5.0, "坏的单号": 6.0, "x": 7.0, "0002": "昨天", "0003": True},
                 ignored_nicknames=["小美", 3, "", "小美", "长" * 31, "阿花"], unmatched_told=["不是对象"])
    state = checked_state(saved)
    assert state["ignored_orders"] == {"0001": 5.0} and state["ignored_nicknames"] == ["小美", "阿花"]
    assert state["unmatched_told"] == {}


def test_the_ignore_lines_are_approval_like_lines_an_old_feed_cannot_replay():
    assert watch._is_approval_line({"text": "忽略 0001"}) and watch._is_approval_line({"text": "永久忽略 小美"})
    assert not watch._is_approval_line({"text": "忽略这个群"})
