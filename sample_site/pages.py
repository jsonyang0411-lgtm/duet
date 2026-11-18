"""Server-rendered HTML for the creator pages.

All creator-facing text lives in ``TEXT`` (and in ``static/site.js``'s
``MSG``); tests scan both for forbidden words. Every dynamic value goes
through ``e()``; there are no inline scripts or styles (strict CSP).

The layout says what words used to: a counter (已选 0/3) instead of a cap
line, the picked state on the card instead of captions, field names beside
the fields instead of hints. Hooks that tests, site.js and agents use:
``#pickform`` (``data-max``, ``data-start``), ``[data-card]`` (``data-style``),
``[data-colours] .chip``, ``[data-sizes]``, ``[data-pick]`` (``aria-pressed``),
``input[name=pick]``, ``#step-pick``, ``#details``, ``#bar``, ``[data-count]``,
``[data-next]``, ``[data-back]``, ``[data-picked]``, ``#paste``,
``[data-submit]``, ``#f-<field>`` in ``.field[data-field]``,
``[data-receiver]``, ``.actions``.
"""

import html

from .forms import MESSAGES, PROVINCES, receiver_line

TEXT = {
    "title": "样品选款",
    "index": "请使用运营发给您的专属链接",
    "invalid": "这个链接已经失效了，请联系运营重新获取",
    "empty_catalog": "款式正在整理中，请过一会儿再打开这个链接",
    "pick": "选这顶",
    "picked": "已选",
    "next": "下一步",
    "back": "返回",
    "paste": "粘贴整段地址",
    "f_name": "收货人",
    "f_phone": "手机号",
    "f_province": "省份",
    "f_province_ph": "请选择",
    "f_city": "城市",
    "f_district": "区/县",
    "f_address": "详细地址",
    "f_addr_full": "地址",
    "f_account": "抖音号",
    "privacy": "您的收货信息只用于这次样品的寄出。",
    "refill": "手机号和详细地址请再填一次",
    "refill_account": "手机号、详细地址和抖音号请再填一次",
    "stale": MESSAGES["pick_stale"],
    "confirm_title": "请核对一下",
    "submit": "确认提交",
    "edit": "修改",
    "receiver": "收货信息",
    "thanks": "已收到您的选款，谢谢老师～",
    "locked": "您的选款我们已经在安排了，如需调整请直接微信联系运营",
    "duplicate": "这份选款已经提交过了，如需调整请直接微信联系运营",
    "choice_title": "这台手机刚用这个链接提交过选款",
    "choice_mine": "查看刚才的提交",
    "choice_other": "替另一位老师填写",
    "busy": "操作有点频繁，请过一会儿再试",
    "too_big": "提交的内容太长了，请检查后再试",
    "bad_request": "页面出了点问题，请返回重新打开链接",
    "server_error": "页面出了点问题，请过一会儿再试，或直接微信联系运营",
    "not_found": "没有这个页面",
    "slow": "网络有点慢，这次没有提交成功，请再试一次",
    "per_client": "这台设备用这个链接提交的次数有点多了，如需继续，请直接微信联系运营",
}

DEFAULT_SIZE = (600, 600)

# The address fields in order: (name, label key, input type, maxlength, extra attributes).
FIELDS = (
    ("name", "f_name", "text", 30, ' autocomplete="name"'),
    ("phone", "f_phone", "tel", 20, ' inputmode="tel" autocomplete="tel"'),
    ("province", "f_province", None, 0, ""),
    ("city", "f_city", "text", 20, ' autocomplete="address-level2"'),
    ("district", "f_district", "text", 20, ' autocomplete="address-level3"'),
    ("address", "f_address", "text", 120, ' autocomplete="street-address"'),
    ("account", "f_account", "text", 41, ' autocapitalize="off" autocorrect="off" spellcheck="false"'),
)


def e(value):
    return html.escape("" if value is None else str(value), quote=True)


