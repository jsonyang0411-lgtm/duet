"""达人资料卡 读号 (PRM_ACCOUNT_CARD, 2026-12-04; src/prm/account_card.py ``read_tokens`` / ``_queue_read`` / ``_read`` /
``on_read`` / ``reading``, the worker's op ``account_read``).

The owner: an account sent in the group or the private chat, and the bot still asked him for it when a task came.  The real
case: her side typed 「口令绑定2个号：昵称甲(id：…)、昵称乙(id：…)」; no label the fixed patterns know, so the card heard
nothing.  With the switch on such a line goes (masked, a snippet) to ONE small-model reading on the worker; what it names is
only a candidate, kept apart, and becomes a row only through the check in 聚水潭 by the number.

The relay and the PRM service are real (test_prm_account_card's ``setup``: test_prm's Bot, test_prm_boss_groups' group
backend); the worker's answers are written by hand in the shapes tests/test_account_read_worker.py proves the real worker
gives.  Every name, account, UID and line here is made up.
"""

import json
import logging

from test_prm import ADMIN, CREATOR, draft
from test_prm_account_card import (CardBackend, answer, card, card_jobs, clock, facts, her, made, pid, setup,  # noqa: F401
                                   sweep, text_line)
from test_prm_account_find import frow
from test_prm_boss_groups import BOSS_ID, GROUP, MEMBER, Backend, gmsg

from src.prm import account_card as ac
from src.prm import account_find as af
from src.prm.service import SETTLE_SEC
from src.relay.service import job_meta

NICK_A, NICK_B = "测试甲", "测试乙"
XHS_A, XHS_B = "mei_host_a", "87654321"
TWO = f"这款12.25播，帮忙完善2个点：2.口令绑定2个号：{NICK_A}(id：{XHS_A})、{NICK_B}(id：{XHS_B}) 3.上播的款式补寄齐色"


def read_jobs(b):
    return [{**j, "meta": job_meta(j)} for j in b.relay.store.list_jobs(limit=200) if j["chat_id"] == ac.READ_CHAT]


def take_read(b):
    """The worker takes the reading job (her draft jobs before it answered as plain drafts)."""
    b.clock.now += SETTLE_SEC + 1
    for _ in range(10):
        job = b.relay.next_job(0, ("prm",))
        assert job is not None
        if job["meta"].get("op") == ac.READ_OP:
            return job
        b.finish(job["id"], draft())
    raise AssertionError("no reading job")


def answer_read(b, found, ok=True):
    job = take_read(b)
    b.finish(job["id"], text=json.dumps({"version": 1, "op": ac.READ_OP, "ok": ok, "found": found,
                                         "why": "" if ok else "HTTP 500"}, ensure_ascii=False))
    return job


def hers(line, value, platform="xhs", nickname="", whose="hers"):
    return {"line": line, "value": value, "platform": platform, "nickname": nickname, "whose": whose}


# ── the pre-filter ──────────────────────────────────────────────────────────────

def test_what_is_worth_a_reading_and_what_never_is():
    assert ac.read_tokens(TWO) == [XHS_A, XHS_B]
    assert ac.read_tokens("她的小号(mei_second_01)也绑一下") == ["mei_second_01"]   # (in brackets after a name)
    assert ac.read_tokens("抖音 mei_dy_0042 那个号") == ["mei_dy_0042"]
    assert ac.read_tokens("UID是 5100000000000099") == []                          # (labelled: the patterns have it)
    for never in ("小红书号：mei_labelled_1",                                     # (settled by the patterns)
                  "微信号 mei_wechat_01", "微信 id: mei_wechat_02",               # (a WeChat id is no account)
                  "运单号 SF1234567890123", "快递单号：75123456789012",            # (waybills)
                  "订单号 6912345678901234567", "手机号 13800001234", "id 13800001234",
                  "编码 A7269901001A-F", "id：YP2026120100001",                    # (a hat code, a sample order)
                  "主页链接 https://www.xiaohongshu.com/user/profile/abc", "@mei_host_a 看一下",
                  "地址 某某路36号 Alice 楼下", "设备ID：123456789", "就这个号吧 abc", "id: 12345",
                  "今天12.25号播"):
        assert ac.read_tokens(never) == [], never


