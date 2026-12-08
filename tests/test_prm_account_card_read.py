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

import pytest

from test_prm import ADMIN, CREATOR, draft
from test_prm_account_card import (CardBackend, answer, card, card_jobs, clock, command, facts, her, made, pid,  # noqa: F401
                                   setup, sweep, text_line, told)
from test_prm_account_find import frow
from test_prm_boss_groups import BOSS_ID, GROUP, MEMBER, Backend, gmsg

from src.prm import account_card as ac
from src.prm import boss_groups as bg
from src.prm import account_find as af
from src.prm.service import SETTLE_SEC
from src.relay.service import job_meta

NICK_A, NICK_B = "小美", "测试乙"          # (the real case: 昵称甲 is her known name, 昵称乙 her second account)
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

RIDE_QUESTION = ("小美：她那边同一句里发了几个号（机器人读出来的）：小红书号 …st_a（聚水潭里叫「小美」）对得上她的名字，已记下；"
                 "同一句里还有小红书号 …4321（聚水潭里叫「测试乙」），也是她的吗\n"
                 "是她的回「号 小美 1」｜不是回「号 小美 不对」")


def test_her_sides_two_accounts_in_one_sentence_cost_the_admin_one_answer(clock, tmp_path, made, caplog):
    """Review 2026-12-05 M3: the number her name ties is checked; the other one of the same line is never hers by itself
    (the line may as well name another creator's): ONE question names it with what tied the first, 「号 小美 1」 puts
    it on her card."""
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
                                             XHS_B: ("heard", "她那边", "group", NICK_B, True)}
    assert got[(ac.XHS_NO, XHS_B)]["detail"]["untied"] is True
    assert [(e["no"], e["state"]) for e in card(b).known(pid(b))] == [(XHS_A, "checked")]
    assert not card(b).reading(pid(b))
    sweep(b)
    assert untied_lines(b) == [RIDE_QUESTION]
    assert command(b, "号 小美 1") == "好的，…4321 记成小美的小红书号（你确认的）"
    assert sorted((e["platform"], e["no"], e["state"], e["conflict"]) for e in card(b).known(pid(b))) == [
        ("xhs", XHS_B, "confirmed", False), ("xhs", XHS_A, "checked", False)]
    sweep(b, 600)
    assert len(untied_lines(b)) == 1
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
    her(b, "我的抖音 小美 id：5100000000000123")
    sweep(b)
    answer_read(b, [hers(1, "5100000000000123", platform="dy", nickname="小美")])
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
    # (a job handled keeps counts only: review 2026-12-04 L-c)
    assert sorted(len(j["meta"]["lines"]) if "lines" in j["meta"] else j["meta"]["summary"]["lines"]
                  for j in read_jobs(b)) == [1, 2, 2]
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


# ── review 2026-12-04 N1: a number the model read is hers only on proof ─────────────────────────────────────────────
# The model's 「hers」 is only a word: in her group her agency writes of another creator of theirs, or the boss of one he
# recommends.  A reading becomes checked only when 聚水潭's nickname of the number is the nickname written next to it and
# that nickname is one of her names (or another number of the same line of hers is); else the row stays heard, nobody
# uses it, and the admin gets one question with its last characters, 聚水潭's nickname and who said it.

STAR, STAR_NICK = "star_2024", "星星"
STAR_UID = "5f0a1b2c3d4e5f6a7b8c9d09"


def untied_lines(b):
    return [t for t in told(b) if "机器人读出来的" in t]


def test_review_n1_another_creator_her_side_names_in_her_group_is_never_hers_without_proof(clock, tmp_path, made):
    b = setup(clock, tmp_path, made)
    b.prm.handle(gmsg(b, f"我们另一个达人 {STAR_NICK}(id：{STAR}) 也想要一顶", sender=MEMBER))
    sweep(b)
    answer_read(b, [hers(1, STAR, platform="unknown", nickname=STAR_NICK)])
    sweep(b)
    answer(b, {"XHS": [frow(STAR, STAR_NICK, uid=STAR_UID)], "DY": []})
    row = facts(b)[(ac.XHS_NO, STAR)]
    assert row["state"] == "heard" and row["detail"]["untied"] is True and row["detail"]["nickname"] == STAR_NICK
    assert card(b).known(pid(b)) == [] and card(b).text(pid(b)) == [ac.EMPTY_CARD]   # (nobody takes it)
    sweep(b)
    assert untied_lines(b) == [
        "小美：她那边在聊天里发的小红书号 …2024（机器人读出来的，聚水潭里叫「星星」），是她的吗\n"
        "是她的回「号 小美 1」｜不是回「号 小美 不对」"]
    sweep(b, 600)
    assert len(untied_lines(b)) == 1                                   # (asked once)
    assert command(b, "号 小美 不对") == "好的，这 1 个号不是小美的，以后也不再记"
    assert facts(b)[(ac.XHS_NO, STAR)]["state"] == "rejected" and card(b).known(pid(b)) == []
    sweep(b, 600)
    assert len(untied_lines(b)) == 1


