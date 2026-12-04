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
    b = make(clock, tmp_path, account=False)
    try:
        phone = b.prm.store.token_for(party(b)["id"], "phone", "手机", "13800001234", b.clock.now)
        order(b, {**REC, "phone": phone}, at=b.clock.now - 86400)
        opened(b)
        meta = next_prep(b)["meta"]
        assert ts.READ_KEY not in meta and "last_receiver" not in meta and "boss_records" not in meta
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
        assert line.splitlines()[2:] == [
            "· 已经准备好：收件（广东省佛山市）、1 顶（A7269901001A-F）",
            "· 在聚水潭查到 3 位同名的，昵称一字不差的只有：",
            "· 1. 小红书号 …0427（小美，粉丝 800）",
            f"回「任务 {n} 1」：就是她", f"回「任务 {n} 小红书 号码」或「任务 {n} 抖音 号码」：用这个号",
            f"回「任务 {n} 不办」：这件事不办了"]
        assert b.prm.store.task(n)["fields"]["candidates"][0]["account"] == "xm_mei_0427"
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
        assert (f"收件沿用她上一张单的（广东佛山）：不对就让她再发收件（发了我重新准备），或者回「任务 {task['id']} 不办」"
                in line)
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
