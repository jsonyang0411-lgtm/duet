"""第四次复查 2026-12-05 (review fix 4): "tied to her" made minimal and strict; a refusal of an account really stops it;
the 「号 名字 N」 answer of a 称呼 that ends in digits; the card's untied questions taken in turn.

Three review rounds each found another hole in what ties a number a model read to her.  This round ends it: the tie
sources are exactly (a) her 称呼 (never a placeholder nor an agency's word), (b) the one creator's name of a group's
name the deal was hung on BY that name (or as its anchor), (c) the nickname / UID of an account a person confirmed for
her or a verified sample order of the bot's own was built on, (d) a boss's ``sure`` profile link.  Anything else (a
profile link she or her side shared, her WeChat name, a member's name, the 达人名单, a hand-made order) ends in the one
admin question: more questions, intended.

The relay and the PRM service are real (test_prm_account_card's ``setup``, test_prm_tasks' ``make``); the worker's answers
are written by hand in the shapes the worker tests prove; the worker's own ``find_account`` runs where a walk-through
needs it.  Every name, account, UID and line here is made up.
"""

import json

import pytest

from test_prm import ADMIN, CREATOR
from test_prm_account_card import (answer, card, clock, command, facts, her, made, pid, setup, sweep,  # noqa: F401
                                   told)
from test_prm_account_card_read import answer_read, hers, untied_lines
from test_prm_account_find import frow
from test_prm_boss_groups import GROUP, MEMBER, gmsg
from test_prm_worker import worker  # noqa: F401
from test_account_read_worker import _finder

from src.prm import account_card as ac
from src.prm import account_find as af
from src.prm import boss_groups as bg
from src.prm import card_use

STAR, STAR_NICK, STAR_UID = "xx_star_123", "星星", "5f0a1b2c3d4e5f6a7b8c9d09"
HOST_A, HOST_B = "abc_host", "12345678"


def checked_read(b, line, value, nick, *, sender=MEMBER, platform="xhs", uid="5f0a1b2c3d4e5f6a7b8c9d01",
                 group=True):
    """A line with one number no pattern settles: read (its nickname as written), looked up in 聚水潭 (one creator of
    that nickname): its row."""
    if group:
        b.prm.handle(gmsg(b, line, sender=sender))
    else:
        her(b, line)
    sweep(b)
    answer_read(b, [hers(1, value, platform=platform, nickname=nick)])
    sweep(b)
    answer(b, {"XHS": [frow(value, nick, uid=uid)], "DY": []})
    return facts(b)[(ac.XHS_NO, value)]


# ── 1. the tie sources: (a)-(d) and nothing else ─────────────────────────────────────────────────────────────────

def test_walkthrough_iii_she_shares_another_creators_profile_and_writes_her_id_nothing_is_hers(clock, tmp_path, made):
    """She shares 星星's profile card (「这个达人可以合作啵」) and writes 「星星(id：xx_123) 也想要样品」: 聚水潭 calls the
    number 「星星」, its UID the card's id; before this round her own shared link tied it.  Now nothing is hers: the
    row stays heard, nobody uses it, one question naming 聚水潭's nickname."""
    b = setup(clock, tmp_path, made, group=False, prm_account_find="on")
    finder = b.prm.account_find
    party = b.prm.store.party(pid(b))
    card_msg = {"message_id": "m-star", "chat_id": CREATOR, "sender_id": CREATOR, "sender_name": "小美的微信名",
                "content": "[文件]", "msg_type": 49, "is_group": False, "timestamp": b.clock.now,
                "special": {"kind": "appmsg", "type": "5", "title": f"@{STAR_NICK}的个人主页",
                            "url": f"https://www.xiaohongshu.com/user/profile/{STAR_UID}"}}
    finder.heard(card_msg, party, "[链接]")
    her(b, "这个达人可以合作啵")
    assert card(b).her_name_list(pid(b)) == ["小美"]
    row = checked_read(b, f"{STAR_NICK}(id：{STAR}) 也想要样品", STAR, STAR_NICK, uid=STAR_UID, group=False)
    assert row["state"] == "heard" and row["detail"]["untied"] is True and "tie" not in row["detail"]
    assert card(b).known(pid(b)) == [] and card_use.trusted(b.prm, pid(b), "xhs") == []
    sweep(b)
    assert untied_lines(b) == [
        "小美：她在聊天里发的小红书号 …_123（机器人读出来的，聚水潭里叫「星星」），是她的吗\n"
        "是她的回「号 小美 1」｜不是回「号 小美 不对」"]


