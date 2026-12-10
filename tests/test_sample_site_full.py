"""P3: the whole on-sale dy/xhs catalogue, local pictures and visual index.  Every value is invented."""

import gzip
import json
import threading
from pathlib import Path
from types import SimpleNamespace

import pytest

from sample_site import visual
from sample_site.app import create_app, make_wsgi_server
from sample_site.config import Config
from sample_site_fakes import Client, png_bytes
from src.prm import platforms
from tools.claude_relay import draft_context
from tools.claude_relay import sample_site as mac

TOKEN = "full-test-token-" + "x" * 32
STYLE1, STYLE2, STYLE3, STYLE4 = (f"A726990100{n}" for n in (1, 2, 3, 4))
CODE1A, CODE1B = STYLE1 + "A-F", STYLE1 + "B-F"
CODE2, CODE3, CODE4 = STYLE2 + "A-F", STYLE3 + "A-F", STYLE4 + "A-F"
DY1, DY2, DY3, DY4 = (f"39000000000000000{n:02d}" for n in (1, 2, 3, 4))
XHS1, XHS2, XHS3, XHS4 = (f"64f1a2b3c4d5e6f7a8b9c0d{n}" for n in (1, 2, 3, 4))
SKU_DY1A, SKU_DY1B, SKU_DY2, SKU_DY3, SKU_DY4 = (f"39100000000000000{n:02d}" for n in (1, 2, 3, 4, 5))
SKU_XHS1A, SKU_XHS1B, SKU_XHS2, SKU_XHS3, SKU_XHS4 = (f"74f1a2b3c4d5e6f7a8b9c0d{n}" for n in (1, 2, 3, 4, 5))


def sku(sku_id, code, on_sale=True):
    return {"id": sku_id, "name": "黑色/均码", "price": "199.00", "code": code, "on_sale": on_sale}


def item(item_id, title, rows, image_file):
    return {"id": item_id, "title": title, "price": "199.00", "image_file": image_file, "skus": rows}


def catalogue():
    return {"version": 1, "synced_at": 1800000000.0, "platforms": {
        "dy": {"ok": True, "complete": True, "items": [
            item(DY1, "ACE7CN 测试贝雷帽 秋冬", [sku(SKU_DY1A, CODE1A), sku(SKU_DY1B, CODE1B)],
                 f"assets/products/dy-{DY1}.jpg"),
            item(DY2, "ACE7CN 测试毛线帽", [sku(SKU_DY2, CODE2)], f"assets/products/dy-{DY2}.jpg"),
            item(DY3, "ACE7CN 测试礼帽", [sku(SKU_DY3, CODE3)], f"assets/products/dy-{DY3}.jpg"),
            item(DY4, "ACE7CN 测试棒球帽", [sku(SKU_DY4, CODE4)], f"assets/products/dy-{DY4}.jpg"),
        ]},
        "xhs": {"ok": True, "complete": True, "items": [
            item(XHS1, "ACE7CN 测试贝雷帽 秋冬", [sku(SKU_XHS1A, CODE1A), sku(SKU_XHS1B, CODE1B)],
                 f"assets/products/xhs-{XHS1}.jpg"),
            item(XHS2, "ACE7CN 测试毛线帽", [sku(SKU_XHS2, CODE2, on_sale=False)],
                 f"assets/products/xhs-{XHS2}.jpg"),
            item(XHS3, "ACE7CN 测试礼帽", [sku(SKU_XHS3, CODE3)], f"assets/products/xhs-{XHS3}.jpg"),
            item(XHS4, "ACE7CN 测试棒球帽", [sku(SKU_XHS4, CODE4)], f"assets/products/xhs-{XHS4}.jpg"),
        ]},
    }}


def skus_json():
    return {
        STYLE1: [{"code": CODE1A, "colour": "颜色:黑色", "spec": "尺码:F(52-60cm)"},
                 {"code": CODE1B, "colour": "米白", "spec": "均码"}],
        STYLE2: [{"code": CODE2, "colour": "黑色", "spec": "尺码:M(56-58cm)"}],
        STYLE3: [{"code": CODE3, "colour": "黑色", "spec": "均码"}],
        STYLE4: [{"code": CODE4, "colour": "藏青", "spec": "L"}],
    }


