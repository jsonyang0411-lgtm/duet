"""聊天记录里的图也交给起草 (PRM_RECORD_PICTURES, 2026-11-23; src/prm/record_files.py, PrmService._record_pictures_of /
_record_find / _submit / _group_opening / _queued_pictures, BossGroups.record_writers / kept_pictures, the relay's
keep_files; the worker's side in tests/test_record_pictures_worker.py).

Why (details invented): the boss forwarded his chat with a creator's side into a group; which hat she meant was only
in an order screenshot inside the record.  Her own pictures are a job's files (the model sees them, the Mac's hat index
matches them); a record's never were: the draft asked her to send the screenshot again.

With the switch on, the job that answers a message carrying a forwarded record (hers in her private chat or a group,
her side's, a boss's record that is an ask: its own job or the 开场白 that answers it, a job of his @ there; one kept from
the boss's private chat by PRM_BOSS_PREMISE for the group's 开场白) carries the files of the record's pictures: at most
RECORD_PICTURES a record (the first picture items), only a file the backend proves to be that picture, copied into the
relay's own folder, named 「聊天记录图-<place>-<tag>」, listed in ``meta.record_pictures`` (which item, who wrote it, who
forwarded the record, its time), after her own files.  Off (the default), or a record with no picture on this PC: the
job's text, meta and files exactly as before.  PRM_PICTURE_TEXT's counts (``meta.picture_words``) tell the worker how
many characters were read off each picture of hers.

test_picture_text's fakes (``Pictures``, ``Ocr``), test_prm's Bot, test_group_link's and test_prm_boss_groups' fake
backends, test_prm_boss_premise's private chats; the relay and the PRM service are real.  Every name, id and number is
made up: she is 小美, the boss 老板测试, her 商务 测试商务.
"""

import hashlib
import json
import os
import time
from pathlib import Path

import pytest

from test_forwarded_records import as_message, record_xml
from test_picture_text import ORDER, Ocr, Pictures, bot_with, lines_of, picture
from test_prm import CREATOR, Clock, draft
from test_prm_boss_groups import BOSS_ID, ME, Backend, boss_makes, job_of, make

from src.prm import boss_groups as bg
from src.prm import picture_text as P
from src.prm import record_files as R
from src.prm.service import SETTLE_SEC

TITLE = "小美和老板测试的聊天记录"
# her record: 1 her words, 2 her picture, 3 the boss's words, 4 her picture, 5 the boss's picture, 6 her words
HERS = [("1", "小美", "这顶还有吗", []), ("2", "小美", "", []), ("1", "老板测试", "有的", []), ("2", "小美", "", []),
        ("2", "老板测试", "", []), ("1", "小美", "好", [])]


@pytest.fixture
def clock():
    return Clock(time.mktime((2026, 11, 23, 10, 0, 0, 0, 0, -1)))


@pytest.fixture
def made():
    bots = []
    yield bots.append
    for b in bots:
        b.prm.stop()
        b.relay.stop()


def her_bot(clock, tmp_path, made, *, on=True, ocr=None, files=None, absent=(), **prm):
    """test_picture_text's bot (she is registered as 小美), the boss named in PRM_GROUP_WITH, the backend's pictures of
    a record ``files`` {place: path}."""
    if on:
        prm["prm_record_pictures"] = "on"
    prm.setdefault("prm_group_with", "老板测试")
    backend = Pictures(files or {}, absent=absent)
    b = bot_with(clock, tmp_path, ocr, backend=backend, **prm)
    b.shots = backend
    made(b)
    return b


def forwards(b, items=HERS, mid="rec1", **extra):
    record = as_message(record_xml(items, title=TITLE))
    b.prm.handle(b.msg("[文件]", msg_type=49, special=record["special"], message_id=mid, **extra))
    return b.relay.store.latest_open(CREATOR, drafts_only=True, system=False)


def meta_of(job):
    return json.loads(job["meta"]) if isinstance(job["meta"], str) else job["meta"]


def shots(tmp_path, *places):
    return {str(p): picture(tmp_path / "wechat", f"r{p}.png", colour=(int(p) * 20, 9, 9)) for p in places}


