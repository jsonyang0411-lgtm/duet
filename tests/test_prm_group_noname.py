"""群还没有群名 (2026-11-21; BossGroups ``_noname_notices``, ``group_named`` / ``group_read`` / ``unnamed``; PrmService
``_waits_for_name``, ``_still_waits``, ``_noname_notice``, ``_noname_line``; PrmStore ``supersede`` / ``name_waiting``;
PRM_GROUP_NAME_WAIT_HOURS, 0-72, 0 = off, the default).

Seen in production (2026-11-20): the boss made a 老板拉的群 and gave it no name.  The bot reads it under its id and drafts
in it, but it reaches a chat only by typing its name into WeChat's search, so the backend refuses every send to it
(GROUP_NO_NAME).  Nothing warned the admin, three drafts were offered, each approved draft failed, and once the group
got a name nothing was sent again.  Now:

1. a group the bot drafts in that WeChat gives no name gets one line for the admin's chat, and one more once it has a
   name; once per group, a restart between too, whatever the setting says;
2. with PRM_GROUP_NAME_WAIT_HOURS = N an approved draft for such a group is not handed to the backend and not failed:
   it waits (``approved``, ``meta.name_wait``), the admin told once; the name read, it goes out by the normal send;
   none after N hours: it fails with the backend's own words; out of date, 「2」 / 「不发 N」, an operator's own line:
   it ends as a pending draft does, never sent.  0: exactly as before (the send tried, refused, failed);
3. the draft's notification (and the 改成 question) says so while the group has no name.

Faithful restarts: the relay's and the PRM's databases are files, a restart opens them again (a new PRM service, a new
backend whose watches are gone until PRM watches again).  The WeChat backend is test_prm_boss_groups' fake with a
``group_name`` (and a send that is refused for a group with no name, as the real one is).  Every name, id and sentence
is made up.
"""

import itertools
import json
import logging
import time

import pytest

from test_prm import ADMIN, Clock, config, draft
from test_prm_boss_groups import BOSS, GROUP, Backend, boss_makes, gmsg, no_opening, on_wechats_clock, own

from src.prm import boss_groups as bg
from src.prm import gates
from src.prm.service import (GROUP_UNSENT, NAME_WAIT_LATE, NAME_WAIT_TOLD, SETTLE_SEC, PrmService)
from src.prm.store import NAME_WAIT, PrmStore, name_waiting
from src.relay.service import ClaudeRelay
from src.relay.store import RelayStore
from src.wechat import wcdb_backend
from src.wechat.window_controller import SendRefused

HOURS = 24
BRAND = "测试帽子"
GROUP_TITLE = "测试帽子&小美"
_IDS = itertools.count(1)

NONAME_LINE = ("老板拉的群（群里有：老板、小美）还没有群名\n"
               "· 机器人读得到里面的消息，也照常起草，但微信里搜不到没名字的群，{after}\n"
               f"请在微信里给这个群起个名字（比如「{BRAND}&她的名字」），起好以后机器人自己会认出来，不用重启")
AFTER_OFF = "草稿发不进去"
AFTER_ON = f"草稿批准以后先等着，群一有名字就自动发出去（{HOURS} 小时内）"
NAMED_LINE = f"那个群有名字了（「{GROUP_TITLE}」）：草稿可以发进去了"
LINE_OFF = "（这个群还没有群名：现在批准也发不进去，先在微信里给群起个名）"
LINE_ON = "（这个群还没有群名：批准后先等着，群一有名字就自动发出去）"


class Named(Backend):
    """test_prm_boss_groups' fake backend with ``group_name``: the name WeChat gives a group ("" none, ``names``)."""

    def __init__(self, **kw):
        super().__init__(**kw)
        self.names: dict = {}

    def group_name(self, chat):
        return self.names.get(chat, "")


class Plain(Backend):
    """... and one without ``group_name`` (the Mac's edge side, an older backend): nothing changes."""


@pytest.fixture
def clock():
    return Clock(time.mktime((2026, 11, 20, 20, 5, 0, 0, 0, -1)))


