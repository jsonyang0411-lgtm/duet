"""Offline P15.1 contract tests through the real registry, SQLite approval and CLI boundary."""
from __future__ import annotations

import copy
import json
from pathlib import Path

import pytest

from agent_writes_support import Env
from src.agent import inventory
from src.agent.tools import stock_tools

SHOP = "wx0123456789abcdef"
CREATOR = "wx1111111111111111"


class Store:
    def __init__(self, env):
        self.env = env
        self.main = [{"id": "21", "name": "黑 M", "code": "BLACK", "spot": 8, "pre": 10, "occupied": {"35": 3}}]
        self.links = [{"productId": "11", "channelId": cid, "shared": False, "title": "礼帽", "creators": {"14": nick},
                       "skus": [{"id": "21", "name": "黑 M", "code": "BLACK", "stock": 0, "sale": 0, "priceFen": 12300}]}
                      for cid, nick in (("31", "甲"), ("32", "乙"))]
        self.goods = {"productId": "11", "onSale": True, "title": "礼帽",
                      "skus": [{"skuId": "21", "stock": 2, "spec": "黑 M", "price": 123, "code": "BLACK"}]}
        self.writes = []
        self.complete = True
        self.fail = ""
        self.calls = []
        self.conflict = False

    def __call__(self, argv, cwd, **kw):
        self.calls.append(argv)
        cmd = argv[3] if argv[2] == "fxg" else argv[2]
        opts = dict(s.split("=", 1) for s in argv if "=" in s)
        sending = "--execute" in argv
        if sending:
            self.writes.append(cmd)
        if cmd == self.fail and sending:
            return self.env.platforms.CliRun(argv, None, "", "", 1, stopped="timeout")
        if argv[2] == "fxg":
            assert opts["--expect-shop-id"] == "44"
        else:
            assert opts["--expect-shop"] == SHOP
        result = dict(executed=sending, overall="VERIFIED" if sending else "PREVIEW_ONLY", platformWrites=int(sending))
        if cmd == "channel-goods-list":
            assert not sending and "--stock-details" in argv
            result.update(rows=self.links, complete=self.complete)
        elif cmd == "stock-set":
            result.update(productId="11", rows=self.main)
            if "--batch-changes" in opts:
                desired = copy.deepcopy(self.main)
                for change in json.loads(opts["--batch-changes"]):
                    assert change["id"] == "21"
                    desired[0]["pre" if change["days"] else "spot"] += change["delta"]
                result.update(desired=desired, confirm="a"*64)
                if sending:
                    assert opts["--batch-confirm"] == "a"*64
                    self.main = desired
                    for link in self.links:
                        if link["shared"]:
                            link["skus"][0]["sale"] += change["delta"]
            else:
                assert "--batch-view" in argv and not sending
        elif cmd == "channel-goods-update":
            cid = opts["--channel-id"]
            row = next(c for c in self.links if c["channelId"] == cid)["skus"][0]
            assert json.loads(opts["--expect-stock"]) == {"21": [row["stock"], row["priceFen"]]}
            if sending:
                delta = int(opts.get("--stock-add", 0)) - int(opts.get("--stock-reduce", 0))
                row["sale"] += delta
                row["stock"] += delta
                self.main[0]["occupied"][cid] = row["stock"]
                if self.conflict:
                    self.main[0]["occupied"]["35"] = 4
        elif cmd == "item-catalog":
            assert not sending and opts["--spu"] == "11"
            result.update(rows=[self.goods], complete=self.complete)
        elif cmd == "ex-list":
            result.update(complete=True, rows=[{"spu": "11", "promoterId": CREATOR, "promoter": "甲", "status": 3},
                                               {"spu": "11", "promoterId": SHOP, "promoter": "乙", "status": 3}])
        elif cmd == "item-stock":
            desired = json.loads(Path(opts["--stock"]).read_text())
            item = self.goods["skus"][0]
            row = dict(productId="11", targetId="21", stock=item["stock"], after=desired["21"])
            result.update(rows=[row], confirm="a"*12, sent=sending, outcome="PREVIEW")
            if sending:
                assert opts["--confirm"] == "a"*12
                item["stock"] = desired["21"]
                result.update(outcome="VERIFIED_SUCCESS")
                row.update(outcome=result["outcome"], observed={"stock": item["stock"]})
        else:
            raise AssertionError(cmd)
        return self.env.platforms.CliRun(argv, 0, json.dumps(result), "", 1)


