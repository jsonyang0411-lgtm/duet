"""Read one catalogue snapshot per batch. No platform, worker or agent imports."""
from __future__ import annotations

import json
import os
import re
import threading
from bisect import bisect_left
from collections import OrderedDict
from pathlib import Path

MISSING = "这台电脑没有商品目录（kb/products.json）：先同步商品目录"
DEFAULT_LIMIT = 8
_LOCK = threading.Lock()
_CACHE = OrderedDict()
_FULL_PRODUCT_STYLE = re.compile(r"^[A-Z][A-Z0-9_-]*?20(\d{2})(\d{2})(\d{2})0(\d{3})((?:[A-Z]-[A-Z0-9]+)?)$")
_UID_AFTER = re.compile(r"((?:UID|uid)[\s:：=]*)([0-9A-Za-z_.-]{6,})")


def short_code(value):
    found = _FULL_PRODUCT_STYLE.fullmatch(value.upper())
    return "A7" + "".join(found.group(1, 2, 3, 4)) + found.group(5) if found else value


def product_code_aliases(value):
    upper = str(value or "").upper()
    return {upper, short_code(upper)} if upper else set()


def _stamp(path):
    stat = path.stat()
    return stat.st_mtime_ns, stat.st_size, stat.st_ino, stat.st_ctime_ns


def load_catalog(workspace):
    """A replacement, a deletion or an unreadable file never falls back to an older snapshot."""
    if not workspace:
        return None
    try:
        path = Path(os.path.realpath(os.path.expanduser(str(workspace)))) / "kb" / "products.json"
        with _LOCK:
            for _ in range(2):
                stamp = _stamp(path)
                cached = _CACHE.get(path)
                if cached and cached[0] == stamp:
                    _CACHE.move_to_end(path)
                    return cached[1]
                data = json.loads(path.read_text(encoding="utf-8"))
                if not isinstance(data, dict) or not isinstance(data.get("platforms"), dict):
                    return None
                if stamp == _stamp(path):
                    value = _Catalog(data)
                    _CACHE[path] = (stamp, value)
                    _CACHE.move_to_end(path)
                    if len(_CACHE) > 2:
                        _CACHE.popitem(last=False)
                    return value
    except (OSError, ValueError):
        pass
    return None


class _Catalog(dict):
    # Other CLI commands also read products.json. Only index it for a search.
    index = None


def _build(catalog):
    rows, codes = [], []
    for shop in ("dy", "xhs", "tb"):
        part = (catalog.get("platforms") or {}).get(shop)
        if not isinstance(part, dict):
            continue
        for item in part.get("items") or []:
            if not isinstance(item, dict):
                continue
            aliases = {str(s.get("id")): product_code_aliases(s.get("code"))
                       for s in item.get("skus") or [] if isinstance(s, dict)}
            for sku, names in aliases.items():
                codes.extend((code, len(rows), sku) for code in names)
            rows.append((shop, item, list(aliases), str(item.get("id")), str(item.get("title") or "").casefold()))
    return rows, sorted(codes)


def search_products(catalog, query, shop=""):
    """Preserve item and SKU order within each priority, including aliases and duplicate SKU ids."""
    if isinstance(catalog, _Catalog):
        with _LOCK:
            if catalog.index is None:
                catalog.index = _build(catalog)
            rows, codes = catalog.index
    else:
        rows, codes = _build(catalog)
    text = " ".join(query.split())
    words = text.casefold().split()
    exact, styles = {}, {}
    for prefix in product_code_aliases(text):
        for at in range(bisect_left(codes, (prefix,)), len(codes)):
            code, i, sku = codes[at]
            if code != prefix and (len(prefix) < 6 or not code.startswith(prefix)):
                break
            (exact if code == prefix else styles).setdefault(i, set()).add(sku)
    matches, related, titles = [], [], []
    for i, (name, item, skus, ident, title) in enumerate(rows):
        if shop and name != shop:
            continue
        if i in exact:
            matches.append((name, item, [s for s in skus if s in exact[i]], "编码"))
        elif i in styles:
            related.append((name, item, [s for s in skus if s in styles[i]], "款号"))
        elif ident == text:
            related.append((name, item, list(skus), "商品 ID"))
        elif words and words[0] in title and all(w in title for w in words[1:]):
            titles.append((name, item, [], "标题"))
    return matches + related + titles


def result(catalog, query, shop="", limit=DEFAULT_LIMIT):
    found = search_products(catalog, query, shop)
    return {"synced_at": catalog.get("synced_at"), "found": [
        {"shop": s, "item": i, "matched": m, "by": h} for s, i, m, h in found[:limit]]}


def masked(value, mask_numbers):
    """The same masks as a fresh CLI products invocation (no creator ids in scope)."""
    if isinstance(value, dict):
        return {k: masked(v, mask_numbers) for k, v in value.items()}
    if isinstance(value, list):
        return [masked(v, mask_numbers) for v in value]
    if isinstance(value, str):
        return _UID_AFTER.sub(lambda m: m[1] + "…" + m[2][-4:], mask_numbers(value))
    return value