# ── off: as before ─────────────────────────────────────────────────────────────

def test_switched_off_a_records_pictures_never_reach_its_job(clock, tmp_path, made):
    """The switch off: whatever the backend has of the record's pictures, the job's text, meta and files are those of a
    bot with the switch on that finds none (WeChat downloaded none): no files, no key; off, the backend is never asked."""
    jobs = []
    for on, files in ((False, shots(tmp_path, 2, 4, 5)), (True, {})):
        b = her_bot(Clock(clock.now), tmp_path / str(on), made, on=on, files=files)
        job = forwards(b)
        jobs.append((job["text"], job["meta"], b.relay.store.files(job["id"])))
        assert R.KEY not in meta_of(job) and b.relay.store.files(job["id"]) == []
        assert len(b.shots.asked) == (3 if on else 0)
    assert jobs[0] == jobs[1]


def test_switched_off_with_the_words_on_only_their_notes_ask_for_the_pictures(clock, tmp_path, made):
    """PRM_PICTURE_TEXT on, PRM_RECORD_PICTURES off: the notes as before (each picture asked once), no file, no key."""
    b = her_bot(clock, tmp_path, made, on=False, files=shots(tmp_path, 2, 4, 5), ocr=Ocr(["测试牌 草帽"]))
    job = forwards(b)
    assert R.KEY not in meta_of(job) and b.relay.store.files(job["id"]) == []
    assert [item for _, _, item in b.shots.asked] == ["2", "4", "5"] and job["text"].count("图里的字：测试牌 草帽") == 3


# ── her own record in her private chat ──────────────────────────────────────────

def test_her_record_carries_its_pictures_marked_as_context_after_her_own_files(clock, tmp_path, made):
    files = shots(tmp_path, 2, 4, 5)
    b = her_bot(clock, tmp_path, made, files=files)
    job = forwards(b)
    meta = meta_of(job)
    tag = R.tag(CREATOR, "rec1")
    names = [f"聊天记录图-{p}-{tag}.png" for p in (2, 4, 5)]
    assert [f["name"] for f in b.relay.store.files(job["id"])] == names
    at = time.strftime("%m-%d %H:%M", time.localtime(clock.now))
    assert meta[R.KEY] == [{"name": names[0], "place": "2", "who": "她", "by": "她", "at": at},
                           {"name": names[1], "place": "4", "who": "她", "by": "她", "at": at},
                           {"name": names[2], "place": "5", "who": "老板", "by": "她", "at": at}]
    # (copies in the relay's own folder, the same bytes; WeChat's files untouched)
    for f, place in zip(b.relay.store.files(job["id"]), (2, 4, 5)):
        path = Path(f["path"])
        assert path.parent.parent == Path(b.relay._files_dir) / "attachments"
        assert path.read_bytes() == files[str(place)].read_bytes() and files[str(place)].is_file()
    # the line is as without the switch (never 「附件」, no note of the files)
    assert lines_of(job) == [f"[聊天记录：{TITLE}] 小美：这顶还有吗；小美：[图片]；老板测试：有的；小美：[图片]；老板测试：[图片]；小美：好"]
    assert [item for _, _, item in b.shots.asked] == ["2", "4", "5"]


def test_at_most_four_pictures_a_record_the_first_ones_and_only_files_here(clock, tmp_path, made):
    items = [("2", "小美", "", [])] * 6
    b = her_bot(clock, tmp_path, made, files=shots(tmp_path, 1, 3, 4, 5, 6), absent={"2"})
    job = forwards(b, items)
    assert [p["place"] for p in meta_of(job)[R.KEY]] == ["1", "3", "4"]       # (2 not downloaded; 5, 6 past four)
    assert [item for _, _, item in b.shots.asked] == ["1", "2", "3", "4"]
    nothing = her_bot(Clock(clock.now), tmp_path / "none", made, absent={"1", "2"})
    job = forwards(nothing, items)
    assert R.KEY not in meta_of(job) and nothing.relay.store.files(job["id"]) == []


