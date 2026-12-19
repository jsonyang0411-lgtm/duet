"""选款网站 on the Mac's side (tools/claude_relay/sample_site.py and the worker's three jobs), against the real site
(``sample_site/`` served on 127.0.0.1), the real relay and PRM service, and a fake ``node`` that answers like the 聚水潭
CLI: the catalogue by rule, a creator's link, her submission taken and acked, its sample order made AND audited after
one approval, with no photo check.  Nothing here leaves this machine; names, numbers and addresses are made up.
"""

import json
import re
import threading
import time
from types import SimpleNamespace

import pytest

from platform_fakes import JST_ORDER, JST_SHOP_DY, JST_UID, FakeNode, jst_done, jst_preview, rule
from sample_site_fakes import Client, png_bytes, token_from_url
from test_prm_worker import CREATOR, TOKEN, fake_claude, make_workspace, run_one, settings, worker  # noqa: F401
from test_sample_site import submit

from sample_site.app import create_app, make_wsgi_server
from sample_site.config import Config
from src.prm import platforms
from src.prm.service import PrmService
from src.prm.store import APPROVED, EXECUTING, PENDING, SENT, PrmStore
from src.relay.service import ClaudeRelay
from src.relay.store import RelayStore

from portable_fs import FILE_MODE

SITE_TOKEN = "site-admin-token-" + "s" * 32
ITEM_A, SKU_A1, SKU_A2 = "3000000000000000301", "3100000000000000311", "3100000000000000312"
ITEM_B, SKU_B1, SKU_B2 = "3000000000000000302", "3100000000000000321", "3100000000000000322"
ITEM_X, SKU_X1 = "3000000000000000309", "3100000000000000391"
ACCOUNT = "xiaomei_test01"
PHONE = "13800000000"


def products():
    """kb/products.json: the 抖店 products, each SKU with its 聚水潭 item code; one code is also sold by a 专属 product."""
    return {"version": 1, "synced_at": time.time(), "platforms": {"dy": {"ok": True, "items": [
        {"id": ITEM_X, "title": "【小美专属】测试渔夫帽", "price": "179.00", "skus": [
            {"id": SKU_X1, "name": "黑色/均码", "price": "179.00", "code": "T1001A-F"}]},
        {"id": ITEM_A, "title": "测试渔夫帽 软顶可折叠", "price": "199.00", "skus": [
            {"id": SKU_A1, "name": "黑色/均码", "price": "199.00", "code": "T1001A-F"},
            {"id": SKU_A2, "name": "米白/均码", "price": "199.00", "code": "T1001B-F"}]},
        {"id": ITEM_B, "title": "测试棒球帽 弯檐六片", "price": "159.00", "skus": [
            {"id": SKU_B1, "name": "藏青/M", "price": "159.00", "code": "T1002A-M"},
            {"id": SKU_B2, "name": "藏青/L", "price": "159.00", "code": "T1002A-L"}]}]}}}


def sku(code, name, colour, spec, stock, virtual=0):
    return {"itemCode": code, "name": name, "colour": colour, "spec": spec, "supplyPrice": 50, "stock": stock,
            "virtualQty": virtual, "availableStock": stock}


HOT = {"command": "goods", "total": 4, "hasNext": False, "rows": [
    {"styleCode": "T1001", "name": "测试渔夫帽", "sale30d": 50, "availableStock": 2017},
    {"styleCode": "T1010", "name": "测试不上架的帽", "sale30d": 90, "availableStock": 9},
    {"styleCode": "T1002", "name": "测试棒球帽", "sale30d": 80, "availableStock": 11},
    {"styleCode": "T1009", "name": "测试只有虚拟库存的帽", "sale30d": 30, "availableStock": 1000}]}
DETAILS = {
    "T1001": [sku("T1001A-F", "测试渔夫帽", "黑色", "均码", 1012, 1000),     # 12 really there
              sku("T1001B-F", "测试渔夫帽", "米白", "均码", 1000, 1000),     # only the platform's virtual 1000
              sku("T1001C-F", "测试渔夫帽", "雾蓝", "均码", 5)],             # in stock, but no 抖店 product sells it
    "T1002": [sku("T1002A-M", "测试棒球帽", "藏青", "M", 8), sku("T1002A-L", "测试棒球帽", "藏青", "L", 3)],
    "T1009": [sku("T1009A-F", "测试只有虚拟库存的帽", "黑色", "均码", 1000, 1000)],
}


def jst_rules(*more):
    return [rule(["goods", "--sort=hot30"], HOT),
            *[rule(["goods-detail", f"--style-code={code}"], {"command": "goods-detail", "styleCode": code,
                                                              "found": True, "skus": skus})
              for code, skus in DETAILS.items()],
            rule(["sample-create"], jst_preview(), execute=False),
            rule(["sample-create"], jst_done(), execute=True),
            *more]


AUDITED = {"command": "sample-audit", "outcome": "VERIFIED_SUCCESS", "willAudit": [JST_ORDER],
           "note": "读回 1 张都是待发货（或之后的状态）：审核通过了，仓库会发货"}


@pytest.fixture
def site(tmp_path):
    app = create_app(Config(admin_token=SITE_TOKEN, db_path=str(tmp_path / "site.db")))
    server = make_wsgi_server(app, "127.0.0.1", 0)
    thread = threading.Thread(target=server.serve_forever, kwargs={"poll_interval": 0.05}, daemon=True)
    thread.start()
    yield SimpleNamespace(app=app, base="http://127.0.0.1:%d" % server.server_address[1], creator=Client(app),
                          admin=lambda method, path, payload=None: Client(app).api(method, path, payload,
                                                                                    token=SITE_TOKEN))
    server.shutdown()
    server.server_close()
    app.close()


@pytest.fixture
def bot(tmp_path):
    """The relay and the PRM service with the 选款网站 on and PRM_DRAFT_CONTEXT on too (the photo check that must not
    stand in a site order's way)."""
    cfg = SimpleNamespace(
        claude_relay="on", claude_relay_token=TOKEN, claude_relay_host="127.0.0.1", claude_relay_port=0,
        claude_relay_prefix="cc", claude_relay_wxids=[], claude_relay_db=":memory:", claude_relay_max_chars=1500,
        admin_wxid="wxid_admin", prm_copilot="on", prm_db=":memory:", prm_sample_site_min=5, prm_draft_context="on")
    texts = []
    relay = ClaudeRelay(cfg, store=RelayStore(":memory:"), files_dir=tmp_path / "relay",
                        send=lambda c, t: True)
    prm = PrmService(cfg, relay, store=PrmStore(":memory:"), send=lambda c, t: texts.append((c, t)) or True,
                     send_file=lambda c, p: True)
    prm.register(CREATOR, "小美")
    relay.start()
    host, port = relay.address
    yield SimpleNamespace(relay=relay, prm=prm, url=f"http://{host}:{port}", texts=texts)
    relay.stop()


@pytest.fixture
def workspace(tmp_path):
    # 选款流程不使用 PRM 附件测试的外链。
    return make_workspace(tmp_path)


@pytest.fixture
def mac(bot, fake_claude, site, worker, workspace, tmp_path, monkeypatch):  # noqa: F811
    node = FakeNode(tmp_path / "mac", monkeypatch, python_cli=True)
    node.rules(jst_rules(rule(["sample-audit", f"--order-no={JST_ORDER}"], AUDITED, execute=True)))
    (workspace / "kb" / "products.json").write_text(json.dumps(products(), ensure_ascii=False), encoding="utf-8")
    s = settings(bot, fake_claude, tmp_path, prm_workspace=str(workspace),
                 **node.settings(jst_expect_uid=JST_UID, jst_shops={"dy": JST_SHOP_DY}, jst_logistics=["SF"]),
                 sample_site={"url": site.base, "token": SITE_TOKEN,
                              "catalog": {"source": "jst_hot30", "top_n": 3, "excluded": ["T1010"]}})
    module = worker.sample_site
    monkeypatch.setattr(module, "HOME_DIR", tmp_path / "home")
    monkeypatch.setattr(module, "JST_GAP_SEC", 0)
    return SimpleNamespace(settings=s, node=node, claude=fake_claude, home=tmp_path / "home", site=module,
                           workspace=workspace)


def build(mac, worker, **conf):  # noqa: F811
    client, settings_ = mac.site.client_of(mac.settings)
    settings_["catalog"].update(conf)
    cfg = worker.platforms.config(mac.settings)
    built = mac.site.build_catalog(settings_, jst=mac.site.jst_runner(worker.platforms, cfg), products=products(),
                                   fetch=lambda url: png_bytes((30, 40, 90), 16), sleep=lambda sec: None)
    return client, built


def uploaded(mac, worker):  # noqa: F811
    client, built = build(mac, worker)
    return mac.site.upload_catalog(client, built, mac.home)


def deal_id(bot):
    return bot.prm.store.deal_of(bot.prm.store.party_by_wxid(CREATOR)["id"])["id"]


def round_now(bot, worker, mac):  # noqa: F811
    """The bot asks for a round now and the Mac's worker does it; the bot takes the answer in."""
    bot.prm.store.set_meta_value("site_sync_at", 0)
    job_id = bot.prm.sample_site.sweep()
    assert job_id is not None
    run_one(worker, bot, mac.settings)
    return bot.relay.store.get(job_id)


def waiting(bot):
    return bot.prm.store.deal_packets(deal_id(bot), statuses=(PENDING,))


# ── settings and the site's API ────────────────────────────────────────────

