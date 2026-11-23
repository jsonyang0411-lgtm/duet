"""选款网站 on the bot's side (src/prm/sample_site.py, PRM_SAMPLE_SITE_MIN / PRM_SAMPLE_SITE_AUTO; 2026-11-13).

A creator picks her sample hats on a web page (``sample_site/``) and types the receiver herself; the Mac takes the
submissions from the site and each becomes a sample order's draft the bot keeps for a person.  Here the Mac is played
by hand (the jobs' answers are written out); tests/test_sample_site_mac.py runs the real worker against the real site.
Names, numbers and addresses are made up.
"""

import json

import pytest

from platform_fakes import DY_ITEM2, DY_SKU2, DY_SKU2B, JST_ORDER
from test_prm import ADMIN, CREATOR, Bot, Clock, draft

from src.prm import platforms, sample_site
from src.prm.service import event_out, snapshot
from src.prm.store import EXECUTING, PENDING, SUPERSEDED

URL = "https://xuan.example.test/s/AbCdEfGhIjKlMnOpQrStUvWxYz012345"
LINK_LINE = f"老师，我们把在售的款式放在这个页面了，您看看喜欢哪几款，直接在上面选就可以：\n{URL}"
REPLY = "老师，您选的款我们收到啦，已经在安排了～"
PHONE = "13800000000"
RECEIVER = {"name": "小美", "phone": PHONE, "province": "浙江省", "city": "杭州市", "district": "西湖区",
            "address": "测试路 1 号 2 幢 301 室"}
ITEMS = [{"sku": "T1001A-F", "name": "测试渔夫帽", "colour": "黑色", "size": "均码", "image": "a" * 32},
         {"sku": "T1001B-F", "name": "测试渔夫帽", "colour": "米白", "size": "均码", "image": "b" * 32}]
ACCOUNT = "xiaomei_test01"


def make(clock, tmp_path, **prm):
    b = Bot(clock, tmp_path, **{"prm_sample_site_min": 5, **prm})
    b.prm.register(CREATOR, "小美", "测试达人")
    return b


@pytest.fixture
def clock():
    return Clock()


@pytest.fixture
def bot(clock, tmp_path):
    b = make(clock, tmp_path)
    yield b
    b.prm.stop()
    b.relay.stop()


def party(b):
    return b.prm.store.party_by_wxid(CREATOR)


def deal_id(b):
    return b.prm.store.deal_of(party(b)["id"])["id"]


def link_her(b, account=ACCOUNT):
    assert b.prm.store.add_creator_link(party(b)["id"], account, source="console", now=b.clock.now)


def submission(site_id=7, **over):
    return {"id": site_id, "rev": 1, "ref": f"p{over.pop('party_id', 1)}", "kind": "personal", "account": "",
            "items": [dict(i) for i in ITEMS], "receiver": dict(RECEIVER), "purged": False, **over}


def pull_answer(*subs, acked=(), stopped=None):
    return {"version": 1, "op": "site_pull", "acked": list(acked), "submissions": list(subs), "stopped": stopped}


def round_(b, *subs, acked=(), stopped=None):
    """One round: the bot asks, the Mac answers with these submissions; returns the round's job as the worker saw it."""
    b.clock.now += 6 * 60
    assert b.prm.sample_site.sweep() is not None
    job = b.worker_takes()
    assert job["meta"]["op"] == "site_pull"
    b.finish(job["id"], pull_answer(*subs, acked=acked, stopped=stopped))
    return job


def action(receiver_phone="〈手机1〉", account=ACCOUNT):
    return {"action": "jst.sample_order", "shop": "dy", "creator_platform": "dy", "creator_account": account,
            "items": [{"item_id": DY_ITEM2, "skus": [{"sku_id": DY_SKU2, "qty": 1}, {"sku_id": DY_SKU2B, "qty": 1}]}],
            "receiver": {**RECEIVER, "phone": receiver_phone}}


def block(verdict="ready", problems=(), audit=True, **over):
    return {"version": 1, "action": action(), "requested": None, "verdict": verdict, "problems": list(problems),
            "facts": [{"label": "执行时还会做", "value": platforms.AUDIT_FACT}], "steps": [],
            "run": {"steps": ["create", "audit"] if audit else ["create"]} if verdict == "ready" else {},
            "catalog": {"synced_at": 1761400000.0, "title": "测试贝雷帽"}, "previewed_at": 1761400000.0, **over}


def order_answer(site_id=7, **over):
    return draft(**{"intent": "选款网站：她自己选了 2 顶", "slots": {}, "stage_proposal": "", "message_kind": "other",
                    "reply_draft": REPLY, "reason": "", "platform": block(),
                    "site_order": {"v": 1, "id": site_id, "photo_check": False}, **over})


def order_job(b):
    job = b.worker_takes()
    assert job["meta"]["op"] == "site_order", job["meta"]
    return job


def drafted(b, site_id=7, **over):
    """A submission taken in a round and its order's draft back from the Mac: the waiting packet."""
    link_her(b)
    round_(b, submission(site_id))
    job = order_job(b)
    b.finish(job["id"], order_answer(site_id, **over))
    row = b.prm.store.site_order(site_id)
    return b.prm.store.packet(row["packet_id"]) if row["packet_id"] else None


# ── off by default ─────────────────────────────────────────────────────────

def test_everything_is_off_by_default(clock, tmp_path):
    b = Bot(clock, tmp_path)
    b.prm.register(CREATOR, "小美")
    try:
        assert b.prm.sample_site.enabled is False
        assert b.prm.deal_action("site_link", {"deal_id": deal_id(b)}) == {"ok": False, "error": sample_site.OFF_TEXT}
        clock.now += 86400
        assert b.prm.sample_site.sweep() is None
        b.prm.tick()
        assert b.relay.store.list_jobs(10) == []
        assert b.prm.snapshot()["sample_site"] == {"min": 0, "auto": False, "last": None, "unmatched": [],
                                                    "failed": []}
    finally:
        b.prm.stop()
        b.relay.stop()


def test_the_config_takes_the_two_switches_and_refuses_nonsense(monkeypatch):
    from src.config import load_config

    for name in ("PRM_SAMPLE_SITE_MIN", "PRM_SAMPLE_SITE_AUTO"):
        monkeypatch.delenv(name, raising=False)
    cfg = load_config()
    assert cfg.prm_sample_site_min == 0 and cfg.prm_sample_site_auto == "off"
    monkeypatch.setenv("PRM_SAMPLE_SITE_MIN", "5")
    monkeypatch.setenv("PRM_SAMPLE_SITE_AUTO", "on")
    cfg = load_config()
    assert cfg.prm_sample_site_min == 5 and cfg.prm_sample_site_auto == "on"
    assert cfg.prm_sample_site_unmatched_days == 7
    monkeypatch.setenv("PRM_SAMPLE_SITE_MIN", "1")
    with pytest.raises(Exception, match="PRM_SAMPLE_SITE_MIN"):
        load_config()
    monkeypatch.setenv("PRM_SAMPLE_SITE_MIN", "5")
    monkeypatch.setenv("PRM_SAMPLE_SITE_UNMATCHED_DAYS", "0")
    with pytest.raises(Exception, match="PRM_SAMPLE_SITE_UNMATCHED_DAYS"):
        load_config()


# ── 「选款链接」 ───────────────────────────────────────────────────────────

