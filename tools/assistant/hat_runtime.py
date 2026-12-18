"""Pin one kit snapshot for ranking, catalogue photo lookup and comparison sheets."""
from __future__ import annotations

import contextlib
import io
import json
import sys
from pathlib import Path
from types import SimpleNamespace


def decision(matcher, hats, settings, code, cover, sku):
    """The best match can still be ambiguous. Require its own colour and an exact size code."""
    if settings.get("stale"):
        return "图库尚未更新，旧结果只供参考"
    if not sku or not cover:
        return "缺少单品图或模特图"
    if not hats or not hats[0]["colours"]:
        return "没有可核验的颜色"
    codes = hats[0]["colours"][0]["codes"]
    if code not in codes:
        return "图最像另一款或颜色，请核对编码"
    if len(codes) != 1:
        return "同色多编码，请确认尺码"
    result = matcher.verdict(hats, settings)
    return "" if result == matcher.SURE else result


def render(m, pairs, out, review, prefix):
    """Each row is (request, SKU entry, main entry, label). Never substitute a different colour."""
    from PIL import Image, ImageDraw
    size, height = 350, 448
    page = Image.new("RGB", (3 * size, height * len(pairs)), "white")
    draw = ImageDraw.Draw(page)
    rows = []
    for n, (photo, sku, cover, code) in enumerate(pairs, 1):
        y = (n - 1) * height
        shown = []
        for j, (title, path) in enumerate((("对方原图", photo), ("模特图", cover.get("path")), ("颜色单品图", sku.get("path")))):
            x = j * size
            draw.text((x + 10, y + 4), title, font=m.font(18), fill="#34475b")
            try:
                page.paste(m.tile(path, size - 8), (x + 4, y + 32))
                shown.append(True)
            except (OSError, TypeError, AttributeError, ValueError):
                shown.append(False)
                draw.text((x + 90, y + 180), "缺图，需核对", font=m.font(22), fill="#bd342a")
        why = review(photo, code) if all(shown) else "缺少原图、单品图或模特图"
        note = "！要再看：" + why if why else "√ 图对得上（款第 1，颜色第 1）"
        if prefix == "match" and all(shown):
            note = "单品图候选 · " + why
        label = f"{n}. {code}   {sku.get('colour') or '?'}   {str((sku or cover).get('name') or '')[:24]}"
        draw.text((10, y + 377), label, font=m.font(21), fill="#132e3b")
        # Never cut a merchant code in half on the image. Keep the full note for the text reply.
        caption, font = note, m.font(19)
        if draw.textlength(caption, font=font) > page.width - 20:
            font = m.font(16)
            if draw.textlength(caption, font=font) > page.width - 20:
                caption = "！要再看：多个候选编码，请按文字结果核对款色和尺码"
        draw.text((10, y + 407), caption, font=font, fill="#865400" if prefix == "match" else ("#bd342a" if why else "#08634a"))
        draw.line((0, y + height - 1, page.width, y + height - 1), fill="#bdc7cc")
        rows.append(dict(n=n, photo=photo, code=code, colour=sku.get("colour"), style=(sku or cover).get("style"),
                         name=sku.get("name"), sku_photo=shown[2], ok=not why, note=note))
    return dict(version=1, rows=rows, sheet=str(m.save(page, prefix, out)))


def sheet(m, opts, pairs, out, entries, hits):
    from PIL import Image
    import hat_photos
    sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "claude_relay"))
    import draft_context

    styles = {r["style"]: r for r in entries if r["kind"] == "main"}
    by_code = {}
    for r in entries:
        if r["kind"] == "sku":
            for code in r.get("codes") or []:
                by_code.setdefault(code, []).append(r)
    targets = []
    for photo, code in pairs:
        choices = by_code.get(code, [])
        sku = choices[0] if len(choices) == 1 else {}
        style = sku.get("style") or m.H.style_of(code, styles)
        targets.append((photo, sku, styles.get(style, {}), code))

    model = None
    rankings = {}

    def review(photo, code):
        nonlocal model
        found = hits.get(photo, [])
        if found and (len(found) != 1 or found[0]["codes"] != [code]):
            return hat_photos.evidence(found, code)
        if opts.get("stale") or code in opts.get("review_codes", ()):
            return ("单品图高度一致，" if found else "") + "图库尚未更新，请人工复核"
        if photo not in rankings:
            if model is None:
                ents, views, vectors = m.load_index()
                model = (ents, views, vectors, m.load_colours(ents), m.H.Embedder(), m.H.HatColour())
            ents, views, vectors, colours, emb, masks = model
            hats = m.ranked(m.entry_scores(photo, ents, views, vectors, emb), ents)[:2]
            with Image.open(photo) as im:
                m.by_colour(hats, colours, masks([im.convert("RGB")])[0])
            rankings[photo] = hats
        why = decision(draft_context, rankings[photo], opts, code, True, True)
        if why and found:
            return "单品图高度一致，但识图模型未确认，请复核"
        return why

    return render(m, targets, out, review, "sheet")