def test_what_a_reading_names_stands_only_in_its_line_of_a_numbers_shape_and_hers():
    items = [{"text": TWO}, {"text": "我们店的抖音 ace_shop_01 也关注一下"}]
    found = [hers(1, XHS_A, nickname=NICK_A), hers(1, XHS_B, platform="unknown", nickname=NICK_B),
             hers(1, "mei_made_up_9"),                              # (not in the line)
             hers(1, "13800001234"), hers(1, "SF1234567890123"),     # (a phone, a waybill)
             hers(2, "ace_shop_01", platform="dy", whose="ours"),    # (ours)
             hers(1, XHS_A.upper()),                                 # (not as it is in the line)
             hers(3, XHS_A), {"line": True, "value": XHS_A, "whose": "hers"}, "x", hers(1, XHS_A)]
    assert ac.read_found(items, found) == [(1, XHS_A, "xhs", NICK_A), (1, XHS_B, "", NICK_B)]
    assert ac.read_found(items, None) == [] and ac.read_found(items, "x") == []
    assert ac.read_searches(XHS_B, "") == [{"platform": "XHS", "query": XHS_B, "by": "no"},
                                           {"platform": "DY", "query": XHS_B, "by": "no"}]
    assert ac.read_searches("5100000000000099", "dy") == [{"platform": "DY", "query": "5100000000000099", "by": "uid"}]
    assert ac.read_searches("1234567890", "dy") == [{"platform": "DY", "query": "1234567890", "by": "no"},
                                                    {"platform": "DY", "query": "1234567890", "by": "uid"}]
    assert ac.read_searches(XHS_A, "xhs") == [{"platform": "XHS", "query": XHS_A, "by": "no"}]


# ── the real case: two accounts of hers in one sentence ─────────────────────────

def test_her_sides_two_accounts_in_one_sentence_are_read_checked_and_both_on_her_card(clock, tmp_path, made, caplog):
    caplog.set_level(logging.INFO, logger="src.prm")
    b = setup(clock, tmp_path, made)
    b.prm.handle(gmsg(b, TWO + " 有事打13800001234", sender=MEMBER))
    assert facts(b) == {}                                            # (no pattern settles them)
    sweep(b)
    assert len(read_jobs(b)) == 1
    job = take_read(b)
    assert {k: v for k, v in job["meta"].items() if k != "prm_db"} == {
        "op": ac.READ_OP, "lines": [{"who": "她那边", "text": job["meta"]["lines"][0]["text"]}]}
    said = job["meta"]["lines"][0]["text"]
    assert XHS_A in said and XHS_B in said and "13800001234" not in said and "〈手机1〉" in said
    assert "party_id" not in job["meta"] and NICK_A in said           # (her words, no creator)
    b.finish(job["id"], text=json.dumps({"version": 1, "op": ac.READ_OP, "ok": True, "found": [
        hers(1, XHS_A, nickname=NICK_A), hers(1, XHS_B, platform="unknown", nickname=NICK_B),
        hers(1, "13800001234"), hers(1, "mei_made_up_9")], "why": ""}, ensure_ascii=False))
    kept = card(b)._load()["bare"][str(pid(b))]
    assert [(x["value"], x["hint"], x["detail"].get("said_nick")) for x in kept] == [(XHS_A, "xhs", NICK_A),
                                                                                     (XHS_B, "", NICK_B)]
    assert facts(b) == {} and card(b).known(pid(b)) == []            # (a candidate is nothing until checked)
    assert card(b).reading(pid(b))
    sweep(b)
    look = answer(b, {"XHS": [frow(XHS_A, NICK_A, uid="5f0a1b2c3d4e5f6a7b8c9d01")]})
    assert look["meta"]["searches"] == [{"platform": "XHS", "query": XHS_A, "by": "no"}]
    sweep(b, 600)
    look = answer(b, {"XHS": [frow(XHS_B, NICK_B, uid="5f0a1b2c3d4e5f6a7b8c9d02")], "DY": []})
    assert [s["platform"] for s in look["meta"]["searches"]] == ["XHS", "DY"]
    got = facts(b)
    assert {v: (f["state"], f["who"], f["source"], f["detail"]["nickname"], f["detail"]["read"])
            for (k, v), f in got.items()} == {XHS_A: ("checked", "她那边", "group", NICK_A, True),
                                             XHS_B: ("checked", "她那边", "group", NICK_B, True)}
    assert sorted((e["platform"], e["no"], e["state"], e["conflict"]) for e in card(b).known(pid(b))) == [
        ("xhs", XHS_B, "checked", False), ("xhs", XHS_A, "checked", False)]
    assert not card(b).reading(pid(b))
    assert XHS_A not in caplog.text and XHS_B not in caplog.text      # (the log: last 4 only)