def test_review_n1_the_bosss_line_of_another_creator_is_asked_and_a_yes_makes_it_hers(clock, tmp_path, made):
    b = setup(clock, tmp_path, made)
    b.prm.handle(gmsg(b, f"这位也可以寄 id：{STAR}", sender=BOSS_ID))
    sweep(b)
    answer_read(b, [hers(1, STAR, platform="xhs")])                    # (no nickname next to it: nothing ties it)
    sweep(b)
    answer(b, {"XHS": [frow(STAR, STAR_NICK, uid=STAR_UID)]})
    assert facts(b)[(ac.XHS_NO, STAR)]["state"] == "heard" and card(b).known(pid(b)) == []
    sweep(b)
    [line] = untied_lines(b)
    assert line.startswith("小美：老板在聊天里发的小红书号 …2024（机器人读出来的，聚水潭里叫「星星」），是她的吗")
    assert command(b, "号 小美 1") == "好的，…2024 记成小美的小红书号（你确认的）"
    [entry] = card(b).known(pid(b))
    assert (entry["no"], entry["state"], entry["from"]) == (STAR, "confirmed", ac.FROM_OWNER)


def test_review_n1_a_nickname_jst_does_not_give_as_written_is_no_proof_even_when_it_is_her_name(clock, tmp_path,
                                                                                               made):
    b = setup(clock, tmp_path, made)
    b.prm.handle(gmsg(b, f"口令绑定 小美(id：{XHS_A})", sender=MEMBER))
    sweep(b)
    answer_read(b, [hers(1, XHS_A, nickname="小美")])
    sweep(b)
    answer(b, {"XHS": [frow(XHS_A, "别的名字", uid=STAR_UID)]})         # (聚水潭 calls it something else)
    assert facts(b)[(ac.XHS_NO, XHS_A)]["state"] == "heard" and card(b).known(pid(b)) == []
    sweep(b)
    assert "聚水潭里叫「别的名字」" in untied_lines(b)[0]


def test_review_m3_the_other_number_of_her_line_is_asked_with_what_tied_the_first_whichever_is_checked_first(
        clock, tmp_path, made):
    b = setup(clock, tmp_path, made)
    b.prm.handle(gmsg(b, TWO, sender=MEMBER))
    sweep(b)
    answer_read(b, [hers(1, XHS_B, platform="unknown", nickname=NICK_B), hers(1, XHS_A, nickname=NICK_A)])
    sweep(b)
    look = answer(b, {"XHS": [frow(XHS_B, NICK_B, uid="5f0a1b2c3d4e5f6a7b8c9d02")], "DY": []})
    assert [s["query"] for s in look["meta"]["searches"]] == [XHS_B, XHS_B]      # (her second account first)
    assert facts(b)[(ac.XHS_NO, XHS_B)]["state"] == "heard"
    sweep(b)                                                           # (its look-up queued: the question waits)
    assert untied_lines(b) == []                                       # (the other number of the line is not checked)
    answer(b, {"XHS": [frow(XHS_A, NICK_A, uid="5f0a1b2c3d4e5f6a7b8c9d01")]})
    got = facts(b)
    assert {v: (f["state"], f["detail"].get("tie")) for (k, v), f in got.items()} == {
        XHS_A: ("checked", "name"), XHS_B: ("heard", None)}
    sweep(b, 600)
    assert untied_lines(b) == [RIDE_QUESTION] and len(card(b).known(pid(b))) == 1


