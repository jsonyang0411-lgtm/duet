"""A screenshot of her own table (2026-11-26), the worker's side (tools/claude_relay/draft_context.py ``trimmed_cells``,
``_cell_lines``, ``catalog_prices`` / ``hat_price``, CELLS_RULE, ``pick_photos`` for cells).

An agency sends a screenshot of its own table in a group: one row a hat, each a small listing photo of ours and the
numbers 参考价 / 直播价 / 现货 / 预售, and asks whether price and stock changed.  The hat index MAY give such a picture
``cells``: its small product pictures in reading order, each with its own ranking (``hats``) and, when an exact-photo
check is sure, the hat whose own shop picture it is (``same``).  The worker keeps them with the picture (and in her
photo memory), writes each under the picture in <photo_matches> with its verdict, its hat(s) with codes and the shop's
current price of each on the catalogue's platforms (its 9 折 rounded down to whole 元, the catalogue's sync day), adds
one rule line (only then) on how to answer 「价格 / 库存有没有变化」, and lets 模型比图 pick for a cell that is not sure.
A cell never makes a code usable for a sample order.  An index without the key: everything as before, byte for byte
(compared with the module of the commit before this feature, e99a3e8).

The relay and the PRM service are real (test_prm_worker's), claude a fake (test_prm_platform_worker's), the hat index
test_prm_draft_context_worker's fake hat_match.py with cells added, the model server test_model_pick_worker's fake.
Every name, code, id, price and picture here is made up.

What these cannot prove: how the real index finds and crops the small pictures (that is the index's own work), how the
model reads a screenshot's numbers.
"""

import json
import logging
import os
import re
import subprocess
import textwrap
import time
from pathlib import Path
from types import SimpleNamespace

import pytest

from test_prm_worker import CREATOR, ROOT, bot, run_one, worker, workspace  # noqa: F401
from test_prm_platform_worker import fake_claude, node  # noqa: F401
from test_prm_draft_context_worker import (CODE_A, CODE_B, CODE_C, FAKE_HAT, HOW, SAMPLE_ORDER, STYLE_1,  # noqa: F401
                                           SURE, coded_catalog, hat, hats, her_row, mac, mine_rows, order_rules,
                                           picture_job, prompt_of, text_job)
from test_model_pick_worker import F2, F9, HERS, UNSURE, deepseek, draft_of, jpeg, key_file, picky  # noqa: F401

from platform_fakes import DY_ITEM2, DY_ITEM3, DY_SKU2, DY_SKU2B, DY_SKU3, XHS_SKU

BEFORE = "e99a3e8"                                # the commit before this feature
F9_CODE = "A7269901009A-M"                        # 测试贝雷帽's one colour (not in the catalogue)
SPECIAL_ITEM, SPECIAL_SKU = "3000000000000000177", "3100000000000000277"   # a 【…专属】 listing of CODE_A
SYNCED = float(int(time.time()) - 3600)           # when the catalogue below was synced: an hour ago (the worker says
#                                                   of a part synced more than STALE_HOURS ago that it may have changed)
DAY = time.strftime("%m-%d", time.localtime(SYNCED))

# a cell's own ranking: the index sure of the style (the exact-photo check does not say) / not sure
CELL_SURE = [hat(STYLE_1, "测试药盒帽", 1.24, ("驼色", CODE_A, 3.0), ("深棕", CODE_B, 11.0)),
             hat(F9, "测试贝雷帽", 1.06, ("黑色", F9_CODE, 9.0))]
CELL_CLOSE = [hat(F2, "测试渔夫帽", 1.17, ("粉色", CODE_C, 6.0)), hat(F9, "测试贝雷帽", 1.165, ("黑色", F9_CODE, 9.0))]
WHOLE = [hat("ACE7CN202699010005", "测试帽", 0.91, ("黑色", "A7269901005A-M", 30.0))]   # the screenshot itself: low

CELLS_HELPER = textwrap.dedent('''\
    def cells_of(name, answers, out):
        import shutil
        spec = answers.get("cells", {}).get(name)
        if spec is None:
            return {}
        made = []
        for i, cell in enumerate(spec):
            cell = dict(cell)
            src = cell.pop("crop_src", None)
            if src:
                crop = os.path.join(out, "crop-%d-%d.jpg" % (len(os.listdir(out)), i))
                shutil.copyfile(src, crop)
                cell["crop"] = crop
            made.append(cell)
        return {"cells": made}
''')
PHOTO_LINE = '        {"photo": p, "hats": answers["match"][os.path.basename(p)], "sheet": None, "error": None}\n'
FAKE_HAT_CELLS = FAKE_HAT.replace("args = sys.argv[1:]\n", CELLS_HELPER + "args = sys.argv[1:]\n", 1).replace(
    PHOTO_LINE, '        dict({"photo": p, "hats": answers["match"][os.path.basename(p)], "sheet": None, "error": None},\n'
                '             **cells_of(os.path.basename(p), answers, out))\n', 1)
assert FAKE_HAT_CELLS.count("cells_of(") == 2           # (both changes of the sibling's fake took)


def priced_catalog() -> dict:
    """test_prm_draft_context_worker's catalogue with made-up prices: CODE_A / CODE_B 239.00 on the 抖店 (and CODE_A at
    229.00 on 小红书, and in a 【…专属】 listing at 215.00), CODE_C 319.00."""
    c = coded_catalog()
    c["synced_at"] = SYNCED
    dy = c["platforms"]["dy"]["items"]
    dy[1]["price"] = "239.00"
    for sku in dy[1]["skus"]:
        sku["price"] = "239.00"
    dy[2]["price"], dy[2]["skus"][0]["price"] = "319.00", "319.00"
    dy.append({"id": SPECIAL_ITEM, "title": "【小美专属】测试药盒帽", "price": "215.00",
               "skus": [{"id": SPECIAL_SKU, "name": "驼色", "price": "215.00", "code": CODE_A}]})
    xhs = c["platforms"]["xhs"]["items"][0]
    xhs["title"], xhs["price"] = "测试药盒帽", "229.00"
    xhs["skus"][0].update(name="驼色", price="229.00", code=CODE_A)
    return c


