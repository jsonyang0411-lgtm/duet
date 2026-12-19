"""Browser test of the creator flow on the sample site (Playwright, chromium,
phone viewport). Skipped when Playwright or its browser is missing.

The app is served on a random 127.0.0.1 port; the admin API is called
in-process on the same app object.
"""

import threading
from urllib.parse import urlsplit

import pytest

from sample_site.app import create_app, make_wsgi_server
from sample_site.config import Config

from sample_site_fakes import TOKEN, Client, upload_fake_catalogue

try:
    from playwright.sync_api import Error as PlaywrightError
    from playwright.sync_api import sync_playwright
except ImportError:  # pragma: no cover - depends on the machine
    sync_playwright = None


@pytest.fixture(scope="module")
def browser():
    if sync_playwright is None:
        pytest.skip("Playwright not installed")
    with sync_playwright() as p:
        try:
            b = p.chromium.launch(headless=True)
        except PlaywrightError as exc:
            pytest.skip("chromium for Playwright is missing: %s" % str(exc).splitlines()[0])
        yield b
        b.close()


@pytest.fixture
def site(tmp_path):
    app = create_app(Config(admin_token=TOKEN, db_path=str(tmp_path / "site.db")))
    server = make_wsgi_server(app, "127.0.0.1", 0)
    thread = threading.Thread(target=server.serve_forever, kwargs={"poll_interval": 0.1}, daemon=True)
    thread.start()
    admin = Client(app)
    admin.keys = upload_fake_catalogue(admin)
    admin.base = "http://127.0.0.1:%d" % server.server_address[1]
    yield admin
    server.shutdown()
    server.server_close()
    app.close()


def _link(site, **body):
    body.setdefault("ref", "deal:1")
    resp = site.api("POST", "links", body)
    assert resp.code == 200, resp.text
    return site.base + urlsplit(resp.json()["url"]).path


def _phone(browser, **kw):
    ctx = browser.new_context(viewport={"width": 390, "height": 844}, is_mobile=True, has_touch=True,
                              device_scale_factor=2, locale="zh-CN", **kw)
    page = ctx.new_page()
    problems = []
    page.on("console", lambda m: problems.append(m.text) if m.type == "error" else None)
    page.on("pageerror", lambda e: problems.append(str(e)))
    return ctx, page, problems


def _desktop(browser, **kw):
    ctx = browser.new_context(viewport={"width": 1280, "height": 900}, locale="zh-CN", **kw)
    page = ctx.new_page()
    problems = []
    page.on("console", lambda m: problems.append(m.text) if m.type == "error" else None)
    page.on("pageerror", lambda e: problems.append(str(e)))
    return ctx, page, problems


