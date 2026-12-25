"""P8: what keeps the agent going when the outside is slow, half-answered or away.

* P8.1  百应's 专属佣金 the platform took but the first read-back did not show: read again after 3 s and 6 s
  (``platforms.dy_commission_recheck_sec``), VERIFIED the moment it is listed; and one 「执行」 goes on past such an item to the
  items that do not build on it (``agent.continue_on_unverified_independent``), while what builds on it waits.
* P8.2  ``handcard_make``'s ``price_mode``: which of the renderer's OWN two prices the live column shows; never a number.
* P8.3  a signed parcel is not followed by 「收到了吗」 when her group already shows she is past it; a parcel nobody can place
  comes with the two chats whose names look like hers; a platform that lost its login is told once in two hours and the
  chats that waited for it are looked at again when it is back.
* P8.4  a voice message the bot already transcribed is read as words (never as a command); a group without a name is
  looked up by its id before a send is refused.

Every name, id, order number and waybill here is invented.
"""

import copy
import json
import sys
import threading
import time
from datetime import date
from pathlib import Path
from types import SimpleNamespace

import pytest

from src.agent import health as H
from src.agent import proposals as P
from src.agent import selfcheck
from src.agent import sendkind
from src.agent import settings as agent_settings
from src.agent import ships as S
from src.agent import watch
from src.agent.base import READ, Tool, ToolResult
from src.agent.dossier import Dossiers, chats_of_account
from src.agent.kinds import DocKind, Kind, OrderKind, PlatformKind
from src.agent.sendkind import SendKind
from src.prm import handcards as hc
from src.wechat import wcdb_backend
from src.wechat.wcdb_backend import GROUP_NO_NAME, SendRefused

from agent_wechat_support import ADMIN, GROUP, HER, OTHER
from agent_writes_support import Env, designated
from platform_fakes import (DY_ITEM, DY_ITEM2, DY_ITEM3, DY_UID, FakeNode, dy_designated_done, dy_designated_preview,
                            rule)
from test_agent_handcards import DAY, item as card_item, world  # noqa: F401  (``world``: the fixture)
from test_agent_loop import rep
from test_agent_ships import ACCOUNT, LEFT, Script, entry, printed
from test_agent_watch import Door, OK_TEXT, T0
from test_agent_watch_ships import MINUTES, NO1, baseline, out, poll, waiting
from test_agent_wechat_send import World
from test_boss_groups_backend import BOSS, BOSS_NAME, GroupDb, sending
from test_boss_groups_backend import GROUP as WX_GROUP, GROUP_NAME as WX_GROUP_NAME, HER as WX_HER
from test_chat_peek import backend_of
from test_new_friends import ME_SENDER, Clock as WxClock
from test_prm_handcards import ITEM, PROMO, config as hc_config, hc_index, product, ws  # noqa: F401  (``ws``: the fixture)

STRATEGY = "7600000000000000001"                 # the strategy id of platform_fakes.dy_designated_done (invented)
CREATE = "promotion-strategy-create-designated"
STATE = "promotion-strategy-state"
PREVIEW = rule([CREATE], dy_designated_preview(), execute=False)
DONE = rule([CREATE], dy_designated_done(), execute=True)
UNVERIFIED = rule([CREATE], dy_designated_done("ACCEPTED_UNVERIFIED"), execute=True)
DAY_SEC = 86400


# ═══ P8.1  the delayed read-back of 百应's 专属佣金 ═══════════════════════════════════════════════════════════════════

def strategy(status=1, name="生效中", kol=2, sid=STRATEGY):
    """One row of ``buyin promotion-strategy-state`` (what the product's strategy drawer lists)."""
    return {"strategyId": sid, "status": status, "statusName": name, "validKolRange": kol, "kindName": "指定达人" if kol == 2 else "全部达人"}


def listed(*rows, **kw):
    return rule([STATE], {"rows": list(rows)}, execute=False, **kw)


@pytest.fixture
def node(tmp_path, monkeypatch):
    return FakeNode(tmp_path / "mac", monkeypatch, python_cli=True)


@pytest.fixture
def env(tmp_path, monkeypatch, node):
    e = Env(tmp_path, monkeypatch, node.settings()["platforms"])
    e.waits = []
    monkeypatch.setattr(e.platforms, "_dy_sleep", e.waits.append)       # (nobody really waits in a test)
    return e


def executes(node):
    return [c["argv"] for c in node.calls() if "--execute" in c["argv"]]


def reads(node):
    return [c["argv"] for c in node.calls() if STATE in c["argv"]]


def approve_one(env, node, *rules):
    node.rules([PREVIEW, *rules])
    assert not env.call("propose_platform_action", designated()).error
    return env.proposals.operator_line("s1", "执行 1")


def record_of(env, n=1):
    return json.loads(env.rows(f"SELECT record FROM items WHERE bundle = 1 AND n = {n}")[0]["record"])


def test_a_commission_not_seen_at_first_is_read_again_after_3_then_6_seconds_and_counts_once_it_is_listed(env, node):
    out_ = approve_one(env, node, UNVERIFIED, listed(max=1), listed(strategy()))
    assert env.waits == [3.0, 6.0] and len(reads(node)) == 2 and len(executes(node)) == 1       # (two reads, ONE write)
    assert out_.states == ("done",) and env.state() == "done" and "已做好" in out_.text
    assert record_of(env)["outcome"] == "VERIFIED_SUCCESS"
    assert all("--execute" not in argv and f"--product={DY_ITEM}" in argv for argv in reads(node))   # (the re-read is a read)


def test_a_commission_listed_at_the_first_look_back_is_not_read_a_second_time(env, node):
    out_ = approve_one(env, node, UNVERIFIED, listed(strategy(status=4, name="待生效")))             # (待生效 is live too)
    assert env.waits == [3.0] and len(reads(node)) == 1 and out_.states == ("done",)


def test_a_commission_never_listed_stays_unverified_and_the_operator_is_sent_to_look(env, node):
    out_ = approve_one(env, node, UNVERIFIED, listed())
    assert env.waits == [3.0, 6.0] and len(reads(node)) == 2 and len(executes(node)) == 1
    assert out_.states == ("unknown",) and env.state() == "unknown" and "已处理 1 的 1" in out_.text
    assert record_of(env)["outcome"] == "ACCEPTED_UNVERIFIED"
    assert DY_UID not in out_.text + out_.note


@pytest.mark.parametrize("row", [strategy(status=2, name="已结束"), strategy(status=3, name="已失效"), strategy(kol=1)])
def test_a_strategy_that_is_listed_but_ended_or_of_another_kind_is_no_success_and_ends_the_looking(env, node, row):
    out_ = approve_one(env, node, UNVERIFIED, listed(row))
    assert out_.states == ("unknown",) and env.waits == [3.0] and len(reads(node)) == 1


def test_another_strategy_of_the_same_product_does_not_verify_this_one(env, node):
    out_ = approve_one(env, node, UNVERIFIED, listed(strategy(sid="7600000000000000999")))
    assert out_.states == ("unknown",) and len(reads(node)) == 2


def test_a_read_back_that_fails_is_not_tried_again_and_nothing_is_written_twice(env, node):
    out_ = approve_one(env, node, UNVERIFIED, rule([STATE], "", execute=False, exit=77, stderr="NOT_LOGGED_IN\n"))
    assert out_.states == ("unknown",) and env.waits == [3.0] and len(reads(node)) == 1 and len(executes(node)) == 1


def test_without_a_strategy_id_in_the_answer_there_is_nothing_to_look_for(env, node):
    answer = dy_designated_done("ACCEPTED_UNVERIFIED")
    del answer["createdStrategies"]
    out_ = approve_one(env, node, rule([CREATE], answer, execute=True), listed(strategy()))
    assert out_.states == ("unknown",) and env.waits == [] and reads(node) == []


def test_a_verified_write_is_never_read_back_again(env, node):
    out_ = approve_one(env, node, DONE, listed(strategy()))
    assert out_.states == ("done",) and env.waits == [] and reads(node) == []


@pytest.mark.parametrize("value, waits", [([1, 2, 4], [1.0, 2.0, 4.0]), (5, [5.0, 10.0]), (0, []), ([], [])])
def test_the_waits_come_from_config_json(tmp_path, monkeypatch, node, value, waits):
    e = Env(tmp_path, monkeypatch, {**node.settings()["platforms"], "dy_commission_recheck_sec": value})
    slept = []
    monkeypatch.setattr(e.platforms, "_dy_sleep", slept.append)
    out_ = approve_one(e, node, UNVERIFIED, listed())
    assert slept == waits and len(reads(node)) == len(waits) and out_.states == ("unknown",)


def test_what_the_setting_may_be(env):
    waits, platforms = env.platforms.dy_recheck_waits, env.platforms
    assert platforms.DY_COMMISSION_RECHECK_SEC == (3.0, 6.0)
    assert waits([3, 6]) == (3.0, 6.0) and waits(4) == (4.0, 8.0) and waits(2.5) == (2.5, 5.0)
    assert waits(0) == () and waits([]) == () and waits(False) == ()
    for junk in ("3", None, True, [3, "x"], [-1], -2, [999], float("nan"), {"a": 1}):
        assert waits(junk) == (3.0, 6.0), junk
    assert waits(50) == (50.0, 60.0)                                           # (no single wait above a minute)
    assert len(waits([1] * 20)) == platforms.DY_RECHECK_MAX_READS            # (and never more than a handful of reads)
    assert platforms.config({})["dy_commission_recheck_sec"] == [3.0, 6.0]
    assert platforms.config({"platforms": {"dy_commission_recheck_sec": [1, 1]}})["dy_commission_recheck_sec"] == [1.0, 1.0]


