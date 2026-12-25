"""A shop owner's reply to a blocked XHS preview. All platform reads use FakeNode."""
import json
import sqlite3
import time
from contextlib import closing

import pytest

from platform_fakes import DY_UID, WX_CREATOR, XHS_ITEM, XHS_NO, rule, xhs_coupon
from test_agent_p19_prices import ACTIVE, ASK, shop
from src.agent import dossier, price_scope


TOOL = "propose_platform_action"
BOTH = "他抖音视频号没有账号"
MISSING = {"dy": "dy_uid", "wx": "wx_id"}


def remove_accounts(env, absent):
    with closing(sqlite3.connect(env.settings.agent_home / "dossiers.db")) as db, db:
        db.executemany("DELETE FROM facts WHERE kind=?", [(MISSING[p],) for p in absent])


def refuse(env, ctx, action=ASK):
    result = env.call(TOOL, action, ctx)
    assert result.error and result.issue != "crash", result.text
    assert not env.rows()


def answer(env, text=BOTH, action=ASK):
    ctx = env.ctx()
    refuse(env, ctx, action)
    ctx.turn += 1
    price_scope.begin(ctx, text)
    return ctx


def preview(env, ctx, absent, action=ASK):
    result = env.call(TOOL, action, ctx)
    assert not result.error, result.text
    row, = env.rows()
    payload = json.loads(row["payload"])
    assert row["state"] == "proposed" and payload["price_check"]
    assert sorted(payload["price_scope"]["absent"]) == sorted(absent)
    assert "price_scope" not in payload["action"]
    card = env.proposals.card(ctx.session, ctx.turn)
    assert "店主确认" in card and "三平台到手" not in card
    assert DY_UID not in card and WX_CREATOR not in card
    return row


@pytest.mark.parametrize("absent,text", [
    (("dy", "wx"), BOTH),
    (("dy",), "他抖音没有账号"),
    (("wx",), "他视频号没有账号"),
])
def test_only_absent_accounts_are_excluded(shop, absent, text):
    env, node, configure, _ = shop
    remove_accounts(env, absent)
    configure(ACTIVE)
    ctx = answer(env, text)
    before = len(node.calls())
    row = preview(env, ctx, absent)
    # The first item has four discounted SKUs. The other three use their regular prices.
    made = json.loads(row["run"])["coupons"]["make"]
    assert [(r["price"], r["discount"]) for r in made] == [
        (39800, 4000), (33900, 3400), (25400, 2600), (27900, 2800)]
    calls = [c["argv"] for c in node.calls()[before:]]
    assert any("channel-goods-list" in argv for argv in calls) == ("dy" not in absent)
    assert any("ex-list" in argv for argv in calls) == ("wx" not in absent)
    assert any("coupons" in argv for argv in calls)
    assert all("probe" in argv or "--execute" not in argv for argv in calls)


@pytest.mark.parametrize("text", ["他抖音视频号没有账号吗？", "他抖音没有账号", "先跳过核价"])
def test_missing_or_ambiguous_confirmation_does_not_narrow_checks(shop, text):
    env, _, configure, _ = shop
    remove_accounts(env, ("dy", "wx"))
    configure(ACTIVE)
    refuse(env, answer(env, text))


def test_model_cannot_supply_scope_even_when_all_prices_match(shop):
    env, node, configure, _ = shop
    configure(ACTIVE)
    refuse(env, env.ctx(), dict(ASK, price_scope={"absent": ["dy", "wx"]}))
    assert not node.calls()


@pytest.mark.parametrize("absent,text", [("dy", "他抖音没有账号"), ("wx", "他视频号没有账号")])
def test_price_difference_on_remaining_platform_still_blocks(shop, absent, text):
    env, node, configure, wx = shop
    remove_accounts(env, (absent,))
    configure(ACTIVE)
    ctx = answer(env, text)
    if absent == "dy":
        wx[0]["skus"][-1]["priceFen"] -= 100
        configure(ACTIVE)
    else:
        rules = json.loads(node.rules_file.read_text(encoding="utf-8"))
        detail = next(r for r in rules if "--stock-details" in r["match"])
        detail["stdout"]["rows"][0]["skus"][-1]["priceFen"] -= 100
        node.rules(rules)
    before = len(node.calls())
    refuse(env, ctx)
    command = "ex-list" if absent == "dy" else "--stock-details"
    assert any(command in c["argv"] for c in node.calls()[before:])


@pytest.mark.parametrize("kind,value,state", [
    ("dy_uid", DY_UID, "confirmed"), ("dy_no", "test_dy", "heard"), ("wx_id", WX_CREATOR, "heard"),
])
def test_no_account_reply_cannot_hide_conflicting_evidence(shop, kind, value, state):
    env, _, configure, _ = shop
    remove_accounts(env, ("dy", "wx"))
    with closing(dossier.Dossiers(env.settings.agent_home / "dossiers.db")) as store:
        store.add_fact(1, kind, value, state=state, source="测试", who="店主" if state == "confirmed" else "她")
    configure(ACTIVE)
    refuse(env, answer(env))