def layout(brand, body, static, page_class="", bar=""):
    return (
        '<!doctype html>\n<html lang="zh-CN" class="no-js">\n<head>\n'
        '<meta charset="utf-8">\n'
        '<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">\n'
        '<meta name="format-detection" content="telephone=no">\n'
        '<meta name="referrer" content="no-referrer">\n'
        '<meta name="robots" content="noindex, nofollow">\n'
        '<meta name="color-scheme" content="light dark">\n'
        '<title>%(brand)s · %(title)s</title>\n'
        '<link rel="stylesheet" href="%(css)s">\n'
        '<script src="%(boot)s"></script>\n'
        '</head>\n<body class="%(cls)s">\n'
        '<header>%(brand)s</header>\n'
        '<main>\n%(body)s\n</main>\n%(bar)s'
        '<script src="%(js)s" defer></script>\n'
        '</body>\n</html>\n'
    ) % {
        "brand": e(brand), "title": e(TEXT["title"]),
        "css": e(static["css"]), "boot": e(static["boot"]), "js": e(static["js"]),
        "cls": e(page_class), "body": body, "bar": bar,
    }


def message_page(brand, static, text, sub="", actions=""):
    """A sentence (broken after its commas), maybe a second one and buttons."""
    body = '<h1>%s</h1>%s%s' % (e(text).replace("，", "，<br>"),
                                ('<p class="sub">%s</p>' % e(sub)) if sub else "", actions)
    return layout(brand, body, static, "page-msg")


def page_index(brand, static):
    return message_page(brand, static, TEXT["index"])


def page_invalid(brand, static):
    return message_page(brand, static, TEXT["invalid"])


def _img(src_key, sizes, alt, cls):
    w, h = sizes.get(src_key) or DEFAULT_SIZE
    if not w or not h:
        w, h = DEFAULT_SIZE
    return '<img class="%s" src="/img/%s" width="%d" height="%d" loading="lazy" alt="%s">' % (
        cls, e(src_key), w, h, e(alt))


def _error(errors, key):
    msg = errors.get(key)
    return ('<p class="err" id="err-%s">%s</p>' % (e(key), e(msg))) if msg else ""


def _input(key, value, errors, type_="text", maxlength=60, extra=""):
    invalid = ' aria-invalid="true" aria-describedby="err-%s"' % e(key) if errors.get(key) else ""
    return '<input id="f-%s" name="%s" type="%s" value="%s" maxlength="%d"%s%s>' % (
        e(key), e(key), type_, e(value), maxlength, extra, invalid)


def _province_select(value, errors, extra=""):
    invalid = ' aria-invalid="true" aria-describedby="err-province"' if errors.get("province") else ""
    opts = ['<option value="">%s</option>' % e(TEXT["f_province_ph"])]
    for name in PROVINCES:
        sel = " selected" if name == value else ""
        opts.append('<option value="%s"%s>%s</option>' % (e(name), sel, e(name)))
    return '<select id="f-province" name="province"%s%s>%s</select>' % (extra, invalid, "".join(opts))


def _fields(typed, errors, ask_account):
    """The address rows; the first one with an error gets the focus (also without
    JS), unless the picks are wrong: that error is at the top of the page."""
    first = None if errors.get("pick") else next((f[0] for f in FIELDS if errors.get(f[0])), None)
    rows = []
    for key, label, type_, maxlength, extra in FIELDS:
        if key == "account" and not ask_account:
            continue
        extra += " autofocus" if key == first else ""
        control = (_province_select(typed.get(key, ""), errors, extra) if type_ is None
                   else _input(key, typed.get(key, ""), errors, type_, maxlength, extra))
        rows.append('<div class="%s" data-field="%s"><label for="f-%s">%s</label>%s%s</div>' % (
            "field has-err" if errors.get(key) else "field", e(key), e(key), e(TEXT[label]),
            control, _error(errors, key)))
    return '<div class="fields">%s</div>' % "".join(rows)