@pytest.fixture
def world(tmp_path):
    hat = tmp_path / "hat-index"
    workspace = tmp_path / "workspace"
    (hat / "images").mkdir(parents=True)
    (workspace / "assets" / "products").mkdir(parents=True)
    products = catalogue()
    for part in products["platforms"].values():
        for row in part["items"]:
            (workspace / row["image_file"]).write_bytes(png_bytes((40, 100, 160), 18))
    entries = []
    for n, (style, code, colour) in enumerate(((STYLE1, CODE1A, "黑色"), (STYLE2, CODE2, "黑色"),
                                                (STYLE3, CODE3, "黑色")), 1):
        path = hat / "images" / f"sku-{n}.png"
        path.write_bytes(png_bytes((20 * n, 40, 90), 18))
        entries.append({"kind": "sku", "style": style, "colour": colour, "codes": [code], "path": str(path)})
    # STYLE4 has no entries.json row: its conventional sku_squares file exercises the direct local fallback.
    square = hat / STYLE4 / "sku_squares" / f"square_{STYLE4}_藏青.jpg"
    square.parent.mkdir(parents=True)
    square.write_bytes(png_bytes((90, 110, 140), 18))
    main = tmp_path / "main.json"
    new = tmp_path / "new.json"
    main.write_text(json.dumps([{"n": 5, "dy": DY1, "short": "测试贝雷帽"}]), encoding="utf-8")
    new.write_text(json.dumps([{"n": 25, "dy": DY2, "short": "测试毛线帽"}]), encoding="utf-8")
    conf = mac.settings_of({"sample_site": {"url": "https://xuan.example.test", "catalog": {
        "source": "full", "huopan_file": str(main), "huopan_new_file": str(new), "extra_images": 0}}})
    reserved = platforms.reserved_of([{"codes": [STYLE3], "only": [], "note": "虚构独享款"}])[0]

    def held(code, style, item_id):
        return platforms.reserved_hat({"reserved": reserved}, code=code, style=style, item_id=item_id, ids=())

    asked = []

    def local_image(entry):
        asked.append(dict(entry))
        return (workspace / entry["image_file"]).read_bytes()

    def offline(url):
        raise AssertionError("the full fixture must not fetch a remote picture: " + url)

    built = mac.build_full(conf, products=products, skus=skus_json(),
                           titles=[(STYLE1, "ACE7CN 测试贝雷帽 秋冬"), (STYLE2, "ACE7CN 测试毛线帽")],
                           entries=entries, hat_index=hat, reserved=held, local_image=local_image, fetch=offline,
                           task_stage=SimpleNamespace(), draft_context=draft_context, visual=visual,
                           platforms=platforms)
    return SimpleNamespace(built=built, products=products, conf=conf, entries=entries, asked=asked)


@pytest.fixture
def site(tmp_path):
    app = create_app(Config(admin_token=TOKEN, db_path=str(tmp_path / "site.db")))
    server = make_wsgi_server(app, "127.0.0.1", 0)
    thread = threading.Thread(target=server.serve_forever, kwargs={"poll_interval": 0.05}, daemon=True)
    thread.start()
    yield SimpleNamespace(app=app, base="http://127.0.0.1:%d" % server.server_address[1])
    server.shutdown()
    server.server_close()
    app.close()


