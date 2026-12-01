"""说了「稍等」以后没下文时提醒管理员 (PRM_OWED_TELL, default off; 2026-11-25, from a real case, every detail invented).

The operator asked (2026-11-25): once automatic replies are on, does the bot just say 「稍等」 and then nothing follows?
It did (a real case of that day): a creator's side asked something in a group, the bot's ack went out by itself, its
draft (a promise to check with the boss and come back) waited for a person, and nothing in the system knew we had
promised to come back.
The operator approves everything in WeChat and never opens the console; the PC runs unattended.

With the switch on:

1. A promise (``judge_packet``, ``judge_hand``; the hooks in PrmService).  A line of ours that went out to a creator's
   chat (her private chat, or a group the bot drafts in: ``BossGroups.is_linked``) and
   - is the bot's own holding reply (``send_holding_replies``: 「收到，我确认一下马上回您」, the 下班时段's and 自动模式's
     words; whatever they say) or the ack after a boss's ask (``send_boss_ask_acks``, PRM_BOSS_ASK_ACK), or
   - is a sent draft (``_deliver``) whose words read as one (``promise_words``: a small, conservative list), or
   - was typed by hand (``on_own_message``, an operator's line) and reads as one by its words.
   Only words make a draft a promise (2026-11-25, the coordinator: many drafts on the PC are marked for a person for
   reasons that have nothing to do with stalling, the fallback model's picture hold, a gate's note; approved with 「1」
   such a draft is a real answer): ``needs_attention`` and its reason only show in the line's detail.
   A line that carries a real answer is never one (``answer_signs``): a platform action's reply (it is sent only once
   the action is verified), a file or a picture with it, a shipping notice's waybill, a link.  Never one: a 开场白, a
   draft to a boss's private chat (PRM_BOSS_DM), a 百应 draft, a line read late (typed while the bot was not reading).
2. A round per chat (``STATE`` in prm_meta, by chat): the first promise opens it, more promises before its line renew
   it (the check moves to OWED_MIN after the newest; the line says since when).  It is settled, silently, by a line of
   ours there that is no promise (``judge_*`` "answer": a draft sent, a line by hand, a picture by hand), a platform
   action of that deal whose reply went out (every round of the deal), her deal stopped, removed, 搁置 or 结案, paused
   by a person, the group no longer drafted in for her, the admin's 「不用提醒 <名字>」 (合作单指令 on, ``dismiss``), or
   another feature telling the admin of that matter after the promise (``told_elsewhere``: PRM_TAKEOVER_TELL's line
   for her deal, PRM_BOSS_AT_TELL's for the group: one matter, one line).  Her own later lines settle nothing, nor does
   a draft that waits for a person (it is what the line names).
3. The check (``sweep``, PRM's sender thread), PRM_OWED_TELL_MIN minutes (MIN_LOW..MIN_HIGH, default DEFAULT_MIN) after
   the newest promise of the round (this PC's clock): still open: one line for the admin's own chat (``first_text``,
   laid out as the other notices: ``notice_lines``); PRM_OWED_TELL_AGAIN_MIN minutes later (0 never, else
   AGAIN_LOW..AGAIN_HIGH; default DEFAULT_AGAIN) still open: one shorter line (``again_text``); then the round is
   dropped.  A line due inside the quiet hours (PRM_OWED_TELL_QUIET, default DEFAULT_QUIET, this PC's clock; empty:
   never held) is held and goes when they end (``quiet_end``): the first line and the second alike, the second's
   minutes counted from when the first went.  The 下班时段 and 自动模式 change nothing of it (creators go live in the
   evening: a promise at 18:30 is told at 18:50).  A round is dropped unsaid STALE_SEC after its newest promise or, held
   by the quiet hours, after the end it was held to, whichever is later (a bot stopped a long time; a round held
   overnight is never dropped for its hold).
4. The line: who (her 称呼 masked as the draft notices mask it: ``WechatReview.creator_name``) and where (私聊, or the
   group as the other notices name one, masked), since when (HH:MM) and how many minutes, what we said (our words cut to
   WORDS_CHARS, masked: ``WechatReview._hide``), what she asked (``WechatReview.her_words``, exactly as the draft
   notices show it; a boss's ask: 「老板交代的」), the waiting draft's reason when it was marked for a person, and what
   waits for the admin: the draft's number and how to answer it as its notification says (told in WeChat, or in the
   console), a platform action running, a draft being written, or nothing.  Several promises in one chat: one line.
5. Nothing ever goes to a creator or a boss from this.  The lines go through the queue of the bot's own lines for the
   admin's chat (BossGroups ``owe`` with TAG: AUTO_TELL_MAX a round, one WeChat did not take tried again, kept across a
   restart while this switch is on, dropped at a start with it off).  What is kept survives a restart with the switch
   on and is dropped at a start with it off.  With no admin's own chat (``PrmService.admin_chat_ok``) nothing is kept
   and nothing sent; on the Mac's edge side nothing of it at all.  The log has deal ids and counts only: never a name,
   never words.
"""

