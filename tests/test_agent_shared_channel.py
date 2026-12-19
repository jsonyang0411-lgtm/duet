"""A changing fake shop. No platform SDK, network, credentials, or real customer."""
import json
import time
from contextlib import closing
from pathlib import Path

import pytest

import platform_fakes as f
from agent_writes_support import Env
from src.agent import dossier, shared_channel as sc

U = [f.DY_UID, "5100000000000003"]
W = [f.WX_CREATOR, f.WX_CREATOR2]
D, X, C = f.DY_ITEM, f.WX_ITEM, f.DY_CHANNEL
P = "【云朵专属】"
A = "3700000000000000001"
TEXT = "大小号绑同一条链接，佣金 25%，共享主库存，报名活动，抖音和视频号到手价对齐，渠道价170，" + P
ASK = dict(action=sc.ACTION, item_id=D, creator_platform_id=U[0], additional_uids=U, wx_item_id=X,
           wx_creator_ids=W, commission_rate=25, title_prefix=P, channel_price=170)
S = [(str(int(f.DY_SKU)+i), str(2000000000000001+i), "Z9990101001"+color+"-M") for i, color in enumerate("AB")]


class Shop:
    def __init__(self, env):
        self.env = env
        self.bound, self.members, self.plans, self.prices, self.writes = [], [], [], [], []
        self.created = False
        self.status, self.review, self.estimate, self.scope = 0, 8, 14400, 2
        self.partial = self.timeout = self.extra = False
        self.begin = int(time.time())-30

    def offer(self, text=TEXT, by="operator", **kwargs):
        ctx = self.env.ctx()
        ctx.by, ctx.shared_request = by, text
        return self.env.call("propose_platform_action", ASK | kwargs, ctx)

    def approve(self):
        return self.env.proposals.operator_line("s1", "执行 1")

    def run(self, argv, platform, execute):
        assert execute == ("--execute" in argv)
        data = self.answer(argv, platform, execute)
        return self.env.platforms.CliRun(argv, 0, json.dumps(data), "", .1)

    def answer(self, args, platform, write):
        if args[1] == str(sc.MEMBERS):
            return dict(product=D, shop=args[3], uids=args[4:], complete=True,
                        rows=[dict(uid=u, rate=25, strategy="800") for u in self.members])
        cmd = args[3] if platform == "dy" else args[2]
        opts = dict(x[2:].split("=", 1) for x in args if x.startswith("--") and "=" in x)
        uid = opts.get("appid")
        ids = opts.get("uid", "").split(",")
        result = "VERIFIED_SUCCESS" if write else "PREVIEW"
        if write:
            self.writes.append(cmd)
        if cmd == "channel-goods-list":
            hits = self.created and ("uid" not in opts or ids[0] in self.bound)
            if "--stock-details" in args:
                d = dict(productId=D, channelId=C, shared=True, title=P+"测试贝雷帽 秋冬羊毛款",
                         creators={u: "云" for u in self.bound},
                         skus=[dict(id=k, code=c, priceFen=17000, sale=10, stock=0) for k, x, c in S])
                return dict(complete=True, rows=[d] if hits else [])
            data = f.dy_bound_list(*([(C, 2)] if hits else []), uid=ids[0])
            for r in data["rows"]:
                r.update(kolExclusive=False, shareMainStock=True)
            return data
        if cmd == "promotion-strategy-create-designated":
            assert ids == sorted(set(U) - set(self.members))
            if write:
                self.members.extend(ids)
            return f.dy_result(cmd, [f.dy_row(D, result)], executed=write,
                               creators=dict(check=dict(verdicts=[dict(uid=u, addable=True) for u in ids])),
                               commission=dict(perProduct=[dict(productId=D, ratio=25)]))
        if cmd == "channel-goods-create":
            if "agreement" not in opts:
                return f.dy_read_preview([(k, c, "190", 15) for k, _, c in S], prefix=P)
            plan = json.loads(Path(opts["agreement"]).read_text(encoding="utf-8"))
            assert plan["saleChannel"] == "kol" and all("stock" not in r for r in plan["skus"])
            if write:
                assert not self.created and set(self.members) == set(U)
                self.created = True
                if self.timeout:
                    raise TimeoutError()
                return f.dy_result(cmd, [f.dy_row(D, result)], executed=True,
                                   channelGoods=dict(created=dict(channelId=C, productId=D)))
            return f.dy_agreed_preview([(k, c, "190", "170", None, 15) for k, _, c in S], prefix=P, sale="kol")
        if cmd == "channel-goods-bind":
            assert not any("all-creators" in x for x in args)
            add = sorted(set(U)-set(self.bound))
            assert ids == (add or U)
            g = dict(channel=dict(channelId=C, productId=D, channelType=4, kolExclusive=False, status=2),
                     detail=dict(scope=self.scope), boundBefore=len(self.bound), exclusive=False, leavesAllCreators=False,
                     requestBody=dict(productID=D, channelID=C, authorIDs=U + (["888"] if self.extra else []),
                                      isSelfAll=False, addAuthorIDs=add, delAuthorIDs=[]) if add else None)
            if write:
                assert add
                self.bound.extend(add[:1] if self.partial else add)
            rows = [f.dy_row(u, result) if add else f.dy_row("already-bound:"+u, "NO_CHANGE_NEEDED") for u in ids]
            return f.dy_result(cmd, rows, executed=write, channelGoods=g)
        if cmd == "campaign-products":
            row = dict(channelId=C, mainProductId=D, statusForBusiness=self.status, pendingReview=self.status == 3,
                       recordId="123", instantDiscount=1500)
            return dict(activity=dict(id=A), type="channel", tab="applied", list=dict(complete=True),
                        rows=[row] if self.status else [])
        if cmd == "campaign-apply":
            assert not self.status and sorted(self.bound) == U
            if write:
                self.status = self.review
            product = dict(channelId=C, mainProductId=D, skus=[dict(skuId=k, mainPrice=19000, defaultApplyPrice=17000,
                                                                   estimatePriceChecked=self.estimate) for k, _, _ in S])
            return f.dy_result(cmd, [f.dy_row(C, result)], executed=write, type="channel",
                               activity=dict(id=A), discount=dict(percent=15), products=[product])
        if cmd == "item-catalog":
            assert opts["spu"] == X and "--on-sale" in args
            rows = [f.wx_sku(x, c, c, 190) for _, x, c in S]
            return dict(f.wx_catalog(f.wx_row(X, "示例帽子", 190, rows)), identity=dict(verdict="MATCH", expected=f.WX_SHOP))
        if cmd == "plan-list":
            return f.wx_plan_list(X, *[f.wx_plan_entry(appids=[u]) for u in self.plans])
        if cmd == "ex-list":
            rows = [f.wx_listed(X, 3, appid=u, begin=self.begin) for u in self.prices]
            for r in rows:
                r["skus"] = [dict(skuId=x, priceFen=14400) for k, x, c in S]
            return f.wx_ex_list(*rows)
        if cmd == "plan-add":
            if write:
                assert uid not in self.plans and self.status == 8
                self.plans.append(uid)
            return f.wx_plan_add(f.wx_plan_row(X, result), execute=write, talent=f.wx_talent(uid))
        if cmd == "ex-add":
            assert uid in self.plans, "平台只允许已生效的带货者预览专属价"
            if write:
                assert uid in self.plans and uid not in self.prices
                self.prices.append(uid)
            rows = [f.wx_sku_row(x, c, c, 190, 14400) for k, x, c in S]
            return f.wx_ex_add(f.wx_ex_row(X, result, appid=uid, skus=rows), execute=write)
        pytest.fail(cmd)


