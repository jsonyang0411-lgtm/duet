"""「做事」：管理员说大白话改任务, the worker's side (the bot's PRM_TASK_WORDS, 2026-12-01; tools/claude_relay/task_stage.py
``understand`` / ``resolve_words`` / ``check_words`` / ``words_view``, worker.py ``do_task_words_job``).

DeepSeek only translates the admin's sentence into operations of a fixed vocabulary; the code checks each one against the
task and the shop's catalogue before it leaves the worker, and the model never gives a code.  These run the real worker
against the fake DeepSeek of tests/test_prm_tasks_worker.py (on 127.0.0.1: ``task_stage.ASK_URL``, tests only); the relay
and the PRM service are real end to end.  Every name, code, title and line is made up.
"""

import json
import os
import subprocess
import time

import pytest

from test_prm_worker import CREATOR, ROOT, run_one, worker  # noqa: F401
from test_prm_platform_worker import node  # noqa: F401
from test_prm_tasks_worker import (ACCOUNT, KEY, FakeDeepSeek, deepseek, hats, mac_settings, make_bot,  # noqa: F401
                                   workspace)
from test_prm_tasks import prepared, top

from src.prm import task_words as tw
from src.prm import tasks as ts
from src.relay.service import job_meta

BERET, BERET_2, BUCKET, TOP_HAT = "A7269902001", "A7269902003", "A7269902007", "A7269902005"
SKUS = {BERET: [{"code": f"{BERET}A-F", "colour": "颜色:白色"}, {"code": f"{BERET}B-F", "colour": "颜色:咖啡"},
                {"code": f"{BERET}C-F", "colour": "颜色:黑色"}],
        BUCKET: [{"code": f"{BUCKET}C-F", "colour": "颜色:黑色"}, {"code": f"{BUCKET}D-F", "colour": "颜色:米色"}],
        BERET_2: [{"code": f"{BERET_2}A-F", "colour": "颜色:黑色"}],
        TOP_HAT: [{"code": f"{TOP_HAT}A-F", "colour": "颜色:驼色"}, {"code": f"{TOP_HAT}A-M", "colour": "颜色:驼色"}]}
SENTENCE = "1、2、3 是同一款贝雷帽，白、咖啡、黑；漏了第 8 张米色；地址改成公司"
WORDS_KEY = "翻成下面这几种固定的改动"


def catalog() -> dict:
    """The shop's catalogue (kb/products.json): two berets (「贝雷帽」 names both), a bucket hat, a top hat with two
    sizes of one colour; 小红书 sells only the top hat."""
    def item(n, title, style, colours):
        return {"id": f"37000000000000{n:05d}", "title": title, "price": "220.00",
                "skus": [{"id": f"17000000000{n:05d}{k}", "code": f"{style}{suffix}", "name": f"均码{colour}",
                          "price": "220.00"} for k, (suffix, colour) in enumerate(colours)]}
    return {"version": 1, "synced_at": 1761400000.0, "platforms": {
        "dy": {"ok": True, "items": [item(1, "测试贝雷帽 秋冬", BERET, [("A-F", "白色"), ("B-F", "咖啡"), ("C-F", "黑色")]),
                                     item(2, "测试渔夫帽 夏季", BUCKET, [("C-F", "黑色"), ("D-F", "米色")]),
                                     item(3, "测试贝雷帽 羊毛", BERET_2, [("A-F", "黑色")]),
                                     item(4, "测试礼帽", TOP_HAT, [("A-F", "驼色"), ("A-M", "驼色")])]},
        "xhs": {"ok": True, "items": [item(5, "测试礼帽", TOP_HAT, [("A-F", "驼色")])]}}}


def owner_meta(said=SENTENCE, platform="DY", courier="ZTO", couriers=("ZTO", "SF")):
    """What the bot sends for the owner's case (src/prm/task_words.py ``_meta``): pictures 1–3 not sure (a beret or a
    top hat), picture 7 a black bucket hat, picture 8 the very same hat as picture 7."""
    unsure = {"choices": {"a": BERET, "b": TOP_HAT}, "unsure": True, "why": ""}
    return {"op": tw.WORDS_OP, "task": {"id": 4}, "said": said,
            "pictures": [{"no": 1, "hats": [], **unsure}, {"no": 2, "hats": [], **unsure}, {"no": 3, "hats": [], **unsure},
                         {"no": 7, "hats": [{"code": f"{BUCKET}C-F", "colour": "黑色", "style": BUCKET}]},
                         {"no": 8, "hats": [], "same": f"{BUCKET}C-F", "style": BUCKET}],
            "extra": [], "removed": [], "courier": courier, "couriers": list(couriers), "platform": platform,
            "titles": {BERET: "测试贝雷帽"}}


OWNER_OPS = {"ops": [{"op": "picture", "no": n, "style": "贝雷帽", "colours": [c], "codes": []}
                     for n, c in ((1, "白"), (2, "咖啡"), (3, "黑"))]
             + [{"op": "picture", "no": 8, "style": "", "colours": ["米色"], "codes": []}],
             "cannot": [{"said": "地址改成公司", "why": "这里改不了地址"}]}