# ═══ P8.1  one 「执行」 past an unverified item ═════════════════════════════════════════════════════════════════════════

def test_three_products_of_one_card_the_first_unverified_the_other_two_are_still_done(env, node):
    """The scenario of the planning paper: the commissions of products A, B, C on one card; A is taken by the platform but
    never read back.  B and C do not build on A: they are carried out in the same approval, and A is listed at the end."""
    node.rules([PREVIEW, rule([CREATE, f"--id={DY_ITEM}"], dy_designated_done("ACCEPTED_UNVERIFIED"), execute=True), DONE, listed()])
    ctx = env.ctx()
    for it in (DY_ITEM, DY_ITEM2, DY_ITEM3):
        assert not env.call("propose_platform_action", designated(it), ctx).error
    got = env.proposals.operator_line("s1", "执行 1")
    assert got.states == ("unknown", "done", "done") and [env.state(n) for n in (1, 2, 3)] == ["unknown", "done", "done"]
    assert sorted(a[3] for a in executes(node)) == sorted(f"--id={i}" for i in (DY_ITEM, DY_ITEM2, DY_ITEM3))
    assert "待核对（平台收下了、读回没核验上，其余互不相干的项照常做了）：" in got.text
    assert "回「已处理 1 的 1」" in got.text and "后面的第" not in got.text
    assert "待核对的是第 1 项" in got.note and DY_UID not in got.text + got.note


class FakePlatform(Kind):
    """A platform kind without a platform: what an item ends as is scripted per title; which items touch each other is the
    real ``PlatformKind``'s own rule."""
    name = "platform"
    _scope = staticmethod(PlatformKind._scope)
    independent_of = PlatformKind.independent_of
    STATES = {"VERIFIED_SUCCESS": "done", "ACCEPTED_UNVERIFIED": "unknown", "INDETERMINATE": "unknown", "FAILED": "failed"}

    def __init__(self, settings, ran):
        super().__init__(settings)
        self.ran, self.ends = ran, {}

    def title(self, payload):
        return payload["t"]

    def preview(self, payload, held=None):
        return P.Preview(True, ["要做：" + payload["t"]], {"steps": [1]})

    def execute(self, item, key, say, held):
        self.ran.append(item["payload"]["t"])
        outcome = self.ends.get(item["payload"]["t"], "VERIFIED_SUCCESS")
        state = self.STATES[outcome]
        return P.Outcome(state, ["好了" if state == "done" else "没核验上"], "好了" if state == "done" else "结果不确定", {"outcome": outcome}, outcome)

    def make_key(self, item):
        return f"k{item['id']}"


class FakeFollowUp(FakePlatform):
    """Any kind that is not a platform action (a message to her group, a sheet, an order): the base ``Kind``'s rule."""
    name = "note"
    independent_of = Kind.independent_of


@pytest.fixture
def card(tmp_path, monkeypatch):
    e = Env(tmp_path, monkeypatch)
    e.ran = []
    e.platform, e.note = FakePlatform(e.settings, e.ran), FakeFollowUp(e.settings, e.ran)
    e.proposals = P.Proposals(e.settings, clock=e.clock, kinds={"platform": e.platform, "note": e.note})
    e.ctx1 = e.ctx()
    return e


def act(t, item_id=DY_ITEM, creator=DY_UID, action="dy.designated_commission"):
    return {"t": t, "action": {"action": action, "item_id": item_id, "creator_platform_id": creator}}


def put(e, kind, payload):
    return e.proposals.propose(e.ctx1, kind, payload["t"], ["要做：" + payload["t"]], payload, run={"steps": [1]})


def test_what_builds_on_the_unverified_item_waits_and_what_does_not_is_done(card):
    """A's commission is unverified.  The channel product of the SAME product for the same creator, and the message to her
    group that announces it all, wait; B's commission is carried out."""
    card.platform.ends["A 佣金"] = "ACCEPTED_UNVERIFIED"
    put(card, "platform", act("A 佣金"))
    put(card, "platform", act("A 渠道品", action="dy.channel_goods"))
    put(card, "platform", act("B 佣金", DY_ITEM2))
    put(card, "note", {"t": "在群里告诉她链接都好了"})
    got = card.proposals.operator_line("s1", "执行 1")
    assert card.ran == ["A 佣金", "B 佣金"] and got.states == ("unknown", "done")
    assert [card.state(n) for n in (1, 2, 3, 4)] == ["unknown", "proposed", "done", "proposed"]
    assert "没有动、在等核对的：第 2 项等第 1 项；第 4 项等第 1 项" in got.text
    assert "回「已处理 1 的 1」，再回「执行 1 的 2、4」接着做" in got.text
    assert "第 2、4 项没有执行" in got.note and "待核对的是第 1 项" in got.note


def test_what_waited_cannot_be_pushed_through_by_naming_it_and_goes_once_the_operator_has_checked(card):
    card.platform.ends["A 佣金"] = "ACCEPTED_UNVERIFIED"
    put(card, "platform", act("A 佣金"))
    put(card, "note", {"t": "在群里告诉她"})
    card.proposals.operator_line("s1", "执行 1")
    again = card.proposals.operator_line("s1", "执行 1 的 2")                    # (the unverified item is still not settled)
    assert card.ran == ["A 佣金"] and card.state(2) == "proposed" and "第 2 项等第 1 项" in again.text and again.states == ()
    card.proposals.operator_line("s1", "已处理 1 的 1")                          # (he looked at the platform himself)
    assert card.rows("SELECT released FROM items WHERE bundle = 1 AND n = 1")[0]["released"] == 1
    done = card.proposals.operator_line("s1", "执行 1 的 2")
    assert card.ran == ["A 佣金", "在群里告诉她"] and card.state(2) == "done" and done.states == ("done",)


def test_two_unverified_items_each_keep_back_only_their_own_follow_ups(card):
    card.platform.ends.update({"A 佣金": "ACCEPTED_UNVERIFIED", "B 佣金": "ACCEPTED_UNVERIFIED"})
    put(card, "platform", act("A 佣金"))
    put(card, "platform", act("B 佣金", DY_ITEM2))
    put(card, "platform", act("B 渠道品", DY_ITEM2, action="dy.channel_goods"))
    put(card, "platform", act("C 佣金", DY_ITEM3))
    got = card.proposals.operator_line("s1", "执行 1")
    assert card.ran == ["A 佣金", "B 佣金", "C 佣金"] and got.states == ("unknown", "unknown", "done")
    assert "第 3 项等第 2 项" in got.text and "回「已处理 1 的 2」，再回「执行 1 的 3」接着做" in got.text
    assert "回「已处理 1 的 1」。" in got.text                                    # (nothing waits for A: just the check)


@pytest.mark.parametrize("end", ["FAILED", "INDETERMINATE"])
def test_anything_else_that_is_not_done_stops_the_card_as_it_always_did(card, end):
    card.platform.ends["A 佣金"] = end
    put(card, "platform", act("A 佣金"))
    put(card, "platform", act("B 佣金", DY_ITEM2))
    put(card, "platform", act("C 佣金", DY_ITEM3))
    got = card.proposals.operator_line("s1", "执行 1")
    assert card.ran == ["A 佣金"] and "后面的第 2、3 项没有动" in got.text and "待核对（" not in got.text
    assert [card.state(n) for n in (2, 3)] == ["proposed", "proposed"]


def test_with_the_switch_off_an_unverified_item_stops_the_card(card):
    card.settings.continue_on_unverified_independent = False
    card.platform.ends["A 佣金"] = "ACCEPTED_UNVERIFIED"
    put(card, "platform", act("A 佣金"))
    put(card, "platform", act("B 佣金", DY_ITEM2))
    got = card.proposals.operator_line("s1", "执行 1")
    assert card.ran == ["A 佣金"] and "后面的第 2 项没有动" in got.text and card.state(2) == "proposed"


def test_a_card_of_one_unverified_item_reads_as_before(card):
    card.platform.ends["A 佣金"] = "ACCEPTED_UNVERIFIED"
    put(card, "platform", act("A 佣金"))
    got = card.proposals.operator_line("s1", "执行 1")
    assert got.states == ("unknown",) and "待核对（" not in got.text and "在等核对" not in got.text


def test_which_platform_actions_do_not_touch_each_other(card):
    kind = PlatformKind(card.settings)
    row = {"kind": "platform", "payload": act("A")}
    assert kind.independent_of(act("B", DY_ITEM2), row) is True                               # another product
    assert kind.independent_of(act("A2", creator="5100000000000009"), row) is True            # another creator
    assert kind.independent_of(act("X", action="xhs.direct_plan"), row) is True               # another platform
    assert kind.independent_of(act("A 渠道品", action="dy.channel_goods"), row) is False       # the same product, the same creator
    assert kind.independent_of({"t": "x", "action": {"action": "xhs.direct_plan", "creator_platform_id": DY_UID}}, row) is False
    assert kind.independent_of(act("B", DY_ITEM2), {"kind": "send", "payload": {}}) is False  # (after something that is no platform action)
    assert kind.independent_of(act("B", DY_ITEM2), None) is False
    for other in (SendKind, OrderKind, DocKind):                                             # (a send, an order, a sheet: always wait)
        assert other.independent_of is Kind.independent_of


