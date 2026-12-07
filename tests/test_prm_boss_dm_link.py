"""老板私聊交代的事 (PRM_BOSS_DM) and the group the boss pulls around his ask (2026-11-27; src/prm/boss_dm.py
``link_of`` / ``pulled_at`` / ``lost_pictures`` / ``pictures_again``, PrmService ``_boss_dm_job``'s link,
``_boss_dm_heard``; src/prm/tasks.py ``_recollect_kept`` / ``_record_lost_text``).

The real case (every detail invented): in his PRIVATE chat with this account the boss forwarded a 聊天记录 of another group
(her agency's person: 「这几款暂定12.17上哦，信息发发哦」, a picture, an xlsx; his 「好嘞」; two hat pictures and 「这两顶能来吗」),
the same minute he pulled a group with her side and the bot took it over; two minutes on he wrote 「这个达人，你来跟进。…他又要
新寄两个，你帮他建一下单」.  No account anywhere in his material: the admin got 「机器人接不了：没认出她的平台号」, and the task stage
heard nothing (it hears her chat and the groups only).  Now an ask without her account belongs to the deal of the group he
pulled within 30 minutes of it, when it is clear which (his record is that group's premise, or he pulled exactly one); a
group still on the card is waited for; two groups or none: the admin's line as before (two named).  With PRM_TASKS the
task stage hears his record and his words as the boss's in that group, the record's pictures on this PC its pictures, the
others counted lost; its notice says to open that record on this PC, and 「任务 T 好了」 looks for them again.

Fakes as tests/test_prm_boss_dm.py's (test_prm_boss_groups' backend with test_prm_boss_premise's reader of the private
chats; the last two: the backends of test_prm_boss_group_pick and test_prm_groups_auto_link with that reader); the
worker's answers of the task stage are written by hand as tests/test_prm_tasks.py writes them.  Every name, id and number
is made up: her agency's person is 商务小王, the boss 老板测试, our account 商务号.
"""

import json
import time

import pytest

from test_picture_text import picture
from test_prm import Clock
from test_prm_boss_dm import OcrBy, PAGE_SIZE, dm_jobs, first_look, look, meta_of, settle, setup, to, told_admin
from test_prm_boss_groups import BOSS_ID, GROUP, GROUP_NAME, ME, MEMBER, NAMES, OTHER, boss_makes, make, restart
from test_prm_boss_group_pick import PG, TITLE, PickBackend
from test_prm_boss_premise import Private, record_line, text_line
from test_prm_groups_auto_all import TEAM
from test_prm_groups_auto_link import AutoBackend
from test_prm_tasks import SPOT, prepared, take, tick

from src.prm import boss_dm as D
from src.prm import boss_groups as bg
from src.prm import picture_text as P
from src.prm import premise
from src.prm import record_files
from src.prm import tasks as ts

AGENT = "wxid_agent01"                     # her agency's person (in the record, and in the group he pulls)
NAMES.setdefault(AGENT, "商务小王")
ASK = "这个达人，你来跟进。已经寄了的，他选好的，你帮他做一下信息。他又要新寄两个，你帮他建一下单"
RECORD = [("商务小王", "这几款暂定12.17上哦，信息发发哦", []), ("商务小王", "[图片]", []),
          ("商务小王", "[文件：测试寄样清单信息表.xlsx]", []), ("老板测试", "好嘞", []),
          ("商务小王", "[图片]", []), ("商务小王", "[图片]", []), ("商务小王", "这两顶能来吗", [])]
NOBODY = [("路人甲", "就这几款", []), ("路人甲", "[图片]", [])]       # a record naming nobody of any group
OTHER_NAME = "新品合作群"
SPOT_ORDER = [{"kind": "sample_order", "who": "老板", "asked": "要寄样", "quote": "这两顶能来吗"}]


@pytest.fixture
def clock():
    return Clock(time.mktime((2026, 11, 27, 14, 0, 0, 0, 0, -1)))


@pytest.fixture
def made():
    bots = []
    yield bots.append
    for b in bots:
        b.prm.stop()
        b.relay.stop()


def forwards(b, tmp_path, items=RECORD, *, at=None, here=("2",), absent=("5", "6")):
    """He forwards a 聊天记录 in his private chat: the pictures at ``here`` are on this PC (WeChat downloaded them), the
    ones at ``absent`` not (nobody opened the record on this PC)."""
    rec = record_line(b.clock.now - 30 if at is None else at, items, sender=BOSS_ID, title="群聊的聊天记录")
    b.backend.private.setdefault(BOSS_ID, []).append(rec)
    for place in here:
        b.backend.files[(BOSS_ID, rec["id"], place)] = picture(tmp_path / "rec", f"{rec['id']}-{place}.png",
                                                              PAGE_SIZE, (int(place) * 30, 9, 9))
    for place in absent:
        b.backend.absent.add((BOSS_ID, rec["id"], place))
    return rec


def asks(b, text=ASK, at=None):
    line = text_line(b.clock.now if at is None else at, text)
    b.backend.private.setdefault(BOSS_ID, []).append(line)
    return line