def test_review_m3_her_agencys_other_creator_in_her_line_never_rides_along(clock, tmp_path, made):
    """「小美(id：a)、星星(id：b) 都要寄样」 (her 商务 lists two creators): a is hers by her name; b is never checked, never
    on her card, never a 「做事」 account (the card's numbers go to its preparation): one question, 「不对」 ends it."""
    b = setup(clock, tmp_path, made)
    line = f"{NICK_A}(id：{XHS_A})、{STAR_NICK}(id：{STAR}) 都要寄样"
    b.prm.handle(gmsg(b, line, sender=MEMBER))
    sweep(b)
    answer_read(b, [hers(1, XHS_A, nickname=NICK_A), hers(1, STAR, nickname=STAR_NICK)])
    sweep(b)
    answer(b, {"XHS": [frow(XHS_A, NICK_A, uid="5f0a1b2c3d4e5f6a7b8c9d01")]})
    sweep(b, 600)
    answer(b, {"XHS": [frow(STAR, STAR_NICK, uid=STAR_UID)]})
    assert facts(b)[(ac.XHS_NO, STAR)]["state"] == "heard"
    assert [e["no"] for e in card(b).known(pid(b))] == [XHS_A]
    from src.prm import card_use
    assert card_use.trusted(b.prm, pid(b), "xhs") == [XHS_A]
    sweep(b, 600)
    [question] = untied_lines(b)
    assert "同一句里还有小红书号 …2024（聚水潭里叫「星星」），也是她的吗" in question
    assert command(b, "号 小美 不对") == "好的，这 1 个号不是小美的，以后也不再记"
    assert facts(b)[(ac.XHS_NO, STAR)]["state"] == "rejected"
    assert facts(b)[(ac.XHS_NO, XHS_A)]["state"] == "checked"


def test_review_n1_the_boss_cannot_make_numbers_ride_along_and_another_creators_list_row_wins(clock, tmp_path, made):
    b = setup(clock, tmp_path, made)
    b.prm.creator_directory = lambda: [{"wxid": "wxid_creator09", "platform": "XHS", "platform_no": XHS_A}]
    other = b.prm.register("wxid_creator09", "小兰", "测试达人")
    assert other["active"]
    b.prm.handle(gmsg(b, TWO, sender=MEMBER))
    sweep(b)
    answer_read(b, [hers(1, XHS_A, nickname=NICK_A)])
    sweep(b)
    answer(b, {"XHS": [frow(XHS_A, NICK_A, uid="5f0a1b2c3d4e5f6a7b8c9d01")]})
    row = facts(b)[(ac.XHS_NO, XHS_A)]
    assert row["state"] == "heard" and row["detail"]["shared"] is True and card(b).known(pid(b)) == []


def test_review_n1_a_read_row_says_it_was_read_and_its_nickname_wherever_the_card_is_shown(clock, tmp_path, made):
    b = setup(clock, tmp_path, made)
    b.prm.handle(gmsg(b, TWO, sender=MEMBER))
    sweep(b)
    answer_read(b, [hers(1, XHS_A, nickname=NICK_A)])
    sweep(b)
    answer(b, {"XHS": [frow(XHS_A, NICK_A, uid="5f0a1b2c3d4e5f6a7b8c9d01")]})
    [entry] = card(b).known(pid(b))
    assert entry["from"] == "她那边在群里发的、机器人读出来的，聚水潭里叫「小美」"
    [line] = card(b).text(pid(b))
    assert line.startswith("小红书号 …st_a（UID …9d01）：聚水潭查到（她那边在群里发的、机器人读出来的，聚水潭里叫「小美」，")


def test_review_n1_a_value_the_pre_filter_never_took_is_no_candidate():
    items = [{"text": f"{NICK_A}的id：{XHS_A}，另外 mei_free_word 是暗号"}]
    assert ac.read_tokens(items[0]["text"]) == [XHS_A]
    assert ac.read_found(items, [hers(1, XHS_A), hers(1, "mei_free_word")]) == [(1, XHS_A, "xhs", "")]


# ── review 2026-12-04 L-c / L-d: the relay keeps no line of hers, a clean-up stops what is in flight ───────────────