def test_a_link_is_one_job_and_its_fixed_sentence_waits_for_a_person(bot, clock):
    """The job has no line of hers and says what it is; the Mac's answer (a fixed sentence with the link) waits in
    待审批 tagged, the deal says a person must look first; no 「稍等」 goes for it; sent, the link goes out as it came."""
    answer = bot.prm.deal_action("site_link", {"deal_id": deal_id(bot), "max": 5})
    assert answer["ok"] is True
    job = bot.worker_takes()
    assert job["id"] == answer["job"] and job["text"] == ""
    assert job["meta"]["site_link"] == {"by": "console", "ask_account": True, "max": 5}      # (her 抖音号 is not known)
    assert "op" not in job["meta"]                                    # a draft job of her chat, like 补发货盘
    bot.finish(job["id"], draft(intent="发选款链接", slots={}, stage_proposal="", message_kind="other",
                                reply_draft=LINK_LINE, reason="", site_link={"id": 3, "max": 5}))
    packet = bot.prm.store.packet_for_job(job["id"])
    assert packet["status"] == PENDING and packet["route"] == "review" and packet["text"] == LINK_LINE
    assert packet["meta"]["site_link"] is True
    shown = snapshot(bot.prm.store, running=True)
    assert [p["site_link"] for p in shown["pending"] if p["id"] == packet["id"]] == [True]
    notices = " ".join(n["text"] for n in bot.prm.store.deal(deal_id(bot))["notices"])
    assert sample_site.LINK_NOTE in notices
    clock.now += 3600
    bot.prm.send_holding_replies()
    assert bot.texts == []                                            # we started it: nothing of hers to hold
    [ev] = bot.prm.store.events(deal_id(bot), kinds=("site_link",))
    assert ev["actor"] == "console" and event_out(ev)["name"] == "派发选款链接的任务"
    assert bot.prm.decide(packet["id"], "send")["ok"]
    bot.prm.send_approved()
    assert bot.texts and bot.texts[-1][0] == CREATOR and URL in " ".join(t for _, t in bot.texts)


def test_a_link_does_not_ask_for_her_account_when_exactly_one_is_known(bot):
    link_her(bot)
    assert bot.prm.deal_action("site_link", {"deal_id": deal_id(bot)})["ok"]
    assert bot.worker_takes()["meta"]["site_link"] == {"by": "console", "ask_account": False}


@pytest.mark.parametrize("most", [0, 11, "3", True])
def test_a_link_takes_only_a_sane_number_of_hats(bot, most):
    answer = bot.prm.deal_action("site_link", {"deal_id": deal_id(bot), "max": most})
    assert answer["ok"] is False and "1–10" in answer["error"]
    assert bot.relay.store.list_jobs(5) == []


def test_no_link_while_a_person_has_the_chat_or_a_draft_of_hers_waits(bot, clock):
    assert bot.prm.deal_action("mode", {"deal_id": deal_id(bot), "mode": "human"})["ok"]
    answer = bot.prm.deal_action("site_link", {"deal_id": deal_id(bot)})
    assert answer == {"ok": False, "error": "现在不在副驾驶模式（人工接管或暂停），不发选款链接"}
    assert bot.prm.deal_action("mode", {"deal_id": deal_id(bot), "mode": "copilot"})["ok"]
    bot.prm.handle(bot.msg("在吗"))
    answer = bot.prm.deal_action("site_link", {"deal_id": deal_id(bot)})
    assert answer["ok"] is False and "正在写" in answer["error"]


def test_the_admin_types_the_command_in_wechat(clock, tmp_path):
    from src.prm.admin_commands import HELP_TEXT, VERBS

    assert VERBS["选款链接"] == "site_link" and "选款链接 名字" in HELP_TEXT
    b = make(clock, tmp_path, prm_wechat_commands="on")
    try:
        run = b.prm.deal_commands.admin_command("选款链接 小美")
        assert run is not None and "已派发选款链接的任务" in run()
        assert b.worker_takes()["meta"]["site_link"]["by"] == "admin"
    finally:
        b.prm.stop()
        b.relay.stop()


# ── the rounds ─────────────────────────────────────────────────────────────

def test_a_round_is_asked_once_an_interval_and_one_at_a_time(bot, clock):
    assert bot.prm.sample_site.sweep() is None                        # (a bot just started waits a minute)
    clock.now += 61
    first = bot.prm.sample_site.sweep()
    assert first is not None and bot.prm.sample_site.sweep() is None  # one job at a time
    job = bot.worker_takes()
    assert job["meta"] == {"op": "site_pull", "acks": [], "prm_db": bot.prm.store.db_identity()}   # (2026-11-19)
    assert bot.relay.store.get(job["id"])["chat_id"] == sample_site.SYNC_CHAT
    bot.finish(job["id"], pull_answer())
    assert bot.prm.sample_site.sweep() is None                        # not before the interval is over
    clock.now += 5 * 60
    assert bot.prm.sample_site.sweep() is not None
    assert bot.prm.sample_site.status()["last"]["submissions"] == 0


def test_a_submission_becomes_one_order_job_with_the_phone_as_her_placeholder(bot):
    """The order's job carries her codes, the receiver she typed with the phone masked, her known 抖音号; the round's
    own job keeps only a summary (the receivers were in its answer); the same submission in the next round, its job
    still with the Mac, queues nothing again."""
    link_her(bot)
    pulled = round_(bot, submission())
    summary = {"waiting": 0, "orders": 0, "unmatched": 0, "failed": 0}
    [same] = sample_site.check_pull(pull_answer(submission()))["submissions"]
    bot.prm.sample_site._take(same, bot.clock.now, summary)           # (the site gives it again: its job still waits)
    assert summary == {"waiting": 1, "orders": 0, "unmatched": 0, "failed": 0}
    assert len([j for j in bot.relay.store.list_jobs(20) if '"site_order"' in str(j["meta"])]) == 1
    job = order_job(bot)
    order = job["meta"]["site_order"]
    assert order["id"] == 7 and order["account"] == ACCOUNT and [i["sku"] for i in order["items"]] == [
        "T1001A-F", "T1001B-F"]
    assert order["receiver"] == {**RECEIVER, "phone": "〈手机1〉"}
    assert PHONE not in json.dumps(job["meta"], ensure_ascii=False)
    assert job["text"] == "" and job["meta"]["party_id"] == party(bot)["id"]
    kept = bot.relay.store.get(pulled["id"])["result_text"]
    assert PHONE not in kept and "测试路" not in kept and json.loads(kept)["summary"]["orders"] == 1
    row = bot.prm.store.site_order(7)
    assert row["state"] == "queued" and row["job_id"] == job["id"] and row["hats"] == 2 and row["acked"] == 0
    assert "address" not in row and "phone" not in row                # (no receiver in the bot's own table)


def test_the_orders_draft_is_the_bots_own_and_she_cannot_put_it_out_of_date(bot, clock):
    packet = drafted(bot)
    assert packet["status"] == PENDING and packet["job_id"] is None and packet["tool"] == "jst.sample_order"
    assert packet["text"] == REPLY and packet["chat_id"] == CREATOR
    assert packet["meta"]["site_order"] == {"id": 7, "hats": 2, "photo_check": False}
    assert packet["platform"]["action"]["receiver"]["phone"] == "〈手机1〉"
    assert packet["platform"]["preview"]["run"] == {"steps": ["create", "audit"]}
    row = bot.prm.store.site_order(7)
    assert row["state"] == "drafted" and row["packet_id"] == packet["id"]
    [ev] = bot.prm.store.events(deal_id(bot), kinds=("site_order",))
    assert ev["detail"] == {"packet": packet["id"], "site": 7, "hats": 2} and "不用对图" in event_out(ev)["name"]
    shown = [p for p in snapshot(bot.prm.store, running=True)["pending"] if p["id"] == packet["id"]]
    assert shown[0]["site_order"]["photo_check"] is False and shown[0]["platform"]["can_execute"] is True
    bot.prm.handle(bot.msg("老师我选好啦"))                              # her next message: a reply draft of its own
    job = bot.worker_takes()
    bot.finish(job["id"], draft(reply_draft="收到～", message_kind="greeting", slots={}, stage_proposal=""))
    assert bot.prm.store.packet(packet["id"])["status"] == PENDING
    other = bot.prm.store.packet_for_job(job["id"])
    assert other["status"] != SUPERSEDED