@pytest.fixture
def ds(deepseek, monkeypatch):
    monkeypatch.setitem(FakeDeepSeek.KEYS, "words", WORDS_KEY)
    return deepseek


@pytest.fixture
def cat(worker):  # noqa: F811
    return worker.task_stage.Catalog(catalog(), SKUS, ())


ASKER = {"host": "api.deepseek.com", "model": "deepseek-chat", "key": KEY}


# ── both sides name the op alike ─────────────────────────────────────────────────────────────────────────────

def test_both_sides_name_the_op_and_its_limits_alike(worker):  # noqa: F811
    t = worker.task_stage
    assert worker.TASK_WORDS_OP == t.WORDS_OP == tw.WORDS_OP == ts.WORDS_OP
    assert t.WORDS_CHARS == tw.WORDS_CHARS and t.WORDS_MAX == tw.CHANGES_MAX
    assert set(t.COURIERS.values()) == set(tw._COURIERS)
    assert set(ts.COURIER_CODES.values()) == set(tw._COURIERS)


# ── the request and the checks ───────────────────────────────────────────────────────────────────────────────

def test_the_owners_sentence_is_one_request_and_every_operation_is_checked_into_codes(worker, ds, cat):  # noqa: F811
    """One request (the small model, temperature 0, no thinking, the key only in its header) with the sentence and the
    task's pictures by number; the model's 「贝雷帽」 is the one beret among each picture's own candidates, its colour
    words the style's colours in the catalogue, picture 8's style the hat it is the same one as; the address is 「没看懂」
    with the model's why, quoting the admin's own words."""
    ds.answers["words"] = OWNER_OPS
    out = worker.task_stage.understand(ASKER, owner_meta(), cat, couriers=["ZTO", "SF"])
    assert out == {"ok": True, "why": "", "cut": 0, "unclear_cut": 0, "changes": [
        {"verb": "code", "no": 1, "codes": [{"code": f"{BERET}A-F", "colour": "白色", "title": "测试贝雷帽"}]},
        {"verb": "code", "no": 2, "codes": [{"code": f"{BERET}B-F", "colour": "咖啡", "title": "测试贝雷帽"}]},
        {"verb": "code", "no": 3, "codes": [{"code": f"{BERET}C-F", "colour": "黑色", "title": "测试贝雷帽"}]},
        {"verb": "code", "no": 8, "codes": [{"code": f"{BUCKET}D-F", "colour": "米色", "title": "测试渔夫帽 夏季"}]}],
        "unclear": [{"said": "地址改成公司", "why": "这里改不了地址"}]}
    [req] = ds.of("words")
    body = req["body"]
    assert body["temperature"] == 0 and body["thinking"] == {"type": "disabled"} and body["model"] == "deepseek-chat"
    assert req["auth"] == "Bearer " + KEY and KEY not in req["text"]
    assert f"运营说的：「{SENTENCE}」" in req["text"]
    assert f"- 第 1 张图：认不准，候选 a = {BERET}「测试贝雷帽」，b = {TOP_HAT}「测试礼帽」" in req["text"]
    assert f"- 第 7 张图：现在寄 {BUCKET}C-F 黑色（款 {BUCKET}「测试渔夫帽 夏季」）" in req["text"]
    assert f"- 第 8 张图：和单里的 {BUCKET}C-F 是同一顶，没有单独寄" in req["text"] and "- 快递：中通" in req["text"]
    for private in ("王小美", "小美", "〈手机", "某某路", ACCOUNT):
        assert private not in req["text"], private


def resolved(worker, ops, meta=None, cat=None, couriers=("ZTO", "SF"), said=""):  # noqa: F811
    t = worker.task_stage
    return t.resolve_words(t.check_words({"ops": ops, "cannot": []})["ops"], meta or owner_meta(),
                           cat or t.Catalog(catalog(), SKUS, ()), couriers, said)


def test_a_style_named_in_words_that_matches_several_is_never_guessed(worker):  # noqa: F811
    """The picture's own candidates first, then the styles the task has, then the catalogue: 「贝雷帽」 for a picture
    with nothing of its own is the task's one beret; with no beret in the task, the catalogue's two are not guessed
    between."""
    meta = owner_meta()
    meta["pictures"].append({"no": 4, "hats": []})
    assert resolved(worker, [{"op": "picture", "no": 4, "style": "贝雷帽", "colours": ["黑"]}], meta)[0] == [
        {"verb": "code", "no": 4, "codes": [{"code": f"{BERET}C-F", "colour": "黑色", "title": "测试贝雷帽"}]}]
    meta = {**owner_meta(), "pictures": [{"no": 4, "hats": []}], "titles": {}}
    assert resolved(worker, [{"op": "picture", "no": 4, "style": "贝雷帽", "colours": ["黑"]}], meta) == (
        [], [{"said": "", "why": f"「贝雷帽」对上了好几款（{BERET}、{BERET_2}）：写编码或者候选字母"}])
    assert resolved(worker, [{"op": "picture", "no": 4, "style": "羊毛贝雷帽", "colours": ["黑"]}], meta)[0] == []
    one = resolved(worker, [{"op": "picture", "no": 4, "style": "贝雷帽 羊毛", "colours": ["黑"]}], meta)
    assert one[0] == [{"verb": "code", "no": 4, "codes": [{"code": f"{BERET_2}A-F", "colour": "黑色",
                                                           "title": "测试贝雷帽 羊毛"}]}]
    assert resolved(worker, [{"op": "picture", "no": 4, "style": "草帽", "colours": ["黑"]}], meta)[1] == [
        {"said": "", "why": "店里找不到「草帽」这一款：写编码或者候选字母"}]


