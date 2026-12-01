"""到样跟进名单 (PRM_FOLLOWUP_DAILY, 2026-12-01; src/prm/followup_daily.py).

The owner (2026-11-28): 「每天早上在微信里给你到样跟进名单（没说收到、没开播），附起草好的话。」  The boss (2026-11-24):
every creator who got samples is followed up; 45 days without going live, the samples come back.  With the switch on,
once a day at PRM_FOLLOWUP_DAILY_AT the admin's own chat gets one list of the creators holding samples who went quiet,
each with a drafted line; 「跟进 1 3」 sends those lines through the normal send path, 「跟进 2 改 …」 the admin's own
words, 「跟进 2 不用」 lists her no more for those samples.  Nothing goes to a creator by itself.  Off: as before.

The relay and the PRM service are real (test_prm's Bot: a fake WeChat records every message the bot sends); the
samples are put on the deals the console's way (``deals.add_shipment`` / ``set_shipment_status``), or by the real
聚水潭 sync (test_prm_sample_sync, test_prm_hand_samples); the routes are test_prm_wechat_review's Desk; a group is
test_group_link's.  A fake clock.  Every name, id, waybill and line is made up.
"""

import json
import time
from types import SimpleNamespace as NS

import pytest

from test_prm import ADMIN, CREATOR, Bot, Clock, draft
from test_prm_hand_samples import ours
from test_prm_sample_sync import info, made, round_says, shipping_notices, syncing

from platform_fakes import JST_ORDER
from src.admin import AdminCommandHandler
from src.prm import deals
from src.prm import followup_daily as fd
from src.prm.service import SETTLE_SEC, PrmService
from src.prm.store import APPROVED, NOTHING_SENT, PENDING, SENT

DAY = 86400
OTHER = "wxid_creator02"


def at(hour, minute=0, day=2):
    """A time of day on this machine's clock (the list goes by local time), 2026-12-<day>."""
    return time.mktime((2026, 12, day, hour, minute, 0, 0, 0, -1))


T = at(9, 30)                   # the list's time, the default PRM_FOLLOWUP_DAILY_AT


@pytest.fixture
def clock():
    return Clock(at(8, 0))


def make(clock, tmp_path, on=True, **prm):
    return Bot(clock, tmp_path, **({"prm_followup_daily": "on"} if on else {}), **prm)


@pytest.fixture
def bot(clock, tmp_path):
    b = make(clock, tmp_path)
    yield b
    stop(b)


def stop(b):
    b.prm.stop()
    b.relay.stop()


def restart(b):
    """The bot restarted: a new PRM service on the same prm.db and relay database."""
    b.prm.stop()
    b.prm = PrmService(b.prm._config, b.relay, store=b.prm.store, clock=b.clock, send=b._send, send_file=b._send_file)
    return b


def holder(b, wxid=CREATOR, name="小美", *, sent=7.0, signed=4.0, wrote=8.0, waybill="SF1000000001", base=T):
    """She is registered and holds samples: they went out ``sent`` days before ``base`` (the waybill typed into her deal
    the console's way), a person marked them 已签收 ``signed`` days before (None: no signed state), her last line
    ``wrote`` days before (None: she never wrote).  Her deal."""
    store = b.prm.store
    if store.party_by_wxid(wxid, include_inactive=True) is None:
        b.prm.register(wxid, name, "测试达人")
    party = store.party_by_wxid(wxid, include_inactive=True)
    deal = store.deal_of(party["id"], base)
    deals.add_shipment(store, deal["id"], "顺丰", waybill, now=base - sent * DAY, actor="system", review=True,
                       notice=False)
    if signed is not None:
        deals.set_shipment_status(store, deal["id"], "delivered", now=base - signed * DAY)
    if wrote is not None:
        store.update_deal(deal["id"], base, last_message_at=base - wrote * DAY)
    return store.deal(deal["id"])


def morning(b, when=T):
    """The sender thread's round at ``when``."""
    b.clock.now = when
    b.prm.tick()


def lists(b):
    """The lists the admin's chat got."""
    return [t for c, t in b.texts if c == ADMIN and t.startswith("到样跟进 ")]


def say(b, text, **msg):
    """The admin types ``text`` in the admin's own chat (``msg``: more of the message): the answer, or None when it is no
    「跟进」 command."""
    command = b.prm.followup_daily.admin_command(text, b.msg(text, chat=ADMIN, **msg))
    return command() if command is not None else None


def sent_to(b, chat=CREATOR):
    return [t for c, t in b.texts if c == chat]


def foot(some="1 2", which="两句", one=2):
    return f"回「跟进 {some}」发这{which}｜「跟进 {one} 改 <你的话>」发你写的｜「跟进 {one} 不用」这批不再列｜不回就不发"


# ── the settings and the words ────────────────────────────────────────────

def test_the_settings_as_used():
    assert fd.switch_on(NS(prm_followup_daily="on")) and not fd.switch_on(NS())
    assert not fd.switch_on(NS(prm_followup_daily="on", wechat_backend="edge"))
    assert fd.at_of(NS()) == 9 * 60 + 30 == fd.at_of(NS(prm_followup_daily_at="nonsense"))
    assert fd.at_of(NS(prm_followup_daily_at="07:05")) == 7 * 60 + 5
    assert [fd.at_minutes(t) for t in ("05:00", "11:59", "04:59", "12:00", "9:30", "09:60", "24:00", "")] == [
        300, 719, None, None, 570, None, None, None]


