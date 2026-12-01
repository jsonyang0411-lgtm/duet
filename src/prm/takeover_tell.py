"""人工接管期间她说话时提醒管理员 (PRM_TAKEOVER_TELL, default off; 2026-11-24, from production data).

The operator approves everything in WeChat and never opens the console.  After she typed a reply to a creator by hand,
the creator's deal is in 人工接管 for PRM_TAKEOVER_MIN minutes: what the creator writes then is only recorded
(``PrmService._recorded_for_a_person``), no draft is made and nothing told; when the takeover ran out nothing was drafted
for those lines either (they went with her NEXT message's job).  14 of 53 deals were in that state; one creator's four
lines sat there unseen.  Sometimes the operator leaves a line unanswered on purpose: this is one quiet line, no nag.

With the switch on:

1. The line (``heard``, ``sweep``).  While a deal is in 人工接管 (mode ``human``: a hand-typed reply's takeover or the
   console's 人工接管; never ``paused``, never a stopped creator) and she writes (in a group the bot drafts in, her side
   too when PRM_GROUP_HER_SIDE counts them: the lines that reach ``_recorded_for_a_person``), the admin's own chat gets ONE
   line for that deal (``tell_text``, laid out as the groups' notices: ``notice_lines``): her 称呼 masked as 微信里审批草稿
   masks one (``WechatReview.creator_name``), how many lines, when the latest was written (WeChat's HH:MM), never her
   words, never a number.  It goes SETTLE_SEC after her first such line (a burst is one line: N = her lines so far) and
   never sooner than HAND_QUIET_SEC after the operator's latest line by hand to her (she is talking with her: no line
   after every exchange).  Once per takeover: a second line only after a person answered her again (``answered``: an
   operator's line by hand, the admin's own words sent, ``PrmService._answered_by_hand``) and she wrote again, or after
   the deal left the takeover and came into one again.  Nothing when a person answered her before the line went out,
   for lines read late (``late``: more than MAX_AGE_SEC after they were written; older ones are ``_missed`` and never
   come here), for a boss's lines (PRM_BOSS_ASKS), for WeChat's own lines (they are never recorded so).  The answer it
   offers is 「副驾驶 <称呼>」 while 合作单指令 is on and that name finds her (``DealCommands.finds``), else the console's
   「恢复副驾驶」.  Either answer brings the draft: a person's switch back drafts her unanswered lines at once (part 2).

2. The draft at the end (``PrmService.sweep_takeover_ends``; helpers ``unanswered``, ``of_chat``, ``until_of``).  A takeover
   that ran out by the clock (seen within EXPIRY_LATE_SEC of its end: a bot that was stopped then leaves her lines to her
   next message, as before) while lines of hers recorded in it are unanswered (her ``creator_message`` events in the
   backlog after its latest ``operator_message``, no draft reply sent to that chat since the latest of them): one draft
   job, the same her next message would have made: her lines of the chat she wrote in last as the text, the rest of the
   backlog (the takeover's records) in ``meta.history``.  Its draft always waits for a person (END, END_HELD: the
   operator may have left her lines on purpose; no 「稍等」 either).  Once: the job takes the backlog.  A person who switches the deal back to copilot from 人工接管 (the console's 恢复副驾驶, the admin's
   「副驾驶 <称呼>」 / 「恢复副驾驶 <称呼>」) gets the same job at once, handled like any message of hers (the person asked
   for it: the gates, the 下班时段, 自动模式; ``PrmService._switched_back``, from ``deal_action``;
   the command's answer then ends with ``admin_commands.TAKEOVER_LINES_TEXT``, the console's says nothing new), and the
   end's sweep finds nothing left (a person's ``mode`` event, the backlog taken).

3. The line goes through the queue of the bot's own lines for the admin's chat (BossGroups ``owe``, TAG: AUTO_TELL_MAX a
   round, one WeChat did not take tried again, kept across a restart while this switch is on, dropped at a start with it
   off).  What is kept (STATE in prm_meta, per deal: the takeover's end when the round began, when the line is due, when
   it was told) survives a restart with the switch on and is dropped at a start with it off.  With no admin's own chat
   (``PrmService.admin_chat_ok``: ADMIN_WXID empty, a group's, a registered creator's) nothing is kept and nothing sent
   (the draft at the end is still made); on the Mac's edge side nothing of it at all.

Her lines recorded with the switch on carry where and when she wrote them (``detail``: ``chat``, ``at``, ``late`` /
``boss`` when so); the switch off, every event is as before.  The log has deal ids and counts only.
"""