def test_the_model_never_gives_a_code_and_each_check_names_what_failed(worker):  # noqa: F811
    cases = [
        ([{"op": "picture", "no": 1, "codes": [f"{BERET}A-F"]}], f"{BERET}A-F 不是你写的编码", ""),
        ([{"op": "picture", "no": 1, "codes": ["A7269999999A-F"]}], "店里没有 A7269999999A-F 这个编码（这个平台的店）",
         "第 1 张用 A7269999999A-F"),
        ([{"op": "picture", "no": 9, "style": "a", "colours": ["白"]}], "没有第 9 张图", ""),
        ([{"op": "pick", "no": 1, "mark": "z"}], "第 1 张图没有候选 z", ""),
        ([{"op": "picture", "no": 1, "style": "a", "colours": ["金色"]}],
         f"{BERET} 没有叫「金色」的颜色（有：白色、咖啡、黑色）", ""),
        ([{"op": "picture", "no": 1, "style": "b", "colours": ["驼"]}], "驼色有 2 个编码（尺码不一样）：写编码", ""),
        ([{"op": "add", "style": "第 7 张", "colours": ["黑"]}], f"{BUCKET}C-F 已经在单里了", ""),
        ([{"op": "remove", "code": f"{BERET}A-F"}], f"单里没有 {BERET}A-F", ""),
        ([{"op": "remove", "colours": ["白"]}], "单里没有叫「白」的帽子（有：黑色）", ""),
        ([{"op": "courier", "name": "京东"}], "这台电脑寄样没配京东", ""),
        ([{"op": "courier", "name": "联邦"}], "快递「联邦」认不出", ""),
        ([{"op": "picture", "no": 7, "style": "", "colours": ["黑"]}], "第 7 张图本来就是这样", ""),
        ([{"op": "picture", "no": 2, "style": "", "colours": ["白"]}], "第 2 张图还没定是哪一款：说款名或者候选字母", ""),
        ([{"op": "picture", "no": 8, "style": "第 5 张", "colours": ["白"]}], "没有第 5 张图", ""),
    ]
    for ops, why, said in cases:
        assert resolved(worker, ops, said=said) == ([], [{"said": "", "why": why}]), (ops, why)


def test_each_operation_of_the_vocabulary_becomes_its_change(worker):  # noqa: F811
    ops = [{"op": "pick", "no": 1, "mark": "a"},
           {"op": "picture", "no": 2, "style": "a", "colours": ["咖啡", "黑"]},
           {"op": "colour", "no": 7, "colour": "米色"},
           {"op": "add", "style": "第 7 张", "colours": ["米色"]},
           {"op": "remove", "no": 3},
           {"op": "courier", "name": "顺丰"},
           {"op": "picture", "no": 3, "codes": [f"{BERET}B-F"], "style": ""},
           {"op": "again"}, {"op": "nothing"}]
    changes, unclear = resolved(worker, ops, said=f"第三张 {BERET.lower()}b-f")
    assert unclear == []
    assert changes == [
        {"verb": "mark", "no": 1, "mark": "a", "title": "测试贝雷帽"},
        {"verb": "code", "no": 2, "codes": [{"code": f"{BERET}B-F", "colour": "咖啡", "title": "测试贝雷帽"},
                                            {"code": f"{BERET}C-F", "colour": "黑色", "title": "测试贝雷帽"}]},
        {"verb": "code", "no": 7, "codes": [{"code": f"{BUCKET}D-F", "colour": "米色", "title": "测试渔夫帽 夏季"}]},
        {"verb": "add", "codes": [{"code": f"{BUCKET}D-F", "colour": "米色", "title": "测试渔夫帽 夏季"}],
         "note": "第 7 张图那款"},
        {"verb": "drop", "no": 3},
        {"verb": "courier", "courier": "SF"},
        {"verb": "code", "no": 3, "codes": [{"code": f"{BERET}B-F", "colour": "咖啡", "title": "测试贝雷帽"}]},
        {"verb": "again"}]                                 # (picture 3 twice: the bot keeps the last, ``_checked``)
    with_code = resolved(worker, [{"op": "picture", "no": 3, "style": "a", "codes": [f"{BERET}B-F"]}],
                         said=f"第三张是 {BERET}B-F")
    assert with_code[0] == [{"verb": "code", "no": 3, "codes": [{"code": f"{BERET}B-F", "colour": "咖啡",
                                                                 "title": "测试贝雷帽"}]}]
    removed = resolved(worker, [{"op": "remove", "colours": ["黑色"]}, {"op": "stop"}])
    assert removed == ([{"verb": "remove", "codes": [{"code": f"{BUCKET}C-F", "colour": "黑色", "title": "测试渔夫帽 夏季"}]},
                        {"verb": "stop"}], [])
    also = resolved(worker, [{"op": "picture_add", "no": 7, "style": "", "colours": ["米色"]}])
    assert also == ([{"verb": "also", "no": 7, "codes": [{"code": f"{BUCKET}D-F", "colour": "米色",
                                                          "title": "测试渔夫帽 夏季"}]}], [])