@pytest.fixture
def cells(mac, tmp_path):  # noqa: F811
    """``mac`` with an index that gives a screenshot's ``cells`` (answers ``cells={name: [cell …]}``, a cell's
    ``crop_src`` copied into the --out folder as its crop) and the priced catalogue."""
    (mac.hats.dir / "hat_match.py").write_text(FAKE_HAT_CELLS, encoding="utf-8")
    (mac.workspace / "kb" / "products.json").write_text(json.dumps(priced_catalog(), ensure_ascii=False),
                                                        encoding="utf-8")
    folder = tmp_path / "crops"
    folder.mkdir()

    def crop(n: int, body: bytes = b"\xff\xd8\xff crop") -> str:
        path = folder / f"crop-src-{n}.jpg"
        path.write_bytes(body)
        return str(path)

    return SimpleNamespace(crop=crop)


def two_cells(cells):
    """The screenshot's two small pictures: the first named by the exact-photo check, the second not sure."""
    return [{"n": 1, "box": [12, 40, 72, 120], "crop_src": cells.crop(1), "hats": CELL_SURE,
             "same": {"family": STYLE_1, "score": 0.97}},
            {"n": 2, "box": [12, 130, 72, 210], "crop_src": cells.crop(2), "hats": CELL_CLOSE, "same": None}]


def rows(prompt) -> list:
    """The <photo_matches> block's own lines (the rule lines before it name the tag too)."""
    start = prompt.index("<photo_matches>\n") + len("<photo_matches>\n")
    return prompt[start:prompt.index("\n</photo_matches>", start)].split("\n")


def price(*parts) -> str:
    return "；".join(parts) + f"（商品目录 {DAY} 同步的）"


A_PRICE = price("抖店 239.00 元（9 折取整到元 215 元）", "小红书 229.00 元（9 折取整到元 206 元）")
C_PRICE = price("抖店 319.00 元（9 折取整到元 287 元）")


# ── the block ─────────────────────────────────────────────────────────────────────────────────────────────────

def test_a_screenshot_is_written_cell_by_cell_with_the_shops_current_prices(worker, bot, mac, cells):  # noqa: F811
    """Her screenshot of two rows: the picture says it is a screenshot with 2 small pictures, which shop's price hers
    is compared with (she is a 抖音 creator: the 抖店's), then each small picture in reading order: the first one
    sure by the exact-photo check (its hat, its codes, the 抖店 and 小红书 prices, each one's 9 折 rounded down, the
    catalogue's day; the 【…专属】 listing's price never said), the second one not sure (its best two hats each with its
    price, one not in the catalogue said so, 「没认准」); that none of it is for a sample order.  The rule line comes
    after the others, once."""
    mac.node.rules([mine_rows(her_row())])
    mac.hats.answers(match={"图片-1.jpg": WHOLE}, cells={"图片-1.jpg": two_cells(cells)})
    job_id = picture_job(bot, mac, text="[11:05] 麻烦对下这两款的价和货 [图片]")
    run_one(worker, bot, mac.settings)
    prompt = prompt_of(mac)
    dc = worker.draft_context
    assert rows(prompt)[1:] == [
        f"图片-1.jpg（这次发的，inbox/job-{job_id}/图片-1.jpg）：是一张截图，里面有 2 张商品小图（整张图本身对不上哪一款，"
        "下面从上到下、从左到右一张一张对）",
        "  比价：她是抖音的达人，用抖店的价",
        "  第 1 张小图：有把握（和店里这一款自己的商品图是同一张）",
        f"    认准了：款 {STYLE_1}「测试药盒帽」分数 1.240：驼色 {CODE_A}（色差 3；抖店 商品 {DY_ITEM2} SKU {DY_SKU2}、"
        f"抖店 商品 {SPECIAL_ITEM} SKU {SPECIAL_SKU}）；深棕 {CODE_B}（色差 11；抖店 商品 {DY_ITEM2} SKU {DY_SKU2B}）",
        f"    店里现在的价格：{A_PRICE}",
        "  第 2 张小图：没把握（最像的两款分数差不多）",
        f"    1. 款 {F2}「测试渔夫帽」分数 1.170：粉色 {CODE_C}（色差 6；抖店 商品 {DY_ITEM3} SKU {DY_SKU3}）",
        f"       店里现在的价格：{C_PRICE}",
        f"    2. 款 {F9}「测试贝雷帽」分数 1.165：黑色 {F9_CODE}（色差 9；店里目录没有）",
        f"       店里现在的价格：{dc.NO_PRICE}",
        dc.CELL_UNSURE,
        dc.CELLS_NO_ORDER]
    assert prompt.count(dc.CELLS_RULE) == 1
    order = [prompt.index(r) for r in (dc.ORDER_RULE, dc.CELLS_RULE, "<photo_matches>\n", "<sample_status>\n")]
    assert order == sorted(order)
    assert "215.00" not in prompt and XHS_SKU not in prompt   # (the 专属 listing: never its price; two SKUs a colour)
    [match] = mac.hats.calls()
    assert match["args"][match["args"].index("--top") + 1] == "8"
    assert len(bot.prm.store.packets()) == 1                                  # the draft as ever


