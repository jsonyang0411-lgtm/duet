"""Incremental CLIP/CLIPSeg index for the installed v1 hat kit, under its own Python.

The installed kit and source catalogues are read-only. Readers pin one immutable
generation for a run. A single writer publishes only after checking all four
files and rechecking its inputs. No crawler, ERP login or business writes.
"""
from __future__ import annotations

import argparse
import hashlib
import json
import os
import re
import shutil
import sqlite3
import subprocess
import sys
import tempfile
import time
from pathlib import Path
from urllib.parse import urlsplit

PARTS = ("entries.json", "views.json", "vectors.npy", "colours.npy")
SOURCES = ("styles.json", "skus.json")
STORE = ".webot-index"
CDN = {"newmagic.oss-accelerate.aliyuncs.com", "images-erp.sursung.com"}


def read(path):
    return json.loads(path.read_text(encoding="utf-8"))


def stamp(root, files):
    return [[s.st_size, s.st_mtime_ns] for s in ((root / name).stat() for name in files)]


def supported(root):
    # The multi-encoder kit has different vectors. Never write a v1 overlay for it.
    return ((root / "hatlib.py").is_file() and (root / "hat_match.py").is_file()
            and "def second_index(" not in (root / "hat_match.py").read_text(encoding="utf-8"))


def current(root):
    folder = root / STORE
    try:
        name = (folder / "current").read_text(encoding="ascii").strip()
        if re.fullmatch(r"gen-[a-z0-9_]+", name):
            dest = folder / name
            meta = read(dest / "manifest.json")
            if (meta["base"] == stamp(root, PARTS + ("hatlib.py", "hat_match.py"))
                    and meta["files"] == stamp(dest, PARTS)):
                return dest, meta["source"] == stamp(root, SOURCES)
    except (OSError, ValueError, TypeError, KeyError):
        pass
    return root, False


def identity(row):
    return row["kind"], row["style"], row.get("colour")


def catalogue(styles, skus):
    """Same grouping as build.py. Do not add an arbitrary size to a colour."""
    for style, info in styles.items():
        base = {"style": style, "name": info.get("name")}
        if info.get("pic"):
            yield dict(base, kind="main", colour=None, codes=[], url=info["pic"])
        groups = {}
        for sku in skus.get(style, []):
            group = groups.setdefault(sku.get("colour") or "?", {"codes": [], "url": None})
            group["codes"].append(sku["code"])
            group["url"] = group["url"] or sku.get("pic")
        for colour, group in groups.items():
            if group["url"]:
                yield dict(base, kind="sku", colour=colour, codes=sorted(group["codes"]), url=group["url"])


def picture(h, url, cache, offline):
    name = hashlib.sha1(url.encode()).hexdigest()[:16] + ".jpg"
    path = h.IMG / name
    if path.is_file():
        return path
    if cache and (cache / name).is_file():
        # Share image bytes, never the vectors of a different encoder.
        path.parent.mkdir(exist_ok=True)
        with tempfile.NamedTemporaryFile(dir=path.parent, delete=False) as f:
            temp = Path(f.name)
        try:
            shutil.copyfile(cache / name, temp)
            os.replace(temp, path)
        finally:
            temp.unlink(missing_ok=True)
        return path
    parts = urlsplit(url)
    if not offline and parts.scheme == "https" and parts.netloc in CDN:
        return h.cached_image(url)
    return None


def validate(entries, views, vectors, colours, h):
    import numpy as np
    if (not entries or not views or len(views) % 2 or vectors.shape != (len(views), 512)
            or colours.shape != (len(entries), h.SIG_LEN) or not np.isfinite(vectors).all()
            or np.isinf(colours).any()):
        raise ValueError("向量与图片或颜色索引不匹配")
    for (i, name), (j, other) in zip(views[::2], views[1::2]):
        if i != j or not 0 <= i < len(entries) or not name.endswith("|whole") or other != name[:-5] + "hat":
            raise ValueError("图片视图配对不完整")


def load(folder, h):
    import numpy as np
    data = (read(folder / PARTS[0]), read(folder / PARTS[1]),
            *(np.load(folder / f, allow_pickle=False) for f in PARTS[2:]))
    validate(*data, h)
    return data