def test_approving_makes_and_audits_the_order_with_the_number_put_back(bot):
    packet = drafted(bot)
    assert bot.prm.decide(packet["id"], "execute")["ok"]
    job = bot.worker_takes()
    meta = job["meta"]
    assert meta["op"] == "platform_execute" and meta["run"] == {"steps": ["create", "audit"]}
    assert meta["action"]["receiver"]["phone"] == PHONE and meta["action"]["creator_account"] == ACCOUNT
    assert bot.prm.store.packet(packet["id"])["status"] == EXECUTING
    record = platforms.record(platforms.VERIFIED)
    record.update(key=meta["key"], created={"sample_order_no": JST_ORDER},
                  steps=[{"name": "create", "label": "建", "execute": True, "command": "", "exit_code": 0, "seconds": 1,
                          "verdict": "", "outcome": platforms.VERIFIED, "problems": [], "facts": [], "raw": ""},
                         {"name": "audit", "label": "审", "execute": True, "command": "", "exit_code": 0, "seconds": 1,
                          "verdict": "", "outcome": platforms.VERIFIED, "problems": [], "facts": [], "raw": ""}])
    bot.finish(job["id"], record)
    bot.prm.send_approved()
    assert (CREATOR, REPLY) in bot.texts


def test_no_photo_check_stands_in_the_way_with_the_switch_on(clock, tmp_path):
    """PRM_DRAFT_CONTEXT on: any other sample order without the Mac's photo mark cannot be approved; this one can
    (she picked our own codes), its new preview asks for no photo check, and the answer is not held for one."""
    b = make(clock, tmp_path, prm_draft_context="on")
    try:
        packet = drafted(b)
        assert "draft_context" not in packet["meta"]
        shown = [p for p in snapshot(b.prm.store, running=True, photo_check=True)["pending"] if p["id"] == packet["id"]]
        assert shown[0]["platform"]["can_execute"] is True and shown[0]["platform"]["problems"] == []
        assert b.prm.wechat_review._photo_stop(packet) == ""
        assert b.prm.decide(packet["id"], "repreview")["ok"]
        job = b.worker_takes()
        assert job["meta"]["op"] == "platform_preview" and job["meta"]["site_order"] == {"id": 7}
        assert "draft_context" not in job["meta"]
        b.finish(job["id"], block())                                  # (the Mac's answer has no photo mark)
        fresh = b.prm.store.packet(packet["id"])
        assert fresh["platform"]["preview"]["verdict"] == "ready" and "draft_context" not in fresh["meta"]
        assert b.prm.decide(packet["id"], "execute")["ok"]
        assert b.worker_takes()["meta"]["run"] == {"steps": ["create", "audit"]}
    finally:
        b.prm.stop()
        b.relay.stop()


def test_an_ordinary_sample_order_is_still_held_for_its_photo_check(clock, tmp_path):
    """The exemption is the site's alone: a chat draft's sample order without the photo mark stays held."""
    b = make(clock, tmp_path, prm_draft_context="on")
    try:
        b.prm.handle(b.msg("寄这两顶"))
        job = b.worker_takes()
        b.finish(job["id"], draft(reply_draft="好的老师", message_kind="other", slots={}, stage_proposal="",
                                  platform=block(audit=False)))
        packet = b.prm.store.packet_for_job(job["id"])
        assert packet["platform"]["preview"]["verdict"] == "blocked"
        assert b.prm.decide(packet["id"], "execute")["ok"] is False
    finally:
        b.prm.stop()
        b.relay.stop()


def test_a_stored_submission_is_acked_in_the_next_round_and_only_once(bot):
    drafted(bot)
    job = round_(bot, submission(), acked=[])                         # (the site gives it again: not acked yet)
    assert job["meta"]["acks"] == [7]
    assert len(bot.prm.store.deal_packets(deal_id(bot), statuses=(PENDING,))) == 1      # no second draft
    assert bot.prm.store.site_order(7)["acked"] == 0                  # (the Mac did not say it got there)
    job = round_(bot, acked=[7])
    assert job["meta"]["acks"] == [7] and bot.prm.store.site_order(7)["acked"] == 1
    assert round_(bot)["meta"]["acks"] == []


def test_a_preview_that_does_not_pass_still_waits_for_a_person_and_says_why(bot):
    packet = drafted(bot, platform=block("blocked", ["这位达人归别的账号跟进"]))
    assert packet["status"] == PENDING and packet["needs_attention"] == 1
    assert "归别的账号跟进" in packet["reason"]
    assert bot.prm.decide(packet["id"], "execute")["ok"] is False
    assert "归别的账号跟进" in " ".join(n["text"] for n in bot.prm.store.deal(deal_id(bot))["notices"])


def test_an_order_the_mac_could_not_build_is_tried_again_and_then_only_hourly(bot, clock):
    link_her(bot)
    failed = {"version": 1, "action": None, "requested": None, "verdict": "invalid", "run": {}, "facts": [],
              "steps": [], "problems": ["她选的编码 T1001A-F 这台 Mac 的目录表里没有"], "previewed_at": 1.0}
    for n in range(1, sample_site.TRIES + 1):
        round_(bot, submission())
        job = order_job(bot)
        bot.finish(job["id"], order_answer(platform=failed))
        row = bot.prm.store.site_order(7)
        assert row["state"] == "failed" and row["tries"] == n and row["packet_id"] is None
    assert "目录表里没有" in " ".join(x["text"] for x in bot.prm.store.deal(deal_id(bot))["notices"])
    round_(bot, submission())
    assert bot.relay.next_job(0, ("prm",)) is None                    # not again within the hour
    clock.now += sample_site.RETRY_SEC
    round_(bot, submission())
    job = order_job(bot)
    bot.finish(job["id"], order_answer())
    assert bot.prm.store.site_order(7)["state"] == "drafted"
    assert "目录表里没有" not in " ".join(x["text"] for x in bot.prm.store.deal(deal_id(bot))["notices"])


def test_a_lost_mac_fails_the_try_and_the_site_still_has_it(bot):
    link_her(bot)
    round_(bot, submission())
    job = order_job(bot)
    bot.finish(job["id"], ok=False, text="")
    row = bot.prm.store.site_order(7)
    assert row["state"] == "failed" and row["acked"] == 0 and row["tries"] == 1
    assert round_(bot, submission())["meta"]["acks"] == []            # never acked: the site gives it again
    assert order_job(bot)["meta"]["site_order"]["id"] == 7


def general(site_id=9, account=ACCOUNT, **over):
    """A submission that came by a general link: whoever held the link typed the 抖音号."""
    return submission(site_id, ref="general", kind="general", account=account, **over)


def test_a_general_links_submission_goes_to_the_creator_known_by_that_account_and_always_needs_a_person(bot):
    """Security review 2026-11-13 #1: the 抖音号 of a general link's submission is whatever the submitter typed (anyone
    holding the link can type a creator's public one and their own address).  Its draft goes to her deal, needs a
    person and says so plainly on the card and on the deal; a link of her own (same hats, same Mac answer) does not."""
    link_her(bot)
    round_(bot, general(account=ACCOUNT.upper()))
    job = order_job(bot)
    assert job["meta"]["party_id"] == party(bot)["id"] and job["meta"]["site_order"]["account"] == ACCOUNT.upper()
    bot.finish(job["id"], order_answer(9))
    packet = bot.prm.store.packet(bot.prm.store.site_order(9)["packet_id"])
    assert packet["status"] == PENDING and packet["needs_attention"] == 1
    assert packet["reason"].startswith(sample_site.GENERAL_NOTE) and "没核实" in packet["reason"]
    assert packet["meta"]["site_order"] == {"id": 9, "hats": 2, "photo_check": False, "unverified": True}
    notices = " ".join(n["text"] for n in bot.prm.store.deal(deal_id(bot))["notices"])
    assert "通用链接来的提交" in notices and "先在私聊和她确认收货信息" in notices
    shown = [p for p in snapshot(bot.prm.store, running=True)["pending"] if p["id"] == packet["id"]]
    assert shown[0]["site_order"]["unverified"] is True and shown[0]["needs_attention"]
    assert bot.prm.decide(packet["id"], "execute")["ok"]             # a person who checked may still approve it