@pytest.fixture
def setup(tmp_path, monkeypatch):
    e = Env(tmp_path, monkeypatch)
    stock_tools.register(e.registry, e.settings)
    shop = Store(e)
    cfg = e.platforms.config({})
    cfg.update(dirs={"wx": tmp_path, "dy": tmp_path}, node="node", dy_expect_shop_id="44", wx_expect_shop=SHOP)
    monkeypatch.setattr(e.platforms, "config", lambda _: cfg)
    monkeypatch.setattr(e.platforms, "run_cli", shop)
    ctx = e.ctx()
    ctx.by = "operator"
    e.scan = lambda source="dy_links", **args: e.call("stock_scan", dict(source=source, **args), ctx)
    e.offer = lambda **opts: e.call("propose_stock", {**dict(scan=ctx.stock_scan.get("scan"), numbers=[1],
                                                            mode="pre", delta=100), **opts}, ctx)
    e.answer = lambda t="执行 1": e.proposals.operator_line("s1", t, lambda *_: None).text
    return e, shop, ctx


def test_two_creators_one_main_product_and_no_replay(setup):
    e, shop, ctx = setup
    assert "符合 2" in e.scan(below=1).text
    assert not e.offer(numbers=[1, 2]).error
    assert not shop.writes
    card = e.proposals.card("s1", ctx.turn)
    assert "10 → 210" in card and "黑 M" in card and "甲" in card and "乙" in card
    assert e.offer().error
    e.reopen()
    assert "调库存已核实" in e.answer()
    e.answer()
    assert shop.writes == ["stock-set", "channel-goods-update", "channel-goods-update"]
    assert shop.main[0]["occupied"] == {"35": 3, "31": 100, "32": 100}
    assert shop.main[0]["spot"] == 8
    assert e.rows()[0]["state"] == "done"


@pytest.mark.parametrize("source", ["wx_main", "wx_links"])
def test_wx_shop_shared_stock_and_temp_cleanup(setup, source):
    e, shop, ctx = setup
    read = e.scan(source, product_id="11")
    assert "符合 1" in read.text
    assert not e.offer(mode="wx", delta=-1).error
    assert "影响" in e.proposals.card("s1", ctx.turn)
    assert not shop.writes
    assert "已核实" in e.answer()
    assert shop.goods["skus"][0]["stock"] == 1 and shop.writes == ["item-stock"]
    assert not list(e.settings.workspace.rglob("stock.json"))


@pytest.mark.parametrize("by", ["look", "ships", "sites"])
def test_creator_cannot_even_scan(setup, by):
    e, shop, ctx = setup
    ctx.by = by
    assert e.scan().error and e.offer().error and not shop.calls


@pytest.mark.parametrize("args", [{"numbers": [0]}, {"numbers": [1, 1]}, {"numbers": [True]}, {"delta": True},
                                  {"delta": 0}, {"delta": 501}, {"scan": "forged"}, {"execute": True}, {"mode": "wx"}])
def test_no_invented_target_or_command(setup, args):
    e, shop, _ = setup
    e.scan()
    assert e.offer(**args).error
    assert not e.rows() and not shop.writes


def test_scope_check_and_cancel(setup):
    e, shop, ctx = setup
    assert "符合 0" in e.scan(below=0).text
    assert e.offer().error
    assert e.scan(product_id="--execute").error
    assert e.scan(creator_id="15").error
    assert not e.scan(creator_id="14").error
    assert not e.offer().error
    e.answer("取消 1")
    e.answer()
    assert not shop.writes
    shop.complete = False
    assert e.scan().error and not ctx.stock_scan


def test_spot_only_and_presale_closed(setup):
    e, shop, _ = setup
    shop.main[0]["pre"] = None
    assert not e.scan("dy_main", product_id="11").error
    assert e.offer().error
    assert not e.offer(mode="spot", delta=-1).error
    assert "已核实" in e.answer()
    assert shop.main[0]["spot"] == 7 and shop.main[0]["pre"] is None


def test_channel_only(setup):
    e, shop, _ = setup
    e.scan()
    assert not e.offer(mode="channel", delta=2).error
    e.answer()
    assert shop.writes == ["channel-goods-update"]
    assert shop.main[0]["pre"] == 10


@pytest.mark.parametrize("what", ["price", "binding", "pre", "shop"])
def test_no_execution_after_change(setup, what):
    e, shop, _ = setup
    e.scan()
    e.offer()
    if what == "price":
        shop.links[0]["skus"][0]["priceFen"] += 1
    elif what == "binding":
        shop.links[0]["creators"] = {}
    elif what == "pre":
        shop.main[0]["pre"] += 1
    else:
        shop.env.platforms.config({})["dy_expect_shop_id"] = "45"
    e.answer()
    assert not shop.writes