def test_the_store_still_has_its_five_public_methods_and_the_switch_is_a_checked_setting(tmp_path, monkeypatch):
    assert sorted(n for n in vars(P.Proposals) if not n.startswith("_")) == ["card", "operator_line", "propose", "stale_sends", "waiting"]
    e = Env(tmp_path, monkeypatch)
    assert e.settings.continue_on_unverified_independent is True
    assert agent_settings.DEFAULTS["continue_on_unverified_independent"] is True
    config = json.loads((e.home / "config.json").read_text(encoding="utf-8"))
    config["agent"]["continue_on_unverified_independent"] = False
    (e.home / "config.json").write_text(json.dumps(config), encoding="utf-8")
    assert agent_settings.load().continue_on_unverified_independent is False
    config["agent"]["continue_on_unverified_independent"] = "yes"
    (e.home / "config.json").write_text(json.dumps(config), encoding="utf-8")
    with pytest.raises(Exception):
        agent_settings.load()


# ═══ P8.2  the hand cards' price mode ══════════════════════════════════════════════════════════════════════════════════

TODAY = date(2026, 11, 9)
RUNNING = {"text": "大促再减15%实付约{N}", "factor": 0.85, "until": "2099-12-31"}


def sheet_of(ws, price_mode=None, cfg=None, today=TODAY):
    more = {} if price_mode is None else {"price_mode": price_mode}
    return hc.build_sheet({"products": [product()]}, catalog=hc.load_catalog(ws), skus=hc_index(), config=cfg or hc_config(),
                          name="小美", today=today, workspace=ws, **more)


def test_a_price_mode_is_one_of_two_words_and_falls_back_in_plain_words_without_a_running_promo():
    promo = hc_config()["promo"]
    assert hc.PRICE_MODES == ("live_discount", "final_promo")
    assert hc.resolve_price_mode(None, promo, TODAY) == ("live_discount", "") == hc.resolve_price_mode("", None, TODAY)
    assert hc.resolve_price_mode("final_promo", promo, TODAY) == ("final_promo", "")
    for gone in ((None, TODAY), (promo, date(2026, 11, 12))):                  # (no promo set; the promo is over)
        mode, why = hc.resolve_price_mode("final_promo", *gone)
        assert mode == "live_discount" and "最终优惠到手价" in why and "没有可用的活动" in why
    for bad in ("half", "FINAL_PROMO", 199, 0.7, ["final_promo"]):
        with pytest.raises((ValueError, TypeError)):
            hc.resolve_price_mode(bad, promo, TODAY)
    assert hc.combined_discount(0.9, 0.85) == 0.765


def test_the_default_mode_is_the_cards_as_they_always_were(ws):
    sheet, _, report = sheet_of(ws)
    again, _, _ = sheet_of(ws, "live_discount")
    assert sheet == again and report["price"]["mode"] == "live_discount" and report["price"]["fallback"] == ""
    p = sheet["products"][0]
    assert p["daily"] == 315 and p["promo"] == "双11再减15%实付约240" and "live" not in p and sheet["globals"]["discount"] == 0.9


def test_final_promo_puts_the_programs_own_final_price_in_the_live_column_and_drops_the_second_line(ws):
    sheet, _, report = sheet_of(ws, "final_promo")
    p = sheet["products"][0]
    assert p["daily"] == 315 and p["live"] == 240 == hc.promo_price(315, 0.9, 0.85)          # 315 × 0.9 × 0.85 = 240.975, floored once
    assert "promo" not in p and sheet["globals"]["discount"] == 0.765
    assert report["price"] == {"asked": "final_promo", "mode": "final_promo", "fallback": "", "discount": 0.9, "factor": 0.85}
    note = hc.note_text(sheet, report, hc_config(), TODAY)
    assert "最终优惠到手价" in note and "240" in note


def test_final_promo_without_a_running_promo_is_the_default_cards_and_says_so(ws):
    over = date(2026, 11, 12)
    mode, why = hc.resolve_price_mode("final_promo", hc_config()["promo"], over)
    sheet, _, report = sheet_of(ws, mode, today=over)
    plain_sheet, _, _ = sheet_of(ws, today=over)
    assert sheet == plain_sheet and "live" not in sheet["products"][0] and report["price"]["mode"] == "live_discount"
    assert why.startswith("要的是「最终优惠到手价」口径")


def with_promo(world, promo=RUNNING):
    (world.settings.home / "handcards.json").write_text(json.dumps({**world.config, "promo": promo}, ensure_ascii=False), encoding="utf-8")


def clean_record(world):
    return json.loads((selfcheck._home(world.settings) / f"手卡-{DAY}-1.json").read_text(encoding="utf-8"))["clean"]


def test_the_tool_offers_the_two_words_and_still_no_number(world):
    tool = world.registry.get("handcard_make")
    mode = tool.schema["properties"]["price_mode"]
    assert mode["type"] == "string" and mode["enum"] == ["live_discount", "final_promo"]
    assert set(tool.schema["properties"]) == {"creator", "items", "call", "price_mode", "shop", "token", "xhs_no"}
    assert tool.schema["properties"]["xhs_no"]["type"] == "string"
    assert tool.schema["additionalProperties"] is False and "price" not in "".join(tool.schema["properties"]["shop"]["enum"])
    assert tool.schema["required"] == ["creator", "items"]                    # (optional: the default is the old cards)


def test_the_tool_makes_final_promo_cards_from_the_renderers_arithmetic(world):
    with_promo(world)
    got = world.call(creator="抖音-小美", call="小美", items=[card_item()], price_mode="final_promo")
    assert not got.error, got.text
    [call] = world.calls()
    p = call["sheet"]["products"][0]
    assert p["daily"] == 315 and p["live"] == 240 and "promo" not in p and call["sheet"]["globals"]["discount"] == 0.765
    assert "价格口径：final_promo" in got.text and "先把这一点告诉店主" not in got.text and clean_record(world) is True


def test_the_tools_default_cards_do_not_change_and_say_nothing_about_a_mode(world):
    with_promo(world)
    got = world.call(creator="抖音-小美", call="小美", items=[card_item()])
    [call] = world.calls()
    p = call["sheet"]["products"][0]
    assert not got.error and "live" not in p and p["promo"] == "大促再减15%实付约240" and call["sheet"]["globals"]["discount"] == 0.9
    assert "价格口径" not in got.text and clean_record(world) is True


def test_final_promo_with_no_promo_running_falls_back_says_so_and_the_cards_are_not_vouched_for(world):
    got = world.call(creator="抖音-小美", call="小美", items=[card_item()], price_mode="final_promo")     # (handcards.json has no promo)
    assert not got.error, got.text
    [call] = world.calls()
    assert "live" not in call["sheet"]["products"][0] and call["sheet"]["globals"]["discount"] == 0.9
    assert "价格口径：live_discount" in got.text and "没有可用的活动" in got.text and "先把这一点告诉店主" in got.text
    assert clean_record(world) is False                                        # (the automation never sends them by itself)


@pytest.mark.parametrize("more", [{"price_mode": 199}, {"price_mode": "199"}, {"price_mode": 0.7}, {"price_mode": "half"},
                                  {"price_mode": {"live": 199}}, {"price_mode": ["final_promo"]}, {"price_mode": True},
                                  {"live_price": 199}, {"price": 199}, {"discount": 0.5}, {"factor": 0.5}])
def test_no_number_can_be_written_through_the_mode_or_beside_it(world, more):
    with_promo(world)
    got = world.call(creator="小美", items=[card_item()], **more)
    assert got.error and world.calls() == [] and not (world.outbox / f"手卡-{DAY}-1").exists()
    assert "价格的数字" in got.text


# ═══ P8.3  a signed parcel, a parcel nobody can place ══════════════════════════════════════════════════════════════════

NOW = 1_800_000_000.0


def said(text, who="小美测试", ago=3600.0, kind="text"):
    return {"id": "m1", "at": NOW - ago, "who": who, "kind": kind, "text": text}


@pytest.mark.parametrize("line, why", [
    (said("手卡发你啦～", "me"), "发过手卡"),
    (said("[文件] 小美专属手卡.zip", "me", kind="file"), "发过手卡"),
    (said("专属链接建好了，口令发你", "me"), "发过专属链接 / 口令"),
    (said("这是你的链接 https://example.com/x", "me"), "发过专属链接 / 口令"),
    (said("帽子收到了，好看"), "她说收到了"),
    (said("已签收"), "她说收到了"),
    (said("今晚八点开播"), "她说已经开播 / 上车了"),
])
def test_what_makes_the_hello_after_a_signed_parcel_needless(line, why):
    assert why in S.signed_skip([line], NOW, 7)


