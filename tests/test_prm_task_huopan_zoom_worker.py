"""「做事」: a zoomed screenshot of ONE item of our 货盘 picture, the worker's side (2026-12-04; tools/claude_relay/
task_stage.py ``huopan_item`` / ``prepare`` / ``waybill_shot`` / ``candidate_groups``, draft_context.py
``candidate_sheets`` / ``question_sheets``).

The real case (a boss's group, PRM_TASKS on, PRM_PICTURE_TEXT on): her side sent four phone screenshots, each a zoom of one
item of the 货盘 picture the bot had sent the day before (the item's photo or a 2×2 collage, its printed short name, its
price and commission, its colours, its size), with cut-off pieces of the neighbours (the item above's colour and style
lines, the badge of the item below).  Picture 1 was not on that PC; picture 3 (the collage) went right; pictures 2 and 4
got three wrong candidates each although the 货盘 table holds exactly the name and the price printed on them; the 对图单
showed each unsure picture three times.  Here ``prepare`` runs on its own (as tests/test_prm_task_pictures_worker.py),
the words the bot read off each picture given as its ``words``.  Every name, code, price and line here is made up.

What these cannot prove: the PC's OCR of a real zoomed screenshot (how much of a name at the cut edge it reads, whether it
reads 「¥」 as one), the real hat index's photos on the sheet (the shop's photos are fakes here).
"""

import json
import os
import subprocess
from pathlib import Path

import pytest

from test_prm_worker import worker  # noqa: F401
from test_prm_platform_worker import node  # noqa: F401
from test_prm_tasks_worker import (BURST_STYLES, REC, RECEIVER_LINE, bhat, burst_catalog, burst_code, burst_skus,  # noqa: F401
                                   deepseek, extract, hats, stage, workspace)
from test_prm_task_pictures_worker import kept, notes_of

ROOT = Path(__file__).resolve().parents[1]
ACCOUNT = "test_daren_01"
# The 货盘 table as the kb writes it since 11-16 (序号, 第 3 节编号, 货盘上的名字, 售价): long names sharing beginnings like
# the shop's (「北欧测试慵懒毛呢…」), each the burst catalogue's style n at its price (06 is the 独享款 of ``kept``)
NAMES = {1: "北欧测试慵懒毛呢飞碟贝雷帽", 2: "北欧测试慵懒毛呢混纺药盒帽", 3: "南洋测试小众麂皮褶边八角帽",
         4: "北欧测试慵懒毛呢针织毛线帽", 5: "米兰测试格纹编织渔夫帽", 6: "北欧测试慵懒毛呢长檐鸭舌帽",
         7: "南洋测试手工绒面报童帽"}
PRICES = {1: 399, 2: 260, 3: 270, 4: 199, 5: 220, 6: 239, 7: 172}
KB = "".join(f"### 3.{n} 测试款{n}\n抖店商品 `30000000000000002{n:02d}`\n\n" for n in NAMES) + (
    "**货盘（11-16 版）的序号**（01–07）：\n\n| 货盘序号 | 第 3 节编号 | 货盘上的名字 | 售价（元） |\n|---|---|---|---|\n"
    + "".join(f"| {n:02d} | 3.{n} | {NAMES[n]} | {PRICES[n]} |\n" for n in NAMES) + "\n")


def zoom(n, *, cut=0, price=None, before="风格: 复古 通勤 / 颜色: 灰色 · 卡其", after_badge="", name=None):
    """The words the PC reads off a zoom of item n: the item above's colour / style lines, the item's name (its first
    ``cut`` characters lost at the edge), its price and commission, its colours and size, the next item's badge."""
    shown = (name if name is not None else NAMES[n])[cut:]
    price = PRICES[n] if price is None else price
    return (f"{before} / {shown} / " + (f"¥{price} 佣金 25% / " if price else "佣金 25% / ")
            + "颜色: 摩卡咖 · 黑色 · 芥末黄 / 尺码: M (56-58cm) / 风格: 学院" + (f" / {after_badge}" if after_badge else ""))


def catalogue(worker, kb=KB):  # noqa: F811
    return worker.task_stage.Catalog(burst_catalog(), burst_skus(), (kb,))


def run(worker, photos, lines=(), *, answered=None, reserved=None, pick=None, cat=None, sure=None, **fields):  # noqa: F811
    t = worker.task_stage
    real = t.extract
    t.extract = lambda asker, ls: (extract(REC, **fields), True)
    try:
        return t.prepare({"lines": [{"at": 1, "who": "her", "text": RECEIVER_LINE}, *lines],
                          "answered": answered or {}, "task": {"id": 7},
                          "deal_accounts": [{"platform": "DY", "account": ACCOUNT, "uid": "", "source": "deal"}]},
                         asker={"host": "h", "model": "m", "key": "k"}, find=lambda s: {"searches": []}, photos=photos,
                         sure=sure or (lambda e: bool(e.get("hats")) and not e.get("error") and e.get("sure", True)),
                         sure_codes=lambda e: [e["hats"][0]["colours"][0]["codes"][0]], pick=pick, picture_url=None,
                         cat=cat or catalogue(worker), couriers=["ZTO"],
                         **({"reserved": reserved} if reserved is not None else {}))
    finally:
        t.extract = real


def never_pick(seen):
    def pick(entry):
        seen.append([h["family"] for h in entry["hats"]])
        return {"picks": [{"family": entry["hats"][0]["family"]}] * 2}, ""
    return pick


WRONG = [bhat(2, 1.16, "A"), bhat(1, 1.155, "A"), bhat(5, 1.15, "A")]     # (the index's three wrong look-alikes)


# ── the words: which 货盘 item a picture prints ──────────────────────────────────────────────────────────────────

def test_the_table_s_price_column_is_read_and_an_older_table_without_it_still_works(worker):  # noqa: F811
    cat = catalogue(worker)
    assert cat.huopan == {f"{n:02d}": BURST_STYLES[n] for n in NAMES}
    assert {k: int(v) for k, v in cat.huopan_prices.items()} == {f"{n:02d}": PRICES[n] for n in NAMES}
    old = KB.replace(" 售价（元） |", "").replace("|---|---|---|---|", "|---|---|---|")
    for n in NAMES:
        old = old.replace(f" | {PRICES[n]} |\n", " |\n")
    cat_old = catalogue(worker, old)
    assert cat_old.huopan == cat.huopan and cat_old.huopan_names == cat.huopan_names and cat_old.huopan_prices == {}
    # (the catalogue's prices stand in for the table's: the same answer)
    assert worker.task_stage.huopan_item(zoom(3), cat_old)["no"] == "03"