class Rig:
    """The relay and the PRM service on database files, as Bot.run wires them, a 老板拉的群 with no name taken over (its
    开场白 put away); ``restart`` opens the same files again with a new backend (PRM watches the group again when
    ``watch`` is True: PrmService.start's BossGroups.start).  A send into a group the backend has no name for is refused
    with the real backend's words (GROUP_NO_NAME), as WcdbBackend._window_target refuses it."""

    def __init__(self, clock, tmp_path, *, hours=HOURS, backend=None, **prm):
        self.clock, self.tmp = clock, tmp_path
        self.texts: list = []
        self.cfg = config(prm_boss_groups="on", prm_group_with=BOSS, prm_db=str(tmp_path / "prm.db"),
                          prm_group_name_wait_hours=hours, prm_friend_add_brand=BRAND, **prm)
        self.backend = on_wechats_clock(backend if backend is not None else Named(), clock)
        self._start()
        boss_makes(self, name="")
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
        names = getattr(self.backend, "names", None)
        if chat.endswith("@chatroom") and names is not None and not names.get(chat):
            return SendRefused(wcdb_backend.GROUP_NO_NAME)
        return True

    def restart(self, *, watch=True):
        self.stop()
        names = getattr(self.backend, "names", {})
        self.backend = on_wechats_clock(type(self.backend)(), self.clock)
        if hasattr(self.backend, "names"):
            self.backend.names.update(names)
        self._start()
        if watch:
            self.prm.boss_groups.start()

    def stop(self):
        self.prm.stop()
        self.relay.stop()
        self.prm.store.close()
        self.relay.store.close()

    def her(self, text):
        self.prm.handle(gmsg(self, text))

    def round(self):
        """One round of PRM's sender thread, in ``tick``'s order: the groups' sweep (its lines for the admin's chat),
        the approved drafts out, the drafts told to the admin's chat (PRM_WECHAT_REVIEW)."""
        self.prm.boss_groups.sweep()
        self.prm.send_approved()
        self.prm.wechat_review.sweep()

    def later(self, sec=bg.BOSS_SCAN_SEC + 1):
        self.clock.now += sec

    def drafted(self, said="老师这款有货吗", reply="有的老师～这就给您安排", status="pending"):
        """She writes in the group, the Mac drafts: the packet (waiting in 待审批; ``status``: approved by its gate)."""
        self.her(said)
        self.clock.now += SETTLE_SEC + 1
        job = self.relay.next_job(0, ("prm",))
        assert job is not None and self.relay.store.get(job["id"])["chat_id"] == GROUP
        assert self.relay.finish(job["id"], {"ok": True, "text": json.dumps(draft(
            message_kind="faq", reply_draft=reply, slots={}, stage_proposal="", reason="kb/合作政策.md"),
            ensure_ascii=False), "duration_s": 3})
        self.relay.tick()
        packet = self.prm.store.packet_for_job(job["id"])
        assert packet is not None and packet["status"] == status
        return packet

    def packet(self, number):
        return self.prm.store.packet(number)

    def admin_lines(self):
        return [t for chat, t in self.texts if chat == ADMIN]

    def into_group(self):
        return [t for chat, t in self.texts if chat == GROUP]

    def answer(self, content, quote=None):
        """The admin answers in the admin's own chat (微信里审批草稿's route step): its reply."""
        msg = {"message_id": f"a{next(_IDS)}", "chat_id": ADMIN, "sender_id": ADMIN, "sender_name": "管理员",
               "content": content, "msg_type": 49 if quote else 1, "quoted_content": quote or "",
               "timestamp": self.clock.now + 1, "is_group": False}
        matched, reply, _ = self.prm.wechat_review.answer(msg)
        assert matched
        return reply

    def notice(self, number):
        return next(t for t in self.admin_lines() if t.startswith(f"#{number} 草稿")).split("\n")


@pytest.fixture
def rig(clock, tmp_path):
    r = Rig(clock, tmp_path)
    yield r
    r.stop()


def waiting_for_name(r, **said):
    """A draft approved in the console while the group has no name: it waits (nothing typed into the group)."""
    packet = r.drafted(**said)
    assert r.prm.decide(packet["id"], "send")["ok"] is True
    r.round()
    waits = r.packet(packet["id"])
    assert name_waiting(waits) and r.into_group() == []
    return waits


