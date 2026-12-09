"""到样跟进名单 (PRM_FOLLOWUP_DAILY, default off; 2026-12-01).  The owner (2026-11-28): 「每天早上在微信里给你到样跟进名单
（没说收到、没开播），附起草好的话。」  The boss (2026-11-24): every creator who got samples is followed up; 45 days after the
samples without going live, the samples come back (kb §6, a 退样单).  Nothing reminded the admin day by day about the
creators who hold samples and went quiet.

With the switch on:

1. Once a day (``sweep``, PRM's sender thread) at PRM_FOLLOWUP_DAILY_AT (this PC's clock, 05:00-11:59, default 09:30;
   ``at_of``) the bot builds a list from its own store: no model, no platform, no worker job (``_pick``).  Never twice
   a day (prm_meta STATE ``day``: a restart the same day builds none); a bot that was off at that time builds it once
   when it comes up later that morning, never at noon or after (NOON).  Nobody to list: nothing is sent that day.  A
   list goes only on its own day before noon (``_send_due``: one WeChat did not take by then, or one left from before a
   stop, is discarded); its ``sending`` is written before it goes and ``sent`` (when it really went) after, so a stop or
   a failed save between the two never sends it twice.
2. The batch (``_batch``): her deal's newest sample order (the bot's own, or ours made by hand: their order numbers),
   kept in this feature's record of the deal (STATE ``deals``: ``key`` its number, ``made``, ``bills`` the waybills'
   send times) the first time it is seen, so a hand-made order the sync forgets after 30 days stays the same batch with
   its marks (shown, sent, 「不用」); a deal with no order at all: its newest waybill typed in the console
   (``waybill:<…>``), or a person's 已签收 (``delivered:<…>``).  When it went out (its waybills, its send times) and was
   signed for (the bot's own order: ``sample_orders.signed_at`` once it counts; ours made by hand: ``hand_signed``,
   kept here; a 签收后问一句 row; a person marking the deal 已签收) since.
3. Who (``_judge``): an active creator's newest deal at 已寄出 / 运输中 / 已签收 (STAGES), in 副驾驶, not cleaned up
   (8.2), whose batch was signed for SIGNED_DAYS ago or more, or went out SHIPPED_DAYS ago with no signed state (express
   is 1-4 days here; its 45 days count from sent + ESTIMATE_DAYS, as the weekly report estimates).  Not when:
   - her side wrote in the last RECENT_SEC (``_side_last``: hers or her side's, anybody's not ours and not a boss's,
     in her private chat or any chat tied to her deal: her linked groups, her 三方群; from the bot's message archive
     where it has one, the deal's lines of her 三方群, a group's kept lines and the deal's ``last_message_at``);
   - a line of ours went to her in the last OURS_SEC (``_ours_last``: a draft sent, the 签收后问一句, a shipping notice,
     a follow-up, a line typed by hand, a holding reply; one cut off by a stop counts) — except 「到 45 天」, which then
     says when we last wrote;
   - a draft addressed to her waits for a person or is being written (``_draft_waiting`` / ``_drafting``; a 专属佣金 /
     专属链接 step of the system lane waiting for 「执行」 more than STEP_STALE_SEC does not hide her, nor a draft to a
     boss's private chat), a line of hers is still owed an answer as the other reminders see it (``_owed``), the samples
     are on their way back (a verified 退样单), she is unreachable, the batch is older than LIST_MAX_DAYS, the admin said
     「跟进 N 不用」 for this batch, a line of this list went for her state in this batch, or she was shown in that state
     less than AGAIN_DAYS ago.
4. Her state, what the bot can honestly tell apart:
   - DUE 「到 45 天」: ELAPSED_DUE days since the signature (estimated when there is none) and no sign of selling for us
     (``_signs``); the line proposes the return (kb §6: 顺丰到付);
   - NEAR 「快到 45 天」: ELAPSED_NEAR days, no sign; both rows say what the bot did not see (UNSEEN_TAG);
   - NOT_CONFIRMED 「没说收到」: nothing of her side since HEARD_SEC before the signature (a person marks 已签收 right
     after she says she got them), or with no signed state since HEARD_SEC after they went out;
   - QUIET 「收到了没下文」: her side wrote since then, then nothing for QUIET_DAYS, and no sign.
   The signs the bot can see (``_signs``): a 专属链接 (dy.channel_goods) or a 口令 (xhs.direct_plan) verified on the deal
   (any batch of it), a 专属佣金 a boss asked for (PRM_BOSS_ASKS, verified), a 直播手卡 sent since the batch went out, a
   live time the drafting model wrote into the deal's information (``live_slot``: a slot about when she goes live whose
   value reads as a date or time).  What it cannot see: whether she went live or sold anything (no live-stream or sales
   data; the weekly report reads sales on the worker's side into its own state file, keyed by hashes: not used here).
   The 专属佣金 the chain opens after a signature is our own step, no sign of hers.
5. The message (``render``): 「到样跟进 12-02（3 位）」, two lines a creator (her 称呼 as the admin's other notices show it;
   the state and how long; 「（发群里）」 when her line goes to a group: where the 签收后问一句 goes, PRM_LOGISTICS_GROUP's
   reach; 「（我们连发 N 条她没回）」), the drafted line (LINES; NOT_CONFIRMED after the 签收后问一句 or its own words
   went: AFTER_HELLO), how to answer.  The most urgent first (DUE, NEAR, NOT_CONFIRMED, QUIET; the longest in each), at
   most MOST, at most LIST_CHARS.  Every list has its own ``id``; the text sent is kept to tell which one a quote is.
6. The answers (``admin_command``, src/admin.py hands them over while the switch is on), typed in the admin's own chat:
   「跟进 1 3」 sends those lines, 「跟进 2 改 <你的话>」 / 「跟进 2 改：<你的话>」 the admin's own words (a blank or a
   colon after 改: 「跟进 1 改天再说」 is not understood, EDIT_HOW; words too short or no line for her, EDIT_WHAT),
   「跟进 2 不用」 lists her no more for this batch, 「跟进」 shows the newest list again.  Which list: one quoted is
   matched by its text to exactly one kept list (none, or more than one: nothing done), and only the newest is answered
   (OLD_LIST); un-quoted, the newest only when the line was written MARGIN_SEC or more after it went (WeChat's time on
   this PC's clock; with no older list, from MARGIN_SEC before it): else nothing is done and the answer asks to quote.
   A bare number is never an answer, quoted or not (QUOTE_WORD when it quotes a list).  Lists are answered KEEP_DAYS.
   A line goes through the normal send path as an approved draft of the bot's own (``_send_line``: no job, route ROUTE,
   ``meta.followup``) to where the reach rules put it now; a place that is not the one the list showed sends nothing:
   the answer says where it would go and that answering once more sends it there (PLACE_CHANGED).  Not sent, and the
   answer says why: her side wrote since the list was built (``_side_last``), a line of ours went since, a draft of hers
   waits or is being written, 人工接管 / 暂停, stopped, deal gone / 搁置 / 结案, unreachable, the bot offline, the
   console's checks of the words, sent already (or maybe sent: a send cut off by a stop is never sent again from here).
7. At the moment of sending (``held_back``, from ``send_approved``; a line waiting for its group's name too): her side
   wrote since its list was built: dropped, the admin told.  A changed target (``retargeted``, from ``_retarget``): never
   back to 待审批: dropped, the admin told where it would go now, answering once more sends it there.  A line that did
   not go out is told in one line (``_tell_failed``, RETRY_SEC apart while WeChat does not take it); a send cut off by a
   stop is told as maybe sent (MAYBE_TEXT) and not offered again; a later read-back settles it as sent.
Nothing ever goes to a creator by itself.  The switch off: nothing of it (no state read or written, no command).  Not on
the Mac's edge side; only with an admin's own chat.  The log has deal ids and counts only: never a name, never words.
"""

from __future__ import annotations

import json
import logging
import re
import threading
import time
from typing import Callable, Optional

from . import handcards
from .admin_commands import message_age, message_how
from .store import (APPROVED, COPILOT, DROPPED, EXECUTING, FAILED, HUMAN, LANE_SYSTEM, MESSAGE_TOOL, NOTHING_SENT,
                    PENDING, SENDING, SENT)
from .wechat_review import SHORT_CHARS, _letters, _not_words

logger = logging.getLogger(__name__)

SWITCH = "prm_followup_daily"           # the config's fields (PRM_FOLLOWUP_DAILY, PRM_FOLLOWUP_DAILY_AT)
AT_SWITCH = "prm_followup_daily_at"
DEFAULT_AT = "09:30"
EARLIEST = 5 * 60                       # PRM_FOLLOWUP_DAILY_AT: 05:00 at the earliest ...
NOON = 12 * 60                          # ... and before noon; no list is built or sent at noon or after
STATE = "followup_daily"                # prm_meta: {"day", "seq", "lists", "deals", "signed"}
EVENT = "followup"                      # the deal's event of a line sent from the list (``EVENT_NAMES``: EVENT_NAME)
EVENT_NAME = "到样跟进：管理员在微信里让发的一句"
ROUTE = "followup"                      # the packet's route: approved by the admin, no gate counts it
META = "followup"                       # the packet's meta: {"list", "built", "day", "n", "state", "line", "edited"}
KIND = "greeting"                       # the packet's kind (寒暄、确认收到)
ACTOR = "admin"                         # the event's actor (合作单指令's: the admin's typed command)

