"""Build a private v2 generation with the installed kit Python. Only watch publishes it."""
from __future__ import annotations

import hashlib
import io
import os
import sys
import time
import urllib.request
from pathlib import Path
from urllib.parse import quote, urlsplit, urlunsplit

if __package__:
    from . import hat_refresh as store
else:
    import hat_refresh as store


class NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, *args):
        return None


def download(url):
    from PIL import Image
    u = urlsplit("https:" + url if url.startswith("//") else url)
    if u.scheme not in ("http", "https") or not (u.netloc in store.CDN or u.netloc.endswith(
            (".alicdn.com", ".ecombdimg.com", ".xhscdn.com", ".xiaohongshu.com", ".byteimg.com"))):
        raise ValueError("未知商品图域名")
    safe = urlunsplit(u._replace(scheme="https", path=quote(u.path, safe="/%!()*+,;=:@~-._"),
                                query=quote(u.query, safe="=&%/:+,;@!()*~-._")))
    req = urllib.request.Request(safe, headers={"User-Agent": "Mozilla/5.0"})
    with urllib.request.build_opener(NoRedirect).open(req, timeout=12) as response:
        data = response.read(16_000_001)
    if len(data) >= 16_000_001:
        raise ValueError("图片过大")
    with Image.open(io.BytesIO(data)) as im:
        if min(im.size) < 64 or im.width * im.height > 24000000:
            raise ValueError("图片尺寸异常")
        rgb = im.convert("RGB")
        rgb.thumbnail((448, 448))
        out = io.BytesIO()
        rgb.save(out, "JPEG", quality=88)
        return out.getvalue()


def digest(data):
    return hashlib.sha256(data).hexdigest()


def picture(root, url, old, offline, check):
    path = root / old if old else root / "images" / (hashlib.sha1(url.encode()).hexdigest()[:16] + ".jpg")
    if path.is_file() and (offline or not check):
        return path
    if offline:
        raise ValueError("离线缓存缺图")
    folder = root / store.V2 / "images"
    folder.mkdir(exist_ok=True)
    ref = folder / (digest(url.encode()) + ".json")
    if ref.exists() and time.time() - ref.stat().st_mtime < 21600:
        cached = folder / store.read(ref)
        if cached.is_file():
            return cached
    data = download(url)
    if path.is_file() and path.read_bytes() == data:
        return path
    dst = folder / (digest(data) + ".jpg")
    if not dst.exists():
        tmp = dst.with_suffix(".tmp")
        tmp.write_bytes(data)
        os.replace(tmp, dst)
    store.atomic(ref, dst.name)
    return dst


def product_rows(styles, skus):
    for style, info in styles.items():
        base = dict(style=style, name=info.get("name"))
        if info.get("pic"):
            yield dict(base, kind="main", colour=None, codes=[], url=info["pic"])
        groups = {}
        for sku in skus.get(style, []):
            if sku.get("pic"):
                key = (sku.get("colour") or "?", sku["pic"])
                groups.setdefault(key, []).append(sku["code"])
        for (colour, url), codes in groups.items():
            yield dict(base, kind="sku", colour=colour, codes=sorted(codes), url=url)


def listings(previous, shops, styles, skus):
    by_code = {k["code"]: s for s, rows in skus.items() if s in styles for k in rows}
    replace = {}
    for row in shops:
        code = row.get("itemCode")
        s = by_code.get(code)
        if not s or not row.get("image") or not row.get("productId"):
            continue
        key = row["platform"].lower(), str(row["productId"])
        replace[key] = dict(kind="shop", listing=True, style=s, styles=[s], name=styles[s]["name"],
                            title=row.get("title"), colour=None, codes=[code], platform=key[0], pid=key[1],
                            pos=1, url=row["image"])
    # The CLI returns the cover and one representative code, never treat
    # it as a colour photo or discard the rest of the shipped gallery.
    seen = set()
    for row in previous:
        if row["kind"] != "shop":
            continue
        key = row["platform"], str(row["pid"])
        if key in replace and row.get("pos") == 1:
            if row.get("url") != replace[key]["url"]:
                continue
            if replace[key]["codes"][0] in row["codes"]:
                replace.pop(key)
            else:
                continue
        seen.add((row.get("url"), tuple(row["styles"])))
        yield row
    for row in replace.values():
        key = row["url"], tuple(row["styles"])
        if key not in seen:
            seen.add(key)
            yield row