@pytest.mark.parametrize("text, want", [
    ("跟进 1 3", ("send", [1, 3], "")), ("跟进1、3", ("send", [1, 3], "")), ("跟进 １ ３。", ("send", [1, 3], "")),
    ("跟进 3 1 3", ("send", [3, 1], "")), ("跟进 2 改 老师，样品还合适吗", ("edit", [2], "老师，样品还合适吗")),
    ("跟进 2 改成：老师好", ("edit", [2], "老师好")), ("跟进 2 改", ("edit", [2], "")),
    ("跟进 2 4 不用", ("mute", [2, 4], "")), ("跟进", ("show", [], "")), ("跟进！", ("show", [], "")),
])
def test_what_is_a_command(text, want):
    parsed = fd.parse(text)
    assert (parsed["kind"], parsed["numbers"], parsed["words"]) == want and not parsed["more"]


@pytest.mark.parametrize("text", ["跟进一下小美", "跟进 1 3？", "跟进 1…", "跟进 1.", "跟进了吗", "跟进 小美", "要跟进 1",
                                  "跟进 1 3 吧", "1 3", ""])
def test_what_is_no_command(text):
    assert fd.parse(text) is None


def test_more_lines_are_refused_whole():
    assert fd.parse("跟进 1\n跟进 2")["more"] and not fd.parse("跟进 1\n")["more"]


def test_the_drafted_lines_follow_the_wording_rules():
    for line in fd.LINES.values():
        assert line.startswith("老师，") and len(line) <= 20
        assert not any(w in line for w in ("！", "!", "库存", "没货", "佣金", "%", "重拍", "重新拍", "再发", "补图",
                                           "清楚", "你"))
        assert line.count("吗") + line.count("？") <= 1
        assert all(ord(ch) < 0x2600 or 0x4E00 <= ord(ch) <= 0x9FFF or ch in "，" for ch in line)   # (no emoji)
    assert fd.LINES[fd.NOT_CONFIRMED] != fd.LINES[fd.AFTER_HELLO]


# ── the switch off: as before ─────────────────────────────────────────────

def test_off_nothing_is_built_kept_or_answered(clock, tmp_path):
    b = make(clock, tmp_path, on=False)
    try:
        holder(b)
        morning(b)
        morning(b, at(10, 0))
        assert b.texts == [] and b.prm.store.meta_value(fd.STATE) is None
        assert b.prm.followup_daily.admin_command("跟进 1", b.msg("跟进 1", chat=ADMIN)) is None
        handler = AdminCommandHandler()                 # (src/bot.py hands nothing over while it is off)
        assert handler.handle("跟进 1") is None and not handler.is_command("跟进 1")
        b.prm.followup_daily.hand_signed("YP0000000001", {"deal_id": 1}, {"signed_at": clock.now}, clock.now)
        assert b.prm.store.meta_value(fd.STATE) is None
    finally:
        stop(b)


# ── the list ──────────────────────────────────────────────────────────────

def test_the_morning_list_word_for_word_once_a_day(bot):
    holder(bot)                                                            # 没说收到
    holder(bot, OTHER, "小红", sent=50, signed=46, wrote=40, waybill="ZT1000000002")   # 到 45 天
    holder(bot, "wxid_creator03", "小兰", sent=7, signed=4, wrote=1, waybill="YT1000000003")   # wrote yesterday: not
    morning(bot, at(9, 29))
    assert lists(bot) == []
    morning(bot)
    assert lists(bot) == ["\n".join([
        "到样跟进 12-02（2 位）",
        "1. 小红 · 签收 46 天，到 45 天了：提议退样",
        "   「老师，样品要寄回啦，麻烦顺丰到付寄回」",
        "2. 小美 · 签收 4 天，没说收到",
        "   「老师，样品您收到了吗」",
        foot()])]
    assert "\n\n" not in lists(bot)[0]                    # (single line breaks: nothing on the way splits it)
    assert sent_to(bot) == [] and sent_to(bot, OTHER) == []                # nothing to her by itself
    morning(bot, at(11, 0))
    restart(bot)
    morning(bot, at(11, 30))
    assert len(lists(bot)) == 1                                            # once a day, a restart too


def test_a_bot_off_at_the_time_lists_once_that_morning_never_after_noon(clock, tmp_path):
    b = make(clock, tmp_path)
    try:
        holder(b)
        morning(b, at(10, 15))                                             # (first round of the day after its start)
        assert len(lists(b)) == 1
    finally:
        stop(b)
    b = make(Clock(at(12, 0)), tmp_path)
    try:
        holder(b)
        morning(b, at(12, 0))
        morning(b, at(18, 0))
        assert lists(b) == []
        morning(b, at(9, 30, day=3))                                       # the next morning
        assert len(lists(b)) == 1 and "签收 5 天" in lists(b)[0]
    finally:
        stop(b)


def test_the_time_follows_the_setting(clock, tmp_path):
    b = make(clock, tmp_path, prm_followup_daily_at="08:15")
    try:
        holder(b)
        morning(b, at(8, 14))
        assert lists(b) == []
        morning(b, at(8, 15))
        assert len(lists(b)) == 1
    finally:
        stop(b)