DAY = 86400
SIGNED_DAYS = 3                         # 没说收到: signed this many days ago (the 签收后问一句 is asked within 3 days)
SHIPPED_DAYS = 5                        # no signed state: out this many days counts as arrived (express: 1-4 days)
ESTIMATE_DAYS = 3                       # ... its 45 days count from sent + this (the weekly report's estimate)
STRAY_DAYS = 7                          # a waybill of no order typed this long after the newest order: its own batch
HEARD_SEC = DAY                         # her side's lines count from this long before the signature (a person marks
#                                         已签收 after she said so), or this long after they went out (no signed state)
QUIET_DAYS = 5                          # 收到了没下文: her side wrote since, then nothing this many days
ELAPSED_NEAR, ELAPSED_DUE = 35, 45      # 快到 45 天 / 到 45 天 (the boss, 2026-11-24: 45 days, then the samples come back)
RECENT_SEC = 48 * 3600                  # her side wrote this recently: not listed
OURS_SEC = 3 * DAY                      # a line of ours to her this recently: not listed (到 45 天 aside)
AGAIN_DAYS = 3                          # shown: not again for this many days unless her state changed
STEP_STALE_SEC = 3 * DAY                # a system-lane platform step waiting for 「执行」 this long does not hide her
MOST = 8                                # creators a list names at most
LIST_CHARS = 1000                       # ... and its length at most (the relay's sends take 1500, NOTICE_CHARS)
LIST_MAX_DAYS = 90                      # a batch this old is not listed any more (the weekly report still has her)
KEEP_DAYS = 7                           # a list is answered this many days after it went, at most
MARGIN_SEC = 120                        # an un-quoted answer is the newest list's only when written this long after it
TRIES = 6                               # a list WeChat does not take is tried this many times ...
RETRY_SEC = 60                          # ... this far apart (the lines about a send that failed too)
TELL_TRIES = 6
WORDS_MIN = 4                           # the admin's own words for her: at least this many letters
QUOTE_MIN = 20                          # a quote shorter than this (cut by WeChat) is matched to no list
STAGES = ("shipped", "transit", "delivered")      # 已寄出 / 运输中 / 已签收
STOPPED_STAGES = {"hold": "搁置", "closed": "结案"}
# (2026-12-09: 微信小店 has no link: her 专属价 verified is the same sign that she sells for us)
LINK_ACTIONS = {"dy.channel_goods": "专属链接", "xhs.direct_plan": "口令", "wx.exclusive_price": "微信专属价"}
COMMISSION_ACTION = "dy.designated_commission"
RETURN_ACTION = "jst.return_order"
VERIFIED = (APPROVED, SENDING, SENT)    # a platform draft past its verified execution
UNSURE = "indeterminate"                # the outcome of a send cut off by a stop (PrmService.start)

DUE, NEAR, NOT_CONFIRMED, QUIET = "due45", "near45", "not_confirmed", "quiet"
AFTER_HELLO = "after_hello"             # NOT_CONFIRMED's line once the 签收后问一句 (or its own words) went
PRIORITY = {DUE: 0, NEAR: 1, NOT_CONFIRMED: 2, QUIET: 3}
STATE_NAMES = {DUE: "到 45 天", NEAR: "快到 45 天", NOT_CONFIRMED: "没说收到", QUIET: "收到了没下文"}
# The drafted lines, one place (the owner may change them): 「老师」 and 「您」, about 14 characters, no 「！」, no emoji, one
# question at most, never asking for a picture again, nothing about stock, no commission rate.
LINES = {
    NOT_CONFIRMED: "老师，样品您收到了吗",
    AFTER_HELLO: "老师，样品签收了，您试戴了吗",
    QUIET: "老师，样品试戴着还合适吗",
    NEAR: "老师，最近有上播安排吗",
    DUE: "老师，样品要寄回啦，麻烦顺丰到付寄回",
}

HEAD = "到样跟进 {day}（{count} 位）"
ROW = "{n}. {name} · {label}"
LINE_ROW = "   「{line}」"
MORE = "另有 {count} 位明天再列"
FOOT = "回「跟进 {some}」发这{which}｜「跟进 {one} 改 <你的话>」发你写的｜「跟进 {one} 不用」这批不再列｜不回就不发"
LABELS = {
    NOT_CONFIRMED: "{since}，没说收到",
    QUIET: "{since}，她 {quiet} 天没下文",
    NEAR: "{since}，快到 45 天",
    DUE: "{since}，到 45 天了：提议退样",
}
SIGNED_SINCE = "签收 {days} 天"
SHIPPED_SINCE = "寄出 {days} 天，没有签收信息"
SHIPPED_SINCE_LONG = "寄出 {days} 天，没有签收信息，按估的签收 {est} 天"
UNSEEN_TAG = "（没见到链接、口令、手卡、直播时间）"     # 快到 / 到 45 天: what the bot did not see (``_signs``)
OURS_TAG = "（我们 {at} 刚说过话）"                       # 到 45 天 within OURS_SEC of a line of ours
GROUP_TAG = "（发群里）"
STREAK_TAG = "（我们连发 {count} 条她没回）"
DONE_TAG = "（已发）"
MAYBE_TAG = "（不确定发出去没有）"
MUTED_TAG = "（不再列）"

SENT_TO = "{n}. {name}：发到{place}{own}"
OWN_WORDS = "（你写的话）"
PLACE_PRIVATE = "她的私聊"
PLACE_GROUP = "群「{group}」"
PLACE_GROUP_NONAME = "她的群（还没有群名）"
NOT_SENT = "{n}. {name}：没发，{why}"
PLACE_CHANGED = "{n}. {name}：没发，名单上写的是发到{was}，现在会发到{now}：要发到那里就再回一次「跟进 {n}」"
NO_SUCH = "{n}：这份名单没有第 {n} 位（只有 1–{count}）"
DONE_ALREADY = "{n}. {name}：{at} 已经发过了"
MAYBE_ALREADY = "{n}. {name}：那句不确定发出去没有（发送时机器人停了）：先看一眼她的聊天，名单上的这一位不再发"
WAITS_ALREADY = "{n}. {name}：那句（#{number}）在「待审批」里等你，请在那里处理"
MUTED_ALREADY = "{n}. {name}：已经回过「不用」，这批样品不再列"
MUTED = "{n}. {name}：这批样品不再列进名单（她那边什么都没发）"
WHY_WROTE = "她那边 {at} 说话了，先看她说了什么"
WHY_OURS = "{at} 已经有我们的话发给她了"
WHY_DRAFT = "她有草稿 #{number} 在等，先处理那一份"
WHY_DRAFTING = "她的草稿正在写"
WHY_TAKEOVER = "现在是人工接管"
WHY_PAUSED = "她的合作单暂停了"
WHY_STOPPED = "她停用了（不在达人名单里）"
WHY_GONE = "她的合作单不在了（清理过或换了一张）"
WHY_STAGE = "她的合作单{stage}了"
WHY_UNREACHABLE = "她不是我们的微信好友，也不在机器人接手的群里，发不到"
WHY_OFFLINE = "机器人没有连着微信"
NO_LIST = "现在没有到样跟进名单（每天 {at} 有要跟进的达人才发）"
OLD_LIST = "你引用的是 {old} 的名单，{new} 的新名单已经发了：编号照新名单，请对着新名单回（什么都没发）"
OLD_LIST_SAME = "你引用的是 {old} 早一些的那份名单，后来又发了一份：编号照新名单，请对着新名单回（什么都没发）"
QUOTE_UNKNOWN = "认不出你引用的是哪一份到样跟进名单（只认最近 {days} 天里的），什么都没发：请引用最新的那份再回"
ASK_QUOTE_NEAR = "{day} 的新名单刚发出不到 2 分钟，分不清这句回的是哪一份，什么都没发：请引用要回的那份名单再回「跟进 …」"
ASK_QUOTE_BEFORE = "这句写在 {day} 的新名单发出以前，分不清回的是哪一份，什么都没发：请引用要回的那份名单再回「跟进 …」"
QUOTE_WORD = "引用名单回的时候也要写「跟进」，比如「跟进 2」（单独回数字在这里是给草稿通知用的），这次什么都没发"
EDIT_EMPTY = "要发什么？回「跟进 {n} 改 你的话」"
EDIT_HOW = "要发你自己写的话，「改」后面空一格或者加冒号：「跟进 {n} 改 你的话」（这次什么都没发）"
EDIT_WHAT = "{n}：「改」后面要写发给她的那句话（这句太短，或者不像要发给她的话），什么都没发：回「跟进 {n} 改 你的话」"
TYPE_TEXT = "「跟进」要打字发（语音不算，免得听错）"
MORE_TEXT = "一条消息只放一个「跟进」、一行写完：都没处理，请分开发"
TOO_OLD_TEXT = "这条「跟进」是 {minutes} 分钟前写的（微信这会儿才读到），太久了，没做：要发的话请再回一次"
ERROR_TEXT = "处理「跟进」的时候出错了（详见日志）：请到控制台看一下"
FAILED_TEXT = "到样跟进 {day} 第 {n} 位（{name}）那句没发出去：{why}"
MAYBE_TEXT = "到样跟进 {day} 第 {n} 位（{name}）那句不确定发出去没有（发送时机器人停了）：先看一眼她的聊天，名单上的这一位不再发"
DROPPED_TEXT = "到样跟进 {day} 第 {n} 位（{name}）那句没发：{why}"
RETURNED_TEXT = "到样跟进 {day} 第 {n} 位（{name}）那句退回「待审批」了：{why}"
DROP_WROTE = "她那边 {at} 又说话了，先看她说了什么"
DROP_PLACE = "发送对象变了，现在会发到{now}；要发到那里就再回一次「跟进 {n}」"
# One line for the admin's 「帮助」 (src/admin.py ``help_text``) while the switch is on
HELP_LINE = ("\n  跟进 编号 / 跟进 编号 改 你的话 / 跟进 编号 不用   到样跟进名单（每天早上发）：发名单上的那句 / 发你写的 / "
             "这批不再列")