@pytest.mark.parametrize("fault", ["channel-goods-update", "stock-set", "other"])
def test_partial_stops_and_locks_against_replay(setup, fault):
    e, shop, _ = setup
    e.scan()
    e.offer()
    shop.fail = fault
    shop.conflict = fault == "other"
    assert "勿重提" in e.answer()
    assert e.rows()[0]["state"] == "unknown"
    e.answer()
    assert shop.writes.count("stock-set") == 1
    e.scan()
    assert e.offer().error


def test_shared_sale_quantity_not_allocation_and_once_only(setup):
    e, shop, ctx = setup
    for link in shop.links:
        link["shared"] = True
        link["skus"][0]["sale"] = 15
    assert "符合 0" in e.scan(below=1).text
    assert "在售15" in e.scan().text
    assert e.offer(numbers=[1, 2]).error
    assert e.offer(mode="channel").error
    assert not e.offer().error
    assert "影响所有共享链接" in e.proposals.card("s1", ctx.turn)
    assert "已核实" in e.answer()
    assert shop.writes == ["stock-set"]
    assert shop.links[1]["skus"][0]["sale"] == 115


def test_paging_uses_one_snapshot_and_invalidates_old_selection(setup, monkeypatch):
    e, shop, ctx = setup
    import dataclasses
    ctx.settings = dataclasses.replace(ctx.settings, stock_max_rows=1)
    assert "offset=1" in e.scan().text
    old = ctx.stock_scan["scan"]
    assert "乙" in e.scan(offset=1).text
    assert len(shop.calls) == 1 and e.offer(scan=old).error
    assert e.scan(offset=1, below=1).error


def test_multiple_products_and_multiple_skus_one_approval(setup, monkeypatch):
    e, shop, ctx = setup
    second = copy.deepcopy(shop.goods)
    second["productId"] = "12"
    second["skus"][0]["skuId"] = "22"
    second["skus"].append(dict(second["skus"][0], skuId="23", code="WHITE", spec="白 L"))
    products = {"11": shop.goods, "12": second}
    done = []
    reads = []

    def goods(cli, pids):
        reads.append(tuple(pids))
        return {k: products[k] for k in pids}

    def links(cli, *args):
        reads.append("ex-list")
        return {k: [[CREATOR, "甲", None]] for k in products}

    monkeypatch.setattr(inventory.StockCLI, "wx_goods", goods)
    monkeypatch.setattr(inventory.StockCLI, "wx_links", links)

    def invoke(cli, pid, desired, confirm=""):
        if confirm:
            done.append(pid)
        return dict(outcome="VERIFIED_SUCCESS" if confirm else "PREVIEW", sent=bool(confirm), confirm="d"*12,
                    rows=[dict(productId=pid, stock=2, targetId=k, after=n, outcome="VERIFIED_SUCCESS",
                               observed={"stock": n}) for k, n in desired.items()])

    monkeypatch.setattr(inventory.StockCLI, "wx_stock", invoke)
    assert "符合 3" in e.scan("wx_links").text
    reads.clear()
    assert not e.offer(numbers=[1, 2, 3], mode="wx").error and not done
    assert reads == [("11", "12"), "ex-list"]
    assert "白 L" in e.proposals.card("s1", ctx.turn)
    assert "已核实" in e.answer() and done == ["11", "12"]
    assert reads == [("11", "12"), "ex-list"] * 2  # fresh on approval, no cross-phase cache


def test_private_session_to_flattened_quote_under_full_autonomy(setup):
    from src.agent import autonomy, tools, watch
    from src.agent.loop import Session
    from src.agent.words import CARD_MARK
    from test_agent_loop import rep

    e, shop, _ = setup

    class Model:
        calls = 0

        def chat(self, system, history, schemas, **kwargs):
            self.calls += 1
            if self.calls == 1:
                return rep("", ("stock_scan", {"source": "dy_links", "below": 1}))
            if self.calls == 2:
                import re
                result = history[-1]["content"][0]["text"]
                token = re.search("查询 ([a-f0-9]+)，", result)[1]
                return rep("", ("propose_stock", dict(scan=token, numbers=[1, 2], mode="pre", delta=100)))
            assert self.calls == 3
            return rep("请核对确认卡")

    session = Session(e.settings, tools.all_tools(e.settings), Model(), e.proposals, say=lambda *_: None)
    session.ctx.by = "operator"
    text = session.turn("抖音缺货的两个链接各加100件7天预售")
    assert CARD_MARK in text and not shop.writes
    verdict = autonomy.evaluate_bundle(e.settings, {"autonomy": {"mode": "full"}}, e.proposals._items(1))
    assert not verdict.auto
    quote = " ".join(text[text.index(CARD_MARK):].split())[:56]
    line = watch.resolve_quoted_approval("执行", quote)
    assert line == "执行 1"
    assert "调库存已核实" in session.turn(line)
    assert shop.writes.count("stock-set") == 1