@pytest.mark.parametrize("kept, label, line", [
    (dict(sent=7, signed=4, wrote=8), "签收 4 天，没说收到", fd.LINES[fd.NOT_CONFIRMED]),
    (dict(sent=6, signed=None, wrote=8), "寄出 6 天，没有签收信息，没说收到", fd.LINES[fd.NOT_CONFIRMED]),
    (dict(sent=7, signed=4, wrote=None), "签收 4 天，没说收到", fd.LINES[fd.NOT_CONFIRMED]),
    (dict(sent=12, signed=10, wrote=6), "签收 10 天，她 6 天没下文", fd.LINES[fd.QUIET]),
    (dict(sent=12, signed=None, wrote=6), "寄出 12 天，没有签收信息，她 6 天没下文", fd.LINES[fd.QUIET]),
    (dict(sent=40, signed=37, wrote=20), "签收 37 天，快到 45 天", fd.LINES[fd.NEAR]),
    (dict(sent=40, signed=37, wrote=None), "签收 37 天，快到 45 天", fd.LINES[fd.NEAR]),
    (dict(sent=50, signed=46, wrote=30), "签收 46 天，到 45 天了：提议退样", fd.LINES[fd.DUE]),
    (dict(sent=50, signed=None, wrote=30), "寄出 50 天，没有签收信息，按估的签收 47 天，到 45 天了：提议退样",
     fd.LINES[fd.DUE]),
])
def test_each_state_its_label_and_its_line(bot, kept, label, line):
    holder(bot, **kept)
    morning(bot)
    assert lists(bot) == ["\n".join(["到样跟进 12-02（1 位）", f"1. 小美 · {label}", f"   「{line}」",
                                     foot("1", "句", 1)])]


@pytest.mark.parametrize("kept", [
    dict(sent=4, signed=2, wrote=8),          # signed 2 days ago: too early (SIGNED_DAYS 3)
    dict(sent=4, signed=None, wrote=8),       # out 4 days, no signed state: not arrived yet (SHIPPED_DAYS 5)
    dict(sent=12, signed=10, wrote=1.5),      # her side wrote in the last 48 hours
    dict(sent=12, signed=10, wrote=4),        # she wrote after they arrived, quiet only 4 days (QUIET_DAYS 5)
    dict(sent=95, signed=91, wrote=60),       # a batch older than LIST_MAX_DAYS
])
def test_who_is_not_listed_yet_or_any_more(bot, kept):
    holder(bot, **kept)
    morning(bot)
    assert lists(bot) == []


def test_the_newest_batch_counts_and_an_earlier_signature_is_not_hers(bot):
    deal = holder(bot, sent=40, signed=37, wrote=20)
    deals.add_shipment(bot.prm.store, deal["id"], "顺丰", "SF1000000009", now=T - 6 * DAY, actor="system", review=True,
                       notice=False)                     # (加寄: the second batch went out 6 days ago, no signature yet)
    morning(bot)
    assert "1. 小美 · 寄出 6 天，没有签收信息，没说收到" in lists(bot)[0]


def test_her_line_just_before_a_person_marked_the_signature_counts(bot):
    # (a person marks 已签收 right after she says 「收到啦」: no 「样品您收到了吗」 for her; 5 days quiet: 没下文)
    holder(bot, sent=9, signed=6, wrote=6.05)
    morning(bot)
    assert "1. 小美 · 签收 6 天，她 6 天没下文" in lists(bot)[0]
    holder(bot, OTHER, "小红", sent=9, signed=None, wrote=7.5, waybill="ZT1000000002")   # (no signed state: a day after)
    morning(bot, at(9, 30, day=3))
    assert "1. 小红 · 寄出 10 天，没有签收信息，她 8 天没下文" in lists(bot)[1]


def test_after_the_signed_hello_went_the_line_is_another(bot):
    deal = holder(bot)
    store = bot.prm.store
    store.add_packet(deal_id=deal["id"], party_id=deal["party_id"], job_id=None, chat_id=CREATOR, kind="greeting",
                     text="老师您好～样品显示已经签收啦，拿到了吗？戴着还合适吗？", attachments=[], intent="", slots={},
                     stage_proposal="", needs_attention=False, reason="", status=SENT, decided_at=T - 3 * DAY,
                     meta={"signed": "YP0000000001"}, now=T - 3 * DAY)
    morning(bot)
    assert f"   「{fd.LINES[fd.AFTER_HELLO]}」" in lists(bot)[0].split("\n")


def test_two_lines_of_ours_since_hers_unanswered_are_said(bot):
    deal = holder(bot, sent=12, signed=10, wrote=11.5)
    store = bot.prm.store
    store.add_event(deal["id"], deal["party_id"], "operator_message", {"text": "老师样品寄出啦", "at": T - 9 * DAY},
                    actor="operator", now=T - 9 * DAY)
    store.add_event(deal["id"], deal["party_id"], "holding_reply", {"text": "收到", "packet": 1}, actor="system",
                    now=T - 8 * DAY)
    morning(bot)
    assert "1. 小美 · 签收 10 天，没说收到（我们连发 2 条她没回）" in lists(bot)[0]


def platform_packet(b, deal, tool, status=SENT, at=None, outcome_quiet=False, **kw):
    """A packet of hers drafted 2 days before the list (``at``): a platform action verified and its reply sent, say;
    ``outcome_quiet``: verified with its reply emptied (nothing went to her, 2026-11-28)."""
    number = b.prm.store.add_packet(deal_id=deal["id"], party_id=deal["party_id"], job_id=None, chat_id=CREATOR,
                                  kind="other", text="好的", attachments=kw.pop("attachments", []), intent="", slots={},
                                  stage_proposal="", needs_attention=False, reason="", status=status,
                                  decided_at=at or T - 2 * DAY, tool=tool, now=at or T - 2 * DAY, **kw)
    if outcome_quiet:
        b.prm.store.set_outcome(number, NOTHING_SENT)
    return number