@pytest.fixture
def shop(tmp_path, monkeypatch):
    node = f.FakeNode(tmp_path/"fake", monkeypatch, python_cli=True)
    cfg = node.settings(wx=str(node.wx), wx_expect_shop=f.WX_SHOP, dy_expect_shop_id="1234567",
                        dy_campaign=dict(id=A, discount=15, until="2099-01-01"))["platforms"]
    env = Env(tmp_path, monkeypatch, cfg)
    cat = {}
    for n, (key, item) in enumerate([("dy", D), ("wx", X)]):
        cat[key] = dict(items=[dict(id=item, title="云", price="190",
                                    skus=[dict(id=s[n], price="190", name=s[2], code=s[2]) for s in S])])
    (env.prm/"kb/products.json").write_text(json.dumps(dict(platforms=cat)), encoding="utf-8")
    with closing(dossier.Dossiers(env.settings.agent_home/"dossiers.db")) as db:
        cid = db.create("云")
        for value in U + W:
            db.add_fact(cid, "dy_uid" if value in U else "wx_id", value, state="confirmed", source="模拟", who="店主")
    shop = Shop(env)
    monkeypatch.setattr(env.platforms, "_runner", lambda *args: shop.run)
    yield shop
    env.proposals._db.close()


def test_one_approval(shop):
    out = shop.offer()
    assert not out.error, out.text
    card = shop.env.proposals.card("s1", 1)
    assert not shop.writes and all(v in card for v in (P, "170", "144", "共享", "立减 15%", "补绑"))
    assert not any(uid in card for uid in U+W)
    reply = shop.approve()
    assert shop.env.state() == "done", reply
    assert shop.writes == ["promotion-strategy-create-designated", "channel-goods-create", "channel-goods-bind",
                           "campaign-apply", "plan-add", "ex-add", "plan-add", "ex-add"]
    assert "weixinstore" in str(reply) and "jinritemai" in str(reply)
    shop.approve()
    assert len(shop.writes) == 8


