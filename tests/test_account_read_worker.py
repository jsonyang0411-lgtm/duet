"""达人资料卡 读号 and the account / gap parts of a 「做事」 preparation (2026-12-04), the worker's side
(tools/claude_relay/task_stage.py ``read_tokens`` / ``read_accounts`` / ``read_numbers`` / ``find_account`` /
``loan_said`` / ``last_receiver``, worker.py ``do_account_read_job``).

The owner: an account sent in the group or the private chat, and the bot still asked him for it.  The real cases (shapes
only): her side typed 「口令绑定2个号：昵称甲(id：…)、昵称乙(id：…)」 in the message that opened the task (no label the
patterns know); the boss asked privately 「这个借拍建下单」 after forwarding a magazine shoot's record (no selling account
exists); a second order of a creator asked for her receiver again.  The model only reads; every candidate stands only
in its line as it is and of an account's shape, and is checked in 聚水潭 by the number.  A fake DeepSeek on 127.0.0.1
(test_prm_tasks_worker's), a fake ``find``; every name, number, address and line here is made up.
"""

import json
import os
import subprocess
import unicodedata
from types import SimpleNamespace

import pytest

from test_prm_worker import ROOT, worker  # noqa: F401
from test_prm_tasks_worker import FakeDeepSeek, KEY, REC, RECEIVER_LINE, catalogue, deepseek, extract  # noqa: F401
from test_prm_account_card_users import entry, shaped

from src.prm import account_card as ac
from src.prm import card_use
from src.prm import tasks as ts

NICK_A, NICK_B = "小美", "测试乙"          # (the real case: 昵称甲 is her known name, 昵称乙 her second account)
XHS_A, XHS_B = "mei_host_a", "87654321"
TWO = f"这款12.25播，帮忙完善2个点：2.口令绑定2个号：{NICK_A}(id：{XHS_A})、{NICK_B}(id：{XHS_B}) 3.上播的款式补寄齐色"
ASKER = {"host": "h", "model": "m", "key": "k"}
ROW_A = {"platform": "XHS", "account": XHS_A, "uid": "5f0a1b2c3d4e5f6a7b8c9d01", "nickname": NICK_A, "fans": 2700}
ROW_B = {"platform": "XHS", "account": XHS_B, "uid": "5f0a1b2c3d4e5f6a7b8c9d02", "nickname": NICK_B, "fans": 21000}
LAST = {"name": "王小美", "phone": "〈手机1〉", "province": "广东省", "city": "佛山市", "district": "南海区",
        "address": "某某路100号1栋101"}


def _finder(rows):
    """聚水潭's `jst find` standing in: a search by name finds the rows of that nickname, by no / uid the row of it."""
    asked = []

    def find(searches):
        asked.append([(s["platform"], s["query"], s["by"]) for s in searches])
        return {"searches": [{**s, "candidates": [c for c in rows if c["platform"] == s["platform"] and s["query"] == (
            c.get("nickname") if s["by"] == "name" else c.get("uid") if s["by"] == "uid" else c["account"])],
                              "stopped": None} for s in searches]}
    return find, asked


def found(*items):
    return [{"line": n, "value": v, "platform": p, "nickname": k} for n, v, p, k in items]


def prepared(worker, lines, *, extra=None, rows=(), read=None, fields=None):  # noqa: F811
    """``task_stage.prepare`` on its own: ``lines`` of the task, ``extra`` in the bot's job, 聚水潭 answering ``rows``
    (``_finder``), the reading answering ``read`` (a list of candidates as ``read_found`` gives them; None: never asked:
    the test fails if it is), the extraction standing in (``fields``)."""
    t = worker.task_stage
    find, asked = _finder(list(rows))
    calls = []

    def reading(asker, sent):
        calls.append(sent)
        assert read is not None, "the reading was asked"
        return {"ok": True, "found": list(read), "why": ""}

    real = (t.extract, t.read_accounts)
    t.extract = lambda asker, ls: (extract(**(fields or {})), True)
    t.read_accounts = reading
    try:
        out = t.prepare({"lines": lines, "answered": {"added": ["A7269901001A-F"]}, "deal_accounts": [],
                         **(extra or {})}, asker=ASKER, find=find, photos=[], sure=lambda e: True,
                        sure_codes=lambda e: [], pick=None, picture_url=None, cat=catalogue(worker), couriers=["ZTO"])
    finally:
        t.extract, t.read_accounts = real
    return SimpleNamespace(out=out, asked=asked, calls=calls)