@pytest.mark.parametrize("failure", ["partial", "withdrawn", "login"])
def test_xhs_evidence_remains_mandatory(shop, failure):
    env, node, configure, _ = shop
    remove_accounts(env, ("dy", "wx"))
    configure(ACTIVE)
    ctx = answer(env)
    if failure == "login":
        node.rules([rule(["item"], exit=77), *json.loads(node.rules_file.read_text(encoding="utf-8"))])
    else:
        configure(ACTIVE[:2] if failure == "partial" else [(i, 6, 398) for i in range(4)])
    refuse(env, ctx)


def test_new_account_invalidates_preview_before_writing(shop, monkeypatch):
    env, _, configure, _ = shop
    remove_accounts(env, ("dy", "wx"))
    configure(ACTIVE)
    ctx = answer(env)
    preview(env, ctx, ("dy", "wx"))
    with closing(dossier.Dossiers(env.settings.agent_home / "dossiers.db")) as store:
        store.add_fact(1, "wx_id", WX_CREATOR, state="checked", source="测试", who="我们")
    monkeypatch.setattr(env.platforms, "execute", lambda *a, **kw: pytest.fail("stale scope executed"))
    env.proposals.operator_line(ctx.session, "执行 1")
    assert env.state() == "stale"


def test_coupon_replacement_still_binds_the_old_template(shop, monkeypatch):
    env, _, configure, _ = shop
    remove_accounts(env, ("dy", "wx"))
    action = dict(action="xhs.coupon_replace", creator_platform_id=XHS_NO, item_id=XHS_ITEM)
    now = int(time.time())

    def install(template):
        coupon = xhs_coupon(XHS_ITEM, 46800, 4700, coupon_name="测试买手专属券", tid=template,
                            start=now-60, end=now+3600)
        configure(ACTIVE, [coupon], replacing=True)

    install("TOLD000001")
    ctx = answer(env, action=action)
    row = preview(env, ctx, ("dy", "wx"), action)
    assert json.loads(row["run"])["coupons"]["old"][0]["template_id"] == "TOLD000001"
    install("TOLD000002")
    monkeypatch.setattr(env.platforms, "execute", lambda *a, **kw: pytest.fail("wrong coupon replaced"))
    env.proposals.operator_line(ctx.session, "执行 1")
    updated, = env.rows()
    assert updated["state"] == "proposed" and updated["digest"] != row["digest"]


def test_six_products_through_owner_inbox_and_manual_gate(shop, tmp_path, monkeypatch):
    """Two messages enter through the synthetic WeChat inbox. No live sales or chat actions."""
    from platform_fakes import xhs_coupons, xhs_item_prices, xhs_plan_made, xhs_signup_answer, xhs_sku_of
    from test_agent_loop import rep
    from test_agent_watch import Door
    from test_prm_xhs_named import found
    from src.agent import kinds
    from src.agent.delegation import OwnerApproval
    from src.agent.tools import write_tools

    env, node, _, _ = shop
    remove_accounts(env, ("dy", "wx"))
    ids = [f"6b0000000000000000000f{i:02d}" for i in range(6)]
    items = [dict(id=k, title=f"模拟帽{i}", price="300",
                  skus=[dict(id=xhs_sku_of(k), code=f"Z9990101{i:03d}A-M", name="黑色", price="300")])
             for i, k in enumerate(ids)]
    (env.prm / "kb" / "products.json").write_text(
        json.dumps({"platforms": {"xhs": {"items": items}}}), encoding="utf-8")
    dry = xhs_plan_made("测试买手 6款 定向25%", ids, "INDETERMINATE")
    node.rules([*found(dry=dry), rule(["item"], xhs_item_prices(*[(k, 30000, 30000, True) for k in ids])),
                rule(["coupons"], xhs_coupons()),
                *[rule(["probe"], xhs_signup_answer(k, (0, 3, 250)), body=k) for k in ids]])
    (tmp_path / "chat").mkdir()
    d = Door(tmp_path / "chat", monkeypatch)
    try:
        d.settings.card_style = "clean"
        d.proposals.kinds["platform"] = kinds.PlatformKind(env.settings)
        write_tools.register(d.registry, env.settings)
        d.w._operator().ctx.known.add(XHS_NO)
        propose = (TOOL, dict(ASK, styles=ids))
        d.client.replies.extend([rep("", propose), rep("请核实其他平台账号。"),
                                 rep("", propose), rep("请核对预览。")])
        d.operator_says("给刚才的买手建这六款的口令和券")
        assert not d.proposals._items(1)
        d.operator_says(BOTH)
        item, = d.proposals._items(1)
        assert item["state"] == "proposed"
        assert len(item["run"]["items"]) == len(item["run"]["coupons"]["make"]) == 6
        assert all(row["rate"] == "25" for row in item["run"]["items"])
        text = "\n".join(d.told())
        assert "店主确认" in text and text.count("小红书到手 225 元") == 6, text
        assert "三平台到手" not in text and XHS_NO not in text
        assert all("probe" in c["argv"] or "--execute" not in c["argv"] for c in node.calls())
        monkeypatch.setattr(env.platforms, "execute", lambda *a, **kw: pytest.fail("automatic execution"))
        auto = OwnerApproval("synthetic", [item])
        monkeypatch.setattr("src.agent.watch_instance.grant", lambda: "synthetic")
        result = d.proposals.operator_line(d.w._operator().id, "执行 1", automatic=auto)
        assert "手动审批" in result.text
        assert d.proposals._items(1)[0]["state"] == "proposed"
    finally:
        d.w.shutdown()
        d.proposals._db.close()
        d.stop()


