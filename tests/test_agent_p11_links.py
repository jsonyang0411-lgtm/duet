"""P11 ③: a product the live shop list showed goes into the catalogue at once (``backfill``), and a creator's shared short
link becomes a product id (``resolve-link``) without a person opening it.

The assistant's command line runs against the fakes of tests/test_assistant_tool.py (a fake ``node`` for 聚水潭); no test
here reaches the network: every hop of a short link is a fake (``hop=`` / ``link_hop``), every DNS answer too, and the one
connection made is caught before it leaves (``socket.create_connection``).  Every id, code, title and link is made up.
"""

import json
import socket

import pytest

from platform_fakes import DY_ITEM2, TB_ITEM, XHS_ITEM, rule
from test_assistant_tool import pc, run, tool  # noqa: F401  (fixtures)

NEW_XHS = "64f1a2b3c4d5e6f7a8b9c0aa"                 # a 小红书 product not in the catalogue
NEW_XHS_SKU = "64f1a2b3c4d5e6f7a8b9c0ab"
NEW_DY = "3000000000000000999"
NEW_CODE = "A7269901003A-F"
SHOP_XHS, SHOP_TB = "30000011", "30000009"


def live(platform, product, *, code=NEW_CODE, sku=NEW_XHS_SKU, title="测试新款贝雷帽", **extra) -> dict:
    skus = [{"itemCode": code, "shopSkuId": sku, "properties": "黑色", "price": 129}] if code is not None else \
        [{"shopSkuId": sku, "properties": "黑色", "price": 129}]
    return {"platform": platform, "shopId": SHOP_XHS, "productId": product, "title": title, "skus": skus, **extra}


def shops(pc, **more):
    path = pc.home / "config.json"
    config = json.loads(path.read_text(encoding="utf-8"))
    config["platforms"]["jst_shops"].update(more)
    path.write_text(json.dumps(config, ensure_ascii=False), encoding="utf-8")


def catalogue(pc) -> dict:
    return json.loads((pc.ws / "kb" / "products.json").read_text(encoding="utf-8"))


def items(pc, part) -> list:
    return catalogue(pc)["platforms"][part]["items"]


# ── the catalogue: one live product added ────────────────────────────────────────────────────────────────────────

def test_a_live_product_new_to_the_catalogue_is_added_once_and_the_sync_times_stay(tool, pc, capsys):
    before = catalogue(pc)
    pc.node.rules([rule(["shop-goods", "--platform=XHS", f"--product={NEW_XHS}"], live("XHS", NEW_XHS))])
    code, out = run(tool, capsys, "shop-goods", "--platform", "xhs", "--shop", SHOP_XHS, "--product", NEW_XHS, "--json")
    assert code == 0, out
    answer = json.loads(out)
    assert "单款补进商品目录" in answer["catalog_backfill"] and NEW_CODE in answer["catalog_backfill"]
    after = catalogue(pc)
    assert after["synced_at"] == before["synced_at"] and set(after["platforms"]) == set(before["platforms"])
    added = [i for i in after["platforms"]["xhs"]["items"] if i["id"] == NEW_XHS]
    assert len(added) == 1 and added[0]["title"] == "测试新款贝雷帽" and added[0]["price"] == "129.00"
    assert added[0]["skus"] == [{"id": NEW_XHS_SKU, "name": "黑色", "price": "129.00", "code": NEW_CODE}]
    assert added[0]["backfilled_from"] == "shop-goods" and added[0]["backfilled_at"] > before["synced_at"]
    assert after["platforms"]["xhs"]["items"][0] == before["platforms"]["xhs"]["items"][0]      # (the synced ones as they were)
    assert NEW_XHS in (pc.ws / "kb" / "products.md").read_text(encoding="utf-8")
    assert not list((pc.ws / "kb").glob("*.tmp"))
    # the 小红书 口令 plan's index of codes knows it now, and so does `products`
    assert [item["id"] for item, _ in tool.platforms._code_index(after)[NEW_CODE]] == [NEW_XHS]
    code, out = run(tool, capsys, "products", NEW_CODE)
    assert code == 0 and NEW_XHS in out
    # a second read adds nothing
    code, out = run(tool, capsys, "shop-goods", "--platform", "xhs", "--shop", SHOP_XHS, "--product", NEW_XHS, "--json")
    assert code == 0 and "catalog_backfill" not in json.loads(out)
    assert [i["id"] for i in items(pc, "xhs")].count(NEW_XHS) == 1
    code, out = run(tool, capsys, "shop-goods", "--platform", "xhs", "--shop", SHOP_XHS, "--product", NEW_XHS)
    assert code == 0 and "单款补进" not in out