from __future__ import annotations

import json
import logging
import threading
import time
from typing import Callable, Optional

from ..relay.service import MAX_AGE_SEC
from .store import HUMAN

logger = logging.getLogger(__name__)

SWITCH = "prm_takeover_tell"          # the config's field (PRM_TAKEOVER_TELL)
STATE = "takeover_tell"               # prm_meta: {"<deal id>": {"until", "due", "told"}}
TAG = "takeover_tell"                 # BossGroups ``owe``: the lines of this feature (kept while it is on)
SETTLE_SEC = 60                       # her first line waits this long (a burst is one line)
HAND_QUIET_SEC = 300                  # ... and the line waits this long after the operator's latest line by hand to her
EXPIRY_LATE_SEC = MAX_AGE_SEC         # a takeover that ran out is drafted only when seen at most this long after its end
ENDS_SEC = 15                         # the takeovers that ran out are looked for this often (PrmService.tick)

HEAD = "{name} 在人工接管期间说了话（{count} 句，最新一句 {at}），机器人没有起草。"
BACK = "要机器人接着起草：回「副驾驶 {name}」"
BACK_CONSOLE = "要机器人接着起草：在控制台这张合作单上点「恢复副驾驶」"
SELF = "你自己回她、或者先放着：不用管这条（接管到期后机器人起草一份，等你看过才发）"
# The draft of her recorded lines (part 2).  Both jobs say in their meta how many of her recorded lines their text is
# (LINES: no 「稍等」 for lines that old, ``PrmService.send_holding_replies``).  The one a takeover's END makes (by the
# clock, nobody asked for it) also says END, and its draft always waits for a person (``PrmService._hand_hold``:
# END_HELD, on its card and in its notification, whatever the gates, the 下班时段 or 自动模式 say): the operator may have
# left her lines unanswered on purpose (2026-11-24), so nothing goes to her by itself after a takeover.  The one a
# person's switch back makes was asked for: it goes like any message of hers.
LINES = "takeover_lines"
END = "takeover_end"
END_HELD = "人工接管到期补起草的（她接管期间说的话一直没人回）：这份草稿等你看过再发"


def switch_on(config) -> bool:
    """PRM_TAKEOVER_TELL on and not the Mac's edge side (a config object without it: off)."""
    return (str(getattr(config, SWITCH, "off") or "off").strip().lower() == "on"
            and str(getattr(config, "wechat_backend", "") or "") != "edge")


def tell_text(name: str, count: int, at: float, command: bool) -> str:
    """The line for the admin's chat: what happened, then the two answers (``notice_lines``).  ``command``: 「副驾驶
    <称呼>」 finds her (合作单指令 on), else the console's button."""
    from .service import notice_lines                  # (service imports this module)
    head = HEAD.format(name=name, count=int(count), at=time.strftime("%H:%M", time.localtime(float(at))))
    return notice_lines(head, (BACK.format(name=name) if command else BACK_CONSOLE, SELF))


def unanswered(backlog: list) -> list:
    """Her lines a person has not answered yet: of a deal's backlog (``PrmStore.backlog``: what the next draft job is to
    hear, oldest first) the ``creator_message`` events after its latest ``operator_message``, none read too late to draft
    (``missed``) nor a boss's (``boss``)."""
    last = max((i for i, ev in enumerate(backlog) if ev["kind"] == "operator_message"), default=-1)
    return [ev for ev in backlog[last + 1:] if ev["kind"] == "creator_message"
            and not (ev.get("detail") or {}).get("missed") and not (ev.get("detail") or {}).get("boss")]