def test_a_link_of_her_own_is_not_flagged_as_unverified(bot):
    packet = drafted(bot)
    assert packet["needs_attention"] == 0 and sample_site.GENERAL_NOTE not in packet["reason"]
    assert "unverified" not in packet["meta"]["site_order"]


def test_the_auto_switch_never_makes_a_general_links_order(clock, tmp_path):
    """PRM_SAMPLE_SITE_AUTO on, the preview ready: a general link's order still waits for a person (review #1: with the
    switch on, a stranger's submission in a creator's name was made and audited by itself)."""
    b = make(clock, tmp_path, prm_sample_site_auto="on")
    try:
        link_her(b)
        round_(b, general())
        job = order_job(b)
        b.finish(job["id"], order_answer(9))
        packet = b.prm.store.packet(b.prm.store.site_order(9)["packet_id"])
        assert packet["status"] == PENDING and packet["needs_attention"] == 1
        assert b.relay.next_job(0, ("prm",)) is None                  # nothing was sent to be executed
        assert b.prm.store.events(deal_id(b), kinds=("site_auto",)) == []
    finally:
        b.prm.stop()
        b.relay.stop()


def admin_lines(b):
    return [text for chat, text in b.texts if chat == ADMIN]


def test_nobody_on_the_list_waits_quietly_and_the_admin_gets_one_digest(bot, clock):
    """Review 2026-11-13 #5: fake submissions by a general link must not ring the admin's phone each, nor carry what
    was typed there: one line for all of them at most every DIGEST_SEC, with at most three short 抖音号."""
    subs = [general(20 + n, account=f"stranger_{n:02d}" + "x" * 27) for n in range(5)]
    round_(bot, *subs)
    assert bot.relay.next_job(0, ("prm",)) is None
    row = bot.prm.store.site_order(20)
    assert row["state"] == "unmatched" and row["party_id"] is None and row["told"] == 1
    assert len(bot.prm.sample_site.status()["unmatched"]) == 5
    [line] = admin_lines(bot)
    assert "有 5 份提交在名单里没找到人" in line and "没核实" in line and "7 天没对上的自动放弃" in line
    named = line.split("填的抖音号：")[1].split("）")[0]
    assert named.endswith(" 等") and len(named.replace(" 等", "").split("、")) == sample_site.DIGEST_NAMED
    assert all(len(name) <= sample_site.DIGEST_CHARS for name in named.replace(" 等", "").split("、"))
    for private in (PHONE, "测试路", "小美"):
        assert private not in line                                    # nothing else of what was typed
    job = round_(bot, *subs, general(30, account="one_more"))
    assert job["meta"]["acks"] == [] and len(admin_lines(bot)) == 1   # the same ones again, a new one: no second line
    clock.now += sample_site.DIGEST_SEC
    round_(bot, *subs, general(30, account="one_more"))
    assert len(admin_lines(bot)) == 2 and "有 1 份提交" in admin_lines(bot)[1] and "one_more" in admin_lines(bot)[1]
    link_her(bot, "one_more")                                         # an operator links that account to her
    round_(bot, general(30, account="one_more"))
    assert order_job(bot)["meta"]["site_order"]["id"] == 30


def test_a_submission_nobody_claimed_is_given_up_and_acked_after_a_week(bot, clock):
    """... and does not stay on the site in full for 90 days: after PRM_SAMPLE_SITE_UNMATCHED_DAYS it is acked (the
    site then keeps only remnants)."""
    sub = general(9, account="somebody_else")
    round_(bot, sub)
    clock.now += 6 * 86400
    assert round_(bot, sub)["meta"]["acks"] == [] and bot.prm.store.site_order(9)["state"] == "unmatched"
    clock.now += 86400
    round_(bot, sub)
    row = bot.prm.store.site_order(9)
    assert row["state"] == "dropped" and row["why"] == sample_site.GIVEN_UP and row["party_id"] is None
    assert round_(bot, sub, acked=[9])["meta"]["acks"] == [9]
    assert bot.prm.store.site_order(9)["acked"] == 1 and bot.relay.next_job(0, ("prm",)) is None
    assert round_(bot)["meta"]["acks"] == []


def test_the_days_before_giving_up_can_be_set(clock, tmp_path):
    b = make(clock, tmp_path, prm_sample_site_unmatched_days=2)
    try:
        sub = general(9, account="somebody_else")
        round_(b, sub)
        clock.now += 2 * 86400
        round_(b, sub)
        assert b.prm.store.site_order(9)["state"] == "dropped"
    finally:
        b.prm.stop()
        b.relay.stop()


def test_a_link_of_a_creator_whose_account_is_not_known_is_not_guessed(bot):
    round_(bot, submission())                                         # personal link, no account typed, none known
    assert bot.relay.next_job(0, ("prm",)) is None
    row = bot.prm.store.site_order(7)
    assert row["state"] == "failed" and "抖音号" in row["why"]
    round_(bot, submission(account="typed_by_her"))                   # (a link that asked: what she typed is used)
    assert order_job(bot)["meta"]["site_order"]["account"] == "typed_by_her"


def test_a_submission_purged_on_the_site_is_given_up_and_acked(bot):
    link_her(bot)
    round_(bot, submission(purged=True))
    assert bot.relay.next_job(0, ("prm",)) is None
    assert bot.prm.store.site_order(7)["state"] == "dropped"
    assert round_(bot)["meta"]["acks"] == [7]


def test_a_round_that_did_not_go_through_is_said_and_changes_nothing(bot):
    round_(bot, stopped={"verdict": "unauthorized", "message": "选款网站不认这台 Mac 的管理密钥"})
    last = bot.prm.sample_site.status()["last"]
    assert last["stopped"]["verdict"] == "unauthorized" and last["submissions"] == 0
    b_job = round_(bot)
    assert b_job["meta"]["acks"] == []


def test_an_older_mac_worker_is_said_as_what_it_is(bot, clock):
    """A worker from before this feature: a round fails as a creator's job without a creator, and a 选款链接 job is
    drafted by the model without any link: neither is taken for the real thing."""
    clock.now += 6 * 60
    assert bot.prm.sample_site.sweep() is not None
    job = bot.worker_takes()
    assert bot.relay.finish(job["id"], {"ok": False, "text": "", "error": "任务里没有达人编号", "duration_s": 0})
    bot.relay.tick()
    last = bot.prm.sample_site.status()["last"]
    assert last["stopped"] == {"verdict": "old_worker", "message": sample_site.OLD_WORKER}
    assert bot.prm.deal_action("site_link", {"deal_id": deal_id(bot)})["ok"]
    job = bot.worker_takes()
    bot.finish(job["id"], draft(reply_draft="老师您好～想了解一下您对哪些款式感兴趣呢", message_kind="other", slots={},
                                stage_proposal=""))
    assert bot.prm.store.packet_for_job(job["id"]) is None
    assert sample_site.NO_LINK in " ".join(n["text"] for n in bot.prm.store.deal(deal_id(bot))["notices"])


