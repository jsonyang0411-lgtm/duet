"""Replay the live-card request using only synthetic listings, plans, prices and messages."""
import json
import time

import pytest

from src.agent import autonomy, xhs_handcard
from src.agent.base import ToolError
from src.agent.xhs_handcard import Batch
from src.agent.tools.wechat_tools import _notify
from test_agent_handcards import world, item
from test_agent_p11_handcards import XHS, xhs_catalogue
from test_agent_p19_prices import ACTIVE, ASK, shop
from platform_fakes import (XHS_GROUP, XHS_INVITE, XHS_ITEM, XHS_NO, rule, xhs_coupon,
                            xhs_group_view, xhs_sku_of)

SIDS = [xhs_sku_of(XHS_ITEM, i) for i in range(4)]


def inventory():
    return dict(total=4, complete=True, skus=[
        dict(itemId=XHS_ITEM, skuId=s, skuName="品牌完整商品标题 " + ("黑色" if i < 2 else "白色")
             + (" 7天内发货" if i % 2 else " 48小时发货"), deleted=False, buyable=True,
             available=True, isPresale=bool(i % 2), isChannel=False, stockTotal=[0, 99, 17, 88][i])
        for i, s in enumerate(SIDS)])


@pytest.mark.parametrize("wrong", ["missing", "duplicate", "unknown", "presale", "partial", "period", "channel", "conflict", "unmarked", "delivery"])
def test_stock_requires_exact_verified_spot_rows(wrong):
    data = inventory()
    rows = data["skus"]
    if wrong == "missing":
        rows.pop()
        data["total"] -= 1
    elif wrong == "duplicate":
        rows[2] = rows[0]
    elif wrong == "unknown":
        rows[2]["stockTotal"] = None
    elif wrong == "presale":
        rows[2]["skuName"] = "白色 预售48小时发货"
    elif wrong == "partial":
        data["complete"] = False
    elif wrong == "period":
        rows[1]["skuName"] = "白色"
    elif wrong == "conflict":
        rows[1]["variantName"] = "白色 48小时发货"
    elif wrong == "unmarked":
        rows[1].pop("isPresale")
    elif wrong == "delivery":
        rows[1]["deliveryTime"] = dict(isPresale=False)
    else:
        rows[0]["isChannel"] = True
    with pytest.raises(ToolError):
        xhs_handcard.stock_rows(data, {XHS_ITEM: dict(skus=set(SIDS))})


def test_live_delivery_hours_can_complete_but_never_override_a_variant():
    row = dict(skuName="黑色", deliveryTime=dict(type=4, time="120", isPresale=True), stockTotal=20)
    assert xhs_handcard.batch(row) == Batch(True, 120, 20)
    row["skuName"] = "黑色 7天内发货"
    with pytest.raises(ToolError, match="冲突"):
        xhs_handcard.batch(row)


def test_live_terms_from_existing_plan_and_coupon_only(shop):
    env, node, configure, wx = shop
    now = int(time.time())
    coupon = xhs_coupon(XHS_ITEM, 39800, 4000, coupon_name="测试买手专属券", tid="TOLD000001",
                        start=now-60, end=now+3600)
    configure(ACTIVE, [coupon], replacing=True)
    rules = json.loads(node.rules_file.read_text(encoding="utf8"))
    plan = xhs_group_view(XHS_GROUP, "测试", 2, [XHS_ITEM], raw=True, coupons={XHS_ITEM: 1})
    node.rules([rule(["--group-id="+XHS_GROUP, "--raw"], plan), rule(["item-skus"], inventory()), *rules])
    ctx = env.ctx()
    code, prices, stock = xhs_handcard.read(ctx, XHS_NO, [XHS_ITEM], "", "25%")
    assert code == XHS_INVITE
    assert prices[XHS_ITEM]["net"] == 35800 and prices[XHS_ITEM]["base"] == 39800
    assert sum(b.count for b in stock[XHS_ITEM].values() if not b.presale) == 17
    with pytest.raises(ToolError, match="口令已变化"):
        xhs_handcard.read(ctx, XHS_NO, [XHS_ITEM], "bad", "25%")
    with pytest.raises(ToolError, match="佣金"):
        xhs_handcard.read(ctx, XHS_NO, [XHS_ITEM], "", "30%")
    assert not env.rows() and all("probe" in c["argv"] or "--execute" not in c["argv"] for c in node.calls())