@pytest.mark.parametrize("line", [
    said("好的"), said("收到"), said("还没收到呢"), said("样品什么时候到"), said("收到了吗？"), said("没开播"),
    said("手卡什么时候给我"),                                                  # (hers: asking for cards is not having them)
    said("帽子收到了", ago=8 * DAY_SEC), said("手卡发你啦", "me", ago=7 * DAY_SEC + 60),   # (older than the 7 days)
    said("帽子收到了", who=""), said("手卡发你啦", "me", kind="system"),          # (WeChat's own lines)
    {"at": "x", "who": "me", "kind": "text", "text": "手卡"}, "手卡", None,
])
def test_what_does_not(line):
    assert S.signed_skip([line], NOW, 7) == ""


def test_the_days_are_a_setting_and_zero_never_skips():
    line = said("帽子收到了", ago=3 * DAY_SEC)
    assert S.signed_skip([line], NOW, 7) and S.signed_skip([line], NOW, 2) == "" and S.signed_skip([line], NOW, 0) == ""
    assert S.signed_skip(None, NOW, 7) == "" and S.signed_skip([line], NOW, "7") == ""
    assert S.signed_skip([line], NOW, 3.5) == "近 3.5 天她说收到了"


def chat(ref, name, kind="group", last=NOW):
    return {"ref": ref, "name": name, "kind": kind, "last_at": last}


def test_the_two_chats_whose_names_look_most_like_her_nickname():
    chats = [chat("a1", "公司通知群"), chat("b2", "小美测试合作群", last=NOW - 50), chat("c3", "小美的穿搭分享群", last=NOW - 10),
             chat("d4", "小美测试", kind="private"), chat("e5", "小美测试 x 品牌对接", last=NOW - 5), chat("", "小美测试群"),
             "junk", chat("f6", "")]
    found = S.candidates("小美测试", chats)
    assert [c["ref"] for c in found] == ["e5", "b2"]                            # (the whole nickname first; the later active one first)
    assert all(c["kind"] == "group" and set(c) == {"ref", "name", "kind", "score"} for c in found)
    assert [c["ref"] for c in S.candidates("小美测试", chats, top=5)] == ["e5", "b2", "c3"]      # (a piece of it: weaker)
    assert S.candidates("小美测试", chats, top=0) == [] and S.candidates("", chats) == [] and S.candidates("美", chats) == []
    assert S.candidates("完全不相干", chats) == [] and S.candidates("小美测试", None) == []
    assert [c["ref"] for c in S.candidates("小美测试", chats, top=4, groups_only=False)] == ["d4", "e5", "b2", "c3"]
    assert S.candidate_lines(found)[0].startswith("1. 群「小美测试 x 品牌对接」（ref e5）")


def test_filler_words_of_a_nickname_are_not_what_is_looked_for():
    assert "老师" not in S.name_tokens("小美老师") and S.name_tokens("小美老师")[0] == "小美"
    assert S.name_tokens("群") == [] and S.name_tokens(None) == []
    assert S.candidates("小美老师的直播间", [chat("a1", "直播间运营群"), chat("b2", "小美合作群")]) == [
        {"ref": "b2", "name": "小美合作群", "kind": "group", "score": pytest.approx(2.0, abs=0.2)}]


def test_the_chats_of_a_creator_by_her_account_or_her_exact_name(tmp_path):
    path = tmp_path / "dossiers.db"
    assert chats_of_account(path, ACCOUNT) is None                              # (no dossiers at all: and none is made)
    assert not path.exists()
    store = Dossiers(path)
    a, b = store.create("小美测试"), store.create("阿花测试")
    store.add_fact(a, "dy_no", ACCOUNT, source="测试", who="店主", state="confirmed")
    assert chats_of_account(path, ACCOUNT) == []                                # (known, no chat linked)
    store.link_chat(a, HER, "小美测试", "private")
    store.link_chat(a, GROUP, "小美合作测试群", "group")
    store.link_chat(b, OTHER, "阿花测试", "private")
    store.close()
    got = chats_of_account(path, ACCOUNT)
    assert [(c["ref"], c["kind"]) for c in got] == [(GROUP, "group"), (HER, "private")]          # (groups first)
    assert chats_of_account(path, "nobody_01") is None and chats_of_account(path, "") is None
    assert [c["ref"] for c in chats_of_account(path, "nobody_01", "阿花测试")] == [OTHER]         # (no account: her exact name)
    assert chats_of_account(path, "nobody_01", "阿花") is None                                   # (never a part of a name)


@pytest.fixture
def sd(tmp_path, monkeypatch):
    """The door of tests/test_agent_watch_ships.py: a watcher that asks a scripted ERP, and whose parcels are looked at by
    the model (P10's code-only notices are switched off here: tests/test_agent_p10_ships_fast.py)."""
    door = Door(tmp_path, monkeypatch, begin=False)
    door.settings.ships_fast_path = False
    door.script = Script(printed())
    door.w = door.watcher(ships=S.Ships(door.settings, run=door.script, clock=door.clock))
    door.w.start()
    yield door
    door.stop()


def link_her(door, *refs):
    store = Dossiers(door.settings.agent_home / "dossiers.db")
    cid = store.create("测试达人")
    store.add_fact(cid, "dy_no", ACCOUNT, source="测试", who="店主", state="confirmed")
    for ref in refs:
        store.link_chat(cid, ref, "小美合作测试群" if ref == GROUP else "小美测试", "group" if ref == GROUP else "private")
    store.close()


def signed(no=NO1, nick="测试达人"):
    return entry(no, "SIGNED", [("中通", "ZT0000000011", LEFT)], nick=nick)


@pytest.mark.parametrize("who, text", [("me", "手卡做好了，发你"), ("me", "专属链接建好了"), ("小美测试", "帽子收到了，很喜欢"),
                                       ("小美测试", "今晚开播")])
def test_a_signed_parcel_gets_no_look_and_no_hello_when_her_group_shows_she_is_past_it(sd, who, text):
    link_her(sd, GROUP)
    baseline(sd, out())
    sd.relay.say(GROUP, text, who=who, at=int(sd.clock()) - 2 * DAY_SEC)
    poll(sd, signed())
    assert sd.client.calls == [] and sd.told() == [] and sd.relay.went == []     # (no model, no word to anybody)
    assert sd.w.state["ships_pending"] == [] and any("不问「收到了吗」" in line for line in sd.logs)
    poll(sd, signed())
    assert sd.client.calls == []                                                 # (and it is not news a second time)


def test_a_signed_parcel_is_looked_at_as_before_when_the_group_shows_nothing_of_the_kind(sd):
    link_her(sd, GROUP)
    baseline(sd, out())
    sd.relay.say(GROUP, "好的", who="小美测试", at=int(sd.clock()) - 3600)
    sd.relay.say(GROUP, "手卡做好了，发你", who="me", at=int(sd.clock()) - 8 * DAY_SEC)       # (too long ago to count)
    sd.client.replies += [rep("不用做什么")]
    poll(sd, signed())
    assert len(sd.client.calls) == 1 and "已经签收了" in sd.first_text()


def test_the_check_is_only_for_signed_parcels_and_only_her_linked_chats(sd):
    link_her(sd, HER)                                                            # (her private chat is linked, the group is not)
    baseline(sd, waiting())
    sd.relay.say(GROUP, "帽子收到了", who="小美测试", at=int(sd.clock()) - 60)
    sd.relay.say(HER, "手卡发你啦", who="me", at=int(sd.clock()) - 60)
    sd.client.replies += [rep("不用做什么"), rep("不用做什么")]
    poll(sd, out())                                                              # (a parcel that LEFT is always looked at)
    assert len(sd.client.calls) == 1 and sd.first_text().startswith("【寄样有动静】")
    sd.relay.lines[HER].clear()
    poll(sd, signed())                                                           # (the unlinked group's words decide nothing)
    assert len(sd.client.calls) == 2


def test_with_the_days_set_to_zero_every_signed_parcel_is_looked_at(sd):
    sd.settings.signed_hello_skip_days = 0
    link_her(sd, GROUP)
    baseline(sd, out())
    sd.relay.say(GROUP, "帽子收到了", who="小美测试", at=int(sd.clock()) - 60)
    sd.client.replies += [rep("不用做什么")]
    poll(sd, signed())
    assert len(sd.client.calls) == 1


def test_a_group_that_cannot_be_read_decides_nothing(sd):
    link_her(sd, GROUP)
    baseline(sd, out())
    sd.relay.say(GROUP, "帽子收到了", who="小美测试", at=int(sd.clock()) - 60)
    del sd.relay.chats[GROUP]                                                    # (the bot no longer lists it: 404)
    sd.client.replies += [rep("不用做什么")]
    poll(sd, signed())
    assert len(sd.client.calls) == 1


G2, G3 = "f3" * 6, "a7" * 6


def more_groups(door):
    for ref, name, last in ((G2, "小美二群测试", T0 - 100), (G3, "小美三群测试", T0 - 900)):
        door.relay.chats[ref] = {"ref": ref, "name": name, "kind": "group", "last_at": last}
        door.relay.lines[ref] = []