def test_creator_flow_in_a_phone_browser(browser, site):
    url = _link(site, max_items=2)
    ctx, page, problems = _phone(browser)
    try:
        page.goto(url)
        cards = page.locator("[data-card]")
        assert cards.count() == 3
        assert page.locator(".fallback").first.is_hidden()  # the script took over
        assert page.locator("[data-count]").inner_text() == "0"

        # card 1: switch to the second colour (the picture follows), pick it
        first = cards.nth(0)
        first.locator("[data-colours] .chip").nth(1).click()
        gallery = first.locator("[data-gallery]")
        assert gallery.locator("img").nth(1).get_attribute("src") == "/img/" + site.keys["b"]
        page.wait_for_function("g => Math.round(g.scrollLeft / g.clientWidth) === 1", arg=gallery.element_handle())
        assert first.locator("[data-dots] button").nth(1).get_attribute("aria-current") == "true"
        first.locator("[data-dots] button").nth(0).click()                 # a dot goes back to the first picture
        page.wait_for_function("g => g.scrollLeft === 0", arg=gallery.element_handle())
        first.locator("[data-colours] .chip").nth(1).click()               # (untick, tick: the flow below as before)
        first.locator("[data-colours] .chip").nth(1).click()
        first.locator("[data-pick]").click()
        assert page.locator("[data-count]").inner_text() == "1"
        assert first.locator("[data-pick]").get_attribute("aria-pressed") == "true"
        assert first.locator("[data-pick]").inner_text() == "已选 ✓（点此取消）"
        assert first.locator("[data-colours] .chip").nth(1).get_attribute("aria-pressed") == "true"

        # card 2 has M/L: picking without a colour, then without a size, asks for it
        second = cards.nth(1)
        second.locator("[data-pick]").click()
        assert page.locator("[data-toast]").inner_text() == "请先选颜色"
        second.locator("[data-colours] .chip").nth(0).click()
        second.locator("[data-pick]").click()
        assert page.locator("[data-toast]").inner_text() == "请先选尺码"
        second.locator("[data-sizes] .chip", has_text="L").click()
        second.locator("[data-pick]").click()
        assert page.locator("[data-count]").inner_text() == "2"

        # the cap holds
        cards.nth(2).locator("[data-pick]").click()
        assert "最多选 2 顶" in page.locator("[data-toast]").inner_text()
        assert page.locator("[data-count]").inner_text() == "2"

        # details step, with the paste helper
        page.click("[data-next]")
        page.wait_for_selector("#details", state="visible")
        assert page.locator("#bar").is_hidden()
        assert page.locator("[data-picked] li").count() == 2
        page.fill("#paste", "小美 138-0000-0000 浙江省杭州市西湖区测试路 1 号")
        page.dispatch_event("#paste", "change")  # leaving the box fills the fields (a real paste does at once)
        assert page.input_value("#f-name") == "小美"
        assert page.input_value("#f-phone") == "13800000000"
        assert page.input_value("#f-province") == "浙江省"
        assert page.input_value("#f-city") == "杭州市"
        assert page.input_value("#f-district") == "西湖区"
        assert page.input_value("#f-address") == "测试路 1 号"

        # the back button of the phone returns to the picker
        page.go_back()
        page.wait_for_selector("#step-pick", state="visible")
        assert page.locator("#details").is_hidden()
        page.click("[data-next]")
        page.wait_for_selector("#details", state="visible")
        page.click("[data-submit]")
        page.wait_for_load_state()
        body = page.inner_text("body")
        assert "请核对一下" in body and "米白 · 均码" in body and "藏青 · L" in body
        page.click("button[value=submit]")
        page.wait_for_load_state()
        assert "已收到您的选款，谢谢老师～" in page.inner_text("body")

        # reopening the link shows the summary; editing replaces the choice
        page.goto(url)
        body = page.inner_text("body")
        assert "已收到您的选款" in body and "尾号 0000 · 浙江省杭州市" in body
        assert "小美" not in body and "测试路" not in body
        page.click(".actions a.btn")
        page.wait_for_load_state()
        assert page.locator("[data-count]").inner_text() == "2"
        page.locator("[data-card]").nth(0).locator("[data-pick]").click()
        assert page.locator("[data-count]").inner_text() == "1"
        page.click("[data-next]")
        page.wait_for_selector("#details", state="visible")
        # name and region come back; phone and street address are typed again
        assert page.input_value("#f-name") == "小美" and page.input_value("#f-district") == "西湖区"
        assert page.input_value("#f-phone") == "" and page.input_value("#f-address") == ""
        assert "手机号和详细地址请再填一次" in page.inner_text("#details")
        page.fill("#f-phone", "13800000000")
        page.fill("#f-address", "测试路 1 号")
        page.click("[data-submit]")
        page.wait_for_load_state()
        page.click("button[value=submit]")
        page.wait_for_load_state()
        body = page.inner_text("body")
        assert "测试棒球帽" in body and "测试渔夫帽" not in body

        subs = site.api("POST", "submissions/pull", {"owner": "main"}).json()["submissions"]
        assert len(subs) == 1 and subs[0]["rev"] == 2
        assert [i["sku"] for i in subs[0]["items"]] == ["T1002A-L"]

        # after the pull the page is locked
        page.goto(url)
        body = page.inner_text("body")
        assert "您的选款我们已经在安排了，如需调整请直接微信联系运营" in body
        assert page.locator(".actions a.btn").count() == 0
        assert problems == []
    finally:
        ctx.close()