def test_review_lc_a_reading_sends_masked_words_and_keeps_counts_only(clock, tmp_path, made):
    b = setup(clock, tmp_path, made)
    b.prm.handle(gmsg(b, f"老板测试说了，口令绑定 {NICK_A}(id：{XHS_A}) 有事加微信 meiwechat77", sender=MEMBER))
    sweep(b)
    job = take_read(b)
    said = job["meta"]["lines"][0]["text"]
    assert "老板测试" not in said and "meiwechat77" not in said and XHS_A in said and NICK_A in said
    b.finish(job["id"], text=json.dumps({"version": 1, "op": ac.READ_OP, "ok": True, "why": "",
                                         "found": [hers(1, XHS_A, nickname=NICK_A)]}, ensure_ascii=False))
    [kept] = read_jobs(b)
    assert kept["meta"] == {"op": ac.READ_OP, "summary": {"lines": 1}}
    assert json.loads(kept["result_text"]) == {"op": ac.READ_OP, "summary": {"ok": True, "found": 1}}
    assert XHS_A not in json.dumps(kept, ensure_ascii=False) and NICK_A not in json.dumps(kept, ensure_ascii=False)
    # (a reading nobody took is cut when it is cancelled too)
    b.prm.handle(gmsg(b, f"另一个号 {NICK_A}(id：mei_host_c)", sender=MEMBER))
    sweep(b, 3600)
    [second] = [j for j in read_jobs(b) if j["id"] != kept["id"]]
    sweep(b, ac.WAIT_SEC)
    [second] = [j for j in read_jobs(b) if j["id"] == second["id"]]
    assert second["status"] == "cancelled" and second["meta"] == {"op": ac.READ_OP, "summary": {"lines": 1}}


def test_review_ld_a_clean_up_drops_her_look_up_in_flight_and_its_answer_writes_nothing(clock, tmp_path, made,
                                                                                         monkeypatch):
    b = setup(clock, tmp_path, made)
    # (the worker's answer was on its way already: the cancel the clean-up asks for comes too late for it)
    monkeypatch.setattr(b.relay.store, "cancel", lambda job_id, now=None: "requested")
    b.prm.handle(gmsg(b, TWO, sender=MEMBER))
    sweep(b)
    answer_read(b, [hers(1, XHS_A, nickname=NICK_A)])
    sweep(b)
    [look] = [j for j in card_jobs(b) if j["status"] == "pending"]
    b.clock.now += SETTLE_SEC + 1
    for _ in range(10):                                                # (the worker takes it: it runs)
        taken = b.relay.next_job(0, ("prm",))
        if taken["id"] == look["id"]:
            break
        b.finish(taken["id"], draft())
    card(b).purge(b.prm.store.deal_of(pid(b)))
    b.finish(look["id"], text=json.dumps(
        {"version": 1, "op": af.OP, "checked_at": 1764000000.0, "searches": [
            {**s, "candidates": [{"platform": "XHS", "account": XHS_A, "uid": "5f0a1b2c3d4e5f6a7b8c9d01",
                                  "nickname": NICK_A}], "rows": 1, "stopped": None}
            for s in look["meta"]["searches"]]}, ensure_ascii=False))
    assert facts(b) == {} and card(b)._load()["job"] is None
    [kept] = [j for j in card_jobs(b) if j["id"] == look["id"]]
    assert XHS_A not in json.dumps(kept, ensure_ascii=False)


@pytest.mark.parametrize("whose", ["hers", "boss_sure"])
def test_fix4_only_a_sure_boss_links_id_ties_a_number_never_a_profile_link_she_shared(clock, tmp_path, made, whose):
    """第四次复查 2026-12-05 (H1): a creator shares OTHER creators' profiles (「这个达人可以合作啵」): the id of a profile
    link she shared ties nothing (the number is asked about); a boss's ``sure`` link's id ties (tie source d)."""
    b = setup(clock, tmp_path, made, backend=Backend(), group=False, prm_account_find="on")
    finder = b.prm.account_find
    item = {"name": "mumu.qq", "platform": "XHS", "at": b.clock.now, "id": STAR_UID}
    if whose == "boss_sure":
        item.update(boss=True, sure=True, bid=STAR_UID)
    with finder._lock:
        finder._entry(b.prm.store.deal_of(pid(b))["id"])["names"] = [item]
        finder._save()
    her(b, f"我的号 {STAR_NICK}(id：{STAR})")
    sweep(b)
    answer_read(b, [hers(1, STAR, platform="xhs", nickname=STAR_NICK)])
    sweep(b)
    answer(b, {"XHS": [frow(STAR, STAR_NICK, uid=STAR_UID)]})
    row = facts(b)[(ac.XHS_NO, STAR)]
    if whose == "hers":
        assert row["state"] == "heard" and row["detail"]["untied"] is True and card(b).known(pid(b)) == []
    else:
        assert row["state"] == "checked" and row["detail"]["tie"] == "name"