def job_of_ask(b):
    look(b)                                                # (the ack, at once)
    settle(b)                                              # (his messages settled: the job)
    return dm_jobs(b)


def till_the_wait_ends(b, line):
    """No group yet: the ask waits for one he pulls in the 10 minutes after his line (and one more round of the groups'
    scan); a round just before that ends says nothing, the next one after it decides."""
    b.clock.now = line["at"] + D.AHEAD_SEC + D.NONE_GRACE_SEC - 2 * D.LOOK_SEC
    look(b)
    assert told_admin(b) == [] and dm_jobs(b) == []
    look(b)


def agent(b):
    return b.prm.store.party_by_wxid(AGENT)


def placeholders(b):
    return [p for p in b.prm.store.parties(include_inactive=True) if D.is_placeholder(p["wxid"])]


def kept_lines(b, party):
    """What the task stage keeps of her deal for its next judgement."""
    deal = b.prm.store.deal_of(party["id"])
    return b.prm.tasks._load()["deals"].get(str(deal["id"]), {}).get("lines") or []


# ── pure ─────────────────────────────────────────────────────────────────────────────────────────────────

def test_when_he_pulled_a_group_is_when_we_were_added_else_its_oldest_line_else_when_it_was_found():
    local = lambda t: t + 5                                 # (WeChat's clock is 5 s behind this PC's)
    assert D.pulled_at({"joined_at": 100.0, "made_at": 50.0, "found_at": 900.0}, local) == 105.0
    assert D.pulled_at({"made_at": 50.0, "found_at": 900.0}, local) == 55.0
    assert D.pulled_at({"found_at": 900.0}, local) == 900.0
    assert D.pulled_at({}, local) is None


def test_the_two_groups_line_names_them_masked_and_at_most_three():
    rows = [{"name": "小美 13812345678"}, {"name": ""}, {"name": "C"}, {"name": "D"}]
    said = D.two_groups_why(rows)
    assert said.startswith("没认出她的平台号，这件事前后老板拉了 4 个群（") and "13812345678" not in said
    assert D.NO_GROUP_NAME in said and "「C」" in said and "「D」" not in said and said.endswith("等），分不出是哪个群的")


# ── A: the ask belongs to the group's deal ───────────────────────────────────────────────────────────────

@pytest.mark.parametrize("premise_on", [True, False])
def test_record_then_group_then_ask_is_a_job_for_the_groups_deal(clock, tmp_path, made, premise_on):
    """The real case's order: his record (it names her agency's person), the group he pulls with her (taken over), his
    line two minutes on.  A second group he pulled the same half hour names nobody of the record: his record tells
    them apart (PRM_BOSS_PREMISE kept it as the group's context; off, its people name her side there)."""
    b = setup(clock, tmp_path, **({"prm_boss_premise": "on"} if premise_on else {}))
    made(b)
    first_look(b)
    rec = forwards(b, tmp_path)
    assert boss_makes(b, members=(ME, BOSS_ID, AGENT)) == 1              # (taken over: her agency's person)
    assert boss_makes(b, members=(ME, BOSS_ID, MEMBER), chat=OTHER, name=OTHER_NAME) == 1
    party = agent(b)
    if premise_on:
        assert premise.key(BOSS_ID, rec["id"]) in b.prm.store.deal_of(party["id"])["premise"]["kept"]
    b.clock.now += 60
    asks(b)
    [job] = job_of_ask(b)
    meta = meta_of(job)
    assert job["chat_id"] == BOSS_ID and meta["party_id"] == party["id"] and meta[D.META]["linked"] is True
    assert job["text"].startswith(D.MARK) and "他又要新寄两个，你帮他建一下单" in job["text"]
    assert "[聊天记录]" in job["text"] and "这两顶能来吗" in job["text"]
    assert to(b, BOSS_ID) == ["好的老板"] and placeholders(b) == [] and told_admin(b) == []
    deal = b.prm.store.deal_of(party["id"])
    [ev] = b.prm.store.events(deal["id"], limit=50, kinds=(D.EVENT,))
    assert ev["detail"]["linked"] is True and ev["detail"]["job"] == job["id"] and "tail" not in ev["detail"]
    [entry] = b.prm.boss_dm.status()["asks"].values()
    assert entry["state"] == "done" and entry["job"] == job["id"]
    for _ in range(4):                                                  # (once)
        look(b, 120)
    assert len(dm_jobs(b)) == 1 and told_admin(b) == []


def test_group_then_record_and_ask_one_group_pulled_is_the_one(clock, tmp_path, made):
    """The other order: he pulls the group first, then forwards a record naming nobody of it and writes his line: the
    one group he pulled in the half hour is the one (PRM_BOSS_PREMISE off)."""
    b = setup(clock, tmp_path)
    made(b)
    first_look(b)
    assert boss_makes(b, members=(ME, BOSS_ID, AGENT)) == 1
    b.clock.now += 300
    forwards(b, tmp_path, NOBODY)
    asks(b)
    [job] = job_of_ask(b)
    assert meta_of(job)["party_id"] == agent(b)["id"] and placeholders(b) == [] and told_admin(b) == []


