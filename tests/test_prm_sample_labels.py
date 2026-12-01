"""只打了面单的寄样单（2026-11-28，没有开关：修错；``platforms.sample_ships`` / ``ship_out`` / ``LABEL_WORDS``）：聚水潭在
仓库打面单时就给包裹运单号（ERP 单的 ``logisticsNo``），包裹真的出库才有发货时间（``sendTime``），中间常常隔几个小时（这个
仓库一般 18:00 左右发，有时第二天；面单还可能撤掉，2026-11-11 见过）。11-27：一张手动建的单 10:00 就发了「样品已经寄出啦：
中通 …」，包裹 18:05 才走；同一天机器人自己的单 17:40 凭面单起草了发货通知，包裹 18:00 才走。现在有运单号、也有发货时间的
包裹才算发出（或者聚水潭说已签收）：只打了面单的是「已出单号、还没发出」，不填合作单、不起草发货通知、不算「发了货没给
运单号」；进度表（``/api/prm`` 的 ``sample``）、合作单的提醒和记录、「合作单 名字」、Mac 起草时读的 <sample_status> 都这样写；
拆成几包时一包发出、一包只打了面单照样等全部发出；已签收照旧算整张；面单撤掉了什么都不留；物流消息发在她的群里
（PRM_LOGISTICS_GROUP）开着时也一样。以前的 worker 每个运单号都给
``sent_at``（没有发货时间是 null），照样这样读，只是没有只打了面单的包裹数（``labelled``，机器人按运单号数）；一个 ``sent_at``
都没给的运单号（我们的 worker 从不这样）照以前的规矩算发出。名字、号码、单号都是编的。"""

import json
import time

import pytest

from test_prm import CREATOR, Bot, Clock
from test_prm_hand_samples import H2, H3, a_round, deal, lines, ours
from test_prm_hand_samples import notices as hand_notices
from test_prm_platform_flow import system_jobs
from test_prm_sample_sync import (DAY, EPOCH, HOUR, LEFT, WAYBILL, attention, info, made, round_says,
                                  shipping_notices, syncing, verified_order)
from test_prm_worker import worker  # noqa: F401  (the worker module's fixture)

from platform_fakes import JST_ORDER, JST_SHOP_DY, JST_SHOP_XHS, JST_UID, FakeNode, jst_sample_row, jst_samples, rule
from src.prm import platforms
from src.prm.service import HAND_WAYBILL_WAIT_SEC, event_out

ZTO = "ZT0000000002"
NOTICE = f"老师您好～样品已经寄出啦：顺丰速运 {WAYBILL}。签收之后跟我说一声哦～"
BOTH = f"老师您好～样品已经寄出啦（分 2 个包裹）：顺丰速运 {WAYBILL}、中通 {ZTO}。签收之后跟我说一声哦～"


@pytest.fixture
def clock():
    return Clock(EPOCH)     # (a real date: 聚水潭's send times count only as such)


@pytest.fixture
def bot(clock, tmp_path):
    """The bot with the 聚水潭 sync on and 小美 registered, her 抖音号 in the 达人名单 (for ours made by hand)."""
    b = syncing(Bot(clock, tmp_path))
    b.prm.register(CREATOR, "小美", "测试达人")
    b.directory = [{"wxid": CREATOR, "platform": "DY", "platform_no": "test_daren_01", "platform_uid": ""}]
    b.prm.creator_directory = lambda: list(b.directory)
    yield b
    b.prm.stop()
    b.relay.stop()


def deal_out(b, chat=CREATOR):
    """Her deal as the console's GET /api/prm gives it (``PrmService.snapshot``)."""
    return next(p["deal"] for p in b.prm.snapshot()["parties"] if p["wxid"] == chat)


def records(b, order):
    """The deal's sample-status records as the console names them, the oldest first."""
    return [event_out(e)["name"] for e in reversed(b.prm.store.events(order["deal_id"], limit=60))
            if e["kind"] == "sample_status"]


# ── the Mac: a waybill without a send time ─────────────────────────────────