def test_a_preview_only_record_or_a_backend_without_record_pictures_carries_nothing(clock, tmp_path, made):
    b = her_bot(clock, tmp_path, made, files=shots(tmp_path, 2))
    preview = as_message(record_xml(HERS, des="小美: [图片]", how="broken"))
    b.prm.handle(b.msg("[文件]", msg_type=49, special=preview["special"], message_id="rec9"))
    job = b.relay.store.latest_open(CREATOR, drafts_only=True, system=False)
    assert R.KEY not in meta_of(job) and b.shots.asked == []
    edge = her_bot(Clock(clock.now), tmp_path / "edge", made)
    edge.prm.boss_groups.attach(type("Edge", (), {"own_wxid": lambda self: "wxid_me01"})())   # (the Mac's edge)
    job = forwards(edge)
    assert R.KEY not in meta_of(job) and edge.relay.store.files(job["id"]) == []


def test_with_the_words_too_each_picture_is_looked_for_once(clock, tmp_path, made):
    """PRM_PICTURE_TEXT on as well: its notes and the job's files share one look for each picture."""
    b = her_bot(clock, tmp_path, made, files=shots(tmp_path, 2, 4), absent={"5"}, ocr=Ocr(["测试牌 复古草帽 ¥299"]))
    job = forwards(b)
    assert [item for _, _, item in b.shots.asked] == ["2", "4", "5"]
    assert lines_of(job)[1:] == ["（聊天记录里第 2 条的图，图里的字：测试牌 复古草帽 ¥299）",
                                 "（聊天记录里第 4 条的图，图里的字：测试牌 复古草帽 ¥299）",
                                 "（聊天记录里第 5 条的图这台电脑上还没有，读不了）"]
    assert [p["place"] for p in meta_of(job)[R.KEY]] == ["2", "4"]


def test_a_record_joining_her_waiting_job_brings_its_pictures_and_marks(clock, tmp_path, made):
    """She typed first (her job waits for the Mac): the record joins it, its pictures and their marks too; a second
    record's are added, each name its own."""
    b = her_bot(clock, tmp_path, made, files=shots(tmp_path, 2, 4))
    b.prm.handle(b.msg("老师看一下这个"))
    first = b.relay.store.latest_open(CREATOR, drafts_only=True, system=False)
    clock.now += 2
    job = forwards(b, mid="rec1")
    clock.now += 2
    again = forwards(b, mid="rec2")
    assert job["id"] == again["id"] == first["id"]
    names = [p["name"] for p in meta_of(again)[R.KEY]]
    assert len(names) == len(set(names)) == 4 and [f["name"] for f in b.relay.store.files(job["id"])] == names
    assert {n.rsplit("-", 1)[1] for n in names} == {f"{R.tag(CREATOR, 'rec1')}.png", f"{R.tag(CREATOR, 'rec2')}.png"}


def test_the_words_read_off_her_picture_are_counted_for_the_worker(clock, tmp_path, made):
    """PRM_PICTURE_TEXT: ``meta.picture_words`` {her picture's file name: characters read} (the worker's picture_hold
    "unseen"); nothing read: no key, the job as before; a picture joining her job adds its count."""
    from test_picture_text import her_picture

    b = her_bot(clock, tmp_path, made, on=False, ocr=Ocr())
    b.prm.handle(b.msg("老师你好"))
    clock.now += 2
    her_picture(b, tmp_path)
    job = b.relay.store.latest_open(CREATOR, drafts_only=True, system=False)
    assert meta_of(job)[R.WORDS_KEY] == {"图片-1.jpg": R.characters(P.one_line(ORDER))}
    assert R.characters("我的订单 / 测试牌 草帽") == 9 and R.characters("") == 0     # (spaces and the 「 / 」 not counted)
    blank = her_bot(Clock(clock.now), tmp_path / "blank", made, on=False, ocr=Ocr([]))
    her_picture(blank, tmp_path / "blank")
    assert R.WORDS_KEY not in meta_of(blank.relay.store.latest_open(CREATOR, drafts_only=True, system=False))


def test_the_relays_clean_up_takes_the_copies_as_any_job_file(clock, tmp_path, made):
    b = her_bot(clock, tmp_path, made, files=shots(tmp_path, 2))
    job = forwards(b)
    [f] = b.relay.store.files(job["id"])
    folder = Path(f["path"]).parent
    old = time.time() - 31 * 86400
    os.utime(folder, (old, old))
    b.relay.keep_files([(str(shots(tmp_path / "later", 3)["3"]), "x.png")])     # (another job's files: the prune runs)
    assert not folder.exists()


