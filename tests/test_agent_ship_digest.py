"""Simulated ERP notices through the real proposal and approval paths."""
import pytest

from src.agent import ships, words
from test_agent_autonomy import NIGHT
from test_agent_daily import enable
from test_agent_delegation import d
from test_agent_p10_ships_fast import GROUP, HER, NO2, items, link_her, sent

ONE, TWO = "SF0000000011", "SF0000000022"
ZTO = "73000000000001"


def parcels():
    return [sent(("SF", ONE), hats=(3, 2, 1)),
            dict(sent(("顺丰", TWO), hats=(4, 1, 3)), order_no=NO2)]


def dispatch(d, batch):
    d.w._ships_polled(batch, "")
    d.w._ships_dispatch()
    assert not d.w.state["ships_pending"]


@pytest.mark.parametrize("ref,hats,expected", [
    (GROUP, None, f"老师，快递单号出来了：中通 {ZTO}"),
    (GROUP, (2, 1, 1), f"老师，是分批发出的哈～这次发出的是：中通 {ZTO}，还剩 1 顶在安排～"),
    (HER, (2, 1, 1), f"老师，是分批发出的哈～这次发出的是：中通 {ZTO}，其余的仓库在安排～"),
], ids=["full", "split", "private"])
def test_daily_zto_express_notice(d, ref, hats, expected):
    link_her(d, ref)
    enable(d)
    dispatch(d, [sent(("中通速递", ZTO), hats=hats)])
    item, = items(d)
    assert item["payload"]["verified_waybill"] and item["state"] == "done"
    assert d.relay.sends_to(ref) == [expected]


def test_zto_aliases_share_one_waybill_in_digest(d):
    link_her(d, GROUP)
    enable(d)
    dispatch(d, [sent(("中通速递", ZTO)), dict(sent(("ZTO", ZTO), ("SF", TWO)), order_no=NO2)])
    assert d.relay.sends_to(GROUP) == [f"老师，这次寄出的快递单号发您啦～\n中通 {ZTO}\n顺丰 {TWO}"]


@pytest.mark.parametrize("carrier,automatic", [("中通速递", False), ("中通速递专线", True)])
def test_zto_still_requires_daily_grant_and_known_carrier(d, carrier, automatic):
    link_her(d, GROUP)
    if automatic:
        enable(d)
    dispatch(d, [sent((carrier, ZTO))])
    item, = items(d)
    assert item["state"] == "proposed" and not d.relay.sends_to(GROUP)


def test_zto_previews_keep_urls_intact():
    url = "https://example.org/中通速递"
    assert words.public_courier(f"中通速递 {ZTO} {url}") == f"中通 {ZTO} {url}"


@pytest.mark.parametrize("ref", [GROUP, HER])
@pytest.mark.parametrize("automatic", [True, False])
def test_same_destination_one_message_and_one_approval(d, ref, automatic):
    link_her(d, ref)
    if automatic:
        enable(d)
    dispatch(d, parcels())
    item, = items(d)
    assert item["payload"]["verified_waybill"]
    text, = item["payload"]["messages"]
    assert text == f"老师，这次寄出的快递单号发您啦～\n顺丰 {ONE}\n顺丰 {TWO}\n其余的还在安排中～"
    if not automatic:
        assert item["state"] == "proposed" and not d.relay.sends_to(ref)
        enable(d)
        assert not d.relay.sends_to(ref)
        d.operator_says("执行 5001")
    assert d.relay.sends_to(ref) == [text]
    assert not d.relay.sends_to(HER if ref == GROUP else GROUP)


@pytest.mark.parametrize("n", [1, 2])
def test_daily_does_not_process_already_queued_parcels(d, n):
    link_her(d, GROUP)
    d.w._ships_polled(parcels()[:n], "")
    assert d.w._set_daily(True, lambda: True)
    d.w._ships_dispatch()
    assert [i["state"] for i in items(d)] == ["proposed"]
    assert not d.relay.sends_to(GROUP)


def test_batch_skips_previously_notified_numbers_and_deduplicates(d):
    enable(d)
    link_her(d, GROUP)
    first, second = parcels()
    d.relay.say(GROUP, "顺丰 " + ONE, who="me", at=int(d.clock()))
    dispatch(d, [first, second, dict(second, order_no="YP000000003")])
    text, = d.relay.sends_to(GROUP)
    assert ONE not in text and text.count(TWO) == 1


def test_poll_already_in_flight_at_grant_stays_manual(d):
    link_her(d, GROUP)
    before = d.w._daily
    enable(d)
    d.w._ships_polled(parcels(), "", before)
    d.w._ships_dispatch()
    assert not d.w._before_daily
    assert [i["state"] for i in items(d)] == ["proposed"]
    assert not d.relay.sends_to(GROUP)


def test_two_orders_one_waybill_shown_once(d):
    link_her(d, GROUP)
    enable(d)
    a, b = parcels()
    b["parcels"][0]["waybill"] = ONE
    dispatch(d, [a, b])
    text, = d.relay.sends_to(GROUP)
    assert text.count(ONE) == 1 and TWO not in text


def test_wrong_chat_returned_never_enters_batch(d, monkeypatch):
    enable(d)
    link_her(d, GROUP)
    monkeypatch.setattr(d.w.relay, "chat", lambda *a: {"chat": {"ref": HER, "kind": "private"}, "lines": []})
    dispatch(d, parcels())
    assert not items(d) and not d.relay.sends_to(GROUP)