# ── in step with the bot ──────────────────────────────────────────────────────────────────────────────────────────

def test_the_ops_keys_and_the_pre_filter_are_the_bots(worker):  # noqa: F811
    t = worker.task_stage
    assert ac.READ_OP == t.READ_OP == worker.ACCOUNT_READ_OP == "account_read"
    assert (ts.READ_KEY, ts.HERS, ts.LOAN_GUESS) == (t.READ_KEY, t.HERS, t.LOAN_GUESS)
    assert ac.READ_CHARS == t.READ_CHARS and ac.READ_CUE_CHARS == t.READ_CUE_CHARS
    assert ts.RECEIVER_KEYS == t.RECEIVER_KEYS and ts.RECORDS_MAX == t.RECORDS_MAX
    for line in (TWO, "她的小号(mei_second_01)也绑一下", "抖音 mei_dy_0042 那个号", "UID是 5100000000000099",
                 "小红书号：mei_labelled_1", "微信号 mei_wechat_01", "运单号 SF1234567890123", "手机号 13800001234",
                 "编码 A7269901001A-F", "@mei_host_a 看一下", "地址 某某路36号 Alice 楼下", "设备ID：123456789",
                 "我的 id：5100000000000123（抖音的）", "主页链接 https://www.xiaohongshu.com/user/profile/abc",
                 "就这个号吧 abc", "mei_bare_0007", "账号 mei_bare_0006", "今天12.25号播"):
        assert ac.read_tokens(line) == t.read_tokens(line), line
        assert ac.read_snippet(line, ac.read_tokens(line)) == t.read_snippet(line, t.read_tokens(line)), line
    long = "前面" * 200 + TWO
    assert ac.read_snippet(long, [XHS_A]) == t.read_snippet(long, [XHS_A]) and XHS_B in t.read_snippet(long, [XHS_A])
    for value, platform in ((XHS_B, "unknown"), ("5100000000000099", "dy"), ("1234567890", "dy"), (XHS_A, "xhs")):
        assert ac.read_searches(value, "" if platform == "unknown" else platform) == t.read_searches(value, platform)
    # (the words the bot read off a picture are never a line's own)
    assert t.read_tokens("[图片]（图里的字：id mei_ocr_0001）") == []


# ── one request ───────────────────────────────────────────────────────────────────────────────────────────────

def test_one_reading_request_its_shape_and_only_what_stands(worker, deepseek, monkeypatch):  # noqa: F811
    t = worker.task_stage
    monkeypatch.setitem(FakeDeepSeek.KEYS, "read", "找出话里写着的抖音号")
    asker = {"host": "api.deepseek.com", "model": "deepseek-chat", "key": KEY}
    deepseek.answers["read"] = {"accounts": [
        {"line": 1, "value": XHS_A, "platform": "xhs", "nickname": NICK_A, "whose": "hers"},
        {"line": 1, "value": XHS_B, "platform": "?", "nickname": NICK_B, "whose": "hers"},
        {"line": 1, "value": "mei_made_up_9", "platform": "xhs", "whose": "hers"},          # (not in the line)
        {"line": 1, "value": "〈手机1〉", "whose": "hers"}, {"line": 2, "value": "ace_shop_01", "whose": "ours"},
        {"line": 9, "value": XHS_A, "whose": "hers"}, {"line": "1", "value": XHS_A, "whose": "hers"}]}
    got = t.read_accounts(asker, [{"who": "她那边", "text": TWO + " 有事打〈手机1〉"},
                                  {"who": "我们", "text": "我们店的抖音 ace_shop_01 也关注一下"}, {"who": "x", "text": ""}])
    assert got == {"ok": True, "why": "", "found": [
        {"line": 1, "value": XHS_A, "platform": "xhs", "nickname": NICK_A},
        {"line": 1, "value": XHS_B, "platform": "unknown", "nickname": NICK_B}]}
    [request] = deepseek.of("read")
    body = request["body"]
    assert (body["temperature"], body["thinking"], body["max_tokens"]) == (0, {"type": "disabled"}, t.READ_TOKENS)
    assert request["auth"] == "Bearer " + KEY and KEY not in json.dumps(body, ensure_ascii=False)
    assert f"1. [她那边] {TWO} 有事打〈手机1〉" in request["text"] and "2. [我们] 我们店的抖音" in request["text"]
    assert "13800001234" not in request["text"]
    for broken in (500, "not json", {"accounts": "x"}):
        deepseek.answers["read"] = broken
        assert t.read_accounts(asker, [{"who": "她", "text": TWO}])["ok"] is False
    assert t.read_accounts(asker, []) == {"ok": True, "found": [], "why": "没有要读的话"}