def test_the_right_shops_codes_only(worker):  # noqa: F811
    """Her account is a 小红书 one: only the 小红书 shop's codes; a style that shop does not sell is not sold here."""
    meta = owner_meta(platform="XHS")
    assert resolved(worker, [{"op": "picture", "no": 1, "style": "a", "colours": ["白"]}], meta)[1] == [
        {"said": "", "why": f"店里没在卖 {BERET}"}]
    assert resolved(worker, [{"op": "picture", "no": 1, "style": "b", "colours": ["驼"]}], meta)[0] == [
        {"verb": "code", "no": 1, "codes": [{"code": f"{TOP_HAT}A-F", "colour": "驼色", "title": "测试礼帽"}]}]


def test_what_the_model_answers_is_read_to_shape_and_a_failure_is_never_a_guess(worker, ds, cat):  # noqa: F811
    t = worker.task_stage
    assert t.check_words({"tasks": []}) is None and t.check_words("x") is None
    read = t.check_words({"ops": [{"op": "picture", "no": "2", "colours": "白"}, {"op": "fly"}, "x",
                                  {"op": "pick", "no": True, "mark": "A"}], "cannot": [{"said": "地址", "why": ""}, 3]})
    assert read["ops"][0]["no"] == 2 and read["ops"][0]["colours"] == ["白"] and len(read["ops"]) == 2
    assert read["ops"][1]["no"] is None and read["ops"][1]["mark"] == "a"
    assert read["cannot"] == [{"said": "地址", "why": ""}]
    for answer, why in ((500, "HTTP 500"), ("不是 JSON", "答复读不懂"), ({"tasks": []}, "答复读不懂")):
        ds.answers["words"] = answer
        assert t.understand(ASKER, owner_meta(), cat) == {"ok": False, "changes": [], "unclear": [], "cut": 0,
                                                          "unclear_cut": 0, "why": why}
    ds.answers["words"] = {"ops": [], "cannot": [{"said": "她不是本人", "why": "看不懂"}]}
    assert t.understand(ASKER, owner_meta(said="帮我看看第三张"), cat)["unclear"] == [{"said": "", "why": "看不懂"}]
    assert t.understand(ASKER, owner_meta(said=""), cat) == {"ok": True, "changes": [], "unclear": [], "cut": 0,
                                                             "unclear_cut": 0, "why": "没有话"}


# ── review of c7d7fe9 (2026-12-01): what its proving tests showed, and the right behaviour now ────────────────

def test_more_than_twelve_changes_or_ten_unclear_are_cut_with_a_word(worker, ds, cat):  # noqa: F811
    """Fourteen pictures each given a colour: the worker keeps twelve and says how many more there were (``cut``), the
    same for the not-understood items (``unclear_cut``); the bot carries the counts into its message (CUT_LINE,
    UNCLEAR_MORE): nothing is cut without a word (review #7)."""
    meta = {**owner_meta(said="1 到 14 张都是黑色"),
            "pictures": [{"no": n, "hats": [], "choices": {"a": BERET}} for n in range(1, 15)]}
    ds.answers["words"] = {"ops": [{"op": "picture", "no": n, "style": "a", "colours": ["黑"]} for n in range(1, 15)],
                           "cannot": [{"said": "", "why": f"第 {k} 件事改不了"} for k in range(1, 13)]}
    out = worker.task_stage.understand(ASKER, meta, cat)
    assert len(out["changes"]) == 12 and out["cut"] == 2
    assert len(out["unclear"]) == 10 and out["unclear_cut"] == 2
    changes, unclear, cut, more = tw.TaskWords._checked(None, out, {"pics": list(range(1, 15)), "marks": {}, "order": []})
    assert len(changes) == 12 and cut == 2
    assert len(unclear) == tw.UNCLEAR_MAX and more == 10 - tw.UNCLEAR_MAX + 2
    rows = tw.render(4, changes, unclear, cut=cut, more=more).split("\n")
    assert tw.CUT_LINE.format(n=2, most=12) in rows and tw.UNCLEAR_MORE.format(n=6) in rows
    assert rows[1] == f"1. 第 1 张图：寄 {BERET}C-F 黑色「测试贝雷帽」"