_HM = re.compile(r"^(\d{1,2}):(\d{2})$")
_DIGITS = str.maketrans("０１２３４５６７８９", "0123456789")
_NUM = r"[0-9０-９]{1,2}"
_GAP = r"[ \t　]"
_SEND = re.compile(rf"^跟进{_GAP}*({_NUM}(?:(?:{_GAP}|[、，,])+{_NUM})*){_GAP}*$")
_MUTE = re.compile(rf"^跟进{_GAP}*({_NUM}(?:(?:{_GAP}|[、，,])+{_NUM})*){_GAP}*不用$")
_EDIT = re.compile(rf"^跟进{_GAP}*({_NUM}){_GAP}*改成?(?:{_GAP}*[:：]{_GAP}*|{_GAP}+)(.*)$")
_EDIT_BARE = re.compile(rf"^跟进{_GAP}*({_NUM}){_GAP}*改成?$")
_EDIT_GLUED = re.compile(rf"^跟进{_GAP}*({_NUM}){_GAP}*改")
_SHOW = re.compile(r"^跟进$")
_BARE = re.compile(r"^[0-9０-９]")                     # a bare number: never an answer to the list
_ENDING = re.compile(r"[！!～~]*。?[！!～~]*$")       # a command's ending (admin_commands ``_ENDING``)
_UNSURE_END = "。.…．｡？?"
_QUOTE_PREFIX = re.compile(r"^\s*wxid_[a-zA-Z0-9]+:\s*")
_VOICE = re.compile(r"^\[语音\]\s*(.*)$", re.S)
_CUT_END = re.compile(r"(?:…|\.\.\.)+$")
_TOLD = re.compile(r"^到样跟进 (\d\d-\d\d) 第 \d+ 位")    # a line about a line of a list (FAILED_TEXT, DROPPED_TEXT …)
# A live time on the deal (``live_slot``): a slot whose name is about when she goes live ...
_LIVE_KEY = re.compile(r"直播时间|直播日期|直播日子|直播安排|开播|上播|档期|排期|播出时间")
_NOT_WHEN_KEY = re.compile(r"平台|价|机制|链接|佣金|账号|直播间|款|商品|地址|名称|名字|昵称")
# ... and whose value reads as a date or a time
_WHEN = re.compile(r"\d{1,2}\s*[月/.\-]\s*\d{1,2}|\d{1,2}\s*[日号]|周[一二三四五六日天末]|星期|礼拜|今[天晚日]|明[天晚日]|"
                   r"后天|下周|这周|本周|月底|月初|月中|\d{1,2}\s*[:：]\s*\d{2}|\d{1,2}\s*点")
_NO_DATE = re.compile(r"未定|待定|没定|不定|不确定|还没|不知道|暂无|没有")


def switch_on(config) -> bool:
    """PRM_FOLLOWUP_DAILY on and not the Mac's edge side (a config object without it: off)."""
    return (str(getattr(config, SWITCH, "off") or "off").strip().lower() == "on"
            and str(getattr(config, "wechat_backend", "") or "") != "edge")


def at_minutes(text) -> Optional[int]:
    """``HH:MM`` as minutes of the day when it is a time from 05:00 to 11:59 (the list goes in the morning); else None."""
    m = _HM.match(str(text or "").strip())
    if not m:
        return None
    hour, minute = int(m.group(1)), int(m.group(2))
    if hour > 23 or minute > 59:
        return None
    value = hour * 60 + minute
    return value if EARLIEST <= value < NOON else None


def at_of(config) -> int:
    """PRM_FOLLOWUP_DAILY_AT as minutes of the day (a config object without it, or a bad value: DEFAULT_AT)."""
    value = at_minutes(getattr(config, AT_SWITCH, DEFAULT_AT))
    return value if value is not None else at_minutes(DEFAULT_AT)


def at_text(minutes: int) -> str:
    return f"{minutes // 60:02d}:{minutes % 60:02d}"


def hm(at) -> str:
    return time.strftime("%H:%M", time.localtime(float(at)))


def mmdd(day: str) -> str:
    """「2026-12-02」 as the list's head says it: 「12-02」."""
    return str(day or "")[5:]


def _num(value) -> Optional[float]:
    try:
        if isinstance(value, bool) or value is None:
            return None
        return float(value)
    except (TypeError, ValueError):
        return None


def _copy(value):
    return json.loads(json.dumps(value))


def _numbers(text: str) -> list[int]:
    """The list numbers in 「1 3」「1、3」「１，３」, each once, in order."""
    out: list[int] = []
    for part in re.split(r"[ \t　、，,]+", text.translate(_DIGITS).strip()):
        if part.isdigit() and int(part) not in out:
            out.append(int(part))
    return out


def parse(text) -> Optional[dict]:
    """The 「跟进」 command ``text`` is: ``{"kind": "send" | "edit" | "edit_how" | "mute" | "show", "numbers", "words",
    "more"}``, or None (not one: 「跟进一下小美」, a question 「跟进 1？」, hesitating 「跟进 1…」, a bare 「1 3」 go where they
    went before).  ``edit``: 「跟进 2 改 <话>」 / 「跟进 2 改：<话>」 (a blank or a colon after 改 / 改成; ``words`` may be
    empty); ``edit_how``: 「跟进 1 改天再说」「跟进 2 改一下」 (no break: not understood).  ``more``: the message has more
    lines (refused whole)."""
    lines = [line.strip() for line in str(text or "").strip().splitlines()]
    if not lines or not lines[0]:
        return None
    first, more = lines[0], any(line for line in lines[1:])
    for pattern, kind in ((_EDIT, "edit"), (_EDIT_BARE, "edit"), (_EDIT_GLUED, "edit_how")):
        m = pattern.match(first)
        if m:
            words = m.group(2).strip() if kind == "edit" and pattern is _EDIT else ""
            return {"kind": kind, "numbers": _numbers(m.group(1)), "words": words, "more": more}
    bare = _ENDING.sub("", first).rstrip()
    if not bare or bare[-1] in _UNSURE_END:
        return None
    if _SHOW.match(bare):
        return {"kind": "show", "numbers": [], "words": "", "more": more}
    m = _MUTE.match(bare)
    if m:
        return {"kind": "mute", "numbers": _numbers(m.group(1)), "words": "", "more": more}
    m = _SEND.match(bare)
    if m:
        return {"kind": "send", "numbers": _numbers(m.group(1)), "words": "", "more": more}
    return None


def not_a_line(words) -> bool:
    """The admin's own words that are no line for her: fewer than WORDS_MIN letters, only punctuation or emoji, an
    approval word of the relay's, a lone number (``_not_words``), or a short 「改…」 (what the draft review asks 「要改成什么」
    of: src/prm/wechat_review.py ``_on_quote``).  A short line with a yes in it (「老师好，最近忙吗」) is words for her here."""
    letters = _letters(words)
    return (len(letters) < WORDS_MIN or _not_words(words)
            or (letters.startswith("改") and len(letters) <= SHORT_CHARS))


def live_slot(deal: dict) -> bool:
    """A live time the drafting model wrote into the deal's information: a slot whose name is about when she goes live
    (直播时间 / 开播 / 上播 / 档期 / 排期 …; not a 平台, 价, 机制, 链接 …) and whose value reads as a date or a time
    (月 / 日 / 号 / 周 / 星期 / a date / 今晚 / 明天 / 下周 / 20:00 / 8点 …; not 待定 / 还没定 / 不知道 …)."""
    for key, value in (deal.get("slots") or {}).items():
        key, value = str(key), " ".join(str(value or "").split())
        if (_LIVE_KEY.search(key) and not _NOT_WHEN_KEY.search(key) and _WHEN.search(value)
                and not _NO_DATE.search(value)):
            return True
    return False


def footer(numbers: list[int]) -> str:
    """How to answer (FOOT), with the list's own numbers."""
    some = " ".join(str(n) for n in numbers[:2]) if len(numbers) > 1 else str(numbers[0])
    one = numbers[1] if len(numbers) > 1 else numbers[0]
    return FOOT.format(some=some, which="两句" if len(numbers) > 1 else "句", one=one)


def _norm(text) -> str:
    """A list's text as a quote is compared: the quote's 「wxid_…:」 prefix and WeChat's cut 「…」 off, blanks collapsed."""
    return _CUT_END.sub("", " ".join(_QUOTE_PREFIX.sub("", str(text or "")).split())).rstrip()