@pytest.mark.parametrize("bound", [[], U[:1], U])
def test_reuse_and_only_fill_holes(shop, bound):
    shop.created, shop.bound, shop.members = True, list(bound), list(U)
    shop.status, shop.plans, shop.prices = 8, list(W), list(W)
    out = shop.offer()
    assert not out.error, out.text
    assert "复用" in shop.env.proposals.card("s1", 1)
    assert shop.offer().error
    shop.env.proposals._db.close()
    shop.env.reopen()
    reply = shop.approve()
    assert shop.env.state() == "done", reply
    assert shop.writes == ([] if bound == U else ["channel-goods-bind"])


@pytest.mark.parametrize("issue", ["partial", "timeout", "estimate", "pending", "reject", "extra", "all"])
def test_stop_and_never_repeat(shop, issue):
    if issue in ("partial", "timeout", "extra"):
        setattr(shop, issue, True)
    elif issue == "estimate":
        shop.estimate = 14500
    elif issue == "all":
        shop.scope = 1
    else:
        shop.review = 3 if issue == "pending" else 10
    assert not shop.offer().error
    reply = shop.approve()
    assert shop.env.state() == "unknown", reply
    if issue in ("reject", "pending"):
        assert ("驳回" if issue == "reject" else "待审") in str(reply)
    assert shop.writes.count("campaign-apply") == int(issue in ("pending", "reject"))
    assert "plan-add" not in shop.writes and "weixinstore" not in str(reply)
    before = list(shop.writes)
    shop.env.proposals._db.close()
    shop.env.reopen()
    shop.approve()
    assert shop.offer().error
    assert shop.writes == before


@pytest.mark.parametrize("text,kwargs", [
    ("给这款开链接", {}), ("不要共链", {}), (TEXT, {"by": "look"}), (TEXT, {"additional_uids": U[:1]}),
    (TEXT, {"additional_uids": ["800000000"]}), (TEXT, {"wx_creator_ids": W[:1]}),
    (TEXT, {"commission_rate": 26}), (TEXT, {"title_prefix": "【另一个】"}),
    (TEXT, {"channel_price": 169}), (TEXT.replace("170", "150"), {"channel_price": 150}),
    (TEXT, {"action": "dy.channel_goods"}), (TEXT, {"stock_per_sku": 1}),
], ids=["implicit", "negative", "group", "single", "unknown", "wx-account", "rate", "prefix",
        "price", "floor", "split", "stock"])
def test_scoped_request_only(shop, text, kwargs):
    assert shop.offer(text, **kwargs).error
    assert not shop.env.rows() and not shop.writes


def test_changed_accounts_after_preview(shop):
    assert not shop.offer().error
    with closing(dossier.Dossiers(shop.env.settings.agent_home/"dossiers.db")) as db:
        db.set_state(1, "dy_uid", U[1], "rejected", source="模拟", who="店主")
    shop.approve()
    assert not shop.writes and shop.env.state() == "stale"


def test_changed_binding_or_unrelated_creator(shop):
    assert not shop.offer().error
    shop.created, shop.bound = True, [U[0]]
    shop.approve()
    assert not shop.writes and shop.env.state() == "proposed"
    shop.bound.append("8200000000")
    shop.approve()
    assert not shop.writes and shop.env.state() == "stale"