def test_one_order_seen_waybill_does_not_suppress_new_parcel(d):
    enable(d)
    link_her(d, GROUP)
    d.relay.say(GROUP, "顺丰 " + ONE, who="me", at=int(d.clock()))
    dispatch(d, [sent(("SF", ONE), ("SF", TWO))])
    assert d.relay.sends_to(GROUP) == ["老师，快递单号出来了：顺丰 " + TWO]


@pytest.mark.parametrize("bad", [{"sent_hats": 3}, {"parcels": [{"courier": "中通", "waybill": ONE}]},
                                 {"parcels": [{"courier": "", "waybill": TWO}]}])
def test_conflict_never_downgrades_to_multiple_auto_sends(d, bad):
    enable(d)
    link_her(d, GROUP)
    first, second = parcels()
    dispatch(d, [first, dict(second, **bad)])
    assert not d.relay.sends_to(GROUP) and not items(d)
    assert any("未能合并核实" in t for t in d.told())


@pytest.mark.parametrize("different", [{"account": "other"}, {"platform": "XHS"}, {"account": "…0001"},
                                      {"account": ""}, {"kind": "signed"}, {"kind": "changed"}])
def test_never_join_by_nickname_or_order_suffix(different):
    a, b = parcels()
    assert len(ships.dispatch_groups([a, dict(b, **different)])) == 2


def test_ignored_order_is_not_part_of_a_digest(d):
    enable(d)
    link_her(d, GROUP)
    d.w.state["ignored_orders"][NO2] = d.clock()
    dispatch(d, parcels())
    text, = d.relay.sends_to(GROUP)
    assert ONE in text and TWO not in text


def test_revoke_during_chat_check_holds_whole_message(d, monkeypatch):
    enable(d)
    link_her(d, GROUP)
    chat = d.w.relay.chat

    def close(ref, *args, **kwargs):
        if ref == GROUP and d.w._daily:
            d.w._set_daily(False, lambda: True)
        return chat(ref, *args, **kwargs)

    monkeypatch.setattr(d.w.relay, "chat", close)
    dispatch(d, parcels())
    assert [i["state"] for i in items(d)] == ["proposed"]
    assert not d.relay.sends_to(GROUP)


def test_extra_note_is_attached_once_and_requires_approval(d):
    from test_agent_p11_dossier import her_with_a_note, note_of, WORDS
    enable(d)
    cid = her_with_a_note(d, GROUP)
    dispatch(d, parcels())
    item, = items(d)
    body, note = item["payload"]["messages"]
    assert ONE in body and TWO in body and note == WORDS and note_of(d, cid) is None
    assert item["state"] == "proposed" and not d.relay.sends_to(GROUP)


@pytest.mark.parametrize("revoke", [False, True])
def test_quiet_hours_defer_one_message_bound_to_the_original_grant(d, revoke):
    link_her(d, GROUP)
    enable(d)
    d.at(NIGHT)
    dispatch(d, parcels())
    row, = d.schedule()
    assert not d.relay.sends_to(GROUP)
    if revoke:
        assert d.w._set_daily(False, lambda: True)
        assert d.w._set_daily(True, lambda: True)
    d.at(row["deliver_at"] + 1)
    d.step()
    if revoke:
        assert not d.relay.sends_to(GROUP)
    else:
        text, = d.relay.sends_to(GROUP)
        assert ONE in text and TWO in text


def test_different_creators_never_share_a_digest(d):
    from src.agent.dossier import Dossiers
    link_her(d, GROUP)
    store = Dossiers(d.settings.agent_home / "dossiers.db")
    cid = store.create("另一位测试达人")
    store.add_fact(cid, "dy_no", "another_account", source="测试", who="店主", state="confirmed")
    store.link_chat(cid, HER, d.relay.chats[HER]["name"], "private")
    store.close()
    enable(d)
    a, b = parcels()
    third = dict(sent(("中通", "ZT0000000033")), order_no="YP000000003", account="another_account")
    dispatch(d, [a, third, b])
    text, = d.relay.sends_to(GROUP)
    assert ONE in text and TWO in text and "ZT0000000033" not in text
    assert d.relay.sends_to(HER) == ["老师，快递单号出来了：中通 ZT0000000033"]


def test_same_poll_does_not_dispatch_twice_with_busy_workers(tmp_path, monkeypatch):
    import threading
    from test_agent_p10_races import SlowERP, threaded, wait_until
    from test_agent_watch_ships import out, waiting
    from test_agent_ships import printed

    erp = SlowERP(printed(waiting(), waiting(NO2, wb=TWO)), printed(out(), out(NO2, wb=TWO)))
    door = threaded(tmp_path, monkeypatch, erp, bg_workers=2)
    entered, release = threading.Event(), threading.Event()
    try:
        link_her(door, GROUP)
        original = door.w.relay.chat

        def hold(ref, *args, **kwargs):
            if ref == GROUP:
                entered.set()
                assert release.wait(10)
            return original(ref, *args, **kwargs)

        monkeypatch.setattr(door.w.relay, "chat", hold)
        door.step()
        wait_until(lambda: not door.w._polls)
        door.step(20*60)
        wait_until(lambda: not door.w._polls)
        door.step()
        assert entered.wait(5)
        door.step()
        assert len(door.w._in_flight_ships) == 1
        release.set()
        wait_until(lambda: not door.w._futures and not door.w.state["ships_pending"])
        item, = items(door)
        text, = item["payload"]["messages"]
        assert "ZT0000000011" in text and TWO in text
    finally:
        release.set()
        door.w.shutdown()
        door.stop()