# ── who wrote it ───────────────────────────────────────────────────────────────

def test_who_wrote_each_item_is_her_the_boss_us_her_side_or_anybody_else(clock, tmp_path, made):
    from test_group_link import BD, GROUP, gmsg, linked, setup as link_setup

    b = link_setup(clock, tmp_path, prm_record_pictures="on", prm_group_her_side="on")
    made(b)
    linked(b, member=1)
    shot = Pictures(shots(tmp_path, 1, 2, 3, 4, 5))
    b.backend.record_picture = shot.record_picture
    ours = hashlib.md5(ME.encode()).hexdigest()                 # (WeChat writes a hash of the wxid of an item's person)
    items = [("2", "小美", "", []), ("2", "测试商务", "", []), ("2", "路人甲", "", []),
             ("2", "商务号", "", [("hashusername", ours)]), ("2", "小美", "", []), ("2", "老板测试", "", [])]
    record = as_message(record_xml(items))
    b.prm.handle(gmsg(b, "[文件]", sender=BD, msg_type=49, special=record["special"], message_id="side1"))
    job = b.relay.store.latest_open(GROUP, drafts_only=True, system=False)
    marks = meta_of(job)[R.KEY]
    assert [(m["place"], m["who"], m["by"]) for m in marks] == [("1", "她", "她那边"), ("2", "她那边", "她那边"),
                                                                ("3", "别人", "她那边"), ("4", "我们", "她那边")]
    roles = b.prm.boss_groups.record_writers(record, {"wxid": CREATOR, "name": "小美"}, b.prm.store.boss_group(GROUP))
    assert roles == {"1": "her", "2": "side", "3": "", "4": "us", "5": "her", "6": "boss"}


def test_another_members_record_is_context_only_and_carries_nothing(clock, tmp_path, made):
    from test_group_link import BD, GROUP, gmsg, linked, setup as link_setup

    b = link_setup(clock, tmp_path, prm_record_pictures="on")
    made(b)
    linked(b, member=1)
    shot = Pictures(shots(tmp_path, 2))
    b.backend.record_picture = shot.record_picture
    record = as_message(record_xml(HERS))
    b.prm.handle(gmsg(b, "[文件]", sender=BD, msg_type=49, special=record["special"]))
    assert job_of(b, GROUP) is None and shot.asked == []
    assert not any(x.get("pictures") for x in b.prm.store.boss_group(GROUP)["lines"])
    b.clock.now += 30
    b.prm.handle(gmsg(b, "那就要这顶"))
    job = job_of(b, GROUP)
    assert R.KEY not in meta_of(job) and b.relay.store.files(job["id"]) == []


def test_her_own_record_in_a_linked_group_carries_its_pictures(clock, tmp_path, made):
    from test_group_link import GROUP, gmsg, linked, setup as link_setup

    b = link_setup(clock, tmp_path, prm_record_pictures="on")
    made(b)
    linked(b, member=1)
    shot = Pictures(shots(tmp_path, 2))
    b.backend.record_picture = shot.record_picture
    record = as_message(record_xml(HERS))
    b.prm.handle(gmsg(b, "[文件]", msg_type=49, special=record["special"], message_id="g-rec"))
    job = job_of(b, GROUP)
    [mark] = meta_of(job)[R.KEY]
    assert (mark["place"], mark["who"], mark["by"]) == ("2", "她", "她")
    assert [f["name"] for f in b.relay.store.files(job["id"])] == [mark["name"]]
    assert R.tag(GROUP, "g-rec") in mark["name"]
    assert "pictures" not in json.dumps(meta_of(job)["group"])                # (never in what the group's lines tell)


# ── a boss's record that is an ask ─────────────────────────────────────────────

class AskBackend(Backend):
    """test_prm_boss_groups' backend with the files of a record's pictures (by place)."""

    def __init__(self, **kw):
        super().__init__(**kw)
        self.files: dict = {}
        self.asked: list = []

    def record_picture(self, chat, message_id, item):
        self.asked.append((chat, message_id, item))
        return (str(self.files[item]), None) if item in self.files else (None, None)