class FollowupDaily:
    """到样跟进名单 of one PRM service (see the module's doc).  ``service``: the PrmService (its store, relay,
    ``wechat_review``, ``boss_groups``, ``owed_tell``, ``_tell_admin``, ``_reaching``, ``_handle_lock``)."""

    def __init__(self, service, config=None, *, clock: Callable[[], float] = time.time):
        self._service = service
        self._clock = clock
        self.on = switch_on(config)
        self._at = at_of(config)
        self._lock = threading.Lock()
        self._state: Optional[dict] = None
        self._unsaid = ""                      # the day the lack of an admin's chat was logged (once a day)

    @property
    def help_line(self) -> str:
        """The admin's 「帮助」 line (src/admin.py) while the switch is on."""
        return HELP_LINE if self.on else ""

    # ── the state (prm_meta) ──────────────────────────────────────────────

    def _load(self) -> dict:
        """What is kept, read once a run (under ``_lock``)."""
        if self._state is not None:
            return self._state
        try:
            raw = json.loads(self._service.store.meta_value(STATE) or "{}")
        except ValueError:
            raw = {}
        raw = raw if isinstance(raw, dict) else {}
        lists = [x for x in raw.get("lists") or [] if isinstance(x, dict) and isinstance(x.get("entries"), list)
                 and _num(x.get("built")) is not None and _num(x.get("id")) is not None
                 and isinstance(x.get("day"), str)]
        deals = {str(k): v for k, v in (raw.get("deals") or {}).items() if isinstance(v, dict) and v.get("key")}
        signed = {str(k): v for k, v in (raw.get("signed") or {}).items()
                  if isinstance(v, dict) and _num(v.get("at")) is not None and _num(v.get("deal")) is not None}
        seq = max([int(_num(raw.get("seq")) or 0)] + [int(x["id"]) for x in lists])
        self._state = {"day": str(raw.get("day") or ""), "seq": seq, "lists": lists, "deals": deals, "signed": signed}
        return self._state

    def _save(self) -> None:
        self._service.store.set_meta_value(STATE, json.dumps(self._state, ensure_ascii=False, sort_keys=True))

    def _list(self, list_id) -> Optional[dict]:
        return next((x for x in self._load()["lists"] if int(x["id"]) == int(list_id)), None)

    def _entry(self, list_id, n) -> Optional[dict]:
        lst = self._list(list_id)
        return next((e for e in lst["entries"] if int(e["n"]) == int(n)), None) if lst is not None else None

    def status(self) -> dict:
        """``{"day", "lists": [...]}``: what is kept now (tests, the log)."""
        with self._lock:
            state = self._load() if self.on else {"day": "", "lists": []}
            return _copy({"day": state["day"], "lists": state["lists"]})

    # ── the hooks (PrmService; never raising) ─────────────────────────────

    def hand_signed(self, number: str, row: dict, info: dict, now: float) -> None:
        """``PrmService._hand_signed``: one of ours made by hand, its waybill in her deal, signed for in 聚水潭 (the
        签收后问一句 keeps it only while its own switch is on): its signature kept here (聚水潭's time, else now), once."""
        if not self.on:
            return
        try:
            deal_id = int(row.get("deal_id") or 0)
            if not deal_id:
                return
            with self._lock:
                state = self._load()
                if str(number) in state["signed"]:
                    return
                at = _num(info.get("signed_at")) or float(now)
                state["signed"][str(number)] = {"deal": deal_id, "at": at}
                self._save()
            logger.info("PRM: 到样跟进: deal %d: a sample order made by hand was signed for (kept)", deal_id)
        except Exception:
            logger.exception("PRM: 到样跟进: a signature of an order made by hand could not be kept")

    def held_back(self, packet: Optional[dict]) -> bool:
        """``PrmService.send_approved``, right before a packet goes (``sending`` now; one that waited for its group's name
        too): a line of the list whose creator's side wrote since its list was built is dropped, not sent (the admin is
        told, ``_tell_failed``).  True then.  Never raises."""
        if not self.on or not packet:
            return False
        meta = (packet.get("meta") or {}).get(META)
        if not isinstance(meta, dict):
            return False
        try:
            store, now = self._service.store, self._clock()
            party = store.party(int(packet["party_id"]))
            deal = store.deal(int(packet["deal_id"] or 0))
            built = _num(meta.get("built"))
            if party is None or deal is None or built is None:
                return False
            last = self._side_last(party, deal, built, now)
            if last is None or last <= built:
                return False
            if self._drop(packet, DROP_WROTE.format(at=hm(last))):
                logger.info("PRM: 到样跟进: packet %d dropped before it went: her side wrote since its list", packet["id"])
            return True
        except Exception:
            logger.exception("PRM: 到样跟进: packet %s could not be looked at before it went", packet.get("id"))
            return False

    def retargeted(self, packet: Optional[dict], chat: str, group: Optional[dict]) -> bool:
        """``PrmService._retarget``: where a line of the list would go changed since it was approved: it never goes back
        to 待审批 (no later line of hers would put it out of date there, nor would a gate's count leave it out): it is
        dropped, the admin is told where it would go now (``_tell_failed``), and the list's entry remembers that place:
        answering once more sends it there.  True when it was such a line.  Never raises."""
        if not self.on or not packet:
            return False
        meta = (packet.get("meta") or {}).get(META)
        if not isinstance(meta, dict):
            return False
        try:
            store = self._service.store
            party = store.party(int(packet["party_id"])) or {}
            deal = store.deal(int(packet["deal_id"] or 0)) or {}
            where = self._place(chat, group, party, deal)
            self._drop(packet, DROP_PLACE.format(now=where, n=meta.get("n")))
            with self._lock:
                entry = self._entry(meta.get("list"), meta.get("n"))
                if entry is not None:
                    entry["confirm"] = str(chat or "")
                    self._save()
            logger.info("PRM: 到样跟进: packet %d dropped: where it goes changed since it was approved", packet["id"])
        except Exception:
            logger.exception("PRM: 到样跟进: packet %s could not be dropped for its new target", packet.get("id"))
        return True

    def _drop(self, packet: dict, why: str) -> bool:
        meta = dict(packet.get("meta") or {})
        meta[META] = {**meta.get(META, {}), "dropped": True}
        return self._service.store.move(packet["id"], (APPROVED, SENDING), DROPPED, error=str(why)[:500], meta=meta)

    # ── the sender thread (PrmService.tick) ───────────────────────────────

    def sweep(self, now: Optional[float] = None) -> int:
        """The day's list once its time came (``_build``), a list not sent yet tried again, a line approved from a list
        that did not go out told.  Returns how many lists went now.  Never raises."""
        if not self.on:
            return 0
        now = self._clock() if now is None else now
        went = 0
        for step in (self._build, self._send_due, self._tell_failed):
            try:
                went += int(step(now) or 0)
            except Exception:
                logger.exception("PRM: 到样跟进: a step of the round failed; tried again next round")
        return went

    def _build(self, now: float) -> int:
        """The day's list (``_pick``), once a day, from PRM_FOLLOWUP_DAILY_AT until noon; the day is marked first (a
        restart, or a list that cannot be built, never builds a second); the batches seen are recorded (``_remember``)."""
        local = time.localtime(now)
        day = time.strftime("%Y-%m-%d", local)
        minutes = local.tm_hour * 60 + local.tm_min
        if minutes < self._at or minutes >= NOON:
            return 0
        with self._lock:
            if self._load()["day"] == day:
                return 0
        if not self._service.admin_chat_ok():
            if self._unsaid != day:
                self._unsaid = day
                logger.info("PRM: 到样跟进: there is no admin's own chat to tell (ADMIN_WXID); no list today yet")
            return 0
        with self._lock:
            state = self._load()
            state["day"] = day
            self._prune(state, now)
            self._save()
        entries, more, seen = self._pick(now)
        with self._lock:
            state = self._load()
            self._remember(state, seen)
            if entries:
                state["seq"] = int(state["seq"]) + 1
                state["lists"].append({"id": state["seq"], "day": day, "built": now, "sending": None, "sent": None,
                                       "tries": 0, "next": now, "more": more, "text": "", "dropped": False,
                                       "entries": entries})
            self._save()
        if not entries:
            logger.info("PRM: 到样跟进: nobody to follow up today; no list")
            return 0
        logger.info("PRM: 到样跟进: today's list names %d creator(s) (deals %s)%s", len(entries),
                    ",".join(str(e["deal"]) for e in entries), f"; {more} more another day" if more else "")
        return 0

    @staticmethod
    def _remember(state: dict, seen: dict) -> None:
        """The batches ``_pick`` saw (deal → ``{key, made, bills}``) into the deals' records: the same batch keeps its
        marks and gains its waybills; a newer one starts afresh; an older one never replaces a newer record."""
        for deal_id, batch in seen.items():
            key = str(int(deal_id))
            rec = state["deals"].get(key)
            if isinstance(rec, dict) and rec.get("key") == batch["key"]:
                rec.setdefault("bills", {}).update(batch["bills"])
            elif not isinstance(rec, dict) or (_num(rec.get("made")) or 0) <= float(batch["made"]):
                state["deals"][key] = {"key": batch["key"], "made": float(batch["made"]), "bills": dict(batch["bills"]),
                                       "shown": {}, "sent": {}, "muted": False}

    def _prune(self, state: dict, now: float) -> None:
        """Lists sent (or built) more than KEEP_DAYS ago go (KEEP_DAYS + 3 kept at most: a quote of one is matched to
        them); so do a batch's record LIST_MAX_DAYS + 30 days after it was made, a hand order's signature LIST_MAX_DAYS
        after."""
        state["lists"] = [x for x in state["lists"]
                          if now - float(x.get("sent") or x["built"]) <= KEEP_DAYS * DAY][-(KEEP_DAYS + 3):]
        state["deals"] = {k: v for k, v in state["deals"].items()
                          if now - (_num(v.get("made")) or 0) <= (LIST_MAX_DAYS + 30) * DAY}
        state["signed"] = {k: v for k, v in state["signed"].items() if now - float(v["at"]) <= LIST_MAX_DAYS * DAY}

    def _send_due(self, now: float) -> int:
        """The newest list built and not sent yet goes to the admin's chat, only on its own day before noon (else it is
        discarded): ``sending`` written first, ``sent`` (when it really went) after; one left ``sending`` by a stop or a
        failed save may have gone: never sent again (taken as sent).  WeChat not taking it: RETRY_SEC later, TRIES at
        most.  Sent: its creators are marked shown (``AGAIN_DAYS``)."""
        local = time.localtime(now)
        today, minutes = time.strftime("%Y-%m-%d", local), local.tm_hour * 60 + local.tm_min
        with self._lock:
            state = self._load()
            changed = False
            for x in state["lists"]:
                if x.get("sent") is None and _num(x.get("sending")) is not None:
                    x["sent"], x["sending"] = float(x["sending"]), None     # (maybe sent: never twice)
                    self._shown(state, x, float(x["sent"]))
                    changed = True
                    logger.warning("PRM: 到样跟进: the list of %s may have gone before a stop; not sent again", x["day"])
                elif x.get("sent") is None and not x.get("dropped") and (x["day"] != today or minutes >= NOON):
                    x["dropped"] = True
                    changed = True
                    logger.warning("PRM: 到样跟进: the list of %s did not go on its own morning; dropped", x["day"])
            if changed:
                self._save()
            due = [_copy(x) for x in state["lists"] if x.get("sent") is None and not x.get("dropped")
                   and int(x.get("tries") or 0) < TRIES and float(x.get("next") or 0) <= now]
        went = 0
        for lst in due[-1:]:                            # (the newest only)
            text = self.render(lst)
            with self._lock:
                state = self._load()
                kept = self._list(lst["id"])
                if kept is None or kept.get("sent") is not None or kept.get("dropped"):
                    continue
                kept["sending"], kept["text"] = now, text
                for older in state["lists"]:            # (an older list never sent is not sent after a newer one)
                    if older is not kept and older.get("sent") is None and older["built"] < kept["built"]:
                        older["dropped"] = True
                self._save()
            ok = self._service._tell_admin(text)
            at = self._clock()
            with self._lock:
                state = self._load()
                kept = self._list(lst["id"])
                if kept is None:
                    continue
                kept["sending"] = None
                if ok:
                    kept["sent"] = at
                    self._shown(state, kept, at)
                    went += 1
                elif ok is None:
                    kept["dropped"] = True              # (no admin's chat now)
                else:
                    kept["tries"] = int(kept.get("tries") or 0) + 1
                    kept["next"] = at + RETRY_SEC
                    kept["dropped"] = kept["tries"] >= TRIES
                self._save()
                dropped = bool(kept.get("dropped"))
            if ok:
                logger.info("PRM: 到样跟进: the list of %s went to the admin's chat (%d creator(s))", lst["day"],
                            len(lst["entries"]))
            elif dropped:
                logger.error("PRM: 到样跟进: the list of %s did not reach the admin's chat; dropped", lst["day"])
        return went

    def _shown(self, state: dict, lst: dict, at: float) -> None:
        for e in lst["entries"]:
            self._mark(state, e)["shown"] = {"state": e["state"], "at": at}

    @staticmethod
    def _mark(state: dict, entry: dict) -> dict:
        """The deal's record of the entry's batch (``{key, made, bills, shown, sent, muted}``).  An entry of an older
        batch than the one recorded gets a throwaway (its marks are moot; the newer batch's stay); a newer one replaces."""
        key = str(int(entry["deal"]))
        rec = state["deals"].get(key)
        if isinstance(rec, dict) and rec.get("key") == entry["key"]:
            rec.setdefault("shown", {})
            rec.setdefault("sent", {})
            return rec
        if not isinstance(rec, dict) or (_num(rec.get("made")) or 0) <= float(entry.get("made") or 0):
            rec = state["deals"][key] = {"key": entry["key"], "made": float(entry.get("made") or 0), "bills": {},
                                         "shown": {}, "sent": {}, "muted": False}
            return rec
        return {"shown": {}, "sent": {}, "muted": False}

    def _tell_failed(self, now: float) -> int:
        """A line approved from a list that did not go out is told in one line, once (TELL_TRIES, RETRY_SEC apart while
        WeChat does not take it): failed (``FAILED_TEXT``), dropped here before it went (``DROPPED_TEXT``: her side wrote,
        its target changed), cut off by a stop (``MAYBE_TEXT``: maybe sent, it keeps counting as sent).  One that ended
        without reaching her no longer counts as sent for its state: a later list may draft it again."""
        store = self._service.store
        with self._lock:
            todo = [(lst["id"], lst["day"], _copy(e)) for lst in self._load()["lists"] for e in lst["entries"]
                    if isinstance(e.get("done"), dict) and e["done"].get("packet") and not e["done"].get("told")
                    and float(e["done"].get("next") or 0) <= now]
        for list_id, day, entry in todo:
            packet = store.packet(int(entry["done"]["packet"]))
            status = packet["status"] if packet is not None else None
            if status in (APPROVED, SENDING):
                continue
            text, clear = "", False
            if packet is not None and status not in (SENT,):
                name = self._name(entry)
                party = store.party(int(entry["party"]))
                why = self._service.wechat_review.shown(str(packet.get("error") or "")[:160], party,
                                                        int(entry["deal"])) if party is not None else ""
                meta = (packet.get("meta") or {}).get(META) or {}
                if status == FAILED and packet.get("outcome") == UNSURE:
                    text = MAYBE_TEXT.format(day=mmdd(day), n=entry["n"], name=name)
                elif status == FAILED:
                    text, clear = FAILED_TEXT.format(day=mmdd(day), n=entry["n"], name=name, why=why or "没发出去"), True
                elif status == DROPPED and isinstance(meta, dict) and meta.get("dropped"):
                    text, clear = DROPPED_TEXT.format(day=mmdd(day), n=entry["n"], name=name, why=why), True
                elif status == PENDING:
                    text = RETURNED_TEXT.format(day=mmdd(day), n=entry["n"], name=name, why=why or "发送对象变了")
                else:
                    clear = True                        # (dropped by a person, out of date: nothing to say)
            if text:
                ok = self._service._tell_admin(text)
                tries = int(entry["done"].get("tries") or 0) + 1
                if ok is False and tries < TELL_TRIES:
                    with self._lock:
                        kept = self._entry(list_id, entry["n"])
                        if kept is not None and isinstance(kept.get("done"), dict):
                            kept["done"].update(tries=tries, next=now + RETRY_SEC)
                            self._save()
                    continue
                logger.info("PRM: 到样跟进: deal %d: its line did not go out (%s); the admin was told", entry["deal"],
                            status)
            with self._lock:
                state = self._load()
                kept = self._entry(list_id, entry["n"])
                if kept is not None and isinstance(kept.get("done"), dict):
                    kept["done"]["told"] = True
                rec = state["deals"].get(str(int(entry["deal"])))
                went = ((rec.get("sent") or {}).get(entry["state"])
                        if isinstance(rec, dict) and rec.get("key") == entry["key"] else None)
                if clear and isinstance(went, dict) and int(went.get("packet") or 0) == int(entry["done"]["packet"]):
                    rec["sent"].pop(entry["state"], None)      # (only this line's mark: not a later one's)
                self._save()
        return 0

    # ── who is on the list ────────────────────────────────────────────────

    def _pick(self, now: float) -> tuple[list, int, dict]:
        """Today's creators (``_judge``), the most urgent first, MOST at most and LIST_CHARS of message at most:
        ``(entries, how many more another day, the batches seen: deal → {key, made, bills})``."""
        store = self._service.store
        parties = {int(p["id"]): p for p in store.parties()}
        newest: dict[int, dict] = {}
        for deal in store.deals():                      # (oldest first: the newest per party wins)
            newest[int(deal["party_id"])] = deal
        cache = {"hand": [h for h in store.hand_samples(state="filled", limit=1000)],
                 "hellos": store.signed_hellos()}
        with self._lock:
            state = _copy(self._load())
        found, seen = [], {}
        for party_id, deal in newest.items():
            party = parties.get(party_id)
            if party is None:
                continue
            try:
                batch = self._batch(deal, cache, state)
                if batch is None:
                    continue
                seen[int(deal["id"])] = {"key": batch["key"], "made": batch["made"], "bills": batch["bills"]}
                entry = self._judge(party, deal, batch, now, state)
            except Exception:
                logger.exception("PRM: 到样跟进: deal %d could not be looked at", deal["id"])
                continue
            if entry is not None:
                found.append(entry)
        found.sort(key=lambda e: (PRIORITY[e["state"]], -e["rank"], e["deal"]))
        entries = found[:MOST]
        for n, entry in enumerate(entries, 1):
            entry["n"] = n
        more = len(found) - len(entries)
        day = time.strftime("%Y-%m-%d", time.localtime(now))
        while len(entries) > 1 and len(self.render({"day": day, "entries": entries, "more": more})) > LIST_CHARS:
            entries.pop()
            more += 1
        return entries, more, seen

    def _batch(self, deal: dict, cache: dict, state: dict) -> Optional[dict]:
        """Her latest batch of samples: ``{"key", "made", "sent", "signed", "bills"}`` (``signed`` None: no signed
        state the bot knows), or None.  ``key``: the newest sample order's number (the bot's own, ours made by hand, or
        the one this feature recorded for the deal: a hand-made order's row is forgotten after 30 days, its record is
        not); none: the newest waybill (``waybill:<…>``), or a person's 已签收 (``delivered:<…>``).  ``sent``: the latest
        of its waybills (their orders' send times, recorded in ``bills``, else when they went into the deal) and the
        order's own send time; ``signed``: the first signature not older than a day before it."""
        store = self._service.store
        deal_id = int(deal["id"])
        rec = state["deals"].get(str(deal_id)) or {}
        orders = [o for o in store.sample_orders(deal_id=deal_id)
                  if o.get("status") != "DELETED" and o.get("done") not in ("deleted", "gone")]
        hand = [h for h in cache["hand"] if int(h.get("deal_id") or 0) == deal_id]
        cands = [(float(o["made_at"]), str(o["order_no"])) for o in orders]
        cands += [(float(_num(h.get("applied_at")) or h["created_at"]), str(h["order_no"])) for h in hand]
        rec_key = str(rec.get("key") or "")
        if rec_key and not rec_key.startswith(("waybill:", "delivered:")) and _num(rec.get("made")) is not None:
            cands.append((float(rec["made"]), rec_key))
        ships = store.shipments(deal_id)                # (newest first)
        delivered = _num(deal.get("delivered_at")) if deal.get("stage") == "delivered" else None
        known = {str(r["waybill"]) for r in (*orders, *hand) if r.get("waybill")}
        known |= {str(w) for w in rec.get("bills") or {}}
        if cands:
            made, key = max(cands)
            stray = [s for s in ships if str(s["waybill"]) not in known
                     and float(s["created_at"]) > made + STRAY_DAYS * DAY]
            if stray:                                   # (加寄 typed in the console with no order of its own)
                made, key = float(stray[0]["created_at"]), f"waybill:{stray[0]['waybill']}"
        elif ships:
            made, key = float(ships[0]["created_at"]), f"waybill:{ships[0]['waybill']}"
        elif delivered is not None:
            made, key = delivered, f"delivered:{int(delivered)}"
        else:
            return None
        bills = {str(w): float(t) for w, t in (rec.get("bills") or {}).items() if _num(t) is not None} \
            if rec_key == key else {}
        for r in (*orders, *hand):
            if r.get("waybill") and _num(r.get("sent_at")) is not None:
                bills[str(r["waybill"])] = float(r["sent_at"])
        times = [bills.get(str(s["waybill"]), float(s["created_at"])) for s in ships
                 if float(s["created_at"]) >= made - DAY]
        times += [float(o["sent_at"]) for o in orders if str(o["order_no"]) == key
                  and _num(o.get("sent_at")) is not None and o.get("status") in ("SENT", "SIGNED")]
        if not times:
            if delivered is not None and delivered >= made - DAY:
                return {"key": key, "made": made, "sent": delivered, "signed": delivered, "bills": bills}
            return None
        sent = max(times)
        signs = [float(o["signed_at"]) for o in orders if o.get("done") == "signed" and _num(o.get("signed_at"))]
        signs += [float(v["at"]) for v in state["signed"].values() if int(v["deal"]) == deal_id]
        signs += [float(r["signed_at"]) for r in cache["hellos"] if int(r.get("deal_id") or 0) == deal_id
                  and _num(r.get("signed_at")) is not None]
        if delivered is not None:
            signs.append(delivered)
        after = [t for t in signs if t >= sent - DAY]
        return {"key": key, "made": made, "sent": sent, "signed": min(after) if after else None, "bills": bills}

    def _judge(self, party: dict, deal: dict, batch: dict, now: float, state: dict) -> Optional[dict]:
        """Her entry on today's list, or None (see the module's doc, parts 3 and 4)."""
        svc = self._service
        if deal.get("purged_at") or deal.get("stage") not in STAGES:
            return None
        if svc._mode(deal, now) != COPILOT:
            return None
        sent, signed = batch["sent"], batch["signed"]
        if now - sent > LIST_MAX_DAYS * DAY:
            return None
        if signed is None:
            if now - sent < SHIPPED_DAYS * DAY:
                return None
            arrived, heard = sent + ESTIMATE_DAYS * DAY, sent + HEARD_SEC
        else:
            if now - signed < SIGNED_DAYS * DAY:
                return None
            arrived, heard = signed, signed - HEARD_SEC
        rec = state["deals"].get(str(int(deal["id"])))
        mark = rec if isinstance(rec, dict) and rec.get("key") == batch["key"] else {}
        if mark.get("muted"):
            return None
        last = self._side_last(party, deal, sent - DAY, now)
        if last is not None and now - last < RECENT_SEC:
            return None
        if (self._draft_waiting(deal, now) is not None or self._drafting(party, deal) or self._owed(deal)
                or self._returned(deal, sent)):
            return None
        signs = self._signs(deal, sent)
        elapsed = now - arrived
        if not signs and elapsed >= ELAPSED_DUE * DAY:
            kind = DUE
        elif not signs and elapsed >= ELAPSED_NEAR * DAY:
            kind = NEAR
        elif last is None or last < heard:
            kind = NOT_CONFIRMED
        elif not signs and now - last >= QUIET_DAYS * DAY:
            kind = QUIET
        else:
            return None
        went = (mark.get("sent") or {}).get(kind)
        if went is not None and not self._maybe_long_ago(went, now):
            return None                                 # (a line of this list went for it in this batch)
        shown = mark.get("shown") or {}
        if shown.get("state") == kind and now - float(shown.get("at") or 0) < AGAIN_DAYS * DAY:
            return None
        ours = self._ours_last(deal)
        recent_ours = ours is not None and now - ours < OURS_SEC
        if recent_ours and kind != DUE:
            return None
        chat, group, _ = svc._reaching(party, made=True, deal=deal, logistics=True)
        if chat is None:
            return None
        line = LINES[kind]
        if kind == NOT_CONFIRMED and self._said_before(deal, sent, line):
            line = LINES[AFTER_HELLO]
        days = int((now - (signed if signed is not None else sent)) // DAY)
        if signed is not None:
            since = SIGNED_SINCE.format(days=days)
        elif kind in (NEAR, DUE):
            since = SHIPPED_SINCE_LONG.format(days=days, est=int(elapsed // DAY))
        else:
            since = SHIPPED_SINCE.format(days=days)
        label = LABELS[kind].format(since=since, quiet=int((now - (last or now)) // DAY))
        if kind in (NEAR, DUE):
            label += UNSEEN_TAG
        if kind == DUE and recent_ours:
            label += OURS_TAG.format(at=time.strftime("%m-%d %H:%M", time.localtime(ours)))
        streak = self._streak(deal, last, sent)
        label += (GROUP_TAG if group is not None else "") + (STREAK_TAG.format(count=streak) if streak >= 2 else "")
        rank = (now - last) if kind == QUIET else elapsed      # (the longest first: quiet days, else since arrival)
        return {"deal": int(deal["id"]), "party": int(party["id"]), "state": kind, "line": line, "label": label,
                "key": batch["key"], "made": float(batch["made"]), "rank": int(rank // DAY), "chat": str(chat),
                "group": group is not None}

    def _draft_waiting(self, deal: dict, now: float) -> Optional[dict]:
        """The newest draft addressed to her that waits (待审批, approved, being sent, its platform action running), or
        None.  Not a draft to a boss's private chat (PRM_BOSS_DM), nor a system-lane platform step (a 专属佣金 / 专属链接
        step) waiting for 「执行」 more than STEP_STALE_SEC: it would hide her for good."""
        from .service import is_boss_dm               # (the service imports this module)
        for p in self._service.store.deal_packets(int(deal["id"]), statuses=(PENDING, APPROVED, SENDING, EXECUTING)):
            if is_boss_dm(p):
                continue
            if (p["status"] == PENDING and (p.get("meta") or {}).get("lane") == LANE_SYSTEM
                    and p.get("tool", MESSAGE_TOOL) != MESSAGE_TOOL and now - float(p["created_at"]) > STEP_STALE_SEC):
                continue
            return p
        return None

    def _maybe_long_ago(self, went, now: float) -> bool:
        """A line of the list went for her state (the deal's ``sent`` mark: ``{at, packet}``), yet maybe not: its send was
        cut off by a stop and nothing read it back since (``UNSURE``), AGAIN_DAYS ago or more: she may be listed for it
        again.  False for every other (it went, or may still)."""
        if not isinstance(went, dict) or now - float(_num(went.get("at")) or now) < AGAIN_DAYS * DAY:
            return False
        packet = self._service.store.packet(int(_num(went.get("packet")) or 0))
        return packet is not None and packet["status"] == FAILED and packet.get("outcome") == UNSURE

    def _her_chats(self, party: dict, deal: dict) -> list[str]:
        """Her private chat and every chat tied to her deal: the groups linked to it (any of them, a 老板拉的群, one linked
        by hand or by the scan) and her 三方群."""
        chats = [str(party["wxid"])]
        chats += [str(r["chat"]) for r in self._service.store.boss_groups(deal_id=int(deal["id"]))]
        three = (deal.get("three_party") or {}).get("chat")
        if three:
            chats.append(str(three))
        return list(dict.fromkeys(c for c in chats if c))

    def _drafting(self, party: dict, deal: dict) -> bool:
        """A draft job of hers is being written (or waits for the worker) in one of her chats."""
        relay = self._service._relay.store
        return any(relay.latest_open(chat, drafts_only=True, system=False) is not None
                   for chat in self._her_chats(party, deal))

    def _owed(self, deal: dict) -> bool:
        """A line of hers still owed an answer as the other reminders see it: 说了「稍等」以后没下文's open round for her deal,
        her lines in a notice of a draft not written, or read too late."""
        owed = getattr(self._service, "owed_tell", None)
        if owed is not None and owed.on and any(r["deal"] == int(deal["id"])
                                                for r in owed.status()["rounds"].values()):
            return True
        return any(n.get("key") == "missed" or (str(n.get("key") or "").startswith("failed:") and n.get("lines"))
                   for n in deal.get("notices") or [])

    def _returned(self, deal: dict, sent: float) -> bool:
        """A 退样单 verified since the batch went out: the samples are on their way back."""
        return bool(self._service.store.deal_packets(int(deal["id"]), tools=(RETURN_ACTION,), statuses=VERIFIED,
                                                     since=sent - DAY))

    def _signs(self, deal: dict, sent: float) -> list[str]:
        """The signs of selling for us the bot can see: a 专属链接 or 口令 verified on the deal (any batch of it), a 专属佣金
        a boss asked for (PRM_BOSS_ASKS) verified, a 直播手卡 sent since the batch went out, a live time on the deal."""
        store = self._service.store
        out = []
        for p in store.deal_packets(int(deal["id"]), tools=(*LINK_ACTIONS, COMMISSION_ACTION), statuses=VERIFIED):
            if p.get("tool") in LINK_ACTIONS:
                out.append(LINK_ACTIONS[p["tool"]])
            elif (p.get("meta") or {}).get("boss_ask"):
                out.append("老板要的专属佣金")
        for p in store.deal_packets(int(deal["id"]), statuses=(SENT,), since=sent - DAY):
            if any(handcards.is_card_file((a or {}).get("name")) for a in p.get("attachments") or []):
                out.append("手卡")
        if live_slot(deal):
            out.append("直播时间")
        return out

    def _said_before(self, deal: dict, sent: float, line: str) -> bool:
        """The 签收后问一句 went out to her for this batch, or these very words did."""
        from .service import SIGNED                     # (the service imports this module)
        for p in self._service.store.deal_packets(int(deal["id"]), statuses=(SENT,), since=sent - DAY):
            final = p["final_text"] if p.get("final_text") is not None else p["text"]
            if (p.get("meta") or {}).get(SIGNED) or str(final or "").strip() == line:
                return True
        return False

    def _ours(self, deal: dict) -> list[float]:
        """When each line of ours to her went, newest first: drafts sent (the 签收后问一句, a shipping notice, a follow-up
        too; one cut off by a stop: maybe sent), lines typed by hand, holding replies.  Never a draft to a boss's private
        chat, nor a sample order approved with nothing to say."""
        store = self._service.store
        times = []
        for p in store.outcomes(int(deal["id"]), limit=30):
            final = p["final_text"] if p.get("final_text") is not None else p["text"]
            went = (p["status"] == SENT and p.get("outcome") != NOTHING_SENT) or (
                p["status"] == FAILED and p.get("outcome") == UNSURE)
            if went and (str(final or "").strip() or p.get("attachments")):
                times.append(float(p.get("sent_at") or p.get("decided_at") or 0))
        times += [float(ev["at"]) for ev in store.events(int(deal["id"]), limit=50,
                                                         kinds=("operator_message", "holding_reply"))]
        return sorted((t for t in times if t), reverse=True)

    def _ours_last(self, deal: dict) -> Optional[float]:
        ours = self._ours(deal)
        return ours[0] if ours else None

    def _streak(self, deal: dict, last: Optional[float], sent: float) -> int:
        """How many lines of ours went to her since her side's last line (since a day before the batch went out when
        her side never wrote)."""
        since = last if last is not None else sent - DAY
        return sum(1 for t in self._ours(deal) if t > since)

    def _side_last(self, party: dict, deal: dict, floor: float, now: float) -> Optional[float]:
        """When her side last wrote (this PC's clock), as far as the bot can tell: anybody not us and not a boss, in her
        private chat or a chat tied to her deal (``_her_chats``).  Read where the bot keeps the messages: its message
        archive (the route stored every line it handled; WeChat's time, from ``floor`` on), the deal's lines of her
        三方群 (``group_line`` events of hers or a member's), a linked group's kept lines of her side or its members, and
        the deal's ``last_message_at`` (hers, her side's).  None: nothing known."""
        svc = self._service
        store = svc.store
        times = []
        mine = _num((store.deal(int(deal["id"])) or deal).get("last_message_at"))
        if mine:
            times.append(svc._local(mine))
        for ev in store.events(int(deal["id"]), limit=200, kinds=("group_line",), since=floor - DAY):
            detail = ev.get("detail") or {}
            if detail.get("who") in ("creator", "member"):
                times.append(float(_num(detail.get("at")) or ev["at"]))
        chats = self._her_chats(party, deal)
        from .boss_groups import BOSS, HER_SIDE, MEMBER, US     # (the service imports this module)
        for chat in chats:
            if not chat.endswith("@chatroom"):
                continue
            row = store.boss_group(chat) or {}
            for x in row.get("lines") or []:
                if isinstance(x, dict) and x.get("who") in (MEMBER, HER_SIDE, "她") and _num(x.get("at")):
                    times.append(float(x["at"]))
        stored = getattr(svc.boss_groups, "_stored", None)
        if callable(stored):
            groups = svc.boss_groups
            own = str(groups._own() or "")
            admin = str(getattr(svc.wechat_review, "admin", "") or "")
            skew = float(getattr(svc, "_skew", 0.0) or 0.0)
            for chat in chats:
                try:
                    rows = stored(chat, int(floor - skew), until_ts=int(now - skew) + 120, limit=200) or []
                except Exception:
                    logger.debug("PRM: 到样跟进: the message archive could not be read for a chat", exc_info=True)
                    continue
                row = store.boss_group(chat) or {} if chat.endswith("@chatroom") else {}
                for m in rows:
                    sender = str(m.get("sender_id") or "")
                    if not sender or sender in (own, admin, chat if chat.endswith("@chatroom") else ""):
                        continue
                    if int(_num(m.get("msg_type")) or 1) == 10000:
                        continue                        # (WeChat's own lines)
                    if chat.endswith("@chatroom") and groups.who(row, sender, str(m.get("sender_name") or "")) in (
                            BOSS, US) and sender != str(party["wxid"]):
                        continue
                    at = _num(m.get("timestamp"))
                    if at:
                        times.append(svc._local(at))
        times = [t for t in times if t <= now + 120]
        return max(times) if times else None

    # ── the message ───────────────────────────────────────────────────────

    def _name(self, entry: dict) -> str:
        """Her 称呼 as the admin's other notices show it (``WechatReview.creator_name``)."""
        svc = self._service
        party = svc.store.party(int(entry["party"]))
        if party is None:
            return "她"
        return svc.wechat_review.creator_name(party, int(entry["deal"]))

    def _place(self, chat: str, group: Optional[dict], party: dict, deal: dict) -> str:
        """Where a line goes as the answers say it: 她的私聊, or 群「<名字>」 (the backend's name now, else its row's,
        masked as the other notices mask it)."""
        chat = str(chat or "")
        if not chat.endswith("@chatroom"):
            return PLACE_PRIVATE
        svc = self._service
        review = svc.wechat_review
        named = svc.boss_groups.group_named(chat)
        row = group or svc.store.boss_group(chat) or {}
        name = (review.shown(named, party, deal.get("id")) if named else "") or review.shown(
            str(row.get("name") or ""), party, deal.get("id"))
        return PLACE_GROUP.format(group=name) if name else PLACE_GROUP_NONAME

    def render(self, lst: dict) -> str:
        """The list as the admin's chat gets it (names as they are now; a line sent or a creator muted says so)."""
        entries = lst["entries"]
        rows = [HEAD.format(day=mmdd(lst["day"]), count=len(entries))]
        for e in entries:
            done = e.get("done") if isinstance(e.get("done"), dict) else {}
            live = self._live(done)
            tag = ((MAYBE_TAG if live["status"] == FAILED else DONE_TAG) if live is not None
                   else MUTED_TAG if done.get("muted") else "")
            rows.append(ROW.format(n=e["n"], name=self._name(e), label=e["label"]) + tag)
            rows.append(LINE_ROW.format(line=e["line"]))
        if int(lst.get("more") or 0):
            rows.append(MORE.format(count=int(lst["more"])))
        rows.append(footer([int(e["n"]) for e in entries]))
        return "\n".join(rows)

    # ── the admin's answers (src/admin.py) ────────────────────────────────

    def admin_command(self, text, msg: Optional[dict] = None) -> Optional[Callable[[], str]]:
        """The command ``text`` is (``run()`` answers it), or None: a 「跟进 …」 typed in the admin's own chat (or written
        while quoting a list: that list's numbers); without ``msg`` (the relay asking) only the words count.  A bare
        number quoting a list is no answer: one line says so (QUOTE_WORD)."""
        if not self.on:
            return None
        svc = self._service
        how = message_how(msg, svc.wechat_review.admin, svc.store)
        if how is None:
            return None
        if how == "voice":                              # (「[语音] 跟进 1」: heard, maybe wrong; never acted on)
            heard = _VOICE.match(str(text or "").strip())
            text = heard.group(1) if heard else text
        quoted = None
        if how == "quote":
            q = _norm((msg or {}).get("quoted_content"))
            quoted = q if q.startswith("到样跟进 ") else None
            how = ""                                    # (a whole 「跟进 …」 quoting another message: typed text)
        parsed = parse(text)
        if parsed is None:
            if quoted is not None and _BARE.match(str(text or "").strip()):
                return lambda: QUOTE_WORD
            return None
        if how:
            return lambda: TYPE_TEXT
        if parsed["more"]:
            return lambda: MORE_TEXT
        return lambda: self._run(parsed, msg, quoted)

    def _run(self, parsed: dict, msg: Optional[dict], quoted: Optional[str]) -> str:
        try:
            return self._answer(parsed, msg, quoted)
        except Exception:
            logger.exception("PRM: 到样跟进: the admin's answer failed")
            return ERROR_TEXT

    def _target(self, lists: list, msg: Optional[dict], quoted: Optional[str], now: float) -> tuple:
        """``(the list answered, None)`` or ``(None, the answer saying why none)``: a quote matched by its text to
        exactly one kept list (a quote of a line about one of its lines, 「到样跟进 12-02 第 1 位…」: the one list of that
        day), and only the newest; un-quoted, the newest when written MARGIN_SEC or more after it went (with no older
        list, from MARGIN_SEC before it)."""
        newest = lists[-1]
        if quoted is not None:
            told = _TOLD.match(quoted)                  # (the line about one of its lines: the list of that day)
            found = ([x for x in lists if mmdd(x["day"]) == told.group(1)] if told
                     else [x for x in lists if self._quotes(quoted, x)])
            if len(found) != 1:
                return None, QUOTE_UNKNOWN.format(days=KEEP_DAYS)
            if int(found[0]["id"]) != int(newest["id"]):
                old = found[0]["day"]
                return None, (OLD_LIST_SAME.format(old=mmdd(old)) if old == newest["day"]
                              else OLD_LIST.format(old=mmdd(old), new=mmdd(newest["day"])))
            return newest, None
        written = _num((msg or {}).get("timestamp"))
        written = self._service._local(written) if written else now
        delta = written - float(newest["sent"])
        if delta >= MARGIN_SEC or (len(lists) == 1 and delta > -MARGIN_SEC):
            return newest, None
        return None, (ASK_QUOTE_BEFORE if delta <= -MARGIN_SEC else ASK_QUOTE_NEAR).format(day=mmdd(newest["day"]))

    @staticmethod
    def _quotes(quoted: str, lst: dict) -> bool:
        """Is ``quoted`` (a quote's text, ``_norm``) this list's text as it was sent, or as 「跟进」 showed it again
        (``shown``: whole, or its start as WeChat cuts a long quote)?"""
        for text in (lst.get("text"), *(lst.get("shown") or [])):
            sent = _norm(text)
            if sent and (quoted == sent or (len(quoted) >= QUOTE_MIN and sent.startswith(quoted))):
                return True
        return False

    def _answer(self, parsed: dict, msg: Optional[dict], quoted: Optional[str]) -> str:
        svc = self._service
        now = self._clock()
        age = message_age(msg, now, getattr(svc, "_local", None))
        if age is not None:
            logger.info("PRM: 到样跟进: an answer read %.0f s after it was written; not acted on", age)
            return TOO_OLD_TEXT.format(minutes=max(1, int(round(age / 60))))
        with self._lock:
            lists = _copy([x for x in self._load()["lists"] if x.get("sent") is not None
                           and now - float(x["sent"]) <= KEEP_DAYS * DAY])
        lists.sort(key=lambda x: (float(x["sent"]), int(x["id"])))
        if not lists:
            return NO_LIST.format(at=at_text(self._at))
        target, why = self._target(lists, msg, quoted, now)
        if target is None:
            return why
        if parsed["kind"] == "show":
            text = self.render(target)
            with self._lock:                            # (a quote of it is of this list too: ``_quotes``)
                kept = self._list(target["id"])
                if kept is not None and text not in (kept.get("shown") or []):
                    kept["shown"] = [*(kept.get("shown") or []), text][-5:]
                    self._save()
            return text
        if parsed["kind"] == "edit_how":
            return EDIT_HOW.format(n=parsed["numbers"][0])
        if parsed["kind"] == "edit":
            if not parsed["words"]:
                return EDIT_EMPTY.format(n=parsed["numbers"][0])
            if not_a_line(parsed["words"]):
                return EDIT_WHAT.format(n=parsed["numbers"][0])
        replies = []
        count = len(target["entries"])
        for n in parsed["numbers"]:
            entry = next((e for e in target["entries"] if int(e["n"]) == n), None)
            if entry is None:
                replies.append(NO_SUCH.format(n=n, count=count))
            elif parsed["kind"] == "mute":
                replies.append(self._mute(target, entry, now))
            else:
                replies.append(self._send_line(target, entry, parsed["words"] if parsed["kind"] == "edit" else ""))
        return "\n".join(replies)

    def _live(self, done) -> Optional[dict]:
        """The draft a line of the list was approved as while it went, may still go, or maybe went (approved, being
        sent, sent, in 待审批, cut off by a stop); None for none, or one that ended without reaching her (failed,
        dropped: the line may be sent again)."""
        if not isinstance(done, dict) or not done.get("packet"):
            return None
        packet = self._service.store.packet(int(done["packet"]))
        if packet is None:
            return None
        if packet["status"] in (APPROVED, SENDING, SENT, PENDING) or (
                packet["status"] == FAILED and packet.get("outcome") == UNSURE):
            return packet
        return None

    def _already(self, entry: dict, name: str, done: dict) -> str:
        """What a second answer for an entry says ("" when it may act)."""
        live = self._live(done)
        if live is not None and live["status"] == PENDING:
            return WAITS_ALREADY.format(n=entry["n"], name=name, number=live["id"])
        if live is not None and live["status"] == FAILED:
            return MAYBE_ALREADY.format(n=entry["n"], name=name)
        if live is not None:
            return DONE_ALREADY.format(n=entry["n"], name=name, at=hm(done["at"]))
        if isinstance(done, dict) and done.get("muted"):
            return MUTED_ALREADY.format(n=entry["n"], name=name)
        return ""

    def _mute(self, lst: dict, entry: dict, now: float) -> str:
        """「跟进 N 不用」: she is listed no more for this batch; nothing goes to her."""
        name = self._name(entry)
        with self._lock:
            kept = self._entry(lst["id"], entry["n"])
            done = _copy(kept.get("done")) if kept is not None and isinstance(kept.get("done"), dict) else {}
        already = self._already(entry, name, done)
        if already:
            return already
        with self._lock:
            state = self._load()
            kept = self._entry(lst["id"], entry["n"])
            self._mark(state, entry)["muted"] = True
            if kept is not None:
                kept["done"] = {"muted": True, "at": now}
            self._save()
        logger.info("PRM: 到样跟进: deal %d: the admin said 不用; not listed again for this batch", entry["deal"])
        return MUTED.format(n=entry["n"], name=name)

    def _send_line(self, lst: dict, entry: dict, words: str) -> str:
        """「跟进 N」 / 「跟进 N 改 …」: the entry's line (or the admin's ``words``) as an approved draft of the bot's own,
        for the sender thread to send where the reach rules say, unless a guard says no or the place is not the one the
        list showed (the answer says why)."""
        svc = self._service
        store = svc.store
        name = self._name(entry)
        with svc._handle_lock:                         # (her new line, a redraft: one at a time with this)
            with self._lock:
                kept = self._entry(lst["id"], entry["n"])
                done = _copy(kept.get("done")) if kept is not None and isinstance(kept.get("done"), dict) else {}
                confirm = str((kept or {}).get("confirm") or "")
            already = self._already(entry, name, done)
            if already:
                return already
            now = self._clock()
            why, party, deal, reach = self._guard(lst, entry, now)
            if why:
                return NOT_SENT.format(n=entry["n"], name=name, why=why)
            chat, group, how = reach
            shown = str(entry.get("chat") or "")
            if shown and chat != shown and chat != confirm:
                with self._lock:
                    kept = self._entry(lst["id"], entry["n"])
                    if kept is not None:
                        kept["confirm"] = chat
                        self._save()
                was_row = store.boss_group(shown) if shown.endswith("@chatroom") else None
                return PLACE_CHANGED.format(n=entry["n"], name=name, was=self._place(shown, was_row, party, deal),
                                            now=self._place(chat, group, party, deal))
            text = words or entry["line"]
            probe = {"party_id": party["id"], "deal_id": deal["id"], "kind": KIND, "attachments": []}
            problem = svc.edit_problem(probe, text)
            if problem:
                return NOT_SENT.format(n=entry["n"], name=name, why=problem)
            packet_id = self._packet(lst, entry, party, deal, chat, group, how, text, bool(words), now)
            store.add_event(deal["id"], party["id"], EVENT, {
                "packet": packet_id, "state": entry["state"], "list": lst["day"], "n": int(entry["n"]),
                "chars": len(text), "edited": bool(words), "where": "group" if group is not None else "private"},
                actor=ACTOR, now=now)
            with self._lock:
                state = self._load()
                kept = self._entry(lst["id"], entry["n"])
                if kept is not None:
                    kept["done"] = {"packet": packet_id, "at": now}
                self._mark(state, entry)["sent"][entry["state"]] = {"at": now, "packet": packet_id}
                self._save()
        svc._wake.set()
        logger.info("PRM: 到样跟进: deal %d: the admin's 「跟进」 approved packet %d (%s%s)", deal["id"], packet_id,
                    "a group" if group is not None else "her private chat", ", the admin's own words" if words else "")
        return SENT_TO.format(n=entry["n"], name=name, place=self._place(chat, group, party, deal),
                              own=OWN_WORDS if words else "")

    def _guard(self, lst: dict, entry: dict, now: float) -> tuple:
        """Why the entry's line is not sent now ("" none) and her party, deal and reach ``(chat, group, why)``."""
        svc = self._service
        store = svc.store
        party = store.party(int(entry["party"]))
        if party is None or not party.get("active"):
            return WHY_STOPPED, None, None, None
        deal = store.deal(int(entry["deal"]))
        newest = store.deal_of(int(party["id"]), now)
        if deal is None or deal.get("purged_at") or int(newest["id"]) != int(deal["id"]):
            return WHY_GONE, None, None, None
        if deal.get("stage") in STOPPED_STAGES:
            return WHY_STAGE.format(stage=STOPPED_STAGES[deal["stage"]]), None, None, None
        mode = svc._mode(deal, now)
        if mode != COPILOT:
            return (WHY_TAKEOVER if mode == HUMAN else WHY_PAUSED), None, None, None
        built = float(lst["built"])
        last = self._side_last(party, deal, built, now)
        if last is not None and last > built:
            return WHY_WROTE.format(at=hm(last)), None, None, None
        ours = [t for t in self._ours(deal) if t > built]
        if ours:
            return WHY_OURS.format(at=hm(ours[0])), None, None, None
        waiting = self._draft_waiting(deal, now)
        if waiting is not None:
            return WHY_DRAFT.format(number=waiting["id"]), None, None, None
        if self._drafting(party, deal):
            return WHY_DRAFTING, None, None, None
        if svc._send is None:
            return WHY_OFFLINE, None, None, None
        reach = svc._reaching(party, made=True, deal=deal, logistics=True)
        if reach[0] is None:
            return WHY_UNREACHABLE, None, None, None
        return "", party, deal, reach

    def _packet(self, lst: dict, entry: dict, party: dict, deal: dict, chat: str, group: Optional[dict], how: str,
                text: str, edited: bool, now: float) -> int:
        """The approved draft of the bot's own that carries the line (no job: what the bot starts itself, aimed as
        ``_reaching`` says with PRM_LOGISTICS_GROUP's reach, as the 签收后问一句; route ROUTE: no gate counts it;
        ``decided_chat``: a send elsewhere is dropped, ``retargeted``)."""
        from .boss_groups import CHANNEL as GROUP_CHANNEL    # (the service imports this module)
        from .service import REACH_PRIVATE, reach_meta
        meta = {"source": "system", META: {"list": int(lst["id"]), "built": float(lst["built"]), "day": lst["day"],
                                           "n": int(entry["n"]), "state": entry["state"], "line": entry["line"],
                                           "edited": bool(edited)},
                "decided_chat": chat}
        if group is not None:
            meta.update(channel=GROUP_CHANNEL, group_name=str(group.get("name") or "")[:60], group_told=[],
                        **({"group_manual": True} if group.get("manual") else {}), **reach_meta(how))
        elif how == REACH_PRIVATE:
            meta["reach"] = REACH_PRIVATE                # (PRM_REACH_LAST_SPOKE: decided, it stays in her private chat)
        return self._service.store.add_packet(
            deal_id=deal["id"], party_id=party["id"], job_id=None, chat_id=chat, kind=KIND, text=text, attachments=[],
            intent=f"到样跟进：{STATE_NAMES[entry['state']]}", slots={}, stage_proposal="", needs_attention=False,
            reason=f"到样跟进名单 {mmdd(lst['day'])} 第 {entry['n']} 位：管理员在微信里回了「跟进」"
                   + ("，发的是管理员自己写的话" if edited else ""),
            status=APPROVED, route=ROUTE, decided_at=now, meta=meta, tool=MESSAGE_TOOL, now=now)