@pytest.fixture
def node(tmp_path, monkeypatch):
    return FakeNode(tmp_path / "mac", monkeypatch)


@pytest.fixture
def jcfg(node):
    return platforms.config(node.settings(jst_shops={"dy": JST_SHOP_DY, "xhs": JST_SHOP_XHS}, jst_expect_uid=JST_UID,
                                          jst_logistics=["SF", "ZTO"]))


def test_the_mac_keeps_a_label_without_a_send_time_and_counts_it_as_only_printed(node, jcfg):
    """`jst samples` gives the label's waybill and no sendTime (the bot's own order and one of ours by hand): the answer
    keeps the waybill with ``sent_at`` null and counts the package in ``labelled``; checked by the bot it is the same,
    not out, no split; with its sendTime it is out; signed for, every waybill counts."""
    printed = [("中通速递", ZTO, None)]
    node.rules([rule(["--mine"], jst_samples(jst_sample_row(H2, "WAITING_SEND", waybills=printed))),
                rule(["samples"], jst_samples(jst_sample_row(JST_ORDER, "WAITING_SEND", waybills=printed)))])
    out = platforms.sample_statuses(jcfg, [JST_ORDER], sleep=lambda s: None, mine=True)
    checked = platforms.check_sample_result(json.loads(json.dumps(out)), [JST_ORDER])
    for got in (out["orders"][JST_ORDER], out["mine"][H2], checked["orders"][JST_ORDER], checked["mine"][H2]):
        assert got["ships"] == [{"carrier": "中通速递", "waybill": ZTO, "sent_at": None}]
        assert (got["packages"], got["unshipped"], got["labelled"]) == (1, 0, 1)
        assert platforms.sample_ships(got) == ([], got["ships"]) and platforms.sample_split(got) is None
    left = platforms.sample_info(jst_sample_row(JST_ORDER, "WAITING_SEND",
                                                waybills=[("中通速递", ZTO, "2026-11-27 18:05:00")]))
    assert left["labelled"] == 0 and platforms.sample_ships(left) == (left["ships"], [])
    assert left["ships"][0]["sent_at"] == platforms.jst_time("2026-11-27 18:05:00")
    signed = platforms.sample_info(jst_sample_row(JST_ORDER, "SIGNED", waybills=printed))
    assert platforms.sample_ships(signed) == (signed["ships"], [])             # signed for: whole, as ever
    assert platforms.LABEL_WORDS == "已出单号、还没发出"


def test_an_older_workers_answer_goes_by_each_waybills_send_time_and_one_without_any_as_before():
    """A worker from before this (2026-11-06 … 11-27) gives each waybill's ``sent_at`` but no ``labelled``: the bot reads
    the waybills the same way and counts the ones only printed itself (each once); one from before 2026-11-06 (no counts)
    goes by its waybills alone; a ``labelled`` that makes no sense is counted again; a waybill without ``sent_at`` at all
    (no worker of ours answers so) keeps the rule before: it counts as out."""
    both = [{"carrier": "顺丰速运", "waybill": WAYBILL, "sent_at": LEFT}, {"carrier": "中通", "waybill": ZTO, "sent_at": None}]
    value = {"op": "sample_status", "orders": {
        JST_ORDER: {"status": "SENT", "ships": both, "packages": 2, "unshipped": 0},
        "YP2611280000002": {"status": "SENT", "ships": both},
        "YP2611280000003": {"status": "SENT", "ships": [{"carrier": "中通", "waybill": ZTO}]},
        "YP2611280000004": {"status": "SENT", "ships": both, "packages": 2, "unshipped": 0, "labelled": 5},
        "YP2611280000005": {"status": "WAITING_SEND", "ships": both[1:], "packages": 2, "unshipped": 1}}}
    got = platforms.check_sample_result(value, list(value["orders"]))["orders"]
    assert got[JST_ORDER]["labelled"] is None and platforms.sample_split(got[JST_ORDER]) == (1, 2)
    assert got["YP2611280000002"]["packages"] is None and platforms.sample_split(got["YP2611280000002"]) == (1, 2)
    assert got["YP2611280000003"]["ships"] == [{"carrier": "中通", "waybill": ZTO}]
    assert platforms.sample_ships(got["YP2611280000003"]) == (got["YP2611280000003"]["ships"], [])
    assert got["YP2611280000004"]["labelled"] is None and platforms.sample_split(got["YP2611280000004"]) == (1, 2)
    assert platforms.sample_split(got["YP2611280000005"]) is None               # one printed, one without: none left
    assert platforms.sample_ships(got["YP2611280000005"]) == ([], both[1:])