def test_one_zoomed_item_is_named_by_its_printed_name_and_price_through_ocr_noise(worker):  # noqa: F811
    t = worker.task_stage
    cat = catalogue(worker)
    plain = t.huopan_item(zoom(3, after_badge="04"), cat)
    assert plain == {"no": "03", "how": "whole", "two": [], "off": []}
    variants = {
        "first characters lost at the cut edge": zoom(5, cut=2),
        "last characters lost": zoom(3, name=NAMES[3][:-2]),
        "spaces and dots inside": zoom(3, name="南洋测试 小众·麂皮 褶边八角帽"),
        "one character misread in the middle": zoom(3, name=NAMES[3][:6] + "戎" + NAMES[3][7:]),
        "one character missed": zoom(3, name=NAMES[3][:7] + NAMES[3][8:]),
        "a fullwidth yen sign": zoom(3).replace("¥", "￥"),
        "the price with fen": zoom(3, price="270.00"),
    }
    for why, words in variants.items():
        got = t.huopan_item(words, cat)
        assert got["no"] in ("03", "05") and not got["two"], (why, got)
    assert t.huopan_item(zoom(5, cut=2), cat)["no"] == "05"
    assert t.huopan_item(zoom(3, name=NAMES[3][:6] + "戎" + NAMES[3][7:]), cat)["how"] == "near"
    # a piece every 「北欧测试慵懒毛呢…」 name shares names none of them, priced or not
    assert t.huopan_item("北欧测试慵懒毛呢 ¥399", cat)["no"] == ""
    # nothing of the 货盘: no table, no words, a neighbour's fragments only (its colour / style lines, its badge)
    assert t.huopan_item(zoom(3), t.Catalog(burst_catalog(), burst_skus(), ()))["no"] == ""
    assert t.huopan_item("", cat)["no"] == ""
    assert t.huopan_item("风格: 复古 / 颜色: 灰色 · 卡其 / 04 / 佣金 25%", cat)["no"] == ""


def test_name_without_price_price_mismatch_and_two_whole_items(worker):  # noqa: F811
    t = worker.task_stage
    cat = catalogue(worker)
    # the OCR missed the price (no ¥ anywhere): the whole name alone names it, said so (NAME_ONLY); a piece of a name
    # alone does not
    assert t.huopan_item(zoom(3, price=0), cat) == {"no": "03", "how": t.NAME_ONLY, "two": [], "off": []}
    assert t.huopan_item(zoom(5, cut=2, price=0), cat)["no"] == ""
    # another price right after the name: not this item, said
    off = t.huopan_item(zoom(3, price=299), cat)
    assert off["no"] == "" and [(no, int(r), int(p)) for no, r, p in off["off"]] == [("03", 299, 270)]
    # two whole items (name and price each): our 货盘 screenshot, as on 12-03
    two = t.huopan_item(zoom(3) + " / " + NAMES[7] + " / ¥172 佣金 25%", cat)
    assert two["two"] == ["03", "07"] and two["no"] == ""
    # a price is never glued to the badge after it (「¥270 / 07」 is 270, not 27007): it still reads 03 at 270
    assert t.huopan_item(f"{NAMES[3]} / ¥270 / 07", cat)["no"] == "03"


def test_review_m3_two_names_a_competitors_page_and_the_huopan_reader_never_decide_one(worker):  # noqa: F811
    """Review 2026-12-04 (M3): a name alone decided nothing safe.  Two items named (one priced, the neighbour's price
    lost; or a cut name beside a whole one): our 货盘 screenshot's question, never the priced one.  Another shop's page
    whose title holds our short name, its own price elsewhere in the words: nothing decided (the index as ever)."""
    t = worker.task_stage
    cat = catalogue(worker)
    for words in (zoom(3) + " / " + NAMES[7],                                   # (07's price lost by the OCR)
                  f"{NAMES[3]} / ¥270 / 07 / {NAMES[7]}",
                  zoom(3) + " / " + NAMES[5][2:]):                             # (05's name cut at the edge)
        got = t.huopan_item(words, cat)
        assert got["no"] == "" and len(got["two"]) == 2, (words, got)
    page = f"同款爆款 {NAMES[3]} 秋冬新款 / 已售 2000+ / 店铺优惠 / 到手价 / ¥159 / 包邮"
    assert t.huopan_item(page, cat) == {"no": "", "how": "", "two": [], "off": []}
    # prepare: the page goes to the index (here its sure verdict), the two names to the 货盘 question
    out = run(worker, [{"no": 1, "name": "图片-1.jpg", "hats": [bhat(2, 1.3, "A")], "words": page},
                       {"no": 2, "name": "图片-2.jpg", "hats": WRONG, "words": zoom(3) + " / " + NAMES[7],
                        "sure": False}])
    assert [(i["no"], i["style"], i["how"]) for i in out["items"]] == [(1, BURST_STYLES[2], "对图有把握")]
    [u] = out["unresolved"]
    assert u["no"] == 2 and u["why"] == t.HUOPAN_WHY and [h["no"] for h in u["huopan"]] == ["03", "07"]


def test_review_m3_the_huopan_reader_showing_other_numbers_wins_over_one_printed_item(worker):  # noqa: F811
    t = worker.task_stage
    cat = catalogue(worker)
    words = zoom(3) + " / 01 北欧测试慵懒毛呢飞碟贝雷帽 / 02 北欧测试慵懒毛呢混纺药盒帽"
    assert t.huopan_shot(words, cat)
    out = run(worker, [{"no": 1, "name": "图片-1.jpg", "hats": WRONG, "words": words, "sure": False}])
    assert out["items"] == []
    [u] = out["unresolved"]
    assert u["why"] == t.HUOPAN_WHY and {"01", "02", "03"} <= {h["no"] for h in u["huopan"]}
    # (the rule itself: one item printed, the reader showing others: the question, whatever ``huopan_item`` says)
    real = t.huopan_item
    t.huopan_item = lambda w, c: {"no": "03", "how": "whole", "two": [], "off": []}
    try:
        out = run(worker, [{"no": 1, "name": "图片-1.jpg", "hats": WRONG, "words": words, "sure": False}])
    finally:
        t.huopan_item = real
    assert out["items"] == [] and [u["why"] for u in out["unresolved"]] == [t.HUOPAN_WHY]


def test_review_m3_a_name_without_any_price_says_so_and_is_held(worker):  # noqa: F811
    t = worker.task_stage
    out = run(worker, [{"no": 1, "name": "图片-1.jpg", "hats": WRONG, "words": zoom(3, price=0), "sure": False}],
              [{"at": 2, "who": "her", "text": "要棕咖的"}], colours=[{"colour": "棕咖", "of": ""}])
    assert not [n for n in out["notes"] if "款名和价格" in n]                     # (no price was read: never said so)
    assert [(i["style"], i["how"], i["held"]) for i in out["items"]] == [(BURST_STYLES[3], t.HUOPAN_NAME_HOW, True)]
    assert notes_of(out) == {1: (t.HUOPAN_NAME_ONE.format(no="03", name=NAMES[3][:12]), True)}
    assert t.HUOPAN_NAME_ONE.endswith("照货盘上的款名（价格没读到）")
    assert not [n for n in out["notes"] if t.HUOPAN_HOW in n]
    assert f"第 1 张图：{t.HUOPAN_NAME_HOW}（03「{NAMES[3][:12]}」），要你看一眼" in out["notes"]
    # the index sure of another style: both asked, the line says no price was read
    other = run(worker, [{"no": 1, "name": "图片-1.jpg", "hats": [bhat(2, 1.3, "A"), bhat(1, 1.0, "A")],
                          "words": zoom(3, price=0)}])
    [u] = other["unresolved"]
    assert u["why"] == t.HUOPAN_NAME_INDEX_OFF.format(index=BURST_STYLES[2], no="03", name=NAMES[3][:12])
    # nothing typed: the colour question asks by the 货盘's own name, as with a price
    asked = run(worker, [{"no": 1, "name": "图片-1.jpg", "hats": WRONG, "words": zoom(3, price=0), "sure": False}])
    assert asked["ask_her"] == t.ASK_COLOUR.format(name=NAMES[3], colours="棕咖、白色")