def test_bridge_reads_only_designated_members(tmp_path):
    import shutil
    import subprocess
    node = shutil.which("node")
    if not node:
        pytest.skip("Node required for offline ESM test")
    src = tmp_path / "src"
    buyin = src / "commands/buyin"
    buyin.mkdir(parents=True)
    (src/"sites.mjs").write_text("export const SITES = {buyin:'test'}", encoding="utf-8")
    (src/"commands/request-options.mjs").write_text("""
        export function makeTransport(site, opts) {
            if(site !== 'test' || opts['expect-shop-id'] !== '17') throw Error()
            return {close(){}}
        }""", encoding="utf-8")
    (buyin/"promotion-strategy-common.mjs").write_text("""
        export const readStrategyRows = () => ({complete:true, duplicates:[], rows:[
            {strategyId:'3',kind:2,status:1,cosRatioType:1,cosRatio:25,endTime:'3000-01-01 00:00:00'}]})
    """, encoding="utf-8")
    (buyin/"promotion-layered-common.mjs").write_text("""
        export const LONG_TERM='3000-01-01 00:00:00', APP_ID={douyin:1128}, TYPE={fixed:1}
        export const readKolList = () => ({complete:true,total:2,creators:['11','22'].map(uid =>
            ({uid,appId:1128,addTime:'2025',nowTime:'2026',delTime:LONG_TERM}))})
    """, encoding="utf-8")
    raw = subprocess.check_output([node, str(sc.MEMBERS), "888", "17", "11", "33"], cwd=tmp_path)
    assert json.loads(raw)["rows"] == [{"uid": "11", "strategy": "3", "rate": 25}]


def test_dossier_read_to_card_without_exposing_uids(shop):
    from src.agent.tools import dossier_tools
    ctx = shop.env.ctx(known=set())
    ctx.by, ctx.shared_request = "operator", TEXT
    tools = dossier_tools.Tools(shop.env.settings)
    with closing(tools.store):
        text = tools.read(ctx, dict(creator="#1")).text
    assert all("…"+u[-4:] in text and u not in text for u in U)
    args = dict(ASK, creator_platform_id="…"+U[0][-4:], additional_uids=["…"+U[1][-4:]])
    out = shop.env.call("propose_platform_action", args, ctx)
    assert not out.error, out.text
    assert json.loads(shop.env.rows()[0]["payload"])["action"]["uids"] == U
    ctx.shared_uids.add("9123456789000003")
    with pytest.raises(sc.ToolError, match="歧义"):
        sc.request(ctx, args)


def test_done_is_reused_as_read_only(shop):
    assert not shop.offer().error
    shop.approve()
    writes = list(shop.writes)
    assert not shop.offer().error
    reply = shop.env.proposals.operator_line("s1", "执行 2")
    assert shop.env.state(bundle=2) == "done", reply
    assert shop.writes == writes


def test_same_approval_key_after_connection_loss(shop, tmp_path):
    assert not shop.offer().error
    p = shop.env.proposals
    item = p._items(1)[0]
    shop.timeout = True
    cfg = shop.env.platforms.config(shop.env.settings.config)
    args = (shop.env.settings, shop.env.platforms, cfg, tmp_path/"ledger", item, "c"*32)
    assert sc.apply(*args)[0] == "unknown"
    writes = list(shop.writes)
    assert sc.apply(*args)[0] == "unknown"
    assert shop.writes == writes


@pytest.mark.parametrize("issue", ["partial", "pending", "rejected", "changed-price", "pending-removal",
                                  "duplicate-plan", "wrong-shop", "missing-color", "stock", "other-title",
                                  "member-rate", "wrong-member", "unreadable"])
def test_existing_evidence_must_cover_every_member_and_color(shop, issue, monkeypatch):
    shop.created, shop.bound, shop.members = True, list(U), list(U)
    shop.status, shop.plans, shop.prices = 8, list(W), list(W)
    real = shop.answer

    def answer(args, platform, write):
        data = real(args, platform, write)
        if "ex-list" in args:
            if issue == "partial":
                data["complete"] = False
            if issue in ("pending", "rejected"):
                data["rows"][1]["status"] = 11 if issue == "pending" else 13
            if issue == "changed-price":
                data["rows"][1]["skus"][1]["priceFen"] += 100
            if issue == "wrong-shop":
                data["identity"]["expected"] = W[0]
        if "plan-list" in args:
            if issue == "pending-removal":
                data["rows"][0]["talents"][0]["pendingChange"] = True
            if issue == "duplicate-plan":
                data["rows"].append(data["rows"][0])
        if "--stock-details" in args:
            if issue == "missing-color":
                data["rows"][0]["skus"].pop()
            if issue == "stock":
                data["rows"][0]["shared"] = False
            if issue == "other-title":
                data["rows"][0]["title"] = "别家的帽子"
        if str(sc.MEMBERS) in args:
            if issue == "member-rate":
                data["rows"][1]["rate"] = 27
            if issue == "wrong-member":
                data["rows"][1]["uid"] = "99"
            if issue == "unreadable":
                data["complete"] = False
        return data

    monkeypatch.setattr(shop, "answer", answer)
    out = shop.offer()
    assert out.error and not shop.writes and not shop.env.rows(), out.text