def test_the_settings_are_checked_and_the_key_never_goes_over_plain_http(worker, tmp_path):  # noqa: F811
    site_ = worker.sample_site
    with pytest.raises(site_.SiteError, match="还没配选款网站"):
        site_.settings_of({})
    with pytest.raises(site_.SiteError, match="https"):
        site_.settings_of({"sample_site": {"url": "http://xuan.example.test"}})
    conf = site_.settings_of({"sample_site": {"url": "https://xuan.example.test/"}})
    assert conf["url"] == "https://xuan.example.test" and conf["owner"] == "main" and conf["max_items"] == 3
    assert conf["audit"] is True and conf["catalog"]["source"] == "tb_shop" and conf["catalog"]["top_n"] == 20
    assert conf["catalog"]["days"] == 30 and conf["catalog"]["walk_max"] == 60
    for bad in ({"max_items": 11}, {"link_text": "没有链接的话"}, {"order_reply": "单号 {寄样单号}"}, {"owner": "两个人"},
                {"shop": "xhs"}):
        with pytest.raises(site_.SiteError):
            site_.settings_of({"sample_site": {"url": "https://xuan.example.test", **bad}})
    with pytest.raises(site_.SiteError, match="管理密钥"):
        site_.read_token(conf)
    key = tmp_path / "site.token"
    key.write_text("k" * 40 + "\n", encoding="utf-8")
    assert site_.read_token({**conf, "token_file": str(key)}) == "k" * 40
    # the words a creator reads keep to the kb's rules
    for text in (site_.LINK_TEXT, site_.ORDER_REPLY):
        assert "老师" in text and "您" in text
        for word in ("送", "免费", "包邮", "缺货", "没货", "补货", "查一下", "聚水潭", "寄样单", "佣金", "顶"):
            assert word not in text


def test_on_the_windows_pc_the_tool_reads_the_files_notepad_saved_and_names_that_computer(
        worker, tmp_path, monkeypatch, capsys):  # noqa: F811
    """2026-11-23, the worker runs on the Windows PC: the key file and config.json may carry Notepad's BOM, a key file
    PowerShell wrote is UTF-16 (said in words, not a traceback), and the messages say 「这台电脑」 there."""
    import socket
    import sys
    site_ = worker.sample_site
    conf = site_.settings_of({"sample_site": {"url": "https://xuan.example.test"}})
    key = tmp_path / "site.token"
    key.write_bytes(b"\xef\xbb\xbf" + b"k" * 40 + b"\r\n")                   # Notepad: 「UTF-8 with BOM」
    assert site_.read_token({**conf, "token_file": str(key)}) == "k" * 40
    key.write_bytes(("k" * 40 + "\r\n").encode("utf-16"))                    # PowerShell 5: echo … > file
    with pytest.raises(site_.SiteError, match="不是 UTF-8"):
        site_.read_token({**conf, "token_file": str(key)})
    for bad in ("k" * 20 + " " + "k" * 20, "密" * 40):                        # (it would go into an HTTP header)
        key.write_text(bad, encoding="utf-8")
        with pytest.raises(site_.SiteError, match="有空格或不是英文"):
            site_.read_token({**conf, "token_file": str(key)})
    # config.json with a BOM: the tool gets as far as the site (nothing listens there), not 「读不了设置」
    key.write_bytes(b"\xef\xbb\xbf" + b"k" * 40 + b"\r\n")
    with socket.socket() as probe:
        probe.bind(("127.0.0.1", 0))
        port = probe.getsockname()[1]
    settings_file = tmp_path / "config.json"
    settings_file.write_bytes(b"\xef\xbb\xbf" + json.dumps({"sample_site": {
        "url": f"http://127.0.0.1:{port}", "token_file": str(key), "timeout_sec": 3}}).encode("utf-8"))
    assert site_.main(["--config", str(settings_file), "status"]) == 1
    said = capsys.readouterr().err
    assert "读不了设置" not in said and "没做成" in said
    # the words: a Mac as before, 「这台电脑」 on Windows (the seam draft_context.py uses)
    monkeypatch.setitem(sys.modules, "webot_oscompat", SimpleNamespace(IS_WINDOWS=False))
    with pytest.raises(site_.SiteError, match="这台 Mac 还没配选款网站"):
        site_.settings_of({})
    monkeypatch.setitem(sys.modules, "webot_oscompat", SimpleNamespace(IS_WINDOWS=True))
    with pytest.raises(site_.SiteError, match="这台电脑还没配选款网站"):
        site_.settings_of({})
    assert "Mac" not in site_._this()


def test_the_pick_sheet_takes_a_chinese_font_the_pc_has(worker, monkeypatch):  # noqa: F811
    """The 选款单's words are Chinese: on the PC none of the Mac's fonts is there, 微软雅黑 is taken (before 2026-11-23
    only Pillow's built-in font was left there: boxes)."""
    pytest.importorskip("PIL")
    from PIL import ImageFont
    site_ = worker.sample_site
    asked = []

    def a_pc(name, size, *a, **k):
        asked.append(name)
        if not str(name).startswith("C:\\Windows\\Fonts\\"):
            raise OSError("cannot open resource")
        return ("font", name, size)

    monkeypatch.setattr(ImageFont, "truetype", a_pc)
    assert site_.sheet_font(30) == ("font", "C:\\Windows\\Fonts\\msyh.ttc", 30)
    assert asked[:3] == [name for name in site_.SHEET_FONTS if name.startswith("/System/")]   # the Mac's first, as before


def test_a_wrong_key_and_a_site_that_is_away_are_said_as_they_are(site, worker):  # noqa: F811
    site_ = worker.sample_site
    with pytest.raises(site_.SiteError) as e:
        site_.SiteClient(site.base, "w" * 40).status()
    assert e.value.verdict == "unauthorized"
    with pytest.raises(site_.SiteError) as e:
        site_.SiteClient("http://127.0.0.1:9", SITE_TOKEN, timeout=2).status()
    assert e.value.verdict == "unreachable"
    assert site_.SiteClient(site.base, SITE_TOKEN).status()["submissions"] == {"new": 0, "taken": 0, "acked": 0}


def _serving(handler):
    import http.server

    server = http.server.ThreadingHTTPServer(("127.0.0.1", 0), handler)
    threading.Thread(target=server.serve_forever, kwargs={"poll_interval": 0.05}, daemon=True).start()
    return server


@pytest.mark.parametrize("code", [301, 302, 307, 308])
def test_the_client_never_follows_a_redirect_so_the_key_goes_nowhere_else(worker, code):  # noqa: F811
    """Security review 2026-11-13 #9: urllib follows a redirect and sends the request again with its Authorization
    header, to another host over plain http too.  The client refuses every redirect: the other server hears nothing."""
    import http.server

    heard = []

    class Elsewhere(http.server.BaseHTTPRequestHandler):
        def _answer(self):
            heard.append((self.command, self.path, self.headers.get("Authorization")))
            body = b'{"ok": true, "submissions": [], "catalog": {}, "links": {}}'
            self.send_response(200)
            self.send_header("Content-Type", "application/json")
            self.send_header("Content-Length", str(len(body)))
            self.end_headers()
            self.wfile.write(body)
        do_GET = do_POST = do_PUT = _answer

        def log_message(self, *args):
            pass

    other = _serving(Elsewhere)

    class Redirecting(http.server.BaseHTTPRequestHandler):
        def _answer(self):
            self.rfile.read(int(self.headers.get("Content-Length") or 0))
            self.send_response(code)
            self.send_header("Location", "http://127.0.0.1:%d%s" % (other.server_address[1], self.path))
            self.send_header("Content-Length", "0")
            self.end_headers()
        do_GET = do_POST = do_PUT = _answer

        def log_message(self, *args):
            pass

    first = _serving(Redirecting)
    try:
        site_ = worker.sample_site
        client = site_.SiteClient("http://127.0.0.1:%d" % first.server_address[1], SITE_TOKEN, timeout=5)
        for call in (client.status, lambda: client.pull("main"), lambda: client.ack("main", [1]),
                     lambda: client.put_image("a" * 32, b"x")):
            with pytest.raises(site_.SiteError) as e:
                call()
            assert e.value.verdict == "refused" and "跳转" in str(e.value)
        with pytest.raises(site_.SiteError):
            client.picture("a" * 32)
        assert site_.fetch_picture("https://127.0.0.1:%d/x.jpg" % first.server_address[1], ("127.0.0.1",), 2) == b""
        assert heard == []                                                   # nobody else ever saw the key
    finally:
        for server in (first, other):
            server.shutdown()
            server.server_close()


# ── the catalogue ──────────────────────────────────────────────────────────

