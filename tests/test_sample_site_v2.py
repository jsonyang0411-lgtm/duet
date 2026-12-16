"""P2: dual-platform links, filtering, internal admin and CPU visual comparison. All data is invented."""

import gzip
import json
import re
import sqlite3
from urllib.parse import urlsplit

import pytest

from sample_site import visual
from sample_site.app import create_app
from sample_site.catalog import MAX_STYLES
from sample_site.config import Config
from sample_site.store import Store
from sample_site_fakes import (TOKEN, Client, details, fake_catalogue, hidden_fields, png_bytes,
                               upload_fake_catalogue)


class Clock(object):
    def __init__(self):
        self.now = 1_800_000_000.0

    def __call__(self):
        return self.now


@pytest.fixture
def clock():
    return Clock()


@pytest.fixture
def make_app(tmp_path, clock):
    made = []

    def make(**kw):
        kw.setdefault("db_path", str(tmp_path / "site.db"))
        app = create_app(Config(admin_token=TOKEN, clock=clock, **kw))
        made.append(app)
        return app

    yield make
    for app in made:
        app.close()


@pytest.fixture
def app(make_app):
    return make_app()


@pytest.fixture
def client(app):
    return Client(app)


@pytest.fixture
def shop(client):
    client.keys = upload_fake_catalogue(client)
    return client


def new_link(client, **body):
    body.setdefault("ref", "deal:demo")
    resp = client.api("POST", "links", body)
    assert resp.code == 200, resp.text
    return resp.json()


def path_of(link):
    return urlsplit(link["url"]).path


def submit(client, path, picks, **fields):
    form = [("action", "review")] + [("pick", p) for p in picks] + list(details(**fields).items())
    confirm = client.post_form(path, form)
    assert confirm.code == 200 and "确认提交" in confirm.text, confirm.text[:500]
    return client.post_form(path, hidden_fields(confirm.text) + [("action", "submit")])


def login(client, password=TOKEN):
    resp = client.post_form("/admin/login", [("password", password)])
    assert resp.code == 303, resp.text
    return resp


def nonce_of(text):
    return re.search(r'name="nonce" value="([0-9a-f.]+)"', text).group(1)


def admin_post(client, url, fields):
    page = client.get(url)
    assert page.code == 200, page.text[:300]
    return client.post_form(url, list(fields) + [("nonce", nonce_of(page.text))])


def multipart(fields, filename, data, mime="image/png"):
    boundary = "----sample-site-demo-boundary"
    parts = []
    for key, value in fields:
        parts.append("--%s\r\nContent-Disposition: form-data; name=\"%s\"\r\n\r\n%s\r\n" % (boundary, key, value))
    parts.append("--%s\r\nContent-Disposition: form-data; name=\"photo\"; filename=\"%s\"\r\n"
                 "Content-Type: %s\r\n\r\n" % (boundary, filename, mime))
    return "".join(parts).encode("utf-8") + data + ("\r\n--%s--\r\n" % boundary).encode("utf-8")


def test_catalog_optional_fields_and_limits(shop):
    body = fake_catalogue(shop.keys)
    body["styles"][0].update(category="药盒帽", shops=["dy", "xhs"], tags=["主推货盘", "上新"],
                             tier_min=2, sku_codes=["INTERNAL-DEMO-01"])
    resp = shop.api("PUT", "catalog", body)
    assert resp.code == 200, resp.text
    style = shop.api("GET", "catalog").json()["styles"][0]
    assert style["category"] == "药盒帽" and style["shops"] == ["dy", "xhs"]
    assert style["tags"] == ["主推货盘", "上新"] and style["tier_min"] == 2
    assert style["sku_codes"] == ["INTERNAL-DEMO-01"] and MAX_STYLES == 3000
    for change in ({"shops": ["tb"]}, {"shops": []}, {"tier_min": 4}, {"tier_min": True},
                   {"tags": ["a"] * 7}, {"category": "帽" * 21}, {"sku_codes": ["bad code"]},
                   {"aka": "别名"}, {"aka": ["别名"] * 17}, {"aka": ["名" * 81]}, {"aka": [""]}, {"aka": [7]}):
        bad = fake_catalogue(shop.keys)
        bad["styles"][0].update(change)
        assert shop.api("PUT", "catalog", bad).code == 400, change


