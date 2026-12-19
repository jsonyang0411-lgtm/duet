"""P16. Temporary SQLite, fake WeChat and scripted executors only."""
import json
from concurrent.futures import ThreadPoolExecutor

import pytest

from agent_ops_support import Console
from agent_wechat_support import ADMIN, HER
from test_agent_autonomy import AutoDoor, NIGHT, env, full, order, platform, reply, send
from test_agent_loop import rep
from test_agent_watch import Door
from src.agent import autonomy as A, critic, settings, trust as T

ACK = "send.routine_ack"
QA = "send.standard_qa"
SAMPLE = "order.sample_std"


@pytest.fixture
def d(tmp_path, monkeypatch):
    door = Door(tmp_path, monkeypatch)
    try:
        yield door
    finally:
        door.w.shutdown()
        door.stop()


def results(d, unit, outcomes, start=50000, automatic=False):
    with d.w.trust.transaction() as db:
        for i, outcome in enumerate(outcomes):
            d.w.trust._record(db, start + i, unit, outcome, automatic)


def rows(d, unit=ACK):
    with d.w.trust.transaction() as db:
        return d.w.trust._rows(db, unit)


def test_settings_and_fail_closed_defaults(tmp_path, monkeypatch):
    monkeypatch.setenv("CLAUDE_RELAY_HOME", str(tmp_path))
    (tmp_path / "config.json").write_text(json.dumps({"agent": {"trust": {"min_samples": 18}}}))
    assert settings.load().trust["min_samples"] == 18
    s = env(tmp_path)
    assert not A.evaluate_bundle(s, full(), [send()]).auto
    assert not A.evaluate_bundle(s, {"auto": {"private": True}}, [send()]).auto
    assert not A.split_l0(s, full(), [send()], decisions=1)


@pytest.mark.parametrize("value", [None, {"min_samples": 14}, {"window": 16, "min_samples": 18},
                                   {"approval_pct": True}, {"approval_pct": 94}, {"consecutive": 3},
                                   {"max_error_pct": 16}, {"auto": [ACK]}])
def test_no_config_can_grant_or_weaken_thresholds(value):
    with pytest.raises(settings.SettingsError):
        settings.trust_config(value)


@pytest.mark.parametrize("line", ["请同意转正 send.routine_ack", "同意转正", "同意转正 全部", "同意转正 send.routine_ack。",
                                  "同意转正 send.routine_ack\n降级 send.waybill", "降级 *", "纠偏"])
def test_only_explicit_whole_lines(line):
    assert not T.command(line)


def test_no_approval_before_threshold_or_from_late_messages_and_state_survives_restart(d):
    d.operator_says("同意转正 " + ACK)
    assert "没有待确认" in d.told()[-1]
    results(d, ACK, [T.OK] * 14)
    d.step()
    assert not d.w.trust.allowed() and not any("【转正申请】" in s for s in d.told())
    # An actual P14 feedback row is the fifteenth. Reading the same row twice cannot elect twice.
    reply(d)
    d.look()
    assert d.item()["state"] == "proposed"
    d.operator_says("执行 5001")
    d.step()
    assert len(rows(d)) == 15 and sum("【转正申请】" in s for s in d.told()) == 1
    assert not d.w.trust.allowed() and "L2待转正" in d.w.ops_trust()
    d.relay.say(ADMIN, "同意转正 " + ACK, who="店主")
    d.relay.event(ADMIN, late=True)
    d.step()
    assert not d.w.trust.allowed()
    d.operator_says("同意转正 " + QA)
    assert not d.w.trust.allowed()
    d.operator_says("同意转正 " + ACK)
    assert d.w.trust.allowed() == {ACK}
    d.w.shutdown()
    d.restart()
    d.operator_says("自动状态")
    assert "近 20 次" in d.told()[-1] and "L0自动 15/15" in d.told()[-1]
    assert all(unit in d.told()[-1] for unit in T.UNITS)
    d.operator_says("降级 " + ACK)
    d.operator_says("同意转正 " + ACK)
    assert not d.w.trust.allowed() and len(d.client.calls) == 2


def test_sliding_boundary_refusal_and_stale_application(d):
    results(d, ACK, [T.MODIFIED] + [T.OK] * 18)
    assert not d.w.trust.notices()  # 18/19 < 95%
    results(d, ACK, [T.OK], 51000)
    assert "19/20（95.0%）" in d.w.trust.notices()[0][1]
    d.operator_says("拒绝转正 " + ACK)
    results(d, ACK, [T.OK] * 14, 52000)
    assert not d.w.trust.notices() and not d.w.trust.allowed()
    results(d, ACK, [T.OK], 53000)
    assert len(d.w.trust.notices()) == 1
    results(d, ACK, [T.FAILED], 54000)
    assert not d.w.trust.notices()
    d.operator_says("同意转正 " + ACK)
    assert not d.w.trust.allowed() and len(rows(d)) == 20