def test_review_n1_an_untied_number_she_then_types_with_its_label_is_heard_as_any_other(clock, tmp_path, made):
    """The reading's number waits untied; she then writes it as the fixed patterns read it (「小红书号：…」): it is a
    number heard as any other (the rule of a labelled one, as before the review): its check in 聚水潭 stands."""
    b = setup(clock, tmp_path, made, group=False)
    her(b, f"另一个 {STAR_NICK}(id：{STAR}) 也看看")
    sweep(b)
    answer_read(b, [hers(1, STAR, platform="xhs", nickname=STAR_NICK)])
    sweep(b)
    answer(b, {"XHS": [frow(STAR, STAR_NICK, uid=STAR_UID)]})
    assert facts(b)[(ac.XHS_NO, STAR)]["detail"]["untied"] is True
    her(b, f"小红书号：{STAR}")
    row = facts(b)[(ac.XHS_NO, STAR)]
    assert row["state"] == "checked" and not row["detail"].get("untied") and row["who"] == "她"
    assert [e["no"] for e in card(b).known(pid(b))] == [STAR]


# ── review 2026-12-05 (the third review): her names, the riders, the questions, whose numbers once a round ─────────

def test_review_h1_the_other_creators_name_in_her_groups_title_never_ties_a_number(clock, tmp_path, made):
    """The group renamed 「老板测试、小美、星星」: 星星 is no name of hers (another creator of her agency); her side writes
    「我们另一个达人 星星(id：…)」 and 聚水潭 calls the number 「星星」: never checked, never known, one question."""
    b = setup(clock, tmp_path, made)
    b.prm.store.update_boss_group(GROUP, b.clock.now, name="老板测试、小美、星星")
    assert card(b).her_name_list(pid(b)) == ["小美"]
    b.prm.handle(gmsg(b, f"我们另一个达人 {STAR_NICK}(id：{STAR}) 也想要一顶", sender=MEMBER))
    sweep(b)
    answer_read(b, [hers(1, STAR, platform="unknown", nickname=STAR_NICK)])
    sweep(b)
    answer(b, {"XHS": [frow(STAR, STAR_NICK, uid=STAR_UID)], "DY": []})
    row = facts(b)[(ac.XHS_NO, STAR)]
    assert row["state"] == "heard" and row["detail"]["untied"] is True and "tie" not in row["detail"]
    assert card(b).known(pid(b)) == []
    sweep(b)
    assert len(untied_lines(b)) == 1
    # a group's name that names her alone gives her name (as written) only when the deal was hung on the group by
    # that name (第四次复查 2026-12-05: tie source b); she was linked as a creator registered before: her 称呼 only
    b.prm.store.update_boss_group(GROUP, b.clock.now, name="老板测试✖️mei.qq")
    assert card(b).her_name_list(pid(b)) == ["小美"]
    b.prm.store.update_boss_group(GROUP, b.clock.now, picked=bg.PICK_TITLE)
    assert card(b).her_name_list(pid(b)) == ["小美", "mei.qq"]
    b.prm.store.update_boss_group(GROUP, b.clock.now, name="老板测试✖️美&mei.qq")     # (two creators: no single one)
    assert card(b).her_name_list(pid(b)) == ["小美"]


def test_fix4_no_profile_link_she_or_her_side_shared_ties_a_number_they_are_names_to_search_by(clock, tmp_path,
                                                                                                made):
    b = setup(clock, tmp_path, made, backend=Backend(), group=False, prm_account_find="on")
    finder = b.prm.account_find
    deal = b.prm.store.deal_of(pid(b))
    party = b.prm.store.party(pid(b))
    msg = {"message_id": "m-star", "chat_id": GROUP, "sender_id": MEMBER, "sender_name": "测试达人", "content": "[文件]",
           "msg_type": 49, "is_group": True, "timestamp": b.clock.now,
           "special": {"kind": "appmsg", "type": "5", "title": f"@{STAR_NICK}的个人主页",
                       "url": f"https://www.xiaohongshu.com/user/profile/{STAR_UID}"}}
    finder.heard(msg, party, "[链接]", side=True)                          # (her agency shares another's profile)
    assert [n["name"] for n in finder._entry(deal["id"])["names"]] == [STAR_NICK]   # (a name to search by)
    assert STAR_NICK not in card(b).her_name_list(pid(b))
    assert af.sure_boss_in(b.prm.store, deal["id"]) == ([], set())
    # (第四次复查 2026-12-05: the real case 2026-12-02, 「这个达人可以合作啵」: SHE shares another creator's profile; her
    # WeChat name is no tie either; the kept name has no mark of whose it was, as before 6f4aa47)
    finder.heard({**msg, "message_id": "m-star-2", "sender_id": CREATOR, "sender_name": "小美的微信名"}, party,
                 "[链接]")
    assert card(b).her_name_list(pid(b)) == ["小美"]
    assert af.sure_boss_in(b.prm.store, deal["id"]) == ([], set())
    assert finder._entry(deal["id"])["names"] == [{"name": STAR_NICK, "platform": "xhs", "at": b.clock.now,
                                                    "id": STAR_UID}]


