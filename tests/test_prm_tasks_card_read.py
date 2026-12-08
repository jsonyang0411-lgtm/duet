"""「做事」 with 达人资料卡 (2026-12-04; src/prm/tasks.py ``_prepare_meta`` / ``_took`` / ``_gap_text`` / ``_ready_lines``):
the owner: an account sent in the group or the private chat, and the task still asked him for it.

What the bot side does: a preparation asks the worker to read the numbers no pattern settles (``meta.read_accounts``,
PRM_ACCOUNT_CARD on), hands it her last order's receiver the bot still keeps (``meta.last_receiver``) and the records a
boss forwarded to her groups (``meta.boss_records``); several accounts of hers are one question of which (never a search
by name), several namesakes with only one of her name exactly as she writes it are asked about alone, a loan the boss
asked for is said to look like a loan, a receiver that went again says so.  The relay and the PRM service are real
(test_prm_tasks' Bot); the worker's answers are written by hand in the shapes tests/test_account_read_worker.py proves.
Every name, account, address and line here is made up.
"""

import json

import pytest

from test_prm import ADMIN, CREATOR
from test_prm_tasks import (REC, admin, answer_prepare, clock, make, next_prep, opened, preview_block,  # noqa: F401
                            prepared, ready_notices, stop, take, tick)

from src.prm import platforms
from src.prm import tasks as ts
from src.prm.store import SENT

XHS_A, XHS_B = "mei_host_a", "87654321"
HERS = [{"platform": "XHS", "account": XHS_A, "uid": "5f0a1b2c3d4e5f6a7b8c9d01", "nickname": "测试甲", "fans": 2700},
        {"platform": "XHS", "account": XHS_B, "uid": "5f0a1b2c3d4e5f6a7b8c9d02", "nickname": "测试乙", "fans": 21000}]


def party(b):
    return b.prm.store.party_by_wxid(CREATOR)


def answer_with(b, **extra):
    """The worker answers the next preparation: ``prepared``'s answer with ``extra`` on top."""
    tick(b, ts.ANSWER_SETTLE_SEC + 1)
    job = take(b, ts.PREPARE_OP)
    kw = {k: extra.pop(k) for k in list(extra) if k in ("gaps", "account", "candidates", "searched", "offline",
                                                         "draft_block", "receiver")}
    answer = {**prepared(job, **kw), **extra}
    b.finish(job["id"], text=json.dumps(answer, ensure_ascii=False))
    return job


def order(b, receiver, *, at, outcome=platforms.VERIFIED):
    deal = b.prm.store.deal_of(party(b)["id"])
    packet = b.prm.store.add_packet(
        deal_id=deal["id"], party_id=party(b)["id"], job_id=None, chat_id=CREATOR, kind="sample", text="",
        attachments=[], intent="", slots={}, stage_proposal="", needs_attention=False, reason="", status=SENT,
        tool="jst.sample_order", now=at,
        platform={"action": {"action": "jst.sample_order", "creator_platform": "dy", "creator_account": "dy_mei_0001",
                             "receiver": receiver}, "execution": {"outcome": outcome}})
    return packet


# ── what a preparation is told ─────────────────────────────────────────────────────────────────────────────────

def test_the_card_on_a_preparation_asks_for_the_reading_and_gets_her_last_kept_receiver(clock, tmp_path):
    b = make(clock, tmp_path, account=False, prm_account_card="on")
    try:
        phone = b.prm.store.token_for(party(b)["id"], "phone", "手机", "13800001234", b.clock.now)
        receiver = {"name": "王小美", "phone": phone, "province": "广东省", "city": "佛山市", "district": "南海区",
                    "address": "某某路100号1栋101"}
        order(b, {**receiver, "name": "旧的"}, at=b.clock.now - 90 * 86400)               # (older than 60 days)
        order(b, receiver, at=b.clock.now - 20 * 86400)
        order(b, {**receiver, "name": "没核验"}, at=b.clock.now - 86400, outcome="FAILED")    # (not verified)
        opened(b)
        prep = next_prep(b)
        assert prep["meta"][ts.READ_KEY] is True and prep["meta"]["last_receiver"] == receiver
        assert "boss_records" not in prep["meta"]
    finally:
        stop(b)
    for cut in ({"address": "（详细地址已清除）"}, {"phone": "13800001234"}, {"district": ""}):
        b = make(clock, tmp_path / str(len(cut)) / list(cut)[0], account=False, prm_account_card="on")
        try:
            phone = b.prm.store.token_for(party(b)["id"], "phone", "手机", "13800001234", b.clock.now)
            order(b, {**REC, "phone": phone, **cut}, at=b.clock.now - 86400)
            opened(b)
            assert "last_receiver" not in next_prep(b)["meta"], cut
        finally:
            stop(b)