def test_an_old_catalogue_is_said_under_every_price_of_the_block(worker, bot, mac, cells):  # noqa: F811
    """The nightly sync did not run for three days: the block the draft gets says so after each price (the job's own
    clock is what the builder compares with), and the rule line sends such a row to a person."""
    old = priced_catalog()
    old["synced_at"] = SYNCED - 3 * 86400
    for part in old["platforms"].values():
        part.pop("synced_at", None)
    (mac.workspace / "kb" / "products.json").write_text(json.dumps(old, ensure_ascii=False), encoding="utf-8")
    mac.node.rules([mine_rows(her_row())])
    mac.hats.answers(match={"图片-1.jpg": WHOLE}, cells={"图片-1.jpg": two_cells(cells)})
    picture_job(bot, mac, text="[11:05] 麻烦对下这两款的价和货 [图片]")
    run_one(worker, bot, mac.settings)
    prompt = prompt_of(mac)
    day = time.strftime("%m-%d", time.localtime(SYNCED - 3 * 86400))
    said = [r for r in rows(prompt) if "店里现在的价格：" in r]
    assert said[0] == ("    店里现在的价格：抖店 239.00 元（9 折取整到元 215 元）；小红书 229.00 元（9 折取整到元 206 元）"
                       f"（商品目录 {day} 同步的，已经 3 天没同步，可能已经变了）")
    assert said[1].endswith(f"（商品目录 {day} 同步的，已经 3 天没同步，可能已经变了）")
    assert "可能已经变了" in worker.draft_context.CELLS_RULE and prompt.count(worker.draft_context.CELLS_RULE) == 1


def test_the_prices_are_the_catalogues_with_its_day_and_say_when_there_is_none(worker):  # noqa: F811
    """``hat_price`` straight: one price a platform, several, a part whose last sync failed (its own day, said), a
    product's price when its SKU has none, a SKU not on sale only when nothing else is, no catalogue, no code, codes the
    catalogue does not list; ``live_price`` rounds the 9 折 down to whole 元."""
    dc = worker.draft_context
    assert [dc.live_price(p) for p in ("239.00", "319", "99.90", "100", "1", "0", "-5", "abc", "", None)] == [
        215, 287, 89, 90, 0, None, None, None, None, None]
    prices = dc.catalog_prices(priced_catalog())
    assert prices["have"] and prices["days"] == {"dy": (SYNCED, True), "xhs": (SYNCED, True)}
    assert dc.hat_price([CODE_A], prices) == A_PRICE
    assert dc.hat_price([CODE_C.lower(), CODE_C], prices) == C_PRICE                   # (each code once, any case)
    assert dc.hat_price([F9_CODE], prices) == dc.NO_PRICE
    assert dc.hat_price([], prices) == dc.NO_CODES
    assert dc.hat_price([CODE_A], dc.catalog_prices(None)) == dc.hat_price([CODE_A], None) == dc.NO_CATALOGUE
    c = priced_catalog()
    c["platforms"]["dy"]["items"][1]["skus"][1]["price"] = "259.00"                    # (CODE_B dearer)
    c["platforms"]["xhs"].update(ok=False, synced_at=SYNCED - 5 * 86400)                # (小红书's last sync failed)
    old = time.strftime("%m-%d", time.localtime(SYNCED - 5 * 86400))
    assert dc.hat_price([CODE_A, CODE_B], dc.catalog_prices(c)) == (
        f"抖店有 2 个价：239.00 元、259.00 元（239.00 元的 9 折取整到元 215 元、259.00 元的 9 折取整到元 233 元）"
        f"（商品目录 {DAY} 同步的）；小红书 229.00 元（9 折取整到元 206 元）（商品目录这部分上次没同步成功，这是 {old} "
        "同步的，可能已经变了）")
    c = priced_catalog()
    c["platforms"]["dy"]["items"][2]["skus"][0]["price"] = ""                          # (the product's price stands)
    del c["platforms"]["xhs"]
    for item in c["platforms"]["dy"]["items"][1:3]:
        item["skus"] = [dict(s, on_sale=False) if s.get("code") == CODE_A else s for s in item["skus"]]
    prices = dc.catalog_prices(c)
    assert dc.hat_price([CODE_C], prices) == C_PRICE
    assert dc.hat_price([CODE_A], prices) == (f"抖店有 2 个价：239.00 元、215.00 元（239.00 元的 9 折取整到元 215 元、"
                                             f"215.00 元的 9 折取整到元 193 元；只有专属链接或不在售的）（商品目录 {DAY} 同步的）")
    c["platforms"]["dy"]["items"][1]["skus"][0]["price"] = c["platforms"]["dy"]["items"][1]["price"] = ""
    c["platforms"]["dy"]["items"][3]["skus"][0]["price"] = c["platforms"]["dy"]["items"][3]["price"] = ""
    del c["synced_at"]
    assert dc.hat_price([CODE_A], dc.catalog_prices(c)) == "抖店目录里没写价（商品目录哪天同步的不知道）"
    assert dc.hat_price([CODE_A], dc.catalog_prices(c, now=SYNCED)) == (
        "抖店目录里没写价（商品目录哪天同步的不知道，可能已经变了）")
    # a catalogue the job's clock finds old (the nightly sync did not run): said, so that no row is answered from it
    fresh = dc.catalog_prices(priced_catalog(), now=SYNCED + dc.STALE_HOURS * 3600)
    assert fresh["now"] == SYNCED + dc.STALE_HOURS * 3600 and dc.hat_price([CODE_C], fresh) == C_PRICE
    stale = dc.catalog_prices(priced_catalog(), now=SYNCED + 3 * 86400 + 60)
    assert dc.hat_price([CODE_C], stale) == (
        f"抖店 319.00 元（9 折取整到元 287 元）（商品目录 {DAY} 同步的，已经 3 天没同步，可能已经变了）")
    c = priced_catalog()
    c["platforms"]["xhs"].update(ok=False)                                             # (a failed sync says so, old or not)
    assert dc.hat_price([CODE_A], dc.catalog_prices(c, now=SYNCED + 3 * 86400 + 60)) == (
        f"抖店 239.00 元（9 折取整到元 215 元）（商品目录 {DAY} 同步的，已经 3 天没同步，可能已经变了）；"
        f"小红书 229.00 元（9 折取整到元 206 元）（商品目录这部分上次没同步成功，这是 {DAY} 同步的，可能已经变了）")
    assert [dc.catalog_prices(priced_catalog(), now=bad)["now"] for bad in (None, True, 0, -5, "1")] == [None] * 5
    assert "可能已经变了" in dc.CELLS_RULE
    assert [dc.her_shop(a) for a in ([("DY", "x1")], [("XHS", "x2")], [("DY", "x1"), ("XHS", "x2")], [])] == [
        "dy", "xhs", "both", ""]


