"""Read-only evidence for a whole sample parcel. No platform executor or catalog writes."""
from __future__ import annotations

import re
import unicodedata


class Unclear(ValueError):
    pass


def _text(value):
    return " ".join(str(value).split()) if type(value) in (str, int) else ""


def _list(data, key):
    values = data.get(key)
    if (not isinstance(values, list) or any(not isinstance(r, dict) for r in values)
            or data.get("error") or data.get("partial") or data.get("truncated")
            or data.get("complete") is False or data.get("hasNext")):
        raise Unclear("商品查询返回不完整，请核实权限和商品明细")
    return values


def disabled(row):
    return (row.get("enabled") in (False, "0", "false") or row.get("status") in ("DISABLED", "OFF_SALE")
            or row.get("stopSale") or row.get("stopSupply") or row.get("on_sale") is False)


def _enabled(row, code):
    if disabled(row):
        raise Unclear(f"{code} 已停用、停卖或停补，请店主核实，保留整单")


# Compare the whole specification except for one explicit dispatch period.
# Keep colour, size and other qualifiers. Equivalent durations are duplicates.
_DISPATCH = re.compile(
    r"(?:(?:现货|预售|发货(?:时间|时效)?\s*:?)\s*)?(?<![\d.])([1-9]\d?)\s*(小时|天|h)\s*"
    r"(?:内?发货|(?=[)】\]/,;|]|$))", re.I)


def delivery_variants(places):
    """One XHS product, distinct SKU IDs and periods, otherwise identical variants."""
    item_ids, sku_ids, specs, hours = set(), set(), set(), set()
    labelled = False
    standalone = True
    for item, sku in places:
        item_ids.add(_text(item.get("id")))
        sku_ids.add(_text(sku.get("id")))
        name = unicodedata.normalize("NFKC", _text(sku.get("name")))
        matches = list(_DISPATCH.finditer(name))
        if len(matches) != 1:
            return False
        m = matches[0]
        # Accept a shorthand alongside a labelled tier, or as its own SKU option.
        # A duration embedded in a different attribute (e.g. 保质期48小时) is insufficient.
        labelled |= bool(re.search("发货|预售|现货", m[0]))
        prefix = name[:m.start()].rstrip()
        standalone &= not prefix or prefix[-1] in "(【[/,;|"
        hours.add(int(m[1]) * (24 if m[2] == "天" else 1))
        rest = (name[:m.start()] + name[m.end():]).strip()
        if re.search("发货|预售|现货", rest):
            return False
        specs.add((rest, _text(sku.get("colour")), _text(sku.get("size"))))
    return ((labelled or standalone) and len(item_ids) == len(specs) == 1 and "" not in item_ids and "" not in sku_ids
            and len(sku_ids) == len(hours) == len(places) > 1)


def _number(value):
    if type(value) is int or (isinstance(value, str) and re.fullmatch(r"-?\d{1,12}", value)):
        return int(value)
    if type(value) is float and value.is_integer():
        return int(value)
    return None


def warehouse(read, rows):
    """Only an exact, complete sku-styles partition may trigger another source."""
    codes = [r["code"] for r in rows]
    stock = {c: {"virtual": None, "available": None, "missing": True, "why": "仓库查无编码"} for c in codes}
    styles = {}
    for start in range(0, len(codes), 25):  # sku-styles CLI protocol limit
        batch = codes[start:start+25]
        data = read("sku-styles", ["--codes=" + ",".join(batch)])
        found = _list(data, "rows")
        missing = data.get("missing")
        if (not isinstance(missing, list) or not all(isinstance(c, str) for c in missing)
                or sorted(missing + [_text(r.get("itemCode")) for r in found]) != sorted(batch)):
            raise Unclear("仓库编码结果不完整或重复，不能确认缺码")
        for r in found:
            code, style = _text(r["itemCode"]), _text(r.get("styleCode"))
            _enabled(r, code)
            if r.get("enabled") is not True or not style:
                raise Unclear(f"{code} 缺启用信息或款号，不能自动换货源")
            stock[code]["missing"] = False
            styles.setdefault(style, []).append(code)
    for style, wanted in styles.items():
        try:
            data = read("goods-detail", ["--style-code=" + style])
        except ReadFailure as exc:
            for c in wanted:
                stock[c]["why"] = str(exc)
            continue
        if data.get("styleCode") != style:
            raise Unclear(f"{style} 仓库款号不符，不能换货源")
        skus = _list(data, "skus")
        for c in wanted:
            hits = [k for k in skus if k.get("itemCode") == c]
            if len(hits) > 1:
                raise Unclear(f"{c} 仓库有多个相同编码，请核对")
            if not hits or data.get("found") is False:
                stock[c]["why"] = "仓库明细未找到对应 SKU"
                continue
            k = hits[0]
            _enabled(k, c)
            stock[c] = dict(virtual=_number(k.get("virtualQty")), available=_number(k.get("availableStock")),
                            colour=_text(k.get("colour")), size=_text(k.get("spec")), style=style,
                            why="缺 virtualQty")
    return stock