def test_the_op_on_the_worker_and_without_tasks_enabled(worker, deepseek, monkeypatch, tmp_path):  # noqa: F811
    monkeypatch.setitem(FakeDeepSeek.KEYS, "read", "找出话里写着的抖音号")
    key_file = tmp_path / "deepseek.key"
    key_file.write_text(KEY + "\n", encoding="utf-8")
    key_file.chmod(0o600)
    settings = {"prm_provider": {"enabled": True, "base_url": "https://api.deepseek.com/anthropic",
                                 "key_file": str(key_file), "config_dir": str(tmp_path / "claude-deepseek")}}
    meta = {"op": worker.ACCOUNT_READ_OP, "lines": [{"who": "她那边", "text": TWO}]}
    off = worker.do_account_read_job(settings, {"id": 7}, None, meta)
    assert off["ok"] is False and off["error"] == worker.TASKS_OFF and deepseek.requests == []
    deepseek.answers["read"] = {"accounts": [{"line": 1, "value": XHS_A, "platform": "xhs", "whose": "hers"}]}
    on = worker.do_account_read_job({**settings, "tasks": {"enabled": True}}, {"id": 8}, None, meta)
    answer = json.loads(on["text"])
    assert on["ok"] and answer["op"] == "account_read" and answer["ok"] is True
    assert [f["value"] for f in answer["found"]] == [XHS_A]
    # (a job of this op with no creator in it never reaches the drafting path of an older worker's: its own op first)
    assert ac.READ_OP == meta["op"]


# ── a preparation: the reading before any name ────────────────────────────────────────────────────────────────

def test_the_real_case_two_accounts_in_the_opening_line_end_in_which_of_hers_never_a_name(worker):  # noqa: F811
    lines = [{"at": 1, "who": "her_side", "text": TWO}, {"at": 2, "who": "her", "text": RECEIVER_LINE}]
    hers_ = {ts.READ_KEY: True, "her_names": [NICK_A]}                 # (小美: her 称呼, the bot's ``her_names``)
    got = prepared(worker, lines, extra=hers_, rows=[ROW_A, ROW_B], fields={"receiver": REC},
                   read=found((1, XHS_A, "xhs", NICK_A), (1, XHS_B, "unknown", NICK_B)))
    out = got.out
    assert [s["text"] for s in got.calls[0]] == [unicodedata.normalize("NFKC", TWO)]
    assert got.calls[0][0]["who"] == "她那边"
    assert got.asked == [[("XHS", XHS_A, "no")], [("XHS", XHS_B, "no"), ("DY", XHS_B, "no")]]   # (no name searched)
    assert out["account"] is None and out["account_how"] == "hers" and "account" in out["gaps"]
    assert [c["account"] for c in out["candidates"]] == [XHS_A, XHS_B]
    # (第四次复查 2026-12-05: 乙 rides along with 甲, whom her name ties: said so, never hers by itself)
    assert [c.get("rider") for c in out["candidates"]] == [None, True]
    assert out["account_why"] == "她那边同一句里发了 2 个号，在聚水潭都核过" and out["searched"] == []
    # one of them in 聚水潭: her account, said to be read
    got = prepared(worker, lines, extra=hers_, rows=[ROW_A], fields={"receiver": REC},
                   read=found((1, XHS_A, "xhs", NICK_A), (1, XHS_B, "unknown", NICK_B)))
    assert got.out["account"] == {**ROW_A, "source": "read", "said_nick": NICK_A, "said_by": "她那边", "tie": "name"}
    assert "account" not in got.out["gaps"]
    # none of them: the names, as before
    got = prepared(worker, lines, extra={ts.READ_KEY: True, "names": ["小美"]}, rows=[], fields={"receiver": REC},
                   read=found((1, XHS_A, "xhs", NICK_A)))
    assert got.asked[0] == [("XHS", XHS_A, "no")] and got.out["account_how"] == "none"
    assert [("XHS", "小美", "name"), ("DY", "小美", "name")] in got.asked
    # the question that stands is not read again
    got = prepared(worker, lines, rows=[ROW_A, ROW_B], fields={"receiver": REC},
                   extra={ts.READ_KEY: True, "looked": {"names": [], "candidates": [ROW_A, ROW_B], "why": "x",
                                                         "how": "hers"}})
    assert got.calls == [] and got.out["account_how"] == "hers" and len(got.out["candidates"]) == 2