def test_two_groups_his_record_cannot_tell_apart_get_the_admins_line_naming_them(clock, tmp_path, made):
    b = setup(clock, tmp_path)
    made(b)
    first_look(b)
    boss_makes(b, members=(ME, BOSS_ID, AGENT))
    boss_makes(b, members=(ME, BOSS_ID, MEMBER), chat=OTHER, name=OTHER_NAME)
    b.clock.now += 60
    forwards(b, tmp_path, NOBODY)
    asks(b)
    assert job_of_ask(b) == [] and to(b, BOSS_ID) == ["好的老板"] and placeholders(b) == []
    why = D.TWO_GROUPS_WHY.format(n=2, names=f"「{OTHER_NAME}」、「{GROUP_NAME}」")
    assert told_admin(b) == [D.admin_text("老板", [{"kind": "record"}], why)]
    look(b, 600)
    assert len(told_admin(b)) == 1


def test_a_group_pulled_more_than_half_an_hour_before_is_none_and_the_line_is_todays(clock, tmp_path, made):
    b = setup(clock, tmp_path)
    made(b)
    first_look(b)
    boss_makes(b, members=(ME, BOSS_ID, AGENT))
    b.clock.now += D.LINK_SEC + 120                       # (pulled 31 minutes before his line, and more)
    forwards(b, tmp_path)                                 # (his record names her agency's person all the same)
    line = asks(b)
    assert job_of_ask(b) == [] and told_admin(b) == []    # (a group he pulls after his line is waited for first)
    till_the_wait_ends(b, line)
    assert told_admin(b) == [D.admin_text("老板", [{"kind": "record"}], D.NO_NUMBER_WHY)]
    assert placeholders(b) == [] and dm_jobs(b) == []


def test_a_record_of_another_creators_older_group_is_no_link_to_the_one_group_he_pulled_lately(clock, tmp_path, made):
    """He pulled one group lately, but his record names her side of an older group the bot drafts in: not the new
    group's; the line of before."""
    b = setup(clock, tmp_path)
    made(b)
    first_look(b)
    boss_makes(b, members=(ME, BOSS_ID, MEMBER), chat=OTHER, name=OTHER_NAME)
    b.clock.now += 3 * 3600
    boss_makes(b, members=(ME, BOSS_ID, AGENT))
    b.clock.now += 60
    forwards(b, tmp_path, [("测试达人", "上次那两顶再寄一次", []), ("测试达人", "[图片]", [])])
    line = asks(b)
    assert job_of_ask(b) == []
    till_the_wait_ends(b, line)
    assert told_admin(b) == [D.admin_text("老板", [{"kind": "record"}], D.NO_NUMBER_WHY)] and dm_jobs(b) == []


def test_no_group_at_all_is_the_line_of_before_only_after_ten_minutes(clock, tmp_path, made):
    """His ask may come before the group (the order of 2026-11-25): with no group the ask waits 10 minutes after his
    line for one he pulls (and one more round of the groups' scan, which runs after this sweep), then the line of
    before, once."""
    assert D.AHEAD_SEC == 10 * 60 and D.NONE_GRACE_SEC >= bg.BOSS_SCAN_SEC + D.LOOK_SEC
    b = setup(clock, tmp_path)
    made(b)
    first_look(b)
    forwards(b, tmp_path)
    line = asks(b)
    assert job_of_ask(b) == [] and told_admin(b) == []
    b.clock.now = line["at"] + 9 * 60
    look(b)
    assert told_admin(b) == [] and b.prm.boss_dm.status()["asks"] and dm_jobs(b) == []
    till_the_wait_ends(b, line)
    assert told_admin(b) == [D.admin_text("老板", [{"kind": "record"}], D.NO_NUMBER_WHY)]
    look(b, 600)
    assert len(told_admin(b)) == 1 and dm_jobs(b) == []


def test_a_group_he_pulls_within_ten_minutes_after_his_line_is_the_asks_across_a_restart(clock, tmp_path, made):
    """His ask first, the group six minutes on (taken over at once), a restart between: that group's deal."""
    b = setup(clock, tmp_path)
    made(b)
    first_look(b)
    forwards(b, tmp_path)
    line = asks(b)
    assert job_of_ask(b) == []
    restart(b, b.backend)
    b.prm.picture_text = P.PictureText(OcrBy())
    b.clock.now = line["at"] + 6 * 60
    boss_makes(b, members=(ME, BOSS_ID, AGENT))
    look(b)
    [job] = dm_jobs(b)
    assert meta_of(job)["party_id"] == agent(b)["id"] and told_admin(b) == [] and placeholders(b) == []
    assert to(b, BOSS_ID) == ["好的老板"]


