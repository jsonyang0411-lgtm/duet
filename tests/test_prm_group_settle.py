"""群里等她那边说完再起草 (PRM_GROUP_SETTLE_SEC, 2026-11-20; ``PrmService._settle_sec``, ``settled_meta``,
``_refresh_settling``; the relay's ``ready_at``, ``append_pending(meta=)``, ``edit_pending_meta``).

Seen in production: in a busy group each new line of her side put the draft waiting for the admin out of date within a
minute (a job's settle was 8 s), so the admin was shown drafts that could not be used.  With PRM_GROUP_SETTLE_SEC = N
(0-300, 0 = off, the default) a draft job for her side's lines in a group is handed to the Mac only once nobody of her
side has written for N seconds: a burst is one job, one draft, one notification.  The wait is the relay's ``ready_at``,
kept in its database: a restart in between loses nothing (the lines are drafted after it, later lines still join).  A
line of hers that would have made a job of its own meanwhile (an operator's line kept, read late) joins the waiting one,
what it would have told that job merged in; the boss's and the others' lines said meanwhile are told to it.  An
operator's 「重新起草」, the lines that waited at 接群 and private chats are never held back; the 下班时段 and 自动模式 judge
the settled job's draft as any.  With 0 everything is as before, the relay asked exactly as before.

Faithful restarts here: the relay's and the PRM's databases are files, a restart opens them again.  The WeChat backend is
test_prm_boss_groups' fake (a 老板拉的群: the boss, her, us).  Every name, id and sentence is made up.
"""

import json
import time

import pytest

from test_prm import CREATOR, Clock, config, draft
from test_prm_boss_groups import BOSS, BOSS_ID, GROUP, Backend, boss_makes, gmsg, no_opening, on_wechats_clock, own

from src.prm.service import HAND_REPLY, SETTLE_SEC, PrmService, settled_meta
from src.prm.store import PrmStore
from src.relay.service import ClaudeRelay
from src.relay.store import RelayStore

SETTLE = 60


@pytest.fixture
def clock():
    return Clock(time.mktime((2026, 11, 20, 18, 29, 0, 0, 0, -1)))


class Rig:
    """The relay and the PRM service on database files, as Bot.run wires them, the 老板拉的群 taken over; ``restart``
    stops both and opens the same files again (a new PRM service, a new relay, the backend's watch again)."""

    def __init__(self, clock, tmp_path, **prm):
        self.clock, self.tmp = clock, tmp_path
        self.texts: list = []
        self.cfg = config(prm_boss_groups="on", prm_group_with=BOSS, prm_db=str(tmp_path / "prm.db"), **prm)
        self.backend = on_wechats_clock(Backend(), clock)
        self._start()
        boss_makes(self)
        no_opening(self)

    def _start(self):
        self.relay = ClaudeRelay(config(), store=RelayStore(self.tmp / "relay.db"), clock=self.clock,
                                 files_dir=self.tmp / "relay", send=lambda c, t: True)
        self.prm = PrmService(self.cfg, self.relay, store=PrmStore(self.tmp / "prm.db"), clock=self.clock,
                              send=self._send, send_file=None)
        self.prm.boss_groups.attach(self.backend)
        self.prm._pause = lambda sec: False

    def _send(self, chat, text):
        self.texts.append((chat, text))
        return True

    def restart(self):
        self.stop()
        self._start()

    def stop(self):
        self.prm.stop()
        self.relay.stop()
        self.prm.store.close()
        self.relay.store.close()

    def her(self, text, sender=CREATOR):
        self.prm.handle(gmsg(self, text, sender=sender))

    def poll(self):
        """The Mac's worker asks for a job now (it asks all the time)."""
        return self.relay.next_job(0, ("prm",))

    def finish(self, job_id, d=None):
        assert self.relay.finish(job_id, {"ok": True, "text": json.dumps(d or draft(
            message_kind="faq", reply_draft="好的老师，收到～", slots={}, stage_proposal="", reason="kb/合作政策.md"),
            ensure_ascii=False), "duration_s": 3})
        self.relay.tick()
        return self.prm.store.packet_for_job(job_id)

    def jobs(self):
        """Her group's draft jobs (the 开场白 put away by ``no_opening`` is none of them), newest first."""
        return [j for j in self.relay.store.list_jobs(limit=50) if j["chat_id"] == GROUP and j["kind"] == "prm"
                and j["status"] != "cancelled" and '"op"' not in str(j.get("meta") or "")]


@pytest.fixture
def rig(clock, tmp_path):
    r = Rig(clock, tmp_path, prm_group_settle_sec=SETTLE)
    yield r
    r.stop()