def test_what_counts_as_a_link_of_the_site():
    assert sample_site.has_link(LINK_LINE) and sample_site.has_link("http://127.0.0.1:8080/g/" + "a" * 32)
    for text in ("", "老师您好", "https://xuan.example.test/", "https://xuan.example.test/s/short", "/s/" + "a" * 32):
        assert not sample_site.has_link(text)


def test_junk_in_the_macs_answer_is_left_out():
    clean = sample_site.check_pull(pull_answer(
        {"id": "7"}, {"id": True}, {"id": -1}, "x",
        {"id": 8, "ref": "p1", "account": "bad account!", "items": [{"sku": "x"}, {"sku": "T1001A-F", "image": "zz"}],
         "receiver": {"name": "小\x00美", "phone": 1}}, acked=[7, "8", True]))
    assert clean["acked"] == [7] and [s["id"] for s in clean["submissions"]] == [8]
    [sub] = clean["submissions"]
    assert sub["account"] == "" and sub["items"] == [{"sku": "T1001A-F", "name": "", "colour": "", "size": "",
                                                      "image": ""}]
    assert sub["receiver"]["name"] == "小 美" and sub["receiver"]["phone"] == ""
    with pytest.raises(ValueError):
        sample_site.check_pull({"op": "something_else"})


# ── PRM_SAMPLE_SITE_AUTO ───────────────────────────────────────────────────

def test_with_the_auto_switch_a_ready_order_is_made_without_anybody(clock, tmp_path):
    b = make(clock, tmp_path, prm_sample_site_auto="on")
    try:
        packet = drafted(b)
        assert packet["status"] == EXECUTING
        job = b.worker_takes()
        assert job["meta"]["op"] == "platform_execute" and job["meta"]["run"] == {"steps": ["create", "audit"]}
        [ev] = b.prm.store.events(deal_id(b), kinds=("site_auto",))
        assert ev["actor"] == "system" and ev["detail"]["packet"] == packet["id"]
    finally:
        b.prm.stop()
        b.relay.stop()


def test_the_auto_switch_never_runs_a_preview_that_did_not_pass(clock, tmp_path):
    b = make(clock, tmp_path, prm_sample_site_auto="on")
    try:
        packet = drafted(b, platform=block("blocked", ["寄过这个商品"]))
        assert packet["status"] == PENDING
        assert b.relay.next_job(0, ("prm",)) is None
    finally:
        b.prm.stop()
        b.relay.stop()


def test_the_auto_switch_refused_leaves_the_draft_for_a_person(clock, tmp_path):
    b = Bot(clock, tmp_path, prm_sample_site_min=5, prm_sample_site_auto="on")
    b.prm.register(CREATOR, "小美")
    b.prm._send = None                                                # (not connected to WeChat: nothing is started)
    try:
        packet = drafted(b)
        assert packet["status"] == PENDING
        assert "没能自动建" in " ".join(n["text"] for n in b.prm.store.deal(deal_id(b))["notices"])
    finally:
        b.prm.stop()
        b.relay.stop()


# ── PRM_SAMPLE_SITE_TIERS: a personal link's limit follows her 档位 (2026-11-18) ──────────────────────────────

LABEL = "近 30 日销售总额 25w-50w（聚水潭，11-18 查）"


def listed(**row):
    """The 达人名单 as Bot._wire_prm_directory hands it to the PRM: her row (looked up: a 档位 and when)."""
    base = {"wxid": CREATOR, "platform": "DY", "platform_no": ACCOUNT, "platform_uid": "", "tier": "",
            "sales_label": "", "profile_note": "", "profile_checked_at": 1761400000.0}
    return lambda: [{**base, **row}]


def tiered(clock, tmp_path, looked_up=True, **row):
    """PRM_SAMPLE_SITE_TIERS on, the list with her row (``row``; ``none=True``: no row of hers) and the 档位 looked up
    here (``looked_up``)."""
    b = make(clock, tmp_path, prm_sample_site_tiers="on")
    b.prm.creator_directory = (lambda: []) if row.pop("none", False) else listed(**row)
    b.prm.tiers_looked_up = looked_up
    return b


def stop(b):
    b.prm.stop()
    b.relay.stop()


def test_the_tier_words_are_the_creator_lists():
    from src.influencer import tiers

    assert (sample_site.TIER_THREE, sample_site.TIER_ASK_LIVE, sample_site.TIER_ANY, sample_site.TIER_NO_SALES) == (
        tiers.TIER_THREE, tiers.TIER_ASK_LIVE, tiers.TIER_ANY, tiers.TIER_NO_SALES)


def test_the_tiers_switch_is_off_by_default_and_then_the_list_counts_for_nothing(bot, clock, tmp_path):
    """Off (the default): a creator the list says has no sales still gets a link of the Mac's default, the job, the
    event and the answer exactly as before, the snapshot has no ``tiers`` and no deal a ``site_tier``."""
    bot.prm.creator_directory = listed(tier=sample_site.TIER_NO_SALES)
    bot.prm.tiers_looked_up = True
    answer = bot.prm.deal_action("site_link", {"deal_id": deal_id(bot)})
    assert answer == {"ok": True, "job": answer["job"]}
    assert bot.worker_takes()["meta"]["site_link"] == {"by": "console", "ask_account": False}   # (the list's 抖音号)
    [ev] = bot.prm.store.events(deal_id(bot), kinds=("site_link",))
    assert ev["detail"] == {"job": answer["job"]}
    shown = bot.prm.snapshot()
    assert "tiers" not in shown["sample_site"]
    assert all("site_tier" not in (p["deal"] or {}) for p in shown["parties"])
    assert sample_site.link_note({"by": "console", "ask_account": True}) == sample_site.LINK_NOTE


@pytest.mark.parametrize("tier, cap, name", [(sample_site.TIER_THREE, 3, "一档「3 款」"),
                                             (sample_site.TIER_ASK_LIVE, 10, "二档「问专场」"),
                                             (sample_site.TIER_ANY, 10, "三档「不限」")])
def test_a_link_carries_as_many_hats_as_her_tier_allows_and_its_card_says_so(clock, tmp_path, tier, cap, name):
    b = tiered(clock, tmp_path, tier=tier, sales_label=LABEL)
    try:
        say = f"按档位：她是{name}，{LABEL}；链接最多选 {cap} 顶"
        if cap == 10:
            say += "（想选多少选多少），发之前先和她说定条件（开不开专场、哪天播）"
        [shown] = [p["deal"]["site_tier"] for p in b.prm.snapshot()["parties"]]
        assert shown == {"tier": tier, "label": LABEL, "max": cap, "say": say, "why": "", "missing": "", "ask": False}
        assert b.prm.snapshot()["sample_site"]["tiers"] is True
        answer = b.prm.deal_action("site_link", {"deal_id": deal_id(b)})
        assert answer == {"ok": True, "job": answer["job"], "tier": tier, "max": cap, "say": say}
        job = b.worker_takes()
        assert job["meta"]["site_link"] == {"by": "console", "ask_account": False, "max": cap, "tier": tier,
                                            "label": LABEL}
        [ev] = b.prm.store.events(deal_id(b), kinds=("site_link",))
        assert ev["detail"] == {"job": job["id"], "max": cap, "tier": tier}
        b.finish(job["id"], draft(intent=f"发选款链接（最多选 {cap} 顶，14 天内有效）", slots={}, stage_proposal="",
                                  message_kind="other", reply_draft=LINK_LINE, reason="", site_link={"id": 3, "max": cap}))
        packet = b.prm.store.packet_for_job(job["id"])
        assert packet["status"] == PENDING and packet["route"] == "review"
        assert packet["reason"] == say                                 # (the card: her 档位, what it allows ...)
        assert packet["needs_attention"] == (cap == 10)                # (... as 要注意 when her conditions come first)
        assert f"{sample_site.LINK_NOTE}；{say}" in " ".join(n["text"] for n in b.prm.store.deal(deal_id(b))["notices"])
        [card] = [p for p in b.prm.snapshot()["pending"] if p["id"] == packet["id"]]
        assert card["site_link"] is True and card["reason"] == say
        assert b.prm.decide(packet["id"], "send")["ok"]                # (a person sends it, as always)
    finally:
        stop(b)