def test_a_group_he_pulls_more_than_ten_minutes_after_his_line_is_not_the_asks(clock, tmp_path, made):
    """Pulled 10½ minutes after his line, found by the scan before the wait ends: not in the window; the line of
    before, and nothing for that group later."""
    b = setup(clock, tmp_path)
    made(b)
    first_look(b)
    forwards(b, tmp_path)
    line = asks(b)
    job_of_ask(b)
    b.clock.now = line["at"] + D.AHEAD_SEC + 30
    boss_makes(b, members=(ME, BOSS_ID, AGENT))           # (we were added at 10 min 30 s, the scan a minute on)
    assert agent(b) is not None
    look(b)
    assert dm_jobs(b) == []
    assert told_admin(b) == [D.admin_text("老板", [{"kind": "record"}], D.NO_NUMBER_WHY)]
    look(b, 600)
    assert dm_jobs(b) == [] and len(told_admin(b)) == 1


def test_a_group_he_pulls_after_his_line_that_waits_on_the_card_is_waited_for_till_its_takeover(clock, tmp_path, made):
    """Pulled 8 minutes after his line, two people may be her: the ask waits for the card (30 minutes after his line at
    most), the pick at 15 minutes makes the job."""
    b = setup(clock, tmp_path)
    made(b)
    first_look(b)
    forwards(b, tmp_path)
    line = asks(b)
    job_of_ask(b)
    b.clock.now = line["at"] + 8 * 60
    assert boss_makes(b, members=(ME, BOSS_ID, AGENT, MEMBER)) == 0
    b.clock.now = line["at"] + 15 * 60
    look(b)
    assert dm_jobs(b) == [] and told_admin(b) == []
    assert b.prm.boss_groups.pick(GROUP, AGENT)["ok"]
    look(b)
    [job] = dm_jobs(b)
    assert meta_of(job)["party_id"] == agent(b)["id"] and told_admin(b) == []


def test_a_group_he_pulls_right_after_his_line_is_found_by_the_next_scan(clock, tmp_path, made):
    """The order of 2026-11-25 (his ask first, the group a moment later): the job's time finds no group yet, the next
    scan does: the ask is that group's."""
    b = setup(clock, tmp_path)
    made(b)
    first_look(b)
    forwards(b, tmp_path)
    asks(b)
    assert job_of_ask(b) == []
    boss_makes(b, members=(ME, BOSS_ID, AGENT))           # (pulled now, found by the scan a minute on)
    look(b)
    [job] = dm_jobs(b)
    assert meta_of(job)["party_id"] == agent(b)["id"] and told_admin(b) == [] and placeholders(b) == []


def test_a_group_still_on_the_card_is_waited_for_and_linked_once_taken_over_across_a_restart(clock, tmp_path, made):
    """Two people may be her: the group waits on the card for 「是她」.  The ask waits (no job, no admin line, across a
    restart); the admin picks her agency's person: the next round makes the job for that deal."""
    b = setup(clock, tmp_path)
    made(b)
    first_look(b)
    forwards(b, tmp_path)
    assert boss_makes(b, members=(ME, BOSS_ID, AGENT, MEMBER)) == 0      # (on the card)
    b.clock.now += 60
    asks(b)
    assert job_of_ask(b) == [] and told_admin(b) == []
    [entry] = b.prm.boss_dm.status()["asks"].values()
    assert entry["state"] == D.LINKING
    restart(b, b.backend)
    b.prm.picture_text = P.PictureText(OcrBy())
    for _ in range(3):
        look(b, 60)
    assert dm_jobs(b) == [] and told_admin(b) == []
    out = b.prm.boss_groups.pick(GROUP, AGENT)
    assert out["ok"]
    look(b)
    [job] = dm_jobs(b)
    assert meta_of(job)["party_id"] == agent(b)["id"] == out["party_id"] and meta_of(job)[D.META]["linked"]
    assert to(b, BOSS_ID) == ["好的老板"] and told_admin(b) == [] and placeholders(b) == []
    look(b, 120)
    assert len(dm_jobs(b)) == 1


def test_a_group_never_taken_over_in_the_half_hour_gets_the_line_of_before_once(clock, tmp_path, made):
    b = setup(clock, tmp_path)
    made(b)
    first_look(b)
    forwards(b, tmp_path)
    boss_makes(b, members=(ME, BOSS_ID, AGENT, MEMBER))
    b.clock.now += 60
    asks(b)
    job_of_ask(b)
    b.clock.now += D.LINK_SEC - 120
    look(b)
    assert told_admin(b) == []
    b.clock.now += 120
    look(b)
    assert dm_jobs(b) == []
    assert told_admin(b) == [D.admin_text("老板", [{"kind": "record"}], D.NO_NUMBER_WHY)]
    look(b, 600)
    assert len(told_admin(b)) == 1
    [entry] = b.prm.boss_dm.status()["asks"].values()
    assert entry["state"] == "done"