@pytest.mark.parametrize("platform, product, extra, why", [
    ("XHS", NEW_XHS, {"code": None}, "no SKU code"),
    ("KS", "9100000000001", {}, "a platform the catalogue does not keep"),
    ("WXSPH", "9100000000002", {}, "a part not in this catalogue"),
    ("DY", DY_ITEM2, {}, "a product it has"),
    ("XHS", XHS_ITEM, {}, "a product it has"),
])
def test_nothing_is_written_when_there_is_nothing_sure_to_add(tool, pc, capsys, platform, product, extra, why):
    path = pc.ws / "kb" / "products.json"
    before = path.read_bytes()
    pc.node.rules([rule(["shop-goods", f"--product={product}"], live(platform, product, **extra))])
    code, out = run(tool, capsys, "shop-goods", "--platform", platform.lower(), "--shop", SHOP_XHS, "--product", product, "--json")
    assert code == 0, out
    assert "catalog_backfill" not in json.loads(out) and path.read_bytes() == before, why


def test_no_catalogue_no_workspace_or_a_search_writes_nothing(tool, pc, capsys):
    pc.node.rules([rule(["shop-goods", "--platform=ALL"], {"platform": "ALL", "rows": [
        {"platform": "XHS", "shopId": SHOP_XHS, "productId": NEW_XHS, "title": "测试新款贝雷帽", "itemCode": NEW_CODE}]})])
    code, out = run(tool, capsys, "shop-goods", NEW_CODE, "--json")
    assert code == 0 and NEW_XHS not in (pc.ws / "kb" / "products.json").read_text(encoding="utf-8")
    assert tool.backfill({"workspace": None}, live("XHS", NEW_XHS)) == {}
    (pc.ws / "kb" / "products.json").unlink()
    assert tool.backfill({"workspace": pc.ws}, live("XHS", NEW_XHS)) == {}
    assert not (pc.ws / "kb" / "products.json").exists()


def test_a_full_sync_written_meanwhile_is_read_again_and_kept(tool, pc, monkeypatch):
    real, calls = tool.platforms.image_url, []

    def sync_meanwhile(platform, raw):                # (the worker's --sync-products finishes between the read and the write)
        calls.append(raw)
        if len(calls) == 1:
            fresh = catalogue(pc)
            fresh["platforms"]["xhs"]["items"].append({"id": "64f1a2b3c4d5e6f7a8b9c0ff", "title": "同步来的", "price": "1.00",
                                                       "skus": []})
            (pc.ws / "kb" / "products.json").write_text(json.dumps(fresh, ensure_ascii=False, indent=2), encoding="utf-8")
        return real(platform, raw)

    monkeypatch.setattr(tool.platforms, "image_url", sync_meanwhile)
    added = tool.backfill({"workspace": pc.ws}, live("XHS", NEW_XHS))
    assert added["item_id"] == NEW_XHS and len(calls) == 2
    ids = [i["id"] for i in items(pc, "xhs")]
    assert "64f1a2b3c4d5e6f7a8b9c0ff" in ids and NEW_XHS in ids