def test_several_colours_at_once(browser, site):
    """Tick colours, then one 「选这顶」 for all of them; once picked a tick adds or
    removes a colour at once, a size changes all of them, the button takes all."""
    url = _link(site, max_items=3)
    ctx, page, problems = _phone(browser)
    count = lambda: page.locator("[data-count]").inner_text()  # noqa: E731
    toast = lambda: page.locator("[data-toast]").inner_text()  # noqa: E731
    try:
        page.goto(url)
        cards = page.locator("[data-card]")
        first, second, third = cards.nth(0), cards.nth(1), cards.nth(2)
        chips = first.locator("[data-colours] .chip")
        pick = first.locator("[data-pick]")
        assert [chips.nth(i).get_attribute("aria-pressed") for i in range(2)] == ["false", "false"]
        assert third.locator("[data-colours] .chip").get_attribute("aria-pressed") == "true"  # its one colour

        chips.nth(0).click()
        chips.nth(1).click()
        assert count() == "0" and pick.get_attribute("aria-pressed") == "false"  # ticked, not picked yet
        pick.click()
        assert count() == "2" and pick.inner_text() == "已选 2 顶 ✓\n（点此取消）"
        assert first.locator("[data-badge]").inner_text() == "已选 2"
        chips.nth(0).click()                                    # unticking a picked colour takes it out
        assert count() == "1" and pick.inner_text() == "已选 ✓（点此取消）"
        chips.nth(1).click()                                    # the last one: the card is not picked any more
        assert count() == "0" and pick.inner_text() == "选这顶" and "is-picked" not in first.get_attribute("class")

        # a sized style: both colours in one size, then the size changes for both
        colours = second.locator("[data-colours] .chip")
        colours.nth(0).click()
        colours.nth(1).click()
        second.locator("[data-sizes] .chip", has_text="M").click()
        second.locator("[data-pick]").click()
        assert count() == "2"
        second.locator("[data-sizes] .chip", has_text="L").click()
        assert count() == "2"

        # the cap: ticking one more while picked is refused, so is a pick that does not fit
        chips.nth(0).click()
        chips.nth(1).click()
        pick.click()
        assert "最多选 3 顶" in toast() and count() == "2" and pick.get_attribute("aria-pressed") == "false"
        third.locator("[data-pick]").click()
        assert count() == "3"
        second.locator("[data-pick]").click()                  # the button takes both of this style's hats
        assert count() == "1"

        page.click("[data-next]")
        page.wait_for_selector("#details", state="visible")
        assert page.locator("[data-picked] li").count() == 1
        page.go_back()
        page.wait_for_selector("#step-pick", state="visible")
        second.locator("[data-pick]").click()                  # ticks stay after the cancel: one tap brings them back
        assert count() == "3"
        page.click("[data-next]")
        page.wait_for_selector("#details", state="visible")
        for name, value in (("name", "小美"), ("phone", "13800000000"), ("city", "杭州市"), ("district", "西湖区"),
                            ("address", "测试路 1 号")):
            page.fill("#f-" + name, value)
        page.select_option("#f-province", "浙江省")
        page.click("[data-submit]")
        page.wait_for_load_state()
        body = page.inner_text("body")
        assert "藏青 · L" in body and "卡其 · L" in body and "酒红 · 均码" in body
        page.click("button[value=submit]")
        page.wait_for_load_state()
        subs = site.api("POST", "submissions/pull", {"owner": "main"}).json()["submissions"]
        assert sorted(i["sku"] for i in subs[0]["items"]) == ["T1002A-L", "T1002B-L", "T1003A-F"]

        # 修改 is gone once taken; a fresh link's edit view shows the same ticks again
        url2 = _link(site, ref="deal:2", max_items=3)
        page.goto(url2)
        page.locator("[data-card]").nth(1).locator("[data-colours] .chip").nth(1).click()
        page.locator("[data-card]").nth(1).locator("[data-sizes] .chip", has_text="M").click()
        page.locator("[data-card]").nth(1).locator("[data-pick]").click()
        page.click("[data-next]")
        page.wait_for_selector("#details", state="visible")
        for name, value in (("name", "小美"), ("phone", "13800000000"), ("city", "杭州市"), ("district", "西湖区"),
                            ("address", "测试路 1 号")):
            page.fill("#f-" + name, value)
        page.select_option("#f-province", "浙江省")
        page.click("[data-submit]")
        page.wait_for_load_state()
        page.click("button[value=submit]")
        page.wait_for_load_state()
        page.click(".actions a.btn")
        page.wait_for_load_state()
        card = page.locator("[data-card]").nth(1)
        assert count() == "1" and card.locator("[data-pick]").get_attribute("aria-pressed") == "true"
        assert [card.locator("[data-colours] .chip").nth(i).get_attribute("aria-pressed") for i in range(2)] == [
            "false", "true"]
        assert card.locator("[data-sizes] .chip", has_text="M").get_attribute("aria-pressed") == "true"
        assert problems == []
    finally:
        ctx.close()