# ── the bot's own orders ───────────────────────────────────────────────────

def test_a_label_only_drafts_nothing_and_the_deal_and_the_progress_table_say_it_is_not_sent(bot, clock):
    """The 11-27 bot order: its label printed in the afternoon (聚水潭 may even say 已发货), no send time — no
    shipment, no shipping notice, nothing to her, no ask for a waybill; the 进度表 shows 「已出单号、还没发出」 with the
    label's waybill, the deal's record says so with the status."""
    bot.prm.store.set_gate("shipping_notice", "auto", clock.now)               # (even a kind that goes out by itself)
    order = made(bot, clock)
    stage = bot.prm.store.deal(order["deal_id"])["stage"]
    round_says(bot, clock, (JST_ORDER, info("WAITING_SEND", WAYBILL, label=True)))
    round_says(bot, clock, (JST_ORDER, info("SENT", WAYBILL, label=True, sent=clock.now)))
    d = bot.prm.store.deal(order["deal_id"])
    assert d["stage"] == stage and bot.prm.store.latest_shipment(d["id"]) is None
    assert shipping_notices(bot) == [] and bot.texts == []
    assert "运单号" not in attention(bot, order)                               # (not 「已发货，但没给运单号」 either)
    kept = bot.prm.store.sample_order(JST_ORDER)
    assert (kept["status"], kept["waybill"], kept["sent_at"]) == ("SENT", "", None)
    assert kept["applied"]["labels"] == [{"carrier": "顺丰速运", "waybill": WAYBILL}]
    sample = deal_out(bot)["sample"]
    assert {k: sample[k] for k in ("status", "status_label", "carrier", "waybill", "sent_at", "label")} == {
        "status": "SENT", "status_label": "已出单号、还没发出", "carrier": "顺丰速运", "waybill": WAYBILL, "sent_at": None,
        "label": True}
    assert records(bot, order) == [f"聚水潭寄样单 {JST_ORDER}：待发货（{WAYBILL} 已出单号、还没发出）",
                                   f"聚水潭寄样单 {JST_ORDER}：已发货（{WAYBILL} 已出单号、还没发出）"]


def test_the_package_leaving_drafts_the_notice_once_with_its_waybill(bot, clock):
    """The label first, then 聚水潭's send time: the waybill goes into her deal then, one shipping notice that waits for
    a person, the 进度表 says 已发货; the same answer again does nothing more."""
    order = made(bot, clock)
    round_says(bot, clock, (JST_ORDER, info("WAITING_SEND", WAYBILL, label=True)))
    assert shipping_notices(bot) == []
    left = clock.now                                                            # (18:00: it left)
    round_says(bot, clock, (JST_ORDER, info("SENT", WAYBILL, sent=left)))
    d = bot.prm.store.deal(order["deal_id"])
    assert d["stage"] == "shipped" and bot.prm.store.latest_shipment(d["id"])["waybill"] == WAYBILL
    [notice] = shipping_notices(bot)
    assert notice["text"] == NOTICE and notice["status"] == "pending" and notice["route"] == "review"
    kept = bot.prm.store.sample_order(JST_ORDER)
    assert kept["sent_at"] == left and "labels" not in kept["applied"]
    sample = deal_out(bot)["sample"]
    assert (sample["status_label"], sample["waybill"], sample["sent_at"]) == ("已发货", WAYBILL, left)
    assert "label" not in sample
    round_says(bot, clock, (JST_ORDER, info("SENT", WAYBILL, sent=left)))
    assert len(shipping_notices(bot)) == 1 and bot.texts == []
    assert bot.prm.decide(notice["id"], "send")["ok"]
    bot.prm.send_approved()
    assert bot.texts == [(CREATOR, NOTICE)]