def test_a_candidate_nobody_or_two_creators_have_in_jst_is_never_a_row(clock, tmp_path, made):
    b = setup(clock, tmp_path, made)
    b.prm.handle(gmsg(b, TWO, sender=MEMBER))
    sweep(b)
    answer_read(b, [hers(1, XHS_A), hers(1, XHS_B, platform="unknown")])
    sweep(b)
    answer(b, {"XHS": []})
    sweep(b, 600)
    answer(b, {"XHS": [frow(XHS_B, NICK_A), frow(XHS_B, NICK_B)], "DY": [frow(XHS_B, NICK_A, platform="DY")]})
    assert facts(b) == {} and card(b).known(pid(b)) == [] and card(b)._load()["bare"][str(pid(b))] == []


def test_a_uid_the_reading_found_is_its_row_and_its_number_a_row_of_its_own(clock, tmp_path, made):
    b = setup(clock, tmp_path, made, group=False)
    her(b, "我的 id：5100000000000123（抖音的）")
    sweep(b)
    answer_read(b, [hers(1, "5100000000000123", platform="dy")])
    sweep(b)
    look = answer(b, {"DY": [frow("dy_mei_0123", "小美", uid="5100000000000123", platform="DY")]})
    assert look["meta"]["searches"] == [{"platform": "DY", "query": "5100000000000123", "by": "uid"}]
    got = facts(b)
    assert got[(ac.DY_UID, "5100000000000123")]["state"] == "checked"
    assert got[(ac.DY_NO, "dy_mei_0123")]["detail"]["uid"] == "5100000000000123"
    assert card(b).uid(pid(b)) == "5100000000000123"


# ── the pace, the dedupe, an older worker ──────────────────────────────────────

def test_one_reading_at_a_time_a_few_an_hour_a_creators_lines_a_day_and_never_a_line_twice(clock, tmp_path, made,
                                                                                         monkeypatch):
    monkeypatch.setattr(ac, "READ_BATCH", 2)
    monkeypatch.setattr(ac, "READ_HOUR_MAX", 2)
    monkeypatch.setattr(ac, "READ_DAY_MAX", 5)
    b = setup(clock, tmp_path, made, group=False)
    her(b, "我抖音 mei_dy_0001 你们查下")
    her(b, "我抖音 mei_dy_0001 你们查下")                       # (the same line again: once)
    for n in range(2, 8):
        her(b, f"我抖音 mei_dy_000{n} 你们查下")
        b.clock.now += 1
    assert len(card(b)._load()["read"]) == 7
    sweep(b)
    sweep(b)
    assert len(read_jobs(b)) == 1                                # (one in flight)
    answer_read(b, [])
    sweep(b)
    answer_read(b, [])
    for _ in range(3):
        sweep(b)
    assert len(read_jobs(b)) == 2                                # (READ_HOUR_MAX an hour)
    sweep(b, 3600)
    answer_read(b, [])
    sweep(b, 3600)
    assert len(read_jobs(b)) == 3                                # (5 lines a day: 2 + 2 + 1, then none)
    assert sorted(len(j["meta"]["lines"]) for j in read_jobs(b)) == [1, 2, 2]
    sweep(b, 86400)
    assert len(read_jobs(b)) == 4


def test_an_older_worker_pauses_the_readings_and_nothing_else_changes(clock, tmp_path, made, caplog):
    caplog.set_level(logging.INFO, logger="src.prm")
    b = setup(clock, tmp_path, made, group=False)
    her(b, "我抖音 mei_dy_0001 你们查下")
    sweep(b)
    job = take_read(b)
    assert b.relay.finish(job["id"], {"ok": False, "text": "", "error": "任务里没有达人编号", "duration_s": 0})
    b.relay.tick()
    state = card(b)._load()
    assert state["read_job"] is None and state["read_pause"] > b.clock.now and len(state["read"]) == 1
    assert "an older worker" in caplog.text
    for _ in range(5):
        sweep(b, 600)
    assert len(read_jobs(b)) == 1 and not card(b).reading(pid(b))   # (paused: holds nothing)
    sweep(b, 1200)
    assert len(read_jobs(b)) == 2                                    # (asked again after the pause)
    answer_read(b, [], ok=False)                                     # (the model could not be read: again later)
    sweep(b, 3601)
    job = take_read(b)
    b.finish(job["id"], text="not json")
    assert card(b)._load()["read"] == []                             # (READ_TRIES in all, then let go)
    assert facts(b) == {} and card_jobs(b) == []


