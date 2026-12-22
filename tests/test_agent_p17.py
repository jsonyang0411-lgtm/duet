"""Offline P17 integration: local ledgers, simulated CLI results and loopback relay only."""
import json
import threading
from datetime import datetime
from types import SimpleNamespace

import pytest

from agent_wechat_support import ADMIN, HER, GROUP
from test_agent_autonomy import order, full
from test_agent_watch import Door
from src.agent import autonomy, briefing, courier, pipeline as P, pipeline_reads as R, settings, selfcheck
from src.agent.pipeline_worker import TRY, BACK

ACCOUNT = "test_creator_01"
CODE = "T100-RED-M"
NOW = datetime(2026, 12, 18, 10).timestamp()
ZERO = dict(netAmount=0, amount=0, orders=0, commission=0)


class FakeReads:
    sales_data = ZERO
    issues = ()
    returned = ()

    def returns(self):
        return self.returned

    def sales(self, row):
        if self.sales_data is None:
            raise ValueError()
        return self.sales_data

    def check(self, row, uid):
        return self.issues

    def threshold(self, platform):
        return 50000


@pytest.fixture
def d(tmp_path, monkeypatch):
    door = Door(tmp_path, monkeypatch, begin=False)
    door.settings.pipeline = settings.pipeline_config({"enabled": True})
    door.clock.t = NOW
    door.begin()
    try:
        door.p = door.w.pipeline
        assert door.p, door.logs
        door.p.reads = FakeReads()
        door.book = door.p.deals
        store = door.book.store
        door.cid = store.create("测试达人")
        store.add_fact(door.cid, "dy_no", ACCOUNT, state="confirmed", source="测试", who="店主")
        store.link_chat(door.cid, HER, "测试达人")
        yield door
    finally:
        door.w.shutdown()
        door.stop()


def ship(d, no="YP00001", status="SIGNED", **overrides):
    data = dict(no=no, status=status, platform="DY", account=ACCOUNT, codes=[CODE], signed_at=NOW, nickname="测试达人")
    data.update(overrides)
    with d.book.db:
        d.book.ship(data)
    return d.book.rows("1 ORDER BY d.id DESC")[0]


def after(d, hours):
    d.clock.advance(hours * 3600)
    d.p.run()
    d.w._flush()


@pytest.mark.parametrize("section", [None, {"morning_at": "25:00"}, {"enabled": 1}, {"cooldown_hours": 0},
                                     {"daily_limit": True}, {"poll_sec": 0}, {"morning_at": "22:00"},
                                     {"try_followup_hours": 75}, {"bogus": True}, {"list_hours": None}])
def test_invalid_settings(section):
    with pytest.raises(settings.SettingsError):
        settings.pipeline_config(section)


def test_settings_load(tmp_path, monkeypatch):
    monkeypatch.setenv("CLAUDE_RELAY_HOME", str(tmp_path))
    (tmp_path / "config.json").write_text("{}")
    assert settings.load().pipeline["enabled"] is False
    (tmp_path / "config.json").write_text(json.dumps({"agent": {"pipeline": {"enabled": True, "morning_at": "8:30"}}}))
    assert settings.load().pipeline["morning_at"] == "08:30"


@pytest.mark.parametrize("text,expected", [("明晚八点开播", "2026-12-19"), ("后天直播", "2026-12-20"),
                                          ("排期12月24日", "2026-12-24"), ("12/25直播", "2026-12-25"),
                                          ("明天不开播", ""), ("明天开播吗", ""), ("可能明晚直播", ""),
                                          ("12月40日开播", ""), ("今天或明天开播", ""), ("今天收到了", "")])
def test_schedule(text, expected):
    assert P.schedule(text, NOW) == expected


def test_site_ships_chat_and_no_regression(d):
    d.w._sites_polled([dict(id=7, platform="dy", account=ACCOUNT, items=[dict(sku=CODE)], receiver={"name": "不入库"})], "")
    d.p.run(False)
    assert d.book.get(1)["stage"] == "selecting"
    d.clock.advance(1)
    assert ship(d, status="INIT")["stage"] == "sampling"
    assert ship(d, status="SENT")["stage"] == "in_transit"
    d.w.ships = SimpleNamespace(latest=[dict(no="YP00001", status="SIGNED", signed_at=NOW+1, platform="DY",
                                            account=ACCOUNT, nickname="测试达人", codes=[CODE])])
    d.w._ships_polled([], "")
    d.p.run(False)
    assert d.book.get(1)["stage"] == "trying"
    assert d.book.get(1)["next_action_at"] == NOW + 1 + 48 * P.HOUR
    d.relay.say(HER, "明晚八点开播", at=NOW)
    d.p.events.put(("chat", HER))
    d.p.run(False)
    assert d.book.get(1)["live_date"] == "2026-12-19"
    assert ship(d, status="SENT")["stage"] == "scheduled"
    assert len(d.book.rows()) == 1
    assert "不入库" not in str(d.book.rows())