from __future__ import annotations

import json
import logging
import re
import threading
import time
from typing import Callable, Optional

from . import gates
from .deals import effective_mode
from .store import APPROVED, EXECUTING, MESSAGE_TOOL, PAUSED, PENDING

logger = logging.getLogger(__name__)

SWITCH = "prm_owed_tell"               # the config's fields (PRM_OWED_TELL, PRM_OWED_TELL_MIN, PRM_OWED_TELL_AGAIN_MIN)
MIN_SWITCH = "prm_owed_tell_min"
AGAIN_SWITCH = "prm_owed_tell_again_min"
DEFAULT_MIN, MIN_LOW, MIN_HIGH = 20, 5, 240
DEFAULT_AGAIN, AGAIN_LOW, AGAIN_HIGH = 120, 30, 720    # (0: no second line)
STATE = "owed_tell"                    # prm_meta: {chat: {"deal", "party", "first", "last", "count", "who", "words",
#                                        "packet", "job", "boss", "due", "told", "held", "elsewhere"}}
TAG = "owed_tell"                      # BossGroups ``owe``: the lines of this feature (kept while it is on)
WORDS_CHARS = 40                       # our words, her words, the reason: each cut to this many characters
QUIET_SWITCH = "prm_owed_tell_quiet"   # PRM_OWED_TELL_QUIET: no line inside these hours (held until they end)
DEFAULT_QUIET = "23:00-08:00"
STALE_SEC = 24 * 3600                  # a round kept this long after its newest promise (or the end of the quiet hours
#                                        it was held to) is dropped unsaid
ASKED_BACK_SEC = 24 * 3600             # a line by hand: her words are those of the chat's newest draft this recent
STOPPED_STAGES = ("hold", "closed")    # 搁置, 结案: nothing is owed any more
PROMISE, ANSWER = "promise", "answer"  # ``judge_*``: what a line of ours is (None: neither)
BOT, HAND, REVIEWED = "bot", "hand", "reviewed"   # who said it: the bot by itself, an operator by hand, a draft a
#                                                   person approved

HEAD = "{name}{where}在等我们的下文：{when}，{minutes} 分钟了还没回她"
WHEN_ONE = "{at} {who}说了「{words}」"
WHEN_MORE = "{first} 起说了 {count} 次要回她，最近一次 {at} {who}说「{words}」"
WHO = {BOT: "机器人", HAND: "你", REVIEWED: "你批的草稿"}
WHERE_PRIVATE = "（私聊）"
WHERE_GROUP = "（{group}里）"
NO_GROUP_NAME = "一个没有群名的群"
ASKED = "她说的：「{words}」"
ASKED_BOSS = "老板交代的：「{words}」"
REASON = "草稿要注意：{why}"
WAIT_TOLD = "草稿 #{n} 在等你：引用微信里 #{n} 那条通知回 1 就发出（不引用就回「发 {n}」）"
WAIT_TOLD_GROUP = "草稿 #{n} 在等你：引用微信里 #{n} 那条通知回 1 就发到群里（群里的一定要引用）"
WAIT_TOLD_PLATFORM = "草稿 #{n} 在等你：引用微信里 #{n} 那条通知回「执行」（核验成功才发给她）"
WAIT_CONSOLE = "草稿 #{n} 在控制台「待审批」里等你"
WAIT_RUNNING = "#{n} 的平台动作正在执行，核验成功才发给她"
WAIT_APPROVED = "草稿 #{n} 已经批了，还没发出去"
WAIT_DRAFTING = "机器人正在写回她的草稿"
WAIT_NONE = "没有草稿在等：要回她，请直接在微信里回"
DONE_HOW = "回了她（机器人发的、你亲手打的都算）就不再提醒"
DISMISS = "不用回的话：回「不用提醒 {name}」"
AGAIN_HEAD = "{name}{where}还在等我们的下文：{at} 说的「{words}」，到现在 {minutes} 分钟了"
AGAIN_LAST = "这件事不再提醒了"