def test_the_card_off_a_preparation_is_told_nothing_of_it(clock, tmp_path):
    """The card off: no reading, no last receiver, no names for the reading.  The records a boss forwarded are no card's
    (review 2026-12-04 L-e: a plain 「做事」 thing, as the loan line and the single-namesake question): there whenever
    the boss is among the task's lines, the card on or off."""
    b = make(clock, tmp_path, account=False)
    try:
        phone = b.prm.store.token_for(party(b)["id"], "phone", "手机", "13800001234", b.clock.now)
        order(b, {**REC, "phone": phone}, at=b.clock.now - 86400)
        task = opened(b)
        meta = next_prep(b)["meta"]
        assert ts.READ_KEY not in meta and "last_receiver" not in meta and "boss_records" not in meta
        assert "her_names" not in meta
        deal = b.prm.store.deal_of(party(b)["id"])
        record = "[聊天记录] 她：杂志封面拍摄 拍摄时间：12.06 归还时间：12.09"
        b.prm.store.add_event(deal["id"], party(b)["id"], "group_line",
                              {"chat": "1@chatroom", "who": "boss", "label": "老板", "text": record, "at": b.clock.now},
                              now=b.clock.now - 600)
        task = {**task, "lines": [*task["lines"], {"n": 99, "at": b.clock.now, "who": "boss", "text": "这个建下单",
                                                   "chat": "x"}]}
        assert b.prm.tasks._prepare_meta(task, b.clock.now)[0]["boss_records"] == [record]
    finally:
        stop(b)


def test_the_records_a_boss_forwarded_to_her_group_go_with_a_task_the_boss_is_in(clock, tmp_path):
    b = make(clock, tmp_path, account=False)
    try:
        deal = b.prm.store.deal_of(party(b)["id"])
        record = "[聊天记录] 她：杂志封面拍摄 拍摄时间：12.06 归还时间：12.09 王小美 〈手机1〉"
        for who, text in (("boss", record), ("boss", "大家好"), ("member", "[聊天记录] 别人的")):
            b.prm.store.add_event(deal["id"], party(b)["id"], "group_line",
                                  {"chat": "1@chatroom", "who": who, "label": "老板", "text": text, "at": b.clock.now},
                                  now=b.clock.now - 600)
        task = opened(b)
        assert b.prm.tasks._boss_records(task) == []                     # (no line of the boss's in the task)
        assert "boss_records" not in b.prm.tasks._prepare_meta(task, b.clock.now)[0]
        task = {**task, "lines": [*task["lines"], {"n": 99, "at": b.clock.now, "who": "boss",
                                                   "text": "〔老板私聊交代〕这个建下单", "chat": "x"}]}
        assert b.prm.tasks._boss_records(task) == [record]
        assert b.prm.tasks._prepare_meta(task, b.clock.now)[0]["boss_records"] == [record]
        old = {**task, "window_from": b.clock.now + ts.RECORDS_BACK_SEC}  # (a record older than two days before)
        assert b.prm.tasks._boss_records(old) == []
    finally:
        stop(b)


# ── the notices ────────────────────────────────────────────────────────────────────────────────────────────────