@pytest.mark.parametrize("call", ["星光传媒小王", "老板介绍 …0420"])
def test_walkthrough_iv_an_agencys_商务_party_ties_nothing_by_name(clock, tmp_path, made, call):
    """A 商务's party (auto-registered, or her 称呼 an agency's / a placeholder the bot made up): her 称呼 ties nothing,
    the number her side writes under that very name is asked about."""
    b = setup(clock, tmp_path, made)
    b.prm.store.update_party(pid(b), name=call)
    assert card(b).her_name_list(pid(b)) == []
    row = checked_read(b, f"{call}(id：{HOST_A}) 用这个号寄", HOST_A, call)
    assert row["state"] == "heard" and row["detail"]["untied"] is True and card(b).known(pid(b)) == []
    sweep(b)
    assert len(untied_lines(b)) == 1


def test_her_wechat_name_a_members_name_and_the_list_tie_nothing(clock, tmp_path, made):
    """Her WeChat name (找平台号's ``shown``), her name as a member of her group, a 达人名单 row's account: names to SEARCH
    by at most, never what ties a number to her (before this round each of them did)."""
    b = setup(clock, tmp_path, made, prm_account_find="on")
    deal = b.prm.store.deal_of(pid(b))
    finder = b.prm.account_find
    with finder._lock:
        finder._entry(deal["id"])["shown"] = "Mei酱"
        finder._save()
    row = b.prm.store.boss_group(GROUP)
    b.prm.store.update_boss_group(GROUP, b.clock.now, members=[
        {**m, "name": "群里的小美呀"} if m.get("wxid") == CREATOR else m for m in row["members"]])
    b.prm.creator_directory = lambda: [{"wxid": CREATOR, "platform": "XHS", "platform_no": "xhs_list_0001"}]
    b.prm.store.add_fact(pid(b), ac.XHS_NO, "xhs_list_0001", state="checked", source="jst", said_at=b.clock.now,
                         detail={"nickname": "名单里的昵称"}, now=b.clock.now)
    assert card(b).her_name_list(pid(b)) == ["小美"]
    for name, value in (("Mei酱", "mei_dn_0001"), ("群里的小美呀", "mei_member_02")):
        row = checked_read(b, f"{name}(id：{value})", value, name)
        assert row["state"] == "heard" and row["detail"]["untied"] is True, name


def test_a_person_or_a_verified_order_ties_and_a_refused_link_no_more(clock, tmp_path, made):
    """(c): the nickname of an account the admin confirmed (「是这个号」, 「任务 T N」) ties; once he refused it since,
    never; a link only the bot's own 加微信 matching made is no person's word."""
    b = setup(clock, tmp_path, made)
    store = b.prm.store
    store.add_creator_link(pid(b), "xhs_admin_01", platform="xhs", nickname="确认过的号", source=af.SOURCE,
                           confirmed_by="admin", now=b.clock.now)
    store.add_creator_link(pid(b), "dy_auto_0001", platform="dy", nickname="自动关联的号", source="friend_add",
                           now=b.clock.now)
    store.add_event(store.deal_of(pid(b))["id"], pid(b), "friend_add_link",
                    {"account": "dy_auto_0001", "source": "friend_add", "auto": True}, actor="system", now=b.clock.now)
    assert card(b).her_name_list(pid(b)) == ["小美", "确认过的号"]
    b.clock.now += 60
    af.refuse_account(store, pid(b), platform="xhs", account="xhs_admin_01", how="test", now=b.clock.now)
    assert card(b).her_name_list(pid(b)) == ["小美"] and store.creator_links(pid(b), account="xhs_admin_01") == []


def test_only_her_open_deals_give_her_names(clock, tmp_path, made):
    b = setup(clock, tmp_path, made, group=False)
    store = b.prm.store
    old = store.deal_of(pid(b))
    store.add_packet(deal_id=old["id"], party_id=pid(b), job_id=None, chat_id=CREATOR, kind="sample", text="",
                     attachments=[], intent="", slots={}, stage_proposal="", needs_attention=False, reason="",
                     status="sent", tool="jst.sample_order", now=b.clock.now,
                     platform={"action": {"creator_platform": "xhs", "creator_account": "xhs_order_01"},
                               "execution": {"outcome": "VERIFIED_SUCCESS",
                                             "created": {"creator_account": "xhs_order_01"},
                                             "steps": [{"raw": json.dumps({"daren": {"nickName": "寄样单上的昵称"}},
                                                                          ensure_ascii=False)}]}})
    assert card(b).her_name_list(pid(b)) == ["小美", "寄样单上的昵称"]      # (c: a verified order of the bot's)
    store.update_deal(old["id"], b.clock.now, stage="closed")
    assert card(b).her_name_list(pid(b)) == ["小美"]                      # (a closed deal of hers: none of it)


