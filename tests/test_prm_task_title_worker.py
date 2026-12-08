"""「做事」: the title printed on a screenshot of one of our listings names its style, the worker's side (2026-12-07;
tools/claude_relay/task_stage.py ``title_shot`` / ``read_titles`` / ``Catalog.title_rows`` / ``prepare``).

Why (the owner, 2026-12-07: on the PC about half of the pictures came out right, Claude on the Mac nearly all): over the
PC's 16 tasks every style the stage decided was right; it missed pictures not on the PC, and screenshots of our own item
pages whose style was not among the index's candidates although the item's title was printed on them.  Five real 淘宝
screenshots read by OCR on the Mac: the right title's character pairs 0.89–0.96 found, the next style's at most 0.48
(those pictures stay out of the repo).  Here the words the bot read off a picture are given as its ``words``, as
tests/test_prm_task_huopan_zoom_worker.py does.  Every title, code, price and line here is made up, shaped like the shop's
(「ACE7CN <long name> <more words>」, titles sharing words: 翻檐, 渔夫帽, 灯芯绒, 雪国…).

What these cannot prove: the PC's OCR of a real screenshot (how many characters of a title it misreads) and whether the
PC's catalogue has a listing's title (a listing made after its last sync: the hat index's titles stand in).
"""

import json
import os
import subprocess
import time
from pathlib import Path

import pytest

from test_prm_worker import worker  # noqa: F401
from test_prm_platform_worker import node  # noqa: F401
from test_prm_tasks_worker import REC, RECEIVER_LINE, extract  # noqa: F401
from test_prm_draft_context_worker import hat
from test_prm_task_pictures_worker import notes_of

ROOT = Path(__file__).resolve().parents[1]
ACCOUNT = "test_daren_01"
STYLES = {n: f"A72699030{n:02d}" for n in range(1, 9)}
FAMILY = {n: f"ACE7CN2026990300{n:02d}" for n in range(1, 9)}
# n: (title, price, [(letter, colour, the SKU's name)]); 6 and 7 one listing (two styles: names neither); 8 only on 淘宝
TITLES = {
    1: "ACE7CN 北欧测试雪国复古飞行护耳帽 秋冬御寒针织系带冷帽出游造型帽",
    2: "ACE7CN 北欧测试极地雪国御寒毛绒狩猎帽 休闲保暖卷毛造型马术帽子女",
    3: "ACE7CN 都市测试复古小众设计款翻檐丝绒渔夫帽 多造型大檐翻边造型帽",
    4: "ACE7CN 日本测试小众慵懒翻檐信封帽 灯芯绒渔夫帽明星款翻边造型帽子",
    5: "ACE7CN 日本测试经典信封造型翻檐渔夫帽 灯芯绒翻边帽休闲小脸帽子",
    6: "ACE7CN 英伦测试人字纹翻檐渔夫帽 慵懒灯芯绒信封帽 两款合集",
    8: "ACE7CN 中世纪测试欧洲宫廷礼帽 手捏花系带造型庄园帽出游毛毡帽",
}
COLOURS = {1: [("A", "深灰", "深灰 均码"), ("C", "奶茶米", "奶茶米 均码")],
           2: [("A", "黑色", "黑色 均码"), ("B", "灰色", "灰色 均码")],
           3: [("A", "焦糖色", "焦糖色 M")],
           4: [("A", "黑色", "黑色 M")],
           5: [("A", "卡其", "卡其 M")],
           6: [("A", "灰色", "灰色 M")],
           7: [("A", "黑色", "黑色 M")],
           8: [("A", "棕咖色", "棕咖色 均码"), ("B", "黑色", "黑色 均码")]}
PRICE = "270.00"


def code(n, letter="A"):
    return f"{STYLES[n]}{letter}-F"


def catalog(styles=(1, 2, 3, 4, 5, 6)):
    """The 抖店 catalogue (made up): one listing a style, 6 and 7 together in one listing (a 「两款合集」)."""
    items = []
    for n in styles:
        if n == 7:
            continue
        sold = [*COLOURS[n], *(COLOURS[7] if n == 6 else [])]
        items.append({"id": f"300000000000000{n:02d}", "title": TITLES[n], "price": PRICE,
                      "skus": [{"id": f"31000000000000{n:02d}{i}", "code": code(7 if n == 6 and i >= len(COLOURS[6])
                                                                                 else n, letter),
                                "name": sku, "price": PRICE}
                               for i, (letter, _, sku) in enumerate(sold)]})
    return {"version": 1, "synced_at": time.time(), "platforms": {"dy": {"ok": True, "items": items}}}