def test_an_ask_waiting_for_its_group_that_is_not_read_any_more_is_told_all_the_same(clock, tmp_path, made):
    b = setup(clock, tmp_path)
    made(b)
    first_look(b)
    forwards(b, tmp_path)
    boss_makes(b, members=(ME, BOSS_ID, AGENT, MEMBER))
    b.clock.now += 60
    asks(b)
    job_of_ask(b)
    b.backend.private[BOSS_ID] = []                       # (his chat moved on: the ask is not read any more)
    b.clock.now += D.LINK_SEC + D.LINK_LOST_SEC
    look(b)
    assert told_admin(b) == [D.admin_text("老板", [{"kind": "record"}], D.NO_NUMBER_WHY)]


# ── B: the task stage hears it ───────────────────────────────────────────────────────────────────────────

def test_the_task_stage_hears_his_record_and_his_words_with_the_records_pictures(clock, tmp_path, made):
    """PRM_TASKS shadow: the record (as the group's context shows it, its picture on this PC its file, the two that are
    not counted lost) and his words are the boss's lines in her group; the judgement sees both; the task opened is the
    group's; its notice says how many pictures and to open that record on this PC; 「任务 T 好了」 (after a restart)
    finds them once they are here."""
    b = setup(clock, tmp_path, prm_boss_premise="on", prm_tasks="shadow", prm_draft_context="on")
    made(b)
    first_look(b)
    rec = forwards(b, tmp_path)
    boss_makes(b, members=(ME, BOSS_ID, AGENT))
    party = agent(b)
    b.clock.now += 60
    asks(b)
    [job] = job_of_ask(b)
    record, said = kept_lines(b, party)
    assert record["who"] == said["who"] == "boss" and record["chat"] == said["chat"] == GROUP
    assert record["text"].startswith("[聊天记录]" + premise.MARK) and "这两顶能来吗" in record["text"]
    assert "她：这几款暂定12.17上哦" in record["text"] and "老板测试" not in record["text"]
    assert record["text"].count("这台电脑上还没有，读不了）") == 2 and record["lost"] == 2
    assert [f[0] for f in record["files"]] == [f"聊天记录图-2-{record_files.tag(BOSS_ID, rec['id'])}.png"]
    assert said["text"] == D.MARK + ASK and said["files"] == [] and said["lost"] == 0
    # the judgement: both lines, new
    tick(b)
    spot = take(b, ts.SPOT_OP)
    lines = spot["meta"]["lines"]
    assert [(x["who"], x["new"]) for x in lines] == [("boss", True), ("boss", True)]
    assert "这两顶能来吗" in lines[0]["text"] and "他又要新寄两个，你帮他建一下单" in lines[1]["text"]
    b.finish(spot["id"], text=json.dumps({**SPOT, "tasks": SPOT_ORDER}, ensure_ascii=False))
    [task] = b.prm.store.tasks()
    assert task["deal_id"] == b.prm.store.deal_of(party["id"])["id"] and task["chat_id"] == GROUP
    assert task["kind"] == "sample_order" and task["opened_by"] == "boss_at"
    # the preparation: the one picture here, two lost
    tick(b)
    prep = take(b, ts.PREPARE_OP)
    assert prep["meta"]["lost"] == 2 and len(b.relay.store.files(prep["id"])) == 1
    b.finish(prep["id"], text=json.dumps(prepared(prep, gaps=["picture_lost"], items=[], lost=2, account=None),
                                         ensure_ascii=False))
    [notice] = [t for t in told_admin(b) if "没到这台电脑上" in t]
    assert notice.splitlines()[0] == (f"（试运行）任务 {task['id']} 商务小王要寄样：老板私聊转来的聊天记录里 2 张图没到这台电脑上，"
                                      "认不了款")
    assert ("在这台电脑的微信里打开老板私聊里的那份聊天记录、点开那几张图：机器人几分钟内会自己再找到它们、重新认一次"
            f"（等不及就回「任务 {task['id']} 好了」）" in notice.splitlines())
    # the admin opened it on this PC: the pictures are here; 「任务 T 好了」 after a restart
    for place in ("5", "6"):
        b.backend.absent.discard((BOSS_ID, rec["id"], place))
        b.backend.files[(BOSS_ID, rec["id"], place)] = picture(tmp_path / "rec", f"late-{place}.png", PAGE_SIZE,
                                                              (int(place) * 30, 1, 1))
    restart(b, b.backend)
    assert b.prm.tasks.admin_command(f"任务 {task['id']} 好了", None)() == f"好的，任务 {task['id']} 我再认一次图"
    line = next(x for x in b.prm.store.task(task["id"])["lines"] if x["text"].startswith("[聊天记录]"))
    assert len(line["files"]) == 3 and line["lost"] == 0 and "读不了）" not in line["text"]
    tick(b)
    again = take(b, ts.PREPARE_OP)
    assert again["meta"]["lost"] == 0 and len(b.relay.store.files(again["id"])) == 3
    assert b.prm.boss_dm.status()["asks"] and "pictures" not in b.prm.boss_dm._load()


