"""达人资料卡 · 平台号 (PRM_ACCOUNT_CARD, 2026-12-02) end to end with the REAL recorder: the case of 2026-12-01.

Her samples were arranged in her group and the order made by hand; her private chat never held her UID.  When she asked
for exclusive links, 「建链接」 answered 「不知道她的抖音 UID」 and the owner typed the UID into the draft note by hand.
Here a member of her side writes her 抖音 UID in her group (heard live, or read back from the group's history), 聚水潭
finds it by that number (checked, her 抖音号 paired); she asks for an exclusive link in her private chat: her draft job
carries her card, the worker's prompt (the real ``prm_prompt``) has the card's line and nothing that asks her for an
account; the admin's 「建链接 小美 <编码>」 starts its run with that UID and says where it has it from.  The same
conversation with the switch off is the behaviour of 2026-12-01.  Two different UIDs in two places: the owner is asked
once, the line says the two-versions ending, 「建链接」 uses neither until 「号 小美 1」.  「资料卡 小美」 in the admin's chat
and the assistant's ``assist.py card 小美`` on the same database file say the same facts, the file not changed by a byte.

The relay and the PRM service are real (test_prm_boss_groups' ``make``: a fake WeChat records every message; the group
backend is test_prm_account_card's ``CardBackend`` with the reader of 读聊天), prm.db is a file; the worker's look-up
answers are written by hand in the shape test_prm_account_find uses; the admin's commands go through the admin command
handler as Bot._wire_friend_adds hands them over.  Every name, account, UID and code here is made up."""

import hashlib
import json
import time

import pytest

from test_assistant_tool import run, tool  # noqa: F401
from test_prm import ADMIN, CREATOR, Clock, draft
from test_prm_account_card import CardBackend, admin_msg, answer, card_jobs, made, sweep, told  # noqa: F401
from test_prm_account_find import frow
from test_prm_boss_groups import GROUP, MEMBER, boss_makes, gmsg, make
from test_prm_boss_premise import text_line
from test_prm_worker import worker  # noqa: F401

from src.admin import AdminCommandHandler
from src.prm import account_find as af
from src.prm import card_use
from src.prm import link_cmd as lc
from src.prm.service import PrmService
from src.prm.store import PrmStore

UID, UID2 = "5100000000000071", "5100000000000072"      # her 抖音 UID, and another one said elsewhere
DY = "dy_mei_8801"                                        # her 抖音号 (聚水潭 pairs it with UID)
CODE = "A7260727023"                                      # a style code (test_prm_link_cmd's CODE1)
ASK = "老师，专属链接可以开了吗"


@pytest.fixture
def clock():
    return Clock(time.mktime((2026, 12, 2, 10, 0, 0, 0, 0, -1)))


def setup(clock, tmp_path, made, *, on=True, backend=None):  # noqa: F811
    """The bot: PRM_BOSS_GROUPS (the boss's group linked to her), 合作单指令, 达人的平台号自己找 (its look-ups by name not run:
    not this case's), PRM_ACCOUNT_CARD ``on``; prm.db a file (the assistant reads it); the admin's command handler."""
    backend = backend if backend is not None else CardBackend()
    b = make(clock, tmp_path, backend=backend, prm_account_card="on" if on else "off", prm_wechat_commands="on",
             prm_account_find="on")
    made(b)
    b.prm.stop()
    b.db = tmp_path / "bot" / "data" / "prm.db"
    b.db.parent.mkdir(parents=True)
    b.prm = PrmService(b.prm._config, b.relay, store=PrmStore(str(b.db)), clock=b.clock, send=b._send,
                       send_file=b._send_file)
    b.prm.boss_groups.attach(b.backend)
    b.prm._pause = lambda sec: False
    b.prm.account_find.sweep = lambda now=None: None
    b.her = b.prm.register(CREATOR, "小美", "测试达人")
    assert boss_makes(b) == 1
    opening = b.relay.store.latest_open(GROUP, drafts_only=True, system=False)
    if opening is not None:
        b.relay.store.cancel_if_pending(opening["id"], b.clock.now)
    b.handler = AdminCommandHandler()
    b.handler.set_deal_commands(b.prm.deal_commands)
    if b.prm.account_card.on:                              # (as Bot._wire_friend_adds hands it over)
        b.handler.set_account_card_answers(b.prm.account_card)
    return b


