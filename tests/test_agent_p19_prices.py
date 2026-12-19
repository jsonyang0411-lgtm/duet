"""4 named items through the real preview, offline platform adapters and the approval boundary."""
import json
import time
from contextlib import closing

import pytest

from agent_writes_support import Env
from platform_fakes import (DY_UID, WX_CREATOR, WX_SHOP, XHS_ITEM, XHS_ITEM2, XHS_ITEM3, XHS_NO, XHS_SUB_ACTIVITY,
                            FakeNode, dy_bound_list, rule, wx_ex_list, wx_listed, xhs_coupon, xhs_coupons,
                            xhs_item_prices, xhs_plan_made, xhs_signup_answer, xhs_sku_of)
from test_prm_xhs_named import found, her_plan
from src.agent import dossier, pricecheck
from src.prm import platforms

ITEMS = [XHS_ITEM, XHS_ITEM2, XHS_ITEM3, "64f1a2b3c4d5e6f7a8b9ca01"]
LIST = [468, 339, 254, 279]
NET = [358, 305, 228, 251]
ASK = dict(action="xhs.direct_plan", creator_platform_id=XHS_NO, items_from="named", styles=ITEMS)


@pytest.fixture
def shop(tmp_path, monkeypatch):
    node = FakeNode(tmp_path / "fake", monkeypatch, python_cli=True)
    cfg = node.settings(wx=str(node.wx), wx_expect_shop=WX_SHOP, xhs_plan_coupons=True,
                        xhs_price_activity={"sub_activity_id": XHS_SUB_ACTIVITY, "until": "2099-01-01"})["platforms"]
    env = Env(tmp_path, monkeypatch, cfg)
    with closing(dossier.Dossiers(env.settings.agent_home / "dossiers.db")) as store:
        cid = store.create("测试买手")
        for kind, val in (("xhs_no", XHS_NO), ("dy_uid", DY_UID), ("wx_id", WX_CREATOR)):
            store.add_fact(cid, kind, val, state="confirmed", source="测试", who="店主")
    cat = {key: {"items": []} for key in ("dy", "wx", "xhs")}
    wx, dy, prices, skus = [], [], [], {}
    for n, item in enumerate(ITEMS):
        count = 4 if not n else 1
        codes = [f"Z9990101{n+1:03d}{'AB'[i//2]}-{'MS'[i%2]}" for i in range(count)]
        product, spu = str(3000000000000000001+n), str(4000000000000000001+n)
        for platform, ident in (("xhs", item), ("dy", product), ("wx", spu)):
            ids = [xhs_sku_of(item, i) if platform == "xhs" else str(int(ident)+200+i) for i in range(count)]
            cat[platform]["items"].append(dict(id=ident, title=f"测试帽{n}", price=str(LIST[n]),
                                              skus=[dict(id=j, code=c, name=c, price=str(LIST[n])) for j, c in zip(ids, codes)]))
        prices.append((item, LIST[n]*100, LIST[n]*100, True))
        skus[item] = [(LIST[n]*100, True)]*count
        row = wx_listed(spu, 3, begin=int(time.time())-100)
        row["skus"] = [dict(skuId=k["id"], priceFen=NET[n]*100) for k in cat["wx"]["items"][-1]["skus"]]
        wx.append(row)
        result = dy_bound_list((str(7200000000000001+n), 2), item=product)
        detail = dict(productId=product, channelId=result["rows"][0]["channelId"], creators={DY_UID: "测试"},
                      skus=[dict(id=k["id"], code=k["code"], priceFen=NET[n]*100) for k in cat["dy"]["items"][-1]["skus"]])
        dy.append(rule(["channel-goods-list", "--stock-details", f"--product-id={product}"],
                       dict(rows=[detail], complete=True)))
        dy.append(rule(["channel-goods-list", f"--product-id={product}", f"--uid={DY_UID}"], result))
    (env.prm / "kb" / "products.json").write_text(json.dumps({"platforms": cat}), encoding="utf-8")

    def configure(rows=(), coupons=(), replacing=False):
        dry = xhs_plan_made("测试买手 4款 定向25%", ITEMS, "INDETERMINATE")
        group, view = her_plan([XHS_ITEM])
        view["stdout"]["items"][0]["coupons"] = len(coupons)
        plans = found([group], [view]) if replacing else found(dry=dry)
        node.rules([*plans, rule(["item"], xhs_item_prices(*prices, skus=skus)),
                    rule(["coupons"], xhs_coupons(*coupons)), rule(["ex-list"], wx_ex_list(*wx)), *dy,
                    *[rule(["probe"], xhs_signup_answer(i, *(rows if i == XHS_ITEM else [])), body=i) for i in ITEMS]])
    yield env, node, configure, wx
    env.proposals._db.close()