# What reads as a promise to come back (``promise_words``): a small, conservative list.  Each needs our side doing it
# (「我」「这边」「帮您」…) or a time to come back (「马上」「稍后」…) with a verb of answering; a line that asks her to
# check something (「确认一下：小美…」「您核对一下」) is none.
_PEOPLE = "老板|领导|同事|仓库|运营|负责人|财务|店长|主管|厂家|工厂|上面"
_PROMISES = re.compile("|".join((
    r"稍等|稍候",
    r"(?:马上|稍后|晚点|晚些|待会儿?|等会儿?|一会儿?|回头|随后|尽快|第一时间)(?:再|就)?(?:给您|给你)?"
    r"(?:回复?|答复|告诉|同步|反馈)",
    r"(?:马上|稍后|晚点|晚些|待会儿?|等会儿?|一会儿?|回头|随后|尽快|第一时间)(?:再|就)?(?:发|给|回)(?:您|你)",
    rf"(?:跟|和|找|向)(?:{_PEOPLE}|那边|他们)(?:确认|核实|核对|对|商量|沟通|申请|报备|请示|了解|说)",
    rf"问(?:一下|下|问)?(?:{_PEOPLE})",
    r"(?:我|这边|帮您|给您|替您|我们|我这边)(?:先|再|去|这就|马上|稍后|来|帮您|给您)?"
    r"(?:确认|核实|核对|查|问|对|看|核|了解|打听|申请|争取)(?:一下|下|一查|问|看|看看)(?![：:])",
    r"(?:确认|核实|核对|查|问)(?:一下|下|好|完|清楚)?(?:再|后|了)?(?:就|马上|第一时间)?"
    r"(?:回复?|答复|告诉|给|发|同步|反馈)(?:您|你)",
    rf"等(?:我|这边|我们|{_PEOPLE})(?:确认|核实|问|查|回复|回|消息)",
)))
_LINK = re.compile(r"https?://", re.I)


def switch_on(config) -> bool:
    """PRM_OWED_TELL on and not the Mac's edge side (a config object without it: off)."""
    return (str(getattr(config, SWITCH, "off") or "off").strip().lower() == "on"
            and str(getattr(config, "wechat_backend", "") or "") != "edge")


def _int(config, name: str, default: int) -> int:
    try:
        value = getattr(config, name, default)
        if isinstance(value, bool):
            return default
        return int(value)
    except (TypeError, ValueError):
        return default


def minutes_of(config) -> int:
    """PRM_OWED_TELL_MIN as used: MIN_LOW..MIN_HIGH (a config object without it, or a bad value: DEFAULT_MIN)."""
    return min(max(_int(config, MIN_SWITCH, DEFAULT_MIN), MIN_LOW), MIN_HIGH)


def again_of(config) -> int:
    """PRM_OWED_TELL_AGAIN_MIN as used: 0 (no second line) or AGAIN_LOW..AGAIN_HIGH (a config object without it, or a
    bad value: DEFAULT_AGAIN)."""
    value = _int(config, AGAIN_SWITCH, DEFAULT_AGAIN)
    if value <= 0:
        return 0
    return min(max(value, AGAIN_LOW), AGAIN_HIGH)


def quiet_of(config) -> Optional[tuple]:
    """PRM_OWED_TELL_QUIET as minutes of the day ``(start, end)`` (``gates.night_window``: HH:MM-HH:MM, may pass
    midnight); None when it is set empty (never held).  A config object without it, or a bad value: DEFAULT_QUIET."""
    raw = getattr(config, QUIET_SWITCH, DEFAULT_QUIET)
    try:
        return gates.night_window(DEFAULT_QUIET if raw is None else str(raw))
    except ValueError:
        return gates.night_window(DEFAULT_QUIET)


