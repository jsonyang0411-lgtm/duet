"""Server-rendered HTML for the creator pages.

All creator-facing text lives in ``TEXT`` (and in ``static/site.js``'s
``MSG``); tests scan both for forbidden words. Every dynamic value goes
through ``e()``; there are no inline scripts or styles (strict CSP).

Hooks that tests, site.js and agents use: ``#pickform`` (``data-max``,
``data-start``), ``[data-card]`` (``data-style``, ``data-first``),
``[data-gallery]`` (its ``img.ph-img``), ``[data-photo]``, ``[data-dots] button`` / ``[data-counter]``,
``[data-colours] .chip``, ``[data-sizes]``, ``[data-pick]`` (``aria-pressed``),
``[data-badge]``, ``input[name=pick]``, ``#step-pick``, ``#details``, ``#bar``,
``[data-count]``, ``[data-next]``, ``[data-back]``, ``[data-picked]``,
``#paste`` (``[data-paste-msg]``), ``[data-submit]``, ``#f-<field>`` in
``.field[data-field]``, ``#err-<field>``, ``[data-receiver]``, ``.actions``.
A catalogue made from the 货盘 adds (and only it: every other page is as it
was): ``[data-card]``'s ``data-no``, ``.hp-no`` (「货盘 05」), ``[data-grp]``
(a group, its ``h2.grp``), ``[data-find]`` (``#find-q``, ``[data-find-clear]``,
``[data-find-msg]``; ``static/huopan.js``, whose ``MSG`` holds its words).
"""

import html
import re

from .forms import MESSAGES, PROVINCES, UNLIMITED_ITEMS, receiver_line

PRODUCT_ID_RE = re.compile(r"^(?:\d{9,}|[0-9a-f]{24})$")     # a shop's product id among a style's other names

TEXT = {
    "subtitle": "样品选款",
    "title": "样品选款",
    "index": "请使用运营发给您的专属链接",
    "invalid": "这个链接已经失效了，请联系运营重新获取",
    "greet": "老师您好～",
    "intro": "挑选您喜欢的款式和颜色，再留下收货信息就好。",
    "fallback_hint": "勾选您想要的颜色",
    "pick_btn": "选这顶",
    "photos": "%s的图片",
    "photo_n": "第 %d 张图",
    "photo_prev": "上一张",
    "photo_next": "下一张",
    "empty_catalog": "款式正在整理中，请过一会儿再打开这个链接。",
    "bar_picked": "已选",
    "bar_unit": "顶",
    "next": "下一步",
    "back_pick": "‹ 返回改选款",
    "your_picks": "您选的款式",
    "details": "收货信息",
    "paste_label": "粘贴整段地址（可选）",
    "f_name": "收货人",
    "f_phone": "手机号",
    "f_province": "省份",
    "f_province_ph": "请选择",
    "f_city": "城市",
    "f_district": "区/县",
    "f_address": "详细地址",
    "f_address_ph": "街道、小区、楼栋、门牌号",
    "f_addr_full": "地址",
    "f_account": "抖音号",
    "f_account_xhs": "小红书号",
    "privacy": "您的收货信息只用于这次样品的寄出。",
    "to_confirm": "下一步：核对信息",
    "confirm_title": "请核对一下",
    "receiver": "收货信息",
    "submit": "确认提交",
    "edit": "返回修改",
    "thanks": "已收到您的选款，谢谢老师～",
    "edit_btn": "修改",
    "locked": "您的选款我们已经在安排了，如需调整请直接微信联系运营",
    "keep_link": "请收藏这个页面（点右上角「…」），之后可以用它查看或修改您的选择。",
    "stale": MESSAGES["pick_stale"],
    "busy": "操作有点频繁，请过一会儿再试",
    "too_big": "提交的内容太长了，请检查后再试",
    "bad_request": "页面出了点问题，请返回重新打开链接",
    "server_error": "页面出了点问题，请过一会儿再试，或直接微信联系运营",
    "not_found": "没有这个页面",
    "slow": "网络有点慢，这次没有提交成功，请再试一次",
    "receiver_short": "收货",
    "receiver_note": "这里只显示手机尾号和所在城市。",
    "refill": "为了保护您的信息，手机号和详细地址请再填一次",
    "refill_account": "为了保护您的信息，手机号、详细地址和抖音号请再填一次",
    "refill_account_xhs": "为了保护您的信息，手机号、详细地址和小红书号请再填一次",
    "filter_main": "🔥 主推货盘",
    "filter_new": "✨ 本月上新",
    "filter_all": "👒 全部款式",
    "filter_category_all": "全部",
    "filter_search": "搜货盘序号、款名、颜色，或粘贴商品链接",
    "choice_title": "这台手机刚用这个链接提交过选款",
    "choice_sub": "如果是帮另一位老师填写，请点下面第二个按钮。",
    "choice_mine": "查看刚才的提交",
    "choice_other": "替另一位老师填写",
    "duplicate_sub": "这份选款已经提交过了。如需查看或修改，请用提交后打开的页面，或直接微信联系运营。",
    "per_client": "这台设备用这个链接提交的次数有点多了，如需继续，请直接微信联系运营",
    "huopan": "货盘",
    "find_label": "找货盘上的款",
    "find_ph": "输入序号或款名，比如 5",
    "find_clear": "清空",
}

