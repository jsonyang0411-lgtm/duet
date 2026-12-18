"""SKU photo lookup and the actual subprocess contract, offline and with generated images."""
import json
import os
import subprocess
import sys
from pathlib import Path

import pytest

from tools.assistant import hat_refresh, hat_runtime
from tools.claude_relay import draft_context

Image = pytest.importorskip("PIL.Image")
from PIL import ImageDraw, ImageOps
from tools.assistant import hat_photos


def product(path, colour="navy"):
    im = Image.new("RGB", (240, 320), "#f7eee8")
    d = ImageDraw.Draw(im)
    d.ellipse((45, 40, 195, 135), fill=colour)
    d.rectangle((43, 90, 197, 138), fill=colour)
    d.ellipse((150, 101, 182, 127), fill="yellow")
    im.save(path, quality=95)
    return im


def entry(path, codes, kind="sku", style="HAT1"):
    return dict(kind=kind, style=style, name="Hat", colour="Blue", codes=codes, path=str(path))


def test_square_export_and_jpeg_but_not_other_colour_blank_or_shop(tmp_path):
    src = tmp_path / "sku.jpg"
    photo = tmp_path / "message.jpg"
    ImageOps.pad(product(src), (660, 660), color="white").save(photo, quality=82)
    wrong = tmp_path / "wrong.jpg"
    product(wrong, "maroon")
    blank = tmp_path / "blank.png"
    Image.new("RGB", (100, 100), "white").save(blank)
    broken = tmp_path / "broken.jpg"
    broken.write_bytes(b"bad")
    good = entry(src, ["HAT1-M", "HAT1-L"])
    rows = [entry(wrong, ["HAT2"]), entry(src, ["SHOP1"], "shop"), entry(blank, ["EMPTY"]),
            entry(broken, ["BAD"]), good]
    result = hat_photos.lookup([photo, photo, blank, broken], rows)
    assert result == {photo: [good]}
    assert "多个编码" in hat_photos.evidence(result[photo], "HAT1-M")
    assert "不符" in hat_photos.evidence(result[photo], "HAT2")


def test_cache_addition_only_by_catalogue_url_and_moved_index(tmp_path):
    import hashlib
    root = tmp_path / "hat-index"
    shared = tmp_path / "hat-index-next" / "images"
    shared.mkdir(parents=True)
    (root / "images").mkdir(parents=True)
    product(root / "images" / "moved.jpg")
    rows = [entry(r"C:\old\images\moved.jpg", ["AAA"]), entry("missing.jpg", ["BBB"])]
    (root / "entries.json").write_text(json.dumps(rows))
    url = "https://example.invalid/1.jpg"
    product(shared / (hashlib.sha1(url.encode()).hexdigest()[:16] + ".jpg"))
    refs = hat_photos.references(root, root, [dict(entry("", ["CCC"]), url=url),
                                             dict(entry("", ["DDD"]), url=url + "2")])
    assert [r["codes"] for r in refs] == [["AAA"], ["CCC"]]
    assert json.loads((root / "entries.json").read_text()) == rows
    assert len(hat_photos.lookup([refs[0]["path"]], refs)[refs[0]["path"]]) == 2


def test_multisize_vector_match_cannot_confirm_size():
    hats = [{"score": 1.3, "colours": [{"codes": ["ABC-M", "ABC-L"], "own": True, "de": 0}]}]
    assert "尺码" in hat_runtime.decision(draft_context, hats, draft_context.options({}), "ABC-M", True, True)


KIT = """
import json
from PIL import Image, ImageFont
from types import SimpleNamespace
H = SimpleNamespace()
def tile(path, size):
    with Image.open(path) as im:
        return im.copy()
def font(size):
    return ImageFont.load_default()
def save(im, prefix, out):
    path = H.DIR / (prefix + '.jpg')
    im.save(path)
    return path
def cmd_match_json(a):
    assert a.no_stock and len(a.photo) == 1
    print(json.dumps({'photos':[dict(photo=a.photo[0], hats=[], cells=[{'n':1}])]}))
    return 0
"""


@pytest.mark.parametrize("second", [True, False])
def test_real_runtime_mixed_batch_missing_cover_and_wrong_selected_code(tmp_path, second):
    root = tmp_path
    (root / "hatlib.py").write_text("")
    (root / "hat_match.py").write_text(KIT + ("\ndef second_index(): pass\ndef entry_scores(): pass" if second else ""))
    a, b, c = [root / name for name in ("a.jpg", "b.jpg", "screen.jpg")]
    product(a)
    product(b, "brown")
    product(c, "green")
    rows = [entry(a, ["ABC-M"]), entry(a, [], "main"), entry(b, ["DEF-M"], style="HAT2")]
    (root / "entries.json").write_text(json.dumps(rows))
    opts = draft_context.options({"draft_context": {"hat_index": str(root)}})
    opts.update(hat_python=sys.executable, sku_lookup=True)
    cmd = hat_refresh.command(opts, {}, auto=False)
    assert "hat_runtime.py" in cmd[2] and not (root / hat_refresh.STORE).exists()

    def run(*args):
        raw = subprocess.check_output(cmd + list(map(str, args)) + ["--json", "--out", str(root)],
                                      env=dict(os.environ, PYTHONUTF8="1"), cwd=root)
        return json.loads(raw.decode("utf-8"))

    photos = run("match", a, c, "--top", 5, "--no-stock")["photos"]
    assert photos[0]["hats"][0]["colours"][0]["codes"] == ["ABC-M"]
    assert "单品图" in photos[0]["sku_evidence"] and Path(photos[0]["sheet"]).is_file()
    assert photos[1]["photo"] == str(c) and photos[1]["cells"] == [{"n": 1}]
    sheet = run("sheet", f"{b}=ABC-M", f"{b}=DEF-M")
    mismatch, missing = sheet["rows"]
    assert not mismatch["ok"] and "DEF-M" in mismatch["note"]
    assert not missing["ok"] and "缺少" in missing["note"]