def test_schedule_and_alert_only_once_and_new_result(d):
    ship(d)
    d.p.reply("排期", (1, "2026-12-20"))
    d.p.reads.issues = ["库存不足"]
    after(d, 0)
    after(d, 6)
    assert sum("播前修复草稿" in m for m in d.told()) == 1
    assert d.book.get(1)["stage"] == "scheduled"
    d.p.reads.issues = []
    after(d, 6)
    assert d.book.get(1)["stage"] == "pre_live_ready"
    d.p.reply("取消排期", (1, ""))
    assert d.book.get(1)["stage"] == "trying"
    assert not d.relay.sends_to(HER)


def test_only_known_accounts_and_no_backfill(d):
    with d.book.db:
        for account in ["…r_01", "unknown", ACCOUNT]:
            d.book.ship(dict(account=account, platform="DY", no="YP1", status="SIGNED", signed_at=NOW-7*P.DAY))
    assert not d.book.rows()


def test_trial_requires_approval_and_persists(d):
    ship(d)
    after(d, 47)
    assert not d.proposals.waiting()
    after(d, 1)
    assert d.item()["payload"]["auto_ok"] is False
    assert not d.relay.sends_to(HER)
    d.operator_says("执行 5001")
    assert d.relay.sends_to(HER) == [TRY], d.told()
    d.w.shutdown()
    d.restart()
    d.p = d.w.pipeline
    d.p.reads = FakeReads()
    after(d, 2)
    assert not d.proposals.waiting() and d.p.deals.get(1)["tried"]


def test_reply_while_pending_blocks_approval(d):
    ship(d)
    after(d, 48)
    d.relay.say(HER, "已经寄回了", at=d.clock())
    d.operator_says("执行 5001")
    assert not d.relay.sends_to(HER)
    assert d.item()["state"] == "stale"


@pytest.mark.parametrize("case", ["progress", "return", "quiet", "ambiguous", "ignored", "link", "late", "unavailable"])
def test_no_nudge(d, case):
    ship(d)
    hours = 48
    if case == "progress":
        d.relay.say(HER, "明天直播", at=NOW+100)
    if case == "return":
        d.p.reads.returned = [(ACCOUNT, NOW+10)]
    if case == "quiet":
        hours = 62
    if case == "ambiguous":
        d.book.store.link_chat(d.book.store.create("另一个达人"), HER, "共用的群")
    if case == "ignored":
        d.w.state["ignored_orders"]["0001"] = NOW
    if case == "link":
        d.relay.say(HER, "专属链接建好了", who="me", at=NOW+300)
    if case == "late":
        hours = 73
    if case == "unavailable":
        d.p.reads.returned = None
    after(d, hours)
    assert not d.proposals.waiting() and not d.relay.sends_to(HER)
    if case == "return":
        assert d.book.get(1)["stage"] == "returning"


def test_return_list_not_a_send_and_repeat_block(d):
    ship(d)
    after(d, 14*24)
    assert any("催退 1" in m for m in d.told()), d.logs
    d.operator_says("催退 1、1")
    d.p.run(False)
    assert d.item()["payload"]["messages"] == [BACK]
    assert len(d.proposals.waiting()) == 1 and not d.relay.sends_to(HER)
    d.p.reply("催退", [1])
    assert len(d.proposals.waiting()) == 1
    d.operator_says("执行 5001")
    assert d.relay.sends_to(HER) == [BACK]


@pytest.mark.parametrize("case", ["sale", "refund", "expired", "schedule", "returned", "unknown"])
def test_no_false_or_stale_return(d, case):
    ship(d)
    if case == "refund":
        d.p.reads.sales_data = dict(ZERO, orders=2)
    if case == "unknown":
        d.p.reads.sales_data = None
    after(d, 14*24)
    if case == "sale":
        d.p.reads.sales_data = dict(ZERO, netAmount=500)
    elif case == "expired":
        d.clock.advance(P.DAY)
    elif case == "schedule":
        d.p.reply("排期", (1, P.day(d.clock())))
    elif case == "returned":
        d.p.reads.returned = [(ACCOUNT, d.clock())]
    d.p.reply("催退", [1])
    assert not d.proposals.waiting()