def test_several_accounts_of_hers_are_one_question_of_which_and_task_t_1_links_it(clock, tmp_path):
    b = make(clock, tmp_path, account=False, prm_account_card="on")
    try:
        task = opened(b)
        answer_with(b, gaps=["account"], account=None, candidates=HERS, account_how=ts.HERS,
                    account_why="她那边发了 2 个号，在聚水潭都核过")
        [line] = [t for t in admin(b) if "这一单用哪个" in t]
        n = task["id"]
        rows = line.splitlines()
        assert rows[0] == f"任务 {n} 小美要寄样，她有 2 个号，这一单用哪个" and rows[1].startswith("· 谁要的：")
        assert rows[2:] == [
            "· 已经准备好：收件（广东省佛山市）、1 顶（A7269901001A-F）",
            "· 她那边发了 2 个号，在聚水潭都核过：",
            "· 1. 小红书号 …st_a（测试甲，粉丝 2700）",
            "· 2. 小红书号 …4321（测试乙，粉丝 21000）",
            f"回「任务 {n} 1」：用第 1 个号建单（第 2 个回「任务 {n} 2」）",
            f"回「任务 {n} 小红书 号码」或「任务 {n} 抖音 号码」：用别的号",
            f"回「任务 {n} 不办」：这件事不办了"] or line
        assert XHS_A not in line and "只差她的平台号" not in line
        stored = b.prm.store.task(n)["fields"]
        assert stored["looked"]["how"] == ts.HERS                        # (the question stands as such)
        msg = {**b.msg(f"任务 {n} 2", chat=ADMIN), "sender_id": ADMIN}
        assert b.prm.tasks.admin_command(msg["content"], msg)().startswith(f"好的，任务 {n} 用第 2 位（小红书号 …4321）")
        assert any(l["account"] == XHS_B for l in b.prm.store.creator_links(party(b)["id"]))
    finally:
        stop(b)


def test_only_one_namesake_written_as_she_goes_by_is_asked_about_alone(clock, tmp_path):
    b = make(clock, tmp_path, account=False)
    try:
        task = opened(b)
        same = [{"platform": "DY", "account": "dy_other_01", "nickname": "小美 ", "fans": 10},
                {"platform": "XHS", "account": "xm_mei_0427", "nickname": "小美", "fans": 800},
                {"platform": "DY", "account": "dy_other_02", "nickname": "ＸＩＡＯ小美", "fans": 30}]
        same[0]["nickname"] = "小 美"                                    # (find_key's equal, not as written)
        answer_with(b, gaps=["account"], account=None, candidates=same, searched=["小美"], account_how="name")
        [line] = [t for t in admin(b) if "只差她的平台号" in t]
        n = task["id"]
        # (review 2026-12-04 L-f: never 「就是她」; the others are counted and one answer away)
        assert line.splitlines()[2:] == [
            "· 已经准备好：收件（广东省佛山市）、1 顶（A7269901001A-F）",
            "· 在聚水潭查到同名的，昵称一字不差的只有这一位（另有 2 位同名的）：",
            "· 1. 小红书号 …0427（小美，粉丝 800）",
            f"回「任务 {n} 1」：用这个号建单（看过粉丝数，是她再回）", f"回「任务 {n} 同名」：看另外 2 位同名的",
            f"回「任务 {n} 小红书 号码」或「任务 {n} 抖音 号码」：用这个号",
            f"回「任务 {n} 不办」：这件事不办了"]
        assert "就是她" not in line
        assert b.prm.store.task(n)["fields"]["candidates"][0]["account"] == "xm_mei_0427"
        msg = {**b.msg(f"任务 {n} 同名", chat=ADMIN), "sender_id": ADMIN}
        assert b.prm.tasks.admin_command(msg["content"], msg)().splitlines() == [
            f"任务 {n} 另外 2 位同名的（昵称不是一字不差）",
            "· 2. 抖音号 …r_01（小 美，粉丝 10）",
            "· 3. 抖音号 …r_02（ＸＩＡＯ小美，粉丝 30）",
            f"回「任务 {n} 2」：用第 2 位建单（别的照编号回）", f"回「任务 {n} 1」：还是用昵称一字不差的那一位"]
        assert b.prm.store.task(n)["fields"]["candidates"][0]["account"] == "xm_mei_0427"      # (nothing changed)
        msg = {**b.msg(f"任务 {n} 1", chat=ADMIN), "sender_id": ADMIN}
        assert "…0427" in b.prm.tasks.admin_command(msg["content"], msg)()
    finally:
        stop(b)