def unplaced(door, nick="小美"):
    """A parcel that left for somebody no dossier knows; the look asks the operator who she is."""
    baseline(door, waiting(nick=nick))
    door.client.replies += [rep("", ("notify_operator", {"text": "这单寄样不知道是哪位达人的，请告诉我是哪个聊天"})), rep("问了店主")]
    poll(door, out(nick=nick))


def test_a_parcel_nobody_can_place_comes_with_the_two_best_candidate_groups(sd):
    more_groups(sd)
    unplaced(sd)
    told = sd.told()
    assert len(told) == 2 and told[1].startswith("寄样单 …0001没对上聊天")
    assert told[1].count("（ref ") == 2 and f"（ref {GROUP}）" in told[1] and f"（ref {G2}）" in told[1] and G3 not in told[1]
    assert "只是像，不是结论" in told[1] and "回「连第1个」或「连第2个」" in told[1]
    [kept] = sd.w.state["ship_candidates"]
    assert kept["tail"] == "0001" and [c["ref"] for c in kept["chats"]] == [GROUP, G2] and kept["event"]["order_no"] == NO1
    assert ADMIN not in told[1]                                                  # (the operator's own chat is never a candidate)


def test_the_number_of_candidates_is_a_setting(sd):
    more_groups(sd)
    sd.settings.ship_candidate_groups = 1
    unplaced(sd)
    assert sd.told()[1].count("（ref ") == 1 and "或「连第2个」" not in sd.told()[1]


def test_zero_candidates_turns_them_off(sd):
    more_groups(sd)
    sd.settings.ship_candidate_groups = 0
    unplaced(sd)
    assert len(sd.told()) == 1 and "没对上聊天" not in sd.told()[0] and sd.w.state["ship_candidates"] == []


def test_no_candidates_for_a_creator_who_is_known_or_when_no_name_looks_like_hers(sd):
    link_her(sd, GROUP)                                                          # (she has a dossier and a chat)
    baseline(sd, waiting(), waiting("YP2612010000002", wb="ZT0000000012", nick="完全不相干"))
    sd.client.replies += [rep("", ("notify_operator", {"text": "第一单要你看一下"})), rep("好"),
                          rep("", ("notify_operator", {"text": "第二单不知道是谁的"})), rep("好")]
    sd.w.ships.settings = sd.settings
    poll(sd, out(), out("YP2612010000002", wb="ZT0000000012", nick="完全不相干"))
    assert len(sd.told()) == 2 and not any("没对上聊天" in t for t in sd.told()) and sd.w.state["ship_candidates"] == []


def test_the_operator_picks_a_candidate_and_his_session_is_told_what_to_do_with_it(sd):
    more_groups(sd)
    unplaced(sd)
    sd.client.replies += [rep("连上了：小美合作测试群，提议了一条发货通知")]
    before = len(sd.client.calls)
    sd.operator_says("连第1个")
    assert len(sd.client.calls) == before + 1 and sd.w.state["ship_candidates"] == []
    asked = json.dumps(sd.client.calls[-1]["messages"], ensure_ascii=False)
    for words in ("店主回了「连第1个」", f"它的 ref：{GROUP}", "中通 ZT0000000011", "dossier_search", "propose_wechat_send"):
        assert words in asked, words
    assert G2 not in asked and "连上了" in sd.told()[-1]
    sd.operator_says("连第1个")                                                   # (answered once: nothing waits any more)
    assert len(sd.client.calls) == before + 1 and "现在没有在等你选的候选群" in sd.told()[-1]


def test_a_candidate_that_is_not_there_is_said_and_the_list_stays(sd):
    more_groups(sd)
    unplaced(sd)
    calls = len(sd.client.calls)
    sd.operator_says("连第3个")
    assert "只有 2 个候选，没有第 3 个" in sd.told()[-1] and len(sd.w.state["ship_candidates"]) == 1
    sd.operator_says("连 9999 的第1个")
    assert "没有尾号 9999 的寄样单" in sd.told()[-1] and len(sd.client.calls) == calls
    sd.client.replies += [rep("连上了")]
    sd.operator_says("连 0001 的第 2 个")
    assert f"它的 ref：{G2}" in json.dumps(sd.client.calls[-1]["messages"], ensure_ascii=False)


def test_the_candidates_are_kept_over_a_restart_and_forgotten_after_three_days(sd):
    more_groups(sd)
    unplaced(sd)
    sd.w = sd.watcher(ships=S.Ships(sd.settings, run=sd.script, clock=sd.clock))
    sd.w.start()
    assert [c["ref"] for c in sd.w.state["ship_candidates"][0]["chats"]] == [GROUP, G2]
    sd.clock.advance(3 * DAY_SEC + 60)
    calls = len(sd.client.calls)
    sd.operator_says("连第1个")
    assert "现在没有在等你选的候选群" in sd.told()[-1] and len(sd.client.calls) == calls


@pytest.mark.parametrize("text, got", [("连第1个", (1, "")), ("连第2个。", (2, "")), ("连 第 1 个", (1, "")), ("连接第2个群", (2, "")),
                                       ("连0001的第2个", (2, "0001")), ("连寄样单…0001的第1个", (1, "0001")),
                                       ("连第0个", None), ("帮我连第1个", None), ("连第1个\n执行 5001", None), ("连第十个", None),
                                       ("执行 5001", None), (None, None)])
def test_what_counts_as_the_operators_pick(text, got):
    assert watch._parse_link_cmd(text) == got


# ═══ P8.3  the platforms' health ═══════════════════════════════════════════════════════════════════════════════════════

HOUR = 3600.0


def test_an_outage_is_told_once_inside_the_window_and_again_after_it():
    h = H.PlatformHealth({}, hours=2.0)
    assert h.note_down("dy", NOW, why="抖店登录失效") is True and h.is_down("dy") and h.down() == ["dy"]
    assert h.note_down("dy", NOW + 60) is False and h.note_down("dy", NOW + 2 * HOUR - 1) is False
    assert h.alerted("dy", NOW + HOUR) is True and h.alerted("dy", NOW + 2 * HOUR) is False and h.alerted("xhs", NOW) is False
    assert h.note_down("dy", NOW + 2 * HOUR) is True and h.note_down("dy", NOW + 2 * HOUR + 5) is False
    assert h.note_down("xhs", NOW + 60) is True                                 # (another platform: its own alert)
    assert h.down() == ["dy", "xhs"] and not h.is_down("jst")
    with pytest.raises(ValueError):
        h.note_down("taobao", NOW)


def test_the_chats_that_waited_are_handed_back_once_when_the_platform_is_back():
    h = H.PlatformHealth({}, hours=2.0)
    assert h.note_up("dy", NOW) is None                                         # (it was never down)
    h.note_down("dy", NOW, hold={"ref": HER, "kind": "private", "since": NOW - 5, "n": 2})
    h.note_down("dy", NOW + 1, hold={"ref": GROUP, "kind": "group", "since": NOW - 3, "n": 1})
    h.note_down("dy", NOW + 2, hold={"ref": HER, "kind": "private", "since": NOW, "n": 9})       # (the same chat: kept once)
    assert [x["ref"] for x in h.held("dy")] == [HER, GROUP] and h.summary() == "抖音（抖店 / 百应）掉线（2 个聊天在等）"
    got = h.note_up("dy", NOW + 600)
    assert got["told"] is True and got["since"] == NOW
    assert [(x["ref"], x["kind"], x["n"]) for x in got["held"]] == [(HER, "private", 2), (GROUP, "group", 1)]
    assert h.note_up("dy", NOW + 601) is None and h.held("dy") == [] and h.summary() == ""
    assert h.note_down("dy", NOW + 900) is False                                # (down again inside the window: still not told twice)
    assert h.note_up("dy", NOW + 901)["told"] is False


def test_quiet_counts_as_told_and_a_window_of_zero_tells_every_time():
    h = H.PlatformHealth({}, hours=2.0)
    assert h.note_down("jst", NOW, quiet=True) is False and h.alerted("jst", NOW + 1) is True
    assert h.note_down("jst", NOW + 5) is False
    every = H.PlatformHealth({}, hours=0)
    assert every.note_down("jst", NOW) is True and every.note_down("jst", NOW + 1) is True and every.alerted("jst", NOW + 1) is False


def test_a_platform_that_is_down_is_asked_again_every_few_minutes():
    h = H.PlatformHealth({}, hours=2.0)
    assert h.probe_due("dy", NOW, 10) is False                                  # (not down: never asked)
    h.note_down("dy", NOW)
    assert h.probe_due("dy", NOW + 599, 10) is False and h.probe_due("dy", NOW + 600, 10) is True
    h.note_probe("dy", NOW + 600)
    assert h.probe_due("dy", NOW + 900, 10) is False and h.probe_due("dy", NOW + 1200, 10) is True
    assert h.probe_due("dy", NOW + 9999, 0) is False                            # (0 minutes: off)


def test_twenty_looks_meeting_the_same_outage_at_once_tell_the_operator_once():
    state, lock = {}, threading.RLock()
    h = H.PlatformHealth(state, lock, hours=2.0)
    start, told = threading.Barrier(20), []

    def look(i):
        start.wait()
        told.append(h.note_down("dy", NOW + i, hold={"ref": f"{i:02x}" * 6, "kind": "group", "since": NOW, "n": 1}))

    threads = [threading.Thread(target=look, args=(i,)) for i in range(20)]
    for t in threads:
        t.start()
    for t in threads:
        t.join()
    assert told.count(True) == 1 and len(h.held("dy")) == 20 and len({x["ref"] for x in h.held("dy")}) == 20
    assert len(h.note_up("dy", NOW + 60)["held"]) == 20 and h.held("dy") == []