def admin(b, text):
    """The admin types ``text`` in his own chat: the answer of the admin command handler."""
    return b.handler.handle(text, admin_msg(b, text))


def wanted(b):
    """达人的平台号自己找 found nothing by her name: her next draft would ask her for her account."""
    finder = b.prm.account_find
    with finder._lock:
        finder._entry(b.prm.store.deal_of(b.her["id"])["id"]).update(wanted=b.clock.now, noted=b.clock.now)
        finder._save()


def known(b):
    return [{k: v for k, v in e.items() if k != "said_at"} for e in b.prm.account_card.known(b.her["id"])]


def her_job(b, text=ASK):
    """She writes in her private chat: her draft job (its meta read), as the worker will take it."""
    b.prm.handle(b.msg(text))
    job = b.relay.store.latest_open(CREATOR, drafts_only=True, system=False)
    return {"id": job["id"], "text": job["text"], "meta": json.loads(job["meta"])}


def prompt(worker, b, job):  # noqa: F811
    return worker.prm_prompt(job, b.her["id"], "小美", f"deals/{b.her['id']}.md", [], [])


def step_notes(b):
    return [json.loads(j["meta"])["system_note"] for j in b.relay.store.list_jobs(100)
            if '"system_note"' in str(j.get("meta") or "")]


def checked(b):
    """The card's look-up by the number (days later, when none is in flight yet): 聚水潭 finds exactly one creator, her
    抖音号 with it."""
    if not b.prm.account_card._load()["job"]:
        b.clock.now += 3 * 86400
        sweep(b)
    job = answer(b, {"DY": [frow(DY, "小美", uid=UID, platform="DY")]})
    assert job["meta"]["searches"] == [{"platform": "DY", "query": UID, "by": "uid"}]
    assert known(b) == [{"platform": "dy", "no": DY, "uid": UID, "state": "checked", "from": "聚水潭查到的",
                         "conflict": False}]


CHECKED_LINE = (f"机器人记着她的平台号：抖音号 {DY}（UID {UID}）（聚水潭查到的）。"
                "要用平台号时先用这里的，不要再问她要；这里没有的平台才问。")


def she_asks_and_the_admin_builds(b, worker):  # noqa: F811
    """Her private chat: the draft job carries her card and no ``wanted``; the worker's line; 「建链接」 with her UID."""
    wanted(b)
    job = her_job(b)
    meta = job["meta"]
    assert meta[card_use.KEY] == [{"platform": "dy", "no": DY, "uid": UID, "state": "checked", "from": "聚水潭查到的",
                                   "conflict": False}]
    assert af.META not in meta                                   # (no 「ask her once」)
    said = prompt(worker, b, job)
    lines = said.split("\n")
    assert lines.count(CHECKED_LINE) == 1 and lines.index(CHECKED_LINE) < lines.index("<creator_message>")
    assert worker.ACCOUNT_WANTED_LINE not in said and "问一次她的小红书号或抖音号" not in said
    answered = admin(b, f"建链接 小美 {CODE}")
    assert answered.startswith(f"小美：准备开专属佣金、建专属链接（抖音 UID …{UID[-4:]}（聚水潭查到的））：按「你给的编码」：{CODE}，")
    assert "不知道她的抖音 UID" not in answered and UID not in answered
    [note] = step_notes(b)
    assert f"达人的抖音 UID 是 {UID}（聚水潭查到的），creator_platform_id 就填它。" in note
    assert b.prm.link_cmd._load(b.prm.store.deal_of(b.her["id"])["id"])["uid"] == UID


# ── the real case ───────────────────────────────────────────────────────────────