ITEMS = [("1", "老板测试", "她的帽子是自己买的，要个专属链接", []), ("1", "小美", "我的抖音 UID 5100000000000001", []),
         ("2", "小美", "", [])]


def ask_bot(clock, tmp_path, made, *, slow=False, **prm):
    from test_prm_boss_groups import GROUP

    b = make(clock, tmp_path, backend=AskBackend(slow=slow), prm_boss_asks="on", prm_record_pictures="on", **prm)
    made(b)
    assert boss_makes(b) == 1
    b.backend.files["3"] = picture(tmp_path / "wechat", "order.png", colour=(240, 240, 240))
    b.group = GROUP
    return b


def boss_forwards(b, mid, ts=None):
    from test_prm_boss_groups import gmsg

    special = as_message(record_xml(ITEMS, title=TITLE))["special"]
    return b.prm.handle(gmsg(b, "[文件]", sender=BOSS_ID, msg_type=49, special=special, message_id=mid, ts=ts))


def test_the_opening_that_answers_the_bosss_record_carries_its_picture(clock, tmp_path, made):
    """The record read in the takeover's catch-up: its picture is kept with its line (never told to the Mac as such)
    and the 开场白, once asked for, carries it: who wrote it (她), who forwarded the record (老板)."""
    b = ask_bot(clock, tmp_path, made, slow=True)
    boss_forwards(b, "boss-rec", ts=b.clock.now - 20)
    [kept] = b.prm.store.boss_group(b.group)["lines"]
    assert kept["ask"] is True and [p["place"] for p in kept["pictures"]] == ["3"]
    b.backend.catch_up()
    b.prm.boss_groups.sweep()
    opening = job_of(b, b.group)
    meta = meta_of(opening)
    assert meta["opening"] and meta["boss_ask"]["record"] is True
    [mark] = meta[R.KEY]
    assert (mark["place"], mark["who"], mark["by"]) == ("3", "她", "老板")
    assert [f["name"] for f in b.relay.store.files(opening["id"])] == [mark["name"]]
    assert all("pictures" not in x for x in meta["group"]["lines"])


def test_a_record_while_the_opening_is_queued_puts_its_picture_with_that_job(clock, tmp_path, made):
    b = ask_bot(clock, tmp_path, made)
    opening = job_of(b, b.group)
    assert R.KEY not in meta_of(opening) and b.relay.store.files(opening["id"]) == []
    b.clock.now += 30
    boss_forwards(b, "boss-rec2")
    job = job_of(b, b.group)
    assert job["id"] == opening["id"] and job["status"] == "pending"
    [mark] = meta_of(job)[R.KEY]
    assert [f["name"] for f in b.relay.store.files(job["id"])] == [mark["name"]]
    boss_forwards(b, "boss-rec2")                                     # (handed on twice: once)
    assert len(b.relay.store.files(job["id"])) == 1


def test_once_we_spoke_the_records_own_job_carries_it_and_so_does_his_at_after_it(clock, tmp_path, made):
    from test_prm_boss_asks import ASK, ask

    b = ask_bot(clock, tmp_path, made)
    opening = job_of(b, b.group)
    b.clock.now += SETTLE_SEC + 1
    assert b.relay.next_job(0, ("prm",))["id"] == opening["id"]
    b.finish(opening["id"], draft(message_kind="greeting", reply_draft="老师好～", slots={}, stage_proposal=""))
    assert b.prm.decide(b.prm.store.packet_for_job(opening["id"])["id"], "send")["ok"]
    b.prm.send_approved()
    b.clock.now += 60
    boss_forwards(b, "boss-rec3")
    job = job_of(b, b.group)
    assert meta_of(job)["boss_ask"]["record"] is True and [m["place"] for m in meta_of(job)[R.KEY]] == ["3"]
    # a job of his @ is told the kept record and carries its picture too
    b.clock.now += SETTLE_SEC + 1
    assert b.relay.next_job(0, ("prm",))["id"] == job["id"]
    b.finish(job["id"], draft(message_kind="faq", reply_draft="好的", slots={}, stage_proposal=""))
    b.clock.now += 30
    assert ask(b) is True
    at = job_of(b, b.group)
    assert at["text"].endswith(ASK) and [m["place"] for m in meta_of(at)[R.KEY]] == ["3"]
    assert len(b.relay.store.files(at["id"])) == 1