def test_without_the_key_nothing_is_read_and_a_typed_number_is_never_read_again(worker):  # noqa: F811
    lines = [{"at": 1, "who": "her_side", "text": TWO}]
    got = prepared(worker, lines, rows=[ROW_A], read=None)               # (no key: the reading is never asked)
    assert got.calls == [] and got.out["account"] is None
    lines = [{"at": 1, "who": "her", "text": f"小红书号：{XHS_A}"}]
    got = prepared(worker, lines, extra={ts.READ_KEY: True}, rows=[ROW_A], read=None)
    assert got.calls == [] and got.out["account"]["source"] == "typed"
    lines = [{"at": 1, "who": "us", "text": TWO}]                        # (our line: not hers to read)
    assert prepared(worker, lines, extra={ts.READ_KEY: True}, read=None).calls == []


def test_two_accounts_of_hers_on_one_platform_on_her_card_are_a_question_of_which(worker):  # noqa: F811
    dy2 = {"platform": "DY", "account": "dy_mei_second", "uid": "", "nickname": "小美二号", "fans": 300}
    dy1 = {"platform": "DY", "account": "dy_mei_first", "uid": "", "nickname": "小美", "fans": 9000}
    card = shaped(entry("dy", "dy_mei_first", state="checked"), entry("dy", "dy_mei_second", state="checked"))
    got = prepared(worker, [{"at": 1, "who": "her", "text": "老师寄样"}], extra={card_use.KEY: card},
                   rows=[dy1, dy2], fields={"receiver": REC})
    assert got.out["account"] is None and got.out["account_how"] == "hers"
    assert [c["account"] for c in got.out["candidates"]] == ["dy_mei_first", "dy_mei_second"]
    assert got.out["account_why"] == "机器人记着她 2 个抖音号，在聚水潭都核过"
    # another platform's entry is no second account of this one: the first, as before
    card = shaped(entry("dy", "dy_mei_first", state="checked"), entry("xhs", XHS_A, state="checked"))
    got = prepared(worker, [{"at": 1, "who": "her", "text": "老师寄样"}], extra={card_use.KEY: card},
                   rows=[dy1, ROW_A], fields={"receiver": REC})
    assert got.out["account"]["account"] == "dy_mei_first" and got.out["account"]["source"] == "card"


# ── a loan is not an account gap ──────────────────────────────────────────────────────────────────────────────

NAMESAKES = [{"platform": "XHS", "account": f"xm_same_{n}", "uid": "", "nickname": "小美", "fans": 100 * n}
             for n in range(1, 4)]


def test_the_bosss_borrow_for_a_shoot_is_a_loan_guess_not_her_account(worker):  # noqa: F811
    t = worker.task_stage
    lines = [{"at": 1, "who": "boss", "text": "〔老板私聊交代〕小杨 这个借拍建下单"}, {"at": 2, "who": "boss", "text": "[图片]"}]
    got = prepared(worker, lines, extra={"names": ["小美"]}, rows=[])
    assert got.out["offline"] == t.LOAN_GUESS == "看着是借样（拍摄用、要归还）"
    assert got.out["gaps"][0] == "boss_word" and "account" not in got.out["gaps"]
    # (review 2026-12-04 N3: namesakes found by her name are the question, as the old branch always had it)
    got = prepared(worker, lines, extra={"names": ["小美"]}, rows=NAMESAKES)
    assert got.out["offline"] == "" and "account" in got.out["gaps"] and len(got.out["candidates"]) == 3
    # her side's record forwarded to her group with a shoot and a return date, the boss asking 「建下单」
    record = ("[聊天记录] 她：演员测试x杂志封面拍摄 拍摄时间：12.06 归还时间：12.09晚寄出 收件地址：某某市某某路1号 王小美 〈手机1〉")
    lines = [{"at": 1, "who": "boss", "text": "〔老板私聊交代〕这个建下单"}]
    got = prepared(worker, lines, extra={"boss_records": [record]}, rows=[])
    assert got.out["offline"] == t.LOAN_GUESS
    for not_loan, extra in (([{"at": 1, "who": "boss", "text": "先下单"}, {"at": 2, "who": "her", "text": "我没有带货号"}], {}),
                            ([{"at": 1, "who": "her", "text": "拍摄时间：12.06 借样"}], {}),        # (no boss)
                            (lines, {"boss_records": ["[聊天记录] 她：12.06 来拿"]}),                # (no loan word)
                            (lines, {"boss_records": [record], "deal_accounts": [
                                {"platform": "XHS", "account": XHS_A, "uid": "", "source": "deal"}]})):
        got = prepared(worker, not_loan, extra={"names": ["小美"], **extra}, rows=NAMESAKES)
        assert got.out["offline"] != t.LOAN_GUESS, not_loan
    # the existing rule wins: the boss's own 「线下」
    got = prepared(worker, [{"at": 1, "who": "boss", "text": "借拍的走线下单"}], rows=NAMESAKES)
    assert got.out["offline"].startswith("老板说「")