def opened_record(b, tmp_path):
    """The record's task waiting for the admin over its two pictures not on this PC (as the test above, ``on``)."""
    b.clock.now += 0
    first_look(b)
    rec = forwards(b, tmp_path)
    boss_makes(b, members=(ME, BOSS_ID, AGENT))
    party = agent(b)
    b.clock.now += 60
    asks(b)
    job_of_ask(b)
    tick(b)
    spot = take(b, ts.SPOT_OP)
    b.finish(spot["id"], text=json.dumps({**SPOT, "tasks": SPOT_ORDER}, ensure_ascii=False))
    [task] = b.prm.store.tasks()
    tick(b)
    prep = take(b, ts.PREPARE_OP)
    b.finish(prep["id"], text=json.dumps(prepared(prep, gaps=["picture_lost"], items=[], lost=2, account=None),
                                         ensure_ascii=False))
    assert b.prm.store.task(task["id"])["state"] == "waiting_admin"
    return rec, party, b.prm.store.task(task["id"])


def test_a_records_pictures_opened_on_this_pc_are_found_by_themselves_and_the_task_prepares_again(clock, tmp_path,
                                                                                                 made):
    """2026-12-07 (the real case: the admin opened the record on the PC, its pictures came, the task waited on for
    「任务 T 好了」 that nobody sent): the bot looks for them again by itself, at most once in KEPT_EVERY; found, they join
    the record's line and the task prepares again, one notice from that preparation as ever; never before they are here."""
    b = setup(clock, tmp_path, prm_boss_premise="on", prm_tasks="on", prm_draft_context="on")
    made(b)
    rec, party, task = opened_record(b, tmp_path)
    assert b.prm.tasks._watched_kept(task)                                # (the notice's lines say so)
    # (looked for right before its preparation already: the task due, as ever for a picture not here)
    assert task["id"] in b.prm.tasks._kept_looked
    asked = []
    real = b.prm.task_pictures_again
    b.prm.task_pictures_again = lambda t, x, now: asked.append(now) or real(t, x, now)
    # not looked for again within KEPT_EVERY; then looked for, nothing found, nothing prepared
    tick(b, ts.LOOK_EVERY + 1)
    assert asked == []
    tick(b, ts.KEPT_EVERY)
    assert len(asked) == 1 and b.prm.store.task(task["id"])["state"] == "waiting_admin"
    tick(b, ts.LOOK_EVERY + 1)
    assert len(asked) == 1
    # the admin opened the record on this PC: the pictures are here; no 「任务 T 好了」
    for place in ("5", "6"):
        b.backend.absent.discard((BOSS_ID, rec["id"], place))
        b.backend.files[(BOSS_ID, rec["id"], place)] = picture(tmp_path / "rec", f"late-{place}.png", PAGE_SIZE,
                                                              (int(place) * 30, 1, 1))
    tick(b, ts.KEPT_EVERY + 1)
    assert len(asked) == 2
    line = next(x for x in b.prm.store.task(task["id"])["lines"] if x["text"].startswith("[聊天记录]"))
    assert len(line["files"]) == 3 and line["lost"] == 0 and "读不了）" not in line["text"]
    assert b.prm.store.task(task["id"])["state"] in ("open", "preparing")
    tick(b)
    again = take(b, ts.PREPARE_OP)
    assert again["meta"]["lost"] == 0 and len(b.relay.store.files(again["id"])) == 3
    assert "pictures" not in b.prm.boss_dm._load() and not b.prm.tasks._watched_kept(b.prm.store.task(task["id"]))
    # nothing left to look for: not asked again
    tick(b, ts.KEPT_EVERY + 1)
    assert len(asked) == 2


def test_a_notice_listing_each_picture_says_the_records_ones_are_found_by_themselves(clock, tmp_path, made):
    """The 「认不准」 notice (gap pictures) lists each picture: a record's one not on this PC says to open that record on
    this PC and that the bot finds it by itself (RECORD_LOOK_WHY), not the worker's 「…再回「任务 T 好了」」."""
    b = setup(clock, tmp_path, prm_boss_premise="on", prm_tasks="on", prm_draft_context="on")
    made(b)
    first_look(b)
    forwards(b, tmp_path)
    boss_makes(b, members=(ME, BOSS_ID, AGENT))
    agent(b)
    b.clock.now += 60
    asks(b)
    job_of_ask(b)
    tick(b)
    spot = take(b, ts.SPOT_OP)
    b.finish(spot["id"], text=json.dumps({**SPOT, "tasks": SPOT_ORDER}, ensure_ascii=False))
    [task] = b.prm.store.tasks()
    line = next(x for x in task["lines"] if x["text"].startswith("[聊天记录]"))
    lost_nos = line["pics"][len(line["files"]):]
    assert len(lost_nos) == 2
    tick(b)
    prep = take(b, ts.PREPARE_OP)
    why = "没到这台电脑上：在电脑微信里点开它（聊天记录里的要点开那份记录），再回「任务 1 好了」"
    b.finish(prep["id"], text=json.dumps(prepared(prep, gaps=["pictures"], items=[], account=None, lost=2, unresolved=[
        {"no": n, "picture": "", "top": [], "why": why, "lost": True} for n in lost_nos]), ensure_ascii=False))
    [notice] = [t for t in told_admin(b) if "认不准" in t or "没到这台电脑上" in t][-1:]
    for n in lost_nos:
        assert f"第 {n} 顶：她的第 {n} 张图，{ts.RECORD_LOOK_WHY}" in notice, notice
    assert "再回「任务 1 好了」" not in notice.replace(f"回「任务 {task['id']} 好了」：", "")


