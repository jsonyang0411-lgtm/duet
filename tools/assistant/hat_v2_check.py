"""Offline Windows acceptance. All changes, including new image cache entries, are in a temporary copy."""
from __future__ import annotations

import argparse
import hashlib
import json
import os
import shutil
import subprocess
import sys
import tempfile
import time
from pathlib import Path

import hat_refresh as store


def require(ok, why):
    if not ok:
        raise RuntimeError(why)


def verify(installed, temp):
    root = temp / "hat-index"
    root.mkdir()
    folder = root / store.V2
    folder.mkdir()
    for name in store.V2_BASE + ("canary.json",):
        shutil.copyfile(installed / name, root / name)
    for name in ("images", "weights"):
        shutil.copytree(installed / name, root / name)
    sys.path.insert(0, str(root))
    sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "claude_relay"))
    import draft_context
    import hatlib as h
    from hat_build_v2 import build

    entries = store.read(root / "entries.json")
    white = "A7261119008A-F"
    multi = "A72509018B-M"
    sku = next(r for r in entries if r["kind"] == "sku" and white in r["codes"])
    shared = next(r for r in entries if r["kind"] == "sku" and multi in r["codes"])
    s = sku["style"]
    main = next(r for r in entries if r["kind"] == "main" and r["style"] == s)
    styles, skus = h.load_catalogue()
    for row in (main, sku):
        url = "https://images-erp.sursung.com/offline-check-" + row["kind"]
        name = hashlib.sha1(url.encode()).hexdigest()[:16] + ".jpg"
        shutil.copyfile(root / row["path"], root / "images" / name)
        if row is main:
            styles[s]["pic"] = url
        else:
            for k in skus[s]:
                if k["code"] == white:
                    k["pic"] = url
    # Same colour and picture, new size. Do not assign it automatically.
    skus[shared["style"]].append(dict(next(k for k in skus[shared["style"]] if k["code"] == multi), code="OFFLINE-XL"))

    def stage(source, changed):
        dest = Path(tempfile.mkdtemp(dir=folder, prefix="gen-"))
        store.atomic(dest / "plan.json", dict(styles=styles, skus=skus, shops=[], source=source.name,
                                              base=store.stamp(root, store.V2_BASE), changed=changed))
        build(root, dest, h, offline=True)
        return dest

    dest = stage(root, True)
    info = store.read(dest / "manifest.json")
    require(info["encoded"] == 2 and info["entries"] == len(entries), "unexpected feature count")
    store.atomic(folder / "current", dest.name)
    store.atomic(folder / "state.json", dict(success=time.time(), full=time.time(), generation=dest.name))
    require(store.active_v2(root) == dest, "publication failed")
    again = store.read(stage(dest, False) / "unchanged")
    require(again["encoded"] == 0, "repeated refresh recomputed features")
    print("reused", info["reused"], "new features", info["encoded"], "repeat", again["encoded"], flush=True)

    opts = draft_context.options({})
    opts.update(hat_index=root, hat_python=sys.executable, sku_lookup=True)
    cmd = store.command(opts, os.environ, False)
    require(opts.get("v2_generation") == dest.name and not opts.get("index_warning"), "generation not selected")

    def run(*args):
        output = subprocess.check_output(cmd + list(args) + ["--json", "--out", str(temp)], cwd=root, timeout=420)
        return json.loads(output.decode("utf-8-sig"))

    canary = store.read(root / "canary.json")
    photo, multi_photo = str(root / sku["path"]), str(root / shared["path"])
    a, b, c = run("match", photo, multi_photo, str(root / canary["picture"]), "--top", "8", "--no-stock")["photos"]
    require(white in a["hats"][0]["colours"][0]["codes"], "white SKU missed")
    require("OFFLINE-XL" in b["sku_evidence"] and multi in b["sku_evidence"], "size ambiguity not detected")
    top = c["hats"][0]
    require(top["family"] == canary["family"] and abs(top["score"] - canary["score"]) < .02, "canary failed")
    sheet = run("sheet", photo + "=" + white, photo + "=" + multi, multi_photo + "=" + multi)
    require(Path(sheet["sheet"]).is_file() and len(sheet["rows"]) == 3 and not any(r["ok"] for r in sheet["rows"][1:]),
            "unsafe sheet")
    print("OK white, wrong SKU, shared size, three columns, dual-model canary", top["score"])


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--index", type=Path, required=True)
    args = parser.parse_args()
    os.environ.update(HF_HUB_OFFLINE="1", TRANSFORMERS_OFFLINE="1", HAT_NO_JST="1", HAT_DEVICE="cpu",
                      OMP_NUM_THREADS="2", TOKENIZERS_PARALLELISM="false", PYTHONUTF8="1")
    with tempfile.TemporaryDirectory(prefix="webot-hat-") as work:
        verify(args.index.resolve(), Path(work))
