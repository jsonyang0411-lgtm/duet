"""Pin one kit snapshot for ranking, catalogue photo lookup and comparison sheets.

--daemon ROOT reads UTF-8 NDJSON {id, generation, options, args} (args starts
with match or sheet), and replies with {id, result} or {id, error}. Single
shot continues to accept ROOT GENERATION OPTIONS and the kit's normal argv.
"""
from __future__ import annotations

import argparse
import contextlib
import copy
import gc
import hashlib
import io
import json
import os
import queue
import sys
import threading
from collections import OrderedDict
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
    worker = str(Path(__file__).resolve().parents[1] / "claude_relay")
    if worker not in sys.path:
        sys.path.insert(0, worker)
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
        native = native_match(m, missing, top, out)["photos"]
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
    # still belong to the installed release. Pin just once per loaded generation.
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


def native_match(m, photos, top, out):
    """Keep the kit's own ranking, screenshot cells, crops, precision and sheet layout."""
    buf = io.StringIO()
    with contextlib.redirect_stdout(buf):
        status = m.cmd_match_json(SimpleNamespace(photo=photos, top=top, no_stock=True, out=Path(out)))
    if not status:
        for line in reversed(buf.getvalue().splitlines()):
            try:
                result = json.loads(line)
            except ValueError:
                continue
            if isinstance(result, dict) and isinstance(result.get("photos"), list):
                return result
    raise ValueError("图库未完成候选比对")


def references(m, root, generation):
    import hat_photos
    import hat_refresh
    try:
        catalogue = [] if hasattr(m, "second_index") and root != generation else list(hat_refresh.catalogue(*m.H.load_catalogue()))
    except (OSError, ValueError, AttributeError, KeyError, TypeError):
        catalogue = []
    return hat_photos.references(root, generation, catalogue)


def compare(m, root, generation, opts, args, entries, lookup, *, single=False):
    import hat_refresh
    out = args[args.index("--out") + 1]
    if args[0] == "sheet":
        if hasattr(m, "second_index"):
            state = hat_refresh.status(root)
            if state.get("generation") != generation.name:
                opts["stale"] = True
            flagged = set(state.get("review", []))
            opts["review_codes"] = {code for r in entries if r.get("style") in flagged for code in r.get("codes", ())}
        pairs = [s.rsplit("=", 1) for s in args[1:args.index("--json")]]
        hits = lookup([p for p, _ in pairs], entries)
        return sheet(m, opts, pairs, out, entries, hits)
    pos = args.index("--top")
    photos, top = args[1:pos], int(args[pos + 1])
    hits = lookup(photos, entries) if opts.get("sku_lookup") else {}
    if not hits:
        return None if single else native_match(m, photos, top, out)
    return match(m, photos, top, out, entries, hits)


def fingerprint(path):
    try:
        st = os.stat(path)
        return st.st_mtime_ns, st.st_ctime_ns, st.st_size, st.st_ino
    except FileNotFoundError:
        return None


def index_stamp(root, generation):
    import hat_refresh as store
    base = store.V2_BASE + (".webot-index/current", ".webot-v2/current", "images")
    paths = [root / name for name in base]
    if generation != root:
        paths.extend(generation / name for name in store.V2_FILES + ("manifest.json",))
    if root.name == "hat-index":
        paths.append(root.with_name("hat-index-next") / "images")
    return root, generation, tuple(map(fingerprint, paths))


def digest(path):
    value = hashlib.sha256()
    with open(path, "rb") as stream:
        for block in iter(lambda: stream.read(262144), b""):
            value.update(block)
    return value.digest()


def once(fn):
    # One kit, one index and one set of weights per generation. Never cache a failure.
    values = []

    def load(*args, **kwargs):
        if not values:
            values.append(fn(*args, **kwargs))
        return values[0]
    return load