def test_the_main_picture_comes_only_from_the_platforms_own_cdn_and_a_handcard_finds_the_product(tool, pc, monkeypatch):
    fetched = []

    def fetch(url, platform):
        fetched.append((url, platform))
        return b"\xff\xd8\xff" + b"0" * 64

    monkeypatch.setattr(tool.platforms, "fetch_image", fetch)
    elsewhere = tool.backfill({"workspace": pc.ws}, live("DY", NEW_DY, sku="4000000000000000999", pic="https://evil.example/x.jpg"))
    assert fetched == [] and "主图这次没拿到" in elsewhere["note"]
    assert "image_file" not in next(i for i in items(pc, "dy") if i["id"] == NEW_DY)
    other = "3000000000000000998"
    added = tool.backfill({"workspace": pc.ws}, live("DY", other, sku="4000000000000000998",
                                                     pic="http://p3-aio.ecombdimg.com/obj/test-hat.jpeg"))
    assert fetched == [("https://p3-aio.ecombdimg.com/obj/test-hat.jpeg", "dy")]
    assert added["picture"] == f"assets/products/dy-{other}.jpg" and (pc.ws / added["picture"]).is_file()
    assert "主图" not in added["note"]
    from src.prm import handcards
    known = handcards.catalog_info(pc.ws)["items"]
    assert known[other]["image_file"] == added["picture"] and known[other]["skus"][0]["code"] == NEW_CODE
    assert NEW_DY in known                                    # (recognised: only its picture is still to come)


def test_a_title_missing_from_the_live_answer_is_taken_from_the_same_code_elsewhere(tool, pc):
    code = catalogue(pc)["platforms"]["dy"]["items"][1]["skus"][0]["code"]
    added = tool.backfill({"workspace": pc.ws}, live("XHS", NEW_XHS, code=code, title=""))
    assert added and next(i for i in items(pc, "xhs") if i["id"] == NEW_XHS)["title"] == "测试贝雷帽 秋冬羊毛款"


# ── a shared short link: only the short-link hosts, only public addresses ───────────────────────────────────────────

@pytest.mark.parametrize("url, expect", [
    ("https://item.taobao.com/item.htm?id=1091876900095&spm=a.b", ("tb", "1091876900095")),
    ("https://detail.tmall.com/item.htm?ut_sk=x&id=9000123456789", ("tb", "9000123456789")),
    ("https://a.m.taobao.com/i9000123456789.htm?sourceType=item", ("tb", "9000123456789")),
    ("https://haohuo.jinritemai.com/ecommerce/trade/detail/index.html?id=3000000000000000102&origin_type=604",
     ("dy", "3000000000000000102")),
    ("https://www.xiaohongshu.com/goods-detail/64f1a2b3c4d5e6f7a8b9c0d1?xhsshare=CopyLink", ("xhs", "64f1a2b3c4d5e6f7a8b9c0d1")),
    ("https://www.xiaohongshu.com/discovery/item/64f1a2b3c4d5e6f7a8b9c0d1", ("", "")),
    ("https://www.iesdouyin.com/share/video/7000000000000000000/", ("", "")),
    ("https://item.taobao.com.evil.example/item.htm?id=1091876900095", ("", "")),
    ("https://evil.example/?id=1091876900095", ("", "")),
])
def test_a_product_page_address_names_its_platform_and_id(tool, url, expect):
    assert tool.link_product(url) == expect


def answers(*addresses):
    return lambda host, port, family=0, kind=0: [(socket.AF_INET6 if ":" in a else socket.AF_INET, kind, 6, "", (a, port))
                                                 for a in addresses]


@pytest.mark.parametrize("addresses", [("127.0.0.1",), ("10.1.2.3",), ("192.168.1.10",), ("172.16.0.5",), ("169.254.169.254",),
                                       ("100.64.0.1",), ("0.0.0.0",), ("::1",), ("fe80::1",), ("fd00::1",), ("::ffff:127.0.0.1",),
                                       ("203.0.113.9", "10.0.0.1"), ("224.0.0.1",)])
def test_a_short_link_host_answering_with_an_address_inside_is_not_connected_to(tool, addresses):
    with pytest.raises(tool.Refused, match="内网 / 本机"):
        tool.public_address("e.tb.cn", resolve=answers(*addresses))