def test_an_explicit_number_above_her_tier_is_refused_and_one_below_it_kept(clock, tmp_path):
    b = tiered(clock, tmp_path, tier=sample_site.TIER_THREE)
    try:
        answer = b.prm.deal_action("site_link", {"deal_id": deal_id(b), "max": 5})
        assert answer == {"ok": False, "error": "按档位她是一档「3 款」：链接最多选 3 顶，不能给 5 顶"}
        assert b.relay.store.list_jobs(5) == []
        answer = b.prm.deal_action("site_link", {"deal_id": deal_id(b), "max": 2})
        assert answer["ok"] and answer["max"] == 2 and answer["say"] == "按档位：她是一档「3 款」；链接最多选 2 顶"
        assert b.worker_takes()["meta"]["site_link"]["max"] == 2
    finally:
        stop(b)
    b = tiered(clock, tmp_path, tier=sample_site.TIER_ASK_LIVE)
    try:
        answer = b.prm.deal_action("site_link", {"deal_id": deal_id(b), "max": 5})
        assert answer["say"] == "按档位：她是二档「问专场」；链接最多选 5 顶，发之前先和她说定条件（开不开专场、哪天播）"
    finally:
        stop(b)


def refusal(missing, todo):
    return f"不知道她的档位（{missing}），不发选款链接：{todo}"


NOT_LISTED = refusal("达人名单里没有她，或者停用了", "先在「达人名单」里加上她、填好抖音号，等名单查到她的档位再发")
NO_NUMBER = refusal("达人名单里没填她的抖音号 / 小红书号", "先在「达人名单」里填上，等名单查到她的档位再发")
NOT_YET = refusal("达人名单还没查过她的档位", "名单在后台按号码从聚水潭查（一分钟查一位），等名单里显示出档位再发")
FAILED = refusal("达人名单没查到她的档位：聚水潭的达人广场里没有 抖音号 xiaomei_test01",
                 "核对名单里她的号码；查不到的一小时后再查，查到了再发")
NO_SALES = "她的档位是「无销售数据」（聚水潭里没有她的销售数据）：按规则不寄样，不发选款链接"


@pytest.mark.parametrize("row, looked_up, why", [
    ({"none": True}, True, NOT_LISTED),
    ({"platform_no": "", "profile_checked_at": None}, True, NO_NUMBER),
    ({"profile_checked_at": None}, True, NOT_YET),
    ({"profile_note": "聚水潭的达人广场里没有 抖音号 xiaomei_test01"}, True, FAILED),
    ({"tier": sample_site.TIER_NO_SALES, "sales_label": "近 30 日销售总额：无数据"}, True, NO_SALES),
    ({"tier": "五档"}, True, refusal("达人名单里她的档位「五档」认不出", "等名单重查到档位再发")),
])
def test_no_tier_that_allows_a_link_refuses_it_on_the_spot_saying_what_is_missing(clock, tmp_path, row, looked_up,
                                                                                    why):
    b = tiered(clock, tmp_path, looked_up=looked_up, **row)
    try:
        assert b.prm.deal_action("site_link", {"deal_id": deal_id(b)}) == {"ok": False, "error": why}
        assert b.relay.store.list_jobs(5) == [] and b.prm.store.events(deal_id(b), kinds=("site_link",)) == []
        [shown] = [p["deal"]["site_tier"] for p in b.prm.snapshot()["parties"]]
        assert shown["max"] == 0 and shown["why"] == why and shown["say"] == ""
    finally:
        stop(b)


def test_a_list_that_cannot_be_read_or_is_not_there_refuses_too(clock, tmp_path):
    b = tiered(clock, tmp_path, tier=sample_site.TIER_ANY)
    try:
        def broken():
            raise OSError("disk")

        b.prm.creator_directory = broken
        assert b.prm.deal_action("site_link", {"deal_id": deal_id(b)}) == {
            "ok": False, "error": refusal("达人名单读不了", "看日志，名单能读了再发")}
        [shown] = [p["deal"]["site_tier"] for p in b.prm.snapshot()["parties"]]       # (the page still shows)
        assert shown["why"] == refusal("达人名单读不了", "看日志，名单能读了再发")
        b.prm.creator_directory = None
        assert b.prm.deal_action("site_link", {"deal_id": deal_id(b)}) == {
            "ok": False, "error": refusal("这台电脑没有达人名单", "看日志，名单能读了再发")}
        assert b.relay.store.list_jobs(5) == []
    finally:
        stop(b)


def test_the_usual_reasons_come_before_her_tier(clock, tmp_path):
    b = tiered(clock, tmp_path, tier=sample_site.TIER_NO_SALES)
    try:
        assert b.prm.deal_action("mode", {"deal_id": deal_id(b), "mode": "human"})["ok"]
        assert b.prm.deal_action("site_link", {"deal_id": deal_id(b)})["error"] == \
            "现在不在副驾驶模式（人工接管或暂停），不发选款链接"
    finally:
        stop(b)


def test_the_tiers_switch_without_the_site_does_nothing(clock, tmp_path):
    b = Bot(clock, tmp_path, prm_sample_site_tiers="on")
    b.prm.register(CREATOR, "小美")
    b.prm.creator_directory = listed(tier=sample_site.TIER_ANY)
    try:
        assert b.prm.sample_site.tiers is False
        assert b.prm.deal_action("site_link", {"deal_id": deal_id(b)}) == {"ok": False, "error": sample_site.OFF_TEXT}
        assert "site_tier" not in b.prm.snapshot()["parties"][0]["deal"]
    finally:
        stop(b)


def test_the_admin_command_says_her_tier_or_why_not(clock, tmp_path):
    b = make(clock, tmp_path, prm_sample_site_tiers="on", prm_wechat_commands="on")
    b.prm.creator_directory = listed(tier=sample_site.TIER_NO_SALES)
    b.prm.tiers_looked_up = True
    try:
        assert b.prm.deal_commands.admin_command("选款链接 小美")() == f"小美：没派发选款链接：{NO_SALES}"
        assert b.relay.store.list_jobs(5) == []
        b.prm.creator_directory = listed(tier=sample_site.TIER_ASK_LIVE)
        assert b.prm.deal_commands.admin_command("选款链接 小美")() == (
            "小美：已派发选款链接的任务，带链接的那句话会进「待审批」，要你看过才发\n"
            "按档位：她是二档「问专场」；链接最多选 10 顶（想选多少选多少），发之前先和她说定条件（开不开专场、哪天播）")
        assert b.worker_takes()["meta"]["site_link"]["max"] == 10
    finally:
        stop(b)


def tiered_general(b, hats=2):
    """A general link's submission of hers (her 抖音号 typed, she is on the list by it) and its order's draft."""
    link_her(b)
    round_(b, general(items=[dict(ITEMS[n % 2], sku=f"T100{n}A-F") for n in range(hats)]))
    job = order_job(b)
    b.finish(job["id"], order_answer(9))
    return b.prm.store.packet(b.prm.store.site_order(9)["packet_id"])