def test_full_builds_dual_catalogue_groups_and_visual_index(world, site, tmp_path):
    built = world.built
    styles = built["doc"]["styles"]
    assert [s["code"] for s in styles] == [STYLE1, STYLE2, STYLE4]
    assert [(s["no"], s["group"], s["tags"]) for s in styles[:2]] == [(5, "主推货盘", ["主推货盘"]),
                                                                         (25, "上新", ["上新"])]
    assert "no" not in styles[2] and styles[2]["group"] == "全店图库" and "tags" not in styles[2]
    assert styles[2]["name"] == "ACE7CN 测试棒球帽"          # chosen 的 title was retained
    assert [s["category"] for s in styles] == ["贝雷帽", "毛线帽", "棒球帽"]
    assert mac._full_category("没有类型词的名字", platforms) == "其他"
    assert f"assets/products/dy-{DY1}.jpg" in [row.get("image_file") for row in world.asked]
    assert styles[0]["shops"] == ["dy", "xhs"] and styles[1]["shops"] == ["dy"]
    assert styles[2]["shops"] == ["dy", "xhs"]                 # the remaining shop catalogue is included too
    assert all(s["code"] != STYLE3 for s in styles)            # reserved_hat(..., ids=()) excluded it
    assert "xhs:" + CODE2 not in built["map"]                 # on_sale=False is not a sellable xhs SKU
    assert built["map"][CODE1A]["item_id"] == DY1
    assert built["map"]["xhs:" + CODE1A]["item_id"] == XHS1
    assert built["map"]["xhs:" + CODE1A]["sku_id"] == SKU_XHS1A
    assert len(built["visual"]) == 4
    assert all(len(row["vector"]) == 96 for row in built["visual"])
    for row in built["visual"]:
        assert row["vector"] == visual.feature_of_image(built["images"][row["image"]][0])

    client = mac.SiteClient(site.base, TOKEN)
    answer = mac.upload_catalog(client, built, tmp_path / "home")
    assert answer["styles"] == 3 and answer["visual_entries"] == 4
    stored = json.loads(site.app.store.meta("visual_index"))
    assert sum(len(rows) for rows in stored.values()) == 4
    shown = Client(site.app).api("GET", "catalog", token=TOKEN).json()["styles"]
    assert [s["code"] for s in shown] == [STYLE1, STYLE2, STYLE4]
    assert shown[0]["shops"] == ["dy", "xhs"] and shown[1]["shops"] == ["dy"]
    assert mac.load_map(tmp_path / "home")["xhs:" + CODE1A]["item_id"] == XHS1


def test_order_action_uses_the_submission_platform_and_old_dy_map(world):
    order = {"account": "demo.xhs-01", "platform": "xhs", "items": [{"sku": CODE1A}, {"sku": CODE1A}],
             "receiver": {"name": "虚构收货人", "phone": "〈手机1〉", "province": "测试省", "city": "测试市",
                          "district": "测试区", "address": "虚构路 1 号"}}
    action = mac.order_action(order, world.built["map"], world.conf)
    assert action["shop"] == action["creator_platform"] == "xhs"
    assert action["items"] == [{"item_id": XHS1, "skus": [{"sku_id": SKU_XHS1A, "qty": 1}]}]
    assert platforms.check_action(action, catalog=world.products)["shop"] == "xhs"
    spec = platforms._jst_spec(action, {"jst_shops": {"dy": "30000001", "xhs": "30000002"},
                                        "jst_logistics": ["ZTO"]}, world.products, execute=False)
    assert spec["daren"] == {"platform": "XHS", "account": "demo.xhs-01"}
    assert spec["goods"][0]["platform"] == "XHS" and spec["goods"][0]["shop"] == "30000002"

    old = dict(order, account="demo.dy-01")
    old.pop("platform")
    dy = mac.order_action(old, world.built["map"], world.conf)
    assert dy["shop"] == dy["creator_platform"] == "dy" and dy["items"][0]["item_id"] == DY1
    with pytest.raises(mac.SiteError, match="xhs 目录表里没有"):
        mac.order_action(dict(order, items=[{"sku": CODE2}]), world.built["map"], world.conf)