def test_a_public_address_is_the_one_connected_to_and_the_connection_is_https_to_it(tool, monkeypatch):
    assert tool.public_address("e.tb.cn", resolve=answers("2400:da00::6666", "106.11.0.5")) == "106.11.0.5"
    assert tool.public_address("v.douyin.com", resolve=answers("198.18.0.7")) == "198.18.0.7"     # (a proxy's fake-ip)
    with pytest.raises(tool.Refused, match="解析不了"):
        tool.public_address("e.tb.cn", resolve=lambda *a: (_ for _ in ()).throw(socket.gaierror("no name")))
    opened = []
    monkeypatch.setattr(tool.socket, "getaddrinfo", answers("106.11.0.5"))

    def create_connection(address, timeout=None, *rest):
        opened.append((address, timeout))
        raise OSError("caught before it left")

    monkeypatch.setattr(tool.socket, "create_connection", create_connection)
    with pytest.raises(tool.Refused, match="短链打不开"):
        tool.link_hop("https://e.tb.cn/h.TEST01?tk=AbCd", 5.0)
    assert opened == [(("106.11.0.5", 443), 5.0)]


def hops(*answers_in_order):
    """A fake hop: each call gets the next ``(status, location, body)``; the urls asked are kept."""
    asked = []

    def hop(url, timeout):
        asked.append((url, timeout))
        return answers_in_order[len(asked) - 1]

    hop.asked = asked
    return hop


def test_a_taobao_short_link_page_a_douyin_redirect_and_a_xiaohongshu_redirect_each_give_the_product(tool):
    page = b"<script>var url = 'https:\\/\\/a.m.taobao.com\\/i9000123456789.htm?price=1&amp;sourceType=item';</script>"
    hop = hops((200, "", page))
    got = tool.resolve_link("【淘宝】限时 http://e.tb.cn/h.TEST01?tk=AbCd CZ0001「测试贝雷帽」点击链接直接打开", 5.0, hop=hop)
    assert got == {"platform": "tb", "item_id": TB_ITEM, "hops": 1}
    assert hop.asked == [("https://e.tb.cn/h.TEST01?tk=AbCd", 5.0)]                 # (https, only the short link's own host)
    hop = hops((302, "https://haohuo.jinritemai.com/ecommerce/trade/detail/index.html?id=3000000000000000102", b""))
    assert tool.resolve_link("https://v.douyin.com/TEST01/", hop=hop) == {"platform": "dy", "item_id": "3000000000000000102", "hops": 1}
    hop = hops((301, "https://xhslink.com/m/TEST02", b""), (307, f"https://www.xiaohongshu.com/goods-detail/{XHS_ITEM}?x=1", b""))
    assert tool.resolve_link("http://xhslink.com/a/TEST01", hop=hop)["item_id"] == XHS_ITEM and len(hop.asked) == 2
    direct = hops()
    assert tool.resolve_link("https://item.taobao.com/item.htm?id=1091876900095", hop=direct)["item_id"] == "1091876900095"
    assert direct.asked == []                                                         # (a product page: nothing opened)


@pytest.mark.parametrize("words, answers_in_order, said", [
    ("https://evil.example/h.TEST01", (), "不展开这个链接"),
    ("http://127.0.0.1:8080/admin", (), "不展开这个链接"),
    ("https://e.tb.cn.evil.example/h.TEST01", (), "不展开这个链接"),
    ("https://e.tb.cn@evil.example/h.TEST01", (), "不展开这个链接"),
    ("她说看看这个", (), "没看到链接"),
    ("https://xhslink.com/a/TEST01", ((302, "https://www.xiaohongshu.com/discovery/item/64f1a2b3c4d5e6f7a8b9c0d1", b""),),
     "小红书的链接，但不是商品页"),
    ("https://v.douyin.com/TEST01/", ((302, "http://10.0.0.8/internal?id=3000000000000000102", b""),), "不展开这个链接"),
    ("https://e.tb.cn/h.TEST01", ((200, "", b"<html>nothing here</html>"),), "页面里看不出是哪个商品"),
    ("https://e.tb.cn/h.TEST01", ((404, "", b""),), "平台回了 404"),
    ("https://e.tb.cn/h.TEST01", tuple((302, "https://m.tb.cn/h.again", b"") for _ in range(5)), "跳了太多次"),
])
def test_what_cannot_be_told_or_is_not_a_short_link_host_is_refused_and_never_opened(tool, words, answers_in_order, said):
    hop = hops(*answers_in_order)
    with pytest.raises(tool.Refused, match=said):
        tool.resolve_link(words, hop=hop)
    assert all(url.split("/")[2] in tool.LINK_HOSTS for url, _ in hop.asked)
    assert len(hop.asked) <= tool.LINK_HOPS