# ── 1. the admin is told once ───────────────────────────────────────────────

def test_the_admin_is_told_once_a_group_has_no_name_and_never_again_after_a_restart(clock, tmp_path):
    r = Rig(clock, tmp_path, hours=0)
    try:
        r.round()
        assert r.admin_lines() == [NONAME_LINE.format(after=AFTER_OFF)]
        for _ in range(3):
            r.later()
            r.round()
        r.restart()
        r.round()
        r.later()
        r.round()
        assert r.admin_lines() == [NONAME_LINE.format(after=AFTER_OFF)]           # (never again, a restart between)
        assert json.loads(r.prm.store.meta_value(bg.NONAME_STATE))["told"] == {GROUP: pytest.approx(clock.now, abs=600)}
    finally:
        r.stop()


def test_with_the_wait_on_the_line_says_an_approved_draft_waits(rig):
    rig.round()
    assert rig.admin_lines() == [NONAME_LINE.format(after=AFTER_ON)]


def test_once_wechat_gives_a_name_one_more_line_says_so_once(rig):
    rig.round()
    rig.backend.names[GROUP] = GROUP_TITLE
    rig.round()                                                             # (looked at once a minute)
    assert len(rig.admin_lines()) == 1
    rig.later()
    rig.round()
    rig.later()
    rig.round()
    assert rig.admin_lines() == [NONAME_LINE.format(after=AFTER_ON), NAMED_LINE]


def test_a_group_with_a_name_or_not_read_yet_or_a_backend_that_cannot_say_is_never_told_about(clock, tmp_path):
    named = Named()
    r = Rig(clock, tmp_path, backend=named)
    try:
        named.names[GROUP] = GROUP_TITLE
        r.round()
        r.later()
        r.round()
        assert r.admin_lines() == []                                          # (a name: nothing, ever)
        named.names.pop(GROUP)
        r.restart(watch=False)                                               # (not watched again: not read since)
        r.later()
        r.round()
        assert r.admin_lines() == []
        r.prm.boss_groups.start()                                            # (read again: no name now)
        r.later()
        r.round()
        assert r.admin_lines() == [NONAME_LINE.format(after=AFTER_ON)]
    finally:
        r.stop()
    plain = Rig(clock, tmp_path / "plain", backend=Plain())
    try:
        plain.round()
        plain.later()
        plain.round()
        assert plain.admin_lines() == [] and plain.prm.store.meta_value(bg.NONAME_STATE) is None
    finally:
        plain.stop()


def test_a_line_the_admins_chat_did_not_take_is_tried_again_and_kept_across_a_restart(clock, tmp_path):
    r = Rig(clock, tmp_path)
    try:
        refused = []
        real = r._send

        def send(chat, text):
            if chat == ADMIN and len(refused) < 1:
                refused.append(text)
                return False                                                 # (WeChat did not take it now)
            return real(chat, text)
        r.prm._send = send
        r.round()
        assert refused and r.admin_lines() == []
        r.restart()
        r.prm._send = send
        r.later()
        r.round()
        assert r.admin_lines() == [NONAME_LINE.format(after=AFTER_ON)]
    finally:
        r.stop()


# ── 1. a name kept by mistake (2026-11-21) ──────────────────────────────────

FAKE = "测试达人"                                  # a member's name the old backend gave the group (its last speaker)


def kept_name(r):
    return r.prm.store.boss_group(GROUP)["name"]