def load(folder, h):
    import numpy as np
    entries, views = (store.read(folder / name) for name in store.PARTS[:2])
    clip, colours, dino = (np.load(folder / name, mmap_mode="r", allow_pickle=False)
                           for name in ("vectors.npy", "colours.npy", "vectors-dinos.npy"))
    store.validate(entries, views, clip, colours, h)
    if (dino.shape != (len(views) // 2, 384) or not np.isfinite(dino).all()
            or clip.dtype != np.float16 or dino.dtype != np.float16 or colours.dtype != np.float32):
        raise ValueError("双模型向量不完整")
    start = 0
    blocks = {}
    for i, row in enumerate(entries):
        count = 5 if row["kind"] == "main" else 1
        end = start + count
        if views[start * 2:end * 2:2] != [[i, name + "|whole"] for name in ["r", "r0", "r1", "r2", "r3"][:count]]:
            raise ValueError("视图顺序不一致")
        blocks[row["kind"], row.get("url")] = (row, clip[start * 2:end * 2], dino[start:end], colours[i])
        start = end
    if start * 2 != len(views):
        raise ValueError("视图数量不一致")
    return entries, blocks


class Encoder:
    def __init__(self, h):
        self.h = h
        self.clip = self.dino = self.mask = None

    def encode(self, path, kind):
        import numpy as np
        from PIL import Image
        h = self.h
        if self.clip is None:
            self.clip, self.dino = h.Embedder(), h.Embedder2("dinos")
            self.text = h.text_vec(self.clip)
        with Image.open(path) as source:
            im = source.convert("RGB")
        vectors, best = [], []
        for _, box in h.regions(im, kind, whole_only=kind == "shop"):
            crops = [im.crop(w) for w in h.windows(box)]
            v = self.clip(crops).astype(np.float16).astype(np.float32)
            index = int(np.argmax(v @ self.text))
            vectors.extend([v[0], v[index]])
            best.append(crops[index])
        sig = None
        if kind == "sku":
            self.mask = self.mask or h.HatColour()
            sig = self.mask([im])[0]
        if sig is None:
            sig = np.full(h.SIG_LEN, np.nan, dtype=np.float32)
        return np.asarray(vectors, dtype=np.float16), self.dino(best).astype(np.float16), sig

    def cached(self, cache, path, kind):
        import numpy as np
        key = kind + "-" + digest(path.read_bytes())
        target = cache / (key + ".npz")
        if target.is_file():
            with np.load(target, allow_pickle=False) as z:
                return z["clip"], z["dino"], z["sig"]
        a, b, c = self.encode(path, kind)
        tmp = target.with_suffix(".tmp")
        with tmp.open("wb") as stream:
            np.savez(stream, clip=a, dino=b, sig=c)
        os.replace(tmp, target)
        return a, b, c


def build(root, dest, h, offline=False):
    import numpy as np
    plan = store.read(dest / "plan.json")
    source = store.active_v2(root)
    if source.name != plan["source"] or h.second_models() != ["dinos"]:
        raise ValueError("需要配套的双模型图库")
    previous, blocks = load(source, h)
    styles, skus = plan["styles"], plan["skus"]
    # The release groups sizes by colour, even when ERP has several URLs.
    # Preserve unchanged groups (and their multi-code review requirement).
    old_skus = store.read(source / "skus.json")
    covered = {}
    for r in previous:
        if r["kind"] == "sku":
            covered.setdefault(r["style"], set()).update(r["codes"])
    keep = {s for s in styles if old_skus.get(s) == skus.get(s)
            and {k["code"] for k in skus.get(s, []) if k.get("pic")} <= covered.get(s, set())}
    rows = [r for r in product_rows(styles, skus) if r["kind"] == "main"]
    rows += [dict(r, name=styles[r["style"]]["name"]) for r in previous if r["kind"] == "sku" and r["style"] in keep]
    rows += [r for r in product_rows(styles, skus) if r["kind"] == "sku" and r["style"] not in keep]
    rows += list(listings(previous, plan["shops"], styles, skus))
    cache = root / store.V2 / ("features-" + digest(str(plan["base"]).encode())[:12])
    cache.mkdir(exist_ok=True)
    encoder = Encoder(h)
    parts, views = [], []
    encoded = 0
    checks = set(plan.get("checks", []))
    unchecked = set()
    for i, row in enumerate(rows):
        kind, url = row["kind"], row["url"]
        block = blocks.get((kind, url))
        old = block[0].get("path") if block else None
        try:
            path = picture(root, url, old, offline, url in checks)
        except (OSError, ValueError):
            # Revalidating a stable URL is optional. A failed check may not
            # drop an old image or let this style pass automatic review.
            if not old or url not in checks or not (root / old).is_file():
                raise
            path = root / old
            unchecked.update(row.get("styles") or [row["style"]])
        row["path"] = path.relative_to(root).as_posix()
        if old and path == root / old:
            a, b, c = block[1:]
        else:
            if encoded % 10 == 0:
                store.atomic(dest / "progress", f"处理图片 {i + 1}/{len(rows)}，新增或换图 {encoded}")
            a, b, c = encoder.cached(cache, path, kind)
            encoded += 1
        for name in ["r", "r0", "r1", "r2", "r3"][:len(b)]:
            views.extend([[i, name + "|whole"], [i, name + "|hat"]])
        parts.append((a, b, c))
    stats = dict(entries=len(rows), pictured=sum(len(r["codes"]) for r in rows if r["kind"] == "sku"),
                 encoded=encoded, reused=len(rows) - encoded, unchecked=sorted(unchecked))
    actual = {code for row in rows if row["kind"] == "sku" for code in row["codes"]}
    expected = {k["code"] for s in styles for k in skus.get(s, []) if k.get("pic")}
    if not expected <= actual or len(actual) != stats["pictured"]:
        raise ValueError("分色图与商家编码覆盖不一致")
    if rows == previous and not plan["changed"]:
        store.atomic(dest / "unchanged", stats)
        return
    store.atomic(dest / "styles.json", {"pages": {"1": list(styles.values())}})
    store.atomic(dest / "skus.json", skus)
    store.atomic(dest / "entries.json", rows)
    store.atomic(dest / "views.json", views)
    for name, data in zip(("vectors", "vectors-dinos", "colours"), zip(*parts)):
        np.save(dest / (name + ".npy"), np.stack(data) if name == "colours" else np.concatenate(data))
    load(dest, h)
    store.atomic(dest / "manifest.json", dict(stats, base=plan["base"], files=store.stamp(dest, store.V2_FILES)))


if __name__ == "__main__":
    root, dest = map(Path, sys.argv[1:3])
    sys.path.insert(0, str(root))
    import hatlib
    build(root, dest, hatlib, "--offline" in sys.argv)