def test_no_more_than_fifty_chats_wait_for_one_platform():
    h = H.PlatformHealth({}, hours=2.0)
    for i in range(H.HELD_MAX + 10):
        h.note_down("xhs", NOW + i, hold={"ref": f"{i:04x}" * 3, "kind": "private", "since": NOW, "n": 1})
    assert len(h.held("xhs")) == H.HELD_MAX and h.held("xhs")[-1]["ref"] == f"{H.HELD_MAX + 9:04x}" * 3


def test_a_saved_state_is_cleaned_part_by_part():
    good = {"down": True, "since": NOW, "alerted_at": NOW, "probed_at": 0.0, "told": True, "why": "登录失效",
            "held": [{"ref": HER, "kind": "private", "since": NOW, "n": 2}, {"ref": 5}, "x", {"ref": GROUP, "kind": "group", "n": -3}]}
    got = H.clean({"dy": good, "taobao": good, "xhs": "down", "jst": {"down": "yes", "held": "all", "since": "x"}})
    assert set(got) == {"dy", "jst"} and got["jst"] == {"down": False, "since": 0.0, "alerted_at": 0.0, "probed_at": 0.0,
                                                        "told": False, "why": "", "held": []}
    assert [(x["ref"], x["kind"], x["n"]) for x in got["dy"]["held"]] == [(HER, "private", 2), (GROUP, "group", 1)]
    assert H.clean(None) == {} and H.clean([1]) == {} and H.fresh() == {}


@pytest.mark.parametrize("tool, args, text, error, got", [
    ("platform_read", {"action": "dy.shop_goods"}, "抖店登录失效了（退出码 77）", True, {"dy": "抖店登录失效了（退出码 77）"}),
    ("platform_read", {"action": "dy.shop_goods"}, "商品 2 款", False, {"dy": ""}),
    ("propose_platform_action", {"action": {"action": "xhs.direct_plan"}}, "千帆没有登录：请重新登录", True, {"xhs": "千帆没有登录：请重新登录"}),
    ("orders", {}, "读寄样单失败（退出码 77）", True, {"jst": "读寄样单失败（退出码 77）"}),
    ("orders", {}, "3 张寄样单", False, {"jst": ""}),
    ("platform_read", {"action": "dy.shop_goods"}, "聚水潭登录过期了", True, {"jst": "聚水潭登录过期了"}),      # (the line names the platform)
    ("platform_read", {"action": "dy.shop_goods"}, "遇到验证码（退出码 76），先停一停", True, {}),               # (a wall is not an outage)
    ("platform_read", {"action": "dy.shop_goods"}, "参数不对", True, {}),                                       # (an error says nothing)
    ("site_submissions", {}, "选款网站连不上：timed out", True, {"site": "选款网站连不上：timed out"}),
    ("site_submissions", {}, "连接超时", True, {"site": "连接超时"}),                                          # (nothing named: the site)
    # site_tier_check reads 聚水潭 itself: its 聚水潭 timing out is 聚水潭's outage, never the site's (P11)
    ("site_tier_check", {}, "聚水潭查不了：连接超时", True, {"jst": "聚水潭查不了：连接超时"}),
    ("site_tier_check", {}, "聚水潭查不了：\n连接超时 timed out", True, {"jst": "聚水潭查不了： 连接超时 timed out"}),
    ("site_submissions", {}, "2 份新提交", False, {"site": ""}),
    ("chat_read", {"target": "x"}, "她说：抖店登录失效了吗", False, {}),                                        # (other people's words decide nothing)
    ("read_text_file", {}, "千帆登录已失效", False, {}), ("doctor", {}, "一切正常", False, {}),
])
def test_what_a_tools_answer_says_about_the_platforms(tool, args, text, error, got):
    assert H.signals(tool, args, text, error) == got


def test_the_alert_and_the_recovery_are_code_words():
    alert = H.alert_text("dy", "抖店登录失效", "「小美测试」", 2.0)
    assert alert.startswith("【平台掉线】抖音（抖店 / 百应）登录掉了（看「小美测试」时发现的）：抖店登录失效。") and "2 小时内不再重复提醒" in alert
    assert "网站连不上了" in H.alert_text("site") and "每次遇到都会提醒" in H.alert_text("jst", hours=0)
    site = H.alert_text("site", "选款网站连不上：timed out")
    assert site.startswith("【平台掉线】选款网站连不上了：") and "网站网站" not in site and "请看一下网站和网络" in site
    jst = H.alert_text("jst", "聚水潭查不了：连接超时")
    assert jst.startswith("【平台掉线】聚水潭连不上了：") and "请看一下网络和调试 Chrome" in jst and "重新登录" not in jst
    assert H.alert_text("jst", "读寄样单失败（退出码 77）").startswith("【平台掉线】聚水潭登录掉了")
    assert "登录掉了" in H.alert_text("jst") and "连不上了" in H.alert_text("site", "")
    assert H.recovered_text("dy", 2) == "【平台恢复】抖音（抖店 / 百应）又读得到了：掉线时没办完的 2 个聊天我重新排上了，接着办。"
    assert H.recovered_text("jst", 0) == "【平台恢复】聚水潭又读得到了。"
    assert P.parse_line(alert) is None and P.parse_line(H.recovered_text("dy", 2)) is None


DOWN_TEXT = "抖店登录失效了（退出码 77）：请在调试 Chrome 里重新登录"


def _hhmm(minute):
    return f"{(minute // 60) % 24:02d}:{minute % 60:02d}"


def quiet_hours(door, start_min, end_min):
    """The quiet hours (on by default, 23:00–08:00 of this computer's clock) from ``start_min`` to ``end_min`` minutes
    after T0, whatever the time zone: the platform alerts keep them (2026-12-16).  The tests of the alert window put them
    far from the hours they run through: ``quiet_hours(door, 12 * 60, 20 * 60)``."""
    at = time.localtime(T0).tm_hour * 60 + time.localtime(T0).tm_min
    door.settings.config.setdefault("agent", {}).setdefault("autonomy", {})["quiet_hours"] = {
        "start": _hhmm(at + start_min), "end": _hhmm(at + end_min)}


@pytest.fixture
def hd(tmp_path, monkeypatch):
    """The door of tests/test_agent_watch.py with a 抖店 read whose login the test takes away and gives back (in the day:
    the quiet hours are put far from T0)."""
    door = Door(tmp_path, monkeypatch, begin=False)
    quiet_hours(door, 12 * 60, 20 * 60)
    door.dy_up, door.asked = [False], []
    door.registry.add(Tool("platform_read", "读平台", {"type": "object", "properties": {}}, READ,
                           lambda ctx, a: ToolResult("商品 2 款") if door.dy_up[0] else ToolResult(DOWN_TEXT, error=True)))
    door.begin()
    door.w.probe = lambda platform: door.asked.append(platform) or (True if door.dy_up[0] else False)
    yield door
    door.stop()


def meets_outage(door, ref, at=None):
    """A look at ``ref`` whose 抖店 read finds the login gone and which then tells the operator so."""
    door.client.replies += [rep("", ("platform_read", {"action": "dy.shop_goods"})),
                            rep("", ("notify_operator", {"text": "抖店登录失效了，这个聊天的链接先建不了，请重新登录"})), rep("先放着")]
    door.look(ref, at=T0 if at is None else at)


def alerts(door):
    return [t for t in door.told() if t.startswith("【平台掉线】")]


def test_two_chats_meeting_the_same_outage_tell_the_operator_once(hd):
    meets_outage(hd, HER)
    assert len(hd.told()) == 1 and len(alerts(hd)) == 1                          # (the alert; the look's own notice of it is not sent too)
    assert "抖音（抖店 / 百应）登录掉了" in hd.told()[0] and "看「小美测试」时发现的" in hd.told()[0] and "2 小时内不再重复提醒" in hd.told()[0]
    meets_outage(hd, GROUP)
    assert len(hd.told()) == 1                                                   # (the second chat: nothing new)
    assert [x["ref"] for x in hd.w.health.held("dy")] == [HER, GROUP] and hd.w.health.is_down("dy")
    assert any("重复的提醒没有再发" in line for line in hd.logs)
    saved = json.loads((hd.settings.agent_home / "watch.json").read_text(encoding="utf-8"))["platform_health"]["dy"]
    assert saved["down"] is True and [x["ref"] for x in saved["held"]] == [HER, GROUP]


def test_a_notice_about_something_else_in_the_same_look_still_reaches_the_operator(hd):
    hd.client.replies += [rep("", ("platform_read", {"action": "dy.shop_goods"})),
                          rep("", ("notify_operator", {"text": "她问能不能把佣金提到 30%，要你定"})), rep("问了店主")]
    hd.look(HER)
    assert len(hd.told()) == 2 and len(alerts(hd)) == 1 and "30%" in hd.told()[1]