def test_a_members_name_kept_for_the_group_goes_once_it_is_read_and_the_admin_is_told_after_a_restart(
        clock, tmp_path, caplog):
    """Seen in production 2026-11-21: after a restart the backend named the unnamed group by whoever spoke last in it
    (WcdbBackend._resolve_session_display_name, fixed), PRM kept that person's name on the group's row, and the admin's
    chat never heard 「还没有群名」.  The backend says "" now: before it read the group again nothing changes; once it
    did, the kept name goes (one INFO line, the id's first characters only), the line comes once, and the group's
    drafts are labelled as an unnamed group's again."""
    r = Rig(clock, tmp_path, prm_wechat_review="on")
    try:
        r.backend.names[GROUP] = FAKE                                        # (the old backend)
        r.later()
        r.round()
        assert kept_name(r) == FAKE and r.admin_lines() == []
        r.backend.names.pop(GROUP)                                           # (the backend fixed: no name)
        r.restart(watch=False)                                               # (not read yet since the start)
        for _ in range(2):
            r.later()
            r.round()
        assert kept_name(r) == FAKE and r.admin_lines() == []
        caplog.set_level(logging.INFO, logger="src.prm.boss_groups")
        r.prm.boss_groups.start()                                            # (watched again: read)
        r.later()
        r.round()
        assert kept_name(r) == ""
        assert r.admin_lines() == [NONAME_LINE.format(after=AFTER_ON)]
        for _ in range(2):
            r.later()
            r.round()
        dropped = [rec.getMessage() for rec in caplog.records if "the name kept for it is dropped" in rec.getMessage()]
        assert len(dropped) == 1 and GROUP[:8] in dropped[0] and FAKE not in dropped[0]
        assert r.admin_lines() == [NONAME_LINE.format(after=AFTER_ON)]       # (once)
        packet = r.drafted()
        r.round()
        assert r.notice(packet["id"])[0] == f"#{packet['id']} 草稿 · 小美 · 群里「老板拉的群」"
    finally:
        r.stop()


def test_a_real_name_is_never_dropped_by_a_group_not_read_yet(clock, tmp_path):
    r = Rig(clock, tmp_path)
    try:
        r.backend.names[GROUP] = GROUP_TITLE
        r.later()
        r.round()
        assert kept_name(r) == GROUP_TITLE
        r.backend.names.pop(GROUP)                       # (a backend that has not read the group knows no name for it)
        r.restart(watch=False)
        for _ in range(3):
            r.later()
            r.round()
        assert kept_name(r) == GROUP_TITLE
        r.backend.names[GROUP] = GROUP_TITLE
        r.prm.boss_groups.start()                                            # (read: WeChat gives its name)
        r.later()
        r.round()
        assert kept_name(r) == GROUP_TITLE and r.admin_lines() == []
    finally:
        r.stop()


# ── 2. the setting 0: exactly as before ─────────────────────────────────────

def test_off_an_approved_draft_is_sent_and_refused_and_fails_as_before(clock, tmp_path):
    r = Rig(clock, tmp_path, hours=0)
    try:
        assert r.prm._name_wait_sec == 0
        packet = r.drafted()
        r.prm.decide(packet["id"], "send")
        r.prm.send_approved()
        failed = r.packet(packet["id"])
        assert r.into_group() == ["有的老师～这就给您安排"]                    # (handed to the backend, refused there)
        assert (failed["status"], failed["error"]) == ("failed", wcdb_backend.GROUP_NO_NAME)
        assert NAME_WAIT not in failed["meta"]
        notice = next(n for n in r.prm.store.deal(packet["deal_id"])["notices"] if n["key"] == GROUP_UNSENT)
        assert notice["text"].startswith(f"#{packet['id']} 没发到老板拉的群里")
    finally:
        r.stop()


def test_the_backends_words_and_the_bots_copy_of_them_are_one():
    assert bg.NO_NAME_WHY == wcdb_backend.GROUP_NO_NAME


# ── 2. the setting on: an approved draft waits ──────────────────────────────

def test_approved_while_the_group_has_no_name_it_waits_unsent_and_the_admin_is_told_once(rig):
    packet = waiting_for_name(rig)
    wait = packet["meta"][NAME_WAIT]
    assert wait == {"since": rig.clock.now, "until": rig.clock.now + HOURS * 3600}
    assert packet["error"] in (None, "") and packet["final_text"] == "有的老师～这就给您安排"
    for _ in range(5):
        rig.later()
        rig.round()
    told = NAME_WAIT_TOLD.format(number=packet["id"], hours=HOURS)
    assert told == (f"#{packet['id']} 先不发：这个群还没有群名，机器人在微信里找不到它。给群起名以后这条会自动发出去"
                    f"（{HOURS} 小时内）；等不及就手动发")
    assert rig.admin_lines() == [NONAME_LINE.format(after=AFTER_ON), told]       # (each once)
    assert rig.into_group() == [] and name_waiting(rig.packet(packet["id"]))