@pytest.mark.parametrize("sign", ["link", "plan", "cards", "slot"])
@pytest.mark.parametrize("kept", [dict(sent=12, signed=10, wrote=6), dict(sent=40, signed=37, wrote=20),
                                  dict(sent=50, signed=46, wrote=30)])
def test_a_sign_of_selling_keeps_her_off_the_list(bot, kept, sign):
    deal = holder(bot, **kept)
    if sign == "link":
        platform_packet(bot, deal, "dy.channel_goods")
    elif sign == "plan":
        platform_packet(bot, deal, "xhs.direct_plan", outcome_quiet=True)
    elif sign == "cards":
        platform_packet(bot, deal, "message.send", attachments=[{"name": "手卡_01_贝雷帽.png", "path": "x"}])
    else:
        bot.prm.store.update_deal(deal["id"], T, merge_slots={"直播时间": "12月5日晚上"})
    morning(bot)
    assert lists(bot) == []


def test_what_is_no_sign(bot):
    deal = holder(bot, sent=40, signed=37, wrote=20)
    platform_packet(bot, deal, "dy.designated_commission")                 # (our own step after a signature)
    platform_packet(bot, deal, "dy.channel_goods", status="failed")        # (not made)
    platform_packet(bot, deal, "xhs.direct_plan", at=T - 45 * DAY)         # (before this batch)
    bot.prm.store.update_deal(deal["id"], T, merge_slots={"直播时间": "还没定"})
    morning(bot)
    assert "签收 37 天，快到 45 天" in lists(bot)[0]


def test_samples_on_their_way_back_are_not_listed(bot):
    deal = holder(bot, sent=50, signed=46, wrote=30)
    platform_packet(bot, deal, "jst.return_order")
    morning(bot)
    assert lists(bot) == []


@pytest.mark.parametrize("case", ["pending", "drafting", "human", "paused", "stopped", "hold", "closed", "failed",
                                  "missed", "purged"])
def test_who_is_never_listed(bot, case):
    deal = holder(bot)
    store = bot.prm.store
    if case == "pending":
        store.add_packet(deal_id=deal["id"], party_id=deal["party_id"], job_id=None, chat_id=CREATOR, kind="faq",
                         text="好的", attachments=[], intent="", slots={}, stage_proposal="", needs_attention=False,
                         reason="", status=PENDING, now=T - DAY)
    elif case == "drafting":
        bot.relay.submit(CREATOR, CREATOR, "在吗", kind="prm", meta={"party_id": deal["party_id"]}, fresh=True)
    elif case in ("human", "paused"):
        store.update_deal(deal["id"], T, mode=case, mode_until=T + DAY if case == "human" else None)
    elif case == "stopped":
        store.update_party(deal["party_id"], active=False)
    elif case in ("hold", "closed"):
        store.update_deal(deal["id"], T, stage=case)
    elif case == "failed":                              # her lines in a draft not written: still owed an answer
        store.set_notice(deal["id"], "failed:7", "草稿没写成", T - DAY, lines="[12-01 10:00] 在吗")
    elif case == "missed":
        store.set_notice(deal["id"], "missed", "有 1 条消息没起草", T - DAY)
    else:
        store.update_deal(deal["id"], T, purged_at=T - DAY)
    morning(bot)
    assert lists(bot) == []


def test_an_open_round_of_the_owed_tell_keeps_her_off(clock, tmp_path):
    b = make(clock, tmp_path, prm_owed_tell="on")
    try:
        deal = holder(b)
        b.prm.owed_tell._promise(deal, CREATOR, "我问一下老板哈", T - 1800, who="hand")   # (told at T, still open)
        morning(b)
        assert lists(b) == []
    finally:
        stop(b)


def test_the_most_urgent_first_eight_at_most_the_rest_another_day(bot):
    kept = [("wxid_creator01", "甲", dict(sent=12, signed=10, wrote=6)),           # quiet 6
            ("wxid_creator02", "乙", dict(sent=12, signed=10, wrote=9)),           # quiet 9
            ("wxid_creator03", "丙", dict(sent=7, signed=4, wrote=8)),             # not confirmed 4
            ("wxid_creator04", "丁", dict(sent=20, signed=17, wrote=30)),          # not confirmed 17
            ("wxid_creator05", "戊", dict(sent=40, signed=36, wrote=20)),          # near 36
            ("wxid_creator06", "己", dict(sent=42, signed=39, wrote=20)),          # near 39
            ("wxid_creator07", "庚", dict(sent=50, signed=46, wrote=30)),          # due 46
            ("wxid_creator08", "辛", dict(sent=60, signed=55, wrote=30)),          # due 55
            ("wxid_creator09", "壬", dict(sent=8, signed=5, wrote=None)),          # not confirmed 5
            ("wxid_creator10", "癸", dict(sent=12, signed=10, wrote=7))]           # quiet 7
    for n, (wxid, name, days) in enumerate(kept):
        holder(bot, wxid, name, waybill=f"SF20000000{n:02d}", **days)
    morning(bot)
    rows = lists(bot)[0].split("\n")
    assert rows[0] == "到样跟进 12-02（8 位）"
    assert [r.split(" · ")[0] for r in rows[1:17:2]] == ["1. 辛", "2. 庚", "3. 己", "4. 戊", "5. 丁", "6. 壬", "7. 丙",
                                                          "8. 乙"]
    assert rows[17] == "另有 2 位明天再列" and rows[18] == foot()
    morning(bot, at(9, 30, day=3))                       # the next morning: the two not shown (the others: 3 days)
    rows = lists(bot)[1].split("\n")
    assert rows[0] == "到样跟进 12-03（2 位）" and [r.split(" · ")[0] for r in rows[1:5:2]] == ["1. 癸", "2. 甲"]