def test_xhs_link_filters_styles_on_get_and_post_and_pull_inherits_metadata(shop):
    body = fake_catalogue(shop.keys)
    body["styles"][0].update(group="主推货盘", tier_min=2, shops=["dy", "xhs"], category="药盒帽")
    body["styles"][1].update(group="上新", tier_min=3, shops=["dy"], category="贝雷帽")
    body["styles"][2].update(group="上新", tier_min=0, shops=["dy", "xhs"], category="毛线帽")
    assert shop.api("PUT", "catalog", body).code == 200
    link = new_link(shop, platform="xhs", tier_level=2, tier_label="A档·测试", visible_groups=["主推货盘"],
                    max_items=10, ask_account=True)
    assert link["platform"] == "xhs" and link["tier_level"] == 2 and link["visible_groups"] == ["主推货盘"]
    page = shop.get(path_of(link))
    assert "小红书号" in page.text and "抖音号" not in page.text
    assert "测试渔夫帽" in page.text and "测试棒球帽" not in page.text and "测试贝雷帽" not in page.text
    assert "A档·测试" not in page.text and "T1002A-M" not in page.text
    bad = shop.post_form(path_of(link), [("action", "review"), ("pick", "T1002A-M"), ("account", "ab")]
                         + list(details().items()))
    assert "请填写正确的小红书号" in bad.text
    hidden = shop.post_form(path_of(link), [("action", "review"), ("pick", "T1002A-M"), ("account", "demo.xhs-01")]
                            + list(details().items()))
    assert "款式有更新" in hidden.text
    done = submit(shop, path_of(link), ["T1001A-F"], account="demo.xhs-01")
    assert done.code == 303
    sub = shop.api("POST", "submissions/pull", {"owner": "main"}).json()["submissions"][0]
    assert sub["platform"] == "xhs" and sub["tier_label"] == "A档·测试" and sub["account"] == "demo.xhs-01"


def test_creator_catalogue_filters_lazy_images_and_csp(shop):
    body = fake_catalogue(shop.keys)
    body["styles"][0].update(category="药盒帽", tags=["主推货盘"], group="主推货盘", tier_min=0, no=5)
    body["styles"][1].update(category="贝雷帽", tags=["上新"], group="上新", tier_min=0)
    body["styles"][2].update(category="毛线帽", tier_min=0)
    assert shop.api("PUT", "catalog", body).code == 200
    page = shop.get(path_of(new_link(shop)))
    for text in ("data-filter", "主推货盘", "本月上新", "全部款式", "data-category=\"药盒帽\"",
                 "data-category=\"贝雷帽\"", "id=\"catalog-q\"", "decoding=\"async\"", "loading=\"lazy\"", "data-search=\"05"):
        assert text in page.text, text
    assert shop.app.static_urls["catalog_css"] in page.text and shop.app.static_urls["catalog_js"] in page.text
    assert shop.get(shop.app.static_urls["catalog_css"]).code == 200
    assert shop.get(shop.app.static_urls["catalog_js"]).code == 200
    assert "<style" not in page.text and " style=" not in page.text
    assert re.findall(r"<script(?![^>]*\bsrc=)", page.text) == []
    assert "T1001A-F" not in page.text.split("data-search")[1].split(">")[0]


def test_old_links_table_is_migrated_without_losing_rows(tmp_path, clock):
    path = str(tmp_path / "old.db")
    conn = sqlite3.connect(path)
    conn.execute("""CREATE TABLE links (
        id INTEGER PRIMARY KEY AUTOINCREMENT, token_hash TEXT NOT NULL UNIQUE, ref TEXT NOT NULL,
        owner TEXT NOT NULL, kind TEXT NOT NULL, max_items INTEGER NOT NULL, ask_account INTEGER NOT NULL,
        max_uses INTEGER, uses INTEGER NOT NULL DEFAULT 0, parent_id INTEGER, created_at REAL NOT NULL,
        expires_at REAL NOT NULL, revoked_at REAL, origin_nonce TEXT)""")
    conn.execute("INSERT INTO links(token_hash, ref, owner, kind, max_items, ask_account, created_at, expires_at) "
                 "VALUES('hash', 'deal:old', 'main', 'personal', 3, 0, 1, 9999999999)")
    conn.commit()
    conn.close()
    store = Store(path, clock)
    columns = {row[1] for row in store._conn.execute("PRAGMA table_info(links)")}
    assert {"platform", "tier_level", "tier_label", "visible_groups"} <= columns
    old = store.link_by_id(1)
    assert old["ref"] == "deal:old" and old["platform"] == "dy" and old["tier_level"] == 0
    store.close()