# ── prepare ─────────────────────────────────────────────────────────────────────────────────────────────────────

def test_the_real_case_four_zoomed_screenshots(worker):  # noqa: F811
    """1 not on this PC; 2 a zoom of item 03 (the index's three look-alikes all wrong); 3 a collage of item 07 the index is
    sure of; 4 a zoom of item 05 whose first characters the screenshot cut off.  No model pick, no 「认不准」 a/b/c."""
    t = worker.task_stage
    seen = []
    photos = [{"no": 1, "name": "", "hats": [], "error": "lost", "lost": True, "why": t.LOST_WHY.format(task=7)},
              {"no": 2, "name": "图片-2.jpg", "hats": WRONG, "words": zoom(3, after_badge="04"), "sure": False},
              {"no": 3, "name": "图片-3.jpg", "hats": [bhat(7, 1.3, "B", "A")], "words": zoom(7)},
              {"no": 4, "name": "图片-4.jpg", "hats": WRONG, "words": zoom(5, cut=2, before="风格: 学院 / 黑色"),
               "sure": False}]
    out = run(worker, photos, [{"at": 2, "who": "her_side", "text": "老师这几款可以寄吗"}], pick=never_pick(seen))
    assert seen == []                                                   # (no model pick)
    assert [(i["no"], i["style"], i["how"], i["held"]) for i in out["items"]] == [
        (2, BURST_STYLES[3], t.HUOPAN_HOW, True), (3, BURST_STYLES[7], "对图有把握", False),
        (4, BURST_STYLES[5], t.HUOPAN_HOW, True)]
    assert [(u["no"], u["top"]) for u in out["unresolved"]] == [(1, [])]          # (only the one not on this PC)
    assert notes_of(out) == {2: (t.HUOPAN_ONE.format(no="03", name=NAMES[3][:12]), True),
                             4: (t.HUOPAN_ONE.format(no="05", name=NAMES[5][:12]), True)}
    # the index's colour of a style it never ranked: none, so the colour question (her colours listed)
    # (picture 4's style is among the index's look-alikes: the colour it ranks first of it, held as ever)
    assert [(i["no"], i["code"], i["colour"]) for i in out["items"] if i["no"] in (2, 4)] == [
        (2, None, "gap"), (4, burst_code(5, "A"), "index")]
    assert out["gaps"] == ["pictures", "colour"]
    # (asked by the name printed on the 货盘 she has: 「老师，<货盘上的名字>要哪个颜色呀？有…～」)
    assert out["ask_her"] == t.ASK_COLOUR.format(name=NAMES[3], colours="棕咖、白色")


def test_her_typed_colour_wins_and_the_index_s_colour_of_that_style_is_used(worker):  # noqa: F811
    t = worker.task_stage
    photos = [{"no": 1, "name": "图片-1.jpg", "hats": [bhat(2, 1.16, "A"), bhat(3, 1.155, "B")],
               "words": zoom(3), "sure": False}]
    typed = run(worker, photos, [{"at": 2, "who": "her", "text": "要棕咖的"}], colours=[{"colour": "棕咖", "of": ""}])
    assert [(i["code"], i["colour"], i["how"], i["held"]) for i in typed["items"]] == [
        (burst_code(3, "A"), "named", t.HUOPAN_HOW, True)]
    # nothing typed: the colour the index ranks first of that style for her picture (held, as ever)
    index = run(worker, photos)
    assert [(i["code"], i["colour"]) for i in index["items"]] == [(burst_code(3, "B"), "index")]
    assert index["unresolved"] == [] and index["action"] is not None and index["gaps"] == []


def test_a_price_that_is_not_the_items_is_said_and_offered_first(worker):  # noqa: F811
    t = worker.task_stage
    photos = [{"no": 1, "name": "图片-1.jpg", "hats": WRONG, "words": zoom(3, price=299), "sure": False}]
    out = run(worker, photos, pick=lambda e: (None, "没有模型比图"))
    assert out["items"] == []
    [u] = out["unresolved"]
    assert [x["style"] for x in u["top"]] == [BURST_STYLES[3], BURST_STYLES[2], BURST_STYLES[1]]
    assert [x["mark"] for x in u["top"]] == ["a", "b", "c"]
    assert "第 1 张图：" + t.HUOPAN_PRICE_OFF.format(no="03", name=NAMES[3][:12], read="299", price="270") in out["notes"]


def test_two_whole_items_are_our_huopan_screenshot_as_before(worker):  # noqa: F811
    t = worker.task_stage
    words = zoom(3) + " / " + NAMES[7] + " / ¥172 佣金 25%"
    out = run(worker, [{"no": 1, "name": "图片-1.jpg", "hats": WRONG, "words": words, "sure": False}])
    [u] = out["unresolved"]
    assert u["why"] == t.HUOPAN_WHY and [h["no"] for h in u["huopan"]] == ["03", "07"] and out["items"] == []
    typed = run(worker, [{"no": 1, "name": "图片-1.jpg", "hats": WRONG, "words": words, "sure": False}],
                [{"at": 2, "who": "her", "text": "要03"}], picks_text=[{"ref": "03", "colour": ""}])
    assert typed["unresolved"] == [] and notes_of(typed) == {1: (t.HUOPAN_BY_HER.format(refs="03"), True)}


def test_a_reserved_item_is_said_and_never_replaced(worker):  # noqa: F811
    t = worker.task_stage
    seen = []
    line = f"{BURST_STYLES[6]} 是独享款（12-03 老板：暂时独享），不能寄给她"
    out = run(worker, [{"no": 1, "name": "图片-1.jpg", "hats": WRONG, "words": zoom(6), "sure": False}],
              reserved=kept(worker), pick=never_pick(seen))
    assert notes_of(out) == {1: (t.RESERVED_SHOT.format(line=line), False)}
    assert out["items"] == [] and out["unresolved"] == [] and seen == [] and out["caution"] == line


def test_the_index_sure_of_another_style_is_no_certainty_then(worker):  # noqa: F811
    t = worker.task_stage
    sure_wrong = [bhat(2, 1.3, "A"), bhat(1, 1.0, "A")]
    out = run(worker, [{"no": 1, "name": "图片-1.jpg", "hats": sure_wrong, "words": zoom(3)}])
    assert out["items"] == []
    [u] = out["unresolved"]
    why = t.HUOPAN_INDEX_OFF.format(index=BURST_STYLES[2], no="03", name=NAMES[3][:12])
    assert u["why"] == why and [(x["style"], x["mark"]) for x in u["top"]] == [(BURST_STYLES[3], "a"),
                                                                                  (BURST_STYLES[2], "b")]
    # sure of the same style: as ever (the index's sure hat, not held)
    same = run(worker, [{"no": 1, "name": "图片-1.jpg", "hats": [bhat(3, 1.3, "B")], "words": zoom(3)}])
    assert [(i["code"], i["how"], i["held"]) for i in same["items"]] == [(burst_code(3, "B"), "对图有把握", False)]