def _expect_shown(page, gallery, expected):
    """The old picture is also exactly aligned before Chromium starts the scroll."""
    page.wait_for_function(
        "([g, i]) => g.clientWidth > 0 && Math.abs(g.scrollLeft - i * g.clientWidth) < 2",
        arg=[gallery.element_handle(), expected], timeout=5000)
    page.wait_for_timeout(150)  # allow the 80 ms scroll handler to update dots, then verify it stayed there
    assert gallery.evaluate("g => Math.round(g.scrollLeft / g.clientWidth)") == expected


def _swipe_left(ctx, page, gallery):
    """Send a finger drag across the actual gallery, without relying on host scroll gesture synthesis."""
    gallery.scroll_into_view_if_needed()
    box = gallery.bounding_box()
    cdp = ctx.new_cdp_session(page)
    try:
        for step in range(11):
            point = {"x": box["x"] + box["width"] * (0.88 - step * 0.076), "y": box["y"] + box["height"] / 2}
            cdp.send("Input.dispatchTouchEvent", {"type": "touchMove" if step else "touchStart", "touchPoints": [point]})
            page.evaluate("() => new Promise(resolve => requestAnimationFrame(resolve))")
        cdp.send("Input.dispatchTouchEvent", {"type": "touchEnd", "touchPoints": []})
    finally:
        cdp.detach()


def test_the_pictures_switch_by_a_tap_a_key_or_a_swipe_and_the_strip_says_which(browser, site):
    """A tap (or Enter / →) shows the next picture and wraps after the last, ← the one before; a swipe moves one and
    is never also a tap; the strip under the picture has dots, or 「3/10」 for more than 8, and is there on every card
    so the names line up."""
    from sample_site_fakes import key_of, png_bytes
    from test_sample_site import _put_image, fake_catalogue
    extra = []
    for n in range(8):
        data = png_bytes((10 + 25 * n, 200 - 20 * n, 90), 8)
        _put_image(site, key_of(data), data)
        extra.append(key_of(data))
    body = fake_catalogue(site.keys)
    body["styles"][1]["images"] = extra                    # 测试棒球帽: 2 colours + 8 = 10 pictures
    assert site.api("PUT", "catalog", body).code == 200
    url = _link(site, max_items=3)
    ctx, page, problems = _phone(browser)
    try:
        page.goto(url)
        cards = page.locator("[data-card]")
        first, second, third = cards.nth(0), cards.nth(1), cards.nth(2)
        gallery = first.locator("[data-gallery]")
        assert gallery.get_attribute("tabindex") == "0" and "点一下看下一张" in gallery.get_attribute("aria-label")
        assert third.locator("[data-gallery]").get_attribute("tabindex") is None     # one picture: nothing to switch
        dots = first.locator("[data-dots] button")
        assert dots.count() == 2 and dots.nth(0).get_attribute("aria-current") == "true"
        assert first.locator("[data-photo]").count() == 2 and first.locator("[data-photo]").first.is_hidden()  # a phone swipes

        gallery.click()                                    # a tap: the next one
        _expect_shown(page, gallery, 1)
        assert dots.nth(1).get_attribute("aria-current") == "true"
        gallery.click()                                    # after the last: the first again
        _expect_shown(page, gallery, 0)
        assert dots.nth(0).get_attribute("aria-current") == "true"
        gallery.focus()
        page.keyboard.press("Enter")
        _expect_shown(page, gallery, 1)
        page.keyboard.press("ArrowLeft")
        _expect_shown(page, gallery, 0)
        page.keyboard.press("ArrowRight")
        _expect_shown(page, gallery, 1)
        page.keyboard.press("ArrowRight")
        _expect_shown(page, gallery, 0)

        # a swipe moves one picture and is not also taken for a tap (that would move it once more)
        _swipe_left(ctx, page, gallery)
        _expect_shown(page, gallery, 1)
        assert dots.nth(1).get_attribute("aria-current") == "true"
        page.wait_for_timeout(300)
        _expect_shown(page, gallery, 1)

        # more than 8 pictures: a counter, digits only, no dots
        counter = second.locator("[data-counter]")
        assert counter.inner_text() == "1/10" and second.locator("[data-dots] button").count() == 0
        many = second.locator("[data-gallery]")
        many.click()
        _expect_shown(page, many, 1)
        assert counter.inner_text() == "2/10"
        second.locator("[data-colours] .chip").nth(1).click()        # a colour shows its own picture
        _expect_shown(page, many, 1)
        assert counter.inner_text() == "2/10"
        second.locator("[data-colours] .chip").nth(0).click()
        _expect_shown(page, many, 0)
        assert counter.inner_text() == "1/10"

        # the strip is under every picture, as tall on a card with one picture: the names line up
        gaps = []
        for card in (first, second, third):
            strip = card.locator(".strip").bounding_box()
            photo = card.locator(".ph").bounding_box()
            name = card.locator("h3").bounding_box()
            assert strip["height"] > 0 and strip["y"] >= photo["y"] + photo["height"] - 1
            gaps.append(round(name["y"] - (photo["y"] + photo["height"])))
        assert gaps[0] == gaps[1] == gaps[2], gaps
        assert problems == []
    finally:
        ctx.close()