# ── her last order's receiver ─────────────────────────────────────────────────────────────────────────────────

def test_her_last_orders_receiver_goes_again_only_when_the_lines_say_none(worker):  # noqa: F811
    t = worker.task_stage
    deal = [{"platform": "DY", "account": "test_daren_01", "uid": "", "source": "deal"}]
    got = prepared(worker, [{"at": 1, "who": "her", "text": "老师再寄这顶"}],
                   extra={"last_receiver": LAST, "deal_accounts": deal})
    assert got.out["receiver_reused"] == {"province": "广东省", "city": "佛山市"}
    assert "receiver" not in got.out["gaps"] and got.out["action"]["receiver"] == LAST
    for extra, fields in (({"last_receiver": LAST, "answered": {"receiver_ask": True, "added": ["A7269901001A-F"]}}, None),
                          ({"last_receiver": {**LAST, "phone": "13800001234"}}, None),
                          ({"last_receiver": {**LAST, "address": "（详细地址已清除）"}}, None),
                          ({"last_receiver": {**LAST, "district": ""}}, None),
                          ({"last_receiver": LAST}, {"receiver": {**REC, "address": ""}}),     # (she said some)
                          ({}, None)):
        got = prepared(worker, [{"at": 1, "who": "her", "text": "老师再寄这顶 广东省 佛山市"}],
                       extra={"deal_accounts": deal, **extra}, fields=fields)
        assert "receiver_reused" not in got.out and "receiver" in got.out["gaps"], extra
    assert t.last_receiver(LAST) == LAST and t.last_receiver(None) is None


# ── review 2026-12-04: a number the model read, a boss's card not sure, a loan, the admin's own answer ───────────

STAR = {"platform": "XHS", "account": "star_2024", "uid": "5f0a1b2c3d4e5f6a7b8c9d09", "nickname": "星星", "fans": 900}


def test_review_n1_a_number_read_that_nothing_ties_to_her_is_a_question_never_her_account(worker):  # noqa: F811
    t = worker.task_stage
    line = "我们另一个达人 星星(id：star_2024) 也想要一顶"
    assert t.read_tokens(line) == ["star_2024"]
    for who in ("her_side", "boss"):
        got = prepared(worker, [{"at": 1, "who": who, "text": line}],
                       extra={ts.READ_KEY: True, "names": ["小美"]}, rows=[STAR], fields={"receiver": REC},
                       read=found((1, "star_2024", "unknown", "星星")))
        out = got.out
        assert out["account"] is None and out["account_how"] == "read" and "account" in out["gaps"], who
        assert [c["account"] for c in out["candidates"]] == ["star_2024"]
        assert out["account_why"] == f"{t.WHO[who]}在聊天里发的号，聚水潭里的昵称和她的名字对不上，不一定是她"
    # her name next to it, and 聚水潭 calls it so: hers; 聚水潭 calls it something else: a question
    mine = [{"at": 1, "who": "her_side", "text": "她的号 小美(id：star_2024)"}]
    got = prepared(worker, mine, extra={ts.READ_KEY: True, "her_names": ["小美"]}, rows=[{**STAR, "nickname": "小美"}],
                   fields={"receiver": REC}, read=found((1, "star_2024", "unknown", "小美")))
    assert got.out["account"]["source"] == "read" and got.out["account"]["said_nick"] == "小美"
    got = prepared(worker, mine, extra={ts.READ_KEY: True, "her_names": ["小美"]}, rows=[STAR],
                   fields={"receiver": REC}, read=found((1, "star_2024", "unknown", "小美")))
    assert got.out["account"] is None and got.out["account_how"] == "read"