def test_shown_not_again_for_three_days_unless_her_state_changed(bot):
    holder(bot, sent=37, signed=34, wrote=40)            # 没说收到 today, 快到 45 天 tomorrow
    holder(bot, OTHER, "小红", waybill="ZT1000000002")    # 没说收到 every day
    morning(bot)
    assert "1. 小美 · 签收 34 天，没说收到" in lists(bot)[0] and "2. 小红" in lists(bot)[0]
    morning(bot, at(9, 30, day=3))
    assert lists(bot)[1].split("\n")[:2] == ["到样跟进 12-03（1 位）", "1. 小美 · 签收 35 天，快到 45 天"]
    morning(bot, at(9, 30, day=4))
    assert len(lists(bot)) == 2                          # nobody new
    morning(bot, at(9, 30, day=5))
    assert lists(bot)[2].split("\n")[:2] == ["到样跟进 12-05（1 位）", "1. 小红 · 签收 7 天，没说收到"]


def test_her_name_is_shown_as_the_other_notices_show_it(bot):
    holder(bot, name="小美13800001234")
    morning(bot)
    assert "13800001234" not in lists(bot)[0] and "1. 小美138****1234 · " in lists(bot)[0]


def test_a_list_wechat_does_not_take_is_tried_again_then_dropped(clock, tmp_path):
    b = make(clock, tmp_path)
    try:
        holder(b)
        b.send_ok = False
        morning(b)
        for _ in range(fd.TRIES + 2):
            b.clock.now += fd.RETRY_SEC
            b.prm.tick()
        assert len(lists(b)) == fd.TRIES
        assert b.prm.followup_daily.status()["lists"][0]["sent"] is None
        assert say(b, "跟进 1") == "现在没有到样跟进名单（每天 09:30 有要跟进的达人才发）"
    finally:
        stop(b)


def test_no_admins_chat_no_list(clock, tmp_path):
    b = make(clock, tmp_path, admin_wxid="")
    try:
        holder(b)
        morning(b)
        assert b.texts == []
    finally:
        stop(b)


# ── the answers ───────────────────────────────────────────────────────────

def three(b):
    """Three on today's list: 1. 小红 (到 45 天), 2. 小兰 (快到 45 天), 3. 小美 (没说收到)."""
    holder(b)
    holder(b, OTHER, "小红", sent=50, signed=46, wrote=30, waybill="ZT1000000002")
    holder(b, "wxid_creator03", "小兰", sent=40, signed=37, wrote=20, waybill="YT1000000003")
    morning(b)
    assert [r.split(" · ")[0] for r in lists(b)[0].split("\n")[1:7:2]] == ["1. 小红", "2. 小兰", "3. 小美"]


def test_gen_jin_sends_those_lines_through_the_normal_send_path(bot):
    three(bot)
    bot.clock.now = T + 600
    assert say(bot, "跟进 1 3") == "1. 小红：发到她的私聊\n3. 小美：发到她的私聊"
    store = bot.prm.store
    packets = [p for p in store.packets(limit=20) if (p.get("meta") or {}).get(fd.META)]
    assert sorted(p["chat_id"] for p in packets) == sorted([OTHER, CREATOR])
    for p in packets:
        assert (p["status"], p["route"], p["kind"], p["job_id"]) == (APPROVED, fd.ROUTE, "greeting", None)
        assert p["meta"]["decided_chat"] == p["chat_id"] and p["meta"]["source"] == "system"
    bot.prm.tick()                                       # (the sender thread)
    assert sent_to(bot, OTHER) == [fd.LINES[fd.DUE]] and sent_to(bot) == [fd.LINES[fd.NOT_CONFIRMED]]
    assert sent_to(bot, "wxid_creator03") == []         # (2 was not chosen)
    mine = store.deal_of(store.party_by_wxid(CREATOR)["id"])
    [event] = store.events(mine["id"], kinds=(fd.EVENT,))
    assert event["actor"] == "admin" and event["detail"]["state"] == fd.NOT_CONFIRMED
    assert {k: event["detail"][k] for k in ("list", "n", "edited", "where")} == {
        "list": "2026-12-02", "n": 3, "edited": False, "where": "private"}
    # the next draft job of hers is told it went (what she really got from us)
    bot.clock.now += 3600
    bot.prm.handle(bot.msg("收到啦，还没试"))
    job = bot.relay.store.latest_open(CREATOR, drafts_only=True, system=False)
    told = json.loads(job["meta"])["sent"]
    assert any(item.get("text") == fd.LINES[fd.NOT_CONFIRMED] and item["what"] == "sent" for item in told)
    # the same number again: sent already; the list shown again says so
    assert say(bot, "跟进 3") == f"3. 小美：{time.strftime('%H:%M', time.localtime(T + 600))} 已经发过了"
    assert "3. 小美 · 签收 4 天，没说收到（已发）" in say(bot, "跟进")