def test_her_uid_said_in_her_group_heard_live_checked_then_used(clock, tmp_path, made, worker):  # noqa: F811
    b = setup(clock, tmp_path, made)
    b.prm.handle(gmsg(b, f"老师好，她的抖音 UID：{UID}", sender=MEMBER))       # (her side, in her group)
    assert known(b) == [{"platform": "dy", "no": "", "uid": UID, "state": "heard", "from": "她那边在群里发的",
                         "conflict": False}]
    # (heard, before the check: where it was said, and that it is not checked yet)
    assert worker.card_line({card_use.KEY: card_use.job_accounts(card_use.entries(b.prm, b.her["id"]))}) == (
        f"机器人记着她的平台号：抖音 UID {UID}（她那边在群里发的，聊天里说过、还没核）。"
        "要用平台号时先用这里的，不要再问她要；这里没有的平台才问。")
    checked(b)
    she_asks_and_the_admin_builds(b, worker)


def test_her_uid_read_back_from_her_groups_history_checked_then_used(clock, tmp_path, made, worker):  # noqa: F811
    backend = CardBackend()
    b = setup(clock, tmp_path, made, backend=backend)
    said = b.clock.now - 4 * 86400
    backend.private[GROUP] = [text_line(said, "老师们好", sender=MEMBER),
                              text_line(said + 60, f"她的抖音 UID：{UID}", sender=MEMBER)]
    sweep(b)                                                     # (the switch's first round: her chats read back)
    assert GROUP in [p[0] for p in backend.peeks]
    assert known(b) == [{"platform": "dy", "no": "", "uid": UID, "state": "heard", "from": "她那边在群里发的",
                         "conflict": False}]
    assert b.prm.account_card.known(b.her["id"])[0]["said_at"] == said + 60
    checked(b)
    she_asks_and_the_admin_builds(b, worker)


def test_off_the_same_conversation_is_2026_12_01s(clock, tmp_path, made, worker):  # noqa: F811
    """The behaviour the feature ends: no card, the draft asks her for her account, 「建链接」 does not know her UID."""
    backend = CardBackend()
    b = setup(clock, tmp_path, made, on=False, backend=backend)
    backend.private[GROUP] = [text_line(b.clock.now - 86400, f"她的抖音 UID：{UID}", sender=MEMBER)]
    b.prm.handle(gmsg(b, f"老师好，她的抖音 UID：{UID}", sender=MEMBER))
    b.clock.now += 3 * 86400
    sweep(b)
    b.prm.tick()
    wanted(b)
    job = her_job(b)
    assert card_use.KEY not in job["meta"] and job["meta"][af.META] == {"wanted": True}
    said = prompt(worker, b, job)
    assert worker.ACCOUNT_WANTED_LINE in said and "机器人记着她的平台号" not in said
    assert admin(b, f"建链接 小美 {CODE}") == f"小美：{lc.NO_UID_TEXT.format(known='')}"
    assert step_notes(b) == [] and b.prm.store.facts() == [] and card_jobs(b) == [] and backend.peeks == []
    assert admin(b, "资料卡 小美") is None                        # (no command)


# ── two UIDs in two places ──────────────────────────────────────────────────────