def test_two_written_as_she_goes_by_or_one_another_creator_has_is_asked_as_ever(clock, tmp_path):
    b = make(clock, tmp_path, account=False)
    try:
        other = b.prm.register("wxid_creator02", "小兰", "测试达人")
        b.prm.store.add_creator_link(other["id"], "xm_mei_0427", platform="xhs", source="register")
        task = opened(b)
        same = [{"platform": "DY", "account": "dy_other_01", "nickname": "小美 x", "fans": 10},
                {"platform": "XHS", "account": "xm_mei_0427", "nickname": "小美", "fans": 800}]
        answer_with(b, gaps=["account"], account=None, candidates=same, searched=["小美"], account_how="name")
        [line] = [t for t in admin(b) if "只差她的平台号" in t]
        assert "· 在聚水潭按「小美」查了：有 2 位：" in line.splitlines() and "一字不差" not in line
        assert not b.prm.store.task(task["id"])["fields"].get("written")
    finally:
        stop(b)


def test_a_loan_the_boss_asked_for_is_said_to_look_like_one_and_nothing_is_made(clock, tmp_path):
    b = make(clock, tmp_path, account=False)
    try:
        task = opened(b)
        answer_with(b, gaps=["boss_word"], account=None, offline=ts.LOAN_GUESS)
        [line] = [t for t in admin(b) if "看着是借样" in t]
        n = task["id"]
        rows = line.splitlines()
        assert rows[0] == f"任务 {n} 小美要寄样，看着是借样" and rows[1].startswith("· 谁要的：")
        assert rows[2:] == [
            f"· 看着是借样（拍摄用、要归还）：回「任务 {n} 线下」按线下借样单办；是带货达人就回「任务 {n} 小红书 号码」或"
            f"「任务 {n} 抖音 号码」",
            "· 已经准备好：收件（广东省佛山市）、1 顶（A7269901001A-F）",
            f"回「任务 {n} 不办」：这件事不办了"]
        assert "只差她的平台号" not in line and b.prm.store.packets() == [] or all(
            p.get("tool") != "jst.sample_order" for p in b.prm.store.packets())
        msg = {**b.msg(f"任务 {n} 线下", chat=ADMIN), "sender_id": ADMIN}
        assert "线下单这一版机器人不建" in b.prm.tasks.admin_command(msg["content"], msg)()
    finally:
        stop(b)


def test_a_ready_notice_says_the_receiver_went_again_by_its_province_and_city(clock, tmp_path):
    b = make(clock, tmp_path)
    try:
        task = opened(b)
        answer_with(b, draft_block=preview_block(), receiver_reused={"province": "广东省", "city": "佛山市"})
        [line] = ready_notices(b)
        assert (f"收件沿用她上一张单的（广东佛山）：不对就让她再发收件（她之前在别处发过新地址的话也请让她再发，发了我重新准备），"
                f"或者回「任务 {task['id']} 不办」" in line)
        assert "某某路" not in line and "王小美" not in line
        assert b.prm.store.task(task["id"])["fields"]["receiver_reused"] == {"province": "广东省", "city": "佛山市"}
    finally:
        stop(b)
    b = make(clock, tmp_path / "plain")
    try:
        opened(b)
        answer_with(b, draft_block=preview_block())
        assert all("收件沿用" not in t for t in ready_notices(b))
    finally:
        stop(b)


# ── review 2026-12-04: a number the model read, another creator's account, the admin's refusals ────────────────────

def test_review_n1_the_card_on_hands_her_names_for_the_reading(clock, tmp_path):
    b = make(clock, tmp_path, account=False, prm_account_card="on")
    try:
        opened(b)
        assert "小美" in next_prep(b)["meta"]["her_names"]
    finally:
        stop(b)


def test_review_n1_an_account_read_says_who_wrote_it_and_its_jst_nickname(clock, tmp_path):
    b = make(clock, tmp_path, account=False, prm_account_card="on")
    try:
        opened(b)
        tick(b, ts.ANSWER_SETTLE_SEC + 1)
        job = take(b, ts.PREPARE_OP)
        answer = {**prepared(job, draft_block=preview_block(), account="read")}
        answer["account"].update(said_nick="小美", said_by="老板", nickname="小美", fans=2700, tie="name")
        b.finish(job["id"], text=json.dumps(answer, ensure_ascii=False))
        [line] = ready_notices(b)
        assert ("· 这个号：老板在聊天里发的（机器人读出来的）、在聚水潭核过，聚水潭里叫「小美」，粉丝 2700"
                in line.splitlines())
        assert b.prm.tasks._account_line({"party_id": party(b)["id"], "deal_id": 0, "account": {"source": "read"}}) == (
            "这个号：她那边在聊天里发的（机器人读出来的）、在聚水潭核过")            # (an older worker's: as before)
    finally:
        stop(b)