def test_gen_jin_gai_sends_the_admins_own_words(bot):
    three(bot)
    assert say(bot, "跟进 2 改") == "要发什么？回「跟进 2 改 你的话」"
    assert say(bot, "跟进 2 改 老师，样品戴着还行吗，月底有空上播吗") == "2. 小兰：发到她的私聊（你写的话）"
    bot.prm.tick()
    assert sent_to(bot, "wxid_creator03") == ["老师，样品戴着还行吗，月底有空上播吗"]
    [packet] = [p for p in bot.prm.store.packets(limit=20) if (p.get("meta") or {}).get(fd.META)]
    assert packet["meta"][fd.META]["edited"] is True and packet["meta"][fd.META]["line"] == fd.LINES[fd.NEAR]
    assert say(bot, "跟进 1 改 老师您好〈手机9〉") == "1. 小红：没发，草稿里有对不上的占位符：〈手机9〉"


def test_the_guards_say_why_nothing_went(bot):
    three(bot)
    store = bot.prm.store
    deal_of = {w: store.deal_of(store.party_by_wxid(w)["id"]) for w in (CREATOR, OTHER, "wxid_creator03")}
    bot.clock.now = T + 3600
    store.update_deal(deal_of[OTHER]["id"], T, last_message_at=T + 1800)          # 小红 wrote meanwhile
    store.add_event(deal_of["wxid_creator03"]["id"], deal_of["wxid_creator03"]["party_id"], "operator_message",
                    {"text": "老师好", "at": T + 1200}, actor="operator", now=T + 1200)   # we wrote to 小兰 by hand
    store.update_deal(deal_of[CREATOR]["id"], T, mode="human", mode_until=T + DAY)  # 小美 taken over
    assert say(bot, "跟进 1 2 3 9") == "\n".join([
        "1. 小红：没发，她 10:00 说话了，她的话照常起草",
        "2. 小兰：没发，10:00 已经有我们的话发给她了".replace("10:00", time.strftime("%H:%M", time.localtime(T + 1200))),
        "3. 小美：没发，现在是人工接管",
        "9：这份名单没有第 9 位（只有 1–3）"])
    store.update_deal(deal_of[CREATOR]["id"], T, mode="copilot", mode_until=None)
    store.add_packet(deal_id=deal_of[CREATOR]["id"], party_id=deal_of[CREATOR]["party_id"], job_id=None,
                     chat_id=CREATOR, kind="faq", text="好的", attachments=[], intent="", slots={}, stage_proposal="",
                     needs_attention=False, reason="", status=PENDING, now=T + 3000)
    number = store.packets((PENDING,), limit=1)[0]["id"]
    assert say(bot, "跟进 3") == f"3. 小美：没发，她有草稿 #{number} 在等，先处理那一份"
    store.move(number, (PENDING,), "dropped", decided_at=T + 3100)
    bot.relay.submit(CREATOR, CREATOR, "在吗", kind="prm", meta={"party_id": deal_of[CREATOR]["party_id"]}, fresh=True)
    assert say(bot, "跟进 3") == "3. 小美：没发，她的草稿正在写"
    assert not [p for p in store.packets(limit=50) if (p.get("meta") or {}).get(fd.META)]
    bot.prm.tick()
    assert sent_to(bot) == [] and sent_to(bot, OTHER) == [] and sent_to(bot, "wxid_creator03") == []


def test_a_stopped_creator_or_a_deal_on_hold_is_not_sent_to(bot):
    three(bot)
    store = bot.prm.store
    store.update_party(store.party_by_wxid(OTHER)["id"], active=False)
    store.update_deal(store.deal_of(store.party_by_wxid(CREATOR)["id"])["id"], T, stage="hold")
    assert say(bot, "跟进 1 3") == "1. 小红：没发，她停用了（不在达人名单里）\n3. 小美：没发，她的合作单搁置了"


def test_gen_jin_bu_yong_lists_her_no_more_for_those_samples(bot):
    deal = holder(bot)
    morning(bot)
    assert say(bot, "跟进 1 不用") == "1. 小美：这批样品不再列进名单（她那边什么都没发）"
    assert say(bot, "跟进 1") == "1. 小美：已经回过「不用」，这批样品不再列"
    for day in (5, 9, 13):
        morning(bot, at(9, 30, day=day))
    assert len(lists(bot)) == 1 and bot.texts and sent_to(bot) == []
    deals.add_shipment(bot.prm.store, deal["id"], "顺丰", "SF1000000005", now=at(9, 0, day=13), actor="system",
                       review=True, notice=False)        # (another batch: listed again in its time)
    morning(bot, at(9, 30, day=19))
    assert "寄出 6 天，没有签收信息，没说收到" in lists(bot)[1]


def test_a_line_sent_for_a_state_is_not_drafted_again_for_it(bot):
    holder(bot)
    morning(bot)
    say(bot, "跟进 1")
    bot.prm.tick()
    for day in (5, 8, 11):
        morning(bot, at(9, 30, day=day))
    assert len(lists(bot)) == 1                          # (not 没说收到 again for this batch)