def test_the_catalogue_is_the_top_sellers_really_in_stock_that_the_shop_sells(mac, worker, site):  # noqa: F811
    """聚水潭's 近 30 天热卖 by sales, the excluded style out; of each style only the SKUs with real stock (库存 − 虚拟库存)
    that a 抖店 product sells, from the plain product rather than a 专属 one; a style with nothing left is not shown.
    Only read-only commands run, each with --expect-uid."""
    client, built = build(mac, worker)
    assert [(s["code"], s["name"]) for s in built["doc"]["styles"]] == [("T1002", "测试棒球帽"), ("T1001", "测试渔夫帽")]
    by_code = {s["code"]: s for s in built["doc"]["styles"]}
    assert [(c["name"], [(z["label"], z["sku"]) for z in c["sizes"]]) for c in by_code["T1002"]["colours"]] == [
        ("藏青", [("M", "T1002A-M"), ("L", "T1002A-L")])]
    assert [(c["name"], [z["sku"] for z in c["sizes"]]) for c in by_code["T1001"]["colours"]] == [("黑色", ["T1001A-F"])]
    assert built["map"]["T1001A-F"] == {"shop": "dy", "item_id": ITEM_A, "sku_id": SKU_A1, "style": "T1001",
                                        "name": "测试渔夫帽", "colour": "黑色", "size": "均码"}
    assert set(built["map"]) == {"T1001A-F", "T1002A-M", "T1002A-L"}
    notes = " ".join(built["notes"])
    assert "T1001：1 个编码抖店商品目录里没有" in notes and "T1009" in notes
    text = json.dumps(built["doc"], ensure_ascii=False)
    for private in ("stock", "sale", "price", ITEM_A, SKU_A1, "1012"):       # nothing of stock, sales, prices, shop ids
        assert private not in text
    calls = mac.node.calls()
    assert [c["argv"][1] for c in calls] == ["goods", "goods-detail", "goods-detail", "goods-detail"]
    assert all(f"--expect-uid={JST_UID}" in c["argv"] and "--execute" not in c["argv"] for c in calls)
    assert not any("T1010" in " ".join(c["argv"]) for c in calls)            # the excluded style is not even read
    assert (mac.home / "platform" / "cli.lock").exists()
    assert not (mac.home / "platform" / "sample-site" / "catalog-map.json").exists()      # nothing written by a build


def test_pinned_styles_come_first_and_a_hand_kept_list_needs_no_ranking(mac, worker):  # noqa: F811
    _, built = build(mac, worker, pinned=["T1001"], top_n=1)
    assert [s["code"] for s in built["doc"]["styles"]] == ["T1001", "T1002"]
    mac.node.log.unlink()
    _, built = build(mac, worker, source="manual", styles=["T1001"], names={"T1001": "渔夫帽·经典款"},
                     descs={"T1001": "软顶可折叠"})
    assert [(s["code"], s["name"], s.get("desc")) for s in built["doc"]["styles"]] == [
        ("T1001", "渔夫帽·经典款", "软顶可折叠")]
    assert [c["argv"][1] for c in mac.node.calls()] == ["goods-detail"]      # no ranking was read
    site_ = worker.sample_site
    with pytest.raises(site_.SiteError, match="catalog.source 只能是 tb_shop、jst_hot30、manual"):
        build(mac, worker, source="tb_sycm")                                 # (the old placeholder is gone)


def test_a_size_reads_as_a_person_would_say_it(worker):  # noqa: F811
    label = worker.sample_site.size_label
    assert label("尺码:F(52-60cm)") == "均码(52-60cm)" and label("尺码：M(56-58cm)") == "M(56-58cm)"
    assert label("F") == "均码" and label("") == "均码" and label(None) == "均码" and label("L") == "L"
    assert label("Free") == "Free" and label("规格: 均码") == "均码"
    colour = worker.sample_site.colour_label
    assert colour("颜色:水蓝") == "水蓝" and colour("颜色分类： 燕麦") == "燕麦" and colour("黑色") == "黑色" and colour("") == "默认"


# ── the Taobao shop's own sales (the default source, 2026-11-13) ────────────

def tb_row(code, sold30, sold7=0, sold15=0, title="测试淘宝商品"):
    """One row of `jst shop-goods --platform=TB --all`: a listing, ONE of its item codes, its sales."""
    return {"productId": "8" + code[1:5] + "0001", "title": title, "shopId": "30000009", "shopName": "测试淘宝店",
            "itemCode": code, "sale30d": sold30, "sale15d": sold15, "sale7d": sold7, "minPrice": 199, "maxPrice": 199}


STYLE_OF = {"T1001A-F": "T1001", "T1001B-F": "T1001", "T1002A-M": "T1002", "T1009A-F": "T1009", "T72509018A-L": "T72509018A",
            "T1010A-F": "T1010", "T1020A-F": "T1020"}


class FakeJst:
    """`jst(words)` as the builder calls it, answered from tables; keeps what was asked."""

    def __init__(self, listings, details=None, hot=None, refuse=(), stock=None):
        self.listings, self.details, self.hot, self.refuse, self.calls = listings, details or DETAILS, hot or HOT, refuse, []
        self.stock = stock or {}                       # style -> its 可用库存 as `sku-styles` tells it (None: not told)

    def __call__(self, words):
        self.calls.append(list(words))
        if words[0] in self.refuse:
            raise RuntimeError("the builder must turn a CLI failure into its own error")       # (see ``refusing``)
        if words[0] == "shop-goods":
            assert words[1:] == ["--platform=TB", "--all"]
            return {"platform": "TB", "total": len(self.listings), "complete": True, "rows": [dict(r) for r in self.listings]}
        if words[0] == "sku-styles":
            codes = words[1].split("=", 1)[1].split(",")
            assert len(codes) <= 25
            return {"rows": [{"itemCode": c, "styleCode": STYLE_OF[c], "enabled": True,
                              "styleStock": self.stock.get(STYLE_OF[c])} for c in codes if c in STYLE_OF],
                    "missing": [c for c in codes if c not in STYLE_OF]}
        if words[0] == "goods":
            return self.hot
        code = words[1].split("=", 1)[1]
        return {"styleCode": code, "found": code in self.details, "skus": self.details.get(code, [])}


def tb_build(worker, jst, **conf):  # noqa: F811
    site_ = worker.sample_site
    settings_ = site_.settings_of({"sample_site": {"url": "https://xuan.example.test", "catalog": conf}})
    return site_.build_catalog(settings_, jst=jst, products=products(), fetch=lambda url: png_bytes((30, 40, 90), 16),
                               sleep=lambda sec: None)


def test_the_default_is_the_taobao_shops_sales_merged_per_style(worker):  # noqa: F811
    """Two listings of one style add up (it then outsells the single best listing); a listing whose code the ERP does
    not know and one that sold nothing in the period do not count; the styles are read in that order."""
    jst = FakeJst([tb_row("T1002A-M", 70), tb_row("T1001A-F", 45), tb_row("T1001B-F", 40), tb_row("T9999Z-F", 500),
                   tb_row("T1009A-F", 0), tb_row("T1010A-F", 5)])
    ranked = worker.sample_site.rank_tb_shop({"days": 30}, jst, lambda sec: None)
    assert [(r["code"], r["sales"], r["listings"]) for r in ranked] == [("T1001", 85, 2), ("T1002", 70, 1), ("T1010", 5, 1)]
    assert [c[0] for c in jst.calls] == ["shop-goods", "sku-styles"]
    assert "T1009A-F" not in jst.calls[1][1]                                 # nothing sold: its style is not even asked
    built = tb_build(worker, FakeJst(jst.listings), excluded=["T1010"])
    assert built["source"] == "tb_shop"
    assert [(st["rank"], st["code"], st["name"], st["sales"]) for st in built["styles"]] == [
        (1, "T1001", "测试渔夫帽", 85), (2, "T1002", "测试棒球帽", 70)]
    assert [st["name"] for st in built["doc"]["styles"]] == ["测试渔夫帽", "测试棒球帽"]     # the ERP's names, not Taobao titles


def test_the_period_can_be_7_or_15_days_and_anything_else_is_30(worker):  # noqa: F811
    rows = [tb_row("T1001A-F", 10, sold7=9, sold15=1), tb_row("T1002A-M", 50, sold7=2, sold15=30)]
    rank = lambda days: [(r["code"], r["sales"]) for r in worker.sample_site.rank_tb_shop(  # noqa: E731
        {"days": days}, FakeJst(rows), lambda sec: None)]
    assert rank(7) == [("T1001", 9), ("T1002", 2)] and rank(15) == [("T1002", 30), ("T1001", 1)]
    assert rank(30) == rank(90) == rank(None) == [("T1002", 50), ("T1001", 10)]


def test_an_old_one_colour_code_is_its_own_style_and_ties_keep_the_best_listings_order(worker):  # noqa: F811
    """An old code (style = the code without its size) is looked up like any other, never guessed from its shape; two
    styles that sold the same: the one whose best listing comes first in the shop's list stays first."""
    jst = FakeJst([tb_row("T1020A-F", 30), tb_row("T72509018A-L", 30), tb_row("T1002A-M", 30)])
    ranked = worker.sample_site.rank_tb_shop({}, jst, lambda sec: None)
    assert [r["code"] for r in ranked] == ["T1020", "T72509018A", "T1002"]
    assert jst.calls[1] == ["sku-styles", "--codes=T1020A-F,T72509018A-L,T1002A-M"]


def test_only_the_best_listings_are_looked_up_in_batches_of_25(worker):  # noqa: F811
    rows = [tb_row("T1001A-F", 900)] + [tb_row(f"T3{n:03d}A-F", 800 - n) for n in range(60)]
    jst = FakeJst(rows)
    ranked = worker.sample_site.rank_tb_shop({"tb_listings": 30}, jst, lambda sec: None)
    asked = [c[1].split("=", 1)[1].split(",") for c in jst.calls if c[0] == "sku-styles"]
    assert [len(a) for a in asked] == [25, 5] and asked[0][0] == "T1001A-F"
    assert [r["code"] for r in ranked] == ["T1001"]                          # (the made-up codes have no style)