def test_resolve_link_answers_with_the_catalogues_codes_and_reads_nothing_live_when_it_has_them(tool, pc, capsys, monkeypatch):
    monkeypatch.setattr(tool, "link_hop", hops((302, f"https://haohuo.jinritemai.com/views/product/item2?id={DY_ITEM2}&x=1", b"")))
    code, out = run(tool, capsys, "resolve-link", "https://v.douyin.com/TEST01/", "--json")
    assert code == 0, out
    answer = json.loads(out)
    assert answer["platform"] == "dy" and answer["item_id"] == DY_ITEM2 and answer["live"] is None
    assert answer["page"] == f"https://haohuo.jinritemai.com/views/product/item2?id={DY_ITEM2}"      # (no share parameters)
    assert [s["code"] for s in answer["catalog"]["skus"]] == [c for c in (s.get("code") for s in items(pc, "dy")[1]["skus"]) if c]
    assert "按她的图认" in answer["note"] and "TEST01" not in out
    assert not [c for c in pc.node.calls() if "shop-goods" in c["argv"]]


def test_resolve_link_reads_the_live_goods_of_that_shop_when_the_catalogue_has_no_codes_and_keeps_a_new_one(tool, pc, capsys,
                                                                                                           monkeypatch):
    shops(pc, tb=SHOP_TB)
    new_tb = "9000123456799"
    monkeypatch.setattr(tool, "link_hop", hops((200, "", f"location.href='https://item.taobao.com/item.htm?id={new_tb}'".encode())))
    pc.node.rules([rule(["shop-goods", "--platform=TB", f"--shop={SHOP_TB}", f"--product={new_tb}"],
                        {"platform": "TB", "shopId": SHOP_TB, "productId": new_tb, "title": "测试淘宝新款",
                         "skus": [{"itemCode": NEW_CODE, "shopSkuId": "tb-sku-9", "properties": "黑色", "price": 159}]})])
    code, out = run(tool, capsys, "resolve-link", "https://e.tb.cn/h.TEST01?tk=AbCd", "--json")
    assert code == 0, out
    answer = json.loads(out)
    assert answer["catalog"] is None and answer["live"]["skus"][0]["code"] == NEW_CODE and answer["live_why"] == ""
    assert "单款补进商品目录" in answer["catalog_backfill"]
    assert next(i for i in items(pc, "tb") if i["id"] == new_tb)["skus"][0]["code"] == NEW_CODE
    calls = [c["argv"] for c in pc.node.calls() if "shop-goods" in c["argv"]]
    assert len(calls) == 1 and not any("--execute" in a for a in calls[0])


def test_resolve_link_without_the_shops_id_says_so_and_a_refusal_is_one_line(tool, pc, capsys, monkeypatch):
    monkeypatch.setattr(tool, "link_hop", hops((200, "", f"'https://item.taobao.com/item.htm?id={TB_ITEM}'".encode())))
    code, out = run(tool, capsys, "resolve-link", "https://e.tb.cn/h.TEST01", "--json")
    answer = json.loads(out)
    assert code == 0 and answer["catalog"]["title"] == "连衣裙 夏季" and "jst_shops" in answer["live_why"]
    assert "编码还没查到" in answer["note"]
    code, out = run(tool, capsys, "resolve-link", "https://evil.example/x")
    assert code == 1 and "不展开这个链接" in out and len(out.strip().splitlines()) == 1
    assert not [c for c in pc.node.calls() if "shop-goods" in c["argv"]]                # (no shop of 淘宝 configured: nothing read)