def test_the_exact_photo_check_makes_a_cell_sure_whatever_its_scores(worker, mac, tmp_path):  # noqa: F811
    """``same`` names the hat: sure, even when its own ranking is close (that ranking's best is another hat); a hat
    ``same`` names that its ranking does not hold is found in the index's entries.json (its name and SKU codes); a
    ``same`` without a score from 0 to 1 counts as none (the usual score / margin rule then)."""
    dc = worker.draft_context
    opts = {**dc.options({"draft_context": {"hat_index": str(mac.hats.dir)}})}
    prices = dc.catalog_prices(priced_catalog())
    close = [hat(F9, "测试贝雷帽", 1.18, ("黑色", F9_CODE, 9.0)), *CELL_SURE[:1]]
    [cell] = dc.trimmed_cells([{"n": 1, "crop": "", "hats": close, "same": {"family": STYLE_1, "score": 0.9}}])
    assert dc.verdict(cell["hats"], opts).startswith("没把握") and dc.cell_verdict(cell, opts) == dc.CELL_SAME
    lines = dc._cell_lines(cell, {}, opts, prices, False)
    assert lines[1].startswith(f"    认准了：款 {STYLE_1}「测试药盒帽」") and lines[2] == f"    店里现在的价格：{A_PRICE}"
    (mac.hats.dir / "entries.json").write_text(json.dumps([
        {"kind": "main", "style": F2, "name": "测试渔夫帽", "codes": [], "path": "/x/images/a.jpg"},
        {"kind": "sku", "style": F2, "name": "测试渔夫帽", "codes": [CODE_C], "path": "/x/images/b.jpg"}],
        ensure_ascii=False), encoding="utf-8")
    [named] = dc.trimmed_cells([{"hats": close, "same": {"family": F2, "score": 1}}])
    assert dc._cell_lines(named, {}, opts, prices, False) == [
        f"  第 1 张小图：{dc.CELL_SAME}", f"    认准了：款 {F2}「测试渔夫帽」", f"    店里现在的价格：{C_PRICE}"]
    for bad in ({"family": STYLE_1}, {"family": STYLE_1, "score": 1.5}, {"family": STYLE_1, "score": True},
                {"family": "", "score": 0.9}, {"score": 0.9}, "ACE7", None):
        [plain] = dc.trimmed_cells([{"hats": close, "same": bad}])
        assert plain["same"] is None and dc.cell_verdict(plain, opts) == "没把握（最像的两款分数差不多）", bad
    # numbers: the index's when they go up, else the places; at most six cells; a cell that is no dict left out
    assert [c["n"] for c in dc.trimmed_cells([{"n": 2}, {"n": 5}, "x", {"n": 7}])] == [2, 5, 7]
    assert [c["n"] for c in dc.trimmed_cells([{"n": 2}, {"n": 2}, {"n": True}])] == [1, 2, 3]
    assert len(dc.trimmed_cells([{"n": n} for n in range(1, 10)])) == dc.MAX_CELLS
    assert dc.trimmed_cells(None) == dc.trimmed_cells("cells") == []


def test_a_crop_is_kept_only_from_the_out_folder(worker, tmp_path):  # noqa: F811
    """A crop is only a picture file inside the folder the index was told to write into (``--out``): another folder,
    a path that climbs out of it, a file not there, not a picture, not text: none (nothing ever opens it)."""
    dc = worker.draft_context
    sheets = tmp_path / "home" / "sheets"
    sheets.mkdir(parents=True)
    (sheets / "c1.jpg").write_bytes(b"x")
    (sheets / "c2.txt").write_bytes(b"x")
    (tmp_path / "elsewhere.jpg").write_bytes(b"x")
    assert dc._crop_of(str(sheets / "c1.jpg"), sheets) == str((sheets / "c1.jpg").resolve())
    for bad in (str(tmp_path / "elsewhere.jpg"), str(sheets / ".." / ".." / "elsewhere.jpg"), str(sheets / "none.jpg"),
                str(sheets / "c2.txt"), 7, None, "", "c1.jpg"):
        assert dc._crop_of(bad, sheets) == "", bad
    assert dc._crop_of(str(sheets / "c1.jpg"), None) == ""


# ── the rule line, and nothing changed without cells ─────────────────────────────────────────────────────────