@pytest.mark.parametrize("row, hats, line", [
    ({"tier": sample_site.TIER_THREE, "sales_label": LABEL}, 2, f"按档位：她是一档「3 款」，{LABEL}；最多寄 3 顶，这份选了 2 顶"),
    ({"tier": sample_site.TIER_THREE}, 4, "按档位：她是一档「3 款」；最多寄 3 顶，这份选了 4 顶，比档位多：批之前先和她确认寄哪 3 顶"),
    ({"tier": sample_site.TIER_ASK_LIVE}, 3, "按档位：她是二档「问专场」；可以选到 10 顶（通用链接是统一的上限），这份选了 3 顶；"
                                             "要多选，先问清条件（开不开专场、哪天播）再给她发专属链接"),
    ({"tier": sample_site.TIER_NO_SALES}, 2,
     "按档位：她的档位是「无销售数据」（聚水潭里没有她的销售数据）：按规则不寄样，批之前先想好"),
    ({"profile_checked_at": None}, 2, "按档位：不知道她的档位（达人名单还没查过她的档位）：批之前先核对"),
])
def test_a_general_links_order_says_her_tier_and_is_never_refused_for_it(clock, tmp_path, row, hats, line):
    b = tiered(clock, tmp_path, **row)
    try:
        packet = tiered_general(b, hats)
        assert packet["status"] == PENDING and packet["needs_attention"] == 1
        assert packet["reason"] == "；".join((sample_site.GENERAL_NOTE, line, sample_site.NO_PHOTO_CHECK))
        assert b.prm.decide(packet["id"], "execute")["ok"]               # (a person may still approve it)
    finally:
        stop(b)


def test_a_personal_links_order_and_a_general_one_with_the_switch_off_say_no_tier(clock, tmp_path):
    b = tiered(clock, tmp_path, tier=sample_site.TIER_NO_SALES)
    try:
        packet = drafted(b)                                              # (her own link: its limit was her 档位's)
        assert "按档位" not in packet["reason"]
    finally:
        stop(b)
    b = make(clock, tmp_path)
    b.prm.creator_directory = listed(tier=sample_site.TIER_NO_SALES)
    try:
        packet = tiered_general(b)
        assert packet["reason"] == "；".join((sample_site.GENERAL_NOTE, sample_site.NO_PHOTO_CHECK))
    finally:
        stop(b)


# ── PRM_SAMPLE_SITE_TIERS on a co-pilot bot: the worker looks the 档位 up (op tier_lookup, 2026-11-18) ──────────

WHO = f"抖音号 {ACCOUNT}"


def band(low, label):
    return {"available": True, "min": low, "label": label}


def lookup_answer(platform="DY", account=ACCOUNT, found=True, sales=None, stopped=None):
    """What the worker hands back (``platforms.lookup_result``): her bands only."""
    return {"version": 1, "op": "tier_lookup", "platform": platform, "account": account,
            "found": None if stopped else found, "sales30d": sales if found and not stopped else None,
            "liveAvg": None, "stopped": stopped, "checked_at": 1761400000.0}


def copilot(clock, tmp_path, **row):
    """Tiers on, the 达人名单 does not look 档位 up (no ``tiers_looked_up``): her row with her 抖音号 and no 档位."""
    b = make(clock, tmp_path, prm_sample_site_tiers="on")
    b.prm.creator_directory = (lambda: []) if row.pop("none", False) else listed(
        **{"profile_checked_at": None, **row})
    return b


def lookups(b):
    from src.relay.service import job_meta

    return [{**j, "meta": job_meta(j)} for j in b.relay.store.list_jobs(50) if j["chat_id"] == sample_site.LOOKUP_CHAT]


def ask(b):
    return b.prm.deal_action("site_link", {"deal_id": deal_id(b)})


def answer_lookup(b, **kw):
    """The worker takes the look-up job and answers it."""
    job = b.worker_takes()
    assert job["meta"] == {"op": "tier_lookup", "platform": kw.get("platform", "DY"),
                           "account": kw.get("account", ACCOUNT), "prm_db": b.prm.store.db_identity()}, job["meta"]
    b.finish(job["id"], lookup_answer(**kw))
    return job


def test_a_copilot_bot_asks_the_worker_and_answers_on_the_spot_without_a_link(clock, tmp_path):
    """The console says a click looks her 档位 up first; the click queues one look-up job (her platform and account,
    nothing else: no party, so an old worker fails it rather than drafting) and refuses the link, saying so; a second
    click while it runs queues nothing and says it is running; the answer (her bands, the tier by tiers.tier_of) makes
    the next click a link of 10 hats."""
    b = copilot(clock, tmp_path)
    try:
        [shown] = [p["deal"]["site_tier"] for p in b.prm.snapshot()["parties"]]
        assert shown["ask"] is True and shown["max"] == 0 and shown["number"] == ["DY", ACCOUNT]
        assert shown["why"] == (f"不知道她的档位（还没查过）：点「发选款链接」会先按她的{WHO} 去聚水潭查（通常一分钟内），"
                                "查到以后再点一次")
        assert lookups(b) == []                                         # (the page never looks anything up)
        assert ask(b) == {"ok": False, "error": f"还不知道她的档位：已经请 worker 按她的{WHO} 去聚水潭查了（通常一分钟内），"
                                                 "查到以后再点一次「发选款链接」"}
        [job] = lookups(b)
        assert b.prm.store.events(deal_id(b), kinds=("site_link",)) == []           # no link asked for
        clock.now += 20
        assert ask(b) == {"ok": False, "error": f"正在按她的{WHO} 去聚水潭查档位（20 秒前开始），查到以后再点一次「发选款链接」"}
        assert len(lookups(b)) == 1
        answer_lookup(b, sales=band(300_000, "30w-50w"))
        row = b.prm.store.creator_tier("DY", ACCOUNT)
        assert (row["tier"], row["verdict"], row["label"]) == (sample_site.TIER_ASK_LIVE, "ok", "近 30 日销售总额 30w-50w")
        [shown] = [p["deal"]["site_tier"] for p in b.prm.snapshot()["parties"]]
        assert shown["max"] == 10 and shown["ask"] is False and "二档「问专场」，近 30 日销售总额 30w-50w" in shown["say"]
        answer = ask(b)
        assert answer["ok"] and answer["max"] == 10 and answer["tier"] == sample_site.TIER_ASK_LIVE
        assert b.worker_takes()["meta"]["site_link"]["max"] == 10
    finally:
        stop(b)


def test_the_numbers_come_from_everything_the_bot_knows_of_her(clock, tmp_path):
    """No number on the 达人名单 row: the 抖音号 linked to her (加好友 / 登记达人) is looked up; none anywhere: the
    refusal says so and nothing is queued; a number another active creator has too is nobody's."""
    b = copilot(clock, tmp_path, platform_no="")
    try:
        no = ask(b)
        assert no == {"ok": False, "error": "不知道她的档位（达人名单、寄样单、加微信关联里都没有她的抖音号 / 小红书号），"
                                            "不发选款链接：先在「达人名单」里给她填上抖音号（或者在合作单里关联），"
                                            "再点「发选款链接」会先查她的档位"}
        assert lookups(b) == []
        link_her(b, "linked_dy_02")
        assert "linked_dy_02" in ask(b)["error"]
        assert [j["meta"]["account"] for j in lookups(b)] == ["linked_dy_02"]
    finally:
        stop(b)
    b = copilot(clock, tmp_path)
    try:
        other = b.prm.register("wxid_other_creator", "小丽")
        assert b.prm.store.add_creator_link(other["id"], ACCOUNT, source="console", now=clock.now)
        assert "都没有她的抖音号" in ask(b)["error"] and lookups(b) == []
    finally:
        stop(b)