def test_with_a_mouse_the_pictures_have_a_previous_and_a_next_button(browser, site):
    """On a computer (a mouse: nothing to swipe with) 「‹」「›」 sit on the picture's two sides: one picture back / on,
    round the ends; a click on one is not also a click on the picture; a style with one picture has none, and without
    JS there are none to see."""
    url = _link(site, max_items=3)
    ctx, page, problems = _desktop(browser)
    try:
        page.goto(url)
        cards = page.locator("[data-card]")
        first, third = cards.nth(0), cards.nth(2)
        gallery = first.locator("[data-gallery]")
        dots = first.locator("[data-dots] button")
        prev, nxt = first.locator("[data-photo=prev]"), first.locator("[data-photo=next]")
        assert prev.is_visible() and nxt.is_visible()
        assert prev.get_attribute("aria-label") == "上一张" and nxt.get_attribute("aria-label") == "下一张"
        photo, left, right = first.locator(".ph").bounding_box(), prev.bounding_box(), nxt.bounding_box()
        assert photo["x"] < left["x"] < photo["x"] + photo["width"] / 4                 # on the picture, left / right
        assert photo["x"] + photo["width"] * 3 / 4 < right["x"] < photo["x"] + photo["width"] - right["width"] + 1
        assert abs((left["y"] + left["height"] / 2) - (photo["y"] + photo["height"] / 2)) <= 2
        assert third.locator("[data-photo]").count() == 0                                # one picture: no buttons

        nxt.click()                                        # one on (were it also a click on the picture: two)
        _expect_shown(page, gallery, 1)
        assert dots.nth(1).get_attribute("aria-current") == "true"
        nxt.click()                                        # after the last: the first
        _expect_shown(page, gallery, 0)
        assert dots.nth(0).get_attribute("aria-current") == "true"
        prev.click()                                       # before the first: the last
        _expect_shown(page, gallery, 1)
        prev.click()
        _expect_shown(page, gallery, 0)
        gallery.click()                                    # the picture itself still shows the next one
        _expect_shown(page, gallery, 1)
        assert first.locator("[data-pick]").get_attribute("aria-pressed") == "false"     # nothing was picked by it
        assert page.evaluate("document.documentElement.scrollWidth <= window.innerWidth")
        assert problems == []
    finally:
        ctx.close()
    ctx, page, _problems = _desktop(browser, java_script_enabled=False)
    try:
        page.goto(url)
        assert page.locator("[data-photo]").first.is_hidden()
    finally:
        ctx.close()


def test_the_form_works_without_javascript(browser, site):
    url = _link(site, max_items=3, ask_account=True)
    ctx, page, _problems = _phone(browser, java_script_enabled=False)
    try:
        page.goto(url)
        assert page.locator(".fallback").first.is_visible()
        page.check("input[name=pick][value='T1001A-F']")
        page.check("input[name=pick][value='T1002B-M']")
        page.fill("#f-name", "小美")
        page.fill("#f-phone", "13800000000")
        page.select_option("#f-province", "上海市")
        page.fill("#f-city", "上海市")
        page.fill("#f-district", "浦东新区")
        page.fill("#f-address", "测试路 2 号")
        page.fill("#f-account", "xiaomei.test")
        page.click("[data-submit]")
        page.wait_for_load_state()
        assert "请核对一下" in page.inner_text("body")
        page.click("button[value=submit]")
        page.wait_for_load_state()
        assert "已收到您的选款，谢谢老师～" in page.inner_text("body")
        subs = site.api("POST", "submissions/pull", {"owner": "main"}).json()["submissions"]
        assert sorted(i["sku"] for i in subs[0]["items"]) == ["T1001A-F", "T1002B-M"]
        assert subs[0]["account"] == "xiaomei.test"
    finally:
        ctx.close()