def test_without_words_or_a_table_nothing_changes(worker):  # noqa: F811
    """No words (PRM_PICTURE_TEXT off, the Mac) or no 货盘 table: the pictures as before (the model compares)."""
    seen = []
    photos = [{"no": 1, "name": "图片-1.jpg", "hats": WRONG, "sure": False}]
    plain = run(worker, photos, pick=never_pick(seen))
    assert seen and [i["how"] for i in plain["items"]] == ["模型比图两次一致"]
    seen.clear()
    no_table = run(worker, [{**photos[0], "words": zoom(3)}], pick=never_pick(seen),
                   cat=worker.task_stage.Catalog(burst_catalog(), burst_skus(), ()))
    assert seen and "picture_notes" not in no_table


def test_a_courier_screenshot_is_information_never_a_hat(worker):  # noqa: F811
    t = worker.task_stage
    words = "顺丰速运 / 已签收 / 运单号：SF1234567890123 / 寄件人 王* / 收件人 李*"
    out = run(worker, [{"no": 1, "name": "图片-1.jpg", "hats": WRONG, "words": words, "sure": False},
                       {"no": 2, "name": "图片-2.jpg", "hats": [bhat(5, 1.3, "A")]}])
    assert notes_of(out) == {1: (t.WAYBILL_SHOT.format(nos="运单号 SF…0123"), False)}
    assert [i["no"] for i in out["items"]] == [2] and out["unresolved"] == []
    assert "SF1234567890123" not in json.dumps(out["picture_notes"], ensure_ascii=False)
    for other in ("订单号 123456789012345", "¥299 / 快递单号 773012345678901", "手机 13812345678", "测试贝雷帽 均码 白色"):
        assert t.waybill_shot(other) == [], other
    assert t.waybill_shot("快递单号 77 3012 3456 7890") == ["77301234567890"]


def test_the_waybill_reading_keeps_in_step_with_the_bots_card_reader(worker):  # noqa: F811
    from src.prm import card_waybill
    for words in ("运单号：SF1234567890123", "中通 快递单号 773012345678901 已揽收", "JDX0012345678901 京东",
                  "单号 YT1234567890123", "物流单号: 12345678901", "订单号 123456789012345", "电话 8613812345678",
                  "面单号（中通） 7730 1234 5678"):
        assert worker.task_stage.waybills_in(words) == card_waybill.in_words(words)[:3], words


def test_both_sides_name_the_how_alike(worker):  # noqa: F811
    from src.prm import tasks as ts
    assert ts.HUOPAN_HOW == worker.task_stage.HUOPAN_HOW and ts.HOW_WORDS[ts.HUOPAN_HOW] == ts.HUOPAN_HOW
    assert ts.HUOPAN_NAME_HOW == worker.task_stage.HUOPAN_NAME_HOW and ts.HOW_WORDS[ts.HUOPAN_NAME_HOW] == ts.HUOPAN_NAME_HOW


def test_a_picture_the_bot_opened_in_vain_says_so(worker):  # noqa: F811
    """The bot's ``tried`` (PRM_OPEN_PICTURES: the window was opened, no file came): the notice says the bot opened it
    and the admin's way on; without it, today's line word for word."""
    t = worker.task_stage
    table = [{"no": 1, "line": 0, "lost": True, "tried": True}, {"no": 2, "line": 1, "lost": True}]
    got = {e["no"]: e["why"] for e in t.absent_pictures(table, 7, 0)}
    assert got == {1: t.LOST_TRIED_WHY.format(task=7), 2: t.LOST_WHY.format(task=7)}
    assert got[2] == "没到这台电脑上：在电脑微信里点开它（聊天记录里的要点开那份记录），再回「任务 7 好了」"
    assert len(got[1]) <= 60                                            # (the notice shows 60 characters of a why)


# ── the candidates' sheet: each unsure picture ONE row ────────────────────────────────────────────────────────────

def _solid(path, rgb, size=(240, 180)):
    from PIL import Image
    path.parent.mkdir(parents=True, exist_ok=True)
    Image.new("RGB", size, rgb).save(str(path), "JPEG", quality=95)
    return path


def _sheet_case(worker, tmp_path):  # noqa: F811
    """Two unsure pictures (red and orange), each with three candidates whose shop photos are blue, green and grey."""
    ws = tmp_path / "ws"
    index = tmp_path / "hat-index"
    _solid(ws / "inbox" / "job-9" / "图片-2.jpg", (230, 20, 20))
    _solid(ws / "inbox" / "job-9" / "图片-4.jpg", (240, 140, 0))
    entries = []
    for n, rgb in ((2, (20, 40, 230)), (1, (20, 200, 40)), (5, (128, 128, 128))):
        photo = _solid(index / "images" / f"sku-{n}.jpg", rgb)
        entries.append({"kind": "sku", "codes": [burst_code(n, "A")], "style": BURST_STYLES[n], "path": str(photo)})
    index.mkdir(parents=True, exist_ok=True)
    (index / "entries.json").write_text(json.dumps(entries), encoding="utf-8")
    photos = [{"no": 2, "name": "图片-2.jpg", "rel": "inbox/job-9/图片-2.jpg", "hats": WRONG},
              {"no": 4, "name": "图片-4.jpg", "rel": "inbox/job-9/图片-4.jpg", "hats": WRONG}]
    unresolved = [{"no": n, "picture": f"图片-{n}.jpg", "top": [
        {"style": BURST_STYLES[s], "name": f"测试款{s}", "mark": m} for s, m in ((2, "a"), (1, "b"), (5, "c"))]}
        for n in (2, 4)]
    prepared = {"account": {"platform": "DY"}, "unresolved": unresolved, "items": []}
    return ws, index, photos, prepared


def test_the_groups_and_rows_say_each_picture_once_with_its_lettered_candidates(worker, tmp_path):  # noqa: F811
    t = worker.task_stage
    ws, index, photos, prepared = _sheet_case(worker, tmp_path)
    cat = catalogue(worker)
    groups = t.candidate_groups(prepared, photos, cat)
    assert [(g["no"], g["entry"]["name"], [(c["mark"], c["style"], c["code"]) for c in g["cands"]]) for g in groups] == [
        (n, f"图片-{n}.jpg", [("a", BURST_STYLES[2], burst_code(2, "A")), ("b", BURST_STYLES[1], burst_code(1, "A")),
                             ("c", BURST_STYLES[5], burst_code(5, "A"))]) for n in (2, 4)]
    rows = t.question_rows(prepared, photos, cat)
    assert [(r["kind"], r["no"], r["label"]) for r in rows][:3] == [
        ("candidate", 2, f"第 2 张图：a 像 {BURST_STYLES[2]}「测试款2」"),
        ("candidate", 2, f"第 2 张图：b 也像 {BURST_STYLES[1]}「测试款1」"),
        ("candidate", 2, f"第 2 张图：c 也像 {BURST_STYLES[5]}「测试款5」")]