def test_walkthrough_i_her_group_hung_by_its_name_and_her_labelled_number_is_usable_without_a_question(
        clock, tmp_path, made):
    b = setup(clock, tmp_path, made)
    b.prm.store.update_boss_group(GROUP, b.clock.now, name="老板测试&小美", picked=bg.PICK_TITLE)
    assert card(b).her_name_list(pid(b)) == ["小美"]
    b.prm.handle(gmsg(b, "我的小红书号 12345678"))
    sweep(b)
    answer(b, {"XHS": [frow("12345678", "小美", uid="5f0a1b2c3d4e5f6a7b8c9d03")]})
    assert [(e["no"], e["state"]) for e in card(b).known(pid(b))] == [("12345678", "checked")]
    assert card_use.trusted(b.prm, pid(b), "xhs") == ["12345678"]
    for _ in range(3):
        sweep(b, 600)
    assert [t for t in told(b) if "号 小美" in t] == []


def test_the_single_name_of_a_group_hung_by_its_name_ties_and_two_names_tie_none(clock, tmp_path, made):
    b = setup(clock, tmp_path, made)
    b.prm.store.update_party(pid(b), name="mumu qq")
    b.prm.store.update_boss_group(GROUP, b.clock.now, name="老板测试✖️mumu.qq", picked=bg.PICK_TITLE)
    assert card(b).her_name_list(pid(b)) == ["mumu qq", "mumu.qq"]
    for picked in ("", bg.PICK_FIRST):                             # (a person's 「是她」, the first to speak)
        b.prm.store.update_boss_group(GROUP, b.clock.now, picked=picked)
        assert card(b).her_name_list(pid(b)) == ["mumu qq"], picked
    b.prm.store.update_boss_group(GROUP, b.clock.now, picked=bg.PICK_GROUP, name="老板测试×美&mumu.qq")
    assert card(b).her_name_list(pid(b)) == ["mumu qq"]           # (「美」 is a name too: two, never one)
    assert bg.title_creators("ACE7CN×美&星星", ["ACE7CN"]) == ["美", "星星"]
    assert bg.title_creators("ACE7CN&小美 x XX传媒", ["ACE7CN"]) == ["小美", "XX传媒"]


def test_walkthrough_ii_her_sides_two_accounts_one_tied_one_asked_then_a_task_asks_which(clock, tmp_path, made,
                                                                                          worker):  # noqa: F811
    """「口令绑定2个号：甲(id：abc_host)、乙(id：12345678)」, 甲 her 称呼: 甲's number is checked by itself, ONE question about
    乙's; 「号 小美 1」 makes it usable; a task then asks which of her two accounts (never one of them silently)."""
    b = setup(clock, tmp_path, made)
    line = f"口令绑定2个号：小美(id：{HOST_A})、测试乙(id：{HOST_B})"
    b.prm.handle(gmsg(b, line, sender=MEMBER))
    sweep(b)
    answer_read(b, [hers(1, HOST_A, nickname="小美"), hers(1, HOST_B, platform="unknown", nickname="测试乙")])
    sweep(b)
    answer(b, {"XHS": [frow(HOST_A, "小美", uid="5f0a1b2c3d4e5f6a7b8c9d01")]})
    sweep(b, 600)
    answer(b, {"XHS": [frow(HOST_B, "测试乙", uid="5f0a1b2c3d4e5f6a7b8c9d02")], "DY": []})
    got = facts(b)
    assert (got[(ac.XHS_NO, HOST_A)]["state"], got[(ac.XHS_NO, HOST_B)]["state"]) == ("checked", "heard")
    sweep(b)
    [question] = untied_lines(b)
    assert "同一句里还有小红书号 …5678（聚水潭里叫「测试乙」），也是她的吗" in question
    assert command(b, "号 小美 1") == "好的，…5678 记成小美的小红书号（你确认的）"
    entries = card_use.usable(card_use.entries(b.prm, pid(b)))
    assert sorted(e["no"] for e in entries) == sorted([HOST_A, HOST_B])
    meta = {card_use.KEY: card_use.job_accounts(entries)}
    find, _ = _finder([{"platform": "XHS", "account": HOST_A, "uid": "5f0a1b2c3d4e5f6a7b8c9d01", "nickname": "小美"},
                       {"platform": "XHS", "account": HOST_B, "uid": "5f0a1b2c3d4e5f6a7b8c9d02",
                        "nickname": "测试乙"}])
    t = worker.task_stage
    out = t.find_account(find, meta, t.card_numbers(meta[card_use.KEY]), [])
    assert out["account"] is None and out["how"] == t.HERS
    assert sorted(c["account"] for c in out["candidates"]) == sorted([HOST_A, HOST_B])