def test_risk_overrides_graduated_unit(d):
    ship(d)
    ship(d, no="YP00002")
    it = order(d.settings)
    it["payload"]["creator"] = ACCOUNT
    opts = dict(trusted={"order.sample_std"})
    assert autonomy.evaluate_bundle(d.settings, full(), [it], **opts).reason == "owner_only"
    after(d, 15*24)
    verdict = autonomy.evaluate_bundle(d.settings, full(), [it], **opts)
    assert verdict.reason == "sample_risk" and verdict.level == "L2"
    assert not autonomy.unit_of(d.settings, it)
    d.p.reply("解除风险", (1, ""))
    assert not autonomy.unit_of(d.settings, it)
    assert autonomy.evaluate_bundle(d.settings, full(), [it], **opts).reason == "owner_only"


def test_review_and_tier_needs_owner(d):
    ship(d)
    d.p.reply("下播", (1, ""))
    d.p.reads.sales_data = dict(ZERO, netAmount=52000, orders=100, commission=9000)
    after(d, 47)
    assert not d.book.get(1)["reviewed_at"]
    after(d, 1)
    assert d.book.get(1)["tag"] == "建议核心"
    assert not courier.vip_reason(d.settings, ACCOUNT)
    d.p.reply("确认核心", (1, ""))
    assert "确认核心" in courier.vip_reason(d.settings, ACCOUNT)
    d.p.reply("复盘", (1, "2500 200"))
    assert "12.50" in d.p.roi(d.book.get(1))
    assert d.book.get(1)["net"] == 52000
    d.p.reply("取消核心", (1, ""))
    assert not courier.vip_reason(d.settings, ACCOUNT)


def test_reports_once_after_quiet_and_no_invented_net(d):
    ship(d)
    d.p.reply("下播", (1, ""))
    after(d, 0)
    after(d, 1)
    after(d, 10)
    after(d, 0)
    assert sum("早报" in m for m in d.told()) == sum("晚报" in m for m in d.told()) == 1
    d.clock.advance(P.DAY)
    assert "待补场次数据" in d.p.report("evening")
    d.p.reply("复盘", (1, "3200 500"))
    text = briefing.render(d.book, "evening", dict(day=P.day(d.clock()), done=3, cards=1))
    assert "75%" in text and "3,200" in text


def test_quiet_and_budget(d):
    ship(d)
    d.p.cfg.update(morning_at="07:00")
    d.clock.t = datetime(2026,12,19,7,30).timestamp()
    after(d, 0)
    assert not d.told()
    after(d, 1)
    assert "早报" in d.told()[-1]
    d.p.cfg.update(daily_limit=2)
    with d.book.db:
        assert d.p.notice("a", "try", 1)
        assert not d.p.notice("b", "return", 1)
        assert d.p.notice("b", "return", 2)
        assert not d.p.notice("c", "try", 3)


def test_worker_never_uses_chat_pool(d):
    ship(d)
    d.p.reply("排期", (1, P.day(NOW)))
    started, release = threading.Event(), threading.Event()
    def slow(*_):
        started.set()
        release.wait(3)
        return []
    d.p.reads.check = slow
    d.step()
    try:
        assert started.wait(2)
        assert d.w._chat_executor is None and not d.w._in_flight
        d.operator_says("信任状态")
        assert any("L2" in t for t in d.told())
    finally:
        release.set()
        d.p.future.result(3)


def test_handcard_by_real_hash(d):
    folder = d.settings.workspace / "outbox" / "手卡-20261218-1"
    folder.mkdir(parents=True)
    pic = folder / "product.png"
    pic.write_bytes(b"test")
    assert selfcheck.record_handcards(d.settings, folder, [pic], True, [{"item_id": "1234"}])
    import hashlib
    file = {"path": str(pic.relative_to(d.settings.workspace)), "sha256": hashlib.sha256(b"test").hexdigest()}
    assert selfcheck.handcard_item(d.settings, file) == "1234"
    assert not selfcheck.handcard_item(d.settings, dict(file, sha256="x"))


def test_dy_live_read(d, monkeypatch):
    from contextlib import nullcontext
    row = ship(d)
    monkeypatch.setattr(R.sample_site, "load_map", lambda home: {})
    data = {}
    monkeypatch.setattr(R, "StockCLI", lambda *a: SimpleNamespace(lock=lambda n: nullcontext(),
                                                               dy_links=lambda creator: data))
    reader = R.Reads(d.settings)
    assert "无在售" in "".join(reader.check(row, "1234567"))
    data["link"] = dict(productId="1234", skus=[dict(code=CODE, sale=0)])
    assert "可售 0" in "".join(reader.check(row, "1234567"))
    data["link"]["skus"][0]["sale"] = 20
    assert "手卡" in "".join(reader.check(row, "1234567"))
    row["cards"] = '["1234"]'
    assert reader.check(row, "1234567") == []