def test_the_candidates_sheet_shows_her_picture_once_a_row(worker, tmp_path):  # noqa: F811
    from PIL import Image
    t, dc = worker.task_stage, worker.draft_context
    ws, index, photos, prepared = _sheet_case(worker, tmp_path)
    groups = t.candidate_groups(prepared, photos, catalogue(worker))
    paths, why = dc.candidate_sheets(groups, workspace=ws, home=tmp_path / "home", opts={"hat_index": index})
    assert why == "" and len(paths) == 1
    with Image.open(paths[0]) as im:
        im = im.convert("RGB")
        width = dc.CAND_PAD + dc.CAND_TILE + dc.CAND_GAP + dc.CAND_COLUMNS * (dc.CAND_TILE + dc.CAND_PAD)
        assert im.size == (width, dc.CAND_HEAD + 2 * dc.CAND_ROW_H + dc.CAND_PAD)

        def runs(y, test):
            """The stretches of a row of pixels that pass ``test`` (her picture's colour, a candidate's)."""
            out, inside = 0, False
            for x in range(im.width):
                hit = test(im.getpixel((x, y)))
                out += hit and not inside
                inside = hit
            return out

        red = lambda p: p[0] > 180 and p[1] < 80 and p[2] < 80          # noqa: E731
        orange = lambda p: p[0] > 200 and 100 < p[1] < 180 and p[2] < 60  # noqa: E731
        blue = lambda p: p[2] > 180 and p[0] < 80 and p[1] < 100        # noqa: E731
        green = lambda p: p[1] > 160 and p[0] < 80 and p[2] < 80        # noqa: E731
        for k, (hers, other) in enumerate(((red, orange), (orange, red))):
            y = dc.CAND_HEAD + k * dc.CAND_ROW_H + dc.CAND_LABEL + dc.CAND_TILE // 2
            assert runs(y, hers) == 1 and runs(y, other) == 0              # (her picture once on its own row)
            assert runs(y, blue) == 1 and runs(y, green) == 1              # (candidates a and b beside it, once each)
            assert hers(im.getpixel((dc.CAND_PAD + dc.CAND_TILE // 2, y)))  # (hers on the left)
    # no Pillow, nothing to draw: none, and why
    assert dc.candidate_sheets([], workspace=ws, home=tmp_path / "home", opts={})[0] == []


def test_the_question_s_sheets_draw_the_candidates_and_give_only_the_rest_to_the_index(worker, tmp_path,  # noqa: F811
                                                                                       monkeypatch):
    t, dc = worker.task_stage, worker.draft_context
    ws, index, photos, prepared = _sheet_case(worker, tmp_path)
    prepared["items"] = [{"no": 2, "code": burst_code(3, "A"), "held": True, "colour_name": "棕咖"}]
    cat = catalogue(worker)
    given = []
    monkeypatch.setattr(dc, "_make_sheet", lambda platforms, cfg, opts, workspace, pairs, **kw: (
        given.append([code for code, _ in pairs]) or (tmp_path / "held.jpg", [], "")))
    rows, groups = t.question_rows(prepared, photos, cat), t.candidate_groups(prepared, photos, cat)
    made, problem = dc.question_sheets(object(), {}, {"hat_index": index}, ws, rows, home=tmp_path / "home",
                                       groups=groups)
    assert problem == "" and [m["why"] for m in made] == [dc.CANDIDATE_WHY, dc.QUESTION_WHY]
    assert given == [[burst_code(3, "A")]]                              # (only the held hat: the index's sheet)
    # not drawn (no Pillow here): every row to the index's sheet, as before
    given.clear()
    monkeypatch.setattr(dc, "candidate_sheets", lambda *a, **kw: ([], "这台电脑的 Python 没有 Pillow"))
    made, _ = dc.question_sheets(object(), {}, {"hat_index": index}, ws, rows, home=tmp_path / "home", groups=groups)
    assert [len(g) for g in given] == [6, 1] and [m["why"] for m in made] == [dc.QUESTION_WHY] * 2


def test_end_to_end_the_question_carries_one_candidates_sheet_and_the_index_draws_none_of_it(worker, stage):  # noqa: F811
    """The real worker (test_prm_tasks_worker's stage, its 2026-11-28 case: the index unsure of three pictures, sure of
    the fourth): the question's sheet is ONE candidates' sheet (each unsure picture a row), sent right after the notice;
    the fake hat_match.py draws no sheet for the candidates."""
    import time as time_
    from test_prm_tasks_worker import (ADMIN, CREATOR, SPOT, SURE_4, UNSURE_1, UNSURE_2, UNSURE_3, admin_lines,
                                       four_hats, hat_runs, says, spot_and_prepare, tasks_jobs)
    from src.prm import tasks as ts
    st = stage
    four_hats(st)
    st.hats.answers(match={"图片-1.jpg": UNSURE_1, "图片-1-2.jpg": UNSURE_2, "图片-1-3.jpg": UNSURE_3,
                           "图片-1-4.jpg": SURE_4})
    st.ds.answers.update(spot=SPOT, extract=extract(REC))
    says(st.bot, "老师这几顶都要")
    for n in range(4):
        path = Path(str(st.bot.relay._files_dir)) / f"in-{time_.time_ns()}-图片-1.jpg"
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_bytes(b"\xff\xd8\xff her picture %d" % n)
        st.bot.prm.tasks.heard(st.party, "[图片]", time_.time(), chat_id=CREATOR,
                               files=(("图片-1.jpg", str(path), path.stat().st_size),))
    says(st.bot, RECEIVER_LINE)
    spot_and_prepare(worker, st)
    [task] = st.bot.prm.store.tasks()
    assert [g["name"] for g in task["gaps"]] == ["pictures"]
    [prep] = [j for j in tasks_jobs(st.bot) if j["meta"]["op"] == ts.PREPARE_OP]
    assert hat_runs(st) == []                                           # (no index sheet for the candidates)
    [notice] = [t for t in admin_lines(st.bot) if "认不准" in t]
    assert notice.splitlines()[-1] == "（后面附 1 张对图单：她的每张图一行，右边并排是候选 a、b、c 在店里的图）"
    sent = [(kind, value) for kind, chat, value in st.bot.order if chat == ADMIN]
    at = sent.index(("text", notice))
    assert sent[at + 1:] == [("file", f"对图单-{prep['id']}-认款.jpg")]


def test_the_new_steps_run_on_the_macs_python_39(tmp_path):
    """Mac 自带的 Python 3.9 (``-I``: no Pillow there) runs the new steps; the sheet says it has no Pillow."""
    python = "/usr/bin/python3"
    if not os.path.exists(python):
        pytest.skip("no system python3")
    script = tmp_path / "smoke.py"
    script.write_text(
        "import importlib.util, sys, pathlib\n"
        f"spec = importlib.util.spec_from_file_location('t', {str(ROOT / 'tools/claude_relay/task_stage.py')!a})\n"
        "t = importlib.util.module_from_spec(spec); spec.loader.exec_module(t)\n"
        f"spec = importlib.util.spec_from_file_location('d', {str(ROOT / 'tools/claude_relay/draft_context.py')!a})\n"
        "d = importlib.util.module_from_spec(spec); sys.modules['d'] = d; spec.loader.exec_module(d)\n"
        f"cat = t.Catalog({burst_catalog()!a}, {burst_skus()!a}, ({KB!a},))\n"
        f"assert t.huopan_item({zoom(5, cut=2)!a}, cat)['no'] == '05'\n"
        "assert t.waybill_shot('运单号：SF1234567890123') == ['SF1234567890123']\n"
        "photos = [{'no': 1, 'name': 'a.jpg', 'rel': 'inbox/job-1/a.jpg', 'hats': []}]\n"
        f"prep = {{'unresolved': [{{'no': 1, 'picture': 'a.jpg', 'top': [{{'style': {BURST_STYLES[2]!a}, 'mark': 'a'}}]}}]}}\n"
        "g = t.candidate_groups(prep, photos, cat)\n"
        "assert [(x['no'], [c['mark'] for c in x['cands']]) for x in g] == [(1, ['a'])], g\n"
        "paths, why = d.candidate_sheets(g, workspace=pathlib.Path('.'), home=pathlib.Path('.'), opts={})\n"
        "print('ok', paths, why)\n", encoding="utf-8")
    env = {"PATH": os.environ.get("PATH", ""), "HOME": str(tmp_path)}
    got = subprocess.run([python, "-I", str(script)], capture_output=True, text=True, timeout=60, cwd=tmp_path, env=env)
    assert got.returncode == 0, got.stderr
    assert got.stdout.startswith("ok []")


# ── the held hats' sheet: one row a picture of hers (2026-12-05) ──────────────────────────────────────────────────────
# The real case (2026-12-04): her picture 2, a 2×2 collage of one style in four colours, filled rows 1–4 of the index's
# sheet with the very same picture of hers and the very same two shop pictures.  Here a fake hat_match.py draws its sheet
# in the PC's 2026-11-25 layout (her picture | the hat's shop pictures | the SKU's), and the worker redraws it one row a
# picture.  Every code, style, name and colour here is made up; the pictures are flat colours.

FAKE_DRAWN = """\
import json, os, sys
from PIL import Image, ImageDraw
args = sys.argv[1:]
root = os.path.dirname(os.path.abspath(__file__))
answers = json.load(open(os.path.join(root, "answers.json"), encoding="utf-8"))
out = args[args.index("--out") + 1]
os.makedirs(out, exist_ok=True)
pairs = [a.rpartition("=") for a in args[1:args.index("--json")]]
labelled = "--labels" in args
labels = json.loads(args[args.index("--labels") + 1]) if labelled else [None] * len(pairs)
S, strip, head, shots = 360, 112, 44, 2
sheet = Image.new("RGB", (S * (2 + shots), head + (S + strip) * len(pairs)), "white")
d = ImageDraw.Draw(sheet)
rows = []
for r, ((photo, _, code), label) in enumerate(zip(pairs, labels)):
    y = head + r * (S + strip)
    sheet.paste(Image.open(photo).convert("RGB").resize((S, S)), (0, y))
    a = answers[code]
    for k, rgb in enumerate(a.get("shots") or []):
        sheet.paste(Image.new("RGB", (S, S), tuple(rgb)), (S * (1 + k), y))
    if a.get("sku"):
        sheet.paste(Image.new("RGB", (S, S), tuple(a["sku"])), (S * (1 + shots), y))
    for k in range(1, 2 + shots):
        d.line([(S * k, y), (S * k, y + S)], fill="#eee", width=1)
    rows.append(dict({"n": r + 1, "photo": photo, "code": code, "colour": a["colour"], "style": a["style"],
                      "name": a["name"], "sku_photo": bool(a.get("sku")), "ok": False, "note": "！要再看：图最像别的款",
                      "shop_photos": len(a.get("shots") or [])}, **({"label": label} if labelled else {})))
path = os.path.join(out, "sheet-%d.jpg" % len(os.listdir(out)))
sheet.save(path, quality=88)
print(json.dumps({"version": 1, "rows": rows, "sheet": path}, ensure_ascii=False))
"""

PALETTE = {"her2": (240, 140, 0), "her4": (0, 200, 220), "blue": (20, 40, 230), "green": (40, 200, 40),
           "yellow": (230, 220, 30), "pink": (250, 120, 200), "brown": (140, 80, 20), "violet": (100, 0, 160),
           "teal": (0, 120, 120), "sand": (200, 200, 120), "olive": (90, 90, 0), "rose": (255, 180, 180),
           "navy": (0, 0, 90)}
S1, S3, S4 = "ACE7CN202699010001", "ACE7CN202699010003", "ACE7CN202699010004"
# her picture 2: four colours of style 1 (two shop pictures); her picture 4: style 3 (one shop picture) and style 4
HELD = [(2, "A7269901001A-F", S1, "白色", "violet"), (2, "A7269901001B-F", S1, "米灰色", "teal"),
        (2, "A7269901001C-F", S1, "驼色", "sand"), (2, "A7269901001D-F", S1, "黑色", "olive"),
        (4, "A7269901003A-M", S3, "黑色", "rose"), (4, "A7269901004A-M", S4, "棕色", "navy")]
SHOTS = {S1: ["blue", "green"], S3: ["yellow"], S4: ["pink", "brown"]}


def _drawn_index(tmp_path, held=HELD):
    """The fake index (FAKE_DRAWN) with its answers for ``held``, her pictures 2 and 4 in an inbox, the options."""
    import sys
    dc_dir = tmp_path / "hat-drawn"
    dc_dir.mkdir()
    (dc_dir / "hat_match.py").write_text(FAKE_DRAWN, encoding="utf-8")
    (dc_dir / "answers.json").write_text(json.dumps({code: {
        "colour": colour, "style": style, "name": f"测试款{style[-1]}", "sku": PALETTE[sku],
        "shots": [PALETTE[s] for s in SHOTS[style]]} for _, code, style, colour, sku in held}, ensure_ascii=False),
        encoding="utf-8")
    ws = tmp_path / "ws"
    entries = {n: {"no": n, "name": f"图片-{n}.jpg", "rel": f"inbox/job-9/图片-{n}.jpg", "hats": []} for n in (2, 4)}
    for n in (2, 4):
        _solid(ws / entries[n]["rel"], PALETTE[f"her{n}"])
    return dc_dir, ws, entries, {"hat_index": dc_dir, "hat_python": sys.executable}


def _opts(worker, index):  # noqa: F811
    return {**worker.draft_context.options({"draft_context": {"hat_index": str(index["hat_index"]),
                                                              "hat_python": index["hat_python"]}}),
            "stock": False, "gap_sec": 0.0}


def _runs(im, points):
    """The flat colours of PALETTE met along ``points`` (each at least 50 px long), in order."""
    out, last, length = [], None, 0
    for p in list(points) + [None]:
        px = im.getpixel(p) if p is not None else None
        name = next((k for k, rgb in PALETTE.items() if px is not None
                     and all(abs(a - b) <= 30 for a, b in zip(px, rgb))), None)
        if name == last:
            length += 1
            continue
        if last is not None and length >= 50:
            out.append(last)
        last, length = name, 1
    return out


def test_the_held_hats_rows_of_one_picture_are_one_row_of_the_sheet(worker, tmp_path):  # noqa: F811
    """A 「做事」 question's hats to look at (the real case): her picture 2's four colours are ONE row, her picture once on
    the left, the style's two shop pictures once, then the four colours side by side (three squares a line), each its
    own colour's photo; her picture 4 with hats of two styles: a row each; the index's own sheet is replaced (deleted)
    and the sheet's reason says it is one row a picture."""
    from PIL import Image
    dc = worker.draft_context
    index_dir, ws, entries, index = _drawn_index(tmp_path)
    rows = [{"entry": entries[no], "code": code, "kind": "held", "no": no,
             "label": f"第 {no} 张图：{code} {colour}（要你看一眼）"} for no, code, _, colour, _ in HELD]
    home = tmp_path / "home"
    made, problem = dc.question_sheets(worker.platforms, {}, _opts(worker, index), ws, rows, home=home,
                                       sleep=lambda _: None)
    assert problem == "" and len(made) == 1 and made[0]["why"] == dc.HELD_ROWS_WHY
    path = Path(made[0]["path"])
    assert path.name.endswith("-rows.jpg") and path.is_file()
    assert [p.name for p in path.parent.iterdir() if p.suffix == ".jpg"] == [path.name]   # (the index's own: gone)
    T, P = dc.ROWS_TILE, dc.ROWS_PAD
    right = P + T + dc.ROWS_GAP
    with Image.open(path) as im:
        im = im.convert("RGB")
        assert im.width == right + dc.ROWS_COLUMNS * (T + P)
        # her pictures down the left: picture 2 once, picture 4 once a row of its two styles
        assert _runs(im, ((P + T // 2, y) for y in range(im.height))) == ["her2", "her4", "her4"]
        # down the right's columns: each row's shop pictures once, then its colours (three squares a line)
        column = [_runs(im, ((right + k * (T + P) + T // 2, y) for y in range(im.height))) for k in range(3)]
        assert column[0] == ["blue", "teal", "yellow", "pink"]
        assert column[1] == ["green", "sand", "brown"]       # (style 3 has one shop picture: words in the second)
        assert column[2] == ["violet", "olive", "rose", "navy"]
        # along her picture 2's row: hers once, the two shop pictures once, its first colour; then the other three
        top = next(y for y in range(im.height) if _runs(im, [(P + T // 2, y)] * 60) == ["her2"])
        assert _runs(im, ((x, top + T // 2) for x in range(im.width))) == ["her2", "blue", "green", "violet"]
        below = next(y for y in range(top + T, im.height) if _runs(im, [(right + T // 2, y)] * 60) == ["teal"])
        assert _runs(im, ((x, below + T // 2) for x in range(im.width))) == ["teal", "sand", "olive"]
    # the same rows, numbered as the index's sheet numbered them (1 the first): one row a picture and a style
    plan = dc.picture_rows([{"key": str(ws / entries[no]["rel"]), "no": no} for no, *_ in HELD],
                           [{"code": code, "style": style, "colour": colour, "name": "x"} for _, code, style, colour, _
                            in HELD])
    assert [(g["no"], g["styles"], [c["n"] for c in g["cells"]]) for g in plan] == [
        (2, [S1], [1, 2, 3, 4]), (4, [S3], [5]), (4, [S4], [6])]
    # the red words say what the row and the cell do not: 「要你看一眼」
    cell = {"code": "A7269901001A-F", "colour": "白色", "label": "第 2 张图：A7269901001A-F 白色（要你看一眼）", "ok": False}
    assert dc._cell_words(cell, 2) == ("要你看一眼", True)
    assert dc._cell_words({**cell, "colour": "米白"}, 2) == ("白色（要你看一眼）", True)
    assert dc._cell_words({**cell, "label": "扣着：同款别的颜色"}, 2) == ("扣着：同款别的颜色", True)
    assert dc._cell_words({**cell, "label": "", "note": "√ 图对得上（款第 1，颜色第 1）", "ok": True}, None) == (
        "√ 图对得上（款第 1，颜色第 1）", False)


def test_the_held_sheet_s_numbers_are_the_ones_the_notice_says(worker, tmp_path, monkeypatch):  # noqa: F811
    """The sample order's held hats' sheet (``_held_sheets``): the hats of one picture under one row, a hat the admin
    added with no picture of hers a row of its own; each hat's number on the sheet is its row in ``placed`` (what the
    gate's ``hats`` and so the bot's 「「扣着的」第 N 行」 say), the facts word for word as with the index's sheet; one-colour
    styles of one hat (A…B / A…A) are one row; not drawn (no Pillow, another layout): the index's sheet as it is."""
    dc = worker.draft_context
    b, a = "A72599146B-M", "A72599146A-M"                 # (two one-colour styles of one hat: hatlib.PER_COLOUR)
    held = [(2, b, "A72599146B", "白色", "violet"), (2, a, "A72599146A", "黑色", "teal"),
            (0, "A7269901004A-M", S4, "棕色", "navy")]
    SHOTS.update({"A72599146B": ["blue", "green"], "A72599146A": ["blue", "green"]})
    try:
        index_dir, ws, entries, index = _drawn_index(tmp_path, held)
    finally:
        SHOTS.pop("A72599146B")
        SHOTS.pop("A72599146A")
    home = tmp_path / "home"
    others = [(b, {"entry": entries[2], "hat": 1, "colour": 2, "ranked": True}, "同款别的颜色（她的图最像的是黑色）"),
              (a, {"entry": entries[2], "hat": 1, "colour": 1, "ranked": True}, "颜色没把握"),
              ("A7269901004A-M", {"entry": None, "hat": None, "colour": None, "ranked": False,
                                  "given": {"no": 0, "rel": ""}}, "")]
    holds = {b: {"n": 0, "what": "", "no_photo": False}, a: {"n": 1, "what": "", "no_photo": False}}
    import time
    plans = []
    real = dc.picture_rows
    monkeypatch.setattr(dc, "picture_rows", lambda hats, rows: plans.append(real(hats, rows)) or plans[-1])

    def held_sheets():
        facts, placed = [], {}
        made = dc._held_sheets(worker.platforms, {}, _opts(worker, index), ws, others, {k: dict(v) for k, v in
                                                                                        holds.items()}, facts,
                               home=home, beat=None, sleep=lambda _: None, deadline=time.time() + 120,
                               clock=time.time, placed=placed)
        return made, facts, placed

    made, facts, placed = held_sheets()
    [plan] = plans
    assert [(g["key"] is not None, g["styles"], [(c["n"], c["code"]) for c in g["cells"]]) for g in plan] == [
        (True, ["A72599146B", "A72599146A"], [(1, b), (2, a)]), (False, [S4], [(3, "A7269901004A-M")])]
    assert {code: p["row"] for code, p in placed.items()} == {c["code"]: c["n"] for g in plan for c in g["cells"]}
    assert Path(made[0]["path"]).name.endswith("-rows.jpg")
    # the bot numbers the held hats by these rows (photo_hats): 「第 1 顶 …（「扣着的」第 1 行）」 is the sheet's 「1.」
    marks = {"photo_held": [b, a], "photo_hats": [{"code": c, "sheet": "held", "row": placed[c]["row"],
                                                   "no_photo": False, "why": "x"} for c in (b, a)]}
    assert [(h["code"], h["row"]) for h in bot_held_hats(marks)] == [(b, 1), (a, 2)]
    # not drawn: the index's sheet, the same facts and rows
    monkeypatch.setattr(dc, "picture_rows_sheet", lambda *a, **k: (None, "这台电脑的 Python 没有 Pillow"))
    kept, kept_facts, kept_placed = held_sheets()
    assert Path(kept[0]["path"]).name.startswith("sheet-") and Path(kept[0]["path"]).is_file()
    assert kept_facts == facts and kept_placed == placed


def bot_held_hats(meta):
    from src.prm import draft_context as bot_dc
    return bot_dc.held_hats({"meta": meta, "platform": {"preview": {}}})


def test_a_sheet_of_another_layout_or_rows_that_do_not_fit_stay_the_index_s(worker, tmp_path):  # noqa: F811
    """The Mac's older index draws her picture | the SKU's | words (no shop pictures, no ``shop_photos``): never cut;
    a sheet that is not a picture, rows that do not match the hats: the index's as it is (None and why)."""
    from PIL import Image
    dc = worker.draft_context
    old = tmp_path / "sheet-old.jpg"
    Image.new("RGB", (360 * 2 + 520, 360 * 2), "white").save(str(old), "JPEG")
    rows = [{"code": "A7269901001A-F", "style": S1}, {"code": "A7269901001B-F", "style": S1}]
    hats = [{"key": "x", "no": 1}] * 2
    assert dc.sheet_layout((1240, 720), rows) == 0
    assert dc.picture_rows_sheet(old, rows, hats)[0] is None and old.is_file()
    assert dc.sheet_layout((1440, 44 + 2 * 472), [{**r, "shop_photos": 2} for r in rows]) == 2
    assert dc.sheet_layout((1440, 44 + 2 * 472), [{**r, "shop_photos": 3} for r in rows]) == 0
    assert dc.sheet_layout((1440, 44 + 3 * 472), [{**r, "shop_photos": 1} for r in rows]) == 0
    fake = tmp_path / "sheet-fake.jpg"
    fake.write_bytes(b"\xff\xd8\xff fake sheet")
    assert dc.picture_rows_sheet(fake, [{**r, "shop_photos": 2} for r in rows], hats)[0] is None
    assert dc.picture_rows_sheet(old, rows, hats[:1]) == (None, "没有要画的行")
    assert not list(tmp_path.glob("*-rows.jpg*"))


def test_the_held_rows_steps_run_on_the_macs_python_39(tmp_path):
    """Mac 自带的 Python 3.9 (``-I``: no Pillow there) plans the rows; the sheet says it has no Pillow."""
    python = "/usr/bin/python3"
    if not os.path.exists(python):
        pytest.skip("no system python3")
    script = tmp_path / "smoke.py"
    script.write_text(
        "import importlib.util, sys, pathlib\n"
        f"spec = importlib.util.spec_from_file_location('d', {str(ROOT / 'tools/claude_relay/draft_context.py')!a})\n"
        "d = importlib.util.module_from_spec(spec); sys.modules['d'] = d; spec.loader.exec_module(d)\n"
        "rows = [{'code': 'A7269901001A-F', 'style': 'ACE7CN202699010001', 'shop_photos': 2},\n"
        "        {'code': 'A7269901003A-M', 'style': '', 'shop_photos': 0},\n"
        "        {'code': 'A7269901001B-F', 'style': 'ACE7CN202699010001', 'shop_photos': 2}]\n"
        "hats = [{'key': 'a', 'no': 2}, {'key': None, 'no': None}, {'key': 'a', 'no': 2}]\n"
        "plan = d.picture_rows(hats, rows)\n"
        "assert [[c['n'] for c in g['cells']] for g in plan] == [[1, 3], [2]], plan\n"
        "assert d.sheet_layout((1440, 44 + 3 * 472), rows) == 2\n"
        "path, why = d.picture_rows_sheet(pathlib.Path('none.jpg'), rows, hats)\n"
        "print('ok', path, why)\n", encoding="utf-8")
    env = {"PATH": os.environ.get("PATH", ""), "HOME": str(tmp_path)}
    got = subprocess.run([python, "-I", str(script)], capture_output=True, text=True, timeout=60, cwd=tmp_path, env=env)
    assert got.returncode == 0, got.stderr
    assert got.stdout.startswith("ok None 这台电脑的 Python 没有 Pillow")


# ── the PC's OCR reads 「1」 as 「]」 (2026-12-07) ──────────────────────────────────────────────────────────────────

def test_the_pcs_ocr_reading_one_as_a_bracket_still_names_the_item(worker):  # noqa: F811
    """The real case: her zoom of 货盘 item 13 printed 「¥188」; the PC read 「] 3 / 热卖 / <name> / ¥ ] 88 佣金 25 ％」 (its
    OCR reads the 货盘 font's 1 as 「]」: 「¥ ] 90」, 「] 00 ％羊毛」 in its task lines), no price was read, the item went to
    the model pick and got one colour.  The words of a line (``picture_words``) put the 1 back; a 「]」 closing a 「[」, an
    I in a word, a price glued to the next number: as they were."""
    t = worker.task_stage
    cat = catalogue(worker)
    line = f"[图片]（图里的字：0 / 热卖 / {NAMES[7]} / ¥ ] 72 佣金 25 ％ / 颜色：黑色 · 卡其 / ] 3）"
    words = t.picture_words(line)
    assert words == f"0 / 热卖 / {NAMES[7]} / ¥ 172 佣金 25 ％ / 颜色：黑色 · 卡其 / 13"
    assert t.huopan_item(words, cat) == {"no": "07", "how": "whole", "two": [], "off": []}
    assert t.huopan_item(line.split("：", 1)[1], cat)["no"] == ""              # (as the PC read it: no price, a ¥)
    # two whole items whose names begin 「100%」, read 「] 00 ％」: both found
    kb = KB.replace(NAMES[1], "100%测试羊毛毡马术帽").replace(NAMES[4], "100%测试羊毛巴拿马帽")
    two = t.picture_words("[图片]（图里的字：01 / 02 / ] 00 ％测试羊毛毡马术帽 / ] 00 ％测试羊毛巴拿马帽 / "
                          "¥ 399 佣金 25 ％ / ¥ ] 99 佣金 25 ％）")
    assert t.huopan_item(two, catalogue(worker, kb))["two"] == ["01", "04"]
    for read, meant in (("¥ I88", "¥ 188"), ("¥ l 88", "¥ 188"), ("¥ | 88", "¥ 188"), ("2]9", "219"),
                        ("[图片]1", "[图片]1"), ("[截图] 2", "[截图] 2"), ("查看原图 I.4MB", "查看原图 I.4MB"),
                        ("¥220 / 06", "¥220 / 06"), ("Il1", "Il1"), ("尺码：M（56 一 58cm）", "尺码：M（56 一 58cm）")):
        assert t.ocr_ones(read) == meant, read
    assert t.picture_words("没有字") == ""