def test_a_line_that_does_not_go_out_is_told_once(bot):
    holder(bot)
    morning(bot)
    bot.send_ok = False
    assert say(bot, "跟进 1") == "1. 小美：发到她的私聊"
    bot.prm.send_approved()                              # (WeChat did not take it)
    bot.send_ok = True
    bot.prm.tick()
    told = [t for c, t in bot.texts if c == ADMIN and t.startswith("到样跟进 12-02 第")]
    assert told == ["到样跟进 12-02 第 1 位（小美）那句没发出去：文字没发出去"]
    bot.prm.tick()
    assert len([t for c, t in bot.texts if c == ADMIN and t.startswith("到样跟进 12-02 第")]) == 1
    assert "1. 小美 · 签收 4 天，没说收到\n" in say(bot, "跟进")       # (no 「（已发）」: it never went)
    assert say(bot, "跟进 1") == "1. 小美：发到她的私聊"   # (it never reached her: the same list may send it again)
    bot.prm.tick()
    assert sent_to(bot)[-1] == fd.LINES[fd.NOT_CONFIRMED] and "没说收到（已发）" in say(bot, "跟进")
    morning(bot, at(9, 30, day=5))
    assert not [t for t in lists(bot) if t.startswith("到样跟进 12-05")]   # (sent now: not drafted again for it)


def test_a_line_that_never_reached_her_may_be_listed_again(bot):
    holder(bot)
    morning(bot)
    bot.send_ok = False
    say(bot, "跟进 1")
    bot.prm.send_approved()
    bot.send_ok = True
    bot.prm.tick()
    morning(bot, at(9, 30, day=5))
    assert lists(bot)[-1].split("\n")[:2] == ["到样跟进 12-05（1 位）", "1. 小美 · 签收 7 天，没说收到"]


def test_which_list_the_numbers_are_of(bot):
    holder(bot)                                                            # 小美: 没说收到 on 12-02
    morning(bot)
    holder(bot, OTHER, "小红", sent=50, signed=46, wrote=30, waybill="ZT1000000002", base=at(9, 30, day=3))
    morning(bot, at(9, 30, day=3))                       # (小美: shown yesterday, not again for 3 days)
    first, second = lists(bot)
    assert second.startswith("到样跟进 12-03（1 位）\n1. 小红 ")
    # quoting the older list: nothing is done
    assert say(bot, "跟进 1", quoted_content=first, msg_type=49) == (
        "你引用的是 12-02 的名单，12-03 的新名单已经发了：编号照新名单，请对着新名单回（什么都没发）")
    # written before the newest list went: the one before
    early = say(bot, "跟进 1", ts=at(9, 29, day=3))
    assert early.split("\n")[0] == "（照 12-02 的名单）" and early.split("\n")[1].startswith("1. 小美：")
    # quoting the newest, or not quoting: the newest
    assert say(bot, "跟进 1", quoted_content=second, msg_type=49).startswith("1. 小红：")
    # a list we do not keep any more
    assert say(bot, "跟进 1", quoted_content="到样跟进 11-20（2 位）\n1. …", msg_type=49) == (
        "你引用的到样跟进名单太早了（只认最近 7 天里的），什么都没发：请对着最新的名单回")
    bot.clock.now = at(10, 0, day=11)
    assert say(bot, "跟进 1") == "现在没有到样跟进名单（每天 09:30 有要跟进的达人才发）"


def test_a_list_is_answered_after_a_restart(bot):
    holder(bot)
    morning(bot)
    restart(bot)
    assert say(bot, "跟进 1") == "1. 小美：发到她的私聊"
    bot.prm.tick()
    assert sent_to(bot) == [fd.LINES[fd.NOT_CONFIRMED]]


def test_only_typed_lines_of_the_admin_written_now(bot):
    holder(bot)
    morning(bot)
    assert say(bot, "跟进 1", msg_type=34) == "「跟进」要打字发（语音不算，免得听错）"
    assert say(bot, "[语音] 跟进 1", msg_type=34) == "「跟进」要打字发（语音不算，免得听错）"
    assert say(bot, "跟进 1\n跟进 2") == "一条消息只放一个「跟进」、一行写完：都没处理，请分开发"
    assert say(bot, "跟进 1", ts=T - 3600).startswith("这条「跟进」是 60 分钟前写的")
    for text in ("跟进 1？", "跟进 1…", "跟进一下"):
        assert say(bot, text) is None
    msg = bot.msg("跟进 1", chat=CREATOR)                # her chat, a group, anyone else: no command
    assert bot.prm.followup_daily.admin_command("跟进 1", msg) is None
    assert bot.prm.followup_daily.admin_command("跟进 1", {**bot.msg("跟进 1", chat="1@chatroom"), "is_group": True,
                                                            "sender_id": ADMIN}) is None
    assert sent_to(bot) == []


# ── the bot's own order and ours made by hand, through the real 聚水潭 sync ──────────────