ACTIVE = [(i, 3, 398) for i in range(4)]


def test_four_item_replay_and_stale_approval(shop, monkeypatch):
    env, node, configure, wx = shop
    configure()
    out = env.call("propose_platform_action", ASK)
    assert out.error and "缺报" in out.text and "421" in out.text and "358" in out.text and "整条商品" in out.text, out.text
    assert not env.rows()
    configure(ACTIVE)
    out = env.call("propose_platform_action", ASK)
    assert not out.error, out.text
    row, = env.rows()
    assert "price_check" in json.loads(row["payload"])
    card = env.proposals.card("s1", env.turn)
    assert "4/4 SKU" in card and "满398减40" in card and "跨期" in card
    assert all(f"三平台到手 {net} 元" in card for net in NET)
    assert DY_UID not in card and WX_CREATOR not in card
    assert [(r["price"], r["discount"]) for r in json.loads(row["run"])["coupons"]["make"]] == [
        (39800, 4000), (33900, 3400), (25400, 2600), (27900, 2800)]
    wx[0]["skus"][-1]["priceFen"] = 35700
    configure(ACTIVE)
    monkeypatch.setattr(env.platforms, "execute", lambda *a, **kw: pytest.fail("stale card executed"))
    env.proposals.operator_line("s1", "执行 1")
    assert env.state() == "stale"
    assert all("probe" in c["argv"] or "--execute" not in c["argv"] for c in node.calls())


@pytest.mark.parametrize("rows,expected", [(None, "取不到"), ([], "缺报"), (ACTIVE[:2], "部分 SKU"),
                                           ([(1, 2, 398)], "待审"), ([(1, 6, 398)], "失效"),
                                           (ACTIVE, "有效"), (ACTIVE+[(0, 3, 399)], "重复")])
def test_activity_states(rows, expected):
    price = {"min": 46800, "skus": [xhs_sku_of(XHS_ITEM, i) for i in range(4)]}
    got = platforms._signup_rows(xhs_signup_answer(XHS_ITEM, *rows), XHS_ITEM) if rows is not None else None
    state, base = pricecheck.activity(platforms, got, price)
    assert expected in state
    assert base == (39800 if expected == "有效" else 46800 if expected == "缺报" else None)


def test_duplicate_and_incomplete_activity_never_offer_a_card(shop):
    env, node, configure, wx = shop
    for rows, coupons, word in [(ACTIVE[:2], [], "部分 SKU"),
                                (ACTIVE, [xhs_coupon(XHS_ITEM, 39800, 4000, coupon_name="测试买手专属券")], "已有券")]:
        configure(rows, coupons)
        out = env.call("propose_platform_action", ASK)
        assert out.error and word in out.text and not env.rows(), out.text
    wx[0]["promoterId"] = "wx0000000000000002"
    configure(ACTIVE)
    out = env.call("propose_platform_action", ASK)
    assert out.error and "微信专属价" in out.text and not env.rows(), out.text