def test_review_n1_an_account_the_bot_knows_as_another_creators_is_a_question_never_an_order(clock, tmp_path):
    b = make(clock, tmp_path, account=False, prm_account_card="on")
    try:
        other = b.prm.register("wxid_creator02", "小兰", "测试达人")
        b.prm.store.add_creator_link(other["id"], "test_daren_01", platform="dy", source="register")
        task = opened(b)
        tick(b, ts.ANSWER_SETTLE_SEC + 1)
        job = take(b, ts.PREPARE_OP)
        answer = prepared(job, draft_block=preview_block(), account="read")
        answer["account"].update(said_nick="小兰", nickname="小兰", fans=50, tie="name")
        b.finish(job["id"], text=json.dumps(answer, ensure_ascii=False))
        assert ready_notices(b) == [] and all(p.get("tool") != "jst.sample_order" for p in b.prm.store.packets())
        [line] = [t for t in admin(b) if "只差她的平台号" in t]
        n = task["id"]
        assert "· 这个号机器人记在另一位在用的达人名下，不一定是她：" in line.splitlines()
        assert "· 1. 抖音号 …n_01（小兰，粉丝 50）" in line.splitlines() and "test_daren_01" not in line
        fields = b.prm.store.task(n)["fields"]
        assert fields["account_how"] == "taken" and b.prm.store.task(n)["account"] in ({}, None)
    finally:
        stop(b)


def test_review_n1_a_number_read_not_tied_to_her_is_asked_with_why(clock, tmp_path):
    b = make(clock, tmp_path, account=False, prm_account_card="on")
    try:
        task = opened(b)
        star = {"platform": "XHS", "account": "star_2024", "uid": "5f0a1b2c3d4e5f6a7b8c9d09", "nickname": "星星", "fans": 900}
        answer_with(b, gaps=["account"], account=None, candidates=[star], searched=["小美"], account_how="read",
                    account_why="她那边在聊天里发的号，聚水潭里的昵称和她的名字对不上，不一定是她")
        [line] = [t for t in admin(b) if "只差她的平台号" in t]
        rows = line.splitlines()
        assert "· 她那边在聊天里发的号，聚水潭里的昵称和她的名字对不上，不一定是她：" in rows
        assert "· 1. 小红书号 …2024（星星，粉丝 900）" in rows and not any("按「小美」" in r for r in rows)
        looked = b.prm.store.task(task["id"])["fields"]["looked"]
        assert looked["how"] == "read" and looked["why"].startswith("她那边在聊天里发的号")
    finally:
        stop(b)
    b = make(clock, tmp_path / "boss", account=False)                 # (a boss's card that is not sure, N2: its reason)
    try:
        task = opened(b)
        answer_with(b, gaps=["account"], account=None, candidates=[star], searched=["小美", "星星"],
                    account_how="boss_name", account_why="按老板在群里发的主页的名字「星星」查到 1 位，可主页的名字和群名对不上，不一定是她")
        [line] = [t for t in admin(b) if "只差她的平台号" in t]
        assert "· 按老板在群里发的主页的名字「星星」查到 1 位，可主页的名字和群名对不上，不一定是她：" in line.splitlines()
        assert b.prm.store.task(task["id"])["fields"]["looked"]["how"] == "boss_name"
    finally:
        stop(b)


def test_review_lb_numbers_refused_on_her_card_never_come_back_in_a_task(clock, tmp_path):
    b = make(clock, tmp_path, account=False, prm_account_card="on")
    try:
        pid = party(b)["id"]
        for kind, value in (("xhs_no", "mei_refused_1"), ("dy_uid", "5100000000000077")):
            b.prm.store.add_fact(pid, kind, value, state="rejected", source="group", who="她那边",
                                 said_at=b.clock.now, now=b.clock.now)
        opened(b)
        refused = next_prep(b)["meta"]["refused"]
        assert refused == {"keys": ["XHS:mei_refused_1"], "uids": ["5100000000000077"]}
    finally:
        stop(b)
    b = make(clock, tmp_path / "off", account=False)                  # (the card off: as before)
    try:
        b.prm.store.add_fact(party(b)["id"], "xhs_no", "mei_refused_1", state="rejected", source="group",
                             said_at=b.clock.now, now=b.clock.now)
        opened(b)
        assert "refused" not in next_prep(b)["meta"]
    finally:
        stop(b)