# ── 2. a refusal really stops the account ──────────────────────────────────────────────────────────────────────────

def test_walkthrough_v_任务_T_1_then_不是这个号_N_the_account_is_used_nowhere(clock, tmp_path, worker):  # noqa: F811
    """「任务 T 1」 links the account (source task); the admin then says 「不是这个号 N」 of it (找平台号's question):
    the link goes, the next preparation has it nowhere (its answer, ``deal_accounts``, her card, the worker's ``have``
    and every search), and the task is back at the account gap."""
    from test_prm_tasks import make, next_prep, opened, prepared, stop
    from test_prm_tasks_card_read import answer_with
    b = make(clock, tmp_path, account=False, prm_account_card="on", prm_account_find="on")
    try:
        p = b.prm.store.party_by_wxid(CREATOR)["id"]
        task = opened(b)
        x = {"platform": "DY", "account": "test_daren_01", "uid": "", "nickname": "小美", "fans": 20}
        answer_with(b, gaps=["account"], account=None, candidates=[x], searched=["小美"])
        n = task["id"]
        msg = {**b.msg(f"任务 {n} 1", chat=ADMIN), "sender_id": ADMIN}
        b.prm.tasks.admin_command(msg["content"], msg)()
        assert [(l["account"], l["source"]) for l in b.prm.store.creator_links(p)] == [("test_daren_01", "task")]
        job = next_prep(b)
        b.finish(job["id"], text=json.dumps(prepared(job, gaps=["receiver"], account="admin"), ensure_ascii=False))
        b.clock.now -= 7200                                    # (this PC's clock corrected backwards meanwhile)
        finder = b.prm.account_find
        deal = b.prm.store.deal_of(p)
        with finder._lock:
            finder._load()["questions"]["7"] = {
                "deal": deal["id"], "state": "open", "at": b.clock.now, "first": 7, "how": {},
                "c": {"platform": "DY", "account": "test_daren_01", "uid": "", "nickname": "小美"}}
            finder._save()
        assert finder.admin_no([7]).startswith("好的：7 不是她的号")
        assert b.prm.store.creator_links(p) == []
        [ev] = b.prm.store.events(deal["id"], kinds=(af.REFUSED_EVENT,))
        assert ev["detail"]["removed"] == 1 and ev["detail"]["tail"] == "…n_01" and "test_daren_01" not in json.dumps(ev)
        b.prm.tasks._answer(n, "word", ("好了",))
        job = next_prep(b)
        meta = job["meta"]
        assert "candidate" not in meta["answered"]
        assert all(a.get("account") != "test_daren_01" for a in meta["deal_accounts"])
        assert "DY:test_daren_01" in meta["refused"]["keys"]
        assert meta["looked"]["candidates"] == []                 # (the question that stands: an older worker's too)
        assert all(e["no"] != "test_daren_01" for e in b.prm.account_card.known(p))
        t = worker.task_stage
        find, _ = _finder([{**x, "uid": "5100000000000077"}])
        out = t.find_account(find, meta, [], ["小美"])
        assert out["account"] is None and out["candidates"] == []
        older = {**meta, "deal_accounts": [{"platform": "DY", "account": "test_daren_01", "uid": "", "source": "deal"}]}
        assert t.find_account(find, older, [], [])["account"] is None        # (an older bot's meta: the worker too)
        b.finish(job["id"], text=json.dumps(prepared(job, gaps=["account"], account=None), ensure_ascii=False))
        task = b.prm.store.task(n)
        assert [g["name"] for g in task["gaps"]] == ["account"] and "candidate" not in task["fields"]["answered"]
    finally:
        stop(b)