def test_missing_cross_shop_accounts_never_suggests_new_activity(shop):
    env, _, configure, _ = shop
    configure(ACTIVE)
    import sqlite3
    from contextlib import closing
    with closing(sqlite3.connect(env.settings.agent_home / "dossiers.db")) as db, db:
        db.execute("DELETE FROM facts WHERE kind IN ('dy_uid','wx_id')")
    result = env.call("propose_platform_action", ASK)
    assert result.error and not env.rows()
    assert "抖音 UID" in result.text and "微信带货 ID" in result.text
    assert "补报" not in result.text and "直降有效" in result.text


def test_live_sheet_compact_colours_real_stock_no_double_discount(world, monkeypatch):
    xhs_catalogue(world)
    cat = world.business / "kb" / "products.json"
    data = json.loads(cat.read_text(encoding="utf8"))
    p = data["platforms"]["xhs"]["items"][-1]
    p["skus"] = [dict(p["skus"][i//2], id=s, name=r["skuName"].replace("品牌完整商品标题", p["title"]))
                 for i, (s, r) in enumerate(zip(SIDS, inventory()["skus"]))]
    cat.write_text(json.dumps(data), encoding="utf8")
    world.ctx.by = "look"
    world.ctx.known.add(XHS_NO)
    args = dict(creator="小美", shop="xhs", items=[item(XHS, "测试帽")])
    assert world.call(**args).error and not world.calls()
    quote = {XHS: dict(base=22100, net=19800, daily=26000, until=time.time()+600, skus=set(SIDS))}
    stock = {XHS: dict(zip(SIDS, [Batch(False, 48, 0), Batch(True, 168, 99), Batch(False, 48, 17), Batch(True, 168, 88)]))}
    monkeypatch.setattr(xhs_handcard, "read", lambda *a: (XHS_INVITE, quote, stock))
    got = world.call(xhs_no=XHS_NO, **args)
    assert not got.error, got.text
    sheet = world.calls()[0]["sheet"]
    card = sheet["products"][0]
    assert card["colors"] == "黑色 / 白色" and "充足" not in got.text
    assert card["stock"] == "现货合计 17 顶" and "预售7天" in card["note"]
    assert card["coupon"] == "满 221 减 23" and card["live"] == 198
    assert sheet["globals"]["token"] == XHS_INVITE and "7 天" not in sheet["globals"]["ship_time"]
    args["items"][0]["colors"] = ["黑色"]
    assert not world.call(xhs_no=XHS_NO, **args).error
    assert world.calls()[-1]["sheet"]["products"][0]["stock"] == "现货合计 0 顶"
    args["items"][0]["colors"] = ["黑色", "粉色"]
    assert world.call(xhs_no=XHS_NO, **args).error
    args["items"][0].pop("colors")
    quote[XHS]["until"] = 1
    assert world.call(xhs_no=XHS_NO, **args).error


def test_long_background_notice_must_be_rewritten_not_cut(world):
    calls = []
    world.ctx.by = "look"
    world.ctx.notify = lambda *a: calls.append(a)
    for text in ("长" * 151, "消息\n" * 5):
        with pytest.raises(ToolError, match="重写"):
            _notify(world.ctx, dict(text=text))
    assert calls == []
    _notify(world.ctx, dict(text="口令未建，缺该达人的抖音渠道价。手卡暂缓。"))
    assert len(calls) == 1


def test_progress_not_a_receipt_and_digest_is_short():
    state = {}
    for i in range(6):
        autonomy.ledger_add(state, time.time(), "关于群：助手说：读取限流，未处理")
    digest = autonomy.digest_take(state, time.time())
    assert "都成功" not in digest and "办了 0 件" in digest and "6 条进展" in digest
    assert len(digest.splitlines()) <= 6


def setup_find(shop):
    from platform_fakes import DY_UID, JST_UID
    from src.agent import dossier
    from contextlib import closing
    env, node, configure, _ = shop
    env.settings.config["platforms"]["jst_expect_uid"] = JST_UID
    with closing(dossier.Dossiers(env.settings.agent_home / "dossiers.db")) as store:
        store.db.execute("DELETE FROM facts WHERE kind='dy_uid'")
        store.db.commit()
        store.add_fact(1, "dy_no", "dy_test", state="confirmed", source="测试", who="店主")
    configure(ACTIVE)
    rules = json.loads(node.rules_file.read_text(encoding="utf8"))
    row = dict(platform="DY", nickName="测试", uid=DY_UID, platformNo="dy_test")
    data = dict(platform="DY", pagesRead=1, hasNext=False, total=1, rows=[row])

    def install(exit_code=0):
        node.rules([rule(["find", "--platform=DY", "--query=dy_test", "--expect-uid="+JST_UID],
                         data, exit=exit_code), *rules])
    return env, node, data, install


def test_missing_uid_looked_up_each_time_without_persisting_or_bypassing_approval(shop, monkeypatch):
    env, node, data, install = setup_find(shop)
    install()
    out = env.call("propose_platform_action", ASK)
    assert not out.error, out.text
    assert env.state() == "proposed"
    assert env.proposals.card("s1", env.turn).count("三平台到手") == 4
    data["hasNext"] = True
    install()
    monkeypatch.setattr(env.platforms, "execute", lambda *a, **kw: pytest.fail("stale card executed"))
    env.proposals.operator_line("s1", "执行 1")
    assert env.state() == "stale"
    assert sum("find" in c["argv"] for c in node.calls()) == 2


@pytest.mark.parametrize("failure", ["partial", "wrong", "nickname", "duplicate", "blocked", "login", "account"])
def test_unconfirmed_matches_never_get_a_price_or_proposal(shop, failure):
    env, node, data, install = setup_find(shop)
    row = data["rows"][0]
    if failure == "partial":
        data["hasNext"] = True
    elif failure == "wrong":
        row["platform"] = "XHS"
    elif failure == "nickname":
        row.update(nickName="dy_test", platformNo="other")
    elif failure == "duplicate":
        data["rows"].append(dict(row))
        data["total"] = 2
    exit_code, reason = {"blocked": (76, "限流"), "login": (77, "重新登录"), "account": (79, "账号与配置不符")
                         }.get(failure, (0, "聚水潭"))
    install(exit_code)
    out = env.call("propose_platform_action", ASK)
    assert out.error and not env.rows() and reason in out.text, out.text
    assert not any("channel-goods-list" in c["argv"] for c in node.calls())


def test_rate_limit_on_first_product_stops_dy_batch(shop):
    env, node, configure, _ = shop
    configure(ACTIVE)
    rules = json.loads(node.rules_file.read_text(encoding="utf8"))
    node.rules([rule(["channel-goods-list"], exit=76), *rules])
    out = env.call("propose_platform_action", ASK)
    assert out.error and "抖音限流" in out.text and "dy.channel_goods" not in out.text
    assert not env.rows()
    assert sum("channel-goods-list" in c["argv"] for c in node.calls()) == 1


@pytest.mark.parametrize("conflict", ["rejected", "other_owner", "other_heard"])
def test_jst_lookup_never_overrides_dossier_conflicts(shop, conflict):
    from contextlib import closing
    from src.agent import dossier
    from platform_fakes import DY_UID
    env, node, _, install = setup_find(shop)
    with closing(dossier.Dossiers(env.settings.agent_home / "dossiers.db")) as store:
        if conflict == "other_owner":
            store.add_fact(store.create("其他买手"), "dy_uid", DY_UID, state="confirmed", source="测试", who="店主")
        else:
            value = DY_UID if conflict == "rejected" else str(int(DY_UID)+1)
            store.add_fact(1, "dy_uid", value, state="heard", source="测试", who="店主")
            if conflict == "rejected":
                with store.db:
                    store.db.execute("UPDATE facts SET state='rejected' WHERE kind='dy_uid'")
    install()
    out = env.call("propose_platform_action", ASK)
    assert out.error and not env.rows() and "档案冲突" in out.text and DY_UID not in out.text
    assert not any("channel-goods-list" in c["argv"] for c in node.calls())