def test_two_uids_in_two_places_are_asked_once_used_by_nobody_until_the_owner_picks(clock, tmp_path, made,  # noqa: F811
                                                                                    worker):
    b = setup(clock, tmp_path, made)
    b.prm.handle(gmsg(b, f"她的抖音 UID：{UID}", sender=MEMBER))
    first = b.clock.now
    b.clock.now += 3600
    b.prm.handle(b.msg(f"UID：{UID2}"))                          # (she, in her private chat: another one)
    second = b.clock.now
    sweep(b)
    answer(b, {"DY": []})                                        # (neither found in 聚水潭)
    sweep(b, 3600)
    answer(b, {"DY": []})
    sweep(b)
    day = lambda at: time.strftime("%m-%d", time.localtime(at))  # noqa: E731
    question = ("小美的抖音 UID有两个说法，机器人先不用：\n"
                f"1. …{UID[-4:]}（{day(first)} 她那边在群里发的）\n"
                f"2. …{UID2[-4:]}（{day(second)} 她在私聊里发的）\n"
                "回「号 小美 1」就用第 1 个｜都不对回「号 小美 不对」")
    assert told(b)[-1] == question
    for _ in range(3):
        sweep(b, 3600)
    assert told(b).count(question) == 1                          # (once)
    # her draft: the card's line with the two-versions ending, nothing that tells the model to use or ask either
    job = her_job(b)
    assert [(e["uid"], e["conflict"]) for e in job["meta"][card_use.KEY]] == [(UID2, True), (UID, True)]
    said = prompt(worker, b, job)
    assert said.split("\n").count(
        f"机器人记着她的平台号：抖音 UID {UID2}（她在私聊里发的，聊天里说过、还没核）；抖音 UID {UID}（她那边在群里发的，聊天里说过、还没核）。"
        "有两个说法、还没定是哪个：先不要用、也不要问她，needs_attention 请运营定。") == 1
    assert "要用平台号时先用它" not in said and worker.ACCOUNT_WANTED_LINE not in said
    # 「建链接」 uses neither: it says so and how to settle it (never 「备注 名字：UID」)
    assert admin(b, f"建链接 小美 {CODE}") == f"小美：{lc.NO_UID_CLASH_TEXT}"
    assert step_notes(b) == []
    # the owner picks the first: the run uses it, and says where it has it from
    assert admin(b, "号 小美 1") == f"好的，小美的抖音 UID用第 1 个：…{UID[-4:]}，另外的不用了"
    answered = admin(b, f"建链接 小美 {CODE}")
    assert answered.startswith(f"小美：准备开专属佣金、建专属链接（抖音 UID …{UID[-4:]}（你确认过的））：")
    assert f"达人的抖音 UID 是 {UID}（你确认过的），creator_platform_id 就填它。" in step_notes(b)[0]


# ── the owner's two views of her card ───────────────────────────────────────────

def test_the_admins_card_and_the_assistants_card_say_the_same_and_the_file_is_untouched(clock, tmp_path, made,
                                                                                         tool, capsys,  # noqa: F811
                                                                                         monkeypatch):
    b = setup(clock, tmp_path, made)
    b.prm.handle(gmsg(b, f"老师好，她的抖音 UID：{UID}", sender=MEMBER))
    checked(b)
    shown = admin(b, "资料卡 小美")
    day = time.strftime("%m-%d", time.localtime(b.prm.account_card.known(b.her["id"])[0]["said_at"]))
    assert shown == f"小美的资料卡：\n抖音号 …{DY[-4:]}（UID …{UID[-4:]}）：聚水潭查到（聚水潭查到的，{day}）"
    # the assistant on this PC: its own config, the business folder's marker of this very database
    home = tmp_path / "home"
    home.mkdir()
    monkeypatch.setattr(tool.worker, "HOME_DIR", home)
    ws = tmp_path / "biz"
    (ws / "kb").mkdir(parents=True)
    (ws / ".prm_db").write_text(b.prm.store.db_identity()["id"] + "\n", encoding="utf-8")
    (home / "config.json").write_text(json.dumps({"relay_url": "http://127.0.0.1:9", "token": "t" * 32,
                                                  "prm_workspace": str(ws)}), encoding="utf-8")
    (home / "assistant.json").write_text(json.dumps({"bot_db": str(b.db)}), encoding="utf-8")
    monkeypatch.chdir(ws)
    before = hashlib.sha256(b.db.read_bytes()).hexdigest()
    code, out = run(tool, capsys, "card", "小美")
    assert code == 0, out
    assert hashlib.sha256(b.db.read_bytes()).hexdigest() == before           # (not a byte of the file)
    # the same facts: her 抖音号 and her UID by their last 4, both 聚水潭查到; no number whole in either
    for view in (shown, out):
        assert f"…{DY[-4:]}" in view and f"…{UID[-4:]}" in view and "聚水潭查到" in view
        assert DY not in view and UID not in view
    facts = [line for line in out.splitlines() if line.startswith("  · ")]
    assert any(line.startswith(f"  · 抖音号 …{DY[-4:]}：聚水潭查到") for line in facts), out
    assert any(line.startswith(f"  · 抖音 UID …{UID[-4:]}：聚水潭查到") and "她那边的人说的" in line for line in facts), out
