"""新群自动起名 (PRM_GROUP_AUTO_NAME / PRM_GROUP_NAME_TEMPLATE, 2026-12-03; src/prm/group_auto_name.py, BossGroups
``_noname_notices`` / ``_auto_named``, PrmService ``_noname_notice``).

The shop owner, 2026-12-03: 「这个取名能不能自动取名？不然每拉一个新群，我都要手动改一个名字」.  With the switch on, a group
the bot drafts in that WeChat gives no name is named by the bot through the WeChat window (the backend's ``name_group``:
tests/test_chat_chores.py has the window), the name read back from WeChat's database: only then the admin's chat hears
「已给新群起名「…」」 (and never 「…还没有群名」); one try a group a day; WeChat refusing (the window says so, or the database
never shows the name): the admin's line about a group with no name, as before, word for word.  Off: the backend never
asked, every line as before.  test_prm_group_noname's rig (the relay and PRM on database files, a 老板拉的群 with no name
taken over); every name, id and sentence is made up."""

import json
import time

import pytest

from test_prm_group_noname import (AFTER_ON, BRAND, GROUP, GROUP_TITLE, NONAME_LINE, NAMED_LINE, Named, Rig)

from src.prm import group_auto_name as gan
from src.prm.group_auto_name import GroupAutoName, clean_call, title_for

AUTONAMED_LINE = f"已给新群起名「{GROUP_TITLE}」（老板拉的群，群里有：老板、小美）：草稿可以发进去了"


class Naming(Named):
    """The backend with ``name_group``: each call written down; ``answer`` what the window chore says, ``takes``
    whether WeChat's database then has the name (``names``)."""

    def __init__(self, answer=None, takes=True, **kw):
        super().__init__(**kw)
        self.answer = answer or {"ok": True, "reason": "typed"}
        self.takes = takes
        self.named: list = []

    def name_group(self, chat, name, dry_run=False):
        self.named.append((chat, name, dry_run))
        if self.answer.get("ok") and self.takes:
            self.names[chat] = name
        return dict(self.answer)


@pytest.fixture
def clock():
    from test_prm import Clock
    return Clock(time.mktime((2026, 12, 3, 10, 5, 0, 0, 0, -1)))


def rig_with(clock, tmp_path, backend, on=True, **more):
    return Rig(clock, tmp_path, backend=backend, prm_group_auto_name="on" if on else "off", **more)


# ── the name ─────────────────────────────────────────────────────────────────────────────────────────────────────

def test_her_name_is_cleaned_of_numbers_ids_and_a_platform_prefix():
    assert clean_call("抖音-小美") == "小美"
    assert clean_call("小美 13800001234") == "小美"
    assert clean_call("小美〈手机1〉") == "小美"
    assert clean_call("小美 wxid_abc123def") == "小美"
    assert clean_call("小美abc123456") == "小美"
    assert clean_call("小美123456") == "小美"
    assert clean_call(" 小美​穿搭 ") == "小美穿搭"
    assert clean_call("Lucy 2号") == "Lucy 2号"
    assert clean_call("13800001234") == ""


def test_the_template_is_filled_and_cut_to_16_characters():
    assert title_for("", BRAND, "小美") == "测试帽子&小美"
    assert title_for("{品牌}&{称呼}", "", "小美") == ""          # (no brand: the name would be her chat's: review #11)
    assert title_for("{称呼}", BRAND, "小美") == ""              # (her chat's name again)
    assert title_for("&{称呼}", BRAND, "小美") == ""             # (the marks dropped: her chat's name again)
    assert title_for("{称呼}合作群", BRAND, "小美") == "小美合作群"
    assert len(title_for("", BRAND, "一个非常非常长的达人名字啊啊啊")) == gan.NAME_MAX
    assert title_for("", BRAND, "一个非常非常长的达人名字啊啊啊") == "测试帽子&一个非常非常长的达人名"
    assert title_for("", "十五个字的品牌名十五个字的品牌", "小美") == ""         # (no room for her name)
    assert title_for("", BRAND, "13800001234") == ""                           # (nothing of her name left)
    assert title_for("{品牌}", BRAND, "小美") == ""


# ── PRM ──────────────────────────────────────────────────────────────────────────────────────────────────────────

def test_on_a_group_with_no_name_is_named_read_back_and_the_admin_hears_one_line(clock, tmp_path):
    backend = Naming()
    r = rig_with(clock, tmp_path, backend)
    try:
        r.round()
        assert backend.named == [(GROUP, GROUP_TITLE, False)]
        assert r.admin_lines() == []                                       # (the name waits to be read back)
        r.later()
        r.round()
        assert r.admin_lines() == [AUTONAMED_LINE]
        for _ in range(3):
            r.later()
            r.round()
        assert r.admin_lines() == [AUTONAMED_LINE]                         # (never 「还没有群名」 nor 「有名字了」)
        assert backend.named == [(GROUP, GROUP_TITLE, False)]
        assert json.loads(r.prm.store.meta_value(gan.STATE))[GROUP]["state"] == gan.NAMED
    finally:
        r.stop()