def test_review_la_the_admins_own_account_clears_his_earlier_refusals(clock, tmp_path):
    b = make(clock, tmp_path, account=False, prm_account_card="on", prm_account_find="on")
    try:
        pid = party(b)["id"]
        b.prm.store.add_fact(pid, "dy_no", "test_daren_01", state="rejected", source="group", who="她",
                             said_at=b.clock.now, now=b.clock.now)
        task = opened(b)
        finder = b.prm.account_find
        with finder._lock:
            finder._entry(task["deal_id"])["no"] = ["DY:test_daren_01"]
            finder._save()
        n = task["id"]
        msg = {**b.msg(f"任务 {n} 抖音 test_daren_01", chat=ADMIN), "sender_id": ADMIN}
        assert b.prm.tasks.admin_command(msg["content"], msg)().startswith(f"好的，任务 {n} 用抖音")
        job = next_prep(b)
        assert job["meta"]["refused"]["keys"] == ["DY:test_daren_01"]   # (the worker checks his answer as it is)
        b.finish(job["id"], text=json.dumps(prepared(job, draft_block=preview_block(), account="admin"),
                                            ensure_ascii=False))
        assert finder.refused(task["deal_id"]) == {}
        assert b.prm.store.fact(pid, "dy_no", "test_daren_01")["state"] == "confirmed"
    finally:
        stop(b)


# ── review 2026-12-05 (the third review) ──────────────────────────────────────────────────────────────────────────

GROUP_CHAT = "200000009@chatroom"


def test_review_h1_her_names_tie_only_names_of_hers_the_search_names_stay_as_they_were(clock, tmp_path):
    """Her group renamed 「老板测试、小美、星星」: 星星 (another creator of her agency) is still a name to SEARCH by
    (``meta.names``, unchanged), never one that ties a number read to her (``meta.her_names``)."""
    b = make(clock, tmp_path, account=False, prm_account_card="on", prm_group_with="老板测试")
    try:
        pid = party(b)["id"]
        deal = b.prm.store.deal_of(pid)
        b.prm.store.add_boss_group(GROUP_CHAT, name="老板测试、小美、星星", found_at=b.clock.now, state="linked",
                                   members=[{"wxid": CREATOR, "name": "小美"}, {"wxid": "wxid_boss01", "name": "老板测试"}],
                                   boss=[{"wxid": "wxid_boss01", "name": "老板测试"}])
        b.prm.store.update_boss_group(GROUP_CHAT, b.clock.now, party_id=pid, deal_id=deal["id"])
        opened(b)
        meta = next_prep(b)["meta"]
        assert "星星" in meta["names"] and "小美" in meta["names"]
        assert meta["her_names"] == ["小美"]
    finally:
        stop(b)


def test_review_l3_a_number_an_older_worker_read_without_its_tie_is_a_question(clock, tmp_path):
    b = make(clock, tmp_path, account=False, prm_account_card="on")
    try:
        task = opened(b)
        tick(b, ts.ANSWER_SETTLE_SEC + 1)
        job = take(b, ts.PREPARE_OP)
        answer = prepared(job, draft_block=preview_block(), account="read")
        answer["account"].update(said_nick="星星", nickname="星星", fans=900)        # (no ``said_by``, no ``tie``)
        b.finish(job["id"], text=json.dumps(answer, ensure_ascii=False))
        assert ready_notices(b) == [] and all(p.get("tool") != "jst.sample_order" for p in b.prm.store.packets())
        [line] = [t for t in admin(b) if "只差她的平台号" in t]
        assert f"· {ts.READ_OLD_WHY}：" in line.splitlines() and "· 1. 抖音号 …n_01（星星，粉丝 900）" in line.splitlines()
        fields = b.prm.store.task(task["id"])["fields"]
        assert fields["account_how"] == "read" and b.prm.store.creator_links(party(b)["id"]) == []
    finally:
        stop(b)