class WarmKit:
    """A single-threaded adapter for installed v1/v2 kits. No edits to the installed kit.

    Both native match (including its screenshots) and sheet call entry_scores,
    ranked and HatColour in that order. Keep raw full-precision values only.
    Never memoise a verdict, approval, selected SKU or rendered sheet.
    """

    def __init__(self, key, limit):
        import hat_match as m
        self.key, self.limit, self.m = key, limit, m
        self.photos, self.skus = OrderedDict(), {}
        self.current = None
        root, generation, _ = key
        self.entries = references(m, root, generation)
        pin(m, root, generation)
        for obj, name in ((m, "load_index"), (m, "load_colours"), (m, "second_index"),
                          (m, "second_embedders"), (m.H, "Embedder")):
            if hasattr(obj, name):
                setattr(obj, name, once(getattr(obj, name)))
        if hasattr(m, "entry_scores") and hasattr(m, "ranked") and hasattr(m.H, "HatColour"):
            self.score_fn, self.rank_fn, self.mask_factory = m.entry_scores, m.ranked, once(m.H.HatColour)
            m.entry_scores, m.ranked, m.H.HatColour = self.scores, self.ranked, lambda: self.masks

    def scores(self, photo, ents, views, vecs, emb=None, mode="blend", parts=None):
        # The kit uses keyword 'parts' on cropped cells. A whole-photo-only
        # cache hit must never deprive same_photo of its 'whole' vector.
        key = digest(photo), self.key, mode
        entry = self.photos.pop(key, {})
        self.current = None
        if not entry or (parts is not None and "parts" not in entry):
            kwargs = {}
            if mode != "blend":
                kwargs["mode"] = mode
            if parts is not None:
                kwargs["parts"] = parts
            entry = {"scores": self.score_fn(photo, ents, views, vecs, emb, **kwargs)}
            if parts is not None:
                entry["parts"] = dict(parts)
        elif parts is not None:
            parts.update(entry["parts"])
        self.photos[key] = entry
        if len(self.photos) > self.limit:
            self.photos.popitem(last=False)
        self.current = entry
        return entry["scores"]

    def ranked(self, scores, ents):
        entry = self.current
        if entry is None or entry["scores"] is not scores:
            return self.rank_fn(scores, ents)
        # Whole-image match needs the requested candidates and the first two
        # ranks for is_sure. Screenshot cells also pass the full ranking to
        # same_photo, so never substitute a prefix for those.
        if (self.in_sheet or "parts" not in entry) and entry.get("depth", 0) >= self.depth:
            return copy.deepcopy(entry["top"][:self.depth])
        full = self.rank_fn(scores, ents)
        # by_colour mutates candidates. Keep a pristine prefix per image.
        entry["top"] = copy.deepcopy(full[:self.depth])
        entry["depth"] = self.depth
        return full

    def masks(self, images):
        entry = self.current
        if entry is None or len(images) != 1:
            return self.mask_factory()(images)
        # The kit sometimes supplies an in-memory screenshot crop rather
        # than a filename. Verify pixels before borrowing the colour vector.
        im = images[0].convert("RGB")
        pixels = im.size, hashlib.sha256(im.tobytes()).digest()
        if entry.get("pixels") != pixels:
            entry["colour"] = self.mask_factory()(images)
            entry["pixels"] = pixels
        return entry["colour"]

    def sku_signature(self, path):
        import hat_photos
        stamp = fingerprint(path)
        if path not in self.skus or self.skus[path][0] != stamp:
            sig = hat_photos.signature(path)
            if fingerprint(path) != stamp:
                raise ValueError("单品图在比对时变化")
            if sig is None:
                self.skus.pop(path, None)
                return None
            self.skus[path] = stamp, sig
        return self.skus[path][1]

    def run(self, opts, args):
        import hat_photos
        self.in_sheet = args[0] == "sheet"
        self.depth = 2 if self.in_sheet else max(2, int(args[args.index("--top") + 1]))

        def lookup(photos, entries):
            return hat_photos.lookup(photos, entries, sku_signature=self.sku_signature)
        try:
            return compare(self.m, self.key[0], self.key[1], opts, args, self.entries, lookup)
        finally:
            self.current = None


def selected(root, generation, opts):
    """Re-check the publisher's manifest and freshness after any time in the queue."""
    import hat_refresh as store
    if store.supported(root):
        active, fresh = store.current(root)
    else:
        try:
            active = store.active_v2(root)
            fresh = store.fresh_v2(root, active)
        except (OSError, KeyError, TypeError, ValueError):
            active, fresh = root, False
    if active != generation or (not fresh and not opts.get("stale")):
        raise ValueError("图库代次或新鲜度已变化")
    return index_stamp(root, active), fingerprint(root / ".webot-v2/state.json")


class Runtime:
    def __init__(self, root, limit):
        self.root, self.limit, self.kit = root, limit, None

    def handle(self, request):
        generation = Path(request["generation"]).resolve()
        args, opts = request["args"], request["options"]
        if args[0] not in ("match", "sheet") or "--json" not in args or (args[0] == "match" and "--no-stock" not in args):
            raise ValueError("仅支持离线认款或对图")
        paths = ([pair.rsplit("=", 1)[0] for pair in args[1:args.index("--json")]] if args[0] == "sheet"
                 else args[1:args.index("--top")])
        originals = {p: (fingerprint(p), digest(p)) for p in paths}
        key, state = selected(self.root, generation, opts)
        if self.kit is None or self.kit.key != key:
            self.kit = None
            # Installed v2 also keeps its own global _SECOND and _EMB2.
            # Drop the two modules together before allocating the next set.
            for name in ("hat_match", "hatlib"):
                sys.modules.pop(name, None)
            gc.collect()
            self.kit = WarmKit(key, self.limit)
        result = self.kit.run(opts, args)
        if (any((fingerprint(p), digest(p)) != stamp for p, stamp in originals.items())
                or selected(self.root, generation, opts) != (key, state)):
            raise ValueError("原图或图库在识图期间变化")
        return result