def test_wx_approval_pending_does_not_produce_a_success_receipt(shop, monkeypatch):
    real = shop.answer

    def answer(args, platform, write):
        data = real(args, platform, write)
        if "ex-list" in args and len(data["rows"]) == 2:
            data["rows"][1]["status"] = 11
        return data

    monkeypatch.setattr(shop, "answer", answer)
    assert not shop.offer().error
    reply = shop.approve()
    assert shop.env.state() == "unknown" and "待审" in str(reply)
    assert "weixinstore" not in str(reply) and shop.writes.count("campaign-apply") == 1


def test_standard_price_no_custom_authority_and_no_wx_without_request(shop, monkeypatch):
    real = shop.answer

    def answer(args, platform, write):
        assert platform == "dy"
        data = real(args, platform, write)
        if any(x.startswith("--agreement=") for x in args):
            for row in data["channelGoods"]["skus"]:
                row["channelPrice"] = "171"
        return data

    monkeypatch.setattr(shop, "answer", answer)
    out = shop.offer("大小号共用一个抖音链接，报名活动", channel_price=None, wx_item_id=None, wx_creator_ids=[])
    assert not out.error, out.text
    card = shop.env.proposals.card("s1", 1)
    assert "渠道 171" in card and "到手 145" in card and "视频号" not in card


def test_floor_and_expired_campaign_are_blocking(shop, monkeypatch):
    monkeypatch.setattr(sc, "locks", lambda: {S[1][2][:11]: 15000})
    out = shop.offer()
    assert out.error and "锁价" in out.text
    monkeypatch.setattr(shop.env.platforms, "dy_campaign", lambda *_: None)
    assert "有效大促" in shop.offer().text and not shop.writes


def test_in_flight_approval_cannot_be_replaced(shop):
    assert not shop.offer().error
    p = shop.env.proposals
    item = p._items(1)[0]
    p._set(item["id"], state="executing")
    assert shop.offer().error
    shop.approve()
    assert not shop.writes


@pytest.mark.parametrize("phase", ["catalog", "after-plan"])
def test_live_wx_prices_cannot_drift(shop, phase, monkeypatch):
    real = shop.answer

    def answer(args, platform, write):
        data = real(args, platform, write)
        if phase == "catalog" and "item-catalog" in args:
            data["rows"][0]["skus"][1]["price"] = 188
        if phase == "after-plan" and "ex-add" in args and not write:
            data["rows"][0]["skus"][1]["exPriceFen"] = 14300
        return data

    monkeypatch.setattr(shop, "answer", answer)
    if phase == "catalog":
        assert shop.offer().error and not shop.writes
    else:
        assert not shop.offer().error
        shop.approve()
        assert shop.env.state() == "unknown"
        assert shop.writes[-1] == "plan-add" and "ex-add" not in shop.writes


def test_same_link_in_single_account_conversation_is_not_multi_account():
    assert not sc.requested("还是给她同一条链接就行了")
    assert sc.requested("给这款帽子大小号绑同一条链接，佣金 25%，共享主库存，报名活动，抖音和视频号到手价对齐")


def test_do_not_silently_include_a_third_account(shop):
    with closing(dossier.Dossiers(shop.env.settings.agent_home/"dossiers.db")) as db:
        db.add_fact(1, "dy_uid", "7100000000000004", state="confirmed", source="模拟", who="店主")
    assert shop.offer().error
    out = shop.offer(TEXT + "，只绑 " + "、".join(U))
    assert not out.error, out.text
    shop.approve()
    assert shop.env.state() == "done" and shop.bound == U
