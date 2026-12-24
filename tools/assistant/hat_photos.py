"""Local product-photo lookup. Run inside the hat kit's Python only.

Compare the whole layout, not just the hat silhouette. White padding makes
a portrait SKU and its square WeChat export comparable. Never assign a
shop listing's many colours to a single model photo.
"""
from __future__ import annotations

import hashlib
import json
from pathlib import Path

from PIL import Image, ImageChops, ImageOps, ImageStat


def references(root, generation, catalogue=()):
    """Keep the pinned index read-only. Resolve moved images by basename, and
    cached catalogue additions by their URL digest (never borrow vectors)."""
    rows = json.loads((generation / "entries.json").read_text(encoding="utf-8"))
    index = {}
    for row in rows:
        if row.get("kind") not in ("sku", "main"):
            continue
        raw = str(row.get("path") or "").replace("\\", "/")
        path = root / raw
        if not path.is_file():
            path = root / "images" / Path(raw).name
        if path.is_file():
            index[(row["kind"], row["style"], tuple(sorted(row.get("codes") or [])))] = dict(row, path=str(path))

    caches = [root / "images"]
    if root.name == "hat-index":
        caches.append(root.with_name("hat-index-next") / "images")
    for row in catalogue:
        key = row["kind"], row["style"], tuple(sorted(row["codes"]))
        if key in index and index[key].get("url") == row["url"]:
            continue
        filename = hashlib.sha1(row["url"].encode()).hexdigest()[:16] + ".jpg"
        for cache in caches:
            if (cache / filename).is_file():
                index[key] = dict(row, path=str(cache / filename))
                break
    return list(index.values())


def signature(path):
    """Two resolutions for fast rejection and a stricter per-channel check."""
    try:
        with Image.open(path) as im:
            if min(im.size) < 64:
                return None
            im.draft("RGB", (128, 128))
            rgb = ImageOps.pad(ImageOps.exif_transpose(im).convert("RGB"), (64, 64), color="white")
        small = rgb.convert("L").resize((16, 16))
        return small, rgb
    except (OSError, ValueError, Image.DecompressionBombError):
        return None


def distance(query, other):
    # Mean error alone lets a small object on a white background disappear.
    # Check RMS too, relative to detail in the query, and veto local changes.
    if sum(ImageChops.difference(query[0], other[0]).tobytes()) > 4 * 256:
        return None
    diff = ImageChops.difference(query[1], other[1])
    stats = ImageStat.Stat(diff)
    rms = max(stats.rms)
    if max(stats.mean) > 3 or rms > 4 or rms > .2 * max(ImageStat.Stat(query[1]).stddev):
        return None
    if max(hi for _, hi in diff.resize((16, 16), Image.Resampling.BOX).getextrema()) > 15:
        return None
    return rms


def lookup(photos, entries, *, sku_signature=signature):
    """One scan per batch, with no persistent customer photo fingerprints."""
    queries = {}
    for path in dict.fromkeys(photos):
        sig = signature(path)
        if sig and max(ImageStat.Stat(sig[1]).stddev) >= 8:
            queries[path] = sig
    matches = {path: [] for path in queries}
    if not queries:
        return {}
    for row in entries:
        if row["kind"] != "sku" or not row.get("codes"):
            continue
        sig = sku_signature(row["path"])
        if not sig:
            continue
        for path, query in queries.items():
            delta = distance(query, sig)
            if delta is not None:
                matches[path].append((delta, row))
    return {path: [row for _, row in sorted(found, key=lambda item: item[0])]
            for path, found in matches.items() if found}


def evidence(hits, selected=None):
    codes = sorted({code for row in hits for code in row["codes"]})
    if selected and selected not in codes:
        return "与单品图不符，原图对应候选 " + " / ".join(codes[:4])
    if len(codes) != 1 or len(hits) != 1:
        return "多个编码或尺码共用相同或近似照片，需确认：" + " / ".join(codes[:6])
    return "与单品图高度一致，请复核颜色和尺码"
