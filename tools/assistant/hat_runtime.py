"""Run the installed v1 matcher with one snapshot and render the order's three photo columns."""
from __future__ import annotations

import json
import sys
from pathlib import Path


def decision(matcher, hats, settings, code, cover, sku):
    """The best match can still be ambiguous. Require its own colour and an exact size code."""
    if settings.get("stale"):
        return "图库尚未更新，旧结果只供参考"
    if not sku or not cover:
        return "缺少单品图或模特图"
    if not hats or not hats[0]["colours"]:
        return "没有可核验的颜色"
    if code not in hats[0]["colours"][0]["codes"]:
        return "图最像另一款或颜色，请核对编码"
    result = matcher.verdict(hats, settings)
    return "" if result == matcher.SURE else result


def sheet(m, opts, pairs, out):
    from PIL import Image, ImageDraw
    sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "claude_relay"))
    import draft_context

    ents, views, vectors = m.load_index()
    styles = {r["style"]: r for r in ents if r["kind"] == "main"}
    colours = m.load_colours(ents)
    emb, masks = m.H.Embedder(), m.H.HatColour()
    by_code = {}
    for r in ents:
        if r["kind"] == "sku":
            for code in r.get("codes") or []:
                by_code.setdefault(code, []).append(r)
    size, height = 350, 448
    page = Image.new("RGB", (3 * size, height * len(pairs)), "white")
    draw = ImageDraw.Draw(page)
    rows = []
    for n, pair in enumerate(pairs, 1):
        photo, _, code = pair.rpartition("=")
        choices = by_code.get(code, [])
        sku = choices[0] if len(choices) == 1 else {}
        style = sku.get("style") or m.H.style_of(code, styles)
        cover = styles.get(style, {})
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
        hats = []
        if shown[0]:
            hats = m.ranked(m.entry_scores(photo, ents, views, vectors, emb), ents)[:2]
            with Image.open(photo) as im:
                m.by_colour(hats, colours, masks([im.convert("RGB")])[0])
        why = decision(draft_context, hats, opts, code, shown[1], shown[2])
        note = "！要再看：" + why if why else "√ 图对得上（款第 1，颜色第 1）"
        label = f"{n}. {code}   {sku.get('colour') or '?'}   {str((sku or cover).get('name') or '')[:24]}"
        draw.text((10, y + 377), label, font=m.font(21), fill="#132e3b")
        draw.text((10, y + 407), note[:48], font=m.font(19), fill="#bd342a" if why else "#08634a")
        draw.line((0, y + height - 1, page.width, y + height - 1), fill="#bdc7cc")
        rows.append(dict(n=n, photo=photo, code=code, colour=sku.get("colour"), style=style, name=sku.get("name"),
                         sku_photo=shown[2], ok=not why, note=note))
    print(json.dumps(dict(version=1, rows=rows, sheet=str(m.save(page, "sheet", out))), ensure_ascii=False))
    return 0


def main():
    root, generation, options = sys.argv[1:4]
    sys.path.insert(0, root)
    import hat_match as m
    # Keep Windows path relocation and photo cache relative to the installed kit.
    m.H.DIR = Path(generation)
    sys.argv = [m.__file__, *sys.argv[4:]]
    if sys.argv[1] == "sheet":
        return sheet(m, json.loads(options), sys.argv[2:sys.argv.index("--json")], sys.argv[sys.argv.index("--out") + 1])
    return m.main()


if __name__ == "__main__":
    sys.exit(main())