def burst(r, lines=("老师这个表麻烦填一下", "[文件] 合作信息表.xlsx", "@老板测试 您看一下", "今天能给吗"), gap=20):
    """Her lines ``gap`` seconds apart, the worker asking after each: nothing is handed out while she writes."""
    for text in lines:
        r.her(text)
        r.clock.now += gap
        assert r.poll() is None


# ── the switch off: exactly as before ─────────────────────────────────────

def test_off_a_group_line_is_held_8_seconds_and_the_relay_asked_exactly_as_before(clock, tmp_path, monkeypatch):
    r = Rig(clock, tmp_path)
    try:
        assert r.prm._group_settle_sec == 0
        calls = []
        real = r.relay.submit
        monkeypatch.setattr(r.relay, "submit", lambda *a, **kw: calls.append(kw) or real(*a, **kw))
        r.her("老师这个表麻烦填一下")
        [kw] = calls
        assert "merge" not in kw and kw["settle_sec"] == SETTLE_SEC
        [job] = r.jobs()
        assert job["ready_at"] == job["created_at"] + SETTLE_SEC
        r.clock.now += SETTLE_SEC + 1
        assert r.poll()["id"] == job["id"]                           # (handed out 8 s after the line, as before)
        r.clock.now += 11
        r.her("今天能给吗")                                          # (the job is being written: a follow-up, as before)
        assert len(r.jobs()) == 1 and r.relay.store.followups(job["id"], 0)
    finally:
        r.stop()


def test_a_value_under_8_seconds_is_the_8_of_before(clock, tmp_path):
    r = Rig(clock, tmp_path, prm_group_settle_sec=5)
    try:
        r.her("老师在吗")
        [job] = r.jobs()
        assert job["ready_at"] == job["created_at"] + SETTLE_SEC
    finally:
        r.stop()


# ── the switch on: one job once her side is quiet ──────────────────────────

def test_a_burst_of_her_sides_lines_is_one_job_handed_out_once_she_is_quiet(rig):
    """Four lines 20 s apart: nothing is handed out while she writes (each line starts the wait again); SETTLE seconds
    after the last the worker gets one job with all four, and one draft comes of it."""
    burst(rig)
    [job] = rig.jobs()
    last = rig.clock.now - 20
    assert job["ready_at"] == last + SETTLE
    rig.clock.now = last + SETTLE - 1
    assert rig.poll() is None
    rig.clock.now = last + SETTLE
    taken = rig.poll()
    assert taken["id"] == job["id"]
    assert [line.split("] ", 1)[1] for line in taken["text"].split("\n")] == [
        "老师这个表麻烦填一下", "[文件] 合作信息表.xlsx", "@老板 您看一下", "今天能给吗"]   # (the boss's name hidden)
    packet = rig.finish(job["id"])
    assert packet["status"] == "pending"
    assert len(rig.prm.store.packets(("pending", "superseded"))) == 1   # (one draft, none put out of date)


def test_the_boss_and_the_others_said_meanwhile_is_told_to_the_waiting_job(rig):
    rig.her("老师这个表麻烦填一下")
    rig.clock.now += 10
    rig.her("这个表今天能填好吗？", sender=BOSS_ID)
    [job] = rig.jobs()
    assert [x["text"] for x in json.loads(job["meta"])["group"]["lines"]] == ["这个表今天能填好吗？"]
    rig.clock.now += 10
    rig.her("可以的，下午给")
    [job] = rig.jobs()
    meta = json.loads(job["meta"])
    assert [x["text"] for x in meta["group"]["lines"]] == ["这个表今天能填好吗？"]
    rig.clock.now += SETTLE + 1
    taken = rig.poll()
    assert taken["id"] == job["id"] and "可以的，下午给" in taken["text"]
    rig.clock.now += 5
    rig.her("又一句", sender=BOSS_ID)                            # (taken: the job is the Mac's, nothing changes in it)
    assert json.loads(rig.relay.store.get(job["id"])["meta"])["group"] == meta["group"]


def test_a_line_that_would_make_a_job_of_its_own_joins_the_waiting_one_with_what_it_tells(clock, tmp_path):
    """群里亲手回话不转人工接管 on: an operator's line by hand while her job waits for its quiet moment is in the backlog;
    her next line would make a job of its own (its meta must reach the Mac); it joins the waiting one instead, the
    operator's line and the mark merged into its meta: one job, nothing lost."""
    r = Rig(clock, tmp_path, prm_group_settle_sec=SETTLE, prm_group_keep_copilot="on")
    try:
        r.her("老师这个表麻烦填一下")
        r.clock.now += 10
        said_at = r.clock.now
        r.prm.on_own_message(own(r, "好的，我们看一下"))
        r.clock.now += 10
        r.her("今天能给吗")
        [job] = r.jobs()
        meta = json.loads(job["meta"])
        assert [h["who"] for h in meta["history"]] == ["operator"] and "好的，我们看一下" in meta["history"][0]["text"]
        assert meta[HAND_REPLY] == {"at": said_at}
        assert "老师这个表麻烦填一下" in job["text"] and "今天能给吗" in job["text"]
        r.clock.now += SETTLE + 1
        assert r.poll()["id"] == job["id"]
    finally:
        r.stop()