@pytest.mark.parametrize("stopped, words, again", [
    ({"verdict": "login", "exit_code": 77, "message": "[NOT_LOGGED_IN] 登录失效"}, "查档位时聚水潭登录失效", 120),
    ({"verdict": "wall", "exit_code": 76, "message": "[RISK] 限流"}, "查档位时聚水潭限流或者要人机验证", 3600),
    ({"verdict": "wrong_account", "exit_code": 79, "message": "[WRONG_ACCOUNT]"},
     "worker 那台电脑登录的聚水潭不是它配的子账号", 120),
    ({"verdict": "unavailable", "exit_code": None, "message": "没有配置聚水潭的命令行项目（platforms.jst）"},
     "worker 那边查不了聚水潭：没有配置聚水潭的命令行项目（platforms.jst）", 120),
    ({"verdict": "busy", "exit_code": None, "message": "平台命令行的锁一直没等到"}, "上次没查成：平台命令行的锁一直没等到", 120),
])
def test_a_stop_of_jushuitans_is_said_plainly_and_a_click_asks_again_later(clock, tmp_path, stopped, words, again):
    b = copilot(clock, tmp_path)
    try:
        ask(b)
        answer_lookup(b, stopped=stopped)
        refused = ask(b)
        assert refused["ok"] is False and refused["error"].startswith(f"不知道她的档位（{words}），不发选款链接：")
        assert len(lookups(b)) == 1                                     # (not asked again at once)
        clock.now += again
        assert ask(b)["error"].startswith("还不知道她的档位：已经请 worker") and len(lookups(b)) == 2
    finally:
        stop(b)


def test_not_in_the_daren_square_says_which_number_and_waits_an_hour(clock, tmp_path):
    b = copilot(clock, tmp_path)
    try:
        ask(b)
        answer_lookup(b, found=False)
        assert ask(b)["error"] == (f"不知道她的档位（聚水潭的达人广场里查不到她的{WHO}），不发选款链接：核对她的号码（达人名单、"
                                   "寄样单、加微信关联的）；改对了再点「发选款链接」，没改的一小时后再查")
        clock.now += 600
        assert "查不到" in ask(b)["error"] and len(lookups(b)) == 1
        clock.now += sample_site.LOOKUP_RETRY_SEC
        ask(b)
        assert len(lookups(b)) == 2
    finally:
        stop(b)


def test_an_old_worker_is_said_and_no_sales_data_is_no_link(clock, tmp_path):
    b = copilot(clock, tmp_path)
    try:
        ask(b)
        job = b.worker_takes()                                          # a worker from before the job kind
        assert b.relay.finish(job["id"], {"ok": False, "text": "", "error": "任务里没有达人编号", "duration_s": 0})
        b.relay.tick()
        assert ask(b)["error"] == ("不知道她的档位（worker 还是旧版，不会查档位），不发选款链接：更新 worker 的代码并重启，"
                                   "过两分钟再点「发选款链接」")
        clock.now += sample_site.LOOKUP_AGAIN_SEC
        ask(b)
        answer_lookup(b, sales={"available": False, "label": "无数据"})
        assert ask(b) == {"ok": False, "error": NO_SALES}
    finally:
        stop(b)


def test_one_look_up_at_a_time_and_a_job_nobody_takes_is_said(clock, tmp_path):
    b = copilot(clock, tmp_path)
    try:
        other = b.prm.register("wxid_other_creator", "小丽")
        b.prm.creator_directory = lambda: [
            {"wxid": CREATOR, "platform": "DY", "platform_no": ACCOUNT, "tier": "", "profile_checked_at": None},
            {"wxid": other["wxid"], "platform": "DY", "platform_no": "other_dy_03", "tier": "",
             "profile_checked_at": None}]
        other_deal = b.prm.store.deal_of(other["id"])["id"]
        ask(b)
        assert b.prm.deal_action("site_link", {"deal_id": other_deal}) == {"ok": False, "error": sample_site.LOOKUP_OTHER}
        clock.now += sample_site.LOOKUP_WAIT_SEC + 60
        assert ask(b)["error"] == ("查档位的任务排了 6 分钟还没有结果（worker 不在线？）：worker 在线以后再点「发选款链接」")
        assert len(lookups(b)) == 1
    finally:
        stop(b)


def test_a_late_answer_of_an_earlier_job_and_one_of_another_number_count_for_nothing(clock, tmp_path):
    b = copilot(clock, tmp_path)
    try:
        ask(b)
        first = b.worker_takes()
        assert b.relay.finish(first["id"], {"ok": False, "text": "", "error": "出错了", "duration_s": 0})
        b.relay.tick()
        clock.now += sample_site.LOOKUP_AGAIN_SEC
        ask(b)
        second = b.worker_takes()
        b.prm.sample_site.on_lookup({**first, "status": "done",
                                     "result_text": json.dumps(lookup_answer(sales=band(2_000_000, "200w+")))},
                                    first["meta"])
        assert b.prm.store.creator_tier("DY", ACCOUNT)["tier"] == ""          # (the earlier job's)
        b.finish(second["id"], lookup_answer(account="somebody_else", sales=band(2_000_000, "200w+")))
        row = b.prm.store.creator_tier("DY", ACCOUNT)
        assert row["tier"] == "" and row["verdict"] == "error" and "读不出来" in row["note"]
    finally:
        stop(b)


def test_the_background_looks_one_creator_up_a_round_and_again_a_day_later(clock, tmp_path):
    """sweep_tiers: at most one look-up every LOOKUP_GAP_SEC, none while one is in flight; a found 档位 is looked up
    again after LOOKUP_FRESH_SEC; a stop that holds for everybody pauses it for an hour; off, or where the 达人名单
    looks 档位 up itself, it queues nothing."""
    b = copilot(clock, tmp_path)
    try:
        site = b.prm.sample_site
        job_id = site.sweep_tiers()
        assert job_id is not None and site.sweep_tiers() is None        # one in flight
        answer_lookup(b, sales=band(50_000, "5w-10w"))
        clock.now += sample_site.LOOKUP_GAP_SEC
        assert site.sweep_tiers() is None                               # found today: not due
        assert b.prm.sample_site.tier_of(party(b))["max"] == 3
        clock.now += sample_site.LOOKUP_FRESH_SEC
        assert site.sweep_tiers() is not None
        answer_lookup(b, stopped={"verdict": "login", "exit_code": 77, "message": "登录失效"})
        row = b.prm.store.creator_tier("DY", ACCOUNT)
        assert row["tier"] == sample_site.TIER_THREE and row["verdict"] == "login"    # (the 档位 found stays a day)
        clock.now += sample_site.LOOKUP_RETRY_SEC - 10
        assert site.sweep_tiers() is None                               # paused: login holds for everybody
        clock.now += 20
        assert site.sweep_tiers() is not None
    finally:
        stop(b)
    b = make(clock, tmp_path)                                           # switch off
    b.prm.creator_directory = listed(profile_checked_at=None)
    try:
        clock.now += 3600
        assert b.prm.sample_site.sweep_tiers() is None and lookups(b) == []
        b.prm.tick()
        assert lookups(b) == []
    finally:
        stop(b)
    b = copilot(clock, tmp_path)
    b.prm.tiers_looked_up = True                                        # the Mac's edge list looks them up itself
    try:
        clock.now += 3600
        assert b.prm.sample_site.sweep_tiers() is None and lookups(b) == []
        assert "达人名单还没查过她的档位" in ask(b)["error"]
    finally:
        stop(b)


def test_the_admin_command_on_a_copilot_bot_starts_the_look_up_and_hides_her_number(clock, tmp_path):
    b = make(clock, tmp_path, prm_sample_site_tiers="on", prm_wechat_commands="on")
    b.prm.creator_directory = listed(profile_checked_at=None)
    try:
        said = b.prm.deal_commands.admin_command("选款链接 小美")()
        assert said.startswith("小美：没派发选款链接：还不知道她的档位：已经请 worker 按她的抖音号 ")
        assert ACCOUNT not in said and ACCOUNT[-4:] in said            # (the admin's chat shows the last 4 only)
        assert len(lookups(b)) == 1
    finally:
        stop(b)