def test_review_n1_only_a_line_of_hers_lets_its_other_numbers_ride_along(worker):  # noqa: F811
    boss = [{"at": 1, "who": "boss", "text": TWO}]
    got = prepared(worker, boss, extra={ts.READ_KEY: True, "her_names": [NICK_A]}, rows=[ROW_A, ROW_B],
                   fields={"receiver": REC}, read=found((1, XHS_A, "xhs", NICK_A), (1, XHS_B, "unknown", NICK_B)))
    assert got.out["account"] == {**ROW_A, "source": "read", "said_nick": NICK_A, "said_by": "老板",   # (not 乙)
                                  "tie": "name"}


def test_review_n1_the_model_never_names_a_word_the_pre_filter_did_not_take(worker):  # noqa: F811
    t = worker.task_stage
    text = f"{NICK_A}的id：{XHS_A}，另外 mei_free_word 是暗号"
    got = t.read_found([{"text": text}], t.check_read({"accounts": [
        {"line": 1, "value": XHS_A, "whose": "hers"}, {"line": 1, "value": "mei_free_word", "whose": "hers"}]}))
    assert [f["value"] for f in got] == [XHS_A]
    from src.prm import platforms
    for name in ("小美", " 小 美 ", "抖音-小美", "ＸＩＡＯ美", "Mei\u200b Mei", "小红书—Lucy"):
        assert t.nick_key(name) == platforms.find_key(name), name


def test_review_n2_a_boss_card_that_is_not_sure_only_makes_a_question_also_later(worker):  # noqa: F811
    t = worker.task_stage
    red = {"platform": "XHS", "account": "redno1", "uid": "b" * 24, "nickname": "小红", "fans": 100}
    meta = {"boss_links": [{"name": "小红", "ids": ["b" * 24]}]}
    got = prepared(worker, [{"at": 1, "who": "her", "text": "老师寄样"}], rows=[red], fields={"receiver": REC},
                   extra={**meta, "names": ["小美", "小美穿搭"]})
    out = got.out
    assert out["account"] is None and out["account_how"] == "boss_name" and "account" in out["gaps"]
    assert out["account_why"] == "按老板在群里发的主页的名字「小红」查到 1 位，可主页的名字和群名对不上，不一定是她"
    assert [c["account"] for c in out["candidates"]] == ["redno1"]
    # a later preparation: her names were searched, the boss's name is the question that stands
    looked = {"names": out["searched"], "candidates": out["candidates"], "why": out["account_why"], "how": "boss_name"}
    got = prepared(worker, [{"at": 1, "who": "her", "text": "老师寄样"}], rows=[red], fields={"receiver": REC},
                   extra={**meta, "names": ["小美", "小美穿搭"], "looked": looked})
    assert got.out["account"] is None and got.out["account_how"] == "boss_name" and got.asked == []
    # an older record of the same: only her own names searched before, the boss's name first now: a question too
    got = prepared(worker, [{"at": 1, "who": "her", "text": "老师寄样"}], rows=[red], fields={"receiver": REC},
                   extra={**meta, "names": ["小美", "小美穿搭"], "looked": {"names": ["小美", "小美穿搭"]}})
    assert got.out["account"] is None and got.out["account_how"] == "boss_name"
    assert got.asked == [[("XHS", "小红", "name"), ("DY", "小红", "name")]]
    # the boss's card that IS her name (one of hers): searched as hers, as before
    got = prepared(worker, [{"at": 1, "who": "her", "text": "老师寄样"}], rows=[red], fields={"receiver": REC},
                   extra={**meta, "names": ["小红"], "her_names": ["小红"]})
    assert got.out["account"]["account"] == "redno1" and got.out["account"]["source"] == "name"