def test_on_a_draft_approved_while_it_waited_for_the_name_goes_in_after_the_bot_named_the_group(clock, tmp_path):
    backend = Naming()
    r = rig_with(clock, tmp_path, backend)
    try:
        packet = r.drafted()
        assert r.prm.decide(packet["id"], "send")["ok"] is True
        r.round()
        r.later()
        r.round()
        assert r.into_group() and r.packet(packet["id"])["status"] == "sent"
    finally:
        r.stop()


def test_wechat_refusing_leaves_the_admins_line_as_it_was_and_tries_again_the_next_day(clock, tmp_path):
    backend = Naming(answer={"ok": False, "reason": "refused"})
    r = rig_with(clock, tmp_path, backend)
    try:
        r.round()
        assert r.admin_lines() == [NONAME_LINE.format(after=AFTER_ON)]   # (word for word as before)
        for _ in range(3):
            r.later()
            r.round()
        assert len(backend.named) == 1                                     # (once a day)
        clock.now += 86400
        backend.answer = {"ok": True, "reason": "typed"}
        r.round()
        assert len(backend.named) == 2
        r.later()
        r.round()
        assert r.admin_lines() == [NONAME_LINE.format(after=AFTER_ON), AUTONAMED_LINE]
        r.later()
        r.round()
        assert NAMED_LINE not in r.admin_lines()
    finally:
        r.stop()


