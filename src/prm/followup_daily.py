"""到样跟进名单 (PRM_FOLLOWUP_DAILY, default off; 2026-12-01).  The owner (2026-11-28): 「每天早上在微信里给你到样跟进名单
（没说收到、没开播），附起草好的话。」  The boss (2026-11-24): every creator who got samples is followed up; 45 days after the
samples without going live, the samples come back (kb §6, a 退样单).  Nothing reminded the admin day by day about the
creators who hold samples and went quiet.

With the switch on:

1. Once a day (``sweep``, PRM's sender thread) at PRM_FOLLOWUP_DAILY_AT (this PC's clock, 05:00-11:59, default 09:30;
   ``at_of``) the bot builds a list from its own store: no model, no platform, no worker job (``_pick``).  Never twice
   a day (prm_meta STATE ``day``: a restart the same day builds none); a bot that was off at that time builds it once
   when it comes up later that morning, never at noon or after (NOON).  Nobody to list: nothing is sent that day.
2. Who (``_judge``): an active creator's newest deal at 已寄出 / 运输中 / 已签收 (STAGES; 搁置, 结案, a stage past the
   sample, 物流异常: no), in 副驾驶 (人工接管, 暂停: no), not cleaned up (8.2), whose latest batch of samples (``_batch``:
   the deal's newest waybill, or the bot's own order 聚水潭 says went out; the bot's own order's send time when it is
   one of its waybills) 聚水潭 says was signed for (the bot's own order: ``sample_orders.signed_at`` once it counts,
   ``done`` signed; ours made by hand: ``hand_signed``, kept here while the switch is on, or a 签收后问一句 row; a person
   marking the deal 已签收: its ``delivered_at``) SIGNED_DAYS ago or more, or that went out SHIPPED_DAYS ago with no
   signed state (express is 1-4 days here: by then she very likely has them; its 45 days count from an estimated
   signature, sent + ESTIMATE_DAYS, as the weekly report estimates it).  Not when her side wrote in the last RECENT_SEC
   (48 h: a live chat is the drafts' business), a draft of hers waits or is being written (``_busy``), a line of hers is
   still owed an answer as the other reminders see it (``_owed``: 说了「稍等」以后没下文's open round, her lines in a
   notice of a draft not written or read too late), the samples are on their way back (a verified 退样单 since), she is
   unreachable, the batch is older than LIST_MAX_DAYS, or the admin said 「跟进 N 不用」 for this batch.
3. Her state (``_judge``), what the bot can honestly tell apart:
   - DUE 「到 45 天」: ELAPSED_DUE days or more since the signature (estimated when there is none) and no sign of
     selling for us (``_signs``); the line proposes the return (kb §6: 顺丰到付), marked 「到 45 天了：提议退样」;
   - NEAR 「快到 45 天」: ELAPSED_NEAR days or more, no sign;
   - NOT_CONFIRMED 「没说收到」: she wrote nothing about them as far as the bot can tell: no line of hers since HEARD_SEC
     before the signature (a person marks 已签收 right after she says she got them), or with no signed state since
     HEARD_SEC after they went out;
   - QUIET 「收到了没下文」: she wrote since then, then nothing for QUIET_DAYS, and no sign.
   The signs the bot can see (``_signs``): a 专属链接 (dy.channel_goods) or a 口令 (xhs.direct_plan) verified since the
   batch went out, a 直播手卡 sent since, a live date the drafting model wrote into the deal's information (a slot
   named 直播 / 开播 / 上播 with a value that is no 待定).  What it cannot see: whether she went live or sold anything
   (the bot reads no live-stream or sales data; the weekly report reads sales on the worker's side once a week, into
   its own state file, keyed by hashes of the ids: not used here).  The 专属佣金 the chain opens after a signature is
   our own step, no sign of hers.
4. How many: the most urgent first (DUE, NEAR, NOT_CONFIRMED, QUIET; the longest first in each), at most MOST a day,
   the list at most LIST_CHARS (the relay's sends take 1500); a creator shown is not shown again for AGAIN_DAYS unless
   her state changed, never again in a state a line of this list was sent for in this batch (``sent``).
5. The message (``render``): 「到样跟进 12-02（3 位）」, two lines a creator (her 称呼 as the admin's other notices show it:
   ``WechatReview.creator_name``; the state, how long, 「（发群里）」 when her line would go to a group, 「（我们连发 N 条她没
   回）」 when two or more of ours since her last line had no answer), the drafted line (LINES: fixed words, one place;
   NOT_CONFIRMED after the 签收后问一句 went out, or after its own words went once: AFTER_HELLO), and how to answer.  No
   phone number, no address, no id beyond what the name shows.  Sent to the admin's own chat (``PrmService._tell_admin``)
   RETRY_SEC apart until WeChat takes it, TRIES times at most; marks (``shown``) only once it went.
6. The answers (``admin_command``; src/admin.py hands them over while the switch is on): typed in the admin's own chat
   (quoting the list too: a quoted list's numbers are that list's, and one that is not the newest does nothing; quoting
   it, 「1 3」「2 改 …」「2 不用」 without the word do the same):
   「跟进 1 3」 sends those lines, 「跟进 2 改 <你的话>」 sends the admin's words instead, 「跟进 2 不用」 lists her no more for
   this batch, 「跟进」 shows the newest list again.  Unquoted, the numbers are the newest list's, or the one before when
   the line was written before the newest went (WeChat's time on this PC's clock); a list is answered KEEP_DAYS at most.
   A line goes through the normal send path as an approved draft of the bot's own (``_send_line``: no job, route ROUTE so
   no gate counts it, ``meta.followup``): where the bot's reach rules put what it starts itself (``_reaching`` made: her
   private chat, or her linked group), checked again when it goes (``_aim``), PRM_SEND_PACE, its record (the deal's
   EVENT, ``outcomes``: the next draft job is told it went).  Not sent, and the answer says why: she wrote since the list
   was built, a line of ours went to her since, a draft of hers waits or is being written, 人工接管 / 暂停, she was
   stopped, her deal is gone, 搁置 or 结案, she is unreachable, the bot is not connected, the console's checks of the
   words (``edit_problem``), sent already.  One line a creator; a line approved that then does not go out is told in one
   line later (``_tell_failed``).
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
from .store import APPROVED, COPILOT, EXECUTING, FAILED, HUMAN, MESSAGE_TOOL, NOTHING_SENT, PENDING, SENDING, SENT

logger = logging.getLogger(__name__)

SWITCH = "prm_followup_daily"           # the config's fields (PRM_FOLLOWUP_DAILY, PRM_FOLLOWUP_DAILY_AT)
AT_SWITCH = "prm_followup_daily_at"
DEFAULT_AT = "09:30"
EARLIEST = 5 * 60                       # PRM_FOLLOWUP_DAILY_AT: 05:00 at the earliest ...
NOON = 12 * 60                          # ... and before noon; no list is built at noon or after
STATE = "followup_daily"                # prm_meta: {"day", "lists": [...], "deals": {deal: {...}}, "signed": {...}}
EVENT = "followup"                      # the deal's event of a line sent from the list (``EVENT_NAMES``: EVENT_NAME)
EVENT_NAME = "到样跟进：管理员在微信里让发的一句"
ROUTE = "followup"                      # the packet's route: approved by the admin, no gate counts it
META = "followup"                       # the packet's meta: {"day", "n", "state", "line", "edited"}
KIND = "greeting"                       # the packet's kind (寒暄、确认收到)
ACTOR = "admin"                         # the event's actor (合作单指令's: the admin's typed command)

DAY = 86400
SIGNED_DAYS = 3                         # 没说收到: signed this many days ago (the 签收后问一句 is asked within 3 days)
SHIPPED_DAYS = 5                        # no signed state: out this many days counts as arrived (express: 1-4 days)
ESTIMATE_DAYS = 3                       # ... its arrival and its 45 days count from sent + this (the weekly report's)
QUIET_DAYS = 5                          # 收到了没下文: she wrote after they arrived, then nothing this many days
HEARD_SEC = 86400                       # her lines count as about the samples from this long before the signature (a
#                                         person marks 已签收 after she said so), or this long after they went out (none)
ELAPSED_NEAR, ELAPSED_DUE = 35, 45      # 快到 45 天 / 到 45 天 (the boss, 2026-11-24: 45 days, then the samples come back)
RECENT_SEC = 48 * 3600                  # her side wrote this recently: not listed
AGAIN_DAYS = 3                          # shown: not again for this many days unless her state changed
MOST = 8                                # creators a list names at most
LIST_CHARS = 1000                       # ... and its length at most (the relay's sends take 1500, NOTICE_CHARS)
LIST_MAX_DAYS = 90                      # a batch this old is not listed any more (the weekly report still has her)
KEEP_DAYS = 7                           # a list is answered this many days after it went, at most
TRIES = 6                               # a list WeChat does not take is tried this many times ...
RETRY_SEC = 60                          # ... this far apart
TELL_TRIES = 6                          # a line about a send that failed: tried this many times
STAGES = ("shipped", "transit", "delivered")      # 已寄出 / 运输中 / 已签收
STOPPED_STAGES = {"hold": "搁置", "closed": "结案"}
LINK_ACTIONS = {"dy.channel_goods": "专属链接", "xhs.direct_plan": "口令"}
RETURN_ACTION = "jst.return_order"
VERIFIED = (APPROVED, SENDING, SENT)    # a platform draft past its verified execution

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
GROUP_TAG = "（发群里）"
STREAK_TAG = "（我们连发 {count} 条她没回）"
DONE_TAG = "（已发）"
MUTED_TAG = "（不再列）"

SENT_PRIVATE = "{n}. {name}：发到她的私聊{own}"
SENT_GROUP = "{n}. {name}：发到群「{group}」{own}"
SENT_GROUP_NONAME = "{n}. {name}：发到她的群（还没有群名）{own}"
OWN_WORDS = "（你写的话）"
NOT_SENT = "{n}. {name}：没发，{why}"
NO_SUCH = "{n}：这份名单没有第 {n} 位（只有 1–{count}）"
DONE_ALREADY = "{n}. {name}：{at} 已经发过了"
WAITS_ALREADY = "{n}. {name}：那句（#{number}）发送对象变了，退回「待审批」了，请在那里处理"
MUTED_ALREADY = "{n}. {name}：已经回过「不用」，这批样品不再列"
MUTED = "{n}. {name}：这批样品不再列进名单（她那边什么都没发）"
WHY_WROTE = "她 {at} 说话了，她的话照常起草"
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
OLD_PREFIX = "（照 {day} 的名单）"
NO_LIST = "现在没有到样跟进名单（每天 {at} 有要跟进的达人才发）"
OLD_LIST = "你引用的是 {old} 的名单，{new} 的新名单已经发了：编号照新名单，请对着新名单回（什么都没发）"
QUOTE_UNKNOWN = "你引用的到样跟进名单太早了（只认最近 {days} 天里的），什么都没发：请对着最新的名单回"
EDIT_EMPTY = "要发什么？回「跟进 {n} 改 你的话」"
TYPE_TEXT = "「跟进」要打字发（语音不算，免得听错）"
MORE_TEXT = "一条消息只放一个「跟进」、一行写完：都没处理，请分开发"
TOO_OLD_TEXT = "这条「跟进」是 {minutes} 分钟前写的（微信这会儿才读到），太久了，没做：要发的话请再回一次"
ERROR_TEXT = "处理「跟进」的时候出错了（详见日志）：请到控制台看一下"
FAILED_TEXT = "到样跟进 {day} 第 {n} 位（{name}）那句没发出去：{why}"
RETURNED_TEXT = "到样跟进 {day} 第 {n} 位（{name}）那句没发：{why}，退回「待审批」了"
# One line for the admin's 「帮助」 (src/admin.py ``help_text``) while the switch is on
HELP_LINE = ("\n  跟进 编号 / 跟进 编号 改 你的话 / 跟进 编号 不用   到样跟进名单（每天早上发）：发名单上的那句 / 发你写的 / "
             "这批不再列")

_HM = re.compile(r"^(\d{1,2}):(\d{2})$")
_DIGITS = str.maketrans("０１２３４５６７８９", "0123456789")
_NUM = r"[0-9０-９]{1,2}"
_GAP = r"[ \t　]"
_SEND = re.compile(rf"^跟进{_GAP}*({_NUM}(?:(?:{_GAP}|[、，,])+{_NUM})*){_GAP}*$")
_MUTE = re.compile(rf"^跟进{_GAP}*({_NUM}(?:(?:{_GAP}|[、，,])+{_NUM})*){_GAP}*不用$")
_EDIT = re.compile(rf"^跟进{_GAP}*({_NUM}){_GAP}*改成?(?:{_GAP}*[:：])?{_GAP}*(.*)$")
_SHOW = re.compile(r"^跟进$")
_ENDING = re.compile(r"[！!～~]*。?[！!～~]*$")       # a command's ending (admin_commands ``_ENDING``)
_UNSURE_END = "。.…．｡？?"
_QUOTE_PREFIX = re.compile(r"^\s*wxid_[a-zA-Z0-9]+:\s*")
_VOICE = re.compile(r"^\[语音\]\s*(.*)$", re.S)
_BARE = re.compile(r"^[0-9０-９]")                     # (an answer quoting the list may leave 「跟进」 out)
_QUOTED_HEAD = re.compile(r"^到样跟进 (\d{2}-\d{2})（")
_LIVE_SLOT = re.compile(r"直播|开播|上播")
_NO_DATE = re.compile(r"未定|待定|没定|不定|不确定|还没|不知道|暂无|没有|无$|^无")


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


def _numbers(text: str) -> list[int]:
    """The list numbers in 「1 3」「1、3」「１，３」, each once, in order."""
    out: list[int] = []
    for part in re.split(r"[ \t　、，,]+", text.translate(_DIGITS).strip()):
        if part.isdigit() and int(part) not in out:
            out.append(int(part))
    return out


def parse(text) -> Optional[dict]:
    """The 「跟进」 command ``text`` is: ``{"kind": "send" | "edit" | "mute" | "show", "numbers", "words", "more"}``, or
    None (not one: 「跟进一下小美」, a question 「跟进 1？」, hesitating 「跟进 1…」 go where they went before).  ``more``:
    the message has more lines (refused whole)."""
    lines = [line.strip() for line in str(text or "").strip().splitlines()]
    if not lines or not lines[0]:
        return None
    first, more = lines[0], any(line for line in lines[1:])
    m = _EDIT.match(first)
    if m:
        return {"kind": "edit", "numbers": _numbers(m.group(1)), "words": m.group(2).strip(), "more": more}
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


def live_slot(deal: dict) -> bool:
    """A live date the drafting model wrote into the deal's information: a slot named 直播 / 开播 / 上播 whose value says
    a time (not 待定 / 还没 / 不知道 …)."""
    for key, value in (deal.get("slots") or {}).items():
        value = " ".join(str(value or "").split())
        if _LIVE_SLOT.search(str(key)) and value and not _NO_DATE.search(value):
            return True
    return False


def footer(numbers: list[int]) -> str:
    """How to answer (FOOT), with the list's own numbers."""
    some = " ".join(str(n) for n in numbers[:2]) if len(numbers) > 1 else str(numbers[0])
    one = numbers[1] if len(numbers) > 1 else numbers[0]
    return FOOT.format(some=some, which="两句" if len(numbers) > 1 else "句", one=one)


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
                 and _num(x.get("built")) is not None and isinstance(x.get("day"), str)]
        deals = {str(k): v for k, v in (raw.get("deals") or {}).items() if isinstance(v, dict)}
        signed = {str(k): v for k, v in (raw.get("signed") or {}).items()
                  if isinstance(v, dict) and _num(v.get("at")) is not None and _num(v.get("deal")) is not None}
        self._state = {"day": str(raw.get("day") or ""), "lists": lists, "deals": deals, "signed": signed}
        return self._state

    def _save(self) -> None:
        self._service.store.set_meta_value(STATE, json.dumps(self._state, ensure_ascii=False, sort_keys=True))

    def status(self) -> dict:
        """``{"day", "lists": [{"day", "sent", "entries"}]}``: what is kept now (tests, the log)."""
        with self._lock:
            state = self._load() if self.on else {"day": "", "lists": []}
            return json.loads(json.dumps({"day": state["day"], "lists": state["lists"]}))

    # ── the hook (PrmService._hand_signed; never raising) ─────────────────

    def hand_signed(self, number: str, row: dict, info: dict, now: float) -> None:
        """One of ours made by hand, its waybill in her deal, signed for in 聚水潭 (the 签收后问一句 keeps it only while its
        own switch is on): its signature kept here (聚水潭's time, else now), once."""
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
        restart, or a list that cannot be built, never builds a second)."""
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
        entries, more = self._pick(now)
        if not entries:
            logger.info("PRM: 到样跟进: nobody to follow up today; no list")
            return 0
        with self._lock:
            state = self._load()
            state["lists"].append({"day": day, "built": now, "sent": None, "tries": 0, "next": now, "more": more,
                                   "entries": entries})
            self._save()
        logger.info("PRM: 到样跟进: today's list names %d creator(s) (deals %s)%s", len(entries),
                    ",".join(str(e["deal"]) for e in entries), f"; {more} more another day" if more else "")
        return 0

    def _prune(self, state: dict, now: float) -> None:
        """Lists sent more than KEEP_DAYS ago (or never sent, built that long ago) go; so do a batch's marks and a hand
        order's signature LIST_MAX_DAYS after."""
        state["lists"] = [x for x in state["lists"]
                          if now - float(x.get("sent") or x["built"]) <= KEEP_DAYS * DAY][-3:]
        state["deals"] = {k: v for k, v in state["deals"].items()
                          if now - (_num(v.get("batch")) or 0) <= (LIST_MAX_DAYS + KEEP_DAYS) * DAY}
        state["signed"] = {k: v for k, v in state["signed"].items() if now - float(v["at"]) <= LIST_MAX_DAYS * DAY}

    def _send_due(self, now: float) -> int:
        """A list built and not sent yet goes to the admin's chat (RETRY_SEC apart, TRIES at most; then dropped, the log
        says so).  Sent: its creators are marked shown (``AGAIN_DAYS``)."""
        with self._lock:
            due = [json.loads(json.dumps(x)) for x in self._load()["lists"] if x.get("sent") is None
                   and int(x.get("tries") or 0) < TRIES and float(x.get("next") or 0) <= now]
        went = 0
        for lst in due[-1:]:                            # (the newest only: an older unsent one is not worth it)
            text = self.render(lst)
            ok = self._service._tell_admin(text)
            with self._lock:
                state = self._load()
                kept = next((x for x in state["lists"] if x["built"] == lst["built"]), None)
                if kept is None or kept.get("sent") is not None:
                    continue
                if ok:
                    kept["sent"] = now
                    for e in kept["entries"]:
                        mark = self._mark(state, e["deal"], e["batch"])
                        mark["shown"] = {"state": e["state"], "at": now}
                    went += 1
                elif ok is None:
                    kept["tries"] = TRIES               # (no admin's chat now: dropped)
                else:
                    kept["tries"] = int(kept.get("tries") or 0) + 1
                    kept["next"] = now + RETRY_SEC
                for older in state["lists"]:            # (an older list never sent is not sent after a newer one)
                    if older is not kept and older.get("sent") is None and older["built"] < kept["built"]:
                        older["tries"] = TRIES
                self._save()
            if ok:
                logger.info("PRM: 到样跟进: the list of %s went to the admin's chat (%d creator(s))", lst["day"],
                            len(lst["entries"]))
            elif int(lst.get("tries") or 0) + 1 >= TRIES or ok is None:
                logger.error("PRM: 到样跟进: the list of %s did not reach the admin's chat; dropped", lst["day"])
        return went

    @staticmethod
    def _mark(state: dict, deal_id, batch) -> dict:
        """The deal's marks for this batch (``{"batch", "shown", "sent", "muted"}``): a new batch starts afresh."""
        key = str(int(deal_id))
        mark = state["deals"].get(key)
        if not isinstance(mark, dict) or _num(mark.get("batch")) != float(batch):
            mark = state["deals"][key] = {"batch": float(batch), "shown": {}, "sent": {}, "muted": False}
        mark.setdefault("sent", {})
        mark.setdefault("shown", {})
        return mark

    def _tell_failed(self, now: float) -> int:
        """A line approved from a list that did not go out (failed, sent back to 待审批 by a changed target) is told in one
        line, once (TELL_TRIES while WeChat does not take it).  One that ended without reaching her (failed, expired,
        dropped) no longer counts as sent for its state: a later list may draft it again."""
        store = self._service.store
        with self._lock:
            todo = [(lst["day"], dict(e)) for lst in self._load()["lists"] for e in lst["entries"]
                    if isinstance(e.get("done"), dict) and e["done"].get("packet") and not e["done"].get("told")]
        for day, entry in todo:
            packet = store.packet(int(entry["done"]["packet"]))
            told = None
            if packet is None or packet["status"] == SENT:
                told = True                             # (gone, or out: nothing to say)
            elif packet["status"] in (FAILED, PENDING):
                name = self._name(entry)
                party = store.party(int(entry["party"])) or None
                shown = self._service.wechat_review.shown    # (a group's name, an id in an error: as the notices mask)
                if packet["status"] == FAILED:
                    why = shown(str(packet.get("error") or "")[:120] or "没发出去", party, int(entry["deal"]))
                    text = FAILED_TEXT.format(day=mmdd(day), n=entry["n"], name=name, why=why)
                else:
                    why = str((packet.get("meta") or {}).get("hold") or "发送对象变了").replace("，请再看一眼", "")
                    text = RETURNED_TEXT.format(day=mmdd(day), n=entry["n"], name=name,
                                                why=shown(why, party, int(entry["deal"])))
                ok = self._service._tell_admin(text)
                tries = int(entry["done"].get("tries") or 0) + 1
                told = True if ok or ok is None or tries >= TELL_TRIES else None
                if told is None:
                    with self._lock:
                        kept = self._entry(day, entry["n"])
                        if kept is not None and isinstance(kept.get("done"), dict):
                            kept["done"]["tries"] = tries
                            self._save()
                    continue
                logger.info("PRM: 到样跟进: deal %d: its line did not go out (%s); the admin was told", entry["deal"],
                            packet["status"])
            elif packet["status"] in (APPROVED, SENDING):
                continue
            else:
                told = True
            with self._lock:
                state = self._load()
                kept = self._entry(day, entry["n"])
                if kept is not None and isinstance(kept.get("done"), dict):
                    kept["done"]["told"] = True
                if packet is not None and packet["status"] not in (SENT, PENDING):
                    # (it never reached her: a later list may draft this state's line for her again)
                    mark = state["deals"].get(str(int(entry["deal"])))
                    if isinstance(mark, dict) and _num(mark.get("batch")) == float(entry["batch"]):
                        (mark.get("sent") or {}).pop(entry["state"], None)
                self._save()
        return 0

    def _entry(self, day: str, n: int) -> Optional[dict]:
        for lst in self._load()["lists"]:
            if lst["day"] == day:
                return next((e for e in lst["entries"] if int(e["n"]) == int(n)), None)
        return None

    # ── who is on the list ────────────────────────────────────────────────

    def _pick(self, now: float) -> tuple[list, int]:
        """Today's creators (``_judge``), the most urgent first, MOST at most and LIST_CHARS of message at most:
        ``(entries, how many more another day)``."""
        store = self._service.store
        parties = {int(p["id"]): p for p in store.parties()}
        newest: dict[int, dict] = {}
        for deal in store.deals():                      # (oldest first: the newest per party wins)
            newest[int(deal["party_id"])] = deal
        cache = {"hand": [h for h in store.hand_samples(state="filled", limit=1000)],
                 "hellos": store.signed_hellos()}
        with self._lock:
            state = json.loads(json.dumps(self._load()))
        found = []
        for party_id, deal in newest.items():
            party = parties.get(party_id)
            if party is None:
                continue
            try:
                entry = self._judge(party, deal, now, cache, state)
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
        while len(entries) > 1 and len(self.render({"day": time.strftime("%Y-%m-%d", time.localtime(now)),
                                                    "entries": entries, "more": more})) > LIST_CHARS:
            entries.pop()
            more += 1
        return entries, more

    def _batch(self, deal: dict, cache: dict, state: dict) -> Optional[dict]:
        """Her latest batch of samples: ``{"sent", "signed"}`` (``signed`` None: no signed state the bot knows), or None.
        ``sent``: the newest of the deal's waybills (the bot's own order's or ours made by hand's send time when it is
        one of theirs, else when it went into the deal) and the bot's own orders 聚水潭 says went out; a deal marked
        已签收 by a person with neither: then.  ``signed``: the first signature not older than a day before it."""
        store = self._service.store
        deal_id = int(deal["id"])
        orders = [o for o in store.sample_orders(deal_id=deal_id)
                  if o.get("status") != "DELETED" and o.get("done") not in ("deleted", "gone")]
        hand = [h for h in cache["hand"] if int(h.get("deal_id") or 0) == deal_id]
        bills = {str(r["waybill"]): float(r["sent_at"]) for r in (*orders, *hand)
                 if r.get("waybill") and _num(r.get("sent_at")) is not None}
        times = [bills.get(str(s["waybill"]), float(s["created_at"])) for s in store.shipments(deal_id)]
        times += [float(o["sent_at"]) for o in orders if _num(o.get("sent_at")) is not None
                  and o.get("status") in ("SENT", "SIGNED")]
        delivered = _num(deal.get("delivered_at")) if deal.get("stage") == "delivered" else None
        if not times:
            return {"sent": delivered, "signed": delivered} if delivered is not None else None
        sent = max(times)
        signs = [float(o["signed_at"]) for o in orders if o.get("done") == "signed" and _num(o.get("signed_at"))]
        signs += [float(v["at"]) for v in state["signed"].values() if int(v["deal"]) == deal_id]
        signs += [float(r["signed_at"]) for r in cache["hellos"] if int(r.get("deal_id") or 0) == deal_id
                  and _num(r.get("signed_at")) is not None]
        if delivered is not None:
            signs.append(delivered)
        after = [t for t in signs if t >= sent - DAY]
        return {"sent": sent, "signed": min(after) if after else None}

    def _judge(self, party: dict, deal: dict, now: float, cache: dict, state: dict) -> Optional[dict]:
        """Her entry on today's list, or None (see the module's doc, parts 2 and 3)."""
        svc = self._service
        if deal.get("purged_at") or deal.get("stage") not in STAGES:
            return None
        if svc._mode(deal, now) != COPILOT:
            return None
        batch = self._batch(deal, cache, state)
        if batch is None or now - batch["sent"] > LIST_MAX_DAYS * DAY:
            return None
        sent, signed = batch["sent"], batch["signed"]
        if signed is None:
            if now - sent < SHIPPED_DAYS * DAY:
                return None
            arrived, heard = sent + ESTIMATE_DAYS * DAY, sent + HEARD_SEC
        else:
            if now - signed < SIGNED_DAYS * DAY:
                return None
            arrived, heard = signed, signed - HEARD_SEC
        mark = state["deals"].get(str(int(deal["id"])))
        if not isinstance(mark, dict) or _num(mark.get("batch")) != float(sent):
            mark = {}
        if mark.get("muted"):
            return None
        last = _num(deal.get("last_message_at"))
        last = svc._local(last) if last else None
        if last is not None and now - last < RECENT_SEC:
            return None
        if self._busy(party, deal) or self._owed(deal) or self._returned(deal, sent):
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
        if kind in (mark.get("sent") or {}):
            return None                                 # (a line of this list went for it in this batch)
        shown = mark.get("shown") or {}
        if shown.get("state") == kind and now - float(shown.get("at") or 0) < AGAIN_DAYS * DAY:
            return None
        chat, group, _ = svc._reaching(party, made=True, deal=deal)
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
        streak = self._streak(deal, last, sent)
        label += (GROUP_TAG if group is not None else "") + (STREAK_TAG.format(count=streak) if streak >= 2 else "")
        rank = (now - last) if kind == QUIET else elapsed      # (the longest first: quiet days, else since arrival)
        return {"deal": int(deal["id"]), "party": int(party["id"]), "state": kind, "line": line, "label": label,
                "batch": float(sent), "rank": int(rank // DAY)}

    def _busy(self, party: dict, deal: dict) -> bool:
        """A draft of hers waits (待审批, approved, being sent, its platform action running) or is being written."""
        svc = self._service
        if svc.store.deal_packets(int(deal["id"]), statuses=(PENDING, APPROVED, SENDING, EXECUTING)):
            return True
        chats = {str(party["wxid"])} | {str(r["chat"]) for r in svc.store.boss_groups(deal_id=int(deal["id"]))}
        return any(svc._relay.store.latest_open(chat, drafts_only=True, system=False) is not None for chat in chats)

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
        """The signs of selling for us the bot can see since the batch went out: a 专属链接 or 口令 verified, a 直播手卡
        sent, a live date on the deal (``live_slot``)."""
        out = []
        for p in self._service.store.deal_packets(int(deal["id"]), since=sent - DAY):
            if p.get("tool") in LINK_ACTIONS and p["status"] in VERIFIED:
                out.append(LINK_ACTIONS[p["tool"]])
            elif p["status"] == SENT and any(handcards.is_card_file((a or {}).get("name"))
                                             for a in p.get("attachments") or []):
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

    def _streak(self, deal: dict, last: Optional[float], sent: float) -> int:
        """How many lines of ours went to her since her last line (since a day before the batch went out when she never
        wrote): drafts sent, lines typed by hand, holding replies."""
        since = last if last is not None else sent - DAY
        store = self._service.store
        count = 0
        for p in store.outcomes(int(deal["id"]), limit=20):
            final = p["final_text"] if p.get("final_text") is not None else p["text"]
            if (p["status"] == SENT and p.get("outcome") != NOTHING_SENT and float(p.get("sent_at") or 0) > since
                    and (str(final or "").strip() or p.get("attachments"))):
                count += 1
        count += sum(1 for ev in store.events(int(deal["id"]), limit=50, kinds=("operator_message", "holding_reply"))
                     if float(ev["at"]) > since)
        return count

    # ── the message ───────────────────────────────────────────────────────

    def _name(self, entry: dict) -> str:
        """Her 称呼 as the admin's other notices show it (``WechatReview.creator_name``)."""
        svc = self._service
        party = svc.store.party(int(entry["party"]))
        if party is None:
            return "她"
        return svc.wechat_review.creator_name(party, int(entry["deal"]))

    def render(self, lst: dict) -> str:
        """The list as the admin's chat gets it (names as they are now; a line sent or a creator muted says so)."""
        entries = lst["entries"]
        rows = [HEAD.format(day=mmdd(lst["day"]), count=len(entries))]
        for e in entries:
            done = e.get("done") if isinstance(e.get("done"), dict) else {}
            tag = DONE_TAG if self._live(done) is not None else MUTED_TAG if done.get("muted") else ""
            rows.append(ROW.format(n=e["n"], name=self._name(e), label=e["label"]) + tag)
            rows.append(LINE_ROW.format(line=e["line"]))
        if int(lst.get("more") or 0):
            rows.append(MORE.format(count=int(lst["more"])))
        rows.append(footer([int(e["n"]) for e in entries]))
        return "\n".join(rows)

    # ── the admin's answers (src/admin.py) ────────────────────────────────

    def admin_command(self, text, msg: Optional[dict] = None) -> Optional[Callable[[], str]]:
        """The command ``text`` is (``run()`` answers it), or None: a 「跟进 …」 typed in the admin's own chat (or written
        while quoting a list: that list's numbers); without ``msg`` (the relay asking) only the words count."""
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
            head = _QUOTED_HEAD.match(_QUOTE_PREFIX.sub("", str((msg or {}).get("quoted_content") or "")).strip())
            quoted = head.group(1) if head else None
            how = ""                                    # (a whole 「跟进 …」 quoting another message: typed text)
        parsed = parse(text)
        if parsed is None and quoted is not None and _BARE.match(str(text or "").strip()):
            parsed = parse(f"跟进 {str(text).strip()}")  # (quoting the list: 「1 3」「2 改 …」「2 不用」 are its answer)
        if parsed is None:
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

    def _answer(self, parsed: dict, msg: Optional[dict], quoted: Optional[str]) -> str:
        svc = self._service
        now = self._clock()
        age = message_age(msg, now, getattr(svc, "_local", None))
        if age is not None:
            logger.info("PRM: 到样跟进: an answer read %.0f s after it was written; not acted on", age)
            return TOO_OLD_TEXT.format(minutes=max(1, int(round(age / 60))))
        with self._lock:
            lists = [x for x in self._load()["lists"] if x.get("sent") is not None
                     and now - float(x["sent"]) <= KEEP_DAYS * DAY]
            lists = json.loads(json.dumps(lists))
        if not lists:
            return NO_LIST.format(at=at_text(self._at))
        current, prefix = lists[-1], ""
        if quoted is not None:
            target = next((x for x in reversed(lists) if mmdd(x["day"]) == quoted), None)
            if target is None:
                return QUOTE_UNKNOWN.format(days=KEEP_DAYS)
            if target is not current:
                return OLD_LIST.format(old=mmdd(target["day"]), new=mmdd(current["day"]))
        else:
            target = current
            written = _num((msg or {}).get("timestamp"))
            if written and len(lists) > 1 and svc._local(written) < float(current["sent"]):
                target = lists[-2]                      # (written before the newest list went: the one before)
                prefix = OLD_PREFIX.format(day=mmdd(target["day"]))
        if parsed["kind"] == "show":
            return self.render(target)
        if parsed["kind"] == "edit":
            if not parsed["words"]:
                return EDIT_EMPTY.format(n=parsed["numbers"][0])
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
        body = "\n".join(replies)
        return f"{prefix}\n{body}" if prefix else body

    def _live(self, done: dict) -> Optional[dict]:
        """The draft a line of the list was approved as while it went or may still go (approved, being sent, sent, sent
        back to 待审批); None for none, or for one that ended without reaching her (failed, expired, dropped: the line
        may be sent again)."""
        if not isinstance(done, dict) or not done.get("packet"):
            return None
        packet = self._service.store.packet(int(done["packet"]))
        return packet if packet is not None and packet["status"] in (APPROVED, SENDING, SENT, PENDING) else None

    def _already(self, entry: dict, name: str, done: dict) -> str:
        """What a second answer for an entry says ("" when it may act): sent (or going), back in 待审批, muted."""
        live = self._live(done)
        if live is not None and live["status"] == PENDING:
            return WAITS_ALREADY.format(n=entry["n"], name=name, number=live["id"])
        if live is not None:
            return DONE_ALREADY.format(n=entry["n"], name=name, at=hm(done["at"]))
        if done.get("muted"):
            return MUTED_ALREADY.format(n=entry["n"], name=name)
        return ""

    def _mute(self, lst: dict, entry: dict, now: float) -> str:
        """「跟进 N 不用」: she is listed no more for this batch; nothing goes to her."""
        name = self._name(entry)
        with self._lock:
            kept = self._entry(lst["day"], entry["n"])
            done = dict(kept.get("done")) if kept is not None and isinstance(kept.get("done"), dict) else {}
        already = self._already(entry, name, done)
        if already:
            return already
        with self._lock:
            state = self._load()
            kept = self._entry(lst["day"], entry["n"])
            self._mark(state, entry["deal"], entry["batch"])["muted"] = True
            if kept is not None:
                kept["done"] = {"muted": True, "at": now}
            self._save()
        logger.info("PRM: 到样跟进: deal %d: the admin said 不用; not listed again for this batch", entry["deal"])
        return MUTED.format(n=entry["n"], name=name)

    def _send_line(self, lst: dict, entry: dict, words: str) -> str:
        """「跟进 N」 / 「跟进 N 改 …」: the entry's line (or the admin's ``words``) as an approved draft of the bot's own,
        for the sender thread to send where the reach rules say, unless a guard says no (the answer says why)."""
        svc = self._service
        store = svc.store
        name = self._name(entry)
        with svc._handle_lock:                         # (her new line, a redraft: one at a time with this)
            with self._lock:
                kept = self._entry(lst["day"], entry["n"])
                done = dict(kept.get("done")) if kept is not None and isinstance(kept.get("done"), dict) else {}
            already = self._already(entry, name, done)
            if already:
                return already
            now = self._clock()
            why, party, deal, reach = self._guard(lst, entry, now)
            if why:
                return NOT_SENT.format(n=entry["n"], name=name, why=why)
            chat, group, how = reach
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
                kept = self._entry(lst["day"], entry["n"])
                if kept is not None:
                    kept["done"] = {"packet": packet_id, "at": now}
                self._mark(state, entry["deal"], entry["batch"])["sent"][entry["state"]] = now
                self._save()
        svc._wake.set()
        logger.info("PRM: 到样跟进: deal %d: the admin's 「跟进」 approved packet %d (%s%s)", deal["id"], packet_id,
                    "a group" if group is not None else "her private chat", ", the admin's own words" if words else "")
        own = OWN_WORDS if words else ""
        if group is None:
            return SENT_PRIVATE.format(n=entry["n"], name=name, own=own)
        shown = self._group_shown(chat, group, party, deal)
        if shown:
            return SENT_GROUP.format(n=entry["n"], name=name, group=shown, own=own)
        return SENT_GROUP_NONAME.format(n=entry["n"], name=name, own=own)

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
        last = _num(deal.get("last_message_at"))
        if last and svc._local(last) > built:
            return WHY_WROTE.format(at=hm(svc._local(last))), None, None, None
        ours = self._ours_since(deal, built)
        if ours is not None:
            return WHY_OURS.format(at=hm(ours)), None, None, None
        waiting = store.deal_packets(int(deal["id"]), statuses=(PENDING, APPROVED, SENDING, EXECUTING))
        if waiting:
            return WHY_DRAFT.format(number=waiting[0]["id"]), None, None, None
        if self._busy(party, deal):
            return WHY_DRAFTING, None, None, None
        if svc._send is None:
            return WHY_OFFLINE, None, None, None
        reach = svc._reaching(party, made=True, deal=deal)
        if reach[0] is None:
            return WHY_UNREACHABLE, None, None, None
        return "", party, deal, reach

    def _ours_since(self, deal: dict, since: float) -> Optional[float]:
        """When a line of ours last went to her after ``since`` (a draft sent, a line typed by hand); None for none."""
        store = self._service.store
        times = [float(p["sent_at"]) for p in store.outcomes(int(deal["id"]), limit=20)
                 if p["status"] == SENT and p.get("outcome") != NOTHING_SENT and float(p.get("sent_at") or 0) > since]
        times += [float(ev["at"]) for ev in store.events(int(deal["id"]), limit=20, kinds=("operator_message",))
                  if float(ev["at"]) > since]
        return max(times) if times else None

    def _packet(self, lst: dict, entry: dict, party: dict, deal: dict, chat: str, group: Optional[dict], how: str,
                text: str, edited: bool, now: float) -> int:
        """The approved draft of the bot's own that carries the line (no job: what the bot starts itself, aimed as
        ``_reaching`` says; route ROUTE: no gate counts it; ``decided_chat``: a send elsewhere goes back to 待审批)."""
        from .boss_groups import CHANNEL as GROUP_CHANNEL    # (the service imports this module)
        from .service import REACH_PRIVATE, reach_meta
        meta = {"source": "system", META: {"day": lst["day"], "n": int(entry["n"]), "state": entry["state"],
                                           "line": entry["line"], "edited": bool(edited)},
                "decided_chat": chat}
        if group is not None:
            meta.update(channel=GROUP_CHANNEL, group_name=str(group.get("name") or "")[:60], group_told=[],
                        **({"group_manual": True} if group.get("manual") else {}), **reach_meta(how))
        elif how == REACH_PRIVATE:
            meta["reach"] = REACH_PRIVATE                # (PRM_REACH_LAST_SPOKE: decided, it stays in her private chat)
        return self._service.store.add_packet(
            deal_id=deal["id"], party_id=party["id"], job_id=None, chat_id=chat, kind=KIND, text=text, attachments=[],
            intent=f"到样跟进：{STATE_NAMES[entry['state']]}", slots={},
            stage_proposal="", needs_attention=False,
            reason=f"到样跟进名单 {mmdd(lst['day'])} 第 {entry['n']} 位：管理员在微信里回了「跟进」"
                   + ("，发的是管理员自己写的话" if edited else ""),
            status=APPROVED, route=ROUTE, decided_at=now, meta=meta, tool=MESSAGE_TOOL, now=now)

    def _group_shown(self, chat: str, group: dict, party: dict, deal: dict) -> str:
        """The group's name as the admin's other notices show it (the backend's now, else its row's), masked."""
        svc = self._service
        review = svc.wechat_review
        named = svc.boss_groups.group_named(chat)
        name = review.shown(named, party, deal["id"]) if named else ""
        return name or review.shown(str(group.get("name") or ""), party, deal["id"])