def test_the_reviewers_probe_a_refusal_kept_as_before_still_keeps_the_account_out(clock, tmp_path):
    """The review's probe (M4): 「任务 T 1」 linked the account; a refusal of it kept the way the state was written before
    this round (找平台号's ``no`` and its time only, the link left): by this PC's clock the refusal is newer, so the
    next preparation is handed the account nowhere (before: ``deal_accounts`` had it)."""
    from test_prm_tasks import make, next_prep, opened, prepared, stop
    from test_prm_tasks_card_read import answer_with
    b = make(clock, tmp_path, account=False, prm_account_card="on", prm_account_find="on")
    try:
        p = b.prm.store.party_by_wxid(CREATOR)["id"]
        task = opened(b)
        x = {"platform": "DY", "account": "test_daren_01", "uid": "", "nickname": "小美", "fans": 20}
        answer_with(b, gaps=["account"], account=None, candidates=[x], searched=["小美"])
        n = task["id"]
        msg = {**b.msg(f"任务 {n} 1", chat=ADMIN), "sender_id": ADMIN}
        b.prm.tasks.admin_command(msg["content"], msg)()
        job = next_prep(b)
        b.finish(job["id"], text=json.dumps(prepared(job, gaps=["receiver"], account="admin"), ensure_ascii=False))
        b.clock.now += 3600
        finder = b.prm.account_find
        with finder._lock:
            finder._entry(task["deal_id"]).update(no=["DY:test_daren_01"], no_at={"dy:test_daren_01": b.clock.now})
            finder._save()
        b.prm.tasks._answer(n, "word", ("好了",))
        meta = next_prep(b)["meta"]
        assert "candidate" not in meta["answered"]
        assert all(a.get("account") != "test_daren_01" for a in meta["deal_accounts"])
        assert meta["refused"] == {"keys": ["DY:test_daren_01"]}
        assert all(e["no"] != "test_daren_01" for e in b.prm.account_card.known(p))
        assert [l["source"] for l in b.prm.store.creator_links(p)] == ["task"]      # (left, but nobody takes it)
    finally:
        stop(b)


def test_a_refusal_hides_an_earlier_console_link_and_a_later_one_stands_whatever_the_clock(clock, tmp_path, made):
    b = setup(clock, tmp_path, made, group=False)
    store, p = b.prm.store, pid(b)
    store.add_creator_link(p, "dy_console_01", platform="dy", source="register", now=b.clock.now)
    store.add_fact(p, ac.DY_NO, "dy_console_01", state="heard", source="private", who="她", chat_id=CREATOR,
                   said_at=b.clock.now, now=b.clock.now)
    b.clock.now += 60
    assert card(b).refuse(p, ac.DY_NO, "dy_console_01")         # (「号 名字 不对」 / 「不是这个号」 of it)
    assert [(l["platform"], l["source"]) for l in store.creator_links(p)] == [("dy", "register")]   # (a person's: kept)
    assert all(e["no"] != "dy_console_01" for e in card(b).known(p))                             # (... but hidden)
    assert b.prm.unlink_creator(p, "dy_console_01")["ok"]
    b.clock.now -= 7200                                          # (the clock corrected backwards: the order still holds)
    store.add_creator_link(p, "dy_console_01", platform="dy", source="register", now=b.clock.now)
    assert [e["no"] for e in card(b).known(p)] == ["dy_console_01"]


# ── 3. a 称呼 that ends in digits answers the card's question as it says ───────────────────────────────────────────

def untied_row(b, party_id, value, nick, n=0):
    b.prm.store.add_fact(party_id, ac.XHS_NO, value, state="heard", source="group", who=ac.SIDE, chat_id=GROUP,
                         said_at=b.clock.now - 7200 + n, now=b.clock.now - 7200 + n,
                         detail={"read": True, "untied": True, "same": True, "found": 1,
                                 "checked_at": b.clock.now - 7000, "nickname": nick})