def test_the_rule_line_comes_only_with_a_screenshots_small_pictures(worker, bot, mac, cells):  # noqa: F811
    """A picture without cells: no rule line, no 「比价」, no price; with them (this job's, or remembered from an earlier
    one): the rule line once."""
    dc = worker.draft_context
    mac.node.rules([mine_rows(her_row())])
    mac.hats.answers(match={"图片-1.jpg": SURE, "图片-2.jpg": WHOLE}, cells={"图片-2.jpg": two_cells(cells)})
    picture_job(bot, mac)
    run_one(worker, bot, mac.settings)
    plain = prompt_of(mac)
    assert dc.CELLS_RULE not in plain and "比价：" not in plain and "店里现在的价格" not in plain
    picture_job(bot, mac, name="图片-2.jpg", body=b"\xff\xd8\xff picture two", text="[11:06] 这两款有变化吗")
    run_one(worker, bot, mac.settings)
    assert prompt_of(mac).count(dc.CELLS_RULE) == 1
    text_job(bot, mac, text="[11:07] 在吗")                                  # (remembered: still shown, still the rule)
    run_one(worker, bot, mac.settings)
    assert prompt_of(mac).count(dc.CELLS_RULE) == 1 and "第 2 张小图" in prompt_of(mac)
    assert dc.context_text({"ok": False, "why": "x"}, {"ok": True, "photos": []}, {}).count(dc.CELLS_RULE) == 0


def original_module(tmp_path):
    """tools/claude_relay/draft_context.py as it was before this feature (BEFORE), loaded on its own; skipped without
    git or that commit."""
    try:
        run = subprocess.run(["git", "-C", str(ROOT), "show", f"{BEFORE}:tools/claude_relay/draft_context.py"],
                             capture_output=True, timeout=30)
    except (OSError, subprocess.TimeoutExpired):
        pytest.skip("no git here")
    if run.returncode != 0:
        pytest.skip("the commit before the screenshot's cells is not in this repository")
    path = tmp_path / "draft_context_before_cells.py"
    path.write_bytes(run.stdout)
    import importlib.util
    spec = importlib.util.spec_from_file_location("draft_context_before_cells", path)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


def _normal(text: str) -> str:
    """A job's own number, the clock, how long a command ran and the preview's own temp file out of a prompt or a draft
    (two runs of the same job)."""
    text = re.sub(r"对图单-\d+", "对图单-N", re.sub(r"job-\d+", "job-N", text))
    text = re.sub(r"webot-jst-[A-Za-z0-9_]+\.json", "webot-jst-X.json", text)
    text = re.sub(r'"(previewed_at|seconds)": [0-9.]+', r'"\1": T', text)
    return re.sub(r"\d{2}-\d{2} \d{2}:\d{2}", "MM-DD HH:MM", text)


def test_without_the_key_the_prompt_the_block_and_the_draft_are_as_before(worker, bot, mac, cells, tmp_path,  # noqa: F811
                                                                         monkeypatch):
    """An index that sends no ``cells`` (or an empty list): the same picture job with a sample order gives the same
    prompt, <photo_matches>, draft, preview and photo memory as the module before this feature (BEFORE) does, but the
    job's own number; and the module's texts, blocks and kept rankings are that module's for the same inputs, with
    模型比图 on and off."""
    old, dc = original_module(tmp_path), worker.draft_context
    mac.node.rules([mine_rows(her_row()), *order_rules_list(mac)])
    mac.claude.answers(message_kind="money", reply_draft="寄样单建好啦：{寄样单号}", platform_action=SAMPLE_ORDER)
    memory = mac.home / "platform" / "draft-context" / "photos" / f"party-{mac.party['id']}.json"
    seen = {}
    for label, module, extra in (("new, no key", dc, {}), ("new, an empty list", dc, {"cells": {"图片-1.jpg": []}}),
                                 ("before", old, {})):
        for m in (dc, old):
            m._SEEN.clear()
            m.READER.mine, m.READER.orders = {}, {}
        if memory.exists():
            memory.unlink()
        monkeypatch.setattr(worker, "draft_context", module)
        mac.hats.answers(match={"图片-1.jpg": SURE}, **extra)
        before = len(bot.prm.store.packets())
        job_id = picture_job(bot, mac)
        run_one(worker, bot, mac.settings)
        assert len(bot.prm.store.packets()) == before + 1, label
        packet = bot.prm.store.packets()[0]                                 # (the newest first)
        kept = json.loads(memory.read_text(encoding="utf-8"))
        for entry in kept["photos"]:
            entry.pop("at"), entry.pop("job"), entry.pop("rel")
        seen[label] = (_normal(prompt_of(mac)), _normal(json.dumps(draft_of(bot, job_id), ensure_ascii=False)),
                       _normal(json.dumps(packet["platform"]["preview"], ensure_ascii=False)), kept)
    assert seen["new, no key"] == seen["before"] and seen["new, an empty list"] == seen["before"]
    assert "<photo_matches>" in seen["before"][0] and dc.CELLS_RULE not in seen["before"][0]
    assert '"verdict": "ready"' in seen["before"][2]                        # (the gate ran: a sheet, a ready order)
    for name in ("SAMPLE_RULE", "PHOTO_RULE", "STOCK_RULE", "ORDER_RULE", "PICK_RULE"):
        assert getattr(old, name) == getattr(dc, name), name
    opts = dc.options({})
    pick = {"k": 10, "picks": [{"family": F2, "name": "测试渔夫帽", "rank": 3}] * 2, "at": 1}
    entries = [{"sha256": "1" * 64, "rel": "inbox/job-5/图片-1.jpg", "name": "图片-1.jpg", "job": 5, "at": time.time(),
                "now": True, "hats": dc.trimmed(UNSURE), "verdict": dc.verdict(dc.trimmed(UNSURE), opts), "error": "",
                "pick": pick},
               {"sha256": "2" * 64, "rel": "inbox/job-4/图片-2.jpg", "name": "图片-2.jpg", "job": 4,
                "at": time.time() - 60, "now": False, "hats": old.trimmed(SURE), "verdict": dc.SURE, "error": ""}]
    photos = {"ok": True, "photos": entries}
    codes = dc.catalog_codes(priced_catalog())
    samples = {"ok": True, "orders": [], "at": time.time(), "listed": True}
    for picking in (False, True):
        assert dc.photo_block(photos, codes, opts, picking=picking) == old.photo_block(photos, codes, old.options({}),
                                                                                         picking=picking)
        assert dc.context_text(samples, photos, codes, opts, confirmed=[CODE_B], picking=picking) == old.context_text(
            samples, photos, codes, old.options({}), confirmed=[CODE_B], picking=picking)
        # (the prices and her shop passed in change nothing without cells)
        assert dc.context_text(samples, photos, codes, opts, picking=picking, prices=dc.catalog_prices(priced_catalog()),
                               shop="dy") == old.context_text(samples, photos, codes, old.options({}), picking=picking)
    assert dc.trimmed(UNSURE, 10) == old.trimmed(UNSURE, 10)