DEFAULT_SIZE = (600, 600)
FIELD_ORDER = ("name", "phone", "province", "city", "district", "address", "account")


def e(value):
    return html.escape("" if value is None else str(value), quote=True)


def layout(brand, body, static, page_class="", bar="", huopan=False, catalog=False):
    """The page around ``body``. Optional catalogue enhancements are external files only."""
    extra_css = extra_js = ""
    if huopan:
        extra_css = '<link rel="stylesheet" href="%s">\n' % e(static["huopan_css"])
        extra_js = '<script src="%s" defer></script>\n' % e(static["huopan_js"])
    if catalog:
        extra_css += '<link rel="stylesheet" href="%s">\n' % e(static["catalog_css"])
        extra_js += '<script src="%s" defer></script>\n' % e(static["catalog_js"])
    return (
        '<!doctype html>\n<html lang="zh-CN" class="no-js">\n<head>\n'
        '<meta charset="utf-8">\n'
        '<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">\n'
        '<meta name="format-detection" content="telephone=no">\n'
        '<meta name="referrer" content="no-referrer">\n'
        '<meta name="robots" content="noindex, nofollow">\n'
        '<meta name="color-scheme" content="light">\n'
        '<title>%(brand)s · %(title)s</title>\n'
        '<link rel="stylesheet" href="%(css)s">\n'
        '%(extra_css)s'
        '<script src="%(boot)s"></script>\n'
        '</head>\n<body class="%(cls)s">\n'
        '<header class="top"><div class="top-in"><span class="brand">%(brand)s</span>'
        '<span class="sub">%(subtitle)s</span></div></header>\n'
        '<main class="wrap">\n%(body)s\n</main>\n%(bar)s'
        '<script src="%(js)s" defer></script>\n'
        '%(extra_js)s'
        '</body>\n</html>\n'
    ) % {
        "brand": e(brand), "title": e(TEXT["title"]), "subtitle": e(TEXT["subtitle"]),
        "css": e(static["css"]), "boot": e(static["boot"]), "js": e(static["js"]),
        "cls": e(page_class), "body": body, "bar": bar, "extra_css": extra_css, "extra_js": extra_js,
    }


def message_page(brand, static, text, sub="", icon="i", page_class="page-msg"):
    # Break a long sentence after its comma so no single character wraps alone.
    lines = text.split("，")
    title = "".join("<span>%s</span>" % e(line + ("，" if i < len(lines) - 1 else ""))
                    for i, line in enumerate(lines))
    mark = ('<div class="tick" aria-hidden="true"></div>' if icon == "ok"
            else '<div class="msg-icon msg-icon-%s" aria-hidden="true"></div>' % e(icon))
    body = (
        '<section class="msg">%s<h1 class="msg-title">%s</h1>%s</section>'
    ) % (mark, title, ('<p class="msg-sub">%s</p>' % e(sub)) if sub else "")
    return layout(brand, body, static, page_class)