def written(ev: dict) -> float:
    """When a recorded line was written (WeChat's time, ``detail.at``; recorded before the switch: when it was recorded)."""
    try:
        return float((ev.get("detail") or {}).get("at") or ev["at"])
    except (TypeError, ValueError):
        return float(ev["at"])


def chat_of(ev: dict, default: str) -> str:
    return str((ev.get("detail") or {}).get("chat") or default)


def of_chat(lines: list, default: str) -> tuple:
    """``(chat, its lines)``: the chat of her newest line (``detail.chat``; recorded before the switch: ``default``, her
    private chat) and her lines there, oldest first (the others stay records: a line she said privately never becomes
    the text of a group's job)."""
    chat = chat_of(lines[-1], default)
    return chat, [ev for ev in lines if chat_of(ev, default) == chat]


def until_of(events: list) -> Optional[float]:
    """When the deal's latest takeover was to end: the newest ``takeover`` event's ``until`` (a hand-typed reply), or the
    newest ``mode`` event's to ``human`` (the console's 人工接管); ``events`` newest first.  None: neither."""
    for ev in events:
        detail = ev.get("detail") or {}
        if ev["kind"] == "takeover" or (ev["kind"] == "mode" and detail.get("to") == HUMAN):
            try:
                return float(detail["until"])
            except (KeyError, TypeError, ValueError):
                return None
    return None