def test_without_the_switch_the_bosss_record_keeps_no_pictures(clock, tmp_path, made):
    from test_prm_boss_groups import GROUP

    b = make(clock, tmp_path, backend=AskBackend(slow=True), prm_boss_asks="on")
    made(b)
    assert boss_makes(b) == 1
    b.backend.files["3"] = picture(tmp_path / "wechat", "order.png")
    boss_forwards(b, "boss-rec4", ts=b.clock.now - 20)
    assert "pictures" not in b.prm.store.boss_group(GROUP)["lines"][0] and b.backend.asked == []
    b.backend.catch_up()
    b.prm.boss_groups.sweep()
    opening = job_of(b, GROUP)
    assert R.KEY not in meta_of(opening) and b.relay.store.files(opening["id"]) == []


def test_a_record_the_boss_forwarded_privately_puts_its_picture_with_the_groups_opening(clock, tmp_path, made):
    """PRM_BOSS_PREMISE: the record he forwarded to this account privately is kept as the group's context; its picture
    (as his chat has it) goes with the group's 开场白, forwarded 「老板私聊」."""
    from test_prm_boss_premise import PremiseBackend, record_line

    backend = PremiseBackend()
    b = make(clock, tmp_path, backend=backend, prm_boss_premise="on", prm_record_pictures="on")
    made(b)
    assert b.prm.boss_groups.scan() == 0
    line = record_line(b.clock.now - 60, [("老板测试", "介绍一下，这是小美", []), ("小美", "[图片]", [])])
    backend.private[BOSS_ID] = [line]
    backend.files[(BOSS_ID, line["id"], "2")] = picture(tmp_path / "wechat", "profile.png")
    assert boss_makes(b) == 1
    opening = job_of(b)
    [mark] = meta_of(opening)[R.KEY]
    assert (mark["place"], mark["who"], mark["by"]) == ("2", "她", "老板私聊")
    assert [f["name"] for f in b.relay.store.files(opening["id"])] == [mark["name"]]
    assert R.tag(BOSS_ID, line["id"]) in mark["name"]


def test_the_names_and_the_words_are_the_workers():
    """What the bot writes and what the worker reads (tools/claude_relay/worker.py, draft_context.py) agree."""
    import importlib.util

    root = Path(__file__).resolve().parents[1]
    spec = importlib.util.spec_from_file_location("record_pictures_worker", root / "tools/claude_relay/worker.py")
    worker = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(worker)
    assert (worker.RECORD_PICTURES_KEY, worker.PICTURE_WORDS_KEY, worker.RECORD_JOB_FILES) == (R.KEY, R.WORDS_KEY,
                                                                                              R.JOB_FILES)
    assert set(worker.RECORD_WHO) == {*R.WHO.values(), R.ELSE} and worker.RECORD_ELSE == R.ELSE
    # (老板私聊交代的事, PRM_BOSS_DM 2026-11-25: what he hands over with an ask in his private chat, two more; they are
    # the pictures he vouches for: ``RECORD_VOUCHED``)
    assert set(worker.RECORD_BY) == {R.BY_HER, R.BY_SIDE, R.BY_BOSS, R.BY_PRIVATE, R.BY_DM, R.BY_DM_OWN}
    from src.prm import boss_dm
    assert (boss_dm.BY_RECORD, boss_dm.BY_OWN) == (R.BY_DM, R.BY_DM_OWN) == worker.RECORD_VOUCHED
    dc = worker.draft_context
    assert dc.RECORD_VOUCHED == worker.RECORD_VOUCHED
    assert dc.RECORD_WHO == worker.RECORD_WHO and dc.RECORD_BY == worker.RECORD_BY and dc.RECORD_HERS == R.HERS
    assert R.JOB_FILES == 9 and bg.LINES_TOLD == 10