def order_rules_list(mac):  # noqa: F811
    """order_rules' 聚水潭 answers for a sample order's preview, as a list (the listing is given apart)."""
    from platform_fakes import jst_done, jst_preview, rule
    return [rule(["sample-create"], jst_preview(), execute=False), rule(["sample-create"], jst_done(), execute=True)]


# ── the photo memory ──────────────────────────────────────────────────────────────────────────────────────────

def test_the_photo_memory_keeps_the_cells_and_a_later_job_still_shows_them(worker, bot, mac, cells):  # noqa: F811
    """The screenshot's cells go into her photo memory with it; a later job without the picture (a new worker process:
    the memory file alone) still shows them, under 「这次看不到原图」, with the prices; the same screenshot again is not
    matched again and shows them as before."""
    dc = worker.draft_context
    mac.node.rules([mine_rows(her_row())])
    mac.hats.answers(match={"图片-1.jpg": WHOLE}, cells={"图片-1.jpg": two_cells(cells)})
    picture_job(bot, mac)
    run_one(worker, bot, mac.settings)
    first = rows(prompt_of(mac))
    memory = json.loads((mac.home / "platform" / "draft-context" / "photos" / f"party-{mac.party['id']}.json")
                        .read_text(encoding="utf-8"))
    [kept] = memory["photos"]
    assert [c["n"] for c in kept["cells"]] == [1, 2] and kept["cells"][0]["same"] == {"family": STYLE_1, "score": 0.97}
    assert kept["cells"][1]["hats"][0]["family"] == F2 and kept["cells"][0]["box"] == [12, 40, 72, 120]
    sheets = (mac.home / "platform" / "draft-context" / "sheets").resolve()
    assert all(Path(c["crop"]).parent == sheets and Path(c["crop"]).is_file() for c in kept["cells"])
    picture_job(bot, mac, text="[11:06] 再看下")
    run_one(worker, bot, mac.settings)
    assert len(mac.hats.calls()) == 1 and rows(prompt_of(mac))[2:] == first[2:]
    dc._SEEN.clear()
    text_job(bot, mac, text="[11:07] 有变化吗")
    run_one(worker, bot, mac.settings)
    later = rows(prompt_of(mac))
    assert later[1].startswith("图片-1.jpg（她 ") and "这次看不到原图）：是一张截图，里面有 2 张商品小图" in later[1]
    assert later[2:] == first[2:] and len(mac.hats.calls()) == 1
    assert prompt_of(mac).count(dc.CELLS_RULE) == 1


# ── 模型比图 for a cell ──────────────────────────────────────────────────────────────────────────────────────

def test_an_unsure_cell_without_the_model_pick_says_it_is_not_sure(worker, bot, mac, cells, deepseek, monkeypatch):  # noqa: F811
    """模型比图 off: nothing is asked of the model (its fake server is there), the cell says 「没认准」, the index runs
    with ``--top 8``."""
    monkeypatch.setattr(worker.draft_context, "PICK_URL", deepseek.url)
    mac.node.rules([mine_rows(her_row())])
    spec = two_cells(cells)
    spec[1]["hats"] = UNSURE
    mac.hats.answers(match={"图片-1.jpg": WHOLE}, cells={"图片-1.jpg": spec})
    picture_job(bot, mac)
    run_one(worker, bot, mac.settings)
    assert deepseek.requests == [] and worker.draft_context.CELL_UNSURE in rows(prompt_of(mac))
    assert not any("模型比图" in r for r in rows(prompt_of(mac)))


