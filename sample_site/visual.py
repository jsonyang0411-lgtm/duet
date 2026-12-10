"""Small CPU-only visual features and side-by-side comparison images (Pillow, no numpy)."""

import colorsys
import io
import math


def feature_of_image(data):
    """A normalised 96-d vector: colour, brightness and edge energy in a 4x4 grid."""
    from PIL import Image, ImageOps
    with Image.open(io.BytesIO(data)) as raw:
        img = ImageOps.fit(raw.convert("RGB"), (24, 24))
    vector = []
    for gy in range(4):
        for gx in range(4):
            sin_h = cos_h = sat = val = edge = 0.0
            count = 0
            for y in range(gy * 6, gy * 6 + 6):
                for x in range(gx * 6, gx * 6 + 6):
                    r, g, b = (v / 255.0 for v in img.getpixel((x, y)))
                    h, s, v = colorsys.rgb_to_hsv(r, g, b)
                    sin_h += math.sin(2 * math.pi * h) * s
                    cos_h += math.cos(2 * math.pi * h) * s
                    sat += s
                    val += v
                    if x + 1 < (gx + 1) * 6:
                        r2, g2, b2 = (n / 255.0 for n in img.getpixel((x + 1, y)))
                        edge += abs(v - colorsys.rgb_to_hsv(r2, g2, b2)[2])
                    if y + 1 < (gy + 1) * 6:
                        r2, g2, b2 = (n / 255.0 for n in img.getpixel((x, y + 1)))
                        edge += abs(v - colorsys.rgb_to_hsv(r2, g2, b2)[2])
                    count += 1
            vector.extend((sin_h / count, cos_h / count, sat / count, val / count, edge / count, val * sat / count))
    return normalise(vector)


def normalise(vector):
    norm = math.sqrt(sum(float(v) * float(v) for v in vector))
    return [round(float(v) / norm, 7) for v in vector] if norm else [0.0 for _ in vector]


def cosine(left, right):
    return sum(a * b for a, b in zip(left, right))


def normalise_index(body, styles):
    """Validate a synchroniser's ``{"entries": [...]}`` visual index against the current catalogue."""
    raw = body.get("entries") if isinstance(body, dict) else None
    if not isinstance(raw, list) or len(raw) > 40000:
        raise ValueError("entries must be a list of at most 40000 rows")
    by_code = {s["code"]: s for s in styles}
    out = {}
    for row in raw:
        if not isinstance(row, dict):
            raise ValueError("each entry must be an object")
        style = by_code.get(row.get("code"))
        if style is None:
            raise ValueError("unknown style code")
        colour = next((c for c in style["colours"] if c["name"] == row.get("colour")), None)
        if colour is None or colour["image"] != row.get("image"):
            raise ValueError("unknown colour or image")
        vector = row.get("vector")
        if (not isinstance(vector, list) or not 16 <= len(vector) <= 512
                or any(isinstance(v, bool) or not isinstance(v, (int, float)) or not math.isfinite(v) for v in vector)):
            raise ValueError("vector must contain 16..512 finite numbers")
        out.setdefault(style["code"], []).append({
            "code": style["code"], "colour": colour["name"], "image": colour["image"],
            "vector": [float(v) for v in vector],
        })
    return out


def candidates(styles, cached, get_image, query_vector=None):
    """Build candidates, using matching cached vectors first and computing missing ones on demand."""
    index = cached or {}
    out = []
    for style in styles:
        cached_rows = index.get(style["code"], [])
        for colour in style["colours"]:
            row = next((r for r in cached_rows if r.get("colour") == colour["name"] and r.get("image") == colour["image"]), None)
            vector = row.get("vector") if row else None
            if query_vector is not None and (not isinstance(vector, list) or len(vector) != len(query_vector)):
                found = get_image(colour["image"])
                if found is None:
                    continue
                vector = feature_of_image(found[1])
            out.append({
                "code": style["code"], "name": style["name"], "colour": colour["name"], "image": colour["image"],
                "skus": [z["sku"] for z in colour["sizes"]], "vector": vector,
            })
    return out


def top_matches(data, styles, cached, get_image, limit=8):
    query = feature_of_image(data)
    found = []
    for row in candidates(styles, cached, get_image, query):
        score = cosine(query, row["vector"])
        found.append({k: v for k, v in row.items() if k != "vector"} | {"score": score})
    found.sort(key=lambda row: row["score"], reverse=True)
    return found[:limit]


def manual_candidates(specs, styles):
    """One to four ``CODE:COLOUR`` selectors; a bare code takes its first colour."""
    wanted = []
    for spec in specs:
        code, _, colour = spec.partition(":")
        style = next((s for s in styles if s["code"] == code), None)
        if style is None:
            raise ValueError("unknown style")
        row = next((c for c in style["colours"] if not colour or c["name"] == colour), None)
        if row is None:
            raise ValueError("unknown colour")
        wanted.append((style, row))
    if not 1 <= len(wanted) <= 4:
        raise ValueError("choose one to four styles")
    return [{"code": s["code"], "name": s["name"], "colour": c["name"], "image": c["image"],
             "skus": [z["sku"] for z in c["sizes"]], "score": None} for s, c in wanted]


def comparison_png(upload, rows, get_image):
    """The uploaded picture beside each candidate, with ASCII style/SKU labels."""
    from PIL import Image, ImageDraw, ImageOps
    width, row_h = 760, 300
    canvas = Image.new("RGB", (width, row_h * len(rows)), "white")
    draw = ImageDraw.Draw(canvas)
    with Image.open(io.BytesIO(upload)) as raw:
        source = raw.convert("RGB")
    for n, row in enumerate(rows):
        y = n * row_h
        source.thumbnail((330, 240))
        canvas.paste(source, (10, y + 10))
        found = get_image(row["image"])
        if found is not None:
            with Image.open(io.BytesIO(found[1])) as raw:
                other = raw.convert("RGB")
            other.thumbnail((330, 240))
            canvas.paste(other, (400, y + 10))
        draw.text((10, y + 258), "upload", fill="black")
        draw.text((400, y + 258), "%s %s" % (row["code"], "/".join(row["skus"])[:42]), fill="black")
    out = io.BytesIO()
    canvas.save(out, format="PNG")
    return out.getvalue()