def test_admin_login_limit_cookie_gallery_and_csp(make_app):
    client = Client(make_app(rate_admin_fail=(2, 60)))
    upload_fake_catalogue(client)
    assert client.get("/admin").code == 303 and client.get("/admin/").code == 303
    assert client.get("/admin/login").code == 200
    assert client.get("/admin/gallery").code == 303
    assert client.post_form("/admin/login", [("password", "wrong")]).code == 401
    assert client.post_form("/admin/login", [("password", "wrong")]).code == 401
    assert client.post_form("/admin/login", [("password", "wrong")]).code == 429
    logged = login(client)
    cookie = logged.header("Set-Cookie")
    assert "HttpOnly" in cookie and "SameSite=Strict" in cookie and "Secure" in cookie
    page = client.get("/admin/gallery")
    assert page.code == 200 and "T1001A-F" in page.text and "复制编码" in page.text
    assert page.header("Cache-Control") == "no-store" and page.header("X-Robots-Tag") == "noindex, nofollow"
    assert "<style" not in page.text and " style=" not in page.text
    assert re.findall(r"<script(?![^>]*\bsrc=)", page.text) == []
    assert client.get(client.app.static_urls["admin_css"]).code == 200
    assert client.get(client.app.static_urls["admin_js"]).code == 200


def test_independent_admin_web_password(make_app, tmp_path):
    password_file = tmp_path / "web-password"
    password_file.write_text("demo-password-01")
    cfg = Config.from_env({"SAMPLE_SITE_ADMIN_TOKEN": TOKEN,
                           "SAMPLE_SITE_ADMIN_WEB_PASSWORD_FILE": str(password_file)})
    assert cfg.admin_web_password == "demo-password-01"
    client = Client(make_app(admin_web_password="demo-password-01"))
    assert client.post_form("/admin/login", [("password", TOKEN)]).code == 401
    login(client, "demo-password-01")
    assert client.get("/admin/gallery").code == 200


def test_admin_create_and_revoke_link_with_presets(shop):
    login(shop)
    resp = admin_post(shop, "/admin/links", [
        ("action", "create"), ("ref", "deal:p2"), ("platform", "xhs"), ("tier_level", "2"),
        ("max_items", "10"), ("tier_label", "A档·演示"), ("visible_groups", "主推货盘,上新"),
        ("expires_days", "20"), ("ask_account", "1"),
    ])
    assert resp.code == 200 and "老师您好" in resp.text and "/s/" in resp.text
    match = re.search(r'href="([^"]*/s/[^"]+)"', resp.text)
    assert match and "T1001" not in shop.get(match.group(1)).text
    rows = shop.api("GET", "links").json()["links"]
    assert rows[-1]["platform"] == "xhs" and rows[-1]["max_items"] == 10 and rows[-1]["tier_level"] == 2
    link_id = rows[-1]["id"]
    revoked = admin_post(shop, "/admin/links", [("action", "revoke"), ("link_id", str(link_id))])
    assert revoked.code == 200 and "已作废" in revoked.text


def test_admin_submissions_are_masked_and_show_state(shop):
    done = submit(shop, path_of(new_link(shop, ask_account=True)), ["T1001A-F"], account="demo.account")
    assert done.code == 303
    login(shop)
    page = shop.get("/admin/submissions")
    assert "待助手拉取" in page.text and "T1001A-F" in page.text and "尾号 0000" in page.text
    assert "13800000000" not in page.text and "测试路" not in page.text and "小美" not in page.text
    shop.api("POST", "submissions/pull", {"owner": "main"})
    assert "已拉取" in shop.get("/admin/submissions").text