def test_a_record_line_with_nothing_kept_and_a_task_over_are_never_looked_for(clock, tmp_path, made):
    b = setup(clock, tmp_path, prm_boss_premise="on", prm_tasks="on", prm_draft_context="on")
    made(b)
    rec, party, task = opened_record(b, tmp_path)
    asked = []
    real = b.prm.task_pictures_again
    b.prm.task_pictures_again = lambda t, x, now: asked.append(now) or real(t, x, now)
    assert b.prm.tasks.admin_command(f"任务 {task['id']} 不办", None)()
    for place in ("5", "6"):
        b.backend.absent.discard((BOSS_ID, rec["id"], place))
        b.backend.files[(BOSS_ID, rec["id"], place)] = picture(tmp_path / "rec", f"late-{place}.png", PAGE_SIZE,
                                                              (int(place) * 30, 1, 1))
    tick(b, ts.KEPT_EVERY + 1)
    assert asked == []
    # BossDm keeping nothing for a line: it is not a record line to look for
    assert b.prm.boss_dm.kept_places(int(task["deal_id"]), 12345.0) == 0


def test_her_own_pictures_lost_keep_the_notice_of_before(clock, tmp_path, made):
    """A task whose lost pictures are none of a record he forwarded privately: the notice of before, word for word."""
    b = setup(clock, tmp_path, prm_tasks="on", prm_draft_context="on")
    made(b)
    party = b.prm.register("wxid_creator01", "小美", "")
    task_id = b.prm.store.add_task(deal_id=b.prm.store.deal_of(party["id"])["id"], party_id=party["id"],
                                   kind="sample_order", opened_by="her", chat_id=party["wxid"], window_from=0,
                                   lines=[{"n": 1, "at": b.clock.now, "who": "her", "text": "[图片]（图片没取到）",
                                           "chat": party["wxid"], "files": [], "lost": 1}], now=b.clock.now)
    task = b.prm.store.task(task_id)
    b.prm.store.update_task(task_id, b.clock.now, fields={"lost": 1})
    text = b.prm.tasks._gap_text(b.prm.store.task(task_id), party, "picture_lost")
    assert text.splitlines()[0] == f"任务 {task['id']} 小美发的 1 张图没到电脑上，认不了款"


def test_with_prm_tasks_off_the_linked_job_is_made_and_the_task_stage_keeps_nothing(clock, tmp_path, made):
    b = setup(clock, tmp_path, prm_boss_premise="on", prm_draft_context="on")
    made(b)
    assert not b.prm.tasks.on
    first_look(b)
    forwards(b, tmp_path)
    boss_makes(b, members=(ME, BOSS_ID, AGENT))
    b.clock.now += 60
    asks(b)
    [job] = job_of_ask(b)
    assert meta_of(job)["party_id"] == agent(b)["id"]
    assert b.prm.store.meta_value(ts.STATE) in (None, "") and b.prm.store.tasks() == []
    assert "pictures" not in b.prm.boss_dm._load()
    assert [j for j in b.relay.store.list_jobs(limit=50) if meta_of(j).get("op") == ts.SPOT_OP] == []


# ── the real case, the bot's side: the 老板拉的群 the pick takes over, then his ask ──────────────────────────────

class CaseBackend(Private, PickBackend):
    """test_prm_boss_group_pick's backend (the session list, the members, the lines: the pick reads who spoke first) with
    test_prm_boss_premise's reader of the private chats and a picture message's file (``chat_image``)."""

    def chat_image(self, chat, message_id, item=""):
        return None