def _visible(page):
    return [el.get_attribute("data-no") for el in page.locator("[data-card]").all() if el.is_visible()]


def test_a_huopan_catalogue_finds_a_style_by_its_number_or_its_name(browser, site):
    """The 货盘's numbers on the page (「货盘 02」…「上新 25」, in the 货盘's order, the 上新 ones under their own
    heading) and the box above them: a number (5, 05, 货盘5, several) shows those styles, part of a name the ones
    that have it, a number that is not there says so; clearing shows everything again. Hiding a card never touches
    what was picked on it, and Enter in the box submits nothing."""
    from sample_site_fakes import huopan_catalogue
    assert site.api("PUT", "catalog", huopan_catalogue(site.keys)).code == 200
    url = _link(site, max_items=3)
    ctx, page, problems = _phone(browser)
    try:
        page.goto(url)
        box = page.locator("[data-find]")
        assert box.is_visible() and page.locator("[data-find-clear]").is_hidden()
        assert page.locator(".hp-no").all_inner_texts() == ["货盘 02", "货盘 05", "上新 25"]
        assert page.locator(".grp").all_inner_texts() == ["货盘", "上新"]
        assert _visible(page) == ["2", "5", "25"]
        for chip in page.locator("[data-card]").nth(0).locator("[data-colours] .chip").all():
            chip.click()                                                             # (both colours, one 「选这顶」)
        page.locator("[data-card]").nth(0).locator("[data-pick]").click()
        assert page.locator("[data-count]").inner_text() == "2"
        find = page.locator("#find-q")
        for typed, shown in (("5", ["5"]), ("05", ["5"]), ("货盘5", ["5"]), ("第 25 款", ["25"]), ("２５", ["25"]),
                             ("2 25", ["2", "25"]), ("2、5", ["2", "5"]), ("贝雷", ["25"]), ("测试 帽", ["2", "5", "25"]),
                             ("上新", ["25"])):
            find.fill(typed)
            assert _visible(page) == shown, typed
        find.fill("贝雷")
        assert page.locator("[data-find-msg]").inner_text() == "找到 1 款"
        assert page.locator(".hp-grp").nth(0).is_hidden() and page.locator(".hp-grp").nth(1).is_visible()
        find.fill("7")
        assert _visible(page) == [] and page.locator("[data-find-msg]").inner_text() == "没找到 07 号，看中的话可以直接微信告诉运营"
        find.fill("5 7")
        assert _visible(page) == ["5"] and "没找到 07 号" in page.locator("[data-find-msg]").inner_text()
        find.fill("毛线")
        assert _visible(page) == [] and page.locator("[data-find-msg]").inner_text() == "没有找到「毛线」，换个序号或款名试试"
        find.fill("5")
        find.press("Enter")                                                         # (closes the keyboard, nothing more)
        assert page.url == url and page.locator("#step-pick").is_visible()
        assert page.locator("[data-count]").inner_text() == "2"                      # the hidden card keeps its picks
        page.locator("[data-find-clear]").click()
        assert find.input_value() == "" and _visible(page) == ["2", "5", "25"]
        assert page.locator("[data-find-msg]").is_hidden() and page.locator("[data-find-clear]").is_hidden()
        first = page.locator("[data-card]").nth(0)
        assert first.get_attribute("class") == "card is-picked"
        assert first.locator("[data-pick]").get_attribute("aria-pressed") == "true"
        page.click("[data-next]")
        page.wait_for_selector("#details", state="visible")
        assert page.locator("[data-picked] li").count() == 2 and box.is_hidden()      # (the details step)
        assert problems == []
    finally:
        ctx.close()
    ctx, page, _problems = _phone(browser, java_script_enabled=False)
    try:
        page.goto(url)
        assert page.locator("[data-find]").is_hidden()                               # plain scrolling, in order
        assert _visible(page) == ["2", "5", "25"]
        assert page.locator(".hp-no").all_inner_texts() == ["货盘 02", "货盘 05", "上新 25"]
    finally:
        ctx.close()