def _card(n, style, selected, sizes):
    """One style: its photo, name, colour and size chips and a pick toggle
    (site.js); without JS a plain checkbox per colour (and size)."""
    colours = style["colours"]
    first = next((ci for ci, colour in enumerate(colours)
                  if any(z["sku"] in selected for z in colour["sizes"])), 0)
    chips = []
    opts = []
    for ci, colour in enumerate(colours):
        w, h = sizes.get(colour["image"]) or DEFAULT_SIZE
        chips.append(
            '<button type="button" class="chip" data-ci="%d" data-img="/img/%s" data-w="%d" '
            'data-h="%d">%s</button>' % (ci, e(colour["image"]), w or 600, h or 600, e(colour["name"])))
        multi = len(colour["sizes"]) > 1
        for size in colour["sizes"]:
            opts.append(
                '<label class="opt"><input type="checkbox" name="pick" value="%s" data-ci="%d" '
                'data-size="%s"%s>%s</label>' % (
                    e(size["sku"]), ci, e(size["label"]), " checked" if size["sku"] in selected else "",
                    e(colour["name"] + ((" · " + size["label"]) if multi else ""))))
    desc = ('<p class="desc">%s</p>' % e(style["desc"])) if style.get("desc") else ""
    return (
        '<article class="card" data-card data-style="%s" data-first="%d" aria-labelledby="s%d">'
        '<div class="ph">%s</div><h2 id="s%d">%s</h2>%s'
        '<div class="js-only controls"><div class="chips" data-colours>%s</div>'
        '<div class="chips" data-sizes></div>'
        '<button type="button" class="pick" data-pick aria-pressed="false">%s</button></div>'
        '<div class="fallback">%s</div></article>'
    ) % (e(style["code"]), first, n,
         _img(colours[first]["image"], sizes, style["name"] + " " + colours[first]["name"], "ph-img"),
         n, e(style["name"]), desc, "".join(chips), e(TEXT["pick"]), "".join(opts))


def page_pick(brand, static, action, catalog, sizes, max_items, ask_account, typed=None,
              errors=None, stale=False, start="pick", refill=False):
    """The pick page (also re-rendered with errors and when editing): step 1
    the cards and the bar, step 2 (#details) the address; without JS one form."""
    typed = typed or {}
    errors = errors or {}
    styles = catalog.styles if catalog is not None else []
    if not styles:
        return message_page(brand, static, TEXT["empty_catalog"])
    selected = set(typed.get("pick") or [])
    notes = ('<p class="note">%s</p>' % e(TEXT["stale"])) if stale else ""
    if errors.get("pick"):
        notes += '<p class="err" id="err-pick">%s</p>' % e(errors["pick"])
    refill_note = ('<p class="note">%s</p>' % e(TEXT["refill_account" if ask_account else "refill"])
                   if refill else "")
    body = (
        '<form method="post" action="%s" id="pickform" accept-charset="utf-8" novalidate '
        'data-max="%d" data-start="%s"><input type="hidden" name="action" value="review">'
        '<section id="step-pick" class="step-pick"><h1 class="vh">%s</h1>%s'
        '<div class="grid">%s</div></section>'
        '<section id="details" class="step-details">'
        '<div class="js-only"><button type="button" class="back" data-back>%s</button>'
        '<ul class="items" data-picked></ul></div>'
        '<div class="js-only paste"><label for="paste">%s</label>'
        '<textarea id="paste" rows="2" maxlength="300"></textarea>'
        '<p class="note" data-paste-msg aria-live="polite"></p></div>'
        '%s%s<p class="note">%s</p>'
        '<button type="submit" class="btn" data-submit>%s</button></section></form>'
    ) % (e(action), max_items, e(start), e(TEXT["title"]), notes,
         "".join(_card(n, s, selected, sizes) for n, s in enumerate(styles, 1)),
         e(TEXT["back"]), e(TEXT["paste"]), refill_note, _fields(typed, errors, ask_account),
         e(TEXT["privacy"]), e(TEXT["next"]))
    bar = (
        '<div class="bar js-only" id="bar"><div class="bar-in">'
        '<p aria-live="polite">%s <b data-count>%d</b>/%d</p>'
        '<button type="button" class="btn" data-next>%s</button></div></div>\n'
        '<div class="toast" data-toast role="status" aria-live="polite"></div>\n'
    ) % (e(TEXT["picked"]), len(selected), max_items, e(TEXT["next"]))
    return layout(brand, body, static, "page-pick", bar)