def test_review_l6_another_creators_account_keeps_its_reason_on_the_next_preparation(clock, tmp_path):
    b = make(clock, tmp_path, account=False, prm_account_card="on")
    try:
        other = b.prm.register("wxid_creator02", "小兰", "测试达人")
        b.prm.store.add_creator_link(other["id"], "test_daren_01", platform="dy", source="register")
        task = opened(b)
        tick(b, ts.ANSWER_SETTLE_SEC + 1)
        job = take(b, ts.PREPARE_OP)
        answer = prepared(job, draft_block=preview_block(), account="read")
        answer["account"].update(said_nick="小兰", nickname="小兰", fans=50, tie="name")
        b.finish(job["id"], text=json.dumps(answer, ensure_ascii=False))
        looked = b.prm.store.task(task["id"])["fields"]["looked"]
        assert looked["how"] == "taken" and looked["why"] == ts.TAKEN_WHY
        # prepared again: the worker gives the question that stands back (an older worker calls it "name")
        for how in ("taken", "name"):
            b.prm.tasks._answer(task["id"], "word", ("好了",))
            job = next_prep(b)
            assert job["meta"]["looked"]["how"] == "taken"
            again = prepared(job, gaps=["account"], account=None, candidates=looked["candidates"],
                             searched=looked["names"])
            again.update(account_how=how, account_why=looked["why"])
            b.finish(job["id"], text=json.dumps(again, ensure_ascii=False))
            fields = b.prm.store.task(task["id"])["fields"]
            assert fields["account_how"] == "taken" and fields["looked"]["how"] == "taken", how
        [*_, line] = [t for t in admin(b) if "只差她的平台号" in t]
        assert f"· {ts.TAKEN_WHY}：" in line.splitlines()
    finally:
        stop(b)


def test_review_m2_an_account_a_boss_link_proved_is_checked_for_another_creators_too(clock, tmp_path):
    b = make(clock, tmp_path, account=False, prm_account_card="on", prm_account_find="on")
    try:
        other = b.prm.register("wxid_creator02", "小兰", "测试达人")
        b.prm.store.add_creator_link(other["id"], "test_daren_01", platform="dy", source="register")
        task = opened(b)
        tick(b, ts.ANSWER_SETTLE_SEC + 1)
        job = take(b, ts.PREPARE_OP)
        answer = prepared(job, draft_block=preview_block(), account="boss_link")
        b.finish(job["id"], text=json.dumps(answer, ensure_ascii=False))
        assert ready_notices(b) == [] and b.prm.store.task(task["id"])["fields"]["account_how"] == "taken"
    finally:
        stop(b)


@pytest.mark.parametrize("how", ["console_and_card", "console", "account_find"])
def test_review_m4_a_refusal_after_the_admins_answer_wins_and_is_never_undone(clock, tmp_path, how):
    """The admin picks X (「任务 T 1」: linked); later X is taken off her deal in the console (and refused on her card,
    or 「不是这个号」 in 找平台号); the task is prepared again: his old answer is dropped, X is not linked again, the
    refusal stays."""
    b = make(clock, tmp_path, account=False, prm_account_card="on", prm_account_find="on")
    try:
        pid = party(b)["id"]
        task = opened(b)
        x = {"platform": "DY", "account": "test_daren_01", "uid": "", "nickname": "小美", "fans": 20}
        answer_with(b, gaps=["account"], account=None, candidates=[x], searched=["小美"])
        n = task["id"]
        msg = {**b.msg(f"任务 {n} 1", chat=ADMIN), "sender_id": ADMIN}
        assert b.prm.tasks.admin_command(msg["content"], msg)().startswith(f"好的，任务 {n} 用第 1 位")
        assert [l["account"] for l in b.prm.store.creator_links(pid)] == ["test_daren_01"]
        job = next_prep(b)
        assert job["meta"]["answered"]["candidate"]["account"] == "test_daren_01"
        b.finish(job["id"], text=json.dumps(prepared(job, gaps=["receiver"], account="admin"), ensure_ascii=False))
        b.clock.now += 3600
        if how.startswith("console"):
            assert b.prm.unlink_creator(pid, "test_daren_01")["ok"]              # (the console: 取消关联)
        if how == "console_and_card":
            b.prm.store.add_fact(pid, "dy_no", "test_daren_01", state="heard", source="private", who="她",
                                 said_at=b.clock.now, now=b.clock.now)
            assert b.prm.account_card.refuse(pid, "dy_no", "test_daren_01")     # (refused on her card)
        if how == "account_find":
            finder = b.prm.account_find
            with finder._lock:
                finder._entry(task["deal_id"]).update(no=["DY:test_daren_01"],
                                                      no_at={"dy:test_daren_01": b.clock.now})
                finder._save()
            b.prm.store.delete_creator_link(pid, "test_daren_01")               # (gone without the console's event)
        b.prm.tasks._answer(n, "word", ("好了",))
        job = next_prep(b)
        assert "candidate" not in job["meta"]["answered"] and "candidate_at" not in job["meta"]["answered"]
        b.finish(job["id"], text=json.dumps(prepared(job, gaps=["account"], account=None), ensure_ascii=False))
        assert b.prm.store.creator_links(pid) == []
        if how == "console_and_card":
            assert b.prm.store.fact(pid, "dy_no", "test_daren_01")["state"] == "rejected"
        if how == "account_find":
            assert b.prm.account_find.refused(task["deal_id"]) == {"keys": ["DY:test_daren_01"]}
        assert "candidate" not in b.prm.store.task(n)["fields"]["answered"]
    finally:
        stop(b)