def test_a_code_the_model_writes_as_the_style_is_refused_unless_the_admin_typed_it(worker):  # noqa: F811
    """Picture 4 is unsure between two berets (a, b) and the admin said only 「贝雷帽」: the model writing a style code it
    saw in the view is refused like the words are (review #4); a code the admin typed himself is taken.  The prompt
    says so."""
    meta = {**owner_meta(said="第 4 张是贝雷帽，黑色"),
            "pictures": [{"no": 4, "hats": [], "choices": {"a": BERET, "b": BERET_2}, "unsure": True}]}
    said = "第 4 张是贝雷帽，黑色"
    words = resolved(worker, [{"op": "picture", "no": 4, "style": "贝雷帽", "colours": ["黑"]}], meta, said=said)
    assert words[0] == [] and "对上了好几款" in words[1][0]["why"]
    for style in (BERET_2, f"{BERET_2}A-F"):
        assert resolved(worker, [{"op": "picture", "no": 4, "style": style, "colours": ["黑"]}], meta, said=said) == (
            [], [{"said": "", "why": f"「{style}」不是你写的编码：说款名或者候选字母"}])
    assert resolved(worker, [{"op": "picture", "no": 4, "style": BERET, "colours": []}], meta, said=said)[0] == []
    typed = resolved(worker, [{"op": "picture", "no": 4, "style": BERET_2, "colours": ["黑"]}], meta,
                     said=f"第 4 张是 {BERET_2.lower()} 黑色")
    assert typed == ([{"verb": "code", "no": 4, "codes": [{"code": f"{BERET_2}A-F", "colour": "黑色",
                                                           "title": "测试贝雷帽 羊毛"}]}], [])
    assert "上面列出来的编码不要写进 style" in worker.task_stage.WORDS_PROMPT
    assert "运营原话里一字不差写了编码" in worker.task_stage.WORDS_PROMPT


def test_a_picture_of_two_styles_is_no_style_reference_and_every_line_shows_its_title(worker):  # noqa: F811
    """Picture 7 sends a white beret and a black bucket hat: 「和第 7 张同款」 names neither (unclear, naming both,
    review #3); a line with a note still shows the hat's short title."""
    meta = {**owner_meta(),
            "pictures": [{"no": 4, "hats": []},
                         {"no": 7, "hats": [{"code": f"{BERET}A-F", "colour": "白色", "style": BERET},
                                            {"code": f"{BUCKET}C-F", "colour": "黑色", "style": BUCKET}]}]}
    assert resolved(worker, [{"op": "picture", "no": 4, "style": "第 7 张", "colours": ["黑"]}], meta) == (
        [], [{"said": "", "why": f"第 7 张图有 2 款（{BERET}、{BUCKET}）：说是哪一款"}])
    assert resolved(worker, [{"op": "picture", "no": 7, "style": "", "colours": ["米色"]}], meta)[1][0]["why"].startswith(
        "第 7 张图有 2 款")
    one = {**owner_meta(), "pictures": [{"no": 4, "hats": []},
                                        {"no": 7, "hats": [{"code": f"{BUCKET}C-F", "colour": "黑色", "style": BUCKET}]}]}
    changes, unclear = resolved(worker, [{"op": "picture", "no": 4, "style": "第 7 张", "colours": ["米色"]}], one)
    assert unclear == [] and changes == [{"verb": "code", "no": 4, "note": "第 7 张图那款", "codes": [
        {"code": f"{BUCKET}D-F", "colour": "米色", "title": "测试渔夫帽 夏季"}]}]
    assert tw.render(4, changes, []).split("\n")[1] == f"1. 第 4 张图：寄 {BUCKET}D-F 米色「测试渔夫帽 夏季」（第 7 张图那款）"


def test_removing_by_colour_names_the_colour_exactly(worker):  # noqa: F811
    """「白」 never removes the 米白 hat (review #9): only a colour of the order's that is exactly the word, one hat; else
    unclear, saying the colours there are."""
    meta = {**owner_meta(), "pictures": [{"no": 1, "hats": [{"code": f"{BERET}A-F", "colour": "米白", "style": BERET}]},
                                         {"no": 7, "hats": [{"code": f"{BUCKET}C-F", "colour": "黑色",
                                                             "style": BUCKET}]}]}
    assert resolved(worker, [{"op": "remove", "colours": ["白色"]}], meta) == (
        [], [{"said": "", "why": "单里没有叫「白色」的帽子（有：米白、黑色）"}])
    assert resolved(worker, [{"op": "remove", "colours": ["米白"]}], meta) == (
        [{"verb": "remove", "codes": [{"code": f"{BERET}A-F", "colour": "米白", "title": "测试贝雷帽"}]}], [])
    two = {**meta, "pictures": [*meta["pictures"], {"no": 8, "hats": [{"code": f"{BERET_2}A-F", "colour": "黑色",
                                                                        "style": BERET_2}]}]}
    assert resolved(worker, [{"op": "remove", "colours": ["黑"]}], two) == (
        [], [{"said": "", "why": "单里有 2 顶「黑」的：写编码"}])