def test_the_name_read_it_goes_out_once_by_the_normal_send(rig):
    packet = waiting_for_name(rig)
    rig.later(3 * 3600)
    rig.round()
    assert rig.into_group() == []
    rig.backend.names[GROUP] = GROUP_TITLE
    rig.round()
    sent = rig.packet(packet["id"])
    assert sent["status"] == "sent" and rig.into_group() == ["有的老师～这就给您安排"]
    for _ in range(3):
        rig.later()
        rig.round()
    assert rig.into_group() == ["有的老师～这就给您安排"]                       # (once)
    assert rig.admin_lines()[-1] == NAMED_LINE
    own_line = own(rig, "有的老师～这就给您安排")                               # (read back: ours, no takeover)
    rig.prm.on_own_message(own_line)
    assert rig.prm.store.deal(packet["deal_id"])["mode"] == "copilot"


def test_a_draft_its_gate_approved_waits_alike(rig):
    first = rig.drafted()
    rig.prm.store.set_gate(first["kind"], gates.AUTO, rig.clock.now)
    rig.prm.decide(first["id"], "drop")
    rig.later(10)
    by_gate = rig.drafted(said="那我先下单一顶", reply="好的老师～", status="approved")
    assert by_gate["status"] == "approved" and by_gate["route"] == gates.AUTO      # (its gate approved it)
    rig.round()
    assert name_waiting(rig.packet(by_gate["id"])) and rig.into_group() == []
    rig.backend.names[GROUP] = GROUP_TITLE
    rig.round()
    assert rig.into_group() == ["好的老师～"]


def test_her_new_line_puts_a_waiting_draft_out_of_date_and_it_is_never_sent(rig):
    packet = waiting_for_name(rig)
    rig.later(30)
    rig.her("算了我自己去店里看")
    gone = rig.packet(packet["id"])
    assert gone["status"] == "superseded"
    job = rig.relay.store.latest_open(GROUP, drafts_only=True, system=False)
    assert "老师这款有货吗" in job["text"] and "算了我自己去店里看" in job["text"]   # (her lines of it go along)
    sent = json.loads(job["meta"]).get("sent") or []                      # (told it was not sent: ``what`` failed)
    assert [(s["what"], s["text"]) for s in sent] == [("failed", "有的老师～这就给您安排")]
    rig.backend.names[GROUP] = GROUP_TITLE
    for _ in range(3):
        rig.later()
        rig.round()
    assert rig.into_group() == []                                            # (never)


def test_a_newer_draft_of_the_chat_puts_it_out_of_date_too(rig):
    packet = waiting_for_name(rig)
    stale = rig.prm.store.supersede(packet["deal_id"], rig.clock.now, keep=packet["id"] + 1000, chat_id=GROUP)
    assert stale == 1 and rig.packet(packet["id"])["status"] == "superseded"
    assert rig.prm.store.supersede(packet["deal_id"], rig.clock.now, keep=packet["id"] + 1000, chat_id=GROUP) == 0


def test_a_draft_approved_in_the_ordinary_way_is_never_put_out_of_date(rig):
    packet = rig.drafted()
    rig.prm.decide(packet["id"], "send")                                     # (approved, not sent yet: no wait mark)
    assert rig.prm.store.supersede(packet["deal_id"], rig.clock.now, chat_id=GROUP) == 0
    assert rig.packet(packet["id"])["status"] == "approved"


def test_the_console_drops_a_waiting_draft(rig):
    packet = waiting_for_name(rig)
    assert rig.prm.decide(packet["id"], "drop") == {"ok": True, "status": "dropped"}
    assert rig.prm.decide(packet["id"], "drop")["ok"] is False
    rig.backend.names[GROUP] = GROUP_TITLE
    rig.round()
    assert rig.packet(packet["id"])["status"] == "dropped" and rig.into_group() == []


def test_an_operators_own_line_in_the_group_puts_it_out_of_date_as_a_pending_one(rig):
    packet = waiting_for_name(rig)
    rig.later(20)
    rig.prm.on_own_message(own(rig, "在的在的，我手动回一下"))                  # (typed by hand in WeChat: a takeover)
    assert rig.packet(packet["id"])["status"] == "superseded"
    assert rig.prm.store.deal(packet["deal_id"])["mode"] == "human"
    rig.backend.names[GROUP] = GROUP_TITLE
    rig.round()
    assert rig.into_group() == []