def test_review_m4_a_refusal_while_the_preparation_ran_wins_over_its_result(clock, tmp_path):
    b = make(clock, tmp_path, account=False, prm_account_card="on")
    try:
        pid = party(b)["id"]
        task = opened(b)
        n = task["id"]
        msg = {**b.msg(f"任务 {n} 抖音 test_daren_01", chat=ADMIN), "sender_id": ADMIN}
        assert b.prm.tasks.admin_command(msg["content"], msg)().startswith(f"好的，任务 {n} 用抖音")
        job = next_prep(b)
        assert job["meta"]["answered"]["account"] == {"kind": "douyin", "no": "test_daren_01"}
        b.clock.now += 60
        b.prm.store.add_fact(pid, "dy_no", "test_daren_01", state="heard", source="private", who="她",
                             said_at=b.clock.now, now=b.clock.now)
        assert b.prm.account_card.refuse(pid, "dy_no", "test_daren_01")
        b.finish(job["id"], text=json.dumps(prepared(job, draft_block=preview_block(), account="admin"),
                                            ensure_ascii=False))
        assert ready_notices(b) == [] and b.prm.store.creator_links(pid) == []
        assert b.prm.store.fact(pid, "dy_no", "test_daren_01")["state"] == "rejected"
    finally:
        stop(b)


def test_review_m4_the_refusals_keep_when_they_were_made(clock, tmp_path):
    b = make(clock, tmp_path, account=False, prm_account_card="on", prm_account_find="on")
    try:
        from src.prm import account_find as af
        pid = party(b)["id"]
        deal = b.prm.store.deal_of(pid)
        finder = b.prm.account_find
        with finder._lock:
            state = finder._load()
            state["questions"]["7"] = {"deal": deal["id"], "state": "open", "at": b.clock.now, "first": 7, "how": {},
                                       "c": {"platform": "XHS", "account": "xm_no_0007", "uid": "c" * 24}}
            finder._save()
        assert finder.admin_no([7]).startswith("好的：7 不是她的号")
        assert af.refused_times(b.prm.store, deal["id"]) == {"xhs:xm_no_0007": b.clock.now,
                                                             "uid:" + "c" * 24: b.clock.now}
        assert finder.unrefuse(deal["id"], {"platform": "XHS", "account": "xm_no_0007", "uid": "c" * 24})
        assert af.refused_times(b.prm.store, deal["id"]) == {}
        b.prm.store.add_fact(pid, "xhs_no", "xm_no_0008", state="heard", source="private", who="她",
                             said_at=b.clock.now, now=b.clock.now)
        assert b.prm.account_card.refuse(pid, "xhs_no", "xm_no_0008")
        assert b.prm.account_card.refused_times(pid) == {("xhs_no", "xm_no_0008"): b.clock.now}
    finally:
        stop(b)