def skus():
    return {STYLES[n]: [{"code": code(n, letter), "colour": f"颜色:{colour}"} for letter, colour, _ in cols]
            for n, cols in COLOURS.items()}


def ihat(n, score, *letters):
    """A hat of the index's ranking: style n, its colours ``letters`` in that order."""
    by = {letter: colour for letter, colour, _ in COLOURS[n]}
    return hat(FAMILY[n], TITLES[n][7:15], score, *((by[x], code(n, x), 2.0 + 15 * i) for i, x in enumerate(letters)))


def page(n, *, title=None, chip="", extra=""):
    """The words the bot reads off a phone screenshot of our item page: the status bar, the gallery's count, the sale's
    banner, the prices, the title over two lines (as the page wraps it), the page's buttons."""
    t = TITLES[n] if title is None else title
    head, tail = t[: len(t) * 2 // 3], t[len(t) * 2 // 3:]
    return (f"13:28 / 99+ / 5/5 / {chip + ' / ' if chip else ''}双12狂欢节 / 12月14日24点结束 / "
            f"店铺优惠后¥237|优惠前¥270 / 已售 34 / 官方立减12%省33元 / {head} / {tail} / 送礼 / "
            f"店铺一年回头客9千 / 加入购物车 / 领券购买 / 店铺 / 客服{(' / ' + extra) if extra else ''}")


def cat_of(worker, styles=(1, 2, 3, 4, 5, 6), titles=None):  # noqa: F811
    return worker.task_stage.Catalog(catalog(styles), skus(), (), titles=titles)


def run(worker, photos, *, cat, pick=None, sure=None, reserved=None):  # noqa: F811
    t = worker.task_stage
    real = t.extract
    t.extract = lambda asker, ls: (extract(REC), True)
    try:
        return t.prepare({"lines": [{"at": 1, "who": "her", "text": RECEIVER_LINE}], "answered": {}, "task": {"id": 7},
                          "deal_accounts": [{"platform": "DY", "account": ACCOUNT, "uid": "", "source": "deal"}]},
                         asker={"host": "h", "model": "m", "key": "k"}, find=lambda s: {"searches": []}, photos=photos,
                         sure=sure or (lambda e: bool(e.get("hats")) and not e.get("error") and e.get("sure", True)),
                         sure_codes=lambda e: [e["hats"][0]["colours"][0]["codes"][0]], pick=pick, picture_url=None,
                         cat=cat, couriers=["ZTO"], **({"reserved": reserved} if reserved is not None else {}))
    finally:
        t.extract = real


def photo(no, hats, words, sure=False):
    return {"no": no, "name": f"p{no}.jpg", "rel": f"inbox/job-1/p{no}.jpg", "hats": hats, "sure": sure,
            "words": words}


def asked(seen):
    def pick(entry):
        seen.append([h["family"] for h in entry["hats"]])
        return {"picks": [{"family": entry["hats"][0]["family"]}] * 2}, ""
    return pick


WRONG = [ihat(5, 1.16, "A"), ihat(2, 1.155, "A"), ihat(1, 1.15, "A")]     # (the index's three wrong look-alikes)


# ── the words: which listing's title a picture prints ───────────────────────────────────────────────────────────────

def test_a_title_printed_on_a_page_names_its_style_through_ocr_noise(worker):  # noqa: F811
    t = worker.task_stage
    cat = cat_of(worker)
    got = t.title_shot(page(4), cat)                                       # (one pair lost where the page wraps it)
    assert (got["style"], got["name"]) == (STYLES[4], "日本测试小众慵懒翻檐信封帽") and got["score"] >= 0.9
    title = TITLES[3]
    variants = {
        "two characters misread": title.replace("丝绒", "丝线").replace("大檐", "大擔"),
        "one character missed": title.replace("小众", "小"),
        "the brand read apart": title.replace("ACE7CN", "A / CE7CN"),
        "spaces and a fullwidth slash": title.replace(" ", "  ").replace("多造型", "多／造型"),
    }
    for why, words in variants.items():
        got = t.title_shot(page(3, title=words), cat)
        assert got.get("style") == STYLES[3] and got["score"] >= t.TITLE_SCORE, (why, got)
    # a title sharing many words with another (4 and 5: 日本, 信封, 翻檐, 灯芯绒, 渔夫帽) names only its own
    assert t.title_shot(page(5), cat)["style"] == STYLES[5]


def test_no_title_two_titles_a_cut_title_or_a_shared_listing_name_no_style(worker):  # noqa: F811
    t = worker.task_stage
    cat = cat_of(worker)
    assert t.title_shot("", cat) == {} and t.title_shot(None, cat) == {}
    assert t.title_shot("13:28 / 99+ / 加入购物车 / 领券购买 / 店铺 / 客服", cat) == {}
    # another shop's item page: nothing of ours
    assert t.title_shot(page(1, title="某某品牌 法式复古羊毛贝雷帽 秋冬画家帽"), cat) == {}
    # a list of our items (two titles on it): no style, both said
    two = t.title_shot(page(1, extra=TITLES[2]), cat)
    assert set(two["two"]) == {STYLES[1], STYLES[2]} and "style" not in two
    # the title cut short at 「…」 (a list's card): too little of it, no style
    assert t.title_shot(page(3, title=TITLES[3][:14] + "…"), cat) == {}
    # the listing that sells two styles (a 「两款合集」) names neither
    assert t.title_shot(page(6), cat) == {}
    # a title too short (its pairs, the brand aside) never names one
    short = t.Catalog({"version": 1, "synced_at": time.time(), "platforms": {"dy": {"ok": True, "items": [
        {"id": "1", "title": "ACE7CN 测试帽", "price": PRICE, "skus": [{"id": "2", "code": code(1), "name": "x"}]}]}}})
    assert t.title_shot("ACE7CN 测试帽 / ¥270", short) == {}


def test_a_near_tie_between_two_styles_names_none(worker, monkeypatch):  # noqa: F811
    t = worker.task_stage
    cat = cat_of(worker)
    got = t.title_shot(page(4), cat)
    rival = max(len(g & t._grams(page(4))) / len(g) for g, _ in cat.title_rows()[STYLES[5]])
    assert got["score"] - rival >= t.TITLE_MARGIN
    monkeypatch.setattr(t, "TITLE_MARGIN", got["score"] - rival + 0.01)
    assert t.title_shot(page(4), cat) == {}


def test_the_hat_index_s_titles_count_too_its_taobao_ones_and_one_style_rows_only(worker, tmp_path):  # noqa: F811
    t = worker.task_stage
    index = tmp_path / "hat-index"
    index.mkdir()
    rows = [{"kind": "shop", "platform": "tb", "pid": "9001", "title": TITLES[8], "codes": [code(8, "A")],
             "styles": [FAMILY[8]]},
            {"kind": "shop", "platform": "tb", "pid": "9002", "title": TITLES[6], "codes": [code(6), code(7)],
             "styles": [FAMILY[6], FAMILY[7]]},                              # (two styles: names neither)
            {"kind": "sku", "title": "测试", "codes": [code(1)]}, {"kind": "shop", "codes": [code(2)]}]
    (index / "entries.json").write_text(json.dumps(rows, ensure_ascii=False), encoding="utf-8")
    titles = t.read_titles(index)
    assert titles == [(STYLES[8], TITLES[8])]
    assert t.read_titles(tmp_path / "nowhere") == [] and t.read_titles(None) == []
    # the catalogue has no listing of 8 (淘宝 only): its title read off a screenshot names it by the index's title
    assert t.title_shot(page(8), cat_of(worker)) == {}
    assert t.title_shot(page(8), cat_of(worker, titles=titles))["style"] == STYLES[8]
    # read again when the file changes
    rows[0]["title"] = TITLES[1]
    (index / "entries.json").write_text(json.dumps(rows, ensure_ascii=False), encoding="utf-8")
    os.utime(index / "entries.json", (time.time() + 5, time.time() + 5))
    assert t.read_titles(index) == [(STYLES[8], TITLES[1])]


# ── prepare: the title decides a picture the index is not sure of ───────────────────────────────────────────────────

def test_a_screenshot_the_index_missed_is_its_title_s_style_held_and_no_model_pick_is_asked(worker):  # noqa: F811
    t = worker.task_stage
    seen = []
    out = run(worker, [photo(1, WRONG, page(3, chip="焦糖色 M"))], cat=cat_of(worker), pick=asked(seen))
    assert seen == []                                                      # (the model was not asked)
    assert [(i["code"], i["how"], i["held"]) for i in out["items"]] == [(code(3), t.TITLE_HOW, True)]
    assert out["unresolved"] == []
    # without a title on it: as before (the model picks among the index's candidates)
    seen = []
    out = run(worker, [photo(1, WRONG, "13:28 / 99+ / 加入购物车")], cat=cat_of(worker), pick=asked(seen))
    assert len(seen) == 1 and out["items"][0]["how"] == "模型比图两次一致"


def test_the_title_s_style_among_the_index_s_candidates_takes_the_index_s_colour(worker):  # noqa: F811
    t = worker.task_stage
    hats = [ihat(2, 1.16, "B", "A"), ihat(5, 1.155, "A")]              # (2 second in the ranking, grey first)
    out = run(worker, [photo(1, hats[::-1], page(2))], cat=cat_of(worker), pick=asked([]))
    assert [(i["code"], i["how"]) for i in out["items"]] == [(code(2, "B"), t.TITLE_HOW)]


def test_the_index_sure_of_that_style_is_as_before_and_sure_of_another_asks_with_both(worker):  # noqa: F811
    t = worker.task_stage
    out = run(worker, [photo(1, [ihat(3, 2.3, "A")], page(3), sure=True)], cat=cat_of(worker))
    assert [(i["code"], i["how"], i["held"]) for i in out["items"]] == [(code(3), "对图有把握", False)]
    out = run(worker, [photo(1, [ihat(5, 2.3, "A")], page(3), sure=True)], cat=cat_of(worker))
    assert out["items"] == []
    [u] = out["unresolved"]
    assert [x["style"] for x in u["top"]] == [STYLES[3], STYLES[5]]
    assert u["why"] == t.TITLE_INDEX_OFF.format(style=STYLES[3], name=t._title_name(TITLES[3]), index=STYLES[5])


def test_a_style_her_shop_does_not_sell_and_a_reserved_style_are_said(worker):  # noqa: F811
    t = worker.task_stage
    titles = [(STYLES[8], TITLES[8])]
    out = run(worker, [photo(1, WRONG, page(8))], cat=cat_of(worker, titles=titles), pick=asked([]))
    assert out["items"] == []
    assert [(u["no"], [x["style"] for x in u["top"]], u["why"]) for u in out["unresolved"]] == [
        (1, [STYLES[8]], t.TITLE_NOT_SOLD.format(style=STYLES[8], name="中世纪测试欧洲宫廷礼帽"))]
    # a 独享款's page: said, nothing in its place
    note = "留给测试达人"

    def reserved(code_, style, item_id, ids):
        return f"{STYLES[3]} 是独享款（{note}）" if (style or code_[:11]) == STYLES[3] else ""
    out = run(worker, [photo(1, WRONG, page(3))], cat=cat_of(worker), pick=asked([]), reserved=reserved)
    assert out["items"] == [] and out["unresolved"] == []
    assert note in notes_of(out)[1][0]


def test_a_list_screenshot_with_two_titles_goes_on_as_before_and_says_so(worker):  # noqa: F811
    seen = []
    out = run(worker, [photo(1, WRONG, page(1, extra=TITLES[2]))], cat=cat_of(worker), pick=asked(seen))
    assert len(seen) == 1                                                  # (the model asked, as before)
    assert any("截图上有两款的标题" in n for n in out["notes"])


def test_the_bot_says_the_new_way_as_the_worker_writes_it():
    from src.prm import tasks as bot_tasks
    from tools.claude_relay import task_stage as ts
    assert bot_tasks.TITLE_HOW == ts.TITLE_HOW and bot_tasks.HOW_WORDS[bot_tasks.TITLE_HOW] == ts.TITLE_HOW


def test_the_title_steps_run_on_the_macs_python_39(tmp_path):
    """Mac 自带的 Python 3.9 (``-I``) runs ``title_shot`` and ``read_titles``."""
    python = "/usr/bin/python3"
    if not os.path.exists(python):
        pytest.skip("no system python3")
    index = tmp_path / "idx"
    index.mkdir()
    (index / "entries.json").write_text(json.dumps([{"kind": "shop", "title": TITLES[8], "codes": [code(8)]}],
                                                   ensure_ascii=False), encoding="utf-8")
    script = tmp_path / "smoke.py"
    script.write_text(
        "import importlib.util\n"
        f"spec = importlib.util.spec_from_file_location('t', {str(ROOT / 'tools/claude_relay/task_stage.py')!a})\n"
        "t = importlib.util.module_from_spec(spec); spec.loader.exec_module(t)\n"
        f"cat = t.Catalog({catalog()!a}, None, (), titles=t.read_titles({str(index)!a}))\n"
        f"assert t.title_shot({page(4)!a}, cat)['style'] == {STYLES[4]!a}\n"
        f"assert t.title_shot({page(8)!a}, cat)['style'] == {STYLES[8]!a}\n"
        "print('ok')\n", encoding="utf-8")
    env = {"PATH": os.environ.get("PATH", ""), "HOME": str(tmp_path)}
    got = subprocess.run([python, "-I", str(script)], capture_output=True, text=True, timeout=60, cwd=tmp_path, env=env)
    assert got.returncode == 0, got.stderr
    assert got.stdout.strip() == "ok"