def test_with_keep_copilot_an_operators_line_has_it_drafted_again(clock, tmp_path):
    r = Rig(clock, tmp_path, prm_group_keep_copilot="on")
    try:
        packet = waiting_for_name(r)
        r.later(20)
        r.prm.on_own_message(own(r, "我先回一句，稍等"))
        assert r.packet(packet["id"])["status"] == "superseded"
        assert r.prm.store.deal(packet["deal_id"])["mode"] == "copilot"
        job = r.relay.store.latest_open(GROUP, drafts_only=True, system=False)
        assert job is not None and "老师这款有货吗" in job["text"]              # (her lines drafted again)
        r.backend.names[GROUP] = GROUP_TITLE
        r.round()
        assert r.into_group() == []
    finally:
        r.stop()


def test_a_waiting_draft_whose_group_is_given_up_fails_as_an_approved_one(rig):
    packet = waiting_for_name(rig)
    deal = rig.prm.store.deal(packet["deal_id"])
    assert rig.prm.boss_groups.gone(deal) is True                            # 「群已经不在了」
    failed = rig.packet(packet["id"])
    assert failed["status"] == "failed" and "群已经不接了" in failed["error"]
    rig.backend.names[GROUP] = GROUP_TITLE
    rig.round()
    assert rig.into_group() == []


def test_no_name_after_the_hours_it_fails_with_the_backends_words(rig):
    packet = waiting_for_name(rig)
    rig.later(HOURS * 3600 - 10)
    rig.round()
    assert name_waiting(rig.packet(packet["id"]))
    rig.later(11)
    rig.round()
    failed = rig.packet(packet["id"])
    assert (failed["status"], failed["error"]) == ("failed", wcdb_backend.GROUP_NO_NAME)
    assert rig.into_group() == []                                            # (never handed to the backend)
    notice = next(n for n in rig.prm.store.deal(packet["deal_id"])["notices"] if n["key"] == GROUP_UNSENT)
    assert notice["text"].startswith(f"#{packet['id']} 没发到老板拉的群里（{wcdb_backend.GROUP_NO_NAME}）")
    rig.backend.names[GROUP] = GROUP_TITLE
    rig.round()
    assert rig.into_group() == []


def test_a_name_read_only_after_the_hours_sends_nothing(clock, tmp_path):
    r = Rig(clock, tmp_path)
    try:
        packet = waiting_for_name(r)
        r.stop()
        r.later(HOURS * 3600 + 600)                                          # (the bot was stopped past its end)
        r.backend.names[GROUP] = GROUP_TITLE
        r.restart()
        r.round()
        failed = r.packet(packet["id"])
        assert (failed["status"], failed["error"]) == ("failed", NAME_WAIT_LATE.format(hours=HOURS))
        assert r.into_group() == []
    finally:
        r.stop()


def test_a_restart_in_the_middle_keeps_the_wait_and_sends_once_the_name_is_read(clock, tmp_path):
    r = Rig(clock, tmp_path)
    try:
        packet = waiting_for_name(r)
        r.round()
        told = list(r.admin_lines())
        r.later(2 * 3600)
        r.restart(watch=False)                                               # (not read yet since the start)
        r.backend.names[GROUP] = GROUP_TITLE                                 # (WeChat gave it a name while stopped …)
        r.round()
        assert name_waiting(r.packet(packet["id"])) and r.into_group() == []    # (… not read yet: it waits on)
        r.prm.boss_groups.start()                                            # (watched again: read)
        r.round()
        assert r.packet(packet["id"])["status"] == "sent" and r.into_group() == ["有的老师～这就给您安排"]
        r.later()
        r.round()
        assert r.into_group() == ["有的老师～这就给您安排"]
        assert [t for t in r.admin_lines() if t.startswith(f"#{packet['id']} 先不发")] == \
            [t for t in told if t.startswith(f"#{packet['id']} 先不发")]        # (told once, before the restart)
    finally:
        r.stop()