@pytest.mark.parametrize("lines, records, loan", [
    ([("boss", "@我们 给她寄几顶"), ("her", "我们拍摄时间12.15，直播12.20")], None, False),     # (a selling creator)
    ([("boss", "安排一下"), ("her_side", "造型那边要看看，拍 12.10 的视频")], None, False),        # (her shoot date)
    ([("boss", "这几款借用她的图做主图，给她寄样")], None, False),                                  # (借用 her picture)
    ([("boss", "这个借拍建下单")], None, True),
    ([("boss", "借用两顶帽子给剧组")], None, True),
    ([("boss", "安排一下，拍摄时间12.15")], None, True),                                           # (his own date)
    ([("boss", "这个建下单")], ["[聊天记录] 她：杂志封面拍摄 拍摄时间：12.06 归还时间：12.09"], True),
    ([("boss", "这个借拍建下单"), ("her", "好的，到时候直播挂车")], None, False),                    # (she sells it)
])
def test_review_n3_a_loan_is_the_bosss_word_never_a_selling_creators_shoot(worker, lines, records, loan):  # noqa: F811
    t = worker.task_stage
    got = t.loan_said([{"who": w, "text": x, "at": 1000 + i, "n": i + 1} for i, (w, x) in enumerate(lines)], records)
    assert got is loan


def test_review_la_the_admins_own_account_wins_over_an_earlier_refusal(worker):  # noqa: F811
    t = worker.task_stage
    uid = "c" * 24
    mei = {"platform": "XHS", "account": "meino1", "uid": uid, "nickname": "小美", "fans": 10}
    find, asked = _finder([mei])
    meta = {"refused": {"keys": ["XHS:meino1"], "uids": [uid]}, "answered": {"account": {"kind": "xhs", "no": "meino1"}}}
    got = t.find_account(find, meta, [], ["小美"])
    assert got["account"] == {**mei, "source": "admin"} and got["how"] == "admin"
    # anything else still never takes a refused account
    got = t.find_account(find, {"refused": meta["refused"]}, [], ["小美"])
    assert got["account"] is None and got["candidates"] == []


# ── review 2026-12-05 (the third review) ─────────────────────────────────────────────────────────────────────────

def test_review_h1_only_the_bots_her_names_tie_a_number_read_never_the_search_names(worker):  # noqa: F811
    """The bot's ``meta.names`` (every piece of her groups' names: 星星 of 「老板、小美、星星」) and the profile links in
    the task's lines (one her side shares may be another creator's) are names to SEARCH by: a number read whose
    聚水潭 nickname is 星星 is a question; an older bot (no ``her_names``): nothing ties by name."""
    t = worker.task_stage
    line = "我们另一个达人 星星(id：star_2024) 也想要一顶 [链接：小红书主页「星星」]"
    for extra in ({"names": ["小美", "星星"], "her_names": ["小美"]}, {"names": ["小美"]},
                  {"names": ["星星"]}):
        got = prepared(worker, [{"at": 1, "who": "her_side", "text": line}], extra={ts.READ_KEY: True, **extra},
                       rows=[STAR], fields={"receiver": REC}, read=found((1, "star_2024", "unknown", "星星")))
        assert got.out["account"] is None and got.out["account_how"] == "read", extra
    assert t.her_names({"names": ["星星"], "boss_links": [{"name": "星星", "ids": [], "sure": True}]}, []) == set()
    # her own name tying it, from the bot's list: hers, said how
    got = prepared(worker, [{"at": 1, "who": "her_side", "text": "她的号 小美(id：star_2024)"}],
                   extra={ts.READ_KEY: True, "her_names": ["小美"]}, rows=[{**STAR, "nickname": "小美"}],
                   fields={"receiver": REC}, read=found((1, "star_2024", "unknown", "小美")))
    assert got.out["account"]["tie"] == "name"


def test_review_l3_a_number_a_sure_boss_links_id_ties_says_so(worker):  # noqa: F811
    t = worker.task_stage
    uid = "5f0a1b2c3d4e5f6a7b8c9d09"
    meta = {"boss_links": [{"name": "", "ids": [uid], "sure": True}]}
    got = t._read_found(*_one_read(t, STAR), ids=frozenset({uid}))
    assert got["account"]["tie"] == "uid" and got["account"]["source"] == "read"
    assert got["account"]["tie"] in ts.READ_TIES and "name" in ts.READ_TIES     # (the bot takes these, in step)
    assert t.boss_links(meta["boss_links"])[0]["sure"] is True


def _one_read(t, row):
    find, _ = _finder([row])
    group = [{"platform": "XHS", "query": row["account"], "by": "no"}]
    return find, [(group, {"nick": row["nickname"], "who": "her_side", "line": 1})], []