def test_review_l1_a_number_asked_about_once_is_never_asked_about_again(clock, tmp_path, made):
    b = setup(clock, tmp_path, made)
    moon, moon_nick = "moon_3035", "月亮"
    b.prm.handle(gmsg(b, f"{STAR_NICK}(id：{STAR})、{moon_nick}(id：{moon}) 都要一顶", sender=MEMBER))
    sweep(b)
    answer_read(b, [hers(1, STAR, nickname=STAR_NICK), hers(1, moon, nickname=moon_nick)])
    sweep(b)
    answer(b, {"XHS": [frow(STAR, STAR_NICK, uid=STAR_UID)]})
    sweep(b, 600)
    answer(b, {"XHS": [frow(moon, moon_nick, uid="5f0a1b2c3d4e5f6a7b8c9d08")]})
    sweep(b, 600)
    [question] = untied_lines(b)
    assert "1. 她那边在聊天里发的小红书号 …2024（聚水潭里叫「星星」）" in question
    assert "几个都是就写几个（比如「号 小美 1 2」）" in question
    assert command(b, "号 小美 1") == "好的，…2024 记成小美的小红书号（你确认的）"
    for _ in range(3):
        sweep(b, 600)
    sweep(b, ac.ASK_REPLACE_SEC)
    assert len(untied_lines(b)) == 1                                   # (…3035 was asked about: never again)
    assert facts(b)[(ac.XHS_NO, moon)]["state"] == "heard" and [e["no"] for e in card(b).known(pid(b))] == [STAR]


def test_review_m3_one_answer_confirms_several_numbers_a_model_read(clock, tmp_path, made):
    b = setup(clock, tmp_path, made)
    moon, moon_nick = "moon_3035", "月亮"
    b.prm.handle(gmsg(b, f"{STAR_NICK}(id：{STAR})、{moon_nick}(id：{moon}) 都是她的号", sender=MEMBER))
    sweep(b)
    answer_read(b, [hers(1, STAR, nickname=STAR_NICK), hers(1, moon, nickname=moon_nick)])
    sweep(b)
    answer(b, {"XHS": [frow(STAR, STAR_NICK, uid=STAR_UID)]})
    sweep(b, 600)
    answer(b, {"XHS": [frow(moon, moon_nick, uid="5f0a1b2c3d4e5f6a7b8c9d08")]})
    sweep(b, 600)
    assert len(untied_lines(b)) == 1
    assert command(b, "号 小美 1 3") == "没有第 3 个：回「号 小美 1」到「号 小美 2」，都不对回「号 小美 不对」"
    assert command(b, "号 小美 1 2") == "好的，…2024、…3035 都记成小美的号（你确认的）"
    assert sorted((e["no"], e["state"]) for e in card(b).known(pid(b))) == [(moon, "confirmed"), (STAR, "confirmed")]
    # a conflict (two 号 of one kind) takes one only
    party = pid(b)
    for value in ("dy_mei_0001", "dy_mei_0002"):
        b.prm.store.add_fact(party, ac.DY_NO, value, state="heard", source="private", who="她", chat_id=CREATOR,
                             said_at=b.clock.now)
    card(b)._load()["ask"][str(party)] = {"kind": ac.DY_NO, "values": ["dy_mei_0001", "dy_mei_0002"], "at": b.clock.now}
    assert command(b, "号 小美 1 2") == ac.UNTIED_ONE_ONLY.format(name="小美", n=2, sep=" ")
    assert facts(b)[(ac.DY_NO, "dy_mei_0001")]["state"] == "heard"