def page_index(brand, static):
    return message_page(brand, static, TEXT["index"], icon="link")


def page_invalid(brand, static):
    return message_page(brand, static, TEXT["invalid"], icon="link")


def _img(src_key, sizes, alt, cls):
    w, h = sizes.get(src_key) or DEFAULT_SIZE
    if not w or not h:
        w, h = DEFAULT_SIZE
    return '<img class="%s" src="/img/%s" width="%d" height="%d" loading="lazy" decoding="async" alt="%s">' % (
        cls, e(src_key), w, h, e(alt))


def _error(errors, key):
    msg = errors.get(key)
    return ('<p class="err" id="err-%s">%s</p>' % (e(key), e(msg))) if msg else ""


def _field(key, label, control, errors):
    cls = "field has-err" if errors.get(key) else "field"
    return '<div class="%s" data-field="%s"><label for="f-%s">%s</label>%s%s</div>' % (
        cls, e(key), e(key), e(label), control, _error(errors, key))


def _first_error(errors):
    """The field that takes the focus (also without JS): the first one with an
    error, none when the picks are wrong (that error is at the top)."""
    if errors.get("pick"):
        return None
    return next((k for k in FIELD_ORDER if errors.get(k)), None)


def _input(key, value, errors, type_="text", maxlength=60, extra=""):
    invalid = ' aria-invalid="true" aria-describedby="err-%s"' % e(key) if errors.get(key) else ""
    if key == _first_error(errors):
        extra += " autofocus"
    return '<input id="f-%s" name="%s" type="%s" value="%s" maxlength="%d"%s%s>' % (
        e(key), e(key), type_, e(value), maxlength, extra, invalid)


def _province_select(value, errors):
    invalid = ' aria-invalid="true" aria-describedby="err-province"' if errors.get("province") else ""
    if _first_error(errors) == "province":
        invalid += " autofocus"
    opts = ['<option value="">%s</option>' % e(TEXT["f_province_ph"])]
    for name in PROVINCES:
        sel = " selected" if name == value else ""
        opts.append('<option value="%s"%s>%s</option>' % (e(name), sel, e(name)))
    return '<select id="f-province" name="province"%s>%s</select>' % (invalid, "".join(opts))


DOTS_MAX = 8      # more pictures than this: a counter (「3/10」) under the picture instead of dots


def _gallery(style, sizes):
    """``(gallery, strip)``: the style's pictures, whole, one after another (each
    colour's, then its extra ones, ``images``), swiped without JS (CSS scroll
    snapping); with site.js a tap / Enter shows the next one, and so do the dots
    and the colour chips; a style with several pictures also gets 「‹」「›」 on
    the picture's two sides (``[data-photo]``; shown where there is a mouse, a
    phone swipes). ``strip``: the thin line under the picture with the dots (or
    the counter), there for every card so the names line up."""
    slides = []
    for colour in style["colours"]:
        if colour["image"] not in [k for k, _alt in slides]:
            slides.append((colour["image"], style["name"] + " " + colour["name"]))
    for key in style.get("images") or []:
        if key not in [k for k, _alt in slides]:
            slides.append((key, style["name"]))
    many = len(slides) > 1
    if len(slides) > DOTS_MAX:
        inside = '<span class="counter" data-counter>1/%d</span>' % len(slides)
    else:
        inside = "".join('<button type="button" aria-label="%s"></button>' % e(TEXT["photo_n"] % (i + 1))
                         for i in range(len(slides))) if many else ""
    gallery = '<div class="gal" data-gallery role="group"%s aria-label="%s">%s</div>' % (
        ' tabindex="0"' if many else "", e(TEXT["photos"] % style["name"]),
        "".join(_img(k, sizes, alt, "ph-img") for k, alt in slides))
    if many:
        gallery += "".join('<button type="button" class="nav nav-%s" data-photo="%s" aria-label="%s"></button>' % (
            way, way, e(TEXT["photo_" + way])) for way in ("prev", "next"))
    return gallery, '<div class="strip" data-dots>%s</div>' % ('<div class="js-only">%s</div>' % inside if many else "")