class TakeoverTell:
    """人工接管期间她说话时提醒管理员 of one PRM service: the line (see the module's doc; the draft at the end is the service's
    ``sweep_takeover_ends``).  ``service``: the PrmService (its store, ``admin_chat_ok``, ``wechat_review`` for her 称呼,
    ``deal_commands`` for the answer, ``boss_groups`` for the queue, ``_local`` for WeChat's times)."""

    def __init__(self, service, config=None, *, clock: Callable[[], float] = time.time):
        self._service = service
        self._clock = clock
        self.on = switch_on(config)
        self._lock = threading.Lock()
        self._state: Optional[dict] = None
        store = service.store
        if store.meta_value(STATE) and not self._active():
            store.set_meta_value(STATE, "")            # (switched off, no admin's chat: what an earlier run kept goes)

    def _active(self) -> bool:
        return self.on and self._service.admin_chat_ok()

    # ── her lines and the operator's answers (PrmService, under its ``_handle_lock``) ──

    def detail(self, chat: str, at: float, *, late: bool = False, boss: bool = False) -> dict:
        """What her recorded line's event keeps besides its text, with the switch on: where and when she wrote it, and
        whether it was read late or is a boss's (``unanswered``, ``of_chat``, the line's count and time).  Off: nothing
        (every event as before)."""
        if not self.on:
            return {}
        return {"chat": str(chat), "at": float(at), **({"late": True} if late else {}),
                **({"boss": True} if boss else {})}

    def heard(self, deal: dict, late: bool, now: float) -> None:
        """A line of hers was recorded while the deal is in 人工接管 (``_recorded_for_a_person``; not a boss's): the first
        of a round makes the line due (SETTLE_SEC on); a line read late makes nothing.  A round left from a takeover that
        ended (its end passed, the deal taken over again since) is a new round.  Never raises."""
        if late or not self.on:
            return
        try:
            if not self._active():
                return
            with self._lock:
                state = self._load()
                key = str(deal["id"])
                until = deal.get("mode_until")
                entry = state.get(key)
                if entry is not None and entry.get("until") != until and float(entry.get("until") or 0) <= now:
                    entry = None                       # (a new takeover since that round's ended)
                if entry is not None:
                    return
                state[key] = {"until": until, "due": now + SETTLE_SEC, "told": None}
                self._save()
            logger.info("PRM: 人工接管提醒: deal %d: she writes while a person has it; the admin's chat is told in %d s "
                        "unless a person answers her first", deal["id"], SETTLE_SEC)
        except Exception:
            logger.exception("PRM: 人工接管提醒: deal %s: her line could not be noted", deal.get("id"))

    def answered(self, deal_id: int) -> None:
        """A person answered her (``_answered_by_hand``): the round ends (a line not sent yet is not sent; a later line of
        hers starts a new round).  Never raises."""
        if not self.on:
            return
        try:
            with self._lock:
                state = self._load()
                entry = state.pop(str(int(deal_id)), None)
                if entry is None:
                    return
                self._save()
            logger.info("PRM: 人工接管提醒: deal %d: a person answered her%s", int(deal_id),
                        "" if entry.get("told") else " before the line went out; not told")
        except Exception:
            logger.exception("PRM: 人工接管提醒: deal %s: the answer could not be noted", deal_id)

    # ── the sender thread (PrmService.tick) ───────────────────────────────

    def sweep(self, now: Optional[float] = None) -> int:
        """Each round: a round whose deal left 人工接管 is forgotten; each line due is queued for the admin's chat (BossGroups
        ``owe``: sent by its sweep right after) and marked told.  Returns how many lines were queued.  Never raises."""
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
                state = self._load()
                due, changed = [], False
                for key in list(state):
                    entry = state[key]
                    deal = self._service.store.deal(int(key))
                    if deal is None or self._mode(deal, now) != HUMAN:
                        del state[key]
                        changed = True
                    elif entry.get("told") is None and float(entry.get("due") or 0) <= now:
                        due.append((key, deal))
                if changed:
                    self._save()
            told = 0
            for key, deal in due:
                told += self._tell(key, deal, now)
            return told
        except Exception:
            logger.exception("PRM: 人工接管提醒: the lines due could not be looked at")
            return 0

    @staticmethod
    def _mode(deal: dict, now: float) -> str:
        from .deals import effective_mode
        return effective_mode(deal, now)

    def _tell(self, key: str, deal: dict, now: float) -> int:
        """One round's line, when it is still owed: her lines not answered and read on time (none: the round is
        forgotten), the operator's latest line by hand HAND_QUIET_SEC ago at least (else it waits), her party on the list.
        Marked told before it is queued (a restart in between never tells it twice)."""
        svc = self._service
        store = svc.store
        backlog = store.backlog(deal["id"])
        lines = [ev for ev in unanswered(backlog) if not (ev.get("detail") or {}).get("late")]
        party = store.party(deal["party_id"])
        if not lines or party is None or not party.get("active"):
            with self._lock:
                if self._load().pop(key, None) is not None:
                    self._save()
            return 0
        hand = [ev for ev in backlog if ev["kind"] == "operator_message"]
        if hand:
            quiet = svc._local(written(hand[-1])) + HAND_QUIET_SEC
            if quiet > now:
                with self._lock:
                    entry = self._load().get(key)
                    if entry is not None:
                        entry["due"] = quiet
                        self._save()
                return 0
        with self._lock:
            entry = self._load().get(key)
            if entry is None or entry.get("told") is not None:
                return 0
            entry["told"] = now
            self._save()
        name = svc.wechat_review.creator_name(party, deal["id"])
        command = svc.deal_commands.finds(name, party["id"])
        svc.boss_groups.owe(f"takeover:{deal['id']}", tell_text(name, len(lines), max(map(written, lines)), command),
                            TAG)
        owed = getattr(svc, "owed_tell", None)         # (PRM_OWED_TELL on: a promise of ours to her is this matter
        if owed is not None and owed.on:               # now, told once; off: nothing of it, as before)
            owed.told_elsewhere(deal["id"], now)
        logger.info("PRM: 人工接管提醒: deal %d: %d line(s) of hers while a person has it; the admin's chat is told",
                    deal["id"], len(lines))
        return 1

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
        self._state = {str(k): v for k, v in raw.items() if str(k).isdigit() and isinstance(v, dict)}
        return self._state

    def _save(self) -> None:
        self._service.store.set_meta_value(STATE, json.dumps(self._state, ensure_ascii=False, sort_keys=True)
                                           if self._state else "")

    def status(self) -> dict:
        """``{"rounds": {deal id: {"due", "told"}}}``: the rounds kept now (tests, the log)."""
        with self._lock:
            state = self._load() if self.on else {}
            return {"rounds": {int(k): {"due": v.get("due"), "told": v.get("told")} for k, v in state.items()}}