def test_settled_meta_merges_only_what_a_later_line_adds():
    old = {"party_id": 1, "sent": [{"what": "sent", "text": "a"}], "history": [{"who": "operator", "text": "x"}],
           "group": {"lines": []}, "night": {"auto": False}, "recent_chat": [{"text": "r"}]}
    new = {"party_id": 1, "sent": [], "history": [{"who": "creator", "text": "y"}], "group": {"lines": [{"text": "g"}]},
           "late": {"from": 5.0}, HAND_REPLY: {"at": 9.0}, "link_first": True, "recent_chat": []}
    out = settled_meta(old, new)
    assert out["history"] == [{"who": "operator", "text": "x"}, {"who": "creator", "text": "y"}]
    assert out["group"] == {"lines": [{"text": "g"}]} and out["late"] == {"from": 5.0}
    assert out[HAND_REPLY] == {"at": 9.0} and out["link_first"] is True
    assert out["sent"] == old["sent"] and out["night"] == old["night"] and out["recent_chat"] == old["recent_chat"]
    assert settled_meta(old, {"party_id": 1}) == old
    unsent = {"what": "failed", "text": "b", "kind": "faq"}             # (a draft of hers that line put out of date)
    assert settled_meta(old, {"sent": [{"what": "sent", "text": "a"}, unsent]})["sent"] == [*old["sent"], unsent]


# ── a restart while her lines wait ─────────────────────────────────────────

def test_a_restart_while_her_lines_wait_loses_nothing_and_later_lines_still_join(rig):
    rig.her("老师这个表麻烦填一下")
    rig.clock.now += 20
    rig.her("[文件] 合作信息表.xlsx")
    [job] = rig.jobs()
    rig.restart()
    assert rig.poll() is None                                     # (still waiting after the restart)
    rig.clock.now += 20
    rig.her("今天能给吗")
    [again] = rig.jobs()
    assert again["id"] == job["id"]
    rig.clock.now += SETTLE + 1
    taken = rig.poll()
    assert taken["id"] == job["id"] and taken["text"].count("\n") == 2
    assert rig.finish(job["id"])["status"] == "pending"


def test_a_restart_with_nothing_more_hands_the_job_out_after_its_quiet_moment(rig):
    rig.her("老师这个表麻烦填一下")
    [job] = rig.jobs()
    rig.clock.now += 30
    rig.restart()
    rig.clock.now += SETTLE - 30 - 1
    assert rig.poll() is None
    rig.clock.now += 2
    assert rig.poll()["id"] == job["id"]
    assert rig.finish(job["id"])["status"] == "pending"


# ── never held back ───────────────────────────────────────────────────────

def test_her_private_chat_is_never_held_back(rig):
    rig.backend.friends.add(CREATOR)
    rig.prm.handle({"message_id": "p1", "chat_id": CREATOR, "sender_id": CREATOR, "sender_name": "小美",
                    "content": "私聊问一下", "msg_type": 1, "is_group": False, "timestamp": rig.clock.now})
    job = rig.relay.store.latest_open(CREATOR, drafts_only=True, system=False)
    assert job["ready_at"] == job["created_at"] + SETTLE_SEC


def test_an_operators_redraft_and_a_bosss_line_on_a_waiting_draft_are_not_held_back(rig):
    """Her group draft waits in 待审批: the boss's line has it drafted again at once (8 s), so does the console's
    「重新起草」 (a group linked by hand only: here the boss's line)."""
    rig.her("老师这个表麻烦填一下")
    rig.clock.now += SETTLE + 1
    job = rig.poll()
    packet = rig.finish(job["id"])
    assert packet["status"] == "pending"
    rig.clock.now += 30
    rig.her("这个表今天能填好吗？", sender=BOSS_ID)
    assert rig.prm.store.packet(packet["id"])["status"] == "superseded"
    again = rig.jobs()[0]
    assert again["id"] != job["id"] and again["ready_at"] == again["created_at"] + SETTLE_SEC
    rig.clock.now += SETTLE_SEC + 1
    assert rig.poll()["id"] == again["id"]