def test_when_the_platform_is_back_the_chats_that_waited_are_looked_at_again(hd):
    meets_outage(hd, HER)
    meets_outage(hd, GROUP)
    calls = len(hd.client.calls)
    hd.step(9 * 60)
    assert hd.asked == []                                                        # (asked again only every 10 minutes)
    hd.step(60)
    assert hd.asked == ["dy"] and hd.w.health.is_down("dy") and len(hd.told()) == 1 and len(hd.client.calls) == calls
    hd.dy_up[0] = True                                                           # (the operator logged in again)
    hd.client.replies += [rep("", ("platform_read", {"action": "dy.shop_goods"})), rep("接着办完了"),
                          rep("", ("platform_read", {"action": "dy.shop_goods"})), rep("接着办完了")]
    hd.step(10 * 60)
    for _ in range(3):
        hd.step(30)
    assert hd.asked == ["dy", "dy"] and not hd.w.health.is_down("dy") and hd.w.health.held("dy") == []
    assert hd.told()[-1] == "【平台恢复】抖音（抖店 / 百应）又读得到了：掉线时没办完的 2 个聊天我重新排上了，接着办。"
    again = [c["messages"][0]["content"][0]["text"] for c in hd.client.calls[calls:] if len(c["messages"]) == 1]
    assert len(again) == 2 and {HER, GROUP} == {ref for ref in (HER, GROUP) for text in again if f"ref {ref}" in text}
    assert all("程序提醒：上次看这个聊天时，抖音（抖店 / 百应）掉线了" in text and "已经发过的话不要重复" in text for text in again)
    assert hd.w.state["pending"] == {} and len(hd.told()) == 2                   # (and each is looked at once)


def test_an_outage_that_lasts_is_told_again_only_after_two_hours(hd):
    meets_outage(hd, HER)
    for _ in range(11):
        hd.step(10 * 60)
    hd.step(8 * 60)
    assert len(alerts(hd)) == 1 and len(hd.asked) == 11                          # (asked every 10 minutes, said nothing)
    meets_outage(hd, GROUP, at=T0 + 118 * 60)
    assert len(alerts(hd)) == 1 and len(hd.told()) == 1                          # (1 h 59 min on: still nothing new)
    hd.step(2 * 60)
    assert len(hd.asked) == 12 and len(alerts(hd)) == 2 and len(hd.told()) == 2  # (two hours on: once more)
    assert "看" not in alerts(hd)[1].split("：")[0]                               # (found by the probe, not by a look)


def test_the_window_and_the_probe_are_settings(tmp_path, monkeypatch):
    door = Door(tmp_path, monkeypatch, begin=False)
    quiet_hours(door, 12 * 60, 20 * 60)
    try:
        door.settings.platform_alert_hours, door.settings.platform_probe_minutes = 0.5, 0
        door.registry.add(Tool("platform_read", "读平台", {"type": "object", "properties": {}}, READ,
                               lambda ctx, a: ToolResult(DOWN_TEXT, error=True)))
        door.begin()
        door.asked = []
        door.w.probe = lambda platform: door.asked.append(platform)
        meets_outage(door, HER)
        assert "0.5 小时内不再重复提醒" in door.told()[0]
        door.step(40 * 60)
        assert door.asked == []                                                  # (0 minutes: never asked)
        meets_outage(door, GROUP, at=T0 + 40 * 60)
        assert len(alerts(door)) == 2                                            # (half an hour is over)
    finally:
        door.stop()


def test_what_waited_and_what_was_told_survive_a_restart(hd):
    meets_outage(hd, HER)
    hd.restart()
    hd.w.probe = lambda platform: True
    assert hd.w.health.is_down("dy") and [x["ref"] for x in hd.w.health.held("dy")] == [HER]
    meets_outage(hd, GROUP)
    assert len(alerts(hd)) == 1                                                  # (the new process knows he was told)
    hd.dy_up[0] = True
    hd.client.replies += [rep("接着办完了"), rep("接着办完了")]
    hd.step(10 * 60)
    for _ in range(3):
        hd.step(30)
    assert hd.told()[-1].startswith("【平台恢复】") and "2 个聊天" in hd.told()[-1] and not hd.w.health.is_down("dy")


def test_the_operators_own_question_that_meets_the_outage_is_answered_not_alerted(hd):
    hd.client.replies += [rep("", ("platform_read", {"action": "dy.shop_goods"})), rep("抖店登录掉了，请重新登录")]
    hd.operator_says("帮我看下抖店的商品")
    assert alerts(hd) == [] and len(hd.told()) == 1 and hd.told()[0].endswith("抖店登录掉了，请重新登录")   # (he reads the answer himself)
    assert hd.w.health.is_down("dy") and hd.w.health.held("dy") == []
    meets_outage(hd, HER)
    assert alerts(hd) == [] and len(hd.told()) == 1                              # (and is not told a second time by a look)
    hd.dy_up[0] = True
    hd.client.replies += [rep("", ("platform_read", {"action": "dy.shop_goods"})), rep("有 2 款"), rep("接着办完了")]
    hd.operator_says("再看下抖店的商品")                                          # (his own read finds it back: the chat is queued again)
    for _ in range(3):
        hd.step(30)
    assert not hd.w.health.is_down("dy") and any(t.startswith("【平台恢复】") and "1 个聊天" in t for t in hd.told())


def test_a_lost_erp_login_is_one_alert_for_every_poll_and_its_return_is_said(sd):
    quiet_hours(sd, 12 * 60, 20 * 60)
    sd.script.put((77, "", "聚水潭登录过期了，请重新登录"))
    sd.step(MINUTES)
    assert len(sd.told()) == 1 and sd.told()[0].startswith("【平台掉线】聚水潭登录掉了") and sd.w.health.is_down("jst")
    for _ in range(4):
        sd.step(MINUTES)
    assert len(sd.told()) == 1                                                   # (80 minutes of failing polls: one alert)
    sd.script.put(printed(waiting()))
    sd.step(MINUTES)
    assert sd.told()[-1] == "【平台恢复】聚水潭又读得到了。" and len(sd.told()) == 2 and not sd.w.health.is_down("jst")


def test_the_real_probe_concludes_nothing_when_it_cannot_ask(tmp_path, monkeypatch):
    e = Env(tmp_path, monkeypatch)
    assert H.probe(e.settings, "jst", run_assist=lambda s, w, argv: (0, "{}", "")) is True
    assert H.probe(e.settings, "jst", run_assist=lambda s, w, argv: (77, "", "没登录")) is False
    assert H.probe(e.settings, "jst", run_assist=lambda s, w, argv: (1, "", "接口超时")) is None
    seen = []
    assert H.probe(e.settings, "jst", run_assist=lambda s, w, argv: seen.append(list(argv)) or (0, "", "")) is True
    assert seen == [["orders", "--limit", "1", "--json"]]                        # (a read, and only a read)
    assert H.probe(e.settings, "dy") is None and H.probe(e.settings, "taobao") is None      # (no CLI set up here; not a platform)


def test_the_new_settings_have_safe_defaults_and_are_checked(tmp_path, monkeypatch):
    e = Env(tmp_path, monkeypatch)
    s = e.settings
    assert (s.signed_hello_skip_days, s.ship_candidate_groups, s.ship_candidate_recent, s.platform_alert_hours,
            s.platform_probe_minutes) == (7, 2, 50, 2.0, 10)
    config = json.loads((e.home / "config.json").read_text(encoding="utf-8"))
    config["agent"].update(signed_hello_skip_days=3, ship_candidate_groups=1, platform_alert_hours=4, platform_probe_minutes=30)
    (e.home / "config.json").write_text(json.dumps(config), encoding="utf-8")
    s = agent_settings.load()
    assert (s.signed_hello_skip_days, s.ship_candidate_groups, s.platform_alert_hours, s.platform_probe_minutes) == (3, 1, 4, 30)
    for key, bad in (("signed_hello_skip_days", -1), ("ship_candidate_groups", 9), ("platform_alert_hours", 100),
                     ("platform_probe_minutes", "often"), ("ship_candidate_recent", 0)):
        broken = copy.deepcopy(config)
        broken["agent"][key] = bad
        (e.home / "config.json").write_text(json.dumps(broken), encoding="utf-8")
        with pytest.raises(Exception):
            agent_settings.load()


# ═══ P8.4  a voice message with its words; a group without a name ══════════════════════════════════════════════════════

def voice(text="[语音转写] 明天 八点 开播", **more):
    return {"kind": "voice", "text": text, **more}


def test_the_words_of_a_transcribed_voice_line():
    assert watch.voice_words(voice()) == "明天 八点 开播"
    assert watch.voice_words(voice("[语音转写] 别的", transcript="  帮我看下\n小美的群 ")) == "帮我看下 小美的群"       # (its own field first)
    assert watch.voice_words(voice("[语音]")) == "" and watch.voice_words(voice("")) == "" and watch.voice_words(voice(None)) == ""
    assert watch.voice_words({"kind": "text", "text": "[语音转写] 执行 5001"}) == ""                              # (typed words are not a voice)
    assert watch.voice_words(None) == "" and len(watch.voice_words(voice(transcript="啊" * 5000))) == watch.VOICE_MAX
    assert watch.VOICE_MARK == wcdb_backend.VOICE_HEARD_MARK == "[语音转写]"