def test_general_link_in_a_phone_browser(browser, site):
    url = _link(site, kind="general", ref="group:1")
    ctx, page, problems = _phone(browser)
    try:
        page.goto(url)
        page.locator("[data-card]").nth(2).locator("[data-pick]").click()
        page.click("[data-next]")
        page.wait_for_selector("#details", state="visible")
        page.fill("#f-name", "小美")
        page.fill("#f-phone", "13800000000")
        page.select_option("#f-province", "浙江省")
        page.fill("#f-city", "杭州市")
        page.fill("#f-district", "西湖区")
        page.fill("#f-address", "测试路 3 号")
        page.fill("#f-account", "xiaomei.test")
        page.click("[data-submit]")
        page.wait_for_load_state()
        page.click("button[value=submit]")
        page.wait_for_load_state()
        own = page.url
        assert "/s/" in own and "请收藏这个页面" in page.inner_text("body")
        page.goto(url)  # the cookie offers her own page, or a fresh form for someone else
        assert page.url == url and "替另一位老师填写" in page.inner_text("body")
        page.click("text=查看刚才的提交")
        page.wait_for_load_state()
        assert page.url == own
        page.goto(url)
        page.click("text=替另一位老师填写")
        page.wait_for_load_state()
        assert page.locator("[data-card]").count() == 3 and page.url.endswith("?new=1")
        assert problems == []
    finally:
        ctx.close()