def match(m, photos, top, out, entries, hits):
    """Only pass misses to the native matcher, preserving its screenshot cells and order."""
    import hat_photos
    missing = [photo for photo in photos if photo not in hits]
    fallback = iter(())
    if missing:
        buf = io.StringIO()
        with contextlib.redirect_stdout(buf):
            status = m.cmd_match_json(SimpleNamespace(photo=missing, top=top, no_stock=True, out=Path(out)))
        if status:
            raise ValueError("图库未完成候选比对")
        native = json.loads(buf.getvalue())["photos"]
        if [item.get("photo") for item in native] != missing:
            raise ValueError("图库返回的照片与原图顺序不一致")
        fallback = iter(native)
    covers = {r["style"]: r for r in entries if r["kind"] == "main"}
    answers = []
    for photo in photos:
        found = hits.get(photo)
        if not found:
            answers.append(next(fallback))
            continue
        note = hat_photos.evidence(found)
        hats, rows = [], []
        for sku in found[:top]:
            colour = dict(style=sku["style"], colour=sku.get("colour"), own=True, codes=sku["codes"])
            hats.append(dict(family=sku["style"], name=sku.get("name"), colours=[colour]))
            rows.append((photo, sku, covers.get(sku["style"], {}), " / ".join(sku["codes"])))
        image = render(m, rows, out, lambda *_: note, "match")
        answers.append(dict(photo=photo, hats=hats, sheet=image["sheet"], sku_evidence=note))
    return dict(version=1, stock=False, top=top, photos=answers)


def pin(m, root, generation):
    # Only data moves. DINO weights, model config and relative image paths
    # still belong to the installed release. This process serves one request.
    if generation == root:
        m.H.DIR = root
        return
    if not hasattr(m, "second_index"):
        m.H.DIR = generation
        return
    local_path = m.H.local_path
    m.H.local_path = lambda p: local_path(str(root / p)) if p else p

    def reader(fn):
        def load(*args):
            m.H.DIR = generation
            try:
                return fn(*args)
            finally:
                m.H.DIR = root
        return load

    for name in ("load_index", "load_colours", "second_index"):
        setattr(m, name, reader(getattr(m, name)))
    m.H.load_catalogue = reader(m.H.load_catalogue)


def main():
    import hat_photos
    import hat_refresh
    root, generation, options = sys.argv[1:4]
    opts = json.loads(options)
    sys.path.insert(0, root)
    import hat_match as m
    sys.argv = [m.__file__, *sys.argv[4:]]
    if sys.argv[1] != "sheet" and not opts.get("sku_lookup"):
        pin(m, Path(root), Path(generation))
        return m.main()
    try:
        catalogue = [] if hasattr(m, "second_index") and root != generation else list(hat_refresh.catalogue(*m.H.load_catalogue()))
    except (OSError, ValueError, AttributeError, KeyError, TypeError):
        catalogue = []
    pin(m, Path(root), Path(generation))
    entries = hat_photos.references(Path(root), Path(generation), catalogue)
    if hasattr(m, "second_index") and sys.argv[1] == "sheet":
        state = hat_refresh.status(Path(root))
        if state.get("generation") != Path(generation).name:
            opts["stale"] = True
        flagged = set(state.get("review", []))
        opts["review_codes"] = {code for r in entries if r.get("style") in flagged for code in r.get("codes", ())}
    out = sys.argv[sys.argv.index("--out") + 1]
    if sys.argv[1] == "sheet":
        pairs = [s.rsplit("=", 1) for s in sys.argv[2:sys.argv.index("--json")]]
        hits = hat_photos.lookup([p for p, _ in pairs], entries)
        result = sheet(m, opts, pairs, out, entries, hits)
    else:
        pos = sys.argv.index("--top")
        photos = sys.argv[2:pos]
        hits = hat_photos.lookup(photos, entries)
        if not hits:
            return m.main()
        result = match(m, photos, int(sys.argv[pos + 1]), out, entries, hits)
    print(json.dumps(result, ensure_ascii=False))
    return 0


if __name__ == "__main__":
    sys.exit(main())