def test_review_l2_a_number_the_task_linked_is_no_question_of_the_card(clock, tmp_path, made):
    """The admin answered the TASK's question about the number (「任务 T 1」: linked to her deal): the card never asks
    「号 名字 1」 about it again; its row is confirmed."""
    b = setup(clock, tmp_path, made)
    b.prm.handle(gmsg(b, f"另一个 {STAR_NICK}(id：{STAR}) 也看看", sender=MEMBER))
    sweep(b)
    answer_read(b, [hers(1, STAR, nickname=STAR_NICK)])
    sweep(b)
    answer(b, {"XHS": [frow(STAR, STAR_NICK, uid=STAR_UID)]})
    assert facts(b)[(ac.XHS_NO, STAR)]["detail"]["untied"] is True
    b.prm.store.add_creator_link(pid(b), STAR, platform="xhs", uid=STAR_UID, nickname=STAR_NICK, source="task",
                                 confirmed_by="admin", now=b.clock.now)
    sweep(b, 600)
    assert untied_lines(b) == []
    row = facts(b)[(ac.XHS_NO, STAR)]
    assert row["state"] == "confirmed" and not row["detail"].get("untied") and row["detail"]["tie"] == "known"


@pytest.mark.parametrize("who", ["boss", "picture", "her"])
def test_review_a_labelled_mention_unties_a_number_only_when_she_or_her_side_writes_it(clock, tmp_path, made, who):
    b = setup(clock, tmp_path, made)
    b.prm.handle(gmsg(b, f"另一个 {STAR_NICK}(id：{STAR}) 也看看", sender=MEMBER))
    sweep(b)
    answer_read(b, [hers(1, STAR, nickname=STAR_NICK)])
    sweep(b)
    answer(b, {"XHS": [frow(STAR, STAR_NICK, uid=STAR_UID)]})
    said = f"小红书号：{STAR}"
    if who == "boss":
        b.prm.handle(gmsg(b, said, sender=BOSS_ID))
    elif who == "picture":
        card(b).heard(b.prm.store.party(pid(b)), [(said, {"picture": True})], chat_id=GROUP, who=ac.SIDE,
                      at=b.clock.now)
    else:
        b.prm.handle(gmsg(b, said, sender=MEMBER))
    row = facts(b)[(ac.XHS_NO, STAR)]
    if who == "her":
        assert row["state"] == "checked" and not row["detail"].get("untied")
    else:
        assert row["state"] == "heard" and row["detail"]["untied"] is True and card(b).known(pid(b)) == []


def test_review_l5_jsts_nickname_is_masked_at_the_source():
    fact = {"state": "checked", "source": "group", "who": ac.SIDE, "chat_id": GROUP, "value": XHS_A,
            "detail": {"read": True, "uid": "5100000000000099",
                       "nickname": f"{XHS_A}的店 UID 5100000000000099 抖音号 dy_mei_0042"}}
    said = ac.AccountCard._from(fact)
    assert XHS_A not in said and "5100000000000099" not in said and "dy_mei_0042" not in said
    assert said == "她那边在群里发的、机器人读出来的，聚水潭里叫「…st_a的店 UID …0099 抖音号 …0042」"


def test_review_m1_whose_numbers_are_read_once_a_sweep_not_once_a_number(clock, tmp_path, made, monkeypatch):
    """The owners of every number (the 达人名单, every sample order the bot made and its packet) are read ONCE a round:
    a 聚水潭 round over many orders, many untied numbers of many creators, numbers asked about and never answered."""
    from src.prm import platforms
    b = setup(clock, tmp_path, made, group=False)
    store = b.prm.store
    for i in range(5):
        other = b.prm.register(f"wxid_creator1{i}", f"测试达人{i}", "测试达人")
        deal = store.deal_of(other["id"], b.clock.now)
        for j in range(3):
            store.add_fact(other["id"], ac.XHS_NO, f"xhs_other_{i}{j}", state="heard", source="group", who=ac.SIDE,
                           chat_id=GROUP, said_at=b.clock.now, detail={"read": True, "untied": True}, now=b.clock.now)
        for j in range(4):
            blob = {"action": {"creator_platform": "xhs", "creator_account": f"xhs_order_{i}{j}"},
                    "execution": {"outcome": platforms.VERIFIED, "created": {"creator_account": f"xhs_order_{i}{j}"}}}
            packet = store.add_packet(deal_id=deal["id"], party_id=other["id"], job_id=None, chat_id="c", kind="k",
                                      text="t", attachments=[], intent="", slots={}, stage_proposal="",
                                      needs_attention=False, reason="", tool="jst.sample_order", platform=blob,
                                      now=b.clock.now)
            store.add_sample_order(f"YP20261205{i}{j}", packet_id=packet, deal_id=deal["id"], party_id=other["id"],
                                   made_at=b.clock.now)
    for value in ("dy_mei_0001", "dy_mei_0002"):                     # (and two 抖音号 of hers: a conflict)
        store.add_fact(pid(b), ac.DY_NO, value, state="heard", source="private", who=ac.HER, chat_id=CREATOR,
                       said_at=b.clock.now - 7200, now=b.clock.now - 7200)
    builds = []
    real = card(b)._others
    monkeypatch.setattr(card(b), "_others", lambda *a: builds.append(1) or real(*a))
    sweep(b)                                                           # (the 聚水潭 round: 20 orders; 15 untied numbers)
    assert len(builds) == 1
    assert len([f for f in store.facts(states=("checked",)) if f["source"] == ac.JST]) == 20
    assert len(untied_lines(b)) == 1
    for _ in range(7):                                                 # (the rounds after: once each at most)
        del builds[:]
        sweep(b, 600)
        assert len(builds) <= 1
        untied_lines(b)                                                # (the admin's queue sends a few a round)
    assert len(untied_lines(b)) == 5                                   # (one question a creator, one at a time)
    assert len([t for t in told(b) if "有两个说法" in t]) == 1
    del builds[:]
    sweep(b)                                                           # (no 聚水潭 round due)
    assert builds == []                                                # (everything asked about: nothing read)
    sweep(b, ac.ASK_REPLACE_SEC)                                       # (her question unanswered a day: looked at
    del builds[:]                                                      # once more, nothing new: quiet after)
    sweep(b)
    assert builds == [] and len([t for t in told(b) if "有两个说法" in t]) == 1