def test_a_merged_listings_title_names_none_of_its_styles(worker):  # noqa: F811
    """A listing that sells SKUs of two styles (a merged link) gives its title to neither (review #6): 「渔夫帽」 for a
    picture whose own candidates are the beret and the top hat is the shop's one bucket hat, not the beret."""
    t = worker.task_stage
    cat = catalog()
    cat["platforms"]["dy"]["items"].append(
        {"id": "3700000000000000009", "title": "【测试专属】贝雷帽渔夫帽合集", "price": "220.00",
         "skus": [{"id": "1700000000000091", "code": f"{BERET}C-F", "name": "黑色贝雷帽", "price": "220.00"},
                  {"id": "1700000000000092", "code": f"{BUCKET}C-F", "name": "黑色渔夫帽", "price": "220.00"}]})
    catalogue = t.Catalog(cat, SKUS, ())
    meta = {**owner_meta(), "pictures": [{"no": 4, "hats": [], "choices": {"a": BERET, "b": TOP_HAT}}]}
    assert "【测试专属】贝雷帽渔夫帽合集" not in t._style_titles(catalogue, meta).get(BERET, set())
    assert resolved(worker, [{"op": "picture", "no": 4, "style": "渔夫帽", "colours": ["黑"]}], meta, catalogue) == (
        [{"verb": "code", "no": 4, "codes": [{"code": f"{BUCKET}C-F", "colour": "黑色", "title": "测试渔夫帽 夏季"}]}], [])


def test_the_view_shows_the_admins_answers_not_yet_prepared(worker):  # noqa: F811
    """What the bot sends is the task as it will be (review #5c): the picture he gave codes (「运营回过的」), the style he
    picked, the hats he added, the codes he took out, the courier he asked for; a picture whose style he picked but
    whose colour is not settled takes no 「再加」 yet."""
    t = worker.task_stage
    meta = {**owner_meta(courier="SF"), "courier_answered": True, "removed": [f"{BUCKET}C-F"],
            "pictures": [{"no": 1, "hats": [], "pick": BERET, "answered": True, "choices": {"a": BERET, "b": TOP_HAT}},
                         {"no": 2, "hats": [{"code": f"{BERET}B-F", "colour": "", "style": BERET}], "answered": True},
                         {"no": 7, "hats": []}],
            "extra": [{"code": f"{BUCKET}D-F", "colour": "", "style": BUCKET, "answered": True}]}
    view = t.words_view(meta, t.Catalog(catalog(), SKUS, ()))
    assert f"- 第 1 张图：寄 {BERET}「测试贝雷帽」那款，颜色还没定（运营回过的）" in view
    assert f"- 第 2 张图：现在寄 {BERET}B-F（款 {BERET}「测试贝雷帽」）（运营回过的）" in view
    assert "- 第 7 张图：单里没有它" in view
    assert f"- 不跟图的：{BUCKET}D-F（运营回过的）" in view
    assert f"- 运营去掉过的：{BUCKET}C-F" in view and "- 快递：顺丰（运营回过的）" in view
    assert resolved(worker, [{"op": "picture_add", "no": 1, "style": "", "colours": ["黑"]}], meta) == (
        [], [{"said": "", "why": "第 1 张图刚挑了款、颜色还没定：等准备好了再加"}])
    assert resolved(worker, [{"op": "remove", "code": f"{BUCKET}C-F"}], meta) == (
        [], [{"said": "", "why": f"{BUCKET}C-F 已经去掉了"}])


# ── the worker's job ─────────────────────────────────────────────────────────────────────────────────────────

class Client:
    def __init__(self):
        self.beats = []

    def heartbeat(self, job_id, progress=None):
        self.beats.append(progress)
        return {"cancel": False}


def settings_for(tmp_path, workspace, hats, tasks=True):  # noqa: F811
    key = tmp_path / "deepseek.key"
    key.write_text(KEY + "\n", encoding="utf-8")
    key.chmod(0o600)
    (workspace / "kb" / "products.json").write_text(json.dumps(catalog(), ensure_ascii=False), encoding="utf-8")
    (hats.dir / "skus.json").write_text(json.dumps(SKUS, ensure_ascii=False), encoding="utf-8")
    return {**({"tasks": {"enabled": True}} if tasks else {}), "prm_workspace": str(workspace),
            "prm_provider": {"enabled": True, "base_url": "https://api.deepseek.com/anthropic", "key_file": str(key)},
            "draft_context": {"hat_index": str(hats.dir)}, "jst_logistics": ["ZTO", "SF"]}