def test_an_unsure_cell_is_shown_to_the_model_as_her_picture_with_its_own_hats(worker, bot, mac, cells, picky):  # noqa: F811
    """模型比图 on: the cell that is not sure is asked twice, its crop as her picture (not enlarged), its own ten hats as
    the candidates; the screenshot's own ranking and the cell the exact-photo check named are never asked.  Both pick
    the same hat: the pick's line under the cell, 「认准了（模型比图…只拿来对价格）」 and that hat's price; the pick is
    remembered with the cell."""
    dc = worker.draft_context
    mac.node.rules([mine_rows(her_row())])
    spec = two_cells(cells)
    spec[0]["crop_src"] = cells.crop(1, jpeg(HERS[1], (60, 80)))
    spec[1].update(crop_src=cells.crop(2, jpeg(HERS[2], (60, 80))), hats=UNSURE)
    mac.hats.answers(match={"图片-1.jpg": UNSURE}, cells={"图片-1.jpg": spec})   # (the screenshot itself: not sure)
    picky.server.picks = [F2]
    picture_job(bot, mac, body=jpeg(HERS[0], (600, 800)))
    run_one(worker, bot, picky.settings)
    first, second = picky.server.requests
    assert {r["her"] for r in picky.server.requests} == {2}                  # (only the unsure cell's crop)
    assert first["sizes"][0] == (60, 80) and len(first["sizes"]) == 11
    assert sorted(f for f, _ in first["order"]) == sorted(f for f, _ in second["order"]) and first["order"] != second["order"]
    lines = rows(prompt_of(mac))
    at = lines.index("  第 2 张小图：没把握（最像的两款分数差不多）")
    assert lines[at + 5] == (f"    模型比图（把这张小图和最像的 10 款的图放在一起比）：两次都选了款 {F2}「测试渔夫帽」（图库里排第 3，"
                             f"只是第一猜测）：粉色 {CODE_C}（色差 5；抖店 商品 {DY_ITEM3} SKU {DY_SKU3}）")
    assert lines[at + 6:at + 8] == [f"{dc.CELL_PICKED}款 {F2}「测试渔夫帽」", f"    店里现在的价格：{C_PRICE}"]
    assert dc.CELL_UNSURE not in lines and not any("模型比图" in r for r in lines[:at])
    memory = json.loads((mac.home / "platform" / "draft-context" / "photos" / f"party-{mac.party['id']}.json")
                        .read_text(encoding="utf-8"))
    assert memory["photos"][0]["cells"][1]["pick"]["picks"][0]["family"] == F2 and "pick" not in memory["photos"][0]
    text_job(bot, mac, text="[11:07] 有变化吗")                              # (remembered: never asked again)
    run_one(worker, bot, picky.settings)
    assert len(picky.server.requests) == 2 and f"{dc.CELL_PICKED}款 {F2}「测试渔夫帽」" in rows(prompt_of(mac))


def test_the_cells_count_against_the_jobs_limit_and_a_crop_from_elsewhere_is_never_sent(worker, bot, mac, cells,  # noqa: F811
                                                                                      picky, tmp_path, caplog):
    """One job: a screenshot of four unsure cells (one of them with a crop outside the --out folder: never sent) and two
    unsure pictures: PICK_MAX picks in all, the cells first (in the pictures' order), the last picture left for a later
    job; the log says the count with the small pictures.  Two different answers for a cell: listed, 「没认准」."""
    dc = worker.draft_context
    mac.node.rules([mine_rows(her_row())])
    elsewhere = tmp_path / "elsewhere.jpg"
    elsewhere.write_bytes(jpeg(HERS[6], (60, 80)))
    spec = [{"n": n, "hats": UNSURE, "same": None, "crop_src": cells.crop(n, jpeg(HERS[n], (60, 80)))} for n in (1, 2, 3)]
    spec.append({"n": 4, "hats": UNSURE, "same": None, "crop": str(elsewhere)})
    names = ["图片-1.jpg", "图片-2.jpg", "图片-3.jpg"]
    mac.hats.answers(match={n: UNSURE for n in names}, cells={names[0]: spec})
    picky.server.picks = [F2, F9] * dc.PICK_MAX                              # (each one's two requests disagree)
    folder = mac.workspace.parent / "sent-cells"
    folder.mkdir()
    files = []
    for n, (name, colour) in enumerate(zip(names, (0, 4, 5))):
        path = folder / name
        path.write_bytes(jpeg(HERS[colour]))
        files.append((name, str(path), path.stat().st_size))
    meta = bot.prm._reply_meta({"party_id": mac.party["id"], "deal_id": mac.deal["id"], "name": "小美"})
    _, job_id = bot.relay.submit(CREATOR, CREATOR, "[11:05] 这几款", kind="prm", files=tuple(files), meta=meta, fresh=True)
    with caplog.at_level(logging.INFO, logger="claude_relay.worker"):
        run_one(worker, bot, picky.settings)
    assert len(picky.server.requests) == 2 * dc.PICK_MAX
    assert sorted({r["her"] for r in picky.server.requests}) == [1, 2, 3, 4]   # (3 cells, then the 2nd picture)
    assert (f"draft context: job {job_id}: 5 pictures (or small pictures of a screenshot) the index is not sure of, "
            f"模型比图 for the first {dc.PICK_MAX}") in caplog.text
    assert caplog.text.count("模型比图 of a small picture of a screenshot (10 candidates): two different answers") == 3
    lines = rows(prompt_of(mac))
    assert lines.count(dc.CELL_UNSURE) == 4 and sum("两次选的不一样" in r for r in lines) == 4   # (3 cells + the picture)
    memory = json.loads((mac.home / "platform" / "draft-context" / "photos" / f"party-{mac.party['id']}.json")
                        .read_text(encoding="utf-8"))
    [shot] = [p for p in memory["photos"] if p["name"] == names[0]]
    assert shot["cells"][3]["crop"] == "" and "pick" not in shot["cells"][3]


# ── a cell is information, never a sample order ───────────────────────────────────────────────────────────────

def test_a_cell_never_makes_a_code_usable_for_a_sample_order(worker, bot, mac, cells):  # noqa: F811
    """The draft's sample order names CODE_A, which only a small picture of her screenshot shows (named by the exact
    photo check): the preview is held as for a hat with no picture behind it; the block says the small pictures are not
    for a sample order."""
    order_rules(mac, rows=[her_row(status="INIT")])                          # (no earlier order shipped to her)
    mac.hats.answers(match={"图片-1.jpg": WHOLE}, cells={"图片-1.jpg": two_cells(cells)})
    mac.claude.answers(message_kind="money", reply_draft="寄样单建好啦", platform_action=SAMPLE_ORDER)   # (CODE_A)
    picture_job(bot, mac)
    run_one(worker, bot, mac.settings)
    assert worker.draft_context.CELLS_NO_ORDER in rows(prompt_of(mac))
    [packet] = bot.prm.store.packets()
    preview = packet["platform"]["preview"]
    assert preview["verdict"] == "blocked" and packet["meta"]["photo_held"] == [CODE_A]
    assert preview["problems"] == [f"{CODE_A}（均码黑色）这顶没有照片对过，先核对再建；{HOW}"]
    assert bot.prm.decide(packet["id"], "execute")["ok"] is False