def test_top_n_means_n_styles_a_creator_can_pick_and_the_ones_passed_over_are_listed(worker):  # noqa: F811
    """The best seller has only the platform's virtual stock, the next is not in the 抖店 catalogue: the walk goes on
    and takes the first two that can be shown; the dry run lists the two passed over, with their rank, sales and why."""
    details = {**DETAILS, "T1020": [sku("T1020A-F", "测试没上抖店的帽", "黑色", "均码", 9)]}
    jst = FakeJst([tb_row("T1009A-F", 300), tb_row("T1020A-F", 200), tb_row("T1002A-M", 90), tb_row("T1001A-F", 80),
                   tb_row("T1010A-F", 70)], details=details)
    built = tb_build(worker, jst, top_n=2)
    assert [(st["rank"], st["code"]) for st in built["styles"]] == [(3, "T1002"), (4, "T1001")]
    assert [(sk["rank"], sk["code"], sk["name"], sk["sales"]) for sk in built["skipped"]] == [
        (1, "T1009", "测试只有虚拟库存的帽", 300), (2, "T1020", "测试没上抖店的帽", 200)]
    assert "没有能放上网站的颜色" in built["skipped"][0]["why"] and "没有能放上网站的颜色" in built["skipped"][1]["why"]
    assert "抖店商品目录里没有" in " ".join(built["notes"])
    read = [c[1].split("=", 1)[1] for c in jst.calls if c[0] == "goods-detail"]
    assert read == ["T1009", "T1020", "T1002", "T1001"]                      # stopped once it had its two
    # the walk has an end: with walk_max 2 nothing showable is reached, and it says so instead of reading on
    with pytest.raises(worker.sample_site.SiteError, match="放不上网站"):
        tb_build(worker, FakeJst(jst.listings, details=details), top_n=2, walk_max=2)


def test_a_style_with_no_stock_at_all_is_passed_over_without_reading_it(worker):  # noqa: F811
    """A style with nothing on the shelf (a pre-order one, say): 聚水潭 says so per style with the style lookup, and the
    builder passes it over without a goods-detail call; the cap of the walk counts only the styles it really read."""
    jst = FakeJst([tb_row("T1009A-F", 300, title="测试淘宝标题 只有虚拟库存的帽"), tb_row("T1010A-F", 200),
                   tb_row("T1002A-M", 90), tb_row("T1001A-F", 80)], stock={"T1009": 0, "T1010": 0, "T1002": 11})
    built = tb_build(worker, jst, top_n=2, walk_max=2)
    assert [(st["rank"], st["code"]) for st in built["styles"]] == [(3, "T1002"), (4, "T1001")]
    assert [c[1].split("=", 1)[1] for c in jst.calls if c[0] == "goods-detail"] == ["T1002", "T1001"]
    assert [(sk["rank"], sk["code"], sk["name"], sk["sales"]) for sk in built["skipped"]] == [
        (1, "T1009", "测试淘宝标题 只有虚拟库存的帽", 300), (2, "T1010", "测试淘宝商品", 200)]
    assert all("没有现货" in sk["why"] and "没读明细" in sk["why"] for sk in built["skipped"])


def test_fewer_showable_styles_than_asked_for_is_said(worker):  # noqa: F811
    built = tb_build(worker, FakeJst([tb_row("T1002A-M", 90), tb_row("T1009A-F", 50)]), top_n=5)
    assert [st["code"] for st in built["styles"]] == ["T1002"]
    assert "只有 1 款能放上网站（想要 5 款）" in " ".join(built["notes"])


@pytest.mark.parametrize("how", ["empty", "nothing sold", "forbidden"])
def test_without_the_taobao_list_the_catalogue_falls_back_to_hot30_and_says_so(worker, how):  # noqa: F811
    """Another sub-account without the Taobao shop (the CLI fails), an empty list, a shop that sold nothing: the
    catalogue is made from 聚水潭's hot30 instead, with a plain note."""
    site_ = worker.sample_site
    listings = {"empty": [], "nothing sold": [tb_row("T1001A-F", 0)], "forbidden": []}[how]
    jst = FakeJst(listings)
    if how == "forbidden":
        real = jst.__call__

        def refusing(words):
            if words[0] == "shop-goods":
                jst.calls.append(list(words))
                raise site_.SiteError("error", "聚水潭 shop-goods 没读成（退出码 1：失败或结果未知）")
            return real(words)
        built = tb_build(worker, refusing, top_n=2, excluded=["T1010"])
    else:
        built = tb_build(worker, jst, top_n=2, excluded=["T1010"])
    assert built["source"] == "jst_hot30"
    assert [st["code"] for st in built["styles"]] == ["T1002", "T1001"]
    assert built["notes"][0].startswith("淘宝店的销量没读到（") and "改按聚水潭近 30 天热卖排" in built["notes"][0]
    assert [c[0] for c in jst.calls][:2] == ["shop-goods", "goods"]
    # a source asked for by name does not fall back: its failure is the answer
    with pytest.raises(site_.SiteError):
        site_.rank_tb_shop({}, FakeJst([]), lambda sec: None)


def test_the_runner_lets_only_the_read_only_commands_through(mac, worker):  # noqa: F811
    site_ = worker.sample_site
    mac.node.rules([rule(["shop-goods", "--platform=TB", "--all"], {"platform": "TB", "rows": [tb_row("T1001A-F", 3)]}),
                    rule(["sku-styles"], {"rows": [{"itemCode": "T1001A-F", "styleCode": "T1001", "enabled": True}]})])
    jst = site_.jst_runner(worker.platforms, worker.platforms.config(mac.settings))
    assert jst(["shop-goods", "--platform=TB", "--all"])["rows"][0]["itemCode"] == "T1001A-F"
    assert jst(["sku-styles", "--codes=T1001A-F"])["rows"][0]["styleCode"] == "T1001"
    assert all(f"--expect-uid={JST_UID}" in c["argv"] and "--execute" not in c["argv"] for c in mac.node.calls())
    for words in (["sample-create", "--spec=x"], ["sample-audit", "--order-no=YP1"], ["shop-goods", "--execute"],
                  ["add", "--platform=DY"]):
        with pytest.raises(site_.SiteError, match="只读"):
            jst(words)
    assert len(mac.node.calls()) == 2


def test_real_stock_is_stock_minus_the_virtual_stock(worker):  # noqa: F811
    real = worker.sample_site.real_stock
    assert real({"stock": 1012, "virtualQty": 1000, "availableStock": 1012}) == 12
    assert real({"stock": 1000, "virtualQty": 1000}) == 0
    assert real({"stock": 5, "virtualQty": None}) == 5 and real({"availableStock": 7}) == 7
    assert real({"stock": None, "virtualQty": 3}) is None and real({}) is None


def test_the_upload_sends_each_picture_once_and_writes_the_map(mac, worker, site):  # noqa: F811
    answer = uploaded(mac, worker)
    assert answer["styles"] == 2 and answer["skus"] == 3 and answer["images_sent"] == 1     # (one picture, three uses)
    again = uploaded(mac, worker)
    assert again["images_sent"] == 0 and again["version"] == answer["version"] + 1
    path = mac.home / "platform" / "sample-site" / "catalog-map.json"
    assert path.stat().st_mode & 0o777 == FILE_MODE
    assert set(mac.site.load_map(mac.home)) == {"T1001A-F", "T1002A-M", "T1002A-L"}
    shown = site.admin("GET", "catalog").json()
    assert [s["name"] for s in shown["styles"]] == ["测试棒球帽", "测试渔夫帽"]


def test_a_style_also_gets_the_main_picture_of_the_shop_product_that_sells_it(mac, worker, site):  # noqa: F811
    """The gallery's extra pictures: each shop product's main picture (kb/products.json ``image_file``), shrunk like
    the colours' own, never one of them again, never a 专属 product's, at most ``catalog.extra_images`` (0: none)."""
    shop = products()
    files = {ITEM_X: "assets/products/dy-x.jpg", ITEM_A: "assets/products/dy-a.jpg", ITEM_B: "assets/products/dy-b.jpg"}
    for item in shop["platforms"]["dy"]["items"]:
        item["image_file"] = files[item["id"]]
    pictures = {files[ITEM_X]: png_bytes((250, 10, 10), 20), files[ITEM_A]: png_bytes((10, 120, 60), 20),
                files[ITEM_B]: png_bytes((30, 40, 90), 16)}           # B's is the colour picture again
    asked = []

    def local_image(entry):
        asked.append(entry.get("image_file"))
        return pictures.get(entry.get("image_file"), b"")

    def built_with(**conf):
        client, settings_ = mac.site.client_of(mac.settings)
        settings_["catalog"].update(conf)
        cfg = worker.platforms.config(mac.settings)
        return client, mac.site.build_catalog(settings_, jst=mac.site.jst_runner(worker.platforms, cfg), products=shop,
                                              fetch=lambda url: png_bytes((30, 40, 90), 16), local_image=local_image,
                                              sleep=lambda sec: None)

    client, built = built_with()
    by_code = {st["code"]: st for st in built["doc"]["styles"]}
    extra = mac.site.image_key(mac.site.shrink(pictures[files[ITEM_A]])[0])
    assert by_code["T1001"]["images"] == [extra] and extra in built["images"]
    assert "images" not in by_code["T1002"]                             # (its product's picture is its colour's)
    assert files[ITEM_X] not in asked                                    # the 专属 product is not what is ordered from
    assert {st["code"]: st["pictures"] for st in built["styles"]} == {"T1002": 1, "T1001": 2}
    answer = mac.site.upload_catalog(client, built, mac.home)
    assert answer["images_sent"] == 2
    shown = {st["code"]: st for st in site.admin("GET", "catalog").json()["styles"]}
    assert shown["T1001"]["images"] == [extra] and "images" not in shown["T1002"]

    _client, none = built_with(extra_images=0)
    assert not any("images" in st for st in none["doc"]["styles"]) and len(none["images"]) == 1
    assert {st["code"]: st["pictures"] for st in none["styles"]} == {"T1002": 1, "T1001": 1}
    assert mac.site.extra_images_of({"extra_images": 9}) == 4 and mac.site.extra_images_of({"extra_images": True}) == 4
    assert mac.site.extra_images_of({}) == 4 and mac.site.extra_images_of({"extra_images": 8}) == 8