def huopan_label(style):
    """「货盘 05」 / 「上新 25」: a style's number as the 货盘 picture shows it ("" without one)."""
    if style.get("no") is None:
        return ""
    return "%s %02d" % (style.get("group") or TEXT["huopan"], style["no"])


def _find_box():
    """The search / jump box of a catalogue made from the 货盘 (``hidden`` till huopan.js
    shows it: without JS the page is the plain list, in the 货盘's order)."""
    return (
        '<div class="find" data-find hidden><label for="find-q">%s</label>'
        '<div class="find-row"><input id="find-q" type="search" maxlength="30" autocomplete="off" '
        'enterkeyhint="search" placeholder="%s">'
        '<button type="button" class="find-x" data-find-clear aria-label="%s" hidden></button></div>'
        '<p class="find-msg" data-find-msg aria-live="polite"></p></div>'
    ) % (e(TEXT["find_label"]), e(TEXT["find_ph"]), e(TEXT["find_clear"]))


def _filter_box(styles):
    """Channel / category chips and live search for a multi-group catalogue."""
    # the hat types with the most styles first (其他 last): they are one row that scrolls sideways
    counts = {}
    for s in styles:
        counts[s.get("category") or "其他"] = counts.get(s.get("category") or "其他", 0) + 1
    categories = sorted(counts, key=lambda c: (c == "其他", -counts[c]))
    buttons = "".join('<button type="button" data-channel="%s" aria-pressed="false">%s</button>' % (
        key, e(TEXT["filter_" + key])) for key in ("main", "new", "all"))
    chips = ['<button type="button" data-category="" aria-pressed="true">%s</button>' % e(TEXT["filter_category_all"])]
    chips += ['<button type="button" data-category="%s" aria-pressed="false">%s</button>' % (e(c), e(c))
              for c in categories]
    return ('<div class="cat-filter" data-filter hidden><label class="cat-search">'
            '<input id="catalog-q" type="search" maxlength="400" autocomplete="off" enterkeyhint="search" '
            'placeholder="%s"></label><div class="cat-tabs">%s</div>'
            '<div class="cat-chips">%s</div><p data-filter-msg aria-live="polite"></p></div>') % (
        e(TEXT["filter_search"]), buttons, "".join(chips))


def _cards(styles, selected, sizes):
    """The cards; a catalogue whose styles have groups (the 货盘's and the 上新 ones) shows
    each group under its own heading, in the catalogue's order."""
    cards = [_card(n, s, selected, sizes) for n, s in enumerate(styles, 1)]
    if not any(s.get("group") for s in styles):
        return '<div class="cards">%s</div>' % "".join(cards)
    runs = []
    for style, card in zip(styles, cards):
        name = style.get("group") or TEXT["huopan"]
        if not runs or runs[-1][0] != name:
            runs.append((name, []))
        runs[-1][1].append(card)
    return "".join('<div class="hp-grp" data-grp><h2 class="grp">%s</h2><div class="cards">%s</div></div>' % (
        e(name), "".join(group)) for name, group in runs)