def test_the_bots_own_order_signed_for_in_jushuitan(clock, tmp_path):
    clock.now = at(10, 0, day=1)
    b = syncing(make(clock, tmp_path))
    try:
        b.prm.register(CREATOR, "小美", "测试达人")
        made(b, clock)
        round_says(b, clock, (JST_ORDER, info("SENT", "SF1234567890", sent=clock.now)))
        [notice] = shipping_notices(b)
        assert b.prm.decide(notice["id"], "send")["ok"]
        b.prm.send_approved()
        round_says(b, clock, (JST_ORDER, info("SIGNED", "SF1234567890", sent=clock.now - 3600, signed=clock.now)))
        signed = b.prm.store.sample_order(JST_ORDER)["signed_at"]
        for job in [j for j in b.relay.store.list_jobs(100) if "system_note" in (j.get("meta") or "")]:
            b.relay.store.cancel(job["id"])              # (the 专属佣金 step the signature asked for, as ever)
        b.texts.clear()
        # (her request for the samples came hours before 聚水潭's signature here: a line that may be about them, so 没下文
        # once she is quiet 5 days, never 没说收到)
        last = b.prm.store.deal_of(b.prm.store.party_by_wxid(CREATOR)["id"])["last_message_at"]
        when = at(9, 30, day=7)
        morning(b, when)
        days, quiet = int((when - signed) // DAY), int((when - last) // DAY)
        assert f"1. 小美 · 签收 {days} 天，她 {quiet} 天没下文" in lists(b)[0]
    finally:
        stop(b)


def test_ours_made_by_hand_signed_for_is_kept_whatever_the_signed_hello_says(clock, tmp_path):
    from test_prm_hand_samples import a_round
    clock.now = at(10, 0, day=1)
    b = syncing(make(clock, tmp_path))
    try:
        b.prm.register(CREATOR, "小美", "测试达人")
        b.prm.creator_directory = lambda: [{"wxid": CREATOR, "platform": "DY", "platform_no": "test_daren_01",
                                            "platform_uid": ""}]
        applied = clock.now - 3 * DAY
        a_round(b, clock, {})                                                   # (the first read: the baseline)
        a_round(b, clock, {"YP0000000002": ours("SENT", "SF0000000002", sent=clock.now, applied=applied)})
        [notice] = shipping_notices(b)                   # (its waybill into her deal: the notice, sent by a person)
        assert b.prm.decide(notice["id"], "send")["ok"]
        b.prm.send_approved()
        when = clock.now
        a_round(b, clock, {"YP0000000002": ours("SIGNED", "SF0000000002", signed=when, applied=applied)})
        kept = b.prm.followup_daily._load()["signed"]["YP0000000002"]
        assert kept["at"] == when and b.prm.store.signed_hellos() == []         # (PRM_SIGNED_HELLO is off)
        assert b.prm.store.deal_of(b.prm.store.party_by_wxid(CREATOR)["id"])["stage"] == "shipped"   # (as before)
        b.texts.clear()
        morning(b, at(9, 30, day=5))
        assert f"1. 小美 · 签收 {int((at(9, 30, day=5) - when) // DAY)} 天，没说收到" in lists(b)[0]
    finally:
        stop(b)


# ── the routes: the admin's chat as Bot.run wires it ────────────────────────

def test_through_the_route_with_the_review_on(clock, tmp_path):
    from test_prm_wechat_review import Desk

    d = Desk(clock, tmp_path, review="on", prm_followup_daily="on")
    try:
        d.router._admin.set_followup_answers(d.prm.followup_daily)
        holder(d)
        d.clock.now = T
        d.prm.tick()
        [listed] = [t for c, t in d.sent if c == ADMIN and t.startswith("到样跟进 ")]
        assert d.router._admin.is_command("跟进 1") and fd.HELP_LINE in d.admin("帮助")
        # quoting the list (「跟进」 may be left out then; never without the quote)
        assert d.admin("1 不用", quote="管理员说的别的话") is None and d.admin("1") is None
        assert d.admin("跟进 1", quote=listed) == "1. 小美：发到她的私聊"
        assert d.admin("1", quote=listed).endswith("已经发过了")
        d.prm.tick()
        assert (CREATOR, fd.LINES[fd.NOT_CONFIRMED]) in d.sent
        # a draft told to the admin's chat meanwhile: 「跟进 …」 is still ours, a bare 1 still the review's
        d.clock.now += 3600
        d.her("好的收到了")
        packet = d.mac(reply_draft="好的老师～", message_kind="greeting")
        d.prm.tick()
        assert any(t.startswith(f"#{packet['id']} 草稿") for c, t in d.sent if c == ADMIN)
        assert d.admin("跟进 1") == f"1. 小美：{time.strftime('%H:%M', time.localtime(T))} 已经发过了"
        assert d.prm.store.packet(packet["id"])["status"] == PENDING
        [notice] = [t for c, t in d.sent if c == ADMIN and t.startswith(f"#{packet['id']} 草稿")]
        d.admin("1", quote=notice)
        assert d.prm.store.packet(packet["id"])["status"] in (APPROVED, SENT)
    finally:
        d.stop()


def test_a_creator_reached_in_her_group_gets_the_line_there(clock, tmp_path):
    from test_group_link import GROUP, GROUP_NAME, linked, setup as link_setup

    clock.now = T - 3600
    b = link_setup(clock, tmp_path, prm_followup_daily="on")
    try:
        linked(b, member=1)
        holder(b, base=T)
        for job in b.relay.store.list_jobs(50):          # (what linking the group asked for, done with)
            b.relay.store.cancel(job["id"])
        b.texts.clear()
        morning(b)
        assert "1. 小美 · 签收 4 天，没说收到（发群里）" in lists(b)[0]
        assert say(b, "跟进 1") == f"1. 小美：发到群「{GROUP_NAME}」"
        b.prm.tick()
        assert (GROUP, fd.LINES[fd.NOT_CONFIRMED]) in b.texts and sent_to(b) == []
        [packet] = [p for p in b.prm.store.packets(limit=20) if (p.get("meta") or {}).get(fd.META)]
        assert packet["chat_id"] == GROUP and packet["meta"]["channel"] == "group" and packet["status"] == SENT
    finally:
        stop(b)