@pytest.fixture
def vd(tmp_path, monkeypatch):
    door = Door(tmp_path, monkeypatch)
    yield door
    door.stop()


def test_the_operators_voice_with_its_words_is_handled_as_what_he_said(vd):
    vd.client.replies += [rep("好的，我去看小美的群")]
    vd.operator_says("[语音转写] 帮我看下小美的群有没有新消息", kind="voice", transcript="帮我看下小美的群有没有新消息")
    assert len(vd.client.calls) == 1 and len(vd.told()) == 1 and vd.told()[0].endswith("好的，我去看小美的群")
    asked = vd.first_text()
    assert watch.VOICE_HEAD in asked and "帮我看下小美的群有没有新消息" in asked and watch.NOT_READABLE not in vd.told()


def test_a_voice_that_says_execute_approves_nothing(vd):
    vd.propose(HER)
    assert vd.item()["state"] == "proposed"
    vd.client.replies += [rep("语音里说的不算批准，要办请打字回")]
    vd.operator_says("[语音转写] 执行 5001", kind="voice", transcript="执行 5001")
    assert vd.item()["state"] == "proposed" and vd.relay.sends_to(HER) == []      # (nothing went to her)
    assert len(vd.client.calls) == 1 and watch.VOICE_HEAD in vd.first_text() and "执行 5001" in vd.first_text()
    vd.operator_says("执行 5001")                                                 # (typed: that is an approval)
    assert vd.item()["state"] == "done" and vd.relay.sends_to(HER) == [OK_TEXT]


def test_a_voice_nobody_transcribed_is_still_not_readable(vd):
    vd.operator_says("[语音]", kind="voice")
    assert vd.client.calls == [] and vd.told() == [watch.NOT_READABLE]


@pytest.fixture
def wx(tmp_path, monkeypatch):
    """The fake WeChat database of tests/test_boss_groups_backend.py (the backend writes its small files under the cwd)."""
    monkeypatch.chdir(tmp_path)
    monkeypatch.setattr(wcdb_backend, "VERIFY_PAUSE_SEC", 0)
    clock = WxClock()
    db = GroupDb(clock)
    db.names.update({BOSS: BOSS_NAME, WX_HER: "小美", ME_SENDER: "商务号测试"})
    return SimpleNamespace(db=db, clock=clock, tmp=tmp_path)


def heard_backend(wx, words, enabled=True):
    backend = backend_of(wx.db, wx.tmp)
    backend._voice_config = SimpleNamespace(voice_asr_enabled=enabled)
    backend._voice = SimpleNamespace(_cache=words)
    return backend


def test_reading_a_chat_hands_on_the_words_the_voice_pipeline_already_has(wx):
    t = wx.clock.now
    wx.db.say(BOSS, BOSS, "在吗", t - 300)
    wx.db.say(BOSS, BOSS, "", t - 200, local_type=34)                             # a voice message that was recognized
    wx.db.say(BOSS, BOSS, "", t - 100, local_type=34)                             # one that was not
    first = wx.db.chats[BOSS][1]["server_id"]
    lines = heard_backend(wx, {str(first): "  明天八点\n开播  "}).chat_lines(BOSS)["lines"]
    assert [(ln["kind"], ln["text"]) for ln in lines] == [("text", "在吗"), ("voice", "[语音转写] 明天八点 开播"), ("voice", "[语音]")]
    assert lines[1]["transcript"] == "明天八点 开播" and "transcript" not in lines[2] and "transcript" not in lines[0]
    assert watch.voice_words(lines[1]) == "明天八点 开播" and watch.voice_words(lines[2]) == ""


def test_reading_never_recognizes_a_voice_itself_and_says_nothing_with_the_switch_off(wx):
    t = wx.clock.now
    wx.db.say(BOSS, BOSS, "", t - 200, local_type=34)
    key = str(wx.db.chats[BOSS][0]["server_id"])
    off = heard_backend(wx, {key: "明天八点开播"}, enabled=False)
    assert [ln["text"] for ln in off.chat_lines(BOSS)["lines"]] == ["[语音]"]

    class Cache(dict):
        def get(self, k, default=None):
            raise RuntimeError("the cache went away")

    broken = heard_backend(wx, Cache())
    assert [ln["text"] for ln in broken.chat_lines(BOSS)["lines"]] == ["[语音]"]   # (a cache that fails: the line as before)
    none = backend_of(wx.db, wx.tmp)
    none._voice_config, none._voice = SimpleNamespace(voice_asr_enabled=True), False             # (no pipeline at all)
    assert [ln["text"] for ln in none.chat_lines(BOSS)["lines"]] == ["[语音]"]
    # nothing here may decode or recognize: a pipeline whose every method raises is never called
    strict = heard_backend(wx, {key: "明天八点开播"})
    strict._voice = type("V", (), {"_cache": {key: "明天八点开播"}, "__getattr__": lambda self, n: (_ for _ in ()).throw(AssertionError(n))})()
    assert strict.chat_lines(BOSS)["lines"][0]["transcript"] == "明天八点开播"


def test_a_group_named_after_it_was_read_is_found_by_its_id_at_the_send(wx):
    """The agent sends by the chat's own id.  A group nobody had named when it was read is refused until it has a name;
    once the operator names it, the very next send finds the name by the id (no poll, no restart in between)."""
    wx.db.group(WX_GROUP, "", [BOSS, WX_HER, ME_SENDER], wx.clock.now - 60)
    run = sending(wx.tmp, wx.db, f"{WX_GROUP_NAME} (3)")
    run.backend.watch_group(WX_GROUP, since=wx.clock.now)
    run.poll()
    refused = run.backend.send_text(WX_GROUP, "你好小美～")
    assert isinstance(refused, SendRefused) and refused.reason == GROUP_NO_NAME and run.backend._window.typed == []
    wx.db.names[WX_GROUP] = WX_GROUP_NAME                                         # (the operator names the group in WeChat)
    assert run.backend.send_text(WX_GROUP, "你好小美～") is True
    assert run.backend._window.typed == [(WX_GROUP_NAME, "你好小美～")]


def test_a_group_wechat_has_no_name_for_is_still_never_typed_blind(wx):
    wx.db.group(WX_GROUP, "", [BOSS, WX_HER, ME_SENDER], wx.clock.now - 60)
    run = sending(wx.tmp, wx.db, f"{WX_GROUP_NAME} (3)")
    run.backend.watch_group(WX_GROUP, since=wx.clock.now)
    run.poll()
    for _ in range(2):
        assert run.backend.send_text(WX_GROUP, "你好").reason == GROUP_NO_NAME
    wx.db.fail = True                                                             # (and a database that cannot be asked)
    assert not run.backend.send_text(WX_GROUP, "你好")
    assert run.backend._window.typed == []
    assert run.backend._group_name_now(WX_GROUP) == "" and run.backend._group_name_now("wxid_nobody0000001") == ""


@pytest.mark.parametrize("name, yes", [("", True), (None, True), ("（没有名字）", True), ("(没有名字)", True), ("（没有群名）", True),
                                       ("  （没有名字） ", True), ("1000000003@chatroom", True), ("小美合作测试群", False),
                                       ("没有名字的群", False), ("（没有名字）二群", False)])
def test_what_a_chat_without_a_name_is_shown_as(name, yes):
    assert sendkind.nameless(name) is yes


@pytest.fixture
def sw(tmp_path, monkeypatch):
    world_ = World(tmp_path, monkeypatch)
    yield world_
    world_.relay.stop()


@pytest.mark.parametrize("shown", ["", "（没有名字）"])
def test_a_send_to_a_group_that_had_no_name_goes_by_its_ref_when_it_has_one_now(sw, shown):
    sw.relay.chats[GROUP]["name"] = shown
    assert not sw.propose(GROUP).error                                            # (proposed while it had no name)
    sw.relay.chats[GROUP]["name"] = "小美合作测试群"                                 # (named since: the same ref, the same chat)
    got = sw.approve()
    assert got.states == ("done",) and sw.relay.went == [(GROUP, OK_TEXT, [])]


def test_a_group_that_still_has_no_name_is_sent_by_its_ref_and_not_refused_by_the_agent(sw):
    sw.relay.chats[GROUP]["name"] = ""
    assert not sw.propose(GROUP).error
    assert sw.approve().states == ("done",) and sw.relay.went == [(GROUP, OK_TEXT, [])]


def test_a_real_rename_still_stops_the_send(sw):
    assert not sw.propose(GROUP).error
    sw.relay.chats[GROUP]["name"] = "改名后的群"
    got = sw.approve()
    assert got.states != ("done",) and sw.relay.went == [] and "改名了" in got.text


def test_when_the_bot_cannot_reach_a_nameless_group_the_operator_is_told_to_name_it(sw):
    sw.relay.chats[GROUP]["name"] = ""
    assert not sw.propose(GROUP).error
    sw.relay.outcomes = ["failed:GROUP_NO_NAME: " + GROUP_NO_NAME]
    got = sw.approve()
    assert got.states == ("failed",) and sw.relay.went == []
    assert "还没有群名" in got.text and "起个群名" in got.text and "30 分钟内会重新核对" in got.text
    assert "再回一次「执行」" not in got.text