def _card(n, style, selected, sizes):
    colours = style["colours"]
    first = 0
    for ci, colour in enumerate(colours):
        if any(z["sku"] in selected for z in colour["sizes"]):
            first = ci
            break
    chips = []
    opts = []
    for ci, colour in enumerate(colours):
        w, h = sizes.get(colour["image"]) or DEFAULT_SIZE
        chips.append(
            '<button type="button" class="chip" data-ci="%d" data-img="/img/%s" data-w="%d" '
            'data-h="%d">%s</button>' % (ci, e(colour["image"]), w or 600, h or 600, e(colour["name"])))
        multi = len(colour["sizes"]) > 1
        for size in colour["sizes"]:
            label = colour["name"] + ((" · " + size["label"]) if multi else "")
            checked = " checked" if size["sku"] in selected else ""
            opts.append(
                '<label class="opt"><input type="checkbox" name="pick" value="%s" data-ci="%d" '
                'data-size="%s"%s><span>%s</span></label>' % (
                    e(size["sku"]), ci, e(size["label"]), checked, e(label)))
    desc = ('<p class="ds">%s</p>' % e(style["desc"])) if style.get("desc") else ""
    gallery, strip = _gallery(style, sizes)
    label = huopan_label(style)
    number = (' data-no="%d"' % style["no"]) if label else ""
    label = ('<p class="hp-no">%s</p>' % e(label)) if label else ""
    category = style.get("category") or ""
    group = style.get("group") or ""
    tags = list(style.get("tags") or [])
    channels = []
    if group in ("", "货盘", "主推货盘") or "主推货盘" in tags:
        channels.append("main")
    if group == "上新" or "上新" in tags:
        channels.append("new")
    # A style's other names: its titles in our other shops are searched like its own; its product ids there are only
    # matched by a pasted link or a whole id (``data-ids``), so that 05 stays the 货盘's number 05.
    aka = list(style.get("aka") or [])
    ids = [a for a in aka if PRODUCT_ID_RE.match(a)]
    search = " ".join([("%02d" % style["no"] if style.get("no") is not None else ""),
                       style["name"], style.get("desc", ""), category, group,
                       " ".join(tags)] + [c["name"] for c in colours] + [a for a in aka if a not in ids])
    enhanced = ""
    if category or group or tags:
        enhanced = ' data-category="%s" data-channels="%s" data-search="%s"%s' % (
            e(category or "其他"), e(" ".join(channels)), e(search),
            (' data-ids="%s"' % e(" ".join(ids))) if ids else "")
    return (
        '<article class="card" data-card data-style="%s"%s%s data-first="%d" aria-labelledby="s%d">'
        '<div class="ph">%s<span class="badge" data-badge></span></div>'
        '<div class="cb">%s%s<h3 class="nm" id="s%d">%s</h3>%s'
        '<div class="js-only"><div class="chips" data-colours>%s</div>'
        '<div class="chips sizes" data-sizes></div>'
        '<button type="button" class="pick" data-pick aria-pressed="false">%s</button></div>'
        '<div class="fallback"><p class="fb-hint">%s</p>%s</div>'
        '</div></article>'
    ) % (e(style["code"]), number, enhanced, first, n, gallery, strip, label, n, e(style["name"]), desc, "".join(chips),
         e(TEXT["pick_btn"]),
         e(TEXT["fallback_hint"]), "".join(opts))