def test_a_person_holding_her_deal_keeps_a_named_draft_waiting(rig):
    packet = waiting_for_name(rig)
    rig.prm.store.update_deal(packet["deal_id"], rig.clock.now, mode="paused", mode_until=None)
    rig.backend.names[GROUP] = GROUP_TITLE
    rig.round()
    assert name_waiting(rig.packet(packet["id"])) and rig.into_group() == []
    rig.prm.store.update_deal(packet["deal_id"], rig.clock.now, mode="copilot", mode_until=None)
    rig.round()
    assert rig.into_group() == ["有的老师～这就给您安排"]


def test_a_backend_without_group_name_sends_as_before(clock, tmp_path):
    r = Rig(clock, tmp_path, backend=Plain())
    try:
        packet = r.drafted()
        r.prm.decide(packet["id"], "send")
        r.round()
        assert r.packet(packet["id"])["status"] == "sent" and r.into_group() == ["有的老师～这就给您安排"]
        assert r.admin_lines() == []
    finally:
        r.stop()


# ── 2. and 3. in WeChat (PRM_WECHAT_REVIEW) ─────────────────────────────────

@pytest.fixture
def review(clock, tmp_path):
    r = Rig(clock, tmp_path, prm_wechat_review="on")
    yield r
    r.stop()


def test_the_notification_says_the_group_has_no_name(clock, tmp_path, review):
    packet = review.drafted()
    review.round()
    lines = review.notice(packet["id"])
    assert lines[0] == f"#{packet['id']} 草稿 · 小美 · 群里「老板拉的群」"
    assert lines[1:3] == ["（发在老板拉的群里，不是她的私聊：老板和群里的人都看得到）", LINE_ON]
    off = Rig(clock, tmp_path / "off", hours=0, prm_wechat_review="on")
    try:
        other = off.drafted()
        off.round()
        assert off.notice(other["id"])[2] == LINE_OFF
    finally:
        off.stop()
    named = Rig(clock, tmp_path / "named", prm_wechat_review="on")
    try:
        named.backend.names[GROUP] = GROUP_TITLE
        third = named.drafted()
        named.round()
        assert LINE_ON not in named.notice(third["id"]) and LINE_OFF not in named.notice(third["id"])
    finally:
        named.stop()


def test_the_edit_question_says_so_too(review):
    packet = review.drafted()
    review.round()
    head = review.notice(packet["id"])[0]
    asked = review.answer("这个下周才有货哦", quote=head)
    assert asked.split("\n")[:2] == [f"#{packet['id']} 改成：『这个下周才有货哦』", LINE_ON]


def test_a_1_in_wechat_waits_and_a_2_quoting_the_notice_drops_it(review):
    packet = review.drafted()
    review.round()
    head = review.notice(packet["id"])[0]
    assert review.answer("1", quote=head).startswith(f"#{packet['id']} 已批准，正在发给")
    review.round()
    assert name_waiting(review.packet(packet["id"])) and review.into_group() == []
    review.round()
    assert review.admin_lines()[-1] == NAME_WAIT_TOLD.format(number=packet["id"], hours=HOURS)
    assert review.answer("1", quote=head) == (f"#{packet['id']} 已经批准了，在等群名：群一有名字就自动发出去；"
                                              f"不要了回 2（或者「不发 {packet['id']}」）")
    assert review.answer("2", quote=head) == f"#{packet['id']} 不发了（她再发消息时会有新的草稿）"
    assert review.packet(packet["id"])["status"] == "dropped"
    review.backend.names[GROUP] = GROUP_TITLE
    review.round()
    assert review.into_group() == []


def test_the_admins_own_words_wait_and_go_out_once_the_group_is_named(review):
    packet = review.drafted()
    review.round()
    head = review.notice(packet["id"])[0]
    assert review.answer("改 有的有的，下午就给您寄", quote=head).startswith(f"#{packet['id']} 按你改的批准了")
    review.round()
    waits = review.packet(packet["id"])
    assert name_waiting(waits) and waits["final_text"] == "有的有的，下午就给您寄" and review.into_group() == []
    review.backend.names[GROUP] = GROUP_TITLE
    review.round()
    assert review.packet(packet["id"])["status"] == "sent" and review.into_group() == ["有的有的，下午就给您寄"]