def extend(h, source, dest, cache, offline):
    """Reuse old row indices, replacing changed views and appending new ones in pairs."""
    import numpy as np
    from PIL import Image
    entries, views, vectors, colours = load(source, h)
    styles, skus = h.load_catalogue()
    if not styles or not skus:
        raise ValueError("款式或 SKU 目录为空")
    old = {identity(r): i for i, r in enumerate(entries) if r["kind"] in ("main", "sku")}
    changed = []
    for row in catalogue(styles, skus):
        i = old.get(identity(row))
        if i is not None and entries[i].get("url") == row["url"]:
            entries[i].update(row)
            continue
        path = picture(h, row["url"], cache, offline)
        if not path:
            raise ValueError("未取得图片，保留原索引")
        row["path"] = str(path.resolve())
        if i is None:
            i = len(entries)
            entries.append(row)
        else:
            entries[i] = row
        changed.append(i)
    if changed:
        changed_set = set(changed)
        keep = [i for i, v in enumerate(views) if v[0] not in changed_set]
        views = [views[i] for i in keep]
        chunks = [vectors[keep]]
        colours = np.vstack([colours, np.full((len(entries) - len(colours), h.SIG_LEN), np.nan, dtype=np.float32)])
        emb, hc = h.Embedder(), h.HatColour()
        prompt = h.text_vec(emb)
        for start in range(0, len(changed), 16):
            crops, plan, masks, owners = [], [], [], []
            for i in changed[start:start + 16]:
                with Image.open(entries[i]["path"]) as original:
                    im = original.convert("RGB")
                for region, box in h.regions(im, entries[i]["kind"]):
                    windows = h.windows(box)
                    plan.append((i, region, len(crops), len(windows)))
                    crops.extend(im.crop(w) for w in windows)
                if entries[i]["kind"] == "sku":
                    owners.append(i)
                    masks.append(im)
            encoded = emb(crops)
            for i, region, offset, n in plan:
                win = encoded[offset:offset + n]
                chunks.append(win[[0, int(np.argmax(win @ prompt))]])
                views.extend([[i, region + "|whole"], [i, region + "|hat"]])
            signatures = hc(masks) if masks else []
            if len(signatures) != len(owners):
                raise ValueError("颜色索引未完成")
            for i, signature in zip(owners, signatures):
                colours[i] = np.nan if signature is None else signature
        vectors = np.vstack(chunks).astype(np.float16)
        if changed_set - {v[0] for v in views}:
            raise ValueError("新图片没有视图")
    for name, value in zip(PARTS, (entries, views, vectors, colours)):
        if name.endswith(".json"):
            (dest / name).write_text(json.dumps(value, ensure_ascii=False), encoding="utf-8")
        else:
            np.save(dest / name, value)
    load(dest, h)
    return {"entries": len(entries), "encoded": len(changed), "views": len(views)}


def refresh(root, h, *, offline=False, cache=None):
    folder = root / STORE
    folder.mkdir(mode=0o700, exist_ok=True)
    db = sqlite3.connect(str(folder / "writer.sqlite"), timeout=0)
    try:
        db.execute("BEGIN IMMEDIATE")  # OS releases the writer lock even after a killed build
    except sqlite3.OperationalError:
        db.close()
        return {"state": "busy"}
    dest = None
    try:
        source, fresh = current(root)
        if fresh:
            return {"state": "current"}
        base, inputs = stamp(root, PARTS + ("hatlib.py", "hat_match.py")), stamp(root, SOURCES)
        dest = Path(tempfile.mkdtemp(dir=folder, prefix="gen-"))
        info = extend(h, source, dest, cache, offline)
        if inputs != stamp(root, SOURCES) or base != stamp(root, PARTS + ("hatlib.py", "hat_match.py")):
            raise ValueError("建索引时目录有更新，请重试")
        meta = dict(info, source=inputs, base=base, files=stamp(dest, PARTS))
        (dest / "manifest.json").write_text(json.dumps(meta), encoding="utf-8")
        tmp = folder / "current.tmp"
        tmp.write_text(dest.name, encoding="ascii")
        os.replace(tmp, folder / "current")
        published, dest = dest, None
        for old in folder.glob("gen-*"):
            if old not in (published, source) and re.fullmatch(r"gen-[a-z0-9_]{8}", old.name):
                try:
                    if time.time() - old.stat().st_mtime > 86400 and (old / "manifest.json").is_file():
                        shutil.rmtree(old, ignore_errors=True)
                except OSError:
                    pass
        return dict(info, state="published")
    finally:
        if dest:
            shutil.rmtree(dest, ignore_errors=True)
        db.close()


V2 = ".webot-v2"
V2_FILES = PARTS + ("vectors-dinos.npy",) + SOURCES
V2_BASE = V2_FILES + ("hatlib.py", "hat_match.py", "config.json")


def atomic(path, value):
    with tempfile.NamedTemporaryFile(dir=path.parent, mode="w", encoding="utf-8", delete=False) as stream:
        tmp = Path(stream.name)
        json.dump(value, stream, ensure_ascii=False, allow_nan=False)
    try:
        os.replace(tmp, path)
    finally:
        tmp.unlink(missing_ok=True)