def test_one_package_left_and_one_only_printed_waits_for_both_then_one_notice_names_both(bot, clock):
    """Two packages, one out, the other's label printed only: like an order sent in part, nothing into her deal and no
    notice; the deal's note names the label as not sent (after the waybill days too); a worker from before says the
    same without ``labelled``; once the second leaves, one notice names both."""
    order = made(bot, clock)
    half = {**info("SENT", WAYBILL, sent=clock.now, more=[("中通", ZTO, None)]), "packages": 2, "unshipped": 0,
            "labelled": 1}
    round_says(bot, clock, (JST_ORDER, half))
    assert shipping_notices(bot) == [] and bot.prm.store.latest_shipment(order["deal_id"]) is None and bot.texts == []
    assert (f"聚水潭寄样单 {JST_ORDER} 拆成了 2 个包裹，先发了 1 个（顺丰速运 {WAYBILL}），中通 {ZTO} 已出单号、还没发出："
            "等全部发出，系统再给达人发货通知") in attention(bot, order)
    assert "有 2 个运单号" not in attention(bot, order)
    assert bot.prm.store.sample_order(JST_ORDER)["applied"]["packages"] == [1, 2]
    assert deal_out(bot)["sample"]["packages"] == {"out": 1, "of": 2}
    round_says(bot, clock, (JST_ORDER, {k: v for k, v in half.items() if k != "labelled"}))   # (a worker from before)
    assert shipping_notices(bot) == [] and "先发了 1 个" in attention(bot, order)
    clock.now += 3 * DAY
    round_says(bot, clock, (JST_ORDER, half))
    assert (f"3 天了只发出 1 个（顺丰速运 {WAYBILL}），另外的还没发出（中通 {ZTO} 已出单号、还没发出）：请到聚水潭寄样管理看一下"
            in attention(bot, order))
    both = {**info("SENT", WAYBILL, sent=half["sent_at"], more=[("中通", ZTO, clock.now)]), "packages": 2,
            "unshipped": 0, "labelled": 0}
    round_says(bot, clock, (JST_ORDER, both))
    [notice] = shipping_notices(bot)
    assert notice["text"] == BOTH and "拆成了" not in attention(bot, order)
    assert "packages" not in deal_out(bot)["sample"]


def test_two_left_and_one_only_printed_names_the_two_in_the_note_once(bot, clock):
    """Three packages, two out, one only printed: the note names the two that left and the label; no 「有 N 个运单号，合作单上
    记的是 …」 (nothing is in her deal yet)."""
    order = made(bot, clock)
    three = {**info("SENT", WAYBILL, sent=clock.now, more=[("圆通", "YT0000000004"), ("中通", ZTO, None)]),
             "packages": 3, "unshipped": 0, "labelled": 1}
    round_says(bot, clock, (JST_ORDER, three))
    said = attention(bot, order)
    assert (f"拆成了 3 个包裹，先发了 2 个（顺丰速运 {WAYBILL}、圆通 YT0000000004），中通 {ZTO} 已出单号、还没发出" in said)
    assert "个运单号" not in said and shipping_notices(bot) == []
    assert deal_out(bot)["sample"]["packages"] == {"out": 2, "of": 3}