def test_review_l4_the_bots_rendering_of_a_link_card_is_none_of_her_selling_words(worker):  # noqa: F811
    t = worker.task_stage
    lines = [{"at": 1, "who": "boss", "text": "这个借拍建下单"},
             {"at": 2, "who": "her", "text": "[链接：小红书主页「小美」]"},
             {"at": 3, "who": "her_side", "text": "[聊天记录：群聊] 小美：[图片]（图里的字：直播间专享）"}]
    assert t.loan_said(lines) is True
    assert t.loan_said([*lines, {"at": 4, "who": "her", "text": "发个链接，我直播挂车"}]) is False


def test_review_l6_another_creators_account_stays_its_own_question(worker):  # noqa: F811
    t = worker.task_stage
    kept = [{"platform": "DY", "account": "test_daren_01", "uid": "", "nickname": "小兰"}]
    got = t.find_account(_finder([])[0], {"looked": {"names": ["小美"], "candidates": kept, "how": "taken",
                                                     "why": ts.TAKEN_WHY}}, [], ["小美"])
    assert got["account"] is None and got["how"] == "taken" and got["why"] == ts.TAKEN_WHY


# ── the Mac's own Python 3.9 ──────────────────────────────────────────────────────────────────────────────────

def test_the_reading_and_the_loan_work_on_the_macs_own_python(tmp_path):
    python = "/usr/bin/python3"
    if not os.path.exists(python):
        pytest.skip("no system python3")
    script = tmp_path / "smoke.py"
    script.write_text(
        "import importlib.util, sys\n"
        f"spec = importlib.util.spec_from_file_location('t', {str(ROOT / 'tools/claude_relay/task_stage.py')!a})\n"
        "t = importlib.util.module_from_spec(spec); spec.loader.exec_module(t)\n"
        f"assert t.read_tokens({TWO!a}) == [{XHS_A!a}, {XHS_B!a}]\n"
        f"assert [f['value'] for f in t.read_found([{{'text': {TWO!a}}}], t.check_read({{'accounts': [\n"
        f"    {{'line': 1, 'value': {XHS_A!a}, 'whose': 'hers'}}, {{'line': 1, 'value': 'nope_9999', 'whose': 'hers'}}]}}))]"
        f" == [{XHS_A!a}]\n"
        f"assert t.loan_said([{{'at': 1, 'who': 'boss', 'text': {'这个借拍建下单'!a}}}])\n"
        f"assert not t.loan_said([{{'at': 1, 'who': 'boss', 'text': {'借用她的图'!a}}}])\n"
        f"assert t.nick_key({' 抖音-小 美'!a}) == {'小美'!a}\n"
        f"assert t.her_names({{'names': [{'星星'!a}], 'her_names': [{'小美'!a}]}}) == {{{'小美'!a}}}\n"
        f"assert t.loan_said([{{'at': 1, 'who': 'boss', 'text': {'这个借拍建下单'!a}}},"
        f" {{'at': 2, 'who': 'her', 'text': {'[链接：小红书主页「小美」]'!a}}}])\n"
        f"assert t.find_account(lambda s: {{'searches': []}}, {{}}, [], [], {{'x'}})['how'] == 'none'\n"
        f"assert t.last_receiver({LAST!a}) == {LAST!a}\n"
        f"assert t.read_searches('1234567890', 'dy')[1]['by'] == 'uid'\n"
        # (第四次复查 2026-12-05: a refused deal account is no account of hers; a rider says so)
        "assert t.find_account(lambda s: {'searches': []}, {'deal_accounts': [{'platform': 'DY', 'account': 'dy_x_01'}],"
        " 'refused': {'keys': ['DY:dy_x_01']}}, [], [])['account'] is None\n"
        "assert t._cand({'platform': 'XHS', 'account': 'a', 'rider': True})['rider'] is True\n"
        "print('ok', sys.version_info[:2])\n", encoding="utf-8")
    env = {k: v for k, v in {"PATH": os.environ.get("PATH", ""), "HOME": str(tmp_path)}.items() if v}
    run = subprocess.run([python, "-I", str(script)], capture_output=True, text=True, timeout=60, cwd=tmp_path, env=env)
    assert run.returncode == 0, run.stderr
    assert run.stdout.startswith("ok")