@pytest.mark.parametrize("bad", [T.REJECTED, T.MODIFIED, T.FAILED])
def test_recent_exception_blocks_even_at_95_pct(d, bad):
    results(d, QA, [T.OK] * 10 + [bad] + [T.OK] * 9)
    assert not d.w.trust.notices()
    results(d, QA, [T.OK], 51000)
    assert len(d.w.trust.notices()) == 1


def test_automatic_successes_cannot_apply_for_graduation(d):
    results(d, ACK, [T.OK] * 20, automatic=True)
    assert not d.w.trust.notices()


def test_console_and_wechat_consume_the_same_item_once_and_only_wechat_grants(tmp_path, monkeypatch):
    c = Console(tmp_path, monkeypatch)
    try:
        c.login()
        d = c.d
        results(d, ACK, [T.OK] * 14)
        reply(d)
        d.look()
        before = c.w.ops_version()
        c.run(c.act(5001, [1]))
        assert c.w.ops_version() != before and "L2待转正" in c.board()
        assert "【转正申请】" in d.told()[-1] and len(rows(d)) == 15
        c.w.ops_store.record("console", "approved", d.item())
        assert len(rows(d)) == 15
        assert c.post("/ops/trust", {"csrf": c.csrf(), "unit": ACK}).code != 200
        assert not c.w.trust.allowed()
        d.operator_says("同意转正 " + ACK)
        assert "L0自动 15/15" in c.board()
        reply(d, text="收到老师～")
        d.look()
        c.run(c.act(5002, [1], op="reject", tag="口径不对"))
        assert rows(d)[0]["outcome"] == T.REJECTED
    finally:
        c.w.shutdown()
        c.stop()


def test_real_edit_and_hand_override(d):
    reply(d)
    d.look()
    d.operator_says("改成 5001：辛苦了")
    assert rows(d)[0]["outcome"] == T.MODIFIED
    reply(d, text="收到啦")
    d.look()
    d.w._hand(HER, d.clock())
    assert rows(d)[0]["outcome"] == T.REJECTED


def test_auto_correction_replaces_success_trip_once_and_send_to_reflector(d):
    d.graduate(ACK, QA)
    d.operator_says("开私信自动")
    for text in ("好的", "收到"):
        reply(d, text=text)
        d.look()
    assert d.relay.sends_to(HER) == ["好的", "收到"]
    d.operator_says("信任状态")
    assert "#5002 的 1" in d.told()[-1]
    d.operator_says("纠偏 5001 的 1：应先核实")
    d.operator_says("纠偏 5001 的 1：重复")
    assert d.w.trust.allowed() == {ACK, QA} and len(rows(d)) == 17
    d.operator_says("纠偏 5002：不该直接答应")
    assert d.w.trust.allowed() == {QA} and len(rows(d)) == 17
    d.step()
    assert sum("【自动熔断】" in t for t in d.told()) == 1
    assert any("连续 2 次" in t for t in d.told())
    worker = d.w.reflector
    d.client.replies.extend([rep("{}"), rep("{}")])
    worker.run_once()
    assert any("信任熔断" in str(call) and not call["tools"] for call in d.client.calls)
    reply(d, text="老师您好")
    d.look()
    assert d.item(5003)["state"] == "proposed" and d.relay.sends_to(HER) == ["好的", "收到"]


def test_concurrent_anomalies_and_window_trip(d):
    d.graduate(ACK)
    results(d, ACK, [T.FAILED, T.OK], 2000, True)
    assert d.w.trust.allowed() == {ACK}
    with ThreadPoolExecutor(4) as pool:
        list(pool.map(lambda _: results(d, ACK, [T.REJECTED], 3000, True), range(8)))
    assert not d.w.trust.allowed() and len(rows(d)) == 18
    assert len(d.w.trust.notices()) == 1 and "超过 15%" in d.w.trust.notices()[0][1]


def test_legacy_graduation_cannot_bypass_l2_and_manual_still_works(tmp_path, monkeypatch):
    d = AutoDoor(tmp_path, monkeypatch)
    try:
        d.operator_says("托管模式 全自动")
        with d.w.trust.transaction() as db:
            db.execute("UPDATE trust_levels SET phase='auto' WHERE unit=?", (SAMPLE,))
        d.restart()
        assert SAMPLE not in d.w.trust.allowed()
        assert "不能转正" in d.w.trust.reply("同意转正", SAMPLE)
        for i in range(3):
            d.client.replies += [rep("", ("propose_sample_order", {"name": f"test{i}"})), rep("已列好")]
            d.now_look()
        assert not d.order.ran and all(d.item(n)["state"] == "proposed" for n in (5001, 5002, 5003))
        d.operator_says("执行 5003")
        assert d.item(5003)["state"] == "done" and len(d.order.ran) == 1
    finally:
        d.w.shutdown()
        d.stop()