def test_visual_index_and_top_match_export(shop):
    query = png_bytes((130, 20, 40))
    vector = visual.feature_of_image(query)
    body = {"entries": [{"code": "T1003", "colour": "酒红", "image": shop.keys["e"], "vector": vector}]}
    packed = gzip.compress(json.dumps(body).encode("utf-8"))
    resp = shop.request("POST", "/admin/api/visual-index", body=packed,
                        headers={"Authorization": "Bearer " + TOKEN}, content_type="application/gzip")
    assert resp.code == 200 and resp.json()["entries"] == 1
    login(shop)
    page = shop.get("/admin/compare")
    fields = [("action", "match"), ("nonce", nonce_of(page.text)), ("codes", "")]
    upload = multipart(fields, "hat.png", query)
    result = shop.request("POST", "/admin/compare", body=upload, content_type="multipart/form-data; boundary=----sample-site-demo-boundary")
    assert result.code == 200, result.text[:500]
    assert "测试贝雷帽" in result.text and "100.0%" in result.text and "T1003A-F" in result.text
    upload_id = re.search(r'name="upload_id" value="([^"]+)"', result.text).group(1)
    nonce = re.findall(r'name="nonce" value="([0-9a-f.]+)"', result.text)[-1]
    export = shop.post_form("/admin/compare-export", [("upload_id", upload_id), ("codes", "T1003:酒红"), ("nonce", nonce)])
    assert export.code == 200 and export.body.startswith(b"\x89PNG\r\n\x1a\n")


def test_manual_compare_bad_image_and_gallery_xss(shop):
    body = fake_catalogue(shop.keys)
    body["styles"][0]["name"] = "<script>alert(1)</script>"
    assert shop.api("PUT", "catalog", body).code == 200
    login(shop)
    gallery = shop.get("/admin/gallery")
    assert "<script>alert" not in gallery.text and "&lt;script&gt;" in gallery.text
    page = shop.get("/admin/compare")
    upload = multipart([("action", "match"), ("nonce", nonce_of(page.text)), ("codes", "")], "bad.png", b"not an image")
    resp = shop.request("POST", "/admin/compare", body=upload, content_type="multipart/form-data; boundary=----sample-site-demo-boundary")
    assert resp.code == 400


def test_unlimited_link_shows_no_upper_number_and_caps_at_99(shop):
    assert shop.api("PUT", "catalog", fake_catalogue(shop.keys)).code == 200
    assert shop.api("POST", "links", {"ref": "d", "max_items": 100}).code == 400
    b = shop.get(path_of(new_link(shop, max_items=14, tier_level=1, tier_label="B档")))
    assert 'data-max="14"' in b.text and "</b> / 14 顶" in b.text
    a = shop.get(path_of(new_link(shop, max_items=99, tier_level=2, tier_label="A档·不限")))
    assert 'data-max="99"' in a.text and "</b> 顶" in a.text and "/ 99" not in a.text and "不限" not in a.text
    assert login(shop).code == 303
    page = shop.get("/admin/links")
    for text in ("C档 5顶", "B档 14顶", "A档 不限", 'data-max-preset="99"', 'max="99"'):
        assert text in page.text, text


def test_big_text_answers_are_gzipped_only_for_clients_that_take_it(shop):
    import gzip
    assert shop.api("PUT", "catalog", fake_catalogue(shop.keys)).code == 200
    path = path_of(new_link(shop))
    plain = shop.get(path)
    assert plain.header("Content-Encoding") is None and plain.header("Vary") == "Accept-Encoding"
    packed = shop.get(path, headers={"Accept-Encoding": "br, gzip"})
    assert packed.header("Content-Encoding") == "gzip" and int(packed.header("Content-Length")) == len(packed.body)
    assert len(packed.body) < len(plain.body) and "data-max" in gzip.decompress(packed.body).decode("utf-8")
    assert shop.get(path, headers={"Accept-Encoding": "gzip;q=0"}).header("Content-Encoding") is None
    assert shop.get("/healthz", headers={"Accept-Encoding": "gzip"}).header("Content-Encoding") is None   # (tiny)
    css = shop.get(shop.app.static_urls["catalog_js"], headers={"Accept-Encoding": "gzip"})
    assert css.header("Content-Encoding") == "gzip" and gzip.decompress(css.body)