def test_multi_group_catalogue_filters_by_channel_category_and_live_search(browser, site):
    from sample_site_fakes import fake_catalogue
    body = fake_catalogue(site.keys)
    body["styles"][0].update(group="主推货盘", category="药盒帽", tags=["主推货盘"], no=5, aka=["复古羊毛小檐渔夫帽"])
    body["styles"][1].update(group="上新", category="贝雷帽", tags=["上新"])
    body["styles"][2].update(category="毛线帽", aka=["淘宝店 复古羊毛小礼帽 女", "730000000501", "64f1a2b3c4d5e6f7a8b9c0d1"])
    body["styles"][1]["name"] = "测试棒球帽 2005 复刻"
    assert site.api("PUT", "catalog", body).code == 200
    url = _link(site, max_items=3)
    ctx, page, problems = _phone(browser)

    def shown():
        return [el.get_attribute("data-style") for el in page.locator("[data-card]").all() if el.is_visible()]

    try:
        page.goto(url)
        assert page.locator("[data-filter]").is_visible() and shown() == ["T1001", "T1002", "T1003"]
        page.locator('[data-channel="new"]').click()
        assert shown() == ["T1002"]
        page.locator('[data-filter] [data-category="贝雷帽"]').click()
        assert shown() == ["T1002"]
        page.locator('[data-channel="all"]').click()
        assert shown() == ["T1002"]
        page.locator('[data-filter] [data-category=""]').click()
        assert shown() == ["T1001", "T1002", "T1003"]

        search = page.locator("#catalog-q")
        search.fill("05")
        assert shown() == ["T1001"]
        search.fill("藏青")
        assert shown() == ["T1002"]
        search.fill("不存在的词")
        assert shown() == [] and "没有找到" in page.locator("[data-filter-msg]").inner_text()
        message = page.locator("[data-filter-msg]")
        search.fill("羊毛 小礼帽")                       # her name for it in another shop: found by that title
        assert shown() == ["T1003"] and "显示 1 款" in message.inner_text()
        search.fill("复古小礼帽秋冬款")                  # no name holds all of it: the nearest ones
        assert shown() == ["T1003"] and "最接近" in message.inner_text()
        search.fill("https://item.taobao.com/item.htm?id=730000000501&spm=a1z10.1")
        assert shown() == ["T1003"] and "显示 1 款" in message.inner_text()
        search.fill(" 730000000501 ")                    # (the id alone)
        assert shown() == ["T1003"]
        search.fill("7300000005")                        # (a part of an id is no id)
        assert shown() == []
        for number in ("5", "05", "005"):                # the 货盘's number: not the 05 in an id or in 2005
            search.fill(number)
            assert shown() == ["T1001"], number
        search.fill("2005")
        assert shown() == ["T1002"]
        search.fill("7")                                 # (no card has that number: an ordinary search)
        assert shown() == []
        search.fill("这个好看 https://www.xiaohongshu.com/goods-detail/64f1a2b3c4d5e6f7a8b9c0d1?xsec=1")
        assert shown() == ["T1003"]
        search.fill("【淘宝】https://e.tb.cn/h.TestOnly 「帽子」")   # a short link names no product, nor does its title
        assert shown() == [] and "认不出" in message.inner_text()
        # what 淘宝's 复制链接 gives: a short link with no id, the title in 「…」, the app's words around them
        search.fill("【淘宝】7天无理由退货 https://e.tb.cn/h.TestOnly?tk=AbCd1234 CZ028 "
                    "「淘宝店 复古羊毛小礼帽 女」\n点击链接直接打开 或者 淘宝搜索直接打开")
        assert shown() == ["T1003"] and "显示 1 款" in message.inner_text()
        search.fill("【淘宝】https://e.tb.cn/h.TestOnly CZ0001 「复古小礼帽秋冬新款…」 点击链接直接打开")
        assert shown() == ["T1003"] and "最接近" in message.inner_text()      # (a title the shop has since changed)
        search.fill("【小红书】复古羊毛小礼帽 😆 Ab12Cd34Ef 😆 http://xhslink.com/a/TestOnly，复制本条信息，"
                    "打开【小红书】App查看精彩内容！")
        assert shown() == ["T1003"] and "显示 1 款" in message.inner_text()
        search.fill("【复古羊毛小礼帽】长按复制此条消息，打开抖音搜索，查看商品详情！ https://v.douyin.com/TestOnly/")
        assert shown() == ["T1003"] and "显示 1 款" in message.inner_text()
        search.fill("复古羊毛小礼帽女款")                # nearly a whole title: that hat, not the lookalikes too
        assert shown() == ["T1003"] and "最接近" in message.inner_text()
        search.fill("https://item.taobao.com/item.htm?id=799999999999 「复古羊毛小礼帽」")   # (an id no card has)
        assert shown() == ["T1003"]
        # a search under another channel or hat type than the hat's: the whole catalogue, and the buttons say so
        search.fill("")
        page.locator('[data-channel="main"]').click()
        page.locator('[data-filter] [data-category="药盒帽"]').click()
        assert shown() == ["T1001"]
        search.fill("羊毛 小礼帽")
        assert shown() == ["T1003"] and "已换到全部款式" in message.inner_text()
        assert page.locator('[data-channel="all"]').get_attribute("aria-pressed") == "true"
        assert page.locator('[data-channel="main"]').get_attribute("aria-pressed") == "false"
        assert page.locator('[data-filter] [data-category=""]').get_attribute("aria-pressed") == "true"
        search.fill("")
        assert shown() == ["T1001", "T1002", "T1003"]
        page.locator('[data-channel="new"]').click()
        search.fill("棒球")                               # (found where she is: stays there)
        assert shown() == ["T1002"] and "已换到" not in message.inner_text()
        assert page.locator('[data-channel="new"]').get_attribute("aria-pressed") == "true"
        search.fill("5")                                  # (the 货盘's number is another channel's)
        assert shown() == ["T1001"] and "已换到全部款式" in message.inner_text()
        search.fill("")
        search.fill("帽")                                # one character is never "near"
        assert shown() == ["T1001", "T1002", "T1003"]
        search.fill("围巾手套")
        assert shown() == [] and "没有找到" in message.inner_text()
        search.fill("")
        page.locator("[data-card]").nth(0).locator("[data-colours] .chip").nth(0).click()
        page.locator("[data-card]").nth(0).locator("[data-pick]").click()
        page.locator('[data-channel="new"]').click()
        assert shown() == ["T1002"] and page.locator("[data-count]").inner_text() == "1"
        page.locator('[data-channel="all"]').click()
        assert page.locator("[data-card]").nth(0).locator("[data-pick]").get_attribute("aria-pressed") == "true"
        assert problems == []
    finally:
        ctx.close()
    ctx, page, _problems = _phone(browser, java_script_enabled=False)
    try:
        page.goto(url)
        assert page.locator("[data-filter]").is_hidden() and shown() == ["T1001", "T1002", "T1003"]
    finally:
        ctx.close()