def quiet_end(window, now: float) -> float:
    """When the quiet hours ``window`` that ``now`` is inside end (this PC's local clock): their end today, or
    tomorrow when today's has passed."""
    end = window[1]
    local = time.localtime(now)
    for day in (0, 1, 2):
        at = time.mktime((local.tm_year, local.tm_mon, local.tm_mday + day, end // 60, end % 60, 0, 0, 0, -1))
        if at > now:
            return at
    return now + 3600


# What follows once the samples have been sent is no promise of minutes (「单号一出来就发您」「寄出后把单号同步给您」:
# the waybill may take a day, and the shipment is watched elsewhere): such a clause is left out before the words are read.
_CLAUSE = re.compile(r"[，,。；;！!？?～~\n]+")
_WAYBILL_LATER = re.compile(r"单号.{0,4}(?:出来|出了|下来|有了|生成).{0,10}(?:发|给|同步|告诉)"
                            r"|(?:寄出|发出|发货|揽收|出库)(?:了|以)?后.{0,14}(?:发|给|同步|告诉)")


def promise_words(text) -> bool:
    """Do these words promise to come back (``_PROMISES``, read clause by clause)?  A clause that only says the waybill
    follows once the samples have been sent (``_WAYBILL_LATER``) is none."""
    return any(_PROMISES.search(" ".join(clause.split())) for clause in _CLAUSE.split(str(text or ""))
               if clause.strip() and not _WAYBILL_LATER.search(clause))


def answer_signs(text) -> bool:
    """Do these words carry a real answer the code can tell: a link, a waybill (``gates.WAYBILL``)?"""
    text = str(text or "")
    return bool(_LINK.search(text) or gates.WAYBILL.search(text))


def judge_packet(packet: dict, text: str, her: bool) -> Optional[str]:
    """What a draft that went out is (``_deliver``): PROMISE, ANSWER or None (neither: it opens and settles nothing).
    ``text``: what went out (its final words, masked); ``her``: it answers lines of hers (``her_words``).  A 开场白, a
    draft to a boss's private chat, a 百应 draft: None.  A platform action's reply (sent once the action is verified),
    a file with it, a waybill or a link in it: ANSWER.  Words that promise: PROMISE (only words: a draft marked for a
    person is no promise for that, as a line by hand is not).  Our own initiative with nothing of hers in it (a 补发货盘,
    a 签收后问一句 …): None.  Else ANSWER."""
    from .service import OPENING, is_boss_dm, is_buyin        # (the service imports this module)
    meta = packet.get("meta") or {}
    if meta.get(OPENING) or is_boss_dm(packet) or is_buyin(packet):
        return None
    if packet.get("tool", MESSAGE_TOOL) != MESSAGE_TOOL or packet.get("attachments") or answer_signs(text):
        return ANSWER
    if not str(text or "").strip():
        return None
    if promise_words(text):
        return PROMISE
    return ANSWER if her else None


def judge_hand(text) -> Optional[str]:
    """What a line of ours typed by hand is (``on_own_message``; a picture, a file, a voice message: their placeholder
    words): PROMISE by its words, else ANSWER; None for nothing."""
    text = str(text or "").strip()
    if not text:
        return None
    if answer_signs(text):
        return ANSWER
    return PROMISE if promise_words(text) else ANSWER


def cut(text, limit: int = WORDS_CHARS) -> str:
    text = " ".join(str(text or "").split())
    return text if len(text) <= limit else text[:limit].rstrip() + "…"


def hm(at) -> str:
    return time.strftime("%H:%M", time.localtime(float(at)))


def first_text(name: str, where: str, entry: dict, minutes: int, points: list, answers: list) -> str:
    """The first line (``notice_lines``): who and where, since when, what we said, then ``points`` (her words, the
    draft's reason, what waits) and ``answers``."""
    from .service import notice_lines                  # (the service imports this module)
    who = WHO.get(str(entry.get("who") or BOT), WHO[BOT])
    if int(entry.get("count") or 1) > 1:
        when = WHEN_MORE.format(first=hm(entry["first"]), count=int(entry["count"]), at=hm(entry["last"]), who=who,
                                words=entry.get("words") or "")
    else:
        when = WHEN_ONE.format(at=hm(entry["last"]), who=who, words=entry.get("words") or "")
    head = HEAD.format(name=name, where=where, when=when, minutes=max(1, int(minutes)))
    return notice_lines(head, points, answers)


def again_text(name: str, where: str, entry: dict, minutes: int, waits: str) -> str:
    """The second, shorter line: who and where, our newest words and how long it is, what waits, 「不再提醒」."""
    from .service import notice_lines                  # (the service imports this module)
    head = AGAIN_HEAD.format(name=name, where=where, at=hm(entry["last"]), words=entry.get("words") or "",
                             minutes=max(1, int(minutes)))
    return notice_lines(head, [waits], [AGAIN_LAST])


def _num(value) -> Optional[float]:
    try:
        if isinstance(value, bool):
            return None
        return float(value)
    except (TypeError, ValueError):
        return None


class OwedTell:
    """说了「稍等」以后没下文时提醒管理员 of one PRM service (see the module's doc).  ``service``: the PrmService (its store,
    relay, ``boss_groups``, ``wechat_review``, ``deal_commands``, ``admin_chat_ok``)."""

    def __init__(self, service, config=None, *, clock: Callable[[], float] = time.time):
        self._service = service
        self._clock = clock
        self.on = switch_on(config)
        self._min_sec = minutes_of(config) * 60
        self._again_sec = again_of(config) * 60
        self._quiet = quiet_of(config)
        self._lock = threading.Lock()
        self._state: Optional[dict] = None
        store = service.store
        if store.meta_value(STATE) and not self._active():
            store.set_meta_value(STATE, "")            # (switched off, no admin's chat: what an earlier run kept goes)

    def _active(self) -> bool:
        return self.on and self._service.admin_chat_ok()

    # ── the hooks (PrmService; never raising) ─────────────────────────────

    def holding(self, deal: dict, packet: dict, text: str, now: float) -> None:
        """The bot's own holding reply went out for this waiting draft (``send_holding_replies``): a promise."""
        if self.on:
            self._promise(deal, str(packet.get("chat_id") or ""), text, now, who=BOT, packet=packet.get("id"),
                          how="a holding reply")

    def ack(self, deal: dict, chat: str, text: str, job_id, now: float) -> None:
        """The ack after a boss's ask went out in a group (``send_boss_ask_acks``): a promise."""
        if self.on:
            self._promise(deal, chat, text, now, who=BOT, job=job_id, boss=True, how="the ack after a boss's ask")

    def sent(self, packet: dict, text: str, now: float) -> None:
        """A draft went out (``_deliver``, after it is marked sent): a promise (renews the chat's round), an answer
        (settles it; a platform action's reply settles every round of the deal), or neither (``judge_packet``)."""
        if not self.on:
            return
        try:
            if not self._active():
                return
            her = bool(self._service.wechat_review.her_words(packet))
            what = judge_packet(packet, text, her)
            if what is None:
                return
            chat = str(packet.get("chat_id") or "")
            if what == ANSWER:
                every = packet.get("tool", MESSAGE_TOOL) != MESSAGE_TOOL
                self._settle(int(packet["deal_id"]), None if every else chat, "a draft that answers her went out")
                return
            deal = self._service.store.deal(int(packet["deal_id"]))
            if deal is not None:
                route = str(packet.get("route") or "")
                self._promise(deal, chat, text, now, who=REVIEWED if route == gates.REVIEW else BOT,
                              packet=packet.get("id"), boss=bool((packet.get("meta") or {}).get("boss_ask")),
                              how="a draft that promises")
        except Exception:
            logger.exception("PRM: 没下文提醒: packet %s: what went out could not be looked at", packet.get("id"))

    def own_line(self, party: dict, deal: dict, chat: str, text: str, written: float, late: bool, now: float) -> None:
        """An operator's line by hand in her chat (``_own_line``; ``written``: this PC's clock).  A promise opens or
        renews the chat's round (never one read late: typed while the bot was not reading); anything else settles it
        (``judge_hand``; read late too: an answer given on the phone meanwhile)."""
        if not self.on:
            return
        try:
            what = judge_hand(text)
            if what == ANSWER:
                self._settle(int(deal["id"]), chat, "a line by hand answered her")
            elif what == PROMISE and not late:
                self._promise(deal, chat, text, written or now, who=HAND, packet=self._newest_packet(deal, chat, now),
                              how="a line by hand")
        except Exception:
            logger.exception("PRM: 没下文提醒: deal %s: a line by hand could not be looked at", deal.get("id"))

    def told_elsewhere(self, deal_id, now: float, chat: Optional[str] = None) -> None:
        """Another feature told the admin's chat of this deal (PRM_TAKEOVER_TELL: every round of ``deal_id``) or of
        this group (PRM_BOSS_AT_TELL: ``chat``'s round, ``deal_id`` None): a round of it opened before is settled at its
        check (one matter, one line).  Never raises."""
        if not self.on:
            return
        try:
            with self._lock:
                state = self._load()
                changed = False
                for key, entry in state.items():
                    if (deal_id is None or int(entry["deal"]) == int(deal_id)) and (chat is None or key == chat):
                        entry["elsewhere"] = float(now)
                        changed = True
                if changed:
                    self._save()
        except Exception:
            logger.exception("PRM: 没下文提醒: deal %s: another line could not be noted", deal_id)

    def dismiss(self, deal_id) -> int:
        """The admin's 「不用提醒 <名字>」 (合作单指令): every round of the deal is settled.  Returns how many."""
        if not self.on:
            return 0
        with self._lock:
            state = self._load()
            gone = [k for k, e in state.items() if int(e["deal"]) == int(deal_id)]
            for key in gone:
                del state[key]
            if gone:
                self._save()
        if gone:
            logger.info("PRM: 没下文提醒: deal %d: %d round(s) settled by the admin", int(deal_id), len(gone))
        return len(gone)

    def _newest_packet(self, deal: dict, chat: str, now: float) -> Optional[int]:
        """The chat's newest draft answering lines of hers (any state: her words a line by hand answers are those)."""
        for packet in self._service.store.deal_packets(int(deal["id"]), since=now - ASKED_BACK_SEC):
            if str(packet.get("chat_id") or "") == chat and packet.get("job_id") is not None:
                return int(packet["id"])
        return None

    def _promise(self, deal: dict, chat: str, text: str, at: float, *, who: str, packet=None, job=None,
                 boss: bool = False, how: str = "") -> None:
        """A promise of ours in ``chat`` at ``at`` (this PC's clock): the chat's round opens (or, its first line not
        sent yet, renews: its check OWED_MIN after this one); after its first line a new round begins."""
        try:
            if not chat or not self._active():
                return
            svc = self._service
            party = svc.store.party(int(deal["party_id"]))
            if party is None:
                return
            words = cut(svc.wechat_review._hide({"party_id": party["id"], "deal_id": deal["id"]}, text))
            with self._lock:
                state = self._load()
                entry = state.get(chat)
                if entry is not None and (entry.get("told") is not None or int(entry["deal"]) != int(deal["id"])):
                    entry = None                       # (told already: a new promise is a new round)
                if entry is None:
                    entry = {"deal": int(deal["id"]), "party": int(party["id"]), "first": float(at), "count": 0,
                             "told": None}
                entry.update({"last": float(at), "count": int(entry.get("count") or 0) + 1, "who": who,
                              "words": words, "due": float(at) + self._min_sec})
                entry.pop("held", None)                # (a new promise: its own minutes, held again only if due so)
                if packet is not None:
                    entry["packet"], entry["job"] = int(packet), None
                elif job is not None:
                    entry["job"], entry["packet"] = int(job), None
                entry["boss"] = bool(boss)
                state[chat] = entry
                count = entry["count"]
                self._save()
            logger.info("PRM: 没下文提醒: deal %d: %s (%d in this round); looked at in %d min", int(deal["id"]), how,
                        count, self._min_sec // 60)
        except Exception:
            logger.exception("PRM: 没下文提醒: deal %s: a promise could not be noted", deal.get("id"))

    def _settle(self, deal_id: int, chat: Optional[str], how: str) -> None:
        """The round of ``chat`` (None: every round of the deal) is settled, silently."""
        with self._lock:
            state = self._load()
            gone = [k for k, e in state.items() if int(e["deal"]) == int(deal_id) and (chat is None or k == chat)]
            for key in gone:
                del state[key]
            if gone:
                self._save()
        if gone:
            logger.info("PRM: 没下文提醒: deal %d: %s; %d round(s) settled", int(deal_id), how, len(gone))

    # ── the sender thread (PrmService.tick) ───────────────────────────────

    def sweep(self, now: Optional[float] = None) -> int:
        """Each round due is looked at (``_look``): settled (dropped), held (the quiet hours), or told.  Returns how
        many lines were queued.  Never raises."""
        if not self.on:
            return 0
        now = self._clock() if now is None else now
        try:
            with self._lock:
                if not self._load():
                    return 0                           # (nothing kept: no look at the admin's chat either)
            if not self._active():
                return 0
            with self._lock:
                due = [(chat, dict(e)) for chat, e in self._load().items() if float(e["due"]) <= now]
            told = 0
            for chat, entry in due:
                try:
                    told += self._look(chat, entry, now)
                except Exception:
                    logger.exception("PRM: 没下文提醒: deal %s: its round could not be looked at; again next round",
                                     entry.get("deal"))
            return told
        except Exception:
            logger.exception("PRM: 没下文提醒: the rounds due could not be looked at")
            return 0

    def _why_settled(self, chat: str, entry: dict, now: float) -> str:
        """Why the round is settled now ("": it is not): see the module's doc, part 2."""
        svc = self._service
        store = svc.store
        party = store.party(int(entry["party"]))
        if party is None or not party.get("active"):
            return "she is stopped"
        deal = store.deal(int(entry["deal"]))
        if deal is None:
            return "her deal is gone"
        if deal.get("stage") in STOPPED_STAGES:
            return "her deal is on hold or closed"
        if effective_mode(deal, now) == PAUSED:
            return "a person paused her deal"
        if _num(entry.get("elsewhere")) is not None and float(entry["elsewhere"]) >= float(entry["first"]):
            return "another line told the admin of it"
        if chat.endswith("@chatroom"):
            row = svc.boss_groups.linked(chat)
            if row is None or int(row.get("party_id") or 0) != int(party["id"]):
                return "the group is not drafted in for her any more"
        elif chat != party["wxid"]:
            return "not her chat"
        if now - max(float(entry["last"]), _num(entry.get("held")) or 0.0) > STALE_SEC:
            return "kept too long (the bot was stopped)"
        return ""

    def _look(self, chat: str, entry: dict, now: float) -> int:
        """One round's check: settled (forgotten), held inside the quiet hours (due at their end, ``held`` that end:
        the stale clock counts from it too), or its line queued (the first: the second's minutes from now; or the
        second: then forgotten).  Marked before it is queued (a restart in between never tells it twice)."""
        svc = self._service
        why = self._why_settled(chat, entry, now)
        if why:
            with self._lock:
                if self._load().pop(chat, None) is not None:
                    self._save()
            logger.info("PRM: 没下文提醒: deal %s: %s; not told", entry.get("deal"), why)
            return 0
        if self._quiet is not None and gates.in_night(self._quiet, now):
            end = quiet_end(self._quiet, now)
            with self._lock:
                kept = self._load().get(chat)
                if kept is not None and float(kept["due"]) <= now:
                    kept["due"] = kept["held"] = end
                    self._save()
            logger.info("PRM: 没下文提醒: deal %s: due inside the quiet hours; held until they end", entry.get("deal"))
            return 0
        party = svc.store.party(int(entry["party"]))
        deal_id = int(entry["deal"])
        review = svc.wechat_review
        name = review.creator_name(party, deal_id)
        where = self._where(chat, party)
        waiting = self._waiting(deal_id, chat)
        waits = self._waits(waiting, chat)
        first = entry.get("told") is None
        with self._lock:
            kept = self._load().get(chat)
            if kept is None or kept.get("told") != entry.get("told") or float(kept["due"]) > now:
                return 0                               # (settled or renewed meanwhile)
            if first and self._again_sec:
                kept["told"], kept["due"] = now, now + self._again_sec
                kept.pop("held", None)
            else:
                del self._load()[chat]
            self._save()
        if first:
            points = [self._asked(entry, waiting), self._reason(entry, waiting), waits,
                      svc.tasks.owed_point(deal_id) if getattr(svc, "tasks", None) is not None else ""]
            answers = [DONE_HOW]
            if svc.deal_commands.finds(name, party["id"]):
                answers.append(DISMISS.format(name=name))
            text = first_text(name, where, entry, (now - float(entry["first"])) / 60, points, answers)
        else:
            text = again_text(name, where, entry, (now - float(entry["first"])) / 60, waits)
        svc.boss_groups.owe(f"owed:{deal_id}:{'g' if chat.endswith('@chatroom') else 'p'}", text, TAG)
        logger.info("PRM: 没下文提醒: deal %d: %d promise(s) of ours unanswered for %d min; the admin's chat is told "
                    "(%s line)", deal_id, int(entry.get("count") or 1), int((now - float(entry["first"])) // 60),
                    "first" if first else "second")
        return 1

    def _where(self, chat: str, party: dict) -> str:
        """The chat as the line names it: 私聊, or 群「<名字>」 as the other notices name a group (the backend's name now,
        else its row's), masked; NO_GROUP_NAME for one with none."""
        if not chat.endswith("@chatroom"):
            return WHERE_PRIVATE
        svc = self._service
        review = svc.wechat_review
        named = svc.boss_groups.group_named(chat)
        name = review.shown(named, party) if named else ""
        if not name:
            name = review.shown(str((svc.store.boss_group(chat) or {}).get("name") or ""), party)
        return WHERE_GROUP.format(group=f"群「{name}」" if name else NO_GROUP_NAME)

    def _waiting(self, deal_id: int, chat: str) -> Optional[dict]:
        """The chat's newest draft that waits (for a person, for its platform action, to be sent): not a 百应 one, not
        one to a boss's private chat."""
        from .service import is_boss_dm, is_buyin      # (the service imports this module)
        for packet in self._service.store.deal_packets(deal_id, statuses=(PENDING, EXECUTING, APPROVED)):
            if str(packet.get("chat_id") or "") == chat and not is_buyin(packet) and not is_boss_dm(packet):
                return packet
        return None

    def _waits(self, waiting: Optional[dict], chat: str) -> str:
        """What waits for the admin, as the draft notices would have them answer it."""
        svc = self._service
        if waiting is None:
            drafting = svc._relay.store.latest_open(chat, drafts_only=True, system=False)
            return WAIT_DRAFTING if drafting is not None else WAIT_NONE
        number = int(waiting["id"])
        if waiting["status"] == EXECUTING:
            return WAIT_RUNNING.format(n=number)
        if waiting["status"] == APPROVED:
            return WAIT_APPROVED.format(n=number)
        row = svc.store.wechat_review(number) if svc.wechat_review.ready else None
        if row is None or row.get("state") not in ("telling", "notified", "proposed"):
            return WAIT_CONSOLE.format(n=number)
        if waiting.get("tool", MESSAGE_TOOL) != MESSAGE_TOOL:
            return WAIT_TOLD_PLATFORM.format(n=number)
        return (WAIT_TOLD_GROUP if chat.endswith("@chatroom") else WAIT_TOLD).format(n=number)

    def _shown_packet(self, entry: dict, waiting: Optional[dict]) -> list:
        """The drafts whose words the line may quote: the waiting one first, then the round's own (the draft a holding
        reply was for, the promise that went out, the newest before a line by hand, a boss's ask's job)."""
        store = self._service.store
        out = [waiting] if waiting is not None else []
        own = None
        if entry.get("packet") is not None:
            own = store.packet(int(entry["packet"]))
        elif entry.get("job") is not None:
            own = store.packet_for_job(int(entry["job"]))
        if own is not None and (waiting is None or int(own["id"]) != int(waiting["id"])):
            out.append(own)
        return out

    def _asked(self, entry: dict, waiting: Optional[dict]) -> str:
        """What she asked (``WechatReview.her_words``, as the draft notices show it), cut; a boss's ask's words as his
        (the job's mark left out).  "" when no draft of the round has words of hers."""
        from .service import BOSS_ASK, BOSS_ASK_MARK   # (the service imports this module)
        for packet in self._shown_packet(entry, waiting):
            said = self._service.wechat_review.her_words(packet)
            if not said:
                continue
            boss = BOSS_ASK_MARK in said or bool((packet.get("meta") or {}).get(BOSS_ASK))
            words = cut(said.replace(BOSS_ASK_MARK, ""))
            return (ASKED_BOSS if boss else ASKED).format(words=words) if words else ""
        return ""

    def _reason(self, entry: dict, waiting: Optional[dict]) -> str:
        """The reason the draft gave when it was marked for a person (the waiting one's, else the round's own), masked
        as the draft notices mask it, cut.  "" for none."""
        review = self._service.wechat_review
        for packet in self._shown_packet(entry, waiting):
            if packet.get("needs_attention") and str(packet.get("reason") or "").strip():
                return REASON.format(why=cut(review._reason(packet)))
        return ""

    # ── the state (prm_meta) ──────────────────────────────────────────────

    def _load(self) -> dict:
        """The rounds, read once a run (under ``_lock``)."""
        if self._state is not None:
            return self._state
        try:
            raw = json.loads(self._service.store.meta_value(STATE) or "{}")
        except ValueError:
            raw = {}
        raw = raw if isinstance(raw, dict) else {}
        kept = {}
        for chat, entry in raw.items():
            if not isinstance(entry, dict) or not str(chat):
                continue
            if any(_num(entry.get(k)) is None for k in ("deal", "party", "first", "last", "due")):
                continue
            kept[str(chat)] = entry
        self._state = kept
        return self._state

    def _save(self) -> None:
        self._service.store.set_meta_value(STATE, json.dumps(self._state, ensure_ascii=False, sort_keys=True)
                                           if self._state else "")

    def status(self) -> dict:
        """``{"rounds": {chat: {"deal", "due", "told", "count"}}}``: the rounds kept now (tests, the log)."""
        with self._lock:
            state = self._load() if self.on else {}
            return {"rounds": {c: {"deal": int(e["deal"]), "due": e.get("due"), "told": e.get("told"),
                                   "count": int(e.get("count") or 0)} for c, e in state.items()}}