class ReadFailure(Exception):
    """A failed lookup is unknown, never positive evidence of a missing product."""


def _key(r):
    return (_text(r.get("platform")).lower(), _text(r.get("shopId")), _text(r.get("productId")))


def select_shop(read, rows, shops, link_product, stock):
    """Search each code, then verify all SKUs of each product, including non-representative colours."""
    products = {}
    for row in rows:
        code = row["code"]
        ref = row.get("reference") or {}
        if ref.get("link"):
            source, item = link_product(ref["link"])
            shop = str(shops.get(source) or "")
            if (not item or not shop or ref.get("shop_id", shop) != shop or ref.get("item_id", item) != item):
                raise Unclear(f"{code} 原链接、商品 ID 或店铺配置未核对上")
            # This SKU may not be the representative code in the store's search index.
            products.setdefault((source, shop, item), {})
            continue
        if ref.get("shop_id") and ref.get("item_id"):
            sources = [s for s in ("tb", "dy", "xhs") if str(shops.get(s) or "") == ref["shop_id"]]
            if len(sources) != 1:
                raise Unclear(f"{code} 原店铺未配置或来源不唯一")
            products.setdefault((sources[0], ref["shop_id"], ref["item_id"]), {})
            continue
        result = read("shop-goods", ["--platform=ALL", "--item-code=" + code])
        candidates = _list(result, "rows")
        if len(candidates) >= 20:  # CLI searches one page of 20
            raise Unclear(f"{code} 候选达到搜索上限，请店主指定来源")
        for product in candidates:
            _enabled(product, code)
            source, shop, item = key = _key(product)
            if product.get("itemCode") != code or not all(key) or not _text(product.get("title")):
                raise Unclear(f"{code} 候选的店铺、商品或编码不完整")
            if source not in ("tb", "dy", "xhs") or str(shops.get(source) or "") != shop:
                continue
            if product.get("link") and link_product(product["link"]) != (source, item):
                raise Unclear(f"{code} 店铺商品链接与商品 ID 不符")
            products[key] = product
    choices = {r["code"]: [] for r in rows}
    for key, product in products.items():
        source, shop, item = key
        data = read("shop-goods", ["--platform=" + source.upper(), "--shop=" + shop, "--product=" + item])
        if _key(data) != key:
            raise Unclear(f"商品 {item} 的来源店或 ID 不一致")
        _enabled(data, item)
        skus = _list(data, "skus")
        if data.get("link") and link_product(data["link"]) != (source, item):
            raise Unclear(f"商品 {item} 的店铺链接不符")
        for row in rows:
            c = row["code"]
            ref = row.get("reference") or {}
            if ref.get("link") and link_product(ref["link"]) != (source, item):
                continue
            if ref.get("item_id", item) != item or ref.get("shop_id", shop) != shop:
                continue
            for sku in skus:
                if sku.get("itemCode") != c:
                    continue
                _enabled(sku, c)
                sid, props = _text(sku.get("shopSkuId")), _text(sku.get("properties"))
                if not sid or not props or not _text(sku.get("pic")):
                    raise Unclear(f"{c} 商品 {item} 缺少 SKU ID、款色尺码或单品图")
                if ref.get("sku_id", sid) != sid:
                    continue
                if any(ref.get(k) and ref[k] != _text(sku.get(field))
                       for k, field in (("properties", "properties"), ("pic", "pic"))):
                    raise Unclear(f"{c} 店铺规格或单品图与原选择不符")
                for attr in ("colour", "size"):
                    if stock[c].get(attr) and stock[c][attr] not in props:
                        raise Unclear(f"{c} 仓库款色尺码与店铺 {props} 不符")
                title = _text(product.get("title") or data.get("title") or sku.get("name"))
                if not title:
                    raise Unclear(f"{c} 商品 {item} 缺核对标题")
                choices[c].append((source, dict(code=c, item_id=item, sku_id=sid, title=title,
                                               qty=row["qty"], photo=row["photo"]), props, _text(sku.get("pic"))))
    errors = []
    for code, matches in choices.items():
        if len(matches) == 1:
            continue
        ids = "、".join(f"{s}/{r['item_id']}/{r['sku_id']} {props}" for s, r, props, _ in matches[:5])
        errors.append(f"{code} 有 {len(matches)} 个候选" + (f"（{ids}）" if ids else ""))
    if errors:
        raise Unclear("；".join(errors) + "，请核对原链接、来源店配置与 SKU，不拆单")
    selected = [v[0] for v in choices.values()]
    if len({v[0] for v in selected}) != 1:
        raise Unclear("无法由同一来源店配齐：" + "、".join(v[1]["code"] + " " + v[0] for v in selected))
    return selected