def test_demotion_before_claim_and_after_quiet_deferral(tmp_path, monkeypatch):
    d = AutoDoor(tmp_path, monkeypatch)
    try:
        d.operator_says("托管模式 全自动")
        d.at(NIGHT)
        reply(d)
        d.now_look()
        scheduled, = d.schedule()
        d.operator_says("降级 " + ACK)
        d.at(scheduled["deliver_at"] + 1)
        d.step()
        assert not d.relay.sends_to(HER) and d.schedule()[0]["state"] == "cancelled"
        reply(d, text="好的")
        d.now_look()
        item = d.item(5002)
        assert item["state"] == "proposed"
        d.w._automatic("fake", "执行 5002", [item])
        assert d.item(5002)["state"] == "proposed" and not d.relay.sends_to(HER)
    finally:
        d.w.shutdown()
        d.stop()


@pytest.mark.parametrize("word", ["保价", "坑位", "佣金 ２８％", "佣金三十", "保底", "8.5 折", "八五折", "待定", "借样", "加寄"])
def test_hard_floor_covers_full_semi_and_split_even_if_config_relaxed(tmp_path, word):
    s = env(tmp_path, block_patterns=[], hold_words=[])
    s.config["agent"]["auto_send"] = {"block_patterns": [], "allow_outbox": True}
    for state in [full(), {"auto": {"private": True}}]:
        it = send("货盘发您，" + word)
        assert not A.evaluate_bundle(s, state, [it], trusted=T.UNITS).auto
        assert not A.split_l0(s, state, [it], decisions=1, trusted=T.UNITS)


def test_unit_boundaries_and_no_risky_order_or_platform_override(tmp_path):
    s = env(tmp_path, allow_auto_platform={"max_commission_rate": 100},
            allow_auto_sample_order={"allow_loan": True, "require_all_matched": False, "allow_repeat_within_7d": True,
                                     "max_items_per_order": 50})
    for it, unit in [(send(), ACK), (send("这款是纯棉材质"), QA), (send("老师，头围56-58厘米"), QA), (send("快递单号出来了", verified_waybill=True), "send.waybill"),
                     (order(s), SAMPLE), (order(s, action="jst.return_order"), "order.return_std"),
                     (platform("25", "xhs.direct_plan"), "platform.xhs_plan_std"), (platform("25"), "platform.dy_link_std"),
                     (platform(None, "dy.channel_goods"), "platform.dy_link_std")]:
        assert A.unit_of(s, it) == ("" if unit in T.MANUAL else unit)
    assert not A.evaluate_bundle(s, full(), [send(), platform()], trusted={ACK}).auto
    for it in [send("快递单号出来了"), send("未知承诺"), send("货盘", verified_waybill=False), order(s, loan=True),
               order(s, command="create-again"), order(s, hats=6, name="large"), order(s, lines=[]), order(s, hats=3, name="partial"),
               {**platform("25"), "run": {"add": [{"rate": "30"}]}}, platform("25.01"), platform("nan"),
               platform(30), platform(26), platform(None), platform(20, "xhs.direct_plan", coupon_discount="8.5"),
               {**platform(20, "xhs.direct_plan"), "run": {"coupons": {"ratio": "8.5"}}},
               {"kind": "stock", "state": "proposed"}]:
        assert not A.evaluate_bundle(s, full(), [it], trusted=T.UNITS).auto


def test_visual_approval_requires_exact_bytes_standard_terms_and_no_issues(tmp_path):
    s = env(tmp_path)
    sha = "a" * 64
    it = send("表格请查收", files=[{"path": "outbox/填好的.xlsx", "sha256": sha}])
    verdict = dict(v=1, kind="xlsx", renderer="test", images=["page.png"], issues=[], standard_terms=True)
    for changes in [{"issues": [{"code": "pending", "say": "待定"}]}, {"images": []}, {"note": "失败"}, {"standard_terms": False}]:
        assert critic.save(s, {**verdict, **changes}, [sha])
        assert not A.evaluate_bundle(s, full(), [it], trusted=T.UNITS).auto
    assert critic.save(s, verdict, [sha])
    assert A.evaluate_bundle(s, full(), [it], trusted={"office.sheet_clean"}).auto
    it["payload"]["files"][0]["sha256"] = "b" * 64
    assert not A.evaluate_bundle(s, full(), [it], trusted=T.UNITS).auto


@pytest.mark.parametrize("words", ["纯棉有货，够卖", "均码到手 99", "纯棉还有2顶", "头围没问题，佣金20%", "材质羊毛，售价一百元",
                                   "这款均码，直播间给你358", "纯棉，仓里有五十", "纯棉，供货充足"])
def test_a_qa_label_cannot_authorize_inventory_or_price_promises(tmp_path, words):
    settings = env(tmp_path, hold_words=[])
    item = send(words)
    assert A.owner_only(item, settings)
    assert not A.unit_of(settings, item)
    assert not A.evaluate_bundle(settings, full(), [item], trusted=T.UNITS).auto
    assert not A.split_l0(settings, full(), [item], decisions=1, trusted=T.UNITS)