def test_signed_for_with_its_labels_only_counts_whole_marks_the_deal_and_drafts_no_notice(bot, clock):
    """聚水潭 says signed for while it shows no send time (as ever: signed for is the whole order): the waybill goes into
    her deal without a notice, 已签收, the 专属佣金 chain starts; nothing says 「还没发出」 any more."""
    order = made(bot, clock)
    round_says(bot, clock, (JST_ORDER, info("WAITING_SEND", WAYBILL, label=True)))
    signed = {**info("SIGNED", WAYBILL, label=True, signed=clock.now, more=[("中通", ZTO, None)]), "packages": 2,
              "unshipped": 0, "labelled": 2}
    round_says(bot, clock, (JST_ORDER, signed))
    d = bot.prm.store.deal(order["deal_id"])
    assert d["stage"] == "delivered" and bot.prm.store.latest_shipment(d["id"])["waybill"] == WAYBILL
    assert shipping_notices(bot) == [] and bot.texts == [] and len(system_jobs(bot)) == 1
    sample = deal_out(bot)["sample"]
    assert (sample["status_label"], sample["waybill"]) == ("已签收", WAYBILL) and "label" not in sample
    assert "已出单号" not in attention(bot, order) and "拆成了" not in attention(bot, order)
    assert "labels" not in bot.prm.store.sample_order(JST_ORDER)["applied"]


def test_a_label_withdrawn_leaves_nothing_and_the_one_that_left_is_the_one_told(bot, clock):
    """2026-11-11: a printed label was withdrawn, another printed later: nothing was ever said to her of the first, the
    进度表 forgets it (back to 待发货), the notice names the waybill that left (only the deal's record keeps what
    聚水潭 said at the time)."""
    order = made(bot, clock)
    round_says(bot, clock, (JST_ORDER, info("WAITING_SEND", "SF0000000777", label=True)))
    assert deal_out(bot)["sample"]["waybill"] == "SF0000000777"
    round_says(bot, clock, (JST_ORDER, info("WAITING_SEND")))                   # withdrawn: no waybill any more
    sample = deal_out(bot)["sample"]
    assert (sample["status_label"], sample["waybill"]) == ("待发货", "") and "label" not in sample
    assert "labels" not in bot.prm.store.sample_order(JST_ORDER)["applied"]
    assert shipping_notices(bot) == [] and bot.prm.store.latest_shipment(order["deal_id"]) is None
    round_says(bot, clock, (JST_ORDER, info("WAITING_SEND", WAYBILL, label=True)))      # another label
    round_says(bot, clock, (JST_ORDER, info("SENT", WAYBILL, sent=clock.now)))          # ... and it left
    [notice] = shipping_notices(bot)
    assert notice["text"] == NOTICE and bot.prm.store.latest_shipment(order["deal_id"])["waybill"] == WAYBILL
    told = json.dumps([shipping_notices(bot), bot.prm.store.deal(order["deal_id"]), bot.texts,
                       bot.prm.store.sample_order(JST_ORDER), deal_out(bot)["sample"]], ensure_ascii=False)
    assert "SF0000000777" not in told
    assert records(bot, order)[0] == f"聚水潭寄样单 {JST_ORDER}：待发货（SF0000000777 已出单号、还没发出）"


def test_her_group_path_drafts_nothing_for_a_label_and_tells_her_group_once_the_package_left(tmp_path):
    """PRM_LOGISTICS_GROUP (the shipping notice goes to her linked group even when she has a private chat): the same rule
    there, a label printed drafts nothing for the group either; once the package left, the one notice goes to the group
    (``meta.reach`` logistics) and nothing to her private chat."""
    from test_group_link import GROUP
    from test_prm_logistics_group import setup as group_setup
    from test_prm_reach_last_spoke import group_then_private, stop

    clock = Clock(time.mktime((2026, 11, 29, 11, 0, 0, 0, 0, -1)))
    b = syncing(group_setup(clock, tmp_path))
    try:
        group_then_private(b)                                        # (her latest line: her private chat)
        verified_order(b.prm)
        b.texts.clear()
        round_says(b, clock, (JST_ORDER, info("SENT", WAYBILL, label=True)))
        assert shipping_notices(b) == [] and b.prm.store.latest_shipment(b.deal_id) is None
        assert deal_out(b)["sample"]["status_label"] == "已出单号、还没发出"
        b.prm.send_approved()
        assert b.texts == []
        round_says(b, clock, (JST_ORDER, info("SENT", WAYBILL, sent=clock.now)))
        [notice] = shipping_notices(b)
        assert (notice["chat_id"], notice["text"], notice["meta"]["reach"]) == (GROUP, NOTICE, "logistics")
        assert b.prm.decide(notice["id"], "send")["ok"]
        b.prm.send_approved()
        assert b.texts == [(GROUP, NOTICE)]
    finally:
        stop(b)