def page_pick(brand, static, action, catalog, sizes, max_items, ask_account, typed=None,
              errors=None, stale=False, start="pick", refill=False, platform="dy"):
    """The pick page (also re-rendered with errors and when editing)."""
    typed = typed or {}
    errors = errors or {}
    selected = set(typed.get("pick") or [])
    styles = catalog.styles if catalog is not None else []
    if not styles:
        return message_page(brand, static, TEXT["empty_catalog"])
    numbered = any(s.get("no") is not None for s in styles)
    multi = (len({s.get("group", "") for s in styles}) > 1 or any(s.get("category") or s.get("tags") for s in styles))
    parts = []
    parts.append('<section class="intro"><h1 class="greet">%s</h1><p>%s</p>%s%s</section>' % (
        e(TEXT["greet"]), e(TEXT["intro"]),
        # (a catalogue with hat types has the filter's own search, which finds the 货盘's numbers too: one box, not two)
        _find_box() if numbered and not (multi and any(s.get("category") for s in styles)) else "",
        _filter_box(styles) if multi else ""))
    if stale:
        parts.append('<p class="notice">%s</p>' % e(TEXT["stale"]))
    form = []
    form.append('<form method="post" action="%s" id="pickform" accept-charset="utf-8" '
                'novalidate data-max="%d" data-start="%s">' % (e(action), max_items, e(start)))
    form.append('<input type="hidden" name="action" value="review">')
    form.append('<section class="step step-pick" id="step-pick">')
    if errors.get("pick"):
        form.append('<p class="err err-pick" id="err-pick">%s</p>' % e(errors["pick"]))
    form.append(_cards(styles, selected, sizes))
    form.append('</section>')

    form.append('<section class="step step-details" id="details">')
    form.append('<div class="js-only"><button type="button" class="linkbtn" data-back>%s</button>'
                '<div class="panel picked-panel"><h2>%s</h2><ul class="items" data-picked></ul></div>'
                '</div>' % (e(TEXT["back_pick"]), e(TEXT["your_picks"])))
    form.append('<div class="panel"><h2>%s</h2>' % e(TEXT["details"]))
    form.append(
        '<div class="js-only paste"><label for="paste">%s</label>'
        '<textarea id="paste" rows="3" maxlength="300"></textarea>'
        '<p class="hint" data-paste-msg aria-live="polite"></p></div>' % e(TEXT["paste_label"]))
    if refill:
        account_key = "refill_account_xhs" if platform == "xhs" else "refill_account"
        form.append('<p class="notice notice-refill">%s</p>' % e(
            TEXT[account_key] if ask_account else TEXT["refill"]))
    form.append(_field("name", TEXT["f_name"],
                       _input("name", typed.get("name", ""), errors, maxlength=30,
                              extra=' autocomplete="name"'), errors))
    form.append(_field("phone", TEXT["f_phone"],
                       _input("phone", typed.get("phone", ""), errors, type_="tel", maxlength=20,
                              extra=' inputmode="tel" autocomplete="tel"'), errors))
    form.append(_field("province", TEXT["f_province"],
                       _province_select(typed.get("province", ""), errors), errors))
    form.append('<div class="row2">')
    form.append(_field("city", TEXT["f_city"],
                       _input("city", typed.get("city", ""), errors, maxlength=20), errors))
    form.append(_field("district", TEXT["f_district"],
                       _input("district", typed.get("district", ""), errors, maxlength=20), errors))
    form.append('</div>')
    form.append(_field("address", TEXT["f_address"],
                       _input("address", typed.get("address", ""), errors, maxlength=120,
                              extra=' placeholder="%s"' % e(TEXT["f_address_ph"])), errors))
    if ask_account:
        form.append(_field("account", TEXT["f_account_xhs" if platform == "xhs" else "f_account"],
                           _input("account", typed.get("account", ""), errors, maxlength=41,
                                  extra=' autocapitalize="off" autocorrect="off" spellcheck="false"'),
                           errors))
    form.append('<p class="privacy">%s</p>' % e(TEXT["privacy"]))
    form.append('<button type="submit" class="btn btn-primary btn-block" data-submit>%s</button>'
                % e(TEXT["to_confirm"]))
    form.append('</div></section></form>')
    parts.append("".join(form))
    quota = "" if max_items >= UNLIMITED_ITEMS else " / %d" % max_items   # (the A tier's 不限 shows no upper number)
    bar = (
        '<div class="bar js-only" id="bar"><div class="bar-in">'
        '<span class="bar-count">%s <b data-count>%d</b>%s %s</span>'
        '<button type="button" class="btn btn-primary" data-next>%s</button></div></div>\n'
        '<div class="toast" data-toast role="status" aria-live="polite"></div>\n'
    ) % (e(TEXT["bar_picked"]), len(selected), quota, e(TEXT["bar_unit"]), e(TEXT["next"]))
    return layout(brand, "\n".join(parts), static, "page-pick", bar, huopan=numbered, catalog=multi)


def _items_list(items, sizes):
    rows = []
    for it in items:
        rows.append(
            '<li>%s<div class="it"><b>%s</b><span>%s · %s</span></div></li>' % (
                _img(it["image"], sizes, it["style_name"] + " " + it["colour"], "thumb"), e(it["style_name"]),
                e(it["colour"]), e(it["size"])))
    return '<ul class="items">%s</ul>' % "".join(rows)


def _receiver_list(receiver, account, platform="dy"):
    """The full receiver (the confirm page, right after she typed it)."""
    phone = receiver.get("phone", "")
    addr = "".join(x for x in (receiver.get("province", ""), _city(receiver),
                               receiver.get("district", ""), receiver.get("address", "")) if x)
    rows = [
        (TEXT["f_name"], receiver.get("name", "")),
        (TEXT["f_phone"], phone),
        (TEXT["f_addr_full"], addr),
    ]
    if account:
        rows.append((TEXT["f_account_xhs" if platform == "xhs" else "f_account"], account))
    return '<dl class="kv">%s</dl>' % "".join(
        '<div><dt>%s</dt><dd>%s</dd></div>' % (e(k), e(v)) for k, v in rows)