def test_a_job_nobody_takes_is_cancelled_and_a_late_answer_counts_for_nothing(clock, tmp_path, made):
    b = setup(clock, tmp_path, made, group=False)
    her(b, "我抖音 mei_dy_0001 你们查下")
    sweep(b)
    [job] = read_jobs(b)
    sweep(b, ac.WAIT_SEC)
    assert [j["status"] for j in read_jobs(b) if j["id"] == job["id"]] == ["cancelled"]
    assert card(b)._load()["read_job"] is None and len(card(b)._load()["read"]) == 1


# ── the back-fill reads history once more, the switch off ──────────────────────

def test_a_card_that_read_its_history_before_reads_it_once_more_for_the_reading(clock, tmp_path, made, caplog):
    caplog.set_level(logging.INFO, logger="src.prm")
    backend = CardBackend()
    b = setup(clock, tmp_path, made, backend=backend, group=False)
    backend.private[CREATOR] = [text_line(b.clock.now - 3 * 86400, "我抖音 mei_old_0001 你们查下", sender=CREATOR)]
    state = card(b)._load()                                          # (a card of 12-02: its history read, no reading)
    state.update(first=b.clock.now - 86400, filled=[f"{CREATOR}|{pid(b)}"], fill=[], read_fill=None)
    card(b)._save()
    sweep(b)
    assert "read back once more" in caplog.text
    assert [u["text"] for u in card(b)._load()["read"]] == [] and len(read_jobs(b)) == 1
    job = take_read(b)
    assert "mei_old_0001" in job["meta"]["lines"][0]["text"]
    peeks = len(backend.peeks)
    for _ in range(3):
        sweep(b)
    assert len(backend.peeks) == peeks                                # (once)
    # a card that reads its history the first time reads it once only
    caplog.clear()
    b2 = setup(clock, tmp_path / "2", made, backend=CardBackend(), group=False)
    sweep(b2)
    assert "read back once more" not in caplog.text and card(b2)._load()["read_fill"] is not None


def test_switched_off_no_line_is_read_and_no_job_is_made(clock, tmp_path, made):
    b = setup(clock, tmp_path, made, on=False)
    b.prm.handle(gmsg(b, TWO, sender=MEMBER))
    her(b, "我抖音 mei_dy_0001 你们查下")
    for _ in range(3):
        sweep(b)
        b.prm.tick()
    assert read_jobs(b) == [] and b.prm.store.meta_value(ac.STATE) is None
    assert not card(b).reading(pid(b))


def test_the_purge_forgets_her_lines_waiting(clock, tmp_path, made):
    b = setup(clock, tmp_path, made, group=False)
    her(b, "我抖音 mei_dy_0001 你们查下")
    her(b, "我小红书 mei_xhs_0002 也行")
    card(b).purge(b.prm.store.deal_of(pid(b)))
    assert card(b)._load()["read"] == [] and not card(b).reading(pid(b))


# ── 达人的平台号自己找 waits for a line of hers being read ─────────────────────────

def test_account_find_holds_its_search_by_name_while_a_line_of_hers_is_read(clock, tmp_path, made):
    b = setup(clock, tmp_path, made, backend=Backend(), group=False, prm_account_find="on")
    finder = b.prm.account_find
    deal = b.prm.store.deal_of(pid(b))
    party = b.prm.store.party(pid(b))
    her(b, "我抖音 mei_dy_0001 你们查下")
    assert card(b).reading(pid(b))
    due, hold = finder._picture_due(deal, party, {}, [], lambda key: True)
    assert due is None and hold
    b.clock.now += ac.READ_HOLD_SEC + 1                               # (at most READ_HOLD_SEC)
    due, hold = finder._picture_due(deal, party, {}, [], lambda key: True)
    assert not hold
    assert af.OP == "account_find" and ADMIN and BOSS_ID and GROUP