def test_bu_fa_n_drops_a_waiting_draft_and_the_deadline_is_told_as_today(review):
    first = review.drafted()
    review.round()
    head = review.notice(first["id"])[0]
    review.answer("1", quote=head)
    review.round()
    assert review.answer(f"不发 {first['id']}") == f"#{first['id']} 不发了（她再发消息时会有新的草稿）"
    assert review.packet(first["id"])["status"] == "dropped"
    review.later(30)
    second = review.drafted(said="那明天呢", reply="明天一早给您寄出～")
    review.round()
    review.answer("1", quote=review.notice(second["id"])[0])
    review.round()
    review.later(HOURS * 3600 + 1)
    review.round()
    review.round()
    assert review.packet(second["id"])["status"] == "failed"
    assert review.admin_lines()[-2:] == [NAME_WAIT_TOLD.format(number=second["id"], hours=HOURS),
                                         f"#{second['id']} 没发出去：{wcdb_backend.GROUP_NO_NAME}；需要的话请在微信里手动发给 小美"]


# ── end to end: the real WCDB backend (tests/test_boss_groups_e2e.py's world) ─

def test_end_to_end_the_real_backend_tells_once_waits_and_types_into_the_group_once_it_is_named(tmp_path, monkeypatch):
    """The REAL WcdbBackend over the fake WeChat 4 database, the router, the relay, PrmService and the console's API,
    as Bot.run wires them (test_boss_groups_e2e's ``World``): the boss's group has no name (read under its id); the
    admin's chat hears it once; a draft approved in the console types nothing anywhere until the boss names the
    group, then it goes into the group by that name, once."""
    import test_boss_groups_e2e as e2e
    from router_support import ADMIN as ADMIN_E2E

    monkeypatch.chdir(tmp_path)
    monkeypatch.setattr(wcdb_backend, "VERIFY_PAUSE_SEC", 0)
    monkeypatch.setattr(wcdb_backend, "SESSION_REFRESH_SEC", 0)               # (a group's name is asked for each poll)
    world = e2e.World(tmp_path)
    try:
        world.db.names[ADMIN_E2E] = "管理员测试"                               # (the admin's chat, found by its name:
        (tmp_path / "data").mkdir(exist_ok=True)                              # the private chats WeChat listed)
        (tmp_path / "data" / "private_chat_names.json").write_text(json.dumps({ADMIN_E2E: "管理员测试"}),
                                                                    encoding="utf-8")
        run = world.run(prm_group_name_wait_hours=HOURS)
        assert run.prm.boss_groups.scan() == 0
        e2e.boss_makes(world, name="")
        run.poll()
        assert run.scan() == 1
        run.poll()
        assert run.backend._chat_names[e2e.GROUP] == e2e.GROUP and run.backend.group_name(e2e.GROUP) == ""
        world.clock.now += 5
        world.db.line(e2e.GROUP, e2e.HER, "在吗", world.clock.now)
        run.poll()
        _, packet = e2e.mac_writes(run, "在的～")
        assert e2e.approve(packet["id"])["ok"] is True
        run.tick()
        run.tick()
        assert name_waiting(world.prm_store.packet(packet["id"]))
        to_admin = [text for name, text in world.window.typed if name == "管理员测试"]
        assert [t.split("\n")[0] for t in to_admin] == ["老板拉的群（群里有：老板、小美）还没有群名",
                                                        f"#{packet['id']} 先不发：这个群还没有群名，机器人在微信里找不到它。"
                                                        f"给群起名以后这条会自动发出去（{HOURS} 小时内）；等不及就手动发"]
        assert [n for n, _ in world.window.typed if n != "管理员测试"] == []    # (nothing typed for the group)
        world.db.names[e2e.GROUP] = e2e.GROUP_NAME                            # the boss names it
        run.poll()
        assert run.backend.group_name(e2e.GROUP) == e2e.GROUP_NAME
        run.tick()
        run.tick()
        assert world.prm_store.packet(packet["id"])["status"] == "sent"
        assert [(n, t) for n, t in world.window.typed if n != "管理员测试"] == [(e2e.GROUP_NAME, "在的～")]
    finally:
        world.stop()