def test_a_name_typed_that_never_shows_in_the_database_is_a_refusal(clock, tmp_path):
    backend = Naming(takes=False)
    r = rig_with(clock, tmp_path, backend)
    try:
        r.round()
        assert r.admin_lines() == []
        for _ in range(gan.READ_BACK_SEC // 60 + 1):
            r.later()
            r.round()
        assert r.admin_lines() == [NONAME_LINE.format(after=AFTER_ON)]
        assert json.loads(r.prm.store.meta_value(gan.STATE))[GROUP]["state"] == gan.FAILED
        assert len(backend.named) == 1
    finally:
        r.stop()


def test_a_name_given_by_a_person_meanwhile_is_not_the_bots(clock, tmp_path):
    backend = Naming(takes=False)
    r = rig_with(clock, tmp_path, backend)
    try:
        r.round()
        backend.names[GROUP] = "老板起的名字"
        r.later()
        r.round()
        assert r.admin_lines() == []                                       # (never told it had none: nothing to say)
        assert json.loads(r.prm.store.meta_value(gan.STATE))[GROUP]["state"] == gan.FAILED
    finally:
        r.stop()


def test_a_try_is_kept_across_a_restart(clock, tmp_path):
    backend = Naming(answer={"ok": False, "reason": "refused"})
    r = rig_with(clock, tmp_path, backend)
    try:
        r.round()
        clock.now += 600
        r.restart()
        r.backend.named = backend.named
        r.backend.answer = backend.answer
        r.later()
        r.round()
        assert len(backend.named) == 1
    finally:
        r.stop()


def test_a_try_that_clicked_nothing_is_made_once_more_after_a_restart(clock, tmp_path):
    """Real PC 2026-12-05: the bot's first own tries clicked nothing (``click_no_effect``, ``list_did_not_move``); the
    fix came with an update and a restart the same day: tried once more then, and not again that day."""
    backend = Naming(answer={"ok": False, "reason": "click_no_effect"})
    r = rig_with(clock, tmp_path, backend)
    try:
        r.round()
        r.later()
        r.round()
        assert len(backend.named) == 1                                      # (once a day while the bot runs)
        clock.now += 600
        r.restart()
        r.backend.named = backend.named
        r.backend.answer = backend.answer
        r.round()
        assert len(backend.named) == 2                                      # (after the restart: once more)
        r.later()
        r.round()
        assert len(backend.named) == 2
        entry = json.loads(r.prm.store.meta_value(gan.STATE))[GROUP]
        assert (entry["tries"], entry["missed"]) == (0, True)
    finally:
        r.stop()


def test_a_group_with_a_name_is_never_renamed(clock, tmp_path):
    backend = Naming()
    backend.names[GROUP] = "已有的群名"
    r = rig_with(clock, tmp_path, backend)
    try:
        for _ in range(3):
            r.round()
            r.later()
        assert backend.named == [] and r.admin_lines() == []
    finally:
        r.stop()


def test_off_the_backend_is_never_asked_and_the_lines_are_as_before(clock, tmp_path):
    backend = Naming()
    r = rig_with(clock, tmp_path, backend, on=False)
    try:
        r.round()
        r.later()
        r.round()
        assert backend.named == [] and r.admin_lines() == [NONAME_LINE.format(after=AFTER_ON)]
        assert r.prm.store.meta_value(gan.STATE) is None
        assert r.prm.boss_groups.auto_name.on is False
    finally:
        r.stop()


def test_a_backend_without_name_group_or_the_macs_edge_side_does_nothing(clock, tmp_path):
    r = rig_with(clock, tmp_path, Named())
    try:
        r.round()
        assert r.admin_lines() == [NONAME_LINE.format(after=AFTER_ON)]
    finally:
        r.stop()
    from types import SimpleNamespace
    assert gan.switch_on(SimpleNamespace(prm_group_auto_name="on", wechat_backend="edge")) is False
    assert gan.switch_on(SimpleNamespace(prm_group_auto_name="on", wechat_backend="wcdb")) is True
    assert gan.switch_on(SimpleNamespace()) is False


def test_the_log_has_no_name(clock, tmp_path, caplog):
    import logging
    caplog.set_level(logging.INFO)
    backend = Naming()
    r = rig_with(clock, tmp_path, backend)
    try:
        r.round()
        r.later()
        r.round()
    finally:
        r.stop()
    said = " ".join(rec.getMessage() for rec in caplog.records if "自动起名" in rec.getMessage())
    assert GROUP[:8] in said and GROUP_TITLE not in said and "小美" not in said


def test_the_try_writes_today_down_before_the_window_is_touched(tmp_path):
    from src.prm.store import PrmStore
    from types import SimpleNamespace
    store = PrmStore(":memory:")
    seen = []

    class Backend:
        def name_group(self, chat, name, dry_run=False):
            seen.append(json.loads(store.meta_value(gan.STATE))[chat]["state"])
            raise RuntimeError("the window broke")

    namer = GroupAutoName(store, SimpleNamespace(prm_group_auto_name="on", prm_friend_add_brand=BRAND),
                          lambda: Backend(), clock=lambda: 1_764_720_000.0)
    assert namer.try_name(GROUP, "小美") == gan.FAILED
    assert seen == [gan.FAILED]
    assert namer.try_name(GROUP, "小美") == ""                               # (today's try is made)
    assert namer.try_name("wxid_her01", "小美") == ""                         # (not a group)


def test_a_group_is_never_named_while_bossgroups_lock_is_held(clock, tmp_path):
    """(review 2026-12-03) The window is never driven under BossGroups' lock: asked under it, nothing is tried or written
    down; the next round (outside it) names the group."""
    backend = Naming()
    r = rig_with(clock, tmp_path, backend)
    try:
        groups = r.prm.boss_groups
        held = []
        real = backend.name_group
        backend.name_group = lambda chat, name, dry_run=False: held.append(groups.lock_held()) or real(chat, name)
        with groups._lock:
            assert groups.auto_name.try_name(GROUP, "小美") == ""
        assert backend.named == [] and r.prm.store.meta_value(gan.STATE) is None
        r.round()
        assert held == [False] and len(backend.named) == 1
    finally:
        r.stop()


def test_a_group_wechat_keeps_refusing_is_tried_on_two_days_and_then_left_to_a_person(clock, tmp_path):
    """Review 2026-12-03 #11: no daily tries for ever (only the owner may rename: it never works)."""
    backend = Naming(answer={"ok": False, "reason": "refused"})
    r = rig_with(clock, tmp_path, backend)
    try:
        for _ in range(4):
            r.round()
            clock.now += 86400
        assert len(backend.named) == gan.TRIES_MAX
        assert r.admin_lines() == [NONAME_LINE.format(after=AFTER_ON)]      # (the admin's line, once, as before)
        assert json.loads(r.prm.store.meta_value(gan.STATE))[GROUP]["tries"] == gan.TRIES_MAX
    finally:
        r.stop()


def test_without_a_brand_the_group_is_not_named(clock, tmp_path):
    """Review 2026-12-03 #11: 「&小美」 → 「小美」 would be her private chat's name (a send would find two chats)."""
    backend = Naming()
    r = Rig(clock, tmp_path, backend=backend, prm_group_auto_name="on")
    try:
        r.cfg.prm_friend_add_brand = ""
        r.prm.boss_groups.auto_name._brand = ""
        r.round()
        assert backend.named == []
        assert r.admin_lines() and r.admin_lines()[0].startswith("老板拉的群（群里有：老板、小美）还没有群名")
    finally:
        r.stop()


def test_a_day_the_window_did_not_find_the_groups_row_is_no_try(clock, tmp_path):
    """Real PC 2026-12-04: the group was not on the session list's first screen (``not_listed``; too far down:
    ``too_far``): nothing was clicked, so it is tried again the next day without using up one of the TRIES_MAX."""
    backend = Naming(answer={"ok": False, "reason": "not_listed"})
    r = rig_with(clock, tmp_path, backend)
    try:
        for reason in ("not_listed", "too_far", "list_did_not_move", "refused", "refused", "refused"):
            backend.answer = {"ok": False, "reason": reason}
            r.round()
            r.later()
            r.round()                                                       # (once a day all the same)
            clock.now += 86400
        assert [n[0] for n in backend.named] == [GROUP] * (3 + gan.TRIES_MAX)
        assert json.loads(r.prm.store.meta_value(gan.STATE))[GROUP]["tries"] == gan.TRIES_MAX
        assert r.admin_lines() == [NONAME_LINE.format(after=AFTER_ON)]      # (the admin's line, once, as before)
    finally:
        r.stop()
    # (PC try 4: a click with no effect, a point another window covered: nothing changed either)
    assert {"click_no_effect", "not_in_front", "off_screen"} <= set(gan.NOT_A_TRY)