def _windows_lines(api, handle, stopping):
    """Keep the input pipe idle while the kit imports native extensions.

    This is the only reader. A blocking read on a duplicate of stdin can
    overlap DLL initialization even though the duplicate has a separate fd.
    Read only bytes already in the pipe, directly from the Windows handle.
    """
    pending = bytearray()
    while not stopping.is_set():
        available, _ = api.PeekNamedPipe(handle, 0)
        if not available:
            stopping.wait(.02)
            continue
        block, error = api.ReadFile(handle, min(available, 65536))
        if error or not block:
            return
        # Both a UTF-8 character and the newline can straddle pipe writes.
        # Only hand complete frames to the model. Discard a torn tail on EOF.
        start = 0
        while True:
            end = block.find(b"\n", start)
            if end < 0:
                pending.extend(block[start:])
                break
            pending.extend(block[start:end + 1])
            yield bytes(pending)
            pending.clear()
            start = end + 1


def serve():
    parser = argparse.ArgumentParser()
    parser.add_argument("--daemon", type=Path, required=True, metavar="ROOT")
    parser.add_argument("--idle-sec", type=float, default=600)
    parser.add_argument("--cache-max", type=int, default=64)
    args = parser.parse_args()
    if not 0 < args.idle_sec <= 86400 or not 0 <= args.cache_max <= 256:
        parser.error("invalid idle or cache limit")
    # Keep a private duplicate. Even native libraries writing directly to
    # descriptor 1 cannot corrupt the protocol stream.
    protocol = os.fdopen(os.dup(sys.stdout.fileno()), "wb")
    os.dup2(sys.stderr.fileno(), sys.stdout.fileno())
    os.environ.update(HAT_NO_JST="1", HF_HUB_OFFLINE="1", TRANSFORMERS_OFFLINE="1")
    root = args.daemon.resolve()
    sys.path.insert(0, str(root))
    runtime = Runtime(root, args.cache_max)
    incoming = queue.Queue(maxsize=1)
    stopping = threading.Event()

    if os.name == "nt":
        import _winapi
        import msvcrt

    def read():
        # Use a separate FD so idle shutdown never waits for sys.stdin's lock.
        try:
            with os.fdopen(os.dup(sys.stdin.fileno()), "rb") as stream:
                if os.name == "nt":
                    lines = _windows_lines(_winapi, msvcrt.get_osfhandle(stream.fileno()), stopping)
                else:
                    lines = iter(stream.readline, b"")
                for line in lines:
                    incoming.put(line)
        except OSError:
            pass  # A broken Windows pipe and EOF both mean the parent is gone.
        if stopping.is_set():
            return
        incoming.put(None)
        # Even a stuck native call must not keep the model alive after EOF.
        if not stopping.wait(1):
            os._exit(0)

    reader = threading.Thread(target=read, daemon=True)
    reader.start()
    with protocol:
        while True:
            try:
                line = incoming.get(timeout=args.idle_sec)
            except queue.Empty:
                break
            if line is None:
                break
            token = None
            try:
                request = json.loads(line)
                token = request["id"]
                result = runtime.handle(request)
                frame = json.dumps({"id": token, "result": result}, ensure_ascii=False, allow_nan=False)
            except Exception as exc:
                runtime.kit = None
                frame = json.dumps({"id": token, "error": type(exc).__name__})
            try:
                protocol.write(frame.encode("utf-8") + b"\n")
                protocol.flush()
            except BrokenPipeError:
                break
    stopping.set()
    if os.name == "nt":
        reader.join(timeout=1)
    return 0


def main():
    if sys.argv[1:2] == ["--daemon"]:
        return serve()
    import hat_photos
    root, generation, options = sys.argv[1:4]
    opts = json.loads(options)
    sys.path.insert(0, root)
    import hat_match as m
    sys.argv = [m.__file__, *sys.argv[4:]]
    if sys.argv[1] != "sheet" and not opts.get("sku_lookup"):
        pin(m, Path(root), Path(generation))
        return m.main()
    root, generation = Path(root), Path(generation)
    entries = references(m, root, generation)
    pin(m, root, generation)
    result = compare(m, root, generation, opts, sys.argv[1:], entries, hat_photos.lookup, single=True)
    if result is None:
        return m.main()
    print(json.dumps(result, ensure_ascii=False))
    return 0


if __name__ == "__main__":
    sys.exit(main())