def check_shop_preview(data, action, rows, shops):
    """A title or PREVIEW verdict alone does not verify a live SKU selection."""
    try:
        source = action["shop"]
        expected = sorted((r["item_id"], r["sku_id"], r["code"], r["qty"]) for r in rows)
        got = []
        requested = {r["code"]: r for r in rows}
        for g in data["goods"]:
            if _key(g)[:2] != (source, str(shops[source])) or not g["skus"]:
                return False
            for sku in g["skus"]:
                if type(sku["qty"]) is not int:
                    return False
                r = requested[sku["itemCode"]]
                ref = r.get("reference") or {}
                if any(ref.get(k) and ref[k] != _text(sku.get(k)) for k in ("properties", "pic")):
                    return False
                if r.get("recovered") and (r["sku_name"] != _text(sku.get("properties"))
                                            or r["shop_pic"] != _text(sku.get("pic"))):
                    return False
                got.append((_key(g)[2], _text(sku["shopSkuId"]), sku["itemCode"], sku["qty"]))
        creator = data["daren"]
        account = creator.get("platformNo") if action.get("creator_account") else (
            creator.get("platformUid") or creator.get("referrerId"))
        return (sorted(got) == expected and data.get("totalCount", sum(r["qty"] for r in rows)) == sum(r["qty"] for r in rows)
                and creator["platform"] == action["creator_platform"].upper()
                and _text(account).casefold() == (action.get("creator_account") or action["creator_uid"]).casefold()
                and data["logistics"]["code"] == action["logistics"]
                and (not action.get("cost_shop") or _text(data["costShop"]["shopId"]) == str(shops[action["cost_shop"]])))
    except (AttributeError, KeyError, TypeError):
        return False


def grade(row):
    v = row["virtual"]
    return "unknown" if v is None else "positive" if v > 0 else "zero" if v == 0 else "negative"


def facts(rows, stock, data):
    def shown(n):
        return "未知" if n is None else str(n)

    platform = {k.get("itemCode"): k for g in data.get("goods") or [] if isinstance(g, dict)
                for k in g.get("skus") or [] if isinstance(k, dict) and isinstance(k.get("itemCode"), str)}
    for row in rows:
        code = row["code"]
        s, k = stock[code], platform.get(code, {})
        attrs = " ".join(filter(None, (s.get("colour"), s.get("size")))) or _text(k.get("properties")) or row["sku_name"]
        label = f"{code} {attrs or '款色尺码待核实'} × {row['qty']}"
        value = (f"{label}，虚拟库存 {shown(s['virtual'])}，可用库存 {shown(s['available'])}，"
                 f"店铺库存 {shown(_number(k.get('platformStock')))}")
        if grade(s) == "positive":
            value += "，可走寄样审批，不承诺现货或发货日"
        elif grade(s) == "unknown":
            value += f"（库存风险：{s['why']}，待店主核实）"
        else:
            value += "（库存风险：待老板确认）"
        yield {"label": "逐色库存", "value": value}
        if grade(s) in ("zero", "negative"):
            yield {"label": "询问草稿（未发送）", "value": f"老板，{label} 虚拟库存为 {s['virtual']}，还卖吗？能补货吗？需要调整聚水潭库存吗？"}