def test_xhs_live_check(d, monkeypatch):
    reader = R.Reads(d.settings)
    row = dict(ship(d), platform="xhs", cards='["abc"]')
    monkeypatch.setattr(R.sample_site, "load_map", lambda home: {"xhs:"+CODE: {"item_id": "abc"}})
    plan = dict(group=dict(groupId="group", status=2, hasInviteCode=False), items=[dict(item_id="abc")])
    data = {"xhs.find_buyer": dict(matches=1, buyers=[dict(user_id="buyer")]),
            "xhs.plans": dict(complete=True, her_plans=[dict(group_id="group", status=2)]), "xhs.plan": plan}
    monkeypatch.setattr(R.platform_tools, "_read", lambda ctx, args: SimpleNamespace(error=False, text=json.dumps(data[args["view"]])))
    monkeypatch.setattr(reader, "_read", lambda *a: dict(complete=True, skus=[
        dict(erpCode=CODE, itemId="abc", buyable=True, baseStockInfos=[dict(stock=2)])]))
    assert "口令" in "".join(reader.check(row, ""))
    plan["group"]["hasInviteCode"] = True
    assert not reader.check(row, "")
    data["xhs.plans"]["complete"] = False
    assert "未读全" in "".join(reader.check(row, ""))


def test_sales_missing_or_partial_is_not_zero(d, monkeypatch):
    reader = R.Reads(d.settings)
    row = ship(d)
    data = dict(platform="DY", rows=[])
    monkeypatch.setattr(reader, "_read", lambda *a: data)
    with pytest.raises(ValueError):
        reader.sales(row)
    data["rows"].append(dict(platformNo=ACCOUNT, coop30d=ZERO))
    assert reader.sales(row) == ZERO
    data["hasNext"] = True
    with pytest.raises(ValueError):
        reader.sales(row)


def test_chat_cycles_and_replay(d):
    def say(text):
        d.relay.say(HER, text, at=d.clock())
        with d.book.db:
            d.book.chat(HER, d.relay.lines[HER])
        d.clock.advance(2)
        return d.book.rows("1 ORDER BY d.id DESC")[0]
    assert say("老师想合作")["stage"] == "lead"
    assert say("选款")["stage"] == "selecting"
    assert say("明天直播")["stage"] == "scheduled"
    assert not say("明天直播取消了")["live_date"]
    assert say("今天直播")["live_date"] == "2026-12-18"
    assert say("刚下播了")["stage"] == "live_done"
    assert say("明天开播")["id"] == 2
    assert say("样品已寄回了")["stage"] == "returning"
    assert len(d.book.rows()) == 2


def test_verified_receipts_and_scheduled_evidence(d, monkeypatch):
    from src.agent.scheduler import OPERATOR_SCHEDULE
    def receipt(kind, payload, record, state="done"):
        d.proposals._q("INSERT INTO items(bundle,n,kind,title,lines,payload,run,images,digest,targets,state,record,"
                       "previewed_at,created_at,updated_at) VALUES(1,?,?,'','[]',?,'{}','[]','','[]',?,?,0,0,?)",
                       int(d.clock()), kind, json.dumps(payload), state, json.dumps(record), d.clock())
        d.clock.advance(1)
        d.book.receipts()
    order_payload = dict(action="jst.sample_order", creator=ACCOUNT)
    receipt("order", order_payload, {"made": {"寄样单号": "YP111111"}}, "unknown")
    assert not d.book.rows()
    receipt("order", order_payload, {"made": {"寄样单号": "YP111111"}})
    assert d.book.get(1)["stage"] == "sampling"
    receipt("platform", dict(action=dict(action="dy.channel_goods", creator_platform_id=ACCOUNT)), {})
    assert d.book.get(1)["linked_at"] == NOW + 2
    monkeypatch.setattr(P.selfcheck, "handcard_item", lambda settings, f: f["path"])
    receipt("send", dict(ref=HER, files=[dict(path="product1")]), {})
    ident = d.w.sched.add(OPERATOR_SCHEDULE, HER, "测试", [], [dict(path="product2")], d.clock())
    d.book.receipts()
    assert json.loads(d.book.get(1)["cards"]) == ["product1"]
    assert d.w.sched.claim(ident)
    assert d.w.sched.settle(ident, "sent")
    d.book.receipts()
    assert json.loads(d.book.get(1)["cards"]) == ["product1", "product2"]
    receipt("order", dict(action="jst.return_order", creator=ACCOUNT), {})
    d.book.receipts()
    assert len(d.book.rows()) == 1 and d.book.get(1)["stage"] == "returning"