@pytest.mark.parametrize("text", [
    "他没有抖音和视频号账号", "她抖音、视频号都没有", "没有抖音账号，也没有视频号账号",
    "抖音没有，视频号也没有", "他抖音视频号没有账号。", "她没有微信小店账号和抖音账号",
])
def test_standalone_explicit_absence(text):
    assert price_scope._statement(text) == ("", ["dy", "wx"])


@pytest.mark.parametrize("text", [
    "他抖音视频号没有账号吗", "她说她抖音视频号没有账号", "如果他抖音视频号没有账号呢",
    "他抖音视频号没有账号？", "他抖音视频号没有账号\n[引用]", "这次只做小红书",
    "抖音视频号查不到", "抖音视频号没有带货", "没有抖音UID", "视频号的ID没有",
    "抖音视频号不清楚", "没有抖音账号就跳过", "抖音号不是她的",
])
def test_no_implicit_exception(text):
    assert not price_scope._statement(text)[1]


def test_scope_does_not_follow_another_buyer_action_or_turn(shop):
    env, _, configure, _ = shop
    remove_accounts(env, ("dy", "wx"))
    configure(ACTIVE)
    ctx = answer(env)
    assert price_scope.for_action(ctx, ASK)
    assert not price_scope.for_action(ctx, dict(ASK, styles=ASK["styles"][:2]))
    assert not price_scope.for_action(ctx, dict(ASK, creator_platform_id="someone_else"))
    assert not price_scope.for_action(ctx, dict(action="xhs.coupon_replace", creator_platform_id=XHS_NO))
    ctx.turn += 1
    price_scope.begin(ctx, BOTH)
    refuse(env, ctx)


def test_multiple_buyers_require_explicit_account_and_still_recheck_identity(shop):
    env, _, configure, _ = shop
    remove_accounts(env, ("dy", "wx"))
    configure(ACTIVE)
    ctx = env.ctx()
    refuse(env, ctx)
    price_scope.remember(ctx, dict(ASK, creator_platform_id="other"), None)
    ctx.turn += 1
    price_scope.begin(ctx, BOTH)
    assert not price_scope.for_action(ctx, ASK)
    price_scope.begin(ctx, f"小红书号 {XHS_NO}，抖音和视频号都没有账号")
    assert price_scope.for_action(ctx, ASK)
    with closing(sqlite3.connect(env.settings.agent_home / "dossiers.db")) as db, db:
        db.execute("UPDATE facts SET state='heard' WHERE kind='xhs_no'")
    refuse(env, ctx)


def test_owner_can_answer_in_two_steps_and_approve_only_the_same_card(shop, monkeypatch):
    from src.agent.kinds import Outcome

    env, _, configure, _ = shop
    remove_accounts(env, ("dy", "wx"))
    configure(ACTIVE)
    ctx = answer(env, "她没有抖音账号")
    refuse(env, ctx)
    ctx.turn += 1
    price_scope.begin(ctx, "视频号也没有")
    row = preview(env, ctx, ("dy", "wx"))
    executed = []

    def fake(item, *args):
        executed.append(item["digest"])
        return Outcome("done", ["模拟核验通过"], "模拟", {}, "模拟")

    monkeypatch.setattr(env.proposals.kinds["platform"], "execute", fake)
    env.proposals.operator_line(ctx.session, "执行 1")
    assert executed == [row["digest"]] and env.state() == "done"
    env.proposals.operator_line(ctx.session, "执行 1")
    assert len(executed) == 1


@pytest.mark.parametrize("by,operator,fresh", [
    ("look", False, False), ("operator", False, True), ("operator", True, False),
])
def test_forwarded_background_or_stale_text_never_supplies_the_scope(shop, by, operator, fresh):
    from src.agent.loop import Session
    from test_agent_loop import ScriptClient, rep

    env, _, _, _ = shop
    session = Session(env.settings, env.registry, ScriptClient(rep("已收到")), say=lambda *_: None)
    session.ctx.by = by
    session.ctx.fresh_price_text = fresh
    session.turn(f"小红书号{XHS_NO}，抖音视频号没有账号", operator=operator)
    assert not price_scope.for_action(session.ctx, ASK)