def _items_list(items, sizes):
    rows = []
    for it in items:
        rows.append('<li>%s<div class="it"><b>%s</b><span>%s · %s</span></div></li>' % (
            _img(it["image"], sizes, it["style_name"] + " " + it["colour"], "thumb"),
            e(it["style_name"]), e(it["colour"]), e(it["size"])))
    return '<ul class="items">%s</ul>' % "".join(rows)


def _rows(pairs, attrs=""):
    """A label / value list (``attrs`` go on each value)."""
    return '<dl class="rows">%s</dl>' % "".join(
        '<div><dt>%s</dt><dd%s>%s</dd></div>' % (e(label), attrs, e(value)) for label, value in pairs)


def _city(receiver):
    # "上海市上海市…" reads oddly: show the city only when it differs.
    city = receiver.get("city", "")
    return "" if city == receiver.get("province") else city


def page_confirm(brand, static, action, items, receiver, account, typed, nonce, sizes):
    """The full receiver, right after she typed it, and the one submit."""
    hidden = ['<input type="hidden" name="nonce" value="%s">' % e(nonce)]
    for it in items:
        hidden.append('<input type="hidden" name="pick" value="%s">' % e(it["sku"]))
    for key in ("name", "phone", "province", "city", "district", "address", "account"):
        if key == "account" and account is None:
            continue
        value = account if key == "account" else receiver.get(key, typed.get(key, ""))
        hidden.append('<input type="hidden" name="%s" value="%s">' % (key, e(value)))
    addr = "".join(x for x in (receiver.get("province", ""), _city(receiver),
                               receiver.get("district", ""), receiver.get("address", "")) if x)
    pairs = [(TEXT["f_name"], receiver.get("name", "")), (TEXT["f_phone"], receiver.get("phone", "")),
             (TEXT["f_addr_full"], addr)]
    if account:
        pairs.append((TEXT["f_account"], account))
    body = (
        '<h1>%s</h1>%s%s'
        '<form method="post" action="%s" accept-charset="utf-8" class="actions" data-once>%s'
        '<button type="submit" name="action" value="submit" class="btn">%s</button>'
        '<button type="submit" name="action" value="edit" class="btn alt">%s</button></form>'
    ) % (e(TEXT["confirm_title"]), _items_list(items, sizes), _rows(pairs), e(action),
         "".join(hidden), e(TEXT["submit"]), e(TEXT["edit"]))
    return layout(brand, body, static, "page-confirm")


def page_summary(brand, static, sub, sizes, editable, edit_url):
    """Her page after submitting. The receiver is masked in every state (the
    link may be forwarded): phone tail and province/city only."""
    body = '<h1>%s</h1>%s%s%s%s' % (
        e(TEXT["thanks"]),
        "" if editable else '<p class="sub">%s</p>' % e(TEXT["locked"]),
        _items_list(sub["items"], sizes),
        _rows([(TEXT["receiver"], receiver_line(sub["receiver"]))], " data-receiver"),
        ('<div class="actions"><a class="btn alt" href="%s">%s</a></div>' % (e(edit_url), e(TEXT["edit"])))
        if editable else "")
    return layout(brand, body, static, "page-summary")


def page_duplicate(brand, static):
    """A form that was submitted already (double tap, replay): no link."""
    return message_page(brand, static, TEXT["thanks"], TEXT["duplicate"])


def page_general_choice(brand, static, own_url, fresh_url):
    """The general link opened again in a browser that submitted through it."""
    return message_page(brand, static, TEXT["choice_title"], actions=(
        '<div class="actions"><a class="btn" href="%s">%s</a><a class="btn alt" href="%s">%s</a></div>'
        % (e(own_url), e(TEXT["choice_mine"]), e(fresh_url), e(TEXT["choice_other"]))))