def test_a_screenshot_in_a_record_the_boss_wrote_is_shown_but_never_hers(worker, mac, tmp_path):  # noqa: F811
    """A 聊天记录's screenshot the boss wrote: its cells are written (the prices too), its last line is the record's
    (not hers), and a pick is never asked for its cells."""
    dc = worker.draft_context
    opts = dc.options({})
    entry = {"sha256": "3" * 64, "rel": "inbox/job-6/聊天记录图-2-a1b2c3.jpg", "name": "聊天记录图-2-a1b2c3.jpg", "job": 6,
             "at": time.time(), "now": True, "hats": dc.trimmed(WHOLE), "verdict": dc.verdict(dc.trimmed(WHOLE), opts),
             "error": "", "record": {"place": "2", "who": "老板", "by": "老板", "at": ""},
             "cells": dc.trimmed_cells([{"hats": CELL_SURE, "same": None}])}
    text = dc.photo_block({"photos": [entry]}, {}, opts, prices=dc.catalog_prices(priced_catalog()), shop="")
    assert f"  比价：{dc.SHOP_SAY['']}" in text and f"    店里现在的价格：{A_PRICE}" in text
    assert text.rstrip().split("\n")[-2] == "  这张图不能用来建寄样单（是聊天记录里老板发的，不是她的图）：只用来认是哪一款"
    assert dc.pick_photos([entry], {"host": "api.deepseek.com", "model": "m", "key": "k"}, opts, tmp_path, 6) == 0


# ── Python 3.9 ────────────────────────────────────────────────────────────────────────────────────────────────

def test_the_cells_run_on_the_macs_system_python(tmp_path):
    """tools/claude_relay/draft_context.py with macOS's /usr/bin/python3 (3.9, ``-I``): the cells kept (a crop only
    from the --out folder), the prices and their 9 折, the block and the rule line, the photo memory keeping them."""
    python = "/usr/bin/python3"
    if not os.path.exists(python):
        pytest.skip("no system python3")
    script = tmp_path / "smoke.py"
    script.write_text(textwrap.dedent(f"""\
        import importlib.util, json, sys, time
        from pathlib import Path
        spec = importlib.util.spec_from_file_location("dc", {str(ROOT / 'tools/claude_relay/draft_context.py')!r})
        dc = importlib.util.module_from_spec(spec); spec.loader.exec_module(dc)
        home, ws = Path(sys.argv[1]) / "home", Path(sys.argv[1]) / "ws"
        sheets = dc.folder(home) / "sheets"; sheets.mkdir(parents=True)
        (sheets / "c.jpg").write_bytes(b"x"); (ws / "inbox" / "job-1").mkdir(parents=True)
        (ws / "inbox" / "job-1" / "a.jpg").write_bytes(b"y")
        hat = {{"family": "F1", "name": "N1", "score": 1.2, "colours": [{{"style": "F1", "colour": "C1", "own": True,
                "codes": ["A7269901001A-F"], "score": 1.2, "de": 3.0}}]}}
        cells = dc.trimmed_cells([{{"n": 1, "crop": str(sheets / "c.jpg"), "hats": [hat], "same": {{"family": "F1",
                                   "score": 0.9}}}}, {{"n": 2, "crop": "/etc/hosts", "hats": [], "same": None}}], 8, sheets)
        assert [c["n"] for c in cells] == [1, 2] and cells[0]["crop"] and cells[1]["crop"] == "", cells
        catalog = {{"synced_at": 1763500000.0, "platforms": {{"dy": {{"ok": True, "items": [{{"id": "1", "title": "T",
                   "price": "239.00", "skus": [{{"id": "2", "name": "S", "price": "239.00", "code": "A7269901001A-F"}}]}}]}}}}}}
        prices = dc.catalog_prices(catalog)
        assert dc.live_price("239.00") == 215 and dc.live_price("99.90") == 89 and dc.live_price("x") is None
        said = dc.hat_price(["A7269901001A-F"], prices)
        assert said.startswith(dc.SHOP_NAMES["dy"] + " 239.00 ") and "215" in said, said
        entry = {{"sha256": "1" * 64, "rel": "inbox/job-1/a.jpg", "name": "a.jpg", "job": 1, "at": time.time(),
                  "now": True, "hats": [], "verdict": "x", "error": "", "cells": cells}}
        text = dc.photo_block({{"photos": [entry]}}, {{}}, dc.options({{}}), prices=prices, shop="dy")
        assert dc.CELL_SAME in text and dc.CELLS_NO_ORDER in text and dc.CELL_UNSURE in text and said in text, text
        full = dc.context_text({{"ok": False, "why": "x"}}, {{"ok": True, "photos": [entry]}}, {{}}, prices=prices)
        assert full.count(dc.CELLS_RULE) == 1
        plain = dict(entry); plain.pop("cells")
        assert dc.CELLS_RULE not in dc.context_text({{"ok": False, "why": "x"}}, {{"ok": True, "photos": [plain]}}, {{}})
        dc._save_memory(home, 3, [entry])
        [back] = dc.load_memory(home, 3, ws, time.time())
        assert back["cells"] == cells, back
        print("ok", sys.version_info[:2])
    """), encoding="utf-8")
    env = {"PATH": os.environ.get("PATH", ""), "HOME": str(tmp_path)}
    run = subprocess.run([python, "-I", str(script), str(tmp_path)], capture_output=True, text=True, timeout=120,
                         cwd=tmp_path, env=env)
    assert run.returncode == 0, run.stderr + run.stdout
    assert run.stdout.startswith("ok (3,")