def test_clean_submission_keeps_platform_and_tier_label():
    raw = {"id": 9, "ref": "p1", "kind": "personal", "platform": "xhs", "tier_label": "A档·虚构",
           "account": "demo.xhs-01", "items": [{"sku": CODE1A, "style_name": "虚构款", "colour": "黑色",
                                                "size": "均码", "image": "a" * 32}], "receiver": {}}
    clean = mac.clean_submission(raw)
    assert clean["platform"] == "xhs" and clean["tier_label"] == "A档·虚构"
    old = mac.clean_submission({k: v for k, v in raw.items() if k not in ("platform", "tier_label")})
    assert old["platform"] == "dy" and old["tier_label"] == ""


def test_create_link_dual_parameters_are_preserved(site):
    client = mac.SiteClient(site.base, TOKEN)
    made = client.create_link(ref="general", owner="main", max_items=3, expires_days=14, general=True,
                              ask_account=True, platform="xhs", tier_level=2, tier_label="A档·虚构",
                              visible_groups=["主推货盘", "上新"])
    assert made["platform"] == "xhs" and made["tier_level"] == 2 and made["tier_label"] == "A档·虚构"
    assert made["visible_groups"] == ["主推货盘", "上新"]


def test_visual_index_uses_a_gzip_raw_body(monkeypatch):
    client = mac.SiteClient("https://xuan.example.test", TOKEN)
    seen = {}

    def call(method, path, body=None, raw=None, content_type="", content_encoding=""):
        seen.update(method=method, path=path, body=body, raw=raw, content_type=content_type,
                    content_encoding=content_encoding)
        return {"ok": True, "entries": 1}

    monkeypatch.setattr(client, "_call", call)
    row = {"code": STYLE1, "colour": "黑色", "image": "a" * 32, "vector": [0.0] * 96}
    assert client.put_visual_index([row])["entries"] == 1
    assert seen["raw"].startswith(b"\x1f\x8b") and seen["content_encoding"] == "gzip"
    assert seen["content_type"] == "application/json" and seen["body"] is None
    assert json.loads(gzip.decompress(seen["raw"])) == {"entries": [row]}


def test_old_upload_without_visual_and_old_limits_are_unchanged(tmp_path):
    assert mac.MAX_STYLES == 60 and mac.FULL_MAX_STYLES == 1000

    class OldClient:
        def image_keys(self):
            return set()

        def put_catalog(self, doc):
            return {"version": 1, "styles": len(doc["styles"]), "skus": 0}

        def put_visual_index(self, entries):
            raise AssertionError("old sources have no visual-index call")

    built = {"doc": {"styles": []}, "images": {}, "map": {"A": {"shop": "dy"}}}
    answer = mac.upload_catalog(OldClient(), built, tmp_path / "home")
    assert answer == {"version": 1, "styles": 0, "skus": 0, "images_sent": 0}
    assert mac.load_map(tmp_path / "home") == {"A": {"shop": "dy"}}


def test_main_full_does_not_construct_a_jst_runner(tmp_path, monkeypatch):
    workspace = tmp_path / "workspace"
    (workspace / "kb").mkdir(parents=True)
    (workspace / "kb" / "products.json").write_text(json.dumps(catalogue()), encoding="utf-8")
    config_file = tmp_path / "config.json"
    config_file.write_text(json.dumps({"prm_workspace": str(workspace), "sample_site": {
        "url": "https://xuan.example.test", "token": TOKEN, "catalog": {"source": "full"}}}), encoding="utf-8")
    real_client_of = mac.client_of
    monkeypatch.setattr(mac, "client_of", lambda config: (object(), real_client_of(config)[1]))
    monkeypatch.setattr(mac, "jst_runner", lambda *a, **k: (_ for _ in ()).throw(AssertionError("JST runner used")))
    seen = {}

    def fake_build(conf, **kwargs):
        seen.update(kwargs)
        return {"doc": {"styles": []}, "images": {}, "map": {}, "visual": [], "notes": [], "styles": [],
                "skipped": [], "source": "full"}

    monkeypatch.setattr(mac, "build_catalog", fake_build)
    assert mac.main(["--config", str(config_file), "catalog", "--dry-run"]) == 0
    assert seen["jst"] is None and callable(seen["reserved"]) and seen["hat_index"] is not None