def test_walkthrough_vi_a_称呼_小美_25_answers_her_question_exactly_as_it_says(clock, tmp_path, made):
    b = setup(clock, tmp_path, made, group=False)
    b.prm.store.update_party(pid(b), name="小美 25")
    other = b.prm.register("wxid_creator07", "小美", "测试达人")      # (another live creator called exactly 「小美」)
    untied_row(b, pid(b), STAR, STAR_NICK)
    sweep(b)
    [question] = untied_lines(b)
    assert question.endswith("是她的回「号 小美 25：1」｜不是回「号 小美 25：不对」")
    assert command(b, "号 小美 25：1") == "好的，…_123 记成小美 25的小红书号（你确认的）"
    assert facts(b)[(ac.XHS_NO, STAR)]["state"] == "confirmed"
    # the same without the 「：」: still hers, never 「小美」's 25th and first
    untied_row(b, pid(b), "xx_moon_456", "月亮", 1)
    sweep(b, ac.ASK_REPLACE_SEC)
    assert command(b, "号 小美 25 1") == "好的，…_456 记成小美 25的小红书号（你确认的）"
    assert b.prm.store.facts(other["id"]) == []
    # 「号 小美 25：不对」 / 「号 小美 25 不对」, several as 「1、2」
    for value, nick in (("xx_sun_0789", "太阳"), ("xx_sky_0790", "天空")):
        untied_row(b, pid(b), value, nick, 2)
    sweep(b, ac.ASK_REPLACE_SEC)
    assert command(b, "号 小美 25：1、2") == "好的，…0789、…0790 都记成小美 25的号（你确认的）"


def test_two_creators_whose_questions_the_words_fit_get_one_line_never_a_guess(clock, tmp_path, made):
    b = setup(clock, tmp_path, made, group=False)
    b.prm.store.update_party(pid(b), name="小美 2")
    other = b.prm.register("wxid_creator07", "小美", "测试达人")
    untied_row(b, pid(b), STAR, STAR_NICK)
    untied_row(b, other["id"], "xx_moon_456", "月亮", 1)
    untied_row(b, other["id"], "xx_sun_0789", "太阳", 2)
    sweep(b)
    sweep(b, 600)
    assert sorted(card(b)._load()["ask"]) == sorted([str(pid(b)), str(other["id"])])
    said = command(b, "号 小美 2 1")
    assert said == "「号 小美 2 1」对得上 2 位达人的问题（小美 2、小美），没做：名字后面加「：」再发，比如「号 小美 2：1」"
    assert facts(b)[(ac.XHS_NO, STAR)]["state"] == "heard"
    assert command(b, "号 小美：2 1") == "好的，…0789、…_456 都记成小美的号（你确认的）"
    assert command(b, "号 小美 2：1") == "好的，…_123 记成小美 2的小红书号（你确认的）"


# ── 4. the untied questions: every creator in turn ────────────────────────────────────────────────────────────────

@pytest.mark.parametrize("stopped", [6, 20])
def test_stopped_creators_with_lower_ids_never_starve_a_live_ones_question(clock, tmp_path, made, stopped):
    b = setup(clock, tmp_path, made, group=False)
    for n in range(stopped):
        p = b.prm.register(f"wxid_stopped_{n:02d}", f"停用{n}", "测试达人")
        untied_row(b, p["id"], f"stop_no_{n:04d}", f"别人{n}", n)
        b.prm.set_active(p["id"], False)
    late = b.prm.register("wxid_late_0001", "后来的", "测试达人")
    untied_row(b, late["id"], "late_no_0001", "后来的号", 30)
    with card(b)._lock:
        state = card(b)._load()
        got = [card(b)._untied_due(state, b.clock.now + 60 * k) for k in range(3)]
    assert got[0] is not None and got[0][0] == late["id"]


def test_a_line_waiting_for_its_look_ups_takes_no_slot_of_the_round(clock, tmp_path, made):
    b = setup(clock, tmp_path, made, group=False)
    with card(b)._lock:
        state = card(b)._load()
        for n in range(8):
            p = b.prm.register(f"wxid_waiting_{n:02d}", f"等着{n}", "测试达人")
            b.prm.store.add_fact(p["id"], ac.XHS_NO, f"wait_no_{n:04d}", state="heard", source="group", who=ac.SIDE,
                                 chat_id=GROUP, said_at=b.clock.now, now=b.clock.now,
                                 detail={"read": True, "untied": True, "line": f"line{n}", "nickname": f"等{n}"})
            state["bare"][str(p["id"])] = [{"value": f"wait_more_{n:04d}", "read": b.clock.now,
                                            "detail": {"read": True, "line": f"line{n}"}}]
        late = b.prm.register("wxid_late_0001", "后来的", "测试达人")
        untied_row(b, late["id"], "late_no_0001", "后来的号", 30)
        got = card(b)._untied_due(state, b.clock.now + 60)
    assert got is not None and got[0] == late["id"]