def test_the_real_case_his_record_the_group_the_pick_took_over_and_his_ask_are_one_deal_and_one_task(
        clock, tmp_path, made):
    """14:01 his record (her agency's person, three pictures none of which is on this PC), the same minute the group with
    her side (six people: nobody can tell who she is; 「可以的」 of his); 14:03 her side's 「那辛苦安排下哈」: the pick hangs
    the deal on that member; 14:05 his ask in his private chat: no account anywhere.  The ask is that deal's job (no
    「机器人接不了」); the task stage (shadow) hears her side's line, his record and his ask; its task is the group's; three
    pictures counted lost."""
    staff = ("wxid_staff11", "wxid_staff12", "wxid_staff13")
    b = make(clock, tmp_path, backend=CaseBackend(), prm_boss_group_pick="on", prm_group_her_side="on",
             prm_friend_add_brand="测试品牌", prm_boss_dm="on", prm_boss_premise="on", prm_record_pictures="on",
             prm_tasks="shadow", prm_draft_context="on")
    made(b)
    b.backend.names.update({AGENT: "商务小王", **{w: f"机构同事{n}" for n, w in enumerate(staff, 1)}})
    b.ocr = OcrBy()
    b.prm.picture_text = P.PictureText(b.ocr)
    first_look(b)
    assert b.prm.boss_groups.scan() == 0                                 # (the groups' baseline)
    rec = forwards(b, tmp_path, here=(), absent=("2", "5", "6"))
    t = b.clock.now
    b.backend.groups[PG] = {"name": TITLE, "members": [ME, BOSS_ID, AGENT, *staff], "joined_at": t,
                            "history_complete": True, "created_at": t}
    b.backend.active[PG] = t
    b.backend.say(PG, BOSS_ID, "可以的", t + 5)
    b.clock.now += bg.BOSS_SCAN_SEC + 1
    assert b.prm.boss_groups.scan() == 0                                 # (on the card: nobody of hers spoke yet)
    b.clock.now += 60
    b.backend.say(PG, AGENT, "那辛苦安排下哈", b.clock.now)
    b.backend.active[PG] = b.clock.now
    b.clock.now += bg.BOSS_SCAN_SEC + 1
    assert b.prm.boss_groups.scan() == 1                                 # (the pick: the first of her side to speak)
    party = agent(b)
    assert b.prm.store.boss_group(PG)["picked"] == "first" and party["name"] == "小美"
    assert premise.key(BOSS_ID, rec["id"]) in b.prm.store.deal_of(party["id"])["premise"]["kept"]
    b.clock.now += 60
    asks(b)
    [job] = job_of_ask(b)
    assert meta_of(job)["party_id"] == party["id"] and placeholders(b) == []
    assert [t.splitlines()[0] for t in told_admin(b)] == [f"已自动接手老板拉的群「{TITLE}」（6 人）"]   # (the pick's)
    texts = [x["text"] for x in kept_lines(b, party)]
    assert texts[0] == "那辛苦安排下哈" and texts[1].startswith("[聊天记录]" + premise.MARK)
    assert texts[1].count("这台电脑上还没有，读不了）") == 3 and texts[2] == D.MARK + ASK
    tick(b)
    spot = take(b, ts.SPOT_OP)
    assert [x["who"] for x in spot["meta"]["lines"]] == ["her", "boss", "boss"]
    b.finish(spot["id"], text=json.dumps({**SPOT, "tasks": SPOT_ORDER}, ensure_ascii=False))
    [task] = b.prm.store.tasks()
    assert task["chat_id"] == PG and task["deal_id"] == b.prm.store.deal_of(party["id"])["id"]
    tick(b)
    prep = take(b, ts.PREPARE_OP)
    assert prep["meta"]["lost"] == 3 and b.relay.store.files(prep["id"]) == []
    assert len(prep["meta"]["lines"]) == 3
    b.finish(prep["id"], text=json.dumps(prepared(prep, gaps=["picture_lost"], items=[], lost=3, account=None),
                                         ensure_ascii=False))
    [notice] = [t for t in told_admin(b) if "没到这台电脑上" in t]
    assert notice.splitlines()[0] == (f"（试运行）任务 {task['id']} 小美要寄样：老板私聊转来的聊天记录里 3 张图没到这台电脑上，"
                                      "认不了款")


class AllBackend(Private, AutoBackend):
    """The auto-link tests' backend (session list, members, lines) with the reader of the private chats."""

    def chat_image(self, chat, message_id, item=""):
        return None


def test_a_group_the_scan_took_by_itself_stands_pulled_when_it_was_linked(clock, tmp_path, made):
    """没有登记达人的群也自己接手 (PRM_GROUPS_AUTO_ALL, PRM_BOSS_GROUPS off): no line that we were added is kept of a group
    it takes; the time it was linked stands for when he pulled it: his ask two minutes on is that deal's."""
    b = make(clock, tmp_path, on=False, backend=AllBackend(), prm_groups_auto_link="on", prm_groups_auto_all="on",
             prm_group_her_side="on", prm_friend_add_brand="测试品牌", prm_boss_dm="on")
    made(b)
    b.backend.groups.clear()
    b.backend.names.update({AGENT: "商务小王", "wxid_staff21": "机构同事"})
    first_look(b)
    forwards(b, tmp_path, NOBODY)
    b.backend.groups[TEAM] = {"name": "抖音合作群", "members": [ME, BOSS_ID, AGENT, "wxid_staff21"]}
    b.backend.active[TEAM] = b.clock.now
    b.backend.say(TEAM, AGENT, "那辛苦安排下哈", b.clock.now)
    assert b.prm.boss_groups.auto_scan()["linked"] == 1
    row = b.prm.store.boss_group(TEAM)
    assert row["manual"] == bg.AUTO and not row.get("joined_at") and agent(b) is not None
    b.clock.now += 120
    asks(b)
    [job] = job_of_ask(b)
    assert meta_of(job)["party_id"] == agent(b)["id"] and placeholders(b) == []
    assert not any("机器人接不了" in t for t in told_admin(b))