def test_merge_keeps_risk(d):
    ship(d)
    with d.book.db:
        d.book.db.execute("INSERT INTO deal_labels VALUES(?,1,1)", (d.cid,))
    keep = d.book.store.create("新档案")
    d.book.store.merge(keep, d.cid)
    assert d.book.get(1)["creator_id"] == keep
    assert P.flagged(d.settings, ACCOUNT, "risk")
    assert not P.flagged(d.settings, ACCOUNT, "vip")
    d.settings.pipeline["enabled"] = False
    assert P.flagged(d.settings, ACCOUNT, "risk")


def test_runtime_quiet_hours_and_disconnected_chat(d):
    ship(d)
    after(d, 48)
    d.w.state["autonomy"].update(quiet_enabled=True, quiet_start="09:00", quiet_end="11:00")
    d.w._save()
    assert "静默" in P.guard(d.settings, d.item()["payload"], d.w.relay, d.clock())
    d.w.state["autonomy"].update(quiet_enabled=False)
    d.w._save()
    d.book.store.unlink_chat(d.cid, HER)
    d.operator_says("执行 5001")
    assert d.item()["state"] == "stale" and not d.relay.sends_to(HER)


def test_group_preferred_and_shared_chat_refused(d):
    ship(d)
    d.book.store.link_chat(d.cid, GROUP, "测试群", kind="group")
    after(d, 48)
    assert d.item()["payload"]["ref"] == GROUP
    d.book.store.link_chat(d.book.store.create("另一位"), GROUP, "测试群", kind="group")
    d.operator_says("执行 5001")
    assert not d.relay.sends_to(GROUP)


def test_only_fresh_owner_lines(d):
    ship(d)
    d.relay.say(ADMIN, "排期 D1 2026-12-20", who="店主")
    d.relay.event(ADMIN, late=True)
    d.step()
    d.p.run(False)
    assert not d.book.get(1)["live_date"]
    d.operator_says("排期 D1 2026-12-20")
    d.step()
    d.p.future.result(3)
    assert d.book.get(1)["live_date"] == "2026-12-20"
    assert P.command("催退 1、3") == ("催退", [1, 3])
    assert P.command("催退 1\n执行 5001") is None
    assert P.command("她让我确认核心 D1") is None


def test_ticket_rotation_never_reuses_number(d):
    ship(d)
    after(d, 14*24)
    after(d, 24)
    ids = d.book.db.execute("SELECT id FROM deal_tickets").fetchall()
    assert len(ids) == 1 and ids[0][0] == 2
    d.p.reply("催退", [1])
    assert not d.proposals.waiting()
    d.p.reply("催退", [2])
    assert len(d.proposals.waiting()) == 1


def test_jst_cli_is_read_only_and_pinned(d, monkeypatch):
    from contextlib import nullcontext
    calls = []
    def run(argv, cwd, **kwargs):
        calls.append(argv)
        return SimpleNamespace(exit_code=0, error="", stopped="", stdout='{"total":0,"rows":[]}')
    env = SimpleNamespace(cfg=dict(node="node", dirs={"jst": "jst"}, jst_expect_uid="test",
                                   preview_timeout_sec=2), lock=lambda *a: nullcontext(),
                          platforms=SimpleNamespace(run_cli=run, CLI_FILES={"jst": "fake"},
                                                    parse_json=json.loads, jst_time=float),
                          generic=SimpleNamespace(read_env=lambda cfg: {}))
    monkeypatch.setattr(R.platform_tools, "Env", lambda s: env)
    reader = R.Reads(d.settings)
    assert reader.returns() == []
    with pytest.raises(ValueError):
        reader._read("jst", "return-create")
    assert calls == [["node", "fake", "returns", "--expect-uid=test"]]
    env.cfg["jst_expect_uid"] = ""
    with pytest.raises(ValueError):
        reader.returns()
    assert len(calls) == 1


@pytest.mark.parametrize("hours,words", [(48, TRY), (14*24, BACK)])
def test_new_verified_followup_under_native_owner_grant(d, monkeypatch, hours, words):
    from src.agent import watch_instance
    monkeypatch.setattr(watch_instance, "grant", lambda: "a"*32)
    ship(d)
    after(d, hours)
    assert d.relay.sends_to(HER) == [words], (d.told(), d.logs)
    assert not d.proposals.waiting()
    after(d, 1)
    assert d.relay.sends_to(HER) == [words]
