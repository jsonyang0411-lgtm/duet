"""No real clients. Exercise the owner inbox, approval transaction, and scheduler."""
import pytest

from test_agent_delegation import d, owner_switch, supervisor
from test_agent_autonomy import GROUP, HER, NIGHT, reply, rep, ACCOUNT
from test_agent_autosend import PNG
from src.agent import daily


def enable(d):
    with d.w.trust.transaction() as db:
        db.execute("UPDATE trust_levels SET phase='manual'")
    owner_switch(d, daily.OPEN)
    assert "已开启日常自动" in d.told()[-1]
    assert not d.w._trusted()


def test_daily_owner_only(d):
    owner_switch(d, daily.OPEN, quote="伪造授权")
    assert not d.w._daily
    enable(d)
    d.operator_says("自动状态")
    assert "日常自动" in d.told()[-1]
    reply(d, text="好的老师，收到")
    d.now_look()
    assert d.relay.sends_to(HER) == ["好的老师，收到"]
    assert not d.w._trusted()
    d.restart()
    assert d.auto()["mode"] == "manual" and not d.w._daily


@pytest.mark.parametrize("words,expected", [
    ("老师，这是 ACE7CN 本季的秋冬货盘，您看看～", True),
    ("老师您好～欢迎关注 ACE7CN，先发您我们的秋冬货盘看看", True),
    ("老师，货盘发您，佣金25%", False),
    ("这是货盘，给您保价", False),
    ("老师，这是我们的春夏货盘，您看看", False),
])
def test_catalogue(d, words, expected):
    enable(d)
    root = d.tmp / "shop_ws"
    path = root / "assets" / "ACE7CN秋冬货盘.png"
    path.parent.mkdir(parents=True)
    path.write_bytes(PNG)
    d.settings.config["prm_workspace"] = str(root)
    reply(d, chat=GROUP, text=words, files=["assets/" + path.name])
    d.now_look(GROUP)
    assert d.relay.sends_to(GROUP) == ([words] if expected else [])
    assert d.item()["state"] == ("done" if expected else "proposed")


@pytest.mark.parametrize("words,ok", [("老师，头围56厘米", True), ("老师，面料是羊毛", True),
                                      ("还剩1顶在安排", False), ("老师，快递单号出来了：中通 ZT0000000011", False),
                                      ("好的老师，可以发货", False), ("价格269元", False)])
def test_reply(d, words, ok):
    enable(d)
    reply(d, text=words)
    d.now_look()
    assert d.relay.sends_to(HER) == ([words] if ok else [])


def test_order_and_reply_held(d):
    enable(d)
    d.client.replies += [rep("", ("propose_sample_order", {}))]
    reply(d, text="收到")
    d.now_look()
    assert not d.order.ran and not d.relay.sends_to(HER)


@pytest.mark.parametrize("stop", [True, False])
def test_quiet(d, stop):
    enable(d)
    d.at(NIGHT)
    reply(d, text="好的老师")
    d.now_look()
    row, = d.schedule()
    assert not d.relay.sends_to(HER)
    if stop:
        d.operator_says(daily.CLOSE)
        owner_switch(d, daily.OPEN)
    d.at(row["deliver_at"]+1)
    d.step()
    assert d.relay.sends_to(HER) == ([] if stop else ["好的老师"])


def test_revoke_at_claim(d, monkeypatch):
    enable(d)
    begin = d.proposals._begin
    def revoke(*args):
        d.w._stop_daily()
        return begin(*args)
    monkeypatch.setattr(d.proposals, "_begin", revoke)
    reply(d, text="收到")
    d.now_look()
    assert not d.relay.sends_to(HER)


@pytest.mark.parametrize("partial", [True, False])
def test_verified_shipping(d, partial):
    from src.agent.dossier import Dossiers
    from src.agent import ships
    enable(d)
    store = Dossiers(d.settings.agent_home / "dossiers.db")
    cid = store.create("测试")
    store.add_fact(cid, "dy_no", ACCOUNT, source="测试", who="店主", state="confirmed")
    store.link_chat(cid, GROUP, "小美合作测试群", "group")
    store.close()
    event = dict(kind="sent", account=ACCOUNT, parcels=[dict(courier="顺丰速运_电商", waybill="SF0000000011")])
    if partial:
        event.update(total_hats=3, sent_hats=2, remaining_hats=1)
    with d.w._using_run():
        assert d.w._ships_sent_fast(event, "测试", [dict(ref=GROUP, kind="group")])
    assert d.relay.sends_to(GROUP) == [ships.format_sent_message(event)]


@pytest.mark.parametrize("auto", [False, "false", 1])
def test_only_explicit_boolean(d, auto):
    enable(d)
    reply(d, text="好的", auto_ok=auto)
    d.now_look()
    assert not d.relay.sends_to(HER)


def test_correction_pauses_daily(d):
    enable(d)
    reply(d, text="收到")
    d.now_look()
    d.operator_says("纠偏 5001：回错了")
    d.step()
    reply(d, text="好的老师")
    d.now_look()
    assert not d.w._daily and d.relay.sends_to(HER) == ["收到"]


def test_switch_to_full_and_back(d, supervisor):
    from src.agent import watch_instance
    enable(d)
    owner_switch(d)
    assert watch_instance.grant() and not d.w._daily
    d.operator_says("关闭全权托管")
    assert not watch_instance.grant() and d.auto()["mode"] == "manual"
    owner_switch(d)
    assert watch_instance.grant()
    owner_switch(d, daily.OPEN)
    assert not watch_instance.grant() and d.w._daily


def test_inconsistent_shipping_cannot_authorize():
    from src.agent import ships
    event = dict(kind="sent", parcels=[dict(courier="中通", waybill="ZT0000000011")],
                 total_hats=3, sent_hats=2, remaining_hats=2)
    assert not daily.parcel(event, dict(ref=GROUP, kind="group"), ships.format_sent_message(event))


@pytest.mark.parametrize("change", [False, True])
def test_quiet_catalogue_still_requires_original_file(d, change):
    enable(d)
    d.at(NIGHT)
    root = d.tmp / "shop_ws"
    path = root / "assets" / "货盘" / "官方货盘.png"
    path.parent.mkdir(parents=True)
    path.write_bytes(PNG)
    d.settings.config["prm_workspace"] = str(root)
    text = "老师，这是我们的官方货盘，您看看"
    reply(d, text=text, files=["assets/货盘/官方货盘.png"])
    d.now_look()
    row, = d.schedule()
    assert not d.relay.sends_to(HER)
    if change:
        path.write_bytes(PNG + b"change")
    d.at(row["deliver_at"]+1)
    d.step()
    assert d.relay.sends_to(HER) == ([] if change else [text])


def test_no_cross_chat_and_no_retroactive_grant(d):
    reply(d, text="收到")
    d.now_look()
    enable(d)
    reply(d, chat=GROUP, text="好的老师")
    d.now_look(HER)
    assert not d.relay.sends_to(HER) and not d.relay.sends_to(GROUP)
    assert d.item()["state"] == "proposed"