CELL_COLOURS = [(200, 160, 140), (90, 120, 170), (150, 200, 120), (230, 210, 90)]


def _photo(size, base, seed):
    """An invented photo: a figure on a plain ground with a little noise (Pillow)."""
    import random
    from PIL import Image, ImageDraw
    rnd = random.Random(seed)
    img = Image.new("RGB", size, base)
    d = ImageDraw.Draw(img)
    w, h = size
    d.ellipse([w * .3, h * .15, w * .7, h * .5], fill=tuple(max(0, c - 60) for c in base))
    d.rectangle([w * .2, h * .62, w * .8, h], fill=tuple(min(255, c + 35) for c in base))
    px = img.load()
    for _ in range(w * h // 6):
        x, y = rnd.randrange(w), rnd.randrange(h)
        n = rnd.randint(-10, 10)
        px[x, y] = tuple(max(0, min(255, c + n)) for c in px[x, y])
    return img


def _picture(rows=2, cols=2, at=0.5, side=240):
    """PNG bytes: a 2×2 collage of four photos (or 1×2, 2×1, off the middle); rows=cols=1: one photo."""
    import io
    from PIL import Image
    img = Image.new("RGB", (side, side), (255, 255, 255))
    xs = [0, int(side * at), side][:cols + 1] if cols == 2 else [0, side]
    ys = [0, int(side * at), side][:rows + 1] if rows == 2 else [0, side]
    n = 0
    for r in range(len(ys) - 1):
        for c in range(len(xs) - 1):
            img.paste(_photo((xs[c + 1] - xs[c], ys[r + 1] - ys[r]), CELL_COLOURS[n], n), (xs[c], ys[r]))
            n += 1
    out = io.BytesIO()
    img.save(out, "PNG")
    return out.getvalue()


def _centre(data):
    import io
    from PIL import Image
    with Image.open(io.BytesIO(data)) as img:
        img = img.convert("RGB")
        return img.getpixel((img.width // 2, int(img.height * 0.08)))     # (the ground, above the figure)


def test_a_shop_main_picture_that_is_clearly_a_2x2_collage_gives_its_four_cells(mac, worker):  # noqa: F811
    """A main picture of four model photos in a 2×2 grid: its four cells (the hand cards' seam test), in reading
    order, each a whole photo; a single photo, one seam only (1×2, 2×1), seams off the middle stay whole; without
    Pillow everything stays whole; the cells count toward ``catalog.extra_images``."""
    pytest.importorskip("PIL")
    site_ = mac.site
    collage = _picture()
    cells = site_.collage_cells(collage)
    assert len(cells) == 4
    for cell, colour in zip(cells, CELL_COLOURS):                       # 左上, 右上, 左下, 右下, nothing of the next
        assert all(abs(a - b) <= 14 for a, b in zip(_centre(cell), colour)), (_centre(cell), colour)
    for whole in (_picture(rows=1, cols=1), _picture(rows=1), _picture(cols=1), _picture(at=0.4),
                  png_bytes((30, 40, 90), 64), b"not a picture"):
        assert site_.collage_cells(whole) == []

    colours = [{"name": "黑色", "image": "c" * 32, "sizes": [{"label": "均码", "sku": "T1001A-F"}]}]
    style_map = {"T1001A-F": {"item_id": ITEM_A}}
    index = {"T1001A-F": [{"item_id": ITEM_A, "image_file": "assets/products/dy-a.png"}]}
    four = site_.style_pictures(colours, style_map, index, lambda entry: collage, 4)
    assert [k for k, _d, _t in four] == [site_.image_key(site_.shrink(c)[0]) for c in cells]
    assert len(site_.style_pictures(colours, style_map, index, lambda entry: collage, 2)) == 2   # (reading order)
    one = site_.style_pictures(colours, style_map, index, lambda entry: _picture(rows=1), 4)
    assert [k for k, _d, _t in one] == [site_.image_key(site_.shrink(_picture(rows=1))[0])]     # a near miss: whole

    import sys
    saved = sys.modules.get("PIL")
    sys.modules["PIL"] = None                                            # no Pillow: whole, and only as it is
    try:
        assert site_.collage_cells(collage) == []
        whole = site_.style_pictures(colours, style_map, index, lambda entry: collage, 4)
        assert [k for k, _d, _t in whole] == [site_.image_key(collage)]
    finally:
        if saved is None:
            del sys.modules["PIL"]
        else:
            sys.modules["PIL"] = saved


def test_a_colour_whose_picture_is_the_collage_keeps_it_whole_and_the_cells_come_after(mac, worker):  # noqa: F811
    pytest.importorskip("PIL")
    shop = products()
    for item in shop["platforms"]["dy"]["items"]:
        item["image_file"] = "assets/products/dy-%s.png" % item["id"]
    collage = _picture()
    client, settings_ = mac.site.client_of(mac.settings)
    cfg = worker.platforms.config(mac.settings)
    built = mac.site.build_catalog(
        settings_, jst=mac.site.jst_runner(worker.platforms, cfg), products=shop, sleep=lambda sec: None,
        fetch=lambda url: b"" if "T1001" in url else png_bytes((30, 40, 90), 16),   # T1001 has no colour square
        local_image=lambda entry: collage if entry.get("item_id") == ITEM_A else _picture(rows=1, cols=1))
    by_code = {st["code"]: st for st in built["doc"]["styles"]}
    whole = mac.site.image_key(mac.site.shrink(collage)[0])
    assert by_code["T1001"]["colours"][0]["image"] == whole                     # the colour keeps the whole collage
    assert by_code["T1001"]["images"] == [mac.site.image_key(mac.site.shrink(c)[0])
                                          for c in mac.site.collage_cells(collage)]
    assert by_code["T1002"]["images"] == [mac.site.image_key(mac.site.shrink(_picture(rows=1, cols=1))[0])]
    assert {st["code"]: st["pictures"] for st in built["styles"]} == {"T1002": 2, "T1001": 5}


# ── the catalogue from the 货盘 (catalog.source: huopan, 2026-11-19) ────────

ITEM_C, SKU_C1, SKU_C2 = "3000000000000000303", "3100000000000000331", "3100000000000000332"
ITEM_D, ITEM_E, ITEM_F = "3000000000000000304", "3000000000000000305", "3000000000000000306"
ITEM_G, ITEM_H, ITEM_I = "3000000000000000307", "3000000000000000308", "3000000000000000310"
ITEM_GONE = "3000000000000000399"                                   # on the 货盘, no longer in the 抖店 catalogue
STYLE_OF.update({"T72509018B-L": "T72509018B", "T1030A-F": "T1030", "T1040A-F": "T1040", "T1050A-M": "T1050",
                 "T1050A-L": "T1050", "T1060A-M": "T1060", "T1060A-L": "T1060"})


def huopan_products():
    """products() and more 抖店 products: an old one whose two colours are two 聚水潭 styles, one whose style has no
    stock at all, one whose code 聚水潭 does not know, one with only the platform's virtual stock, one without any
    picture, and two whose M and L 聚水潭 gives the same size (the first one's SKU names say which is which)."""
    shop = products()

    def item(item_id, title, *skus):
        return {"id": item_id, "title": title, "price": "199.00", "skus": [
            {"id": "31000000000000%05d" % (int(item_id[-3:]) * 10 + n), "name": name, "price": "199.00", "code": code}
            for n, (name, code) in enumerate(skus)]}
    shop["platforms"]["dy"]["items"] += [
        {"id": ITEM_C, "title": "测试复古贝雷帽", "price": "269.00", "skus": [
            {"id": SKU_C1, "name": "黑色", "price": "269.00", "code": "T72509018A-L"},
            {"id": SKU_C2, "name": "驼色", "price": "269.00", "code": "T72509018B-L"}]},
        item(ITEM_D, "测试预售礼帽", ("黑色", "T1030A-F")),
        item(ITEM_E, "测试新编码帽", ("黑色", "T9999Z-F")),
        item(ITEM_F, "测试只有虚拟库存的帽", ("黑色", "T1009A-F")),
        item(ITEM_G, "测试没有图的帽", ("黑色", "T1040A-F")),
        item(ITEM_H, "测试两个码的帽", ("M黑色", "T1050A-M"), ("L黑色", "T1050A-L")),
        item(ITEM_I, "测试码分不出的帽", ("黑色", "T1060A-M"), ("黑色", "T1060A-L"))]
    return shop


BOTH = "尺码:M(56-58cm) L(58-60cm)"                                   # (聚水潭's spec on each SKU of such a style)
HUOPAN_DETAILS = {**DETAILS,
                  "T72509018A": [sku("T72509018A-L", "测试复古贝雷帽", "黑色", "尺码:L(58-60cm)", 6)],
                  "T72509018B": [sku("T72509018B-L", "测试复古贝雷帽", "驼色", "尺码:L(58-60cm)", 4)],
                  "T1030": [sku("T1030A-F", "测试预售礼帽", "黑色", "均码", 0)],
                  "T1040": [sku("T1040A-F", "测试没有图的帽", "黑色", "均码", 9)],
                  "T1050": [sku("T1050A-M", "测试两个码的帽", "黑色", BOTH, 3), sku("T1050A-L", "测试两个码的帽", "黑色", BOTH, 0)],
                  "T1060": [sku("T1060A-M", "测试码分不出的帽", "黑色", BOTH, 3),
                            sku("T1060A-L", "测试码分不出的帽", "黑色", BOTH, 3)]}
# make_huopan.py's items.json / items-new.json, as it writes them (in its own order here; names, prices invented)
HUOPAN_MAIN = [
    {"n": 2, "no": "3.1", "dy": ITEM_A, "name": "ERP 里的名字", "short": "测试渔夫帽", "price": 199.0,
     "colours": ["黑色", "米白"], "size": "均码", "link": "https://haohuo.jinritemai.com/x?id=" + ITEM_A},
    {"n": 1, "no": "3.2", "dy": ITEM_B, "short": "测试棒球帽", "price": 159.0, "colours": ["藏青"]},
    {"n": 3, "dy": ITEM_F, "short": "测试只有虚拟库存的帽"},
    {"n": 4, "dy": ITEM_GONE, "short": "测试下架的帽"},
    {"n": 5, "dy": ITEM_D, "short": "测试预售礼帽"},
    {"n": 6, "dy": ITEM_G, "short": "测试没有图的帽"}]
HUOPAN_NEW = [{"n": 26, "dy": ITEM_E, "short": "测试新编码帽"},
              {"n": 25, "dy": ITEM_C, "short": "测试复古贝雷帽", "colours": ["黑色", "驼色"]},
              {"n": 27, "dy": ITEM_H, "short": "测试两个码的帽"},
              {"n": 28, "dy": ITEM_I, "short": "测试码分不出的帽"}]


def huopan_files(tmp_path, main=None, new=None):
    paths = []
    for name, rows in (("items.json", main if main is not None else HUOPAN_MAIN),
                       ("items-new.json", new if new is not None else HUOPAN_NEW)):
        path = tmp_path / name
        path.write_text(json.dumps(rows, ensure_ascii=False), encoding="utf-8")
        paths.append(str(path))
    return paths


def huopan_build(worker, tmp_path, jst=None, fetched=None, main=None, new=None, **conf):  # noqa: F811
    """build_catalog with ``catalog.source: huopan`` over the two list files (``main`` / ``new``: their rows); the
    style T1040 has no picture anywhere."""
    main, new = huopan_files(tmp_path, main, new)
    conf = {"source": "huopan", "huopan_file": main, "huopan_new_file": new, **conf}
    site_ = worker.sample_site
    settings_ = site_.settings_of({"sample_site": {"url": "https://xuan.example.test", "catalog": conf}})
    jst = jst or FakeJst([], details=HUOPAN_DETAILS, stock={"T1030": 0})

    def fetch(url):
        (fetched if fetched is not None else []).append(url)
        if "T1040" in url:
            return b""
        return png_bytes((30, 40, 90) if "T1001" in url or "T1002" in url else (120, 80, 40), 16)
    return site_.build_catalog(settings_, jst=jst, products=huopan_products(), fetch=fetch, sleep=lambda sec: None)


def test_the_huopan_source_is_the_huopans_own_list_by_number_and_stock_decides_nothing(worker, tmp_path):  # noqa: F811
    """The 货盘's styles in the 货盘's order, each with its number, the 上新 picture's after them in their own group.
    Stock decides nothing (聚水潭's stock is not the real stock): the style with only the platform's virtual stock,
    the one 聚水潭 says has none at all and the colour with only virtual stock are all there; a style is the 抖店
    product on the 货盘 (an old one whose colours are two 聚水潭 styles is one style here, each colour's picture by
    its own style); left out are only a product not in the 抖店 catalogue, codes 聚水潭 does not know and a style
    without a picture; nothing of stock, sales, price or product ids reaches the site."""
    jst, fetched = FakeJst([], details=HUOPAN_DETAILS, stock={"T1030": 0}), []
    built = huopan_build(worker, tmp_path, jst=jst, fetched=fetched)
    assert built["source"] == "huopan"
    assert [(s["no"], s.get("group"), s["code"], s["name"]) for s in built["doc"]["styles"]] == [
        (1, None, "T1002", "测试棒球帽"), (2, None, "T1001", "测试渔夫帽"), (3, None, "T1009", "测试只有虚拟库存的帽"),
        (5, None, "T1030", "测试预售礼帽"), (25, "上新", "T72509018A", "测试复古贝雷帽"),
        (27, "上新", "T1050", "测试两个码的帽"), (28, "上新", "T1060", "测试码分不出的帽")]
    by_no = {s["no"]: s for s in built["doc"]["styles"]}
    assert [(c["name"], [z["sku"] for z in c["sizes"]]) for c in by_no[2]["colours"]] == [
        ("黑色", ["T1001A-F"]), ("米白", ["T1001B-F"])]                    # (米白: only the platform's virtual 1000)
    assert [(c["name"], [(z["label"], z["sku"]) for z in c["sizes"]]) for c in by_no[25]["colours"]] == [
        ("黑色", [("L(58-60cm)", "T72509018A-L")]), ("驼色", [("L(58-60cm)", "T72509018B-L")])]
    assert any("square_T72509018A_" in u for u in fetched) and any("square_T72509018B_" in u for u in fetched)
    assert built["map"]["T1001A-F"]["item_id"] == ITEM_A and built["map"]["T72509018B-L"] == {
        "shop": "dy", "item_id": ITEM_C, "sku_id": SKU_C2, "style": "T72509018A", "name": "测试复古贝雷帽",
        "colour": "驼色", "size": "L(58-60cm)"}
    text = json.dumps(built["doc"], ensure_ascii=False)
    for private in ("stock", "sale", "price", "link", "ERP", ITEM_A, ITEM_C, SKU_A1, "1012", "3.1"):
        assert private not in text
    # every 货盘 number a creator will not find, with why
    assert [(k["no"], k.get("group")) for k in built["skipped"]] == [(4, ""), (6, ""), (26, "上新")]
    why = {k["no"]: k["why"] for k in built["skipped"]}
    assert "抖店商品目录（kb/products.json）里没有这个商品" in why[4] and "一个有图的颜色都没有" in why[6]
    assert "聚水潭里都查不到款号" in why[26]
    assert not any("库存" in k["why"] for k in built["skipped"])
    assert [c[0] for c in jst.calls] == ["sku-styles"] + ["goods-detail"] * 9      # (the stockless style is read too)
    assert [(s["no"], s["listed"], len(s["colours"])) for s in built["styles"]][:2] == [(1, 1, 1), (2, 2, 2)]


def test_two_sizes_that_share_a_label_are_told_apart_only_when_that_is_certain(worker, tmp_path):  # noqa: F811
    """聚水潭 gives both SKUs of a style 「尺码:M(56-58cm) L(58-60cm)」: with the code's ending (-M / -L) and the 抖店 SKU's
    own name saying the same size, each keeps its own (both go up); when the SKU names do not say it, only the first
    goes up and the dry run's line says so."""
    built = huopan_build(worker, tmp_path)
    by_no = {s["no"]: s for s in built["doc"]["styles"]}
    assert [(c["name"], [(z["label"], z["sku"]) for z in c["sizes"]]) for c in by_no[27]["colours"]] == [
        ("黑色", [("M(56-58cm)", "T1050A-M"), ("L(58-60cm)", "T1050A-L")])]
    assert built["map"]["T1050A-L"]["size"] == "L(58-60cm)"
    assert [[z["sku"] for z in c["sizes"]] for c in by_no[28]["colours"]] == [["T1060A-M"]]
    shown = {s["no"]: s for s in built["styles"]}
    assert shown[27]["warn"] == [] and shown[28]["warn"] == ["黑色 M(56-58cm) L(58-60cm) 有两个编码，只放了第一个"]
    split = worker.sample_site.split_sizes
    twins = [sku("X1A-M", "x", "黑色", BOTH, 1), sku("X1A-L", "x", "黑色", BOTH, 1)]
    assert [k["spec"] for k in split(twins, {"X1A-M": "M黑色", "X1A-L": "L黑色"})] == ["M(56-58cm)", "L(58-60cm)"]
    assert twins[0]["spec"] == BOTH                                                 # (copied, never changed in place)
    for names in ({"X1A-M": "黑色", "X1A-L": "L黑色"}, {"X1A-M": "M黑色", "X1A-L": "M黑色"}, {}):
        assert [k["spec"] for k in split(twins, names)] == [BOTH, BOTH]
    odd = [sku("X2A-M", "x", "黑色", "尺码:均码", 1), sku("X2A-L", "x", "黑色", "尺码:均码", 1)]
    assert [k["spec"] for k in split(odd, {"X2A-M": "M黑色", "X2A-L": "L黑色"})] == ["尺码:均码"] * 2   # (spec names neither)


def test_huopan_stock_true_brings_the_stock_rules_back(worker, tmp_path):  # noqa: F811
    """``catalog.huopan_stock: true`` (the old behaviour, for whoever wants it): a style 聚水潭 says has no stock is not
    read, a colour needs min_stock of real stock, and those numbers are listed with the stock as why."""
    jst = FakeJst([], details=HUOPAN_DETAILS, stock={"T1030": 0})
    built = huopan_build(worker, tmp_path, jst=jst, huopan_stock=True)
    assert [s["no"] for s in built["doc"]["styles"]] == [1, 2, 25, 27, 28]
    assert [c["name"] for c in {s["no"]: s for s in built["doc"]["styles"]}[2]["colours"]] == ["黑色"]
    why = {k["no"]: k["why"] for k in built["skipped"]}
    assert "每个颜色的真实库存（库存 − 虚拟库存）都不到 1 件" in why[3] and "整款可用库存是 0" in why[5]
    assert "goods-detail --style-code=T1030" not in [" ".join(c) for c in jst.calls]     # (not read)


def test_the_dry_run_lists_by_number_what_goes_up_and_what_a_creator_will_not_find(worker, tmp_path, capsys):  # noqa: F811
    built = huopan_build(worker, tmp_path)
    worker.sample_site.print_huopan(built)
    out = capsys.readouterr().out
    assert "  货盘 01 | 测试棒球帽 | T1002 | 藏青（M/L） | 1 张图\n" in out              # (as many colours as on the 货盘)
    assert "  货盘 02 | 测试渔夫帽 | T1001 | 黑色（均码）、米白（均码） | 1 张图\n" in out
    assert "  上新 25 | 测试复古贝雷帽 | T72509018A | 黑色（L(58-60cm)）、驼色（L(58-60cm)） | 1 张图\n" in out
    assert "  上新 27 | 测试两个码的帽 | T1050 | 黑色（M(56-58cm)/L(58-60cm)） | 1 张图\n" in out
    assert ("  上新 28 | 测试码分不出的帽 | T1060 | 黑色（M(56-58cm) L(58-60cm)） | 1 张图"
            " | 注意：黑色 M(56-58cm) L(58-60cm) 有两个编码，只放了第一个\n") in out
    assert "货盘上有、网站上没有的 3 款（达人在网站上找不到这几个序号）：" in out
    assert "  · 货盘 04 | 测试下架的帽 | 抖店商品目录（kb/products.json）里没有这个商品" in out
    assert "  · 货盘 06 | 测试没有图的帽 | T1040（测试没有图的帽）：一个有图的颜色都没有，这一款没放\n" in out
    assert "  · 上新 26 | 测试新编码帽 | 这个抖店商品的编码在聚水潭里都查不到款号" in out
    assert out.count("有两个编码") == 1 and out.count("一个有图的颜色都没有") == 1 and "货盘 01：" not in out
    built = huopan_build(worker, tmp_path, main=[dict(HUOPAN_MAIN[1], colours=["藏青", "米白"])], huopan_new_file="")
    worker.sample_site.print_huopan(built)
    assert "  货盘 01 | 测试棒球帽 | T1002 | 藏青（M/L） | 货盘上 2 色、网站上 1 色 | 1 张图\n" in capsys.readouterr().out


def test_a_huopan_list_that_is_not_one_is_refused_before_anything_is_read(worker, tmp_path):  # noqa: F811
    site_ = worker.sample_site
    calls = []
    for rows, why in (([], "要是一个列表"), ({"n": 1}, "要是一个列表"), ([{"dy": ITEM_A, "short": "帽"}], "n（货盘序号）"),
                      ([{"n": 0, "dy": ITEM_A, "short": "帽"}], "n（货盘序号）"),
                      ([{"n": True, "dy": ITEM_A, "short": "帽"}], "n（货盘序号）"),
                      ([{"n": 1, "dy": ITEM_A, "short": "帽"}, {"n": 1, "dy": ITEM_B, "short": "帽"}], "写了两次"),
                      ([{"n": 1, "dy": "x", "short": "帽"}], "抖店商品 ID"), ([{"n": 1, "dy": ITEM_A}], "没有款名")):
        with pytest.raises(site_.SiteError, match=why):
            huopan_build(worker, tmp_path, jst=lambda words: calls.append(words), main=rows, huopan_new_file="")
    with pytest.raises(site_.SiteError, match="同一个序号：02"):
        huopan_build(worker, tmp_path, jst=lambda words: calls.append(words),
                     new=[{"n": 2, "dy": ITEM_C, "short": "测试复古贝雷帽"}])
    with pytest.raises(site_.SiteError, match="读不了"):
        huopan_build(worker, tmp_path, jst=lambda words: calls.append(words), huopan_file=str(tmp_path / "none.json"))
    settings_ = site_.settings_of({"sample_site": {"url": "https://xuan.example.test", "catalog": {"source": "huopan"}}})
    with pytest.raises(site_.SiteError, match="catalog.huopan_file"):
        site_.build_catalog(settings_, jst=lambda words: calls.append(words), products=huopan_products())
    assert calls == []
    # without the 上新 file it is the 货盘 alone, in one group
    built = huopan_build(worker, tmp_path, huopan_new_file="")
    assert [s["no"] for s in built["doc"]["styles"]] == [1, 2, 3, 5]
    assert not any("group" in s for s in built["doc"]["styles"])


def test_the_huopan_catalogue_goes_up_and_the_page_shows_the_numbers(worker, site, tmp_path):  # noqa: F811
    """Up to the real site: the numbers and the group are kept, the page shows 「货盘 01」… and the search box; a
    catalogue of the old sources has neither (its doc has no ``no`` / ``group``)."""
    site_ = worker.sample_site
    built = huopan_build(worker, tmp_path)
    client = site_.SiteClient(site.base, SITE_TOKEN)
    answer = site_.upload_catalog(client, built, tmp_path / "home")
    assert answer["styles"] == 7
    shown = site.admin("GET", "catalog").json()["styles"]
    assert [(s["no"], s.get("group")) for s in shown] == [(1, None), (2, None), (3, None), (5, None), (25, "上新"),
                                                          (27, "上新"), (28, "上新")]
    link = client.create_link(ref="p1", owner="main", max_items=3, expires_days=14)
    page = site.creator.get("/s/" + token_from_url(link["url"])).text
    assert re.findall(r'<p class="hp-no">([^<]*)</p>', page) == ["货盘 01", "货盘 02", "货盘 03", "货盘 05", "上新 25",
                                                                 "上新 27", "上新 28"]
    assert "data-find" in page
    old = tb_build(worker, FakeJst([tb_row("T1002A-M", 90), tb_row("T1001A-F", 80)]))
    assert not any({"no", "group"} & set(s) for s in old["doc"]["styles"])
    assert [c["name"] for c in {s["code"]: s for s in old["doc"]["styles"]}["T1001"]["colours"]] == ["黑色"]


def test_her_choice_becomes_the_shops_products_and_sku_ids(mac, worker):  # noqa: F811
    site_ = worker.sample_site
    uploaded(mac, worker)
    conf = site_.settings_of(mac.settings)
    order = {"id": 7, "account": ACCOUNT, "items": [{"sku": "T1001A-F"}, {"sku": "T1002A-M"}, {"sku": "T1002A-L"}],
             "receiver": {"name": "小美", "phone": "〈手机1〉", "province": "浙江省", "city": "杭州市", "district": "西湖区",
                          "address": "测试路 1 号"}}
    action = site_.order_action(order, site_.load_map(mac.home), conf)
    assert action["items"] == [{"item_id": ITEM_A, "skus": [{"sku_id": SKU_A1, "qty": 1}]},
                               {"item_id": ITEM_B, "skus": [{"sku_id": SKU_B1, "qty": 1}, {"sku_id": SKU_B2, "qty": 1}]}]
    assert action["creator_account"] == ACCOUNT and action["receiver"]["phone"] == "〈手机1〉"
    assert platforms.check_action(action, catalog=products())["shop"] == "dy"        # the Mac's own check takes it
    for broken, why in (({**order, "account": ""}, "抖音号"), ({**order, "items": [{"sku": "T9999Z-F"}]}, "目录表里没有"),
                        ({**order, "items": []}, "没有选款")):
        with pytest.raises(site_.SiteError, match=why):
            site_.order_action(broken, site_.load_map(mac.home), conf)


# ── the audit step (src/prm/platforms.py) ──────────────────────────────────

ACTION = {"action": "jst.sample_order", "shop": "dy", "creator_platform": "dy", "creator_account": ACCOUNT,
          "items": [{"item_id": ITEM_A, "skus": [{"sku_id": SKU_A1, "qty": 1}]}],
          "receiver": {"name": "小美", "phone": PHONE, "province": "浙江省", "city": "杭州市", "district": "西湖区",
                       "address": "测试路 1 号"}}


def run_plan(mac, worker, tmp_path, key, *audit_rules, steps=("create", "audit")):  # noqa: F811
    mac.node.rules(jst_rules(*audit_rules))
    cfg = worker.platforms.config(mac.settings)
    return worker.platforms.execute(ACTION, cfg, plan={"steps": list(steps)}, key=key, ledger=tmp_path / "ledger",
                                    catalog=products())


def test_only_a_preview_told_to_plans_the_audit(mac, worker):  # noqa: F811
    cfg = worker.platforms.config(mac.settings)
    plain = worker.platforms.preview(ACTION, cfg, catalog=products())
    assert plain["verdict"] == "ready" and plain["run"] == {"steps": ["create"]}
    audited = worker.platforms.preview(ACTION, cfg, catalog=products(), context={"audit": True})
    assert audited["verdict"] == "ready" and audited["run"] == {"steps": ["create", "audit"]}
    assert {"label": "执行时还会做", "value": platforms.AUDIT_FACT} in audited["facts"]
    assert platforms.check_block(audited)["run"] == {"steps": ["create", "audit"]}     # the bot takes the plan
    with pytest.raises(platforms.ActionError):
        platforms.check_plan(platforms.check_action(ACTION), {"steps": ["audit"]})


def test_the_order_is_made_then_audited_once_each(mac, worker, tmp_path):  # noqa: F811
    record = run_plan(mac, worker, tmp_path, "a" * 32, rule(["sample-audit", f"--order-no={JST_ORDER}"], AUDITED,
                                                            execute=True))
    assert record["outcome"] == platforms.VERIFIED and record["created"]["sample_order_no"] == JST_ORDER
    assert [(s["name"], s["outcome"]) for s in record["steps"]] == [("create", platforms.VERIFIED),
                                                                    ("audit", platforms.VERIFIED)]
    writes = [c["argv"] for c in mac.node.calls() if "--execute" in c["argv"]]
    assert [a[1] for a in writes] == ["sample-create", "sample-audit"]
    assert f"--order-no={JST_ORDER}" in writes[1] and f"--expect-uid={JST_UID}" in writes[1]
    again = worker.platforms.execute(ACTION, worker.platforms.config(mac.settings), plan={"steps": ["create", "audit"]},
                                     key="a" * 32, ledger=tmp_path / "ledger", catalog=products())
    assert again["outcome"] == "ALREADY_RUN" and len([c for c in mac.node.calls() if "--execute" in c["argv"]]) == 2


def test_an_order_audited_already_needs_nothing_more(mac, worker, tmp_path):  # noqa: F811
    record = run_plan(mac, worker, tmp_path, "b" * 32, rule(["sample-audit"], {"outcome": "ALREADY_DONE"}, execute=True))
    assert record["outcome"] == platforms.VERIFIED and record["steps"][1]["outcome"] == "NO_CHANGE_NEEDED"


@pytest.mark.parametrize("answer, exit_code, outcome", [
    ({"outcome": "FAILED", "note": "平台没有审核通过：没有审核权限"}, 1, "PARTIAL"),
    (None, 77, "PARTIAL"), ({"outcome": "ACCEPTED_UNVERIFIED", "note": "读回时出错"}, 1, "ACCEPTED_UNVERIFIED"),
    ({"outcome": "INDETERMINATE", "note": "没拿到应答"}, 1, "INDETERMINATE")])
def test_an_audit_that_did_not_go_through_says_the_order_exists_and_never_to_make_another(mac, worker, tmp_path,  # noqa: F811
                                                                                         answer, exit_code, outcome):
    record = run_plan(mac, worker, tmp_path, "c" * 32, rule(["sample-audit"], answer, execute=True, exit=exit_code,
                                                            stderr="" if answer else "[NOT_LOGGED_IN] 登录失效\n"))
    assert record["outcome"] == outcome and record["created"]["sample_order_no"] == JST_ORDER
    said = " ".join(record["problems"])
    assert f"聚水潭寄样单 {JST_ORDER} 已经建好" in said and "不要再建一张" in said
    assert platforms.check_record(record)["outcome"] == outcome              # the bot reads it as it is


def test_an_order_that_was_not_made_is_never_audited(mac, worker, tmp_path):  # noqa: F811
    mac.node.rules([rule(["sample-create"], {**jst_done("FAILED", order=""), "blocked": ["寄过这个商品"]}, execute=True,
                         exit=1)])
    record = worker.platforms.execute(ACTION, worker.platforms.config(mac.settings),
                                      plan={"steps": ["create", "audit"]}, key="d" * 32, ledger=tmp_path / "ledger",
                                      catalog=products())
    assert record["outcome"] != platforms.VERIFIED
    assert [c["argv"][1] for c in mac.node.calls()] == ["sample-create"]


# ── end to end ─────────────────────────────────────────────────────────────

def test_from_her_link_to_an_audited_order_with_one_approval_and_no_photo_check(mac, worker, bot, site):  # noqa: F811
    uploaded(mac, worker)
    party = bot.prm.store.party_by_wxid(CREATOR)
    assert bot.prm.store.add_creator_link(party["id"], ACCOUNT, source="console")

    # 1. the operator asks for her link: the Mac makes it on the site, no model; its sentence waits for a person
    assert bot.prm.deal_action("site_link", {"deal_id": deal_id(bot)})["ok"]
    run_one(worker, bot, mac.settings)
    assert mac.claude.calls() == []
    [link_packet] = waiting(bot)
    assert link_packet["text"].startswith("老师，我们把在售的款式放在这个页面了") and site.base + "/s/" in link_packet["text"]
    token = token_from_url(link_packet["text"].split()[-1])
    [link] = site.admin("GET", "links?owner=main").json()["links"]
    assert link["ref"] == f"p{party['id']}" and link["max_items"] == 3 and link["state"] == "unused"
    assert bot.prm.decide(link_packet["id"], "send")["ok"]
    bot.prm.send_approved()
    assert token in bot.texts[-1][1]

    # 2. she opens it on her phone, picks two hats and types the receiver
    page = site.creator.get(f"/s/{token}")
    assert page.code == 200 and 'data-max="3"' in page.text and "测试渔夫帽" in page.text and "抖音号" not in page.text
    done = submit(site.creator, f"/s/{token}", ["T1001A-F", "T1002A-M"])
    assert done.code in (200, 303)
    # (whoever holds the link sees only the phone's last digits and the city, before anybody took it too: review #10)
    mine = site.creator.get(f"/s/{token}").text
    assert "尾号 0000 · 浙江省杭州市" in mine and PHONE not in mine and "测试路" not in mine and "小美" not in mine

    # 3. a round: the Mac takes it (she can no longer change it), the bot queues its order's job; the round's job
    #    keeps nothing of the receiver
    pulled = round_now(bot, worker, mac)
    assert PHONE not in pulled["result_text"] and "测试路" not in pulled["result_text"]
    assert site.admin("GET", "status").json()["submissions"] == {"new": 0, "taken": 1, "acked": 0}
    assert "已经在安排" in site.creator.get(f"/s/{token}").text

    # 4. the Mac drafts the order without the model and without any photo check; one draft waits, ready
    run_one(worker, bot, mac.settings)
    assert mac.claude.calls() == []
    [packet] = waiting(bot)
    assert packet["tool"] == "jst.sample_order" and packet["job_id"] is None
    assert packet["meta"]["site_order"]["photo_check"] is False and "draft_context" not in packet["meta"]
    preview = packet["platform"]["preview"]
    assert preview["verdict"] == "ready" and preview["run"] == {"steps": ["create", "audit"]}
    assert packet["platform"]["action"]["items"] == [{"item_id": ITEM_A, "skus": [{"sku_id": SKU_A1, "qty": 1}]},
                                                     {"item_id": ITEM_B, "skus": [{"sku_id": SKU_B1, "qty": 1}]}]
    assert packet["platform"]["action"]["receiver"]["phone"].startswith("〈手机")
    sheets = packet["meta"].get("operator_files") or []
    assert [f["name"].startswith("选款单-") for f in sheets] == [True]       # her hats' pictures, for the operators
    spec = [c for c in mac.node.calls() if c["argv"][1] == "sample-create"][-1]["spec"]
    assert spec["receiver"]["phone"] is None and spec["daren"] == {"platform": "DY", "account": ACCOUNT}
    assert not list((mac.home / "platform" / "sample-site" / "sheets").glob("*"))        # the Mac keeps no copy

    # 5. one approval: the order is made with the number put back, then audited; only then she hears from us
    before = len(bot.texts)
    assert bot.prm.decide(packet["id"], "execute")["ok"]
    assert bot.prm.store.packet(packet["id"])["status"] == EXECUTING
    run_one(worker, bot, mac.settings)
    writes = [c for c in mac.node.calls() if "--execute" in c["argv"]]
    assert [c["argv"][1] for c in writes] == ["sample-create", "sample-audit"]
    assert writes[0]["spec"]["receiver"] == {"name": "小美", "phone": PHONE, "state": "浙江省", "city": "杭州市",
                                             "district": "西湖区", "address": "测试路 1 号"}
    assert [(g["product"], g["sku"], g["qty"]) for g in writes[0]["spec"]["goods"]] == [(ITEM_A, SKU_A1, 1),
                                                                                         (ITEM_B, SKU_B1, 1)]
    assert bot.prm.store.packet(packet["id"])["status"] == APPROVED
    bot.prm.send_approved()
    assert bot.prm.store.packet(packet["id"])["status"] == SENT
    assert bot.texts[before:] == [(CREATOR, "老师，您选的款我们收到啦，已经在安排了～")]

    # 6. the next round tells the site the bot has it: the site keeps only masked remnants of the receiver
    round_now(bot, worker, mac)
    assert site.admin("GET", "status").json()["submissions"] == {"new": 0, "taken": 0, "acked": 1}
    assert bot.prm.store.site_order(1)["acked"] == 1
    page = site.creator.get(f"/s/{token}").text
    assert PHONE not in page and "测试路" not in page and "小美" not in page and "西湖区" not in page
    assert "尾号 0000 · 浙江省杭州市" in page                       # (after the ack: the site itself keeps no more than this)
    [kept] = [tuple(r) for r in __import__("sqlite3").connect(site.app.config.db_path).execute(
        "SELECT receiver FROM submissions")]
    assert json.loads(kept[0]) == {"name": "", "phone": "0000", "province": "浙江省", "city": "杭州市", "district": "",
                                   "address": ""}
    # and nothing of hers was written to the worker's outbox on the way
    assert not any(PHONE in p.read_text(encoding="utf-8", errors="ignore")
                   for p in (mac.home).rglob("*") if p.is_file() and p.suffix in (".json", ".log", ".txt"))


def test_a_site_that_cannot_be_reached_stops_the_round_and_nothing_is_lost(mac, worker, bot, site):  # noqa: F811
    mac.settings["sample_site"] = {**mac.settings["sample_site"], "token": "w" * 40}
    job = round_now(bot, worker, mac)
    assert json.loads(job["result_text"])["stopped"]["verdict"] == "unauthorized"
    assert bot.prm.sample_site.status()["last"]["stopped"]["verdict"] == "unauthorized"


def test_a_link_asked_of_a_mac_without_the_site_fails_without_a_draft(mac, worker, bot):  # noqa: F811
    del mac.settings["sample_site"]
    assert bot.prm.deal_action("site_link", {"deal_id": deal_id(bot)})["ok"]
    run_one(worker, bot, mac.settings)
    assert waiting(bot) == [] and mac.claude.calls() == []
    assert "选款链接没建成" in " ".join(n["text"] for n in bot.prm.store.deal(deal_id(bot))["notices"])
