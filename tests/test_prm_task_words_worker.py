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
    assert out == {"ok": True, "why": "", "changes": [
        {"verb": "code", "no": 1, "codes": [{"code": f"{BERET}A-F", "colour": "白色"}], "title": "测试贝雷帽"},
        {"verb": "code", "no": 2, "codes": [{"code": f"{BERET}B-F", "colour": "咖啡"}], "title": "测试贝雷帽"},
        {"verb": "code", "no": 3, "codes": [{"code": f"{BERET}C-F", "colour": "黑色"}], "title": "测试贝雷帽"},
        {"verb": "code", "no": 8, "codes": [{"code": f"{BUCKET}D-F", "colour": "米色"}]}],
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
        {"verb": "code", "no": 4, "codes": [{"code": f"{BERET}C-F", "colour": "黑色"}], "title": "测试贝雷帽"}]
    meta = {**owner_meta(), "pictures": [{"no": 4, "hats": []}], "titles": {}}
    assert resolved(worker, [{"op": "picture", "no": 4, "style": "贝雷帽", "colours": ["黑"]}], meta) == (
        [], [{"said": "", "why": f"「贝雷帽」对上了好几款（{BERET}、{BERET_2}）：写编码或者候选字母"}])
    assert resolved(worker, [{"op": "picture", "no": 4, "style": "羊毛贝雷帽", "colours": ["黑"]}], meta)[0] == []
    one = resolved(worker, [{"op": "picture", "no": 4, "style": "贝雷帽 羊毛", "colours": ["黑"]}], meta)
    assert one[0] == [{"verb": "code", "no": 4, "codes": [{"code": f"{BERET_2}A-F", "colour": "黑色"}],
                       "title": "测试贝雷帽 羊毛"}]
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
         f"{BERET} 没有「金色」这个颜色（有：白色、咖啡、黑色）", ""),
        ([{"op": "picture", "no": 1, "style": "b", "colours": ["驼"]}], "驼色有 2 个编码（尺码不一样）：写编码", ""),
        ([{"op": "add", "style": "第 7 张", "colours": ["黑"]}], f"{BUCKET}C-F 已经在单里了", ""),
        ([{"op": "remove", "code": f"{BERET}A-F"}], f"单里没有 {BERET}A-F", ""),
        ([{"op": "remove", "colours": ["白"]}], "单里没有「白」的帽子", ""),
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
        {"verb": "code", "no": 2, "codes": [{"code": f"{BERET}B-F", "colour": "咖啡"}, {"code": f"{BERET}C-F",
                                                                                         "colour": "黑色"}],
         "title": "测试贝雷帽"},
        {"verb": "code", "no": 7, "codes": [{"code": f"{BUCKET}D-F", "colour": "米色"}]},
        {"verb": "add", "codes": [{"code": f"{BUCKET}D-F", "colour": "米色"}], "note": "第 7 张图那款"},
        {"verb": "drop", "no": 3},
        {"verb": "courier", "courier": "SF"},
        {"verb": "code", "no": 3, "codes": [{"code": f"{BERET}B-F", "colour": "咖啡"}], "title": "测试贝雷帽"},
        {"verb": "again"}]                                 # (picture 3 twice: the bot keeps the last, ``_checked``)
    with_code = resolved(worker, [{"op": "picture", "no": 3, "style": "a", "codes": [f"{BERET}B-F"]}],
                         said=f"第三张是 {BERET}B-F")
    assert with_code[0] == [{"verb": "code", "no": 3, "codes": [{"code": f"{BERET}B-F", "colour": "咖啡"}],
                             "title": "测试贝雷帽"}]
    removed = resolved(worker, [{"op": "remove", "colours": ["黑色"]}, {"op": "stop"}])
    assert removed == ([{"verb": "remove", "codes": [{"code": f"{BUCKET}C-F", "colour": "黑色"}]}, {"verb": "stop"}], [])


def test_the_right_shops_codes_only(worker):  # noqa: F811
    """Her account is a 小红书 one: only the 小红书 shop's codes; a style that shop does not sell is not sold here."""
    meta = owner_meta(platform="XHS")
    assert resolved(worker, [{"op": "picture", "no": 1, "style": "a", "colours": ["白"]}], meta)[1] == [
        {"said": "", "why": f"店里没在卖 {BERET}"}]
    assert resolved(worker, [{"op": "picture", "no": 1, "style": "b", "colours": ["驼"]}], meta)[0] == [
        {"verb": "code", "no": 1, "codes": [{"code": f"{TOP_HAT}A-F", "colour": "驼色"}], "title": "测试礼帽"}]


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
        assert t.understand(ASKER, owner_meta(), cat) == {"ok": False, "changes": [], "unclear": [], "why": why}
    ds.answers["words"] = {"ops": [], "cannot": [{"said": "她不是本人", "why": "看不懂"}]}
    assert t.understand(ASKER, owner_meta(said="帮我看看第三张"), cat)["unclear"] == [{"said": "", "why": "看不懂"}]
    assert t.understand(ASKER, owner_meta(said=""), cat) == {"ok": True, "changes": [], "unclear": [], "why": "没有话"}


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
                        f"1. 第 1 张图：{BERET}A-F 白色（测试贝雷帽）\n"
                        f"2. 第 2 张图：{BERET}B-F 咖啡\n"
                        f"3. 第 3 张图：{BERET}C-F 黑色\n"
                        f"4. 第 8 张图：{BUCKET}D-F 米色\n"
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
        "print('ok', sys.version_info[:2])\n", encoding="utf-8")
    env = {"PATH": os.environ.get("PATH", ""), "HOME": str(tmp_path)}
    run_ = subprocess.run([python, "-I", str(script)], capture_output=True, text=True, timeout=60, cwd=tmp_path, env=env)
    assert run_.returncode == 0, run_.stderr
    assert run_.stdout.startswith("ok")