def test_a_label_left_for_days_is_said_as_printed_and_never_asks_for_a_waybill(bot, clock):
    """The reminders still make sense: a label 聚水潭 says sent with no send time asks for no waybill; the waybill days
    after the order was made it is said as printed, not sent; the signature's days count from when it left."""
    order = made(bot, clock)
    round_says(bot, clock, (JST_ORDER, info("SENT", WAYBILL, label=True, sent=clock.now)))
    assert "运单号" not in attention(bot, order) and "还没发" not in attention(bot, order)
    clock.now += 3 * DAY
    round_says(bot, clock, (JST_ORDER, info("SENT", WAYBILL, label=True)))
    said = attention(bot, order)
    assert f"聚水潭寄样单 {JST_ORDER} 建好 3 天了：顺丰速运 {WAYBILL} 已出单号、还没发出，请到聚水潭寄样管理看一下" in said
    assert "没给运单号" not in said and "还没签收" not in said
    left = clock.now
    round_says(bot, clock, (JST_ORDER, info("SENT", WAYBILL, sent=left)))
    assert "已出单号" not in attention(bot, order) and len(shipping_notices(bot)) == 1
    clock.now = left + 10 * DAY
    round_says(bot, clock, (JST_ORDER, info("SENT", WAYBILL, sent=left)))
    assert f"聚水潭寄样单 {JST_ORDER} 发货 10 天了还没签收（顺丰速运 {WAYBILL}）" in attention(bot, order)


# ── our orders made by hand ────────────────────────────────────────────────

def test_ours_made_by_hand_with_a_label_only_wait_and_are_never_a_line_saying_no_waybill(bot, clock):
    """The 11-27 hand-made order: 聚水潭 gave its label's waybill in the morning (and even says 已发货): nothing goes into
    her deal, no notice, no 「待审批」 line, two hours later neither (one said sent with no waybill at all is a line then,
    as ever); when the package leaves, her deal gets the waybill and one notice that waits for a person."""
    a_round(bot, clock, {})                                                     # the first read: nothing yet
    a_round(bot, clock, {H2: ours("WAITING_SEND", ZTO, carrier="中通", label=True), H3: ours("SENT", account="other_daren")})
    a_round(bot, clock, {H2: ours("SENT", ZTO, carrier="中通", label=True), H3: ours("SENT", account="other_daren")},
            advance=HAND_WAYBILL_WAIT_SEC + HOUR)
    row = bot.prm.store.hand_sample(H2)
    assert (row["state"], row["status"], row["waybill"], row["sent_at"]) == ("waiting", "SENT", "", None)
    assert deal(bot)["stage"] == "talk" and hand_notices(bot) == [] and bot.texts == []
    assert [(x["order_no"], "没给运单号" in x["why"]) for x in lines(bot)] == [(H3, True)]
    left = clock.now                                                            # (18:05: it left)
    a_round(bot, clock, {H2: ours("SENT", ZTO, carrier="中通", sent=left)})
    d = deal(bot)
    assert d["stage"] == "shipped" and bot.prm.store.latest_shipment(d["id"])["waybill"] == ZTO
    [notice] = hand_notices(bot)
    assert notice["text"] == f"老师您好～样品已经寄出啦：中通 {ZTO}。签收之后跟我说一声哦～" and notice["status"] == "pending"
    assert (bot.prm.store.hand_sample(H2)["state"], bot.prm.store.hand_sample(H2)["sent_at"]) == ("filled", left)
    bot.prm.tick()
    assert bot.texts == []