def _city(receiver):
    # "上海市上海市…" reads oddly: show the city only when it differs.
    city = receiver.get("city", "")
    return "" if city == receiver.get("province") else city


def page_confirm(brand, static, action, items, receiver, account, typed, nonce, sizes, platform="dy"):
    hidden = ['<input type="hidden" name="nonce" value="%s">' % e(nonce)]
    for it in items:
        hidden.append('<input type="hidden" name="pick" value="%s">' % e(it["sku"]))
    for key in ("name", "phone", "province", "city", "district", "address", "account"):
        if key == "account" and account is None:
            continue
        value = account if key == "account" else receiver.get(key, typed.get(key, ""))
        hidden.append('<input type="hidden" name="%s" value="%s">' % (key, e(value)))
    body = (
        '<section class="intro intro-tight"><h1 class="greet">%s</h1></section>'
        '<div class="panel"><h2>%s</h2>%s</div>'
        '<div class="panel"><h2>%s</h2>%s</div>'
        '<form method="post" action="%s" accept-charset="utf-8" class="actions" data-once>%s'
        '<button type="submit" name="action" value="submit" class="btn btn-primary btn-block">%s</button>'
        '<button type="submit" name="action" value="edit" class="btn btn-secondary btn-block">%s</button>'
        '</form>'
    ) % (e(TEXT["confirm_title"]), e(TEXT["your_picks"]),
         _items_list(items, sizes), e(TEXT["receiver"]),
         _receiver_list(receiver, account, platform), e(action),
         "".join(hidden), e(TEXT["submit"]), e(TEXT["edit"]))
    return layout(brand, body, static, "page-confirm")


def page_summary(brand, static, sub, sizes, editable, edit_url, keep_link):
    """Her page after submitting. The receiver is masked in every state (the
    link may be forwarded): phone tail and province/city only."""
    receiver = sub["receiver"]
    parts = ['<section class="done"><div class="tick" aria-hidden="true"></div>'
             '<h1 class="done-title">%s</h1></section>' % e(TEXT["thanks"])]
    if not editable:
        parts.append('<p class="notice notice-lock">%s</p>' % e(TEXT["locked"]))
    if keep_link and editable:
        parts.append('<p class="notice">%s</p>' % e(TEXT["keep_link"]))
    parts.append('<div class="panel"><h2>%s</h2>%s</div>' % (
        e(TEXT["your_picks"]), _items_list(sub["items"], sizes)))
    parts.append(
        '<div class="panel"><h2>%s</h2><dl class="kv"><div><dt>%s</dt><dd data-receiver>%s</dd></div></dl>'
        '<p class="hint">%s</p></div>' % (
            e(TEXT["receiver"]), e(TEXT["receiver_short"]), e(receiver_line(receiver)),
            e(TEXT["receiver_note"])))
    if editable:
        parts.append('<div class="actions"><a class="btn btn-secondary btn-block" href="%s">%s</a></div>'
                     % (e(edit_url), e(TEXT["edit_btn"])))
    return layout(brand, "".join(parts), static, "page-summary")


def page_duplicate(brand, static):
    """A form that was submitted already (double tap, replay): no link."""
    return message_page(brand, static, TEXT["thanks"], TEXT["duplicate_sub"], icon="ok")


def page_general_choice(brand, static, own_url, fresh_url):
    """The general link opened again in a browser that submitted through it."""
    body = (
        '<section class="msg msg-choice"><div class="msg-icon msg-icon-link" aria-hidden="true"></div>'
        '<h1 class="msg-title">%s</h1><p class="msg-sub">%s</p></section>'
        '<div class="actions">'
        '<a class="btn btn-primary btn-block" href="%s">%s</a>'
        '<a class="btn btn-secondary btn-block" href="%s">%s</a></div>'
    ) % (e(TEXT["choice_title"]), e(TEXT["choice_sub"]), e(own_url), e(TEXT["choice_mine"]),
         e(fresh_url), e(TEXT["choice_other"]))
    return layout(brand, body, static, "page-msg")