@pytest.mark.parametrize("how", ["night", "auto_mode"])
def test_the_night_window_and_auto_mode_judge_the_settled_jobs_draft_as_any(clock, tmp_path, how):
    r = Rig(clock, tmp_path, prm_group_settle_sec=SETTLE,
            **({"prm_night_auto_hours": "00:00-23:59"} if how == "night" else {}))
    try:
        if how == "auto_mode":
            assert r.prm.set_auto_mode(True)["ok"]
        burst(r, ("老师在吗", "想问下这款还有吗"))
        [job] = r.jobs()
        assert json.loads(job["meta"])["night"]                    # (the Mac writes by the night's rules)
        r.clock.now += SETTLE + 1
        assert r.poll()["id"] == job["id"]
        packet = r.finish(job["id"], draft(message_kind="faq", reply_draft="在的～有的哈", slots={}, stage_proposal="",
                                           reason="kb/合作政策.md"))
        assert (packet["status"], packet["route"]) == ("approved", "night")
        assert r.prm.send_approved() == 1 and r.texts == [(GROUP, "在的～有的哈")]
    finally:
        r.stop()


# ── with 微信里审批草稿: one notification ───────────────────────────────────

def test_with_the_wechat_review_a_burst_of_her_two_people_is_one_draft_and_one_notification(clock, tmp_path):
    """The production case, in a group linked by hand with the boss and two people of her side: their lines within the
    quiet time are one job, its draft is told once; nothing was told before it, nothing put out of date."""
    from test_prm_outdated_edit import hand

    w = hand(clock, tmp_path, prm_group_settle_sec=SETTLE)
    d = w.d
    try:
        for text, n in (("老师这个合作表麻烦填一下", 0), ("[文件] 合作信息表.xlsx", 0), ("可以的，下午给我们就行", 1)):
            w.side(text, n)
            d.clock.now += 30
            assert d.relay.next_job(0, ("prm",)) is None
            d.review.sweep()
        assert [t for t in d.told() if " 草稿 · " in t.split("\n")[0]] == []
        d.clock.now += SETTLE
        job = d.relay.next_job(0, ("prm",))
        assert job is not None and job["text"].count("〔她那边的人〕") == 3
        packet = w.finish(job["id"], "好的老师，表我们下午填好发您～")
        assert packet["status"] == "pending"
        d.review.sweep()
        told = [t for t in d.told() if " 草稿 · " in t.split("\n")[0]]
        assert len(told) == 1 and told[0].startswith(f"#{packet['id']} 草稿")
        assert d.prm.store.packets(("superseded",)) == []
    finally:
        d.stop()


# ── the setting ───────────────────────────────────────────────────────────

def test_the_setting_is_seconds_0_to_300_off_by_default():
    import os
    from unittest.mock import patch

    from src.config import BotConfig, _validate_config, load_config

    assert BotConfig().prm_group_settle_sec == 0
    for ok in (0, 8, 60, 300):
        _validate_config({"prm_group_settle_sec": ok})
    for bad in (-1, 301, 3600):
        with pytest.raises(RuntimeError, match="PRM_GROUP_SETTLE_SEC must be between 0 \\(off\\) and 300 seconds"):
            _validate_config({"prm_group_settle_sec": bad})
    with patch.dict(os.environ, {"PRM_GROUP_SETTLE_SEC": "90"}, clear=True):
        assert load_config().prm_group_settle_sec == 90
    with patch.dict(os.environ, {}, clear=True):
        assert load_config().prm_group_settle_sec == 0
    from types import SimpleNamespace                    # (a config object without it, or a bad one: off)
    assert PrmService._settle_sec(SimpleNamespace(_group_settle_sec=0), {"chat": GROUP}, "a", False) == SETTLE_SEC


def test_the_console_offers_the_setting_after_the_group_keep_copilot_switch():
    from src.web import advanced_config as adv

    prm = next(g for g in adv.GROUPS if g["id"] == "prm")
    keys = [f["key"] for f in prm["fields"]]
    assert keys.index("PRM_GROUP_SETTLE_SEC") == keys.index("PRM_GROUP_KEEP_COPILOT") + 1
    field = adv.FIELDS["PRM_GROUP_SETTLE_SEC"]
    assert (field["type"], field["min"], field["max"], field["default"], field["unit"]) == ("int", 0, 300, "0", "秒")
    assert field["platform"] == adv.WCDB_ONLY
    assert [r["key"] for r in field["requires"]] == ["PRM_COPILOT"] and "0 = 关" in field["help"]
    assert adv.validate_updates({"PRM_GROUP_SETTLE_SEC": "90"}, {}) == {}
    assert list(adv.validate_updates({"PRM_GROUP_SETTLE_SEC": "301"}, {})) == ["PRM_GROUP_SETTLE_SEC"]