# ── 2026-12-07: 聚水潭's nickname with a live's notice hung on her name ──────────────────────────────────────────────
# The real case: a boss forwarded her side's 「<her name> ID：<抖音号>」; 聚水潭's nickname of that number was her name, a
# dash and the next live's notice (「<her name>—发劵啦！6号6点上新」); the reading's tie asked for the very nickname, the
# number was no proof, and the bot searched by her name, finding another platform's namesake.

def test_a_nickname_with_a_live_notice_hung_on_her_name_is_her_name_and_nothing_looser_is():
    from src.prm import platforms
    fits = platforms.nickname_fits
    assert fits("小美nono", "小美nono") and fits("小美NONO", "小美nono")
    for decorated in ("小美nono—发劵啦！6号6点上新", "小美nono-6号7点 专场", "小美nono｜男装专场", "小美nono(日更)",
                      "小美nono【直播中】", "抖音-小美nono—6号上新", "小美nono丨上新", "小美nono · 穿搭"[:0] + "小美nono·穿搭"):
        assert fits(decorated, "小美nono"), decorated
    for other in ("小美nono2", "小美nonoA—上新", "小美nono 穿搭", "我是小美nono", "小美no—上新", "小", ""):
        assert not fits(other, "小美nono"), other
    assert not fits("小—上新", "小")                                    # (a name of 2 characters at least)
    # a search by her name takes such a row too (account_find, 「做事」's look-ups)
    assert platforms.find_matches({"nickName": "小美nono—6号上新", "platformNo": "dy_x"}, "name", "小美nono")
    assert not platforms.find_matches({"nickName": "小美nono美", "platformNo": "dy_x"}, "name", "小美nono")


def test_a_number_read_next_to_her_name_is_hers_when_jsts_nickname_is_her_name_with_a_notice(clock, tmp_path, made):
    b = setup(clock, tmp_path, made)
    b.prm.handle(gmsg(b, f"小美 ID：{XHS_A}", sender=MEMBER))
    sweep(b)
    answer_read(b, [hers(1, XHS_A, nickname="小美")])
    sweep(b)
    answer(b, {"XHS": [frow(XHS_A, "小美—发劵啦！6号6点上新", uid=STAR_UID)]})
    row = facts(b)[(ac.XHS_NO, XHS_A)]
    assert row["state"] == "checked" and row["detail"].get("tie") == "name"
    assert [e["no"] for e in card(b).known(pid(b))] == [XHS_A]
    # a longer name that only begins with hers is no proof (another creator's 「小美美」)
    b2 = setup(clock, tmp_path / "2", made)
    b2.prm.handle(gmsg(b2, f"小美 ID：{XHS_B}", sender=MEMBER))
    sweep(b2)
    answer_read(b2, [hers(1, XHS_B, nickname="小美")])
    sweep(b2)
    answer(b2, {"XHS": [frow(XHS_B, "小美美—上新", uid=STAR_UID)]})
    assert facts(b2)[(ac.XHS_NO, XHS_B)]["state"] == "heard" and card(b2).known(pid(b2)) == []