def test_ours_by_hand_one_left_one_only_printed_is_a_line_after_the_days_naming_the_label(bot, clock):
    a_round(bot, clock, {})
    half = {**ours("SENT", "SF0000000002", account="other_daren"), "packages": 2, "unshipped": 0, "labelled": 1}
    half["ships"].append({"carrier": "中通", "waybill": ZTO, "sent_at": None})
    a_round(bot, clock, {H3: half})
    assert lines(bot) == [] and hand_notices(bot) == []
    clock.now += 3 * DAY
    a_round(bot, clock, {H3: half})
    [line] = lines(bot)
    assert line["why"].startswith(f"拆成了 2 个包裹，3 天了只发出 1 个（顺丰速运_电商 SF0000000002），另外的还没发出（中通 {ZTO} "
                                  "已出单号、还没发出）：请到聚水潭寄样管理看一下")
    assert line["waybill"] == "SF0000000002" and hand_notices(bot) == []


def test_ours_by_hand_signed_for_with_its_label_only_fills_her_deal_without_a_notice(bot, clock):
    a_round(bot, clock, {})
    a_round(bot, clock, {H2: ours("WAITING_SEND", ZTO, carrier="中通", label=True)})
    a_round(bot, clock, {H2: ours("SIGNED", ZTO, carrier="中通", label=True, signed=clock.now)})
    d = deal(bot)
    assert bot.prm.store.latest_shipment(d["id"])["waybill"] == ZTO and hand_notices(bot) == []
    assert bot.prm.store.hand_sample(H2)["state"] == "filled" and d["stage"] == "shipped"   # (never 已签收 by hand)


# ── what else shows the waybill ────────────────────────────────────────────

def test_the_admins_deal_status_says_the_label_is_printed_not_sent(tmp_path):
    """「合作单 名字」 (PRM_WECHAT_COMMANDS): her sample order with only its label printed is 「已出单号、还没发出」 and the
    label's tail, never 已发货."""
    from test_prm_admin_commands import at, make

    clock = Clock(at(14, 0))
    d = syncing(make(clock, tmp_path))
    try:
        verified_order(d.prm)
        round_says(d, clock, (JST_ORDER, info("SENT", WAYBILL, label=True)))
        assert d.admin("合作单 小美").split("\n")[1] == (f"寄样：寄样单 …{JST_ORDER[-4:]} 已出单号、还没发出"
                                                        f"（顺丰速运 …{WAYBILL[-4:]}）")
        round_says(d, clock, (JST_ORDER, info("SENT", WAYBILL, sent=clock.now)))
        assert d.admin("合作单 小美").split("\n")[1] == (f"寄样：顺丰速运 …{WAYBILL[-4:]} 已寄出；"
                                                        f"寄样单 …{JST_ORDER[-4:]} 已发货")
    finally:
        d.stop()


def test_the_drafting_mac_reads_a_label_only_as_not_sent(worker):  # noqa: F811
    """<sample_status> (the Mac's drafting context): a waybill without a send time is 「已出单号、还没发出」, never a
    time it went out; one package out and one only printed is 「已发出 1 个」; signed for, no such words."""
    dc = worker.draft_context
    assert dc.LABEL_WORDS == platforms.LABEL_WORDS

    def block(row):
        entry = dc.order_entry(worker.platforms, row)
        return dc.sample_block({"ok": True, "orders": [entry], "at": time.time(), "listed": True})

    text = block(jst_sample_row(JST_ORDER, "WAITING_SEND", waybills=[("中通快递", ZTO, None)]))
    assert f"中通快递 {ZTO}（已出单号、还没发出）" in text and "拆成" not in text
    sent = "2026-11-27 18:00:00"
    text = block(jst_sample_row(JST_ORDER, "SENT", waybills=[("顺丰速运", WAYBILL, sent), ("中通快递", ZTO, None)]))
    assert "拆成 2 个包裹，已发出 1 个，其余的仓库还在安排" in text
    assert f"顺丰速运 {WAYBILL}（{dc._when(platforms.jst_time(sent))} 发出）；中通快递 {ZTO}（已出单号、还没发出）" in text
    text = block(jst_sample_row(JST_ORDER, "SIGNED", waybills=[("中通快递", ZTO, None)], sign_time="2026-11-28 10:00:00"))
    assert "已出单号" not in text and f"中通快递 {ZTO}" in text