def test_the_job_reads_the_workers_catalogue_and_answers_in_the_bots_shape(worker, ds, tmp_path, workspace,  # noqa
                                                                         hats):  # noqa: F811
    ds.answers["words"] = OWNER_OPS
    s = settings_for(tmp_path, workspace, hats)
    out = worker.do_job(s, {"id": 9, "kind": "prm", "meta": owner_meta()}, Client(), worker.Stopper(), ("prm",))
    assert out["ok"], out
    answer = json.loads(out["text"])
    assert answer["op"] == tw.WORDS_OP and answer["task"] == 4 and answer["ok"] is True
    assert [c["verb"] for c in answer["changes"]] == ["code"] * 4 and answer["changes"][3]["codes"][0]["code"] == (
        f"{BUCKET}D-F")
    off = worker.do_job(settings_for(tmp_path, workspace, hats, tasks=False),
                        {"id": 10, "kind": "prm", "meta": owner_meta()}, Client(), worker.Stopper(), ("prm",))
    assert not off["ok"] and off["error"] == worker.TASKS_OFF
    assert worker.do_job(s, {"id": 11, "kind": "prm", "meta": {**owner_meta(), "task": {}}}, Client(), worker.Stopper(),
                         ("prm",))["error"] == "任务里没有任务号"


# ── end to end: the real relay, the PRM service and the worker ───────────────────────────────────────────────

def a_task_asking_about_pictures(bot):
    """A task of 小美's whose preparation asked about pictures 1–3 (a beret or a top hat), picture 7 a black bucket hat,
    picture 8 the same hat: its question told to the admin (the preparation's answer written by hand)."""
    party = bot.prm.store.party_by_wxid(CREATOR)
    bot.prm.store.add_creator_link(party["id"], ACCOUNT, platform="dy", source="register")
    deal = bot.prm.store.deal_of(party["id"])
    now = time.time()
    line = {"n": 1, "at": now, "heard": now, "who": "her", "text": "老师能寄这几顶吗", "chat": CREATOR, "files": [], "lost": 0,
            "spotted": True}
    task_id = bot.prm.tasks.spotted(deal, {"kind": "sample_order", "quote": "能寄这几顶吗"}, [line], now)
    bot.prm.tasks._last = 0.0
    bot.prm.tasks.sweep()
    job = bot.relay.next_job(0, ("prm",))
    assert job["meta"]["op"] == ts.PREPARE_OP
    item = {"no": 7, "code": f"{BUCKET}C-F", "style": BUCKET, "how": "对图有把握", "colour": "index", "held": False,
            "picture": "图片-7.jpg", "colour_name": "黑色", "also": [8]}
    unsure = [{"no": n, "picture": f"图片-{n}.jpg", "top": top(("a", BERET, "测试贝雷帽"), ("b", TOP_HAT, "测试礼帽"))}
              for n in (1, 2, 3)]
    assert bot.relay.finish(job["id"], {"ok": True, "duration_s": 3, "text": json.dumps(
        prepared(job, gaps=["pictures"], items=[item], unresolved=unsure), ensure_ascii=False)})
    bot.relay.tick()
    return task_id, told(bot, "认不准")


def told(bot, words):
    bot.prm.boss_groups._told_at = 0.0
    bot.prm.boss_groups.sweep()
    return [t for c, t in bot.texts if c == "wxid_admin" and words in t][-1]


def admin_quotes(bot, content, notice):
    return bot.prm.tasks.quoted({"message_id": f"a{time.time_ns()}", "chat_id": "wxid_admin", "sender_id": "wxid_admin",
                                 "content": content, "msg_type": 49, "is_group": False, "timestamp": time.time(),
                                 "quoted_content": notice})


def test_end_to_end_the_owners_sentence_is_understood_shown_and_applied_once_confirmed(worker, ds, tmp_path, node,  # noqa
                                                                                     hats, workspace):  # noqa: F811
    ds.answers["words"] = OWNER_OPS
    bot = make_bot(tmp_path, prm_task_words="on")
    try:
        task_id, notice = a_task_asking_about_pictures(bot)
        s = mac_settings(bot, node, hats, tmp_path, workspace)
        s["jst_logistics"] = ["ZTO", "SF"]
        (workspace / "kb" / "products.json").write_text(json.dumps(catalog(), ensure_ascii=False), encoding="utf-8")
        (hats.dir / "skus.json").write_text(json.dumps(SKUS, ensure_ascii=False), encoding="utf-8")
        assert admin_quotes(bot, SENTENCE + "，电话13812345678", notice) == tw.ACK.format(task=task_id)
        run_one(worker, bot, s)
        text = told(bot, "我理解为")
        assert text == (f"任务 {task_id} 我理解为：\n"
                        f"1. 第 1 张图：寄 {BERET}A-F 白色「测试贝雷帽」\n"
                        f"2. 第 2 张图：寄 {BERET}B-F 咖啡「测试贝雷帽」\n"
                        f"3. 第 3 张图：寄 {BERET}C-F 黑色「测试贝雷帽」\n"
                        f"4. 第 8 张图：寄 {BUCKET}D-F 米色「测试渔夫帽 夏季」\n"
                        "没看懂：「地址改成公司」（这里改不了地址）\n"
                        "引用这条回「确认」就照这样改、重新准备｜不回就不改")
        [req] = ds.of("words")
        assert "13812345678" not in req["text"] and "〈手机" in req["text"]
        job = [j for j in bot.relay.store.list_jobs(limit=50) if job_meta(j).get("op") == tw.WORDS_OP][-1]
        assert "said" not in json.dumps(job_meta(job), ensure_ascii=False)      # (cut to a summary once answered)
        assert SENTENCE not in str(job.get("result_text"))
        assert admin_quotes(bot, "确认", text).startswith(f"好的，任务 {task_id} 照那条改了 4 处")
        assert bot.prm.store.task(task_id)["fields"]["answered"] == {"codes": {
            "1": [f"{BERET}A-F"], "2": [f"{BERET}B-F"], "3": [f"{BERET}C-F"], "8": [f"{BUCKET}D-F"]}}
    finally:
        bot.prm.stop()
        bot.relay.stop()