def test_the_site_also_answers_under_a_path_of_another_domain(make_app):
    """config.mount_url: somebody else's reverse proxy serves the site as https://form.example.com/yang/… and passes
    the path on unchanged, while the site's own address goes on working."""
    shop = Client(make_app(public_url="http://203.0.113.9:2982", mount_url="https://form.example.com/yang/"))
    shop.keys = upload_fake_catalogue(shop)
    assert shop.app.config.mount() == ("/yang", "form.example.com", True)
    link = new_link(shop)
    assert link["url"].startswith("http://203.0.113.9:2982/s/")           # made at the site's own address
    path = path_of(link)
    own, there = shop.get(path), shop.get("/yang" + path, headers={"Host": "form.example.com"})
    assert own.code == there.code == 200
    assert 'href="/static/' in own.text and 'action="%s"' % path in own.text and "/yang" not in own.text
    # the page's own addresses carry the path: styles, scripts, pictures (and the colours' pictures), the form
    assert not re.search(r'\s(?:href|src|action|data-img)="/(?!yang/)', there.text)
    for piece in ('href="/yang/static/', 'src="/yang/static/', 'src="/yang/img/', 'data-img="/yang/img/',
                  'action="/yang%s"' % path):
        assert piece in there.text, piece
    assert shop.get("/yang" + shop.app.static_urls["catalog_js"]).code == 200
    assert shop.get("/yang/healthz").text == "ok" and shop.get("/yang").code == 200
    # redirects, cookies and new links too
    assert shop.get("/yang/admin").header("Location") == "/yang/admin/login"
    logged = shop.post_form("/yang/admin/login", [("password", TOKEN)], headers={"Host": "form.example.com"})
    assert logged.code == 303 and logged.header("Location") == "/yang/admin/gallery"
    assert "Path=/yang/admin" in logged.header("Set-Cookie") and "; Secure" in logged.header("Set-Cookie")
    gallery = shop.get("/yang/admin/gallery", headers={"Host": "form.example.com"})
    assert gallery.code == 200 and 'href="/yang/admin/' in gallery.text
    assert not re.search(r'\s(?:href|src|action|data-img)="/(?!yang/)', gallery.text)
    plain = Client(shop.app).post_form("/admin/login", [("password", TOKEN)])
    assert plain.header("Location") == "/admin/gallery" and "Path=/admin;" in plain.header("Set-Cookie")
    made = shop.request("POST", "/yang/admin/api/links", body=json.dumps({"ref": "deal:demo"}).encode("utf-8"),
                        headers={"Authorization": "Bearer " + TOKEN, "Content-Type": "application/json"})
    assert made.code == 200 and made.json()["url"].startswith("https://form.example.com/yang/s/")
    assert shop.get(urlsplit(made.json()["url"]).path).code == 200
    assert shop.get("/yangs" + path).code == 404 and shop.get("/other" + path).code == 404


def test_without_a_mount_url_no_path_is_a_mount_and_a_bad_one_is_refused(shop, make_app):
    assert shop.app.config.mount() == ("", "", False)
    path = path_of(new_link(shop))
    assert shop.get("/yang" + path).code == 404 and "/yang" not in shop.get(path).text
    for bad in ("https://form.example.com", "https://form.example.com/", "form.example.com/yang", "/yang",
                "https://form.example.com/ya ng", "https://form.example.com/yang?x=1"):
        with pytest.raises(ValueError):
            Config(admin_token=TOKEN, mount_url=bad).validate()
    assert Config(admin_token=TOKEN, mount_url=" https://Form.Example.com/a/b/ ").validate().mount() == (
        "/a/b", "form.example.com", True)
    assert Config.from_env({"SAMPLE_SITE_ADMIN_TOKEN": TOKEN, "SAMPLE_SITE_MOUNT_URL": "http://form.example.com/yang"}
                           ).mount() == ("/yang", "form.example.com", False)