def status(root):
    try:
        state = read(root / V2 / "state.json")
        return state if isinstance(state, dict) else {}
    except (OSError, ValueError):
        return {}


def active_v2(root):
    folder = root / V2
    if not (folder / "current").exists():
        return root
    name = read(folder / "current")
    if isinstance(name, str) and re.fullmatch(r"gen-[a-z0-9_]{8}", name):
        dest = folder / name
        meta = read(dest / "manifest.json")
        if meta["base"] == stamp(root, V2_BASE) and meta["files"] == stamp(dest, V2_FILES):
            return dest
    raise ValueError("双模型图库版本不一致")


def fresh_v2(root, active):
    state = status(root)
    return (state.get("generation") == active.name and not state.get("error")
            and time.time() - state.get("success", 0) < state.get("ttl", 21600)
            and time.time() - state.get("full", state.get("first", 0)) < 48 * 3600)


def command(opts, env, auto=True):
    """Choose once for both ranking and display. A background build never holds the CLI lock."""
    root, python = opts["hat_index"].resolve(), str(opts["hat_python"])
    normal = [python, str(opts["hat_index"] / "hat_match.py")]
    opts.pop("v2_generation", None)
    opts.pop("review_styles", None)
    v2 = False
    try:
        if supported(root):
            active, fresh = current(root)
        else:
            # Multi-encoder kits can share the photo check, never the v1 writer.
            source = (root / "hat_match.py").read_text(encoding="utf-8")
            if not all("def " + fn + "(" in source for fn in ("second_index", "cmd_match_json", "entry_scores")):
                return normal
            v2 = True
            try:
                active = active_v2(root)
                fresh = fresh_v2(root, active)
                opts["review_styles"] = status(root).get("review", []) if fresh else []
                rule = read(root / "config.json")["sure"]
                for option, key in (("photo_min_score", "score"), ("photo_min_margin", "lead")):
                    opts[option] = max(opts[option], float(rule[key]))
            except (OSError, KeyError, TypeError, ValueError):
                active, fresh = root, False
            opts["v2_generation"] = active.name
    except (OSError, ValueError):
        return normal
    opts.pop("index_warning", None)
    if not fresh:
        opts["index_warning"] = "没把握（图库尚未更新，旧索引只供参考）"
        if auto and not v2:
            try:
                folder = root / STORE
                folder.mkdir(mode=0o700, exist_ok=True)
                log = folder / "refresh.log"
                if not log.exists() or time.time() - log.stat().st_mtime > opts["breaker_min"] * 60:
                    flags = {"creationflags": subprocess.CREATE_NO_WINDOW} if os.name == "nt" else {"start_new_session": True}
                    with log.open("ab") as output:
                        os.utime(log, None)
                        subprocess.Popen([python, "-B", str(Path(__file__).resolve()), "--index", str(root)],
                                         cwd=root, env=env, stdin=subprocess.DEVNULL, stdout=output,
                                         stderr=subprocess.STDOUT, **flags)
            except OSError:
                pass  # no write access: the existing index remains usable for manual review
    limits = {k: opts[k] for k in ("photo_min_score", "photo_min_margin", "colour_max_de", "colour_min_gap")}
    return [python, "-B", str(Path(__file__).with_name("hat_runtime.py")), str(root), str(active),
            json.dumps(dict(limits, stale=not fresh, sku_lookup=opts.get("sku_lookup", False)))]


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--index", required=True, type=Path)
    parser.add_argument("--offline", action="store_true")
    parser.add_argument("--cache", type=Path)
    parser.add_argument("--status", action="store_true")
    parser.add_argument("--check-code")
    args = parser.parse_args()
    root = args.index.resolve()
    os.environ.update(HF_HUB_OFFLINE="1", TRANSFORMERS_OFFLINE="1")
    if not supported(root):
        raise ValueError("需要 v1 帽子图库和 hatlib.py")
    sys.path.insert(0, str(root))
    import hatlib as h
    if args.status:
        active, fresh = current(root)
        entries, views, *_ = load(active, h)
        hits = [r.get("style") for r in entries if args.check_code and args.check_code in (r.get("codes") or [])]
        print(json.dumps(dict(active=active.name, fresh=fresh, entries=len(entries), views=len(views), styles=hits)))
        return int(not fresh or (args.check_code and not hits) or 0)
    cache = args.cache or root.parent / "hat-index-next" / "images"
    result = refresh(root, h, offline=args.offline, cache=cache)
    print(json.dumps(result))
    return 0


if __name__ == "__main__":
    sys.exit(main())