def test_end_to_end_a_worker_without_the_op_is_said_once_with_the_fixed_answers(worker, ds, tmp_path, node, hats,  # noqa
                                                                              workspace, monkeypatch):  # noqa: F811
    monkeypatch.setattr(worker, "TASK_WORDS_OP", "an_op_this_worker_does_not_know")     # (a worker of before)
    bot = make_bot(tmp_path, prm_task_words="on")
    try:
        task_id, notice = a_task_asking_about_pictures(bot)
        s = mac_settings(bot, node, hats, tmp_path, workspace)
        admin_quotes(bot, SENTENCE, notice)
        run_one(worker, bot, s)
        said = told(bot, "没能理解")
        assert said.startswith(f"任务 {task_id} 这句我没能理解（{tw.WHY_OLD}），什么都没改：可以照固定的回法回：")
        assert f"「任务 {task_id} 1 a」" in said and ds.of("words") == []
        assert admin_quotes(bot, "第 2 张是黑色的", notice).startswith(f"任务 {task_id} 这句我没能理解（{tw.WHY_OLD}）")
    finally:
        bot.prm.stop()
        bot.relay.stop()


def test_end_to_end_a_worker_not_set_up_for_the_task_stage_says_so(worker, ds, tmp_path, node, hats,  # noqa
                                                                  workspace):  # noqa: F811
    bot = make_bot(tmp_path, prm_task_words="on")
    try:
        task_id, notice = a_task_asking_about_pictures(bot)
        s = mac_settings(bot, node, hats, tmp_path, workspace, tasks=False)
        admin_quotes(bot, SENTENCE, notice)
        run_one(worker, bot, s)
        assert told(bot, "没能理解").startswith(f"任务 {task_id} 这句我没能理解（{worker.TASKS_OFF[:60]}）")
    finally:
        bot.prm.stop()
        bot.relay.stop()


# ── the system Python 3.9 ────────────────────────────────────────────────────────────────────────────────────

def test_the_words_part_runs_on_the_system_python(tmp_path):
    python = "/usr/bin/python3"
    if not os.path.exists(python):
        pytest.skip("no system python3")
    script = tmp_path / "smoke.py"
    script.write_text(
        "import importlib.util, json, sys\n"
        f"spec = importlib.util.spec_from_file_location('t', {str(ROOT / 'tools/claude_relay/task_stage.py')!r})\n"
        "t = importlib.util.module_from_spec(spec); spec.loader.exec_module(t)\n"
        f"cat = t.Catalog(json.loads({json.dumps(catalog(), ensure_ascii=True)!r}), "
        f"json.loads({json.dumps(SKUS, ensure_ascii=True)!r}), ())\n"
        f"meta = json.loads({json.dumps(owner_meta(), ensure_ascii=True)!r})\n"
        f"ops = t.check_words(json.loads({json.dumps(OWNER_OPS, ensure_ascii=True)!r}))['ops']\n"
        "changes, unclear = t.resolve_words(ops, meta, cat, ['ZTO'], meta['said'])\n"
        "assert [c['codes'][0]['code'] for c in changes] == ['A7269902001A-F', 'A7269902001B-F', 'A7269902001C-F', "
        "'A7269902007D-F'], changes\n"
        "assert '\\u7b2c 8 \\u5f20\\u56fe' in t.words_view(meta, cat)\n"
        "assert t.check_words({'ops': [{'op': 'again'}] * 45, 'cannot': []})['ops_cut'] == 5\n"
        "assert t.words_colour({'\\u7c73\\u767d': ['x']}, '\\u767d') is None\n"
        "print('ok', sys.version_info[:2])\n", encoding="utf-8")
    env = {"PATH": os.environ.get("PATH", ""), "HOME": str(tmp_path)}
    run_ = subprocess.run([python, "-I", str(script)], capture_output=True, text=True, timeout=60, cwd=tmp_path, env=env)
    assert run_.returncode == 0, run_.stderr
    assert run_.stdout.startswith("ok")