def test_the_per_client_limits_are_settings_for_a_site_whose_visitors_share_one_address(make_app):
    env = {"SAMPLE_SITE_ADMIN_TOKEN": TOKEN}
    cfg = Config.from_env(env)
    assert (cfg.rate_page, cfg.rate_asset, cfg.rate_post, cfg.general_per_client) == (
        (300, 300), (3000, 300), (30, 600), (3, 86400))
    cfg = Config.from_env({**env, "SAMPLE_SITE_RATE_PAGE": "6000/300", "SAMPLE_SITE_RATE_ASSET": " 150000/300 ",
                           "SAMPLE_SITE_RATE_POST": "600/600", "SAMPLE_SITE_GENERAL_PER_CLIENT": "300/86400"})
    assert (cfg.rate_page, cfg.rate_asset, cfg.rate_post, cfg.general_per_client) == (
        (6000, 300), (150000, 300), (600, 600), (300, 86400))
    for name in ("SAMPLE_SITE_RATE_PAGE", "SAMPLE_SITE_RATE_ASSET", "SAMPLE_SITE_RATE_POST",
                 "SAMPLE_SITE_GENERAL_PER_CLIENT"):
        for bad in ("3000", "0/300", "300/0", "many/300", "3000/300/1", "-1/300"):
            with pytest.raises(ValueError):
                Config.from_env({**env, name: bad})
    # the setting is the limit the site keeps: three pictures, the fourth is refused
    shop = Client(make_app(rate_asset=(3, 300)))
    url = shop.app.static_urls["catalog_js"]
    assert [shop.get(url).code for _ in range(4)] == [200, 200, 200, 429]


def test_the_access_log_cuts_a_token_under_the_mount_path_too(make_app):
    import logging
    import threading
    import urllib.request
    from sample_site.app import make_wsgi_server
    app = make_app(mount_url="https://form.example.com/yang")
    server = make_wsgi_server(app, "127.0.0.1", 0)
    lines = []

    class Keep(logging.Handler):
        def emit(self, record):
            lines.append(record.getMessage())

    keep = Keep()
    access = logging.getLogger("sample_site.access")
    level = access.level
    access.addHandler(keep)
    access.setLevel(logging.INFO)
    thread = threading.Thread(target=server.serve_forever, daemon=True)
    thread.start()
    try:
        for path in ("/yang/s/SecretTokenOfALink0000000000000000?x=1", "/s/SecretTokenOfALink0000000000000000"):
            try:
                urllib.request.urlopen("http://127.0.0.1:%d%s" % (server.server_port, path), timeout=5)
            except Exception:
                pass
    finally:
        server.shutdown()
        server.server_close()
        access.removeHandler(keep)
        access.setLevel(level)
    assert len([line for line in lines if "/s/…" in line]) == 2, lines
    assert not any("SecretToken" in line for line in lines), lines


def test_other_names_are_searched_by_the_creator_page_and_the_gallery_but_never_shown(shop):
    body = fake_catalogue(shop.keys)
    body["styles"][0].update(category="药盒帽", group="主推货盘", no=5,
                             aka=["淘宝店里叫 复古羊毛小礼帽", "64f1a2b3c4d5e6f7a8b9c0d1", "730000000001", "淘宝店里叫 复古羊毛小礼帽"])
    assert shop.api("PUT", "catalog", body).code == 200
    assert shop.api("GET", "catalog").json()["styles"][0]["aka"] == [
        "淘宝店里叫 复古羊毛小礼帽", "64f1a2b3c4d5e6f7a8b9c0d1", "730000000001"]
    page = shop.get(path_of(new_link(shop)))
    card = page.text.split("data-search=\"05")[1].split(">")[0]
    assert "复古羊毛小礼帽" in card.split("data-ids")[0] and "730000000001" not in card.split("data-ids")[0]
    assert 'data-ids="64f1a2b3c4d5e6f7a8b9c0d1 730000000001"' in card                 # (ids: only matched whole)
    assert page.text.count("复古羊毛小礼帽") == 1 and page.text.count("730000000001") == 1      # (only in those attributes)
    assert 'maxlength="400"' in page.text and "粘贴商品链接" in page.text
    script = shop.get(shop.app.static_urls["catalog_js"]).text
    assert "linkIds" in script and "nearness" in script
    login(shop)
    assert "测试渔夫帽" in shop.get("/admin/gallery?q=730000000001").text
    assert "<details" not in shop.get("/admin/gallery?q=no-such-name").text