def test_changed_expiry_requires_new_approval_and_targets_overlap(shop, monkeypatch):
    from src.agent import autonomy, kinds

    env, node, configure, wx = shop
    configure(ACTIVE)
    out = env.call("propose_platform_action", ASK)
    assert not out.error, out.text
    row, = env.rows()
    old = json.loads(row["payload"])
    plan = json.loads(row["run"])
    assert autonomy._platform_why({}, {"payload": old}) == "price_check"
    kind = kinds.PlatformKind(env.settings)
    unchanged = kinds.preview_now(kind, old)
    assert unchanged.ok and kinds.digest_of(unchanged.payload, unchanged.run, unchanged.lines) == row["digest"]
    replace = dict(old, action=dict(ASK, action="xhs.coupon_replace"))
    assert len(set(kind.targets(old, plan)) & set(kind.targets(replace, plan))) == 4
    wx[0]["window"]["endTime"] -= 86400
    configure(ACTIVE)
    monkeypatch.setattr(env.platforms, "execute", lambda *a, **kw: pytest.fail("expired approval used"))
    env.proposals.card("s1", env.turn)
    env.proposals.operator_line("s1", "执行 1")
    updated, = env.rows()
    assert json.loads(updated["payload"])["price_check"] != old["price_check"]
    assert env.state() == "proposed"


def test_channel_campaign_requires_an_effective_record_and_each_channel_sku(shop):
    env, node, configure, wx = shop
    cfg = platforms.config(env.settings.config)
    camp = dict(id="3700000000000000001", discount=15, until=4102444800)
    cfg["dy_campaign"] = camp
    channel, product = "7200000000000001", "3000000000000000001"
    detail = dict(productId=product, channelId=channel, creators={DY_UID: "测试"},
                  skus=[dict(id="1", code="ABC-M", priceFen=42200), dict(id="2", code="ABC-L", priceFen=42100)])
    row = dict(mainProductId=product, channelId=channel, statusForBusiness=8, pendingReview=False,
               recordId="101", instantDiscount=1500)
    applied = dict(activity=camp, type="channel", tab="applied", list=dict(complete=True), rows=[row])
    run = platforms._runner(cfg, None)

    def read():
        node.rules([rule(["--stock-details"], dict(rows=[detail], complete=True)),
                    rule(["channel-goods-list"], dy_bound_list((channel, 2), item=product)),
                    rule(["campaign-products", "--tab=applied", "--type=channel"], applied)])
        return pricecheck._dy(platforms, cfg, run, DY_UID, product, time.time(), dict(dy_percent=None), {})

    result = read()
    assert pricecheck._dy_price(result, "1", "ABC-M")[0] == 35800
    assert pricecheck._dy_price(result, "2", "ABC-L")[0] == 35700
    with pytest.raises(pricecheck.Unclear, match="编码"):
        pricecheck._dy_price(result, "1", "ABC-L")
    row.update(statusForBusiness=2, pendingReview=True)
    with pytest.raises(pricecheck.Unclear, match="待审"):
        read()
    assert all("--execute" not in c["argv"] for c in node.calls())


def test_replace_only_the_verified_old_coupon_and_stop_if_it_changed(shop, monkeypatch):
    env, node, configure, wx = shop
    now = int(time.time())

    def existing(tid):
        return xhs_coupon(XHS_ITEM, 46800, 4700, coupon_name="测试买手专属券", tid=tid, start=now-60, end=now+3600)

    configure(ACTIVE, [existing("TOLD000001")], replacing=True)
    ask = dict(action="xhs.coupon_replace", creator_platform_id=XHS_NO, item_id=XHS_ITEM)
    out = env.call("propose_platform_action", ask)
    assert not out.error, out.text
    row, = env.rows()
    spec = json.loads(row["run"])["coupons"]
    assert spec["old"][0]["template_id"] == "TOLD000001"
    assert spec["make"][0]["price"] == 39800
    env.proposals.card("s1", env.turn)
    configure(ACTIVE, [existing("TOLD000002")], replacing=True)
    monkeypatch.setattr(env.platforms, "execute", lambda *a, **kw: pytest.fail("wrong coupon replaced"))
    env.proposals.operator_line("s1", "执行 1")
    assert env.state() == "proposed"
    assert all("probe" in c["argv"] or "--execute" not in c["argv"] for c in node.calls())