# ── 6. the low ones ───────────────────────────────────────────────────────────────────────────────────────────────

def test_a_row_read_before_the_lock_is_asked_about_only_as_it_is_now(clock, tmp_path, made):
    b = setup(clock, tmp_path, made, group=False)
    untied_row(b, pid(b), STAR, STAR_NICK)
    stale = b.prm.store.facts(states=("heard",))
    row = facts(b)[(ac.XHS_NO, STAR)]
    b.prm.store.update_fact(row["id"], state="checked", detail={**row["detail"], "untied": False})   # (meanwhile)
    with card(b)._lock:
        assert card(b)._untied_due(card(b)._load(), b.clock.now, {}, stale) is None


@pytest.mark.parametrize("who", ["boss", "her"])
def test_a_bare_line_of_a_number_waiting_as_a_reading_upgrades_it_only_when_she_or_her_side_wrote_it(
        clock, tmp_path, made, who):
    from test_prm_boss_groups import BOSS_ID
    b = setup(clock, tmp_path, made)
    b.prm.handle(gmsg(b, f"{STAR_NICK}(id：{STAR}) 也看看", sender=MEMBER))
    sweep(b)
    answer_read(b, [hers(1, STAR, platform="xhs", nickname=STAR_NICK)])
    b.prm.handle(gmsg(b, STAR, sender=BOSS_ID if who == "boss" else CREATOR))      # (a line of the number alone)
    sweep(b)
    answer(b, {"XHS": [frow(STAR, STAR_NICK, uid=STAR_UID)], "DY": []})
    row = facts(b)[(ac.XHS_NO, STAR)]
    if who == "boss":
        assert row["state"] == "heard" and row["detail"]["untied"] is True and card(b).known(pid(b)) == []
    else:
        assert row["state"] == "checked"


def test_the_tasks_question_says_which_number_her_name_ties_and_which_only_rode_along(clock, tmp_path):
    from test_prm_tasks import admin, make, opened, stop
    from test_prm_tasks_card_read import answer_with
    b = make(clock, tmp_path, account=False, prm_account_card="on")
    try:
        task = opened(b)
        a = {"platform": "XHS", "account": HOST_A, "uid": "5f0a1b2c3d4e5f6a7b8c9d01", "nickname": "小美", "fans": 2700}
        r = {"platform": "XHS", "account": HOST_B, "uid": "5f0a1b2c3d4e5f6a7b8c9d02", "nickname": "测试乙",
             "fans": 21000, "rider": True}
        answer_with(b, gaps=["account"], account=None, candidates=[a, r], account_how="hers",
                    account_why="她那边同一句里发了 2 个号，在聚水潭都核过")
        [line] = [t for t in admin(b) if "这一单用哪个" in t]
        assert f"任务 {task['id']} 小美要寄样，同一句里发了 2 个号，这一单用哪个" in line
        assert "1. 小红书号 …host（小美，粉丝 2700；对得上她的名字）" in line
        assert "2. 小红书号 …5678（测试乙，粉丝 21000；同一句里的，不一定是她）" in line
    finally:
        stop(b)


def test_closing_review_a_refusal_kept_without_its_time_never_hides_a_link_that_still_exists():
    """Closing review 2026-12-05 (M1): every refusal made before the times were kept has neither a time nor a place in
    the store's order.  A link that still exists was made after it (the old flows never linked a refused number, an
    unlink deleted the link): a person's later confirmation stands.  A refusal of the new kind still wins by the
    store's order, or by the clock when the link is an old row (seq 0)."""
    from src.prm import account_find as af
    old_link = {"platform": "dy", "account": "test_daren_01", "seq": 0, "created_at": 1000.0}
    new_link = {"platform": "dy", "account": "test_daren_01", "seq": 7, "created_at": 1000.0}
    assert af.refused_after((None, 0), old_link) is False
    assert af.refused_after((None, 0), new_link) is False
    assert af.refused_after((2000.0, 0), old_link) is True           # (a timed refusal, later by the clock)
    assert af.refused_after((500.0, 0), old_link) is False
    assert af.refused_after((500.0, 9), new_link) is True            # (the store's order beats a clock set back)
    assert af.refused_after((5000.0, 3), new_link) is False
    marks = {("dy", "test_daren_01"): (None, 0)}
    assert af.link_refused(old_link, marks) is False

